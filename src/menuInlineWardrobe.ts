import { invoke } from '@tauri-apps/api/core';
import { getActiveLocale, onLocaleChange, t } from './i18n';
import { openSkillImportWithCode } from './menuInlineSkills';
import {
  isNonCatBreedId,
  isPlazaAccessorySlotSupportedForBreed,
  supportsAnyPlazaAccessories,
} from './catSkins';
import {
  DEFAULT_PLAZA_BASE_URL,
  normalizePlazaBaseUrl,
  openPackageInStudioWeb,
  resolveAccessoryCodeAsync,
  resolveAdoptCode,
} from './wardrobeCodec';
import { renderPlazaAccessorySvg } from './wardrobeThumbSvgs';
import {
  cloneWardrobeData,
  createEmptyLoadout,
  type AccessoryLoadout,
  type AccessoryPackageSpec,
  type AccessorySlot,
  type AccessoryTabSlot,
  type PlazaAdoptPackage,
  type WardrobeImportedAccessory,
  type WardrobeImportedSkin,
  type WardrobeSkinAssets,
  type WardrobeState,
} from './wardrobeTypes';

interface AccessoryDefaultMeta {
  name: string;
  recolorable: boolean;
  defaultColor: string;
  defaultAccent: string;
}

const ACCESSORY_DEFAULTS: Record<string, AccessoryDefaultMeta> = {
  'witch-hat': { name: '星夜小巫师帽', recolorable: true, defaultColor: '#2d214a', defaultAccent: '#f5c842' },
  beret: { name: '法式奶油贝雷帽', recolorable: true, defaultColor: '#c44552', defaultAccent: '#f5d27a' },
  sprout: { name: '幸运小发芽', recolorable: true, defaultColor: '#66cc52', defaultAccent: '#b4f06c' },
  halo: { name: '浮空天使光环', recolorable: true, defaultColor: '#ffe066', defaultAccent: '#fff6c2' },
  'straw-hat': { name: '夏日海风草帽', recolorable: true, defaultColor: '#e9c87b', defaultAccent: '#d9483b' },
  'fish-clip': { name: '招财小鱼发卡', recolorable: true, defaultColor: '#48b8e8', defaultAccent: '#ffe27a' },
  'chef-hat': { name: '小主厨高帽', recolorable: true, defaultColor: '#f8f9fc', defaultAccent: '#e2e6f0' },
  'bucket-hat': { name: '软萌奶酪渔夫帽', recolorable: true, defaultColor: '#f0d89c', defaultAccent: '#c45b47' },
  'pixel-shades': { name: '大佬像素黑超墨镜', recolorable: false, defaultColor: '#111218', defaultAccent: '#ffffff' },
  'round-glasses': { name: '学霸金丝圆框眼镜', recolorable: false, defaultColor: '#e6be5a', defaultAccent: '#9fdcff' },
  'heart-blush': { name: '星光爱心腮红贴', recolorable: false, defaultColor: '#ff7fa8', defaultAccent: '#ffe27a' },
  'red-bowtie': { name: '绅士丝绒蝴蝶领结', recolorable: true, defaultColor: '#d93b48', defaultAccent: '#f5c842' },
};

function getSlotLabel(slot: AccessoryTabSlot): string {
  return t(`menu.inline_slot_${slot}`);
}

const SLOT_ORDER: readonly AccessoryTabSlot[] = ['headTop', 'face', 'neck', 'headset'];

const ICON_PEN_SVG = `<svg width="10.5" height="10.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
const ICON_DELETE_SVG = `<svg width="10.5" height="10.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>`;
const ICON_ADJUST_SVG = `<svg width="10.5" height="10.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="7" x2="20" y2="7"/><circle cx="9" cy="7" r="2"/><line x1="4" y1="17" x2="20" y2="17"/><circle cx="15" cy="17" r="2"/></svg>`;
const ICON_UNEQUIP_SVG = `<svg width="10.5" height="10.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`;

export interface InlineWardrobeHost {
  isTauri: () => boolean;
  getCatBreed: () => string;
  getRenderMode: () => '2d' | '3d';
  onAppliedSkin?: (nextSettings: unknown, nextWardrobe: WardrobeState) => void;
  onRefreshRequested?: () => Promise<void>;
  onRevealImportedSkins?: (opts?: { pinnedFirst?: boolean }) => void;
  onRevealPlazaAccessories?: () => void;
  onWardrobeDomSynced?: () => void;
}

let host: InlineWardrobeHost | null = null;
let wardrobe: WardrobeState = {
  plazaBaseUrl: DEFAULT_PLAZA_BASE_URL,
  activeAccessories: createEmptyLoadout(),
  activeAssetSkinId: null,
  importedSkins: [],
  importedAccessories: [],
};

let adjDockOpen = false;
let selectedAdjSlot: AccessoryTabSlot | null = null;
let adjCommitTimer: number | null = null;
let lastRenderedSkinsSig = '';
let lastRenderedAccSig = '';
const inlineStickerThumbCache = new Map<string, string | null>();
const inlineStickerThumbPending = new Set<string>();
const inlineStickerThumbTimestamps = new Map<string, number>();
const inlineCustomThumbCache = new Map<string, string | null>();
const inlineCustomThumbPending = new Set<string>();
const inlineCustomThumbTimestamps = new Map<string, number>();

function applyInlineStickerThumbImg(iconWrap: HTMLElement, src: string, fallbackSvg: string): void {
  const img = document.createElement('img');
  img.src = src;
  img.alt = '';
  img.draggable = false;
  img.style.width = '19px';
  img.style.height = '19px';
  img.style.objectFit = 'contain';
  img.style.display = 'block';
  img.style.borderRadius = '3px';
  img.onerror = () => {
    iconWrap.innerHTML = fallbackSvg;
  };
  iconWrap.innerHTML = '';
  iconWrap.appendChild(img);
}

function ensureInlineStickerThumb(item: WardrobeImportedAccessory): void {
  if (!host?.isTauri() || !item.hasCommunitySpec || item.communityMode !== 'sticker_2d') return;
  const key = item.accessoryId;
  const prevTs = inlineStickerThumbTimestamps.get(key);
  if (prevTs !== undefined && prevTs !== item.importedAt) {
    inlineStickerThumbCache.delete(key);
  }
  inlineStickerThumbTimestamps.set(key, item.importedAt);
  if (inlineStickerThumbCache.has(key) || inlineStickerThumbPending.has(key)) return;
  inlineStickerThumbPending.add(key);
  void invoke<AccessoryPackageSpec | null>('get_wardrobe_accessory_spec', { id: key })
    .then((spec) => {
      const url =
        spec?.mode === 'sticker_2d'
          ? (spec.sticker?.dataUrl || spec.sticker?.url || '').trim() || null
          : null;
      inlineStickerThumbCache.set(key, url);
      if (url && accListEl) {
        const fallbackSvg = renderPlazaAccessorySvg(item.accessoryId, item.color, item.accent);
        const slots = accListEl.querySelectorAll<HTMLElement>('[data-inline-acc-thumb]');
        slots.forEach((slot) => {
          if (slot.dataset.inlineAccThumb === key) {
            applyInlineStickerThumbImg(slot, url, fallbackSvg);
          }
        });
      }
    })
    .catch(() => {
      inlineStickerThumbCache.set(key, null);
    })
    .finally(() => {
      inlineStickerThumbPending.delete(key);
    });
}

function inlineCustomThumbKey(item: WardrobeImportedAccessory): string {
  return `custom:${item.sourceSkinId || ''}:${item.slot}`;
}

function ensureInlineCustomThumb(item: WardrobeImportedAccessory): void {
  if (!host?.isTauri() || !item.hasCustomImage || !item.sourceSkinId) return;
  const key = inlineCustomThumbKey(item);
  const prevTs = inlineCustomThumbTimestamps.get(key);
  if (prevTs !== undefined && prevTs !== item.importedAt) {
    inlineCustomThumbCache.delete(key);
  }
  inlineCustomThumbTimestamps.set(key, item.importedAt);
  if (inlineCustomThumbCache.has(key) || inlineCustomThumbPending.has(key)) return;
  inlineCustomThumbPending.add(key);
  void invoke<WardrobeSkinAssets>('get_wardrobe_skin_assets', { id: item.sourceSkinId })
    .then((assets) => {
      const url = (assets?.customSlotAccessories?.[item.slot]?.dataUrl || '').trim() || null;
      inlineCustomThumbCache.set(key, url);
      if (url && accListEl) {
        const fallbackSvg = renderPlazaAccessorySvg(item.slot === 'headset' ? 'headset' : 'fish-clip', '#d4f044', '#52f7d4');
        const slots = accListEl.querySelectorAll<HTMLElement>('[data-inline-acc-thumb]');
        slots.forEach((slot) => {
          if (slot.dataset.inlineAccThumb === key) {
            applyInlineStickerThumbImg(slot, url, fallbackSvg);
          }
        });
      }
    })
    .catch(() => {
      inlineCustomThumbCache.set(key, null);
    })
    .finally(() => {
      inlineCustomThumbPending.delete(key);
    });
}

const INLINE_ACC_COLLAPSED_KEY = 'kurocat_inline_acc_collapsed';
let inlineAccCollapsed = (() => {
  try {
    return window.localStorage.getItem(INLINE_ACC_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
})();

function setInlineAccCollapsed(next: boolean): void {
  inlineAccCollapsed = next;
  try {
    window.localStorage.setItem(INLINE_ACC_COLLAPSED_KEY, next ? '1' : '0');
  } catch {
    // ignore
  }
}

const INLINE_SKINS_COLLAPSED_KEY = 'kurocat_inline_skins_collapsed';
let inlineSkinsCollapsed = (() => {
  try {
    return window.localStorage.getItem(INLINE_SKINS_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
})();

function setInlineSkinsCollapsed(next: boolean): void {
  inlineSkinsCollapsed = next;
  try {
    window.localStorage.setItem(INLINE_SKINS_COLLAPSED_KEY, next ? '1' : '0');
  } catch {
    // ignore
  }
}

// Cached DOM elements
const skinDrawerEl = document.getElementById('inline-skin-import-drawer') as HTMLDivElement | null;
const btnSkinToggleEl = document.getElementById('btn-inline-skin-import-toggle') as HTMLButtonElement | null;
const skinCodeInputEl = document.getElementById('inline-skin-code-input') as HTMLInputElement | null;
const btnSkinImportEl = document.getElementById('btn-inline-skin-import') as HTMLButtonElement | null;
const btnOpenPlazaEl = document.getElementById('btn-inline-open-plaza') as HTMLButtonElement | null;
const skinStatusEl = document.getElementById('inline-skin-status') as HTMLDivElement | null;

const importedSkinsWrapEl = document.getElementById('inline-imported-skins-wrap') as HTMLDivElement | null;
const btnSkinsCollapseEl = document.getElementById('btn-inline-skins-collapse') as HTMLButtonElement | null;
const importedSkinsSummaryEl = document.getElementById('inline-imported-skins-summary') as HTMLSpanElement | null;
const importedSkinsCountEl = document.getElementById('inline-imported-skins-count') as HTMLSpanElement | null;
const importedSkinsListEl = document.getElementById('inline-imported-skins-list') as HTMLDivElement | null;

const noncatGearNoteEl = document.getElementById('menu-noncat-gear-note') as HTMLDivElement | null;
const plazaAccSectionEl = document.getElementById('inline-plaza-acc-section') as HTMLElement | null;
const btnAccCollapseEl = document.getElementById('btn-inline-acc-collapse') as HTMLButtonElement | null;
const accWornSummaryEl = document.getElementById('inline-acc-worn-summary') as HTMLSpanElement | null;
const accCountEl = document.getElementById('inline-acc-count') as HTMLSpanElement | null;
const accSubtabPlazaCountEl = document.getElementById('acc-subtab-plaza-count') as HTMLSpanElement | null;
const btnAccClearEl = document.getElementById('btn-inline-acc-clear') as HTMLButtonElement | null;
const btnAccToggleEl = document.getElementById('btn-inline-acc-import-toggle') as HTMLButtonElement | null;
const accDrawerEl = document.getElementById('inline-acc-import-drawer') as HTMLDivElement | null;
const accCodeInputEl = document.getElementById('inline-acc-code-input') as HTMLInputElement | null;
const btnAccImportEl = document.getElementById('btn-inline-acc-import') as HTMLButtonElement | null;
const accStatusEl = document.getElementById('inline-acc-status') as HTMLDivElement | null;
const accListEl = document.getElementById('inline-acc-list') as HTMLDivElement | null;
const accEmptyEl = document.getElementById('inline-acc-empty') as HTMLDivElement | null;

const adjDockEl = document.getElementById('inline-acc-adjust-dock') as HTMLDivElement | null;
const adjNameEl = document.getElementById('m-adj-name') as HTMLElement | null;
const adjSlotPillsEl = document.getElementById('m-adj-slot-pills') as HTMLDivElement | null;
const adjColorRowEl = document.getElementById('m-adj-color-row') as HTMLDivElement | null;
const adjPrimaryColorEl = document.getElementById('m-adj-primary-color') as HTMLInputElement | null;
const adjAccentColorEl = document.getElementById('m-adj-accent-color') as HTMLInputElement | null;
const adjResetColorBtnEl = document.getElementById('btn-m-adj-reset-color') as HTMLButtonElement | null;
const adjUnequipBtnEl = document.getElementById('btn-m-adj-unequip') as HTMLButtonElement | null;
const adjResetTfBtnEl = document.getElementById('btn-m-adj-reset-tf') as HTMLButtonElement | null;
const adjXEl = document.getElementById('m-adj-x') as HTMLInputElement | null;
const adjYEl = document.getElementById('m-adj-y') as HTMLInputElement | null;
const adjScaleEl = document.getElementById('m-adj-scale') as HTMLInputElement | null;
const adjXValEl = document.getElementById('m-adj-x-val') as HTMLElement | null;
const adjYValEl = document.getElementById('m-adj-y-val') as HTMLElement | null;
const adjScaleValEl = document.getElementById('m-adj-scale-val') as HTMLElement | null;

function showStatus(el: HTMLElement | null, text: string, kind: 'ok' | 'err' | 'info' = 'info'): void {
  if (!el) return;
  el.textContent = text;
  el.dataset.kind = kind;
  el.classList.remove('hidden');
}

function getActiveDim(): '2d' | '3d' {
  const breedId = host?.getCatBreed();
  if (breedId === 'naiwa') return '3d';
  if (breedId === 'dafeiyu') return '2d';
  const curImp = (wardrobe.importedSkins || []).find((s) => s.id === breedId);
  if (curImp?.hasSprite2D || curImp?.characterKind === 'sprite_2d') return '2d';
  if (
    curImp?.hasProcedural3D ||
    curImp?.hasGlb3D ||
    curImp?.characterKind === 'procedural_3d' ||
    curImp?.characterKind === 'glb_3d'
  ) {
    return '3d';
  }
  return host?.getRenderMode() === '2d' ? '2d' : '3d';
}

function accessoryMatchesDim(item: WardrobeImportedAccessory, dim: '2d' | '3d'): boolean {
  if (item.dimension === '2d' || item.dimension === '3d') return item.dimension === dim;
  if (item.sourceSkinId) {
    const src = (wardrobe.importedSkins || []).find((s) => s.id === item.sourceSkinId);
    if (src) {
      if (dim === '2d') {
        return (
          Boolean(src.hasSprite2D) ||
          Boolean(src.hasCustomParts2D) ||
          src.preferredMode === '2d' ||
          (src.dimensions || []).includes('2d')
        );
      }
      return (
        Boolean(src.hasProcedural3D) ||
        Boolean(src.hasGlb3D) ||
        Boolean(src.hasCustomParts3D) ||
        src.preferredMode === '3d' ||
        (src.dimensions || []).includes('3d')
      );
    }
  }
  return dim === '3d';
}

function isAccessoryWorn(item: WardrobeImportedAccessory): boolean {
  const active = wardrobe.activeAccessories || createEmptyLoadout();
  if (item.hasCommunitySpec) {
    if (item.slot === 'headset') return false;
    return active.communitySlotMeta?.[item.slot]?.id === item.accessoryId;
  }
  if (item.hasCustomImage || item.accessoryId === 'custom') {
    const meta = active.customSlotMeta?.[item.slot];
    if (!meta) return false;
    if (item.imageHash && meta.imageHash) {
      return meta.imageHash === item.imageHash;
    }
    if (meta.id && meta.id === item.id) return true;
    const metaOwner = meta.sourceSkinId || wardrobe.activeAssetSkinId;
    if (item.sourceSkinId && metaOwner) {
      return metaOwner === item.sourceSkinId;
    }
    return true;
  }
  if (item.slot === 'headset') return Boolean(active.headset);
  if (item.slot === 'headTop') return active.headTop === item.accessoryId;
  if (item.slot === 'face') return active.face === item.accessoryId;
  if (item.slot === 'neck') return active.neck === item.accessoryId;
  return false;
}

function resolveNextAssetSkinId(next: AccessoryLoadout, fallback: string | null): string | null {
  if (next.customSlotMeta && Object.keys(next.customSlotMeta).length > 0) {
    for (const m of Object.values(next.customSlotMeta)) {
      if (m?.sourceSkinId) return m.sourceSkinId;
    }
    return fallback;
  }
  const breedId = host?.getCatBreed();
  const curImp = (wardrobe.importedSkins || []).find((s) => s.id === breedId);
  const ownsParts = Boolean(
    curImp?.hasCustomParts2D ||
      curImp?.hasCustomParts3D ||
      curImp?.hasSprite2D ||
      curImp?.hasProcedural3D ||
      curImp?.hasGlb3D,
  );
  return ownsParts && breedId ? breedId : null;
}

async function unequipAccessorySlot(slot: AccessoryTabSlot): Promise<void> {
  const next: AccessoryLoadout = cloneWardrobeData(wardrobe.activeAccessories || createEmptyLoadout());
  if (next.customSlotMeta?.[slot]) {
    const metaMap = { ...next.customSlotMeta };
    delete metaMap[slot];
    next.customSlotMeta = Object.keys(metaMap).length > 0 ? metaMap : undefined;
  }
  if (slot !== 'headset' && next.communitySlotMeta?.[slot]) {
    const cmetaMap = { ...next.communitySlotMeta };
    delete cmetaMap[slot];
    next.communitySlotMeta = Object.keys(cmetaMap).length > 0 ? cmetaMap : undefined;
  }
  if (slot === 'headset') next.headset = false;
  else if (slot === 'headTop') next.headTop = null;
  else if (slot === 'face') next.face = null;
  else if (slot === 'neck') next.neck = null;

  const nextAssetSkinId = resolveNextAssetSkinId(next, wardrobe.activeAssetSkinId ?? null);
  if (selectedAdjSlot === slot) {
    selectedAdjSlot = null;
    adjDockOpen = false;
  }
  wardrobe = { ...wardrobe, activeAccessories: next, activeAssetSkinId: nextAssetSkinId };
  syncInlineWardrobe();
  if (!host?.isTauri()) return;
  try {
    const saved = await invoke<WardrobeState>('set_active_wardrobe_accessories', {
      accessories: next,
      assetSkinId: nextAssetSkinId,
      persistToSkin: true,
    });
    wardrobe = saved;
    syncInlineWardrobe();
  } catch (err) {
    console.error('Failed to unequip accessory slot:', err);
  }
}

function hasAnyActivePlazaAccessory(): boolean {
  const breedId = host?.getCatBreed();
  if (!supportsAnyPlazaAccessories(breedId)) return false;
  const a = wardrobe.activeAccessories;
  if (!a) return false;
  for (const slot of SLOT_ORDER) {
    if (!isPlazaAccessorySlotSupportedForBreed(breedId, slot)) continue;
    if (a.customSlotMeta?.[slot]) return true;
    if (slot !== 'headset' && a.communitySlotMeta?.[slot]) return true;
    if (slot === 'headTop' && a.headTop) return true;
    if (slot === 'face' && a.face) return true;
    if (slot === 'neck' && a.neck) return true;
    if (slot === 'headset' && a.headset) return true;
  }
  return false;
}

function getWornAdjustableSlots(): AccessoryTabSlot[] {
  const breedId = host?.getCatBreed();
  if (!supportsAnyPlazaAccessories(breedId)) return [];
  const a = wardrobe.activeAccessories || createEmptyLoadout();
  const out: AccessoryTabSlot[] = [];
  for (const slot of SLOT_ORDER) {
    if (!isPlazaAccessorySlotSupportedForBreed(breedId, slot)) continue;
    if (a.customSlotMeta?.[slot]) {
      out.push(slot);
    } else if (slot !== 'headset' && a.communitySlotMeta?.[slot]) {
      out.push(slot);
    } else if (slot === 'headTop' && a.headTop) {
      out.push(slot);
    } else if (slot === 'face' && a.face) {
      out.push(slot);
    } else if (slot === 'neck' && a.neck) {
      out.push(slot);
    } else if (slot === 'headset' && a.headset) {
      out.push(slot);
    }
  }
  return out;
}

function getSlotLabelAndMeta(slot: AccessoryTabSlot): { name: string; def?: AccessoryDefaultMeta; isCustom: boolean } {
  const a = wardrobe.activeAccessories || createEmptyLoadout();
  const isZh = getActiveLocale().toLowerCase().startsWith('zh');
  if (a.customSlotMeta?.[slot]) {
    return {
      name: a.customSlotMeta[slot]?.name || (isZh ? `${getSlotLabel(slot)}自定义` : `${getSlotLabel(slot)} Custom`),
      isCustom: true,
    };
  }
  if (slot !== 'headset' && a.communitySlotMeta?.[slot]) {
    return {
      name: a.communitySlotMeta[slot]?.name || (isZh ? `${getSlotLabel(slot)}社区饰品` : `${getSlotLabel(slot)} Accessory`),
      isCustom: true,
    };
  }
  if (slot === 'headset') {
    return { name: isZh ? 'KuroCat 电竞耳机' : 'KuroCat Headset', isCustom: false };
  }
  const id = slot === 'headTop' ? a.headTop : slot === 'face' ? a.face : a.neck;
  const def = id ? ACCESSORY_DEFAULTS[id] : undefined;
  return { name: def?.name || id || getSlotLabel(slot), def, isCustom: false };
}

function commitAdjustedAccessories(immediate: boolean): void {
  const run = async () => {
    adjCommitTimer = null;
    if (!host?.isTauri()) return;
    try {
      const nextW = await invoke<WardrobeState>('set_active_wardrobe_accessories', {
        accessories: wardrobe.activeAccessories || createEmptyLoadout(),
        assetSkinId: wardrobe.activeAssetSkinId ?? null,
        persistToSkin: true,
      });
      wardrobe = nextW;
    } catch (err) {
      console.error('Failed to commit adjusted accessories:', err);
    }
  };
  if (adjCommitTimer !== null) {
    window.clearTimeout(adjCommitTimer);
    adjCommitTimer = null;
  }
  if (immediate) void run();
  else adjCommitTimer = window.setTimeout(() => void run(), 70);
}

function renderAccessoryAdjustDock(): void {
  if (!adjDockEl) return;
  const wornSlots = getWornAdjustableSlots();
  if (!adjDockOpen || wornSlots.length === 0) {
    adjDockEl.classList.add('hidden');
    if (wornSlots.length === 0) {
      adjDockOpen = false;
      selectedAdjSlot = null;
    }
    return;
  }
  if (!selectedAdjSlot || !wornSlots.includes(selectedAdjSlot)) {
    selectedAdjSlot = wornSlots[0];
  }
  adjDockEl.classList.remove('hidden');

  if (adjSlotPillsEl) {
    adjSlotPillsEl.classList.toggle('hidden', wornSlots.length <= 1);
    adjSlotPillsEl.innerHTML = '';
    for (const slot of wornSlots) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `wardrobe-adj-slot-pill${slot === selectedAdjSlot ? ' active' : ''}`;
      btn.textContent = getSlotLabel(slot);
      btn.addEventListener('click', () => {
        selectedAdjSlot = slot;
        renderAccessoryAdjustDock();
      });
      adjSlotPillsEl.appendChild(btn);
    }
  }

  const slot = selectedAdjSlot;
  const info = getSlotLabelAndMeta(slot);
  if (adjNameEl) adjNameEl.textContent = info.name;

  const active = wardrobe.activeAccessories || createEmptyLoadout();
  const tf = active.transforms?.[slot] || { x: 0, y: 0, scale: 1 };
  const xVal = typeof tf.x === 'number' ? tf.x : 0;
  const yVal = typeof tf.y === 'number' ? tf.y : 0;
  const scaleVal = typeof tf.scale === 'number' ? tf.scale : 1;
  if (adjXEl) adjXEl.value = String(xVal);
  if (adjYEl) adjYEl.value = String(yVal);
  if (adjScaleEl) adjScaleEl.value = String(scaleVal);
  if (adjXValEl) adjXValEl.textContent = xVal.toFixed(2);
  if (adjYValEl) adjYValEl.textContent = yVal.toFixed(2);
  if (adjScaleValEl) adjScaleValEl.textContent = `${Math.round(scaleVal * 100)}%`;

  const canRecolor = Boolean(!info.isCustom && info.def?.recolorable && (slot === 'headTop' || slot === 'neck'));
  if (adjColorRowEl) adjColorRowEl.classList.toggle('hidden', !canRecolor);
  if (canRecolor && info.def) {
    const primary =
      (slot === 'headTop' ? active.headTopColor : active.neckColor) || info.def.defaultColor;
    const accent =
      (slot === 'headTop' ? active.headTopAccent : active.neckAccent) || info.def.defaultAccent;
    if (adjPrimaryColorEl) adjPrimaryColorEl.value = primary;
    if (adjAccentColorEl) adjAccentColorEl.value = accent;
  }
}

async function toggleImportedAccessory(item: WardrobeImportedAccessory): Promise<void> {
  if (!isPlazaAccessorySlotSupportedForBreed(host?.getCatBreed(), item.slot)) return;
  const next: AccessoryLoadout = cloneWardrobeData(wardrobe.activeAccessories || createEmptyLoadout());
  const currentlyWorn = isAccessoryWorn(item);
  let nextAssetSkinId: string | null = wardrobe.activeAssetSkinId ?? null;

  if (item.hasCommunitySpec && item.slot !== 'headset') {
    const slot = item.slot as AccessorySlot;
    const cmetaMap = { ...(next.communitySlotMeta || {}) };
    if (currentlyWorn) {
      delete cmetaMap[slot];
    } else {
      cmetaMap[slot] = {
        id: item.accessoryId,
        slot,
        name: item.name,
        mode: item.communityMode || 'procedural_3d',
        ...(item.shortCode ? { shortCode: item.shortCode } : {}),
      };
      next[slot] = null;
      if (next.customSlotMeta?.[slot]) {
        const m = { ...next.customSlotMeta };
        delete m[slot];
        next.customSlotMeta = Object.keys(m).length > 0 ? m : undefined;
      }
      if (item.transform) {
        next.transforms = { ...(next.transforms || {}), [slot]: { ...item.transform } };
      } else if (next.transforms?.[slot]) {
        const tf = { ...next.transforms };
        delete tf[slot];
        next.transforms = Object.keys(tf).length > 0 ? tf : undefined;
      }
    }
    next.communitySlotMeta = Object.keys(cmetaMap).length > 0 ? cmetaMap : undefined;
  } else if (item.hasCustomImage || item.accessoryId === 'custom') {
    const metaMap = { ...(next.customSlotMeta || {}) };
    if (currentlyWorn) {
      delete metaMap[item.slot];
    } else {
      metaMap[item.slot] = {
        id: item.id,
        slot: item.slot,
        name: item.name,
        ...(item.imageHash ? { imageHash: item.imageHash } : {}),
        ...(item.sourceSkinId ? { sourceSkinId: item.sourceSkinId } : {}),
      };
      if (item.slot === 'headTop') next.headTop = null;
      else if (item.slot === 'face') next.face = null;
      else if (item.slot === 'neck') next.neck = null;
      if (item.slot !== 'headset' && next.communitySlotMeta?.[item.slot]) {
        const cm = { ...next.communitySlotMeta };
        delete cm[item.slot];
        next.communitySlotMeta = Object.keys(cm).length > 0 ? cm : undefined;
      }
      if (item.sourceSkinId) nextAssetSkinId = item.sourceSkinId;
      if (item.transform) {
        next.transforms = { ...(next.transforms || {}), [item.slot]: { ...item.transform } };
      }
    }
    next.customSlotMeta = Object.keys(metaMap).length > 0 ? metaMap : undefined;
    nextAssetSkinId = resolveNextAssetSkinId(next, nextAssetSkinId);
  } else if (item.slot === 'headset') {
    next.headset = !currentlyWorn;
  } else if (item.slot === 'headTop') {
    if (currentlyWorn) {
      next.headTop = null;
    } else {
      next.headTop = item.accessoryId;
      next.headTopColor = item.color || undefined;
      next.headTopAccent = item.accent || undefined;
      if (next.customSlotMeta?.headTop) {
        const m = { ...next.customSlotMeta };
        delete m.headTop;
        next.customSlotMeta = Object.keys(m).length > 0 ? m : undefined;
      }
      if (next.communitySlotMeta?.headTop) {
        const cm = { ...next.communitySlotMeta };
        delete cm.headTop;
        next.communitySlotMeta = Object.keys(cm).length > 0 ? cm : undefined;
      }
      if (item.transform) {
        next.transforms = { ...(next.transforms || {}), headTop: { ...item.transform } };
      }
    }
  } else if (item.slot === 'face') {
    if (currentlyWorn) {
      next.face = null;
    } else {
      next.face = item.accessoryId;
      if (next.customSlotMeta?.face) {
        const m = { ...next.customSlotMeta };
        delete m.face;
        next.customSlotMeta = Object.keys(m).length > 0 ? m : undefined;
      }
      if (next.communitySlotMeta?.face) {
        const cm = { ...next.communitySlotMeta };
        delete cm.face;
        next.communitySlotMeta = Object.keys(cm).length > 0 ? cm : undefined;
      }
      if (item.transform) {
        next.transforms = { ...(next.transforms || {}), face: { ...item.transform } };
      }
    }
  } else if (item.slot === 'neck') {
    if (currentlyWorn) {
      next.neck = null;
    } else {
      next.neck = item.accessoryId;
      next.neckColor = item.color || undefined;
      next.neckAccent = item.accent || undefined;
      if (next.customSlotMeta?.neck) {
        const m = { ...next.customSlotMeta };
        delete m.neck;
        next.customSlotMeta = Object.keys(m).length > 0 ? m : undefined;
      }
      if (next.communitySlotMeta?.neck) {
        const cm = { ...next.communitySlotMeta };
        delete cm.neck;
        next.communitySlotMeta = Object.keys(cm).length > 0 ? cm : undefined;
      }
      if (item.transform) {
        next.transforms = { ...(next.transforms || {}), neck: { ...item.transform } };
      }
    }
  }

  if (currentlyWorn && selectedAdjSlot === item.slot) {
    adjDockOpen = false;
    selectedAdjSlot = null;
  }

  wardrobe = { ...wardrobe, activeAccessories: next, activeAssetSkinId: nextAssetSkinId };
  syncInlineWardrobe();

  if (!host?.isTauri()) return;
  try {
    const saved = await invoke<WardrobeState>('set_active_wardrobe_accessories', {
      accessories: next,
      assetSkinId: nextAssetSkinId,
      persistToSkin: true,
    });
    wardrobe = saved;
    syncInlineWardrobe();
  } catch (err) {
    console.error('Failed to toggle accessory:', err);
  }
}

async function editImportedSkinInStudio(imp: WardrobeImportedSkin): Promise<void> {
  try {
    let assets: WardrobeSkinAssets = {};
    if (
      host?.isTauri() &&
      (imp.hasCustomParts2D ||
        imp.hasCustomParts3D ||
        imp.hasSprite2D ||
        imp.hasProcedural3D ||
        imp.hasGlb3D ||
        imp.accessories?.customSlotMeta)
    ) {
      assets = await invoke<WardrobeSkinAssets>('get_wardrobe_skin_assets', { id: imp.id }).catch(() => ({}));
    }
    const pkg: PlazaAdoptPackage = {
      schemaVersion: 1,
      kind: 'kurocat_skin_package',
      shortCode: imp.shortCode,
      id: imp.id,
      title: imp.name,
      author: imp.author || '',
      description: imp.description || '',
      dimensions: imp.dimensions || ['3d', '2d'],
      preferredMode: imp.preferredMode === '2d' ? '2d' : '3d',
      skin: imp.skin,
      accessories: {
        ...(imp.accessories || createEmptyLoadout()),
        ...(assets.customSlotAccessories ? { customSlotAccessories: assets.customSlotAccessories } : {}),
        ...(assets.customSticker ? { customSticker: assets.customSticker } : {}),
      },
      customParts2D: assets.customParts2D,
      customParts3D: assets.customParts3D,
    };
    await openPackageInStudioWeb(pkg, wardrobe.plazaBaseUrl);
  } catch (err) {
    showStatus(
      skinStatusEl,
      t('menu.inline_open_studio_failed', { err: err instanceof Error ? err.message : String(err) }),
      'err',
    );
  }
}

async function handleImportCode(inputEl: HTMLInputElement | null, statusEl: HTMLElement | null): Promise<void> {
  if (!inputEl) return;
  const raw = inputEl.value.trim();
  if (!raw) {
    showStatus(statusEl, t('menu.inline_code_empty'), 'err');
    return;
  }

  // 0) Smart redirect if user pasted a Skill code (KCS-...) into the Appearance tab box
  const upperRaw = raw.toUpperCase();
  if (upperRaw.includes('KCS-')) {
    inputEl.value = '';
    showStatus(statusEl, '', 'info');
    openSkillImportWithCode(raw);
    return;
  }

  // 1) Standalone Plaza accessory code (KCA-WITCH / KCA-9KP5Y2 / KCA1-...) — equips directly without replacing current cat!
  if (upperRaw.startsWith('KCA-') || upperRaw.startsWith('KCA1-')) {
    showStatus(statusEl, t('menu.inline_acc_parsing'), 'info');
  }
  const accHit = await resolveAccessoryCodeAsync(raw, wardrobe.plazaBaseUrl);
  if (accHit !== null) {
    if (!accHit.ok) {
      showStatus(statusEl, accHit.error, 'err');
      return;
    }
    const payload = accHit.payload;
    if (!host?.isTauri()) {
      showStatus(statusEl, t('menu.inline_acc_preview_ok', { name: payload.name }), 'ok');
      inputEl.value = '';
      return;
    }
    const breedId = host.getCatBreed();
    const isNaiwa = breedId === 'naiwa';
    const slotSupported = isPlazaAccessorySlotSupportedForBreed(breedId, payload.slot);
    const curDim = getActiveDim();
    const supportsCurDim = payload.dimensions.includes(curDim);
    const shouldEquip = slotSupported && supportsCurDim;
    showStatus(
      statusEl,
      shouldEquip
        ? isNaiwa
          ? t('menu.inline_acc_equipping_naiwa', { name: payload.name })
          : t('menu.inline_acc_equipping_cat', { name: payload.name })
        : t('menu.inline_acc_collecting', { name: payload.name }),
      'info',
    );
    try {
      const res = await invoke<{ accessory: WardrobeImportedAccessory; wardrobe: WardrobeState }>(
        'import_wardrobe_accessory',
        {
          payload,
          equip: shouldEquip,
        },
      );
      wardrobe = res.wardrobe;
      inputEl.value = '';
      if (inlineAccCollapsed) setInlineAccCollapsed(false);
      syncInlineWardrobe();
      host.onRevealPlazaAccessories?.();
      requestAnimationFrame(() => {
        plazaAccSectionEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      });
      if (!supportsAnyPlazaAccessories(breedId)) {
        showStatus(statusEl, t('menu.inline_acc_saved_switch_char', { name: payload.name }), 'ok');
      } else if (isNaiwa && (!slotSupported || !supportsCurDim)) {
        showStatus(statusEl, t('menu.inline_acc_saved_naiwa_limit', { name: payload.name }), 'ok');
      } else if (isNaiwa) {
        showStatus(statusEl, t('menu.inline_acc_worn_naiwa', { name: payload.name }), 'ok');
      } else if (!supportsCurDim) {
        const onlyDim = payload.dimensions[0]?.toUpperCase() || '2D';
        showStatus(statusEl, t('menu.inline_acc_saved_dim_limit', { name: payload.name, dim: onlyDim }), 'ok');
      } else {
        showStatus(statusEl, t('menu.inline_acc_worn_cat', { name: payload.name }), 'ok');
      }
    } catch (err) {
      showStatus(statusEl, err instanceof Error ? err.message : String(err), 'err');
    }
    return;
  }

  // 2) Full skin package code (KC2D- / KC3D- / KC- / KCAT1-)
  showStatus(statusEl, t('menu.inline_skin_parsing'), 'info');
  try {
    const resolved = await resolveAdoptCode(raw, wardrobe.plazaBaseUrl);
    if (!resolved.ok) {
      showStatus(statusEl, resolved.error, 'err');
      return;
    }
    const pkg = resolved.pkg;
    if (!host?.isTauri()) {
      showStatus(statusEl, t('menu.inline_skin_preview_ok', { name: pkg.title || pkg.skin.name }), 'ok');
      inputEl.value = '';
      return;
    }
    const res = await invoke<{ skin: WardrobeImportedSkin; wardrobe: WardrobeState }>('import_wardrobe_skin', {
      payload: pkg,
    });
    wardrobe = res.wardrobe;
    inputEl.value = '';
    if (inlineSkinsCollapsed) setInlineSkinsCollapsed(false);
    host.onRevealImportedSkins?.({ pinnedFirst: Boolean(res.skin.pinnedFirst) });
    const importedAcc = res.wardrobe.activeAccessories;
    const hasImportedAcc = Boolean(
      importedAcc &&
        (importedAcc.headTop ||
          importedAcc.face ||
          importedAcc.neck ||
          importedAcc.headset ||
          (importedAcc.customSlotMeta && Object.keys(importedAcc.customSlotMeta).length > 0) ||
          (importedAcc.communitySlotMeta && Object.keys(importedAcc.communitySlotMeta).length > 0)),
    );
    if (hasImportedAcc && inlineAccCollapsed) setInlineAccCollapsed(false);
    showStatus(statusEl, t('menu.inline_skin_imported', { name: res.skin.name }), 'ok');
    if (host.onRefreshRequested) {
      await host.onRefreshRequested();
    } else {
      syncInlineWardrobe();
    }
    if (!res.skin.pinnedFirst) {
      requestAnimationFrame(() => {
        importedSkinsWrapEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  } catch (err) {
    showStatus(statusEl, err instanceof Error ? err.message : String(err), 'err');
  }
}

function renderImportedSkins(): void {
  if (!importedSkinsWrapEl || !importedSkinsListEl) return;
  // Skins with pinnedFirst are promoted to slot #1 in the main role pills so avoid duplicating them here.
  const list = (wardrobe.importedSkins || []).filter((s) => !s.pinnedFirst);
  importedSkinsWrapEl.classList.remove('is-collapsed');
  if (importedSkinsCountEl) importedSkinsCountEl.textContent = String(list.length);
  const activeBreed = host?.getCatBreed() || 'black';
  if (importedSkinsSummaryEl) {
    importedSkinsSummaryEl.classList.add('hidden');
  }
  if (list.length === 0) {
    lastRenderedSkinsSig = '';
    importedSkinsListEl.innerHTML = '';
    return;
  }

  const skinsSig = `${getActiveLocale()}|${activeBreed}|${list
    .map(
      (imp) =>
        `${imp.id}:${imp.name}:${imp.skin?.furColor || ''}:${imp.hasSprite2D ? 's2' : imp.hasProcedural3D ? 'p3' : imp.hasGlb3D ? 'g3' : imp.hasCustomParts2D ? '2' : imp.preferredMode || '3'}`,
    )
    .join(',')}`;
  if (skinsSig === lastRenderedSkinsSig && importedSkinsListEl.children.length === list.length) {
    return;
  }
  lastRenderedSkinsSig = skinsSig;
  importedSkinsListEl.innerHTML = '';

  for (const imp of list) {
    const row = document.createElement('div');
    const isActive = imp.id === activeBreed;
    row.className = `inline-skin-chip${isActive ? ' active' : ''}`;

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'inline-skin-chip-main';
    mainBtn.title = imp.description ? `${imp.name} — ${imp.description}` : imp.name;

    const swatch = document.createElement('span');
    swatch.className = 'breed-swatch';
    swatch.style.background = imp.skin?.furColor || '#d4f044';
    mainBtn.appendChild(swatch);

    const nameSpan = document.createElement('span');
    nameSpan.className = 'inline-skin-chip-name';
    nameSpan.textContent = imp.name || imp.skin?.name || imp.id;
    mainBtn.appendChild(nameSpan);

    const dimTag = document.createElement('span');
    dimTag.className = 'inline-skin-dim-tag';
    dimTag.textContent =
      imp.hasSprite2D || imp.hasCustomParts2D
        ? '2D'
        : imp.hasProcedural3D || imp.hasGlb3D
          ? '3D'
          : imp.preferredMode === '2d'
            ? '2D'
            : '3D';
    mainBtn.appendChild(dimTag);

    mainBtn.addEventListener('click', async () => {
      if (!host?.isTauri()) return;
      try {
        const [nextSettings, nextWardrobe] = await invoke<[unknown, WardrobeState]>('apply_wardrobe_skin', {
          id: imp.id,
        });
        wardrobe = nextWardrobe;
        host.onAppliedSkin?.(nextSettings, nextWardrobe);
      } catch (err) {
        console.error('Failed to apply imported skin:', err);
        showStatus(skinStatusEl, err instanceof Error ? err.message : String(err), 'err');
      }
    });
    row.appendChild(mainBtn);

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'inline-chip-icon-btn';
    editBtn.title = t('menu.inline_skin_edit_title');
    editBtn.setAttribute('aria-label', t('menu.inline_skin_edit_title'));
    editBtn.innerHTML = ICON_PEN_SVG;
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void editImportedSkinInStudio(imp);
    });
    row.appendChild(editBtn);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'inline-chip-icon-btn danger';
    delBtn.title = t('menu.inline_skin_delete_title');
    delBtn.setAttribute('aria-label', t('menu.inline_skin_delete_title'));
    delBtn.innerHTML = ICON_DELETE_SVG;
    delBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (!host?.isTauri()) return;
      try {
        const [nextSettings, nextWardrobe] = await invoke<[unknown, WardrobeState]>('delete_wardrobe_skin', {
          id: imp.id,
        });
        wardrobe = nextWardrobe;
        host.onAppliedSkin?.(nextSettings, nextWardrobe);
      } catch (err) {
        console.error('Failed to delete imported skin:', err);
      }
    });
    row.appendChild(delBtn);

    importedSkinsListEl.appendChild(row);
  }
}

function renderInlineAccessories(): void {
  const breedId = host?.getCatBreed();
  noncatGearNoteEl?.classList.toggle('hidden', breedId !== 'dafeiyu');
  if (!supportsAnyPlazaAccessories(breedId)) {
    plazaAccSectionEl?.classList.add('hidden');
    accCountEl?.classList.add('hidden');
    if (accSubtabPlazaCountEl) accSubtabPlazaCountEl.textContent = '0';
    accWornSummaryEl?.classList.add('hidden');
    btnAccClearEl?.classList.add('hidden');
    adjDockEl?.classList.add('hidden');
    return;
  }

  const dim = getActiveDim();
  const items = (wardrobe.importedAccessories || []).filter(
    (item) => accessoryMatchesDim(item, dim) && isPlazaAccessorySlotSupportedForBreed(breedId, item.slot),
  );
  const hasItems = items.length > 0;
  plazaAccSectionEl?.classList.remove('is-collapsed');
  if (accCountEl) {
    accCountEl.textContent = String(items.length);
    accCountEl.classList.toggle('hidden', !hasItems);
  }
  if (accSubtabPlazaCountEl) accSubtabPlazaCountEl.textContent = String(items.length);
  const wornCount = items.filter((item) => isAccessoryWorn(item)).length;
  if (accWornSummaryEl) {
    accWornSummaryEl.textContent = wornCount > 0 ? t('menu.inline_acc_worn_count', { count: wornCount }) : '';
    accWornSummaryEl.classList.toggle('hidden', wornCount === 0);
  }
  btnAccClearEl?.classList.toggle('hidden', !hasItems || !hasAnyActivePlazaAccessory());
  accEmptyEl?.classList.add('hidden');
  accListEl?.classList.toggle('hidden', !hasItems);
  if (!hasItems) {
    lastRenderedAccSig = '';
    if (accListEl) accListEl.innerHTML = '';
    adjDockEl?.classList.add('hidden');
    return;
  }

  if (accListEl) {
    const accSig = `${getActiveLocale()}|${breedId || ''}|${dim}|${adjDockOpen ? '1' : '0'}|${selectedAdjSlot || ''}|${items
      .map((item) => `${item.id}:${item.name}:${item.color || ''}:${item.accent || ''}:${isAccessoryWorn(item) ? '1' : '0'}`)
      .join(',')}`;
    if (accSig !== lastRenderedAccSig || accListEl.children.length !== items.length) {
      lastRenderedAccSig = accSig;
      accListEl.innerHTML = '';
      for (const item of items) {
        const worn = isAccessoryWorn(item);
        const card = document.createElement('div');
        card.className = `inline-acc-item${worn ? ' active' : ''}`;
        card.title = worn
          ? t('menu.inline_acc_click_unequip', { name: item.name })
          : t('menu.inline_acc_click_equip', { name: item.name });

        const mainBtn = document.createElement('button');
        mainBtn.type = 'button';
        mainBtn.className = 'inline-acc-item-main';
        mainBtn.addEventListener('click', () => void toggleImportedAccessory(item));

        const iconWrap = document.createElement('span');
        iconWrap.className = 'inline-acc-icon';
        const fallbackSvg = item.hasCustomImage
          ? renderPlazaAccessorySvg(item.slot === 'headset' ? 'headset' : 'fish-clip', '#d4f044', '#52f7d4')
          : renderPlazaAccessorySvg(item.accessoryId, item.color, item.accent);
        if (item.hasCommunitySpec && item.communityMode === 'sticker_2d') {
          iconWrap.dataset.inlineAccThumb = item.accessoryId;
          const cachedUrl = inlineStickerThumbCache.get(item.accessoryId);
          if (cachedUrl) {
            applyInlineStickerThumbImg(iconWrap, cachedUrl, fallbackSvg);
          } else {
            iconWrap.innerHTML = fallbackSvg;
            ensureInlineStickerThumb(item);
          }
        } else if (item.hasCustomImage && item.sourceSkinId) {
          const customKey = inlineCustomThumbKey(item);
          iconWrap.dataset.inlineAccThumb = customKey;
          const cachedUrl = inlineCustomThumbCache.get(customKey);
          if (cachedUrl) {
            applyInlineStickerThumbImg(iconWrap, cachedUrl, fallbackSvg);
          } else {
            iconWrap.innerHTML = fallbackSvg;
            ensureInlineCustomThumb(item);
          }
        } else {
          iconWrap.innerHTML = fallbackSvg;
        }
        mainBtn.appendChild(iconWrap);

        const labelSpan = document.createElement('span');
        labelSpan.className = 'inline-acc-name';
        labelSpan.textContent = item.name;
        mainBtn.appendChild(labelSpan);

        card.appendChild(mainBtn);

        const acts = document.createElement('div');
        acts.className = 'inline-acc-acts';

        if (worn) {
          const unequipBtn = document.createElement('button');
          unequipBtn.type = 'button';
          unequipBtn.className = 'inline-chip-icon-btn';
          unequipBtn.title = t('menu.inline_adj_unequip_title');
          unequipBtn.setAttribute('aria-label', t('menu.inline_adj_unequip_title'));
          unequipBtn.innerHTML = ICON_UNEQUIP_SVG;
          unequipBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            void toggleImportedAccessory(item);
          });
          acts.appendChild(unequipBtn);

          const isAdjActive = adjDockOpen && selectedAdjSlot === item.slot;
          const adjBtn = document.createElement('button');
          adjBtn.type = 'button';
          adjBtn.className = `inline-chip-icon-btn${isAdjActive ? ' active' : ''}`;
          adjBtn.title = t('menu.inline_acc_adjust_title');
          adjBtn.setAttribute('aria-label', t('menu.inline_acc_adjust_title'));
          adjBtn.innerHTML = ICON_ADJUST_SVG;
          adjBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (adjDockOpen && selectedAdjSlot === item.slot) {
              adjDockOpen = false;
            } else {
              adjDockOpen = true;
              selectedAdjSlot = item.slot;
            }
            renderInlineAccessories();
            if (adjDockOpen) adjDockEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          });
          acts.appendChild(adjBtn);
        }

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'inline-chip-icon-btn danger';
        delBtn.title = t('menu.inline_acc_delete_title');
        delBtn.setAttribute('aria-label', t('menu.inline_acc_delete_title'));
        delBtn.innerHTML = ICON_DELETE_SVG;
        delBtn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const idsToDelete =
            !item.sourceSkinId && !item.hasCustomImage
              ? (wardrobe.importedAccessories || [])
                  .filter(
                    (a) =>
                      !a.sourceSkinId &&
                      !a.hasCustomImage &&
                      a.slot === item.slot &&
                      a.accessoryId === item.accessoryId,
                  )
                  .map((a) => a.id)
              : [item.id];
          if (!idsToDelete.includes(item.id)) idsToDelete.unshift(item.id);
          if (selectedAdjSlot === item.slot && isAccessoryWorn(item)) {
            adjDockOpen = false;
            selectedAdjSlot = null;
          }
          const idSet = new Set(idsToDelete);
          if (item.hasCommunitySpec) {
            inlineStickerThumbCache.delete(item.accessoryId);
          } else if (item.hasCustomImage && item.sourceSkinId) {
            inlineCustomThumbCache.delete(inlineCustomThumbKey(item));
          }
          wardrobe = {
            ...wardrobe,
            importedAccessories: (wardrobe.importedAccessories || []).filter((a) => !idSet.has(a.id)),
          };
          syncInlineWardrobe();
          if (!host?.isTauri()) return;
          try {
            let latestW = wardrobe;
            for (const delId of idsToDelete) {
              latestW = await invoke<WardrobeState>('delete_wardrobe_accessory', { id: delId });
            }
            wardrobe = latestW;
            syncInlineWardrobe();
          } catch (err) {
            console.error('Failed to delete accessory:', err);
          }
        });
        acts.appendChild(delBtn);

        card.appendChild(acts);
        accListEl.appendChild(card);
      }
    }
  }

  renderAccessoryAdjustDock();
}

export function getImportedSkinIds(): Set<string> {
  return new Set((wardrobe.importedSkins || []).map((s) => s.id));
}

export function getImportedNonPinnedSkinCount(): number {
  return (wardrobe.importedSkins || []).filter((s) => !s.pinnedFirst).length;
}

export function getCompatiblePlazaAccessoryCount(): number {
  const breedId = host?.getCatBreed();
  if (!supportsAnyPlazaAccessories(breedId)) return 0;
  const dim = getActiveDim();
  return (wardrobe.importedAccessories || []).filter(
    (item) => accessoryMatchesDim(item, dim) && isPlazaAccessorySlotSupportedForBreed(breedId, item.slot),
  ).length;
}

export function hasActivePlazaNeckAccessory(): boolean {
  const breedId = host?.getCatBreed();
  if (!supportsAnyPlazaAccessories(breedId) || !isPlazaAccessorySlotSupportedForBreed(breedId, 'neck')) {
    return false;
  }
  const acc = wardrobe.activeAccessories;
  if (!acc) return false;
  return Boolean(
    acc.neck ||
      acc.customSlotAccessories?.neck?.dataUrl ||
      acc.customSlotMeta?.neck ||
      acc.communitySlotAccessories?.neck?.spec ||
      acc.communitySlotMeta?.neck,
  );
}

export function getPinnedFirstSkinIds(): Set<string> {
  return new Set((wardrobe.importedSkins || []).filter((s) => s.pinnedFirst).map((s) => s.id));
}

export function isOpenCharacterSkinId(id: string | undefined): boolean {
  if (!id) return false;
  const item = (wardrobe.importedSkins || []).find((s) => s.id === id);
  if (!item) return false;
  return Boolean(
    item.hasProcedural3D ||
      item.hasSprite2D ||
      item.hasGlb3D ||
      (item.characterKind && item.characterKind !== 'parametric_cat'),
  );
}

export function isOpen2DOnlySkinId(id: string | undefined): boolean {
  if (!id) return false;
  const item = (wardrobe.importedSkins || []).find((s) => s.id === id);
  if (!item) return false;
  const has3D = Boolean(
    item.hasProcedural3D ||
      item.hasGlb3D ||
      item.characterKind === 'procedural_3d' ||
      item.characterKind === 'glb_3d',
  );
  if (has3D) return false;
  return Boolean(item.hasSprite2D || item.characterKind === 'sprite_2d');
}

export function setInlineWardrobeState(next: WardrobeState | null | undefined): void {
  if (!next) return;
  wardrobe = next;
  syncInlineWardrobe();
}

export function syncInlineWardrobe(): void {
  renderImportedSkins();
  renderInlineAccessories();
  host?.onWardrobeDomSynced?.();
}

export function initInlineWardrobe(h: InlineWardrobeHost): void {
  host = h;

  btnSkinToggleEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    const isNowHidden = skinDrawerEl?.classList.toggle('hidden') ?? true;
    btnSkinToggleEl?.classList.toggle('is-open', !isNowHidden);
    if (skinDrawerEl && !isNowHidden) {
      skinCodeInputEl?.focus();
    }
  });

  btnSkinImportEl?.addEventListener('click', () => void handleImportCode(skinCodeInputEl, skinStatusEl));
  skinCodeInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void handleImportCode(skinCodeInputEl, skinStatusEl);
    }
  });

  btnOpenPlazaEl?.addEventListener('click', () => {
    const url = normalizePlazaBaseUrl(wardrobe.plazaBaseUrl);
    if (host?.isTauri()) {
      void invoke('open_plaza_url', { url }).catch(() => {});
    } else {
      window.open(url, '_blank', 'noopener');
    }
  });

  btnSkinsCollapseEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.detail > 0) btnSkinsCollapseEl.blur();
    setInlineSkinsCollapsed(!inlineSkinsCollapsed);
    syncInlineWardrobe();
  });

  btnAccCollapseEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (e.detail > 0) btnAccCollapseEl.blur();
    setInlineAccCollapsed(!inlineAccCollapsed);
    syncInlineWardrobe();
  });

  btnAccToggleEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    accDrawerEl?.classList.toggle('hidden');
    if (accDrawerEl && !accDrawerEl.classList.contains('hidden')) {
      accCodeInputEl?.focus();
    }
  });

  btnAccImportEl?.addEventListener('click', () => void handleImportCode(accCodeInputEl, accStatusEl));
  accCodeInputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void handleImportCode(accCodeInputEl, accStatusEl);
    }
  });

  btnAccClearEl?.addEventListener('click', async (e) => {
    e.stopPropagation();
    const breedId = host?.getCatBreed();
    let nextAcc: AccessoryLoadout;
    if (breedId === 'naiwa') {
      // Only clear Naiwa-supported slots (headTop / face) so cat-only neckwear stays intact when switching back
      nextAcc = cloneWardrobeData(wardrobe.activeAccessories || createEmptyLoadout());
      nextAcc.headTop = null;
      nextAcc.face = null;
      if (nextAcc.customSlotMeta) {
        const meta = { ...nextAcc.customSlotMeta };
        delete meta.headTop;
        delete meta.face;
        nextAcc.customSlotMeta = Object.keys(meta).length > 0 ? meta : undefined;
      }
      if (nextAcc.communitySlotMeta) {
        const cmeta = { ...nextAcc.communitySlotMeta };
        delete cmeta.headTop;
        delete cmeta.face;
        nextAcc.communitySlotMeta = Object.keys(cmeta).length > 0 ? cmeta : undefined;
      }
    } else {
      nextAcc = createEmptyLoadout();
    }
    adjDockOpen = false;
    selectedAdjSlot = null;
    wardrobe = { ...wardrobe, activeAccessories: nextAcc };
    syncInlineWardrobe();
    if (!host?.isTauri()) return;
    try {
      const saved = await invoke<WardrobeState>('set_active_wardrobe_accessories', {
        accessories: nextAcc,
        assetSkinId: wardrobe.activeAssetSkinId ?? null,
        persistToSkin: true,
      });
      wardrobe = saved;
      syncInlineWardrobe();
    } catch (err) {
      console.error('Failed to clear accessories:', err);
    }
  });

  // Live Adjuster sliders & color pickers
  const onSliderInput = () => {
    if (!selectedAdjSlot || !adjXEl || !adjYEl || !adjScaleEl) return;
    const x = Number(adjXEl.value) || 0;
    const y = Number(adjYEl.value) || 0;
    const scale = Number(adjScaleEl.value) || 1;
    if (adjXValEl) adjXValEl.textContent = x.toFixed(2);
    if (adjYValEl) adjYValEl.textContent = y.toFixed(2);
    if (adjScaleValEl) adjScaleValEl.textContent = `${Math.round(scale * 100)}%`;
    if (!wardrobe.activeAccessories) wardrobe.activeAccessories = createEmptyLoadout();
    wardrobe.activeAccessories.transforms = {
      ...(wardrobe.activeAccessories.transforms || {}),
      [selectedAdjSlot]: { x, y, scale },
    };
    commitAdjustedAccessories(false);
  };
  const onSliderChange = () => commitAdjustedAccessories(true);

  for (const el of [adjXEl, adjYEl, adjScaleEl]) {
    el?.addEventListener('input', onSliderInput);
    el?.addEventListener('change', onSliderChange);
  }

  adjUnequipBtnEl?.addEventListener('click', () => {
    if (!selectedAdjSlot) return;
    void unequipAccessorySlot(selectedAdjSlot);
  });

  adjResetTfBtnEl?.addEventListener('click', () => {
    if (!selectedAdjSlot) return;
    if (!wardrobe.activeAccessories) wardrobe.activeAccessories = createEmptyLoadout();
    wardrobe.activeAccessories.transforms = {
      ...(wardrobe.activeAccessories.transforms || {}),
      [selectedAdjSlot]: { x: 0, y: 0, scale: 1 },
    };
    renderAccessoryAdjustDock();
    commitAdjustedAccessories(true);
  });

  const keepMenuOpenForColor = () => {
    if (host?.isTauri()) void invoke('set_wardrobe_keep_open', { keep: true }).catch(() => {});
  };
  const releaseMenuKeepOpen = () => {
    if (host?.isTauri()) {
      window.setTimeout(() => void invoke('set_wardrobe_keep_open', { keep: false }).catch(() => {}), 260);
    }
  };

  for (const picker of [adjPrimaryColorEl, adjAccentColorEl]) {
    picker?.addEventListener('pointerdown', keepMenuOpenForColor);
    picker?.addEventListener('click', keepMenuOpenForColor);
    picker?.addEventListener('change', releaseMenuKeepOpen);
  }

  adjPrimaryColorEl?.addEventListener('input', () => {
    if (!selectedAdjSlot || !adjPrimaryColorEl) return;
    if (!wardrobe.activeAccessories) wardrobe.activeAccessories = createEmptyLoadout();
    if (selectedAdjSlot === 'headTop') wardrobe.activeAccessories.headTopColor = adjPrimaryColorEl.value;
    else if (selectedAdjSlot === 'neck') wardrobe.activeAccessories.neckColor = adjPrimaryColorEl.value;
    commitAdjustedAccessories(false);
  });

  adjAccentColorEl?.addEventListener('input', () => {
    if (!selectedAdjSlot || !adjAccentColorEl) return;
    if (!wardrobe.activeAccessories) wardrobe.activeAccessories = createEmptyLoadout();
    if (selectedAdjSlot === 'headTop') wardrobe.activeAccessories.headTopAccent = adjAccentColorEl.value;
    else if (selectedAdjSlot === 'neck') wardrobe.activeAccessories.neckAccent = adjAccentColorEl.value;
    commitAdjustedAccessories(false);
  });

  adjResetColorBtnEl?.addEventListener('click', () => {
    if (!selectedAdjSlot) return;
    const active = wardrobe.activeAccessories || createEmptyLoadout();
    const id = selectedAdjSlot === 'headTop' ? active.headTop : selectedAdjSlot === 'neck' ? active.neck : null;
    const def = id ? ACCESSORY_DEFAULTS[id] : undefined;
    if (!def) return;
    if (selectedAdjSlot === 'headTop') {
      active.headTopColor = def.defaultColor;
      active.headTopAccent = def.defaultAccent;
    } else if (selectedAdjSlot === 'neck') {
      active.neckColor = def.defaultColor;
      active.neckAccent = def.defaultAccent;
    }
    if (adjPrimaryColorEl) adjPrimaryColorEl.value = def.defaultColor;
    if (adjAccentColorEl) adjAccentColorEl.value = def.defaultAccent;
    wardrobe.activeAccessories = active;
    commitAdjustedAccessories(true);
  });

  onLocaleChange(() => {
    lastRenderedSkinsSig = '';
    lastRenderedAccSig = '';
    syncInlineWardrobe();
  });
}

export function isInlineTextInputFocused(): boolean {
  const el = document.activeElement;
  return Boolean(el && (el === skinCodeInputEl || el === accCodeInputEl));
}
