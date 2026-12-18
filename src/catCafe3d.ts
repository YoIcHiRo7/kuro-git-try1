import * as THREE from 'three';
import type { KuroCatEngine3D } from './catEngine3d';
import type { Character3DAdapter, Character3DCafeState } from './customCharacterTypes';
import { TaperTube3D, approach, clamp, mix, smoothstep } from './keyboard3d';
import { CatCafeAudio } from './catCafeAudio';
import { createPresetLatteArtTexture, drawSignatureLatteArt } from './catCafeLatteArt';
import { drawRoundRect } from './roundRectCompat';
import {
  CAFE_DRINKS,
  getCafeDrinkSpec,
  loadCafeState,
  saveCafeState,
  todayCafeDateIso,
  type CafeAmbientMode,
  type CafeBrewPhase,
  type CafeDrinkId,
  type CafeDrinkSpec,
  type CafePersistedState,
  type CafeRuntimeSnapshot,
} from './catCafeTypes';

interface KuroCat3DRigBridge {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  catRoot: THREE.Group;
  catShadow?: THREE.Mesh;
  headMount: THREE.Group;
  homePos: THREE.Vector3;
  desk: { deskGroup: THREE.Group };
  camAnchor: THREE.Vector3;
  orbitAzimuthTarget: number;
  orbitElevTarget: number;
  renderScale: number;
  lastCamKey: string;
  lastInput: number;
  elapsed: number;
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
  yawnGroup?: THREE.Group;
  yowlGroup?: THREE.Group;
  tailRestPts: THREE.Vector3[];
  tailCurve: THREE.CatmullRomCurve3;
  tailLimb: {
    fill: { mesh: THREE.Mesh };
    caps: THREE.Mesh[];
    update(
      point: (u: number, out: THREE.Vector3) => void,
      radius: (u: number) => number,
    ): void;
  };
  tailRadiusAt(u: number): number;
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
  attachLocal(local: THREE.Vector3, out: THREE.Vector3): THREE.Vector3;
  deformCatBody(): void;
  placeHeadAndCollar(): void;
  currentSkin?: { id: string; name?: string } | null;
  activeCustomAdapter?: Character3DAdapter | null;
  setSeatedCatVisible?(visible: boolean): void;
  wakeRendering?: () => void;
}

interface SteamPuff3D {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  x0: number;
  y0: number;
  z0: number;
  phase: number;
  speed: number;
  driftX: number;
  driftZ: number;
  baseScale: number;
  slotIdx: number; // -1 = brewing mug, -2 = espresso wand, 0..2 = served tray slot
}

interface FloatingGlyph {
  text: string;
  worldPos: THREE.Vector3;
  vy: number;
  vx: number;
  age: number;
  maxAge: number;
  size: number;
}

interface DeformablePatch {
  geo: THREE.BufferGeometry;
  restLocal: THREE.Vector3[];
}

interface ServedSlot3D {
  index: number;
  pos: THREE.Vector3;
  group: THREE.Group;
  mugSub: THREE.Group;
  saucer: THREE.Mesh;
  hoverRing: THREE.Mesh;
  hoverRingMat: THREE.MeshBasicMaterial;
  liquidMat: THREE.ShaderMaterial;
  foamMat: THREE.ShaderMaterial;
  artMesh: THREE.Mesh;
  artMat: THREE.MeshBasicMaterial;
  drink: CafeDrinkSpec | null;
  customArtCanvas: HTMLCanvasElement | null;
  customArtTex: THREE.CanvasTexture | null;
  hoverScale: number;
  popAge: number;
}

interface PausedBrewState {
  phase: CafeBrewPhase;
  phaseTime: number;
  drink: CafeDrinkSpec;
  customArtCanvas: HTMLCanvasElement | null;
}

const PHASE_DURATIONS: Record<CafeBrewPhase, number> = {
  grinding: 20,
  pouring: 42,
  frothing: 24,
  serving: 4.8,
  waiting: 999999,
  sipping: 8.6,
};

const TOTAL_BREW_DURATION =
  PHASE_DURATIONS.grinding + PHASE_DURATIONS.pouring + PHASE_DURATIONS.frothing;

// Brewing station anchor (center-left) and 3 dedicated right-side serving tray cup slots
const BREW_MUG_POS = new THREE.Vector3(-0.10, 0.47, 0.70);
const SERVED_SLOT_POS: readonly THREE.Vector3[] = [
  new THREE.Vector3(0.50, 0.484, 0.72),
  new THREE.Vector3(0.79, 0.484, 0.76),
  new THREE.Vector3(1.08, 0.484, 0.70),
];

/**
 * Self-lit warm cozy designer-toy toon shader matching KuroCatEngine3D's zero-light scene.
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
  g.addColorStop(0, 'rgba(38, 22, 12, 0.34)');
  g.addColorStop(0.6, 'rgba(38, 22, 12, 0.14)');
  g.addColorStop(1, 'rgba(38, 22, 12, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeCounterSignTex(maxAnisotropy = 8): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#2b160a';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.strokeStyle = '#f2c67d';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, 996, 228);
  ctx.strokeStyle = 'rgba(242, 198, 125, 0.34)';
  ctx.lineWidth = 4;
  ctx.strokeRect(30, 30, 964, 196);
  ctx.fillStyle = '#f8d594';
  for (const [rx, ry] of [[42, 42], [982, 42], [42, 214], [982, 214]]) {
    ctx.beginPath();
    ctx.arc(rx, ry, 8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.save();
  ctx.translate(114, 138);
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

  ctx.save();
  ctx.font = '900 84px "Segoe UI", "Arial Black", -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(10, 4, 1, 0.85)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = '#fffdf8';
  ctx.fillText('KUROCAT CAFÉ', 514, 132);
  ctx.restore();

  ctx.save();
  ctx.translate(910, 136);
  ctx.fillStyle = '#f8cf86';
  ctx.beginPath();
  ctx.ellipse(0, 14, 24, 18, 0, 0, Math.PI * 2);
  ctx.fill();
  for (const [tx, ty, tr] of [[-26, -13, 9.2], [-9, -24, 10], [9, -24, 10], [26, -13, 9.2]]) {
    ctx.beginPath();
    ctx.arc(tx, ty, tr, 0, Math.PI * 2);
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

function makeApronTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f2e4cc';
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = 'rgba(164, 122, 78, 0.08)';
  for (let x = 0; x < 256; x += 10) ctx.fillRect(x, 0, 3, 256);
  ctx.fillStyle = '#c89e70';
  ctx.fillRect(0, 0, 256, 12);
  ctx.fillRect(0, 0, 8, 256);
  ctx.fillRect(248, 0, 8, 256);
  ctx.strokeStyle = '#9c6e44';
  ctx.lineWidth = 2.5;
  ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(14, 20);
  ctx.lineTo(242, 20);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#e6d1b1';
  ctx.strokeStyle = '#b48759';
  ctx.lineWidth = 4.5;
  ctx.beginPath();
  drawRoundRect(ctx, 58, 92, 140, 102, 18);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#6f4324';
  ctx.beginPath();
  ctx.ellipse(128, 152, 20, 14, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(105, 130, 7.5, 0, Math.PI * 2);
  ctx.arc(120, 122, 8, 0, Math.PI * 2);
  ctx.arc(136, 122, 8, 0, Math.PI * 2);
  ctx.arc(151, 130, 7.5, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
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
  ctx.arc(104, 52, 6.2, 0, Math.PI * 2);
  ctx.arc(152, 52, 6.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(102, 50, 2.0, 0, Math.PI * 2);
  ctx.arc(150, 50, 2.0, 0, Math.PI * 2);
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
  ctx.ellipse(86, 63, 10, 5.5, 0, 0, Math.PI * 2);
  ctx.ellipse(170, 63, 10, 5.5, 0, 0, Math.PI * 2);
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
  ctx.arc(64, 64, 60, 0, Math.PI * 2);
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
  ctx.arc(64, 64, 7, 0, Math.PI * 2);
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function evalKuroTorsoRadius(y: number): number {
  const pts: Array<[number, number]> = [
    [0.19, 0.74],
    [0.43, 0.80],
    [0.67, 0.76],
    [0.91, 0.68],
    [1.12, 0.60],
    [1.32, 0.57],
  ];
  if (y <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [y0, r0] = pts[i];
    const [y1, r1] = pts[i + 1];
    if (y <= y1) {
      const t = (y - y0) / (y1 - y0);
      return r0 + (r1 - r0) * t;
    }
  }
  return pts[pts.length - 1][1];
}

function buildBodyHuggingPatch(
  segU: number,
  segV: number,
  evalPoint: (u: number, v: number) => THREE.Vector3,
): DeformablePatch {
  const cols = segU + 1;
  const rows = segV + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const restLocal: THREE.Vector3[] = [];
  const indices: number[] = [];

  for (let j = 0; j < rows; j++) {
    const v = j / segV;
    for (let i = 0; i < cols; i++) {
      const u = i / segU;
      const idx = j * cols + i;
      const p = evalPoint(u, v);
      restLocal.push(p);
      positions[idx * 3] = p.x;
      positions[idx * 3 + 1] = p.y;
      positions[idx * 3 + 2] = p.z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * cols + i;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, restLocal };
}

export class CatCafeController3D {
  private readonly rig: KuroCat3DRigBridge;
  private readonly hudCtx: CanvasRenderingContext2D;
  public readonly audio = new CatCafeAudio();

  private active = false;
  private disposed = false;
  private interactiveLattePaused = false;

  // Saved camera & transform state for exact restore on stop()
  private readonly savedCamAnchor = new THREE.Vector3();
  private savedOrbitAz = 0;
  private savedOrbitEl = 20;
  private savedRenderScale = 1;

  // Cozy wider Café counter framing (fits espresso + brewing zone + 3 right-side served cups cleanly!)
  private readonly cafeCamAnchor = new THREE.Vector3(0.05, 0.72, 0.34);
  private readonly cafeNaiwaCamAnchor = new THREE.Vector3(0.05, 0.78, 0.34);
  private readonly cafeOrbitAz = 0;
  private readonly cafeOrbitEl = 22;
  private readonly cafeRenderScaleMul = 0.86;

  // 3D Scene roots & animated props
  private readonly root = new THREE.Group();
  private readonly beretGroup = new THREE.Group();
  private readonly apronGroup = new THREE.Group();
  private apronMat!: THREE.ShaderMaterial;
  private strapMat!: THREE.ShaderMaterial;
  private wasNaiwaBarista = false;
  private readonly cafeAdapterState: Character3DCafeState = {
    active: false,
    dt: 1 / 60,
    elapsed: 0,
    phase: 'grinding',
    phaseTime: 0,
    rootPos: new THREE.Vector3(),
    rootRot: new THREE.Euler(),
    rootScale: 0.9,
    leftHandWorld: new THREE.Vector3(),
    rightHandWorld: new THREE.Vector3(),
    lookTargetWorld: new THREE.Vector3(),
    leanX: 0,
    leanZ: 0,
    headYaw: 0,
    headPitch: 0,
    headRoll: 0,
    isHappy: false,
    sipPulse: 0,
    bellTapAmt: 0,
    petTriggered: false,
    privacyAmt: 0,
  };
  private readonly espressoGroup = new THREE.Group();
  private saucerMesh!: THREE.Mesh;
  private readonly mugGroup = new THREE.Group();
  private readonly sipMugGroup = new THREE.Group();
  private readonly kettleGroup = new THREE.Group();
  private readonly pitcherGroup = new THREE.Group();
  private readonly bellGroup = new THREE.Group();
  private bellPlunger!: THREE.Mesh;
  private espressoLedMat!: THREE.ShaderMaterial;

  // Active brewing mug sub-parts
  private mugLiquidMesh!: THREE.Mesh;
  private mugLiquidMat!: THREE.ShaderMaterial;
  private mugFoamMesh!: THREE.Mesh;
  private mugFoamMat!: THREE.ShaderMaterial;
  private latteArtMesh!: THREE.Mesh;
  private latteArtMat!: THREE.MeshBasicMaterial;

  // Dedicated sipping mug sub-parts (picks up any clicked right-side tray cup!)
  private sipLiquidMesh!: THREE.Mesh;
  private sipLiquidMat!: THREE.ShaderMaterial;
  private sipFoamMesh!: THREE.Mesh;
  private sipFoamMat!: THREE.ShaderMaterial;
  private sipArtMesh!: THREE.Mesh;
  private sipArtMat!: THREE.MeshBasicMaterial;
  private sipCustomArtTex: THREE.CanvasTexture | null = null;

  private pourTube!: TaperTube3D;
  private pourMat!: THREE.ShaderMaterial;

  private readonly servedSlots: ServedSlot3D[] = [];
  private readonly presetArtTexMap = new Map<CafeDrinkId, THREE.CanvasTexture>();
  private activeCustomArtCanvas: HTMLCanvasElement | null = null;
  private activeCustomArtTex: THREE.CanvasTexture | null = null;

  private readonly steamPuffs: SteamPuff3D[] = [];
  private readonly apronPatches: DeformablePatch[] = [];
  private readonly glyphs: FloatingGlyph[] = [];
  private readonly disposables: Array<{ dispose(): void }> = [];

  // Simulation & Persistence State
  public persisted: CafePersistedState = loadCafeState();
  private phase: CafeBrewPhase = 'grinding';
  private phaseTime = 0;
  private currentDrink: CafeDrinkSpec = CAFE_DRINKS[0];
  private servedBellRung = false;
  private servingTargetSlot = 0;
  private sipSoundCount = 0;
  private sippingSlotIdx = -1;
  private sippingDrink: CafeDrinkSpec | null = null;
  private readonly sippingOrigin = new THREE.Vector3();
  private pausedBrew: PausedBrewState | null = null;

  private servedBannerTimer = 0;
  private servedBannerText = '';
  private petHappyTimer = 0;
  private boostGlow = 0;
  private hoveredSlotIdx = -1;
  private hoveredLatteTarget = false;
  private loupeHitRect: {
    cx: number;
    cy: number;
    r: number;
    pillX: number;
    pillY: number;
    pillW: number;
    pillH: number;
  } | null = null;

  // Strictly incremental animation phase accumulators (ZERO `Math.sin(t * dynamicFreq)`)
  private idlePhase = 0;
  private grindPhase = 0;
  private swirlPhase = 0;
  private tailPhase = 0;
  private hopPhase = 0;
  private bellPress = 0;

  // Smoothed rig variables
  private smoothLeanX = 0;
  private smoothLeanZ = 0;
  private smoothSquash = 0;
  private smoothHeadYaw = 0;
  private smoothHeadPitch = 0;
  private smoothHeadRoll = 0;
  private readonly smoothPawL = new THREE.Vector3(-0.30, 0.56, 0.52);
  private readonly smoothPawR = new THREE.Vector3(0.32, 0.56, 0.52);

  // Scratch vectors (zero per-frame GC allocations)
  private readonly tmpV1 = new THREE.Vector3();
  private readonly tmpV2 = new THREE.Vector3();
  private readonly tmpV3 = new THREE.Vector3();
  private readonly tmpLocalPt = new THREE.Vector3();
  private readonly tmpInvHead = new THREE.Matrix4();
  private readonly tmpLocalLook = new THREE.Vector3();
  private readonly tmpProj = new THREE.Vector3();

  private lastEmitMs = 0;
  public onSnapshot?: (snap: CafeRuntimeSnapshot) => void;
  public onOpenLatteStudio?: (drink: CafeDrinkSpec) => void;
  public isPrivacyActive: () => boolean = () => false;

  constructor(
    private readonly engine3d: KuroCatEngine3D,
    private readonly hudCanvas: HTMLCanvasElement,
  ) {
    this.rig = engine3d as unknown as KuroCat3DRigBridge;
    this.hudCtx = hudCanvas.getContext('2d')!;
    this.currentDrink = this.pickNextDrink();
    this.buildScene3D();
    this.root.visible = false;
    this.beretGroup.visible = false;
    this.apronGroup.visible = false;
  }

  private track<T extends { dispose(): void }>(res: T): T {
    this.disposables.push(res);
    return res;
  }

  private pickNextDrink(): CafeDrinkSpec {
    if (this.persisted.selectedDrinkId !== 'auto') {
      return getCafeDrinkSpec(this.persisted.selectedDrinkId);
    }
    // On first cup of the day, prioritize one of the 5 special latte-art drinks so user sees latte art right away!
    if (this.persisted.todayCups === 0) {
      const lattePool = CAFE_DRINKS.filter((d) => Boolean(d.latteArt) && d.rarity !== 'secret');
      if (lattePool.length > 0) {
        return lattePool[Math.floor(Math.random() * lattePool.length)];
      }
    }
    const uncollected = CAFE_DRINKS.filter((d) => !this.persisted.drinkCounts[d.id]);
    if (uncollected.length > 0) {
      const pool = uncollected.filter((d) => d.rarity !== 'secret');
      if (pool.length > 0 && Math.random() < 0.85) {
        return pool[Math.floor(Math.random() * pool.length)];
      }
      return uncollected[Math.floor(Math.random() * uncollected.length)];
    }
    return CAFE_DRINKS[Math.floor(Math.random() * CAFE_DRINKS.length)];
  }

  private getTrayCount(): number {
    let n = 0;
    for (const s of this.servedSlots) {
      if (s.drink) n++;
    }
    return n;
  }

  private findFirstEmptyTraySlot(): number {
    for (let i = 0; i < this.servedSlots.length; i++) {
      if (!this.servedSlots[i].drink) return i;
    }
    return -1;
  }

  private createCeramicMugVisuals(
    mugFaceMat: THREE.ShaderMaterial,
    creamMat: THREE.ShaderMaterial,
    innerMat: THREE.ShaderMaterial,
    targetGroup: THREE.Group,
  ): {
    liquidMesh: THREE.Mesh;
    liquidMat: THREE.ShaderMaterial;
    foamMesh: THREE.Mesh;
    foamMat: THREE.ShaderMaterial;
    artMesh: THREE.Mesh;
    artMat: THREE.MeshBasicMaterial;
  } {
    const mugOuter = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.138, 0.114, 0.205, 24, 1, true)),
      mugFaceMat,
    );
    mugOuter.rotation.y = Math.PI;
    mugOuter.position.y = 0.12;
    const mugBottom = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.114, 0.112, 0.02, 20)), creamMat);
    mugBottom.position.y = 0.024;
    const mugInner = new THREE.Mesh(
      this.track(new THREE.CylinderGeometry(0.125, 0.104, 0.195, 20, 1, true)),
      innerMat,
    );
    mugInner.position.y = 0.122;
    const mugRim = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.131, 0.011, 10, 24)), creamMat);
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

    // Plush domed microfoam pillow sitting right up at the mug rim so latte art is super visible!
    const foamMat = this.track(createCafeToonMaterial('#fff6ea', { specStrength: 0.12 }));
    const foamMesh = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(0.124, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)),
      foamMat,
    );
    foamMesh.scale.set(1, 0.22, 1);
    foamMesh.position.y = 0.205;

    const artMat = this.track(
      new THREE.MeshBasicMaterial({ map: null, transparent: true, opacity: 0, depthWrite: false }),
    );
    const artMesh = new THREE.Mesh(this.track(new THREE.CircleGeometry(0.122, 26)), artMat);
    artMesh.rotation.x = -Math.PI / 2;
    artMesh.position.y = 0.233;

    targetGroup.add(mugOuter, mugBottom, mugInner, mugRim, mugHandle, liquidMesh, foamMesh, artMesh);
    return { liquidMesh, liquidMat, foamMesh, foamMat, artMesh, artMat };
  }

  private buildScene3D(): void {
    const maxAniso = this.rig.renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;

    // Pre-generate crisp 512x512 textures for all 5 signature latte-art drinks!
    for (const dr of CAFE_DRINKS) {
      if (dr.latteArt) {
        const tex = createPresetLatteArtTexture(dr, maxAniso);
        if (tex) {
          this.track(tex);
          this.presetArtTexMap.set(dr.id, tex);
        }
      }
    }

    const woodTopMat = this.track(createCafeToonMaterial('#dfa268', { rimHex: '#ffefd5', specStrength: 0.22 }));
    const woodDarkMat = this.track(createCafeToonMaterial('#7d4e2e', { rimHex: '#d49a6a', specStrength: 0.10 }));
    const woodSlatMat = this.track(createCafeToonMaterial('#6b4125', { rimHex: '#c68a58', specStrength: 0.08 }));
    const trayMat = this.track(createCafeToonMaterial('#5b341b', { rimHex: '#d49a6a', specStrength: 0.14 }));
    const trayInnerMat = this.track(createCafeToonMaterial('#8c5a34', { rimHex: '#f0c696', specStrength: 0.12 }));
    const creamMat = this.track(createCafeToonMaterial('#f5ead8', { rimHex: '#ffffff', specStrength: 0.24 }));
    const espressoBodyMat = this.track(createCafeToonMaterial('#e5d0b0', { rimHex: '#fff5e4', specStrength: 0.22 }));
    const brassMat = this.track(createCafeToonMaterial('#e5a94c', { rimHex: '#fff3c4', specStrength: 0.45 }));
    const copperMat = this.track(createCafeToonMaterial('#d47f47', { rimHex: '#ffd8b0', specStrength: 0.48 }));
    const steelMat = this.track(createCafeToonMaterial('#cfd8e4', { rimHex: '#ffffff', specStrength: 0.52 }));
    const darkMetalMat = this.track(createCafeToonMaterial('#352620', { rimHex: '#8c7468', specStrength: 0.25 }));

    // 1) Grounding Contact Shadow under Counter
    const shadowTex = this.track(makeSoftShadowTex());
    const shadowPlane = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(3.0, 1.35)),
      this.track(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false })),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.set(0.05, 0.002, 0.68);
    this.root.add(shadowPlane);

    // 2) Warm Wider 3D Wooden Café Counter (left equipment + center brew + right 3-cup serving bar!)
    const counterGroup = new THREE.Group();
    counterGroup.position.set(0.04, 0, 0.69);

    const baseBody = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.38, 0.42, 0.48)), woodDarkMat);
    baseBody.position.set(0, 0.21, 0);
    counterGroup.add(baseBody);

    const slatGeo = this.track(new THREE.BoxGeometry(0.06, 0.36, 0.018));
    for (let i = -8; i <= 8; i++) {
      const slat = new THREE.Mesh(slatGeo, woodSlatMat);
      slat.position.set(i * 0.135, 0.21, 0.242);
      counterGroup.add(slat);
    }

    const topSlab = new THREE.Mesh(this.track(new THREE.BoxGeometry(2.50, 0.056, 0.56)), woodTopMat);
    topSlab.position.set(0, 0.442, 0.01);
    counterGroup.add(topSlab);

    // Razor-sharp HiDPI KUROCAT CAFÉ wooden front signboard
    const signTex = this.track(makeCounterSignTex(maxAniso));
    const signBacking = new THREE.Mesh(this.track(new THREE.BoxGeometry(1.24, 0.27, 0.028)), woodDarkMat);
    signBacking.position.set(0, 0.215, 0.252);
    const signFrontMat = this.track(new THREE.MeshBasicMaterial({ map: signTex }));
    const signFront = new THREE.Mesh(this.track(new THREE.PlaneGeometry(1.20, 0.245)), signFrontMat);
    signFront.position.set(0, 0.215, 0.268);
    counterGroup.add(signBacking, signFront);

    // Right-Side Dedicated 3-Cup Wooden Serving Tray Mat (x = +0.44 .. +1.18)
    const trayBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.86, 0.016, 0.38)), trayMat);
    trayBase.position.set(0.75, 0.476, 0.03);
    const trayInner = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.80, 0.018, 0.32)), trayInnerMat);
    trayInner.position.set(0.75, 0.477, 0.03);
    counterGroup.add(trayBase, trayInner);

    this.root.add(counterGroup);

    // 3) Retro Mini 3D Espresso Machine (Left side of counter)
    this.espressoGroup.position.set(-0.74, 0.47, 0.64);
    const espBase = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.06, 0.34)), darkMetalMat);
    espBase.position.y = 0.03;
    const espBack = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.38, 0.44, 0.20)), espressoBodyMat);
    espBack.position.set(0, 0.27, -0.05);
    const espRecess = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.30, 0.29, 0.025)), darkMetalMat);
    espRecess.position.set(0, 0.21, 0.048);
    const espTop = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.41, 0.13, 0.30)), espressoBodyMat);
    espTop.position.set(0, 0.45, 0.0);
    const espCapTrim = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.42, 0.022, 0.31)), woodDarkMat);
    espCapTrim.position.set(0, 0.518, 0.0);
    const espBrassCap = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.068, 0.062, 0.09, 16)), brassMat);
    espBrassCap.position.set(0, 0.34, 0.07);
    const portaHandle = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.018, 0.022, 0.18, 10)), woodDarkMat);
    portaHandle.rotation.x = Math.PI / 2;
    portaHandle.position.set(0, 0.31, 0.19);
    const grate = new THREE.Mesh(this.track(new THREE.BoxGeometry(0.30, 0.016, 0.14)), steelMat);
    grate.position.set(0, 0.064, 0.08);
    const shotCup = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.044, 0.034, 0.065, 14)), creamMat);
    shotCup.position.set(0, 0.104, 0.08);
    const gaugeTex = this.track(makePressureGaugeTex());
    const gauge = new THREE.Mesh(
      this.track(new THREE.CircleGeometry(0.048, 20)),
      this.track(new THREE.MeshBasicMaterial({ map: gaugeTex })),
    );
    gauge.position.set(-0.10, 0.45, 0.153);
    this.espressoLedMat = this.track(
      createCafeToonMaterial('#34d399', { emissiveHex: '#34d399', emissiveStrength: 0.75 }),
    );
    const led = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.022, 12, 10)), this.espressoLedMat);
    led.position.set(0.11, 0.45, 0.15);
    const miniCup = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.042, 0.034, 0.06, 14)), creamMat);
    miniCup.position.set(-0.08, 0.556, -0.02);
    const wand = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.008, 0.008, 0.18, 8)), steelMat);
    wand.position.set(0.14, 0.28, 0.06);
    wand.rotation.z = -0.22;
    this.espressoGroup.add(
      espBase,
      espBack,
      espRecess,
      espTop,
      espCapTrim,
      espBrassCap,
      portaHandle,
      grate,
      shotCup,
      gauge,
      led,
      miniCup,
      wand,
    );
    this.root.add(this.espressoGroup);

    // 4) Center-Left Active Brewing Ceramic Smile Mug + Dedicated Sipping Mug + 3 Right-Side Served Cup Slots
    const mugFaceTex = this.track(makeMugFaceTex());
    const mugFaceMat = this.track(createCafeToonMaterial('#ffffff', { map: mugFaceTex, specStrength: 0.28 }));
    const mugInnerMat = this.track(createCafeToonMaterial('#e8dccb', { side: THREE.BackSide, specStrength: 0.08 }));

    this.saucerMesh = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.195, 0.14, 0.024, 24)), creamMat);
    this.saucerMesh.position.set(BREW_MUG_POS.x, BREW_MUG_POS.y + 0.012, BREW_MUG_POS.z);
    this.root.add(this.saucerMesh);

    this.mugGroup.position.copy(BREW_MUG_POS);
    const mainMug = this.createCeramicMugVisuals(mugFaceMat, creamMat, mugInnerMat, this.mugGroup);
    this.mugLiquidMesh = mainMug.liquidMesh;
    this.mugLiquidMat = mainMug.liquidMat;
    this.mugFoamMesh = mainMug.foamMesh;
    this.mugFoamMat = mainMug.foamMat;
    this.latteArtMesh = mainMug.artMesh;
    this.latteArtMat = mainMug.artMat;
    this.root.add(this.mugGroup);

    // Dedicated Sipping Mug (used when user clicks any of the 3 served cups on the right!)
    const sipMug = this.createCeramicMugVisuals(mugFaceMat, creamMat, mugInnerMat, this.sipMugGroup);
    this.sipLiquidMesh = sipMug.liquidMesh;
    this.sipLiquidMat = sipMug.liquidMat;
    this.sipFoamMesh = sipMug.foamMesh;
    this.sipFoamMat = sipMug.foamMat;
    this.sipArtMesh = sipMug.artMesh;
    this.sipArtMat = sipMug.artMat;
    this.sipMugGroup.visible = false;
    this.root.add(this.sipMugGroup);

    // 3 Clickable Served Cups resting on the right-side wooden tray!
    for (let i = 0; i < SERVED_SLOT_POS.length; i++) {
      const slotPos = SERVED_SLOT_POS[i];
      const slotGroup = new THREE.Group();
      slotGroup.position.copy(slotPos);
      slotGroup.visible = false;

      const saucer = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.155, 0.115, 0.02, 22)), creamMat);
      saucer.position.y = 0.01;
      slotGroup.add(saucer);

      const hoverRingMat = this.track(
        new THREE.MeshBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0, depthWrite: false }),
      );
      const hoverRing = new THREE.Mesh(this.track(new THREE.RingGeometry(0.145, 0.178, 24)), hoverRingMat);
      hoverRing.rotation.x = -Math.PI / 2;
      hoverRing.position.y = 0.005;
      slotGroup.add(hoverRing);

      const mugSub = new THREE.Group();
      mugSub.scale.setScalar(0.84);
      const parts = this.createCeramicMugVisuals(mugFaceMat, creamMat, mugInnerMat, mugSub);
      // Full poured cup ready for clicking & sipping!
      parts.liquidMesh.scale.set(1, 0.96, 1);
      parts.liquidMesh.position.y = 0.036 + 0.175 * 0.96 * 0.5;
      parts.foamMesh.position.y = 0.204;
      parts.artMesh.position.y = 0.233;
      // Gently tilt served cups 10° toward camera so their cute face & top latte art both sparkle!
      mugSub.rotation.x = 0.14;
      slotGroup.add(mugSub);

      this.root.add(slotGroup);
      this.servedSlots.push({
        index: i,
        pos: slotPos.clone(),
        group: slotGroup,
        mugSub,
        saucer,
        hoverRing,
        hoverRingMat,
        liquidMat: parts.liquidMat,
        foamMat: parts.foamMat,
        artMesh: parts.artMesh,
        artMat: parts.artMat,
        drink: null,
        customArtCanvas: null,
        customArtTex: null,
        hoverScale: 1,
        popAge: 1,
      });
    }

    // 5) 3D Copper Gooseneck Pour-Over Kettle (rests neatly behind center-right of brewing zone)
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
    this.kettleGroup.add(kBody, kLid, kKnob, kHandle, kSpout);
    this.kettleGroup.position.set(0.20, 0.47, 0.56);
    this.root.add(this.kettleGroup);

    // 6) 3D Stainless Milk Frothing Pitcher
    const pBody = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.068, 0.084, 0.145, 18)), steelMat);
    pBody.position.y = 0.072;
    const pHandle = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(0.044, 0.012, 8, 14, Math.PI * 1.1)),
      steelMat,
    );
    pHandle.position.set(-0.078, 0.08, 0);
    pHandle.rotation.z = Math.PI * 0.45;
    const pSpout = new THREE.Mesh(this.track(new THREE.ConeGeometry(0.024, 0.055, 10)), steelMat);
    pSpout.position.set(0.074, 0.132, 0);
    pSpout.rotation.z = -Math.PI * 0.42;
    this.pitcherGroup.add(pBody, pHandle, pSpout);
    this.pitcherGroup.position.set(-0.39, 0.47, 0.74);
    this.root.add(this.pitcherGroup);

    // 7) Shimmering 3D Pour Stream Tube
    this.pourMat = this.track(
      createCafeToonMaterial('#e6a24a', {
        rimHex: '#fff5d6',
        rimStrength: 0.45,
        emissiveHex: '#f59e0b',
        emissiveStrength: 0.22,
      }),
    );
    this.pourTube = new TaperTube3D(14, 7, this.pourMat, 12);
    this.pourTube.mesh.visible = false;
    this.root.add(this.pourTube.mesh);

    // 8) Brass Service Bell (between brewing mug and serving tray)
    this.bellGroup.position.set(0.21, 0.47, 0.84);
    const bBase = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.078, 0.084, 0.022, 18)), darkMetalMat);
    bBase.position.y = 0.011;
    const bDome = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(0.072, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.54)),
      brassMat,
    );
    bDome.position.y = 0.021;
    this.bellPlunger = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.02, 0.022, 0.03, 12)), brassMat);
    this.bellPlunger.position.y = 0.098;
    this.bellGroup.add(bBase, bDome, this.bellPlunger);
    this.root.add(this.bellGroup);

    // 9) Cozy Glass Pastry Dome with Golden 3D Croissant (tucked neatly on back-left!)
    const pastryGroup = new THREE.Group();
    pastryGroup.position.set(-1.05, 0.47, 0.55);
    pastryGroup.scale.setScalar(0.78);
    const pBoard = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.18, 0.185, 0.026, 22)), woodTopMat);
    pBoard.position.y = 0.013;
    const croissantMat = this.track(createCafeToonMaterial('#c97724', { rimHex: '#ffdf9e', specStrength: 0.22 }));
    const croissantCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.088, 0.048, 0.04),
      new THREE.Vector3(-0.046, 0.072, -0.02),
      new THREE.Vector3(0.0, 0.082, -0.036),
      new THREE.Vector3(0.046, 0.072, -0.02),
      new THREE.Vector3(0.088, 0.048, 0.04),
    ]);
    const croissant = new THREE.Mesh(this.track(new THREE.TubeGeometry(croissantCurve, 16, 0.036, 10, false)), croissantMat);
    const domeMat = this.track(
      createCafeToonMaterial('#ffffff', {
        rimHex: '#ffffff',
        rimStrength: 0.92,
        specStrength: 0.95,
        transparent: true,
        opacity: 0.16,
      }),
    );
    const dome = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(0.165, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.54)),
      domeMat,
    );
    dome.position.y = 0.026;
    const domeKnob = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.024, 12, 10)), domeMat);
    domeKnob.position.y = 0.202;
    pastryGroup.add(pBoard, croissant, dome, domeKnob);
    this.root.add(pastryGroup);

    // 10) Cute Mini Potted Succulent (Far front-left corner)
    const plantGroup = new THREE.Group();
    plantGroup.position.set(-1.10, 0.47, 0.80);
    const potMat = this.track(createCafeToonMaterial('#c97a57', { rimHex: '#f5b89a' }));
    const leafMat = this.track(createCafeToonMaterial('#6da86b', { rimHex: '#c7f0be' }));
    const pot = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.068, 0.052, 0.095, 14)), potMat);
    pot.position.y = 0.048;
    plantGroup.add(pot);
    const leafGeo = this.track(new THREE.SphereGeometry(0.036, 10, 8));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const leaf = new THREE.Mesh(leafGeo, leafMat);
      leaf.scale.set(0.75, 1.45, 0.55);
      leaf.position.set(Math.cos(a) * 0.032, 0.11, Math.sin(a) * 0.032);
      leaf.rotation.set(Math.sin(a) * 0.45, -a, -Math.cos(a) * 0.45);
      plantGroup.add(leaf);
    }
    this.root.add(plantGroup);

    // 11) Wearable Plush 3D Coffee Beret (mounted on headMount)
    const beretMat = this.track(createCafeToonMaterial('#7e4e2e', { rimHex: '#deb084', specStrength: 0.14 }));
    const beretTrimMat = this.track(createCafeToonMaterial('#4f2e19', { rimHex: '#a3714d', specStrength: 0.08 }));
    const beretDome = new THREE.Mesh(this.track(new THREE.SphereGeometry(0.30, 22, 16)), beretMat);
    beretDome.scale.set(1.04, 0.43, 0.98);
    beretDome.position.set(0, 0.065, 0);
    const beretBand = new THREE.Mesh(this.track(new THREE.TorusGeometry(0.225, 0.032, 10, 22)), beretTrimMat);
    beretBand.rotation.x = Math.PI / 2;
    beretBand.position.set(0, 0.015, 0);
    const beretStem = new THREE.Mesh(this.track(new THREE.CylinderGeometry(0.016, 0.022, 0.082, 8)), beretTrimMat);
    beretStem.position.set(0.02, 0.195, 0);
    beretStem.rotation.z = -0.16;
    this.beretGroup.add(beretDome, beretBand, beretStem);
    this.beretGroup.position.set(0.015, 0.422, 0.012);
    this.beretGroup.rotation.set(-0.06, 0.03, -0.11);

    // 12) Tailored Body-Hugging 3D Barista Bib Apron + Shoulder Straps
    const apronTex = this.track(makeApronTex());
    const apronMat = this.track(
      createCafeToonMaterial('#ffffff', { map: apronTex, side: THREE.DoubleSide, specStrength: 0.06 }),
    );
    const strapMat = this.track(
      createCafeToonMaterial('#c89e70', { rimHex: '#ffefd6', side: THREE.DoubleSide, specStrength: 0.08 }),
    );
    this.apronMat = apronMat;
    this.strapMat = strapMat;
    const bibPatch = buildBodyHuggingPatch(16, 10, (u, v) => {
      const y = mix(0.45, 1.03, v);
      const halfArc = mix(0.46, 0.30, smoothstep(0.0, 1.0, v));
      const theta = mix(-halfArc, halfArc, u);
      const r = evalKuroTorsoRadius(y) + 0.038;
      return new THREE.Vector3(Math.sin(theta) * r, y, Math.cos(theta) * r * 0.82);
    });
    this.track(bibPatch.geo);
    this.apronPatches.push(bibPatch);
    const apronMesh = new THREE.Mesh(bibPatch.geo, apronMat);
    apronMesh.frustumCulled = false;
    this.apronGroup.add(apronMesh);

    for (const side of [-1, 1] as const) {
      const strapPatch = buildBodyHuggingPatch(2, 8, (u, v) => {
        const y = mix(1.01, 1.24, v);
        const centerTheta = side * mix(0.24, 0.46, smoothstep(0.0, 1.0, v));
        const theta = centerTheta + (u - 0.5) * 0.085;
        const r = evalKuroTorsoRadius(y) + 0.034;
        return new THREE.Vector3(Math.sin(theta) * r, y, Math.cos(theta) * r * 0.82);
      });
      this.track(strapPatch.geo);
      this.apronPatches.push(strapPatch);
      const strapMesh = new THREE.Mesh(strapPatch.geo, strapMat);
      strapMesh.frustumCulled = false;
      this.apronGroup.add(strapMesh);
    }
    this.root.add(this.apronGroup);

    // 13) Volumetric 3D Steam Puff Pool (brewing mug + wand + 3 served cups!)
    const steamGeo = this.track(new THREE.SphereGeometry(0.042, 10, 8));
    // 8 brewing mug puffs
    for (let i = 0; i < 8; i++) {
      const mat = this.track(
        new THREE.MeshBasicMaterial({ color: '#fff8ee', transparent: true, opacity: 0, depthWrite: false }),
      );
      const mesh = new THREE.Mesh(steamGeo, mat);
      this.root.add(mesh);
      this.steamPuffs.push({
        mesh,
        mat,
        x0: BREW_MUG_POS.x + (Math.random() - 0.5) * 0.07,
        y0: BREW_MUG_POS.y + 0.22,
        z0: BREW_MUG_POS.z + (Math.random() - 0.5) * 0.05,
        phase: Math.random(),
        speed: 0.42 + Math.random() * 0.22,
        driftX: (Math.random() - 0.5) * 0.12,
        driftZ: (Math.random() - 0.5) * 0.05,
        baseScale: 0.52 + Math.random() * 0.4,
        slotIdx: -1,
      });
    }
    // 3 espresso steam wand puffs
    for (let i = 0; i < 3; i++) {
      const mat = this.track(
        new THREE.MeshBasicMaterial({ color: '#fff8ee', transparent: true, opacity: 0, depthWrite: false }),
      );
      const mesh = new THREE.Mesh(steamGeo, mat);
      this.root.add(mesh);
      this.steamPuffs.push({
        mesh,
        mat,
        x0: -0.60,
        y0: 0.66,
        z0: 0.70,
        phase: Math.random(),
        speed: 0.55 + Math.random() * 0.22,
        driftX: (Math.random() - 0.5) * 0.10,
        driftZ: (Math.random() - 0.5) * 0.05,
        baseScale: 0.45 + Math.random() * 0.35,
        slotIdx: -2,
      });
    }
    // 2 gentle steam puffs per served tray slot (6 total)
    for (let s = 0; s < SERVED_SLOT_POS.length; s++) {
      const sp = SERVED_SLOT_POS[s];
      for (let k = 0; k < 2; k++) {
        const mat = this.track(
          new THREE.MeshBasicMaterial({ color: '#fff8ee', transparent: true, opacity: 0, depthWrite: false }),
        );
        const mesh = new THREE.Mesh(steamGeo, mat);
        this.root.add(mesh);
        this.steamPuffs.push({
          mesh,
          mat,
          x0: sp.x + (k === 0 ? -0.02 : 0.02),
          y0: sp.y + 0.20,
          z0: sp.z,
          phase: (k * 0.5 + s * 0.27) % 1,
          speed: 0.38 + Math.random() * 0.16,
          driftX: (Math.random() - 0.5) * 0.08,
          driftZ: (Math.random() - 0.5) * 0.04,
          baseScale: 0.42 + Math.random() * 0.25,
          slotIdx: s,
        });
      }
    }

    this.rig.scene.add(this.root);
  }

  private applyDrinkToServedSlot(slot: ServedSlot3D, drink: CafeDrinkSpec | null, customCanvas: HTMLCanvasElement | null): void {
    if (slot.customArtTex) {
      slot.customArtTex.dispose();
      slot.customArtTex = null;
    }
    slot.drink = drink;
    slot.customArtCanvas = customCanvas;
    if (!drink) {
      slot.group.visible = false;
      slot.artMesh.visible = false;
      return;
    }

    (slot.liquidMat.uniforms.uColor.value as THREE.Color).set(drink.liquidHex);
    (slot.foamMat.uniforms.uColor.value as THREE.Color).set(drink.foamHex);

    if (customCanvas) {
      const maxAniso = this.rig.renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
      const tex = new THREE.CanvasTexture(customCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.max(1, Math.min(16, maxAniso));
      tex.needsUpdate = true;
      slot.customArtTex = tex;
      slot.artMat.map = tex;
      slot.artMat.opacity = 1.0;
      slot.artMat.needsUpdate = true;
      slot.artMesh.visible = true;
    } else if (drink.latteArt) {
      const presetTex = this.presetArtTexMap.get(drink.id) ?? null;
      slot.artMat.map = presetTex;
      slot.artMat.opacity = presetTex ? 1.0 : 0;
      slot.artMat.needsUpdate = true;
      slot.artMesh.visible = Boolean(presetTex);
    } else {
      slot.artMat.map = null;
      slot.artMat.opacity = 0;
      slot.artMesh.visible = false;
    }

    slot.group.visible = true;
    slot.mugSub.visible = true;
    slot.popAge = 0;
  }

  private persistTraySlots(): void {
    this.persisted.traySlots = this.servedSlots.map((s) => (s.drink ? s.drink.id : null));
    saveCafeState(this.persisted);
  }

  private hydratePersistedTray(): void {
    for (let i = 0; i < this.servedSlots.length; i++) {
      const id = this.persisted.traySlots[i];
      if (id) {
        this.applyDrinkToServedSlot(this.servedSlots[i], getCafeDrinkSpec(id), null);
        this.servedSlots[i].popAge = 1;
      } else {
        this.applyDrinkToServedSlot(this.servedSlots[i], null, null);
      }
    }
  }

  public start(): void {
    if (this.disposed || this.active) return;
    this.active = true;
    this.interactiveLattePaused = false;
    this.pausedBrew = null;
    this.sippingSlotIdx = -1;
    this.sippingDrink = null;
    this.sipMugGroup.visible = false;
    this.hoveredSlotIdx = -1;
    this.hoveredLatteTarget = false;

    this.savedCamAnchor.copy(this.rig.camAnchor);
    this.savedOrbitAz = this.rig.orbitAzimuthTarget;
    this.savedOrbitEl = this.rig.orbitElevTarget;
    this.savedRenderScale = this.rig.renderScale;

    this.rig.desk.deskGroup.visible = false;
    this.rig.desk.deskGroup.position.y = -2.0;

    this.root.visible = true;
    const startIsNaiwa = this.isNaiwaBarista();
    this.syncBaristaBeretMount(startIsNaiwa, false);
    this.apronGroup.visible = !startIsNaiwa;

    this.rig.orbitAzimuthTarget = this.cafeOrbitAz;
    this.rig.orbitElevTarget = this.cafeOrbitEl;
    this.rig.camAnchor.copy(startIsNaiwa ? this.cafeNaiwaCamAnchor : this.cafeCamAnchor);
    this.engine3d.setRenderScale(this.savedRenderScale * this.cafeRenderScaleMul);
    this.rig.lastCamKey = '';

    this.hydratePersistedTray();
    this.clearActiveCustomArt();
    this.servedBellRung = false;
    this.sipSoundCount = 0;

    if (this.findFirstEmptyTraySlot() === -1) {
      this.phase = 'waiting';
      this.phaseTime = 0;
    } else {
      this.phase = 'grinding';
      this.phaseTime = 0;
    }

    // Optional dev/QA URL preview hooks (?cafe=1&cafePhase=grinding|pouring|latte|serving|tray|sipping)
    const q = new URLSearchParams(window.location.search);
    const previewPhase = q.get('cafePhase');
    if (previewPhase === 'grinding') {
      this.currentDrink = getCafeDrinkSpec('paw_latte');
      this.phase = 'grinding';
      this.phaseTime = 6.0;
    } else if (previewPhase === 'pouring') {
      this.currentDrink = getCafeDrinkSpec('osmanthus_oat');
      this.phase = 'pouring';
      this.phaseTime = 18.0;
      this.applyDrinkToServedSlot(this.servedSlots[0], getCafeDrinkSpec('paw_latte'), null);
      this.servedSlots[0].popAge = 1;
    } else if (previewPhase === 'latte') {
      this.currentDrink = getCafeDrinkSpec('kuro_matcha');
      this.phase = 'frothing';
      this.phaseTime = 16.0;
      this.applyDrinkToServedSlot(this.servedSlots[0], getCafeDrinkSpec('paw_latte'), null);
      this.applyDrinkToServedSlot(this.servedSlots[1], getCafeDrinkSpec('strawberry_cloud'), null);
      this.servedSlots[0].popAge = 1;
      this.servedSlots[1].popAge = 1;
    } else if (previewPhase === 'serving') {
      this.currentDrink = getCafeDrinkSpec('paw_latte');
      this.phase = 'serving';
      this.phaseTime = 1.6;
      this.servedBellRung = true;
      this.servedBannerText = `叮咚~ 🐾 猫爪厚乳拿铁 · 肉垫猫爪拉花完成！`;
      this.servedBannerTimer = 4.2;
      this.applyDrinkToServedSlot(this.servedSlots[0], getCafeDrinkSpec('kuro_matcha'), null);
      this.applyDrinkToServedSlot(this.servedSlots[1], getCafeDrinkSpec('strawberry_cloud'), null);
      this.servedSlots[0].popAge = 1;
      this.servedSlots[1].popAge = 1;
    } else if (previewPhase === 'tray') {
      this.applyDrinkToServedSlot(this.servedSlots[0], getCafeDrinkSpec('paw_latte'), null);
      this.applyDrinkToServedSlot(this.servedSlots[1], getCafeDrinkSpec('kuro_matcha'), null);
      this.applyDrinkToServedSlot(this.servedSlots[2], getCafeDrinkSpec('midnight_special'), null);
      for (const s of this.servedSlots) s.popAge = 1;
      this.phase = 'waiting';
      this.phaseTime = 0;
      this.hoveredSlotIdx = 1;
    } else if (previewPhase === 'sipping') {
      this.applyDrinkToServedSlot(this.servedSlots[0], getCafeDrinkSpec('paw_latte'), null);
      this.applyDrinkToServedSlot(this.servedSlots[1], getCafeDrinkSpec('kuro_matcha'), null);
      this.applyDrinkToServedSlot(this.servedSlots[2], getCafeDrinkSpec('strawberry_cloud'), null);
      for (const s of this.servedSlots) s.popAge = 1;
      this.beginSippingFromSlot(1);
      this.phaseTime = 2.45;
      this.sipSoundCount = 1;
    }

    this.syncDrinkColors();
    this.audio.setAmbientMode(this.persisted.ambientMode);

    this.engine3d.setExternalRenderHook((dt) => this.stepFrame(dt));
    this.rig.wakeRendering?.();
    this.emitSnapshot(true);
  }

  public stop(): void {
    if (!this.active) return;
    this.active = false;
    this.interactiveLattePaused = false;

    this.engine3d.setExternalRenderHook(null);
    this.audio.stopAll();

    if (this.wasNaiwaBarista || this.rig.activeCustomAdapter?.updateCafePose) {
      this.cafeAdapterState.active = false;
      this.rig.activeCustomAdapter?.updateCafePose?.(this.cafeAdapterState);
      this.wasNaiwaBarista = false;
    }

    this.root.visible = false;
    this.beretGroup.visible = false;
    this.apronGroup.visible = false;
    this.beretGroup.removeFromParent();
    this.pourTube.mesh.visible = false;
    this.sipMugGroup.visible = false;

    this.rig.setSeatedCatVisible?.(true);
    this.rig.desk.deskGroup.visible = true;
    this.rig.desk.deskGroup.position.y = 0;
    this.rig.catRoot.position.copy(this.rig.homePos);
    this.rig.catRoot.rotation.set(0, 0, 0);
    this.rig.bend.x = 0;
    this.rig.bend.z = 0;
    this.rig.bend.squash = 0;
    this.rig.headRot.yaw = 0;
    this.rig.headRot.pitch = 0;
    this.rig.headRot.roll = 0;
    this.rig.blushMat.opacity = 0;
    for (const e of this.rig.eyes) {
      e.blush.visible = false;
      e.happyArc.visible = false;
      e.mesh.visible = true;
    }

    this.rig.camAnchor.copy(this.savedCamAnchor);
    this.rig.orbitAzimuthTarget = this.savedOrbitAz;
    this.rig.orbitElevTarget = this.savedOrbitEl;
    this.engine3d.setRenderScale(this.savedRenderScale);
    this.rig.lastCamKey = '';

    this.hudCtx.clearRect(0, 0, this.hudCanvas.width, this.hudCanvas.height);
    this.glyphs.length = 0;
    this.rig.wakeRendering?.();
    this.emitSnapshot(true);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.stop();
    this.disposed = true;
    this.clearActiveCustomArt();
    if (this.sipCustomArtTex) {
      this.sipCustomArtTex.dispose();
      this.sipCustomArtTex = null;
    }
    for (const s of this.servedSlots) {
      if (s.customArtTex) {
        s.customArtTex.dispose();
        s.customArtTex = null;
      }
    }
    this.root.removeFromParent();
    for (const res of this.disposables) {
      try {
        res.dispose();
      } catch {
        // ignore
      }
    }
    this.disposables.length = 0;
  }

  public isActive(): boolean {
    return this.active;
  }

  public canInterveneLatteArt(): boolean {
    return this.active && this.phase === 'frothing' && Boolean(this.currentDrink.latteArt);
  }

  public setInteractiveLattePaused(paused: boolean): void {
    this.interactiveLattePaused = paused;
  }

  /** Applies the user's hand-drawn (or template) latte art directly onto the real 3D mug and serves it! */
  public applyInteractiveLatteArt(customCanvas: HTMLCanvasElement, drewManually: boolean): void {
    this.interactiveLattePaused = false;
    if (!this.active) return;

    this.clearActiveCustomArt();
    this.activeCustomArtCanvas = customCanvas;
    const maxAniso = this.rig.renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
    const tex = new THREE.CanvasTexture(customCanvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.max(1, Math.min(16, maxAniso));
    tex.needsUpdate = true;
    this.activeCustomArtTex = tex;

    this.latteArtMat.map = tex;
    this.latteArtMat.opacity = 1.0;
    this.latteArtMat.needsUpdate = true;

    // Immediately celebrate and transition to proud serving showcase -> slides onto right tray!
    this.phase = 'serving';
    this.phaseTime = 0;
    this.servedBellRung = false;
    this.servingTargetSlot = this.findFirstEmptyTraySlot();
    this.audio.playPetPurr();
    this.spawnGlyph('🎨', new THREE.Vector3(BREW_MUG_POS.x, 1.05, BREW_MUG_POS.z), 22);
    this.spawnGlyph('✨', new THREE.Vector3(BREW_MUG_POS.x + 0.16, 1.15, BREW_MUG_POS.z), 18);
    if (drewManually) {
      this.servedBannerText = `🎨 联手拉花完成！${this.currentDrink.emoji} ${this.currentDrink.zhName}`;
      this.servedBannerTimer = 4.5;
    }
    this.emitSnapshot(true);
  }

  private clearActiveCustomArt(): void {
    if (this.activeCustomArtTex) {
      this.activeCustomArtTex.dispose();
      this.activeCustomArtTex = null;
    }
    this.activeCustomArtCanvas = null;
  }

  public setSelectedDrink(id: CafeDrinkId | 'auto'): void {
    this.persisted.selectedDrinkId = id;
    if (id !== 'auto') {
      this.currentDrink = getCafeDrinkSpec(id);
      this.clearActiveCustomArt();
      this.syncDrinkColors();
    }
    saveCafeState(this.persisted);
    this.emitSnapshot(true);
  }

  public cycleAmbientMode(): CafeAmbientMode {
    const order: CafeAmbientMode[] = ['off', 'rain', 'purr', 'fire'];
    const idx = order.indexOf(this.persisted.ambientMode);
    const next = order[(idx + 1) % order.length];
    this.persisted.ambientMode = next;
    this.audio.setAmbientMode(next);
    saveCafeState(this.persisted);
    this.emitSnapshot(true);
    return next;
  }

  public onTypingActivity(): void {
    if (!this.active || this.isPrivacyActive() || this.interactiveLattePaused) return;
    const today = todayCafeDateIso();
    if (this.persisted.todayDate !== today) {
      this.persisted.todayDate = today;
      this.persisted.todayCups = 0;
      this.persisted.typingBoostKeys = 0;
      this.persisted.todayLog = [];
    }
    this.persisted.typingBoostKeys += 1;
    this.boostGlow = Math.min(1, this.boostGlow + 0.35);

    if (this.phase === 'grinding' || this.phase === 'pouring' || this.phase === 'frothing') {
      this.phaseTime += 0.08;
      if (Math.random() < 0.22) {
        this.spawnGlyph(
          Math.random() < 0.5 ? '✨' : '🫘',
          new THREE.Vector3(BREW_MUG_POS.x + (Math.random() - 0.5) * 0.24, 0.85, BREW_MUG_POS.z),
          15,
        );
      }
    }
  }

  private hitTestRightTraySlot(normX: number, normY: number): number {
    const rect = this.hudCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return -1;
    const px = normX * rect.width;
    const py = normY * rect.height;
    const hitR = Math.max(24, Math.min(42, rect.width * 0.095));
    let bestIdx = -1;
    let bestDist = hitR;
    for (let i = 0; i < this.servedSlots.length; i++) {
      const slot = this.servedSlots[i];
      if (!slot.drink || !slot.group.visible) continue;
      this.tmpProj.set(slot.pos.x, slot.pos.y + 0.13, slot.pos.z).project(this.rig.camera);
      const sx = (this.tmpProj.x * 0.5 + 0.5) * rect.width;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(px - sx, py - sy);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  private hitTestLatteTarget(normX: number, normY: number): boolean {
    if (!this.canInterveneLatteArt()) return false;
    const rect = this.hudCanvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const px = normX * rect.width;
    const py = normY * rect.height;
    // 1) Check circular latte-art loupe badge AND its "🎨 点我放大拉花" caption pill if visible
    if (this.loupeHitRect) {
      const { cx, cy, r, pillX, pillY, pillW, pillH } = this.loupeHitRect;
      const dl = Math.hypot(px - cx, py - cy);
      if (dl <= r + 10) return true;
      if (
        pillW > 0 &&
        px >= pillX - 6 &&
        px <= pillX + pillW + 6 &&
        py >= pillY - 6 &&
        py <= pillY + pillH + 6
      ) {
        return true;
      }
    }
    // 2) Check center brewing mug itself
    this.tmpProj.set(BREW_MUG_POS.x, BREW_MUG_POS.y + 0.14, BREW_MUG_POS.z).project(this.rig.camera);
    const sx = (this.tmpProj.x * 0.5 + 0.5) * rect.width;
    const sy = (-this.tmpProj.y * 0.5 + 0.5) * rect.height;
    const hitR = Math.max(28, Math.min(48, rect.width * 0.11));
    return Math.hypot(px - sx, py - sy) <= hitR;
  }

  public onDesktopPointerMove(normX: number, normY: number): void {
    if (!this.active || this.isPrivacyActive() || this.interactiveLattePaused) {
      this.hoveredSlotIdx = -1;
      this.hoveredLatteTarget = false;
      return;
    }
    if (this.phase === 'sipping') {
      this.hoveredSlotIdx = -1;
      this.hoveredLatteTarget = false;
      return;
    }
    this.hoveredSlotIdx = this.hitTestRightTraySlot(normX, normY);
    this.hoveredLatteTarget = this.hoveredSlotIdx === -1 && this.hitTestLatteTarget(normX, normY);
  }

  public clearPointerHover(): void {
    this.hoveredSlotIdx = -1;
    this.hoveredLatteTarget = false;
  }

  public beginSippingFromSlot(slotIdx: number): boolean {
    const slot = this.servedSlots[slotIdx];
    if (!slot || !slot.drink) return false;

    // Save any mid-brew progress so after she finishes drinking, she resumes smoothly!
    if (this.phase === 'grinding' || this.phase === 'pouring' || this.phase === 'frothing') {
      this.pausedBrew = {
        phase: this.phase,
        phaseTime: this.phaseTime,
        drink: this.currentDrink,
        customArtCanvas: this.activeCustomArtCanvas,
      };
    }

    const chosenDrink = slot.drink;
    const chosenCustomCanvas = slot.customArtCanvas;

    // Configure dedicated sipping mug with this exact clicked cup's colors & latte art!
    (this.sipLiquidMat.uniforms.uColor.value as THREE.Color).set(chosenDrink.liquidHex);
    (this.sipFoamMat.uniforms.uColor.value as THREE.Color).set(chosenDrink.foamHex);
    if (this.sipCustomArtTex) {
      this.sipCustomArtTex.dispose();
      this.sipCustomArtTex = null;
    }
    if (chosenCustomCanvas) {
      const maxAniso = this.rig.renderer?.capabilities?.getMaxAnisotropy?.() ?? 8;
      const tex = new THREE.CanvasTexture(chosenCustomCanvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.max(1, Math.min(16, maxAniso));
      tex.needsUpdate = true;
      this.sipCustomArtTex = tex;
      this.sipArtMat.map = tex;
      this.sipArtMat.opacity = 1.0;
      this.sipArtMat.needsUpdate = true;
      this.sipArtMesh.visible = true;
    } else if (chosenDrink.latteArt) {
      const preset = this.presetArtTexMap.get(chosenDrink.id) ?? null;
      this.sipArtMat.map = preset;
      this.sipArtMat.opacity = preset ? 1.0 : 0;
      this.sipArtMat.needsUpdate = true;
      this.sipArtMesh.visible = Boolean(preset);
    } else {
      this.sipArtMat.map = null;
      this.sipArtMat.opacity = 0;
      this.sipArtMesh.visible = false;
    }

    // Hide mug on that right tray slot (leave its porcelain saucer sitting neatly on the tray!)
    slot.mugSub.visible = false;
    this.sippingSlotIdx = slotIdx;
    this.sippingDrink = chosenDrink;
    this.sippingOrigin.copy(slot.pos);
    this.sipMugGroup.position.copy(slot.pos);
    this.sipMugGroup.scale.setScalar(0.84);
    this.sipMugGroup.rotation.set(0, 0, 0);
    this.sipMugGroup.visible = true;

    this.hoveredSlotIdx = -1;
    this.phase = 'sipping';
    this.phaseTime = 0;
    this.sipSoundCount = 0;
    this.audio.playPetPurr();
    this.servedBannerText = `😋 咕嘟咕嘟~ 正在品尝 ${chosenDrink.emoji} ${chosenDrink.zhName}`;
    this.servedBannerTimer = 4.6;
    this.spawnGlyph('😋', new THREE.Vector3(slot.pos.x, slot.pos.y + 0.34, slot.pos.z), 20);
    this.emitSnapshot(true);
    return true;
  }

  public onDesktopClick(normX: number, normY: number): void {
    if (!this.active || this.isPrivacyActive() || this.interactiveLattePaused) return;

    // 1) Highest priority: clicking ANY of the 1..3 finished cups on the right tray makes the cat drink THAT cup!
    if (this.phase !== 'sipping' && this.phase !== 'serving') {
      const hitSlot = this.hitTestRightTraySlot(normX, normY);
      if (hitSlot >= 0) {
        this.beginSippingFromSlot(hitSlot);
        return;
      }
    }

    // 2) Second priority: clicking the center mug or latte-art loupe during frothing on a 5-latte-art drink opens Zoomed Latte Studio!
    if (this.hitTestLatteTarget(normX, normY) && this.onOpenLatteStudio) {
      this.interactiveLattePaused = true;
      this.onOpenLatteStudio(this.currentDrink);
      return;
    }

    // 3) Otherwise: pet the cat / Naiwa frog or gently nudge the brew! (Never trigger Naiwa's loud laugh in Café!)
    const baristaLabel = this.getBaristaDisplayName();
    if (normY < 0.55) {
      this.petHappyTimer = 1.6;
      if (!this.isNaiwaBarista()) {
        this.audio.playPetPurr();
      }
      this.spawnGlyph('💗', new THREE.Vector3(0.0, 1.55, 0.35), 22);
      this.spawnGlyph('✨', new THREE.Vector3(-0.20, 1.48, 0.38), 16);
      if (this.phase === 'grinding' || this.phase === 'pouring' || this.phase === 'frothing') {
        this.phaseTime += 0.8;
      }
    } else if (this.phase === 'sipping') {
      this.petHappyTimer = 1.8;
      this.audio.playSipSound();
      this.spawnGlyph('💗', new THREE.Vector3(0.02, 1.52, 0.42), 22);
      this.spawnGlyph('😋', new THREE.Vector3(-0.18, 1.42, 0.44), 18);
    } else if (this.phase === 'waiting') {
      this.audio.playPetPurr();
      this.servedBannerText = `☕ 吧台已摆满 3 杯啦~ 点击右边任意一杯请${baristaLabel}喝！`;
      this.servedBannerTimer = 3.5;
    } else {
      this.audio.playPourDrop();
      this.boostGlow = 1;
      const gx = (normX - 0.5) * 1.4;
      this.spawnGlyph('☕', new THREE.Vector3(clamp(gx, -0.5, 0.5), 0.88, 0.76), 18);
      if (this.phase === 'grinding' || this.phase === 'pouring' || this.phase === 'frothing') {
        this.phaseTime += 1.0;
      }
    }
    this.emitSnapshot(true);
  }

  private syncDrinkColors(): void {
    (this.mugLiquidMat.uniforms.uColor.value as THREE.Color).set(this.currentDrink.liquidHex);
    (this.mugFoamMat.uniforms.uColor.value as THREE.Color).set(this.currentDrink.foamHex);
    if (this.activeCustomArtTex) {
      this.latteArtMat.map = this.activeCustomArtTex;
      this.latteArtMat.needsUpdate = true;
    } else if (this.currentDrink.latteArt) {
      this.latteArtMat.map = this.presetArtTexMap.get(this.currentDrink.id) ?? null;
      this.latteArtMat.needsUpdate = true;
    } else {
      this.latteArtMat.map = null;
      this.latteArtMat.opacity = 0;
      this.latteArtMat.needsUpdate = true;
    }
  }

  private spawnGlyph(text: string, worldPos: THREE.Vector3, size = 18): void {
    if (this.glyphs.length >= 16) this.glyphs.shift();
    this.glyphs.push({
      text,
      worldPos: worldPos.clone(),
      vy: 0.42 + Math.random() * 0.18,
      vx: (Math.random() - 0.5) * 0.14,
      age: 0,
      maxAge: 1.05 + Math.random() * 0.3,
      size,
    });
  }

  private recordServedCup(): void {
    const today = todayCafeDateIso();
    if (this.persisted.todayDate !== today) {
      this.persisted.todayDate = today;
      this.persisted.todayCups = 0;
      this.persisted.typingBoostKeys = 0;
      this.persisted.todayLog = [];
    }
    const id = this.currentDrink.id;
    this.persisted.todayCups += 1;
    this.persisted.totalCups += 1;
    this.persisted.drinkCounts[id] = (this.persisted.drinkCounts[id] || 0) + 1;
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    this.persisted.todayLog.unshift({ drinkId: id, time: hhmm });
    if (this.persisted.todayLog.length > 24) this.persisted.todayLog.length = 24;
    saveCafeState(this.persisted);
  }

  private computeBrewProgress(): number {
    if (this.phase === 'serving' || this.phase === 'sipping' || this.phase === 'waiting') return 1;
    if (this.phase === 'grinding') {
      return clamp(this.phaseTime / TOTAL_BREW_DURATION, 0, 1);
    }
    if (this.phase === 'pouring') {
      return clamp((PHASE_DURATIONS.grinding + this.phaseTime) / TOTAL_BREW_DURATION, 0, 1);
    }
    return clamp(
      (PHASE_DURATIONS.grinding + PHASE_DURATIONS.pouring + this.phaseTime) / TOTAL_BREW_DURATION,
      0,
      1,
    );
  }

  public getSnapshot(): CafeRuntimeSnapshot {
    return {
      active: this.active,
      phase: this.phase,
      progress: this.computeBrewProgress(),
      currentDrink: this.currentDrink,
      sippingDrink: this.sippingDrink,
      trayCount: this.getTrayCount(),
      todayCups: this.persisted.todayCups,
      totalCups: this.persisted.totalCups,
      unlockedCount: Object.keys(this.persisted.drinkCounts).length,
      selectedDrinkId: this.persisted.selectedDrinkId,
      ambientMode: this.persisted.ambientMode,
    };
  }

  private emitSnapshot(force = false): void {
    if (!this.onSnapshot) return;
    const now = performance.now();
    if (!force && now - this.lastEmitMs < 180) return;
    this.lastEmitMs = now;
    this.onSnapshot(this.getSnapshot());
  }

  private isNaiwaBarista(): boolean {
    return this.rig.currentSkin?.id === 'naiwa';
  }

  private getBaristaDisplayName(): string {
    return this.isNaiwaBarista() ? '奶蛙' : '小猫';
  }

  /**
   * Reparents the plush 3D coffee beret cleanly between KuroCat's `headMount` and Naiwa's
   * calibrated `headTopMount` (hiding the beret only during privacy mode or if a custom Wardrobe hat is worn).
   */
  private syncBaristaBeretMount(isNaiwa: boolean, privacy: boolean): void {
    if (isNaiwa) {
      const adapter = this.rig.activeCustomAdapter;
      const fit = adapter && adapter.isReady?.() !== false ? adapter.getAccessoryFit?.() ?? null : null;
      if (!fit) {
        this.beretGroup.visible = false;
        return;
      }
      if (this.beretGroup.parent !== fit.headTopMount) {
        fit.headTopMount.add(this.beretGroup);
      }
      // Check if user manually equipped a Plaza hat inside AccessoryStage3D's headGroup
      let hasCustomHat = false;
      for (const ch of fit.headTopMount.children) {
        if (ch !== this.beretGroup && ch.visible && ch.children.length > 0) {
          hasCustomHat = true;
          break;
        }
      }
      this.beretGroup.position.set(0.012, 0.418, 0.018);
      this.beretGroup.rotation.set(-0.04, 0.03, -0.10);
      this.beretGroup.scale.setScalar(1.06);
      this.beretGroup.visible = !privacy && !hasCustomHat;
    } else {
      if (this.beretGroup.parent !== this.rig.headMount) {
        this.rig.headMount.add(this.beretGroup);
      }
      this.beretGroup.position.set(0.015, 0.422, 0.012);
      this.beretGroup.rotation.set(-0.06, 0.03, -0.11);
      this.beretGroup.scale.setScalar(1.0);
      this.beretGroup.visible = !privacy;
    }
  }

  // ---- Main Per-Frame 3D Render Hook ----
  private stepFrame(dt: number): void {
    if (!this.active || this.disposed) return;
    const safeDt = clamp(dt, 0.001, 0.05);
    const privacy = this.isPrivacyActive();
    const isNaiwa = this.isNaiwaBarista();

    // Handle live mid-Café character switching (e.g. Black Cat <-> Naiwa Frog)
    if (!isNaiwa && this.wasNaiwaBarista) {
      this.cafeAdapterState.active = false;
      this.rig.activeCustomAdapter?.updateCafePose?.(this.cafeAdapterState);
      this.wasNaiwaBarista = false;
      this.rig.setSeatedCatVisible?.(true);
    }

    this.rig.lastInput = this.rig.elapsed;
    this.rig.desk.deskGroup.visible = false;
    this.rig.desk.deskGroup.position.y = -2.0;
    this.root.visible = true;
    this.syncBaristaBeretMount(isNaiwa, privacy);
    this.apronGroup.visible = !isNaiwa;

    this.rig.orbitAzimuthTarget = this.cafeOrbitAz;
    this.rig.orbitElevTarget = this.cafeOrbitEl;
    this.engine3d.setRenderScale(this.savedRenderScale * this.cafeRenderScaleMul);
    this.rig.camAnchor.lerp(
      isNaiwa ? this.cafeNaiwaCamAnchor : this.cafeCamAnchor,
      1 - Math.exp(-10 * safeDt),
    );
    this.rig.lastCamKey = '';

    // Strictly incremental phase accumulators
    this.idlePhase = (this.idlePhase + safeDt * 1.6) % (Math.PI * 200);
    this.grindPhase = (this.grindPhase + safeDt * (this.phase === 'grinding' ? 7.8 : 1.5)) % (Math.PI * 200);
    this.swirlPhase = (this.swirlPhase + safeDt * 2.0) % (Math.PI * 200);
    this.tailPhase =
      (this.tailPhase + safeDt * (this.phase === 'serving' || this.phase === 'sipping' ? 3.8 : 1.9)) % (Math.PI * 200);
    this.hopPhase = (this.hopPhase + safeDt * 4.6) % (Math.PI * 200);
    this.boostGlow = Math.max(0, this.boostGlow - safeDt * 1.4);
    this.petHappyTimer = Math.max(0, this.petHappyTimer - safeDt);
    this.servedBannerTimer = Math.max(0, this.servedBannerTimer - safeDt);
    this.bellPress *= Math.exp(-10 * safeDt);

    if (privacy) {
      this.pourTube.mesh.visible = false;
      if (isNaiwa) {
        this.rig.setSeatedCatVisible?.(false);
        if (this.rig.catShadow) this.rig.catShadow.visible = false;
      }
      if (isNaiwa && this.rig.activeCustomAdapter?.updateCafePose) {
        this.rig.setSeatedCatVisible?.(false);
        this.wasNaiwaBarista = true;
        const cs = this.cafeAdapterState;
        cs.active = true;
        cs.dt = safeDt;
        cs.elapsed = this.rig.elapsed;
        cs.phase = this.phase;
        cs.phaseTime = this.phaseTime;
        cs.rootPos.set(0.0, this.rig.homePos.y, 0.08);
        cs.rootRot.set(0, 0, 0);
        cs.rootScale = this.rig.catRoot.scale.x;
        cs.privacyAmt = 1;
        cs.petTriggered = false;
        cs.apronMaterial = this.apronMat;
        cs.strapMaterial = this.strapMat;
        this.rig.activeCustomAdapter.updateCafePose(cs);
      }
      this.renderHudOverlay(safeDt);
      return;
    }

    // Advance autonomous idle coffee-making cycle (paused only while user is drawing in Zoomed Latte Studio!)
    if (!this.interactiveLattePaused) {
      this.phaseTime += safeDt;
    }

    if (this.phase === 'grinding' && this.phaseTime >= PHASE_DURATIONS.grinding) {
      this.phase = 'pouring';
      this.phaseTime = 0;
      this.audio.playPourDrop();
      this.emitSnapshot(true);
    } else if (this.phase === 'pouring' && this.phaseTime >= PHASE_DURATIONS.pouring) {
      this.phase = 'frothing';
      this.phaseTime = 0;
      this.emitSnapshot(true);
    } else if (this.phase === 'frothing') {
      // Non-latte-art drinks finish creamy topping slightly faster (14s) while 5 latte-art drinks take full 24s!
      const frothLimit = this.currentDrink.latteArt ? PHASE_DURATIONS.frothing : 14;
      if (this.phaseTime >= frothLimit) {
        this.phase = 'serving';
        this.phaseTime = 0;
        this.servedBellRung = false;
        this.servingTargetSlot = this.findFirstEmptyTraySlot();
        this.emitSnapshot(true);
      }
    } else if (this.phase === 'serving') {
      if (!this.servedBellRung && this.phaseTime >= 0.35) {
        this.servedBellRung = true;
        this.bellPress = 1;
        this.audio.playServeBell();
        this.recordServedCup();
        const artSuffix = this.currentDrink.latteArtZh ? ` · ${this.currentDrink.latteArtZh}拉花` : '';
        if (this.servedBannerTimer <= 0.1) {
          this.servedBannerText = `叮咚~ ${this.currentDrink.emoji} ${this.currentDrink.zhName}${artSuffix}（已放右边）`;
          this.servedBannerTimer = 4.6;
        }
        this.spawnGlyph('🔔', new THREE.Vector3(0.21, 0.72, 0.84), 20);
        this.spawnGlyph('💗', new THREE.Vector3(-0.08, 1.56, 0.36), 22);
        this.spawnGlyph('✨', new THREE.Vector3(0.14, 1.48, 0.42), 18);
        this.spawnGlyph(this.currentDrink.emoji, new THREE.Vector3(BREW_MUG_POS.x, 0.96, BREW_MUG_POS.z), 24);
        this.emitSnapshot(true);
      }
      if (this.phaseTime >= PHASE_DURATIONS.serving) {
        // Place finished mug into the first available slot on the right 3-cup tray!
        const slotIdx = this.servingTargetSlot >= 0 ? this.servingTargetSlot : this.findFirstEmptyTraySlot();
        if (slotIdx >= 0 && slotIdx < this.servedSlots.length) {
          this.applyDrinkToServedSlot(this.servedSlots[slotIdx], this.currentDrink, this.activeCustomArtCanvas);
          this.activeCustomArtCanvas = null; // ownership transferred to served slot
          this.clearActiveCustomArt();
          this.persistTraySlots();
          this.spawnGlyph('✨', new THREE.Vector3(SERVED_SLOT_POS[slotIdx].x, 0.82, SERVED_SLOT_POS[slotIdx].z), 18);
        }

        // If all 3 slots on the right are now full, wait happily for user to click a cup!
        if (this.findFirstEmptyTraySlot() === -1) {
          this.phase = 'waiting';
          this.phaseTime = 0;
          this.servedBannerText = `☕ 右边已摆满 3 杯啦~ 点击任意一杯请${this.getBaristaDisplayName()}喝！`;
          this.servedBannerTimer = 4.8;
        } else {
          this.currentDrink = this.pickNextDrink();
          this.clearActiveCustomArt();
          this.syncDrinkColors();
          this.phase = 'grinding';
          this.phaseTime = 0;
        }
        this.servedBellRung = false;
        this.emitSnapshot(true);
      }
    } else if (this.phase === 'sipping') {
      const sipCueTimes = [1.75, 3.80, 5.85];
      if (this.sipSoundCount < sipCueTimes.length && this.phaseTime >= sipCueTimes[this.sipSoundCount]) {
        this.sipSoundCount += 1;
        this.audio.playSipSound();
        this.spawnGlyph(
          this.sipSoundCount === 2 ? '💗' : '😋',
          new THREE.Vector3(this.sipSoundCount % 2 === 0 ? -0.18 : 0.22, 1.54, 0.42),
          20,
        );
        this.spawnGlyph('✨', new THREE.Vector3(0.02, 1.62, 0.40), 15);
      }
      if (this.phaseTime >= PHASE_DURATIONS.sipping) {
        // Finished drinking! Clear that right-side slot and resume/continue making the next coffee!
        this.audio.playPetPurr();
        if (this.sippingSlotIdx >= 0 && this.sippingSlotIdx < this.servedSlots.length) {
          this.applyDrinkToServedSlot(this.servedSlots[this.sippingSlotIdx], null, null);
          this.persistTraySlots();
        }
        this.sippingSlotIdx = -1;
        this.sippingDrink = null;
        this.sipMugGroup.visible = false;

        if (this.pausedBrew) {
          const pb = this.pausedBrew;
          this.pausedBrew = null;
          this.currentDrink = pb.drink;
          this.activeCustomArtCanvas = pb.customArtCanvas;
          this.syncDrinkColors();
          this.phase = pb.phase;
          this.phaseTime = pb.phaseTime;
        } else {
          this.currentDrink = this.pickNextDrink();
          this.clearActiveCustomArt();
          this.syncDrinkColors();
          this.phase = 'grinding';
          this.phaseTime = 0;
        }
        this.servedBellRung = false;
        this.sipSoundCount = 0;
        this.emitSnapshot(true);
      }
    }

    this.animatePropsAndRig(safeDt);
    this.stepServedSlots(safeDt);
    this.stepSteamPuffs(safeDt);
    this.renderHudOverlay(safeDt);
    this.emitSnapshot(false);
  }

  private stepServedSlots(dt: number): void {
    for (let i = 0; i < this.servedSlots.length; i++) {
      const slot = this.servedSlots[i];
      if (!slot.drink || !slot.group.visible) continue;
      slot.popAge = Math.min(1, slot.popAge + dt * 3.2);
      const popBump = slot.popAge < 1 ? Math.sin(slot.popAge * Math.PI) * 0.05 : 0;
      const isHovered = this.hoveredSlotIdx === i && this.phase !== 'sipping' && this.phase !== 'serving';
      const targetScale = isHovered ? 1.10 : 1.0;
      slot.hoverScale += (targetScale - slot.hoverScale) * approach(14, dt);
      slot.group.position.set(slot.pos.x, slot.pos.y + popBump + (slot.hoverScale - 1) * 0.28, slot.pos.z);
      slot.group.scale.setScalar(slot.hoverScale);
      slot.hoverRingMat.opacity = isHovered ? 0.65 + Math.sin(this.idlePhase * 3.5) * 0.2 : 0;
      // Gently tilt cup slightly extra on hover so the latte art gleams!
      slot.mugSub.rotation.x = mix(0.14, 0.34, clamp((slot.hoverScale - 1) / 0.10, 0, 1));
    }
  }

  private animatePropsAndRig(dt: number): void {
    const isHappy = this.phase === 'serving' || this.phase === 'sipping' || this.petHappyTimer > 0;

    // 1) Espresso Machine Vibe & Status LED
    const isGrinding = this.phase === 'grinding';
    this.espressoGroup.position.x = -0.74 + (isGrinding ? Math.sin(this.grindPhase * 2.6) * 0.008 : 0);
    const ledColor = isGrinding
      ? '#f59e0b'
      : this.phase === 'serving' || this.phase === 'sipping'
        ? '#c6f432'
        : this.phase === 'waiting'
          ? '#fbbf24'
          : '#34d399';
    (this.espressoLedMat.uniforms.uColor.value as THREE.Color).set(ledColor);
    (this.espressoLedMat.uniforms.uEmissive.value as THREE.Color).set(ledColor);

    // 2) Active Brewing Mug Liquid, Plush Domed Foam & Bold Latte Art!
    const showBrewMug = this.phase !== 'waiting' && this.phase !== 'sipping';
    this.mugGroup.visible = showBrewMug;
    this.saucerMesh.visible = showBrewMug;

    const frothLimit = this.currentDrink.latteArt ? PHASE_DURATIONS.frothing : 14;
    const fillRatio =
      this.phase === 'grinding'
        ? 0.06
        : this.phase === 'pouring'
          ? mix(0.08, 0.84, clamp(this.phaseTime / PHASE_DURATIONS.pouring, 0, 1))
          : this.phase === 'frothing'
            ? mix(0.84, 0.96, clamp(this.phaseTime / frothLimit, 0, 1))
            : this.phase === 'serving'
              ? 0.96
              : this.pausedBrew
                ? this.pausedBrew.phase === 'grinding'
                  ? 0.06
                  : this.pausedBrew.phase === 'pouring'
                    ? mix(0.08, 0.84, clamp(this.pausedBrew.phaseTime / PHASE_DURATIONS.pouring, 0, 1))
                    : 0.92
                : 0.06;

    const liqScaleY = Math.max(0.08, fillRatio);
    this.mugLiquidMesh.scale.set(1, liqScaleY, 1);
    const topY = 0.036 + 0.175 * liqScaleY;
    this.mugLiquidMesh.position.y = 0.036 + 0.175 * liqScaleY * 0.5;
    this.mugFoamMesh.position.y = topY - 0.002;
    this.mugFoamMesh.visible = fillRatio > 0.16;

    const hasLatteArt = Boolean(this.currentDrink.latteArt || this.activeCustomArtTex);
    const artAlpha = !hasLatteArt
      ? 0
      : this.activeCustomArtTex
        ? 1.0
        : this.phase === 'frothing'
          ? smoothstep(0.18, 0.92, this.phaseTime / frothLimit)
          : this.phase === 'serving'
            ? 1.0
            : 0;
    this.latteArtMat.opacity = artAlpha;
    this.latteArtMesh.visible = artAlpha > 0.02;
    this.latteArtMesh.position.y = topY + 0.026;

    // Position & Proud Latte-Art Tilt / Slide-to-Right-Tray during Serving!
    if (this.phase === 'serving') {
      const targetIdx = this.servingTargetSlot >= 0 ? this.servingTargetSlot : 0;
      const destPos = SERVED_SLOT_POS[targetIdx] ?? SERVED_SLOT_POS[0];
      const slideU = smoothstep(3.0, 4.65, this.phaseTime);
      const arcY = Math.sin(slideU * Math.PI) * 0.18;
      // Proud barista showcase tilt (tilts mug 25° toward viewer so 3D latte art shines clearly!)
      const showcaseTilt = hasLatteArt
        ? smoothstep(0.35, 0.95, this.phaseTime) * (1 - smoothstep(2.6, 3.2, this.phaseTime)) * 0.44
        : 0;
      const liftShow = hasLatteArt
        ? smoothstep(0.35, 0.95, this.phaseTime) * (1 - smoothstep(2.6, 3.2, this.phaseTime)) * 0.10
        : 0;

      this.mugGroup.position.set(
        mix(BREW_MUG_POS.x, destPos.x, slideU),
        mix(BREW_MUG_POS.y + liftShow, destPos.y, slideU) + arcY,
        mix(BREW_MUG_POS.z + liftShow * 0.4, destPos.z, slideU),
      );
      this.mugGroup.rotation.set(mix(showcaseTilt, 0.14, slideU), 0, 0);
      this.mugGroup.scale.setScalar(mix(1.0 + liftShow * 0.4, 0.84, slideU));
      this.saucerMesh.position.set(BREW_MUG_POS.x, BREW_MUG_POS.y + 0.012, BREW_MUG_POS.z);
    } else {
      // Gently tilt brewing mug 10° toward camera during frothing on latte-art drinks so user watches art bloom!
      const frothTilt =
        this.phase === 'frothing' && hasLatteArt
          ? smoothstep(0.15, 0.85, this.phaseTime / frothLimit) * 0.18
          : 0;
      this.mugGroup.position.copy(BREW_MUG_POS);
      this.mugGroup.rotation.set(frothTilt, 0, 0);
      this.mugGroup.scale.setScalar(1.0);
      this.saucerMesh.position.set(BREW_MUG_POS.x, BREW_MUG_POS.y + 0.012, BREW_MUG_POS.z);
    }

    // Service bell plunger bounce
    this.bellPlunger.position.y = 0.098 - this.bellPress * 0.015;

    // 3) Cat Body Lean, Head Gaze & Expressive Paws per Phase!
    let targetLeanX = 0;
    let targetLeanZ = 0.05;
    let targetSquash = Math.sin(this.idlePhase) * 0.018;
    let targetYaw = 0;
    let targetPitch = 0.20;
    let targetRoll = Math.sin(this.idlePhase * 0.7) * 0.04;
    let rootHopY = 0;

    const isNaiwa = this.isNaiwaBarista();
    const lookTarget = this.tmpV1.set(BREW_MUG_POS.x, 0.65, BREW_MUG_POS.z);
    const targetPawL = this.tmpV2.set(-0.30, 0.54, 0.50);
    const targetPawR = this.tmpV3.set(0.24, 0.54, 0.50);
    let activeSipPulse = 0;
    let activeBellTap = 0;

    const kettleRest = { x: 0.20, y: 0.47, z: 0.56, rz: 0, ry: 0.25 };
    const pitcherRest = { x: -0.39, y: 0.47, z: 0.74, rz: 0, ry: -0.2 };
    let showPour = false;
    const pourStart = new THREE.Vector3();
    let pourColor = '#d98a3c';

    if (this.phase === 'grinding') {
      targetLeanX = -0.15;
      targetLeanZ = 0.09;
      targetYaw = -0.28;
      targetPitch = 0.24;
      targetRoll = -0.06 + Math.sin(this.grindPhase * 0.5) * 0.04;
      lookTarget.set(-0.72, 0.76, 0.65);

      const tampBob = Math.sin(this.grindPhase) * 0.042;
      targetPawL.set(-0.52, 0.76 + tampBob, isNaiwa ? 0.63 : 0.68);
      targetPawR.set(isNaiwa ? 0.28 : 0.18, 0.53, 0.54);
    } else if (this.phase === 'pouring') {
      const easeIn = smoothstep(0, 1.6, this.phaseTime);
      const easeOut = 1 - smoothstep(PHASE_DURATIONS.pouring - 1.6, PHASE_DURATIONS.pouring, this.phaseTime);
      const lift = easeIn * easeOut;
      const sway = Math.sin(this.swirlPhase * 0.75) * 0.030;

      targetLeanX = 0.04 * lift;
      targetLeanZ = 0.09;
      targetYaw = 0.05 * lift;
      targetPitch = 0.25;
      targetRoll = 0.07 * lift + sway * 0.8;
      lookTarget.set(BREW_MUG_POS.x, 0.66, BREW_MUG_POS.z);

      const kx = mix(kettleRest.x, BREW_MUG_POS.x + 0.27 + sway, lift);
      const ky = mix(kettleRest.y, 0.87 + Math.cos(this.swirlPhase) * 0.015, lift);
      const kz = mix(kettleRest.z, BREW_MUG_POS.z, lift);
      const krz = mix(0, 0.56, lift);
      this.kettleGroup.position.set(kx, ky, kz);
      this.kettleGroup.rotation.set(0, mix(kettleRest.ry, 0.0, lift), krz);

      targetPawL.set(isNaiwa ? -0.30 : -0.26, 0.53, isNaiwa ? 0.56 : 0.62);
      const handleWorld = new THREE.Vector3(0.125, 0.105, 0.015)
        .applyEuler(this.kettleGroup.rotation)
        .add(this.kettleGroup.position);
      targetPawR.copy(handleWorld);

      if (lift > 0.72) {
        showPour = true;
        const tipLocal = new THREE.Vector3(-0.245, 0.185, 0).applyEuler(this.kettleGroup.rotation);
        pourStart.copy(this.kettleGroup.position).add(tipLocal);
        pourColor = '#e6a24a';
      }
    } else if (this.phase === 'frothing') {
      const easeIn = smoothstep(0, 1.5, this.phaseTime);
      const easeOut = 1 - smoothstep(frothLimit - 1.5, frothLimit, this.phaseTime);
      const lift = easeIn * easeOut;
      const figX = Math.sin(this.swirlPhase) * 0.052;
      const figZ = Math.sin(this.swirlPhase * 2.0) * 0.028;

      targetLeanX = -0.06 * lift + figX * 0.6;
      targetLeanZ = 0.10;
      targetYaw = -0.06 * lift;
      targetPitch = 0.27;
      targetRoll = -0.09 * lift + figX * 0.9;
      lookTarget.set(BREW_MUG_POS.x, 0.68, BREW_MUG_POS.z);

      const px = mix(pitcherRest.x, BREW_MUG_POS.x - 0.18 + figX, lift);
      const py = mix(pitcherRest.y, 0.84, lift);
      const pz = mix(pitcherRest.z, BREW_MUG_POS.z + figZ, lift);
      this.pitcherGroup.position.set(px, py, pz);
      this.pitcherGroup.rotation.set(0, mix(pitcherRest.ry, 0, lift), mix(0, -0.58, lift));

      const pHandleWorld = new THREE.Vector3(-0.09, 0.085, 0.015)
        .applyEuler(this.pitcherGroup.rotation)
        .add(this.pitcherGroup.position);
      targetPawL.copy(pHandleWorld);
      targetPawR.set(isNaiwa ? 0.28 : 0.18, 0.53, isNaiwa ? 0.56 : 0.60);

      if (lift > 0.72) {
        showPour = true;
        const pSpoutTip = new THREE.Vector3(0.095, 0.135, 0)
          .applyEuler(this.pitcherGroup.rotation)
          .add(this.pitcherGroup.position);
        pourStart.copy(pSpoutTip);
        pourColor = this.currentDrink.foamHex;
      }
    } else if (this.phase === 'serving') {
      const tapU = smoothstep(0.0, 0.35, this.phaseTime) * (1 - smoothstep(0.45, 0.9, this.phaseTime));
      const slideU = smoothstep(3.0, 4.6, this.phaseTime);
      activeBellTap = tapU;
      rootHopY = Math.abs(Math.sin(this.hopPhase)) * 0.036 * (1 - slideU);
      targetSquash = Math.sin(this.hopPhase * 2) * 0.025;
      targetLeanX = 0.08 * tapU + 0.14 * slideU;
      targetLeanZ = isNaiwa ? 0.05 + 0.06 * tapU : 0.05;
      targetYaw = mix(Math.sin(this.idlePhase) * 0.08, 0.26, slideU);
      targetPitch = mix(0.05, 0.18, slideU);
      targetRoll = Math.sin(this.hopPhase) * 0.07 * (1 - slideU);
      lookTarget.set(mix(BREW_MUG_POS.x, 0.76, slideU), mix(1.05, 0.72, slideU), mix(1.6, 0.76, slideU));

      targetPawL.set(isNaiwa ? -0.32 : -0.28, (isNaiwa ? 0.53 : 0.58) + rootHopY * 0.7, 0.56);
      targetPawR.set(
        mix(isNaiwa ? 0.28 : 0.21, mix(0.21, 0.52, slideU), Math.max(tapU, slideU)),
        mix((isNaiwa ? 0.54 : 0.58) + rootHopY, 0.59, tapU),
        mix(0.56, 0.80, tapU),
      );
    } else if (this.phase === 'waiting') {
      // Cozy resting behind the full 3-cup tray, happily glancing at the 3 steaming drinks on the right!
      const glance = 0.5 + 0.5 * Math.sin(this.idlePhase * 0.45);
      targetLeanX = 0.06 * glance;
      targetLeanZ = 0.03;
      targetYaw = mix(-0.04, 0.28, glance);
      targetPitch = mix(0.08, 0.18, glance);
      targetRoll = Math.sin(this.idlePhase * 0.8) * 0.05;
      lookTarget.set(mix(0.05, 0.82, glance), mix(1.05, 0.68, glance), mix(1.7, 0.76, glance));
      targetPawL.set(isNaiwa ? -0.32 : -0.28, 0.53, 0.54);
      targetPawR.set(isNaiwa ? 0.30 : 0.24, 0.53, 0.54);
    } else {
      // Sipping! Pick up the EXACT clicked cup from the right-side tray and cradle it with both paws!
      const t = this.phaseTime;
      const lift = smoothstep(0.0, 1.3, t) * (1 - smoothstep(PHASE_DURATIONS.sipping - 1.3, PHASE_DURATIONS.sipping, t));
      const sipBell = (center: number, halfW: number) => {
        const d = Math.abs(t - center) / halfW;
        return d < 1 ? Math.cos(d * Math.PI * 0.5) ** 2 : 0;
      };
      const sipPulse = Math.max(sipBell(2.25, 0.72), sipBell(4.30, 0.72), sipBell(6.35, 0.72));
      activeSipPulse = sipPulse;
      const sway = Math.sin(this.idlePhase * 1.25) * 0.018 * lift;

      // Drain liquid down inside the sipping mug across the 3 sips!
      const sipU = clamp(t / PHASE_DURATIONS.sipping, 0, 1);
      const sipFill = mix(0.96, 0.18, smoothstep(0.16, 0.84, sipU));
      this.sipLiquidMesh.scale.set(1, Math.max(0.08, sipFill), 1);
      const sipTopY = 0.036 + 0.175 * Math.max(0.08, sipFill);
      this.sipLiquidMesh.position.y = 0.036 + 0.175 * Math.max(0.08, sipFill) * 0.5;
      this.sipFoamMesh.position.y = sipTopY - 0.002;
      this.sipFoamMesh.visible = sipFill > 0.15;
      this.sipArtMesh.position.y = sipTopY + 0.026;
      if (this.sipArtMesh.visible) {
        this.sipArtMat.opacity = mix(1.0, 0.18, smoothstep(0.22, 0.80, sipU));
      }

      // Calibrated within Naiwa's exact 2-bone arm envelope so both 3-toe hands wrap flush around the mug while bowing to sip!
      const sipGoalX = (isNaiwa ? 0.0 : 0.02) + sway;
      const sipGoalY = (isNaiwa ? 1.11 : 1.07) + sipPulse * (isNaiwa ? 0.065 : 0.055);
      const sipGoalZ = (isNaiwa ? 0.47 : 0.51) - sipPulse * 0.04;
      const mx = mix(this.sippingOrigin.x, sipGoalX, lift);
      const my = mix(this.sippingOrigin.y, sipGoalY, lift);
      const mz = mix(this.sippingOrigin.z, sipGoalZ, lift);
      const mrx = -(0.10 * lift + 0.36 * sipPulse);

      this.sipMugGroup.position.set(mx, my, mz);
      this.sipMugGroup.rotation.set(mrx, 0, sway * 1.4);
      this.sipMugGroup.scale.setScalar(mix(0.84, 1.0, lift));

      const holdSpanX = isNaiwa ? 0.136 : 0.155;
      const holdY = isNaiwa ? 0.105 : 0.11;
      const pawLHold = new THREE.Vector3(-holdSpanX, holdY, 0.015)
        .applyEuler(this.sipMugGroup.rotation)
        .add(this.sipMugGroup.position);
      const pawRHold = new THREE.Vector3(holdSpanX, holdY, 0.015)
        .applyEuler(this.sipMugGroup.rotation)
        .add(this.sipMugGroup.position);
      targetPawL.copy(pawLHold);
      targetPawR.copy(pawRHold);

      targetLeanX = sway * 1.4;
      targetLeanZ = isNaiwa ? mix(0.06, 0.13 + sipPulse * 0.05, lift) : mix(0.04, 0.08 - sipPulse * 0.04, lift);
      targetSquash = 0.022 * sipPulse + Math.sin(this.idlePhase) * 0.012;
      targetYaw = sway * 2.2;
      targetPitch = isNaiwa ? mix(0.18, 0.32, sipPulse) : mix(0.12, -0.15, sipPulse);
      targetRoll = Math.sin(this.idlePhase * 1.35) * 0.075 * lift;
      rootHopY = sipPulse * 0.014;
      lookTarget.set(0.02, isNaiwa ? 1.18 : 1.15, 0.72);
    }

    // Keep resting tools snapped cleanly when not held
    if (this.phase !== 'pouring') {
      this.kettleGroup.position.lerp(new THREE.Vector3(kettleRest.x, kettleRest.y, kettleRest.z), approach(10, dt));
      this.kettleGroup.rotation.set(0, kettleRest.ry, 0);
    }
    if (this.phase !== 'frothing') {
      this.pitcherGroup.position.lerp(new THREE.Vector3(pitcherRest.x, pitcherRest.y, pitcherRest.z), approach(10, dt));
      this.pitcherGroup.rotation.set(0, pitcherRest.ry, 0);
    }

    // Update shimmering 3D pour stream curve
    this.pourTube.mesh.visible = showPour;
    if (showPour) {
      (this.pourMat.uniforms.uColor.value as THREE.Color).set(pourColor);
      const endX = this.mugGroup.position.x + Math.sin(this.swirlPhase * 1.4) * 0.014;
      const endY = this.mugGroup.position.y + topY;
      const endZ = this.mugGroup.position.z;
      const midX = mix(pourStart.x, endX, 0.35);
      const midY = mix(pourStart.y, endY, 0.30);
      const midZ = mix(pourStart.z, endZ, 0.5);
      this.pourTube.update(
        (u, out) => {
          const inv = 1 - u;
          out.set(
            inv * inv * pourStart.x + 2 * inv * u * midX + u * u * endX,
            inv * inv * pourStart.y + 2 * inv * u * midY + u * u * endY,
            inv * inv * pourStart.z + 2 * inv * u * midZ + u * u * endZ,
          );
        },
        (u) => mix(0.011, 0.0085, u) * (1 + Math.sin(this.swirlPhase * 4 + u * 8) * 0.12),
      );
    }

    // Apply smoothed body & head transforms
    this.smoothLeanX += (targetLeanX - this.smoothLeanX) * approach(10, dt);
    this.smoothLeanZ += (targetLeanZ - this.smoothLeanZ) * approach(10, dt);
    this.smoothSquash += (targetSquash - this.smoothSquash) * approach(12, dt);
    this.smoothHeadYaw += (targetYaw - this.smoothHeadYaw) * approach(10, dt);
    this.smoothHeadPitch += (targetPitch - this.smoothHeadPitch) * approach(10, dt);
    this.smoothHeadRoll += (targetRoll - this.smoothHeadRoll) * approach(10, dt);

    this.smoothPawL.lerp(targetPawL, approach(14, dt));
    this.smoothPawR.lerp(targetPawR, approach(14, dt));

    // Dedicated standing 3D Naiwa Frog barista branch (uses existing GLB adapter with zero extra model load!)
    if (isNaiwa) {
      this.rig.setSeatedCatVisible?.(false);
      if (this.rig.catShadow) this.rig.catShadow.visible = false;
      const adapter = this.rig.activeCustomAdapter;
      if (adapter?.updateCafePose) {
        this.wasNaiwaBarista = true;
        const cs = this.cafeAdapterState;
        cs.active = true;
        cs.dt = dt;
        cs.elapsed = this.rig.elapsed;
        cs.phase = this.phase;
        cs.phaseTime = this.phaseTime;
        cs.rootPos.set(0.0, this.rig.homePos.y + rootHopY, 0.08);
        cs.rootRot.set(0, 0, 0);
        cs.rootScale = this.rig.catRoot.scale.x;
        cs.leftHandWorld.copy(this.smoothPawL);
        cs.rightHandWorld.copy(this.smoothPawR);
        cs.lookTargetWorld.copy(lookTarget);
        cs.leanX = this.smoothLeanX;
        cs.leanZ = this.smoothLeanZ;
        cs.headYaw = this.smoothHeadYaw;
        cs.headPitch = this.smoothHeadPitch;
        cs.headRoll = this.smoothHeadRoll;
        cs.isHappy = isHappy;
        cs.sipPulse = activeSipPulse;
        cs.bellTapAmt = activeBellTap;
        cs.petTriggered = false;
        cs.privacyAmt = 0;
        cs.apronMaterial = this.apronMat;
        cs.strapMaterial = this.strapMat;
        adapter.updateCafePose(cs);
      }
      return;
    }

    this.rig.bend.x = this.smoothLeanX;
    this.rig.bend.z = this.smoothLeanZ;
    this.rig.bend.squash = this.smoothSquash;
    this.rig.headRot.yaw = this.smoothHeadYaw;
    this.rig.headRot.pitch = this.smoothHeadPitch;
    this.rig.headRot.roll = this.smoothHeadRoll;

    this.rig.deformCatBody();
    this.rig.placeHeadAndCollar();
    this.rig.catRoot.position.set(this.rig.homePos.x, this.rig.homePos.y + rootHopY, this.rig.homePos.z - 0.16);
    this.rig.catRoot.rotation.set(0, 0, 0);
    this.rig.catRoot.updateMatrixWorld(true);

    // Deform body-hugging 3D barista apron & straps live with KuroCat's exact torso bend!
    for (const patch of this.apronPatches) {
      const posAttr = patch.geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < patch.restLocal.length; i++) {
        this.rig.attachLocal(patch.restLocal[i], this.tmpLocalPt);
        posAttr.setXYZ(i, this.tmpLocalPt.x, this.tmpLocalPt.y, this.tmpLocalPt.z);
      }
      posAttr.needsUpdate = true;
      patch.geo.computeVertexNormals();
    }

    for (const ear of this.rig.ears) {
      ear.group.rotation.z = -ear.s * (ear.tilt + (isHappy ? 0.14 : -0.06));
      ear.group.rotation.x = isHappy ? 0.04 : 0.12;
    }

    this.rig.blushMat.opacity = isHappy ? 0.58 : this.boostGlow * 0.25;
    if (this.rig.yawnGroup) this.rig.yawnGroup.visible = false;
    if (this.rig.yowlGroup) this.rig.yowlGroup.visible = false;

    this.tmpInvHead.copy(this.rig.headMount.matrixWorld).invert();
    this.tmpLocalLook.copy(lookTarget).applyMatrix4(this.tmpInvHead);
    const gx = clamp(this.tmpLocalLook.x * 0.58, -0.75, 0.75);
    const gy = clamp((this.tmpLocalLook.y - 0.05) * 0.55, -0.72, 0.65);

    for (const e of this.rig.eyes) {
      e.blush.visible = this.rig.blushMat.opacity > 0.03;
      if (isHappy) {
        e.mesh.visible = false;
        e.closedArc.visible = false;
        e.squintSlit.visible = false;
        e.happyArc.visible = true;
      } else {
        e.mesh.visible = true;
        e.happyArc.visible = false;
        e.closedArc.visible = false;
        e.squintSlit.visible = false;
        (e.mat.uniforms.uPupilCenter.value as THREE.Vector2).set(gx * 0.24, gy * 0.22);
        e.mat.uniforms.uCurious.value = 0.75;
        e.mat.uniforms.uShineAmt.value = 1.25;
        e.mat.uniforms.uRestSquint.value = 0;
        e.mat.uniforms.uDizzy.value = 0;
      }
    }

    if (this.rig.tailRestPts && this.rig.tailCurve && this.rig.tailLimb?.fill.mesh.visible) {
      const restPts = this.rig.tailRestPts;
      const nPts = Math.min(restPts.length, this.rig.tailCurve.points.length);
      const sway = Math.sin(this.tailPhase) * (isHappy ? 0.18 : 0.10);
      for (let i = 0; i < nPts; i++) {
        const w = i / Math.max(1, nPts - 1);
        this.tmpLocalPt.copy(restPts[i]);
        this.tmpLocalPt.y += 0.16 * w * w;
        this.tmpLocalPt.x += sway * w * w;
        this.rig.attachLocal(this.tmpLocalPt, this.rig.tailCurve.points[i]);
      }
      this.rig.tailLimb.update(
        (u, out) => this.rig.tailCurve.getPoint(u, out),
        (u) => this.rig.tailRadiusAt(u),
      );
    }

    for (const arm of this.rig.arms) {
      this.rig.attachLocal(arm.shoulderLocal, arm.shoulder);
      arm.hand.copy(arm.s < 0 ? this.smoothPawL : this.smoothPawR);
      arm.c1
        .copy(arm.shoulder)
        .lerp(arm.hand, 0.38)
        .add(new THREE.Vector3(arm.s * 0.08, -0.02, 0.11));
      arm.c2
        .copy(arm.shoulder)
        .lerp(arm.hand, 0.72)
        .add(new THREE.Vector3(arm.s * 0.03, 0.015, 0.06));
      arm.limb.update(
        (u, out) => {
          const m = 1 - u;
          const m2 = m * m;
          const u2 = u * u;
          out.set(
            m2 * m * arm.shoulder.x + 3 * m2 * u * arm.c1.x + 3 * m * u2 * arm.c2.x + u2 * u * arm.hand.x,
            m2 * m * arm.shoulder.y + 3 * m2 * u * arm.c1.y + 3 * m * u2 * arm.c2.y + u2 * u * arm.hand.y,
            m2 * m * arm.shoulder.z + 3 * m2 * u * arm.c1.z + 3 * m * u2 * arm.c2.z + u2 * u * arm.hand.z,
          );
        },
        (u) => mix(0.112, 0.082, smoothstep(0.0, 0.88, u)),
      );
      arm.paw.position.copy(arm.hand);
      arm.paw.scale.set(0.122, 0.086, 0.115);
      arm.paw.rotation.set(0.16, arm.s * -0.14, 0);
    }
  }

  private stepSteamPuffs(dt: number): void {
    const brewIntensity =
      this.phase === 'pouring' || this.phase === 'frothing' || this.phase === 'serving'
        ? 1.0
        : this.phase === 'waiting'
          ? 0.0
          : 0.45;
    const mugDx = this.mugGroup.position.x - BREW_MUG_POS.x;
    const mugDy = this.mugGroup.position.y - BREW_MUG_POS.y;
    const mugDz = this.mugGroup.position.z - BREW_MUG_POS.z;

    for (let i = 0; i < this.steamPuffs.length; i++) {
      const p = this.steamPuffs[i];
      p.phase = (p.phase + dt * p.speed * (1 + this.boostGlow * 0.5)) % 1.0;
      const u = p.phase;

      let show = 0;
      let ox = 0;
      let oy = 0;
      let oz = 0;

      if (p.slotIdx === -2) {
        show = this.phase === 'grinding' ? 0.52 : 0.0;
      } else if (p.slotIdx === -1) {
        if (this.phase === 'sipping') {
          show = 0.65;
          ox = this.sipMugGroup.position.x - BREW_MUG_POS.x;
          oy = this.sipMugGroup.position.y - BREW_MUG_POS.y;
          oz = this.sipMugGroup.position.z - BREW_MUG_POS.z;
        } else {
          show = brewIntensity;
          ox = mugDx;
          oy = mugDy;
          oz = mugDz;
        }
      } else {
        const slot = this.servedSlots[p.slotIdx];
        show = slot && slot.drink && slot.mugSub.visible ? 0.58 : 0.0;
      }

      p.mesh.position.set(
        p.x0 + ox + Math.sin(u * Math.PI * 2 + i) * 0.036 + p.driftX * u,
        p.y0 + oy + u * 0.36,
        p.z0 + oz + p.driftZ * u,
      );
      p.mesh.scale.setScalar(p.baseScale * mix(0.45, 1.45, u));
      p.mat.opacity = show * Math.sin(u * Math.PI) * 0.38;
    }
  }

  private renderHudOverlay(dt: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.hudCanvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.hudCanvas.width !== w || this.hudCanvas.height !== h) {
      this.hudCanvas.width = w;
      this.hudCanvas.height = h;
    }
    const ctx = this.hudCtx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    this.loupeHitRect = null;

    // 1) Project floating cozy glyphs
    for (let i = this.glyphs.length - 1; i >= 0; i--) {
      const g = this.glyphs[i];
      g.age += dt;
      if (g.age >= g.maxAge) {
        this.glyphs.splice(i, 1);
        continue;
      }
      g.worldPos.y += g.vy * dt;
      g.worldPos.x += g.vx * dt;
      this.tmpProj.copy(g.worldPos).project(this.rig.camera);
      const sx = (this.tmpProj.x * 0.5 + 0.5) * rect.width;
      const sy = (-this.tmpProj.y * 0.5 + 0.5) * rect.height;
      const alpha = 1 - smoothstep(0.65, 1.0, g.age / g.maxAge);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `${Math.round(g.size)}px -apple-system, BlinkMacSystemFont, "Segoe UI Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(g.text, sx, sy);
      ctx.restore();
    }

    // 2) Crystal-Clear Top-Down Circular Latte Art Magnifier Loupe (during frothing & serving on the 5 latte-art drinks!)
    const hasLatte = Boolean(this.currentDrink.latteArt || this.activeCustomArtCanvas);
    if (
      !this.interactiveLattePaused &&
      hasLatte &&
      (this.phase === 'frothing' || (this.phase === 'serving' && this.phaseTime < 3.4))
    ) {
      const frothProg =
        this.phase === 'frothing'
          ? clamp(this.phaseTime / PHASE_DURATIONS.frothing, 0.08, 1)
          : 1;
      // Project neatly to the left-top beside the mug so it NEVER covers the cat's eyes or top AI bubble!
      this.tmpProj.set(BREW_MUG_POS.x - 0.56, 1.12, BREW_MUG_POS.z + 0.06).project(this.rig.camera);
      const loupeR = Math.max(26, Math.min(35, rect.width * 0.082));
      const lx = clamp((this.tmpProj.x * 0.5 + 0.5) * rect.width, loupeR + 14, rect.width - loupeR - 14);
      const ly = clamp((-this.tmpProj.y * 0.5 + 0.5) * rect.height, loupeR + 48, rect.height - loupeR - 92);

      const pulse = this.phase === 'frothing' ? 1 + Math.sin(this.idlePhase * 3.0) * 0.035 : 1;
      const drawR = loupeR * (this.hoveredLatteTarget ? 1.08 : pulse);

      ctx.save();
      // Soft ambient glow shadow
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(lx, ly, drawR + 4, 0, Math.PI * 2);
      ctx.fillStyle = '#fff5e6';
      ctx.fill();
      ctx.shadowBlur = 0;

      // Golden porcelain rim ring
      ctx.strokeStyle = this.hoveredLatteTarget ? '#fbbf24' : '#e5b56c';
      ctx.lineWidth = this.hoveredLatteTarget ? 3 : 2.2;
      ctx.stroke();

      // Clip inside circular cup top & draw crisp live latte art!
      ctx.save();
      ctx.beginPath();
      ctx.arc(lx, ly, drawR, 0, Math.PI * 2);
      ctx.clip();
      ctx.translate(lx - drawR, ly - drawR);
      if (this.activeCustomArtCanvas) {
        ctx.drawImage(this.activeCustomArtCanvas, 0, 0, drawR * 2, drawR * 2);
      } else if (this.currentDrink.latteArt) {
        drawSignatureLatteArt(ctx, drawR * 2, this.currentDrink.latteArt, {
          liquidHex: this.currentDrink.liquidHex,
          foamHex: this.currentDrink.foamHex,
          progress: frothProg,
          includeBaseDisc: true,
        });
      }
      ctx.restore();

      // Interactive caption pill right beneath the loupe!
      const capText =
        this.phase === 'frothing'
          ? '🎨 点我放大拉花'
          : `✨ ${this.currentDrink.latteArtZh || '拉花'}完成!`;
      ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
      const cw = ctx.measureText(capText).width + 14;
      const ch = 20;
      const cx = clamp(lx - cw * 0.5, 8, rect.width - cw - 8);
      const cy = ly + drawR + 7;
      this.loupeHitRect = {
        cx: lx,
        cy: ly,
        r: drawR,
        pillX: cx,
        pillY: cy,
        pillW: cw,
        pillH: ch,
      };
      ctx.fillStyle = this.phase === 'frothing' ? 'rgba(217, 119, 6, 0.94)' : 'rgba(34, 22, 14, 0.92)';
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      drawRoundRect(ctx, cx, cy, cw, ch, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fffdf8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(capText, cx + cw * 0.5, cy + ch * 0.5 + 0.5);
      ctx.restore();
    }

    // 3) Hover Tooltip & Mini Latte-Art Preview over Right-Side 3-Cup Serving Bar!
    if (
      this.hoveredSlotIdx >= 0 &&
      this.hoveredSlotIdx < this.servedSlots.length &&
      this.phase !== 'sipping' &&
      !this.interactiveLattePaused
    ) {
      const slot = this.servedSlots[this.hoveredSlotIdx];
      if (slot && slot.drink && slot.group.visible) {
        this.tmpProj.set(slot.pos.x, slot.pos.y + 0.34, slot.pos.z).project(this.rig.camera);
        const sx = (this.tmpProj.x * 0.5 + 0.5) * rect.width;
        const sy = (-this.tmpProj.y * 0.5 + 0.5) * rect.height;
        const label = `😋 点我请${this.getBaristaDisplayName()}喝 · ${slot.drink.emoji} ${slot.drink.zhName}`;
        ctx.save();
        ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
        const tw = ctx.measureText(label).width;
        const hasArt = Boolean(slot.drink.latteArt || slot.customArtCanvas);
        const bw = tw + (hasArt ? 42 : 18);
        const bh = hasArt ? 30 : 24;
        const bx = clamp(sx - bw * 0.5, 8, rect.width - bw - 8);
        const by = clamp(sy - bh - 6, 40, rect.height - 90);
        ctx.fillStyle = 'rgba(28, 18, 12, 0.94)';
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.88)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        drawRoundRect(ctx, bx, by, bw, bh, bh * 0.5);
        ctx.fill();
        ctx.stroke();

        if (hasArt) {
          const mr = 10.5;
          const mcx = bx + 15;
          const mcy = by + bh * 0.5;
          ctx.save();
          ctx.beginPath();
          ctx.arc(mcx, mcy, mr, 0, Math.PI * 2);
          ctx.clip();
          ctx.translate(mcx - mr, mcy - mr);
          if (slot.customArtCanvas) {
            ctx.drawImage(slot.customArtCanvas, 0, 0, mr * 2, mr * 2);
          } else if (slot.drink.latteArt) {
            drawSignatureLatteArt(ctx, mr * 2, slot.drink.latteArt, {
              liquidHex: slot.drink.liquidHex,
              foamHex: slot.drink.foamHex,
              progress: 1,
              includeBaseDisc: true,
            });
          }
          ctx.restore();
          ctx.fillStyle = '#fff7e8';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, bx + 31, by + bh * 0.5 + 0.5);
        } else {
          ctx.fillStyle = '#fff7e8';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, bx + bw * 0.5, by + bh * 0.5 + 0.5);
        }
        ctx.restore();
      }
    }

    // 4) Floating warm frosted-glass served/sipping toast tucked cleanly BELOW wooden counter
    if (this.servedBannerTimer > 0 && this.servedBannerText) {
      const fade =
        smoothstep(0, 0.28, 4.8 - this.servedBannerTimer) * smoothstep(0, 0.55, this.servedBannerTimer);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif';
      const tw = ctx.measureText(this.servedBannerText).width;
      const bw = Math.min(rect.width - 16, tw + 24);
      const bh = 27;
      const bx = (rect.width - bw) * 0.5;
      const by = Math.max(12, rect.height - 77);
      ctx.fillStyle = 'rgba(34, 22, 14, 0.92)';
      ctx.strokeStyle = 'rgba(245, 184, 108, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      drawRoundRect(ctx, bx, by, bw, bh, 13.5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#fff6e6';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.servedBannerText, rect.width * 0.5, by + bh * 0.5 + 0.5);
      ctx.restore();
    }
  }
}
