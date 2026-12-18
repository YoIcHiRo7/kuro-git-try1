import { t } from './i18n';

export interface AskPromptEvent {
  id: number;
  question: string;
  detail?: string;
  source?: string;
  options: [string, string];
  primaryIndex: number;
  timeoutMs: number;
  queueRemaining: number;
  createdAt: number;
}

export interface AskCancelEvent {
  id: number;
  reason: string;
}

export interface AskBubbleCallbacks {
  onAnswer: (id: number, index: 0 | 1) => Promise<void> | void;
  onVisibilityChange: () => void;
  onReaction?: (kind: 'show' | 'allow' | 'deny' | 'timeout') => void;
}

interface ActiveAskState {
  prompt: AskPromptEvent;
  startedAtMs: number;
  deadlineMs: number;
  submitting: boolean;
}

/**
 * Interactive desktop confirmation bubble for loopback `POST /ask` & `--hook --ask` (#272).
 * - Strictly textContent-only (zero innerHTML) to prevent XSS from untrusted tool arguments.
 * - Pure mouse click (never installs global Enter/Esc hooks that could submit user's terminal).
 * - Privacy-aware: hides automatically while a password field is focused and resumes afterward.
 */
export class AskBubbleController {
  private readonly host: HTMLElement;
  private readonly cb: AskBubbleCallbacks;
  private active: ActiveAskState | null = null;
  private privacyHidden = false;
  private tickTimer: number | null = null;
  private toastTimer: number | null = null;
  private toastText: string | null = null;
  private toastTone: 'allow' | 'deny' | 'timeout' = 'allow';

  // Cached live DOM nodes for smooth 200ms progress bar updates without layout thrash
  private barFillEl: HTMLDivElement | null = null;
  private secsEl: HTMLSpanElement | null = null;
  private queueBadgeEl: HTMLSpanElement | null = null;

  constructor(host: HTMLElement, cb: AskBubbleCallbacks) {
    this.host = host;
    this.cb = cb;

    // Prevent clicks/presses inside the confirmation card from initiating pet window drag
    const stopProp = (ev: Event) => ev.stopPropagation();
    this.host.addEventListener('mousedown', stopProp);
    this.host.addEventListener('pointerdown', stopProp);
    this.host.addEventListener('contextmenu', stopProp);
  }

  public isVisible(): boolean {
    return Boolean((this.active && !this.privacyHidden) || (this.toastText && !this.privacyHidden));
  }

  public isPromptOpen(): boolean {
    return Boolean(this.active && !this.privacyHidden);
  }

  public show(prompt: AskPromptEvent): void {
    // If same prompt ID is already displayed, only refresh the queue counter without resetting timer!
    if (this.active && this.active.prompt.id === prompt.id) {
      this.active.prompt = {
        ...this.active.prompt,
        queueRemaining: Math.max(0, Number(prompt.queueRemaining) || 0),
      };
      this.updateQueueBadge();
      return;
    }

    this.clearToastTimer();
    this.toastText = null;

    const now = Date.now();
    const timeoutMs = Math.max(5000, Math.min(300000, Number(prompt.timeoutMs) || 60000));
    this.active = {
      prompt: {
        ...prompt,
        timeoutMs,
        queueRemaining: Math.max(0, Number(prompt.queueRemaining) || 0),
      },
      startedAtMs: now,
      deadlineMs: now + timeoutMs,
      submitting: false,
    };

    this.render();
    this.startTicker();
    if (!this.privacyHidden) {
      this.cb.onReaction?.('show');
    }
    this.cb.onVisibilityChange();
  }

  public cancel(ev: AskCancelEvent): void {
    if (!this.active || this.active.prompt.id !== ev.id) return;
    this.stopTicker();
    this.active = null;
    if (ev.reason === 'timeout' && !this.privacyHidden) {
      this.cb.onReaction?.('timeout');
      this.showTransientFeedback(t('ask.timed_out'), 'timeout');
    } else {
      this.render();
      this.cb.onVisibilityChange();
    }
  }

  public clear(): void {
    this.stopTicker();
    this.clearToastTimer();
    const hadAny = Boolean(this.active || this.toastText);
    this.active = null;
    this.toastText = null;
    this.render();
    if (hadAny) {
      this.cb.onVisibilityChange();
    }
  }

  public setPrivacyMode(active: boolean): void {
    const next = Boolean(active);
    if (this.privacyHidden === next) return;
    this.privacyHidden = next;
    this.render();
    this.cb.onVisibilityChange();
  }

  public refreshLocale(): void {
    if (this.active || this.toastText) {
      this.render();
      this.cb.onVisibilityChange();
    }
  }

  private handleChoose(index: 0 | 1): void {
    const cur = this.active;
    if (!cur || cur.submitting) return;
    cur.submitting = true;
    const prompt = cur.prompt;
    const isPrimary = index === (prompt.primaryIndex === 0 ? 0 : 1);
    const chosenLabel = prompt.options[index] || (isPrimary ? t('ask.allow_default') : t('ask.deny_default'));

    this.stopTicker();
    this.active = null;
    void Promise.resolve(this.cb.onAnswer(prompt.id, index)).catch(() => {});

    this.cb.onReaction?.(isPrimary ? 'allow' : 'deny');
    const feedbackText = isPrimary
      ? t('ask.feedback_allowed', { answer: chosenLabel })
      : t('ask.feedback_denied', { answer: chosenLabel });
    this.showTransientFeedback(feedbackText, isPrimary ? 'allow' : 'deny');
  }

  private showTransientFeedback(text: string, tone: 'allow' | 'deny' | 'timeout'): void {
    this.clearToastTimer();
    this.toastText = text;
    this.toastTone = tone;
    this.render();
    this.cb.onVisibilityChange();
    this.toastTimer = window.setTimeout(() => {
      this.toastTimer = null;
      this.toastText = null;
      if (!this.active) {
        this.render();
        this.cb.onVisibilityChange();
      }
    }, 1350);
  }

  private startTicker(): void {
    this.stopTicker();
    this.updateCountdownUi();
    this.tickTimer = window.setInterval(() => {
      if (!this.active) {
        this.stopTicker();
        return;
      }
      this.updateCountdownUi();
    }, 200);
  }

  private stopTicker(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private clearToastTimer(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
  }

  private updateQueueBadge(): void {
    if (!this.queueBadgeEl || !this.active) return;
    const rem = this.active.prompt.queueRemaining;
    if (rem > 0) {
      this.queueBadgeEl.textContent = t('ask.queue_badge', { count: rem });
      this.queueBadgeEl.classList.remove('hidden');
    } else {
      this.queueBadgeEl.classList.add('hidden');
    }
  }

  private updateCountdownUi(): void {
    const cur = this.active;
    if (!cur) return;
    const total = Math.max(1000, cur.deadlineMs - cur.startedAtMs);
    const remainMs = Math.max(0, cur.deadlineMs - Date.now());
    const pct = Math.max(0, Math.min(100, (remainMs / total) * 100));
    if (this.barFillEl) {
      this.barFillEl.style.width = `${pct.toFixed(1)}%`;
    }
    if (this.secsEl) {
      this.secsEl.textContent = `${Math.ceil(remainMs / 1000)}s`;
    }
  }

  private render(): void {
    this.barFillEl = null;
    this.secsEl = null;
    this.queueBadgeEl = null;

    if (this.privacyHidden || (!this.active && !this.toastText)) {
      this.host.classList.add('hidden');
      this.host.classList.remove('is-toast');
      this.host.textContent = '';
      return;
    }

    // Transient result pill after clicking Allow/Deny or timing out
    if (!this.active && this.toastText) {
      this.host.classList.remove('hidden');
      this.host.classList.add('is-toast');
      const pill = document.createElement('div');
      pill.className = `ask-result-pill tone-${this.toastTone}`;
      pill.textContent = this.toastText;
      this.host.textContent = '';
      this.host.appendChild(pill);
      return;
    }

    const cur = this.active!;
    const p = cur.prompt;
    const primaryIdx: 0 | 1 = p.primaryIndex === 0 ? 0 : 1;

    this.host.classList.remove('hidden', 'is-toast');

    const card = document.createElement('div');
    card.className = 'ask-card';

    // Header: live lime dot + source + optional "+N queued" badge
    const head = document.createElement('div');
    head.className = 'ask-head';

    const srcWrap = document.createElement('span');
    srcWrap.className = 'ask-source';
    const dot = document.createElement('span');
    dot.className = 'ask-dot';
    dot.setAttribute('aria-hidden', 'true');
    const srcText = document.createElement('span');
    srcText.className = 'ask-source-text';
    srcText.textContent = p.source || t('ask.default_source');
    srcWrap.append(dot, srcText);

    const queueBadge = document.createElement('span');
    queueBadge.className = 'ask-queue-badge hidden';
    this.queueBadgeEl = queueBadge;
    head.append(srcWrap, queueBadge);
    card.appendChild(head);

    // Question text
    const qEl = document.createElement('div');
    qEl.className = 'ask-question';
    qEl.textContent = p.question;
    card.appendChild(qEl);

    // Optional monospace command / detail preview
    if (p.detail) {
      const detailEl = document.createElement('div');
      detailEl.className = 'ask-detail';
      detailEl.textContent = p.detail;
      detailEl.title = p.detail;
      card.appendChild(detailEl);
    }

    // Dual action buttons (left: options[0], right: options[1])
    const actions = document.createElement('div');
    actions.className = 'ask-actions';
    for (const idx of [0, 1] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = idx === primaryIdx ? 'ask-btn is-primary' : 'ask-btn is-secondary';
      btn.textContent = p.options[idx];
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.handleChoose(idx);
      });
      actions.appendChild(btn);
    }
    card.appendChild(actions);

    // Timeout bar + fail-safe note
    const track = document.createElement('div');
    track.className = 'ask-timer-track';
    const fill = document.createElement('div');
    fill.className = 'ask-timer-fill';
    this.barFillEl = fill;
    track.appendChild(fill);
    card.appendChild(track);

    const foot = document.createElement('div');
    foot.className = 'ask-foot';
    const hint = document.createElement('span');
    hint.className = 'ask-foot-hint';
    hint.textContent = t('ask.timeout_safe_hint');
    const secs = document.createElement('span');
    secs.className = 'ask-foot-secs';
    this.secsEl = secs;
    foot.append(hint, secs);
    card.appendChild(foot);

    this.host.textContent = '';
    this.host.appendChild(card);
    this.updateQueueBadge();
    this.updateCountdownUi();
  }
}
