import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  AGENT_STATUS_TEXT_KEYS,
  formatAgentUsageMeta,
  isOpaqueSessionId,
  localizeAgentStatusText,
  resolveDisplayLabel,
} from '../src/agentCompanionLabel.ts';

// Same key derivation as AgentCompanionController.handleEvent().
const labelFor = (session, source) =>
  resolveDisplayLabel(session, source, (session || source || 'AI').trim() || 'AI');

test('agent companion label: hyphenated machine ids fall back to the client name', () => {
  // ZCode hooks (`KuroCat --hook --source ZCode`) forward `session_id` as "sess_<uuid>".
  assert.equal(isOpaqueSessionId('sess_814b715b-056c-4548-95b8-7a8442952a48'), true);
  assert.equal(labelFor('sess_814b715b-056c-4548-95b8-7a8442952a48', 'ZCode'), 'ZCode');
  assert.equal(labelFor('turn_33270549-0fbd-4bbb-8e68-aee790c4b03d', 'ZCode'), 'ZCode');
  assert.equal(labelFor('thread-1A2B3C4D-5E6F-7089-90AB-CDEF01234567', 'Claude'), 'Claude');
  assert.equal(labelFor('sess_1a2b3c4d_5e6f', 'Codex'), 'Codex');
});

test('agent companion label: ids that were already opaque stay opaque', () => {
  for (const id of [
    '',
    'dsh:abc123',
    '8f4c2d1e-7b3a-4c5d-9e6f-1a2b3c4d5e6f',
    'sess_abc123',
    'task-1234',
    't-1234',
    'thread123456',
    'conv-1a2b3c',
    'deadbeefcafef00d',
  ]) {
    assert.equal(isOpaqueSessionId(id), true, id);
    assert.equal(labelFor(id, 'Cursor'), 'Cursor', id);
  }
});

test('agent companion label: custom session names are still shown verbatim', () => {
  for (const name of [
    'frontend',
    'worker-1',
    'task-worker-1',
    'turn-table',
    'thread-pool',
    't-1',
    'task-1',
    'sess',
  ]) {
    assert.equal(isOpaqueSessionId(name), false, name);
    assert.equal(labelFor(name, 'ZCode'), name, name);
  }
  assert.equal(labelFor(undefined, 'ZCode'), 'ZCode');
  assert.equal(labelFor('', 'ZCode'), 'ZCode');
  assert.equal(labelFor('frontend', ''), 'frontend');
  assert.equal(labelFor('', ''), 'AI');
});

test('agent usage meta: formats currency, cost precision, cache hit %, and token counts', () => {
  // Full 3-segment example (default CNY -> ¥)
  assert.equal(
    formatAgentUsageMeta({
      cost: 0.0012,
      inputTokens: 10_000,
      outputTokens: 800,
      cacheReadTokens: 50_000,
      cacheWriteTokens: 10_000,
    }),
    '¥0.0012 · cache 83% · 70.8k tok',
  );

  // Custom localized cache label & USD currency
  assert.equal(
    formatAgentUsageMeta(
      {
        cost: 0.045,
        currency: 'USD',
        inputTokens: 200,
        outputTokens: 642,
      },
      'cache',
    ),
    '$0.045 · 842 tok',
  );

  // Cost precision tiers: 0, <0.01 (4dp), <10 (2..3dp trimming 3rd trailing zero), >=10 (2dp)
  assert.equal(formatAgentUsageMeta({ cost: 0 }), '¥0');
  assert.equal(formatAgentUsageMeta({ cost: 0, currency: 'USD' }), '$0');
  assert.equal(formatAgentUsageMeta({ cost: 0.0005, currency: 'EUR' }), '€0.0005');
  assert.equal(formatAgentUsageMeta({ cost: 0.04, currency: 'GBP' }), '£0.04');
  assert.equal(formatAgentUsageMeta({ cost: 1.25, currency: 'RMB' }), '¥1.25');
  assert.equal(formatAgentUsageMeta({ cost: 1.254, currency: 'JPY' }), '¥1.254');
  assert.equal(formatAgentUsageMeta({ cost: 12.5, currency: 'CNY' }), '¥12.50');
  assert.equal(formatAgentUsageMeta({ cost: 12.5, currency: 'HKD' }), 'HKD 12.50');

  // Token scaling tiers: raw / k / M
  assert.equal(formatAgentUsageMeta({ inputTokens: 842 }), '842 tok');
  assert.equal(formatAgentUsageMeta({ inputTokens: 70_800 }), '70.8k tok');
  assert.equal(formatAgentUsageMeta({ inputTokens: 1_000_000, outputTokens: 200_000 }), '1.2M tok');
  assert.equal(formatAgentUsageMeta({ inputTokens: 999_999 }), '1M tok');

  // Cache hit rate requires cacheReadTokens > 0; 100% when inputTokens omitted
  assert.equal(
    formatAgentUsageMeta({ cacheReadTokens: 5_000, outputTokens: 500 }, '缓存'),
    '缓存 100% · 5.5k tok',
  );
  assert.equal(
    formatAgentUsageMeta({ inputTokens: 5_000, cacheReadTokens: 0, outputTokens: 500 }),
    '5.5k tok',
  );

  // Empty / invalid inputs return ''
  assert.equal(formatAgentUsageMeta(null), '');
  assert.equal(formatAgentUsageMeta(undefined), '');
  assert.equal(formatAgentUsageMeta({}), '');
  assert.equal(formatAgentUsageMeta({ currency: 'USD' }), '');
  assert.equal(formatAgentUsageMeta({ cost: -1, inputTokens: 0, outputTokens: 0 }), '');
  assert.equal(formatAgentUsageMeta({ cost: Number.NaN }), '');
  assert.equal(formatAgentUsageMeta({ cost: Number.POSITIVE_INFINITY }), '');
});

const loadAgentStatus = (locale) =>
  JSON.parse(readFileSync(new URL(`../locales/${locale}.json`, import.meta.url), 'utf8')).agent.status;

const translatorFor = (locale) => {
  const catalog = loadAgentStatus(locale);
  return (key, vars) => {
    const leaf = key.startsWith('agent.status.') ? catalog[key.slice('agent.status.'.length)] : undefined;
    if (leaf === undefined) return key;
    return Object.entries(vars || {}).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), leaf);
  };
};

test('agent status text: every built-in text has a translation in every locale', () => {
  const keys = new Set(Object.values(AGENT_STATUS_TEXT_KEYS).map((k) => k.slice('agent.status.'.length)));
  keys.add('calling_tool');
  for (const locale of ['zh-CN', 'zh-TW', 'en-US', 'ja-JP', 'ko-KR', 'es-ES', 'pt-BR', 'ru-RU', 'de-DE', 'ar-EG']) {
    const catalog = loadAgentStatus(locale);
    for (const key of keys) {
      assert.ok(typeof catalog[key] === 'string' && catalog[key].trim(), `${locale} missing agent.status.${key}`);
    }
    assert.ok(catalog.calling_tool.includes('{tool}'), `${locale} calling_tool keeps {tool}`);
  }
});

test('agent status text: zh-CN catalog reproduces the wire strings', () => {
  const zh = translatorFor('zh-CN');
  for (const wire of Object.keys(AGENT_STATUS_TEXT_KEYS)) {
    if (wire === '等待你确认操作' || wire === '查资料中…') continue; // aliases
    assert.equal(localizeAgentStatusText(wire, zh), wire);
  }
});

test('agent status text: built-in Chinese texts are translated, custom texts pass through', () => {
  const en = translatorFor('en-US');
  assert.equal(localizeAgentStatusText('写代码中…', en), 'Writing code…');
  assert.equal(localizeAgentStatusText('任务完成！', en), 'Task complete!');
  assert.equal(localizeAgentStatusText('等待你确认操作', en), 'Waiting for your confirmation');
  assert.equal(localizeAgentStatusText('调用 mcp__github__search…', en), 'Calling mcp__github__search…');
  assert.equal(localizeAgentStatusText('2/5 · 写代码中…', en), '2/5 · Writing code…');
  assert.equal(localizeAgentStatusText('3/4 · Fix login bug', en), '3/4 · Fix login bug');
  assert.equal(localizeAgentStatusText('正在修复登录 Bug…', en), '正在修复登录 Bug…');
  assert.equal(localizeAgentStatusText('', en), '');
  // Missing catalog entry keeps the original text instead of showing the key.
  assert.equal(localizeAgentStatusText('写代码中…', (k) => k), '写代码中…');
});

const HAN = /\p{Script=Han}/u;

test('agent status text: every wire string translates away from Chinese in en-US', () => {
  const en = translatorFor('en-US');
  for (const wire of Object.keys(AGENT_STATUS_TEXT_KEYS)) {
    const out = localizeAgentStatusText(wire, en);
    assert.notEqual(out, wire, `${wire} was not translated`);
    assert.ok(!HAN.test(out), `${wire} -> ${out} still contains Chinese`);
  }
});

test('agent status text: aliases share their primary translation', () => {
  const en = translatorFor('en-US');
  assert.equal(localizeAgentStatusText('等待你确认操作', en), localizeAgentStatusText('等你确认操作', en));
  assert.equal(localizeAgentStatusText('查资料中…', en), localizeAgentStatusText('查阅资料中…', en));
});

test('agent status text: other locales, including the tool template', () => {
  assert.equal(localizeAgentStatusText('任务完成！', translatorFor('ja-JP')), 'タスク完了！');
  assert.equal(localizeAgentStatusText('写代码中…', translatorFor('zh-TW')), '寫程式中…');
  assert.equal(localizeAgentStatusText('调用 Bash…', translatorFor('zh-TW')), '呼叫 Bash…');
  assert.equal(localizeAgentStatusText('调用 Bash…', translatorFor('de-DE')), 'Rufe Bash auf…');
  assert.equal(localizeAgentStatusText('1/3 · 思考中…', translatorFor('ko-KR')), '1/3 · 생각 중…');
});

test('agent status text: tool template edge cases', () => {
  const en = translatorFor('en-US');
  // Tool names are inserted verbatim, even when they contain Chinese.
  assert.equal(localizeAgentStatusText('调用 搜索工具…', en), 'Calling 搜索工具…');
  // Near misses are not the template: no tool name, no space, no trailing ellipsis.
  assert.equal(localizeAgentStatusText('调用 …', en), '调用 …');
  assert.equal(localizeAgentStatusText('调用Bash…', en), '调用Bash…');
  assert.equal(localizeAgentStatusText('调用 Bash', en), '调用 Bash');
  // Missing calling_tool translation keeps the original text.
  assert.equal(localizeAgentStatusText('调用 Bash…', (k) => k), '调用 Bash…');
});

test('agent status text: translator returning an empty string keeps the original', () => {
  assert.equal(localizeAgentStatusText('写代码中…', () => ''), '写代码中…');
  assert.equal(localizeAgentStatusText('调用 Bash…', () => ''), '调用 Bash…');
});

test('agent status text: segment splitting', () => {
  const en = translatorFor('en-US');
  // Every known piece is translated, unknown pieces are kept in place.
  assert.equal(localizeAgentStatusText('写代码中… · 2/5 · 任务完成！', en), 'Writing code… · 2/5 · Task complete!');
  // Pieces are matched after trimming, so stray whitespace around a known piece is dropped.
  assert.equal(localizeAgentStatusText(' 写代码中… ', en), 'Writing code…');
  // Only " · " (with spaces) separates pieces; anything else is one unknown piece.
  assert.equal(localizeAgentStatusText('2/5·写代码中…', en), '2/5·写代码中…');
  assert.equal(localizeAgentStatusText('2/5 - 写代码中…', en), '2/5 - 写代码中…');
  // A known text inside a longer sentence is not translated.
  assert.equal(localizeAgentStatusText('还在写代码中…吗', en), '还在写代码中…吗');
});
