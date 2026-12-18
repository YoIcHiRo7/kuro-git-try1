import type { CoopFishingCatchId, FishingCatchId, FishingSceneId } from './fishingTypes';

/**
 * Pure, zero-DOM / zero-Three.js dual-cat fishing probability engine.
 *
 * Pool composition (exact baseline sum = 100.00):
 * - 80.00% Co-op Exclusive Pool (10 species):
 *   - Co-op Rare (48.00%): yin_yang_koi 18.0, kissing_gourami 16.0, twin_jellyfish 14.0
 *   - Co-op Epic / Feast (25.00%): sushi_boat 7.5, sunfish 6.5, twin_electric_eel 6.0, duplex_hermit_crab 5.0
 *   - Co-op Legendary / Mythic (7.00%): starlight_whale 3.0, twin_seadragon 2.5, twin_bond_crown 1.5
 * - 20.00% Solo Classic Pool (15 species, exact 20% proportional slice of solo FISH_CATALOG):
 *   - Common (11.96%): drumstick 4.76, puffer 3.60, salmon 3.60
 *   - Uncommon (5.60%): turtle 2.20, koi 2.00, octopus 1.40
 *   - Epic (1.60%): lobster 1.00, crab 0.60
 *   - Legendary (0.84%): crown 0.20, arowana 0.20, manta 0.16, narwhal 0.10, angler 0.10, diamond_crown 0.04, oarfish 0.04
 *
 * Every single one of the 25 species is obtainable in BOTH Y-Rig and Split-Assist modes and in
 * the default desktop Sailboat sea (`boat`). Teamwork milestones apply fair weight multipliers
 * rather than 100% hard-overriding the catch, preserving rarity while rewarding good co-op play.
 */

export type DualFishingMode = 'y_dual' | 'split_assist';

export interface CoopCatchRollContext {
  mode: DualFishingMode;
  sceneId: FishingSceneId;
  isRare?: boolean;
  syncRatio?: number;
  syncTotalSec?: number;
  rescueCount?: number;
  assistMashCount?: number;
  assistPeakPower?: number;
}

export interface DualFishingBiteRoll {
  catchId: FishingCatchId;
  isBigBite: boolean;
}

export interface DualFishingVictoryResolution {
  catchId: FishingCatchId;
  isRare: boolean;
  upgradedBySynergy: boolean;
}

export const DUAL_FISHING_CATCH_ORDER: readonly FishingCatchId[] = [
  // Co-op Rare (48.00)
  'yin_yang_koi',
  'kissing_gourami',
  'twin_jellyfish',
  // Co-op Epic (25.00)
  'sushi_boat',
  'sunfish',
  'twin_electric_eel',
  'duplex_hermit_crab',
  // Co-op Legendary / Mythic (7.00)
  'starlight_whale',
  'twin_seadragon',
  'twin_bond_crown',
  // Solo Common (11.96)
  'drumstick',
  'puffer',
  'salmon',
  // Solo Uncommon (5.60)
  'turtle',
  'koi',
  'octopus',
  // Solo Epic (1.60)
  'lobster',
  'crab',
  // Solo Legendary (0.84)
  'crown',
  'arowana',
  'manta',
  'narwhal',
  'angler',
  'diamond_crown',
  'oarfish',
] as const;

export const DUAL_FISHING_BASE_WEIGHTS: Readonly<Record<FishingCatchId, number>> = {
  yin_yang_koi: 18.0,
  kissing_gourami: 16.0,
  twin_jellyfish: 14.0,
  sushi_boat: 7.5,
  sunfish: 6.5,
  twin_electric_eel: 6.0,
  duplex_hermit_crab: 5.0,
  starlight_whale: 3.0,
  twin_seadragon: 2.5,
  twin_bond_crown: 1.5,

  drumstick: 4.76,
  puffer: 3.6,
  salmon: 3.6,
  turtle: 2.2,
  koi: 2.0,
  octopus: 1.4,
  lobster: 1.0,
  crab: 0.6,
  crown: 0.2,
  arowana: 0.2,
  manta: 0.16,
  narwhal: 0.1,
  angler: 0.1,
  diamond_crown: 0.04,
  oarfish: 0.04,
};

const BIG_BITE_SET: ReadonlySet<FishingCatchId> = new Set<FishingCatchId>([
  // Co-op Epic & Legendary (25.00 + 7.00 = 32.00)
  'sushi_boat',
  'sunfish',
  'twin_electric_eel',
  'duplex_hermit_crab',
  'starlight_whale',
  'twin_seadragon',
  'twin_bond_crown',
  // Solo Epic & Legendary (1.60 + 0.84 = 2.44)
  'lobster',
  'crab',
  'crown',
  'arowana',
  'manta',
  'narwhal',
  'angler',
  'diamond_crown',
  'oarfish',
]);

export function isDualFishingBigBiteCatch(id: FishingCatchId): boolean {
  return BIG_BITE_SET.has(id);
}

/**
 * Computes effective catch weights for a dual fishing roll given mode, scene, and optional
 * live fight teamwork telemetry. Passing only `{ mode, sceneId }` produces the pre-fight baseline.
 */
export function computeDualFishingWeights(
  ctx: Pick<
    CoopCatchRollContext,
    'mode' | 'sceneId' | 'syncRatio' | 'syncTotalSec' | 'rescueCount' | 'assistMashCount' | 'assistPeakPower'
  >,
): { weights: Record<FishingCatchId, number>; hasFightSynergy: boolean } {
  const weights: Record<FishingCatchId, number> = { ...DUAL_FISHING_BASE_WEIGHTS };

  // Scene affinity (pre-fight & victory): Lotus / Aurora seas double twin_jellyfish affinity,
  // while default Boat sea keeps twin_jellyfish at its full 14% baseline so desktop players never hit 0%.
  if (ctx.sceneId === 'lotus' || ctx.sceneId === 'ice') {
    weights.twin_jellyfish *= 2.0;
  }

  let hasFightSynergy = false;
  if (ctx.mode === 'y_dual') {
    const syncRatio = Math.max(0, ctx.syncRatio ?? 0);
    const syncSec = Math.max(0, ctx.syncTotalSec ?? 0);
    const rescues = Math.max(0, ctx.rescueCount ?? 0);

    // Non-overlapping sync-duration tiers so high sync boosts epic/legendary without diluting them via low-tier bloat
    if (syncSec >= 3.0) {
      weights.twin_electric_eel *= 2.5;
      hasFightSynergy = true;
    } else if (syncSec >= 1.0) {
      weights.kissing_gourami *= 1.8;
      hasFightSynergy = true;
    } else if (syncSec >= 0.3) {
      weights.yin_yang_koi *= 1.3;
      hasFightSynergy = true;
    }

    if (rescues > 0) {
      weights.duplex_hermit_crab *= 3.0;
      hasFightSynergy = true;
    }
    if (syncRatio >= 0.70) {
      weights.twin_seadragon *= 3.0;
      hasFightSynergy = true;
    }
    if (syncRatio >= 0.85 || (rescues > 0 && syncRatio >= 0.45)) {
      weights.twin_bond_crown *= 3.2;
      hasFightSynergy = true;
    }
  } else {
    const mashes = Math.max(0, ctx.assistMashCount ?? 0);
    const peak = Math.max(0, ctx.assistPeakPower ?? 0);

    if (mashes >= 10) {
      weights.sunfish *= 2.5;
      hasFightSynergy = true;
    }
    if (mashes >= 15 || peak >= 0.92) {
      weights.starlight_whale *= 3.0;
      weights.twin_bond_crown *= 3.2;
      hasFightSynergy = true;
    }
  }

  return { weights, hasFightSynergy };
}

function pickWeightedFrom(
  weights: Readonly<Record<FishingCatchId, number>>,
  filter: ((id: FishingCatchId) => boolean) | null,
  rng: () => number,
): FishingCatchId {
  let total = 0;
  for (const id of DUAL_FISHING_CATCH_ORDER) {
    if (filter && !filter(id)) continue;
    total += Math.max(0, weights[id] || 0);
  }
  if (total <= 0) {
    return 'yin_yang_koi';
  }
  let r = Math.min(0.999999999, Math.max(0, rng())) * total;
  let lastValid: FishingCatchId = 'yin_yang_koi';
  for (const id of DUAL_FISHING_CATCH_ORDER) {
    if (filter && !filter(id)) continue;
    const w = Math.max(0, weights[id] || 0);
    if (w <= 0) continue;
    lastValid = id;
    r -= w;
    if (r <= 0) return id;
  }
  return lastValid;
}

function computeBigBiteShare(weights: Readonly<Record<FishingCatchId, number>>): number {
  let total = 0;
  let big = 0;
  for (const id of DUAL_FISHING_CATCH_ORDER) {
    const w = Math.max(0, weights[id] || 0);
    total += w;
    if (isDualFishingBigBiteCatch(id)) big += w;
  }
  return total > 0 ? big / total : 0;
}

/**
 * Rolls the initial bite using the exact pre-fight weighted 80/20 table.
 * Big Bite (`isBigBite = true`) occurs at the exact Epic + Legendary base share (34.44% in Boat sea).
 */
export function rollDualFishingBite(
  ctx: Pick<CoopCatchRollContext, 'mode' | 'sceneId'>,
  rng: () => number = Math.random,
): DualFishingBiteRoll {
  const { weights } = computeDualFishingWeights({ mode: ctx.mode, sceneId: ctx.sceneId });
  const catchId = pickWeightedFrom(weights, null, rng);
  return {
    catchId,
    isBigBite: isDualFishingBigBiteCatch(catchId),
  };
}

/**
 * Resolves the final catch on victory using exact Bayes-stratified synergy evaluation:
 * - If no fight synergy milestone was reached: preserves the initial weighted bite roll verbatim (exact 80/20 table).
 * - If teamwork milestones fired:
 *   - Big Bites are NEVER downgraded to Normal tier.
 *   - If teamwork increased overall Big-Bite probability (`pBoostBig > pBaseBig`), Normal Bites upgrade
 *     to Big Bites with exact probability `(pBoostBig - pBaseBig) / (1 - pBaseBig)` so the marginal
 *     distribution across all 25 species equals the boosted weighted table to mathematical perfection.
 */
export function resolveDualFishingVictoryCatch(
  initialCatchId: FishingCatchId,
  initialIsBigBite: boolean,
  ctx: CoopCatchRollContext,
  rng: () => number = Math.random,
): DualFishingVictoryResolution {
  const { weights: baseWeights } = computeDualFishingWeights({
    mode: ctx.mode,
    sceneId: ctx.sceneId,
  });
  const { weights: boostWeights, hasFightSynergy } = computeDualFishingWeights(ctx);

  if (!hasFightSynergy) {
    return {
      catchId: initialCatchId,
      isRare: initialIsBigBite,
      upgradedBySynergy: false,
    };
  }

  const pBaseBig = computeBigBiteShare(baseWeights);
  const pBoostBig = computeBigBiteShare(boostWeights);

  let finalIsBig = initialIsBigBite;
  let upgradedBySynergy = false;

  if (!initialIsBigBite && pBoostBig > pBaseBig && pBaseBig < 1) {
    const pUpgrade = Math.min(1, Math.max(0, (pBoostBig - pBaseBig) / (1 - pBaseBig)));
    if (rng() < pUpgrade) {
      finalIsBig = true;
      upgradedBySynergy = true;
    }
  }

  const finalCatchId = pickWeightedFrom(
    boostWeights,
    (id) => isDualFishingBigBiteCatch(id) === finalIsBig,
    rng,
  );

  return {
    catchId: finalCatchId,
    isRare: finalIsBig,
    upgradedBySynergy,
  };
}

/**
 * Backwards-compatible wrapper retained for external callers: returns an upgraded/re-rolled
 * species only when teamwork synergy actually changes the catch, or `null` to keep `baseId`.
 */
export function resolveCoopExclusiveUpgrade(
  baseId: CoopFishingCatchId | FishingCatchId | string,
  ctx: CoopCatchRollContext,
  rng: () => number = Math.random,
): FishingCatchId | null {
  const validBase: FishingCatchId =
    baseId in DUAL_FISHING_BASE_WEIGHTS ? (baseId as FishingCatchId) : 'yin_yang_koi';
  const initialBig =
    typeof ctx.isRare === 'boolean' ? ctx.isRare : isDualFishingBigBiteCatch(validBase);
  const res = resolveDualFishingVictoryCatch(validBase, initialBig, ctx, rng);
  return res.catchId !== validBase ? res.catchId : null;
}
