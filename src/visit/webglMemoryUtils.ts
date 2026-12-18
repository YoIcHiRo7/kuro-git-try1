import * as THREE from 'three';

/**
 * Caps WebGL pixel ratio on secondary desktop co-op stages (<= 1.5x), saving 44%–75%
 * GPU framebuffer VRAM on 150%–200% DPI monitors with crisp visual fidelity.
 */
export function getCoopCanvasDpr(maxCap = 1.5): number {
  const raw = typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio)
    ? window.devicePixelRatio
    : 1;
  return Math.max(1, Math.min(raw, maxCap));
}

const TEXTURE_MATERIAL_KEYS = [
  'map',
  'alphaMap',
  'aoMap',
  'bumpMap',
  'emissiveMap',
  'envMap',
  'lightMap',
  'metalnessMap',
  'normalMap',
  'roughnessMap',
  'specularMap',
] as const;

function disposeMaterialDeep(mat: THREE.Material, seenTex: Set<THREE.Texture>): void {
  const rec = mat as unknown as Record<string, unknown>;
  for (const key of TEXTURE_MATERIAL_KEYS) {
    const val = rec[key];
    if (val instanceof THREE.Texture && !seenTex.has(val)) {
      seenTex.add(val);
      try {
        val.dispose();
      } catch {
        // ignore double-dispose
      }
    }
  }
  const uniforms = rec.uniforms as Record<string, { value?: unknown }> | undefined;
  if (uniforms && typeof uniforms === 'object') {
    for (const u of Object.values(uniforms)) {
      const val = u?.value;
      if (val instanceof THREE.Texture && !seenTex.has(val)) {
        seenTex.add(val);
        try {
          val.dispose();
        } catch {
          // ignore
        }
      }
    }
  }
  try {
    mat.dispose();
  } catch {
    // ignore
  }
}

/**
 * Recursively disposes all geometries, materials, and attached textures inside a Three.js scene/group
 * so GPU buffers are freed immediately on unmount instead of waiting for GC.
 */
export function disposeThreeTreeDeep(root: THREE.Object3D | null | undefined): void {
  if (!root) return;
  const seenGeo = new Set<THREE.BufferGeometry>();
  const seenMat = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const anyObj = obj as unknown as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (anyObj.geometry && !seenGeo.has(anyObj.geometry)) {
      seenGeo.add(anyObj.geometry);
      try {
        anyObj.geometry.dispose();
      } catch {
        // ignore
      }
    }
    const mat = anyObj.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        if (m && !seenMat.has(m)) {
          seenMat.add(m);
          disposeMaterialDeep(m, seenTex);
        }
      }
    } else if (mat && !seenMat.has(mat)) {
      seenMat.add(mat);
      disposeMaterialDeep(mat, seenTex);
    }
  });
}

/**
 * Fully tears down a Three.js WebGLRenderer, forces context loss so WebView2/Chromium
 * immediately releases GPU swapchains & VRAM, and collapses the backing `<canvas>` to 0×0.
 */
export function destroyWebGLRenderer(
  renderer: THREE.WebGLRenderer | null | undefined,
  canvas?: HTMLCanvasElement | null,
  scene?: THREE.Object3D | null,
): void {
  if (scene) {
    disposeThreeTreeDeep(scene);
  }
  if (renderer) {
    try {
      renderer.renderLists?.dispose();
    } catch {
      // ignore
    }
    try {
      renderer.dispose();
    } catch {
      // ignore
    }
    try {
      renderer.forceContextLoss();
    } catch {
      // ignore
    }
  }
  const el = canvas ?? renderer?.domElement ?? null;
  if (el) {
    try {
      el.width = 0;
      el.height = 0;
    } catch {
      // ignore
    }
  }
}
