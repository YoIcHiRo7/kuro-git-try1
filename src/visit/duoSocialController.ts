import type { DuoChoreoPose, KuroCatEngine3D } from '../catEngine3d';
import { DuoSlapAudio } from './duoSlapAudio';

export type DuoSocialPhase =
  | 'idle'
  | 'approach'
  | 'grooming'
  | 'sweet_finish'
  | 'snap'
  | 'slap_fight'
  | 'freeze_awkward'
  | 'pretend_groom';

export type BubbleTone = 'default' | 'sweet' | 'angry' | 'innocent';

/**
 * Current spatial relationship between host & guest windows:
 * - `side-by-side`: upright and near each other (both cats can groom each other & fight)
 * - `stack-guest-top`: guest rests chin on host's head (ONLY guest on top can lick host below!)
 * - `stack-host-top`: host rests chin on guest's head (ONLY host on top can lick guest below!)
 * - `unavailable`: knocking, dragging, edge-peeking, or too far apart
 */
export type DuoArrangement = 'side-by-side' | 'stack-guest-top' | 'stack-host-top' | 'unavailable';

export interface DuoSocialHostBridge {
  desktopEl: HTMLElement;
  fxCanvas: HTMLCanvasElement;
  hostWinEl: HTMLElement;
  guestWinEl: HTMLElement;
  hostEngine: KuroCatEngine3D;
  guestEngine: KuroCatEngine3D;
  /** Live arrangement query (determines side-by-side vs stacked top-down grooming rules). */
  getArrangement: () => DuoArrangement;
  /** Brings cats into a clean groomable arrangement when currently unavailable (e.g. pull stacked edge-peek back to center stack, or bring far/peeking cats to co-type). */
  prepareForManualGroom: () => void;
  /** Brings cats side-by-side in co-type formation before a lightning paw-slap fight. */
  prepareForManualFight: () => void;
  showHostBubble: (text: string, ms?: number, tone?: BubbleTone) => void;
  showGuestBubble: (text: string, ms?: number, tone?: BubbleTone) => void;
  clearBubbles: () => void;
  /** Emits per-frame choreography offsets (pixels) so host can compose cleanly with stacked head-riding! */
  setSocialOffsets?: (hostX: number, hostY: number, guestX: number, guestY: number) => void;
  onPhaseChange?: (phase: DuoSocialPhase) => void;
}

interface ComicPop {
  x: number;
  y: number;
  vx: number;
  vy: number;
  text: string;
  color: string;
  size: number;
  rot: number;
  t0: number;
  dur: number;
}

interface ImpactBurst {
  x: number;
  y: number;
  t0: number;
  dur: number;
  rays: number;
  color: string;
  rot0: number;
}

const SLAP_WORDS = ['哒!', '啪!', '哒哒!', '啪嗒!', '⚡', '💢', '呼!'];
const SLAP_COLORS = ['#ffe65c', '#ff6e7f', '#d4f044', '#7de2ff', '#ffad5c'];

// Gentle, non-intrusive idle cadence: 38–58s on first wait, 45–70s between subsequent auto-grooms
const INITIAL_AUTO_MIN_SEC = 38;
const INITIAL_AUTO_SPAN_SEC = 20;
const NEXT_AUTO_MIN_SEC = 45;
const NEXT_AUTO_SPAN_SEC = 25;
// Only a small comedic chance (20%) that a side-by-side auto-groom spontaneously snaps into a slap fight
// (stacked grooming NEVER snaps into a fight!)
const AUTO_SNAP_PROB = 0.20;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Self-contained two-window social choreography controller for KuroCat:
 * - Gentle, infrequent idle auto-grooming (both side-by-side and stacked top-down!)
 * - Manual "互相舔毛" is strictly sweet: clicking again mid-groom swaps to the other cat grooming back
 *   when side-by-side, or extends top-cat-only head-grooming when stacked (bottom cat NEVER licks top!).
 * - Manual "闪电拳打架" & center-gap double-click trigger the comedic airplane-ear slap fight!
 */
export class DuoSocialController {
  private readonly bridge: DuoSocialHostBridge;
  private readonly audio = new DuoSlapAudio();
  private readonly fxCtx: CanvasRenderingContext2D;

  private phase: DuoSocialPhase = 'idle';
  private phaseTime = 0;
  private idleSec = 0;
  private nextAutoSec = INITIAL_AUTO_MIN_SEC + Math.random() * INITIAL_AUTO_SPAN_SEC;
  private autoEnabled = true;

  private activeMode: 'side-by-side' | 'stacked' = 'side-by-side';
  private activeGroomerIsHost = true;
  private nextManualGroomerIsHost = true;
  private isReciprocalTurn = false;
  private willSnapThisRun = false;
  private triggeredByAuto = false;
  private pendingTimer: number | null = null;

  // Strict phase-accumulated oscillators (never elapsed * dynamicFreq!)
  private groomLickPhase = 0;
  private lastLickCycle = -1;
  private slapPhase = 0;
  private lastSlapStrike = -1;
  private shakeAmp = 0;

  private sweetFinishFired = false;
  private snapBurstFired = false;
  private freezeBubbleFired = false;
  private pretendSecondFired = false;

  private readonly comicPops: ComicPop[] = [];
  private readonly bursts: ImpactBurst[] = [];
  private rafId = 0;
  private lastTs = performance.now();
  private ro: ResizeObserver | null = null;

  constructor(bridge: DuoSocialHostBridge) {
    this.bridge = bridge;
    const ctx = bridge.fxCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for #duo-fx-canvas');
    this.fxCtx = ctx;

    this.resizeFxCanvas();
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.resizeFxCanvas());
      this.ro.observe(bridge.desktopEl);
    }

    window.addEventListener(
      'pointerdown',
      () => {
        this.audio.unlock();
      },
      { passive: true },
    );

    this.rafId = requestAnimationFrame(this.tick);
  }

  public getPhase(): DuoSocialPhase {
    return this.phase;
  }

  public isActive(): boolean {
    return this.phase !== 'idle';
  }

  public setAutoEnabled(enabled: boolean): void {
    this.autoEnabled = enabled;
    if (!enabled) {
      this.idleSec = 0;
    } else {
      this.scheduleNextAuto(false);
    }
  }

  public notifyUserActivity(cancelActive = false): void {
    this.idleSec = 0;
    if (this.pendingTimer !== null && cancelActive) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (cancelActive && this.phase !== 'idle') {
      this.cancel();
    } else if (this.triggeredByAuto && this.phase !== 'idle') {
      this.cancel();
    }
  }

  /**
   * Manual "互相舔毛" button — strictly sweet, NEVER accidentally triggers a fight!
   * - Side-by-side: clicking again mid-groom seamlessly swaps to the OTHER cat grooming back!
   * - Stacked (`stack` / `stack-host-top`): ONLY the top cat licks the bottom cat's head;
   *   bottom cat NEVER licks upward! Clicking again extends the top cat's cozy head-grooming.
   */
  public triggerManualGroom(): void {
    this.audio.unlock();
    const arr = this.bridge.getArrangement();

    // Already grooming -> reciprocate (side-by-side) or keep pampering from top (stacked)
    if (this.phase === 'approach' || this.phase === 'grooming' || this.phase === 'sweet_finish') {
      this.triggeredByAuto = false;
      this.willSnapThisRun = false;

      if (this.activeMode === 'stacked' || arr === 'stack-guest-top' || arr === 'stack-host-top') {
        // Strictly top-down: keep top cat licking bottom cat's head!
        this.activeMode = 'stacked';
        this.activeGroomerIsHost = arr === 'stack-host-top';
        this.isReciprocalTurn = true;
        this.phase = 'grooming';
        this.phaseTime = 0;
        this.groomLickPhase = 0;
        this.lastLickCycle = -1;
        this.bridge.clearBubbles();
        this.showGroomerBubble('再帮下面的你顺顺毛~ 💗', 2300, 'sweet');
        window.setTimeout(() => {
          if (this.phase === 'grooming' && this.activeMode === 'stacked') {
            this.showRecipientBubble('呼噜噜…下面的我舔不到上面呢 💛', 2300, 'sweet');
          }
        }, 560);
        this.bridge.onPhaseChange?.('grooming');
        return;
      }

      // Side-by-side: flip initiator so the other cat sweetly grooms back!
      this.activeGroomerIsHost = !this.activeGroomerIsHost;
      this.nextManualGroomerIsHost = !this.activeGroomerIsHost;
      this.isReciprocalTurn = true;
      this.enterPhase('approach');
      return;
    }

    const startFromCurrentArrangement = () => {
      const cur = this.bridge.getArrangement();
      this.triggeredByAuto = false;
      this.willSnapThisRun = false;
      this.isReciprocalTurn = false;

      if (cur === 'stack-guest-top' || cur === 'stack-host-top') {
        // Stacked top-down grooming: strictly top cat licks bottom cat!
        this.activeMode = 'stacked';
        this.activeGroomerIsHost = cur === 'stack-host-top';
        this.enterPhase('approach');
        return;
      }

      this.activeMode = 'side-by-side';
      this.activeGroomerIsHost = this.nextManualGroomerIsHost;
      this.nextManualGroomerIsHost = !this.nextManualGroomerIsHost;
      this.enterPhase('approach');
    };

    if (arr === 'unavailable') {
      this.launchPrepared(() => this.bridge.prepareForManualGroom(), startFromCurrentArrangement);
      return;
    }

    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.idleSec = 0;
    startFromCurrentArrangement();
  }

  /**
   * Manual "闪电拳打架" button:
   * Always brings cats side-by-side (if stacked/far/peeking) then plays the full airplane-ear slap fight!
   */
  public triggerManualFight(): void {
    this.audio.unlock();
    const arr = this.bridge.getArrangement();
    const startFight = () => {
      this.triggeredByAuto = false;
      this.activeMode = 'side-by-side';
      this.activeGroomerIsHost = this.nextManualGroomerIsHost;
      this.nextManualGroomerIsHost = !this.nextManualGroomerIsHost;
      this.willSnapThisRun = true;
      this.enterPhase('snap');
    };

    if (arr !== 'side-by-side') {
      this.launchPrepared(() => this.bridge.prepareForManualFight(), startFight);
      return;
    }

    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.idleSec = 0;
    startFight();
  }

  /** Double-click provocation in the gap between side-by-side cats (never breaks stacked mode!) */
  public triggerProvoke(): void {
    this.audio.unlock();
    const arr = this.bridge.getArrangement();
    if (arr !== 'side-by-side') return;
    if (this.phase === 'approach' || this.phase === 'grooming' || this.phase === 'sweet_finish') {
      this.triggeredByAuto = false;
      this.activeMode = 'side-by-side';
      this.willSnapThisRun = true;
      this.enterPhase('snap');
    } else if (this.phase === 'idle' || this.phase === 'pretend_groom') {
      this.triggerManualFight();
    }
  }

  public cancel(): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.phase = 'idle';
    this.phaseTime = 0;
    this.idleSec = 0;
    this.shakeAmp = 0;
    this.triggeredByAuto = false;
    this.isReciprocalTurn = false;
    this.bursts.length = 0;
    this.clearVisualOverrides();
    this.audio.setStereoPurr(0, 0, 0.12);
    this.scheduleNextAuto(true);
    this.bridge.onPhaseChange?.('idle');
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.ro?.disconnect();
    this.cancel();
    this.audio.dispose();
  }

  private scheduleNextAuto(afterRun: boolean): void {
    this.idleSec = 0;
    if (afterRun) {
      this.nextAutoSec = NEXT_AUTO_MIN_SEC + Math.random() * NEXT_AUTO_SPAN_SEC;
    } else {
      this.nextAutoSec = INITIAL_AUTO_MIN_SEC + Math.random() * INITIAL_AUTO_SPAN_SEC;
    }
  }

  private launchPrepared(prepareFn: () => void, startFn: () => void): void {
    if (this.pendingTimer !== null) {
      window.clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.idleSec = 0;
    this.cancel();
    prepareFn();
    this.pendingTimer = window.setTimeout(() => {
      this.pendingTimer = null;
      startFn();
    }, 260);
  }

  private resizeFxCanvas(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, this.bridge.desktopEl.clientWidth);
    const h = Math.max(1, this.bridge.desktopEl.clientHeight);
    this.bridge.fxCanvas.width = Math.round(w * dpr);
    this.bridge.fxCanvas.height = Math.round(h * dpr);
    this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private getLayoutGeometry(): {
    hostIsLeft: boolean;
    gapX: number;
    gapY: number;
    midX: number;
    midY: number;
  } {
    const deskR = this.bridge.desktopEl.getBoundingClientRect();
    const hR = this.bridge.hostWinEl.getBoundingClientRect();
    const gR = this.bridge.guestWinEl.getBoundingClientRect();
    const hCx = hR.left - deskR.left + hR.width * 0.5;
    const hCy = hR.top - deskR.top + hR.height * 0.5;
    const gCx = gR.left - deskR.left + gR.width * 0.5;
    const gCy = gR.top - deskR.top + gR.height * 0.5;
    return {
      hostIsLeft: hCx <= gCx,
      gapX: Math.abs(gCx - hCx),
      gapY: Math.abs(gCy - hCy),
      midX: (hCx + gCx) * 0.5,
      midY: (hCy + gCy) * 0.5 + 4,
    };
  }

  private setWindowOrder(hostFront: boolean): void {
    this.bridge.hostWinEl.classList.toggle('is-duo-front', hostFront);
    this.bridge.hostWinEl.classList.toggle('is-duo-back', !hostFront);
    this.bridge.guestWinEl.classList.toggle('is-duo-front', !hostFront);
    this.bridge.guestWinEl.classList.toggle('is-duo-back', hostFront);
  }

  private clearVisualOverrides(): void {
    this.bridge.hostEngine.setDuoChoreoPose(null);
    this.bridge.guestEngine.setDuoChoreoPose(null);
    if (this.bridge.setSocialOffsets) {
      this.bridge.setSocialOffsets(0, 0, 0, 0);
    } else {
      this.bridge.hostWinEl.style.transform = '';
      this.bridge.guestWinEl.style.transform = '';
    }
    this.bridge.hostWinEl.classList.remove('is-duo-front', 'is-duo-back');
    this.bridge.guestWinEl.classList.remove('is-duo-front', 'is-duo-back');
  }

  private showGroomerBubble(text: string, ms: number, tone: BubbleTone): void {
    if (this.activeGroomerIsHost) this.bridge.showHostBubble(text, ms, tone);
    else this.bridge.showGuestBubble(text, ms, tone);
  }

  private showRecipientBubble(text: string, ms: number, tone: BubbleTone): void {
    if (this.activeGroomerIsHost) this.bridge.showGuestBubble(text, ms, tone);
    else this.bridge.showHostBubble(text, ms, tone);
  }

  private enterPhase(next: DuoSocialPhase): void {
    this.phase = next;
    this.phaseTime = 0;

    if (next === 'idle') {
      this.clearVisualOverrides();
      this.audio.setStereoPurr(0, 0, 0.25);
      this.triggeredByAuto = false;
      this.isReciprocalTurn = false;
      this.scheduleNextAuto(true);
    } else if (next === 'approach') {
      this.groomLickPhase = 0;
      this.lastLickCycle = -1;
      this.bridge.clearBubbles();
      if (this.activeMode === 'stacked') {
        // Preserve natural stack z-order (bottom cat's face stays clean in front, top cat's chin & tongue sit cleanly right on its crown!)
        this.bridge.hostWinEl.classList.remove('is-duo-front', 'is-duo-back');
        this.bridge.guestWinEl.classList.remove('is-duo-front', 'is-duo-back');
        this.showGroomerBubble('低头凑近头顶…', 1100, 'sweet');
      } else {
        this.setWindowOrder(this.activeGroomerIsHost);
        this.showGroomerBubble(
          this.isReciprocalTurn ? '轮到我帮你回舔啦~ 💗' : '悄悄凑过去舔舔~',
          1300,
          'sweet',
        );
      }
    } else if (next === 'grooming') {
      this.groomLickPhase = 0;
      this.lastLickCycle = -1;
      this.sweetFinishFired = false;
      if (this.activeMode === 'stacked') {
        this.showGroomerBubble('低头舔舔你的头顶~ 💗', 2500, 'sweet');
        window.setTimeout(() => {
          if (this.phase === 'grooming' && this.activeMode === 'stacked') {
            this.showRecipientBubble('头顶被舔得好舒服…呼噜噜 💛', 2400, 'sweet');
          }
        }, 620);
      } else {
        this.setWindowOrder(this.activeGroomerIsHost);
        this.showGroomerBubble(
          this.isReciprocalTurn ? '我也给你舔舔耳朵~ 💗' : '舔舔耳朵~ 💗',
          2500,
          'sweet',
        );
        window.setTimeout(() => {
          if (this.phase === 'grooming' && this.activeMode === 'side-by-side') {
            this.showRecipientBubble(
              this.isReciprocalTurn ? '嘿嘿互舔最幸福啦~ 💛' : '呼噜噜…好舒服呀',
              2300,
              'sweet',
            );
          }
        }, 650);
      }
    } else if (next === 'sweet_finish') {
      this.showRecipientBubble(
        this.activeMode === 'stacked' ? '头顶毛毛顺滑啦~ ✨' : '谢谢蹭蹭~ ✨',
        1600,
        'sweet',
      );
      this.audio.playInnocentDing(0);
    } else if (next === 'snap') {
      this.snapBurstFired = false;
      this.bridge.clearBubbles();
      this.audio.setStereoPurr(0, 0, 0.03);
      this.audio.playSnapAlert();
      this.shakeAmp = 5.2;

      const geo = this.getLayoutGeometry();
      const hostDir = geo.hostIsLeft ? 1 : -1;
      this.bridge.hostEngine.kickDuoImpulse(-0.52, -0.28, hostDir * 0.14, -hostDir * 0.22);
      this.bridge.guestEngine.kickDuoImpulse(-0.52, -0.28, -hostDir * 0.14, hostDir * 0.22);

      this.showRecipientBubble('嘶！你舔秃我了！💢', 1500, 'angry');
      window.setTimeout(() => {
        if (this.phase === 'snap' || this.phase === 'slap_fight') {
          this.showGroomerBubble('哈？！明明你先歪头的！', 1650, 'angry');
        }
      }, 220);

      this.spawnComicPop(geo.midX, geo.midY - 42, '❗', '#ff5e73', 28, 0.45);
    } else if (next === 'slap_fight') {
      this.slapPhase = 0;
      this.lastSlapStrike = -1;
      this.audio.setStereoPurr(0, 0, 0.03);
    } else if (next === 'freeze_awkward') {
      this.freezeBubbleFired = false;
      this.shakeAmp = 0;
      this.bursts.length = 0;
      this.audio.setStereoPurr(0, 0, 0.08);
      this.bridge.hostEngine.kickDuoImpulse(0.26, 0.10, 0, 0);
      this.bridge.guestEngine.kickDuoImpulse(0.26, 0.10, 0, 0);
    } else if (next === 'pretend_groom') {
      this.pretendSecondFired = false;
      this.clearVisualOverrides();
      const geo = this.getLayoutGeometry();
      const leftEng = geo.hostIsLeft ? this.bridge.hostEngine : this.bridge.guestEngine;
      leftEng.triggerGroomDemo(-1);
      this.audio.playInnocentDing(-0.42);
      if (geo.hostIsLeft) {
        this.bridge.showHostBubble('今天爪子真干净 ✨', 2600, 'innocent');
      } else {
        this.bridge.showGuestBubble('今天爪子真干净 ✨', 2600, 'innocent');
      }
      this.audio.setStereoPurr(0.16, 0.16, 0.4);
    }

    this.bridge.onPhaseChange?.(next);
  }

  private spawnComicPop(x: number, y: number, text: string, color: string, size = 20, dur = 0.38): void {
    this.comicPops.push({
      x,
      y,
      vx: (Math.random() - 0.5) * 76,
      vy: -56 - Math.random() * 52,
      text,
      color,
      size,
      rot: (Math.random() - 0.5) * 0.42,
      t0: performance.now() / 1000,
      dur,
    });
  }

  private spawnImpactBurst(x: number, y: number, color: string): void {
    this.bursts.push({
      x,
      y,
      t0: performance.now() / 1000,
      dur: 0.22,
      rays: 7,
      color,
      rot0: Math.random() * Math.PI,
    });
  }

  private readonly tick = (nowMs: number): void => {
    const dt = clamp((nowMs - this.lastTs) / 1000, 0.001, 0.05);
    this.lastTs = nowMs;
    this.phaseTime += dt;

    const arr = this.bridge.getArrangement();
    const geo = this.getLayoutGeometry();

    // ── Gentle, infrequent auto-groom when cats idle side-by-side OR stacked! ──
    if (this.phase === 'idle') {
      if (this.autoEnabled && arr !== 'unavailable') {
        this.idleSec += dt;
        if (this.idleSec >= this.nextAutoSec) {
          this.triggeredByAuto = true;
          this.isReciprocalTurn = false;
          if (arr === 'stack-guest-top' || arr === 'stack-host-top') {
            // Stacked auto-groom: strictly top cat licks bottom cat, ZERO fight breakouts!
            this.activeMode = 'stacked';
            this.activeGroomerIsHost = arr === 'stack-host-top';
            this.willSnapThisRun = false;
          } else {
            this.activeMode = 'side-by-side';
            this.activeGroomerIsHost = this.nextManualGroomerIsHost;
            this.nextManualGroomerIsHost = !this.nextManualGroomerIsHost;
            this.willSnapThisRun = Math.random() < AUTO_SNAP_PROB;
          }
          this.enterPhase('approach');
        }
      } else {
        this.idleSec = 0;
      }
    }

    let hostPose: DuoChoreoPose | null = null;
    let guestPose: DuoChoreoPose | null = null;
    let hostShiftX = 0;
    let hostShiftY = 0;
    let guestShiftX = 0;
    let guestShiftY = 0;

    // ═══════════════════════════════════════════════════════════════════════════
    // BRANCH A: STACKED TOP-DOWN GROOMING (ONLY top cat licks bottom cat's crown!)
    // ═══════════════════════════════════════════════════════════════════════════
    if (this.activeMode === 'stacked' && (this.phase === 'approach' || this.phase === 'grooming' || this.phase === 'sweet_finish')) {
      if (this.phase === 'approach') {
        const u = clamp(this.phaseTime / 0.55, 0, 1);
        const e = smoothstep(0, 1, u);

        // Top cat gently lifts chin a touch & angles head downward toward bottom cat's crown
        const topPose: DuoChoreoPose = {
          active: true,
          headYaw: 0,
          headPitch: mix(0.08, 0.24, e),
          headRoll: 0.06 * e,
          gazeX: 0,
          gazeY: -0.78 * e,
          squint: e > 0.65,
          blush: 0.24 * e,
          tailSpeedBoost: 0.35,
        };
        const bottomPose: DuoChoreoPose = {
          active: true,
          headPitch: 0.05 * e,
          headRoll: -0.04 * e,
          squint: e > 0.6,
          blush: 0.36 * e,
          squash: 0.04 * e,
          tailSpeedBoost: 0.35,
        };

        if (this.activeGroomerIsHost) {
          hostPose = topPose;
          guestPose = bottomPose;
          hostShiftY = -5 * e;
        } else {
          guestPose = topPose;
          hostPose = bottomPose;
          guestShiftY = -5 * e;
        }

        this.audio.setStereoPurr(0.24 * e, 0.24 * e, 0.22);
        if (this.phaseTime >= 0.55) {
          this.enterPhase('grooming');
        }
      } else if (this.phase === 'grooming') {
        const totalDur = 3.85;
        const lickFreqHz = 1.65;
        this.groomLickPhase += dt * lickFreqHz * Math.PI * 2;
        const cycle = Math.floor(this.groomLickPhase / (Math.PI * 2));
        const frac = (this.groomLickPhase % (Math.PI * 2)) / (Math.PI * 2);

        const lickStroke = frac > 0.12 && frac < 0.84 ? Math.sin(((frac - 0.12) / 0.72) * Math.PI) : 0;
        const earPress = Math.pow(lickStroke, 0.85);
        // Alternate gently left/right across the bottom cat's crown & ear roots!
        const sweepSide: -1 | 1 = cycle % 2 === 0 ? -1 : 1;
        const smoothSweep = Math.sin(this.groomLickPhase * 0.5);

        const topPose: DuoChoreoPose = {
          active: true,
          squash: 0.02 + lickStroke * 0.06,
          headYaw: smoothSweep * 0.15,
          headPitch: 0.24 + lickStroke * 0.16,
          headRoll: smoothSweep * 0.13,
          gazeX: smoothSweep * 0.32,
          gazeY: -0.82,
          squint: true,
          blush: 0.38,
          lickTongue: lickStroke,
          lickSweepX: smoothSweep * 0.036,
          tailSpeedBoost: 0.6,
          tailWagBoost: 0.25,
        };

        // Bottom cat stays upright & blissful — ears melt alternately under the top cat's licks!
        const bottomPose: DuoChoreoPose = {
          active: true,
          squash: 0.07 + lickStroke * 0.07,
          headYaw: -smoothSweep * 0.06,
          headPitch: 0.06 + lickStroke * 0.05,
          headRoll: -smoothSweep * 0.08,
          gazeX: 0,
          gazeY: 0.25,
          happyArc: true,
          blush: 0.70,
          earPressL: sweepSide < 0 ? 0.22 + earPress * 0.78 : 0.14 + earPress * 0.26,
          earPressR: sweepSide > 0 ? 0.22 + earPress * 0.78 : 0.14 + earPress * 0.26,
          tailSpeedBoost: 0.85,
          tailWagBoost: 0.35,
        };

        // Top cat nods slightly downward into the crown with each lick; bottom cat squishes 2px happily!
        const topBobY = -6 + lickStroke * 6.5;
        const bottomBobY = lickStroke * 2.2;
        if (this.activeGroomerIsHost) {
          hostPose = topPose;
          guestPose = bottomPose;
          hostShiftY = topBobY;
          guestShiftY = bottomBobY;
        } else {
          guestPose = topPose;
          hostPose = bottomPose;
          guestShiftY = topBobY;
          hostShiftY = bottomBobY;
        }

        const breathWave = 0.82 + 0.18 * Math.sin(this.groomLickPhase * 0.5);
        this.audio.setStereoPurr(0.76 * breathWave, 0.76 * breathWave, 0.18);

        if (cycle !== this.lastLickCycle && frac >= 0.25) {
          this.lastLickCycle = cycle;
          this.audio.playLick(sweepSide * 0.18);

          const bottomEng = this.activeGroomerIsHost ? this.bridge.guestEngine : this.bridge.hostEngine;
          const earPos = bottomEng.getDuoEarWorldPos(sweepSide);
          bottomEng.kickDuoImpulse(0.20, 0.07, -sweepSide * 0.06, 0);

          if (cycle % 2 === 0) {
            bottomEng.spawnDuoFx(
              'heart',
              { x: earPos.x * 0.65, y: earPos.y + 0.22, z: earPos.z + 0.22 },
              { x: sweepSide * 0.12, y: 0.44, z: 0.04 },
              0.25,
              1.3,
            );
          } else {
            bottomEng.spawnDuoFx(
              'sparkle',
              { x: earPos.x * 0.7, y: earPos.y + 0.18, z: earPos.z + 0.24 },
              { x: sweepSide * 0.08, y: 0.30, z: 0.04 },
              0.22,
              0.92,
            );
          }
        }

        if (this.phaseTime >= totalDur) {
          this.enterPhase('sweet_finish');
        }
      } else if (this.phase === 'sweet_finish') {
        const u = clamp(this.phaseTime / 1.25, 0, 1);
        const ret = smoothstep(0.25, 1.0, u);
        const topPose: DuoChoreoPose = {
          active: true,
          headPitch: mix(0.20, 0.08, ret),
          headRoll: Math.sin(u * Math.PI) * 0.08,
          happyArc: u < 0.78,
          blush: 0.45 * (1 - ret * 0.7),
        };
        const bottomPose: DuoChoreoPose = {
          active: true,
          headRoll: -Math.sin(u * Math.PI) * 0.07,
          happyArc: u < 0.78,
          blush: 0.60 * (1 - ret * 0.7),
        };
        if (this.activeGroomerIsHost) {
          hostPose = topPose;
          guestPose = bottomPose;
          hostShiftY = -4 * (1 - ret);
        } else {
          guestPose = topPose;
          hostPose = bottomPose;
          guestShiftY = -4 * (1 - ret);
        }

        if (!this.sweetFinishFired && u > 0.25) {
          this.sweetFinishFired = true;
          const topEng = this.activeGroomerIsHost ? this.bridge.hostEngine : this.bridge.guestEngine;
          const hTop = topEng.getDuoHeadWorldPos();
          topEng.spawnDuoFx('heart', { x: hTop.x, y: hTop.y + 0.44, z: hTop.z + 0.2 }, { x: 0, y: 0.36, z: 0 }, 0.25, 1.2);
        }

        this.audio.setStereoPurr(0.48 * (1 - ret), 0.48 * (1 - ret), 0.22);
        if (this.phaseTime >= 1.25) {
          this.enterPhase('idle');
        }
      }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // BRANCH B: SIDE-BY-SIDE GROOMING & LIGHTNING PAW-SLAP FIGHT
    // ═══════════════════════════════════════════════════════════════════════════
    else {
      const groomerIsLeft = this.activeGroomerIsHost ? geo.hostIsLeft : !geo.hostIsLeft;
      const dir: -1 | 1 = groomerIsLeft ? 1 : -1;

      const groomNudgePx = clamp((geo.gapX - 102) * 0.52 + 10, 6, 70);
      const recvNudgePx = clamp((geo.gapX - 110) * 0.22, 0, 26);

      if (this.phase === 'approach') {
        const u = clamp(this.phaseTime / 0.65, 0, 1);
        const e = smoothstep(0, 1, u);

        const gShift = dir * groomNudgePx * e;
        const rShift = -dir * recvNudgePx * e;
        if (this.activeGroomerIsHost) {
          hostShiftX = gShift;
          guestShiftX = rShift;
        } else {
          guestShiftX = gShift;
          hostShiftX = rShift;
        }

        const groomPose: DuoChoreoPose = {
          active: true,
          shiftX: dir * 0.18 * e,
          hunchZ: 0.04 * e,
          squash: -0.05 * e,
          headYaw: dir * 0.54 * e,
          headPitch: -0.10 * e,
          headRoll: -dir * 0.15 * e,
          gazeX: dir * 0.72 * e,
          gazeY: 0.20 * e,
          squint: e > 0.7,
          blush: 0.24 * e,
          tailSpeedBoost: 0.4,
        };
        const recvPose: DuoChoreoPose = {
          active: true,
          shiftX: -dir * 0.10 * e,
          headYaw: -dir * 0.14 * e,
          headPitch: 0.07 * e,
          headRoll: dir * 0.24 * e,
          gazeX: -dir * 0.50 * e,
          gazeY: 0.04 * e,
          squint: e > 0.65,
          blush: 0.36 * e,
          tailSpeedBoost: 0.3,
        };
        if (this.activeGroomerIsHost) {
          hostPose = groomPose;
          guestPose = recvPose;
        } else {
          guestPose = groomPose;
          hostPose = recvPose;
        }

        this.audio.setStereoPurr(0.24 * e, 0.24 * e, 0.22);
        if (this.phaseTime >= 0.65) {
          this.enterPhase('grooming');
        }
      } else if (this.phase === 'grooming') {
        const totalDur = this.willSnapThisRun ? 3.2 : 3.7;
        const lickFreqHz = 1.72;
        this.groomLickPhase += dt * lickFreqHz * Math.PI * 2;
        const cycle = Math.floor(this.groomLickPhase / (Math.PI * 2));
        const frac = (this.groomLickPhase % (Math.PI * 2)) / (Math.PI * 2);

        const lickStroke = frac > 0.12 && frac < 0.84 ? Math.sin(((frac - 0.12) / 0.72) * Math.PI) : 0;
        const earPress = Math.pow(lickStroke, 0.85);

        const gShift = dir * (groomNudgePx + lickStroke * 4);
        const rShift = -dir * recvNudgePx + dir * lickStroke * 2;
        if (this.activeGroomerIsHost) {
          hostShiftX = gShift;
          guestShiftX = rShift;
        } else {
          guestShiftX = gShift;
          hostShiftX = rShift;
        }

        const steadyPaw = {
          x: dir * 0.44,
          y: 0.86 + lickStroke * 0.035,
          z: 0.46,
        };

        const groomPose: DuoChoreoPose = {
          active: true,
          shiftX: dir * (0.22 + lickStroke * 0.07),
          hunchZ: 0.06 + lickStroke * 0.025,
          squash: -0.07 - lickStroke * 0.03,
          headYaw: dir * (0.62 + lickStroke * 0.08),
          headPitch: -0.14 - lickStroke * 0.08,
          headRoll: -dir * (0.17 + lickStroke * 0.06),
          gazeX: dir * 0.72,
          gazeY: 0.24,
          squint: true,
          blush: 0.36,
          lickTongue: lickStroke,
          lickSweepX: dir * (0.055 + lickStroke * 0.04),
          leftPawWorld: dir < 0 ? steadyPaw : null,
          rightPawWorld: dir > 0 ? steadyPaw : null,
          tailSpeedBoost: 0.6,
          tailWagBoost: 0.25,
        };

        const recvPose: DuoChoreoPose = {
          active: true,
          shiftX: -dir * 0.12 + dir * lickStroke * 0.035,
          hunchZ: 0.01,
          squash: 0.07 + lickStroke * 0.04,
          headYaw: -dir * 0.14,
          headPitch: 0.11 + lickStroke * 0.05,
          headRoll: dir * (0.32 + lickStroke * 0.10),
          gazeX: -dir * 0.42,
          gazeY: -0.08,
          happyArc: true,
          blush: 0.68,
          earPressL: dir > 0 ? 0.18 + earPress * 0.82 : 0,
          earPressR: dir < 0 ? 0.18 + earPress * 0.82 : 0,
          earFlickL: dir < 0 ? Math.sin(this.groomLickPhase * 0.5) * 0.08 : 0,
          earFlickR: dir > 0 ? Math.sin(this.groomLickPhase * 0.5) * 0.08 : 0,
          tailSpeedBoost: 0.8,
          tailWagBoost: 0.35,
        };

        if (this.activeGroomerIsHost) {
          hostPose = groomPose;
          guestPose = recvPose;
        } else {
          guestPose = groomPose;
          hostPose = recvPose;
        }

        const breathWave = 0.82 + 0.18 * Math.sin(this.groomLickPhase * 0.5);
        const purrL = (groomerIsLeft ? 0.58 : 0.90) * breathWave;
        const purrR = (groomerIsLeft ? 0.90 : 0.58) * breathWave;
        this.audio.setStereoPurr(purrL, purrR, 0.18);

        if (cycle !== this.lastLickCycle && frac >= 0.25) {
          this.lastLickCycle = cycle;
          this.audio.playLick(-dir * 0.32);

          const recvEng = this.activeGroomerIsHost ? this.bridge.guestEngine : this.bridge.hostEngine;
          const earSide: -1 | 1 = dir > 0 ? -1 : 1;
          const earPos = recvEng.getDuoEarWorldPos(earSide);
          recvEng.kickDuoImpulse(0.16, 0.08, dir * 0.09, dir * 0.04);

          if (cycle % 2 === 0) {
            recvEng.spawnDuoFx(
              'heart',
              { x: earPos.x, y: earPos.y + 0.14, z: earPos.z + 0.18 },
              { x: (Math.random() - 0.5) * 0.16, y: 0.42, z: 0.04 },
              0.25,
              1.3,
            );
          } else {
            recvEng.spawnDuoFx(
              'sparkle',
              { x: earPos.x - dir * 0.08, y: earPos.y + 0.10, z: earPos.z + 0.22 },
              { x: -dir * 0.08, y: 0.28, z: 0.04 },
              0.22,
              0.92,
            );
          }
        }

        if (this.phaseTime >= totalDur) {
          this.enterPhase(this.willSnapThisRun ? 'snap' : 'sweet_finish');
        }
      } else if (this.phase === 'sweet_finish') {
        const u = clamp(this.phaseTime / 1.35, 0, 1);
        const ret = smoothstep(0.28, 1.0, u);
        const gShift = dir * groomNudgePx * (1 - ret);
        const rShift = -dir * recvNudgePx * (1 - ret);
        if (this.activeGroomerIsHost) {
          hostShiftX = gShift;
          guestShiftX = rShift;
        } else {
          guestShiftX = gShift;
          hostShiftX = rShift;
        }

        const cozyPose = (sign: -1 | 1): DuoChoreoPose => ({
          active: true,
          headYaw: -sign * 0.22 * (1 - ret),
          headRoll: sign * 0.14 * Math.sin(u * Math.PI),
          happyArc: u < 0.78,
          blush: 0.55 * (1 - ret * 0.7),
          tailSpeedBoost: 0.45 * (1 - ret),
        });
        hostPose = cozyPose(geo.hostIsLeft ? -1 : 1);
        guestPose = cozyPose(geo.hostIsLeft ? 1 : -1);

        if (!this.sweetFinishFired && u > 0.25) {
          this.sweetFinishFired = true;
          const hA = this.bridge.hostEngine.getDuoHeadWorldPos();
          const hB = this.bridge.guestEngine.getDuoHeadWorldPos();
          this.bridge.hostEngine.spawnDuoFx('heart', { x: hA.x, y: hA.y + 0.46, z: hA.z + 0.18 }, { x: 0.04, y: 0.34, z: 0 }, 0.24, 1.15);
          this.bridge.guestEngine.spawnDuoFx('heart', { x: hB.x, y: hB.y + 0.46, z: hB.z + 0.18 }, { x: -0.04, y: 0.34, z: 0 }, 0.24, 1.15);
        }

        this.audio.setStereoPurr(0.5 * (1 - ret), 0.5 * (1 - ret), 0.22);
        if (this.phaseTime >= 1.35) {
          this.enterPhase('idle');
        }
      } else if (this.phase === 'snap') {
        const u = clamp(this.phaseTime / 0.44, 0, 1);
        const jolt = Math.sin(u * Math.PI);
        const raise = smoothstep(0.18, 0.95, u);

        const fightOffset = clamp((132 - geo.gapX) * 0.42, -46, 12);
        const leftShift = -fightOffset * raise;
        const rightShift = fightOffset * raise;
        hostShiftX = geo.hostIsLeft ? leftShift : rightShift;
        guestShiftX = geo.hostIsLeft ? rightShift : leftShift;

        if (!this.snapBurstFired && u > 0.12) {
          this.snapBurstFired = true;
          const hA = this.bridge.hostEngine.getDuoHeadWorldPos();
          const hB = this.bridge.guestEngine.getDuoHeadWorldPos();
          const hd = geo.hostIsLeft ? -1 : 1;
          this.bridge.hostEngine.spawnDuoFx('sweat', { x: hA.x + hd * 0.36, y: hA.y + 0.26, z: hA.z + 0.22 }, { x: hd * 0.25, y: 0.38, z: 0.04 }, 0.20, 0.50);
          this.bridge.guestEngine.spawnDuoFx('sweat', { x: hB.x - hd * 0.36, y: hB.y + 0.26, z: hB.z + 0.22 }, { x: -hd * 0.25, y: 0.38, z: 0.04 }, 0.20, 0.50);
        }

        const makeSnapPose = (faceDir: -1 | 1, isRecipient: boolean): DuoChoreoPose => ({
          active: true,
          shiftX: -faceDir * 0.08 * raise,
          hunchZ: -0.07 * raise,
          squash: -0.08 * jolt,
          headYaw: faceDir * 0.46,
          headPitch: -0.05,
          headRoll: faceDir * 0.08 * raise,
          gazeX: faceDir * 0.92,
          gazeY: 0.06,
          airplaneEars: smoothstep(0, 0.28, u),
          angry: 0.92,
          wideEyes: 0.86 * (1 - u * 0.35),
          yowlMouth: isRecipient ? jolt * 0.95 : jolt * 0.35,
          angerMark: smoothstep(0.08, 0.45, u),
          leftPawWorld: { x: faceDir > 0 ? 0.14 : -0.34, y: mix(0.30, 0.94, raise), z: 0.58 },
          rightPawWorld: { x: faceDir > 0 ? 0.34 : -0.14, y: mix(0.30, 0.90, raise), z: 0.58 },
          tailSpeedBoost: 4.5,
          tailWagBoost: 0.9,
        });

        const hostFaceDir: -1 | 1 = geo.hostIsLeft ? 1 : -1;
        hostPose = makeSnapPose(hostFaceDir, !this.activeGroomerIsHost);
        guestPose = makeSnapPose(-hostFaceDir as -1 | 1, this.activeGroomerIsHost);

        if (this.phaseTime >= 0.44) {
          this.enterPhase('slap_fight');
        }
      } else if (this.phase === 'slap_fight') {
        const dur = 2.20;
        const inStandoff = this.phaseTime >= 0.82 && this.phaseTime < 1.00;
        const flurryFreq = this.phaseTime < 0.82 ? 11.2 : 13.0;
        if (!inStandoff) {
          this.slapPhase += dt * flurryFreq * Math.PI * 2;
        }

        const strikeIndex = Math.floor(this.slapPhase / Math.PI);
        const fightOffset = clamp((132 - geo.gapX) * 0.42, -46, 12);
        const leftShift = -fightOffset;
        const rightShift = fightOffset;
        hostShiftX = geo.hostIsLeft ? leftShift : rightShift;
        guestShiftX = geo.hostIsLeft ? rightShift : leftShift;

        const waveL1 = inStandoff ? 0.18 : 0.5 + 0.5 * Math.sin(this.slapPhase);
        const waveL2 = inStandoff ? 0.18 : 0.5 + 0.5 * Math.sin(this.slapPhase + Math.PI);
        const waveR1 = inStandoff ? 0.18 : 0.5 + 0.5 * Math.sin(this.slapPhase + Math.PI * 0.55);
        const waveR2 = inStandoff ? 0.18 : 0.5 + 0.5 * Math.sin(this.slapPhase + Math.PI * 1.55);
        const yOsc1 = Math.sin(this.slapPhase * 0.5) * 0.11;
        const yOsc2 = Math.cos(this.slapPhase * 0.5) * 0.10;
        const bodyJostle = inStandoff ? 0 : Math.sin(this.slapPhase) * 0.04;
        const headJostle = inStandoff ? 0 : Math.cos(this.slapPhase * 0.5) * 0.07;

        const leftCatPose: DuoChoreoPose = {
          active: true,
          shiftX: -0.09 + bodyJostle,
          hunchZ: -0.09,
          squash: inStandoff ? -0.05 : -0.03 + Math.abs(bodyJostle) * 0.6,
          headYaw: 0.46 + headJostle * 0.5,
          headPitch: -0.06 + (inStandoff ? -0.04 : 0),
          headRoll: 0.10 + headJostle,
          gazeX: 0.92,
          gazeY: 0.02,
          airplaneEars: 1.0,
          angry: 1.0,
          wideEyes: inStandoff ? 0.55 : 0.25,
          yowlMouth: !inStandoff && this.phaseTime > 1.04 && this.phaseTime < 1.36 ? 0.62 : 0,
          angerMark: 1.0,
          leftPawWorld: {
            x: mix(0.06, 0.48, waveL2),
            y: 0.94 + waveL2 * 0.16 + yOsc1,
            z: mix(0.52, 0.68, waveL2),
          },
          rightPawWorld: {
            x: mix(0.24, 0.58, waveL1),
            y: 0.88 + waveL1 * 0.18 - yOsc2,
            z: mix(0.52, 0.64, waveL1),
          },
          tailSpeedBoost: 5.5,
          tailWagBoost: 1.15,
        };

        const rightCatPose: DuoChoreoPose = {
          active: true,
          shiftX: 0.09 - bodyJostle,
          hunchZ: -0.09,
          squash: inStandoff ? -0.05 : -0.03 + Math.abs(bodyJostle) * 0.6,
          headYaw: -0.46 - headJostle * 0.5,
          headPitch: -0.06 + (inStandoff ? -0.04 : 0),
          headRoll: -0.10 - headJostle,
          gazeX: -0.92,
          gazeY: 0.02,
          airplaneEars: 1.0,
          angry: 1.0,
          wideEyes: inStandoff ? 0.55 : 0.25,
          yowlMouth: !inStandoff && this.phaseTime > 0.24 && this.phaseTime < 0.55 ? 0.66 : 0,
          angerMark: 1.0,
          leftPawWorld: {
            x: mix(-0.24, -0.58, waveR1),
            y: 0.90 + waveR1 * 0.18 + yOsc2,
            z: mix(0.52, 0.64, waveR1),
          },
          rightPawWorld: {
            x: mix(-0.06, -0.48, waveR2),
            y: 0.94 + waveR2 * 0.16 - yOsc1,
            z: mix(0.52, 0.68, waveR2),
          },
          tailSpeedBoost: 5.5,
          tailWagBoost: 1.15,
        };

        hostPose = geo.hostIsLeft ? leftCatPose : rightCatPose;
        guestPose = geo.hostIsLeft ? rightCatPose : leftCatPose;

        if (!inStandoff && strikeIndex !== this.lastSlapStrike) {
          this.lastSlapStrike = strikeIndex;
          const leftLead = strikeIndex % 2 === 0;
          this.setWindowOrder(geo.hostIsLeft ? leftLead : !leftLead);

          const intensity = this.phaseTime > 1.0 ? 1.0 : 0.85;
          this.audio.playPawSlap(leftLead ? -0.34 : 0.34, intensity);
          this.shakeAmp = Math.max(this.shakeAmp, this.phaseTime > 1.0 ? 3.6 : 2.6);

          const leftEng = geo.hostIsLeft ? this.bridge.hostEngine : this.bridge.guestEngine;
          const rightEng = geo.hostIsLeft ? this.bridge.guestEngine : this.bridge.hostEngine;
          if (leftLead) {
            rightEng.kickDuoImpulse(0.18, -0.06, -0.07, 0.06);
            leftEng.spawnDuoFx(
              strikeIndex % 3 === 0 ? 'bang' : 'clash',
              { x: 0.50, y: 0.96 + (Math.random() - 0.5) * 0.18, z: 0.70 },
              { x: 0.16, y: 0.22, z: 0.06 },
              0.24,
              0.22,
            );
          } else {
            leftEng.kickDuoImpulse(0.18, -0.06, 0.07, -0.06);
            rightEng.spawnDuoFx(
              strikeIndex % 3 === 0 ? 'bang' : 'clash',
              { x: -0.50, y: 0.96 + (Math.random() - 0.5) * 0.18, z: 0.70 },
              { x: -0.16, y: 0.22, z: 0.06 },
              0.24,
              0.22,
            );
          }

          const jx = (Math.random() - 0.5) * 28;
          const jy = (Math.random() - 0.5) * 26;
          const col = SLAP_COLORS[strikeIndex % SLAP_COLORS.length];
          this.spawnImpactBurst(geo.midX + jx, geo.midY + jy, col);
          const word = SLAP_WORDS[strikeIndex % SLAP_WORDS.length];
          this.spawnComicPop(geo.midX + jx, geo.midY + jy - 6, word, col, 21 + (strikeIndex % 3) * 3, 0.48);
        }

        if (this.phaseTime >= dur) {
          this.enterPhase('freeze_awkward');
        }
      } else if (this.phase === 'freeze_awkward') {
        const u = clamp(this.phaseTime / 0.48, 0, 1);
        if (!this.freezeBubbleFired && u > 0.14) {
          this.freezeBubbleFired = true;
          this.bridge.showHostBubble('……', 850, 'default');
          this.bridge.showGuestBubble('……', 850, 'default');
        }

        const lookCam = u > 0.46;
        const earFade = mix(0.55, 0.08, u);
        const makeFreeze = (faceDir: -1 | 1): DuoChoreoPose => ({
          active: true,
          headYaw: lookCam ? faceDir * 0.02 : faceDir * 0.24,
          headPitch: 0.01,
          headRoll: 0,
          gazeX: lookCam ? faceDir * 0.04 : faceDir * 0.65,
          gazeY: lookCam ? 0.12 : 0,
          airplaneEars: earFade,
          angry: 0,
          wideEyes: lookCam ? 0.22 : 0.10,
          angerMark: 0,
          leftPawWorld: null,
          rightPawWorld: null,
        });
        const hostFaceDir: -1 | 1 = geo.hostIsLeft ? 1 : -1;
        hostPose = makeFreeze(hostFaceDir);
        guestPose = makeFreeze(-hostFaceDir as -1 | 1);

        if (this.phaseTime >= 0.48) {
          this.enterPhase('pretend_groom');
        }
      } else if (this.phase === 'pretend_groom') {
        if (!this.pretendSecondFired && this.phaseTime >= 0.18) {
          this.pretendSecondFired = true;
          const rightEng = geo.hostIsLeft ? this.bridge.guestEngine : this.bridge.hostEngine;
          rightEng.triggerGroomDemo(1);
          this.audio.playInnocentDing(0.42);
          if (geo.hostIsLeft) {
            this.bridge.showGuestBubble('嗯，今天天气不错 🎵', 2600, 'innocent');
          } else {
            this.bridge.showHostBubble('嗯，今天天气不错 🎵', 2600, 'innocent');
          }
        }
        if (this.phaseTime >= 3.5) {
          this.enterPhase('idle');
        }
      }
    }

    // Apply 3D poses and subtle window offsets/shake during active choreography
    if (this.phase !== 'idle' && this.phase !== 'pretend_groom') {
      this.bridge.hostEngine.setDuoChoreoPose(hostPose);
      this.bridge.guestEngine.setDuoChoreoPose(guestPose);

      let shakeX = 0;
      let shakeY = 0;
      if (this.shakeAmp > 0.05) {
        this.shakeAmp *= Math.exp(-dt * 14);
        shakeX = (Math.random() - 0.5) * this.shakeAmp * 2;
        shakeY = (Math.random() - 0.5) * this.shakeAmp * 1.4;
      } else {
        this.shakeAmp = 0;
      }
      const hx = hostShiftX + shakeX;
      const hy = hostShiftY + shakeY;
      const gx = guestShiftX - shakeX;
      const gy = guestShiftY - shakeY * 0.8;
      if (this.bridge.setSocialOffsets) {
        this.bridge.setSocialOffsets(hx, hy, gx, gy);
      } else {
        this.bridge.hostWinEl.style.transform = `translate3d(${hx.toFixed(1)}px, ${hy.toFixed(1)}px, 0)`;
        this.bridge.guestWinEl.style.transform = `translate3d(${gx.toFixed(1)}px, ${gy.toFixed(1)}px, 0)`;
      }
    } else if (this.bridge.setSocialOffsets) {
      this.bridge.setSocialOffsets(0, 0, 0, 0);
    }

    this.renderFxOverlay(nowMs / 1000);
    this.rafId = requestAnimationFrame(this.tick);
  };

  private renderFxOverlay(nowSec: number): void {
    const w = this.bridge.fxCanvas.clientWidth || 1;
    const h = this.bridge.fxCanvas.clientHeight || 1;
    this.fxCtx.clearRect(0, 0, w, h);
    if (this.bursts.length === 0 && this.comicPops.length === 0) return;

    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      const u = (nowSec - b.t0) / b.dur;
      if (u >= 1) {
        this.bursts.splice(i, 1);
        continue;
      }
      this.fxCtx.save();
      this.fxCtx.translate(b.x, b.y);
      this.fxCtx.rotate(b.rot0 + u * 0.4);
      this.fxCtx.strokeStyle = b.color;
      this.fxCtx.globalAlpha = Math.sin(u * Math.PI) * 0.92;
      this.fxCtx.lineWidth = 2.8 * (1 - u * 0.5);
      this.fxCtx.lineCap = 'round';
      const rIn = 6 + u * 12;
      const rOut = 18 + u * 28;
      for (let k = 0; k < b.rays; k++) {
        const a = (k / b.rays) * Math.PI * 2;
        this.fxCtx.beginPath();
        this.fxCtx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
        this.fxCtx.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
        this.fxCtx.stroke();
      }
      this.fxCtx.restore();
    }

    for (let i = this.comicPops.length - 1; i >= 0; i--) {
      const p = this.comicPops[i];
      const u = (nowSec - p.t0) / p.dur;
      if (u >= 1) {
        this.comicPops.splice(i, 1);
        continue;
      }
      const age = nowSec - p.t0;
      const x = p.x + p.vx * age;
      const y = p.y + p.vy * age + 38 * age * age;
      const sc = u < 0.22 ? 0.55 + (u / 0.22) * 0.65 : 1.2 - ((u - 0.22) / 0.78) * 0.25;
      const alpha = u < 0.65 ? 1 : 1 - (u - 0.65) / 0.35;

      this.fxCtx.save();
      this.fxCtx.translate(x, y);
      this.fxCtx.rotate(p.rot);
      this.fxCtx.scale(sc, sc);
      this.fxCtx.globalAlpha = clamp(alpha, 0, 1);
      this.fxCtx.font = `900 ${p.size}px "PingFang SC", "Microsoft YaHei UI", system-ui, sans-serif`;
      this.fxCtx.textAlign = 'center';
      this.fxCtx.textBaseline = 'middle';
      this.fxCtx.lineJoin = 'round';
      this.fxCtx.lineWidth = 4.5;
      this.fxCtx.strokeStyle = '#111521';
      this.fxCtx.strokeText(p.text, 0, 0);
      this.fxCtx.fillStyle = p.color;
      this.fxCtx.fillText(p.text, 0, 0);
      this.fxCtx.restore();
    }
  }
}
