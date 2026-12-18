/**
 * micMouth.ts — Microphone-driven mouth sync for KuroCat ("talk along" mode).
 *
 * Listens to the default input device (your microphone), measures how loudly
 * you are speaking and maps that to a smoothed 0..1 "mouth open" level so the
 * cat opens its mouth while you talk and closes it when you stop.
 *
 * Privacy: the microphone is opened in exactly one window (the main pet
 * window). Samples are analyzed in-memory and never recorded or uploaded.
 * The smoothed level (never raw audio) is broadcast on
 * {@link MIC_MOUTH_CHANNEL_NAME} so the OBS overlay can mirror the mouth
 * without capturing audio on its own.
 */

export const MIC_MOUTH_CHANNEL_NAME = 'kurocat-mic-mouth-v1';
export const MIC_MOUTH_PREF_KEY = 'kurocat-mic-mouth-enabled';

export interface MicMouthBroadcastMessage {
  type: 'mic-mouth';
  enabled: boolean;
  /** Smoothed mouth-open level 0..1. */
  level: number;
}

export type MicMouthLevelListener = (level: number, error: string | null) => void;

/** RMS levels below this are treated as silence (noise gate). */
const NOISE_GATE = 0.018;
/** RMS that maps to a fully open mouth before the softness curve. */
const FULL_SCALE = 0.3;
/** Mouth opening speed per 30 Hz tick (fast attack so speech pops the mouth). */
const ATTACK = 0.55;
/** Mouth closing speed per 30 Hz tick (slow release so it shuts naturally). */
const RELEASE = 0.12;
/** Analysis / broadcast cadence in milliseconds. */
const TICK_MS = 33;

export class MicMouthTracker {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private samples: Uint8Array<ArrayBuffer> | null = null;
  private timerId: number | null = null;
  private channel: BroadcastChannel | null = null;
  private readonly listeners = new Set<MicMouthLevelListener>();
  private smoothed = 0;
  private wantEnabled = false;
  private starting = false;
  private lastError: string | null = null;

  /** Smoothed mouth-open level in 0..1 (0 while disabled or silent). */
  get level(): number {
    return this.smoothed;
  }

  /** True while the microphone stream is actually open. */
  get enabled(): boolean {
    return this.stream !== null;
  }

  /** Last getUserMedia / AudioContext error message, or null when healthy. */
  get error(): string | null {
    return this.lastError;
  }

  /**
   * Idempotent on/off switch — safe to call on every settings sync.
   * Enabling captures the microphone; disabling releases it immediately.
   */
  setEnabled(enabled: boolean): void {
    this.wantEnabled = enabled;
    if (enabled) {
      if (!this.stream && !this.starting) void this.start();
    } else {
      this.stop();
    }
  }

  /**
   * Subscribe to level updates. Returns an unsubscribe function.
   * Listeners fire on every analysis tick plus one final update on stop.
   */
  onLevel(listener: MicMouthLevelListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async start(): Promise<void> {
    this.starting = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!this.wantEnabled) {
        // setEnabled(false) arrived while the permission prompt was open.
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const audioCtx = new AudioContext();
      void audioCtx.resume();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.45;
      source.connect(analyser);
      this.stream = stream;
      this.audioCtx = audioCtx;
      this.analyser = analyser;
      this.samples = new Uint8Array(analyser.fftSize);
      if (typeof BroadcastChannel !== 'undefined') {
        this.channel = new BroadcastChannel(MIC_MOUTH_CHANNEL_NAME);
      }
      this.lastError = null;
      this.timerId = window.setInterval(() => this.tick(), TICK_MS);
      this.emit();
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.stop();
    } finally {
      this.starting = false;
    }
  }

  private stop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    this.analyser = null;
    this.samples = null;
    this.smoothed = 0;
    this.broadcast(0);
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    this.emit();
  }

  private tick(): void {
    const analyser = this.analyser;
    const samples = this.samples;
    if (!analyser || !samples) return;
    analyser.getByteTimeDomainData(samples);
    let sumSquares = 0;
    for (let i = 0; i < samples.length; i++) {
      const v = (samples[i] - 128) / 128;
      sumSquares += v * v;
    }
    const rms = Math.sqrt(sumSquares / samples.length);
    // Noise gate + softness curve so normal speech reaches a nicely open mouth.
    const gated = Math.max(0, (rms - NOISE_GATE) / (FULL_SCALE - NOISE_GATE));
    const target = Math.min(1, Math.pow(gated, 0.65));
    // Fast attack (plosives pop), slow release (mouth closes naturally).
    const k = target > this.smoothed ? ATTACK : RELEASE;
    this.smoothed += (target - this.smoothed) * k;
    if (this.smoothed < 0.01) this.smoothed = 0;
    this.broadcast(this.smoothed);
    this.emit();
  }

  private broadcast(level: number): void {
    if (!this.channel) return;
    const message: MicMouthBroadcastMessage = {
      type: 'mic-mouth',
      enabled: this.stream !== null,
      level,
    };
    this.channel.postMessage(message);
  }

  private emit(): void {
    for (const listener of this.listeners) listener(this.smoothed, this.lastError);
  }
}

/** Shared tracker instance used by the main pet window. */
export const micMouth = new MicMouthTracker();
