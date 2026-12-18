import * as THREE from 'three';
import { CatCafeAudio } from '../../catCafeAudio';
import {
  createPresetLatteArtTexture,
  drawSignatureLatteArt,
  LatteArtStudioOverlay,
  type LatteBrushMode,
  type LattePeerCursor,
} from '../../catCafeLatteArt';
import {
  CAFE_DRINKS,
  getCafeDrinkSpec,
  type CafeAmbientMode,
  type CafeDrinkId,
  type CafeDrinkSpec,
} from '../../catCafeTypes';
import { KuroCatEngine3D, type DuoChoreoPose } from '../../catEngine3d';
import { TaperTube3D, clamp, mix, smoothstep } from '../../keyboard3d';
import { drawRoundRect } from '../../roundRectCompat';
import {
  DEMO_BREED_OPTIONS,
  resolveDemoCatSkin,
  type CoopDemoModule,
  type CoopDemoMountContext,
  type CoopDesktopMountConfig,
} from './coopDemoTypes';
import type { CustomCatParts2D } from '../../wardrobeTypes';
import type { VisitCatAppearance } from '../visitTypes';
import {
  appearanceHasHeadTopGear,
  VisitAppearance3DController,
} from '../visitAccessories3d';
import { destroyWebGLRenderer, getCoopCanvasDpr } from '../webglMemoryUtils';

const TAU = Math.PI * 2;
const STYLE_ID = 'kc-cafe-duo-bar-style';

/** Narrow bridge to mount wearable 3D Berets & read live mouth/paw camera projections for pixel-perfect mug alignment. */
interface KuroCatRigBridge {
  camera: THREE.PerspectiveCamera;
  catRoot: THREE.Group;
  headMount: THREE.Group;
  arms: Array<{ s: -1 | 1; paw: THREE.Mesh }>;
  wakeRendering?: () => void;
}

type DuoCafePhase =
  | 'idle_ready'
  | 'coop_grind_froth'
  | 'coop_handoff'
  | 'coop_latte_art'
  | 'serve_and_taste';

type BarHitKind = 'tray-0' | 'tray-1' | 'tray-2' | 'active-mug' | 'bell' | 'espresso' | 'grinder';

type RatingTierId =
  | 'dark_cuisine'
  | 'abstract_art'
  | 'street_good'
  | 'fish_reward'
  | 'michelin_3paw';

type CafeConsentAction =
  | { kind: 'brew'; drinkId: CafeDrinkId }
  | { kind: 'drink'; drinkId: CafeDrinkId; autoStart: boolean }
  | { kind: 'swap' }
  | { kind: 'restart'; drinkId: CafeDrinkId }
  | { kind: 'taste'; slotIdx: number };

interface CafePendingConsent {
  direction: 'outgoing' | 'incoming';
  action: CafeConsentAction;
  timerId: number | null;
}

type ConsentNoticeTone = 'info' | 'ok' | 'warn';

interface CafeConsentNotice {
  text: string;
  tone: ConsentNoticeTone;
  timerId: number | null;
}

interface FriendRatingTierSpec {
  id: RatingTierId;
  paws: number;
  score: string;
  emoji: string;
  shortLabel: string;
  stamp: string;
  themeClass: string;
  comment: string;
  bubbleB: string;
  bubbleA: string;
}

interface TastingLogEntry {
  id: number;
  emoji: string;
  stampEmoji: string;
  zhName: string;
  score: string;
  customArt: boolean;
  time: string;
}

interface MugVisualParts {
  liquidMesh: THREE.Mesh;
  liquidMat: THREE.ShaderMaterial;
  foamMesh: THREE.Mesh;
  foamMat: THREE.ShaderMaterial;
  artMesh: THREE.Mesh;
  artMat: THREE.MeshBasicMaterial;
}

interface TraySlot3D {
  index: number;
  pos: THREE.Vector3;
  group: THREE.Group;
  mugSub: THREE.Group;
  saucer: THREE.Mesh;
  hoverRing: THREE.Mesh;
  hoverRingMat: THREE.MeshBasicMaterial;
  hitMesh: THREE.Mesh;
  liquidMat: THREE.ShaderMaterial;
  foamMat: THREE.ShaderMaterial;
  artMesh: THREE.Mesh;
  artMat: THREE.MeshBasicMaterial;
  drink: CafeDrinkSpec | null;
  customArtCanvas: HTMLCanvasElement | null;
  customArtTex: THREE.CanvasTexture | null;
  drewManually: boolean;
  hoverScale: number;
  popAge: number;
}

interface SteamPuff3D {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  xOff: number;
  yOff: number;
  zOff: number;
  phase: number;
  speed: number;
  driftX: number;
  driftZ: number;
  baseScale: number;
  source: 'active' | 'espresso' | 'pitcher' | 'tray-0' | 'tray-1' | 'tray-2';
}

const PHASE_DURATIONS: Record<Exclude<DuoCafePhase, 'idle_ready'>, number> = {
  coop_grind_froth: 7.5,
  coop_handoff: 2.6,
  coop_latte_art: 8.0,
  serve_and_taste: 11.2,
};

const SERVE_SLIDE_DUR = 1.4;

/** Cozy unhurried 2-Act "Half-and-Half" dual-cat sipping timeline (total 9.8s):
 *  - Act 1 (0.00..3.70s): Cat B lifts from tray & savors first half (100% -> 50%)
 *  - Pass  (3.70..5.20s): Half-full 3D mug tilts & glides gracefully from Cat B -> Cat A
 *  - Act 2 (5.20..8.55s): Cat A savors second half (50% -> 0% empty!)
 *  - Return(8.55..9.80s): Empty mug glides smoothly back onto tray while both cats cheer!
 */
const SHARED_SIP_DUR = 9.8;
const SIP_ACT1_LIFT_END = 0.85;
const SIP_PASS_START = 3.70;
const SIP_PASS_END = 5.20;
const SIP_ACT2_END = 8.55;

// Compact Cozy 3D Dual-Cat Bar Counter spatial anchors (3.82-wide bar — elbow-to-elbow buddies!)
const BAR_TOP_Y = 0.72;
const ESPRESSO_MUG_X = -1.12;
const ESPRESSO_MUG_Z = 0.14;
const GRINDER_X = -1.52;
const CACTUS_X = -1.78;
const CENTER_MUG_X = -0.04;
const CENTER_MUG_Z = 0.08;
const PITCHER_REST_POS = new THREE.Vector3(0.34, BAR_TOP_Y, 0.10);
const BELL_POS = new THREE.Vector3(-0.46, BAR_TOP_Y, 0.20);
const TRAY_SLOT_POS: readonly THREE.Vector3[] = [
  new THREE.Vector3(0.66, BAR_TOP_Y + 0.018, 0.07),
  new THREE.Vector3(0.95, BAR_TOP_Y + 0.018, 0.11),
  new THREE.Vector3(1.24, BAR_TOP_Y + 0.018, 0.06),
];
const SIP_MUG_PLANE_Z = 0.28;
const FALLBACK_CAT_A_SIP_POS = new THREE.Vector3(-0.54, 1.32, SIP_MUG_PLANE_Z);
const FALLBACK_CAT_B_SIP_POS = new THREE.Vector3(0.54, 1.32, SIP_MUG_PLANE_Z);

const BREED_SHORT_NAMES: Record<string, string> = {
  black: '小黑猫',
  'orange-tabby': '大橘猫',
  white: '白团子',
  tuxedo: '奶牛猫',
  calico: '三花猫',
  siamese: '暹罗猫',
  ragdoll: '布偶猫',
};

const BREED_TAG_NAMES: Record<string, string> = {
  black: 'Kuro',
  'orange-tabby': '大橘',
  white: '白团子',
  tuxedo: '奥利奥',
  calico: '花卷',
  siamese: '煤球',
  ragdoll: '朵朵',
};

const DRINK_SHORT_LABELS: Record<CafeDrinkId, string> = {
  paw_latte: '猫爪拿铁',
  strawberry_cloud: '草莓云朵',
  kuro_matcha: '黑猫抹茶',
  osmanthus_oat: '桂花燕麦',
  midnight_special: '星夜特调',
  morning_iced: '早八美式',
  caramel_cocoa: '焦糖可可',
  sea_salt_cold: '海盐冷萃',
  peach_fizz: '蜜桃气泡',
  coconut_latte: '生椰拿铁',
  tiramisu_mocha: '提拉摩卡',
  boba_milk: '黑糖珍珠',
};

const DRINK_DISPLAY_ORDER: readonly CafeDrinkId[] = [
  ...CAFE_DRINKS.filter((d) => Boolean(d.latteArt)).map((d) => d.id),
  ...CAFE_DRINKS.filter((d) => !d.latteArt).map((d) => d.id),
];

const VALID_DRINK_ID_SET = new Set<CafeDrinkId>(CAFE_DRINKS.map((d) => d.id));

function parseCafeDrinkId(raw: unknown): CafeDrinkId | null {
  return typeof raw === 'string' && VALID_DRINK_ID_SET.has(raw as CafeDrinkId)
    ? (raw as CafeDrinkId)
    : null;
}

const AMBIENT_ORDER: readonly CafeAmbientMode[] = ['off', 'rain', 'purr', 'fire'];

const AMBIENT_LABELS: Record<CafeAmbientMode, { icon: string; label: string }> = {
  off: { icon: '🔇', label: '静音' },
  rain: { icon: '🌧️', label: '细雨' },
  purr: { icon: '🐱', label: '呼噜' },
  fire: { icon: '🔥', label: '壁炉' },
};

const STEP_CHIPS: ReadonlyArray<{ phase: Exclude<DuoCafePhase, 'idle_ready'>; label: string }> = [
  { phase: 'coop_grind_froth', label: '1. 分工萃取打奶' },
  { phase: 'coop_handoff', label: '2. 吧台传杯' },
  { phase: 'coop_latte_art', label: '3. 联手拉花' },
  { phase: 'serve_and_taste', label: '4. 上杯各喝一半' },
];

/**
 * Unified 5-Tier Friend Rating System (1-Paw 💀 黑暗料理 -> 5-Paw ⭐ 米其林三爪)
 * Cast by the visiting friend during "双猫各喝一半" tasting (or auto-rated if untouched).
 */
const FRIEND_RATING_TIERS: readonly FriendRatingTierSpec[] = [
  {
    id: 'dark_cuisine',
    paws: 1,
    score: '2.0',
    emoji: '💀',
    shortLabel: '黑暗料理',
    stamp: '💀 黑暗料理',
    themeClass: 'tier-dark',
    comment: '救命…这杯是误加了芥末还是浓缩翻倍了💀！虽然喝完胡子都竖起来了，但一人一半还是含泪炫完了！',
    bubbleB: '救命这杯是黑暗料理吧💀 但一人一半我含泪喝完了！',
    bubbleA: '呜呜对不起搭档！下杯一定少放两勺浓缩🥺',
  },
  {
    id: 'abstract_art',
    paws: 2,
    score: '5.5',
    emoji: '🎨',
    shortLabel: '抽象大师',
    stamp: '🎨 抽象大师',
    themeClass: 'tier-abstract',
    comment: '风味神秘、拉花抽象得像毕加索转世🎨！喝的不是咖啡是当代行为艺术，下次请继续自由发挥！',
    bubbleB: '拉花像抽象派海星🎨 味道很神秘，给个鼓励分！',
    bubbleA: '艺术品嘛，喝的就是意境哈哈！✨',
  },
  {
    id: 'street_good',
    paws: 3,
    score: '7.8',
    emoji: '☕',
    shortLabel: '街角好味',
    stamp: '☕ 街角好味',
    themeClass: 'tier-good',
    comment: '甜苦平衡顺口解渴，是路过一定会再买一杯的宝藏街角猫咖水准☕，双猫稳稳发挥！',
    bubbleB: '顺口解渴！标准街角宝藏猫咖水准☕',
    bubbleA: '稳稳发挥！下杯争取冲刺小鱼干~ 💪',
  },
  {
    id: 'fish_reward',
    paws: 4,
    score: '9.2',
    emoji: '🐟',
    shortLabel: '赏小鱼干',
    stamp: '🐟 赏小鱼干',
    themeClass: 'tier-fish',
    comment: '奶泡绵密到挂在胡子上！温热醇香一口回血，本品控特批赏你两条豪华小鱼干🐟！',
    bubbleB: '超好喝！奶泡都挂胡子上了，赏两条小鱼干🐟！',
    bubbleA: '耶！谢谢搭档赏的小鱼干，干劲加倍✨',
  },
  {
    id: 'michelin_3paw',
    paws: 5,
    score: '10.0',
    emoji: '⭐',
    shortLabel: '米其林三爪',
    stamp: '⭐ 米其林三爪',
    themeClass: 'tier-michelin',
    comment: '绝绝子！！香气直冲天灵盖、拉花与油脂堪称教科书级杰作，正式授勋最高荣誉⭐米其林三爪！',
    bubbleB: '封神啦！！香气直冲天灵盖，授勋⭐米其林三爪！',
    bubbleA: '双猫黄金搭档今日封神！米其林三爪到手🏆✨',
  },
];

function getFriendRatingTier(id: RatingTierId): FriendRatingTierSpec {
  return FRIEND_RATING_TIERS.find((t) => t.id === id) ?? FRIEND_RATING_TIERS[4];
}

function getTierByPaws(paws: number): FriendRatingTierSpec {
  const clamped = clamp(Math.round(paws), 1, 5);
  return FRIEND_RATING_TIERS.find((t) => t.paws === clamped) ?? FRIEND_RATING_TIERS[4];
}

function getBreedShortName(id: string): string {
  return BREED_SHORT_NAMES[id] ?? '猫猫';
}

function getBreedTagName(id: string): string {
  return BREED_TAG_NAMES[id] ?? 'Kuro';
}

function nowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function cloneCanvasSnapshot(src: HTMLCanvasElement, size = 128): HTMLCanvasElement {
  const copy = document.createElement('canvas');
  copy.width = size;
  copy.height = size;
  const ctx = copy.getContext('2d');
  if (ctx) ctx.drawImage(src, 0, 0, size, size);
  return copy;
}

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}

function disposeTextureAndBackingCanvas(tex: THREE.Texture | null | undefined): void {
  if (!tex) return;
  const img = tex.image as HTMLCanvasElement | null | undefined;
  try {
    tex.dispose();
  } catch {
    // ignore
  }
  if (typeof HTMLCanvasElement !== 'undefined' && img instanceof HTMLCanvasElement) {
    releaseCanvas(img);
  }
}

/**
 * Exact warm cozy designer-toy toon shader from src/catCafe3d.ts
 * (self-lit zero-light scene shader matching KuroCatEngine3D's warm palette!).
 */
function createCafeToonMaterial(
  baseHex: string,
  opts: {
    rimHex?: string;
    rimStrength?: number;
    specStrength?: number;
    map?: THREE.Texture | null;
    transparent?: boolean;
    opacity?: number;
    side?: THREE.Side;
    emissiveHex?: string;
    emissiveStrength?: number;
  } = {},
): THREE.ShaderMaterial {
  const {
    rimHex = '#fff3dc',
    rimStrength = 0.24,
    specStrength = 0.16,
    map = null,
    transparent = false,
    opacity = 1.0,
    side = THREE.FrontSide,
    emissiveHex = '#000000',
    emissiveStrength = 0.0,
  } = opts;
  return new THREE.ShaderMaterial({
    transparent,
    side,
    uniforms: {
      uColor: { value: new THREE.Color(baseHex) },
      uRimColor: { value: new THREE.Color(rimHex) },
      uRimStrength: { value: rimStrength },
      uSpecStrength: { value: specStrength },
      uHasMap: { value: map ? 1 : 0 },
      uMap: { value: map },
      uOpacity: { value: opacity },
      uEmissive: { value: new THREE.Color(emissiveHex) },
      uEmissiveStrength: { value: emissiveStrength },
    },
    vertexShader: `
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uRimColor;
      uniform float uRimStrength;
      uniform float uSpecStrength;
      uniform float uHasMap;
      uniform sampler2D uMap;
      uniform float uOpacity;
      uniform vec3 uEmissive;
      uniform float uEmissiveStrength;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec2 vUv;
      void main() {
        vec4 tex = uHasMap > 0.5 ? texture2D(uMap, vUv) : vec4(1.0);
        vec3 n = normalize(vNormalW);
        if (!gl_FrontFacing) n = -n;
        vec3 v = normalize(vViewDir);
        vec3 l = normalize(vec3(-0.32, 0.80, 0.58));
        float ndl = dot(n, l) * 0.5 + 0.5;
        float shade = mix(0.68, 1.10, smoothstep(0.12, 0.90, ndl));
        vec3 h = normalize(l + v);
        float spec = pow(max(dot(n, h), 0.0), 24.0) * uSpecStrength;
        float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5) * uRimStrength;
        vec3 base = uColor * tex.rgb;
        vec3 col = base * shade + uRimColor * rim + vec3(1.0, 0.96, 0.90) * spec + uEmissive * uEmissiveStrength;
        gl_FragColor = vec4(col, tex.a * uOpacity);
        #include <colorspace_fragment>
      }
    `,
  });
}

function makeSoftShadowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  g.addColorStop(0, 'rgba(26, 14, 7, 0.44)');
  g.addColorStop(0.6, 'rgba(26, 14, 7, 0.18)');
  g.addColorStop(1, 'rgba(26, 14, 7, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Razor-sharp HiDPI front nameplate for the wide Dual-Cat Espresso Bar Counter. */
function makeDuoBarSignTex(maxAnisotropy = 8): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1408;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#2b160a';
  ctx.fillRect(0, 0, 1408, 256);

  // Double brass frame
  ctx.strokeStyle = '#f2c67d';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 1380, 228);
  ctx.strokeStyle = 'rgba(242, 198, 125, 0.34)';
  ctx.lineWidth = 4;
  ctx.strokeRect(30, 30, 1348, 196);

  // Corner brass rivets
  ctx.fillStyle = '#f8d594';
  for (const [rx, ry] of [
    [42, 42],
    [1366, 42],
    [42, 214],
    [1366, 214],
  ]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 8, 0, TAU);
    ctx.fill();
  }

  // Left steaming cup emblem
  ctx.save();
  ctx.translate(116, 138);
  ctx.fillStyle = '#f8cf86';
  ctx.strokeStyle = '#f8cf86';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  drawRoundRect(ctx, -30, -16, 54, 42, [6, 6, 18, 18]);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(26, 4, 14, -Math.PI * 0.45, Math.PI * 0.45);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-38, 34);
  ctx.lineTo(34, 34);
  ctx.stroke();
  for (const sx of [-13, 6]) {
    ctx.beginPath();
    ctx.moveTo(sx, -26);
    ctx.quadraticCurveTo(sx - 8, -38, sx + 2, -48);
    ctx.stroke();
  }
  ctx.restore();

  // Centered brand title + DUO BAR subtitle
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(10, 4, 1, 0.88)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 4;
  ctx.font = '900 76px "Segoe UI", "Arial Black", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillStyle = '#fffdf8';
  ctx.fillText('KUROCAT CAFÉ · DUO BAR', 704, 132);
  ctx.restore();

  // Right golden cat paw emblem
  ctx.save();
  ctx.translate(1292, 136);
  ctx.fillStyle = '#f8cf86';
  ctx.beginPath();
  ctx.ellipse(0, 14, 24, 18, 0, 0, TAU);
  ctx.fill();
  for (const [tx, ty, tr] of [
    [-26, -13, 9.2],
    [-9, -24, 10],
    [9, -24, 10],
    [26, -13, 9.2],
  ]) {
    ctx.beginPath();
    ctx.arc(tx, ty, tr, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, Math.min(16, maxAnisotropy));
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function makeMugFaceTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fbf3e4';
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = '#362115';
  ctx.beginPath();
  ctx.arc(104, 52, 6.2, 0, TAU);
  ctx.arc(152, 52, 6.2, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(102, 50, 2.0, 0, TAU);
  ctx.arc(150, 50, 2.0, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#362115';
  ctx.lineWidth = 4.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(121, 61, 7, 0.14 * Math.PI, 0.92 * Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(135, 61, 7, 0.08 * Math.PI, 0.86 * Math.PI);
  ctx.stroke();
  ctx.fillStyle = 'rgba(244, 132, 168, 0.62)';
  ctx.beginPath();
  ctx.ellipse(86, 63, 10, 5.5, 0, 0, TAU);
  ctx.ellipse(170, 63, 10, 5.5, 0, 0, TAU);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makePressureGaugeTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#fff9ec';
  ctx.beginPath();
  ctx.arc(64, 64, 60, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#c89242';
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.strokeStyle = '#4a3220';
  ctx.lineWidth = 4;
  for (let i = 0; i < 9; i++) {
    const a = -Math.PI * 1.2 + (i / 8) * Math.PI * 1.4;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a) * 38, 64 + Math.sin(a) * 38);
    ctx.lineTo(64 + Math.cos(a) * 48, 64 + Math.sin(a) * 48);
    ctx.stroke();
  }
  ctx.strokeStyle = '#e11d48';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(64, 64);
  ctx.lineTo(94, 44);
  ctx.stroke();
  ctx.fillStyle = '#3a2518';
  ctx.beginPath();
  ctx.arc(64, 64, 7, 0, TAU);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Rich top-down foam/swirl disc for the 7 non-preset drinks so all 12 drinks look luscious on 3D mugs.
 * Rendered at 256×256 (>2.5× supersampled for the compact 3D mug rim, 75% less RAM/VRAM vs 512×512).
 */
function createRichCremaTexture(drink: CafeDrinkSpec, maxAnisotropy = 8): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.scale(0.5, 0.5);
  const cx = 256;
  const cy = 256;

  const bg = ctx.createRadialGradient(cx, cy, 24, cx, cy, 256);
  bg.addColorStop(0, drink.foamHex);
  bg.addColorStop(0.55, drink.liquidHex);
  bg.addColorStop(1, '#361b0c');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, 256, 0, TAU);
  ctx.fill();

  // Gentle barista crema rosette swirl
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = drink.foamHex;
  ctx.lineWidth = 18;
  ctx.lineCap = 'round';
  ctx.globalAlpha = 0.78;
  ctx.beginPath();
  for (let i = 0; i <= 54; i++) {
    const t = i / 54;
    const ang = t * Math.PI * 4.2;
    const rad = 16 + t * 145;
    const x = Math.cos(ang) * rad;
    const y = Math.sin(ang) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Accent garnish dots (e.g. boba pearls, cocoa dust, peach fizz bubbles, ice glints)
  ctx.globalAlpha = 0.88;
  ctx.fillStyle = drink.accentHex;
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.4;
    const r = 74 + (i % 2) * 44;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * r, Math.sin(a) * r, drink.id === 'boba_milk' ? 18 : 11, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.max(1, Math.min(16, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds a plush wearable 3D Barista Beret matching src/catCafe3d.ts geometry,
 * mounted cleanly onto a KuroCatEngine3D's headMount and tracked for disposal.
 */
function buildWearableBeret3D(
  domeHex: string,
  bandHex: string,
  rimHex: string,
  badgeHex: string,
): { group: THREE.Group; dispose(): void } {
  const disposables: Array<{ dispose(): void }> = [];
  const track = <T extends { dispose(): void }>(r: T): T => {
    disposables.push(r);
    return r;
  };

  const group = new THREE.Group();
  const domeMat = track(createCafeToonMaterial(domeHex, { rimHex, specStrength: 0.16 }));
  const bandMat = track(createCafeToonMaterial(bandHex, { rimHex, specStrength: 0.10 }));
  const badgeMat = track(
    createCafeToonMaterial(badgeHex, {
      rimHex: '#fff9e6',
      specStrength: 0.52,
      emissiveHex: badgeHex,
      emissiveStrength: 0.12,
    }),
  );

  const dome = new THREE.Mesh(track(new THREE.SphereGeometry(0.30, 22, 16)), domeMat);
  dome.scale.set(1.04, 0.43, 0.98);
  dome.position.set(0, 0.065, 0);

  const band = new THREE.Mesh(track(new THREE.TorusGeometry(0.225, 0.032, 10, 22)), bandMat);
  band.rotation.x = Math.PI / 2;
  band.position.set(0, 0.015, 0);

  const stem = new THREE.Mesh(track(new THREE.CylinderGeometry(0.016, 0.022, 0.082, 8)), bandMat);
  stem.position.set(0.02, 0.195, 0);
  stem.rotation.z = -0.16;

  // Cute brass/mocha café pin on beret front rim
  const pin = new THREE.Mesh(track(new THREE.CylinderGeometry(0.034, 0.034, 0.016, 14)), badgeMat);
  pin.rotation.x = Math.PI / 2;
  pin.position.set(0.11, 0.055, 0.245);

  group.add(dome, band, stem, pin);
  group.position.set(0.015, 0.422, 0.012);
  group.rotation.set(-0.06, 0.03, -0.11);

  return {
    group,
    dispose() {
      group.parent?.remove(group);
      for (const d of disposables) {
        try {
          d.dispose();
        } catch {
          // ignore
        }
      }
      disposables.length = 0;
    },
  };
}

/**
 * Foreground Wide 3D Dual-Cat Oak Espresso Bar Counter Scene (Layer 3, transparent alpha WebGL).
 * Houses the full 4.68-unit fluted oak bar, grinder, retro espresso machine, clickable brass bell,
 * gliding active brew mug with live 3D latte art + curved milk/espresso pour stream,
 * frothing stainless milk pitcher, 3-cup wooden serving tray with raycast hover/click,
 * copper gooseneck kettle, glass croissant dome, mini cactus, and 3D steam puff pool.
 */
class WideDualCafeBar3D {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(24, 1.35, 0.1, 60);
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly disposables: Array<{ dispose(): void }> = [];

  private readonly root = new THREE.Group();
  private readonly grinderGroup = new THREE.Group();
  private readonly grinderBeansGroup = new THREE.Group();
  private grinderLedMat!: THREE.ShaderMaterial;

  private readonly espressoGroup = new THREE.Group();
  private espressoLedMat!: THREE.ShaderMaterial;
  private portaHandle!: THREE.Mesh;

  private readonly bellGroup = new THREE.Group();
  private bellPlunger!: THREE.Mesh;
  private bellHoverRingMat!: THREE.MeshBasicMaterial;
  private bellPress = 0;

  private readonly activeMugAnchor = new THREE.Group();
  private readonly activeMugSub = new THREE.Group();
  private activeHoverRingMat!: THREE.MeshBasicMaterial;
  private activeParts!: MugVisualParts;
  private activeCustomArtTex: THREE.CanvasTexture | null = null;

  private readonly pitcherGroup = new THREE.Group();
  private pitcherFoamMesh!: THREE.Mesh;
  private readonly frotherGroup = new THREE.Group();
  private readonly frotherSpinGroup = new THREE.Group();
  private readonly pourTube: TaperTube3D;
  private readonly pourMat: THREE.ShaderMaterial;

  // Live prop grip anchors updated every frame for pixel-exact cat paw locking
  private readonly espressoGripWorld = new THREE.Vector3(ESPRESSO_MUG_X + 0.14, BAR_TOP_Y + 0.36, 0.16);
  private readonly activeMugPosWorld = new THREE.Vector3(CENTER_MUG_X, BAR_TOP_Y + 0.012, CENTER_MUG_Z);
  private readonly pitcherGripLeftWorld = new THREE.Vector3(0.62, BAR_TOP_Y + 0.30, 0.24);
  private readonly pitcherHandleWorld = new THREE.Vector3(0.44, BAR_TOP_Y + 0.24, 0.10);
  private readonly frotherGripWorld = new THREE.Vector3(0.86, BAR_TOP_Y + 0.44, 0.24);

  private readonly sipMugGroup = new THREE.Group();
  private sipParts!: MugVisualParts;
  private sipCustomArtTex: THREE.CanvasTexture | null = null;

  public readonly traySlots: TraySlot3D[] = [];
  private readonly hitTargets: Array<{ mesh: THREE.Object3D; kind: BarHitKind }> = [];
  private readonly hitKindByMesh = new Map<THREE.Object3D, BarHitKind>();
  private readonly activeHitMeshes: THREE.Object3D[] = [];
  private readonly drinkTexMap = new Map<CafeDrinkId, THREE.CanvasTexture>();
  private readonly steamPuffs: SteamPuff3D[] = [];

  private hoveredHit: BarHitKind | null = null;
  private maxAniso = 8;
  private disposed = false;

  // Scratch vectors (zero per-frame allocations)
  private readonly tmpP0 = new THREE.Vector3();
  private readonly tmpP1 = new THREE.Vector3();
  private readonly tmpP2 = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();
  private readonly tmpUnprojNdc = new THREE.Vector2();

  // Strictly incremental animation accumulators (ZERO Math.sin(elapsed * dynamicFreq))
  private grindSpinPhase = 0;
  private espressoVibPhase = 0;
  private pitcherSwirlPhase = 0;
  private pourRipplePhase = 0;
  private hoverPulsePhase = 0;
  private handoffGlowPhase = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: false,
        powerPreference: 'default',
      });
    }
    this.renderer.setPixelRatio(getCoopCanvasDpr(1.5));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.maxAniso = this.renderer.capabilities?.getMaxAnisotropy?.() ?? 8;

    this.pourMat = this.track(
      createCafeToonMaterial('#fff6ea', {
        rimHex: '#ffffff',
        rimStrength: 0.42,
        emissiveHex: '#f5e1c2',
        emissiveStrength: 0.16,
      }),
    );
    this.pourTube = new TaperTube3D(16, 8, this.pourMat, 14);
    this.pourTube.mesh.visible = false;

    this.buildScene();
    this.scene.add(this.root);
    this.root.add(this.pourTube.mesh);
  }

  private track<T extends { dispose(): void }>(res: T): T {
    this.disposables.push(res);
    return res;
  }

  private registerHitTarget(mesh: THREE.Object3D, kind: BarHitKind): void {
    this.hitTargets.push({ mesh, kind });
    this.hitKindByMesh.set(mesh, kind);
  }

  private getOrCreateDrinkTexture(drink: CafeDrinkSpec): THREE.CanvasTexture | null {
    if (this.disposed) return null;
    const cached = this.drinkTexMap.get(drink.id);
    if (cached) return cached;
    const tex = drink.latteArt
      ? createPresetLatteArtTexture(drink, this.maxAniso)
      : createRichCremaTexture(drink, this.maxAniso);
    if (tex) {
      this.drinkTexMap.set(drink.id, tex);
    }
    return tex;
  }

  private createCeramicMugVisuals(
    mugFaceMat: THREE.ShaderMaterial,
    creamMat: THREE.ShaderMaterial,
    innerMat: THREE.ShaderMaterial,
    targetGroup: THREE.Group,
  ): MugVisualParts {
    const mugOuter = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.138, 0.114, 0.205, 24, 1, true)),
      mugFaceMat,
    );
    mugOuter.rotation.y = Math.PI;
    mugOuter.position.y = 0.12;

    const mugBottom = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.114, 0.112, 0.02, 20)),
      creamMat,
    );
    mugBottom.position.y = 0.024;

    const mugInner = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.125, 0.104, 0.195, 20, 1, true)),
      innerMat,
    );
    mugInner.position.y = 0.122;

    const mugRim = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(0.131, 0.011, 10, 24)),
      creamMat,
    );
    mugRim.rotation.x = Math.PI / 2;
    mugRim.position.y = 0.222;

    const mugHandle = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(0.056, 0.015, 10, 18, Math.PI * 1.2)),
      creamMat,
    );
    mugHandle.position.set(0.135, 0.125, 0);
    mugHandle.rotation.z = -Math.PI * 0.6;

    const liquidMat = this.track(createCafeToonMaterial('#b37142', { specStrength: 0.32 }));
    const liquidMesh = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.122, 0.102, 0.175, 20)),
      liquidMat,
    );
    liquidMesh.position.y = 0.11;

    const foamMat = this.track(createCafeToonMaterial('#fff6ea', { specStrength: 0.12 }));
    const foamMesh = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(0.124, 20, 10, 0, TAU, 0, Math.PI * 0.5)),
      foamMat,
    );
    foamMesh.scale.set(1, 0.22, 1);
    foamMesh.position.y = 0.205;

    const artMat = this.track(
      new THREE.MeshBasicMaterial({ map: null, transparent: true, opacity: 0, depthWrite: false }),
    );
    const artMesh = new THREE.Mesh(this.track(new THREE.CircleGeometry(0.123, 28)), artMat);
    artMesh.rotation.x = -Math.PI / 2;
    artMesh.position.y = 0.233;

    targetGroup.add(mugOuter, mugBottom, mugInner, mugRim, mugHandle, liquidMesh, foamMesh, artMesh);
    return { liquidMesh, liquidMat, foamMesh, foamMat, artMesh, artMat };
  }

  private buildScene(): void {
    // Drink top textures are created lazily on first use via getOrCreateDrinkTexture()
    // so startup doesn't allocate 12 × 512² CPU+GPU bitmaps for unbrewed drinks.

    const woodTopMat = this.track(createCafeToonMaterial('#dfa268', { rimHex: '#ffefd5', specStrength: 0.22 }));
    const woodTrimMat = this.track(createCafeToonMaterial('#c7874e', { rimHex: '#ffe3bc', specStrength: 0.16 }));
    const woodDarkMat = this.track(createCafeToonMaterial('#7d4e2e', { rimHex: '#d49a6a', specStrength: 0.10 }));
    const woodPlinthMat = this.track(createCafeToonMaterial('#472916', { rimHex: '#8d5b36', specStrength: 0.08 }));
    const woodSlatMat = this.track(createCafeToonMaterial('#6b4125', { rimHex: '#c68a58', specStrength: 0.08 }));
    const trayMat = this.track(createCafeToonMaterial('#5b341b', { rimHex: '#d49a6a', specStrength: 0.14 }));
    const trayInnerMat = this.track(createCafeToonMaterial('#8c5a34', { rimHex: '#f0c696', specStrength: 0.12 }));
    const creamMat = this.track(createCafeToonMaterial('#f5ead8', { rimHex: '#ffffff', specStrength: 0.24 }));
    const espressoBodyMat = this.track(createCafeToonMaterial('#e5d0b0', { rimHex: '#fff5e4', specStrength: 0.22 }));
    const brassMat = this.track(createCafeToonMaterial('#e5a94c', { rimHex: '#fff3c4', specStrength: 0.48 }));
    const copperMat = this.track(createCafeToonMaterial('#d47f47', { rimHex: '#ffd8b0', specStrength: 0.48 }));
    const steelMat = this.track(createCafeToonMaterial('#cfd8e4', { rimHex: '#ffffff', specStrength: 0.54 }));
    const darkMetalMat = this.track(createCafeToonMaterial('#352620', { rimHex: '#8c7468', specStrength: 0.25 }));
    const glassMat = this.track(
      createCafeToonMaterial('#ffffff', {
        rimHex: '#ffffff',
        rimStrength: 0.90,
        specStrength: 0.95,
        transparent: true,
        opacity: 0.18,
      }),
    );

    // 1) Compact Grounding Contact Shadow
    const shadowTex = this.track(makeSoftShadowTex());
    const shadowPlane = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(4.45, 1.48)),
      this.track(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(0, 0.002, 0.08);
    this.root.add(shadowPlane);

    // 2) COMPACT COZY FLUTED 3D OAK CAFÉ COUNTER (width = 3.82 — tight shoulder-to-shoulder desktop pet width!)
    const counterGroup = new THREE.Group();

    const plinth = new THREE.Mesh(this.track(new THREE.BoxGeometry(3.56, 0.09, 0.50)), woodPlinthMat);
    plinth.position.set(0, 0.045, 0);
    counterGroup.add(plinth);

    const baseBody = new THREE.Mesh(this.track(new THREE.BoxGeometry(3.64, 0.58, 0.56)), woodDarkMat);
    baseBody.position.set(0, 0.37, 0);
    counterGroup.add(baseBody);

    // 23 vertical walnut front slats spanning the compact oak bar
    const slatGeo = this.track(new THREE.BoxGeometry(0.068, 0.52, 0.022));
    for (let i = -11; i <= 11; i++) {
      const slat = new THREE.Mesh(slatGeo, woodSlatMat);
      slat.position.set(i * 0.152, 0.37, 0.285);
      counterGroup.add(slat);
    }

    // Subtle brass apron trim strip right beneath tabletop overhang
    const brassStrip = new THREE.Mesh(this.track(new THREE.BoxGeometry(3.68, 0.022, 0.026)), brassMat);
    brassStrip.position.set(0, 0.652, 0.288);
    counterGroup.add(brassStrip);

    // Compact beveled cream-oak tabletop slab
    const topUnder = new THREE.Mesh(this.track(new THREE.BoxGeometry(3.76, 0.03, 0.64)), woodTrimMat);
    topUnder.position.set(0, 0.675, 0.02);
    const topSlab = new THREE.Mesh(this.track(new THREE.BoxGeometry(3.82, 0.046, 0.68)), woodTopMat);
    topSlab.position.set(0, 0.70, 0.02);
    counterGroup.add(topUnder, topSlab);

    // Centered Brass-Trimmed "☕ KUROCAT CAFÉ · DUO BAR 🐾" Front Nameplate
    const signTex = this.track(makeDuoBarSignTex(this.maxAniso));
    const signBacking = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.56, 0.285, 0.032)), woodPlinthMat);
    signBacking.position.set(0, 0.365, 0.296);
    const signFront = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(1.51, 0.26)),
      this.track(new THREE.MeshBasicMaterial({ map: signTex })),
    );
    signFront.position.set(0, 0.365, 0.314);
    counterGroup.add(signBacking, signFront);

    // Center Co-op Latte-Art Oak Coaster Strip (right between both elbow-to-elbow cats!)
    const coopMatBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.48, 0.012, 0.38)), trayMat);
    coopMatBase.position.set(CENTER_MUG_X, BAR_TOP_Y + 0.005, CENTER_MUG_Z);
    const coopMatInlay = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.014, 0.32)), trayInnerMat);
    coopMatInlay.position.set(CENTER_MUG_X, BAR_TOP_Y + 0.006, CENTER_MUG_Z);
    counterGroup.add(coopMatBase, coopMatInlay);

    // Right-Side Dedicated 3-Cup Wooden Serving Tray with Brass Side Handles
    const trayCenterX = 0.95;
    const trayBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.96, 0.02, 0.38)), trayMat);
    trayBase.position.set(trayCenterX, BAR_TOP_Y + 0.01, 0.08);
    const trayInner = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.89, 0.022, 0.32)), trayInnerMat);
    trayInner.position.set(trayCenterX, BAR_TOP_Y + 0.011, 0.08);
    const handleGeo = this.track(new THREE.TorusGeometry(0.052, 0.010, 8, 16, Math.PI));
    for (const side of [-1, 1]) {
      const th = new THREE.Mesh(handleGeo, brassMat);
      th.position.set(trayCenterX + side * 0.48, BAR_TOP_Y + 0.022, 0.08);
      th.rotation.y = Math.PI / 2;
      counterGroup.add(th);
    }
    counterGroup.add(trayBase, trayInner);

    this.root.add(counterGroup);

    // 3) Far-Left 3D Mini Potted Cactus (x = CACTUS_X)
    const cactusGroup = new THREE.Group();
    cactusGroup.position.set(CACTUS_X, BAR_TOP_Y, 0.14);
    const potMat = this.track(createCafeToonMaterial('#c97a57', { rimHex: '#f5b89a', specStrength: 0.14 }));
    const soilMat = this.track(createCafeToonMaterial('#472c1c', { specStrength: 0.05 }));
    const cactusMat = this.track(createCafeToonMaterial('#5da25e', { rimHex: '#c6f6bd', specStrength: 0.16 }));
    const flowerMat = this.track(
      createCafeToonMaterial('#fbbf24', { rimHex: '#fef08a', emissiveHex: '#f59e0b', emissiveStrength: 0.25 }),
    );
    const pot = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.082, 0.062, 0.11, 16)), potMat);
    pot.position.y = 0.055;
    const potRim = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.082, 0.014, 8, 18)), potMat);
    potRim.rotation.x = Math.PI / 2;
    potRim.position.y = 0.106;
    const soil = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.072, 0.072, 0.012, 14)), soilMat);
    soil.position.y = 0.106;
    const cTrunk = new THREE.Mesh(this.track(new THREE.CapsuleGeometry(0.046, 0.11, 8, 14)), cactusMat);
    cTrunk.position.y = 0.18;
    const cArmL = new THREE.Mesh(this.track(new THREE.CapsuleGeometry(0.026, 0.055, 6, 10)), cactusMat);
    cArmL.position.set(-0.056, 0.19, 0);
    cArmL.rotation.z = 0.45;
    const cArmR = new THREE.Mesh(this.track(new THREE.CapsuleGeometry(0.024, 0.048, 6, 10)), cactusMat);
    cArmR.position.set(0.052, 0.165, 0.01);
    cArmR.rotation.z = -0.48;
    const cFlower = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.022, 10, 8)), flowerMat);
    cFlower.position.set(0.008, 0.275, 0.005);
    cactusGroup.add(pot, potRim, soil, cTrunk, cArmL, cArmR, cFlower);
    this.root.add(cactusGroup);

    // 4) Left-Station 3D Coffee Bean Grinder (x = GRINDER_X, z = -0.10) with spinning bean hopper!
    this.grinderGroup.position.set(GRINDER_X, BAR_TOP_Y, -0.10);
    const gBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.24, 0.05, 0.26)), woodDarkMat);
    gBase.position.y = 0.025;
    const gBody = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.088, 0.102, 0.24, 18)), darkMetalMat);
    gBody.position.set(0, 0.165, -0.02);
    const gCollar = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.095, 0.092, 0.032, 18)), brassMat);
    gCollar.position.set(0, 0.295, -0.02);
    const gChute = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.056, 0.052, 0.08)), steelMat);
    gChute.position.set(0, 0.19, 0.08);
    const gCatchCup = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.046, 0.038, 0.09, 14)), steelMat);
    gCatchCup.position.set(0, 0.092, 0.075);
    const gHopper = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.115, 0.068, 0.155, 18)), glassMat);
    gHopper.position.set(0, 0.382, -0.02);
    const gLid = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.118, 0.118, 0.02, 18)), woodDarkMat);
    gLid.position.set(0, 0.466, -0.02);
    this.grinderLedMat = this.track(
      createCafeToonMaterial('#34d399', { emissiveHex: '#34d399', emissiveStrength: 0.72 }),
    );
    const gLed = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.016, 10, 8)), this.grinderLedMat);
    gLed.position.set(0.055, 0.22, 0.072);

    // Roasted 3D coffee beans spinning inside hopper
    const beanMat = this.track(createCafeToonMaterial('#4b2511', { rimHex: '#a46437', specStrength: 0.26 }));
    const beanGeo = this.track(new THREE.SphereGeometry(0.021, 8, 6));
    this.grinderBeansGroup.position.set(0, 0.355, -0.02);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      const rad = i < 4 ? 0.028 : 0.062;
      const bean = new THREE.Mesh(beanGeo, beanMat);
      bean.scale.set(1.25, 0.75, 0.9);
      bean.position.set(Math.cos(a) * rad, (i % 3) * 0.022 - 0.015, Math.sin(a) * rad);
      bean.rotation.set(i * 0.6, a, i * 0.4);
      this.grinderBeansGroup.add(bean);
    }

    const grinderHit = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.28, 0.50, 0.30)),
      this.track(new THREE.MeshBasicMaterial({ visible: false })),
    );
    grinderHit.position.set(0, 0.25, 0);
    this.registerHitTarget(grinderHit, 'grinder');

    this.grinderGroup.add(
      gBase,
      gBody,
      gCollar,
      gChute,
      gCatchCup,
      gHopper,
      gLid,
      gLed,
      this.grinderBeansGroup,
      grinderHit,
    );
    this.root.add(this.grinderGroup);

    // 5) Left-Station 3D Retro Espresso Machine (x = -1.24, z = -0.16 — clear front apron for mug & saucer!)
    this.espressoGroup.position.set(ESPRESSO_MUG_X, BAR_TOP_Y, -0.16);
    const espBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.44, 0.048, 0.28)), darkMetalMat);
    espBase.position.set(0, 0.024, -0.01);
    const espBack = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.48, 0.18)), espressoBodyMat);
    espBack.position.set(0, 0.27, -0.06);
    const espRecess = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.34, 0.32, 0.025)), darkMetalMat);
    espRecess.position.set(0, 0.22, 0.032);
    const espTop = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.45, 0.14, 0.36)), espressoBodyMat);
    espTop.position.set(0, 0.48, 0.06);
    const espCapTrim = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.46, 0.024, 0.37)), woodDarkMat);
    espCapTrim.position.set(0, 0.556, 0.06);
    const espBrassCap = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.072, 0.064, 0.09, 16)), brassMat);
    espBrassCap.position.set(0, 0.382, 0.22);
    const espSpout = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.018, 0.014, 0.042, 10)), steelMat);
    espSpout.position.set(0, 0.328, 0.24);
    this.portaHandle = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.019, 0.023, 0.20, 10)), woodDarkMat);
    this.portaHandle.rotation.set(Math.PI / 2, 0, -0.44);
    this.portaHandle.position.set(0.082, 0.358, 0.31);
    const grate = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.34, 0.014, 0.14)), steelMat);
    grate.position.set(0, 0.052, 0.06);

    const gaugeTex = this.track(makePressureGaugeTex());
    const gauge = new THREE.Mesh(
      this.track(new THREE.CircleGeometry(0.052, 20)),
      this.track(new THREE.MeshBasicMaterial({ map: gaugeTex })),
    );
    gauge.position.set(-0.11, 0.48, 0.243);

    this.espressoLedMat = this.track(
      createCafeToonMaterial('#34d399', { emissiveHex: '#34d399', emissiveStrength: 0.78 }),
    );
    const led = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.022, 12, 10)), this.espressoLedMat);
    led.position.set(0.12, 0.48, 0.24);

    // Two mini espresso cups warming on top rail
    const miniCup1 = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.042, 0.034, 0.062, 14)), creamMat);
    miniCup1.position.set(-0.10, 0.598, 0.03);
    const miniCup2 = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.042, 0.034, 0.062, 14)), creamMat);
    miniCup2.position.set(0.02, 0.598, 0.01);

    const wand = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.009, 0.009, 0.20, 8)), steelMat);
    wand.position.set(0.16, 0.30, 0.14);
    wand.rotation.z = -0.22;

    const espHit = new THREE.Mesh(
      this.track(new THREE.BoxGeometry(0.50, 0.62, 0.44)),
      this.track(new THREE.MeshBasicMaterial({ visible: false })),
    );
    espHit.position.set(0, 0.30, 0.04);
    this.registerHitTarget(espHit, 'espresso');

    this.espressoGroup.add(
      espBase,
      espBack,
      espRecess,
      espTop,
      espCapTrim,
      espBrassCap,
      espSpout,
      this.portaHandle,
      grate,
      gauge,
      led,
      miniCup1,
      miniCup2,
      wand,
      espHit,
    );
    this.root.add(this.espressoGroup);

    // 6) Clickable 3D Brass Service Bell (x = -0.58)
    this.bellGroup.position.copy(BELL_POS);
    const bBase = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.082, 0.088, 0.024, 18)), darkMetalMat);
    bBase.position.y = 0.012;
    const bDome = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(0.076, 18, 12, 0, TAU, 0, Math.PI * 0.54)),
      brassMat,
    );
    bDome.position.y = 0.022;
    this.bellPlunger = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.021, 0.023, 0.032, 12)), brassMat);
    this.bellPlunger.position.y = 0.104;
    this.bellHoverRingMat = this.track(
      new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0, depthWrite: false }),
    );
    const bellRing = new THREE.Mesh(this.track(new THREE.RingGeometry(0.095, 0.125, 24)), this.bellHoverRingMat);
    bellRing.rotation.x = -Math.PI / 2;
    bellRing.position.y = 0.005;
    const bellHit = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.12, 0.12, 0.18, 12)),
      this.track(new THREE.MeshBasicMaterial({ visible: false })),
    );
    bellHit.position.y = 0.08;
    this.registerHitTarget(bellHit, 'bell');
    this.bellGroup.add(bBase, bDome, this.bellPlunger, bellRing, bellHit);
    this.root.add(this.bellGroup);

    // 7) Active Gliding 3D Ceramic Smile Mug on Saucer + Dedicated Sipping Mug + 3 Tray Mugs
    const mugFaceTex = this.track(makeMugFaceTex());
    const mugFaceMat = this.track(createCafeToonMaterial('#ffffff', { map: mugFaceTex, specStrength: 0.28 }));
    const mugInnerMat = this.track(createCafeToonMaterial('#e8dccb', { side: THREE.BackSide, specStrength: 0.08 }));

    this.activeMugAnchor.position.set(CENTER_MUG_X, BAR_TOP_Y + 0.012, CENTER_MUG_Z);
    const activeSaucer = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.166, 0.126, 0.024, 24)),
      creamMat,
    );
    activeSaucer.position.y = 0.012;

    this.activeHoverRingMat = this.track(
      new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0, depthWrite: false }),
    );
    const activeRing = new THREE.Mesh(
      this.track(new THREE.RingGeometry(0.168, 0.204, 28)),
      this.activeHoverRingMat,
    );
    activeRing.rotation.x = -Math.PI / 2;
    activeRing.position.y = 0.006;

    this.activeParts = this.createCeramicMugVisuals(mugFaceMat, creamMat, mugInnerMat, this.activeMugSub);
    this.activeMugSub.position.y = 0.012;
    this.activeMugSub.rotation.x = 0.12;

    const activeHit = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.20, 0.18, 0.30, 14)),
      this.track(new THREE.MeshBasicMaterial({ visible: false })),
    );
    activeHit.position.y = 0.14;
    this.registerHitTarget(activeHit, 'active-mug');

    this.activeMugAnchor.add(activeSaucer, activeRing, this.activeMugSub, activeHit);
    this.root.add(this.activeMugAnchor);

    // Dedicated Sipping Mug (glides up from clicked tray slot to Cat B's face!)
    this.sipParts = this.createCeramicMugVisuals(mugFaceMat, creamMat, mugInnerMat, this.sipMugGroup);
    this.sipParts.liquidMesh.scale.set(1, 0.96, 1);
    this.sipParts.liquidMesh.position.y = 0.036 + 0.175 * 0.96 * 0.5;
    this.sipParts.foamMesh.position.y = 0.205;
    this.sipParts.artMesh.position.y = 0.233;
    this.sipMugGroup.visible = false;
    this.root.add(this.sipMugGroup);

    // 3 Clickable Served 3D Mugs on the Right-Side Wooden Serving Tray
    for (let i = 0; i < TRAY_SLOT_POS.length; i++) {
      const slotPos = TRAY_SLOT_POS[i];
      const slotGroup = new THREE.Group();
      slotGroup.position.copy(slotPos);
      slotGroup.visible = false;

      const saucer = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.158, 0.118, 0.022, 22)), creamMat);
      saucer.position.y = 0.011;
      slotGroup.add(saucer);

      const hoverRingMat = this.track(
        new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0, depthWrite: false }),
      );
      const hoverRing = new THREE.Mesh(this.track(new THREE.RingGeometry(0.152, 0.186, 26)), hoverRingMat);
      hoverRing.rotation.x = -Math.PI / 2;
      hoverRing.position.y = 0.006;
      slotGroup.add(hoverRing);

      const mugSub = new THREE.Group();
      mugSub.scale.setScalar(0.88);
      mugSub.position.y = 0.01;
      const parts = this.createCeramicMugVisuals(mugFaceMat, creamMat, mugInnerMat, mugSub);
      parts.liquidMesh.scale.set(1, 0.96, 1);
      parts.liquidMesh.position.y = 0.036 + 0.175 * 0.96 * 0.5;
      parts.foamMesh.position.y = 0.205;
      parts.artMesh.position.y = 0.233;
      // Gently tilt toward camera so cute smiling face & crisp 3D latte art both sparkle!
      mugSub.rotation.x = 0.16;
      slotGroup.add(mugSub);

      const hitMesh = new THREE.Mesh(
        this.track(new THREE.CylinderGeometry(0.165, 0.155, 0.28, 12)),
        this.track(new THREE.MeshBasicMaterial({ visible: false })),
      );
      hitMesh.position.y = 0.13;
      slotGroup.add(hitMesh);
      this.registerHitTarget(hitMesh, `tray-${i}` as BarHitKind);

      this.root.add(slotGroup);
      this.traySlots.push({
        index: i,
        pos: slotPos.clone(),
        group: slotGroup,
        mugSub,
        saucer,
        hoverRing,
        hoverRingMat,
        hitMesh,
        liquidMat: parts.liquidMat,
        foamMat: parts.foamMat,
        artMesh: parts.artMesh,
        artMat: parts.artMat,
        drink: null,
        customArtCanvas: null,
        customArtTex: null,
        drewManually: false,
        hoverScale: 1,
        popAge: 1,
      });
    }

    // 8) 3D Stainless Milk Frothing Pitcher + Rising Microfoam Dome + Handheld 3D Milk Frother Whisk!
    const pBody = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.078, 0.096, 0.168, 20)), steelMat);
    pBody.position.y = 0.084;
    const pMilkTop = new THREE.Mesh(
      this.track(new THREE.CircleGeometry(0.072, 18)),
      this.track(createCafeToonMaterial('#fff9f0', { specStrength: 0.12 })),
    );
    pMilkTop.rotation.x = -Math.PI / 2;
    pMilkTop.position.y = 0.160;

    // Fluffy rising 3D microfoam pillow inside the milk pitcher while frothing!
    this.pitcherFoamMesh = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(0.074, 18, 12, 0, TAU, 0, Math.PI * 0.58)),
      this.track(
        createCafeToonMaterial('#fffdf7', {
          rimHex: '#ffffff',
          rimStrength: 0.35,
          specStrength: 0.14,
        }),
      ),
    );
    this.pitcherFoamMesh.position.y = 0.158;
    this.pitcherFoamMesh.scale.set(0.95, 0.24, 0.95);

    const pHandle = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(0.050, 0.014, 8, 16, Math.PI * 1.1)),
      steelMat,
    );
    pHandle.position.set(0.090, 0.090, 0);
    pHandle.rotation.z = -Math.PI * 0.45;
    const pSpout = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.027, 0.064, 10)), steelMat);
    pSpout.position.set(-0.085, 0.150, 0);
    pSpout.rotation.z = Math.PI * 0.42;
    this.pitcherGroup.add(pBody, pMilkTop, this.pitcherFoamMesh, pHandle, pSpout);
    this.pitcherGroup.position.copy(PITCHER_REST_POS);
    this.root.add(this.pitcherGroup);

    // 8b) Cute 3D Handheld Electric Milk Frother Whisk (Cat B grips & spins it inside the pitcher during Step 1!)
    const fGrip = new THREE.Mesh(this.track(new THREE.CapsuleGeometry(0.028, 0.105, 8, 14)), woodDarkMat);
    fGrip.position.y = 0.255;
    const fCap = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.026, 0.029, 0.024, 14)), brassMat);
    fCap.position.y = 0.190;
    const fBtn = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.011, 10, 8)), creamMat);
    fBtn.position.set(0, 0.255, 0.027);
    const fShaft = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.006, 0.006, 0.185, 10)), steelMat);
    fShaft.position.y = 0.095;
    // Spinning double coiled whisk rings at bottom tip
    const fWhiskOuter = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.032, 0.006, 8, 18)), steelMat);
    fWhiskOuter.rotation.x = Math.PI / 2;
    const fWhiskInner = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.020, 0.005, 8, 16)), brassMat);
    fWhiskInner.rotation.x = Math.PI / 2;
    fWhiskInner.position.y = 0.006;
    const fFoamSplash = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(0.044, 0.010, 8, 16)),
      this.track(createCafeToonMaterial('#fffdf8', { rimHex: '#ffffff', opacity: 0.88, transparent: true })),
    );
    fFoamSplash.rotation.x = Math.PI / 2;
    fFoamSplash.position.y = 0.012;
    this.frotherSpinGroup.add(fWhiskOuter, fWhiskInner, fFoamSplash);
    this.frotherSpinGroup.position.y = 0.008;
    this.frotherGroup.add(fGrip, fCap, fBtn, fShaft, this.frotherSpinGroup);
    this.frotherGroup.visible = false;
    this.root.add(this.frotherGroup);

    // 9) 3D Copper Gooseneck Pour-Over Kettle (Right-back decor)
    const kettleGroup = new THREE.Group();
    const kBody = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.088, 0.115, 0.175, 20)), copperMat);
    kBody.position.y = 0.088;
    const kLid = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.082, 0.09, 0.026, 20)), copperMat);
    kLid.position.y = 0.184;
    const kKnob = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.024, 12, 10)), woodDarkMat);
    kKnob.position.y = 0.21;
    const kHandle = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(0.062, 0.015, 10, 18, Math.PI * 1.15)),
      woodDarkMat,
    );
    kHandle.position.set(0.11, 0.10, 0);
    kHandle.rotation.z = -Math.PI * 0.56;
    const spoutCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.095, 0.045, 0),
      new THREE.Vector3(-0.175, 0.085, 0),
      new THREE.Vector3(-0.205, 0.165, 0),
      new THREE.Vector3(-0.245, 0.185, 0),
    ]);
    const kSpout = new THREE.Mesh(this.track(new THREE.TubeGeometry(spoutCurve, 14, 0.012, 8, false)), copperMat);
    kettleGroup.add(kBody, kLid, kKnob, kHandle, kSpout);
    kettleGroup.position.set(1.56, BAR_TOP_Y, -0.15);
    kettleGroup.rotation.y = -0.35;
    kettleGroup.scale.setScalar(0.84);
    this.root.add(kettleGroup);

    // 10) 3D Glass Croissant Dome (Far-right front pastry display)
    const pastryGroup = new THREE.Group();
    pastryGroup.position.set(1.62, BAR_TOP_Y, 0.14);
    pastryGroup.scale.setScalar(0.76);
    const pBoard = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.19, 0.195, 0.026, 22)), woodTopMat);
    pBoard.position.y = 0.013;
    const croissantMat = this.track(createCafeToonMaterial('#c97724', { rimHex: '#ffdf9e', specStrength: 0.22 }));
    const croissantCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.092, 0.052, 0.04),
      new THREE.Vector3(-0.048, 0.076, -0.02),
      new THREE.Vector3(0.0, 0.088, -0.036),
      new THREE.Vector3(0.048, 0.076, -0.02),
      new THREE.Vector3(0.092, 0.052, 0.04),
    ]);
    const croissant = new THREE.Mesh(
      this.track(new THREE.TubeGeometry(croissantCurve, 16, 0.038, 10, false)),
      croissantMat,
    );
    const dome = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(0.172, 22, 14, 0, TAU, 0, Math.PI * 0.54)),
      glassMat,
    );
    dome.position.y = 0.026;
    const domeKnob = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.025, 12, 10)), glassMat);
    domeKnob.position.y = 0.208;
    pastryGroup.add(pBoard, croissant, dome, domeKnob);
    this.root.add(pastryGroup);

    // 11) Volumetric 3D Steam Puff Pool (active mug + espresso wand + frothing pitcher + 3 tray cups!)
    const steamGeo = this.track(new THREE.SphereGeometry(0.044, 10, 8));
    const addSteam = (
      source: SteamPuff3D['source'],
      count: number,
      speedBase: number,
      scaleBase: number,
    ) => {
      for (let i = 0; i < count; i++) {
        const mat = this.track(
          new THREE.MeshBasicMaterial({
            color: '#fff8ee',
            transparent: true,
            opacity: 0,
            depthWrite: false,
          }),
        );
        const mesh = new THREE.Mesh(steamGeo, mat);
        this.root.add(mesh);
        this.steamPuffs.push({
          mesh,
          mat,
          xOff: (Math.random() - 0.5) * 0.07,
          yOff: 0,
          zOff: (Math.random() - 0.5) * 0.05,
          phase: (i / count + Math.random() * 0.25) % 1,
          speed: speedBase + Math.random() * 0.18,
          driftX: (Math.random() - 0.5) * 0.12,
          driftZ: (Math.random() - 0.5) * 0.05,
          baseScale: scaleBase + Math.random() * 0.34,
          source,
        });
      }
    };

    addSteam('active', 7, 0.42, 0.48);
    addSteam('espresso', 4, 0.56, 0.45);
    addSteam('pitcher', 6, 0.62, 0.52);
    addSteam('tray-0', 2, 0.38, 0.40);
    addSteam('tray-1', 2, 0.38, 0.40);
    addSteam('tray-2', 2, 0.38, 0.40);
  }

  public resize(width: number, height: number): void {
    if (this.disposed || width < 16 || height < 16) return;
    const dpr = getCoopCanvasDpr(1.5);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);

    const aspect = width / Math.max(1, height);
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    // Tight desktop-pet framing so the compact 3.82-unit oak bar fills ~94% width cleanly with zero dead space
    const tanHalfFov = Math.tan((this.camera.fov * Math.PI) / 360);
    const distW = 2.04 / (tanHalfFov * Math.max(1.0, aspect));
    const distH = 1.38 / tanHalfFov;
    const dist = Math.max(distW, distH);
    const el = (21 * Math.PI) / 180;
    const anchorY = 0.94;
    this.camera.position.set(0, anchorY + Math.sin(el) * dist, Math.cos(el) * dist);
    this.camera.lookAt(0, anchorY, 0);
  }

  public pressBell(): void {
    this.bellPress = 1;
  }

  public clearActiveCustomArt(): void {
    if (this.activeCustomArtTex) {
      this.activeCustomArtTex.dispose();
      this.activeCustomArtTex = null;
    }
    if (this.activeParts?.artMat) {
      this.activeParts.artMat.map = null;
      this.activeParts.artMat.needsUpdate = true;
    }
  }

  public setActiveDrinkVisuals(drink: CafeDrinkSpec, customCanvas: HTMLCanvasElement | null): void {
    if (this.disposed) return;
    if (this.activeCustomArtTex) {
      this.activeCustomArtTex.dispose();
      this.activeCustomArtTex = null;
    }
    (this.activeParts.liquidMat.uniforms.uColor.value as THREE.Color).set(drink.liquidHex);
    (this.activeParts.foamMat.uniforms.uColor.value as THREE.Color).set(drink.foamHex);

    if (customCanvas) {
      const tex = new THREE.CanvasTexture(customCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.max(1, Math.min(16, this.maxAniso));
      tex.needsUpdate = true;
      this.activeCustomArtTex = tex;
      this.activeParts.artMat.map = tex;
    } else {
      this.activeParts.artMat.map = this.getOrCreateDrinkTexture(drink);
    }
    this.activeParts.artMat.needsUpdate = true;
  }

  public applyDrinkToTraySlot(
    slotIndex: number,
    drink: CafeDrinkSpec | null,
    customCanvas: HTMLCanvasElement | null,
    drewManually = false,
  ): void {
    if (this.disposed) return;
    const slot = this.traySlots[slotIndex];
    if (!slot) return;
    if (slot.customArtTex) {
      slot.customArtTex.dispose();
      slot.customArtTex = null;
    }
    const prevCanvas = slot.customArtCanvas;
    const nextCanvas =
      drink && customCanvas
        ? customCanvas === prevCanvas
          ? prevCanvas
          : cloneCanvasSnapshot(customCanvas, 256)
        : null;
    if (prevCanvas && prevCanvas !== nextCanvas) {
      releaseCanvas(prevCanvas);
    }
    slot.drink = drink;
    slot.customArtCanvas = nextCanvas;
    slot.drewManually = Boolean(drink && drewManually);

    if (!drink) {
      slot.artMat.map = null;
      slot.artMat.opacity = 0;
      slot.artMat.needsUpdate = true;
      slot.group.visible = false;
      slot.artMesh.visible = false;
      return;
    }

    (slot.liquidMat.uniforms.uColor.value as THREE.Color).set(drink.liquidHex);
    (slot.foamMat.uniforms.uColor.value as THREE.Color).set(drink.foamHex);

    if (slot.customArtCanvas) {
      const tex = new THREE.CanvasTexture(slot.customArtCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.max(1, Math.min(16, this.maxAniso));
      tex.needsUpdate = true;
      slot.customArtTex = tex;
      slot.artMat.map = tex;
      slot.artMat.opacity = 1.0;
      slot.artMat.needsUpdate = true;
      slot.artMesh.visible = true;
    } else {
      const presetTex = this.getOrCreateDrinkTexture(drink);
      slot.artMat.map = presetTex;
      slot.artMat.opacity = presetTex ? 1.0 : 0;
      slot.artMat.needsUpdate = true;
      slot.artMesh.visible = Boolean(presetTex);
    }

    slot.group.visible = true;
    slot.mugSub.visible = true;
    slot.popAge = 0;
  }

  public clearSipMugVisuals(): void {
    if (this.sipCustomArtTex) {
      this.sipCustomArtTex.dispose();
      this.sipCustomArtTex = null;
    }
    if (this.sipParts?.artMat) {
      this.sipParts.artMat.map = null;
      this.sipParts.artMat.opacity = 0;
      this.sipParts.artMat.needsUpdate = true;
      this.sipParts.artMesh.visible = false;
    }
    this.sipMugGroup.visible = false;
  }

  public setSipMugDrink(drink: CafeDrinkSpec, customCanvas: HTMLCanvasElement | null): void {
    if (this.disposed) return;
    if (this.sipCustomArtTex) {
      this.sipCustomArtTex.dispose();
      this.sipCustomArtTex = null;
    }
    (this.sipParts.liquidMat.uniforms.uColor.value as THREE.Color).set(drink.liquidHex);
    (this.sipParts.foamMat.uniforms.uColor.value as THREE.Color).set(drink.foamHex);
    if (customCanvas) {
      const tex = new THREE.CanvasTexture(customCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.max(1, Math.min(16, this.maxAniso));
      tex.needsUpdate = true;
      this.sipCustomArtTex = tex;
      this.sipParts.artMat.map = tex;
      this.sipParts.artMat.opacity = 1;
      this.sipParts.artMesh.visible = true;
    } else {
      const preset = this.getOrCreateDrinkTexture(drink);
      this.sipParts.artMat.map = preset;
      this.sipParts.artMat.opacity = preset ? 1 : 0;
      this.sipParts.artMesh.visible = Boolean(preset);
    }
    this.sipParts.artMat.needsUpdate = true;
  }

  public getOccupiedTrayCount(): number {
    let n = 0;
    for (const s of this.traySlots) {
      if (s.drink) n += 1;
    }
    return n;
  }

  public findFirstEmptyTraySlot(): number {
    for (let i = 0; i < this.traySlots.length; i++) {
      if (!this.traySlots[i].drink) return i;
    }
    return -1;
  }

  public raycastAt(normX: number, normY: number): BarHitKind | null {
    if (this.disposed) return null;
    this.pointerNdc.set(normX * 2 - 1, -(normY * 2 - 1));
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    const activeMeshes = this.activeHitMeshes;
    activeMeshes.length = 0;
    for (const item of this.hitTargets) {
      if (item.kind.startsWith('tray-')) {
        const idx = Number(item.kind.slice(5));
        const slot = this.traySlots[idx];
        if (!slot || !slot.drink || !slot.group.visible) continue;
      }
      if (item.kind === 'active-mug' && !this.activeMugAnchor.visible) continue;
      activeMeshes.push(item.mesh);
    }
    if (activeMeshes.length === 0) return null;

    const hits = this.raycaster.intersectObjects(activeMeshes, false);
    for (const h of hits) {
      const k = this.hitKindByMesh.get(h.object);
      if (k) return k;
    }
    return null;
  }

  public setHoveredHit(hit: BarHitKind | null): void {
    this.hoveredHit = hit;
  }

  public projectWorldToCss(worldPos: THREE.Vector3, width: number, height: number): { x: number; y: number } {
    this.tmpProj.copy(worldPos).project(this.camera);
    return {
      x: (this.tmpProj.x * 0.5 + 0.5) * width,
      y: (-this.tmpProj.y * 0.5 + 0.5) * height,
    };
  }

  /**
   * Exact inverse projection: maps a stage CSS pixel (cssX, cssY) onto a world-space point
   * on the Z = targetZ plane in the foreground 3D bar camera. Zero aspect-ratio drift!
   */
  public unprojectCssToWorldAtZ(
    cssX: number,
    cssY: number,
    targetZ: number,
    width: number,
    height: number,
    out: THREE.Vector3,
  ): THREE.Vector3 {
    const ndcX = (cssX / Math.max(1, width)) * 2 - 1;
    const ndcY = -(cssY / Math.max(1, height)) * 2 + 1;
    this.tmpUnprojNdc.set(ndcX, ndcY);
    this.raycaster.setFromCamera(this.tmpUnprojNdc, this.camera);
    const ray = this.raycaster.ray;
    const dz = ray.direction.z;
    const t = Math.abs(dz) > 1e-5 ? (targetZ - ray.origin.z) / dz : 0;
    return out.copy(ray.origin).addScaledVector(ray.direction, t);
  }

  public getEspressoGripWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.espressoGripWorld);
  }

  public getActiveMugWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.activeMugPosWorld);
  }

  public getPitcherLeftGripWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.pitcherGripLeftWorld);
  }

  public getPitcherHandleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.pitcherHandleWorld);
  }

  public getFrotherGripWorldPos(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.frotherGripWorld);
  }

  public updateAndRender(
    dt: number,
    state: {
      phase: DuoCafePhase;
      phaseTime: number;
      drink: CafeDrinkSpec;
      serveTargetSlot: number;
      sippingSlotIdx: number;
      sipActive: boolean;
      sipWorldPos: THREE.Vector3;
      sipScale: number;
      sipRotX: number;
      sipRotY: number;
      sipRotZ: number;
      sipLiquidFill: number;
      sipFoamAlpha: number;
      sipArtAlpha: number;
      hasCustomArtReady: boolean;
    },
  ): void {
    if (this.disposed) return;
    const {
      phase,
      phaseTime,
      drink,
      serveTargetSlot,
      sippingSlotIdx,
      sipActive,
      sipWorldPos,
      sipScale,
      sipRotX,
      sipRotY,
      sipRotZ,
      sipLiquidFill,
      sipFoamAlpha,
      sipArtAlpha,
    } = state;

    // Strictly incremental phase accumulators (ZERO Math.sin(elapsed * dynamicFreq)!)
    const grindRate = phase === 'coop_grind_froth' ? 7.6 : 0.5;
    const espVibRate = phase === 'coop_grind_froth' ? 28.0 : 1.8;
    const pitcherRate = phase === 'coop_grind_froth' ? 8.8 : phase === 'coop_latte_art' ? 3.8 : 1.2;
    this.grindSpinPhase = (this.grindSpinPhase + dt * grindRate) % TAU;
    this.espressoVibPhase = (this.espressoVibPhase + dt * espVibRate) % TAU;
    this.pitcherSwirlPhase = (this.pitcherSwirlPhase + dt * pitcherRate) % TAU;
    this.pourRipplePhase = (this.pourRipplePhase + dt * 11.0) % TAU;
    this.hoverPulsePhase = (this.hoverPulsePhase + dt * 4.2) % TAU;
    this.handoffGlowPhase = (this.handoffGlowPhase + dt * 6.0) % TAU;
    this.bellPress *= Math.exp(-9.5 * dt);

    // 1) Grinder & Espresso Machine live mechanical feedback
    const isGrinding = phase === 'coop_grind_froth';
    this.grinderBeansGroup.rotation.y = this.grindSpinPhase;
    this.grinderGroup.position.x = GRINDER_X + (isGrinding ? Math.sin(this.espressoVibPhase) * 0.005 : 0);
    this.grinderGroup.position.z = -0.10 + (isGrinding ? Math.cos(this.espressoVibPhase) * 0.004 : 0);
    (this.grinderLedMat.uniforms.uColor.value as THREE.Color).set(isGrinding ? '#fbbf24' : '#34d399');
    (this.grinderLedMat.uniforms.uEmissive.value as THREE.Color).set(isGrinding ? '#f59e0b' : '#34d399');

    this.espressoGroup.position.x = ESPRESSO_MUG_X + (isGrinding ? Math.sin(this.espressoVibPhase * 1.1) * 0.005 : 0);
    this.portaHandle.rotation.z = -0.44 + (isGrinding ? Math.sin(this.espressoVibPhase * 0.8) * 0.05 : 0);
    (this.espressoLedMat.uniforms.uColor.value as THREE.Color).set(isGrinding ? '#f59e0b' : '#34d399');
    (this.espressoLedMat.uniforms.uEmissive.value as THREE.Color).set(isGrinding ? '#f59e0b' : '#34d399');

    // 2) Bell Plunger & Hover Ring
    this.bellPlunger.position.y = 0.104 - this.bellPress * 0.024;
    this.bellGroup.scale.setScalar(1 + this.bellPress * 0.08);
    this.bellHoverRingMat.opacity =
      this.hoveredHit === 'bell' ? 0.65 + 0.25 * Math.sin(this.hoverPulsePhase) : 0;

    // 3) Active Gliding Mug + Liquid/Foam/LatteArt + Milk Pitcher + 3D Pour Stream Tube!
    this.activeMugAnchor.visible = true;
    this.pourTube.mesh.visible = false;

    let liquidFill = 0.24;
    let foamAlpha = 0.0;
    let artAlpha = 0.0;
    let artScale = 0.4;
    let mugX = CENTER_MUG_X;
    let mugZ = CENTER_MUG_Z;
    let mugY = BAR_TOP_Y + 0.012;
    let saucerTiltZ = 0;

    // Default milk pitcher rest pose + frother hidden
    let pitchX = PITCHER_REST_POS.x;
    let pitchY = PITCHER_REST_POS.y;
    let pitchZ = PITCHER_REST_POS.z;
    let pitchScale = 1.0;
    let pitchRotZ = 0;
    let pitchRotX = 0;
    let pitchFoamScaleY = 0.22;
    let showFrother = false;
    let frotherLift = 0;

    if (phase === 'idle_ready') {
      // Clean warm ceramic mug waiting invitingly on the center co-op coaster
      mugX = CENTER_MUG_X;
      mugZ = CENTER_MUG_Z;
      liquidFill = 0.22;
      foamAlpha = 0;
      artAlpha = 0;
    } else if (phase === 'coop_grind_froth') {
      const p = clamp(phaseTime / PHASE_DURATIONS.coop_grind_froth, 0, 1);
      // Park mug neatly under Cat A's espresso machine portafilter
      const parkT = smoothstep(0, 0.16, p);
      mugX = mix(CENTER_MUG_X, ESPRESSO_MUG_X, parkT);
      mugZ = mix(CENTER_MUG_Z, ESPRESSO_MUG_Z, parkT);
      liquidFill = mix(0.08, 0.56, smoothstep(0.16, 0.96, p));
      foamAlpha = smoothstep(0.5, 0.96, p) * 0.28;
      artAlpha = 0;

      // Dark golden-crema espresso extraction stream from portafilter into mug!
      if (p > 0.14 && p < 0.96) {
        (this.pourMat.uniforms.uColor.value as THREE.Color).set('#5a2d12');
        (this.pourMat.uniforms.uEmissive.value as THREE.Color).set('#b45309');
        this.pourMat.uniforms.uEmissiveStrength.value = 0.24;
        this.tmpP0.set(ESPRESSO_MUG_X, BAR_TOP_Y + 0.315, 0.08);
        this.tmpP1.set(ESPRESSO_MUG_X, BAR_TOP_Y + 0.24, 0.11);
        this.tmpP2.set(ESPRESSO_MUG_X, BAR_TOP_Y + 0.14 + liquidFill * 0.08, ESPRESSO_MUG_Z);
        this.pourTube.update(
          (t, out) => {
            const mt = 1 - t;
            out.set(
              mt * mt * this.tmpP0.x + 2 * mt * t * this.tmpP1.x + t * t * this.tmpP2.x,
              mt * mt * this.tmpP0.y + 2 * mt * t * this.tmpP1.y + t * t * this.tmpP2.y,
              mt * mt * this.tmpP0.z + 2 * mt * t * this.tmpP1.z + t * t * this.tmpP2.z,
            );
          },
          (t) => 0.008 + Math.sin(t * Math.PI * 3 + this.pourRipplePhase) * 0.002,
        );
        this.pourTube.mesh.visible = true;
      }

      // SIMULTANEOUSLY: Cat B lifts the 3D stainless milk pitcher in front of its chest
      // (left paw cradling the pitcher, right paw gripping the spinning 3D electric milk frother whisk!)
      frotherLift = smoothstep(0.0, 0.14, p) * (1 - smoothstep(0.90, 1.0, p));
      pitchX = mix(PITCHER_REST_POS.x, 0.50 + Math.cos(this.pitcherSwirlPhase * 0.65) * 0.016, frotherLift);
      pitchY = mix(PITCHER_REST_POS.y, BAR_TOP_Y + 0.24 + Math.sin(this.pitcherSwirlPhase) * 0.012, frotherLift);
      pitchZ = mix(PITCHER_REST_POS.z, 0.24, frotherLift);
      pitchScale = mix(1.0, 1.16, frotherLift);
      pitchRotZ = Math.sin(this.pitcherSwirlPhase * 0.65) * 0.05 * frotherLift;
      pitchRotX = 0.15 * frotherLift;
      pitchFoamScaleY = mix(0.24, 0.72, smoothstep(0.10, 0.90, p)) + Math.sin(this.pitcherSwirlPhase * 2) * 0.06 * frotherLift;
      showFrother = frotherLift > 0.12;
    } else if (phase === 'coop_handoff') {
      const p = clamp(phaseTime / PHASE_DURATIONS.coop_handoff, 0, 1);
      const slide = smoothstep(0.06, 0.94, p);
      mugX = mix(ESPRESSO_MUG_X, CENTER_MUG_X, slide);
      mugZ = mix(ESPRESSO_MUG_Z, CENTER_MUG_Z, slide);
      // Tiny playful hop-glide arc across the oak counter!
      mugY = BAR_TOP_Y + 0.012 + Math.sin(slide * Math.PI) * 0.026;
      saucerTiltZ = -Math.sin(slide * Math.PI) * 0.06;
      liquidFill = 0.58;
      foamAlpha = 0.30;
      artAlpha = 0;

      // Pitcher lifts eagerly ready to pour as the mug slides into center!
      const prep = smoothstep(0.35, 1.0, p);
      pitchX = mix(PITCHER_REST_POS.x, CENTER_MUG_X + 0.32, prep);
      pitchY = mix(PITCHER_REST_POS.y, BAR_TOP_Y + 0.24, prep);
      pitchZ = mix(PITCHER_REST_POS.z, CENTER_MUG_Z + 0.01, prep);
      pitchRotZ = mix(0, 0.28, prep);
    } else if (phase === 'coop_latte_art') {
      const p = clamp(phaseTime / PHASE_DURATIONS.coop_latte_art, 0, 1);
      mugX = CENTER_MUG_X;
      mugZ = CENTER_MUG_Z;
      liquidFill = mix(0.58, 0.96, smoothstep(0.05, 0.88, p));
      foamAlpha = mix(0.30, 1.0, smoothstep(0.08, 0.72, p));
      const artBloom = smoothstep(0.18, 0.94, p);
      artAlpha = artBloom;
      artScale = mix(0.42, 1.0, artBloom);

      // Cat B glides & tilts the 3D stainless milk pitcher over the center mug with wrist wiggle!
      const pourEnv = smoothstep(0.0, 0.16, p) * (1 - smoothstep(0.86, 1.0, p));
      const wiggleX = Math.sin(this.pitcherSwirlPhase * 1.4) * 0.042 * pourEnv;
      const wiggleZ = Math.cos(this.pitcherSwirlPhase * 1.1) * 0.022 * pourEnv;
      pitchX = mix(PITCHER_REST_POS.x, CENTER_MUG_X + 0.30 + wiggleX, smoothstep(0, 0.18, p));
      pitchY = mix(PITCHER_REST_POS.y, BAR_TOP_Y + 0.34 + Math.sin(p * Math.PI) * 0.03, smoothstep(0, 0.18, p));
      pitchZ = mix(PITCHER_REST_POS.z, CENTER_MUG_Z + wiggleZ, smoothstep(0, 0.18, p));
      pitchRotZ = mix(0.18, 0.72, pourEnv);

      // Silky creamy-white 3D curved milk stream arcing from pitcher spout right into center mug!
      if (pourEnv > 0.08) {
        (this.pourMat.uniforms.uColor.value as THREE.Color).set(drink.foamHex || '#fff8ec');
        (this.pourMat.uniforms.uEmissive.value as THREE.Color).set('#fff6e0');
        this.pourMat.uniforms.uEmissiveStrength.value = 0.28;

        // Compute spout mouth world position approximately from tilted pitcher
        const spoutX = pitchX - Math.cos(pitchRotZ) * 0.088 - Math.sin(pitchRotZ) * 0.145;
        const spoutY = pitchY - Math.sin(pitchRotZ) * 0.088 + Math.cos(pitchRotZ) * 0.145;
        const targetX = CENTER_MUG_X + wiggleX * 0.75;
        const targetY = BAR_TOP_Y + 0.215;
        const targetZ = CENTER_MUG_Z + wiggleZ * 0.7;

        this.tmpP0.set(spoutX, spoutY, pitchZ);
        this.tmpP1.set(mix(spoutX, targetX, 0.45) - 0.03, mix(spoutY, targetY, 0.28), mix(pitchZ, targetZ, 0.5));
        this.tmpP2.set(targetX, targetY, targetZ);

        this.pourTube.update(
          (t, out) => {
            const mt = 1 - t;
            out.set(
              mt * mt * this.tmpP0.x + 2 * mt * t * this.tmpP1.x + t * t * this.tmpP2.x,
              mt * mt * this.tmpP0.y + 2 * mt * t * this.tmpP1.y + t * t * this.tmpP2.y,
              mt * mt * this.tmpP0.z + 2 * mt * t * this.tmpP1.z + t * t * this.tmpP2.z,
            );
          },
          (t) => (0.011 + 0.005 * (1 - t) + Math.sin(t * Math.PI * 4 + this.pourRipplePhase) * 0.0018) * pourEnv,
        );
        this.pourTube.mesh.visible = true;
      }
    } else if (phase === 'serve_and_taste') {
      // During first SERVE_SLIDE_DUR (1.4s), glide completed mug cleanly onto target slot of Right 3-Cup Wooden Serving Tray!
      const slideT = clamp(phaseTime / SERVE_SLIDE_DUR, 0, 1);
      if (slideT < 1 && serveTargetSlot >= 0 && serveTargetSlot < TRAY_SLOT_POS.length) {
        const dst = TRAY_SLOT_POS[serveTargetSlot];
        const s = smoothstep(0, 1, slideT);
        mugX = mix(CENTER_MUG_X, dst.x, s);
        mugZ = mix(CENTER_MUG_Z, dst.z, s);
        mugY = BAR_TOP_Y + 0.012 + Math.sin(s * Math.PI) * 0.05;
        liquidFill = 0.96;
        foamAlpha = 1.0;
        artAlpha = 1.0;
        artScale = 1.0;
      } else {
        // Once landed on the tray, active mug resets quietly to center ready for next round
        mugX = CENTER_MUG_X;
        mugZ = CENTER_MUG_Z;
        liquidFill = 0.16;
        foamAlpha = 0;
        artAlpha = 0;
      }
    }

    this.activeMugAnchor.position.set(mugX, mugY, mugZ);
    this.activeMugAnchor.rotation.z = saucerTiltZ;

    // Apply liquid level, foam pillow & blooming 3D latte art on active mug
    this.activeParts.liquidMesh.scale.set(1, liquidFill, 1);
    this.activeParts.liquidMesh.position.y = 0.036 + 0.175 * liquidFill * 0.5;
    this.activeParts.foamMesh.visible = foamAlpha > 0.02;
    this.activeParts.foamMesh.scale.set(1, 0.22 * clamp(foamAlpha, 0.1, 1), 1);
    this.activeParts.foamMesh.position.y = 0.036 + 0.175 * liquidFill + 0.002;
    this.activeParts.artMesh.visible = artAlpha > 0.02 && Boolean(this.activeParts.artMat.map);
    this.activeParts.artMat.opacity = artAlpha;
    this.activeParts.artMesh.scale.setScalar(artScale);
    this.activeParts.artMesh.position.y = 0.036 + 0.175 * liquidFill + 0.030;

    // Subtle golden highlight ring when hovering active center mug, gliding during handoff, or inviting manual latte art!
    const showActiveRing = this.hoveredHit === 'active-mug';
    const inviteAura =
      phase === 'coop_handoff' || phase === 'coop_latte_art'
        ? 0.42 + 0.26 * Math.sin(this.handoffGlowPhase)
        : 0;
    this.activeHoverRingMat.opacity = showActiveRing
      ? 0.65 + 0.25 * Math.sin(this.hoverPulsePhase)
      : inviteAura;
    const targetActiveScale = showActiveRing ? 1.06 : 1.0;
    this.activeMugSub.scale.lerp(this.tmpP0.set(targetActiveScale, targetActiveScale, targetActiveScale), 1 - Math.exp(-12 * dt));

    // Apply milk pitcher + rising microfoam + spinning handheld 3D electric milk frother!
    this.pitcherGroup.position.set(pitchX, pitchY, pitchZ);
    this.pitcherGroup.rotation.set(pitchRotX, 0, pitchRotZ);
    this.pitcherGroup.scale.setScalar(pitchScale);
    this.pitcherFoamMesh.scale.set(0.98, Math.max(0.18, pitchFoamScaleY), 0.98);

    this.frotherGroup.visible = showFrother;
    if (showFrother) {
      const swirlX = Math.cos(this.pitcherSwirlPhase * 1.55) * 0.022;
      const swirlZ = Math.sin(this.pitcherSwirlPhase * 1.55) * 0.015;
      this.frotherGroup.position.set(
        pitchX + swirlX,
        pitchY + 0.175 * pitchScale,
        pitchZ + swirlZ + 0.01,
      );
      this.frotherGroup.rotation.set(0.08, 0, -0.34 + Math.sin(this.pitcherSwirlPhase * 1.55) * 0.07);
      this.frotherGroup.scale.setScalar(mix(0.6, 1.08, frotherLift));
      this.frotherSpinGroup.rotation.y = (this.grindSpinPhase * 4.2) % TAU;
    }

    // Export exact live world grip anchors for pixel-locked cat paws!
    this.espressoGroup.updateMatrixWorld(true);
    this.pitcherGroup.updateMatrixWorld(true);
    this.frotherGroup.updateMatrixWorld(true);
    this.espressoGripWorld.set(0.15, 0.36, 0.36).applyMatrix4(this.espressoGroup.matrixWorld);
    this.activeMugPosWorld.set(mugX, mugY, mugZ);
    this.pitcherGripLeftWorld.set(-0.115, 0.085, 0.02).applyMatrix4(this.pitcherGroup.matrixWorld);
    this.pitcherHandleWorld.set(0.112, 0.095, 0.02).applyMatrix4(this.pitcherGroup.matrixWorld);
    this.frotherGripWorld.set(0.030, 0.255, 0.02).applyMatrix4(this.frotherGroup.matrixWorld);

    // 4) Update 3 Right-Side Wooden Tray Slots (pop-in bounce + hover golden ring + hiding slot mug while being shared!)
    for (let i = 0; i < this.traySlots.length; i++) {
      const slot = this.traySlots[i];
      if (!slot.drink) continue;
      slot.popAge = Math.min(1, slot.popAge + dt * 2.8);
      const isHovered = this.hoveredHit === `tray-${i}`;
      const beingSipped = sippingSlotIdx === i && sipActive;

      slot.mugSub.visible = !beingSipped;
      const pop = slot.popAge < 1 ? 0.65 + 0.35 * Math.sin(slot.popAge * Math.PI * 0.65) / Math.sin(Math.PI * 0.65) : 1;
      const goalHover = isHovered && !beingSipped ? 1.12 : 1.0;
      slot.hoverScale += (goalHover - slot.hoverScale) * (1 - Math.exp(-14 * dt));
      slot.mugSub.scale.setScalar(0.88 * pop * slot.hoverScale);
      slot.mugSub.position.y = 0.01 + (isHovered && !beingSipped ? 0.022 : 0);
      slot.hoverRingMat.opacity =
        isHovered && !beingSipped ? 0.72 + 0.25 * Math.sin(this.hoverPulsePhase) : 0;
    }

    // 5) Dedicated 3D Shared Sipping Mug (pixel-aligned to Cat B's mouth/paws -> glides half-full -> Cat A's mouth/paws!)
    if (sippingSlotIdx >= 0 && sippingSlotIdx < this.traySlots.length && sipActive) {
      this.sipMugGroup.visible = true;
      this.sipMugGroup.position.copy(sipWorldPos);
      this.sipMugGroup.scale.setScalar(sipScale);
      this.sipMugGroup.rotation.set(sipRotX, sipRotY, sipRotZ);

      // Visibly drain the 3D coffee, microfoam & latte art inside the tapered ceramic cup (100% -> 50% -> 8%)!
      const clampedFill = clamp(sipLiquidFill, 0.06, 0.98);
      const radialTaper = mix(0.83, 1.0, clampedFill);
      const topY = 0.036 + 0.175 * clampedFill;

      this.sipParts.liquidMesh.scale.set(radialTaper, clampedFill, radialTaper);
      this.sipParts.liquidMesh.position.y = 0.036 + 0.175 * clampedFill * 0.5;

      this.sipParts.foamMesh.visible = sipFoamAlpha > 0.04;
      this.sipParts.foamMesh.scale.set(
        radialTaper,
        0.22 * clamp(sipFoamAlpha, 0.08, 1),
        radialTaper,
      );
      this.sipParts.foamMesh.position.y = topY - 0.002;

      const hasArtMap = Boolean(this.sipParts.artMat.map);
      this.sipParts.artMesh.visible = hasArtMap && sipArtAlpha > 0.04;
      this.sipParts.artMat.opacity = clamp(sipArtAlpha, 0, 1);
      this.sipParts.artMesh.scale.setScalar(radialTaper);
      this.sipParts.artMesh.position.y = topY + 0.026 * clamp(sipFoamAlpha, 0.25, 1);
    } else {
      this.sipMugGroup.visible = false;
    }

    // 6) Volumetric 3D Steam Puff Pool
    for (const puff of this.steamPuffs) {
      puff.phase = (puff.phase + dt * puff.speed) % 1;
      const t = puff.phase;
      let sx = 0;
      let sy = 0;
      let sz = 0;
      let intensity = 0;

      if (puff.source === 'active') {
        sx = mugX;
        sy = mugY + 0.22;
        sz = mugZ;
        intensity = phase === 'idle_ready' ? 0.20 : 0.44;
      } else if (puff.source === 'espresso') {
        sx = ESPRESSO_MUG_X + 0.16;
        sy = BAR_TOP_Y + 0.22;
        sz = 0.02;
        intensity = phase === 'coop_grind_froth' ? 0.48 : 0.14;
      } else if (puff.source === 'pitcher') {
        sx = pitchX;
        sy = pitchY + 0.16;
        sz = pitchZ;
        intensity = phase === 'coop_grind_froth' ? 0.56 : phase === 'coop_latte_art' ? 0.26 : 0.08;
      } else {
        const idx = Number(puff.source.slice(5));
        const slot = this.traySlots[idx];
        if (slot && slot.drink && slot.mugSub.visible) {
          sx = slot.pos.x;
          sy = slot.pos.y + 0.21;
          sz = slot.pos.z;
          intensity = 0.30;
        }
      }

      if (intensity <= 0.01) {
        puff.mesh.visible = false;
        continue;
      }

      puff.mesh.visible = true;
      const fade = Math.sin(t * Math.PI);
      puff.mat.opacity = fade * intensity;
      const sc = puff.baseScale * (0.55 + t * 1.15);
      puff.mesh.scale.setScalar(sc);
      puff.mesh.position.set(
        sx + puff.xOff + puff.driftX * t + Math.sin(t * TAU) * 0.018,
        sy + t * 0.34,
        sz + puff.zOff + puff.driftZ * t,
      );
    }

    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearActiveCustomArt();
    this.clearSipMugVisuals();
    for (const s of this.traySlots) {
      if (s.customArtTex) {
        s.customArtTex.dispose();
        s.customArtTex = null;
      }
      releaseCanvas(s.customArtCanvas);
      s.customArtCanvas = null;
      s.drink = null;
      s.artMat.map = null;
    }
    for (const tex of this.drinkTexMap.values()) {
      disposeTextureAndBackingCanvas(tex);
    }
    this.drinkTexMap.clear();
    try {
      this.pourTube.mesh.geometry.dispose();
    } catch {
      // ignore
    }
    for (const d of this.disposables) {
      try {
        if (d instanceof THREE.CanvasTexture) {
          disposeTextureAndBackingCanvas(d);
        } else {
          d.dispose();
        }
      } catch {
        // ignore
      }
    }
    this.disposables.length = 0;
    this.hitTargets.length = 0;
    this.hitKindByMesh.clear();
    this.activeHitMeshes.length = 0;
    this.steamPuffs.length = 0;
    this.traySlots.length = 0;
    destroyWebGLRenderer(this.renderer, this.canvas, this.scene);
  }
}

const DEMO_CSS = `
.kcd-root {
  position: relative;
  display: flex;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #140c08;
  color: #fef3c7;
  user-select: none;
  font-family: 'Microsoft YaHei UI', 'PingFang SC', system-ui, -apple-system, sans-serif;
}

/* ═════════ LEFT SIMULATED DESKTOP ARENA + COMPACT TRANSPARENT DESKTOP PET WIDGET ═════════ */
.kcd-arena {
  position: relative;
  flex: 1 1 0;
  min-width: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 58px 16px 56px;
  overflow: hidden;
  background:
    radial-gradient(ellipse 68% 54% at 22% 20%, rgba(99, 102, 241, 0.22), transparent 65%),
    radial-gradient(ellipse 60% 48% at 78% 72%, rgba(245, 158, 11, 0.14), transparent 68%),
    linear-gradient(155deg, #0f172a 0%, #151c2e 48%, #1e1b2e 100%);
  transition: background 0.35s ease, opacity 260ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity;
}

.kcd-arena.is-booting {
  opacity: 0;
}

.kcd-arena.is-stage-ready {
  opacity: 1;
}

.kcd-arena.is-cafe-bg {
  background:
    radial-gradient(ellipse 46% 38% at 24% 14%, rgba(251, 191, 36, 0.20), transparent 66%),
    radial-gradient(ellipse 46% 38% at 76% 14%, rgba(251, 191, 36, 0.20), transparent 66%),
    radial-gradient(ellipse 84% 40% at 50% 78%, rgba(180, 102, 42, 0.16), transparent 72%),
    linear-gradient(180deg, #1a100b 0%, #2a1810 44%, #321d13 72%, #180e09 100%);
}

/* Subtle Desktop Grid + Mock Window & Taskbar Backdrop (visible in real desktop-pet preview mode) */
.kcd-desktop-backdrop {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  pointer-events: none;
  z-index: 1;
  background-image:
    radial-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px);
  background-size: 26px 26px;
  opacity: 0.9;
  transition: opacity 0.25s ease;
}

.kcd-arena.is-cafe-bg .kcd-desktop-backdrop {
  opacity: 0;
}

.kcd-desktop-mock-win {
  position: absolute;
  top: 72px;
  left: 34px;
  width: 240px;
  height: 140px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.035);
  border: 1px solid rgba(255, 255, 255, 0.07);
  padding: 10px 12px;
}

.kcd-desktop-mock-dots {
  display: flex;
  gap: 5px;
  margin-bottom: 12px;
}

.kcd-desktop-mock-dots span {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.16);
}

.kcd-desktop-mock-line {
  height: 7px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.06);
  margin-bottom: 8px;
}

.kcd-desktop-taskbar {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 32px;
  background: rgba(10, 14, 24, 0.72);
  border-top: 1px solid rgba(255, 255, 255, 0.08);
  -webkit-backdrop-filter: blur(10px);
  backdrop-filter: blur(10px);
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
}

.kcd-desktop-taskbar span {
  width: 16px;
  height: 16px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.14);
}

/* Café wall decor only visible when toggled to cozy Café background mode */
.kcd-wall-slats,
.kcd-back-shelves,
.kcd-floor-glow,
.kcd-pendants {
  opacity: 0;
  transition: opacity 0.28s ease;
}

.kcd-arena.is-cafe-bg .kcd-wall-slats,
.kcd-arena.is-cafe-bg .kcd-back-shelves,
.kcd-arena.is-cafe-bg .kcd-floor-glow,
.kcd-arena.is-cafe-bg .kcd-pendants {
  opacity: 1;
}

/* Centered Compact Transparent Desktop Widget Stack (~520x320 — snug shoulder-to-shoulder two cats!) */
.kcd-widget-stack {
  position: relative;
  width: min(520px, calc(100% - 16px));
  display: flex;
  flex-direction: column;
  align-items: center;
  z-index: 12;
}

/* The ACTUAL Compact Transparent Frameless Desktop Pet Window (~520x320) */
.kcd-stage {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9.8;
  max-height: calc(100vh - 230px);
  background: transparent;
  border-radius: 18px;
  border: 1.5px dashed rgba(254, 243, 199, 0.22);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.03);
  overflow: visible;
}

.kcd-arena.is-cafe-bg .kcd-stage {
  border-color: rgba(251, 191, 36, 0.12);
}

.kcd-widget-footprint-tag {
  position: absolute;
  right: 10px;
  bottom: 8px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.65);
  border: 1px solid rgba(254, 243, 199, 0.16);
  color: rgba(254, 243, 199, 0.62);
  font-size: 9.5px;
  font-weight: 700;
  pointer-events: none;
  z-index: 18;
}

.kcd-arena.is-cafe-bg .kcd-widget-footprint-tag {
  opacity: 0;
}

/* Center-Top Desktop vs Café Background Mode Switcher (sits cleanly between left & right role pills!) */
.kcd-bg-toggle {
  position: absolute;
  top: 50px;
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 11px;
  border-radius: 999px;
  border: 1px solid rgba(254, 243, 199, 0.28);
  background: rgba(15, 23, 42, 0.80);
  color: #fde68a;
  font-size: 10.8px;
  font-weight: 800;
  cursor: pointer;
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  z-index: 26;
  white-space: nowrap;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.kcd-bg-toggle:hover {
  background: rgba(251, 191, 36, 0.22);
  border-color: #fbbf24;
}

/* Layer 1: Back Café Backdrop (z-index: 1..4) */
.kcd-wall-slats {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 22%;
  left: 0;
  inset: 0 0 22% 0;
  background-image:
    repeating-linear-gradient(
      90deg,
      rgba(255, 224, 178, 0.028) 0px,
      rgba(255, 224, 178, 0.028) 2px,
      transparent 2px,
      transparent 44px
    );
  pointer-events: none;
  z-index: 1;
}

/* Subtle Coffee Back-Wall Shelf Silhouettes (left & right ambient depth) */
.kcd-back-shelves {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  pointer-events: none;
  z-index: 2;
}

.kcd-shelf {
  position: absolute;
  top: 32%;
  width: 17%;
  height: 7px;
  border-radius: 3px;
  background: linear-gradient(180deg, rgba(114, 68, 36, 0.42), rgba(45, 24, 12, 0.56));
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.35);
}

.kcd-shelf-left { left: 3%; }
.kcd-shelf-right { right: 3%; }

.kcd-shelf-prop {
  position: absolute;
  bottom: 7px;
  border-radius: 4px 4px 2px 2px;
  background: rgba(180, 124, 72, 0.16);
  border: 1px solid rgba(254, 243, 199, 0.08);
}

.kcd-shelf-left .kcd-shelf-prop:nth-child(1) { left: 10%; width: 22px; height: 34px; }
.kcd-shelf-left .kcd-shelf-prop:nth-child(2) { left: 36%; width: 18px; height: 26px; border-radius: 9px 9px 2px 2px; }
.kcd-shelf-left .kcd-shelf-prop:nth-child(3) { left: 60%; width: 26px; height: 22px; }

.kcd-shelf-right .kcd-shelf-prop:nth-child(1) { right: 10%; width: 24px; height: 32px; }
.kcd-shelf-right .kcd-shelf-prop:nth-child(2) { right: 38%; width: 20px; height: 24px; border-radius: 10px 10px 2px 2px; }
.kcd-shelf-right .kcd-shelf-prop:nth-child(3) { right: 64%; width: 24px; height: 20px; }

.kcd-floor-glow {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 30%;
  background:
    radial-gradient(ellipse 80% 48% at 50% 24%, rgba(168, 98, 46, 0.18), transparent 72%),
    linear-gradient(180deg, rgba(36, 20, 12, 0) 0%, rgba(18, 10, 6, 0.72) 55%, #110906 100%);
  pointer-events: none;
  z-index: 2;
}

/* 2 Warm Edison Amber Pendant Lamps flanking left & right (NEVER overlapping center signboard pill!) */
.kcd-pendants {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 120px;
  pointer-events: none;
  z-index: 3;
}

.kcd-lamp {
  position: absolute;
  top: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  transform: translateX(-50%);
}

.kcd-lamp-left { left: 11%; }
.kcd-lamp-right { left: 89%; }

.kcd-lamp-cord {
  width: 2px;
  height: 20px;
  background: linear-gradient(180deg, #0d0806, #523522);
}

.kcd-lamp-dome {
  position: relative;
  width: 44px;
  height: 19px;
  border-radius: 22px 22px 7px 7px;
  background: linear-gradient(180deg, #5c3a21 0%, #925b2d 46%, #d99b4a 100%);
  border: 1px solid rgba(254, 243, 199, 0.30);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
}

.kcd-lamp-bulb {
  position: absolute;
  left: 50%;
  bottom: -5px;
  width: 13px;
  height: 10px;
  transform: translateX(-50%);
  border-radius: 50%;
  background: radial-gradient(circle, #fffbeb 20%, #fcd34d 62%, rgba(245, 158, 11, 0) 100%);
  box-shadow: 0 0 26px 10px rgba(251, 191, 36, 0.48);
}

.kcd-lamp-cone {
  width: 170px;
  height: 92px;
  margin-top: -2px;
  background: radial-gradient(ellipse 52% 90% at 50% 0%, rgba(253, 224, 71, 0.14), transparent 76%);
  clip-path: polygon(38% 0%, 62% 0%, 100% 100%, 0% 100%);
}

/* Crisp Top Signboard Pill */
.kcd-top-strip {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 13px;
  border-radius: 999px;
  background: rgba(24, 15, 10, 0.88);
  border: 1.5px solid rgba(217, 155, 74, 0.52);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.48);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  pointer-events: none;
  z-index: 22;
  max-width: calc(100% - 140px);
  white-space: nowrap;
}

.kcd-top-brand {
  font-size: 12px;
  font-weight: 900;
  color: #fef3c7;
  letter-spacing: 0.25px;
}

.kcd-top-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(251, 191, 36, 0.16);
  border: 1px solid rgba(251, 191, 36, 0.40);
  font-size: 11px;
  font-weight: 800;
  color: #fde68a;
}

.kcd-top-phase {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(244, 114, 182, 0.15);
  border: 1px solid rgba(244, 114, 182, 0.36);
  font-size: 11px;
  font-weight: 800;
  color: #fbcfe8;
}

.kcd-top-tray {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(134, 239, 172, 0.14);
  border: 1px solid rgba(134, 239, 172, 0.36);
  font-size: 11px;
  font-weight: 800;
  color: #bbf7d0;
}

/* Layer 2: TWO Genuine 3D KuroCatEngine3D Cats Standing Cozy Shoulder-to-Shoulder Behind the Compact 3D Bar! */
.kcd-cat-slot {
  position: absolute;
  top: 5%;
  width: 42%;
  height: 80%;
  pointer-events: none;
}

.kcd-cat-slot.is-cat-a {
  left: 15%;
  z-index: 10;
}

.kcd-cat-slot.is-cat-b {
  left: 43%;
  z-index: 11;
}

.kcd-cat-canvas {
  display: block;
  width: 100%;
  height: 100%;
  background: transparent;
  pointer-events: none;
}

/* Layer 3: Foreground WIDE 3D OAK CAFÉ COUNTER CANVAS (spans full stage, pointer-interactive raycasting!) */
.kcd-bar3d-canvas {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  background: transparent;
  z-index: 16;
  pointer-events: auto;
  cursor: default;
}

.kcd-bar3d-canvas.is-clickable {
  cursor: pointer;
}

/* Floating 3D Prop Hover Tooltip Pill */
.kcd-hover-tip {
  position: absolute;
  transform: translate(-50%, -115%);
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(24, 14, 8, 0.92);
  border: 1.5px solid rgba(251, 191, 36, 0.62);
  color: #fef08a;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  opacity: 0;
  transition: opacity 0.14s ease;
  z-index: 24;
}

.kcd-hover-tip.is-visible {
  opacity: 1;
}

/* Live Floating Half-and-Half Coffee Level Badge (follows the shared 3D mug smoothly!) */
.kcd-sip-pill {
  position: absolute;
  transform: translate(-50%, 0);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(24, 14, 8, 0.90);
  border: 1.5px solid rgba(251, 191, 36, 0.65);
  color: #fef3c7;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  pointer-events: none;
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
  opacity: 0;
  transition: opacity 0.16s ease;
  z-index: 23;
}

.kcd-sip-pill.is-visible {
  opacity: 1;
}

.kcd-sip-bar {
  width: 44px;
  height: 6px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
  border: 1px solid rgba(254, 243, 199, 0.24);
}

.kcd-sip-bar-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b, #fde68a);
}

/* Interactive Manual Latte-Art Intervention CTA during Step 3 — dynamically hugs RIGHT beneath the 3D oak bar! */
.kcd-intervene-btn {
  position: absolute;
  top: 90%;
  left: 50%;
  transform: translate(-50%, 6px) scale(0.96);
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 13px;
  border-radius: 999px;
  border: 1.5px solid rgba(254, 240, 138, 0.88);
  background: linear-gradient(135deg, rgba(217, 119, 6, 0.96), rgba(234, 88, 12, 0.96));
  color: #fffdf7;
  font-size: 11.5px;
  font-weight: 900;
  white-space: nowrap;
  cursor: pointer;
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.52), 0 0 0 3px rgba(251, 191, 36, 0.24);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease, transform 0.2s cubic-bezier(0.22, 1.2, 0.36, 1), filter 0.14s ease;
  z-index: 25;
}

.kcd-intervene-btn.is-visible {
  opacity: 1;
  pointer-events: auto;
  transform: translate(-50%, 0) scale(1);
}

.kcd-intervene-btn:hover {
  filter: brightness(1.1);
  transform: translate(-50%, -1px) scale(1.03);
}

.kcd-intervene-btn:active {
  transform: translate(-50%, 0) scale(0.98);
}

.kcd-intervene-sub {
  font-size: 10.5px;
  font-weight: 800;
  color: #fef3c7;
  opacity: 0.95;
}

.kcd-intervene-bar {
  width: 46px;
  height: 5px;
  border-radius: 999px;
  background: rgba(24, 12, 6, 0.38);
  overflow: hidden;
}

.kcd-intervene-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: #fef08a;
}

/* Role Pills (left & right below top signboard, above both berets — ZERO collision!) */
.kcd-role-pill {
  position: absolute;
  top: 50px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.2px;
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
  pointer-events: none;
  z-index: 20;
}

.kcd-role-pill.is-cat-a {
  left: 16px;
  background: rgba(20, 48, 34, 0.88);
  border: 1px solid rgba(134, 239, 172, 0.46);
  color: #dcfce7;
}

.kcd-role-pill.is-cat-b {
  right: 16px;
  background: rgba(68, 30, 14, 0.90);
  border: 1px solid rgba(251, 191, 36, 0.54);
  color: #fef3c7;
}

/* Speech Bubbles — anchored tightly RIGHT above each cat's 3D beret inside the compact widget! */
.kcd-bubble {
  position: absolute;
  top: -28px;
  max-width: 192px;
  padding: 5px 9px;
  border-radius: 12px;
  background: rgba(255, 250, 240, 0.97);
  color: #2c1810;
  font-size: 10.8px;
  font-weight: 800;
  line-height: 1.35;
  text-align: center;
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.40);
  border: 2px solid #f59e0b;
  opacity: 0;
  transform: translate(-50%, 5px) scale(0.95);
  transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  pointer-events: none;
  z-index: 21;
}

.kcd-bubble.is-visible {
  opacity: 1;
  transform: translate(-50%, 0) scale(1);
}

.kcd-bubble.is-cat-a {
  left: 29%;
}

.kcd-bubble.is-cat-b {
  left: 71%;
}

.kcd-bubble::after {
  content: '';
  position: absolute;
  bottom: -7px;
  left: 50%;
  margin-left: -5px;
  width: 10px;
  height: 10px;
  background: rgba(255, 250, 240, 0.97);
  border-right: 2px solid #f59e0b;
  border-bottom: 2px solid #f59e0b;
  transform: rotate(45deg);
}

.kcd-bubble.tone-sweet {
  border-color: #fb7185;
  background: #fff5f7;
  color: #701a32;
}
.kcd-bubble.tone-sweet::after {
  background: #fff5f7;
  border-right-color: #fb7185;
  border-bottom-color: #fb7185;
}

.kcd-bubble.tone-proud {
  border-color: #84cc16;
  background: #f7fee7;
  color: #1f3d0b;
}
.kcd-bubble.tone-proud::after {
  background: #f7fee7;
  border-right-color: #84cc16;
  border-bottom-color: #84cc16;
}

/* Bottom Tip Bar (sits neatly right above the simulated desktop taskbar) */
.kcd-bottom-hint {
  position: absolute;
  bottom: 38px;
  left: 50%;
  transform: translateX(-50%);
  padding: 4px 13px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.84);
  border: 1px solid rgba(251, 191, 36, 0.30);
  color: rgba(254, 243, 199, 0.88);
  font-size: 10.8px;
  font-weight: 700;
  white-space: nowrap;
  pointer-events: none;
  transition: opacity 0.2s ease;
  z-index: 22;
}

.kcd-arena.has-review .kcd-bottom-hint,
.kcd-arena.has-rate-picker .kcd-bottom-hint {
  opacity: 0;
}

/* ═════════ UNIFIED 5-TIER FRIEND RATING PICKER (1-Paw 💀 黑暗料理 -> 5-Paw ⭐ 米其林三爪) ═════════ */
.kcd-rate-picker {
  position: absolute;
  top: calc(100% - 20px);
  left: 50%;
  transform: translateX(-50%) translateY(10px) scale(0.95);
  width: min(504px, 100%);
  padding: 9px 11px 10px;
  border-radius: 15px;
  background: linear-gradient(165deg, rgba(28, 18, 12, 0.96), rgba(18, 12, 9, 0.98));
  border: 1.5px solid rgba(251, 191, 36, 0.58);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.60);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.22s ease, transform 0.25s cubic-bezier(0.22, 1.25, 0.36, 1);
  z-index: 29;
}

.kcd-rate-picker.is-visible {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(-50%) translateY(0) scale(1);
}

.kcd-rate-picker.is-local-waiting {
  border-color: rgba(253, 224, 71, 0.82);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.60), 0 0 14px rgba(251, 191, 36, 0.24);
}

.kcd-rate-picker.is-peer-waiting {
  border-color: rgba(163, 230, 53, 0.85);
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.60), 0 0 16px rgba(132, 204, 22, 0.28);
}

.kcd-rate-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 7px;
  font-size: 11px;
  font-weight: 800;
  color: #fde68a;
}

.kcd-rate-head > span:first-child {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.kcd-rate-sub-wrap {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  color: rgba(254, 243, 199, 0.80);
  white-space: nowrap;
}

.kcd-rate-bar {
  width: 44px;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.14);
  overflow: hidden;
}

.kcd-rate-fill {
  height: 100%;
  width: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b, #fef08a);
}

.kcd-rate-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 5px;
}

.kcd-rate-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  padding: 6px 3px;
  border-radius: 10px;
  border: 1px solid rgba(254, 243, 199, 0.16);
  background: rgba(255, 255, 255, 0.05);
  color: #fef3c7;
  cursor: pointer;
  transition: transform 0.12s ease, background 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease;
}

.kcd-rate-btn:hover {
  transform: translateY(-2px);
}

.kcd-rate-btn:active {
  transform: scale(0.96);
}

.kcd-rate-emoji {
  font-size: 17px;
  line-height: 1.1;
}

.kcd-rate-name {
  font-size: 10.5px;
  font-weight: 900;
  white-space: nowrap;
}

.kcd-rate-meta {
  font-size: 9px;
  font-weight: 700;
  opacity: 0.78;
  white-space: nowrap;
}

.kcd-rate-btn.tier-dark {
  background: rgba(126, 34, 206, 0.16);
  border-color: rgba(192, 132, 252, 0.36);
  color: #f3e8ff;
}
.kcd-rate-btn.tier-dark:hover {
  background: rgba(147, 51, 234, 0.32);
  border-color: #c084fc;
  box-shadow: 0 4px 14px rgba(147, 51, 234, 0.32);
}

.kcd-rate-btn.tier-abstract {
  background: rgba(79, 70, 229, 0.16);
  border-color: rgba(129, 140, 248, 0.36);
  color: #e0e7ff;
}
.kcd-rate-btn.tier-abstract:hover {
  background: rgba(99, 102, 241, 0.30);
  border-color: #818cf8;
}

.kcd-rate-btn.tier-good {
  background: rgba(180, 83, 9, 0.18);
  border-color: rgba(251, 191, 36, 0.34);
}
.kcd-rate-btn.tier-good:hover {
  background: rgba(217, 119, 6, 0.30);
  border-color: #fbbf24;
}

.kcd-rate-btn.tier-fish {
  background: rgba(16, 185, 129, 0.16);
  border-color: rgba(52, 211, 153, 0.38);
  color: #d1fae5;
}
.kcd-rate-btn.tier-fish:hover {
  background: rgba(16, 185, 129, 0.30);
  border-color: #34d399;
}

.kcd-rate-btn.tier-michelin {
  background: linear-gradient(155deg, rgba(245, 158, 11, 0.28), rgba(220, 38, 38, 0.22));
  border-color: rgba(253, 224, 71, 0.60);
  color: #fef9c3;
}
.kcd-rate-btn.tier-michelin:hover {
  background: linear-gradient(155deg, rgba(245, 158, 11, 0.44), rgba(220, 38, 38, 0.34));
  border-color: #fde047;
  box-shadow: 0 4px 16px rgba(251, 191, 36, 0.38);
}

.kcd-rate-btn.is-selected {
  transform: translateY(-2px) scale(1.03);
  border-width: 2px;
  border-color: #fde047 !important;
  box-shadow: 0 0 0 2px rgba(253, 224, 71, 0.32), 0 6px 16px rgba(251, 191, 36, 0.36);
  filter: brightness(1.16);
}

/* Tier-specific themes on the stamped Review Card */
.kcd-review-card.tier-dark {
  background: linear-gradient(160deg, rgba(250, 245, 255, 0.99), rgba(243, 232, 255, 0.98));
  border-color: #9333ea;
}
.kcd-review-card.tier-dark .kcd-review-kicker,
.kcd-review-card.tier-dark .kcd-review-score {
  color: #7e22ce;
}
.kcd-review-card.tier-dark .kcd-review-stamp {
  border-color: #7e22ce;
  color: #7e22ce;
  background: rgba(233, 213, 255, 0.78);
}

.kcd-review-card.tier-abstract {
  background: linear-gradient(160deg, rgba(238, 242, 255, 0.99), rgba(224, 231, 255, 0.98));
  border-color: #6366f1;
}
.kcd-review-card.tier-abstract .kcd-review-kicker,
.kcd-review-card.tier-abstract .kcd-review-score {
  color: #4338ca;
}
.kcd-review-card.tier-abstract .kcd-review-stamp {
  border-color: #4f46e5;
  color: #4338ca;
  background: rgba(224, 231, 255, 0.80);
}

.kcd-review-card.tier-fish {
  border-color: #059669;
}
.kcd-review-card.tier-fish .kcd-review-stamp {
  border-color: #059669;
  color: #047857;
  background: rgba(209, 250, 229, 0.78);
}

/* ═════════ PARTNER TASTING RATING CARD (hugs cleanly RIGHT beneath the 3D oak bar, never colliding with bottom bar!) ═════════ */
.kcd-review-card {
  position: absolute;
  top: calc(100% - 22px);
  left: 50%;
  transform: translateX(-50%) translateY(10px) scale(0.95);
  width: min(468px, 98%);
  padding: 9px 13px 10px;
  border-radius: 15px;
  background: linear-gradient(160deg, rgba(255, 250, 238, 0.99), rgba(254, 240, 212, 0.98));
  color: #2c1810;
  border: 2px solid #d97706;
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.56);
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.25s ease, transform 0.30s cubic-bezier(0.22, 1.28, 0.36, 1);
  z-index: 30;
}

.kcd-review-card.is-visible {
  opacity: 1;
  pointer-events: auto;
  transform: translateX(-50%) translateY(0) scale(1);
}

.kcd-review-top {
  display: flex;
  align-items: center;
  gap: 11px;
}

.kcd-review-thumb {
  width: 50px;
  height: 50px;
  border-radius: 50%;
  border: 3px solid #fffdf9;
  box-shadow: 0 4px 10px rgba(92, 46, 16, 0.32);
  flex: none;
  background: #5b321b;
}

.kcd-review-meta {
  flex: 1 1 0;
  min-width: 0;
  padding-right: 90px;
}

.kcd-review-kicker {
  font-size: 10.5px;
  font-weight: 800;
  color: #9a3412;
  letter-spacing: 0.3px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kcd-review-score-row {
  display: flex;
  align-items: baseline;
  gap: 7px;
  margin-top: 2px;
}

.kcd-review-stars {
  font-size: 12.5px;
  letter-spacing: 1px;
}

.kcd-review-score {
  font-size: 17px;
  font-weight: 900;
  color: #b45309;
}

.kcd-review-stamp {
  position: absolute;
  top: 9px;
  right: 12px;
  padding: 3px 8px;
  border-radius: 6px;
  border: 2px solid #dc2626;
  color: #dc2626;
  font-size: 10.5px;
  font-weight: 900;
  transform: rotate(7deg) scale(1);
  background: rgba(254, 226, 226, 0.68);
  box-shadow: 0 2px 6px rgba(220, 38, 38, 0.16);
}

.kcd-review-card.is-visible .kcd-review-stamp {
  animation: kcd-stamp-slam 0.4s cubic-bezier(0.22, 1.4, 0.36, 1);
}

@keyframes kcd-stamp-slam {
  0% { transform: rotate(-6deg) scale(1.9); opacity: 0; }
  65% { transform: rotate(9deg) scale(0.92); opacity: 1; }
  100% { transform: rotate(7deg) scale(1); opacity: 1; }
}

.kcd-review-breakdown {
  margin-top: 5px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(180, 83, 9, 0.12);
  border: 1px solid rgba(180, 83, 9, 0.25);
  font-size: 10.5px;
  font-weight: 800;
  color: #92400e;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kcd-review-breakdown.hidden {
  display: none;
}

.kcd-review-card.tier-dark .kcd-review-breakdown {
  background: rgba(126, 34, 206, 0.12);
  border-color: rgba(126, 34, 206, 0.28);
  color: #6b21a8;
}

.kcd-review-card.tier-abstract .kcd-review-breakdown {
  background: rgba(79, 70, 229, 0.12);
  border-color: rgba(79, 70, 229, 0.28);
  color: #3730a3;
}

.kcd-review-card.tier-fish .kcd-review-breakdown {
  background: rgba(5, 150, 105, 0.12);
  border-color: rgba(5, 150, 105, 0.28);
  color: #065f46;
}

.kcd-review-comment {
  margin-top: 5px;
  padding-top: 5px;
  border-top: 1px dashed rgba(180, 83, 9, 0.28);
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1.4;
  color: #451a03;
}

.kcd-review-foot {
  margin-top: 6px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10.5px;
  color: #78350f;
}

.kcd-review-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.kcd-review-btn {
  height: 23px;
  padding: 0 9px;
  border-radius: 999px;
  border: none;
  background: #b45309;
  color: #fffbeb;
  font-size: 10.5px;
  font-weight: 800;
  cursor: pointer;
}

.kcd-review-btn:hover { background: #92400e; }

.kcd-review-btn.is-ghost {
  background: rgba(120, 53, 15, 0.12);
  color: #78350f;
}
.kcd-review-btn.is-ghost:hover { background: rgba(120, 53, 15, 0.22); }

/* ═════════ REAL LATTE ART STUDIO MODAL OVERLAY (Scoped .kc-latte-* Styles) ═════════ */
.kcd-latte-modal-host {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  background: rgba(12, 7, 4, 0.64);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
  z-index: 40;
  pointer-events: auto;
}

.kcd-latte-modal-host.hidden {
  display: none !important;
}

.kcd-latte-modal-host .kc-latte-studio-card {
  box-sizing: border-box;
  width: min(444px, 96%);
  max-height: 96%;
  overflow: hidden;
  padding: 12px 14px 13px;
  border-radius: 18px;
  background: rgba(26, 17, 11, 0.96);
  border: 1.5px solid rgba(245, 194, 122, 0.62);
  box-shadow: 0 22px 54px rgba(0, 0, 0, 0.72);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: #fff6e8;
}

.kcd-latte-modal-host .kc-latte-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.kcd-latte-modal-host .kc-latte-title {
  flex: 1;
  min-width: 0;
  font-size: 13.5px;
  font-weight: 800;
  color: #fde6be;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kcd-latte-modal-host .kc-latte-close {
  appearance: none;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1px solid rgba(255, 236, 208, 0.24);
  background: rgba(255, 240, 220, 0.08);
  color: #fca5a5;
  font-size: 12px;
  font-weight: 800;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.kcd-latte-modal-host .kc-latte-close:hover { background: rgba(244, 63, 94, 0.26); }

.kcd-latte-modal-host .kc-latte-cup-wrap {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 4px 22px 4px 4px;
}

.kcd-latte-modal-host .kc-latte-cup-rim {
  position: relative;
  box-sizing: border-box;
  width: min(252px, 54vh);
  height: min(252px, 54vh);
  padding: 11px;
  border-radius: 50%;
  background: radial-gradient(circle at 32% 28%, #fffdf8, #ece0cc 74%, #c9b59a);
  box-shadow:
    0 12px 30px rgba(0, 0, 0, 0.55),
    inset 0 2px 6px rgba(255, 255, 255, 0.92),
    inset 0 -4px 8px rgba(120, 82, 48, 0.30);
  z-index: 2;
}

.kcd-latte-modal-host .kc-latte-cup-handle {
  position: absolute;
  right: 2px;
  top: 50%;
  transform: translateY(-50%);
  width: 26px;
  height: 44px;
  border-radius: 0 22px 22px 0;
  border: 8px solid #efe4d2;
  border-left: 0;
  box-shadow: 0 6px 14px rgba(0, 0, 0, 0.40);
  z-index: 1;
}

.kcd-latte-modal-host .kc-latte-canvas {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  cursor: crosshair;
  touch-action: none;
  box-shadow: inset 0 4px 12px rgba(28, 14, 6, 0.58);
}

.kcd-latte-modal-host .kc-latte-hint {
  font-size: 11.5px;
  color: #e7cfa8;
  text-align: center;
  line-height: 1.35;
}

.kcd-latte-modal-host .kc-latte-palette {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(255, 240, 220, 0.06);
  border: 1px solid rgba(255, 236, 208, 0.16);
}

.kcd-latte-modal-host .kc-latte-swatch {
  width: 19px;
  height: 19px;
}

.kcd-latte-modal-host .kc-latte-tools {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 5px;
}

.kcd-latte-modal-host .kc-latte-tool-btn,
.kcd-latte-modal-host .kc-latte-done-btn {
  appearance: none;
  flex: 1 1 auto;
  min-width: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  box-sizing: border-box;
  border-radius: 999px;
  padding: 5px 6px;
  font-size: 11px;
  font-weight: 800;
  line-height: 1.2;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
}

.kcd-latte-modal-host .kc-latte-tool-btn {
  border: 1px solid rgba(255, 236, 208, 0.22);
  background: rgba(255, 240, 220, 0.09);
  color: #f6e7d4;
}

.kcd-latte-modal-host .kc-latte-tool-btn:hover { background: rgba(255, 240, 220, 0.19); }

.kcd-latte-modal-host .kc-latte-tool-btn:disabled {
  opacity: 0.36;
  cursor: not-allowed;
  pointer-events: none;
}

.kcd-latte-modal-host .kc-latte-tool-btn.active {
  background: rgba(245, 158, 11, 0.28);
  border-color: #fbbf24;
  color: #fef08a;
}

.kcd-latte-modal-host .kc-latte-done-btn {
  border: 1px solid rgba(254, 240, 138, 0.88);
  background: linear-gradient(135deg, #f59e0b, #ea580c);
  color: #fffdf8;
  padding: 5px 10px;
}

.kcd-latte-modal-host .kc-latte-done-btn:hover { filter: brightness(1.08); }

.kcd-latte-modal-host .kc-latte-coop-bar {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.kcd-latte-modal-host .kc-latte-coop-pill {
  flex: 1 1 0;
  min-width: 0;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 236, 208, 0.20);
  background: rgba(255, 240, 220, 0.08);
  color: #e7cfa8;
  font-size: 10.5px;
  font-weight: 800;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.kcd-latte-modal-host .kc-latte-coop-pill.is-ready {
  border-color: rgba(163, 230, 53, 0.80);
  background: rgba(132, 204, 22, 0.22);
  color: #ecfccb;
}

.kcd-latte-modal-host .kc-latte-coop-count {
  flex: none;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid rgba(251, 191, 36, 0.42);
  background: rgba(245, 158, 11, 0.16);
  color: #fde68a;
  font-size: 10.5px;
  font-weight: 900;
  font-variant-numeric: tabular-nums;
}

.kcd-latte-modal-host .kc-latte-coop-count.is-done {
  border-color: rgba(163, 230, 53, 0.92);
  background: rgba(132, 204, 22, 0.30);
  color: #d9f99d;
}

.kcd-latte-modal-host .kc-latte-done-btn.is-waiting {
  border: 1px dashed rgba(253, 224, 71, 0.85);
  background: rgba(217, 119, 6, 0.34);
  color: #fef08a;
}

.kcd-latte-modal-host .kc-latte-done-btn.is-peer-ready {
  border-color: #d9f99d;
  background: linear-gradient(135deg, #65a30d, #16a34a);
  color: #ffffff;
  box-shadow: 0 0 14px rgba(132, 204, 22, 0.55);
  animation: kcdLattePulse 1.15s ease-in-out infinite;
}

.kcd-latte-modal-host .kc-latte-done-btn.is-both-ready {
  border-color: #fef08a;
  background: linear-gradient(135deg, #84cc16, #eab308);
  color: #1c1917;
}

@keyframes kcdLattePulse {
  0%, 100% { transform: scale(1); filter: brightness(1); }
  50% { transform: scale(1.035); filter: brightness(1.12); }
}

/* ═════════ RIGHT CONTROL SIDEBAR (Ultra-Compact: 100% Visible at 1360x820 with ZERO Overflow!) ═════════ */
.kcd-sidebar {
  flex: none;
  width: 318px;
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  background: linear-gradient(180deg, rgba(24, 15, 11, 0.97) 0%, rgba(15, 10, 8, 0.98) 100%);
  border-left: 1px solid rgba(251, 191, 36, 0.22);
  overflow-y: auto;
  z-index: 25;
}

.kcd-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.kcd-side-title {
  font-size: 13.5px;
  font-weight: 900;
  color: #fef3c7;
  letter-spacing: 0.2px;
}

.kcd-phase-badge {
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  font-weight: 800;
  background: rgba(251, 191, 36, 0.16);
  border: 1px solid rgba(251, 191, 36, 0.44);
  color: #fde68a;
  white-space: nowrap;
}

.kcd-cta-btn {
  width: 100%;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid rgba(254, 243, 199, 0.65);
  background: linear-gradient(135deg, #fbbf24 0%, #f59e0b 54%, #d97706 100%);
  color: #241004;
  font-size: 12.5px;
  font-weight: 900;
  cursor: pointer;
  box-shadow: 0 5px 16px rgba(245, 158, 11, 0.34);
  transition: transform 0.12s ease, filter 0.15s ease;
}

.kcd-cta-btn:hover { filter: brightness(1.06); }
.kcd-cta-btn:active { transform: scale(0.98); }

.kcd-action-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}

.kcd-act-btn {
  height: 29px;
  padding: 0 7px;
  border-radius: 8px;
  border: 1px solid rgba(254, 243, 199, 0.16);
  background: rgba(255, 255, 255, 0.06);
  color: #fef3c7;
  font-size: 10.8px;
  font-weight: 800;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
}

.kcd-act-btn:hover {
  background: rgba(251, 191, 36, 0.17);
  border-color: rgba(251, 191, 36, 0.48);
}
.kcd-act-btn:active { transform: scale(0.97); }

.kcd-act-btn.is-latte {
  background: linear-gradient(135deg, rgba(244, 114, 182, 0.22), rgba(245, 158, 11, 0.22));
  border-color: rgba(251, 191, 36, 0.54);
  color: #fffbeb;
}

.kcd-act-btn.is-taste {
  background: rgba(163, 230, 53, 0.14);
  border-color: rgba(163, 230, 53, 0.42);
  color: #ecfccb;
}

.kcd-util-row {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr) 34px;
  gap: 5px;
}

.kcd-util-btn {
  height: 26px;
  padding: 0 6px;
  border-radius: 8px;
  border: 1px solid rgba(254, 243, 199, 0.15);
  background: rgba(255, 255, 255, 0.05);
  color: #fde68a;
  font-size: 10.5px;
  font-weight: 800;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 0.14s ease, border-color 0.14s ease;
}

.kcd-util-btn:hover {
  background: rgba(251, 191, 36, 0.15);
  border-color: rgba(251, 191, 36, 0.42);
}

.kcd-util-btn.is-on {
  background: rgba(251, 191, 36, 0.22);
  border-color: #fbbf24;
  color: #fffbeb;
}

.kcd-section {
  padding: 6px 8px;
  border-radius: 10px;
  background: rgba(255, 248, 232, 0.045);
  border: 1px solid rgba(254, 243, 199, 0.10);
}

.kcd-sec-label {
  font-size: 10.5px;
  font-weight: 800;
  color: #fcd34d;
  margin-bottom: 5px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

/* 4-Step Co-op Progress Chips */
.kcd-steps-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
}

.kcd-step-chip {
  height: 24px;
  padding: 0 6px;
  border-radius: 7px;
  border: 1px solid rgba(254, 243, 199, 0.13);
  background: rgba(255, 255, 255, 0.045);
  color: rgba(254, 243, 199, 0.84);
  font-size: 10px;
  font-weight: 800;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.kcd-step-chip:hover {
  background: rgba(251, 191, 36, 0.16);
  border-color: rgba(251, 191, 36, 0.46);
  color: #fffbeb;
}

.kcd-step-chip.is-active {
  background: linear-gradient(135deg, rgba(251, 191, 36, 0.34), rgba(217, 119, 6, 0.28));
  border-color: #fbbf24;
  color: #fffbeb;
  box-shadow: 0 0 0 1px rgba(251, 191, 36, 0.35);
}

.kcd-step-chip.is-done {
  background: rgba(134, 239, 172, 0.12);
  border-color: rgba(134, 239, 172, 0.36);
  color: #bbf7d0;
}

.kcd-progress-bar {
  margin-top: 5px;
  height: 5px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.42);
  overflow: hidden;
}

.kcd-progress-fill {
  height: 100%;
  width: 0%;
  border-radius: 999px;
  background: linear-gradient(90deg, #f59e0b, #fbbf24, #a3e635);
  transition: width 0.12s linear;
}

.kcd-auto-chip {
  height: 19px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid rgba(254, 243, 199, 0.20);
  background: rgba(255, 255, 255, 0.06);
  color: #fde68a;
  font-size: 9.8px;
  font-weight: 800;
  cursor: pointer;
}

.kcd-auto-chip:hover {
  background: rgba(251, 191, 36, 0.22);
  border-color: #fbbf24;
}

/* 12 Real Signature Drinks Grid (3 x 4 ultra-clean chips) */
.kcd-drink-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 3.5px;
}

.kcd-drink-chip {
  height: 24px;
  padding: 0 4px;
  border-radius: 7px;
  border: 1px solid rgba(254, 243, 199, 0.13);
  background: rgba(255, 255, 255, 0.045);
  color: #fef3c7;
  font-size: 9.8px;
  font-weight: 800;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  white-space: nowrap;
  overflow: hidden;
  transition: background 0.13s ease, border-color 0.13s ease;
}

.kcd-drink-chip:hover {
  background: rgba(251, 191, 36, 0.15);
  border-color: rgba(251, 191, 36, 0.45);
}

.kcd-drink-chip.is-active {
  background: linear-gradient(135deg, rgba(251, 191, 36, 0.30), rgba(217, 119, 6, 0.24));
  border-color: #fbbf24;
  color: #fffbeb;
  box-shadow: 0 0 0 1px rgba(251, 191, 36, 0.34);
}

.kcd-drink-art-dot {
  font-size: 8px;
  opacity: 0.92;
}

/* Duo Breed Selectors */
.kcd-breed-row {
  display: grid;
  grid-template-columns: 82px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  margin-bottom: 4px;
}

.kcd-breed-row:last-child { margin-bottom: 0; }

.kcd-breed-label {
  font-size: 10.5px;
  font-weight: 800;
  color: #fde68a;
  white-space: nowrap;
}

.kcd-select {
  height: 25px;
  border-radius: 7px;
  border: 1px solid rgba(254, 243, 199, 0.18);
  background: #23150e;
  color: #fef3c7;
  font-size: 11px;
  font-weight: 700;
  padding: 0 7px;
  outline: none;
  cursor: pointer;
}

.kcd-select:focus { border-color: #fbbf24; }

/* Compact Today's Dual-Cat Production Stats */
.kcd-stats-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
  margin-bottom: 5px;
}

.kcd-stat-box {
  padding: 4px 3px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.30);
  border: 1px solid rgba(254, 243, 199, 0.08);
  text-align: center;
}

.kcd-stat-num {
  font-size: 15px;
  font-weight: 900;
  color: #fbbf24;
  line-height: 1.15;
}

.kcd-stat-lbl {
  margin-top: 1px;
  font-size: 9.2px;
  color: rgba(254, 243, 199, 0.72);
}

.kcd-log-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 60px;
  overflow-y: auto;
}

.kcd-log-empty {
  font-size: 10px;
  color: rgba(254, 243, 199, 0.54);
  text-align: center;
  padding: 4px 0;
}

.kcd-log-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 3px 6px;
  border-radius: 6px;
  background: rgba(255, 248, 232, 0.045);
  font-size: 10px;
  color: #fef3c7;
}

.kcd-log-score {
  font-weight: 900;
  color: #fbbf24;
  white-space: nowrap;
}

@media (max-width: 960px) {
  .kcd-sidebar {
    width: 276px;
    padding: 7px 8px;
  }
}

/* ── Transparent Frameless Desktop Co-op Café Mode (zero window frame, zero dark card, zero sidebar) ── */
.kcd-root.is-desktop {
  display: block;
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 0;
  margin: 0;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
}

.kcd-root.is-desktop .kcd-sidebar,
.kcd-root.is-desktop .kcd-desktop-backdrop,
.kcd-root.is-desktop .kcd-wall-slats,
.kcd-root.is-desktop .kcd-back-shelves,
.kcd-root.is-desktop .kcd-floor-glow,
.kcd-root.is-desktop .kcd-pendants,
.kcd-root.is-desktop .kcd-top-strip,
.kcd-root.is-desktop .kcd-bg-toggle,
.kcd-root.is-desktop .kcd-bottom-hint,
.kcd-root.is-desktop .kcd-role-pill {
  display: none !important;
}

.kcd-root.is-desktop .kcd-arena {
  width: 100%;
  height: 100%;
  min-height: 0;
  padding: 0;
  margin: 0;
  background: transparent !important;
  border: none !important;
  box-shadow: none !important;
  overflow: visible;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;
  opacity: 0;
  transition: opacity 260ms cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity;
}

.kcd-root.is-desktop .kcd-arena.is-stage-ready {
  opacity: 1;
}

.kcd-root.is-desktop .kcd-widget-stack {
  width: 100%;
  max-width: none;
  height: 100%;
  padding: 36px 4px 4px;
  box-sizing: border-box;
  gap: 4px;
  justify-content: flex-start;
}

.kcd-root.is-desktop .kcd-stage {
  width: 100%;
  flex: 1 1 0;
  min-height: 0;
  max-height: none;
  aspect-ratio: auto;
  border: none !important;
  border-radius: 0;
  box-shadow: none !important;
  background: transparent !important;
}

.kcd-desktop-pill {
  display: none;
}

.kcd-root.is-desktop .kcd-bar3d-canvas {
  cursor: grab;
}

.kcd-root.is-desktop .kcd-bar3d-canvas.is-clickable {
  cursor: pointer;
}

.kcd-root.is-desktop .kcd-desktop-pill {
  position: absolute;
  top: 4px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 100060;
  box-sizing: border-box;
  max-width: calc(100% - 10px);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 3px 6px;
  border-radius: 999px;
  background: rgba(24, 16, 12, 0.86);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(245, 206, 128, 0.4);
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.46);
  opacity: 0.78;
  transition: opacity 0.18s ease;
}

.kcd-root.is-desktop:hover .kcd-desktop-pill,
.kcd-root.is-desktop .kcd-desktop-pill:hover,
.kcd-root.is-desktop .kcd-desktop-pill.is-awake,
.kcd-root.is-desktop .kcd-desktop-pill.has-menu {
  opacity: 0.98;
}

.kcd-dp-btn {
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid rgba(255, 243, 220, 0.14);
  background: rgba(255, 243, 220, 0.08);
  color: #fef3c7;
  font-size: 11px;
  font-weight: 800;
  white-space: nowrap;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  transition: background 0.13s ease, transform 0.1s ease;
}

.kcd-dp-btn:hover {
  background: rgba(255, 243, 220, 0.18);
}

.kcd-dp-btn:active {
  transform: scale(0.95);
}

.kcd-dp-btn.is-drag {
  cursor: grab;
  padding: 0 7px;
  color: #fde68a;
}

.kcd-dp-btn.is-gold {
  background: linear-gradient(135deg, rgba(245, 198, 114, 0.28), rgba(217, 119, 6, 0.32));
  border-color: rgba(251, 191, 36, 0.56);
  color: #fef08a;
}

.kcd-dp-btn.is-exit {
  padding: 0 7px;
  color: #fca5a5;
}

.kcd-dp-btn.hidden {
  display: none !important;
}

.kcd-dp-btn.is-latte-ready {
  background: linear-gradient(135deg, rgba(245, 158, 11, 0.42), rgba(234, 88, 12, 0.42));
  border-color: rgba(254, 240, 138, 0.82);
  color: #fef9c3;
  box-shadow: 0 0 12px rgba(251, 191, 36, 0.45);
  animation: kcdLattePulse 1.35s ease-in-out infinite;
}

@keyframes kcdLattePulse {
  0%, 100% { transform: scale(1); filter: brightness(1); }
  50% { transform: scale(1.04); filter: brightness(1.12); }
}

.kcd-desktop-menu {
  position: absolute;
  top: 38px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 100070;
  box-sizing: border-box;
  width: min(334px, calc(100% - 10px));
  max-width: calc(100% - 10px);
  max-height: calc(100% - 46px);
  overflow-y: auto;
  padding: 8px;
  border-radius: 14px;
  background: rgba(24, 15, 11, 0.95);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border: 1px solid rgba(245, 206, 128, 0.42);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.55);
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 4px;
}

.kcd-desktop-menu-head {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 1px 4px 4px;
  font-size: 10px;
  font-weight: 800;
  color: rgba(254, 243, 199, 0.82);
  border-bottom: 1px solid rgba(254, 243, 199, 0.10);
  margin-bottom: 2px;
}

.kcd-desktop-menu.hidden {
  display: none !important;
}

.kcd-dm-item {
  height: 28px;
  padding: 0 6px;
  border-radius: 8px;
  border: 1px solid rgba(255, 243, 220, 0.12);
  background: rgba(255, 243, 220, 0.06);
  color: #fef3c7;
  font-size: 10.5px;
  font-weight: 700;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  white-space: nowrap;
  overflow: hidden;
}

.kcd-dm-art {
  font-size: 9.5px;
  opacity: 0.92;
}

.kcd-dm-item:hover {
  background: rgba(245, 198, 114, 0.22);
  border-color: rgba(245, 198, 114, 0.5);
}

.kcd-dm-item.is-active {
  background: rgba(245, 198, 114, 0.28);
  border-color: rgba(251, 191, 36, 0.72);
  color: #fffbeb;
}

/* Unified inline partner consent strip directly below the desktop top pill — always TOPMOST */
.kcd-consent-bar {
  position: absolute;
  top: 40px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 100080 !important;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: calc(100% - 10px);
  padding: 5px 9px 5px 11px;
  border-radius: 999px;
  background: rgba(24, 15, 11, 0.96);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1.5px solid rgba(251, 191, 36, 0.72);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.62), 0 0 18px rgba(251, 191, 36, 0.20);
  color: #fef3c7;
  font-size: 11px;
  font-weight: 800;
  pointer-events: auto !important;
  animation: kcdConsentPop 0.18s cubic-bezier(0.22, 1.25, 0.36, 1) both;
}

.kcd-root.is-desktop .kcd-consent-bar {
  position: fixed;
  top: 42px;
  left: 50%;
  max-width: calc(100vw - 10px);
  z-index: 100080 !important;
  pointer-events: auto !important;
}

.kcd-consent-bar.hidden {
  display: none !important;
}

@keyframes kcdConsentPop {
  from { opacity: 0; transform: translate(-50%, -4px) scale(0.96); }
  to { opacity: 1; transform: translate(-50%, 0) scale(1); }
}

.kcd-consent-text {
  min-width: 0;
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: min(315px, calc(100vw - 130px));
}

.kcd-consent-btn {
  flex: none;
  position: relative;
  z-index: 2;
  pointer-events: auto !important;
  height: 23px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid rgba(255, 243, 220, 0.22);
  background: rgba(255, 243, 220, 0.10);
  color: #fef3c7;
  font-size: 10.5px;
  font-weight: 800;
  cursor: pointer;
  white-space: nowrap;
  transition: background 0.13s ease, transform 0.1s ease, filter 0.13s ease;
}

.kcd-consent-btn:hover {
  background: rgba(255, 243, 220, 0.20);
}

.kcd-consent-btn:active {
  transform: scale(0.95);
}

.kcd-consent-btn.is-accept {
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.90), rgba(5, 150, 105, 0.94));
  border-color: rgba(110, 231, 183, 0.68);
  color: #ecfdf5;
}

.kcd-consent-btn.is-accept:hover {
  filter: brightness(1.08);
}

.kcd-consent-btn.is-decline {
  background: rgba(239, 68, 68, 0.18);
  border-color: rgba(252, 165, 165, 0.44);
  color: #fecaca;
}

.kcd-consent-btn.is-decline:hover {
  background: rgba(239, 68, 68, 0.30);
}

.kcd-consent-bar.is-notice-warn {
  background: rgba(45, 16, 22, 0.96);
  border-color: rgba(251, 113, 133, 0.78);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.58), 0 0 18px rgba(244, 63, 94, 0.24);
  color: #ffe4e6;
  padding: 5px 12px;
}

.kcd-consent-bar.is-notice-ok {
  background: rgba(12, 36, 28, 0.96);
  border-color: rgba(52, 211, 153, 0.76);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.58), 0 0 18px rgba(16, 185, 129, 0.24);
  color: #d1fae5;
  padding: 5px 12px;
}

.kcd-consent-bar.is-notice-info {
  background: rgba(24, 20, 18, 0.95);
  border-color: rgba(214, 211, 209, 0.45);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.54);
  color: #e7e5e4;
  padding: 5px 12px;
}

.kcd-consent-bar.is-notice-warn .kcd-consent-text,
.kcd-consent-bar.is-notice-ok .kcd-consent-text,
.kcd-consent-bar.is-notice-info .kcd-consent-text {
  max-width: 390px;
}

/* Desktop transparent mode: hide chatter bubbles so top controls/consent stay unobstructed,
   and keep 5-tier rating picker & review card 100% inside visible viewport (ZERO bottom clipping!) */
.kcd-root.is-desktop .kcd-bubble {
  display: none !important;
}

.kcd-root.is-desktop .kcd-rate-picker {
  box-sizing: border-box;
  top: auto;
  bottom: 14px;
  width: min(476px, calc(100% - 10px));
  max-width: calc(100% - 10px);
  padding: 8px 10px 9px;
}

.kcd-root.is-desktop .kcd-review-card {
  box-sizing: border-box;
  top: auto;
  bottom: 12px;
  width: min(456px, calc(100% - 10px));
  max-width: calc(100% - 10px);
  max-height: calc(100% - 46px);
  overflow-y: auto;
  padding: 8px 11px 9px;
}

.kcd-root.is-desktop .kcd-intervene-btn,
.kcd-root.is-desktop .kcd-sip-pill,
.kcd-root.is-desktop .kcd-hover-tip {
  box-sizing: border-box;
  max-width: calc(100% - 10px);
}

@media (max-height: 360px) {
  .kcd-root.is-desktop .kcd-rate-picker {
    bottom: 8px;
    padding: 6px 8px 7px;
  }
  .kcd-root.is-desktop .kcd-rate-head {
    margin-bottom: 5px;
    font-size: 10.2px;
  }
  .kcd-root.is-desktop .kcd-rate-btn {
    padding: 4px 2px;
  }
  .kcd-root.is-desktop .kcd-rate-emoji {
    font-size: 15px;
  }
  .kcd-root.is-desktop .kcd-review-card {
    bottom: 8px;
    padding: 7px 10px 8px;
  }
}

.kcd-root.is-desktop .kcd-latte-modal-host {
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  padding: 6px;
  align-items: center;
  justify-content: center;
}

.kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-studio-card {
  width: min(414px, calc(100% - 10px));
  max-width: calc(100% - 10px);
  max-height: calc(100% - 8px);
  overflow-y: auto;
  padding: 8px 10px 10px;
  gap: 5px;
}

.kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-cup-rim {
  width: min(198px, 42vh, calc(100vw - 56px));
  height: min(198px, 42vh, calc(100vw - 56px));
  padding: 8px;
}

.kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-palette {
  gap: 6px;
  padding: 3px 8px;
  flex-wrap: wrap;
}

.kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-swatch {
  width: 17px;
  height: 17px;
}

.kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-tool-btn,
.kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-done-btn {
  padding: 4px 5px;
  font-size: 10.5px;
}

@media (max-width: 360px) {
  .kcd-root.is-desktop .kcd-desktop-pill {
    flex-wrap: wrap;
    border-radius: 13px;
    gap: 3px;
    padding: 2.5px 5px;
  }
  .kcd-root.is-desktop .kcd-dp-btn {
    height: 21px;
    padding: 0 6px;
    font-size: 10px;
    gap: 2px;
  }
  .kcd-root.is-desktop .kcd-desktop-menu {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 6px;
    gap: 3px;
    border-radius: 11px;
  }
  .kcd-root.is-desktop .kcd-dm-item {
    height: 25px;
    padding: 0 4px;
    font-size: 10px;
  }
  .kcd-consent-bar,
  .kcd-root.is-desktop .kcd-consent-bar {
    flex-wrap: wrap;
    justify-content: center;
    border-radius: 12px;
    padding: 4px 7px;
    gap: 4px;
    font-size: 10px;
  }
  .kcd-consent-text,
  .kcd-consent-bar.is-notice-warn .kcd-consent-text,
  .kcd-consent-bar.is-notice-ok .kcd-consent-text,
  .kcd-consent-bar.is-notice-info .kcd-consent-text {
    max-width: 100%;
    white-space: normal;
    text-align: center;
    line-height: 1.25;
  }
  .kcd-consent-btn {
    height: 20px;
    padding: 0 7px;
    font-size: 9.5px;
  }
  .kcd-root.is-desktop .kcd-rate-picker {
    bottom: 6px;
    padding: 6px 7px;
    border-radius: 12px;
  }
  .kcd-root.is-desktop .kcd-rate-head {
    font-size: 9.8px;
    gap: 4px;
    margin-bottom: 5px;
  }
  .kcd-root.is-desktop .kcd-rate-bar {
    width: 30px;
  }
  .kcd-root.is-desktop .kcd-rate-grid {
    gap: 3px;
  }
  .kcd-root.is-desktop .kcd-rate-btn {
    min-width: 0;
    padding: 4px 1px;
    gap: 1px;
    border-radius: 8px;
  }
  .kcd-root.is-desktop .kcd-rate-emoji {
    font-size: 14px;
  }
  .kcd-root.is-desktop .kcd-rate-name {
    font-size: 9px;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .kcd-root.is-desktop .kcd-rate-meta {
    font-size: 8px;
  }
  .kcd-root.is-desktop .kcd-review-card {
    bottom: 6px;
    padding: 7px 8px;
    border-radius: 12px;
  }
  .kcd-root.is-desktop .kcd-review-top {
    gap: 8px;
  }
  .kcd-root.is-desktop .kcd-review-thumb {
    width: 38px;
    height: 38px;
    border-width: 2px;
  }
  .kcd-root.is-desktop .kcd-review-meta {
    padding-right: 68px;
  }
  .kcd-root.is-desktop .kcd-review-stamp {
    top: 6px;
    right: 7px;
    padding: 2px 5px;
    font-size: 9px;
  }
  .kcd-root.is-desktop .kcd-review-score {
    font-size: 14px;
  }
  .kcd-root.is-desktop .kcd-review-stars {
    font-size: 10.5px;
    letter-spacing: 0;
  }
  .kcd-root.is-desktop .kcd-review-comment {
    font-size: 10.5px;
    line-height: 1.32;
  }
  .kcd-root.is-desktop .kcd-review-foot {
    flex-wrap: wrap;
    gap: 4px;
    font-size: 9.5px;
  }
  .kcd-root.is-desktop .kcd-review-btn {
    height: 21px;
    padding: 0 7px;
    font-size: 9.5px;
  }
  .kcd-root.is-desktop .kcd-intervene-btn {
    gap: 5px;
    padding: 4.5px 9px;
    font-size: 10px;
  }
  .kcd-root.is-desktop .kcd-intervene-bar {
    width: 32px;
  }
  .kcd-root.is-desktop .kcd-sip-pill {
    gap: 4px;
    padding: 3px 7px;
    font-size: 9.8px;
  }
  .kcd-root.is-desktop .kcd-sip-bar {
    width: 32px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host {
    padding: 4px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-studio-card {
    padding: 6px 7px 7px;
    gap: 4px;
    border-radius: 13px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-title {
    font-size: 11.5px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-hint {
    display: none;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-cup-wrap {
    padding: 2px 14px 2px 2px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-cup-rim {
    width: min(168px, 38vh, calc(100vw - 44px));
    height: min(168px, 38vh, calc(100vw - 44px));
    padding: 6px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-cup-handle {
    width: 16px;
    height: 28px;
    border-width: 5px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-palette {
    gap: 4px;
    padding: 2.5px 6px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-swatch {
    width: 15px;
    height: 15px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-tools {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 3px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-tool-btn {
    padding: 3.5px 2px;
    font-size: 9.5px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-done-btn {
    grid-column: 1 / -1;
    width: 100%;
    padding: 4.5px 8px;
    font-size: 10.5px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-coop-bar {
    gap: 4px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-coop-pill,
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-coop-count {
    font-size: 9.5px;
    padding: 2px 6px;
  }
}

@media (max-width: 260px) {
  .kcd-root.is-desktop .kcd-desktop-pill {
    gap: 2px;
    padding: 2px 4px;
    border-radius: 10px;
  }
  .kcd-root.is-desktop .kcd-dp-btn {
    height: 19px;
    padding: 0 4.5px;
    font-size: 9px;
  }
  .kcd-root.is-desktop .kcd-dm-item {
    height: 22px;
    font-size: 9px;
  }
  .kcd-consent-bar,
  .kcd-root.is-desktop .kcd-consent-bar {
    padding: 3.5px 5px;
    gap: 3px;
    font-size: 9.2px;
  }
  .kcd-consent-btn {
    height: 18px;
    padding: 0 5.5px;
    font-size: 8.8px;
  }
  .kcd-root.is-desktop .kcd-rate-grid {
    gap: 2px;
  }
  .kcd-root.is-desktop .kcd-rate-emoji {
    font-size: 12.5px;
  }
  .kcd-root.is-desktop .kcd-rate-name {
    font-size: 8px;
  }
  .kcd-root.is-desktop .kcd-rate-meta,
  .kcd-root.is-desktop .kcd-rate-bar {
    display: none;
  }
  .kcd-root.is-desktop .kcd-review-thumb {
    width: 30px;
    height: 30px;
  }
  .kcd-root.is-desktop .kcd-review-meta {
    padding-right: 0;
  }
  .kcd-root.is-desktop .kcd-review-stamp {
    position: static;
    display: inline-block;
    margin-top: 3px;
    transform: none;
    font-size: 8.5px;
    padding: 1.5px 5px;
  }
  .kcd-root.is-desktop .kcd-review-comment {
    font-size: 9.5px;
  }
  .kcd-root.is-desktop .kcd-review-actions {
    width: 100%;
    justify-content: flex-end;
    gap: 4px;
  }
  .kcd-root.is-desktop .kcd-review-btn {
    height: 19px;
    padding: 0 6px;
    font-size: 8.8px;
  }
  .kcd-root.is-desktop .kcd-intervene-btn {
    padding: 3.5px 7px;
    font-size: 9.2px;
  }
  .kcd-root.is-desktop .kcd-intervene-bar,
  .kcd-root.is-desktop .kcd-sip-bar {
    display: none;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-studio-card {
    padding: 4px 5px 5px;
    gap: 3px;
    border-radius: 10px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-title {
    font-size: 10px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-close {
    width: 18px;
    height: 18px;
    font-size: 10px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-cup-rim {
    width: min(124px, 34vh, calc(100vw - 34px));
    height: min(124px, 34vh, calc(100vw - 34px));
    padding: 4px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-cup-handle {
    width: 12px;
    height: 20px;
    border-width: 4px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-tool-btn .kc-latte-btn-ico {
    display: none;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-tool-btn,
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-done-btn {
    padding: 3px 2px;
    font-size: 9px;
  }
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-coop-pill,
  .kcd-root.is-desktop .kcd-latte-modal-host .kc-latte-coop-count {
    font-size: 8.5px;
    padding: 1.5px 4px;
  }
}
`;

export function createCatCafeDuoDemo(): CoopDemoModule {
  let mounted = false;
  let disposed = false;
  let hostEl: HTMLElement | null = null;
  let styleEl: HTMLStyleElement | null = null;
  let desktopCfg: CoopDesktopMountConfig | null = null;
  let desktopAppA: VisitCatAppearance | null = null;
  let desktopAppB: VisitCatAppearance | null = null;
  let desktopPartsA: CustomCatParts2D | null = null;
  let desktopPartsB: CustomCatParts2D | null = null;
  let desktopNameA = '';
  let desktopNameB = '';
  let stationsSwapped = false;
  let desktopPillEl: HTMLDivElement | null = null;
  let desktopAmbBtnEl: HTMLButtonElement | null = null;
  let desktopBrewBtnEl: HTMLButtonElement | null = null;
  let desktopLatteBtnEl: HTMLButtonElement | null = null;
  let desktopTasteBtnEl: HTMLButtonElement | null = null;
  let desktopMenuEl: HTMLDivElement | null = null;
  let consentBarEl: HTMLDivElement | null = null;
  let pendingConsent: CafePendingConsent | null = null;
  let consentNotice: CafeConsentNotice | null = null;
  let desktopMenuOpen = false;
  let openLatteBtnEl: HTMLButtonElement | null = null;
  const desktopDrinkBtns = new Map<CafeDrinkId, HTMLButtonElement>();

  let catA: KuroCatEngine3D | null = null;
  let catB: KuroCatEngine3D | null = null;
  let accCtrlA: VisitAppearance3DController | null = null;
  let accCtrlB: VisitAppearance3DController | null = null;
  let beretA: { group: THREE.Group; dispose(): void } | null = null;
  let beretB: { group: THREE.Group; dispose(): void } | null = null;
  let bar3d: WideDualCafeBar3D | null = null;
  let audio: CatCafeAudio | null = null;
  let latteStudio: LatteArtStudioOverlay | null = null;
  let latteKeyboardCaptured = false;

  function setDesktopLatteKeyboardCapture(active: boolean): void {
    if (active && !desktopCfg) return;
    if (active === latteKeyboardCaptured) return;
    latteKeyboardCaptured = active;
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return;
    void import('@tauri-apps/api/core')
      .then(({ invoke }) => invoke('set_main_keyboard_capture', { active }))
      .catch(() => {});
  }

  // DOM refs
  let arenaEl!: HTMLDivElement;
  let stageEl!: HTMLDivElement;
  let catASlotEl!: HTMLDivElement;
  let catBSlotEl!: HTMLDivElement;
  let canvasA!: HTMLCanvasElement;
  let canvasB!: HTMLCanvasElement;
  let barCanvas!: HTMLCanvasElement;
  let hoverTipEl!: HTMLDivElement;
  let sipPillEl!: HTMLDivElement;
  let sipPillTextEl!: HTMLSpanElement;
  let sipPillFillEl!: HTMLDivElement;
  let latteInterveneBtnEl!: HTMLButtonElement;
  let latteInterveneSubEl!: HTMLSpanElement;
  let latteInterveneFillEl!: HTMLSpanElement;
  let latteModalHostEl!: HTMLDivElement;

  let topDrinkPillEl!: HTMLSpanElement;
  let topPhasePillEl!: HTMLSpanElement;
  let topTrayPillEl!: HTMLSpanElement;
  let catARolePillEl!: HTMLDivElement;
  let catBRolePillEl!: HTMLDivElement;
  let catABubbleEl!: HTMLDivElement;
  let catBBubbleEl!: HTMLDivElement;

  let reviewCardEl!: HTMLDivElement;
  let reviewThumbCanvas!: HTMLCanvasElement;
  let reviewThumbCtx!: CanvasRenderingContext2D;
  let reviewKickerEl!: HTMLDivElement;
  let reviewStarsEl!: HTMLSpanElement;
  let reviewScoreEl!: HTMLSpanElement;
  let reviewStampEl!: HTMLDivElement;
  let reviewBreakdownEl!: HTMLDivElement;
  let reviewCommentEl!: HTMLDivElement;
  let reviewMetaEl!: HTMLSpanElement;

  let ratingPickerEl!: HTMLDivElement;
  let ratingTitleEl!: HTMLSpanElement;
  let ratingPickerSubEl!: HTMLSpanElement;
  let ratingPickerFillEl!: HTMLSpanElement;
  const rateTierBtns = new Map<number, HTMLButtonElement>();

  let phaseBadgeEl!: HTMLSpanElement;
  let paceBtnEl!: HTMLButtonElement;
  let progressFillEl!: HTMLDivElement;
  let ambientBtnEl!: HTMLButtonElement;
  let muteBtnEl!: HTMLButtonElement;
  let catASelectEl!: HTMLSelectElement;
  let catBSelectEl!: HTMLSelectElement;
  let todayCupsEl!: HTMLDivElement;
  let avgScoreEl!: HTMLDivElement;
  let trayCountEl!: HTMLDivElement;
  let logListEl!: HTMLDivElement;

  const drinkButtons = new Map<CafeDrinkId, HTMLButtonElement>();
  const stepButtons = new Map<Exclude<DuoCafePhase, 'idle_ready'>, HTMLButtonElement>();

  // State
  let breedA = 'black';
  let breedB = 'orange-tabby';
  let activeDrink: CafeDrinkSpec = getCafeDrinkSpec('paw_latte');
  let phase: DuoCafePhase = 'idle_ready';
  let phaseTime = 0;
  let paceScale = 1.0; // Default cozy 1x (~29s full brew); toggleable to 2x fast preview
  let phasePausedForStudio = false;
  let studioOpenedFromIdle = true;
  let demoCoPainterTimer: number | null = null;
  let demoCoPainterReadyTimer: number | null = null;

  // Sound state
  let ambientMode: CafeAmbientMode = 'off';
  let soundMuted = false;

  // Co-op brewing & shared half-and-half tasting trackers
  let pendingCustomArt: { canvas: HTMLCanvasElement; drewManually: boolean } | null = null;
  let serveTargetSlot = 1;
  let trayRotateCursor = 0;
  let serveLandedOnTray = false;
  let sippingSlotIdx = -1;
  let sipCueStep = 0;
  let reviewShownForSip = false;
  let pourDropCooldown = 0;
  let directTasteMode = false;
  let directTasteTime = 0;
  let directTasteSlotIdx = -1;

  // Live shared half-and-half sip snapshot (zero per-frame allocations)
  type SharedSipStage = 'none' | 'cat_b' | 'handoff' | 'cat_a' | 'return';
  let currentSipStage: SharedSipStage = 'none';
  const sipWorldPos = new THREE.Vector3();
  const catASipAnchorPos = FALLBACK_CAT_A_SIP_POS.clone();
  const catBSipAnchorPos = FALLBACK_CAT_B_SIP_POS.clone();
  const tmpCatMouth = new THREE.Vector3();
  const tmpCatPawL = new THREE.Vector3();
  const tmpCatPawR = new THREE.Vector3();
  const tmpCatProj = new THREE.Vector3();
  const tmpBarMouth = new THREE.Vector3();
  const tmpBarPawL = new THREE.Vector3();
  const tmpBarPawR = new THREE.Vector3();
  const tmpPillWorld = new THREE.Vector3();
  const tmpPropWorld = new THREE.Vector3();
  const tmpHoverTipWorld = new THREE.Vector3();
  const tmpCatUnproj = new THREE.Vector3();
  const tmpCatRayNdc = new THREE.Vector2();
  const catPawRaycaster = new THREE.Raycaster();

  // Vignette cooldown so native triggerWaveDemo / triggerCheerDemo is never clobbered by setDuoChoreoPose
  let catAVignetteCooldown = 0;

  // Stats & Unified 5-Tier Synced Dual Rating state (Wait for BOTH players, 5s timeout = unrated)
  const RATING_WAIT_TIMEOUT_MS = 5000;
  let todayCups = 1; // Slot 0 starts lush with 1 freshly prepped cup!
  let tastedCount = 0;
  let scoreSum = 0;
  const tastingLogs: TastingLogEntry[] = [];
  let ratingPickerOpen = false;
  let ratingPickerIsRerate = false;
  let localRatingPaws: number | null = null;
  let peerRatingPaws: number | null = null;
  let ratingRevealed = false;
  let ratingAutoDefaultedBothEmpty = false;
  let ratingWaitTimer: number | null = null;
  let ratingWaitDeadlineMs = 0;
  let ratingTimedOutPeerNoScore = false;
  let ratingTimedOutLocalNoScore = false;
  let ratingReactionTier: RatingTierId | null = null;
  let ratingReactionTimer = 0;
  let activeRatingContext: {
    drink: CafeDrinkSpec;
    customCanvas: HTMLCanvasElement | null;
    drewManually: boolean;
    logId: number | null;
    prevScore: number;
  } | null = null;

  // Strictly incremental animation phase accumulators (ZERO Math.sin(elapsed * dynamicFreq)!)
  let idleBreathPhase = 0;
  let workRhythmPhase = 0;
  let wristWigglePhase = 0;
  let sipGulpPhase = 0;
  let sipVfxCooldown = 0;

  // Lifecycle handles
  let mountGen = 0;
  let stageReady = false;
  let exitScheduled = false;
  let initRafId = 0;
  let initTimerId: number | null = null;
  const pendingRelays: Record<string, unknown>[] = [];
  let rafId = 0;
  let lastFrameTs = 0;
  let resizeObserver: ResizeObserver | null = null;
  const activeTimers = new Set<number>();
  let bubbleTimerA: number | null = null;
  let bubbleTimerB: number | null = null;

  // High-frequency latte relay throttles (cursor <= 22 Hz / >= 45ms; stroke chunks <= 25 Hz / >= 40ms & compact)
  const LATTE_CURSOR_MIN_INTERVAL_MS = 48;
  const LATTE_STROKE_MIN_INTERVAL_MS = 42;
  const LATTE_STROKE_MAX_COORDS = 32; // 16 points max per compact packet
  let lastLatteCursorSentAtMs = 0;
  let lastLatteCursorSent: { x: number; y: number; b: 'c' | 'f'; d: 0 | 1; c?: string } | null = null;
  let pendingLatteCursor: { x: number; y: number; b: 'c' | 'f'; d: 0 | 1; c?: string } | null = null;
  let latteCursorFlushTimer: number | null = null;

  let lastLatteStrokeSentAtMs = 0;
  const latteStrokeQueue: Array<{ b: 'c' | 'f'; pts: number[]; color?: string; strokeId?: string }> = [];
  let latteStrokeFlushTimer: number | null = null;
  let liveStudioPreviewCanvas: HTMLCanvasElement | null = null;
  let liveStudioSyncTimer: number | null = null;

  function releaseLiveStudioPreviewCanvas(): void {
    if (liveStudioSyncTimer !== null) {
      window.clearTimeout(liveStudioSyncTimer);
      liveStudioSyncTimer = null;
    }
    if (liveStudioPreviewCanvas) {
      releaseCanvas(liveStudioPreviewCanvas);
      liveStudioPreviewCanvas = null;
    }
  }

  function syncLiveStudioArtTo3DCup(immediate = false): void {
    if (!mounted || disposed || !bar3d || !latteStudio?.isOpen()) return;
    const run = () => {
      liveStudioSyncTimer = null;
      if (!mounted || disposed || !bar3d || !latteStudio?.isOpen()) return;
      const nextCanvas = latteStudio.exportCurrentArtCanvas();
      if (!nextCanvas) return;
      const prevPreview = liveStudioPreviewCanvas;
      bar3d.setActiveDrinkVisuals(activeDrink, nextCanvas);
      liveStudioPreviewCanvas = nextCanvas;
      if (prevPreview && prevPreview !== nextCanvas) {
        releaseCanvas(prevPreview);
      }
    };
    if (immediate) {
      if (liveStudioSyncTimer !== null) {
        window.clearTimeout(liveStudioSyncTimer);
        liveStudioSyncTimer = null;
      }
      run();
      return;
    }
    if (liveStudioSyncTimer === null) {
      liveStudioSyncTimer = window.setTimeout(run, 160);
    }
  }

  function clearPendingCustomArt(): void {
    if (pendingCustomArt) {
      releaseCanvas(pendingCustomArt.canvas);
      pendingCustomArt = null;
    }
  }

  function setPendingCustomArt(canvas: HTMLCanvasElement | null, drewManually: boolean): void {
    const prevCanvas = pendingCustomArt?.canvas ?? null;
    if (prevCanvas && prevCanvas !== canvas) {
      releaseCanvas(prevCanvas);
    }
    pendingCustomArt = canvas ? { canvas, drewManually } : null;
  }

  function clearPendingLatteRelayQueues(): void {
    if (latteCursorFlushTimer !== null) {
      window.clearTimeout(latteCursorFlushTimer);
      latteCursorFlushTimer = null;
    }
    if (latteStrokeFlushTimer !== null) {
      window.clearTimeout(latteStrokeFlushTimer);
      latteStrokeFlushTimer = null;
    }
    pendingLatteCursor = null;
    lastLatteCursorSent = null;
    lastLatteCursorSentAtMs = 0;
    latteStrokeQueue.length = 0;
    lastLatteStrokeSentAtMs = 0;
  }

  function sendLatteCursorThrottled(cursor: LattePeerCursor | null): void {
    if (!mounted || disposed || !desktopCfg?.sendRelay) return;
    if (!cursor) {
      if (latteCursorFlushTimer !== null) {
        window.clearTimeout(latteCursorFlushTimer);
        latteCursorFlushTimer = null;
      }
      pendingLatteCursor = null;
      if (lastLatteCursorSent !== null) {
        lastLatteCursorSent = null;
        lastLatteCursorSentAtMs = performance.now();
        desktopCfg.sendRelay({ t: 'v_cafe_latte_cursor', clear: 1 });
      }
      return;
    }

    const cleanColor =
      typeof cursor.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(cursor.color.trim())
        ? cursor.color.trim().toLowerCase()
        : undefined;
    const next: { x: number; y: number; b: 'c' | 'f'; d: 0 | 1; c?: string } = {
      x: Math.round(clamp(cursor.x, 0, 1) * 1000) / 1000,
      y: Math.round(clamp(cursor.y, 0, 1) * 1000) / 1000,
      b: cursor.brush === 'cocoa' ? 'c' : 'f',
      d: cursor.drawing ? 1 : 0,
      ...(cleanColor ? { c: cleanColor } : {}),
    };

    if (
      !pendingLatteCursor &&
      lastLatteCursorSent &&
      lastLatteCursorSent.x === next.x &&
      lastLatteCursorSent.y === next.y &&
      lastLatteCursorSent.b === next.b &&
      lastLatteCursorSent.d === next.d &&
      lastLatteCursorSent.c === next.c
    ) {
      return;
    }

    const now = performance.now();
    const waitMs = LATTE_CURSOR_MIN_INTERVAL_MS - (now - lastLatteCursorSentAtMs);
    if (waitMs <= 0) {
      if (latteCursorFlushTimer !== null) {
        window.clearTimeout(latteCursorFlushTimer);
        latteCursorFlushTimer = null;
      }
      pendingLatteCursor = null;
      lastLatteCursorSent = next;
      lastLatteCursorSentAtMs = now;
      desktopCfg.sendRelay({
        t: 'v_cafe_latte_cursor',
        x: next.x,
        y: next.y,
        b: next.b,
        d: next.d,
        ...(next.c ? { c: next.c } : {}),
      });
      return;
    }

    pendingLatteCursor = next;
    if (latteCursorFlushTimer === null) {
      latteCursorFlushTimer = window.setTimeout(() => {
        latteCursorFlushTimer = null;
        const p = pendingLatteCursor;
        pendingLatteCursor = null;
        if (!p || !mounted || disposed || !desktopCfg?.sendRelay) return;
        lastLatteCursorSent = p;
        lastLatteCursorSentAtMs = performance.now();
        desktopCfg.sendRelay({
          t: 'v_cafe_latte_cursor',
          x: p.x,
          y: p.y,
          b: p.b,
          d: p.d,
          ...(p.c ? { c: p.c } : {}),
        });
      }, Math.ceil(waitMs));
    }
  }

  function emitLatteStrokeChunk(chunk: {
    b: 'c' | 'f';
    pts: number[];
    color?: string;
    strokeId?: string;
  }): void {
    desktopCfg?.sendRelay?.({
      t: 'v_cafe_latte_stroke',
      b: chunk.b,
      pts: chunk.pts,
      ...(chunk.color ? { color: chunk.color } : {}),
      ...(chunk.strokeId ? { strokeId: chunk.strokeId } : {}),
    });
  }

  function drainLatteStrokeQueue(): void {
    if (latteStrokeFlushTimer !== null) {
      window.clearTimeout(latteStrokeFlushTimer);
      latteStrokeFlushTimer = null;
    }
    if (!mounted || disposed || !desktopCfg?.sendRelay || latteStrokeQueue.length === 0) {
      if (!mounted || disposed) latteStrokeQueue.length = 0;
      return;
    }
    const now = performance.now();
    const waitMs = LATTE_STROKE_MIN_INTERVAL_MS - (now - lastLatteStrokeSentAtMs);
    if (waitMs > 0) {
      latteStrokeFlushTimer = window.setTimeout(drainLatteStrokeQueue, Math.ceil(waitMs));
      return;
    }
    const chunk = latteStrokeQueue.shift();
    if (!chunk) return;
    lastLatteStrokeSentAtMs = now;
    emitLatteStrokeChunk(chunk);
    if (latteStrokeQueue.length > 0) {
      latteStrokeFlushTimer = window.setTimeout(drainLatteStrokeQueue, LATTE_STROKE_MIN_INTERVAL_MS);
    }
  }

  function flushAllLatteStrokesNow(): void {
    if (latteStrokeFlushTimer !== null) {
      window.clearTimeout(latteStrokeFlushTimer);
      latteStrokeFlushTimer = null;
    }
    if (!mounted || disposed || !desktopCfg?.sendRelay) {
      latteStrokeQueue.length = 0;
      return;
    }
    while (latteStrokeQueue.length > 0) {
      const chunk = latteStrokeQueue.shift();
      if (!chunk) break;
      lastLatteStrokeSentAtMs = performance.now();
      emitLatteStrokeChunk(chunk);
    }
  }

  function sendLatteUndoStroke(strokeId: string): void {
    if (!mounted || disposed || !desktopCfg?.sendRelay) return;
    // Drop unsent chunks belonging to the undone stroke, then flush earlier strokes before sending undo!
    if (strokeId) {
      for (let i = latteStrokeQueue.length - 1; i >= 0; i--) {
        if (latteStrokeQueue[i].strokeId === strokeId) {
          latteStrokeQueue.splice(i, 1);
        }
      }
    }
    flushAllLatteStrokesNow();
    desktopCfg.sendRelay({
      t: 'v_cafe_latte_undo',
      strokeId,
    });
  }

  function queueLatteStrokeThrottled(
    brush: LatteBrushMode,
    rawPts: number[],
    color?: string,
    strokeId?: string,
  ): void {
    if (!mounted || disposed || !desktopCfg?.sendRelay || rawPts.length < 2) return;
    const b: 'c' | 'f' = brush === 'cocoa' ? 'c' : 'f';
    const cleanColor =
      typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim())
        ? color.trim().toLowerCase()
        : undefined;
    const cleanStrokeId =
      typeof strokeId === 'string' && strokeId.trim() ? strokeId.trim() : undefined;

    // Compact consecutive near-duplicate coordinates while preserving exact stroke endpoints
    const clean: number[] = [];
    for (let i = 0; i + 1 < rawPts.length; i += 2) {
      const x = Math.round(clamp(rawPts[i], 0, 1) * 1000) / 1000;
      const y = Math.round(clamp(rawPts[i + 1], 0, 1) * 1000) / 1000;
      const isLast = i + 2 >= rawPts.length;
      if (clean.length >= 2 && !isLast) {
        const px = clean[clean.length - 2];
        const py = clean[clean.length - 1];
        if (Math.hypot(x - px, y - py) < 0.002) continue;
      }
      clean.push(x, y);
    }
    if (clean.length < 2) return;

    // Split into compact chunks of at most LATTE_STROKE_MAX_COORDS (preserving polyline continuity)
    let offset = 0;
    while (offset < clean.length) {
      let piece: number[];
      if (offset === 0) {
        piece = clean.slice(0, LATTE_STROKE_MAX_COORDS);
        offset = piece.length;
      } else {
        // Overlap previous endpoint so polyline stays 100% continuous across chunks
        const overlapStart = offset - 2;
        piece = clean.slice(overlapStart, overlapStart + LATTE_STROKE_MAX_COORDS);
        offset = overlapStart + piece.length;
      }
      if (piece.length < 2) break;

      const lastEntry = latteStrokeQueue.length > 0 ? latteStrokeQueue[latteStrokeQueue.length - 1] : null;
      const canMergeContiguous =
        lastEntry !== null &&
        lastEntry.b === b &&
        lastEntry.color === cleanColor &&
        lastEntry.strokeId === cleanStrokeId &&
        piece.length >= 4 &&
        lastEntry.pts.length + (piece.length - 2) <= LATTE_STROKE_MAX_COORDS &&
        Math.abs(lastEntry.pts[lastEntry.pts.length - 2] - piece[0]) <= 0.0015 &&
        Math.abs(lastEntry.pts[lastEntry.pts.length - 1] - piece[1]) <= 0.0015;

      if (canMergeContiguous && lastEntry) {
        for (let k = 2; k < piece.length; k++) {
          lastEntry.pts.push(piece[k]);
        }
      } else {
        latteStrokeQueue.push({
          b,
          pts: piece,
          ...(cleanColor ? { color: cleanColor } : {}),
          ...(cleanStrokeId ? { strokeId: cleanStrokeId } : {}),
        });
      }
    }

    drainLatteStrokeQueue();
  }

  function waitAfterPaint(gen: number): Promise<boolean> {
    return new Promise((resolve) => {
      initRafId = window.requestAnimationFrame(() => {
        initRafId = 0;
        if (!mounted || disposed || exitScheduled || gen !== mountGen) {
          resolve(false);
          return;
        }
        initTimerId = window.setTimeout(() => {
          initTimerId = null;
          resolve(mounted && !disposed && !exitScheduled && gen === mountGen);
        }, 0);
      });
    });
  }

  function scheduleTimer(fn: () => void, ms: number): number {
    const id = window.setTimeout(() => {
      activeTimers.delete(id);
      if (!disposed) fn();
    }, ms);
    activeTimers.add(id);
    return id;
  }

  function clearAllTimers(): void {
    for (const id of activeTimers) window.clearTimeout(id);
    activeTimers.clear();
    bubbleTimerA = null;
    bubbleTimerB = null;
  }

  function syncAudioVolume(): void {
    if (!audio) return;
    try {
      const vol = desktopCfg?.getSoundVolume ? desktopCfg.getSoundVolume() : 0.72;
      const muted = desktopCfg?.isSoundMuted ? Boolean(desktopCfg.isSoundMuted()) || soundMuted : soundMuted;
      audio.setVolume(vol, muted);
    } catch {
      // ignore autoplay restriction
    }
  }

  function showBubble(
    who: 'a' | 'b',
    text: string,
    durationMs = 3400,
    tone: 'default' | 'sweet' | 'proud' = 'default',
  ): void {
    if (disposed || !mounted || desktopCfg) return;
    const el = who === 'a' ? catABubbleEl : catBBubbleEl;
    const prev = who === 'a' ? bubbleTimerA : bubbleTimerB;
    if (prev !== null) {
      window.clearTimeout(prev);
      activeTimers.delete(prev);
    }
    el.textContent = text;
    el.classList.remove('tone-sweet', 'tone-proud');
    if (tone === 'sweet') el.classList.add('tone-sweet');
    if (tone === 'proud') el.classList.add('tone-proud');
    el.classList.add('is-visible');

    const tid = scheduleTimer(() => {
      el.classList.remove('is-visible');
      if (who === 'a') bubbleTimerA = null;
      else bubbleTimerB = null;
    }, durationMs);
    if (who === 'a') bubbleTimerA = tid;
    else bubbleTimerB = tid;
  }

  function spawnCatFx(
    cat: KuroCatEngine3D | null,
    kind: 'heart' | 'sparkle',
    count = 2,
  ): void {
    if (!cat) return;
    const h = cat.getDuoHeadWorldPos();
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      cat.spawnDuoFx(
        kind,
        {
          x: h.x + side * (0.16 + Math.random() * 0.14),
          y: h.y + 0.34 + Math.random() * 0.14,
          z: h.z + 0.22,
        },
        {
          x: side * (0.06 + Math.random() * 0.08),
          y: 0.38 + Math.random() * 0.14,
          z: 0.04,
        },
        kind === 'heart' ? 0.28 : 0.24,
        1.25 + Math.random() * 0.25,
      );
    }
  }

  function triggerCatAVignette(kind: 'wave' | 'cheer'): void {
    if (!catA) return;
    catA.setDuoChoreoPose(null);
    catAVignetteCooldown = 2.35;
    if (kind === 'wave') {
      catA.triggerWaveDemo();
    } else {
      catA.triggerCheerDemo();
      spawnCatFx(catA, 'sparkle', 3);
    }
  }

  function getStationDisplayName(station: 'a' | 'b'): string {
    const custom = (station === 'a' ? desktopNameA : desktopNameB).trim();
    if (custom) return custom;
    const app = station === 'a' ? desktopAppA : desktopAppB;
    const tagName = app?.nameTag?.name?.trim();
    if (tagName) return tagName;
    const skinName = app?.skin?.name?.trim();
    if (skinName) return skinName;
    return getBreedShortName(station === 'a' ? breedA : breedB);
  }

  function getLocalPlayerName(): string {
    if (desktopCfg) {
      return stationsSwapped ? getStationDisplayName('b') : getStationDisplayName('a');
    }
    return getStationDisplayName('a');
  }

  function getPeerPlayerName(): string {
    if (desktopCfg) {
      return stationsSwapped ? getStationDisplayName('a') : getStationDisplayName('b');
    }
    return getStationDisplayName('b');
  }

  function clearRatingWaitTimer(): void {
    if (ratingWaitTimer !== null) {
      window.clearTimeout(ratingWaitTimer);
      ratingWaitTimer = null;
    }
    ratingWaitDeadlineMs = 0;
    ratingPickerEl?.classList.remove('is-peer-waiting', 'is-local-waiting');
  }

  function getRatingWaitRemainingMs(): number {
    if (ratingWaitTimer === null || ratingWaitDeadlineMs <= 0) return 0;
    return Math.max(0, ratingWaitDeadlineMs - performance.now());
  }

  function ensureActiveRatingContextForCurrentCup(): boolean {
    if (activeRatingContext) return true;
    const slotIdx = directTasteMode
      ? directTasteSlotIdx
      : serveLandedOnTray
        ? sippingSlotIdx >= 0
          ? sippingSlotIdx
          : serveTargetSlot
        : -1;
    const slot =
      (directTasteMode || serveLandedOnTray) && bar3d && slotIdx >= 0
        ? bar3d.traySlots[slotIdx]
        : null;
    const drink = slot?.drink ?? activeDrink;
    const srcCanvas = slot?.customArtCanvas ?? pendingCustomArt?.canvas ?? null;
    const drewManually = Boolean(slot?.drewManually ?? pendingCustomArt?.drewManually);
    activeRatingContext = {
      drink,
      customCanvas: srcCanvas ? cloneCanvasSnapshot(srcCanvas, 112) : null,
      drewManually,
      logId: null,
      prevScore: 0,
    };
    return true;
  }

  function resetRoundRatingState(): void {
    clearRatingWaitTimer();
    ratingPickerIsRerate = false;
    localRatingPaws = null;
    peerRatingPaws = null;
    ratingRevealed = false;
    ratingAutoDefaultedBothEmpty = false;
    ratingTimedOutPeerNoScore = false;
    ratingTimedOutLocalNoScore = false;
    if (activeRatingContext?.customCanvas) {
      releaseCanvas(activeRatingContext.customCanvas);
      activeRatingContext.customCanvas = null;
    }
    activeRatingContext = null;
    for (const btn of rateTierBtns.values()) {
      btn.classList.remove('is-selected');
    }
  }

  function startRatingWaitTimer(): void {
    if (!isLivePeerCoop() || ratingRevealed) return;
    // Keep the original 5000ms deadline anchored to the FIRST player's submission!
    if (ratingWaitTimer !== null) return;
    ratingWaitDeadlineMs = performance.now() + RATING_WAIT_TIMEOUT_MS;
    ratingWaitTimer = window.setTimeout(() => {
      ratingWaitTimer = null;
      ratingWaitDeadlineMs = 0;
      if (disposed || !mounted || ratingRevealed) return;
      if (!ensureActiveRatingContextForCurrentCup()) return;
      if (localRatingPaws !== null && peerRatingPaws === null) {
        ratingTimedOutPeerNoScore = true;
        ratingTimedOutLocalNoScore = false;
      } else if (peerRatingPaws !== null && localRatingPaws === null) {
        ratingTimedOutLocalNoScore = true;
        ratingTimedOutPeerNoScore = false;
      }
      finalizeDualRating(true);
    }, RATING_WAIT_TIMEOUT_MS);
  }

  function updateRatingPickerVisuals(isRerate = ratingPickerIsRerate): void {
    for (const [paws, btn] of rateTierBtns.entries()) {
      btn.classList.toggle('is-selected', localRatingPaws === paws);
    }
    if (!ratingTitleEl) return;
    if (!isLivePeerCoop()) {
      ratingPickerEl?.classList.remove('is-peer-waiting', 'is-local-waiting');
      ratingTitleEl.textContent = '🐾 好友试喝评分 · 给搭档盖章（1~5 爪）';
      return;
    }
    const peerName = getPeerPlayerName();
    if (isRerate || ratingRevealed) {
      ratingPickerEl?.classList.remove('is-peer-waiting', 'is-local-waiting');
      if (peerRatingPaws !== null) {
        ratingTitleEl.textContent = `🐾 改评 · ${peerName} 已评 ${peerRatingPaws} 爪（取两人均分）`;
      } else {
        ratingTitleEl.textContent = '🐾 改评 · 重新给这杯打分（1~5 爪）';
      }
      return;
    }

    const remMs = getRatingWaitRemainingMs();
    const remSec = Math.max(
      1,
      Math.ceil((remMs > 0 ? remMs : RATING_WAIT_TIMEOUT_MS) / 1000),
    );
    const remPct =
      ratingWaitTimer !== null
        ? clamp((remMs / RATING_WAIT_TIMEOUT_MS) * 100, 0, 100)
        : 100;

    if (localRatingPaws !== null && peerRatingPaws === null) {
      ratingTitleEl.textContent = `✓ 你已评 ${localRatingPaws} 爪 · 等待 ${peerName} 评分… (${remSec}s)`;
      if (ratingPickerSubEl) ratingPickerSubEl.textContent = `${remSec}s 超时默认不评`;
      if (ratingPickerFillEl) ratingPickerFillEl.style.width = `${remPct.toFixed(1)}%`;
      ratingPickerEl?.classList.add('is-local-waiting');
      ratingPickerEl?.classList.remove('is-peer-waiting');
    } else if (peerRatingPaws !== null && localRatingPaws === null) {
      // Do NOT reveal peer's score before simultaneous reveal / 5s timeout!
      ratingTitleEl.textContent = `✨ ${peerName} 已评分！请在 ${remSec}s 内评分（超时默认不评分）`;
      if (ratingPickerSubEl) ratingPickerSubEl.textContent = `剩余 ${remSec}s`;
      if (ratingPickerFillEl) ratingPickerFillEl.style.width = `${remPct.toFixed(1)}%`;
      ratingPickerEl?.classList.add('is-peer-waiting');
      ratingPickerEl?.classList.remove('is-local-waiting');
    } else {
      ratingTitleEl.textContent = '🐾 双人试喝评分（双方评完一起揭晓 · 1~5 爪）';
      ratingPickerEl?.classList.remove('is-peer-waiting', 'is-local-waiting');
    }
  }

  function hideReviewCard(): void {
    reviewCardEl.classList.remove('is-visible');
    arenaEl?.classList.remove('has-review');
  }

  function closeFriendRatingPicker(): void {
    ratingPickerOpen = false;
    ratingPickerIsRerate = false;
    ratingPickerEl?.classList.remove('is-visible', 'is-peer-waiting', 'is-local-waiting');
    arenaEl?.classList.remove('has-rate-picker');
  }

  function openFriendRatingPicker(
    drink: CafeDrinkSpec,
    customCanvas: HTMLCanvasElement | null,
    drewManually: boolean,
    existingLogId: number | null = null,
    existingScore = 0,
    isRerate = false,
  ): void {
    hideReviewCard();
    ratingPickerIsRerate = isRerate;
    if (!isRerate) {
      localRatingPaws = null;
      ratingRevealed = false;
      ratingAutoDefaultedBothEmpty = false;
      ratingTimedOutPeerNoScore = false;
      ratingTimedOutLocalNoScore = false;
      // Preserve peerRatingPaws + active 5s timer if peer rated slightly ahead of local sip cue!
    }
    const prevCanvas = activeRatingContext?.customCanvas ?? null;
    const nextCanvas =
      customCanvas === prevCanvas
        ? prevCanvas
        : customCanvas
          ? cloneCanvasSnapshot(customCanvas, 112)
          : null;
    if (prevCanvas && prevCanvas !== nextCanvas) {
      releaseCanvas(prevCanvas);
    }
    activeRatingContext = {
      drink,
      customCanvas: nextCanvas,
      drewManually,
      logId: existingLogId,
      prevScore: existingScore,
    };
    updateRatingPickerVisuals(isRerate);
    ratingPickerOpen = true;
    ratingPickerEl.classList.add('is-visible');
    arenaEl?.classList.add('has-rate-picker');
  }

  function drawReviewThumb(drink: CafeDrinkSpec, customCanvas: HTMLCanvasElement | null): void {
    const ctx = reviewThumbCtx;
    const s = 112;
    ctx.clearRect(0, 0, s, s);
    ctx.save();
    ctx.beginPath();
    ctx.arc(s * 0.5, s * 0.5, s * 0.5, 0, TAU);
    ctx.clip();

    if (customCanvas) {
      ctx.drawImage(customCanvas, 0, 0, s, s);
    } else if (drink.latteArt) {
      drawSignatureLatteArt(ctx, s, drink.latteArt, {
        liquidHex: drink.liquidHex,
        foamHex: drink.foamHex,
        progress: 1,
        includeBaseDisc: true,
      });
    } else {
      const bg = ctx.createRadialGradient(s * 0.5, s * 0.45, 6, s * 0.5, s * 0.5, s * 0.5);
      bg.addColorStop(0, drink.foamHex);
      bg.addColorStop(0.55, drink.liquidHex);
      bg.addColorStop(1, '#361c0d');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, s, s);
      ctx.font = '44px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(drink.emoji, s * 0.5, s * 0.52);
    }
    ctx.restore();
  }

  function applyRatingCardPresentation(opts: {
    tier: FriendRatingTierSpec;
    kickerText: string;
    starsCount: number;
    scoreStr: string;
    numericScore: number;
    breakdownText: string | null;
  }): void {
    const ctx = activeRatingContext;
    if (!ctx) return;

    const { tier, kickerText, starsCount, scoreStr, numericScore, breakdownText } = opts;
    const { drink, customCanvas, drewManually } = ctx;
    const isCustom = Boolean(customCanvas && drewManually);
    drawReviewThumb(drink, customCanvas);

    const stationAName = getStationDisplayName('a');
    const stationBName = getStationDisplayName('b');
    const artLabel = isCustom
      ? '🎨 手绘拉花定制'
      : drink.latteArtZh
        ? `${drink.latteArtZh}拉花`
        : drink.zhNote;

    reviewCardEl.classList.remove('tier-dark', 'tier-abstract', 'tier-good', 'tier-fish', 'tier-michelin');
    reviewCardEl.classList.add(tier.themeClass);

    reviewKickerEl.textContent = kickerText;
    reviewStarsEl.textContent = '🐾'.repeat(clamp(Math.round(starsCount), 1, 5));
    reviewScoreEl.textContent = `${scoreStr}/10`;
    reviewStampEl.textContent = tier.stamp;
    if (breakdownText) {
      reviewBreakdownEl.textContent = breakdownText;
      reviewBreakdownEl.classList.remove('hidden');
    } else {
      reviewBreakdownEl.textContent = '';
      reviewBreakdownEl.classList.add('hidden');
    }
    reviewCommentEl.textContent = `“${tier.comment}”`;
    reviewMetaEl.textContent = `${drink.emoji} ${drink.zhName}（${artLabel}）· 萃取 ${stationAName} × 拉花 ${stationBName}`;

    reviewCardEl.classList.add('is-visible');
    arenaEl?.classList.add('has-review');

    if (ctx.logId !== null) {
      // Re-rating the same cup: update existing entry & scoreSum cleanly without double-counting!
      scoreSum = Math.max(0, scoreSum - ctx.prevScore + numericScore);
      const entry = tastingLogs.find((item) => item.id === ctx.logId);
      if (entry) {
        entry.score = scoreStr;
        entry.stampEmoji = tier.emoji;
      }
      ctx.prevScore = numericScore;
    } else {
      tastedCount += 1;
      scoreSum += numericScore;
      ctx.logId = tastedCount;
      ctx.prevScore = numericScore;
      tastingLogs.unshift({
        id: tastedCount,
        emoji: isCustom ? '🎨' : drink.emoji,
        stampEmoji: tier.emoji,
        zhName: drink.zhName,
        score: scoreStr,
        customArt: isCustom,
        time: nowHHMM(),
      });
      if (tastingLogs.length > 6) tastingLogs.pop();
    }
    renderStatsPanel();

    // Live 3D cat physical & emotional reactions per tier!
    ratingReactionTier = tier.id;
    ratingReactionTimer = 3.8;

    if (tier.id === 'dark_cuisine') {
      audio?.playPourDrop();
      catB?.kickDuoImpulse(0.20, 0.14, 0, 0.16);
      catA?.kickDuoImpulse(0.14, 0.08, -0.10, 0);
      showBubble('b', tier.bubbleB, 4200, 'default');
      scheduleTimer(() => {
        if (!disposed) showBubble('a', tier.bubbleA, 3800, 'sweet');
      }, 320);
    } else if (tier.id === 'abstract_art') {
      audio?.playPourDrop();
      catB?.kickDuoImpulse(-0.08, 0, 0.08, 0.10);
      showBubble('b', tier.bubbleB, 4000, 'default');
      scheduleTimer(() => {
        if (!disposed) showBubble('a', tier.bubbleA, 3600, 'proud');
      }, 320);
    } else if (tier.id === 'michelin_3paw') {
      audio?.playServeBell();
      audio?.playPetPurr();
      catA?.kickDuoImpulse(-0.18, -0.06, 0.10, 0);
      catB?.kickDuoImpulse(-0.18, -0.06, -0.10, 0);
      spawnCatFx(catA, 'heart', 3);
      spawnCatFx(catA, 'sparkle', 3);
      spawnCatFx(catB, 'heart', 3);
      spawnCatFx(catB, 'sparkle', 3);
      showBubble('b', tier.bubbleB, 4200, 'sweet');
      scheduleTimer(() => {
        if (!disposed) showBubble('a', tier.bubbleA, 3800, 'proud');
      }, 320);
    } else {
      audio?.playPetPurr();
      spawnCatFx(catB, 'heart', 2);
      spawnCatFx(catA, 'sparkle', 2);
      showBubble('b', tier.bubbleB, 4000, 'sweet');
      scheduleTimer(() => {
        if (!disposed) showBubble('a', tier.bubbleA, 3600, 'proud');
      }, 320);
    }
  }

  function finalizeDualRating(fromTimeout = false): void {
    const ctx = activeRatingContext;
    if (!ctx) return;
    clearRatingWaitTimer();
    ratingRevealed = true;
    ratingPickerIsRerate = false;
    closeFriendRatingPicker();
    reviewShownForSip = true;

    const myName = getLocalPlayerName();
    const peerName = getPeerPlayerName();
    const myPaws = localRatingPaws;
    const peerPaws = peerRatingPaws;

    if (myPaws !== null && peerPaws !== null) {
      ratingAutoDefaultedBothEmpty = false;
      ratingTimedOutPeerNoScore = false;
      ratingTimedOutLocalNoScore = false;
      const avgPaws = (myPaws + peerPaws) / 2;
      const avgScore10 = avgPaws * 2;
      const tier = getTierByPaws(avgPaws);
      const scoreStr = avgScore10.toFixed(1);
      applyRatingCardPresentation({
        tier,
        kickerText: `${tier.emoji} 双人评定均分 (${avgPaws.toFixed(1)}/5 爪) · ${myName} × ${peerName}`,
        starsCount: Math.round(avgPaws),
        scoreStr,
        numericScore: avgScore10,
        breakdownText: `${myName} ${myPaws}爪 + ${peerName} ${peerPaws}爪 → 均分 ${scoreStr}/10`,
      });
      return;
    }

    if (myPaws !== null && peerPaws === null) {
      ratingAutoDefaultedBothEmpty = false;
      if (fromTimeout) {
        ratingTimedOutPeerNoScore = true;
      }
      const score10 = myPaws * 2;
      const tier = getTierByPaws(myPaws);
      const scoreStr = score10.toFixed(1);
      const unratedLabel = ratingTimedOutPeerNoScore ? '未评分（超时）' : '未评分';
      applyRatingCardPresentation({
        tier,
        kickerText: `${tier.emoji} 双人评定 (${myPaws.toFixed(1)}/5 爪) · ${myName} × ${peerName}`,
        starsCount: myPaws,
        scoreStr,
        numericScore: score10,
        breakdownText: `${myName} ${myPaws}爪 · ${peerName} ${unratedLabel} → ${scoreStr}/10`,
      });
      return;
    }

    if (peerPaws !== null && myPaws === null) {
      ratingAutoDefaultedBothEmpty = false;
      if (fromTimeout) {
        ratingTimedOutLocalNoScore = true;
      }
      const score10 = peerPaws * 2;
      const tier = getTierByPaws(peerPaws);
      const scoreStr = score10.toFixed(1);
      const unratedLabel = ratingTimedOutLocalNoScore ? '未评分（超时）' : '未评分';
      applyRatingCardPresentation({
        tier,
        kickerText: `${tier.emoji} 双人评定 (${peerPaws.toFixed(1)}/5 爪) · ${myName} × ${peerName}`,
        starsCount: peerPaws,
        scoreStr,
        numericScore: score10,
        breakdownText: `${peerName} ${peerPaws}爪 · ${myName} ${unratedLabel} → ${scoreStr}/10`,
      });
      return;
    }

    // Neither player rated before tasting countdown expired: default 5.0 paws (10.0/10)
    ratingAutoDefaultedBothEmpty = true;
    const tier = getTierByPaws(5);
    applyRatingCardPresentation({
      tier,
      kickerText: `${tier.emoji} 双人评定均分 (5.0/5 爪) · ${myName} × ${peerName}（自动默认）`,
      starsCount: 5,
      scoreStr: '10.0',
      numericScore: 10.0,
      breakdownText: '双方均未手动评分 · 默认满分 10.0/10',
    });
  }

  function handlePeerRatingSubmitted(peerPaws: number, fallbackTierId: RatingTierId): void {
    const cleanPaws = clamp(Math.round(peerPaws), 1, 5);
    if (!isLivePeerCoop()) {
      submitFriendRating(fallbackTierId, false, true);
      return;
    }
    peerRatingPaws = cleanPaws;
    ratingTimedOutPeerNoScore = false;

    // Clock-skew guard: if local auto-defaulted when BOTH were empty moments before peer clicked,
    // cleanly re-open the 5s rating prompt so both clients stay 100% synced!
    if (ratingRevealed && ratingAutoDefaultedBothEmpty && localRatingPaws === null && activeRatingContext) {
      ratingRevealed = false;
      ratingAutoDefaultedBothEmpty = false;
      reviewShownForSip = false;
      hideReviewCard();
      startRatingWaitTimer();
      openFriendRatingPicker(
        activeRatingContext.drink,
        activeRatingContext.customCanvas,
        activeRatingContext.drewManually,
        activeRatingContext.logId,
        activeRatingContext.prevScore,
        false,
      );
      return;
    }

    if (ratingRevealed) {
      if (!activeRatingContext) return;
      if (ratingPickerOpen) {
        updateRatingPickerVisuals(true);
      } else {
        finalizeDualRating(false);
      }
      return;
    }

    if (localRatingPaws !== null) {
      // BOTH players have now rated: cancel 5s wait timer immediately & reveal together!
      ensureActiveRatingContextForCurrentCup();
      finalizeDualRating(false);
      return;
    }

    // Peer rated first while local hasn't rated yet: do NOT reveal peer's score; start 5s countdown!
    startRatingWaitTimer();
    if (!ratingPickerOpen && (activeRatingContext || phase === 'serve_and_taste' || directTasteMode)) {
      ensureActiveRatingContextForCurrentCup();
      if (activeRatingContext) {
        openFriendRatingPicker(
          activeRatingContext.drink,
          activeRatingContext.customCanvas,
          activeRatingContext.drewManually,
          activeRatingContext.logId,
          activeRatingContext.prevScore,
          false,
        );
        return;
      }
    }
    updateRatingPickerVisuals(false);
  }

  function submitFriendRating(tierId: RatingTierId, isAuto = false, fromRemote = false): void {
    const ctx = activeRatingContext;
    if (!ctx) return;

    const tier = getFriendRatingTier(tierId);

    if (isLivePeerCoop() && !fromRemote) {
      if (isAuto) {
        if (localRatingPaws !== null || peerRatingPaws !== null || ratingWaitTimer !== null) {
          return;
        }
        finalizeDualRating(true);
        return;
      }
      localRatingPaws = tier.paws;
      ratingTimedOutLocalNoScore = false;
      desktopCfg?.sendRelay?.({
        t: 'v_cafe_rate',
        tierId: tier.id,
        paws: tier.paws,
      });

      if (ratingRevealed) {
        // Re-rating after card was already revealed: update card immediately & synced to peer!
        finalizeDualRating(false);
        return;
      }
      if (peerRatingPaws !== null) {
        // BOTH players have now rated: cancel 5s wait timer & reveal together immediately!
        finalizeDualRating(false);
        return;
      }
      // Local rated first while peer hasn't rated yet: keep picker open & start 5s wait timer!
      startRatingWaitTimer();
      updateRatingPickerVisuals(false);
      return;
    }

    ratingRevealed = true;
    closeFriendRatingPicker();
    reviewShownForSip = true;
    const stationAName = getStationDisplayName('a');
    const stationBName = getStationDisplayName('b');
    const numericScore = Number.parseFloat(tier.score) || 9.2;
    applyRatingCardPresentation({
      tier,
      kickerText: `${tier.emoji} 好友评定（${tier.paws}/5 爪）· ${stationBName} × ${stationAName}${isAuto ? '（自动默认）' : ''}`,
      starsCount: tier.paws,
      scoreStr: tier.score,
      numericScore,
      breakdownText: null,
    });
  }

  function phaseTitleZh(p: DuoCafePhase): string {
    if (latteStudio?.isOpen()) return '🎨 手绘拉花台';
    if (directTasteMode || currentSipStage !== 'none') {
      if (currentSipStage === 'cat_b') return '😋 右猫先喝前半杯';
      if (currentSipStage === 'handoff') return '🤝 剩一半递给左猫';
      if (currentSipStage === 'cat_a') return '😋 左猫喝完后半杯';
      if (currentSipStage === 'return') return '💖 一人一半光盘啦';
      return '😋 双猫各喝一半';
    }
    if (p === 'idle_ready') return '双猫营业待命';
    if (p === 'coop_grind_froth') return '分工萃取 × 打奶泡';
    if (p === 'coop_handoff') return '大吧台丝滑传杯';
    if (p === 'coop_latte_art') return '双猫联手拉花';
    return '叮咚上杯 · 各喝一半';
  }

  function getPeerDisplayName(): string {
    return getPeerPlayerName() || '搭档';
  }

  function stopDemoPartnerCoPainter(): void {
    if (demoCoPainterTimer !== null) {
      window.clearInterval(demoCoPainterTimer);
      demoCoPainterTimer = null;
    }
    if (demoCoPainterReadyTimer !== null) {
      window.clearTimeout(demoCoPainterReadyTimer);
      demoCoPainterReadyTimer = null;
    }
  }

  /**
   * Local Web-Demo Simulated Co-Painter:
   * Uses the EXACT same `applyRemoteStroke` + `setRemoteCursor` + `setPeerReady` pipeline
   * as real desktop WebSocket co-op so you can watch the partner cat's live brush draw beside you
   * and experience the 0/2 -> 1/2 -> 2/2 dual-ready serve flow right in the browser!
   */
  function startDemoPartnerCoPainter(): void {
    stopDemoPartnerCoPainter();
    if (desktopCfg || !latteStudio?.isOpen()) return;

    // Scripted cute companion details around upper/right cup leaving center open for the user to co-draw!
    const sampleArc = (
      cx: number,
      cy: number,
      rx: number,
      ry: number,
      a0: number,
      a1: number,
      steps: number,
    ): [number, number][] => {
      const pts: [number, number][] = [];
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const a = a0 + (a1 - a0) * u;
        pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
      }
      return pts;
    };

    const strokes: { id: string; brush: LatteBrushMode; color: string; pts: [number, number][] }[] = [
      // 1) Right cute milk-foam cat ear / swirl flourish
      {
        id: 'demo-s-0',
        brush: 'foam',
        color: '#fff8ee',
        pts: [
          [0.60, 0.34],
          [0.66, 0.25],
          [0.72, 0.21],
          [0.75, 0.28],
          [0.74, 0.37],
          [0.68, 0.40],
        ],
      },
      // 2) Right fluffy strawberry foam cheek puff + tiny heart crest
      {
        id: 'demo-s-1',
        brush: 'foam',
        color: '#f497b6',
        pts: sampleArc(0.66, 0.56, 0.11, 0.09, -Math.PI * 0.75, Math.PI * 0.55, 11),
      },
      // 3) Crisp cocoa carving smile + sparkle cheek line
      {
        id: 'demo-s-2',
        brush: 'cocoa',
        color: '#4e2a17',
        pts: sampleArc(0.65, 0.57, 0.065, 0.048, 0.2, Math.PI - 0.2, 8),
      },
      // 4) Cocoa cute wink eye above cheek
      {
        id: 'demo-s-3',
        brush: 'cocoa',
        color: '#4e2a17',
        pts: sampleArc(0.67, 0.49, 0.036, 0.028, Math.PI + 0.3, Math.PI * 2 - 0.3, 6),
      },
    ];

    let sIdx = 0;
    let pIdx = 0;
    let pauseTicks = 9; // Brief ~400ms hover intro before first stroke

    demoCoPainterTimer = window.setInterval(() => {
      if (!mounted || disposed || !latteStudio?.isOpen()) {
        stopDemoPartnerCoPainter();
        return;
      }
      if (pauseTicks > 0) {
        pauseTicks -= 1;
        if (sIdx < strokes.length && pIdx === 0) {
          const nextFirst = strokes[sIdx].pts[0];
          latteStudio.setRemoteCursor({
            x: nextFirst[0],
            y: nextFirst[1],
            brush: strokes[sIdx].brush,
            drawing: false,
            color: strokes[sIdx].color,
          });
        }
        return;
      }
      if (sIdx >= strokes.length) {
        if (demoCoPainterTimer !== null) {
          window.clearInterval(demoCoPainterTimer);
          demoCoPainterTimer = null;
        }
        latteStudio.setRemoteCursor(null);
        // Partner finishes drawing and marks itself Ready (1/2 -> waiting for you, or 2/2 if you already clicked!)
        if (!latteStudio.getReadyState().peerReady) {
          latteStudio.setPeerReady(true);
          showBubble('b', '✅ 我这边画好点出杯啦！你点「出杯」咱俩一起端上桌~', 3200, 'sweet');
        }
        return;
      }

      const curStroke = strokes[sIdx];
      if (pIdx === 0) {
        const pt = curStroke.pts[0];
        latteStudio.applyRemoteStroke(curStroke.brush, [pt[0], pt[1]], curStroke.color, curStroke.id);
        pIdx = 1;
      } else if (pIdx < curStroke.pts.length) {
        const prev = curStroke.pts[pIdx - 1];
        const curr = curStroke.pts[pIdx];
        latteStudio.applyRemoteStroke(
          curStroke.brush,
          [prev[0], prev[1], curr[0], curr[1]],
          curStroke.color,
          curStroke.id,
        );
        pIdx += 1;
      } else {
        const last = curStroke.pts[curStroke.pts.length - 1];
        latteStudio.setRemoteCursor({
          x: last[0],
          y: last[1],
          brush: curStroke.brush,
          drawing: false,
          color: curStroke.color,
        });
        sIdx += 1;
        pIdx = 0;
        pauseTicks = 7;
      }
    }, 48);
  }

  function updateRoleBadges(): void {
    const nameA = getStationDisplayName('a');
    const nameB = getStationDisplayName('b');
    latteStudio?.setPeerName(getPeerDisplayName());

    if (latteStudio?.isOpen()) {
      catARolePillEl.textContent = `👨‍🍳 ${nameA} · 扶稳瓷杯`;
      catBRolePillEl.textContent = `🎨 ${nameB} · 联手手绘拉花`;
    } else if (currentSipStage === 'cat_b') {
      catARolePillEl.textContent = `👀 ${nameA} · 记得留一半呀`;
      catBRolePillEl.textContent = `😋 ${nameB} · 先喝前半杯 (50%)`;
    } else if (currentSipStage === 'handoff') {
      catARolePillEl.textContent = `🙌 ${nameA} · 开心接过另一半`;
      catBRolePillEl.textContent = `☕ ${nameB} · 贴心递出剩下一半 →`;
    } else if (currentSipStage === 'cat_a') {
      catARolePillEl.textContent = `😋 ${nameA} · 炫完后半杯 (光盘)`;
      catBRolePillEl.textContent = `🥰 ${nameB} · 笑眯眯看搭档喝`;
    } else if (currentSipStage === 'return') {
      catARolePillEl.textContent = `💖 ${nameA} · 一人一半超满足`;
      catBRolePillEl.textContent = `🎉 ${nameB} · 双猫联合盖章！`;
    } else if (directTasteMode) {
      catARolePillEl.textContent = `👀 ${nameA} · 准备共享一杯`;
      catBRolePillEl.textContent = `😋 ${nameB} · 举杯先尝前半杯`;
    } else if (phase === 'coop_grind_froth') {
      catARolePillEl.textContent = `🫘 ${nameA} · 磨豆 9 Bar 萃取`;
      catBRolePillEl.textContent = `🥛 ${nameB} · 62℃ 丝绒打奶泡`;
    } else if (phase === 'coop_handoff') {
      catARolePillEl.textContent = `☕ ${nameA} · 吧台推杯交接 →`;
      catBRolePillEl.textContent = `✨ ${nameB} · 稳稳接杯`;
    } else if (phase === 'coop_latte_art') {
      catARolePillEl.textContent = `🙌 ${nameA} · 扶稳杯碟打气`;
      catBRolePillEl.textContent = `🎨 ${nameB} · 倾倒注入灵魂拉花`;
    } else if (phase === 'serve_and_taste') {
      catARolePillEl.textContent = `🎉 ${nameA} · 准备一人一半`;
      catBRolePillEl.textContent = `🔔 ${nameB} · 叮咚上杯！`;
    } else {
      catARolePillEl.textContent = `👨‍🍳 ${nameA} · 首席萃取师`;
      catBRolePillEl.textContent = `🎨 ${nameB} · 首席拉花 & 品控`;
    }
  }

  function renderStatsPanel(): void {
    const trayCount = bar3d ? bar3d.getOccupiedTrayCount() : 0;
    todayCupsEl.textContent = String(todayCups);
    avgScoreEl.textContent = tastedCount > 0 ? (scoreSum / tastedCount).toFixed(1) : '—';
    trayCountEl.textContent = `${trayCount}/3`;
    topTrayPillEl.textContent = `3D 托盘 ${trayCount}/3 杯`;

    if (tastingLogs.length === 0) {
      logListEl.innerHTML = '<div class="kcd-log-empty">点击 3D 托盘上的热拿铁，或一键双猫协作出杯！</div>';
      return;
    }
    logListEl.innerHTML = '';
    for (const item of tastingLogs.slice(0, 3)) {
      const row = document.createElement('div');
      row.className = 'kcd-log-item';
      const left = document.createElement('span');
      left.textContent = `${item.emoji} ${item.zhName}${item.customArt ? ' · 手绘' : ''} (${item.time})`;
      const right = document.createElement('span');
      right.className = 'kcd-log-score';
      right.textContent = `${item.stampEmoji} ${item.score}`;
      row.append(left, right);
      logListEl.appendChild(row);
    }
  }

  function drinkSupportsLatteArt(drink: CafeDrinkSpec): boolean {
    return Boolean(drink.latteArt);
  }

  function canOpenCoopLatteArtNow(): boolean {
    return drinkSupportsLatteArt(activeDrink) && phase === 'coop_latte_art' && !latteStudio?.isOpen();
  }

  function isLivePeerCoop(): boolean {
    return Boolean(desktopCfg?.sendRelay);
  }

  function consentCancelMsgFor(action: CafeConsentAction): Record<string, unknown> {
    if (action.kind === 'brew') return { t: 'v_cafe_brew_cancel' };
    if (action.kind === 'drink') return { t: 'v_cafe_drink_cancel' };
    if (action.kind === 'swap') return { t: 'v_cafe_swap_cancel' };
    if (action.kind === 'restart') return { t: 'v_cafe_restart_cancel' };
    return { t: 'v_cafe_taste_cancel' };
  }

  function clearDesktopConsentNotice(rerender = false): void {
    const prev = consentNotice;
    consentNotice = null;
    if (prev?.timerId !== null && prev?.timerId !== undefined) {
      window.clearTimeout(prev.timerId);
    }
    if (rerender) {
      renderPendingConsentBar();
    }
  }

  function showDesktopConsentNotice(
    text: string,
    tone: ConsentNoticeTone = 'info',
    ms = 2800,
  ): void {
    if (disposed || !consentBarEl) return;
    clearDesktopConsentNotice(false);
    const timerId = window.setTimeout(() => {
      if (consentNotice && consentNotice.timerId === timerId) {
        consentNotice = null;
        if (!disposed) renderPendingConsentBar();
      }
    }, ms);
    consentNotice = { text, tone, timerId };
    renderPendingConsentBar();
  }

  function clearPendingConsent(notifyPeerCancel = false): void {
    const prev = pendingConsent;
    pendingConsent = null;
    if (prev?.timerId !== null && prev?.timerId !== undefined) {
      window.clearTimeout(prev.timerId);
    }
    if (notifyPeerCancel && prev?.direction === 'outgoing' && desktopCfg?.sendRelay) {
      desktopCfg.sendRelay(consentCancelMsgFor(prev.action));
    }
    renderPendingConsentBar();
  }

  function describeConsentSummary(action: CafeConsentAction): string {
    if (action.kind === 'brew') {
      const dr = getCafeDrinkSpec(action.drinkId);
      return `一起冲煮 ${dr.emoji} ${dr.zhName}`;
    }
    if (action.kind === 'drink') {
      const dr = getCafeDrinkSpec(action.drinkId);
      return `制作 ${dr.emoji} ${dr.zhName}`;
    }
    if (action.kind === 'swap') {
      return '互换工位';
    }
    if (action.kind === 'restart') {
      const dr = getCafeDrinkSpec(action.drinkId);
      return `重新制作 ${dr.emoji} ${dr.zhName}`;
    }
    return '先试喝咖啡';
  }

  function describeConsentSummaryFromResponse(
    kind: CafeConsentAction['kind'],
    msg: Record<string, unknown>,
    fallbackAction?: CafeConsentAction,
  ): string {
    if (fallbackAction && fallbackAction.kind === kind) {
      return describeConsentSummary(fallbackAction);
    }
    const resolvedId = parseCafeDrinkId(msg.drinkId) ?? activeDrink.id;
    if (kind === 'brew') return describeConsentSummary({ kind: 'brew', drinkId: resolvedId });
    if (kind === 'drink') {
      return describeConsentSummary({
        kind: 'drink',
        drinkId: resolvedId,
        autoStart: Boolean(msg.autoStart),
      });
    }
    if (kind === 'swap') return describeConsentSummary({ kind: 'swap' });
    if (kind === 'restart') return describeConsentSummary({ kind: 'restart', drinkId: resolvedId });
    return describeConsentSummary({
      kind: 'taste',
      slotIdx: typeof msg.slotIdx === 'number' ? msg.slotIdx : -1,
    });
  }

  function describeConsentText(direction: 'outgoing' | 'incoming', action: CafeConsentAction): string {
    if (action.kind === 'brew') {
      const dr = getCafeDrinkSpec(action.drinkId);
      return direction === 'outgoing'
        ? `⏳ 已提议一起冲煮「${dr.emoji} ${dr.zhName}」，等待对方同意…`
        : `☕ 好友提议一起冲煮「${dr.emoji} ${dr.zhName}」`;
    }
    if (action.kind === 'drink') {
      const dr = getCafeDrinkSpec(action.drinkId);
      return direction === 'outgoing'
        ? `⏳ 已提议制作「${dr.emoji} ${dr.zhName}」，等待对方同意…`
        : `☕ 好友提议一起制作「${dr.emoji} ${dr.zhName}」`;
    }
    if (action.kind === 'swap') {
      return direction === 'outgoing'
        ? '⏳ 已提议互换工位（冲煮 ↔ 监工），等待对方同意…'
        : '🔄 好友请求互换工位（冲煮 ↔ 监工）';
    }
    if (action.kind === 'restart') {
      const dr = getCafeDrinkSpec(action.drinkId);
      return direction === 'outgoing'
        ? `⏳ 已提议重新开始制作「${dr.emoji} ${dr.zhName}」，等待对方同意…`
        : `☕ 好友提议重新开始制作「${dr.emoji} ${dr.zhName}」`;
    }
    return direction === 'outgoing'
      ? '⏳ 已提议先试喝已出品咖啡，等待对方同意…'
      : '😋 好友提议先试喝托盘上的咖啡';
  }

  function renderPendingConsentBar(): void {
    if (!consentBarEl) return;
    consentBarEl.classList.remove('is-notice-warn', 'is-notice-ok', 'is-notice-info');
    const cur = pendingConsent;
    if (!cur) {
      const notice = consentNotice;
      if (!notice) {
        consentBarEl.classList.add('hidden');
        consentBarEl.innerHTML = '';
        return;
      }
      consentBarEl.innerHTML = '';
      consentBarEl.classList.add(`is-notice-${notice.tone}`);
      const txt = document.createElement('span');
      txt.className = 'kcd-consent-text';
      txt.textContent = notice.text;
      consentBarEl.appendChild(txt);
      consentBarEl.classList.remove('hidden');
      return;
    }
    consentBarEl.innerHTML = '';
    const txt = document.createElement('span');
    txt.className = 'kcd-consent-text';
    txt.textContent = describeConsentText(cur.direction, cur.action);
    consentBarEl.appendChild(txt);

    const stopConsentProp = (ev: Event) => {
      ev.stopPropagation();
    };
    if (cur.direction === 'outgoing') {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'kcd-consent-btn is-decline';
      cancelBtn.textContent = '取消';
      cancelBtn.addEventListener('pointerdown', stopConsentProp);
      cancelBtn.addEventListener('mousedown', stopConsentProp);
      cancelBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        clearPendingConsent(true);
      });
      consentBarEl.appendChild(cancelBtn);
    } else {
      const acceptBtn = document.createElement('button');
      acceptBtn.type = 'button';
      acceptBtn.className = 'kcd-consent-btn is-accept';
      acceptBtn.textContent = '✓ 同意';
      acceptBtn.addEventListener('pointerdown', stopConsentProp);
      acceptBtn.addEventListener('mousedown', stopConsentProp);
      acceptBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        respondPeerConsent(true);
      });
      const declineBtn = document.createElement('button');
      declineBtn.type = 'button';
      declineBtn.className = 'kcd-consent-btn is-decline';
      declineBtn.textContent = '✕ 拒绝';
      declineBtn.addEventListener('pointerdown', stopConsentProp);
      declineBtn.addEventListener('mousedown', stopConsentProp);
      declineBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        respondPeerConsent(false);
      });
      consentBarEl.append(acceptBtn, declineBtn);
    }
    consentBarEl.classList.remove('hidden');
  }

  function actionsMatch(a: CafeConsentAction, b: CafeConsentAction): boolean {
    if (a.kind !== b.kind) return false;
    if (a.kind === 'brew' && b.kind === 'brew') return a.drinkId === b.drinkId;
    if (a.kind === 'restart' && b.kind === 'restart') return a.drinkId === b.drinkId;
    if (a.kind === 'drink' && b.kind === 'drink') {
      return a.drinkId === b.drinkId && a.autoStart === b.autoStart;
    }
    if (a.kind === 'taste' && b.kind === 'taste') return a.slotIdx === b.slotIdx;
    return true;
  }

  function requestPeerConsent(action: CafeConsentAction): void {
    if (!desktopCfg?.sendRelay) return;
    // Avoid cancelling & re-sending an identical already-pending outgoing request
    if (pendingConsent?.direction === 'outgoing' && actionsMatch(pendingConsent.action, action)) {
      renderPendingConsentBar();
      return;
    }
    // If peer already sent us the matching proposal, auto-accept immediately!
    if (pendingConsent?.direction === 'incoming' && actionsMatch(pendingConsent.action, action)) {
      respondPeerConsent(true);
      return;
    }
    if (pendingConsent) {
      clearPendingConsent(pendingConsent.direction === 'outgoing');
    }
    clearDesktopConsentNotice(false);
    if (action.kind === 'brew') {
      desktopCfg.sendRelay({ t: 'v_cafe_brew_req', drinkId: action.drinkId });
    } else if (action.kind === 'drink') {
      desktopCfg.sendRelay({
        t: 'v_cafe_drink_req',
        drinkId: action.drinkId,
        autoStart: action.autoStart,
      });
    } else if (action.kind === 'swap') {
      desktopCfg.sendRelay({ t: 'v_cafe_swap_req' });
    } else if (action.kind === 'restart') {
      desktopCfg.sendRelay({ t: 'v_cafe_restart_req', drinkId: action.drinkId });
    } else {
      desktopCfg.sendRelay({ t: 'v_cafe_taste_req', slotIdx: action.slotIdx });
    }
    const timerId = window.setTimeout(() => {
      if (disposed || !mounted) return;
      if (pendingConsent?.direction === 'outgoing') {
        clearPendingConsent(true);
        showBubble('a', '⌛ 对方暂未回应，已自动取消提议~', 2400, 'default');
        showDesktopConsentNotice('⏳ 对方暂未回应，已自动取消提议', 'warn', 2800);
      }
    }, 12_000);
    pendingConsent = { direction: 'outgoing', action, timerId };
    renderPendingConsentBar();
  }

  function receivePeerConsentRequest(action: CafeConsentAction): void {
    // Handle simultaneous identical/brew proposals cleanly without deadlock!
    if (pendingConsent?.direction === 'outgoing') {
      const out = pendingConsent.action;
      if (
        (out.kind === 'brew' && action.kind === 'brew') ||
        (out.kind === 'restart' && action.kind === 'restart') ||
        (out.kind === 'brew' && action.kind === 'restart') ||
        (out.kind === 'restart' && action.kind === 'brew')
      ) {
        const agreedDrinkId: CafeDrinkId =
          out.drinkId <= action.drinkId ? out.drinkId : action.drinkId;
        const agreedAction: CafeConsentAction =
          out.kind === 'restart' || action.kind === 'restart'
            ? { kind: 'restart', drinkId: agreedDrinkId }
            : { kind: 'brew', drinkId: agreedDrinkId };
        clearPendingConsent(false);
        if (desktopCfg?.sendRelay) {
          desktopCfg.sendRelay(
            agreedAction.kind === 'restart'
              ? { t: 'v_cafe_restart_res', accepted: true, drinkId: agreedDrinkId }
              : { t: 'v_cafe_brew_res', accepted: true, drinkId: agreedDrinkId },
          );
        }
        activeDrink = getCafeDrinkSpec(agreedDrinkId);
        bar3d?.setActiveDrinkVisuals(activeDrink, null);
        startFullCoopBrew(true);
        showDesktopConsentNotice(
          `✅ 双方已同意「${describeConsentSummary(agreedAction)}」`,
          'ok',
          2200,
        );
        showBubble('a', '✅ 默契满分！双方同时开冲啦~', 2600, 'proud');
        return;
      }
      if (out.kind === 'swap' && action.kind === 'swap') {
        clearPendingConsent(false);
        desktopCfg?.sendRelay?.({ t: 'v_cafe_swap_res', accepted: true });
        swapStations(true);
        showDesktopConsentNotice(
          `✅ 双方已同意「${describeConsentSummary(action)}」`,
          'ok',
          2200,
        );
        return;
      }
    }
    if (pendingConsent) {
      clearPendingConsent(false);
    }
    clearDesktopConsentNotice(false);
    if (desktopMenuOpen) {
      desktopMenuOpen = false;
      desktopMenuEl?.classList.add('hidden');
      desktopPillEl?.classList.remove('has-menu');
    }
    const timerId = window.setTimeout(() => {
      if (disposed || !mounted) return;
      if (pendingConsent?.direction === 'incoming') {
        clearPendingConsent(false);
      }
    }, 12_000);
    pendingConsent = { direction: 'incoming', action, timerId };
    renderPendingConsentBar();
  }

  function respondPeerConsent(accepted: boolean): void {
    const cur = pendingConsent;
    if (!cur || cur.direction !== 'incoming') return;
    const { action } = cur;
    const summary = describeConsentSummary(action);
    clearPendingConsent(false);

    if (desktopCfg?.sendRelay) {
      if (action.kind === 'brew') {
        desktopCfg.sendRelay({
          t: 'v_cafe_brew_res',
          accepted,
          drinkId: action.drinkId,
        });
      } else if (action.kind === 'drink') {
        desktopCfg.sendRelay({
          t: 'v_cafe_drink_res',
          accepted,
          drinkId: action.drinkId,
          autoStart: action.autoStart,
        });
      } else if (action.kind === 'swap') {
        desktopCfg.sendRelay({ t: 'v_cafe_swap_res', accepted });
      } else if (action.kind === 'restart') {
        desktopCfg.sendRelay({
          t: 'v_cafe_restart_res',
          accepted,
          drinkId: action.drinkId,
        });
      } else {
        desktopCfg.sendRelay({
          t: 'v_cafe_taste_res',
          accepted,
          slotIdx: action.slotIdx,
        });
      }
    }

    if (!accepted) {
      showBubble('a', '已婉拒这次提议，继续保持当前状态~', 2000, 'default');
      return;
    }

    showDesktopConsentNotice(`✅ 双方已同意「${summary}」`, 'ok', 2200);

    if (action.kind === 'brew') {
      activeDrink = getCafeDrinkSpec(action.drinkId);
      bar3d?.setActiveDrinkVisuals(activeDrink, null);
      startFullCoopBrew(true);
    } else if (action.kind === 'drink') {
      selectDrink(action.drinkId, action.autoStart, true);
    } else if (action.kind === 'swap') {
      swapStations(true);
    } else if (action.kind === 'restart') {
      activeDrink = getCafeDrinkSpec(action.drinkId);
      bar3d?.setActiveDrinkVisuals(activeDrink, null);
      startFullCoopBrew(true);
    } else {
      startDirectTasteOnSlot(action.slotIdx, true);
    }
  }

  function handlePeerConsentResponse(
    kind: CafeConsentAction['kind'],
    accepted: boolean,
    msg: Record<string, unknown>,
  ): void {
    const cur = pendingConsent;
    const matchedOutgoing = cur?.direction === 'outgoing' && cur.action.kind === kind;
    const summary = describeConsentSummaryFromResponse(
      kind,
      msg,
      matchedOutgoing ? cur.action : undefined,
    );
    if (matchedOutgoing) {
      clearPendingConsent(false);
    }
    if (!accepted) {
      showDesktopConsentNotice(`✕ 对方拒绝了「${summary}」的提议`, 'warn', 3200);
      if (kind === 'brew') {
        showBubble('b', '对方暂时还没准备好开冲哦~', 2600, 'default');
      } else if (kind === 'drink') {
        showBubble('b', '对方想再看看别的饮品哦~', 2600, 'default');
      } else if (kind === 'swap') {
        showBubble('b', '对方想继续保持现在的工位哦~', 2600, 'default');
      } else if (kind === 'restart') {
        showBubble('b', '对方想先把这一杯做完哦~', 2600, 'default');
      } else {
        showBubble('b', '对方想先把当前这杯冲完哦~', 2600, 'default');
      }
      return;
    }

    // Guard against duplicate execution when simultaneous request already auto-accepted and cleared pendingConsent!
    if (!matchedOutgoing) {
      if (
        (kind === 'brew' || kind === 'restart') &&
        phase === 'coop_grind_froth' &&
        phaseTime < 2.5
      ) {
        return;
      }
      if (kind === 'swap') {
        return;
      }
    }

    showDesktopConsentNotice(`✅ 双方已同意「${summary}」`, 'ok', 2200);

    if (kind === 'brew') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        activeDrink = getCafeDrinkSpec(drId);
        bar3d?.setActiveDrinkVisuals(activeDrink, null);
      }
      startFullCoopBrew(true);
      showBubble('a', '✅ 对方同意一起开冲啦~', 2600, 'proud');
    } else if (kind === 'drink') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        selectDrink(drId, Boolean(msg.autoStart), true);
      }
      showBubble('a', '✅ 对方同意一起做啦~', 2600, 'proud');
    } else if (kind === 'swap') {
      swapStations(true);
      showBubble('a', '✅ 对方同意互换工位啦~', 2600, 'proud');
    } else if (kind === 'restart') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        activeDrink = getCafeDrinkSpec(drId);
        bar3d?.setActiveDrinkVisuals(activeDrink, null);
      }
      startFullCoopBrew(true);
      showBubble('a', '✅ 对方同意重新开冲啦~', 2600, 'proud');
    } else {
      const slotIdx = typeof msg.slotIdx === 'number' ? msg.slotIdx : undefined;
      startDirectTasteOnSlot(slotIdx, true);
      showBubble('a', '✅ 对方同意先一起试喝啦~', 2600, 'proud');
    }
  }

  function handlePeerConsentCancel(kind: CafeConsentAction['kind']): void {
    if (pendingConsent?.direction === 'incoming' && pendingConsent.action.kind === kind) {
      clearPendingConsent(false);
      showDesktopConsentNotice('对方取消了刚才的提议', 'info', 2400);
    }
  }

  function syncUiState(): void {
    const label = phaseTitleZh(phase);
    topDrinkPillEl.textContent = `${activeDrink.emoji} ${activeDrink.zhName}`;
    topPhasePillEl.textContent = label;
    phaseBadgeEl.textContent = label;
    updateRoleBadges();

    for (const [id, btn] of drinkButtons.entries()) {
      btn.classList.toggle('is-active', id === activeDrink.id);
    }

    const order: Array<Exclude<DuoCafePhase, 'idle_ready'>> = [
      'coop_grind_froth',
      'coop_handoff',
      'coop_latte_art',
      'serve_and_taste',
    ];
    const activeIdx = phase === 'idle_ready' ? -1 : order.indexOf(phase);
    for (let i = 0; i < order.length; i++) {
      const p = order[i];
      const btn = stepButtons.get(p);
      if (!btn) continue;
      btn.classList.toggle('is-active', i === activeIdx);
      btn.classList.toggle('is-done', activeIdx > i);
    }

    let pct = 0;
    if (phase === 'coop_grind_froth') {
      pct = (clamp(phaseTime / PHASE_DURATIONS.coop_grind_froth, 0, 1) * 25);
    } else if (phase === 'coop_handoff') {
      pct = 25 + clamp(phaseTime / PHASE_DURATIONS.coop_handoff, 0, 1) * 15;
    } else if (phase === 'coop_latte_art') {
      pct = 40 + clamp(phaseTime / PHASE_DURATIONS.coop_latte_art, 0, 1) * 35;
    } else if (phase === 'serve_and_taste') {
      pct = 75 + clamp(phaseTime / PHASE_DURATIONS.serve_and_taste, 0, 1) * 25;
    }
    progressFillEl.style.width = `${Math.round(pct)}%`;

    const amb = AMBIENT_LABELS[ambientMode];
    ambientBtnEl.textContent = `${amb.icon} ${amb.label}`;
    ambientBtnEl.classList.toggle('is-on', ambientMode !== 'off');
    if (desktopAmbBtnEl) {
      desktopAmbBtnEl.textContent = amb.icon;
      desktopAmbBtnEl.title = `白噪音：${amb.label}（点击切换）`;
    }
    if (desktopBrewBtnEl) {
      desktopBrewBtnEl.textContent =
        phase === 'idle_ready' ? `${activeDrink.emoji} 开冲` : `${activeDrink.emoji} ${label.slice(0, 6)}`;
    }
    if (desktopLatteBtnEl) {
      const canLatteNow = canOpenCoopLatteArtNow();
      desktopLatteBtnEl.classList.toggle('hidden', !canLatteNow);
      desktopLatteBtnEl.classList.toggle('is-latte-ready', canLatteNow);
    }
    if (desktopTasteBtnEl) {
      const hasTrayCups = Boolean(bar3d && bar3d.getOccupiedTrayCount() > 0);
      desktopTasteBtnEl.classList.toggle(
        'hidden',
        !hasTrayCups || directTasteMode || phase === 'serve_and_taste',
      );
    }
    if (openLatteBtnEl) {
      const canLatteNow = canOpenCoopLatteArtNow();
      openLatteBtnEl.disabled = !canLatteNow;
      openLatteBtnEl.title = !drinkSupportsLatteArt(activeDrink)
        ? '当前饮品不支持拉花，请先选择带 🎨 标记的饮品并冲煮完成'
        : canLatteNow
          ? '冲煮已完成！点击打开双人同画拉花台'
          : '先冲煮完成进入拉花阶段，即可解锁双人同画拉花台';
    }
    const latteStepBtn = stepButtons.get('coop_latte_art');
    if (latteStepBtn) {
      const supportsLatte = drinkSupportsLatteArt(activeDrink);
      latteStepBtn.disabled = !supportsLatte;
      latteStepBtn.style.opacity = supportsLatte ? '' : '0.42';
    }
    for (const [id, btn] of desktopDrinkBtns.entries()) {
      btn.classList.toggle('is-active', id === activeDrink.id);
    }
  }

  function wakeCatEngine(cat: KuroCatEngine3D | null): void {
    if (!cat) return;
    (cat as unknown as KuroCatRigBridge).wakeRendering?.();
  }

  function applyCatAppearanceToCafeEngine(
    cat: KuroCatEngine3D | null,
    ctrl: VisitAppearance3DController | null,
    beret: { group: THREE.Group; dispose(): void } | null,
    app: VisitCatAppearance | null | undefined,
    overrideCustomParts3D: CustomCatParts2D | null,
    fallbackBreed: string,
    fallbackName: string,
    fallbackCollar: 'green' | 'red',
    fallbackTagMaterial: 'gold' | 'silver' | 'rose',
  ): void {
    const syncBeretVisibility = (isOpen3d: boolean) => {
      if (beret) {
        beret.group.visible = !isOpen3d && !appearanceHasHeadTopGear(app);
      }
    };
    syncBeretVisibility(app?.skin?.id === 'naiwa');
    if (ctrl) {
      ctrl.apply(app, {
        fallbackSkin: resolveDemoCatSkin(fallbackBreed),
        fallbackNick: fallbackName,
        fallbackCollar,
        fallbackTagMaterial,
        overrideCustomParts3D,
        onOpen3DChanged: (isOpen3d) => {
          syncBeretVisibility(isOpen3d);
          wakeCatEngine(cat);
        },
      });
    }
    wakeCatEngine(cat);
  }

  function applyCatSkins(): void {
    if (desktopCfg) {
      applyCatAppearanceToCafeEngine(
        catA,
        accCtrlA,
        beretA,
        desktopAppA,
        desktopPartsA,
        breedA,
        desktopNameA || getBreedTagName(breedA),
        'green',
        'gold',
      );
      applyCatAppearanceToCafeEngine(
        catB,
        accCtrlB,
        beretB,
        desktopAppB,
        desktopPartsB,
        breedB,
        desktopNameB || getBreedTagName(breedB),
        'red',
        'silver',
      );
      if (catASelectEl) catASelectEl.value = breedA;
      if (catBSelectEl) catBSelectEl.value = breedB;
      updateRoleBadges();
      return;
    }

    if (beretA) beretA.group.visible = true;
    if (beretB) beretB.group.visible = true;
    if (catA) {
      catA.setCatSkin(resolveDemoCatSkin(breedA));
      catA.setCollar('green');
      catA.setNameTag({
        enabled: true,
        collarEnabled: true,
        name: getBreedTagName(breedA),
        material: 'gold',
        strap: 'green',
        withBell: true,
        size: 'standard',
        fontStyle: 'rounded',
        showPawIcon: true,
      });
    }
    if (catB) {
      catB.setCatSkin(resolveDemoCatSkin(breedB));
      catB.setCollar('red');
      catB.setNameTag({
        enabled: true,
        collarEnabled: true,
        name: getBreedTagName(breedB),
        material: 'cream',
        strap: 'caramel',
        withBell: true,
        size: 'standard',
        fontStyle: 'rounded',
        showPawIcon: true,
      });
    }
    catASelectEl.value = breedA;
    catBSelectEl.value = breedB;
    wakeCatEngine(catA);
    wakeCatEngine(catB);
    updateRoleBadges();
  }

  function chooseTargetTraySlot(): number {
    if (!bar3d) return 0;
    const empty = bar3d.findFirstEmptyTraySlot();
    if (empty !== -1) return empty;
    const next = trayRotateCursor % bar3d.traySlots.length;
    trayRotateCursor = (trayRotateCursor + 1) % bar3d.traySlots.length;
    return next;
  }

  function enterPhase(next: DuoCafePhase, opts: { preserveCustomArt?: boolean } = {}): void {
    directTasteMode = false;
    directTasteSlotIdx = -1;
    currentSipStage = 'none';
    sippingSlotIdx = -1;
    bar3d?.clearSipMugVisuals();
    const preserveActiveRatingWait =
      next === 'idle_ready' &&
      ratingPickerOpen &&
      ((isLivePeerCoop() && !ratingRevealed && ratingWaitTimer !== null) || ratingPickerIsRerate);
    if (!preserveActiveRatingWait) {
      closeFriendRatingPicker();
    }
    if (next !== 'coop_latte_art') {
      releaseLiveStudioPreviewCanvas();
    }
    phase = next;
    phaseTime = 0;
    phasePausedForStudio = false;

    if (next === 'coop_grind_froth') {
      hideReviewCard();
      resetRoundRatingState();
      if (!opts.preserveCustomArt) {
        bar3d?.clearActiveCustomArt();
        clearPendingCustomArt();
      }
      bar3d?.setActiveDrinkVisuals(activeDrink, pendingCustomArt?.canvas ?? null);
      pourDropCooldown = 0.55;
      catAVignetteCooldown = 0;
      audio?.playPourDrop();
      showBubble('a', '现磨豆子 + 9 Bar 慢萃黄金油脂中… 🫘', 6200, 'default');
      showBubble('b', '这边 62℃ 丝绒奶泡也同步嗡嗡打发中！🥛', 6200, 'default');
    } else if (next === 'coop_handoff') {
      hideReviewCard();
      bar3d?.setActiveDrinkVisuals(activeDrink, pendingCustomArt?.canvas ?? null);
      audio?.playPourDrop();
      catA?.kickDuoImpulse(-0.10, 0, 0.08, 0.16);
      if (drinkSupportsLatteArt(activeDrink)) {
        showBubble('a', '浓缩接好啦！稳稳推给你准备拉花 ☕→', 2600, 'proud');
        showBubble('b', '接住啦！马上进入双人拉花阶段 ✨', 2600, 'default');
      } else {
        showBubble('a', '基底萃取好啦！稳稳推给你装杯 ☕→', 2600, 'proud');
        showBubble('b', '接住啦！这款无拉花特调马上端上桌 ✨', 2600, 'default');
      }
    } else if (next === 'coop_latte_art') {
      if (!drinkSupportsLatteArt(activeDrink)) {
        enterPhase('serve_and_taste', { preserveCustomArt: false });
        return;
      }
      hideReviewCard();
      bar3d?.setActiveDrinkVisuals(activeDrink, pendingCustomArt?.canvas ?? null);
      pourDropCooldown = 0.45;
      audio?.playPourDrop();
      showBubble('a', '冲煮完成！杯子我扶稳了，现在点「🎨 一起拉花」吧~', 6800, 'proud');
      showBubble('b', '奶泡已打好！点按钮一起手绘拉花（不点则自动完成）✨', 6800, 'sweet');
    } else if (next === 'serve_and_taste') {
      hideReviewCard();
      resetRoundRatingState();
      bar3d?.setActiveDrinkVisuals(activeDrink, pendingCustomArt?.canvas ?? null);
      serveTargetSlot = chooseTargetTraySlot();
      serveLandedOnTray = false;
      sippingSlotIdx = -1;
      sipCueStep = 0;
      currentSipStage = 'none';
      reviewShownForSip = false;
      sipVfxCooldown = 0;
      bar3d?.pressBell();
      audio?.playServeBell();
      showBubble('a', `叮咚！${activeDrink.emoji} ${activeDrink.zhName} 联手上杯！🔔`, 2800, 'proud');
      showBubble('b', '好香呀！我们慢慢一人喝一半吧~ 😋', 2800, 'sweet');
    } else {
      // idle_ready
      sippingSlotIdx = -1;
      currentSipStage = 'none';
    }
    syncUiState();
  }

  function startFullCoopBrew(fromRemote = false): void {
    syncAudioVolume();
    if (!fromRemote && isLivePeerCoop()) {
      if (
        pendingConsent?.direction === 'incoming' &&
        (pendingConsent.action.kind === 'brew' || pendingConsent.action.kind === 'restart')
      ) {
        respondPeerConsent(true);
        return;
      }
      if (phase !== 'idle_ready' || directTasteMode) {
        requestPeerConsent({ kind: 'restart', drinkId: activeDrink.id });
      } else {
        requestPeerConsent({ kind: 'brew', drinkId: activeDrink.id });
      }
      return;
    }
    stopDemoPartnerCoPainter();
    if (latteStudio?.isOpen()) {
      latteStudio.close(true);
      setDesktopLatteKeyboardCapture(false);
    }
    enterPhase('coop_grind_froth');
  }

  function openRealLatteStudio(fromRemote = false): void {
    if (!latteStudio) return;
    if (!drinkSupportsLatteArt(activeDrink)) {
      if (!fromRemote) {
        showBubble('b', '这款饮品不含拉花哦~ 选带 🎨 标记的拿铁/特调冲完就能一起拉花！', 3000, 'default');
      }
      return;
    }
    if (!fromRemote && phase !== 'coop_latte_art') {
      if (phase === 'idle_ready' || phase === 'serve_and_taste') {
        showBubble('a', '☕ 先点「开冲」冲煮完成，才会解锁「🎨 一起拉花」哦~', 2800, 'default');
      } else {
        showBubble('b', '☕ 正在冲煮中… 冲完马上解锁「🎨 一起拉花」！', 2400, 'default');
      }
      return;
    }
    syncAudioVolume();
    hideReviewCard();
    closeFriendRatingPicker();
    resetRoundRatingState();
    directTasteMode = false;
    directTasteSlotIdx = -1;
    currentSipStage = 'none';
    sippingSlotIdx = -1;
    studioOpenedFromIdle = false;
    phasePausedForStudio = true;
    // Ensure mug sits cleanly in the center co-op zone if peer entered latte phase slightly ahead of us
    if (phase !== 'coop_latte_art') {
      phase = 'coop_latte_art';
      phaseTime = PHASE_DURATIONS.coop_latte_art * 0.45;
      bar3d?.setActiveDrinkVisuals(activeDrink, pendingCustomArt?.canvas ?? null);
    }
    latteStudio.setPeerName(getPeerDisplayName());
    latteStudio.show(activeDrink);
    setDesktopLatteKeyboardCapture(true);
    syncUiState();

    if (!fromRemote && desktopCfg?.sendRelay) {
      desktopCfg.sendRelay({ t: 'v_cafe_latte_open', drinkId: activeDrink.id });
    }
    if (!desktopCfg) {
      startDemoPartnerCoPainter();
    }

    if (fromRemote) {
      showBubble('b', '🎨 我打开双人拉花台啦，快一起来画吧！', 3200, 'sweet');
      showBubble('a', '收到！实时能看到彼此画笔，双方点出杯一起上桌~', 3200, 'proud');
    } else {
      showBubble('a', '🎨 已同步打开双人拉花台！可以一起画、实时看到对方画笔~', 3200, 'proud');
      showBubble('b', '两只猫都点「出杯」后立刻印上 3D 杯子各喝一半！', 3200, 'sweet');
    }
  }

  function startDirectTasteOnSlot(requestedSlot?: number, fromRemote = false): void {
    if (!bar3d) return;
    syncAudioVolume();

    let slotIdx = requestedSlot ?? -1;
    if (slotIdx < 0 || !bar3d.traySlots[slotIdx]?.drink) {
      // Pick the most recent occupied tray slot
      slotIdx = -1;
      for (let i = bar3d.traySlots.length - 1; i >= 0; i--) {
        if (bar3d.traySlots[i].drink) {
          slotIdx = i;
          break;
        }
      }
    }

    if (slotIdx === -1) {
      // Tray empty? Brew one right away (or ask consent if already mid-round)!
      startFullCoopBrew(fromRemote);
      return;
    }

    // Prevent restarting or double-triggering while both cats are already sipping!
    if (!fromRemote && (directTasteMode || phase === 'serve_and_taste')) {
      return;
    }
    if (fromRemote && directTasteMode && directTasteSlotIdx === slotIdx && directTasteTime < 2.5) {
      return;
    }

    if (!fromRemote && isLivePeerCoop() && phase !== 'idle_ready') {
      requestPeerConsent({ kind: 'taste', slotIdx });
      return;
    }

    stopDemoPartnerCoPainter();
    if (latteStudio?.isOpen()) {
      latteStudio.close(true);
      setDesktopLatteKeyboardCapture(false);
    }

    const slot = bar3d.traySlots[slotIdx];
    if (!slot || !slot.drink) return;
    if (!fromRemote && desktopCfg?.sendRelay) {
      desktopCfg.sendRelay({ t: 'v_cafe_taste', slotIdx });
    }

    phase = 'idle_ready';
    phaseTime = 0;
    directTasteMode = true;
    directTasteTime = 0;
    directTasteSlotIdx = slotIdx;
    sipCueStep = 0;
    currentSipStage = 'cat_b';
    reviewShownForSip = false;
    sipVfxCooldown = 0;
    hideReviewCard();
    closeFriendRatingPicker();
    resetRoundRatingState();

    bar3d.setSipMugDrink(slot.drink, slot.customArtCanvas);
    bar3d.pressBell();
    audio?.playPourDrop();
    showBubble('b', `我先尝前半杯 ${slot.drink.emoji} ${slot.drink.zhName}！😋`, 2200, 'sweet');
    showBubble('a', '好喝记得给我留一半呀！👀', 2200, 'proud');
    syncUiState();
  }

  function swapStations(fromRemote = false): void {
    syncAudioVolume();
    if (!fromRemote && isLivePeerCoop()) {
      requestPeerConsent({ kind: 'swap' });
      return;
    }
    const prevA = breedA;
    breedA = breedB;
    breedB = prevA;
    const prevApp = desktopAppA;
    desktopAppA = desktopAppB;
    desktopAppB = prevApp;
    const prevParts = desktopPartsA;
    desktopPartsA = desktopPartsB;
    desktopPartsB = prevParts;
    const prevName = desktopNameA;
    desktopNameA = desktopNameB;
    desktopNameB = prevName;
    stationsSwapped = !stationsSwapped;
    applyCatSkins();
    catA?.kickDuoImpulse(-0.18, -0.06, 0.14, 0);
    catB?.kickDuoImpulse(-0.18, -0.06, -0.14, 0);
    audio?.playPetPurr();
    showBubble('a', `换班成功！现在由 ${getStationDisplayName('a')} 掌管磨豆机和意式机 🫘`, 3000, 'proud');
    showBubble('b', `收到！${getStationDisplayName('b')} 接手奶缸拉花和品控试喝 🎨`, 3000, 'sweet');
  }

  function selectDrink(drinkId: CafeDrinkId, autoStartIfIdle = false, fromRemote = false): void {
    syncAudioVolume();
    if (!fromRemote && isLivePeerCoop()) {
      requestPeerConsent({ kind: 'drink', drinkId, autoStart: autoStartIfIdle });
      return;
    }
    if (latteStudio?.isOpen()) {
      stopDemoPartnerCoPainter();
      latteStudio.close(true);
      setDesktopLatteKeyboardCapture(false);
      phasePausedForStudio = false;
    }
    closeFriendRatingPicker();
    hideReviewCard();
    resetRoundRatingState();
    activeDrink = getCafeDrinkSpec(drinkId);
    bar3d?.clearActiveCustomArt();
    releaseLiveStudioPreviewCanvas();
    clearPendingCustomArt();
    bar3d?.setActiveDrinkVisuals(activeDrink, null);
    audio?.playPourDrop();
    const latteHint = drinkSupportsLatteArt(activeDrink) ? '（冲完可双人拉花 🎨）' : '';
    showBubble('a', `新点单：${activeDrink.emoji} ${activeDrink.zhName}${latteHint}！马上备豆 🫘`, 2400, 'default');
    showBubble(
      'b',
      drinkSupportsLatteArt(activeDrink)
        ? `奶缸已就位，冲完一起给 ${activeDrink.zhName} 画拉花！🥛`
        : `收到！马上联手调制 ${activeDrink.zhName}！✨`,
      2400,
      'default',
    );
    if (autoStartIfIdle) {
      enterPhase('coop_grind_froth');
    } else if (phase === 'coop_latte_art' && !drinkSupportsLatteArt(activeDrink)) {
      enterPhase('idle_ready');
    } else {
      syncUiState();
    }
  }

  function pickRandomDrink(): void {
    const others = CAFE_DRINKS.filter((d) => d.id !== activeDrink.id);
    const chosen = others[Math.floor(Math.random() * others.length)] ?? CAFE_DRINKS[0];
    selectDrink(chosen.id, false);
  }

  function cycleAmbient(): void {
    syncAudioVolume();
    const idx = AMBIENT_ORDER.indexOf(ambientMode);
    ambientMode = AMBIENT_ORDER[(idx + 1) % AMBIENT_ORDER.length];
    audio?.setAmbientMode(ambientMode);
    syncUiState();
  }

  function resizeAll(): void {
    if (disposed || !stageEl) return;
    catA?.resize();
    catB?.resize();
    const rect = stageEl.getBoundingClientRect();
    if (rect.width >= 16 && rect.height >= 16) {
      bar3d?.resize(rect.width, rect.height);
    }
  }

  /**
   * Computes a zero-parallax, pixel-exact 3D anchor inside `bar3d` space right at a cat's
   * live nose/pink-tongue & symmetrically cradled between its two raised paws!
   * Anchoring the mug's visual belly center (`local y = 0.115 * scale`) eliminates left/right
   * perspective drift from the 21°-elevated bar camera completely.
   */
  function computeCatSipAnchor(
    cat: KuroCatEngine3D | null,
    catCanvas: HTMLCanvasElement,
    fallbackPos: THREE.Vector3,
    outPos: THREE.Vector3,
  ): number {
    if (!cat || !bar3d || !stageEl) {
      outPos.copy(fallbackPos);
      return 0.96;
    }
    const stageRect = stageEl.getBoundingClientRect();
    const catRect = catCanvas.getBoundingClientRect();
    if (stageRect.width < 16 || stageRect.height < 16 || catRect.width < 16 || catRect.height < 16) {
      outPos.copy(fallbackPos);
      return 0.96;
    }

    const rig = cat as unknown as KuroCatRigBridge;
    rig.catRoot.updateMatrixWorld(true);
    rig.headMount.updateMatrixWorld(true);

    // Exact mouth/pink-tongue tip in cat's headMount local space -> world -> stage CSS pixels
    tmpCatMouth.set(0, -0.125, 0.54).applyMatrix4(rig.headMount.matrixWorld);
    tmpCatProj.copy(tmpCatMouth).project(rig.camera);
    const mouthCssX = catRect.left - stageRect.left + (tmpCatProj.x * 0.5 + 0.5) * catRect.width;
    const mouthCssY = catRect.top - stageRect.top + (-tmpCatProj.y * 0.5 + 0.5) * catRect.height;

    // Measure live paw span to size the mug snugly between both paws
    let mugScale = 0.96;
    const armL = rig.arms.find((a) => a.s === -1);
    const armR = rig.arms.find((a) => a.s === 1);
    if (armL && armR) {
      armL.paw.updateMatrixWorld(true);
      armR.paw.updateMatrixWorld(true);
      armL.paw.getWorldPosition(tmpCatPawL);
      armR.paw.getWorldPosition(tmpCatPawR);

      tmpCatProj.copy(tmpCatPawL).project(rig.camera);
      const pawLCssX = catRect.left - stageRect.left + (tmpCatProj.x * 0.5 + 0.5) * catRect.width;
      const pawLCssY = catRect.top - stageRect.top + (-tmpCatProj.y * 0.5 + 0.5) * catRect.height;

      tmpCatProj.copy(tmpCatPawR).project(rig.camera);
      const pawRCssX = catRect.left - stageRect.left + (tmpCatProj.x * 0.5 + 0.5) * catRect.width;
      const pawRCssY = catRect.top - stageRect.top + (-tmpCatProj.y * 0.5 + 0.5) * catRect.height;

      bar3d.unprojectCssToWorldAtZ(pawLCssX, pawLCssY, SIP_MUG_PLANE_Z, stageRect.width, stageRect.height, tmpBarPawL);
      bar3d.unprojectCssToWorldAtZ(pawRCssX, pawRCssY, SIP_MUG_PLANE_Z, stageRect.width, stageRect.height, tmpBarPawR);
      const pawSpanW = Math.abs(tmpBarPawR.x - tmpBarPawL.x);
      if (pawSpanW > 0.14) {
        mugScale = clamp((pawSpanW * 0.64) / 0.252, 0.86, 1.02);
      }
    }

    // Measure exact CSS pixel height of half a mug (`0.115 * mugScale`) at this screen location,
    // then unproject the mug's VISUAL BELLY CENTER directly onto `SIP_MUG_PLANE_Z` so
    // `(outPos.x, outPos.y + 0.115 * mugScale, SIP_MUG_PLANE_Z)` lands at EXACT `(mouthCssX, rimCssY + halfH)`
    // with 0.0px horizontal parallax error on BOTH left (Cat A) and right (Cat B)!
    bar3d.unprojectCssToWorldAtZ(
      mouthCssX,
      mouthCssY + 14,
      SIP_MUG_PLANE_Z,
      stageRect.width,
      stageRect.height,
      tmpBarMouth,
    );
    const rimPt = bar3d.projectWorldToCss(tmpBarMouth, stageRect.width, stageRect.height);
    tmpBarPawL.set(tmpBarMouth.x, tmpBarMouth.y - 0.115 * mugScale, SIP_MUG_PLANE_Z);
    const midPt = bar3d.projectWorldToCss(tmpBarPawL, stageRect.width, stageRect.height);
    const halfMugCssH = Math.max(12, midPt.y - rimPt.y);

    // Unproject the desired mug-belly center `(mouthCssX, mouthCssY + 14 + halfMugCssH)` onto Z plane:
    // +14px leaves the pink nose AND lapping pink tongue clearly visible right over the top foam rim!
    bar3d.unprojectCssToWorldAtZ(
      mouthCssX,
      mouthCssY + 14 + halfMugCssH,
      SIP_MUG_PLANE_Z,
      stageRect.width,
      stageRect.height,
      tmpBarMouth,
    );

    outPos.set(tmpBarMouth.x, tmpBarMouth.y - 0.115 * mugScale, SIP_MUG_PLANE_Z);
    return mugScale;
  }

  /**
   * Reverse camera bridge: maps ANY live 3D prop world coordinate in `bar3d` (espresso handle,
   * lifted milk pitcher, spinning electric frother wand, gliding saucer, pouring pitcher handle)
   * directly into a cat's exact 3D paw coordinates so paws physically grip props with ZERO air-waving!
   */
  function barWorldToCatPawWorld(
    barWorld: THREE.Vector3,
    cat: KuroCatEngine3D | null,
    catCanvas: HTMLCanvasElement,
    pawSide: -1 | 1,
    fallback: { x: number; y: number; z: number },
  ): { x: number; y: number; z: number } {
    if (!cat || !bar3d || !stageEl) return fallback;
    const stageRect = stageEl.getBoundingClientRect();
    const catRect = catCanvas.getBoundingClientRect();
    if (stageRect.width < 16 || stageRect.height < 16 || catRect.width < 16 || catRect.height < 16) {
      return fallback;
    }

    const pt = bar3d.projectWorldToCss(barWorld, stageRect.width, stageRect.height);
    const localX = (pt.x - (catRect.left - stageRect.left)) / catRect.width;
    const localY = (pt.y - (catRect.top - stageRect.top)) / catRect.height;
    tmpCatRayNdc.set(localX * 2 - 1, -(localY * 2 - 1));

    const rig = cat as unknown as KuroCatRigBridge;
    catPawRaycaster.setFromCamera(tmpCatRayNdc, rig.camera);
    const ray = catPawRaycaster.ray;
    const targetZ = 0.74;
    const t = Math.abs(ray.direction.z) > 1e-5 ? (targetZ - ray.origin.z) / ray.direction.z : 0;
    tmpCatUnproj.copy(ray.origin).addScaledVector(ray.direction, t);

    return {
      x: pawSide === -1 ? clamp(tmpCatUnproj.x, -0.84, 0.28) : clamp(tmpCatUnproj.x, -0.28, 0.84),
      y: clamp(tmpCatUnproj.y, 0.44, 1.24),
      z: targetZ,
    };
  }

  interface SharedSipFrame {
    active: boolean;
    slotIdx: number;
    stage: SharedSipStage;
    catAHold: number;
    catASip: number;
    catAGulp: number;
    catBHold: number;
    catBSip: number;
    catBGulp: number;
    scale: number;
    rotX: number;
    rotY: number;
    rotZ: number;
    liquidFill: number;
    foamAlpha: number;
    artAlpha: number;
    remainingPct: number;
    pillText: string;
  }

  function updateCatPoses(dt: number, sip: SharedSipFrame): void {
    idleBreathPhase = (idleBreathPhase + dt * 1.7) % TAU;
    const workFreq = phase === 'coop_grind_froth' ? 4.2 : phase === 'coop_latte_art' ? 2.8 : 1.8;
    workRhythmPhase = (workRhythmPhase + dt * workFreq) % TAU;
    wristWigglePhase = (wristWigglePhase + dt * 3.6) % TAU;
    sipGulpPhase = (sipGulpPhase + dt * 3.4) % TAU;

    const breath = Math.sin(idleBreathPhase);
    const rhythm = Math.sin(workRhythmPhase);
    const rhythmCos = Math.cos(workRhythmPhase);

    if (catAVignetteCooldown > 0) {
      catAVignetteCooldown = Math.max(0, catAVignetteCooldown - dt);
    }
    if (ratingReactionTimer > 0) {
      ratingReactionTimer = Math.max(0, ratingReactionTimer - dt);
      if (ratingReactionTimer <= 0) ratingReactionTier = null;
    }

    // ── Cat A (Left Barista Station — 首席萃取师, drinks 2nd half 50% -> 0%!) ──
    let poseA: DuoChoreoPose | null = null;
    if (catAVignetteCooldown <= 0 || sip.active) {
      if (latteStudio?.isOpen()) {
        poseA = {
          active: true,
          shiftX: 0.14,
          hunchZ: 0.06,
          squash: -0.02 + breath * 0.014,
          headYaw: 0.22,
          headPitch: 0.10,
          headRoll: 0.05,
          gazeX: 0.65,
          gazeY: -0.20,
          happyArc: true,
          blush: 0.35,
          rightPawWorld: { x: 0.56, y: 0.84, z: 0.74 },
          leftPawWorld: { x: 0.14, y: 0.80, z: 0.66 },
          tailSpeedBoost: 0.6,
        };
      } else if (sip.active) {
        if (sip.stage === 'cat_a') {
          // Cat A cradling the half-drunk mug with BOTH paws right at mouth & finishing the 2nd half!
          const hold = clamp(sip.catAHold, 0, 1);
          const gulp = sip.catAGulp;
          const sipEnv = sip.catASip;
          poseA = {
            active: true,
            shiftX: 0,
            hunchZ: 0.09 * hold,
            squash: -0.03 * hold + gulp * 0.026,
            headYaw: 0,
            headPitch: 0.16 * hold + gulp * 0.05,
            headRoll: Math.sin(sipGulpPhase * 0.5) * 0.05 * sipEnv,
            gazeX: 0,
            gazeY: -0.26 * hold,
            happyArc: sipEnv > 0.20,
            blush: 0.95 * hold,
            lickTongue: sipEnv > 0.15 ? 0.78 * (0.62 + 0.38 * Math.max(0, Math.sin(sipGulpPhase))) : 0,
            lickSweepX: Math.sin(sipGulpPhase) * 0.024,
            leftPawWorld: { x: -0.29, y: mix(0.82, 1.08, hold), z: 0.74 },
            rightPawWorld: { x: 0.29, y: mix(0.82, 1.08, hold), z: 0.74 },
            tailSpeedBoost: 2.3,
            tailWagBoost: 0.58,
          };
        } else if (sip.stage === 'handoff') {
          // Smoothly square up front-and-center early during handoff so Cat A is already dead-center before catching!
          const hold = clamp(sip.catAHold, 0, 1);
          poseA = {
            active: true,
            shiftX: mix(0.08, 0, hold),
            hunchZ: 0.08,
            squash: -0.02,
            headYaw: mix(0.18, 0, hold),
            headPitch: 0.13,
            headRoll: 0.04 * (1 - hold),
            gazeX: mix(0.45, 0, hold),
            gazeY: -0.24,
            wideEyes: 0.55 * (1 - hold),
            happyArc: hold > 0.45,
            blush: 0.55,
            leftPawWorld: { x: mix(-0.24, -0.29, hold), y: mix(0.96, 1.06, hold), z: 0.74 },
            rightPawWorld: { x: mix(0.36, 0.29, hold), y: mix(1.00, 1.06, hold), z: 0.76 },
            tailSpeedBoost: 1.9,
            tailWagBoost: 0.42,
          };
        } else if (sip.stage === 'return') {
          // Both cats beaming happily after polishing off half-and-half!
          poseA = {
            active: true,
            shiftX: 0.06,
            hunchZ: 0.03,
            squash: -0.04 + Math.abs(rhythm) * 0.028,
            headYaw: 0.20,
            headPitch: -0.02,
            headRoll: 0.07 * rhythm,
            gazeX: 0.58,
            gazeY: 0.02,
            happyArc: true,
            blush: 0.78,
            tailSpeedBoost: 2.2,
            tailWagBoost: 0.52,
          };
        } else {
          // Watching Cat B drink the 1st half eagerly ("记得给我留一半呀！")
          poseA = {
            active: true,
            shiftX: 0.14,
            hunchZ: 0.06,
            squash: -0.01 + breath * 0.016,
            headYaw: 0.32,
            headPitch: 0.05,
            headRoll: 0.05 * breath,
            gazeX: 0.85,
            gazeY: -0.08,
            wideEyes: 0.58,
            blush: 0.30,
            leftPawWorld: { x: -0.18, y: 0.84, z: 0.66 },
            rightPawWorld: { x: 0.32, y: 0.88 + Math.abs(breath) * 0.04, z: 0.72 },
            tailSpeedBoost: 1.4,
            tailWagBoost: 0.32,
          };
        }
      } else if (phase === 'coop_grind_froth') {
        // Leaning left, left paw pixel-locked right onto the vibrating 3D espresso portafilter handle!
        const espPawL = bar3d
          ? barWorldToCatPawWorld(
              bar3d.getEspressoGripWorldPos(tmpPropWorld),
              catA,
              canvasA,
              -1,
              { x: -0.64, y: 0.78, z: 0.74 },
            )
          : { x: -0.64, y: 0.78, z: 0.74 };
        poseA = {
          active: true,
          shiftX: -0.26 + rhythm * 0.02,
          hunchZ: 0.10,
          squash: 0.02 + Math.abs(rhythm) * 0.02,
          headYaw: -0.32 + rhythm * 0.03,
          headPitch: 0.16,
          headRoll: -0.06 + rhythmCos * 0.03,
          gazeX: -0.64,
          gazeY: -0.44,
          wideEyes: 0.25,
          leftPawWorld: espPawL,
          tailSpeedBoost: 1.4,
          tailWagBoost: 0.32,
        };
      } else if (phase === 'coop_handoff') {
        const p = clamp(phaseTime / PHASE_DURATIONS.coop_handoff, 0, 1);
        const s = smoothstep(0.05, 0.92, p);
        // Right paw physically tracks the left edge of the gliding espresso mug across the oak bar!
        let pushPawR = { x: mix(-0.12, 0.68, s), y: 0.62, z: 0.74 };
        if (bar3d) {
          bar3d.getActiveMugWorldPos(tmpPropWorld);
          tmpPropWorld.x -= 0.15;
          tmpPropWorld.y += 0.09;
          pushPawR = barWorldToCatPawWorld(tmpPropWorld, catA, canvasA, 1, pushPawR);
        }
        poseA = {
          active: true,
          shiftX: mix(-0.14, 0.22, s),
          hunchZ: 0.08,
          squash: -0.02,
          headYaw: mix(-0.10, 0.34, s),
          headPitch: 0.10,
          headRoll: 0.07 * s,
          gazeX: mix(-0.1, 0.78, s),
          gazeY: -0.30,
          happyArc: s > 0.65,
          rightPawWorld: pushPawR,
          tailSpeedBoost: 1.5,
        };
      } else if (phase === 'coop_latte_art') {
        // Leaning right, right paw pixel-locked onto the left rim of the center saucer steadying the cup!
        const steadyPawR = barWorldToCatPawWorld(
          tmpPropWorld.set(CENTER_MUG_X - 0.17, BAR_TOP_Y + 0.06, CENTER_MUG_Z),
          catA,
          canvasA,
          1,
          { x: 0.68, y: 0.58, z: 0.74 },
        );
        poseA = {
          active: true,
          shiftX: 0.18,
          hunchZ: 0.07,
          squash: -0.01 + breath * 0.014,
          headYaw: 0.24,
          headPitch: 0.14,
          headRoll: 0.05 + Math.sin(wristWigglePhase * 0.5) * 0.03,
          gazeX: 0.66,
          gazeY: -0.36,
          blush: 0.30,
          rightPawWorld: steadyPawR,
          tailSpeedBoost: 1.1,
          tailWagBoost: 0.25,
        };
      } else if (phase === 'serve_and_taste') {
        // Watching finished cup slide onto tray right before half-and-half tasting begins
        poseA = {
          active: true,
          shiftX: 0.14,
          hunchZ: 0.04,
          squash: -0.03 + Math.abs(rhythm) * 0.02,
          headYaw: 0.26,
          headPitch: 0.04,
          headRoll: 0.06 * rhythm,
          gazeX: 0.72,
          gazeY: -0.14,
          happyArc: true,
          blush: 0.55,
          tailSpeedBoost: 1.8,
          tailWagBoost: 0.42,
        };
      } else if (ratingReactionTimer > 0 && ratingReactionTier === 'dark_cuisine') {
        // Adorable embarrassed apology after serving 💀 黑暗料理!
        poseA = {
          active: true,
          shiftX: -0.06,
          hunchZ: 0.12,
          squash: 0.06,
          headYaw: 0.16,
          headPitch: 0.26,
          headRoll: -0.10 + breath * 0.03,
          gazeX: 0.35,
          gazeY: -0.58,
          blush: 0.88,
          tailSpeedBoost: 0.15,
        };
      } else if (ratingReactionTimer > 0 && ratingReactionTier === 'michelin_3paw') {
        // Proud Michelin 3-Paw triumph!
        poseA = {
          active: true,
          shiftX: 0.08,
          hunchZ: 0.02,
          squash: -0.05 + Math.abs(rhythm) * 0.03,
          headYaw: 0.18,
          headPitch: -0.05,
          headRoll: 0.09 * rhythm,
          gazeX: 0.50,
          gazeY: 0.06,
          happyArc: true,
          blush: 0.92,
          tailSpeedBoost: 2.5,
          tailWagBoost: 0.62,
        };
      } else {
        // Cozy idle_ready barista stance behind left counter
        poseA = {
          active: true,
          shiftX: 0.02 + breath * 0.02,
          hunchZ: 0.02,
          squash: breath * 0.015,
          headYaw: 0.12 + breath * 0.06,
          headPitch: 0.04,
          headRoll: breath * 0.03,
          gazeX: 0.28 + breath * 0.15,
          gazeY: -0.10,
          tailSpeedBoost: 0.35,
        };
      }
      catA?.setDuoChoreoPose(poseA);
    }

    // ── Cat B (Right Latte Artist & Taster Station — drinks 1st half 100% -> 50%, then hands to Cat A!) ──
    let poseB: DuoChoreoPose;
    if (latteStudio?.isOpen()) {
      poseB = {
        active: true,
        shiftX: -0.16,
        hunchZ: 0.08,
        squash: -0.02 + breath * 0.015,
        headYaw: -0.24,
        headPitch: 0.12,
        headRoll: -0.05,
        gazeX: -0.68,
        gazeY: -0.28,
        wideEyes: 0.68,
        blush: 0.35,
        leftPawWorld: { x: -0.64, y: 0.98 + breath * 0.04, z: 0.74 },
        rightPawWorld: { x: -0.06, y: 0.82, z: 0.66 },
        tailSpeedBoost: 1.0,
      };
    } else if (sip.active) {
      if (sip.stage === 'cat_b') {
        // Cat B cradling the full mug with BOTH paws dead-center at mouth & drinking the 1st half!
        const hold = clamp(sip.catBHold, 0, 1);
        const gulp = sip.catBGulp;
        const sipEnv = sip.catBSip;
        poseB = {
          active: true,
          shiftX: 0,
          hunchZ: 0.09 * hold,
          squash: -0.03 * hold + gulp * 0.026,
          headYaw: 0,
          headPitch: 0.16 * hold + gulp * 0.05,
          headRoll: Math.sin(sipGulpPhase * 0.5) * 0.05 * sipEnv,
          gazeX: 0,
          gazeY: -0.26 * hold,
          happyArc: sipEnv > 0.20,
          blush: 0.95 * hold,
          lickTongue: sipEnv > 0.15 ? 0.78 * (0.62 + 0.38 * Math.max(0, Math.sin(sipGulpPhase))) : 0,
          lickSweepX: Math.sin(sipGulpPhase) * 0.024,
          leftPawWorld: { x: -0.29, y: mix(0.82, 1.08, hold), z: 0.74 },
          rightPawWorld: { x: 0.29, y: mix(0.82, 1.08, hold), z: 0.74 },
          tailSpeedBoost: 2.3,
          tailWagBoost: 0.58,
        };
      } else if (sip.stage === 'handoff') {
        // Sweeping left to hand the half-full mug warmly across to Cat A!
        const hold = clamp(sip.catBHold, 0, 1);
        poseB = {
          active: true,
          shiftX: mix(-0.16, 0, hold),
          hunchZ: 0.08,
          squash: -0.02,
          headYaw: mix(-0.30, 0, hold),
          headPitch: 0.08,
          headRoll: -0.06 * (1 - hold),
          gazeX: mix(-0.78, 0, hold),
          gazeY: -0.18,
          happyArc: true,
          blush: 0.65,
          leftPawWorld: { x: mix(-0.56, -0.29, hold), y: mix(1.02, 1.08, hold), z: 0.76 },
          rightPawWorld: { x: mix(0.06, 0.29, hold), y: mix(0.86, 1.08, hold), z: 0.70 },
          tailSpeedBoost: 1.9,
          tailWagBoost: 0.45,
        };
      } else {
        // Watching Cat A happily polish off the 2nd half + celebrating together!
        poseB = {
          active: true,
          shiftX: -0.14,
          hunchZ: 0.04,
          squash: -0.03 + Math.abs(rhythm) * 0.024,
          headYaw: -0.30,
          headPitch: 0.02,
          headRoll: -0.06 * rhythm,
          gazeX: -0.82,
          gazeY: -0.04,
          happyArc: true,
          blush: 0.76,
          leftPawWorld: { x: -0.28, y: 0.86 + Math.abs(rhythm) * 0.04, z: 0.70 },
          rightPawWorld: { x: 0.20, y: 0.84, z: 0.66 },
          tailSpeedBoost: 2.1,
          tailWagBoost: 0.50,
        };
      }
    } else if (phase === 'coop_grind_froth') {
      // Cat B physically cradles the lifted 3D stainless milk pitcher (LEFT paw)
      // while gripping & swirling the spinning 3D electric milk frother whisk (RIGHT paw)!
      const pitcherPawL = bar3d
        ? barWorldToCatPawWorld(
            bar3d.getPitcherLeftGripWorldPos(tmpPropWorld),
            catB,
            canvasB,
            -1,
            { x: -0.24, y: 0.86, z: 0.74 },
          )
        : { x: -0.24, y: 0.86, z: 0.74 };
      const frotherPawR = bar3d
        ? barWorldToCatPawWorld(
            bar3d.getFrotherGripWorldPos(tmpPropWorld),
            catB,
            canvasB,
            1,
            { x: 0.22, y: 1.02, z: 0.74 },
          )
        : { x: 0.22, y: 1.02, z: 0.74 };
      poseB = {
        active: true,
        shiftX: 0.02 + rhythmCos * 0.015,
        hunchZ: 0.08,
        squash: 0.01 + Math.abs(rhythm) * 0.018,
        headYaw: -0.04 + rhythm * 0.03,
        headPitch: 0.17,
        headRoll: 0.04 + rhythmCos * 0.03,
        gazeX: -0.06,
        gazeY: -0.46,
        blush: 0.30,
        leftPawWorld: pitcherPawL,
        rightPawWorld: frotherPawR,
        tailSpeedBoost: 1.4,
        tailWagBoost: 0.32,
      };
    } else if (phase === 'coop_handoff') {
      const p = clamp(phaseTime / PHASE_DURATIONS.coop_handoff, 0, 1);
      const s = smoothstep(0.05, 0.95, p);
      // Left paw reaches cleanly onto the center coaster / pitcher ready to pour!
      const catchPawL = barWorldToCatPawWorld(
        tmpPropWorld.set(CENTER_MUG_X + 0.22, BAR_TOP_Y + 0.12, CENTER_MUG_Z),
        catB,
        canvasB,
        -1,
        { x: -0.58, y: 0.68, z: 0.74 },
      );
      poseB = {
        active: true,
        shiftX: mix(-0.10, -0.22, s),
        hunchZ: 0.08,
        squash: -0.02,
        headYaw: -0.32,
        headPitch: 0.12,
        headRoll: -0.07 * s,
        gazeX: -0.76,
        gazeY: -0.32,
        wideEyes: 0.52,
        leftPawWorld: catchPawL,
        tailSpeedBoost: 1.4,
      };
    } else if (phase === 'coop_latte_art') {
      // Cat B's left paw pixel-locked DIRECTLY onto the tilted 3D milk pitcher handle while pouring!
      const pourPawL = bar3d
        ? barWorldToCatPawWorld(
            bar3d.getPitcherHandleWorldPos(tmpPropWorld),
            catB,
            canvasB,
            -1,
            { x: -0.66, y: 0.92, z: 0.74 },
          )
        : { x: -0.66, y: 0.92, z: 0.74 };
      const wigX = Math.sin(wristWigglePhase) * 0.06;
      poseB = {
        active: true,
        shiftX: -0.22,
        hunchZ: 0.09,
        squash: 0.01,
        headYaw: -0.24,
        headPitch: 0.16,
        headRoll: -0.06 + wigX * 0.45,
        gazeX: -0.68,
        gazeY: -0.38,
        wideEyes: 0.76,
        blush: 0.35,
        leftPawWorld: pourPawL,
        tailSpeedBoost: 1.2,
        tailWagBoost: 0.24,
      };
    } else if (phase === 'serve_and_taste') {
      // Watching the completed cup glide onto the tray before lifting to share half-and-half
      poseB = {
        active: true,
        shiftX: -0.06,
        hunchZ: 0.06,
        squash: -0.03,
        headYaw: -0.14,
        headPitch: 0.12,
        headRoll: 0.04,
        gazeX: -0.35,
        gazeY: -0.32,
        wideEyes: 0.62,
        blush: 0.45,
        tailSpeedBoost: 1.8,
      };
    } else if (ratingReactionTimer > 0 && ratingReactionTier === 'dark_cuisine') {
      // Hilarious shocked shudder after rating 💀 黑暗料理!
      poseB = {
        active: true,
        shiftX: 0.06,
        hunchZ: -0.04,
        squash: 0.05 + Math.abs(rhythm) * 0.03,
        headYaw: -0.12,
        headPitch: -0.10,
        headRoll: Math.sin(workRhythmPhase * 2.2) * 0.14,
        gazeX: -0.45,
        gazeY: 0.12,
        wideEyes: 1.0,
        angry: 0.45,
        tailSpeedBoost: 2.6,
        tailWagBoost: 0.18,
      };
    } else if (ratingReactionTimer > 0 && ratingReactionTier === 'abstract_art') {
      // Puzzled tilted-head art critic studying the abstract latte art!
      poseB = {
        active: true,
        shiftX: -0.04,
        hunchZ: 0.05,
        squash: breath * 0.015,
        headYaw: -0.18,
        headPitch: 0.08,
        headRoll: 0.20 + breath * 0.04,
        gazeX: -0.60,
        gazeY: -0.18,
        wideEyes: 0.72,
        tailSpeedBoost: 0.9,
      };
    } else if (ratingReactionTimer > 0 && ratingReactionTier === 'michelin_3paw') {
      // Ecstatic Michelin 3-Paw celebration!
      poseB = {
        active: true,
        shiftX: -0.08,
        hunchZ: 0.02,
        squash: -0.05 + Math.abs(rhythm) * 0.03,
        headYaw: -0.18,
        headPitch: -0.04,
        headRoll: -0.09 * rhythm,
        gazeX: -0.50,
        gazeY: 0.06,
        happyArc: true,
        blush: 0.96,
        tailSpeedBoost: 2.5,
        tailWagBoost: 0.62,
      };
    } else {
      // Cozy idle_ready partner stance beside the milk pitcher & 3-cup tray
      poseB = {
        active: true,
        shiftX: -0.02 - breath * 0.02,
        hunchZ: 0.02,
        squash: -breath * 0.015,
        headYaw: -0.14 - breath * 0.06,
        headPitch: 0.04,
        headRoll: -breath * 0.03,
        gazeX: -0.28 - breath * 0.15,
        gazeY: -0.10,
        tailSpeedBoost: 0.35,
      };
    }
    catB?.setDuoChoreoPose(poseB);
  }

  function makeIdleSipFrame(): SharedSipFrame {
    return {
      active: false,
      slotIdx: -1,
      stage: 'none',
      catAHold: 0,
      catASip: 0,
      catAGulp: 0,
      catBHold: 0,
      catBSip: 0,
      catBGulp: 0,
      scale: 0.96,
      rotX: 0.16,
      rotY: 0,
      rotZ: 0,
      liquidFill: 0.96,
      foamAlpha: 1,
      artAlpha: 1,
      remainingPct: 100,
      pillText: '',
    };
  }

  /**
   * Evaluates the unified 2-Act "Half-and-Half" Dual-Cat Sipping Relay:
   *  - Act 1 (0.00..1.90s): Cat B drinks 1st half (100% -> 50%) right at Cat B's live mouth/paws
   *  - Pass  (1.90..2.70s): Half-full 3D mug tilts & glides across to Cat A (showing 50% remaining!)
   *  - Act 2 (2.70..4.85s): Cat A drinks 2nd half (50% -> 0%!) right at Cat A's live mouth/paws
   *  - Return(4.85..5.55s): Empty mug glides smoothly back to tray while both cats celebrate!
   */
  function evaluateSharedSip(
    t: number,
    dt: number,
    slotIdx: number,
    drink: CafeDrinkSpec,
    customCanvas: HTMLCanvasElement | null,
    drewManually: boolean,
  ): SharedSipFrame {
    const frame = makeIdleSipFrame();
    if (!bar3d || slotIdx < 0 || slotIdx >= bar3d.traySlots.length) return frame;

    const origin = bar3d.traySlots[slotIdx].pos;
    const scaleB = computeCatSipAnchor(catB, canvasB, FALLBACK_CAT_B_SIP_POS, catBSipAnchorPos);
    const scaleA = computeCatSipAnchor(catA, canvasA, FALLBACK_CAT_A_SIP_POS, catASipAnchorPos);
    const nameA = getStationDisplayName('a');
    const nameB = getStationDisplayName('b');

    frame.active = true;
    frame.slotIdx = slotIdx;

    const prevStage = currentSipStage;

    if (t < SIP_PASS_START) {
      // ── Act 1: Cat B slowly savors FIRST HALF (100% -> 50%) ──
      frame.stage = 'cat_b';
      const lift = smoothstep(0.0, SIP_ACT1_LIFT_END, t);
      frame.catBHold = smoothstep(0.10, SIP_ACT1_LIFT_END, t);
      frame.catBSip = smoothstep(0.80, 1.08, t) * (1 - smoothstep(3.30, SIP_PASS_START, t));
      const gulpWave = 0.52 + 0.48 * Math.max(0, Math.sin(sipGulpPhase));
      frame.catBGulp = frame.catBSip * gulpWave;

      const drain1 = smoothstep(0.95, 3.45, t);
      frame.liquidFill = mix(0.96, 0.50, drain1);
      frame.foamAlpha = mix(1.0, 0.86, drain1);
      frame.artAlpha = mix(1.0, 0.72, drain1);
      frame.remainingPct = Math.round(mix(100, 50, drain1));
      frame.pillText = `😋 ${nameB}喝前半杯 · 剩 ${frame.remainingPct}%`;

      sipWorldPos.set(
        mix(origin.x, catBSipAnchorPos.x, lift),
        mix(origin.y + 0.02, catBSipAnchorPos.y, lift) +
          Math.sin(lift * Math.PI) * 0.05 +
          frame.catBGulp * 0.018,
        mix(origin.z, catBSipAnchorPos.z, lift),
      );
      frame.scale = mix(0.88, scaleB, lift);
      frame.rotX = mix(0.16, 0.14 - 0.22 * frame.catBGulp, lift);
      frame.rotY = 0.06 * lift;
      frame.rotZ = 0.04 * Math.sin(sipGulpPhase * 0.5) * frame.catBSip;

      if (t >= 1.05 && sipCueStep < 1) {
        sipCueStep = 1;
        audio?.playSipSound();
        spawnCatFx(catB, 'heart', 2);
        // Open unified 5-tier friend rating picker right beneath the oak bar!
        if (!reviewShownForSip && !ratingPickerOpen) {
          openFriendRatingPicker(drink, customCanvas, drewManually);
        }
      }
      if (t >= 1.75 && sipCueStep < 2) {
        sipCueStep = 2;
        showBubble('a', '好喝吗？记得给我留一半呀！👀', 2800, 'default');
      }
      if (t >= 2.45 && sipCueStep < 3) {
        sipCueStep = 3;
        audio?.playSipSound();
        spawnCatFx(catB, 'sparkle', 2);
      }

      sipVfxCooldown -= dt;
      if (sipVfxCooldown <= 0 && frame.catBSip > 0.35) {
        sipVfxCooldown = 0.95;
        spawnCatFx(catB, Math.random() < 0.6 ? 'heart' : 'sparkle', 1);
      }
    } else if (t < SIP_PASS_END) {
      // ── Bridge: Gracefully pass the HALF-FULL 3D cup from Cat B -> Cat A! ──
      frame.stage = 'handoff';
      const passU = smoothstep(SIP_PASS_START, SIP_PASS_END, t);
      frame.catBHold = 1 - smoothstep(SIP_PASS_START, SIP_PASS_START + 0.55, t);
      frame.catAHold = smoothstep(SIP_PASS_START + 0.25, SIP_PASS_END - 0.12, t);
      frame.liquidFill = 0.50;
      frame.foamAlpha = 0.86;
      frame.artAlpha = 0.72;
      frame.remainingPct = 50;
      frame.pillText = `🤝 留一半 50% · 递给${nameA}！`;

      sipWorldPos.set(
        mix(catBSipAnchorPos.x, catASipAnchorPos.x, passU),
        mix(catBSipAnchorPos.y, catASipAnchorPos.y, passU) + Math.sin(passU * Math.PI) * 0.09,
        mix(catBSipAnchorPos.z, catASipAnchorPos.z, passU),
      );
      frame.scale = mix(scaleB, scaleA, passU);
      // Tilt gently toward viewer mid-pass so user clearly sees HALF the coffee remaining inside!
      frame.rotX = 0.14 + Math.sin(passU * Math.PI) * 0.28;
      frame.rotY = mix(0.06, -0.06, passU);
      frame.rotZ = Math.sin(passU * Math.PI) * 0.10;

      if (sipCueStep < 4) {
        sipCueStep = 4;
        audio?.playPourDrop();
        catB?.kickDuoImpulse(-0.08, 0, -0.10, 0);
        showBubble('b', '超顺口！剩下一半给你喝啦 ☕→', 2800, 'sweet');
        showBubble('a', '耶！一人一半，感情不散 🐱💖', 3200, 'proud');
      }
    } else if (t < SIP_ACT2_END) {
      // ── Act 2: Cat A slowly savors SECOND HALF (50% -> 0%!) ──
      frame.stage = 'cat_a';
      frame.catAHold = 1;
      frame.catASip = smoothstep(SIP_PASS_END + 0.12, SIP_PASS_END + 0.42, t) * (1 - smoothstep(SIP_ACT2_END - 0.42, SIP_ACT2_END, t));
      const gulpWave = 0.52 + 0.48 * Math.max(0, Math.sin(sipGulpPhase));
      frame.catAGulp = frame.catASip * gulpWave;

      const drain2 = smoothstep(SIP_PASS_END + 0.28, SIP_ACT2_END - 0.35, t);
      frame.liquidFill = mix(0.50, 0.08, drain2);
      frame.foamAlpha = mix(0.86, 0.14, smoothstep(0.15, 1.0, drain2));
      frame.artAlpha = mix(0.72, 0.08, smoothstep(0.10, 0.92, drain2));
      frame.remainingPct = Math.round(mix(50, 0, drain2));
      frame.pillText =
        frame.remainingPct <= 3
          ? '💖 一人一半 · 全部光盘！'
          : `😋 ${nameA}喝后半杯 · 剩 ${frame.remainingPct}%`;

      sipWorldPos.set(
        catASipAnchorPos.x,
        catASipAnchorPos.y + frame.catAGulp * 0.018,
        catASipAnchorPos.z,
      );
      frame.scale = scaleA;
      frame.rotX = 0.14 - 0.22 * frame.catAGulp;
      frame.rotY = -0.06;
      frame.rotZ = -0.04 * Math.sin(sipGulpPhase * 0.5) * frame.catASip;

      if (t >= SIP_PASS_END + 0.42 && sipCueStep < 5) {
        sipCueStep = 5;
        audio?.playSipSound();
        spawnCatFx(catA, 'heart', 2);
      }
      if (t >= SIP_PASS_END + 1.65 && sipCueStep < 6) {
        sipCueStep = 6;
        audio?.playSipSound();
        spawnCatFx(catA, 'sparkle', 2);
      }
      if (t >= SIP_PASS_END + 2.75 && !reviewShownForSip) {
        // In live multiplayer, if either player already rated & the 5s wait timer is running,
        // NEVER cut the 5s timer short here! Only auto-default when NEITHER player has rated.
        if (isLivePeerCoop()) {
          if (localRatingPaws === null && peerRatingPaws === null && ratingWaitTimer === null) {
            if (!activeRatingContext) {
              activeRatingContext = {
                drink,
                customCanvas: customCanvas ? cloneCanvasSnapshot(customCanvas, 112) : null,
                drewManually,
                logId: null,
                prevScore: 0,
              };
            }
            finalizeDualRating(true);
          }
        } else {
          if (!activeRatingContext) {
            activeRatingContext = {
              drink,
              customCanvas: customCanvas ? cloneCanvasSnapshot(customCanvas, 112) : null,
              drewManually,
              logId: null,
              prevScore: 0,
            };
          }
          submitFriendRating(drewManually ? 'michelin_3paw' : 'fish_reward', true);
        }
      }

      sipVfxCooldown -= dt;
      if (sipVfxCooldown <= 0 && frame.catASip > 0.35) {
        sipVfxCooldown = 0.95;
        spawnCatFx(catA, Math.random() < 0.6 ? 'heart' : 'sparkle', 1);
      }
    } else {
      // ── Finale: Empty mug glides smoothly back to tray while both cats cheer! ──
      frame.stage = 'return';
      const retU = smoothstep(SIP_ACT2_END, SHARED_SIP_DUR, t);
      frame.catAHold = 1 - smoothstep(SIP_ACT2_END, SIP_ACT2_END + 0.45, t);
      frame.liquidFill = 0.08;
      frame.foamAlpha = 0.14;
      frame.artAlpha = 0.08;
      frame.remainingPct = 0;
      frame.pillText = '💖 一人一半 · 全部光盘！';

      sipWorldPos.set(
        mix(catASipAnchorPos.x, origin.x, retU),
        mix(catASipAnchorPos.y, origin.y + 0.02, retU) + Math.sin(retU * Math.PI) * 0.08,
        mix(catASipAnchorPos.z, origin.z, retU),
      );
      frame.scale = mix(scaleA, 0.88, retU);
      frame.rotX = mix(0.14, 0.16, retU);
      frame.rotY = mix(-0.06, 0, retU);
      frame.rotZ = 0;

      if (sipCueStep < 7) {
        sipCueStep = 7;
        if (ratingReactionTier !== 'dark_cuisine') {
          audio?.playPetPurr();
          spawnCatFx(catA, 'sparkle', 3);
          spawnCatFx(catB, 'sparkle', 3);
        }
      }
    }

    // Update live auto-rate countdown on the 5-tier rating picker while open during tasting
    // (When live multiplayer 5s wait timer is active, tick() owns the 5s countdown UI instead!)
    if (ratingPickerOpen && !reviewShownForSip && !(isLivePeerCoop() && ratingWaitTimer !== null)) {
      const autoAt = SIP_PASS_END + 2.75;
      const totalWin = autoAt - 1.05;
      const remModel = Math.max(0.1, autoAt - t);
      const remReal = remModel / paceScale;
      if (isLivePeerCoop()) {
        ratingPickerSubEl.textContent = `${Math.ceil(remReal)}s 后自动结算`;
      } else {
        ratingPickerSubEl.textContent = `${Math.ceil(remReal)}s 后默认好评`;
      }
      ratingPickerFillEl.style.width = `${clamp((remModel / totalWin) * 100, 0, 100).toFixed(1)}%`;
    }

    currentSipStage = frame.stage;
    if (prevStage !== currentSipStage) {
      syncUiState();
    }
    return frame;
  }

  function stepChoreography(dt: number): SharedSipFrame {
    const stepDt = dt * paceScale;
    // Direct half-and-half tasting flow (clicking any cup on the 3D tray or sidebar button!)
    if (directTasteMode && directTasteSlotIdx >= 0 && bar3d) {
      directTasteTime += stepDt;
      const slot = bar3d.traySlots[directTasteSlotIdx];
      const frame = slot?.drink
        ? evaluateSharedSip(
            directTasteTime,
            stepDt,
            directTasteSlotIdx,
            slot.drink,
            slot.customArtCanvas,
            slot.drewManually,
          )
        : makeIdleSipFrame();

      if (directTasteTime >= SHARED_SIP_DUR) {
        // Preserve drink/latte thumbnail for any pending 5s dual rating before clearing the finished cup!
        ensureActiveRatingContextForCurrentCup();
        const finishedSlotIdx = directTasteSlotIdx;
        directTasteMode = false;
        directTasteSlotIdx = -1;
        currentSipStage = 'none';
        if (finishedSlotIdx >= 0) {
          bar3d.applyDrinkToTraySlot(finishedSlotIdx, null, null, false);
        }
        bar3d.clearSipMugVisuals();
        syncUiState();
      }
      return frame;
    }

    // Standard 5-phase dual-cat co-op state machine
    if (phase === 'idle_ready' || phasePausedForStudio) {
      currentSipStage = 'none';
      return makeIdleSipFrame();
    }

    phaseTime += stepDt;

    if (phase === 'coop_grind_froth') {
      pourDropCooldown -= dt;
      if (pourDropCooldown <= 0 && phaseTime > 0.6 && phaseTime < PHASE_DURATIONS.coop_grind_froth - 0.5) {
        pourDropCooldown = 1.05;
        audio?.playPourDrop();
      }
      syncUiState();
      if (phaseTime >= PHASE_DURATIONS.coop_grind_froth) {
        enterPhase('coop_handoff', { preserveCustomArt: Boolean(pendingCustomArt) });
      }
      return makeIdleSipFrame();
    }

    if (phase === 'coop_handoff') {
      syncUiState();
      if (phaseTime >= PHASE_DURATIONS.coop_handoff) {
        if (drinkSupportsLatteArt(activeDrink)) {
          enterPhase('coop_latte_art', { preserveCustomArt: Boolean(pendingCustomArt) });
        } else {
          enterPhase('serve_and_taste', { preserveCustomArt: false });
        }
      }
      return makeIdleSipFrame();
    }

    if (phase === 'coop_latte_art') {
      pourDropCooldown -= dt;
      if (pourDropCooldown <= 0 && phaseTime > 0.5 && phaseTime < PHASE_DURATIONS.coop_latte_art - 0.6) {
        pourDropCooldown = 0.95;
        audio?.playPourDrop();
      }
      syncUiState();
      if (phaseTime >= PHASE_DURATIONS.coop_latte_art) {
        enterPhase('serve_and_taste', { preserveCustomArt: Boolean(pendingCustomArt) });
      }
      return makeIdleSipFrame();
    }

    // phase === 'serve_and_taste'
    let sipFrame = makeIdleSipFrame();
    if (phaseTime >= SERVE_SLIDE_DUR && !serveLandedOnTray && bar3d) {
      serveLandedOnTray = true;
      bar3d.applyDrinkToTraySlot(
        serveTargetSlot,
        activeDrink,
        pendingCustomArt?.canvas ?? null,
        Boolean(pendingCustomArt?.drewManually),
      );
      const landedSlot = bar3d.traySlots[serveTargetSlot];
      bar3d.setSipMugDrink(activeDrink, landedSlot?.customArtCanvas ?? null);
      // Active mug resets to empty once cup lands on tray; free active 512² texture & pending canvas right away!
      bar3d.setActiveDrinkVisuals(activeDrink, null);
      clearPendingCustomArt();
      sippingSlotIdx = serveTargetSlot;
      todayCups += 1;
      renderStatsPanel();
    }

    if (serveLandedOnTray && sippingSlotIdx >= 0 && bar3d) {
      const tSip = phaseTime - SERVE_SLIDE_DUR;
      const landedSlot = bar3d.traySlots[sippingSlotIdx];
      sipFrame = evaluateSharedSip(
        tSip,
        stepDt,
        sippingSlotIdx,
        landedSlot?.drink ?? activeDrink,
        landedSlot?.customArtCanvas ?? null,
        Boolean(landedSlot?.drewManually),
      );
    }

    syncUiState();
    if (phaseTime >= PHASE_DURATIONS.serve_and_taste) {
      // Both cats finished drinking this cup (100% -> 50% -> 0%): snapshot rating context first,
      // then clear the consumed tray slot BEFORE entering idle_ready so the finished cup never
      // pops back full onto the wooden tray a second time!
      ensureActiveRatingContextForCurrentCup();
      const finishedSlotIdx = sippingSlotIdx >= 0 ? sippingSlotIdx : serveTargetSlot;
      if (finishedSlotIdx >= 0 && bar3d) {
        bar3d.applyDrinkToTraySlot(finishedSlotIdx, null, null, false);
      }
      clearPendingCustomArt();
      currentSipStage = 'none';
      enterPhase('idle_ready');
    }
    return sipFrame;
  }

  function tick(ts: number): void {
    if (disposed) return;
    const dt = lastFrameTs > 0 ? clamp((ts - lastFrameTs) / 1000, 0.001, 0.05) : 1 / 60;
    lastFrameTs = ts;

    const sipState = stepChoreography(dt);
    updateCatPoses(dt, sipState);

    // Keep the live 5s dual-rating wait countdown & progress bar smoothly ticking (even after sip finishes!)
    if (ratingPickerOpen && !ratingRevealed && isLivePeerCoop() && ratingWaitTimer !== null) {
      updateRatingPickerVisuals(false);
    }

    bar3d?.updateAndRender(dt, {
      phase,
      phaseTime,
      drink: activeDrink,
      serveTargetSlot,
      sippingSlotIdx: sipState.slotIdx,
      sipActive: sipState.active,
      sipWorldPos,
      sipScale: sipState.scale,
      sipRotX: sipState.rotX,
      sipRotY: sipState.rotY,
      sipRotZ: sipState.rotZ,
      sipLiquidFill: sipState.liquidFill,
      sipFoamAlpha: sipState.foamAlpha,
      sipArtAlpha: sipState.artAlpha,
      hasCustomArtReady: Boolean(pendingCustomArt),
    });

    // Position the live floating half-and-half remaining-level pill cleanly below the moving 3D mug
    if (sipState.active && bar3d && stageEl && !latteStudio?.isOpen()) {
      const rect = stageEl.getBoundingClientRect();
      tmpPillWorld.set(sipWorldPos.x, sipWorldPos.y - 0.05, sipWorldPos.z);
      const pt = bar3d.projectWorldToCss(tmpPillWorld, rect.width, rect.height);
      const pillH = sipPillEl.offsetHeight || 28;
      sipPillTextEl.textContent = sipState.pillText;
      sipPillFillEl.style.width = `${clamp(sipState.remainingPct, 0, 100)}%`;
      sipPillEl.style.left = `${clamp(pt.x, 106, rect.width - 106)}px`;
      sipPillEl.style.top = `${clamp(pt.y, 44, Math.max(44, rect.height - pillH - 10))}px`;
      sipPillEl.classList.add('is-visible');
    } else {
      sipPillEl.classList.remove('is-visible');
    }

    // Interactive floating CTA during Step 3 (`coop_latte_art`): ONLY for latte-art drinks after brewing finishes!
    const showIntervene =
      canOpenCoopLatteArtNow() && !phasePausedForStudio && !pendingCustomArt?.drewManually;
    if (showIntervene && bar3d && stageEl) {
      const rect = stageEl.getBoundingClientRect();
      tmpPillWorld.set(0, 0.0, 0.32);
      const barBottomPt = bar3d.projectWorldToCss(tmpPillWorld, rect.width, rect.height);
      const remModelSec = Math.max(0.1, PHASE_DURATIONS.coop_latte_art - phaseTime);
      const remRealSec = remModelSec / paceScale;
      const remPct = clamp((remModelSec / PHASE_DURATIONS.coop_latte_art) * 100, 0, 100);
      const btnH = latteInterveneBtnEl.offsetHeight || 34;
      const targetTop = desktopCfg
        ? clamp(Math.round(barBottomPt.y + 6), 54, Math.max(54, rect.height - btnH - 12))
        : Math.round(barBottomPt.y + 8);
      latteInterveneSubEl.textContent = `${Math.ceil(remRealSec)}s 后自动完成`;
      latteInterveneFillEl.style.width = `${remPct.toFixed(1)}%`;
      latteInterveneBtnEl.style.left = `${clamp(barBottomPt.x, 128, rect.width - 128)}px`;
      latteInterveneBtnEl.style.top = `${targetTop}px`;
      latteInterveneBtnEl.classList.add('is-visible');
    } else {
      latteInterveneBtnEl.classList.remove('is-visible');
    }

    rafId = window.requestAnimationFrame(tick);
  }

  function getHoverTipLabel(hit: BarHitKind): { text: string; worldPos: THREE.Vector3 } | null {
    if (!bar3d) return null;
    if (hit.startsWith('tray-')) {
      const idx = Number(hit.slice(5));
      const slot = bar3d.traySlots[idx];
      if (!slot || !slot.drink) return null;
      return {
        text: `😋 点击请双猫各喝一半 · ${slot.drink.emoji} ${slot.drink.zhName}`,
        worldPos: tmpHoverTipWorld.set(slot.pos.x, slot.pos.y + 0.30, slot.pos.z),
      };
    }
    if (hit === 'active-mug') {
      const tipText = canOpenCoopLatteArtNow()
        ? '🎨 冲煮完成！点击一起手绘拉花'
        : !drinkSupportsLatteArt(activeDrink)
          ? '☕ 无拉花特调（选带 🎨 饮品冲完可拉花）'
          : phase === 'idle_ready'
            ? '☕ 先点「开冲」冲煮完成后解锁一起拉花'
            : '☕ 冲煮中… 冲完马上解锁一起拉花';
      return {
        text: tipText,
        worldPos: tmpHoverTipWorld.set(CENTER_MUG_X, BAR_TOP_Y + 0.34, CENTER_MUG_Z),
      };
    }
    if (hit === 'bell') {
      return {
        text: '🔔 叮咚按铃召唤双猫',
        worldPos: tmpHoverTipWorld.set(BELL_POS.x, BELL_POS.y + 0.18, BELL_POS.z),
      };
    }
    if (hit === 'espresso' || hit === 'grinder') {
      return {
        text: '☕ 点击开始双猫协作出杯',
        worldPos: tmpHoverTipWorld.set(hit === 'espresso' ? ESPRESSO_MUG_X : GRINDER_X, BAR_TOP_Y + 0.56, 0),
      };
    }
    return null;
  }

  // Pointer event handlers on foreground 3D wide bar canvas
  const onBarPointerMove = (ev: PointerEvent) => {
    if (desktopCfg && barDragArmed?.started) return;
    if (!bar3d || latteStudio?.isOpen()) {
      hoverTipEl.classList.remove('is-visible');
      barCanvas.classList.remove('is-clickable');
      return;
    }
    const rect = barCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (ev.clientX - rect.left) / rect.width;
    const ny = (ev.clientY - rect.top) / rect.height;

    const hit = bar3d.raycastAt(nx, ny);
    bar3d.setHoveredHit(hit);

    if (hit) {
      const tip = getHoverTipLabel(hit);
      if (tip) {
        const pt = bar3d.projectWorldToCss(tip.worldPos, rect.width, rect.height);
        hoverTipEl.textContent = tip.text;
        hoverTipEl.style.left = `${clamp(pt.x, 96, rect.width - 96)}px`;
        hoverTipEl.style.top = `${clamp(pt.y, 44, rect.height - 60)}px`;
        hoverTipEl.classList.add('is-visible');
      } else {
        hoverTipEl.classList.remove('is-visible');
      }
      barCanvas.classList.add('is-clickable');
      return;
    }

    hoverTipEl.classList.remove('is-visible');
    // Pettable upper regions of Cat A or Cat B behind the compact bar
    const overCatA = nx >= 0.22 && nx <= 0.48 && ny >= 0.16 && ny <= 0.54;
    const overCatB = nx >= 0.52 && nx <= 0.78 && ny >= 0.16 && ny <= 0.54;
    barCanvas.classList.toggle('is-clickable', overCatA || overCatB);
  };

  let barDragArmed: { x: number; y: number; started: boolean } | null = null;

  function handleBarTapAt(clientX: number, clientY: number): void {
    if (!stageReady || !bar3d || latteStudio?.isOpen()) return;
    const rect = barCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    syncAudioVolume();

    const nx = (clientX - rect.left) / rect.width;
    const ny = (clientY - rect.top) / rect.height;
    const hit = bar3d.raycastAt(nx, ny);

    if (hit?.startsWith('tray-')) {
      const idx = Number(hit.slice(5));
      startDirectTasteOnSlot(idx);
      return;
    }
    if (hit === 'active-mug') {
      openRealLatteStudio();
      return;
    }
    if (hit === 'bell') {
      bar3d.pressBell();
      audio?.playServeBell();
      catA?.kickDuoImpulse(-0.14, -0.06, 0.08, 0);
      catB?.kickDuoImpulse(-0.14, -0.06, -0.08, 0);
      spawnCatFx(catA, 'sparkle', 2);
      spawnCatFx(catB, 'sparkle', 2);
      showBubble('a', '叮咚！首席萃取师随时待命 ☕', 2600, 'proud');
      showBubble('b', '拉花奶缸和试喝小勺都备好啦 ✨', 2600, 'sweet');
      return;
    }
    if (hit === 'espresso' || hit === 'grinder') {
      startFullCoopBrew();
      return;
    }

    // Petting Cat A or Cat B behind the compact bar!
    if (nx >= 0.22 && nx <= 0.48 && ny >= 0.16 && ny <= 0.54) {
      audio?.playPetPurr();
      catA?.kickDuoImpulse(-0.16, -0.05, 0.10, 0);
      spawnCatFx(catA, 'heart', 2);
      showBubble('a', '呼噜噜~ 摸摸头给能量，萃取风味直接 +100% ☕', 2800, 'proud');
    } else if (nx >= 0.52 && nx <= 0.78 && ny >= 0.16 && ny <= 0.54) {
      audio?.playPetPurr();
      catB?.kickDuoImpulse(-0.16, -0.05, -0.10, 0);
      spawnCatFx(catB, 'heart', 2);
      showBubble('b', '呼噜~ 手感拉满了！快让我拉个猫爪花给你看 🎨', 2800, 'sweet');
    }
  }

  const onBarPointerDown = (ev: PointerEvent) => {
    if (!bar3d || latteStudio?.isOpen()) return;
    if (desktopCfg && (ev.button === 1 || (ev.button === 0 && ev.altKey))) {
      ev.preventDefault();
      barDragArmed = null;
      desktopCfg.onDragWindowRequested();
      return;
    }
    if (ev.button !== 0) return;
    if (desktopCfg) {
      ev.preventDefault();
      barDragArmed = { x: ev.clientX, y: ev.clientY, started: false };
      return;
    }
    handleBarTapAt(ev.clientX, ev.clientY);
  };

  const onWindowBarPointerMove = (ev: PointerEvent) => {
    if (!desktopCfg || !barDragArmed || barDragArmed.started) return;
    if ((ev.buttons & 1) === 0) {
      barDragArmed = null;
      return;
    }
    if (Math.hypot(ev.clientX - barDragArmed.x, ev.clientY - barDragArmed.y) >= 6) {
      barDragArmed.started = true;
      desktopCfg.onDragWindowRequested();
    }
  };

  const onBarPointerUp = (ev: PointerEvent) => {
    if (!barDragArmed) return;
    const wasDrag = barDragArmed.started;
    barDragArmed = null;
    if (!wasDrag) {
      handleBarTapAt(ev.clientX, ev.clientY);
    }
  };

  const onBarPointerCancel = () => {
    barDragArmed = null;
  };

  const onBarPointerLeave = () => {
    bar3d?.setHoveredHit(null);
    hoverTipEl?.classList.remove('is-visible');
    barCanvas?.classList.remove('is-clickable');
  };

  const onWindowResize = () => resizeAll();

  function buildDom(container: HTMLElement): void {
    container.innerHTML = '';

    const root = document.createElement('div');
    root.className = desktopCfg ? 'kcd-root is-desktop' : 'kcd-root';

    // ═════════ LEFT SIMULATED DESKTOP ARENA + COMPACT TRANSPARENT DESKTOP WIDGET ═════════
    arenaEl = document.createElement('div');
    arenaEl.className = 'kcd-arena is-booting';

    // Simulated Desktop Backdrop (shows exact narrow transparent desktop-pet footprint!)
    const desktopBackdrop = document.createElement('div');
    desktopBackdrop.className = 'kcd-desktop-backdrop';
    desktopBackdrop.innerHTML = `
      <div class="kcd-desktop-mock-win">
        <div class="kcd-desktop-mock-dots"><span></span><span></span><span></span></div>
        <div class="kcd-desktop-mock-line" style="width: 72%"></div>
        <div class="kcd-desktop-mock-line" style="width: 90%"></div>
        <div class="kcd-desktop-mock-line" style="width: 58%"></div>
        <div class="kcd-desktop-mock-line" style="width: 82%"></div>
      </div>
      <div class="kcd-desktop-taskbar">
        <span></span><span></span><span></span><span></span><span></span><span></span>
      </div>
    `;

    // Background switcher: real transparent desktop widget preview (default) <-> warm café wall backdrop
    const bgToggleBtn = document.createElement('button');
    bgToggleBtn.type = 'button';
    bgToggleBtn.className = 'kcd-bg-toggle';
    bgToggleBtn.textContent = '🖥️ 桌面透明实寸 ~520×320（点切咖啡馆背景）';
    bgToggleBtn.addEventListener('click', () => {
      const isCafe = arenaEl.classList.toggle('is-cafe-bg');
      bgToggleBtn.textContent = isCafe
        ? '☕ 咖啡馆暖色背景（点回桌面透明实寸）'
        : '🖥️ 桌面透明实寸 ~520×320（点切咖啡馆背景）';
    });

    const widgetStack = document.createElement('div');
    widgetStack.className = 'kcd-widget-stack';

    // The ACTUAL Compact Transparent Frameless Desktop Pet Window (~520x320)
    stageEl = document.createElement('div');
    stageEl.className = 'kcd-stage';

    // Layer 1: Back Café Backdrop
    const slats = document.createElement('div');
    slats.className = 'kcd-wall-slats';

    const backShelves = document.createElement('div');
    backShelves.className = 'kcd-back-shelves';
    backShelves.innerHTML = `
      <div class="kcd-shelf kcd-shelf-left">
        <div class="kcd-shelf-prop"></div>
        <div class="kcd-shelf-prop"></div>
        <div class="kcd-shelf-prop"></div>
      </div>
      <div class="kcd-shelf kcd-shelf-right">
        <div class="kcd-shelf-prop"></div>
        <div class="kcd-shelf-prop"></div>
        <div class="kcd-shelf-prop"></div>
      </div>
    `;

    const floorGlow = document.createElement('div');
    floorGlow.className = 'kcd-floor-glow';

    const pendants = document.createElement('div');
    pendants.className = 'kcd-pendants';
    pendants.innerHTML = `
      <div class="kcd-lamp kcd-lamp-left">
        <div class="kcd-lamp-cord"></div>
        <div class="kcd-lamp-dome"><div class="kcd-lamp-bulb"></div></div>
        <div class="kcd-lamp-cone"></div>
      </div>
      <div class="kcd-lamp kcd-lamp-right">
        <div class="kcd-lamp-cord"></div>
        <div class="kcd-lamp-dome"><div class="kcd-lamp-bulb"></div></div>
        <div class="kcd-lamp-cone"></div>
      </div>
    `;

    // Crisp Top Signboard Pill
    const topStrip = document.createElement('div');
    topStrip.className = 'kcd-top-strip';
    const topBrand = document.createElement('span');
    topBrand.className = 'kcd-top-brand';
    topBrand.textContent = '☕ KUROCAT 3D 猫咖 · 双猫协作大吧台';
    topDrinkPillEl = document.createElement('span');
    topDrinkPillEl.className = 'kcd-top-pill';
    topPhasePillEl = document.createElement('span');
    topPhasePillEl.className = 'kcd-top-phase';
    topTrayPillEl = document.createElement('span');
    topTrayPillEl.className = 'kcd-top-tray';
    topStrip.append(topBrand, topDrinkPillEl, topPhasePillEl, topTrayPillEl);

    // Role Pills & Speech Bubbles
    catARolePillEl = document.createElement('div');
    catARolePillEl.className = 'kcd-role-pill is-cat-a';
    catBRolePillEl = document.createElement('div');
    catBRolePillEl.className = 'kcd-role-pill is-cat-b';

    catABubbleEl = document.createElement('div');
    catABubbleEl.className = 'kcd-bubble is-cat-a';
    catBBubbleEl = document.createElement('div');
    catBBubbleEl.className = 'kcd-bubble is-cat-b';

    // Layer 2: TWO Genuine 3D Cats behind the SAME Wide 3D Bar
    catASlotEl = document.createElement('div');
    catASlotEl.className = 'kcd-cat-slot is-cat-a';
    canvasA = document.createElement('canvas');
    canvasA.className = 'kcd-cat-canvas';
    catASlotEl.appendChild(canvasA);

    catBSlotEl = document.createElement('div');
    catBSlotEl.className = 'kcd-cat-slot is-cat-b';
    canvasB = document.createElement('canvas');
    canvasB.className = 'kcd-cat-canvas';
    catBSlotEl.appendChild(canvasB);

    // Layer 3: Foreground ONE WIDE 3D OAK CAFÉ COUNTER CANVAS
    barCanvas = document.createElement('canvas');
    barCanvas.className = 'kcd-bar3d-canvas';

    hoverTipEl = document.createElement('div');
    hoverTipEl.className = 'kcd-hover-tip';

    sipPillEl = document.createElement('div');
    sipPillEl.className = 'kcd-sip-pill';
    sipPillTextEl = document.createElement('span');
    const sipBar = document.createElement('div');
    sipBar.className = 'kcd-sip-bar';
    sipPillFillEl = document.createElement('div');
    sipPillFillEl.className = 'kcd-sip-bar-fill';
    sipBar.appendChild(sipPillFillEl);
    sipPillEl.append(sipPillTextEl, sipBar);

    // Floating Manual Latte-Art Intervention CTA during Step 3 (auto-finishes if untouched!)
    latteInterveneBtnEl = document.createElement('button');
    latteInterveneBtnEl.type = 'button';
    latteInterveneBtnEl.className = 'kcd-intervene-btn';
    const intMain = document.createElement('span');
    intMain.textContent = '🎨 亲自介入拉花';
    latteInterveneSubEl = document.createElement('span');
    latteInterveneSubEl.className = 'kcd-intervene-sub';
    latteInterveneSubEl.textContent = '4s 后自动完成';
    const intBar = document.createElement('span');
    intBar.className = 'kcd-intervene-bar';
    latteInterveneFillEl = document.createElement('span');
    latteInterveneFillEl.className = 'kcd-intervene-fill';
    intBar.appendChild(latteInterveneFillEl);
    latteInterveneBtnEl.append(intMain, latteInterveneSubEl, intBar);
    latteInterveneBtnEl.addEventListener('click', () => openRealLatteStudio());

    // Bottom Tip Bar
    const bottomHint = document.createElement('div');
    bottomHint.className = 'kcd-bottom-hint';
    bottomHint.textContent =
      '💡 协作拉花时可点按钮或瓷杯亲自手绘（不点则自动完成） · 点击右侧 3D 托盘请双猫各喝一半！';

    // Unified 5-Tier Friend Rating Picker (💀 黑暗料理 1爪 -> ⭐ 米其林三爪 5爪)
    ratingPickerEl = document.createElement('div');
    ratingPickerEl.className = 'kcd-rate-picker';
    const rateHead = document.createElement('div');
    rateHead.className = 'kcd-rate-head';
    ratingTitleEl = document.createElement('span');
    ratingTitleEl.textContent = isLivePeerCoop()
      ? '🐾 双人试喝评分（双方评完一起揭晓 · 1~5 爪）'
      : '🐾 好友试喝评分 · 给搭档盖章（1~5 爪）';
    const rateSubWrap = document.createElement('span');
    rateSubWrap.className = 'kcd-rate-sub-wrap';
    ratingPickerSubEl = document.createElement('span');
    ratingPickerSubEl.textContent = '点选评分';
    const rateBar = document.createElement('span');
    rateBar.className = 'kcd-rate-bar';
    ratingPickerFillEl = document.createElement('span');
    ratingPickerFillEl.className = 'kcd-rate-fill';
    rateBar.appendChild(ratingPickerFillEl);
    rateSubWrap.append(ratingPickerSubEl, rateBar);
    rateHead.append(ratingTitleEl, rateSubWrap);

    const rateGrid = document.createElement('div');
    rateGrid.className = 'kcd-rate-grid';
    rateTierBtns.clear();
    for (const tier of FRIEND_RATING_TIERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `kcd-rate-btn ${tier.themeClass}`;
      const displayScore = isLivePeerCoop() ? (tier.paws * 2).toFixed(1) : tier.score;
      btn.innerHTML = `
        <span class="kcd-rate-emoji">${tier.emoji}</span>
        <span class="kcd-rate-name">${tier.shortLabel}</span>
        <span class="kcd-rate-meta">${tier.paws}爪 · ${displayScore}</span>
      `;
      btn.addEventListener('click', () => {
        syncAudioVolume();
        submitFriendRating(tier.id, false);
      });
      rateTierBtns.set(tier.paws, btn);
      rateGrid.appendChild(btn);
    }
    ratingPickerEl.append(rateHead, rateGrid);

    // Partner Tasting Rating Card (hugs cleanly right beneath the compact desktop widget!)
    reviewCardEl = document.createElement('div');
    reviewCardEl.className = 'kcd-review-card';

    const reviewTop = document.createElement('div');
    reviewTop.className = 'kcd-review-top';
    reviewThumbCanvas = document.createElement('canvas');
    reviewThumbCanvas.className = 'kcd-review-thumb';
    reviewThumbCanvas.width = 112;
    reviewThumbCanvas.height = 112;
    reviewThumbCtx = reviewThumbCanvas.getContext('2d')!;

    const reviewMetaBox = document.createElement('div');
    reviewMetaBox.className = 'kcd-review-meta';
    reviewKickerEl = document.createElement('div');
    reviewKickerEl.className = 'kcd-review-kicker';
    const scoreRow = document.createElement('div');
    scoreRow.className = 'kcd-review-score-row';
    reviewStarsEl = document.createElement('span');
    reviewStarsEl.className = 'kcd-review-stars';
    reviewStarsEl.textContent = '🐾🐾🐾🐾🐾';
    reviewScoreEl = document.createElement('span');
    reviewScoreEl.className = 'kcd-review-score';
    reviewScoreEl.textContent = '10.0/10';
    scoreRow.append(reviewStarsEl, reviewScoreEl);
    reviewMetaBox.append(reviewKickerEl, scoreRow);
    reviewTop.append(reviewThumbCanvas, reviewMetaBox);

    reviewStampEl = document.createElement('div');
    reviewStampEl.className = 'kcd-review-stamp';
    reviewBreakdownEl = document.createElement('div');
    reviewBreakdownEl.className = 'kcd-review-breakdown hidden';
    reviewCommentEl = document.createElement('div');
    reviewCommentEl.className = 'kcd-review-comment';

    const reviewFoot = document.createElement('div');
    reviewFoot.className = 'kcd-review-foot';
    reviewMetaEl = document.createElement('span');
    const reviewActions = document.createElement('div');
    reviewActions.className = 'kcd-review-actions';

    const rerateBtn = document.createElement('button');
    rerateBtn.type = 'button';
    rerateBtn.className = 'kcd-review-btn is-ghost';
    rerateBtn.textContent = '🐾 改评';
    rerateBtn.addEventListener('click', () => {
      if (!activeRatingContext) return;
      ratingPickerSubEl.textContent = '重新盖章';
      ratingPickerFillEl.style.width = '100%';
      openFriendRatingPicker(
        activeRatingContext.drink,
        activeRatingContext.customCanvas,
        activeRatingContext.drewManually,
        activeRatingContext.logId,
        activeRatingContext.prevScore,
        true,
      );
    });

    const againBtn = document.createElement('button');
    againBtn.type = 'button';
    againBtn.className = 'kcd-review-btn';
    againBtn.textContent = '再来一杯 ☕';
    againBtn.addEventListener('click', () => startFullCoopBrew());

    const closeCardBtn = document.createElement('button');
    closeCardBtn.type = 'button';
    closeCardBtn.className = 'kcd-review-btn is-ghost';
    closeCardBtn.textContent = '收起';
    closeCardBtn.addEventListener('click', () => hideReviewCard());

    reviewActions.append(rerateBtn, againBtn, closeCardBtn);
    reviewFoot.append(reviewMetaEl, reviewActions);
    reviewCardEl.append(reviewTop, reviewStampEl, reviewBreakdownEl, reviewCommentEl, reviewFoot);

    // Centered Modal Host for 100% REAL LatteArtStudioOverlay
    latteModalHostEl = document.createElement('div');
    latteModalHostEl.className = 'kcd-latte-modal-host hidden';
    latteModalHostEl.addEventListener('pointerdown', (ev) => {
      if (ev.target === latteModalHostEl) latteStudio?.close(false);
    });

    stageEl.append(
      catABubbleEl,
      catBBubbleEl,
      catASlotEl,
      catBSlotEl,
      barCanvas,
      hoverTipEl,
      sipPillEl,
      latteInterveneBtnEl,
    );

    widgetStack.append(stageEl, ratingPickerEl, reviewCardEl);

    const setDesktopMenuOpen = (open: boolean) => {
      desktopMenuOpen = open;
      desktopMenuEl?.classList.toggle('hidden', !open);
      desktopPillEl?.classList.toggle('has-menu', open);
    };

    desktopPillEl = document.createElement('div');
    desktopPillEl.className = 'kcd-desktop-pill is-awake';
    desktopPillEl.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      if (desktopCfg && ev.button === 0 && ev.target === desktopPillEl) {
        ev.preventDefault();
        desktopCfg.onDragWindowRequested();
      }
    });

    if (desktopCfg) {
      root.addEventListener('pointerdown', (ev) => {
        const target = ev.target as HTMLElement | null;
        if (
          target?.closest(
            '.kcd-consent-bar, .kcd-desktop-pill, .kcd-desktop-menu, .kcd-rate-picker, .kcd-review-card, button',
          )
        ) {
          return;
        }
        if (ev.button === 1 || (ev.button === 0 && ev.altKey)) {
          ev.preventDefault();
          desktopCfg?.onDragWindowRequested();
          return;
        }
        if (
          ev.button === 0 &&
          (ev.target === root || ev.target === arenaEl || ev.target === widgetStack)
        ) {
          ev.preventDefault();
          desktopCfg?.onDragWindowRequested();
        }
      });
    }

    const dpDrag = document.createElement('button');
    dpDrag.type = 'button';
    dpDrag.className = 'kcd-dp-btn is-drag';
    dpDrag.title = '拖动双猫咖啡吧台位置';
    dpDrag.textContent = '✥';
    dpDrag.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      ev.stopPropagation();
      desktopCfg?.onDragWindowRequested();
    });

    desktopBrewBtnEl = document.createElement('button');
    desktopBrewBtnEl.type = 'button';
    desktopBrewBtnEl.className = 'kcd-dp-btn is-gold';
    desktopBrewBtnEl.title = isLivePeerCoop()
      ? '提议双猫联手制作当前特调（需对方同意）'
      : '双猫联手制作当前特调';
    desktopBrewBtnEl.textContent = '☕ 开冲';
    desktopBrewBtnEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!stageReady) return;
      setDesktopMenuOpen(false);
      startFullCoopBrew();
    });

    const dpMenu = document.createElement('button');
    dpMenu.type = 'button';
    dpMenu.className = 'kcd-dp-btn';
    dpMenu.title = '打开 12 款咖啡菜单';
    dpMenu.textContent = '📋 菜单';
    dpMenu.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!stageReady) return;
      setDesktopMenuOpen(!desktopMenuOpen);
    });

    desktopLatteBtnEl = document.createElement('button');
    desktopLatteBtnEl.type = 'button';
    desktopLatteBtnEl.className = 'kcd-dp-btn hidden';
    desktopLatteBtnEl.title = '冲煮完成后解锁双人同步拉花';
    desktopLatteBtnEl.textContent = '🎨 一起拉花';
    desktopLatteBtnEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!stageReady) return;
      setDesktopMenuOpen(false);
      openRealLatteStudio(false);
    });

    const dpTaste = document.createElement('button');
    dpTaste.type = 'button';
    dpTaste.className = 'kcd-dp-btn';
    dpTaste.title = '双猫一起举杯各喝一半';
    dpTaste.textContent = '😋 试喝';
    dpTaste.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!stageReady) return;
      setDesktopMenuOpen(false);
      startDirectTasteOnSlot();
    });
    desktopTasteBtnEl = dpTaste;

    const dpSwap = document.createElement('button');
    dpSwap.type = 'button';
    dpSwap.className = 'kcd-dp-btn';
    dpSwap.title = '请求互换左右工位（需对方同意）';
    dpSwap.textContent = '🔄';
    dpSwap.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (!stageReady) return;
      setDesktopMenuOpen(false);
      swapStations(false);
    });

    desktopAmbBtnEl = document.createElement('button');
    desktopAmbBtnEl.type = 'button';
    desktopAmbBtnEl.className = 'kcd-dp-btn';
    desktopAmbBtnEl.title = '切换咖啡厅白噪音';
    desktopAmbBtnEl.textContent = '🔇';
    desktopAmbBtnEl.addEventListener('click', (ev) => {
      ev.stopPropagation();
      cycleAmbient();
    });

    const dpExit = document.createElement('button');
    dpExit.type = 'button';
    dpExit.className = 'kcd-dp-btn is-exit';
    dpExit.title = '退出双猫咖啡厅回到桌面';
    dpExit.textContent = '✕';
    dpExit.addEventListener('click', (ev) => {
      ev.stopPropagation();
      exitScheduled = true;
      desktopCfg?.onExitRequested();
    });

    desktopPillEl.append(
      dpDrag,
      desktopBrewBtnEl,
      dpMenu,
      desktopLatteBtnEl,
      dpTaste,
      dpSwap,
      desktopAmbBtnEl,
      dpExit,
    );

    desktopMenuEl = document.createElement('div');
    desktopMenuEl.className = 'kcd-desktop-menu hidden';
    const menuHeadRow = document.createElement('div');
    menuHeadRow.className = 'kcd-desktop-menu-head';
    menuHeadRow.textContent = isLivePeerCoop()
      ? '☕ 选饮品（🎨冲完可双人拉花 · 需对方同意）'
      : '☕ 选饮品（带 🎨 冲完可双人拉花）';
    desktopMenuEl.appendChild(menuHeadRow);
    desktopDrinkBtns.clear();
    for (const id of DRINK_DISPLAY_ORDER) {
      const dr = getCafeDrinkSpec(id);
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'kcd-dm-item';
      const artTag = dr.latteArt ? '<span class="kcd-dm-art">🎨</span>' : '';
      item.innerHTML = `<span>${dr.emoji} ${DRINK_SHORT_LABELS[dr.id] ?? dr.zhName}</span>${artTag}`;
      item.title = `${dr.emoji} ${dr.zhName}${dr.latteArtZh ? `（冲完可拉花：${dr.latteArtZh}）` : '（无拉花特调）'}`;
      item.addEventListener('click', (ev) => {
        ev.stopPropagation();
        setDesktopMenuOpen(false);
        selectDrink(dr.id, true);
      });
      desktopDrinkBtns.set(dr.id, item);
      desktopMenuEl.appendChild(item);
    }

    consentBarEl = document.createElement('div');
    consentBarEl.className = 'kcd-consent-bar hidden';
    consentBarEl.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
    });
    consentBarEl.addEventListener('mousedown', (ev) => {
      ev.stopPropagation();
    });

    arenaEl.append(
      desktopBackdrop,
      slats,
      backShelves,
      floorGlow,
      pendants,
      desktopPillEl,
      desktopMenuEl,
      topStrip,
      catARolePillEl,
      bgToggleBtn,
      catBRolePillEl,
      widgetStack,
      bottomHint,
      latteModalHostEl,
      consentBarEl,
    );

    // ═════════ RIGHT COMPACT CONTROL SIDEBAR ═════════
    const sidebar = document.createElement('aside');
    sidebar.className = 'kcd-sidebar';

    // Header
    const sideHead = document.createElement('div');
    sideHead.className = 'kcd-side-head';
    const sideTitle = document.createElement('div');
    sideTitle.className = 'kcd-side-title';
    sideTitle.textContent = '☕ 双猫大吧台导演台';
    phaseBadgeEl = document.createElement('span');
    phaseBadgeEl.className = 'kcd-phase-badge';
    phaseBadgeEl.textContent = '双猫营业待命';
    sideHead.append(sideTitle, phaseBadgeEl);

    // Gold Primary CTA
    const expressBtn = document.createElement('button');
    expressBtn.type = 'button';
    expressBtn.className = 'kcd-cta-btn';
    expressBtn.textContent = '☕ 一键双猫协作出杯（全流程）';
    expressBtn.addEventListener('click', () => startFullCoopBrew());

    // Hero Skill Action Row
    const actionGrid = document.createElement('div');
    actionGrid.className = 'kcd-action-grid';

    openLatteBtnEl = document.createElement('button');
    openLatteBtnEl.type = 'button';
    openLatteBtnEl.className = 'kcd-act-btn is-latte';
    openLatteBtnEl.textContent = '🎨 双人同画拉花台';
    openLatteBtnEl.addEventListener('click', () => openRealLatteStudio(false));

    const tasteBtn = document.createElement('button');
    tasteBtn.type = 'button';
    tasteBtn.className = 'kcd-act-btn is-taste';
    tasteBtn.textContent = '😋 双猫各喝一半';
    tasteBtn.addEventListener('click', () => startDirectTasteOnSlot());

    actionGrid.append(openLatteBtnEl, tasteBtn);

    // Util Row: Swap Stations + Ambient Sound Cycle + Mute
    const utilRow = document.createElement('div');
    utilRow.className = 'kcd-util-row';

    const swapBtn = document.createElement('button');
    swapBtn.type = 'button';
    swapBtn.className = 'kcd-util-btn';
    swapBtn.textContent = '🔄 互换左右工位';
    swapBtn.addEventListener('click', () => swapStations());

    ambientBtnEl = document.createElement('button');
    ambientBtnEl.type = 'button';
    ambientBtnEl.className = 'kcd-util-btn';
    ambientBtnEl.textContent = '🔇 静音';
    ambientBtnEl.title = '切换咖啡厅白噪音（静音 / 细雨 / 呼噜 / 壁炉）';
    ambientBtnEl.addEventListener('click', () => cycleAmbient());

    muteBtnEl = document.createElement('button');
    muteBtnEl.type = 'button';
    muteBtnEl.className = 'kcd-util-btn is-on';
    muteBtnEl.textContent = '🔊';
    muteBtnEl.title = '开关咖啡厅音效';
    muteBtnEl.addEventListener('click', () => {
      soundMuted = !soundMuted;
      muteBtnEl.textContent = soundMuted ? '🔇' : '🔊';
      muteBtnEl.classList.toggle('is-on', !soundMuted);
      syncAudioVolume();
    });

    utilRow.append(swapBtn, ambientBtnEl, muteBtnEl);

    // 4-Step Co-op Progress Chips (Clickable to jump to any stage!)
    const stepsSec = document.createElement('div');
    stepsSec.className = 'kcd-section';
    const stepsHead = document.createElement('div');
    stepsHead.className = 'kcd-sec-label';
    const stepsTitle = document.createElement('span');
    stepsTitle.textContent = '🤝 4 步双猫协作流程';
    paceBtnEl = document.createElement('button');
    paceBtnEl.type = 'button';
    paceBtnEl.className = 'kcd-auto-chip';
    paceBtnEl.textContent = '🐢 悠闲 1×';
    paceBtnEl.title = '切换演出节奏：悠闲猫咖 1×（~29秒） / 快速演示 2×';
    paceBtnEl.addEventListener('click', () => {
      paceScale = paceScale < 1.5 ? 2.0 : 1.0;
      paceBtnEl.textContent = paceScale < 1.5 ? '🐢 悠闲 1×' : '⚡ 快进 2×';
    });
    stepsHead.append(stepsTitle, paceBtnEl);
    const stepsGrid = document.createElement('div');
    stepsGrid.className = 'kcd-steps-grid';
    stepButtons.clear();
    for (const s of STEP_CHIPS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kcd-step-chip';
      btn.textContent = s.label;
      btn.addEventListener('click', () => {
        syncAudioVolume();
        if (latteStudio?.isOpen()) latteStudio.close(true);
        enterPhase(s.phase, { preserveCustomArt: Boolean(pendingCustomArt) });
      });
      stepButtons.set(s.phase, btn);
      stepsGrid.appendChild(btn);
    }
    const progressBar = document.createElement('div');
    progressBar.className = 'kcd-progress-bar';
    progressFillEl = document.createElement('div');
    progressFillEl.className = 'kcd-progress-fill';
    progressBar.appendChild(progressFillEl);
    stepsSec.append(stepsHead, stepsGrid, progressBar);

    // All 12 Real CAFE_DRINKS Chips (3-column compact grid + Random)
    const menuSec = document.createElement('div');
    menuSec.className = 'kcd-section';
    const menuHead = document.createElement('div');
    menuHead.className = 'kcd-sec-label';
    const menuTxt = document.createElement('span');
    menuTxt.textContent = `📋 原版特调菜单（${CAFE_DRINKS.length} 款 · 🎨招牌拉花）`;
    const randomBtn = document.createElement('button');
    randomBtn.type = 'button';
    randomBtn.className = 'kcd-auto-chip';
    randomBtn.textContent = '🎲 随机';
    randomBtn.addEventListener('click', () => pickRandomDrink());
    menuHead.append(menuTxt, randomBtn);

    const drinkGrid = document.createElement('div');
    drinkGrid.className = 'kcd-drink-grid';
    drinkButtons.clear();
    for (const id of DRINK_DISPLAY_ORDER) {
      const dr = getCafeDrinkSpec(id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kcd-drink-chip';
      btn.title = `${dr.emoji} ${dr.zhName}（${dr.zhNote}${dr.latteArtZh ? ` · ${dr.latteArtZh}拉花` : ''}）`;
      const artBadge = dr.latteArt ? '<span class="kcd-drink-art-dot">🎨</span>' : '';
      btn.innerHTML = `<span>${dr.emoji}</span><span>${DRINK_SHORT_LABELS[dr.id] ?? dr.zhName}</span>${artBadge}`;
      btn.addEventListener('click', () => selectDrink(dr.id, false));
      drinkButtons.set(dr.id, btn);
      drinkGrid.appendChild(btn);
    }
    menuSec.append(menuHead, drinkGrid);

    // Cat A & Cat B Breed Selectors
    const breedSec = document.createElement('div');
    breedSec.className = 'kcd-section';
    const breedHead = document.createElement('div');
    breedHead.className = 'kcd-sec-label';
    breedHead.textContent = '🐱 双猫工位搭档品种';

    const makeBreedRow = (label: string, initial: string, onChange: (v: string) => void) => {
      const row = document.createElement('div');
      row.className = 'kcd-breed-row';
      const lbl = document.createElement('span');
      lbl.className = 'kcd-breed-label';
      lbl.textContent = label;
      const sel = document.createElement('select');
      sel.className = 'kcd-select';
      for (const opt of DEMO_BREED_OPTIONS) {
        const o = document.createElement('option');
        o.value = opt.id;
        o.textContent = opt.label;
        sel.appendChild(o);
      }
      sel.value = initial;
      sel.addEventListener('change', () => onChange(sel.value));
      row.append(lbl, sel);
      return { row, sel };
    };

    const rowA = makeBreedRow('👨‍🍳 左·萃取师', breedA, (val) => {
      breedA = val;
      applyCatSkins();
    });
    const rowB = makeBreedRow('🎨 右·拉花品控', breedB, (val) => {
      breedB = val;
      applyCatSkins();
    });
    catASelectEl = rowA.sel;
    catBSelectEl = rowB.sel;
    breedSec.append(breedHead, rowA.row, rowB.row);

    // Compact Today's Dual-Cat Production Stats
    const statsSec = document.createElement('div');
    statsSec.className = 'kcd-section';
    const statsHead = document.createElement('div');
    statsHead.className = 'kcd-sec-label';
    statsHead.textContent = '🧾 今日双猫出品统计';

    const statsGrid = document.createElement('div');
    statsGrid.className = 'kcd-stats-grid';

    const makeStatBox = (lbl: string, initial: string) => {
      const box = document.createElement('div');
      box.className = 'kcd-stat-box';
      const num = document.createElement('div');
      num.className = 'kcd-stat-num';
      num.textContent = initial;
      const cap = document.createElement('div');
      cap.className = 'kcd-stat-lbl';
      cap.textContent = lbl;
      box.append(num, cap);
      return { box, num };
    };

    const sToday = makeStatBox('今日出品', '1');
    const sAvg = makeStatBox('搭档均分', '—');
    const sTray = makeStatBox('3D 托盘', '1/3');
    todayCupsEl = sToday.num;
    avgScoreEl = sAvg.num;
    trayCountEl = sTray.num;
    statsGrid.append(sToday.box, sAvg.box, sTray.box);

    logListEl = document.createElement('div');
    logListEl.className = 'kcd-log-list';
    statsSec.append(statsHead, statsGrid, logListEl);

    sidebar.append(sideHead, expressBtn, actionGrid, utilRow, stepsSec, menuSec, breedSec, statsSec);
    root.append(arenaEl, sidebar);
    container.appendChild(root);
  }

  function dispatchRemoteRelay(msg: Record<string, unknown>): void {
    if (!mounted || disposed) return;
    const t = String(msg.t || '');
    if (t === 'v_cafe_start') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        activeDrink = getCafeDrinkSpec(drId);
        bar3d?.setActiveDrinkVisuals(activeDrink, null);
      }
      startFullCoopBrew(true);
    } else if (t === 'v_cafe_brew_req') {
      const resolvedId = parseCafeDrinkId(msg.drinkId) ?? activeDrink.id;
      receivePeerConsentRequest({ kind: 'brew', drinkId: resolvedId });
    } else if (t === 'v_cafe_brew_res') {
      handlePeerConsentResponse('brew', Boolean(msg.accepted), msg);
    } else if (t === 'v_cafe_brew_cancel') {
      handlePeerConsentCancel('brew');
    } else if (t === 'v_cafe_drink_req') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        receivePeerConsentRequest({
          kind: 'drink',
          drinkId: drId,
          autoStart: Boolean(msg.autoStart),
        });
      }
    } else if (t === 'v_cafe_drink_res') {
      handlePeerConsentResponse('drink', Boolean(msg.accepted), msg);
    } else if (t === 'v_cafe_drink_cancel') {
      handlePeerConsentCancel('drink');
    } else if (t === 'v_cafe_drink') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        selectDrink(drId, Boolean(msg.autoStart), true);
      }
    } else if (t === 'v_cafe_swap_req') {
      receivePeerConsentRequest({ kind: 'swap' });
    } else if (t === 'v_cafe_swap_res') {
      handlePeerConsentResponse('swap', Boolean(msg.accepted), msg);
    } else if (t === 'v_cafe_swap_cancel') {
      handlePeerConsentCancel('swap');
    } else if (t === 'v_cafe_swap') {
      swapStations(true);
    } else if (t === 'v_cafe_restart_req') {
      const resolvedId = parseCafeDrinkId(msg.drinkId) ?? activeDrink.id;
      receivePeerConsentRequest({ kind: 'restart', drinkId: resolvedId });
    } else if (t === 'v_cafe_restart_res') {
      handlePeerConsentResponse('restart', Boolean(msg.accepted), msg);
    } else if (t === 'v_cafe_restart_cancel') {
      handlePeerConsentCancel('restart');
    } else if (t === 'v_cafe_taste_req') {
      const slotIdx = typeof msg.slotIdx === 'number' ? msg.slotIdx : -1;
      receivePeerConsentRequest({ kind: 'taste', slotIdx });
    } else if (t === 'v_cafe_taste_res') {
      handlePeerConsentResponse('taste', Boolean(msg.accepted), msg);
    } else if (t === 'v_cafe_taste_cancel') {
      handlePeerConsentCancel('taste');
    } else if (t === 'v_cafe_taste') {
      const slotIdx = typeof msg.slotIdx === 'number' ? msg.slotIdx : undefined;
      startDirectTasteOnSlot(slotIdx, true);
    } else if (t === 'v_cafe_rate') {
      const tierId = msg.tierId as RatingTierId | undefined;
      const rawPaws = typeof msg.paws === 'number' && Number.isFinite(msg.paws) ? msg.paws : null;
      const tierFromId = tierId ? FRIEND_RATING_TIERS.find((x) => x.id === tierId) : undefined;
      const resolvedPaws =
        rawPaws !== null ? clamp(Math.round(rawPaws), 1, 5) : (tierFromId?.paws ?? null);
      if (resolvedPaws !== null) {
        handlePeerRatingSubmitted(resolvedPaws, tierFromId?.id ?? getTierByPaws(resolvedPaws).id);
      }
    } else if (t === 'v_cafe_latte_open') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        activeDrink = getCafeDrinkSpec(drId);
        bar3d?.setActiveDrinkVisuals(activeDrink, null);
      }
      if (drinkSupportsLatteArt(activeDrink) && !latteStudio?.isOpen()) {
        openRealLatteStudio(true);
      }
    } else if (t === 'v_cafe_latte_cursor') {
      if (latteStudio?.isOpen()) {
        if (msg.clear) {
          latteStudio.setRemoteCursor(null);
        } else if (typeof msg.x === 'number' && typeof msg.y === 'number') {
          const remoteColor =
            typeof msg.c === 'string'
              ? msg.c
              : typeof msg.color === 'string'
                ? msg.color
                : undefined;
          latteStudio.setRemoteCursor({
            x: msg.x,
            y: msg.y,
            brush: msg.b === 'c' ? 'cocoa' : 'foam',
            drawing: Boolean(msg.d),
            ...(remoteColor ? { color: remoteColor } : {}),
          });
        }
      }
    } else if (t === 'v_cafe_latte_stroke') {
      if (!latteStudio?.isOpen()) {
        openRealLatteStudio(true);
      }
      const rawPts = Array.isArray(msg.pts) ? (msg.pts as unknown[]) : [];
      const pts: number[] = [];
      for (const v of rawPts) {
        if (typeof v === 'number' && Number.isFinite(v)) pts.push(v);
      }
      if (pts.length >= 2) {
        const remoteColor =
          typeof msg.color === 'string'
            ? msg.color
            : typeof msg.c === 'string'
              ? msg.c
              : undefined;
        const remoteStrokeId = typeof msg.strokeId === 'string' ? msg.strokeId : undefined;
        latteStudio?.applyRemoteStroke(
          msg.b === 'c' ? 'cocoa' : 'foam',
          pts,
          remoteColor,
          remoteStrokeId,
        );
      }
    } else if (t === 'v_cafe_latte_undo') {
      if (latteStudio?.isOpen()) {
        const remoteStrokeId = typeof msg.strokeId === 'string' ? msg.strokeId : '';
        latteStudio.applyRemoteUndoStroke(remoteStrokeId);
        syncLiveStudioArtTo3DCup(true);
      }
    } else if (t === 'v_cafe_latte_template') {
      if (!latteStudio?.isOpen()) {
        openRealLatteStudio(true);
      }
      const remoteStrokeId = typeof msg.strokeId === 'string' ? msg.strokeId : undefined;
      latteStudio?.applyRemoteTemplate(remoteStrokeId);
      showBubble('b', '✨ 搭档套用了招牌拉花模板，快一起加细节吧！', 2600, 'sweet');
    } else if (t === 'v_cafe_latte_clear') {
      if (latteStudio?.isOpen()) {
        latteStudio.applyRemoteClear();
        showBubble('b', '🧹 搭档清空了杯面，咱俩重新一起画~', 2400, 'default');
      }
    } else if (t === 'v_cafe_latte_ready') {
      if (latteStudio?.isOpen()) {
        const isReady = Boolean(msg.ready);
        latteStudio.setPeerReady(isReady);
        if (isReady) {
          showBubble('b', '✅ 我这边画好点出杯啦！你点「出杯」一起上桌~', 2800, 'sweet');
        } else {
          showBubble('b', '等等我再补两笔雕花~ 🎨', 2200, 'default');
        }
      }
    } else if (t === 'v_cafe_latte_commit') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        activeDrink = getCafeDrinkSpec(drId);
      }
      if (latteStudio?.isOpen()) {
        latteStudio.forceFinishFromRemote();
      }
    } else if (t === 'v_cafe_latte_close') {
      stopDemoPartnerCoPainter();
      if (latteStudio?.isOpen()) {
        latteStudio.close(true);
      }
      setDesktopLatteKeyboardCapture(false);
      bar3d?.setActiveDrinkVisuals(activeDrink, pendingCustomArt?.canvas ?? null);
      releaseLiveStudioPreviewCanvas();
      phasePausedForStudio = false;
      const curPhase: DuoCafePhase = phase;
      if (studioOpenedFromIdle && curPhase === 'coop_latte_art' && !pendingCustomArt) {
        phase = 'idle_ready';
        phaseTime = 0;
      } else if (curPhase === 'coop_latte_art') {
        showBubble('b', '搭档返回吧台啦，交给我们自动完成拉花~ 🎨', 2400, 'default');
      }
      syncUiState();
    } else if (t === 'v_cafe_latte_art') {
      const drId = parseCafeDrinkId(msg.drinkId);
      if (drId) {
        activeDrink = getCafeDrinkSpec(drId);
      }
      const drewManually = Boolean(msg.drewManually);
      const dataUrl = typeof msg.dataUrl === 'string' ? msg.dataUrl : '';
      const genAtStart = mountGen;
      const finishRemoteArt = (canvas: HTMLCanvasElement | null) => {
        if (disposed || !mounted || genAtStart !== mountGen) {
          releaseCanvas(canvas);
          return;
        }
        if (phase === 'serve_and_taste') {
          releaseCanvas(canvas);
          return;
        }
        if (latteStudio?.isOpen()) latteStudio.close(true);
        setDesktopLatteKeyboardCapture(false);
        bar3d?.clearActiveCustomArt();
        releaseLiveStudioPreviewCanvas();
        setPendingCustomArt(canvas, drewManually);
        bar3d?.setActiveDrinkVisuals(activeDrink, canvas);
        phasePausedForStudio = false;
        enterPhase('serve_and_taste', { preserveCustomArt: Boolean(canvas) });
        showBubble('b', '🎨 搭档的手绘拉花已同步到 3D 杯子！开喝啦~', 3200, 'sweet');
      };
      if (dataUrl.startsWith('data:image/')) {
        const img = new Image();
        img.onload = () => {
          img.onload = null;
          img.onerror = null;
          if (disposed || !mounted || genAtStart !== mountGen) {
            img.src = '';
            return;
          }
          const c = document.createElement('canvas');
          c.width = 512;
          c.height = 512;
          const ctx2 = c.getContext('2d');
          if (ctx2) ctx2.drawImage(img, 0, 0, 512, 512);
          img.src = '';
          finishRemoteArt(c);
        };
        img.onerror = () => {
          img.onload = null;
          img.onerror = null;
          img.src = '';
          finishRemoteArt(null);
        };
        img.src = dataUrl;
      } else {
        finishRemoteArt(null);
      }
    }
  }

  return {
    mount(container: HTMLElement, ctx?: CoopDemoMountContext): void {
      if (mounted) return;
      mounted = true;
      disposed = false;
      mountGen += 1;
      const gen = mountGen;
      stageReady = false;
      exitScheduled = false;
      pendingRelays.length = 0;
      clearPendingLatteRelayQueues();
      hostEl = container;
      desktopCfg = ctx?.desktop ?? null;
      if (desktopCfg) {
        breedA = desktopCfg.hostBreed || 'black';
        breedB = desktopCfg.peerBreed || 'orange-tabby';
        desktopAppA = desktopCfg.hostAppearance ?? null;
        desktopAppB = desktopCfg.peerAppearance ?? null;
        desktopPartsA = desktopCfg.hostCustomParts3D ?? null;
        desktopPartsB = desktopCfg.peerCustomParts3D ?? null;
        desktopNameA = desktopCfg.hostNick || '';
        desktopNameB = desktopCfg.peerNick || '';
      } else {
        desktopAppA = null;
        desktopAppB = null;
        desktopPartsA = null;
        desktopPartsB = null;
        desktopNameA = '';
        desktopNameB = '';
      }
      stationsSwapped = false;

      // Reset session state
      phase = 'idle_ready';
      phaseTime = 0;
      paceScale = 1.0;
      phasePausedForStudio = false;
      activeDrink = getCafeDrinkSpec('paw_latte');
      clearPendingCustomArt();
      serveTargetSlot = 1;
      trayRotateCursor = 1;
      serveLandedOnTray = false;
      sippingSlotIdx = -1;
      sipCueStep = 0;
      currentSipStage = 'none';
      directTasteMode = false;
      directTasteSlotIdx = -1;
      catAVignetteCooldown = 0;
      todayCups = 1;
      tastedCount = 0;
      scoreSum = 0;
      tastingLogs.length = 0;
      ratingPickerOpen = false;
      ratingPickerIsRerate = false;
      localRatingPaws = null;
      peerRatingPaws = null;
      ratingRevealed = false;
      ratingAutoDefaultedBothEmpty = false;
      clearRatingWaitTimer();
      ratingTimedOutPeerNoScore = false;
      ratingTimedOutLocalNoScore = false;
      ratingReactionTier = null;
      ratingReactionTimer = 0;
      activeRatingContext = null;
      idleBreathPhase = 0;
      workRhythmPhase = 0;
      wristWigglePhase = 0;
      sipGulpPhase = 0;
      lastFrameTs = 0;

      // Inject scoped CSS
      const prevStyle = document.getElementById(STYLE_ID);
      if (prevStyle) prevStyle.remove();
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      styleEl.textContent = DEMO_CSS;
      document.head.appendChild(styleEl);

      buildDom(container);

      // Lightweight Audio + Co-op LatteArtStudioOverlay setup synchronously (zero WebGL main-thread stall!)
      audio = new CatCafeAudio();
      syncAudioVolume();

      // 100% REAL Co-op LatteArtStudioOverlay modal (live dual-brush + color picker + local undo + dual-ready serve!)
      latteStudio = new LatteArtStudioOverlay(latteModalHostEl, {
        coop: {
          enabled: true,
          peerName: getPeerDisplayName(),
          onLocalCursor: (cursor) => {
            sendLatteCursorThrottled(cursor);
          },
          onLocalStroke: (brush, pts, color, strokeId) => {
            queueLatteStrokeThrottled(brush, pts, color, strokeId);
          },
          onLocalTemplate: (strokeId) => {
            flushAllLatteStrokesNow();
            desktopCfg?.sendRelay?.({
              t: 'v_cafe_latte_template',
              ...(strokeId ? { strokeId } : {}),
            });
          },
          onUndoStroke: (strokeId) => {
            sendLatteUndoStroke(strokeId);
          },
          onLocalClear: () => {
            clearPendingLatteRelayQueues();
            desktopCfg?.sendRelay?.({ t: 'v_cafe_latte_clear' });
            if (!desktopCfg) {
              startDemoPartnerCoPainter();
            }
          },
          onLocalReadyChange: (ready) => {
            if (ready) flushAllLatteStrokesNow();
            desktopCfg?.sendRelay?.({ t: 'v_cafe_latte_ready', ready });
            if (ready) {
              showBubble('a', '✅ 我这边点出杯啦！等搭档也点出杯~', 2600, 'proud');
              // In local web demo, if user clicks ready before demo partner finishes, partner wraps up & clicks ready ~0.85s later!
              if (!desktopCfg && latteStudio?.isOpen() && !latteStudio.getReadyState().peerReady) {
                if (demoCoPainterReadyTimer !== null) window.clearTimeout(demoCoPainterReadyTimer);
                demoCoPainterReadyTimer = window.setTimeout(() => {
                  demoCoPainterReadyTimer = null;
                  if (mounted && !disposed && latteStudio?.isOpen() && latteStudio.getReadyState().localReady) {
                    stopDemoPartnerCoPainter();
                    latteStudio.setRemoteCursor(null);
                    latteStudio.setPeerReady(true);
                    showBubble('b', '✅ 我也收尾点出杯啦！一起上桌！', 2400, 'sweet');
                  }
                }, 850);
              }
            }
          },
        },
        onStrokeSound: () => {
          syncAudioVolume();
          audio?.playPourDrop();
        },
        onArtUpdated: () => {
          syncLiveStudioArtTo3DCup();
        },
        onComplete: (customCanvas, drewManually) => {
          setDesktopLatteKeyboardCapture(false);
          syncAudioVolume();
          stopDemoPartnerCoPainter();
          flushAllLatteStrokesNow();
          bar3d?.clearActiveCustomArt();
          releaseLiveStudioPreviewCanvas();
          // Adopt customCanvas directly (LatteArtStudioOverlay.exportCurrentArtCanvas allocates a fresh 512×512 canvas exclusively for us)
          setPendingCustomArt(customCanvas, drewManually);
          if (desktopCfg?.sendRelay) {
            // Compact lockstep commit notice (<80 bytes — both peers already hold the exact same 512x512 strokes!)
            desktopCfg.sendRelay({
              t: 'v_cafe_latte_commit',
              drinkId: activeDrink.id,
              drewManually,
            });
          }
          clearPendingLatteRelayQueues();
          bar3d?.setActiveDrinkVisuals(activeDrink, pendingCustomArt?.canvas ?? null);
          phasePausedForStudio = false;
          // Slide co-created 3D masterpiece right onto the 3D tray and let both cats taste & stamp review!
          enterPhase('serve_and_taste', { preserveCustomArt: true });
          showBubble(
            'a',
            drewManually ? '🎨 咱俩一起画的拉花已印到 3D 瓷杯上！叮咚上杯啦~' : '✨ 招牌拉花印好啦！叮咚端上木托盘~',
            3200,
            'proud',
          );
          showBubble('b', '哇塞双人合作拉花真印上 3D 杯子啦！马上开喝 😍', 3400, 'sweet');
        },
        onCancel: () => {
          setDesktopLatteKeyboardCapture(false);
          stopDemoPartnerCoPainter();
          clearPendingLatteRelayQueues();
          bar3d?.setActiveDrinkVisuals(activeDrink, pendingCustomArt?.canvas ?? null);
          releaseLiveStudioPreviewCanvas();
          desktopCfg?.sendRelay?.({ t: 'v_cafe_latte_close' });
          phasePausedForStudio = false;
          const curPhase: DuoCafePhase = phase;
          const hasArt = Boolean(pendingCustomArt);
          if (studioOpenedFromIdle && curPhase === 'coop_latte_art' && !hasArt) {
            phase = 'idle_ready';
            phaseTime = 0;
          } else if (curPhase === 'coop_latte_art') {
            showBubble('b', '交给我们自动完成招牌拉花啦~ 🎨', 2200, 'default');
          }
          syncUiState();
        },
      });

      // Wire interactive pointer listeners & resize observer immediately so drag/exit respond during staggered boot
      barCanvas.addEventListener('pointermove', onBarPointerMove);
      barCanvas.addEventListener('pointerdown', onBarPointerDown);
      barCanvas.addEventListener('pointerleave', onBarPointerLeave);
      window.addEventListener('pointermove', onWindowBarPointerMove);
      window.addEventListener('pointerup', onBarPointerUp);
      window.addEventListener('pointercancel', onBarPointerCancel);
      window.addEventListener('resize', onWindowResize);
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => resizeAll());
        resizeObserver.observe(stageEl);
      }

      syncUiState();
      renderStatsPanel();

      // Stagger heavy WebGL contexts (catA -> catB -> bar3d -> first real frame) across painted frames so unified loader stays silky 60fps!
      const runStaggeredInit = async () => {
        try {
          // Step 1 (yield frame): create Cat A + Beret A + Accessories A
          desktopCfg?.onLoadingProgress?.('正在迎接首位咖啡师猫猫…', 0.56);
          if (!(await waitAfterPaint(gen))) return;

          catA = new KuroCatEngine3D(canvasA, { embedded: true, skipDesk: true, maxDprCap: 1.5 });
          catA.setDeskPeripheralsHidden(true);
          catA.setKnittingEnabled(false);
          catA.setRenderScale(1.06);
          beretA = buildWearableBeret3D('#7e4e2e', '#4f2e19', '#deb084', '#f5c26b');
          (catA as unknown as KuroCatRigBridge).headMount.add(beretA.group);
          accCtrlA = new VisitAppearance3DController(catA);

          // Step 2 (yield frame): create Cat B + Beret B + Accessories B
          desktopCfg?.onLoadingProgress?.('正在迎接搭档咖啡师猫猫…', 0.74);
          if (!(await waitAfterPaint(gen))) return;

          catB = new KuroCatEngine3D(canvasB, { embedded: true, skipDesk: true, maxDprCap: 1.5 });
          catB.setDeskPeripheralsHidden(true);
          catB.setKnittingEnabled(false);
          catB.setRenderScale(1.06);
          beretB = buildWearableBeret3D('#f2d8b6', '#b56e39', '#fff8ec', '#5a2f16');
          (catB as unknown as KuroCatRigBridge).headMount.add(beretB.group);
          accCtrlB = new VisitAppearance3DController(catB);

          // Step 3 (yield frame): create Wide 3D Oak Bar + apply skins/accessories + start render loop
          desktopCfg?.onLoadingProgress?.('正在预热意式咖啡机与吧台…', 0.90);
          if (!(await waitAfterPaint(gen))) return;

          bar3d = new WideDualCafeBar3D(barCanvas);
          bar3d.setActiveDrinkVisuals(activeDrink, null);
          // Pre-populate slot 0 with 1 steaming 🐾 猫爪厚乳拿铁 so the wide 3D counter looks lush from frame 1!
          bar3d.applyDrinkToTraySlot(0, getCafeDrinkSpec('paw_latte'), null, false);
          bar3d.traySlots[0].popAge = 1;

          applyCatSkins();

          // Start BOTH genuine 3D engines & size all 3 WebGL scenes before rendering frame 1!
          catA.start();
          catB.start();
          resizeAll();
          syncUiState();
          renderStatsPanel();

          // Render the first real 3D frame immediately (which also schedules the ongoing raf loop)
          lastFrameTs = performance.now();
          tick(lastFrameTs);

          // Step 4 (yield 1 frame so first real 3D frame is painted!): smoothly fade in, drain queued relays, hand off to unified countdown!
          if (!(await waitAfterPaint(gen))) return;

          stageReady = true;
          desktopCfg?.onLoadingProgress?.('准备就绪！', 1.0);
          arenaEl.classList.remove('is-booting');
          arenaEl.classList.add('is-stage-ready');

          // Replay any remote relays that arrived while staggered WebGL init was in flight
          const queued = pendingRelays.splice(0, pendingRelays.length);
          for (const qMsg of queued) {
            if (!mounted || disposed || exitScheduled || gen !== mountGen) break;
            dispatchRemoteRelay(qMsg);
          }

          if (!mounted || disposed || exitScheduled || gen !== mountGen) return;

          // Warm initial welcome choreography (Cat A waves warmly + dual-cat opening banter!)
          triggerCatAVignette('wave');
          if (desktopCfg) {
            scheduleTimer(() => desktopPillEl?.classList.remove('is-awake'), 3400);
          }
          showBubble('a', '欢迎光临双猫大吧台 ☕', 3800, 'proud');
          scheduleTimer(() => {
            if (!disposed && phase === 'idle_ready' && !directTasteMode) {
              showBubble('b', '你负责磨豆萃取，我负责奶泡拉花和品控！', 4200, 'default');
            }
          }, 650);

          // Dismiss unified loader & launch snappy 3·2·1·☕ 开张！ countdown
          desktopCfg?.onStageReady?.();
        } catch (err) {
          console.error('[catCafeDuoDemo] WebGL staggered init failed:', err);
          if (!mounted || disposed || gen !== mountGen) return;
          try {
            accCtrlA?.dispose();
            accCtrlB?.dispose();
            beretA?.dispose();
            beretB?.dispose();
            catA?.dispose();
            catB?.dispose();
            bar3d?.dispose();
          } catch {
            // ignore partial cleanup error
          }
          accCtrlA = null;
          accCtrlB = null;
          beretA = null;
          beretB = null;
          catA = null;
          catB = null;
          bar3d = null;

          const noticeText = '⚠️ 3D 渲染暂不可用，请检查显卡驱动或 WebGL 支持';
          if (desktopCfg) {
            desktopCfg.onLoadingProgress?.(noticeText, 1.0);
            const exitCb = desktopCfg.onExitRequested;
            scheduleTimer(() => {
              if (mounted && !disposed && gen === mountGen && !exitScheduled) {
                exitScheduled = true;
                exitCb();
              }
            }, 1200);
          } else if (stageEl) {
            arenaEl?.classList.remove('is-booting');
            const notice = document.createElement('div');
            notice.style.cssText =
              'position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:45;padding:10px 16px;border-radius:14px;background:rgba(16,12,10,0.92);border:1px solid rgba(251,191,36,0.5);color:#fef3c7;font-size:12px;font-weight:700;text-align:center;max-width:88%;';
            notice.textContent = noticeText;
            stageEl.appendChild(notice);
          }
        }
      };

      void runStaggeredInit();
    },

    unmount(): void {
      if (!mounted) return;
      mounted = false;
      disposed = true;
      mountGen += 1;
      stageReady = false;
      exitScheduled = false;
      pendingRelays.length = 0;

      if (initRafId) {
        window.cancelAnimationFrame(initRafId);
        initRafId = 0;
      }
      if (initTimerId !== null) {
        window.clearTimeout(initTimerId);
        initTimerId = null;
      }
      clearPendingLatteRelayQueues();

      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }

      clearAllTimers();
      window.removeEventListener('resize', onWindowResize);
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }

      if (barCanvas) {
        barCanvas.removeEventListener('pointermove', onBarPointerMove);
        barCanvas.removeEventListener('pointerdown', onBarPointerDown);
        barCanvas.removeEventListener('pointerleave', onBarPointerLeave);
      }
      window.removeEventListener('pointermove', onWindowBarPointerMove);
      window.removeEventListener('pointerup', onBarPointerUp);
      window.removeEventListener('pointercancel', onBarPointerCancel);
      barDragArmed = null;

      stopDemoPartnerCoPainter();
      setDesktopLatteKeyboardCapture(false);
      if (latteStudio) {
        try {
          latteStudio.close(true);
          const studioPrivate = latteStudio as unknown as {
            canvasEl?: HTMLCanvasElement;
            userLayer?: HTMLCanvasElement;
          };
          if (studioPrivate.canvasEl instanceof HTMLCanvasElement) {
            releaseCanvas(studioPrivate.canvasEl);
          }
          if (studioPrivate.userLayer instanceof HTMLCanvasElement) {
            releaseCanvas(studioPrivate.userLayer);
          }
        } catch {
          // ignore
        }
        latteStudio = null;
      }
      if (latteModalHostEl) {
        for (const c of latteModalHostEl.querySelectorAll('canvas')) {
          releaseCanvas(c);
        }
        latteModalHostEl.innerHTML = '';
      }
      clearPendingLatteRelayQueues();

      if (audio) {
        try {
          audio.stopAll();
        } catch {
          // ignore
        }
        audio = null;
      }

      // Detach & dispose wearable 3D Barista Berets & wardrobe accessory controllers cleanly before disposing KuroCatEngine3D instances!
      if (accCtrlA) {
        try {
          accCtrlA.dispose();
        } catch {
          // ignore
        }
        accCtrlA = null;
      }
      if (accCtrlB) {
        try {
          accCtrlB.dispose();
        } catch {
          // ignore
        }
        accCtrlB = null;
      }
      if (beretA) {
        beretA.dispose();
        beretA = null;
      }
      if (beretB) {
        beretB.dispose();
        beretB = null;
      }

      if (catA) {
        try {
          catA.setDuoChoreoPose(null);
          catA.dispose();
        } catch {
          // ignore
        }
        catA = null;
      }
      releaseCanvas(canvasA);

      if (catB) {
        try {
          catB.setDuoChoreoPose(null);
          catB.dispose();
        } catch {
          // ignore
        }
        catB = null;
      }
      releaseCanvas(canvasB);

      if (bar3d) {
        try {
          bar3d.dispose();
        } catch {
          // ignore
        }
        bar3d = null;
      }
      releaseCanvas(barCanvas);
      releaseCanvas(reviewThumbCanvas);

      clearPendingCustomArt();
      releaseLiveStudioPreviewCanvas();
      consentBarEl = null;
      clearDesktopConsentNotice(false);
      clearPendingConsent(false);
      resetRoundRatingState();
      rateTierBtns.clear();
      drinkButtons.clear();
      desktopDrinkBtns.clear();
      stepButtons.clear();
      desktopCfg = null;
      desktopAppA = null;
      desktopAppB = null;
      desktopPartsA = null;
      desktopPartsB = null;
      stationsSwapped = false;
      desktopPillEl = null;
      desktopAmbBtnEl = null;
      desktopBrewBtnEl = null;
      desktopLatteBtnEl = null;
      desktopTasteBtnEl = null;
      desktopMenuEl = null;
      openLatteBtnEl = null;
      desktopMenuOpen = false;
      barDragArmed = null;

      // Clear closure DOM references so detached nodes & canvases are immediately GC-eligible
      arenaEl = null!;
      stageEl = null!;
      catASlotEl = null!;
      catBSlotEl = null!;
      canvasA = null!;
      canvasB = null!;
      barCanvas = null!;
      hoverTipEl = null!;
      sipPillEl = null!;
      sipPillTextEl = null!;
      sipPillFillEl = null!;
      latteInterveneBtnEl = null!;
      latteInterveneSubEl = null!;
      latteInterveneFillEl = null!;
      latteModalHostEl = null!;
      topDrinkPillEl = null!;
      topPhasePillEl = null!;
      topTrayPillEl = null!;
      catARolePillEl = null!;
      catBRolePillEl = null!;
      catABubbleEl = null!;
      catBBubbleEl = null!;
      reviewCardEl = null!;
      reviewThumbCanvas = null!;
      reviewThumbCtx = null!;
      reviewKickerEl = null!;
      reviewStarsEl = null!;
      reviewScoreEl = null!;
      reviewStampEl = null!;
      reviewBreakdownEl = null!;
      reviewCommentEl = null!;
      reviewMetaEl = null!;
      ratingPickerEl = null!;
      ratingTitleEl = null!;
      ratingPickerSubEl = null!;
      ratingPickerFillEl = null!;
      phaseBadgeEl = null!;
      paceBtnEl = null!;
      progressFillEl = null!;
      ambientBtnEl = null!;
      muteBtnEl = null!;
      catASelectEl = null!;
      catBSelectEl = null!;
      todayCupsEl = null!;
      avgScoreEl = null!;
      trayCountEl = null!;
      logListEl = null!;

      if (styleEl) {
        styleEl.remove();
        styleEl = null;
      }
      if (hostEl) {
        hostEl.innerHTML = '';
        hostEl = null;
      }
    },

    handleRemoteRelay(msg: Record<string, unknown>): void {
      if (!mounted || disposed) return;
      const t = String(msg.t || '');

      // Exit must always execute immediately even while staggered 3D loading is still in flight!
      if (t === 'v_cafe_exit') {
        if (exitScheduled) return;
        exitScheduled = true;
        if (!stageReady) {
          desktopCfg?.onLoadingProgress?.('🚪 好友已离开双猫咖啡吧台~', 1.0);
        }
        desktopCfg?.onExitRequested();
        return;
      }

      // Buffer all incoming messages while staggered WebGL init is in flight — ZERO dropped early messages!
      if (!stageReady) {
        if (t === 'v_cafe_latte_cursor') {
          const idx = pendingRelays.findIndex((m) => m.t === 'v_cafe_latte_cursor');
          if (idx >= 0) pendingRelays[idx] = msg;
          else pendingRelays.push(msg);
        } else if (pendingRelays.length < 128) {
          pendingRelays.push(msg);
        }
        return;
      }

      dispatchRemoteRelay(msg);
    },

    updateDesktopAppearance(
      hostApp: VisitCatAppearance | null,
      peerApp: VisitCatAppearance | null,
      hostCustomParts3D?: CustomCatParts2D | null,
      peerCustomParts3D?: CustomCatParts2D | null,
    ): void {
      if (!desktopCfg || !mounted) return;
      const nextHostParts =
        hostCustomParts3D !== undefined
          ? hostCustomParts3D
          : hostApp?.hasCustomParts3D === false
            ? null
            : desktopCfg.hostCustomParts3D;
      const nextPeerParts =
        peerCustomParts3D !== undefined
          ? peerCustomParts3D
          : peerApp?.hasCustomParts3D === false
            ? null
            : desktopCfg.peerCustomParts3D;
      desktopCfg = {
        ...desktopCfg,
        hostAppearance: hostApp,
        peerAppearance: peerApp,
        hostBreed: hostApp?.skin?.id || desktopCfg.hostBreed,
        peerBreed: peerApp?.skin?.id || desktopCfg.peerBreed,
        ...(nextHostParts !== undefined ? { hostCustomParts3D: nextHostParts } : {}),
        ...(nextPeerParts !== undefined ? { peerCustomParts3D: nextPeerParts } : {}),
      };
      if (stationsSwapped) {
        breedA = desktopCfg.peerBreed || 'orange-tabby';
        breedB = desktopCfg.hostBreed || 'black';
        desktopAppA = peerApp;
        desktopAppB = hostApp;
        desktopPartsA = desktopCfg.peerCustomParts3D ?? null;
        desktopPartsB = desktopCfg.hostCustomParts3D ?? null;
      } else {
        breedA = desktopCfg.hostBreed || 'black';
        breedB = desktopCfg.peerBreed || 'orange-tabby';
        desktopAppA = hostApp;
        desktopAppB = peerApp;
        desktopPartsA = desktopCfg.hostCustomParts3D ?? null;
        desktopPartsB = desktopCfg.peerCustomParts3D ?? null;
      }
      applyCatSkins();
    },

    onTypingActivity(): void {
      if (!mounted || disposed || !stageReady) return;
      if (phase === 'coop_grind_froth' || phase === 'coop_handoff' || (phase === 'coop_latte_art' && !phasePausedForStudio)) {
        phaseTime += 0.14;
      }
    },

    syncAudioSettings(): void {
      syncAudioVolume();
    },
  };
}
