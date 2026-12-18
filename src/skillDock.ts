import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getActiveLocale, onLocaleChange } from './i18n';
import type { InstalledSkillMeta } from './menuInlineSkills';
import { SKILL_HUD_CHANNEL_NAME, type SkillHudBroadcastMessage } from './overheadStack';
import { CAT_PIANO_DOCK_ICON_SVG, CAT_PIANO_SKILL_ID } from './piano/catPianoSkillMeta';
import {
  evaluateDockLiveRate,
  formatDockCountdown,
  isSkillPinnedToDock,
  loadCustomSkillDockSlots,
  loadSkillDockPlacement,
  removeCustomSkillDockSlot,
  sanitizeSkillDockPlacement,
  saveCustomSkillDockSlot,
  saveSkillDockPlacement,
  SKILL_DOCK_CUSTOM_SLOTS_STORAGE_KEY,
  SKILL_DOCK_EVENT_PIN,
  SKILL_DOCK_EVENT_PLACEMENT,
  SKILL_DOCK_MAX_SLOTS,
  SKILL_DOCK_PINNED_STORAGE_KEY,
  SKILL_DOCK_PLACEMENT_STORAGE_KEY,
  supportsSkillDock,
  type PersistedCustomDockSlot,
  type PersistedDockFinishBubble,
  type PersistedDockQuickAction,
  type SkillDockPinEventPayload,
  type SkillDockPlacement,
} from './skillDockPrefs';

export interface SkillDockDailySnapshot {
  date?: string;
  totalKeys: number;
  totalClicks: number;
  clockOutAt: string | null;
}

export interface SkillDockCustomChip {
  id: string;
  accent?: 'violet' | 'lime' | 'amber';
  iconSvg?: string;
  valueText: string;
  unitText?: string;
  badgeText?: string;
  tooltip?: string;
  progress?: number;
  quickAction?: PersistedDockQuickAction;
  onClick?: () => void;
  onQuickAction?: () => void;
}

export interface SkillDockSuppressState {
  fishing?: boolean;
  cafe?: boolean;
  piano?: boolean;
  treat?: boolean;
  tailPicker?: boolean;
  visitCoop?: boolean;
  teaserWand?: boolean;
  peek?: boolean;
  privacy?: boolean;
  paused?: boolean;
}

export interface SkillDockOptions {
  rootEl: HTMLElement | null;
  petStageEl?: HTMLElement | null;
  overheadStackEl?: HTMLElement | null;
  isTauri: () => boolean;
  onOpenCafe?: () => void;
  onOpenPiano?: () => void;
  onVisibilityChange?: (visible: boolean) => void;
  onPlacementChange?: () => void;
  onCountdownBubble?: (skillId: string, bubble: PersistedDockFinishBubble) => void;
  onCountdownVisualTick?: () => void;
  onQuickReaction?: (action: string, durationMs?: number) => void;
  onQuickSfx?: (sound: string) => void;
}

const DAILY_STATS_SKILL_ID = 'daily-typing-report';
const CAT_CAFE_SKILL_ID = 'cat-cafe';

const ICON_DAILY_STATS_SVG =
  '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/></svg>';

const ICON_CAFE_SVG =
  '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/></svg>';

function localTodayIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function isZhLocale(): boolean {
  return getActiveLocale().toLowerCase().startsWith('zh');
}

function formatCompactCount(n: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  if (safe >= 100_000) {
    return `${(safe / 1000).toFixed(0)}k`;
  }
  return safe.toLocaleString();
}

export class SkillDockController {
  private readonly rootEl: HTMLElement | null;
  private readonly petStageEl: HTMLElement | null;
  private readonly overheadStackEl: HTMLElement | null;
  private readonly isTauriFn: () => boolean;
  private readonly onOpenCafeFn?: () => void;
  private readonly onOpenPianoFn?: () => void;
  private readonly onVisibilityChangeFn?: (visible: boolean) => void;
  private readonly onPlacementChangeFn?: () => void;
  private readonly onCountdownBubbleFn?: (skillId: string, bubble: PersistedDockFinishBubble) => void;
  private readonly onCountdownVisualTickFn?: () => void;
  private readonly onQuickReactionFn?: (action: string, durationMs?: number) => void;
  private readonly onQuickSfxFn?: (sound: string) => void;
  private installedSkills: InstalledSkillMeta[] = [];
  private placement: SkillDockPlacement;
  private lastReportedHitRectKey = '';
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartY = 0;
  private dragActive = false;
  private dragSnapTarget: 'top' | 'bottom' | null = null;
  private dragPreviewRx = 0.5;
  private dragPreviewRy = 0.94;
  private peekEdge: 'none' | 'left' | 'right' = 'none';
  private suppressClickUntil = 0;
  private windowPointerMoveListener: ((ev: PointerEvent) => void) | null = null;
  private windowPointerUpListener: ((ev: PointerEvent) => void) | null = null;
  private windowResizeListener: (() => void) | null = null;
  private daily: SkillDockDailySnapshot = {
    date: localTodayIso(),
    totalKeys: 0,
    totalClicks: 0,
    clockOutAt: null,
  };
  private cafeTodayCups = 0;
  private customSlots: Record<string, PersistedCustomDockSlot> = {};
  private suppress: Required<SkillDockSuppressState> = {
    fishing: false,
    cafe: false,
    piano: false,
    treat: false,
    tailPicker: false,
    visitCoop: false,
    teaserWand: false,
    peek: false,
    privacy: false,
    paused: false,
  };
  private demoMode = false;
  private demoExtraChips: SkillDockCustomChip[] = [];
  private demoClickHandler: ((skillId: string) => void) | null = null;
  private lastReportedActive = false;
  private tickPulseTimer: number | null = null;
  private reconcileTimer: number | null = null;
  private countdownTimer: number | null = null;
  private unlisteners: UnlistenFn[] = [];
  private storageListener: ((ev: StorageEvent) => void) | null = null;
  private hudChannel: BroadcastChannel | null = null;
  private localeUnsub: (() => void) | null = null;
  private disposed = false;

  // Cached DOM references for fast zero-reflow keystroke, countdown & liveRate updates
  private dailyValueEl: HTMLElement | null = null;
  private dailyChipEl: HTMLButtonElement | null = null;
  private countdownValueEls = new Map<string, HTMLElement>();
  private liveProgressEls = new Map<string, HTMLElement>();
  private lastRenderedSignature = '';
  private lastDomClickAt = 0;

  constructor(opts: SkillDockOptions) {
    this.rootEl = opts.rootEl;
    this.petStageEl = opts.petStageEl ?? (opts.rootEl?.parentElement ?? null);
    this.overheadStackEl = opts.overheadStackEl ?? null;
    this.isTauriFn = opts.isTauri;
    this.onOpenCafeFn = opts.onOpenCafe;
    this.onOpenPianoFn = opts.onOpenPiano;
    this.onVisibilityChangeFn = opts.onVisibilityChange;
    this.onPlacementChangeFn = opts.onPlacementChange;
    this.onCountdownBubbleFn = opts.onCountdownBubble;
    this.onCountdownVisualTickFn = opts.onCountdownVisualTick;
    this.onQuickReactionFn = opts.onQuickReaction;
    this.onQuickSfxFn = opts.onQuickSfx;
    this.customSlots = loadCustomSkillDockSlots();
    this.placement = loadSkillDockPlacement();
  }

  private stopPointerListener: ((ev: Event) => void) | null = null;

  public async init(): Promise<void> {
    if (this.disposed || !this.rootEl) return;

    if (!this.stopPointerListener) {
      this.stopPointerListener = (ev: Event) => {
        ev.stopPropagation();
      };
      this.rootEl.addEventListener('mousedown', this.stopPointerListener);
      this.rootEl.addEventListener('pointerdown', this.stopPointerListener);
    }

    this.storageListener = (ev: StorageEvent) => {
      if (
        ev.key === SKILL_DOCK_PINNED_STORAGE_KEY ||
        ev.key === SKILL_DOCK_CUSTOM_SLOTS_STORAGE_KEY
      ) {
        this.customSlots = loadCustomSkillDockSlots();
        this.render(true);
      } else if (ev.key === SKILL_DOCK_PLACEMENT_STORAGE_KEY) {
        this.placement = loadSkillDockPlacement();
        this.applyPlacement(true);
      }
    };
    window.addEventListener('storage', this.storageListener);

    this.windowResizeListener = () => {
      if (!this.disposed) {
        this.syncHitRect();
      }
    };
    window.addEventListener('resize', this.windowResizeListener);

    this.windowPointerMoveListener = (ev: PointerEvent) => this.handleDragPointerMove(ev);
    this.windowPointerUpListener = (ev: PointerEvent) => this.handleDragPointerUp(ev);
    window.addEventListener('pointermove', this.windowPointerMoveListener);
    window.addEventListener('pointerup', this.windowPointerUpListener);
    window.addEventListener('pointercancel', this.windowPointerUpListener);

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.hudChannel = new BroadcastChannel(SKILL_HUD_CHANNEL_NAME);
        this.hudChannel.onmessage = (ev: MessageEvent<SkillHudBroadcastMessage>) => {
          const msg = ev.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'dock-set' || msg.type === 'dock-clear') {
            this.customSlots = loadCustomSkillDockSlots();
            this.render(true);
          }
        };
      } catch {
        this.hudChannel = null;
      }
    }

    this.localeUnsub = onLocaleChange(() => this.render(true));

    if (this.isTauriFn()) {
      const registerListener = async <T>(
        eventName: string,
        handler: (ev: { payload: T }) => void,
        options?: { target?: string },
      ): Promise<void> => {
        const un = options ? await listen<T>(eventName, handler, options) : await listen<T>(eventName, handler);
        if (this.disposed) {
          try {
            un();
          } catch {
            // ignore
          }
          return;
        }
        this.unlisteners.push(un);
      };
      try {
        await registerListener<InstalledSkillMeta[]>('kuro-skills-updated', (ev) => {
          this.installedSkills = Array.isArray(ev.payload) ? ev.payload : [];
          this.pruneUninstalledCustomSlots();
          void this.refreshDailySnapshot();
          this.render(true);
        });
        if (this.disposed) return;
        await registerListener<SkillDockDailySnapshot>(
          'kuro-activity-tick',
          (ev) => {
            if (ev.payload) {
              this.applyDailySnapshot(ev.payload);
            }
          },
          { target: 'main' },
        );
        if (this.disposed) return;
        await registerListener<SkillDockPinEventPayload>(SKILL_DOCK_EVENT_PIN, () => {
          this.render(true);
        });
        if (this.disposed) return;
        await registerListener<SkillDockPlacement>(SKILL_DOCK_EVENT_PLACEMENT, (ev) => {
          if (ev.payload) {
            this.placement = saveSkillDockPlacement(ev.payload);
            this.applyPlacement(true);
          }
        });
        if (this.disposed) return;
        await registerListener<{ todayCups?: number }>('kuro-cafe-state', (ev) => {
          const cups = Number(ev.payload?.todayCups);
          if (Number.isFinite(cups) && cups >= 0) {
            this.notifyCafeCups(cups);
          }
        });
      } catch {
        // ignore event registration errors
      }
      if (this.disposed) return;

      await this.refreshInstalledSkills();
      if (this.disposed) return;
      await this.refreshDailySnapshot();
      if (this.disposed) return;
      this.reconcileTimer = window.setInterval(() => {
        if (!this.disposed && this.hasActiveDailyStatsChip()) {
          void this.refreshDailySnapshot();
        }
      }, 15_000);
    }

    if (this.disposed) return;
    this.applyPlacement(false);
    this.tickCountdowns();
    this.render(true);
  }

  public dispose(): void {
    this.disposed = true;
    this.stopCountdownTicker();
    this.countdownValueEls.clear();
    if (this.dragActive) {
      this.endDragState(false);
    }
    if (this.windowPointerMoveListener) {
      window.removeEventListener('pointermove', this.windowPointerMoveListener);
      this.windowPointerMoveListener = null;
    }
    if (this.windowPointerUpListener) {
      window.removeEventListener('pointerup', this.windowPointerUpListener);
      window.removeEventListener('pointercancel', this.windowPointerUpListener);
      this.windowPointerUpListener = null;
    }
    if (this.windowResizeListener) {
      window.removeEventListener('resize', this.windowResizeListener);
      this.windowResizeListener = null;
    }
    if (this.rootEl && this.stopPointerListener) {
      this.rootEl.removeEventListener('mousedown', this.stopPointerListener);
      this.rootEl.removeEventListener('pointerdown', this.stopPointerListener);
      this.stopPointerListener = null;
    }
    if (this.tickPulseTimer !== null) {
      window.clearTimeout(this.tickPulseTimer);
      this.tickPulseTimer = null;
    }
    if (this.reconcileTimer !== null) {
      window.clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    if (this.storageListener) {
      window.removeEventListener('storage', this.storageListener);
      this.storageListener = null;
    }
    if (this.hudChannel) {
      try {
        this.hudChannel.close();
      } catch {
        // ignore
      }
      this.hudChannel = null;
    }
    if (this.localeUnsub) {
      this.localeUnsub();
      this.localeUnsub = null;
    }
    for (const un of this.unlisteners) {
      try {
        un();
      } catch {
        // ignore
      }
    }
    this.unlisteners = [];
    this.countdownValueEls.clear();
    this.liveProgressEls.clear();
    this.syncRustHitTest(false);
  }

  public setSuppressed(patch: SkillDockSuppressState): void {
    let changed = false;
    for (const key of Object.keys(patch) as Array<keyof SkillDockSuppressState>) {
      const val = Boolean(patch[key]);
      if (this.suppress[key] !== val) {
        this.suppress[key] = val;
        changed = true;
      }
    }
    if (changed) {
      this.render(false);
    }
  }

  public isSuppressed(): boolean {
    return (
      this.suppress.fishing ||
      this.suppress.cafe ||
      this.suppress.piano ||
      this.suppress.treat ||
      this.suppress.tailPicker ||
      this.suppress.visitCoop ||
      this.suppress.teaserWand ||
      this.suppress.peek ||
      this.suppress.privacy ||
      this.suppress.paused
    );
  }

  public notifyCafeCups(cups: number): void {
    const clean = Math.max(0, Math.floor(Number.isFinite(cups) ? cups : 0));
    if (this.cafeTodayCups !== clean) {
      this.cafeTodayCups = clean;
      if (this.hasActiveCafeChip()) {
        this.render(true);
      }
    }
  }

  public notifyInputTick(kind: 'key' | 'click'): void {
    if (this.disposed || this.suppress.privacy || this.suppress.paused) return;
    if (!this.hasActiveDailyStatsChip()) return;

    // Roll over cleanly at local midnight
    const today = localTodayIso();
    if (this.daily.date && this.daily.date !== today) {
      this.daily = {
        date: today,
        totalKeys: 0,
        totalClicks: 0,
        clockOutAt: null,
      };
    }

    if (kind === 'key') {
      this.daily.totalKeys += 1;
      this.updateDailyCounterFast(true);
    } else {
      this.daily.totalClicks += 1;
      this.updateDailyCounterFast(false);
    }
  }

  public notifyDailyFromReminder(totalKeys?: number, totalClicks?: number, clockOutAt?: string | null): void {
    if (typeof totalKeys === 'number' && Number.isFinite(totalKeys)) {
      this.daily.totalKeys = Math.max(this.daily.totalKeys, Math.floor(totalKeys));
    }
    if (typeof totalClicks === 'number' && Number.isFinite(totalClicks)) {
      this.daily.totalClicks = Math.max(this.daily.totalClicks, Math.floor(totalClicks));
    }
    if (typeof clockOutAt === 'string' && clockOutAt.trim()) {
      this.daily.clockOutAt = clockOutAt.trim();
    }
    this.render(true);
  }

  /**
   * Unfocused Windows/macOS quick-tap fallback (`kuro-native-tap`):
   * Returns true if the tap landed on a Skill Dock chip and triggered its action.
   */
  public handleNativeTap(clientX: number, clientY: number): boolean {
    if (!this.rootEl || this.rootEl.classList.contains('hidden')) return false;
    if (performance.now() - this.lastDomClickAt < 450) {
      // DOM click already handled this tap; consume the native fallback cleanly so it won't pat the cat.
      const hitRecent = document.elementFromPoint(clientX, clientY);
      return Boolean(hitRecent instanceof HTMLElement && hitRecent.closest('#skill-dock'));
    }
    const hit = document.elementFromPoint(clientX, clientY);
    if (!(hit instanceof HTMLElement)) return false;
    const quickBtn = hit.closest('.skill-dock-quick-btn') as HTMLButtonElement | null;
    if (quickBtn && this.rootEl.contains(quickBtn)) {
      const skillId = quickBtn.dataset.skillId;
      if (!skillId) return false;
      void this.triggerQuickAction(skillId);
      return true;
    }
    const chip = hit.closest('.skill-dock-chip') as HTMLButtonElement | null;
    if (!chip || !this.rootEl.contains(chip)) return false;
    const skillId = chip.dataset.skillId;
    if (!skillId) return false;
    this.openSkill(skillId);
    return true;
  }

  /**
   * Browser/Dev preview helper (only invoked in dev preview or tests).
   */
  public enableDemoPreview(opts?: {
    totalKeys?: number;
    totalClicks?: number;
    clockOutAt?: string | null;
    extraChips?: SkillDockCustomChip[];
    onClick?: (skillId: string) => void;
  }): void {
    this.demoMode = true;
    this.daily = {
      date: localTodayIso(),
      totalKeys: typeof opts?.totalKeys === 'number' ? opts.totalKeys : Math.max(this.daily.totalKeys, 2611),
      totalClicks: typeof opts?.totalClicks === 'number' ? opts.totalClicks : Math.max(this.daily.totalClicks, 989),
      clockOutAt: opts?.clockOutAt ?? null,
    };
    this.demoExtraChips = Array.isArray(opts?.extraChips) ? opts.extraChips : [];
    this.demoClickHandler = opts?.onClick ?? null;
    this.render(true);
  }

  public disableDemoPreview(): void {
    if (!this.demoMode) return;
    this.demoMode = false;
    this.demoExtraChips = [];
    this.demoClickHandler = null;
    void this.refreshDailySnapshot();
    this.render(true);
  }

  public isDemoPreviewActive(): boolean {
    return this.demoMode;
  }

  public getSnapshot(): {
    visible: boolean;
    totalKeys: number;
    totalClicks: number;
    clockOutAt: string | null;
    slotCount: number;
  } {
    const chips = this.isSuppressed() ? [] : this.buildChips();
    return {
      visible: Boolean(this.rootEl && !this.rootEl.classList.contains('hidden')),
      totalKeys: this.daily.totalKeys,
      totalClicks: this.daily.totalClicks,
      clockOutAt: this.daily.clockOutAt,
      slotCount: chips.length,
    };
  }

  private hasActiveDailyStatsChip(): boolean {
    if (this.demoMode) return true;
    const skill = this.installedSkills.find((s) => s.id === DAILY_STATS_SKILL_ID);
    return Boolean(skill && skill.enabled && supportsSkillDock(skill) && isSkillPinnedToDock(skill.id));
  }

  private hasActiveCafeChip(): boolean {
    if (this.demoMode) return false;
    const skill = this.installedSkills.find((s) => s.id === CAT_CAFE_SKILL_ID);
    return Boolean(skill && skill.enabled && supportsSkillDock(skill) && isSkillPinnedToDock(skill.id));
  }

  private hasActivePianoChip(): boolean {
    if (this.demoMode) return false;
    const skill = this.installedSkills.find((s) => s.id === CAT_PIANO_SKILL_ID);
    return Boolean(skill && skill.enabled && supportsSkillDock(skill) && isSkillPinnedToDock(skill.id));
  }

  private async refreshInstalledSkills(): Promise<void> {
    if (!this.isTauriFn()) return;
    try {
      const list = await invoke<InstalledSkillMeta[]>('skills_list');
      this.installedSkills = Array.isArray(list) ? list : [];
    } catch {
      // ignore
    }
  }

  private async refreshDailySnapshot(): Promise<void> {
    if (!this.isTauriFn() || !this.hasActiveDailyStatsChip()) return;
    try {
      const snap = await invoke<SkillDockDailySnapshot>('activity_get_day', { date: null });
      if (snap) {
        this.applyDailySnapshot(snap);
      }
    } catch {
      // ignore
    }
  }

  private applyDailySnapshot(snap: SkillDockDailySnapshot): void {
    const prevClockOut = this.daily.clockOutAt;
    const nextDate = typeof snap.date === 'string' && snap.date ? snap.date : localTodayIso();
    const nextKeys = Math.max(0, Math.floor(Number(snap.totalKeys) || 0));
    const nextClicks = Math.max(0, Math.floor(Number(snap.totalClicks) || 0));
    const nextClockOut = typeof snap.clockOutAt === 'string' && snap.clockOutAt.trim() ? snap.clockOutAt.trim() : null;

    this.daily = {
      date: nextDate,
      totalKeys: nextKeys,
      totalClicks: nextClicks,
      clockOutAt: nextClockOut,
    };

    if (prevClockOut !== nextClockOut) {
      this.render(true);
    } else {
      this.updateDailyCounterFast(false);
    }
  }

  private openSkill(skillId: string): void {
    if (this.demoMode) {
      this.demoClickHandler?.(skillId);
      if (this.dailyChipEl) {
        this.dailyChipEl.classList.remove('is-clicked');
        void this.dailyChipEl.offsetWidth;
        this.dailyChipEl.classList.add('is-clicked');
      }
      return;
    }
    if (skillId === CAT_CAFE_SKILL_ID && this.onOpenCafeFn) {
      this.onOpenCafeFn();
      return;
    }
    if (skillId === CAT_PIANO_SKILL_ID && this.onOpenPianoFn) {
      this.onOpenPianoFn();
      return;
    }
    if (!this.isTauriFn()) return;
    void invoke('skills_open_window', { id: skillId }).catch(() => {});
  }

  private async triggerQuickAction(skillId: string): Promise<void> {
    const slot = this.customSlots[skillId];
    const qa = slot?.quickAction;
    if (!slot || !qa) {
      this.openSkill(skillId);
      return;
    }

    const postAction = (nextValue?: number) => {
      try {
        this.hudChannel?.postMessage({
          type: 'dock-action',
          skillId,
          payload: {
            actionId: qa.id,
            ...(typeof nextValue === 'number' ? { value: nextValue } : {}),
          },
        } satisfies SkillHudBroadcastMessage);
      } catch {
        // ignore closed channel
      }
    };

    if (qa.reaction) {
      this.onQuickReactionFn?.(qa.reaction, 2200);
    }
    if (qa.sfx) {
      this.onQuickSfxFn?.(qa.sfx);
    }

    if (qa.counter && this.isTauriFn()) {
      const c = qa.counter;
      try {
        const nextVal = await invoke<number>('skills_storage_step_counter', {
          id: skillId,
          key: c.storageKey,
          delta: c.delta,
          minVal: c.min,
          maxVal: c.max,
        });
        const denom = c.goalValue && c.goalValue > 0 ? c.goalValue : c.max > 0 ? c.max : 0;
        const formatted = c.format
          ? c.format.replace(/\{value\}/g, String(nextVal)).replace(/\{max\}/g, String(denom || c.max))
          : denom > 0
            ? `${nextVal}/${denom}`
            : String(nextVal);
        const nextProgress = denom > 0 ? Math.max(0, Math.min(1, nextVal / denom)) : slot.progress;
        this.customSlots = saveCustomSkillDockSlot({
          ...slot,
          valueText: formatted.slice(0, 24),
          unitText: c.unitText ?? slot.unitText,
          progress: nextProgress,
          updatedAt: Date.now(),
        });
        this.render(true);
        postAction(nextVal);
        if (
          typeof c.goalValue === 'number' &&
          nextVal === c.goalValue &&
          c.goalBubble &&
          !this.suppress.privacy &&
          !this.suppress.paused
        ) {
          this.onCountdownBubbleFn?.(skillId, c.goalBubble);
        }
      } catch {
        // fallback: still notify live skill window if open
        postAction();
      }
      return;
    }

    postAction();
    this.openSkill(skillId);
    window.setTimeout(() => postAction(), 360);
  }

  private buildChips(): SkillDockCustomChip[] {
    const chips: SkillDockCustomChip[] = [];
    const zh = isZhLocale();

    if (this.hasActiveDailyStatsChip()) {
      const keysText = formatCompactCount(this.daily.totalKeys);
      const clicksText = formatCompactCount(this.daily.totalClicks);
      const clockedOut = Boolean(this.daily.clockOutAt);
      const tooltip = zh
        ? clockedOut
          ? `今日打字战绩 · ${keysText} 键 / ${clicksText} 点击 · 已下班 ${this.daily.clockOutAt}（点击打开）`
          : `今日打字战绩 · ${keysText} 键 / ${clicksText} 点击（点击打开战绩卡）`
        : clockedOut
          ? `Daily Typing Report · ${keysText} keys / ${clicksText} clicks · Clocked out ${this.daily.clockOutAt}`
          : `Daily Typing Report · ${keysText} keys / ${clicksText} clicks (Click to open)`;

      chips.push({
        id: DAILY_STATS_SKILL_ID,
        accent: clockedOut ? 'lime' : 'violet',
        iconSvg: ICON_DAILY_STATS_SVG,
        valueText: keysText,
        unitText: zh ? '键' : 'keys',
        badgeText: clockedOut ? (zh ? '已下班' : 'Off') : undefined,
        tooltip,
        onClick: () => this.openSkill(DAILY_STATS_SKILL_ID),
      });
    }

    if (this.hasActiveCafeChip() && chips.length < SKILL_DOCK_MAX_SLOTS) {
      const cupsText = String(this.cafeTodayCups);
      chips.push({
        id: CAT_CAFE_SKILL_ID,
        accent: 'amber',
        iconSvg: ICON_CAFE_SVG,
        valueText: cupsText,
        unitText: zh ? '杯' : 'cups',
        tooltip: zh
          ? `猫猫咖啡厅 · 今日已冲泡 ${cupsText} 杯（点击开张）`
          : `Cat Café · ${cupsText} cups brewed today (Click to open)`,
        onClick: () => this.openSkill(CAT_CAFE_SKILL_ID),
      });
    }

    if (this.hasActivePianoChip() && chips.length < SKILL_DOCK_MAX_SLOTS) {
      chips.push({
        id: CAT_PIANO_SKILL_ID,
        accent: 'amber',
        iconSvg: CAT_PIANO_DOCK_ICON_SVG,
        valueText: zh ? '钢琴厅' : 'Piano',
        tooltip: zh
          ? '猫猫钢琴厅 · 点击展开 3D 三角钢琴舞台'
          : 'Cat Concert Piano · Click to open 3D Grand Piano',
        onClick: () => this.openSkill(CAT_PIANO_SKILL_ID),
      });
    }

    // Open Skill custom bottom-dock slots published by installed & enabled skills via KuroSkill.dock.set(...)
    if (!this.demoMode && chips.length < SKILL_DOCK_MAX_SLOTS) {
      const enabledMap = new Map<string, InstalledSkillMeta>();
      for (const s of this.installedSkills) {
        if (s.enabled) enabledMap.set(s.id, s);
      }
      const ordered = Object.values(this.customSlots).sort((a, b) => b.updatedAt - a.updatedAt);
      for (const slot of ordered) {
        if (chips.length >= SKILL_DOCK_MAX_SLOTS) break;
        if (
          slot.skillId === DAILY_STATS_SKILL_ID ||
          slot.skillId === CAT_CAFE_SKILL_ID ||
          slot.skillId === CAT_PIANO_SKILL_ID
        ) {
          continue;
        }
        if (this.isTauriFn() && !enabledMap.has(slot.skillId)) continue;
        if (!isSkillPinnedToDock(slot.skillId)) continue;
        const now = Date.now();
        let displayValue = slot.valueText;
        let displayProgress = slot.progress;
        if (slot.liveRate) {
          const live = evaluateDockLiveRate(slot.liveRate, now);
          displayValue = live.text;
          if (typeof live.progress === 'number') {
            displayProgress = live.progress;
          }
        } else if (typeof slot.countdownTo === 'number' && slot.countdownTo > 0) {
          displayValue = formatDockCountdown(Math.max(0, slot.countdownTo - now));
        }
        chips.push({
          id: slot.skillId,
          accent: slot.accent,
          valueText: displayValue,
          unitText: slot.unitText,
          badgeText: slot.badgeText,
          tooltip: slot.tooltip,
          progress: displayProgress,
          quickAction: slot.quickAction,
          onClick: () => this.openSkill(slot.skillId),
          onQuickAction: slot.quickAction ? () => void this.triggerQuickAction(slot.skillId) : undefined,
        });
      }
    }

    if (this.demoMode && this.demoExtraChips.length > 0) {
      for (const extra of this.demoExtraChips) {
        if (chips.length >= SKILL_DOCK_MAX_SLOTS) break;
        chips.push(extra);
      }
    }

    return chips.slice(0, SKILL_DOCK_MAX_SLOTS);
  }

  private updateDailyCounterFast(pulse: boolean): void {
    if (!this.dailyValueEl || !this.dailyChipEl) {
      this.render(false);
      return;
    }
    const zh = isZhLocale();
    const keysText = formatCompactCount(this.daily.totalKeys);
    const clicksText = formatCompactCount(this.daily.totalClicks);
    this.dailyValueEl.textContent = keysText;
    const clockedOut = Boolean(this.daily.clockOutAt);
    this.dailyChipEl.title = zh
      ? clockedOut
        ? `今日打字战绩 · ${keysText} 键 / ${clicksText} 点击 · 已下班 ${this.daily.clockOutAt}（点击打开）`
        : `今日打字战绩 · ${keysText} 键 / ${clicksText} 点击（点击打开战绩卡）`
      : clockedOut
        ? `Daily Typing Report · ${keysText} keys / ${clicksText} clicks · Clocked out ${this.daily.clockOutAt}`
        : `Daily Typing Report · ${keysText} keys / ${clicksText} clicks (Click to open)`;

    if (pulse) {
      this.dailyChipEl.classList.add('is-ticking');
      if (this.tickPulseTimer !== null) {
        window.clearTimeout(this.tickPulseTimer);
      }
      this.tickPulseTimer = window.setTimeout(() => {
        this.tickPulseTimer = null;
        this.dailyChipEl?.classList.remove('is-ticking');
      }, 170);
    }
  }

  public getPlacement(): SkillDockPlacement {
    return { ...this.placement };
  }

  public setPlacement(next: SkillDockPlacement): void {
    this.placement = saveSkillDockPlacement(next);
    this.applyPlacement(true);
  }

  public setPeekEdge(edge: 'none' | 'left' | 'right'): void {
    if (this.peekEdge === edge) return;
    this.peekEdge = edge;
    if (edge !== 'none' && this.dragActive) {
      this.endDragState(false);
    }
    this.applyPlacement(true);
  }

  public syncHitRect(): void {
    if (this.disposed || !this.isTauriFn()) return;
    if (!this.rootEl || this.rootEl.classList.contains('hidden')) {
      if (this.lastReportedHitRectKey !== 'none') {
        this.lastReportedHitRectKey = 'none';
        void invoke('set_skill_dock_hit_rect', { rect: null }).catch(() => {});
      }
      return;
    }
    const tray = this.rootEl.querySelector<HTMLElement>('.skill-dock-tray') ?? this.rootEl;
    const rect = tray.getBoundingClientRect();
    const winW = Math.max(1, window.innerWidth);
    const winH = Math.max(1, window.innerHeight);
    if (rect.width <= 1 || rect.height <= 1) return;
    const padX = 5;
    const padY = 4;
    const x0 = Math.max(0, Math.min(1, (rect.left - padX) / winW));
    const y0 = Math.max(0, Math.min(1, (rect.top - padY) / winH));
    const x1 = Math.max(x0, Math.min(1, (rect.right + padX) / winW));
    const y1 = Math.max(y0, Math.min(1, (rect.bottom + padY) / winH));
    const key = `${x0.toFixed(4)},${y0.toFixed(4)},${x1.toFixed(4)},${y1.toFixed(4)}`;
    if (key === this.lastReportedHitRectKey) return;
    this.lastReportedHitRectKey = key;
    void invoke('set_skill_dock_hit_rect', { rect: [x0, y0, x1, y1] }).catch(() => {});
  }

  private applyPlacement(notifyHost: boolean): void {
    if (!this.rootEl || this.disposed) return;
    const mode = this.placement.mode;
    // During screen edge-peek (no bottom keyboard visible), ride cleanly at Order 0 inside `#overhead-stack`
    // aligned to the peeking edge without mutating the user's saved placement preference.
    const mountInOverhead = (mode === 'top' || this.peekEdge !== 'none') && Boolean(this.overheadStackEl);
    const targetParent = mountInOverhead ? this.overheadStackEl : this.petStageEl;
    if (targetParent && this.rootEl.parentElement !== targetParent) {
      targetParent.appendChild(this.rootEl);
    }
    this.rootEl.dataset.placement = mountInOverhead ? 'top' : mode;
    this.rootEl.dataset.peek = this.peekEdge;
    if (mode === 'custom' && !mountInOverhead) {
      this.rootEl.style.left = `${(this.placement.rx * 100).toFixed(2)}%`;
      this.rootEl.style.top = `${(this.placement.ry * 100).toFixed(2)}%`;
    } else {
      this.rootEl.style.left = '';
      this.rootEl.style.top = '';
    }
    if (notifyHost) {
      this.onPlacementChangeFn?.();
      requestAnimationFrame(() => this.syncHitRect());
    }
  }

  private handleTrayPointerDown(ev: PointerEvent): void {
    if (ev.button !== 0 || !this.rootEl || this.disposed || this.peekEdge !== 'none') return;
    this.dragPointerId = ev.pointerId;
    this.dragStartX = ev.clientX;
    this.dragStartY = ev.clientY;
    this.dragActive = false;
    this.dragSnapTarget = null;
  }

  private handleDragPointerMove(ev: PointerEvent): void {
    if (this.dragPointerId === null || ev.pointerId !== this.dragPointerId || !this.rootEl) return;
    const dist = Math.hypot(ev.clientX - this.dragStartX, ev.clientY - this.dragStartY);
    if (!this.dragActive) {
      if (dist < 6) return;
      this.dragActive = true;
      // Mount inside `#pet-stage` during live drag so free coordinates map 1:1 to cursor
      if (this.petStageEl && this.rootEl.parentElement !== this.petStageEl) {
        this.petStageEl.appendChild(this.rootEl);
      }
      this.rootEl.classList.add('is-dragging');
      this.rootEl.dataset.placement = 'custom';
      if (this.isTauriFn()) {
        void invoke('set_skill_dock_dragging', { dragging: true }).catch(() => {});
      }
    }

    const stageRect = this.petStageEl?.getBoundingClientRect();
    const sLeft = stageRect ? stageRect.left : 0;
    const sTop = stageRect ? stageRect.top : 0;
    const sW = Math.max(40, stageRect ? stageRect.width : window.innerWidth);
    const sH = Math.max(40, stageRect ? stageRect.height : window.innerHeight);

    const rawRx = (ev.clientX - sLeft) / sW;
    const rawRy = (ev.clientY - sTop) / sH;
    const rx = Math.max(0.08, Math.min(0.92, rawRx));
    const ry = Math.max(0.06, Math.min(0.95, rawRy));
    this.dragPreviewRx = rx;
    this.dragPreviewRy = ry;

    // Magnetic snap zones: centered above cat head/ears -> 'top' (Order 0 in #overhead-stack);
    // centered under keyboard -> 'bottom'
    const centered = Math.abs(rawRx - 0.5) <= 0.30;
    let snap: 'top' | 'bottom' | null = null;
    if (centered && rawRy <= 0.24) {
      snap = 'top';
    } else if (centered && rawRy >= 0.84) {
      snap = 'bottom';
    }
    this.dragSnapTarget = snap;
    if (snap) {
      this.rootEl.dataset.snap = snap;
    } else {
      delete this.rootEl.dataset.snap;
    }

    this.rootEl.style.left = `${(rx * 100).toFixed(2)}%`;
    this.rootEl.style.top = `${(ry * 100).toFixed(2)}%`;
  }

  private handleDragPointerUp(ev: PointerEvent): void {
    if (this.dragPointerId === null || ev.pointerId !== this.dragPointerId) return;
    const wasDragging = this.dragActive;
    this.dragPointerId = null;
    if (!wasDragging) return;
    this.suppressClickUntil = performance.now() + 260;
    const nextPlacement: SkillDockPlacement =
      this.dragSnapTarget === 'top'
        ? { mode: 'top', rx: 0.5, ry: 0.12 }
        : this.dragSnapTarget === 'bottom'
          ? { mode: 'bottom', rx: 0.5, ry: 0.94 }
          : sanitizeSkillDockPlacement({
              mode: 'custom',
              rx: this.dragPreviewRx,
              ry: this.dragPreviewRy,
            });
    this.endDragState(true, nextPlacement);
  }

  private endDragState(commit: boolean, nextPlacement?: SkillDockPlacement): void {
    this.dragActive = false;
    this.dragPointerId = null;
    this.dragSnapTarget = null;
    if (this.rootEl) {
      this.rootEl.classList.remove('is-dragging');
      delete this.rootEl.dataset.snap;
    }
    if (this.isTauriFn()) {
      void invoke('set_skill_dock_dragging', { dragging: false }).catch(() => {});
    }
    if (commit && nextPlacement) {
      this.placement = saveSkillDockPlacement(nextPlacement);
      this.applyPlacement(true);
    }
  }

  private syncRustHitTest(active: boolean): void {
    if (this.lastReportedActive === active) return;
    this.lastReportedActive = active;
    this.onVisibilityChangeFn?.(active);
    if (!active) {
      this.lastReportedHitRectKey = 'none';
    }
    if (!this.isTauriFn()) return;
    void invoke('set_skill_dock_active', { active }).catch(() => {});
  }

  private pruneUninstalledCustomSlots(): void {
    if (!this.isTauriFn()) return;
    const installedIds = new Set(this.installedSkills.map((s) => s.id));
    let changed = false;
    for (const skillId of Object.keys(this.customSlots)) {
      if (!installedIds.has(skillId)) {
        this.customSlots = removeCustomSkillDockSlot(skillId);
        changed = true;
      }
    }
    if (changed) {
      this.syncCountdownTicker();
    }
  }

  private hasActiveCountdownSlots(): boolean {
    if (this.demoMode) return false;
    const enabledSet = this.isTauriFn()
      ? new Set(this.installedSkills.filter((s) => s.enabled).map((s) => s.id))
      : null;
    for (const slot of Object.values(this.customSlots)) {
      if (enabledSet && !enabledSet.has(slot.skillId)) continue;
      if (typeof slot.countdownTo === 'number' && slot.countdownTo > 0) return true;
      if (
        slot.liveRate &&
        (slot.liveRate.ratePerSec !== 0 ||
          (slot.liveRate.progressRatePerSec ?? 0) !== 0 ||
          typeof slot.liveRate.endAt === 'number')
      ) {
        return true;
      }
    }
    return false;
  }

  private syncCountdownTicker(): void {
    if (this.disposed || !this.hasActiveCountdownSlots()) {
      this.stopCountdownTicker();
      return;
    }
    if (this.countdownTimer !== null) return;
    this.countdownTimer = window.setInterval(() => {
      this.tickCountdowns();
    }, 500);
    const now = Date.now();
    for (const slot of Object.values(this.customSlots)) {
      const expiryAt =
        typeof slot.liveRate?.endAt === 'number'
          ? slot.liveRate.endAt
          : typeof slot.countdownTo === 'number' && slot.countdownTo > 0
            ? slot.countdownTo
            : undefined;
      if (expiryAt && now >= expiryAt) {
        queueMicrotask(() => this.tickCountdowns());
        break;
      }
    }
  }

  private stopCountdownTicker(): void {
    if (this.countdownTimer !== null) {
      window.clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
  }

  private settleExpiredSlot(
    initialSlot: PersistedCustomDockSlot,
    now: number,
    bubblesToEmit: Array<{ skillId: string; bubble: PersistedDockFinishBubble }>,
  ): void {
    let current: PersistedCustomDockSlot = initialSlot;
    for (let hop = 0; hop < 8; hop += 1) {
      const expiryAt =
        typeof current.liveRate?.endAt === 'number'
          ? current.liveRate.endAt
          : typeof current.countdownTo === 'number' && current.countdownTo > 0
            ? current.countdownTo
            : undefined;
      if (!expiryAt || now < expiryAt) break;

      const isFreshExpiry = now - expiryAt <= 60_000;
      if (isFreshExpiry && current.onFinishBubble && !this.suppress.privacy && !this.suppress.paused) {
        bubblesToEmit.push({ skillId: current.skillId, bubble: current.onFinishBubble });
      }

      if (current.onFinishNext) {
        const nxt = current.onFinishNext;
        const nextLiveEval = nxt.liveRate ? evaluateDockLiveRate(nxt.liveRate, now) : null;
        const promoted: PersistedCustomDockSlot = {
          skillId: current.skillId,
          accent: nxt.accent,
          valueText: nextLiveEval
            ? nextLiveEval.text
            : nxt.countdownTo
              ? formatDockCountdown(Math.max(0, nxt.countdownTo - now))
              : nxt.valueText,
          unitText: nxt.unitText,
          badgeText: nxt.badgeText,
          tooltip: nxt.tooltip,
          progress: nextLiveEval?.progress ?? nxt.progress,
          quickAction: nxt.quickAction,
          countdownTo: nxt.countdownTo,
          liveRate: nxt.liveRate,
          onFinish: nxt.onFinish,
          onFinishBubble: nxt.onFinishBubble,
          onFinishNext: nxt.onFinishNext,
          updatedAt: now,
        };
        this.customSlots = saveCustomSkillDockSlot(promoted);
        current = promoted;
        continue;
      }

      if (current.onFinish === 'keep') {
        const finalEval = current.liveRate ? evaluateDockLiveRate(current.liveRate, expiryAt) : null;
        this.customSlots = saveCustomSkillDockSlot({
          skillId: current.skillId,
          accent: current.accent,
          valueText: finalEval ? finalEval.text : '00:00',
          unitText: current.unitText,
          badgeText: current.badgeText,
          tooltip: current.tooltip,
          progress: finalEval?.progress ?? current.progress,
          quickAction: current.quickAction,
          updatedAt: now,
        });
      } else {
        this.customSlots = removeCustomSkillDockSlot(current.skillId);
      }
      break;
    }
  }

  private tickCountdowns(): void {
    if (this.disposed || this.demoMode) return;
    const now = Date.now();
    const enabledSet = this.isTauriFn()
      ? new Set(this.installedSkills.filter((s) => s.enabled).map((s) => s.id))
      : null;
    let needsRebuild = false;
    let visualChanged = false;
    const bubblesToEmit: Array<{ skillId: string; bubble: PersistedDockFinishBubble }> = [];

    for (const slot of Object.values(this.customSlots)) {
      if (enabledSet && !enabledSet.has(slot.skillId)) continue;

      if (slot.liveRate) {
        if (typeof slot.liveRate.endAt === 'number' && now >= slot.liveRate.endAt) {
          this.settleExpiredSlot(slot, now, bubblesToEmit);
          needsRebuild = true;
          continue;
        }
        const live = evaluateDockLiveRate(slot.liveRate, now);
        const valEl = this.countdownValueEls.get(slot.skillId);
        if (valEl && valEl.textContent !== live.text) {
          valEl.textContent = live.text;
          visualChanged = true;
        }
        if (typeof live.progress === 'number') {
          const progEl = this.liveProgressEls.get(slot.skillId);
          const nextWidth = `${(live.progress * 100).toFixed(1)}%`;
          if (progEl && progEl.style.width !== nextWidth) {
            progEl.style.width = nextWidth;
            visualChanged = true;
          }
        }
        continue;
      }

      if (typeof slot.countdownTo !== 'number' || slot.countdownTo <= 0) continue;

      const remainMs = slot.countdownTo - now;
      if (remainMs > 0) {
        const nextText = formatDockCountdown(remainMs);
        const valEl = this.countdownValueEls.get(slot.skillId);
        if (valEl && valEl.textContent !== nextText) {
          valEl.textContent = nextText;
          visualChanged = true;
        }
        continue;
      }

      this.settleExpiredSlot(slot, now, bubblesToEmit);
      needsRebuild = true;
    }

    if (needsRebuild) {
      this.render(true);
    } else if (visualChanged) {
      this.onCountdownVisualTickFn?.();
    }

    for (const item of bubblesToEmit) {
      this.onCountdownBubbleFn?.(item.skillId, item.bubble);
    }

    this.syncCountdownTicker();
  }

  private render(forceRebuild: boolean): void {
    if (!this.rootEl || this.disposed) return;

    const chips = this.isSuppressed() ? [] : this.buildChips();
    const shouldShow = chips.length > 0;

    if (!shouldShow) {
      this.rootEl.classList.add('hidden');
      this.countdownValueEls.clear();
      this.liveProgressEls.clear();
      this.syncRustHitTest(false);
      this.syncCountdownTicker();
      return;
    }

    this.rootEl.classList.remove('hidden');
    this.syncRustHitTest(true);

    const sig = chips
      .map(
        (c) =>
          `${c.id}|${c.accent || ''}|${c.valueText}|${c.unitText || ''}|${c.badgeText || ''}|${
            typeof c.progress === 'number' ? c.progress.toFixed(2) : ''
          }|${c.quickAction?.id || ''}:${c.quickAction?.label || ''}`,
      )
      .join('||');

    if (!forceRebuild && sig === this.lastRenderedSignature && this.dailyValueEl) {
      this.updateDailyCounterFast(false);
      this.syncCountdownTicker();
      return;
    }

    this.lastRenderedSignature = sig;
    this.dailyValueEl = null;
    this.dailyChipEl = null;
    this.countdownValueEls.clear();
    this.liveProgressEls.clear();

    const tray = document.createElement('div');
    tray.className = 'skill-dock-tray' + (chips.length > 1 ? ' is-multi' : '');
    tray.addEventListener('pointerdown', (ev) => this.handleTrayPointerDown(ev));

    chips.forEach((chip, idx) => {
      if (idx > 0) {
        const sep = document.createElement('span');
        sep.className = 'skill-dock-sep';
        sep.setAttribute('aria-hidden', 'true');
        tray.appendChild(sep);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `skill-dock-chip accent-${chip.accent || 'violet'}`;
      btn.dataset.skillId = chip.id;
      if (chip.tooltip) {
        btn.title = chip.tooltip;
        btn.setAttribute('aria-label', chip.tooltip);
      }

      const dot = document.createElement('span');
      dot.className = 'skill-dock-dot';
      dot.setAttribute('aria-hidden', 'true');
      btn.appendChild(dot);

      if (chip.iconSvg) {
        const ico = document.createElement('span');
        ico.className = 'skill-dock-ico';
        ico.setAttribute('aria-hidden', 'true');
        ico.innerHTML = chip.iconSvg;
        btn.appendChild(ico);
      }

      const val = document.createElement('span');
      val.className = 'skill-dock-val';
      val.textContent = chip.valueText;
      btn.appendChild(val);

      if (chip.unitText) {
        const unit = document.createElement('span');
        unit.className = 'skill-dock-unit';
        unit.textContent = chip.unitText;
        btn.appendChild(unit);
      }

      if (chip.badgeText) {
        const badge = document.createElement('span');
        badge.className = 'skill-dock-badge';
        badge.textContent = chip.badgeText;
        btn.appendChild(badge);
      }

      let progressEl: HTMLSpanElement | null = null;
      if (typeof chip.progress === 'number' && Number.isFinite(chip.progress)) {
        const pct = Math.max(0, Math.min(100, chip.progress * 100));
        const bar = document.createElement('span');
        bar.className = 'skill-dock-progress';
        bar.setAttribute('aria-hidden', 'true');
        bar.style.width = `${pct.toFixed(1)}%`;
        btn.appendChild(bar);
        progressEl = bar;
      }

      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (performance.now() < this.suppressClickUntil) {
          ev.preventDefault();
          return;
        }
        this.lastDomClickAt = performance.now();
        chip.onClick?.();
      });

      if (chip.id === DAILY_STATS_SKILL_ID) {
        this.dailyChipEl = btn;
        this.dailyValueEl = val;
      } else {
        const custom = this.customSlots[chip.id];
        if (
          custom &&
          ((typeof custom.countdownTo === 'number' && custom.countdownTo > 0) || Boolean(custom.liveRate))
        ) {
          this.countdownValueEls.set(chip.id, val);
          if (progressEl && custom.liveRate) {
            this.liveProgressEls.set(chip.id, progressEl);
          }
        }
      }

      tray.appendChild(btn);

      if (chip.quickAction) {
        const qbtn = document.createElement('button');
        qbtn.type = 'button';
        qbtn.className = `skill-dock-quick-btn accent-${chip.accent || 'violet'}`;
        qbtn.dataset.skillId = chip.id;
        qbtn.dataset.actionId = chip.quickAction.id;
        qbtn.textContent = chip.quickAction.label;
        const tip = chip.quickAction.tooltip || chip.quickAction.label;
        qbtn.title = tip;
        qbtn.setAttribute('aria-label', tip);
        qbtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (performance.now() < this.suppressClickUntil) {
            ev.preventDefault();
            return;
          }
          this.lastDomClickAt = performance.now();
          chip.onQuickAction?.();
        });
        tray.appendChild(qbtn);
      }
    });

    this.rootEl.textContent = '';
    this.rootEl.appendChild(tray);
    if (!this.dragActive) {
      this.applyPlacement(false);
    }
    this.syncCountdownTicker();
    this.onVisibilityChangeFn?.(true);
    requestAnimationFrame(() => this.syncHitRect());
  }
}
