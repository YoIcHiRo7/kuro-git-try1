import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

// Allow Node's native TS loader to resolve extensionless relative TS imports (e.g. `./scope`).
registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      const parentDir = context.parentURL ? path.dirname(fileURLToPath(context.parentURL)) : repoRoot;
      const tsCandidate = path.resolve(parentDir, `${specifier}.ts`);
      if (fs.existsSync(tsCandidate)) {
        return {
          shortCircuit: true,
          url: pathToFileURL(tsCandidate).href,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

const { STAGE_PRIORITY, StageArbiter } = await import('../src/core/stageArbiter.ts');
const { ActivityRegistry, InteractiveSceneHost } = await import('../src/core/activityHost.ts');
const { RoomConsentProtocol } = await import('../src/core/roomConsent.ts');
const {
  createCatRigPort2D,
  createCatRigPort3D,
  disposeCatDeskOccluderCache,
  setCatDeskRenderMode,
} = await import('../src/core/catRigPort.ts');

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function readRepoSource(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
}

function hasRuntimeStaticImport(source, moduleSpecifier) {
  const escaped = moduleSpecifier.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `^\\s*import\\s+(?:(type)\\s+)?([^;]*?\\s+from\\s+)?['"]${escaped}(?:\\.ts)?['"]\\s*;?`,
    'gm',
  );
  for (const match of source.matchAll(re)) {
    if (match[1] === 'type') continue;
    const clause = (match[2] ?? '').replace(/\s+from\s+$/, '').trim();
    if (!clause) return true;
    if (clause.startsWith('{') && clause.endsWith('}')) {
      const parts = clause
        .slice(1, -1)
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0 && parts.every((p) => /^type\s+/.test(p))) {
        continue;
      }
    }
    return true;
  }
  return false;
}

// =============================================================================
// 1. ActivityRegistry & InteractiveSceneHost
// =============================================================================

test('ActivityRegistry: register, filter, overwrite safety, and unregister', () => {
  const registry = new ActivityRegistry();
  const a1 = {
    id: 'fishing',
    source: 'builtin',
    tier: 'desktop-exclusive',
    players: 'solo',
    title: 'Fishing',
    mount() {},
  };
  const a2 = {
    id: 'piano-coop',
    source: 'builtin',
    tier: 'window',
    players: 'duo',
    mount() {},
  };
  const a3 = {
    id: 'community-tea',
    source: 'community',
    tier: 'desktop-overlay',
    players: 'both',
    mount() {},
  };

  const off1 = registry.register(a1);
  registry.register(a2);
  registry.register(a3);

  assert.equal(registry.has('fishing'), true);
  assert.equal(registry.get('fishing'), a1);
  assert.equal(registry.list().length, 3);
  assert.deepEqual(
    registry.list({ source: 'community' }).map((d) => d.id),
    ['community-tea'],
  );
  assert.deepEqual(
    registry.list({ tier: 'desktop-exclusive' }).map((d) => d.id),
    ['fishing'],
  );
  assert.deepEqual(
    registry.list({ players: 'duo' }).map((d) => d.id),
    ['piano-coop'],
  );

  // Overwriting id protects newer descriptor from stale unregister closure
  const a1Replacement = { ...a1, title: 'Fishing v2' };
  registry.register(a1Replacement);
  off1();
  assert.equal(registry.get('fishing'), a1Replacement);

  assert.equal(registry.unregister('fishing'), true);
  assert.equal(registry.has('fishing'), false);
  assert.equal(registry.unregister('missing'), false);
});

test('InteractiveSceneHost: exclusive preemption, LIFO scope cleanup, and StageArbiter sync', async () => {
  const registry = new ActivityRegistry();
  const arbiter = new StageArbiter();
  const events = [];
  const activeChanges = [];

  registry.register({
    id: 'scene-a',
    source: 'builtin',
    tier: 'desktop-exclusive',
    players: 'solo',
    mount(ctx) {
      events.push(`mount:a:${String(ctx.params?.mode ?? '')}`);
      ctx.scope.add(() => events.push('dispose:a:1'));
      ctx.scope.add(() => events.push('dispose:a:2'));
    },
  });
  registry.register({
    id: 'scene-b',
    source: 'community',
    tier: 'desktop-exclusive',
    players: 'duo',
    mount(ctx) {
      events.push('mount:b');
      ctx.scope.add(() => events.push('dispose:b'));
    },
  });
  registry.register({
    id: 'overlay-c',
    source: 'builtin',
    tier: 'desktop-overlay',
    players: 'both',
    mount(ctx) {
      events.push('mount:c');
      ctx.scope.add(() => events.push('dispose:c'));
    },
  });
  registry.register({
    id: 'window-d',
    source: 'builtin',
    tier: 'window',
    players: 'duo',
    mount(ctx) {
      events.push('mount:d');
      ctx.scope.add(() => events.push('dispose:d'));
    },
  });

  const host = new InteractiveSceneHost(registry, {
    stageArbiter: arbiter,
    claimPrefix: 'scene:',
    onBeforeExclusiveActivate(nextId) {
      events.push(`before-exclusive:${nextId}`);
    },
    onActiveChanged(activeId) {
      activeChanges.push(activeId);
    },
  });

  assert.equal(await host.activate('missing'), false);
  assert.equal(host.getActiveId(), null);
  assert.equal(host.isExclusiveActive(), false);

  // Activate exclusive scene-a
  assert.equal(await host.activate('scene-a', { mode: 'night' }), true);
  assert.equal(host.getActiveId(), 'scene-a');
  assert.equal(host.isExclusiveActive(), true);
  assert.equal(arbiter.isClaimActive('scene:scene-a'), true);
  assert.equal(arbiter.getTopPriority(), STAGE_PRIORITY.EXCLUSIVE);

  // Preempt scene-a with exclusive scene-b -> LIFO cleanup of scene-a + StageArbiter switch
  assert.equal(await host.activate('scene-b'), true);
  assert.equal(host.getActiveId(), 'scene-b');
  assert.equal(host.isExclusiveActive(), true);
  assert.equal(arbiter.isClaimActive('scene:scene-a'), false);
  assert.equal(arbiter.isClaimActive('scene:scene-b'), true);
  assert.deepEqual(arbiter.listActiveClaims(), ['scene:scene-b']);

  // Switch to desktop-overlay -> STAGE_PRIORITY.COMPANION, not exclusive
  assert.equal(await host.activate('overlay-c'), true);
  assert.equal(host.getActiveId(), 'overlay-c');
  assert.equal(host.isExclusiveActive(), false);
  assert.equal(arbiter.isClaimActive('scene:scene-b'), false);
  assert.equal(arbiter.isClaimActive('scene:overlay-c'), true);
  assert.equal(arbiter.getTopPriority(), STAGE_PRIORITY.COMPANION);

  // Switch to window tier -> no desktop stage claim
  assert.equal(await host.activate('window-d'), true);
  assert.equal(host.getActiveId(), 'window-d');
  assert.equal(host.isExclusiveActive(), false);
  assert.deepEqual(arbiter.listActiveClaims(), []);

  // Deactivate wrong id does nothing
  host.deactivate('scene-b');
  assert.equal(host.getActiveId(), 'window-d');

  // Deactivate matching id cleans up
  host.deactivate('window-d');
  assert.equal(host.getActiveId(), null);
  assert.deepEqual(arbiter.listActiveClaims(), []);

  assert.deepEqual(events, [
    'before-exclusive:scene-a',
    'mount:a:night',
    'dispose:a:2',
    'dispose:a:1',
    'before-exclusive:scene-b',
    'mount:b',
    'dispose:b',
    'mount:c',
    'dispose:c',
    'mount:d',
    'dispose:d',
  ]);
  assert.deepEqual(activeChanges, ['scene-a', null, 'scene-b', null, 'overlay-c', null, 'window-d', null]);

  host.dispose();
  assert.equal(await host.activate('scene-a'), false);
});

test('InteractiveSceneHost: mount failure auto-disposes FeatureScope and clears StageArbiter claim', async () => {
  const registry = new ActivityRegistry();
  const arbiter = new StageArbiter();
  const cleaned = [];
  const errors = [];

  registry.register({
    id: 'broken-async',
    source: 'community',
    tier: 'desktop-exclusive',
    players: 'solo',
    async mount(ctx) {
      ctx.scope.add(() => cleaned.push('listener-removed'));
      assert.equal(arbiter.isClaimActive('activity:broken-async'), true);
      await Promise.resolve();
      throw new Error('boom');
    },
  });

  const host = new InteractiveSceneHost(registry, {
    stageArbiter: arbiter,
    onMountError(id, err) {
      errors.push([id, err instanceof Error ? err.message : String(err)]);
    },
  });

  const ok = await host.activate('broken-async');
  assert.equal(ok, false);
  assert.equal(host.getActiveId(), null);
  assert.equal(host.isExclusiveActive(), false);
  assert.deepEqual(cleaned, ['listener-removed']);
  assert.deepEqual(arbiter.listActiveClaims(), []);
  assert.deepEqual(errors, [['broken-async', 'boom']]);
});

test('InteractiveSceneHost: concurrent activate() race cancels stale activation without leaking scope', async () => {
  const registry = new ActivityRegistry();
  const arbiter = new StageArbiter();
  const slowGate = createDeferred();
  const log = [];
  let slowScope = null;

  registry.register({
    id: 'slow-scene',
    source: 'builtin',
    tier: 'desktop-exclusive',
    players: 'solo',
    async mount(ctx) {
      slowScope = ctx.scope;
      log.push('slow:start');
      ctx.scope.add(() => log.push('slow:cleanup-early'));
      await slowGate.promise;
      // Even a late disposer added after cancellation must immediately unwind!
      ctx.scope.add(() => log.push('slow:cleanup-late'));
      log.push('slow:finished-body');
    },
  });
  registry.register({
    id: 'fast-scene',
    source: 'builtin',
    tier: 'desktop-exclusive',
    players: 'solo',
    mount(ctx) {
      log.push('fast:mount');
      ctx.scope.add(() => log.push('fast:cleanup'));
    },
  });

  const host = new InteractiveSceneHost(registry, { stageArbiter: arbiter });

  const slowPromise = host.activate('slow-scene');
  assert.equal(arbiter.isClaimActive('activity:slow-scene'), true);

  // Immediately preempt while slow-scene is still awaiting inside mount()
  const fastResult = await host.activate('fast-scene');
  assert.equal(fastResult, true);
  assert.equal(host.getActiveId(), 'fast-scene');
  assert.equal(slowScope.isDisposed(), true);
  assert.deepEqual(arbiter.listActiveClaims(), ['activity:fast-scene']);

  // Now let slow-scene finish -> must return false and must NOT clobber fast-scene
  slowGate.resolve();
  const slowResult = await slowPromise;
  assert.equal(slowResult, false);
  assert.equal(host.getActiveId(), 'fast-scene');
  assert.deepEqual(arbiter.listActiveClaims(), ['activity:fast-scene']);

  host.dispose();
  assert.equal(host.getActiveId(), null);
  assert.deepEqual(arbiter.listActiveClaims(), []);
  assert.deepEqual(log, [
    'slow:start',
    'slow:cleanup-early',
    'fast:mount',
    'slow:cleanup-late',
    'slow:finished-body',
    'fast:cleanup',
  ]);
});

test('InteractiveSceneHost: re-entrant deactivate(A) inside A scope disposer does not self-destruct activate(B)', async () => {
  const registry = new ActivityRegistry();
  const arbiter = new StageArbiter();
  const events = [];
  let host;

  registry.register({
    id: 'A',
    source: 'builtin',
    tier: 'desktop-exclusive',
    players: 'solo',
    mount(ctx) {
      events.push('mount:A');
      ctx.scope.add(() => {
        events.push('dispose:A:before-reentrant');
        host.deactivate('A');
        events.push('dispose:A:after-reentrant');
      });
    },
  });
  registry.register({
    id: 'B',
    source: 'builtin',
    tier: 'desktop-exclusive',
    players: 'duo',
    async mount(ctx) {
      events.push('mount:B:start');
      await Promise.resolve();
      ctx.scope.add(() => events.push('dispose:B'));
      events.push('mount:B:done');
    },
  });

  host = new InteractiveSceneHost(registry, { stageArbiter: arbiter });

  assert.equal(await host.activate('A'), true);
  assert.equal(host.getActiveId(), 'A');
  assert.deepEqual(arbiter.listActiveClaims(), ['activity:A']);

  // Switching A -> B triggers A's scope disposer which re-entrantly calls host.deactivate('A').
  // B must NOT self-destruct and must resolve true with its StageArbiter claim intact.
  const bOk = await host.activate('B');
  assert.equal(bOk, true);
  assert.equal(host.getActiveId(), 'B');
  assert.equal(host.isExclusiveActive(), true);
  assert.deepEqual(arbiter.listActiveClaims(), ['activity:B']);
  assert.deepEqual(events, [
    'mount:A',
    'dispose:A:before-reentrant',
    'dispose:A:after-reentrant',
    'mount:B:start',
    'mount:B:done',
  ]);

  host.dispose();
  assert.equal(host.getActiveId(), null);
  assert.deepEqual(arbiter.listActiveClaims(), []);
});

test('InteractiveSceneHost: deactivate(id) mid-mount cleanly aborts mount and clears StageArbiter claim', async () => {
  const registry = new ActivityRegistry();
  const arbiter = new StageArbiter();
  const gate = createDeferred();
  const cleaned = [];

  registry.register({
    id: 'mid-load',
    source: 'builtin',
    tier: 'desktop-exclusive',
    players: 'solo',
    async mount(ctx) {
      ctx.scope.add(() => cleaned.push('mid-load:disposed'));
      await gate.promise;
    },
  });

  const host = new InteractiveSceneHost(registry, { stageArbiter: arbiter });
  const pending = host.activate('mid-load');
  assert.equal(arbiter.isClaimActive('activity:mid-load'), true);

  // Cancel while still awaiting inside mount()
  host.deactivate('mid-load');
  assert.deepEqual(cleaned, ['mid-load:disposed']);
  assert.deepEqual(arbiter.listActiveClaims(), []);
  assert.equal(host.getActiveId(), null);

  gate.resolve();
  assert.equal(await pending, false);
  assert.equal(host.getActiveId(), null);
  assert.deepEqual(arbiter.listActiveClaims(), []);
});

// =============================================================================
// 2. RoomConsentProtocol
// =============================================================================

function createPairedConsentProtocols(optsA = {}, optsB = {}) {
  const wire = {
    aRequests: [],
    aResponses: [],
    aCancels: [],
    bRequests: [],
    bResponses: [],
    bCancels: [],
  };

  let protoA;
  let protoB;

  const transportA = {
    sendRequest(p) {
      wire.aRequests.push(p);
      protoB.handleIncomingRequest(p);
    },
    sendResponse(p) {
      wire.aResponses.push(p);
      protoB.handleIncomingResponse(p);
    },
    sendCancel(p) {
      wire.aCancels.push(p);
      protoB.handleIncomingCancel(p);
    },
  };

  const transportB = {
    sendRequest(p) {
      wire.bRequests.push(p);
      protoA.handleIncomingRequest(p);
    },
    sendResponse(p) {
      wire.bResponses.push(p);
      protoA.handleIncomingResponse(p);
    },
    sendCancel(p) {
      wire.bCancels.push(p);
      protoA.handleIncomingCancel(p);
    },
  };

  protoA = new RoomConsentProtocol(transportA, optsA);
  protoB = new RoomConsentProtocol(transportB, optsB);
  return { protoA, protoB, wire };
}

test('RoomConsentProtocol: accept and decline flows with reason metadata', async () => {
  const resolved = [];
  const incomingLog = [];
  const { protoA, protoB } = createPairedConsentProtocols(
    { onOutgoingResolved: (info) => resolved.push(info) },
    { onIncomingRequest: (req) => incomingLog.push(req) },
  );

  // Accept
  const p1 = protoA.request('piano_coop', { piece: 'canon' }, 5_000);
  assert.equal(protoA.getPendingOutgoing()?.seq, 1);
  assert.equal(protoB.getPendingIncoming()?.action, 'piano_coop');
  assert.equal(protoB.respondIncoming(true), true);
  assert.equal(await p1, 'accepted');
  assert.equal(protoA.getPendingOutgoing(), null);
  assert.equal(protoB.getPendingIncoming(), null);

  // Decline with reason
  const p2 = protoA.request('pomodoro_sync', { minutes: 25 }, 5_000);
  assert.equal(protoA.getPendingOutgoing()?.seq, 2);
  assert.equal(protoB.respondIncoming(false, 'in_meeting'), true);
  assert.equal(await p2, 'declined');
  assert.equal(protoB.respondIncoming(true), false);

  assert.equal(incomingLog.length, 2);
  assert.deepEqual(resolved, [
    { seq: 1, action: 'piano_coop', outcome: 'accepted' },
    { seq: 2, action: 'pomodoro_sync', outcome: 'declined', reason: 'in_meeting' },
  ]);

  protoA.dispose();
  protoB.dispose();
});

test('RoomConsentProtocol: caller cancel, incoming cancel, and action filter validation', async () => {
  const cancelled = [];
  const { protoA, protoB, wire } = createPairedConsentProtocols(
    {},
    { onIncomingCancelled: (req, reason) => cancelled.push([req.seq, req.action, reason]) },
  );

  const p = protoA.request('yarn_ball', undefined, 5_000);
  assert.equal(protoB.getPendingIncoming()?.action, 'yarn_ball');

  // Wrong action cancel must be ignored
  assert.equal(protoA.cancelOutgoing('other_action'), false);
  assert.notEqual(protoA.getPendingOutgoing(), null);

  // Stale incoming cancel must be ignored
  assert.equal(protoB.handleIncomingCancel({ seq: 999, action: 'yarn_ball' }), false);
  assert.equal(protoB.handleIncomingCancel({ seq: 1, action: 'other_action' }), false);
  assert.notEqual(protoB.getPendingIncoming(), null);

  // Matching caller cancel succeeds and propagates to peer
  assert.equal(protoA.cancelOutgoing('yarn_ball'), true);
  assert.equal(await p, 'cancelled');
  assert.equal(protoA.getPendingOutgoing(), null);
  assert.equal(protoB.getPendingIncoming(), null);
  assert.deepEqual(wire.aCancels, [{ seq: 1, action: 'yarn_ball' }]);
  assert.deepEqual(cancelled, [[1, 'yarn_ball', 'cancelled']]);

  protoA.dispose();
  protoB.dispose();
});

test('RoomConsentProtocol: timeout resolves cleanly and notifies peer cancel', async () => {
  const cancelled = [];
  const { protoA, protoB, wire } = createPairedConsentProtocols(
    {},
    { onIncomingCancelled: (req, reason) => cancelled.push([req.seq, req.action, reason]) },
  );

  const p = protoA.request('photo_snap', undefined, 25);
  assert.equal(await p, 'timeout');
  assert.equal(protoA.getPendingOutgoing(), null);
  assert.equal(protoB.getPendingIncoming(), null);
  assert.deepEqual(wire.aCancels, [{ seq: 1, action: 'photo_snap' }]);
  assert.deepEqual(cancelled, [[1, 'photo_snap', 'cancelled']]);

  protoA.dispose();
  protoB.dispose();
});

test('RoomConsentProtocol: stale seq rejection & supersede resolution', async () => {
  const { protoA, protoB } = createPairedConsentProtocols();

  const p1 = protoA.request('piano_coop', undefined, 5_000);
  assert.equal(protoA.getPendingOutgoing()?.seq, 1);

  // Supersede seq 1 with seq 2
  const p2 = protoA.request('fishing_coop', undefined, 5_000);
  assert.equal(await p1, 'superseded');
  assert.equal(protoA.getPendingOutgoing()?.seq, 2);
  assert.equal(protoB.getPendingIncoming()?.seq, 2);

  // Stale response for seq 1 or mismatched action for seq 2 must be ignored
  assert.equal(
    protoA.handleIncomingResponse({ seq: 1, action: 'piano_coop', accept: true }),
    false,
  );
  assert.equal(
    protoA.handleIncomingResponse({ seq: 2, action: 'piano_coop', accept: true }),
    false,
  );
  assert.equal(protoA.getPendingOutgoing()?.seq, 2);

  // Valid response for seq 2 resolves p2
  assert.equal(protoB.respondIncoming(true), true);
  assert.equal(await p2, 'accepted');

  protoA.dispose();
  protoB.dispose();
});

test('RoomConsentProtocol: dispose() resolves pending outgoing, clears timers, and blocks further requests', async () => {
  const sent = [];
  const incomingCancelled = [];
  const transport = {
    sendRequest(p) {
      sent.push(['req', p]);
    },
    sendResponse(p) {
      sent.push(['res', p]);
    },
    sendCancel(p) {
      sent.push(['cancel', p]);
    },
  };

  const proto = new RoomConsentProtocol(transport, {
    onIncomingCancelled(req, reason) {
      incomingCancelled.push([req.seq, reason]);
    },
  });

  // Intentionally huge timeout (60s): dispose() must clear it so the process never hangs.
  const pendingOut = proto.request('long_invite', undefined, 60_000);
  proto.handleIncomingRequest({ seq: 7, action: 'peer_invite' });

  proto.dispose();
  assert.equal(await pendingOut, 'disposed');
  assert.equal(proto.getPendingOutgoing(), null);
  assert.equal(proto.getPendingIncoming(), null);
  assert.deepEqual(incomingCancelled, [[7, 'disposed']]);

  // Further requests after dispose resolve immediately without hitting transport
  const countBefore = sent.length;
  assert.equal(await proto.request('after_dispose', undefined, 5_000), 'disposed');
  assert.equal(sent.length, countBefore);
});

// =============================================================================
// 3. catRigPort: setCatDeskRenderMode, disposeCatDeskOccluderCache, 2D/3D ports
// =============================================================================

test('catRigPort: setCatDeskRenderMode transitions & disposeCatDeskOccluderCache without leaking materials', () => {
  const boardGroup = new THREE.Group();
  const mouseGroup = new THREE.Group();

  const boardOrigMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
  const mouseOrigMat = new THREE.MeshStandardMaterial({ color: 0x333333 });
  let origDisposeCount = 0;
  const origBoardDispose = boardOrigMat.dispose.bind(boardOrigMat);
  const origMouseDispose = mouseOrigMat.dispose.bind(mouseOrigMat);
  boardOrigMat.dispose = () => {
    origDisposeCount += 1;
    origBoardDispose();
  };
  mouseOrigMat.dispose = () => {
    origDisposeCount += 1;
    origMouseDispose();
  };

  const boardMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), boardOrigMat);
  boardMesh.renderOrder = 3;
  const mouseMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mouseOrigMat);
  mouseMesh.renderOrder = 7;
  const helperNode = new THREE.Object3D();

  boardGroup.add(boardMesh, helperNode);
  mouseGroup.add(mouseMesh);

  let wakeCalls = 0;
  const fakeEngine = {
    desk: { boardGroup, mouseGroup },
    wakeRendering() {
      wakeCalls += 1;
    },
  };

  // hidden
  setCatDeskRenderMode(fakeEngine, 'hidden');
  assert.equal(boardGroup.visible, false);
  assert.equal(mouseGroup.visible, false);
  assert.equal(wakeCalls, 1);

  // occluder
  setCatDeskRenderMode(fakeEngine, 'occluder');
  assert.equal(boardGroup.visible, true);
  assert.equal(mouseGroup.visible, true);
  assert.equal(boardMesh.renderOrder, -10);
  assert.equal(mouseMesh.renderOrder, -10);
  assert.notEqual(boardMesh.material, boardOrigMat);
  assert.notEqual(mouseMesh.material, mouseOrigMat);
  assert.equal(boardMesh.material.colorWrite, false);
  assert.equal(boardMesh.material.depthWrite, true);
  assert.equal(boardMesh.material.depthTest, true);
  assert.equal(boardMesh.userData.__visitOrigMat, boardOrigMat);
  assert.equal(boardMesh.userData.__visitOrigRO, 3);
  assert.equal(mouseMesh.userData.__visitOrigRO, 7);

  // Repeated occluder call reuses cached material (zero extra allocation)
  const cachedBoardOccMat = boardMesh.userData.__visitOccMat;
  const cachedMouseOccMat = mouseMesh.userData.__visitOccMat;
  setCatDeskRenderMode(fakeEngine, 'occluder');
  assert.equal(boardMesh.userData.__visitOccMat, cachedBoardOccMat);
  assert.equal(mouseMesh.userData.__visitOccMat, cachedMouseOccMat);

  // visible restores original materials and render orders
  setCatDeskRenderMode(fakeEngine, 'visible');
  assert.equal(boardGroup.visible, true);
  assert.equal(mouseGroup.visible, true);
  assert.equal(boardMesh.material, boardOrigMat);
  assert.equal(mouseMesh.material, mouseOrigMat);
  assert.equal(boardMesh.renderOrder, 3);
  assert.equal(mouseMesh.renderOrder, 7);

  // Track dispose on cached occluder materials, switch back to occluder, then dispose cache
  let occDisposeCount = 0;
  const origOccBoardDispose = cachedBoardOccMat.dispose.bind(cachedBoardOccMat);
  const origOccMouseDispose = cachedMouseOccMat.dispose.bind(cachedMouseOccMat);
  cachedBoardOccMat.dispose = () => {
    occDisposeCount += 1;
    origOccBoardDispose();
  };
  cachedMouseOccMat.dispose = () => {
    occDisposeCount += 1;
    origOccMouseDispose();
  };

  setCatDeskRenderMode(fakeEngine, 'occluder');
  assert.equal(boardMesh.material, cachedBoardOccMat);

  disposeCatDeskOccluderCache(fakeEngine);
  assert.equal(occDisposeCount, 2);
  assert.equal(origDisposeCount, 0);
  assert.equal(boardMesh.material, boardOrigMat);
  assert.equal(mouseMesh.material, mouseOrigMat);
  assert.equal(boardMesh.renderOrder, 3);
  assert.equal(mouseMesh.renderOrder, 7);
  assert.equal('__visitOccMat' in boardMesh.userData, false);
  assert.equal('__visitOrigMat' in boardMesh.userData, false);
  assert.equal('__visitOrigRO' in boardMesh.userData, false);

  // Clean up test geometries & materials
  boardMesh.geometry.dispose();
  mouseMesh.geometry.dispose();
  origBoardDispose();
  origMouseDispose();
});

test('catRigPort: createCatRigPort3D & createCatRigPort2D produce safe CSS-pixel anchors and forward pose hints', () => {
  const mockCanvas = {
    clientWidth: 400,
    clientHeight: 300,
    width: 800,
    height: 600,
    getBoundingClientRect() {
      return { left: 20, top: 10, width: 400, height: 300 };
    },
  };

  const calls3d = [];
  const fake3d = {
    desk: { boardGroup: new THREE.Group(), mouseGroup: new THREE.Group() },
    getHitZoneScreenMarkers() {
      return [{ zone: 'head', x: 200, y: 80 }];
    },
    triggerCheerDemo() {
      calls3d.push('cheer');
    },
    triggerSoftPurr(durSec) {
      calls3d.push(['purr', durSec]);
    },
    wakeRendering() {
      calls3d.push('wake');
    },
  };

  const port3d = createCatRigPort3D(fake3d, mockCanvas);
  assert.equal(port3d.renderMode, '3d');
  const a3d = port3d.getAnchors();
  assert.deepEqual(a3d.bounds, { left: 20, top: 10, width: 400, height: 300 });
  assert.equal(a3d.crown.x, 220);
  assert.ok(a3d.crown.y >= 10 && a3d.crown.y <= 310);
  port3d.setDeskVisibility('hidden');
  assert.equal(fake3d.desk.boardGroup.visible, false);
  port3d.setPoseHint('cheer');
  port3d.setPoseHint('purr', 2500);
  assert.deepEqual(calls3d, ['wake', 'cheer', ['purr', 2.5]]);

  const calls2d = [];
  const fake2d = {
    setDeskPeripheralsHidden(hidden) {
      calls2d.push(['deskHidden', hidden]);
    },
    triggerWaveDemo() {
      calls2d.push('wave');
    },
    triggerSoftPurr(durMs) {
      calls2d.push(['purr', durMs]);
    },
    getCatHitZonesLogical() {
      return { head: { x: 240, y: 120, rx: 50, ry: 40 } };
    },
    getLogicalViewportTransform() {
      return { offsetX: 0, offsetY: 0, uniformScale: 2, dpr: 2 };
    },
    getKeyboardClientBounds() {
      return { left: 80, top: 210, width: 280, height: 80 };
    },
  };

  const port2d = createCatRigPort2D(fake2d, mockCanvas);
  assert.equal(port2d.renderMode, '2d');
  const a2d = port2d.getAnchors();
  assert.deepEqual(a2d.bounds, { left: 20, top: 10, width: 400, height: 300 });
  assert.equal(a2d.frontDesk.x, 220);
  port2d.setDeskVisibility('occluder');
  port2d.setDeskVisibility('visible');
  port2d.setPoseHint('wave');
  port2d.setPoseHint('purr', 2400);
  assert.deepEqual(calls2d, [
    ['deskHidden', true],
    ['deskHidden', false],
    'wave',
    ['purr', 2400],
  ]);
});

// =============================================================================
// 4. Static Architecture Regression Guards
// =============================================================================

test('architecture guard: core activityHost & roomConsent stay 100% Three.js-free', () => {
  const activityHostTs = readRepoSource('src/core/activityHost.ts');
  const roomConsentTs = readRepoSource('src/core/roomConsent.ts');

  assert.equal(
    hasRuntimeStaticImport(activityHostTs, 'three'),
    false,
    'src/core/activityHost.ts must NOT import three',
  );
  assert.equal(
    /\bfrom\s+['"]three(?:\/[^'"]*)?['"]/.test(activityHostTs),
    false,
    'src/core/activityHost.ts must have zero three imports',
  );
  assert.equal(
    /\bfrom\s+['"]three(?:\/[^'"]*)?['"]/.test(roomConsentTs),
    false,
    'src/core/roomConsent.ts must have zero three imports',
  );
  assert.equal(
    /\b(window|document)\./.test(roomConsentTs),
    false,
    'src/core/roomConsent.ts must have zero DOM (window/document) dependencies',
  );
});

test('architecture guard: main.ts keeps ./visit/desktopVisit and three 100% lazy-loaded', () => {
  const mainTs = readRepoSource('src/main.ts');
  assert.equal(
    hasRuntimeStaticImport(mainTs, './visit/desktopVisit'),
    false,
    'src/main.ts must NOT statically import runtime symbols from ./visit/desktopVisit (use import type + dynamic import to keep three out of main chunk)',
  );
  assert.equal(
    hasRuntimeStaticImport(mainTs, './core/catRigPort'),
    false,
    'src/main.ts must NOT statically import ./core/catRigPort (which pulls in three)',
  );
  // Transitive BFS check: no static runtime path from src/main.ts may reach `three`!
  const srcRoot = path.join(repoRoot, 'src');
  const importRe = /^\s*(?:import|export)\s+(?!type\b)[^;]*?\bfrom\s+['"]([^'"]+)['"]/gm;
  const visited = new Set();
  const queue = [[path.join(srcRoot, 'main.ts'), ['main.ts']]];
  const threePaths = [];
  while (queue.length > 0) {
    const [filePath, chain] = queue.shift();
    if (visited.has(filePath) || !fs.existsSync(filePath)) continue;
    visited.add(filePath);
    const code = fs.readFileSync(filePath, 'utf8');
    for (const m of code.matchAll(importRe)) {
      const spec = m[1];
      if (spec === 'three' || spec.startsWith('three/')) {
        threePaths.push([...chain, spec].join(' -> '));
        continue;
      }
      if (!spec.startsWith('.')) continue;
      const base = path.resolve(path.dirname(filePath), spec);
      let resolved = null;
      for (const suffix of ['', '.ts', '.tsx', '.js', '.mjs', `${path.sep}index.ts`]) {
        const cand = base + suffix;
        if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
          resolved = cand;
          break;
        }
      }
      if (resolved && /\.(ts|tsx|js|mjs)$/.test(resolved) && !visited.has(resolved)) {
        queue.push([resolved, [...chain, path.relative(srcRoot, resolved).replace(/\\/g, '/')]]);
      }
    }
  }
  assert.deepEqual(
    threePaths,
    [],
    `src/main.ts must have ZERO transitive static runtime imports to three (keeps 40MB V8 heap clean for 2D/non-Visit users), found: ${threePaths.join('; ')}`,
  );
});

test('architecture guard: catEngine3d.ts refcounts sharedSpriteTexes & sharedActorLayer across instances', () => {
  const catEngine3dTs = readRepoSource('src/catEngine3d.ts');
  assert.ok(
    catEngine3dTs.includes('let activeEngine3dCount = 0;'),
    'src/catEngine3d.ts must maintain module-level activeEngine3dCount refcount',
  );
  assert.ok(
    catEngine3dTs.includes('const sharedSpriteTexes ='),
    'src/catEngine3d.ts dispose() must build sharedSpriteTexes guard',
  );
  assert.ok(
    /const sharedSpriteTexes\s*=\s*activeEngine3dCount\s*>\s*0/.test(catEngine3dTs),
    'src/catEngine3d.ts dispose() must guard sharedSpriteTexes whenever activeEngine3dCount > 0',
  );
  assert.ok(
    catEngine3dTs.includes('!sharedSpriteTexes?.has('),
    'src/catEngine3d.ts dispose() must skip disposing shared sprite cache textures while another instance is active',
  );
  assert.ok(
    /if\s*\(\s*activeEngine3dCount\s*===\s*0\s*\)\s*\{[\s\S]*?disposeSharedActorLayer\(\)[\s\S]*?disposeSpriteTexCache\(\)/.test(
      catEngine3dTs,
    ),
    'src/catEngine3d.ts dispose() must only call disposeSharedActorLayer() and disposeSpriteTexCache() when activeEngine3dCount === 0',
  );
});

test('architecture guard: src-tauri/src/lib.rs exposes set_interactive_hit_rects and visit_chat_focus_active', () => {
  const libRs = readRepoSource('src-tauri/src/lib.rs');
  assert.ok(
    /\bfn\s+set_interactive_hit_rects\s*\(/.test(libRs),
    'src-tauri/src/lib.rs must define set_interactive_hit_rects Tauri command',
  );
  assert.ok(
    libRs.includes('visit_chat_focus_active'),
    'src-tauri/src/lib.rs must expose visit_chat_focus_active state guard',
  );
});
