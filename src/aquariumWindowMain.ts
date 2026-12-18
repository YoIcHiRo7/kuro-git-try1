import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { mountAquariumView } from './aquariumView';
import {
  AQUARIUM_CHANNEL_NAME,
  AQUARIUM_MAX_SLOTS,
  AQUARIUM_SPECIES,
  AQUARIUM_SPECIES_MAP,
  calcAquariumTreatYield,
  loadAquariumState,
  normalizeAquariumState,
  saveAquariumState,
  type AquariumCatchEventPayload,
  type AquariumDockSide,
  type AquariumFishEntry,
  type AquariumSpeciesSpec,
  type AquariumState,
} from './aquariumTypes';
import { ensureStudioCoopSprites } from './coopFishProcedural';
import {
  DEFAULT_FISHING_SNAPSHOT,
  loadFishingSnapshot,
  normalizeFishingSnapshot,
  saveFishingSnapshot,
  type FishingSnapshot,
  type FishingTreatFlavor,
} from './fishingTypes';

const IS_TAURI = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const RAW_DEMO_PARAM = !IS_TAURI ? new URLSearchParams(location.search).get('demo') : null;
const IS_DEMOTEST_PATH = !IS_TAURI && /^\/demotest(?:\/|$)/.test(location.pathname);
const DEMO_PARAM = RAW_DEMO_PARAM ?? (IS_DEMOTEST_PATH ? 'all' : null);
const IS_PREVIEW = DEMO_PARAM === '1' || DEMO_PARAM === 'all' || DEMO_PARAM === 'coop';
const INSPECT_AUTO_CLOSE_MS = 4000;
let previewFilterMode: 'all' | 'coop' | 'classic' =
  DEMO_PARAM === 'coop' ? 'coop' : DEMO_PARAM === '1' ? 'classic' : 'all';

interface DockInfoPayload {
  open: boolean;
  docked: boolean;
  dockSide: AquariumDockSide;
  x: number;
  y: number;
}

interface AquariumRectPayload {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  docked: boolean;
  dockSide: AquariumDockSide;
  userScale: number;
  baseLogicalW: number;
  baseLogicalH: number;
}

const FLAVOR_LABEL_ZH: Record<FishingTreatFlavor, string> = {
  chicken: '🍗 鸡肉猫条',
  salmon: '🍣 三文鱼猫条',
  lobster: '🦞 龙虾猫条',
};

const FLAVOR_LABEL_EN: Record<FishingTreatFlavor, string> = {
  chicken: '🍗 Chicken Treat',
  salmon: '🍣 Salmon Treat',
  lobster: '🦞 Lobster Treat',
};

const FLAVOR_ICON: Record<FishingTreatFlavor, string> = {
  chicken: '🍗',
  salmon: '🍣',
  lobster: '🦞',
};

const QUALITY_ZH = ['普通', '银星', '金星', '幻彩'];
const QUALITY_EN = ['Normal', 'Silver', 'Gold', 'Prismatic'];

let currentLocaleTag = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'zh-CN';
let currentLocale: 'zh' | 'en' = currentLocaleTag.toLowerCase().startsWith('zh') ? 'zh' : 'en';
let aquariumState: AquariumState = IS_PREVIEW ? normalizeAquariumState(null) : loadAquariumState();
let fishingSnapshot: FishingSnapshot = IS_PREVIEW ? normalizeFishingSnapshot(DEFAULT_FISHING_SNAPSHOT) : loadFishingSnapshot();
let activeDrawerTab: 'tank' | 'dex' = 'tank';
let drawerOpen = false;
let toastTimer: number | null = null;
let draggingWindow = false;
let clearTankConfirmPending = false;
let clearTankConfirmTimer: number | null = null;
let desktopHudMode: 'auto' | 'always' | 'hidden' = 'auto';
let hudHotkey = 'Alt+Shift+H';
let aqHudLeaveTimer: number | null = null;
let aqHudIntroTimer: number | null = null;
let coopStudioSubscribed = false;

// Inspect card auto-close state (4.0s countdown, pauses while hovered!)
let inspectedSpeciesId: AquariumFishEntry['speciesId'] | null = null;
let inspectRemainingMs = 0;
let inspectHovered = false;
let inspectLastTickMs = 0;
let inspectRafId: number | null = null;

// DOM refs
const tankWrapEl = document.querySelector('.aq-tank-wrap') as HTMLDivElement;
const statusTextEl = document.getElementById('aq-status-text') as HTMLSpanElement;
const closeTankBtn = document.getElementById('aq-btn-close-tank') as HTMLButtonElement;
const dragBtn = document.getElementById('aq-btn-drag') as HTMLButtonElement;
const snapBtn = document.getElementById('aq-btn-snap') as HTMLButtonElement;
const labelsBtn = document.getElementById('aq-btn-labels') as HTMLButtonElement;
const crownBtn = document.getElementById('aq-btn-crown') as HTMLButtonElement;
const demoFilterBtn = document.getElementById('aq-btn-demo-filter') as HTMLButtonElement | null;
const manageBtn = document.getElementById('aq-btn-manage') as HTMLButtonElement;
const dupBadgeEl = document.getElementById('aq-dup-badge') as HTMLSpanElement;

const inspectCardEl = document.getElementById('aq-inspect-card') as HTMLDivElement;
const inspectImgEl = document.getElementById('aq-inspect-img') as HTMLImageElement;
const inspectNameEl = document.getElementById('aq-inspect-name') as HTMLDivElement;
const inspectCloseBtn = document.getElementById('aq-inspect-close') as HTMLButtonElement;
const inspectTagsEl = document.getElementById('aq-inspect-tags') as HTMLDivElement;
const inspectBioEl = document.getElementById('aq-inspect-bio') as HTMLDivElement;
const inspectFootEl = document.getElementById('aq-inspect-foot') as HTMLDivElement;
const inspectTimerFillEl = document.getElementById('aq-inspect-timer-fill') as HTMLDivElement;

const drawerEl = document.getElementById('aq-drawer') as HTMLDivElement;
const tabTankBtn = document.getElementById('aq-tab-tank') as HTMLButtonElement;
const tabDexBtn = document.getElementById('aq-tab-dex') as HTMLButtonElement;
const drawerCloseBtn = document.getElementById('aq-drawer-close') as HTMLButtonElement;
const drawerBodyEl = document.getElementById('aq-drawer-body') as HTMLDivElement;
const toastEl = document.getElementById('aq-toast') as HTMLDivElement;
const ctxMenuEl = document.getElementById('aq-ctx-menu') as HTMLDivElement | null;
const ctxToggleHudBtn = document.getElementById('aq-ctx-toggle-hud') as HTMLButtonElement | null;
const ctxToggleHudLabelEl = document.getElementById('aq-ctx-toggle-hud-label') as HTMLSpanElement | null;
const ctxToggleHudKbdEl = document.getElementById('aq-ctx-toggle-hud-kbd') as HTMLSpanElement | null;
const ctxManageBtn = document.getElementById('aq-ctx-manage') as HTMLButtonElement | null;
const ctxCloseBtn = document.getElementById('aq-ctx-close') as HTMLButtonElement | null;

const treatBtns: Record<FishingTreatFlavor, HTMLButtonElement> = {
  chicken: document.getElementById('aq-treat-chicken') as HTMLButtonElement,
  salmon: document.getElementById('aq-treat-salmon') as HTMLButtonElement,
  lobster: document.getElementById('aq-treat-lobster') as HTMLButtonElement,
};
const treatCntEls: Record<FishingTreatFlavor, HTMLSpanElement> = {
  chicken: document.getElementById('aq-cnt-chicken') as HTMLSpanElement,
  salmon: document.getElementById('aq-cnt-salmon') as HTMLSpanElement,
  lobster: document.getElementById('aq-cnt-lobster') as HTMLSpanElement,
};

const channel =
  !IS_PREVIEW && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(AQUARIUM_CHANNEL_NAME) : null;

function isEn(): boolean {
  return currentLocale === 'en';
}

function showToast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.classList.remove('show');
    toastTimer = null;
  }, 2200);
}

function normalizeHudMode(raw?: string): 'auto' | 'always' | 'hidden' {
  return raw === 'always' || raw === 'hidden' ? raw : 'auto';
}

function syncAqContextMenuLabels(): void {
  if (ctxToggleHudLabelEl) {
    ctxToggleHudLabelEl.textContent =
      desktopHudMode === 'hidden'
        ? isEn()
          ? '👁 Show Buttons'
          : '👁 显示按钮'
        : isEn()
          ? '🙈 Hide Buttons'
          : '🙈 隐藏按钮';
  }
  if (ctxToggleHudKbdEl) {
    const clean = hudHotkey.trim();
    ctxToggleHudKbdEl.textContent = clean;
    ctxToggleHudKbdEl.classList.toggle('hidden', !clean);
  }
  if (ctxManageBtn) {
    ctxManageBtn.textContent = isEn() ? '⚙️ Manage Tank' : '⚙️ 管理鱼缸';
  }
  if (ctxCloseBtn) {
    ctxCloseBtn.textContent = isEn() ? '× Close Tank' : '× 收起鱼缸';
  }
}

function closeAqContextMenu(): void {
  if (!ctxMenuEl) return;
  ctxMenuEl.classList.add('hidden');
  document.documentElement.classList.remove('aq-context-open');
}

function openAqContextMenu(clientX: number, clientY: number): void {
  if (!ctxMenuEl) return;
  syncAqContextMenuLabels();
  ctxMenuEl.classList.remove('hidden');
  document.documentElement.classList.add('aq-context-open');
  const rect = ctxMenuEl.getBoundingClientRect();
  const maxX = Math.max(6, window.innerWidth - rect.width - 6);
  const maxY = Math.max(6, window.innerHeight - rect.height - 6);
  ctxMenuEl.style.left = `${Math.max(6, Math.min(maxX, clientX))}px`;
  ctxMenuEl.style.top = `${Math.max(6, Math.min(maxY, clientY))}px`;
}

function applyAqHudMode(mode: 'auto' | 'always' | 'hidden', nextHotkey?: string): void {
  desktopHudMode = normalizeHudMode(mode);
  if (typeof nextHotkey === 'string') {
    hudHotkey = nextHotkey.trim();
  }
  document.documentElement.dataset.hudMode = desktopHudMode;
  if (desktopHudMode === 'hidden') {
    if (aqHudLeaveTimer !== null) {
      window.clearTimeout(aqHudLeaveTimer);
      aqHudLeaveTimer = null;
    }
    if (aqHudIntroTimer !== null) {
      window.clearTimeout(aqHudIntroTimer);
      aqHudIntroTimer = null;
    }
    document.documentElement.classList.remove('aq-hud-hover', 'aq-hud-intro');
  }
  syncAqContextMenuLabels();
}

function triggerAqHudIntroReveal(durationMs = 2200): void {
  if (desktopHudMode !== 'auto') return;
  document.documentElement.classList.add('aq-hud-intro');
  if (aqHudIntroTimer !== null) window.clearTimeout(aqHudIntroTimer);
  aqHudIntroTimer = window.setTimeout(() => {
    aqHudIntroTimer = null;
    document.documentElement.classList.remove('aq-hud-intro');
  }, durationMs);
}

function setAqHudHovered(hovered: boolean): void {
  if (hovered) {
    if (aqHudLeaveTimer !== null) {
      window.clearTimeout(aqHudLeaveTimer);
      aqHudLeaveTimer = null;
    }
    document.documentElement.classList.add('aq-hud-hover');
    return;
  }
  if (draggingWindow || drawerOpen || tankWrapEl?.classList.contains('is-resizing')) return;
  if (aqHudLeaveTimer !== null) window.clearTimeout(aqHudLeaveTimer);
  aqHudLeaveTimer = window.setTimeout(() => {
    aqHudLeaveTimer = null;
    if (!draggingWindow && !drawerOpen && !tankWrapEl?.classList.contains('is-resizing')) {
      document.documentElement.classList.remove('aq-hud-hover');
    }
  }, 750);
}

function showAqHudToggledToast(mode: string, hotkey?: string): void {
  const hk = (hotkey ?? hudHotkey).trim();
  if (mode === 'hidden') {
    showToast(
      isEn()
        ? hk
          ? `Buttons hidden · ${hk} to show`
          : 'Buttons hidden · Right-click to show'
        : hk
          ? `已隐藏按钮 · 按 ${hk} 恢复`
          : '已隐藏按钮 · 右键可恢复',
    );
  } else if (mode === 'always') {
    showToast(isEn() ? 'Buttons: Always Show' : '按钮显示：始终显示');
  } else {
    showToast(isEn() ? 'Buttons: Show on Hover' : '按钮显示：悬停显示');
  }
}

let rightDragTracking = false;
let rightDragStartX = 0;
let rightDragStartY = 0;
let rightDragMoved = false;
let suppressContextMenuUntil = 0;

applyAqHudMode(desktopHudMode, hudHotkey);
document.documentElement.addEventListener('pointerenter', () => setAqHudHovered(true));
document.documentElement.addEventListener('pointermove', () => setAqHudHovered(true), { passive: true });
document.documentElement.addEventListener('pointerleave', () => setAqHudHovered(false));
window.addEventListener('blur', () => {
  rightDragTracking = false;
  closeAqContextMenu();
  setAqHudHovered(false);
});
window.addEventListener(
  'pointerdown',
  (ev) => {
    if (
      ev.button === 2 &&
      !drawerOpen &&
      tankWrapEl.classList.contains('is-3d') &&
      ev.target instanceof HTMLCanvasElement &&
      ev.target.id === 'aq-canvas'
    ) {
      rightDragTracking = true;
      rightDragStartX = ev.clientX;
      rightDragStartY = ev.clientY;
      rightDragMoved = false;
      suppressContextMenuUntil = 0;
    } else if (ev.button === 2) {
      rightDragTracking = false;
      rightDragMoved = false;
      suppressContextMenuUntil = 0;
    }
  },
  true,
);
window.addEventListener(
  'pointermove',
  (ev) => {
    if (!rightDragTracking) return;
    if ((ev.buttons & 2) === 0) {
      rightDragTracking = false;
      return;
    }
    if (Math.hypot(ev.clientX - rightDragStartX, ev.clientY - rightDragStartY) > 5) {
      rightDragMoved = true;
      suppressContextMenuUntil = performance.now() + 450;
    }
  },
  true,
);
window.addEventListener(
  'pointerup',
  (ev) => {
    if (ev.button !== 2 || !rightDragTracking) return;
    if (Math.hypot(ev.clientX - rightDragStartX, ev.clientY - rightDragStartY) > 5) {
      rightDragMoved = true;
    }
    if (rightDragMoved) {
      suppressContextMenuUntil = performance.now() + 450;
    }
    rightDragTracking = false;
  },
  true,
);
window.addEventListener(
  'pointercancel',
  () => {
    rightDragTracking = false;
  },
  true,
);
window.addEventListener('contextmenu', (ev) => {
  ev.preventDefault();
  if (rightDragMoved || performance.now() < suppressContextMenuUntil) {
    rightDragMoved = false;
    suppressContextMenuUntil = 0;
    return;
  }
  openAqContextMenu(ev.clientX, ev.clientY);
});
window.addEventListener('pointerdown', (ev) => {
  if (ctxMenuEl && !ctxMenuEl.classList.contains('hidden') && !ctxMenuEl.contains(ev.target as Node)) {
    closeAqContextMenu();
  }
});
window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') {
    closeAqContextMenu();
  }
});
ctxToggleHudBtn?.addEventListener('click', () => {
  closeAqContextMenu();
  if (IS_TAURI) {
    invoke<string>('toggle_desktop_hud_mode').catch(() => {});
  } else {
    const next = desktopHudMode === 'hidden' ? 'auto' : 'hidden';
    applyAqHudMode(next);
    showAqHudToggledToast(next);
  }
});
ctxManageBtn?.addEventListener('click', () => {
  closeAqContextMenu();
  drawerOpen = true;
  closeInspectCard();
  drawerEl.classList.add('open');
  document.documentElement.classList.add('aq-drawer-open');
  renderStaticChrome();
});
ctxCloseBtn?.addEventListener('click', () => {
  closeAqContextMenu();
  closeTankBtn.click();
});

function getTotalDuplicates(): number {
  return aquariumState.tankFish.reduce((sum, f) => sum + Math.max(0, f.extraCount || 0), 0);
}

function refreshCoopSpritesInDom(): void {
  if (drawerOpen) {
    const imgs = drawerBodyEl.querySelectorAll<HTMLImageElement>('img[data-coop-species-id]');
    imgs.forEach((img) => {
      const sid = img.dataset.coopSpeciesId as AquariumFishEntry['speciesId'] | undefined;
      const spec = sid ? AQUARIUM_SPECIES_MAP[sid] : undefined;
      if (!spec) return;
      const nextSrc = spec.spriteUrl;
      if (nextSrc && img.src !== nextSrc) {
        img.src = nextSrc;
      }
    });
  }
  if (inspectedSpeciesId) {
    const spec = AQUARIUM_SPECIES_MAP[inspectedSpeciesId];
    if (spec?.coopExclusive) {
      const nextSrc = spec.spriteUrl;
      if (nextSrc && inspectImgEl.src !== nextSrc) {
        inspectImgEl.src = nextSrc;
      }
    }
  }
}

function requestStudioCoopSprites(): void {
  if (coopStudioSubscribed) return;
  coopStudioSubscribed = true;
  ensureStudioCoopSprites(() => {
    refreshCoopSpritesInDom();
  });
}

function persistAquariumState(broadcast = true): void {
  aquariumState = normalizeAquariumState(aquariumState);
  if (IS_PREVIEW) return;
  saveAquariumState(aquariumState);
  if (broadcast) {
    channel?.postMessage({ type: 'state', state: aquariumState });
    if (IS_TAURI) {
      invoke('aquarium_sync_state', { snapshot: aquariumState }).catch(() => {});
    }
  }
}

function emitTreatDelta(deltas: Partial<Record<FishingTreatFlavor, number>>): void {
  const clean: Record<string, number> = {};
  for (const flv of ['chicken', 'salmon', 'lobster'] as const) {
    const n = Math.floor(Number(deltas[flv] ?? 0) || 0);
    if (n > 0) {
      clean[flv] = n;
      fishingSnapshot.treatBag[flv] = (fishingSnapshot.treatBag[flv] ?? 0) + n;
    }
  }
  if (Object.keys(clean).length === 0) return;
  renderTreatShelf();
  if (IS_TAURI) {
    invoke('aquarium_exchange_treat_delta', { deltas: clean }).catch(() => {});
  } else {
    channel?.postMessage({ type: 'treat-delta', deltas: clean });
  }
}

function renderStaticChrome(): void {
  const count = aquariumState.tankFish.length;
  const dupTotal = getTotalDuplicates();

  document.title = isEn() ? 'KuroCat Aquarium' : 'KuroCat 鱼缸';
  closeTankBtn.title = isEn() ? 'Close aquarium' : '收起鱼缸';
  snapBtn.title = isEn() ? 'Snap next to KuroCat' : '贴靠猫咪';
  const resizeTip = isEn()
    ? 'Drag to resize proportionally (double-click to reset)'
    : '拖动等比缩放（双击恢复默认）';
  document.querySelectorAll<HTMLDivElement>('.aq-rz').forEach((el) => {
    el.title = resizeTip;
  });

  statusTextEl.textContent = isEn() ? `Aquarium · ${count}` : `鱼缸 · ${count}`;

  snapBtn.classList.toggle('hidden', aquariumState.docked);
  snapBtn.textContent = isEn() ? '🧲 Dock' : '🧲 贴靠';
  dragBtn.title = isEn() ? 'Drag to move aquarium' : '拖动鱼缸位置';
  labelsBtn.classList.toggle('active', aquariumState.showLabels);
  labelsBtn.textContent = isEn() ? '🏷️ Names' : '🏷️ 鱼名';

  const hasCrown = Boolean(
    fishingSnapshot.crownUnlocked ||
      (fishingSnapshot.dexCounts.crown ?? 0) > 0 ||
      fishingSnapshot.diamondCrownUnlocked ||
      (fishingSnapshot.dexCounts.diamond_crown ?? 0) > 0,
  );
  crownBtn.classList.toggle('hidden', !hasCrown);
  crownBtn.classList.toggle('active', aquariumState.showCrownDecor);
  crownBtn.textContent = isEn() ? '👑 Crown' : '👑 沉宝';

  manageBtn.classList.toggle('active', drawerOpen);
  const manageLabel = manageBtn.querySelector('span:first-child');
  if (manageLabel) manageLabel.textContent = isEn() ? '⚙️ Manage' : '⚙️ 管理';

  dupBadgeEl.classList.toggle('hidden', dupTotal <= 0);
  dupBadgeEl.textContent = dupTotal > 0 ? (isEn() ? `Trade ${dupTotal}` : `可换 ${dupTotal}`) : '';
  manageBtn.title =
    dupTotal > 0
      ? isEn()
        ? `Manage tank (${count} displayed · ${dupTotal} duplicate(s) exchangeable for treats)`
        : `管理鱼缸（缸内展示 ${count} 种 · ${dupTotal} 条重复鱼可兑换猫条）`
      : isEn()
        ? `Manage tank (${count} displayed)`
        : `管理鱼缸（缸内展示 ${count} 种）`;

  tabTankBtn.textContent = isEn() ? `🐟 Tank (${count})` : `🐟 缸内 (${count})`;
  tabDexBtn.textContent = isEn() ? '📖 Fish Dex' : '📖 鱼类图鉴';
  syncAqContextMenuLabels();

  engine.update(aquariumState.tankFish, aquariumState.showLabels, hasCrown && aquariumState.showCrownDecor);
  renderTreatShelf();
  if (drawerOpen) {
    renderDrawerBody();
  }
}

function renderTreatShelf(): void {
  for (const flv of ['chicken', 'salmon', 'lobster'] as const) {
    const stock = Math.max(0, Math.floor(fishingSnapshot.treatBag?.[flv] ?? 0));
    treatCntEls[flv].textContent = String(stock);
    treatBtns[flv].disabled = stock <= 0;
    treatBtns[flv].title = isEn()
      ? `Feed ${FLAVOR_LABEL_EN[flv]} to KuroCat`
      : `给小猫喂 ${FLAVOR_LABEL_ZH[flv]}`;
  }
}

function closeInspectCard(): void {
  inspectedSpeciesId = null;
  inspectRemainingMs = 0;
  inspectCardEl.classList.remove('open');
  if (inspectRafId !== null) {
    window.cancelAnimationFrame(inspectRafId);
    inspectRafId = null;
  }
}

function startInspectCountdown(): void {
  if (inspectRafId !== null) window.cancelAnimationFrame(inspectRafId);
  inspectLastTickMs = performance.now();
  const step = (now: number) => {
    if (!inspectedSpeciesId) {
      inspectRafId = null;
      return;
    }
    const dtMs = Math.min(100, Math.max(0, now - inspectLastTickMs));
    inspectLastTickMs = now;
    if (!inspectHovered) {
      inspectRemainingMs = Math.max(0, inspectRemainingMs - dtMs);
    }
    const pct = Math.max(0, Math.min(1, inspectRemainingMs / INSPECT_AUTO_CLOSE_MS));
    inspectTimerFillEl.style.transform = `scaleX(${pct.toFixed(4)})`;
    if (inspectRemainingMs <= 0) {
      closeInspectCard();
      return;
    }
    inspectRafId = window.requestAnimationFrame(step);
  };
  inspectRafId = window.requestAnimationFrame(step);
}

function openInspectCard(entry: AquariumFishEntry): void {
  const spec = AQUARIUM_SPECIES_MAP[entry.speciesId];
  const dexCount = Math.max(
    1 + entry.extraCount,
    Math.floor(Number(fishingSnapshot.dexCounts?.[entry.speciesId] ?? 0) || 0),
  );
  const yieldInfo = calcAquariumTreatYield(entry.speciesId, entry.quality);

  inspectedSpeciesId = entry.speciesId;
  inspectRemainingMs = INSPECT_AUTO_CLOSE_MS;
  inspectHovered = false;
  inspectTimerFillEl.style.transform = 'scaleX(1)';

  inspectImgEl.src = spec.spriteUrl;
  inspectImgEl.alt = isEn() ? spec.nameEn : spec.nameZh;
  inspectNameEl.textContent = isEn() ? spec.nameEn : spec.nameZh;

  const qLabel = isEn() ? QUALITY_EN[entry.quality] : QUALITY_ZH[entry.quality];
  const rLabel = isEn() ? spec.rarityLabelEn : spec.rarityLabelZh;
  const caughtText = isEn() ? `Caught ×${dexCount}` : `已钓 ×${dexCount}`;

  inspectTagsEl.innerHTML = '';
  const rarityTag = document.createElement('span');
  rarityTag.className = 'aq-tag';
  rarityTag.style.background = `${spec.rarityColor}28`;
  rarityTag.style.color = spec.rarityColor;
  rarityTag.textContent = rLabel;
  inspectTagsEl.appendChild(rarityTag);

  for (const txt of [qLabel, `${entry.cm} cm`, caughtText]) {
    const tag = document.createElement('span');
    tag.className = 'aq-tag';
    tag.textContent = txt;
    inspectTagsEl.appendChild(tag);
  }
  if (entry.extraCount > 0) {
    const dupTag = document.createElement('span');
    dupTag.className = 'aq-tag';
    dupTag.style.background = 'rgba(251, 191, 36, 0.22)';
    dupTag.style.color = '#fde68a';
    dupTag.textContent = isEn() ? `+${entry.extraCount} extra` : `重复 ${entry.extraCount}`;
    inspectTagsEl.appendChild(dupTag);
  }

  inspectBioEl.textContent = isEn() ? spec.bioEn : spec.bioZh;

  inspectFootEl.innerHTML = '';
  if (entry.extraCount > 0) {
    const extraBtn = document.createElement('button');
    extraBtn.className = 'aq-btn-lime';
    extraBtn.type = 'button';
    const extraYield = yieldInfo.count * entry.extraCount;
    extraBtn.textContent = isEn()
      ? `Trade Extra → ${FLAVOR_ICON[yieldInfo.flavor]}×${extraYield}`
      : `换余 → ${FLAVOR_ICON[yieldInfo.flavor]}×${extraYield}`;
    extraBtn.addEventListener('click', () => {
      exchangeExtrasForSpecies(entry.speciesId);
      closeInspectCard();
    });
    inspectFootEl.appendChild(extraBtn);
  } else if (isDexDisplayEntry(entry)) {
    const removeBtn = document.createElement('button');
    removeBtn.className = 'aq-btn-subtle';
    removeBtn.type = 'button';
    removeBtn.textContent = isEn() ? 'Remove from Tank' : '移出展示';
    removeBtn.addEventListener('click', () => {
      removeDisplaySpecimenFromTank(entry.speciesId);
      closeInspectCard();
    });
    inspectFootEl.appendChild(removeBtn);
  } else {
    const tradeBtn = document.createElement('button');
    tradeBtn.className = 'aq-btn-lime';
    tradeBtn.type = 'button';
    tradeBtn.textContent = isEn()
      ? `Trade ${FLAVOR_ICON[yieldInfo.flavor]}×${yieldInfo.count}`
      : `🍖 换 ${FLAVOR_ICON[yieldInfo.flavor]}×${yieldInfo.count}`;
    tradeBtn.addEventListener('click', () => {
      exchangeSpecimenFromTank(entry.speciesId);
      closeInspectCard();
    });
    inspectFootEl.appendChild(tradeBtn);
  }

  inspectCardEl.classList.add('open');
  startInspectCountdown();
}

function exchangeExtrasForSpecies(speciesId: AquariumFishEntry['speciesId']): void {
  const entry = aquariumState.tankFish.find((f) => f.speciesId === speciesId);
  if (!entry || entry.extraCount <= 0) return;
  const yieldInfo = calcAquariumTreatYield(speciesId, entry.quality);
  const totalCount = yieldInfo.count * entry.extraCount;
  entry.extraCount = 0;
  persistAquariumState(true);
  emitTreatDelta({ [yieldInfo.flavor]: totalCount });
  renderStaticChrome();
  showToast(
    isEn()
      ? `Traded extras → ${FLAVOR_LABEL_EN[yieldInfo.flavor]} ×${totalCount}`
      : `已换余 → ${FLAVOR_LABEL_ZH[yieldInfo.flavor]} ×${totalCount}`,
  );
}

function exchangeAllDuplicates(): void {
  const deltas: Record<FishingTreatFlavor, number> = { chicken: 0, salmon: 0, lobster: 0 };
  let cleared = 0;
  for (const entry of aquariumState.tankFish) {
    if (entry.extraCount > 0) {
      const y = calcAquariumTreatYield(entry.speciesId, entry.quality);
      deltas[y.flavor] += y.count * entry.extraCount;
      cleared += entry.extraCount;
      entry.extraCount = 0;
    }
  }
  if (cleared <= 0) return;
  persistAquariumState(true);
  emitTreatDelta(deltas);
  renderStaticChrome();
  const totalTreats = deltas.chicken + deltas.salmon + deltas.lobster;
  showToast(
    isEn()
      ? `Traded ${cleared} duplicates → ${totalTreats} treats!`
      : `已将 ${cleared} 条重复鱼换成 ${totalTreats} 根猫条！`,
  );
}

function exchangeSpecimenFromTank(speciesId: AquariumFishEntry['speciesId']): void {
  const idx = aquariumState.tankFish.findIndex((f) => f.speciesId === speciesId);
  if (idx < 0) return;
  const entry = aquariumState.tankFish[idx];
  const yieldInfo = calcAquariumTreatYield(speciesId, entry.quality);
  const totalCopies = 1 + Math.max(0, entry.extraCount);
  const totalTreats = yieldInfo.count * totalCopies;
  aquariumState.tankFish.splice(idx, 1);
  persistAquariumState(true);
  emitTreatDelta({ [yieldInfo.flavor]: totalTreats });
  renderStaticChrome();
  showToast(
    isEn()
      ? `Exchanged → ${FLAVOR_LABEL_EN[yieldInfo.flavor]} ×${totalTreats}`
      : `已换取 ${FLAVOR_LABEL_ZH[yieldInfo.flavor]} ×${totalTreats}`,
  );
}

function isDexDisplayEntry(entry: AquariumFishEntry): boolean {
  return entry.uid.startsWith('dex-');
}

function resetClearTankConfirm(): void {
  clearTankConfirmPending = false;
  if (clearTankConfirmTimer !== null) {
    window.clearTimeout(clearTankConfirmTimer);
    clearTankConfirmTimer = null;
  }
}

function removeDisplaySpecimenFromTank(speciesId: AquariumFishEntry['speciesId']): void {
  const idx = aquariumState.tankFish.findIndex((f) => f.speciesId === speciesId);
  if (idx < 0) return;
  const entry = aquariumState.tankFish[idx];
  const spec = AQUARIUM_SPECIES_MAP[speciesId];
  let tradedTreats = 0;
  let tradedFlavor: FishingTreatFlavor | null = null;
  if (entry.extraCount > 0) {
    const yieldInfo = calcAquariumTreatYield(speciesId, entry.quality);
    tradedTreats = yieldInfo.count * entry.extraCount;
    tradedFlavor = yieldInfo.flavor;
  }
  aquariumState.tankFish.splice(idx, 1);
  persistAquariumState(true);
  if (tradedTreats > 0 && tradedFlavor) {
    emitTreatDelta({ [tradedFlavor]: tradedTreats });
  }
  renderStaticChrome();
  const nm = isEn() ? spec.nameEn : spec.nameZh;
  showToast(
    tradedTreats > 0 && tradedFlavor
      ? isEn()
        ? `Removed ${nm} (extras → ${FLAVOR_LABEL_EN[tradedFlavor]} ×${tradedTreats})`
        : `已移出 ${nm}（重复鱼已换 ${FLAVOR_LABEL_ZH[tradedFlavor]} ×${tradedTreats}）`
      : isEn()
        ? `Removed ${nm} from display`
        : `已将 ${nm} 移出鱼缸展示`,
  );
}

function clearTankDisplay(): void {
  resetClearTankConfirm();
  if (aquariumState.tankFish.length === 0) return;
  const deltas: Record<FishingTreatFlavor, number> = { chicken: 0, salmon: 0, lobster: 0 };
  let tradedDuplicates = 0;
  for (const entry of aquariumState.tankFish) {
    if (entry.extraCount > 0) {
      const y = calcAquariumTreatYield(entry.speciesId, entry.quality);
      deltas[y.flavor] += y.count * entry.extraCount;
      tradedDuplicates += entry.extraCount;
    }
  }
  aquariumState.tankFish = [];
  aquariumState.seededLegacy = true;
  closeInspectCard();
  persistAquariumState(true);
  const totalTreats = deltas.chicken + deltas.salmon + deltas.lobster;
  if (totalTreats > 0) {
    emitTreatDelta(deltas);
  }
  renderStaticChrome();
  showToast(
    tradedDuplicates > 0
      ? isEn()
        ? `Cleared tank (${tradedDuplicates} extras → ${totalTreats} treats) · Dex intact`
        : `已清空展示（${tradedDuplicates} 条重复鱼已换 ${totalTreats} 猫条），图鉴完整保留`
      : isEn()
        ? 'Cleared tank display · Re-add anytime from Fish Dex'
        : '已清空鱼缸展示，可随时在「图鉴」重新放入',
  );
}

function putDexFishIntoTank(speciesId: AquariumFishEntry['speciesId']): void {
  const spec = AQUARIUM_SPECIES_MAP[speciesId];
  if (!spec) return;
  if (aquariumState.tankFish.some((f) => f.speciesId === speciesId)) return;
  const dexCnt = Math.floor(Number(fishingSnapshot.dexCounts?.[speciesId] ?? 0) || 0);
  if (dexCnt <= 0) return;
  const maxSlots = aquariumState.maxSlots || AQUARIUM_MAX_SLOTS;
  if (aquariumState.tankFish.length >= maxSlots) {
    showToast(isEn() ? `Tank is full (${maxSlots} max)` : `鱼缸已满（最多展示 ${maxSlots} 种）`);
    return;
  }
  const entry: AquariumFishEntry = {
    uid: `dex-${speciesId}-${Date.now()}`,
    speciesId,
    cm: Math.round((spec.minCm + spec.maxCm) * 0.6),
    quality: (dexCnt >= 5 ? 2 : dexCnt >= 2 ? 1 : 0) as 0 | 1 | 2 | 3,
    caughtAt: new Date().toTimeString().slice(0, 5),
    extraCount: 0,
  };
  aquariumState.tankFish.unshift(entry);
  aquariumState.seededLegacy = true;
  persistAquariumState(true);
  renderStaticChrome();
  engine.splashInFish(entry, aquariumState.dockSide);
  showToast(isEn() ? `Put ${spec.nameEn} into tank!` : `已将 ${spec.nameZh} 放入鱼缸！`);
}

function renderDrawerBody(): void {
  drawerBodyEl.innerHTML = '';

  if (activeDrawerTab === 'tank') {
    const dupTotal = getTotalDuplicates();
    const coopCount = aquariumState.tankFish.filter((f) => Boolean(AQUARIUM_SPECIES_MAP[f.speciesId]?.coopExclusive)).length;
    const soloCount = aquariumState.tankFish.length - coopCount;
    const unlockedSpeciesCount = AQUARIUM_SPECIES.filter(
      (sp) =>
        aquariumState.tankFish.some((f) => f.speciesId === sp.id) ||
        Math.floor(Number(fishingSnapshot.dexCounts?.[sp.id] ?? 0) || 0) > 0,
    ).length;

    const summaryBar = document.createElement('div');
    summaryBar.className = 'aq-summary-bar';
    const summaryMeta = document.createElement('div');
    summaryMeta.className = 'aq-summary-meta';
    const summaryLine = document.createElement('div');
    if (aquariumState.tankFish.length > 0) {
      summaryLine.textContent = isEn()
        ? `Solo ${soloCount} · Co-op ${coopCount}`
        : `单人 ${soloCount} 种 · 双人专属 ${coopCount} 种`;
    } else {
      summaryLine.textContent = isEn()
        ? `Tank empty · ${unlockedSpeciesCount} caught in Dex`
        : `当前展示 0 种 · 图鉴已钓 ${unlockedSpeciesCount} 种`;
    }
    const summarySub = document.createElement('div');
    summarySub.className = 'aq-summary-sub';
    summarySub.textContent =
      dupTotal > 0
        ? isEn()
          ? `${dupTotal} extra fish exchangeable · Re-add any caught fish in Dex`
          : `含历史伴钓与联机渔获 · 重复 ${dupTotal} 条可换猫条`
        : isEn()
          ? 'Includes solo & co-op catches · Toggle display in Fish Dex'
          : '含历史伴钓与联机渔获 · 图鉴中可自由放入展示';
    summaryMeta.append(summaryLine, summarySub);
    summaryBar.appendChild(summaryMeta);

    if (aquariumState.tankFish.length > 0) {
      const clearBtn = document.createElement('button');
      clearBtn.className = clearTankConfirmPending ? 'aq-mini-btn danger-confirm' : 'aq-mini-btn danger';
      clearBtn.type = 'button';
      clearBtn.textContent = clearTankConfirmPending
        ? isEn()
          ? 'Confirm Clear'
          : '再次点击确认清空'
        : isEn()
          ? 'Clear Tank'
          : '清空鱼缸';
      clearBtn.title = isEn()
        ? 'Clear displayed fish from tank (Fish Dex records stay intact)'
        : '清空当前鱼缸展示（图鉴记录完整保留，可随时在「图鉴」重新放入）';
      clearBtn.addEventListener('click', () => {
        if (!clearTankConfirmPending) {
          clearTankConfirmPending = true;
          if (clearTankConfirmTimer !== null) window.clearTimeout(clearTankConfirmTimer);
          clearTankConfirmTimer = window.setTimeout(() => {
            resetClearTankConfirm();
            if (drawerOpen && activeDrawerTab === 'tank') renderDrawerBody();
          }, 3500);
          renderDrawerBody();
          return;
        }
        clearTankDisplay();
      });
      summaryBar.appendChild(clearBtn);
    }
    drawerBodyEl.appendChild(summaryBar);

    if (dupTotal > 0) {
      const banner = document.createElement('div');
      banner.className = 'aq-dup-banner';
      const txt = document.createElement('span');
      txt.textContent = isEn() ? `${dupTotal} duplicate(s) ready to trade` : `重复鱼 ${dupTotal} 条可换猫条`;
      const btn = document.createElement('button');
      btn.className = 'aq-mini-btn accent';
      btn.type = 'button';
      btn.textContent = isEn() ? 'Trade All Extra' : '重复全换猫条';
      btn.addEventListener('click', () => exchangeAllDuplicates());
      banner.append(txt, btn);
      drawerBodyEl.appendChild(banner);
    }

    const optRow = document.createElement('div');
    optRow.className = 'aq-opt-row';
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = aquariumState.autoExchangeDuplicates;
    cb.addEventListener('change', () => {
      aquariumState.autoExchangeDuplicates = cb.checked;
      persistAquariumState(true);
    });
    const span = document.createElement('span');
    span.textContent = isEn() ? 'Auto-trade duplicate fish to treats' : '重复鱼自动换猫条';
    label.append(cb, span);
    optRow.appendChild(label);
    drawerBodyEl.appendChild(optRow);

    if (aquariumState.tankFish.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'text-align:center;padding:24px 10px;font-size:11px;color:rgba(203,213,225,0.72);';
      empty.textContent =
        unlockedSpeciesCount > 0
          ? isEn()
            ? 'Tank is clear — switch to Fish Dex to put caught fish back in!'
            : '鱼缸已清空，切换到「鱼类图鉴」可随时把钓过的鱼放回鱼缸 🐠'
          : isEn()
            ? 'No fish swimming yet — go fishing to fill your aquarium!'
            : '鱼缸里还是空的，去钓鱼就会自动游进来啦 🎣';
      drawerBodyEl.appendChild(empty);
      return;
    }

    for (const entry of aquariumState.tankFish) {
      const spec = AQUARIUM_SPECIES_MAP[entry.speciesId];
      const yieldInfo = calcAquariumTreatYield(entry.speciesId, entry.quality);
      const isDisplayOnly = isDexDisplayEntry(entry);
      const row = document.createElement('div');
      row.className = 'aq-fish-row';

      const img = document.createElement('img');
      img.className = 'aq-fish-row-img';
      if (spec.coopExclusive) {
        img.dataset.coopSpeciesId = spec.id;
      }
      img.src = spec.spriteUrl;
      img.alt = isEn() ? spec.nameEn : spec.nameZh;

      const meta = document.createElement('div');
      meta.className = 'aq-fish-row-meta';

      const nameLine = document.createElement('div');
      nameLine.className = 'aq-fish-row-name';
      const nm = document.createElement('span');
      nm.textContent = isEn() ? spec.nameEn : spec.nameZh;
      nameLine.appendChild(nm);

      if (spec.coopExclusive) {
        const coopPill = document.createElement('span');
        coopPill.className = 'aq-coop-pill';
        coopPill.textContent = isEn() ? 'Co-op' : '双人';
        nameLine.appendChild(coopPill);
      }

      const totalOwned = 1 + Math.max(0, entry.extraCount);
      if (totalOwned > 1) {
        const pill = document.createElement('span');
        pill.className = 'aq-count-pill';
        pill.textContent = `×${totalOwned}`;
        nameLine.appendChild(pill);
      }

      const sub = document.createElement('div');
      sub.className = 'aq-fish-row-sub';
      const qTxt = isEn() ? QUALITY_EN[entry.quality] : QUALITY_ZH[entry.quality];
      const dupTxt =
        entry.extraCount > 0
          ? isEn()
            ? ` · ${entry.extraCount} extra`
            : ` · 重复 ${entry.extraCount}`
          : '';
      sub.textContent = `${isEn() ? spec.rarityLabelEn : spec.rarityLabelZh} · ${qTxt} · ${entry.cm}cm${dupTxt}`;

      meta.append(nameLine, sub);

      const actions = document.createElement('div');
      actions.className = 'aq-fish-row-actions';
      if (entry.extraCount > 0) {
        const extraBtn = document.createElement('button');
        extraBtn.className = 'aq-mini-btn accent';
        extraBtn.type = 'button';
        extraBtn.textContent = isEn() ? 'Extra' : '换余';
        extraBtn.title = isEn()
          ? `Trade ${entry.extraCount} duplicate(s) for treats`
          : `仅将 ${entry.extraCount} 条重复鱼换成猫条，保留鱼缸里这条`;
        extraBtn.addEventListener('click', () => exchangeExtrasForSpecies(entry.speciesId));
        actions.appendChild(extraBtn);
      }
      if (isDisplayOnly) {
        const removeBtn = document.createElement('button');
        removeBtn.className = 'aq-mini-btn';
        removeBtn.type = 'button';
        removeBtn.textContent = isEn() ? 'Remove' : '移出';
        removeBtn.title = isEn() ? 'Remove from tank display' : '移出鱼缸展示（图鉴记录保留）';
        removeBtn.addEventListener('click', () => removeDisplaySpecimenFromTank(entry.speciesId));
        actions.appendChild(removeBtn);
      } else {
        const tradeBtn = document.createElement('button');
        tradeBtn.className = 'aq-mini-btn';
        tradeBtn.type = 'button';
        tradeBtn.textContent = `${FLAVOR_ICON[yieldInfo.flavor]}×${yieldInfo.count * totalOwned}`;
        tradeBtn.title = isEn() ? 'Trade for treats & remove from tank' : '换取猫条并移出鱼缸';
        tradeBtn.addEventListener('click', () => exchangeSpecimenFromTank(entry.speciesId));
        actions.appendChild(tradeBtn);
      }

      row.append(img, meta, actions);
      drawerBodyEl.appendChild(row);
    }
  } else {
    // Fish Dex Tab: 3 clear sections (12 Solo + 9 Co-op Exclusive + 4 Treasures & Crowns)
    requestStudioCoopSprites();

    const soloSpecies = AQUARIUM_SPECIES.filter((s) => !s.coopExclusive);
    const coopSpecies = AQUARIUM_SPECIES.filter((s) => Boolean(s.coopExclusive));

    const getSpeciesDexState = (spec: AquariumSpeciesSpec) => {
      const tankMatch = aquariumState.tankFish.find((f) => f.speciesId === spec.id);
      const dexCnt = Math.max(
        tankMatch ? 1 + tankMatch.extraCount : 0,
        Math.floor(Number(fishingSnapshot.dexCounts?.[spec.id] ?? 0) || 0),
      );
      return { tankMatch, dexCnt, unlocked: dexCnt > 0 };
    };

    const appendSectionHead = (titleText: string, hintText?: string, isCoopSection = false) => {
      const head = document.createElement('div');
      head.className = `aq-dex-section-head${isCoopSection ? ' is-coop' : ''}`;
      const titleEl = document.createElement('span');
      titleEl.textContent = titleText;
      head.appendChild(titleEl);
      drawerBodyEl.appendChild(head);
      if (hintText) {
        const hint = document.createElement('div');
        hint.className = 'aq-dex-coop-hint';
        hint.textContent = hintText;
        drawerBodyEl.appendChild(hint);
      }
    };

    const buildFishDexCard = (spec: AquariumSpeciesSpec): HTMLDivElement => {
      const { tankMatch, dexCnt, unlocked } = getSpeciesDexState(spec);
      const card = document.createElement('div');
      card.className = `aq-dex-card${unlocked ? '' : ' locked'}${spec.coopExclusive ? ' is-coop' : ''}`;

      const img = document.createElement('img');
      img.className = 'aq-dex-thumb';
      if (spec.coopExclusive) {
        img.dataset.coopSpeciesId = spec.id;
      }
      img.src = spec.spriteUrl;
      img.alt = unlocked ? (isEn() ? spec.nameEn : spec.nameZh) : '???';

      const info = document.createElement('div');
      info.className = 'aq-dex-info';
      const name = document.createElement('div');
      name.className = 'aq-dex-name';
      name.style.color = unlocked ? spec.rarityColor : '#94a3b8';
      name.textContent = unlocked ? (isEn() ? spec.nameEn : spec.nameZh) : '???';

      const cnt = document.createElement('div');
      cnt.className = 'aq-dex-count';
      if (unlocked) {
        cnt.textContent = isEn() ? `Caught ×${dexCnt}` : `已钓 ×${dexCnt}`;
      } else if (spec.coopExclusive) {
        const coopTag = document.createElement('span');
        coopTag.className = 'aq-dex-coop-tag';
        coopTag.textContent = isEn() ? 'Co-op Only' : '双人限定';
        cnt.appendChild(coopTag);
      } else {
        cnt.textContent = isEn() ? spec.rarityLabelEn : spec.rarityLabelZh;
      }

      info.append(name, cnt);
      card.append(img, info);

      if (unlocked) {
        const actionWrap = document.createElement('div');
        actionWrap.className = 'aq-dex-action';
        if (tankMatch) {
          const badge = document.createElement('span');
          badge.className = 'aq-dex-in-tank';
          badge.textContent = isEn() ? 'In Tank' : '在缸中';
          actionWrap.appendChild(badge);
        } else {
          const putBtn = document.createElement('button');
          putBtn.className = 'aq-mini-btn accent';
          putBtn.type = 'button';
          putBtn.textContent = isEn() ? '+ Tank' : '+ 放入';
          putBtn.title = isEn() ? 'Put this caught fish into the aquarium' : '放入鱼缸展示';
          putBtn.addEventListener('click', () => putDexFishIntoTank(spec.id));
          actionWrap.appendChild(putBtn);
        }
        card.appendChild(actionWrap);
      }

      return card;
    };

    // Section 1: Solo Sea Dex (12 species)
    const soloUnlocked = soloSpecies.filter((s) => getSpeciesDexState(s).unlocked).length;
    appendSectionHead(
      isEn()
        ? `🎣 Solo Sea Dex · ${soloUnlocked} / ${soloSpecies.length}`
        : `🎣 单人海产图鉴 · ${soloUnlocked} / ${soloSpecies.length}`,
    );
    const soloGrid = document.createElement('div');
    soloGrid.className = 'aq-dex-grid';
    for (const spec of soloSpecies) {
      soloGrid.appendChild(buildFishDexCard(spec));
    }
    drawerBodyEl.appendChild(soloGrid);

    // Section 2: Co-op Exclusive Dex (9 species)
    const coopUnlocked = coopSpecies.filter((s) => getSpeciesDexState(s).unlocked).length;
    appendSectionHead(
      isEn()
        ? `🤝 Co-op Exclusive Dex · ${coopUnlocked} / ${coopSpecies.length}`
        : `🤝 双人联机限定图鉴 · ${coopUnlocked} / ${coopSpecies.length}`,
      isEn()
        ? 'Unlock in Dual-Cat Fishing · Display freely in both Solo & Co-op tanks'
        : '双人联机钓鱼解锁 · 解锁后单人/双人鱼缸均可放入展示',
      true,
    );
    const coopGrid = document.createElement('div');
    coopGrid.className = 'aq-dex-grid';
    for (const spec of coopSpecies) {
      coopGrid.appendChild(buildFishDexCard(spec));
    }
    drawerBodyEl.appendChild(coopGrid);

    // Section 3: Treasures & Crowns (4 items)
    const specials: Array<{
      id: 'drumstick' | 'crown' | 'diamond_crown' | 'twin_bond_crown';
      emoji: string;
      nameZh: string;
      nameEn: string;
      color: string;
      coopExclusive?: boolean;
    }> = [
      { id: 'drumstick', emoji: '🍗', nameZh: '大鸡腿', nameEn: 'Drumstick', color: '#86efac' },
      { id: 'crown', emoji: '👑', nameZh: '黄金皇冠', nameEn: 'Golden Crown', color: '#facc15' },
      { id: 'diamond_crown', emoji: '💎', nameZh: '钻石皇冠', nameEn: 'Diamond Crown', color: '#7dd3fc' },
      {
        id: 'twin_bond_crown',
        emoji: '🐚',
        nameZh: '羁绊贝壳皇冠',
        nameEn: 'Pearl Shell Crown',
        color: '#fde68a',
        coopExclusive: true,
      },
    ];
    const isSpecialUnlocked = (sp: (typeof specials)[number]) => {
      const cntVal = Math.floor(Number(fishingSnapshot.dexCounts?.[sp.id] ?? 0) || 0);
      return {
        cntVal,
        unlocked:
          cntVal > 0 ||
          (sp.id === 'crown' && fishingSnapshot.crownUnlocked) ||
          (sp.id === 'diamond_crown' && fishingSnapshot.diamondCrownUnlocked) ||
          (sp.id === 'twin_bond_crown' && Boolean(fishingSnapshot.twinCrownUnlocked)),
      };
    };
    const specialUnlocked = specials.filter((sp) => isSpecialUnlocked(sp).unlocked).length;
    appendSectionHead(
      isEn()
        ? `👑 Treasures & Crowns · ${specialUnlocked} / ${specials.length}`
        : `👑 奇珍与皇冠 · ${specialUnlocked} / ${specials.length}`,
    );
    const specialGrid = document.createElement('div');
    specialGrid.className = 'aq-dex-grid';
    for (const sp of specials) {
      const { cntVal, unlocked } = isSpecialUnlocked(sp);
      const card = document.createElement('div');
      card.className = `aq-dex-card${unlocked ? '' : ' locked'}${sp.coopExclusive ? ' is-coop' : ''}`;

      const em = document.createElement('div');
      em.className = 'aq-dex-emoji';
      em.textContent = sp.emoji;

      const info = document.createElement('div');
      info.className = 'aq-dex-info';
      const name = document.createElement('div');
      name.className = 'aq-dex-name';
      name.style.color = unlocked ? sp.color : '#94a3b8';
      name.textContent = unlocked ? (isEn() ? sp.nameEn : sp.nameZh) : '???';

      const cnt = document.createElement('div');
      cnt.className = 'aq-dex-count';
      if (unlocked) {
        const cntTxt = document.createElement('span');
        cntTxt.textContent = isEn() ? `Caught ×${Math.max(1, cntVal)}` : `已钓 ×${Math.max(1, cntVal)}`;
        cnt.appendChild(cntTxt);
        if (sp.coopExclusive) {
          const coopTag = document.createElement('span');
          coopTag.className = 'aq-dex-coop-tag';
          coopTag.textContent = isEn() ? 'Co-op Only' : '双人限定';
          cnt.appendChild(coopTag);
        }
      } else if (sp.coopExclusive) {
        const coopTag = document.createElement('span');
        coopTag.className = 'aq-dex-coop-tag';
        coopTag.textContent = isEn() ? 'Co-op Only' : '双人限定';
        cnt.appendChild(coopTag);
      } else {
        cnt.textContent = isEn() ? 'Special' : '奇珍';
      }

      info.append(name, cnt);
      card.append(em, info);
      specialGrid.appendChild(card);
    }

    drawerBodyEl.appendChild(specialGrid);
  }
}

function isLinuxPlatform(): boolean {
  return /linux/i.test(navigator.userAgent || '');
}

function finishWindowDrag(): void {
  if (!draggingWindow || !IS_TAURI) return;
  draggingWindow = false;
  invoke('aquarium_finish_drag').catch(() => {});
}

function startWindowDrag(): void {
  if (!IS_TAURI || draggingWindow) return;
  draggingWindow = true;
  invoke('start_aquarium_drag')
    .then(() => {
      // On Windows & macOS, Tauri's start_dragging() blocks until pointer release and WebView2
      // may not deliver a subsequent mouseup/pointerup event; finalize docking immediately on return.
      if (!isLinuxPlatform()) {
        finishWindowDrag();
      }
    })
    .catch(() => {
      draggingWindow = false;
    });
}

const engine = mountAquariumView({
  preview: IS_PREVIEW,
  locale: () => currentLocaleTag,
  toast: showToast,
  inspect: (entry) => {
    if (drawerOpen) return;
    openInspectCard(entry);
  },
  onDragWindow:
    IS_TAURI && !IS_PREVIEW
      ? () => {
          if (!drawerOpen) startWindowDrag();
        }
      : undefined,
});

// Inspect card hover-pause listeners
inspectCardEl.addEventListener('mouseenter', () => {
  inspectHovered = true;
});
inspectCardEl.addEventListener('mouseleave', () => {
  inspectHovered = false;
  inspectLastTickMs = performance.now();
});
inspectCloseBtn.addEventListener('click', () => closeInspectCard());

// Bottom pill controls
dragBtn.addEventListener('mousedown', (ev) => {
  if (ev.button !== 0 || !IS_TAURI) return;
  startWindowDrag();
});

// Alt+Drag anywhere on the tank moves the aquarium window even when pill buttons are hidden.
tankWrapEl.addEventListener(
  'mousedown',
  (ev) => {
    if (ev.button !== 0 || !ev.altKey || !IS_TAURI || drawerOpen) return;
    ev.preventDefault();
    ev.stopPropagation();
    startWindowDrag();
  },
  true,
);

// 2D mode: plain left-drag (> 4px) on the aquarium canvas also moves the window (matching 3D mode).
let twoDLeftDown = false;
let twoDStartX = 0;
let twoDStartY = 0;
let twoDPointerId = -1;
let suppress2DClickUntil = 0;

tankWrapEl.addEventListener(
  'pointerdown',
  (ev) => {
    if (
      !IS_TAURI ||
      IS_PREVIEW ||
      drawerOpen ||
      tankWrapEl.classList.contains('is-3d') ||
      !ev.isPrimary ||
      ev.button !== 0 ||
      ev.altKey ||
      !(ev.target instanceof HTMLCanvasElement) ||
      ev.target.id !== 'aq-canvas'
    ) {
      return;
    }
    twoDLeftDown = true;
    twoDStartX = ev.clientX;
    twoDStartY = ev.clientY;
    twoDPointerId = ev.pointerId;
  },
  true,
);

window.addEventListener(
  'pointermove',
  (ev) => {
    if (!twoDLeftDown || ev.pointerId !== twoDPointerId) return;
    if ((ev.buttons & 1) === 0) {
      twoDLeftDown = false;
      twoDPointerId = -1;
      return;
    }
    if (Math.hypot(ev.clientX - twoDStartX, ev.clientY - twoDStartY) > 4) {
      twoDLeftDown = false;
      twoDPointerId = -1;
      suppress2DClickUntil = performance.now() + 350;
      startWindowDrag();
    }
  },
  true,
);

const clear2DDragState = () => {
  twoDLeftDown = false;
  twoDPointerId = -1;
};
window.addEventListener('pointerup', clear2DDragState, true);
window.addEventListener('pointercancel', clear2DDragState, true);
window.addEventListener('blur', clear2DDragState);

tankWrapEl.addEventListener(
  'click',
  (ev) => {
    if (
      performance.now() < suppress2DClickUntil &&
      ev.target instanceof HTMLCanvasElement &&
      ev.target.id === 'aq-canvas'
    ) {
      suppress2DClickUntil = 0;
      ev.preventDefault();
      ev.stopPropagation();
    }
  },
  true,
);

window.addEventListener('mouseup', finishWindowDrag);
window.addEventListener('pointerup', finishWindowDrag);
window.addEventListener('blur', finishWindowDrag);

snapBtn.addEventListener('click', () => {
  if (IS_TAURI) {
    invoke<DockInfoPayload | null>('aquarium_snap_to_pet')
      .then((info) => {
        if (info) {
          aquariumState.docked = info.docked;
          aquariumState.dockSide = info.dockSide === 'left' ? 'left' : 'right';
          persistAquariumState(false);
          renderStaticChrome();
        }
      })
      .catch(() => {});
  }
});

labelsBtn.addEventListener('click', () => {
  aquariumState.showLabels = !aquariumState.showLabels;
  persistAquariumState(true);
  renderStaticChrome();
});

crownBtn.addEventListener('click', () => {
  aquariumState.showCrownDecor = !aquariumState.showCrownDecor;
  persistAquariumState(true);
  renderStaticChrome();
});

manageBtn.addEventListener('click', () => {
  drawerOpen = !drawerOpen;
  if (drawerOpen) closeInspectCard();
  else resetClearTankConfirm();
  drawerEl.classList.toggle('open', drawerOpen);
  document.documentElement.classList.toggle('aq-drawer-open', drawerOpen);
  renderStaticChrome();
});

drawerCloseBtn.addEventListener('click', () => {
  drawerOpen = false;
  resetClearTankConfirm();
  drawerEl.classList.remove('open');
  document.documentElement.classList.remove('aq-drawer-open');
  renderStaticChrome();
});

tabTankBtn.addEventListener('click', () => {
  activeDrawerTab = 'tank';
  resetClearTankConfirm();
  tabTankBtn.classList.add('active');
  tabDexBtn.classList.remove('active');
  renderDrawerBody();
});

tabDexBtn.addEventListener('click', () => {
  activeDrawerTab = 'dex';
  resetClearTankConfirm();
  tabDexBtn.classList.add('active');
  tabTankBtn.classList.remove('active');
  renderDrawerBody();
});

closeTankBtn.addEventListener('click', () => {
  aquariumState.enabled = false;
  persistAquariumState(true);
  if (IS_TAURI) {
    invoke('close_aquarium_window').catch(() => {});
  }
});

// 8-Way Proportional Edge & Corner Drag-to-Resize
(() => {
  const MIN_USER_SCALE = 0.62;
  const MAX_USER_SCALE = 1.65;
  let activeResizeDir: string | null = null;
  let startScreenX = 0;
  let startScreenY = 0;
  let startRect: AquariumRectPayload | null = null;
  let pendingScale: number | null = null;
  let pendingFreeX: number | null = null;
  let pendingFreeY: number | null = null;
  let resizeInFlight = false;
  let lastAppliedScale = aquariumState.userScale || 1.0;

  const flushResize = () => {
    if (resizeInFlight || pendingScale === null || !IS_TAURI) return;
    const scaleToApply = pendingScale;
    const fx = pendingFreeX;
    const fy = pendingFreeY;
    pendingScale = null;
    resizeInFlight = true;
    lastAppliedScale = scaleToApply;
    invoke<DockInfoPayload | null>('aquarium_resize_proportional', {
      userScale: scaleToApply,
      freeX: fx,
      freeY: fy,
    })
      .catch(() => {})
      .finally(() => {
        resizeInFlight = false;
        if (pendingScale !== null) {
          window.requestAnimationFrame(flushResize);
        }
      });
  };

  document.querySelectorAll<HTMLDivElement>('.aq-rz').forEach((handle) => {
    handle.addEventListener('pointerdown', async (ev) => {
      if (ev.button !== 0 || !IS_TAURI || drawerOpen) return;
      ev.preventDefault();
      ev.stopPropagation();
      const dir = handle.dataset.resize || 'se';
      handle.setPointerCapture(ev.pointerId);
      activeResizeDir = dir;
      startScreenX = ev.screenX;
      startScreenY = ev.screenY;
      tankWrapEl?.classList.add('is-resizing');
      try {
        startRect = await invoke<AquariumRectPayload | null>('aquarium_get_rect');
        if (startRect) {
          lastAppliedScale = startRect.userScale || aquariumState.userScale || 1.0;
        }
      } catch {
        startRect = null;
      }
    });

    handle.addEventListener('pointermove', (ev) => {
      if (!activeResizeDir || !startRect) return;
      const dir = activeResizeDir;
      const sf = Math.max(0.5, startRect.scaleFactor || 1);
      const startWLog = Math.max(120, startRect.width / sf);
      const startHLog = Math.max(90, startRect.height / sf);
      const dx = ev.screenX - startScreenX;
      const dy = ev.screenY - startScreenY;

      const sx = dir.includes('e') ? 1 : dir.includes('w') ? -1 : 0;
      const sy = dir.includes('s') ? 1 : dir.includes('n') ? -1 : 0;

      let ratio = 1;
      if (sx !== 0 && sy === 0) {
        ratio = (startWLog + sx * dx) / startWLog;
      } else if (sy !== 0 && sx === 0) {
        ratio = (startHLog + sy * dy) / startHLog;
      } else {
        const rX = (startWLog + sx * dx) / startWLog;
        const rY = (startHLog + sy * dy) / startHLog;
        ratio = Math.abs(rX - 1) >= Math.abs(rY - 1) ? rX : rY;
      }

      const baseUserScale = Math.max(MIN_USER_SCALE, startRect.userScale || 1.0);
      const nextScale = Math.max(
        MIN_USER_SCALE,
        Math.min(MAX_USER_SCALE, Math.round(baseUserScale * ratio * 1000) / 1000),
      );
      if (Math.abs(nextScale - lastAppliedScale) < 0.004) return;

      pendingScale = nextScale;
      if (startRect.docked) {
        pendingFreeX = null;
        pendingFreeY = null;
      } else {
        const nextWPhys = Math.round((startRect.width / baseUserScale) * nextScale);
        const nextHPhys = Math.round((startRect.height / baseUserScale) * nextScale);
        pendingFreeX = dir.includes('w') ? startRect.x + (startRect.width - nextWPhys) : startRect.x;
        pendingFreeY = dir.includes('n') ? startRect.y + (startRect.height - nextHPhys) : startRect.y;
      }
      window.requestAnimationFrame(flushResize);
    });

    const finishResize = (ev: PointerEvent) => {
      if (!activeResizeDir) return;
      try {
        handle.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore if already released
      }
      activeResizeDir = null;
      startRect = null;
      tankWrapEl?.classList.remove('is-resizing');
      if (Math.abs(aquariumState.userScale - lastAppliedScale) >= 0.004) {
        aquariumState.userScale = lastAppliedScale;
        persistAquariumState(true);
      }
    };

    handle.addEventListener('pointerup', finishResize);
    handle.addEventListener('pointercancel', finishResize);

    handle.addEventListener('dblclick', (ev) => {
      if (!IS_TAURI || drawerOpen) return;
      ev.preventDefault();
      ev.stopPropagation();
      aquariumState.userScale = 1.0;
      lastAppliedScale = 1.0;
      persistAquariumState(true);
      invoke('aquarium_resize_proportional', { userScale: 1.0, freeX: null, freeY: null }).catch(() => {});
      showToast(isEn() ? 'Reset aquarium size' : '已恢复默认鱼缸大小');
    });
  });
})();

for (const flv of ['chicken', 'salmon', 'lobster'] as const) {
  treatBtns[flv].addEventListener('click', () => {
    const stock = Math.max(0, Math.floor(fishingSnapshot.treatBag?.[flv] ?? 0));
    if (stock <= 0) return;
    if (IS_TAURI) {
      invoke('aquarium_feed_treat_from_tank', { flavor: flv }).catch(() => {});
    }
    showToast(isEn() ? `Feeding ${FLAVOR_LABEL_EN[flv]}!` : `递出 ${FLAVOR_LABEL_ZH[flv]} 给小猫！`);
  });
}

function applyIncomingAquariumState(raw: unknown): void {
  const incoming = normalizeAquariumState(raw);
  if ((incoming.resetGen ?? 0) < (aquariumState.resetGen ?? 0)) return;
  aquariumState = incoming;
  saveAquariumState(aquariumState);
  renderStaticChrome();
}

function handleIncomingCatchSplash(p: AquariumCatchEventPayload): void {
  if (!p || !AQUARIUM_SPECIES_MAP[p.speciesId]) return;
  let entry = aquariumState.tankFish.find((f) => f.speciesId === p.speciesId);
  if (!entry) {
    entry = {
      uid: `aq-${p.speciesId}-${Date.now()}`,
      speciesId: p.speciesId,
      cm: p.cm,
      quality: p.quality,
      caughtAt: new Date().toTimeString().slice(0, 5),
      extraCount: p.isDuplicate ? 1 : 0,
    };
    if (aquariumState.tankFish.length < (aquariumState.maxSlots || AQUARIUM_MAX_SLOTS)) {
      aquariumState.tankFish.unshift(entry);
      saveAquariumState(aquariumState);
      renderStaticChrome();
    }
  }
  // Splash the fish into the water without auto-opening the inspect card!
  engine.splashInFish(entry, p.fromSide ?? aquariumState.dockSide);
  const spec = AQUARIUM_SPECIES_MAP[p.speciesId];
  const nm = isEn() ? spec.nameEn : spec.nameZh;
  if (p.isDuplicate) {
    showToast(
      isEn()
        ? `${nm} duplicate +1${p.justUpgraded ? ' (New Record!)' : ''}`
        : `${nm} 重复 +1${p.justUpgraded ? '（刷新纪录！）' : ''}`,
    );
  } else {
    showToast(isEn() ? `${nm} splashed into tank!` : `${nm} 噗通游进鱼缸啦！`);
  }
}

async function bootstrap(): Promise<void> {
  let legacy = false;
  // Always keep same-origin BroadcastChannel + storage sync active as an instant secondary channel
  channel?.addEventListener('message', (ev) => {
    if (ev.data?.type === 'state' && ev.data.state) {
      applyIncomingAquariumState(ev.data.state);
    } else if (ev.data?.type === 'catch' && ev.data.payload) {
      handleIncomingCatchSplash(ev.data.payload as AquariumCatchEventPayload);
    }
  });
  window.addEventListener('storage', (ev) => {
    if (!IS_PREVIEW && ev.key === 'kurocat_aquarium_v1' && ev.newValue) {
      try {
        applyIncomingAquariumState(JSON.parse(ev.newValue));
      } catch {
        // ignore malformed storage
      }
    }
  });

  if (IS_TAURI) {
    // The native window is reused after closing. A hidden WebView can keep
    // ticking even when the document visibility API still reports "visible".
    const blocked = new Set<string>();
    const block = (key: string, paused: boolean) => {
      if (paused) blocked.add(key);
      else blocked.delete(key);
      engine.setVisible(blocked.size === 0);
    };
    await Promise.all([
      listen<boolean>('kuro-aquarium-visibility', (ev) => {
        const shown = Boolean(ev.payload);
        block('tank', !shown);
        if (shown) triggerAqHudIntroReveal();
      }).catch(() => {}),
      listen<boolean>('kuro-pet-visibility', ev => block('pet', !ev.payload)).catch(() => {}),
      listen<boolean>('kuro-display-sleep', ev => block('sleep', ev.payload)).catch(() => {}),
      listen<boolean>('kuro-pause-guard', ev => block('guard', ev.payload)).catch(() => {}),
    ]);
    try {
      const s = await invoke<{ desktopHudMode?: string; hudHotkey?: string }>('get_settings');
      if (s) {
        applyAqHudMode(normalizeHudMode(s.desktopHudMode), s.hudHotkey);
      }
    } catch {
      // keep default auto
    }
    legacy = await invoke<boolean>('is_win7_ulw_mode').catch(() => false);
    try {
      const loc = await invoke<string>('get_resolved_locale');
      currentLocaleTag = loc && loc.trim() ? loc.trim() : navigator.language || 'zh-CN';
      currentLocale = currentLocaleTag.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    } catch {
      currentLocaleTag = navigator.language || 'zh-CN';
      currentLocale = currentLocaleTag.toLowerCase().startsWith('zh') ? 'zh' : 'en';
    }

    try {
      const rawAq = await invoke<unknown>('aquarium_get_state');
      if (rawAq && typeof rawAq === 'object') {
        const backendAq = normalizeAquariumState(rawAq);
        if ((backendAq.resetGen ?? 0) >= (aquariumState.resetGen ?? 0)) {
          aquariumState = backendAq;
          saveAquariumState(aquariumState);
        }
      }
    } catch {
      // keep localStorage fallback
    }

    try {
      const rawFish = await invoke<unknown>('get_fishing_state');
      if (rawFish && typeof rawFish === 'object') {
        const backendFish = normalizeFishingSnapshot(rawFish);
        if ((backendFish.resetGen ?? 0) >= (fishingSnapshot.resetGen ?? 0)) {
          fishingSnapshot = backendFish;
          saveFishingSnapshot(fishingSnapshot);
        }
      }
    } catch {
      fishingSnapshot = normalizeFishingSnapshot(DEFAULT_FISHING_SNAPSHOT);
    }

    try {
      const dock = await invoke<DockInfoPayload>('aquarium_get_dock_info');
      if (dock) {
        block('tank', dock.open === false);
        aquariumState.docked = dock.docked;
        aquariumState.dockSide = dock.dockSide === 'left' ? 'left' : 'right';
      }
    } catch {
      // ignore
    }

    try {
      await listen<unknown>('kuro-aquarium-state', (ev) => {
        applyIncomingAquariumState(ev.payload);
      });
    } catch {
      // ignore
    }

    try {
      await listen<unknown>('kuro-fishing-state', (ev) => {
        const incomingFish = normalizeFishingSnapshot(ev.payload);
        if ((incomingFish.resetGen ?? 0) < (fishingSnapshot.resetGen ?? 0)) return;
        fishingSnapshot = incomingFish;
        saveFishingSnapshot(fishingSnapshot);
        renderStaticChrome();
      });
    } catch {
      // ignore
    }

    try {
      await listen<DockInfoPayload>('kuro-aquarium-dock', (ev) => {
        const d = ev.payload;
        if (!d) return;
        aquariumState.docked = Boolean(d.docked);
        aquariumState.dockSide = d.dockSide === 'left' ? 'left' : 'right';
        renderStaticChrome();
      });
    } catch {
      // ignore
    }

    try {
      await listen<AquariumCatchEventPayload>('kuro-aquarium-catch', (ev) => {
        handleIncomingCatchSplash(ev.payload);
      });
    } catch {
      // ignore
    }

    try {
      await listen<{ language?: string; desktopHudMode?: string; hudHotkey?: string }>('kuro-settings', (ev) => {
        const lang = ev.payload?.language;
        if (lang) {
          currentLocaleTag = lang === 'auto' ? (navigator.language || 'zh-CN') : lang;
          currentLocale = currentLocaleTag.toLowerCase().startsWith('zh') ? 'zh' : 'en';
          renderStaticChrome();
        }
        if (ev.payload?.desktopHudMode !== undefined || ev.payload?.hudHotkey !== undefined) {
          applyAqHudMode(
            normalizeHudMode(ev.payload?.desktopHudMode ?? desktopHudMode),
            ev.payload?.hudHotkey,
          );
        }
      });
    } catch {
      // ignore
    }

    try {
      await listen<{ mode?: string; hotkey?: string }>('kuro-desktop-hud-toggled', (ev) => {
        const mode = normalizeHudMode(ev.payload?.mode ?? desktopHudMode);
        applyAqHudMode(mode, ev.payload?.hotkey);
        showAqHudToggledToast(mode, ev.payload?.hotkey);
      });
    } catch {
      // ignore
    }
  } else {
  // Pure browser preview mode (e.g. /demotest/, ?demo=all [all 21], ?demo=coop [9 co-op], ?demo=1 [8 classic])
    if (IS_PREVIEW) {
      document.documentElement.classList.add('aq-web-demo');
      applyAqHudMode('always');
      const applyPreviewPopulation = (mode: 'all' | 'coop' | 'classic') => {
        previewFilterMode = mode;
        const sampleIds: AquariumFishEntry['speciesId'][] =
          mode === 'all'
            ? AQUARIUM_SPECIES.map((sp) => sp.id)
            : mode === 'coop'
              ? AQUARIUM_SPECIES.filter((sp) => sp.coopExclusive).map((sp) => sp.id)
              : ['oarfish', 'angler', 'narwhal', 'manta', 'arowana', 'crab', 'turtle', 'puffer'];
        aquariumState.tankFish = sampleIds.map((sid, i) => {
          const sp = AQUARIUM_SPECIES_MAP[sid];
          fishingSnapshot.dexCounts[sid] = Math.max(1, fishingSnapshot.dexCounts[sid] ?? 0);
          return {
            uid: `demo-${sid}`,
            speciesId: sid,
            cm: Math.round((sp.minCm + sp.maxCm) * 0.65),
            quality: (i % 3) as 0 | 1 | 2,
            caughtAt: '12:00',
            extraCount: i === 5 || i === 6 ? 1 : 0,
          };
        });
        if (demoFilterBtn) {
          demoFilterBtn.classList.remove('hidden');
          demoFilterBtn.classList.toggle('active', mode === 'coop');
          demoFilterBtn.textContent =
            mode === 'coop'
              ? isEn()
                ? '🤝 Co-op 9'
                : '🤝 仅 9 双人鱼'
              : isEn()
                ? '✨ All 21'
                : '✨ 全部 21 种';
          demoFilterBtn.title = isEn()
            ? 'Toggle All 21 species / 9 Co-op species'
            : '切换显示：全部 21 种 / 仅 9 种双人专属鱼';
        }
      };
      fishingSnapshot.crownUnlocked = true;
      fishingSnapshot.dexCounts.crown = 1;
      fishingSnapshot.twinCrownUnlocked = true;
      fishingSnapshot.dexCounts.twin_bond_crown = 1;
      fishingSnapshot.treatBag = { chicken: 4, salmon: 3, lobster: 2 };
      applyPreviewPopulation(previewFilterMode);
      demoFilterBtn?.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const nextMode = previewFilterMode === 'coop' ? 'all' : 'coop';
        applyPreviewPopulation(nextMode);
        closeInspectCard();
        renderStaticChrome();
        showToast(
          nextMode === 'coop'
            ? isEn()
              ? 'Switched: Co-op 9 only'
              : '已切换：仅 9 种双人专属鱼'
            : isEn()
              ? 'Switched: All 21 species'
              : '已切换：全部 21 种满缸',
        );
      });
    }
  }

  renderStaticChrome();
  triggerAqHudIntroReveal();
  await engine.start(legacy);
  requestStudioCoopSprites();
}

void bootstrap();
