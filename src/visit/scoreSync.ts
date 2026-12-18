import type { ClassicalPieceId, ScoreNote, ScoreStep } from '../piano/pianoAudio';
import type { ImportedPianoPiece } from '../piano/pianoImport';

const MAX_CHUNK_CHARS = 10_500;
const MAX_CHUNKS = 36; // Up to ~360 KB packed JSON (~20,000+ notes), safely bounded in RAM

type PackedNote = [
  number, // midi
  0 | 1, // 0 = L, 1 = R
  number, // vel * 100
  number, // durBeats * 100 (0 if omitted)
  number, // durSec * 1000 (0 if omitted)
];

type PackedStep = [
  number, // beats * 1000
  number, // stepSec * 1000 (0 if omitted)
  PackedNote[],
  number[], // harmonyMidis
  0 | 1, // phraseEnd
];

interface PackedCustomPiece {
  v: 1;
  cid: string;
  title: string;
  composer: string;
  bpm: number;
  ts: '3/4' | '4/4' | '3/8';
  ks: string;
  sk: 'midi' | 'json' | 'v2';
  steps: PackedStep[];
}

export function encodeCustomPieceForRelay(piece: ImportedPianoPiece): string {
  const packedSteps: PackedStep[] = piece.steps.slice(0, 8000).map((st) => [
    Math.round((st.beats || 0.5) * 1000),
    st.stepSec !== undefined ? Math.round(st.stepSec * 1000) : 0,
    st.notes.map((n): PackedNote => [
      Math.round(n.midi),
      n.hand === 'R' ? 1 : 0,
      Math.round((n.vel ?? 0.78) * 100),
      n.durBeats !== undefined ? Math.round(n.durBeats * 100) : 0,
      n.durSec !== undefined ? Math.round(n.durSec * 1000) : 0,
    ]),
    Array.isArray(st.harmonyMidis) ? st.harmonyMidis.slice(0, 6).map((m) => Math.round(m)) : [],
    st.phraseEnd ? 1 : 0,
  ]);
  const payload: PackedCustomPiece = {
    v: 1,
    cid: piece.customId,
    title: piece.title.slice(0, 48),
    composer: (piece.composer || '好友自建').slice(0, 32),
    bpm: Math.max(30, Math.min(280, Math.round(piece.tempoBpm || 108))),
    ts: piece.timeSig === '3/4' || piece.timeSig === '3/8' ? piece.timeSig : '4/4',
    ks: (piece.keySignature || 'C Major').slice(0, 24),
    sk: piece.sourceKind === 'midi' || piece.sourceKind === 'v2' ? piece.sourceKind : 'json',
    steps: packedSteps,
  };
  return JSON.stringify(payload);
}

export function decodeCustomPieceFromRelay(raw: string): ImportedPianoPiece | null {
  try {
    const p = JSON.parse(raw) as Partial<PackedCustomPiece>;
    if (!p || p.v !== 1 || typeof p.cid !== 'string' || typeof p.title !== 'string' || !Array.isArray(p.steps)) {
      return null;
    }
    const steps: ScoreStep[] = [];
    for (const st of p.steps.slice(0, 8000)) {
      if (!Array.isArray(st) || st.length < 3 || !Array.isArray(st[2])) continue;
      const notes: ScoreNote[] = [];
      for (const n of st[2]) {
        if (!Array.isArray(n) || n.length < 2) continue;
        const note: ScoreNote = {
          midi: Math.max(21, Math.min(108, Number(n[0]) || 60)),
          hand: n[1] === 1 ? 'R' : 'L',
        };
        if (typeof n[2] === 'number' && n[2] > 0) note.vel = Math.max(0.1, Math.min(1, n[2] / 100));
        if (typeof n[3] === 'number' && n[3] > 0) note.durBeats = n[3] / 100;
        if (typeof n[4] === 'number' && n[4] > 0) note.durSec = n[4] / 1000;
        notes.push(note);
      }
      if (notes.length === 0) continue;
      const step: ScoreStep = {
        beats: Math.max(0.02, (Number(st[0]) || 500) / 1000),
        notes,
        harmonyMidis: Array.isArray(st[3]) ? st[3].map((m) => Number(m) || 60) : [],
      };
      if (typeof st[1] === 'number' && st[1] > 0) step.stepSec = st[1] / 1000;
      if (st[4] === 1) step.phraseEnd = true;
      steps.push(step);
    }
    if (steps.length === 0) return null;
    return {
      id: 'canon' as ClassicalPieceId,
      customId: p.cid,
      title: p.title.slice(0, 48),
      composer: (p.composer || '好友自建').slice(0, 32),
      tempoBpm: Math.max(30, Math.min(280, Number(p.bpm) || 108)),
      timeSig: p.ts === '3/4' || p.ts === '3/8' ? p.ts : '4/4',
      keySignature: (p.ks || 'C Major').slice(0, 24),
      sourceKind: p.sk === 'midi' || p.sk === 'v2' ? p.sk : 'json',
      steps,
    };
  } catch {
    return null;
  }
}

export function sendCustomPieceInChunks(
  sendRelay: (payload: Record<string, unknown>) => void,
  piece: ImportedPianoPiece,
): number {
  const encoded = encodeCustomPieceForRelay(piece);
  const total = Math.ceil(encoded.length / MAX_CHUNK_CHARS);
  if (total <= 0 || total > MAX_CHUNKS) return 0;
  const transferId = `${piece.customId}:${Date.now().toString(36)}`;
  for (let idx = 0; idx < total; idx++) {
    const data = encoded.slice(idx * MAX_CHUNK_CHARS, (idx + 1) * MAX_CHUNK_CHARS);
    sendRelay({
      t: 'p_score_chunk',
      tid: transferId,
      cid: piece.customId,
      idx,
      total,
      data,
    });
  }
  return total;
}

interface PendingScoreBuffer {
  total: number;
  parts: Array<string | undefined>;
  received: number;
  updatedAt: number;
}

/** Reassembles chunked custom piano scores purely in memory (zero server storage!). */
export class ScoreChunkAssembler {
  private readonly buffers = new Map<string, PendingScoreBuffer>();

  public feed(msg: Record<string, unknown>): ImportedPianoPiece | null {
    const tid = typeof msg.tid === 'string' ? msg.tid : '';
    const idx = Number(msg.idx);
    const total = Number(msg.total);
    const data = typeof msg.data === 'string' ? msg.data : '';
    if (!tid || !Number.isInteger(idx) || !Number.isInteger(total) || total < 1 || total > MAX_CHUNKS || idx < 0 || idx >= total || !data) {
      return null;
    }
    const now = Date.now();
    // Prune stale incomplete transfers > 30s
    for (const [k, b] of this.buffers.entries()) {
      if (now - b.updatedAt > 30_000) this.buffers.delete(k);
    }

    let buf = this.buffers.get(tid);
    if (!buf || buf.total !== total) {
      buf = { total, parts: new Array<string | undefined>(total), received: 0, updatedAt: now };
      this.buffers.set(tid, buf);
    }
    if (buf.parts[idx] === undefined) {
      buf.received += 1;
    }
    buf.parts[idx] = data;
    buf.updatedAt = now;

    if (buf.received < buf.total) return null;
    this.buffers.delete(tid);
    const joined = buf.parts.join('');
    return decodeCustomPieceFromRelay(joined);
  }

  public clear(): void {
    this.buffers.clear();
  }
}
