import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const root = path.resolve(import.meta.dirname, '..');

function readSource(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

function findScopedListenCall(source, eventName) {
  const escaped = eventName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `(?:listen|registerListener)(?:<[\\s\\S]*?>)?\\(\\s*'${escaped}'[\\s\\S]*?\\{\\s*target\\s*:\\s*([^}\\s]+)\\s*\\}`,
    'm',
  );
  return source.match(re);
}

test('multi-window targeted Tauri events scope listeners by window label to prevent 2x delivery', () => {
  const cases = [
    ['src/main.ts', 'kuro-input', "'main'"],
    ['src/main.ts', 'kuro-gamepad', "'main'"],
    ['src/obsMain.ts', 'kuro-input', 'currentWin.label'],
    ['src/obsMain.ts', 'kuro-gamepad', 'currentWin.label'],
    ['src/skillDock.ts', 'kuro-activity-tick', "'main'"],
    ['src/skillHostMain.ts', 'kuro-activity-tick', "'skill-host'"],
    ['src/skillHostMain.ts', 'kuro-skill-select', "'skill-host'"],
  ];

  for (const [file, eventName, expectedTarget] of cases) {
    const src = readSource(file);
    const match = findScopedListenCall(src, eventName);
    assert.ok(
      match,
      `${file} must pass explicit { target: ${expectedTarget} } when listening to '${eventName}' (Tauri v2 EventTarget::Any double-receives multi-window emit_to)`,
    );
    assert.equal(
      match[1].trim(),
      expectedTarget,
      `${file} '${eventName}' listener target mismatch`,
    );
  }
});

test('simulated Tauri v2 emit_js_filter delivers exactly once per window when targets are scoped', () => {
  // Mirrors tauri 2.x `listeners.emit_js_filter` (`*target == EventTarget::Any || filter(target)`).
  function matchesTarget(listenerTarget, emitTarget) {
    if (emitTarget === 'Any') return true;
    if (listenerTarget === 'Any') return true;
    return listenerTarget === emitTarget;
  }

  const received = { main: 0, live: 0 };
  const listeners = [
    { window: 'main', target: 'main' },
    { window: 'live', target: 'live' },
  ];

  for (const emitTarget of ['main', 'live']) {
    for (const l of listeners) {
      if (matchesTarget(l.target, emitTarget)) {
        received[l.window] += 1;
      }
    }
  }
  assert.deepEqual(received, { main: 1, live: 1 });

  // Global `app.emit(...)` still reaches every scoped listener exactly once.
  for (const l of listeners) {
    if (matchesTarget(l.target, 'Any')) {
      received[l.window] += 1;
    }
  }
  assert.deepEqual(received, { main: 2, live: 2 });
});
