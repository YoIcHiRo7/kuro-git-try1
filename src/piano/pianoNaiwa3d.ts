import * as THREE from 'three';
import {
  CharacterSpaceBoneRotator,
  TwoBoneIKSolver,
  disposeGlbObject,
  loadGlbModel,
  resetBoneToRest,
  type ArmChainRig,
  type GlbHumanoidRig,
} from '../glbCharacter3d';
import { Spring3D, approach, clamp, mix } from '../keyboard3d';
import type { ClassicalPianoPerformance, PianoAttireId } from './pianoAudio';
import naiwaGlbUrl from '../assets/naiwa/naiwa.glb?url';
import eyeShellRaw from '../assets/naiwa/eyeShell.json';
import eyeIrisUrl from '../assets/naiwa/naiwa_eye_iris.webp?url';
import eyeLayersUrl from '../assets/naiwa/naiwa_eye_layers.webp?url';
import eyeDepthUrl from '../assets/naiwa/naiwa_eye_depth.webp?url';
import eyeNormalsUrl from '../assets/naiwa/naiwa_eye_normals.webp?url';

// =============================================================================
// 3D Naiwa (奶蛙) Concert Grand Pianist Stage Adapter — 100% Standalone!
// Uses the 5217 fixed-elbow GLB rig + paired clay eye projection shader +
// 3-fingered articulated piano digits + Two-Bone IK with smooth pianist glide.
// Lazy-loaded ONLY when the user selects 🐸 奶蛙 (3D) (0 bytes / 0 RAM otherwise).
// =============================================================================

const TWO_PI = Math.PI * 2;
const KEYBED_WIDTH = 2.04;
const KEYBED_Y = 0.88;
const KEY_REAR_Z = 0.94;

type Side = -1 | 1;
type DigitName = 'Inner' | 'Middle' | 'Outer';
type EyeShellEntry = { iris: number[][]; pupil: number[][] };

type Joint = { bone: THREE.Bone; rest: THREE.Quaternion };
type Toe = { name: DigitName; base: Joint; distal: Joint; tip: THREE.Object3D };

function restPosition(node: THREE.Object3D, host: THREE.Object3D): THREE.Vector3 {
  const world = node.getWorldPosition(new THREE.Vector3());
  return host.worldToLocal(world);
}

// ---------------------------------------------------------------------------
// 3-Fingered Articulated Piano Digits (Inner / Middle / Outer toes!)
// ---------------------------------------------------------------------------
class PianoDigits {
  readonly toes: Toe[];
  active: Toe | null = null;
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly rotation = new THREE.Quaternion();
  private readonly inverseHand = new THREE.Matrix4();
  private initialized = false;

  constructor(readonly hand: THREE.Bone, prefix: string) {
    const joint = (node: THREE.Object3D | undefined): Joint => {
      if (!(node as THREE.Bone)?.isBone) throw new Error('Naiwa digit rig incomplete');
      return { bone: node as THREE.Bone, rest: node!.quaternion.clone() };
    };
    this.toes = (['Inner', 'Middle', 'Outer'] as const).map((name) => {
      const base = joint(hand.getObjectByName(prefix + 'Digit' + name));
      const distal = joint(base.bone.getObjectByName(prefix + 'Digit' + name + 'Distal'));
      const tip = distal.bone.getObjectByName(prefix + 'Digit' + name + 'Tip');
      if (!tip) throw new Error('Missing Naiwa digit tip marker');
      return { name, base, distal, tip };
    });
  }

  reset(): void {
    this.initialized = false;
    this.active = null;
  }

  playPiano(fingerIdx: 0 | 1 | 2, press: number, dt: number): void {
    this.active = this.toes[fingerIdx];
    const lift = 1 - clamp(press, 0, 1);
    for (let i = 0; i < this.toes.length; i++) {
      const toe = this.toes[i];
      const striking = i === fingerIdx;
      const neighbor = Math.abs(i - fingerIdx) === 1;
      // Pianist curved finger arch: active finger presses firmly down onto the key,
      // neighboring fingers poise lightly above adjacent keys!
      const base = striking
        ? mix(0.32, -0.22, lift)
        : neighbor
          ? -0.10 - 0.14 * lift
          : -0.18 - 0.08 * lift;
      const distal = striking
        ? mix(0.22, -0.10, lift)
        : neighbor
          ? -0.02
          : -0.06;
      this.bend(toe, base, distal, dt);
    }
    this.initialized = true;
  }

  private bend(toe: Toe, proximal: number, distal: number, dt: number): void {
    const k = this.initialized ? -Math.expm1(-32 * dt) : 1;
    this.rotation.setFromEuler(this.euler.set(proximal, 0, 0)).premultiply(toe.base.rest);
    toe.base.bone.quaternion.slerp(this.rotation, k);
    this.rotation.setFromEuler(this.euler.set(distal, 0, 0)).premultiply(toe.distal.rest);
    toe.distal.bone.quaternion.slerp(this.rotation, k);
  }

  get keyPad(): Toe {
    return this.active ?? this.toes[1];
  }

  offset(out: THREE.Vector3, restWrist: THREE.Quaternion): THREE.Vector3 {
    const tip = this.keyPad.tip;
    tip.updateWorldMatrix(true, false);
    this.inverseHand.copy(this.hand.matrixWorld).invert();
    return out.setFromMatrixPosition(tip.matrixWorld).applyMatrix4(this.inverseHand).applyQuaternion(restWrist);
  }
}

// ---------------------------------------------------------------------------
// Smooth Two-Bone Pianist Arm IK (5217 fixed-elbow solver with clavicle reach)
// ---------------------------------------------------------------------------
class PianoArmIK {
  readonly digits: PianoDigits | null;
  readonly restWrist: THREE.Vector3;
  readonly restWristOrientation: THREE.Quaternion;
  readonly fingerContactOffset: THREE.Vector3;

  private readonly solver = new TwoBoneIKSolver();
  private readonly spring = new Spring3D(new THREE.Vector3(), 11.5, 0.92);
  private readonly palmAngles = new Spring3D(new THREE.Vector3(), 7.5, 0.95);
  private readonly angleGoal = new THREE.Vector3();
  private readonly palmRotation = new THREE.Quaternion();
  private readonly posedWrist = new THREE.Vector3();
  private readonly wrist = new THREE.Vector3();
  private readonly elbow = new THREE.Vector3();
  private readonly shoulder = new THREE.Vector3();
  private readonly pole = new THREE.Vector3();
  private readonly outward = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly toeOffset = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly orientation = new THREE.Quaternion();
  private readonly parentQ = new THREE.Quaternion();
  private readonly delta = new THREE.Quaternion();
  private readonly handDelta = new THREE.Quaternion();
  private readonly forearmRotation = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly reachShapes: { weights: number[]; index: number }[] = [];
  private flankClearance = 0;
  private initialized = false;

  constructor(
    readonly rig: GlbHumanoidRig,
    readonly chain: ArmChainRig,
    readonly host: THREE.Object3D,
    readonly side: Side,
  ) {
    host.updateWorldMatrix(true, true);
    const prefix = chain.side;
    this.digits = chain.hand.getObjectByName(prefix + 'DigitInner')
      ? new PianoDigits(chain.hand, prefix)
      : null;
    this.restWrist = restPosition(chain.hand, host);
    const contactNode = rig.scene.getObjectByName(prefix + 'KeyContact');
    this.fingerContactOffset = contactNode
      ? restPosition(contactNode, host).sub(this.restWrist)
      : new THREE.Vector3(0, -0.06, 0.13);
    this.restWristOrientation = host
      .getWorldQuaternion(new THREE.Quaternion())
      .invert()
      .multiply(chain.hand.getWorldQuaternion(new THREE.Quaternion()));

    rig.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.morphTargetInfluences) return;
      const shape = mesh.morphTargetDictionary?.[side < 0 ? 'RightArmKeyboardReach' : 'LeftArmKeyboardReach'];
      if (shape !== undefined) {
        this.reachShapes.push({ weights: mesh.morphTargetInfluences, index: shape });
      }
    });
  }

  restart(): void {
    this.initialized = false;
    this.flankClearance = 0;
    this.digits?.reset();
  }

  pose(
    goalWorld: THREE.Vector3,
    pitch: number,
    yaw: number,
    roll: number,
    dt: number,
  ): void {
    const { chain, host } = this;
    host.getWorldScale(this.scale);
    const firstFrame = !this.initialized;

    this.angleGoal.set(pitch, yaw, roll);
    if (firstFrame) {
      this.palmAngles.x.copy(this.angleGoal);
      this.palmAngles.v.set(0, 0, 0);
    } else {
      this.palmAngles.step(this.angleGoal, dt);
    }

    const angles = this.palmAngles.x;
    this.palmRotation.setFromEuler(this.euler.set(angles.x, angles.y, angles.z, 'ZXY'));
    host.getWorldQuaternion(this.orientation);
    this.orientation.multiply(this.palmRotation);

    const fingerOffset = this.digits
      ? this.digits.offset(this.toeOffset, this.restWristOrientation)
      : this.fingerContactOffset;
    this.offset.copy(fingerOffset).multiply(this.scale).applyQuaternion(this.orientation);
    this.wrist.copy(goalWorld).sub(this.offset);

    if (firstFrame) {
      this.spring.x.copy(this.wrist);
      this.spring.v.set(0, 0, 0);
      this.initialized = true;
    } else {
      this.posedWrist.copy(this.spring.x);
      this.spring.step(this.wrist, dt);
      const movement = this.offset.subVectors(this.spring.x, this.posedWrist);
      const stride = Math.max(0.0001, 4.4 * this.scale.x * dt);
      if (movement.lengthSq() > stride * stride) {
        movement.setLength(stride);
        this.spring.x.copy(this.posedWrist).add(movement);
        this.spring.v.copy(movement).multiplyScalar(1 / dt);
      }
    }

    this.posedWrist.copy(this.spring.x);

    // Local space reach + shoulder morph target + clavicle follow (prevents elbow hyper-extension!)
    host.worldToLocal(this.wrist.copy(this.posedWrist));
    const inward = this.side * (this.restWrist.x - this.wrist.x);
    const reachAmount = THREE.MathUtils.smoothstep(inward, 0.045, 0.25);
    for (const shape of this.reachShapes) {
      shape.weights[shape.index] = reachAmount;
    }
    const behindBellyFront = 1 - THREE.MathUtils.smoothstep(this.wrist.z, 0.57, 0.69);
    const max = (chain.upperLen + chain.lowerLen) * this.scale.y;

    if (chain.shoulder?.parent) {
      const clavicle = chain.shoulder;
      const rest = this.rig.restPoses.get(clavicle)!;
      clavicle.position.copy(rest.restPos);
      clavicle.quaternion.copy(rest.restQuat);
      clavicle.updateWorldMatrix(true, true);
      chain.upperArm.getWorldPosition(this.shoulder);
      const dir = this.offset.subVectors(this.posedWrist, this.shoulder);
      const travel = Math.min(0.24, Math.max(0, dir.length() / max - 0.85));
      if (travel > 0) {
        clavicle.parent!.getWorldQuaternion(this.parentQ);
        const intoLocal = this.parentQ.invert();
        this.delta.setFromAxisAngle(this.elbow.set(0, 1, 0), -this.side * travel * 2.95);
        this.delta.premultiply(intoLocal).multiply(this.parentQ.invert());
        clavicle.quaternion.premultiply(this.delta);
        dir.normalize().multiplyScalar(travel * 0.48);
        clavicle.position.add(dir.applyQuaternion(this.parentQ.invert()));
        clavicle.updateWorldMatrix(true, true);
        chain.upperArm.getWorldPosition(this.shoulder);
        dir.subVectors(this.posedWrist, this.shoulder);
        const remaining = Math.min(0.22, dir.length() - max * 0.97);
        if (remaining > 0) {
          clavicle.getWorldPosition(this.elbow).addScaledVector(dir.normalize(), remaining);
          clavicle.position.copy(clavicle.parent!.worldToLocal(this.elbow));
          clavicle.updateWorldMatrix(true, true);
        }
      }
      const clearanceGoal = THREE.MathUtils.smoothstep(inward, 0.065, 0.20);
      this.flankClearance =
        firstFrame || clearanceGoal >= this.flankClearance
          ? clearanceGoal
          : THREE.MathUtils.damp(this.flankClearance, clearanceGoal, 9, dt);
      this.offset
        .set(this.side * 0.036 * this.flankClearance, 0, 0.028 * this.flankClearance)
        .multiply(this.scale);
      clavicle.getWorldPosition(this.elbow).add(this.offset);
      clavicle.position.copy(clavicle.parent!.worldToLocal(this.elbow));
      clavicle.updateWorldMatrix(true, true);
    }

    chain.upperArm.getWorldPosition(this.shoulder);
    this.wrist.subVectors(this.posedWrist, this.shoulder).clampLength(0, max * 0.98).add(this.shoulder);
    const reachAxis = this.offset.subVectors(this.wrist, this.shoulder).normalize();
    this.outward.set(reachAxis.z, 0, -reachAxis.x);
    if (this.outward.lengthSq() < 1e-8) this.outward.set(1, 0, 0);
    this.outward.normalize();
    this.pole.crossVectors(this.outward, reachAxis).normalize();

    const across = THREE.MathUtils.smoothstep(inward, 0.05, 0.31);
    const nearCenter = THREE.MathUtils.smoothstep(inward, 0.16, 0.32) * behindBellyFront;
    const swivelDeg = Math.max(58, 44 + 20 * across + 28 * nearCenter);
    const swivel = THREE.MathUtils.degToRad(swivelDeg);
    this.pole
      .multiplyScalar(Math.cos(swivel))
      .addScaledVector(this.outward, this.side * Math.sin(swivel))
      .add(this.shoulder);
    this.solver.solve(this.rig, chain, this.wrist, this.pole, 1.12);
    this.orientation.multiply(this.restWristOrientation);

    // 54% pronation twist distribution along forearm for smooth round clay elbow
    chain.lowerArm.getWorldQuaternion(this.forearmRotation);
    const restHand = this.rig.restPoses.get(chain.hand)!.restQuat;
    this.handDelta.copy(this.forearmRotation).multiply(restHand).invert().premultiply(this.orientation);
    chain.hand.getWorldPosition(this.wrist);
    chain.lowerArm.getWorldPosition(this.elbow);
    const axis = this.offset.subVectors(this.wrist, this.elbow).normalize();
    const d = this.handDelta;
    const half = Math.atan2(axis.x * d.x + axis.y * d.y + axis.z * d.z, d.w);
    const twist = THREE.MathUtils.euclideanModulo(2 * half + Math.PI, 2 * Math.PI) - Math.PI;
    this.delta.setFromAxisAngle(axis, clamp(twist * 0.54, -0.52, 0.52));
    chain.lowerArm.parent!.getWorldQuaternion(this.parentQ);
    chain.lowerArm.quaternion.copy(this.parentQ.invert()).multiply(this.delta).multiply(this.forearmRotation);
    chain.lowerArm.updateMatrixWorld(true);
    chain.hand.parent!.getWorldQuaternion(this.parentQ);
    chain.hand.quaternion.copy(this.parentQ.invert()).multiply(this.orientation);
    chain.hand.updateMatrixWorld(true);
  }
}

// ---------------------------------------------------------------------------
// Paired Eye Projection + Clay Eyelids & Smile/Sing Mouth Shader (5217)
// ---------------------------------------------------------------------------
const SUPPORT_DIRS = Array.from({ length: 16 }, (_, i) => {
  const a = (i * Math.PI) / 8;
  return new THREE.Vector2(Math.cos(a), Math.sin(a));
});

class EyeOutline {
  readonly support = new Float64Array(SUPPORT_DIRS.length);
  constructor(private readonly points: number[][]) {}
  project(view: THREE.Matrix4): void {
    this.support.fill(-Infinity);
    const m = view.elements;
    for (const [x, y, z] of this.points) {
      const depth = -(m[2] * x + m[6] * y + m[10] * z + m[14]);
      const sx = (m[0] * x + m[4] * y + m[8] * z + m[12]) / depth;
      const sy = (m[1] * x + m[5] * y + m[9] * z + m[13]) / depth;
      for (let i = 0; i < SUPPORT_DIRS.length; i++) {
        const n = SUPPORT_DIRS[i];
        this.support[i] = Math.max(this.support[i], sx * n.x + sy * n.y);
      }
    }
  }
}

class PairedEyeProjection {
  readonly view = new THREE.Matrix4();
  readonly inverse = new THREE.Matrix4();
  readonly shift = [new THREE.Vector2(), new THREE.Vector2()];
  private readonly eyes: Array<{ iris: EyeOutline; pupil: EyeOutline }>;
  private readonly previous = new THREE.Matrix4();
  private readonly previousGaze = new THREE.Vector3(Infinity, Infinity, Infinity);
  private previousFocus = -1;
  private readonly centerX = [0, 0];
  private readonly screen = new THREE.Vector3();

  constructor(shell: EyeShellEntry[]) {
    this.eyes = shell.map((e) => ({ iris: new EyeOutline(e.iris), pupil: new EyeOutline(e.pupil) }));
  }

  update(
    camera: THREE.Camera,
    mesh: THREE.SkinnedMesh,
    headIndex: number,
    gaze: THREE.Vector2,
    depthGaze: number,
    focus: number,
  ): void {
    if (this.eyes.length < 2) return;
    const skeleton = mesh.skeleton;
    this.view
      .copy(camera.matrixWorldInverse)
      .multiply(mesh.matrixWorld)
      .multiply(mesh.bindMatrixInverse)
      .multiply(skeleton.bones[headIndex].matrixWorld)
      .multiply(skeleton.boneInverses[headIndex])
      .multiply(mesh.bindMatrix);
    if (
      this.view.equals(this.previous) &&
      this.previousGaze.x === gaze.x &&
      this.previousGaze.y === gaze.y &&
      this.previousGaze.z === depthGaze &&
      focus === this.previousFocus
    ) {
      return;
    }
    this.previous.copy(this.view);
    this.previousFocus = focus;
    this.previousGaze.set(gaze.x, gaze.y, depthGaze);
    this.inverse.copy(this.view).invert();
    const magnitude = Math.min(1, this.previousGaze.length());
    if (magnitude < 1e-4) {
      this.shift[0].set(0, 0);
      this.shift[1].set(0, 0);
      return;
    }
    this.screen.set(gaze.x, gaze.y, depthGaze).transformDirection(this.view);
    const length = Math.hypot(this.screen.x, this.screen.y);
    if (length < 1e-4) {
      this.shift[0].set(0, 0);
      this.shift[1].set(0, 0);
      return;
    }
    const dirX = this.screen.x / length;
    const dirY = this.screen.y / length;
    let limit = Infinity;
    for (let index = 0; index < this.eyes.length; index++) {
      const eye = this.eyes[index];
      eye.iris.project(this.view);
      eye.pupil.project(this.view);
      this.centerX[index] = 0.5 * (eye.pupil.support[0] - eye.pupil.support[8]);
      const eyeWidth = 0.5 * (eye.iris.support[0] + eye.iris.support[8]);
      const edgeGap = 0.08 * eyeWidth;
      for (let i = 0; i < SUPPORT_DIRS.length; i++) {
        const n = SUPPORT_DIRS[i];
        const projection = dirX * n.x + dirY * n.y;
        if (projection <= 1e-5) continue;
        const margin = Math.max(0, eye.iris.support[i] - eye.pupil.support[i] - edgeGap);
        limit = Math.min(limit, margin / projection);
      }
    }
    const radius = Math.min(limit, 0.0155) * magnitude;
    const moveX = dirX * radius;
    const moveY = dirY * radius;
    const side = focus * Math.min(1, Math.abs(gaze.x) / 0.25);
    const center = 0.5 * (this.centerX[0] + this.centerX[1]);
    const horizontalLimit = (index: number, sign: number) => {
      const eye = this.eyes[index];
      const gap = 0.04 * (eye.iris.support[0] + eye.iris.support[8]);
      let available = Infinity;
      for (let i = 0; i < SUPPORT_DIRS.length; i++) {
        const n = SUPPORT_DIRS[i];
        const projection = sign * n.x;
        if (projection <= 1e-5) continue;
        const margin = Math.max(0, eye.iris.support[i] - eye.pupil.support[i] - gap - moveY * n.y);
        available = Math.min(available, margin / projection);
      }
      return available;
    };
    const rightSide = this.centerX[1] >= this.centerX[0] ? 1 : 0;
    const leadIndex = moveX >= 0 ? rightSide : 1 - rightSide;
    const leadBias = THREE.MathUtils.clamp((this.centerX[leadIndex] - center) * 0.28, -0.008, 0.008);
    const travel = moveX + side * leadBias;
    const clampedTravel =
      Math.sign(travel) * Math.min(Math.abs(travel), horizontalLimit(leadIndex, Math.sign(travel) || 1));
    for (let index = 0; index < this.eyes.length; index++) {
      let x = moveX;
      if (index === leadIndex) {
        x = clampedTravel;
      } else {
        const trailX = clampedTravel - side * 2 * leadBias;
        x = Math.sign(trailX) * Math.min(Math.abs(trailX), horizontalLimit(index, Math.sign(trailX) || 1));
      }
      this.shift[index].set(x, moveY);
    }
  }
}

const EYE_FRAME = `
vec3 eyeCenter = vNaiwaBind.x < 0.0 ? vec3(-.135812,1.842963,.158996) : vec3(.129390,1.846195,.160626);
vec3 eyeRight = vNaiwaBind.x < 0.0 ? vec3(.720280,0.,.693683) : vec3(.780166,0.,-.625573);
vec3 eyeUp = vNaiwaBind.x < 0.0 ? vec3(.059615,.996300,-.061901) : vec3(-.055759,.996020,-.069539);
vec3 eyeOffset = vNaiwaBind - eyeCenter;
`;

const LID_VERTEX =
  EYE_FRAME +
  `
vec3 lidShift = vec3(0.);
if (dot(eyeOffset,eyeOffset)<.0081 && naiwaEyeNormalsReady>.5) {
  vec2 eye = vec2(dot(eyeOffset,eyeRight),-dot(eyeOffset,eyeUp))/.165 + .5;
  vec4 dome = texture2D(naiwaEyeNormals,vec2((eye.x+step(0.,vNaiwaBind.x))*.5,eye.y));
  objectNormal = normalize(mix(objectNormal,normalize(dome.rgb*2.-1.),.84*dome.a));
}
if (dot(eyeOffset,eyeOffset)<.009 && naiwaBlink>.001) {
  vec3 forward = cross(eyeRight,eyeUp);
  vec2 q = vec2(dot(eyeOffset,eyeRight),-dot(eyeOffset,eyeUp)) / .165;
  bool leftSide = vNaiwaBind.x < 0.;
  vec3 linear = leftSide ? vec3(.000623,-.010824,.033592) : vec3(.002113,.002005,.036049);
  vec3 quad = leftSide ? vec3(-.105562,.027898,-.058585) : vec3(-.101866,-.025516,-.055634);
  float depth = dot(linear,vec3(1.,q)) + dot(quad,vec3(q.x*q.x,q.x*q.y,q.y*q.y));
  float radius = length(q-vec2(0.,-.064));
  float influence = mix(1.-smoothstep(.31,.45,radius),1.-smoothstep(.37,.54,radius),naiwaSmileEye)
                  * smoothstep(.10,.96,naiwaBlink);
  float slopeX = linear.y + 2.*quad.x*q.x + quad.y*q.y;
  float slopeY = linear.z + quad.y*q.x + 2.*quad.z*q.y;
  vec3 skinNormal = normalize(forward - (slopeX*eyeRight - slopeY*eyeUp)/.165);
  objectNormal = normalize(mix(objectNormal,skinNormal,mix(.91,1.,naiwaSmileEye)*influence));
  float shift = clamp(depth - dot(eyeOffset,forward),mix(-.027,-.032,naiwaSmileEye),mix(.005,.006,naiwaSmileEye));
  lidShift = forward * shift * mix(.83,.98,naiwaSmileEye)*influence;
}
`;

const EYE_FRAGMENT =
  EYE_FRAME +
  `
if (dot(eyeOffset, eyeOffset) < .0081 && naiwaEyeReady > .5) {
  vec2 eye = vec2(dot(eyeOffset, eyeRight), -dot(eyeOffset, eyeUp)) / .165 + .5;
  float side = step(0., vNaiwaBind.x);
  vec2 atlas = vec2((eye.x + side) * .5, eye.y);
  vec4 original = texture2D(naiwaEye, atlas);
  vec2 irisCenter = vNaiwaBind.x < 0. ? vec2(.508,.434) : vec2(.500,.453);
  vec2 travel = mix(naiwaLeftShift,naiwaRightShift,side);
  vec3 viewPoint = (naiwaEyeView*vec4(vNaiwaBind,1.)).xyz;
  vec3 planeShift = vec3(travel*(-viewPoint.z),0.);
  vec3 sourcePoint = eyeOffset - mat3(naiwaEyeInverse)*planeShift;
  vec3 ray = normalize(mat3(naiwaEyeInverse)*(viewPoint-planeShift));
  vec3 front = cross(eyeRight,eyeUp);
  vec3 stepDir = vec3(dot(ray,eyeRight),-dot(ray,eyeUp),dot(ray,front));
  vec3 chart = vec3(dot(sourcePoint,eyeRight),-dot(sourcePoint,eyeUp),dot(sourcePoint,front));
  for (int iteration=0; iteration<4; ++iteration) {
    vec2 addr = clamp(chart.xy/.165+.5,.002,.998);
    vec3 surface = texture2D(naiwaEyeDepth,vec2((addr.x+side)*.5,addr.y)).rgb;
    float residual = chart.z-(surface.r*.16-.08);
    float slope = stepDir.z-dot(stepDir.xy,(surface.gb-.5)*4.);
    chart -= stepDir*clamp(residual/min(slope,-.10),-.035,.035);
  }
  vec2 shifted = clamp(chart.xy/.165+.5,vec2(.002),vec2(.998));
  vec2 movingUv = vec2((shifted.x+side)*.5,shifted.y);
  vec3 fixedBed = texture2D(naiwaIrisBed,vec2(atlas.x,.5*atlas.y)).rgb;
  float oldInk = texture2D(naiwaIrisBed,vec2(atlas.x,.5+.5*atlas.y)).a;
  fixedBed = mix(original.rgb,fixedBed,smoothstep(0.,.065,oldInk));
  vec4 ink = texture2D(naiwaIrisBed,vec2(movingUv.x,.5+.5*movingUv.y));
  float moving = smoothstep(0.,.002,length(planeShift))*(1.-smoothstep(.94,.997,naiwaBlink));
  vec3 eyeColor = mix(original.rgb,mix(fixedBed,ink.rgb,ink.a),moving);
  // Use the pupil atlas so the gloss follows gaze and is occluded by the lid.
  vec2 pupil = mix(eye,shifted,moving) - mix(vec2(.581,.485),vec2(.452,.500),side);
  float irisRim = 1.-smoothstep(.002,.018,abs(length(pupil)-.155));
  float glint = 1.-smoothstep(.012,.039,length(pupil+vec2(.042,.057)));
  eyeColor = mix(eyeColor*vec3(.86,.97,.89),vec3(1.,.975,.86),.29*irisRim+.96*glint);
  diffuseColor.rgb = mix(diffuseColor.rgb,max(eyeColor,vec3(0.)),original.a);

  float curve = .10 * (eye.x - .5) * (eye.x - .5) * 4.;
  float lidTop = mix(-.10, .535 + curve, naiwaBlink);
  float lidBottom = mix(1.12, .526 + curve, naiwaBlink);
  float u = (eye.x - irisCenter.x) / .338;
  vec3 localView = normalize(mat3(naiwaEyeInverse)*(-viewPoint));
  float cornerTilt = .018 + .23*smoothstep(.06,.64,localView.y);
  float arch = irisCenter.y - .059 + .091*u*u + cornerTilt*(2.*side-1.)*u;
  float smileForm = smoothstep(0.,.28,naiwaSmileEye);
  lidTop = mix(lidTop,mix(irisCenter.y-.49,arch,naiwaBlink),smileForm);
  lidBottom = mix(lidBottom,mix(irisCenter.y+.46,arch,naiwaBlink),smileForm);
  float covered = max(1. - smoothstep(lidTop-.014,lidTop+.014,eye.y),
                      smoothstep(lidBottom-.014,lidBottom+.014,eye.y));
  covered = mix(covered,1.,smoothstep(.968,.998,naiwaBlink));
  vec3 lidColor = vec3(.629,.309,.0103);
  float crease = (1.-smoothstep(.005,.028,abs(eye.y - .533 - curve))) * smoothstep(.82,.99,naiwaBlink);
  float lidMask = original.a;
  if (naiwaBlink>.75) {
    vec2 towardCenter = (irisCenter - eye)*mix(.040,.13,naiwaSmileEye);
    float rim = texture2D(naiwaEye,atlas+towardCenter*vec2(.5,1.)).a;
    lidMask = mix(lidMask,max(lidMask,rim),smoothstep(.75,.98,naiwaBlink));
  }
  vec3 skin = lidColor * (1.-.52*crease*(1.-smileForm));
  float taper = max(0.,1.-u*u);
  float thickness = .040*sqrt(taper);
  float creaseY = eye.y-arch;
  float aa = max(.0015,fwidth(eye.y-arch)*.7);
  float edges = smoothstep(0.,.36,taper)*smoothstep(.57,.97,naiwaSmileEye);
  float slit = (1.-smoothstep(thickness*.64-aa,thickness+.009+aa,abs(creaseY))) * edges;
  float foldDistance = (creaseY+.013)/.064;
  float rollDistance = (creaseY-.064)/.045;
  float foldShadow = exp(-foldDistance*foldDistance)*edges;
  float lidRoll = exp(-rollDistance*rollDistance)*edges;
  skin *= 1.-.20*foldShadow + .065*lidRoll;
  skin = mix(skin,vec3(.023,.012,.006),slit);
  smileNormalMask = (1.-smoothstep(.345,.485,length(eye-irisCenter)))*naiwaSmileEye;
  diffuseColor.rgb = mix(diffuseColor.rgb, skin, covered * lidMask);
}
`;

// Golden skin albedo (#FBAE05 bright face), bind-space white belly oval, and brown feet
// matching the finalized A-sculpt golden Naiwa in naiwaDeskGlbDev.ts.
const SKIN_FRAGMENT = `
vec3 skinTone = diffuseColor.rgb;
vec3 goldenSkin = vec3(.818,.352,.00065);
float yellow = smoothstep(.15,.42,skinTone.r-skinTone.b)*smoothstep(.08,.24,skinTone.g);
skinTone = mix(skinTone, goldenSkin*(skinTone.r/.629), yellow);
float torso = (1.-smoothstep(.04,.43,vNaiwaLimb)) *
              smoothstep(.54,.65,vNaiwaBind.y)*(1.-smoothstep(1.47,1.56,vNaiwaBind.y)) *
              smoothstep(-.07,.01,vNaiwaBind.z);
if (torso > 0.) {
  float angle = atan(vNaiwaBind.x,max(.001,vNaiwaBind.z));
  vec2 oval = vec2(angle/1.28,(vNaiwaBind.y-1.081+.016*angle*angle)/.325);
  float edge = dot(oval,oval);
  float bib = 1.-smoothstep(.971,1.029,edge);
  yellow = mix(yellow, 1.-bib, torso);
  vec3 body = mix(goldenSkin,vec3(.835,.739,.630),bib);
  skinTone = mix(skinTone,body,torso);
}
float foot = 1.-smoothstep(.065,.133,vNaiwaBind.y);
yellow *= 1.-foot;
skinTone = mix(skinTone,vec3(.067,.040,.022)+skinTone*.035,foot*.97);
diffuseColor.rgb = skinTone;
`;

const MOUTH_FRAME = `
float mouthCurve = 1.7418 + 1.50*vNaiwaBind.x*vNaiwaBind.x;
float mouthDy = vNaiwaBind.y - mouthCurve;
float mouthX = vNaiwaBind.x / mix(.079,.102,naiwaLaugh);
float mouthSpan = pow(max(0.,1.-mouthX*mouthX),.72) * smoothstep(.165,.193,vNaiwaBind.z);
`;

const MOUTH_VERTEX =
  MOUTH_FRAME +
  `
if (naiwaLaugh>.001 && mouthSpan>.0 && abs(mouthDy)<.10) {
  float upper = smoothstep(-.008,.006,mouthDy);
  float falloff = 1.-smoothstep(.008,.10,abs(mouthDy));
  float movement = naiwaLaugh * mouthSpan * falloff;
  transformed.y += mix(-.040,.009,upper) * movement;
}
vNaiwaLipY = transformed.y;
`;

const MOUTH_FRAGMENT =
  MOUTH_FRAME +
  `
if (naiwaLaugh>.001 && mouthSpan>.001 && abs(mouthDy)<.090) {
  float opening = mouthSpan * naiwaLaugh;
  float raised = (.025 + .012*(1.-mouthX*mouthX)) * opening;
  float lowered = -.079 * opening;
  float lip = vNaiwaLipY - mouthCurve;
  float edge = max(.0002,.65*fwidth(lip));
  float inside = smoothstep(lowered-edge,lowered+edge,lip) * (1.-smoothstep(raised-edge,raised+edge,lip));
  float height = clamp((lip-lowered)/max(.0001, raised-lowered),0.,1.);
  vec3 cavity = mix(vec3(.017,.005,.006),vec3(.003,.001,.002),smoothstep(.02,.56,height));

  float cheek = abs(mouthX);
  float upperTooth = cos(3.141593 * (mouthX*7.2 + .08*mouthX*mouthX));
  float upperCrown = .0090 + .0060*sqrt(max(0.,.5+.5*upperTooth));
  float upperRoot = .0025 + .005*cheek*cheek;
  float fromUpper = raised - lip;
  float upperRow = smoothstep(upperRoot-edge,upperRoot+edge,fromUpper)
                 * (1.-smoothstep(upperRoot+upperCrown-edge,upperRoot+upperCrown+edge,fromUpper))
                 * (1.-smoothstep(.77,.86,cheek));
  float lowerTooth = cos(3.141593 * (mouthX*6.6 + .13));
  float lowerJoint = 1.-smoothstep(-1.,-.82,lowerTooth);
  float lowerCrown = .0120 + .0035*sqrt(max(0.,.5+.5*lowerTooth)) - .0025*lowerJoint;
  float lowerRoot = .0040 + .008*cheek*cheek;
  float fromLower = lip - lowered;
  float lowerRow = smoothstep(lowerRoot-edge,lowerRoot+edge,fromLower)
                 * (1.-smoothstep(lowerRoot+lowerCrown-edge,lowerRoot+lowerCrown+edge,fromLower))
                 * (1.-smoothstep(.41,.48,cheek));
  float enamelLight = (.34 + .66*smoothstep(upperRoot,upperRoot+.011,fromUpper)) * (1.-.28*cheek*cheek);
  vec3 upperEnamel = vec3(.72,.61,.56)*enamelLight*(.94+.06*upperTooth);
  vec3 lowerEnamel = vec3(.66,.54,.47)*(.65+.35*smoothstep(lowerRoot,lowerRoot+.007,fromLower))*(1.-.32*lowerJoint);
  cavity = mix(cavity,upperEnamel,upperRow*smoothstep(.12,.40,opening));
  cavity = mix(cavity,lowerEnamel,lowerRow*smoothstep(.24,.55,opening));
  oralMask = inside * smoothstep(.025,.18,opening);
  oralNormal = normalize(mat3(naiwaEyeView)*vec3(.66*mouthX, .10*(lowerRow-upperRow), 1.));
  diffuseColor.rgb = mix(diffuseColor.rgb,cavity,oralMask);
}
`;

interface NaiwaFaceController {
  update(x: number, y: number, closure: number, laughOpen?: number, focus?: number, smileClosure?: number): void;
  dispose(): void;
}

function createNaiwaPianoFace(scene: THREE.Object3D, shell: EyeShellEntry[]): NaiwaFaceController {
  const loader = new THREE.TextureLoader();
  const eyeReady = { value: 0 };
  let loaded = 0;
  const onMap = () => {
    if (++loaded === 3) eyeReady.value = 1;
  };
  const patch = loader.load(eyeIrisUrl, onMap);
  patch.colorSpace = THREE.SRGBColorSpace;
  patch.flipY = false;
  const irisBed = loader.load(eyeLayersUrl, onMap);
  irisBed.colorSpace = THREE.SRGBColorSpace;
  irisBed.flipY = false;
  const eyeDepth = loader.load(eyeDepthUrl, onMap);
  eyeDepth.flipY = false;
  eyeDepth.minFilter = THREE.LinearFilter;
  eyeDepth.generateMipmaps = false;

  const normalsReady = { value: 0 };
  const domeNormals = loader.load(eyeNormalsUrl, () => {
    normalsReady.value = 1;
  });
  domeNormals.flipY = false;

  const projection = new PairedEyeProjection(shell);
  const gaze = { value: new THREE.Vector2() };
  const gazeDepth = { value: 0 };
  let cursorFocus = 0;
  const blink = { value: 0 };
  const laugh = { value: 0 };
  const smileEye = { value: 0 };

  const materials = new Set<THREE.MeshStandardMaterial>();
  scene.traverse((node) => {
    if (!(node as THREE.Mesh).isMesh) return;
    const mesh = node as THREE.SkinnedMesh;
    if (mesh.isSkinnedMesh) {
      // Tag full arm/hand/digit mask so brown 3-fingered hands crossing the white belly never recolour.
      const joints = mesh.geometry.getAttribute('skinIndex');
      const weights = mesh.geometry.getAttribute('skinWeight');
      if (joints && weights && !mesh.geometry.getAttribute('naiwaLimbMask')) {
        const limbMask = new Uint8Array(weights.count);
        const isArmBone = mesh.skeleton.bones.map(
          ({ name }) =>
            name.endsWith('UpperArm') ||
            name.endsWith('LowerArm') ||
            name.endsWith('Hand') ||
            name.includes('Digit'),
        );
        for (let i = 0; i < weights.count; i++) {
          let sum = 0;
          for (let j = 0; j < 4; j++) {
            if (isArmBone[joints.getComponent(i, j)]) {
              sum += weights.getComponent(i, j);
            }
          }
          limbMask[i] = Math.round(255 * Math.min(1, sum));
        }
        mesh.geometry.setAttribute('naiwaLimbMask', new THREE.BufferAttribute(limbMask, 1, true));
      }
      const headIndex = mesh.skeleton.bones.findIndex((b) => b.name === 'head');
      if (headIndex >= 0) {
        const oldRender = mesh.onBeforeRender;
        mesh.onBeforeRender = function (...args) {
          oldRender.apply(this, args);
          projection.update(args[2], mesh, headIndex, gaze.value, gazeDepth.value, cursorFocus);
        };
      }
    }
    const m = mesh.material;
    for (const mat of Array.isArray(m) ? m : [m]) {
      if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        materials.add(mat as THREE.MeshStandardMaterial);
      }
    }
  });

  for (const material of materials) {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.naiwaEye = { value: patch };
      shader.uniforms.naiwaIrisBed = { value: irisBed };
      shader.uniforms.naiwaEyeDepth = { value: eyeDepth };
      shader.uniforms.naiwaEyeView = { value: projection.view };
      shader.uniforms.naiwaEyeInverse = { value: projection.inverse };
      shader.uniforms.naiwaLeftShift = { value: projection.shift[0] };
      shader.uniforms.naiwaRightShift = { value: projection.shift[1] };
      shader.uniforms.naiwaEyeReady = eyeReady;
      shader.uniforms.naiwaEyeNormals = { value: domeNormals };
      shader.uniforms.naiwaEyeNormalsReady = normalsReady;
      shader.uniforms.naiwaGaze = gaze;
      shader.uniforms.naiwaGazeDepth = gazeDepth;
      shader.uniforms.naiwaBlink = blink;
      shader.uniforms.naiwaLaugh = laugh;
      shader.uniforms.naiwaSmileEye = smileEye;
      const varying =
        '\nvarying vec3 vNaiwaBind;\nvarying float vNaiwaLipY;\nvarying float vNaiwaLimb;\nuniform float naiwaBlink;\nuniform float naiwaLaugh;\nuniform float naiwaSmileEye;';
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>' +
            varying +
            '\nattribute float naiwaLimbMask;\nuniform sampler2D naiwaEyeNormals;\nuniform float naiwaEyeNormalsReady;',
        )
        .replace(
          '#include <beginnormal_vertex>',
          '#include <beginnormal_vertex>\nvNaiwaBind = position;\nvNaiwaLimb = naiwaLimbMask;\n' + LID_VERTEX,
        )
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += lidShift;\n' + MOUTH_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>' +
            varying +
            '\nuniform sampler2D naiwaEye, naiwaIrisBed, naiwaEyeDepth;\nuniform float naiwaEyeReady;\nuniform mat4 naiwaEyeView, naiwaEyeInverse;\nuniform vec2 naiwaLeftShift, naiwaRightShift;',
        )
        .replace(
          '#include <map_fragment>',
          '#include <map_fragment>\nfloat smileNormalMask=0., oralMask=0.; vec3 oralNormal=vec3(0.,0.,1.);\n' +
            EYE_FRAGMENT +
            MOUTH_FRAGMENT,
        )
        .replace('#include <color_fragment>', '#include <color_fragment>\n' + SKIN_FRAGMENT)
        .replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance = diffuseColor.rgb * 0.17 * (1. - 0.86 * oralMask);',
        )
        .replace(
          '#include <normal_fragment_maps>',
          'vec3 smoothLidNormal=normal;\n#include <normal_fragment_maps>\nnormal=normalize(mix(mix(normal,smoothLidNormal,smileNormalMask),oralNormal,oralMask));',
        )
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
          vec3 glossTint = mix(vec3(1.),vec3(1.,.76,.05),yellow) * (1.-.88*oralMask);
          reflectedLight.directSpecular *= glossTint;
          reflectedLight.indirectSpecular *= glossTint;`,
        );
    };
    material.customProgramCacheKey = () => 'kurocat-naiwa-piano-face-gold-v1';
    material.needsUpdate = true;
  }

  return {
    update(x, y, closure, laughOpen = 0, focus = 0.85, smileClosure = 0) {
      gaze.value.set(clamp(x, -1, 1), clamp(y, -1, 1));
      gazeDepth.value = 0;
      cursorFocus = focus;
      blink.value = clamp(closure, 0, 1);
      laugh.value = clamp(laughOpen, 0, 1);
      smileEye.value = clamp(smileClosure, 0, 1);
    },
    dispose() {
      patch.dispose();
      irisBed.dispose();
      eyeDepth.dispose();
      domeNormals.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// Miniature Concert Bowtie & Chopin Pearl Cravat Mounted on Naiwa's Chest Bone
// ---------------------------------------------------------------------------
function makeMiniBowtie(frontHex: number, backHex: number): THREE.Group {
  const grp = new THREE.Group();
  const frontMat = new THREE.MeshStandardMaterial({
    color: frontHex,
    roughness: 0.28,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });
  const backMat = new THREE.MeshStandardMaterial({
    color: backHex,
    roughness: 0.36,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });

  const makeWing = (dir: -1 | 1, sx: number, sy: number, depth: number) => {
    const sh = new THREE.Shape();
    sh.moveTo(dir * 0.012, 0.014 * sy);
    sh.bezierCurveTo(dir * 0.058 * sx, 0.048 * sy, dir * 0.125 * sx, 0.078 * sy, dir * 0.155 * sx, 0.056 * sy);
    sh.bezierCurveTo(dir * 0.168 * sx, 0.022 * sy, dir * 0.168 * sx, -0.022 * sy, dir * 0.155 * sx, -0.056 * sy);
    sh.bezierCurveTo(dir * 0.125 * sx, -0.078 * sy, dir * 0.058 * sx, -0.048 * sy, dir * 0.012, -0.014 * sy);
    sh.closePath();
    const g = new THREE.ExtrudeGeometry(sh, {
      depth,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.004,
      bevelSegments: 2,
    });
    g.translate(0, 0, -depth * 0.5);
    return g;
  };

  for (const dir of [-1, 1] as const) {
    const back = new THREE.Mesh(makeWing(dir, 1.0, 1.0, 0.012), backMat);
    back.position.z = -0.008;
    back.rotation.y = dir * -0.18;
    grp.add(back);

    const front = new THREE.Mesh(makeWing(dir, 0.86, 0.80, 0.011), frontMat);
    front.position.z = 0.006;
    front.rotation.y = dir * -0.06;
    grp.add(front);
  }
  const knotGeo = new THREE.BoxGeometry(0.038, 0.050, 0.032);
  const knot = new THREE.Mesh(knotGeo, frontMat);
  knot.position.z = 0.005;
  grp.add(knot);
  return grp;
}

/** Tailored matte-black silk necktie curved to hug Naiwa's round belly cleanly with a gold tie bar. */
function makeMiniNecktie(): THREE.Group {
  const grp = new THREE.Group();
  const silkFrontMat = new THREE.MeshStandardMaterial({
    color: 0x202533,
    roughness: 0.26,
    metalness: 0.14,
    side: THREE.DoubleSide,
  });
  const silkDarkMat = new THREE.MeshStandardMaterial({
    color: 0x11141d,
    roughness: 0.34,
    metalness: 0.10,
    side: THREE.DoubleSide,
  });
  const goldClipMat = new THREE.MeshStandardMaterial({
    color: 0xe6c36e,
    roughness: 0.22,
    metalness: 0.86,
  });

  // 1) Crisp trapezoidal Windsor knot
  const knotShape = new THREE.Shape();
  knotShape.moveTo(-0.036, 0.026);
  knotShape.lineTo(0.036, 0.026);
  knotShape.lineTo(0.024, -0.026);
  knotShape.lineTo(-0.024, -0.026);
  knotShape.closePath();
  const knotGeo = new THREE.ExtrudeGeometry(knotShape, {
    depth: 0.020,
    bevelEnabled: true,
    bevelThickness: 0.006,
    bevelSize: 0.005,
    bevelSegments: 2,
  });
  knotGeo.translate(0, 0, -0.010);
  const knot = new THREE.Mesh(knotGeo, silkFrontMat);
  knot.position.set(0, 0.008, 0.012);
  knot.rotation.x = 0.20;
  grp.add(knot);

  // 2) Gently curved silk blade following Naiwa's rounded chest-to-belly slope (zero belly clipping!)
  const bladeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.016, 0.014),
    new THREE.Vector3(0, -0.095, 0.056),
    new THREE.Vector3(0, -0.185, 0.094),
    new THREE.Vector3(0, -0.268, 0.118),
  ]);
  const segs = 14;
  const bladePositions: number[] = [];
  const bladeIndices: number[] = [];
  const halfWidths: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    let hw: number;
    if (t < 0.78) {
      // Gently widens from knot (0.022) to full blade (0.044)
      hw = mix(0.022, 0.044, t / 0.78);
    } else {
      // Pointed classic diamond tip
      hw = mix(0.044, 0.001, (t - 0.78) / 0.22);
    }
    halfWidths.push(hw);
  }
  const thickness = 0.009;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const p = bladeCurve.getPoint(t);
    const tang = bladeCurve.getTangent(t).normalize();
    // Outward normal in YZ plane (pointing +Z / slightly +Y)
    const nrm = new THREE.Vector3(0, tang.z, -tang.y).normalize();
    const hw = halfWidths[i];
    const ridgeLift = t < 0.85 ? 0.003 : 0.001;
    // Front 3 verts (left, center ridge, right) + Back 2 verts (left, right)
    const fL = p.clone().addScaledVector(nrm, thickness * 0.5);
    fL.x = -hw;
    const fC = p.clone().addScaledVector(nrm, thickness * 0.5 + ridgeLift);
    fC.x = 0;
    const fR = p.clone().addScaledVector(nrm, thickness * 0.5);
    fR.x = hw;
    const bL = p.clone().addScaledVector(nrm, -thickness * 0.5);
    bL.x = -hw * 0.92;
    const bR = p.clone().addScaledVector(nrm, -thickness * 0.5);
    bR.x = hw * 0.92;
    bladePositions.push(
      fL.x, fL.y, fL.z,
      fC.x, fC.y, fC.z,
      fR.x, fR.y, fR.z,
      bL.x, bL.y, bL.z,
      bR.x, bR.y, bR.z,
    );
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 5;
    const b = (i + 1) * 5;
    // Front left & right facets
    bladeIndices.push(a + 0, b + 0, b + 1, a + 0, b + 1, a + 1);
    bladeIndices.push(a + 1, b + 1, b + 2, a + 1, b + 2, a + 2);
    // Side walls
    bladeIndices.push(a + 3, b + 3, b + 0, a + 3, b + 0, a + 0);
    bladeIndices.push(a + 2, b + 2, b + 4, a + 2, b + 4, a + 4);
    // Back face
    bladeIndices.push(a + 4, b + 4, b + 3, a + 4, b + 3, a + 3);
  }
  const bladeGeo = new THREE.BufferGeometry();
  bladeGeo.setAttribute('position', new THREE.Float32BufferAttribute(bladePositions, 3));
  bladeGeo.setIndex(bladeIndices);
  bladeGeo.computeVertexNormals();
  grp.add(new THREE.Mesh(bladeGeo, silkDarkMat));

  // 3) Subtle brushed champagne-gold tie clip
  const clipPt = bladeCurve.getPoint(0.42);
  const clipTang = bladeCurve.getTangent(0.42).normalize();
  const clipNrm = new THREE.Vector3(0, clipTang.z, -clipTang.y).normalize();
  const clip = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.0085, 0.007), goldClipMat);
  clip.position.copy(clipPt).addScaledVector(clipNrm, thickness * 0.5 + 0.005);
  clip.position.x = 0.008;
  clip.rotation.x = -Math.atan2(clipNrm.y, clipNrm.z);
  grp.add(clip);

  return grp;
}

function makeMiniCravat(): THREE.Group {
  const grp = new THREE.Group();
  const silkMat = new THREE.MeshStandardMaterial({
    color: 0xfffcf4,
    roughness: 0.34,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const silkMidMat = new THREE.MeshStandardMaterial({
    color: 0xf1e8d9,
    roughness: 0.40,
    metalness: 0.05,
    side: THREE.DoubleSide,
  });
  const silverMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f2,
    roughness: 0.20,
    metalness: 0.88,
  });
  const pearlMat = new THREE.MeshStandardMaterial({
    color: 0xfffaf0,
    roughness: 0.14,
    metalness: 0.16,
  });

  // 2-tier scalloped silk cascade + oval pearl silver brooch
  const makeTier = (w: number, h: number, z: number, mat: THREE.Material) => {
    const sh = new THREE.Shape();
    sh.moveTo(-w * 0.45, 0);
    sh.lineTo(w * 0.45, 0);
    sh.quadraticCurveTo(w * 0.58, -h * 0.55, w * 0.36, -h);
    sh.quadraticCurveTo(w * 0.16, -h * 0.86, 0, -h * 1.05);
    sh.quadraticCurveTo(-w * 0.16, -h * 0.86, -w * 0.36, -h);
    sh.quadraticCurveTo(-w * 0.58, -h * 0.55, -w * 0.45, 0);
    sh.closePath();
    const m = new THREE.Mesh(
      new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 }),
      mat,
    );
    m.position.set(0, 0.01, z);
    m.rotation.x = 0.34;
    return m;
  };
  grp.add(makeTier(0.24, 0.22, 0.008, silkMidMat));
  grp.add(makeTier(0.18, 0.14, 0.024, silkMat));

  const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.0065, 8, 18), silverMat);
  bezel.scale.set(0.84, 1.12, 0.72);
  bezel.position.set(0, -0.004, 0.040);
  grp.add(bezel);
  const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.027, 14, 10), pearlMat);
  pearl.scale.set(0.84, 1.12, 0.62);
  pearl.position.set(0, -0.004, 0.042);
  grp.add(pearl);
  return grp;
}

// ---------------------------------------------------------------------------
// Main Standalone 3D Naiwa Concert Grand Pianist Controller
// ---------------------------------------------------------------------------
export class PianoNaiwa3D {
  public readonly group = new THREE.Group();
  private readonly modelHost = new THREE.Group();
  private readonly lightGroup = new THREE.Group();
  private readonly rotator = new CharacterSpaceBoneRotator();

  private rig: GlbHumanoidRig | null = null;
  // Pianist's anatomical LEFT hand (Bass, +X) = rig.viewerRightArm (side = +1)
  private leftBassArm: PianoArmIK | null = null;
  // Pianist's anatomical RIGHT hand (Treble, -X) = rig.viewerLeftArm (side = -1)
  private rightTrebleArm: PianoArmIK | null = null;
  private face: NaiwaFaceController | null = null;

  private attireMount: THREE.Group | null = null;
  private blackBowtie: THREE.Group | null = null;
  private blackNecktie: THREE.Group | null = null;
  private cravatMesh: THREE.Group | null = null;

  private active = false;
  private loading = false;
  private failed = false;
  private disposed = false;

  // Standing flush on stage floor (FLOOR_Y = 0.0) directly behind the grand piano keybed:
  // Belly front stays ~6cm clear of wooden keybed front (Z=0.438), fingertips sit right at key height (Y~0.95)!
  private readonly hostScale = 1.02;
  private readonly baseHostZ = -0.14;
  private bodySlideX = 0;

  // Phase-accumulated clocks & blink state
  private elapsed = 0;
  private breathPhase = 0;
  private nextBlinkAt = 2.8;
  private blinkTimer = -1;
  private smEyeX = 0;
  private smEyeY = -0.35;
  private smSmile = 0;
  private smMouth = 0;

  private lastFingerL: 0 | 1 | 2 = 1;
  private lastFingerR: 0 | 1 | 2 = 1;
  private lastHitL = -9999;
  private lastHitR = -9999;

  private readonly tmpGoalL = new THREE.Vector3();
  private readonly tmpGoalR = new THREE.Vector3();

  constructor(
    parentRoot: THREE.Group,
    private readonly onLoaded?: () => void,
  ) {
    this.group.name = 'PianoNaiwa3D';
    this.group.visible = false;

    // Harmonized golden clay studio lights matching A-sculpt golden Naiwa (#FBAE05)
    // (balanced against PianoStage3D's 2 concert PointLights so ivory keys never blow out)
    const hemi = new THREE.HemisphereLight(0xffffff, 0x707b96, 0.92);
    const key = new THREE.DirectionalLight(0xfffcf4, 1.38);
    key.position.set(2.2, 4.3, 3.3);
    const fill = new THREE.DirectionalLight(0xe4f0ff, 0.44);
    fill.position.set(-3.0, 2.0, 2.8);
    const rim = new THREE.DirectionalLight(0xfff3cd, 0.68);
    rim.position.set(0.0, 2.8, -3.5);
    this.lightGroup.add(hemi, key, fill, rim);
    this.lightGroup.visible = false;
    this.group.add(this.lightGroup);

    this.modelHost.name = 'PianoNaiwaModelHost';
    this.modelHost.scale.setScalar(this.hostScale);
    this.modelHost.position.set(0, 0, this.baseHostZ);
    this.group.add(this.modelHost);

    parentRoot.add(this.group);
  }

  public isReady(): boolean {
    return this.rig !== null && !this.disposed;
  }

  public setActive(active: boolean): void {
    this.active = active;
    const show = active && this.rig !== null;
    this.group.visible = show;
    this.lightGroup.visible = show;
    if (active) {
      if (!this.rig && !this.loading && !this.failed && !this.disposed) {
        this.startLoading();
      } else if (this.rig) {
        this.leftBassArm?.restart();
        this.rightTrebleArm?.restart();
      }
    }
  }

  private startLoading(): void {
    this.loading = true;
    const shell = (Array.isArray(eyeShellRaw) ? eyeShellRaw : []) as EyeShellEntry[];
    loadGlbModel(naiwaGlbUrl, {
      isCancelled: () => this.disposed,
      materialTuning: false,
    })
      .then(({ rig }) => {
        if (this.disposed) {
          disposeGlbObject(rig.scene);
          return;
        }
        if (!rig.viewerLeftArm || !rig.viewerRightArm) {
          throw new Error('Missing viewer arm chains in Naiwa GLB');
        }
        this.rig = rig;
        this.modelHost.add(rig.scene);
        this.modelHost.updateMatrixWorld(true);

        // Warm matte clay surface calibration matching 5217 look
        const seen = new Set<THREE.Material>();
        rig.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || !m.material) return;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            if (!mat || seen.has(mat)) continue;
            seen.add(mat);
            if ((mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              const std = mat as THREE.MeshStandardMaterial;
              std.roughness = Math.max(std.roughness, 0.72);
              std.metalness = 0.0;
              std.envMapIntensity = 0;
              std.emissive.setRGB(1, 1, 1);
              std.emissiveIntensity = 0.17;
            }
            mat.clippingPlanes = [];
            mat.needsUpdate = true;
          }
        });

        // Anatomical mapping (facing +Z):
        // - Pianist LEFT hand (Bass, +X) = viewerRightArm (leftUpperArm bone chain, side = +1)
        // - Pianist RIGHT hand (Treble, -X) = viewerLeftArm (rightUpperArm bone chain, side = -1)
        this.leftBassArm = new PianoArmIK(rig, rig.viewerRightArm, this.modelHost, 1);
        this.rightTrebleArm = new PianoArmIK(rig, rig.viewerLeftArm, this.modelHost, -1);

        if (shell.length >= 2) {
          this.face = createNaiwaPianoFace(rig.scene, shell);
        }

        // Mount miniature concert black bowtie, black silk necktie & Chopin pearl cravat onto Naiwa's chest bone right below chin!
        if (rig.bones.chest) {
          const mount = new THREE.Group();
          // Chest bone origin is Y=1.24; neck crease is around Y=1.50 (+0.26), front contour Z≈+0.255
          mount.position.set(0, 0.26, 0.255);
          // Default 'white-tie' slot uses obsidian black silk bowtie on Naiwa (pops crisply against sunny yellow & cream belly!)
          this.blackBowtie = makeMiniBowtie(0x1f2432, 0x0e1118);
          this.blackBowtie.scale.setScalar(0.90);
          // 'white-tux' slot uses a sculpted curved matte-black silk necktie with a gold tie bar
          this.blackNecktie = makeMiniNecktie();
          this.blackNecktie.scale.setScalar(1.0);
          this.cravatMesh = makeMiniCravat();
          this.cravatMesh.scale.setScalar(0.95);
          mount.add(this.blackBowtie, this.blackNecktie, this.cravatMesh);
          rig.bones.chest.add(mount);
          this.attireMount = mount;
        }

        this.loading = false;
        const show = this.active;
        this.group.visible = show;
        this.lightGroup.visible = show;
        this.onLoaded?.();
      })
      .catch((err) => {
        this.loading = false;
        this.failed = true;
        console.warn('[KuroCat Piano] Could not load 3D Naiwa GLB:', err);
      });
  }

  private syncAttire(attire: PianoAttireId): void {
    if (!this.attireMount) return;
    if (this.blackBowtie) this.blackBowtie.visible = attire === 'white-tie';
    if (this.blackNecktie) this.blackNecktie.visible = attire === 'white-tux';
    if (this.cravatMesh) this.cravatMesh.visible = attire === 'chopin-cravat';
  }

  public update(
    dt: number,
    perf: ClassicalPianoPerformance,
    headYawBias: number,
    privacyMode = false,
  ): void {
    if (this.disposed || !this.active) return;
    if (!this.rig || !this.leftBassArm || !this.rightTrebleArm) {
      if (!this.loading && !this.failed) this.startLoading();
      return;
    }

    const safeDt = clamp(dt, 0.001, 0.05);
    this.elapsed += safeDt;
    const rig = this.rig;
    this.syncAttire(perf.attire);

    // Phase-accumulated breathing & musical groove (NEVER elapsed * dynamicFreq!)
    const sway = Math.sin(perf.swayPhase);
    const swayEnergy = perf.swayEnergy;
    const breathFreq = 1.85 + swayEnergy * 1.15;
    this.breathPhase = (this.breathPhase + safeDt * breathFreq) % TWO_PI;
    const breath = Math.sin(this.breathPhase);

    // Smooth concert-pianist lateral glide so BOTH hands reach wide octaves cleanly with natural elbows!
    const pawL = perf.paws.L;
    const pawR = perf.paws.R;
    const rawXL = (0.5 - pawL.x) * KEYBED_WIDTH; // Bass (+X)
    const rawXR = (0.5 - pawR.x) * KEYBED_WIDTH; // Treble (-X)
    const midKeyX = (rawXL + rawXR) * 0.5;
    const targetSlideX = clamp(midKeyX * 0.42, -0.24, 0.24);
    this.bodySlideX += (targetSlideX - this.bodySlideX) * approach(5.2, safeDt);

    const bounceY = Math.abs(Math.sin(perf.swayPhase * 2)) * 0.012 * swayEnergy;
    this.modelHost.scale.setScalar(this.hostScale);
    this.modelHost.position.set(
      this.bodySlideX,
      bounceY + breath * 0.003,
      this.baseHostZ,
    );
    this.modelHost.updateMatrixWorld(true);

    const soulful = perf.soulfulAmt;
    // Natural blinking + serene soulful closed eyes (or soft smile on bright non-soulful peaks!)
    if (soulful < 0.20 && perf.blissAmt < 0.30 && this.elapsed >= this.nextBlinkAt && this.blinkTimer < 0) {
      this.blinkTimer = 0;
      this.nextBlinkAt = this.elapsed + 3.0 + Math.random() * 3.2;
    }
    let blinkAmt = 0;
    if (this.blinkTimer >= 0) {
      this.blinkTimer += safeDt;
      const p = this.blinkTimer / 0.16;
      if (p >= 1) this.blinkTimer = -1;
      else blinkAmt = Math.sin(p * Math.PI);
    }

    const goalSmile = privacyMode || soulful > 0.25 ? 0 : clamp((perf.blissAmt - 0.35) / 0.55, 0, 0.85);
    const goalMouth = privacyMode ? 0 : clamp(goalSmile * 0.16 + perf.takeoverBlend * 0.06, 0, 0.24);
    this.smSmile += (goalSmile - this.smSmile) * approach(9.5, safeDt);
    this.smMouth += (goalMouth - this.smMouth) * approach(11.0, safeDt);

    // Calm, poised torso sway & dignified head motion (with dreamy chin-lift during soulful closed eyes!)
    const forwardLean = 0.070 + swayEnergy * 0.036 - soulful * 0.032 + breath * 0.006;
    const torsoYaw = -perf.lookX * 0.045 - sway * 0.022;
    const torsoRoll = sway * (0.020 + swayEnergy * 0.024);

    const headYaw = -perf.lookX * 0.072 - sway * 0.020 + headYawBias;
    const headPitch = 0.18 - soulful * 0.18 - this.smSmile * 0.06 + Math.abs(sway) * 0.012;
    const headRoll = sway * (0.018 + swayEnergy * 0.022) + perf.soulfulDir * 0.065 * soulful;

    resetBoneToRest(rig, rig.bones.hips);
    resetBoneToRest(rig, rig.bones.spine);
    resetBoneToRest(rig, rig.bones.chest);
    resetBoneToRest(rig, rig.bones.neck);
    resetBoneToRest(rig, rig.bones.head);

    this.rotator.apply(rig, this.modelHost, rig.bones.spine, forwardLean * 0.52, torsoYaw * 0.45, torsoRoll * 0.45);
    this.rotator.apply(rig, this.modelHost, rig.bones.chest, forwardLean * 0.48, torsoYaw * 0.55, torsoRoll * 0.55);
    this.rotator.apply(rig, this.modelHost, rig.bones.neck, headPitch * 0.36, headYaw * 0.42, headRoll * 0.35);
    this.rotator.apply(rig, this.modelHost, rig.bones.head, headPitch * 0.64, headYaw * 0.58, headRoll * 0.65);

    const wantEyeX = clamp(-perf.lookX * 0.68, -0.82, 0.82);
    const wantEyeY = clamp(-0.48 + this.smSmile * 0.14, -0.75, 0.20);
    this.smEyeX += (wantEyeX - this.smEyeX) * approach(16, safeDt);
    this.smEyeY += (wantEyeY - this.smEyeY) * approach(16, safeDt);

    const lidClose = privacyMode ? 1 : clamp(Math.max(blinkAmt, soulful * 0.99, this.smSmile * 0.94), 0, 1);
    const focus = privacyMode ? 0.12 : clamp(1 - Math.max(soulful, this.smSmile) * 0.88, 0.12, 1);
    this.face?.update(
      this.smEyeX * focus,
      this.smEyeY * focus,
      lidClose,
      this.smMouth,
      focus,
      this.smSmile * (1 - soulful),
    );

    this.modelHost.updateWorldMatrix(true, true);

    // Pick natural musical pianist finger (0=Inner thumb, 1=Middle, 2=Outer pinky) per strike
    if (pawL.lastHitAt !== this.lastHitL) {
      this.lastHitL = pawL.lastHitAt;
      const relL = rawXL - (this.bodySlideX + 0.42);
      this.lastFingerL = relL < -0.14 ? 0 : relL > 0.18 ? 2 : 1;
    }
    if (pawR.lastHitAt !== this.lastHitR) {
      this.lastHitR = pawR.lastHitAt;
      const relR = (this.bodySlideX - 0.42) - rawXR;
      this.lastFingerR = relR < -0.14 ? 0 : relR > 0.18 ? 2 : 1;
    }

    // Clamp extreme outer-edge keys softly within comfortable anatomical arm reach
    const targetXL = clamp(rawXL, this.bodySlideX - 0.14, this.bodySlideX + 0.86);
    const targetZL = KEY_REAR_Z - (pawL.onBlack ? 0.24 : 0.36);
    const hoverL = (1 - pawL.press) * 0.085;
    const targetYL = KEYBED_Y + (pawL.onBlack ? 0.072 : 0.032) + hoverL - pawL.press * 0.020;
    this.tmpGoalL.set(targetXL, targetYL, targetZL);

    const targetXR = clamp(rawXR, this.bodySlideX - 0.86, this.bodySlideX + 0.14);
    const targetZR = KEY_REAR_Z - (pawR.onBlack ? 0.24 : 0.36);
    const hoverR = (1 - pawR.press) * 0.085;
    const targetYR = KEYBED_Y + (pawR.onBlack ? 0.072 : 0.032) + hoverR - pawR.press * 0.020;
    this.tmpGoalR.set(targetXR, targetYR, targetZR);

    // Pose BOTH 3-fingered piano hands with smooth pianist wrist articulation!
    this.leftBassArm.digits?.playPiano(this.lastFingerL, pawL.press, safeDt);
    const pitchL = -0.22 + (1 - pawL.press) * 0.22 + (pawL.onBlack ? 0.06 : 0);
    const yawL = clamp(-(targetXL - (this.bodySlideX + 0.36)) * 0.32, -0.35, 0.42);
    this.leftBassArm.pose(this.tmpGoalL, pitchL, yawL, 0.06, safeDt);

    this.rightTrebleArm.digits?.playPiano(this.lastFingerR, pawR.press, safeDt);
    const pitchR = -0.22 + (1 - pawR.press) * 0.22 + (pawR.onBlack ? 0.06 : 0);
    const yawR = clamp(-(targetXR - (this.bodySlideX - 0.36)) * 0.32, -0.42, 0.35);
    this.rightTrebleArm.pose(this.tmpGoalR, pitchR, yawR, -0.06, safeDt);
  }

  public dispose(): void {
    this.disposed = true;
    this.face?.dispose();
    this.face = null;
    if (this.rig) {
      disposeGlbObject(this.rig.scene);
      this.rig = null;
    }
    this.group.clear();
  }
}
