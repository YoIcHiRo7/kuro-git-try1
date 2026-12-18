import * as THREE from 'three';
import type { CafeDrinkSpec, CafeLatteArtStyle } from './catCafeTypes';
import { getActiveLocale } from './i18n';

/**
 * Renders one of the 5 signature KuroCat Café latte art patterns onto a square 2D canvas.
 * High-contrast, chunky strokes ensure crystal-clear readability both on the 3D mug foam
 * and inside the zoomed-in interactive top-down latte-art studio.
 */
export function drawSignatureLatteArt(
  ctx: CanvasRenderingContext2D,
  size: number,
  style: CafeLatteArtStyle,
  opts: {
    liquidHex: string;
    foamHex: string;
    progress?: number; // 0..1 progressive bloom
    guideOnly?: boolean; // faint dashed guide template for interactive tracing
    includeBaseDisc?: boolean; // fill full circular coffee surface (for 2D loupe / zoomed canvas)
  },
): void {
  const { liquidHex, foamHex, progress = 1, guideOnly = false, includeBaseDisc = false } = opts;
  const r = size * 0.5;
  const cx = r;
  const cy = r;

  ctx.save();
  if (includeBaseDisc) {
    // Rich warm crema radial gradient inside the top-down cup
    const bg = ctx.createRadialGradient(cx, cy, size * 0.06, cx, cy, r);
    bg.addColorStop(0, liquidHex);
    bg.addColorStop(0.76, liquidHex);
    bg.addColorStop(1, '#3b2112');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Soft creamy rim ring
    ctx.strokeStyle = 'rgba(255, 246, 232, 0.28)';
    ctx.lineWidth = Math.max(2, size * 0.025);
    ctx.beginPath();
    ctx.arc(cx, cy, r - ctx.lineWidth * 0.6, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Scale coordinates cleanly around normalized [-1..1] unit circle
  ctx.translate(cx, cy);
  const s = r * 0.86;
  const p = Math.max(0.05, Math.min(1, progress));

  if (guideOnly) {
    ctx.strokeStyle = 'rgba(255, 245, 224, 0.48)';
    ctx.fillStyle = 'rgba(255, 245, 224, 0.14)';
    ctx.lineWidth = Math.max(2, size * 0.012);
    ctx.setLineDash([size * 0.028, size * 0.022]);
  } else {
    ctx.globalAlpha = Math.min(1, 0.25 + p * 0.75);
  }

  const drawShape = (fill: string, stroke?: string, strokeW = 0.03) => {
    if (guideOnly) {
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = s * strokeW;
        ctx.stroke();
      }
    }
  };

  const inkDark = '#4a2612';
  const creamWhite = foamHex || '#fff8ec';

  if (style === 'paw') {
    // 1) Bold, ultra-cute 3D Cat Paw Print (rich cocoa paw on bright creamy milk disc)
    if (!guideOnly) {
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.92 * Math.min(1, p * 1.15), 0, Math.PI * 2);
      ctx.fillStyle = creamWhite;
      ctx.fill();
    }
    const sc = 0.72 + 0.28 * p;
    ctx.save();
    ctx.scale(sc, sc);
    // Main plush palm pad
    ctx.beginPath();
    ctx.ellipse(0, s * 0.22, s * 0.40, s * 0.30, 0, 0, Math.PI * 2);
    drawShape('#6b3818', '#3c1d0b', 0.032);
    // 4 chubby toe beans
    const toes: Array<[number, number, number, number]> = [
      [-0.46, -0.14, 0.15, -0.25],
      [-0.17, -0.34, 0.165, -0.08],
      [0.17, -0.34, 0.165, 0.08],
      [0.46, -0.14, 0.15, 0.25],
    ];
    for (const [tx, ty, tr, rot] of toes) {
      ctx.beginPath();
      ctx.ellipse(s * tx, s * ty, s * tr * 0.92, s * tr * 1.12, rot, 0, Math.PI * 2);
      drawShape('#6b3818', '#3c1d0b', 0.028);
    }
    ctx.restore();
  } else if (style === 'kurocat') {
    // 2) Adorable KuroCat Face Latte Art (single unified cat-head + pointy-ears contour so neither solid rim nor dashed guide ever draws forehead seam lines!)
    const sc = 0.72 + 0.28 * p;
    ctx.save();
    ctx.scale(sc, sc);
    const rx = s * 0.64;
    const ry = s * 0.54;
    const ey = s * 0.08;
    // Angles along head ellipse (0 = right, PI/2 = bottom, PI = left, -PI/2 = top):
    // Right outer ear joins at -0.20*PI, right inner ear at -0.39*PI; symmetric on left (-0.61*PI to -0.80*PI).
    const aRightOuter = -0.20 * Math.PI;
    const aRightInner = -0.39 * Math.PI;
    const aLeftInner = -0.61 * Math.PI;
    const aLeftOuter = -0.80 * Math.PI;
    const ptOnHead = (ang: number): [number, number] => [Math.cos(ang) * rx, ey + Math.sin(ang) * ry];

    ctx.beginPath();
    // Lower face & cheeks sweep clockwise from right outer ear base around chin to left outer ear base
    ctx.ellipse(0, ey, rx, ry, 0, aRightOuter, Math.PI - aRightOuter, false);
    // Left pointy ear
    ctx.lineTo(-s * 0.54, -s * 0.72);
    const [lix, liy] = ptOnHead(aLeftInner);
    ctx.lineTo(lix, liy);
    // Forehead crown arc between left inner ear and right inner ear
    ctx.ellipse(0, ey, rx, ry, 0, aLeftInner, aRightInner, false);
    // Right pointy ear
    ctx.lineTo(s * 0.54, -s * 0.72);
    const [rox, roy] = ptOnHead(aRightOuter);
    ctx.lineTo(rox, roy);
    ctx.closePath();
    drawShape('#251d1a', creamWhite, 0.045);

    if (guideOnly) {
      // Subtle eye ovals in dashed tracing guide so user sees where KuroCat's eyes sit!
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(sx * s * 0.23, s * 0.03, s * 0.11, s * 0.13, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      // Iconic neon-lime KuroCat eyes + white glints!
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(sx * s * 0.23, s * 0.03, s * 0.13, s * 0.15, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#c6f432';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx * s * 0.22, s * 0.04, s * 0.068, 0, Math.PI * 2);
        ctx.fillStyle = '#141414';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sx * s * 0.19, s * 0.0, s * 0.028, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
      // Cute pink nose + tiny smile
      ctx.beginPath();
      ctx.ellipse(0, s * 0.18, s * 0.055, s * 0.038, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#f48fb1';
      ctx.fill();
      // White milk-foam whiskers
      ctx.strokeStyle = creamWhite;
      ctx.lineWidth = s * 0.032;
      ctx.lineCap = 'round';
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(sx * s * 0.42, s * 0.14);
        ctx.lineTo(sx * s * 0.76, s * 0.08);
        ctx.moveTo(sx * s * 0.42, s * 0.24);
        ctx.lineTo(sx * s * 0.74, s * 0.28);
        ctx.stroke();
      }
    }
    ctx.restore();
  } else if (style === 'heart') {
    // 3) Double Berry-Cream Layered Sweet Heart + Foam Pearl Halo
    const sc = 0.68 + 0.32 * p;
    ctx.save();
    ctx.scale(sc, sc);
    const drawHeart = (scale: number, yOff: number, fill: string, stroke?: string) => {
      ctx.save();
      ctx.translate(0, s * yOff);
      ctx.scale(scale, scale);
      ctx.beginPath();
      ctx.moveTo(0, s * 0.56);
      ctx.bezierCurveTo(-s * 0.88, s * 0.08, -s * 0.82, -s * 0.68, 0, -s * 0.24);
      ctx.bezierCurveTo(s * 0.82, -s * 0.68, s * 0.88, s * 0.08, 0, s * 0.56);
      ctx.closePath();
      drawShape(fill, stroke, 0.035);
      ctx.restore();
    };
    drawHeart(1.0, 0.04, creamWhite, '#e15b84');
    drawHeart(0.62, 0.06, '#f47299', '#fff5f8');
    if (!guideOnly) {
      drawHeart(0.30, 0.08, '#fff7fa');
      // Decorative milk pearl dots around heart
      ctx.fillStyle = creamWhite;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2 + 0.35;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * s * 0.82, Math.sin(a) * s * 0.82, s * 0.055, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  } else if (style === 'tulip') {
    // 4) Classic Barista 3-Tier Stacked Tulip + Golden Osmanthus Petals
    const sc = 0.70 + 0.30 * p;
    ctx.save();
    ctx.scale(sc, sc);
    // 3 layered rosetta tulip tiers
    const tiers: Array<[number, number, number]> = [
      [0.34, 0.62, 0.34],
      [0.02, 0.50, 0.28],
      [-0.28, 0.34, 0.24],
    ];
    for (const [ty, rx, ry] of tiers) {
      ctx.beginPath();
      ctx.moveTo(0, s * (ty + ry * 0.75));
      ctx.bezierCurveTo(-s * rx, s * (ty + ry * 0.25), -s * rx * 0.9, s * (ty - ry * 1.0), 0, s * (ty - ry * 0.25));
      ctx.bezierCurveTo(s * rx * 0.9, s * (ty - ry * 1.0), s * rx, s * (ty + ry * 0.25), 0, s * (ty + ry * 0.75));
      ctx.closePath();
      drawShape(creamWhite, '#8a4c1d', 0.03);
    }
    // Espresso pull-through stem down the center
    if (!guideOnly) {
      ctx.strokeStyle = '#6f3812';
      ctx.lineWidth = s * 0.055;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.52);
      ctx.lineTo(0, s * 0.62);
      ctx.stroke();
      // Golden osmanthus blossoms sprinkled around
      ctx.fillStyle = '#fbbf24';
      for (const [ox, oy] of [[-0.56, -0.34], [0.58, -0.28], [-0.46, 0.44], [0.50, 0.40], [0.02, -0.68]]) {
        ctx.beginPath();
        ctx.arc(s * ox, s * oy, s * 0.075, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  } else {
    // 5) Secret Midnight Star-Moon Cat Latte Art (glowing golden crescent moon + stars + sitting cat!)
    const sc = 0.72 + 0.28 * p;
    ctx.save();
    ctx.scale(sc, sc);
    // Big bright crescent moon
    ctx.beginPath();
    ctx.arc(-s * 0.05, 0, s * 0.68, 0.28 * Math.PI, 1.72 * Math.PI, false);
    ctx.quadraticCurveTo(-s * 0.36, 0, -s * 0.05 + Math.cos(0.28 * Math.PI) * s * 0.68, Math.sin(0.28 * Math.PI) * s * 0.68);
    ctx.closePath();
    drawShape('#fef08a', '#f59e0b', 0.032);

    // Cute tiny cat silhouette perched inside the moon curve!
    ctx.beginPath();
    ctx.ellipse(s * 0.20, s * 0.16, s * 0.20, s * 0.24, 0, 0, Math.PI * 2);
    drawShape('#2c1c4d', '#ffffff', 0.024);
    ctx.beginPath();
    ctx.arc(s * 0.20, -s * 0.14, s * 0.16, 0, Math.PI * 2);
    drawShape('#2c1c4d', '#ffffff', 0.024);

    if (!guideOnly) {
      // Sparkling 4-point stars
      const drawStar = (x: number, y: number, rad: number, col: string) => {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(x, y - rad);
        ctx.quadraticCurveTo(x, y, x + rad, y);
        ctx.quadraticCurveTo(x, y, x, y + rad);
        ctx.quadraticCurveTo(x, y, x - rad, y);
        ctx.quadraticCurveTo(x, y, x, y - rad);
        ctx.fill();
      };
      drawStar(s * 0.46, -s * 0.44, s * 0.19, '#ffffff');
      drawStar(-s * 0.56, -s * 0.46, s * 0.13, '#c6f432');
      drawStar(s * 0.56, s * 0.34, s * 0.14, '#fef08a');
    }
    ctx.restore();
  }

  void inkDark;
  ctx.restore();
}

/** Creates a crisp 512x512 3D CanvasTexture for one of the 5 preset latte art styles. */
export function createPresetLatteArtTexture(
  drink: CafeDrinkSpec,
  maxAnisotropy = 8,
): THREE.CanvasTexture | null {
  if (!drink.latteArt) return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  drawSignatureLatteArt(ctx, 512, drink.latteArt, {
    liquidHex: drink.liquidHex,
    foamHex: drink.foamHex,
    progress: 1,
    includeBaseDisc: true,
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, Math.min(16, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

export type LatteBrushMode = 'foam' | 'cocoa';

export interface LatteColorSwatch {
  hex: string;
  label: string;
  enLabel?: string;
}

export const LATTE_COLOR_PALETTE: readonly LatteColorSwatch[] = [
  { hex: '#fff8ee', label: '奶泡白', enLabel: 'Milk Foam' },
  { hex: '#4e2a17', label: '浓缩可可', enLabel: 'Espresso Cocoa' },
  { hex: '#6fa653', label: '抹茶绿', enLabel: 'Matcha Green' },
  { hex: '#f497b6', label: '草莓粉', enLabel: 'Berry Pink' },
  { hex: '#d9822b', label: '焦糖橘', enLabel: 'Caramel Orange' },
  { hex: '#7db5ec', label: '蝶豆蓝', enLabel: 'Butterfly Pea Blue' },
  { hex: '#f7d969', label: '柠檬黄', enLabel: 'Lemon Yellow' },
  { hex: '#f5c451', label: '金桂金', enLabel: 'Osmanthus Gold' },
];

const DEFAULT_FOAM_COLOR = '#fff8ee';
const DEFAULT_ETCH_COLOR = '#5a3319';
const LATTE_EXTRA_STYLE_ID = 'kc-latte-studio-extra-style';

function sanitizeHexColor(raw?: string | null): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const r = trimmed[1];
    const g = trimmed[2];
    const b = trimmed[3];
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  return undefined;
}

function hexToRgba(hex: string, alpha: number): string {
  const safe = sanitizeHexColor(hex) ?? DEFAULT_FOAM_COLOR;
  const r = Number.parseInt(safe.slice(1, 3), 16);
  const g = Number.parseInt(safe.slice(3, 5), 16);
  const b = Number.parseInt(safe.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`;
}

function isLightHexColor(hex: string): boolean {
  const safe = sanitizeHexColor(hex) ?? DEFAULT_FOAM_COLOR;
  const r = Number.parseInt(safe.slice(1, 3), 16);
  const g = Number.parseInt(safe.slice(3, 5), 16);
  const b = Number.parseInt(safe.slice(5, 7), 16);
  return r * 0.299 + g * 0.587 + b * 0.114 > 175;
}

function ensureLatteStudioExtraStyles(): void {
  if (typeof document === 'undefined' || !document.head) return;
  if (document.getElementById(LATTE_EXTRA_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = LATTE_EXTRA_STYLE_ID;
  style.textContent = `
.kc-latte-palette {
  width: 100%;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 3px 8px;
  box-sizing: border-box;
  border-radius: 999px;
  background: rgba(255, 240, 220, 0.06);
  border: 1px solid rgba(255, 236, 208, 0.14);
}
.kc-latte-swatch {
  appearance: none;
  flex: none;
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 50%;
  border: 1.5px solid rgba(255, 250, 240, 0.45);
  box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.42), 0 1px 3px rgba(0, 0, 0, 0.45);
  cursor: pointer;
  transition: transform 0.12s ease, box-shadow 0.14s ease, border-color 0.14s ease;
}
.kc-latte-swatch:hover {
  transform: scale(1.16);
  border-color: #fef08a;
}
.kc-latte-swatch.is-active {
  transform: scale(1.16);
  border-color: #ffffff;
  box-shadow: 0 0 0 2px #1a110b, 0 0 0 3.5px #fde047, 0 2px 6px rgba(253, 224, 71, 0.42);
}
.kc-latte-tool-btn:disabled {
  opacity: 0.38;
  cursor: not-allowed;
  pointer-events: none;
}
@media (max-width: 368px), (max-height: 356px) {
  .kc-latte-palette {
    gap: 5px;
    padding: 2px 6px;
  }
  .kc-latte-swatch {
    width: 15px;
    height: 15px;
  }
  .kc-latte-tools {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}
@media (max-width: 368px) and (min-width: 266px) and (min-height: 266px), (max-height: 356px) and (min-height: 266px) and (min-width: 266px) {
  .kc-latte-cup-rim {
    width: min(170px, calc(100vw - 44px), calc(100vh - 140px));
    height: min(170px, calc(100vw - 44px), calc(100vh - 140px));
  }
}
`;
  document.head.appendChild(style);
}

export interface LattePeerCursor {
  /** Normalized cup X coordinate (0..1). */
  x: number;
  /** Normalized cup Y coordinate (0..1). */
  y: number;
  brush: LatteBrushMode;
  drawing: boolean;
  /** Optional chosen hex color so the peer's live cursor dot tints cleanly! */
  color?: string;
}

export interface LatteArtStrokeStep {
  brush: LatteBrushMode;
  pts: number[];
  color?: string;
  strokeId?: string;
}

export interface LatteCoopOptions {
  enabled: boolean;
  peerName?: string;
  onLocalCursor?: (cursor: LattePeerCursor | null) => void;
  onLocalStroke?: (
    brush: LatteBrushMode,
    pts: number[],
    color?: string,
    strokeId?: string,
  ) => void;
  onStrokeStep?: (step: LatteArtStrokeStep) => void;
  onLocalTemplate?: (strokeId?: string) => void;
  onLocalClear?: () => void;
  onUndoStroke?: (strokeId: string) => void;
  onLocalReadyChange?: (ready: boolean) => void;
}

export interface LatteStudioCallbacks {
  onStrokeSound(): void;
  onComplete(customCanvas: HTMLCanvasElement, drewManually: boolean): void;
  onCancel(): void;
  onStrokeStep?: (step: LatteArtStrokeStep) => void;
  onUndoStroke?: (strokeId: string) => void;
  onArtUpdated?: () => void;
  coop?: LatteCoopOptions;
}

type BrushMode = LatteBrushMode;

type LatteStrokeHistoryEntry =
  | {
      kind: 'stroke';
      id: string;
      owner: 'local' | 'remote';
      mode: LatteBrushMode;
      color: string;
      points: Array<[number, number]>;
    }
  | {
      kind: 'template';
      id: string;
      owner: 'local' | 'remote';
    };

/**
 * Zoomed-In Interactive Top-Down Latte Art Studio Overlay:
 * Opens directly over the desktop café so the user (and their online co-op partner simultaneously!)
 * can pour velvety milk foam or cocoa art onto a crystal-clear top-down coffee cup —
 * seeing each other's live brush cursor & strokes in real time, then serving once BOTH click "出杯"!
 */
export class LatteArtStudioOverlay {
  private open = false;
  private currentDrink: CafeDrinkSpec | null = null;
  private brush: BrushMode = 'foam';
  /** Explicitly chosen swatch hex, or null to follow brush defaults (#fff8ee foam / #5a3319 etch). */
  private selectedColor: string | null = null;
  private drawing = false;
  private hasUserStrokes = false;
  private lastPt: { x: number; y: number } | null = null;
  private lastSoundMs = 0;

  // Deterministic vector stroke history for local-only undo & exact multi-color replay
  private strokes: LatteStrokeHistoryEntry[] = [];
  private activeLocalStroke: Extract<LatteStrokeHistoryEntry, { kind: 'stroke' }> | null = null;
  private strokeSeq = 0;
  private undoneRemoteStrokeIds = new Set<string>();

  // Co-op real-time sync state
  private peerName = '搭档';
  private localReady = false;
  private peerReady = false;
  private commitTimer: number | null = null;
  private remoteCursor: LattePeerCursor | null = null;
  private remoteCursorUpdatedAt = 0;
  private remoteCursorFadeTimer: number | null = null;
  private pendingStrokeBrush: BrushMode = 'foam';
  private pendingStrokeColor = DEFAULT_FOAM_COLOR;
  private pendingStrokeId = '';
  private pendingStrokePts: number[] = [];
  private strokeFlushTimer: number | null = null;
  private lastCursorEmitMs = 0;

  private canvasEl!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private userLayer!: HTMLCanvasElement;
  private userCtx!: CanvasRenderingContext2D;
  private titleEl!: HTMLSpanElement;
  private closeBtnEl!: HTMLButtonElement;
  private hintEl!: HTMLSpanElement;
  private foamBtn!: HTMLButtonElement;
  private cocoaBtn!: HTMLButtonElement;
  private autoBtn!: HTMLButtonElement;
  private undoBtn!: HTMLButtonElement;
  private clearBtn!: HTMLButtonElement;
  private doneBtn!: HTMLButtonElement;
  private paletteBarEl!: HTMLDivElement;
  private swatchBtns = new Map<string, HTMLButtonElement>();
  private coopBarEl!: HTMLDivElement;
  private localReadyBadgeEl!: HTMLSpanElement;
  private peerReadyBadgeEl!: HTMLSpanElement;
  private readyCountBadgeEl!: HTMLSpanElement;

  private readonly canvasSize = 360;

  private readonly onWindowKeyDown = (ev: KeyboardEvent): void => {
    if (!this.open) return;
    if ((ev.ctrlKey || ev.metaKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'z') {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      this.undoLastLocalStroke();
    }
  };

  constructor(
    private readonly hostEl: HTMLElement,
    private readonly callbacks: LatteStudioCallbacks,
  ) {
    ensureLatteStudioExtraStyles();
    if (callbacks.coop?.peerName) {
      this.peerName = callbacks.coop.peerName;
    }
    this.buildDom();
  }

  public isOpen(): boolean {
    return this.open;
  }

  public isCoopEnabled(): boolean {
    return Boolean(this.callbacks.coop?.enabled);
  }

  public getActiveColor(): string {
    return this.getActiveStrokeColor(this.brush);
  }

  private getActiveStrokeColor(brush: BrushMode): string {
    if (this.selectedColor) return this.selectedColor;
    return brush === 'cocoa' ? DEFAULT_ETCH_COLOR : DEFAULT_FOAM_COLOR;
  }

  private nextLocalStrokeId(): string {
    this.strokeSeq += 1;
    return `l-${Date.now().toString(36)}-${this.strokeSeq}`;
  }

  public setPeerName(name: string): void {
    const clean = name.trim();
    if (!clean) return;
    this.peerName = clean;
    this.syncReadyUi();
    if (this.open && this.remoteCursor) {
      this.redrawComposite(true);
    }
  }

  public setLocalReady(ready: boolean, emit = true): void {
    if (!this.open || !this.isCoopEnabled()) return;
    if (this.localReady === ready) return;
    this.localReady = ready;
    this.syncReadyUi();
    if (emit) {
      this.callbacks.coop?.onLocalReadyChange?.(ready);
    }
    this.checkDualReadyCommit();
  }

  public setPeerReady(ready: boolean): void {
    if (!this.open || !this.isCoopEnabled()) return;
    if (this.peerReady === ready) return;
    this.peerReady = ready;
    this.syncReadyUi();
    this.checkDualReadyCommit();
  }

  public getReadyState(): { localReady: boolean; peerReady: boolean } {
    return { localReady: this.localReady, peerReady: this.peerReady };
  }

  public setRemoteCursor(cursor: LattePeerCursor | null): void {
    if (!this.open) return;
    if (this.remoteCursorFadeTimer !== null) {
      window.clearTimeout(this.remoteCursorFadeTimer);
      this.remoteCursorFadeTimer = null;
    }
    if (!cursor) {
      this.remoteCursor = null;
      this.redrawComposite(true);
      return;
    }
    const safeBrush: BrushMode = cursor.brush === 'cocoa' ? 'cocoa' : 'foam';
    const safeColor = sanitizeHexColor(cursor.color);
    this.remoteCursor = {
      x: Math.max(0, Math.min(1, cursor.x)),
      y: Math.max(0, Math.min(1, cursor.y)),
      brush: safeBrush,
      drawing: Boolean(cursor.drawing),
      ...(safeColor ? { color: safeColor } : {}),
    };
    this.remoteCursorUpdatedAt = performance.now();
    this.redrawComposite(true);
    this.remoteCursorFadeTimer = window.setTimeout(() => {
      this.remoteCursorFadeTimer = null;
      if (this.open && this.remoteCursor && performance.now() - this.remoteCursorUpdatedAt >= 3200) {
        this.remoteCursor = null;
        this.redrawComposite(true);
      }
    }, 3400);
  }

  public applyRemoteStrokeStep(step: LatteArtStrokeStep): void {
    this.applyRemoteStroke(step.brush, step.pts, step.color, step.strokeId);
  }

  public applyRemoteStroke(
    brush: LatteBrushMode,
    pts: number[],
    color?: string,
    strokeId?: string,
  ): void {
    if (!this.open || !this.currentDrink || pts.length < 2) return;
    const cleanId = typeof strokeId === 'string' && strokeId.trim() ? strokeId.trim() : '';
    if (cleanId && this.undoneRemoteStrokeIds.has(cleanId)) {
      return;
    }

    const s = this.canvasSize;
    const safeBrush: BrushMode = brush === 'cocoa' ? 'cocoa' : 'foam';
    const resolvedColor =
      sanitizeHexColor(color) ?? (safeBrush === 'cocoa' ? DEFAULT_ETCH_COLOR : DEFAULT_FOAM_COLOR);

    // Extract normalized points and record/merge into deterministic stroke history
    const normPts: Array<[number, number]> = [];
    for (let i = 0; i + 1 < pts.length; i += 2) {
      normPts.push([
        Math.max(0, Math.min(1, pts[i])),
        Math.max(0, Math.min(1, pts[i + 1])),
      ]);
    }
    if (normPts.length === 0) return;

    let entry: Extract<LatteStrokeHistoryEntry, { kind: 'stroke' }> | undefined;
    if (cleanId) {
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        const candidate = this.strokes[i];
        if (candidate.kind === 'stroke' && candidate.owner === 'remote' && candidate.id === cleanId) {
          entry = candidate;
          break;
        }
      }
    } else if (this.strokes.length > 0) {
      const tail = this.strokes[this.strokes.length - 1];
      if (
        tail.kind === 'stroke' &&
        tail.owner === 'remote' &&
        tail.mode === safeBrush &&
        tail.color === resolvedColor &&
        tail.points.length > 0
      ) {
        const tailLast = tail.points[tail.points.length - 1];
        if (Math.hypot(tailLast[0] - normPts[0][0], tailLast[1] - normPts[0][1]) <= 0.004) {
          entry = tail;
        }
      }
    }

    if (entry) {
      const lastRecorded = entry.points[entry.points.length - 1];
      const startIdx =
        lastRecorded &&
        Math.hypot(lastRecorded[0] - normPts[0][0], lastRecorded[1] - normPts[0][1]) <= 0.0015
          ? 1
          : 0;
      for (let i = startIdx; i < normPts.length; i++) {
        entry.points.push(normPts[i]);
      }
    } else {
      const assignedId = cleanId || `r-${Date.now().toString(36)}-${++this.strokeSeq}`;
      this.strokes.push({
        kind: 'stroke',
        id: assignedId,
        owner: 'remote',
        mode: safeBrush,
        color: resolvedColor,
        points: normPts.slice(),
      });
    }

    // Pairwise polyline segments: [x0, y0, x1, y1, ...] (or single dot [x0, y0])
    let prevX = normPts[0][0] * s;
    let prevY = normPts[0][1] * s;
    if (normPts.length === 1) {
      this.paintSegmentOnUserLayer(
        { x: prevX, y: prevY },
        { x: prevX, y: prevY },
        safeBrush,
        resolvedColor,
        true,
      );
    } else {
      for (let i = 1; i < normPts.length; i++) {
        const nx = normPts[i][0] * s;
        const ny = normPts[i][1] * s;
        this.paintSegmentOnUserLayer(
          { x: prevX, y: prevY },
          { x: nx, y: ny },
          safeBrush,
          resolvedColor,
          i === 1,
        );
        prevX = nx;
        prevY = ny;
      }
    }

    this.hasUserStrokes = this.strokes.length > 0;
    // Keep remote peer's brush cursor snapped smoothly to the tip of their stroke with exact color!
    this.setRemoteCursor({
      x: prevX / s,
      y: prevY / s,
      brush: safeBrush,
      drawing: true,
      color: resolvedColor,
    });
    this.callbacks.onArtUpdated?.();
  }

  public applyRemoteTemplate(strokeId?: string): void {
    if (!this.open) return;
    const cleanId = typeof strokeId === 'string' && strokeId.trim() ? strokeId.trim() : '';
    if (cleanId && this.undoneRemoteStrokeIds.has(cleanId)) {
      return;
    }
    this.stampSignatureTemplate(false, cleanId || undefined);
  }

  public applyRemoteClear(): void {
    if (!this.open) return;
    this.clearUserLayer(false);
  }

  public applyRemoteUndoStroke(strokeId?: string): boolean {
    if (!this.open) return false;
    const cleanId = typeof strokeId === 'string' && strokeId.trim() ? strokeId.trim() : '';
    if (cleanId) {
      this.undoneRemoteStrokeIds.add(cleanId);
    }

    let removeIdx = -1;
    if (cleanId) {
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        if (this.strokes[i].owner === 'remote' && this.strokes[i].id === cleanId) {
          removeIdx = i;
          break;
        }
      }
    }
    if (!cleanId && removeIdx === -1) {
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        if (this.strokes[i].owner === 'remote') {
          removeIdx = i;
          break;
        }
      }
    }
    if (removeIdx === -1) return false;

    this.strokes.splice(removeIdx, 1);
    if (this.isCoopEnabled()) {
      this.clearCommitTimer();
      this.peerReady = false;
      this.syncReadyUi();
    }
    this.replayAllStrokes();
    this.callbacks.onArtUpdated?.();
    return true;
  }

  public undoLastLocalStroke(): boolean {
    if (!this.open) return false;
    // Finish any in-progress drag & flush pending local stroke chunks cleanly before popping
    if (this.drawing) {
      this.drawing = false;
      this.lastPt = null;
      this.activeLocalStroke = null;
    }
    this.flushPendingStroke();

    let removeIdx = -1;
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      if (this.strokes[i].owner === 'local') {
        removeIdx = i;
        break;
      }
    }
    if (removeIdx === -1) {
      this.syncUndoBtnState();
      return false;
    }

    const [removed] = this.strokes.splice(removeIdx, 1);
    if (this.isCoopEnabled() && this.localReady) {
      this.setLocalReady(false, true);
    }
    this.replayAllStrokes();
    this.callbacks.coop?.onUndoStroke?.(removed.id);
    this.callbacks.onUndoStroke?.(removed.id);
    this.callbacks.onArtUpdated?.();
    return true;
  }

  public forceFinishFromRemote(): void {
    if (!this.open) return;
    this.clearCommitTimer();
    this.finishAndEmit();
  }

  public exportCurrentArtCanvas(): HTMLCanvasElement | null {
    const dr = this.currentDrink;
    if (!dr) return null;
    const out = document.createElement('canvas');
    out.width = 512;
    out.height = 512;
    const octx = out.getContext('2d')!;
    if (!this.hasUserStrokes && dr.latteArt) {
      drawSignatureLatteArt(octx, 512, dr.latteArt, {
        liquidHex: dr.liquidHex,
        foamHex: dr.foamHex,
        progress: 1,
        includeBaseDisc: true,
      });
    } else {
      const bg = octx.createRadialGradient(256, 256, 24, 256, 256, 256);
      bg.addColorStop(0, dr.liquidHex);
      bg.addColorStop(0.76, dr.liquidHex);
      bg.addColorStop(1, '#3a2011');
      octx.fillStyle = bg;
      octx.beginPath();
      octx.arc(256, 256, 256, 0, Math.PI * 2);
      octx.fill();
      octx.drawImage(this.userLayer, 0, 0, 512, 512);
    }
    return out;
  }

  private clearCommitTimer(): void {
    if (this.commitTimer !== null) {
      window.clearTimeout(this.commitTimer);
      this.commitTimer = null;
    }
  }

  private flushPendingStroke(): void {
    if (this.strokeFlushTimer !== null) {
      window.clearTimeout(this.strokeFlushTimer);
      this.strokeFlushTimer = null;
    }
    if (this.pendingStrokePts.length < 2) {
      this.pendingStrokePts.length = 0;
      return;
    }
    const pts = this.pendingStrokePts.slice();
    const brush = this.pendingStrokeBrush;
    const color = this.pendingStrokeColor;
    const strokeId = this.pendingStrokeId || undefined;
    this.pendingStrokePts.length = 0;
    const step: LatteArtStrokeStep = {
      brush,
      pts,
      color,
      ...(strokeId ? { strokeId } : {}),
    };
    this.callbacks.coop?.onLocalStroke?.(brush, pts, color, strokeId);
    this.callbacks.coop?.onStrokeStep?.(step);
    this.callbacks.onStrokeStep?.(step);
  }

  private queueStrokePoint(
    fromPt: { x: number; y: number },
    toPt: { x: number; y: number },
    brush: BrushMode,
    color: string,
    strokeId: string,
  ): void {
    if (!this.isCoopEnabled() && !this.callbacks.onStrokeStep) return;
    const r3 = (v: number) => Math.round(Math.max(0, Math.min(1, v / this.canvasSize)) * 1000) / 1000;
    if (
      this.pendingStrokePts.length > 0 &&
      (this.pendingStrokeBrush !== brush ||
        this.pendingStrokeColor !== color ||
        this.pendingStrokeId !== strokeId)
    ) {
      this.flushPendingStroke();
    }
    this.pendingStrokeBrush = brush;
    this.pendingStrokeColor = color;
    this.pendingStrokeId = strokeId;
    if (this.pendingStrokePts.length === 0) {
      this.pendingStrokePts.push(r3(fromPt.x), r3(fromPt.y));
    }
    this.pendingStrokePts.push(r3(toPt.x), r3(toPt.y));
    if (this.pendingStrokePts.length >= 16) {
      this.flushPendingStroke();
    } else if (this.strokeFlushTimer === null) {
      this.strokeFlushTimer = window.setTimeout(() => this.flushPendingStroke(), 38);
    }
  }

  private emitLocalCursor(pt: { x: number; y: number } | null, drawing: boolean, force = false): void {
    if (!this.isCoopEnabled()) return;
    const now = performance.now();
    if (!force && now - this.lastCursorEmitMs < 48) return;
    this.lastCursorEmitMs = now;
    if (!pt) {
      this.callbacks.coop?.onLocalCursor?.(null);
      return;
    }
    const r3 = (v: number) => Math.round(Math.max(0, Math.min(1, v / this.canvasSize)) * 1000) / 1000;
    this.callbacks.coop?.onLocalCursor?.({
      x: r3(pt.x),
      y: r3(pt.y),
      brush: this.brush,
      drawing,
      color: this.getActiveStrokeColor(this.brush),
    });
  }

  private syncSwatchSelectionUi(): void {
    const highlightedHex = this.selectedColor
      ? this.selectedColor.toLowerCase()
      : this.brush === 'cocoa'
        ? '#4e2a17'
        : '#fff8ee';
    for (const [hex, btn] of this.swatchBtns.entries()) {
      const active = hex === highlightedHex;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  private static isMacPlatform(): boolean {
    if (typeof navigator === 'undefined') return false;
    const plat = `${navigator.platform || ''} ${navigator.userAgent || ''}`;
    return /mac|darwin|iphone|ipad/i.test(plat);
  }

  private static getUndoShortcutLabel(): string {
    return LatteArtStudioOverlay.isMacPlatform() ? '⌘Z' : 'Ctrl+Z';
  }

  private syncUndoBtnState(): void {
    if (!this.undoBtn) return;
    const zh = getActiveLocale().toLowerCase().startsWith('zh');
    const shortcut = LatteArtStudioOverlay.getUndoShortcutLabel();
    const hasLocal = this.strokes.some((entry) => entry.owner === 'local');
    this.undoBtn.disabled = !hasLocal;
    this.undoBtn.title = hasLocal
      ? zh
        ? `撤销自己上一笔（${shortcut}）`
        : `Undo your last stroke (${shortcut})`
      : zh
        ? '暂无可撤销的本地笔画'
        : 'No local strokes to undo';
  }

  private buildDom(): void {
    this.hostEl.innerHTML = '';

    const card = document.createElement('div');
    card.className = 'kc-latte-studio-card';

    // Header
    const head = document.createElement('div');
    head.className = 'kc-latte-head';
    const title = document.createElement('span');
    title.className = 'kc-latte-title';
    this.titleEl = title;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'kc-latte-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.close(false);
    });
    this.closeBtnEl = closeBtn;
    head.append(title, closeBtn);

    // Compact Co-op Dual-Ready Status Strip (only visible when coop.enabled)
    const coopBar = document.createElement('div');
    coopBar.className = 'kc-latte-coop-bar';
    coopBar.dataset.role = 'latte-coop-bar';
    if (!this.isCoopEnabled()) {
      coopBar.style.display = 'none';
    }
    const localBadge = document.createElement('span');
    localBadge.className = 'kc-latte-coop-pill';
    localBadge.dataset.role = 'latte-local-ready';
    const peerBadge = document.createElement('span');
    peerBadge.className = 'kc-latte-coop-pill';
    peerBadge.dataset.role = 'latte-peer-ready';
    const countBadge = document.createElement('span');
    countBadge.className = 'kc-latte-coop-count';
    countBadge.dataset.role = 'latte-ready-count';
    coopBar.append(localBadge, peerBadge, countBadge);
    this.coopBarEl = coopBar;
    this.localReadyBadgeEl = localBadge;
    this.peerReadyBadgeEl = peerBadge;
    this.readyCountBadgeEl = countBadge;

    // Big Ceramic Top-Down Cup Rim + Interactive Canvas
    const cupWrap = document.createElement('div');
    cupWrap.className = 'kc-latte-cup-wrap';
    const cupRim = document.createElement('div');
    cupRim.className = 'kc-latte-cup-rim';

    const canvas = document.createElement('canvas');
    canvas.className = 'kc-latte-canvas';
    canvas.width = this.canvasSize;
    canvas.height = this.canvasSize;
    this.canvasEl = canvas;
    this.ctx = canvas.getContext('2d')!;

    this.userLayer = document.createElement('canvas');
    this.userLayer.width = this.canvasSize;
    this.userLayer.height = this.canvasSize;
    this.userCtx = this.userLayer.getContext('2d')!;

    cupRim.appendChild(canvas);
    const cupHandle = document.createElement('div');
    cupHandle.className = 'kc-latte-cup-handle';
    cupWrap.append(cupRim, cupHandle);

    // Gentle hint text
    const hint = document.createElement('span');
    hint.className = 'kc-latte-hint';
    this.hintEl = hint;

    // Sleek Compact Latte Color Swatch Bar (right above bottom action buttons!)
    const paletteBar = document.createElement('div');
    paletteBar.className = 'kc-latte-palette';
    paletteBar.dataset.role = 'latte-palette';
    this.swatchBtns.clear();
    for (const swatch of LATTE_COLOR_PALETTE) {
      const swBtn = document.createElement('button');
      swBtn.type = 'button';
      swBtn.className = 'kc-latte-swatch';
      swBtn.style.backgroundColor = swatch.hex;
      swBtn.dataset.latteColor = swatch.hex;
      swBtn.title = `${swatch.label} (${swatch.hex})`;
      swBtn.setAttribute('aria-label', swatch.label);
      swBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.selectedColor = swatch.hex.toLowerCase();
        this.syncSwatchSelectionUi();
      });
      this.swatchBtns.set(swatch.hex.toLowerCase(), swBtn);
      paletteBar.appendChild(swBtn);
    }
    this.paletteBarEl = paletteBar;
    this.syncSwatchSelectionUi();

    // Tool Row
    const tools = document.createElement('div');
    tools.className = 'kc-latte-tools';

    const foamBtn = document.createElement('button');
    foamBtn.type = 'button';
    foamBtn.className = 'kc-latte-tool-btn active';
    foamBtn.dataset.latteTool = 'foam';
    foamBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.setBrush('foam');
    });
    this.foamBtn = foamBtn;

    const cocoaBtn = document.createElement('button');
    cocoaBtn.type = 'button';
    cocoaBtn.className = 'kc-latte-tool-btn';
    cocoaBtn.dataset.latteTool = 'cocoa';
    cocoaBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.setBrush('cocoa');
    });
    this.cocoaBtn = cocoaBtn;

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'kc-latte-tool-btn';
    autoBtn.dataset.latteTool = 'template';
    autoBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.stampSignatureTemplate(true);
    });
    this.autoBtn = autoBtn;

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'kc-latte-tool-btn';
    undoBtn.dataset.latteTool = 'undo';
    undoBtn.disabled = true;
    undoBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.undoLastLocalStroke();
    });
    this.undoBtn = undoBtn;

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'kc-latte-tool-btn';
    clearBtn.dataset.latteTool = 'clear';
    clearBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.clearUserLayer(true);
    });
    this.clearBtn = clearBtn;

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'kc-latte-done-btn';
    doneBtn.dataset.latteTool = 'done';
    doneBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (this.isCoopEnabled()) {
        this.flushPendingStroke();
        this.setLocalReady(!this.localReady, true);
      } else {
        this.finishAndEmit();
      }
    });
    this.doneBtn = doneBtn;
    this.syncLocaleLabels();

    tools.append(foamBtn, cocoaBtn, autoBtn, undoBtn, clearBtn, doneBtn);
    card.append(head, coopBar, cupWrap, hint, paletteBar, tools);
    this.hostEl.appendChild(card);

    // Prevent clicks inside card from propagating to desktop canvas
    card.addEventListener('pointerdown', (ev) => ev.stopPropagation());

    // Smooth pointer drawing handlers on the zoomed-in coffee cup
    const getCanvasPt = (ev: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = ((ev.clientX - rect.left) / Math.max(1, rect.width)) * this.canvasSize;
      const y = ((ev.clientY - rect.top) / Math.max(1, rect.height)) * this.canvasSize;
      return { x, y };
    };

    const toNormPt = (pt: { x: number; y: number }): [number, number] => [
      Math.round(Math.max(0, Math.min(1, pt.x / this.canvasSize)) * 1000) / 1000,
      Math.round(Math.max(0, Math.min(1, pt.y / this.canvasSize)) * 1000) / 1000,
    ];

    canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 || !this.open) return;
      ev.stopPropagation();
      try {
        canvas.setPointerCapture(ev.pointerId);
      } catch {
        // Safari/WebKit or synthetic pointer events may reject setPointerCapture
      }
      if (this.isCoopEnabled() && this.localReady) {
        // Resuming drawing automatically un-readies local user so they won't accidentally serve mid-stroke!
        this.setLocalReady(false, true);
      }
      this.drawing = true;
      const pt = getCanvasPt(ev);
      const activeColor = this.getActiveStrokeColor(this.brush);
      const strokeId = this.nextLocalStrokeId();
      const entry: Extract<LatteStrokeHistoryEntry, { kind: 'stroke' }> = {
        kind: 'stroke',
        id: strokeId,
        owner: 'local',
        mode: this.brush,
        color: activeColor,
        points: [toNormPt(pt)],
      };
      this.strokes.push(entry);
      this.activeLocalStroke = entry;
      this.lastPt = pt;
      this.paintSegmentOnUserLayer(pt, pt, this.brush, activeColor, true);
      this.queueStrokePoint(pt, pt, this.brush, activeColor, strokeId);
      this.emitLocalCursor(pt, true, true);
      this.syncUndoBtnState();
      this.redrawComposite(true);
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!this.open) return;
      const pt = getCanvasPt(ev);
      if (this.drawing && this.lastPt && this.activeLocalStroke) {
        ev.stopPropagation();
        const activeColor = this.activeLocalStroke.color;
        const activeMode = this.activeLocalStroke.mode;
        const norm = toNormPt(pt);
        const ptsArr = this.activeLocalStroke.points;
        const prevNorm = ptsArr[ptsArr.length - 1];
        if (!prevNorm || Math.hypot(norm[0] - prevNorm[0], norm[1] - prevNorm[1]) >= 0.0015) {
          ptsArr.push(norm);
        }
        this.paintSegmentOnUserLayer(this.lastPt, pt, activeMode, activeColor, true);
        this.queueStrokePoint(this.lastPt, pt, activeMode, activeColor, this.activeLocalStroke.id);
        this.lastPt = pt;
        this.emitLocalCursor(pt, true, false);
        this.redrawComposite(true);
      } else if (this.isCoopEnabled()) {
        // Broadcast gentle live hover brush position so peer can see where you're aiming!
        this.emitLocalCursor(pt, false, false);
      }
    });

    const endDraw = (ev: PointerEvent) => {
      if (!this.drawing) return;
      this.drawing = false;
      const endPt = this.lastPt;
      this.lastPt = null;
      this.activeLocalStroke = null;
      this.flushPendingStroke();
      if (endPt) {
        this.emitLocalCursor(endPt, false, true);
      }
      this.callbacks.onArtUpdated?.();
      try {
        canvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
    };
    canvas.addEventListener('pointerup', endDraw);
    canvas.addEventListener('pointercancel', endDraw);
    canvas.addEventListener('pointerleave', () => {
      if (!this.drawing && this.open && this.isCoopEnabled()) {
        this.emitLocalCursor(null, false, true);
      }
    });
  }

  private setBrush(mode: BrushMode): void {
    this.brush = mode;
    this.foamBtn.classList.toggle('active', mode === 'foam');
    this.cocoaBtn.classList.toggle('active', mode === 'cocoa');
    this.syncSwatchSelectionUi();
  }

  public refreshLocale(): void {
    this.syncLocaleLabels();
    if (this.open && this.currentDrink) {
      const zh = getActiveLocale().toLowerCase().startsWith('zh');
      const drink = this.currentDrink;
      const prefix = this.isCoopEnabled() ? (zh ? '🎨 双人同画 · ' : '🎨 Co-op · ') : '🎨 ';
      this.titleEl.textContent = zh
        ? `${prefix}${drink.emoji} ${drink.zhName} · ${drink.latteArtZh || '自由拉花'}`
        : `${prefix}${drink.emoji} ${drink.enName} · ${drink.latteArtEn || 'Free Art'}`;
      if (!this.isCoopEnabled()) {
        const shortcut = LatteArtStudioOverlay.getUndoShortcutLabel();
        this.hintEl.textContent = zh
          ? `可选色倒奶泡 / 雕花，${shortcut} 撤销上一笔，画完点「出杯」印到 3D 杯子！`
          : `Pick colors for foam/cocoa art, ${shortcut} to undo, then click Serve to print it onto the 3D mug!`;
      }
      this.syncReadyUi();
    }
  }

  private syncLocaleLabels(): void {
    const zh = getActiveLocale().toLowerCase().startsWith('zh');
    const makeBtnLabel = (ico: string, text: string) =>
      `<span class="kc-latte-btn-ico" aria-hidden="true">${ico}</span><span class="kc-latte-btn-txt">${text}</span>`;
    this.closeBtnEl.title = zh ? '返回吧台' : 'Back to counter';
    this.foamBtn.innerHTML = makeBtnLabel('🥛', zh ? '奶泡' : 'Foam');
    this.cocoaBtn.innerHTML = makeBtnLabel('🍫', zh ? '雕花' : 'Cocoa');
    this.autoBtn.innerHTML = makeBtnLabel('✨', zh ? '帮我拉' : 'Auto');
    this.autoBtn.title = zh ? '一键示范拉出招牌图案' : 'Stamp signature latte art';
    this.undoBtn.innerHTML = makeBtnLabel('↩', zh ? '撤销' : 'Undo');
    this.clearBtn.innerHTML = makeBtnLabel('🧹', zh ? '重来' : 'Clear');
    this.doneBtn.innerHTML = makeBtnLabel('✅', zh ? '出杯' : 'Serve');
    for (const swatch of LATTE_COLOR_PALETTE) {
      const btn = this.swatchBtns.get(swatch.hex.toLowerCase());
      if (!btn) continue;
      const label = zh ? swatch.label : swatch.enLabel || swatch.label;
      btn.title = `${label} (${swatch.hex})`;
      btn.setAttribute('aria-label', label);
    }
    this.syncUndoBtnState();
  }

  private syncReadyUi(): void {
    const zh = getActiveLocale().toLowerCase().startsWith('zh');
    const isCoop = this.isCoopEnabled();
    this.coopBarEl.style.display = isCoop ? 'flex' : 'none';
    if (!isCoop) {
      this.doneBtn.classList.remove('is-waiting', 'is-peer-ready', 'is-both-ready');
      this.doneBtn.innerHTML = `<span class="kc-latte-btn-ico" aria-hidden="true">✅</span><span class="kc-latte-btn-txt">${zh ? '出杯' : 'Serve'}</span>`;
      return;
    }

    const readyCount = (this.localReady ? 1 : 0) + (this.peerReady ? 1 : 0);
    this.localReadyBadgeEl.textContent = zh
      ? this.localReady
        ? '你 · ✅ 已出杯'
        : '你 · 🎨 正在画'
      : this.localReady
        ? 'You · ✅ Ready'
        : 'You · 🎨 Drawing';
    this.localReadyBadgeEl.classList.toggle('is-ready', this.localReady);

    const shortPeer = this.peerName.slice(0, 6);
    this.peerReadyBadgeEl.textContent = zh
      ? this.peerReady
        ? `${shortPeer} · ✅ 已出杯`
        : `${shortPeer} · 🎨 正在画`
      : this.peerReady
        ? `${shortPeer} · ✅ Ready`
        : `${shortPeer} · 🎨 Drawing`;
    this.peerReadyBadgeEl.classList.toggle('is-ready', this.peerReady);

    this.readyCountBadgeEl.textContent = `${readyCount}/2`;
    this.readyCountBadgeEl.classList.toggle('is-done', readyCount === 2);

    this.doneBtn.classList.remove('is-waiting', 'is-peer-ready', 'is-both-ready');
    if (this.localReady && this.peerReady) {
      this.doneBtn.classList.add('is-both-ready');
      this.doneBtn.innerHTML = `<span class="kc-latte-btn-ico" aria-hidden="true">🎉</span><span class="kc-latte-btn-txt">${zh ? '一起出杯!' : 'Serve!'}</span>`;
      this.hintEl.textContent = zh
        ? '🎉 双方都点出杯啦！正在把共同拉花印到 3D 咖啡杯…'
        : '🎉 Both ready! Printing your co-op latte art onto the 3D mug…';
    } else if (this.localReady) {
      this.doneBtn.classList.add('is-waiting');
      this.doneBtn.innerHTML = `<span class="kc-latte-btn-ico" aria-hidden="true">⏳</span><span class="kc-latte-btn-txt">${zh ? '等对方 1/2' : 'Waiting 1/2'}</span>`;
      this.hintEl.textContent = zh
        ? `已确认出杯！等 ${shortPeer} 也点「出杯」就一起端上桌（再点可取消）`
        : `Ready! Waiting for ${shortPeer} to click Serve (click again to cancel)`;
    } else if (this.peerReady) {
      this.doneBtn.classList.add('is-peer-ready');
      this.doneBtn.innerHTML = `<span class="kc-latte-btn-ico" aria-hidden="true">✅</span><span class="kc-latte-btn-txt">${zh ? '点我出杯!' : 'Serve Now!'}</span>`;
      this.hintEl.textContent = zh
        ? `✨ ${shortPeer} 已经画好点出杯啦！你画完点「点我出杯」一起上杯~`
        : `✨ ${shortPeer} is ready! Click Serve Now when you finish~`;
    } else {
      const shortcut = LatteArtStudioOverlay.getUndoShortcutLabel();
      this.doneBtn.innerHTML = `<span class="kc-latte-btn-ico" aria-hidden="true">✅</span><span class="kc-latte-btn-txt">${zh ? '出杯' : 'Serve'}</span>`;
      this.hintEl.textContent = zh
        ? `双方可同时选色倒奶泡 / 雕花（${shortcut} 撤销自己笔画） · 都点「出杯」一起上桌！`
        : `Pick colors to draw foam/cocoa together (${shortcut} undoes your strokes) · Both click Serve!`;
    }
  }

  private checkDualReadyCommit(): void {
    if (!this.open || !this.isCoopEnabled()) return;
    if (this.localReady && this.peerReady) {
      if (this.commitTimer === null) {
        this.flushPendingStroke();
        this.commitTimer = window.setTimeout(() => {
          this.commitTimer = null;
          if (this.open && this.localReady && this.peerReady) {
            this.finishAndEmit();
          }
        }, 220);
      }
    } else {
      this.clearCommitTimer();
    }
  }

  public show(drink: CafeDrinkSpec): void {
    this.currentDrink = drink;
    this.open = true;
    this.drawing = false;
    this.hasUserStrokes = false;
    this.lastPt = null;
    this.activeLocalStroke = null;
    this.strokes.length = 0;
    this.undoneRemoteStrokeIds.clear();
    this.selectedColor = null;
    this.localReady = false;
    this.peerReady = false;
    this.remoteCursor = null;
    this.pendingStrokePts.length = 0;
    this.pendingStrokeId = '';
    this.clearCommitTimer();
    if (this.strokeFlushTimer !== null) {
      window.clearTimeout(this.strokeFlushTimer);
      this.strokeFlushTimer = null;
    }
    if (this.remoteCursorFadeTimer !== null) {
      window.clearTimeout(this.remoteCursorFadeTimer);
      this.remoteCursorFadeTimer = null;
    }
    this.setBrush('foam');
    this.syncLocaleLabels();
    this.userCtx.clearRect(0, 0, this.canvasSize, this.canvasSize);
    window.removeEventListener('keydown', this.onWindowKeyDown);
    window.addEventListener('keydown', this.onWindowKeyDown);

    const zh = getActiveLocale().toLowerCase().startsWith('zh');
    const prefix = this.isCoopEnabled() ? (zh ? '🎨 双人同画 · ' : '🎨 Co-op · ') : '🎨 ';
    this.titleEl.textContent = zh
      ? `${prefix}${drink.emoji} ${drink.zhName} · ${drink.latteArtZh || '自由拉花'}`
      : `${prefix}${drink.emoji} ${drink.enName} · ${drink.latteArtEn || 'Free Art'}`;
    if (!this.isCoopEnabled()) {
      const shortcut = LatteArtStudioOverlay.getUndoShortcutLabel();
      this.hintEl.textContent = zh
        ? `可选色倒奶泡 / 雕花，${shortcut} 撤销上一笔，画完点「出杯」印到 3D 杯子！`
        : `Pick colors for foam/cocoa art, ${shortcut} to undo, then click Serve to print it onto the 3D mug!`;
    }
    this.syncReadyUi();
    void this.paletteBarEl;

    this.redrawComposite(true);
    this.hostEl.classList.remove('hidden');
  }

  public close(silent = true): void {
    if (!this.open) return;
    window.removeEventListener('keydown', this.onWindowKeyDown);
    this.flushPendingStroke();
    this.emitLocalCursor(null, false, true);
    this.clearCommitTimer();
    if (this.remoteCursorFadeTimer !== null) {
      window.clearTimeout(this.remoteCursorFadeTimer);
      this.remoteCursorFadeTimer = null;
    }
    this.open = false;
    this.drawing = false;
    this.activeLocalStroke = null;
    this.localReady = false;
    this.peerReady = false;
    this.remoteCursor = null;
    this.hostEl.classList.add('hidden');
    if (!silent) {
      this.callbacks.onCancel();
    }
  }

  private clearUserLayer(emitToPeer: boolean): void {
    this.strokes.length = 0;
    this.activeLocalStroke = null;
    this.undoneRemoteStrokeIds.clear();
    this.pendingStrokePts.length = 0;
    if (this.strokeFlushTimer !== null) {
      window.clearTimeout(this.strokeFlushTimer);
      this.strokeFlushTimer = null;
    }
    this.userCtx.clearRect(0, 0, this.canvasSize, this.canvasSize);
    this.hasUserStrokes = false;
    this.syncUndoBtnState();
    if (this.isCoopEnabled()) {
      this.clearCommitTimer();
      this.localReady = false;
      this.peerReady = false;
      this.syncReadyUi();
      if (emitToPeer) {
        this.callbacks.coop?.onLocalClear?.();
      }
    }
    this.redrawComposite(true);
    this.callbacks.onArtUpdated?.();
  }

  private paintTemplateOnUserLayer(dr: CafeDrinkSpec): void {
    if (!dr.latteArt) return;
    const ctx = this.userCtx;
    const r = this.canvasSize * 0.48;
    const cx = this.canvasSize * 0.5;
    const cy = this.canvasSize * 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    drawSignatureLatteArt(ctx, this.canvasSize, dr.latteArt, {
      liquidHex: dr.liquidHex,
      foamHex: dr.foamHex,
      progress: 1,
      includeBaseDisc: false,
    });
    ctx.restore();
  }

  private stampSignatureTemplate(emitToPeer: boolean, remoteStrokeId?: string): void {
    const dr = this.currentDrink;
    if (!dr || !dr.latteArt) return;
    const strokeId = emitToPeer
      ? this.nextLocalStrokeId()
      : remoteStrokeId || `r-tpl-${Date.now().toString(36)}-${++this.strokeSeq}`;
    this.strokes.push({
      kind: 'template',
      id: strokeId,
      owner: emitToPeer ? 'local' : 'remote',
    });
    this.paintTemplateOnUserLayer(dr);
    this.hasUserStrokes = true;
    this.syncUndoBtnState();
    this.callbacks.onStrokeSound();
    if (this.isCoopEnabled()) {
      this.clearCommitTimer();
      if (emitToPeer) {
        this.setLocalReady(false, true);
        this.flushPendingStroke();
        this.callbacks.coop?.onLocalTemplate?.(strokeId);
      } else {
        this.peerReady = false;
        this.syncReadyUi();
      }
    }
    this.redrawComposite(true);
    this.callbacks.onArtUpdated?.();
  }

  private replayAllStrokes(): void {
    const dr = this.currentDrink;
    this.userCtx.clearRect(0, 0, this.canvasSize, this.canvasSize);
    if (!dr) {
      this.hasUserStrokes = false;
      this.syncUndoBtnState();
      return;
    }
    const s = this.canvasSize;
    for (const entry of this.strokes) {
      if (entry.kind === 'template') {
        this.paintTemplateOnUserLayer(dr);
        continue;
      }
      const pts = entry.points;
      if (pts.length === 0) continue;
      if (pts.length === 1) {
        const p0 = { x: pts[0][0] * s, y: pts[0][1] * s };
        this.paintSegmentOnUserLayer(p0, p0, entry.mode, entry.color, false);
      } else {
        for (let i = 1; i < pts.length; i++) {
          const a = { x: pts[i - 1][0] * s, y: pts[i - 1][1] * s };
          const b = { x: pts[i][0] * s, y: pts[i][1] * s };
          this.paintSegmentOnUserLayer(a, b, entry.mode, entry.color, false);
        }
      }
    }
    this.hasUserStrokes = this.strokes.length > 0;
    this.syncUndoBtnState();
    this.redrawComposite(true);
  }

  private paintSegmentOnUserLayer(
    a: { x: number; y: number },
    b: { x: number; y: number },
    brush: BrushMode,
    color: string,
    allowSound: boolean,
  ): void {
    const dr = this.currentDrink;
    if (!dr) return;
    const ctx = this.userCtx;
    const r = this.canvasSize * 0.46;
    const cx = this.canvasSize * 0.5;
    const cy = this.canvasSize * 0.5;
    const safeColor =
      sanitizeHexColor(color) ?? (brush === 'cocoa' ? DEFAULT_ETCH_COLOR : DEFAULT_FOAM_COLOR);
    // Clip cleanly inside circular cup surface
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (brush === 'foam') {
      // Soft outer creamy halo tinted with chosen color
      ctx.strokeStyle = hexToRgba(safeColor, 0.34);
      ctx.lineWidth = 28;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      // Velvety silky milk foam core tinted with chosen color
      ctx.strokeStyle = safeColor;
      ctx.lineWidth = 17;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    } else {
      // Crisp carving needle tinted with chosen color
      ctx.strokeStyle = safeColor;
      ctx.lineWidth = 7.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();

    this.hasUserStrokes = true;
    if (allowSound) {
      const now = performance.now();
      if (now - this.lastSoundMs > 180) {
        this.lastSoundMs = now;
        this.callbacks.onStrokeSound();
      }
    }
  }

  private drawRemotePeerCursor(ctx: CanvasRenderingContext2D): void {
    const cur = this.remoteCursor;
    if (!cur) return;
    const s = this.canvasSize;
    const px = cur.x * s;
    const py = cur.y * s;
    const isFoam = cur.brush === 'foam';
    const r = isFoam ? (cur.drawing ? 12 : 9.5) : cur.drawing ? 7.5 : 6;
    const tipColor =
      sanitizeHexColor(cur.color) ?? (isFoam ? DEFAULT_FOAM_COLOR : DEFAULT_ETCH_COLOR);
    const tipIsLight = isLightHexColor(tipColor);

    ctx.save();
    // 1) Glowing brush tip ring tinted with peer's active color
    ctx.shadowColor = tipIsLight ? 'rgba(253, 224, 71, 0.85)' : hexToRgba(tipColor, 0.90);
    ctx.shadowBlur = cur.drawing ? 12 : 7;
    ctx.fillStyle = hexToRgba(tipColor, cur.drawing ? 0.92 : 0.64);
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = cur.drawing ? 2.6 : 2.0;
    ctx.strokeStyle = tipIsLight ? '#fde047' : '#fff8ee';
    ctx.stroke();

    // Inner bright pour center dot when peer is actively drawing
    if (cur.drawing) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = tipIsLight ? '#3b1d0d' : '#ffffff';
      ctx.beginPath();
      ctx.arc(px, py, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2) Crisp floating peer brush name badge + live color dot (auto-flips away from circular rim!)
    ctx.shadowBlur = 0;
    const tag = `${isFoam ? '🥛' : '🍫'} ${this.peerName.slice(0, 6)}`;
    ctx.font = '800 11px "Microsoft YaHei UI", system-ui, sans-serif';
    const textW = ctx.measureText(tag).width;
    const padX = 7;
    const dotSpace = 11;
    const bw = textW + padX * 2 + dotSpace;
    const bh = 20;
    const placeLeft = px > s * 0.56;
    const placeUp = py > s * 0.72;
    const bx = Math.max(12, Math.min(s - bw - 12, placeLeft ? px - r - bw - 6 : px + r + 6));
    const by = Math.max(12, Math.min(s - bh - 12, placeUp ? py - bh - 8 : py + 8));

    ctx.fillStyle = 'rgba(22, 13, 8, 0.90)';
    ctx.strokeStyle = cur.drawing ? '#fde047' : 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 1.4;
    const rad = 10;
    ctx.beginPath();
    ctx.moveTo(bx + rad, by);
    ctx.lineTo(bx + bw - rad, by);
    ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + rad);
    ctx.lineTo(bx + bw, by + bh - rad);
    ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - rad, by + bh);
    ctx.lineTo(bx + rad, by + bh);
    ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - rad);
    ctx.lineTo(bx, by + rad);
    ctx.quadraticCurveTo(bx, by, bx + rad, by);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Small active swatch dot inside peer cursor badge
    ctx.fillStyle = tipColor;
    ctx.strokeStyle = 'rgba(255, 250, 240, 0.75)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(bx + padX + 3.5, by + bh * 0.5, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fef3c7';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, bx + padX + dotSpace, by + bh * 0.5 + 0.5);
    ctx.restore();
  }

  private redrawComposite(showGuide: boolean): void {
    const dr = this.currentDrink;
    if (!dr) return;
    const s = this.canvasSize;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, s, s);

    // 1) Rich circular espresso / matcha / berry coffee base
    ctx.save();
    const cx = s * 0.5;
    const cy = s * 0.5;
    const bg = ctx.createRadialGradient(cx, cy, s * 0.05, cx, cy, s * 0.5);
    bg.addColorStop(0, dr.liquidHex);
    bg.addColorStop(0.76, dr.liquidHex);
    bg.addColorStop(1, '#3a2011');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, s * 0.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 2) Faint tracing guide for the drink's signature latte art (hidden on final export)
    if (showGuide && dr.latteArt && !this.hasUserStrokes) {
      drawSignatureLatteArt(ctx, s, dr.latteArt, {
        liquidHex: dr.liquidHex,
        foamHex: dr.foamHex,
        progress: 1,
        guideOnly: true,
        includeBaseDisc: false,
      });
    } else if (showGuide && dr.latteArt) {
      ctx.save();
      ctx.globalAlpha = 0.22;
      drawSignatureLatteArt(ctx, s, dr.latteArt, {
        liquidHex: dr.liquidHex,
        foamHex: dr.foamHex,
        progress: 1,
        guideOnly: true,
        includeBaseDisc: false,
      });
      ctx.restore();
    }

    // 3) Shared poured foam & chocolate art layer (both local & remote strokes!)
    ctx.drawImage(this.userLayer, 0, 0);

    // 4) Live remote peer brush cursor overlay (screen-only, never exported onto 3D cup!)
    if (showGuide && this.remoteCursor) {
      this.drawRemotePeerCursor(ctx);
    }
  }

  private finishAndEmit(): void {
    const out = this.exportCurrentArtCanvas();
    if (!out) return;
    window.removeEventListener('keydown', this.onWindowKeyDown);
    this.flushPendingStroke();
    this.emitLocalCursor(null, false, true);
    this.clearCommitTimer();
    if (this.remoteCursorFadeTimer !== null) {
      window.clearTimeout(this.remoteCursorFadeTimer);
      this.remoteCursorFadeTimer = null;
    }

    const drew = this.hasUserStrokes;
    this.open = false;
    this.drawing = false;
    this.activeLocalStroke = null;
    this.localReady = false;
    this.peerReady = false;
    this.remoteCursor = null;
    this.hostEl.classList.add('hidden');
    this.callbacks.onComplete(out, drew);
  }
}
