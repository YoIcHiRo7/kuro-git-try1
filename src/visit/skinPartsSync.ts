import type { CatPart2DId, CustomCatParts2D, CustomPart2DData } from '../wardrobeTypes';

const CAT_PART_ORDER: readonly CatPart2DId[] = [
  'ears',
  'head',
  'leftArm',
  'rightArm',
  'body',
  'hindLegs',
  'tail',
];

const MAX_SEND_BYTES = 260_000;
const CHUNK_CHARS = 11_000;
const BURST_CHUNKS = 4;
const PACE_MS = 35;

const MAX_TOTAL_CHARS = 270_000;
const MAX_CHUNKS = 30;
const TTL_MS = 30_000;
const MAX_CONCURRENT_TRANSFERS = 4;

let txSeq = 0;

/**
 * Strips heavy studio editor fields (`sourceDataUrl`, `paintDataUrl`, transforms) so only
 * compact `part` + `croppedDataUrl` (`data:image/...`) + optional `keepDynamicFace` are
 * streamed over Visit P2P relay chunks or stored in the guest window heap.
 */
export function stripCustomPartsForVisit(
  parts: CustomCatParts2D | null | undefined,
): CustomCatParts2D | null {
  if (!parts || typeof parts !== 'object') return null;
  const slim: CustomCatParts2D = {};
  let count = 0;
  for (const partId of CAT_PART_ORDER) {
    const entry = parts[partId];
    if (!entry || typeof entry !== 'object') continue;
    const crop = typeof entry.croppedDataUrl === 'string' ? entry.croppedDataUrl.trim() : '';
    if (!crop.startsWith('data:image/')) continue;
    const nextEntry: Partial<CustomPart2DData> = {
      part: partId,
      croppedDataUrl: crop,
    };
    if (typeof entry.keepDynamicFace === 'boolean') {
      nextEntry.keepDynamicFace = entry.keepDynamicFace;
    }
    slim[partId] = nextEntry as CustomPart2DData;
    count += 1;
  }
  return count > 0 ? slim : null;
}

/**
 * Streams compact `CustomCatParts2D` over Visit relay (`t: 'v_skin_parts_chunk'`) with pacing:
 * bursts the first 4 chunks immediately and schedules remaining chunks at 35ms intervals so
 * it stays well under server rate limits (90 msg/s) and outbound channel capacity (64).
 */
export function sendCustomPartsInChunks(
  sendRelay: (payload: Record<string, unknown>) => void,
  skinId: string,
  parts: CustomCatParts2D,
): boolean {
  const cleanSkinId = (skinId || '').trim().slice(0, 96);
  if (!cleanSkinId) return false;
  const slim = stripCustomPartsForVisit(parts);
  if (!slim) return false;

  const encoded = JSON.stringify(slim);
  const byteLen =
    typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(encoded).byteLength
      : encoded.length;
  if (byteLen <= 0 || byteLen > MAX_SEND_BYTES) return false;

  const total = Math.ceil(encoded.length / CHUNK_CHARS);
  if (total < 1 || total > MAX_CHUNKS) return false;

  txSeq = (txSeq + 1) % 1_000_000;
  const txId = `${cleanSkinId.slice(0, 24)}:${Date.now().toString(36)}:${txSeq.toString(36)}`;

  for (let i = 0; i < total; i++) {
    const d = encoded.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
    const chunkPayload: Record<string, unknown> = {
      t: 'v_skin_parts_chunk',
      txId,
      skinId: cleanSkinId,
      i,
      n: total,
      d,
    };
    if (i < BURST_CHUNKS) {
      try {
        sendRelay(chunkPayload);
      } catch {
        // ignore transient relay send errors
      }
    } else {
      const delayMs = (i - BURST_CHUNKS + 1) * PACE_MS;
      setTimeout(() => {
        try {
          sendRelay(chunkPayload);
        } catch {
          // ignore if relay disconnected mid-transfer
        }
      }, delayMs);
    }
  }

  return true;
}

interface PendingSkinPartsBuffer {
  skinId: string;
  total: number;
  chunks: Array<string | undefined>;
  received: number;
  totalChars: number;
  updatedAt: number;
}

/** Reassembles chunked custom 3D skin parts purely in memory (zero server storage!). */
export class SkinPartsChunkAssembler {
  private readonly buffers = new Map<string, PendingSkinPartsBuffer>();

  public feed(msg: Record<string, unknown>): { skinId: string; parts: CustomCatParts2D } | null {
    const txId = typeof msg.txId === 'string' ? msg.txId.trim().slice(0, 64) : '';
    const skinId = typeof msg.skinId === 'string' ? msg.skinId.trim().slice(0, 96) : '';
    const idx = Number(msg.i);
    const total = Number(msg.n);
    const data = typeof msg.d === 'string' ? msg.d : '';
    if (
      !txId ||
      !skinId ||
      !Number.isInteger(idx) ||
      !Number.isInteger(total) ||
      total < 1 ||
      total > MAX_CHUNKS ||
      idx < 0 ||
      idx >= total ||
      !data ||
      data.length > MAX_TOTAL_CHARS
    ) {
      return null;
    }

    const now = Date.now();
    // Prune stale incomplete transfers > 30s
    for (const [k, b] of this.buffers.entries()) {
      if (now - b.updatedAt > TTL_MS) this.buffers.delete(k);
    }

    let buf = this.buffers.get(txId);
    if (!buf || buf.total !== total || buf.skinId !== skinId) {
      while (this.buffers.size >= MAX_CONCURRENT_TRANSFERS) {
        const oldest = this.buffers.keys().next().value;
        if (oldest !== undefined) this.buffers.delete(oldest);
        else break;
      }
      buf = {
        skinId,
        total,
        chunks: new Array<string | undefined>(total),
        received: 0,
        totalChars: 0,
        updatedAt: now,
      };
      this.buffers.set(txId, buf);
    }

    const prev = buf.chunks[idx];
    if (prev === undefined) {
      buf.received += 1;
      buf.totalChars += data.length;
    } else {
      buf.totalChars += data.length - prev.length;
    }
    if (buf.totalChars > MAX_TOTAL_CHARS) {
      this.buffers.delete(txId);
      return null;
    }
    buf.chunks[idx] = data;
    buf.updatedAt = now;

    if (buf.received < buf.total) return null;
    this.buffers.delete(txId);

    const joined = buf.chunks.join('');
    if (joined.length > MAX_TOTAL_CHARS) return null;

    try {
      const parsed = JSON.parse(joined) as CustomCatParts2D;
      const validated = stripCustomPartsForVisit(parsed);
      if (!validated) return null;
      return { skinId: buf.skinId, parts: validated };
    } catch {
      return null;
    }
  }

  public clear(): void {
    this.buffers.clear();
  }
}
