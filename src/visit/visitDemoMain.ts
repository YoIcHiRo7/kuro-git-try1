import * as THREE from 'three';
import { catAudio } from '../audio';
import { BUILTIN_WEB_CATS } from '../builtinCats';
import { KuroCatEngine3D } from '../catEngine3d';
import {
  UID_PATTERN,
  VISIT_GUEST_PROP_META,
  VISIT_GUEST_PROP_ORDER,
  getSavedFriends,
  getSavedVisitGuestProp,
  normalizeUidInput,
  normalizeVisitGuestProp,
  removeSavedFriend,
  resolveFriendDisplayName,
  saveVisitGuestProp,
  updateFriendRemark,
  upsertSavedFriend,
  type SavedFriendEntry,
  type VisitGuestDockMode,
  type VisitGuestProp,
} from './visitTypes';
import { DuoSocialController, type BubbleTone, type DuoArrangement } from './duoSocialController';
import {
  GuestCompanionStage,
  type GuestCompanionPropMode,
  type RemoteFriendActivity,
} from './guestCompanionStage';

interface DeskRig {
  desk?: {
    boardGroup?: THREE.Group;
    mouseGroup?: THREE.Group;
  };
  catShadow?: THREE.Object3D;
  wakeRendering?: () => void;
}

const desktopEl = document.getElementById('sim-desktop') as HTMLElement;
const hostWinEl = document.getElementById('host-win') as HTMLElement;
const hostStageEl = document.getElementById('host-stage') as HTMLElement;
const hostCanvasEl = document.getElementById('host-canvas') as HTMLCanvasElement;
const hostBubbleEl = document.getElementById('host-bubble') as HTMLElement;
const hostLabelEl = document.getElementById('host-label') as HTMLElement;

const guestWinEl = document.getElementById('guest-win') as HTMLElement;
const guestStageEl = document.getElementById('guest-stage') as HTMLElement;
const guestCanvasEl = document.getElementById('guest-canvas') as HTMLCanvasElement;
const guestBubbleEl = document.getElementById('guest-bubble') as HTMLElement;
const guestLabelEl = document.getElementById('guest-label') as HTMLElement;
const guestPillEl = document.getElementById('guest-pill') as HTMLElement;

const knockCardEl = document.getElementById('sim-knock-card') as HTMLElement;
const knockTitleEl = document.getElementById('sim-knock-title') as HTMLElement;
const gameCardEl = document.getElementById('sim-game-card') as HTMLElement;
const gameTitleEl = document.getElementById('sim-game-title') as HTMLElement;
const gameSubEl = document.getElementById('sim-game-sub') as HTMLElement;
const btnGameAccept = document.getElementById('btn-game-accept') as HTMLButtonElement;
const btnGameCancel = document.getElementById('btn-game-cancel') as HTMLButtonElement;
const edgeGuideLeft = document.getElementById('edge-guide-left') as HTMLElement;
const edgeGuideRight = document.getElementById('edge-guide-right') as HTMLElement;
const stackDropZone = document.getElementById('stack-drop-zone') as HTMLElement;
const modeBadgeEl = document.getElementById('demo-mode-badge') as HTMLElement;
const coordsEl = document.getElementById('sim-coords') as HTMLElement;

const pillPoseBtn = document.getElementById('pill-btn-pose') as HTMLButtonElement;
const pillPlayBtn = document.getElementById('pill-btn-play') as HTMLButtonElement;
const pillGameBtn = document.getElementById('pill-btn-game') as HTMLButtonElement;
const guestPosePopoverEl = document.getElementById('guest-pose-popover') as HTMLElement;
const guestPosePropRowEl = document.getElementById('guest-pose-prop-row') as HTMLElement;
const guestPlayPopoverEl = document.getElementById('guest-play-popover') as HTMLElement;
const guestGamePopoverEl = document.getElementById('guest-game-popover') as HTMLElement;

const pillCotypeBtn = document.getElementById('pill-btn-cotype') as HTMLButtonElement;
const pillStackBtn = document.getElementById('pill-btn-stack') as HTMLButtonElement;
const pillSwapBtn = document.getElementById('pill-btn-swap') as HTMLButtonElement;
const pillBesideBtn = document.getElementById('pill-btn-beside') as HTMLButtonElement;
const pillGroomBtn = document.getElementById('pill-btn-groom') as HTMLButtonElement;
const pillFightBtn = document.getElementById('pill-btn-fight') as HTMLButtonElement;
const btnDuoGroom = document.getElementById('btn-duo-groom') as HTMLButtonElement;
const btnDuoFight = document.getElementById('btn-duo-fight') as HTMLButtonElement;
const chkAutoGroom = document.getElementById('chk-auto-groom') as HTMLInputElement;
const duoFxCanvas = document.getElementById('duo-fx-canvas') as HTMLCanvasElement;

// Boot two genuine 3D KuroCat engines!
const hostEngine = new KuroCatEngine3D(hostCanvasEl, { embedded: true });
const guestEngine = new KuroCatEngine3D(guestCanvasEl, { embedded: true });
// Privacy-first baseline: visiting guest cat NEVER pops up keycap letters!
guestEngine.showKeyBubbles = false;
let currentGuestProp: VisitGuestProp = getSavedVisitGuestProp();
const guestCompanion = new GuestCompanionStage(guestEngine);
guestCompanion.setPropMode(currentGuestProp);
guestCompanion.setActivity('idle');

const blackSkin = BUILTIN_WEB_CATS.find((c) => c.id === 'black') ?? BUILTIN_WEB_CATS[0];
hostEngine.setCatSkin(blackSkin);
hostEngine.setCollar('blue');
hostEngine.setNameTag({ enabled: true, name: '我的猫', material: 'silver' });
hostEngine.start();

let guestBreed = 'orange-tabby';
let guestSantaHat = false;
let guestDisplayName = '大橘猫';
let guestUid = 'KC-7K9M3P2';

function applyGuestAppearance(): void {
  const skin =
    BUILTIN_WEB_CATS.find((c) => c.id === guestBreed) ??
    BUILTIN_WEB_CATS.find((c) => c.id === 'orange-tabby') ??
    BUILTIN_WEB_CATS[0];
  guestEngine.setCatSkin(skin);
  guestEngine.setCollar(guestBreed === 'white' ? 'red' : 'pink');
  guestEngine.setNameTag({ enabled: true, name: guestDisplayName.slice(0, 8), material: 'gold' });
  guestEngine.setSantaHatVisible(guestSantaHat, false);
}
applyGuestAppearance();
guestEngine.start();

function setDeskMode(eng: KuroCatEngine3D, mode: 'visible' | 'occluder' | 'hidden', showShadow = mode === 'visible'): void {
  const rig = eng as unknown as DeskRig;
  const groups = [rig.desk?.boardGroup, rig.desk?.mouseGroup].filter(Boolean) as THREE.Group[];
  for (const grp of groups) {
    if (mode === 'hidden') {
      grp.visible = false;
      continue;
    }
    grp.visible = true;
    const occluder = mode === 'occluder';
    grp.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (occluder) {
        if (!obj.userData.__demoOrigMat) {
          obj.userData.__demoOrigMat = obj.material;
          obj.userData.__demoOrigRO = obj.renderOrder;
          obj.userData.__demoOccMat = new THREE.MeshBasicMaterial({
            colorWrite: false,
            depthWrite: true,
            depthTest: true,
          });
        }
        obj.material = obj.userData.__demoOccMat as THREE.Material;
        obj.renderOrder = -10;
      } else if (obj.userData.__demoOrigMat) {
        obj.material = obj.userData.__demoOrigMat as THREE.Material;
        obj.renderOrder = (obj.userData.__demoOrigRO as number) ?? 0;
      }
    });
  }
  if (rig.catShadow) rig.catShadow.visible = showShadow;
  rig.wakeRendering?.();
}

// ── Simulated Dual-Window Geometry State ─────────────────────────────────────
const HOST_W = 248;
const HOST_H = 242;
const GUEST_COTYPE_W = 236;
const GUEST_COTYPE_H = 230;
const GUEST_BESIDE_W = 232;
const GUEST_BESIDE_H = 226;
const GUEST_CHIN_W = 236;
const GUEST_CHIN_H = 230;
const STACK_UPRIGHT_GAP = 68;
const STACK_EDGE_GAP = 94;
const TASKBAR_H = 36;

const HOST_LEFT_KEYS = [0x51, 0x57, 0x45, 0x52, 0x41, 0x53, 0x44, 0x46, 0x5a, 0x58, 0x43, 0x56];
const GUEST_RIGHT_KEYS = [0x59, 0x55, 0x49, 0x4f, 0x50, 0x48, 0x4a, 0x4b, 0x4c, 0x4e, 0x4d];
let coTypeKeySeq = 0;

let hostPos = { x: 210, y: 240 };
let hostPeek: 'none' | 'left' | 'right' = 'none';
let guestPos = { x: 326, y: 248 };
let guestSize = { w: GUEST_COTYPE_W, h: GUEST_COTYPE_H };
let guestMode: VisitGuestDockMode = 'co-type';
/** When stacked (`stack` or `stack-host-top`) and dragged to a screen edge, BOTH cats peek sideways together! */
let stackEdge: 'none' | 'left' | 'right' = 'none';
let isKnockPeeking = false;

function isStackedMode(): boolean {
  return guestMode === 'stack' || guestMode === 'stack-host-top';
}
let tailPokeTimes: number[] = [];
let hostBubbleTimer: number | null = null;
let guestBubbleTimer: number | null = null;
let lastBounceAt = 0;

function deskRect(): { w: number; h: number } {
  const r = desktopEl.getBoundingClientRect();
  return { w: Math.max(520, r.width), h: Math.max(380, r.height - TASKBAR_H) };
}

function showHostBubble(text: string, ms = 2800, tone: BubbleTone = 'default'): void {
  hostBubbleEl.textContent = text;
  hostBubbleEl.classList.remove('hidden', 'sweet', 'angry', 'innocent');
  if (tone !== 'default') hostBubbleEl.classList.add(tone);
  if (hostBubbleTimer !== null) window.clearTimeout(hostBubbleTimer);
  hostBubbleTimer = window.setTimeout(() => {
    hostBubbleEl.classList.add('hidden');
    hostBubbleEl.classList.remove('sweet', 'angry', 'innocent');
    hostBubbleTimer = null;
  }, ms);
}

function showGuestBubble(text: string, ms = 2800, tone: BubbleTone = 'default'): void {
  guestBubbleEl.textContent = text;
  guestBubbleEl.classList.remove('hidden', 'sweet', 'angry', 'innocent');
  if (tone !== 'default') guestBubbleEl.classList.add(tone);
  if (guestBubbleTimer !== null) window.clearTimeout(guestBubbleTimer);
  guestBubbleTimer = window.setTimeout(() => {
    guestBubbleEl.classList.add('hidden');
    guestBubbleEl.classList.remove('sweet', 'angry', 'innocent');
    guestBubbleTimer = null;
  }, ms);
}

function clearAllBubbles(): void {
  if (hostBubbleTimer !== null) {
    window.clearTimeout(hostBubbleTimer);
    hostBubbleTimer = null;
  }
  if (guestBubbleTimer !== null) {
    window.clearTimeout(guestBubbleTimer);
    guestBubbleTimer = null;
  }
  hostBubbleEl.classList.add('hidden');
  hostBubbleEl.classList.remove('sweet', 'angry', 'innocent');
  guestBubbleEl.classList.add('hidden');
  guestBubbleEl.classList.remove('sweet', 'angry', 'innocent');
}

function computeCoTypeSpot(): { x: number; y: number; side: 'right' | 'left' } {
  const { w, h } = deskRect();
  const pad = 8;
  // Snug shoulder-to-shoulder offset beside host cat sharing the SAME keyboard (comfortable breathing room, zero overlap!)
  const rightX = hostPos.x + 114;
  const leftX = hostPos.x - 102;
  const ay = Math.max(pad, Math.min(h - GUEST_COTYPE_H - pad, hostPos.y + HOST_H - GUEST_COTYPE_H - 4));
  if (rightX + GUEST_COTYPE_W <= w - pad) {
    return { x: rightX, y: ay, side: 'right' };
  }
  return { x: Math.max(pad, leftX), y: ay, side: 'left' };
}

function computeBesideSpot(): { x: number; y: number; side: 'right' | 'left' | 'above' } {
  const { w, h } = deskRect();
  const gap = -10;
  const pad = 8;
  const rightX = hostPos.x + HOST_W + gap;
  const leftX = hostPos.x - GUEST_BESIDE_W - gap;
  const ay = Math.max(pad, Math.min(h - GUEST_BESIDE_H - pad, hostPos.y + HOST_H - GUEST_BESIDE_H));

  if (rightX + GUEST_BESIDE_W <= w - pad) {
    return { x: rightX, y: ay, side: 'right' };
  }
  if (leftX >= pad) {
    return { x: leftX, y: ay, side: 'left' };
  }
  return {
    x: Math.max(pad, Math.min(w - GUEST_BESIDE_W - pad, hostPos.x + (HOST_W - GUEST_BESIDE_W) / 2)),
    y: Math.max(pad, hostPos.y - GUEST_BESIDE_H + 34),
    side: 'above',
  };
}

function computeStackGuestOnHost(): { x: number; y: number } {
  const { w, h } = deskRect();
  const sx = Math.max(4, Math.min(w - GUEST_CHIN_W - 4, hostPos.x + (HOST_W - GUEST_CHIN_W) / 2));
  const sy = Math.max(4, Math.min(h - GUEST_CHIN_H - 4, hostPos.y - STACK_UPRIGHT_GAP));
  return { x: Math.round(sx), y: Math.round(sy) };
}

function computeStackHostOnGuest(): { x: number; y: number } {
  const { w, h } = deskRect();
  const sx = Math.max(4, Math.min(w - HOST_W - 4, guestPos.x + (GUEST_CHIN_W - HOST_W) / 2));
  const sy = Math.max(4, Math.min(h - HOST_H - 4, guestPos.y - STACK_UPRIGHT_GAP));
  return { x: Math.round(sx), y: Math.round(sy) };
}

function renderWindows(resizeEngines = true): void {
  const { w, h } = deskRect();
  const stacked = !isKnockPeeking && isStackedMode();
  const hostOnTop = stacked && guestMode === 'stack-host-top';
  const guestOnTop = stacked && guestMode === 'stack';

  if (!isKnockPeeking) {
    if (stacked) {
      guestSize = { w: GUEST_CHIN_W, h: GUEST_CHIN_H };
      if (stackEdge !== 'none') {
        // BOTH stacked cats hug the same screen edge tightly one right above the other!
        const minBottomY = STACK_EDGE_GAP + 6;
        if (guestOnTop) {
          hostPos.x = stackEdge === 'left' ? 0 : w - HOST_W;
          hostPos.y = Math.max(minBottomY, Math.min(h - HOST_H - 4, hostPos.y));
          guestPos.x = stackEdge === 'left' ? 0 : w - GUEST_CHIN_W;
          guestPos.y = Math.max(4, hostPos.y - STACK_EDGE_GAP);
        } else {
          guestPos.x = stackEdge === 'left' ? 0 : w - GUEST_CHIN_W;
          guestPos.y = Math.max(minBottomY, Math.min(h - GUEST_CHIN_H - 4, guestPos.y));
          hostPos.x = stackEdge === 'left' ? 0 : w - HOST_W;
          hostPos.y = Math.max(4, guestPos.y - STACK_EDGE_GAP);
        }
      } else if (guestOnTop) {
        hostPos.x = Math.max(0, Math.min(w - HOST_W, hostPos.x));
        hostPos.y = Math.max(STACK_UPRIGHT_GAP + 4, Math.min(h - HOST_H, hostPos.y));
        guestPos = computeStackGuestOnHost();
      } else {
        guestPos.x = Math.max(0, Math.min(w - GUEST_CHIN_W, guestPos.x));
        guestPos.y = Math.max(STACK_UPRIGHT_GAP + 4, Math.min(h - GUEST_CHIN_H, guestPos.y));
        hostPos = computeStackHostOnGuest();
      }
    } else {
      stackEdge = 'none';
      hostPos.x = Math.max(0, Math.min(w - HOST_W, hostPos.x));
      hostPos.y = Math.max(0, Math.min(h - HOST_H, hostPos.y));
      if (guestMode === 'co-type') {
        guestSize = { w: GUEST_COTYPE_W, h: GUEST_COTYPE_H };
        const spot = computeCoTypeSpot();
        guestPos = { x: spot.x, y: spot.y };
      } else if (guestMode === 'beside') {
        guestSize = { w: GUEST_BESIDE_W, h: GUEST_BESIDE_H };
        const spot = computeBesideSpot();
        guestPos = { x: spot.x, y: spot.y };
      } else if (guestMode === 'edge-left') {
        guestSize = { w: GUEST_BESIDE_W, h: GUEST_BESIDE_H };
        guestPos.x = 0;
        guestPos.y = Math.max(0, Math.min(h - guestSize.h, guestPos.y));
      } else if (guestMode === 'edge-right') {
        guestSize = { w: GUEST_BESIDE_W, h: GUEST_BESIDE_H };
        guestPos.x = w - guestSize.w;
        guestPos.y = Math.max(0, Math.min(h - guestSize.h, guestPos.y));
      } else {
        guestSize = { w: GUEST_BESIDE_W, h: GUEST_BESIDE_H };
        guestPos.x = Math.max(0, Math.min(w - guestSize.w, guestPos.x));
        guestPos.y = Math.max(0, Math.min(h - guestSize.h, guestPos.y));
      }
    }
  } else {
    hostPos.x = Math.max(0, Math.min(w - HOST_W, hostPos.x));
    hostPos.y = Math.max(0, Math.min(h - HOST_H, hostPos.y));
  }

  hostWinEl.style.left = `${Math.round(hostPos.x)}px`;
  hostWinEl.style.top = `${Math.round(hostPos.y)}px`;
  hostWinEl.style.width = `${HOST_W}px`;
  hostWinEl.style.height = `${HOST_H}px`;
  hostWinEl.classList.toggle('is-stacked-bottom', guestOnTop);
  hostWinEl.classList.toggle('is-stacked-top', hostOnTop);
  hostWinEl.classList.toggle('stack-edge-left', stacked && stackEdge === 'left');
  hostWinEl.classList.toggle('stack-edge-right', stacked && stackEdge === 'right');
  hostWinEl.classList.toggle('dock-edge-right', hostPos.x + HOST_W >= w - 26);
  hostWinEl.classList.toggle('dock-edge-left', hostPos.x <= 26);

  guestWinEl.style.left = `${Math.round(guestPos.x)}px`;
  guestWinEl.style.top = `${Math.round(guestPos.y)}px`;
  guestWinEl.style.width = `${guestSize.w}px`;
  guestWinEl.style.height = `${guestSize.h}px`;
  guestWinEl.classList.toggle('mode-stack', stacked);
  guestWinEl.classList.toggle('is-stacked-top', guestOnTop);
  guestWinEl.classList.toggle('is-stacked-bottom', hostOnTop);
  guestWinEl.classList.toggle('stack-edge-left', stacked && stackEdge === 'left');
  guestWinEl.classList.toggle('stack-edge-right', stacked && stackEdge === 'right');
  guestWinEl.classList.toggle('mode-cotype', !isKnockPeeking && guestMode === 'co-type');
  guestWinEl.classList.toggle('flip-pill-left', guestPos.x + guestSize.w > w - 110);
  guestWinEl.classList.toggle('dock-edge-right', !stacked && guestPos.x + guestSize.w >= w - 26);
  guestWinEl.classList.toggle('dock-edge-left', !stacked && guestPos.x <= 26);

  // Apply 3D pose for BOTH host & guest!
  if (isKnockPeeking) {
    hostEngine.setChinRestPose(false);
    hostEngine.setPeekEdge(hostPeek);
    setDeskMode(hostEngine, hostPeek === 'none' ? 'visible' : 'hidden');
    guestEngine.setChinRestPose(false);
    guestEngine.setPeekEdge('right');
    setDeskMode(guestEngine, 'hidden');
    guestPillEl.classList.add('hidden');
    knockCardEl.classList.remove('hidden');
    knockTitleEl.textContent = `🚪 ${guestDisplayName} 探头来敲门啦！`;
    knockCardEl.style.left = `${Math.max(12, Math.min(w - 205, guestPos.x + 24))}px`;
    knockCardEl.style.top = `${Math.max(10, guestPos.y - 44)}px`;
  } else {
    knockCardEl.classList.add('hidden');
    guestPillEl.classList.remove('hidden');
    if (stacked && stackEdge !== 'none') {
      // Stacked duo peeking sideways from screen edge TOGETHER!
      hostEngine.setChinRestPose(false);
      guestEngine.setChinRestPose(false);
      hostEngine.setPeekEdge(stackEdge);
      guestEngine.setPeekEdge(stackEdge);
      setDeskMode(hostEngine, 'hidden');
      setDeskMode(guestEngine, 'hidden');
    } else if (guestOnTop) {
      hostEngine.setChinRestPose(false);
      hostEngine.setPeekEdge('none');
      setDeskMode(hostEngine, 'visible', true);
      guestEngine.setPeekEdge('none');
      guestEngine.setChinRestPose(true);
      setDeskMode(guestEngine, 'hidden');
    } else if (hostOnTop) {
      hostEngine.setPeekEdge('none');
      hostEngine.setChinRestPose(true);
      setDeskMode(hostEngine, 'hidden');
      guestEngine.setChinRestPose(false);
      guestEngine.setPeekEdge('none');
      setDeskMode(guestEngine, 'visible', true);
    } else {
      hostEngine.setChinRestPose(false);
      hostEngine.setPeekEdge(hostPeek);
      setDeskMode(hostEngine, hostPeek === 'none' ? 'visible' : 'hidden');
      guestEngine.setChinRestPose(false);
      if (guestMode === 'edge-left') {
        guestEngine.setPeekEdge('left');
        setDeskMode(guestEngine, 'hidden');
      } else if (guestMode === 'edge-right') {
        guestEngine.setPeekEdge('right');
        setDeskMode(guestEngine, 'hidden');
      } else if (guestMode === 'co-type') {
        guestEngine.setPeekEdge('none');
        setDeskMode(guestEngine, 'occluder', false);
      } else {
        // Separated guest cat (beside / free): hide keyboard & mouse completely for zero keylog anxiety!
        guestEngine.setPeekEdge('none');
        setDeskMode(guestEngine, 'hidden', true);
      }
    }
  }

  const showZeroKbdCompanion =
    !isKnockPeeking && !stacked && (guestMode === 'beside' || guestMode === 'free');
  guestCompanion.setActive(showZeroKbdCompanion);
  guestPosePropRowEl.classList.toggle('hidden', !showZeroKbdCompanion);
  if (!showZeroKbdCompanion) {
    hostEngine.setPrivacyMode(false);
    guestEngine.setPrivacyMode(false);
    guestEngine.setThinkingMode(false);
  }

  hostLabelEl.textContent =
    stacked && stackEdge !== 'none'
      ? `🖤 我的猫 · ${hostOnTop ? '上方一起扒屏' : '下方一起扒屏'}`
      : hostOnTop
        ? '🖤 我的猫 · 下巴枕头顶~'
        : hostPeek === 'none'
          ? '🖤 我的猫（可拖动）'
          : hostPeek === 'right'
            ? '🖤 我的猫 · 右侧贴边探头'
            : '🖤 我的猫 · 左侧贴边探头';

  const modeLabels: Record<VisitGuestDockMode, string> = {
    'co-type': '⌨️ 同桌一起敲（共用一把键盘）',
    beside: '🤝 并排陪坐（客猫零键鼠 · 仅同步状态）',
    stack: stackEdge !== 'none' ? '🐾 叠叠一起扒屏（客上主下）' : '🐱💤 客猫枕主猫头顶',
    'stack-host-top': stackEdge !== 'none' ? '🐾 叠叠一起扒屏（主上客下）' : '🖤💤 主猫枕客猫头顶',
    free: '🚀 自由摆放（客猫零键鼠陪坐）',
    'edge-left': '👀 左侧独立贴边探头',
    'edge-right': '👀 右侧独立贴边探头',
  };
  modeBadgeEl.textContent = isKnockPeeking ? '🚪 收到好友敲门' : `模式：${modeLabels[guestMode]}`;
  guestLabelEl.textContent = isKnockPeeking
    ? `🚪 ${guestDisplayName} 正在探头敲门`
    : stacked && stackEdge !== 'none'
      ? `🐾 ${guestDisplayName} · ${guestOnTop ? '上方一起扒屏' : '下方一起扒屏'}`
      : `🐾 ${guestDisplayName} · ${
          guestMode === 'co-type'
            ? '同桌一起敲！'
            : guestOnTop
              ? '下巴枕头顶~'
              : hostOnTop
                ? '背着主猫中~'
                : guestMode === 'free'
                  ? '自由做客（零键鼠）'
                  : guestMode.startsWith('edge')
                    ? '独立贴边'
                    : '并排陪坐（零键鼠）'
        }`;

  pillCotypeBtn.classList.toggle('active', guestMode === 'co-type');
  pillStackBtn.classList.toggle('active', stacked);
  pillStackBtn.textContent = stacked ? '🐾 下来' : '🐱💤 枕头上';
  pillSwapBtn.classList.toggle('hidden', !stacked);
  pillBesideBtn.classList.toggle('active', guestMode === 'beside' || guestMode === 'free');
  const poseIcon = guestMode === 'co-type' ? '⌨️' : stacked ? '🐱' : guestMode.startsWith('edge') ? '👀' : '🤝';
  pillPoseBtn.textContent = `${poseIcon} 姿势 ▾`;
  coordsEl.textContent = `主猫(${Math.round(hostPos.x)},${Math.round(hostPos.y)}) · 客猫(${Math.round(guestPos.x)},${Math.round(guestPos.y)})`;

  document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
    const p = btn.dataset.preset;
    const active =
      !isKnockPeeking &&
      ((p === 'co-type' && guestMode === 'co-type' && hostPeek === 'none') ||
        (p === 'beside' && guestMode === 'beside' && hostPeek === 'none') ||
        (p === 'stack' && guestMode === 'stack' && stackEdge === 'none') ||
        (p === 'stack-host-top' && guestMode === 'stack-host-top' && stackEdge === 'none') ||
        (p === 'stack-edge-right' && stacked && stackEdge !== 'none') ||
        (p === 'opposite-edges' && !stacked && hostPeek === 'left' && guestMode === 'edge-right') ||
        (p === 'free' && guestMode === 'free'));
    btn.classList.toggle('active', active);
  });

  if (resizeEngines) {
    window.setTimeout(() => {
      hostEngine.resize();
      guestEngine.resize();
    }, 30);
    window.setTimeout(() => {
      hostEngine.resize();
      guestEngine.resize();
    }, 280);
  }
}

// Keep both WebGL canvases pixel-sharp during every 240ms window size transition (zero CSS stretch!)
if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => {
    hostEngine.resize();
    guestEngine.resize();
  });
  ro.observe(hostStageEl);
  ro.observe(guestStageEl);
}

// ── Presets ───────────────────────────────────────────────────────────────────
function applyPreset(name: string, quiet = false): void {
  duoSocial.notifyUserActivity(true);
  const { w, h } = deskRect();
  isKnockPeeking = false;
  hostEngine.setPeekPreview('none');
  guestEngine.setPeekPreview('none');
  if (name === 'co-type') {
    stackEdge = 'none';
    hostPeek = 'none';
    hostPos = { x: Math.round(w * 0.5 - HOST_W * 0.5 - 56), y: Math.round(h - HOST_H - 18) };
    guestMode = 'co-type';
    if (!quiet) showGuestBubble('⌨️ 站在你旁边共用键盘啦！快敲敲键盘一起打字~', 3200);
  } else if (name === 'beside') {
    stackEdge = 'none';
    hostPeek = 'none';
    hostPos = { x: Math.round(w * 0.5 - HOST_W + 10), y: Math.round(h - HOST_H - 18) };
    guestMode = 'beside';
    if (!quiet) showGuestBubble('🔒 客猫不带键鼠啦，换专属陪伴姿势陪你办公~', 3000);
  } else if (name === 'stack') {
    stackEdge = 'none';
    hostPeek = 'none';
    hostPos = { x: Math.round(w * 0.5 - HOST_W * 0.5), y: Math.round(h - HOST_H - 16) };
    guestMode = 'stack';
    catAudio.playSoftLand();
    if (!quiet) {
      showGuestBubble('🐱💤 下巴搭在你头顶休息一下…拖到屏幕边会一起扒屏哦~', 3400);
      showHostBubble('头顶毛茸茸暖暖的，拖动我也会一起走！', 2800);
    }
  } else if (name === 'stack-host-top') {
    stackEdge = 'none';
    hostPeek = 'none';
    guestPos = { x: Math.round(w * 0.5 - GUEST_CHIN_W * 0.5), y: Math.round(h - GUEST_CHIN_H - 16) };
    guestMode = 'stack-host-top';
    catAudio.playSoftLand();
    if (!quiet) {
      showHostBubble('🖤💤 换我把下巴搭在好友猫头上！拉到屏边也会一起扒屏~', 3400);
      showGuestBubble('背着主猫敲键盘啦，拖我也会一起走哦！', 2800);
    }
  } else if (name === 'stack-edge-right') {
    if (!isStackedMode()) guestMode = 'stack';
    hostPeek = 'none';
    stackEdge = 'right';
    const baseY = Math.round(h * 0.56);
    if (guestMode === 'stack') {
      hostPos = { x: w - HOST_W, y: baseY };
    } else {
      guestPos = { x: w - GUEST_CHIN_W, y: baseY };
    }
    catAudio.playSoftLand();
    showGuestBubble('🐾 叠起来一起扒拉屏幕探头！拉回桌面自动变回叠叠乐~', 3600);
    showHostBubble('两只猫叠一起偷看桌面 👀', 2800);
  } else if (name === 'opposite-edges') {
    stackEdge = 'none';
    hostPeek = 'left';
    hostPos = { x: 0, y: Math.round(h * 0.45) };
    guestMode = 'edge-right';
    guestPos = { x: w - GUEST_BESIDE_W, y: Math.round(h * 0.35) };
    showGuestBubble('👀 一左一右隔空对望摸鱼！', 2800);
  } else if (name === 'free') {
    stackEdge = 'none';
    hostPeek = 'none';
    hostPos = { x: Math.round(w - HOST_W - 24), y: Math.round(h - HOST_H - 16) };
    guestMode = 'free';
    guestPos = { x: 38, y: Math.round(h - GUEST_BESIDE_H - 22) };
    showGuestBubble('🚀 想拖到屏幕哪就放哪，拖到对方头顶还能双向叠叠乐！', 3200);
  }
  renderWindows(true);
}

function triggerKnockDemo(fromName?: string, fromUid?: string): void {
  duoSocial.notifyUserActivity(true);
  const { w, h } = deskRect();
  if (fromName) guestDisplayName = fromName;
  if (fromUid) guestUid = fromUid;
  applyGuestAppearance();
  isKnockPeeking = true;
  stackEdge = 'none';
  hostPeek = 'none';
  hostPos = { x: Math.round(w * 0.5 - HOST_W * 0.5 - 30), y: Math.round(h - HOST_H - 18) };
  guestSize = { w: GUEST_BESIDE_W, h: GUEST_BESIDE_H };
  guestPos = { x: Math.min(w - GUEST_BESIDE_W, hostPos.x + HOST_W - 44), y: hostPos.y + 8 };
  catAudio.playAgentNotice('done');
  renderWindows(true);
}

// ── Unified Bidirectional Dragging (with Bidirectional Stack + Stacked Edge-Peek!) ──
interface ActiveDragState {
  targetIsGuest: boolean;
  /** True when dragging the bottom carrier cat of a stacked duo (moves BOTH cats together & peeks together at screen edges!) */
  carryingStack: boolean;
  captureEl: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  origX: number;
  origY: number;
  moved: boolean;
}

let activeDrag: ActiveDragState | null = null;

function startCatDrag(targetIsGuest: boolean, captureEl: HTMLElement, e: PointerEvent): void {
  duoSocial.notifyUserActivity(true);
  hideGuestPillImmediately();
  const stacked = !isKnockPeeking && isStackedMode();
  const carryingStack =
    (stacked && guestMode === 'stack' && !targetIsGuest) ||
    (stacked && guestMode === 'stack-host-top' && targetIsGuest);
  activeDrag = {
    targetIsGuest,
    carryingStack,
    captureEl,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    origX: targetIsGuest ? guestPos.x : hostPos.x,
    origY: targetIsGuest ? guestPos.y : hostPos.y,
    moved: false,
  };
  try {
    captureEl.setPointerCapture(e.pointerId);
  } catch {
    // ignore
  }
}

function bindDraggableStage(stageEl: HTMLElement, isGuest: boolean): void {
  stageEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (isGuest && isKnockPeeking) return;
    // When stacked, the bottom carrier sits in front (z-index 22); if clicking transparent upper air
    // where the top rider's head peeks out, seamlessly grab the TOP rider instead so you can peel it right off!
    if (!isKnockPeeking && isStackedMode()) {
      const isFrontCarrier =
        (guestMode === 'stack' && !isGuest) || (guestMode === 'stack-host-top' && isGuest);
      if (isFrontCarrier) {
        const frontEl = isGuest ? guestWinEl : hostWinEl;
        const topEl = isGuest ? hostWinEl : guestWinEl;
        const fr = frontEl.getBoundingClientRect();
        const tr = topEl.getBoundingClientRect();
        const relY = (e.clientY - fr.top) / Math.max(1, fr.height);
        const insideTopBox =
          e.clientX >= tr.left && e.clientX <= tr.right && e.clientY >= tr.top && e.clientY <= tr.bottom;
        const edgeHitTop = stackEdge !== 'none' && relY < 0.28;
        const uprightHitTop = stackEdge === 'none' && relY < 0.24;
        if (insideTopBox && (edgeHitTop || uprightHitTop)) {
          startCatDrag(!isGuest, stageEl, e);
          return;
        }
      }
    }
    startCatDrag(isGuest, stageEl, e);
  });

  stageEl.addEventListener('pointermove', (e) => {
    const eng = isGuest ? guestEngine : hostEngine;
    eng.onPointerMove(e.clientX, e.clientY, true, !activeDrag?.moved);
    if (!activeDrag || activeDrag.captureEl !== stageEl) return;

    const dx = e.clientX - activeDrag.startX;
    const dy = e.clientY - activeDrag.startY;
    if (!activeDrag.moved && Math.hypot(dx, dy) < 6) return;

    const { w, h } = deskRect();
    const draggingGuest = activeDrag.targetIsGuest;
    const dragWinEl = draggingGuest ? guestWinEl : hostWinEl;

    if (!activeDrag.moved) {
      activeDrag.moved = true;
      dragWinEl.classList.add('is-dragging');
      if (activeDrag.carryingStack) {
        // Move BOTH stacked windows smoothly with zero CSS lag!
        hostWinEl.classList.add('is-dragging');
        guestWinEl.classList.add('is-dragging');
      } else {
        // Dragging the top rider off (or dragging an unstacked cat) separates cleanly!
        if (isStackedMode()) {
          guestMode = 'free';
          stackEdge = 'none';
          hostPeek = 'none';
          hostEngine.setChinRestPose(false);
          guestEngine.setChinRestPose(false);
          hostEngine.setPeekEdge('none');
          guestEngine.setPeekEdge('none');
          setDeskMode(hostEngine, 'visible', true);
          setDeskMode(guestEngine, 'hidden', true);
          guestSize = { w: GUEST_BESIDE_W, h: GUEST_BESIDE_H };
        } else if (!draggingGuest && hostPeek !== 'none') {
          hostPeek = 'none';
          hostEngine.setPeekEdge('none');
          setDeskMode(hostEngine, 'visible', true);
        } else if (draggingGuest && (guestMode === 'edge-left' || guestMode === 'edge-right')) {
          guestMode = 'free';
          guestEngine.setPeekEdge('none');
          setDeskMode(guestEngine, 'hidden', true);
        }
      }
    }

    if (activeDrag.carryingStack) {
      // Carry BOTH stacked cats together! If dragged to left/right edge, BOTH preview & snap to peeking together!
      const cw = draggingGuest ? GUEST_CHIN_W : HOST_W;
      const ch = draggingGuest ? GUEST_CHIN_H : HOST_H;
      const nx = Math.max(0, Math.min(w - cw, activeDrag.origX + dx));
      const nearL = nx <= 24;
      const nearR = nx + cw >= w - 24;
      const previewEdge: 'none' | 'left' | 'right' = nearL ? 'left' : nearR ? 'right' : 'none';
      const minY = (previewEdge !== 'none' ? STACK_EDGE_GAP : STACK_UPRIGHT_GAP) + 6;
      const ny = Math.max(minY, Math.min(h - ch - 4, activeDrag.origY + dy));

      if (draggingGuest) {
        guestPos.x = nx;
        guestPos.y = ny;
      } else {
        hostPos.x = nx;
        hostPos.y = ny;
      }
      stackEdge = previewEdge;
      edgeGuideLeft.classList.toggle('active', nearL);
      edgeGuideRight.classList.toggle('active', nearR);
      hostEngine.setPeekPreview(previewEdge);
      guestEngine.setPeekPreview(previewEdge);
      renderWindows(false);
      return;
    }

    // Unstacked single-cat drag: supports dragging Guest onto Host head OR Host onto Guest head!
    if (draggingGuest) {
      guestMode = 'free';
      guestPos.x = Math.max(0, Math.min(w - guestSize.w, activeDrag.origX + dx));
      guestPos.y = Math.max(0, Math.min(h - guestSize.h, activeDrag.origY + dy));

      edgeGuideLeft.classList.toggle('active', guestPos.x <= 22);
      edgeGuideRight.classList.toggle('active', guestPos.x + guestSize.w >= w - 22);

      const gcx = guestPos.x + guestSize.w * 0.5;
      const gcy = guestPos.y + guestSize.h * 0.5;
      const hcx = hostPos.x + HOST_W * 0.5;
      const nearHostHead =
        hostPeek === 'none' &&
        Math.abs(gcx - hcx) <= HOST_W * 0.45 &&
        gcy >= hostPos.y - guestSize.h * 0.52 &&
        gcy <= hostPos.y + HOST_H * 0.46;
      const st = computeStackGuestOnHost();
      stackDropZone.textContent = '🐱💤 松手把好友猫放到主猫头顶！';
      stackDropZone.style.left = `${st.x + 18}px`;
      stackDropZone.style.top = `${st.y + 34}px`;
      stackDropZone.style.width = `${GUEST_CHIN_W - 36}px`;
      stackDropZone.style.height = `${GUEST_CHIN_H - 64}px`;
      stackDropZone.classList.toggle('visible', nearHostHead);
      renderWindows(false);
    } else {
      hostPos.x = Math.max(0, Math.min(w - HOST_W, activeDrag.origX + dx));
      hostPos.y = Math.max(0, Math.min(h - HOST_H, activeDrag.origY + dy));

      edgeGuideLeft.classList.toggle('active', hostPos.x <= 22);
      edgeGuideRight.classList.toggle('active', hostPos.x + HOST_W >= w - 22);

      const hcx = hostPos.x + HOST_W * 0.5;
      const hcy = hostPos.y + HOST_H * 0.5;
      const gcx = guestPos.x + guestSize.w * 0.5;
      const guestUpright = guestMode !== 'edge-left' && guestMode !== 'edge-right';
      const nearGuestHead =
        guestUpright &&
        Math.abs(hcx - gcx) <= guestSize.w * 0.45 &&
        hcy >= guestPos.y - HOST_H * 0.52 &&
        hcy <= guestPos.y + guestSize.h * 0.46;
      const st = computeStackHostOnGuest();
      stackDropZone.textContent = '🖤💤 松手把主猫放到好友猫头顶！';
      stackDropZone.style.left = `${st.x + 18}px`;
      stackDropZone.style.top = `${st.y + 34}px`;
      stackDropZone.style.width = `${HOST_W - 36}px`;
      stackDropZone.style.height = `${HOST_H - 64}px`;
      stackDropZone.classList.toggle('visible', nearGuestHead);
      renderWindows(false);
    }
  });

  const endDrag = (e: PointerEvent) => {
    if (!activeDrag || activeDrag.captureEl !== stageEl) return;
    const finished = activeDrag;
    activeDrag = null;
    hostWinEl.classList.remove('is-dragging');
    guestWinEl.classList.remove('is-dragging');
    edgeGuideLeft.classList.remove('active');
    edgeGuideRight.classList.remove('active');
    stackDropZone.classList.remove('visible');
    hostEngine.setPeekPreview('none');
    guestEngine.setPeekPreview('none');
    try {
      if (stageEl.hasPointerCapture(finished.pointerId)) stageEl.releasePointerCapture(finished.pointerId);
    } catch {
      // ignore
    }

    if (!finished.moved) {
      if (finished.targetIsGuest) handleGuestClick(e.clientX, e.clientY);
      return;
    }

    const { w } = deskRect();
    if (finished.carryingStack) {
      const cw = finished.targetIsGuest ? GUEST_CHIN_W : HOST_W;
      const cx = finished.targetIsGuest ? guestPos.x : hostPos.x;
      if (cx <= 24) {
        stackEdge = 'left';
        showGuestBubble('🐾 两只猫叠在一起扒拉左屏边探头！', 2800);
      } else if (cx + cw >= w - 24) {
        stackEdge = 'right';
        showGuestBubble('🐾 两只猫叠在一起扒拉右屏边探头！', 2800);
      } else {
        stackEdge = 'none';
        showHostBubble('回到桌面继续叠叠乐啦 🐱💤', 2200);
      }
      renderWindows(true);
      return;
    }

    if (finished.targetIsGuest) {
      const gcx = guestPos.x + guestSize.w * 0.5;
      const gcy = guestPos.y + guestSize.h * 0.5;
      const hcx = hostPos.x + HOST_W * 0.5;
      const overHostHead =
        hostPeek === 'none' &&
        Math.abs(gcx - hcx) <= HOST_W * 0.45 &&
        gcy >= hostPos.y - guestSize.h * 0.52 &&
        gcy <= hostPos.y + HOST_H * 0.46;
      if (overHostHead) {
        guestMode = 'stack';
        stackEdge = 'none';
        catAudio.playSoftLand();
        showGuestBubble('🐱💤 啪叽！把头枕在主猫头顶啦~', 2800);
        renderWindows(true);
        return;
      }
      if (guestPos.x <= 22) {
        guestMode = 'edge-left';
        showGuestBubble('👀 独立贴在左屏幕边探头！', 2400);
        renderWindows(true);
        return;
      }
      if (guestPos.x + guestSize.w >= w - 22) {
        guestMode = 'edge-right';
        showGuestBubble('👀 独立贴在右屏幕边探头！', 2400);
        renderWindows(true);
        return;
      }
      const idealCo = computeCoTypeSpot();
      if (hostPeek === 'none' && Math.abs(guestPos.x - idealCo.x) <= 44 && Math.abs(guestPos.y - idealCo.y) <= 64) {
        guestMode = 'co-type';
        showGuestBubble('⌨️ 贴回来一起敲这把键盘啦！', 2400);
        renderWindows(true);
        return;
      }
      const ideal = computeBesideSpot();
      if (Math.abs(guestPos.x - ideal.x) <= 56 && Math.abs(guestPos.y - ideal.y) <= 72) {
        guestMode = 'beside';
        showGuestBubble('🤝 柔和磁吸在旁边各自敲键盘！', 2200);
        renderWindows(true);
        return;
      }
      guestMode = 'free';
      renderWindows(true);
    } else {
      const hcx = hostPos.x + HOST_W * 0.5;
      const hcy = hostPos.y + HOST_H * 0.5;
      const gcx = guestPos.x + guestSize.w * 0.5;
      const guestUpright = guestMode !== 'edge-left' && guestMode !== 'edge-right';
      const overGuestHead =
        guestUpright &&
        Math.abs(hcx - gcx) <= guestSize.w * 0.45 &&
        hcy >= guestPos.y - HOST_H * 0.52 &&
        hcy <= guestPos.y + guestSize.h * 0.46;
      if (overGuestHead) {
        guestMode = 'stack-host-top';
        stackEdge = 'none';
        hostPeek = 'none';
        catAudio.playSoftLand();
        showHostBubble('🖤💤 啪叽！主猫把头枕在好友猫头顶啦~', 2800);
        showGuestBubble('哇，我背着主猫啦！拖我到屏边一起扒屏~', 2800);
        renderWindows(true);
        return;
      }
      if (hostPos.x <= 22) {
        hostPeek = 'left';
        hostPos.x = 0;
      } else if (hostPos.x + HOST_W >= w - 22) {
        hostPeek = 'right';
        hostPos.x = w - HOST_W;
      } else {
        hostPeek = 'none';
      }
      renderWindows(true);
    }
  };

  stageEl.addEventListener('pointerup', endDrag);
  stageEl.addEventListener('pointercancel', endDrag);
}

function handleGuestClick(clientX: number, clientY: number): void {
  duoSocial.notifyUserActivity(true);
  const zone = guestEngine.hitTestCatZoneAtClientPoint(clientX, clientY);
  if (zone === 'tail') {
    triggerGuestTailPoke();
    return;
  }
  if (zone === 'nose') {
    guestEngine.triggerBoopDemo();
    showGuestBubble('🤧 阿嚏！别点我鼻头~', 2200);
    return;
  }
  guestEngine.applyRemotePet(zone === 'head' ? 'head' : 'chin', 0);
  showGuestBubble(zone === 'head' ? '蹭蹭你的手心 ✨' : '呼噜呼噜…好舒服 💛', 2200);
}

function triggerGuestTailPoke(): void {
  guestEngine.triggerTailPokeDemo();
  const now = performance.now();
  tailPokeTimes = tailPokeTimes.filter((t) => now - t < 6000);
  tailPokeTimes.push(now);
  if (tailPokeTimes.length >= 3) {
    tailPokeTimes = [];
    showGuestBubble('💢 喵嗷！别扯我尾巴（老吴警告）！', 2800);
  } else {
    showGuestBubble('😾 别戳我尾巴呀！（连戳 3 下触发老吴）', 2200);
  }
}

bindDraggableStage(hostStageEl, false);
bindDraggableStage(guestStageEl, true);

// ── Hover-Only Visibility for Guest Floating Action Pill + 3-Pill Popovers ──
type GuestPillPopoverKind = 'none' | 'pose' | 'play' | 'game';
let openGuestPopover: GuestPillPopoverKind = 'none';
let pillHideTimer: number | null = null;
let overGuestWin = false;
let overHostWin = false;
let overGuestPill = false;
let overGuestPopover = false;

function setGuestPopover(kind: GuestPillPopoverKind): void {
  openGuestPopover = kind;
  guestPosePopoverEl.classList.toggle('hidden', kind !== 'pose');
  guestPlayPopoverEl.classList.toggle('hidden', kind !== 'play');
  guestGamePopoverEl.classList.toggle('hidden', kind !== 'game');
  pillPoseBtn.classList.toggle('active', kind === 'pose');
  pillPlayBtn.classList.toggle('active', kind === 'play');
  pillGameBtn.classList.toggle('active', kind === 'game');
}

function hideGuestPillImmediately(): void {
  if (pillHideTimer !== null) {
    window.clearTimeout(pillHideTimer);
    pillHideTimer = null;
  }
  overGuestPopover = false;
  setGuestPopover('none');
  guestWinEl.classList.remove('pill-visible');
}

function syncGuestPillHover(): void {
  if (isKnockPeeking || activeDrag) {
    hideGuestPillImmediately();
    return;
  }
  const show =
    overGuestWin ||
    overGuestPill ||
    overGuestPopover ||
    (overHostWin && (isStackedMode() || guestMode === 'co-type'));
  if (show) {
    if (pillHideTimer !== null) {
      window.clearTimeout(pillHideTimer);
      pillHideTimer = null;
    }
    guestWinEl.classList.add('pill-visible');
  } else if (pillHideTimer === null) {
    // 260ms grace window lets the cursor cross the small gap from the cat to the pill / popover without flicker!
    pillHideTimer = window.setTimeout(() => {
      pillHideTimer = null;
      if (
        !overGuestWin &&
        !overGuestPill &&
        !overGuestPopover &&
        !(overHostWin && (isStackedMode() || guestMode === 'co-type'))
      ) {
        setGuestPopover('none');
        guestWinEl.classList.remove('pill-visible');
      }
    }, 260);
  }
}

guestWinEl.addEventListener('pointerenter', () => {
  overGuestWin = true;
  syncGuestPillHover();
});
guestWinEl.addEventListener('pointerleave', () => {
  overGuestWin = false;
  syncGuestPillHover();
});
guestPillEl.addEventListener('pointerenter', () => {
  overGuestPill = true;
  syncGuestPillHover();
});
guestPillEl.addEventListener('pointerleave', () => {
  overGuestPill = false;
  syncGuestPillHover();
});
for (const pop of [guestPosePopoverEl, guestPlayPopoverEl, guestGamePopoverEl]) {
  pop.addEventListener('pointerenter', () => {
    overGuestPopover = true;
    syncGuestPillHover();
  });
  pop.addEventListener('pointerleave', () => {
    overGuestPopover = false;
    syncGuestPillHover();
  });
}
hostWinEl.addEventListener('pointerenter', () => {
  overHostWin = true;
  syncGuestPillHover();
});
hostWinEl.addEventListener('pointerleave', () => {
  overHostWin = false;
  syncGuestPillHover();
});

// ── Real Keyboard Typing -> Shared Co-Typing OR Bidirectional Chin-Rest Bounce! ─
window.addEventListener('keydown', (e) => {
  if (document.activeElement instanceof HTMLInputElement) return;
  duoSocial.notifyUserActivity(true);
  const vk = e.keyCode || 0x41;
  if (!isKnockPeeking && guestMode === 'co-type') {
    const seq = coTypeKeySeq++;
    const hostVk = HOST_LEFT_KEYS[seq % HOST_LEFT_KEYS.length];
    const guestReachVk = HOST_LEFT_KEYS[(seq + 3) % HOST_LEFT_KEYS.length];
    const sharedRightDeskVk = GUEST_RIGHT_KEYS[(seq + 2) % GUEST_RIGHT_KEYS.length];
    hostEngine.onKeyDown(hostVk, e.repeat, false, false);
    window.setTimeout(() => hostEngine.onKeyUp(hostVk), 95);
    if (!e.repeat) {
      window.setTimeout(() => {
        if (guestMode !== 'co-type' || isKnockPeeking) return;
        guestEngine.onKeyDown(guestReachVk, false, false, true);
        hostEngine.pressDeskKeyOnly(sharedRightDeskVk, false);
        window.setTimeout(() => {
          guestEngine.onKeyUp(guestReachVk);
          hostEngine.releaseDeskKeyOnly(sharedRightDeskVk);
        }, 95);
      }, 42);
    }
    return;
  }
  if (!isKnockPeeking && guestMode === 'stack-host-top' && stackEdge === 'none') {
    // Bottom guest cat types on its keyboard while top host cat rides its head with a tiny plush cushion wobble!
    guestEngine.onKeyDown(vk, e.repeat, false, false);
    if (!e.repeat) {
      const now = performance.now();
      if (now - lastBounceAt >= 240) {
        lastBounceAt = now;
        hostEngine.pulseChinRestBounce(0.28);
      }
    }
    return;
  }
  hostEngine.onKeyDown(vk, e.repeat, false, false);
  if (!e.repeat && guestMode === 'stack' && stackEdge === 'none' && !isKnockPeeking) {
    const now = performance.now();
    if (now - lastBounceAt >= 240) {
      lastBounceAt = now;
      guestEngine.pulseChinRestBounce(0.28);
    }
  } else if (!e.repeat && (guestMode === 'beside' || guestMode === 'free') && !isKnockPeeking) {
    // Zero-keyboard companion response: when you type, separated guest gently kneads/scratches/reads along!
    guestCompanion.pulseCompanionActivity(1.8);
  }
});

window.addEventListener('keyup', (e) => {
  if (document.activeElement instanceof HTMLInputElement) return;
  if (guestMode === 'stack-host-top' && stackEdge === 'none') {
    guestEngine.onKeyUp(e.keyCode || 0x41);
  } else if (guestMode !== 'co-type') {
    hostEngine.onKeyUp(e.keyCode || 0x41);
  }
});

// ── Preset & Capsule Buttons ──────────────────────────────────────────────────
document.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.preset) applyPreset(btn.dataset.preset);
  });
});

document.getElementById('btn-replay-knock')?.addEventListener('click', () => {
  triggerKnockDemo();
});

document.getElementById('btn-knock-accept')?.addEventListener('click', () => {
  isKnockPeeking = false;
  guestMode = 'co-type';
  catAudio.playSoftLand();
  showGuestBubble(`嗨！我是 ${guestDisplayName}，站你旁边一起敲键盘啦 🐾`, 3000);
  renderWindows(true);
});

document.getElementById('btn-knock-decline')?.addEventListener('click', () => {
  isKnockPeeking = false;
  showHostBubble(`😅 下次再约 ${guestDisplayName} 串门~`, 2400);
  renderWindows(true);
});

pillPoseBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover(openGuestPopover === 'pose' ? 'none' : 'pose');
});
pillPlayBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover(openGuestPopover === 'play' ? 'none' : 'play');
});
pillGameBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover(openGuestPopover === 'game' ? 'none' : 'game');
});

type DemoCoopGameKey = 'piano' | 'fishing' | 'cafe' | 'tail';
const DEMO_COOP_GAMES: Record<
  DemoCoopGameKey,
  { icon: string; title: string; sub: string; tab?: 'fishing' | 'cafe' | 'tail' }
> = {
  piano: {
    icon: '🎹',
    title: '4K 音游合弹',
    sub: '支持自动同步自定义曲谱；双方点头同意后直接开弹！',
  },
  fishing: {
    icon: '🎣',
    title: '大船双猫钓鱼',
    sub: '同船甩双竿，大鱼咬钩一起抱腰拔萝卜拉上来！',
    tab: 'fishing',
  },
  cafe: {
    icon: '☕',
    title: '双猫猫咖吧台',
    sub: '一猫打奶泡拉花、一猫试喝打分（支持亲自介入拉花）！',
    tab: 'cafe',
  },
  tail: {
    icon: '😼',
    title: '偷袭尾巴 · 升级版老吴',
    sub: '蹲伏晃屁股蓄力偷袭对方尾巴，互整笑料拉满！',
    tab: 'tail',
  },
};
let pendingDemoGame: DemoCoopGameKey | null = null;

function openDemoGameInvite(gameId: DemoCoopGameKey): void {
  const g = DEMO_COOP_GAMES[gameId];
  pendingDemoGame = gameId;
  setGuestPopover('none');
  catAudio.playAgentNotice('done');
  hostEngine.kickDuoImpulse(-0.14, 0, 0.08, 0);
  guestEngine.kickDuoImpulse(-0.16, 0, -0.08, 0);
  showHostBubble(`🎮 一起玩「${g.icon} ${g.title}」吗？`, 3200);
  window.setTimeout(() => {
    if (pendingDemoGame === gameId) {
      showGuestBubble(`好呀好呀，随时走起！🐾`, 3000, 'sweet');
    }
  }, 380);
  gameTitleEl.textContent = `🎮 已向 ${guestDisplayName} 发出「${g.icon} ${g.title}」联机邀请`;
  gameSubEl.textContent = g.sub;
  btnGameAccept.textContent = g.tab ? `🚀 模拟同意 · 进入 3D 实景` : `🎹 模拟同意 · 试弹合奏`;
  gameCardEl.classList.remove('hidden');
}

document.querySelectorAll<HTMLButtonElement>('#guest-game-popover [data-pill-game]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const id = (btn.dataset.pillGame || 'cafe') as DemoCoopGameKey;
    openDemoGameInvite(id);
  });
});

btnGameCancel.addEventListener('click', () => {
  pendingDemoGame = null;
  gameCardEl.classList.add('hidden');
  showGuestBubble('先继续陪你敲键盘，想玩随时点 🎮 游戏~', 2600);
});

btnGameAccept.addEventListener('click', () => {
  const gameId = pendingDemoGame;
  pendingDemoGame = null;
  gameCardEl.classList.add('hidden');
  if (!gameId) return;
  const g = DEMO_COOP_GAMES[gameId];
  if (g.tab) {
    window.location.href = `/visit-coop-demos.html?tab=${g.tab}`;
    return;
  }
  // 4K Piano quick duet preview right on the desk!
  applyPreset('co-type', true);
  catAudio.playAgentNotice('done');
  hostEngine.triggerCheerDemo();
  guestEngine.triggerCheerDemo();
  showHostBubble('🎹 双方已进入 4K 音游合弹！（桌面端直接弹出同步谱面）', 3600);
  showGuestBubble('♪ 叮咚叮咚~ 一起连击 100% 冲冲冲！✨', 3600, 'sweet');
});

pillCotypeBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover('none');
  applyPreset('co-type');
});
pillStackBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover('none');
  applyPreset(isStackedMode() ? 'co-type' : 'stack');
});
pillSwapBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover('none');
  const prevEdge = stackEdge;
  const nextMode = guestMode === 'stack' ? 'stack-host-top' : 'stack';
  if (prevEdge !== 'none') {
    guestMode = nextMode;
    stackEdge = prevEdge;
    catAudio.playSoftLand();
    showGuestBubble(nextMode === 'stack' ? '🔄 换成大橘在上面一起扒屏！' : '🔄 换成主猫在上面一起扒屏！', 2400);
    renderWindows(true);
  } else {
    applyPreset(nextMode);
  }
});
pillBesideBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover('none');
  applyPreset('beside');
});

// ── Unified Window Transform Compositor (Stacked Head-Riding + Duo Social FX) ─
let socialOffHostX = 0;
let socialOffHostY = 0;
let socialOffGuestX = 0;
let socialOffGuestY = 0;
let rideX = 0;
let rideY = 0;
let rideRoll = 0;
let lastRideTs = performance.now();

function applyWindowTransforms(hostX: number, hostY: number, guestX: number, guestY: number): void {
  const hActive = Math.abs(hostX) > 0.05 || Math.abs(hostY) > 0.05;
  const gActive = Math.abs(guestX) > 0.05 || Math.abs(guestY) > 0.05;
  hostWinEl.style.transform = hActive ? `translate3d(${hostX.toFixed(2)}px, ${hostY.toFixed(2)}px, 0)` : '';
  guestWinEl.style.transform = gActive ? `translate3d(${guestX.toFixed(2)}px, ${guestY.toFixed(2)}px, 0)` : '';
  // Keep the guest action pill anchored calmly while the top cat rides the bottom cat's swaying head!
  if (gActive && isStackedMode() && stackEdge === 'none') {
    guestPillEl.style.translate = `${(-guestX).toFixed(2)}px ${(-guestY).toFixed(2)}px`;
  } else if (guestPillEl.style.translate) {
    guestPillEl.style.translate = '';
  }
}

function tickStackedRiderFollow(nowMs: number): void {
  const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastRideTs) / 1000));
  lastRideTs = nowMs;

  const uprightStack = !isKnockPeeking && isStackedMode() && stackEdge === 'none' && !activeDrag;
  let hostRideX = 0;
  let hostRideY = 0;
  let guestRideX = 0;
  let guestRideY = 0;

  if (uprightStack) {
    const guestOnTop = guestMode === 'stack';
    const bottomEng = guestOnTop ? hostEngine : guestEngine;
    const topEng = guestOnTop ? guestEngine : hostEngine;

    const crown = bottomEng.getHeadCrownOffsetPx();
    const kX = 1 - Math.exp(-dt * 18);
    const kY = 1 - Math.exp(-dt * 15);
    rideX += (crown.dx - rideX) * kX;
    rideY += (crown.dy * 0.78 - rideY) * kY;

    // Gentle, calm head-balance tilt so rapid typing feels cozy and steady rather than shaky!
    const targetRoll = Math.max(
      -0.09,
      Math.min(0.09, crown.roll * 0.18 + crown.tiltZ * 0.30),
    );
    rideRoll += (targetRoll - rideRoll) * (1 - Math.exp(-dt * 14));

    topEng.setChinRestRideRoll(rideRoll);
    bottomEng.setChinRestRideRoll(0);

    if (guestOnTop) {
      guestRideX = rideX;
      guestRideY = rideY;
    } else {
      hostRideX = rideX;
      hostRideY = rideY;
    }
  } else {
    const kReset = 1 - Math.exp(-dt * 20);
    rideX *= 1 - kReset;
    rideY *= 1 - kReset;
    rideRoll *= 1 - kReset;
    if (Math.abs(rideX) < 0.05) rideX = 0;
    if (Math.abs(rideY) < 0.05) rideY = 0;
    if (Math.abs(rideRoll) < 0.002) rideRoll = 0;
    hostEngine.setChinRestRideRoll(0);
    guestEngine.setChinRestRideRoll(0);
  }

  applyWindowTransforms(
    hostRideX + socialOffHostX,
    hostRideY + socialOffHostY,
    guestRideX + socialOffGuestX,
    guestRideY + socialOffGuestY,
  );

  // Drive Plan 1 / Plan 2 zero-keyboard guest companion props & poses when separated & not mid-social-choreo
  guestCompanion.update(dt, duoSocial.isActive());

  requestAnimationFrame(tickStackedRiderFollow);
}
requestAnimationFrame(tickStackedRiderFollow);

// ── Two-Cat Social Choreography (Gentle Idle Auto-Groom + Manual Groom / Slap Fight!) ─
const duoSocial = new DuoSocialController({
  desktopEl,
  fxCanvas: duoFxCanvas,
  hostWinEl,
  guestWinEl,
  hostEngine,
  guestEngine,
  getArrangement: (): DuoArrangement => {
    if (isKnockPeeking || activeDrag) return 'unavailable';
    if (isStackedMode()) {
      if (stackEdge !== 'none') return 'unavailable';
      return guestMode === 'stack-host-top' ? 'stack-host-top' : 'stack-guest-top';
    }
    if (hostPeek !== 'none' || guestMode === 'edge-left' || guestMode === 'edge-right') {
      return 'unavailable';
    }
    const hCx = hostPos.x + HOST_W * 0.5;
    const hCy = hostPos.y + HOST_H * 0.5;
    const gCx = guestPos.x + guestSize.w * 0.5;
    const gCy = guestPos.y + guestSize.h * 0.5;
    if (Math.abs(gCx - hCx) <= 255 && Math.abs(gCy - hCy) <= 72) {
      return 'side-by-side';
    }
    return 'unavailable';
  },
  prepareForManualGroom: () => {
    if (isStackedMode()) {
      // Stacked at screen edge -> pull back onto desk while preserving which cat is on top!
      applyPreset(guestMode === 'stack-host-top' ? 'stack-host-top' : 'stack', true);
    } else {
      applyPreset('co-type', true);
    }
  },
  prepareForManualFight: () => {
    applyPreset('co-type', true);
  },
  showHostBubble,
  showGuestBubble,
  clearBubbles: clearAllBubbles,
  setSocialOffsets: (hx, hy, gx, gy) => {
    socialOffHostX = hx;
    socialOffHostY = hy;
    socialOffGuestX = gx;
    socialOffGuestY = gy;
  },
  onPhaseChange: (phase) => {
    const grooming = phase === 'approach' || phase === 'grooming' || phase === 'sweet_finish';
    const fighting = phase === 'snap' || phase === 'slap_fight' || phase === 'freeze_awkward';
    btnDuoGroom.classList.toggle('active', grooming);
    pillGroomBtn.classList.toggle('active', grooming);
    btnDuoFight.classList.toggle('active', fighting);
    pillFightBtn.classList.toggle('active', fighting);
    pillPlayBtn.classList.toggle('pink', grooming);
    pillPlayBtn.classList.toggle('fight', fighting);
  },
});

btnDuoGroom.addEventListener('click', () => {
  duoSocial.triggerManualGroom();
});
btnDuoFight.addEventListener('click', () => {
  duoSocial.triggerManualFight();
});
pillGroomBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover('none');
  duoSocial.triggerManualGroom();
});
pillFightBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  setGuestPopover('none');
  duoSocial.triggerManualFight();
});
chkAutoGroom.addEventListener('change', () => {
  duoSocial.setAutoEnabled(chkAutoGroom.checked);
  if (chkAutoGroom.checked) {
    showGuestBubble('⏱️ 已开启闲时自动互舔（发呆 40～60 秒温柔触发一次）', 2600, 'sweet');
  } else {
    showGuestBubble('⏸️ 已暂停自动互舔，随时可点按钮手动触发哦~', 2200);
  }
});

// Double-clicking the gap between the two cats (or mid-grooming) playfully sparks a slap fight!
desktopEl.addEventListener('dblclick', (e) => {
  if (e.target instanceof HTMLButtonElement || e.target instanceof HTMLInputElement) return;
  const phase = duoSocial.getPhase();
  if (phase === 'approach' || phase === 'grooming' || phase === 'sweet_finish') {
    duoSocial.triggerProvoke();
    return;
  }
  const deskR = desktopEl.getBoundingClientRect();
  const cx = e.clientX - deskR.left;
  const cy = e.clientY - deskR.top;
  const hCx = hostPos.x + HOST_W * 0.5;
  const hCy = hostPos.y + HOST_H * 0.5;
  const gCx = guestPos.x + guestSize.w * 0.5;
  const gCy = guestPos.y + guestSize.h * 0.5;
  const midX = (hCx + gCx) * 0.5;
  const midY = (hCy + gCy) * 0.5;
  if (Math.abs(cx - midX) <= 72 && Math.abs(cy - midY) <= 84 && Math.abs(gCx - hCx) <= 255) {
    duoSocial.triggerProvoke();
  }
});

const chkFrames = document.getElementById('chk-show-frames') as HTMLInputElement;
chkFrames.addEventListener('change', () => {
  hostWinEl.classList.toggle('show-frame', chkFrames.checked);
  guestWinEl.classList.toggle('show-frame', chkFrames.checked);
});

// Live Hot-Swap Carried-Prop Switcher (persists remembered default + instant mid-visit swap!)
function syncGuestPropUI(): void {
  document.querySelectorAll<HTMLButtonElement>('#guest-prop-chips [data-guest-prop]').forEach((el) => {
    el.classList.toggle('active', el.dataset.guestProp === currentGuestProp);
  });
  document.querySelectorAll<HTMLButtonElement>('#guest-pose-prop-row [data-pill-prop]').forEach((el) => {
    el.classList.toggle('active', el.dataset.pillProp === currentGuestProp);
  });
}

function selectGuestProp(rawMode: unknown, source: 'self' | 'peer' = 'self'): void {
  const mode: GuestCompanionPropMode = saveVisitGuestProp(normalizeVisitGuestProp(rawMode));
  currentGuestProp = mode;
  guestCompanion.setPropMode(mode);
  syncGuestPropUI();
  setGuestPopover('none');
  // Brief 2.6s lively preview of the new prop, then settle peacefully back to calm sitting!
  guestCompanion.pulseCompanionActivity(2.6);
  if (guestMode !== 'beside' && guestMode !== 'free') {
    applyPreset('beside', true);
  } else {
    duoSocial.notifyUserActivity(true);
  }
  const meta = VISIT_GUEST_PROP_META[mode];
  const bubble = source === 'peer' ? meta.peerSwitchBubble(guestDisplayName) : meta.selfSwitchBubble;
  showGuestBubble(bubble, 3000, 'sweet');
}

syncGuestPropUI();

const ACT_BUBBLES: Record<RemoteFriendActivity, string> = {
  idle: '💤 朋友闲下来啦，乖乖揣手休息中…',
  busy: '🔥 朋友正在忙！同步活跃节拍陪你一起卷（绝不传按键）',
  ai: '🤖 朋友那边在跑 AI，跟着一起托腮思考中…',
  privacy: '🙈 检测到密码输入！主猫和客猫同步捂眼保护隐私',
};

document.querySelectorAll<HTMLButtonElement>('#guest-prop-chips [data-guest-prop]').forEach((btn) => {
  btn.addEventListener('click', () => {
    selectGuestProp(btn.dataset.guestProp, 'self');
  });
});

document.querySelectorAll<HTMLButtonElement>('#guest-pose-prop-row [data-pill-prop]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    selectGuestProp(btn.dataset.pillProp, 'self');
  });
});

document.getElementById('btn-sim-peer-prop')?.addEventListener('click', () => {
  const curIdx = VISIT_GUEST_PROP_ORDER.indexOf(currentGuestProp);
  const nextProp = VISIT_GUEST_PROP_ORDER[(curIdx + 1) % VISIT_GUEST_PROP_ORDER.length];
  selectGuestProp(nextProp, 'peer');
});

document.querySelectorAll<HTMLButtonElement>('#friend-act-chips [data-friend-act]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const act = (btn.dataset.friendAct || 'busy') as RemoteFriendActivity;
    document
      .querySelectorAll('#friend-act-chips [data-friend-act]')
      .forEach((el) => el.classList.toggle('active', el === btn));
    guestCompanion.setActivity(act);
    if (guestMode !== 'beside' && guestMode !== 'free') {
      applyPreset('beside', true);
    } else {
      duoSocial.notifyUserActivity(true);
    }
    // In privacy simulation, BOTH host & guest cats cover their eyes together!
    hostEngine.setPrivacyMode(act === 'privacy');
    showGuestBubble(ACT_BUBBLES[act], 2800, act === 'privacy' ? 'innocent' : 'default');
  });
});

// Skin chips
document.querySelectorAll<HTMLButtonElement>('#skin-chips [data-breed]').forEach((btn) => {
  btn.addEventListener('click', () => {
    guestBreed = btn.dataset.breed || 'orange-tabby';
    document.querySelectorAll('#skin-chips [data-breed]').forEach((el) => el.classList.toggle('active', el === btn));
    applyGuestAppearance();
  });
});
const hatBtn = document.getElementById('btn-toggle-hat') as HTMLButtonElement;
hatBtn.addEventListener('click', () => {
  guestSantaHat = !guestSantaHat;
  hatBtn.classList.toggle('active', guestSantaHat);
  applyGuestAppearance();
});

// ── Saved Friends + Remarks Demo (persisted via real localStorage helpers!) ──
const uidInp = document.getElementById('inp-uid') as HTMLInputElement;
const remarkRow = document.getElementById('save-remark-row') as HTMLElement;
const remarkInp = document.getElementById('inp-remark') as HTMLInputElement;
const bannerEl = document.getElementById('demo-status-banner') as HTMLElement;
const friendsListEl = document.getElementById('friends-list') as HTMLElement;
const friendsCountEl = document.getElementById('friends-count') as HTMLElement;

let friends: SavedFriendEntry[] = getSavedFriends();
if (friends.length === 0) {
  // Seed 2 cute sample friends using the new 7-char alphanumeric UID format!
  upsertSavedFriend('KC-7K9M3P2', '开黑搭子·老王', '小黑猫', 'orange-tabby');
  friends = upsertSavedFriend('KC-8H4N6W5', '设计小姐姐', '白团子', 'white');
}
let editingUid: string | null = null;

function setBanner(text: string, kind: 'waiting' | 'ok' | 'error' = 'waiting'): void {
  bannerEl.textContent = text;
  bannerEl.className = `status-banner${kind === 'ok' ? ' ok' : kind === 'error' ? ' error' : ''}`;
}

function renderFriends(): void {
  friendsCountEl.textContent = `${friends.length} 位好友`;
  friendsListEl.innerHTML = '';
  for (let idx = 0; idx < friends.length; idx++) {
    const f = friends[idx];
    const item = document.createElement('div');
    item.className = 'friend-item';

    const dot = document.createElement('span');
    dot.className = `f-dot${idx % 2 === 0 ? ' online' : ''}`;
    dot.title = idx % 2 === 0 ? '在线' : '离线';
    item.appendChild(dot);

    if (editingUid === f.uid) {
      const inp = document.createElement('input');
      inp.className = 'inp';
      inp.style.height = '24px';
      inp.maxLength = 16;
      inp.value = f.remark === f.uid ? '' : f.remark;
      inp.placeholder = '输入新备注名…';
      const commit = () => {
        const nextR = inp.value.trim().slice(0, 16);
        editingUid = null;
        friends = updateFriendRemark(f.uid, nextR);
        setBanner(`✏️ 已将 ${f.uid} 备注为「${nextR || f.uid}」`, 'ok');
        if (guestUid === f.uid) {
          guestDisplayName = resolveFriendDisplayName(f.uid, f.lastNick || f.uid, friends);
          applyGuestAppearance();
          renderWindows(false);
        }
        renderFriends();
      };
      inp.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') commit();
        else if (ev.key === 'Escape') {
          editingUid = null;
          renderFriends();
        }
      });
      const okBtn = document.createElement('button');
      okBtn.className = 'f-btn knock';
      okBtn.type = 'button';
      okBtn.textContent = '✓';
      okBtn.addEventListener('click', commit);
      item.append(inp, okBtn);
      friendsListEl.appendChild(item);
      window.setTimeout(() => {
        inp.focus();
        inp.select();
      }, 15);
      continue;
    }

    const meta = document.createElement('div');
    meta.className = 'f-meta';
    const rEl = document.createElement('span');
    rEl.className = 'f-remark';
    rEl.textContent = f.remark || f.uid;
    const uEl = document.createElement('span');
    uEl.className = 'f-uid';
    uEl.textContent = f.lastNick && f.lastNick !== f.remark ? `${f.lastNick} · ${f.uid}` : f.uid;
    meta.append(rEl, uEl);
    item.appendChild(meta);

    const kBtn = document.createElement('button');
    kBtn.className = 'f-btn knock';
    kBtn.type = 'button';
    kBtn.textContent = '🚪';
    kBtn.title = `给 ${f.remark || f.uid} 敲门`;
    kBtn.addEventListener('click', () => {
      uidInp.value = f.uid;
      if (f.lastBreed) guestBreed = f.lastBreed;
      setBanner(`🚪 咚咚咚！已向「${f.remark || f.uid}」(${f.uid}) 敲门！`, 'waiting');
      triggerKnockDemo(f.remark || f.lastNick || f.uid, f.uid);
    });

    const eBtn = document.createElement('button');
    eBtn.className = 'f-btn';
    eBtn.type = 'button';
    eBtn.textContent = '✏️';
    eBtn.title = '修改备注';
    eBtn.addEventListener('click', () => {
      editingUid = f.uid;
      renderFriends();
    });

    const dBtn = document.createElement('button');
    dBtn.className = 'f-btn del';
    dBtn.type = 'button';
    dBtn.textContent = '×';
    dBtn.title = '删除好友';
    dBtn.addEventListener('click', () => {
      friends = removeSavedFriend(f.uid);
      setBanner(`已移除好友 ${f.remark || f.uid}`, 'ok');
      renderFriends();
    });

    item.append(kBtn, eBtn, dBtn);
    friendsListEl.appendChild(item);
  }
}

document.getElementById('btn-toggle-save')?.addEventListener('click', () => {
  const uid = normalizeUidInput(uidInp.value);
  if (!UID_PATTERN.test(uid)) {
    setBanner('⚠️ 请先输入好友 UID（如 7K9M3P2 或 KC-7K9M3P2）再点 ⭐', 'error');
    uidInp.focus();
    return;
  }
  uidInp.value = uid;
  remarkRow.classList.toggle('hidden');
  if (!remarkRow.classList.contains('hidden')) {
    const existing = friends.find((f) => f.uid === uid);
    remarkInp.value = existing?.remark && existing.remark !== uid ? existing.remark : '';
    remarkInp.focus();
  }
});

function commitSaveFriend(): void {
  const uid = normalizeUidInput(uidInp.value);
  if (!UID_PATTERN.test(uid)) {
    setBanner('⚠️ 请输入正确的好友 UID（如 KC-7K9M3P2）', 'error');
    return;
  }
  const r = remarkInp.value.trim().slice(0, 16);
  friends = upsertSavedFriend(uid, r || uid);
  remarkInp.value = '';
  remarkRow.classList.add('hidden');
  setBanner(`⭐ 已保存好友「${r || uid}」(${uid})！`, 'ok');
  renderFriends();
}

document.getElementById('btn-save-friend')?.addEventListener('click', commitSaveFriend);
remarkInp.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') commitSaveFriend();
});

document.getElementById('btn-knock-uid')?.addEventListener('click', () => {
  const uid = normalizeUidInput(uidInp.value);
  if (!UID_PATTERN.test(uid)) {
    setBanner('⚠️ 请输入好友 UID（如 7K9M3P2 或 KC-7K9M3P2）', 'error');
    uidInp.focus();
    return;
  }
  uidInp.value = uid;
  const disp = resolveFriendDisplayName(uid, uid, friends);
  setBanner(`🚪 咚咚咚！已向「${disp}」(${uid}) 敲门，等待对方开门…`, 'waiting');
  triggerKnockDemo(disp, uid);
});
uidInp.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('btn-knock-uid')?.click();
});

renderFriends();
window.addEventListener('resize', () => renderWindows(true));
// Initial layout: classic side-by-side shared-keyboard co-typing!
requestAnimationFrame(() => applyPreset('co-type'));
