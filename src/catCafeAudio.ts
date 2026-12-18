import type { CafeAmbientMode } from './catCafeTypes';

/**
 * Pure Web Audio cozy café sound engine (zero audio asset downloads, releases cleanly on stop).
 * - Soft brass counter bell + harmonic wind-chime when a drink is served
 * - Delicate pour droplets & purr pulse when petted
 * - Optional continuous ambient white noise (Rain / Cat Purr / Hearth Fire)
 */
export class CatCafeAudio {
  private ctx: AudioContext | null = null;
  private volume = 0.65;
  private muted = false;
  private ambientMode: CafeAmbientMode = 'off';

  private ambientGain: GainNode | null = null;
  private ambientStoppers: Array<() => void> = [];

  public setVolume(volume: number, muted: boolean): void {
    this.volume = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.65));
    this.muted = Boolean(muted);
    this.syncAmbientGain();
  }

  public setAmbientMode(mode: CafeAmbientMode): void {
    if (this.ambientMode === mode) {
      this.syncAmbientGain();
      return;
    }
    this.ambientMode = mode;
    this.teardownAmbientNodes();
    if (mode !== 'off') {
      this.startAmbientNodes(mode);
    }
  }

  private ensureCtx(): AudioContext | null {
    if (this.muted || this.volume <= 0.001) return null;
    if (!this.ctx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private syncAmbientGain(): void {
    if (!this.ambientGain || !this.ctx) return;
    const target = this.muted || this.ambientMode === 'off' ? 0 : this.volume * 0.16;
    this.ambientGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.12);
  }

  private teardownAmbientNodes(): void {
    for (const stop of this.ambientStoppers) {
      try {
        stop();
      } catch {
        // ignore
      }
    }
    this.ambientStoppers = [];
    this.ambientGain = null;
  }

  private startAmbientNodes(mode: Exclude<CafeAmbientMode, 'off'>): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const outGain = ctx.createGain();
    outGain.gain.value = 0.0001;
    outGain.connect(ctx.destination);
    this.ambientGain = outGain;

    if (mode === 'purr') {
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      osc1.type = 'triangle';
      osc1.frequency.value = 26;
      osc2.type = 'sine';
      osc2.frequency.value = 52;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 115;

      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.34;
      const lfoAmp = ctx.createGain();
      lfoAmp.gain.value = 0.4;
      const modGain = ctx.createGain();
      modGain.gain.value = 0.6;
      lfo.connect(lfoAmp);
      lfoAmp.connect(modGain.gain);

      osc1.connect(lp);
      osc2.connect(lp);
      lp.connect(modGain);
      modGain.connect(outGain);

      osc1.start();
      osc2.start();
      lfo.start();
      this.ambientStoppers.push(() => {
        osc1.stop();
        osc2.stop();
        lfo.stop();
        outGain.disconnect();
      });
    } else {
      const sr = ctx.sampleRate || 44100;
      const len = sr * 3;
      const buf = ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (mode === 'rain') {
          b0 = 0.997 * b0 + w * 0.055;
          b1 = 0.985 * b1 + w * 0.085;
          b2 = 0.95 * b2 + w * 0.14;
          data[i] = (b0 + b1 + b2 + w * 0.25) * 0.08;
        } else {
          last = (last + 0.022 * w) / 1.022;
          let v = last * 2.5;
          if (Math.random() < 0.00075) v += (Math.random() - 0.5) * 0.45;
          data[i] = Math.max(-0.85, Math.min(0.85, v));
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      if (mode === 'rain') {
        filter.type = 'bandpass';
        filter.frequency.value = 1350;
        filter.Q.value = 0.65;
      } else {
        filter.type = 'lowpass';
        filter.frequency.value = 480;
      }

      src.connect(filter);
      filter.connect(outGain);
      src.start();
      this.ambientStoppers.push(() => {
        src.stop();
        outGain.disconnect();
      });
    }

    this.syncAmbientGain();
  }

  /** Crisp brass counter service bell + cozy two-note café chime on drink completion. */
  public playServeBell(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const notes = [
      { f: 1174.66, d: 0.45, dt: 0, g: 0.12 },
      { f: 2349.32, d: 0.25, dt: 0, g: 0.045 },
      { f: 1567.98, d: 0.52, dt: 0.11, g: 0.11 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f, t0 + n.dt);
      gain.gain.setValueAtTime(0.0001, t0 + n.dt);
      gain.gain.linearRampToValueAtTime(n.g * this.volume, t0 + n.dt + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dt + n.d);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + n.dt);
      osc.stop(t0 + n.dt + n.d + 0.02);
    }
  }

  /** Soft purr chirp when petting the Barista Cat. */
  public playPetPurr(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t0);
    osc.frequency.exponentialRampToValueAtTime(760, t0 + 0.12);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.075 * this.volume, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.16);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.18);
  }

  /** Tiny water drop plink on manual counter tap or pour burst. */
  public playPourDrop(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const base = 660 + Math.random() * 140;
    osc.frequency.setValueAtTime(base, t0);
    osc.frequency.exponentialRampToValueAtTime(base * 1.38, t0 + 0.065);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(0.055 * this.volume, t0 + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 0.09);
  }

  /** Cute gentle sipping / gulping sound when the barista cat drinks her freshly brewed coffee. */
  public playSipSound(): void {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    // Two soft rising warm liquid bubbles ("gu-lu~")
    const notes = [
      { f0: 360, f1: 590, dt: 0, d: 0.095, g: 0.068 },
      { f0: 440, f1: 740, dt: 0.105, d: 0.11, g: 0.06 },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f0, t0 + n.dt);
      osc.frequency.exponentialRampToValueAtTime(n.f1, t0 + n.dt + n.d);
      gain.gain.setValueAtTime(0.0001, t0 + n.dt);
      gain.gain.linearRampToValueAtTime(n.g * this.volume, t0 + n.dt + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.dt + n.d);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t0 + n.dt);
      osc.stop(t0 + n.dt + n.d + 0.02);
    }
  }

  public stopAll(): void {
    this.teardownAmbientNodes();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
