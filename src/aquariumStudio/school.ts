import * as T from 'three';
import {
  AQUARIUM_SPECIES_MAP,
  type AquariumDockSide,
  type AquariumSpeciesId,
  type AquariumSpeciesSpec,
} from '../aquariumTypes';
import { isCoopFishingCatchId } from '../fishingTypes';
import { buildCoopCatch3D } from '../coopFishProcedural';
import { buildKissingGouramiPair3D, type SplitPair3DInstance } from '../coopFishModelsA';
import { buildTwinSeadragonPair3D } from '../coopFishModelsB';
import { ATLANTIS_COLLIDER, ATLANTIS_PORTALS } from './atlantisCastle';
import { buildRibbon } from './ribbon';
import { buildStars } from './stars';
import { buildReef } from './reef';
import { D, floorHeight, H, SURFACE, TAU, W } from './water';
import type { makeShadows } from './garden';

type Layout = [x: number, y: number, z: number, size: number, roam: number];
type Route = {
  id: AquariumSpeciesId;
  basic?: Layout;
  all: Layout;
  right?: boolean;
  pace: number;
  zRadius: number;
  yWander: number;
  wanderRate: number;
};

// Full-tank 3D roaming territories: high cruisers soar above the castle into the top-left corner,
// mid/low cruisers & bottom walkers explore the wide open center, far-right, and golden crown corners,
// and generous Z depth orbits use the full 3.38-deep tank!
const routes: Route[] = [
  {
    id: 'oarfish',
    basic: [-0.30, 1.62, -0.22, 3.05, 2.70],
    all: [-0.30, 1.66, -0.32, 2.88, 2.85],
    pace: 0.11,
    zRadius: 0.78,
    yWander: 0.32,
    wanderRate: 0.14,
  },
  {
    id: 'arowana',
    basic: [0.30, 1.50, 0.16, 2.5, 2.90],
    all: [0.35, 1.56, 0.24, 2.22, 3.05],
    pace: 0.14,
    zRadius: 0.86,
    yWander: 0.36,
    wanderRate: 0.17,
  },
  {
    id: 'narwhal',
    basic: [-0.15, 1.28, -0.32, 2.08, 2.85],
    all: [-0.10, 1.32, -0.40, 1.82, 3.00],
    pace: 0.15,
    zRadius: 0.86,
    yWander: 0.34,
    wanderRate: 0.15,
  },
  {
    id: 'manta',
    basic: [1.15, 0.26, 0.12, 2.02, 2.15],
    all: [1.25, 0.22, -0.10, 1.66, 2.20],
    pace: 0.13,
    zRadius: 0.78,
    yWander: 0.54,
    wanderRate: 0.14,
  },
  {
    id: 'turtle',
    basic: [1.35, 0.06, 0.16, 1.56, 2.05],
    all: [1.45, 0.08, 0.20, 1.26, 2.15],
    pace: 0.13,
    zRadius: 0.94,
    yWander: 0.52,
    wanderRate: 0.16,
  },
  {
    id: 'puffer',
    basic: [1.25, -0.48, 0.40, 1.38, 2.15],
    all: [1.25, -0.52, 0.44, 1.12, 2.25],
    pace: 0.16,
    zRadius: 0.92,
    yWander: 0.54,
    wanderRate: 0.20,
  },
  {
    id: 'angler',
    basic: [1.30, -1.02, 0.34, 1.56, 2.10],
    all: [1.35, -1.06, 0.36, 1.28, 2.20],
    right: true,
    pace: 0.15,
    zRadius: 0.96,
    yWander: 0.46,
    wanderRate: 0.17,
  },
  {
    id: 'crab',
    basic: [1.40, 0, 0.52, 1.5, 1.85],
    all: [1.45, 0, 0.52, 1.24, 1.90],
    pace: 0.19,
    zRadius: 0.42,
    yWander: 0,
    wanderRate: 0,
  },
  {
    id: 'koi',
    all: [-0.15, 1.38, -0.38, 1.52, 3.15],
    right: true,
    pace: 0.17,
    zRadius: 0.92,
    yWander: 0.36,
    wanderRate: 0.19,
  },
  {
    id: 'salmon',
    all: [1.35, -0.82, -0.42, 1.48, 2.25],
    right: true,
    pace: 0.19,
    zRadius: 0.94,
    yWander: 0.54,
    wanderRate: 0.19,
  },
  {
    id: 'lobster',
    all: [1.45, 0, -0.48, 1.44, 1.95],
    pace: 0.14,
    zRadius: 0.44,
    yWander: 0,
    wanderRate: 0,
  },
  {
    id: 'octopus',
    all: [1.45, -1.16, -0.24, 0.94, 2.20],
    pace: 0.17,
    zRadius: 1.02,
    yWander: 0.50,
    wanderRate: 0.18,
  },
  // 9 Co-op Exclusive Fish (pure-code procedural 3D models)
  {
    id: 'yin_yang_koi',
    all: [0.35, 1.34, 0.36, 1.42, 3.10],
    right: true,
    pace: 0.16,
    zRadius: 0.88,
    yWander: 0.36,
    wanderRate: 0.16,
  },
  {
    id: 'kissing_gourami',
    all: [1.35, 0.44, 0.42, 1.36, 2.15],
    pace: 0.14,
    zRadius: 0.84,
    yWander: 0.50,
    wanderRate: 0.18,
  },
  {
    id: 'twin_jellyfish',
    all: [1.15, 1.46, 0.36, 1.38, 2.25],
    pace: 0.09,
    zRadius: 0.72,
    yWander: 0.42,
    wanderRate: 0.12,
  },
  {
    id: 'sunfish',
    all: [1.50, -0.18, -0.36, 1.72, 2.00],
    pace: 0.11,
    zRadius: 0.82,
    yWander: 0.48,
    wanderRate: 0.11,
  },
  {
    id: 'sushi_boat',
    all: [0.15, SURFACE + 0.018, 0.12, 1.42, 2.45],
    right: true,
    pace: 0.09,
    zRadius: 0.58,
    yWander: 0,
    wanderRate: 0,
  },
  {
    id: 'twin_electric_eel',
    all: [1.35, -0.64, -0.22, 1.68, 2.15],
    pace: 0.18,
    zRadius: 0.96,
    yWander: 0.52,
    wanderRate: 0.21,
  },
  {
    id: 'duplex_hermit_crab',
    all: [1.25, 0, 0.16, 1.32, 1.85],
    pace: 0.17,
    zRadius: 0.44,
    yWander: 0,
    wanderRate: 0,
  },
  {
    id: 'starlight_whale',
    all: [1.25, 0.92, -0.34, 1.96, 2.15],
    right: true,
    pace: 0.12,
    zRadius: 0.84,
    yWander: 0.46,
    wanderRate: 0.13,
  },
  {
    id: 'twin_seadragon',
    all: [1.45, 0.86, 0.26, 1.58, 2.10],
    pace: 0.13,
    zRadius: 0.86,
    yWander: 0.52,
    wanderRate: 0.15,
  },
];

type Vec3 = [number, number, number];
type VisitPhase = 'none' | 'to_gate' | 'entering' | 'inside' | 'exiting' | 'returning';
type PairPhase = 'free' | 'approaching' | 'interacting' | 'parting';
type SplitPairSpeciesId = 'kissing_gourami' | 'twin_seadragon';

function isSplitPairSpecies(id: AquariumSpeciesId): id is SplitPairSpeciesId {
  return id === 'kissing_gourami' || id === 'twin_seadragon';
}

interface PartnerOrbitConfig {
  cx: number;
  cy: number;
  cz: number;
  roam: number;
  dirX: 1 | -1;
  dirZ: 1 | -1;
  pace: number;
  zRadius: number;
  yWander: number;
  wanderRate: number;
  initOrbit: number;
  initWander: number;
}

interface SplitPairConfig {
  scaleMult: number;
  rxFactor: number;
  ryFactor: number;
  rzFactor: number;
  pitchGain: number;
  maxPitch: number;
  initPairCooldown: number;
  minCooldown: number;
  cooldownSpan: number;
  interactDuration: number;
  shadowScaleX: number;
  shadowScaleZ: number;
  partnerA: PartnerOrbitConfig;
  partnerB: PartnerOrbitConfig;
}

const SPLIT_PAIR_CONFIG: Record<SplitPairSpeciesId, SplitPairConfig> = {
  kissing_gourami: {
    scaleMult: 1.12 * 1.06,
    rxFactor: 0.24,
    ryFactor: 0.22,
    rzFactor: 0.16,
    pitchGain: 0.18,
    maxPitch: 0.22,
    initPairCooldown: 6.5,
    minCooldown: 13.0,
    cooldownSpan: 6.0,
    interactDuration: 3.2,
    shadowScaleX: 0.62,
    shadowScaleZ: 0.34,
    partnerA: {
      cx: 1.15,
      cy: 0.46,
      cz: 0.06,
      roam: 2.35,
      dirX: -1,
      dirZ: -1,
      pace: 0.142,
      zRadius: 1.08,
      yWander: 0.52,
      wanderRate: 0.175,
      initOrbit: 0.65,
      initWander: 0.4,
    },
    partnerB: {
      cx: 1.28,
      cy: -0.16,
      cz: -0.04,
      roam: 2.3,
      dirX: 1,
      dirZ: -1,
      pace: 0.168,
      zRadius: 1.12,
      yWander: 0.58,
      wanderRate: 0.218,
      initOrbit: 2.25,
      initWander: 3.55,
    },
  },
  twin_seadragon: {
    scaleMult: 1.18 * 1.06,
    rxFactor: 0.22,
    ryFactor: 0.34,
    rzFactor: 0.16,
    pitchGain: 0.08,
    maxPitch: 0.1,
    initPairCooldown: 10.0,
    minCooldown: 15.0,
    cooldownSpan: 7.0,
    interactDuration: 3.8,
    shadowScaleX: 0.58,
    shadowScaleZ: 0.34,
    partnerA: {
      cx: 1.22,
      cy: 0.56,
      cz: 0.08,
      roam: 2.32,
      dirX: -1,
      dirZ: 1,
      pace: 0.122,
      zRadius: 1.06,
      yWander: 0.48,
      wanderRate: 0.145,
      initOrbit: 1.08,
      initWander: 1.15,
    },
    partnerB: {
      cx: 1.28,
      cy: 0.04,
      cz: -0.04,
      roam: 2.28,
      dirX: 1,
      dirZ: -1,
      pace: 0.148,
      zRadius: 1.1,
      yWander: 0.54,
      wanderRate: 0.184,
      initOrbit: 1.18,
      initWander: 4.3,
    },
  },
};

export interface SchoolAnimal {
  root: T.Group;
  spec: AquariumSpeciesSpec;
  hasBasicLayout: boolean;
  tag: HTMLSpanElement;
  setPresent(value: boolean): void;
  splash(side: AquariumDockSide): void;
  poke(): void;
  step(dt: number, full: boolean, night: number): void;
  lift: number;
  labelPos?: T.Vector3;
  labelSize?: number;
}

interface PeerState {
  id: AquariumSpeciesId;
  active: boolean;
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  isBottom: boolean;
  isFloater: boolean;
  inCastle: boolean;
  bondedIdx: number;
  bondedClose: boolean;
}

const TALL_SPECIES = new Set<AquariumSpeciesId>([
  'sunfish',
  'twin_jellyfish',
  'crab',
  'duplex_hermit_crab',
  'octopus',
  'puffer',
  'angler',
  'kissing_gourami',
  'twin_seadragon',
]);

const SLIM_SPECIES = new Set<AquariumSpeciesId>([
  'oarfish',
  'arowana',
  'salmon',
  'twin_electric_eel',
  'manta',
  'lobster',
]);

const WIDE_SPECIES = new Set<AquariumSpeciesId>([
  'manta',
  'turtle',
  'puffer',
  'angler',
  'crab',
  'lobster',
  'octopus',
  'twin_jellyfish',
  'sushi_boat',
  'duplex_hermit_crab',
  'starlight_whale',
  'yin_yang_koi',
]);

function getSpeciesRadii(id: AquariumSpeciesId, effectiveWidth: number): [number, number, number] {
  const rx = effectiveWidth * 0.44;
  const ry =
    effectiveWidth *
    (id === 'oarfish'
      ? 0.13
      : id === 'narwhal'
        ? 0.20
        : TALL_SPECIES.has(id)
          ? 0.35
          : SLIM_SPECIES.has(id)
            ? 0.18
            : 0.24);
  const rz = effectiveWidth * (id === 'oarfish' ? 0.14 : WIDE_SPECIES.has(id) ? 0.28 : 0.20);
  return [rx, ry, rz];
}

// 15 of 21 species can enter & exit the enlarged 1.48x Atlantis Castle at nearly full natural size!
const SAND_CASTLE_VISITORS = new Set<AquariumSpeciesId>(['duplex_hermit_crab', 'crab', 'lobster']);
const SWIM_CASTLE_VISITORS = new Set<AquariumSpeciesId>([
  'koi',
  'salmon',
  'puffer',
  'angler',
  'kissing_gourami',
  'yin_yang_koi',
  'twin_electric_eel',
  'octopus',
  'turtle',
  'sunfish',
  'twin_seadragon',
  'narwhal',
]);

// Deterministic initial castle visit delays so a crab AND a fish visit within ~4-6s,
// followed by staggered natural visits across all 15 eligible species.
const INITIAL_VISIT_COOLDOWN: Partial<Record<AquariumSpeciesId, number>> = {
  duplex_hermit_crab: 4.2,
  koi: 5.8,
  turtle: 9.5,
  crab: 11.2,
  puffer: 12.6,
  sunfish: 14.4,
  salmon: 16.2,
  twin_seadragon: 17.8,
  lobster: 18.6,
  yin_yang_koi: 19.4,
  angler: 21.0,
  narwhal: 22.6,
  kissing_gourami: 24.2,
  octopus: 25.8,
  twin_electric_eel: 27.4,
};

const CASTLE_CENTER_X = ATLANTIS_COLLIDER.x;
const CASTLE_CENTER_Z = ATLANTIS_COLLIDER.z;

const SAND_APPROACH: Vec3 = [ATLANTIS_PORTALS.sandApproach[0], 0, ATLANTIS_PORTALS.sandApproach[1]];
const SAND_INSIDE: Vec3 = [ATLANTIS_PORTALS.sandInside[0], 0, ATLANTIS_PORTALS.sandInside[1]];
const SWIM_APPROACH: Vec3 = [
  ATLANTIS_PORTALS.swimApproachRight[0],
  ATLANTIS_PORTALS.swimApproachRight[1],
  ATLANTIS_PORTALS.swimApproachRight[2],
];
const SWIM_INSIDE: Vec3 = [
  ATLANTIS_PORTALS.swimInside[0],
  ATLANTIS_PORTALS.swimInside[1],
  ATLANTIS_PORTALS.swimInside[2],
];
const SWIM_EXIT: Vec3 = [
  ATLANTIS_PORTALS.swimExitFront[0],
  ATLANTIS_PORTALS.swimExitFront[1],
  ATLANTIS_PORTALS.swimExitFront[2],
];

const SEP_TRIGGER = 1.18;
const SEP_RELEASE = 1.48;

function vecLen3(a: Vec3, b: Vec3): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

function unitDir3(from: Vec3, to: Vec3): Vec3 {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dz = to[2] - from[2];
  const len = Math.hypot(dx, dy, dz);
  return len > 1e-5 ? [dx / len, dy / len, dz / len] : [-1, 0, 0];
}

function scaleVec3(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function evalHermite3(p0: Vec3, m0: Vec3, p1: Vec3, m1: Vec3, u: number): Vec3 {
  const t = T.MathUtils.clamp(u, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return [
    h00 * p0[0] + h10 * m0[0] + h01 * p1[0] + h11 * m1[0],
    h00 * p0[1] + h10 * m0[1] + h01 * p1[1] + h11 * m1[1],
    h00 * p0[2] + h10 * m0[2] + h01 * p1[2] + h11 * m1[2],
  ];
}

function shortestAngleDiff(from: number, to: number): number {
  let d = (to - from) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

function dampAngle(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current;
  return current + shortestAngleDiff(current, target) * (1 - Math.exp(-lambda * dt));
}

const SAND_IN_DIR = unitDir3(SAND_APPROACH, SAND_INSIDE);
const SAND_OUT_DIR = scaleVec3(SAND_IN_DIR, -1);
const SWIM_IN_DIR = unitDir3(SWIM_APPROACH, SWIM_INSIDE);
const SWIM_OUT_DIR = unitDir3(SWIM_INSIDE, SWIM_EXIT);
const SWIM_RETURN_BIAS_DIR = unitDir3(
  [0, 0, 0],
  [SWIM_OUT_DIR[0] + 0.46, SWIM_OUT_DIR[1] + 0.12, SWIM_OUT_DIR[2] * 0.52],
);
const SWIM_ENTRY_YAW = Math.atan2(SWIM_IN_DIR[2], -SWIM_IN_DIR[0]);
const SWIM_EXIT_YAW = Math.atan2(SWIM_OUT_DIR[2], -SWIM_OUT_DIR[0]);
const SWIM_ENTRY_YAW_POSX = Math.atan2(-SWIM_IN_DIR[2], SWIM_IN_DIR[0]);
const SWIM_EXIT_YAW_POSX = Math.atan2(-SWIM_OUT_DIR[2], SWIM_OUT_DIR[0]);
const SAND_ENTRY_YAW = Math.atan2(SAND_IN_DIR[2], -SAND_IN_DIR[0]);
const SAND_EXIT_YAW = Math.atan2(SAND_OUT_DIR[2], -SAND_OUT_DIR[0]);

function createAnimal(id: AquariumSpeciesId, locale: () => string) {
  if (isCoopFishingCatchId(id)) {
    const inst = buildCoopCatch3D(id);
    const root = new T.Group();
    inst.group.scale.setScalar(1.06);
    root.add(inst.group);
    return {
      root,
      animate(phase: number, bob: number, poke: number, night: number, moveAmt?: number, moveDir?: number) {
        inst.animateAquarium(phase, bob, poke, night, moveAmt, moveDir);
      },
    };
  }
  switch (id) {
    case 'angler':
    case 'manta':
    case 'puffer':
      return buildStars(id);
    case 'crab':
    case 'turtle':
    case 'lobster':
    case 'octopus':
      return buildReef(id, locale);
    default:
      return buildRibbon(id);
  }
}

// As in the 2D tank, a tank docked to the cat's right receives fish from the left.
export const SPLASH_DELAY = 0.24;
export const splashX = (dockSide: AquariumDockSide) => (dockSide === 'right' ? -2.55 : 2.55);
const SETTLE_TIME = 0.78;

export function buildSchool(
  scene: T.Scene,
  makeShadow: ReturnType<typeof makeShadows>,
  labels: HTMLElement = document.getElementById('labels')!,
  locale: () => string = () => 'zh-CN',
) {
  // Two shared occupant slots so bottom walkers & swimmers never pile up inside the Atlantis Castle.
  let activeSandVisitor: AquariumSpeciesId | null = null;
  let activeSwimVisitor: AquariumSpeciesId | null = null;
  // Track completed visit counts per active visitor for fair round-robin turns across all 15 species
  const visitCounts = new Map<AquariumSpeciesId, number>();

  // Shared live 3D bounding-ellipsoid state for all 21 species (23 live bodies: 19 single + 2 split pairs).
  const peerStates: PeerState[] = [];
  const routePeerIndices: Array<[number, number]> = routes.map(({ id }) => {
    const makePeer = (bondedIdx = -1): PeerState => ({
      id,
      active: false,
      x: 0,
      y: 0,
      z: 0,
      rx: 0.4,
      ry: 0.25,
      rz: 0.2,
      isBottom: id === 'crab' || id === 'lobster' || id === 'duplex_hermit_crab',
      isFloater: id === 'sushi_boat',
      inCastle: false,
      bondedIdx,
      bondedClose: false,
    });
    const idxA = peerStates.length;
    peerStates.push(makePeer());
    if (isSplitPairSpecies(id)) {
      const idxB = peerStates.length;
      peerStates.push(makePeer(idxA));
      peerStates[idxA].bondedIdx = idxB;
      return [idxA, idxB];
    }
    return [idxA, -1];
  });

  // Staggered initial orbit angles spread across left/right corners & front/back depth while avoiding head-on starts.
  const orbitSeeds = [
    0.85, -0.78, 2.32, 0.34, -2.18, 1.04, -0.42, 0.62, 2.74, -1.08, -2.54, 0.96, 3.52, -0.58, 2.12, 0.44, -0.92,
    2.58, -2.26, 3.84, 1.12,
  ];

  const animals: SchoolAnimal[] = routes.map(({ id, basic, all, pace, right, zRadius, yWander, wanderRate }, idx) => {
    const spec = AQUARIUM_SPECIES_MAP[id];
    const [selfPeerIdx, partnerPeerIdx] = routePeerIndices[idx];

    if (isSplitPairSpecies(id)) {
      const cfg = SPLIT_PAIR_CONFIG[id];
      const pair: SplitPair3DInstance =
        id === 'kissing_gourami' ? buildKissingGouramiPair3D() : buildTwinSeadragonPair3D();
      const root = new T.Group();
      root.name = id;
      root.position.set(0, 0, 0);
      root.scale.setScalar(1);
      root.add(pair.partnerA, pair.partnerB, pair.fx);
      scene.add(root);

      const shadowA = makeShadow(0, 0, 0, 1, 1, 0.2);
      const shadowB = makeShadow(0, 0, 0, 1, 1, 0.2);
      const tag = document.createElement('span');
      let language = locale();
      const labelText = () => (language.toLowerCase().startsWith('zh') ? spec.shortZh : spec.shortEn);
      tag.textContent = labelText();
      tag.hidden = true;
      labels.append(tag);

      const labelPos = new T.Vector3();
      let curLabelSize = all[3];

      let phase = (idx * 1.23) % TAU;
      let bob = (idx * 2.42) % TAU;
      let orbitA = ((cfg.partnerA.initOrbit % TAU) + TAU) % TAU;
      let orbitB = ((cfg.partnerB.initOrbit % TAU) + TAU) % TAU;
      let wanderA = ((cfg.partnerA.initWander % TAU) + TAU) % TAU;
      let wanderB = ((cfg.partnerB.initWander % TAU) + TAU) % TAU;
      let pulse = 0;
      let present = true;
      let entry: { time: number; x: number; rotation: T.Quaternion } | undefined;
      let lastFullMode: boolean | null = null;

      // Per-partner kinematic & separation states
      let prevAX = 0,
        prevAY = 0,
        prevAZ = 0;
      let prevBX = 0,
        prevBY = 0,
        prevBZ = 0;
      let hasPrevA = false,
        hasPrevB = false;
      let currentYawA = 0,
        currentYawB = 0;
      let hasYawA = false,
        hasYawB = false;
      let smoothPitchA = 0,
        smoothPitchB = 0;
      let sepAX = 0,
        sepAY = 0,
        sepAZ = 0;
      let sepBX = 0,
        sepBY = 0,
        sepBZ = 0;

      // Partner A solo Atlantis Castle visit state machine
      let visitPhase: VisitPhase = 'none';
      let visitT = 0;
      let visitDur = 1;
      let visitCount = 0;
      let visitCooldown = INITIAL_VISIT_COOLDOWN[id] ?? 22;
      let segP0: Vec3 = [0, 0, 0];
      let segM0: Vec3 = [0, 0, 0];
      let segP1: Vec3 = [0, 0, 0];
      let segM1: Vec3 = [0, 0, 0];
      let castleDuck = 0;

      // Pair rendezvous interaction state machine ('free' -> 'approaching' -> 'interacting' -> 'parting')
      let pairPhase: PairPhase = 'free';
      let pairT = 0;
      let pairDur = 1;
      let pairCount = 0;
      let pairCooldown = cfg.initPairCooldown;
      let interactAmt = 0;
      let labelMidBlend = 0;
      let rendezvous: Vec3 = [1.2, 0.25, 0.1];
      let pairAP0: Vec3 = [0, 0, 0];
      let pairAM0: Vec3 = [0, 0, 0];
      let pairAP1: Vec3 = [0, 0, 0];
      let pairAM1: Vec3 = [0, 0, 0];
      let pairBP0: Vec3 = [0, 0, 0];
      let pairBM0: Vec3 = [0, 0, 0];
      let pairBP1: Vec3 = [0, 0, 0];
      let pairBM1: Vec3 = [0, 0, 0];

      const releaseCastleSlot = () => {
        if (activeSwimVisitor === id) activeSwimVisitor = null;
      };

      const cancelVisit = (minCooldown = 0) => {
        if (visitPhase !== 'none') {
          visitPhase = 'none';
          visitT = 0;
          castleDuck = 0;
        }
        releaseCastleSlot();
        if (minCooldown > 0) {
          visitCooldown = Math.max(visitCooldown, minCooldown);
        }
      };

      const cancelPairInteraction = (minCooldown = 0) => {
        pairPhase = 'free';
        pairT = 0;
        interactAmt = 0;
        labelMidBlend = 0;
        peerStates[selfPeerIdx].bondedClose = false;
        peerStates[partnerPeerIdx].bondedClose = false;
        if (minCooldown > 0) {
          pairCooldown = Math.max(pairCooldown, minCooldown);
        }
      };

      const hide = () => {
        root.visible = shadowA.visible = shadowB.visible = false;
        if (!tag.hidden) tag.hidden = true;
        peerStates[selfPeerIdx].active = false;
        peerStates[selfPeerIdx].inCastle = false;
        peerStates[selfPeerIdx].bondedClose = false;
        peerStates[partnerPeerIdx].active = false;
        peerStates[partnerPeerIdx].inCastle = false;
        peerStates[partnerPeerIdx].bondedClose = false;
      };

      const avoidCastlePartner = (
        cx0: number,
        cy0: number,
        cz0: number,
        cRx: number,
      ): [number, number, number] => {
        let ax = cx0;
        const safeR = ATLANTIS_COLLIDER.bodyRadius + cRx * 0.72 + 0.04;
        const dzC = cz0 - CASTLE_CENTER_Z;
        if (Math.abs(dzC) < safeR) {
          const rightEdgeX = CASTLE_CENTER_X + Math.sqrt(Math.max(0, safeR * safeR - dzC * dzC));
          if (ax < rightEdgeX) ax = rightEdgeX;
        }
        return [ax, cy0, cz0];
      };

      const computePartnerPatrol = (
        pCfg: PartnerOrbitConfig,
        orb: number,
        wand: number,
        bobPhase: number,
        touch: number,
        rx: number,
        ry: number,
        rz: number,
      ) => {
        const glassLimitX = Math.max(1.4, W * 0.5 - 0.28 - rx * 0.9);
        const glassLimitZ = Math.max(0.45, D * 0.5 - 0.26 - Math.max(rz * 0.95, rx * 0.65));
        let px = pCfg.cx + pCfg.dirX * pCfg.roam * Math.sin(orb);
        let pz = pCfg.cz + pCfg.dirZ * pCfg.zRadius * Math.cos(orb);
        px = T.MathUtils.clamp(px, -glassLimitX, glassLimitX);
        pz = T.MathUtils.clamp(pz, -glassLimitZ, glassLimitZ);

        const bed = floorHeight(px, pz);
        const wanderY = pCfg.yWander * (0.76 * Math.sin(wand) + 0.24 * Math.cos(wand * 2));
        let py = pCfg.cy + wanderY + 0.08 * Math.sin(bobPhase) + 0.055 * Math.sin(orb * 2) + touch * 0.08;
        const minPatrolY = bed + ry + 0.14;
        const maxPatrolY = SURFACE - 0.18 - ry;
        py = T.MathUtils.clamp(py, minPatrolY, Math.max(minPatrolY, maxPatrolY));

        // Exact +X-facing tangent heading: dpx = dirX*roam*cos(orb), dpz = -dirZ*zRadius*sin(orb) -> atan2(-dpz, dpx)
        const pyaw = Math.atan2(pCfg.dirZ * pCfg.zRadius * Math.sin(orb), pCfg.dirX * pCfg.roam * Math.cos(orb));
        return { px, py, pz, pyaw };
      };

      const startSwimVisitA = (
        curX: number,
        curY: number,
        curZ: number,
        curDx: number,
        curDy: number,
        curDz: number,
      ) => {
        activeSwimVisitor = id;
        const swimSpeed = 0.96;
        segP0 = [curX, curY, curZ];
        segP1 = SWIM_APPROACH;
        const segLen = vecLen3(segP0, segP1);
        visitDur = Math.max(0.75, segLen / swimSpeed);
        const curSpd = Math.hypot(curDx, curDy, curDz);
        if (curSpd > 1e-4) {
          const m0Scale = Math.min(0.55 * segLen, swimSpeed * visitDur * 0.6);
          segM0 = [(curDx / curSpd) * m0Scale, (curDy / curSpd) * m0Scale, (curDz / curSpd) * m0Scale];
        } else {
          segM0 = [0, 0, 0];
        }
        segM1 = scaleVec3(SWIM_IN_DIR, Math.min(swimSpeed * visitDur, segLen * 1.05));
        sepAX = sepAY = sepAZ = 0;
        visitPhase = 'to_gate';
        visitT = 0;
      };

      const startPairRendezvous = (
        curA: Vec3,
        curB: Vec3,
        velA: Vec3,
        velB: Vec3,
        width: number,
        pairScale: number,
      ) => {
        const singleRx = width * cfg.rxFactor;
        const singleRy = width * cfg.ryFactor;
        const halfSepWorld = pair.interactHalfSep * pairScale;
        const zBiasWorld = pair.interactZBias * pairScale;

        let mx = (curA[0] + curB[0]) * 0.5;
        let my = (curA[1] + curB[1]) * 0.5;
        let mz = (curA[2] + curB[2]) * 0.5;

        // Keep both partners + hearts well clear of tank glass walls
        mx = T.MathUtils.clamp(mx, -2.75, 2.75);
        mz = T.MathUtils.clamp(mz, -0.88, 0.88);
        const minMy0 = Math.max(-0.85, floorHeight(mx, mz) + singleRy + 0.22);
        const maxMy0 = Math.min(1.35, SURFACE - 0.24 - singleRy);
        my = T.MathUtils.clamp(my, minMy0, Math.max(minMy0, maxMy0));

        // Push cleanly outside ATLANTIS_COLLIDER, preferring +X / +Z open water!
        const minCastleDist = ATLANTIS_COLLIDER.bodyRadius + Math.max(0.72, halfSepWorld + singleRx + 0.25);
        if (my < ATLANTIS_COLLIDER.roofY + 0.35) {
          const dxC = mx - CASTLE_CENTER_X;
          const dzC = mz - CASTLE_CENTER_Z;
          const distC = Math.hypot(dxC, dzC);
          if (distC < minCastleDist) {
            let ux = distC > 1e-3 ? dxC / distC : 0.88;
            let uz = distC > 1e-3 ? dzC / distC : 0.48;
            if (ux < 0.72) {
              ux = 0.86;
              uz = uz >= -0.1 ? Math.max(0.32, uz) : -0.32;
              const uLen = Math.hypot(ux, uz) || 1;
              ux /= uLen;
              uz /= uLen;
            }
            mx = T.MathUtils.clamp(CASTLE_CENTER_X + ux * minCastleDist, -2.75, 2.75);
            mz = T.MathUtils.clamp(CASTLE_CENTER_Z + uz * minCastleDist, -0.88, 0.88);
          }
          const dzAfter = mz - CASTLE_CENTER_Z;
          if (Math.abs(dzAfter) < minCastleDist) {
            const minOpenX = CASTLE_CENTER_X + Math.sqrt(Math.max(0, minCastleDist * minCastleDist - dzAfter * dzAfter));
            mx = T.MathUtils.clamp(Math.max(mx, minOpenX), -2.75, 2.75);
          }
        }

        // Politely offset if the other split-pair species is simultaneously interacting nearby
        for (let j = 0; j < peerStates.length; j++) {
          if (j === selfPeerIdx || j === partnerPeerIdx) continue;
          const p = peerStates[j];
          if (p.active && p.inCastle && p.bondedIdx >= 0) {
            const dOther = Math.hypot(mx - p.x, my - p.y, mz - p.z);
            if (dOther < 1.25) {
              mx = T.MathUtils.clamp(p.x > 1.2 ? p.x - 1.35 : p.x + 1.35, -0.2, 2.75);
              mz = T.MathUtils.clamp(p.z > 0 ? p.z - 0.65 : p.z + 0.65, -0.85, 0.85);
            }
          }
        }

        const minMy = Math.max(-0.85, floorHeight(mx, mz) + singleRy + 0.22);
        const maxMy = Math.min(1.35, SURFACE - 0.24 - singleRy);
        my = T.MathUtils.clamp(my, minMy, Math.max(minMy, maxMy));

        rendezvous = [mx, my, mz];
        pairAP0 = [curA[0], curA[1], curA[2]];
        pairBP0 = [curB[0], curB[1], curB[2]];
        pairAP1 = [mx - halfSepWorld, my, mz];
        pairBP1 = [mx + halfSepWorld, my, mz + zBiasWorld];

        const distA = vecLen3(pairAP0, pairAP1);
        const distB = vecLen3(pairBP0, pairBP1);
        pairDur = T.MathUtils.clamp(Math.max(distA, distB) / 1.15, 1.6, 2.8);

        const crossSwap = pairAP0[0] > pairAP1[0] - 0.15 || pairBP0[0] < pairBP1[0] + 0.15;
        const swingZ = mz > 0.2 ? -0.68 : 0.68;

        const dirToA = unitDir3(pairAP0, pairAP1);
        const vLenA = Math.hypot(velA[0], velA[1], velA[2]);
        const startDirA =
          vLenA > 1e-4
            ? unitDir3(
                [0, 0, 0],
                [
                  (velA[0] / vLenA) * 0.55 + dirToA[0] * 0.45,
                  (velA[1] / vLenA) * 0.55 + dirToA[1] * 0.45 + (crossSwap ? 0.16 : 0),
                  (velA[2] / vLenA) * 0.55 + dirToA[2] * 0.45 + (crossSwap ? swingZ : 0),
                ],
              )
            : unitDir3([0, 0, 0], [dirToA[0], dirToA[1] + (crossSwap ? 0.16 : 0), dirToA[2] + (crossSwap ? swingZ : 0)]);
        pairAM0 = scaleVec3(startDirA, Math.min(distA * 0.72, 1.22));
        pairAM1 = [Math.min(Math.max(distA * 0.62, 0.35), 1.12), 0, 0];

        const dirToB = unitDir3(pairBP0, pairBP1);
        const vLenB = Math.hypot(velB[0], velB[1], velB[2]);
        const startDirB =
          vLenB > 1e-4
            ? unitDir3(
                [0, 0, 0],
                [
                  (velB[0] / vLenB) * 0.55 + dirToB[0] * 0.45,
                  (velB[1] / vLenB) * 0.55 + dirToB[1] * 0.45 + (crossSwap ? -0.16 : 0),
                  (velB[2] / vLenB) * 0.55 + dirToB[2] * 0.45 + (crossSwap ? -swingZ : 0),
                ],
              )
            : unitDir3([0, 0, 0], [dirToB[0], dirToB[1] + (crossSwap ? -0.16 : 0), dirToB[2] + (crossSwap ? -swingZ : 0)]);
        pairBM0 = scaleVec3(startDirB, Math.min(distB * 0.72, 1.22));
        pairBM1 = [-Math.min(Math.max(distB * 0.62, 0.35), 1.12), 0, 0];

        sepAX = sepAY = sepAZ = 0;
        sepBX = sepBY = sepBZ = 0;
        pairPhase = 'approaching';
        pairT = 0;
        interactAmt = 0;
      };

      const separatePartner = (
        pIdx: number,
        bondedIdx: number,
        baseX: number,
        baseY: number,
        baseZ: number,
        sX: number,
        sY: number,
        sZ: number,
        rx: number,
        ry: number,
        rz: number,
        minX: number,
        maxX: number,
        minZ: number,
        maxZ: number,
        maxClearY: number,
        alignLock: number,
        ignoreBonded: boolean,
        selfYieldActive: boolean,
        dt: number,
      ): [number, number, number, number, number, number] => {
        const probeX = baseX + sX;
        const probeY = baseY + sY;
        const probeZ = baseZ + sZ;
        let addSepX = 0;
        let addSepY = 0;
        let addSepZ = 0;
        let nearestD = Infinity;

        for (let j = 0; j < peerStates.length; j++) {
          if (j === pIdx) continue;
          if (ignoreBonded && j === bondedIdx) continue;
          const p = peerStates[j];
          if (!p.active) continue;

          const sumRx = rx + p.rx;
          const sumRy = ry + p.ry;
          const sumRz = rz + p.rz;
          const dxP = probeX - p.x;
          const dyP = probeY - p.y;
          const dzP = probeZ - p.z;
          const nx = dxP / sumRx;
          const ny = dyP / sumRy;
          const nz = dzP / sumRz;
          const d = Math.hypot(nx, ny, nz);
          if (d < nearestD) nearestD = d;

          if (d < SEP_TRIGGER) {
            let ux: number;
            let uy: number;
            let uz: number;
            if (d > 1e-3) {
              ux = nx / d;
              uy = ny / d;
              uz = nz / d;
            } else {
              const sign = pIdx > j ? 1 : -1;
              ux = sign * 0.25;
              uy = sign * 0.45;
              uz = sign * 0.85;
              const uLen = Math.hypot(ux, uy, uz) || 1;
              ux /= uLen;
              uy /= uLen;
              uz /= uLen;
            }

            let wx = ux * 0.75;
            let wy = uy * 1.15;
            let wz = uz * 1.35;
            const wLen = Math.hypot(wx, wy, wz);
            if (wLen > 1e-4) {
              wx /= wLen;
              wy /= wLen;
              wz /= wLen;
            }

            const gap = SEP_TRIGGER - d;
            const visitorYield = !selfYieldActive && p.inCastle ? 1.65 : 1.0;
            const push = (gap * 0.92 + gap * gap * 2.0) * visitorYield;
            addSepX += wx * sumRx * push;
            addSepY += wy * sumRy * push;
            addSepZ += wz * sumRz * push;
          }
        }

        const lockYield = T.MathUtils.lerp(1.0, 0.0, alignLock);
        const hold =
          (1 - T.MathUtils.smoothstep(nearestD, SEP_TRIGGER, SEP_RELEASE)) * T.MathUtils.lerp(1.0, 0.0, alignLock);
        let targetSepX = sX * hold + addSepX * lockYield;
        let targetSepY = sY * hold + addSepY * lockYield;
        let targetSepZ = sZ * hold + addSepZ * lockYield;

        const maxSep = T.MathUtils.lerp(1.48, 0.0, alignLock);
        const tLen = Math.hypot(targetSepX, targetSepY, targetSepZ);
        if (tLen > maxSep && tLen > 1e-6) {
          const s = maxSep / tLen;
          targetSepX *= s;
          targetSepY *= s;
          targetSepZ *= s;
        }

        const dampRate = alignLock > 0.5 ? 10.5 : nearestD < 1.02 ? 8.8 : nearestD < SEP_TRIGGER ? 6.8 : 3.0;
        let nextSepX = T.MathUtils.damp(sX, targetSepX, dampRate, dt);
        let nextSepY = T.MathUtils.damp(sY, targetSepY, dampRate, dt);
        let nextSepZ = T.MathUtils.damp(sZ, targetSepZ, dampRate, dt);

        if (dt > 0) {
          const dSx = nextSepX - sX;
          const dSy = nextSepY - sY;
          const dSz = nextSepZ - sZ;
          const dSLen = Math.hypot(dSx, dSy, dSz);
          const maxStep = 3.6 * dt;
          if (dSLen > maxStep) {
            const s = maxStep / dSLen;
            nextSepX = sX + dSx * s;
            nextSepY = sY + dSy * s;
            nextSepZ = sZ + dSz * s;
          }
        }

        nextSepX = T.MathUtils.clamp(baseX + nextSepX, minX, maxX) - baseX;
        nextSepZ = T.MathUtils.clamp(baseZ + nextSepZ, minZ, maxZ) - baseZ;
        const minSepY = floorHeight(baseX + nextSepX, baseZ + nextSepZ) + ry + 0.12;
        nextSepY = T.MathUtils.clamp(baseY + nextSepY, minSepY, Math.max(minSepY, maxClearY)) - baseY;

        return [baseX + nextSepX, baseY + nextSepY, baseZ + nextSepZ, nextSepX, nextSepY, nextSepZ];
      };

      const animalEntry: SchoolAnimal = {
        root,
        spec,
        hasBasicLayout: !!basic,
        tag,
        labelPos,
        get labelSize() {
          return curLabelSize;
        },
        setPresent(value: boolean) {
          present = value;
          if (!present) {
            cancelVisit();
            cancelPairInteraction();
            hide();
            entry = undefined;
            pulse = 0;
            hasPrevA = hasPrevB = false;
            hasYawA = hasYawB = false;
            smoothPitchA = smoothPitchB = 0;
            sepAX = sepAY = sepAZ = 0;
            sepBX = sepBY = sepBZ = 0;
          }
        },
        splash(side: AquariumDockSide) {
          cancelVisit(8.5);
          cancelPairInteraction(5.5);
          const x = splashX(side);
          // +X-facing models dive nose-first into the tank (left entry -> yaw ~+0.28, right entry -> yaw ~PI-0.28)
          const yaw = x < 0 ? 0.28 : Math.PI - 0.28;
          const rotation = new T.Quaternion().setFromEuler(new T.Euler(0, yaw, -0.38, 'YZX'));
          entry = { time: 0, x, rotation };
          hasPrevA = hasPrevB = false;
          sepAX = sepAY = sepAZ = 0;
          sepBX = sepBY = sepBZ = 0;
          peerStates[selfPeerIdx].active = false;
          peerStates[partnerPeerIdx].active = false;
        },
        poke() {
          pulse = 1;
          if (pairPhase === 'free' && visitPhase === 'none' && !entry) {
            pairCooldown = Math.min(pairCooldown, 0.12);
          }
        },
        step(dt: number, full: boolean, night: number) {
          const layout = present && (full ? all : basic);
          if (!layout) {
            cancelVisit();
            cancelPairInteraction();
            hide();
            hasPrevA = hasPrevB = false;
            hasYawA = hasYawB = false;
            smoothPitchA = smoothPitchB = 0;
            sepAX = sepAY = sepAZ = 0;
            sepBX = sepBY = sepBZ = 0;
            return;
          }
          if (lastFullMode !== null && lastFullMode !== full) {
            hasPrevA = hasPrevB = false;
            sepAX = sepAY = sepAZ = 0;
            sepBX = sepBY = sepBZ = 0;
          }
          lastFullMode = full;

          root.visible = shadowA.visible = shadowB.visible = true;
          const next = locale();
          if (next !== language) {
            language = next;
            tag.textContent = labelText();
          }

          const [, , , width] = layout;
          const pairScale = width * cfg.scaleMult;
          const halfSepWorld = pair.interactHalfSep * pairScale;
          const zBiasWorld = pair.interactZBias * pairScale;
          const touch = Math.sin(Math.PI * pulse ** 2);
          pulse = Math.max(0, pulse - dt / 1.42);
          phase = (phase + dt * spec.waveFreq * (1 + touch * 0.63)) % TAU;
          bob = (bob + dt * (1.15 + pace * 1.6)) % TAU;

          // Advance independent patrol orbits when free (Partner A pauses during castle visits too)
          if (pairPhase === 'free') {
            if (visitPhase === 'none') {
              orbitA = (orbitA + dt * cfg.partnerA.pace * (1 + touch * 0.35)) % TAU;
              wanderA = (wanderA + dt * cfg.partnerA.wanderRate) % TAU;
            }
            orbitB = (orbitB + dt * cfg.partnerB.pace * (1 + touch * 0.35)) % TAU;
            wanderB = (wanderB + dt * cfg.partnerB.wanderRate) % TAU;
          }

          const patRx = width * cfg.rxFactor;
          const patRy = width * cfg.ryFactor;
          const patRz = width * cfg.rzFactor;
          const patMinX = -W * 0.5 + 0.28 + patRx * 0.9;
          const patMaxX = W * 0.5 - 0.28 - patRx * 0.9;
          const patMinZ = -D * 0.5 + 0.26 + Math.max(patRz * 0.95, patRx * 0.65);
          const patMaxZ = D * 0.5 - 0.26 - Math.max(patRz * 0.95, patRx * 0.65);

          const patrolA = computePartnerPatrol(cfg.partnerA, orbitA, wanderA, bob, touch, patRx, patRy, patRz);
          const patrolB = computePartnerPatrol(
            cfg.partnerB,
            orbitB,
            wanderB,
            bob + 1.85,
            touch,
            patRx,
            patRy,
            patRz,
          );

          const patrolClearA = avoidCastlePartner(patrolA.px, patrolA.py, patrolA.pz, patRx);
          patrolClearA[0] = T.MathUtils.clamp(patrolClearA[0], patMinX, patMaxX);
          patrolClearA[2] = T.MathUtils.clamp(patrolClearA[2], patMinZ, patMaxZ);

          const patrolClearB = avoidCastlePartner(patrolB.px, patrolB.py, patrolB.pz, patRx);
          patrolClearB[0] = T.MathUtils.clamp(patrolClearB[0], patMinX, patMaxX);
          patrolClearB[2] = T.MathUtils.clamp(patrolClearB[2], patMinZ, patMaxZ);

          // 1. Trigger occasional pair rendezvous (or instant rendezvous on poke) when free & outside castle
          if (pairPhase === 'free' && !entry && dt > 0) {
            if (visitPhase === 'none') {
              pairCooldown -= dt;
              if (pairCooldown <= 0) {
                const curA: Vec3 = hasPrevA ? [prevAX, prevAY, prevAZ] : [patrolClearA[0], patrolClearA[1], patrolClearA[2]];
                const curB: Vec3 = hasPrevB ? [prevBX, prevBY, prevBZ] : [patrolClearB[0], patrolClearB[1], patrolClearB[2]];
                const velA: Vec3 = hasPrevA ? [patrolClearA[0] - prevAX, patrolClearA[1] - prevAY, patrolClearA[2] - prevAZ] : [0, 0, 0];
                const velB: Vec3 = hasPrevB ? [patrolClearB[0] - prevBX, patrolClearB[1] - prevBY, patrolClearB[2] - prevBZ] : [0, 0, 0];
                startPairRendezvous(curA, curB, velA, velB, width, pairScale);
              }
            } else if (pairCooldown > 0) {
              // Wait cleanly until Partner A finishes its Atlantis Castle visit
              pairCooldown = Math.max(0.15, pairCooldown - dt);
            }
          }

          // 2. Partner A occasional solo Atlantis Castle visit when pair is free
          if (pairPhase === 'free' && visitPhase === 'none' && !entry && dt > 0 && SWIM_CASTLE_VISITORS.has(id)) {
            visitCooldown -= dt;
            if (visitCooldown <= 0 && pairCooldown > 1.5) {
              const curX = hasPrevA ? prevAX : patrolClearA[0];
              const curY = hasPrevA ? prevAY : patrolClearA[1];
              const curZ = hasPrevA ? prevAZ : patrolClearA[2];
              const clearSwim =
                (patrolClearA[0] > -1.05 || (patrolClearA[2] > 0.72 && patrolClearA[0] > -2.05)) &&
                (curX > -1.05 || (curZ > 0.72 && curX > -2.05));
              let minSwimVisits = visitCount;
              for (const p of peerStates) {
                if (p.active && SWIM_CASTLE_VISITORS.has(p.id)) {
                  minSwimVisits = Math.min(minSwimVisits, visitCounts.get(p.id) ?? 0);
                }
              }
              if (activeSwimVisitor === null && clearSwim && visitCount <= minSwimVisits) {
                const vxEst = hasPrevA ? patrolClearA[0] - prevAX : 0;
                const vyEst = hasPrevA ? patrolClearA[1] - prevAY : 0;
                const vzEst = hasPrevA ? patrolClearA[2] - prevAZ : 0;
                startSwimVisitA(curX, curY, curZ, vxEst, vyEst, vzEst);
              } else {
                visitCooldown = activeSwimVisitor !== null ? 1.6 + ((idx * 1.29) % 2.4) : 0.75;
              }
            }
          }

          let xA = patrolClearA[0];
          let yA = patrolClearA[1];
          let zA = patrolClearA[2];
          let xB = patrolClearB[0];
          let yB = patrolClearB[1];
          let zB = patrolClearB[2];

          const phaseForFrame: PairPhase = pairPhase;
          let uForFrame = 0;
          let fxX = (xA + xB) * 0.5;
          let fxY = (yA + yB) * 0.5;
          let fxZ = (zA + zB) * 0.5;

          // Advance pair interaction state machine
          if (pairPhase !== 'free') {
            pairT += dt;
            const u = pairDur > 1e-4 ? Math.min(1, pairT / pairDur) : 1;
            uForFrame = u;

            if (pairPhase === 'approaching') {
              const pA = evalHermite3(pairAP0, pairAM0, pairAP1, pairAM1, u);
              const pB = evalHermite3(pairBP0, pairBM0, pairBP1, pairBM1, u);
              xA = pA[0];
              yA = pA[1];
              zA = pA[2];
              xB = pB[0];
              yB = pB[1];
              zB = pB[2];
              interactAmt = T.MathUtils.smoothstep(u, 0.75, 1.0);
              fxX = rendezvous[0];
              fxY = rendezvous[1];
              fxZ = rendezvous[2];
              if (u >= 1) {
                pairPhase = 'interacting';
                pairT = 0;
                pairDur = cfg.interactDuration;
                interactAmt = 1;
              }
            } else if (pairPhase === 'interacting') {
              const hoverEnv = T.MathUtils.smoothstep(u, 0, 0.15) * (1 - T.MathUtils.smoothstep(u, 0.85, 1.0));
              const hoverY = 0.055 * Math.sin(bob * 2) * hoverEnv;
              const hoverZ = 0.025 * Math.sin(bob) * hoverEnv;
              xA = rendezvous[0] - halfSepWorld;
              yA = rendezvous[1] + hoverY;
              zA = rendezvous[2] + hoverZ;
              xB = rendezvous[0] + halfSepWorld;
              yB = rendezvous[1] + hoverY;
              zB = rendezvous[2] + hoverZ + zBiasWorld;
              interactAmt = 1;
              fxX = rendezvous[0];
              fxY = rendezvous[1] + hoverY;
              fxZ = rendezvous[2] + hoverZ;
              if (u >= 1) {
                pairAP0 = [rendezvous[0] - halfSepWorld, rendezvous[1], rendezvous[2]];
                pairBP0 = [rendezvous[0] + halfSepWorld, rendezvous[1], rendezvous[2] + zBiasWorld];
                const distPartA = vecLen3(pairAP0, patrolClearA);
                const distPartB = vecLen3(pairBP0, patrolClearB);
                pairDur = T.MathUtils.clamp(Math.max(distPartA, distPartB) / 1.15, 1.2, 1.5);
                const arcSign = rendezvous[2] > 0.22 ? -1 : 1;
                const dirPartA = unitDir3([0, 0, 0], [0.22, 0.16, arcSign * 0.94]);
                const dirPartB = unitDir3([0, 0, 0], [-0.22, -0.16, -arcSign * 0.94]);
                pairAM0 = scaleVec3(dirPartA, Math.min(Math.max(distPartA * 0.7, 0.4), 1.05));
                pairBM0 = scaleVec3(dirPartB, Math.min(Math.max(distPartB * 0.7, 0.4), 1.05));
                pairAM1 = [0, 0, 0];
                pairBM1 = [0, 0, 0];
                pairPhase = 'parting';
                pairT = 0;
              }
            } else if (pairPhase === 'parting') {
              const pA = evalHermite3(pairAP0, pairAM0, patrolClearA, pairAM1, u);
              const pB = evalHermite3(pairBP0, pairBM0, patrolClearB, pairBM1, u);
              xA = pA[0];
              yA = pA[1];
              zA = pA[2];
              xB = pB[0];
              yB = pB[1];
              zB = pB[2];
              interactAmt = 1 - T.MathUtils.smoothstep(u, 0, 0.45);
              fxX = rendezvous[0];
              fxY = rendezvous[1];
              fxZ = rendezvous[2];
              if (u >= 1) {
                pairPhase = 'free';
                pairT = 0;
                interactAmt = 0;
                pairCount += 1;
                pairCooldown = cfg.minCooldown + ((pairCount * 2.71 + idx * 1.13) % cfg.cooldownSpan);
              }
            }
          } else {
            interactAmt = 0;
          }

          // Advance Partner A solo castle visit when pair is free
          const visitPhaseForFrame: VisitPhase = visitPhase;
          if (phaseForFrame === 'free' && visitPhase !== 'none') {
            visitT += dt;
            const u = visitDur > 1e-4 ? Math.min(1, visitT / visitDur) : 1;
            const swimSpeed = 0.96;
            if (visitPhase === 'to_gate') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              xA = p[0];
              yA = p[1];
              zA = p[2];
              castleDuck = 0;
              if (u >= 1) {
                segP0 = SWIM_APPROACH;
                segP1 = SWIM_INSIDE;
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.9, segLen / (swimSpeed * 0.92));
                segM0 = scaleVec3(SWIM_IN_DIR, Math.min(swimSpeed * visitDur, segLen * 1.1));
                segM1 = scaleVec3(SWIM_IN_DIR, 0.18 * segLen);
                visitPhase = 'entering';
                visitT = 0;
              }
            } else if (visitPhase === 'entering') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              xA = p[0];
              yA = p[1];
              zA = p[2];
              castleDuck = T.MathUtils.smoothstep(u, 0.18, 0.8);
              if (u >= 1) {
                visitPhase = 'inside';
                visitT = 0;
                visitDur = 2.0 + ((visitCount * 0.67 + idx * 0.39) % 1.2);
                castleDuck = 1;
              }
            } else if (visitPhase === 'inside') {
              const driftEnv = Math.sin(Math.PI * u);
              xA = SWIM_INSIDE[0] + 0.08 * Math.sin(bob) * driftEnv;
              yA = SWIM_INSIDE[1] + 0.05 * Math.sin(bob * 2) * driftEnv;
              zA = SWIM_INSIDE[2] + 0.06 * Math.cos(bob) * driftEnv;
              castleDuck = 1;
              if (u >= 1) {
                segP0 = SWIM_INSIDE;
                segP1 = SWIM_EXIT;
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.85, segLen / (swimSpeed * 0.92));
                segM0 = scaleVec3(SWIM_OUT_DIR, 0.24 * segLen);
                segM1 = scaleVec3(SWIM_OUT_DIR, Math.min(swimSpeed * visitDur, segLen * 1.1));
                visitPhase = 'exiting';
                visitT = 0;
              }
            } else if (visitPhase === 'exiting') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              xA = p[0];
              yA = p[1];
              zA = p[2];
              castleDuck = 1 - T.MathUtils.smoothstep(u, 0.2, 0.82);
              if (u >= 1) {
                segP0 = SWIM_EXIT;
                segP1 = [patrolClearA[0], patrolClearA[1], patrolClearA[2]];
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.85, segLen / swimSpeed);
                segM0 = scaleVec3(SWIM_RETURN_BIAS_DIR, Math.min(swimSpeed * visitDur * 0.82, segLen * 0.9));
                segM1 = [0, 0, 0];
                visitPhase = 'returning';
                visitT = 0;
                castleDuck = 0;
              }
            } else if (visitPhase === 'returning') {
              const p = evalHermite3(segP0, segM0, patrolClearA, segM1, u);
              xA = p[0];
              yA = p[1];
              zA = p[2];
              castleDuck = 0;
              if (u >= 1) {
                visitPhase = 'none';
                visitT = 0;
                visitCount += 1;
                visitCounts.set(id, visitCount);
                releaseCastleSlot();
                visitCooldown = 14 + ((visitCount * 7.3 + idx * 3.1) % 14);
              }
            }
            yA += touch * (1 - 0.5 * castleDuck) * 0.08;
          }

          const effectiveWidthA = T.MathUtils.lerp(width, Math.min(width, 1.56), castleDuck);
          const scaleA = effectiveWidthA * cfg.scaleMult;
          const scaleB = pairScale;
          const rxA = effectiveWidthA * cfg.rxFactor;
          const ryA = effectiveWidthA * cfg.ryFactor;
          const rzA = effectiveWidthA * cfg.rzFactor;
          const rxB = patRx;
          const ryB = patRy;
          const rzB = patRz;

          const minXA = -W * 0.5 + 0.28 + rxA * 0.9;
          const maxXA = W * 0.5 - 0.28 - rxA * 0.9;
          const minZA = -D * 0.5 + 0.26 + Math.max(rzA * 0.95, rxA * 0.65);
          const maxZA = D * 0.5 - 0.26 - Math.max(rzA * 0.95, rxA * 0.65);
          const maxClearYA = SURFACE - 0.16 - ryA;
          const maxClearYB = SURFACE - 0.16 - ryB;

          const inCastleA =
            visitPhaseForFrame === 'entering' || visitPhaseForFrame === 'inside' || visitPhaseForFrame === 'exiting';
          const gateAlignA =
            visitPhaseForFrame === 'to_gate'
              ? T.MathUtils.smoothstep(visitDur > 1e-4 ? visitT / visitDur : 1, 0.45, 0.96)
              : inCastleA
                ? 1
                : 0;
          const isCoupling =
            phaseForFrame === 'interacting' || (phaseForFrame === 'approaching' && uForFrame > 0.45);
          const ignoreBonded = phaseForFrame !== 'free';
          const coupleAlign =
            phaseForFrame === 'interacting'
              ? 1
              : phaseForFrame === 'approaching'
                ? T.MathUtils.smoothstep(uForFrame, 0.35, 0.9)
                : phaseForFrame === 'parting'
                  ? 1 - T.MathUtils.smoothstep(uForFrame, 0, 0.55)
                  : 0;

          const baseAX = xA;
          const baseAY = yA;
          const baseAZ = zA;
          const baseBX = xB;
          const baseBY = yB;
          const baseBZ = zB;

          if (!entry) {
            [xA, yA, zA, sepAX, sepAY, sepAZ] = separatePartner(
              selfPeerIdx,
              partnerPeerIdx,
              baseAX,
              baseAY,
              baseAZ,
              sepAX,
              sepAY,
              sepAZ,
              rxA,
              ryA,
              rzA,
              minXA,
              maxXA,
              minZA,
              maxZA,
              maxClearYA,
              Math.max(gateAlignA, coupleAlign),
              ignoreBonded,
              inCastleA || isCoupling,
              dt,
            );
            [xB, yB, zB, sepBX, sepBY, sepBZ] = separatePartner(
              partnerPeerIdx,
              selfPeerIdx,
              baseBX,
              baseBY,
              baseBZ,
              sepBX,
              sepBY,
              sepBZ,
              rxB,
              ryB,
              rzB,
              patMinX,
              patMaxX,
              patMinZ,
              patMaxZ,
              maxClearYB,
              coupleAlign,
              ignoreBonded,
              isCoupling,
              dt,
            );
          }

          // Enforce continuous C1-smooth Atlantis Castle masonry avoidance for both partners
          if (visitPhaseForFrame === 'none') {
            [xA, yA, zA] = avoidCastlePartner(xA, yA, zA, rxA);
          } else if (visitPhaseForFrame === 'returning') {
            const safeR = ATLANTIS_COLLIDER.bodyRadius + rxA * 0.72 + 0.04;
            const dzC = zA - CASTLE_CENTER_Z;
            if (Math.abs(dzC) < safeR) {
              const rightEdgeX = CASTLE_CENTER_X + Math.sqrt(Math.max(0, safeR * safeR - dzC * dzC));
              const guardX = Math.min(baseAX, rightEdgeX);
              if (xA < guardX) xA = guardX;
            }
          }
          [xB, yB, zB] = avoidCastlePartner(xB, yB, zB, rxB);

          // Strict tank glass & seabed/surface clamp for both partners
          xA = T.MathUtils.clamp(xA, minXA, maxXA);
          zA = T.MathUtils.clamp(zA, minZA, maxZA);
          const bedA = floorHeight(xA, zA);
          if (inCastleA) {
            const vaultMinY = ATLANTIS_COLLIDER.upperFloorY + ryA * 0.72;
            const vaultMaxY = ATLANTIS_COLLIDER.upperCeilY - ryA * 0.72;
            if (vaultMaxY > vaultMinY) {
              yA = T.MathUtils.lerp(yA, T.MathUtils.clamp(yA, vaultMinY, vaultMaxY), castleDuck);
            }
          } else {
            const minYA = bedA + ryA + 0.12;
            yA = T.MathUtils.clamp(yA, minYA, Math.max(minYA, maxClearYA));
          }

          xB = T.MathUtils.clamp(xB, patMinX, patMaxX);
          zB = T.MathUtils.clamp(zB, patMinZ, patMaxZ);
          const bedB = floorHeight(xB, zB);
          const minYB = bedB + ryB + 0.12;
          yB = T.MathUtils.clamp(yB, minYB, Math.max(minYB, maxClearYB));

          // Publish BOTH partners as live separate 3D collision bodies in peerStates
          // (For heart-knot seadragons whose roots meet at midpoint, offset peer lobes to each dragon's torso)
          const peerLobeShift = pair.interactHalfSep < 0.01 ? 0.1 * pairScale * interactAmt : 0;
          const peerA = peerStates[selfPeerIdx];
          peerA.active = !entry;
          peerA.x = xA - peerLobeShift;
          peerA.y = yA;
          peerA.z = zA;
          peerA.rx = rxA;
          peerA.ry = ryA;
          peerA.rz = rzA;
          peerA.inCastle = inCastleA || isCoupling;
          peerA.bondedClose = ignoreBonded;

          const peerB = peerStates[partnerPeerIdx];
          peerB.active = !entry;
          peerB.x = xB + peerLobeShift;
          peerB.y = yB;
          peerB.z = zB;
          peerB.rx = rxB;
          peerB.ry = ryB;
          peerB.rz = rzB;
          peerB.inCastle = isCoupling;
          peerB.bondedClose = ignoreBonded;

          // Post-separation displacements for exact +X head-first yaw & subtle pitch
          const dxA = hasPrevA ? xA - prevAX : 0;
          const dyA = hasPrevA ? yA - prevAY : 0;
          const dzA = hasPrevA ? zA - prevAZ : 0;
          const stepDistA = Math.hypot(dxA, dzA);
          const speedA = dt > 1e-4 ? stepDistA / dt : 0;
          prevAX = xA;
          prevAY = yA;
          prevAZ = zA;
          hasPrevA = true;

          const dxB = hasPrevB ? xB - prevBX : 0;
          const dyB = hasPrevB ? yB - prevBY : 0;
          const dzB = hasPrevB ? zB - prevBZ : 0;
          const stepDistB = Math.hypot(dxB, dzB);
          const speedB = dt > 1e-4 ? stepDistB / dt : 0;
          prevBX = xB;
          prevBY = yB;
          prevBZ = zB;
          hasPrevB = true;

          // Partner A heading yaw (nose faces +X -> atan2(-dz, dx)!)
          let targetYawA = patrolA.pyaw;
          if (phaseForFrame === 'interacting') {
            targetYawA = 0;
          } else if (phaseForFrame === 'approaching') {
            const velYawA = stepDistA > 0.00045 ? Math.atan2(-dzA, dxA) : hasYawA ? currentYawA : patrolA.pyaw;
            const faceBlend = T.MathUtils.smoothstep(uForFrame, 0.65, 1.0);
            targetYawA = velYawA + shortestAngleDiff(velYawA, 0) * faceBlend;
          } else if (phaseForFrame === 'parting') {
            targetYawA = stepDistA > 0.00045 ? Math.atan2(-dzA, dxA) : hasYawA ? currentYawA : patrolA.pyaw;
          } else if (visitPhaseForFrame !== 'none') {
            if (visitPhaseForFrame === 'inside') {
              const uInside = visitDur > 1e-4 ? T.MathUtils.clamp(visitT / visitDur, 0, 1) : 1;
              const turnT = T.MathUtils.smoothstep(uInside, 0.15, 0.88);
              targetYawA = SWIM_ENTRY_YAW_POSX + shortestAngleDiff(SWIM_ENTRY_YAW_POSX, SWIM_EXIT_YAW_POSX) * turnT;
            } else if (stepDistA > 0.00045) {
              targetYawA = Math.atan2(-dzA, dxA);
            } else {
              targetYawA = hasYawA ? currentYawA : patrolA.pyaw;
            }
          } else if (stepDistA > 0.00045) {
            const speedConf = T.MathUtils.smoothstep(speedA, 0.05, 0.22);
            const deflectMag = Math.hypot(xA - patrolA.px, zA - patrolA.pz);
            const dodgeBlend = T.MathUtils.smoothstep(deflectMag, 0.02, 0.28);
            const velBlend = speedConf * Math.max(0.45, dodgeBlend * 0.96);
            if (velBlend > 0.01) {
              const velYawA = Math.atan2(-dzA, dxA);
              targetYawA = patrolA.pyaw + shortestAngleDiff(patrolA.pyaw, velYawA) * velBlend;
            }
          }

          // Partner B heading yaw (nose faces +X -> atan2(-dz, dx)!)
          let targetYawB = patrolB.pyaw;
          if (phaseForFrame === 'interacting') {
            targetYawB = Math.PI;
          } else if (phaseForFrame === 'approaching') {
            const velYawB = stepDistB > 0.00045 ? Math.atan2(-dzB, dxB) : hasYawB ? currentYawB : patrolB.pyaw;
            const faceBlend = T.MathUtils.smoothstep(uForFrame, 0.65, 1.0);
            targetYawB = velYawB + shortestAngleDiff(velYawB, Math.PI) * faceBlend;
          } else if (phaseForFrame === 'parting') {
            targetYawB = stepDistB > 0.00045 ? Math.atan2(-dzB, dxB) : hasYawB ? currentYawB : patrolB.pyaw;
          } else if (stepDistB > 0.00045) {
            const speedConf = T.MathUtils.smoothstep(speedB, 0.05, 0.22);
            const deflectMag = Math.hypot(xB - patrolB.px, zB - patrolB.pz);
            const dodgeBlend = T.MathUtils.smoothstep(deflectMag, 0.02, 0.28);
            const velBlend = speedConf * Math.max(0.45, dodgeBlend * 0.96);
            if (velBlend > 0.01) {
              const velYawB = Math.atan2(-dzB, dxB);
              targetYawB = patrolB.pyaw + shortestAngleDiff(patrolB.pyaw, velYawB) * velBlend;
            }
          }

          const yawLambda =
            phaseForFrame === 'interacting'
              ? 11.5
              : phaseForFrame === 'approaching'
                ? 9.5
                : phaseForFrame === 'parting'
                  ? 7.2
                  : visitPhaseForFrame !== 'none'
                    ? 6.0
                    : 8.5;
          if (!hasYawA) {
            currentYawA = targetYawA;
            hasYawA = true;
          } else {
            currentYawA = dampAngle(currentYawA, targetYawA, yawLambda, dt);
          }
          if (!hasYawB) {
            currentYawB = targetYawB;
            hasYawB = true;
          } else {
            currentYawB = dampAngle(currentYawB, targetYawB, yawLambda, dt);
          }

          const rawPitchA =
            phaseForFrame === 'interacting'
              ? 0
              : dt > 1e-4
                ? T.MathUtils.clamp((dyA / dt) * cfg.pitchGain, -cfg.maxPitch, cfg.maxPitch)
                : 0;
          const rawPitchB =
            phaseForFrame === 'interacting'
              ? 0
              : dt > 1e-4
                ? T.MathUtils.clamp((dyB / dt) * cfg.pitchGain, -cfg.maxPitch, cfg.maxPitch)
                : 0;
          smoothPitchA = T.MathUtils.damp(smoothPitchA, rawPitchA, 6.0, dt);
          smoothPitchB = T.MathUtils.damp(smoothPitchB, rawPitchB, 6.0, dt);

          const isInt = phaseForFrame === 'interacting';
          const bankA = (isInt ? 0.018 : 0.038) * Math.sin(bob);
          const bankB = (isInt ? -0.018 : 0.038) * Math.sin(bob + (isInt ? 0 : 1.7));
          const pitchWave = id === 'twin_seadragon' ? 0.024 : 0.042;
          const pitchA = smoothPitchA + (isInt ? 0.018 * Math.sin(bob * 2) : pitchWave * Math.sin(bob - 0.9));
          const pitchB = smoothPitchB + (isInt ? 0.018 * Math.sin(bob * 2) : pitchWave * Math.sin(bob + 0.8));

          pair.partnerA.position.set(xA, yA, zA);
          pair.partnerA.scale.setScalar(scaleA);
          pair.partnerA.rotation.set(bankA, currentYawA, pitchA, 'YZX');

          pair.partnerB.position.set(xB, yB, zB);
          pair.partnerB.scale.setScalar(scaleB);
          pair.partnerB.rotation.set(bankB, currentYawB, pitchB, 'YZX');

          pair.fx.position.set(fxX, fxY, fxZ);
          pair.fx.scale.setScalar(pairScale);

          pair.animatePair(phase, bob, touch, interactAmt, night);

          shadowA.position.set(xA, bedA + 0.037, zA);
          shadowA.scale.set(effectiveWidthA * cfg.shadowScaleX, 1, effectiveWidthA * cfg.shadowScaleZ);
          shadowA.material.opacity = 0.19 / (1 + (yA - bedA) * 0.23);

          shadowB.position.set(xB, bedB + 0.037, zB);
          shadowB.scale.set(width * cfg.shadowScaleX, 1, width * cfg.shadowScaleZ);
          shadowB.material.opacity = 0.19 / (1 + (yB - bedB) * 0.23);

          // Name tag smoothly tracks midpoint during interaction or Partner A while swimming apart
          const targetMidBlend =
            phaseForFrame === 'interacting'
              ? 1
              : phaseForFrame === 'approaching'
                ? T.MathUtils.smoothstep(uForFrame, 0.45, 0.95)
                : phaseForFrame === 'parting'
                  ? 1 - T.MathUtils.smoothstep(uForFrame, 0.05, 0.75)
                  : 0;
          labelMidBlend = dt > 0 ? T.MathUtils.damp(labelMidBlend, targetMidBlend, 7.0, dt) : targetMidBlend;
          const midX = (xA + xB) * 0.5;
          const midY = (yA + yB) * 0.5;
          const midZ = (zA + zB) * 0.5;
          labelPos.set(
            T.MathUtils.lerp(xA, midX, labelMidBlend),
            T.MathUtils.lerp(yA, midY, labelMidBlend),
            T.MathUtils.lerp(zA, midZ, labelMidBlend),
          );
          curLabelSize = T.MathUtils.lerp(effectiveWidthA, width, labelMidBlend);

          if (entry) {
            entry.time += dt;
            const edge = Math.sign(entry.x) * (W / 2 - 0.54);

            // Partner A splashes in immediately
            const flightA = Math.min(1, entry.time / SPLASH_DELAY);
            const diveA = T.MathUtils.clamp((entry.time - SPLASH_DELAY) / SETTLE_TIME, 0, 1);
            const glideA = 1 - (1 - diveA) ** 2;
            const sizeA = 0.34 + 0.28 * flightA + 0.38 * glideA;
            pair.partnerA.position.set(
              T.MathUtils.lerp(T.MathUtils.lerp(edge, entry.x, flightA), xA, glideA),
              T.MathUtils.lerp(SURFACE, yA, 1 - (1 - diveA) ** 3) +
                (1 - flightA) * (H / 2 + 0.04 - SURFACE + 0.82 * flightA),
              T.MathUtils.lerp(0.16, zA, glideA),
            );
            pair.partnerA.quaternion.slerp(entry.rotation, 1 - T.MathUtils.smoothstep(diveA, 0, 1));
            pair.partnerA.scale.multiplyScalar(sizeA);
            const landingA = floorHeight(pair.partnerA.position.x, pair.partnerA.position.z);
            shadowA.position.set(pair.partnerA.position.x, landingA + 0.037, pair.partnerA.position.z);
            shadowA.scale.multiplyScalar(sizeA);
            shadowA.material.opacity *= glideA;

            // Partner B splashes in with a cute 0.12s stagger
            const tB = Math.max(0, entry.time - 0.12);
            const flightB = Math.min(1, tB / SPLASH_DELAY);
            const diveB = T.MathUtils.clamp((tB - SPLASH_DELAY) / SETTLE_TIME, 0, 1);
            const glideB = 1 - (1 - diveB) ** 2;
            const sizeB = 0.34 + 0.28 * flightB + 0.38 * glideB;
            pair.partnerB.position.set(
              T.MathUtils.lerp(T.MathUtils.lerp(edge, entry.x, flightB), xB, glideB),
              T.MathUtils.lerp(SURFACE, yB, 1 - (1 - diveB) ** 3) +
                (1 - flightB) * (H / 2 + 0.04 - SURFACE + 0.82 * flightB),
              T.MathUtils.lerp(-0.16, zB, glideB),
            );
            pair.partnerB.quaternion.slerp(entry.rotation, 1 - T.MathUtils.smoothstep(diveB, 0, 1));
            pair.partnerB.scale.multiplyScalar(sizeB);
            const landingB = floorHeight(pair.partnerB.position.x, pair.partnerB.position.z);
            shadowB.position.set(pair.partnerB.position.x, landingB + 0.037, pair.partnerB.position.z);
            shadowB.scale.multiplyScalar(sizeB);
            shadowB.material.opacity *= glideB;

            labelPos.copy(pair.partnerA.position);
            curLabelSize = width * sizeA;

            if (diveB === 1) {
              entry = undefined;
              hasPrevA = hasPrevB = false;
            }
          }
        },
        lift: 0.36,
      };
      return animalEntry;
    }

    const animal = createAnimal(id, locale);
    const root = animal.root;
    scene.add(root);
    root.name = id;
    const shadow = makeShadow(0, 0, 0, 1, 1, 0.2);
    const tag = document.createElement('span');
    let language = locale();
    const labelText = () => (language.toLowerCase().startsWith('zh') ? spec.shortZh : spec.shortEn);
    tag.textContent = labelText();
    tag.hidden = true;
    labels.append(tag);
    const isBottom = id === 'crab' || id === 'lobster' || id === 'duplex_hermit_crab';
    const isCrabWalker = id === 'crab' || id === 'duplex_hermit_crab';
    const isJelly = id === 'twin_jellyfish';
    const isFloater = id === 'sushi_boat';
    const isFrontSwimmer = id === 'octopus';
    const isDirectionalSwimmer =
      !isBottom && !isFloater && !isJelly && !isFrontSwimmer && id !== 'manta';
    const isOverDomeCruiser =
      id === 'oarfish' || id === 'arowana' || id === 'narwhal' || id === 'koi' || id === 'yin_yang_koi';
    const isSandVisitor = SAND_CASTLE_VISITORS.has(id);
    const isSwimVisitor = SWIM_CASTLE_VISITORS.has(id);
    const dir = right ? 1 : -1;
    let phase = (idx * 1.23) % TAU;
    let bob = (idx * 2.42) % TAU;
    let orbit = ((orbitSeeds[idx % orbitSeeds.length] % TAU) + TAU) % TAU;
    let wander = (idx * 1.73) % TAU;
    let pulse = 0;
    let present = true;
    let entry: { time: number; x: number; rotation: T.Quaternion } | undefined;

    // Distance-coupled locomotion & smooth heading state
    let prevX = 0;
    let prevY = 0;
    let prevZ = 0;
    let hasPrev = false;
    let walkPhase = 0;
    let smoothMoveAmt = 0;
    let lastMoveDir = dir;
    let currentYaw = 0;
    let hasYaw = false;
    let smoothPitch = 0;
    let lastFullMode: boolean | null = null;

    // Smoothly damped 3D peer-separation offsets
    let sepX = 0;
    let sepY = 0;
    let sepZ = 0;

    // Atlantis Castle occasional visit state machine
    let visitPhase: VisitPhase = 'none';
    let visitT = 0;
    let visitDur = 1;
    let visitCount = 0;
    let visitCooldown = INITIAL_VISIT_COOLDOWN[id] ?? 24;
    let segP0: Vec3 = [0, 0, 0];
    let segM0: Vec3 = [0, 0, 0];
    let segP1: Vec3 = [0, 0, 0];
    let segM1: Vec3 = [0, 0, 0];
    let castleDuck = 0;

    const releaseCastleSlot = () => {
      if (activeSandVisitor === id) activeSandVisitor = null;
      if (activeSwimVisitor === id) activeSwimVisitor = null;
    };

    const cancelVisit = (minCooldown = 0) => {
      if (visitPhase !== 'none') {
        visitPhase = 'none';
        visitT = 0;
        castleDuck = 0;
      }
      releaseCastleSlot();
      if (minCooldown > 0) {
        visitCooldown = Math.max(visitCooldown, minCooldown);
      }
    };

    const hide = () => {
      root.visible = shadow.visible = false;
      if (!tag.hidden) tag.hidden = true;
      peerStates[selfPeerIdx].active = false;
      peerStates[selfPeerIdx].inCastle = false;
    };

    const computePatrol = (layout: Layout, touch: number) => {
      const [cx, cy, cz, width, a] = layout;
      const [, patRy, patRz] = getSpeciesRadii(id, width);
      let px: number;
      let pz: number;
      let patMoveAmt = 1;
      let patMoveDir = Math.cos(orbit) * dir >= 0 ? 1 : -1;

      if (isCrabWalker) {
        // Quintic smootherstep sand patrol with wide front/back depth sweep across the seabed.
        const u = Math.sin(orbit);
        const u2 = u * u;
        const eased = u * (1.875 - 1.25 * u2 + 0.375 * u2 * u2);
        const deriv = Math.cos(orbit) * (1.875 - 3.75 * u2 + 1.875 * u2 * u2);
        patMoveAmt = Math.min(1, Math.abs(deriv) / 1.05);
        patMoveDir = deriv * dir >= 0 ? 1 : -1;
        px = cx + dir * a * eased;
        pz = cz + dir * zRadius * Math.cos(orbit);
      } else if (isFloater) {
        px = cx + dir * a * Math.sin(orbit);
        pz = cz + dir * zRadius * Math.cos(orbit);
      } else if (isJelly) {
        px = cx + dir * a * Math.sin(orbit) + 0.05 * Math.sin(bob);
        pz = cz + dir * zRadius * Math.cos(orbit);
      } else {
        px = cx + dir * a * Math.sin(orbit);
        pz = cz + dir * zRadius * Math.cos(orbit);
      }

      // Generous corner-to-corner glass margins across X and Z
      const glassLimitX = Math.max(1.4, W * 0.5 - 0.30 - width * 0.36);
      const glassLimitZ = Math.max(0.45, D * 0.5 - 0.30 - patRz);
      px = T.MathUtils.clamp(px, -glassLimitX, glassLimitX);
      pz = T.MathUtils.clamp(pz, -glassLimitZ, glassLimitZ);

      const bed = floorHeight(px, pz);
      // Strictly integer harmonics on wrapped wander phase (ZERO wrap-snapping!)
      const wanderY = yWander > 0 ? yWander * (0.76 * Math.sin(wander) + 0.24 * Math.cos(wander * 2)) : 0;

      let py = isBottom
        ? bed +
          width * (id === 'crab' ? 0.45 : id === 'duplex_hermit_crab' ? 0.34 : 0.18) +
          touch * (isCrabWalker ? 0.22 : 0.17)
        : isFloater
          ? SURFACE + 0.018 + 0.032 * Math.sin(bob) + touch * 0.14
          : isJelly
            ? cy + wanderY + 0.14 * Math.sin(bob * 2 - 0.85) + 0.05 * Math.sin(orbit) + touch * 0.12
            : cy + wanderY + 0.09 * Math.sin(bob) + 0.061 * Math.sin(orbit * 2) + touch * 0.086;

      if (!isBottom && !isFloater) {
        const minPatrolY = bed + patRy + 0.18;
        const maxPatrolY = SURFACE - 0.18 - patRy;
        py = T.MathUtils.clamp(py, minPatrolY, Math.max(minPatrolY, maxPatrolY));
      }

      // Standard patrol heading yaw
      let pyaw = Math.atan2(-dir * zRadius * Math.sin(orbit), -dir * a * Math.cos(orbit));
      if (isCrabWalker) {
        pyaw = 0.06 + 0.14 * lastMoveDir * smoothMoveAmt;
      } else if (isFloater) {
        pyaw = 0.12 + 0.18 * Math.sin(orbit);
      } else if (isJelly) {
        pyaw = 0.08 * Math.sin(orbit);
      } else if (isFrontSwimmer) {
        pyaw = 0.14 + 0.22 * Math.sin(orbit);
      }
      if (id === 'lobster') pyaw = 0.21 * Math.sin(orbit);
      if (id === 'manta') pyaw = 0.98 + 0.12 * Math.sin(orbit);
      if (id === 'puffer' || id === 'angler') pyaw += 0.61 * -dir * Math.cos(orbit);
      if (id === 'narwhal' || id === 'turtle') pyaw += 0.35 * Math.cos(orbit);

      return { px, py, pz, pyaw, patMoveAmt, patMoveDir };
    };

    const startSandVisit = (curX: number, curZ: number) => {
      activeSandVisitor = id;
      const walkSpeed = id === 'lobster' ? 0.52 : 0.58;
      segP0 = [curX, 0, curZ];
      segP1 = SAND_APPROACH;
      const segLen = vecLen3(segP0, segP1);
      visitDur = Math.max(0.65, segLen / walkSpeed);
      segM0 = [0, 0, 0];
      segM1 = scaleVec3(SAND_IN_DIR, Math.min(walkSpeed * visitDur, segLen * 1.05));
      sepX = sepY = sepZ = 0;
      visitPhase = 'to_gate';
      visitT = 0;
    };

    const startSwimVisit = (curX: number, curY: number, curZ: number, curDx: number, curDy: number, curDz: number) => {
      activeSwimVisitor = id;
      const swimSpeed = 0.96;
      segP0 = [curX, curY, curZ];
      segP1 = SWIM_APPROACH;
      const segLen = vecLen3(segP0, segP1);
      visitDur = Math.max(0.75, segLen / swimSpeed);
      const curSpd = Math.hypot(curDx, curDy, curDz);
      if (curSpd > 1e-4) {
        const m0Scale = Math.min(0.55 * segLen, swimSpeed * visitDur * 0.6);
        segM0 = [(curDx / curSpd) * m0Scale, (curDy / curSpd) * m0Scale, (curDz / curSpd) * m0Scale];
      } else {
        segM0 = [0, 0, 0];
      }
      segM1 = scaleVec3(SWIM_IN_DIR, Math.min(swimSpeed * visitDur, segLen * 1.05));
      sepX = sepY = sepZ = 0;
      visitPhase = 'to_gate';
      visitT = 0;
    };

    return {
      root,
      spec,
      hasBasicLayout: !!basic,
      tag,
      setPresent(value: boolean) {
        present = value;
        if (!present) {
          cancelVisit();
          hide();
          entry = undefined;
          pulse = 0;
          hasPrev = false;
          hasYaw = false;
          smoothMoveAmt = 0;
          smoothPitch = 0;
          sepX = sepY = sepZ = 0;
        }
      },
      splash(side: AquariumDockSide) {
        cancelVisit(8.5);
        const x = splashX(side);
        const front =
          id === 'crab' || id === 'octopus' || id === 'duplex_hermit_crab' || id === 'sushi_boat';
        const yaw = front ? 0 : x < 0 ? Math.PI - 0.32 : 0.32;
        const rotation = new T.Quaternion().setFromEuler(new T.Euler(0, yaw, front ? 0 : 0.43, 'YZX'));
        entry = { time: 0, x, rotation };
        hasPrev = false;
        sepX = sepY = sepZ = 0;
        peerStates[selfPeerIdx].active = false;
      },
      poke() {
        pulse = 1;
      },
      step(dt: number, full: boolean, night: number) {
        const layout = present && (full ? all : basic);
        if (!layout) {
          cancelVisit();
          hide();
          hasPrev = false;
          hasYaw = false;
          smoothMoveAmt = 0;
          smoothPitch = 0;
          sepX = sepY = sepZ = 0;
          return;
        }
        if (lastFullMode !== null && lastFullMode !== full) {
          hasPrev = false;
          sepX = sepY = sepZ = 0;
        }
        lastFullMode = full;

        root.visible = shadow.visible = true;
        const next = locale();
        if (next !== language) {
          language = next;
          tag.textContent = labelText();
        }
        const [, , , width] = layout;
        const touch = Math.sin(Math.PI * pulse ** 2);
        pulse = Math.max(0, pulse - dt / 1.42);
        phase = (phase + dt * spec.waveFreq * (1 + touch * 0.63)) % TAU;
        bob = (bob + dt * (1.15 + pace * 1.6)) % TAU;
        // Pause patrol orbit & vertical wander during a castle visit so returning rejoins seamlessly.
        if (visitPhase === 'none') {
          orbit = (orbit + dt * pace * (1 + touch * 0.35)) % TAU;
          if (wanderRate > 0) {
            wander = (wander + dt * wanderRate) % TAU;
          }
        }

        const patrol = computePatrol(layout, touch);

        // Generous clearance fit for the enlarged 1.48x vaulted Atlantis chambers so visitors stay nearly full natural size
        const insideMaxWidth =
          id === 'crab'
            ? 1.24
            : id === 'duplex_hermit_crab'
              ? 1.32
              : id === 'lobster'
                ? 1.40
                : 1.56;
        const [patRx, patRy, patRz] = getSpeciesRadii(id, width);

        // C1-smooth singularity-free Atlantis Castle masonry avoidance:
        // - High over-dome cruisers glide smoothly over a continuous bell-curve roof into the top-left corner.
        // - All other non-floater species glide cleanly around the right-side circular perimeter.
        const avoidCastleAt = (
          cx0: number,
          cy0: number,
          cz0: number,
          cRx: number,
          cRy: number,
        ): [number, number, number] => {
          let ax = cx0;
          let ay = cy0;
          const az = cz0;
          const maxClear = SURFACE - 0.14 - cRy;
          const safeR = ATLANTIS_COLLIDER.bodyRadius + cRx * 0.72;
          const dxC = ax - CASTLE_CENTER_X;
          const dzC = az - CASTLE_CENTER_Z;
          const dist = Math.hypot(dxC, dzC);
          if (isOverDomeCruiser) {
            const roofClearY = Math.min(maxClear, ATLANTIS_COLLIDER.roofY + cRy * 0.72 + 0.04);
            const domeMask = T.MathUtils.smoothstep(safeR + 0.90 - dist, 0, 0.90);
            if (domeMask > 0) {
              const bedAt = floorHeight(ax, az);
              const minDomeY = T.MathUtils.lerp(bedAt + cRy + 0.10, roofClearY, domeMask);
              if (ay < minDomeY) ay = minDomeY;
            }
          } else if (Math.abs(dzC) < safeR) {
            const rightEdgeX = CASTLE_CENTER_X + Math.sqrt(Math.max(0, safeR * safeR - dzC * dzC));
            if (ax < rightEdgeX) ax = rightEdgeX;
          }
          return [ax, ay, az];
        };

        // Pre-cleared patrol target so returning from a castle visit lands seamlessly on the true post-avoidance route
        const patrolClear: Vec3 = !isFloater
          ? avoidCastleAt(patrol.px, patrol.py, patrol.pz, patRx, patRy)
          : [patrol.px, patrol.py, patrol.pz];
        const patMinX = -W * 0.5 + 0.24 + patRx * 0.65;
        const patMaxX = W * 0.5 - 0.24 - patRx * 0.65;
        const patMinZ = -D * 0.5 + 0.24 + patRz * 0.75;
        const patMaxZ = D * 0.5 - 0.24 - patRz * 0.75;
        patrolClear[0] = T.MathUtils.clamp(patrolClear[0], patMinX, patMaxX);
        patrolClear[2] = T.MathUtils.clamp(patrolClear[2], patMinZ, patMaxZ);

        // Trigger occasional visits inside the enlarged left Atlantis Castle when cooldown expires & slot is free
        if (visitPhase === 'none' && !entry && dt > 0 && (isSandVisitor || isSwimVisitor)) {
          visitCooldown -= dt;
          if (visitCooldown <= 0) {
            const curX = hasPrev ? prevX : patrolClear[0];
            const curY = hasPrev ? prevY : patrolClear[1];
            const curZ = hasPrev ? prevZ : patrolClear[2];
            if (isSandVisitor) {
              const clearSand =
                (patrolClear[0] > -1.05 || (patrolClear[2] > 0.72 && patrolClear[0] > -2.10)) &&
                (curX > -1.05 || (curZ > 0.72 && curX > -2.10));
              let minSandVisits = visitCount;
              for (const p of peerStates) {
                if (p.active && SAND_CASTLE_VISITORS.has(p.id)) {
                  minSandVisits = Math.min(minSandVisits, visitCounts.get(p.id) ?? 0);
                }
              }
              if (activeSandVisitor === null && clearSand && visitCount <= minSandVisits) {
                startSandVisit(curX, curZ);
              } else {
                visitCooldown = activeSandVisitor !== null ? 1.8 + ((idx * 1.13) % 2.2) : 0.75;
              }
            } else if (isSwimVisitor) {
              const clearSwim =
                (patrolClear[0] > -1.05 || (patrolClear[2] > 0.72 && patrolClear[0] > -2.05)) &&
                (curX > -1.05 || (curZ > 0.72 && curX > -2.05));
              let minSwimVisits = visitCount;
              for (const p of peerStates) {
                if (p.active && SWIM_CASTLE_VISITORS.has(p.id)) {
                  minSwimVisits = Math.min(minSwimVisits, visitCounts.get(p.id) ?? 0);
                }
              }
              if (activeSwimVisitor === null && clearSwim && visitCount <= minSwimVisits) {
                const vxEst = hasPrev ? patrolClear[0] - prevX : 0;
                const vyEst = hasPrev ? patrolClear[1] - prevY : 0;
                const vzEst = hasPrev ? patrolClear[2] - prevZ : 0;
                startSwimVisit(curX, curY, curZ, vxEst, vyEst, vzEst);
              } else {
                visitCooldown = activeSwimVisitor !== null ? 1.6 + ((idx * 1.29) % 2.4) : 0.75;
              }
            }
          }
        }

        let x = patrolClear[0];
        let y = patrolClear[1];
        let z = patrolClear[2];
        let visitPitch = 0;

        // Advance active Atlantis Castle visit state machine
        if (visitPhase !== 'none') {
          visitT += dt;
          const u = visitDur > 1e-4 ? Math.min(1, visitT / visitDur) : 1;

          if (isSandVisitor) {
            const walkSpeed = id === 'lobster' ? 0.52 : 0.58;
            if (visitPhase === 'to_gate') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              x = p[0];
              z = p[2];
              castleDuck = 0;
              if (u >= 1) {
                segP0 = SAND_APPROACH;
                segP1 = SAND_INSIDE;
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.85, segLen / (walkSpeed * 0.92));
                segM0 = scaleVec3(SAND_IN_DIR, Math.min(walkSpeed * visitDur, segLen * 1.12));
                segM1 = [0, 0, 0];
                visitPhase = 'entering';
                visitT = 0;
              }
            } else if (visitPhase === 'entering') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              x = p[0];
              z = p[2];
              castleDuck = T.MathUtils.smoothstep(u, 0.12, 0.72);
              if (u >= 1) {
                visitPhase = 'inside';
                visitT = 0;
                visitDur = 2.4 + ((visitCount * 0.73 + idx * 0.41) % 1.2);
                castleDuck = 1;
              }
            } else if (visitPhase === 'inside') {
              x = SAND_INSIDE[0];
              z = SAND_INSIDE[2];
              castleDuck = 1;
              if (u >= 1) {
                segP0 = SAND_INSIDE;
                segP1 = SAND_APPROACH;
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.85, segLen / (walkSpeed * 0.92));
                segM0 = [0, 0, 0];
                segM1 = scaleVec3(SAND_OUT_DIR, Math.min(walkSpeed * visitDur, segLen * 1.12));
                visitPhase = 'exiting';
                visitT = 0;
              }
            } else if (visitPhase === 'exiting') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              x = p[0];
              z = p[2];
              castleDuck = 1 - T.MathUtils.smoothstep(u, 0.25, 0.85);
              if (u >= 1) {
                segP0 = SAND_APPROACH;
                segP1 = [patrolClear[0], 0, patrolClear[2]];
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.65, segLen / walkSpeed);
                segM0 = scaleVec3(SAND_OUT_DIR, Math.min(walkSpeed * visitDur, segLen * 1.05));
                segM1 = [0, 0, 0];
                visitPhase = 'returning';
                visitT = 0;
                castleDuck = 0;
              }
            } else if (visitPhase === 'returning') {
              const liveTarget: Vec3 = [patrolClear[0], 0, patrolClear[2]];
              const p = evalHermite3(segP0, segM0, liveTarget, segM1, u);
              x = p[0];
              z = p[2];
              castleDuck = 0;
              if (u >= 1) {
                visitPhase = 'none';
                visitT = 0;
                visitCount += 1;
                visitCounts.set(id, visitCount);
                releaseCastleSlot();
                visitCooldown = 14 + ((visitCount * 7.3 + idx * 3.1) % 14);
              }
            }
          } else {
            const swimSpeed = 0.96;
            if (visitPhase === 'to_gate') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              x = p[0];
              y = p[1];
              z = p[2];
              castleDuck = 0;
              if (u >= 1) {
                segP0 = SWIM_APPROACH;
                segP1 = SWIM_INSIDE;
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.9, segLen / (swimSpeed * 0.92));
                segM0 = scaleVec3(SWIM_IN_DIR, Math.min(swimSpeed * visitDur, segLen * 1.1));
                segM1 = scaleVec3(SWIM_IN_DIR, 0.18 * segLen);
                visitPhase = 'entering';
                visitT = 0;
              }
            } else if (visitPhase === 'entering') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              x = p[0];
              y = p[1];
              z = p[2];
              castleDuck = T.MathUtils.smoothstep(u, 0.18, 0.8);
              if (u >= 1) {
                visitPhase = 'inside';
                visitT = 0;
                visitDur = 2.0 + ((visitCount * 0.67 + idx * 0.39) % 1.2);
                castleDuck = 1;
              }
            } else if (visitPhase === 'inside') {
              // Gentle dreamy hover inside the glowing crystal sanctuary (integer harmonics on bob, zero snap at u=0/1!)
              const driftEnv = Math.sin(Math.PI * u);
              x = SWIM_INSIDE[0] + 0.08 * Math.sin(bob) * driftEnv;
              y = SWIM_INSIDE[1] + 0.05 * Math.sin(bob * 2) * driftEnv;
              z = SWIM_INSIDE[2] + 0.06 * Math.cos(bob) * driftEnv;
              castleDuck = 1;
              if (u >= 1) {
                segP0 = SWIM_INSIDE;
                segP1 = SWIM_EXIT;
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.85, segLen / (swimSpeed * 0.92));
                segM0 = scaleVec3(SWIM_OUT_DIR, 0.24 * segLen);
                segM1 = scaleVec3(SWIM_OUT_DIR, Math.min(swimSpeed * visitDur, segLen * 1.1));
                visitPhase = 'exiting';
                visitT = 0;
              }
            } else if (visitPhase === 'exiting') {
              const p = evalHermite3(segP0, segM0, segP1, segM1, u);
              x = p[0];
              y = p[1];
              z = p[2];
              castleDuck = 1 - T.MathUtils.smoothstep(u, 0.2, 0.82);
              if (u >= 1) {
                segP0 = SWIM_EXIT;
                segP1 = [patrolClear[0], patrolClear[1], patrolClear[2]];
                const segLen = vecLen3(segP0, segP1);
                visitDur = Math.max(0.85, segLen / swimSpeed);
                segM0 = scaleVec3(SWIM_RETURN_BIAS_DIR, Math.min(swimSpeed * visitDur * 0.82, segLen * 0.9));
                segM1 = [0, 0, 0];
                visitPhase = 'returning';
                visitT = 0;
                castleDuck = 0;
              }
            } else if (visitPhase === 'returning') {
              const liveTarget: Vec3 = [patrolClear[0], patrolClear[1], patrolClear[2]];
              const p = evalHermite3(segP0, segM0, liveTarget, segM1, u);
              x = p[0];
              y = p[1];
              z = p[2];
              castleDuck = 0;
              if (u >= 1) {
                visitPhase = 'none';
                visitT = 0;
                visitCount += 1;
                visitCounts.set(id, visitCount);
                releaseCastleSlot();
                visitCooldown = 14 + ((visitCount * 7.3 + idx * 3.1) % 14);
              }
            }
          }
        }

        const effectiveWidth = T.MathUtils.lerp(width, Math.min(width, insideMaxWidth), castleDuck);
        const [rx, ry, rz] = getSpeciesRadii(id, effectiveWidth);

        if (isBottom) {
          const hopDamp = 1 - 0.55 * castleDuck;
          y =
            floorHeight(x, z) +
            effectiveWidth * (id === 'crab' ? 0.45 : id === 'duplex_hermit_crab' ? 0.34 : 0.18) +
            touch * hopDamp * (isCrabWalker ? 0.22 : 0.17);
        } else if (visitPhase !== 'none') {
          y += touch * (1 - 0.5 * castleDuck) * 0.086;
        }

        // Strict glass wall margins
        const minX = -W * 0.5 + 0.24 + rx * 0.65;
        const maxX = W * 0.5 - 0.24 - rx * 0.65;
        const minZ = -D * 0.5 + 0.24 + rz * 0.75;
        const maxZ = D * 0.5 - 0.24 - rz * 0.75;
        const maxClearY = SURFACE - 0.14 - ry;

        // ─── True 3D Anti-Clipping Peer Separation Engine ───────────────────────────
        const inCastle = visitPhase === 'entering' || visitPhase === 'inside' || visitPhase === 'exiting';
        // Smoothly tighten doorway alignment during final half of to_gate so visitors enter archways dead-center
        const gateAlign =
          visitPhase === 'to_gate'
            ? T.MathUtils.smoothstep(visitDur > 1e-4 ? visitT / visitDur : 1, 0.45, 0.96)
            : inCastle
              ? 1
              : 0;
        const baseX = x;
        const baseY = y;
        const baseZ = z;

        if (!entry) {
          const probeX = baseX + sepX;
          const probeY = isBottom || isFloater ? baseY : baseY + sepY;
          const probeZ = baseZ + sepZ;
          let addSepX = 0;
          let addSepY = 0;
          let addSepZ = 0;
          let nearestD = Infinity;

          for (let j = 0; j < peerStates.length; j++) {
            if (j === selfPeerIdx) continue;
            const p = peerStates[j];
            if (!p.active) continue;

            const sumRx = rx + p.rx;
            const sumRy = ry + p.ry;
            const sumRz = rz + p.rz;
            const dxP = probeX - p.x;
            const dyP = probeY - p.y;
            const dzP = probeZ - p.z;
            const nx = dxP / sumRx;
            const ny = isBottom && p.isBottom ? 0 : dyP / sumRy;
            const nz = dzP / sumRz;
            const d = Math.hypot(nx, ny, nz);
            if (d < nearestD) nearestD = d;

            if (d < SEP_TRIGGER) {
              let ux: number;
              let uy: number;
              let uz: number;
              if (d > 1e-3) {
                ux = nx / d;
                uy = ny / d;
                uz = nz / d;
              } else {
                const sign = selfPeerIdx > j ? 1 : -1;
                ux = sign * 0.25;
                uy = isBottom || isFloater ? 0 : sign * 0.45;
                uz = sign * 0.85;
                const uLen = Math.hypot(ux, uy, uz) || 1;
                ux /= uLen;
                uy /= uLen;
                uz /= uLen;
              }

              // Favor Z depth (1.35x) & Y altitude (1.15x) over X (0.75x) so passing fish glide cleanly around each other
              let wx = ux * 0.75;
              let wy = isBottom || isFloater ? 0 : uy * 1.15;
              let wz = uz * 1.35;
              if (isBottom && p.isBottom && Math.hypot(wx, wz) < 0.2) {
                wz = selfPeerIdx > j ? 1 : -1;
              }
              const wLen = Math.hypot(wx, wy, wz);
              if (wLen > 1e-4) {
                wx /= wLen;
                wy /= wLen;
                wz /= wLen;
              }

              const gap = SEP_TRIGGER - d;
              const baseWeight = isBottom && !p.isBottom ? 0.3 : 1.0;
              // Outside peers politely yield extra room to a creature entering/exiting the castle archway
              const visitorYield = !inCastle && p.inCastle ? 1.65 : 1.0;
              const push = (gap * 0.92 + gap * gap * 2.0) * baseWeight * visitorYield;
              addSepX += wx * sumRx * push;
              addSepY += wy * sumRy * push;
              addSepZ += wz * sumRz * push;
            }
          }

          const castleYield = T.MathUtils.lerp(1.0, 0.15, gateAlign);
          const hold = (1 - T.MathUtils.smoothstep(nearestD, SEP_TRIGGER, SEP_RELEASE)) * T.MathUtils.lerp(1.0, 0.2, gateAlign);
          let targetSepX = sepX * hold + addSepX * castleYield;
          let targetSepY = isBottom || isFloater ? 0 : sepY * hold + addSepY * castleYield;
          let targetSepZ = sepZ * hold + addSepZ * castleYield;

          const maxSep = T.MathUtils.lerp(1.48, 0.18, gateAlign);
          const tLen = Math.hypot(targetSepX, targetSepY, targetSepZ);
          if (tLen > maxSep) {
            const s = maxSep / tLen;
            targetSepX *= s;
            targetSepY *= s;
            targetSepZ *= s;
          }

          const dampRate = nearestD < 1.02 ? 8.8 : nearestD < SEP_TRIGGER ? 6.8 : 3.0;
          let nextSepX = T.MathUtils.damp(sepX, targetSepX, dampRate, dt);
          let nextSepY = isBottom || isFloater ? 0 : T.MathUtils.damp(sepY, targetSepY, dampRate, dt);
          let nextSepZ = T.MathUtils.damp(sepZ, targetSepZ, dampRate, dt);

          // Cap per-frame separation slew rate so dodges always glide like silk (zero jerks/spikes!)
          if (dt > 0) {
            const dSx = nextSepX - sepX;
            const dSy = nextSepY - sepY;
            const dSz = nextSepZ - sepZ;
            const dSLen = Math.hypot(dSx, dSy, dSz);
            const maxStep = 3.6 * dt;
            if (dSLen > maxStep) {
              const s = maxStep / dSLen;
              nextSepX = sepX + dSx * s;
              nextSepY = sepY + dSy * s;
              nextSepZ = sepZ + dSz * s;
            }
          }

          sepX = nextSepX;
          sepY = nextSepY;
          sepZ = nextSepZ;

          // Bound separation offsets against tank glass/bed/surface (zero feedback with castle avoidance!)
          sepX = T.MathUtils.clamp(baseX + sepX, minX, maxX) - baseX;
          sepZ = T.MathUtils.clamp(baseZ + sepZ, minZ, maxZ) - baseZ;
          if (!isBottom && !isFloater) {
            const minSepY = floorHeight(baseX + sepX, baseZ + sepZ) + ry + 0.10;
            sepY = T.MathUtils.clamp(baseY + sepY, minSepY, Math.max(minSepY, maxClearY)) - baseY;
          }

          x = baseX + sepX;
          y = isBottom || isFloater ? baseY : baseY + sepY;
          z = baseZ + sepZ;
        }

        // Enforce continuous C1-smooth castle masonry clearance after separation
        if (visitPhase === 'none' && !isFloater) {
          [x, y, z] = avoidCastleAt(x, y, z, rx, ry);
        } else if (visitPhase === 'returning' && !isFloater) {
          // Prevent peer push from shoving a returning visitor inside the castle envelope before rejoining patrol
          const safeR = ATLANTIS_COLLIDER.bodyRadius + rx * 0.72;
          const dxC = x - CASTLE_CENTER_X;
          const dzC = z - CASTLE_CENTER_Z;
          if (isOverDomeCruiser) {
            const dist = Math.hypot(dxC, dzC);
            const domeMask = T.MathUtils.smoothstep(safeR + 0.90 - dist, 0, 0.90);
            if (domeMask > 0) {
              const roofClearY = Math.min(maxClearY, ATLANTIS_COLLIDER.roofY + ry * 0.72 + 0.04);
              const minDomeY = T.MathUtils.lerp(floorHeight(x, z) + ry + 0.10, roofClearY, domeMask);
              const guardY = Math.min(baseY, minDomeY);
              if (y < guardY) y = guardY;
            }
          } else if (Math.abs(dzC) < safeR) {
            const rightEdgeX = CASTLE_CENTER_X + Math.sqrt(Math.max(0, safeR * safeR - dzC * dzC));
            const guardX = Math.min(baseX, rightEdgeX);
            if (x < guardX) x = guardX;
          }
        }

        // ─── Strict Post-Separation Tank Glass & Bed/Surface Clamp ──────────────────
        x = T.MathUtils.clamp(x, minX, maxX);
        z = T.MathUtils.clamp(z, minZ, maxZ);
        const bed = floorHeight(x, z);
        if (isBottom) {
          const hopDamp = 1 - 0.55 * castleDuck;
          y =
            bed +
            effectiveWidth * (id === 'crab' ? 0.45 : id === 'duplex_hermit_crab' ? 0.34 : 0.18) +
            touch * hopDamp * (isCrabWalker ? 0.22 : 0.17);
        } else if (isFloater) {
          y = SURFACE + 0.018 + 0.032 * Math.sin(bob) + touch * 0.14;
        } else if (inCastle) {
          const vaultMinY = ATLANTIS_COLLIDER.upperFloorY + ry * 0.72;
          const vaultMaxY = ATLANTIS_COLLIDER.upperCeilY - ry * 0.72;
          if (vaultMaxY > vaultMinY) {
            const clampedY = T.MathUtils.clamp(y, vaultMinY, vaultMaxY);
            y = T.MathUtils.lerp(y, clampedY, castleDuck);
          }
        } else {
          const minY = bed + ry + 0.10;
          y = T.MathUtils.clamp(y, minY, Math.max(minY, maxClearY));
        }

        // Publish live separated & clamped 3D bounding ellipsoid to shared peer table
        const selfPeer = peerStates[selfPeerIdx];
        selfPeer.active = !entry;
        selfPeer.x = x;
        selfPeer.y = y;
        selfPeer.z = z;
        selfPeer.rx = rx;
        selfPeer.ry = ry;
        selfPeer.rz = rz;
        selfPeer.inCastle = inCastle;

        // Compute true post-separation displacement for zero-sliding leg locomotion & velocity-aligned headings
        const dx = hasPrev ? x - prevX : 0;
        const dy = hasPrev ? y - prevY : 0;
        const dz = hasPrev ? z - prevZ : 0;
        const stepDist = Math.hypot(dx, dz);
        const speed = dt > 1e-4 ? stepDist / dt : 0;
        prevX = x;
        prevY = y;
        prevZ = z;
        hasPrev = true;

        if (isCrabWalker) {
          // Calibrated physical stride gain so every half-step matches true ground travel (ZERO sliding!)
          const strideGain = (id === 'crab' ? 18.8 : 23.5) / Math.max(0.6, effectiveWidth);
          walkPhase = (walkPhase + Math.min(stepDist, 0.65) * strideGain) % TAU;
          const rawMoveAmt = Math.min(1, speed / 0.42);
          smoothMoveAmt = T.MathUtils.damp(smoothMoveAmt, rawMoveAmt, 10, dt);
          if (Math.abs(dx) > 0.0005) {
            lastMoveDir = dx >= 0 ? 1 : -1;
          }
        }

        // Resolve heading yaw (smooth velocity-aligned head-first turns during castle visits AND separation dodges!)
        let targetYaw = patrol.pyaw;
        if (isCrabWalker) {
          targetYaw = 0.06 + 0.14 * lastMoveDir * smoothMoveAmt;
        } else if (visitPhase !== 'none') {
          if (isFrontSwimmer) {
            const vxNorm = dt > 1e-4 ? T.MathUtils.clamp(dx / (dt * 0.9), -1, 1) : 0;
            targetYaw = 0.12 + 0.24 * vxNorm;
          } else if (visitPhase === 'inside') {
            const uInside = visitDur > 1e-4 ? T.MathUtils.clamp(visitT / visitDur, 0, 1) : 1;
            const turnT = T.MathUtils.smoothstep(uInside, 0.15, 0.88);
            const fromYaw = isSandVisitor ? SAND_ENTRY_YAW : SWIM_ENTRY_YAW;
            const toYaw = isSandVisitor ? SAND_EXIT_YAW : SWIM_EXIT_YAW;
            targetYaw = fromYaw + shortestAngleDiff(fromYaw, toYaw) * turnT;
          } else if (stepDist > 0.00045) {
            // Standard -X facing models: rotateY(yaw) maps (-1,0,0) -> (-cos(yaw), 0, +sin(yaw))
            targetYaw = Math.atan2(dz, -dx);
          } else {
            targetYaw = hasYaw ? currentYaw : patrol.pyaw;
          }
          if (!isBottom && !isFrontSwimmer && dt > 1e-4) {
            visitPitch = -T.MathUtils.clamp(dy / (dt * 1.45), -0.24, 0.24);
          }
        } else if (isDirectionalSwimmer && stepDist > 0.00045) {
          // Blend nose smoothly into actual movement velocity when separation or castle curves deflect the swimmer
          const speedConfidence = T.MathUtils.smoothstep(speed, 0.08, 0.28);
          const deflectMag = Math.hypot(x - patrol.px, z - patrol.pz);
          const dodgeBlend = T.MathUtils.smoothstep(deflectMag, 0.03, 0.30);
          const velBlend = speedConfidence * Math.max(0.22, dodgeBlend * 0.92);
          if (velBlend > 0.01) {
            const velYaw = Math.atan2(dz, -dx);
            targetYaw = patrol.pyaw + shortestAngleDiff(patrol.pyaw, velYaw) * velBlend;
          }
        } else if (isFrontSwimmer && dt > 1e-4) {
          const vxNorm = T.MathUtils.clamp(dx / (dt * 0.95), -1, 1);
          targetYaw = 0.14 + 0.22 * vxNorm;
        }

        if (!hasYaw) {
          currentYaw = targetYaw;
          hasYaw = true;
        } else {
          const yawLambda = isCrabWalker ? 12 : visitPhase !== 'none' ? 5.8 : 8.5;
          currentYaw = dampAngle(currentYaw, targetYaw, yawLambda, dt);
        }

        const rawPitch =
          visitPhase !== 'none'
            ? visitPitch
            : isDirectionalSwimmer && dt > 1e-4
              ? -T.MathUtils.clamp(dy / (dt * 1.85), -0.18, 0.18)
              : 0;
        smoothPitch = T.MathUtils.damp(smoothPitch, rawPitch, 5.5, dt);

        root.position.set(x, y, z);
        root.scale.setScalar(effectiveWidth);

        const bank =
          id === 'manta'
            ? 0.4 + 0.11 * Math.sin(phase)
            : id === 'turtle'
              ? 0.36
              : isFloater
                ? 0.055 * Math.sin(bob)
                : isJelly
                  ? 0.055 * Math.sin(bob * 2 - 0.4)
                  : 0.04 * Math.sin(bob);
        const roll = isBottom
          ? 0
          : isFloater
            ? 0.075 * Math.cos(bob)
            : isJelly
              ? -0.095 * dir * Math.cos(orbit) + 0.05 * Math.sin(bob)
              : visitPhase !== 'none'
                ? smoothPitch + 0.04 * Math.sin(bob - 0.9)
                : smoothPitch + 0.065 * Math.sin(bob - 0.9);
        root.rotation.set(isBottom ? 0 : bank, currentYaw, roll, 'YZX');

        if (isCrabWalker) {
          animal.animate(walkPhase, bob, touch, night, smoothMoveAmt, lastMoveDir);
        } else {
          animal.animate(phase, bob, touch, night, patrol.patMoveAmt, patrol.patMoveDir);
        }

        shadow.position.set(x, bed + 0.037, z);
        shadow.scale.set(
          effectiveWidth * (isBottom ? 1.24 : 1.06),
          1,
          effectiveWidth * (isBottom ? 0.55 : 0.46),
        );
        shadow.material.opacity = isBottom ? 0.45 : 0.19 / (1 + (y - bed) * 0.23);

        if (entry) {
          // Clear the rim, cross the surface at the splash point, then blend into
          // the live swim path so even a moving animal settles without snapping.
          entry.time += dt;
          const flight = Math.min(1, entry.time / SPLASH_DELAY);
          const dive = T.MathUtils.clamp((entry.time - SPLASH_DELAY) / SETTLE_TIME, 0, 1);
          const glide = 1 - (1 - dive) ** 2;
          const size = 0.34 + 0.28 * flight + 0.38 * glide;
          const edge = Math.sign(entry.x) * (W / 2 - 0.54);
          root.position.set(
            T.MathUtils.lerp(T.MathUtils.lerp(edge, entry.x, flight), x, glide),
            T.MathUtils.lerp(SURFACE, y, 1 - (1 - dive) ** 3) +
              (1 - flight) * (H / 2 + 0.04 - SURFACE + 0.82 * flight),
            z * glide,
          );
          root.quaternion.slerp(entry.rotation, 1 - T.MathUtils.smoothstep(dive, 0, 1));
          root.scale.multiplyScalar(size);
          const landing = floorHeight(root.position.x, root.position.z);
          shadow.position.set(root.position.x, landing + 0.037, root.position.z);
          shadow.scale.multiplyScalar(size);
          shadow.material.opacity *= glide;
          if (dive === 1) {
            entry = undefined;
            hasPrev = false;
          }
        }
      },
      lift:
        id === 'oarfish'
          ? 0.15
          : id === 'arowana' || id === 'narwhal' || id === 'salmon' || id === 'koi'
            ? 0.205
            : id === 'manta'
              ? 0.33
              : isBottom
                ? 0.49
                : 0.36,
    };
  });
  return animals;
}

// Place a name close to its owner, preferring the space above the animal.
// Hide a tag if a steep viewing angle leaves no free space for it.
export function labelSchool(
  school: ReturnType<typeof buildSchool>,
  camera: T.OrthographicCamera,
  w: number,
  h: number,
  desktop = false,
) {
  const scale = (h * camera.zoom) / (camera.top - camera.bottom);
  const projected = new T.Vector3();
  const visible = school
    .filter((a) => a.root.visible)
    .map((a) => {
      projected.copy(a.labelPos ?? a.root.position).project(camera);
      const size = (a.labelSize ?? a.root.scale.x) * scale;
      return {
        tag: a.tag,
        x: (projected.x + 1) * 0.5 * w,
        y: (1 - projected.y) * 0.5 * h,
        rx: size * 0.29,
        ry: size * a.lift,
      };
    });
  const occupied = visible.map((o) => ({ ...o, ry: o.ry * 0.73 }));
  for (const o of visible) {
    // Leave extra room for longer English names without forcing a layout
    // measurement after every DOM update in the animation loop.
    const long = (o.tag.textContent?.length ?? 0) >= 6;
    const rx = (w <= 690 ? 26 : 36) + (long ? 6 : 0),
      ry = w <= 690 ? 10 : 13;
    if (o.x < 0 || o.x > w || o.y < 0 || o.y > h) {
      if (!o.tag.hidden) o.tag.hidden = true;
      continue;
    }
    let placed = false;
    for (const [dx, dy] of [
      [0, -1],
      [0, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
      [0, -1.62],
    ]) {
      const x = T.MathUtils.clamp(o.x + dx * rx * 1.35, rx, w - rx),
        y = o.y + dy * (o.ry + ry + 3);
      if (
        y < ry ||
        (desktop && y - ry < 34 && (x - rx < 130 || x + rx > w - 163)) ||
        y > h - ry ||
        occupied.some((b) => Math.abs(x - b.x) < rx + b.rx && Math.abs(y - b.y) < ry + b.ry)
      )
        continue;
      placed = true;
      o.tag.style.transform = 'translate(' + x + 'px,' + y + 'px) translate(-50%,-50%)';
      occupied.push({ x, y, rx, ry, tag: o.tag });
      break;
    }
    if (o.tag.hidden === placed) o.tag.hidden = !placed;
  }
}
