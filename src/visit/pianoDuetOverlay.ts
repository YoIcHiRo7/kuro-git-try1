import { BUILTIN_WEB_CATS } from '../builtinCats';
import { KuroCatEngine3D } from '../catEngine3d';
import type { CatSkinConfig } from '../catSkins';
import { ClassicalPianoPerformance, type PianoAttireId } from '../piano/pianoAudio';
import { PianoStage3D, type PianoCameraPresetId } from '../piano/pianoStage3d';
import {
  VisitAppearance3DController,
  appearanceHasHeadTopGear,
} from './visitAccessories3d';
import type { VisitCatAppearance } from './visitTypes';

export interface PianoDuetPartnerInfo {
  uid: string;
  nick: string;
  breed: string;
  role: 'host' | 'guest';
  demoMode: boolean;
  appearance?: VisitCatAppearance | null;
}

export interface PianoDuetCaptureCameraPose {
  azRad: number;
  elRad: number;
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  captureScale: number;
}

interface RenderableEngineInternals {
  renderer?: { render(scene: unknown, camera: unknown): void };
  scene?: { updateMatrixWorld?(force?: boolean): void };
  camera?: {
    fov: number;
    aspect: number;
    position: {
      clone(): { x: number; y: number; z: number };
      copy(v: unknown): void;
      set(x: number, y: number, z: number): void;
    };
    quaternion: {
      clone(): unknown;
      copy(q: unknown): void;
    };
    view?: {
      enabled: boolean;
      fullWidth: number;
      fullHeight: number;
      offsetX: number;
      offsetY: number;
      width: number;
      height: number;
    } | null;
    clearViewOffset(): void;
    setViewOffset(
      fullWidth: number,
      fullHeight: number,
      offsetX: number,
      offsetY: number,
      width: number,
      height: number,
    ): void;
    lookAt(x: number, y: number, z: number): void;
    updateMatrixWorld(force?: boolean): void;
  };
  catRoot?: { updateMatrixWorld(force?: boolean): void };
}

/**
 * Renders any live `KuroCatEngine3D` instance from an exact shared camera pose and immediately
 * composites its freshly-drawn WebGL framebuffer onto a target 2D canvas, then restores camera.
 * Keeps host & guest layers 100% pixel-aligned with zero `preserveDrawingBuffer` dependency.
 */
export function drawEngine3DWithSharedDuetPose(
  engine: KuroCatEngine3D,
  srcCanvas: HTMLCanvasElement,
  targetCtx: CanvasRenderingContext2D,
  outW: number,
  outH: number,
  pose: PianoDuetCaptureCameraPose,
): boolean {
  if (engine.isContextLost() || srcCanvas.width <= 0 || srcCanvas.height <= 0) {
    return false;
  }
  const intern = engine as unknown as RenderableEngineInternals;
  const renderer = intern.renderer;
  const scene = intern.scene;
  const camera = intern.camera;
  if (!renderer || !scene || !camera) {
    return false;
  }

  const savedPos = camera.position.clone();
  const savedQuat = camera.quaternion.clone();
  const savedView = camera.view?.enabled ? { ...camera.view } : null;

  try {
    const tanHalfFov = Math.tan((camera.fov * Math.PI) / 360);
    const aspectFitDist = 1.56 / (tanHalfFov * Math.max(0.55, camera.aspect));
    const dist = Math.max(8.1, aspectFitDist) / Math.max(0.25, pose.captureScale);
    if (savedView) {
      camera.clearViewOffset();
    }
    camera.position.set(
      pose.anchorX + Math.sin(pose.azRad) * Math.cos(pose.elRad) * dist,
      pose.anchorY + Math.sin(pose.elRad) * dist,
      pose.anchorZ + Math.cos(pose.azRad) * Math.cos(pose.elRad) * dist,
    );
    camera.lookAt(pose.anchorX, pose.anchorY, pose.anchorZ);
    camera.updateMatrixWorld(true);
    scene.updateMatrixWorld?.(true);
    intern.catRoot?.updateMatrixWorld(true);
    renderer.render(scene, camera);
    targetCtx.drawImage(srcCanvas, 0, 0, outW, outH);
    return true;
  } catch {
    return false;
  } finally {
    camera.position.copy(savedPos);
    camera.quaternion.copy(savedQuat);
    if (savedView) {
      camera.setViewOffset(
        savedView.fullWidth,
        savedView.fullHeight,
        savedView.offsetX,
        savedView.offsetY,
        savedView.width,
        savedView.height,
      );
    }
    camera.updateMatrixWorld(true);
    try {
      renderer.render(scene, camera);
    } catch {
      // ignore restore render errors
    }
  }
}

function resolveFallbackSkin(breed: string): CatSkinConfig {
  return (
    BUILTIN_WEB_CATS.find((c) => c.id === breed) ??
    BUILTIN_WEB_CATS.find((c) => c.id === 'orange-tabby') ??
    BUILTIN_WEB_CATS[0]
  );
}

/**
 * Lazy transparent 2nd-cat 3D pianist overlay rendered directly onto `#visit-piano-guest-canvas`
 * right on top of the real desktop 3D Concert Grand Piano (`#pet-canvas-3d`) with 100% accurate
 * depth occlusion (`colorWrite: false, depthWrite: true` on the piano lid/keybed!).
 * Zero extra memory when solo (disposed immediately when no friend is visiting or piano closes).
 */
export class PianoDuetOverlay {
  private canvas: HTMLCanvasElement;
  private guestEngine: KuroCatEngine3D | null = null;
  private guestAppearanceCtrl: VisitAppearance3DController | null = null;
  private guestPerf: ClassicalPianoPerformance | null = null;
  private guestStage: PianoStage3D | null = null;
  private syncTimer: number | null = null;
  private holdKeepAliveTimer: number | null = null;
  private readonly activePartnerHolds = new Map<
    number,
    { midi: number; hand: 'L' | 'R'; releaseAtMs: number }
  >();
  private active = false;
  private privacyMode = false;
  private currentSkinKey = '';
  private lastBreed = 'orange-tabby';
  private lastNick = '好友';
  private lastAppearance: VisitCatAppearance | null | undefined = null;
  private seatX = 0.56;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  public setPrivacyMode(active: boolean): void {
    this.privacyMode = Boolean(active);
    this.guestStage?.setPrivacyMode?.(this.privacyMode);
  }

  private resetGuestPawsToRestSpread(): void {
    if (!this.guestPerf) return;
    const { L, R } = this.guestPerf.paws;
    L.x = 0.24;
    L.targetX = 0.24;
    L.velX = 0;
    L.press = 0;
    L.onBlack = false;
    R.x = 0.76;
    R.targetX = 0.76;
    R.velX = 0;
    R.press = 0;
    R.onBlack = false;
  }

  public start(
    partner: PianoDuetPartnerInfo,
    cameraPreset: PianoCameraPresetId,
    attire: PianoAttireId,
    hostPerf: ClassicalPianoPerformance,
  ): void {
    const wasActive = this.active;
    const prevSeatX = this.seatX;
    const guestSeatX = partner.role === 'host' ? 0.56 : -0.56;
    this.seatX = guestSeatX;

    if (!this.guestEngine || !this.guestPerf || !this.guestStage) {
      try {
        this.guestEngine = new KuroCatEngine3D(this.canvas, {
          embedded: true,
          skipDesk: true,
          maxDprCap: 1.5,
        });
        this.guestAppearanceCtrl = new VisitAppearance3DController(this.guestEngine);
        this.guestPerf = new ClassicalPianoPerformance();
        this.guestPerf.synth.setMuted(true);
        this.guestPerf.setMode('free');
        this.guestStage = new PianoStage3D(this.guestEngine, this.canvas, this.guestPerf, {
          occluderOnly: true,
        });
      } catch (err) {
        console.warn('[pianoDuetOverlay] WebGL guest engine init failed:', err);
        this.dispose();
        return;
      }
    }

    const lastHitAt = Math.max(this.guestPerf.paws.L.lastHitAt, this.guestPerf.paws.R.lastHitAt);
    if (!wasActive || prevSeatX !== guestSeatX || performance.now() - lastHitAt > 1000) {
      this.resetGuestPawsToRestSpread();
    }

    this.guestPerf.setAttire(attire);
    this.applyAppearance(partner.breed, partner.nick, partner.appearance);
    this.canvas.classList.remove('hidden');
    this.guestEngine.resize();
    this.guestEngine.start();
    this.guestStage.setCameraPreset(cameraPreset, true);
    this.guestStage.start();
    this.guestStage.setPrivacyMode?.(this.privacyMode);
    this.guestStage.setDuetSeating(true, guestSeatX, true);
    this.guestStage.ensureDuetOccluderReady();
    this.active = true;

    // Gentle accompaniment mirror when chilling in non-rhythm mode so both cats play 4-hands duet!
    if (this.syncTimer !== null) window.clearInterval(this.syncTimer);
    this.syncTimer = window.setInterval(() => {
      if (!this.active || !this.guestPerf) return;
      if (hostPerf.mode === 'rhythm') return;
      if (this.privacyMode || !hostPerf.catAutoPlaying) return;
      const hand: 'L' | 'R' = Math.random() < 0.5 ? 'L' : 'R';
      const midi =
        hand === 'L'
          ? 52 + Math.floor(Math.random() * 10)
          : 64 + Math.floor(Math.random() * 12);
      this.guestPerf.triggerKey(midi, {
        hand,
        vel: 0.78,
        source: 'cat',
        autoHoldMs: 220,
        spawnParticle: false,
      });
    }, 340);
  }

  public applyAppearance(
    breed: string,
    nick: string,
    appearance?: VisitCatAppearance | null,
  ): void {
    this.lastBreed = breed;
    this.lastNick = nick;
    this.lastAppearance = appearance;
    if (!this.guestEngine) return;

    const attire: PianoAttireId = this.guestPerf?.attire ?? 'none';
    const suppressNeck = attire !== 'none';
    const hasCustomHeadTop = appearanceHasHeadTopGear(appearance);
    const hasWardrobeHeadTop = Boolean(
      appearance?.accessories?.headTop ||
        appearance?.accessories?.communityCodes?.headTop ||
        appearance?.accessories?.customSlotShortCodes?.headTop,
    );
    const key = `${attire}|${breed}|${nick}|${JSON.stringify(appearance ?? null)}`;
    if (key === this.currentSkinKey) return;
    this.currentSkinKey = key;

    if (!this.guestAppearanceCtrl) {
      this.guestAppearanceCtrl = new VisitAppearance3DController(this.guestEngine);
    }

    const effectiveAppearance: VisitCatAppearance | null | undefined =
      appearance && suppressNeck
        ? {
            ...appearance,
            collar: 'none',
            nameTag: { enabled: false, name: '' },
          }
        : appearance;

    this.guestAppearanceCtrl.apply(effectiveAppearance, {
      fallbackSkin: resolveFallbackSkin(breed),
      fallbackNick: suppressNeck ? undefined : nick,
      fallbackCollar: suppressNeck ? 'none' : breed === 'orange-tabby' ? 'pink' : 'blue',
      fallbackTagMaterial: 'gold',
      suppressNeck,
      // Keep solo PianoStage3D behavior: show custom head accessories/santaHat/crown,
      // and avoid stacking engine santaHat/crown on top of an explicit wardrobe headTop item.
      suppressEngineHeadgear: hasCustomHeadTop && hasWardrobeHeadTop,
      onOpen3DChanged: () => {
        if (this.active && this.guestStage) {
          this.guestStage.syncPerformerVisibility?.();
          this.guestStage.ensureDuetOccluderReady();
        }
      },
    });

    if (suppressNeck) {
      this.guestEngine.setCollar('none');
      this.guestEngine.setNameTag({ enabled: false, name: '' });
    }
    if (this.active && this.guestStage) {
      this.guestStage.syncPerformerVisibility?.();
      this.guestStage.ensureDuetOccluderReady();
    }
  }

  public syncCamera(preset: PianoCameraPresetId, instant = false): void {
    if (!this.active || !this.guestStage) return;
    this.guestStage.setCameraPreset(preset, instant);
  }

  public syncAttire(attire: PianoAttireId): void {
    if (!this.active || !this.guestPerf) return;
    this.guestPerf.setAttire(attire);
    this.applyAppearance(this.lastBreed, this.lastNick, this.lastAppearance);
  }

  public resize(): void {
    if (!this.active || !this.guestEngine) return;
    this.guestEngine.resize();
  }

  public captureFrameDataUrl(): string | null {
    if (!this.active || !this.guestEngine) return null;
    this.guestStage?.ensureDuetOccluderReady();
    return this.guestEngine.captureFrameDataUrl();
  }

  /** Renders the guest cat from the exact shared duet pose straight onto a compositing 2D canvas. */
  public drawWithSharedDuetPose(
    targetCtx: CanvasRenderingContext2D,
    outW: number,
    outH: number,
    pose: PianoDuetCaptureCameraPose,
  ): boolean {
    if (!this.active || !this.guestEngine) return false;
    this.guestStage?.ensureDuetOccluderReady();
    return drawEngine3DWithSharedDuetPose(
      this.guestEngine,
      this.canvas,
      targetCtx,
      outW,
      outH,
      pose,
    );
  }

  private ensureHoldKeepAliveTimer(): void {
    if (this.holdKeepAliveTimer !== null) return;
    this.holdKeepAliveTimer = window.setInterval(() => {
      if (!this.active || !this.guestPerf || this.activePartnerHolds.size === 0) {
        if (this.holdKeepAliveTimer !== null) {
          window.clearInterval(this.holdKeepAliveTimer);
          this.holdKeepAliveTimer = null;
        }
        return;
      }
      const now = performance.now();
      const expiredLanes: number[] = [];
      for (const [lane, hold] of this.activePartnerHolds.entries()) {
        if (now >= hold.releaseAtMs) {
          expiredLanes.push(lane);
          continue;
        }
        const ks = this.guestPerf.keyStates.get(hold.midi);
        if (ks) {
          ks.pressed = true;
          ks.pressAmt = Math.max(ks.pressAmt, 0.9);
          ks.glow = Math.max(ks.glow, 0.75);
          ks.autoReleaseAt = hold.releaseAtMs;
        }
        const paw = this.guestPerf.paws[hold.hand];
        paw.lastHitAt = now;
        paw.press = Math.max(paw.press, 0.94);
      }
      for (const lane of expiredLanes) {
        this.releasePartnerKey(lane);
      }
    }, 55);
  }

  public triggerPartnerKey(lane: number, midi: number, holdMs?: number): void {
    this.pulsePartnerKey(midi, lane, holdMs);
  }

  public pulsePartnerKey(midi: number, lane?: number, holdMs?: number): void {
    if (!this.active || !this.guestPerf) return;
    const hand: 'L' | 'R' = lane !== undefined ? (lane % 2 === 0 ? 'L' : 'R') : midi < 66 ? 'L' : 'R';
    // Keep visual left/right paws naturally distributed on their own halves of the guest cat's range
    let visualMidi = Math.round(midi);
    if (hand === 'L') {
      while (visualMidi > 62) visualMidi -= 12;
      while (visualMidi < 50) visualMidi += 12;
    } else {
      while (visualMidi < 63) visualMidi += 12;
      while (visualMidi > 75) visualMidi -= 12;
    }

    if (lane !== undefined) {
      const prev = this.activePartnerHolds.get(lane);
      if (prev && prev.midi !== visualMidi) {
        this.guestPerf.releaseKey(prev.midi);
      }
      this.activePartnerHolds.delete(lane);
    }

    const effectiveHoldMs = holdMs ? Math.max(180, Math.min(6000, holdMs)) : 180;
    this.guestPerf.triggerKey(visualMidi, {
      hand,
      vel: 0.92,
      source: 'player',
      autoHoldMs: effectiveHoldMs,
      spawnParticle: false,
    });

    if (lane !== undefined && holdMs && holdMs > 200) {
      const releaseAtMs = performance.now() + effectiveHoldMs;
      const ks = this.guestPerf.keyStates.get(visualMidi);
      if (ks) {
        ks.pressed = true;
        ks.autoReleaseAt = releaseAtMs;
      }
      this.activePartnerHolds.set(lane, { midi: visualMidi, hand, releaseAtMs });
      this.ensureHoldKeepAliveTimer();
    } else if (this.activePartnerHolds.size === 0 && this.holdKeepAliveTimer !== null) {
      window.clearInterval(this.holdKeepAliveTimer);
      this.holdKeepAliveTimer = null;
    }
  }

  public releasePartnerKey(lane: number): void {
    const hold = this.activePartnerHolds.get(lane);
    this.activePartnerHolds.delete(lane);
    if (this.activePartnerHolds.size === 0 && this.holdKeepAliveTimer !== null) {
      window.clearInterval(this.holdKeepAliveTimer);
      this.holdKeepAliveTimer = null;
    }
    if (!hold || !this.guestPerf) return;
    this.guestPerf.releaseKey(hold.midi);
    let handStillHeld = false;
    for (const other of this.activePartnerHolds.values()) {
      if (other.hand === hold.hand) {
        handStillHeld = true;
        break;
      }
    }
    if (!handStillHeld) {
      this.guestPerf.paws[hold.hand].lastHitAt = performance.now() - 250;
    }
  }

  public getSeatX(): number {
    return this.seatX;
  }

  public stop(): void {
    if (this.syncTimer !== null) {
      window.clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.holdKeepAliveTimer !== null) {
      window.clearInterval(this.holdKeepAliveTimer);
      this.holdKeepAliveTimer = null;
    }
    this.activePartnerHolds.clear();
    this.active = false;
    this.canvas.classList.add('hidden');
    if (this.guestStage) {
      this.guestStage.stop();
      this.guestStage.dispose();
      this.guestStage = null;
    }
    if (this.guestAppearanceCtrl) {
      this.guestAppearanceCtrl.dispose();
      this.guestAppearanceCtrl = null;
    }
    if (this.guestPerf) {
      this.guestPerf.dispose();
      this.guestPerf = null;
    }
    if (this.guestEngine) {
      this.guestEngine.stop();
      this.guestEngine.dispose();
      this.guestEngine = null;
      // Collapse backing store immediately to free 100% of GPU swapchains, then replace the
      // context-lost <canvas> so subsequent piano duets always get a healthy WebGL context
      const oldCanvas = this.canvas;
      oldCanvas.width = 0;
      oldCanvas.height = 0;
      const fresh = document.createElement('canvas');
      fresh.id = oldCanvas.id || 'visit-piano-guest-canvas';
      fresh.className = 'visit-piano-guest-canvas hidden';
      fresh.width = 0;
      fresh.height = 0;
      oldCanvas.replaceWith(fresh);
      this.canvas = fresh;
    } else {
      this.canvas.width = 0;
      this.canvas.height = 0;
    }
    this.currentSkinKey = '';
  }

  public dispose(): void {
    this.stop();
  }
}
