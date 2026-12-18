import * as THREE from 'three';
import {
  buildKissingGourami3D,
  buildKissingGouramiPair3D,
  buildSunfish3D,
  buildSushiBoat3D,
  buildTwinJellyfish3D,
  buildYinYangKoi3D,
  type SplitPair3DInstance,
} from './coopFishModelsA';
import {
  buildDuplexHermitCrab3D,
  buildStarlightWhale3D,
  buildTwinElectricEel3D,
  buildTwinSeadragon3D,
  buildTwinSeadragonPair3D,
} from './coopFishModelsB';
import type { CoopCatch3DInstance } from './coopFishProcedural';

const INIT_RENDER_W = 384;
const INIT_RENDER_H = 288;
const MAX_SPRITE_W = 320;
const MAX_SPRITE_H = 260;
const MIN_SPRITE_DIM = 48;
const FRAME_PADDING = 1.14;
const CHUNK_BUDGET_MS = 14;

type BakeState = 'idle' | 'baking' | 'ready' | 'failed';

interface SingleBakeJob {
  kind: 'single';
  key: string;
  rotX: number;
  rotY: number;
  build: () => CoopCatch3DInstance;
  settle: (inst: CoopCatch3DInstance) => void;
}

interface PairBakeJob {
  kind: 'pair';
  keyA: string;
  keyB: string;
  rotX: number;
  rotY: number;
  build: () => SplitPair3DInstance;
  settle: (inst: SplitPair3DInstance) => void;
}

type BakeJob = SingleBakeJob | PairBakeJob;

const BAKE_JOBS: readonly BakeJob[] = [
  // Standard co-op fish (matching 2D aquariumEngine native orientation: swimmers face -X left, bottom/jelly face +Z front)
  {
    kind: 'single',
    key: 'yin_yang_koi',
    rotX: 0.08,
    rotY: 0.22,
    build: buildYinYangKoi3D,
    settle: (inst) => inst.animateAquarium(0.9, 0.5, 0, 0),
  },
  {
    kind: 'single',
    key: 'twin_jellyfish',
    rotX: 0.08,
    rotY: 0.08,
    build: buildTwinJellyfish3D,
    settle: (inst) => inst.animateAquarium(0.6, 0.4, 0, 0),
  },
  {
    kind: 'single',
    key: 'sunfish',
    rotX: 0.05,
    rotY: 0.20,
    build: buildSunfish3D,
    settle: (inst) => inst.animateAquarium(0.8, 0.4, 0, 0),
  },
  {
    kind: 'single',
    key: 'sushi_boat',
    rotX: 0.32,
    rotY: 0.26,
    build: buildSushiBoat3D,
    settle: (inst) => inst.animateAquarium(0.5, 0.3, 0, 0),
  },
  {
    kind: 'single',
    key: 'twin_electric_eel',
    rotX: 0.10,
    rotY: 0.18,
    build: buildTwinElectricEel3D,
    settle: (inst) => inst.animateAquarium(0.7, 0.4, 0, 0),
  },
  {
    kind: 'single',
    key: 'duplex_hermit_crab',
    rotX: 0.14,
    rotY: 0.10,
    build: buildDuplexHermitCrab3D,
    settle: (inst) => inst.animateAquarium(0.4, 0.2, 0, 0, 0, 1),
  },
  {
    kind: 'single',
    key: 'starlight_whale',
    rotX: 0.10,
    rotY: 0.22,
    build: buildStarlightWhale3D,
    settle: (inst) => inst.animateAquarium(0.8, 0.4, 0, 0),
  },
  {
    kind: 'single',
    key: 'kissing_gourami',
    rotX: 0.06,
    rotY: 0.08,
    build: buildKissingGourami3D,
    settle: (inst) => inst.animateAquarium(0.7, Math.PI * 0.25, 0, 0),
  },
  {
    kind: 'single',
    key: 'twin_seadragon',
    rotX: 0.05,
    rotY: 0.08,
    build: buildTwinSeadragon3D,
    settle: (inst) => inst.animateAquarium(0.8, 0.4, 0, 0),
  },
  // Split-pair single partners (natively face +X right for 2D aquariumEngine isRightNative = true)
  {
    kind: 'pair',
    keyA: 'kissing_gourami:a',
    keyB: 'kissing_gourami:b',
    rotX: 0.06,
    rotY: -0.18,
    build: buildKissingGouramiPair3D,
    settle: (inst) => inst.animatePair(0.7, 0.4, 0, 0, 0),
  },
  {
    kind: 'pair',
    keyA: 'twin_seadragon:a',
    keyB: 'twin_seadragon:b',
    rotX: 0.04,
    rotY: -0.18,
    build: buildTwinSeadragonPair3D,
    settle: (inst) => inst.animatePair(0.8, 0.4, 0, 0, 0),
  },
];

const studioCache = new Map<string, HTMLCanvasElement>();
const readyCallbacks: Array<() => void> = [];
let bakeState: BakeState = 'idle';

function computeVisibleBounds(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const vertex = new THREE.Vector3();

  root.traverseVisible((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const pos = obj.geometry?.getAttribute('position');
    if (!pos) return;
    const count = pos.count;
    for (let i = 0; i < count; i += 1) {
      vertex.fromBufferAttribute(pos, i).applyMatrix4(obj.matrixWorld);
      box.expandByPoint(vertex);
    }
  });

  return box;
}

function disposeObject3D(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    if (
      !(
        obj instanceof THREE.Mesh ||
        obj instanceof THREE.Line ||
        obj instanceof THREE.Points ||
        obj instanceof THREE.Sprite
      )
    ) {
      return;
    }
    if (obj.geometry) {
      geometries.add(obj.geometry);
    }
    const matList = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of matList) {
      if (!mat) continue;
      materials.add(mat);
      for (const val of Object.values(mat)) {
        if (val instanceof THREE.Texture) {
          textures.add(val);
        }
      }
      if (mat instanceof THREE.ShaderMaterial && mat.uniforms) {
        for (const uniform of Object.values(mat.uniforms)) {
          if (uniform?.value instanceof THREE.Texture) {
            textures.add(uniform.value);
          }
        }
      }
    }
  });

  for (const tex of textures) tex.dispose();
  for (const mat of materials) mat.dispose();
  for (const geo of geometries) geo.dispose();
}

function captureObjectToCanvas(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.OrthographicCamera,
  object: THREE.Object3D,
  rotX: number,
  rotY: number,
): HTMLCanvasElement | null {
  const pivot = new THREE.Group();
  pivot.rotation.order = 'YXZ';
  pivot.rotation.set(rotX, rotY, 0);
  pivot.add(object);
  scene.add(pivot);

  try {
    const box = computeVisibleBounds(pivot);
    if (box.isEmpty()) return null;

    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    pivot.position.set(-center.x, -center.y, -center.z);
    pivot.updateMatrixWorld(true);

    const boxW = Math.max(1e-4, size.x);
    const boxH = Math.max(1e-4, size.y);
    const boxD = Math.max(0.05, size.z);
    const aspect = Math.max(0.25, Math.min(4.0, boxW / boxH));

    let outW: number;
    let outH: number;
    if (aspect >= MAX_SPRITE_W / MAX_SPRITE_H) {
      outW = MAX_SPRITE_W;
      outH = Math.max(MIN_SPRITE_DIM, Math.round(MAX_SPRITE_W / aspect));
    } else {
      outH = MAX_SPRITE_H;
      outW = Math.max(MIN_SPRITE_DIM, Math.round(MAX_SPRITE_H * aspect));
    }

    const padW = boxW * FRAME_PADDING;
    const padH = boxH * FRAME_PADDING;
    const outAspect = outW / outH;
    let frustumW = padW;
    let frustumH = padH;
    if (frustumW / frustumH < outAspect) {
      frustumW = frustumH * outAspect;
    } else {
      frustumH = frustumW / outAspect;
    }

    camera.left = -frustumW * 0.5;
    camera.right = frustumW * 0.5;
    camera.top = frustumH * 0.5;
    camera.bottom = -frustumH * 0.5;
    camera.near = 0.1;
    camera.far = boxD * 4 + 12;
    camera.position.set(0, 0, boxD * 2 + 4);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();

    renderer.setSize(outW, outH, false);
    renderer.clear(true, true, true);
    renderer.render(scene, camera);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(renderer.domElement, 0, 0, outW, outH);
    return outCanvas;
  } finally {
    scene.remove(pivot);
    pivot.remove(object);
  }
}

function scheduleNextChunk(fn: () => void): void {
  if (
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function' &&
    typeof document !== 'undefined' &&
    !document.hidden
  ) {
    window.requestAnimationFrame(() => fn());
  } else {
    setTimeout(fn, 0);
  }
}

function flushReadyCallbacks(): void {
  const callbacks = readyCallbacks.splice(0, readyCallbacks.length);
  for (const cb of callbacks) {
    try {
      cb();
    } catch {
      // ignore consumer callback errors
    }
  }
}

function releaseStudioRenderer(renderer: THREE.WebGLRenderer | null, scene: THREE.Scene | null): void {
  if (scene) {
    scene.traverse((obj) => {
      if (obj instanceof THREE.Light && typeof obj.dispose === 'function') {
        obj.dispose();
      }
    });
    scene.clear();
  }
  if (!renderer) return;
  try {
    renderer.renderLists?.dispose();
  } catch {
    // ignore
  }
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  try {
    gl = renderer.getContext();
  } catch {
    gl = null;
  }
  try {
    renderer.dispose();
  } catch {
    // ignore
  }
  try {
    if (!gl || !gl.isContextLost()) {
      renderer.forceContextLoss();
    }
  } catch {
    // ignore
  }
}

function startStudioBake(): void {
  const initStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.OrthographicCamera | null = null;

  try {
    try {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: true,
        preserveDrawingBuffer: true,
        powerPreference: 'low-power',
      });
    } catch {
      renderer = new THREE.WebGLRenderer({
        alpha: true,
        antialias: false,
        preserveDrawingBuffer: true,
        powerPreference: 'low-power',
      });
    }
    const gl = renderer.getContext();
    if (!gl || gl.isContextLost()) {
      throw new Error('WebGL context unavailable for co-op sprite studio');
    }

    renderer.setPixelRatio(1);
    renderer.setSize(INIT_RENDER_W, INIT_RENDER_H, false);
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;

    scene = new THREE.Scene();
    const hemi = new THREE.HemisphereLight(0xfaffff, 0x267d96, 1.85);
    const key = new THREE.DirectionalLight(0xfff4dd, 2.35);
    key.position.set(3.5, 5.2, 5.5);
    const rim = new THREE.DirectionalLight(0x88f0ff, 1.35);
    rim.position.set(-3.8, 2.6, -4.2);
    const fill = new THREE.DirectionalLight(0xfff0f8, 0.55);
    fill.position.set(0, -1.5, 4.5);
    scene.add(hemi, key, rim, fill);

    camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  } catch {
    releaseStudioRenderer(renderer, scene);
    bakeState = 'failed';
    readyCallbacks.length = 0;
    return;
  }

  let jobIndex = 0;

  const runChunk = (chunkStartMs?: number) => {
    if (!renderer || !scene || !camera) {
      bakeState = 'failed';
      readyCallbacks.length = 0;
      return;
    }

    const startMs =
      chunkStartMs ?? (typeof performance !== 'undefined' ? performance.now() : Date.now());

    try {
      while (jobIndex < BAKE_JOBS.length) {
        if (renderer.getContext().isContextLost()) {
          throw new Error('WebGL context lost during co-op sprite bake');
        }
        const job = BAKE_JOBS[jobIndex];
        jobIndex += 1;

        if (job.kind === 'single') {
          const inst = job.build();
          try {
            job.settle(inst);
            const canvas = captureObjectToCanvas(
              renderer,
              scene,
              camera,
              inst.group,
              job.rotX,
              job.rotY,
            );
            if (canvas) {
              studioCache.set(job.key, canvas);
            }
          } finally {
            disposeObject3D(inst.group);
          }
        } else {
          const pair = job.build();
          try {
            job.settle(pair);
            const canvasA = captureObjectToCanvas(
              renderer,
              scene,
              camera,
              pair.partnerA,
              job.rotX,
              job.rotY,
            );
            if (canvasA) {
              studioCache.set(job.keyA, canvasA);
            }
            const canvasB = captureObjectToCanvas(
              renderer,
              scene,
              camera,
              pair.partnerB,
              job.rotX,
              job.rotY,
            );
            if (canvasB) {
              studioCache.set(job.keyB, canvasB);
            }
          } finally {
            disposeObject3D(pair.partnerA);
            disposeObject3D(pair.partnerB);
            disposeObject3D(pair.fx);
          }
        }

        const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (nowMs - startMs >= CHUNK_BUDGET_MS && jobIndex < BAKE_JOBS.length) {
          scheduleNextChunk(() => runChunk());
          return;
        }
      }

      releaseStudioRenderer(renderer, scene);
      renderer = null;
      scene = null;
      camera = null;

      bakeState = studioCache.size > 0 ? 'ready' : 'failed';
      if (bakeState === 'ready') {
        flushReadyCallbacks();
      } else {
        readyCallbacks.length = 0;
      }
    } catch {
      releaseStudioRenderer(renderer, scene);
      renderer = null;
      scene = null;
      camera = null;
      bakeState = studioCache.size > 0 ? 'ready' : 'failed';
      if (bakeState === 'ready') {
        flushReadyCallbacks();
      } else {
        readyCallbacks.length = 0;
      }
    }
  };

  runChunk(initStartMs);
}

/**
 * Lazily bakes all 13 studio-lit 3D co-op fish & split-partner sprites into cached transparent
 * 2D canvases using a single temporary WebGLRenderer, then immediately disposes all GPU resources.
 */
export function ensureStudioCoopSprites(onReady?: () => void): void {
  if (bakeState === 'ready') {
    if (onReady) {
      try {
        onReady();
      } catch {
        // ignore consumer callback errors
      }
    }
    return;
  }
  if (bakeState === 'failed') return;

  if (onReady) {
    readyCallbacks.push(onReady);
  }
  if (bakeState === 'baking') return;

  if (typeof document === 'undefined' || typeof window === 'undefined') {
    bakeState = 'failed';
    readyCallbacks.length = 0;
    return;
  }

  bakeState = 'baking';
  scheduleNextChunk(startStudioBake);
}

/**
 * Returns the cached studio-lit 2D sprite canvas for a co-op species key (`'yin_yang_koi'`,
 * `'sunfish'`, `'kissing_gourami:a'`, `'twin_seadragon:b'`, etc.), or `null` if not baked yet.
 */
export function getStudioCoopCanvas(key: string): HTMLCanvasElement | null {
  return studioCache.get(key) ?? null;
}
