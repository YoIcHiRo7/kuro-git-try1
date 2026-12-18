import type {
  Fishing2DHook,
  Fishing2DPose,
  Fishing2DRenderContext,
  KuroCatEngine,
} from '../catEngine';
import {
  PIANO_KEYS,
  PIANO_KEY_BY_MIDI,
  PIANO_WHITE_COUNT,
  clampMidiToGrandPiano,
  clampMidiToKeyboard,
  midiToNormalizedX,
  type ClassicalPianoPerformance,
  type FloatingNoteParticle,
  type PianoAttireId,
  type PianoFinishId,
  type PianoKeyDef,
  type PianoKeyVisual,
  type PianoPawState,
} from './pianoAudio';
import { cropCanvasOpaqueDataUrl } from './pianoResultPoster';

// =============================================================================
// 2D Hand-Drawn Classical Concert Grand Cat Piano Stage (Zero Three.js, Win7 Safe)
// - Unmistakably FACES THE CAT (matching 3D PianoStage3D & 2D cat-facing keyboard):
//     * White key front playing tips sit at the TOP edge directly under the cat's paws
//     * Raised ebony black keys anchor at the FAR/BOTTOM fallboard edge pointing UP to cat
//     * Crimson felt strip, glossy KUROCAT fallboard & curved grand apron sit on the
//       viewer-facing bottom side, with 3 tapered grand legs & brass 3-pedal lyre below
//     * Horizontal layout is cat-facing (Bass C3 under cat's left paw on screen-right;
//       Treble F5 under cat's right paw on screen-left) — zero crossed arms!
// - Works seamlessly for ALL 2D cats (black, ragdoll, orange, calico, tuxedo, siamese,
//   cow, white, custom parametric cats) AND DaFeiYu (大肥鱼) / AnimeChibi 2D!
// - Supports BOTH direct ClassicalPianoPerformance binding AND standalone options mode!
// =============================================================================

export type PianoStage2DFinish = PianoFinishId | 'ivory';

export interface PianoStage2DOptions {
  /** Optional shared ClassicalPianoPerformance instance (same pattern as PianoStage3D). */
  perf?: ClassicalPianoPerformance;
  /** Fired when the user clicks or glissando-drags onto a piano key on the 2D canvas. */
  onUserKeyDown?: (midi: number, velocity: number, hand: 'L' | 'R') => void;
  /** Fired when the user releases a pointer-held piano key on the 2D canvas. */
  onUserKeyUp?: (midi: number) => void;
  /** Initial lacquer finish ('ebony' | 'walnut' | 'ivory'). */
  initialFinish?: PianoStage2DFinish;
  /** Initial 2D cat pianist attire ('white-tie' | 'white-tux' | 'chopin-cravat' | 'none'). */
  initialAttire?: PianoAttireId;
  /** Optional keyboard hint toggle when running without a bound performance controller. */
  showKeyHints?: boolean;
}

interface Piano2DBounds {
  cx: number;
  /** Top edge of the cat-side thin keyslip rail */
  railTopY: number;
  /** Top edge of the white keys (cat-side front playing tips!) */
  keyTopY: number;
  /** Bottom edge of the keys (far/viewer-side fallboard edge where black keys & felt anchor!) */
  keyBotY: number;
  /** Bottom edge of the sloped lacquered fallboard / nameboard */
  fallBotY: number;
  /** Bottom edge of the curved grand piano front apron / rim */
  apronBotY: number;
  /** Outer cabinet half-width at the cat-side top edge (perspective narrower) */
  topHalfW: number;
  /** Outer cabinet half-width at the viewer-side bottom edge (perspective wider) */
  botHalfW: number;
  /** Inner keybed half-width at keyTopY */
  innerTopHalfW: number;
  /** Inner keybed half-width at keyBotY */
  innerBotHalfW: number;
}

interface FinishPalette {
  woodTop: string;
  woodMid: string;
  woodDark: string;
  woodEdge: string;
  woodStroke: string;
  specular: string;
  benchClothTop: string;
  benchClothBot: string;
  brassBright: string;
  brassMid: string;
  brassDark: string;
  feltColor: string;
  logoColor: string;
  isLightCase: boolean;
}

const CAT_OFFSET_Y = -30;
const BLACK_KEY_LEN_FRAC = 0.58;
const BLACK_KEY_TIP_FRAC = 1 - BLACK_KEY_LEN_FRAC; // 0.42 from top (cat side) -> anchored at 1.0 (fallboard)

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function drawRoundRect(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
  c.beginPath();
  c.moveTo(x + rad, y);
  c.arcTo(x + w, y, x + w, y + h, rad);
  c.arcTo(x + w, y + h, x, y + h, rad);
  c.arcTo(x, y + h, x, y, rad);
  c.arcTo(x, y, x + w, y, rad);
  c.closePath();
}

function isPerformanceInstance(
  val: ClassicalPianoPerformance | PianoStage2DOptions | undefined,
): val is ClassicalPianoPerformance {
  return Boolean(
    val &&
      typeof val === 'object' &&
      'keyStates' in val &&
      'paws' in val &&
      'step' in val &&
      typeof (val as ClassicalPianoPerformance).step === 'function',
  );
}

function createInitialKeyStates(): Map<number, PianoKeyVisual> {
  const map = new Map<number, PianoKeyVisual>();
  for (const k of PIANO_KEYS) {
    map.set(k.midi, {
      midi: k.midi,
      pressed: false,
      pressAmt: 0,
      glow: 0,
      source: 'cat',
      autoReleaseAt: 0,
    });
  }
  return map;
}

function createInitialPaws(): { L: PianoPawState; R: PianoPawState } {
  return {
    L: {
      side: 'L',
      x: 0.28,
      targetX: 0.28,
      velX: 0,
      press: 0,
      onBlack: false,
      lastHitAt: -10000,
      squash: 0,
    },
    R: {
      side: 'R',
      x: 0.68,
      targetX: 0.68,
      velX: 0,
      press: 0,
      onBlack: false,
      lastHitAt: -10000,
      squash: 0,
    },
  };
}

export class PianoStage2D {
  private readonly engine: KuroCatEngine;
  private readonly canvas: HTMLCanvasElement;
  private readonly perf: ClassicalPianoPerformance | null;
  private readonly opts: PianoStage2DOptions;

  private active = false;
  private disposed = false;
  private privacyMode = false;

  // Stage appearance & mode state
  private finish: PianoStage2DFinish = 'ebony';
  private lastSyncedPerfFinish: PianoFinishId | null = null;
  private attire: PianoAttireId = 'white-tie';
  private lastSyncedPerfAttire: PianoAttireId | null = null;
  private cameraPreset = 'front';
  private playing = false;
  private ambient = true;

  // Standalone visual simulation state (used when no ClassicalPianoPerformance is bound)
  private readonly localKeyStates: Map<number, PianoKeyVisual>;
  private readonly localPaws: { L: PianoPawState; R: PianoPawState };
  private readonly localParticles: FloatingNoteParticle[] = [];
  private nextParticleId = 1;
  private localSwayPhase = 0;
  private localSwayEnergy = 0;
  private localBlissAmt = 0;
  private localBlissUntil = 0;
  private localSoulfulAmt = 0;
  private localSoulfulDir: -1 | 1 = 1;
  private localLookX = 0;
  private localLookTargetX = 0;
  private localSheetProgress = 0;
  private localTakeoverBlend = 0;
  private localLastStrikeAt = -100000;
  private localLastPlayerAt = -100000;

  // Phase-accumulated subtle lamp breathing (never elapsed * dynamicFreq!)
  private lampBreathPhase = 0;

  // Cached logical-canvas piano geometry for pixel-exact pointer hit-testing
  private lastBounds: Piano2DBounds = {
    cx: 210,
    railTopY: 280,
    keyTopY: 288,
    keyBotY: 346,
    fallBotY: 369,
    apronBotY: 387,
    topHalfW: 166,
    botHalfW: 186,
    innerTopHalfW: 152,
    innerBotHalfW: 169,
  };

  private pointerDown = false;
  private pointerMidi: number | null = null;
  private hoveredMidi: number | null = null;
  private onDragWindowRequested: (() => void) | null = null;
  private pendingWinDrag = false;
  private pendingDragX = 0;
  private pendingDragY = 0;
  private pendingDragPointerId: number | null = null;
  private pendingDragHoldTimer: number | null = null;
  private lastPointerDownAt = 0;

  constructor(
    engine: KuroCatEngine,
    canvas: HTMLCanvasElement,
    perfOrOpts?: ClassicalPianoPerformance | PianoStage2DOptions,
  ) {
    this.engine = engine;
    this.canvas = canvas;

    if (isPerformanceInstance(perfOrOpts)) {
      this.perf = perfOrOpts;
      this.opts = { perf: perfOrOpts };
    } else {
      this.opts = perfOrOpts ?? {};
      this.perf = this.opts.perf ?? null;
    }

    this.localKeyStates = createInitialKeyStates();
    this.localPaws = createInitialPaws();

    if (this.opts.initialFinish) {
      this.finish = this.opts.initialFinish;
    } else if (this.perf) {
      this.finish = this.perf.finish;
    }
    if (this.perf) {
      this.lastSyncedPerfFinish = this.perf.finish;
    }

    if (this.opts.initialAttire) {
      this.attire = this.opts.initialAttire;
    } else if (this.perf) {
      this.attire = this.perf.attire;
    }
    if (this.perf) {
      this.lastSyncedPerfAttire = this.perf.attire;
    }
  }

  // ---- Lifecycle (idempotent attach / detach / dispose + start / stop parity) ----

  public attach(): void {
    if (this.active || this.disposed) return;
    this.active = true;
    const hook: Fishing2DHook = {
      catOffsetY: CAT_OFFSET_Y,
      step: (dt) => this.stepPose(dt),
      drawBackground: (rc) => this.drawBackground(rc),
      drawHeadOverlay: (rc) => this.drawHeadOverlay(rc),
      drawForeground: (rc) => this.drawForeground(rc),
      drawPrivacyForeground: (rc) => this.drawPianoCabinet(rc),
    };
    this.engine.setFishing2DHook(hook);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('mousedown', this.onMouseDownFallback);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('mousemove', this.onMouseMoveFallback);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('mouseup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('blur', this.onWindowBlur);
  }

  public detach(): void {
    if (!this.active) return;
    this.active = false;
    this.engine.setFishing2DHook(null);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('mousedown', this.onMouseDownFallback);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('mousemove', this.onMouseMoveFallback);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('mouseup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.canvas.style.cursor = '';

    if (this.pointerMidi !== null) {
      this.releasePointerMidi(this.pointerMidi);
      this.pointerMidi = null;
    }
    this.pointerDown = false;
    this.cancelPendingWinDrag();
    this.hoveredMidi = null;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.detach();
    this.disposed = true;
    this.clearNotes();
  }

  /** Alias for attach() matching PianoStage3D's lifecycle API. */
  public start(): void {
    this.attach();
  }

  /** Alias for detach() matching PianoStage3D's lifecycle API. */
  public stop(): void {
    this.detach();
  }

  public isActive(): boolean {
    return this.active;
  }

  public setPrivacyMode(active: boolean): void {
    this.privacyMode = Boolean(active);
  }

  // ---- Public Appearance, Playback & Note Notification API ----

  public setFinish(finish: PianoStage2DFinish): void {
    this.finish = finish;
    if (this.perf && (finish === 'ebony' || finish === 'walnut')) {
      this.lastSyncedPerfFinish = finish;
      if (this.perf.finish !== finish) {
        this.perf.setFinish(finish);
      }
    }
  }

  public getFinish(): PianoStage2DFinish {
    return this.resolveActiveFinish();
  }

  public setAttire(attire: PianoAttireId): void {
    this.attire = attire;
    if (this.perf) {
      this.lastSyncedPerfAttire = attire;
      if (this.perf.attire !== attire) {
        this.perf.setAttire(attire);
      }
    }
  }

  public getAttire(): PianoAttireId {
    return this.resolveActiveAttire();
  }

  public setPlaying(playing: boolean): void {
    this.playing = Boolean(playing);
  }

  public setAmbient(active: boolean): void {
    this.ambient = Boolean(active);
  }

  public setCamera(preset: unknown): void {
    if (typeof preset === 'string' && preset.trim()) {
      this.cameraPreset = preset.trim();
    }
  }

  public setCameraPreset(preset: unknown, _instant = false): void {
    this.setCamera(preset);
  }

  public getCameraPreset(): string {
    return this.cameraPreset;
  }

  public setPerformerMode(_mode: string): void {
    // 2D stage auto-detects DaFeiYu / AnimeChibi / all 2D cat breeds via Fishing2DRenderContext
  }

  public setDragWindowHandler(fn: (() => void) | null): void {
    this.onDragWindowRequested = fn;
  }

  /**
   * Visually depresses a key, glides the appropriate paw onto it, and spawns a floating note.
   * Safe to call in both standalone mode and bound-performance mode (never double-fires audio).
   */
  public notifyNoteOn(midi: number, velocity = 0.8, hand?: 'L' | 'R'): void {
    const audioMidi = clampMidiToGrandPiano(midi);
    const visualMidi = clampMidiToKeyboard(audioMidi);
    const def = PIANO_KEY_BY_MIDI.get(visualMidi);
    if (!def) return;

    const now = performance.now();
    const vel = clamp(velocity, 0.15, 1.0);
    const keyStates = this.getKeyStates();
    const paws = this.getPaws();
    const particles = this.getParticles();

    const ks = keyStates.get(visualMidi);
    if (ks) {
      ks.pressed = true;
      ks.pressAmt = Math.max(ks.pressAmt, 0.85);
      ks.glow = Math.max(ks.glow, 0.72 + vel * 0.28);
      ks.source = 'player';
      ks.autoReleaseAt = now + 680;
    }

    const normX = midiToNormalizedX(visualMidi);
    let chosenHand: 'L' | 'R' = hand ?? (audioMidi < 60 ? 'L' : 'R');
    if (chosenHand === 'L' && normX > 0.64 && paws.R.x >= normX - 0.04) {
      chosenHand = 'R';
    } else if (chosenHand === 'R' && normX < 0.34 && paws.L.x <= normX + 0.04) {
      chosenHand = 'L';
    }

    const paw = paws[chosenHand];
    paw.targetX = normX;
    paw.onBlack = def.isBlack;
    paw.press = 1.0;
    paw.squash = Math.max(paw.squash, 0.75 + vel * 0.25);
    paw.lastHitAt = now;

    if (this.perf) {
      this.perf.lastAnyStrikeAt = now;
      this.perf.swayEnergy = Math.min(1, this.perf.swayEnergy + 0.24 * vel);
    } else {
      this.localLastStrikeAt = now;
      this.localSwayEnergy = Math.min(1, this.localSwayEnergy + 0.28 * vel);
      const desiredLook = (normX - 0.5) * 0.95;
      const lookBlend = chosenHand === 'R' ? 0.34 : 0.12;
      this.localLookTargetX += (desiredLook - this.localLookTargetX) * lookBlend;
      if (vel >= 0.88 && now >= this.localBlissUntil) {
        this.localBlissUntil = now + 760;
      }
    }

    if (typeof document === 'undefined' || !document.hidden) {
      const glyphs = ['♪', '♫', '♬', '✨'];
      const id = this.nextParticleId++;
      particles.push({
        id,
        glyph: glyphs[id % glyphs.length],
        normX,
        age: 0,
        lifetime: 1.25 + Math.random() * 0.35,
        driftX: (Math.random() - 0.5) * 0.14,
        color: '#fde68a',
        size: 14 + Math.round(vel * 3),
        source: 'player',
      });
      if (particles.length > 20) {
        particles.splice(0, particles.length - 20);
      }
    }
  }

  public notifyNoteOff(midi: number): void {
    const visualMidi = clampMidiToKeyboard(clampMidiToGrandPiano(midi));
    const ks = this.getKeyStates().get(visualMidi);
    if (ks) {
      ks.pressed = false;
      ks.autoReleaseAt = 0;
    }
  }

  public clearNotes(): void {
    for (const ks of this.localKeyStates.values()) {
      ks.pressed = false;
      ks.pressAmt = 0;
      ks.glow = 0;
      ks.autoReleaseAt = 0;
    }
    this.localParticles.length = 0;
    this.localPaws.L.targetX = 0.28;
    this.localPaws.L.onBlack = false;
    this.localPaws.L.press = 0;
    this.localPaws.L.squash = 0;
    this.localPaws.R.targetX = 0.68;
    this.localPaws.R.onBlack = false;
    this.localPaws.R.press = 0;
    this.localPaws.R.squash = 0;

    if (this.perf) {
      for (const ks of this.perf.keyStates.values()) {
        ks.pressed = false;
        ks.pressAmt = 0;
        ks.glow = 0;
        ks.autoReleaseAt = 0;
      }
      this.perf.particles.length = 0;
    }

    if (this.pointerMidi !== null) {
      this.releasePointerMidi(this.pointerMidi);
      this.pointerMidi = null;
    }
    this.pointerDown = false;
  }

  /**
   * Returns screen-space normalized X in [0..1] along the cat-facing 2D piano keybed
   * (0 = left/treble edge, 1 = right/bass edge — matching the actual rendered key X).
   */
  public getKeyNormalizedX(midi: number): number {
    return 1 - midiToNormalizedX(midi);
  }

  /** Captures the current 2D canvas frame tightly cropped to non-transparent pixels, or null on error. */
  public captureFrameDataUrl(): string | null {
    return cropCanvasOpaqueDataUrl(this.canvas, 0.045);
  }

  // ---- Internal State Resolvers (Seamless Perf + Standalone Sync) ----

  private resolveActiveFinish(): PianoStage2DFinish {
    if (this.perf && this.perf.finish !== this.lastSyncedPerfFinish) {
      this.finish = this.perf.finish;
      this.lastSyncedPerfFinish = this.perf.finish;
    }
    return this.finish;
  }

  private resolveActiveAttire(): PianoAttireId {
    if (this.perf && this.perf.attire !== this.lastSyncedPerfAttire) {
      this.attire = this.perf.attire;
      this.lastSyncedPerfAttire = this.perf.attire;
    }
    return this.attire;
  }

  private getKeyStates(): Map<number, PianoKeyVisual> {
    return this.perf ? this.perf.keyStates : this.localKeyStates;
  }

  private getPaws(): { L: PianoPawState; R: PianoPawState } {
    return this.perf ? this.perf.paws : this.localPaws;
  }

  private getParticles(): FloatingNoteParticle[] {
    return this.perf ? this.perf.particles : this.localParticles;
  }

  private getSwayPhase(): number {
    return this.perf ? this.perf.swayPhase : this.localSwayPhase;
  }

  private getSwayEnergy(): number {
    return this.perf ? this.perf.swayEnergy : this.localSwayEnergy;
  }

  private getTakeoverBlend(): number {
    return this.perf ? this.perf.takeoverBlend : this.localTakeoverBlend;
  }

  private getSheetProgress(): number {
    return this.perf ? this.perf.sheetProgress : this.localSheetProgress;
  }

  private isSustainActive(): boolean {
    return this.perf ? this.perf.synth.isSustainPedal() : false;
  }

  private shouldShowKeyHints(): boolean {
    if (this.perf) return this.perf.mode === 'free';
    return Boolean(this.opts.showKeyHints);
  }

  // ---- Frame Simulation & Cat Pose ----

  private stepStandalone(safeDt: number): void {
    const now = performance.now();

    for (const ks of this.localKeyStates.values()) {
      if (ks.pressed && ks.autoReleaseAt > 0 && now >= ks.autoReleaseAt) {
        ks.pressed = false;
        ks.autoReleaseAt = 0;
      }
      const targetPress = ks.pressed ? 1 : 0;
      ks.pressAmt += (targetPress - ks.pressAmt) * (1 - Math.exp(-safeDt * (ks.pressed ? 34 : 15)));
      ks.glow = Math.max(0, ks.glow - safeDt * (ks.pressed ? 0.55 : 2.3));
    }

    const restX: Record<'L' | 'R', number> = { L: 0.28, R: 0.68 };
    const subSteps = Math.max(1, Math.ceil(safeDt * 240));
    const h = safeDt / subSteps;
    const w = 2 * Math.PI * 8.8;
    const damp = 0.90;

    for (const side of ['L', 'R'] as const) {
      const p = this.localPaws[side];
      const idleSec = (now - p.lastHitAt) / 1000;
      if (idleSec > 1.05) {
        p.targetX += (restX[side] - p.targetX) * (1 - Math.exp(-safeDt * 2.2));
        p.onBlack = false;
      }
      const minX = side === 'L' ? 0.02 : 0.24;
      const maxX = side === 'L' ? 0.76 : 0.98;
      const clampedTarget = clamp(p.targetX, minX, maxX);

      for (let s = 0; s < subSteps; s++) {
        p.velX += (w * w * (clampedTarget - p.x) - 2 * damp * w * p.velX) * h;
        p.x += p.velX * h;
      }
      if (p.x < minX) {
        p.x = minX;
        p.velX = 0;
      } else if (p.x > maxX) {
        p.x = maxX;
        p.velX = 0;
      }

      const wantPress = idleSec < 0.14 ? 1 : 0;
      p.press += (wantPress - p.press) * (1 - Math.exp(-safeDt * (wantPress ? 44 : 14)));
      p.squash = Math.max(0, p.squash - safeDt * 6.5);
    }

    if (this.localPaws.L.x > this.localPaws.R.x - 0.065) {
      if (this.localPaws.L.lastHitAt >= this.localPaws.R.lastHitAt) {
        this.localPaws.R.x = Math.min(0.98, this.localPaws.L.x + 0.065);
      } else {
        this.localPaws.L.x = Math.max(0.02, this.localPaws.R.x - 0.065);
      }
    }

    const activeRecently = this.playing || now - this.localLastStrikeAt < 1800;
    const swayHz = activeRecently ? 0.72 : this.ambient ? 0.32 : 0.18;
    this.localSwayPhase = (this.localSwayPhase + safeDt * Math.PI * 2 * swayHz) % (Math.PI * 2);
    const targetMinEnergy = this.playing ? 0.34 : this.ambient ? 0.08 : 0;
    this.localSwayEnergy = Math.max(
      targetMinEnergy,
      this.localSwayEnergy - safeDt * (activeRecently ? 0.28 : 0.95),
    );

    if (this.playing) {
      this.localSheetProgress = (this.localSheetProgress + safeDt * 0.065) % 1;
    }

    const wantBliss = activeRecently && now < this.localBlissUntil ? 1 : 0;
    this.localBlissAmt += (wantBliss - this.localBlissAmt) * (1 - Math.exp(-safeDt * 6.5));
    const wantSoulful = this.playing && this.localSwayEnergy > 0.65 ? 0.45 : 0;
    this.localSoulfulAmt += (wantSoulful - this.localSoulfulAmt) * (1 - Math.exp(-safeDt * 3.2));

    if (!activeRecently) {
      this.localLookTargetX *= Math.exp(-safeDt * 2.0);
    }
    this.localLookX += (this.localLookTargetX - this.localLookX) * (1 - Math.exp(-safeDt * 2.8));

    const wantTakeover = now - this.localLastPlayerAt < 1600 ? 1 : 0;
    this.localTakeoverBlend += (wantTakeover - this.localTakeoverBlend) * (1 - Math.exp(-safeDt * 8));

    for (let i = this.localParticles.length - 1; i >= 0; i--) {
      const pt = this.localParticles[i];
      pt.age += safeDt;
      if (pt.age >= pt.lifetime) {
        this.localParticles.splice(i, 1);
      }
    }
  }

  private stepPose(dt: number): Fishing2DPose {
    const safeDt = clamp(dt, 0.001, 0.05);
    if (!this.privacyMode) {
      if (this.perf) {
        this.perf.step(safeDt);
      } else {
        this.stepStandalone(safeDt);
      }
    }

    const swayPhase = this.getSwayPhase();
    const swayEnergy = this.getSwayEnergy();
    const soulfulAmt = this.perf ? this.perf.soulfulAmt : this.localSoulfulAmt;
    const soulfulDir = this.perf ? this.perf.soulfulDir : this.localSoulfulDir;
    const blissAmt = this.perf ? this.perf.blissAmt : this.localBlissAmt;
    const lookX = this.perf ? this.perf.lookX : this.localLookX;
    const takeoverBlend = this.getTakeoverBlend();

    // Strictly phase-accumulated subtle lamp glow breathing
    this.lampBreathPhase =
      (this.lampBreathPhase + safeDt * (1.2 + swayEnergy * 1.4)) % (Math.PI * 2);

    const sway = Math.sin(swayPhase);
    const swayAmt = 0.020 + swayEnergy * 0.026;
    const hop = Math.abs(Math.sin(swayPhase * 2)) * -1.1 * swayEnergy;

    // Because the piano faces the cat, treble (lookX > 0) sits on SCREEN-LEFT -> negate lookX!
    const screenLookX = clamp(-lookX, -1, 1);

    return {
      headTilt: sway * swayAmt + soulfulDir * 0.055 * soulfulAmt,
      eyeLookX: screenLookX,
      eyeLookY: 0.44 - soulfulAmt * 0.22 - blissAmt * 0.16,
      faceTurnX: clamp(screenLookX * 2.6 + sway * 0.85, -3.6, 3.6),
      happy: soulfulAmt > 0.35 || blissAmt > 0.52,
      curious: takeoverBlend * 0.22,
      cross: 0,
      hopY: hop,
      tailBoost: 0.45 + swayEnergy * 1.1,
    };
  }

  // ---- Palette & Unified Logical-Space Geometry ----

  private getFinishPalette(): FinishPalette {
    const fin = this.resolveActiveFinish();
    if (fin === 'ivory') {
      return {
        woodTop: '#f8f4ec',
        woodMid: '#eae2d3',
        woodDark: '#cec2ac',
        woodEdge: '#ffffff',
        woodStroke: '#8a7c66',
        specular: 'rgba(255, 255, 255, 0.58)',
        benchClothTop: '#b03c52',
        benchClothBot: '#772032',
        brassBright: '#f6d884',
        brassMid: '#cfa146',
        brassDark: '#876421',
        feltColor: '#a4243b',
        logoColor: '#987020',
        isLightCase: true,
      };
    }
    if (fin === 'walnut') {
      return {
        woodTop: '#6b4228',
        woodMid: '#4c2c19',
        woodDark: '#2f1a0e',
        woodEdge: '#8a5837',
        woodStroke: '#211108',
        specular: 'rgba(255, 238, 214, 0.14)',
        benchClothTop: '#8f2938',
        benchClothBot: '#5c1722',
        brassBright: '#f5d482',
        brassMid: '#c89b44',
        brassDark: '#7d5b1f',
        feltColor: '#8d1f31',
        logoColor: '#f5d482',
        isLightCase: false,
      };
    }
    return {
      woodTop: '#2d313d',
      woodMid: '#181b23',
      woodDark: '#0e1016',
      woodEdge: '#474d5e',
      woodStroke: '#090b10',
      specular: 'rgba(255, 255, 255, 0.10)',
      benchClothTop: '#7e2232',
      benchClothBot: '#4c121d',
      brassBright: '#f6d88a',
      brassMid: '#cfa249',
      brassDark: '#7e5d20',
      feltColor: '#8b1e2f',
      logoColor: '#f6d88a',
      isLightCase: false,
    };
  }

  /**
   * Computes rock-steady logical-canvas bounds of the cat-facing 2D grand piano.
   * Works identically for drawBackground (unshifted world), drawForeground (counter-shifted
   * by -rc.catShiftY), and pointer hit-testing (logical canvas space) across all breeds!
   */
  private computeBounds(rc: Fishing2DRenderContext): Piano2DBounds {
    const topHalfW = 166;
    const botHalfW = 186;
    const minCx = botHalfW + 8;
    const maxCx = Math.max(minCx, rc.logicalW - botHalfW - 8);
    const cx = clamp(rc.catCenterX, minCx, maxCx);

    // DaFeiYu's rc.catBaseY is already shifted by CAT_OFFSET_Y; 2D cats' rc.catBaseY is unshifted.
    const baseWorldY = rc.isDaFeiYu ? rc.catBaseY : rc.catBaseY + CAT_OFFSET_Y;
    const maxAnchorY = rc.logicalH - 140;
    const anchorY = Math.min(maxAnchorY, rc.isDaFeiYu ? baseWorldY + 2 : baseWorldY + 10);

    const b: Piano2DBounds = {
      cx,
      railTopY: anchorY - 8,
      keyTopY: anchorY,
      keyBotY: anchorY + 58,
      fallBotY: anchorY + 81,
      apronBotY: anchorY + 99,
      topHalfW,
      botHalfW,
      innerTopHalfW: 152,
      innerBotHalfW: 169,
    };
    this.lastBounds = b;
    return b;
  }

  /**
   * Maps musical normalized position (0 = bass C3, 1 = treble F5) to logical canvas X
   * for a CAT-FACING piano: bass sits on screen-right (cat's left hand), treble on screen-left!
   */
  private keyNormToCanvasX(normX: number, yFrac: number, b: Piano2DBounds): number {
    const screenU = 1 - normX;
    const halfW = b.innerTopHalfW + (b.innerBotHalfW - b.innerTopHalfW) * yFrac;
    return b.cx - halfW + screenU * (halfW * 2);
  }

  // ---- Layer 1: Background (Halo, Grand Wing & Propped Open Lid, Harp, Bench, Legs & Pedals) ----

  private drawBackground(rc: Fishing2DRenderContext): void {
    const { ctx } = rc;
    const b = this.computeBounds(rc);
    const pal = this.getFinishPalette();
    const swayEnergy = this.getSwayEnergy();
    const takeoverBlend = this.getTakeoverBlend();
    const headWorldY = rc.isDaFeiYu ? rc.headY : rc.headY + rc.catShiftY;

    ctx.save();

    // 1) Warm classical salon concert halo behind the cat
    const haloBoost = this.ambient ? 1.0 : 0.45;
    const haloR = 136 + swayEnergy * 10 + takeoverBlend * 12;
    const haloGrad = ctx.createRadialGradient(
      b.cx,
      headWorldY + 26,
      18,
      b.cx,
      headWorldY + 34,
      haloR,
    );
    if (takeoverBlend > 0.35) {
      haloGrad.addColorStop(0, `rgba(253, 230, 138, ${(0.24 * haloBoost).toFixed(3)})`);
      haloGrad.addColorStop(0.55, `rgba(217, 168, 72, ${(0.09 * haloBoost).toFixed(3)})`);
      haloGrad.addColorStop(1, 'rgba(217, 168, 72, 0)');
    } else {
      haloGrad.addColorStop(0, `rgba(248, 224, 170, ${(0.17 * haloBoost).toFixed(3)})`);
      haloGrad.addColorStop(0.58, `rgba(210, 175, 118, ${(0.06 * haloBoost).toFixed(3)})`);
      haloGrad.addColorStop(1, 'rgba(210, 175, 118, 0)');
    }
    ctx.fillStyle = haloGrad;
    ctx.beginPath();
    ctx.arc(b.cx, headWorldY + 30, haloR, 0, Math.PI * 2);
    ctx.fill();

    // 2) Soft concert stage floor shadow beneath the 3 grand legs & pedal lyre
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    ctx.beginPath();
    ctx.ellipse(b.cx + 4, b.apronBotY + 22, b.botHalfW + 8, 16, 0, 0, Math.PI * 2);
    ctx.fill();

    // 3) Sweeping Concert Grand Piano Wing + Propped Open Lid + Golden Cast-Iron Harp
    //    Rises gracefully on the right side behind the bass cheek (100% clear of the cat's face!)
    ctx.save();
    const wingX0 = b.cx + 46;
    const wingY0 = b.railTopY + 8;
    const wingMaxSpan = Math.max(96, Math.min(138, rc.logicalW - wingX0 - 8));
    const wScale = wingMaxSpan / 138;

    const lidGrad = ctx.createLinearGradient(
      wingX0,
      wingY0 - 92 * wScale,
      wingX0 + 138 * wScale,
      wingY0 - 16,
    );
    lidGrad.addColorStop(0, pal.woodEdge);
    lidGrad.addColorStop(0.45, pal.woodMid);
    lidGrad.addColorStop(1, pal.woodDark);
    ctx.fillStyle = lidGrad;
    ctx.strokeStyle = pal.woodStroke;
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(wingX0 + 8 * wScale, wingY0 - 4);
    ctx.quadraticCurveTo(
      wingX0 + 52 * wScale,
      wingY0 - 82 * wScale,
      wingX0 + 132 * wScale,
      wingY0 - 92 * wScale,
    );
    ctx.quadraticCurveTo(
      wingX0 + 144 * wScale,
      wingY0 - 74 * wScale,
      wingX0 + 128 * wScale,
      wingY0 - 44 * wScale,
    );
    ctx.quadraticCurveTo(
      wingX0 + 94 * wScale,
      wingY0 - 20 * wScale,
      wingX0 + 120 * wScale,
      wingY0 + 10,
    );
    ctx.lineTo(wingX0 + 8 * wScale, wingY0 + 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Subtle specular rim catchlight on the raised grand lid
    ctx.strokeStyle = pal.specular;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(wingX0 + 16 * wScale, wingY0 - 10);
    ctx.quadraticCurveTo(
      wingX0 + 56 * wScale,
      wingY0 - 76 * wScale,
      wingX0 + 128 * wScale,
      wingY0 - 87 * wScale,
    );
    ctx.stroke();

    // Golden Cast-Iron Harp nestled inside the open grand body
    const harpGrad = ctx.createLinearGradient(
      wingX0 + 18 * wScale,
      wingY0 - 38 * wScale,
      wingX0 + 118 * wScale,
      wingY0 + 4,
    );
    harpGrad.addColorStop(0, '#f6d884');
    harpGrad.addColorStop(0.55, '#c7993c');
    harpGrad.addColorStop(1, '#8c651d');
    ctx.fillStyle = harpGrad;
    ctx.beginPath();
    ctx.moveTo(wingX0 + 18 * wScale, wingY0);
    ctx.quadraticCurveTo(
      wingX0 + 52 * wScale,
      wingY0 - 44 * wScale,
      wingX0 + 110 * wScale,
      wingY0 - 42 * wScale,
    );
    ctx.quadraticCurveTo(
      wingX0 + 120 * wScale,
      wingY0 - 24 * wScale,
      wingX0 + 108 * wScale,
      wingY0 + 6,
    );
    ctx.closePath();
    ctx.fill();

    // Shimmering overstrung steel & copper strings inside the golden harp
    const stringAlpha = 0.52 + swayEnergy * 0.28;
    ctx.strokeStyle = `rgba(255, 246, 216, ${stringAlpha.toFixed(3)})`;
    ctx.lineWidth = 0.85;
    for (let si = 0; si < 7; si++) {
      const f = si / 6;
      ctx.beginPath();
      ctx.moveTo(wingX0 + (24 + f * 28) * wScale, wingY0 - 2);
      ctx.lineTo(wingX0 + (62 + f * 46) * wScale, wingY0 - (36 - f * 11) * wScale);
      ctx.stroke();
    }

    // Crimson hitch-pin felt strip inside harp
    ctx.strokeStyle = pal.feltColor;
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(wingX0 + 24 * wScale, wingY0 - 2);
    ctx.lineTo(wingX0 + 56 * wScale, wingY0 - 2);
    ctx.stroke();

    // Gleaming Brass Prop Stick holding the grand lid open
    ctx.strokeStyle = pal.brassBright;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(wingX0 + 105 * wScale, wingY0);
    ctx.lineTo(wingX0 + 120 * wScale, wingY0 - 76 * wScale);
    ctx.stroke();
    ctx.fillStyle = pal.brassBright;
    ctx.beginPath();
    ctx.arc(wingX0 + 120 * wScale, wingY0 - 76 * wScale, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 4) Classical Tufted Velvet Piano Bench tucked right under the cat
    const benchY = b.railTopY - 8;
    const benchHalfW = rc.isDaFeiYu ? 86 : 78;

    ctx.fillStyle = pal.woodDark;
    ctx.strokeStyle = pal.woodStroke;
    ctx.lineWidth = 1.4;
    drawRoundRect(ctx, b.cx - benchHalfW + 8, benchY + 6, 10, 26, 3);
    ctx.fill();
    ctx.stroke();
    drawRoundRect(ctx, b.cx + benchHalfW - 18, benchY + 6, 10, 26, 3);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = pal.woodMid;
    drawRoundRect(ctx, b.cx - benchHalfW, benchY + 2, benchHalfW * 2, 14, 5);
    ctx.fill();
    ctx.stroke();

    const cushionGrad = ctx.createLinearGradient(0, benchY - 14, 0, benchY + 6);
    cushionGrad.addColorStop(0, pal.benchClothTop);
    cushionGrad.addColorStop(1, pal.benchClothBot);
    ctx.fillStyle = cushionGrad;
    ctx.strokeStyle = '#360b14';
    ctx.lineWidth = 1.5;
    drawRoundRect(ctx, b.cx - benchHalfW - 4, benchY - 13, (benchHalfW + 4) * 2, 18, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 224, 210, 0.16)';
    drawRoundRect(ctx, b.cx - benchHalfW + 4, benchY - 11, (benchHalfW - 4) * 2, 4.5, 2.5);
    ctx.fill();
    ctx.fillStyle = pal.brassMid;
    for (const bx of [-42, 0, 42]) {
      ctx.beginPath();
      ctx.arc(b.cx + bx, benchY - 4, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5) THREE Tapered Concert Grand Piano Legs + Brass Casters + Golden 3-Pedal Lyre
    const drawGrandLeg = (lx: number, topY: number, botY: number, scale = 1.0) => {
      ctx.fillStyle = pal.woodDark;
      ctx.strokeStyle = pal.woodStroke;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(lx - 7.5 * scale, topY);
      ctx.lineTo(lx + 7.5 * scale, topY);
      ctx.lineTo(lx + 4.4 * scale, botY);
      ctx.lineTo(lx - 4.4 * scale, botY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Brass collar & rolling caster wheel
      ctx.fillStyle = pal.brassBright;
      ctx.fillRect(lx - 4.8 * scale, botY - 4, 9.6 * scale, 3.2);
      ctx.fillStyle = pal.brassMid;
      ctx.beginPath();
      ctx.arc(lx, botY + 2.4 * scale, 3.3 * scale, 0, Math.PI * 2);
      ctx.fill();
    };

    const legTop = b.apronBotY - 5;
    drawGrandLeg(b.cx - b.botHalfW + 24, legTop, b.apronBotY + 24, 1.0);
    drawGrandLeg(b.cx + b.botHalfW - 24, legTop, b.apronBotY + 24, 1.0);
    drawGrandLeg(b.cx + b.botHalfW - 56, legTop, b.apronBotY + 19, 0.84);

    // Ornate Center Brass 3-Pedal Lyre underneath the grand case
    const lyreX = b.cx;
    const lyreTopY = b.apronBotY - 2;
    const lyreBotY = b.apronBotY + 21;
    ctx.strokeStyle = pal.woodDark;
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(lyreX - 11, lyreTopY);
    ctx.lineTo(lyreX - 11, lyreBotY);
    ctx.moveTo(lyreX + 11, lyreTopY);
    ctx.lineTo(lyreX + 11, lyreBotY);
    ctx.stroke();
    ctx.strokeStyle = pal.brassBright;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(lyreX - 4, lyreTopY);
    ctx.lineTo(lyreX - 4, lyreBotY);
    ctx.moveTo(lyreX + 4, lyreTopY);
    ctx.lineTo(lyreX + 4, lyreBotY);
    ctx.stroke();
    ctx.fillStyle = pal.woodMid;
    ctx.strokeStyle = pal.woodStroke;
    ctx.lineWidth = 1.1;
    drawRoundRect(ctx, lyreX - 15, lyreBotY - 4, 30, 6.5, 2);
    ctx.fill();
    ctx.stroke();

    // 3 Golden Pedals (pianist's right foot = damper/sustain pedal on screen-left when facing cat!)
    const sustainDip = this.isSustainActive() ? 2.2 : 0;
    for (const [pxOff, dip] of [
      [-8, sustainDip],
      [0, 0],
      [8, 0],
    ]) {
      ctx.fillStyle = pal.brassBright;
      drawRoundRect(ctx, lyreX + pxOff - 2.4, lyreBotY + 1 + dip, 4.8, 5.5, 1.8);
      ctx.fill();
    }

    ctx.restore();
  }

  // ---- Layer 3: Bespoke 2D Cat Concert Attire (Skipped for DaFeiYu / AnimeChibi / 'none') ----

  private drawHeadOverlay(rc: Fishing2DRenderContext): void {
    const { ctx } = rc;
    const attire = this.resolveActiveAttire();
    if (attire === 'none' || rc.isDaFeiYu || rc.isAnimeChibi) return;

    // rc.faceTurnX is in subtle pixels (~[-3.6, 3.6]); match catEngine's chin shift scale
    const bx = rc.headX + rc.faceTurnX * 0.65;
    const by = rc.headY + 54;

    const drawBowtie = (isWhite: boolean): void => {
      const bowGrad = ctx.createLinearGradient(0, -8, 0, 8);
      if (isWhite) {
        bowGrad.addColorStop(0, '#ffffff');
        bowGrad.addColorStop(0.6, '#f6f2e8');
        bowGrad.addColorStop(1, '#e4ded0');
      } else {
        bowGrad.addColorStop(0, '#2a3040');
        bowGrad.addColorStop(0.5, '#151821');
        bowGrad.addColorStop(1, '#0b0d13');
      }
      ctx.fillStyle = bowGrad;
      ctx.strokeStyle = isWhite ? '#a8a090' : '#3b4254';
      ctx.lineWidth = 0.95;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(dir * 2.5, -1.5);
        ctx.bezierCurveTo(dir * 10, -8.5, dir * 18.5, -9.5, dir * 20, -5.5);
        ctx.bezierCurveTo(dir * 21, 0, dir * 21, 0, dir * 20, 5.5);
        ctx.bezierCurveTo(dir * 18.5, 9.5, dir * 10, 8.5, dir * 2.5, 1.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = isWhite ? 'rgba(160, 152, 136, 0.36)' : 'rgba(220, 226, 240, 0.24)';
        ctx.lineWidth = 0.75;
        ctx.beginPath();
        ctx.moveTo(dir * 5, -0.8);
        ctx.quadraticCurveTo(dir * 12, -3.5, dir * 16.5, -2.4);
        ctx.stroke();
        ctx.strokeStyle = isWhite ? '#a8a090' : '#3b4254';
        ctx.lineWidth = 0.95;
      }

      drawRoundRect(ctx, -4.3, -4.4, 8.6, 8.8, 3.2);
      ctx.fillStyle = isWhite ? '#fbf9f2' : '#141720';
      ctx.fill();
      ctx.strokeStyle = isWhite ? '#a8a090' : '#3e4659';
      ctx.lineWidth = 0.85;
      ctx.stroke();
    };

    const drawWingCollar = (pureWhite: boolean): void => {
      ctx.fillStyle = pureWhite ? '#ffffff' : '#fffef9';
      ctx.strokeStyle = '#bcb4a2';
      ctx.lineWidth = 1.0;
      for (const dir of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(dir * 4, -5);
        ctx.quadraticCurveTo(dir * 13, -9.5, dir * 20.5, -8);
        ctx.quadraticCurveTo(dir * 19.5, -1, dir * 16, 3.5);
        ctx.lineTo(dir * 5, 1.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    };

    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(rc.headTilt * 0.42);

    // 1) 'white-tie': Vienna Pure-White Silk Bowtie + Wing Collar + Piqué V-Plastron
    if (attire === 'white-tie') {
      const plkGrad = ctx.createLinearGradient(0, -3, 0, 32);
      plkGrad.addColorStop(0, '#fffdf7');
      plkGrad.addColorStop(1, '#ede8da');
      ctx.fillStyle = plkGrad;
      ctx.strokeStyle = '#c8c0ae';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-12.5, -3);
      ctx.lineTo(12.5, -3);
      ctx.quadraticCurveTo(10, 16, 0, 31);
      ctx.quadraticCurveTo(-10, 16, -12.5, -3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(175, 166, 148, 0.52)';
      ctx.lineWidth = 0.7;
      for (const px of [-4.2, 4.2]) {
        ctx.beginPath();
        ctx.moveTo(px, 2);
        ctx.lineTo(px * 0.55, 24);
        ctx.stroke();
      }

      for (const sy of [13.5, 22.5]) {
        ctx.fillStyle = '#dce2ec';
        ctx.beginPath();
        ctx.arc(0, sy, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#11131a';
        ctx.beginPath();
        ctx.arc(0, sy, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }

      drawWingCollar(false);
      drawBowtie(true);
      ctx.restore();
      return;
    }

    // 2) 'white-tux': Cropped Warm-Cream Dinner Jacket + Black Shawl Lapels + Black Bowtie
    if (attire === 'white-tux') {
      const coatGrad = ctx.createLinearGradient(0, -4, 0, 52);
      coatGrad.addColorStop(0, '#f8f3e8');
      coatGrad.addColorStop(0.55, '#f0e9da');
      coatGrad.addColorStop(1, '#e1d8c5');
      ctx.fillStyle = coatGrad;
      ctx.strokeStyle = '#bcb39e';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-16, -4);
      ctx.quadraticCurveTo(-38, 2, -46, 22);
      ctx.quadraticCurveTo(-48, 38, -42, 48);
      ctx.quadraticCurveTo(-20, 52, -5, 48);
      ctx.lineTo(0, 41);
      ctx.lineTo(5, 48);
      ctx.quadraticCurveTo(20, 52, 42, 48);
      ctx.quadraticCurveTo(48, 38, 46, 22);
      ctx.quadraticCurveTo(38, 2, 16, -4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#d4d0c6';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(-13, -3);
      ctx.lineTo(13, -3);
      ctx.lineTo(0, 38);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#dce2ec';
      ctx.beginPath();
      ctx.arc(0, 17, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#12151e';
      ctx.beginPath();
      ctx.arc(0, 17, 1.4, 0, Math.PI * 2);
      ctx.fill();

      for (const dir of [-1, 1]) {
        const shawlGrad = ctx.createLinearGradient(dir * 6, -4, dir * 24, 38);
        shawlGrad.addColorStop(0, '#272d3d');
        shawlGrad.addColorStop(0.55, '#161a24');
        shawlGrad.addColorStop(1, '#0e1118');
        ctx.fillStyle = shawlGrad;
        ctx.strokeStyle = '#384054';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(dir * 12, -4);
        ctx.quadraticCurveTo(dir * 26, 4, dir * 22, 20);
        ctx.quadraticCurveTo(dir * 15, 34, dir * 1.5, 40);
        ctx.lineTo(0, 36);
        ctx.quadraticCurveTo(dir * 10, 22, dir * 12, -4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      ctx.fillStyle = '#161a24';
      ctx.strokeStyle = '#3c4356';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(0, 41, 2.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Welted pocket + folded white pocket square on cat's left chest (screen-right)
      ctx.save();
      ctx.translate(27, 22);
      ctx.rotate(0.10);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#c8c2b4';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(-6, 0);
      ctx.lineTo(-2.5, -5.5);
      ctx.lineTo(1, -2.5);
      ctx.lineTo(4.5, -5);
      ctx.lineTo(6, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#181c26';
      drawRoundRect(ctx, -7, -0.5, 14, 2.4, 1);
      ctx.fill();
      ctx.restore();

      drawWingCollar(true);
      drawBowtie(false);
      ctx.restore();
      return;
    }

    // 3) 'chopin-cravat': Romantic 3-Tier Ruffled Ivory Silk Cravat + Pearl Brooch
    const cravatSway = Math.sin(this.getSwayPhase()) * (1.2 + this.getSwayEnergy() * 2.0);

    const stockGrad = ctx.createLinearGradient(-18, -8, 18, 4);
    stockGrad.addColorStop(0, '#ebe4d6');
    stockGrad.addColorStop(0.5, '#fffdf8');
    stockGrad.addColorStop(1, '#e6dfd0');
    ctx.fillStyle = stockGrad;
    ctx.strokeStyle = '#b9b09c';
    ctx.lineWidth = 0.95;
    drawRoundRect(ctx, -19, -8, 38, 11, 5);
    ctx.fill();
    ctx.stroke();

    const tiers: ReadonlyArray<{
      yTop: number;
      yBot: number;
      topW: number;
      botW: number;
      fillTop: string;
      fillBot: string;
      swayMult: number;
      ruffles: number;
    }> = [
      { yTop: 12, yBot: 43, topW: 11, botW: 23, fillTop: '#efe9dc', fillBot: '#dfd6c4', swayMult: 1.0, ruffles: 5 },
      { yTop: 6, yBot: 32, topW: 9.5, botW: 19, fillTop: '#f8f4ea', fillBot: '#eae2d2', swayMult: 0.65, ruffles: 4 },
      { yTop: 1, yBot: 22, topW: 7.5, botW: 14.5, fillTop: '#ffffff', fillBot: '#f3ede0', swayMult: 0.35, ruffles: 3 },
    ];

    for (const tr of tiers) {
      const sw = cravatSway * tr.swayMult;
      const tGrad = ctx.createLinearGradient(0, tr.yTop, 0, tr.yBot);
      tGrad.addColorStop(0, tr.fillTop);
      tGrad.addColorStop(1, tr.fillBot);
      ctx.fillStyle = tGrad;
      ctx.strokeStyle = '#bfb5a0';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-tr.topW, tr.yTop);
      ctx.lineTo(tr.topW, tr.yTop);
      ctx.quadraticCurveTo(
        tr.botW * 0.92 + sw,
        (tr.yTop + tr.yBot) * 0.55,
        tr.botW + sw,
        tr.yBot - 4,
      );

      const steps = tr.ruffles * 2;
      for (let i = steps; i >= 0; i--) {
        const u = i / steps;
        const x = -tr.botW + u * tr.botW * 2 + sw;
        const arch = Math.sin(u * Math.PI) * 4.2;
        const wave = Math.cos((u * 2 - 1) * Math.PI * tr.ruffles) * 2.2;
        ctx.lineTo(x, tr.yBot - 3.5 + arch + wave);
      }

      ctx.quadraticCurveTo(
        -tr.botW * 0.92 + sw,
        (tr.yTop + tr.yBot) * 0.55,
        -tr.topW,
        tr.yTop,
      );
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(170, 158, 138, 0.42)';
      ctx.lineWidth = 0.7;
      for (const frac of [-0.45, 0, 0.45]) {
        ctx.beginPath();
        ctx.moveTo(frac * tr.topW, tr.yTop + 2);
        ctx.quadraticCurveTo(
          frac * tr.botW * 0.7 + sw * 0.5,
          (tr.yTop + tr.yBot) * 0.55,
          frac * tr.botW * 0.8 + sw,
          tr.yBot - 2,
        );
        ctx.stroke();
      }
    }

    ctx.save();
    ctx.translate(0, 2);
    ctx.fillStyle = '#dce3ee';
    ctx.strokeStyle = '#6c768a';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.ellipse(0, 0, 5.2, 6.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const pearlGrad = ctx.createRadialGradient(-1.4, -2.0, 0.6, 0, 0, 5.2);
    pearlGrad.addColorStop(0, '#ffffff');
    pearlGrad.addColorStop(0.55, '#fbf4e6');
    pearlGrad.addColorStop(1, '#d9cdb8');
    ctx.fillStyle = pearlGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, 3.6, 5.0, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f8f1e2';
    ctx.strokeStyle = '#9aa3b2';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.ellipse(0, 9.2, 1.9, 2.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  // ---- Cheek Accessories (Sheet Music Stand & Brass Concert Lamp) ----

  private drawMiniatureSheetStand(
    ctx: CanvasRenderingContext2D,
    b: Piano2DBounds,
    pal: FinishPalette,
  ): void {
    // Perched on the left cheek block, angled toward the cat so the face stays 100% clear!
    const sx = b.cx - b.topHalfW + 26;
    const sy = b.railTopY + 3;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(-0.08);

    ctx.fillStyle = pal.woodMid;
    ctx.strokeStyle = pal.woodStroke;
    ctx.lineWidth = 1.3;
    drawRoundRect(ctx, -25, -36, 50, 34, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8f2e2';
    ctx.strokeStyle = '#9c8b70';
    ctx.lineWidth = 0.9;
    drawRoundRect(ctx, -22, -33, 21, 28, 2);
    ctx.fill();
    ctx.stroke();
    drawRoundRect(ctx, 1, -33, 21, 28, 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(72, 58, 42, 0.45)';
    ctx.lineWidth = 0.7;
    for (const pageX of [-19, 4]) {
      for (let staff = 0; staff < 3; staff++) {
        const y0 = -27 + staff * 8.5;
        for (let line = 0; line < 3; line++) {
          ctx.beginPath();
          ctx.moveTo(pageX, y0 + line * 2);
          ctx.lineTo(pageX + 15, y0 + line * 2);
          ctx.stroke();
        }
      }
    }

    const prog = this.getSheetProgress();
    const onRightPage = prog >= 0.5;
    const localP = onRightPage ? (prog - 0.5) * 2 : prog * 2;
    const row = Math.min(2, Math.floor(localP * 3));
    const col = (localP * 3) % 1;
    const dotX = (onRightPage ? 4 : -19) + col * 15;
    const dotY = -25 + row * 8.5;
    ctx.fillStyle = this.getTakeoverBlend() > 0.35 ? '#fde047' : '#d99b38';
    ctx.beginPath();
    ctx.arc(dotX, dotY, 2.1, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = pal.brassMid;
    drawRoundRect(ctx, -26, -4, 52, 4, 2);
    ctx.fill();
    ctx.restore();
  }

  private drawConcertLamp(
    ctx: CanvasRenderingContext2D,
    b: Piano2DBounds,
    pal: FinishPalette,
  ): void {
    const lx = b.cx + b.topHalfW - 22;
    const ly = b.railTopY + 3;
    const glowScale = (this.ambient ? 1.0 : 0.55) + Math.sin(this.lampBreathPhase) * 0.06;

    ctx.save();
    ctx.translate(lx, ly);

    // Warm candlelight glow cone falling gently onto the bass keys
    const glowGrad = ctx.createRadialGradient(-2, -23, 2, -6, -10, 44);
    glowGrad.addColorStop(0, `rgba(255, 232, 168, ${(0.40 * glowScale).toFixed(3)})`);
    glowGrad.addColorStop(0.55, `rgba(255, 206, 112, ${(0.12 * glowScale).toFixed(3)})`);
    glowGrad.addColorStop(1, 'rgba(255, 206, 112, 0)');
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(-4, -16, 44, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = pal.brassMid;
    ctx.strokeStyle = pal.brassDark;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(0, -1, 8.5, 3.0, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = pal.brassBright;
    ctx.lineWidth = 2.3;
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.quadraticCurveTo(3, -15, -3, -23);
    ctx.stroke();

    const shadeGrad = ctx.createLinearGradient(-13, -29, 7, -19);
    shadeGrad.addColorStop(0, pal.brassBright);
    shadeGrad.addColorStop(0.6, pal.brassMid);
    shadeGrad.addColorStop(1, pal.brassDark);
    ctx.fillStyle = shadeGrad;
    ctx.strokeStyle = '#53390e';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-13, -21);
    ctx.quadraticCurveTo(-4, -30, 6, -23);
    ctx.lineTo(4, -19);
    ctx.quadraticCurveTo(-4, -22, -11, -18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fff5cc';
    ctx.beginPath();
    ctx.ellipse(-4, -20, 4.8, 2.1, -0.15, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  // ---- Layer 4: Cat-Facing 2D Grand Piano Cabinet, Keys, Fallboard, Paws & Particles ----

  private drawPianoCabinet(rc: Fishing2DRenderContext): { b: Piano2DBounds; keyH: number } {
    const { ctx } = rc;
    const b = this.computeBounds(rc);
    const pal = this.getFinishPalette();
    const keyStates = this.getKeyStates();

    // =========================================================================
    // PART A: Rock-steady Cat-Facing Concert Grand Piano (drawn in Logical World Space
    //         by counter-translating -rc.catShiftY so it aligns sub-pixel with drawBackground
    //         AND hitTestPianoKey, never bobbing vertically with the cat's hopY!)
    // =========================================================================
    ctx.save();
    if (rc.catShiftY !== 0) {
      ctx.translate(0, -rc.catShiftY);
    }

    // 1) Miniature sheet music stand (left cheek) & warm brass concert lamp (right cheek)
    this.drawMiniatureSheetStand(ctx, b, pal);
    this.drawConcertLamp(ctx, b, pal);

    // 2) Main Cat-Facing Piano Cabinet Silhouette (narrower top at cat's side, wider bottom at viewer's side)
    const bodyGrad = ctx.createLinearGradient(0, b.railTopY, 0, b.apronBotY);
    bodyGrad.addColorStop(0, pal.woodTop);
    bodyGrad.addColorStop(0.62, pal.woodMid);
    bodyGrad.addColorStop(1, pal.woodDark);

    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = pal.woodStroke;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(b.cx - b.topHalfW, b.railTopY + 5);
    ctx.quadraticCurveTo(b.cx - b.topHalfW, b.railTopY, b.cx - b.topHalfW + 9, b.railTopY);
    ctx.lineTo(b.cx + b.topHalfW - 9, b.railTopY);
    ctx.quadraticCurveTo(b.cx + b.topHalfW, b.railTopY, b.cx + b.topHalfW, b.railTopY + 5);
    ctx.lineTo(b.cx + b.botHalfW, b.apronBotY - 6);
    ctx.quadraticCurveTo(b.cx + b.botHalfW, b.apronBotY, b.cx + b.botHalfW - 11, b.apronBotY);
    ctx.lineTo(b.cx - b.botHalfW + 11, b.apronBotY);
    ctx.quadraticCurveTo(b.cx - b.botHalfW, b.apronBotY, b.cx - b.botHalfW, b.apronBotY - 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Fine top-edge keyslip rail catchlight + gold hairline right along the cat-facing lip
    ctx.fillStyle = pal.specular;
    drawRoundRect(ctx, b.cx - b.topHalfW + 10, b.railTopY + 1.5, (b.topHalfW - 10) * 2, 3.0, 1.5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(235, 198, 114, 0.34)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(b.cx - b.innerTopHalfW, b.railTopY + 5.2);
    ctx.lineTo(b.cx + b.innerTopHalfW, b.railTopY + 5.2);
    ctx.stroke();

    // Recessed dark keybed well (between cat-side keyslip & viewer-side fallboard!)
    ctx.fillStyle = '#090b10';
    ctx.beginPath();
    ctx.moveTo(b.cx - b.innerTopHalfW - 2.5, b.keyTopY - 1.5);
    ctx.lineTo(b.cx + b.innerTopHalfW + 2.5, b.keyTopY - 1.5);
    ctx.lineTo(b.cx + b.innerBotHalfW + 2.5, b.keyBotY + 3);
    ctx.lineTo(b.cx - b.innerBotHalfW - 2.5, b.keyBotY + 3);
    ctx.closePath();
    ctx.fill();

    // 3) 18 Ivory White Keys — FACING THE CAT!
    //    - Playing tips sit at TOP (b.keyTopY, right under the cat's paws)
    //    - Keys hinge at BOTTOM (b.keyBotY, fallboard edge) and dip downward at TOP when struck!
    //    - Horizontal order mirrors screen-left = Treble (F5), screen-right = Bass (C3)!
    const whiteKeys = PIANO_KEYS.filter((k) => !k.isBlack);
    const blackKeys = PIANO_KEYS.filter((k) => k.isBlack);
    const showHints = this.shouldShowKeyHints();

    for (let i = 0; i < whiteKeys.length; i++) {
      const k = whiteKeys[i];
      const ks = keyStates.get(k.midi);
      const press = ks?.pressAmt ?? 0;
      const glow = ks?.glow ?? 0;
      const isPlayer = ks?.source === 'player';
      const isHovered = this.hoveredMidi === k.midi && glow <= 0.04;

      const u0 = i / PIANO_WHITE_COUNT;
      const u1 = (i + 1) / PIANO_WHITE_COUNT;
      // Note: screenU = 1 - u, so u1 is the LEFT screen edge and u0 is the RIGHT screen edge!
      const xTopLeft = this.keyNormToCanvasX(u1, 0, b) + 0.65;
      const xTopRight = this.keyNormToCanvasX(u0, 0, b) - 0.65;
      const xBotLeft = this.keyNormToCanvasX(u1, 1, b) + 0.7;
      const xBotRight = this.keyNormToCanvasX(u0, 1, b) - 0.7;

      const dipTip = press * 4.8; // Cat-side playing tip dips down into the keybed
      const dipRear = press * 0.7; // Fallboard hinge barely dips
      const topY = b.keyTopY + dipTip;
      const botY = b.keyBotY + dipRear;

      // Subtle cat-side dark recess slot exposed above the key tip when pressed
      if (dipTip > 0.4) {
        ctx.fillStyle = '#151822';
        ctx.beginPath();
        ctx.moveTo(xTopLeft, b.keyTopY);
        ctx.lineTo(xTopRight, b.keyTopY);
        ctx.lineTo(xTopRight, topY + 0.8);
        ctx.lineTo(xTopLeft, topY + 0.8);
        ctx.closePath();
        ctx.fill();
      }

      // Ivory key top surface (bright luminous ivory at cat-side tip -> soft shade toward fallboard)
      const keyGrad = ctx.createLinearGradient(0, topY, 0, botY);
      if (glow > 0.04) {
        keyGrad.addColorStop(0, isPlayer ? '#fff7c2' : '#fff3cd');
        keyGrad.addColorStop(0.55, isPlayer ? '#fde08a' : '#f7dda0');
        keyGrad.addColorStop(1, isPlayer ? '#eab53e' : '#dfb35c');
      } else if (isHovered) {
        keyGrad.addColorStop(0, '#ffffff');
        keyGrad.addColorStop(0.7, '#fcf6e4');
        keyGrad.addColorStop(1, '#ece3ce');
      } else {
        keyGrad.addColorStop(0, '#fefcf7');
        keyGrad.addColorStop(0.55, '#f6f1e6');
        keyGrad.addColorStop(1, '#e4dccd');
      }
      ctx.fillStyle = keyGrad;
      ctx.beginPath();
      ctx.moveTo(xTopLeft, topY);
      ctx.lineTo(xTopRight, topY);
      ctx.lineTo(xBotRight, botY);
      ctx.lineTo(xBotLeft, botY);
      ctx.closePath();
      ctx.fill();

      // Subtle cat-facing rounded ivory tip catchlight
      ctx.fillStyle = glow > 0.04 ? 'rgba(255, 255, 236, 0.65)' : 'rgba(255, 255, 255, 0.75)';
      ctx.fillRect(xTopLeft + 0.6, topY + 0.5, Math.max(0, xTopRight - xTopLeft - 1.2), 1.8);

      // Warm radial highlight glow on struck white key near the cat's paw zone
      if (glow > 0.08) {
        const cxKey = (xTopLeft + xTopRight) * 0.5;
        const cyKey = topY + (botY - topY) * 0.25;
        const gRad = ctx.createRadialGradient(cxKey, cyKey, 1, cxKey, cyKey, 15);
        gRad.addColorStop(0, `rgba(255, 244, 186, ${(glow * 0.52).toFixed(3)})`);
        gRad.addColorStop(1, 'rgba(253, 215, 102, 0)');
        ctx.fillStyle = gRad;
        ctx.beginPath();
        ctx.arc(cxKey, cyKey, 15, 0, Math.PI * 2);
        ctx.fill();
      }

      // Crisp key seam divider
      ctx.strokeStyle = 'rgba(42, 34, 28, 0.42)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(xTopLeft, topY);
      ctx.lineTo(xBotLeft, botY);
      ctx.stroke();

      // Optional Free-Play computer key hint on the cat-side open white key zone
      if (showHints && k.keyLabel) {
        ctx.fillStyle = glow > 0.1 ? '#573604' : 'rgba(86, 74, 62, 0.76)';
        ctx.font = '700 8.2px ui-monospace, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(k.keyLabel, (xTopLeft + xTopRight) * 0.5, topY + 11.5);
      }
    }

    // 4) 12 Raised Beveled Ebony Black Keys — FACING THE CAT!
    //    Anchored at the FAR/BOTTOM fallboard edge (b.keyBotY) and extending UPWARD toward the cat!
    const keyH = b.keyBotY - b.keyTopY;
    const blackTipYBase = b.keyTopY + keyH * BLACK_KEY_TIP_FRAC;
    const blackHalfNorm = 0.305 / PIANO_WHITE_COUNT;

    for (const k of blackKeys) {
      const ks = keyStates.get(k.midi);
      const press = ks?.pressAmt ?? 0;
      const glow = ks?.glow ?? 0;
      const isPlayer = ks?.source === 'player';
      const isHovered = this.hoveredMidi === k.midi && glow <= 0.04;

      const centerNorm = (k.whitePos + 0.5) / PIANO_WHITE_COUNT;
      // Cat-facing horizontal mirror: +halfNorm is LEFT on screen, -halfNorm is RIGHT on screen!
      const xTipLeft = this.keyNormToCanvasX(centerNorm + blackHalfNorm * 0.94, BLACK_KEY_TIP_FRAC, b);
      const xTipRight = this.keyNormToCanvasX(centerNorm - blackHalfNorm * 0.94, BLACK_KEY_TIP_FRAC, b);
      const xBotLeft = this.keyNormToCanvasX(centerNorm + blackHalfNorm, 1.0, b);
      const xBotRight = this.keyNormToCanvasX(centerNorm - blackHalfNorm, 1.0, b);

      const dipTip = press * 3.4;
      const dipRear = press * 0.7;
      const tipY = blackTipYBase + dipTip;
      const botY = b.keyBotY + dipRear;
      const bevelH = Math.max(2.2, 4.8 - press * 2.0);

      // Soft cast shadow onto adjacent white keys (falling subtly upper-left away from right concert lamp)
      ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
      ctx.beginPath();
      ctx.moveTo(xTipLeft - 2.2, tipY - bevelH - 1.2);
      ctx.lineTo(xTipRight + 1.0, tipY - bevelH - 0.8);
      ctx.lineTo(xBotRight + 1.4, botY);
      ctx.lineTo(xBotLeft - 2.6, botY);
      ctx.closePath();
      ctx.fill();

      // Cat-facing front sloping chamfer of the raised ebony key (points UP toward cat!)
      ctx.fillStyle = glow > 0.04 ? '#b8831f' : isHovered ? '#383e4d' : '#10131a';
      ctx.beginPath();
      ctx.moveTo(xTipLeft - 0.4, tipY - bevelH);
      ctx.lineTo(xTipRight + 0.4, tipY - bevelH);
      ctx.lineTo(xTipRight, tipY);
      ctx.lineTo(xTipLeft, tipY);
      ctx.closePath();
      ctx.fill();

      // Main ebony top face running from cat-facing tip DOWN to fallboard anchor (b.keyBotY)
      const bGrad = ctx.createLinearGradient(0, tipY, 0, botY);
      if (glow > 0.04) {
        bGrad.addColorStop(0, isPlayer ? '#fde08a' : '#ebc46e');
        bGrad.addColorStop(0.45, isPlayer ? '#d4a334' : '#b88a2e');
        bGrad.addColorStop(1, isPlayer ? '#805d14' : '#694e16');
      } else if (isHovered) {
        bGrad.addColorStop(0, '#3a4050');
        bGrad.addColorStop(0.7, '#262b36');
        bGrad.addColorStop(1, '#1a1d26');
      } else {
        bGrad.addColorStop(0, '#2c313e');
        bGrad.addColorStop(0.55, '#1d202a');
        bGrad.addColorStop(1, '#11131a');
      }
      ctx.fillStyle = bGrad;
      ctx.strokeStyle = '#08090d';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(xTipLeft, tipY);
      ctx.lineTo(xTipRight, tipY);
      ctx.lineTo(xBotRight, botY);
      ctx.lineTo(xBotLeft, botY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Subtle glossy highlight strip along top surface of the ebony key
      ctx.fillStyle = glow > 0.04 ? 'rgba(255, 248, 214, 0.36)' : 'rgba(255, 255, 255, 0.14)';
      ctx.beginPath();
      ctx.moveTo(xTipLeft + 1.6, tipY + 2.2);
      ctx.lineTo(xTipRight - 1.6, tipY + 2.2);
      ctx.lineTo(xBotRight - 2.0, botY - 4.0);
      ctx.lineTo(xBotLeft + 2.0, botY - 4.0);
      ctx.closePath();
      ctx.fill();
    }

    // 5) Classic Crimson Red Felt Key-Back Strip along the fallboard edge (b.keyBotY!)
    ctx.fillStyle = pal.feltColor;
    ctx.fillRect(b.cx - b.innerBotHalfW - 1, b.keyBotY - 0.5, (b.innerBotHalfW + 1) * 2, 3.8);

    // 6) Viewer-Side Glossy Sloped Fallboard / Nameboard (below keys, featuring golden KUROCAT logo!)
    const fallTopY = b.keyBotY + 3.0;
    const fallHalfWTop = b.innerBotHalfW + 10;
    const fallHalfWBot = b.botHalfW - 2;
    const fallGrad = ctx.createLinearGradient(0, fallTopY, 0, b.fallBotY);
    fallGrad.addColorStop(0, pal.woodEdge);
    fallGrad.addColorStop(0.28, pal.woodTop);
    fallGrad.addColorStop(1, pal.woodMid);
    ctx.fillStyle = fallGrad;
    ctx.strokeStyle = pal.woodStroke;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(b.cx - fallHalfWTop, fallTopY);
    ctx.lineTo(b.cx + fallHalfWTop, fallTopY);
    ctx.lineTo(b.cx + fallHalfWBot, b.fallBotY);
    ctx.lineTo(b.cx - fallHalfWBot, b.fallBotY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Curved specular lacquer gleam across fallboard
    ctx.fillStyle = pal.specular;
    drawRoundRect(
      ctx,
      b.cx - fallHalfWTop + 10,
      fallTopY + 2.4,
      (fallHalfWTop - 10) * 2,
      4.4,
      2.2,
    );
    ctx.fill();

    // Subtle brass hinge pins on both ends of the fallboard
    ctx.fillStyle = pal.brassMid;
    for (const dir of [-1, 1]) {
      drawRoundRect(ctx, b.cx + dir * (b.innerBotHalfW - 6) - 3, fallTopY + 1.5, 6, 2.2, 1);
      ctx.fill();
    }

    // Classic golden brass nameplate "KuroCat" centered on the fallboard
    ctx.fillStyle = pal.logoColor;
    ctx.font = '700 9px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('K u r o C a t', b.cx, (fallTopY + b.fallBotY) * 0.5 + 0.5);

    // 7) Grand Piano Front Apron / Curved Rim (viewer-facing lower body + inlaid gold trim!)
    const apronGrad = ctx.createLinearGradient(0, b.fallBotY, 0, b.apronBotY);
    apronGrad.addColorStop(0, pal.woodMid);
    apronGrad.addColorStop(0.35, pal.woodDark);
    apronGrad.addColorStop(1, pal.isLightCase ? '#b9ac94' : '#08090e');
    ctx.fillStyle = apronGrad;
    ctx.beginPath();
    ctx.moveTo(b.cx - b.botHalfW + 2, b.fallBotY + 0.5);
    ctx.lineTo(b.cx + b.botHalfW - 2, b.fallBotY + 0.5);
    ctx.lineTo(b.cx + b.botHalfW, b.apronBotY - 5);
    ctx.quadraticCurveTo(b.cx + b.botHalfW, b.apronBotY, b.cx + b.botHalfW - 10, b.apronBotY);
    ctx.lineTo(b.cx - b.botHalfW + 10, b.apronBotY);
    ctx.quadraticCurveTo(b.cx - b.botHalfW, b.apronBotY, b.cx - b.botHalfW, b.apronBotY - 5);
    ctx.closePath();
    ctx.fill();

    // Crisp bevel seam between fallboard and grand apron
    ctx.strokeStyle = pal.woodEdge;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(b.cx - b.botHalfW + 6, b.fallBotY + 1);
    ctx.lineTo(b.cx + b.botHalfW - 6, b.fallBotY + 1);
    ctx.stroke();

    // Fine inlaid gold concert rim trim line
    ctx.strokeStyle = pal.isLightCase
      ? 'rgba(186, 138, 42, 0.58)'
      : 'rgba(235, 198, 114, 0.45)';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(b.cx - b.innerBotHalfW + 2, b.fallBotY + 9.5);
    ctx.lineTo(b.cx + b.innerBotHalfW - 2, b.fallBotY + 9.5);
    ctx.stroke();

    ctx.restore(); // Back to cat-local (catShiftY-translated) coordinate space!
    return { b, keyH };
  }

  private drawForeground(rc: Fishing2DRenderContext): void {
    const { ctx } = rc;
    const { b, keyH } = this.drawPianoCabinet(rc);
    const paws = this.getPaws();
    const particles = this.getParticles();

    // =========================================================================
    // PART B: Real Cat Paws (or DaFeiYu / AnimeChibi Arms) Reaching onto the Cat-Facing Keys!
    //   - Anatomical match: Piano faces cat -> cat's RIGHT hand ('R', treble) is on SCREEN-LEFT,
    //     cat's LEFT hand ('L', bass) is on SCREEN-RIGHT — ZERO crossed arms!
    //   - White keys land near TOP cat-side tips (yFrac ~ 0.24);
    //     Black keys reach slightly deeper toward fallboard (yFrac ~ 0.62)!
    // =========================================================================
    const leftShIsScreenLeft = rc.leftShoulder.x <= rc.rightShoulder.x;
    const attire = this.resolveActiveAttire();

    for (const side of ['L', 'R'] as const) {
      const paw = paws[side];
      const yFrac = paw.onBlack ? 0.62 : 0.24;
      const pxWorld = this.keyNormToCanvasX(paw.x, yFrac, b);
      const hoverLift = (1 - paw.press) * 14;
      const baseWorldY = b.keyTopY + keyH * yFrac;
      const pyWorld = Math.min(b.keyBotY - 12, baseWorldY - hoverLift + paw.press * 4.2);

      // Convert target from logical world Y into cat-local (catShiftY-translated) Y
      const px = pxWorld;
      const py = pyWorld - rc.catShiftY;

      // Cat faces viewer: musical 'R' (treble, screen-left) pairs with screen-left shoulder;
      // musical 'L' (bass, screen-right) pairs with screen-right shoulder!
      const wantScreenLeft = side === 'R';
      const useLeft = wantScreenLeft ? leftShIsScreenLeft : !leftShIsScreenLeft;
      const armSide: 'left' | 'right' = useLeft ? 'left' : 'right';
      const shoulder = useLeft ? rc.leftShoulder : rc.rightShoulder;

      rc.drawArm(armSide, shoulder.x, shoulder.y, px, py, paw.squash * 0.45);

      // Render bespoke pianist sleeves / French cuffs on 2D cats (skipped on DaFeiYu / AnimeChibi)
      if (
        (attire === 'white-tie' || attire === 'white-tux') &&
        !rc.isDaFeiYu &&
        !rc.isAnimeChibi
      ) {
        this.drawArmAttire(ctx, attire, armSide, shoulder.x, shoulder.y, px, py);
      }
    }

    // =========================================================================
    // PART C: Delicate Rising Classical Musical Note Particles (World Space)
    // =========================================================================
    ctx.save();
    if (rc.catShiftY !== 0) {
      ctx.translate(0, -rc.catShiftY);
    }

    for (const pt of particles) {
      const u = clamp(pt.age / Math.max(0.01, pt.lifetime), 0, 1);
      const alpha = u < 0.16 ? u / 0.16 : Math.pow(1 - (u - 0.16) / 0.84, 1.35);
      const startX = this.keyNormToCanvasX(pt.normX, 0.28, b);
      const awayDir = startX < b.cx ? -1 : 1;
      const x =
        startX + awayDir * u * 26 + Math.sin(pt.age * 4.8 + pt.id) * 6 + pt.driftX * u * 60;
      const y = b.keyTopY - 8 - u * 116;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.font = `700 ${Math.round(pt.size * (0.9 + u * 0.22))}px Georgia, "Segoe UI Symbol", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor =
        pt.source === 'player' ? 'rgba(253, 224, 71, 0.72)' : 'rgba(234, 179, 8, 0.45)';
      ctx.shadowBlur = pt.source === 'player' ? 10 : 6;
      ctx.fillStyle = pt.color;
      ctx.fillText(pt.glyph, x, y);
      ctx.restore();
    }

    ctx.restore();
  }

  private drawArmAttire(
    ctx: CanvasRenderingContext2D,
    attire: 'white-tie' | 'white-tux',
    armSide: 'left' | 'right',
    sx: number,
    sy: number,
    px: number,
    py: number,
  ): void {
    const dx = px - sx;
    const dy = py - sy;
    const len = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / len;
    const uy = dy / len;
    const wristDist = Math.max(6, len - 8);
    const wx = sx + ux * wristDist;
    const wy = sy + uy * wristDist;

    const bowSide = armSide === 'left' ? -1 : 1;
    const bowAmp = Math.min(7.5, len * 0.052);
    const midX = (sx + wx) * 0.5 + bowSide * bowAmp * Math.abs(uy);
    const midY = (sy + wy) * 0.5 + bowAmp * 0.45 * Math.abs(ux);

    const evalQ = (t: number) => {
      const m = 1 - t;
      return {
        x: m * m * sx + 2 * m * t * midX + t * t * wx,
        y: m * m * sy + 2 * m * t * midY + t * t * wy,
      };
    };
    const evalTan = (t: number) => {
      const tx = 2 * (1 - t) * (midX - sx) + 2 * t * (wx - midX);
      const ty = 2 * (1 - t) * (midY - sy) + 2 * t * (wy - midY);
      const tl = Math.max(1e-4, Math.hypot(tx, ty));
      return { x: tx / tl, y: ty / tl };
    };

    const tEnd = 0.80;
    const wristPt = evalQ(tEnd);
    const wristTan = evalTan(tEnd);
    const wristAng = Math.atan2(wristTan.y, wristTan.x);
    const isScreenLeft = armSide === 'left';

    ctx.save();
    if (attire === 'white-tux') {
      const segs = 10;
      const leftEdge: Array<{ x: number; y: number }> = [];
      const rightEdge: Array<{ x: number; y: number }> = [];
      for (let si = 0; si <= segs; si++) {
        const u = si / segs;
        const t = u * tEnd;
        const pt = evalQ(t);
        const tan = evalTan(t);
        const nx = -tan.y;
        const ny = tan.x;
        const rad = 16.4 + (11.6 - 16.4) * u;
        leftEdge.push({ x: pt.x + nx * rad, y: pt.y + ny * rad });
        rightEdge.push({ x: pt.x - nx * rad, y: pt.y - ny * rad });
      }

      const capGrad = ctx.createRadialGradient(sx - 3, sy - 4, 2, sx, sy, 18);
      capGrad.addColorStop(0, '#faf5ea');
      capGrad.addColorStop(1, '#e6dfd0');
      ctx.fillStyle = capGrad;
      ctx.beginPath();
      ctx.arc(sx, sy, 16.2, 0, Math.PI * 2);
      ctx.fill();

      const slvGrad = ctx.createLinearGradient(sx, sy, wristPt.x, wristPt.y);
      slvGrad.addColorStop(0, '#f8f3e8');
      slvGrad.addColorStop(0.55, '#eee7d8');
      slvGrad.addColorStop(1, '#e2dac8');
      ctx.fillStyle = slvGrad;
      ctx.strokeStyle = '#b4ab97';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(leftEdge[0].x, leftEdge[0].y);
      for (let si = 1; si <= segs; si++) ctx.lineTo(leftEdge[si].x, leftEdge[si].y);
      for (let si = segs; si >= 0; si--) ctx.lineTo(rightEdge[si].x, rightEdge[si].y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const hiEdge = isScreenLeft ? rightEdge : leftEdge;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(hiEdge[1].x, hiEdge[1].y);
      for (let si = 2; si < segs; si++) ctx.lineTo(hiEdge[si].x, hiEdge[si].y);
      ctx.stroke();

      ctx.translate(wristPt.x, wristPt.y);
      ctx.rotate(wristAng);

      const btnSide = isScreenLeft ? -7.2 : 7.2;
      ctx.fillStyle = '#181c26';
      ctx.beginPath();
      ctx.arc(-8.5, btnSide, 1.4, 0, Math.PI * 2);
      ctx.arc(-4.2, btnSide, 1.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#c5bdb0';
      ctx.lineWidth = 1.0;
      drawRoundRect(ctx, -0.5, -10.6, 6.8, 21.2, 2.8);
      ctx.fill();
      ctx.stroke();

      const linkY = isScreenLeft ? -6.2 : 6.2;
      ctx.fillStyle = '#dce2ec';
      ctx.beginPath();
      ctx.arc(3.0, linkY, 2.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#141822';
      ctx.beginPath();
      ctx.arc(3.0, linkY, 1.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // 'white-tie': Sleek pure-white French shirt cuff on bare furry wrist
      ctx.translate(wristPt.x, wristPt.y);
      ctx.rotate(wristAng);

      ctx.fillStyle = '#fffdf7';
      ctx.strokeStyle = '#b9b09d';
      ctx.lineWidth = 1.05;
      drawRoundRect(ctx, -1.0, -10.6, 7.2, 21.2, 2.8);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = 'rgba(170, 162, 146, 0.45)';
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(1.2, -9.2);
      ctx.lineTo(1.2, 9.2);
      ctx.stroke();

      const linkY = isScreenLeft ? -6.2 : 6.2;
      ctx.fillStyle = '#dce2ec';
      ctx.beginPath();
      ctx.arc(3.2, linkY, 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#11141c';
      ctx.beginPath();
      ctx.arc(3.2, linkY, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---- Direct Interactive Mouse Click & Glissando Drag on the Cat-Facing 2D Keys ----

  private clientToLogical(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const cssX = clientX - rect.left;
    const cssY = clientY - rect.top;
    const vp = this.engine.getLogicalViewportTransform();
    return {
      x: (cssX - vp.offsetX) / Math.max(0.01, vp.uniformScale),
      y: (cssY - vp.offsetY) / Math.max(0.01, vp.uniformScale),
    };
  }

  private hitTestPianoKey(lx: number, ly: number): PianoKeyDef | null {
    const b = this.lastBounds;
    if (ly < b.keyTopY - 4 || ly > b.keyBotY + 4) return null;

    const keyH = Math.max(1, b.keyBotY - b.keyTopY);
    const yFrac = clamp((ly - b.keyTopY) / keyH, 0, 1);
    const halfW = b.innerTopHalfW + (b.innerBotHalfW - b.innerTopHalfW) * yFrac;
    const screenU = (lx - (b.cx - halfW)) / (halfW * 2);
    if (screenU < 0 || screenU > 1) return null;

    // Cat-facing horizontal mirror: screen-left = treble (1), screen-right = bass (0)
    const normX = 1 - screenU;

    // 1) Check raised black keys FIRST (far/bottom 60% of key length, anchored at fallboard)
    if (yFrac >= BLACK_KEY_TIP_FRAC - 0.04) {
      const blackHalfNorm = 0.34 / PIANO_WHITE_COUNT;
      for (const k of PIANO_KEYS) {
        if (!k.isBlack) continue;
        const centerNorm = (k.whitePos + 0.5) / PIANO_WHITE_COUNT;
        if (Math.abs(normX - centerNorm) <= blackHalfNorm) {
          return k;
        }
      }
    }

    // 2) White key slot (uninterrupted across cat-side top edge and between black keys)
    const whiteIdx = clamp(Math.floor(normX * PIANO_WHITE_COUNT), 0, PIANO_WHITE_COUNT - 1);
    return PIANO_KEYS.find((k) => !k.isBlack && k.whitePos === whiteIdx) ?? null;
  }

  private triggerPointerKey(key: PianoKeyDef, velocity: number): void {
    if (this.opts.onUserKeyDown) {
      if (!this.perf) {
        this.localLastPlayerAt = performance.now();
        this.notifyNoteOn(key.midi, velocity, key.defaultHand);
      }
      this.opts.onUserKeyDown(key.midi, velocity, key.defaultHand);
      return;
    }

    if (this.perf) {
      this.perf.synth.unlock();
      this.perf.triggerKey(key.midi, {
        hand: key.defaultHand,
        vel: velocity,
        source: 'player',
      });
    } else {
      this.localLastPlayerAt = performance.now();
      this.notifyNoteOn(key.midi, velocity, key.defaultHand);
    }
  }

  private releasePointerMidi(midi: number): void {
    if (this.opts.onUserKeyUp) {
      if (!this.perf) {
        this.notifyNoteOff(midi);
      }
      this.opts.onUserKeyUp(midi);
      return;
    }

    if (this.perf) {
      this.perf.releaseKey(midi);
    } else {
      this.notifyNoteOff(midi);
    }
  }

  private cancelPendingWinDrag(): void {
    if (this.pendingDragHoldTimer !== null) {
      window.clearTimeout(this.pendingDragHoldTimer);
      this.pendingDragHoldTimer = null;
    }
    if (this.pendingDragPointerId !== null) {
      try {
        if (this.canvas.hasPointerCapture?.(this.pendingDragPointerId)) {
          this.canvas.releasePointerCapture(this.pendingDragPointerId);
        }
      } catch {
        // ignore pointer capture errors
      }
      this.pendingDragPointerId = null;
    }
    this.pendingWinDrag = false;
  }

  private armPendingWindowDrag(clientX: number, clientY: number, pointerId: number | null): void {
    this.cancelPendingWinDrag();
    if (!this.onDragWindowRequested) return;
    this.pendingWinDrag = true;
    this.pendingDragX = clientX;
    this.pendingDragY = clientY;
    this.pendingDragPointerId = pointerId;
    if (pointerId !== null) {
      try {
        this.canvas.setPointerCapture?.(pointerId);
      } catch {
        // ignore pointer capture errors
      }
    }
    this.pendingDragHoldTimer = window.setTimeout(() => {
      if (this.active && this.pendingWinDrag) {
        this.cancelPendingWinDrag();
        this.onDragWindowRequested?.();
      }
    }, 300);
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.active || e.button !== 0) return;
    this.lastPointerDownAt = performance.now();
    this.cancelPendingWinDrag();
    const pt = this.clientToLogical(e.clientX, e.clientY);
    const key = this.hitTestPianoKey(pt.x, pt.y);
    if (!key) {
      this.armPendingWindowDrag(e.clientX, e.clientY, e.pointerId);
      return;
    }
    this.pointerDown = true;
    this.pointerMidi = key.midi;
    this.hoveredMidi = key.midi;
    this.triggerPointerKey(key, 0.85);
  };

  private readonly onMouseDownFallback = (e: MouseEvent): void => {
    if (!this.active || e.button !== 0) return;
    if (performance.now() - this.lastPointerDownAt < 50 || this.pendingWinDrag) return;
    const pt = this.clientToLogical(e.clientX, e.clientY);
    if (this.hitTestPianoKey(pt.x, pt.y)) return;
    this.armPendingWindowDrag(e.clientX, e.clientY, null);
  };

  private readonly onMouseMoveFallback = (e: MouseEvent): void => {
    if (!this.active || !this.pendingWinDrag || this.pendingDragPointerId !== null) return;
    if ((e.buttons & 1) === 0) {
      this.cancelPendingWinDrag();
      return;
    }
    if (Math.hypot(e.clientX - this.pendingDragX, e.clientY - this.pendingDragY) >= 4) {
      this.cancelPendingWinDrag();
      this.onDragWindowRequested?.();
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.active) return;
    if (this.pendingWinDrag) {
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        this.cancelPendingWinDrag();
        return;
      }
      if (Math.hypot(e.clientX - this.pendingDragX, e.clientY - this.pendingDragY) >= 4) {
        this.cancelPendingWinDrag();
        this.onDragWindowRequested?.();
      }
      return;
    }
    const pt = this.clientToLogical(e.clientX, e.clientY);
    const key = this.hitTestPianoKey(pt.x, pt.y);
    this.hoveredMidi = key ? key.midi : null;
    this.canvas.style.cursor = key ? 'pointer' : (this.onDragWindowRequested ? 'grab' : '');
    if (!this.pointerDown || !key || key.midi === this.pointerMidi) return;
    if (this.pointerMidi !== null) {
      this.releasePointerMidi(this.pointerMidi);
    }
    this.pointerMidi = key.midi;
    this.triggerPointerKey(key, 0.78);
  };

  private readonly onWindowBlur = (): void => {
    if (!this.pointerDown) return;
    this.pointerDown = false;
    if (this.pointerMidi !== null) {
      this.releasePointerMidi(this.pointerMidi);
      this.pointerMidi = null;
    }
  };

  private readonly onPointerUp = (): void => {
    this.cancelPendingWinDrag();
    if (!this.pointerDown) return;
    this.pointerDown = false;
    if (this.pointerMidi !== null) {
      this.releasePointerMidi(this.pointerMidi);
      this.pointerMidi = null;
    }
  };
}
