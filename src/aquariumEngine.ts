import {
  AQUARIUM_SPECIES,
  AQUARIUM_SPECIES_MAP,
  drawCrabSignText,
  resolveAquariumThemeByClock,
  type AquariumDockSide,
  type AquariumFishEntry,
  type AquariumSpeciesId,
  type AquariumTimeTheme,
} from './aquariumTypes';
import { isCoopFishingCatchId } from './fishingTypes';
import { drawRoundRect } from './roundRectCompat';
import {
  ensureStudioCoopSprites,
  getCoop2DSpriteCanvas,
  getCoopPairPartnerCanvas,
  type CoopPairPartnerRole,
  type CoopPairPartnerSpeciesId,
} from './coopFishProcedural';

const TAU = Math.PI * 2;
const STRIP_COUNT = 24;

function isSplitPairSpecies(id: AquariumSpeciesId): id is CoopPairPartnerSpeciesId {
  return id === 'kissing_gourami' || id === 'twin_seadragon';
}

function swimmerKey(speciesId: AquariumSpeciesId, pairRole?: CoopPairPartnerRole): string {
  return pairRole ? `${speciesId}:${pairRole}` : speciesId;
}

type PairInteractionPhase = 'free' | 'approaching' | 'interacting' | 'parting';

interface PairInteractionState {
  speciesId: CoopPairPartnerSpeciesId;
  phase: PairInteractionPhase;
  timer: number;
  duration: number;
  meetX: number;
  meetY: number;
  effectPhase: number;
  fxAccum: number;
}

interface PairEffectParticle {
  kind: 'heart' | 'sparkle';
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  age: number;
  life: number;
  color: string;
  rot: number;
  swayPhase: number;
}

interface Swimmer {
  uid: string;
  speciesId: AquariumSpeciesId;
  pairRole?: CoopPairPartnerRole;
  entry: AquariumFishEntry;
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
  facing: number; // +1 right, -1 left (source sprites face left, so flip when facing > 0)
  dirScale: number; // smoothed -1..+1 horizontal scale for gentle turning
  swimPhase: number;
  bobPhase: number;
  pauseTimer: number;
  puffAmount: number;
  pokeGlow: number;
  hopOffset: number;
  hopVel: number;
  entering: number; // 1 -> 0 splash arrival arc
  enterStartX: number;
  enterStartY: number;
  enterEndX: number;
  enterEndY: number;
}

interface AmbientBubble {
  x: number;
  y: number;
  r: number;
  vy: number;
  wobblePhase: number;
  wobbleFreq: number;
  color: string;
  alpha: number;
}

interface WaterSplash {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
  color: string;
}

interface KelpBlade {
  xRatio: number;
  heightRatio: number;
  midW: number;
  lean: number;
  phase: number;
  freq: number;
  hueShift: number;
  waveFreq: number;
  layer: 'back' | 'front';
}

interface WaterMote {
  xRatio: number;
  yRatio: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  freq: number;
  alpha: number;
  warm: boolean;
}

interface Pebble {
  xRatio: number;
  yOffsetPx: number;
  rx: number;
  ry: number;
  rot: number;
  baseColor: string;
  hiColor: string;
  shadowColor: string;
}

interface CoralTuft {
  xRatio: number;
  yOffsetPx: number;
  scale: number;
  baseColor: string;
  midColor: string;
  tipColor: string;
  seed: number;
}

interface Seashell {
  xRatio: number;
  yOffsetPx: number;
  size: number;
  rot: number;
  color: string;
  hiColor: string;
}

export interface AquariumEngineOptions {
  canvas: HTMLCanvasElement;
  locale: () => string;
  onFishClicked?: (entry: AquariumFishEntry, screenX: number, screenY: number) => void;
}

export class IllustratedAquariumEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly getLocale: () => string;
  private readonly onFishClicked?: (entry: AquariumFishEntry, screenX: number, screenY: number) => void;

  private width = 360;
  private height = 230;
  private dpr = 1;
  private rafId: number | null = null;
  private lastTs = 0;
  private destroyed = false;
  private windowVisible = true;

  private sprites = new Map<AquariumSpeciesId, HTMLImageElement>();
  private swimmers: Swimmer[] = [];
  private pairStates = new Map<CoopPairPartnerSpeciesId, PairInteractionState>();
  private pairEffects: PairEffectParticle[] = [];
  private bubbles: AmbientBubble[] = [];
  private splashes: WaterSplash[] = [];
  private plants: KelpBlade[] = [];
  private motes: WaterMote[] = [];
  private pebbles: Pebble[] = [];
  private corals: CoralTuft[] = [];
  private shells: Seashell[] = [];

  // Reusable small offscreen buffer for silky bi-directionally feathered volumetric god-rays
  private rayBuffer: HTMLCanvasElement | null = null;
  private rayCtx: CanvasRenderingContext2D | null = null;

  private theme: AquariumTimeTheme = resolveAquariumThemeByClock();
  private lastThemeCheckMs = 0;
  private showLabels = true;
  private showCrownDecor = false;

  // Incremental phases (NEVER `elapsed * dynamicFreq`!)
  private surfacePhase = 0;
  private causticPhase = 0;
  private crownSparklePhase = 0;
  private bubbleSpawnAccum = 0;

  private resizeObserver: ResizeObserver | null = null;
  private readonly handleVisibilityBound: () => void;
  private readonly handleClickBound: (ev: MouseEvent) => void;

  constructor(opts: AquariumEngineOptions) {
    this.canvas = opts.canvas;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Aquarium 2D canvas context unavailable');
    }
    this.ctx = ctx;
    this.getLocale = opts.locale;
    this.onFishClicked = opts.onFishClicked;

    this.preloadSprites();
    void ensureStudioCoopSprites();
    this.initScenery();
    this.resizeToCanvas();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        window.requestAnimationFrame(() => {
          if (!this.destroyed) this.resizeToCanvas();
        });
      });
      this.resizeObserver.observe(this.canvas);
    }

    this.handleVisibilityBound = () => {
      if (document.hidden || !this.windowVisible) {
        this.pauseLoop();
      } else {
        this.startLoop();
      }
    };
    this.handleClickBound = (ev: MouseEvent) => this.handleCanvasClick(ev);

    document.addEventListener('visibilitychange', this.handleVisibilityBound);
    this.canvas.addEventListener('click', this.handleClickBound);
    this.startLoop();
  }

  private preloadSprites(): void {
    for (const spec of AQUARIUM_SPECIES) {
      const img = new Image();
      img.decoding = 'async';
      img.src = spec.spriteUrl;
      this.sprites.set(spec.id, img);
    }
  }

  private initScenery(): void {
    // Rich layered left & right watercolor kelp forest framing the Atlantis palace & sunken crown
    // while keeping the open center swimming basin clean and luminous (matches 3D garden.ts).
    this.plants = [
      // Back depth layer (emerald-teal silhouettes framing far left, behind palace shoulders, and right wall)
      { xRatio: 0.022, heightRatio: 0.62, midW: 11.5, lean: 14, phase: 0.3, freq: 0.88, hueShift: -8, waveFreq: 1.9, layer: 'back' },
      { xRatio: 0.056, heightRatio: 0.54, midW: 10.5, lean: -8, phase: 1.7, freq: 0.96, hueShift: -2, waveFreq: 2.2, layer: 'back' },
      { xRatio: 0.098, heightRatio: 0.44, midW: 9.5, lean: 11, phase: 2.9, freq: 1.04, hueShift: 5, waveFreq: 2.0, layer: 'back' },
      { xRatio: 0.292, heightRatio: 0.32, midW: 8.5, lean: 12, phase: 4.1, freq: 1.12, hueShift: 2, waveFreq: 2.3, layer: 'back' },
      { xRatio: 0.778, heightRatio: 0.36, midW: 9.2, lean: -14, phase: 0.9, freq: 1.08, hueShift: -4, waveFreq: 2.1, layer: 'back' },
      { xRatio: 0.834, heightRatio: 0.52, midW: 11.0, lean: -10, phase: 2.2, freq: 0.94, hueShift: 3, waveFreq: 1.8, layer: 'back' },
      { xRatio: 0.892, heightRatio: 0.66, midW: 12.2, lean: -15, phase: 3.5, freq: 0.86, hueShift: -6, waveFreq: 2.0, layer: 'back' },
      { xRatio: 0.946, heightRatio: 0.58, midW: 11.4, lean: -11, phase: 4.8, freq: 0.92, hueShift: 6, waveFreq: 2.2, layer: 'back' },
      { xRatio: 0.978, heightRatio: 0.44, midW: 9.6, lean: -16, phase: 1.2, freq: 1.02, hueShift: 0, waveFreq: 2.4, layer: 'back' },
      // Front sunlit jade-to-lime ribbon kelp fronds
      { xRatio: 0.036, heightRatio: 0.50, midW: 10.8, lean: 18, phase: 1.1, freq: 0.98, hueShift: 4, waveFreq: 2.1, layer: 'front' },
      { xRatio: 0.072, heightRatio: 0.38, midW: 9.4, lean: 9, phase: 2.6, freq: 1.10, hueShift: 10, waveFreq: 2.3, layer: 'front' },
      { xRatio: 0.014, heightRatio: 0.34, midW: 8.6, lean: 15, phase: 3.9, freq: 1.16, hueShift: -4, waveFreq: 2.0, layer: 'front' },
      { xRatio: 0.806, heightRatio: 0.28, midW: 8.8, lean: -12, phase: 0.4, freq: 1.18, hueShift: 8, waveFreq: 2.4, layer: 'front' },
      { xRatio: 0.864, heightRatio: 0.48, midW: 10.6, lean: -16, phase: 1.9, freq: 1.00, hueShift: 2, waveFreq: 2.0, layer: 'front' },
      { xRatio: 0.916, heightRatio: 0.60, midW: 11.8, lean: -18, phase: 3.1, freq: 0.90, hueShift: 12, waveFreq: 1.9, layer: 'front' },
      { xRatio: 0.958, heightRatio: 0.46, midW: 10.0, lean: -14, phase: 4.4, freq: 1.05, hueShift: -2, waveFreq: 2.2, layer: 'front' },
      { xRatio: 0.934, heightRatio: 0.30, midW: 8.4, lean: -9, phase: 5.2, freq: 1.20, hueShift: 6, waveFreq: 2.5, layer: 'front' },
    ];

    // Drifting microscopic underwater bokeh light motes for rich atmospheric depth
    this.motes = [];
    for (let i = 0; i < 26; i += 1) {
      const gx = (i * 0.61803398875 + 0.07) % 1;
      const gy = (i * 0.38196601125 + 0.19) % 1;
      this.motes.push({
        xRatio: 0.04 + gx * 0.92,
        yRatio: 0.11 + gy * 0.72,
        r: i % 4 === 0 ? 2.6 + (i % 3) * 0.9 : 1.0 + (i % 3) * 0.55,
        vx: ((i % 2 === 0 ? 1 : -1) * (2.2 + (i % 5) * 0.85)) / 360,
        vy: -(1.4 + (i % 4) * 0.65) / 230,
        phase: (i * 1.37) % TAU,
        freq: 0.8 + (i % 5) * 0.24,
        alpha: i % 4 === 0 ? 0.22 : 0.32,
        warm: i % 3 === 0,
      });
    }

    // Smooth sunlit river stones matching the 3D garden pebble palette (kept clear of the Atlantis arch doorway)
    const pebblePalettes: ReadonlyArray<readonly [string, string, string]> = [
      ['#e8d8b5', '#fff8e1', '#9a8460'],
      ['#c2b5c9', '#ece4f2', '#7a6c82'],
      ['#9fb0bf', '#d9e7f2', '#5b6c7a'],
      ['#d1bfb0', '#f7ece2', '#877263'],
      ['#8ca6b2', '#c8e0eb', '#4d6570'],
      ['#e9c496', '#ffebd1', '#9c774e'],
    ];
    const pebbleSlots: ReadonlyArray<readonly [number, number, number, number, number]> = [
      [0.045, 7, 10.5, 4.8, -0.14],
      [0.088, 11, 7.2, 3.6, 0.18],
      [0.325, 8, 9.4, 4.4, -0.10],
      [0.375, 13, 6.4, 3.0, 0.22],
      [0.445, 10, 8.2, 3.8, -0.18],
      [0.525, 14, 6.0, 2.8, 0.12],
      [0.585, 8, 10.2, 4.6, -0.08],
      [0.648, 12, 7.5, 3.5, 0.20],
      [0.712, 9, 8.8, 4.2, -0.15],
      [0.758, 13, 6.2, 3.0, 0.14],
      [0.805, 7, 11.0, 5.0, -0.12],
      [0.878, 11, 8.0, 3.8, 0.18],
      [0.922, 8, 9.6, 4.5, -0.20],
      [0.962, 12, 7.0, 3.4, 0.10],
    ];
    this.pebbles = pebbleSlots.map(([xRatio, yOffsetPx, rx, ry, rot], i) => {
      const [baseColor, hiColor, shadowColor] = pebblePalettes[i % pebblePalettes.length];
      return { xRatio, yOffsetPx, rx, ry, rot, baseColor, hiColor, shadowColor };
    });

    // Delicate painted pastel coral cushions tucked near far-left rock base & right sunken crown
    this.corals = [
      { xRatio: 0.052, yOffsetPx: 2, scale: 0.92, baseColor: '#7c3aed', midColor: '#a78bfa', tipColor: '#ede9fe', seed: 1.1 },
      { xRatio: 0.305, yOffsetPx: 3, scale: 0.86, baseColor: '#d94b6b', midColor: '#fb7185', tipColor: '#ffe4e6', seed: 2.3 },
      { xRatio: 0.772, yOffsetPx: 2, scale: 0.95, baseColor: '#d97706', midColor: '#fbbf24', tipColor: '#fef3c7', seed: 3.7 },
      { xRatio: 0.918, yOffsetPx: 3, scale: 1.02, baseColor: '#e11d48', midColor: '#fb7185', tipColor: '#ffe4e6', seed: 4.9 },
    ];

    // Tiny scalloped seashells resting on the golden sand
    this.shells = [
      { xRatio: 0.415, yOffsetPx: 9, size: 5.2, rot: -0.28, color: '#f8d0b8', hiColor: '#fff6ee' },
      { xRatio: 0.675, yOffsetPx: 11, size: 4.8, rot: 0.34, color: '#f5c6d6', hiColor: '#fff0f5' },
      { xRatio: 0.858, yOffsetPx: 13, size: 5.5, rot: -0.18, color: '#f4e0b5', hiColor: '#fffbeb' },
    ];

    this.bubbles = [];
    for (let i = 0; i < 16; i += 1) {
      this.bubbles.push({
        x: Math.random() * this.width,
        y: Math.random() * this.height,
        r: 1.4 + Math.random() * 2.8,
        vy: 14 + Math.random() * 18,
        wobblePhase: Math.random() * TAU,
        wobbleFreq: 1.6 + Math.random() * 1.4,
        color: '#e0f7ff',
        alpha: 0.34 + Math.random() * 0.34,
      });
    }
  }

  public resizeToCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    const nextW = Math.max(180, Math.round(rect.width || this.width));
    const nextH = Math.max(120, Math.round(rect.height || this.height));
    const prevW = this.width;
    const prevH = this.height;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    if (
      this.canvas.width !== Math.round(nextW * this.dpr) ||
      this.canvas.height !== Math.round(nextH * this.dpr)
    ) {
      this.width = nextW;
      this.height = nextH;
      this.canvas.width = Math.round(nextW * this.dpr);
      this.canvas.height = Math.round(nextH * this.dpr);

      // Proportionally remap swimmer positions when the tank scales so fish never clump on one side
      if (prevW > 0 && prevH > 0 && (prevW !== nextW || prevH !== nextH)) {
        const sx = nextW / prevW;
        const sy = nextH / prevH;
        for (const sw of this.swimmers) {
          const spec = AQUARIUM_SPECIES_MAP[sw.speciesId];
          sw.x = Math.max(14, Math.min(nextW - 14, sw.x * sx));
          sw.targetX = Math.max(14, Math.min(nextW - 14, sw.targetX * sx));
          if (spec.isSurfaceFloater) {
            sw.x = Math.max(nextW * 0.09, Math.min(nextW * 0.91, sw.x));
            sw.targetX = Math.max(nextW * 0.09, Math.min(nextW * 0.91, sw.targetX));
            sw.y = nextH * 0.095;
            sw.targetY = nextH * 0.095;
          } else if (spec.isBottomWalker) {
            sw.y = nextH * 0.855;
            sw.targetY = nextH * 0.855;
          } else {
            sw.y = Math.max(nextH * 0.145, Math.min(nextH * 0.825, sw.y * sy));
            sw.targetY = Math.max(nextH * 0.145, Math.min(nextH * 0.825, sw.targetY * sy));
          }
        }
        for (const st of this.pairStates.values()) {
          st.meetX = Math.max(nextW * 0.22, Math.min(nextW * 0.78, st.meetX * sx));
          st.meetY = Math.max(nextH * 0.22, Math.min(nextH * 0.74, st.meetY * sy));
        }
      }
    }
  }

  public setShowLabels(show: boolean): void {
    this.showLabels = show;
  }

  public setVisible(visible: boolean): void {
    this.windowVisible = visible;
    this.handleVisibilityBound();
  }

  public setShowCrownDecor(show: boolean): void {
    this.showCrownDecor = show;
  }

  private getPairConfig(id: CoopPairPartnerSpeciesId) {
    if (id === 'kissing_gourami') {
      return {
        initialCooldown: 6.5,
        repeatMin: 13.0,
        repeatMax: 19.0,
        interactDuration: 3.2,
        sepFactor: 0.382,
      };
    }
    return {
      initialCooldown: 10.0,
      repeatMin: 15.0,
      repeatMax: 22.0,
      interactDuration: 3.6,
      sepFactor: 0.305,
    };
  }

  private ensurePairState(id: CoopPairPartnerSpeciesId): PairInteractionState {
    let st = this.pairStates.get(id);
    if (!st) {
      const cfg = this.getPairConfig(id);
      st = {
        speciesId: id,
        phase: 'free',
        timer: cfg.initialCooldown,
        duration: cfg.interactDuration,
        meetX: this.width * 0.5,
        meetY: this.height * 0.44,
        effectPhase: 0,
        fxAccum: 0,
      };
      this.pairStates.set(id, st);
    }
    return st;
  }

  private getPairSwimmers(id: CoopPairPartnerSpeciesId): [Swimmer, Swimmer] | null {
    let a: Swimmer | null = null;
    let b: Swimmer | null = null;
    for (const sw of this.swimmers) {
      if (sw.speciesId !== id) continue;
      if (sw.pairRole === 'a') a = sw;
      else if (sw.pairRole === 'b') b = sw;
    }
    return a && b ? [a, b] : null;
  }

  private getTargetDirScale(sw: Swimmer): number {
    // Individual split-pair canvases natively face +X (right); standard sprites face -X (left)
    return sw.pairRole ? (sw.facing > 0 ? 1 : -1) : sw.facing > 0 ? -1 : 1;
  }

  private getSwimmerDrawable(sw: Swimmer): {
    source: CanvasImageSource;
    width: number;
    height: number;
  } | null {
    if (sw.pairRole && isSplitPairSpecies(sw.speciesId)) {
      const canvas = getCoopPairPartnerCanvas(sw.speciesId, sw.pairRole);
      if (canvas && canvas.width > 0 && canvas.height > 0) {
        return { source: canvas, width: canvas.width, height: canvas.height };
      }
      return null;
    }
    if (isCoopFishingCatchId(sw.speciesId)) {
      const studioCanvas = getCoop2DSpriteCanvas(sw.speciesId);
      if (studioCanvas && studioCanvas.width > 0 && studioCanvas.height > 0) {
        return { source: studioCanvas, width: studioCanvas.width, height: studioCanvas.height };
      }
    }
    const img = this.sprites.get(sw.speciesId);
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      return { source: img, width: img.naturalWidth, height: img.naturalHeight };
    }
    return null;
  }

  public syncFishList(entries: AquariumFishEntry[]): void {
    void ensureStudioCoopSprites();
    const byKey = new Map<string, Swimmer>();
    for (const sw of this.swimmers) {
      byKey.set(swimmerKey(sw.speciesId, sw.pairRole), sw);
    }

    const activePairs = new Set<CoopPairPartnerSpeciesId>();
    const nextSwimmers: Swimmer[] = [];
    for (let idx = 0; idx < entries.length; idx += 1) {
      const entry = entries[idx];
      if (isSplitPairSpecies(entry.speciesId)) {
        activePairs.add(entry.speciesId);
        this.ensurePairState(entry.speciesId);
        for (const role of ['a', 'b'] as const) {
          const key = swimmerKey(entry.speciesId, role);
          const existing = byKey.get(key);
          if (existing) {
            existing.uid = entry.uid;
            existing.entry = entry;
            nextSwimmers.push(existing);
          } else {
            nextSwimmers.push(this.createSwimmer(entry, idx, entries.length, role));
          }
        }
      } else {
        const existing = byKey.get(entry.speciesId);
        if (existing) {
          existing.uid = entry.uid;
          existing.entry = entry;
          nextSwimmers.push(existing);
        } else {
          nextSwimmers.push(this.createSwimmer(entry, idx, entries.length));
        }
      }
    }
    for (const pid of Array.from(this.pairStates.keys())) {
      if (!activePairs.has(pid)) {
        this.pairStates.delete(pid);
      }
    }
    this.swimmers = nextSwimmers;
  }

  private createSwimmer(
    entry: AquariumFishEntry,
    idx: number,
    total: number,
    pairRole?: CoopPairPartnerRole,
  ): Swimmer {
    const spec = AQUARIUM_SPECIES_MAP[entry.speciesId];
    // Golden-ratio stratified horizontal placement spreads all species evenly across 0.10w..0.90w on frame 1!
    const slotIdx = total <= 1 ? this.swimmers.length + idx : idx;
    const goldenX = (slotIdx * 0.61803398875 + 0.13) % 1;
    const goldenY = (slotIdx * 0.38196601125 + 0.21) % 1;
    let x = this.width * (0.10 + goldenX * 0.80);
    let yFrac = spec.isSurfaceFloater
      ? 0.095
      : spec.isBottomWalker
        ? 0.855
        : spec.layerMinY + goldenY * (spec.layerMaxY - spec.layerMinY);

    // Distinct well-spaced starting lanes for bottom dwellers so lobster, hermit crab & crab never stack!
    if (entry.speciesId === 'lobster') {
      x = this.width * 0.22;
      yFrac = 0.72;
    } else if (entry.speciesId === 'duplex_hermit_crab') {
      x = this.width * 0.50;
      yFrac = 0.855;
    } else if (entry.speciesId === 'crab') {
      x = this.width * 0.74;
      yFrac = 0.855;
    } else if (pairRole === 'a') {
      // Spawn split-pair partners cleanly apart on opposite halves so they start swimming independently
      x = this.width * (0.18 + ((slotIdx * 0.17) % 0.24));
      yFrac = spec.layerMinY + (spec.layerMaxY - spec.layerMinY) * 0.28;
    } else if (pairRole === 'b') {
      x = this.width * (0.58 + ((slotIdx * 0.17) % 0.24));
      yFrac = spec.layerMinY + (spec.layerMaxY - spec.layerMinY) * 0.76;
    }

    const y = this.height * yFrac;
    const facing = pairRole === 'a' ? 1 : pairRole === 'b' ? -1 : slotIdx % 2 === 0 ? 1 : -1;
    const sw: Swimmer = {
      uid: entry.uid,
      speciesId: entry.speciesId,
      pairRole,
      entry,
      x,
      y,
      vx: facing * spec.swimSpeed * 0.45,
      vy: 0,
      targetX: x,
      targetY: y,
      facing,
      dirScale: pairRole ? (facing > 0 ? 1 : -1) : facing > 0 ? -1 : 1,
      swimPhase: Math.random() * TAU,
      bobPhase: Math.random() * TAU,
      pauseTimer: 0.2 + Math.random() * 0.6,
      puffAmount: 0,
      pokeGlow: 0,
      hopOffset: 0,
      hopVel: 0,
      entering: 0,
      enterStartX: x,
      enterStartY: y,
      enterEndX: x,
      enterEndY: y,
    };
    this.pickTarget(sw);
    return sw;
  }

  /**
   * Plays a lively splash-in arrival arc for a newly caught fish!
   * When the aquarium is docked on the RIGHT of the cat, fish splashes in from the LEFT water edge
   * (and vice-versa when docked on the LEFT).
   */
  public splashInFish(entry: AquariumFishEntry, dockSide: AquariumDockSide): void {
    const spec = AQUARIUM_SPECIES_MAP[entry.speciesId];
    const fromLeft = dockSide === 'right';
    const startX = fromLeft ? this.width * 0.16 : this.width * 0.84;
    const startY = this.height * 0.09;
    const endX = fromLeft ? this.width * 0.44 : this.width * 0.56;
    const endY = spec.isSurfaceFloater
      ? this.height * 0.095
      : this.height * ((spec.layerMinY + spec.layerMaxY) * 0.5);

    if (isSplitPairSpecies(entry.speciesId)) {
      let swA = this.swimmers.find((s) => s.speciesId === entry.speciesId && s.pairRole === 'a');
      let swB = this.swimmers.find((s) => s.speciesId === entry.speciesId && s.pairRole === 'b');
      if (!swB) {
        swB = this.createSwimmer(entry, 0, Math.max(1, this.swimmers.length + 1), 'b');
        this.swimmers.unshift(swB);
      } else {
        swB.uid = entry.uid;
        swB.entry = entry;
      }
      if (!swA) {
        swA = this.createSwimmer(entry, 0, Math.max(1, this.swimmers.length + 1), 'a');
        this.swimmers.unshift(swA);
      } else {
        swA.uid = entry.uid;
        swA.entry = entry;
      }

      const st = this.ensurePairState(entry.speciesId);
      const cfg = this.getPairConfig(entry.speciesId);
      st.phase = 'free';
      st.timer = Math.min(cfg.initialCooldown, entry.speciesId === 'kissing_gourami' ? 5.0 : 7.0);

      const dir = fromLeft ? 1 : -1;
      for (const [partner, offX, offY] of [
        [swA, -dir * 10, -10],
        [swB, dir * 14, 14],
      ] as const) {
        partner.entering = 1.0;
        partner.enterStartX = startX + offX * 0.4;
        partner.enterStartY = startY;
        partner.enterEndX = Math.max(24, Math.min(this.width - 24, endX + offX * 2.2));
        partner.enterEndY = Math.max(this.height * 0.16, Math.min(this.height * 0.78, endY + offY));
        partner.x = partner.enterStartX;
        partner.y = partner.enterStartY;
        partner.facing = dir;
        partner.dirScale = this.getTargetDirScale(partner);
        partner.pokeGlow = 1.0;
      }

      this.splashes.push({
        x: startX,
        y: this.height * 0.12,
        radius: 4,
        maxRadius: 38,
        alpha: 0.94,
        color: spec.bubbleColor,
      });
      this.spawnBubbleBurst(startX, startY + 12, 12, spec.bubbleColor);
      return;
    }

    let sw = this.swimmers.find((s) => s.speciesId === entry.speciesId);
    if (!sw) {
      sw = this.createSwimmer(entry, 0, Math.max(1, this.swimmers.length + 1));
      this.swimmers.unshift(sw);
    } else {
      sw.uid = entry.uid;
      sw.entry = entry;
    }

    sw.entering = 1.0;
    sw.enterStartX = startX;
    sw.enterStartY = startY;
    sw.enterEndX = endX;
    sw.enterEndY = endY;
    sw.x = startX;
    sw.y = startY;
    sw.facing = fromLeft ? 1 : -1;
    sw.dirScale = this.getTargetDirScale(sw);
    sw.pokeGlow = 1.0;
    if (entry.speciesId === 'puffer') {
      sw.puffAmount = 0.85;
    }

    this.splashes.push({
      x: startX,
      y: this.height * 0.12,
      radius: 4,
      maxRadius: 34,
      alpha: 0.92,
      color: spec.bubbleColor,
    });
    this.spawnBubbleBurst(startX, startY + 12, 10, spec.bubbleColor);
  }

  public pokeSpecies(speciesId: AquariumSpeciesId): void {
    const sw = this.swimmers.find((s) => s.speciesId === speciesId);
    if (!sw) return;
    this.triggerSwimmerPoke(sw);
  }

  private triggerSwimmerPoke(sw: Swimmer): void {
    const spec = AQUARIUM_SPECIES_MAP[sw.speciesId];
    sw.pokeGlow = 1.0;
    if (sw.speciesId === 'puffer') {
      sw.puffAmount = 1.0;
    }

    // Clicking or poking either partner of a split-pair immediately triggers their joyful rendezvous!
    if (sw.pairRole && isSplitPairSpecies(sw.speciesId)) {
      const pair = this.getPairSwimmers(sw.speciesId);
      if (pair) {
        const [swA, swB] = pair;
        swA.pokeGlow = 1.0;
        swB.pokeGlow = 1.0;
        this.spawnBubbleBurst(sw.x, sw.y - 6, 7, spec.bubbleColor);
        if (swA.entering <= 0 && swB.entering <= 0) {
          const st = this.ensurePairState(sw.speciesId);
          if (st.phase === 'free' || st.phase === 'parting') {
            this.beginPairApproach(st, swA, swB);
          } else if (st.phase === 'interacting') {
            st.timer = Math.max(st.timer, 2.0);
            this.spawnPairInteractionFx(st, swA, swB, true);
          }
        }
        return;
      }
    }

    if (spec.isBottomWalker) {
      sw.hopVel = -140;
    } else {
      sw.pauseTimer = 0;
      this.pickTarget(sw);
      sw.vx *= 1.65;
    }
    this.spawnBubbleBurst(sw.x, sw.y - 6, 7, spec.bubbleColor);
  }

  private beginPairApproach(state: PairInteractionState, swA: Swimmer, swB: Swimmer): void {
    const spec = AQUARIUM_SPECIES_MAP[state.speciesId];
    const cfg = this.getPairConfig(state.speciesId);
    const rw = this.getSwimmerRenderWidth(swA);
    const sep = rw * cfg.sepFactor;
    const w = this.width;
    const h = this.height;

    const padX = Math.max(w * 0.24, sep + rw * 0.54 + 10);
    const minMx = Math.min(w * 0.48, padX);
    const maxMx = Math.max(w * 0.52, w - padX);
    const minMy = Math.max(h * 0.24, h * (spec.layerMinY - 0.04));
    const maxMy = Math.min(h * 0.72, h * (spec.layerMaxY + 0.06));

    // Blend gently toward the partners' midpoint while favoring clear open mid-water away from walls/crowds
    const rawMidX = (swA.x + swB.x) * 0.5;
    const rawMidY = (swA.y + swB.y) * 0.5;
    const blendedX = Math.max(minMx, Math.min(maxMx, rawMidX * 0.55 + w * 0.5 * 0.45));
    const blendedY = Math.max(minMy, Math.min(maxMy, rawMidY * 0.55 + ((minMy + maxMy) * 0.5) * 0.45));

    let bestX = blendedX;
    let bestY = blendedY;
    let bestScore = -1;
    for (let i = 0; i < 4; i += 1) {
      const cx =
        i === 0 ? blendedX : minMx + Math.random() * Math.max(6, maxMx - minMx);
      const cy =
        i === 0 ? blendedY : minMy + Math.random() * Math.max(6, maxMy - minMy);
      let nearestSq = Infinity;
      for (const other of this.swimmers) {
        if (other === swA || other === swB) continue;
        const d2 = (cx - other.x) * (cx - other.x) + (cy - other.y) * (cy - other.y);
        if (d2 < nearestSq) nearestSq = d2;
      }
      const distPenalty = Math.hypot(cx - rawMidX, cy - rawMidY) * 14;
      const score = Math.min(nearestSq, 14000) - distPenalty;
      if (score > bestScore) {
        bestScore = score;
        bestX = cx;
        bestY = cy;
      }
    }

    state.phase = 'approaching';
    state.timer = 7.0; // Safety timeout so crowded tanks never stall
    state.meetX = bestX;
    state.meetY = bestY;
    swA.pauseTimer = 0;
    swB.pauseTimer = 0;
    swA.targetX = bestX - sep;
    swA.targetY = bestY;
    swB.targetX = bestX + sep;
    swB.targetY = bestY;
  }

  private beginPairParting(state: PairInteractionState, swA: Swimmer, swB: Swimmer): void {
    const spec = AQUARIUM_SPECIES_MAP[state.speciesId];
    const w = this.width;
    const h = this.height;
    const minY = Math.max(h * 0.16, h * (spec.layerMinY - 0.08));
    const maxY = Math.min(h * 0.80, h * (spec.layerMaxY + 0.10));
    const midY = (minY + maxY) * 0.5;
    const flipVert = Math.random() < 0.5;

    const leftMaxX = Math.max(24, Math.min(w * 0.42, state.meetX - w * 0.14));
    const rightMinX = Math.min(w - 24, Math.max(w * 0.58, state.meetX + w * 0.14));

    swA.pauseTimer = 0;
    swB.pauseTimer = 0;
    swA.targetX = 18 + Math.random() * Math.max(8, leftMaxX - 18);
    swA.targetY = flipVert
      ? minY + Math.random() * Math.max(6, midY - minY)
      : midY + Math.random() * Math.max(6, maxY - midY);
    swB.targetX = rightMinX + Math.random() * Math.max(8, w - 18 - rightMinX);
    swB.targetY = flipVert
      ? midY + Math.random() * Math.max(6, maxY - midY)
      : minY + Math.random() * Math.max(6, midY - minY);

    // Smooth outward glide kick so both partners turn away gracefully without colliding
    swA.vx = -spec.swimSpeed * 0.65;
    swA.vy = (swA.targetY > swA.y ? 1 : -1) * spec.swimSpeed * 0.25;
    swB.vx = spec.swimSpeed * 0.65;
    swB.vy = (swB.targetY > swB.y ? 1 : -1) * spec.swimSpeed * 0.25;

    state.phase = 'parting';
    state.timer = 1.4;
  }

  private spawnPairInteractionFx(
    state: PairInteractionState,
    swA: Swimmer,
    swB: Swimmer,
    burst = false,
  ): void {
    const mx = (swA.x + swB.x) * 0.5;
    const my = (swA.y + swB.y) * 0.5;
    const rw = this.getSwimmerRenderWidth(swA);
    const drawable = this.getSwimmerDrawable(swA);
    const aspect = drawable ? drawable.height / drawable.width : 0.727;
    const rh = rw * aspect;

    if (state.speciesId === 'kissing_gourami') {
      const count = burst ? 3 : 1;
      const palette = ['#fb7185', '#f9a8d4', '#fda4af'];
      for (let i = 0; i < count; i += 1) {
        this.pairEffects.push({
          kind: 'heart',
          x: mx + (Math.random() - 0.5) * (burst ? 18 : 10),
          y: my - rh * 0.16 + (Math.random() - 0.5) * 6,
          vx: (Math.random() - 0.5) * 14,
          vy: -(24 + Math.random() * 14),
          size: (burst ? 5.2 : 4.4) + Math.random() * 2.8,
          age: 0,
          life: 1.35 + Math.random() * 0.45,
          color: palette[Math.floor(Math.random() * palette.length)],
          rot: (Math.random() - 0.5) * 0.34,
          swayPhase: Math.random() * TAU,
        });
      }
    } else {
      const count = burst ? 5 : 2;
      const palette = ['#fde68a', '#fef08a', '#99f6e4', '#5eead4'];
      for (let i = 0; i < count; i += 1) {
        const ang = Math.random() * TAU;
        const dist = (0.12 + Math.random() * 0.38) * rh;
        this.pairEffects.push({
          kind: 'sparkle',
          x: mx + Math.cos(ang) * dist * 0.85,
          y: my + rh * 0.08 + Math.sin(ang) * dist,
          vx: Math.cos(ang) * (6 + Math.random() * 10),
          vy: -(10 + Math.random() * 16),
          size: (burst ? 4.2 : 3.2) + Math.random() * 2.4,
          age: 0,
          life: 1.05 + Math.random() * 0.45,
          color: palette[Math.floor(Math.random() * palette.length)],
          rot: Math.random() * Math.PI * 0.25,
          swayPhase: Math.random() * TAU,
        });
      }
    }

    if (this.pairEffects.length > 48) {
      this.pairEffects.splice(0, this.pairEffects.length - 48);
    }
  }

  private spawnBubbleBurst(x: number, y: number, count: number, color: string): void {
    for (let i = 0; i < count; i += 1) {
      this.bubbles.push({
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 14,
        r: 1.6 + Math.random() * 3.1,
        vy: 24 + Math.random() * 28,
        wobblePhase: Math.random() * TAU,
        wobbleFreq: 2.2 + Math.random() * 2.0,
        color,
        alpha: 0.65 + Math.random() * 0.3,
      });
    }
    if (this.bubbles.length > 64) {
      this.bubbles.splice(0, this.bubbles.length - 64);
    }
  }

  private pickTarget(sw: Swimmer): void {
    const spec = AQUARIUM_SPECIES_MAP[sw.speciesId];
    const w = this.width;
    const h = this.height;
    const rw = this.getSwimmerRenderWidth(sw);
    const arch = this.getAtlantisRuinMetrics(w, h);

    // Surface floaters (Sushi Boat) glide smoothly across the full water surface width (0.09w .. 0.91w)
    if (spec.isSurfaceFloater) {
      const minX = w * 0.09;
      const maxX = Math.max(minX + 12, w * 0.91);
      const midX = (minX + maxX) * 0.5;
      let bestX = minX + Math.random() * (maxX - minX);
      let bestScore = -1;
      for (let i = 0; i < 5; i += 1) {
        let cx: number;
        if (i < 2) {
          // Encourage full-width sweeps from one end of the surface to the other
          cx =
            sw.x < midX
              ? midX + Math.random() * (maxX - midX)
              : minX + Math.random() * (midX - minX);
        } else {
          cx = minX + Math.random() * (maxX - minX);
        }
        let nearestSq = Infinity;
        for (const other of this.swimmers) {
          if (other === sw || !AQUARIUM_SPECIES_MAP[other.speciesId].isSurfaceFloater) continue;
          const dCur = (cx - other.x) * (cx - other.x);
          const dTgt = (cx - other.targetX) * (cx - other.targetX);
          const d2 = Math.min(dCur, dTgt);
          if (d2 < nearestSq) nearestSq = d2;
        }
        const score = Math.min(nearestSq, 16000) + Math.abs(cx - sw.x) * 32;
        if (score > bestScore) {
          bestScore = score;
          bestX = cx;
        }
      }
      sw.targetX = bestX;
      sw.targetY = h * 0.095;
      return;
    }

    // Generous horizontal bounds so fish & crabs explore all corners near left & right glass edges
    const marginX = Math.max(14, Math.min(w * 0.08, rw * 0.28));
    const minX = marginX;
    const maxX = Math.max(minX + 12, w - marginX);

    // Bottom walkers (Crab, Duplex Hermit Crab) patrol widely from the left Atlantis sanctuary to the right crown corner
    if (spec.isBottomWalker) {
      const sandY = h * 0.855;
      let bestX = minX + Math.random() * (maxX - minX);
      let bestScore = -1;
      for (let i = 0; i < 6; i += 1) {
        let cx = minX + Math.random() * (maxX - minX);
        let bonus = 0;
        if (i === 4 && sw.x > w * 0.34) {
          // Left Atlantis sanctuary & archway floor
          const archLeft = Math.max(minX, arch.cx - arch.archInnerR * 0.68);
          const archRight = Math.min(maxX, arch.cx + arch.archInnerR * 0.62);
          cx = archLeft + Math.random() * Math.max(4, archRight - archLeft);
          bonus = Math.random() < 0.55 ? 2400 : 600;
        } else if (i === 5 && sw.x < w * 0.66) {
          // Bottom-right sunken crown corner
          const crownLeft = Math.min(maxX - 6, w * 0.74);
          cx = crownLeft + Math.random() * Math.max(4, maxX - crownLeft);
          bonus = Math.random() < 0.55 ? 2400 : 600;
        }
        let nearestSq = Infinity;
        for (const other of this.swimmers) {
          if (other === sw) continue;
          const otherSpec = AQUARIUM_SPECIES_MAP[other.speciesId];
          if (!otherSpec.isBottomWalker && other.speciesId !== 'lobster') continue;
          const dCur = (cx - other.x) * (cx - other.x);
          const dTgt = (cx - other.targetX) * (cx - other.targetX);
          const d2 = Math.min(dCur, dTgt);
          if (d2 < nearestSq) nearestSq = d2;
        }
        const score = Math.min(nearestSq, 14000) + Math.abs(cx - sw.x) * 28 + bonus;
        if (score > bestScore) {
          bestScore = score;
          bestX = cx;
        }
      }
      sw.targetX = bestX;
      sw.targetY = sandY;
      return;
    }

    // Swimmers: expanded natural stratum + true corner visits + scenic straight-through Atlantis archway passes
    const tankMinY = h * 0.155;
    const tankMaxY = h * 0.81;
    const bandMinY = Math.max(tankMinY, h * (spec.layerMinY - 0.08));
    const bandMaxY = Math.min(tankMaxY, h * (spec.layerMaxY + 0.1));
    const archOpenH = Math.max(20, arch.plinthTopY - arch.archCrownY);
    const archSafeMinY = Math.max(tankMinY, arch.archCrownY + archOpenH * 0.24);
    const archSafeMaxY = Math.min(tankMaxY, arch.plinthTopY - archOpenH * 0.16);
    const isBottomPatroller = sw.speciesId === 'lobster';

    let bestX = minX + Math.random() * (maxX - minX);
    let bestY = bandMinY + Math.random() * Math.max(6, bandMaxY - bandMinY);
    let bestScore = -1;

    for (let i = 0; i < 6; i += 1) {
      let cx = minX + Math.random() * (maxX - minX);
      let cy = bandMinY + Math.random() * Math.max(6, bandMaxY - bandMinY);
      let bonus = 0;

      if (i === 0) {
        // Opposite-side horizontal sweep so fish actively traverse the whole tank width
        const midX = w * 0.5;
        cx =
          sw.x < midX
            ? midX + Math.random() * Math.max(8, maxX - midX)
            : minX + Math.random() * Math.max(8, midX - minX);
      } else if (i === 3) {
        // True corner destinations (top-left, top-right, bottom-right crown corner, or bottom-left sanctuary for lobster)
        if (isBottomPatroller) {
          if (sw.x < w * 0.55) {
            const rightMin = Math.min(maxX - 8, w * 0.74);
            cx = rightMin + Math.random() * Math.max(4, maxX - rightMin);
            cy = h * 0.67 + Math.random() * Math.max(4, tankMaxY - h * 0.67);
          } else {
            const leftMax = Math.max(minX + 8, Math.min(maxX, arch.cx + arch.archInnerR * 0.35));
            cx = minX + Math.random() * Math.max(4, leftMax - minX);
            cy = archSafeMinY + Math.random() * Math.max(4, archSafeMaxY - archSafeMinY);
          }
          bonus = Math.random() < 0.6 ? 2600 : 800;
        } else {
          const cornerRoll = Math.random();
          if (cornerRoll < 0.34) {
            // Top-left corner
            const tlMax = Math.max(minX + 8, Math.min(maxX, w * 0.23));
            cx = minX + Math.random() * Math.max(4, tlMax - minX);
            cy = tankMinY + Math.random() * Math.max(4, h * 0.3 - tankMinY);
          } else if (cornerRoll < 0.68) {
            // Top-right corner
            const trMin = Math.min(maxX - 8, w * 0.77);
            cx = trMin + Math.random() * Math.max(4, maxX - trMin);
            cy = tankMinY + Math.random() * Math.max(4, h * 0.31 - tankMinY);
          } else {
            // Bottom-right sunken crown corner
            const brMin = Math.min(maxX - 8, w * 0.73);
            cx = brMin + Math.random() * Math.max(4, maxX - brMin);
            cy = h * 0.65 + Math.random() * Math.max(4, tankMaxY - h * 0.65);
          }
          bonus = Math.random() < 0.5 ? 2200 : 500;
        }
      } else if (i === 4) {
        // Scenic straight-through Atlantis archway pass (open to all swimmers, including large fish!)
        if (sw.x > arch.cx + arch.archInnerR * 0.35) {
          const passMinX = Math.max(minX, arch.cx - arch.archInnerR * 0.65);
          const passMaxX = Math.min(maxX, arch.cx + arch.archInnerR * 0.32);
          cx = passMinX + Math.random() * Math.max(4, passMaxX - passMinX);
          cy = archSafeMinY + Math.random() * Math.max(4, archSafeMaxY - archSafeMinY);
          bonus = Math.random() < (isBottomPatroller ? 0.62 : 0.46) ? 2500 : 600;
        } else {
          // Glide cleanly back out from the archway across the open right tank
          const outMinX = Math.min(maxX - 10, w * 0.56);
          cx = outMinX + Math.random() * Math.max(4, maxX - outMinX);
          cy = bandMinY + Math.random() * Math.max(6, bandMaxY - bandMinY);
          bonus = 1200;
        }
      } else if (i === 5) {
        // Full-tank free-roam sample so every creature can explore upper & lower spaces when open
        cy = isBottomPatroller
          ? h * 0.6 + Math.random() * Math.max(4, tankMaxY - h * 0.6)
          : tankMinY + Math.random() * Math.max(6, tankMaxY - tankMinY);
      }

      let nearestSq = Infinity;
      for (const other of this.swimmers) {
        if (other === sw) continue;
        const dxCur = cx - other.x;
        const dyCur = cy - other.y;
        const dCur = dxCur * dxCur + dyCur * dyCur;
        const dxTgt = cx - other.targetX;
        const dyTgt = cy - other.targetY;
        const dTgt = dxTgt * dxTgt + dyTgt * dyTgt;
        const d2 = Math.min(dCur, dTgt);
        if (d2 < nearestSq) nearestSq = d2;
      }
      const distFromSelf = Math.hypot(cx - sw.x, cy - sw.y);
      const score = Math.min(nearestSq, 16000) + distFromSelf * 22 + bonus;
      if (score > bestScore) {
        bestScore = score;
        bestX = cx;
        bestY = cy;
      }
    }

    sw.targetX = bestX;
    sw.targetY = bestY;
  }

  private getDensityScale(): number {
    // Count distinct species slots so split-pair partners don't shrink other tankmates prematurely
    let n = 0;
    for (const sw of this.swimmers) {
      if (sw.pairRole !== 'b') n += 1;
    }
    const baseWidthRatio = Math.min(1.24, Math.max(0.72, this.width / 364));
    if (n <= 4) return baseWidthRatio * 1.02;
    if (n <= 8) return baseWidthRatio * 0.92;
    if (n <= 12) return baseWidthRatio * 0.82;
    return baseWidthRatio * 0.72;
  }

  private getSwimmerRenderWidth(sw: Swimmer): number {
    const spec = AQUARIUM_SPECIES_MAP[sw.speciesId];
    const pairMul =
      sw.pairRole && sw.speciesId === 'kissing_gourami'
        ? 0.68
        : sw.pairRole && sw.speciesId === 'twin_seadragon'
          ? 0.62
          : 1;
    const puffMul = 1 + sw.puffAmount * 0.35;
    return spec.tankWidthPx * pairMul * this.getDensityScale() * puffMul;
  }

  private handleCanvasClick(ev: MouseEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const mx = ev.clientX - rect.left;
    const my = ev.clientY - rect.top;

    // Hit-test from top-most drawn swimmer backward
    for (let i = this.swimmers.length - 1; i >= 0; i -= 1) {
      const sw = this.swimmers[i];
      const rw = this.getSwimmerRenderWidth(sw);
      const drawable = this.getSwimmerDrawable(sw);
      const aspect = drawable ? drawable.height / drawable.width : 0.62;
      const rh = Math.max(26, rw * aspect);
      const hitRx = Math.max(26, rw * 0.56);
      const hitRy = Math.max(22, rh * 0.62);
      const cy = sw.y + sw.hopOffset;
      const dx = (mx - sw.x) / hitRx;
      const dy = (my - cy) / hitRy;
      if (dx * dx + dy * dy <= 1.0) {
        this.triggerSwimmerPoke(sw);
        this.onFishClicked?.(sw.entry, mx, my);
        return;
      }
    }
  }

  private startLoop(): void {
    if (this.destroyed || this.rafId !== null || !this.windowVisible || document.hidden) return;
    this.lastTs = performance.now();
    const tick = (now: number) => {
      if (this.destroyed) return;
      const rawDt = (now - this.lastTs) / 1000;
      this.lastTs = now;
      const dt = Math.max(0.001, Math.min(0.05, rawDt));

      if (now - this.lastThemeCheckMs > 15000) {
        this.lastThemeCheckMs = now;
        this.theme = resolveAquariumThemeByClock();
      }

      this.update(dt);
      this.render();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private pauseLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private update(dt: number): void {
    // Incremental phase accumulation (zero dynamic-frequency chirp bugs!)
    this.surfacePhase = (this.surfacePhase + dt * 1.45) % (TAU * 100);
    this.causticPhase = (this.causticPhase + dt * 0.72) % (TAU * 100);
    this.crownSparklePhase = (this.crownSparklePhase + dt * 2.1) % (TAU * 100);

    for (const p of this.plants) {
      p.phase = (p.phase + dt * p.freq) % (TAU * 100);
    }

    for (const m of this.motes) {
      m.phase = (m.phase + dt * m.freq) % (TAU * 100);
      m.xRatio += (m.vx + Math.sin(m.phase) * 0.004) * dt;
      m.yRatio += m.vy * dt;
      if (m.yRatio < 0.10) m.yRatio = 0.84;
      if (m.xRatio < 0.03) m.xRatio = 0.97;
      else if (m.xRatio > 0.97) m.xRatio = 0.03;
    }

    // Spawn ambient bubbles periodically
    this.bubbleSpawnAccum += dt;
    if (this.bubbleSpawnAccum > 0.45 && this.bubbles.length < 36) {
      this.bubbleSpawnAccum = 0;
      const side = Math.random() < 0.5 ? 0.12 + Math.random() * 0.14 : 0.74 + Math.random() * 0.16;
      this.bubbles.push({
        x: this.width * side,
        y: this.height * 0.88,
        r: 1.1 + Math.random() * 2.2,
        vy: 15 + Math.random() * 18,
        wobblePhase: Math.random() * TAU,
        wobbleFreq: 1.6 + Math.random() * 1.5,
        color: '#e0f2fe',
        alpha: 0.25 + Math.random() * 0.3,
      });
    }

    for (let i = this.bubbles.length - 1; i >= 0; i -= 1) {
      const b = this.bubbles[i];
      b.y -= b.vy * dt;
      b.wobblePhase = (b.wobblePhase + dt * b.wobbleFreq) % (TAU * 100);
      b.x += Math.sin(b.wobblePhase) * 9 * dt;
      if (b.y < this.height * 0.08) {
        this.bubbles.splice(i, 1);
      }
    }

    for (let i = this.splashes.length - 1; i >= 0; i -= 1) {
      const sp = this.splashes[i];
      sp.radius += (sp.maxRadius - sp.radius) * Math.min(1, dt * 6.5);
      sp.alpha -= dt * 1.65;
      if (sp.alpha <= 0.01) {
        this.splashes.splice(i, 1);
      }
    }

    for (let i = this.pairEffects.length - 1; i >= 0; i -= 1) {
      const fx = this.pairEffects[i];
      fx.age += dt;
      if (fx.age >= fx.life) {
        this.pairEffects.splice(i, 1);
        continue;
      }
      fx.swayPhase = (fx.swayPhase + dt * (fx.kind === 'heart' ? 3.2 : 4.2)) % (TAU * 100);
      fx.x += (fx.vx + Math.sin(fx.swayPhase) * (fx.kind === 'heart' ? 9.5 : 5.0)) * dt;
      fx.y += fx.vy * dt;
      fx.vx *= Math.pow(0.45, dt);
    }

    // Advance split-pair interaction controllers ('free' -> 'approaching' -> 'interacting' -> 'parting')
    for (const [pairId, st] of this.pairStates) {
      const pair = this.getPairSwimmers(pairId);
      if (!pair) continue;
      const [swA, swB] = pair;
      if (swA.entering > 0 || swB.entering > 0) continue;

      const cfg = this.getPairConfig(pairId);
      const rw = this.getSwimmerRenderWidth(swA);
      const sep = rw * cfg.sepFactor;

      if (st.phase === 'free') {
        st.timer -= dt;
        if (st.timer <= 0) {
          this.beginPairApproach(st, swA, swB);
        }
      } else if (st.phase === 'approaching') {
        st.timer -= dt;
        swA.pauseTimer = 0;
        swB.pauseTimer = 0;
        swA.targetX = st.meetX - sep;
        swA.targetY = st.meetY;
        swB.targetX = st.meetX + sep;
        swB.targetY = st.meetY;

        const distA = Math.hypot(swA.targetX - swA.x, swA.targetY - swA.y);
        const distB = Math.hypot(swB.targetX - swB.x, swB.targetY - swB.y);
        if ((distA < 9 && distB < 9) || (st.timer <= 0 && distA < 28 && distB < 28)) {
          st.phase = 'interacting';
          st.duration = cfg.interactDuration;
          st.timer = cfg.interactDuration;
          st.effectPhase = 0;
          st.fxAccum = 0;
          this.spawnPairInteractionFx(st, swA, swB, true);
        } else if (st.timer <= 0) {
          // Safety abort in an overly crowded tank: return smoothly to free swimming & retry soon
          st.phase = 'free';
          st.timer = 4.5;
          this.pickTarget(swA);
          this.pickTarget(swB);
        }
      } else if (st.phase === 'interacting') {
        st.timer -= dt;
        st.effectPhase = (st.effectPhase + dt * 3.6) % (TAU * 100);
        st.fxAccum += dt;
        const fxInterval = pairId === 'kissing_gourami' ? 0.42 : 0.25;
        if (st.fxAccum >= fxInterval) {
          st.fxAccum -= fxInterval;
          this.spawnPairInteractionFx(st, swA, swB, false);
        }
        if (st.timer <= 0) {
          this.beginPairParting(st, swA, swB);
        }
      } else if (st.phase === 'parting') {
        st.timer -= dt;
        if (st.timer <= 0) {
          st.phase = 'free';
          st.timer = cfg.repeatMin + Math.random() * (cfg.repeatMax - cfg.repeatMin);
        }
      }
    }

    // Compute gentle pair-wise 2D elliptical soft separation so creatures never pile up or overlap
    const n = this.swimmers.length;
    const sepAx = new Float64Array(n);
    const sepAy = new Float64Array(n);
    if (n > 1) {
      const rws = new Float64Array(n);
      const rhs = new Float64Array(n);
      for (let i = 0; i < n; i += 1) {
        const sw = this.swimmers[i];
        const rw = this.getSwimmerRenderWidth(sw);
        const drawable = this.getSwimmerDrawable(sw);
        const aspect = drawable ? drawable.height / drawable.width : 0.56;
        rws[i] = rw;
        rhs[i] = rw * aspect;
      }

      // Slightly tighten comfort radius in crowded 11-24 fish tanks so wall pressure never causes jitter
      const crowdFactor = n > 10 ? Math.max(0.72, 1 - (n - 10) * 0.022) : 1.0;

      for (let i = 0; i < n; i += 1) {
        const a = this.swimmers[i];
        if (a.entering > 0) continue;
        const specA = AQUARIUM_SPECIES_MAP[a.speciesId];
        const pairStateA =
          a.pairRole && isSplitPairSpecies(a.speciesId) ? this.pairStates.get(a.speciesId) : undefined;

        for (let j = i + 1; j < n; j += 1) {
          const b = this.swimmers[j];
          if (b.entering > 0) continue;
          const specB = AQUARIUM_SPECIES_MAP[b.speciesId];
          const pairStateB =
            b.pairRole && isSplitPairSpecies(b.speciesId) ? this.pairStates.get(b.speciesId) : undefined;

          // Disable A<->B separation during approach & interaction so partners meet snugly lip-to-lip / tail-to-tail!
          if (
            a.pairRole &&
            b.pairRole &&
            a.speciesId === b.speciesId &&
            pairStateA &&
            (pairStateA.phase === 'approaching' || pairStateA.phase === 'interacting')
          ) {
            continue;
          }

          // Surface floaters stay on surfaceY and only separate horizontally from other floaters
          if (specA.isSurfaceFloater || specB.isSurfaceFloater) {
            if (specA.isSurfaceFloater && specB.isSurfaceFloater) {
              const minDx = (rws[i] + rws[j]) * 0.44 * crowdFactor;
              const dx = a.x - b.x;
              const absDx = Math.abs(dx);
              if (absDx < minDx) {
                const pen = 1 - absDx / Math.max(1, minDx);
                const sign = absDx > 0.5 ? (dx > 0 ? 1 : -1) : i % 2 === 0 ? -1 : 1;
                const push = pen * (0.55 + 0.45 * pen) * 86;
                sepAx[i] += sign * push;
                sepAx[j] -= sign * push;
              }
            }
            continue;
          }

          // Bottom walkers stay glued to the sand and NEVER stack on top of each other!
          if (specA.isBottomWalker && specB.isBottomWalker) {
            const minDx = Math.max(58, (rws[i] + rws[j]) * 0.62);
            const dx = a.x - b.x;
            const absDx = Math.abs(dx);
            if (absDx < minDx) {
              const pen = 1 - absDx / Math.max(1, minDx);
              const sign = absDx > 0.5 ? (dx > 0 ? 1 : -1) : i % 2 === 0 ? -1 : 1;
              const push = pen * (0.65 + 0.55 * pen) * 145;
              sepAx[i] += sign * push;
              sepAx[j] -= sign * push;
              // Direct gentle positional depenetration so Slacking Crab & Duplex Hermit Crab never overlap
              if (absDx < minDx * 0.72) {
                const depen = (minDx * 0.72 - absDx) * Math.min(1, dt * 8.5) * 0.5;
                a.x = Math.max(18, Math.min(this.width - 18, a.x + sign * depen));
                b.x = Math.max(18, Math.min(this.width - 18, b.x - sign * depen));
              }
              if (pen > 0.36) {
                if (a.pauseTimer > 0.25) a.pauseTimer = 0.25;
                if (b.pauseTimer > 0.25) b.pauseTimer = 0.25;
                if (Math.abs(a.targetX - b.targetX) < minDx * 0.85) {
                  this.pickTarget(sign > 0 ? a : b);
                }
              }
            }
            continue;
          }

          const minRx = Math.max(26, (rws[i] + rws[j]) * 0.38 * crowdFactor);
          const minRy = Math.max(22, (rhs[i] + rhs[j]) * 0.46 * crowdFactor);
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const nx = dx / minRx;
          const ny = dy / minRy;
          const eDist = Math.hypot(nx, ny);
          if (eDist >= 1) continue;

          const pen = 1 - eDist;
          const falloff = pen * (0.6 + 0.4 * pen);

          // Swimmer vs. bottom walker: keep walker rooted on sand, lift swimmer smoothly above
          if (specA.isBottomWalker || specB.isBottomWalker) {
            const swIdx = specA.isBottomWalker ? j : i;
            const signX = swIdx === i ? (dx >= 0 ? 1 : -1) : dx <= 0 ? 1 : -1;
            const horizMag = eDist > 0.05 ? Math.abs(nx) / eDist : 0.45;
            sepAx[swIdx] += signX * horizMag * falloff * 58;
            sepAy[swIdx] -=
              (0.65 + 0.35 * Math.min(1, Math.abs(ny) / Math.max(0.1, eDist))) * falloff * 135;
            continue;
          }

          // Swimmer vs. swimmer: smooth elliptical repulsion biased toward vertical lane clearance
          const midA = specA.layerMinY + specA.layerMaxY;
          const midB = specB.layerMinY + specB.layerMaxY;
          const laneSign =
            Math.abs(dy) > 1.5
              ? dy > 0
                ? 1
                : -1
              : Math.abs(midA - midB) > 0.01
                ? midA < midB
                  ? -1
                  : 1
                : i % 2 === 0
                  ? -1
                  : 1;

          let ux: number;
          let uy: number;
          if (eDist < 0.01) {
            ux = i % 2 === 0 ? -0.35 : 0.35;
            uy = laneSign * 0.94;
          } else {
            ux = nx / eDist;
            uy = ny / eDist;
            // Bias head-on encounters into clean upper/lower swimming lanes instead of jittery reversals
            if (Math.abs(uy) < 0.38) {
              uy = uy * 0.55 + laneSign * 0.45;
            }
          }

          const pushX = ux * falloff * 72;
          const pushY = uy * falloff * 150;
          // Let bystanders smoothly yield space around an approaching/interacting couple
          const weightA =
            pairStateA?.phase === 'interacting'
              ? 0
              : pairStateA?.phase === 'approaching'
                ? 0.28
                : pairStateB?.phase === 'interacting'
                  ? 1.35
                  : pairStateB?.phase === 'approaching'
                    ? 1.22
                    : 1;
          const weightB =
            pairStateB?.phase === 'interacting'
              ? 0
              : pairStateB?.phase === 'approaching'
                ? 0.28
                : pairStateA?.phase === 'interacting'
                  ? 1.35
                  : pairStateA?.phase === 'approaching'
                    ? 1.22
                    : 1;
          sepAx[i] += pushX * weightA;
          sepAy[i] += pushY * weightA;
          sepAx[j] -= pushX * weightB;
          sepAy[j] -= pushY * weightB;

          // If a paused creature is crowded by an approaching neighbor, gently wake it to glide elsewhere
          if (pen > 0.48) {
            if (a.pauseTimer > 0.35) a.pauseTimer = 0.35;
            if (b.pauseTimer > 0.35) b.pauseTimer = 0.35;
          }
        }
      }
    }

    // Update swimmers
    const surfaceY = this.height * 0.095;
    const sandY = this.height * 0.855;
    const swimMinY = this.height * 0.145;
    const swimMaxY = this.height * 0.825;

    for (let i = 0; i < n; i += 1) {
      const sw = this.swimmers[i];
      const spec = AQUARIUM_SPECIES_MAP[sw.speciesId];
      sw.pokeGlow = Math.max(0, sw.pokeGlow - dt * 1.1);
      sw.puffAmount = Math.max(0, sw.puffAmount - dt * 0.36);

      if (sw.hopOffset < 0 || sw.hopVel !== 0) {
        sw.hopOffset += sw.hopVel * dt;
        sw.hopVel += 420 * dt;
        if (sw.hopOffset >= 0) {
          sw.hopOffset = 0;
          sw.hopVel = 0;
        }
      }

      if (sw.entering > 0) {
        sw.entering = Math.max(0, sw.entering - dt * 1.55);
        const t = 1 - sw.entering;
        const ease = 1 - Math.pow(1 - t, 3);
        sw.x = sw.enterStartX + (sw.enterEndX - sw.enterStartX) * ease;
        sw.y =
          sw.enterStartY +
          (sw.enterEndY - sw.enterStartY) * ease -
          Math.sin(t * Math.PI) * (spec.isSurfaceFloater ? 8 : 18);
        sw.swimPhase = (sw.swimPhase + dt * Math.max(3.5, spec.waveFreq * 1.35)) % (TAU * 100);
        if (sw.entering === 0) {
          this.pickTarget(sw);
        }
        continue;
      }

      const pairState =
        sw.pairRole && isSplitPairSpecies(sw.speciesId) ? this.pairStates.get(sw.speciesId) : undefined;

      if (pairState?.phase === 'interacting' && sw.pairRole) {
        const cfg = this.getPairConfig(pairState.speciesId);
        const rw = this.getSwimmerRenderWidth(sw);
        const sep = rw * cfg.sepFactor;
        const isA = sw.pairRole === 'a';

        let goalX: number;
        let goalY: number;
        if (pairState.speciesId === 'kissing_gourami') {
          const bob = Math.sin(pairState.effectPhase * 0.85) * 3.2;
          const kissBop = Math.pow(Math.max(0, Math.sin(pairState.effectPhase * 1.35)), 2) * 3.0;
          goalX = isA ? pairState.meetX - sep + kissBop : pairState.meetX + sep - kissBop;
          goalY = pairState.meetY + bob;
        } else {
          const bob = Math.sin(pairState.effectPhase * 0.72) * 3.8;
          const sway = Math.sin(pairState.effectPhase * 1.1) * 1.8;
          goalX = isA ? pairState.meetX - sep + sway : pairState.meetX + sep - sway;
          goalY = pairState.meetY + bob;
        }

        const follow = Math.min(1, dt * 10.5);
        sw.x += (goalX - sw.x) * follow;
        sw.y += (goalY - sw.y) * follow;
        sw.vx *= Math.pow(0.06, dt);
        sw.vy *= Math.pow(0.06, dt);
        sw.facing = isA ? 1 : -1;
        const targetDirScale = this.getTargetDirScale(sw);
        sw.dirScale += (targetDirScale - sw.dirScale) * Math.min(1, dt * 9.5);
        sw.swimPhase = (sw.swimPhase + dt * spec.waveFreq * 0.95) % (TAU * 100);
        sw.bobPhase = (sw.bobPhase + dt * 1.4) % (TAU * 100);
        continue;
      }

      const dx = sw.targetX - sw.x;
      const dy = sw.targetY - sw.y;
      const dist = Math.hypot(dx, dy);

      if (pairState?.phase === 'approaching' && sw.pairRole) {
        const speedMul = 1.38 + sw.pokeGlow * 0.55;
        const arriveScale = Math.min(1, dist / 22);
        const speed = spec.swimSpeed * speedMul * Math.max(0.28, arriveScale);
        const desiredVx = dist > 0.5 ? (dx / dist) * speed : 0;
        const desiredVy = dist > 0.5 ? (dy / dist) * speed * 0.85 : 0;
        const blend = Math.min(1, dt * 5.2);
        sw.vx += (desiredVx - sw.vx) * blend;
        sw.vy += (desiredVy - sw.vy) * blend;
      } else if (sw.pauseTimer > 0) {
        sw.pauseTimer = Math.max(0, sw.pauseTimer - dt);
        sw.vx *= Math.pow(0.18, dt);
        sw.vy *= Math.pow(0.18, dt);
        if (sw.pauseTimer === 0) {
          this.pickTarget(sw);
        }
      } else if (dist < 14) {
        sw.pauseTimer =
          spec.isBottomWalker || spec.isSurfaceFloater
            ? 1.4 + Math.random() * 2.2
            : 0.4 + Math.random() * 1.2;
      } else {
        const speedMul = 1 + sw.pokeGlow * 0.7;
        const desiredVx = (dx / dist) * spec.swimSpeed * speedMul;
        const desiredVy =
          spec.isBottomWalker || spec.isSurfaceFloater
            ? 0
            : (dy / dist) * spec.swimSpeed * 0.62 * speedMul;
        const blend = Math.min(1, dt * 2.8);
        sw.vx += (desiredVx - sw.vx) * blend;
        sw.vy += (desiredVy - sw.vy) * blend;
      }

      // Smoothly fold clamped soft-separation acceleration into velocity (damped, zero jitter)
      const clampedSepAx = Math.max(-110, Math.min(110, sepAx[i]));
      const clampedSepAy =
        spec.isBottomWalker || spec.isSurfaceFloater ? 0 : Math.max(-165, Math.min(165, sepAy[i]));
      sw.vx += clampedSepAx * dt;
      sw.vy += clampedSepAy * dt;

      const isApproaching = pairState?.phase === 'approaching';
      const maxVx =
        spec.swimSpeed * (sw.pauseTimer > 0 ? 0.85 : (isApproaching ? 1.75 : 1.45) + sw.pokeGlow * 0.7);
      const maxVy =
        spec.swimSpeed * (sw.pauseTimer > 0 ? 0.85 : (isApproaching ? 1.35 : 1.05) + sw.pokeGlow * 0.5);
      sw.vx = Math.max(-maxVx, Math.min(maxVx, sw.vx));
      sw.vy =
        spec.isBottomWalker || spec.isSurfaceFloater
          ? 0
          : Math.max(-maxVy, Math.min(maxVy, sw.vy));

      sw.x += sw.vx * dt;
      sw.y += sw.vy * dt;

      if (spec.isSurfaceFloater) {
        sw.y = surfaceY;
        sw.vy = 0;
      } else if (spec.isBottomWalker) {
        sw.y = sandY;
        sw.vy = 0;
      } else {
        if (sw.y < swimMinY) {
          sw.y = swimMinY;
          if (sw.vy < 0) sw.vy = 0;
        } else if (sw.y > swimMaxY) {
          sw.y = swimMaxY;
          if (sw.vy > 0) sw.vy = 0;
        }
      }

      const marginX = spec.isSurfaceFloater ? Math.max(14, this.width * 0.085) : 14;
      if (sw.x < marginX) {
        sw.x = marginX;
        if (sw.vx < 0) sw.vx = Math.abs(sw.vx) * 0.55;
        if (!isApproaching && sw.targetX <= marginX + 8) {
          this.pickTarget(sw);
        }
      } else if (sw.x > this.width - marginX) {
        sw.x = this.width - marginX;
        if (sw.vx > 0) sw.vx = -Math.abs(sw.vx) * 0.55;
        if (!isApproaching && sw.targetX >= this.width - marginX - 8) {
          this.pickTarget(sw);
        }
      }

      if (isApproaching && sw.pairRole && dist < 20) {
        // Pre-align face-to-face right as partners arrive at the rendezvous spot
        sw.facing = sw.pairRole === 'a' ? 1 : -1;
      } else {
        const flipThreshold = sw.pauseTimer > 0 ? 11.5 : 5.5;
        if (Math.abs(sw.vx) > flipThreshold) {
          sw.facing = sw.vx > 0 ? 1 : -1;
        }
      }
      const targetDirScale = this.getTargetDirScale(sw);
      sw.dirScale += (targetDirScale - sw.dirScale) * Math.min(1, dt * 7.5);

      const speedRatio = Math.min(1.8, Math.hypot(sw.vx, sw.vy) / Math.max(12, spec.swimSpeed));
      const dynamicWaveFreq = spec.waveFreq * (0.65 + speedRatio * 0.55);
      sw.swimPhase = (sw.swimPhase + dt * dynamicWaveFreq) % (TAU * 100);
      sw.bobPhase = (sw.bobPhase + dt * 1.4) % (TAU * 100);
    }
  }

  private render(): void {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;

    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, w, h);

    this.drawWaterBackdrop(ctx, w, h);
    this.drawCaustics(ctx, w, h);
    this.drawBackPlants(ctx, w, h);
    this.drawSubstrateAndPebbles(ctx, w, h);
    this.drawAtlantisRuinBack(ctx, w, h);
    if (this.showCrownDecor) {
      this.drawSunkenCrown(ctx, w, h);
    }

    // Soft glowing aura blooming behind interacting split-pair couples
    this.drawPairInteractionBackGlow(ctx);

    // Pass 1: Swimming species (with gentle projected seabed shadows for low swimmers like lobster)
    const swimmersSorted = [...this.swimmers].sort((a, b) => a.y - b.y);
    for (const sw of swimmersSorted) {
      const sp = AQUARIUM_SPECIES_MAP[sw.speciesId];
      if (sp.isBottomWalker || sp.isSurfaceFloater) continue;
      if (sw.y > h * 0.56 || sw.speciesId === 'lobster') {
        this.drawSwimmerContactShadow(ctx, sw, w, h, false);
      }
    }
    for (const sw of swimmersSorted) {
      const sp = AQUARIUM_SPECIES_MAP[sw.speciesId];
      if (sp.isBottomWalker || sp.isSurfaceFloater) continue;
      this.drawSwimmer(ctx, sw);
    }

    // Pass 2: Seabed walkers (Slacking Crab, Duplex Hermit Crab) with grounded seabed contact shadows
    for (const sw of swimmersSorted) {
      if (!AQUARIUM_SPECIES_MAP[sw.speciesId].isBottomWalker) continue;
      this.drawSwimmerContactShadow(ctx, sw, w, h, true);
      this.drawSwimmer(ctx, sw);
    }

    // Foreground Atlantis fluted columns + curved arch lintel so fish & crabs genuinely pass THROUGH/BEHIND the archway!
    this.drawAtlantisRuinFrontArch(ctx, w, h);

    this.drawBubblesAndSplashes(ctx);
    this.drawPairEffectParticles(ctx);
    this.drawWaterSurface(ctx, w, h);

    // Pass 3: Surface floaters (e.g. Sushi Boat) rendered buoyantly ON the water surface
    for (const sw of swimmersSorted) {
      if (!AQUARIUM_SPECIES_MAP[sw.speciesId].isSurfaceFloater) continue;
      this.drawSwimmer(ctx, sw);
    }

    this.drawGlassSheen(ctx, w, h);

    if (this.showLabels && this.swimmers.length > 0) {
      this.drawAllFishNameplates(ctx, w, h);
    } else if (this.swimmers.length === 0) {
      this.drawEmptyHint(ctx, w, h);
    }

    ctx.restore();
  }

  private drawWaterBackdrop(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    // Jewel-like tropical water gradient matching our 3D studio aquarium palette
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    if (this.theme === 'day') {
      grad.addColorStop(0, '#38c6e8');
      grad.addColorStop(0.36, '#1598c9');
      grad.addColorStop(0.74, '#0c6294');
      grad.addColorStop(1, '#083c63');
    } else if (this.theme === 'sunset') {
      grad.addColorStop(0, '#f09a6e');
      grad.addColorStop(0.28, '#b2677c');
      grad.addColorStop(0.62, '#2d4d7c');
      grad.addColorStop(1, '#102246');
    } else {
      grad.addColorStop(0, '#0f5074');
      grad.addColorStop(0.38, '#0a3356');
      grad.addColorStop(0.74, '#071f3e');
      grad.addColorStop(1, '#041026');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Radiant upper sun/moon light bloom pouring into the center-left water column
    const bloomR = Math.max(w * 0.64, h * 0.72);
    const bloom = ctx.createRadialGradient(w * 0.42, h * 0.04, 6, w * 0.42, h * 0.14, bloomR);
    if (this.theme === 'day') {
      bloom.addColorStop(0, 'rgba(205, 253, 255, 0.28)');
      bloom.addColorStop(0.42, 'rgba(96, 232, 248, 0.12)');
      bloom.addColorStop(1, 'rgba(56, 198, 232, 0)');
    } else if (this.theme === 'sunset') {
      bloom.addColorStop(0, 'rgba(255, 218, 160, 0.28)');
      bloom.addColorStop(0.42, 'rgba(244, 148, 114, 0.11)');
      bloom.addColorStop(1, 'rgba(178, 103, 124, 0)');
    } else {
      bloom.addColorStop(0, 'rgba(125, 216, 255, 0.18)');
      bloom.addColorStop(0.45, 'rgba(56, 152, 218, 0.07)');
      bloom.addColorStop(1, 'rgba(15, 80, 116, 0)');
    }
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, w, h);

    // Subtle glass-wall side vignette for genuine enclosed-tank depth
    const edgeW = Math.max(24, w * 0.12);
    const leftVig = ctx.createLinearGradient(0, 0, edgeW, 0);
    leftVig.addColorStop(0, 'rgba(4, 22, 42, 0.22)');
    leftVig.addColorStop(1, 'rgba(4, 22, 42, 0)');
    ctx.fillStyle = leftVig;
    ctx.fillRect(0, 0, edgeW, h);

    const rightVig = ctx.createLinearGradient(w, 0, w - edgeW, 0);
    rightVig.addColorStop(0, 'rgba(4, 22, 42, 0.22)');
    rightVig.addColorStop(1, 'rgba(4, 22, 42, 0)');
    ctx.fillStyle = rightVig;
    ctx.fillRect(w - edgeW, 0, edgeW, h);

    // 5 soft bi-directionally feathered volumetric diagonal sunlight shafts
    this.drawVolumetricGodRays(ctx, w, h);
  }

  private drawVolumetricGodRays(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const bw = 200;
    const bh = 132;
    if (!this.rayBuffer && typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = bw;
      c.height = bh;
      const rctx = c.getContext('2d');
      if (rctx) {
        this.rayBuffer = c;
        this.rayCtx = rctx;
      }
    }
    if (!this.rayBuffer || !this.rayCtx) return;

    const rctx = this.rayCtx;
    rctx.save();
    rctx.globalCompositeOperation = 'source-over';
    rctx.clearRect(0, 0, bw, bh);

    const rgb =
      this.theme === 'day'
        ? '220, 252, 255'
        : this.theme === 'sunset'
          ? '255, 214, 162'
          : '148, 216, 255';
    const basePeak = this.theme === 'day' ? 0.165 : this.theme === 'sunset' ? 0.15 : 0.088;

    const shafts: ReadonlyArray<readonly [number, number, number, number]> = [
      // [topXFrac, topHalfW, botHalfW, strengthMul]
      [0.10, 14, 28, 0.82],
      [0.27, 19, 36, 1.05],
      [0.45, 22, 42, 1.12],
      [0.65, 17, 34, 0.94],
      [0.83, 14, 26, 0.78],
    ];
    const slantX = bw * 0.23;

    for (let i = 0; i < shafts.length; i += 1) {
      const [xFrac, topHW, botHW, mul] = shafts[i];
      const sway = Math.sin(this.causticPhase + i * 1.38) * 6.5;
      const breath = 0.84 + 0.16 * Math.cos(this.causticPhase * 2 + i * 1.9);
      const peak = basePeak * mul * breath;

      const topX = bw * xFrac + sway;
      const botX = topX + slantX + sway * 0.4;
      const midX = (topX + botX) * 0.5;
      const midY = bh * 0.5;
      const midHW = (topHW + botHW) * 0.52;

      // Perpendicular vector across the diagonal shaft for seamless left/right feathering
      const axisLen = Math.hypot(botX - topX, bh) || 1;
      const perpX = bh / axisLen;
      const perpY = -(botX - topX) / axisLen;

      const g = rctx.createLinearGradient(
        midX - perpX * midHW,
        midY - perpY * midHW,
        midX + perpX * midHW,
        midY + perpY * midHW,
      );
      g.addColorStop(0, `rgba(${rgb}, 0)`);
      g.addColorStop(0.24, `rgba(${rgb}, ${(peak * 0.36).toFixed(4)})`);
      g.addColorStop(0.5, `rgba(${rgb}, ${peak.toFixed(4)})`);
      g.addColorStop(0.76, `rgba(${rgb}, ${(peak * 0.36).toFixed(4)})`);
      g.addColorStop(1, `rgba(${rgb}, 0)`);

      rctx.fillStyle = g;
      rctx.beginPath();
      rctx.moveTo(topX - topHW, 0);
      rctx.lineTo(topX + topHW, 0);
      rctx.lineTo(botX + botHW, bh);
      rctx.lineTo(botX - botHW, bh);
      rctx.closePath();
      rctx.fill();
    }

    // Smooth vertical attenuation mask so rays glow near the surface and melt away softly before the sand
    rctx.globalCompositeOperation = 'destination-in';
    const vMask = rctx.createLinearGradient(0, 0, 0, bh);
    vMask.addColorStop(0, 'rgba(255, 255, 255, 0.88)');
    vMask.addColorStop(0.16, 'rgba(255, 255, 255, 1)');
    vMask.addColorStop(0.52, 'rgba(255, 255, 255, 0.48)');
    vMask.addColorStop(0.80, 'rgba(255, 255, 255, 0.12)');
    vMask.addColorStop(0.94, 'rgba(255, 255, 255, 0)');
    rctx.fillStyle = vMask;
    rctx.fillRect(0, 0, bw, bh);
    rctx.restore();

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.rayBuffer, 0, 0, w, h);
    ctx.restore();
  }

  private drawCaustics(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    ctx.save();

    // 1. Top-surface refracted caustic shimmer ribbons hugging upper water (0.06h..0.28h)
    const causticRgb =
      this.theme === 'day'
        ? '216, 252, 255'
        : this.theme === 'sunset'
          ? '255, 224, 178'
          : '140, 222, 255';
    const bandAlpha = this.theme === 'day' ? 0.14 : this.theme === 'sunset' ? 0.12 : 0.075;
    const stepX = Math.max(12, Math.round(w / 32));

    for (let b = 0; b < 3; b += 1) {
      const yCenter = h * (0.095 + b * 0.062);
      const halfThick = Math.max(5.5, h * (0.036 - b * 0.005));
      const a = bandAlpha * (1 - b * 0.22);

      const g = ctx.createLinearGradient(0, yCenter - halfThick * 1.4, 0, yCenter + halfThick * 1.4);
      g.addColorStop(0, `rgba(${causticRgb}, 0)`);
      g.addColorStop(0.5, `rgba(${causticRgb}, ${a.toFixed(4)})`);
      g.addColorStop(1, `rgba(${causticRgb}, 0)`);

      ctx.fillStyle = g;
      ctx.beginPath();
      for (let x = 0; x <= w + stepX; x += stepX) {
        const px = Math.min(w, x);
        const topWave =
          Math.sin(this.causticPhase * 2 + px * 0.026 + b * 2.1) * 4.2 +
          Math.cos(this.causticPhase - px * 0.044 + b) * 2.1;
        const y = yCenter - halfThick * (0.72 + 0.35 * Math.sin(px * 0.019 - this.causticPhase + b)) + topWave;
        if (x === 0) ctx.moveTo(px, y);
        else ctx.lineTo(px, y);
      }
      for (let x = w; x >= -stepX; x -= stepX) {
        const px = Math.max(0, x);
        const botWave =
          Math.sin(this.causticPhase * 2 - px * 0.031 + b * 1.4) * 4.8 +
          Math.sin(this.causticPhase + px * 0.052 + b * 2.5) * 1.9;
        const y = yCenter + halfThick * (0.78 + 0.32 * Math.cos(px * 0.023 + this.causticPhase * 2 + b)) + botWave;
        ctx.lineTo(px, y);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Subtle interlaced bright caustic refraction filaments right below the surface meniscus
    const filamentAlpha = this.theme === 'day' ? 0.16 : this.theme === 'sunset' ? 0.12 : 0.08;
    ctx.strokeStyle = `rgba(${causticRgb}, ${filamentAlpha})`;
    ctx.lineWidth = 1.25;
    for (let i = 0; i < 6; i += 1) {
      const cx = ((w * (0.12 + i * 0.16) + Math.sin(this.causticPhase + i * 1.7) * 22) % (w + 40)) - 20;
      const cy = h * (0.105 + (i % 3) * 0.045) + Math.cos(this.causticPhase * 2 + i) * 3.5;
      const span = 18 + (i % 3) * 10;
      ctx.beginPath();
      ctx.moveTo(cx - span, cy + 2);
      ctx.quadraticCurveTo(cx, cy - 4.5, cx + span, cy + 1.5);
      ctx.stroke();
    }

    // 2. Drifting microscopic underwater bokeh light motes for rich atmospheric depth
    for (const m of this.motes) {
      const mx = m.xRatio * w;
      const my = m.yRatio * h;
      const pulse = 0.52 + 0.48 * Math.sin(m.phase);
      const alpha =
        m.alpha * pulse * (this.theme === 'day' ? 1.0 : this.theme === 'sunset' ? 0.92 : 0.78);
      if (alpha <= 0.02) continue;

      const moteRgb =
        this.theme === 'sunset'
          ? m.warm
            ? '255, 224, 168'
            : '255, 200, 185'
          : this.theme === 'night'
            ? m.warm
              ? '165, 243, 252'
              : '125, 211, 252'
            : m.warm
              ? '254, 249, 205'
              : '207, 250, 254';

      const glowR = m.r * (m.r > 2 ? 2.4 : 1.9);
      const mg = ctx.createRadialGradient(mx, my, 0, mx, my, glowR);
      mg.addColorStop(0, `rgba(${moteRgb}, ${Math.min(0.88, alpha * 1.45).toFixed(3)})`);
      mg.addColorStop(0.45, `rgba(${moteRgb}, ${(alpha * 0.65).toFixed(3)})`);
      mg.addColorStop(1, `rgba(${moteRgb}, 0)`);
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(mx, my, glowR, 0, TAU);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawBackPlants(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const baseY = h * 0.918;
    const widthScale = Math.max(0.75, Math.min(1.42, w / 380));
    const segments = 12;

    ctx.save();
    for (const layer of ['back', 'front'] as const) {
      const isFront = layer === 'front';
      for (const p of this.plants) {
        if (p.layer !== layer) continue;

        const baseX = w * p.xRatio;
        const bladeH = h * p.heightRatio;
        const leanPx = p.lean * widthScale;
        const maxHalfW = p.midW * widthScale * (isFront ? 0.58 : 0.64);
        const swayAmp = (isFront ? 10.5 : 8.2) * widthScale;

        const leftPts: Array<[number, number]> = [];
        const rightPts: Array<[number, number]> = [];
        const spinePts: Array<[number, number]> = [];

        for (let i = 0; i <= segments; i += 1) {
          const t = i / segments;
          // Smooth S-curve + phase-lagged swaying from anchored sandbed root to fluttering tip
          const sway = Math.sin(p.phase - t * 2.35) * swayAmp * Math.pow(t, 1.42);
          const sCurve = Math.sin(t * Math.PI * 1.65 + p.hueShift * 0.25) * maxHalfW * 0.42 * t;
          const sx = baseX + leanPx * Math.pow(t, 1.32) + sway + sCurve;
          const sy = baseY - bladeH * t;
          spinePts.push([sx, sy]);

          // Broad graceful ribbon tapering organically to a watercolor tip with subtle wavy kelp margins
          const taper = Math.pow(Math.sin(Math.pow(t, 0.74) * Math.PI), 0.68);
          const stemFloor = t < 0.14 ? 0.34 + (t / 0.14) * 0.25 : 0;
          const marginRipple = 1 + 0.14 * Math.sin(t * 10.5 + p.phase * 0.5 + p.waveFreq);
          const hw = Math.max(0.5, maxHalfW * Math.max(stemFloor, taper) * marginRipple);
          const edgeWave = Math.cos(t * 9.0 - p.phase) * hw * 0.16 * t;
          leftPts.push([sx - hw + edgeWave, sy]);
          rightPts.push([sx + hw + edgeWave, sy]);
        }

        const tipPt = spinePts[segments];
        const grad = ctx.createLinearGradient(baseX, baseY, tipPt[0], tipPt[1]);
        if (this.theme === 'night') {
          if (isFront) {
            grad.addColorStop(0, '#093c46');
            grad.addColorStop(0.48, '#167675');
            grad.addColorStop(0.84, '#36b5ae');
            grad.addColorStop(1, '#6ce5d6');
          } else {
            grad.addColorStop(0, '#052232');
            grad.addColorStop(0.55, '#0b4954');
            grad.addColorStop(1, '#197b7d');
          }
        } else if (this.theme === 'sunset') {
          if (isFront) {
            grad.addColorStop(0, '#16524e');
            grad.addColorStop(0.45, '#349374');
            grad.addColorStop(0.82, '#86c982');
            grad.addColorStop(1, '#cde592');
          } else {
            grad.addColorStop(0, '#113747');
            grad.addColorStop(0.55, '#1d6562');
            grad.addColorStop(1, '#479f84');
          }
        } else if (isFront) {
          grad.addColorStop(0, '#117965');
          grad.addColorStop(0.42, '#2ec28d');
          grad.addColorStop(0.78, '#7de79c');
          grad.addColorStop(1, '#c2f48b');
        } else {
          grad.addColorStop(0, '#0a5858');
          grad.addColorStop(0.52, '#118071');
          grad.addColorStop(1, '#26b593');
        }

        ctx.globalAlpha = isFront ? 0.88 : 0.72;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(leftPts[0][0], leftPts[0][1]);
        for (let i = 1; i < segments; i += 1) {
          const midX = (leftPts[i][0] + leftPts[i + 1][0]) * 0.5;
          const midY = (leftPts[i][1] + leftPts[i + 1][1]) * 0.5;
          ctx.quadraticCurveTo(leftPts[i][0], leftPts[i][1], midX, midY);
        }
        ctx.lineTo(tipPt[0], tipPt[1]);
        for (let i = segments - 1; i >= 1; i -= 1) {
          const midX = (rightPts[i][0] + rightPts[i - 1][0]) * 0.5;
          const midY = (rightPts[i][1] + rightPts[i - 1][1]) * 0.5;
          ctx.quadraticCurveTo(rightPts[i][0], rightPts[i][1], midX, midY);
        }
        ctx.lineTo(rightPts[0][0], rightPts[0][1]);
        ctx.closePath();
        ctx.fill();

        // Delicate watercolor backlit rim highlight + central midrib vein sheen on sunlit front fronds
        if (isFront) {
          ctx.globalAlpha = this.theme === 'night' ? 0.20 : 0.30;
          ctx.strokeStyle = this.theme === 'night' ? '#a5f3fc' : '#e6ffd6';
          ctx.lineWidth = Math.max(0.8, 1.05 * widthScale);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(spinePts[1][0], spinePts[1][1]);
          for (let i = 2; i < segments; i += 1) {
            ctx.lineTo(spinePts[i][0], spinePts[i][1]);
          }
          ctx.stroke();

          // Soft sunlit margin catchlight along upper-left edge
          ctx.globalAlpha = this.theme === 'night' ? 0.16 : 0.24;
          ctx.lineWidth = Math.max(0.7, 0.9 * widthScale);
          ctx.beginPath();
          ctx.moveTo(leftPts[2][0], leftPts[2][1]);
          for (let i = 3; i < segments; i += 1) {
            ctx.lineTo(leftPts[i][0], leftPts[i][1]);
          }
          ctx.lineTo(tipPt[0], tipPt[1]);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  private getSandSurfaceY(x: number, w: number, h: number): number {
    const floorY = h * 0.875;
    const u = Math.max(0, Math.min(1, x / Math.max(1, w)));
    // Matches 3D water.ts floorHeight subtle rise near left & right walls + sculpted natural sand dunes
    const edgeRise = Math.pow((u - 0.5) * 2, 4) * 5.5;
    const dune = Math.sin(u * Math.PI * 2.4 - 0.45) * 3.2 + Math.cos(u * Math.PI * 4.2 + 0.7) * 1.4;
    return floorY - edgeRise + dune;
  }

  private traceForegroundSandPath(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const step = Math.max(10, Math.round(w / 34));
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, this.getSandSurfaceY(0, w, h));
    for (let x = step; x < w; x += step) {
      ctx.lineTo(x, this.getSandSurfaceY(x, w, h));
    }
    ctx.lineTo(w, this.getSandSurfaceY(w, w, h));
    ctx.lineTo(w, h);
    ctx.closePath();
  }

  private drawSubstrateAndPebbles(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const floorY = h * 0.875;
    const backY = h * 0.852;
    const step = Math.max(12, Math.round(w / 28));

    ctx.save();

    // 1. Distant softly shaded back sand dune ridge for authentic foreground/background seabed depth
    const backGrad = ctx.createLinearGradient(0, backY - 8, 0, h);
    if (this.theme === 'night') {
      backGrad.addColorStop(0, '#243c52');
      backGrad.addColorStop(1, '#142333');
    } else if (this.theme === 'sunset') {
      backGrad.addColorStop(0, '#bd896e');
      backGrad.addColorStop(1, '#7c5347');
    } else {
      backGrad.addColorStop(0, '#dac89b');
      backGrad.addColorStop(1, '#af976b');
    }
    ctx.fillStyle = backGrad;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, backY - 3);
    for (let x = step; x <= w + step; x += step) {
      const px = Math.min(w, x);
      const u = px / Math.max(1, w);
      const ridgeY =
        backY -
        Math.pow((u - 0.5) * 2, 4) * 5.0 +
        Math.sin(u * Math.PI * 2.1 + 1.25) * 3.8 +
        Math.cos(u * Math.PI * 3.8 - 0.6) * 1.5;
      ctx.lineTo(px, ridgeY);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // 2. Sunlit sculpted golden-cream foreground sand dune
    const sandGrad = ctx.createLinearGradient(0, floorY - 9, 0, h);
    if (this.theme === 'night') {
      sandGrad.addColorStop(0, '#36556e');
      sandGrad.addColorStop(0.48, '#253c52');
      sandGrad.addColorStop(1, '#142232');
    } else if (this.theme === 'sunset') {
      sandGrad.addColorStop(0, '#edb992');
      sandGrad.addColorStop(0.45, '#cb8a69');
      sandGrad.addColorStop(1, '#825243');
    } else {
      sandGrad.addColorStop(0, '#f5e8c4');
      sandGrad.addColorStop(0.42, '#e4cf9d');
      sandGrad.addColorStop(0.80, '#c5ac7b');
      sandGrad.addColorStop(1, '#a68b5c');
    }
    this.traceForegroundSandPath(ctx, w, h);
    ctx.fillStyle = sandGrad;
    ctx.fill();

    // 3. Animated dancing golden-aqua caustic light mesh projected directly onto the sunlit sand!
    ctx.save();
    this.traceForegroundSandPath(ctx, w, h);
    ctx.clip();

    const causticLightA =
      this.theme === 'day'
        ? 'rgba(255, 253, 218, 0.34)'
        : this.theme === 'sunset'
          ? 'rgba(255, 220, 158, 0.28)'
          : 'rgba(120, 224, 255, 0.20)';
    const causticLightB =
      this.theme === 'day'
        ? 'rgba(155, 248, 255, 0.22)'
        : this.theme === 'sunset'
          ? 'rgba(255, 174, 132, 0.18)'
          : 'rgba(56, 189, 248, 0.14)';

    // Soft dancing oval caustic pools gliding gently across the upper sunlit dune slope
    const poolCount = Math.max(7, Math.round(w / 54));
    for (let i = 0; i < poolCount; i += 1) {
      const baseFrac = (i + 0.5) / poolCount;
      const drift = Math.sin(this.causticPhase + i * 1.45) * 14;
      const px = baseFrac * w + drift;
      const py = this.getSandSurfaceY(px, w, h) + 5 + (i % 3) * 4.5 + Math.cos(this.causticPhase * 2 + i) * 1.6;
      const rx = (22 + (i % 4) * 7) * (0.86 + 0.18 * Math.sin(this.causticPhase * 2 + i * 1.9));
      const ry = 4.2 + (i % 3) * 1.4;
      const pulse = 0.65 + 0.35 * Math.sin(this.causticPhase * 2 + i * 2.2);

      ctx.save();
      ctx.globalAlpha = pulse;
      const pg = ctx.createRadialGradient(px, py, 1, px, py, rx);
      pg.addColorStop(0, i % 2 === 0 ? causticLightA : causticLightB);
      pg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = pg;
      ctx.translate(px, py);
      ctx.scale(1, ry / rx);
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    // Interlaced shimmering sand caustic mesh ribbons
    ctx.lineCap = 'round';
    for (let row = 0; row < 2; row += 1) {
      ctx.strokeStyle = row === 0 ? causticLightA : causticLightB;
      ctx.lineWidth = row === 0 ? 1.8 : 1.3;
      ctx.beginPath();
      for (let x = 0; x <= w; x += 14) {
        const sy = this.getSandSurfaceY(x, w, h);
        const wy =
          sy +
          4.5 +
          row * 6.5 +
          Math.sin(this.causticPhase * 2 + x * 0.048 + row * 2.3) * 2.4 +
          Math.cos(this.causticPhase - x * 0.032) * 1.4;
        if (x === 0) ctx.moveTo(x, wy);
        else ctx.lineTo(x, wy);
      }
      ctx.stroke();
    }

    // Subtle sunlit fine sand-grain shimmer speckles
    ctx.fillStyle =
      this.theme === 'night'
        ? 'rgba(186, 230, 253, 0.12)'
        : this.theme === 'sunset'
          ? 'rgba(255, 236, 200, 0.18)'
          : 'rgba(255, 252, 232, 0.28)';
    for (let i = 0; i < 36; i += 1) {
      const gx = ((i * 0.61803398875 + 0.04) % 1) * w;
      const gy = this.getSandSurfaceY(gx, w, h) + 3 + ((i * 7.3) % Math.max(10, h - floorY - 6));
      ctx.beginPath();
      ctx.arc(gx, gy, 0.8 + (i % 3) * 0.35, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // Sunlit warm crest rim along the top curve of the foreground sand dune
    ctx.strokeStyle =
      this.theme === 'night'
        ? 'rgba(125, 211, 252, 0.24)'
        : this.theme === 'sunset'
          ? 'rgba(255, 224, 186, 0.44)'
          : 'rgba(255, 252, 232, 0.62)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, this.getSandSurfaceY(0, w, h));
    for (let x = step; x <= w + step; x += step) {
      const px = Math.min(w, x);
      ctx.lineTo(px, this.getSandSurfaceY(px, w, h));
    }
    ctx.stroke();

    // 4. Multi-shaded smooth river stones with seabed contact shadows & directional top highlight
    const scaleS = Math.max(0.76, Math.min(1.3, w / 420));
    for (const pb of this.pebbles) {
      const px = w * pb.xRatio;
      const py = this.getSandSurfaceY(px, w, h) + pb.yOffsetPx * scaleS;
      const rx = pb.rx * scaleS;
      const ry = pb.ry * scaleS;

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(pb.rot);

      // Grounded seabed contact shadow beneath stone
      ctx.fillStyle = this.theme === 'night' ? 'rgba(3, 10, 20, 0.45)' : 'rgba(24, 34, 42, 0.30)';
      ctx.beginPath();
      ctx.ellipse(rx * 0.10, ry * 0.44, rx * 1.12, ry * 0.72, 0, 0, TAU);
      ctx.fill();

      // 3D directional shaded river pebble
      const stoneGrad = ctx.createRadialGradient(-rx * 0.32, -ry * 0.40, rx * 0.08, 0, 0, rx * 1.18);
      if (this.theme === 'night') {
        stoneGrad.addColorStop(0, '#5a7892');
        stoneGrad.addColorStop(0.55, '#334b62');
        stoneGrad.addColorStop(1, '#1a2a3c');
      } else if (this.theme === 'sunset') {
        stoneGrad.addColorStop(0, pb.hiColor);
        stoneGrad.addColorStop(0.58, pb.baseColor);
        stoneGrad.addColorStop(1, '#58413a');
      } else {
        stoneGrad.addColorStop(0, pb.hiColor);
        stoneGrad.addColorStop(0.55, pb.baseColor);
        stoneGrad.addColorStop(1, pb.shadowColor);
      }
      ctx.fillStyle = stoneGrad;
      ctx.globalAlpha = this.theme === 'night' ? 0.86 : 0.96;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
      ctx.fill();

      // Crisp upper-left sunlight sheen crescent
      ctx.fillStyle = this.theme === 'night' ? 'rgba(186, 230, 253, 0.24)' : 'rgba(255, 253, 240, 0.46)';
      ctx.beginPath();
      ctx.ellipse(-rx * 0.28, -ry * 0.34, rx * 0.38, ry * 0.24, -0.18, 0, TAU);
      ctx.fill();

      ctx.restore();
    }

    // 5. Delicate painted pastel coral cushions tucked near far-left rock base & right sunken crown
    for (const coral of this.corals) {
      const cx = w * coral.xRatio;
      const cy = this.getSandSurfaceY(cx, w, h) + coral.yOffsetPx * scaleS;
      this.drawCoralCushion(
        ctx,
        cx,
        cy,
        coral.scale * scaleS * 11,
        coral.baseColor,
        coral.midColor,
        coral.tipColor,
        coral.seed,
      );
    }

    // 6. Tiny scalloped seashells tucked naturally in the golden sand
    for (const sh of this.shells) {
      const sx = w * sh.xRatio;
      const sy = this.getSandSurfaceY(sx, w, h) + sh.yOffsetPx * scaleS;
      this.drawSeashell(ctx, sx, sy, sh.size * scaleS, sh.rot, sh.color, sh.hiColor);
    }

    ctx.restore();
  }

  private drawCoralCushion(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    baseColor: string,
    midColor: string,
    tipColor: string,
    seed: number,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    if (this.theme === 'night') {
      ctx.globalAlpha = 0.78;
    }

    // Soft seabed contact shadow
    ctx.fillStyle = 'rgba(10, 24, 38, 0.30)';
    ctx.beginPath();
    ctx.ellipse(0, size * 0.12, size * 0.96, size * 0.30, 0, 0, TAU);
    ctx.fill();

    // 5 fanning branching pastel coral polyps with luminous rounded buds
    const angles = [-0.72, -0.34, 0.02, 0.38, 0.74];
    for (let i = 0; i < angles.length; i += 1) {
      const ang = angles[i] + Math.sin(seed + i * 1.7) * 0.08;
      const len = size * (0.78 + (i === 2 ? 0.36 : (i % 2) * 0.22));
      const tipX = Math.sin(ang) * len;
      const tipY = -Math.cos(ang) * len;
      const ctrlX = tipX * 0.45 + (i % 2 === 0 ? -1.5 : 1.5);
      const ctrlY = tipY * 0.56;

      const cg = ctx.createLinearGradient(0, 0, tipX, tipY);
      cg.addColorStop(0, baseColor);
      cg.addColorStop(0.62, midColor);
      cg.addColorStop(1, tipColor);

      ctx.strokeStyle = cg;
      ctx.lineWidth = Math.max(1.8, size * (i === 2 ? 0.24 : 0.20));
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tipX * 0.14, 0);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.stroke();

      // Tiny pale rounded coral polyp tip bud
      ctx.fillStyle = tipColor;
      ctx.beginPath();
      ctx.arc(tipX, tipY, Math.max(1.2, size * 0.14), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSeashell(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    rot: number,
    color: string,
    hiColor: string,
  ): void {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.globalAlpha = this.theme === 'night' ? 0.62 : 0.92;

    // Tiny shadow
    ctx.fillStyle = 'rgba(20, 30, 42, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0.6, 1.4, size * 0.88, size * 0.46, 0, 0, TAU);
    ctx.fill();

    // Scalloped fan silhouette
    const sg = ctx.createRadialGradient(-size * 0.2, -size * 0.3, 0.5, 0, 0, size);
    sg.addColorStop(0, hiColor);
    sg.addColorStop(1, color);
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.moveTo(0, size * 0.45);
    ctx.bezierCurveTo(-size * 0.95, size * 0.15, -size * 0.85, -size * 0.65, 0, -size * 0.72);
    ctx.bezierCurveTo(size * 0.85, -size * 0.65, size * 0.95, size * 0.15, 0, size * 0.45);
    ctx.closePath();
    ctx.fill();

    // Radiating shell ribs
    ctx.strokeStyle = 'rgba(130, 92, 74, 0.34)';
    ctx.lineWidth = 0.65;
    for (const f of [-0.45, 0, 0.45]) {
      ctx.beginPath();
      ctx.moveTo(0, size * 0.38);
      ctx.lineTo(size * f, -size * 0.58);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawSwimmerContactShadow(
    ctx: CanvasRenderingContext2D,
    sw: Swimmer,
    w: number,
    h: number,
    isWalker: boolean,
  ): void {
    const rw = this.getSwimmerRenderWidth(sw);
    const drawable = this.getSwimmerDrawable(sw);
    const aspect = drawable ? drawable.height / drawable.width : 0.6;
    const rh = rw * aspect;

    ctx.save();
    if (isWalker) {
      const lift = Math.max(0, -sw.hopOffset);
      const liftScale = Math.max(0.55, 1 - lift / 56);
      const sandY = Math.max(sw.y + rh * 0.31, this.getSandSurfaceY(sw.x, w, h) + 2);
      const rx = rw * 0.39 * liftScale;
      const ry = Math.max(3.5, rh * 0.12 * liftScale);
      const alpha = (this.theme === 'night' ? 0.38 : 0.34) * liftScale;

      const sg = ctx.createRadialGradient(sw.x, sandY, rx * 0.12, sw.x, sandY, rx);
      sg.addColorStop(0, `rgba(8, 22, 36, ${alpha.toFixed(3)})`);
      sg.addColorStop(0.65, `rgba(8, 22, 36, ${(alpha * 0.55).toFixed(3)})`);
      sg.addColorStop(1, 'rgba(8, 22, 36, 0)');
      ctx.fillStyle = sg;
      ctx.translate(sw.x, sandY);
      ctx.scale(1, ry / Math.max(1, rx));
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, TAU);
      ctx.fill();
    } else {
      // Gentle faint seabed shadow beneath low-swimming fish (like lobster or cruising floor dwellers)
      const sandY = this.getSandSurfaceY(sw.x, w, h) + 5;
      const distToSand = Math.max(0, sandY - sw.y);
      const proximity = Math.max(0, Math.min(1, 1 - distToSand / Math.max(40, h * 0.34)));
      if (proximity <= 0.04) {
        ctx.restore();
        return;
      }
      const rx = rw * (0.34 + (1 - proximity) * 0.14);
      const ry = Math.max(3.2, rw * 0.085);
      const alpha = proximity * proximity * (this.theme === 'night' ? 0.16 : 0.22);

      const sg = ctx.createRadialGradient(sw.x, sandY, 1, sw.x, sandY, rx);
      sg.addColorStop(0, `rgba(8, 24, 42, ${alpha.toFixed(3)})`);
      sg.addColorStop(1, 'rgba(8, 24, 42, 0)');
      ctx.fillStyle = sg;
      ctx.translate(sw.x, sandY);
      ctx.scale(1, ry / Math.max(1, rx));
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  private getAtlantisRuinMetrics(w: number, h: number) {
    const cx = w * 0.19;
    const baseY = h * 0.874;
    // Grand miniature sunken Atlantis palace with twin flanking watchtowers & wide open swimming archway,
    // cleanly clamped against both the left glass wall and the water surface (h * 0.12).
    const desiredS = Math.min(w / 260, h / 165);
    const maxSByHeight = (h * 0.72) / 106;
    const maxSByLeft = Math.max(0.45, (cx - 6) / 48.5);
    const s = Math.max(0.55, Math.min(desiredS, maxSByHeight, maxSByLeft));
    const colOffX = 26.5 * s;
    const colW = 7.0 * s;
    const archInnerR = colOffX - colW * 0.38;
    const plinthTopY = baseY - 5.2 * s;
    const archSpringY = baseY - 42 * s;
    const archRise = 15 * s;
    const archCrownY = archSpringY - 1.2 * s - archRise;
    const lintelTopY = baseY - 68.5 * s;
    const domePeakY = baseY - 89.5 * s;
    const spireTopY = baseY - 103.5 * s;
    const plinthHalfW = colOffX + colW * 1.18;
    const terraceHalfW = colOffX + colW * 1.72;
    return {
      s,
      cx,
      baseY,
      colOffX,
      colW,
      archInnerR,
      plinthTopY,
      archSpringY,
      archRise,
      archCrownY,
      lintelTopY,
      domePeakY,
      spireTopY,
      plinthHalfW,
      terraceHalfW,
    };
  }

  private getAtlantisPalette() {
    if (this.theme === 'night') {
      return {
        stoneLight: '#85a2bc',
        stoneMid: '#587490',
        stoneDark: '#334a62',
        stoneBounce: '#3d99b8',
        mortar: 'rgba(15, 29, 46, 0.34)',
        flute: 'rgba(12, 26, 44, 0.40)',
        highlight: 'rgba(203, 232, 255, 0.32)',
        vaultTop: '#082138',
        vaultBot: '#030d19',
        friezeBg: '#0c3042',
        goldLight: '#f9dc84',
        goldMid: '#cc9a3a',
        goldDark: '#875f18',
        domeTop: 'rgba(165, 243, 252, 0.84)',
        domeMid: 'rgba(34, 197, 238, 0.82)',
        domeBot: 'rgba(10, 74, 112, 0.88)',
        sideDomeTop: 'rgba(167, 243, 208, 0.82)',
        sideDomeMid: 'rgba(45, 212, 191, 0.80)',
        sideDomeBot: 'rgba(15, 110, 118, 0.88)',
        moss: '#145e56',
        mossHi: '#2eb295',
        orbBoost: 1.0,
      };
    }
    if (this.theme === 'sunset') {
      return {
        stoneLight: '#ebd0b6',
        stoneMid: '#c19c85',
        stoneDark: '#806359',
        stoneBounce: '#4aa8ba',
        mortar: 'rgba(62, 44, 38, 0.28)',
        flute: 'rgba(66, 46, 42, 0.30)',
        highlight: 'rgba(255, 240, 214, 0.42)',
        vaultTop: '#162f46',
        vaultBot: '#091626',
        friezeBg: '#19404f',
        goldLight: '#fde391',
        goldMid: '#da9c3a',
        goldDark: '#96611c',
        domeTop: 'rgba(186, 248, 255, 0.84)',
        domeMid: 'rgba(38, 198, 222, 0.84)',
        domeBot: 'rgba(14, 102, 132, 0.88)',
        sideDomeTop: 'rgba(192, 252, 230, 0.84)',
        sideDomeMid: 'rgba(72, 216, 196, 0.82)',
        sideDomeBot: 'rgba(17, 118, 122, 0.88)',
        moss: '#1b6c5c',
        mossHi: '#44be94',
        orbBoost: 0.78,
      };
    }
    return {
      stoneLight: '#f3ebd8',
      stoneMid: '#d8ceb6',
      stoneDark: '#958e7a',
      stoneBounce: '#52c2d6',
      mortar: 'rgba(68, 76, 68, 0.26)',
      flute: 'rgba(64, 68, 58, 0.26)',
      highlight: 'rgba(255, 253, 244, 0.54)',
      vaultTop: '#0d344c',
      vaultBot: '#061c2d',
      friezeBg: '#134a59',
      goldLight: '#fce696',
      goldMid: '#d9a43e',
      goldDark: '#94671b',
      domeTop: 'rgba(208, 254, 255, 0.88)',
      domeMid: 'rgba(38, 216, 240, 0.86)',
      domeBot: 'rgba(12, 116, 146, 0.90)',
      sideDomeTop: 'rgba(209, 250, 229, 0.88)',
      sideDomeMid: 'rgba(94, 234, 212, 0.84)',
      sideDomeBot: 'rgba(13, 136, 136, 0.90)',
      moss: '#177564',
      mossHi: '#48cc9c',
      orbBoost: 0.68,
    };
  }

  /**
   * Paints weathered ashlar limestone block seams, warm top bevels, seafoam mossy base wash
   * and delicate hairline cracks inside the currently clipped stone shape.
   */
  private drawAshlarDetail(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    width: number,
    height: number,
    s: number,
    p: ReturnType<IllustratedAquariumEngine['getAtlantisPalette']>,
    rows: number,
    cols: number,
  ): void {
    const rowH = height / Math.max(1, rows);
    const colW = width / Math.max(1, cols);
    ctx.strokeStyle = p.mortar;
    ctx.lineWidth = Math.max(0.55, 0.7 * s);

    for (let r = 1; r < rows; r += 1) {
      const ry = y + r * rowH;
      ctx.beginPath();
      ctx.moveTo(x, ry);
      ctx.lineTo(x + width, ry);
      ctx.stroke();

      // Subtle warm sunlit stone bevel along upper edge of course
      ctx.strokeStyle = p.highlight;
      ctx.lineWidth = Math.max(0.45, 0.55 * s);
      ctx.beginPath();
      ctx.moveTo(x, ry + 0.7 * s);
      ctx.lineTo(x + width, ry + 0.7 * s);
      ctx.stroke();
      ctx.strokeStyle = p.mortar;
      ctx.lineWidth = Math.max(0.55, 0.7 * s);
    }

    for (let r = 0; r < rows; r += 1) {
      const ry = y + r * rowH;
      const offset = (r % 2) * (colW * 0.5);
      for (let c = 0; c <= cols; c += 1) {
        const jx = x + c * colW + offset;
        if (jx <= x + 1 || jx >= x + width - 1) continue;
        ctx.beginPath();
        ctx.moveTo(jx, ry);
        ctx.lineTo(jx, ry + rowH);
        ctx.stroke();
      }
    }

    // Subtle seafoam mossy weathering wash along the lower quarter of the masonry
    const mossWash = ctx.createLinearGradient(0, y + height * 0.62, 0, y + height);
    mossWash.addColorStop(0, 'rgba(26, 138, 122, 0)');
    mossWash.addColorStop(1, 'rgba(26, 138, 122, 0.24)');
    ctx.fillStyle = mossWash;
    ctx.fillRect(x, y + height * 0.62, width, height * 0.38);

    // Delicate weathered hairline stone crack
    ctx.strokeStyle = p.mortar;
    ctx.lineWidth = Math.max(0.5, 0.6 * s);
    ctx.beginPath();
    ctx.moveTo(x + width * 0.24, y + height * 0.16);
    ctx.lineTo(x + width * 0.27, y + height * 0.42);
    ctx.lineTo(x + width * 0.22, y + height * 0.66);
    ctx.stroke();
  }

  /**
   * Paints one flanking pastel-aqua Atlantean watchtower dome rising behind the temple shoulder
   * (tapered stone turret, lancet window, open lantern belfry with glowing cyan crystal, ribbed dome & gold needle spire).
   */
  private drawAtlantisWatchtower(
    ctx: CanvasRenderingContext2D,
    tx: number,
    baseY: number,
    shaftH: number,
    radius: number,
    domeH: number,
    s: number,
    p: ReturnType<IllustratedAquariumEngine['getAtlantisPalette']>,
    beaconPulse: number,
  ): void {
    ctx.save();

    // Subtle tower footing buried into sand
    const footW = radius * 2.45;
    this.fillRoundedRect(ctx, tx - footW * 0.5, baseY - 3.2 * s, footW, 4.4 * s, 1.2 * s, p.stoneDark);

    // Cylindrical shaded limestone turret shaft
    const shaftTopY = baseY - 2.6 * s - shaftH;
    const shaftGrad = ctx.createLinearGradient(tx - radius, 0, tx + radius, 0);
    shaftGrad.addColorStop(0, p.stoneLight);
    shaftGrad.addColorStop(0.54, p.stoneMid);
    shaftGrad.addColorStop(1, p.stoneDark);
    ctx.fillStyle = shaftGrad;
    ctx.beginPath();
    ctx.moveTo(tx - radius * 1.04, baseY - 2.4 * s);
    ctx.lineTo(tx - radius * 0.90, shaftTopY);
    ctx.lineTo(tx + radius * 0.90, shaftTopY);
    ctx.lineTo(tx + radius * 1.04, baseY - 2.4 * s);
    ctx.closePath();
    ctx.fill();

    // Clipped ashlar masonry lines on the watchtower shaft
    ctx.save();
    ctx.clip();
    this.drawAshlarDetail(ctx, tx - radius * 1.05, shaftTopY, radius * 2.1, shaftH, s, p, 5, 2);
    ctx.restore();

    // Mid-height antique gold belt collar
    const midCollarY = shaftTopY + shaftH * 0.42;
    ctx.fillStyle = p.goldMid;
    ctx.fillRect(tx - radius * 1.02, midCollarY, radius * 2.04, 1.5 * s);
    ctx.fillStyle = p.goldLight;
    ctx.fillRect(tx - radius * 1.02, midCollarY, radius * 2.04, 0.55 * s);

    // Slender arched dark-teal lancet window slit with golden arched trim
    const winW = radius * 0.56;
    const winH = shaftH * 0.26;
    const winY = shaftTopY + shaftH * 0.14;
    ctx.fillStyle = p.vaultBot;
    ctx.beginPath();
    ctx.moveTo(tx - winW * 0.5, winY + winH);
    ctx.lineTo(tx - winW * 0.5, winY + winW * 0.5);
    ctx.arc(tx, winY + winW * 0.5, winW * 0.5, Math.PI, 0, false);
    ctx.lineTo(tx + winW * 0.5, winY + winH);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = p.goldLight;
    ctx.lineWidth = Math.max(0.65, 0.8 * s);
    ctx.beginPath();
    ctx.arc(tx, winY + winW * 0.5, winW * 0.58, Math.PI, 0, false);
    ctx.stroke();

    // Upper turret cornice collar
    this.fillRoundedRect(ctx, tx - radius * 1.16, shaftTopY - 2.0 * s, radius * 2.32, 2.5 * s, 0.8 * s, p.stoneLight);

    // Open lantern belfry housing a glowing cyan crystal beacon
    const belfryH = 9.5 * s;
    const belfryTopY = shaftTopY - 2.0 * s - belfryH;
    // Recessed dark-teal backdrop inside belfry
    ctx.fillStyle = p.vaultTop;
    ctx.fillRect(tx - radius * 0.72, belfryTopY, radius * 1.44, belfryH);

    // Soft glowing cyan beacon halo & crystal diamond
    const bCy = belfryTopY + belfryH * 0.52;
    const bGlowR = radius * 1.85 * (0.9 + 0.14 * beaconPulse);
    const bg = ctx.createRadialGradient(tx, bCy, 0.6 * s, tx, bCy, bGlowR);
    bg.addColorStop(0, `rgba(207, 250, 254, ${Math.min(0.95, 0.78 * p.orbBoost * beaconPulse)})`);
    bg.addColorStop(0.45, `rgba(34, 211, 238, ${0.40 * p.orbBoost * beaconPulse})`);
    bg.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(tx, bCy, bGlowR, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#a5f3fc';
    ctx.beginPath();
    ctx.moveTo(tx, bCy - 2.8 * s);
    ctx.lineTo(tx + 1.9 * s, bCy);
    ctx.lineTo(tx, bCy + 2.8 * s);
    ctx.lineTo(tx - 1.9 * s, bCy);
    ctx.closePath();
    ctx.fill();

    // Slender flanking belfry columns
    ctx.fillStyle = p.stoneLight;
    ctx.fillRect(tx - radius * 0.84, belfryTopY, 1.8 * s, belfryH);
    ctx.fillStyle = p.stoneMid;
    ctx.fillRect(tx + radius * 0.84 - 1.8 * s, belfryTopY, 1.8 * s, belfryH);

    // Lantern roof cap + scalloped gold collar
    const domeBaseY = belfryTopY - 1.6 * s;
    this.fillRoundedRect(ctx, tx - radius * 1.12, domeBaseY, radius * 2.24, 2.0 * s, 0.7 * s, p.stoneLight);

    // Ribbed pastel-mint / aqua crystal dome
    const domeR = radius * 1.02;
    const domePeakY = domeBaseY - domeH;
    const dg = ctx.createRadialGradient(
      tx - domeR * 0.34,
      domePeakY + domeH * 0.34,
      1.0 * s,
      tx,
      domeBaseY,
      domeR * 1.45,
    );
    dg.addColorStop(0, p.sideDomeTop);
    dg.addColorStop(0.52, p.sideDomeMid);
    dg.addColorStop(1, p.sideDomeBot);
    ctx.fillStyle = dg;
    ctx.beginPath();
    ctx.moveTo(tx - domeR, domeBaseY);
    ctx.bezierCurveTo(
      tx - domeR * 1.12,
      domeBaseY - domeH * 0.56,
      tx - domeR * 0.44,
      domePeakY + domeH * 0.14,
      tx,
      domePeakY,
    );
    ctx.bezierCurveTo(
      tx + domeR * 0.44,
      domePeakY + domeH * 0.14,
      tx + domeR * 1.12,
      domeBaseY - domeH * 0.56,
      tx + domeR,
      domeBaseY,
    );
    ctx.closePath();
    ctx.fill();

    // Glossy white glass specular crescent on pastel watchtower dome
    ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
    ctx.beginPath();
    ctx.ellipse(tx - domeR * 0.36, domeBaseY - domeH * 0.48, domeR * 0.18, domeH * 0.28, 0.34, 0, TAU);
    ctx.fill();

    // Delicate golden meridian ribs & collar
    ctx.strokeStyle = p.goldLight;
    ctx.lineWidth = Math.max(0.65, 0.8 * s);
    ctx.globalAlpha = 0.85;
    for (const frac of [-0.46, 0, 0.46]) {
      ctx.beginPath();
      ctx.moveTo(tx + domeR * frac, domeBaseY);
      ctx.quadraticCurveTo(tx + domeR * frac * 0.72, (domeBaseY + domePeakY) * 0.52, tx, domePeakY);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = p.goldMid;
    ctx.fillRect(tx - domeR - 0.5 * s, domeBaseY - 1.3 * s, (domeR + 0.5 * s) * 2, 1.5 * s);

    // Delicate golden needle finial spire crowning the watchtower
    const needleTopY = domePeakY - 8.2 * s;
    ctx.strokeStyle = p.goldLight;
    ctx.lineWidth = Math.max(0.85, 1.1 * s);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tx, domePeakY + 0.4 * s);
    ctx.lineTo(tx, needleTopY);
    ctx.stroke();
    ctx.fillStyle = p.goldLight;
    ctx.beginPath();
    ctx.arc(tx, domePeakY - 2.4 * s, 1.35 * s, 0, TAU);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Grand illustrated 2D sunken Atlantis miniature palace (BACK layer — drawn behind swimmers):
   * flanking twin pastel-aqua watchtower domes, weathered ashlar limestone terrace steps,
   * volumetric deep-teal sanctuary cavern with glowing aqua light rays, dual golden gyroscope crystal orb,
   * glossy specular turquoise crystal dome & refined golden Poseidon trident spire.
   */
  private drawAtlantisRuinBack(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const m = this.getAtlantisRuinMetrics(w, h);
    const p = this.getAtlantisPalette();
    const {
      s,
      cx,
      baseY,
      colOffX,
      colW,
      plinthTopY,
      archSpringY,
      archRise,
      lintelTopY,
      domePeakY,
      spireTopY,
      plinthHalfW,
      terraceHalfW,
    } = m;

    // Strictly integer harmonics on TAU*100-wrapped crownSparklePhase (zero wrap snap!)
    const orbBob = Math.sin(this.crownSparklePhase) * 2.1 * s;
    const orbPulse = 0.68 + 0.32 * Math.sin(this.crownSparklePhase * 2);
    const shimmer = 0.65 + 0.35 * Math.cos(this.crownSparklePhase * 3);

    ctx.save();

    // Soft seabed contact shadows grounding the palace, watchtowers & far-left ruin
    const shadowGrad = ctx.createRadialGradient(cx, baseY + 3 * s, terraceHalfW * 0.2, cx, baseY + 3 * s, terraceHalfW + 16 * s);
    shadowGrad.addColorStop(0, 'rgba(4, 16, 28, 0.42)');
    shadowGrad.addColorStop(0.7, 'rgba(4, 16, 28, 0.24)');
    shadowGrad.addColorStop(1, 'rgba(4, 16, 28, 0)');
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.ellipse(cx - 2 * s, baseY + 3.2 * s, terraceHalfW + 15 * s, 7.6 * s, 0, 0, TAU);
    ctx.fill();

    // 1. Flanking Twin Pastel-Aqua Watchtower Domes rising gracefully behind the temple shoulders
    const leftTowerX = cx - (colOffX + 8.0 * s);
    const rightTowerX = cx + (colOffX + 7.4 * s);
    this.drawAtlantisWatchtower(ctx, leftTowerX, baseY - 0.5 * s, 43 * s, 7.2 * s, 14.5 * s, s, p, orbPulse);
    this.drawAtlantisWatchtower(ctx, rightTowerX, baseY - 0.5 * s, 36 * s, 6.6 * s, 12.8 * s, s, p, shimmer);

    // 2. Far-left romantic snapped fluted ruin column & half-buried fallen stone drum
    const stubX = cx - (colOffX + 17.5 * s);
    const stubW = 5.2 * s;
    const stubH = 22 * s;
    const stubGrad = ctx.createLinearGradient(stubX - stubW * 0.5, 0, stubX + stubW * 0.5, 0);
    stubGrad.addColorStop(0, p.stoneLight);
    stubGrad.addColorStop(0.6, p.stoneMid);
    stubGrad.addColorStop(1, p.stoneDark);
    ctx.fillStyle = stubGrad;
    ctx.beginPath();
    ctx.moveTo(stubX - stubW * 0.54, baseY + 0.8 * s);
    ctx.lineTo(stubX - stubW * 0.45, baseY - stubH);
    ctx.lineTo(stubX + stubW * 0.46, baseY - stubH + 4.2 * s);
    ctx.lineTo(stubX + stubW * 0.54, baseY + 0.8 * s);
    ctx.closePath();
    ctx.fill();
    // Delicate vertical flute lines on broken stub
    ctx.strokeStyle = p.flute;
    ctx.lineWidth = Math.max(0.55, 0.65 * s);
    for (const f of [-0.18, 0.16]) {
      ctx.beginPath();
      ctx.moveTo(stubX + stubW * f, baseY - stubH + 3.2 * s);
      ctx.lineTo(stubX + stubW * f, baseY);
      ctx.stroke();
    }
    // Tiny half-buried tumbled fluted column drum resting beside the ruin stub
    ctx.save();
    ctx.translate(stubX + 4.8 * s, baseY + 1.0 * s);
    ctx.rotate(0.14);
    this.fillRoundedRect(ctx, -3.6 * s, -2.0 * s, 7.2 * s, 3.8 * s, 1.3 * s, p.stoneMid);
    ctx.fillStyle = p.highlight;
    ctx.fillRect(-3.0 * s, -1.8 * s, 6.0 * s, 0.7 * s);
    ctx.restore();

    // 3. Tiered weathered ashlar limestone steps & foundation terrace descending cleanly into sand
    const step3W = (terraceHalfW + 4.5 * s) * 2;
    this.fillRoundedRect(ctx, cx - step3W * 0.5, baseY - 0.6 * s, step3W, 3.8 * s, 1.5 * s, p.stoneDark);
    this.fillRoundedRect(ctx, cx - terraceHalfW, baseY - 3.0 * s, terraceHalfW * 2, 4.4 * s, 1.5 * s, p.stoneMid);
    ctx.fillStyle = p.highlight;
    ctx.fillRect(cx - terraceHalfW + 2 * s, baseY - 2.9 * s, terraceHalfW * 2 - 4 * s, 0.85 * s);
    this.fillRoundedRect(ctx, cx - plinthHalfW, plinthTopY, plinthHalfW * 2, 4.6 * s, 1.4 * s, p.stoneLight);
    // Subtle ashlar stone block vertical seams across the stepped terrace
    ctx.strokeStyle = p.mortar;
    ctx.lineWidth = Math.max(0.55, 0.7 * s);
    for (let i = -3; i <= 3; i += 1) {
      const sx = cx + i * 9.5 * s;
      ctx.beginPath();
      ctx.moveTo(sx, plinthTopY);
      ctx.lineTo(sx, plinthTopY + 4.4 * s);
      ctx.stroke();
    }

    // 4. Volumetric Deep-Teal Sanctuary Cavern Backdrop
    const vaultR = colOffX - colW * 0.28;
    const orbY = baseY - 31.5 * s + orbBob;
    const traceVault = () => {
      ctx.beginPath();
      ctx.moveTo(cx - vaultR, plinthTopY + 1 * s);
      ctx.lineTo(cx - vaultR, archSpringY);
      ctx.ellipse(cx, archSpringY, vaultR, archRise, 0, Math.PI, 0, false);
      ctx.lineTo(cx + vaultR, plinthTopY + 1 * s);
      ctx.closePath();
    };

    const vaultGrad = ctx.createRadialGradient(cx, orbY, 2 * s, cx, orbY + 4 * s, vaultR * 1.9);
    vaultGrad.addColorStop(0, this.theme === 'night' ? '#0e425f' : '#135069');
    vaultGrad.addColorStop(0.52, p.vaultTop);
    vaultGrad.addColorStop(1, p.vaultBot);
    ctx.fillStyle = vaultGrad;
    traceVault();
    ctx.fill();

    // Clipped interior sanctuary architectural niche ribs + diagonal aqua volumetric light beams!
    ctx.save();
    traceVault();
    ctx.clip();

    // Carved inner recessed stone arch ribs & golden sanctuary trim arc
    ctx.strokeStyle = 'rgba(103, 232, 249, 0.16)';
    ctx.lineWidth = Math.max(0.8, 1.0 * s);
    ctx.beginPath();
    ctx.ellipse(cx, archSpringY + 2 * s, vaultR * 0.76, archRise * 0.78, 0, Math.PI, 0, false);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(250, 214, 120, 0.22)';
    ctx.lineWidth = Math.max(0.65, 0.8 * s);
    ctx.beginPath();
    ctx.ellipse(cx, archSpringY + 4.5 * s, vaultR * 0.56, archRise * 0.56, 0, Math.PI, 0, false);
    ctx.stroke();

    // Soft diagonal volumetric aqua light beams radiating outward from the crystal orb
    for (let b = -1; b <= 1; b += 1) {
      const ang = b * 0.44 + Math.sin(this.crownSparklePhase) * 0.08;
      const beamLen = vaultR * 1.8;
      const ex = cx + Math.sin(ang) * beamLen;
      const ey = orbY + Math.cos(ang) * beamLen;
      const beamG = ctx.createLinearGradient(cx, orbY, ex, ey);
      beamG.addColorStop(0, `rgba(165, 243, 252, ${(0.28 * p.orbBoost * orbPulse).toFixed(3)})`);
      beamG.addColorStop(0.6, `rgba(34, 211, 238, ${(0.10 * p.orbBoost * orbPulse).toFixed(3)})`);
      beamG.addColorStop(1, 'rgba(34, 211, 238, 0)');
      ctx.fillStyle = beamG;
      ctx.beginPath();
      ctx.moveTo(cx, orbY);
      ctx.lineTo(ex - Math.cos(ang) * 9 * s, ey + Math.sin(ang) * 9 * s);
      ctx.lineTo(ex + Math.cos(ang) * 9 * s, ey - Math.sin(ang) * 9 * s);
      ctx.closePath();
      ctx.fill();
    }

    // Glowing Atlantean floor medallion reflection on the sanctuary stone plinth
    const floorGlow = ctx.createRadialGradient(cx, plinthTopY, 1 * s, cx, plinthTopY, vaultR * 0.92);
    floorGlow.addColorStop(0, `rgba(103, 232, 249, ${(0.34 * p.orbBoost * orbPulse).toFixed(3)})`);
    floorGlow.addColorStop(1, 'rgba(103, 232, 249, 0)');
    ctx.fillStyle = floorGlow;
    ctx.fillRect(cx - vaultR, plinthTopY - 8 * s, vaultR * 2, 12 * s);
    ctx.restore();

    // 5. Pulsing Faceted Atlantean Crystal Orb + Dual Counter-Tilted Golden Gyroscope Rings
    const glowR = 26 * s * (0.92 + 0.14 * orbPulse);
    const orbGlow = ctx.createRadialGradient(cx, orbY, 1.5 * s, cx, orbY, glowR);
    orbGlow.addColorStop(0, `rgba(224, 253, 255, ${Math.min(0.96, 0.84 * p.orbBoost * orbPulse)})`);
    orbGlow.addColorStop(0.34, `rgba(34, 211, 238, ${0.48 * p.orbBoost * orbPulse})`);
    orbGlow.addColorStop(0.72, `rgba(14, 165, 233, ${0.14 * p.orbBoost * orbPulse})`);
    orbGlow.addColorStop(1, 'rgba(14, 165, 233, 0)');
    ctx.fillStyle = orbGlow;
    ctx.beginPath();
    ctx.arc(cx, orbY, glowR, 0, TAU);
    ctx.fill();

    const ringTilt1 = 0.34 + 0.22 * Math.sin(this.crownSparklePhase);
    const ringTilt2 = -0.52 + 0.24 * Math.cos(this.crownSparklePhase * 2);

    // Back half of dual counter-tilted golden gyroscope rings (behind crystal)
    for (const [rx, ry, rot, alpha] of [
      [10.2 * s, 3.6 * s, ringTilt2, 0.56],
      [8.2 * s, 3.2 * s, ringTilt1, 0.68],
    ] as const) {
      ctx.save();
      ctx.translate(cx, orbY);
      ctx.rotate(rot);
      ctx.strokeStyle = p.goldMid;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(0.75, 0.9 * s);
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, Math.PI, TAU, false);
      ctx.stroke();
      ctx.restore();
    }

    // Faceted glowing cyan crystal diamond core
    const cr = 5.4 * s;
    const crystalGrad = ctx.createLinearGradient(cx - cr, orbY - cr, cx + cr, orbY + cr);
    crystalGrad.addColorStop(0, '#ecfeff');
    crystalGrad.addColorStop(0.45, '#67e8f9');
    crystalGrad.addColorStop(1, '#0891b2');
    ctx.fillStyle = crystalGrad;
    ctx.beginPath();
    ctx.moveTo(cx, orbY - cr * 1.32);
    ctx.lineTo(cx + cr * 0.82, orbY);
    ctx.lineTo(cx, orbY + cr * 1.32);
    ctx.lineTo(cx - cr * 0.82, orbY);
    ctx.closePath();
    ctx.fill();

    // Inner crystal facet highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    ctx.moveTo(cx, orbY - cr * 0.92);
    ctx.lineTo(cx + cr * 0.28, orbY - cr * 0.08);
    ctx.lineTo(cx - cr * 0.14, orbY + cr * 0.42);
    ctx.lineTo(cx - cr * 0.44, orbY - cr * 0.10);
    ctx.closePath();
    ctx.fill();

    // Front half of dual counter-tilted golden gyroscope rings (in front of crystal)
    for (const [rx, ry, rot, alpha] of [
      [10.2 * s, 3.6 * s, ringTilt2, 0.72],
      [8.2 * s, 3.2 * s, ringTilt1, 0.88],
    ] as const) {
      ctx.save();
      ctx.translate(cx, orbY);
      ctx.rotate(rot);
      ctx.strokeStyle = p.goldLight;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(0.85, 1.0 * s);
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI, false);
      ctx.stroke();
      ctx.restore();
    }

    // 6. Glossy Specular Turquoise Crystal Central Dome (Atlantean ogee silhouette)
    const domeR = colOffX * 0.96;
    const domeH = lintelTopY - domePeakY;
    const traceMainDome = () => {
      ctx.beginPath();
      ctx.moveTo(cx - domeR, lintelTopY);
      ctx.bezierCurveTo(
        cx - domeR * 1.12,
        lintelTopY - domeH * 0.56,
        cx - domeR * 0.44,
        domePeakY + domeH * 0.14,
        cx,
        domePeakY,
      );
      ctx.bezierCurveTo(
        cx + domeR * 0.44,
        domePeakY + domeH * 0.14,
        cx + domeR * 1.12,
        lintelTopY - domeH * 0.56,
        cx + domeR,
        lintelTopY,
      );
      ctx.closePath();
    };

    const domeGrad = ctx.createRadialGradient(
      cx - domeR * 0.34,
      domePeakY + domeH * 0.32,
      1.8 * s,
      cx + domeR * 0.08,
      lintelTopY,
      domeR * 1.42,
    );
    domeGrad.addColorStop(0, p.domeTop);
    domeGrad.addColorStop(0.46, p.domeMid);
    domeGrad.addColorStop(1, p.domeBot);
    ctx.fillStyle = domeGrad;
    traceMainDome();
    ctx.fill();

    // Clipped curved white glass specular crescent + soft lower-right aqua bounce sheen
    ctx.save();
    traceMainDome();
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.56)';
    ctx.beginPath();
    ctx.ellipse(cx - domeR * 0.38, lintelTopY - domeH * 0.52, domeR * 0.16, domeH * 0.34, 0.42, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.80)';
    ctx.beginPath();
    ctx.ellipse(cx - domeR * 0.44, lintelTopY - domeH * 0.62, domeR * 0.06, domeH * 0.16, 0.46, 0, TAU);
    ctx.fill();
    // Subtle lower-right cyan rim bounce
    ctx.strokeStyle = 'rgba(165, 243, 252, 0.42)';
    ctx.lineWidth = Math.max(1.2, 1.8 * s);
    ctx.beginPath();
    ctx.arc(cx, lintelTopY - domeH * 0.18, domeR * 0.92, -0.42, 0.15);
    ctx.stroke();
    ctx.restore();

    // 5 raised golden meridian ribs converging at golden lotus apex cap
    ctx.strokeStyle = p.goldLight;
    ctx.lineWidth = Math.max(0.85, 1.1 * s);
    ctx.globalAlpha = 0.86;
    for (const frac of [-0.72, -0.36, 0, 0.36, 0.72]) {
      ctx.beginPath();
      ctx.moveTo(cx + domeR * frac, lintelTopY);
      ctx.quadraticCurveTo(cx + domeR * frac * 0.76, (lintelTopY + domePeakY) * 0.48, cx, domePeakY);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Golden lotus cap at dome apex
    ctx.fillStyle = p.goldLight;
    ctx.beginPath();
    ctx.moveTo(cx - 3.6 * s, domePeakY + 2.0 * s);
    ctx.quadraticCurveTo(cx, domePeakY - 1.2 * s, cx + 3.6 * s, domePeakY + 2.0 * s);
    ctx.closePath();
    ctx.fill();

    // Scalloped antique-gold collar rim with tiny pearl studs
    const collarGrad = ctx.createLinearGradient(0, lintelTopY - 2.6 * s, 0, lintelTopY + 0.4 * s);
    collarGrad.addColorStop(0, p.goldLight);
    collarGrad.addColorStop(0.55, p.goldMid);
    collarGrad.addColorStop(1, p.goldDark);
    ctx.fillStyle = collarGrad;
    ctx.fillRect(cx - domeR - 1.2 * s, lintelTopY - 2.4 * s, (domeR + 1.2 * s) * 2, 2.5 * s);
    ctx.fillStyle = '#fffbeb';
    for (let i = -4; i <= 4; i += 1) {
      ctx.beginPath();
      ctx.arc(cx + i * (domeR * 0.22), lintelTopY - 1.2 * s, 0.72 * s, 0, TAU);
      ctx.fill();
    }

    // 7. Refined Golden Poseidon Trident Spire with subtle radiant glow
    const spireHalo = ctx.createRadialGradient(cx, spireTopY + 3 * s, 0.8 * s, cx, spireTopY + 3 * s, 11 * s);
    spireHalo.addColorStop(0, `rgba(254, 240, 138, ${(0.36 * shimmer).toFixed(3)})`);
    spireHalo.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = spireHalo;
    ctx.beginPath();
    ctx.arc(cx, spireTopY + 3 * s, 11 * s, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = p.goldLight;
    ctx.lineWidth = Math.max(1.1, 1.45 * s);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, domePeakY + 0.5 * s);
    ctx.lineTo(cx, spireTopY);
    ctx.stroke();

    // Ornamental trident shaft ring collar
    ctx.fillStyle = p.goldMid;
    ctx.beginPath();
    ctx.ellipse(cx, domePeakY - 4.2 * s, 2.2 * s, 0.9 * s, 0, 0, TAU);
    ctx.fill();

    // Graceful curved trident fork + side prongs with miniature spearhead tips
    const forkBaseY = domePeakY - 6.6 * s;
    const forkTipY = spireTopY + 2.0 * s;
    const forkW = 6.0 * s;
    ctx.beginPath();
    ctx.moveTo(cx - forkW, forkTipY);
    ctx.quadraticCurveTo(cx - forkW * 0.78, forkBaseY + 1.2 * s, cx, forkBaseY);
    ctx.quadraticCurveTo(cx + forkW * 0.78, forkBaseY + 1.2 * s, cx + forkW, forkTipY);
    ctx.stroke();

    // Sharp diamond spearhead tips on center & both side prongs
    ctx.fillStyle = p.goldLight;
    ctx.beginPath();
    ctx.moveTo(cx, spireTopY - 2.6 * s);
    ctx.lineTo(cx + 1.9 * s, spireTopY + 1.6 * s);
    ctx.lineTo(cx - 1.9 * s, spireTopY + 1.6 * s);
    ctx.closePath();
    ctx.fill();
    for (const side of [-1, 1] as const) {
      const px = cx + side * forkW;
      ctx.beginPath();
      ctx.moveTo(px + side * 0.4 * s, forkTipY - 2.2 * s);
      ctx.lineTo(px + side * 1.4 * s, forkTipY + 1.2 * s);
      ctx.lineTo(px - side * 1.1 * s, forkTipY + 1.2 * s);
      ctx.closePath();
      ctx.fill();
    }

    // 8. Sea-moss cushions nestled at the stepped stone base, watchtower feet & snapped ruin column
    const drawMoss = (mx: number, my: number, rx: number, ry: number) => {
      ctx.fillStyle = p.moss;
      ctx.beginPath();
      ctx.ellipse(mx, my, rx, ry, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = p.mossHi;
      ctx.beginPath();
      ctx.ellipse(mx - rx * 0.2, my - ry * 0.26, rx * 0.62, ry * 0.56, 0, 0, TAU);
      ctx.fill();
    };
    drawMoss(stubX, baseY - stubH + 1.6 * s, 3.8 * s, 2.2 * s);
    drawMoss(leftTowerX - 4 * s, baseY + 0.6 * s, 5.4 * s, 2.8 * s);
    drawMoss(cx - (terraceHalfW - 2 * s), baseY + 0.8 * s, 5.2 * s, 2.7 * s);
    drawMoss(rightTowerX + 3.5 * s, baseY + 0.8 * s, 5.0 * s, 2.6 * s);

    ctx.restore();
  }

  /**
   * Grand illustrated 2D sunken Atlantis miniature palace (FOREGROUND arch layer):
   * sculpted 3D-shaded fluted Doric columns + curved ashlar stone arch lintel with reflected cyan bounce light,
   * drawn OVER passing swimmers & crabs so creatures genuinely swim THROUGH the archway!
   */
  private drawAtlantisRuinFrontArch(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const m = this.getAtlantisRuinMetrics(w, h);
    const p = this.getAtlantisPalette();
    const { s, cx, colOffX, colW, archInnerR, plinthTopY, archSpringY, archRise, archCrownY, lintelTopY } = m;

    ctx.save();

    // Two sculpted 3D-shaded fluted Doric limestone front columns
    for (const side of [-1, 1] as const) {
      const x = cx + side * colOffX;
      const topY = archSpringY - 1.5 * s;
      const botY = plinthTopY + 1.2 * s;

      // 4-stop cylindrical lighting gradient with reflected glowing cyan bounce light on the inner arch-facing side!
      const colGrad = ctx.createLinearGradient(x - colW * 0.52, 0, x + colW * 0.52, 0);
      if (side === -1) {
        colGrad.addColorStop(0, p.stoneLight);
        colGrad.addColorStop(0.45, p.stoneMid);
        colGrad.addColorStop(0.82, p.stoneDark);
        colGrad.addColorStop(1, p.stoneBounce);
      } else {
        colGrad.addColorStop(0, p.stoneBounce);
        colGrad.addColorStop(0.20, p.stoneLight);
        colGrad.addColorStop(0.62, p.stoneMid);
        colGrad.addColorStop(1, p.stoneDark);
      }
      ctx.fillStyle = colGrad;
      ctx.beginPath();
      ctx.moveTo(x - colW * 0.52, botY - 3 * s);
      ctx.lineTo(x - colW * 0.44, topY + 3.5 * s);
      ctx.lineTo(x + colW * 0.44, topY + 3.5 * s);
      ctx.lineTo(x + colW * 0.52, botY - 3 * s);
      ctx.closePath();
      ctx.fill();

      // Subtle weathered horizontal column drum joints + seafoam mossy tint near base
      ctx.save();
      ctx.clip();
      ctx.strokeStyle = p.mortar;
      ctx.lineWidth = Math.max(0.5, 0.6 * s);
      for (const frac of [0.34, 0.68]) {
        const jy = topY + 3.5 * s + (botY - topY - 6.5 * s) * frac;
        ctx.beginPath();
        ctx.moveTo(x - colW * 0.6, jy);
        ctx.lineTo(x + colW * 0.6, jy);
        ctx.stroke();
      }
      const mossFoot = ctx.createLinearGradient(0, botY - 11 * s, 0, botY);
      mossFoot.addColorStop(0, 'rgba(26, 138, 122, 0)');
      mossFoot.addColorStop(1, 'rgba(26, 138, 122, 0.28)');
      ctx.fillStyle = mossFoot;
      ctx.fillRect(x - colW, botY - 11 * s, colW * 2, 11 * s);
      ctx.restore();

      // 3 crisp carved vertical Doric flutes (dark groove + bright adjacent ridge)
      for (const f of [-0.22, 0.04, 0.28]) {
        ctx.strokeStyle = p.flute;
        ctx.lineWidth = Math.max(0.7, 0.85 * s);
        ctx.beginPath();
        ctx.moveTo(x + colW * f, topY + 4.2 * s);
        ctx.lineTo(x + colW * f * 1.08, botY - 3.4 * s);
        ctx.stroke();

        ctx.strokeStyle = p.highlight;
        ctx.lineWidth = Math.max(0.45, 0.5 * s);
        ctx.beginPath();
        ctx.moveTo(x + colW * f - 0.65 * s, topY + 4.2 * s);
        ctx.lineTo(x + colW * f * 1.08 - 0.65 * s, botY - 3.4 * s);
        ctx.stroke();
      }

      // Molded square base plinth & beveled foot
      this.fillRoundedRect(ctx, x - colW * 0.74, botY - 3.3 * s, colW * 1.48, 3.7 * s, 1 * s, p.stoneMid);
      ctx.fillStyle = p.highlight;
      ctx.fillRect(x - colW * 0.66, botY - 3.2 * s, colW * 1.32, 0.9 * s);

      // Antique-gold necking astragal ring
      ctx.fillStyle = p.goldMid;
      ctx.fillRect(x - colW * 0.50, topY + 3.0 * s, colW * 1.0, 1.45 * s);
      ctx.fillStyle = p.goldLight;
      ctx.fillRect(x - colW * 0.50, topY + 3.0 * s, colW * 1.0, 0.55 * s);

      // Flared Doric capital echinus & square abacus slab
      ctx.fillStyle = p.stoneLight;
      ctx.beginPath();
      ctx.moveTo(x - colW * 0.74, topY + 0.6 * s);
      ctx.lineTo(x + colW * 0.74, topY + 0.6 * s);
      ctx.lineTo(x + colW * 0.5, topY + 3.2 * s);
      ctx.lineTo(x - colW * 0.5, topY + 3.2 * s);
      ctx.closePath();
      ctx.fill();
      this.fillRoundedRect(ctx, x - colW * 0.78, topY - 1.5 * s, colW * 1.56, 2.3 * s, 0.8 * s, p.stoneLight);
    }

    // Curved classical ashlar stone arch spandrel & entablature lintel (open transparent arch underside!)
    const outerHalfW = colOffX + colW * 0.84;
    const traceArchLintel = () => {
      ctx.beginPath();
      ctx.moveTo(cx - outerHalfW, lintelTopY);
      ctx.lineTo(cx + outerHalfW, lintelTopY);
      ctx.lineTo(cx + outerHalfW, archSpringY - 1.2 * s);
      ctx.lineTo(cx + archInnerR, archSpringY - 1.2 * s);
      ctx.ellipse(cx, archSpringY - 1.2 * s, archInnerR, archRise, 0, 0, Math.PI, true);
      ctx.lineTo(cx - outerHalfW, archSpringY - 1.2 * s);
      ctx.closePath();
    };

    const archGrad = ctx.createLinearGradient(cx - outerHalfW * 0.4, lintelTopY, cx + outerHalfW * 0.4, archSpringY);
    archGrad.addColorStop(0, p.stoneLight);
    archGrad.addColorStop(0.58, p.stoneMid);
    archGrad.addColorStop(1, p.stoneDark);
    ctx.fillStyle = archGrad;
    traceArchLintel();
    ctx.fill();

    // Clipped weathered ashlar limestone block seams & hairline cracks across the arch spandrel
    ctx.save();
    traceArchLintel();
    ctx.clip();
    this.drawAshlarDetail(ctx, cx - outerHalfW, lintelTopY, outerHalfW * 2, archSpringY - lintelTopY, s, p, 4, 6);
    ctx.restore();

    // Carved outer archivolt highlight rim + reflected glowing aqua bounce light along the inner arch soffit!
    ctx.strokeStyle = p.highlight;
    ctx.lineWidth = Math.max(0.85, 1.15 * s);
    ctx.beginPath();
    ctx.ellipse(cx, archSpringY - 1.2 * s, archInnerR + 1.1 * s, archRise + 1.1 * s, 0, Math.PI, 0, false);
    ctx.stroke();

    ctx.strokeStyle = `rgba(103, 232, 249, ${(0.55 * p.orbBoost).toFixed(2)})`;
    ctx.lineWidth = Math.max(1.0, 1.45 * s);
    ctx.beginPath();
    ctx.ellipse(cx, archSpringY - 1.2 * s, archInnerR - 0.1 * s, archRise - 0.1 * s, 0, Math.PI * 1.06, -0.06, false);
    ctx.stroke();

    // Recessed deep sea-teal Greek-key frieze band + beveled antique-gold trim bars (cleanly above arch crown!)
    const friezeY = lintelTopY + 2.6 * s;
    const friezeH = 4.2 * s;
    ctx.fillStyle = p.friezeBg;
    ctx.fillRect(cx - outerHalfW + 1.4 * s, friezeY, (outerHalfW - 1.4 * s) * 2, friezeH);
    ctx.fillStyle = p.goldMid;
    ctx.fillRect(cx - outerHalfW + 0.8 * s, friezeY - 1.05 * s, (outerHalfW - 0.8 * s) * 2, 1.05 * s);
    ctx.fillRect(cx - outerHalfW + 0.8 * s, friezeY + friezeH, (outerHalfW - 0.8 * s) * 2, 1.05 * s);
    ctx.fillStyle = p.goldLight;
    ctx.fillRect(cx - outerHalfW + 0.8 * s, friezeY - 1.05 * s, (outerHalfW - 0.8 * s) * 2, 0.45 * s);
    // Miniature antique-gold Greek-key meander motifs across the frieze
    ctx.strokeStyle = p.goldLight;
    ctx.lineWidth = Math.max(0.65, 0.85 * s);
    for (let i = -4; i <= 4; i += 1) {
      const gx = cx + i * 6.2 * s;
      ctx.beginPath();
      ctx.moveTo(gx - 2.1 * s, friezeY + friezeH * 0.72);
      ctx.lineTo(gx - 2.1 * s, friezeY + friezeH * 0.28);
      ctx.lineTo(gx + 1.8 * s, friezeY + friezeH * 0.28);
      ctx.lineTo(gx + 1.8 * s, friezeY + friezeH * 0.68);
      ctx.lineTo(gx - 0.2 * s, friezeY + friezeH * 0.68);
      ctx.stroke();
    }

    // Projecting sculpted upper cornice cap with warm top highlight & subtle underside shadow
    ctx.fillStyle = 'rgba(15, 28, 40, 0.24)';
    ctx.fillRect(cx - outerHalfW - 1.0 * s, lintelTopY + 1.4 * s, (outerHalfW + 1.0 * s) * 2, 1.1 * s);
    this.fillRoundedRect(
      ctx,
      cx - outerHalfW - 1.8 * s,
      lintelTopY - 1.4 * s,
      (outerHalfW + 1.8 * s) * 2,
      2.8 * s,
      1 * s,
      p.stoneLight,
    );
    ctx.fillStyle = p.highlight;
    ctx.fillRect(cx - outerHalfW - 1.2 * s, lintelTopY - 1.3 * s, (outerHalfW + 1.2 * s) * 2, 0.8 * s);

    // Ornate golden diamond keystone crest + halo ring crowning the center of the arch
    const ky = archCrownY - 1.5 * s;
    ctx.strokeStyle = p.goldMid;
    ctx.lineWidth = Math.max(0.75, 0.9 * s);
    ctx.beginPath();
    ctx.arc(cx, ky, 3.1 * s, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = p.goldLight;
    ctx.beginPath();
    ctx.moveTo(cx, ky - 3.0 * s);
    ctx.lineTo(cx + 2.3 * s, ky);
    ctx.lineTo(cx, ky + 3.0 * s);
    ctx.lineTo(cx - 2.3 * s, ky);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fffbeb';
    ctx.beginPath();
    ctx.arc(cx - 0.4 * s, ky - 0.5 * s, 0.7 * s, 0, TAU);
    ctx.fill();

    // Lush sea-moss cushions & pastel coral tufts accenting the cornice & foreground column feet
    ctx.fillStyle = p.moss;
    ctx.beginPath();
    ctx.ellipse(cx - outerHalfW + 3.6 * s, lintelTopY + 1.2 * s, 4.4 * s, 2.0 * s, -0.18, 0, TAU);
    ctx.fill();
    ctx.fillStyle = p.mossHi;
    ctx.beginPath();
    ctx.ellipse(cx - outerHalfW + 3.0 * s, lintelTopY + 0.8 * s, 3.0 * s, 1.3 * s, -0.18, 0, TAU);
    ctx.fill();

    // Tiny rose-pink & warm-amber coral tufts tucked against foreground column bases
    this.drawCoralCushion(ctx, cx - colOffX - 4.4 * s, plinthTopY + 1.8 * s, 5.4 * s, '#d94b6b', '#fb7185', '#ffe4e6', 0.8);
    this.drawCoralCushion(ctx, cx + colOffX + 4.8 * s, plinthTopY + 2.0 * s, 5.0 * s, '#d97706', '#fbbf24', '#fef3c7', 2.4);

    ctx.restore();
  }

  private drawSunkenCrown(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const cx = w * 0.84;
    const cy = this.getSandSurfaceY(cx, w, h) - 2.5;
    const pulse = 0.7 + Math.sin(this.crownSparklePhase) * 0.3;

    ctx.save();
    ctx.translate(cx, cy);

    // Grounded seabed contact shadow beneath sunken crown
    ctx.fillStyle = 'rgba(10, 22, 36, 0.36)';
    ctx.beginPath();
    ctx.ellipse(0.5, 4.2, 16.5, 4.8, 0, 0, TAU);
    ctx.fill();

    ctx.rotate(-0.11);

    // Warm golden seabed glow
    const glow = ctx.createRadialGradient(0, -4, 2, 0, -4, 30);
    glow.addColorStop(0, `rgba(250, 204, 21, ${0.44 * pulse})`);
    glow.addColorStop(1, 'rgba(250, 204, 21, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, -4, 30, 0, TAU);
    ctx.fill();

    // Crown silhouette
    const goldGrad = ctx.createLinearGradient(-12, -16, 12, 4);
    goldGrad.addColorStop(0, '#fef08a');
    goldGrad.addColorStop(0.5, '#f59e0b');
    goldGrad.addColorStop(1, '#b45309');
    ctx.fillStyle = goldGrad;
    ctx.beginPath();
    ctx.moveTo(-11, 2);
    ctx.lineTo(-13, -10);
    ctx.lineTo(-5, -4);
    ctx.lineTo(0, -14);
    ctx.lineTo(5, -4);
    ctx.lineTo(13, -10);
    ctx.lineTo(11, 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 251, 235, 0.75)';
    ctx.lineWidth = 0.95;
    ctx.stroke();

    // Tiny pearl crown tips
    ctx.fillStyle = '#fffbeb';
    for (const [px, py] of [
      [-13, -10.4],
      [0, -14.4],
      [13, -10.4],
    ] as const) {
      ctx.beginPath();
      ctx.arc(px, py, 1.35, 0, TAU);
      ctx.fill();
    }

    // Tiny ruby center gem
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.arc(0, -3, 2.3, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.beginPath();
    ctx.arc(-0.7, -3.7, 0.7, 0, TAU);
    ctx.fill();

    // Twinkling sparkle star
    const sx = 9.5;
    const sy = -14.5;
    const starR = 3.0 * pulse;
    ctx.strokeStyle = `rgba(254, 249, 195, ${0.88 * pulse})`;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(sx - starR, sy);
    ctx.lineTo(sx + starR, sy);
    ctx.moveTo(sx, sy - starR);
    ctx.lineTo(sx, sy + starR);
    ctx.stroke();

    ctx.restore();
  }

  private drawSwimmer(ctx: CanvasRenderingContext2D, sw: Swimmer): void {
    const spec = AQUARIUM_SPECIES_MAP[sw.speciesId];
    const drawable = this.getSwimmerDrawable(sw);
    const rw = this.getSwimmerRenderWidth(sw);
    const pairState =
      sw.pairRole && isSplitPairSpecies(sw.speciesId) ? this.pairStates.get(sw.speciesId) : undefined;
    const isInteracting = pairState?.phase === 'interacting';

    const bobY =
      spec.isBottomWalker || isInteracting
        ? 0
        : spec.isSurfaceFloater
          ? Math.sin(this.surfacePhase + sw.x * 0.045) * 2.2
          : Math.sin(sw.bobPhase) * 2.4;
    const cx = sw.x;
    const cy = sw.y + bobY + sw.hopOffset;

    ctx.save();
    ctx.translate(cx, cy);

    // Special ambient light effects behind sprite
    if (sw.speciesId === 'angler') {
      const lanternX = sw.dirScale * (-rw * 0.42);
      const lanternY = -rw * 0.16;
      const intensity = this.theme === 'night' ? 0.65 : this.theme === 'sunset' ? 0.48 : 0.34;
      const boost = intensity + sw.pokeGlow * 0.35;
      const glow = ctx.createRadialGradient(lanternX, lanternY, 2, lanternX, lanternY, rw * 0.62);
      glow.addColorStop(0, `rgba(254, 240, 138, ${Math.min(0.92, boost)})`);
      glow.addColorStop(0.42, `rgba(251, 191, 36, ${boost * 0.48})`);
      glow.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(lanternX, lanternY, rw * 0.62, 0, TAU);
      ctx.fill();
    } else if (
      sw.speciesId === 'narwhal' ||
      sw.speciesId === 'manta' ||
      sw.speciesId === 'oarfish' ||
      sw.speciesId === 'arowana' ||
      sw.speciesId === 'twin_seadragon' ||
      sw.speciesId === 'twin_jellyfish' ||
      sw.speciesId === 'starlight_whale'
    ) {
      const auraColor =
        sw.speciesId === 'twin_seadragon' && sw.pairRole === 'a' ? '#fde68a' : spec.rarityColor;
      const auraAlpha = (this.theme === 'night' ? 0.26 : 0.15) + sw.pokeGlow * 0.28;
      const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, rw * 0.58);
      glow.addColorStop(0, this.hexToRgba(auraColor, auraAlpha));
      glow.addColorStop(1, this.hexToRgba(auraColor, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, rw * 0.58, 0, TAU);
      ctx.fill();
    } else if (sw.pokeGlow > 0.05) {
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, rw * 0.52);
      glow.addColorStop(0, this.hexToRgba(spec.bubbleColor, sw.pokeGlow * 0.36));
      glow.addColorStop(1, this.hexToRgba(spec.bubbleColor, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, rw * 0.52, 0, TAU);
      ctx.fill();
    }

    if (drawable) {
      const aspect = drawable.height / drawable.width;
      const rh = rw * aspect;

      if (spec.isBottomWalker) {
        // Crabs walk sideways without horizontal mirror-flipping so the wooden sign NEVER flips backward!
        const moveRatio = sw.vx / Math.max(12, spec.swimSpeed);
        const waddle = Math.abs(sw.vx) > 2 ? Math.sin(sw.bobPhase * 4.2) * 0.055 : Math.sin(sw.bobPhase * 1.6) * 0.022;
        ctx.rotate(waddle + moveRatio * 0.04);
        ctx.drawImage(drawable.source, -rw * 0.5, -rh * 0.5, rw, rh);
        if (sw.speciesId === 'crab') {
          drawCrabSignText(ctx, rw, rh, this.getLocale());
        }
      } else if (spec.isSurfaceFloater) {
        // Buoyantly rocks ON the 2D surface waves with NO underwater pitch dive or fish-tail strip warp!
        const waveTilt = Math.cos(this.surfacePhase + sw.x * 0.045) * 0.07;
        ctx.rotate(waveTilt);
        ctx.scale(sw.dirScale, 1);
        ctx.drawImage(drawable.source, -rw * 0.5, -rh * 0.5, rw, rh);
      } else if (sw.speciesId === 'twin_jellyfish') {
        // Graceful rhythmic vertical umbrella propulsion breathing pulse + gentle buoyant drift tilt
        const pulse = Math.sin(sw.swimPhase);
        const scaleX = 1 + 0.055 * pulse;
        const scaleY = 1 - 0.065 * pulse;
        const driftTilt =
          Math.max(-0.16, Math.min(0.16, (sw.vx / Math.max(14, spec.swimSpeed)) * 0.14)) +
          Math.sin(sw.bobPhase) * 0.045;
        ctx.rotate(driftTilt);
        ctx.scale(sw.dirScale * scaleX, scaleY);
        ctx.drawImage(drawable.source, -rw * 0.5, -rh * 0.5, rw, rh);
      } else {
        const isRightNative = Boolean(sw.pairRole);
        const visualFacingSign = isRightNative
          ? sw.dirScale >= 0
            ? 1
            : -1
          : sw.dirScale < 0
            ? 1
            : -1;
        if (isInteracting && pairState && sw.pairRole) {
          const roleSign = sw.pairRole === 'a' ? 1 : -1;
          const courtshipTilt =
            pairState.speciesId === 'kissing_gourami'
              ? Math.sin(pairState.effectPhase * 1.35) * 0.055 * roleSign
              : Math.sin(pairState.effectPhase * 0.72) * 0.04 * roleSign;
          ctx.rotate(courtshipTilt);
        } else {
          const pitch = Math.max(-0.22, Math.min(0.22, (sw.vy / Math.max(20, spec.swimSpeed)) * 0.28));
          ctx.rotate(pitch * visualFacingSign);
        }
        ctx.scale(sw.dirScale, 1);

        // 24-strip S-wave swimming deformation (head/lips stay anchored while tail & leafy fins wave!)
        const srcStripW = drawable.width / STRIP_COUNT;
        const dstStripW = rw / STRIP_COUNT;
        const amp =
          spec.waveAmpPx *
          this.getDensityScale() *
          (isInteracting ? 0.52 : 1) *
          (1 + sw.pokeGlow * 0.55);

        for (let i = 0; i < STRIP_COUNT; i += 1) {
          const rawFrac = i / (STRIP_COUNT - 1);
          const frac = isRightNative ? 1 - rawFrac : rawFrac; // 0 = nose, 1 = tail tip
          const envelope = Math.pow(frac, 1.45);
          const waveY = Math.sin(sw.swimPhase - frac * 3.8) * amp * envelope;
          ctx.drawImage(
            drawable.source,
            i * srcStripW,
            0,
            srcStripW + 0.6,
            drawable.height,
            -rw * 0.5 + i * dstStripW,
            -rh * 0.5 + waveY,
            dstStripW + 0.65,
            rh,
          );
        }
      }
    } else {
      // Lightweight fallback badge while image decodes on very first frame
      ctx.font = `${Math.round(rw * 0.36)}px "Segoe UI Emoji", "Apple Color Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.emoji, 0, 0);
    }

    ctx.restore();
  }

  private drawPairInteractionBackGlow(ctx: CanvasRenderingContext2D): void {
    for (const st of this.pairStates.values()) {
      if (st.phase !== 'interacting') continue;
      const pair = this.getPairSwimmers(st.speciesId);
      if (!pair) continue;
      const [swA, swB] = pair;
      const elapsed = Math.max(0, st.duration - st.timer);
      const env = Math.min(1, elapsed / 0.42) * Math.min(1, Math.max(0, st.timer) / 0.45);
      if (env <= 0.01) continue;

      const mx = (swA.x + swB.x) * 0.5;
      const my = (swA.y + swB.y) * 0.5;
      const rw = this.getSwimmerRenderWidth(swA);

      ctx.save();
      if (st.speciesId === 'kissing_gourami') {
        const pulse = 0.86 + 0.14 * Math.sin(st.effectPhase * 1.35);
        const rad = rw * 0.78 * pulse;
        const glow = ctx.createRadialGradient(mx, my, 2, mx, my, rad);
        glow.addColorStop(0, `rgba(251, 113, 133, ${0.34 * env})`);
        glow.addColorStop(0.55, `rgba(249, 168, 212, ${0.18 * env})`);
        glow.addColorStop(1, 'rgba(249, 168, 212, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(mx, my, rad, 0, TAU);
        ctx.fill();
      } else {
        // Shimmering golden-seafoam radiance + soft heart halo blooming between the locked seadragon tails!
        const pulse = 0.88 + 0.12 * Math.sin(st.effectPhase * 1.1);
        const cy = my + rw * 0.04;
        const rad = rw * 0.96 * pulse;
        const glow = ctx.createRadialGradient(mx, cy, 2, mx, cy, rad);
        glow.addColorStop(0, `rgba(254, 240, 138, ${0.42 * env})`);
        glow.addColorStop(0.45, `rgba(94, 234, 212, ${0.26 * env})`);
        glow.addColorStop(1, 'rgba(94, 234, 212, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(mx, cy, rad, 0, TAU);
        ctx.fill();

        const hr = rw * 0.25 * (0.94 + 0.08 * Math.sin(st.effectPhase * 1.1));
        ctx.save();
        ctx.translate(mx, cy + hr * 0.08);
        ctx.fillStyle = `rgba(254, 249, 195, ${0.22 * env})`;
        ctx.strokeStyle = `rgba(253, 224, 71, ${0.56 * env})`;
        ctx.lineWidth = 1.4;
        this.traceHeartPath(ctx, hr);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
  }

  private drawPairEffectParticles(ctx: CanvasRenderingContext2D): void {
    if (this.pairEffects.length === 0) return;
    ctx.save();
    for (const p of this.pairEffects) {
      const t = Math.max(0, Math.min(1, p.age / p.life));
      const fadeIn = Math.min(1, t / 0.2);
      const fadeOut = t > 0.62 ? Math.max(0, 1 - (t - 0.62) / 0.38) : 1;
      const alpha = fadeIn * fadeOut;
      if (alpha <= 0.01) continue;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.globalAlpha = alpha;

      if (p.kind === 'heart') {
        const sc = 0.55 + 0.55 * Math.min(1, t / 0.28);
        ctx.rotate(p.rot + Math.sin(p.swayPhase) * 0.14);
        ctx.scale(sc, sc);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = 'rgba(159, 18, 57, 0.55)';
        ctx.lineWidth = 0.9;
        this.traceHeartPath(ctx, p.size);
        ctx.fill();
        ctx.stroke();
        // Tiny glossy sheen dot
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.beginPath();
        ctx.arc(-p.size * 0.36, -p.size * 0.34, Math.max(0.8, p.size * 0.22), 0, TAU);
        ctx.fill();
      } else {
        const twinkle = 0.68 + 0.32 * Math.sin(p.swayPhase * 2.2);
        const r = p.size * twinkle;
        ctx.rotate(p.rot + p.age * 0.8);
        // Soft luminous core halo
        const halo = ctx.createRadialGradient(0, 0, 0.5, 0, 0, r * 2.1);
        halo.addColorStop(0, this.hexToRgba(p.color, 0.65));
        halo.addColorStop(1, this.hexToRgba(p.color, 0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(0, 0, r * 2.1, 0, TAU);
        ctx.fill();

        // Crisp 4-point star sparkle
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -r * 1.45);
        ctx.quadraticCurveTo(r * 0.22, -r * 0.22, r * 1.45, 0);
        ctx.quadraticCurveTo(r * 0.22, r * 0.22, 0, r * 1.45);
        ctx.quadraticCurveTo(-r * 0.22, r * 0.22, -r * 1.45, 0);
        ctx.quadraticCurveTo(-r * 0.22, -r * 0.22, 0, -r * 1.45);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();
    }
    ctx.restore();
  }

  private traceHeartPath(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.beginPath();
    ctx.moveTo(0, r * 0.78);
    ctx.bezierCurveTo(-r * 1.15, r * 0.05, -r * 1.1, -r * 0.92, -r * 0.45, -r * 0.92);
    ctx.bezierCurveTo(-r * 0.12, -r * 0.92, 0, -r * 0.58, 0, -r * 0.42);
    ctx.bezierCurveTo(0, -r * 0.58, r * 0.12, -r * 0.92, r * 0.45, -r * 0.92);
    ctx.bezierCurveTo(r * 1.1, -r * 0.92, r * 1.15, r * 0.05, 0, r * 0.78);
    ctx.closePath();
  }

  private drawBubblesAndSplashes(ctx: CanvasRenderingContext2D): void {
    for (const b of this.bubbles) {
      ctx.save();
      const r = Math.max(1.0, b.r);

      // Glossy translucent spherical bubble gradient (transparent center -> luminous aqua-white glass rim)
      const bg = ctx.createRadialGradient(
        b.x - r * 0.28,
        b.y - r * 0.28,
        r * 0.12,
        b.x,
        b.y,
        r,
      );
      bg.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
      bg.addColorStop(0.58, this.hexToRgba(b.color, b.alpha * 0.24));
      bg.addColorStop(0.88, this.hexToRgba(b.color, Math.min(0.86, b.alpha * 0.85)));
      bg.addColorStop(1, 'rgba(255, 255, 255, 0.92)');
      ctx.globalAlpha = Math.min(1, b.alpha * 1.15);
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(b.x, b.y, r, 0, TAU);
      ctx.fill();

      // Delicate tinted outer glass edge
      ctx.strokeStyle = this.hexToRgba(b.color, Math.min(0.9, b.alpha * 0.95));
      ctx.lineWidth = r > 2.4 ? 0.8 : 0.65;
      ctx.stroke();

      // Crisp upper-left crescent specular highlight
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = Math.min(0.95, b.alpha * 1.18);
      ctx.beginPath();
      ctx.ellipse(
        b.x - r * 0.34,
        b.y - r * 0.34,
        Math.max(0.45, r * 0.28),
        Math.max(0.35, r * 0.18),
        -0.68,
        0,
        TAU,
      );
      ctx.fill();

      // Subtle warm-aqua lower-right internal bounce reflection on larger bubbles
      if (r >= 1.8) {
        ctx.fillStyle = this.hexToRgba(b.color, 0.65);
        ctx.globalAlpha = b.alpha * 0.65;
        ctx.beginPath();
        ctx.arc(b.x + r * 0.30, b.y + r * 0.34, Math.max(0.35, r * 0.14), 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    for (const sp of this.splashes) {
      ctx.save();
      // Outer expanding splash ring
      ctx.strokeStyle = this.hexToRgba(sp.color, sp.alpha);
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.ellipse(sp.x, sp.y, sp.radius, sp.radius * 0.32, 0, 0, TAU);
      ctx.stroke();

      // Secondary inner specular ripple
      if (sp.radius > 8) {
        ctx.strokeStyle = `rgba(255, 255, 255, ${(sp.alpha * 0.65).toFixed(3)})`;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(sp.x, sp.y, sp.radius * 0.62, sp.radius * 0.20, 0, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawWaterSurface(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const surfaceY = h * 0.088;
    const stepX = 12;
    const waveYAt = (x: number) =>
      surfaceY +
      Math.sin(this.surfacePhase + x * 0.044) * 2.1 +
      Math.cos(this.surfacePhase * 2 - x * 0.072) * 0.85;

    const traceSurfaceBand = () => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, waveYAt(w));
      for (let x = w - stepX; x >= 0; x -= stepX) {
        ctx.lineTo(x, waveYAt(x));
      }
      ctx.lineTo(0, waveYAt(0));
      ctx.closePath();
    };

    ctx.save();

    // 1. Realistic 3D-style translucent water-surface ceiling band (0..h*0.092)
    const surfGrad = ctx.createLinearGradient(0, 0, 0, surfaceY + 4);
    if (this.theme === 'day') {
      surfGrad.addColorStop(0, 'rgba(210, 252, 255, 0.44)');
      surfGrad.addColorStop(0.45, 'rgba(116, 232, 252, 0.28)');
      surfGrad.addColorStop(0.86, 'rgba(195, 249, 255, 0.34)');
      surfGrad.addColorStop(1, 'rgba(240, 254, 255, 0.48)');
    } else if (this.theme === 'sunset') {
      surfGrad.addColorStop(0, 'rgba(255, 224, 184, 0.40)');
      surfGrad.addColorStop(0.5, 'rgba(250, 174, 134, 0.24)');
      surfGrad.addColorStop(1, 'rgba(255, 236, 204, 0.42)');
    } else {
      surfGrad.addColorStop(0, 'rgba(148, 222, 255, 0.28)');
      surfGrad.addColorStop(0.5, 'rgba(54, 152, 212, 0.16)');
      surfGrad.addColorStop(1, 'rgba(186, 236, 255, 0.30)');
    }
    traceSurfaceBand();
    ctx.fillStyle = surfGrad;
    ctx.fill();

    // 2. Clipped layered shimmering turquoise-white light ripples gliding along the surface ceiling
    ctx.save();
    traceSurfaceBand();
    ctx.clip();

    const rippleColor =
      this.theme === 'day'
        ? 'rgba(245, 255, 255, 0.46)'
        : this.theme === 'sunset'
          ? 'rgba(255, 240, 216, 0.38)'
          : 'rgba(186, 236, 255, 0.28)';
    const rippleCount = Math.max(6, Math.round(w / 58));
    for (let i = 0; i < rippleCount; i += 1) {
      const baseX = ((i + 0.5) / rippleCount) * w;
      const rxPos = baseX + Math.sin(this.surfacePhase + i * 1.85) * 20;
      const ry = surfaceY * (0.28 + (i % 3) * 0.22) + Math.cos(this.surfacePhase * 2 + i * 1.4) * 1.1;
      const rw = (15 + (i % 4) * 7.5) * (0.88 + 0.16 * Math.sin(this.surfacePhase * 2 + i));
      const rh = 1.6 + (i % 2) * 0.85;
      ctx.fillStyle = rippleColor;
      ctx.beginPath();
      ctx.ellipse(rxPos, ry, rw, rh, 0, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 3. Double-layer bright specular meniscus edge along the wavy water underside
    ctx.lineCap = 'round';
    ctx.strokeStyle =
      this.theme === 'night'
        ? 'rgba(125, 211, 252, 0.28)'
        : this.theme === 'sunset'
          ? 'rgba(255, 222, 180, 0.34)'
          : 'rgba(180, 248, 255, 0.42)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    for (let x = 0; x <= w; x += stepX) {
      const wy = waveYAt(x);
      if (x === 0) ctx.moveTo(x, wy);
      else ctx.lineTo(x, wy);
    }
    ctx.stroke();

    ctx.strokeStyle =
      this.theme === 'night'
        ? 'rgba(204, 242, 255, 0.56)'
        : this.theme === 'sunset'
          ? 'rgba(255, 246, 232, 0.72)'
          : 'rgba(244, 254, 255, 0.84)';
    ctx.lineWidth = 1.35;
    ctx.stroke();

    // Subtle upper glass water-rim highlight
    ctx.fillStyle =
      this.theme === 'night'
        ? 'rgba(186, 230, 253, 0.16)'
        : 'rgba(255, 255, 255, 0.26)';
    ctx.fillRect(0, 0, w, 1.8);

    ctx.restore();
  }

  private drawGlassSheen(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    ctx.save();

    // 1. Sleek diagonal ADA ultra-clear glass specular reflection sweep
    const sheen = ctx.createLinearGradient(0, 0, w * 0.56, h * 0.68);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.11)');
    sheen.addColorStop(0.24, 'rgba(255, 255, 255, 0.04)');
    sheen.addColorStop(0.55, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h - 7);

    // Subtle angled bright reflection band on upper-left glass panel
    ctx.fillStyle = 'rgba(240, 252, 255, 0.045)';
    ctx.beginPath();
    ctx.moveTo(w * 0.04, 0);
    ctx.lineTo(w * 0.16, 0);
    ctx.lineTo(w * 0.05, h * 0.55);
    ctx.lineTo(0, h * 0.42);
    ctx.closePath();
    ctx.fill();

    // 2. Delicate vertical ADA ultra-clear glass thickness edge highlights along left & right walls
    const edgeHighlightW = 5;
    const leftGlass = ctx.createLinearGradient(0, 0, edgeHighlightW, 0);
    leftGlass.addColorStop(0, 'rgba(218, 252, 255, 0.36)');
    leftGlass.addColorStop(0.5, 'rgba(148, 235, 252, 0.12)');
    leftGlass.addColorStop(1, 'rgba(148, 235, 252, 0)');
    ctx.fillStyle = leftGlass;
    ctx.fillRect(0, 0, edgeHighlightW, h - 7);

    const rightGlass = ctx.createLinearGradient(w, 0, w - edgeHighlightW, 0);
    rightGlass.addColorStop(0, 'rgba(218, 252, 255, 0.36)');
    rightGlass.addColorStop(0.5, 'rgba(148, 235, 252, 0.12)');
    rightGlass.addColorStop(1, 'rgba(148, 235, 252, 0)');
    ctx.fillStyle = rightGlass;
    ctx.fillRect(w - edgeHighlightW, 0, edgeHighlightW, h - 7);

    // Crisp inner top & side glass rim thread
    ctx.strokeStyle = 'rgba(224, 248, 255, 0.34)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0.5, h - 7.5);
    ctx.lineTo(0.5, 0.5);
    ctx.lineTo(w - 0.5, 0.5);
    ctx.lineTo(w - 0.5, h - 7.5);
    ctx.stroke();

    // 3. Sleek warm polished oak / walnut wooden tank base trim along bottom edge (h - 7 .. h, matches 3D stand!)
    const woodTopY = h - 7;
    // Thin dark-espresso shadow bevel uniting glass bottom & wooden stand
    ctx.fillStyle = this.theme === 'night' ? '#171e2d' : '#3d2113';
    ctx.fillRect(0, woodTopY - 1.2, w, 1.4);

    const woodGrad = ctx.createLinearGradient(0, woodTopY, 0, h);
    if (this.theme === 'night') {
      woodGrad.addColorStop(0, '#5a4438');
      woodGrad.addColorStop(0.45, '#3b2b26');
      woodGrad.addColorStop(1, '#22191a');
    } else if (this.theme === 'sunset') {
      woodGrad.addColorStop(0, '#c67d46');
      woodGrad.addColorStop(0.48, '#8d4c25');
      woodGrad.addColorStop(1, '#4f2713');
    } else {
      woodGrad.addColorStop(0, '#cf884a');
      woodGrad.addColorStop(0.42, '#9e5a2b');
      woodGrad.addColorStop(1, '#5c2f16');
    }
    ctx.fillStyle = woodGrad;
    ctx.fillRect(0, woodTopY, w, 7);

    // Subtle organic wood-grain lines along the wooden base rim
    ctx.strokeStyle = this.theme === 'night' ? 'rgba(18, 14, 18, 0.28)' : 'rgba(66, 30, 12, 0.26)';
    ctx.lineWidth = 0.85;
    for (let g = 0; g < 2; g += 1) {
      const gy = woodTopY + 2.4 + g * 2.3;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(w * 0.3, gy + (g === 0 ? 0.8 : -0.7), w * 0.7, gy + (g === 0 ? -0.7 : 0.8), w, gy);
      ctx.stroke();
    }

    // Crisp polished top catchlight along the wooden rim lip
    ctx.fillStyle =
      this.theme === 'night'
        ? 'rgba(180, 198, 224, 0.24)'
        : 'rgba(255, 232, 196, 0.44)';
    ctx.fillRect(0, woodTopY, w, 1.0);

    ctx.restore();
  }

  /**
   * 2D anti-overlap clean floating nameplates: shows ONLY short species name + rarity color dot
   * (zero probability numbers!), automatically nudging colliding labels vertically & horizontally.
   */
  private drawAllFishNameplates(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const isEn = !this.getLocale().toLowerCase().startsWith('zh');
    ctx.save();
    ctx.font = '600 10.5px "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif';
    ctx.textBaseline = 'middle';

    interface PillBox {
      x: number;
      y: number;
      pw: number;
      ph: number;
      text: string;
      dotColor: string;
    }

    const boxes: PillBox[] = [];
    const ph = 18;
    const minY = 24;
    const maxY = Math.max(minY, h - ph - 11);

    for (const sw of this.swimmers) {
      // Draw only ONE species nameplate for split-pair creatures (on Partner A or at midpoint during interaction)
      if (sw.pairRole === 'b') continue;

      const spec = AQUARIUM_SPECIES_MAP[sw.speciesId];
      const rw = this.getSwimmerRenderWidth(sw);
      const drawable = this.getSwimmerDrawable(sw);
      const aspect = drawable ? drawable.height / drawable.width : 0.58;
      const rh = rw * aspect;

      let anchorX = sw.x;
      let anchorY = sw.y + sw.hopOffset;
      let extraLift = 0;
      if (sw.pairRole === 'a' && isSplitPairSpecies(sw.speciesId)) {
        const pairState = this.pairStates.get(sw.speciesId);
        if (pairState?.phase === 'interacting') {
          const pair = this.getPairSwimmers(sw.speciesId);
          if (pair) {
            anchorX = (pair[0].x + pair[1].x) * 0.5;
            anchorY = Math.min(pair[0].y, pair[1].y);
            extraLift = 8; // Lift gently clear of rising hearts / heart glow
          }
        }
      }

      const labelText = isEn ? spec.shortEn : spec.shortZh;
      const tw = ctx.measureText(labelText).width;
      const pw = Math.ceil(tw + 20);
      const desiredX = Math.max(6, Math.min(w - pw - 6, anchorX - pw * 0.5));
      const desiredY = spec.isSurfaceFloater
        ? Math.max(minY, Math.min(maxY, anchorY + rh * 0.34))
        : Math.max(
            minY,
            Math.min(maxY, anchorY - rh * 0.52 - ph - 2 - extraLift),
          );

      boxes.push({
        x: desiredX,
        y: desiredY,
        pw,
        ph,
        text: labelText,
        dotColor: spec.rarityColor,
      });
    }

    // 8-pass 2D AABB separation solver resolving BOTH vertical and gentle horizontal nudges
    // so even 21 simultaneous species labels stay crisp, separated, and zero-overlap!
    for (let pass = 0; pass < 8; pass += 1) {
      let moved = false;
      for (let i = 0; i < boxes.length; i += 1) {
        for (let j = i + 1; j < boxes.length; j += 1) {
          const a = boxes[i];
          const b = boxes[j];
          const overlapX = Math.min(a.x + a.pw, b.x + b.pw) - Math.max(a.x, b.x) + 5;
          const overlapY = Math.min(a.y + a.ph, b.y + b.ph) - Math.max(a.y, b.y) + 3.5;
          if (overlapX > 0 && overlapY > 0) {
            moved = true;
            const aCx = a.x + a.pw * 0.5;
            const bCx = b.x + b.pw * 0.5;
            const xSign = Math.abs(aCx - bCx) > 0.5 ? (aCx <= bCx ? -1 : 1) : i % 2 === 0 ? -1 : 1;

            if (overlapY <= overlapX * 0.85) {
              // Primarily vertical stack relief + subtle horizontal fan-out
              const shiftY = overlapY * 0.54;
              const shiftX = Math.min(7.5, overlapX * 0.14);
              if (a.y <= b.y) {
                a.y = Math.max(minY, a.y - shiftY);
                b.y = Math.min(maxY, b.y + shiftY);
              } else {
                b.y = Math.max(minY, b.y - shiftY);
                a.y = Math.min(maxY, a.y + shiftY);
              }
              a.x = Math.max(6, Math.min(w - a.pw - 6, a.x + xSign * shiftX));
              b.x = Math.max(6, Math.min(w - b.pw - 6, b.x - xSign * shiftX));
            } else {
              // Side-by-side relief + tiny vertical cushion
              const shiftX = overlapX * 0.5;
              const shiftY = Math.min(4.5, overlapY * 0.22);
              a.x = Math.max(6, Math.min(w - a.pw - 6, a.x + xSign * shiftX));
              b.x = Math.max(6, Math.min(w - b.pw - 6, b.x - xSign * shiftX));
              if (a.y <= b.y) {
                a.y = Math.max(minY, a.y - shiftY);
                b.y = Math.min(maxY, b.y + shiftY);
              } else {
                b.y = Math.max(minY, b.y - shiftY);
                a.y = Math.min(maxY, a.y + shiftY);
              }
            }
          }
        }
      }
      if (!moved) break;
    }

    for (const box of boxes) {
      this.fillRoundedRect(ctx, box.x, box.y, box.pw, box.ph, 9, 'rgba(7, 20, 36, 0.74)');
      ctx.strokeStyle = 'rgba(216, 246, 255, 0.22)';
      ctx.lineWidth = 0.85;
      this.strokeRoundedRect(ctx, box.x, box.y, box.pw, box.ph, 9);

      ctx.fillStyle = box.dotColor;
      ctx.beginPath();
      ctx.arc(box.x + 8.5, box.y + box.ph * 0.5, 2.8, 0, TAU);
      ctx.fill();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'left';
      ctx.fillText(box.text, box.x + 14.5, box.y + box.ph * 0.5 + 0.5);
    }

    ctx.restore();
  }

  private drawEmptyHint(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const isEn = !this.getLocale().toLowerCase().startsWith('zh');
    const text = isEn ? 'Fish you catch will swim here 🎣' : '钓到的鱼儿会自动游进这里 🎣';
    ctx.save();
    ctx.font = '500 12px "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    const pw = tw + 24;
    const ph = 28;
    const x = (w - pw) * 0.5;
    const y = h * 0.48 - ph * 0.5;
    this.fillRoundedRect(ctx, x, y, pw, ph, 14, 'rgba(9, 20, 36, 0.56)');
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.22)';
    ctx.lineWidth = 1;
    this.strokeRoundedRect(ctx, x, y, pw, ph, 14);
    ctx.fillStyle = 'rgba(224, 242, 254, 0.88)';
    ctx.fillText(text, w * 0.5, h * 0.48 + 0.5);
    ctx.restore();
  }

  private fillRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    fill: string,
  ): void {
    ctx.fillStyle = fill;
    ctx.beginPath();
    drawRoundRect(ctx, x, y, w, h, r);
    ctx.fill();
  }

  private strokeRoundedRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    ctx.beginPath();
    drawRoundRect(ctx, x, y, w, h, r);
    ctx.stroke();
  }

  private hexToRgba(hex: string, alpha: number): string {
    const clean = hex.replace('#', '');
    const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  public dispose(): void {
    this.destroyed = true;
    this.pauseLoop();
    this.resizeObserver?.disconnect();
    document.removeEventListener('visibilitychange', this.handleVisibilityBound);
    this.canvas.removeEventListener('click', this.handleClickBound);
    this.rayBuffer = null;
    this.rayCtx = null;
  }
}
