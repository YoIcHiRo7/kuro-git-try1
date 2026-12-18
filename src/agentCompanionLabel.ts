/**
 * Display-name rules for AI companion status bubbles.
 *
 * Kept free of DOM/runtime imports so `scripts/test-agent-companion-label.mjs` can load it
 * directly under Node (same arrangement as `src/cat2dMath.ts`).
 */

/** Detect opaque hex/UUID/thread identifiers so bubbles display a clean client name instead of raw IDs. */
export function isOpaqueSessionId(raw: string): boolean {
  const s = raw.trim();
  if (!s) return true;
  if (/^dsh:/i.test(s)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  if (/^[0-9a-f_-]{14,}$/i.test(s)) return true;
  // `<prefix><4+ hex>` optionally followed by more `-`/`_` separated hex groups, so a hyphenated
  // UUID tail such as ZCode's `session_id` ("sess_814b715b-056c-4548-95b8-7a8442952a48") is a
  // machine id too instead of being shown verbatim as the bubble label.
  if (/^(sess|session|thread|conv|turn|task|t)[_-]?[0-9a-f]{4,}(?:[-_][0-9a-f]+)*$/i.test(s)) return true;
  return false;
}

export interface AgentUsageMetaInput {
  cost?: number;
  currency?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

function currencySymbolFor(raw?: string): string {
  const trimmed = raw?.trim() || '';
  if (!trimmed) return '¥';
  const upper = trimmed.toUpperCase();
  switch (upper) {
    case 'CNY':
    case 'RMB':
    case 'JPY':
    case '¥':
    case '￥':
      return '¥';
    case 'USD':
    case '$':
      return '$';
    case 'EUR':
    case '€':
      return '€';
    case 'GBP':
    case '£':
      return '£';
    default:
      return `${upper} `;
  }
}

function formatCostAmount(cost: number, currency?: string): string {
  const prefix = currencySymbolFor(currency);
  if (cost === 0) return `${prefix}0`;
  if (cost < 0.01) return `${prefix}${cost.toFixed(4)}`;
  if (cost < 10) return `${prefix}${cost.toFixed(3).replace(/(\.\d{2})0$/, '$1')}`;
  return `${prefix}${cost.toFixed(2)}`;
}

function formatTokenCount(total: number): string {
  if (total < 1000) return `${total} tok`;
  if (total >= 999_950) {
    const m = total / 1_000_000;
    const s = m >= 100 ? Math.round(m).toString() : m.toFixed(1).replace(/\.0$/, '');
    return `${s}M tok`;
  }
  const k = total / 1000;
  const s = k >= 100 ? Math.round(k).toString() : k.toFixed(1).replace(/\.0$/, '');
  return `${s}k tok`;
}

/**
 * Formats optional per-turn/session cost & token usage fields into a compact second-line metadata
 * string (e.g. "¥0.0012 · cache 83% · 70.8k tok"). Returns '' when no valid cost or token count exists.
 */
export function formatAgentUsageMeta(
  usage: AgentUsageMetaInput | null | undefined,
  cacheLabel = 'cache',
): string {
  if (!usage || typeof usage !== 'object') return '';
  const parts: string[] = [];

  if (typeof usage.cost === 'number' && Number.isFinite(usage.cost) && usage.cost >= 0) {
    parts.push(formatCostAmount(usage.cost, usage.currency));
  }

  const cleanTok = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0;

  const inputTok = cleanTok(usage.inputTokens);
  const outputTok = cleanTok(usage.outputTokens);
  const cacheReadTok = cleanTok(usage.cacheReadTokens);
  const cacheWriteTok = cleanTok(usage.cacheWriteTokens);

  if (cacheReadTok > 0 && inputTok + cacheReadTok > 0) {
    const pct = Math.round((cacheReadTok / (inputTok + cacheReadTok)) * 100);
    const label = (cacheLabel || 'cache').trim() || 'cache';
    parts.push(`${label} ${pct}%`);
  }

  const totalTok = inputTok + outputTok + cacheReadTok + cacheWriteTok;
  if (totalTok > 0) {
    parts.push(formatTokenCount(totalTok));
  }

  return parts.join(' · ');
}

export function resolveDisplayLabel(session: string | undefined, source: string | undefined, key: string): string {
  const cleanSession = session?.trim() || '';
  const cleanSource = source?.trim() || '';
  if (cleanSession && !isOpaqueSessionId(cleanSession)) {
    return cleanSession;
  }
  if (cleanSource) return cleanSource;
  return isOpaqueSessionId(key) ? 'AI' : key;
}

/**
 * Built-in status texts are sent over the wire as fixed Simplified Chinese strings: by the Rust hook
 * parser (mcp.rs), by the generated DeepSeek / OpenCode bridge plugins (including copies already
 * installed on users' machines), and by agents following KuroCat's setup instructions. Treat those
 * exact strings as stable IDs and translate them at display time; any other text (custom agent
 * messages, task titles) is shown as-is.
 */
export const AGENT_STATUS_TEXT_KEYS: Readonly<Record<string, string>> = {
  '处理任务中…': 'agent.status.working_task',
  '写代码中…': 'agent.status.writing_code',
  '运行命令中…': 'agent.status.running_command',
  '查阅资料中…': 'agent.status.researching',
  '查资料中…': 'agent.status.researching',
  '阅读代码中…': 'agent.status.reading_code',
  '搜索项目中…': 'agent.status.searching_project',
  '协作处理中…': 'agent.status.collaborating',
  '调度子任务中…': 'agent.status.dispatching',
  '调用工具中…': 'agent.status.calling_tools',
  '执行工具中…': 'agent.status.running_tool',
  '执行任务中…': 'agent.status.executing',
  '继续处理中…': 'agent.status.continuing',
  '整理结果中…': 'agent.status.summarizing',
  '思考中…': 'agent.status.thinking',
  '思考准备中…': 'agent.status.preparing',
  '思考分析中…': 'agent.status.analyzing',
  '重试中…': 'agent.status.retrying',
  '等你确认操作': 'agent.status.awaiting_confirm',
  '等待你确认操作': 'agent.status.awaiting_confirm',
  '等你确认审批': 'agent.status.awaiting_approval',
  '等你确认权限': 'agent.status.awaiting_permission',
  '已连接，待命中': 'agent.status.connected',
  '任务完成！': 'agent.status.done',
  '任务出错了': 'agent.status.error',
  '工具执行出错': 'agent.status.tool_error',
  '工具执行失败': 'agent.status.tool_failed',
  '达到上下文上限': 'agent.status.context_limit',
  'AI 伴侣配置成功！': 'agent.status.setup_ok',
};

/** `调用 <tool>…` from the bridge plugins' generic tool label. */
const CALLING_TOOL_RE = /^调用 (.+)…$/u;

type Translate = (key: string, vars?: Record<string, string | number>) => string;

function localizeSegment(segment: string, translate: Translate): string {
  const trimmed = segment.trim();
  const key = AGENT_STATUS_TEXT_KEYS[trimmed];
  if (key) {
    const out = translate(key);
    return out && out !== key ? out : segment;
  }
  const m = CALLING_TOOL_RE.exec(trimmed);
  if (m) {
    const out = translate('agent.status.calling_tool', { tool: m[1] });
    return out && out !== 'agent.status.calling_tool' ? out : segment;
  }
  return segment;
}

/**
 * Translates built-in agent status texts. Composite texts such as "2/5 · 写代码中…" (progress ·
 * status from the bridge plugins) are translated segment by segment.
 */
export function localizeAgentStatusText(text: string, translate: Translate): string {
  return text
    .split(' · ')
    .map((part) => localizeSegment(part, translate))
    .join(' · ');
}
