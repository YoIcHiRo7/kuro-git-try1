/**
 * Unified GPU-composited Loading + 3·2·1·GO! Countdown Overlay
 * Shared across ALL co-op desktop games (🎣 Dual Fishing, ☕ Dual Cat Cafe, 🎹 Dual Piano Co-op).
 * Uses strictly `transform` and `opacity` transitions (zero layout thrash) for 60fps smoothness.
 */

export type CoopTransitionGame = 'fishing' | 'cafe' | 'piano';

export interface CoopKeyGuideInfo {
  side: 'left' | 'right' | 'both';
  sideLabel: string;
  partnerLabel?: string;
  keys: readonly string[];
  tip?: string;
}

export interface CoopLoadingOptions {
  game: CoopTransitionGame;
  title?: string;
  subtitle?: string;
  badge?: string;
  progress?: number;
  keyGuide?: CoopKeyGuideInfo | null;
  onCancel?: () => void;
}

export interface CoopCountdownOptions {
  game: CoopTransitionGame;
  goLabel?: string;
  subtitle?: string;
  keyGuide?: CoopKeyGuideInfo | null;
  /** Duration per count step in local mode (ms). Default 640ms (~1.92s for 3-2-1). */
  beatMs?: number;
  /** Optional server-synchronized GO timestamp (e.g. Piano Co-op `startAtServerMs`). */
  targetServerMs?: number;
  getServerNowMs?: () => number;
  isMuted?: () => boolean;
  getVolume?: () => number;
  onGo?: () => void;
}

const STYLE_ID = 'kc-coop-transition-style';
const ROOT_ID = 'kc-coop-transition-overlay';

const GAME_META: Record<
  CoopTransitionGame,
  {
    icon: string;
    defaultTitle: string;
    defaultSub: string;
    defaultGo: string;
    accentA: string;
    accentB: string;
    glow: string;
    border: string;
  }
> = {
  fishing: {
    icon: '⛵',
    defaultTitle: '双猫大帆船',
    defaultSub: '正在展开海面与双猫钓竿…',
    defaultGo: '🎣 出海！',
    accentA: '#38bdf8',
    accentB: '#34d399',
    glow: 'rgba(56, 189, 248, 0.34)',
    border: 'rgba(125, 211, 252, 0.48)',
  },
  cafe: {
    icon: '☕',
    defaultTitle: '双猫咖啡吧台',
    defaultSub: '正在预热浓缩机与双人拉花台…',
    defaultGo: '☕ 开张！',
    accentA: '#fbbf24',
    accentB: '#fb923c',
    glow: 'rgba(251, 191, 36, 0.34)',
    border: 'rgba(253, 224, 152, 0.48)',
  },
  piano: {
    icon: '🎹',
    defaultTitle: '双猫钢琴合奏',
    defaultSub: '正在调音三角钢琴与同步乐谱…',
    defaultGo: '🎹 开弹！',
    accentA: '#facc15',
    accentB: '#a78bfa',
    glow: 'rgba(196, 181, 253, 0.36)',
    border: 'rgba(250, 204, 21, 0.50)',
  },
};

const CSS_TEXT = `
#${ROOT_ID} {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  z-index: 100120;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.22s cubic-bezier(0.22, 1, 0.36, 1);
  will-change: opacity;
  font-family: "Segoe UI", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif;
  user-select: none;
  -webkit-user-select: none;
}

#${ROOT_ID}.is-visible {
  opacity: 1;
}

#${ROOT_ID}.is-hidden {
  display: none !important;
}

.kc-cto-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  min-width: 244px;
  max-width: min(344px, calc(100vw - 24px));
  padding: 18px 22px 16px;
  border-radius: 22px;
  background: radial-gradient(circle at 50% 0%, rgba(255, 255, 255, 0.08), transparent 64%), rgba(12, 16, 28, 0.90);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border: 1.5px solid var(--cto-border, rgba(148, 163, 184, 0.42));
  box-shadow:
    0 18px 46px rgba(0, 0, 0, 0.58),
    0 0 32px var(--cto-glow, rgba(56, 189, 248, 0.28)),
    inset 0 1px 0 rgba(255, 255, 255, 0.14);
  pointer-events: auto;
  transform: translate3d(0, 8px, 0) scale(0.94);
  opacity: 0;
  transition:
    transform 0.28s cubic-bezier(0.22, 1.18, 0.36, 1),
    opacity 0.22s ease;
  will-change: transform, opacity;
}

#${ROOT_ID}.phase-loading .kc-cto-card {
  transform: translate3d(0, 0, 0) scale(1);
  opacity: 1;
}

#${ROOT_ID}.phase-countdown .kc-cto-card,
#${ROOT_ID}.phase-closing .kc-cto-card {
  transform: translate3d(0, -6px, 0) scale(1.04);
  opacity: 0;
  pointer-events: none;
}

.kc-cto-emblem-wrap {
  position: relative;
  width: 56px;
  height: 56px;
  display: grid;
  place-items: center;
}

.kc-cto-ring {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  border-radius: 50%;
  background: conic-gradient(
    from 0deg,
    var(--cto-a, #38bdf8),
    var(--cto-b, #34d399),
    rgba(255, 255, 255, 0.12) 68%,
    var(--cto-a, #38bdf8)
  );
  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2.5px));
  mask: radial-gradient(farthest-side, transparent calc(100% - 3px), #000 calc(100% - 2.5px));
  animation: kcCtoSpin 1.05s linear infinite;
  will-change: transform;
}

.kc-cto-icon {
  font-size: 25px;
  line-height: 1;
  filter: drop-shadow(0 4px 10px var(--cto-glow, rgba(56, 189, 248, 0.45)));
  animation: kcCtoFloat 1.5s ease-in-out infinite;
  will-change: transform;
}

.kc-cto-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  text-align: center;
}

.kc-cto-title {
  font-size: 14px;
  font-weight: 900;
  letter-spacing: 0.3px;
  color: #f8fafc;
}

.kc-cto-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.14);
  font-size: 10.5px;
  font-weight: 800;
  color: #fef3c7;
  max-width: 260px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kc-cto-badge.is-empty {
  display: none;
}

.kc-cto-sub {
  font-size: 11.5px;
  font-weight: 700;
  color: #cbd5e1;
  min-height: 16px;
}

.kc-cto-bar-track {
  position: relative;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.10);
  overflow: hidden;
}

.kc-cto-bar-fill {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  border-radius: 999px;
  transform-origin: left center;
  transform: scaleX(0.18);
  background: linear-gradient(90deg, var(--cto-a, #38bdf8), var(--cto-b, #34d399));
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
  will-change: transform;
}

.kc-cto-bar-shimmer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  background: linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.45) 50%, transparent 100%);
  transform: translate3d(-100%, 0, 0);
  animation: kcCtoShimmer 1.15s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  will-change: transform;
}

.kc-cto-cancel {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.08);
  color: #cbd5e1;
  font-size: 12px;
  font-weight: 800;
  line-height: 1;
  cursor: pointer;
  display: grid;
  place-items: center;
  transition: background 0.14s ease, color 0.14s ease, transform 0.1s ease;
}

.kc-cto-cancel:hover {
  background: rgba(244, 63, 94, 0.26);
  color: #fecdd3;
}

.kc-cto-cancel:active {
  transform: scale(0.92);
}

.kc-cto-cancel.is-empty {
  display: none;
}

/* ── Silky GPU 3·2·1·GO! Countdown Stage ── */
.kc-cto-countdown {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.18s ease;
}

#${ROOT_ID}.phase-countdown .kc-cto-countdown {
  opacity: 1;
}

.kc-cto-cd-halo {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 112px;
  min-height: 112px;
}

.kc-cto-cd-pulse {
  position: absolute;
  width: 96px;
  height: 96px;
  border-radius: 50%;
  border: 2.5px solid var(--cto-a, #facc15);
  box-shadow: 0 0 28px var(--cto-glow, rgba(250, 204, 21, 0.55));
  opacity: 0;
  will-change: transform, opacity;
}

.kc-cto-cd-pulse.is-pop {
  animation: kcCtoPulseOut 0.62s cubic-bezier(0.16, 1, 0.3, 1) forwards;
}

.kc-cto-cd-num {
  position: relative;
  font-size: 66px;
  font-weight: 950;
  line-height: 1;
  letter-spacing: -1px;
  background: linear-gradient(180deg, #ffffff 10%, var(--cto-a, #facc15) 68%, var(--cto-b, #fb923c) 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  filter:
    drop-shadow(0 6px 18px rgba(0, 0, 0, 0.72))
    drop-shadow(0 0 22px var(--cto-glow, rgba(250, 204, 21, 0.6)));
  will-change: transform, opacity;
}

.kc-cto-cd-num.is-go {
  font-size: 34px;
  letter-spacing: 1px;
  padding: 8px 20px;
  border-radius: 999px;
  background: linear-gradient(135deg, var(--cto-a, #facc15), var(--cto-b, #fb923c));
  -webkit-background-clip: border-box;
  background-clip: border-box;
  color: #0b1120;
  box-shadow:
    0 12px 32px rgba(0, 0, 0, 0.52),
    0 0 30px var(--cto-glow, rgba(250, 204, 21, 0.65));
}

.kc-cto-cd-num.is-pop {
  animation: kcCtoNumPop 0.56s cubic-bezier(0.18, 1.32, 0.36, 1) forwards;
}

.kc-cto-cd-sub {
  padding: 4px 12px;
  border-radius: 999px;
  background: rgba(12, 16, 28, 0.76);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  font-size: 11.5px;
  font-weight: 800;
  color: #fef3c7;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.42);
}

.kc-cto-cd-sub.is-empty {
  display: none;
}

/* ── Side & Tactile Keycap Guide Panel (Loading Card + Countdown Stage) ── */
.kc-cto-guide {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 9px 13px;
  border-radius: 14px;
  background: rgba(15, 21, 36, 0.72);
  border: 1px solid rgba(148, 163, 184, 0.28);
  text-align: center;
}

.kc-cto-card .kc-cto-guide {
  width: 100%;
  background: rgba(255, 255, 255, 0.045);
}

.kc-cto-countdown .kc-cto-guide {
  margin-top: 2px;
  min-width: 210px;
  max-width: min(336px, calc(100vw - 24px));
  background: rgba(10, 15, 28, 0.86);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: 0 12px 28px rgba(0, 0, 0, 0.52);
}

.kc-cto-guide[data-side='left'] {
  border-color: rgba(56, 189, 248, 0.48);
  box-shadow: 0 0 18px rgba(56, 189, 248, 0.16);
}

.kc-cto-guide[data-side='right'] {
  border-color: rgba(250, 204, 21, 0.48);
  box-shadow: 0 0 18px rgba(250, 204, 21, 0.16);
}

.kc-cto-guide[data-side='both'] {
  border-color: rgba(186, 230, 253, 0.34);
  box-shadow: 0 0 16px rgba(196, 181, 253, 0.14);
}

.kc-cto-guide.is-empty {
  display: none;
}

.kc-cto-guide-side {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 3px 11px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 900;
  letter-spacing: 0.2px;
  line-height: 1.25;
  border: 1px solid transparent;
}

.kc-cto-guide-side[data-side='left'] {
  background: linear-gradient(135deg, rgba(14, 116, 144, 0.48), rgba(56, 189, 248, 0.24));
  border-color: rgba(56, 189, 248, 0.72);
  color: #bae6fd;
  box-shadow: 0 0 14px rgba(56, 189, 248, 0.26);
}

.kc-cto-guide-side[data-side='right'] {
  background: linear-gradient(135deg, rgba(161, 98, 7, 0.48), rgba(250, 204, 21, 0.24));
  border-color: rgba(250, 204, 21, 0.72);
  color: #fef08a;
  box-shadow: 0 0 14px rgba(250, 204, 21, 0.26);
}

.kc-cto-guide-side[data-side='both'] {
  background: linear-gradient(135deg, rgba(56, 189, 248, 0.26), rgba(250, 204, 21, 0.26));
  border-color: rgba(226, 232, 240, 0.44);
  color: #f8fafc;
  box-shadow: 0 0 14px rgba(186, 230, 253, 0.18);
}

.kc-cto-guide-partner {
  font-size: 10.5px;
  font-weight: 700;
  color: rgba(203, 213, 225, 0.80);
  line-height: 1.2;
}

.kc-cto-guide-partner.is-empty {
  display: none;
}

.kc-cto-guide-keys {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 1px 0;
}

.kc-cto-guide-keys.is-empty {
  display: none;
}

.kc-cto-keycap {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 30px;
  height: 30px;
  padding: 0 8px;
  border-radius: 8px;
  font-family: ui-monospace, Consolas, "Segoe UI Symbol", "Segoe UI", sans-serif;
  font-size: 13px;
  font-weight: 900;
  line-height: 1;
  color: #f8fafc;
  background: linear-gradient(180deg, rgba(30, 41, 59, 0.96) 0%, rgba(15, 23, 42, 0.98) 100%);
  border: 1.25px solid rgba(148, 163, 184, 0.52);
  box-shadow:
    inset 0 -2px 0 rgba(0, 0, 0, 0.45),
    0 0 12px rgba(148, 163, 184, 0.22);
}

.kc-cto-keycap[data-hand='left'] {
  color: #e0f2fe;
  background: linear-gradient(180deg, rgba(16, 48, 76, 0.96) 0%, rgba(9, 25, 44, 0.98) 100%);
  border-color: rgba(56, 189, 248, 0.78);
  box-shadow:
    inset 0 -2px 0 rgba(0, 0, 0, 0.45),
    0 0 12px rgba(56, 189, 248, 0.34);
}

.kc-cto-keycap[data-hand='right'] {
  color: #fef9c3;
  background: linear-gradient(180deg, rgba(64, 46, 12, 0.96) 0%, rgba(30, 22, 7, 0.98) 100%);
  border-color: rgba(250, 204, 21, 0.78);
  box-shadow:
    inset 0 -2px 0 rgba(0, 0, 0, 0.45),
    0 0 12px rgba(250, 204, 21, 0.34);
}

.kc-cto-guide-tip {
  font-size: 10.5px;
  font-weight: 700;
  color: rgba(226, 232, 240, 0.84);
  line-height: 1.25;
}

.kc-cto-guide-tip.is-empty {
  display: none;
}

@keyframes kcCtoSpin {
  to { transform: rotate(360deg); }
}

@keyframes kcCtoFloat {
  0%, 100% { transform: translate3d(0, 0, 0); }
  50% { transform: translate3d(0, -4px, 0); }
}

@keyframes kcCtoShimmer {
  0% { transform: translate3d(-100%, 0, 0); }
  100% { transform: translate3d(100%, 0, 0); }
}

@keyframes kcCtoNumPop {
  0% { opacity: 0; transform: scale(1.68) translate3d(0, -6px, 0); }
  36% { opacity: 1; transform: scale(0.96) translate3d(0, 0, 0); }
  58% { opacity: 1; transform: scale(1.03) translate3d(0, 0, 0); }
  100% { opacity: 0.98; transform: scale(1.0) translate3d(0, 0, 0); }
}

@keyframes kcCtoPulseOut {
  0% { opacity: 0.88; transform: scale(0.64); }
  100% { opacity: 0; transform: scale(1.72); }
}
`;

/** Yields 2 animation frames so WebView2 commits & begins GPU animations before heavy JS/WebGL work. */
export function yieldTwoFrames(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

/** Yields 1 animation frame between heavy WebGL init steps so the loader animation stays silky 60fps. */
export function yieldFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => resolve());
  });
}

let sharedAudioCtx: AudioContext | null = null;
let sharedAudioIdleTimer: number | null = null;

function scheduleSharedAudioCleanup(): void {
  if (sharedAudioIdleTimer !== null) {
    window.clearTimeout(sharedAudioIdleTimer);
  }
  sharedAudioIdleTimer = window.setTimeout(() => {
    sharedAudioIdleTimer = null;
    const ctx = sharedAudioCtx;
    sharedAudioCtx = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => {});
    }
  }, 6000);
}

function playCountdownTick(step: 3 | 2 | 1 | 0, volume: number): void {
  try {
    const AudioCtor =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new AudioCtor();
    }
    scheduleSharedAudioCleanup();
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    const now = ctx.currentTime;
    const gainScale = Math.max(0.02, Math.min(1, volume)) * 0.16;

    const triggerTone = (freq: number, delay: number, dur: number, type: OscillatorType, amp: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + delay);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.exponentialRampToValueAtTime(amp, now + delay + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.02);
    };

    if (step === 3) {
      triggerTone(523.25, 0, 0.14, 'triangle', gainScale); // C5
    } else if (step === 2) {
      triggerTone(587.33, 0, 0.14, 'triangle', gainScale); // D5
    } else if (step === 1) {
      triggerTone(659.25, 0, 0.16, 'triangle', gainScale * 1.1); // E5
    } else {
      // GO! Warm bright C-major sparkle arpeggio
      triggerTone(783.99, 0, 0.24, 'triangle', gainScale * 1.15); // G5
      triggerTone(1046.5, 0.04, 0.30, 'sine', gainScale * 1.2); // C6
    }
  } catch {
    // ignore WebAudio autoplay restrictions
  }
}

interface CoopGuideDom {
  wrap: HTMLDivElement;
  sideEl: HTMLDivElement;
  partnerEl: HTMLDivElement;
  keysEl: HTMLDivElement;
  tipEl: HTMLDivElement;
}

class CoopTransitionOverlayController {
  private rootEl: HTMLDivElement | null = null;
  private iconEl: HTMLSpanElement | null = null;
  private titleEl: HTMLDivElement | null = null;
  private badgeEl: HTMLDivElement | null = null;
  private subEl: HTMLDivElement | null = null;
  private barFillEl: HTMLDivElement | null = null;
  private cancelBtnEl: HTMLButtonElement | null = null;
  private cardGuide: CoopGuideDom | null = null;
  private cdPulseEl: HTMLDivElement | null = null;
  private cdNumEl: HTMLDivElement | null = null;
  private cdSubEl: HTMLDivElement | null = null;
  private cdGuide: CoopGuideDom | null = null;

  private activeToken = 0;
  private hideTimer: number | null = null;
  private countdownRaf: number | null = null;
  private countdownTimers: number[] = [];
  private currentCancelCb: (() => void) | null = null;
  private currentGame: CoopTransitionGame = 'fishing';
  private pendingResolve: ((completed: boolean) => void) | null = null;

  private createGuideDom(): CoopGuideDom {
    const wrap = document.createElement('div');
    wrap.className = 'kc-cto-guide is-empty';
    const sideEl = document.createElement('div');
    sideEl.className = 'kc-cto-guide-side';
    const partnerEl = document.createElement('div');
    partnerEl.className = 'kc-cto-guide-partner is-empty';
    const keysEl = document.createElement('div');
    keysEl.className = 'kc-cto-guide-keys is-empty';
    const tipEl = document.createElement('div');
    tipEl.className = 'kc-cto-guide-tip is-empty';
    wrap.append(sideEl, partnerEl, keysEl, tipEl);
    return { wrap, sideEl, partnerEl, keysEl, tipEl };
  }

  private applyKeyGuide(target: CoopGuideDom | null, guide: CoopKeyGuideInfo | null | undefined): void {
    if (!target) return;
    if (!guide) {
      target.wrap.classList.add('is-empty');
      target.wrap.removeAttribute('data-side');
      target.sideEl.textContent = '';
      target.partnerEl.textContent = '';
      target.partnerEl.classList.add('is-empty');
      target.keysEl.innerHTML = '';
      target.keysEl.classList.add('is-empty');
      target.tipEl.textContent = '';
      target.tipEl.classList.add('is-empty');
      return;
    }

    target.wrap.classList.remove('is-empty');
    target.wrap.dataset.side = guide.side;
    target.sideEl.dataset.side = guide.side;
    target.sideEl.textContent = guide.sideLabel;

    const partnerText = (guide.partnerLabel || '').trim();
    target.partnerEl.textContent = partnerText;
    target.partnerEl.classList.toggle('is-empty', !partnerText);

    target.keysEl.innerHTML = '';
    const keys = guide.keys || [];
    if (keys.length > 0) {
      const half = Math.ceil(keys.length / 2);
      keys.forEach((label, idx) => {
        const kbd = document.createElement('kbd');
        kbd.className = 'kc-cto-keycap';
        const hand: 'left' | 'right' =
          guide.side === 'left'
            ? 'left'
            : guide.side === 'right'
              ? 'right'
              : idx < half
                ? 'left'
                : 'right';
        kbd.dataset.hand = hand;
        kbd.textContent = label;
        target.keysEl.appendChild(kbd);
      });
      target.keysEl.classList.remove('is-empty');
    } else {
      target.keysEl.classList.add('is-empty');
    }

    const tipText = (guide.tip || '').trim();
    target.tipEl.textContent = tipText;
    target.tipEl.classList.toggle('is-empty', !tipText);
  }

  private ensureDom(): void {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS_TEXT;
      document.head.appendChild(style);
    }
    if (this.rootEl && document.body.contains(this.rootEl)) return;

    const root = document.createElement('div');
    root.id = ROOT_ID;
    root.className = 'is-hidden';

    const card = document.createElement('div');
    card.className = 'kc-cto-card';
    card.addEventListener('pointerdown', (ev) => ev.stopPropagation());
    card.addEventListener('mousedown', (ev) => ev.stopPropagation());

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'kc-cto-cancel is-empty';
    cancelBtn.title = '取消加载';
    cancelBtn.textContent = '✕';
    cancelBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const cb = this.currentCancelCb;
      this.hide(true);
      cb?.();
    });

    const emblemWrap = document.createElement('div');
    emblemWrap.className = 'kc-cto-emblem-wrap';
    const ring = document.createElement('div');
    ring.className = 'kc-cto-ring';
    const icon = document.createElement('span');
    icon.className = 'kc-cto-icon';
    icon.textContent = '⛵';
    emblemWrap.append(ring, icon);

    const head = document.createElement('div');
    head.className = 'kc-cto-head';
    const title = document.createElement('div');
    title.className = 'kc-cto-title';
    const badge = document.createElement('div');
    badge.className = 'kc-cto-badge is-empty';
    const sub = document.createElement('div');
    sub.className = 'kc-cto-sub';
    head.append(title, badge, sub);

    const cardGuide = this.createGuideDom();

    const track = document.createElement('div');
    track.className = 'kc-cto-bar-track';
    const fill = document.createElement('div');
    fill.className = 'kc-cto-bar-fill';
    const shimmer = document.createElement('div');
    shimmer.className = 'kc-cto-bar-shimmer';
    track.append(fill, shimmer);

    card.append(cancelBtn, emblemWrap, head, cardGuide.wrap, track);

    const cdWrap = document.createElement('div');
    cdWrap.className = 'kc-cto-countdown';
    const cdHalo = document.createElement('div');
    cdHalo.className = 'kc-cto-cd-halo';
    const cdPulse = document.createElement('div');
    cdPulse.className = 'kc-cto-cd-pulse';
    const cdNum = document.createElement('div');
    cdNum.className = 'kc-cto-cd-num';
    cdHalo.append(cdPulse, cdNum);
    const cdSub = document.createElement('div');
    cdSub.className = 'kc-cto-cd-sub is-empty';
    const cdGuide = this.createGuideDom();
    cdWrap.append(cdHalo, cdSub, cdGuide.wrap);

    root.append(card, cdWrap);
    document.body.appendChild(root);

    this.rootEl = root;
    this.iconEl = icon;
    this.titleEl = title;
    this.badgeEl = badge;
    this.subEl = sub;
    this.barFillEl = fill;
    this.cancelBtnEl = cancelBtn;
    this.cardGuide = cardGuide;
    this.cdPulseEl = cdPulse;
    this.cdNumEl = cdNum;
    this.cdSubEl = cdSub;
    this.cdGuide = cdGuide;
  }

  private applyTheme(game: CoopTransitionGame): void {
    this.currentGame = game;
    if (!this.rootEl) return;
    const meta = GAME_META[game];
    this.rootEl.style.setProperty('--cto-a', meta.accentA);
    this.rootEl.style.setProperty('--cto-b', meta.accentB);
    this.rootEl.style.setProperty('--cto-glow', meta.glow);
    this.rootEl.style.setProperty('--cto-border', meta.border);
    if (this.iconEl) this.iconEl.textContent = meta.icon;
  }

  private clearTimers(): void {
    if (this.hideTimer !== null) {
      window.clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    if (this.countdownRaf !== null) {
      window.cancelAnimationFrame(this.countdownRaf);
      this.countdownRaf = null;
    }
    for (const id of this.countdownTimers) {
      window.clearTimeout(id);
    }
    this.countdownTimers = [];
    if (this.pendingResolve) {
      const r = this.pendingResolve;
      this.pendingResolve = null;
      r(false);
    }
  }

  public showLoading(opts: CoopLoadingOptions): number {
    this.ensureDom();
    this.clearTimers();
    const token = ++this.activeToken;
    const meta = GAME_META[opts.game];
    this.applyTheme(opts.game);
    this.currentCancelCb = opts.onCancel ?? null;

    if (this.titleEl) this.titleEl.textContent = opts.title || meta.defaultTitle;
    if (this.subEl) this.subEl.textContent = opts.subtitle || meta.defaultSub;
    if (this.badgeEl) {
      const b = (opts.badge || '').trim();
      this.badgeEl.textContent = b;
      this.badgeEl.classList.toggle('is-empty', !b);
    }
    if (this.cancelBtnEl) {
      this.cancelBtnEl.classList.toggle('is-empty', !opts.onCancel);
    }
    if (this.barFillEl) {
      const p = Math.max(0.08, Math.min(1, opts.progress ?? 0.22));
      this.barFillEl.style.transform = `scaleX(${p.toFixed(3)})`;
    }
    this.applyKeyGuide(this.cardGuide, opts.keyGuide ?? null);
    if (this.rootEl) {
      this.rootEl.classList.remove('is-hidden', 'phase-countdown', 'phase-closing');
      this.rootEl.classList.add('phase-loading');
      // Force transition start cleanly on next frame
      void this.rootEl.offsetWidth;
      this.rootEl.classList.add('is-visible');
    }
    return token;
  }

  public updateLoading(
    subtitle?: string,
    progress?: number,
    badge?: string,
    keyGuide?: CoopKeyGuideInfo | null,
  ): void {
    if (!this.rootEl || this.rootEl.classList.contains('is-hidden')) return;
    if (subtitle !== undefined && this.subEl) {
      this.subEl.textContent = subtitle;
    }
    if (badge !== undefined && this.badgeEl) {
      const b = badge.trim();
      this.badgeEl.textContent = b;
      this.badgeEl.classList.toggle('is-empty', !b);
    }
    if (progress !== undefined && this.barFillEl) {
      const p = Math.max(0.08, Math.min(1, progress));
      this.barFillEl.style.transform = `scaleX(${p.toFixed(3)})`;
    }
    if (keyGuide !== undefined) {
      this.applyKeyGuide(this.cardGuide, keyGuide);
    }
  }

  private triggerCountdownPop(label: string, isGo: boolean): void {
    if (!this.cdNumEl || !this.cdPulseEl) return;
    this.cdNumEl.classList.remove('is-pop', 'is-go');
    this.cdPulseEl.classList.remove('is-pop');
    this.cdNumEl.textContent = label;
    if (isGo) this.cdNumEl.classList.add('is-go');
    // Restart GPU keyframe cleanly without layout thrash on outer page
    void this.cdNumEl.offsetWidth;
    this.cdNumEl.classList.add('is-pop');
    this.cdPulseEl.classList.add('is-pop');
  }

  public startCountdown(opts: CoopCountdownOptions): Promise<boolean> {
    this.ensureDom();
    this.clearTimers();
    const token = ++this.activeToken;
    const meta = GAME_META[opts.game];
    this.applyTheme(opts.game);
    this.currentCancelCb = null;

    const goLabel = opts.goLabel || meta.defaultGo;
    const muted = () => Boolean(opts.isMuted?.());
    const vol = () => opts.getVolume?.() ?? 0.65;

    if (this.cdSubEl) {
      const subText = (opts.subtitle || '').trim();
      this.cdSubEl.textContent = subText;
      this.cdSubEl.classList.toggle('is-empty', !subText);
    }
    this.applyKeyGuide(this.cdGuide, opts.keyGuide ?? null);
    if (this.rootEl) {
      this.rootEl.classList.remove('is-hidden', 'phase-loading', 'phase-closing');
      this.rootEl.classList.add('phase-countdown', 'is-visible');
    }

    return new Promise<boolean>((resolve) => {
      this.pendingResolve = resolve;

      const finishGo = () => {
        if (token !== this.activeToken) return;
        this.triggerCountdownPop(goLabel, true);
        if (!muted()) playCountdownTick(0, vol());
        opts.onGo?.();
        const doneResolve = this.pendingResolve;
        this.pendingResolve = null;
        doneResolve?.(true);
        const fadeId = window.setTimeout(() => {
          if (token === this.activeToken) {
            this.hide(false);
          }
        }, 560);
        this.countdownTimers.push(fadeId);
      };

      // Mode 1: Server-clock synchronized countdown (e.g. Piano Co-op `startAtServerMs`)
      if (
        typeof opts.targetServerMs === 'number' &&
        opts.targetServerMs > 0 &&
        opts.getServerNowMs
      ) {
        const targetMs = opts.targetServerMs;
        const getNow = opts.getServerNowMs;
        const initialRem = targetMs - getNow();
        if (initialRem <= 260) {
          finishGo();
          return;
        }
        // Divide remaining wait cleanly into 3-2-1 beats (each 620..950ms)
        const beatSpan = Math.max(580, Math.min(960, Math.round(initialRem / 3)));
        let lastShown: 3 | 2 | 1 | null = null;

        const tick = () => {
          if (token !== this.activeToken) return;
          const rem = targetMs - getNow();
          if (rem <= 35) {
            this.countdownRaf = null;
            finishGo();
            return;
          }
          const step: 3 | 2 | 1 = rem > beatSpan * 2 ? 3 : rem > beatSpan ? 2 : 1;
          if (step !== lastShown) {
            lastShown = step;
            this.triggerCountdownPop(String(step), false);
            if (!muted()) playCountdownTick(step, vol());
          }
          this.countdownRaf = window.requestAnimationFrame(tick);
        };
        this.countdownRaf = window.requestAnimationFrame(tick);
        return;
      }

      // Mode 2: Local snappy GPU-paced 3 -> 2 -> 1 -> GO!
      const beatMs = Math.max(460, Math.min(900, opts.beatMs ?? 640));
      const steps: Array<3 | 2 | 1> = [3, 2, 1];
      steps.forEach((step, idx) => {
        const tid = window.setTimeout(() => {
          if (token !== this.activeToken) return;
          this.triggerCountdownPop(String(step), false);
          if (!muted()) playCountdownTick(step, vol());
        }, idx * beatMs);
        this.countdownTimers.push(tid);
      });
      const goTid = window.setTimeout(() => {
        finishGo();
      }, steps.length * beatMs);
      this.countdownTimers.push(goTid);
    });
  }

  public isVisible(): boolean {
    return Boolean(this.rootEl && !this.rootEl.classList.contains('is-hidden'));
  }

  public getCurrentGame(): CoopTransitionGame {
    return this.currentGame;
  }

  public hide(immediate = false): void {
    this.activeToken += 1;
    this.clearTimers();
    this.currentCancelCb = null;
    if (!this.rootEl) return;
    if (immediate) {
      this.rootEl.classList.remove('is-visible', 'phase-loading', 'phase-countdown', 'phase-closing');
      this.rootEl.classList.add('is-hidden');
      return;
    }
    this.rootEl.classList.remove('is-visible', 'phase-loading', 'phase-countdown');
    this.rootEl.classList.add('phase-closing');
    this.hideTimer = window.setTimeout(() => {
      this.hideTimer = null;
      this.rootEl?.classList.remove('phase-closing');
      this.rootEl?.classList.add('is-hidden');
    }, 230);
  }
}

export const coopTransitionOverlay = new CoopTransitionOverlayController();
