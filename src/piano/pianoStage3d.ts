import * as THREE from 'three';
import type { KuroCatEngine3D } from '../catEngine3d';
import type { CatSkinConfig } from '../catSkins';
import type { Character3DFrameState } from '../customCharacterTypes';
import { mix, smoothstep } from '../keyboard3d';
import { drawRoundRect } from '../roundRectCompat';
import {
  PIANO_KEYS,
  PIANO_WHITE_COUNT,
  type ClassicalPianoPerformance,
  type ClassicalPiece,
  type PianoFinishId,
} from './pianoAudio';
import { PianoNaiwa3D } from './pianoNaiwa3d';
import { cropCanvasOpaqueDataUrl } from './pianoResultPoster';
import {
  getLocalizedPieceComposer,
  getLocalizedPieceTitle,
  resolvePianoLocale,
} from './pianoPieceI18n';

// =============================================================================
// 3D Classical Concert Grand Piano Stage + Bespoke Cat Tailcoat
// 100% Standalone — zero coupling to fishing & zero edits to catEngine3d.ts!
// - Authentic 3-legged S-curve Concert Grand Piano strictly FACING the cat (-Z)
// - Propped open lid + brass prop stick + golden cast-iron harp + steel/copper strings
// - Brass 3-pedal lyre + tufted crimson velvet piano bench + sleek music desk
// - Tailored midnight-satin Tailcoat (crisp white dress shirt, wing collar, gold studs,
//   crimson velvet bowtie, satin peaked lapels with champagne piping, pocket square,
//   split coattails draping over the bench, and white French cuffs on both animated arms)
// - Classic concert 3/4 camera framing showing cat face, tuxedo, hands on keys,
//   open grand lid & harp, all 3 legs, and 3 brass pedals simultaneously!
// =============================================================================

interface SpringLike {
  x: number;
  v: number;
}

interface KuroCat3DInternals {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  catRoot: THREE.Group;
  headMount: THREE.Group;
  homePos: THREE.Vector3;
  camAnchor: THREE.Vector3;
  desk?: { deskGroup?: THREE.Group } | null;
  bend: { x: number; z: number; squash: number; bellySwell: number };
  headRot: { pitch: number; yaw: number; roll: number };
  eyes: Array<{
    s: -1 | 1;
    mesh: THREE.Mesh;
    mat: THREE.ShaderMaterial;
    closedArc: THREE.Mesh;
    squintSlit: THREE.Mesh;
    happyArc: THREE.Mesh;
    blush: THREE.Mesh;
  }>;
  ears: Array<{ group: THREE.Group; s: -1 | 1; tilt: number }>;
  blushMat: THREE.MeshBasicMaterial;
  arms: Array<{
    s: -1 | 1;
    limb: {
      update(
        point: (t: number, out: THREE.Vector3) => void,
        radius: (t: number) => number,
      ): void;
    };
    paw: THREE.Mesh;
    shoulderLocal: THREE.Vector3;
    shoulder: THREE.Vector3;
    c1: THREE.Vector3;
    c2: THREE.Vector3;
    hand: THREE.Vector3;
  }>;
  tailPhase: number;
  orbitAzimuthTarget: number;
  orbitElevTarget: number;
  sOrbitAz?: SpringLike;
  sOrbitEl?: SpringLike;
  renderScale: number;
  lastCamKey: string;
  lastInput: number;
  lastMouse?: number;
  elapsed: number;
  currentSkin?: CatSkinConfig | null;
  attachLocal(local: THREE.Vector3, out: THREE.Vector3): THREE.Vector3;
  deformCatBody(): void;
  placeHeadAndCollar(): void;
  setSeatedCatVisible?(visible: boolean): void;
  activeCustomAdapter?: {
    id?: string;
    root?: THREE.Group;
    setVisible(visible: boolean): void;
    isReady?(): boolean;
    update?(state: Character3DFrameState): void;
  } | null;
  catShadow?: THREE.Mesh;
  wakeRendering?: () => void;
}

interface KeyMesh3D {
  midi: number;
  isBlack: boolean;
  pivot: THREE.Group;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  worldX: number;
  worldZ: number;
  worldTopY: number;
}

interface PianoActionUnit3D {
  midi: number;
  isBass: boolean;
  stringMesh: THREE.Mesh;
  stringMat: THREE.MeshStandardMaterial;
  stringBasePos: THREE.Vector3;
  hammerPivot: THREE.Group;
  hammerHeadMat: THREE.MeshStandardMaterial;
  damperGroup: THREE.Group;
  damperBaseY: number;
  prevPressed: boolean;
  prevGlow: number;
  hammerHit: number;
  hammerHold: number;
  damperLift: number;
  vibeAmp: number;
  vibePhase: number;
  vibeFreq: number;
}

interface NoteSprite3D {
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  active: boolean;
  particleId: number;
}

interface DeformableMeshRef {
  geo: THREE.BufferGeometry;
  rest: Float32Array;
  cravatFlutter?: boolean; // Optional gentle Romantic silk ruffle sway for Chopin cravat
}

interface TuxedoAnchorRef {
  obj: THREE.Object3D;
  restPos: THREE.Vector3;
  restRotZ?: number;
}

interface DynamicSleeveRig {
  side: 'L' | 'R';
  group: THREE.Group;
  tubeGeo: THREE.BufferGeometry;
  shoulderCap: THREE.Mesh;
  cuffGroup: THREE.Group;
}

// Stage geometry constants (all grounded solidly on FLOOR_Y = 0.0!)
const FLOOR_Y = 0.0;
const BENCH_Z = -0.22;
const BENCH_TOP_Y = 0.42;
// Sit flush ON TOP of the velvet bench cushion (+0.004 clearance) so cat bottom never Z-fights the bench!
const CAT_BASE_Y = BENCH_TOP_Y + 0.004;
const CAT_BASE_Z = -0.20;

const DEFAULT_PLAZA_FALLBACK_SKIN: CatSkinConfig = {
  id: 'black',
  name: '小黑猫',
  furColor: '#141314',
  eyeColorTop: '#d4f044',
};

// Concert Grand Piano facing the cat (-Z direction!)
// White key front tips at z = KEY_FRONT_Z (closest to cat), fallboard behind at KEY_REAR_Z,
// and sweeping S-curve grand body extending forward from z = KEY_REAR_Z to z = +2.54.
const KEYBED_WIDTH = 2.04;
const KEYBED_Y = 0.88;
const KEY_REAR_Z = 0.94;
const WHITE_KEY_LEN = 0.47;
const BLACK_KEY_LEN = 0.30;
const KEY_FRONT_Z = KEY_REAR_Z - WHITE_KEY_LEN; // 0.47
const CASE_BOTTOM_Y = 0.74;
const CASE_TOP_Y = 1.07;
const CASE_HALF_W = 1.08;

// Cat body exact contour matching catEngine3d.ts (Z_SCALE = 0.82, BODY_H = 1.98, HEAD_CY = 1.56)
const CAT_Z_SCALE = 0.82;
const CAT_BODY_H = 1.98;
const CAT_HEAD_CY = 1.56;
const CAT_W_HEAD = Math.pow(smoothstep(0.14, 1.75, CAT_HEAD_CY), 1.45);
const CAT_S_HEAD = smoothstep(0.18, CAT_BODY_H, CAT_HEAD_CY);
const CAT_PROFILE_PTS: ReadonlyArray<[number, number]> = [
  [0.0, 0.0],
  [0.46, 0.006],
  [0.60, 0.06],
  [0.74, 0.19],
  [0.80, 0.43],
  [0.76, 0.67],
  [0.68, 0.91],
  [0.60, 1.12],
  [0.57, 1.32],
  [0.65, 1.50],
  [0.61, 1.69],
  [0.52, 1.87],
  [0.34, 1.948],
  [0.0, CAT_BODY_H],
];
// Sample the EXACT same centripetal CatmullRomCurve3 as catEngine3d.ts (zero linear-chord neck bulge!)
const CAT_OUTLINE_SAMPLE_PTS: THREE.Vector3[] = new THREE.CatmullRomCurve3(
  CAT_PROFILE_PTS.map(([r, y]) => new THREE.Vector3(r, y, 0)),
  false,
  'centripetal',
).getSpacedPoints(360);

export type PianoCameraPresetId = 'front' | 'recital' | 'back' | 'rhythm' | 'rhythm-scroll' | 'rhythm-mobile';

interface CameraPresetSpec {
  az: number;
  el: number;
  anchor: [number, number, number];
  renderScale: number;
  /** 0 = closed sleekly for unobstructed front hero, 1 = 22° recital open revealing golden harp & strings */
  lidOpen: number;
  /** 0 = folded neatly flat in front hero so bowtie/shirt/paws stay 100% clear, 1 = upright facing cat */
  deskOpen: number;
  headYawBias: number;
}

const CAMERA_PRESETS: Record<PianoCameraPresetId, CameraPresetSpec> = {
  front: {
    az: -7,
    el: 34.5,
    anchor: [0.04, 0.85, 0.88],
    renderScale: 0.71,
    lidOpen: 0.0,
    deskOpen: 0.0,
    headYawBias: 0.02,
  },
  recital: {
    az: -28,
    el: 29.0,
    anchor: [0.10, 0.92, 0.88],
    renderScale: 0.74,
    lidOpen: 1.0,
    deskOpen: 1.0,
    headYawBias: -0.04,
  },
  back: {
    az: -140,
    el: 27.0,
    anchor: [0.04, 0.90, 0.74],
    renderScale: 0.72,
    lidOpen: 1.0,
    deskOpen: 1.0,
    headYawBias: -0.04,
  },
  rhythm: {
    az: 0,
    el: 30.0,
    anchor: [0.0, 0.24, 0.72],
    renderScale: 0.60,
    lidOpen: 0.0,
    deskOpen: 0.0,
    headYawBias: 0.0,
  },
  'rhythm-scroll': {
    az: -28,
    el: 28.5,
    anchor: [0.08, 0.34, 0.88],
    renderScale: 0.64,
    lidOpen: 1.0,
    deskOpen: 1.0,
    headYawBias: -0.04,
  },
  'rhythm-mobile': {
    az: 0,
    el: 27.5,
    anchor: [0.0, -1.92, 0.72],
    renderScale: 0.56,
    lidOpen: 0.0,
    deskOpen: 0.0,
    headYawBias: 0.0,
  },
};

const RECITAL_LID_ANGLE = -0.385; // ~22° classic recital half-stick open angle
const PROP_Z = 1.38;
const PROP_LOCAL_LID_X = -1.84;
const PROP_BASE_POS = new THREE.Vector3(-CASE_HALF_W + 0.16, CASE_TOP_Y - 0.02, PROP_Z);

function catRadiusAtY(y: number): number {
  const cy = Math.max(0, Math.min(CAT_BODY_H, y));
  const pts = CAT_OUTLINE_SAMPLE_PTS;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if ((cy >= a.y && cy <= b.y) || (cy <= a.y && cy >= b.y)) {
      const span = b.y - a.y;
      const t = Math.abs(span) > 1e-6 ? Math.max(0, Math.min(1, (cy - a.y) / span)) : 0;
      return mix(a.x, b.x, t);
    }
  }
  return pts[pts.length - 1].x;
}

function catSpineWeight(y: number): number {
  return Math.pow(smoothstep(0.14, 1.75, y), 1.45);
}

function catSinkWeight(y: number): number {
  return smoothstep(0.18, CAT_BODY_H, y);
}

/**
 * Exact 1:1 CPU mirror of furShader3d.ts GPU body+head deformation (including headW pitch/yaw/roll
 * around CAT_HEAD_CY = 1.56) so collars & attire stay 100% locked to the cat's neck at every angle!
 */
function deformPointLikeCatBody(
  rx: number,
  ry: number,
  rz: number,
  bx: number,
  bz: number,
  sq: number,
  swellAmt: number,
  headPitch: number,
  headYaw: number,
  headRoll: number,
  out: THREE.Vector3,
): void {
  const headW = smoothstep(1.14, 1.44, ry);
  const wTorso = catSpineWeight(ry);
  const w = mix(wTorso, CAT_W_HEAD, headW);
  const sw = catSinkWeight(ry);
  const headSinkY = CAT_HEAD_CY * (1 - sq * CAT_S_HEAD);
  const swell = 1 + swellAmt * (1 - smoothstep(0.65, 1.30, ry)) * smoothstep(0.0, 0.25, ry);

  let px = rx * swell;
  let py = ry;
  let pz = rz * swell;

  if (headW > 0.001) {
    const ax = headPitch * headW;
    const ay = headYaw * headW;
    const az = headRoll * headW;
    const cx = Math.cos(ax);
    const sx = Math.sin(ax);
    const cy = Math.cos(ay);
    const sy = Math.sin(ay);
    const cz = Math.cos(az);
    const sz = Math.sin(az);
    const relX = px;
    const relY = py - CAT_HEAD_CY;
    const relZ = pz;
    px = (cy * cz + sy * sx * sz) * relX + (-cy * sz + sy * sx * cz) * relY + sy * cx * relZ;
    py = cx * sz * relX + cx * cz * relY - sx * relZ + CAT_HEAD_CY;
    pz = (-sy * cz + cy * sx * sz) * relX + (sy * sz + cy * sx * cz) * relY + cy * cx * relZ;
  }

  const torsoY = py * (1 - sq * sw);
  const headRigidY = py - CAT_HEAD_CY + headSinkY;
  out.set(px + bx * w, mix(torsoY, headRigidY, headW), pz + bz * w);
}

function makeLabelTexture(
  text: string,
  color: string,
  bg: string | null,
  w: number,
  h: number,
  font: string,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.fillStyle = color;
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, w * 0.5, h * 0.52);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeFallboardLogoTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 512;
  const h = 112;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const font = '700 66px Georgia, "Times New Roman", serif';
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Crisp recessed dark lacquer bevel shadow so gold lettering pops cleanly at oblique angles
  ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
  ctx.fillText('KuroCat', w * 0.5 + 1.5, h * 0.53 + 2.5);

  // Brushed 24K Steinway-gold vertical metallic sheen
  const grad = ctx.createLinearGradient(0, h * 0.2, 0, h * 0.84);
  grad.addColorStop(0, '#fff7d1');
  grad.addColorStop(0.45, '#f6d275');
  grad.addColorStop(0.78, '#d9a441');
  grad.addColorStop(1, '#f4cf72');
  ctx.fillStyle = grad;
  ctx.fillText('KuroCat', w * 0.5, h * 0.53);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(4, Math.min(16, maxAniso || 8));
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const SHEET_DIATONIC_PC = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6] as const;
const SHEET_IS_SHARP_PC = [false, true, false, true, false, false, true, false, true, false, true, false] as const;

function midiToDiatonicInfo(midi: number, minD: number, maxD: number): { d: number; sharp: boolean } {
  let m = Math.round(midi);
  const pc = ((m % 12) + 12) % 12;
  let d = (Math.floor(m / 12) - 1) * 7 + SHEET_DIATONIC_PC[pc];
  while (d < minD) d += 7;
  while (d > maxD) d -= 7;
  return { d, sharp: SHEET_IS_SHARP_PC[pc] };
}

const SHEET_NOTES_PER_PAGE = 5;
const SHEET_NOTES_PER_SPREAD = SHEET_NOTES_PER_PAGE * 2; // 10 notes across 2 open pages
const SHEET_CANVAS_W = 1024;
const SHEET_CANVAS_H = 512;
const SHEET_PLANE_W = 0.92;
const SHEET_PLANE_H = 0.425;
// Pre-compensate canvas (2.00:1) vs 3D sheet plane (2.165:1) so CJK/Latin glyphs render 1:1 square on screen.
const SHEET_TEXT_SCALE_X = (SHEET_CANVAS_W / SHEET_CANVAS_H) / (SHEET_PLANE_W / SHEET_PLANE_H);
const SHEET_HEADER_FONT_FAMILY =
  '"Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Segoe UI", sans-serif';

/**
 * Reuse ONE single power-of-two 1024×512 canvas (~2.0 MB constant RAM, 0 extra bytes per song!)
 * with Ultra-Clear Large-Print Concert Engraving (aspect-compensated crisp Bold 700 headers,
 * adaptive font sizing, clean hairline divider, 1 giant 5-line staff per open page, thick beamed
 * eighth notes, and negative-LOD-bias WebGL sampling) so every CJK title, composer, clef & note
 * stays razor-crisp even at oblique 3D angles and compact pet scales.
 */
function fitSheetHeaderText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let lo = 1;
  let hi = chars.length;
  let best = '…';
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cand = `${chars.slice(0, mid).join('')}…`;
    if (ctx.measureText(cand).width <= maxWidth) {
      best = cand;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function fitSheetHeaderAtBestSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxCanvasWidth: number,
  sizes: readonly number[],
  weight = 700,
  family = SHEET_HEADER_FONT_FAMILY,
): { text: string; font: string } {
  const unscaledBudget = maxCanvasWidth / SHEET_TEXT_SCALE_X;
  for (let i = 0; i < sizes.length; i++) {
    const font = `${weight} ${sizes[i]}px ${family}`;
    ctx.font = font;
    if (ctx.measureText(text).width <= unscaledBudget) {
      return { text, font };
    }
  }
  const fallbackFont = `${weight} ${sizes[sizes.length - 1]}px ${family}`;
  ctx.font = fallbackFont;
  return {
    text: fitSheetHeaderText(ctx, text, unscaledBudget),
    font: fallbackFont,
  };
}

function drawAspectCompensatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(SHEET_TEXT_SCALE_X, 1);
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function renderLiveSheetMusicCanvas(
  c: HTMLCanvasElement,
  piece: ClassicalPiece | null,
  phraseIdx: number,
  activeSlotIdx: number,
  activePieceKey?: string,
  locale?: string,
): void {
  const W = c.width; // 1024
  const H = c.height; // 512
  const ctx = c.getContext('2d')!;

  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // High-contrast bright warm concert-ivory paper stock + crisp frame & tight center bookbinding crease
  ctx.fillStyle = '#fffcf4';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(92, 68, 38, 0.36)';
  ctx.lineWidth = 6;
  ctx.strokeRect(5, 5, W - 10, H - 10);

  // Keep spine crease tight (±26px) so it never casts gray haze behind the first composer glyph on the right page.
  const spine = ctx.createLinearGradient(W * 0.5 - 26, 0, W * 0.5 + 26, 0);
  spine.addColorStop(0, 'rgba(64, 46, 24, 0)');
  spine.addColorStop(0.5, 'rgba(64, 46, 24, 0.28)');
  spine.addColorStop(1, 'rgba(64, 46, 24, 0)');
  ctx.fillStyle = spine;
  ctx.fillRect(W * 0.5 - 28, 0, 56, H);

  // Clean concise localized title & composer (fitted by actual aspect-compensated pixel width across all scripts!)
  const pieceKey = activePieceKey || piece?.id || '';
  const locTitle = piece ? getLocalizedPieceTitle(pieceKey, piece.title, locale) : 'KuroCat';
  const locComposer = piece ? getLocalizedPieceComposer(pieceKey, piece.composer, locale) : 'KuroCat';
  const rawTitle = locTitle
    .replace(/^🤖\s*/, '')
    .replace(/\s*[（(][^）)]*[）)]\s*/g, '')
    .trim() || locTitle;
  const rawComp = locComposer
    .split(/[·/]/)[0]
    .replace(/\s*[（(][^）)]*[）)]\s*/g, '')
    .trim() || locComposer;
  const bpm = piece?.tempoBpm || 96;
  const timeSig = piece?.timeSig || '4/4';
  const [tsNum, tsDen] = timeSig.split('/');

  // Native Bold (700) large-print headers — avoids Windows DirectWrite synthetic 900 CJK stroke clogging!
  ctx.fillStyle = '#090603';
  ctx.textAlign = 'center';
  const fittedTitle = fitSheetHeaderAtBestSize(ctx, rawTitle, 456, [76, 70, 64, 58], 700);
  ctx.font = fittedTitle.font;
  drawAspectCompensatedText(ctx, fittedTitle.text, 252, 102);

  // Right-page tempo first so composer dynamically gets all remaining width without overlap.
  const tempoLabel = `♩=${bpm}`;
  ctx.fillStyle = '#4a2c0f';
  ctx.font = '700 54px "Segoe UI", "Microsoft YaHei", "Segoe UI Symbol", Georgia, serif';
  ctx.textAlign = 'right';
  const tempoCanvasW = ctx.measureText(tempoLabel).width * SHEET_TEXT_SCALE_X;
  drawAspectCompensatedText(ctx, tempoLabel, W - 28, 100);

  const compStartX = W * 0.5 + 38;
  const compMaxW = Math.max(150, W - 28 - tempoCanvasW - 18 - compStartX);
  ctx.fillStyle = '#120b06';
  ctx.textAlign = 'left';
  const fittedComp = fitSheetHeaderAtBestSize(ctx, rawComp, compMaxW, [66, 60, 54, 48], 700);
  ctx.font = fittedComp.font;
  drawAspectCompensatedText(ctx, fittedComp.text, compStartX, 100);

  const steps = piece?.steps ?? [];
  const totalSteps = steps.length;
  const baseStep = totalSteps > 0 ? (phraseIdx * SHEET_NOTES_PER_SPREAD) % totalSteps : 0;

  const lineGap = 50; // 5 lines -> 200px tall staff, reclaiming wasted bottom margin!
  const halfStep = lineGap * 0.5;
  const staffTop = 204;
  const staffBot = staffTop + 4 * lineGap; // 404

  for (let p = 0; p < 2; p++) {
    const pageX = p === 0 ? 32 : W * 0.5 + 34;
    const pageW = W * 0.5 - 64; // 448px per page
    const headerReserve = p === 0 ? 130 : 84;
    const notesStartX = pageX + headerReserve;
    const notesSpanW = pageW - headerReserve - 14;

    // Subtle concert-edition hairline under page header
    ctx.strokeStyle = 'rgba(92, 68, 38, 0.22)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(pageX, 130);
    ctx.lineTo(pageX + pageW, 130);
    ctx.stroke();

    // Draw active-note golden reading column if activeSlotIdx falls on this page!
    if (
      activeSlotIdx >= p * SHEET_NOTES_PER_PAGE &&
      activeSlotIdx < (p + 1) * SHEET_NOTES_PER_PAGE
    ) {
      const localSlot = activeSlotIdx - p * SHEET_NOTES_PER_PAGE;
      const slotW = notesSpanW / SHEET_NOTES_PER_PAGE;
      const hx = notesStartX + localSlot * slotW;
      ctx.fillStyle = 'rgba(245, 178, 38, 0.42)';
      ctx.strokeStyle = 'rgba(217, 119, 6, 0.62)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      drawRoundRect(ctx, hx + 2, staffTop - 54, slotW - 4, 4 * lineGap + 120, 14);
      ctx.fill();
      ctx.stroke();
    }

    // Draw 5 ultra-crisp bold staff lines
    ctx.strokeStyle = '#140e08';
    ctx.lineWidth = 5.4;
    for (let l = 0; l < 5; l++) {
      const ly = staffTop + l * lineGap;
      ctx.beginPath();
      ctx.moveTo(pageX, ly);
      ctx.lineTo(pageX + pageW, ly);
      ctx.stroke();
    }

    // Left barline, mid-page measure barline, and right barline (thick double bar on right page!)
    ctx.strokeStyle = '#100a06';
    ctx.lineWidth = 5.8;
    ctx.beginPath();
    ctx.moveTo(pageX, staffTop);
    ctx.lineTo(pageX, staffBot);
    const midBarX = notesStartX + notesSpanW * (p === 0 ? 0.6 : 0.6);
    ctx.moveTo(midBarX, staffTop);
    ctx.lineTo(midBarX, staffBot);
    ctx.moveTo(pageX + pageW, staffTop);
    ctx.lineTo(pageX + pageW, staffBot);
    ctx.stroke();
    if (p === 1) {
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(pageX + pageW - 13, staffTop);
      ctx.lineTo(pageX + pageW - 13, staffBot);
      ctx.stroke();
    }

    // Giant crisp Treble Clef (𝄞) + Time Signature on Left Page (aspect-compensated!)
    ctx.fillStyle = '#0e0905';
    ctx.textAlign = 'center';
    ctx.font = '700 166px Georgia, "Segoe UI Symbol", serif';
    drawAspectCompensatedText(ctx, '𝄞', pageX + 40, staffTop + 158);
    if (p === 0) {
      ctx.font = '700 72px Georgia, serif';
      drawAspectCompensatedText(ctx, tsNum || '4', pageX + 98, staffTop + 82);
      drawAspectCompensatedText(ctx, tsDen || '4', pageX + 98, staffTop + 182);
    }

    if (totalSteps === 0) continue;

    // Collect the 5 real prominent melody/chord notes on this page
    interface PageNoteGlyph {
      nx: number;
      ny: number;
      d: number;
      sharp: boolean;
      isHollow: boolean;
      isEighth: boolean;
      isActive: boolean;
      stemUp: boolean;
      stemX: number;
      stemTipY: number;
    }
    const glyphs: PageNoteGlyph[] = [];
    for (let s = 0; s < SHEET_NOTES_PER_PAGE; s++) {
      const globalSlot = p * SHEET_NOTES_PER_PAGE + s;
      const step = steps[(baseStep + globalSlot) % totalSteps];
      if (!step || !step.notes.length) continue;

      // Pick lead melody pitch (highest R note, or highest note in step)
      const rPool = step.notes.filter((n) => n.hand === 'R');
      const srcPool = rPool.length ? rPool : step.notes;
      const leadMidi = srcPool.reduce((mx, n) => Math.max(mx, n.midi), srcPool[0].midi);
      const { d, sharp } = midiToDiatonicInfo(leadMidi, 28, 40);
      const nx = notesStartX + (s + 0.52) * (notesSpanW / SHEET_NOTES_PER_PAGE);
      const ny = staffTop + (38 - d) * halfStep;
      const isHollow = step.beats >= 1.75;
      const isEighth = !isHollow && step.beats <= 0.68;
      const isActive = globalSlot === activeSlotIdx;
      const stemUp = d <= 34; // B4 middle line rule
      const stemX = stemUp ? nx + 16.5 : nx - 16.5;
      const stemTipY = stemUp ? ny - 96 : ny + 96;
      glyphs.push({ nx, ny, d, sharp, isHollow, isEighth, isActive, stemUp, stemX, stemTipY });
    }

    // Group adjacent eighth notes within the same measure segment (0..2 or 3..4) with thick beams (♫)!
    const beamedSet = new Set<number>();
    for (const [segStart, segEnd] of [
      [0, 2],
      [3, 4],
    ] as const) {
      for (let i = segStart; i < segEnd; i++) {
        const g1 = glyphs[i];
        const g2 = glyphs[i + 1];
        if (
          g1 &&
          g2 &&
          !beamedSet.has(i) &&
          g1.isEighth &&
          g2.isEighth &&
          g1.stemUp === g2.stemUp &&
          Math.abs(g2.nx - g1.nx) < (notesSpanW / SHEET_NOTES_PER_PAGE) * 1.45
        ) {
          beamedSet.add(i);
          beamedSet.add(i + 1);
          const avgTip = (g1.stemTipY + g2.stemTipY) * 0.5;
          const tilt = Math.max(-18, Math.min(18, (g2.ny - g1.ny) * 0.45));
          g1.stemTipY = avgTip - tilt;
          g2.stemTipY = avgTip + tilt;

          ctx.strokeStyle = '#110b06';
          ctx.lineWidth = 14.5;
          ctx.beginPath();
          ctx.moveTo(g1.stemX - 2.5, g1.stemTipY);
          ctx.lineTo(g2.stemX + 2.5, g2.stemTipY);
          ctx.stroke();
        }
      }
    }

    // Draw ledger lines, accidentals, noteheads, stems, and solo eighth flags
    for (let i = 0; i < glyphs.length; i++) {
      const g = glyphs[i];
      if (g.d <= 28 || g.d >= 40) {
        const ld = g.d <= 28 ? 28 : 40;
        const ly = staffTop + (38 - ld) * halfStep;
        ctx.strokeStyle = '#120c07';
        ctx.lineWidth = 5.2;
        ctx.beginPath();
        ctx.moveTo(g.nx - 29, ly);
        ctx.lineTo(g.nx + 29, ly);
        ctx.stroke();
      }
      if (g.sharp) {
        ctx.fillStyle = g.isActive ? '#b45309' : '#140c06';
        ctx.font = '700 50px Georgia, "Segoe UI Symbol", serif';
        drawAspectCompensatedText(ctx, '♯', g.nx - 32, g.ny + 16);
      }

      const ink = g.isActive ? '#b45309' : '#110b06';
      ctx.beginPath();
      ctx.ellipse(g.nx, g.ny, 19.5, 14.0, -0.34, 0, Math.PI * 2);
      if (g.isHollow) {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 6.4;
        ctx.stroke();
      } else {
        ctx.fillStyle = ink;
        ctx.fill();
      }

      // Stem
      ctx.strokeStyle = ink;
      ctx.lineWidth = 5.8;
      ctx.beginPath();
      ctx.moveTo(g.stemX, g.ny);
      ctx.lineTo(g.stemX, g.stemTipY);
      if (g.isEighth && !beamedSet.has(i)) {
        const dir = g.stemUp ? 1 : -1;
        ctx.quadraticCurveTo(
          g.stemX + 26,
          g.stemTipY + dir * 24,
          g.stemX + 15,
          g.stemTipY + dir * 48,
        );
      }
      ctx.stroke();
    }
  }
}

function makeFloorShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  // Warm champagne recital-stage floor pool so dark ebony legs & brass casters pop cleanly on dark screens
  const stagePool = ctx.createRadialGradient(128, 128, 8, 128, 128, 124);
  stagePool.addColorStop(0, 'rgba(232, 194, 114, 0.17)');
  stagePool.addColorStop(0.42, 'rgba(186, 148, 82, 0.11)');
  stagePool.addColorStop(0.72, 'rgba(92, 74, 48, 0.06)');
  stagePool.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = stagePool;
  ctx.fillRect(0, 0, 256, 256);

  // Grounded soft ambient contact shadow right underneath the piano & bench
  const g = ctx.createRadialGradient(128, 130, 12, 128, 130, 86);
  g.addColorStop(0, 'rgba(5, 5, 9, 0.42)');
  g.addColorStop(0.65, 'rgba(5, 5, 9, 0.18)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Create the sweeping Steinway / Yamaha C5 S-curve Concert Grand footprint shape.
 * Coordinates are in (worldX, -worldZ) so rotateX(-PI/2) extrudes upward into +Y
 * while mapping shapeY -> +worldZ!
 * Straight bass spine at +X (+CASE_HALF_W), iconic S-curve treble bentside at -X.
 * Pass `zStart` > KEY_REAR_Z for the authentic folded-back concert lid starting behind the music desk!
 */
function createGrandOutlineShape(inset = 0, zStart = KEY_REAR_Z): THREE.Shape {
  const xBass = CASE_HALF_W - inset;
  const xTreb = -CASE_HALF_W + inset;
  const zFront = zStart + inset * 0.7;
  const zTail = 2.54 - inset;
  const s = new THREE.Shape();

  s.moveTo(xBass, -zFront);
  // Straight bass spine (left side for pianist = +X)
  s.lineTo(xBass, -(2.02 - inset * 0.6));
  // Voluptuous rounded Concert Grand tail
  s.bezierCurveTo(
    xBass, -(2.44 - inset * 0.9),
    0.84 - inset * 0.6, -(zTail + 0.02),
    0.48, -zTail,
  );
  // Iconic sweeping S-curve treble bentside (audience / camera side = -X!)
  s.bezierCurveTo(
    0.06 + inset * 0.5, -(2.50 - inset * 0.8),
    -0.06 + inset * 0.6, -(2.02 - inset * 0.4),
    -0.36 + inset * 0.7, -(1.76 - inset * 0.2),
  );
  if (zFront < 1.18) {
    s.bezierCurveTo(
      -0.66 + inset * 0.8, -(1.52 - inset * 0.1),
      xTreb, -(1.42 - inset * 0.2),
      xTreb, -(1.14 + inset * 0.2),
    );
    s.lineTo(xTreb, -zFront);
  } else {
    // Folded-lid profile starts cleanly behind the music desk (z ~ 1.24)
    s.bezierCurveTo(
      -0.64 + inset * 0.8, -(1.54 - inset * 0.1),
      xTreb + 0.04, -(1.42 - inset * 0.1),
      xTreb + 0.04, -zFront,
    );
  }
  s.closePath();
  return s;
}

/**
 * Build a curved surface shell hugging the KuroCat torso Lathe profile.
 * `angleRange(y)` returns [startAngle, endAngle] where angle = 0 is +Z (chest front),
 * +PI/2 is +X, PI is -Z (back).
 */
function buildTorsoShellGeometry(
  yMin: number,
  yMax: number,
  radialOffset: number | ((yNorm: number, y: number) => number),
  ySegs: number,
  aSegs: number,
  angleRange: (yNorm: number, y: number) => [number, number],
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= ySegs; iy++) {
    const v = iy / ySegs;
    const y = mix(yMin, yMax, v);
    const rOff = typeof radialOffset === 'function' ? radialOffset(v, y) : radialOffset;
    const r = catRadiusAtY(y) + rOff;
    const [a0, a1] = angleRange(v, y);
    for (let ia = 0; ia <= aSegs; ia++) {
      const u = ia / aSegs;
      const a = mix(a0, a1, u);
      const x = Math.sin(a) * r;
      const z = Math.cos(a) * r * CAT_Z_SCALE;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = aSegs + 1;
  for (let iy = 0; iy < ySegs; iy++) {
    for (let ia = 0; ia < aSegs; ia++) {
      const i0 = iy * stride + ia;
      const i1 = i0 + 1;
      const i2 = (iy + 1) * stride + ia;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build one sculpted, softly pleated & ruffled Romantic-era silk Cravat / Jabot tier
 * draping gracefully down the cat's chest with natural vertical wave pleats & scalloped hem.
 */
function buildCravatTierGeometry(
  yTop: number,
  yBot: number,
  topHalfAng: number,
  botHalfAng: number,
  baseOffset: number,
  zOutFlare: number,
  ruffleAmp: number,
  ruffleFreq: number,
): THREE.BufferGeometry {
  const uSegs = 22;
  const vSegs = 12;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= vSegs; iv++) {
    const v = iv / vSegs; // 0 = top gather under brooch, 1 = billowing scalloped silk hem
    const yBase = mix(yTop, yBot, v);
    const torsoR = catRadiusAtY(yBase);
    const halfAng = mix(topHalfAng, botHalfAng, Math.pow(v, 0.78));

    for (let iu = 0; iu <= uSegs; iu++) {
      const u = iu / uSegs; // 0..1 across width
      const s = u * 2 - 1; // -1..+1
      const a = s * halfAng;

      // Graceful curved silk waterfall drop (center dips slightly deeper than outer lace edges!)
      const edgeLift = (1 - Math.cos(s * Math.PI * 0.5)) * 0.052 * Math.pow(v, 1.15);
      // Organic sinusoidal silk pleats deepening smoothly toward the lower hem
      const edgeFade = Math.sin(u * Math.PI);
      const wave = Math.cos(s * Math.PI * ruffleFreq) * ruffleAmp * Math.pow(v, 0.92) * (0.35 + 0.65 * edgeFade);
      const y = yBase + edgeLift - Math.abs(wave) * 0.18;

      const r = torsoR + baseOffset + Math.pow(v, 0.85) * 0.014;
      const x = Math.sin(a) * r;
      // Forward silk cascade puff + crisp 3D flute depth so lighting sculpts every fold!
      const puffZ = Math.sin(v * Math.PI * 0.85) * zOutFlare * (0.45 + 0.55 * Math.cos(s * Math.PI * 0.5));
      const z = Math.cos(a) * r * CAT_Z_SCALE + puffZ + wave;
      positions.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = uSegs + 1;
  for (let iv = 0; iv < vSegs; iv++) {
    for (let iu = 0; iu < uSegs; iu++) {
      const i0 = iv * stride + iu;
      const i1 = i0 + 1;
      const i2 = (iv + 1) * stride + iu;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const SLEEVE_RINGS = 11;
const SLEEVE_RADIAL = 12;

/** Pre-allocate a zero-GC dynamic tubular mesh for continuous 3D Bézier tailored jacket sleeves. */
function buildDynamicSleeveGeometry(): THREE.BufferGeometry {
  const vCount = (SLEEVE_RINGS + 1) * (SLEEVE_RADIAL + 1);
  const positions = new Float32Array(vCount * 3);
  const normals = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const indices: number[] = [];

  for (let ir = 0; ir <= SLEEVE_RINGS; ir++) {
    for (let is = 0; is <= SLEEVE_RADIAL; is++) {
      const idx = ir * (SLEEVE_RADIAL + 1) + is;
      uvs[idx * 2] = is / SLEEVE_RADIAL;
      uvs[idx * 2 + 1] = ir / SLEEVE_RINGS;
    }
  }

  const stride = SLEEVE_RADIAL + 1;
  for (let ir = 0; ir < SLEEVE_RINGS; ir++) {
    for (let is = 0; is < SLEEVE_RADIAL; is++) {
      const i0 = ir * stride + is;
      const i1 = i0 + 1;
      const i2 = (ir + 1) * stride + is;
      const i3 = i2 + 1;
      indices.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const _slvPt = new THREE.Vector3();
const _slvPtNext = new THREE.Vector3();
const _slvTan = new THREE.Vector3();
const _slvNorm = new THREE.Vector3();
const _slvBinorm = new THREE.Vector3();
const _slvRefUp = new THREE.Vector3(0, 1, 0);
const _slvRefSide = new THREE.Vector3(1, 0, 0);

/** Reshape a continuous 3D Bézier sleeve tube in-place with twist-free parallel transport frames. */
function updateDynamicSleeveGeometry(
  geo: THREE.BufferGeometry,
  evalArm: (u: number, out: THREE.Vector3) => void,
  uStart: number,
  uEnd: number,
  radStart: number,
  radEnd: number,
): void {
  const posAttr = geo.attributes.position as THREE.BufferAttribute;
  const normAttr = geo.attributes.normal as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const normArr = normAttr.array as Float32Array;
  const stride = SLEEVE_RADIAL + 1;

  for (let ir = 0; ir <= SLEEVE_RINGS; ir++) {
    const f = ir / SLEEVE_RINGS;
    const u = mix(uStart, uEnd, f);
    evalArm(u, _slvPt);
    evalArm(Math.min(1.0, u + 0.04), _slvPtNext);
    _slvTan.copy(_slvPtNext).sub(_slvPt);
    if (_slvTan.lengthSq() < 1e-8) {
      _slvTan.set(0, 0, 1);
    } else {
      _slvTan.normalize();
    }

    if (ir === 0) {
      const ref = Math.abs(_slvTan.dot(_slvRefUp)) > 0.92 ? _slvRefSide : _slvRefUp;
      _slvNorm.copy(ref).addScaledVector(_slvTan, -ref.dot(_slvTan)).normalize();
    } else {
      // Parallel-transport previous normal orthogonal to new tangent -> 100% twist-free!
      _slvNorm.addScaledVector(_slvTan, -_slvNorm.dot(_slvTan));
      if (_slvNorm.lengthSq() < 1e-6) {
        _slvNorm.copy(_slvRefUp).addScaledVector(_slvTan, -_slvRefUp.dot(_slvTan));
      }
      _slvNorm.normalize();
    }
    _slvBinorm.crossVectors(_slvTan, _slvNorm).normalize();

    const rad = mix(radStart, radEnd, smoothstep(0.0, 1.0, f));
    for (let is = 0; is <= SLEEVE_RADIAL; is++) {
      const theta = (is / SLEEVE_RADIAL) * Math.PI * 2;
      const cs = Math.cos(theta);
      const sn = Math.sin(theta);
      const nx = _slvNorm.x * cs + _slvBinorm.x * sn;
      const ny = _slvNorm.y * cs + _slvBinorm.y * sn;
      const nz = _slvNorm.z * cs + _slvBinorm.z * sn;

      const vIdx = (ir * stride + is) * 3;
      posArr[vIdx] = _slvPt.x + nx * rad;
      posArr[vIdx + 1] = _slvPt.y + ny * rad;
      posArr[vIdx + 2] = _slvPt.z + nz * rad;
      normArr[vIdx] = nx;
      normArr[vIdx + 1] = ny;
      normArr[vIdx + 2] = nz;
    }
  }

  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
}

/** Build a sculpted Savile-Row double-layered silk butterfly bowtie (zero sharp cones!). */
function createSculptedBowtie(
  frontMat: THREE.Material,
  backMat: THREE.Material,
  knotMat: THREE.Material,
  scale = 1.0,
): THREE.Group {
  const bowGroup = new THREE.Group();

  const makeWingGeo = (dir: -1 | 1, sx: number, sy: number, depth: number): THREE.ExtrudeGeometry => {
    const sh = new THREE.Shape();
    sh.moveTo(dir * 0.014, 0.015 * sy);
    sh.bezierCurveTo(
      dir * 0.068 * sx, 0.054 * sy,
      dir * 0.142 * sx, 0.090 * sy,
      dir * 0.175 * sx, 0.064 * sy,
    );
    sh.bezierCurveTo(
      dir * 0.189 * sx, 0.024 * sy,
      dir * 0.189 * sx, -0.024 * sy,
      dir * 0.175 * sx, -0.064 * sy,
    );
    sh.bezierCurveTo(
      dir * 0.142 * sx, -0.090 * sy,
      dir * 0.068 * sx, -0.054 * sy,
      dir * 0.014, -0.015 * sy,
    );
    sh.closePath();
    const geo = new THREE.ExtrudeGeometry(sh, {
      depth,
      bevelEnabled: true,
      bevelThickness: 0.006,
      bevelSize: 0.0045,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -depth * 0.5);
    return geo;
  };

  for (const dir of [-1, 1] as const) {
    const backLoop = new THREE.Mesh(makeWingGeo(dir, 1.0, 1.0, 0.013), backMat);
    backLoop.position.set(0, 0, -0.009);
    backLoop.rotation.y = dir * -0.18;
    bowGroup.add(backLoop);

    const frontLoop = new THREE.Mesh(makeWingGeo(dir, 0.87, 0.81, 0.012), frontMat);
    frontLoop.position.set(0, 0, 0.007);
    frontLoop.rotation.y = dir * -0.07;
    bowGroup.add(frontLoop);
  }

  const knotShape = new THREE.Shape();
  knotShape.moveTo(-0.022, 0.028);
  knotShape.quadraticCurveTo(0, 0.033, 0.022, 0.028);
  knotShape.quadraticCurveTo(0.026, 0, 0.022, -0.028);
  knotShape.quadraticCurveTo(0, -0.033, -0.022, -0.028);
  knotShape.quadraticCurveTo(-0.026, 0, -0.022, 0.028);
  knotShape.closePath();
  const knotGeo = new THREE.ExtrudeGeometry(knotShape, {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.007,
    bevelSize: 0.005,
    bevelSegments: 2,
  });
  knotGeo.translate(0, 0, -0.016);
  const knotMesh = new THREE.Mesh(knotGeo, knotMat);
  knotMesh.position.z = 0.006;
  bowGroup.add(knotMesh);

  bowGroup.scale.setScalar(scale);
  return bowGroup;
}

export interface PianoStage3DOptions {
  occluderOnly?: boolean;
}

export class PianoStage3D {
  private readonly engine3d: KuroCatEngine3D;
  private readonly intern: KuroCat3DInternals;
  private readonly canvas: HTMLCanvasElement;
  private readonly perf: ClassicalPianoPerformance;
  private readonly lightweightOccluder: boolean;
  private occluderMat: THREE.MeshBasicMaterial | null = null;

  private readonly root = new THREE.Group();
  private readonly keyMeshes = new Map<number, KeyMesh3D>();
  private readonly actionUnits = new Map<number, PianoActionUnit3D>();
  private readonly pickTargets: THREE.Mesh[] = [];
  private readonly woodMats: THREE.MeshStandardMaterial[] = [];
  private readonly notePool: NoteSprite3D[] = [];
  private readonly noteTextures = new Map<string, THREE.CanvasTexture>();

  // 3 Bespoke Pianist Attires tailored specifically for KuroCat:
  // 1) 'white-tie'     : Vienna Pure-White Silk Bowtie + Wing Collar + Pure-White French Cuffs (natural black fur torso!)
  // 2) 'white-tux'     : Cropped Warm-Cream Dinner Jacket + Matte Black Shawl Lapels + Black Bowtie + Continuous Cream Long Sleeves
  // 3) 'chopin-cravat' : Romantic 3-Tier Ruffled Ivory Silk Cravat / Jabot + Lustrous Pearl & Silver Brooch
  private readonly whiteTieRoot = new THREE.Group();
  private readonly deformableWhiteTieMeshes: DeformableMeshRef[] = [];
  private readonly whiteTieAnchors: TuxedoAnchorRef[] = [];
  private readonly whiteTieCuffs: Array<{ side: 'L' | 'R'; group: THREE.Group }> = [];

  private readonly whiteTuxRoot = new THREE.Group();
  private readonly deformableWhiteTuxMeshes: DeformableMeshRef[] = [];
  private readonly whiteTuxAnchors: TuxedoAnchorRef[] = [];
  private readonly whiteTuxSleeves: DynamicSleeveRig[] = [];

  private readonly cravatRoot = new THREE.Group();
  private readonly deformableCravatMeshes: DeformableMeshRef[] = [];
  private readonly cravatAnchors: TuxedoAnchorRef[] = [];
  private readonly builtAttires = new Set<'white-tie' | 'white-tux' | 'chopin-cravat'>();

  private damperPedalMesh: THREE.Mesh | null = null;
  private benchGroup!: THREE.Group;
  private floorShadowMesh: THREE.Mesh | null = null;
  private logoPlaneMesh: THREE.Mesh | null = null;
  private lidPivot!: THREE.Group;
  private propStick: THREE.Mesh | null = null;
  private propCup: THREE.Mesh | null = null;
  private propBaseLen = 1.0;
  private musicDesk!: THREE.Group;
  private sheetFront: THREE.Mesh | null = null;
  private sheetMat: THREE.MeshBasicMaterial | null = null;
  private sheetCanvas: HTMLCanvasElement | null = null;
  private duetActive = false;
  private duetSeatX = 0;
  private duetOccluder = false;
  private appliedDuetOccluder = false;
  private sheetTex: THREE.CanvasTexture | null = null;
  private sheetMaxAniso = 8;
  private lastSheetRenderKey = '';
  private actionGroup: THREE.Group | null = null;
  private lampLight: THREE.PointLight | null = null;
  private currentFinish: PianoFinishId = 'ebony';
  private lastDeformKey = '';
  private performerMode: 'cat' | 'naiwa' = 'cat';
  private naiwa3d: PianoNaiwa3D | null = null;
  private occluderAttireLights: THREE.Group | null = null;
  private lastPlaza3DActive = false;
  private lastPlazaAdapter: KuroCat3DInternals['activeCustomAdapter'] = null;
  private plazaBlinkTimer = 2.6;
  private plazaBlinkPhase = 0;
  private readonly plazaFrameState: Character3DFrameState = {
    elapsed: 0,
    dt: 1 / 60,
    rootPos: new THREE.Vector3(0, CAT_BASE_Y, CAT_BASE_Z),
    rootRot: new THREE.Euler(0, 0, 0),
    rootScale: 0.88,
    leftPawWorld: new THREE.Vector3(),
    rightPawWorld: new THREE.Vector3(),
    leftPawActive: true,
    rightPawActive: true,
    leftPawDown: false,
    rightPawDown: false,
    leftPawMode: 'key',
    rightPawMode: 'key',
    tailTargetWorld: new THREE.Vector3(),
    tailActive: false,
    tailReach: 0,
    lookX: 0,
    lookY: -0.26,
    blinkAmt: 0,
    happyAmt: 0,
    crossAmt: 0,
    curiousAmt: 0,
    sleepAmt: 0,
    privacyAmt: 0,
    petEnergy: 0,
    boopAmt: 0,
    chinAmt: 0,
    dizzyAmt: 0,
    scruffAmt: 0,
    scruffSwing: 0,
    peekEdge: 'none',
    peekAmt: 0,
    typingEnergy: 0,
    squash: 0,
    bodyBob: 0,
    mouseActive: false,
    mouseLeftDown: false,
    mouseRightDown: false,
    knitAmt: 0,
    knitPhase: 0,
    knitGlanceAmt: 0,
    thinkAmt: 0,
    thinkPhase: 0,
    renderStyle: '3d',
    skin: DEFAULT_PLAZA_FALLBACK_SKIN,
  };

  // Camera preset & smooth damped transition states
  private cameraPreset: PianoCameraPresetId = 'recital';
  private readonly targetCamAnchor = new THREE.Vector3(...CAMERA_PRESETS.recital.anchor);
  private targetRenderScale = CAMERA_PRESETS.recital.renderScale;
  private lidOpenCur = CAMERA_PRESETS.recital.lidOpen;
  private deskOpenCur = CAMERA_PRESETS.recital.deskOpen;
  private headYawBiasCur = CAMERA_PRESETS.recital.headYawBias;
  private readonly tmpPropTop = new THREE.Vector3();
  private readonly tmpPropDir = new THREE.Vector3();

  private active = false;
  private privacyMode = false;
  private savedCamAnchor = new THREE.Vector3(0.06, 0.82, 0.36);
  private savedOrbitAz = 0;
  private savedOrbitEl = 24.5;
  private savedRenderScale = 1.0;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private pointerDown = false;
  private pointerMidi: number | null = null;
  private orbitDragging = false;
  private orbitDragX = 0;
  private orbitDragY = 0;
  private onDragWindowRequested: (() => void) | null = null;
  private freeOrbitMode = false;
  private pendingWinDrag = false;
  private pendingDragX = 0;
  private pendingDragY = 0;
  private pendingDragFromKey = false;
  private pendingDragPointerId: number | null = null;
  private pendingDragHoldTimer: number | null = null;
  private lastPointerDownAt = 0;

  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpOff1 = new THREE.Vector3();
  private readonly tmpOff2 = new THREE.Vector3();
  private readonly tmpCuffPos = new THREE.Vector3();
  private readonly tmpCuffAhead = new THREE.Vector3();
  private readonly tmpCuffDir = new THREE.Vector3();
  private readonly tmpPianoShoulderLocal = new THREE.Vector3();
  private readonly tmpDeformPt = new THREE.Vector3();
  private readonly upVec = new THREE.Vector3(0, 1, 0);

  constructor(
    engine3d: KuroCatEngine3D,
    canvas: HTMLCanvasElement,
    perf: ClassicalPianoPerformance,
    options?: PianoStage3DOptions,
  ) {
    this.engine3d = engine3d;
    this.intern = engine3d as unknown as KuroCat3DInternals;
    this.canvas = canvas;
    this.perf = perf;
    this.lightweightOccluder = Boolean(options?.occluderOnly);
    if (this.lightweightOccluder) {
      this.duetOccluder = true;
      this.buildLightweightOccluderHull();
    } else {
      this.buildPianoWorld();
    }
    // Lazy-build attire meshes on demand (only build the currently selected attire instead of all 3 upfront!)
    this.ensureAttireBuilt(this.perf.attire);
    this.root.visible = false;
    this.whiteTieRoot.visible = false;
    this.whiteTuxRoot.visible = false;
    this.cravatRoot.visible = false;
    this.intern.scene.add(this.root);
    this.intern.catRoot.add(this.whiteTieRoot);
    this.intern.catRoot.add(this.whiteTuxRoot);
    this.intern.catRoot.add(this.cravatRoot);
  }

  /**
   * Ultra-light ~12-mesh depth-only proxy hull for `PianoDuetOverlay` (`occluderOnly: true`).
   * Matches the exact outer silhouette & coordinates of the real Concert Grand Piano & velvet bench
   * using ONE shared `MeshBasicMaterial({ colorWrite: false, depthWrite: true })` (`renderOrder = -100`),
   * skipping all individual keys, action hammers/dampers/strings, harp, pedals, sheet canvas,
   * spotlights, floor shadow, logo plane, and floating note sprite pool!
   */
  private buildLightweightOccluderHull(): void {
    const occluderMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
    });
    this.occluderMat = occluderMat;

    // Zero-VRAM static fill so guest cat's MeshStandardMaterial piano attire (bowtie/tux/cravat)
    // renders with warm concert luminance matching the host cat (occluder & fur shaders ignore lights).
    // Disabled automatically when a Plaza 3D open character (with its own ScopedAnimeLights) performs.
    const attireLights = new THREE.Group();
    attireLights.name = 'DuetOccluderAttireLights';
    const attireHemi = new THREE.HemisphereLight(0xfff3dc, 0x6b5c4a, 0.85);
    const attireKey = new THREE.DirectionalLight(0xfff0d2, 1.15);
    attireKey.position.set(-1.2, 2.4, 2.2);
    attireLights.add(attireHemi, attireKey);
    this.occluderAttireLights = attireLights;
    this.root.add(attireLights);

    const makeOccluderMesh = (geo: THREE.BufferGeometry): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, occluderMat);
      mesh.renderOrder = -100;
      return mesh;
    };

    // 1) Velvet Bench occluder (1-mesh box inside benchGroup so setDuetSeating scale.x = 2.34 matches 1:1!)
    const benchGroup = new THREE.Group();
    this.benchGroup = benchGroup;
    const benchW = 1.16;
    const benchD = 0.66;
    const benchH = 0.175;
    const benchMesh = makeOccluderMesh(new THREE.BoxGeometry(benchW, benchH, benchD));
    benchMesh.position.set(0, BENCH_TOP_Y - benchH * 0.5, BENCH_Z);
    benchGroup.add(benchMesh);
    this.root.add(benchGroup);

    // 2) Sweeping S-Curve Concert Grand Piano outer body hull (1 low-poly extrusion)
    const rimHeight = CASE_TOP_Y - CASE_BOTTOM_Y;
    const bodyGeo = new THREE.ExtrudeGeometry(createGrandOutlineShape(0), {
      depth: rimHeight,
      bevelEnabled: false,
      curveSegments: 12,
    });
    bodyGeo.rotateX(-Math.PI * 0.5);
    const grandBody = makeOccluderMesh(bodyGeo);
    grandBody.position.y = CASE_BOTTOM_Y;
    this.root.add(grandBody);

    // 3) Openable Concert Grand Lid occluder (1 low-poly slab synced via applyLidAndDeskPose)
    const lidPivot = new THREE.Group();
    lidPivot.position.set(CASE_HALF_W, CASE_TOP_Y + 0.005, 0);
    lidPivot.rotation.z = RECITAL_LID_ANGLE;
    this.lidPivot = lidPivot;
    const lidGeo = new THREE.ExtrudeGeometry(createGrandOutlineShape(0, 1.24), {
      depth: 0.030,
      bevelEnabled: false,
      curveSegments: 12,
    });
    lidGeo.rotateX(-Math.PI * 0.5);
    lidGeo.translate(-CASE_HALF_W, 0, 0);
    lidPivot.add(makeOccluderMesh(lidGeo));
    this.root.add(lidPivot);

    // 4) Keybed tray + unified keyboard deck slab + cheek blocks + fallboard
    const keybedLen = WHITE_KEY_LEN + 0.10;
    const keybedCenterZ = KEY_REAR_Z - keybedLen * 0.5 + 0.04;

    const keybedBase = makeOccluderMesh(new THREE.BoxGeometry(CASE_HALF_W * 2, 0.12, keybedLen));
    keybedBase.position.set(0, KEYBED_Y - 0.08, keybedCenterZ);
    this.root.add(keybedBase);

    const keyDeck = makeOccluderMesh(new THREE.BoxGeometry(KEYBED_WIDTH, 0.056, WHITE_KEY_LEN));
    keyDeck.position.set(0, KEYBED_Y, KEY_REAR_Z - 0.015 - WHITE_KEY_LEN * 0.5);
    this.root.add(keyDeck);

    const cheekGeo = new THREE.BoxGeometry(0.09, 0.18, keybedLen);
    for (const side of [-1, 1]) {
      const cheek = makeOccluderMesh(cheekGeo);
      cheek.position.set(side * (KEYBED_WIDTH * 0.5 + 0.045), KEYBED_Y + 0.03, keybedCenterZ);
      this.root.add(cheek);
    }

    const fallboard = makeOccluderMesh(new THREE.BoxGeometry(KEYBED_WIDTH + 0.06, 0.21, 0.08));
    fallboard.position.set(0, KEYBED_Y + 0.09, KEY_REAR_Z + 0.03);
    this.root.add(fallboard);

    // 5) Music Desk occluder (1 box synced with deskOpenCur; zero sheet canvas or texture!)
    const musicDesk = new THREE.Group();
    musicDesk.position.set(-0.11, CASE_TOP_Y + 0.222, KEY_REAR_Z + 0.12);
    musicDesk.rotation.set(0.24, Math.PI, 0);
    musicDesk.add(makeOccluderMesh(new THREE.BoxGeometry(0.98, 0.465, 0.024)));
    this.musicDesk = musicDesk;
    this.root.add(musicDesk);

    // 6) Three Concert Grand Legs (1 shared low-poly cylinder geometry)
    const legTopY = CASE_BOTTOM_Y + 0.02;
    const legGeo = new THREE.CylinderGeometry(0.068, 0.042, legTopY, 8);
    const legPositions: ReadonlyArray<[number, number]> = [
      [-0.90, 0.78],
      [0.90, 0.78],
      [0.48, 2.22],
    ];
    for (const [lx, lz] of legPositions) {
      const leg = makeOccluderMesh(legGeo);
      leg.position.set(lx, legTopY * 0.5, lz);
      this.root.add(leg);
    }
  }

  private ensureAttireBuilt(attire: string): void {
    if (attire === 'white-tie' && !this.builtAttires.has('white-tie')) {
      this.builtAttires.add('white-tie');
      this.buildWhiteTieAttire();
      this.lastDeformKey = '';
    } else if (attire === 'white-tux' && !this.builtAttires.has('white-tux')) {
      this.builtAttires.add('white-tux');
      this.buildWhiteTuxAttire();
      this.lastDeformKey = '';
    } else if (attire === 'chopin-cravat' && !this.builtAttires.has('chopin-cravat')) {
      this.builtAttires.add('chopin-cravat');
      this.buildChopinCravatAttire();
      this.lastDeformKey = '';
    }
  }

  private buildPianoWorld(): void {
    // Rich lacquered ebony materials with subtle specular sheen so S-curve & 3 legs pop cleanly on dark/OLED screens
    const woodGlossMat = new THREE.MeshStandardMaterial({
      color: 0x222838,
      emissive: 0x0b0e16,
      emissiveIntensity: 0.34,
      roughness: 0.16,
      metalness: 0.26,
    });
    const woodDarkMat = new THREE.MeshStandardMaterial({
      color: 0x171c28,
      emissive: 0x080b12,
      emissiveIntensity: 0.28,
      roughness: 0.24,
      metalness: 0.20,
    });
    this.woodMats.push(woodGlossMat, woodDarkMat);

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xf4cf72,
      emissive: 0x3b2806,
      emissiveIntensity: 0.34,
      roughness: 0.22,
      metalness: 0.84,
    });
    const harpGoldMat = new THREE.MeshStandardMaterial({
      color: 0xe3b856,
      emissive: 0x352406,
      emissiveIntensity: 0.32,
      roughness: 0.28,
      metalness: 0.80,
    });
    const spruceMat = new THREE.MeshLambertMaterial({
      color: 0xd2a86e,
    });
    const crimsonFeltMat = new THREE.MeshLambertMaterial({
      color: 0x941b2f,
    });
    const velvetBenchMat = new THREE.MeshStandardMaterial({
      color: 0x8d1f34,
      emissive: 0x1f050a,
      emissiveIntensity: 0.28,
      roughness: 0.76,
      metalness: 0.05,
    });
    const steelStringMat = new THREE.MeshStandardMaterial({
      color: 0xe6e8ee,
      roughness: 0.24,
      metalness: 0.88,
    });
    const copperStringMat = new THREE.MeshStandardMaterial({
      color: 0xc97b42,
      roughness: 0.30,
      metalness: 0.84,
    });

    // Lean 2-Point Concert Stage Lighting (cuts PBR fragment-shader light evaluations by ~60%
    // compared to 5 point lights while keeping warm recital highlights across cat, keys, harp & pedals):
    // 1) Main warm keylight illuminating cat tuxedo/attire, ivory keyboard, golden harp & front legs
    const keySpot = new THREE.PointLight(0xfff0d2, 2.45, 9.6, 1.15);
    keySpot.position.set(-1.85, 2.55, 1.48);
    this.root.add(keySpot);

    // 2) Warm champagne rim & low-bounce light outlining shoulders, grand S-curve tail, rear leg & brass pedals
    this.lampLight = new THREE.PointLight(0xffe5b4, 1.80, 9.0, 1.2);
    this.lampLight.position.set(1.10, 1.48, 2.15);
    this.root.add(this.lampLight);

    // Subtle grounded circular concert stage floor shadow beneath bench & 3 piano legs
    const floorShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(4.4, 4.4),
      new THREE.MeshBasicMaterial({
        map: makeFloorShadowTexture(),
        transparent: true,
        depthWrite: false,
      }),
    );
    floorShadow.rotation.x = -Math.PI * 0.5;
    floorShadow.position.set(0.10, FLOOR_Y + 0.002, 0.92);
    this.floorShadowMesh = floorShadow;
    this.root.add(floorShadow);

    // =========================================================================
    // 1) CLASSICAL TUFTED CRIMSON VELVET PIANO BENCH (with 4 tapered legs!)
    // =========================================================================
    const benchGroup = new THREE.Group();
    this.benchGroup = benchGroup;
    const benchW = 1.16;
    const benchD = 0.66;

    const cushion = new THREE.Mesh(new THREE.BoxGeometry(benchW, 0.11, benchD), velvetBenchMat);
    cushion.position.set(0, BENCH_TOP_Y - 0.055, BENCH_Z);
    benchGroup.add(cushion);

    // Subtle bevel piping around velvet cushion
    const cushionRim = new THREE.Mesh(new THREE.BoxGeometry(benchW + 0.03, 0.025, benchD + 0.03), crimsonFeltMat);
    cushionRim.position.set(0, BENCH_TOP_Y - 0.105, BENCH_Z);
    benchGroup.add(cushionRim);

    // Tufted brass buttons along visible outer cushion edges (shared geometry across all 4!)
    const benchBtnGeo = new THREE.SphereGeometry(0.014, 8, 6);
    for (const bx of [-0.42, 0.42]) {
      for (const bz of [-0.18, 0.18]) {
        const btn = new THREE.Mesh(benchBtnGeo, brassMat);
        btn.position.set(bx, BENCH_TOP_Y - 0.002, BENCH_Z + bz);
        benchGroup.add(btn);
      }
    }

    // Glossy wooden bench apron frame
    const apron = new THREE.Mesh(new THREE.BoxGeometry(benchW - 0.04, 0.065, benchD - 0.04), woodGlossMat);
    apron.position.set(0, BENCH_TOP_Y - 0.145, BENCH_Z);
    benchGroup.add(apron);

    // 4 Tapered bench legs with brass feet standing firmly at FLOOR_Y = 0 (shared leg & foot geometries!)
    const bLegGeo = new THREE.CylinderGeometry(0.034, 0.022, BENCH_TOP_Y - 0.18, 10);
    const bFootGeo = new THREE.CylinderGeometry(0.022, 0.020, 0.032, 10);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const lx = sx * (benchW * 0.5 - 0.09);
        const lz = BENCH_Z + sz * (benchD * 0.5 - 0.09);
        const bLeg = new THREE.Mesh(bLegGeo, woodDarkMat);
        bLeg.position.set(lx, (BENCH_TOP_Y - 0.18) * 0.5 + 0.015, lz);
        benchGroup.add(bLeg);
        const bFoot = new THREE.Mesh(bFootGeo, brassMat);
        bFoot.position.set(lx, 0.016, lz);
        benchGroup.add(bFoot);
      }
    }
    this.root.add(benchGroup);

    // =========================================================================
    // 2) SWEEPING S-CURVE CONCERT GRAND PIANO BODY (strictly facing the cat -Z!)
    // =========================================================================
    const grandRimShape = createGrandOutlineShape(0);
    const grandWellShape = createGrandOutlineShape(0.085);
    const rimHeight = CASE_TOP_Y - CASE_BOTTOM_Y;

    // Bottom soundboard floor slab (solid base of the curved grand body)
    const baseGeo = new THREE.ExtrudeGeometry(grandRimShape, {
      depth: 0.09,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.012,
      bevelSegments: 2,
      curveSegments: 28,
    });
    baseGeo.rotateX(-Math.PI * 0.5);
    const grandBase = new THREE.Mesh(baseGeo, woodGlossMat);
    grandBase.position.y = CASE_BOTTOM_Y;
    this.root.add(grandBase);

    // Hollowed glossy outer curved rim walls (using Shape with inner hole so interior is genuinely deep!)
    const rimWithHole = createGrandOutlineShape(0);
    rimWithHole.holes.push(grandWellShape);
    const rimGeo = new THREE.ExtrudeGeometry(rimWithHole, {
      depth: rimHeight - 0.08,
      bevelEnabled: true,
      bevelThickness: 0.012,
      bevelSize: 0.008,
      bevelSegments: 2,
      curveSegments: 28,
    });
    rimGeo.rotateX(-Math.PI * 0.5);
    const grandRim = new THREE.Mesh(rimGeo, woodGlossMat);
    grandRim.position.y = CASE_BOTTOM_Y + 0.08;
    this.root.add(grandRim);

    // Golden brass hairline accent along lower outer S-curve rim edge
    const outlinePts = grandRimShape.getSpacedPoints(72);
    const trimCurvePts = outlinePts.map((p) => new THREE.Vector3(p.x, CASE_BOTTOM_Y + 0.02, -p.y));
    const trimCurve = new THREE.CatmullRomCurve3(trimCurvePts, true);
    const rimTrim = new THREE.Mesh(new THREE.TubeGeometry(trimCurve, 84, 0.0085, 6, true), brassMat);
    this.root.add(rimTrim);

    // Warm Spruce Soundboard resting inside the curved well
    const sbGeo = new THREE.ExtrudeGeometry(grandWellShape, {
      depth: 0.02,
      bevelEnabled: false,
      curveSegments: 24,
    });
    sbGeo.rotateX(-Math.PI * 0.5);
    const soundboard = new THREE.Mesh(sbGeo, spruceMat);
    soundboard.position.y = CASE_BOTTOM_Y + 0.14;
    this.root.add(soundboard);

    // =========================================================================
    // 3) GOLDEN CAST-IRON HARP, OVERSTRUNG STRINGS & CRIMSON FELT INTERIOR
    // =========================================================================
    const harpGroup = new THREE.Group();
    const harpY = CASE_BOTTOM_Y + 0.175;

    // Golden curved harp plate
    const harpShape = createGrandOutlineShape(0.15);
    const harpGeo = new THREE.ExtrudeGeometry(harpShape, {
      depth: 0.022,
      bevelEnabled: false,
      curveSegments: 24,
    });
    harpGeo.rotateX(-Math.PI * 0.5);
    const harpPlate = new THREE.Mesh(harpGeo, harpGoldMat);
    harpPlate.position.y = harpY;
    harpGroup.add(harpPlate);

    // Dark tuning pinblock rail behind the fallboard
    const pinBlock = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.036, 0.14), woodDarkMat);
    pinBlock.position.set(0, harpY + 0.02, KEY_REAR_Z + 0.16);
    harpGroup.add(pinBlock);

    // Crimson felt tuning strip
    const innerFelt = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.022, 0.04), crimsonFeltMat);
    innerFelt.position.set(0, harpY + 0.036, KEY_REAR_Z + 0.24);
    harpGroup.add(innerFelt);

    // 3 Sculpted golden cast-iron structural struts radiating across the harp
    const strutSpecs: Array<[number, number, number, number]> = [
      [0.82, KEY_REAR_Z + 0.22, 0.78, 2.26],
      [0.24, KEY_REAR_Z + 0.22, 0.42, 2.34],
      [-0.44, KEY_REAR_Z + 0.22, -0.14, 1.84],
    ];
    for (const [x0, z0, x1, z1] of strutSpecs) {
      const a = new THREE.Vector3(x0, harpY + 0.038, z0);
      const b = new THREE.Vector3(x1, harpY + 0.038, z1);
      const dist = a.distanceTo(b);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.030, dist), harpGoldMat);
      strut.position.copy(a).lerp(b, 0.5);
      strut.lookAt(b);
      harpGroup.add(strut);
    }

    // 30 Individually Animated Strings + Ivory Wool-Felt Hammers + Ebony Dampers (1:1 per key!)
    // Grouped into `actionGroup` so when the grand lid closes in Front view, all ~210 internal action
    // meshes are cleanly culled & skipped for zero wasted GPU draw calls!
    const actionGroup = new THREE.Group();
    this.actionGroup = actionGroup;
    harpGroup.add(actionGroup);

    const mapleShankMat = new THREE.MeshLambertMaterial({
      color: 0xd8b27c,
    });
    const underfeltRedMat = new THREE.MeshLambertMaterial({
      color: 0xa62038,
    });
    const damperEbonyMat = new THREE.MeshStandardMaterial({
      color: 0x161922,
      emissive: 0x090b12,
      emissiveIntensity: 0.32,
      roughness: 0.24,
      metalness: 0.22,
    });
    const damperWhiteFeltMat = new THREE.MeshLambertMaterial({
      color: 0xf7f2e6,
      emissive: 0x262118,
      emissiveIntensity: 0.30,
    });
    const damperTrimMat = new THREE.MeshStandardMaterial({
      color: 0xe6c778,
      emissive: 0x3b2c0c,
      emissiveIntensity: 0.30,
      roughness: 0.28,
      metalness: 0.78,
    });

    // Shared low-poly action geometries (high FPS across mobile & desktop!)
    const shankGeo = new THREE.BoxGeometry(0.011, 0.010, 0.115);
    const hammerHeadGeo = new THREE.BoxGeometry(0.030, 0.048, 0.062);
    const underfeltGeo = new THREE.BoxGeometry(0.026, 0.018, 0.042);
    const damperHeadGeo = new THREE.BoxGeometry(0.031, 0.021, 0.074);
    const damperTrimGeo = new THREE.BoxGeometry(0.025, 0.005, 0.064);
    const damperFeltGeo = new THREE.BoxGeometry(0.029, 0.015, 0.068);
    const damperWireGeo = new THREE.CylinderGeometry(0.0042, 0.0042, 0.056, 5);
    // 1 shared unit cylinder geometry scaled across all 30 strings (saves 29 WebGL VBO allocations!)
    const unitStringGeo = new THREE.CylinderGeometry(1, 1, 1, 6);

    const bassCount = 8; // midi 48..55
    const trebleCount = PIANO_KEYS.length - bassCount; // 22 keys: midi 56..77

    for (let idx = 0; idx < PIANO_KEYS.length; idx++) {
      const k = PIANO_KEYS[idx];
      const isBass = idx < bassCount;
      let sx: number;
      let ex: number;
      let sz1: number;
      let sy: number;
      let radius: number;

      if (isBass) {
        const u = idx / Math.max(1, bassCount - 1); // 0 = C3 (+0.88) -> 1 = G3 (+0.48)
        sx = mix(0.88, 0.48, u);
        ex = mix(0.42, -0.06, u);
        sz1 = mix(2.36, 2.02, u);
        sy = harpY + 0.068;
        radius = 0.0064;
      } else {
        const ti = idx - bassCount;
        const u = ti / Math.max(1, trebleCount - 1); // 0 = G#3 (+0.43) -> 1 = F5 (-0.88)
        sx = mix(0.43, -0.88, u);
        ex = mix(0.47, -0.78, u);
        sz1 = mix(2.28, 1.38, Math.pow(u, 0.85));
        sy = harpY + 0.050;
        radius = 0.0044;
      }

      const sz0 = KEY_REAR_Z + 0.24; // 1.18 (right behind crimson tuning felt)
      const a = new THREE.Vector3(sx, sy, sz0);
      const b = new THREE.Vector3(ex, sy, sz1);
      const strDir = b.clone().sub(a);
      const strLen = strDir.length();
      const strMid = a.clone().lerp(b, 0.5);
      const strYaw = Math.atan2(ex - sx, sz1 - sz0);

      // 1) Individually resonating string mesh (reusing shared unitStringGeo!)
      const stringMat = (isBass ? copperStringMat : steelStringMat).clone();
      stringMat.emissive = new THREE.Color(0x000000);
      stringMat.emissiveIntensity = 0;
      const stringMesh = new THREE.Mesh(unitStringGeo, stringMat);
      stringMesh.scale.set(radius, strLen, radius);
      stringMesh.position.copy(strMid);
      stringMesh.quaternion.setFromUnitVectors(this.upVec, strDir.clone().normalize());
      actionGroup.add(stringMesh);

      // Helper to sample exact (x, z) along this string at world z
      const sampleStringX = (zTarget: number): number => {
        const t = Math.max(0.02, Math.min(0.95, (zTarget - sz0) / Math.max(0.05, sz1 - sz0)));
        return mix(sx, ex, t);
      };

      // 2) Ivory Wool-Felt Hammer in front strike bay (snaps UP to strike the string!)
      const pitchNorm = idx / Math.max(1, PIANO_KEYS.length - 1);
      const zHit = mix(1.34, 1.28, pitchNorm);
      const xHit = sampleStringX(zHit);

      const hammerPivot = new THREE.Group();
      hammerPivot.position.set(xHit, sy - 0.044, zHit - 0.105);
      hammerPivot.rotation.y = strYaw * 0.55;
      hammerPivot.rotation.x = 0.16; // rest angle tucked cleanly just under the string

      const shank = new THREE.Mesh(shankGeo, mapleShankMat);
      shank.position.set(0, 0, 0.055);
      hammerPivot.add(shank);

      const hammerHeadMat = new THREE.MeshStandardMaterial({
        color: 0xfbf6ea,
        emissive: 0x30281a,
        emissiveIntensity: 0.28,
        roughness: 0.72,
        metalness: 0.02,
      });
      const hammerHead = new THREE.Mesh(hammerHeadGeo, hammerHeadMat);
      hammerHead.position.set(0, 0.022, 0.105);
      hammerPivot.add(hammerHead);

      const underfelt = new THREE.Mesh(underfeltGeo, underfeltRedMat);
      underfelt.position.set(0, 0.004, 0.105);
      hammerPivot.add(underfelt);

      actionGroup.add(hammerPivot);

      // 3) Sculpted Ebony & White-Felt Damper Block resting right ON TOP of this string!
      //    Curves gracefully along the real Steinway damper line behind the hammer strike bay.
      const zDamp = mix(1.56, 1.35, Math.pow(pitchNorm, 0.82));
      const xDamp = sampleStringX(zDamp);
      const damperBaseY = sy + 0.015;

      const damperGroup = new THREE.Group();
      damperGroup.position.set(xDamp, damperBaseY, zDamp);
      damperGroup.rotation.y = strYaw;

      const damperFelt = new THREE.Mesh(damperFeltGeo, damperWhiteFeltMat);
      damperFelt.position.y = -0.002;
      damperGroup.add(damperFelt);

      const damperHead = new THREE.Mesh(damperHeadGeo, damperEbonyMat);
      damperHead.position.y = 0.014;
      damperGroup.add(damperHead);

      const damperTrim = new THREE.Mesh(damperTrimGeo, damperTrimMat);
      damperTrim.position.y = 0.026;
      damperGroup.add(damperTrim);

      const damperWire = new THREE.Mesh(damperWireGeo, brassMat);
      damperWire.position.y = -0.028;
      damperGroup.add(damperWire);

      actionGroup.add(damperGroup);

      this.actionUnits.set(k.midi, {
        midi: k.midi,
        isBass,
        stringMesh,
        stringMat,
        stringBasePos: strMid.clone(),
        hammerPivot,
        hammerHeadMat,
        damperGroup,
        damperBaseY,
        prevPressed: false,
        prevGlow: 0,
        hammerHit: 0,
        hammerHold: 0,
        damperLift: 0,
        vibeAmp: 0,
        vibePhase: idx * 0.73,
        vibeFreq: mix(40, 74, pitchNorm),
      });
    }

    // Decorative circular golden harp sound-holes on the bass plate
    for (const [hx, hz, hr] of [
      [0.64, 1.54, 0.08],
      [0.52, 1.88, 0.095],
      [0.14, 1.70, 0.075],
    ]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(hr, 0.012, 8, 16), brassMat);
      ring.rotation.x = Math.PI * 0.5;
      ring.position.set(hx, harpY + 0.025, hz);
      harpGroup.add(ring);
    }
    this.root.add(harpGroup);

    // =========================================================================
    // 4) HALF-PROPPED CONCERT GRAND LID (22° Salon Stick + Authentic Folded Front Flap)
    //    Starts cleanly at z = 1.24 (front flap folded back like a real Steinway in recital!)
    //    so cat's face, eyes & bowtie have wide open breathing room with ZERO overlap!
    // =========================================================================
    const lidPivot = new THREE.Group();
    lidPivot.position.set(CASE_HALF_W, CASE_TOP_Y + 0.005, 0);
    const LID_ANGLE = RECITAL_LID_ANGLE; // ~22° classic recital half-stick angle: reveals full golden harp & clears cat face!
    lidPivot.rotation.z = LID_ANGLE;
    this.lidPivot = lidPivot;

    const lidStartZ = 1.24;
    const foldedLidShape = createGrandOutlineShape(0, lidStartZ);
    const lidGeo = new THREE.ExtrudeGeometry(foldedLidShape, {
      depth: 0.030,
      bevelEnabled: true,
      bevelThickness: 0.007,
      bevelSize: 0.007,
      bevelSegments: 2,
      curveSegments: 28,
    });
    lidGeo.rotateX(-Math.PI * 0.5);
    lidGeo.translate(-CASE_HALF_W, 0, 0);
    const lidMesh = new THREE.Mesh(lidGeo, woodGlossMat);
    lidPivot.add(lidMesh);

    // Authentic folded-back front lid flap resting flush atop the main raised lid (z = 1.24..1.40, zero overhang!)
    const flapMesh = new THREE.Mesh(
      new THREE.BoxGeometry(CASE_HALF_W * 2 - 0.22, 0.020, 0.16),
      woodGlossMat,
    );
    flapMesh.position.set(-CASE_HALF_W + 0.08, 0.042, lidStartZ + 0.085);
    lidPivot.add(flapMesh);

    // Fine gold edge highlight along the front of the folded lid so it catches concert spotlight cleanly
    const lidFrontTrim = new THREE.Mesh(
      new THREE.BoxGeometry(CASE_HALF_W * 2 - 0.14, 0.010, 0.012),
      brassMat,
    );
    lidFrontTrim.position.set(-CASE_HALF_W + 0.04, 0.022, lidStartZ - 0.005);
    lidPivot.add(lidFrontTrim);

    // Brass hinge knuckles along the straight bass spine (shared geometry!)
    const lidHingeGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.09, 8);
    for (const hz of [1.34, 1.66, 1.96]) {
      const hinge = new THREE.Mesh(lidHingeGeo, brassMat);
      hinge.rotation.x = Math.PI * 0.5;
      hinge.position.set(0.005, 0.005, hz);
      lidPivot.add(hinge);
    }
    this.root.add(lidPivot);

    // Exact brass prop stick connecting treble inner rim to underside of propped lid (animates smoothly with lid!)
    const propTop = new THREE.Vector3(
      CASE_HALF_W + PROP_LOCAL_LID_X * Math.cos(LID_ANGLE),
      CASE_TOP_Y + 0.005 + PROP_LOCAL_LID_X * Math.sin(LID_ANGLE) - 0.008,
      PROP_Z,
    );
    const propDir = propTop.clone().sub(PROP_BASE_POS);
    this.propBaseLen = Math.max(0.05, propDir.length());
    const propStick = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.019, this.propBaseLen, 10),
      brassMat,
    );
    propStick.position.copy(PROP_BASE_POS).lerp(propTop, 0.5);
    propStick.quaternion.setFromUnitVectors(this.upVec, propDir.clone().normalize());
    this.propStick = propStick;
    this.root.add(propStick);

    const propCup = new THREE.Mesh(new THREE.CylinderGeometry(0.030, 0.022, 0.024, 10), brassMat);
    propCup.position.copy(propTop);
    this.propCup = propCup;
    this.root.add(propCup);

    // =========================================================================
    // 5) KEYBED, CHEEK BLOCKS, FALLBOARD & SLEEK MUSIC DESK (FACING THE CAT -Z!)
    // =========================================================================
    const keybedLen = WHITE_KEY_LEN + 0.10;
    const keybedCenterZ = KEY_REAR_Z - keybedLen * 0.5 + 0.04;

    // Glossy keybed tray underneath the 30 keys
    const keybedBase = new THREE.Mesh(
      new THREE.BoxGeometry(CASE_HALF_W * 2, 0.12, keybedLen),
      woodGlossMat,
    );
    keybedBase.position.set(0, KEYBED_Y - 0.08, keybedCenterZ);
    this.root.add(keybedBase);

    // Subtle brass inlay strip along front edge facing cat
    const keyFrontTrim = new THREE.Mesh(
      new THREE.BoxGeometry(CASE_HALF_W * 2 - 0.04, 0.012, 0.012),
      brassMat,
    );
    keyFrontTrim.position.set(0, KEYBED_Y - 0.07, KEY_FRONT_Z - 0.032);
    this.root.add(keyFrontTrim);

    // Left & Right sculpted cheek blocks framing the keyboard
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(
        new THREE.BoxGeometry(0.09, 0.18, keybedLen),
        woodGlossMat,
      );
      cheek.position.set(side * (KEYBED_WIDTH * 0.5 + 0.045), KEYBED_Y + 0.03, keybedCenterZ);
      this.root.add(cheek);
    }

    // Curved Fallboard behind keys (with golden KUROCAT logo facing -Z toward the cat!)
    const fallboard = new THREE.Mesh(
      new THREE.BoxGeometry(KEYBED_WIDTH + 0.06, 0.21, 0.08),
      woodGlossMat,
    );
    fallboard.position.set(0, KEYBED_Y + 0.09, KEY_REAR_Z + 0.03);
    this.root.add(fallboard);

    const maxAniso = this.intern.renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
    this.sheetMaxAniso = maxAniso;
    const logoTex = makeFallboardLogoTexture(maxAniso);
    const logoPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(0.54, 0.118),
      new THREE.MeshBasicMaterial({ map: logoTex, transparent: true }),
    );
    // Facing -Z (toward the cat!)
    logoPlane.rotation.y = Math.PI;
    logoPlane.position.set(0, KEYBED_Y + 0.122, KEY_REAR_Z - 0.014);
    this.logoPlaneMesh = logoPlane;
    this.root.add(logoPlane);

    // Crimson red felt key-back strip right in front of fallboard (facing cat)
    const felt = new THREE.Mesh(
      new THREE.BoxGeometry(KEYBED_WIDTH + 0.02, 0.022, 0.028),
      crimsonFeltMat,
    );
    felt.position.set(0, KEYBED_Y + 0.016, KEY_REAR_Z - 0.012);
    this.root.add(felt);

    // Compact Elegant Classical Sheet-Music Desk mounted on the fallboard, facing the cat (-Z)!
    // NOTE: The 1024×512 canvas & WebGL texture (~4.67 MB CPU+GPU) are LAZY-LOADED ONLY when the camera
    // enters a rear/over-the-shoulder angle where the front of the music desk is actually visible,
    // and IMMEDIATELY DISPOSED when switching back to front/recital/rhythm views!
    const musicDesk = new THREE.Group();
    musicDesk.position.set(-0.11, CASE_TOP_Y + 0.222, KEY_REAR_Z + 0.12);
    musicDesk.rotation.set(0.24, Math.PI, 0); // faces -Z (toward cat), tilted slightly back!
    const deskFrame = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.465, 0.024), woodDarkMat);
    musicDesk.add(deskFrame);
    // Use pure white tint + toneMapped:false + negative mipmap LOD bias (-0.75) so CJK sheet typography
    // stays razor-crisp on oblique 3D angles instead of over-blurring into Mip 3 (128×64).
    const sheetMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
      side: THREE.FrontSide,
    });
    sheetMat.customProgramCacheKey = () => 'kurocat-piano-sheet-sharp-v1';
    sheetMat.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv, -0.75 );
          diffuseColor *= sampledDiffuseColor;
        #endif`,
      );
    };
    const sheetFront = new THREE.Mesh(new THREE.PlaneGeometry(SHEET_PLANE_W, SHEET_PLANE_H), sheetMat);
    sheetFront.position.z = 0.015;
    sheetFront.visible = false;
    musicDesk.add(sheetFront);
    this.sheetMat = sheetMat;
    this.sheetFront = sheetFront;
    const deskLip = new THREE.Mesh(new THREE.BoxGeometry(1.00, 0.026, 0.058), brassMat);
    deskLip.position.set(0, -0.23, 0.022);
    musicDesk.add(deskLip);
    this.musicDesk = musicDesk;
    this.root.add(musicDesk);

    // =========================================================================
    // 6) THREE TAPERED CONCERT GRAND LEGS + BRASS CASTERS (Shared geometries!)
    // =========================================================================
    const legPositions: ReadonlyArray<[number, number]> = [
      [-0.90, 0.78], // Front-treble leg (foreground center!)
      [0.90, 0.78],  // Front-bass leg
      [0.48, 2.22],  // Rear curved-tail leg (far right!)
    ];
    const legTopY = CASE_BOTTOM_Y + 0.02;
    const legHeight = legTopY - 0.07;
    const legCapitalGeo = new THREE.BoxGeometry(0.16, 0.08, 0.16);
    const legColumnGeo = new THREE.CylinderGeometry(0.068, 0.042, legHeight, 8);
    const legCollarGeo = new THREE.CylinderGeometry(0.045, 0.040, 0.045, 10);
    const legForkGeo = new THREE.CylinderGeometry(0.024, 0.030, 0.035, 10);
    const legWheelGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.022, 12);

    for (const [lx, lz] of legPositions) {
      const legGroup = new THREE.Group();
      legGroup.position.set(lx, 0, lz);

      const capital = new THREE.Mesh(legCapitalGeo, woodGlossMat);
      capital.position.y = legTopY - 0.03;
      legGroup.add(capital);

      const column = new THREE.Mesh(legColumnGeo, woodGlossMat);
      column.position.y = 0.07 + legHeight * 0.5;
      legGroup.add(column);

      const collar = new THREE.Mesh(legCollarGeo, brassMat);
      collar.position.y = 0.075;
      legGroup.add(collar);

      const fork = new THREE.Mesh(legForkGeo, brassMat);
      fork.position.y = 0.042;
      legGroup.add(fork);

      const wheel = new THREE.Mesh(legWheelGeo, brassMat);
      wheel.rotation.z = Math.PI * 0.5;
      wheel.position.y = 0.028;
      legGroup.add(wheel);

      this.root.add(legGroup);
    }

    // =========================================================================
    // 7) ORNATE CONCERT GRAND PEDAL LYRE + 3 GOLDEN BRASS PEDALS!
    // =========================================================================
    const lyreGroup = new THREE.Group();
    lyreGroup.position.set(0.0, 0, 0.84);

    // Top mounting block under keybed
    const lyreTop = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, 0.12), woodGlossMat);
    lyreTop.position.y = CASE_BOTTOM_Y - 0.02;
    lyreGroup.add(lyreTop);

    // Two slender wooden lyre pillars + two gleaming central brass push-rods (shared geometries!)
    const lyrePillarGeo = new THREE.CylinderGeometry(0.022, 0.018, 0.58, 8);
    const lyreRodGeo = new THREE.CylinderGeometry(0.0075, 0.0075, 0.56, 6);
    for (const sx of [-1, 1]) {
      const pillar = new THREE.Mesh(lyrePillarGeo, woodGlossMat);
      pillar.position.set(sx * 0.12, 0.43, 0);
      lyreGroup.add(pillar);

      const rod = new THREE.Mesh(lyreRodGeo, brassMat);
      rod.position.set(sx * 0.036, 0.43, 0.01);
      lyreGroup.add(rod);

      // Diagonal wooden support brace back into piano underside belly
      const braceA = new THREE.Vector3(sx * 0.10, 0.17, 0.02);
      const braceB = new THREE.Vector3(sx * 0.14, CASE_BOTTOM_Y - 0.02, 0.58);
      const bDir = braceB.clone().sub(braceA);
      const brace = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, bDir.length(), 7), woodDarkMat);
      brace.position.copy(braceA).lerp(braceB, 0.5);
      brace.quaternion.setFromUnitVectors(this.upVec, bDir.clone().normalize());
      lyreGroup.add(brace);
    }

    // Bottom pedal box
    const pedalBox = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.10, 0.14), woodGlossMat);
    pedalBox.position.set(0, 0.13, 0);
    lyreGroup.add(pedalBox);

    // 3 Golden Brass Concert Pedals (shared pedal geometry!)
    const pedalGeo = new THREE.BoxGeometry(0.036, 0.018, 0.22);
    const pedalXs = [-0.085, 0.0, 0.085];
    for (let pi = 0; pi < 3; pi++) {
      const pedal = new THREE.Mesh(pedalGeo, brassMat);
      pedal.position.set(pedalXs[pi], 0.105, -0.11);
      pedal.rotation.x = 0.08;
      lyreGroup.add(pedal);
      if (pi === 0) {
        // Note: from pianist's perspective facing +Z, pianist's RIGHT foot (Damper) is at -X!
        this.damperPedalMesh = pedal;
      }
    }
    this.root.add(lyreGroup);

    // =========================================================================
    // 8) 30 INDIVIDUALLY PIVOTED 3D KEYS — FACING THE CAT (-Z)!
    //    Bass (midi 48, normX=0) on pianist's LEFT (+X) -> Treble (midi 77, normX=1)
    //    on pianist's RIGHT (-X). Zero crossed arms, 100% authentic pianist hands!
    // =========================================================================
    const whiteW = KEYBED_WIDTH / PIANO_WHITE_COUNT;
    const whiteGeo = new THREE.BoxGeometry(whiteW * 0.91, 0.056, WHITE_KEY_LEN);
    const blackGeo = new THREE.BoxGeometry(whiteW * 0.58, 0.058, BLACK_KEY_LEN);

    for (const k of PIANO_KEYS) {
      const pivot = new THREE.Group();
      const normX = (k.whitePos + 0.5) / PIANO_WHITE_COUNT;
      // Pianist faces +Z: pianist's left (bass, normX=0) is +X, right (treble, normX=1) is -X
      const wx = (0.5 - normX) * KEYBED_WIDTH;
      pivot.position.set(wx, KEYBED_Y + (k.isBlack ? 0.042 : 0.0), KEY_REAR_Z - 0.015);

      const baseColor = new THREE.Color(k.isBlack ? 0x181b24 : 0xfaf5ea);
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor.clone(),
        roughness: k.isBlack ? 0.24 : 0.30,
        metalness: k.isBlack ? 0.14 : 0.02,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
      });
      const mesh = new THREE.Mesh(k.isBlack ? blackGeo : whiteGeo, mat);
      const len = k.isBlack ? BLACK_KEY_LEN : WHITE_KEY_LEN;
      // Key extends toward -Z (directly toward the seated cat!)
      mesh.position.set(0, 0, -len * 0.5);
      mesh.userData.pianoMidi = k.midi;
      pivot.add(mesh);
      this.root.add(pivot);
      this.pickTargets.push(mesh);

      this.keyMeshes.set(k.midi, {
        midi: k.midi,
        isBlack: k.isBlack,
        pivot,
        mesh,
        mat,
        baseColor,
        worldX: wx,
        worldZ: KEY_REAR_Z - (k.isBlack ? 0.20 : 0.35),
        worldTopY: KEYBED_Y + (k.isBlack ? 0.072 : 0.032),
      });
    }

    // =========================================================================
    // 9) POOLED 3D FLOATING MUSICAL NOTE SPRITES
    // =========================================================================
    for (const glyph of ['♪', '♫', '♬', '✨']) {
      this.noteTextures.set(
        glyph,
        makeLabelTexture(glyph, '#fde68a', null, 96, 96, '700 62px Georgia, "Segoe UI Symbol", serif'),
      );
    }
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.noteTextures.get('♪')!,
        transparent: true,
        depthWrite: false,
        opacity: 0,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.root.add(sprite);
      this.notePool.push({ sprite, mat, active: false, particleId: -1 });
    }
  }

  /**
   * Option 1 ("🎀 1.白领结袖口" — 天生黑礼服 · 维也纳白领结 + 法式白袖口):
   * Treats the Black Cat's plush jet-black fur itself as the finest tailored velvet tailcoat!
   * Zero dark torso armor, zero thick arm handcuffs — only crisp luminous white Vienna concert accents:
   * - Slim 360° ivory standing wing-collar band + crisp folded wing-tip points
   * - Compact pleated ivory piqué V-plastron (leaves belly fluffy & natural!) with 2 silver-bezel onyx studs
   * - Hand-sculpted pure-white silk butterfly bowtie positioned cleanly BELOW the chin (y = 1.188)
   * - Sleek pure-white-only French shirt cuffs + miniature silver/onyx cufflinks hugging both wrists
   */
  private buildWhiteTieAttire(): void {
    const ivoryCottonMat = new THREE.MeshStandardMaterial({
      color: 0xfdfbf4,
      emissive: 0x302b22,
      emissiveIntensity: 0.36,
      roughness: 0.40,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const ivoryPleatMat = new THREE.MeshStandardMaterial({
      color: 0xe6dfd0,
      emissive: 0x1e1a14,
      emissiveIntensity: 0.24,
      roughness: 0.50,
      metalness: 0.02,
    });
    const whiteSilkFrontMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x38342d,
      emissiveIntensity: 0.40,
      roughness: 0.26,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const whiteSilkBackMat = new THREE.MeshStandardMaterial({
      color: 0xebe6db,
      emissive: 0x26231d,
      emissiveIntensity: 0.30,
      roughness: 0.36,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    const silverBezelMat = new THREE.MeshStandardMaterial({
      color: 0xe0e6f0,
      emissive: 0x2d3340,
      emissiveIntensity: 0.34,
      roughness: 0.20,
      metalness: 0.88,
    });
    const onyxStudMat = new THREE.MeshStandardMaterial({
      color: 0x0d1018,
      emissive: 0x06080f,
      emissiveIntensity: 0.22,
      roughness: 0.14,
      metalness: 0.38,
    });

    const registerDeform = (geo: THREE.BufferGeometry): void => {
      const pos = geo.attributes.position as THREE.BufferAttribute;
      this.deformableWhiteTieMeshes.push({
        geo,
        rest: new Float32Array(pos.array as Float32Array),
      });
    };
    const registerAnchor = (obj: THREE.Object3D): void => {
      this.whiteTieAnchors.push({
        obj,
        restPos: obj.position.clone(),
        restRotZ: obj.rotation.z,
      });
    };

    // 1) Slim Ivory Standing Collar Band (tucked top/bottom rim hugs the plush neck with ZERO air gap!)
    const collarBandGeo = buildTorsoShellGeometry(
      1.196,
      1.252,
      (v) => -0.004 + 0.014 * Math.sin(v * Math.PI),
      8,
      40,
      () => [-Math.PI, Math.PI],
    );
    registerDeform(collarBandGeo);
    this.whiteTieRoot.add(new THREE.Mesh(collarBandGeo, ivoryCottonMat));

    // Hairline luminous white silk tie strap wrapping flush right over the collar band
    const tieStrapGeo = buildTorsoShellGeometry(
      1.214,
      1.232,
      (v) => 0.006 + 0.007 * Math.sin(v * Math.PI),
      4,
      40,
      () => [-Math.PI, Math.PI],
    );
    registerDeform(tieStrapGeo);
    this.whiteTieRoot.add(new THREE.Mesh(tieStrapGeo, whiteSilkFrontMat));

    // 2) Compact Tailored Ivory Piqué V-Plastron (keeps the plump belly bare fluffy black fur!)
    const plastronGeo = buildTorsoShellGeometry(0.92, 1.212, 0.013, 12, 12, (v) => {
      const halfSpan = mix(0.032, 0.275, Math.pow(v, 0.68));
      return [-halfSpan, halfSpan];
    });
    registerDeform(plastronGeo);
    this.whiteTieRoot.add(new THREE.Mesh(plastronGeo, ivoryCottonMat));

    // Delicate vertical piqué shirt pleats
    for (const s of [-1, 1] as const) {
      const pleatPts: THREE.Vector3[] = [];
      for (let i = 0; i <= 6; i++) {
        const y = mix(0.96, 1.202, i / 6);
        const a = s * mix(0.032, 0.088, i / 6);
        const r = catRadiusAtY(y) + 0.0165;
        pleatPts.push(new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r * CAT_Z_SCALE));
      }
      const pleatGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pleatPts), 8, 0.0040, 5, false);
      registerDeform(pleatGeo);
      this.whiteTieRoot.add(new THREE.Mesh(pleatGeo, ivoryPleatMat));
    }

    // 3) 2 Restrained Silver-Bezel Black-Onyx Shirt Studs
    for (const sy of [1.088, 0.998]) {
      const sr = catRadiusAtY(sy) + 0.017;
      const studGrp = new THREE.Group();
      studGrp.position.set(0, sy, sr * CAT_Z_SCALE + 0.005);
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.020, 0.020, 0.009, 14), silverBezelMat);
      bezel.rotation.x = Math.PI * 0.5;
      studGrp.add(bezel);
      const onyx = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 10), onyxStudMat);
      onyx.scale.set(1, 1, 0.55);
      onyx.position.z = 0.004;
      studGrp.add(onyx);
      registerAnchor(studGrp);
      this.whiteTieRoot.add(studGrp);
    }

    // 4) Crisp Folded Ivory Wing-Tip Collar Points flanking the bowtie cleanly below chin!
    for (const s of [-1, 1] as const) {
      const wingShape = new THREE.Shape();
      wingShape.moveTo(0, 0.010);
      wingShape.quadraticCurveTo(s * 0.072, 0.032, s * 0.142, 0.032);
      wingShape.quadraticCurveTo(s * 0.146, -0.014, s * 0.114, -0.056);
      wingShape.quadraticCurveTo(s * 0.052, -0.042, 0, -0.028);
      wingShape.closePath();
      const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
        depth: 0.009,
        bevelEnabled: true,
        bevelThickness: 0.003,
        bevelSize: 0.0025,
        bevelSegments: 2,
      });
      const wing = new THREE.Mesh(wingGeo, ivoryCottonMat);
      const wy = 1.210;
      const wr = catRadiusAtY(wy) + 0.017;
      wing.position.set(s * 0.036, wy, wr * CAT_Z_SCALE + 0.008);
      wing.rotation.set(0.14, s * -0.34, s * 0.05);
      registerAnchor(wing);
      this.whiteTieRoot.add(wing);
    }

    // 5) Hand-Sculpted Pure-White Silk Butterfly Bowtie (snug against wing collar, 100% clear of chin!)
    const bowY = 1.186;
    const bowR = catRadiusAtY(bowY) + 0.034;
    const bowGroup = createSculptedBowtie(whiteSilkFrontMat, whiteSilkBackMat, whiteSilkFrontMat, 1.04);
    bowGroup.position.set(0, bowY, bowR * CAT_Z_SCALE + 0.014);
    registerAnchor(bowGroup);
    this.whiteTieRoot.add(bowGroup);

    // 6) Sleek Pure-White-Only French Shirt Cuffs + Tiny Silver/Onyx Cufflinks (NO dark sleeve ring!)
    for (const side of ['L', 'R'] as const) {
      const cuffGroup = new THREE.Group();
      const sideSign = side === 'L' ? 1 : -1;

      // Crisp folded pure-white French shirt cuff hugging the wrist right behind the fluffy paw
      const cuffBand = new THREE.Mesh(
        new THREE.CylinderGeometry(0.091, 0.095, 0.068, 16, 1, false),
        whiteSilkFrontMat,
      );
      cuffBand.renderOrder = 19;
      cuffGroup.add(cuffBand);

      // Subtle ivory hem bevel ring for crisp folded French-cuff thickness
      const hemLip = new THREE.Mesh(
        new THREE.TorusGeometry(0.092, 0.0075, 8, 18),
        ivoryPleatMat,
      );
      hemLip.rotation.x = Math.PI * 0.5;
      hemLip.position.y = 0.031;
      hemLip.renderOrder = 19;
      cuffGroup.add(hemLip);

      // Miniature brushed-silver & black-onyx cufflink on outer wrist side
      const linkBezel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015, 0.015, 0.008, 12),
        silverBezelMat,
      );
      linkBezel.rotation.z = Math.PI * 0.5;
      linkBezel.position.set(sideSign * 0.095, 0.002, 0.014);
      linkBezel.renderOrder = 19;
      cuffGroup.add(linkBezel);

      const linkOnyx = new THREE.Mesh(new THREE.SphereGeometry(0.010, 10, 8), onyxStudMat);
      linkOnyx.position.set(sideSign * 0.099, 0.002, 0.014);
      linkOnyx.renderOrder = 19;
      cuffGroup.add(linkOnyx);

      cuffGroup.userData.isPianoAttire = true;
      cuffGroup.visible = false;
      this.root.add(cuffGroup);
      this.whiteTieCuffs.push({ side, group: cuffGroup });
    }
  }

  /**
   * Option 2 ("🤍 2.奶油白礼服" — 奶油白修身短礼服 + 黑丝绸青果领 + 哑光黑领结 + 贯通长袖):
   * Iconic Royal Albert Hall / Summer Gala Ivory Dinner Jacket!
   * - Tailored cropped warm-cream wool jacket (y = 0.44..1.252, ZERO giant cape, clears tail & bench cleanly!)
   * - Lustrous matte black-silk Shawl Lapels (青果领) framing a crisp pure-white formal dress shirt
   * - Single black-silk covered waist button + discreet left-chest folded pocket square
   * - Sculpted matte black-silk butterfly bowtie cleanly below chin (y = 1.188)
   * - True continuous 3D dynamic Bézier warm-cream long sleeves from shoulder to wrist + crisp white French cuff edge!
   */
  private buildWhiteTuxAttire(): void {
    const creamWoolMat = new THREE.MeshStandardMaterial({
      color: 0xf4efe4, // Warm aristocratic ivory-cream dinner-jacket wool
      emissive: 0x2d281f,
      emissiveIntensity: 0.34,
      roughness: 0.52,
      metalness: 0.03,
      side: THREE.FrontSide,
    });
    const creamSleeveMat = new THREE.MeshStandardMaterial({
      color: 0xf4efe4,
      emissive: 0x2d281f,
      emissiveIntensity: 0.34,
      roughness: 0.52,
      metalness: 0.03,
      side: THREE.DoubleSide,
    });
    const creamLiningMat = new THREE.MeshStandardMaterial({
      color: 0xd9d0be, // Warm champagne inner lining so cropped edges look plush & bespoke
      emissive: 0x201c16,
      emissiveIntensity: 0.24,
      roughness: 0.48,
      metalness: 0.04,
      side: THREE.BackSide,
    });
    const shirtPureWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xffffff, // Crisp pure-white shirt contrasts cleanly against warm cream wool!
      emissive: 0x363638,
      emissiveIntensity: 0.36,
      roughness: 0.38,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const blackShawlSilkMat = new THREE.MeshStandardMaterial({
      color: 0x161a24, // Lustrous tailored matte black-silk shawl lapels & bowtie
      emissive: 0x0a0d16,
      emissiveIntensity: 0.36,
      roughness: 0.24,
      metalness: 0.26,
      side: THREE.DoubleSide,
    });
    const blackSilkFoldMat = new THREE.MeshStandardMaterial({
      color: 0x242a3a, // Soft silk highlight catchlight along bowtie front fold
      emissive: 0x101420,
      emissiveIntensity: 0.34,
      roughness: 0.22,
      metalness: 0.30,
      side: THREE.DoubleSide,
    });
    const silverTrimMat = new THREE.MeshStandardMaterial({
      color: 0xdce2ec,
      emissive: 0x2a2f3a,
      emissiveIntensity: 0.30,
      roughness: 0.20,
      metalness: 0.86,
    });

    const registerDeform = (geo: THREE.BufferGeometry): void => {
      const pos = geo.attributes.position as THREE.BufferAttribute;
      this.deformableWhiteTuxMeshes.push({
        geo,
        rest: new Float32Array(pos.array as Float32Array),
      });
    };
    const registerAnchor = (obj: THREE.Object3D): void => {
      this.whiteTuxAnchors.push({
        obj,
        restPos: obj.position.clone(),
        restRotZ: obj.rotation.z,
      });
    };

    // Shared exact front-opening contour for tailored cream jacket + seamless black shawl lapels!
    const jacketFrontOpen = (y: number): number => {
      if (y >= 0.68) {
        const t = Math.max(0, Math.min(1, (y - 0.68) / (1.252 - 0.68)));
        // Classic tuxedo V-cut: meets snugly at waist button (0.045 rad), opens smoothly to chest (0.34 rad)
        return mix(0.045, 0.34, Math.pow(t, 0.72));
      }
      // Tailored cropped cutaway curve below the single waist button (y = 0.44..0.68)
      const tb = Math.max(0, Math.min(1, (0.68 - y) / (0.68 - 0.44)));
      return mix(0.045, 0.34, Math.pow(tb, 1.35));
    };

    // 1) Crisp Pure-White Formal Dress Shirt Front nestled inside the V-opening
    const shirtGeo = buildTorsoShellGeometry(0.62, 1.248, 0.015, 14, 14, (v) => {
      const halfSpan = mix(0.14, 0.38, Math.pow(v, 0.55));
      return [-halfSpan, halfSpan];
    });
    registerDeform(shirtGeo);
    this.whiteTuxRoot.add(new THREE.Mesh(shirtGeo, shirtPureWhiteMat));

    // Hairline crisp white standing collar tucked snugly inside the black shawl collar (zero air gap!)
    const innerCollarGeo = buildTorsoShellGeometry(
      1.204,
      1.258,
      (v) => -0.003 + 0.015 * Math.sin(v * Math.PI),
      7,
      36,
      () => [-Math.PI, Math.PI],
    );
    registerDeform(innerCollarGeo);
    this.whiteTuxRoot.add(new THREE.Mesh(innerCollarGeo, shirtPureWhiteMat));

    // Single restrained black-onyx shirt stud centered cleanly in the white V-front
    const studY = 0.985;
    const studR = catRadiusAtY(studY) + 0.019;
    const studGrp = new THREE.Group();
    studGrp.position.set(0, studY, studR * CAT_Z_SCALE + 0.005);
    const sBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.008, 12), silverTrimMat);
    sBezel.rotation.x = Math.PI * 0.5;
    studGrp.add(sBezel);
    const sOnyx = new THREE.Mesh(new THREE.SphereGeometry(0.013, 10, 8), blackShawlSilkMat);
    sOnyx.scale.set(1, 1, 0.55);
    sOnyx.position.z = 0.003;
    studGrp.add(sOnyx);
    registerAnchor(studGrp);
    this.whiteTuxRoot.add(studGrp);

    // 2) Tailored Cropped Warm-Cream Dinner Jacket Shell (left & right halves with tiny Savile-Row rear vent!)
    for (const side of [-1, 1] as const) {
      const jacketGeo = buildTorsoShellGeometry(
        0.44,
        1.246,
        (v) => mix(0.028, 0.018, smoothstep(0.75, 1.0, v)),
        18,
        22,
        (_v, y) => {
          const open = jacketFrontOpen(y);
          const rearVent = mix(0.0, 0.055, smoothstep(0.58, 0.44, y));
          return side > 0 ? [open, Math.PI - rearVent] : [-(Math.PI - rearVent), -open];
        },
      );
      registerDeform(jacketGeo);
      this.whiteTuxRoot.add(new THREE.Mesh(jacketGeo, creamWoolMat));

      const liningGeo = jacketGeo.clone();
      registerDeform(liningGeo);
      this.whiteTuxRoot.add(new THREE.Mesh(liningGeo, creamLiningMat));
    }

    // 3) Lustrous Matte Black-Silk Shawl Lapels (青果领) sweeping continuously from back neck to waist button!
    const backShawlGeo = buildTorsoShellGeometry(
      1.196,
      1.254,
      (v) => 0.004 + 0.020 * Math.sin(v * Math.PI * 0.88 + 0.12),
      6,
      30,
      () => [0.28, Math.PI * 2 - 0.28],
    );
    registerDeform(backShawlGeo);
    this.whiteTuxRoot.add(new THREE.Mesh(backShawlGeo, blackShawlSilkMat));

    for (const side of [-1, 1] as const) {
      const lapelGeo = buildTorsoShellGeometry(
        0.665,
        1.246,
        (v) => mix(0.034, 0.024, smoothstep(0.70, 1.0, v)),
        16,
        8,
        (v, y) => {
          const open = Math.max(0.025, jacketFrontOpen(y) - 0.014);
          // Smooth rounded shawl lapel belly widest at mid-chest, tapering gracefully into waist & neck!
          const w = 0.045 + 0.135 * Math.sin(Math.pow(v, 0.78) * Math.PI * 0.88 + 0.14);
          return side > 0 ? [open, open + w] : [-(open + w), -open];
        },
      );
      registerDeform(lapelGeo);
      this.whiteTuxRoot.add(new THREE.Mesh(lapelGeo, blackShawlSilkMat));
    }

    // 4) Single Black-Silk Covered Waist Closure Button
    const btnY = 0.678;
    const btnR = catRadiusAtY(btnY) + 0.034;
    const waistBtn = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.012, 14), blackShawlSilkMat);
    waistBtn.rotation.x = Math.PI * 0.5;
    waistBtn.position.set(0, btnY, btnR * CAT_Z_SCALE + 0.008);
    registerAnchor(waistBtn);
    this.whiteTuxRoot.add(waistBtn);

    // 5) Discreet Left-Chest Welted Pocket + Crisp Folded Pocket Square (on cat's left +X chest!)
    const pktY = 0.99;
    const pktA = 0.54;
    const pktR = catRadiusAtY(pktY) + 0.034;
    const pocketGrp = new THREE.Group();
    pocketGrp.position.set(Math.sin(pktA) * pktR, pktY, Math.cos(pktA) * pktR * CAT_Z_SCALE + 0.006);
    pocketGrp.rotation.y = pktA;
    pocketGrp.rotation.z = -0.10;
    const welt = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.018, 0.014), blackShawlSilkMat);
    pocketGrp.add(welt);
    const sqShape = new THREE.Shape();
    sqShape.moveTo(-0.056, 0.006);
    sqShape.lineTo(-0.024, 0.054);
    sqShape.lineTo(0.012, 0.026);
    sqShape.lineTo(0.042, 0.048);
    sqShape.lineTo(0.056, 0.006);
    sqShape.closePath();
    const sqMesh = new THREE.Mesh(
      new THREE.ExtrudeGeometry(sqShape, { depth: 0.008, bevelEnabled: false }),
      shirtPureWhiteMat,
    );
    sqMesh.position.z = -0.006;
    pocketGrp.add(sqMesh);
    registerAnchor(pocketGrp);
    this.whiteTuxRoot.add(pocketGrp);

    // 6) Crisp Pure-White Wing-Tip Collar + Sculpted Matte Black-Silk Butterfly Bowtie (lowered to y = 1.188!)
    for (const s of [-1, 1] as const) {
      const wingShape = new THREE.Shape();
      wingShape.moveTo(0, 0.010);
      wingShape.quadraticCurveTo(s * 0.070, 0.030, s * 0.138, 0.030);
      wingShape.quadraticCurveTo(s * 0.142, -0.014, s * 0.112, -0.054);
      wingShape.quadraticCurveTo(s * 0.050, -0.040, 0, -0.026);
      wingShape.closePath();
      const wing = new THREE.Mesh(
        new THREE.ExtrudeGeometry(wingShape, {
          depth: 0.009,
          bevelEnabled: true,
          bevelThickness: 0.0025,
          bevelSize: 0.0025,
          bevelSegments: 2,
        }),
        shirtPureWhiteMat,
      );
      const wy = 1.210;
      const wr = catRadiusAtY(wy) + 0.022;
      wing.position.set(s * 0.036, wy, wr * CAT_Z_SCALE + 0.008);
      wing.rotation.set(0.14, s * -0.34, s * 0.04);
      registerAnchor(wing);
      this.whiteTuxRoot.add(wing);
    }

    const bowY = 1.186;
    const bowR = catRadiusAtY(bowY) + 0.038;
    const bowGroup = createSculptedBowtie(blackSilkFoldMat, blackShawlSilkMat, blackShawlSilkMat, 1.04);
    bowGroup.position.set(0, bowY, bowR * CAT_Z_SCALE + 0.014);
    registerAnchor(bowGroup);
    this.whiteTuxRoot.add(bowGroup);

    // 7) True Continuous 3D Dynamic Bézier Cream Long Sleeves + Pure-White French Cuff Lip!
    for (const side of ['L', 'R'] as const) {
      const sleeveGroup = new THREE.Group();
      const sideSign = side === 'L' ? 1 : -1;

      const tubeGeo = buildDynamicSleeveGeometry();
      const tubeMesh = new THREE.Mesh(tubeGeo, creamSleeveMat);
      tubeMesh.frustumCulled = false;
      tubeMesh.renderOrder = 19;
      sleeveGroup.add(tubeMesh);

      // Seamless rounded warm-cream shoulder cap joining jacket torso & dynamic sleeve with zero seam!
      const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.130, 14, 10), creamSleeveMat);
      shoulderCap.renderOrder = 19;
      sleeveGroup.add(shoulderCap);

      // Crisp pure-white French shirt cuff peeking cleanly out of the cream sleeve wrist + tiny black buttons!
      const cuffGroup = new THREE.Group();
      const shirtCuff = new THREE.Mesh(
        new THREE.CylinderGeometry(0.088, 0.091, 0.050, 16),
        shirtPureWhiteMat,
      );
      shirtCuff.position.y = 0.022;
      shirtCuff.renderOrder = 19;
      cuffGroup.add(shirtCuff);

      // Clean tailored cream sleeve hem rim right behind the peeking white cuff
      const sleeveHem = new THREE.Mesh(
        new THREE.TorusGeometry(0.096, 0.007, 8, 16),
        creamSleeveMat,
      );
      sleeveHem.rotation.x = Math.PI * 0.5;
      sleeveHem.position.y = -0.002;
      sleeveHem.renderOrder = 19;
      cuffGroup.add(sleeveHem);

      // Two miniature black-silk sleeve buttons along outer wrist + tiny silver/onyx cufflink
      for (const byOff of [-0.044, -0.020]) {
        const sBtn = new THREE.Mesh(new THREE.SphereGeometry(0.010, 8, 6), blackShawlSilkMat);
        sBtn.position.set(sideSign * 0.098, byOff, 0.014);
        sBtn.renderOrder = 19;
        cuffGroup.add(sBtn);
      }
      const cLink = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.008, 10), silverTrimMat);
      cLink.rotation.z = Math.PI * 0.5;
      cLink.position.set(sideSign * 0.091, 0.024, 0.012);
      cLink.renderOrder = 19;
      cuffGroup.add(cLink);

      sleeveGroup.add(cuffGroup);
      sleeveGroup.userData.isPianoAttire = true;
      sleeveGroup.visible = false;
      this.root.add(sleeveGroup);

      this.whiteTuxSleeves.push({
        side,
        group: sleeveGroup,
        tubeGeo,
        shoulderCap,
        cuffGroup,
      });
    }
  }

  /**
   * Option 3 ("🎼 3.肖邦领巾" — 肖邦浪漫派 · 象牙白多层褶皱真丝领巾 + 珍珠银胸针):
   * 19th-Century Parisian Salon Romanticism (Chopin / Liszt concert portrait)!
   * Keeps the Black Cat's fluffy torso & arms 100% free and natural (zero vest, zero cuffs!),
   * crowning the chest with a lush 3-tier sculpted ruffled ivory-silk Cravat / Jabot
   * fastened by a luminous South-Sea Pearl & brushed-silver brooch!
   */
  private buildChopinCravatAttire(): void {
    const silkTopMat = new THREE.MeshStandardMaterial({
      color: 0xfffdf8, // Luminous ivory-white top silk waterfall
      emissive: 0x363129,
      emissiveIntensity: 0.38,
      roughness: 0.30,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const silkMidMat = new THREE.MeshStandardMaterial({
      color: 0xf5efe3, // Warm pearl-ivory middle ruffled tier
      emissive: 0x2b261e,
      emissiveIntensity: 0.32,
      roughness: 0.36,
      metalness: 0.06,
      side: THREE.DoubleSide,
    });
    const silkDeepMat = new THREE.MeshStandardMaterial({
      color: 0xe8dfd0, // Soft champagne-ivory base cascade for rich 3D layered depth
      emissive: 0x221d16,
      emissiveIntensity: 0.26,
      roughness: 0.42,
      metalness: 0.04,
      side: THREE.DoubleSide,
    });
    const silverFiligreeMat = new THREE.MeshStandardMaterial({
      color: 0xe4eaf4,
      emissive: 0x303644,
      emissiveIntensity: 0.36,
      roughness: 0.18,
      metalness: 0.90,
    });
    const pearlMat = new THREE.MeshStandardMaterial({
      color: 0xfffaf0,
      emissive: 0x52483b,
      emissiveIntensity: 0.42,
      roughness: 0.12,
      metalness: 0.18,
    });

    const registerDeform = (geo: THREE.BufferGeometry, cravatFlutter = false): void => {
      const pos = geo.attributes.position as THREE.BufferAttribute;
      this.deformableCravatMeshes.push({
        geo,
        rest: new Float32Array(pos.array as Float32Array),
        cravatFlutter,
      });
    };
    const registerAnchor = (obj: THREE.Object3D): void => {
      this.cravatAnchors.push({
        obj,
        restPos: obj.position.clone(),
        restRotZ: obj.rotation.z,
      });
    };

    // 1) Soft Pleated Ivory-Silk High Stock Neckband (tucked 360° Regency wrap — zero neck gap!)
    const stockBandGeo = buildTorsoShellGeometry(
      1.186,
      1.250,
      (v) => -0.004 + 0.015 * Math.sin(v * Math.PI),
      8,
      40,
      () => [-Math.PI, Math.PI],
    );
    registerDeform(stockBandGeo, false);
    this.cravatRoot.add(new THREE.Mesh(stockBandGeo, silkMidMat));

    // Gentle diagonal silk wrap fold ribbon over the stock band
    const wrapFoldGeo = buildTorsoShellGeometry(
      1.198,
      1.236,
      (v) => 0.007 + 0.008 * Math.sin(v * Math.PI),
      5,
      32,
      () => [-Math.PI * 0.65, Math.PI * 0.65],
    );
    registerDeform(wrapFoldGeo, false);
    this.cravatRoot.add(new THREE.Mesh(wrapFoldGeo, silkTopMat));

    // 2) 3-Tier Sculpted Ruffled Ivory-Silk Cravat / Jabot Cascade (with subtle musical sway!)
    const tier3Geo = buildCravatTierGeometry(1.06, 0.80, 0.17, 0.35, 0.024, 0.048, 0.028, 5);
    registerDeform(tier3Geo, true);
    this.cravatRoot.add(new THREE.Mesh(tier3Geo, silkDeepMat));

    const tier2Geo = buildCravatTierGeometry(1.14, 0.91, 0.15, 0.29, 0.038, 0.062, 0.025, 4);
    registerDeform(tier2Geo, true);
    this.cravatRoot.add(new THREE.Mesh(tier2Geo, silkMidMat));

    const tier1Geo = buildCravatTierGeometry(1.202, 1.01, 0.12, 0.22, 0.050, 0.070, 0.022, 3);
    registerDeform(tier1Geo, true);
    this.cravatRoot.add(new THREE.Mesh(tier1Geo, silkTopMat));

    // 3) Soft Wrapped Ivory Silk Knot + Lustrous Oval South-Sea Pearl & Brushed-Silver Brooch (y = 1.175)
    const broochY = 1.175;
    const broochR = catRadiusAtY(broochY) + 0.054;
    const broochGrp = new THREE.Group();
    broochGrp.position.set(0, broochY, broochR * CAT_Z_SCALE + 0.018);

    // Sculpted soft silk gather pillow behind the brooch
    const silkGather = new THREE.Mesh(new THREE.SphereGeometry(0.066, 14, 10), silkTopMat);
    silkGather.scale.set(1.25, 0.78, 0.45);
    silkGather.position.z = -0.012;
    broochGrp.add(silkGather);

    // Brushed-silver oval filigree bezel frame
    const ovalBezel = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.0085, 10, 22), silverFiligreeMat);
    ovalBezel.scale.set(0.84, 1.14, 0.72);
    ovalBezel.position.z = 0.012;
    broochGrp.add(ovalBezel);

    // Lustrous South-Sea Pearl cabochon centerpiece
    const pearlCab = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 12), pearlMat);
    pearlCab.scale.set(0.84, 1.12, 0.62);
    pearlCab.position.z = 0.015;
    broochGrp.add(pearlCab);

    // Subtle silver micro-bead accents (top, bottom, left, right) + delicate teardrop pearl pendant
    for (const [bx, by] of [
      [0, 0.052],
      [0, -0.052],
      [-0.039, 0],
      [0.039, 0],
    ]) {
      const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 8, 6), silverFiligreeMat);
      bead.position.set(bx, by, 0.016);
      broochGrp.add(bead);
    }
    const dropPearl = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 10), pearlMat);
    dropPearl.scale.set(0.82, 1.25, 0.75);
    dropPearl.position.set(0, -0.072, 0.014);
    broochGrp.add(dropPearl);

    registerAnchor(broochGrp);
    this.cravatRoot.add(broochGrp);
  }

  /** Sync active attire mesh vertices & anchors in lockstep with the cat's exact GPU torso bend! */
  private updateCatAttireDeform(): void {
    const attire = this.perf.attire;
    this.ensureAttireBuilt(attire);
    const isWhiteTie = attire === 'white-tie';
    const isWhiteTux = attire === 'white-tux';
    const isCravat = attire === 'chopin-cravat';

    this.whiteTieRoot.visible = isWhiteTie;
    this.whiteTuxRoot.visible = isWhiteTux;
    this.cravatRoot.visible = isCravat;
    for (const c of this.whiteTieCuffs) c.group.visible = isWhiteTie;
    for (const s of this.whiteTuxSleeves) s.group.visible = isWhiteTux;

    if (!isWhiteTie && !isWhiteTux && !isCravat) return;

    const meshes = isWhiteTie
      ? this.deformableWhiteTieMeshes
      : isWhiteTux
        ? this.deformableWhiteTuxMeshes
        : this.deformableCravatMeshes;
    const anchors = isWhiteTie
      ? this.whiteTieAnchors
      : isWhiteTux
        ? this.whiteTuxAnchors
        : this.cravatAnchors;

    const bx = this.intern.bend.x;
    const bz = this.intern.bend.z;
    const sq = this.intern.bend.squash;
    const swellAmt = this.intern.bend.bellySwell;
    const headPitch = this.intern.headRot.pitch;
    const headYaw = this.intern.headRot.yaw;
    const headRoll = this.intern.headRot.roll;
    const swaySin = Math.sin(this.perf.swayPhase);
    const swayEnergy = this.perf.swayEnergy;

    // Skip redundant CPU vertex writes & GPU buffer re-uploads when torso + head pose haven't moved!
    const deformKey = `${attire}|${bx.toFixed(4)}|${bz.toFixed(4)}|${sq.toFixed(4)}|${swellAmt.toFixed(4)}|${headPitch.toFixed(4)}|${headYaw.toFixed(4)}|${headRoll.toFixed(4)}|${
      isCravat ? `${swaySin.toFixed(3)}|${swayEnergy.toFixed(3)}` : ''
    }`;
    if (deformKey === this.lastDeformKey) return;
    this.lastDeformKey = deformKey;

    const tmpDef = this.tmpDeformPt;
    for (const ref of meshes) {
      const pos = ref.geo.attributes.position as THREE.BufferAttribute;
      const arr = pos.array as Float32Array;
      const rest = ref.rest;
      const doCravatFlutter = ref.cravatFlutter === true;

      for (let i = 0; i < rest.length; i += 3) {
        const rx = rest[i];
        const ry = rest[i + 1];
        const rz = rest[i + 2];
        deformPointLikeCatBody(
          rx,
          ry,
          rz,
          bx,
          bz,
          sq,
          swellAmt,
          headPitch,
          headYaw,
          headRoll,
          tmpDef,
        );
        if (doCravatFlutter && ry < 1.18) {
          // Subtle Romantic silk ruffle breathing & musical phrasing sway along the lower cravat hem!
          const uDrop = smoothstep(1.18, 0.80, ry);
          tmpDef.x += swaySin * (0.010 + swayEnergy * 0.018) * uDrop;
          tmpDef.z += (0.005 + Math.abs(swaySin) * 0.010 * swayEnergy) * uDrop;
        }
        arr[i] = tmpDef.x;
        arr[i + 1] = tmpDef.y;
        arr[i + 2] = tmpDef.z;
      }
      pos.needsUpdate = true;
    }

    for (const anc of anchors) {
      deformPointLikeCatBody(
        anc.restPos.x,
        anc.restPos.y,
        anc.restPos.z,
        bx,
        bz,
        sq,
        swellAmt,
        headPitch,
        headYaw,
        headRoll,
        tmpDef,
      );
      anc.obj.position.copy(tmpDef);
    }
  }

  private syncFinishMaterial(): void {
    if (this.lightweightOccluder || this.woodMats.length < 2) return;
    if (this.currentFinish === this.perf.finish) return;
    this.currentFinish = this.perf.finish;
    if (this.currentFinish === 'walnut') {
      this.woodMats[0].color.setHex(0x633920);
      this.woodMats[0].emissive.setHex(0x140a04);
      this.woodMats[1].color.setHex(0x3f2212);
      this.woodMats[1].emissive.setHex(0x0d0603);
    } else {
      this.woodMats[0].color.setHex(0x222838);
      this.woodMats[0].emissive.setHex(0x0b0e16);
      this.woodMats[1].color.setHex(0x171c28);
      this.woodMats[1].emissive.setHex(0x080b12);
    }
  }

  public getCameraPreset(): PianoCameraPresetId {
    return this.cameraPreset;
  }

  public setDragWindowHandler(fn: (() => void) | null): void {
    this.onDragWindowRequested = fn;
  }

  public setFreeOrbitMode(enabled: boolean): void {
    this.freeOrbitMode = Boolean(enabled);
    if (!this.freeOrbitMode && this.orbitDragging) {
      this.orbitDragging = false;
      this.canvas.style.cursor = 'grab';
    }
    if (this.freeOrbitMode) {
      this.cancelPendingWinDrag();
    }
  }

  public isFreeOrbitMode(): boolean {
    return this.freeOrbitMode;
  }

  /**
   * Smoothly glide camera angle, target, zoom, Concert Grand lid, brass prop stick,
   * and music desk to a curated concert preset (`front` | `recital` | `back`).
   */
  public setCameraPreset(preset: PianoCameraPresetId, instant = false): void {
    this.cameraPreset = preset;
    const spec = CAMERA_PRESETS[preset];
    this.targetCamAnchor.set(spec.anchor[0], spec.anchor[1], spec.anchor[2]);
    this.targetRenderScale = spec.renderScale;

    if (!this.active) return;

    this.intern.orbitAzimuthTarget = spec.az;
    this.intern.orbitElevTarget = spec.el;
    if (instant) {
      this.intern.camAnchor.copy(this.targetCamAnchor);
      this.intern.renderScale = this.targetRenderScale;
      if (this.intern.sOrbitAz) {
        this.intern.sOrbitAz.x = spec.az;
        this.intern.sOrbitAz.v = 0;
      }
      if (this.intern.sOrbitEl) {
        this.intern.sOrbitEl.x = spec.el;
        this.intern.sOrbitEl.v = 0;
      }
      this.lidOpenCur = spec.lidOpen;
      this.deskOpenCur = spec.deskOpen;
      this.headYawBiasCur = spec.headYawBias;
      this.applyLidAndDeskPose();
    }
    this.intern.lastCamKey = '';
    this.intern.wakeRendering?.();
  }

  private applyLidAndDeskPose(): void {
    const curLidAngle = RECITAL_LID_ANGLE * this.lidOpenCur;
    if (this.lidPivot) {
      this.lidPivot.rotation.z = curLidAngle;
    }

    if (this.propStick && this.propCup) {
      const showProp = this.lidOpenCur > 0.14;
      this.propStick.visible = showProp;
      this.propCup.visible = showProp;
      if (showProp) {
        this.tmpPropTop.set(
          CASE_HALF_W + PROP_LOCAL_LID_X * Math.cos(curLidAngle),
          CASE_TOP_Y + 0.005 + PROP_LOCAL_LID_X * Math.sin(curLidAngle) - 0.008,
          PROP_Z,
        );
        this.tmpPropDir.copy(this.tmpPropTop).sub(PROP_BASE_POS);
        const len = Math.max(0.04, this.tmpPropDir.length());
        this.propStick.position.copy(PROP_BASE_POS).lerp(this.tmpPropTop, 0.5);
        this.propStick.scale.set(1, len / this.propBaseLen, 1);
        this.propStick.quaternion.setFromUnitVectors(this.upVec, this.tmpPropDir.normalize());
        this.propCup.position.copy(this.tmpPropTop);
      }
    }

    // Smoothly fold & tuck the music desk flat in front hero view so cat's bowtie/shirt/paws stay 100% clear!
    if (this.musicDesk) {
      const d = this.deskOpenCur;
      this.musicDesk.visible = d > 0.05;
      if (this.musicDesk.visible) {
        this.musicDesk.position.set(
          -0.11,
          mix(CASE_TOP_Y - 0.02, CASE_TOP_Y + 0.222, d),
          mix(KEY_REAR_Z + 0.16, KEY_REAR_Z + 0.12, d),
        );
        this.musicDesk.rotation.set(mix(1.48, 0.24, d), Math.PI, 0);
        this.musicDesk.scale.setScalar(mix(0.42, 1.0, d));
      }
    }
  }

  public setPerformerMode(mode: 'cat' | 'naiwa'): void {
    this.performerMode = mode;
    if (mode === 'naiwa' && !this.naiwa3d) {
      this.naiwa3d = new PianoNaiwa3D(this.root, () => {
        this.intern.wakeRendering?.();
      });
    }
    this.syncPerformerVisibility();
    this.intern.wakeRendering?.();
  }

  private hasPlaza3DAdapter(): boolean {
    if (this.performerMode === 'naiwa') return false;
    const adapter = this.intern.activeCustomAdapter;
    return Boolean(adapter && adapter.id !== 'naiwa');
  }

  private isPlaza3DPerformer(): boolean {
    if (this.performerMode === 'naiwa') return false;
    const adapter = this.intern.activeCustomAdapter;
    if (!adapter || adapter.id === 'naiwa') return false;
    return adapter.isReady?.() !== false;
  }

  private computePawKeyTarget(side: 'L' | 'R', out: THREE.Vector3): THREE.Vector3 {
    const paw = this.perf.paws[side];
    const effectivePawX = this.duetActive
      ? this.duetSeatX < 0
        ? 0.57 + paw.x * 0.40
        : 0.03 + paw.x * 0.40
      : paw.x;
    const targetX = (0.5 - effectivePawX) * KEYBED_WIDTH;
    const targetZ = KEY_REAR_Z - (paw.onBlack ? 0.22 : 0.36);
    const hoverLift = (1 - paw.press) * 0.135;
    const targetY = KEYBED_Y + (paw.onBlack ? 0.132 : 0.096) + hoverLift - paw.press * 0.028;
    return out.set(targetX, targetY, targetZ);
  }

  private updatePlaza3DPerformer(safeDt: number): void {
    const adapter = this.intern.activeCustomAdapter;
    if (!adapter || adapter.id === 'naiwa' || adapter.isReady?.() === false) return;

    const seatX = this.duetActive ? this.duetSeatX : 0;
    const rootScale = this.duetActive ? 0.68 : 0.88;
    if (this.benchGroup) {
      this.benchGroup.visible = true;
      this.benchGroup.scale.x = this.duetActive ? 2.34 : 1.0;
    }
    this.intern.setSeatedCatVisible?.(false);
    adapter.setVisible(true);

    // Keep underlying catRoot aligned to bench seat for consistent matrix / capture hygiene
    this.intern.catRoot.scale.setScalar(rootScale);
    this.intern.catRoot.position.set(seatX, CAT_BASE_Y, CAT_BASE_Z);
    this.intern.catRoot.updateMatrix();
    this.intern.catRoot.updateMatrixWorld(false);

    if (!adapter.update) {
      if (adapter.root) {
        adapter.root.position.set(seatX, CAT_BASE_Y, CAT_BASE_Z);
        adapter.root.rotation.set(0, 0, 0);
        adapter.root.scale.setScalar(rootScale);
        adapter.root.updateMatrixWorld(true);
      }
      return;
    }

    const sway = Math.sin(this.perf.swayPhase);
    const swayEnergy = this.perf.swayEnergy;
    const soulful = this.perf.soulfulAmt;
    const pawBass = this.perf.paws.L; // Anatomical LEFT hand (+X, bass) -> adapter viewerRightArm / rightPawWorld
    const pawTreble = this.perf.paws.R; // Anatomical RIGHT hand (-X, treble) -> adapter viewerLeftArm / leftPawWorld

    // Natural periodic blink (phase-accumulated, zero elapsed * dynamicFreq glitches!)
    let blinkPulse = 0;
    if (this.plazaBlinkPhase > 0) {
      this.plazaBlinkPhase += safeDt / 0.16;
      if (this.plazaBlinkPhase >= 1) {
        this.plazaBlinkPhase = 0;
        const jitter = Math.sin(this.intern.elapsed * 1.7 + this.perf.swayPhase) * 0.5 + 0.5;
        this.plazaBlinkTimer = 2.6 + jitter * 2.6;
      } else {
        blinkPulse = Math.sin(this.plazaBlinkPhase * Math.PI);
      }
    } else {
      this.plazaBlinkTimer -= safeDt;
      if (this.plazaBlinkTimer <= 0) {
        this.plazaBlinkPhase = 0.001;
      }
    }

    const fs = this.plazaFrameState;
    fs.elapsed = this.intern.elapsed;
    fs.dt = safeDt;
    fs.rootPos.set(
      seatX,
      CAT_BASE_Y + Math.abs(sway) * (0.006 + swayEnergy * 0.010),
      CAT_BASE_Z,
    );
    fs.rootRot.set(
      0.032 + swayEnergy * 0.022 - soulful * 0.016,
      -this.perf.lookX * 0.045 - sway * 0.018,
      sway * (0.024 + swayEnergy * 0.030) +
        this.perf.soulfulDir * 0.036 * soulful +
        (pawBass.press - pawTreble.press) * 0.024,
    );
    fs.rootScale = rootScale;

    this.computePawKeyTarget('R', fs.leftPawWorld);
    this.computePawKeyTarget('L', fs.rightPawWorld);

    const rootName = adapter.root?.name ?? '';
    const isPulseTapAdapter =
      rootName.startsWith('PlazaProcedural3D_') || rootName.startsWith('Sprite2DCharacter3D_');
    fs.leftPawActive = true;
    fs.rightPawActive = true;
    fs.leftPawDown = !this.privacyMode && pawTreble.press > 0.28;
    fs.rightPawDown = !this.privacyMode && pawBass.press > 0.28;
    // Procedural 3D & 2D-standee adapters pulse strikes via `leftPawDown || leftPawMode === 'key'`;
    // GLB 3D adapters use `leftPawMode === 'key'` to keep 2-bone IK hands poised over the keys.
    fs.leftPawMode = isPulseTapAdapter ? (fs.leftPawDown ? 'key' : 'rest') : 'key';
    fs.rightPawMode = isPulseTapAdapter ? (fs.rightPawDown ? 'key' : 'rest') : 'key';

    fs.tailActive = false;
    fs.tailReach = 0;

    const avgHandNorm = (pawBass.x + pawTreble.x) * 0.5;
    fs.lookX = Math.max(
      -1,
      Math.min(
        1,
        -this.perf.lookX * 0.52 +
          (0.5 - avgHandNorm) * 0.55 -
          sway * 0.14 +
          this.headYawBiasCur * 1.4,
      ),
    );
    fs.lookY = Math.max(
      -1,
      Math.min(1, -0.26 + soulful * 0.44 + this.perf.blissAmt * 0.14 - Math.abs(sway) * 0.06),
    );

    const autoEnergy = this.perf.catAutoPlaying
      ? Math.min(0.4, swayEnergy * 0.45)
      : swayEnergy * 0.25;
    fs.blinkAmt = this.privacyMode
      ? 1
      : Math.max(blinkPulse, soulful > 0.32 ? Math.min(1, soulful) : 0);
    fs.happyAmt = this.privacyMode
      ? 0
      : Math.max(
          0,
          Math.min(1, this.perf.blissAmt * 0.85 + this.perf.takeoverBlend * 0.35 + soulful * 0.25),
        );
    fs.crossAmt = 0;
    fs.curiousAmt = 0;
    fs.sleepAmt = 0;
    fs.privacyAmt = this.privacyMode ? 1 : 0;
    fs.petEnergy = 0;
    fs.boopAmt = 0;
    fs.chinAmt = 0;
    fs.dizzyAmt = 0;
    fs.scruffAmt = 0;
    fs.scruffSwing = 0;
    fs.peekEdge = 'none';
    fs.peekAmt = 0;
    fs.typingEnergy = Math.min(1, pawBass.press + pawTreble.press + autoEnergy);
    fs.squash =
      -0.08 * Math.sin(this.perf.swayPhase * 2) * swayEnergy +
      (pawBass.press + pawTreble.press) * 0.04;
    fs.bodyBob = Math.max(
      0,
      Math.min(1, 0.22 + swayEnergy * 0.48 + (pawBass.press + pawTreble.press) * 0.18),
    );
    fs.mouseActive = false;
    fs.mouseLeftDown = false;
    fs.mouseRightDown = false;
    fs.knitAmt = 0;
    fs.knitPhase = 0;
    fs.knitGlanceAmt = 0;
    fs.thinkAmt = 0;
    fs.thinkPhase = 0;
    fs.renderStyle = '3d';
    fs.skin = this.intern.currentSkin ?? DEFAULT_PLAZA_FALLBACK_SKIN;

    adapter.update(fs);
    adapter.root?.updateMatrixWorld(true);
  }

  public syncPerformerVisibility(): void {
    if (!this.active) {
      this.naiwa3d?.setActive(false);
      return;
    }
    const isNaiwa = this.performerMode === 'naiwa';
    const isPlaza3D = this.isPlaza3DPerformer();
    this.lastPlaza3DActive = isPlaza3D;
    this.lastPlazaAdapter = isPlaza3D ? (this.intern.activeCustomAdapter ?? null) : null;

    if (this.intern.catShadow) this.intern.catShadow.visible = false;

    if (isNaiwa) {
      if (this.benchGroup) this.benchGroup.visible = false;
      // Hide the desk-mode Naiwa adapter during piano mode so two Naiwas never overlap!
      this.intern.activeCustomAdapter?.setVisible(false);
      this.intern.setSeatedCatVisible?.(false);
      this.whiteTieRoot.visible = false;
      this.whiteTuxRoot.visible = false;
      this.cravatRoot.visible = false;
      for (const c of this.whiteTieCuffs) c.group.visible = false;
      for (const s of this.whiteTuxSleeves) s.group.visible = false;
      if (this.occluderAttireLights) this.occluderAttireLights.visible = false;
      this.naiwa3d?.setActive(true);
    } else if (isPlaza3D) {
      if (this.benchGroup) this.benchGroup.visible = true;
      this.intern.activeCustomAdapter?.setVisible(true);
      this.intern.setSeatedCatVisible?.(false);
      // Hide cat-only piano attire so tailcoats/cuffs never clip through Plaza 3D open characters
      this.whiteTieRoot.visible = false;
      this.whiteTuxRoot.visible = false;
      this.cravatRoot.visible = false;
      for (const c of this.whiteTieCuffs) c.group.visible = false;
      for (const s of this.whiteTuxSleeves) s.group.visible = false;
      if (this.occluderAttireLights) this.occluderAttireLights.visible = false;
      this.naiwa3d?.setActive(false);
    } else {
      if (this.benchGroup) this.benchGroup.visible = true;
      if (this.hasPlaza3DAdapter()) {
        // Keep async-loading Plaza GLB adapter armed (`visible = true`) while showing fallback cat until ready
        this.intern.activeCustomAdapter?.setVisible(true);
      } else {
        this.intern.activeCustomAdapter?.setVisible(false);
      }
      this.intern.setSeatedCatVisible?.(true);
      if (this.occluderAttireLights) this.occluderAttireLights.visible = true;
      this.setCatArmsSolidOpaque(true);
      this.ensureAttireBuilt(this.perf.attire);
      this.whiteTieRoot.visible = this.perf.attire === 'white-tie';
      this.whiteTuxRoot.visible = this.perf.attire === 'white-tux';
      this.cravatRoot.visible = this.perf.attire === 'chopin-cravat';
      for (const c of this.whiteTieCuffs) c.group.visible = this.perf.attire === 'white-tie';
      for (const s of this.whiteTuxSleeves) s.group.visible = this.perf.attire === 'white-tux';
      this.naiwa3d?.setActive(false);
    }
  }

  private setCatArmsSolidOpaque(solid: boolean): void {
    for (const arm of this.intern.arms) {
      const limbObj = arm.limb as unknown as {
        fill?: { mesh?: THREE.Mesh };
        caps?: THREE.Mesh[];
      };
      const meshes: THREE.Mesh[] = [];
      if (limbObj.fill?.mesh) meshes.push(limbObj.fill.mesh);
      if (Array.isArray(limbObj.caps)) meshes.push(...limbObj.caps);
      for (const m of meshes) {
        const mat = m.material as THREE.ShaderMaterial | undefined;
        if (!mat) continue;
        if (mat.uniforms?.uArmOpaque) {
          mat.uniforms.uArmOpaque.value = solid ? 1.0 : 0.0;
        }
        const wantTrans = !solid;
        if (mat.transparent !== wantTrans) {
          mat.transparent = wantTrans;
          mat.depthWrite = true;
          mat.needsUpdate = true;
        }
      }
    }
  }

  public start(): void {
    if (this.active) return;
    this.active = true;
    this.setCatArmsSolidOpaque(true);
    this.savedCamAnchor.copy(this.intern.camAnchor);
    this.savedOrbitAz = this.intern.orbitAzimuthTarget;
    this.savedOrbitEl = this.intern.orbitElevTarget;
    this.savedRenderScale = this.intern.renderScale;

    if (this.intern.desk?.deskGroup) {
      this.intern.desk.deskGroup.visible = false;
      this.intern.desk.deskGroup.position.y = -2.4;
    }
    this.root.visible = true;
    this.applyDuetOccluderState();
    this.syncPerformerVisibility();
    if (this.isPlaza3DPerformer()) {
      this.updatePlaza3DPerformer(0.001);
    }

    // Snap cleanly into the currently selected Concert Grand camera preset!
    this.setCameraPreset(this.cameraPreset, true);

    this.engine3d.setExternalRenderHook((dt) => this.stepFrame(dt), { drivesCustomAdapter: true });
    if (!this.lightweightOccluder) {
      this.canvas.addEventListener('pointerdown', this.onPointerDown);
      this.canvas.addEventListener('mousedown', this.onMouseDownFallback);
      this.canvas.addEventListener('dblclick', this.onDoubleClick);
      window.addEventListener('pointermove', this.onPointerMove);
      window.addEventListener('mousemove', this.onMouseMoveFallback);
      window.addEventListener('pointerup', this.onPointerUp);
      window.addEventListener('mouseup', this.onPointerUp);
      window.addEventListener('pointercancel', this.onPointerUp);
      window.addEventListener('blur', this.onWindowBlur);
    }
  }

  private isAttireDescendant(obj: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = obj;
    while (cur && cur !== this.root) {
      if (cur.userData?.isPianoAttire) return true;
      cur = cur.parent;
    }
    return false;
  }

  /**
   * Configures or resets depth-only occlusion on the piano & bench meshes inside `this.root`.
   * Crucially uses `renderOrder = -100` (strictly below `catRoot`'s `0`, arms' `18`, cuffs' `19`,
   * paws' `20`, and accessories' `24-25`) with `colorWrite = false, depthWrite = true, transparent = false`
   * so the invisible occluder populates the GPU depth buffer BEFORE the guest cat draws — clipping the
   * guest cat's lower belly, hind paws, and tail 100% identically to the host grand piano!
   */
  private applyDuetOccluderState(): void {
    if (this.lightweightOccluder) {
      if (this.occluderMat) {
        let changed = false;
        if (this.occluderMat.colorWrite !== false) {
          this.occluderMat.colorWrite = false;
          changed = true;
        }
        if (!this.occluderMat.depthWrite) {
          this.occluderMat.depthWrite = true;
          changed = true;
        }
        if (this.occluderMat.transparent) {
          this.occluderMat.transparent = false;
          changed = true;
        }
        if (changed) {
          this.occluderMat.needsUpdate = true;
        }
      }
      this.appliedDuetOccluder = true;
      return;
    }
    const occlude = this.duetOccluder;
    if (this.floorShadowMesh) {
      this.floorShadowMesh.visible = !occlude;
    }
    if (this.logoPlaneMesh) {
      this.logoPlaneMesh.visible = !occlude;
    }
    const targetRenderOrder = occlude ? -100 : 0;
    const targetColorWrite = !occlude;

    this.root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj === this.floorShadowMesh || obj === this.logoPlaneMesh) return;
      if (this.isAttireDescendant(obj)) return;
      if (obj.renderOrder !== targetRenderOrder) {
        obj.renderOrder = targetRenderOrder;
      }
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        let changed = false;
        if (m.colorWrite !== targetColorWrite) {
          m.colorWrite = targetColorWrite;
          changed = true;
        }
        if (!m.depthWrite) {
          m.depthWrite = true;
          changed = true;
        }
        if (occlude && m.transparent) {
          m.transparent = false;
          changed = true;
        }
        if (changed) {
          m.needsUpdate = true;
        }
      }
    });

    if (occlude) {
      for (const slot of this.notePool) {
        slot.sprite.visible = false;
      }
    }
    this.appliedDuetOccluder = occlude;
  }

  /**
   * Re-enforces depth-only piano occlusion, solid cat arms, and world matrices on demand
   * (called after guest skin/appearance updates and right before shared-pose result capture).
   */
  public ensureDuetOccluderReady(): void {
    if (!this.active) return;
    if (this.intern.desk?.deskGroup) {
      this.intern.desk.deskGroup.position.y = -2.4;
      this.intern.desk.deskGroup.visible = false;
    }
    if (this.intern.catShadow) this.intern.catShadow.visible = false;
    this.root.visible = true;
    this.syncPerformerVisibility();
    const isPlaza3D = this.isPlaza3DPerformer();
    if (this.performerMode !== 'naiwa' && !isPlaza3D) {
      this.setCatArmsSolidOpaque(true);
    }
    if (this.duetActive) {
      if (this.benchGroup) this.benchGroup.scale.x = 2.34;
      this.intern.catRoot.scale.setScalar(isPlaza3D ? 0.68 : 0.70);
      this.intern.catRoot.position.set(this.duetSeatX, CAT_BASE_Y, CAT_BASE_Z);
    }
    if (isPlaza3D) {
      this.updatePlaza3DPerformer(0.001);
    }
    this.applyDuetOccluderState();
    this.root.updateMatrixWorld(true);
    this.intern.catRoot.updateMatrixWorld(true);
    this.intern.activeCustomAdapter?.root?.updateMatrixWorld(true);
  }

  /** Enables two-cat side-by-side concert grand seating right on the live transparent desktop stage! */
  public setDuetSeating(active: boolean, seatX = -0.56, occluderOnly = false): void {
    this.duetActive = active;
    this.duetSeatX = active ? seatX : 0;
    this.duetOccluder = this.lightweightOccluder || (active && occluderOnly);
    if (this.benchGroup) {
      this.benchGroup.scale.x = active ? 2.34 : 1.0;
    }
    if (!active) {
      this.intern.catRoot.scale.setScalar(0.90);
      this.intern.catRoot.position.set(0, CAT_BASE_Y, CAT_BASE_Z);
    }
    if (this.active) {
      this.syncPerformerVisibility();
      if (this.isPlaza3DPerformer()) {
        this.updatePlaza3DPerformer(0.001);
      } else if (this.performerMode !== 'naiwa') {
        this.setCatArmsSolidOpaque(true);
      }
    }
    this.applyDuetOccluderState();
    this.intern.wakeRendering?.();
  }

  public stop(handoffToExclusive = false): void {
    if (!this.active) return;
    this.active = false;
    this.lastPlaza3DActive = false;
    this.lastPlazaAdapter = null;
    this.duetActive = false;
    this.duetSeatX = 0;
    this.duetOccluder = this.lightweightOccluder;
    if (!this.lightweightOccluder && this.appliedDuetOccluder) {
      this.applyDuetOccluderState();
    }
    if (this.benchGroup) this.benchGroup.scale.x = 1.0;
    this.intern.catRoot.scale.setScalar(0.90);
    this.unloadSheetMusic();
    this.setCatArmsSolidOpaque(false);
    this.engine3d.setExternalRenderHook(null);
    this.naiwa3d?.setActive(false);
    if (this.intern.activeCustomAdapter) {
      this.intern.activeCustomAdapter.setVisible(true);
      const customReady = this.intern.activeCustomAdapter.isReady?.() !== false;
      this.intern.setSeatedCatVisible?.(!customReady);
      if (this.intern.activeCustomAdapter.root) {
        this.intern.activeCustomAdapter.root.position.copy(this.intern.homePos);
        this.intern.activeCustomAdapter.root.rotation.set(0, 0, 0);
        this.intern.activeCustomAdapter.root.scale.setScalar(0.90);
        this.intern.activeCustomAdapter.root.updateMatrixWorld(true);
      }
    } else {
      this.intern.setSeatedCatVisible?.(true);
    }
    this.root.visible = false;
    this.whiteTieRoot.visible = false;
    this.whiteTuxRoot.visible = false;
    this.cravatRoot.visible = false;
    for (const c of this.whiteTieCuffs) c.group.visible = false;
    for (const s of this.whiteTuxSleeves) s.group.visible = false;
    if (!handoffToExclusive && this.intern.desk?.deskGroup) {
      this.intern.desk.deskGroup.visible = true;
      this.intern.desk.deskGroup.position.y = 0;
    }
    this.intern.catRoot.position.copy(this.intern.homePos);

    this.intern.camAnchor.copy(this.savedCamAnchor);
    this.intern.orbitAzimuthTarget = this.savedOrbitAz;
    this.intern.orbitElevTarget = this.savedOrbitEl;
    this.intern.renderScale = this.savedRenderScale;
    this.intern.lastCamKey = '';
    if (!handoffToExclusive) {
      this.intern.wakeRendering?.();
    }

    if (!this.lightweightOccluder) {
      this.canvas.removeEventListener('pointerdown', this.onPointerDown);
      this.canvas.removeEventListener('mousedown', this.onMouseDownFallback);
      this.canvas.removeEventListener('dblclick', this.onDoubleClick);
      window.removeEventListener('pointermove', this.onPointerMove);
      window.removeEventListener('mousemove', this.onMouseMoveFallback);
      window.removeEventListener('pointerup', this.onPointerUp);
      window.removeEventListener('mouseup', this.onPointerUp);
      window.removeEventListener('pointercancel', this.onPointerUp);
      window.removeEventListener('blur', this.onWindowBlur);
      this.canvas.style.cursor = '';
    }
    if (this.pointerMidi !== null) {
      this.perf.releaseKey(this.pointerMidi);
      this.pointerMidi = null;
    }
    this.pointerDown = false;
    this.orbitDragging = false;
    this.cancelPendingWinDrag();
  }

  public isActive(): boolean {
    return this.active;
  }

  public setPrivacyMode(active: boolean): void {
    const next = Boolean(active);
    if (this.privacyMode === next) return;
    this.privacyMode = next;
    this.intern.wakeRendering?.();
  }

  /**
   * Synchronously renders an open-lid 3/4 recital closeup snapshot of the cat playing
   * the grand piano (even during zoomed-out rhythm presets) and tightly crops transparent
   * borders so both the result card and 9:16 poster display a crisp, large hero image.
   */
  public captureFrameDataUrl(): string | null {
    if (!this.active) return null;
    const renderer = this.intern?.renderer;
    const scene = this.intern?.scene;
    const camera = this.intern?.camera;
    if (
      !renderer ||
      !scene ||
      !camera ||
      !this.canvas ||
      this.canvas.width <= 0 ||
      this.canvas.height <= 0 ||
      this.engine3d.isContextLost?.()
    ) {
      return null;
    }

    const wasRhythmFraming =
      this.cameraPreset === 'rhythm' ||
      this.cameraPreset === 'rhythm-mobile' ||
      this.cameraPreset === 'rhythm-scroll';
    const savedCamPos = camera.position.clone();
    const savedCamQuat = camera.quaternion.clone();
    const savedView = camera.view?.enabled ? { ...camera.view } : null;
    const savedLid = this.lidOpenCur;
    const savedDesk = this.deskOpenCur;
    const savedActionVis = this.actionGroup ? this.actionGroup.visible : false;

    try {
      if (wasRhythmFraming) {
        const az = (-26 * Math.PI) / 180;
        const el = (28.5 * Math.PI) / 180;
        const anchorX = 0.08;
        const anchorY = 0.9;
        const anchorZ = 0.88;
        const captureScale = 0.84;
        const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
        const aspectFitDist = 1.56 / (tanHalfFov * Math.max(0.55, camera.aspect));
        const dist = Math.max(8.1, aspectFitDist) / captureScale;
        if (savedView) {
          camera.clearViewOffset();
        }
        camera.position.set(
          anchorX + Math.sin(az) * Math.cos(el) * dist,
          anchorY + Math.sin(el) * dist,
          anchorZ + Math.cos(az) * Math.cos(el) * dist,
        );
        camera.lookAt(anchorX, anchorY, anchorZ);
        camera.updateMatrixWorld(true);

        this.lidOpenCur = 1.0;
        this.deskOpenCur = 1.0;
        this.applyLidAndDeskPose();
        if (this.actionGroup) {
          this.actionGroup.visible = true;
        }
      }
      this.syncPerformerVisibility();
      if (this.isPlaza3DPerformer()) {
        const adapterRoot = this.intern.activeCustomAdapter?.root;
        if (!adapterRoot || adapterRoot.position.y < BENCH_TOP_Y * 0.5) {
          this.updatePlaza3DPerformer(0.001);
        }
        adapterRoot?.updateMatrixWorld(true);
      }
      this.intern.catRoot?.updateMatrixWorld(true);
      renderer.render(scene, camera);
      return cropCanvasOpaqueDataUrl(this.canvas, 0.045);
    } catch {
      return null;
    } finally {
      if (wasRhythmFraming) {
        this.lidOpenCur = savedLid;
        this.deskOpenCur = savedDesk;
        this.applyLidAndDeskPose();
        if (this.actionGroup) {
          this.actionGroup.visible = savedActionVis;
        }
        camera.position.copy(savedCamPos);
        camera.quaternion.copy(savedCamQuat);
        if (savedView) {
          camera.setViewOffset(
            savedView.fullWidth,
            savedView.fullHeight,
            savedView.offsetX,
            savedView.offsetY,
            savedView.width,
            savedView.height,
          );
        }
        camera.updateMatrixWorld(true);
        try {
          renderer.render(scene, camera);
        } catch {
          // ignore restore render errors
        }
      }
    }
  }

  public dispose(): void {
    this.stop();
    this.unloadSheetMusic();
    if (this.naiwa3d) {
      this.naiwa3d.dispose();
      this.naiwa3d = null;
    }
    this.intern.scene.remove(this.root);
    this.intern.catRoot.remove(this.whiteTieRoot);
    this.intern.catRoot.remove(this.whiteTuxRoot);
    this.intern.catRoot.remove(this.cravatRoot);
    for (const c of this.whiteTieCuffs) {
      c.group.parent?.remove(c.group);
    }
    for (const s of this.whiteTuxSleeves) {
      s.group.parent?.remove(s.group);
    }

    // Traverse and dispose every piano-owned WebGL BufferGeometry, Material & CanvasTexture
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    const texs = new Set<THREE.Texture>();
    const collectTree = (rootObj: THREE.Object3D | null | undefined) => {
      if (!rootObj) return;
      rootObj.traverse((obj) => {
        const meshLike = obj as THREE.Mesh;
        if (meshLike.geometry) geos.add(meshLike.geometry);
        const rawMat = meshLike.material;
        const matList = Array.isArray(rawMat) ? rawMat : rawMat ? [rawMat] : [];
        for (const m of matList) {
          mats.add(m);
          const std = m as THREE.MeshStandardMaterial & { map?: THREE.Texture | null };
          if (std.map) texs.add(std.map);
          if (std.alphaMap) texs.add(std.alphaMap);
          if (std.emissiveMap) texs.add(std.emissiveMap);
        }
      });
    };
    collectTree(this.root);
    collectTree(this.whiteTieRoot);
    collectTree(this.whiteTuxRoot);
    collectTree(this.cravatRoot);
    for (const c of this.whiteTieCuffs) collectTree(c.group);
    for (const s of this.whiteTuxSleeves) collectTree(s.group);
    for (const t of this.noteTextures.values()) texs.add(t);
    if (this.occluderMat) {
      mats.add(this.occluderMat);
      this.occluderMat = null;
    }

    for (const g of geos) {
      try {
        g.dispose();
      } catch {
        // ignore dispose errors
      }
    }
    for (const m of mats) {
      try {
        m.dispose();
      } catch {
        // ignore dispose errors
      }
    }
    for (const t of texs) {
      try {
        const img = t.image as HTMLCanvasElement | undefined;
        t.dispose();
        if (img && typeof img.width === 'number' && typeof img.getContext === 'function') {
          img.width = 0;
          img.height = 0;
        }
      } catch {
        // ignore dispose errors
      }
    }
    this.root.clear();
    this.occluderAttireLights = null;
    this.keyMeshes.clear();
    this.actionUnits.clear();
    this.pickTargets.length = 0;
    this.woodMats.length = 0;
    this.notePool.length = 0;
    this.noteTextures.clear();
    this.whiteTieCuffs.length = 0;
    this.whiteTuxSleeves.length = 0;
    this.deformableWhiteTieMeshes.length = 0;
    this.deformableWhiteTuxMeshes.length = 0;
    this.deformableCravatMeshes.length = 0;
    this.builtAttires.clear();
  }

  private normalizeAzDeg(az: number): number {
    return ((((az + 180) % 360) + 360) % 360) - 180;
  }

  /**
   * Returns true ONLY when the camera is in the over-the-shoulder ('back') preset
   * or orbited behind the piano (|azimuth| > 78°) where the front of the music desk is visible.
   */
  private isSheetMusicVisibleFromCamera(): boolean {
    if (!this.active || this.duetOccluder) return false;
    if (this.cameraPreset === 'back') return true;
    if (this.deskOpenCur < 0.08) return false;
    const curAz = this.intern.sOrbitAz ? this.intern.sOrbitAz.x : this.intern.orbitAzimuthTarget;
    const absAz = Math.abs(this.normalizeAzDeg(curAz));
    if (this.freeOrbitMode) {
      return absAz > 78;
    }
    // Keep texture alive during smooth ~0.3s camera turn away from 'back' until desk faces away
    if (this.sheetTex) {
      return absAz > 82;
    }
    return false;
  }

  private ensureSheetMusicLoaded(): void {
    if (this.sheetCanvas && this.sheetTex) return;
    const sheetCanvas = document.createElement('canvas');
    sheetCanvas.width = SHEET_CANVAS_W;
    sheetCanvas.height = SHEET_CANVAS_H;
    const sheetTex = new THREE.CanvasTexture(sheetCanvas);
    sheetTex.colorSpace = THREE.SRGBColorSpace;
    sheetTex.anisotropy = Math.max(8, Math.min(16, this.sheetMaxAniso || 16));
    sheetTex.minFilter = THREE.LinearMipmapLinearFilter;
    sheetTex.magFilter = THREE.LinearFilter;
    this.sheetCanvas = sheetCanvas;
    this.sheetTex = sheetTex;
    this.lastSheetRenderKey = '';
    if (this.sheetMat) {
      this.sheetMat.map = sheetTex;
      this.sheetMat.needsUpdate = true;
    }
    if (this.sheetFront) {
      this.sheetFront.visible = true;
    }
  }

  private unloadSheetMusic(): void {
    if (!this.sheetCanvas && !this.sheetTex) return;
    if (this.sheetMat) {
      this.sheetMat.map = null;
      this.sheetMat.needsUpdate = true;
    }
    if (this.sheetFront) {
      this.sheetFront.visible = false;
    }
    if (this.sheetTex) {
      try {
        this.sheetTex.dispose();
      } catch {
        // ignore
      }
      this.sheetTex = null;
    }
    if (this.sheetCanvas) {
      this.sheetCanvas.width = 0;
      this.sheetCanvas.height = 0;
      this.sheetCanvas = null;
    }
    this.lastSheetRenderKey = '';
  }

  private syncLiveSheetMusic(): void {
    if (!this.isSheetMusicVisibleFromCamera()) {
      if (this.sheetTex || this.sheetCanvas) {
        this.unloadSheetMusic();
      }
      return;
    }
    this.ensureSheetMusicLoaded();
    if (!this.sheetCanvas || !this.sheetTex) return;
    const piece = this.perf.piece;
    const stepIdx = Math.max(0, this.perf.stepIndex);
    const phraseIdx = Math.floor(stepIdx / SHEET_NOTES_PER_SPREAD);
    const activeSlotIdx = this.perf.mode === 'free' ? -1 : stepIdx % SHEET_NOTES_PER_SPREAD;
    const loc = resolvePianoLocale();
    const key = `${loc}|${this.perf.activePieceKey}|${piece.title}|${piece.steps.length}|${phraseIdx}|${activeSlotIdx}`;
    if (key === this.lastSheetRenderKey) return;
    this.lastSheetRenderKey = key;
    renderLiveSheetMusicCanvas(this.sheetCanvas, piece, phraseIdx, activeSlotIdx, this.perf.activePieceKey, loc);
    this.sheetTex.needsUpdate = true;
  }

  private stepFrame(dt: number): void {
    if (!this.active) return;
    const safeDt = Math.min(0.05, Math.max(0.001, dt));
    // Re-enforce mechanical keyboard & mouse hidden right after KuroCatEngine3D.update(dt)
    if (this.intern.desk?.deskGroup) {
      this.intern.desk.deskGroup.position.y = -2.4;
      this.intern.desk.deskGroup.visible = false;
    }
    if (typeof this.intern.lastMouse === 'number') {
      this.intern.lastMouse = -100;
    }
    this.intern.lastInput = this.intern.elapsed; // keep cat awake while performing
    this.root.visible = true;

    const isPlaza3D = this.isPlaza3DPerformer();
    const curPlazaAdapter = isPlaza3D ? (this.intern.activeCustomAdapter ?? null) : null;
    if (isPlaza3D !== this.lastPlaza3DActive || curPlazaAdapter !== this.lastPlazaAdapter) {
      this.syncPerformerVisibility();
    }

    if (!this.privacyMode) {
      this.perf.step(safeDt);
    }

    // Smoothly damp camera target, zoom, lid open angle, brass prop stick & music desk across presets!
    const presetSpec = CAMERA_PRESETS[this.cameraPreset];
    const camBlend = 1 - Math.exp(-safeDt * 7.2);
    const propBlend = 1 - Math.exp(-safeDt * 6.8);
    if (
      this.intern.camAnchor.distanceToSquared(this.targetCamAnchor) > 1e-6 ||
      Math.abs(this.intern.renderScale - this.targetRenderScale) > 1e-4
    ) {
      this.intern.camAnchor.lerp(this.targetCamAnchor, camBlend);
      this.intern.renderScale += (this.targetRenderScale - this.intern.renderScale) * camBlend;
      this.intern.lastCamKey = '';
    }
    this.lidOpenCur += (presetSpec.lidOpen - this.lidOpenCur) * propBlend;
    this.deskOpenCur += (presetSpec.deskOpen - this.deskOpenCur) * propBlend;
    this.headYawBiasCur += (presetSpec.headYawBias - this.headYawBiasCur) * camBlend;
    this.applyLidAndDeskPose();

    if (this.lightweightOccluder) {
      // Lightweight depth-only occluder mode: skip all key/hammer/damper/string/pedal/spotlight/sheet work!
      this.applyDuetOccluderState();
    } else {
      this.syncFinishMaterial();
      if (this.duetOccluder) {
        const probe = this.benchGroup?.children[0];
        const probeMat =
          probe instanceof THREE.Mesh
            ? Array.isArray(probe.material)
              ? probe.material[0]
              : probe.material
            : null;
        if (
          !this.appliedDuetOccluder ||
          (probe instanceof THREE.Mesh &&
            (probe.renderOrder !== -100 ||
              (probeMat && (probeMat.colorWrite !== false || probeMat.transparent))))
        ) {
          this.applyDuetOccluderState();
        }
      } else if (this.appliedDuetOccluder) {
        this.applyDuetOccluderState();
      }
      this.syncLiveSheetMusic();

      // 1) Animate all 30 3D piano keys (cat-facing -Z front tips dip DOWN cleanly!)
      for (const [midi, km] of this.keyMeshes) {
        const ks = this.perf.keyStates.get(midi);
        const press = ks?.pressAmt ?? 0;
        const glow = ks?.glow ?? 0;
        // Since key extends along -Z from rear pivot, negative X rotation dips the cat-facing tip DOWN!
        km.pivot.rotation.x = -press * (km.isBlack ? 0.115 : 0.105);
        if (glow > 0.02) {
          const isPlayer = ks?.source === 'player';
          km.mat.emissive.setHex(isPlayer ? 0xf5b82e : 0xd49b36);
          km.mat.emissiveIntensity = glow * (km.isBlack ? 0.72 : 0.42);
        } else {
          km.mat.emissiveIntensity = 0;
        }
      }

      // Animate right golden damper pedal depression when sustain pedal is active
      const sustainOn = this.perf.synth.isSustainPedal();
      if (this.damperPedalMesh) {
        const pedDown = sustainOn ? 1 : 0;
        this.damperPedalMesh.rotation.x = 0.08 + pedDown * 0.16;
        this.damperPedalMesh.position.y = 0.105 - pedDown * 0.018;
      }

      // 1b) Animate all 30 1:1 Internal Grand Piano Hammers, Dampers & Resonating Strings!
      //     Cull the entire ~210-mesh action group and skip its loop when the lid is closed in Front view.
      const showAction = this.lidOpenCur > 0.025;
      if (this.actionGroup) {
        this.actionGroup.visible = showAction;
      }
      if (showAction) {
        const lidClear = smoothstep(0.05, 0.35, this.lidOpenCur);
        const pedalDamperHover = sustainOn ? 0.34 : 0.0;
        const damperBlend = 1 - Math.exp(-safeDt * 24);
        const hammerUpBlend = 1 - Math.exp(-safeDt * 48);
        const hammerDownBlend = 1 - Math.exp(-safeDt * 15);

        for (const [midi, act] of this.actionUnits) {
          const ks = this.perf.keyStates.get(midi);
          const pressed = ks?.pressed ?? false;
          const glow = ks?.glow ?? 0;
          const isPlayer = ks?.source === 'player';

          // Detect fresh hammer impact (including rapid same-note restrikes in Rush E / Für Elise!)
          const freshStrike = (pressed && !act.prevPressed) || (glow > act.prevGlow + 0.16);
          act.prevPressed = pressed;
          act.prevGlow = glow;

          if (freshStrike) {
            act.hammerHold = 0.055; // brief crisp impact kiss at string apex
            act.vibeAmp = 1.0;
          }

          if (act.hammerHold > 0) {
            act.hammerHold = Math.max(0, act.hammerHold - safeDt);
            act.hammerHit += (1.0 - act.hammerHit) * hammerUpBlend;
          } else {
            act.hammerHit += (0.0 - act.hammerHit) * hammerDownBlend;
          }

          // Snap ivory felt hammer UP against the underside/top-kiss of the string on strike!
          const hLift = act.hammerHit * lidClear;
          act.hammerPivot.rotation.x = mix(0.16, -0.46, hLift);
          if (hLift > 0.04) {
            act.hammerHeadMat.emissive.setHex(isPlayer ? 0xf6be3b : 0xd9a13c);
            act.hammerHeadMat.emissiveIntensity = 0.28 + hLift * 0.65;
          } else {
            act.hammerHeadMat.emissive.setHex(0x30281a);
            act.hammerHeadMat.emissiveIntensity = 0.28;
          }

          // Lift this key's sculpted ebony damper cleanly off the string (collective subtle hover when sustain pedal is ON!)
          const targetDamper = pressed || glow > 0.22 ? 1.0 : pedalDamperHover;
          act.damperLift += (targetDamper - act.damperLift) * damperBlend;
          act.damperGroup.position.y = act.damperBaseY + act.damperLift * 0.068 * lidClear;

          // Phase-accumulated micro-vibration + warm metallic shimmer on the struck string
          const decayRate = pressed || sustainOn ? 2.6 : 6.2;
          act.vibeAmp *= Math.exp(-safeDt * decayRate);
          if (act.vibeAmp > 0.006 || glow > 0.02) {
            act.vibePhase = (act.vibePhase + safeDt * act.vibeFreq) % (Math.PI * 2);
            const disp = Math.sin(act.vibePhase) * 0.0085 * act.vibeAmp * lidClear;
            act.stringMesh.position.set(
              act.stringBasePos.x + disp,
              act.stringBasePos.y + Math.abs(disp) * 0.45,
              act.stringBasePos.z,
            );
            const shimmer = Math.max(glow, act.vibeAmp);
            act.stringMat.emissive.setHex(
              isPlayer ? 0xfde047 : act.isBass ? 0xf59e0b : 0xf6d57a,
            );
            act.stringMat.emissiveIntensity = shimmer * 1.15;
          } else {
            act.vibeAmp = 0;
            act.stringMesh.position.copy(act.stringBasePos);
            act.stringMat.emissiveIntensity = 0;
          }
        }
      }

      // Concert spotlight subtly breathes warmer during active phrasing
      if (this.lampLight) {
        this.lampLight.intensity = 1.65 + this.perf.swayEnergy * 0.35 + this.perf.takeoverBlend * 0.25;
      }
    }

    // CRITICAL: Always hide catEngine3d's giant 2.15x1.75 desktop shadow plane in piano mode!
    // Otherwise it sits coplanar with the crimson velvet bench top (Y=0.42) and causes bench flickering!
    if (this.intern.catShadow) this.intern.catShadow.visible = false;

    if (this.performerMode === 'naiwa') {
      // Standing 3D Naiwa pianist mode: keep cat body & bench hidden and drive Naiwa IK + 3-toe fingers!
      this.intern.activeCustomAdapter?.setVisible(false);
      this.intern.setSeatedCatVisible?.(false);
      if (this.benchGroup) this.benchGroup.visible = false;
      this.whiteTieRoot.visible = false;
      this.whiteTuxRoot.visible = false;
      this.cravatRoot.visible = false;
      for (const c of this.whiteTieCuffs) c.group.visible = false;
      for (const s of this.whiteTuxSleeves) s.group.visible = false;
      this.naiwa3d?.update(safeDt, this.perf, this.headYawBiasCur, this.privacyMode);
    } else if (isPlaza3D) {
      // Skin Plaza 3D open character (`procedural_3d` / `glb_3d`) seated on the concert grand bench!
      this.whiteTieRoot.visible = false;
      this.whiteTuxRoot.visible = false;
      this.cravatRoot.visible = false;
      for (const c of this.whiteTieCuffs) c.group.visible = false;
      for (const s of this.whiteTuxSleeves) s.group.visible = false;
      this.updatePlaza3DPerformer(safeDt);
    } else {
      // 2) Poised, Dignified 3D Cat Pianist Sway, Calm Head & Occasional Soulful Closed Eyes!
      const sway = Math.sin(this.perf.swayPhase);
      const swayEnergy = this.perf.swayEnergy;
      const soulful = this.perf.soulfulAmt;

      this.intern.bend.x = -sway * (0.024 + swayEnergy * 0.028) - this.perf.lookX * 0.012;
      // Gently lean slightly forward into keys, easing serenely upright during soulful closed-eye phrases
      this.intern.bend.z = 0.042 + swayEnergy * 0.022 - soulful * 0.024;
      this.intern.bend.squash = -0.012 * Math.sin(this.perf.swayPhase * 2) * swayEnergy;

      // Calm, aristocratic head motion (reduced ~68% vs raw key bounce; eyes do the subtle tracking!)
      // During soulful immersion: chin rises gently & head tilts dreamily to the side!
      this.intern.headRot.yaw = -this.perf.lookX * 0.065 - sway * 0.020 + this.headYawBiasCur;
      this.intern.headRot.pitch =
        0.22 - soulful * 0.19 - this.perf.blissAmt * 0.04 + Math.abs(sway) * 0.012;
      this.intern.headRot.roll =
        sway * (0.018 + swayEnergy * 0.022) + this.perf.soulfulDir * 0.072 * soulful;

      this.intern.deformCatBody();
      this.intern.placeHeadAndCollar();
      // Keep cat seated solidly ON TOP of the velvet bench (zero vertical slicing / bench flicker!)
      if (this.duetActive) {
        if (this.benchGroup) this.benchGroup.scale.x = 2.34;
        this.intern.catRoot.scale.setScalar(0.70);
        this.intern.catRoot.position.set(this.duetSeatX, CAT_BASE_Y, CAT_BASE_Z);
      } else {
        if (this.benchGroup) this.benchGroup.scale.x = 1.0;
        this.intern.catRoot.scale.setScalar(0.90);
        this.intern.catRoot.position.set(0, CAT_BASE_Y, CAT_BASE_Z);
      }
      // O(1) root matrix update for attachLocal(); KuroCatEngine3D updates child matrices right after hook!
      this.intern.catRoot.updateMatrix();
      this.intern.catRoot.updateMatrixWorld(false);
      this.updateCatAttireDeform();

      // Musical conductor tail sway (strictly phase-accumulated!)
      this.intern.tailPhase =
        (this.intern.tailPhase + safeDt * (1.8 + swayEnergy * 2.8)) % (Math.PI * 200);

      // Soulful closed eyes ("装深情闭眼陶醉") take priority during lyrical immersion,
      // with subtle warm blush and occasional happy arc on bright non-soulful peaks.
      // Eyes stay focused serenely on the piano keys (tracking the active melody register,
      // NEVER distracted by the user's desktop mouse cursor!).
      const showSoulfulClosed = this.privacyMode || soulful > 0.32;
      const showHappy = !this.privacyMode && !showSoulfulClosed && this.perf.blissAmt > 0.58;
      const pianoPupilX = Math.max(-0.26, Math.min(0.26, -this.perf.lookX * 0.28));
      const pianoPupilY = -0.15 + soulful * 0.08;
      for (const eye of this.intern.eyes) {
        eye.mesh.visible = !showSoulfulClosed && !showHappy;
        eye.closedArc.visible = showSoulfulClosed;
        eye.squintSlit.visible = false;
        eye.happyArc.visible = showHappy;
        eye.blush.visible = showSoulfulClosed || showHappy || this.perf.takeoverBlend > 0.35;
        const pupilCenter = eye.mat.uniforms?.uPupilCenter?.value;
        if (pupilCenter && typeof pupilCenter.set === 'function') {
          pupilCenter.set(pianoPupilX, pianoPupilY);
        }
      }
      this.intern.blushMat.opacity = this.privacyMode
        ? 0.24
        : showSoulfulClosed
          ? 0.28 * soulful
          : showHappy
            ? 0.40
            : this.perf.takeoverBlend * 0.24;

      // 3) Pose Real 3D Cat Arms, Paws & White French Cuffs onto the Cat-Facing Piano Keys!
      //    Ensure arm shader stays 100% solid opaque (even across mid-song breed switches!)
      this.setCatArmsSolidOpaque(true);
      //    Anatomical alignment: cat faces +Z -> cat's LEFT arm is arm.s > 0 (+X, bass),
      //    cat's RIGHT arm is arm.s < 0 (-X, treble)! Zero crossed arms!
      const armScale = this.duetActive ? 0.70 / 0.90 : 1.0;
      for (const arm of this.intern.arms) {
        const side: 'L' | 'R' = arm.s > 0 ? 'L' : 'R';
        const paw = this.perf.paws[side];
        const hoverLift = (1 - paw.press) * 0.135;
        this.computePawKeyTarget(side, this.tmpTarget);
        // Anchor solid opaque shoulder slightly deeper inside ribcage so zero gap or X-ray appears from any angle
        this.tmpPianoShoulderLocal.set(arm.s * 0.27, 0.88, 0.31);
        this.intern.attachLocal(this.tmpPianoShoulderLocal, arm.shoulder);
        arm.hand.copy(this.tmpTarget);

        this.tmpOff1.set(arm.s * 0.10 * armScale, 0.04 * armScale, 0.18 * armScale);
        this.tmpOff2.set(arm.s * 0.04 * armScale, (0.095 + hoverLift * 0.32) * armScale, 0.08 * armScale);
        arm.c1.copy(arm.shoulder).lerp(arm.hand, 0.36).add(this.tmpOff1);
        arm.c2.copy(arm.shoulder).lerp(arm.hand, 0.72).add(this.tmpOff2);

        const evalArm = (u: number, out: THREE.Vector3): void => {
          const m = 1 - u;
          const m2 = m * m;
          const u2 = u * u;
          out.set(
            m2 * m * arm.shoulder.x + 3 * m2 * u * arm.c1.x + 3 * m * u2 * arm.c2.x + u2 * u * arm.hand.x,
            m2 * m * arm.shoulder.y + 3 * m2 * u * arm.c1.y + 3 * m * u2 * arm.c2.y + u2 * u * arm.hand.y,
            m2 * m * arm.shoulder.z + 3 * m2 * u * arm.c1.z + 3 * m * u2 * arm.c2.z + u2 * u * arm.hand.z,
          );
        };

        arm.limb.update(evalArm, (u) => mix(0.108, 0.080, smoothstep(0.0, 0.88, u)) * armScale);

        arm.paw.position.copy(arm.hand);
        const sq = paw.squash * 0.016;
        arm.paw.scale.set((0.122 + sq) * armScale, (0.082 - sq) * armScale, (0.118 + sq) * armScale);
        arm.paw.rotation.set(0.22 - (1 - paw.press) * 0.16, arm.s * -0.10, 0);

        // Sync active arm attire (Option 1: pure-white French cuffs ONLY; Option 2: full continuous Bézier cream sleeves!)
        if (this.perf.attire === 'white-tie') {
          const cuffEntry = this.whiteTieCuffs.find((c) => c.side === side);
          if (cuffEntry) {
            evalArm(0.83, this.tmpCuffPos);
            evalArm(0.93, this.tmpCuffAhead);
            this.tmpCuffDir.copy(this.tmpCuffAhead).sub(this.tmpCuffPos).normalize();
            cuffEntry.group.position.copy(this.tmpCuffPos);
            cuffEntry.group.quaternion.setFromUnitVectors(this.upVec, this.tmpCuffDir);
            cuffEntry.group.scale.setScalar(armScale);
          }
        } else if (this.perf.attire === 'white-tux') {
          const sleeveRig = this.whiteTuxSleeves.find((s) => s.side === side);
          if (sleeveRig) {
            updateDynamicSleeveGeometry(sleeveRig.tubeGeo, evalArm, 0.0, 0.80, 0.128 * armScale, 0.096 * armScale);
            sleeveRig.shoulderCap.position.copy(arm.shoulder);
            sleeveRig.shoulderCap.scale.setScalar(armScale);
            evalArm(0.80, this.tmpCuffPos);
            evalArm(0.92, this.tmpCuffAhead);
            this.tmpCuffDir.copy(this.tmpCuffAhead).sub(this.tmpCuffPos).normalize();
            sleeveRig.cuffGroup.position.copy(this.tmpCuffPos);
            sleeveRig.cuffGroup.quaternion.setFromUnitVectors(this.upVec, this.tmpCuffDir);
            sleeveRig.cuffGroup.scale.setScalar(armScale);
          }
        }
      }
    }

    // 4) Sync Floating 3D Musical Note Sprites rising gracefully above the keyboard & open harp!
    if (this.lightweightOccluder || this.duetOccluder) {
      if (!this.lightweightOccluder) {
        for (const slot of this.notePool) slot.sprite.visible = false;
      }
      return;
    }
    const activeCount = Math.min(this.notePool.length, this.perf.particles.length);
    for (let i = 0; i < this.notePool.length; i++) {
      const slot = this.notePool[i];
      if (i >= activeCount) {
        slot.sprite.visible = false;
        continue;
      }
      const pt = this.perf.particles[this.perf.particles.length - 1 - i];
      const u = pt.age / pt.lifetime;
      const alpha = u < 0.16 ? u / 0.16 : Math.pow(1 - (u - 0.16) / 0.84, 1.4);
      const tex = this.noteTextures.get(pt.glyph) ?? this.noteTextures.get('♪')!;
      if (slot.mat.map !== tex) {
        slot.mat.map = tex;
        slot.mat.needsUpdate = true;
      }
      slot.mat.opacity = Math.max(0, Math.min(1, alpha));
      const baseX = (0.5 - pt.normX) * KEYBED_WIDTH;
      slot.sprite.position.set(
        baseX * 0.72 + Math.sin(pt.age * 4.2 + pt.id) * 0.06,
        KEYBED_Y + 0.38 + u * 1.15,
        KEY_REAR_Z + 0.35 + u * 0.42,
      );
      const s = (pt.source === 'player' ? 0.27 : 0.22) * (0.85 + u * 0.28);
      slot.sprite.scale.set(s, s, 1);
      slot.sprite.visible = true;
    }
  }

  // ---- Direct 3D Raycast Piano Key Play + Window Drag (Default) / Free 3D Orbit ----

  private pickMidiAtClient(clientX: number, clientY: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointerNdc, this.intern.camera);
    const hits = this.raycaster.intersectObjects(this.pickTargets, false);
    if (!hits.length) return null;
    const midi = hits[0].object.userData?.pianoMidi;
    return typeof midi === 'number' ? midi : null;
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
    this.pendingDragFromKey = false;
  }

  private beginPendingWindowDrag(): void {
    const fromKey = this.pendingDragFromKey;
    this.cancelPendingWinDrag();
    if (fromKey || this.pointerDown) {
      this.pointerDown = false;
      if (this.pointerMidi !== null) {
        this.perf.releaseKey(this.pointerMidi);
        this.pointerMidi = null;
      }
    }
    this.onDragWindowRequested?.();
  }

  private armPendingWindowDrag(clientX: number, clientY: number, fromKey: boolean, pointerId: number | null): void {
    this.cancelPendingWinDrag();
    if (!this.onDragWindowRequested) return;
    this.pendingWinDrag = true;
    this.pendingDragFromKey = fromKey;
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
    if (!fromKey) {
      this.pendingDragHoldTimer = window.setTimeout(() => {
        if (this.active && this.pendingWinDrag) {
          this.beginPendingWindowDrag();
        }
      }, 300);
    }
  }

  private readonly onPointerDown = (e: PointerEvent): void => {
    if (!this.active || e.button !== 0) return;
    this.lastPointerDownAt = performance.now();
    this.cancelPendingWinDrag();

    const midi = this.pickMidiAtClient(e.clientX, e.clientY);
    if (midi !== null) {
      this.perf.synth.unlock();
      this.pointerDown = true;
      this.pointerMidi = midi;
      this.perf.triggerKey(midi, { vel: 0.85, source: 'player' });
      // Outside free-play & orbit modes, also allow >= 10px drags starting on keys to move the window
      if (!this.freeOrbitMode && !e.shiftKey && this.perf.mode !== 'free' && this.onDragWindowRequested) {
        this.armPendingWindowDrag(e.clientX, e.clientY, true, e.pointerId);
      }
      return;
    }

    // Free 3D camera orbit when explicitly enabled via Orbit toggle button or Shift+drag
    if (this.freeOrbitMode || e.shiftKey) {
      this.orbitDragging = true;
      this.orbitDragX = e.clientX;
      this.orbitDragY = e.clientY;
      this.canvas.style.cursor = 'grabbing';
      return;
    }

    // Default left-drag matches normal KuroCat desktop behavior: move the pet window
    this.armPendingWindowDrag(e.clientX, e.clientY, false, e.pointerId);
  };

  private readonly onMouseDownFallback = (e: MouseEvent): void => {
    if (!this.active || e.button !== 0) return;
    if (performance.now() - this.lastPointerDownAt < 50) return;
    if (this.freeOrbitMode || e.shiftKey || this.pendingWinDrag || this.orbitDragging) return;
    const midi = this.pickMidiAtClient(e.clientX, e.clientY);
    if (midi !== null) return;
    this.armPendingWindowDrag(e.clientX, e.clientY, false, null);
  };

  private readonly onMouseMoveFallback = (e: MouseEvent): void => {
    if (!this.active || !this.pendingWinDrag || this.pendingDragPointerId !== null) return;
    if ((e.buttons & 1) === 0) {
      this.cancelPendingWinDrag();
      return;
    }
    const threshold = this.pendingDragFromKey ? 10 : 4;
    if (Math.hypot(e.clientX - this.pendingDragX, e.clientY - this.pendingDragY) >= threshold) {
      this.beginPendingWindowDrag();
    }
  };

  private readonly onPointerMove = (e: PointerEvent): void => {
    if (!this.active) return;
    if (this.orbitDragging) {
      const dx = e.clientX - this.orbitDragX;
      const dy = e.clientY - this.orbitDragY;
      this.orbitDragX = e.clientX;
      this.orbitDragY = e.clientY;
      this.intern.orbitAzimuthTarget = Math.max(-165, Math.min(165, this.intern.orbitAzimuthTarget - dx * 0.45));
      this.intern.orbitElevTarget = Math.max(8, Math.min(52, this.intern.orbitElevTarget + dy * 0.32));
      return;
    }
    if (this.pendingWinDrag) {
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        this.cancelPendingWinDrag();
        return;
      }
      const threshold = this.pendingDragFromKey ? 10 : 4;
      if (Math.hypot(e.clientX - this.pendingDragX, e.clientY - this.pendingDragY) >= threshold) {
        this.beginPendingWindowDrag();
      }
      return;
    }
    const midi = this.pickMidiAtClient(e.clientX, e.clientY);
    this.canvas.style.cursor = midi !== null ? 'pointer' : 'grab';
    if (!this.pointerDown || midi === null || midi === this.pointerMidi) return;
    if (this.pointerMidi !== null) this.perf.releaseKey(this.pointerMidi);
    this.pointerMidi = midi;
    this.perf.triggerKey(midi, { vel: 0.78, source: 'player' });
  };

  private readonly onWindowBlur = (): void => {
    if (this.orbitDragging) {
      this.orbitDragging = false;
      this.canvas.style.cursor = 'grab';
    }
    if (!this.pointerDown) return;
    this.pointerDown = false;
    if (this.pointerMidi !== null) {
      this.perf.releaseKey(this.pointerMidi);
      this.pointerMidi = null;
    }
  };

  private readonly onPointerUp = (): void => {
    this.cancelPendingWinDrag();
    if (this.orbitDragging) {
      this.orbitDragging = false;
      this.canvas.style.cursor = 'grab';
    }
    if (!this.pointerDown) return;
    this.pointerDown = false;
    if (this.pointerMidi !== null) {
      this.perf.releaseKey(this.pointerMidi);
      this.pointerMidi = null;
    }
  };

  private readonly onDoubleClick = (e: MouseEvent): void => {
    if (!this.active) return;
    if (this.pickMidiAtClient(e.clientX, e.clientY) !== null) return;
    // Double-click empty stage to glide cleanly back to the currently selected camera preset
    this.setCameraPreset(this.cameraPreset, false);
  };
}
