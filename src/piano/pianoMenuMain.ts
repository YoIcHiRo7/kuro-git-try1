import { copyTextToClipboard as copyPlainTextToClipboard } from '../clipboardText';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  getBuiltinPieceCatalog,
  type BuiltinPieceEntry,
  type PianoPlayMode,
} from './pianoAudio';
import { getAgentAutoteachPrompt, getAiComposerPrompt } from './pianoImport';
import {
  getLocalizedPieceComposer,
  getLocalizedPieceTitle,
  getPieceSearchHaystack,
  pianoLocaleDirection,
  resolvePianoLocale,
  setPianoRuntimeLocale,
} from './pianoPieceI18n';
import { getLocalizedCategoryLabel, pt } from './pianoUiI18n';
import {
  getDifficultyLabel,
  getKeymapLabel,
  type RhythmDifficulty,
  type RhythmKeymap,
  type RhythmLaneCount,
} from './pianoRhythm';
import {
  PIANO_PANEL_CLOSED_EVENT,
  PIANO_PANEL_CMD_EVENT,
  PIANO_PANEL_READY_EVENT,
  PIANO_PANEL_STATE_EVENT,
  type PianoPanelCommand,
  type PianoPanelStatePayload,
} from './pianoMenuTypes';
import {
  PIANO_HISTORY_CHANGED_EVENT,
  clearPianoHistory,
  deletePianoHistory,
  formatHistoryTime,
  listPianoHistory,
  type PianoHistoryRecord,
} from './pianoHistory';

type CatalogCategoryFilter = 'all' | BuiltinPieceEntry['category'] | 'custom';
type MainPanelTab = 'songs' | 'ai' | 'stage' | 'history';
type HistoryFilter = 'all' | 'current' | 'best';

const isTauriRuntime =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const catalog: BuiltinPieceEntry[] = getBuiltinPieceCatalog();

let state: PianoPanelStatePayload = {
  stageKind: '3d',
  breedId: 'black',
  locale: navigator.language || 'zh-CN',
  pieceKey: catalog[0]?.id ?? 'fur-elise',
  mode: 'listen',
  playOrder: 'shuffle',
  camera: 'recital',
  freeOrbit: false,
  attire: 'white-tie',
  finish: 'ebony',
  pianoVol: 0.85,
  rhythm: null,
  customPieces: [],
  importHint: '',
  importHintIsErr: false,
};

type AiImportTab = 'ai' | 'file';
type CopiedPromptKind = 'prompt' | 'mcp' | null;

const COPY_ICON_SVG =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<rect x="5.5" y="5.5" width="8" height="8" rx="1.6"></rect>' +
  '<path d="M10.5 5.5V3.9A1.4 1.4 0 0 0 9.1 2.5H3.9A1.4 1.4 0 0 0 2.5 3.9v5.2a1.4 1.4 0 0 0 1.4 1.4h1.6"></path>' +
  '</svg>';

const CHECK_ICON_SVG =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  '<path d="M3.2 8.4 6.5 11.7 13 4.8"></path>' +
  '</svg>';

const EQ_HTML = '<span class="kc-pm-eq" aria-hidden="true"><i></i><i></i><i></i></span>';
const AI_GUIDE_DISMISSED_KEY = 'kurocat_piano_ai_teach_guide_dismissed_v1';

function loadAiGuideDismissed(): boolean {
  try {
    if (import.meta.env.DEV && window.location.search.includes('resetAiGuide=1')) {
      window.localStorage.removeItem(AI_GUIDE_DISMISSED_KEY);
      return false;
    }
    return window.localStorage.getItem(AI_GUIDE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function saveAiGuideDismissed(): void {
  try {
    window.localStorage.setItem(AI_GUIDE_DISMISSED_KEY, '1');
  } catch {
    // ignore storage quota errors
  }
}

let hasReceivedState = false;
let activeMainTab: MainPanelTab = 'songs';
let aiGuideDismissed = loadAiGuideDismissed();
let aiImportTab: AiImportTab = 'ai';
let copiedPromptKind: CopiedPromptKind = null;
let copiedResetTimer: number | null = null;
let activeCategory: CatalogCategoryFilter = 'all';
let searchQuery = '';
let hasAutoScrolledInitialTrack = false;
let isEditMode = false;

// Hint banner state: local copy-toast vs remote state.importHint
let localHintText = '';
let localHintIsErr = false;
let lastRemoteHintText = '';
let lastRemoteHintIsErr = false;

// Pending import trackers so we clear JSON draft / jump to custom category on success
let pendingPasteImport = false;
let pendingFileImport = false;
let pendingPrevCustomSig = '';
let pendingPrevPieceKey = '';

// Volume slider drag guard & throttle so incoming state never fights user dragging
let isVolDragging = false;
let volEmitTimer: number | null = null;
let pendingVolValue: number | null = null;

// Grid render signature so pieceKey-only updates toggle `.selected` without scroll jump
let lastGridRenderSig = '';
let lastCatRenderSig = '';

// DOM handles
const fileInputEl = document.getElementById('pm-file-input') as HTMLInputElement;
const headEl = document.getElementById('pm-head') as HTMLDivElement;
const titleEl = document.getElementById('pm-title') as HTMLSpanElement;
const countBadgeEl = document.getElementById('pm-count-badge') as HTMLSpanElement;
const navSongsEl = document.getElementById('pm-nav-songs') as HTMLButtonElement;
const navAiEl = document.getElementById('pm-nav-ai') as HTMLButtonElement;
const navStageEl = document.getElementById('pm-nav-stage') as HTMLButtonElement;
const navHistoryEl = document.getElementById('pm-nav-history') as HTMLButtonElement;
const viewHistoryEl = document.getElementById('pm-view-history') as HTMLDivElement;
const histSummaryEl = document.getElementById('pm-hist-summary') as HTMLDivElement;
const histFiltersEl = document.getElementById('pm-hist-filters') as HTMLDivElement;
const histListEl = document.getElementById('pm-hist-list') as HTMLDivElement;
const histClearEl = document.getElementById('pm-hist-clear') as HTMLButtonElement;
const closeBtnEl = document.getElementById('pm-close-btn') as HTMLButtonElement;
const hintEl = document.getElementById('pm-hint') as HTMLDivElement;
const shellEl = document.querySelector<HTMLDivElement>('.kc-pm-shell');
const aiGuideEl = document.getElementById('pm-ai-guide') as HTMLDivElement | null;
const aiGuideArrowEl = document.getElementById('pm-ai-guide-arrow') as HTMLSpanElement | null;
const aiGuideMainEl = document.getElementById('pm-ai-guide-main') as HTMLButtonElement | null;
const aiGuideCloseEl = document.getElementById('pm-ai-guide-close') as HTMLButtonElement | null;

const viewSongsEl = document.getElementById('pm-view-songs') as HTMLDivElement;
const viewAiEl = document.getElementById('pm-view-ai') as HTMLDivElement;
const viewStageEl = document.getElementById('pm-view-stage') as HTMLDivElement;

const orderBtnEl = document.getElementById('pm-order-btn') as HTMLButtonElement;
const editBtnEl = document.getElementById('pm-edit-btn') as HTMLButtonElement;
const catRowEl = document.getElementById('pm-cat-row') as HTMLDivElement;
const searchInputEl = document.getElementById('pm-search-input') as HTMLInputElement;
const searchClearEl = document.getElementById('pm-search-clear') as HTMLButtonElement;
const gridEl = document.getElementById('pm-grid') as HTMLDivElement;

const aiTabAiEl = document.getElementById('pm-ai-tab-ai') as HTMLButtonElement;
const aiTabFileEl = document.getElementById('pm-ai-tab-file') as HTMLButtonElement;
const aiPaneAiEl = document.getElementById('pm-ai-pane-ai') as HTMLDivElement;
const aiPaneFileEl = document.getElementById('pm-ai-pane-file') as HTMLDivElement;
const step1LabelEl = document.getElementById('pm-step1-label') as HTMLSpanElement;
const step1MetaEl = document.getElementById('pm-step1-meta') as HTMLSpanElement;
const step2LabelEl = document.getElementById('pm-step2-label') as HTMLSpanElement;
const step2MetaEl = document.getElementById('pm-step2-meta') as HTMLSpanElement;
const btnFileEl = document.getElementById('pm-btn-file') as HTMLButtonElement;
const fileTitleEl = document.getElementById('pm-file-title') as HTMLSpanElement;
const fileSubEl = document.getElementById('pm-file-sub') as HTMLSpanElement;
const btnMcpEl = document.getElementById('pm-btn-mcp') as HTMLButtonElement;
const mcpNameEl = document.getElementById('pm-mcp-name') as HTMLSpanElement;
const mcpBadgeEl = document.getElementById('pm-mcp-badge') as HTMLSpanElement;
const mcpSubEl = document.getElementById('pm-mcp-sub') as HTMLSpanElement;
const btnPromptEl = document.getElementById('pm-btn-prompt') as HTMLButtonElement;
const promptNameEl = document.getElementById('pm-prompt-name') as HTMLSpanElement;
const promptBadgeEl = document.getElementById('pm-prompt-badge') as HTMLSpanElement;
const promptSubEl = document.getElementById('pm-prompt-sub') as HTMLSpanElement;
const aiTextareaEl = document.getElementById('pm-ai-textarea') as HTMLTextAreaElement;
const aiSubmitEl = document.getElementById('pm-ai-submit') as HTMLButtonElement;

const cardModeTitleEl = document.getElementById('pm-card-mode-title') as HTMLSpanElement;
const cardRhythmTitleEl = document.getElementById('pm-card-rhythm-title') as HTMLSpanElement;
const cardStageTitleEl = document.getElementById('pm-card-stage-title') as HTMLSpanElement;
const cardVolTitleEl = document.getElementById('pm-card-vol-title') as HTMLSpanElement;
const modeRowEl = document.getElementById('pm-mode-row') as HTMLDivElement;
const modeDescEl = document.getElementById('pm-mode-desc') as HTMLDivElement;
const modeBtns = Array.from(
  modeRowEl.querySelectorAll<HTMLButtonElement>('[data-mode]'),
);

const rhythmCardEl = document.getElementById('pm-rhythm-card') as HTMLDivElement;
const rhythmRowEl = document.getElementById('pm-rhythm-row') as HTMLDivElement;
const laneBtns = Array.from(
  rhythmRowEl.querySelectorAll<HTMLButtonElement>('[data-lanes]'),
);
const rhythmKeymapBtnEl = document.getElementById('pm-rhythm-keymap') as HTMLButtonElement;
const rhythmDiffBtnEl = document.getElementById('pm-rhythm-diff') as HTMLButtonElement;
const rhythmClipBtnEl = document.getElementById('pm-rhythm-clip') as HTMLButtonElement;
const rhythmAssistBtnEl = document.getElementById('pm-rhythm-assist') as HTMLButtonElement;

const camBtnEl = document.getElementById('pm-cam-btn') as HTMLButtonElement;
const orbitBtnEl = document.getElementById('pm-orbit-btn') as HTMLButtonElement;
const attireBtnEl = document.getElementById('pm-attire-btn') as HTMLButtonElement;
const finishBtnEl = document.getElementById('pm-finish-btn') as HTMLButtonElement;
const volWrapEl = document.getElementById('pm-vol-wrap') as HTMLLabelElement;
const volSliderEl = document.getElementById('pm-vol-slider') as HTMLInputElement;
const volPctEl = document.getElementById('pm-vol-pct') as HTMLSpanElement;

const nowBtnEl = document.getElementById('pm-now-btn') as HTMLButtonElement;
const nowTitleEl = document.getElementById('pm-now-title') as HTMLSpanElement;
const footModeBtnEl = document.getElementById('pm-foot-mode') as HTMLButtonElement;
const footVolSliderEl = document.getElementById('pm-foot-vol-slider') as HTMLInputElement;

function curLocale(): string {
  return resolvePianoLocale(state.locale || navigator.language || 'en-US');
}

function formatDurationMMSS(sec: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

function shortKeymapChip(km: RhythmKeymap): string {
  if (km === 'qwer') return 'QWER';
  if (km === 'wasd') return 'WASD';
  return 'DFJK';
}

function shortDifficultyChip(diff: RhythmDifficulty, loc: string): string {
  if (diff === 'easy') return pt('diffEasyShort', loc);
  if (diff === 'halfbeat') return pt('diffHalfbeatShort', loc);
  if (diff === 'master') return pt('diffMasterShort', loc);
  return pt('diffNormalShort', loc);
}

function categoryShortLabel(cat: BuiltinPieceEntry['category'] | 'custom', loc: string): string {
  return getLocalizedCategoryLabel(cat, loc);
}

function customPiecesSignature(items: PianoPanelStatePayload['customPieces']): string {
  return items
    .map((c) => `${c.key}\u0001${c.title}\u0001${c.sub}\u0001${c.isMcp ? 1 : 0}`)
    .join('\u0002');
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const end = Math.min(i + chunkSize, bytes.length);
    let chunk = '';
    for (let j = i; j < end; j++) {
      chunk += String.fromCharCode(bytes[j]);
    }
    binary += chunk;
  }
  return window.btoa(binary);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await copyPlainTextToClipboard(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Picking a song / switching mode / tweaking rhythm options from this panel must NOT leave the
 * panel holding OS foreground in keyboard-driven modes (Rhythm / Free play): otherwise the pet's
 * global D/F/J/K and pet clicks stop responding until the user clicks the desktop. Hand focus back.
 */
function shouldReleaseFocusAfter(cmd: PianoPanelCommand): boolean {
  const targetMode = cmd.type === 'set-mode' ? cmd.mode : state.mode;
  if (targetMode !== 'rhythm' && targetMode !== 'free') return false;
  return cmd.type === 'select-piece' || cmd.type === 'set-mode' || cmd.type.startsWith('rhythm-');
}

function emitCmd(cmd: PianoPanelCommand): void {
  if (!isTauriRuntime) return;
  void emit(PIANO_PANEL_CMD_EVENT, cmd).catch(() => {});
  if (shouldReleaseFocusAfter(cmd)) {
    // Let the click finish (button :active / row highlight) before releasing foreground.
    window.setTimeout(() => {
      const ae = document.activeElement;
      if (ae instanceof HTMLInputElement || ae instanceof HTMLTextAreaElement) return;
      if (ae instanceof HTMLElement) ae.blur();
      void invoke('release_piano_menu_focus').catch(() => {});
    }, 60);
  }
}

function closePanel(): void {
  emitCmd({ type: 'close' });
  if (isTauriRuntime) {
    void invoke('close_piano_menu').catch(() => {});
  }
}

function setLocalHint(text: string, isErr: boolean): void {
  localHintText = text;
  localHintIsErr = isErr;
  renderHint();
}

function dismissAiGuide(): void {
  if (aiGuideDismissed) return;
  aiGuideDismissed = true;
  saveAiGuideDismissed();
  syncAiGuideBubble();
}

function positionAiGuideBubble(): void {
  if (!aiGuideEl || !shellEl || aiGuideEl.classList.contains('hidden')) return;
  const shellRect = shellEl.getBoundingClientRect();
  const tabRect = navAiEl.getBoundingClientRect();
  if (shellRect.width < 40 || tabRect.width < 10) return;

  const targetCx = tabRect.left + tabRect.width * 0.5 - shellRect.left;
  const topPx = Math.round(tabRect.bottom - shellRect.top + 10);
  aiGuideEl.style.top = `${topPx}px`;
  aiGuideEl.style.right = 'auto';

  const bubbleW = aiGuideEl.offsetWidth || 248;
  const pad = 10;
  const leftPx = Math.max(pad, Math.min(shellRect.width - bubbleW - pad, Math.round(targetCx - bubbleW * 0.5)));
  aiGuideEl.style.left = `${leftPx}px`;

  if (aiGuideArrowEl) {
    const arrowX = Math.max(16, Math.min(bubbleW - 18, Math.round(targetCx - leftPx)));
    aiGuideArrowEl.style.left = `${arrowX}px`;
  }
}

function syncAiGuideBubble(): void {
  if (!aiGuideEl) return;
  const show = !aiGuideDismissed && activeMainTab === 'songs';
  const loc = curLocale();
  if (aiGuideMainEl) {
    aiGuideMainEl.textContent = pt('aiGuideText', loc);
  }
  if (aiGuideCloseEl) {
    aiGuideCloseEl.title = pt('aiGuideGotIt', loc);
    aiGuideCloseEl.setAttribute('aria-label', pt('aiGuideDismiss', loc));
  }
  aiGuideEl.classList.toggle('hidden', !show);
  navAiEl.classList.toggle('guide-pulse', show);
  if (show) {
    requestAnimationFrame(() => positionAiGuideBubble());
  }
}

function setMainTab(next: MainPanelTab): void {
  activeMainTab = next;
  if (next === 'ai') {
    dismissAiGuide();
  }
  if (next === 'history') {
    void loadHistory();
  }
  if (next !== 'songs' && isEditMode) {
    isEditMode = false;
    renderHeader();
    renderPieceGrid(false);
  }
  renderNavTabs();
}

function renderHint(): void {
  const text = localHintText || state.importHint;
  const isErr = localHintText ? localHintIsErr : state.importHintIsErr;
  if (!text) {
    hintEl.classList.add('hidden');
    hintEl.classList.remove('is-err');
    hintEl.textContent = '';
    return;
  }
  hintEl.classList.remove('hidden');
  hintEl.classList.toggle('is-err', isErr);
  hintEl.textContent = text;
}

function renderNavTabs(): void {
  const loc = curLocale();
  navSongsEl.textContent = pt('navSongs', loc);
  navAiEl.textContent = pt('navAi', loc);
  navStageEl.textContent = pt('navStage', loc);
  navHistoryEl.textContent = pt('navHistory', loc);

  const setActive = (el: HTMLButtonElement, active: boolean) => {
    el.classList.toggle('active', active);
    el.setAttribute('aria-selected', active ? 'true' : 'false');
  };
  setActive(navSongsEl, activeMainTab === 'songs');
  setActive(navAiEl, activeMainTab === 'ai');
  setActive(navStageEl, activeMainTab === 'stage');
  setActive(navHistoryEl, activeMainTab === 'history');

  viewSongsEl.classList.toggle('hidden', activeMainTab !== 'songs');
  viewAiEl.classList.toggle('hidden', activeMainTab !== 'ai');
  viewStageEl.classList.toggle('hidden', activeMainTab !== 'stage');
  viewHistoryEl.classList.toggle('hidden', activeMainTab !== 'history');
  syncAiGuideBubble();
}

// ---------------------------------------------------------------------------
// 🏆 历史战绩 (Rhythm play history — text stats only, no images stored)
// ---------------------------------------------------------------------------
let historyRecords: PianoHistoryRecord[] = [];
let historyFilter: HistoryFilter = 'all';
let historyClearConfirmUntil = 0;
let historyLoadSeq = 0;

const GRADE_RANK: Record<string, number> = { 'S+': 5, S: 4, A: 3, B: 2, C: 1 };

async function loadHistory(): Promise<void> {
  const seq = ++historyLoadSeq;
  const list = await listPianoHistory();
  if (seq !== historyLoadSeq) return;
  historyRecords = list;
  renderHistory();
}

function historyChipText(r: PianoHistoryRecord, loc: string): string {
  const lanes = r.laneCount === 2 ? pt('lane2kChip', loc) : `${r.laneCount}K`;
  const diff = shortDifficultyChip((r.difficulty as RhythmDifficulty) || 'easy', loc).replace(/^\S+\s*/, '');
  const clip = r.isClipped ? pt('clipTagHighlight', loc) : pt('clipTagFull', loc);
  const fc = r.fullCombo ? ' · ✨FC' : '';
  const unfinished =
    r.finished === false ? ` · ${pt('histUnfinished', loc, { pct: Math.round(r.progress * 100) })}` : '';
  const scoreUnit = pt('histScoreUnit', loc);
  return `${lanes} · ${diff} · ${clip} · ${Math.round(r.score).toLocaleString()}${scoreUnit}${fc}${unfinished}`;
}

function renderHistory(): void {
  const loc = curLocale();
  const all = historyRecords;

  // Summary strip
  const plays = all.length;
  const bestGrade = all.reduce<string>((g, r) => ((GRADE_RANK[r.grade] ?? 0) > (GRADE_RANK[g] ?? 0) ? r.grade : g), '—');
  const avgAcc = plays ? all.reduce((s, r) => s + r.accuracy, 0) / plays : 0;
  const fcCount = all.filter((r) => r.fullCombo).length;
  const stats: Array<[string, string]> = [
    [String(plays), pt('histPlays', loc)],
    [bestGrade, pt('histTopGrade', loc)],
    [plays ? `${avgAcc.toFixed(1)}%` : '—', pt('histAvgAcc', loc)],
    [String(fcCount), pt('histFc', loc)],
  ];
  histSummaryEl.innerHTML = '';
  for (const [val, lbl] of stats) {
    const cell = document.createElement('div');
    cell.className = 'kc-pm-hist-stat';
    const b = document.createElement('b');
    b.textContent = val;
    const s = document.createElement('span');
    s.textContent = lbl;
    cell.append(b, s);
    histSummaryEl.appendChild(cell);
  }

  // Filters
  const filters: Array<[HistoryFilter, string]> = [
    ['all', pt('histAll', loc)],
    ['current', pt('histThisSong', loc)],
    ['best', pt('histBests', loc)],
  ];
  histFiltersEl.innerHTML = '';
  for (const [id, label] of filters) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'kc-pm-cat-pill' + (historyFilter === id ? ' active' : '');
    pill.textContent = label;
    pill.addEventListener('click', () => {
      historyFilter = id;
      renderHistory();
    });
    histFiltersEl.appendChild(pill);
  }

  const confirming = Date.now() < historyClearConfirmUntil;
  histClearEl.textContent = confirming ? pt('histConfirmClear', loc) : pt('histClear', loc);
  histClearEl.classList.toggle('confirm', confirming);
  histClearEl.disabled = plays === 0;

  // List
  const shown = all.filter((r) =>
    historyFilter === 'current' ? r.pieceKey === state.pieceKey : historyFilter === 'best' ? r.isBest : true,
  );
  histListEl.innerHTML = '';
  if (!shown.length) {
    const empty = document.createElement('div');
    empty.className = 'kc-pm-empty';
    empty.textContent = plays ? pt('histEmptyFilter', loc) : pt('histEmptyAll', loc);
    histListEl.appendChild(empty);
    return;
  }

  const frag = document.createDocumentFragment();
  for (const r of shown) {
    const row = document.createElement('div');
    row.className = 'kc-pm-piece-item kc-pm-hist-item';
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.title = pt('histRowTip', loc);

    const grade = document.createElement('span');
    grade.className = `kc-pm-hist-grade g-${r.grade.replace('+', 'plus').toLowerCase()}`;
    grade.textContent = r.grade || '—';

    const info = document.createElement('div');
    info.className = 'kc-pm-track-info';
    const name = document.createElement('div');
    name.className = 'kc-pm-piece-name';
    name.textContent = getLocalizedPieceTitle(r.pieceKey, r.pieceTitle || r.pieceKey, loc);
    if (r.isBest) {
      const best = document.createElement('span');
      best.className = 'kc-pm-hist-best';
      best.textContent = pt('histBestBadge', loc);
      name.appendChild(best);
    }
    const sub = document.createElement('div');
    sub.className = 'kc-pm-piece-sub';
    sub.textContent = historyChipText(r, loc);
    info.append(name, sub);

    const right = document.createElement('div');
    right.className = 'kc-pm-hist-right';
    const acc = document.createElement('span');
    acc.className = 'kc-pm-hist-acc';
    acc.textContent = `${r.accuracy.toFixed(1)}%`;
    const time = document.createElement('span');
    time.className = 'kc-pm-hist-time';
    time.textContent = formatHistoryTime(r.playedAt, loc);
    right.append(acc, time);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'kc-pm-hist-del';
    del.textContent = '✕';
    del.title = pt('histDelTip', loc);
    del.addEventListener('click', (ev) => {
      ev.stopPropagation();
      historyRecords = historyRecords.filter((x) => x.id !== r.id);
      renderHistory();
      void deletePianoHistory(r.id).then(() => loadHistory());
    });

    const open = () => emitCmd({ type: 'open-history', record: r });
    row.addEventListener('click', open);
    row.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        open();
      }
    });
    row.append(grade, info, right, del);
    frag.appendChild(row);
  }
  histListEl.appendChild(frag);
}

function renderHeader(): void {
  const loc = curLocale();
  const totalCount = catalog.length + state.customPieces.length;
  const stageTag = state.stageKind === '2d' ? '2D' : '3D';
  titleEl.textContent = pt('hallTitle', loc, { stage: stageTag });
  countBadgeEl.textContent = pt('countBadge', loc, { count: totalCount });

  orderBtnEl.textContent =
    state.playOrder === 'shuffle'
      ? pt('orderShuffle', loc)
      : state.playOrder === 'list'
        ? pt('orderList', loc)
        : pt('orderSingle', loc);
  orderBtnEl.title = pt('orderTitle', loc);

  const hasCustom = state.customPieces.length > 0;
  if (!hasCustom && isEditMode) {
    isEditMode = false;
  }
  editBtnEl.classList.toggle('hidden', !hasCustom);
  editBtnEl.classList.toggle('active', isEditMode);
  editBtnEl.textContent = isEditMode ? pt('done', loc) : pt('edit', loc);
  editBtnEl.title = isEditMode ? pt('doneTitle', loc) : pt('editTitle', loc);

  closeBtnEl.title = pt('closePanel', loc);
  renderNavTabs();
}

function triggerCopiedPromptState(kind: Exclude<CopiedPromptKind, null>): void {
  copiedPromptKind = kind;
  if (copiedResetTimer !== null) {
    window.clearTimeout(copiedResetTimer);
  }
  copiedResetTimer = window.setTimeout(() => {
    copiedResetTimer = null;
    copiedPromptKind = null;
    renderAiDrawer();
  }, 2400);
  renderAiDrawer();
}

function renderAiDrawer(): void {
  const loc = curLocale();
  const isAiTab = aiImportTab === 'ai';
  aiTabAiEl.textContent = pt('aiTabAi', loc);
  aiTabAiEl.classList.toggle('active', isAiTab);
  aiTabAiEl.setAttribute('aria-selected', isAiTab ? 'true' : 'false');

  aiTabFileEl.textContent = pt('aiTabFile', loc);
  aiTabFileEl.classList.toggle('active', !isAiTab);
  aiTabFileEl.setAttribute('aria-selected', !isAiTab ? 'true' : 'false');

  aiPaneAiEl.classList.toggle('hidden', !isAiTab);
  aiPaneFileEl.classList.toggle('hidden', isAiTab);

  step1LabelEl.textContent = pt('aiStep1Label', loc);
  step1MetaEl.textContent = pt('aiStep1Meta', loc);

  const promptCopied = copiedPromptKind === 'prompt';
  btnPromptEl.classList.toggle('copied', promptCopied);
  promptNameEl.textContent = pt('aiPromptName', loc);
  promptBadgeEl.innerHTML = promptCopied
    ? `${CHECK_ICON_SVG}<span>${pt('copied', loc)}</span>`
    : `${COPY_ICON_SVG}<span>${pt('copy', loc)}</span>`;
  promptSubEl.textContent = promptCopied
    ? pt('aiPromptSubCopied', loc)
    : pt('aiPromptSub', loc);

  const mcpCopied = copiedPromptKind === 'mcp';
  btnMcpEl.classList.toggle('copied', mcpCopied);
  mcpNameEl.textContent = pt('aiMcpName', loc);
  mcpBadgeEl.innerHTML = mcpCopied
    ? `${CHECK_ICON_SVG}<span>${pt('copied', loc)}</span>`
    : `${COPY_ICON_SVG}<span>${pt('copy', loc)}</span>`;
  mcpSubEl.textContent = mcpCopied
    ? pt('aiMcpSubCopied', loc)
    : pt('aiMcpSub', loc);

  step2LabelEl.textContent = pt('aiStep2Label', loc);
  step2MetaEl.textContent = pt('aiStep2Meta', loc);

  aiTextareaEl.classList.toggle('nudge', promptCopied);
  const nextPlaceholder = pt('aiTextareaPlaceholder', loc);
  if (aiTextareaEl.placeholder !== nextPlaceholder) {
    aiTextareaEl.placeholder = nextPlaceholder;
  }

  aiSubmitEl.textContent = pt('aiSubmitBtn', loc);

  fileTitleEl.textContent = pt('fileDropTitle', loc);
  fileSubEl.textContent = pt('fileDropSub', loc);
}

function renderModeRow(): void {
  const loc = curLocale();
  cardModeTitleEl.textContent = pt('cardModeTitle', loc);
  cardRhythmTitleEl.textContent = pt('cardRhythmTitle', loc);
  cardStageTitleEl.textContent = pt('cardStageTitle', loc);
  cardVolTitleEl.textContent = pt('cardVolTitle', loc);

  const modeMeta: Record<PianoPlayMode, { label: string; tip: string }> = {
    listen: {
      label: pt('modeListenLabel', loc),
      tip: pt('modeListenTip', loc),
    },
    seamless: {
      label: pt('modeSeamlessLabel', loc),
      tip: pt('modeSeamlessTip', loc),
    },
    duet: {
      label: pt('modeDuetLabel', loc),
      tip: pt('modeDuetTip', loc),
    },
    rhythm: {
      label: pt('modeRhythmLabel', loc),
      tip: pt('modeRhythmTip', loc),
    },
    free: {
      label: pt('modeFreeLabel', loc),
      tip: pt('modeFreeTip', loc),
    },
  };

  for (const btn of modeBtns) {
    const m = btn.dataset.mode as PianoPlayMode;
    const meta = modeMeta[m];
    if (!meta) continue;
    btn.textContent = meta.label;
    btn.title = meta.tip;
    const active = state.mode === m;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  }

  modeDescEl.textContent = modeMeta[state.mode]?.tip ?? '';
}

function renderRhythmRow(): void {
  const r = state.rhythm;
  const show = state.mode === 'rhythm' && r !== null;
  rhythmCardEl.classList.toggle('hidden', !show);
  if (!show || !r) return;

  const loc = curLocale();
  const laneMeta: Record<RhythmLaneCount, { label: string; tip: string }> = {
    4: { label: '4K', tip: pt('lane4kTip', loc) },
    2: { label: pt('lane2kChip', loc), tip: pt('lane2kTip', loc) },
    6: { label: '6K', tip: pt('lane6kTip', loc) },
  };

  for (const btn of laneBtns) {
    const lanes = Number(btn.dataset.lanes) as RhythmLaneCount;
    const meta = laneMeta[lanes];
    if (!meta) continue;
    btn.textContent = meta.label;
    btn.title = meta.tip;
    btn.classList.toggle('active', r.lanes === lanes);
  }

  if (r.lanes === 6) {
    rhythmKeymapBtnEl.classList.add('hidden');
  } else {
    rhythmKeymapBtnEl.classList.remove('hidden');
    rhythmKeymapBtnEl.textContent =
      loc === 'zh-CN' || loc === 'zh-TW'
        ? getKeymapLabel(r.keymap, loc)
        : shortKeymapChip(r.keymap);
    rhythmKeymapBtnEl.title = pt('kmSwitchTip', loc, { keymap: getKeymapLabel(r.keymap, loc) });
  }

  rhythmDiffBtnEl.textContent = getDifficultyLabel(r.difficulty, loc);
  rhythmDiffBtnEl.title = pt('diffTip', loc, { diff: getDifficultyLabel(r.difficulty, loc) });

  const curDurStr = formatDurationMMSS(r.durationSec);
  const fullDurStr = formatDurationMMSS(r.fullDurationSec);
  rhythmClipBtnEl.classList.toggle('active', r.clipMode === 'full');
  rhythmClipBtnEl.textContent =
    r.clipMode === 'highlight' ? pt('clipHighlight', loc) : pt('clipFull', loc);
  rhythmClipBtnEl.title =
    r.clipMode === 'highlight'
      ? pt('clipHighlightTip', loc, { cur: curDurStr, full: fullDurStr })
      : pt('clipFullTip', loc, { full: fullDurStr });

  rhythmAssistBtnEl.classList.toggle('active', r.assistOn);
  rhythmAssistBtnEl.textContent = pt('assistLabel', loc);
}

function renderStageRow(): void {
  const loc = curLocale();
  const is3d = state.stageKind === '3d';

  camBtnEl.classList.toggle('hidden', !is3d);
  orbitBtnEl.classList.toggle('hidden', !is3d);
  if (is3d) {
    let camLabel: string;
    if (state.camera === 'front') {
      camLabel = pt('camFront', loc);
    } else if (state.camera === 'back') {
      camLabel = pt('camTop', loc);
    } else if (
      state.camera === 'rhythm' ||
      state.camera === 'rhythm-scroll' ||
      state.camera === 'rhythm-mobile'
    ) {
      camLabel = pt('camRhythm', loc);
    } else {
      camLabel = pt('camHall', loc);
    }
    camBtnEl.textContent = camLabel;

    orbitBtnEl.textContent = state.freeOrbit ? pt('orbitOn', loc) : pt('orbitOff', loc);
    orbitBtnEl.classList.toggle('active', state.freeOrbit);
    orbitBtnEl.title = pt('orbitTip', loc);
  }

  const hideAttire = state.breedId === 'dafeiyu';
  attireBtnEl.classList.toggle('hidden', hideAttire);
  if (!hideAttire) {
    attireBtnEl.textContent =
      state.attire === 'white-tux'
        ? pt('attireWhiteTux', loc)
        : state.attire === 'chopin-cravat'
          ? pt('attireCravat', loc)
          : state.attire === 'none'
            ? pt('attireNone', loc)
            : pt('attireWhiteTie', loc);
  }

  finishBtnEl.textContent =
    state.finish === 'walnut' ? pt('finishWalnut', loc) : pt('finishEbony', loc);

  volWrapEl.title = pt('volTitle', loc);
  if (footVolSliderEl.parentElement) {
    footVolSliderEl.parentElement.title = pt('volTitle', loc);
  }

  const pct = Math.max(10, Math.min(140, Math.round(state.pianoVol * 100)));
  if (
    !isVolDragging &&
    document.activeElement !== volSliderEl &&
    document.activeElement !== footVolSliderEl
  ) {
    volSliderEl.value = String(pct);
    footVolSliderEl.value = String(pct);
    volPctEl.textContent = `${pct}%`;
  }
}

function renderFooter(): void {
  const loc = curLocale();
  const custom = state.customPieces.find((c) => c.key === state.pieceKey);
  const builtin = catalog.find((e) => e.id === state.pieceKey);
  nowTitleEl.textContent =
    custom?.title ||
    (builtin ? getLocalizedPieceTitle(builtin.id, builtin.title, loc) : '—');
  nowBtnEl.title = pt('nowPlayingTip', loc, { title: nowTitleEl.textContent });

  const isListen = state.mode === 'listen';
  const isRhythm = state.mode === 'rhythm';
  const isTyping = !isListen && !isRhythm;
  footModeBtnEl.classList.toggle('is-typing', isTyping);
  footModeBtnEl.classList.toggle('is-rhythm', isRhythm);
  if (isListen) {
    footModeBtnEl.textContent = `🎧 ${pt('modeListenShort', loc)}`;
    footModeBtnEl.title = pt('modeListenFootTip', loc);
  } else if (isRhythm) {
    footModeBtnEl.textContent = `🎮 ${pt('modeRhythmShort', loc)}`;
    footModeBtnEl.title = pt('modeRhythmFootTip', loc);
  } else if (state.mode === 'duet') {
    footModeBtnEl.textContent = `🎵 ${pt('modeDuetShort', loc)}`;
    footModeBtnEl.title = pt('modeDuetFootTip', loc);
  } else if (state.mode === 'free') {
    footModeBtnEl.textContent = `🎹 ${pt('modeFreeShort', loc)}`;
    footModeBtnEl.title = pt('modeFreeFootTip', loc);
  } else {
    footModeBtnEl.textContent = `⌨️ ${pt('modeSeamlessShort', loc)}`;
    footModeBtnEl.title = pt('modeSeamlessFootTip', loc);
  }
}

function renderCategories(): void {
  const loc = curLocale();
  const customCount = state.customPieces.length;
  if (activeCategory === 'custom' && customCount === 0) {
    activeCategory = 'all';
  }

  const sig = `${loc}|${activeCategory}|${customCount}`;
  if (sig === lastCatRenderSig) return;
  lastCatRenderSig = sig;

  const cats: Array<{ id: CatalogCategoryFilter; label: string }> = [
    { id: 'all', label: getLocalizedCategoryLabel('all', loc) },
    { id: 'classical', label: getLocalizedCategoryLabel('classical', loc) },
    { id: 'jay', label: getLocalizedCategoryLabel('jay', loc) },
    { id: 'beyond', label: getLocalizedCategoryLabel('beyond', loc) },
    { id: 'douyin', label: getLocalizedCategoryLabel('douyin', loc) },
    { id: 'cpop', label: getLocalizedCategoryLabel('cpop', loc) },
    { id: 'anime', label: getLocalizedCategoryLabel('anime', loc) },
    { id: 'virtuoso', label: getLocalizedCategoryLabel('virtuoso', loc) },
  ];
  if (customCount > 0) {
    cats.push({
      id: 'custom',
      label: getLocalizedCategoryLabel('custom', loc, customCount),
    });
  }

  catRowEl.innerHTML = '';
  for (const c of cats) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'kc-pm-cat-pill' + (activeCategory === c.id ? ' active' : '');
    btn.textContent = c.label;
    btn.addEventListener('click', () => {
      if (activeCategory === c.id) return;
      activeCategory = c.id;
      renderCategories();
      renderPieceGrid(true);
    });
    catRowEl.appendChild(btn);
  }
}

function syncSearchPlaceholder(): void {
  const loc = curLocale();
  const totalCount = catalog.length + state.customPieces.length;
  const nextPh = pt('searchPlaceholderCount', loc, { count: totalCount });
  if (searchInputEl.placeholder !== nextPh) {
    searchInputEl.placeholder = nextPh;
  }
  searchClearEl.title = pt('clearSearch', loc);
  searchClearEl.setAttribute('aria-label', pt('clearSearch', loc));
  searchClearEl.classList.toggle('hidden', searchQuery.length === 0);
}

function syncSelectedPieceHighlight(): void {
  const items = gridEl.querySelectorAll<HTMLElement>('.kc-pm-piece-item');
  let idx = 0;
  for (const row of items) {
    idx += 1;
    const isSel = row.dataset.key === state.pieceKey;
    row.classList.toggle('selected', isSel);
    const idxEl = row.querySelector<HTMLSpanElement>('.kc-pm-track-idx');
    if (idxEl) {
      if (isSel) {
        if (!idxEl.querySelector('.kc-pm-eq')) idxEl.innerHTML = EQ_HTML;
      } else {
        idxEl.textContent = idx < 10 ? `0${idx}` : String(idx);
      }
    }
  }
}

function scrollSelectedTrackIntoView(smooth = true): void {
  const sel = gridEl.querySelector<HTMLElement>('.kc-pm-piece-item.selected');
  if (sel) {
    sel.scrollIntoView({ block: 'center', behavior: smooth ? 'smooth' : 'auto' });
  }
}

function renderPieceGrid(resetScroll = false): void {
  const loc = curLocale();
  const q = searchQuery.trim().toLowerCase();
  const customSig = customPiecesSignature(state.customPieces);
  const gridSig = `${loc}|${activeCategory}|${isEditMode ? 1 : 0}|${q}|${customSig}`;

  if (gridSig === lastGridRenderSig) {
    syncSelectedPieceHighlight();
    return;
  }

  const prevScrollTop = resetScroll ? 0 : gridEl.scrollTop;
  lastGridRenderSig = gridSig;

  const items: Array<{
    key: string;
    title: string;
    sub: string;
    haystack: string;
    cat: BuiltinPieceEntry['category'] | 'custom';
    isCustom?: boolean;
    isMcp?: boolean;
  }> = [];

  if (activeCategory === 'all' || activeCategory === 'custom') {
    for (const c of state.customPieces) {
      const sub = c.sub || 'MIDI';
      items.push({
        key: c.key,
        title: c.title,
        sub,
        haystack: `${c.title} ${sub}`.toLowerCase(),
        cat: 'custom',
        isCustom: true,
        isMcp: Boolean(c.isMcp),
      });
    }
  }
  if (activeCategory !== 'custom') {
    for (const e of catalog) {
      if (activeCategory !== 'all' && e.category !== activeCategory) continue;
      items.push({
        key: e.id,
        title: getLocalizedPieceTitle(e.id, e.title, loc),
        sub: getLocalizedPieceComposer(e.id, e.composer, loc),
        haystack: getPieceSearchHaystack(e.id, e.title, e.composer, loc),
        cat: e.category,
      });
    }
  }

  const filtered = q
    ? items.filter((it) => it.haystack.includes(q))
    : items;

  gridEl.innerHTML = '';

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'kc-pm-empty';
    empty.textContent = pt('noMatchingPiecesHint', loc);
    gridEl.appendChild(empty);
    return;
  }

  const showCatTag = activeCategory === 'all';
  const frag = document.createDocumentFragment();
  for (let i = 0; i < filtered.length; i++) {
    const it = filtered[i];
    const isSel = state.pieceKey === it.key;
    const row = document.createElement('div');
    row.className = 'kc-pm-piece-item' + (isSel ? ' selected' : '');
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    row.dataset.key = it.key;
    row.title = `${it.title} · ${it.sub}`;

    const idxEl = document.createElement('span');
    idxEl.className = 'kc-pm-track-idx';
    if (isSel) {
      idxEl.innerHTML = EQ_HTML;
    } else {
      const n = i + 1;
      idxEl.textContent = n < 10 ? `0${n}` : String(n);
    }

    const infoEl = document.createElement('span');
    infoEl.className = 'kc-pm-track-info';

    const nameEl = document.createElement('span');
    nameEl.className = 'kc-pm-piece-name';
    nameEl.textContent =
      (it.isMcp ? '🤖 ' : it.isCustom ? '🎼 ' : '') + it.title;

    const subEl = document.createElement('span');
    subEl.className = 'kc-pm-piece-sub';
    subEl.textContent = it.sub;

    infoEl.append(nameEl, subEl);
    row.append(idxEl, infoEl);

    if (isEditMode && it.isCustom) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'kc-pm-del-btn';
      delBtn.textContent = pt('del', loc);
      delBtn.title = pt('delTitle', loc, { title: it.title });
      delBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        state = {
          ...state,
          customPieces: state.customPieces.filter((c) => c.key !== it.key),
        };
        if (state.customPieces.length === 0) {
          isEditMode = false;
          if (activeCategory === 'custom') activeCategory = 'all';
        }
        renderHeader();
        renderCategories();
        syncSearchPlaceholder();
        renderPieceGrid(false);
        emitCmd({ type: 'delete-custom-piece', key: it.key });
      });
      row.appendChild(delBtn);
    } else if (showCatTag) {
      const catTag = document.createElement('span');
      catTag.className = 'kc-pm-track-cat';
      catTag.textContent = categoryShortLabel(it.cat, loc);
      row.appendChild(catTag);
    }

    const selectRow = () => {
      state = { ...state, pieceKey: it.key };
      syncSelectedPieceHighlight();
      renderFooter();
      emitCmd({ type: 'select-piece', key: it.key });
    };
    row.addEventListener('click', selectRow);
    row.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        selectRow();
      }
    });
    frag.appendChild(row);
  }
  gridEl.appendChild(frag);
  gridEl.scrollTop = prevScrollTop;

  if (!hasAutoScrolledInitialTrack && hasReceivedState && !resetScroll) {
    hasAutoScrolledInitialTrack = true;
    requestAnimationFrame(() => scrollSelectedTrackIntoView(false));
  }
}

function renderAll(): void {
  renderHeader();
  renderHint();
  renderAiDrawer();
  renderModeRow();
  renderRhythmRow();
  renderStageRow();
  renderCategories();
  syncSearchPlaceholder();
  renderPieceGrid(false);
  renderFooter();
  if (activeMainTab === 'history') renderHistory();
}

function applyIncomingState(payload: PianoPanelStatePayload): void {
  hasReceivedState = true;
  const nextCustomSig = customPiecesSignature(payload.customPieces || []);
  const remoteHintChanged =
    payload.importHint !== lastRemoteHintText ||
    payload.importHintIsErr !== lastRemoteHintIsErr;

  if (remoteHintChanged && payload.importHint) {
    localHintText = '';
    localHintIsErr = false;
  }
  lastRemoteHintText = payload.importHint || '';
  lastRemoteHintIsErr = Boolean(payload.importHintIsErr);

  if (pendingPasteImport) {
    const succeeded =
      !payload.importHintIsErr &&
      (nextCustomSig !== pendingPrevCustomSig ||
        payload.pieceKey !== pendingPrevPieceKey ||
        (remoteHintChanged && payload.importHint.startsWith('✓')));
    const failed = Boolean(payload.importHintIsErr);
    if (succeeded) {
      pendingPasteImport = false;
      aiTextareaEl.value = '';
      if ((payload.customPieces || []).length > 0) {
        activeCategory = 'custom';
      }
      activeMainTab = 'songs';
    } else if (failed) {
      pendingPasteImport = false;
    }
  }

  if (pendingFileImport) {
    const succeeded =
      !payload.importHintIsErr &&
      (nextCustomSig !== pendingPrevCustomSig ||
        payload.pieceKey !== pendingPrevPieceKey ||
        (remoteHintChanged && payload.importHint.startsWith('✓')));
    const failed = Boolean(payload.importHintIsErr);
    if (succeeded) {
      pendingFileImport = false;
      if ((payload.customPieces || []).length > 0) {
        activeCategory = 'custom';
      }
      activeMainTab = 'songs';
    } else if (failed) {
      pendingFileImport = false;
    }
  }

  state = {
    ...payload,
    customPieces: Array.isArray(payload.customPieces) ? payload.customPieces : [],
    importHint: payload.importHint || '',
    importHintIsErr: Boolean(payload.importHintIsErr),
  };

  const resolvedLoc = setPianoRuntimeLocale(state.locale);
  document.documentElement.lang = resolvedLoc;
  document.documentElement.dir = pianoLocaleDirection(resolvedLoc);

  renderAll();
}

function flushVolumeEmit(): void {
  if (volEmitTimer !== null) {
    window.clearTimeout(volEmitTimer);
    volEmitTimer = null;
  }
  if (pendingVolValue !== null) {
    const vol = pendingVolValue;
    pendingVolValue = null;
    emitCmd({ type: 'set-volume', volume: vol });
  }
}

function scheduleVolumeEmit(vol: number): void {
  pendingVolValue = vol;
  if (volEmitTimer !== null) return;
  volEmitTimer = window.setTimeout(() => {
    volEmitTimer = null;
    if (pendingVolValue !== null) {
      const nextVol = pendingVolValue;
      pendingVolValue = null;
      emitCmd({ type: 'set-volume', volume: nextVol });
    }
  }, 45);
}

function syncVolumeFromInput(pct: number, commit: boolean): void {
  const clampedPct = Math.max(10, Math.min(140, Math.round(pct)));
  const vol = clampedPct / 100;
  state = { ...state, pianoVol: vol };
  volSliderEl.value = String(clampedPct);
  footVolSliderEl.value = String(clampedPct);
  volPctEl.textContent = `${clampedPct}%`;
  if (commit) {
    pendingVolValue = vol;
    flushVolumeEmit();
  } else {
    scheduleVolumeEmit(vol);
  }
}

function bindEvents(): void {
  // Draggable header bar (ignore clicks on tabs/buttons)
  headEl.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, select, label')) return;
    ev.preventDefault();
    if (isTauriRuntime) {
      void getCurrentWindow().startDragging().catch(() => {});
    }
  });

  // Main 3-tab switcher
  navSongsEl.addEventListener('click', () => setMainTab('songs'));
  navAiEl.addEventListener('click', () => setMainTab('ai'));
  navStageEl.addEventListener('click', () => setMainTab('stage'));
  navHistoryEl.addEventListener('click', () => setMainTab('history'));
  histClearEl.addEventListener('click', () => {
    if (!historyRecords.length) return;
    if (Date.now() < historyClearConfirmUntil) {
      historyClearConfirmUntil = 0;
      historyRecords = [];
      renderHistory();
      void clearPianoHistory().then(() => loadHistory());
      return;
    }
    historyClearConfirmUntil = Date.now() + 3000;
    renderHistory();
    window.setTimeout(() => {
      if (activeMainTab === 'history') renderHistory();
    }, 3100);
  });

  aiGuideMainEl?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    dismissAiGuide();
    setMainTab('ai');
  });
  aiGuideCloseEl?.addEventListener('click', (ev) => {
    ev.stopPropagation();
    dismissAiGuide();
  });
  window.addEventListener('resize', () => positionAiGuideBubble());

  closeBtnEl.addEventListener('click', () => closePanel());

  // Song tab controls
  orderBtnEl.addEventListener('click', () => {
    emitCmd({ type: 'cycle-play-order' });
  });

  editBtnEl.addEventListener('click', () => {
    if (state.customPieces.length === 0) return;
    isEditMode = !isEditMode;
    if (isEditMode) {
      activeCategory = 'custom';
      if (searchQuery) {
        searchQuery = '';
        searchInputEl.value = '';
        syncSearchPlaceholder();
      }
    }
    renderHeader();
    renderCategories();
    renderPieceGrid(true);
  });

  // Smooth horizontal wheel scroll on the single-line category strip
  catRowEl.addEventListener(
    'wheel',
    (ev) => {
      if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX)) {
        ev.preventDefault();
        catRowEl.scrollLeft += ev.deltaY;
      }
    },
    { passive: false },
  );

  searchInputEl.addEventListener('input', () => {
    searchQuery = searchInputEl.value;
    syncSearchPlaceholder();
    renderPieceGrid(true);
  });

  searchClearEl.addEventListener('click', () => {
    searchQuery = '';
    searchInputEl.value = '';
    syncSearchPlaceholder();
    renderPieceGrid(true);
    searchInputEl.focus();
  });

  // Bottom footer controls: locate now-playing + quick mode switch
  nowBtnEl.addEventListener('click', () => {
    if (activeMainTab !== 'songs') {
      setMainTab('songs');
    }
    if (searchQuery) {
      searchQuery = '';
      searchInputEl.value = '';
      syncSearchPlaceholder();
    }
    if (activeCategory !== 'all') {
      activeCategory = 'all';
      renderCategories();
    }
    renderPieceGrid(false);
    requestAnimationFrame(() => scrollSelectedTrackIntoView(true));
  });

  footModeBtnEl.addEventListener('click', () => {
    const nextMode: PianoPlayMode = state.mode === 'listen' ? 'seamless' : 'listen';
    state = { ...state, mode: nextMode };
    renderModeRow();
    renderRhythmRow();
    renderFooter();
    emitCmd({ type: 'set-mode', mode: nextMode });
  });

  // AI Teach / Import Tab
  aiTabAiEl.addEventListener('click', () => {
    if (aiImportTab === 'ai') return;
    aiImportTab = 'ai';
    renderAiDrawer();
  });

  aiTabFileEl.addEventListener('click', () => {
    if (aiImportTab === 'file') return;
    aiImportTab = 'file';
    renderAiDrawer();
  });

  const processLocalScoreFile = (file: File) => {
    void (async () => {
      try {
        const lower = file.name.toLowerCase();
        const isMidi = lower.endsWith('.mid') || lower.endsWith('.midi');
        let data: string;
        if (isMidi) {
          const buf = await file.arrayBuffer();
          data = arrayBufferToBase64(buf);
        } else {
          data = await file.text();
        }
        pendingFileImport = true;
        pendingPrevCustomSig = customPiecesSignature(state.customPieces);
        pendingPrevPieceKey = state.pieceKey;
        localHintText = '';
        localHintIsErr = false;
        emitCmd({
          type: 'import-file',
          name: file.name,
          kind: isMidi ? 'midi' : 'json',
          data,
        });
      } catch (err) {
        setLocalHint(
          err instanceof Error ? err.message : String(err),
          true,
        );
      }
    })();
  };

  btnFileEl.addEventListener('click', () => fileInputEl.click());
  btnFileEl.addEventListener('dragenter', (ev) => {
    ev.preventDefault();
    btnFileEl.classList.add('drag-over');
  });
  btnFileEl.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    btnFileEl.classList.add('drag-over');
  });
  btnFileEl.addEventListener('dragleave', (ev) => {
    if (ev.target === btnFileEl) btnFileEl.classList.remove('drag-over');
  });
  btnFileEl.addEventListener('drop', (ev) => {
    ev.preventDefault();
    btnFileEl.classList.remove('drag-over');
    const file = ev.dataTransfer?.files?.[0];
    if (file) processLocalScoreFile(file);
  });

  fileInputEl.addEventListener('change', () => {
    const file = fileInputEl.files?.[0];
    fileInputEl.value = '';
    if (!file) return;
    processLocalScoreFile(file);
  });

  btnMcpEl.addEventListener('click', () => {
    const loc = curLocale();
    void copyTextToClipboard(getAgentAutoteachPrompt(loc)).then((ok) => {
      if (ok) {
        localHintText = '';
        localHintIsErr = false;
        renderHint();
        triggerCopiedPromptState('mcp');
      } else {
        setLocalHint(pt('copyFailed', loc), true);
      }
    });
  });

  btnPromptEl.addEventListener('click', () => {
    const loc = curLocale();
    void copyTextToClipboard(getAiComposerPrompt(loc)).then((ok) => {
      if (ok) {
        localHintText = '';
        localHintIsErr = false;
        renderHint();
        triggerCopiedPromptState('prompt');
      } else {
        setLocalHint(pt('copyFailed', loc), true);
      }
    });
  });

  aiSubmitEl.addEventListener('click', () => {
    const rawText = aiTextareaEl.value.trim();
    if (!rawText) {
      setLocalHint(pt('aiPasteFirstErr', curLocale()), true);
      aiTextareaEl.focus();
      return;
    }
    pendingPasteImport = true;
    pendingPrevCustomSig = customPiecesSignature(state.customPieces);
    pendingPrevPieceKey = state.pieceKey;
    localHintText = '';
    localHintIsErr = false;
    emitCmd({ type: 'import-pasted-json', rawText });
  });

  // Stage & Play Mode controls
  for (const btn of modeBtns) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as PianoPlayMode;
      if (!mode) return;
      state = { ...state, mode };
      renderModeRow();
      renderRhythmRow();
      renderFooter();
      emitCmd({ type: 'set-mode', mode });
    });
  }

  for (const btn of laneBtns) {
    btn.addEventListener('click', () => {
      const lanes = Number(btn.dataset.lanes) as RhythmLaneCount;
      emitCmd({ type: 'rhythm-set-lanes', lanes });
    });
  }
  rhythmKeymapBtnEl.addEventListener('click', () => emitCmd({ type: 'rhythm-toggle-keymap' }));
  rhythmDiffBtnEl.addEventListener('click', () => emitCmd({ type: 'rhythm-cycle-difficulty' }));
  rhythmClipBtnEl.addEventListener('click', () => emitCmd({ type: 'rhythm-toggle-clip' }));
  rhythmAssistBtnEl.addEventListener('click', () => emitCmd({ type: 'rhythm-toggle-assist' }));

  camBtnEl.addEventListener('click', () => emitCmd({ type: 'cycle-camera' }));
  orbitBtnEl.addEventListener('click', () => emitCmd({ type: 'toggle-free-orbit' }));
  attireBtnEl.addEventListener('click', () => emitCmd({ type: 'cycle-attire' }));
  finishBtnEl.addEventListener('click', () => emitCmd({ type: 'toggle-finish' }));

  // Bind BOTH volume sliders (Stage tab + pinned mini-footer)
  const bindVolumeSlider = (slider: HTMLInputElement) => {
    slider.addEventListener('pointerdown', () => {
      isVolDragging = true;
    });
    slider.addEventListener('mousedown', () => {
      isVolDragging = true;
    });
    slider.addEventListener('blur', () => {
      if (!isVolDragging) return;
      isVolDragging = false;
      flushVolumeEmit();
    });
    slider.addEventListener('input', () => syncVolumeFromInput(Number(slider.value), false));
    slider.addEventListener('change', () => syncVolumeFromInput(Number(slider.value), true));
  };
  bindVolumeSlider(volSliderEl);
  bindVolumeSlider(footVolSliderEl);

  const endVolDrag = () => {
    if (!isVolDragging) return;
    isVolDragging = false;
    flushVolumeEmit();
  };
  window.addEventListener('pointerup', endVolDrag);
  window.addEventListener('mouseup', endVolDrag);

  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !ev.isComposing) {
      ev.preventDefault();
      closePanel();
    }
  });

  window.addEventListener('contextmenu', (ev) => {
    const target = ev.target as HTMLElement | null;
    if (target?.closest('input[type="search"], input[type="text"], textarea')) {
      return;
    }
    ev.preventDefault();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      hasAutoScrolledInitialTrack = false;
      syncAiGuideBubble();
      if (isTauriRuntime) {
        void emit(PIANO_PANEL_READY_EVENT).catch(() => {});
      }
    }
  });

  window.addEventListener('focus', () => {
    syncAiGuideBubble();
    if (isTauriRuntime) {
      void emit(PIANO_PANEL_READY_EVENT).catch(() => {});
    }
  });
}

async function init(): Promise<void> {
  bindEvents();
  renderAll();

  if (!isTauriRuntime) return;

  const [win7Ulw] = await Promise.all([
    invoke<boolean>('is_win7_ulw_mode').catch(() => false),
    listen<PianoPanelStatePayload>(PIANO_PANEL_STATE_EVENT, (ev) => {
      if (ev.payload && typeof ev.payload === 'object') {
        applyIncomingState(ev.payload);
      }
    }),
    listen(PIANO_PANEL_CLOSED_EVENT, () => {
      isEditMode = false;
      isVolDragging = false;
      flushVolumeEmit();
    }),
    listen(PIANO_HISTORY_CHANGED_EVENT, () => {
      if (activeMainTab === 'history') void loadHistory();
    }),
  ]);

  if (win7Ulw) {
    document.documentElement.classList.add('win7-ulw-mode');
  }

  const requestState = () => {
    if (isTauriRuntime) {
      void emit(PIANO_PANEL_READY_EVENT).catch(() => {});
    }
  };
  requestState();
  for (const delayMs of [150, 450, 950, 1800]) {
    window.setTimeout(() => {
      if (!hasReceivedState) {
        requestState();
      }
    }, delayMs);
  }
}

void init();
