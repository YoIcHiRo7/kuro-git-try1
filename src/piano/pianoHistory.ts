// =============================================================================
// KuroCat Piano — Local Rhythm-mode play history ("历史战绩")
// Thin typed wrapper around the Rust `piano_history_*` commands + shared helpers
// used by both the pet window (result card / poster) and the Piano Hall panel.
// Lightweight: only text stats are stored (no screenshots / posters); the HD poster
// is rendered on demand and written to disk only when the user taps Save.
// =============================================================================

import type { PianoRhythmSnapshot, RhythmDifficulty, RhythmKeymap, RhythmLaneCount } from './pianoRhythm';
import { formatPianoHistoryTime } from './pianoUiI18n';

export const PIANO_HISTORY_CHANGED_EVENT = 'kuro-piano-history-changed';

export interface PianoHistoryRecord {
  id: string;
  playedAt: number;
  pieceKey: string;
  pieceTitle: string;
  composer: string;
  grade: string;
  accuracy: number;
  score: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  totalNotes: number;
  laneCount: number;
  keymap: string;
  difficulty: string;
  isClipped: boolean;
  assistOn: boolean;
  fullCombo: boolean;
  stageKind: string;
  breedLabel: string;
  /** `false` = abandoned midway (switched song / restarted / left Rhythm mode). */
  finished: boolean;
  /** Song progress reached in [0, 1]. */
  progress: number;
  hasShot: boolean;
  /** Personal best (by score) for this song + lanes + difficulty. */
  isBest: boolean;
}

export interface PianoHistoryAddResult {
  record: PianoHistoryRecord;
  prevBestScore: number | null;
  isNewBest: boolean;
  total: number;
}

const LOCAL_HISTORY_KEY = 'kurocat_piano_history_v1';
const LOCAL_HISTORY_MAX = 300;
let localSeq = 0;

function hasTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function hasLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.localStorage);
  } catch {
    return false;
  }
}

export function isPianoHistoryAvailable(): boolean {
  return hasTauriRuntime() || hasLocalStorage();
}

function emitLocalHistoryChanged(total: number): void {
  try {
    window.dispatchEvent(new CustomEvent(PIANO_HISTORY_CHANGED_EVENT, { detail: total }));
  } catch {
    // ignore event errors
  }
}

function markLocalBests(records: PianoHistoryRecord[]): PianoHistoryRecord[] {
  const bestIdx = new Map<string, number>();
  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (r.finished === false) continue;
    const k = `${r.pieceKey}|${r.laneCount}|${r.difficulty}`;
    const prevIdx = bestIdx.get(k);
    if (prevIdx === undefined) {
      bestIdx.set(k, i);
    } else {
      const prev = records[prevIdx];
      if (r.score > prev.score || (r.score === prev.score && r.accuracy > prev.accuracy)) {
        bestIdx.set(k, i);
      }
    }
  }
  const bestSet = new Set(bestIdx.values());
  return records.map((r, i) => ({ ...r, isBest: bestSet.has(i) }));
}

function loadLocalHistoryRaw(): PianoHistoryRecord[] {
  try {
    const raw = window.localStorage.getItem(LOCAL_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as PianoHistoryRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalHistoryRaw(records: PianoHistoryRecord[]): void {
  try {
    window.localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(records.slice(0, LOCAL_HISTORY_MAX)));
  } catch {
    // ignore storage quota errors
  }
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export async function listPianoHistory(): Promise<PianoHistoryRecord[]> {
  if (hasTauriRuntime()) {
    try {
      const list = await call<PianoHistoryRecord[]>('piano_history_list');
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }
  return markLocalBests(loadLocalHistoryRaw());
}

export async function addPianoHistory(
  record: Omit<PianoHistoryRecord, 'id' | 'hasShot' | 'isBest'>,
): Promise<PianoHistoryAddResult | null> {
  if (hasTauriRuntime()) {
    try {
      return await call<PianoHistoryAddResult>('piano_history_add', {
        record: { ...record, id: '', hasShot: false, isBest: false },
      });
    } catch {
      return null;
    }
  }
  const existing = loadLocalHistoryRaw();
  const now = Date.now();
  localSeq = (localSeq + 1) % 1000;
  const sanitized: PianoHistoryRecord = {
    ...record,
    id: `${now}-${localSeq}`,
    playedAt: record.playedAt || now,
    accuracy: Number.isFinite(record.accuracy) ? Math.max(0, Math.min(100, record.accuracy)) : 0,
    score: Number.isFinite(record.score) ? Math.max(0, Math.round(record.score)) : 0,
    laneCount: record.laneCount === 2 || record.laneCount === 6 ? record.laneCount : 4,
    finished: record.finished !== false,
    progress: record.finished !== false ? 1 : Math.max(0, Math.min(1, Number(record.progress) || 0)),
    hasShot: false,
    isBest: false,
  };
  let prevBestScore: number | null = null;
  for (const r of existing) {
    if (
      r.finished !== false &&
      r.pieceKey === sanitized.pieceKey &&
      r.laneCount === sanitized.laneCount &&
      r.difficulty === sanitized.difficulty
    ) {
      prevBestScore = prevBestScore === null ? r.score : Math.max(prevBestScore, r.score);
    }
  }
  const isNewBest = sanitized.finished && prevBestScore !== null && sanitized.score > prevBestScore;
  const nextRaw = [sanitized, ...existing].slice(0, LOCAL_HISTORY_MAX);
  saveLocalHistoryRaw(nextRaw);
  const marked = markLocalBests(nextRaw);
  emitLocalHistoryChanged(marked.length);
  return {
    record: marked[0] ?? sanitized,
    prevBestScore,
    isNewBest,
    total: marked.length,
  };
}

export async function deletePianoHistory(id: string): Promise<boolean> {
  if (hasTauriRuntime()) {
    try {
      await call<number>('piano_history_delete', { id });
      return true;
    } catch {
      return false;
    }
  }
  const next = loadLocalHistoryRaw().filter((r) => r.id !== id);
  saveLocalHistoryRaw(next);
  emitLocalHistoryChanged(next.length);
  return true;
}

export async function clearPianoHistory(): Promise<boolean> {
  if (hasTauriRuntime()) {
    try {
      await call<void>('piano_history_clear');
      return true;
    } catch {
      return false;
    }
  }
  saveLocalHistoryRaw([]);
  emitLocalHistoryChanged(0);
  return true;
}

function asLaneCount(n: number): RhythmLaneCount {
  return n === 2 || n === 6 ? n : 4;
}

function asDifficulty(d: string): RhythmDifficulty {
  return d === 'halfbeat' || d === 'normal' || d === 'master' ? d : 'easy';
}

function asKeymap(k: string): RhythmKeymap {
  return k === 'qwer' || k === 'wasd' ? k : 'dfjk';
}

/** Rebuilds a finished-result snapshot from a stored record so the result card can be re-shown. */
export function historyRecordToSnapshot(r: PianoHistoryRecord): PianoRhythmSnapshot {
  const judged = r.perfect + r.great + r.good + r.miss;
  return {
    active: false,
    paused: false,
    finished: true,
    laneCount: asLaneCount(r.laneCount),
    keymap: asKeymap(r.keymap),
    difficulty: asDifficulty(r.difficulty),
    clipMode: r.isClipped ? 'highlight' : 'full',
    isClipped: r.isClipped,
    fullDurationSec: 0,
    speedMult: 1,
    catAssist: r.assistOn,
    assistOn: r.assistOn,
    score: r.score,
    combo: 0,
    maxCombo: r.maxCombo,
    perfect: r.perfect,
    great: r.great,
    good: r.good,
    miss: r.miss,
    totalNotes: r.totalNotes || judged,
    judgedNotes: judged,
    accuracy: r.accuracy,
    grade: (['S+', 'S', 'A', 'B', 'C'].includes(r.grade) ? r.grade : 'C') as PianoRhythmSnapshot['grade'],
    fullCombo: r.fullCombo,
    progress: r.finished === false ? r.progress : 1,
    songTime: 0,
    durationSec: 0,
    pieceTitle: r.pieceTitle,
    composer: r.composer,
  };
}

export function formatHistoryTime(ms: number, localeOrZh: string | boolean): string {
  const loc = typeof localeOrZh === 'string' ? localeOrZh : localeOrZh ? 'zh-CN' : 'en-US';
  return formatPianoHistoryTime(ms, loc);
}
