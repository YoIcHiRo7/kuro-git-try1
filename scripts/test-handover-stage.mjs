import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false },
});
after(() => vite.close());

const { HandoverStage, normalizeStageGeometryToDom } = await vite.ssrLoadModule('/src/handoverStage.ts');

test('#224 normalizeStageGeometryToDom: 1:1 normal window keeps exact geometry', () => {
  const raw = {
    baseWidth: 420,
    baseHeight: 440,
    width: 890,
    height: 440,
    offsetX: 0,
    offsetY: 0,
  };
  const norm = normalizeStageGeometryToDom(raw, 420, 440);
  assert.deepEqual(norm, raw);
});

test('#210 normalizeStageGeometryToDom: stuck-wide DOM window never inflates baseWidth', () => {
  // Delayed Wayland/KWin shrink left DOM at 890px wide while host reports canonical baseWidth 420px
  const raw = {
    baseWidth: 420,
    baseHeight: 440,
    width: 890,
    height: 440,
    offsetX: 0,
    offsetY: 0,
  };
  const norm = normalizeStageGeometryToDom(raw, 890, 440);
  assert.equal(norm.baseWidth, 420);
  assert.equal(norm.baseHeight, 440);
  assert.equal(norm.width, 890);
  assert.equal(norm.height, 440);
});

test('#224 normalizeStageGeometryToDom: DPI / WebView zoom mismatch rescales uniformly to DOM CSS pixels', () => {
  const raw = {
    baseWidth: 420,
    baseHeight: 440,
    width: 890,
    height: 440,
    offsetX: 10,
    offsetY: 5,
  };
  // 125% WebView zoom -> CSS viewport is 0.8x of host logical size
  const zoomedIn = normalizeStageGeometryToDom(raw, 336, 352);
  assert.ok(Math.abs(zoomedIn.baseWidth - 336) < 1e-6);
  assert.ok(Math.abs(zoomedIn.baseHeight - 352) < 1e-6);
  assert.ok(Math.abs(zoomedIn.width - 712) < 1e-6);
  assert.ok(Math.abs(zoomedIn.height - 352) < 1e-6);
  assert.ok(Math.abs(zoomedIn.offsetX - 8) < 1e-6);
  assert.ok(Math.abs(zoomedIn.offsetY - 4) < 1e-6);

  // 80% WebView zoom -> CSS viewport is 1.25x of host logical size
  const zoomedOut = normalizeStageGeometryToDom(raw, 525, 550);
  assert.ok(Math.abs(zoomedOut.baseWidth - 525) < 1e-6);
  assert.ok(Math.abs(zoomedOut.baseHeight - 550) < 1e-6);
  assert.ok(Math.abs(zoomedOut.width - 1112.5) < 1e-6);
  assert.ok(Math.abs(zoomedOut.height - 550) < 1e-6);
});

test('#224 normalizeStageGeometryToDom: OS-clamped narrower window adopts domW without shrinking below baseWidth', () => {
  const raw = {
    baseWidth: 420,
    baseHeight: 440,
    width: 720,
    height: 440,
    offsetX: 12,
    offsetY: 0,
  };
  const clamped = normalizeStageGeometryToDom(raw, 350, 440);
  assert.ok(Math.abs(clamped.baseWidth - 350) < 1e-6);
  assert.equal(clamped.baseHeight, 440);
  assert.ok(Math.abs(clamped.width - 600) < 1e-6);
  assert.equal(clamped.height, 440);
  assert.ok(Math.abs(clamped.offsetX - 10) < 1e-6);

  // Unexpanded clamped window keeps width >= baseWidth
  const unexpanded = normalizeStageGeometryToDom(
    { baseWidth: 420, baseHeight: 440, width: 420, height: 440, offsetX: 0, offsetY: 0 },
    350,
    440,
  );
  assert.ok(Math.abs(unexpanded.baseWidth - 350) < 1e-6);
  assert.ok(unexpanded.width >= unexpanded.baseWidth);

  // Defensive fallback on invalid dimensions
  assert.deepEqual(normalizeStageGeometryToDom(raw, 0, 440), raw);
  assert.deepEqual(normalizeStageGeometryToDom(raw, 420, Number.NaN), raw);
});

test('#224 HandoverStage.begin: bottom-right unexpanded stage exits to narrow immediately without 2s stall', async () => {
  const prevWindow = globalThis.window;
  let timerCount = 0;
  globalThis.window = {
    setTimeout(fn) {
      timerCount++;
      fn();
      return timerCount;
    },
  };
  try {
    let endCalls = 0;
    let settledCalls = 0;
    const geometryEvents = [];
    const canvas = {
      getBoundingClientRect: () => ({ width: 350, height: 440 }),
    };
    const stage = new HandoverStage(
      {
        async begin() {
          // Bottom-right corner: extension == 0 so width === baseWidth
          return {
            baseWidth: 420,
            baseHeight: 440,
            width: 420,
            height: 440,
            offsetX: 0,
            offsetY: 0,
          };
        },
        async end() {
          endCalls++;
        },
        onSettled() {
          settledCalls++;
        },
      },
      canvas,
      (g) => geometryEvents.push(g),
    );

    const expanded = await stage.begin();
    assert.equal(expanded, false);
    assert.equal(timerCount, 0, 'unexpanded stage must not poll setTimeout');
    assert.equal(endCalls, 1);
    assert.equal(settledCalls, 1);
    assert.equal(stage.geometry, null);
    assert.equal(geometryEvents[geometryEvents.length - 1], null);
  } finally {
    globalThis.window = prevWindow;
  }
});

test('#210 & #224 HandoverStage.end: waits for stuck-wide Wayland shrink but exits immediately when width <= baseWidth + 2', async () => {
  const prevWindow = globalThis.window;
  let timerCount = 0;
  globalThis.window = {
    setTimeout(fn) {
      timerCount++;
      fn();
      return timerCount;
    },
  };
  try {
    // 1) Delayed Wayland shrink (#210): stays wider than baseWidth for 3 ticks before shrinking
    let readCount = 0;
    let currentW = 890;
    const canvas = {
      getBoundingClientRect() {
        readCount++;
        if (readCount >= 4) currentW = 420;
        return { width: currentW, height: 440 };
      },
    };
    const stage = new HandoverStage(
      {
        async begin() {
          return { baseWidth: 420, baseHeight: 440, width: 890, height: 440, offsetX: 0, offsetY: 0 };
        },
        async end() {},
      },
      canvas,
      () => {},
    );
    const expanded = await stage.begin();
    assert.equal(expanded, true);
    readCount = 0;
    timerCount = 0;
    currentW = 890;
    await stage.end();
    assert.equal(timerCount, 3, 'delayed shrink must wait until rect.width <= baseWidth + 2');

    // 2) Shrunk narrower than baseWidth (#224): exits on tick 0 with zero timer polls
    let narrowW = 420;
    const narrowCanvas = {
      getBoundingClientRect: () => ({ width: narrowW, height: 440 }),
    };
    const narrowStage = new HandoverStage(
      {
        async begin() {
          narrowW = 890;
          return { baseWidth: 420, baseHeight: 440, width: 890, height: 440, offsetX: 0, offsetY: 0 };
        },
        async end() {
          narrowW = 390; // OS clamped narrower than baseWidth (420)
        },
      },
      narrowCanvas,
      () => {},
    );
    const expanded2 = await narrowStage.begin();
    assert.equal(expanded2, true);
    timerCount = 0;
    await narrowStage.end();
    assert.equal(timerCount, 0, 'width <= baseWidth + 2 must exit end() on tick 0');
  } finally {
    globalThis.window = prevWindow;
  }
});
