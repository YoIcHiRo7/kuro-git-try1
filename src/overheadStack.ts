import { invoke } from '@tauri-apps/api/core';
import { getActiveLocale } from './i18n';

export type SkillBubbleAccent = 'violet' | 'sky' | 'amber' | 'lime' | 'rose';

export interface SkillTransientBubbleInput {
  /** Deduplication key (e.g. `workday:daily-typing-report` or `skill:<id>`). Same key updates in place. */
  id?: string;
  skillId?: string;
  icon?: string;
  title: string;
  sub?: string;
  accent?: SkillBubbleAccent;
  actionLabel?: string;
  ttlMs?: number;
  /** Keep visible until dismissed or action clicked (useful for dev preview or critical reminders). */
  sticky?: boolean;
  onAction?: () => void;
}

export interface SkillHudBroadcastMessage {
  type:
    | 'dock-set'
    | 'dock-clear'
    | 'dock-action'
    | 'bubble-show'
    | 'bubble-dismiss'
    | 'pet-react'
    | 'pet-sfx';
  skillId: string;
  payload?: Record<string, unknown>;
}

export const SKILL_HUD_CHANNEL_NAME = 'kurocat-skill-hud-v1';
export const SKILL_DOCK_CUSTOM_SLOTS_KEY = 'kurocat_skill_dock_custom_slots_v1';

interface LiveSkillBubble {
  uid: number;
  dedupKey: string;
  skillId: string;
  icon: string;
  title: string;
  sub: string;
  accent: SkillBubbleAccent;
  actionLabel: string;
  ttlMs: number;
  remainingMs: number;
  sticky: boolean;
  paused: boolean;
  onAction?: () => void;
}

export interface OverheadSkillBubbleOptions {
  laneEl: HTMLElement | null;
  isTauri: () => boolean;
  onLayoutChange?: () => void;
}

const MAX_VISIBLE_SKILL_BUBBLES = 2;
const MAX_QUEUED_SKILL_BUBBLES = 8;
const TTL_TICK_MS = 120;

const VALID_ACCENTS = new Set<SkillBubbleAccent>(['violet', 'sky', 'amber', 'lime', 'rose']);

export function normalizeSkillBubbleAccent(raw: unknown): SkillBubbleAccent {
  if (typeof raw === 'string' && VALID_ACCENTS.has(raw as SkillBubbleAccent)) {
    return raw as SkillBubbleAccent;
  }
  return 'violet';
}

function isZhLocale(): boolean {
  return getActiveLocale().toLowerCase().startsWith('zh');
}

function clampText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Manages Lane 2 (Skill Transient Reminders) inside `#overhead-stack`.
 *
 * Guarantees:
 * - Zero pixel overlap with Lane 1 (AI Companion pills), Companion/Santa bubbles, and Lane 3 (Update Toast)
 *   because every lane participates in the single bottom-anchored `#overhead-stack` flexbox.
 * - Caps visible Skill bubbles at 2 and folds overflow into a compact clickable `+N` queue pill.
 * - Hover-pauses TTL countdown; supports unfocused native-tap click fallback (`handleNativeTap`).
 */
export class OverheadSkillBubbleController {
  private readonly laneEl: HTMLElement | null;
  private readonly isTauriFn: () => boolean;
  private readonly onLayoutChange?: () => void;

  private readonly items: LiveSkillBubble[] = [];
  private nextUid = 1;
  private suppressed = false;
  private tickTimer: number | null = null;
  private lastDomClickAt = 0;
  private disposed = false;
  private stopPointerListener: ((ev: Event) => void) | null = null;

  constructor(opts: OverheadSkillBubbleOptions) {
    this.laneEl = opts.laneEl;
    this.isTauriFn = opts.isTauri;
    this.onLayoutChange = opts.onLayoutChange;

    if (this.laneEl) {
      this.stopPointerListener = (ev: Event) => ev.stopPropagation();
      this.laneEl.addEventListener('mousedown', this.stopPointerListener);
      this.laneEl.addEventListener('pointerdown', this.stopPointerListener);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.stopTicker();
    this.items.length = 0;
    if (this.laneEl) {
      if (this.stopPointerListener) {
        this.laneEl.removeEventListener('mousedown', this.stopPointerListener);
        this.laneEl.removeEventListener('pointerdown', this.stopPointerListener);
        this.stopPointerListener = null;
      }
      this.laneEl.textContent = '';
      this.laneEl.classList.add('hidden');
    }
  }

  public setSuppressed(suppressed: boolean): void {
    const next = Boolean(suppressed);
    if (this.suppressed === next) return;
    this.suppressed = next;
    this.render();
  }

  public isVisible(): boolean {
    return !this.suppressed && this.items.length > 0 && Boolean(this.laneEl);
  }

  public getCount(): number {
    return this.items.length;
  }

  public push(input: SkillTransientBubbleInput): number {
    if (this.disposed) return 0;
    const title = clampText(input.title, 72);
    if (!title) return 0;

    const skillId = clampText(input.skillId, 64);
    const dedupKey = clampText(input.id, 96) || (skillId ? `skill:${skillId}` : `auto:${this.nextUid}`);
    const existingIdx = this.items.findIndex((it) => it.dedupKey === dedupKey);
    if (existingIdx >= 0) {
      this.items.splice(existingIdx, 1);
    }

    const ttlMs = Math.max(2500, Math.min(60_000, Math.round(input.ttlMs ?? 14_000)));
    const entry: LiveSkillBubble = {
      uid: this.nextUid++,
      dedupKey,
      skillId,
      icon: clampText(input.icon, 6) || '✨',
      title,
      sub: clampText(input.sub, 84),
      accent: normalizeSkillBubbleAccent(input.accent),
      actionLabel: clampText(input.actionLabel, 18),
      ttlMs,
      remainingMs: ttlMs,
      sticky: Boolean(input.sticky),
      paused: false,
      onAction: input.onAction,
    };

    // Place latest reminder at the front so it enters the visible 2 slots immediately
    this.items.unshift(entry);
    while (this.items.length > MAX_QUEUED_SKILL_BUBBLES) {
      this.items.pop();
    }

    this.ensureTicker();
    this.render();
    return entry.uid;
  }

  public dismiss(uid: number): void {
    const idx = this.items.findIndex((it) => it.uid === uid);
    if (idx < 0) return;
    this.items.splice(idx, 1);
    if (this.items.length === 0) {
      this.stopTicker();
    }
    this.render();
  }

  public dismissBySkill(skillId: string): void {
    const clean = clampText(skillId, 64);
    if (!clean) return;
    let removed = false;
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      if (this.items[i].skillId === clean || this.items[i].dedupKey === clean) {
        this.items.splice(i, 1);
        removed = true;
      }
    }
    if (removed) {
      if (this.items.length === 0) this.stopTicker();
      this.render();
    }
  }

  public clear(): void {
    if (this.items.length === 0) return;
    this.items.length = 0;
    this.stopTicker();
    this.render();
  }

  public rotateQueue(): void {
    if (this.items.length <= MAX_VISIBLE_SKILL_BUBBLES) return;
    const first = this.items.shift();
    if (first) this.items.push(first);
    this.render();
  }

  /**
   * Unfocused Windows/macOS quick-tap fallback (`kuro-native-tap`):
   * Returns true if the tap landed on a Skill reminder action/close/queue button.
   */
  public handleNativeTap(clientX: number, clientY: number): boolean {
    if (!this.laneEl || this.laneEl.classList.contains('hidden')) return false;
    const hit = document.elementFromPoint(clientX, clientY);
    if (!(hit instanceof HTMLElement) || !this.laneEl.contains(hit)) return false;
    if (performance.now() - this.lastDomClickAt < 450) {
      return true;
    }

    const queueBtn = hit.closest('.skill-queue-pill') as HTMLButtonElement | null;
    if (queueBtn) {
      this.rotateQueue();
      return true;
    }

    const bubbleEl = hit.closest('.skill-bubble') as HTMLElement | null;
    if (!bubbleEl) return false;
    const uid = Number(bubbleEl.dataset.skillUid);
    if (!Number.isFinite(uid)) return false;

    const closeBtn = hit.closest('.skill-bubble-close');
    if (closeBtn) {
      this.dismiss(uid);
      return true;
    }

    const entry = this.items.find((it) => it.uid === uid);
    if (!entry) return false;
    this.triggerAction(entry);
    return true;
  }

  private triggerAction(entry: LiveSkillBubble): void {
    if (entry.onAction) {
      try {
        entry.onAction();
      } catch {
        // ignore callback error
      }
    } else if (entry.skillId && this.isTauriFn()) {
      void invoke('skills_open_window', { id: entry.skillId }).catch(() => {});
    }
    this.dismiss(entry.uid);
  }

  private ensureTicker(): void {
    if (this.tickTimer !== null || this.disposed) return;
    this.tickTimer = window.setInterval(() => {
      if (this.disposed || this.suppressed || this.items.length === 0) return;
      let removedAny = false;
      const visibleCount = Math.min(MAX_VISIBLE_SKILL_BUBBLES, this.items.length);
      for (let i = visibleCount - 1; i >= 0; i -= 1) {
        const item = this.items[i];
        if (item.sticky || item.paused) continue;
        item.remainingMs -= TTL_TICK_MS;
        const fill = this.laneEl?.querySelector<HTMLElement>(
          `[data-skill-uid="${item.uid}"] .skill-bubble-ttl-fill`,
        );
        if (fill) {
          fill.style.width = `${Math.max(0, (item.remainingMs / item.ttlMs) * 100)}%`;
        }
        if (item.remainingMs <= 0) {
          this.items.splice(i, 1);
          removedAny = true;
        }
      }
      if (this.items.length === 0) {
        this.stopTicker();
      }
      if (removedAny) {
        this.render();
      }
    }, TTL_TICK_MS);
  }

  private stopTicker(): void {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private render(): void {
    if (!this.laneEl || this.disposed) return;

    if (this.suppressed || this.items.length === 0) {
      const wasVisible = !this.laneEl.classList.contains('hidden');
      this.laneEl.textContent = '';
      this.laneEl.classList.add('hidden');
      if (wasVisible) {
        this.onLayoutChange?.();
      }
      return;
    }

    this.laneEl.classList.remove('hidden');
    const frag = document.createDocumentFragment();
    const visibleItems = this.items.slice(0, MAX_VISIBLE_SKILL_BUBBLES);
    const hiddenCount = Math.max(0, this.items.length - visibleItems.length);
    const zh = isZhLocale();

    for (const item of visibleItems) {
      const el = document.createElement('div');
      el.className = 'skill-bubble';
      el.dataset.accent = item.accent;
      el.dataset.skillUid = String(item.uid);

      const ico = document.createElement('span');
      ico.className = 'skill-bubble-ico';
      ico.setAttribute('aria-hidden', 'true');
      ico.textContent = item.icon;
      el.appendChild(ico);

      const body = document.createElement('div');
      body.className = 'skill-bubble-body';
      const titleEl = document.createElement('span');
      titleEl.className = 'skill-bubble-title';
      titleEl.textContent = item.title;
      body.appendChild(titleEl);
      if (item.sub) {
        const subEl = document.createElement('span');
        subEl.className = 'skill-bubble-sub';
        subEl.textContent = item.sub;
        body.appendChild(subEl);
      }
      el.appendChild(body);

      if (item.actionLabel) {
        const actBtn = document.createElement('button');
        actBtn.type = 'button';
        actBtn.className = 'skill-bubble-act';
        actBtn.textContent = item.actionLabel;
        actBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          this.lastDomClickAt = performance.now();
          this.triggerAction(item);
        });
        el.appendChild(actBtn);
      }

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'skill-bubble-close';
      closeBtn.title = zh ? '关闭提示' : 'Dismiss';
      closeBtn.setAttribute('aria-label', closeBtn.title);
      closeBtn.textContent = '×';
      closeBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.lastDomClickAt = performance.now();
        this.dismiss(item.uid);
      });
      el.appendChild(closeBtn);

      const ttlTrack = document.createElement('div');
      ttlTrack.className = 'skill-bubble-ttl';
      ttlTrack.setAttribute('aria-hidden', 'true');
      const ttlFill = document.createElement('div');
      ttlFill.className = 'skill-bubble-ttl-fill';
      const pct = item.sticky ? 100 : Math.max(0, Math.min(100, (item.remainingMs / item.ttlMs) * 100));
      ttlFill.style.width = `${pct}%`;
      ttlTrack.appendChild(ttlFill);
      el.appendChild(ttlTrack);

      // Clicking the pill body itself also triggers the action when there is an action or skillId
      if (item.onAction || item.skillId) {
        el.classList.add('is-clickable');
        el.addEventListener('click', (ev) => {
          const target = ev.target as HTMLElement | null;
          if (target?.closest('button')) return;
          ev.stopPropagation();
          this.lastDomClickAt = performance.now();
          this.triggerAction(item);
        });
      }

      el.addEventListener('mouseenter', () => {
        item.paused = true;
      });
      el.addEventListener('mouseleave', () => {
        item.paused = false;
      });

      frag.appendChild(el);
    }

    if (hiddenCount > 0) {
      const qBtn = document.createElement('button');
      qBtn.type = 'button';
      qBtn.className = 'skill-queue-pill';
      qBtn.textContent = zh
        ? `+${hiddenCount} 条排队提醒（点击轮换）`
        : `+${hiddenCount} queued (click to cycle)`;
      qBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.lastDomClickAt = performance.now();
        this.rotateQueue();
      });
      frag.appendChild(qBtn);
    }

    this.laneEl.textContent = '';
    this.laneEl.appendChild(frag);
    this.onLayoutChange?.();
  }
}
