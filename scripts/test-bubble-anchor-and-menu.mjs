import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { computeAgentBubbleAnchor } from '../src/bubbleAnchor.ts';

test('computeAgentBubbleAnchor: 3D cat with headphones + Santa hat stays inside stage at 50% and 100% (#312)', () => {
  for (const stageHeight of [220, 440, 880]) {
    const res = computeAgentBubbleAnchor({
      stageHeight,
      peekEdge: 'none',
      is3D: true,
      keyboardLayout: '65',
      headphonesOn: true,
      catBreed: 'black',
      headwear: 'hat',
      skinProfile: 'cat',
    });
    assert.ok(
      res.desiredBottomPx < stageHeight,
      `stageHeight=${stageHeight}: desiredBottomPx=${res.desiredBottomPx} must stay below stageHeight`,
    );
    assert.ok(
      res.builtInHeadroomPx > 0,
      `stageHeight=${stageHeight}: builtInHeadroomPx=${res.builtInHeadroomPx} should stay positive`,
    );
  }
});

test('computeAgentBubbleAnchor: headwear tiers are monotonically ordered and bounded across all skins & layouts', () => {
  const breeds = [
    { catBreed: 'black', is3D: true, headphonesOn: true, skinProfile: 'cat' },
    { catBreed: 'black', is3D: false, headphonesOn: true, skinProfile: 'cat' },
    { catBreed: 'dafeiyu', is3D: false, headphonesOn: false, skinProfile: 'cat' },
    { catBreed: 'naiwa', is3D: true, headphonesOn: false, skinProfile: 'cat' },
    { catBreed: 'plaza-custom-1', is3D: true, headphonesOn: false, skinProfile: 'plaza_3d' },
    { catBreed: 'plaza-custom-2', is3D: false, headphonesOn: false, skinProfile: 'plaza_sprite_2d' },
  ];
  for (const b of breeds) {
    for (const keyboardLayout of ['65', '98', '108']) {
      for (const stageHeight of [100, 220, 440]) {
        const tiers = ['none', 'crown', 'hat', 'tall'].map((headwear) =>
          computeAgentBubbleAnchor({
            stageHeight,
            peekEdge: 'none',
            is3D: b.is3D,
            keyboardLayout,
            headphonesOn: b.headphonesOn,
            catBreed: b.catBreed,
            headwear,
            skinProfile: b.skinProfile,
          }),
        );
        for (let i = 1; i < tiers.length; i += 1) {
          assert.ok(
            tiers[i].desiredBottomPx >= tiers[i - 1].desiredBottomPx,
            `monotonicity failed for ${b.catBreed} ${keyboardLayout} h=${stageHeight}`,
          );
        }
        // Even with tall headwear at tiny 100px height, anchor never blasts way past the top edge
        assert.ok(
          tiers[3].desiredBottomPx <= stageHeight + 12,
          `excessive overshoot for ${b.catBreed} ${keyboardLayout} h=${stageHeight}: ${tiers[3].desiredBottomPx}`,
        );
      }
    }
  }
});

test('anti-clipping & menu reliability regression guards in source files', () => {
  const mainTs = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  const petCss = readFileSync(new URL('../src/pet.css', import.meta.url), 'utf8');
  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const libRs = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');

  // 1. Overhead stack must clamp strictly against actual window.innerHeight, never virtual headroom
  assert.ok(
    mainTs.includes('const actualWinH = Math.max(1, Math.floor(window.innerHeight > 0 ? window.innerHeight : stageH));'),
    'main.ts must clamp maxSafeBottom strictly against real window.innerHeight',
  );
  assert.ok(
    !mainTs.includes('const effectiveWinH = Math.max(stageH, window.innerHeight, stageH + appliedBubbleHeadroomLog);'),
    'virtual effectiveWinH headroom clamp must stay removed',
  );

  // 2. Stale-epoch IPC completion must re-schedule layout for the new scale instead of dropping it
  assert.ok(
    mainTs.includes('if (reqEpoch !== bubbleHeadroomEpoch) {'),
    'flushBubbleHeadroomRequest().finally must reschedule layout when epoch advanced mid-flight',
  );

  // 3. Tauri desktop right-click menu must retry cleanly and never mount legacy inline menu
  assert.ok(
    mainTs.includes('if (!isTauriRuntime) {') && mainTs.includes('const delays = [0, 90, 200];'),
    'openContextMenu must gate legacy inline menu to browser preview and retry in Tauri',
  );
  assert.ok(
    !indexHtml.includes('id="update-hint">v5.2.0<'),
    'index.html must not hardcode stale v5.2.0 in legacy menu template',
  );

  // 4. Notification bubble texts must wrap gracefully across all window widths
  for (const cls of ['.santa-hat-bubble-text', '.companion-bubble-text', '.update-toast-text']) {
    const start = petCss.indexOf(`\n${cls} {`);
    assert.ok(start >= 0, `missing CSS rule for ${cls}`);
    const block = petCss.slice(start, petCss.indexOf('}', start));
    assert.ok(
      block.includes('white-space: normal;') && !block.includes('white-space: nowrap;'),
      `${cls} must allow wrapping instead of nowrap clipping`,
    );
  }

  // 5. Rust side menu teardown mutex + retry build must be present
  assert.ok(libRs.includes('pub menu_destroying: Arc<AtomicBool>,'));
  assert.ok(libRs.includes('async fn build_side_menu_window_with_retry('));
  assert.ok(libRs.includes('fn fallback_side_menu_geometry('));
});
