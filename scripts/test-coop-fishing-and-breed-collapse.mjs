import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

// Import the pure TypeScript loot engine directly via Node 22+ strip-types (or tsx fallback)
const lootMod = await import('../src/coopFishingLoot.ts');
const {
  DUAL_FISHING_BASE_WEIGHTS,
  DUAL_FISHING_CATCH_ORDER,
  isDualFishingBigBiteCatch,
  computeDualFishingWeights,
  rollDualFishingBite,
  resolveDualFishingVictoryCatch,
} = lootMod;

const COOP_IDS = new Set([
  'yin_yang_koi',
  'kissing_gourami',
  'twin_jellyfish',
  'sunfish',
  'sushi_boat',
  'twin_electric_eel',
  'duplex_hermit_crab',
  'starlight_whale',
  'twin_seadragon',
  'twin_bond_crown',
]);
const LEGENDARY_IDS = new Set([
  'starlight_whale',
  'twin_seadragon',
  'twin_bond_crown',
  'crown',
  'arowana',
  'manta',
  'narwhal',
  'angler',
  'diamond_crown',
  'oarfish',
]);

// Deterministic PRNG (Mulberry32) so tests are 100% reproducible and fast
function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 1. Exact weight sum assertions (80.00% Co-op + 20.00% Solo = 100.00%)
{
  let total = 0;
  let coopSum = 0;
  let soloSum = 0;
  assert.equal(DUAL_FISHING_CATCH_ORDER.length, 25, 'must cover all 25 species');
  for (const id of DUAL_FISHING_CATCH_ORDER) {
    const w = DUAL_FISHING_BASE_WEIGHTS[id];
    assert.ok(w > 0, `base weight for ${id} must be > 0`);
    total += w;
    if (COOP_IDS.has(id)) coopSum += w;
    else soloSum += w;
  }
  assert.ok(Math.abs(coopSum - 80.0) < 1e-9, `coopSum=${coopSum} expected 80.0`);
  assert.ok(Math.abs(soloSum - 20.0) < 1e-9, `soloSum=${soloSum} expected 20.0`);
  assert.ok(Math.abs(total - 100.0) < 1e-9, `total=${total} expected 100.0`);
  console.log('PASS [1/6] Exact 80.00% Co-op + 20.00% Solo = 100.00% base weight table');
}

// 2. 100,000-cast Monte Carlo: Baseline (no teamwork synergy, default desktop Boat sea)
{
  const N = 100_000;
  const rng = makeRng(20261218);
  const counts = Object.fromEntries(DUAL_FISHING_CATCH_ORDER.map((id) => [id, 0]));
  let coopCnt = 0;
  let legendCnt = 0;

  for (let i = 0; i < N; i++) {
    const bite = rollDualFishingBite({ mode: 'y_dual', sceneId: 'boat' }, rng);
    const fin = resolveDualFishingVictoryCatch(
      bite.catchId,
      bite.isBigBite,
      { mode: 'y_dual', sceneId: 'boat', syncRatio: 0, syncTotalSec: 0, rescueCount: 0 },
      rng,
    );
    assert.equal(fin.catchId, bite.catchId, 'no-synergy victory must preserve initial bite');
    assert.equal(fin.upgradedBySynergy, false);
    counts[fin.catchId] += 1;
    if (COOP_IDS.has(fin.catchId)) coopCnt += 1;
    if (LEGENDARY_IDS.has(fin.catchId)) legendCnt += 1;
  }

  for (const id of DUAL_FISHING_CATCH_ORDER) {
    const empirical = (counts[id] / N) * 100;
    const expected = DUAL_FISHING_BASE_WEIGHTS[id];
    assert.ok(counts[id] > 0, `${id} must be obtainable (got 0 in ${N} casts)`);
    assert.ok(
      Math.abs(empirical - expected) < 0.35,
      `${id}: empirical=${empirical.toFixed(2)}% vs expected=${expected.toFixed(2)}%`,
    );
  }
  const coopPct = (coopCnt / N) * 100;
  const legPct = (legendCnt / N) * 100;
  assert.ok(Math.abs(coopPct - 80.0) < 0.4, `coopPct=${coopPct.toFixed(2)}%`);
  assert.ok(Math.abs(legPct - 7.84) < 0.35, `legPct=${legPct.toFixed(2)}%`);
  console.log(
    `PASS [2/6] 100k Baseline Monte Carlo: Co-op=${coopPct.toFixed(2)}%, Solo=${(100 - coopPct).toFixed(2)}%, Legendary=${legPct.toFixed(2)}%, Jellyfish=${((counts.twin_jellyfish / N) * 100).toFixed(2)}%, Whale=${((counts.starlight_whale / N) * 100).toFixed(2)}%`,
  );
}

// 3. 100,000-cast Monte Carlo: Y-Rig High Sync (syncRatio=0.78, syncTotalSec=4.0)
{
  const N = 100_000;
  const rng = makeRng(20261219);
  const counts = Object.fromEntries(DUAL_FISHING_CATCH_ORDER.map((id) => [id, 0]));
  let upgrades = 0;
  let downgrades = 0;
  const ctx = { mode: 'y_dual', sceneId: 'boat', syncRatio: 0.78, syncTotalSec: 4.0, rescueCount: 0 };
  const { weights: expectedW } = computeDualFishingWeights(ctx);
  const wSum = Object.values(expectedW).reduce((a, b) => a + b, 0);

  for (let i = 0; i < N; i++) {
    const bite = rollDualFishingBite({ mode: 'y_dual', sceneId: 'boat' }, rng);
    const fin = resolveDualFishingVictoryCatch(bite.catchId, bite.isBigBite, ctx, rng);
    if (bite.isBigBite && !isDualFishingBigBiteCatch(fin.catchId)) downgrades += 1;
    if (fin.upgradedBySynergy) upgrades += 1;
    counts[fin.catchId] += 1;
  }

  assert.equal(downgrades, 0, 'Big Bites must NEVER be downgraded on victory');
  assert.ok(upgrades > 0, 'High sync should trigger synergy upgrades from normal bites');
  for (const id of DUAL_FISHING_CATCH_ORDER) {
    const empirical = (counts[id] / N) * 100;
    const expected = (expectedW[id] / wSum) * 100;
    assert.ok(counts[id] > 0, `${id} must remain obtainable in Y-Rig high sync`);
    assert.ok(
      Math.abs(empirical - expected) < 0.4,
      `Y-Rig ${id}: empirical=${empirical.toFixed(2)}% vs exact Bayes expected=${expected.toFixed(2)}%`,
    );
  }
  console.log(
    `PASS [3/6] 100k Y-Rig High Sync: Seadragon=${((counts.twin_seadragon / N) * 100).toFixed(2)}%, Eel=${((counts.twin_electric_eel / N) * 100).toFixed(2)}%, Whale=${((counts.starlight_whale / N) * 100).toFixed(2)}%, Jellyfish=${((counts.twin_jellyfish / N) * 100).toFixed(2)}%, Upgrades=${((upgrades / N) * 100).toFixed(2)}%, Downgrades=0`,
  );
}

// 4. 100,000-cast Monte Carlo: Split-Assist Heavy Mash (assistMashCount=18, assistPeakPower=0.95)
{
  const N = 100_000;
  const rng = makeRng(20261220);
  const counts = Object.fromEntries(DUAL_FISHING_CATCH_ORDER.map((id) => [id, 0]));
  let downgrades = 0;
  const ctx = { mode: 'split_assist', sceneId: 'boat', assistMashCount: 18, assistPeakPower: 0.95 };
  const { weights: expectedW } = computeDualFishingWeights(ctx);
  const wSum = Object.values(expectedW).reduce((a, b) => a + b, 0);

  for (let i = 0; i < N; i++) {
    const bite = rollDualFishingBite({ mode: 'split_assist', sceneId: 'boat' }, rng);
    const fin = resolveDualFishingVictoryCatch(bite.catchId, bite.isBigBite, ctx, rng);
    if (bite.isBigBite && !isDualFishingBigBiteCatch(fin.catchId)) downgrades += 1;
    counts[fin.catchId] += 1;
  }

  assert.equal(downgrades, 0, 'Big Bites must NEVER be downgraded in Split-Assist');
  for (const id of DUAL_FISHING_CATCH_ORDER) {
    const empirical = (counts[id] / N) * 100;
    const expected = (expectedW[id] / wSum) * 100;
    assert.ok(counts[id] > 0, `${id} must remain obtainable in Split-Assist heavy mash`);
    assert.ok(
      Math.abs(empirical - expected) < 0.4,
      `Split ${id}: empirical=${empirical.toFixed(2)}% vs exact Bayes expected=${expected.toFixed(2)}%`,
    );
  }
  console.log(
    `PASS [4/6] 100k Split-Assist Heavy Mash: Whale=${((counts.starlight_whale / N) * 100).toFixed(2)}%, Crown=${((counts.twin_bond_crown / N) * 100).toFixed(2)}%, Sunfish=${((counts.sunfish / N) * 100).toFixed(2)}%, Jellyfish=${((counts.twin_jellyfish / N) * 100).toFixed(2)}%, Downgrades=0`,
  );
}

// 5. 100,000-cast Monte Carlo: Y-Rig Rescue + Ultra Sync (syncRatio=0.88, rescues=1)
{
  const N = 100_000;
  const rng = makeRng(20261221);
  const counts = Object.fromEntries(DUAL_FISHING_CATCH_ORDER.map((id) => [id, 0]));
  const ctx = { mode: 'y_dual', sceneId: 'boat', syncRatio: 0.88, syncTotalSec: 4.2, rescueCount: 1 };
  const { weights: expectedW } = computeDualFishingWeights(ctx);
  const wSum = Object.values(expectedW).reduce((a, b) => a + b, 0);

  for (let i = 0; i < N; i++) {
    const bite = rollDualFishingBite({ mode: 'y_dual', sceneId: 'boat' }, rng);
    const fin = resolveDualFishingVictoryCatch(bite.catchId, bite.isBigBite, ctx, rng);
    counts[fin.catchId] += 1;
  }

  const crownPct = (counts.twin_bond_crown / N) * 100;
  const crabPct = (counts.duplex_hermit_crab / N) * 100;
  assert.ok(Math.abs(crownPct - (expectedW.twin_bond_crown / wSum) * 100) < 0.35);
  assert.ok(Math.abs(crabPct - (expectedW.duplex_hermit_crab / wSum) * 100) < 0.35);
  console.log(
    `PASS [5/6] 100k Y-Rig Rescue+88% Sync: TwinBondCrown=${crownPct.toFixed(2)}%, HermitCrab=${crabPct.toFixed(2)}%, Seadragon=${((counts.twin_seadragon / N) * 100).toFixed(2)}%`,
  );
}

// 6. Static regression guard for orphaned built-in breed collapse bug
{
  const menuMain = fs.readFileSync(path.join(root, 'src/menuMain.ts'), 'utf8');
  const styleCss = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8');
  const dualDemo = fs.readFileSync(path.join(root, 'src/visit/demos/dualFishingDemo.ts'), 'utf8');
  const pianoDesktop = fs.readFileSync(path.join(root, 'src/piano/catPianoDesktop.ts'), 'utf8');

  assert.ok(
    menuMain.includes("removeItem(LEGACY_BUILTIN_BREEDS_COLLAPSED_STORAGE_KEY)"),
    'menuMain.ts must purge legacy kurocat_builtin_breeds_collapsed key',
  );
  assert.ok(
    menuMain.includes("builtinBreedsWrapEl.classList.remove('is-collapsed')"),
    'menuMain.ts must always strip stale .is-collapsed from #builtin-breeds-wrap',
  );
  assert.ok(
    !menuMain.includes('btnBuiltinBreedsCollapseEl'),
    'menuMain.ts must not keep dead btnBuiltinBreedsCollapseEl handler',
  );
  assert.ok(
    !styleCss.includes('.inline-builtin-breeds-wrap.is-collapsed .breed-chips'),
    'style.css must not hide .breed-chips via dead nested .inline-builtin-breeds-wrap.is-collapsed',
  );
  assert.ok(
    !styleCss.includes('.inline-imported-skins-wrap.is-collapsed .inline-imported-chips'),
    'style.css must not hide .inline-imported-chips via dead nested .inline-imported-skins-wrap.is-collapsed',
  );
  assert.ok(
    !dualDemo.includes('Math.random() < 0.45'),
    'dualFishingDemo.ts must not hardcode 45% rare bite probability',
  );
  assert.ok(
    dualDemo.includes('rollDualFishingBite') && dualDemo.includes('resolveDualFishingVictoryCatch'),
    'dualFishingDemo.ts must use exact weighted 80/20 bite & victory loot functions',
  );
  assert.ok(
    pianoDesktop.includes('onStagePointerMove') &&
      pianoDesktop.includes('nextAutoHide !== prevAutoHide'),
    'catPianoDesktop.ts must wake toolbar on pointermove and notify onLayoutChange on autohide toggle for Win7 ULW & fit sync',
  );
  console.log('PASS [6/6] Static regression guards for orphaned breed collapse, dual fishing & piano toolbar reveal');
}

console.log('\nALL 6 DUAL-FISHING & BREED-COLLAPSE SUITES PASSED!');
