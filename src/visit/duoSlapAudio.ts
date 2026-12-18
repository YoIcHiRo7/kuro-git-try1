import purrMp3Url from '../assets/audio/purr.mp3?url';

/**
 * Dual-channel stereo Web Audio module for two-cat social choreography:
 * - True L/R stereo purring using real purr.mp3 with detuned pitch & phase offset
 * - Gentle ear-licking brush sound
 * - Comedic snap alert & mini-hiss
 * - Rapid alternating plush paw-slap impacts ("da-da-da-pa-pa")
 * - Innocent sparkle ding when both cats pretend nothing happened
 */
export class DuoSlapAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private purrBuffer: AudioBuffer | null = null;
  private purrLoading: Promise<void> | null = null;

  private leftPurrSrc: AudioBufferSourceNode | null = null;
  private leftPurrGain: GainNode | null = null;
  private rightPurrSrc: AudioBufferSourceNode | null = null;
  private rightPurrGain: GainNode | null = null;

  private muted = false;
  private purrTargetL = 0;
  private purrTargetR = 0;

  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    void this.ensurePurrBuffer(ctx);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.88, now, 0.025);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed') return this.ctx;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.88;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * 0.6);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + w * 0.029;
      b1 = 0.985 * b1 + w * 0.032;
      b2 = 0.950 * b2 + w * 0.048;
      ch[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.18) * 1.45));
    }
    return buf;
  }

  private createFallbackPurrBuffer(ctx: AudioContext): AudioBuffer {
    const dur = 2.4;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / ctx.sampleRate;
      const breath = 0.58 + 0.42 * Math.sin((t / dur) * Math.PI * 2);
      const rumble =
        Math.sin(t * Math.PI * 2 * 26.5) * 0.55 +
        Math.sin(t * Math.PI * 2 * 53.0) * 0.28 +
        Math.sin(t * Math.PI * 2 * 79.5) * 0.14;
      const flutter = 0.65 + 0.35 * Math.sin(t * Math.PI * 2 * 25.0);
      ch[i] = rumble * breath * flutter * 0.36;
    }
    return buf;
  }

  private static decodeAudioBuffer(ctx: AudioContext, ab: ArrayBuffer): Promise<AudioBuffer> {
    return new Promise<AudioBuffer>((resolve, reject) => {
      try {
        const maybePromise = ctx.decodeAudioData(
          ab,
          (decoded) => resolve(decoded),
          (err) => reject(err ?? new Error('decodeAudioData failed')),
        );
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  private createPanDest(ctx: AudioContext, pan: number, dest: AudioNode): AudioNode {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(dest);
      return panner;
    }
    return dest;
  }

  private async ensurePurrBuffer(ctx: AudioContext): Promise<void> {
    if (this.purrBuffer) return;
    if (this.purrLoading) return this.purrLoading;
    this.purrLoading = (async () => {
      try {
        const res = await fetch(purrMp3Url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const ab = await res.arrayBuffer();
        this.purrBuffer = await DuoSlapAudio.decodeAudioBuffer(ctx, ab);
      } catch {
        this.purrBuffer = this.createFallbackPurrBuffer(ctx);
      }
      if (this.purrTargetL > 0.01 || this.purrTargetR > 0.01) {
        this.startPurrLoops(ctx);
      }
    })();
    return this.purrLoading;
  }

  private startPurrLoops(ctx: AudioContext): void {
    if (!this.masterGain || !this.purrBuffer) return;
    if (!this.leftPurrSrc) {
      const src = ctx.createBufferSource();
      src.buffer = this.purrBuffer;
      src.loop = true;
      src.playbackRate.value = 0.94;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 340;

      const gain = ctx.createGain();
      gain.gain.value = 0.0001;

      const panDest = this.createPanDest(ctx, -0.72, this.masterGain);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(panDest);
      src.start(0, 0);

      this.leftPurrSrc = src;
      this.leftPurrGain = gain;
    }

    if (!this.rightPurrSrc) {
      const src = ctx.createBufferSource();
      src.buffer = this.purrBuffer;
      src.loop = true;
      src.playbackRate.value = 1.07;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 410;

      const gain = ctx.createGain();
      gain.gain.value = 0.0001;

      const panDest = this.createPanDest(ctx, 0.72, this.masterGain);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(panDest);
      const offset = Math.min(1.15, Math.max(0, this.purrBuffer.duration * 0.37));
      src.start(0, offset);

      this.rightPurrSrc = src;
      this.rightPurrGain = gain;
    }
  }

  public setStereoPurr(left: number, right: number, tauSec = 0.18): void {
    this.purrTargetL = Math.max(0, Math.min(1, left));
    this.purrTargetR = Math.max(0, Math.min(1, right));
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (!this.purrBuffer) {
      void this.ensurePurrBuffer(ctx);
      return;
    }
    this.startPurrLoops(ctx);
    const now = ctx.currentTime;
    const tc = Math.max(0.015, tauSec);
    if (this.leftPurrGain) {
      this.leftPurrGain.gain.cancelScheduledValues(now);
      this.leftPurrGain.gain.setTargetAtTime(Math.max(0.0001, this.purrTargetL * 0.42), now, tc);
    }
    if (this.rightPurrGain) {
      this.rightPurrGain.gain.cancelScheduledValues(now);
      this.rightPurrGain.gain.setTargetAtTime(Math.max(0.0001, this.purrTargetR * 0.44), now, tc);
    }
  }

  public playLick(pan: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1450 + Math.random() * 240, now);
    bp.frequency.exponentialRampToValueAtTime(2550, now + 0.085);
    bp.Q.value = 2.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.082, now + 0.022);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);

    const panDest = this.createPanDest(ctx, Math.max(-0.85, Math.min(0.85, pan)), this.masterGain);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(panDest);
    src.start(now, Math.random() * 0.3, 0.13);
  }

  public playSnapAlert(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.masterGain || this.muted) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(790, now + 0.075);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.16);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);

    if (this.noiseBuffer) {
      const hiss = ctx.createBufferSource();
      hiss.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2600;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.0001, now + 0.04);
      hg.gain.linearRampToValueAtTime(0.10, now + 0.075);
      hg.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      hiss.connect(hp);
      hp.connect(hg);
      hg.connect(this.masterGain);
      hiss.start(now + 0.04, 0.05, 0.22);
    }
  }

  public playPawSlap(pan: number, intensity = 1.0): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.masterGain || this.muted) return;
    const now = ctx.currentTime;
    const jitter = 0.88 + Math.random() * 0.26;
    const panDest = this.createPanDest(ctx, Math.max(-0.7, Math.min(0.7, pan)), this.masterGain);

    const thump = ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(195 * jitter, now);
    thump.frequency.exponentialRampToValueAtTime(72 * jitter, now + 0.048);

    const tg = ctx.createGain();
    tg.gain.setValueAtTime(0.0001, now);
    tg.gain.linearRampToValueAtTime(0.22 * intensity, now + 0.006);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);

    thump.connect(tg);
    tg.connect(panDest);
    thump.start(now);
    thump.stop(now + 0.068);

    if (this.noiseBuffer) {
      const slap = ctx.createBufferSource();
      slap.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1850 * jitter;
      bp.Q.value = 1.5;

      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.0001, now);
      sg.gain.linearRampToValueAtTime(0.18 * intensity, now + 0.004);
      sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

      slap.connect(bp);
      bp.connect(sg);
      sg.connect(panDest);
      slap.start(now, Math.random() * 0.4, 0.04);
    }
  }

  public playInnocentDing(pan: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.masterGain || this.muted) return;
    const now = ctx.currentTime;
    const panDest = this.createPanDest(ctx, Math.max(-0.6, Math.min(0.6, pan)), this.masterGain);

    for (const [freq, amp] of [
      [1046.5, 0.07],
      [1567.98, 0.04],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(amp, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
      osc.connect(g);
      g.connect(panDest);
      osc.start(now);
      osc.stop(now + 0.45);
    }
  }

  public dispose(): void {
    for (const src of [this.leftPurrSrc, this.rightPurrSrc]) {
      if (src) {
        try {
          src.stop();
          src.disconnect();
        } catch {
          // ignore already-stopped audio source
        }
      }
    }
    this.leftPurrSrc = null;
    this.rightPurrSrc = null;
    this.leftPurrGain = null;
    this.rightPurrGain = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.purrBuffer = null;
    this.purrLoading = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }
}
