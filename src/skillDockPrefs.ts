export const SKILL_DOCK_PINNED_STORAGE_KEY = 'kurocat_skill_dock_pinned_v1';
export const SKILL_DOCK_EVENT_PIN = 'kuro-skill-dock-pin';
export const SKILL_DOCK_EVENT_PLACEMENT = 'kuro-skill-dock-placement';
export const SKILL_DOCK_MAX_SLOTS = 3;
export const SKILL_DOCK_CUSTOM_SLOTS_STORAGE_KEY = 'kurocat_skill_dock_custom_slots_v1';
export const SKILL_DOCK_PLACEMENT_STORAGE_KEY = 'kurocat_skill_dock_placement_v1';

export type SkillDockPlacementMode = 'bottom' | 'top' | 'custom';

export interface SkillDockPlacement {
  mode: SkillDockPlacementMode;
  /** Normalized center X (0.08..0.92) relative to `#pet-stage` when mode === 'custom' */
  rx: number;
  /** Normalized center Y (0.06..0.95) relative to `#pet-stage` when mode === 'custom' */
  ry: number;
}

export const DEFAULT_SKILL_DOCK_PLACEMENT: SkillDockPlacement = {
  mode: 'bottom',
  rx: 0.5,
  ry: 0.94,
};

export function sanitizeSkillDockPlacement(raw: unknown): SkillDockPlacement {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SKILL_DOCK_PLACEMENT };
  }
  const rec = raw as Record<string, unknown>;
  const mode: SkillDockPlacementMode =
    rec.mode === 'top' || rec.mode === 'custom' ? rec.mode : 'bottom';
  const rxRaw = typeof rec.rx === 'number' && Number.isFinite(rec.rx) ? rec.rx : 0.5;
  const ryRaw = typeof rec.ry === 'number' && Number.isFinite(rec.ry) ? rec.ry : 0.94;
  return {
    mode,
    rx: Math.max(0.08, Math.min(0.92, rxRaw)),
    ry: Math.max(0.06, Math.min(0.95, ryRaw)),
  };
}

export function loadSkillDockPlacement(): SkillDockPlacement {
  try {
    const raw = window.localStorage.getItem(SKILL_DOCK_PLACEMENT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SKILL_DOCK_PLACEMENT };
    return sanitizeSkillDockPlacement(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_SKILL_DOCK_PLACEMENT };
  }
}

export function saveSkillDockPlacement(next: SkillDockPlacement): SkillDockPlacement {
  const clean = sanitizeSkillDockPlacement(next);
  try {
    window.localStorage.setItem(SKILL_DOCK_PLACEMENT_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage errors
  }
  return clean;
}

export interface SkillDockPinEventPayload {
  skillId: string;
  pinned: boolean;
}

export type SkillDockBubbleAccent = 'violet' | 'sky' | 'amber' | 'lime' | 'rose';

export interface PersistedDockFinishBubble {
  icon?: string;
  title: string;
  sub?: string;
  actionLabel?: string;
  accent?: SkillDockBubbleAccent;
  ttlMs?: number;
}

export interface PersistedDockQuickCounter {
  storageKey: string;
  delta: number;
  min: number;
  max: number;
  /** Optional display template supporting `{value}` and `{max}` (e.g. `"{value}/{max}"`). */
  format?: string;
  unitText?: string;
  goalValue?: number;
  goalBubble?: PersistedDockFinishBubble;
}

export interface PersistedDockQuickAction {
  id: string;
  label: string;
  tooltip?: string;
  reaction?: string;
  sfx?: string;
  counter?: PersistedDockQuickCounter;
}

export interface PersistedDockLiveRate {
  /** Anchor numeric value at `startedAt` (epoch ms). */
  baseValue: number;
  /** Change per second (positive, negative, or 0 for paused hold stages such as lunch). */
  ratePerSec: number;
  /** Anchor timestamp in epoch ms. */
  startedAt: number;
  /** Optional stage end timestamp in epoch ms; value clamps here and transitions via onFinishNext/onFinish/onFinishBubble. */
  endAt?: number;
  /** Optional prefix such as '¥' or '$'. */
  prefix?: string;
  /** Optional suffix such as '%' or '元'. */
  suffix?: string;
  /** Fixed decimal places (0..4, default 2). */
  decimals: number;
  /** Optional numeric floor clamp. */
  minValue?: number;
  /** Optional numeric ceiling clamp. */
  maxValue?: number;
  /** Optional anchor progress (0..1) at `startedAt` so the dock progress bar advances smoothly while closed. */
  progressBase?: number;
  /** Optional progress delta per second (clamped to 0..1). */
  progressRatePerSec?: number;
}

export interface PersistedDockNextSlot {
  accent: 'violet' | 'lime' | 'amber';
  valueText: string;
  unitText?: string;
  badgeText?: string;
  tooltip?: string;
  progress?: number;
  quickAction?: PersistedDockQuickAction;
  countdownTo?: number;
  liveRate?: PersistedDockLiveRate;
  onFinish?: 'clear' | 'keep';
  onFinishBubble?: PersistedDockFinishBubble;
  onFinishNext?: PersistedDockNextSlot;
}

export interface PersistedCustomDockSlot {
  skillId: string;
  accent: 'violet' | 'lime' | 'amber';
  valueText: string;
  unitText?: string;
  badgeText?: string;
  tooltip?: string;
  /** Optional normalized progress (0..1) rendered as a thin glowing bar along the chip edge. */
  progress?: number;
  /** Optional one-click quick action button rendered beside the chip (works even when window is closed). */
  quickAction?: PersistedDockQuickAction;
  /** Optional target epoch ms for host-managed live countdown (runs even after skill window closes). */
  countdownTo?: number;
  /** Optional host-managed linear rate counter (runs even after skill window closes, e.g. live salary ticker). */
  liveRate?: PersistedDockLiveRate;
  /** Behavior when countdown/liveRate stage hits end: 'clear' (default) or 'keep'. Ignored if onFinishNext is provided. */
  onFinish?: 'clear' | 'keep';
  onFinishBubble?: PersistedDockFinishBubble;
  onFinishNext?: PersistedDockNextSlot;
  updatedAt: number;
}

const MAX_COUNTDOWN_HORIZON_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_DOCK_CHAIN_DEPTH = 6;
const VALID_DOCK_BUBBLE_ACCENTS = new Set<SkillDockBubbleAccent>(['violet', 'sky', 'amber', 'lime', 'rose']);

export function sanitizeDockLiveRate(raw: unknown, now = Date.now()): PersistedDockLiveRate | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const baseValue = typeof rec.baseValue === 'number' && Number.isFinite(rec.baseValue) ? rec.baseValue : NaN;
  const ratePerSec = typeof rec.ratePerSec === 'number' && Number.isFinite(rec.ratePerSec) ? rec.ratePerSec : NaN;
  if (!Number.isFinite(baseValue) || Math.abs(baseValue) > 1e12) return undefined;
  if (!Number.isFinite(ratePerSec) || Math.abs(ratePerSec) > 1e8) return undefined;

  const startedAtRaw =
    typeof rec.startedAt === 'number' && Number.isFinite(rec.startedAt) ? Math.round(rec.startedAt) : now;
  if (startedAtRaw <= 0 || Math.abs(startedAtRaw - now) > MAX_COUNTDOWN_HORIZON_MS) return undefined;

  let endAt: number | undefined;
  if (typeof rec.endAt === 'number' && Number.isFinite(rec.endAt)) {
    const roundedEnd = Math.round(rec.endAt);
    if (roundedEnd > 0 && roundedEnd <= now + MAX_COUNTDOWN_HORIZON_MS && roundedEnd >= startedAtRaw) {
      endAt = roundedEnd;
    }
  }

  const decimalsRaw = typeof rec.decimals === 'number' && Number.isFinite(rec.decimals) ? Math.round(rec.decimals) : 2;
  const decimals = Math.max(0, Math.min(4, decimalsRaw));
  const prefix = typeof rec.prefix === 'string' ? rec.prefix.trim().slice(0, 6) : '';
  const suffix = typeof rec.suffix === 'string' ? rec.suffix.trim().slice(0, 6) : '';
  const minValue =
    typeof rec.minValue === 'number' && Number.isFinite(rec.minValue) && Math.abs(rec.minValue) <= 1e12
      ? rec.minValue
      : undefined;
  const maxValue =
    typeof rec.maxValue === 'number' && Number.isFinite(rec.maxValue) && Math.abs(rec.maxValue) <= 1e12
      ? rec.maxValue
      : undefined;
  const progressBase = sanitizeDockProgress(rec.progressBase);
  const progressRatePerSec =
    typeof rec.progressRatePerSec === 'number' &&
    Number.isFinite(rec.progressRatePerSec) &&
    Math.abs(rec.progressRatePerSec) <= 1
      ? rec.progressRatePerSec
      : undefined;

  return {
    baseValue,
    ratePerSec,
    startedAt: startedAtRaw,
    endAt,
    prefix: prefix || undefined,
    suffix: suffix || undefined,
    decimals,
    minValue,
    maxValue,
    progressBase,
    progressRatePerSec,
  };
}

export function evaluateDockLiveRate(
  liveRate: PersistedDockLiveRate,
  now = Date.now(),
): { text: string; numericValue: number; progress?: number } {
  const effectiveNow = typeof liveRate.endAt === 'number' ? Math.min(now, liveRate.endAt) : now;
  const elapsedSec = Math.max(0, (effectiveNow - liveRate.startedAt) / 1000);
  let val = liveRate.baseValue + liveRate.ratePerSec * elapsedSec;
  if (typeof liveRate.minValue === 'number') val = Math.max(liveRate.minValue, val);
  if (typeof liveRate.maxValue === 'number') val = Math.min(liveRate.maxValue, val);
  if (!Number.isFinite(val)) val = 0;

  const text = `${liveRate.prefix ?? ''}${val.toFixed(liveRate.decimals)}${liveRate.suffix ?? ''}`.slice(0, 24);

  let progress: number | undefined;
  if (typeof liveRate.progressBase === 'number') {
    const rawProg = liveRate.progressBase + (liveRate.progressRatePerSec ?? 0) * elapsedSec;
    progress = Math.max(0, Math.min(1, Number.isFinite(rawProg) ? rawProg : liveRate.progressBase));
  }

  return { text, numericValue: val, progress };
}

export function formatDockCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(Number.isFinite(remainingMs) ? remainingMs / 1000 : 0));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = m < 10 ? `0${m}` : String(m);
  const ss = s < 10 ? `0${s}` : String(s);
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function sanitizeCountdownTo(raw: unknown, now = Date.now()): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const rounded = Math.round(raw);
  if (rounded <= 0) return undefined;
  if (rounded > now + MAX_COUNTDOWN_HORIZON_MS) return undefined;
  return rounded;
}

export function sanitizeDockFinishBubble(raw: unknown): PersistedDockFinishBubble | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const titleRaw = typeof rec.title === 'string' ? rec.title : typeof rec.text === 'string' ? rec.text : '';
  const title = titleRaw.replace(/\s+/g, ' ').trim().slice(0, 72);
  if (!title) return undefined;
  const sub = typeof rec.sub === 'string' ? rec.sub.replace(/\s+/g, ' ').trim().slice(0, 84) : '';
  const icon = typeof rec.icon === 'string' ? rec.icon.trim().slice(0, 6) : '';
  const actionLabel = typeof rec.actionLabel === 'string' ? rec.actionLabel.trim().slice(0, 18) : '';
  const accentRaw = rec.accent;
  const accent: SkillDockBubbleAccent =
    typeof accentRaw === 'string' && VALID_DOCK_BUBBLE_ACCENTS.has(accentRaw as SkillDockBubbleAccent)
      ? (accentRaw as SkillDockBubbleAccent)
      : 'violet';
  const ttlMs =
    typeof rec.ttlMs === 'number' && Number.isFinite(rec.ttlMs)
      ? Math.max(2500, Math.min(60_000, Math.round(rec.ttlMs)))
      : 12_000;
  return {
    title,
    sub: sub || undefined,
    icon: icon || '✨',
    actionLabel: actionLabel || undefined,
    accent,
    ttlMs,
  };
}

export function sanitizeDockProgress(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return Math.max(0, Math.min(1, raw));
}

export function sanitizeDockQuickAction(raw: unknown): PersistedDockQuickAction | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const idRaw = typeof rec.id === 'string' ? rec.id : typeof rec.actionId === 'string' ? rec.actionId : '';
  const id = idRaw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const label = typeof rec.label === 'string' ? rec.label.replace(/\s+/g, ' ').trim().slice(0, 8) : '';
  if (!id || !label) return undefined;
  const tooltip = typeof rec.tooltip === 'string' ? rec.tooltip.trim().slice(0, 72) : undefined;
  const reaction = typeof rec.reaction === 'string' ? rec.reaction.trim().toLowerCase().slice(0, 24) : undefined;
  const sfx = typeof rec.sfx === 'string' ? rec.sfx.trim().toLowerCase().slice(0, 24) : undefined;

  let counter: PersistedDockQuickCounter | undefined;
  if (rec.counter && typeof rec.counter === 'object' && !Array.isArray(rec.counter)) {
    const c = rec.counter as Record<string, unknown>;
    const storageKey = typeof c.storageKey === 'string' ? c.storageKey.trim().slice(0, 64) : '';
    if (storageKey) {
      const deltaRaw = typeof c.delta === 'number' && Number.isFinite(c.delta) ? Math.round(c.delta) : 1;
      const delta = Math.max(-1000, Math.min(1000, deltaRaw || 1));
      const min = typeof c.min === 'number' && Number.isFinite(c.min) ? Math.round(c.min) : 0;
      const max = typeof c.max === 'number' && Number.isFinite(c.max) ? Math.round(c.max) : 9999;
      const lo = Math.min(min, max);
      const hi = Math.max(min, max);
      const format = typeof c.format === 'string' ? c.format.trim().slice(0, 24) : undefined;
      const unitText = typeof c.unit === 'string'
        ? c.unit.trim().slice(0, 10)
        : typeof c.unitText === 'string'
          ? c.unitText.trim().slice(0, 10)
          : undefined;
      const goalValue =
        typeof c.goalValue === 'number' && Number.isFinite(c.goalValue)
          ? Math.round(c.goalValue)
          : undefined;
      const goalBubble = sanitizeDockFinishBubble(c.goalBubble);
      counter = {
        storageKey,
        delta,
        min: lo,
        max: hi,
        format: format || undefined,
        unitText: unitText || undefined,
        goalValue,
        goalBubble,
      };
    }
  }

  return {
    id,
    label,
    tooltip: tooltip || undefined,
    reaction: reaction || undefined,
    sfx: sfx || undefined,
    counter,
  };
}

export function sanitizeDockNextSlot(
  raw: unknown,
  now = Date.now(),
  depth = 0,
): PersistedDockNextSlot | undefined {
  if (depth >= MAX_DOCK_CHAIN_DEPTH) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const rec = raw as Record<string, unknown>;
  const countdownTo = sanitizeCountdownTo(rec.countdownTo, now);
  const liveRate = sanitizeDockLiveRate(rec.liveRate, now);
  const liveEval = liveRate ? evaluateDockLiveRate(liveRate, now) : null;
  const rawVal =
    typeof rec.value === 'string'
      ? rec.value.trim().slice(0, 24)
      : typeof rec.valueText === 'string'
        ? rec.valueText.trim().slice(0, 24)
        : '';
  const valueText =
    rawVal ||
    (liveEval ? liveEval.text : '') ||
    (countdownTo ? formatDockCountdown(Math.max(0, countdownTo - now)) : '');
  if (!valueText) return undefined;
  const accentRaw = rec.accent;
  const accent: 'violet' | 'lime' | 'amber' =
    accentRaw === 'lime' || accentRaw === 'amber' ? accentRaw : 'violet';
  const unitRaw = typeof rec.unit === 'string' ? rec.unit : typeof rec.unitText === 'string' ? rec.unitText : '';
  const badgeRaw = typeof rec.badge === 'string' ? rec.badge : typeof rec.badgeText === 'string' ? rec.badgeText : '';
  const tooltip = typeof rec.tooltip === 'string' ? rec.tooltip.trim().slice(0, 96) : undefined;
  const progress = sanitizeDockProgress(rec.progress) ?? liveEval?.progress;
  const quickAction = sanitizeDockQuickAction(rec.quickAction);
  let onFinish: 'clear' | 'keep' | undefined;
  let onFinishNext = sanitizeDockNextSlot(rec.onFinishNext, now, depth + 1);
  if (rec.onFinish === 'keep') {
    onFinish = 'keep';
  } else if (rec.onFinish === 'clear') {
    onFinish = 'clear';
  } else if (!onFinishNext && rec.onFinish && typeof rec.onFinish === 'object') {
    onFinishNext = sanitizeDockNextSlot(rec.onFinish, now, depth + 1);
  }
  const onFinishBubble = sanitizeDockFinishBubble(rec.onFinishBubble);
  return {
    accent,
    valueText,
    unitText: unitRaw.trim().slice(0, 10) || undefined,
    badgeText: badgeRaw.trim().slice(0, 12) || undefined,
    tooltip: tooltip || undefined,
    progress,
    quickAction,
    countdownTo,
    liveRate,
    onFinish,
    onFinishBubble,
    onFinishNext,
  };
}

const DEFAULT_PINNED_SKILL_IDS = new Set<string>(['daily-typing-report']);
const BUILTIN_SKILL_DOCK_IDS = new Set<string>(['daily-typing-report', 'cat-cafe', 'cat-piano']);

export function loadCustomSkillDockSlots(): Record<string, PersistedCustomDockSlot> {
  try {
    const raw = window.localStorage.getItem(SKILL_DOCK_CUSTOM_SLOTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const now = Date.now();
    const out: Record<string, PersistedCustomDockSlot> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!k || !v || typeof v !== 'object' || Array.isArray(v)) continue;
      const rec = v as Record<string, unknown>;
      const countdownTo = sanitizeCountdownTo(rec.countdownTo, now);
      const liveRate = sanitizeDockLiveRate(rec.liveRate, now);
      const liveEval = liveRate ? evaluateDockLiveRate(liveRate, now) : null;
      const valueText =
        typeof rec.valueText === 'string' && rec.valueText.trim()
          ? rec.valueText.trim().slice(0, 24)
          : liveEval
            ? liveEval.text
            : countdownTo
              ? formatDockCountdown(Math.max(0, countdownTo - now))
              : '';
      if (!valueText) continue;
      const accentRaw = rec.accent;
      const accent: 'violet' | 'lime' | 'amber' =
        accentRaw === 'lime' || accentRaw === 'amber' ? accentRaw : 'violet';
      const onFinish: 'clear' | 'keep' | undefined =
        rec.onFinish === 'keep' ? 'keep' : rec.onFinish === 'clear' ? 'clear' : undefined;
      out[k] = {
        skillId: k,
        accent,
        valueText,
        unitText: typeof rec.unitText === 'string' ? rec.unitText.trim().slice(0, 10) : undefined,
        badgeText: typeof rec.badgeText === 'string' ? rec.badgeText.trim().slice(0, 12) : undefined,
        tooltip: typeof rec.tooltip === 'string' ? rec.tooltip.trim().slice(0, 96) : undefined,
        progress: sanitizeDockProgress(rec.progress) ?? liveEval?.progress,
        quickAction: sanitizeDockQuickAction(rec.quickAction),
        countdownTo,
        liveRate,
        onFinish,
        onFinishBubble: sanitizeDockFinishBubble(rec.onFinishBubble),
        onFinishNext: sanitizeDockNextSlot(rec.onFinishNext, now),
        updatedAt: typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : now,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCustomSkillDockSlot(slot: PersistedCustomDockSlot): Record<string, PersistedCustomDockSlot> {
  const next = { ...loadCustomSkillDockSlots(), [slot.skillId]: slot };
  try {
    window.localStorage.setItem(SKILL_DOCK_CUSTOM_SLOTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function removeCustomSkillDockSlot(skillId: string): Record<string, PersistedCustomDockSlot> {
  const next = { ...loadCustomSkillDockSlots() };
  delete next[skillId];
  try {
    window.localStorage.setItem(SKILL_DOCK_CUSTOM_SLOTS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}

export function supportsSkillDock(skill: { id?: string | null; permissions?: string[] }): boolean {
  const id = typeof skill?.id === 'string' ? skill.id : '';
  if (!id) return false;
  if (BUILTIN_SKILL_DOCK_IDS.has(id)) return true;
  const custom = loadCustomSkillDockSlots();
  return Boolean(custom[id]);
}

export function loadSkillDockPinnedMap(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(SKILL_DOCK_PINNED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: Record<string, boolean> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'boolean') {
        clean[k] = v;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function isSkillPinnedToDock(skillId: string): boolean {
  const map = loadSkillDockPinnedMap();
  if (typeof map[skillId] === 'boolean') {
    return map[skillId];
  }
  if (DEFAULT_PINNED_SKILL_IDS.has(skillId)) return true;
  // Skills that actively publish a custom bottom-dock slot default to pinned until the user unpins them.
  const custom = loadCustomSkillDockSlots();
  return Boolean(custom[skillId]);
}

export function setSkillPinnedToDock(skillId: string, pinned: boolean): Record<string, boolean> {
  const next = { ...loadSkillDockPinnedMap(), [skillId]: Boolean(pinned) };
  try {
    window.localStorage.setItem(SKILL_DOCK_PINNED_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}
