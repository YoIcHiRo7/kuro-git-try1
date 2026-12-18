import { invoke } from '@tauri-apps/api/core';
import { FeatureScope } from '../core/scope';
import { STAGE_PRIORITY, type StageArbiter } from '../core/stageArbiter';
import { companionCopy, formatMonthDay } from './copy';
import type {
  CompanionBubbleSpec,
  CompanionBubbleStyle,
  CompanionDirectorTarget,
  CompanionGiftKind,
  CompanionMode,
  CompanionSceneId,
  CompanionSnapshot,
} from './types';

export interface CompanionDirectorOptions {
  bubbleEl: HTMLElement | null;
  giftEl: HTMLElement | null;
  worryBallEl: HTMLElement | null;
  arbiter: StageArbiter;
  target: CompanionDirectorTarget;
  isTauri: () => boolean;
  getCatId: () => string;
}

const BREATHING_GAP_MIN_MS = 4_000;
const BREATHING_GAP_MAX_MS = 28_000;
/** Silence proactive companion chatter for 30 min after any live MCP/Agent event (#310). */
const AGENT_ACTIVE_QUIET_WINDOW_MS = 30 * 60_000;
const FOCUS_BREAK_MS = 50 * 60 * 1000;
const FOCUS_IDLE_RESET_MS = 5 * 60 * 1000;
const LOAD_SURGE_RATIO = 1.8;
const LOAD_SURGE_MIN_KEYS = 2_500;
const LOAD_SURGE_MIN_BASELINE = 500;
const NEW_RECORD_MIN_PREV_BEST = 2_000;
const NIGHT_LAMP_DISMISSED_UNTIL_STORAGE_KEY = 'kurocat_night_lamp_dismissed_until_v1';

const GIFT_KINDS: readonly CompanionGiftKind[] = [
  'ginkgo',
  'dried_fish',
  'candy',
  'paper_star',
  'clover',
];

const GIFT_ICONS: Record<CompanionGiftKind, string> = {
  ginkgo: '🍂',
  dried_fish: '🐟',
  candy: '🍬',
  paper_star: '⭐',
  clover: '🍀',
};

function defaultSnapshot(): CompanionSnapshot {
  const now = new Date();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return {
    firstMetDate: iso,
    activeDays: 1,
    daysTogether: 1,
    hoursSinceLastActive: 0,
    hasBaseline: false,
    baselineSampleDays: 0,
    todayDate: iso,
    todayKeysSoFar: 0,
    todayClicksSoFar: 0,
    baselineKeysAtCurrentHour: 0,
    usualEndHour: null,
    bestDayKeys: 0,
    bestDayDate: null,
    prevBestDayKeys: 0,
    stayedUpLastNight: false,
    lastLateNightHour: null,
    prevLateNightDate: null,
    isAnniversaryDay: null,
    anniversaryGreetedToday: false,
    preferredPetZone: null,
    chinAnticipateUnlocked: false,
    tailGuardUnlocked: false,
    favoriteTreatFlavor: null,
    catBond: {
      chinScratches: 0,
      headPats: 0,
      noseBoops: 0,
      tailPokes: 0,
      scruffDrags: 0,
      treatsByFlavor: {},
      worryTossed: 0,
      restAccepted: 0,
    },
    dailyBubblesUsed: 0,
    lastBubbleTs: 0,
    giftCount: 0,
    recentGifts: [],
    cooldowns: {},
  };
}

export class CompanionDirector {
  private readonly scope = new FeatureScope('companion-director');
  private readonly bubbleEl: HTMLElement | null;
  private readonly giftEl: HTMLElement | null;
  private readonly worryBallEl: HTMLElement | null;
  private readonly arbiter: StageArbiter;
  private readonly target: CompanionDirectorTarget;
  private readonly isTauriFn: () => boolean;
  private readonly getCatIdFn: () => string;

  private mode: CompanionMode = 'clingy';
  private bubbleStyle: CompanionBubbleStyle = 'text';
  private nightLampEnabled = true;

  private snapshot: CompanionSnapshot = defaultSnapshot();
  private snapshotLoaded = false;
  private lastSnapshotFetchAt = 0;

  // Input rhythm tracking (zero keystroke content — only monotonic timestamps & counts)
  private lastInputAt = 0;
  private lastAgentActivityAt = 0;
  private sessionKeysSinceFetch = 0;
  private continuousFocusMs = 0;
  private lastFocusPulseAt = 0;
  private firstKeyAfterBootSeen = false;
  private reunionShyPeekPlayed = false;

  // Active UI state
  private bubbleVisible = false;
  private currentBubbleScene: CompanionSceneId | null = null;
  private bubbleDismissTimer: (() => void) | null = null;
  private pendingGift: { id: string; kind: CompanionGiftKind; note: string } | null = null;
  private giftClaiming = false;
  private worryAnimTimer: (() => void) | null = null;
  private lateNightWakeTimer: (() => void) | null = null;
  private nightLampOn = false;
  private nightLampPreviewOverride: boolean | null = null;
  private nightLampDismissedUntilTs: number | null = null;
  private hasAppliedNightLampSetting = false;

  // Per-interaction debounce so hover rubbing doesn't spam IPC every 250ms
  private lastPetRecordAt = new Map<string, number>();
  private lastNativeClickAt = 0;

  constructor(opts: CompanionDirectorOptions) {
    this.bubbleEl = opts.bubbleEl;
    this.giftEl = opts.giftEl;
    this.worryBallEl = opts.worryBallEl;
    this.arbiter = opts.arbiter;
    this.target = opts.target;
    this.isTauriFn = opts.isTauri;
    this.getCatIdFn = opts.getCatId;
    this.nightLampDismissedUntilTs = this.loadNightLampDismissedUntilTs();
  }

  public async init(): Promise<void> {
    if (this.scope.isDisposed()) return;

    // Yield immediately only for Privacy / Physical / Exclusive modes; AI (L1) & Skill (L2)
    // coexist cleanly with Companion (L3) inside the unified `#overhead-stack` (0 px² overlap).
    this.scope.add(
      this.arbiter.subscribe(() => {
        if (this.bubbleVisible) {
          const inPrivacy = this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.PRIVACY, ['companion-bubble']);
          const inExclusive = this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.EXCLUSIVE, ['companion-bubble']);
          if (inPrivacy || (inExclusive && this.currentBubbleScene !== 'worry_toss')) {
            this.hideBubble();
          }
        }
        this.syncGiftChipVisibility();
        this.syncNightLampVisual();
      }),
    );

    if (this.bubbleEl) {
      const stop = (ev: Event) => ev.stopPropagation();
      this.scope.onEvent(this.bubbleEl, 'mousedown', stop);
      this.scope.onEvent(this.bubbleEl, 'pointerdown', stop);
    }

    if (this.giftEl) {
      const stop = (ev: Event) => ev.stopPropagation();
      this.scope.onEvent(this.giftEl, 'mousedown', stop);
      this.scope.onEvent(this.giftEl, 'pointerdown', stop);
      this.scope.onEvent(this.giftEl, 'click', (ev) => {
        ev.stopPropagation();
        this.claimPendingGift();
      });
    }

    await this.refreshSnapshot(true);
    this.applySnapshotSideEffects();

    // Subtle shy curiosity glance on boot when returning after >= 72h away
    if (
      this.mode !== 'quiet' &&
      this.snapshot.hoursSinceLastActive >= 72 &&
      !this.reunionShyPeekPlayed &&
      !this.target.isNonCatBreed()
    ) {
      this.reunionShyPeekPlayed = true;
      this.scope.timeout(() => {
        if (
          !this.scope.isDisposed() &&
          this.mode !== 'quiet' &&
          this.arbiter.canAcquire(STAGE_PRIORITY.COMPANION)
        ) {
          this.target.triggerCurious(2400);
        }
      }, 1600);
    }

    // 2s cadence evaluator: checks natural breathing gaps, night lamp, and 60s snapshot refresh
    this.scope.interval(() => {
      this.tick();
    }, 2_000);
  }

  public dispose(): void {
    this.hideBubble();
    this.clearPendingGift();
    this.target.setNightLampVisual(false);
    this.scope.dispose();
  }

  public setSettings(opts: {
    mode?: string;
    bubbleStyle?: string;
    nightLamp?: boolean;
  }): void {
    if (typeof opts.mode === 'string') {
      const m = opts.mode.trim().toLowerCase();
      this.mode = m === 'quiet' || m === 'off' ? 'quiet' : 'clingy';
      if (this.mode === 'quiet') {
        this.hideBubble();
        this.clearPendingGift();
      }
    }
    this.bubbleStyle = 'text';
    if (typeof opts.nightLamp === 'boolean') {
      const changed = this.hasAppliedNightLampSetting && opts.nightLamp !== this.nightLampEnabled;
      this.nightLampEnabled = opts.nightLamp;
      this.hasAppliedNightLampSetting = true;
      if (changed) {
        this.nightLampPreviewOverride = null;
        if (opts.nightLamp) {
          // User explicitly toggled the Night Lamp setting OFF -> ON in the menu: re-enable now
          this.setNightLampDismissedUntilTs(null);
        }
      }
    }
    this.syncNightLampVisual();
  }

  public onCatChanged(): void {
    void this.refreshSnapshot(true).then(() => this.applySnapshotSideEffects());
  }

  public isBubbleVisible(): boolean {
    return this.bubbleVisible;
  }

  /**
   * Called whenever a live MCP / AI Agent status or `/ask` event arrives (#310).
   * Suppresses proactive companion chatter for `AGENT_ACTIVE_QUIET_WINDOW_MS` so casual
   * bubbles are never mistaken for AI work notifications.
   */
  public notifyAgentActivity(suppressCurrentBubble = true): void {
    this.lastAgentActivityAt = Date.now();
    if (suppressCurrentBubble && this.bubbleVisible && this.currentBubbleScene !== 'worry_toss') {
      this.hideBubble();
    }
  }

  /**
   * Unfocused native-tap fallback (mirrors OverheadSkillBubbleController.handleNativeTap)
   * so clicking `[歇一会]` / `[好呀]` / `×` or the corner gift charm works even when the
   * transparent pet window is not focused.
   */
  public handleNativeTap(clientX: number, clientY: number): boolean {
    const now = performance.now();
    if (now - this.lastNativeClickAt < 220) return false;
    const hitButton = (root: HTMLElement | null): HTMLButtonElement | null => {
      if (!root || root.classList.contains('hidden')) return null;
      if (root instanceof HTMLButtonElement) {
        const r = root.getBoundingClientRect();
        if (
          r.width > 1 &&
          r.height > 1 &&
          clientX >= r.left - 3 &&
          clientX <= r.right + 3 &&
          clientY >= r.top - 3 &&
          clientY <= r.bottom + 3
        ) {
          return root;
        }
      }
      const btns = root.querySelectorAll<HTMLButtonElement>('button');
      for (const btn of Array.from(btns)) {
        const r = btn.getBoundingClientRect();
        if (
          r.width > 1 &&
          r.height > 1 &&
          clientX >= r.left - 3 &&
          clientX <= r.right + 3 &&
          clientY >= r.top - 3 &&
          clientY <= r.bottom + 3
        ) {
          return btn;
        }
      }
      return null;
    };
    const target = hitButton(this.bubbleEl) ?? hitButton(this.giftEl);
    if (!target) return false;
    this.lastNativeClickAt = now;
    target.click();
    return true;
  }

  public getSnapshot(): CompanionSnapshot {
    return this.snapshot;
  }

  /**
   * Called on real user keyboard/mouse input (never synthetic AI auto-typing).
   */
  public notifyUserInput(kind: 'key' | 'click'): void {
    const now = Date.now();
    if (this.lastFocusPulseAt > 0) {
      const gap = now - this.lastFocusPulseAt;
      if (gap >= FOCUS_IDLE_RESET_MS) {
        this.continuousFocusMs = 0;
      } else {
        this.continuousFocusMs += gap;
      }
    }
    this.lastFocusPulseAt = now;
    this.lastInputAt = now;

    if (kind === 'key') {
      this.sessionKeysSinceFetch += 1;
      if (!this.firstKeyAfterBootSeen) {
        this.firstKeyAfterBootSeen = true;
        // Scene 4: Reunion after >= 72 hours away triggers right as the user types again!
        if (
          this.mode !== 'quiet' &&
          this.snapshotLoaded &&
          this.snapshot.hoursSinceLastActive >= 72 &&
          this.arbiter.canAcquire(STAGE_PRIORITY.COMPANION)
        ) {
          this.scope.timeout(() => {
            if (
              !this.scope.isDisposed() &&
              this.mode !== 'quiet' &&
              this.arbiter.canAcquire(STAGE_PRIORITY.COMPANION)
            ) {
              this.fireReunionScene();
            }
          }, 450);
        }
      }
    }
    this.syncNightLampVisual();
  }

  /**
   * Records a pet interaction (chin/head/nose/tail/scruff/treat) into Rust memory,
   * debouncing continuous hover rubbing to at most once every 6 seconds per zone.
   */
  public recordPetInteraction(
    kind: 'chin' | 'head' | 'nose' | 'tail' | 'scruff' | 'treat',
    detail?: string,
  ): void {
    const now = Date.now();
    if (kind !== 'treat') {
      const prev = this.lastPetRecordAt.get(kind) ?? 0;
      if (now - prev < 6_000) return;
      this.lastPetRecordAt.set(kind, now);
    }

    // Favorite treat bonus (Scene 5)
    if (
      kind === 'treat' &&
      detail &&
      this.snapshot.favoriteTreatFlavor &&
      detail.toLowerCase() === this.snapshot.favoriteTreatFlavor.toLowerCase() &&
      !this.target.isNonCatBreed()
    ) {
      this.scope.timeout(() => {
        if (
          !this.scope.isDisposed() &&
          this.arbiter.canAcquire(STAGE_PRIORITY.COMPANION) &&
          !this.target.isNonCatBreed()
        ) {
          if (Math.random() < 0.5) {
            this.target.triggerKnead();
          } else {
            this.target.triggerChinScratch(2600);
          }
          this.target.playSoftPurr(1800);
        }
      }, 650);
    }

    if (!this.isTauriFn()) return;
    void invoke<CompanionSnapshot>('companion_record_interaction', {
      catId: this.getCatIdFn(),
      kind,
      detail: detail ?? null,
    })
      .then((snap) => {
        if (snap && typeof snap === 'object') {
          this.snapshot = snap;
          this.snapshotLoaded = true;
          this.applySnapshotSideEffects();
        }
      })
      .catch(() => {});
  }

  /**
   * Scene 6a: Worry Paper Ball ("烦恼小纸团") — text is NEVER passed here or persisted anywhere.
   */
  public triggerWorryToss(): void {
    if (this.scope.isDisposed()) return;
    if (this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.PRIVACY)) return;

    this.worryAnimTimer?.();
    this.worryAnimTimer = null;

    if (this.worryBallEl) {
      this.worryBallEl.classList.remove('hidden', 'phase-toss', 'phase-fly');
      void this.worryBallEl.offsetWidth;
      this.worryBallEl.classList.add('phase-toss');
      this.target.onWorryBallVisibilityChange?.();
    }

    const canAnimateCat = !this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.EXCLUSIVE);
    // Step 1: Cat tilts head earnestly listening to the little paper ball
    if (canAnimateCat) {
      this.target.triggerCurious(1200);
    }

    // Step 2: Smack it flying off-screen!
    const t1 = this.scope.timeout(() => {
      if (this.scope.isDisposed() || this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.PRIVACY)) {
        if (this.worryBallEl) {
          this.worryBallEl.classList.add('hidden');
          this.worryBallEl.classList.remove('phase-toss', 'phase-fly');
          this.target.onWorryBallVisibilityChange?.();
        }
        return;
      }
      if (!this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.EXCLUSIVE)) {
        this.target.triggerTailPat();
      }
      this.target.playSoftPurr(1800);
      if (this.worryBallEl) {
        this.worryBallEl.classList.remove('phase-toss');
        this.worryBallEl.classList.add('phase-fly');
        this.target.onWorryBallVisibilityChange?.();
      }
      this.showBubble({
        sceneId: 'worry_toss',
        icon: '✨',
        text: companionCopy.worryTossed(),
        emojiOnly: '🗞️💨 ✨',
        ttlMs: 4200,
      });
    }, 620);

    // Step 3: Clean up paper ball DOM
    const t2 = this.scope.timeout(() => {
      if (this.worryBallEl) {
        this.worryBallEl.classList.add('hidden');
        this.worryBallEl.classList.remove('phase-toss', 'phase-fly');
        this.target.onWorryBallVisibilityChange?.();
      }
    }, 1550);

    this.worryAnimTimer = () => {
      t1();
      t2();
    };

    if (this.isTauriFn()) {
      void invoke<CompanionSnapshot>('companion_record_interaction', {
        catId: this.getCatIdFn(),
        kind: 'worry',
        detail: null,
      })
        .then((snap) => {
          if (snap) this.snapshot = snap;
        })
        .catch(() => {});
    }
  }

  /**
   * Dev/QA helper to immediately preview any scene or night lamp without waiting for real-time thresholds.
   */
  public previewScene(
    scene: CompanionSceneId | 'night_lamp' | 'gift_drop',
    anniversaryDays?: number,
  ): void {
    if (scene === 'night_lamp') {
      const next = !this.nightLampOn;
      this.nightLampPreviewOverride = next;
      if (next) this.setNightLampDismissedUntilTs(null);
      this.syncNightLampVisual();
      return;
    }
    if (scene === 'gift_drop') {
      const kind = GIFT_KINDS[Math.floor(Math.random() * GIFT_KINDS.length)];
      this.offerDeskGift(`preview:${Date.now()}`, kind, 'preview');
      return;
    }
    switch (scene) {
      case 'load_surge':
        this.fireLoadSurgeScene(true);
        break;
      case 'new_record':
        this.fireNewRecordScene(Math.max(6_420, this.getEffectiveTodayKeys()), true);
        break;
      case 'late_night':
        this.fireLateNightScene(true);
        break;
      case 'morning_after_late':
        this.fireMorningAfterLateScene(true);
        break;
      case 'focus_break':
        this.fireFocusBreakScene(true);
        break;
      case 'reunion':
        this.fireReunionScene(true);
        break;
      case 'anniversary':
        this.fireAnniversaryScene(anniversaryDays ?? this.snapshot.isAnniversaryDay ?? 30, true);
        break;
      case 'worry_toss':
        this.triggerWorryToss();
        break;
      default:
        break;
    }
  }

  private async refreshSnapshot(force = false): Promise<void> {
    if (!this.isTauriFn()) return;
    const now = Date.now();
    if (!force && now - this.lastSnapshotFetchAt < 45_000) return;
    this.lastSnapshotFetchAt = now;
    try {
      const snap = await invoke<CompanionSnapshot>('companion_get_snapshot', {
        catId: this.getCatIdFn(),
      });
      if (snap && typeof snap === 'object') {
        this.snapshot = snap;
        this.snapshotLoaded = true;
        this.sessionKeysSinceFetch = 0;
        this.applySnapshotSideEffects();
      }
    } catch {
      // ignore transient IPC errors
    }
  }

  private applySnapshotSideEffects(): void {
    // Scene 5: Petting habit evolution (runs even in quiet mode — pure silent body language!)
    this.target.setPetHabits({
      chinAnticipate: Boolean(this.snapshot.chinAnticipateUnlocked),
      tailGuard: Boolean(this.snapshot.tailGuardUnlocked),
    });

    this.syncNightLampVisual();
  }

  public setNightLampPreview(on: boolean | null): void {
    this.nightLampPreviewOverride = on;
    if (on === true) {
      this.setNightLampDismissedUntilTs(null);
    }
    this.syncNightLampVisual();
  }

  /**
   * User clicked the desk lamp (or its hover close pill) to turn it off.
   * Persists the dismiss timestamp until the next day's 18:00 (00:00–05:59 stays off until that day's 18:00;
   * 06:00–23:59 stays off until tomorrow 18:00), surviving drags, settings updates, reloads, and app restarts.
   */
  public dismissNightLampForEvening(now = new Date()): void {
    this.nightLampPreviewOverride = null;
    this.setNightLampDismissedUntilTs(this.computeNextLampReopenTs(now));
    this.syncNightLampVisual();
  }

  public isNightLampOn(): boolean {
    return this.nightLampOn;
  }

  public getNightLampDismissedUntilTs(): number | null {
    return this.nightLampDismissedUntilTs;
  }

  private computeNextLampReopenTs(now = new Date()): number {
    const next = new Date(now.getTime());
    // If dismissing during late night (00:00–05:59), the next evening starts at 18:00 today;
    // otherwise (18:00–23:59 or daytime preview), the next evening starts at 18:00 tomorrow.
    if (next.getHours() >= 6) {
      next.setDate(next.getDate() + 1);
    }
    next.setHours(18, 0, 0, 0);
    return next.getTime();
  }

  private loadNightLampDismissedUntilTs(): number | null {
    try {
      const raw = window.localStorage.getItem(NIGHT_LAMP_DISMISSED_UNTIL_STORAGE_KEY);
      if (!raw) return null;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= Date.now()) {
        window.localStorage.removeItem(NIGHT_LAMP_DISMISSED_UNTIL_STORAGE_KEY);
        return null;
      }
      // Sanity cap: never lock out more than 48h (protects against clock jumps)
      if (parsed > Date.now() + 48 * 3600 * 1000) {
        window.localStorage.removeItem(NIGHT_LAMP_DISMISSED_UNTIL_STORAGE_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  private setNightLampDismissedUntilTs(ts: number | null): void {
    this.nightLampDismissedUntilTs = ts;
    try {
      if (ts !== null && Number.isFinite(ts)) {
        window.localStorage.setItem(NIGHT_LAMP_DISMISSED_UNTIL_STORAGE_KEY, String(Math.round(ts)));
      } else {
        window.localStorage.removeItem(NIGHT_LAMP_DISMISSED_UNTIL_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }

  private syncNightLampVisual(): void {
    const now = new Date();
    const nowMs = now.getTime();
    const hour = now.getHours();
    // Default evening cozy lamp window: automatically opens after 18:00 (6:00 PM) through 05:59
    const isEveningWindow = hour >= 18 || hour < 6;
    if (this.nightLampDismissedUntilTs !== null && nowMs >= this.nightLampDismissedUntilTs) {
      this.setNightLampDismissedUntilTs(null);
    }
    const dismissedUntilNext18 =
      this.nightLampDismissedUntilTs !== null && nowMs < this.nightLampDismissedUntilTs;
    const blocked = this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.EXCLUSIVE);
    const wantLamp =
      this.nightLampPreviewOverride !== null
        ? this.nightLampPreviewOverride && !blocked
        : this.mode !== 'quiet' &&
          this.nightLampEnabled &&
          isEveningWindow &&
          !dismissedUntilNext18 &&
          !blocked;

    if (wantLamp !== this.nightLampOn) {
      this.nightLampOn = wantLamp;
      this.target.setNightLampVisual(wantLamp);
    }
  }

  private getEffectiveTodayKeys(): number {
    return this.snapshot.todayKeysSoFar + this.sessionKeysSinceFetch;
  }

  private dailyBubbleCap(): number {
    return this.mode === 'quiet' ? 0 : 4;
  }

  private minBubbleGapSecs(): number {
    return 25 * 60;
  }

  private isCooldownClear(sceneId: string, cooldownSecs: number): boolean {
    const lastTs = this.snapshot.cooldowns?.[sceneId] ?? 0;
    if (!lastTs) return true;
    const nowSecs = Math.floor(Date.now() / 1000);
    return nowSecs - lastTs >= cooldownSecs;
  }

  private hasBubbleBudget(): boolean {
    const cap = this.dailyBubbleCap();
    if (cap <= 0) return false;
    if (this.snapshot.dailyBubblesUsed >= cap) return false;
    const nowSecs = Math.floor(Date.now() / 1000);
    if (this.snapshot.lastBubbleTs > 0 && nowSecs - this.snapshot.lastBubbleTs < this.minBubbleGapSecs()) {
      return false;
    }
    return true;
  }

  private tick(): void {
    if (this.scope.isDisposed()) return;
    this.syncNightLampVisual();

    // Periodically pull fresh snapshot (every 60s)
    if (Date.now() - this.lastSnapshotFetchAt >= 60_000) {
      void this.refreshSnapshot(false);
    }

    if (this.mode === 'quiet' || !this.snapshotLoaded || this.bubbleVisible) return;
    // Stay politely silent during active MCP/Agent work sessions so companion bubbles are
    // never confused with AI work status prompts (#310).
    if (
      this.lastAgentActivityAt > 0 &&
      Date.now() - this.lastAgentActivityAt < AGENT_ACTIVE_QUIET_WINDOW_MS
    ) {
      return;
    }
    // Proactive auto-triggers politely wait while Privacy/Exclusive/AI/Skill bubbles are active
    // (avoiding semantic double-nagging with Skill reminders like hydration or workday alerts).
    if (
      !this.arbiter.canAcquire(STAGE_PRIORITY.COMPANION) ||
      this.arbiter.isClaimActive('skill-bubble')
    ) {
      return;
    }

    // Only fire proactive scenes in a natural breathing gap after real input!
    if (this.lastInputAt <= 0) return;
    const idleMs = Date.now() - this.lastInputAt;
    if (idleMs < BREATHING_GAP_MIN_MS || idleMs > BREATHING_GAP_MAX_MS) return;

    const now = new Date();
    const hour = now.getHours();
    const minute = now.getMinutes();

    // Priority 1: Anniversary milestone greeting (special day — bypasses normal daily cap once)
    if (
      this.snapshot.isAnniversaryDay !== null &&
      !this.snapshot.anniversaryGreetedToday &&
      this.isCooldownClear('anniversary', 20 * 3600)
    ) {
      this.fireAnniversaryScene(this.snapshot.isAnniversaryDay, false);
      return;
    }

    // Priority 2: Morning-after late night yawn closure (06:00–12:59)
    if (
      this.snapshot.stayedUpLastNight &&
      hour >= 6 &&
      hour <= 12 &&
      this.isCooldownClear('morning_after_late', 16 * 3600)
    ) {
      this.fireMorningAfterLateScene(false);
      return;
    }

    if (!this.hasBubbleBudget()) return;

    // Priority 3: Late-night stubborn solidarity (>= 23:30 and past usual stop time + 1.5h, or 01:00–04:59)
    const isPastUsualEnd =
      this.snapshot.usualEndHour !== null
        ? hour >= 23
          ? hour * 60 + minute >= Math.max(23 * 60 + 30, (this.snapshot.usualEndHour + 1) * 60 + 30)
          : hour <= 4
        : (hour === 23 && minute >= 30) || (hour >= 0 && hour <= 4);
    if (
      ((hour === 23 && minute >= 30) || (hour >= 0 && hour <= 4)) &&
      isPastUsualEnd &&
      this.isCooldownClear('late_night', 12 * 3600)
    ) {
      this.fireLateNightScene(false);
      return;
    }

    // Priority 4: Personal daily load surge (>= 1.8x 14-day median at current hour)
    const todayKeys = this.getEffectiveTodayKeys();
    if (
      this.snapshot.hasBaseline &&
      this.snapshot.baselineKeysAtCurrentHour >= LOAD_SURGE_MIN_BASELINE &&
      todayKeys >= Math.max(LOAD_SURGE_MIN_KEYS, Math.round(this.snapshot.baselineKeysAtCurrentHour * LOAD_SURGE_RATIO)) &&
      this.isCooldownClear('load_surge', 20 * 3600)
    ) {
      this.fireLoadSurgeScene(false);
      return;
    }

    // Priority 5: New personal daily typing record (strictly compared against prior days' best)
    const prevBest = this.snapshot.prevBestDayKeys ?? 0;
    if (
      this.snapshot.hasBaseline &&
      prevBest >= NEW_RECORD_MIN_PREV_BEST &&
      todayKeys > prevBest &&
      this.isCooldownClear('new_record', 20 * 3600)
    ) {
      this.fireNewRecordScene(todayKeys, false);
      return;
    }

    // Priority 6: Proxy care stretch / drink water after 50 minutes of continuous focus
    if (
      this.continuousFocusMs >= FOCUS_BREAK_MS &&
      this.isCooldownClear('focus_break', 4 * 3600)
    ) {
      this.fireFocusBreakScene(false);
    }
  }

  private fireLoadSurgeScene(isPreview: boolean): void {
    this.target.triggerCurious(2400);
    this.target.playSoftPurr(1800);
    this.showBubble({
      sceneId: 'load_surge',
      icon: '☕',
      text: companionCopy.loadSurge(),
      emojiOnly: '☕ 💛',
      ttlMs: 9000,
      action: {
        label: companionCopy.loadSurgeBtn(),
        onClick: () => {
          this.hideBubble();
          this.continuousFocusMs = 0;
          this.target.triggerStretch();
          this.target.playSoftPurr(2000);
          this.recordRestAccepted();
        },
      },
    });
    if (!isPreview) {
      this.persistTrigger('load_surge', true, null, '今日负荷暴涨关怀');
      this.maybeOfferGiftForToday('candy', '高负荷日小糖果');
    }
  }

  private fireNewRecordScene(todayKeys: number, isPreview: boolean): void {
    this.target.triggerCheer();
    this.target.playSoftPurr(1800);
    this.showBubble({
      sceneId: 'new_record',
      icon: '✨',
      text: companionCopy.newRecord(todayKeys),
      emojiOnly: '✨ 🐾',
      ttlMs: 7500,
    });
    if (!isPreview) {
      this.persistTrigger('new_record', true, null, `单日敲击新纪录 ${todayKeys}`);
      this.maybeOfferGiftForToday('paper_star', `新纪录 ${todayKeys} 次`);
    }
  }

  private fireLateNightScene(isPreview: boolean): void {
    this.lateNightWakeTimer?.();
    this.lateNightWakeTimer = null;

    // 1) Cat nods off drowsily...
    this.target.triggerDoze();
    // 2) ...then shakes itself awake stubbornly to stay with you!
    this.lateNightWakeTimer = this.scope.timeout(() => {
      if (
        this.scope.isDisposed() ||
        (!isPreview && this.mode === 'quiet') ||
        this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.EXCLUSIVE, ['companion-bubble'])
      ) {
        return;
      }
      this.target.triggerWake();
      this.target.playSoftPurr(1600);

      let text = companionCopy.lateNight();
      if (this.snapshot.prevLateNightDate && Math.random() < 0.35) {
        const md = formatMonthDay(this.snapshot.prevLateNightDate);
        if (md) {
          text = companionCopy.lateNightRecall(md.month, md.day);
        }
      }

      this.showBubble({
        sceneId: 'late_night',
        icon: '🌙',
        text,
        emojiOnly: '🌙 💤 🐾',
        ttlMs: 8500,
      });
    }, 1550);

    if (!isPreview) {
      const hour = new Date().getHours();
      this.persistTrigger('late_night', true, hour, `深夜陪熬 (${hour}:00)`);
    }
  }

  private fireMorningAfterLateScene(isPreview: boolean): void {
    this.target.triggerYawn();
    this.showBubble({
      sceneId: 'morning_after_late',
      icon: '☀️',
      text: companionCopy.morningAfterLate(),
      emojiOnly: '🥱 ☀️',
      ttlMs: 7500,
    });
    if (!isPreview) {
      this.persistTrigger('morning_after_late', true, null, null);
    }
  }

  private fireFocusBreakScene(isPreview: boolean): void {
    const useWater = Math.random() < 0.5;
    if (useWater) {
      this.target.triggerGroom();
    } else {
      this.target.triggerStretch();
    }
    this.showBubble({
      sceneId: 'focus_break',
      icon: useWater ? '💧' : '🌿',
      text: useWater ? companionCopy.focusWater() : companionCopy.focusStretch(),
      emojiOnly: useWater ? '💧 💛' : '🌿 💛',
      ttlMs: 8500,
      action: {
        label: companionCopy.focusOkBtn(),
        onClick: () => {
          this.hideBubble();
          this.continuousFocusMs = 0;
          this.target.triggerSlowBlink();
          this.target.playSoftPurr(1800);
          this.recordRestAccepted();
        },
      },
    });
    if (!isPreview) {
      this.continuousFocusMs = 0;
      this.persistTrigger('focus_break', true, null, null);
      if (Math.random() < 0.35) {
        const kind = GIFT_KINDS[Math.floor(Math.random() * GIFT_KINDS.length)];
        this.maybeOfferGiftForToday(kind, '专注后的小礼物');
      }
    }
  }

  private fireReunionScene(isPreview = false): void {
    this.target.triggerWave();
    this.target.playSoftPurr(2200);
    const longAway = this.snapshot.hoursSinceLastActive >= 168;
    this.showBubble({
      sceneId: 'reunion',
      icon: '💛',
      text: longAway ? companionCopy.reunionLong() : companionCopy.reunionShort(),
      emojiOnly: '💛 ✨',
      ttlMs: 8000,
    });
    if (!isPreview) {
      this.persistTrigger('reunion', false, null, '久别重逢');
    }
  }

  private fireAnniversaryScene(days: number, isPreview: boolean): void {
    const isRomantic = days === 52 || days === 520 || days === 521;
    const isYearly = days >= 365 && days % 365 === 0;
    const isMajorHundred = days >= 100 && days % 100 === 0;

    if (isRomantic) {
      // Affectionate feline slow-blink + purr for 52.1 / 520 / 521!
      this.target.triggerSlowBlink();
      this.target.playSoftPurr(2200);
    } else if (isYearly || isMajorHundred) {
      // Joyful two-paw raised cheer + golden sparkles for 100d / 1y / 2y / 1000d!
      this.target.triggerCheer();
      this.target.playSoftPurr(2000);
    } else if (days === 90 || days === 180) {
      // Warm nuzzle / chin-tilt bliss for seasonal & half-year milestones!
      this.target.triggerChinScratch(2800);
      this.target.playSoftPurr(2000);
    } else {
      // Friendly raised-paw wave for 7d / 30d / 60d!
      this.target.triggerWave();
      this.target.playSoftPurr(1800);
    }

    const icon = isRomantic ? '💛' : isYearly || days === 1000 ? '👑' : '🎂';
    const emojiOnly = isRomantic ? '💛 👑' : isYearly || days === 1000 ? '👑 ✨' : '🎂 👑';
    const label = isYearly
      ? `相伴 ${Math.round(days / 365)} 周年`
      : days === 52
        ? '相伴 52.1 天'
        : `相伴第 ${days} 天`;
    this.showBubble({
      sceneId: 'anniversary',
      icon,
      text: companionCopy.anniversary(days),
      emojiOnly,
      ttlMs: 9000,
    });
    if (!isPreview) {
      this.persistTrigger('anniversary', false, null, label);
      this.offerDeskGift(`anniversary:${days}`, 'dried_fish', `${label}纪念`);
    }
  }

  private recordRestAccepted(): void {
    if (!this.isTauriFn()) return;
    void invoke<CompanionSnapshot>('companion_record_interaction', {
      catId: this.getCatIdFn(),
      kind: 'rest_accept',
      detail: null,
    })
      .then((snap) => {
        if (snap) this.snapshot = snap;
      })
      .catch(() => {});
  }

  private persistTrigger(
    sceneId: string,
    countsAsBubble: boolean,
    lateNightHour: number | null,
    milestoneNote: string | null,
  ): void {
    if (!this.isTauriFn()) return;
    void invoke<CompanionSnapshot>('companion_record_trigger', {
      catId: this.getCatIdFn(),
      sceneId,
      countsAsBubble,
      lateNightHour,
      milestoneNote,
    })
      .then((snap) => {
        if (snap) {
          this.snapshot = snap;
          this.applySnapshotSideEffects();
        }
      })
      .catch(() => {});
  }

  private maybeOfferGiftForToday(kind: CompanionGiftKind, note: string): void {
    const giftId = `daily:${this.snapshot.todayDate}:${kind}`;
    if (this.snapshot.recentGifts.some((g) => g.date === this.snapshot.todayDate)) {
      return;
    }
    this.offerDeskGift(giftId, kind, note);
  }

  private syncGiftChipVisibility(): void {
    if (!this.giftEl || this.giftClaiming) return;
    const blocked =
      this.mode === 'quiet' ||
      !this.pendingGift ||
      this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.EXCLUSIVE);
    const wasHidden = this.giftEl.classList.contains('hidden');
    if (blocked) {
      if (!wasHidden) {
        this.giftEl.classList.add('hidden');
        this.target.onGiftVisibilityChange?.();
      }
    } else if (wasHidden) {
      this.giftEl.classList.remove('hidden', 'claimed');
      this.target.onGiftVisibilityChange?.();
    }
  }

  private offerDeskGift(id: string, kind: CompanionGiftKind, note: string): void {
    if (!this.giftEl || this.mode === 'quiet') return;
    this.pendingGift = { id, kind, note };
    this.giftClaiming = false;
    this.giftEl.textContent = GIFT_ICONS[kind] ?? '🍀';
    this.giftEl.title = companionCopy.giftTooltip(kind);
    this.giftEl.setAttribute('aria-label', companionCopy.giftTooltip(kind));
    if (this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.EXCLUSIVE)) {
      this.giftEl.classList.add('hidden');
    } else {
      this.giftEl.classList.remove('hidden', 'claimed');
    }
    this.target.onGiftVisibilityChange?.();
  }

  private claimPendingGift(): void {
    const gift = this.pendingGift;
    if (!gift) return;
    this.pendingGift = null;
    if (this.giftEl) {
      this.giftClaiming = true;
      this.giftEl.classList.add('claimed');
      this.scope.timeout(() => {
        this.giftClaiming = false;
        this.giftEl?.classList.add('hidden');
        this.giftEl?.classList.remove('claimed');
        this.target.onGiftVisibilityChange?.();
      }, 360);
    }
    this.target.triggerWave();
    this.target.playSoftPurr(1600);

    if (this.isTauriFn() && !gift.id.startsWith('preview:')) {
      void invoke<CompanionSnapshot>('companion_claim_gift', {
        catId: this.getCatIdFn(),
        giftId: gift.id,
        kind: gift.kind,
        note: gift.note,
      })
        .then((snap) => {
          if (snap) {
            this.snapshot = snap;
            this.showBubble({
              sceneId: 'gift_claimed',
              icon: GIFT_ICONS[gift.kind] ?? '🎁',
              text: companionCopy.giftClaimed(snap.giftCount),
              emojiOnly: `${GIFT_ICONS[gift.kind] ?? '🎁'} ✨`,
              ttlMs: 3600,
            });
          }
        })
        .catch(() => {});
    } else {
      this.showBubble({
        sceneId: 'gift_claimed',
        icon: GIFT_ICONS[gift.kind] ?? '🎁',
        text: companionCopy.giftClaimed(this.snapshot.giftCount + 1),
        emojiOnly: `${GIFT_ICONS[gift.kind] ?? '🎁'} ✨`,
        ttlMs: 3600,
      });
    }
  }

  private clearPendingGift(): void {
    this.pendingGift = null;
    this.giftClaiming = false;
    if (this.giftEl) {
      const wasVisible = !this.giftEl.classList.contains('hidden');
      this.giftEl.classList.add('hidden');
      this.giftEl.classList.remove('claimed');
      if (wasVisible) {
        this.target.onGiftVisibilityChange?.();
      }
    }
  }

  private showBubble(spec: CompanionBubbleSpec): void {
    if (!this.bubbleEl) return;
    if (this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.PRIVACY, ['companion-bubble'])) {
      return;
    }
    if (
      spec.sceneId !== 'worry_toss' &&
      this.arbiter.hasClaimAtOrAbove(STAGE_PRIORITY.EXCLUSIVE, ['companion-bubble'])
    ) {
      return;
    }

    this.bubbleDismissTimer?.();
    this.bubbleDismissTimer = null;

    this.bubbleEl.innerHTML = '';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'companion-bubble-icon';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.textContent = spec.icon;
    this.bubbleEl.appendChild(iconSpan);

    const textSpan = document.createElement('span');
    textSpan.className = 'companion-bubble-text';
    textSpan.textContent = spec.text;
    this.bubbleEl.appendChild(textSpan);

    if (spec.action) {
      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'companion-bubble-action';
      actionBtn.textContent = spec.action.label;
      actionBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        spec.action?.onClick();
      });
      this.bubbleEl.appendChild(actionBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'companion-bubble-close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      this.hideBubble();
    });
    this.bubbleEl.appendChild(closeBtn);

    this.bubbleEl.dataset.scene = spec.sceneId;
    this.bubbleEl.classList.remove('hidden');
    this.bubbleVisible = true;
    this.currentBubbleScene = spec.sceneId;
    this.arbiter.setClaim('companion-bubble', STAGE_PRIORITY.COMPANION, true);
    this.target.onBubbleVisibilityChange();

    this.bubbleDismissTimer = this.scope.timeout(() => {
      this.hideBubble();
    }, spec.ttlMs);
  }

  public hideBubble(): void {
    this.bubbleDismissTimer?.();
    this.bubbleDismissTimer = null;
    if (!this.bubbleVisible && (!this.bubbleEl || this.bubbleEl.classList.contains('hidden'))) {
      return;
    }
    this.bubbleVisible = false;
    this.currentBubbleScene = null;
    this.bubbleEl?.classList.add('hidden');
    this.arbiter.setClaim('companion-bubble', STAGE_PRIORITY.COMPANION, false);
    this.target.onBubbleVisibilityChange();
  }
}
