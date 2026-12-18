import * as THREE from 'three';
import type { DuoChoreoPose, KuroCatEngine3D } from '../catEngine3d';

export type GuestCompanionPropMode = 'pure' | 'cushion' | 'scratcher' | 'cafe' | 'book';
export type RemoteFriendActivity = 'idle' | 'busy' | 'ai' | 'privacy';

interface EngineSceneAccess {
  scene: THREE.Scene;
  canvas?: HTMLCanvasElement;
  camera?: THREE.PerspectiveCamera;
  catRoot?: THREE.Group;
  headMount?: THREE.Group;
  homePos?: THREE.Vector3;
  headRot?: { pitch: number; yaw: number; roll: number };
  peekAmt?: number;
  wakeRendering?: () => void;
}

const CAT_HEAD_CY = 1.56;
const CAT_ROOT_SCALE = 0.9;
const _projTmp = new THREE.Vector3();
const _restTmp = new THREE.Vector3();

export interface CatVisualBounds {
  left: number;
  top: number;
  width: number;
  height: number;
  crownClientX: number;
  crownClientY: number;
  crownOffsetFromCanvasCenterX: number;
}

export interface CatStackCrownMetrics {
  /** Live head crown horizontal offset (CSS px) relative to the host stage horizontal center. */
  absDxFromStageCenter: number;
  /** Live head crown vertical delta (CSS px) relative to resting crown height. */
  dy: number;
  roll: number;
  tiltZ: number;
  peeking: boolean;
}

/**
 * Projects the live 3D cat's actual rendered head-to-body silhouette (ears, crown, cheeks,
 * thighs, base) into viewport client CSS pixels. Automatically accounts for keyboard layout
 * (65%/98%/108%/MacBook), camera orbit, Trackpad viewOffset, mousing lean, co-type shift,
 * chin-rest stacking pose, CSS transforms, and transparent margins/overhead bubbles.
 */
export function computeCatVisualBounds(
  engine: KuroCatEngine3D,
  canvasEl?: HTMLCanvasElement | null,
): CatVisualBounds | null {
  const access = engine as unknown as EngineSceneAccess;
  const canvas = canvasEl ?? access.canvas ?? null;
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10 || rect.height < 10) return null;

  const { camera, catRoot, headMount } = access;
  if (!camera || !catRoot || !headMount) {
    // Graceful fallback: centered inner cat silhouette inside canvas
    const w = rect.width * 0.52;
    const h = rect.height * 0.62;
    const left = rect.left + (rect.width - w) * 0.5;
    const top = rect.top + rect.height * 0.16;
    return {
      left,
      top,
      width: w,
      height: h,
      crownClientX: left + w * 0.5,
      crownClientY: top + h * 0.22,
      crownOffsetFromCanvasCenterX: 0,
    };
  }

  catRoot.updateMatrixWorld(true);
  headMount.updateMatrixWorld(false);
  camera.updateMatrixWorld(false);

  const halfW = rect.width * 0.5;
  const halfH = rect.height * 0.5;
  const centerX = rect.left + halfW;
  const centerY = rect.top + halfH;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  const includeHeadPt = (lx: number, ly: number, lz: number): { x: number; y: number } => {
    _projTmp.set(lx, ly, lz).applyMatrix4(headMount.matrixWorld).project(camera);
    const cx = centerX + _projTmp.x * halfW;
    const cy = centerY - _projTmp.y * halfH;
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
    }
    return { x: cx, y: cy };
  };

  const includeRootPt = (lx: number, ly: number, lz: number): void => {
    _projTmp.set(lx, ly, lz).applyMatrix4(catRoot.matrixWorld).project(camera);
    const cx = centerX + _projTmp.x * halfW;
    const cy = centerY - _projTmp.y * halfH;
    if (Number.isFinite(cx) && Number.isFinite(cy)) {
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
    }
  };

  const crown = includeHeadPt(0, 0.28, 0.04);
  includeHeadPt(-0.42, 0.62, 0.02); // left ear tip
  includeHeadPt(0.42, 0.62, 0.02); // right ear tip
  includeHeadPt(0, 0.44, 0.04); // crown peak
  includeHeadPt(-0.68, 0.0, 0.06); // left cheek
  includeHeadPt(0.68, 0.0, 0.06); // right cheek
  includeRootPt(-0.80, 0.48, 0.04); // left thigh
  includeRootPt(0.80, 0.48, 0.04); // right thigh
  includeRootPt(0, 0.04, 0.16); // front paws / torso base

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minY) || !Number.isFinite(maxY)) {
    return null;
  }

  const width = Math.max(24, maxX - minX);
  const height = Math.max(24, maxY - minY);
  const crownClientX = Number.isFinite(crown.x) ? crown.x : minX + width * 0.5;
  const crownClientY = Number.isFinite(crown.y) ? crown.y : minY + height * 0.22;

  return {
    left: minX,
    top: minY,
    width,
    height,
    crownClientX,
    crownClientY,
    crownOffsetFromCanvasCenterX: crownClientX - centerX,
  };
}

/**
 * Computes the host cat's TRUE live head-crown horizontal offset from `#pet-stage` center (CSS px)
 * plus vertical bounce delta relative to resting crown, so stacked top cats stay dead-center across
 * every breed, accessory, lamp state, keyboard layout (65/98/108/MacBook), trackpad viewOffset,
 * turntable orbit angle, mousing lean, and Windows DPI scaling!
 */
export function computeHostStackCrownMetrics(
  engine: KuroCatEngine3D,
  stageEl?: HTMLElement | null,
): CatStackCrownMetrics | null {
  const access = engine as unknown as EngineSceneAccess;
  const canvas = access.canvas ?? null;
  if (!canvas) return null;
  const canvasRect = canvas.getBoundingClientRect();
  if (canvasRect.width < 10 || canvasRect.height < 10) return null;

  const peekAmt = Number(access.peekAmt ?? 0);
  if (peekAmt > 0.15) {
    return { absDxFromStageCenter: 0, dy: 0, roll: 0, tiltZ: 0, peeking: true };
  }

  const { camera, catRoot, headMount, homePos } = access;
  if (!camera || !catRoot || !headMount) {
    const fallback = engine.getHeadCrownOffsetPx();
    return {
      absDxFromStageCenter: fallback.dx,
      dy: fallback.dy,
      roll: fallback.roll,
      tiltZ: fallback.tiltZ,
      peeking: false,
    };
  }

  catRoot.updateMatrixWorld(true);
  headMount.updateMatrixWorld(false);
  camera.updateMatrixWorld(false);

  const crownYLocal = 0.28;
  const crownZLocal = 0.04;
  _projTmp.set(0, crownYLocal, crownZLocal).applyMatrix4(headMount.matrixWorld).project(camera);

  const hx = homePos ? homePos.x : 0.02;
  const hy = homePos ? homePos.y : 0;
  const hz = homePos ? homePos.z : -0.02;
  _restTmp
    .set(hx, hy + (CAT_HEAD_CY + crownYLocal) * CAT_ROOT_SCALE, hz + crownZLocal * CAT_ROOT_SCALE)
    .project(camera);

  const stageRect = stageEl?.getBoundingClientRect();
  const refCenterX =
    stageRect && stageRect.width >= 10
      ? stageRect.left + stageRect.width * 0.5
      : canvasRect.left + canvasRect.width * 0.5;
  const crownClientX = canvasRect.left + (_projTmp.x * 0.5 + 0.5) * canvasRect.width;

  const maxAbsDx = Math.max(84, canvasRect.width * 0.38);
  const absDxFromStageCenter = clamp(crownClientX - refCenterX, -maxAbsDx, maxAbsDx);
  const dy = clamp(-(_projTmp.y - _restTmp.y) * 0.5 * canvasRect.height, -48, 48);

  return {
    absDxFromStageCenter: Number.isFinite(absDxFromStageCenter) ? absDxFromStageCenter : 0,
    dy: Number.isFinite(dy) ? dy : 0,
    roll: Number.isFinite(access.headRot?.roll) ? access.headRot!.roll : 0,
    tiltZ: Number.isFinite(catRoot.rotation.z) ? catRoot.rotation.z : 0,
    peeking: false,
  };
}

/**
 * Computes the guest cat's untransformed head/chin horizontal offset (CSS px) from `stageEl` center
 * (BEFORE any `translate3d(rideX, rideY, 0)` on `#vg-canvas`), so subtracting this offset from the
 * host crown's `absDxFromStageCenter` aligns both cats' centers to 0.0px error!
 */
export function computeGuestUntransformedCrownOffsetX(
  engine: KuroCatEngine3D,
  stageEl: HTMLElement,
): number {
  const stageW = stageEl.clientWidth;
  if (stageW < 10) return 0;
  const access = engine as unknown as EngineSceneAccess;
  const { camera, catRoot, headMount } = access;
  if (!camera || !catRoot || !headMount) return 0;

  catRoot.updateMatrixWorld(true);
  headMount.updateMatrixWorld(false);
  camera.updateMatrixWorld(false);

  _projTmp.set(0, 0.28, 0.04).applyMatrix4(headMount.matrixWorld).project(camera);
  if (!Number.isFinite(_projTmp.x)) return 0;
  return clamp(_projTmp.x * 0.5 * stageW, -stageW * 0.3, stageW * 0.3);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// ── Zero-Light Studio Shader Material (Matches KuroCat's Unlit-Pipeline Soft 3D Aesthetic) ─

function createStudioPropMaterial(opts: {
  color?: string;
  map?: THREE.Texture;
  spec?: number;
  rim?: number;
  side?: THREE.Side;
}): THREE.ShaderMaterial {
  const hasMap = Boolean(opts.map);
  return new THREE.ShaderMaterial({
    side: opts.side ?? THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color(opts.color ?? '#ffffff') },
      uMap: { value: opts.map ?? null },
      uHasMap: { value: hasMap ? 1.0 : 0.0 },
      uSpec: { value: opts.spec ?? 0.14 },
      uRim: { value: opts.rim ?? 0.12 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform float uSpec;
      uniform float uRim;
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      void main() {
        vec3 base = uColor;
        if (uHasMap > 0.5) {
          base *= texture2D(uMap, vUv).rgb;
        }
        vec3 N = normalize(gl_FrontFacing ? vNormalW : -vNormalW);
        vec3 V = normalize(vViewDir);
        vec3 L = normalize(vec3(0.35, 0.84, 0.64));
        float ndl = dot(N, L) * 0.5 + 0.5;
        // Soft warm storybook wrap shading (never dark or muddy!)
        float shade = mix(0.68, 1.08, smoothstep(0.08, 0.96, ndl));
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(N, H), 0.0), 26.0) * uSpec;
        float rim = pow(1.0 - max(dot(N, V), 0.0), 2.6) * uRim;
        vec3 col = base * shade + vec3(1.0, 0.97, 0.90) * (spec + rim);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createSoftShadowDisc(rx: number, rz: number, x: number, z: number): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 6, 64, 64, 62);
  grad.addColorStop(0, 'rgba(8, 12, 22, 0.34)');
  grad.addColorStop(0.65, 'rgba(8, 12, 22, 0.16)');
  grad.addColorStop(1, 'rgba(8, 12, 22, 0.0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(rx * 2, rz * 2), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.004, z);
  return mesh;
}

// ── Procedural Canvas Textures (Zero External Assets, Pixel-Sharp) ───────────

function createCushionTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const g = canvas.getContext('2d')!;

  const rad = g.createRadialGradient(128, 128, 12, 128, 128, 126);
  rad.addColorStop(0, '#fff4e3');
  rad.addColorStop(0.66, '#f6dfb9');
  rad.addColorStop(0.86, '#e7c38d');
  rad.addColorStop(1, '#d3a56a');
  g.fillStyle = rad;
  g.fillRect(0, 0, 256, 256);

  // Subtle cozy quilted stitching ring
  g.strokeStyle = 'rgba(165, 118, 66, 0.35)';
  g.lineWidth = 3;
  g.setLineDash([7, 6]);
  g.beginPath();
  g.arc(128, 128, 92, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);

  // Cute embroidered caramel paw print on the front apron
  g.fillStyle = 'rgba(176, 114, 58, 0.55)';
  g.beginPath();
  g.ellipse(128, 202, 14, 11, 0, 0, Math.PI * 2);
  g.fill();
  for (const [dx, dy] of [
    [-16, 184],
    [-5, 178],
    [6, 178],
    [16, 184],
  ]) {
    g.beginPath();
    g.ellipse(128 + dx, dy, 4.8, 6.2, dx * 0.02, 0, Math.PI * 2);
    g.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createScratcherTopTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const g = canvas.getContext('2d')!;

  g.fillStyle = '#c89b68';
  g.fillRect(0, 0, 256, 128);

  // Corrugated cardboard flutes running front-to-back
  for (let x = 0; x < 256; x += 6) {
    g.fillStyle = x % 12 === 0 ? 'rgba(92, 58, 26, 0.34)' : 'rgba(255, 232, 198, 0.22)';
    g.fillRect(x, 0, 3, 128);
  }
  // Subtle playful claw-scratch tracks in the center
  g.strokeStyle = 'rgba(255, 241, 214, 0.42)';
  g.lineWidth = 2;
  for (const sx of [78, 86, 94, 162, 170, 178]) {
    g.beginPath();
    g.moveTo(sx, 26);
    g.quadraticCurveTo(sx + 3, 64, sx - 2, 102);
    g.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLatteArtTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const g = canvas.getContext('2d')!;

  const grad = g.createRadialGradient(128, 128, 10, 128, 128, 124);
  grad.addColorStop(0, '#b97b49');
  grad.addColorStop(0.75, '#8f552b');
  grad.addColorStop(1, '#6c3b1a');
  g.fillStyle = grad;
  g.fillRect(0, 0, 256, 256);

  // Creamy foam cat face latte art!
  g.fillStyle = '#fff5e4';
  g.beginPath();
  g.ellipse(128, 140, 56, 46, 0, 0, Math.PI * 2);
  g.fill();
  // Two foam ears
  g.beginPath();
  g.moveTo(80, 114);
  g.lineTo(74, 72);
  g.lineTo(110, 98);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(176, 114);
  g.lineTo(182, 72);
  g.lineTo(146, 98);
  g.closePath();
  g.fill();

  // Cocoa eyes & cute 'ω' mouth
  g.fillStyle = '#5a2f14';
  g.beginPath();
  g.arc(106, 134, 6.5, 0, Math.PI * 2);
  g.arc(150, 134, 6.5, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#5a2f14';
  g.lineWidth = 4.5;
  g.lineCap = 'round';
  g.beginPath();
  g.arc(121, 149, 7, 0.1 * Math.PI, 0.9 * Math.PI);
  g.stroke();
  g.beginPath();
  g.arc(135, 149, 7, 0.1 * Math.PI, 0.9 * Math.PI);
  g.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBookPageTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const g = canvas.getContext('2d')!;

  g.fillStyle = '#fdf7ea';
  g.fillRect(0, 0, 256, 192);
  g.strokeStyle = 'rgba(182, 162, 132, 0.35)';
  g.lineWidth = 3;
  g.strokeRect(4, 4, 248, 184);

  // Cute stylized printed lines + tiny fish sketch
  g.fillStyle = 'rgba(84, 96, 122, 0.42)';
  for (let row = 0; row < 7; row++) {
    const y = 26 + row * 21;
    const w = row === 0 ? 128 : row === 6 ? 110 : 184 - (row % 2) * 18;
    g.fillRect(32, y, w, row === 0 ? 7 : 4.5);
  }
  // Tiny pastel highlight block
  g.fillStyle = 'rgba(216, 248, 90, 0.45)';
  g.fillRect(32, 66, 92, 8);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ── Soft Scratcher Sound (Optional Subtle Feedback) ──────────────────────────

class SubtlePropAudio {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private ensure(): AudioContext | null {
    if (this.ctx && this.ctx.state !== 'closed') return this.ctx;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      const len = Math.floor(this.ctx.sampleRate * 0.25);
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * 0.7;
      return this.ctx;
    } catch {
      return null;
    }
  }

  public unlock(): void {
    const ctx = this.ensure();
    if (ctx && ctx.state === 'suspended') void ctx.resume().catch(() => {});
  }

  public playScratch(side: -1 | 1): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650 + Math.random() * 450, now);
    bp.frequency.exponentialRampToValueAtTime(920, now + 0.085);
    bp.Q.value = 2.8;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    src.connect(bp);
    bp.connect(gain);
    if (typeof ctx.createStereoPanner === 'function') {
      const pan = ctx.createStereoPanner();
      pan.pan.value = side * 0.25;
      gain.connect(pan);
      pan.connect(ctx.destination);
    } else {
      gain.connect(ctx.destination);
    }
    src.start(now, Math.random() * 0.1, 0.11);
  }

  public playPageFlip(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, now);
    bp.frequency.exponentialRampToValueAtTime(1100, now + 0.14);
    bp.Q.value = 1.6;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.04, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now, 0, 0.17);
  }

  public dispose(): void {
    const ctx = this.ctx;
    this.ctx = null;
    this.noiseBuf = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }
}

// ── Main 3D Guest Companion Props & Privacy-Safe Behavior Controller ─────────

/**
 * Renders zero-keyboard, privacy-safe 3D companion props & behaviors for a separated visiting cat:
 * - Plan 1 (`pure` / `cushion`): Pure cat loafing when idle, cozy kneading when friend is busy!
 * - Plan 2 (`scratcher` / `cafe` / `book`): Custom 3D props (corrugated scratcher, cat-latte cup,
 *   page-turning study book) that visually reflect friend activity without EVER implying keylogging!
 */
export class GuestCompanionStage {
  private readonly engine: KuroCatEngine3D;
  private readonly scene: THREE.Scene;
  private readonly wake: () => void;
  private readonly audio = new SubtlePropAudio();

  private readonly root = new THREE.Group();
  private readonly cushionGroup = new THREE.Group();
  private readonly scratcherGroup = new THREE.Group();
  private readonly scratcherBall: THREE.Mesh;
  private readonly cafeGroup = new THREE.Group();
  private readonly steamPuffs: Array<{ mesh: THREE.Mesh; phase: number; baseX: number; baseZ: number }> = [];
  private readonly bookGroup = new THREE.Group();
  private readonly flipPivot = new THREE.Group();

  private propMode: GuestCompanionPropMode = 'cushion';
  private activity: RemoteFriendActivity = 'idle';
  private active = false;
  private popScale = 0;

  // Strict phase-accumulated timers (zero dynamicFreq * elapsed glitches!)
  private actionPhase = 0;
  private idleBreathPhase = 0;
  private steamPhase = 0;
  private bookFlipTimer = 0;
  private bookFlipProgress = 0; // 0 = resting right, 0..1 = flipping right->left
  private lastScratchBeat = -1;
  private pulseBusyUntil = 0;
  private busyBurstTimer = 0;

  constructor(engine: KuroCatEngine3D) {
    this.engine = engine;
    const access = engine as unknown as EngineSceneAccess;
    this.scene = access.scene;
    this.wake = () => access.wakeRendering?.();

    this.root.visible = false;
    this.scene.add(this.root);

    this.buildCushion();
    this.scratcherBall = this.buildScratcher();
    this.buildCafeCup();
    this.buildStudyBook();

    this.root.add(this.cushionGroup, this.scratcherGroup, this.cafeGroup, this.bookGroup);
    this.syncPropVisibility();

    window.addEventListener('pointerdown', () => this.audio.unlock(), { passive: true });
  }

  private buildCushion(): void {
    const cushionTex = createCushionTexture();
    const baseMat = createStudioPropMaterial({ map: cushionTex, spec: 0.06, rim: 0.14 });
    const rimMat = createStudioPropMaterial({ color: '#e6b87c', spec: 0.08, rim: 0.16 });

    // Plump oval cat-bed cushion right under the guest cat's paws & tummy
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.98, 0.17, 36), baseMat);
    body.scale.set(1.06, 1.0, 0.96);
    body.position.set(0.02, 0.075, 0.32);

    const bolster = new THREE.Mesh(new THREE.TorusGeometry(0.90, 0.125, 16, 40), rimMat);
    bolster.rotation.x = Math.PI / 2;
    bolster.scale.set(1.06, 0.96, 0.85);
    bolster.position.set(0.02, 0.13, 0.32);

    this.cushionGroup.add(createSoftShadowDisc(1.08, 0.98, 0.02, 0.32), body, bolster);
  }

  private buildScratcher(): THREE.Mesh {
    const topTex = createScratcherTopTexture();
    const topMat = createStudioPropMaterial({ map: topTex, spec: 0.06, rim: 0.10 });
    const sideMat = createStudioPropMaterial({ color: '#e8c18c', spec: 0.08, rim: 0.12 });
    const trimMat = createStudioPropMaterial({ color: '#9c6236', spec: 0.10, rim: 0.12 });

    // Cozy angled corrugated cardboard scratcher right in front of the guest cat
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.14, 0.62), [
      sideMat,
      sideMat,
      topMat,
      trimMat,
      sideMat,
      sideMat,
    ]);
    board.position.set(0.02, 0.08, 0.96);
    board.rotation.x = 0.12;

    // Two rounded warm wood side-rails
    for (const s of [-1, 1] as const) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.185, 0.66), trimMat);
      rail.position.set(0.02 + s * 0.70, 0.095, 0.96);
      rail.rotation.x = 0.12;
      this.scratcherGroup.add(rail);
    }

    // Playful mint catnip pom-pom ball sitting beside the scratcher
    const ballMat = createStudioPropMaterial({ color: '#7ef2c4', spec: 0.12, rim: 0.22 });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 14), ballMat);
    ball.position.set(-0.62, 0.135, 1.16);
    this.scratcherGroup.add(createSoftShadowDisc(0.84, 0.44, 0.02, 0.98), board, ball);
    return ball;
  }

  private buildCafeCup(): void {
    // Walnut wooden coaster
    const coasterMat = createStudioPropMaterial({ color: '#8f5932', spec: 0.12, rim: 0.12 });
    const coaster = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.46, 0.045, 28), coasterMat);
    coaster.position.set(0.02, 0.024, 0.96);

    // Warm ceramic mug
    const cupMat = createStudioPropMaterial({ color: '#fff8ec', spec: 0.34, rim: 0.20 });
    const rimMat = createStudioPropMaterial({ color: '#e8b97a', spec: 0.38, rim: 0.22 });
    const mugGroup = new THREE.Group();
    mugGroup.position.set(0.02, 0.04, 0.96);
    // Subtle forward tilt so the adorable cat-face latte art shows clearly toward camera!
    mugGroup.rotation.x = 0.08;

    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.235, 0.34, 28), cupMat);
    cup.position.set(0, 0.17, 0);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.024, 12, 28), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.set(0, 0.34, 0);

    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.028, 12, 20, Math.PI * 1.25), cupMat);
    handle.rotation.z = -Math.PI * 0.62;
    handle.position.set(0.285, 0.18, 0);

    // Cat-face foam latte art disc
    const latteTex = createLatteArtTexture();
    const latteMat = new THREE.MeshBasicMaterial({ map: latteTex });
    const latte = new THREE.Mesh(new THREE.CircleGeometry(0.262, 28), latteMat);
    latte.rotation.x = -Math.PI / 2;
    latte.position.set(0, 0.334, 0);

    mugGroup.add(cup, rim, handle, latte);

    // Tiny golden butter croissant biscuit beside the mug!
    const biscuitMat = createStudioPropMaterial({ color: '#f0b866', spec: 0.16, rim: 0.16 });
    const biscuit = new THREE.Mesh(new THREE.SphereGeometry(0.125, 16, 12), biscuitMat);
    biscuit.scale.set(1.38, 0.58, 0.92);
    biscuit.position.set(-0.48, 0.075, 1.04);

    // 3 soft rising 3D steam puffs
    const steamMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    for (let i = 0; i < 3; i++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), steamMat.clone());
      const bx = 0.02 + (i - 1) * 0.075;
      const bz = 0.96 + (i % 2 === 0 ? 0.03 : -0.03);
      puff.position.set(bx, 0.48 + i * 0.12, bz);
      this.cafeGroup.add(puff);
      this.steamPuffs.push({ mesh: puff, phase: (i / 3) * Math.PI * 2, baseX: bx, baseZ: bz });
    }

    this.cafeGroup.add(createSoftShadowDisc(0.56, 0.46, -0.04, 0.98), coaster, mugGroup, biscuit);
  }

  private buildStudyBook(): void {
    const coverMat = createStudioPropMaterial({ color: '#4c75ad', spec: 0.14, rim: 0.16 });
    const pageTex = createBookPageTexture();
    const pageMat = createStudioPropMaterial({
      map: pageTex,
      spec: 0.04,
      rim: 0.08,
      side: THREE.DoubleSide,
    });
    const ribbonMat = createStudioPropMaterial({ color: '#f25c73', spec: 0.16, rim: 0.16 });

    const bookBase = new THREE.Group();
    bookBase.position.set(0.02, 0.065, 0.96);
    bookBase.rotation.x = 0.18;

    // Hardcover spine & twin boards
    const leftCover = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.042, 0.56), coverMat);
    leftCover.position.set(-0.34, 0, 0);
    leftCover.rotation.z = -0.08;

    const rightCover = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.042, 0.56), coverMat);
    rightCover.position.set(0.34, 0, 0);
    rightCover.rotation.z = 0.08;

    // Thick left & right paper blocks
    const leftBlock = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.068, 0.50), pageMat);
    leftBlock.position.set(-0.32, 0.050, 0);
    leftBlock.rotation.z = -0.08;

    const rightBlock = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.068, 0.50), pageMat);
    rightBlock.position.set(0.32, 0.050, 0);
    rightBlock.rotation.z = 0.08;

    // Cute crimson bookmark ribbon peeking out at the front spine
    const ribbon = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.016, 0.18), ribbonMat);
    ribbon.position.set(0, 0.045, 0.31);
    ribbon.rotation.y = 0.12;

    // Live animated turning page hinged along the center spine!
    this.flipPivot.position.set(0, 0.088, 0);
    const leaf = new THREE.Mesh(new THREE.PlaneGeometry(0.60, 0.48), pageMat);
    leaf.rotation.x = -Math.PI / 2;
    leaf.position.set(0.30, 0.005, 0);
    this.flipPivot.add(leaf);

    bookBase.add(leftCover, rightCover, leftBlock, rightBlock, ribbon, this.flipPivot);
    this.bookGroup.add(createSoftShadowDisc(0.78, 0.42, 0.02, 0.98), bookBase);
  }

  public setPropMode(mode: GuestCompanionPropMode): void {
    this.propMode = mode;
    this.syncPropVisibility();
    this.popScale = 0.35; // cute bouncy pop-in when switching props!
    this.wake();
  }

  public getPropMode(): GuestCompanionPropMode {
    return this.propMode;
  }

  public setActivity(activity: RemoteFriendActivity): void {
    this.activity = activity;
    this.bookFlipTimer = 0.7;
    this.wake();
  }

  public getActivity(): RemoteFriendActivity {
    return this.activity;
  }

  /** Briefly nudges the companion cat into busy-companion rhythm when user types locally (demo mirror toggle). */
  public pulseCompanionActivity(durSec = 1.6): void {
    this.pulseBusyUntil = performance.now() / 1000 + durSec;
    this.wake();
  }

  public setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (!active) {
      this.root.visible = false;
      this.engine.setDuoChoreoPose(null);
      this.engine.setThinkingMode(false);
      this.engine.setPrivacyMode(false);
    } else {
      this.popScale = 0.25;
      this.syncPropVisibility();
    }
    this.wake();
  }

  private syncPropVisibility(): void {
    this.cushionGroup.visible = this.propMode === 'cushion';
    this.scratcherGroup.visible = this.propMode === 'scratcher';
    this.cafeGroup.visible = this.propMode === 'cafe';
    this.bookGroup.visible = this.propMode === 'book';
    this.root.visible = this.active && this.propMode !== 'pure';
  }

  /**
   * Call once per frame from visitDemoMain's animation loop.
   * When `yieldToSocial` is true (e.g. grooming or slap-fight is running), props stay hidden/quiet and
   * DuoChoreoPose stays completely under DuoSocialController's control.
   */
  public update(dt: number, yieldToSocial: boolean): void {
    if (!this.active) {
      this.root.visible = false;
      return;
    }

    if (yieldToSocial) {
      // Keep cushion/props cleanly tucked while mutual grooming or slap-fight owns the pose
      this.root.visible = this.propMode === 'cushion';
      this.engine.setThinkingMode(false);
      return;
    }

    this.syncPropVisibility();

    // Smooth pop-in scale for props
    this.popScale += (1 - this.popScale) * (1 - Math.exp(-dt * 12));
    this.root.scale.setScalar(this.popScale);

    const nowSec = performance.now() / 1000;
    const pulseActive = nowSec < this.pulseBusyUntil;
    const effectiveActivity: RemoteFriendActivity =
      this.activity === 'idle' && pulseActive ? 'busy' : this.activity;

    // 1) Privacy mode (both cats cover eyes — maximum privacy reassurance!)
    const wantPrivacy = effectiveActivity === 'privacy';
    this.engine.setPrivacyMode(wantPrivacy);
    if (wantPrivacy) {
      this.engine.setThinkingMode(false);
      this.engine.setDuoChoreoPose(null);
      this.animateAmbientProps(dt, false);
      return;
    }

    // 2) AI Thinking mode (native chin-rest thinking pose + 💭)
    const wantAi = effectiveActivity === 'ai';
    this.engine.setThinkingMode(wantAi);
    if (wantAi) {
      this.engine.setDuoChoreoPose(null);
      this.animateAmbientProps(dt, false);
      return;
    }

    this.idleBreathPhase = (this.idleBreathPhase + dt * 1.9) % (Math.PI * 2);

    // Even when simulating "friend busy", play in natural bursts (4.2s active -> 3.0s calm breather)
    // so the cat NEVER kneads or scratches endlessly like a wind-up toy!
    let isBusy = false;
    if (pulseActive) {
      isBusy = true;
    } else if (effectiveActivity === 'busy') {
      this.busyBurstTimer = (this.busyBurstTimer + dt) % 7.2;
      isBusy = this.busyBurstTimer < 4.2;
    } else {
      this.busyBurstTimer = 0;
    }
    this.animateAmbientProps(dt, isBusy);

    if (!isBusy) {
      // Calm, awake zero-keyboard companion sitting: eyes open & blinking naturally, paws tucked neatly!
      const sway = Math.sin(this.idleBreathPhase * 0.5);
      const pose: DuoChoreoPose = {
        active: true,
        squash: this.propMode === 'cushion' ? 0.11 : 0.08,
        headPitch: this.propMode === 'book' ? 0.14 : 0.02,
        headRoll: sway * 0.05,
        headYaw: sway * 0.05,
        gazeX: sway * 0.22,
        gazeY: this.propMode === 'book' ? -0.45 : 0.04,
        squint: false,
        blush: this.propMode === 'cushion' ? 0.18 : 0.06,
        tailSpeedBoost: -0.25,
      };
      this.engine.setDuoChoreoPose(pose);
      this.cushionGroup.scale.set(1, 1, 1);
      return;
    }

    // 3) Friend is actively busy -> Prop-specific zero-keylog companion animation!
    if (this.propMode === 'pure' || this.propMode === 'cushion') {
      // Plan 1: Happy rhythmic kneading ("踩奶")!
      this.actionPhase = (this.actionPhase + dt * 4.8) % (Math.PI * 2);
      const liftL = Math.max(0, Math.sin(this.actionPhase));
      const liftR = Math.max(0, Math.sin(this.actionPhase + Math.PI));
      const pressL = Math.max(0, -Math.sin(this.actionPhase));
      const pressR = Math.max(0, -Math.sin(this.actionPhase + Math.PI));
      const yBase = this.propMode === 'cushion' ? 0.22 : 0.18;

      if (this.propMode === 'cushion') {
        const squish = 1 - Math.max(pressL, pressR) * 0.14;
        this.cushionGroup.scale.set(1 + (1 - squish) * 0.25, squish, 1 + (1 - squish) * 0.25);
      }

      const pose: DuoChoreoPose = {
        active: true,
        shiftX: Math.sin(this.actionPhase) * 0.055,
        hunchZ: 0.06,
        squash: 0.06 + Math.max(pressL, pressR) * 0.05,
        headPitch: 0.08,
        headRoll: Math.sin(this.actionPhase) * 0.11,
        headYaw: Math.sin(this.actionPhase) * 0.06,
        squint: true,
        blush: 0.42,
        leftPawWorld: { x: -0.26, y: yBase + liftL * 0.14 - pressL * 0.04, z: 0.80 },
        rightPawWorld: { x: 0.30, y: yBase + liftR * 0.14 - pressR * 0.04, z: 0.80 },
        tailSpeedBoost: 1.1,
        tailWagBoost: 0.35,
      };
      this.engine.setDuoChoreoPose(pose);
    } else if (this.propMode === 'scratcher') {
      // Plan 2a: Satisfying alternating corrugated cardboard scratching!
      this.actionPhase += dt * 7.6;
      const beat = Math.floor(this.actionPhase / Math.PI);
      const wL = Math.sin(this.actionPhase);
      const wR = Math.sin(this.actionPhase + Math.PI);

      // Paw reaches forward on lift, then drags briskly back along the corrugated top!
      const lReach = 0.5 + 0.5 * wL;
      const rReach = 0.5 + 0.5 * wR;
      const lLift = Math.max(0, Math.cos(this.actionPhase)) * 0.09;
      const rLift = Math.max(0, Math.cos(this.actionPhase + Math.PI)) * 0.09;

      // Subtle scratcher shake & catnip ball wiggle!
      this.scratcherGroup.position.x = Math.sin(this.actionPhase * 2) * 0.012;
      this.scratcherBall.rotation.z = Math.sin(this.actionPhase * 1.5) * 0.35;
      this.scratcherBall.position.x = -0.62 + Math.sin(this.actionPhase * 1.5) * 0.03;

      if (beat !== this.lastScratchBeat) {
        this.lastScratchBeat = beat;
        const side: -1 | 1 = beat % 2 === 0 ? -1 : 1;
        this.audio.playScratch(side);
        if (beat % 2 === 0) {
          this.engine.spawnDuoFx(
            beat % 4 === 0 ? 'sparkle' : 'dust',
            { x: side * 0.22, y: 0.24, z: 0.96 },
            { x: side * 0.16, y: 0.28, z: -0.08 },
            0.14,
            0.38,
          );
        }
      }

      const pose: DuoChoreoPose = {
        active: true,
        shiftX: Math.sin(this.actionPhase) * 0.045,
        hunchZ: 0.12,
        squash: 0.06,
        headPitch: 0.16,
        headRoll: Math.sin(this.actionPhase) * 0.08,
        gazeX: Math.sin(this.actionPhase) * 0.28,
        gazeY: -0.65,
        squint: true,
        blush: 0.30,
        leftPawWorld: { x: -0.25, y: 0.18 + lLift, z: 0.78 + lReach * 0.30 },
        rightPawWorld: { x: 0.29, y: 0.18 + rLift, z: 0.78 + rReach * 0.30 },
        tailSpeedBoost: 1.6,
        tailWagBoost: 0.45,
      };
      this.engine.setDuoChoreoPose(pose);
    } else if (this.propMode === 'cafe') {
      // Plan 2b: Cozy cat-cafe latte companion — paw warming near mug + rhythmic happy head bob!
      this.actionPhase = (this.actionPhase + dt * 3.8) % (Math.PI * 2);
      const bob = Math.sin(this.actionPhase);
      const tap = Math.max(0, Math.sin(this.actionPhase * 2));

      const pose: DuoChoreoPose = {
        active: true,
        hunchZ: 0.05,
        squash: 0.04 + Math.abs(bob) * 0.03,
        headPitch: 0.03 + bob * 0.07,
        headRoll: Math.sin(this.actionPhase * 0.5) * 0.11,
        headYaw: Math.cos(this.actionPhase * 0.5) * 0.08,
        gazeX: Math.sin(this.actionPhase * 0.5) * 0.24,
        gazeY: -0.18,
        happyArc: false,
        squint: true,
        blush: 0.36,
        // Left paw rests warmly beside the latte mug; right paw gently taps rhythm on the desk!
        leftPawWorld: { x: -0.28, y: 0.26 + bob * 0.015, z: 0.88 },
        rightPawWorld: { x: 0.36, y: 0.16 + tap * 0.08, z: 0.86 },
        tailSpeedBoost: 0.9,
        tailWagBoost: 0.30,
      };
      this.engine.setDuoChoreoPose(pose);
    } else if (this.propMode === 'book') {
      // Plan 2c: Study-room focus book — eyes scan lines, then right paw smoothly flips a 3D page!
      this.actionPhase = (this.actionPhase + dt * 2.2) % (Math.PI * 2);
      this.bookFlipTimer -= dt;
      if (this.bookFlipTimer <= 0 && this.bookFlipProgress === 0) {
        this.bookFlipProgress = 0.001;
        this.bookFlipTimer = 2.3 + Math.random() * 0.9;
        this.audio.playPageFlip();
      }
      if (this.bookFlipProgress > 0) {
        this.bookFlipProgress += dt * 1.85;
        if (this.bookFlipProgress >= 1) {
          this.bookFlipProgress = 0;
          this.engine.spawnDuoFx(
            'sparkle',
            { x: -0.18, y: 0.32, z: 0.96 },
            { x: -0.08, y: 0.26, z: 0 },
            0.16,
            0.55,
          );
        }
      }

      const fp = this.bookFlipProgress;
      const flipAngle = fp > 0 ? smoothstep(0, 1, fp) * Math.PI : 0;
      this.flipPivot.rotation.z = flipAngle;
      // Subtle lift as page arches mid-turn
      this.flipPivot.position.y = 0.085 + Math.sin(flipAngle) * 0.025;

      const scanX = Math.sin(this.actionPhase) * 0.42;
      const rightPawTarget =
        fp > 0
          ? {
              x: 0.38 - smoothstep(0, 0.85, fp) * 0.62,
              y: 0.22 + Math.sin(fp * Math.PI) * 0.20,
              z: 0.94,
            }
          : { x: 0.34, y: 0.17, z: 0.88 };

      const pose: DuoChoreoPose = {
        active: true,
        hunchZ: 0.11,
        squash: 0.06,
        headPitch: 0.22 + Math.sin(this.actionPhase * 2) * 0.02,
        headYaw: scanX * 0.22,
        headRoll: -scanX * 0.08,
        gazeX: scanX,
        gazeY: -0.72,
        leftPawWorld: { x: -0.34, y: 0.17, z: 0.88 },
        rightPawWorld: rightPawTarget,
        tailSpeedBoost: 0.4,
      };
      this.engine.setDuoChoreoPose(pose);
    }
  }

  private animateAmbientProps(dt: number, isBusy: boolean): void {
    // Rising steam wisps above the cafe latte cup
    if (this.propMode === 'cafe') {
      const rate = isBusy ? 2.4 : 1.5;
      this.steamPhase = (this.steamPhase + dt * rate) % (Math.PI * 2);
      for (const p of this.steamPuffs) {
        const u = ((this.steamPhase + p.phase) % (Math.PI * 2)) / (Math.PI * 2);
        p.mesh.position.set(
          p.baseX + Math.sin(u * Math.PI * 2) * 0.045,
          0.42 + u * 0.36,
          p.baseZ,
        );
        const sc = 0.65 + u * 0.85;
        p.mesh.scale.setScalar(sc);
        const mat = p.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = Math.sin(u * Math.PI) * (isBusy ? 0.38 : 0.26);
      }
    }
    if (!isBusy && this.propMode === 'scratcher') {
      this.scratcherGroup.position.x *= 0.85;
    }
    if (!isBusy && this.propMode === 'book') {
      this.flipPivot.rotation.z *= 0.82;
    }
  }

  public dispose(): void {
    this.setActive(false);
    this.audio.dispose();
    this.root.traverse((obj: THREE.Object3D) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry?.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (!mat) continue;
          const anyMat = mat as unknown as {
            map?: THREE.Texture | null;
            uniforms?: Record<string, { value?: unknown }>;
          };
          anyMat.map?.dispose?.();
          if (anyMat.uniforms) {
            for (const u of Object.values(anyMat.uniforms)) {
              if (u?.value instanceof THREE.Texture) u.value.dispose();
            }
          }
          mat.dispose();
        }
      }
    });
    this.root.removeFromParent();
  }
}
