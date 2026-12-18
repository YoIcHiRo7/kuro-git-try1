import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Character3DAdapter, Character3DFrameState } from './customCharacterTypes';
import {
  CharacterSpaceBoneRotator,
  createScopedAnimeLights,
  disposeGlbObject,
  loadGlbModel,
  TwoBoneIKSolver,
  type ArmChainRig,
  type GlbHumanoidRig,
  type ScopedAnimeLights,
} from './glbCharacter3d';
import type {
  Glb3DSpec,
  Procedural3DSpec,
  ProceduralMount,
  ProceduralShape,
} from './wardrobeTypes';

export type PlazaCharacter3DInput =
  | { kind: 'procedural_3d'; id: string; procedural3d: Procedural3DSpec }
  | { kind: 'glb_3d'; id: string; glb3d: Glb3DSpec };

const DEFAULT_MOUNT_PIVOTS: Record<ProceduralMount, [number, number, number]> = {
  body: [0, 0, 0],
  head: [0, 1.05, 0],
  leftArm: [-0.45, 0.72, 0.1],
  rightArm: [0.45, 0.72, 0.1],
  tail: [0, 0.45, -0.4],
  prop: [0, 0, 0],
};

const IDENTITY_QUAT = new THREE.Quaternion();

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function approach(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt);
}

function createPrimitiveGeometry(shape: ProceduralShape): THREE.BufferGeometry {
  switch (shape) {
    case 'sphere':
    case 'ellipsoid':
      return new THREE.SphereGeometry(1, 24, 18);
    case 'box':
      return new THREE.BoxGeometry(1, 1, 1);
    case 'roundedBox':
      return new RoundedBoxGeometry(1, 1, 1, 4, 0.16);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 22);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, 22);
    case 'torus':
      return new THREE.TorusGeometry(0.5, 0.16, 14, 28);
    case 'capsule':
      return new THREE.CapsuleGeometry(0.35, 0.45, 8, 16);
    default:
      return new THREE.SphereGeometry(1, 20, 14);
  }
}

function getLocalHalfExtents(shape: ProceduralShape, scale: [number, number, number]): [number, number, number] {
  const [sx, sy, sz] = scale;
  if (shape === 'sphere' || shape === 'ellipsoid') return [sx, sy, sz];
  if (shape === 'capsule') return [sx * 0.35, sy * 0.575, sz * 0.35];
  if (shape === 'torus') return [sx * 0.66, sy * 0.66, sz * 0.16];
  return [sx * 0.5, sy * 0.5, sz * 0.5];
}

function resolvePrimitiveTransform(
  prim: Procedural3DSpec['primitives'][number],
): { pos: [number, number, number]; rot?: [number, number, number]; scale: [number, number, number] } {
  if (Array.isArray(prim.from) && prim.from.length === 3 && Array.isArray(prim.to) && prim.to.length === 3) {
    const ax = Number(prim.from[0]) || 0;
    const ay = Number(prim.from[1]) || 0;
    const az = Number(prim.from[2]) || 0;
    const bx = Number(prim.to[0]) || 0;
    const by = Number(prim.to[1]) || 0;
    const bz = Number(prim.to[2]) || 0;
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.max(0.02, Math.hypot(dx, dy, dz));
    const ux = dx / len;
    const uy = dy / len;
    const uz = dz / len;
    const r = clampNum(typeof prim.radius === 'number' ? prim.radius : 0.085, 0.015, 0.6);
    const rz = -Math.asin(clampNum(ux, -1, 1));
    const rx = Math.atan2(uz, uy);
    let sx: number;
    let sy: number;
    let sz: number;
    if (prim.shape === 'cylinder') {
      sx = r * 2;
      sz = r * 2;
      sy = len;
    } else if (prim.shape === 'ellipsoid' || prim.shape === 'sphere') {
      sx = r;
      sz = r;
      sy = len * 0.5 + r * 0.65;
    } else {
      sx = r / 0.35;
      sz = r / 0.35;
      sy = (len + r * 1.3) / 1.15;
    }
    return {
      pos: [(ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5],
      rot: [rx, 0, rz],
      scale: [clampNum(sx, 0.02, 4), clampNum(sy, 0.02, 4), clampNum(sz, 0.02, 4)],
    };
  }
  const pos = prim.pos || [0, 0, 0];
  const sc = prim.scale || [0.3, 0.3, 0.3];
  return {
    pos: [Number(pos[0]) || 0, Number(pos[1]) || 0, Number(pos[2]) || 0],
    rot: prim.rot
      ? [Number(prim.rot[0]) || 0, Number(prim.rot[1]) || 0, Number(prim.rot[2]) || 0]
      : undefined,
    scale: [
      clampNum(Number(sc[0]) || 0.3, 0.01, 4),
      clampNum(Number(sc[1]) || 0.3, 0.01, 4),
      clampNum(Number(sc[2]) || 0.3, 0.01, 4),
    ],
  };
}

function pointToBoxesDistance(pt: THREE.Vector3, boxes: THREE.Box3[]): number {
  if (boxes.length === 0) return 0;
  let best = Infinity;
  for (let i = 0; i < boxes.length; i++) {
    const d = boxes[i].distanceToPoint(pt);
    if (d < best) best = d;
    if (best === 0) return 0;
  }
  return best;
}

function parseHexColor(hex: string | undefined, fallback: number): THREE.Color {
  try {
    return new THREE.Color(hex || fallback);
  } catch {
    return new THREE.Color(fallback);
  }
}

/**
 * Desktop Three.js adapter for Skin Plaza `kind: "procedural_3d"` characters.
 * Auto-locks true anatomical neck/shoulder/tail pivots and drives zero-detachment
 * shoulder rotations across typing, left-hand mouse grip, and AI thinking poses.
 */
export class PlazaProcedural3DAdapter implements Character3DAdapter {
  public readonly id: string;
  public readonly root = new THREE.Group();

  private readonly lights: ScopedAnimeLights;
  private readonly charGroup = new THREE.Group();
  private readonly mounts: Record<ProceduralMount, THREE.Group>;
  private readonly pivots: Record<ProceduralMount, THREE.Vector3>;
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];

  private visible = false;
  private disposed = false;

  // Measured rest hand-tip & arm vector in charGroup space (for zero-detachment aim mouse reach)
  private readonly leftRestTip = new THREE.Vector3(-0.42, 0.36, 0.68);
  private readonly restLeftArmDir = new THREE.Vector3(0, -0.5, 0.866).normalize();
  private restLeftArmLen = 0.58;

  // Strictly phase-accumulated clocks (zero elapsed * dynamicFreq glitches)
  private breathPhase = 0;
  private tailPhase = 0;
  private leftTap = 0;
  private rightTap = 0;
  private leftKickUntil = 0;
  private rightKickUntil = 0;
  private boopBounce = 0;

  // Smooth mouse-grip & key-tracking states
  private mouseBlend = 0;
  private mousePress = 0;
  private mouseTargetLocal = new THREE.Vector3(-1.26, 0.14, 0.7);
  private leftKeyYaw = 0;
  private rightKeyYaw = 0;
  private thinkAmt = 0;

  private readonly tmpLocal = new THREE.Vector3();
  private readonly tmpAimVec = new THREE.Vector3();
  private readonly tmpAimDir = new THREE.Vector3();
  private readonly tmpTypeQuat = new THREE.Quaternion();
  private readonly tmpMouseQuat = new THREE.Quaternion();
  private readonly tmpPressQuat = new THREE.Quaternion();
  private readonly tmpThinkQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();

  constructor(id: string, spec: Procedural3DSpec) {
    this.id = id;
    this.root.name = `PlazaProcedural3D_${id}`;
    this.root.visible = false;

    this.lights = createScopedAnimeLights(1.05);
    this.lights.setEnabled(false);
    this.root.add(this.lights.group);
    this.root.add(this.charGroup);

    type StagedPrim = {
      mount: ProceduralMount;
      mesh: THREE.Mesh;
      pos: THREE.Vector3;
      box: THREE.Box3;
      anchors: THREE.Vector3[];
    };

    const geoCache = new Map<ProceduralShape, THREE.BufferGeometry>();
    const staged: StagedPrim[] = [];

    for (const prim of (spec.primitives || []).slice(0, 128)) {
      const mountKey: ProceduralMount =
        prim.mount && DEFAULT_MOUNT_PIVOTS[prim.mount] ? prim.mount : 'body';
      const tf = resolvePrimitiveTransform(prim);
      let geo = geoCache.get(prim.shape);
      if (!geo) {
        geo = createPrimitiveGeometry(prim.shape);
        geo.computeBoundingBox();
        geoCache.set(prim.shape, geo);
        this.geometries.push(geo);
      }
      const color = parseHexColor(prim.color, 0xffd94a);
      const emissive = prim.emissive
        ? parseHexColor(prim.emissive, 0x000000)
        : color.clone().multiplyScalar(0.16);
      const mat = new THREE.MeshStandardMaterial({
        color,
        emissive,
        emissiveIntensity: prim.emissive ? 0.85 : 0.32,
        roughness: typeof prim.roughness === 'number' ? clampNum(prim.roughness, 0.05, 1) : 0.7,
        metalness: 0.05,
      });
      this.materials.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(tf.pos[0], tf.pos[1], tf.pos[2]);
      if (tf.rot) mesh.rotation.set(tf.rot[0], tf.rot[1], tf.rot[2]);
      mesh.scale.set(tf.scale[0], tf.scale[1], tf.scale[2]);
      mesh.updateMatrix();

      const box = new THREE.Box3();
      if (geo.boundingBox) box.copy(geo.boundingBox).applyMatrix4(mesh.matrix);

      const posVec = new THREE.Vector3(tf.pos[0], tf.pos[1], tf.pos[2]);
      const anchors: THREE.Vector3[] = [posVec.clone()];
      const [hx, hy, hz] = getLocalHalfExtents(prim.shape, tf.scale);
      const maxH = Math.max(hx, hy, hz);
      const minH = Math.min(hx, hy, hz);
      if (maxH > minH * 1.18) {
        const inset = Math.min(minH * 0.75, maxH * 0.35);
        const span = Math.max(0.01, maxH - inset);
        const axis =
          hy >= hx && hy >= hz
            ? new THREE.Vector3(0, span, 0)
            : hx >= hz
              ? new THREE.Vector3(span, 0, 0)
              : new THREE.Vector3(0, 0, span);
        axis.applyQuaternion(mesh.quaternion);
        anchors.push(posVec.clone().add(axis), posVec.clone().sub(axis));
      }

      staged.push({ mount: mountKey, mesh, pos: posVec, box, anchors });
    }

    const pivots: Record<ProceduralMount, THREE.Vector3> = {
      body: new THREE.Vector3(...DEFAULT_MOUNT_PIVOTS.body),
      head: new THREE.Vector3(...DEFAULT_MOUNT_PIVOTS.head),
      leftArm: new THREE.Vector3(...DEFAULT_MOUNT_PIVOTS.leftArm),
      rightArm: new THREE.Vector3(...DEFAULT_MOUNT_PIVOTS.rightArm),
      tail: new THREE.Vector3(...DEFAULT_MOUNT_PIVOTS.tail),
      prop: new THREE.Vector3(...DEFAULT_MOUNT_PIVOTS.prop),
    };

    const byMount: Record<ProceduralMount, StagedPrim[]> = {
      body: [],
      head: [],
      leftArm: [],
      rightArm: [],
      tail: [],
      prop: [],
    };
    for (const s of staged) byMount[s.mount].push(s);

    const bodyBoxes = byMount.body.map((s) => s.box);
    const bodyUnion = new THREE.Box3();
    for (const b of bodyBoxes) bodyUnion.union(b);
    const hasBody = !bodyUnion.isEmpty();

    if (byMount.head.length > 0) {
      const headUnion = new THREE.Box3();
      for (const s of byMount.head) headUnion.union(s.box);
      const headH = Math.max(0.05, headUnion.max.y - headUnion.min.y);
      const cx = clampNum((headUnion.min.x + headUnion.max.x) * 0.5, -0.25, 0.25);
      const cz = clampNum((headUnion.min.z + headUnion.max.z) * 0.5, -0.25, 0.35);
      let neckY = headUnion.min.y + Math.min(0.14, headH * 0.22);
      if (hasBody) {
        neckY = clampNum(bodyUnion.max.y, headUnion.min.y, headUnion.min.y + Math.min(0.24, headH * 0.36));
      }
      pivots.head.set(cx, clampNum(neckY, 0.5, 1.65), cz);
    }

    for (const armMount of ['leftArm', 'rightArm'] as const) {
      const list = byMount[armMount];
      if (list.length === 0) continue;
      let bestPt: THREE.Vector3 | null = null;
      let bestScore = Infinity;
      for (const s of list) {
        for (const pt of s.anchors) {
          const dBody = hasBody ? pointToBoxesDistance(pt, bodyBoxes) : 0;
          const score = dBody * 3.0 + pt.z * 0.28 - pt.y * 0.16;
          if (score < bestScore) {
            bestScore = score;
            bestPt = pt;
          }
        }
      }
      if (bestPt) {
        pivots[armMount].set(
          clampNum(bestPt.x, -1.2, 1.2),
          clampNum(bestPt.y, 0.15, 1.6),
          clampNum(bestPt.z, -0.8, 0.85),
        );
      }
    }

    if (byMount.tail.length > 0) {
      let bestPt: THREE.Vector3 | null = null;
      let bestScore = Infinity;
      for (const s of byMount.tail) {
        for (const pt of s.anchors) {
          const dBody = hasBody ? pointToBoxesDistance(pt, bodyBoxes) : 0;
          const score = dBody * 3.0 - pt.z * 0.35;
          if (score < bestScore) {
            bestScore = score;
            bestPt = pt;
          }
        }
      }
      if (bestPt) {
        pivots.tail.set(
          clampNum(bestPt.x, -0.8, 0.8),
          clampNum(bestPt.y, 0.05, 1.3),
          clampNum(bestPt.z, -1.1, 0.5),
        );
      }
    }
    this.pivots = pivots;

    const mounts = {} as Record<ProceduralMount, THREE.Group>;
    (['body', 'head', 'leftArm', 'rightArm', 'tail', 'prop'] as ProceduralMount[]).forEach((m) => {
      const g = new THREE.Group();
      g.name = `mount_${m}`;
      g.position.copy(pivots[m]);
      mounts[m] = g;
      if (m === 'body' || m === 'prop') {
        this.charGroup.add(g);
      } else {
        mounts.body.add(g);
      }
    });
    this.mounts = mounts;

    let bestTipZ = -Infinity;
    let bestTipY = Infinity;
    let foundTip = false;
    const tipCorner = new THREE.Vector3();

    for (const s of staged) {
      const pv = pivots[s.mount];
      s.mesh.position.set(s.pos.x - pv.x, s.pos.y - pv.y, s.pos.z - pv.z);
      mounts[s.mount].add(s.mesh);
      if (s.mount === 'leftArm') {
        tipCorner.set(
          (s.box.min.x + s.box.max.x) * 0.5,
          s.box.min.y + (s.box.max.y - s.box.min.y) * 0.35,
          s.box.max.z,
        );
        if (!foundTip || tipCorner.z > bestTipZ + 0.04 || (Math.abs(tipCorner.z - bestTipZ) <= 0.04 && tipCorner.y < bestTipY)) {
          foundTip = true;
          bestTipZ = tipCorner.z;
          bestTipY = tipCorner.y;
          this.leftRestTip.copy(tipCorner);
        }
      }
    }

    const armVec = this.leftRestTip.clone().sub(pivots.leftArm);
    if (armVec.length() > 0.12) {
      this.restLeftArmLen = clampNum(armVec.length(), 0.28, 1.15);
      this.restLeftArmDir.copy(armVec).normalize();
    }
  }

  public isReady(): boolean {
    return !this.disposed;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible && !this.disposed;
    this.root.visible = this.visible;
    this.lights.setEnabled(this.visible);
  }

  public isAnimating(): boolean {
    return (
      this.leftTap > 0.03 ||
      this.rightTap > 0.03 ||
      this.boopBounce > 0.03 ||
      this.mouseBlend > 0.02 ||
      this.mousePress > 0.02 ||
      this.thinkAmt > 0.02
    );
  }

  public onKeyDown(_worldTarget: THREE.Vector3, side: -1 | 1): void {
    const now = performance.now();
    if (side < 0) this.leftKickUntil = now + 135;
    else this.rightKickUntil = now + 135;
  }

  public onTapZone(_zone: 'nose' | 'chin' | 'tail' | 'head' | 'body'): void {
    this.boopBounce = 1;
  }

  public update(state: Character3DFrameState): void {
    if (!this.visible || this.disposed) return;

    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    const now = performance.now();
    const invScale = 1 / Math.max(0.2, state.rootScale);

    const breathFreq = state.sleepAmt > 0.35 ? 1.35 : 2.35;
    const tailFreq = state.sleepAmt > 0.35 ? 1.05 : 3.1;
    this.breathPhase = (this.breathPhase + dt * breathFreq) % (Math.PI * 2);
    this.tailPhase = (this.tailPhase + dt * tailFreq) % (Math.PI * 2);
    this.boopBounce = Math.max(0, this.boopBounce - dt * 3.8);

    // Follow KuroCat's world root (scruff drag, edge-peek, desk placement)
    this.root.position.copy(state.rootPos);
    this.root.rotation.copy(state.rootRot);
    this.root.scale.setScalar(state.rootScale);

    const isMousing =
      (state.leftPawMode === 'mouse' || state.mouseActive) &&
      state.sleepAmt < 0.4 &&
      state.privacyAmt < 0.25 &&
      state.scruffAmt < 0.2 &&
      state.peekAmt < 0.25;

    this.mouseBlend += ((isMousing ? 1 : 0) - this.mouseBlend) * approach(11, dt);
    if (this.mouseBlend < 0.002 && !isMousing) this.mouseBlend = 0;

    const mouseClickWanted = isMousing && (state.mouseLeftDown || state.mouseRightDown);
    this.mousePress += ((mouseClickWanted ? 1 : 0) - this.mousePress) * approach(28, dt);
    if (this.mousePress < 0.002 && !mouseClickWanted) this.mousePress = 0;

    if (isMousing) {
      this.tmpLocal.copy(state.leftPawWorld).sub(state.rootPos).multiplyScalar(invScale);
      this.tmpLocal.x = clampNum(this.tmpLocal.x, -1.65, -0.55);
      this.tmpLocal.y = clampNum(this.tmpLocal.y, 0.06, 0.45);
      this.tmpLocal.z = clampNum(this.tmpLocal.z, 0.35, 1.12);
      this.mouseTargetLocal.lerp(this.tmpLocal, approach(18, dt));
    }

    const leftKeyActive =
      !isMousing &&
      (state.leftPawDown || state.leftPawMode === 'key' || now < this.leftKickUntil);
    const rightKeyActive =
      state.rightPawDown || state.rightPawMode === 'key' || now < this.rightKickUntil;

    const rise = Math.min(1, dt * 34);
    const fall = Math.min(1, dt * 14);
    const leftTarget = leftKeyActive ? 1 : 0;
    const rightTarget = rightKeyActive ? 1 : 0;
    this.leftTap += (leftTarget - this.leftTap) * (leftTarget > this.leftTap ? rise : fall);
    this.rightTap += (rightTarget - this.rightTap) * (rightTarget > this.rightTap ? rise : fall);

    // Track keyboard columns via pure shoulder yaw (zero horizontal shoulder translation)
    let targetLeftYaw = 0;
    if (leftKeyActive) {
      this.tmpLocal.copy(state.leftPawWorld).sub(state.rootPos).multiplyScalar(invScale);
      targetLeftYaw = clampNum((this.tmpLocal.x - this.pivots.leftArm.x) * 0.45, -0.26, 0.26);
    }
    let targetRightYaw = 0;
    if (rightKeyActive) {
      this.tmpLocal.copy(state.rightPawWorld).sub(state.rootPos).multiplyScalar(invScale);
      targetRightYaw = clampNum((this.tmpLocal.x - this.pivots.rightArm.x) * 0.45, -0.26, 0.26);
    }
    this.leftKeyYaw += (targetLeftYaw - this.leftKeyYaw) * approach(16, dt);
    this.rightKeyYaw += (targetRightYaw - this.rightKeyYaw) * approach(16, dt);

    const mb = this.mouseBlend;
    const thinkAllowed =
      state.sleepAmt < 0.3 &&
      state.privacyAmt < 0.2 &&
      state.scruffAmt < 0.15 &&
      state.peekAmt < 0.2;
    const ta = thinkAllowed ? clampNum(state.thinkAmt ?? 0, 0, 1) * (1 - mb) : 0;
    const thinkPhase = state.thinkPhase ?? 0;
    this.thinkAmt = ta;
    const dxTotal = clampNum(this.mouseTargetLocal.x - this.leftRestTip.x, -0.98, 0.1);
    const dzTotal = clampNum(this.mouseTargetLocal.z - this.leftRestTip.z, -0.1, 0.56);

    // Body scoots & turns naturally toward the desk mouse (-X) while shoulder sockets stay locked
    const bodyShiftX = clampNum(dxTotal * 0.5, -0.46, 0.08) * mb;
    const bodyShiftZ = clampNum(dzTotal * 0.24, -0.06, 0.16) * mb;

    const breath = Math.sin(this.breathPhase) * 0.024 * (1 + state.sleepAmt * 0.4);
    const sq = clampNum(state.squash * 0.06, -0.06, 0.09);
    const scruffStretch = state.scruffAmt * 0.06;
    const hopY =
      this.boopBounce * 0.06 +
      (state.petEnergy > 0.1 ? Math.abs(Math.sin(this.breathPhase * 2.2)) * 0.03 * state.petEnergy : 0);

    this.charGroup.position.set(bodyShiftX, hopY - this.mousePress * 0.014, bodyShiftZ);
    this.charGroup.scale.set(
      1 - breath * 0.5 + sq * 0.6 - scruffStretch * 0.45,
      1 + breath - sq + scruffStretch,
      1 - breath * 0.5 + sq * 0.6 - scruffStretch * 0.45,
    );
    this.charGroup.rotation.set(
      mb * 0.035 + this.mousePress * 0.02,
      -0.18 * mb,
      (this.rightTap - this.leftTap) * 0.045 +
        mb * 0.075 +
        state.scruffSwing * 0.18 * Math.max(0.25, state.scruffAmt),
    );
    this.root.updateMatrixWorld(true);

    // Head tracks cursor & nods around real neck pivot
    const head = this.mounts.head;
    head.position.set(
      this.pivots.head.x,
      this.pivots.head.y + breath * 0.4 - state.sleepAmt * 0.03,
      this.pivots.head.z,
    );
    head.rotation.set(
      clampNum(-state.lookY * 0.24, -0.35, 0.35) +
        state.sleepAmt * 0.24 +
        (this.leftTap + this.rightTap) * 0.045 +
        mb * 0.04 -
        0.08 * ta,
      clampNum(state.lookX * 0.38, -0.5, 0.5) +
        0.08 * mb +
        (-0.1 + Math.sin(thinkPhase * 0.5) * 0.06) * ta,
      Math.sin(this.breathPhase * 0.5) * 0.045 +
        (this.rightTap - this.leftTap) * 0.06 -
        mb * 0.03 +
        (0.11 + Math.sin(thinkPhase) * 0.032) * ta,
    );

    // Left arm: strictly pinned at real shoulder pivot; pure rotation for typing & Aim-rotation for mouse grip
    const leftArm = this.mounts.leftArm;
    const lPivot = this.pivots.leftArm;
    leftArm.position.copy(lPivot);
    this.tmpTypeQuat.setFromEuler(
      this.tmpEuler.set(0.05 + this.leftTap * 0.36, this.leftKeyYaw, -0.04 - this.leftTap * 0.08),
    );

    if (mb > 0.002) {
      // Transform desk mouse world target into mounts.body local space
      this.tmpLocal.copy(state.leftPawWorld);
      this.tmpLocal.y += (0.03 - this.mousePress * 0.03) * state.rootScale;
      this.mounts.body.worldToLocal(this.tmpLocal);
      this.tmpAimVec.copy(this.tmpLocal).sub(lPivot);
      const distToMouse = this.tmpAimVec.length();
      if (distToMouse > 0.05) {
        this.tmpAimDir.copy(this.tmpAimVec).divideScalar(distToMouse);
      } else {
        this.tmpAimDir.copy(this.restLeftArmDir);
      }
      this.tmpMouseQuat.setFromUnitVectors(this.restLeftArmDir, this.tmpAimDir);
      const aimAngle = 2 * Math.acos(clampNum(Math.abs(this.tmpMouseQuat.w), 0, 1));
      if (aimAngle > 1.05) {
        this.tmpMouseQuat.copy(IDENTITY_QUAT).slerp(this.tmpMouseQuat, 1.05 / aimAngle);
      }
      if (this.mousePress > 0.002) {
        this.tmpPressQuat.setFromEuler(this.tmpEuler.set(this.mousePress * 0.14, 0, 0));
        this.tmpMouseQuat.premultiply(this.tmpPressQuat);
      }
      leftArm.quaternion.copy(this.tmpTypeQuat).slerp(this.tmpMouseQuat, mb);
      const stretch = clampNum(distToMouse / this.restLeftArmLen, 0.94, 1.24);
      leftArm.scale.setScalar(1 + (stretch - 1) * mb);
    } else {
      leftArm.quaternion.copy(this.tmpTypeQuat);
      leftArm.scale.setScalar(1);
    }

    // Right arm: strictly pinned at real shoulder pivot; pure rotation for typing & thinking chin-lift
    const rightArm = this.mounts.rightArm;
    const rightThink = ta * (1 - Math.min(1, this.rightTap * 4));
    const thinkBob = Math.sin(thinkPhase * 2.0) * 0.025;
    rightArm.position.copy(this.pivots.rightArm);
    rightArm.scale.setScalar(1);
    this.tmpTypeQuat.setFromEuler(
      this.tmpEuler.set(0.05 + this.rightTap * 0.36, this.rightKeyYaw, 0.04 + this.rightTap * 0.08),
    );
    if (rightThink > 0.002) {
      this.tmpThinkQuat.setFromEuler(this.tmpEuler.set(-0.74 + thinkBob, -0.34, 0.22));
      rightArm.quaternion.copy(this.tmpTypeQuat).slerp(this.tmpThinkQuat, rightThink);
    } else {
      rightArm.quaternion.copy(this.tmpTypeQuat);
    }

    // Tail wag around real tail root pivot
    const tail = this.mounts.tail;
    const tailAmp = 0.22 + state.happyAmt * 0.22 + (state.tailActive ? 0.25 : 0);
    tail.rotation.set(0, Math.sin(this.tailPhase) * tailAmp, 0);

    // Prop gentle hover
    this.mounts.prop.position.set(
      this.pivots.prop.x,
      this.pivots.prop.y + Math.sin(this.breathPhase) * 0.018,
      this.pivots.prop.z,
    );
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.visible = false;
    this.root.visible = false;
    this.lights.dispose();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.root.clear();
  }
}

/**
 * Desktop Three.js adapter for Skin Plaza `kind: "glb_3d"` characters.
 * Auto-scales & grounds arbitrary uploaded GLB models into KuroCat's 3D desk space,
 * wires MeshoptDecoder + scoped anime lighting + analytic 2-bone arm IK for real mouse grip & typing.
 */
export class PlazaGlb3DAdapter implements Character3DAdapter {
  public readonly id: string;
  public readonly root = new THREE.Group();

  private readonly lights: ScopedAnimeLights;
  private readonly modelHolder = new THREE.Group();
  private readonly ikSolver = new TwoBoneIKSolver();
  private readonly headRotator = new CharacterSpaceBoneRotator();

  private loadedScene: THREE.Group | null = null;
  private humanoidRig: GlbHumanoidRig | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private readonly proceduralBaseQuats = new Map<THREE.Bone, THREE.Quaternion>();
  private ready = false;
  private visible = false;
  private disposed = false;

  // Strictly phase-accumulated clocks
  private breathPhase = 0;
  private leftTap = 0;
  private rightTap = 0;
  private leftKickUntil = 0;
  private rightKickUntil = 0;
  private boopBounce = 0;
  private baseScale = 1;
  private baseOffsetY = 0;
  private baseFacingYaw = 0;

  // Smooth mouse grip & arm IK blending states
  private mouseBlend = 0;
  private mousePress = 0;
  private leftArmIkWeight = 0;
  private rightArmIkWeight = 0;
  private thinkAmt = 0;
  private readonly leftTargetSmooth = new THREE.Vector3(-0.6, 0.25, 0.72);
  private readonly rightTargetSmooth = new THREE.Vector3(0.45, 0.25, 0.72);

  private readonly tmpUpperPre = new THREE.Quaternion();
  private readonly tmpLowerPre = new THREE.Quaternion();
  private readonly tmpUpperPost = new THREE.Quaternion();
  private readonly tmpLowerPost = new THREE.Quaternion();
  private readonly tmpShoulderW = new THREE.Vector3();
  private readonly tmpTargetW = new THREE.Vector3();
  private readonly tmpPoleW = new THREE.Vector3();
  private readonly tmpLocal = new THREE.Vector3();

  constructor(id: string, spec: Glb3DSpec, onLoaded?: () => void) {
    this.id = id;
    this.root.name = `PlazaGlb3D_${id}`;
    this.root.visible = false;

    this.lights = createScopedAnimeLights(1.05);
    this.lights.setEnabled(false);
    this.root.add(this.lights.group);
    this.root.add(this.modelHolder);

    this.baseScale = clampNum(spec.scale ?? 1, 0.3, 2.2);
    this.baseOffsetY = clampNum(spec.offsetY ?? 0, -0.8, 0.8);
    this.baseFacingYaw = clampNum(spec.facingYaw ?? 0, -Math.PI * 2, Math.PI * 2);

    const src = spec.dataUrl || spec.url;
    if (src) {
      void this.loadAsync(src, onLoaded);
    }
  }

  private async loadAsync(src: string, onLoaded?: () => void): Promise<void> {
    try {
      const { gltf, rig } = await loadGlbModel(src, {
        isCancelled: () => this.disposed,
        materialTuning: {
          emissiveFill: 0.2,
          faceEmissiveFill: 0.24,
          minRoughness: 0.55,
          maxMetalness: 0.65,
        },
      });
      if (this.disposed) return;

      const scene = gltf.scene;

      // Normalize scale & grounding to KuroCat's 3D silhouette (~1.68 units tall standing at y = 0)
      scene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(scene);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      const maxDim = Math.max(0.001, size.y, size.x * 0.85, size.z * 0.85);
      const normScale = (1.68 / maxDim) * this.baseScale;
      scene.scale.setScalar(normScale);
      scene.position.set(
        -center.x * normScale,
        -box.min.y * normScale + this.baseOffsetY,
        -center.z * normScale,
      );
      scene.rotation.y = this.baseFacingYaw;

      this.loadedScene = scene;
      this.modelHolder.add(scene);

      if (rig.bones.head || rig.viewerLeftArm || rig.viewerRightArm) {
        this.humanoidRig = rig;
        this.initProceduralBaseQuats(rig);
      }

      if (gltf.animations && gltf.animations.length > 0) {
        this.mixer = new THREE.AnimationMixer(scene);
        const action = this.mixer.clipAction(gltf.animations[0]);
        action.play();
      }

      this.ready = true;
      this.root.visible = this.visible;
      this.lights.setEnabled(this.visible);
      onLoaded?.();
    } catch (err) {
      console.warn('[KuroCat-3D] failed to load Plaza GLB character:', this.id, err);
    }
  }

  public isReady(): boolean {
    return this.ready && !this.disposed;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible && !this.disposed;
    this.root.visible = this.visible && this.ready;
    this.lights.setEnabled(this.visible && this.ready);
  }

  public isAnimating(): boolean {
    return (
      Boolean(this.mixer) ||
      this.leftTap > 0.03 ||
      this.rightTap > 0.03 ||
      this.boopBounce > 0.03 ||
      this.mouseBlend > 0.02 ||
      this.mousePress > 0.02 ||
      this.leftArmIkWeight > 0.02 ||
      this.rightArmIkWeight > 0.02 ||
      this.thinkAmt > 0.02
    );
  }

  public onKeyDown(_worldTarget: THREE.Vector3, side: -1 | 1): void {
    const now = performance.now();
    if (side < 0) this.leftKickUntil = now + 135;
    else this.rightKickUntil = now + 135;
  }

  public onTapZone(_zone: 'nose' | 'chin' | 'tail' | 'head' | 'body'): void {
    this.boopBounce = 1;
  }

  private initProceduralBaseQuats(rig: GlbHumanoidRig): void {
    this.proceduralBaseQuats.clear();
    const bones: (THREE.Bone | undefined)[] = [
      rig.bones.head,
      rig.viewerLeftArm?.upperArm,
      rig.viewerLeftArm?.lowerArm,
      rig.viewerRightArm?.upperArm,
      rig.viewerRightArm?.lowerArm,
    ];
    for (const bone of bones) {
      if (!bone || this.proceduralBaseQuats.has(bone)) continue;
      const rest = rig.restPoses.get(bone);
      this.proceduralBaseQuats.set(bone, (rest ? rest.restQuat : bone.quaternion).clone());
    }
  }

  /** Solves 2-bone IK on a humanoid arm and smoothly blends over its base/clip pose. */
  private applyBlendedArmIK(
    rig: GlbHumanoidRig,
    arm: ArmChainRig,
    targetWorld: THREE.Vector3,
    sideSign: -1 | 1,
    blendWeight: number,
    chinPole = false,
  ): void {
    if (blendWeight <= 0.005) {
      return;
    }

    // Snapshot clean pre-IK pose (rest pose or post-mixer clip pose restored at the start of update())
    this.tmpUpperPre.copy(arm.upperArm.quaternion);
    this.tmpLowerPre.copy(arm.lowerArm.quaternion);

    arm.upperArm.updateWorldMatrix(true, false);
    arm.upperArm.getWorldPosition(this.tmpShoulderW);

    // Clamp target inside actual reachable arm sphere so short-armed chibi GLBs never hyper-extend or tear
    const worldScale = Math.max(0.05, this.root.scale.x * (rig.scene.scale.x || 1));
    const maxArmReach = Math.max(0.12, (arm.upperLen + arm.lowerLen) * worldScale);
    const clampedTarget = targetWorld.clone().sub(this.tmpShoulderW);
    const dist = clampedTarget.length();
    if (dist > maxArmReach * 0.94 && dist > 1e-4) {
      clampedTarget.multiplyScalar((maxArmReach * 0.94) / dist);
    }
    clampedTarget.add(this.tmpShoulderW);

    if (chinPole) {
      // Natural downward-outward elbow pole for chin-resting pondering pose
      this.tmpPoleW.set(
        this.tmpShoulderW.x + sideSign * 0.36,
        this.tmpShoulderW.y - 0.36,
        this.tmpShoulderW.z + 0.18,
      );
    } else {
      // Outward-down-back elbow pole keeps arms bending naturally over the keyboard/mouse
      this.tmpPoleW.set(
        this.tmpShoulderW.x + sideSign * 0.42,
        this.tmpShoulderW.y - 0.18,
        this.tmpShoulderW.z - 0.44,
      );
    }

    this.ikSolver.solve(rig, arm, clampedTarget, this.tmpPoleW, 0.96);

    if (blendWeight < 0.995) {
      this.tmpUpperPost.copy(arm.upperArm.quaternion);
      this.tmpLowerPost.copy(arm.lowerArm.quaternion);
      arm.upperArm.quaternion.copy(this.tmpUpperPre).slerp(this.tmpUpperPost, blendWeight);
      arm.lowerArm.quaternion.copy(this.tmpLowerPre).slerp(this.tmpLowerPost, blendWeight);
      arm.upperArm.updateMatrixWorld(true);
    }
  }

  public update(state: Character3DFrameState): void {
    if (!this.visible || !this.ready || this.disposed) return;

    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    const now = performance.now();
    const invScale = 1 / Math.max(0.2, state.rootScale);

    const breathFreq = state.sleepAmt > 0.35 ? 1.35 : 2.3;
    this.breathPhase = (this.breathPhase + dt * breathFreq) % (Math.PI * 2);
    this.boopBounce = Math.max(0, this.boopBounce - dt * 3.8);

    this.root.position.copy(state.rootPos);
    this.root.rotation.copy(state.rootRot);
    this.root.scale.setScalar(state.rootScale);

    if (this.humanoidRig) {
      if (this.mixer) {
        // Restore procedurally-driven bones to their last clean clip/rest pose BEFORE mixer.update(dt),
        // so Three.js PropertyMixer's unchanged-track skip never accumulates head gaze or freezes arm IK.
        for (const [bone, baseQ] of this.proceduralBaseQuats) {
          bone.quaternion.copy(baseQ);
        }
      } else {
        for (const pose of this.humanoidRig.restPoses.values()) {
          pose.bone.quaternion.copy(pose.restQuat);
        }
      }
    }

    if (this.mixer) {
      this.mixer.update(dt);
    }

    if (this.mixer && this.proceduralBaseQuats.size > 0) {
      for (const [bone, baseQ] of this.proceduralBaseQuats) {
        baseQ.copy(bone.quaternion);
      }
    }

    const isMousing =
      (state.leftPawMode === 'mouse' || state.mouseActive) &&
      state.sleepAmt < 0.4 &&
      state.privacyAmt < 0.25 &&
      state.scruffAmt < 0.2 &&
      state.peekAmt < 0.25;

    this.mouseBlend += ((isMousing ? 1 : 0) - this.mouseBlend) * approach(11, dt);
    if (this.mouseBlend < 0.002 && !isMousing) this.mouseBlend = 0;

    const mouseClickWanted = isMousing && (state.mouseLeftDown || state.mouseRightDown);
    this.mousePress += ((mouseClickWanted ? 1 : 0) - this.mousePress) * approach(28, dt);
    if (this.mousePress < 0.002 && !mouseClickWanted) this.mousePress = 0;

    const leftKeyActive =
      !isMousing &&
      (state.leftPawDown || state.leftPawMode === 'key' || now < this.leftKickUntil);
    const rightKeyActive =
      state.rightPawDown || state.rightPawMode === 'key' || now < this.rightKickUntil;

    const rise = Math.min(1, dt * 32);
    const fall = Math.min(1, dt * 14);
    const leftTarget = leftKeyActive ? 1 : 0;
    const rightTarget = rightKeyActive ? 1 : 0;
    this.leftTap += (leftTarget - this.leftTap) * (leftTarget > this.leftTap ? rise : fall);
    this.rightTap += (rightTarget - this.rightTap) * (rightTarget > this.rightTap ? rise : fall);

    // Body shifts gently toward the left-side desk mouse so even short-armed chibi GLBs reach cleanly
    const mb = this.mouseBlend;
    const thinkAllowed =
      state.sleepAmt < 0.3 &&
      state.privacyAmt < 0.2 &&
      state.scruffAmt < 0.15 &&
      state.peekAmt < 0.2;
    const ta = thinkAllowed ? clampNum(state.thinkAmt ?? 0, 0, 1) * (1 - mb) : 0;
    const thinkPhase = state.thinkPhase ?? 0;
    this.thinkAmt = ta;
    const hasHeadBone = Boolean(this.humanoidRig?.bones.head);
    const holderThinkTilt = hasHeadBone ? 0 : ta;
    const leftArmForReach = this.humanoidRig?.viewerLeftArm ?? null;
    const armReachRatio = leftArmForReach
      ? clampNum((leftArmForReach.upperLen + leftArmForReach.lowerLen) * (this.humanoidRig?.scene.scale.x || 1) / 0.72, 0.45, 1.15)
      : 1;
    const maxMouseShift = clampNum(0.46 - armReachRatio * 0.14, 0.28, 0.44);
    let bodyShiftX = -Math.min(0.32, maxMouseShift) * mb;
    let bodyShiftZ = 0.06 * mb;
    if (isMousing) {
      this.tmpLocal.copy(state.leftPawWorld).sub(state.rootPos).multiplyScalar(invScale);
      bodyShiftX = clampNum((this.tmpLocal.x + 0.42) * 0.42, -maxMouseShift, 0) * mb;
    }

    const breath = Math.sin(this.breathPhase) * 0.018 * (1 + state.sleepAmt * 0.4);
    const sq = clampNum(state.squash * 0.05, -0.05, 0.08);
    const hopY = this.boopBounce * 0.06;

    this.modelHolder.position.set(bodyShiftX, hopY - this.mousePress * 0.018, bodyShiftZ);
    this.modelHolder.scale.set(1 - breath * 0.4 + sq * 0.5, 1 + breath - sq, 1 - breath * 0.4 + sq * 0.5);
    this.modelHolder.rotation.set(
      (this.leftTap + this.rightTap) * 0.04 +
        state.sleepAmt * 0.08 +
        mb * 0.04 +
        this.mousePress * 0.025 -
        0.03 * holderThinkTilt,
      clampNum(state.lookX * 0.18, -0.25, 0.25) -
        mb * 0.13 +
        (-0.06 + Math.sin(thinkPhase * 0.5) * 0.04) * holderThinkTilt,
      (this.rightTap - this.leftTap) * 0.055 +
        mb * 0.07 +
        state.scruffSwing * 0.16 * Math.max(0.25, state.scruffAmt) +
        (0.065 + Math.sin(thinkPhase) * 0.02) * holderThinkTilt,
    );

    // Humanoid head gaze & 2-bone arm IK for real mouse grip + key pressing + thinking chin-lift
    if (this.humanoidRig) {
      this.root.updateMatrixWorld(true);

      const head = this.humanoidRig.bones.head;
      if (head) {
        const pitchX =
          clampNum(-state.lookY * 0.22, -0.32, 0.32) + state.sleepAmt * 0.2 + mb * 0.04 - 0.08 * ta;
        const yawY =
          clampNum(state.lookX * 0.34, -0.45, 0.45) +
          mb * 0.08 +
          (-0.1 + Math.sin(thinkPhase * 0.5) * 0.06) * ta;
        const rollZ = (0.11 + Math.sin(thinkPhase) * 0.032) * ta;
        this.headRotator.apply(this.humanoidRig, this.modelHolder, head, pitchX, yawY, rollZ, true);
      }

      const leftArm = this.humanoidRig.viewerLeftArm;
      const rightArm = this.humanoidRig.viewerRightArm;

      const wantLeftIk = (isMousing || leftKeyActive) && Boolean(leftArm);
      const wantRightThink = !rightKeyActive && ta > 0.08 && Boolean(rightArm);
      const wantRightIk = (rightKeyActive || wantRightThink) && Boolean(rightArm);
      const targetRightWeight = rightKeyActive ? 1 : wantRightThink ? ta : 0;

      this.leftArmIkWeight += ((wantLeftIk ? 1 : 0) - this.leftArmIkWeight) * approach(wantLeftIk ? 18 : 10, dt);
      this.rightArmIkWeight +=
        (targetRightWeight - this.rightArmIkWeight) * approach(rightKeyActive ? 20 : 10, dt);
      if (this.leftArmIkWeight < 0.004 && !wantLeftIk) this.leftArmIkWeight = 0;
      if (this.rightArmIkWeight < 0.004 && !wantRightIk) this.rightArmIkWeight = 0;

      if (leftArm) {
        if (wantLeftIk) {
          this.tmpTargetW.copy(state.leftPawWorld);
          if (isMousing) {
            this.tmpTargetW.y += 0.02 - this.mousePress * 0.045;
          } else {
            this.tmpTargetW.y += 0.03 - this.leftTap * 0.04;
          }
          if (this.leftArmIkWeight < 0.05) {
            this.leftTargetSmooth.copy(this.tmpTargetW);
          } else {
            this.leftTargetSmooth.lerp(this.tmpTargetW, approach(22, dt));
          }
        }
        this.applyBlendedArmIK(this.humanoidRig, leftArm, this.leftTargetSmooth, -1, this.leftArmIkWeight);
      }

      if (rightArm) {
        if (wantRightIk) {
          if (rightKeyActive) {
            this.tmpTargetW.copy(state.rightPawWorld);
            this.tmpTargetW.y += 0.03 - this.rightTap * 0.04;
          } else if (this.humanoidRig.bones.head) {
            this.humanoidRig.bones.head.getWorldPosition(this.tmpTargetW);
            this.tmpTargetW.x += 0.14 * state.rootScale;
            this.tmpTargetW.y += (-0.11 + Math.sin(thinkPhase * 2.0) * 0.008) * state.rootScale;
            this.tmpTargetW.z += 0.20 * state.rootScale;
          } else {
            this.tmpTargetW.copy(state.rightPawWorld);
          }
          if (this.rightArmIkWeight < 0.05) {
            this.rightTargetSmooth.copy(this.tmpTargetW);
          } else {
            this.rightTargetSmooth.lerp(this.tmpTargetW, approach(rightKeyActive ? 22 : 12, dt));
          }
        }
        this.applyBlendedArmIK(
          this.humanoidRig,
          rightArm,
          this.rightTargetSmooth,
          1,
          this.rightArmIkWeight,
          wantRightThink,
        );
      }
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.visible = false;
    this.ready = false;
    this.root.visible = false;
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.proceduralBaseQuats.clear();
    this.lights.dispose();
    if (this.loadedScene) {
      disposeGlbObject(this.loadedScene);
      this.loadedScene = null;
    }
    this.humanoidRig = null;
    this.root.clear();
  }
}
