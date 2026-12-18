import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CASUAL_BITE_WAIT_MAX_S,
  CASUAL_BITE_WAIT_MIN_S,
  DEFAULT_FISHING_SNAPSHOT,
  FOCUS_BITE_WAIT_MAX_S,
  FOCUS_BITE_WAIT_MIN_S,
  KEYS_PER_FISHING_CAST,
  cloneFishingSnapshot,
  consumeFishingTreatOnSnapshot,
  getFishingTreatStock,
  hasFishingTreatStock,
  isFishingUnlimitedCasts,
  normalizeFishingRuleMode,
  recordTypingKeyOnSnapshot,
  rollFishingWaitDuration,
} from '../src/fishingTypes.ts';

test('default fishing mode is casual (unlimited casts, counting off)', () => {
  assert.equal(DEFAULT_FISHING_SNAPSHOT.ruleMode, 'casual');
  assert.equal(DEFAULT_FISHING_SNAPSHOT.typingCountEnabled, false);
  assert.equal(isFishingUnlimitedCasts(DEFAULT_FISHING_SNAPSHOT), true);
});

test('legacy snapshot migration defaults everyone to casual unless focus was explicitly chosen', () => {
  assert.equal(normalizeFishingRuleMode(undefined, false), 'casual');
  assert.equal(normalizeFishingRuleMode(undefined, true), 'casual');
  assert.equal(normalizeFishingRuleMode('casual', true), 'casual');
  assert.equal(normalizeFishingRuleMode('focus', false), 'focus');

  const upgradedLegacy = cloneFishingSnapshot({
    ...DEFAULT_FISHING_SNAPSHOT,
    ruleMode: undefined,
    typingCountEnabled: true,
  });
  assert.equal(upgradedLegacy.ruleMode, 'casual');
  assert.equal(upgradedLegacy.typingCountEnabled, false);
  assert.equal(isFishingUnlimitedCasts(upgradedLegacy), true);

  const explicitFocus = cloneFishingSnapshot({
    ...DEFAULT_FISHING_SNAPSHOT,
    ruleMode: 'focus',
    typingCountEnabled: false,
  });
  assert.equal(explicitFocus.ruleMode, 'focus');
  assert.equal(explicitFocus.typingCountEnabled, true);
  assert.equal(isFishingUnlimitedCasts(explicitFocus), false);

  const forcedCasual = cloneFishingSnapshot({
    ...DEFAULT_FISHING_SNAPSHOT,
    ruleMode: 'casual',
    typingCountEnabled: true,
  });
  assert.equal(forcedCasual.ruleMode, 'casual');
  assert.equal(forcedCasual.typingCountEnabled, false);
  assert.equal(isFishingUnlimitedCasts(forcedCasual), true);
});

test('casual mode waits 10-15s random; focus mode keeps unchanged 6-10s random', () => {
  assert.equal(CASUAL_BITE_WAIT_MIN_S, 10.0);
  assert.equal(CASUAL_BITE_WAIT_MAX_S, 15.0);
  assert.equal(FOCUS_BITE_WAIT_MIN_S, 6.0);
  assert.equal(FOCUS_BITE_WAIT_MAX_S, 10.0);

  assert.equal(rollFishingWaitDuration('casual', 0, () => 0), 10.0);
  assert.equal(rollFishingWaitDuration('casual', 0, () => 0.5), 12.5);
  assert.equal(rollFishingWaitDuration('casual', 0, () => 1), 15.0);

  assert.equal(rollFishingWaitDuration('focus', 0, () => 0), 6.0);
  assert.equal(rollFishingWaitDuration('focus', 0, () => 0.5), 8.0);
  assert.equal(rollFishingWaitDuration('focus', 0, () => 1), 10.0);

  // Lucky treat buff still speeds bite by 20%
  assert.equal(rollFishingWaitDuration('casual', 2, () => 0), 8.0);
  assert.equal(rollFishingWaitDuration('focus', 2, () => 1), 8.0);
});

test('casual mode never counts keyboard or mouse inputs', () => {
  const snap = cloneFishingSnapshot({ ...DEFAULT_FISHING_SNAPSHOT, ruleMode: 'casual' });
  assert.equal(recordTypingKeyOnSnapshot(snap, { kind: 'key', vk: 0x41, privacyActive: false }), 0);
  assert.equal(recordTypingKeyOnSnapshot(snap, { kind: 'mouse', privacyActive: false }), 0);
  assert.equal(snap.typingProgress, 0);
  assert.equal(snap.typingTotalKeys, 0);
});

test('focus mode counts keyboard + mouse clicks (500 combined = +1 cast) while respecting privacy & modifiers', () => {
  const snap = cloneFishingSnapshot({
    ...DEFAULT_FISHING_SNAPSHOT,
    ruleMode: 'focus',
    typingCountEnabled: true,
    fishingCasts: 5,
    typingProgress: 0,
    typingTotalKeys: 0,
  });

  // Modifier keys and repeats are ignored
  assert.equal(recordTypingKeyOnSnapshot(snap, { kind: 'key', vk: 0x10, privacyActive: false }), 0);
  assert.equal(recordTypingKeyOnSnapshot(snap, { kind: 'key', vk: 0x41, repeat: true, privacyActive: false }), 0);
  // Password privacy mode pauses BOTH keyboard and mouse counting
  assert.equal(recordTypingKeyOnSnapshot(snap, { kind: 'key', vk: 0x41, privacyActive: true }), 0);
  assert.equal(recordTypingKeyOnSnapshot(snap, { kind: 'mouse', privacyActive: true }), 0);
  assert.equal(snap.typingProgress, 0);
  assert.equal(snap.typingTotalKeys, 0);

  // 300 keyboard presses + 199 mouse clicks = 499 (no cast yet)
  assert.equal(
    recordTypingKeyOnSnapshot(snap, { kind: 'key', vk: 0x41, count: 300, privacyActive: false }),
    0,
  );
  assert.equal(
    recordTypingKeyOnSnapshot(snap, { kind: 'mouse', count: 199, privacyActive: false }),
    0,
  );
  assert.equal(snap.typingProgress, KEYS_PER_FISHING_CAST - 1);
  assert.equal(snap.typingTotalKeys, KEYS_PER_FISHING_CAST - 1);
  assert.equal(snap.fishingCasts, 5);

  // 1 more mouse click reaches 500 -> +1 fishing cast and wraps progress to 0
  assert.equal(recordTypingKeyOnSnapshot(snap, { kind: 'mouse', privacyActive: false }), 1);
  assert.equal(snap.typingProgress, 0);
  assert.equal(snap.typingTotalKeys, KEYS_PER_FISHING_CAST);
  assert.equal(snap.fishingCasts, 6);
});

test('#239: treat stock is checked before start and only consumed upon completed feeding', () => {
  const snap = cloneFishingSnapshot({
    ...DEFAULT_FISHING_SNAPSHOT,
    treatBag: { chicken: 2, salmon: 0, lobster: 1 },
    ingredients: { chicken: 0, salmon: 1, lobster: 0 },
  });

  // Checking stock before entering treat mode never deducts anything
  assert.equal(hasFishingTreatStock(snap, 'chicken'), true);
  assert.equal(getFishingTreatStock(snap, 'chicken'), 2);
  assert.equal(snap.treatBag.chicken, 2);

  // Completed feeding consumes 1 treat from treatBag
  assert.equal(consumeFishingTreatOnSnapshot(snap, 'chicken'), true);
  assert.equal(snap.treatBag.chicken, 1);

  // Legacy ingredients fallback still works cleanly
  assert.equal(hasFishingTreatStock(snap, 'salmon'), true);
  assert.equal(consumeFishingTreatOnSnapshot(snap, 'salmon'), true);
  assert.equal(getFishingTreatStock(snap, 'salmon'), 0);
  assert.equal(hasFishingTreatStock(snap, 'salmon'), false);
  assert.equal(consumeFishingTreatOnSnapshot(snap, 'salmon'), false);
});
