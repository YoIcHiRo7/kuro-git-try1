import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { catAudio } from '../audio';
import { BUILTIN_WEB_CATS } from '../builtinCats';
import { KuroCatEngine3D } from '../catEngine3d';
import { disposeCatDeskOccluderCache, setCatDeskRenderMode } from '../core/catRigPort';
import {
  GuestCompanionStage,
  computeCatVisualBounds,
  computeGuestUntransformedCrownOffsetX,
} from './guestCompanionStage';
import { VisitAppearance3DController, clearVisitPlazaSkinCache } from './visitAccessories3d';
import { TREAT_FLAVOR_META } from './visitToys';
import {
  VISIT_GUEST_EVENT_ACTION,
  VISIT_GUEST_EVENT_DOCK,
  VISIT_GUEST_EVENT_DRAG,
  VISIT_GUEST_EVENT_FX,
  VISIT_GUEST_EVENT_RIDE,
  VISIT_GUEST_EVENT_SYNC,
  VISIT_GUEST_PROP_META,
  normalizeVisitGuestProp,
  type VisitFriendExchangeState,
  type VisitGuestActionPayload,
  type VisitGuestDockMode,
  type VisitGuestFxPayload,
  type VisitGuestProp,
  type VisitGuestRidePayload,
  type VisitGuestSyncPayload,
} from './visitTypes';

interface GuestShadowRig {
  catShadow?: { visible: boolean };
}

// Remote-typing synthetic VKs partitioned by screen side (in 'cat' orientation, Q..G is screen-RIGHT and Y..M is screen-LEFT!)
const CO_TYPE_LOW_U_VKS = [0x51, 0x57, 0x45, 0x52, 0x54, 0x41, 0x53, 0x44, 0x46, 0x47, 0x5a, 0x58, 0x43, 0x56];
const CO_TYPE_HIGH_U_VKS = [0x59, 0x55, 0x49, 0x4f, 0x50, 0x48, 0x4a, 0x4b, 0x4c, 0x4e, 0x4d];
// Exact 3D keyboard-plane world-X shift matching `visit_guest_window.rs` co-type offset (`0.30 * gw` -> `0.30 * 2.9784 = 0.894`)
const CO_TYPE_BOARD_WORLD_SHIFT = 0.894;
const VISIT_GUEST_EVENT_HOVER_WAKE = 'kuro-visit-guest-hover-wake';
const VISIT_GUEST_EVENT_PILL_OWNER = 'kuro-visit-pill-owner';
const VISIT_GUEST_EVENT_UI_STATE = 'kuro-visit-guest-ui-state';

type ExtendedVisitGuestSyncPayload = VisitGuestSyncPayload & {
  mainHasInviteCard?: boolean;
  dockSide?: string;
  nearMain?: boolean;
};

if (!document.getElementById('vg-dynamic-coordination-style')) {
  const styleEl = document.createElement('style');
  styleEl.id = 'vg-dynamic-coordination-style';
  styleEl.textContent = `
    .vg-root.vg-main-invite-active .vg-mode-chip,
    .vg-root.vg-main-invite-active:hover .vg-mode-chip {
      opacity: 0 !important;
      visibility: hidden !important;
      pointer-events: none !important;
    }
    .vg-root.vg-pill-suppressed .vg-pill,
    .vg-root.vg-pill-suppressed:hover .vg-pill,
    .vg-root.vg-pill-suppressed .vg-pill.is-awake,
    .vg-root.vg-pill-yielded .vg-pill,
    .vg-root.vg-pill-yielded:hover .vg-pill,
    .vg-root.vg-pill-yielded .vg-pill.is-awake {
      opacity: 0 !important;
      visibility: hidden !important;
      pointer-events: none !important;
    }
    .vg-stage {
      cursor: default !important;
    }
    .vg-stage.vg-cat-hovered {
      cursor: grab !important;
    }
    .vg-root.is-dragging .vg-stage,
    .vg-stage.vg-cat-hovered:active {
      cursor: grabbing !important;
    }
  `;
  document.head.appendChild(styleEl);
}

const rootEl = document.getElementById('vg-root') as HTMLElement;
const stageEl = document.getElementById('vg-stage') as HTMLElement;
const canvasEl = document.getElementById('vg-canvas') as HTMLCanvasElement;
const bubbleEl = document.getElementById('vg-bubble') as HTMLElement;
const dropPreviewEl = document.getElementById('vg-drop-preview') as HTMLElement;
const modeChipEl = document.getElementById('vg-mode-chip') as HTMLElement;
const pillEl = document.getElementById('vg-pill') as HTMLElement;
const btnPoseEl = document.getElementById('vg-btn-pose') as HTMLButtonElement;
const btnCoTypeEl = document.getElementById('vg-btn-cotype') as HTMLButtonElement;
const btnStackEl = document.getElementById('vg-btn-stack') as HTMLButtonElement;
const btnSnapBackEl = document.getElementById('vg-btn-snap-back') as HTMLButtonElement;
const btnFreeEl = document.getElementById('vg-btn-free') as HTMLButtonElement;
const btnPropEl = document.getElementById('vg-btn-prop') as HTMLButtonElement;
const btnChatEl = document.getElementById('vg-btn-chat') as HTMLButtonElement;
const btnPianoEl = document.getElementById('vg-btn-piano') as HTMLButtonElement;
const btnToysEl = document.getElementById('vg-btn-toys') as HTMLButtonElement;
const btnLeaveEl = document.getElementById('vg-btn-leave') as HTMLButtonElement;
const posePopEl = document.getElementById('vg-pose-popover') as HTMLElement;
const toysPopEl = document.getElementById('vg-toys-popover') as HTMLElement;
const propPopEl = document.getElementById('vg-prop-popover') as HTMLElement;
const chatPopEl = document.getElementById('vg-chat-popover') as HTMLElement;
const chatRowEl = document.getElementById('vg-chat-row') as HTMLElement;
const presetWrapEl = document.getElementById('vg-preset-wrap') as HTMLElement;
const btnReqFriendEl = document.getElementById('vg-btn-req-friend') as HTMLButtonElement;
const friendBannerEl = document.getElementById('vg-friend-banner') as HTMLElement;
const friendBannerTextEl = document.getElementById('vg-friend-banner-text') as HTMLElement;
const btnFriendAcceptEl = document.getElementById('vg-btn-friend-accept') as HTMLButtonElement;
const btnFriendDeclineEl = document.getElementById('vg-btn-friend-decline') as HTMLButtonElement;
const chatInputEl = document.getElementById('vg-chat-input') as HTMLInputElement;

function bootstrapVisitGuestWindow(): void {
let engine: KuroCatEngine3D;
try {
  engine = new KuroCatEngine3D(canvasEl, {
    embedded: true,
    skipDesk: false,
    maxDprCap: 1.5,
  });
} catch (err) {
  console.error('[visit-guest] WebGL init failed:', err);
  if (bubbleEl) {
    bubbleEl.textContent = '⚠️ 3D 渲染暂不可用，请检查显卡驱动或 WebGL 支持';
    bubbleEl.classList.remove('hidden');
  }
  return;
}
engine.showKeyBubbles = false;
engine.onInteractionSync = (ev) => {
  if (ev.kind === 'emotion' && ev.emotion === 'dizzy') {
    showBubble('🌀 呜哇晃晕啦…天旋地转喵~', 2800);
  }
};
if (!document.hidden) {
  engine.start();
}

// Right-clicking anywhere on the guest cat opens the KuroCat menu cleanly beside the guest window (left or right).
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  setActivePopover('none');
  wakePill();
  void invoke('open_context_menu', { anchorWindow: 'visit-guest' }).catch(() => {
    void invoke('open_context_menu').catch(() => {});
  });
});

// Zero-keyboard 3D companion stage for separated guest cat (cushion / book / latte / scratcher / pure)
const companion = new GuestCompanionStage(engine);
companion.setPropMode('cushion');
companion.setActivity('idle');

// Full 3D wardrobe/accessories/plaza-parts controller for the visiting friend cat!
const appearanceCtrl = new VisitAppearance3DController(engine);

let guestWindowOpen = !document.hidden;
let guestSyncActive = true;
let guestGpuSleeping = document.hidden;
let companionRafId: number | null = null;
let guestDisposed = false;
let lastSyncPayload: ExtendedVisitGuestSyncPayload | null = null;

function stopCompanionLoop(): void {
  if (companionRafId !== null) {
    cancelAnimationFrame(companionRafId);
    companionRafId = null;
  }
}

function startCompanionLoop(): void {
  if (guestDisposed || guestGpuSleeping || companionRafId !== null) return;
  lastCompanionTs = performance.now();
  companionRafId = requestAnimationFrame(tickGuestCompanion);
}

function syncGuestRenderPowerState(fromApplySync = false): void {
  if (guestDisposed) return;
  const shouldSleep = document.hidden || !guestWindowOpen || !guestSyncActive;
  if (shouldSleep === guestGpuSleeping) return;
  guestGpuSleeping = shouldSleep;
  if (shouldSleep) {
    stopCompanionLoop();
    lastAppearanceApplyKey = '';
    engine.stop();
    engine.releaseCachedResources();
  } else {
    lastAppearanceApplyKey = '';
    engine.start();
    engine.resize();
    startCompanionLoop();
    if (!fromApplySync && lastSyncPayload && guestSyncActive) {
      applySyncPayload(lastSyncPayload);
    }
  }
}

document.addEventListener('visibilitychange', () => {
  syncGuestRenderPowerState();
});

window.addEventListener('beforeunload', () => {
  if (guestDisposed) return;
  guestDisposed = true;
  stopCompanionLoop();
  appearanceCtrl.dispose();
  companion.dispose();
  clearVisitPlazaSkinCache();
  disposeCatDeskOccluderCache(engine);
  engine.dispose();
});

let currentMode: VisitGuestDockMode = 'beside';
let currentDockSide = 'right';
let currentKbOrientation: 'cat' | 'viewer' = 'cat';
let currentGuestProp: VisitGuestProp = 'cushion';
let currentIsOpen3D = false;
let isDraggingGuest = false;
let currentDropPreview = '';
let mainHasInviteCard = false;
let guestNearMain = true;
let guestPointerHovered = false;
let pillYieldedToMain = false;
let guestPillHovered = false;
let lastEmittedInteractiveUiOpen: boolean | null = null;
let lastAppearanceApplyKey = '';
// 60fps real-time host head-crown riding state (1:1 port of visitDemoMain.ts tickStackedRiderFollow!)
let rideActive = false;
let rideTargetX = 0;
let rideTargetY = 0;
let rideTargetRoll = 0;
let rideTargetTiltZ = 0;
let rideX = 0;
let rideY = 0;
let rideRoll = 0;
let currentDisplayName = '好友猫';
let currentAnonymous = false;
let currentFreeChatUnlocked = true;
let currentFriendState: VisitFriendExchangeState = 'friends';
let currentFriendReqUsed = false;
let currentIncomingReqNick = '';
let bubbleTimer: number | null = null;
let modeChipTimer: number | null = null;
let purrTimer: number | null = null;
let pillAwakeTimer: number | null = null;
type VgPopoverKind = 'none' | 'pose' | 'prop' | 'toys' | 'chat';
let activePopover: VgPopoverKind = 'none';
let dragArmed: { x: number; y: number; started: boolean } | null = null;
let lastHoverPt: { x: number; y: number } | null = null;
let lastPetMoveSentAt = 0;
let lastCursorSentAt = 0;
let lastCursorNorm: { x: number; y: number; act: string } | null = null;
let tailPokeTimes: number[] = [];

function emitAction(payload: VisitGuestActionPayload): void {
  void emit(VISIT_GUEST_EVENT_ACTION, payload).catch(() => {});
}

function isGuestPillSuppressed(): boolean {
  if (currentMode !== 'free' && currentMode !== 'edge-left' && currentMode !== 'edge-right') {
    return true;
  }
  return guestNearMain;
}

function isGuestInteractiveUiOpen(): boolean {
  if (isDraggingGuest) return false;
  if (activePopover !== 'none') return true;
  if (!friendBannerEl.classList.contains('hidden')) return true;
  if (!isGuestPillSuppressed() && !pillYieldedToMain && (pillEl.classList.contains('is-awake') || guestPillHovered)) {
    return true;
  }
  return false;
}

function syncGuestInteractiveUiState(force = false): void {
  const open = isGuestInteractiveUiOpen();
  if (!force && open === lastEmittedInteractiveUiOpen) return;
  lastEmittedInteractiveUiOpen = open;
  void emit(VISIT_GUEST_EVENT_UI_STATE, { interactiveUiOpen: open }).catch(() => {});
}

function syncGuestPillSuppression(): void {
  const suppressed = isGuestPillSuppressed();
  rootEl.classList.toggle('vg-pill-suppressed', suppressed);
  if (suppressed) {
    guestPillHovered = false;
    pillEl.classList.remove('is-awake');
    if (pillAwakeTimer !== null) {
      window.clearTimeout(pillAwakeTimer);
      pillAwakeTimer = null;
    }
    if (activePopover !== 'none') {
      setActivePopover('none');
    }
  }
  syncGuestInteractiveUiState();
}

function setMainInviteCardActive(active: boolean): void {
  if (active === mainHasInviteCard) return;
  mainHasInviteCard = active;
  rootEl.classList.toggle('vg-main-invite-active', active);
  if (active) {
    modeChipEl.classList.remove('is-flash');
    if (modeChipTimer !== null) {
      window.clearTimeout(modeChipTimer);
      modeChipTimer = null;
    }
  }
}

function notifyMainGuestHover(hovered: boolean): void {
  void emit(VISIT_GUEST_EVENT_HOVER_WAKE, { hovered }).catch(() => {});
}

function isSeparatedCompanionMode(mode: VisitGuestDockMode): boolean {
  return mode === 'beside' || mode === 'free';
}

function isGuestEdgePeeking(mode = currentMode, side = currentDockSide): boolean {
  return (
    mode === 'edge-left' ||
    mode === 'edge-right' ||
    ((mode === 'stack' || mode === 'stack-host-top') &&
      (side === 'stack-edge-left' || side === 'stack-edge-right'))
  );
}

function setDeskAndShadowForMode(mode: VisitGuestDockMode, side = currentDockSide): void {
  const shadowRig = engine as unknown as GuestShadowRig;
  if (isDraggingGuest) {
    // While picked up by the scruff, ALWAYS clear chin-rest, hide cushion/prop, and hide floor shadow!
    setCatDeskRenderMode(engine, 'hidden');
    if (shadowRig.catShadow) shadowRig.catShadow.visible = false;
    engine.setCoTypeOffset(0, 0);
    engine.setChinRestPose(false);
    engine.setPeekEdge('none');
    companion.setActive(false);
    return;
  }
  const separated = isSeparatedCompanionMode(mode);
  const isCoType = mode === 'co-type';
  const showDesk = mode === 'stack-host-top';
  const isStackEdgeLeft = (mode === 'stack' || mode === 'stack-host-top') && side === 'stack-edge-left';
  const isStackEdgeRight = (mode === 'stack' || mode === 'stack-host-top') && side === 'stack-edge-right';
  if (showDesk && !isStackEdgeLeft && !isStackEdgeRight) {
    setCatDeskRenderMode(engine, 'visible');
    engine.setCoTypeOffset(0, 0);
  } else if (isCoType) {
    // Transparent depth-only occluder keyboard shifted 1:1 onto the host's visible 3D keyboard!
    setCatDeskRenderMode(engine, 'occluder');
    engine.setCoTypeOffset(0, side === 'left' ? CO_TYPE_BOARD_WORLD_SHIFT : -CO_TYPE_BOARD_WORLD_SHIFT);
  } else {
    setCatDeskRenderMode(engine, 'hidden');
    engine.setCoTypeOffset(0, 0);
  }
  if (shadowRig.catShadow) shadowRig.catShadow.visible = (showDesk && !isStackEdgeLeft && !isStackEdgeRight) || separated;
  engine.setChinRestPose(mode === 'stack' && !isStackEdgeLeft && !isStackEdgeRight);
  if (mode === 'edge-left' || isStackEdgeLeft) {
    engine.setPeekEdge('left');
  } else if (mode === 'edge-right' || isStackEdgeRight) {
    engine.setPeekEdge('right');
  } else {
    engine.onWindowCursor(0.5, 0.5, false);
    engine.setPeekEdge('none');
  }
  companion.setActive(separated && !currentIsOpen3D);
  // Keep prop button ALWAYS clickable (even in stack / co-type / edge modes) so choosing any prop
  // seamlessly auto-detaches into side-by-side companion mode and equips the prop immediately!
  btnPropEl.classList.toggle('hidden', currentIsOpen3D);
}

function beginGuestScruffDrag(): void {
  if (isDraggingGuest) return;
  if (isGuestEdgePeeking()) {
    engine.onWindowCursor(0.5, 0.5, false);
  }
  isDraggingGuest = true;
  stageEl.classList.remove('vg-cat-hovered');
  if (guestPointerHovered) {
    guestPointerHovered = false;
    notifyMainGuestHover(false);
  }
  currentMode = 'free';
  currentDockSide = 'free';
  rootEl.dataset.mode = 'free';
  rootEl.classList.add('is-dragging');
  setActivePopover('none');
  syncGuestInteractiveUiState();
  setCatDeskRenderMode(engine, 'hidden');
  const shadowRig = engine as unknown as GuestShadowRig;
  if (shadowRig.catShadow) shadowRig.catShadow.visible = false;
  // Instantly exit Chin-Rest pose & hide cushion/prop the moment the cat is picked up!
  rideActive = false;
  rideTargetX = 0;
  rideTargetY = 0;
  rideTargetRoll = 0;
  rideTargetTiltZ = 0;
  rideX = 0;
  rideY = 0;
  rideRoll = 0;
  canvasEl.classList.remove('is-riding');
  canvasEl.style.transform = '';
  engine.setChinRestRideRoll(0);
  engine.setCoTypeOffset(0, 0);
  engine.setChinRestPose(false);
  engine.setPeekEdge('none');
  companion.setActive(false);
  engine.setDragging(true);
}

function setDropPreview(preview: string): void {
  const next = preview || '';
  if (next === currentDropPreview) return;
  currentDropPreview = next;
  if (next === 'stack') {
    dropPreviewEl.textContent = '🐱 松手叠叠乐';
    dropPreviewEl.dataset.intent = 'stack';
    dropPreviewEl.classList.remove('hidden');
  } else if (next === 'co-type') {
    dropPreviewEl.textContent = '⌨️ 松手一起敲键盘';
    dropPreviewEl.dataset.intent = 'co-type';
    dropPreviewEl.classList.remove('hidden');
  } else if (next === 'edge-left' || next === 'edge-right') {
    dropPreviewEl.textContent = '👀 松手贴边探头';
    dropPreviewEl.dataset.intent = 'edge';
    dropPreviewEl.classList.remove('hidden');
  } else {
    dropPreviewEl.classList.add('hidden');
    delete dropPreviewEl.dataset.intent;
  }
}

function endGuestScruffDrag(): void {
  setDropPreview('');
  if (!isDraggingGuest) return;
  isDraggingGuest = false;
  rootEl.classList.remove('is-dragging');
  engine.setDragging(false);
  setDeskAndShadowForMode(currentMode, currentDockSide);
  syncGuestInteractiveUiState();
}

function syncPropButtonsUI(): void {
  const meta = VISIT_GUEST_PROP_META[currentGuestProp];
  btnPropEl.textContent = meta.emoji;
  btnPropEl.title = `当前随身道具：${meta.label}（点击随时切换）`;
  document.querySelectorAll<HTMLButtonElement>('#vg-prop-grid [data-vg-prop]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.vgProp === currentGuestProp);
  });
}

function buildPropSwitchBubble(prop: VisitGuestProp, detachedFrom: VisitGuestDockMode | null): string {
  const meta = VISIT_GUEST_PROP_META[prop];
  if (detachedFrom === 'stack' || detachedFrom === 'stack-host-top') {
    return prop === 'pure'
      ? '🐾 跳下来收起小道具，乖乖揣手陪你~'
      : `跳下来换上 ${meta.emoji} ${meta.label}陪你啦~`;
  }
  if (detachedFrom === 'co-type') {
    return prop === 'pure'
      ? '🐾 先收起键盘，乖乖揣手陪你~'
      : `先收起键盘，换上 ${meta.emoji} ${meta.label}陪你~`;
  }
  if (detachedFrom === 'edge-left' || detachedFrom === 'edge-right') {
    return prop === 'pure'
      ? '🐾 回到身旁，乖乖揣手陪你~'
      : `回到身旁，换上 ${meta.emoji} ${meta.label}陪你~`;
  }
  return meta.selfSwitchBubble;
}

function applyGuestProp(
  prop: VisitGuestProp,
  announce?: string,
  emitToHost = false,
  forcePulse = false,
): void {
  const clean = normalizeVisitGuestProp(prop);
  const changed = clean !== currentGuestProp;
  currentGuestProp = clean;
  companion.setPropMode(clean);
  syncPropButtonsUI();
  if (isSeparatedCompanionMode(currentMode) && (changed || announce || forcePulse)) {
    companion.pulseCompanionActivity(2.6);
  }
  if (announce) {
    showBubble(announce, 3000);
  }
  if (emitToHost) {
    emitAction({ action: 'set-guest-prop', prop: clean });
  }
}

function getModeChipText(): string {
  const propLabel = VISIT_GUEST_PROP_META[currentGuestProp].shortLabel;
  const modeDesc: Record<VisitGuestDockMode, string> = {
    'co-type': '⌨️ 共用键盘一起敲',
    beside: `🤝 并排 · ${propLabel}`,
    stack: '🐱 下巴枕头顶',
    'stack-host-top': '🖤 主猫枕头顶',
    free: `自由陪坐 · ${propLabel}`,
    'edge-left': '左侧贴边探头',
    'edge-right': '右侧贴边探头',
  };
  return `🐾 ${currentDisplayName.slice(0, 8)} · ${modeDesc[currentMode]}`;
}

function flashModeChip(label?: string): void {
  modeChipEl.textContent = label ?? getModeChipText();
  if (mainHasInviteCard) {
    modeChipEl.classList.remove('is-flash');
    return;
  }
  modeChipEl.classList.add('is-flash');
  if (modeChipTimer !== null) window.clearTimeout(modeChipTimer);
  modeChipTimer = window.setTimeout(() => {
    modeChipEl.classList.remove('is-flash');
    modeChipTimer = null;
  }, 2400);
}

function applyDockModeUI(mode: VisitGuestDockMode, announce = false, side?: string): void {
  const modeChanged = currentMode !== mode;
  const sideChanged = side !== undefined && side !== currentDockSide;
  const changed = modeChanged || sideChanged;
  currentMode = mode;
  if (side !== undefined) currentDockSide = side;
  if (mode !== 'stack') {
    rideActive = false;
  }
  rootEl.dataset.mode = mode;
  setDeskAndShadowForMode(mode, currentDockSide);
  syncGuestPillSuppression();
  modeChipEl.textContent = getModeChipText();
  btnCoTypeEl.classList.toggle('active', mode === 'co-type');
  btnStackEl.classList.toggle('active', mode === 'stack');
  btnStackEl.textContent = mode === 'stack' ? '🐾 下来' : '🐱 叠叠乐';
  btnSnapBackEl.classList.toggle('active', mode === 'beside');
  btnFreeEl.classList.toggle('active', mode === 'free');
  const poseIcon =
    mode === 'co-type'
      ? '⌨️'
      : mode === 'stack'
        ? '🐱'
        : mode === 'free'
          ? '🚀'
          : mode.startsWith('edge')
            ? '👀'
            : '🐾';
  btnPoseEl.textContent = `${poseIcon} 姿势`;
  // Only re-flash chip or resize WebGL when dock mode/side ACTUALLY changed (never stutter on window moves!)
  if (changed) {
    if (!isDraggingGuest && (announce || modeChanged)) flashModeChip();
    if (modeChanged) {
      window.setTimeout(() => {
        if (!guestGpuSleeping && !guestDisposed) engine.resize();
      }, 40);
    }
  }
}

function showBubble(text: string, ms = 3000): void {
  bubbleEl.textContent = text;
  bubbleEl.classList.remove('hidden');
  if (bubbleTimer !== null) window.clearTimeout(bubbleTimer);
  bubbleTimer = window.setTimeout(() => {
    bubbleEl.classList.add('hidden');
    bubbleTimer = null;
  }, ms);
}

function spawnHearts(count = 4): void {
  for (let i = 0; i < count; i++) {
    const el = document.createElement('span');
    el.className = 'vg-heart';
    el.textContent = i % 2 === 0 ? '💛' : '✨';
    el.style.left = `${40 + Math.random() * 20}%`;
    el.style.top = `${32 + Math.random() * 14}%`;
    el.style.animationDelay = `${i * 75}ms`;
    rootEl.appendChild(el);
    window.setTimeout(() => el.remove(), 1150);
  }
}

function playPurrBurst(tone: 'normal' | 'chin' = 'chin', durMs = 1100): void {
  catAudio.setPurrIntensity(0.8, tone);
  if (purrTimer !== null) window.clearTimeout(purrTimer);
  purrTimer = window.setTimeout(() => {
    catAudio.setPurrIntensity(0, tone);
    purrTimer = null;
  }, durMs);
}

function wakePill(): void {
  if (isGuestPillSuppressed()) {
    pillEl.classList.remove('is-awake');
    syncGuestInteractiveUiState();
    notifyMainGuestHover(true);
    return;
  }
  if (pillYieldedToMain) {
    pillYieldedToMain = false;
    rootEl.classList.remove('vg-pill-yielded');
  }
  pillEl.classList.add('is-awake');
  syncGuestInteractiveUiState();
  void emit(VISIT_GUEST_EVENT_PILL_OWNER, { owner: 'guest' }).catch(() => {});
  if (pillAwakeTimer !== null) window.clearTimeout(pillAwakeTimer);
  pillAwakeTimer = window.setTimeout(() => {
    pillAwakeTimer = null;
    if (activePopover === 'none' && !guestPillHovered) {
      pillEl.classList.remove('is-awake');
      syncGuestInteractiveUiState();
    }
  }, 3600);
}

function keepStackBehindHost(): void {
  if ((!mainHasInviteCard && currentMode !== 'stack') || isDraggingGuest) return;
  void invoke('enforce_visit_guest_stack_z_order').catch(() => {});
  window.setTimeout(() => {
    if ((mainHasInviteCard || currentMode === 'stack') && !isDraggingGuest) {
      void invoke('enforce_visit_guest_stack_z_order').catch(() => {});
    }
  }, 36);
}

function setActivePopover(next: VgPopoverKind): void {
  const wasChat = activePopover === 'chat';
  activePopover = next;
  posePopEl.classList.toggle('hidden', next !== 'pose');
  propPopEl.classList.toggle('hidden', next !== 'prop');
  toysPopEl.classList.toggle('hidden', next !== 'toys');
  chatPopEl.classList.toggle('hidden', next !== 'chat');
  btnPoseEl.classList.toggle('active', next === 'pose');
  btnPropEl.classList.toggle('active', next === 'prop');
  btnToysEl.classList.toggle('active', next === 'toys');
  btnChatEl.classList.toggle('active', next === 'chat');
  if (next !== 'none') {
    wakePill();
    keepStackBehindHost();
  }
  const isChat = next === 'chat' && currentFreeChatUnlocked;
  if (isChat !== wasChat) {
    void invoke('set_visit_guest_chat_focus', { focused: isChat }).catch(() => {});
  }
  if (isChat) {
    window.setTimeout(() => chatInputEl.focus(), 40);
  }
  syncGuestInteractiveUiState();
}

function syncFriendAndChatUI(): void {
  const locked = !currentFreeChatUnlocked;
  presetWrapEl.classList.toggle('hidden', !locked);
  chatRowEl.classList.toggle('hidden', locked);

  const showIncoming = currentAnonymous && currentFriendState === 'received';
  friendBannerEl.classList.toggle('hidden', !showIncoming);
  if (showIncoming) {
    friendBannerTextEl.textContent = `⭐ ${(currentIncomingReqNick || currentDisplayName).slice(0, 6)} 申请加好友`;
  }

  if (currentFriendState === 'sent') {
    btnReqFriendEl.textContent = '⏳ 已发送申请，等待同意…';
    btnReqFriendEl.disabled = true;
  } else if (currentFriendState === 'declined' || currentFriendReqUsed) {
    btnReqFriendEl.textContent = '本局已申请过好友（限1次）';
    btnReqFriendEl.disabled = true;
  } else if (currentFriendState === 'received') {
    btnReqFriendEl.textContent = '⭐ 同意互加好友并解锁自由聊';
    btnReqFriendEl.disabled = false;
  } else {
    btnReqFriendEl.textContent = '⭐ 申请加好友（本局限1次）';
    btnReqFriendEl.disabled = false;
  }
  btnChatEl.title = locked ? '发预设短语 / 申请加好友解锁自由聊' : '发气泡聊天';
  syncGuestInteractiveUiState();
}

function applySyncPayload(sync: ExtendedVisitGuestSyncPayload): void {
  guestSyncActive = sync.active !== false;
  if (guestSyncActive) {
    lastSyncPayload = sync;
  } else {
    lastSyncPayload = null;
    lastAppearanceApplyKey = '';
  }
  syncGuestRenderPowerState(true);
  if (!guestSyncActive) {
    return;
  }
  currentDisplayName = sync.peerDisplayName || sync.peerNick || '好友猫';
  setMainInviteCardActive(Boolean(sync.mainHasInviteCard));
  if (typeof sync.nearMain === 'boolean') {
    guestNearMain = sync.nearMain;
  }

  const forceHeadset = Boolean(sync.headphones);
  const partsSig = sync.peerCustomParts3D
    ? `${Object.keys(sync.peerCustomParts3D).sort().join(',')}:${Object.values(
        sync.peerCustomParts3D,
      ).reduce((acc, p) => acc + (p?.croppedDataUrl?.length || 0) + (p?.keepDynamicFace ? 1 : 0), 0)}`
    : 'none';
  const appearanceKey = JSON.stringify({
    app: sync.appearance ?? null,
    breed: sync.peerBreed,
    nick: currentDisplayName,
    hp: forceHeadset,
    parts: partsSig,
  });
  if (appearanceKey !== lastAppearanceApplyKey) {
    lastAppearanceApplyKey = appearanceKey;
    const fallbackSkin =
      BUILTIN_WEB_CATS.find((c) => c.id === sync.peerBreed) ??
      BUILTIN_WEB_CATS.find((c) => c.id === 'orange-tabby') ??
      BUILTIN_WEB_CATS[0];
    appearanceCtrl.apply(sync.appearance, {
      fallbackSkin,
      fallbackNick: currentDisplayName,
      fallbackCollar: sync.peerBreed === 'orange-tabby' ? 'pink' : 'blue',
      fallbackTagMaterial: 'gold',
      forceHeadset,
      overrideCustomParts3D: sync.peerCustomParts3D ?? null,
      onPlazaPartsMissing: ({ skinId, shortCode }) => {
        emitAction({ action: 'request-skin-parts', skinId, shortCode });
      },
      onOpen3DChanged: (isOpen3d) => {
        if (currentIsOpen3D !== isOpen3d) {
          currentIsOpen3D = isOpen3d;
          setDeskAndShadowForMode(currentMode, currentDockSide);
        }
      },
    });
  }

  const nextOrient = sync.keyboardOrientation === 'viewer' ? 'viewer' : 'cat';
  if (nextOrient !== currentKbOrientation) {
    currentKbOrientation = nextOrient;
    disposeCatDeskOccluderCache(engine);
    engine.setKeyboardConfig('65', currentKbOrientation, false);
  }
  currentAnonymous = Boolean(sync.anonymous);
  currentFreeChatUnlocked = sync.freeChatUnlocked !== false;
  currentFriendState = sync.friendState ?? (currentAnonymous ? 'none' : 'friends');
  currentFriendReqUsed = Boolean(sync.friendReqUsed);
  currentIncomingReqNick = sync.incomingFriendReqNick || '';
  syncFriendAndChatUI();
  if (sync.guestProp) {
    applyGuestProp(sync.guestProp, undefined, false);
  }
  applyDockModeUI(sync.dockMode || 'beside', false, sync.dockSide);
  syncGuestPillSuppression();
  if (!guestGpuSleeping) {
    engine.resize();
  }
}

const activeCoKeys = new Set<number>();

function handleFx(fx: VisitGuestFxPayload): void {
  if (fx.kind === 'co-key-down') {
    if (currentMode === 'co-type' && !isDraggingGuest) {
      activeCoKeys.add(fx.vk);
      engine.onKeyDown(fx.vk, false, false, false);
    }
    return;
  }
  if (fx.kind === 'co-key-up') {
    if (activeCoKeys.delete(fx.vk)) {
      engine.onKeyUp(fx.vk);
    }
    return;
  }
  if (fx.kind === 'co-key-release-all') {
    for (const vk of activeCoKeys) {
      engine.onKeyUp(vk);
    }
    activeCoKeys.clear();
    return;
  }
  if (fx.kind === 'key') {
    if (isSeparatedCompanionMode(currentMode)) {
      // Zero-keyboard separated mode: pulse gentle prop companion activity instead of fake keyboard typing!
      companion.pulseCompanionActivity(2.4);
      return;
    }
    // In co-type mode, pick synthetic keys strictly from the guest cat's OWN half of the host's keyboard!
    const guestIsScreenRight = currentDockSide !== 'left';
    const useLowU = currentKbOrientation === 'cat' ? guestIsScreenRight : !guestIsScreenRight;
    const pool = useLowU ? CO_TYPE_LOW_U_VKS : CO_TYPE_HIGH_U_VKS;
    const vk = pool[(Math.abs(fx.zone) * 3 + Math.floor(Math.random() * 4)) % pool.length];
    engine.onKeyDown(vk, false, false, true);
    window.setTimeout(() => engine.onKeyUp(vk), 95);
    return;
  }
  if (fx.kind === 'prop') {
    applyGuestProp(fx.prop, fx.announce, false, true);
    flashModeChip();
    return;
  }
  if (fx.kind === 'bubble') {
    showBubble(fx.text, fx.ms ?? 3000);
    return;
  }
  if (fx.kind === 'hearts') {
    spawnHearts(fx.count ?? 4);
    return;
  }
  if (fx.kind === 'treat') {
    const meta = TREAT_FLAVOR_META[fx.flavor] ?? TREAT_FLAVOR_META.salmon;
    const el = document.createElement('div');
    el.className = 'vg-treat-fx';
    el.textContent = `${meta.emoji} ${meta.label}猫条`;
    rootEl.appendChild(el);
    engine.applyRemotePet('chin', 0);
    playPurrBurst('chin', 1400);
    spawnHearts(5);
    window.setTimeout(() => el.remove(), 1550);
    return;
  }
  if (fx.kind === 'stack-bounce') {
    if (currentMode === 'stack' && !isDraggingGuest) {
      engine.pulseChinRestBounce(0.95);
    }
    return;
  }
  if (fx.kind === 'tail') {
    engine.triggerTailPokeDemo();
    return;
  }
  if (fx.kind === 'boop') {
    engine.triggerBoopDemo();
    return;
  }
  if (fx.kind === 'pet') {
    engine.applyRemotePet(fx.zone, fx.petX ?? 0);
    playPurrBurst(fx.zone === 'chin' ? 'chin' : 'normal', 720);
    return;
  }
  if (fx.kind === 'pat') {
    engine.applyRemoteTap('body');
    catAudio.playSoftLand();
    spawnHearts(3);
    return;
  }
  if (fx.kind === 'capture-request') {
    const dataUrl = engine.captureFrameDataUrl() ?? null;
    emitAction({ action: 'capture-response', reqId: fx.reqId, dataUrl });
  }
}

// ── Direct Mouse Interactions on Independent Guest Cat Window ─────────────────
function handleTap(clientX: number, clientY: number): void {
  const zone = engine.hitTestCatZoneAtClientPoint(clientX, clientY);
  if (zone === 'tail') {
    triggerTailPoke();
    return;
  }
  if (zone === 'nose') {
    engine.triggerBoopDemo();
    showBubble('🤧 阿嚏！别点我鼻头~', 2200);
    emitAction({ action: 'boop' });
    return;
  }
  if (zone === 'head' || zone === 'chin' || zone === 'body') {
    const kind = zone === 'head' ? 'head' : 'chin';
    engine.applyRemotePet(kind, 0);
    playPurrBurst(kind === 'chin' ? 'chin' : 'normal', 1200);
    showBubble(kind === 'chin' ? '呼噜呼噜…挠下巴好舒服 💛' : '蹭蹭你的手心 ✨', 2300);
    spawnHearts(5);
    emitAction({ action: 'pet', kind });
    return;
  }
  // Generous tail tip hit fallback
  const r = canvasEl.getBoundingClientRect();
  if (r.width > 10 && r.height > 10) {
    const nx = (clientX - r.left) / r.width;
    const ny = (clientY - r.top) / r.height;
    if (nx >= 0.62 && nx <= 1.0 && ny >= 0.42 && ny <= 0.88) {
      triggerTailPoke();
    }
  }
}

function triggerTailPoke(): void {
  engine.triggerTailPokeDemo();
  const now = performance.now();
  tailPokeTimes = tailPokeTimes.filter((t) => now - t < 6000);
  tailPokeTimes.push(now);
  const escalated = tailPokeTimes.length >= 3;
  if (escalated) {
    tailPokeTimes = [];
    showBubble('💢 喵嗷！别扯我尾巴（老吴警告）！', 2800);
  } else {
    showBubble('😾 别戳我尾巴呀！', 2100);
  }
  emitAction({ action: 'tail', escalated });
}

function handleHoverMove(clientX: number, clientY: number): void {
  // NEVER call engine.onPointerMove on the guest cat — the guest cat must NEVER track the host's
  // local mouse or stretch its arm out to an invisible mouse! Use pure read-only raycast hit-testing.
  const r = canvasEl.getBoundingClientRect();
  if (r.width < 10 || r.height < 10) return;

  const zone = engine.hitTestCatZoneAtClientPoint(clientX, clientY);
  stageEl.classList.toggle('vg-cat-hovered', zone !== null);
  if (isGuestEdgePeeking()) {
    const relX = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    const relY = Math.max(0, Math.min(1, (clientY - r.top) / r.height));
    engine.onWindowCursor(relX, relY, zone !== null);
  }
  const bounds = computeCatVisualBounds(engine, canvasEl);
  const nx = bounds
    ? Math.max(-0.25, Math.min(1.35, (clientX - bounds.left) / bounds.width))
    : Math.max(0.02, Math.min(0.99, (clientX - r.left) / r.width));
  const ny = bounds
    ? Math.max(-0.20, Math.min(1.20, (clientY - bounds.top) / bounds.height))
    : Math.max(0.05, Math.min(0.95, (clientY - r.top) / r.height));
  const now = performance.now();

  // Stream live friend cursor over cat (~20Hz) in cat visual bounds space
  const act =
    zone === 'head' || zone === 'chin' ? 'pet' : zone === 'tail' || zone === 'nose' ? 'poke' : 'hover';
  if (
    now - lastCursorSentAt >= 50 &&
    (!lastCursorNorm || Math.hypot(nx - lastCursorNorm.x, ny - lastCursorNorm.y) >= 0.012 || lastCursorNorm.act !== act)
  ) {
    lastCursorSentAt = now;
    lastCursorNorm = { x: nx, y: ny, act };
    emitAction({
      action: 'cursor',
      x: Number(nx.toFixed(3)),
      y: Number(ny.toFixed(3)),
      act,
    });
  }

  // Native hover-rub head / chin petting
  if (!lastHoverPt) {
    lastHoverPt = { x: clientX, y: clientY };
    return;
  }
  if (Math.hypot(clientX - lastHoverPt.x, clientY - lastHoverPt.y) < 6) return;
  lastHoverPt = { x: clientX, y: clientY };

  if (zone === 'head' || zone === 'chin') {
    const petX = bounds
      ? Math.max(-1, Math.min(1, ((clientX - bounds.left) / bounds.width) * 2 - 1))
      : Math.max(-1, Math.min(1, ((clientX - r.left) / r.width) * 2 - 1));
    engine.applyRemotePet(zone, petX);
    playPurrBurst(zone === 'chin' ? 'chin' : 'normal', 700);
    if (now - lastPetMoveSentAt >= 110) {
      lastPetMoveSentAt = now;
      emitAction({ action: 'pet-move', zone, petX: Number(petX.toFixed(2)) });
    }
  }
}

rootEl.addEventListener('pointerenter', () => {
  if (isDraggingGuest) return;
  if (!guestPointerHovered) {
    guestPointerHovered = true;
    if (isGuestPillSuppressed()) {
      notifyMainGuestHover(true);
    } else {
      wakePill();
    }
  }
});

rootEl.addEventListener('pointermove', () => {
  if (isDraggingGuest) return;
  if (!guestPointerHovered) {
    guestPointerHovered = true;
    if (isGuestPillSuppressed()) {
      notifyMainGuestHover(true);
    } else {
      wakePill();
    }
  } else if (!isGuestPillSuppressed() && pillYieldedToMain) {
    wakePill();
  }
});

rootEl.addEventListener('pointerleave', () => {
  if (guestPointerHovered) {
    guestPointerHovered = false;
    notifyMainGuestHover(false);
  }
});

stageEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  wakePill();
  keepStackBehindHost();
  if (activePopover !== 'none') setActivePopover('none');
  dragArmed = { x: e.clientX, y: e.clientY, started: false };
});

stageEl.addEventListener('pointermove', (e) => {
  if (dragArmed && !dragArmed.started) {
    if (Math.hypot(e.clientX - dragArmed.x, e.clientY - dragArmed.y) >= 6) {
      dragArmed.started = true;
      // Immediately clear chin-rest, hide cushion/prop, and engage scruff-dangle on frame 0 of pickup!
      beginGuestScruffDrag();
      void invoke<{ open: boolean; mode: VisitGuestDockMode; side: string; nearMain?: boolean } | null>(
        'start_visit_guest_drag',
      )
        .then((info) => {
          if (typeof info?.nearMain === 'boolean') {
            guestNearMain = info.nearMain;
          }
          if (info?.mode) {
            applyDockModeUI(info.mode, true, info.side);
          }
        })
        .catch(() => {})
        .finally(() => {
          endGuestScruffDrag();
          dragArmed = null;
        });
      return;
    }
    return;
  }
  if (isDraggingGuest) return;
  handleHoverMove(e.clientX, e.clientY);
});

stageEl.addEventListener('pointerup', (e) => {
  keepStackBehindHost();
  if (!dragArmed) return;
  const wasDrag = dragArmed.started;
  dragArmed = null;
  if (!wasDrag) {
    handleTap(e.clientX, e.clientY);
  }
});

stageEl.addEventListener('pointerleave', () => {
  stageEl.classList.remove('vg-cat-hovered');
  if (isGuestEdgePeeking()) {
    engine.onWindowCursor(0.5, 0.5, false);
  }
  lastHoverPt = null;
  if (lastCursorNorm) {
    lastCursorNorm = null;
    emitAction({ action: 'cursor-off' });
  }
});

stageEl.addEventListener('dblclick', (e) => {
  e.stopPropagation();
  const lastTail = tailPokeTimes[tailPokeTimes.length - 1] ?? 0;
  if (performance.now() - lastTail < 500) return;
  const zone = engine.hitTestCatZoneAtClientPoint(e.clientX, e.clientY);
  if (zone !== 'tail' && zone !== 'nose' && zone !== null) {
    engine.applyRemoteTap('body');
    catAudio.playSoftLand();
    showBubble('👋 咦！你拍了拍我', 2300);
    spawnHearts(3);
    emitAction({ action: 'pat' });
  }
});

// ── Floating Capsule Controls (Plan A Compact Popovers) ───────────────────────
for (const uiEl of [pillEl, posePopEl, propPopEl, toysPopEl, chatPopEl, friendBannerEl]) {
  uiEl.addEventListener('pointerenter', () => {
    if (!isGuestPillSuppressed()) {
      guestPillHovered = true;
      wakePill();
    }
  });
  uiEl.addEventListener('pointerleave', () => {
    guestPillHovered = false;
    if (activePopover === 'none' && !isGuestPillSuppressed()) {
      if (pillAwakeTimer !== null) window.clearTimeout(pillAwakeTimer);
      pillAwakeTimer = window.setTimeout(() => {
        pillAwakeTimer = null;
        if (activePopover === 'none' && !guestPillHovered) {
          pillEl.classList.remove('is-awake');
          syncGuestInteractiveUiState();
        }
      }, 900);
    }
  });
}
pillEl.addEventListener('pointerdown', () => {
  keepStackBehindHost();
});

btnPoseEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover(activePopover === 'pose' ? 'none' : 'pose');
});

btnCoTypeEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  const nextMode: VisitGuestDockMode = currentMode === 'co-type' ? 'beside' : 'co-type';
  void invoke('set_visit_guest_dock_mode', { mode: nextMode }).catch(() => {});
  emitAction({ action: 'set-dock-mode', mode: nextMode });
  if (nextMode === 'co-type') {
    showBubble('⌨️ 收起坐垫！一起敲键盘~', 2400);
    catAudio.playSoftLand();
  } else {
    const propMeta = VISIT_GUEST_PROP_META[currentGuestProp];
    showBubble(`${propMeta.emoji} 挪到旁边铺好${propMeta.label}陪你~`, 2200);
  }
});

btnStackEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  const nextMode: VisitGuestDockMode = currentMode === 'stack' ? 'beside' : 'stack';
  void invoke('set_visit_guest_dock_mode', { mode: nextMode }).catch(() => {});
  emitAction({ action: 'set-dock-mode', mode: nextMode });
  if (nextMode === 'stack') {
    showBubble('🐱⬆️🐱 叠叠乐！趴你头顶监工啦', 2800);
    spawnHearts(5);
    catAudio.playSoftLand();
  } else {
    const propMeta = VISIT_GUEST_PROP_META[currentGuestProp];
    showBubble(`${propMeta.emoji} 跳下来摆好${propMeta.label}陪你~`, 2400);
  }
});

btnSnapBackEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  void invoke('set_visit_guest_dock_mode', { mode: 'beside' }).catch(() => {});
  emitAction({ action: 'set-dock-mode', mode: 'beside' });
  showBubble('🧲 咻一下吸附回你身边啦！', 2200);
});

btnFreeEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  void invoke('set_visit_guest_dock_mode', { mode: 'free' }).catch(() => {});
  emitAction({ action: 'set-dock-mode', mode: 'free' });
  showBubble('🚀 拖我放到桌面任意角落吧~', 2200);
});

btnPropEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover(activePopover === 'prop' ? 'none' : 'prop');
});

document.querySelectorAll<HTMLButtonElement>('#vg-prop-grid [data-vg-prop]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const nextProp = normalizeVisitGuestProp(btn.dataset.vgProp);
    setActivePopover('none');
    const wasNonCompanion = !isSeparatedCompanionMode(currentMode);
    const prevMode = currentMode;
    if (wasNonCompanion) {
      applyDockModeUI('beside', false);
      void invoke('set_visit_guest_dock_mode', { mode: 'beside' }).catch(() => {});
      emitAction({ action: 'set-dock-mode', mode: 'beside' });
      catAudio.playSoftLand();
    }
    const bubble = buildPropSwitchBubble(nextProp, wasNonCompanion ? prevMode : null);
    applyGuestProp(nextProp, bubble, true, wasNonCompanion);
    flashModeChip();
  });
});

btnChatEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover(activePopover === 'chat' ? 'none' : 'chat');
});

btnPianoEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  emitAction({ action: 'open-piano' });
});

btnToysEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover(activePopover === 'toys' ? 'none' : 'toys');
});

btnLeaveEl.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  void emit(VISIT_GUEST_EVENT_ACTION, { action: 'leave' } as VisitGuestActionPayload)
    .catch(() => {})
    .finally(() => {
      void invoke('close_visit_guest_window').catch(() => {});
    });
});

document.getElementById('vg-game-fishing')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  emitAction({ action: 'invite-game', game: 'fishing' });
});
document.getElementById('vg-game-cafe')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  emitAction({ action: 'invite-game', game: 'cafe' });
});
document.getElementById('vg-toy-snap')?.addEventListener('click', (e) => {
  e.stopPropagation();
  setActivePopover('none');
  emitAction({ action: 'toy-snap' });
});

function submitChat(): void {
  const txt = chatInputEl.value.trim().slice(0, 24);
  chatInputEl.value = '';
  setActivePopover('none');
  if (txt) {
    emitAction({ action: 'send-bubble', text: txt });
  }
}

document.getElementById('vg-chat-send')?.addEventListener('click', (e) => {
  e.stopPropagation();
  submitChat();
});
document.querySelectorAll<HTMLButtonElement>('#vg-preset-grid [data-vg-preset]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const presetId = btn.dataset.vgPreset || '';
    setActivePopover('none');
    if (presetId) {
      emitAction({ action: 'send-preset-bubble', presetId });
    }
  });
});
btnReqFriendEl.addEventListener('click', (e) => {
  e.stopPropagation();
  if (currentFriendState === 'received') {
    emitAction({ action: 'friend-reply', accept: true });
  } else {
    emitAction({ action: 'friend-request' });
  }
});
btnFriendAcceptEl.addEventListener('click', (e) => {
  e.stopPropagation();
  emitAction({ action: 'friend-reply', accept: true });
});
btnFriendDeclineEl.addEventListener('click', (e) => {
  e.stopPropagation();
  emitAction({ action: 'friend-reply', accept: false });
});
chatInputEl.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    e.preventDefault();
    submitChat();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    setActivePopover('none');
  }
});

window.addEventListener('resize', () => {
  if (!guestGpuSleeping) engine.resize();
});
if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => {
    if (!guestGpuSleeping) engine.resize();
  });
  ro.observe(stageEl);
}

// ── Tauri Event Subscriptions ─────────────────────────────────────────────────
async function bootListeners(): Promise<void> {
  syncGuestPillSuppression();
  await listen<ExtendedVisitGuestSyncPayload>(VISIT_GUEST_EVENT_SYNC, (ev) => {
    if (ev.payload) applySyncPayload(ev.payload);
  });
  await listen<VisitGuestFxPayload>(VISIT_GUEST_EVENT_FX, (ev) => {
    if (ev.payload) handleFx(ev.payload);
  });
  await listen<{ open: boolean; mode: VisitGuestDockMode; side: string; nearMain?: boolean }>(
    VISIT_GUEST_EVENT_DOCK,
    (ev) => {
      if (!ev.payload) return;
      if (typeof ev.payload.open === 'boolean') {
        guestWindowOpen = ev.payload.open;
        if (ev.payload.open) {
          guestSyncActive = true;
        }
        syncGuestRenderPowerState();
      }
      if (typeof ev.payload.nearMain === 'boolean') {
        guestNearMain = ev.payload.nearMain;
      }
      if (ev.payload.open !== false && ev.payload.mode) {
        applyDockModeUI(ev.payload.mode, true, ev.payload.side);
      } else if (ev.payload.open !== false) {
        syncGuestPillSuppression();
      }
    },
  );
  await listen<{ owner: 'main' | 'guest' | 'none' }>(VISIT_GUEST_EVENT_PILL_OWNER, (ev) => {
    if (ev.payload?.owner === 'main') {
      pillYieldedToMain = true;
      guestPillHovered = false;
      rootEl.classList.add('vg-pill-yielded');
      pillEl.classList.remove('is-awake');
      if (pillAwakeTimer !== null) {
        window.clearTimeout(pillAwakeTimer);
        pillAwakeTimer = null;
      }
      if (activePopover !== 'none') {
        setActivePopover('none');
      }
      syncGuestInteractiveUiState();
    }
  });
  await listen<{ active: boolean; vx: number; vy: number; preview?: string }>(VISIT_GUEST_EVENT_DRAG, (ev) => {
    const p = ev.payload;
    if (!p) return;
    if (p.active) {
      beginGuestScruffDrag();
      setDropPreview(p.preview ?? '');
      if (Math.abs(p.vx) > 1e-4 || Math.abs(p.vy) > 1e-4) {
        engine.updateDragVelocity(p.vx, p.vy);
      }
    } else {
      endGuestScruffDrag();
    }
  });
  await listen<VisitGuestRidePayload>(VISIT_GUEST_EVENT_RIDE, (ev) => {
    const p = ev.payload;
    if (!p) return;
    rideActive = Boolean(p.active);
    if (rideActive) {
      rideTargetX = Number.isFinite(p.dx) ? p.dx : 0;
      rideTargetY = Number.isFinite(p.dy) ? p.dy : 0;
      rideTargetRoll = Number.isFinite(p.roll) ? p.roll : 0;
      rideTargetTiltZ = Number.isFinite(p.tiltZ) ? p.tiltZ : 0;
    } else {
      rideTargetX = 0;
      rideTargetY = 0;
      rideTargetRoll = 0;
      rideTargetTiltZ = 0;
    }
  });
  void invoke<boolean>('get_visit_guest_near_main')
    .then((near) => {
      if (typeof near === 'boolean') {
        guestNearMain = near;
        syncGuestPillSuppression();
      }
    })
    .catch(() => {});
  emitAction({ action: 'ready' });
  if (!isGuestPillSuppressed()) {
    wakePill();
  }
  syncGuestInteractiveUiState(true);
}

// Drive 3D companion prop animations + 60fps real-time head-crown riding smoothly on the independent guest window
let lastCompanionTs = performance.now();
function tickGuestCompanion(now: number): void {
  companionRafId = null;
  if (guestDisposed || guestGpuSleeping) return;
  const dt = Math.min(0.05, Math.max(0.001, (now - lastCompanionTs) / 1000));
  lastCompanionTs = now;
  companion.update(dt, false);

  const uprightStack =
    currentMode === 'stack' &&
    currentDockSide !== 'stack-edge-left' &&
    currentDockSide !== 'stack-edge-right' &&
    !isDraggingGuest;

  if (uprightStack && rideActive) {
    const kX = 1 - Math.exp(-dt * 18);
    const kY = 1 - Math.exp(-dt * 15);
    // Align guest cat's own untransformed head/chin center X directly onto host cat's live crown X
    const guestAnchorOffsetX = computeGuestUntransformedCrownOffsetX(engine, stageEl);
    const desiredRideX = rideTargetX - guestAnchorOffsetX;
    const maxRideX = Math.max(40, stageEl.clientWidth * 0.36);
    const maxRideY = Math.max(14, stageEl.clientHeight * 0.14);
    const clampedX = Math.max(-maxRideX, Math.min(maxRideX, desiredRideX));
    const clampedY = Math.max(-maxRideY, Math.min(maxRideY, rideTargetY * 0.78));
    rideX += (clampedX - rideX) * kX;
    rideY += (clampedY - rideY) * kY;

    const targetRoll = Math.max(-0.09, Math.min(0.09, rideTargetRoll * 0.18 + rideTargetTiltZ * 0.30));
    rideRoll += (targetRoll - rideRoll) * (1 - Math.exp(-dt * 14));
    engine.setChinRestRideRoll(rideRoll);
  } else if (!isDraggingGuest && (Math.abs(rideX) > 0.05 || Math.abs(rideY) > 0.05 || Math.abs(rideRoll) > 0.002)) {
    const kReset = 1 - Math.exp(-dt * 20);
    rideX *= 1 - kReset;
    rideY *= 1 - kReset;
    rideRoll *= 1 - kReset;
    if (Math.abs(rideX) < 0.05) rideX = 0;
    if (Math.abs(rideY) < 0.05) rideY = 0;
    if (Math.abs(rideRoll) < 0.002) rideRoll = 0;
    engine.setChinRestRideRoll(rideRoll);
  }

  if (!isDraggingGuest) {
    const activeTransform = Math.abs(rideX) > 0.05 || Math.abs(rideY) > 0.05;
    if (activeTransform) {
      canvasEl.classList.add('is-riding');
      canvasEl.style.transform = `translate3d(${rideX.toFixed(2)}px, ${rideY.toFixed(2)}px, 0)`;
    } else if (canvasEl.style.transform) {
      canvasEl.style.transform = '';
      canvasEl.classList.remove('is-riding');
    }
  }

  if (!guestDisposed && !guestGpuSleeping) {
    companionRafId = requestAnimationFrame(tickGuestCompanion);
  }
}
if (!guestGpuSleeping) {
  startCompanionLoop();
}

syncPropButtonsUI();
void bootListeners();
}

bootstrapVisitGuestWindow();
