import * as THREE from 'three';
import type { KuroCatEngine } from '../catEngine';
import type { KuroCatEngine3D } from '../catEngine3d';

export type CatDeskRenderMode = 'hidden' | 'occluder' | 'visible';

export interface CatAnchorPoint {
  x: number;
  y: number;
}

export interface CatAvatarAnchors {
  crown: CatAnchorPoint;
  frontDesk: CatAnchorPoint;
  leftPaw: CatAnchorPoint;
  rightPaw: CatAnchorPoint;
  besideLeft: CatAnchorPoint;
  besideRight: CatAnchorPoint;
  bounds: { left: number; top: number; width: number; height: number };
}

export type CatPosePreset =
  | 'idle'
  | 'tap_left'
  | 'tap_right'
  | 'cheer'
  | 'wave'
  | 'bow'
  | 'doze'
  | 'surprised'
  | 'purr';

export interface CatRigPort {
  readonly renderMode: '2d' | '3d';
  getAnchors(): CatAvatarAnchors;
  setDeskVisibility(mode: CatDeskRenderMode): void;
  setPoseHint?(preset: CatPosePreset, durationMs?: number): void;
}

interface DeskMeshLike {
  isMesh?: boolean;
  material: THREE.Material | THREE.Material[];
  renderOrder: number;
  userData: Record<string, unknown>;
}

interface DeskGroupLike {
  visible: boolean;
  traverse: (callback: (obj: unknown) => void) => void;
}

interface DeskRigLike {
  desk?: {
    boardGroup?: DeskGroupLike | null;
    mouseGroup?: DeskGroupLike | null;
  } | null;
  wakeRendering?: () => void;
}

const VISIT_ORIG_MAT_KEY = '__visitOrigMat';
const VISIT_ORIG_RO_KEY = '__visitOrigRO';
const VISIT_OCC_MAT_KEY = '__visitOccMat';
const OCCLUDER_RENDER_ORDER = -10;
const FALLBACK_CANVAS_WIDTH = 320;
const FALLBACK_CANVAS_HEIGHT = 240;

const VK_TAP_LEFT = 0x41; // 'A' (left half of keyboard)
const VK_TAP_RIGHT = 0x4c; // 'L' (right half of keyboard)

function isMeshLike(obj: unknown): obj is DeskMeshLike {
  if (!obj || typeof obj !== 'object') return false;
  return obj instanceof THREE.Mesh || (obj as { isMesh?: unknown }).isMesh === true;
}

function getDeskGroups(rig: DeskRigLike): DeskGroupLike[] {
  const out: DeskGroupLike[] = [];
  const board = rig.desk?.boardGroup;
  const mouse = rig.desk?.mouseGroup;
  if (board && typeof board.traverse === 'function') out.push(board);
  if (mouse && typeof mouse.traverse === 'function') out.push(mouse);
  return out;
}

/**
 * Canonical 3D desk visibility / depth-occluder helper shared by Friend Visit
 * host overlays and detached guest windows.
 *
 * - `'hidden'`: hides board & mouse groups completely.
 * - `'occluder'`: swaps desk meshes to a cached colorWrite:false / depthWrite:true
 *   material (`renderOrder = -10`) so paws behind the keyboard occlude accurately
 *   without drawing a duplicate desk.
 * - `'visible'`: restores original materials and render orders.
 */
export function setCatDeskRenderMode(engine: unknown, mode: CatDeskRenderMode): void {
  if (!engine || typeof engine !== 'object') return;
  const rig = engine as DeskRigLike;
  const groups = getDeskGroups(rig);

  for (const grp of groups) {
    if (mode === 'hidden') {
      grp.visible = false;
      continue;
    }
    grp.visible = true;
    const occluder = mode === 'occluder';
    grp.traverse((obj) => {
      if (!isMeshLike(obj)) return;
      if (!obj.userData || typeof obj.userData !== 'object') {
        obj.userData = {};
      }
      if (occluder) {
        if (obj.userData[VISIT_ORIG_MAT_KEY] === undefined) {
          obj.userData[VISIT_ORIG_MAT_KEY] = obj.material;
          obj.userData[VISIT_ORIG_RO_KEY] = obj.renderOrder;
        }
        if (!obj.userData[VISIT_OCC_MAT_KEY]) {
          obj.userData[VISIT_OCC_MAT_KEY] = new THREE.MeshBasicMaterial({
            colorWrite: false,
            depthWrite: true,
            depthTest: true,
          });
        }
        obj.material = obj.userData[VISIT_OCC_MAT_KEY] as THREE.Material;
        obj.renderOrder = OCCLUDER_RENDER_ORDER;
      } else if (obj.userData[VISIT_ORIG_MAT_KEY] !== undefined) {
        obj.material = obj.userData[VISIT_ORIG_MAT_KEY] as THREE.Material | THREE.Material[];
        obj.renderOrder =
          typeof obj.userData[VISIT_ORIG_RO_KEY] === 'number'
            ? (obj.userData[VISIT_ORIG_RO_KEY] as number)
            : 0;
      }
    });
  }

  rig.wakeRendering?.();
}

/**
 * Restores any meshes currently bound to cached occluder materials and disposes
 * every cached `__visitOccMat` instance so teardown leaves zero leaked GPU materials.
 */
export function disposeCatDeskOccluderCache(engine: unknown): void {
  if (!engine || typeof engine !== 'object') return;
  const rig = engine as DeskRigLike;
  const groups = getDeskGroups(rig);

  for (const grp of groups) {
    grp.traverse((obj) => {
      if (!isMeshLike(obj)) return;
      const ud = obj.userData;
      if (!ud || typeof ud !== 'object') return;

      const origMat = ud[VISIT_ORIG_MAT_KEY];
      const occMat = ud[VISIT_OCC_MAT_KEY] as { dispose?: () => void } | undefined;

      if (origMat !== undefined && (occMat === undefined || obj.material === occMat)) {
        obj.material = origMat as THREE.Material | THREE.Material[];
        obj.renderOrder =
          typeof ud[VISIT_ORIG_RO_KEY] === 'number' ? (ud[VISIT_ORIG_RO_KEY] as number) : 0;
      }

      if (occMat && typeof occMat.dispose === 'function') {
        occMat.dispose();
      }

      delete ud[VISIT_OCC_MAT_KEY];
      delete ud[VISIT_ORIG_MAT_KEY];
      delete ud[VISIT_ORIG_RO_KEY];
    });
  }

  rig.wakeRendering?.();
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function resolveCanvasBounds(canvasEl: HTMLCanvasElement): CatAvatarAnchors['bounds'] {
  const rect = typeof canvasEl.getBoundingClientRect === 'function' ? canvasEl.getBoundingClientRect() : null;
  const left = rect && Number.isFinite(rect.left) ? rect.left : 0;
  const top = rect && Number.isFinite(rect.top) ? rect.top : 0;
  const rawW =
    rect && Number.isFinite(rect.width) && rect.width > 1
      ? rect.width
      : canvasEl.clientWidth > 1
        ? canvasEl.clientWidth
        : canvasEl.width > 1
          ? canvasEl.width
          : FALLBACK_CANVAS_WIDTH;
  const rawH =
    rect && Number.isFinite(rect.height) && rect.height > 1
      ? rect.height
      : canvasEl.clientHeight > 1
        ? canvasEl.clientHeight
        : canvasEl.height > 1
          ? canvasEl.height
          : FALLBACK_CANVAS_HEIGHT;
  return { left, top, width: rawW, height: rawH };
}

function buildBaselineAnchors(bounds: CatAvatarAnchors['bounds']): CatAvatarAnchors {
  const { left, top, width: w, height: h } = bounds;
  return {
    crown: { x: left + w * 0.5, y: top + h * 0.22 },
    frontDesk: { x: left + w * 0.5, y: top + h * 0.78 },
    leftPaw: { x: left + w * 0.36, y: top + h * 0.72 },
    rightPaw: { x: left + w * 0.64, y: top + h * 0.72 },
    besideLeft: { x: left + w * 0.14, y: top + h * 0.58 },
    besideRight: { x: left + w * 0.86, y: top + h * 0.58 },
    bounds: { left, top, width: w, height: h },
  };
}

function triggerSyntheticTap(
  engine: { onKeyDown?: (vk: number, repeat?: boolean, fromDirectClick?: boolean, synthetic?: boolean) => void; onKeyUp?: (vk: number) => void },
  vk: number,
  durationMs?: number,
): void {
  if (typeof engine.onKeyDown !== 'function') return;
  const holdMs =
    typeof durationMs === 'number' && Number.isFinite(durationMs)
      ? clamp(durationMs, 40, 600)
      : 120;
  engine.onKeyDown(vk, false, false, true);
  if (typeof engine.onKeyUp === 'function') {
    globalThis.setTimeout(() => {
      try {
        engine.onKeyUp?.(vk);
      } catch {
        // ignore if engine was disposed before key release
      }
    }, holdMs);
  }
}

export function createCatRigPort3D(engine: KuroCatEngine3D, canvasEl: HTMLCanvasElement): CatRigPort {
  return {
    renderMode: '3d',

    getAnchors(): CatAvatarAnchors {
      const bounds = resolveCanvasBounds(canvasEl);
      const anchors = buildBaselineAnchors(bounds);
      try {
        const markers = engine.getHitZoneScreenMarkers?.();
        const head = Array.isArray(markers) ? markers.find((m) => m.zone === 'head') : undefined;
        if (head && Number.isFinite(head.x) && Number.isFinite(head.y)) {
          anchors.crown = {
            x: bounds.left + clamp(head.x, 0, bounds.width),
            y: bounds.top + clamp(head.y - bounds.height * 0.05, 0, bounds.height),
          };
        }
      } catch {
        // fall back cleanly to proportional canvas bounds
      }
      return anchors;
    },

    setDeskVisibility(mode: CatDeskRenderMode): void {
      setCatDeskRenderMode(engine, mode);
    },

    setPoseHint(preset: CatPosePreset, durationMs?: number): void {
      const durSec =
        typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
          ? durationMs / 1000
          : undefined;
      switch (preset) {
        case 'idle':
          engine.triggerWakeDemo?.();
          break;
        case 'tap_left':
          triggerSyntheticTap(engine, VK_TAP_LEFT, durationMs);
          break;
        case 'tap_right':
          triggerSyntheticTap(engine, VK_TAP_RIGHT, durationMs);
          break;
        case 'cheer':
          engine.triggerCheerDemo?.();
          break;
        case 'wave':
          engine.triggerWaveDemo?.();
          break;
        case 'bow':
          engine.triggerSlowBlinkDemo?.();
          break;
        case 'doze':
          engine.triggerDozeDemo?.();
          break;
        case 'surprised':
          engine.triggerCuriousDemo?.(durSec ?? 2.2);
          break;
        case 'purr':
          engine.triggerSoftPurr?.(durSec ?? 1.8);
          break;
      }
    },
  };
}

export function createCatRigPort2D(engine: KuroCatEngine, canvasEl: HTMLCanvasElement): CatRigPort {
  return {
    renderMode: '2d',

    getAnchors(): CatAvatarAnchors {
      const bounds = resolveCanvasBounds(canvasEl);
      const anchors = buildBaselineAnchors(bounds);
      try {
        const zones = engine.getCatHitZonesLogical?.();
        const xform = engine.getLogicalViewportTransform?.();
        if (
          zones?.head &&
          xform &&
          Number.isFinite(xform.dpr) &&
          xform.dpr > 0 &&
          Number.isFinite(xform.uniformScale) &&
          xform.uniformScale > 0
        ) {
          const headX = (xform.offsetX + zones.head.x * xform.uniformScale) / xform.dpr;
          const headTopY =
            (xform.offsetY + (zones.head.y - zones.head.ry * 0.85) * xform.uniformScale) / xform.dpr;
          if (Number.isFinite(headX) && Number.isFinite(headTopY)) {
            anchors.crown = {
              x: bounds.left + clamp(headX, 0, bounds.width),
              y: bounds.top + clamp(headTopY, 0, bounds.height),
            };
          }
        }
      } catch {
        // keep baseline crown anchor
      }
      try {
        const kb = engine.getKeyboardClientBounds?.();
        if (
          kb &&
          Number.isFinite(kb.left) &&
          Number.isFinite(kb.top) &&
          Number.isFinite(kb.width) &&
          Number.isFinite(kb.height) &&
          kb.width > 2 &&
          kb.height > 2
        ) {
          const kbCenterX = clamp(kb.left + kb.width * 0.5, bounds.left, bounds.left + bounds.width);
          const kbCenterY = clamp(kb.top + kb.height * 0.45, bounds.top, bounds.top + bounds.height);
          anchors.frontDesk = { x: kbCenterX, y: kbCenterY };
          anchors.leftPaw = {
            x: clamp(kb.left + kb.width * 0.28, bounds.left, bounds.left + bounds.width),
            y: clamp(kb.top + kb.height * 0.32, bounds.top, bounds.top + bounds.height),
          };
          anchors.rightPaw = {
            x: clamp(kb.left + kb.width * 0.72, bounds.left, bounds.left + bounds.width),
            y: clamp(kb.top + kb.height * 0.32, bounds.top, bounds.top + bounds.height),
          };
        }
      } catch {
        // keep baseline desk/paw anchors
      }
      return anchors;
    },

    setDeskVisibility(mode: CatDeskRenderMode): void {
      // 2D canvas has no depth-only occluder pass, so both 'hidden' and 'occluder'
      // suppress visible desk peripherals while 'visible' restores them.
      engine.setDeskPeripheralsHidden?.(mode !== 'visible');
    },

    setPoseHint(preset: CatPosePreset, durationMs?: number): void {
      const durMs =
        typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
          ? durationMs
          : undefined;
      switch (preset) {
        case 'idle':
          engine.triggerWakeDemo?.();
          break;
        case 'tap_left':
          triggerSyntheticTap(engine, VK_TAP_LEFT, durationMs);
          break;
        case 'tap_right':
          triggerSyntheticTap(engine, VK_TAP_RIGHT, durationMs);
          break;
        case 'cheer':
          engine.triggerCheerDemo?.();
          break;
        case 'wave':
          engine.triggerWaveDemo?.();
          break;
        case 'bow':
          engine.triggerSlowBlinkDemo?.();
          break;
        case 'doze':
          engine.triggerDozeDemo?.();
          break;
        case 'surprised':
          engine.triggerCuriousDemo?.(durMs ?? 2200);
          break;
        case 'purr':
          engine.triggerSoftPurr?.(durMs ?? 1800);
          break;
      }
    },
  };
}
