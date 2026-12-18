// =============================================================================
// KuroCat Piano — Obsidian & Champagne-Gold Concert Result Poster Generator
// Renders a crisp 1080x1920 (9:16 portrait) shareable PNG recital poster offscreen,
// saves directly to Desktop via Tauri `skill_save_png` (or browser download),
// and copies PNG to clipboard via Tauri `skill_copy_png` (or Web Clipboard API).
// Compliance: ZERO external URLs or domain names printed anywhere on the poster.
// =============================================================================

import { pt } from './pianoUiI18n';

export interface PianoResultPosterDuetPlayer {
  nick: string;
  grade: string;
  /** Accuracy percentage in [0, 100], e.g. 96.8 */
  accuracyPct: number;
  score: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  fullCombo?: boolean;
}

export interface PianoResultPosterDuetInput {
  host: PianoResultPosterDuetPlayer;
  peer: PianoResultPosterDuetPlayer;
}

export interface PianoResultPosterInput {
  pieceTitle: string;
  composer?: string;
  locale?: string;
  grade: string;
  /** Accuracy percentage in [0, 100], e.g. 96.8 */
  accuracyPct: number;
  score: number;
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  laneCount: 2 | 4 | 6;
  difficultyLabel: string;
  keymapLabel: string;
  clipLabel?: string;
  assistOn?: boolean;
  fullCombo?: boolean;
  stageMode?: '3d' | '2d';
  breedLabel?: string;
  catSnapshotDataUrl?: string | null;
  playedAt?: Date;
  /** When set, renders a duet venue badge & 2-column split scoreboard for both players. */
  duet?: PianoResultPosterDuetInput | null;
}

export interface SavePianoResultPosterResult {
  ok: boolean;
  path?: string;
  filename: string;
  method: 'desktop' | 'download';
  error?: string;
}

const POSTER_W = 1080;
const POSTER_H = 1920;

const FONT_SANS = '"Microsoft YaHei UI", "PingFang SC", "Hiragino Sans GB", "Segoe UI", system-ui, sans-serif';
const FONT_NUM = '"Segoe UI", "SF Pro Display", "Microsoft YaHei UI", system-ui, sans-serif';
const FONT_SERIF = '"Georgia", "Songti SC", "STSong", "Microsoft YaHei UI", serif';

interface GradePalette {
  top: string;
  mid: string;
  bot: string;
  ring: string;
  halo: string;
  glow: string;
}

const GRADE_PALETTES: Record<string, GradePalette> = {
  'S+': {
    top: '#fffef5',
    mid: '#fde047',
    bot: '#d97706',
    ring: '#fde047',
    halo: 'rgba(253, 224, 71, 0.36)',
    glow: 'rgba(250, 204, 21, 0.65)',
  },
  S: {
    top: '#fff7db',
    mid: '#f59e0b',
    bot: '#b45309',
    ring: '#fbbf24',
    halo: 'rgba(245, 158, 11, 0.32)',
    glow: 'rgba(245, 158, 11, 0.58)',
  },
  A: {
    top: '#fdf2f8',
    mid: '#e879f9',
    bot: '#9333ea',
    ring: '#f0abfc',
    halo: 'rgba(232, 121, 249, 0.30)',
    glow: 'rgba(217, 70, 239, 0.55)',
  },
  B: {
    top: '#f0f9ff',
    mid: '#38bdf8',
    bot: '#0284c7',
    ring: '#7dd3fc',
    halo: 'rgba(56, 189, 248, 0.30)',
    glow: 'rgba(56, 189, 248, 0.52)',
  },
  C: {
    top: '#f8fafc',
    mid: '#cbd5e1',
    bot: '#64748b',
    ring: '#94a3b8',
    halo: 'rgba(148, 163, 184, 0.24)',
    glow: 'rgba(148, 163, 184, 0.42)',
  },
};

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function formatDisplayTimestamp(date: Date): string {
  const d = Number.isNaN(date.getTime()) ? new Date() : date;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatFilenameStamp(date: Date): string {
  const d = Number.isNaN(date.getTime()) ? new Date() : date;
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

function sanitizePieceTitleForFilename(pieceTitle: string): string {
  const cleaned = (pieceTitle || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/-{2,}/g, '-')
    .trim()
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 36)
    .replace(/[.\s-]+$/g, '');
  return cleaned || pt('resultUntitled');
}

function buildAsciiTauriFilename(safeTitle: string, stamp: string): string {
  // Note: `src-tauri/src/skills_image.rs` (`sanitize_png_filename`) strips non-ASCII chars,
  // keeping only `[A-Za-z0-9._-]`. Avoid consecutive hyphens like `KuroCat---2026...png`.
  const asciiSlug = safeTitle
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 26);
  return asciiSlug ? `KuroCat-Piano-${asciiSlug}-${stamp}.png` : `KuroCat-Piano-${stamp}.png`;
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const trimmed = src.trim();
    if (!trimmed) {
      resolve(null);
      return;
    }
    const img = new Image();
    if (!trimmed.startsWith('data:') && !trimmed.startsWith('blob:')) {
      img.crossOrigin = 'anonymous';
    }
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), 5000);
    img.onload = () => {
      clearTimeout(timer);
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        finish(img);
      } else {
        finish(null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    img.src = trimmed;
  });
}

function detectOpaqueBounds(
  img: HTMLImageElement,
): { sx: number; sy: number; sw: number; sh: number } {
  const nw = img.naturalWidth;
  const nh = img.naturalHeight;
  const fallback = { sx: 0, sy: 0, sw: nw, sh: nh };
  try {
    const tmp = document.createElement('canvas');
    tmp.width = nw;
    tmp.height = nh;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    if (!tctx) return fallback;
    tctx.drawImage(img, 0, 0);
    const data = tctx.getImageData(0, 0, nw, nh).data;
    const step = nw * nh > 600000 ? 2 : 1;

    const scanAlpha = (threshold: number) => {
      let minX = nw;
      let minY = nh;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < nh; y += step) {
        const rowOff = y * nw * 4;
        for (let x = 0; x < nw; x += step) {
          if (data[rowOff + x * 4 + 3] >= threshold) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      return { minX, minY, maxX, maxY };
    };

    // Pass 1: visually solid pixels (>= 28) so faint shadow/glow halos never bloat the frame
    let box = scanAlpha(28);
    if (box.maxX <= box.minX || box.maxY <= box.minY || box.maxX - box.minX + 1 < 24 || box.maxY - box.minY + 1 < 24) {
      box = scanAlpha(8);
    }
    if (box.maxX <= box.minX || box.maxY <= box.minY) return fallback;
    const bw = box.maxX - box.minX + 1;
    const bh = box.maxY - box.minY + 1;
    if (bw < 24 || bh < 24) return fallback;
    const padX = Math.round(bw * 0.045);
    const padY = Math.round(bh * 0.055);
    const sx = Math.max(0, box.minX - padX);
    const sy = Math.max(0, box.minY - padY);
    const ex = Math.min(nw, box.maxX + padX + 1);
    const ey = Math.min(nh, box.maxY + padY + 1);
    return { sx, sy, sw: Math.max(1, ex - sx), sh: Math.max(1, ey - sy) };
  } catch {
    return fallback;
  }
}

/**
 * Tightly crops visually solid pixels (`alpha >= 28`, fallback `>= 8`) out of a live stage canvas
 * at full native resolution using a fast <=320px probe canvas (<1ms), returning an HD PNG data URL.
 */
export function cropCanvasOpaqueDataUrl(
  srcCanvas: HTMLCanvasElement,
  padRatioX = 0.05,
  padRatioY?: number,
): string | null {
  try {
    const nw = srcCanvas.width;
    const nh = srcCanvas.height;
    if (nw <= 0 || nh <= 0) return null;

    const maxProbeDim = 320;
    const scale = Math.min(1, maxProbeDim / Math.max(nw, nh));
    const pw = Math.max(1, Math.round(nw * scale));
    const ph = Math.max(1, Math.round(nh * scale));

    const probe = document.createElement('canvas');
    probe.width = pw;
    probe.height = ph;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    if (!pctx) {
      const raw = srcCanvas.toDataURL('image/png');
      return raw && raw.startsWith('data:image/png') ? raw : null;
    }
    pctx.clearRect(0, 0, pw, ph);
    pctx.drawImage(srcCanvas, 0, 0, nw, nh, 0, 0, pw, ph);
    const data = pctx.getImageData(0, 0, pw, ph).data;

    const scanAlpha = (threshold: number) => {
      let minX = pw;
      let minY = ph;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < ph; y++) {
        const rowOff = y * pw * 4;
        for (let x = 0; x < pw; x++) {
          if (data[rowOff + x * 4 + 3] >= threshold) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      return { minX, minY, maxX, maxY };
    };

    // Pass 1: ignore faint transparent shadow/glow halo (alpha < 28)
    let box = scanAlpha(28);
    if (
      box.maxX <= box.minX ||
      box.maxY <= box.minY ||
      box.maxX - box.minX + 1 < 8 ||
      box.maxY - box.minY + 1 < 8
    ) {
      box = scanAlpha(8);
    }

    if (box.maxX <= box.minX || box.maxY <= box.minY) {
      const raw = srcCanvas.toDataURL('image/png');
      return raw && raw.startsWith('data:image/png') ? raw : null;
    }

    const bwProbe = box.maxX - box.minX + 1;
    const bhProbe = box.maxY - box.minY + 1;
    if (bwProbe < 8 || bhProbe < 8) {
      const raw = srcCanvas.toDataURL('image/png');
      return raw && raw.startsWith('data:image/png') ? raw : null;
    }

    const invX = nw / pw;
    const invY = nh / ph;
    const rawSx = Math.floor(box.minX * invX);
    const rawSy = Math.floor(box.minY * invY);
    const rawEx = Math.ceil((box.maxX + 1) * invX);
    const rawEy = Math.ceil((box.maxY + 1) * invY);
    const rawW = Math.max(1, rawEx - rawSx);
    const rawH = Math.max(1, rawEy - rawSy);

    const effPadX = Math.max(0.02, Math.min(0.12, padRatioX));
    const effPadY = Math.max(0.02, Math.min(0.12, padRatioY ?? Math.max(effPadX, 0.06)));
    const padX = Math.round(rawW * effPadX);
    const padY = Math.round(rawH * effPadY);
    const sx = Math.max(0, rawSx - padX);
    const sy = Math.max(0, rawSy - padY);
    const ex = Math.min(nw, rawEx + padX);
    const ey = Math.min(nh, rawEy + padY);
    const sw = Math.max(1, ex - sx);
    const sh = Math.max(1, ey - sy);

    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    const octx = out.getContext('2d');
    if (!octx) {
      const raw = srcCanvas.toDataURL('image/png');
      return raw && raw.startsWith('data:image/png') ? raw : null;
    }
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
    const cropped = out.toDataURL('image/png');
    return cropped && cropped.startsWith('data:image/png') ? cropped : null;
  } catch {
    try {
      const raw = srcCanvas.toDataURL('image/png');
      return raw && raw.startsWith('data:image/png') ? raw : null;
    } catch {
      return null;
    }
  }
}

function compactDuetMetricLabel(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/\s{2,}/);
  return (parts[0] || trimmed).trim();
}

function fitTextWithEllipsis(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let lo = 1;
  let hi = chars.length;
  let best = '…';
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cand = `${chars.slice(0, mid).join('')}…`;
    if (ctx.measureText(cand).width <= maxWidth) {
      best = cand;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  opts: {
    x: number;
    y: number;
    h: number;
    padX: number;
    text: string;
    font: string;
    fill: string;
    stroke: string;
    textColor: string;
    align?: 'left' | 'right';
    maxWidth?: number;
  },
): { x: number; w: number } {
  ctx.save();
  ctx.font = opts.font;
  const rawW = ctx.measureText(opts.text).width;
  const maxTextW = opts.maxWidth ? Math.max(40, opts.maxWidth - opts.padX * 2) : rawW;
  const label = rawW > maxTextW ? fitTextWithEllipsis(ctx, opts.text, maxTextW) : opts.text;
  const textW = ctx.measureText(label).width;
  const pillW = Math.ceil(textW + opts.padX * 2);
  const pillX = opts.align === 'right' ? opts.x - pillW : opts.x;

  roundRectPath(ctx, pillX, opts.y, pillW, opts.h, opts.h * 0.5);
  ctx.fillStyle = opts.fill;
  ctx.fill();
  ctx.strokeStyle = opts.stroke;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.fillStyle = opts.textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pillX + pillW * 0.5, opts.y + opts.h * 0.52);
  ctx.restore();
  return { x: pillX, w: pillW };
}

function drawFallbackPianoStage(
  ctx: CanvasRenderingContext2D,
  fx: number,
  fy: number,
  fw: number,
  fh: number,
): void {
  const cx = fx + fw * 0.5;
  const cy = fy + fh * 0.5;

  // Soft stage spotlight rays from above
  ctx.save();
  const beam = ctx.createLinearGradient(cx, fy, cx, fy + fh);
  beam.addColorStop(0, 'rgba(253, 224, 71, 0.22)');
  beam.addColorStop(0.55, 'rgba(245, 196, 81, 0.08)');
  beam.addColorStop(1, 'rgba(245, 196, 81, 0)');
  ctx.beginPath();
  ctx.moveTo(cx - 110, fy);
  ctx.lineTo(cx + 110, fy);
  ctx.lineTo(cx + 340, fy + fh);
  ctx.lineTo(cx - 340, fy + fh);
  ctx.closePath();
  ctx.fillStyle = beam;
  ctx.fill();

  // Floating luminous music emblem above keyboard
  ctx.shadowColor = 'rgba(253, 224, 71, 0.55)';
  ctx.shadowBlur = 24;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `700 104px ${FONT_SERIF}`;
  const noteGrad = ctx.createLinearGradient(0, cy - 135, 0, cy - 30);
  noteGrad.addColorStop(0, '#fffef2');
  noteGrad.addColorStop(0.55, '#fde047');
  noteGrad.addColorStop(1, '#c88a18');
  ctx.fillStyle = noteGrad;
  ctx.fillText('♫', cx, cy - 72);

  ctx.shadowBlur = 12;
  ctx.font = `700 44px ${FONT_SERIF}`;
  ctx.fillStyle = 'rgba(125, 211, 252, 0.72)';
  ctx.fillText('♪', cx - 154, cy - 92);
  ctx.fillStyle = 'rgba(253, 224, 71, 0.68)';
  ctx.fillText('♪', cx + 158, cy - 52);
  ctx.shadowBlur = 0;

  // Stylized Concert Grand Piano Keyboard Silhouette
  const kbW = 620;
  const kbH = 186;
  const kbX = cx - kbW * 0.5;
  const kbY = fy + fh - kbH - 72;

  // Ebony fallboard cap + champagne gold trim
  roundRectPath(ctx, kbX - 18, kbY - 24, kbW + 36, kbH + 34, 18);
  const caseGrad = ctx.createLinearGradient(0, kbY - 24, 0, kbY + kbH + 10);
  caseGrad.addColorStop(0, '#221f2e');
  caseGrad.addColorStop(1, '#0d0c14');
  ctx.fillStyle = caseGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(232, 199, 123, 0.52)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Red felt damper line above keys
  ctx.fillStyle = 'rgba(185, 28, 28, 0.72)';
  ctx.fillRect(kbX, kbY - 5, kbW, 5);

  // 14 ivory white keys (2 octaves)
  const whiteCount = 14;
  const keyW = kbW / whiteCount;
  for (let i = 0; i < whiteCount; i++) {
    const x = kbX + i * keyW + 1.5;
    const w = keyW - 3;
    roundRectPath(ctx, x, kbY, w, kbH - 8, 5);
    const wGrad = ctx.createLinearGradient(0, kbY, 0, kbY + kbH - 8);
    wGrad.addColorStop(0, '#f7f3e8');
    wGrad.addColorStop(0.82, '#fffdf7');
    wGrad.addColorStop(1, '#ddd2be');
    ctx.fillStyle = wGrad;
    ctx.fill();
  }

  // Obsidian black keys (C#, D#, F#, G#, A# across 2 octaves)
  const blackAfter = new Set([0, 1, 3, 4, 5, 7, 8, 10, 11, 12]);
  const bkW = keyW * 0.62;
  const bkH = (kbH - 8) * 0.62;
  for (let i = 0; i < whiteCount - 1; i++) {
    if (!blackAfter.has(i)) continue;
    const bx = kbX + (i + 1) * keyW - bkW * 0.5;
    roundRectPath(ctx, bx, kbY, bkW, bkH, 4);
    const bGrad = ctx.createLinearGradient(0, kbY, 0, kbY + bkH);
    bGrad.addColorStop(0, '#2a2838');
    bGrad.addColorStop(0.7, '#111019');
    bGrad.addColorStop(1, '#07070c');
    ctx.fillStyle = bGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(232, 199, 123, 0.22)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  ctx.restore();
}

function drawCornerFiligree(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = 'rgba(232, 199, 123, 0.52)';
  ctx.fillRect(-3.5, -3.5, 7, 7);
  ctx.restore();
}

function formatModeBadgeText(input: PianoResultPosterInput): string {
  const loc = input.locale;
  const diff = (input.difficultyLabel || pt('diffEasy', loc)).trim();
  const mode = input.laneCount === 2 ? pt('lane2kLabel', loc) : pt('laneFallLabel', loc, { lanes: input.laneCount });
  const rawKm = (input.keymapLabel || (input.laneCount === 6 ? 'SDFJKL' : 'DFJK')).trim();
  // Keep compact keymap text in the pill (strip redundant verbose prefix if caller passed full label)
  const kmCompact = rawKm
    .replace(/^⌨️\s*(?:双手|雙手|両手|양손)?\s*/u, '')
    .replace(/^🤚\s*(?:单手|單手|片手|한손)?\s*/u, '')
    .replace(/^🎮\s*/u, '')
    .trim();
  const clip = (input.clipLabel || '').trim();
  const base = kmCompact ? `${diff} · ${mode} · ${kmCompact}` : `${diff} · ${mode}`;
  return clip ? `${base} · ${clip}` : base;
}

function cleanPosterPieceTitle(raw?: string, locale?: string): string {
  const cleaned = (raw || '').replace(/\.(?:midi?|kcscore\.json|json)$/i, '').trim();
  return cleaned || pt('resultUntitled', locale);
}

export function cleanPosterComposer(raw?: string): string {
  let s = (raw || '').trim();
  if (!s) return '';
  s = s.replace(/\s*[（(]\s*(?:POP909|IMSLP|WIMA|MIDI|MidiShow|MuseScore)[^）)]*[）)]/giu, '');
  s = s.replace(
    /(?:^|\s*[·•\-|]\s*|\s+)(?:IMSLP\/WIMA\s*排版\s*)?(?:POP909\s*)?(?:原版|真人|完美独奏版|本地导入|本地|自定义)?\s*(?:钢琴(?:曲|版)?\s*)?(?:MIDI|JSON\s*曲谱)(?:\s*[·•]\s*\d+\s*BPM)?(?:\s*[·•]\s*\d+\s*步)?\s*$/giu,
    '',
  );
  s = s.replace(/^[·•\-|\s]+|[·•\-|\s]+$/g, '').trim();
  if (
    !s ||
    /^(?:AI\s*[·•]\s*MCP(?:\s*(?:MIDI|直推))?|AI\s*教猫(?:学会|钢琴曲)|AI\s*推送\s*MIDI\s*钢琴曲|本地(?:导入)?\s*MIDI|自定义\s*JSON\s*曲谱|Local\s*MIDI(?:\s*[·•]\s*\d+\s*BPM)?|Custom\s*JSON\s*Score|KuroCat\s*AI\s*[·•]\s*Auto\s*Accompaniment)$/iu.test(
      s,
    )
  ) {
    return '';
  }
  return s;
}

function drawBackgroundStardust(ctx: CanvasRenderingContext2D): void {
  const dots: ReadonlyArray<readonly [number, number, number, number]> = [
    [98, 174, 2.4, 0.28],
    [164, 248, 1.5, 0.20],
    [940, 198, 2.6, 0.30],
    [986, 266, 1.6, 0.22],
    [82, 1084, 2.0, 0.20],
    [998, 1110, 2.2, 0.24],
    [118, 1748, 1.8, 0.18],
    [964, 1742, 2.0, 0.22],
    [540, 142, 1.8, 0.25],
    [328, 294, 1.4, 0.18],
    [760, 288, 1.6, 0.20],
  ];
  ctx.save();
  for (const [x, y, r, alpha] of dots) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(248, 224, 152, ${alpha})`;
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Renders an ultra-crisp 1080x1920 (9:16 mobile vertical recital layout) Obsidian &
 * Champagne-Gold concert poster PNG data URL on an offscreen canvas.
 */
export async function renderPianoResultPosterDataUrl(
  input: PianoResultPosterInput,
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable for result poster rendering');
  }

  const accPct = Number.isFinite(input.accuracyPct) ? clamp(input.accuracyPct, 0, 100) : 0;
  const scoreVal = Number.isFinite(input.score) ? Math.max(0, Math.round(input.score)) : 0;
  const maxComboVal = Number.isFinite(input.maxCombo) ? Math.max(0, Math.round(input.maxCombo)) : 0;
  const perfectVal = Number.isFinite(input.perfect) ? Math.max(0, Math.round(input.perfect)) : 0;
  const greatVal = Number.isFinite(input.great) ? Math.max(0, Math.round(input.great)) : 0;
  const goodVal = Number.isFinite(input.good) ? Math.max(0, Math.round(input.good)) : 0;
  const missVal = Number.isFinite(input.miss) ? Math.max(0, Math.round(input.miss)) : 0;
  const gradeNorm = (input.grade || 'C').trim().toUpperCase();
  const palette = GRADE_PALETTES[gradeNorm] ?? GRADE_PALETTES.C;
  const loc = input.locale;
  const pieceTitle = cleanPosterPieceTitle(input.pieceTitle, loc);
  const composer = cleanPosterComposer(input.composer);
  const playedAt = input.playedAt instanceof Date ? input.playedAt : new Date();

  const catImg = input.catSnapshotDataUrl ? await loadImageSafe(input.catSnapshotDataUrl) : null;

  // ---------------------------------------------------------------------------
  // 1) Obsidian Concert Hall Backdrop & Ambient Spotlights (1080x1920 9:16)
  // ---------------------------------------------------------------------------
  const bgGrad = ctx.createLinearGradient(0, 0, POSTER_W * 0.25, POSTER_H);
  bgGrad.addColorStop(0, '#0b0d14');
  bgGrad.addColorStop(0.42, '#12101c');
  bgGrad.addColorStop(0.78, '#171420');
  bgGrad.addColorStop(1, '#0c0d14');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);

  // Warm radial concert spotlight behind the hero showcase frame
  const stageHalo = ctx.createRadialGradient(POSTER_W * 0.5, 710, 48, POSTER_W * 0.5, 710, 690);
  stageHalo.addColorStop(0, 'rgba(245, 206, 128, 0.17)');
  stageHalo.addColorStop(0.45, 'rgba(198, 137, 27, 0.07)');
  stageHalo.addColorStop(1, 'rgba(11, 13, 20, 0)');
  ctx.fillStyle = stageHalo;
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);

  // Subtle cool starlight accent at top-left & warm gold glow at bottom-right
  const topLeftAura = ctx.createRadialGradient(140, 140, 10, 140, 140, 400);
  topLeftAura.addColorStop(0, 'rgba(125, 211, 252, 0.08)');
  topLeftAura.addColorStop(1, 'rgba(125, 211, 252, 0)');
  ctx.fillStyle = topLeftAura;
  ctx.fillRect(0, 0, 560, 560);

  const botRightAura = ctx.createRadialGradient(930, 1680, 10, 930, 1680, 460);
  botRightAura.addColorStop(0, 'rgba(253, 224, 71, 0.075)');
  botRightAura.addColorStop(1, 'rgba(253, 224, 71, 0)');
  ctx.fillStyle = botRightAura;
  ctx.fillRect(460, 1220, 620, 700);

  drawBackgroundStardust(ctx);

  // Outer double gold hairline frame
  ctx.save();
  roundRectPath(ctx, 28, 28, POSTER_W - 56, POSTER_H - 56, 38);
  const frameGrad = ctx.createLinearGradient(28, 28, POSTER_W - 28, POSTER_H - 28);
  frameGrad.addColorStop(0, 'rgba(245, 212, 135, 0.46)');
  frameGrad.addColorStop(0.5, 'rgba(232, 199, 123, 0.18)');
  frameGrad.addColorStop(1, 'rgba(245, 212, 135, 0.40)');
  ctx.strokeStyle = frameGrad;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  roundRectPath(ctx, 42, 42, POSTER_W - 84, POSTER_H - 84, 28);
  ctx.strokeStyle = 'rgba(232, 199, 123, 0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();

  drawCornerFiligree(ctx, 60, 60);
  drawCornerFiligree(ctx, POSTER_W - 60, 60);
  drawCornerFiligree(ctx, 60, POSTER_H - 60);
  drawCornerFiligree(ctx, POSTER_W - 60, POSTER_H - 60);
  ctx.restore();

  // ---------------------------------------------------------------------------
  // 2) Header Row: Brand Title + Mode Pill
  // ---------------------------------------------------------------------------
  ctx.save();
  ctx.font = `800 30px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f2d38a';
  ctx.fillText(pt('resultEyebrow', loc), 68, 104);
  ctx.restore();

  const modePillText = formatModeBadgeText(input);
  drawPill(ctx, {
    x: POSTER_W - 68,
    y: 80,
    h: 48,
    padX: 22,
    text: modePillText,
    font: `800 20px ${FONT_SANS}`,
    fill: 'rgba(232, 199, 123, 0.14)',
    stroke: 'rgba(245, 212, 135, 0.50)',
    textColor: '#fde9b4',
    align: 'right',
    maxWidth: 470,
  });

  // Subtle decorative header rule
  ctx.save();
  const hRule = ctx.createLinearGradient(68, 0, POSTER_W - 68, 0);
  hRule.addColorStop(0, 'rgba(232, 199, 123, 0)');
  hRule.addColorStop(0.2, 'rgba(232, 199, 123, 0.30)');
  hRule.addColorStop(0.8, 'rgba(232, 199, 123, 0.30)');
  hRule.addColorStop(1, 'rgba(232, 199, 123, 0)');
  ctx.strokeStyle = hRule;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(68, 152);
  ctx.lineTo(POSTER_W - 68, 152);
  ctx.stroke();
  ctx.restore();

  // ---------------------------------------------------------------------------
  // 3) Song Title (Auto-scaled XL) + Composer Subtitle
  // ---------------------------------------------------------------------------
  ctx.save();
  const maxTitleW = 930;
  for (const sz of [68, 60, 52, 46, 40]) {
    ctx.font = `900 ${sz}px ${FONT_SANS}`;
    if (ctx.measureText(pieceTitle).width <= maxTitleW) break;
  }
  const titleText = fitTextWithEllipsis(ctx, pieceTitle, maxTitleW);
  const titleY = composer ? 214 : 232;
  const titleGrad = ctx.createLinearGradient(0, titleY - 34, 0, titleY + 34);
  titleGrad.addColorStop(0, '#fffef8');
  titleGrad.addColorStop(0.58, '#f9e6b3');
  titleGrad.addColorStop(1, '#dfb256');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = titleGrad;
  ctx.fillText(titleText, POSTER_W * 0.5, titleY);

  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  if (composer) {
    ctx.font = `600 28px ${FONT_SANS}`;
    const compFitted = fitTextWithEllipsis(ctx, `— ${composer} —`, 840);
    ctx.fillStyle = 'rgba(222, 212, 194, 0.80)';
    ctx.fillText(compFitted, POSTER_W * 0.5, 278);
  } else {
    ctx.font = `600 22px ${FONT_SERIF}`;
    ctx.fillStyle = 'rgba(232, 199, 123, 0.58)';
    ctx.fillText('✦  CONCERT RECITAL  ✦', POSTER_W * 0.5, 282);
  }
  ctx.restore();

  // ---------------------------------------------------------------------------
  // 4) Extra-Tall Hero Cat Playing Piano Showcase Frame (960 x 812, rounded 34px)
  // ---------------------------------------------------------------------------
  const fx = 60;
  const fy = 304;
  const fw = 960;
  const fh = 812;
  const fr = 34;

  ctx.save();
  roundRectPath(ctx, fx, fy, fw, fh, fr);
  ctx.save();
  ctx.clip();

  // Concert hall dark velvet interior gradient
  const hallBg = ctx.createLinearGradient(fx, fy, fx, fy + fh);
  hallBg.addColorStop(0, '#141322');
  hallBg.addColorStop(0.52, '#0d0c16');
  hallBg.addColorStop(1, '#1a141e');
  ctx.fillStyle = hallBg;
  ctx.fillRect(fx, fy, fw, fh);

  // Subtle side curtain sheen
  const leftCurtain = ctx.createLinearGradient(fx, 0, fx + 220, 0);
  leftCurtain.addColorStop(0, 'rgba(232, 199, 123, 0.07)');
  leftCurtain.addColorStop(1, 'rgba(232, 199, 123, 0)');
  ctx.fillStyle = leftCurtain;
  ctx.fillRect(fx, fy, 220, fh);

  const rightCurtain = ctx.createLinearGradient(fx + fw, 0, fx + fw - 220, 0);
  rightCurtain.addColorStop(0, 'rgba(125, 211, 252, 0.055)');
  rightCurtain.addColorStop(1, 'rgba(125, 211, 252, 0)');
  ctx.fillStyle = rightCurtain;
  ctx.fillRect(fx + fw - 220, fy, 220, fh);

  // Overhead warm radial concert spotlight behind cat + piano
  const heroSpot = ctx.createRadialGradient(
    fx + fw * 0.5,
    fy + fh * 0.45,
    30,
    fx + fw * 0.5,
    fy + fh * 0.50,
    470,
  );
  heroSpot.addColorStop(0, 'rgba(253, 224, 71, 0.25)');
  heroSpot.addColorStop(0.4, 'rgba(232, 180, 82, 0.12)');
  heroSpot.addColorStop(0.76, 'rgba(125, 211, 252, 0.04)');
  heroSpot.addColorStop(1, 'rgba(13, 12, 22, 0)');
  ctx.fillStyle = heroSpot;
  ctx.fillRect(fx, fy, fw, fh);

  // Reflective glossy concert stage floor ellipse
  ctx.save();
  ctx.translate(fx + fw * 0.5, fy + fh - 60);
  ctx.scale(1, 0.22);
  const floorGlow = ctx.createRadialGradient(0, 0, 16, 0, 0, 420);
  floorGlow.addColorStop(0, 'rgba(245, 206, 128, 0.24)');
  floorGlow.addColorStop(0.6, 'rgba(232, 199, 123, 0.07)');
  floorGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = floorGlow;
  ctx.beginPath();
  ctx.arc(0, 0, 420, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Draw live cat playing piano screenshot (auto-trimmed alpha bounds + generous contain-fit) or vector fallback
  if (catImg) {
    const crop = detectOpaqueBounds(catImg);
    const padX = 16;
    const padTop = 46;
    const padBot = 12;
    const availW = fw - padX * 2;
    const availH = fh - padTop - padBot;
    const scale = Math.min(availW / crop.sw, availH / crop.sh);
    const drawW = crop.sw * scale;
    const drawH = crop.sh * scale;
    const dx = fx + (fw - drawW) * 0.5;
    const dy = fy + padTop + (availH - drawH) * 0.56;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 28;
    ctx.shadowOffsetY = 12;
    ctx.drawImage(catImg, crop.sx, crop.sy, crop.sw, crop.sh, dx, dy, drawW, drawH);
    ctx.restore();
  } else {
    drawFallbackPianoStage(ctx, fx, fy, fw, fh);
  }

  // Subtle bottom stage vignette inside hero frame
  const botVignette = ctx.createLinearGradient(0, fy + fh - 84, 0, fy + fh);
  botVignette.addColorStop(0, 'rgba(9, 10, 16, 0)');
  botVignette.addColorStop(1, 'rgba(9, 10, 16, 0.52)');
  ctx.fillStyle = botVignette;
  ctx.fillRect(fx, fy + fh - 84, fw, 84);

  // Top-left corner stage & breed tag inside frame (or dual-cat duet venue tag)
  const isZhLoc = !loc || loc.startsWith('zh');
  const stageTagBase = input.stageMode === '2d' ? pt('resultStage2dPoster', loc) : pt('resultStage3dPoster', loc);
  const breedSuffix = input.breedLabel?.trim() ? ` · ${input.breedLabel.trim()}` : '';
  const venueBadgeText = input.duet
    ? isZhLoc
      ? `🎹 双猫合奏 · ${input.duet.host.nick} × ${input.duet.peer.nick}`
      : `🎹 Cat Duet · ${input.duet.host.nick} × ${input.duet.peer.nick}`
    : `${stageTagBase}${breedSuffix}`;
  drawPill(ctx, {
    x: fx + 22,
    y: fy + 20,
    h: 40,
    padX: 18,
    text: venueBadgeText,
    font: `700 18px ${FONT_SANS}`,
    fill: 'rgba(10, 11, 18, 0.76)',
    stroke: 'rgba(232, 199, 123, 0.36)',
    textColor: '#ebd9b3',
    align: 'left',
    maxWidth: input.duet ? (input.fullCombo || input.assistOn ? 580 : 880) : 440,
  });

  // Top-right status badges inside frame (`✨ FULL COMBO` & `🛡️ 护航`)
  let badgeRightCursor = fx + fw - 22;
  if (input.fullCombo) {
    const fcRes = drawPill(ctx, {
      x: badgeRightCursor,
      y: fy + 20,
      h: 40,
      padX: 18,
      text: '✨ FULL COMBO',
      font: `900 18px ${FONT_NUM}`,
      fill: 'rgba(250, 204, 21, 0.24)',
      stroke: 'rgba(253, 224, 71, 0.80)',
      textColor: '#fef08a',
      align: 'right',
    });
    badgeRightCursor = fcRes.x - 10;
  }
  if (input.assistOn) {
    drawPill(ctx, {
      x: badgeRightCursor,
      y: fy + 20,
      h: 40,
      padX: 16,
      text: pt('assistLabel', loc),
      font: `800 18px ${FONT_SANS}`,
      fill: 'rgba(14, 34, 54, 0.82)',
      stroke: 'rgba(125, 211, 252, 0.60)',
      textColor: '#bae6fd',
      align: 'right',
    });
  }

  ctx.restore(); // end hero clip

  // Gold rim around hero showcase card
  roundRectPath(ctx, fx, fy, fw, fh, fr);
  const heroRim = ctx.createLinearGradient(fx, fy, fx + fw, fy + fh);
  heroRim.addColorStop(0, 'rgba(245, 212, 135, 0.56)');
  heroRim.addColorStop(0.5, 'rgba(232, 199, 123, 0.26)');
  heroRim.addColorStop(1, 'rgba(245, 212, 135, 0.50)');
  ctx.strokeStyle = heroRim;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  if (input.duet) {
    // -------------------------------------------------------------------------
    // 5 & 6 DUET) Compact Duet Total Banner + 2-Column Split Player Scoreboard
    // -------------------------------------------------------------------------
    const hostP = input.duet.host;
    const peerP = input.duet.peer;
    const hostAcc = Number.isFinite(hostP.accuracyPct) ? clamp(hostP.accuracyPct, 0, 100) : 0;
    const peerAcc = Number.isFinite(peerP.accuracyPct) ? clamp(peerP.accuracyPct, 0, 100) : 0;
    const hostScore = Number.isFinite(hostP.score) ? Math.max(0, Math.round(hostP.score)) : 0;
    const peerScore = Number.isFinite(peerP.score) ? Math.max(0, Math.round(peerP.score)) : 0;
    const totalDuetScore = hostScore + peerScore;
    const avgHarmonyAcc = (hostAcc + peerAcc) * 0.5;

    // 5a) Top compact duet summary banner
    const bannerX = 60;
    const bannerY = 1132;
    const bannerW = 960;
    const bannerH = 78;
    ctx.save();
    roundRectPath(ctx, bannerX, bannerY, bannerW, bannerH, 24);
    const bannerBg = ctx.createLinearGradient(bannerX, bannerY, bannerX + bannerW, bannerY);
    bannerBg.addColorStop(0, 'rgba(24, 28, 46, 0.92)');
    bannerBg.addColorStop(0.5, 'rgba(30, 24, 42, 0.94)');
    bannerBg.addColorStop(1, 'rgba(34, 24, 34, 0.92)');
    ctx.fillStyle = bannerBg;
    ctx.fill();
    ctx.strokeStyle = 'rgba(245, 206, 128, 0.44)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `900 30px ${FONT_SANS}`;
    const totalGrad = ctx.createLinearGradient(0, bannerY + 18, 0, bannerY + 60);
    totalGrad.addColorStop(0, '#fffef5');
    totalGrad.addColorStop(0.6, '#fde68a');
    totalGrad.addColorStop(1, '#e5b349');
    ctx.fillStyle = totalGrad;
    const totalTitle = isZhLoc
      ? `🤝 双猫合奏总分 ${totalDuetScore.toLocaleString('en-US')}`
      : `🤝 Duet Total ${totalDuetScore.toLocaleString('en-US')}`;
    ctx.fillText(fitTextWithEllipsis(ctx, totalTitle, 610), bannerX + 28, bannerY + bannerH * 0.52);

    drawPill(ctx, {
      x: bannerX + bannerW - 22,
      y: bannerY + 17,
      h: 44,
      padX: 20,
      text: isZhLoc
        ? `✨ 平均精准 ${avgHarmonyAcc.toFixed(1)}%`
        : `✨ Harmony ${avgHarmonyAcc.toFixed(1)}%`,
      font: `800 21px ${FONT_SANS}`,
      fill: 'rgba(125, 211, 252, 0.16)',
      stroke: 'rgba(125, 211, 252, 0.52)',
      textColor: '#e0f2fe',
      align: 'right',
      maxWidth: 300,
    });
    ctx.restore();

    // 5b) 2-Column Split Player Cards
    const colY = 1226;
    const colH = 516;
    const colGap = 20;
    const colW = (960 - colGap) * 0.5; // 470px each

    const drawDuetPlayerColumn = (
      colX: number,
      p: PianoResultPosterDuetPlayer,
      roleBadge: string,
      isMe: boolean,
    ) => {
      const pAcc = Number.isFinite(p.accuracyPct) ? clamp(p.accuracyPct, 0, 100) : 0;
      const pScore = Number.isFinite(p.score) ? Math.max(0, Math.round(p.score)) : 0;
      const pCombo = Number.isFinite(p.maxCombo) ? Math.max(0, Math.round(p.maxCombo)) : 0;
      const pPerf = Number.isFinite(p.perfect) ? Math.max(0, Math.round(p.perfect)) : 0;
      const pGreat = Number.isFinite(p.great) ? Math.max(0, Math.round(p.great)) : 0;
      const pGood = Number.isFinite(p.good) ? Math.max(0, Math.round(p.good)) : 0;
      const pMiss = Number.isFinite(p.miss) ? Math.max(0, Math.round(p.miss)) : 0;
      const pGrade = (p.grade || 'C').trim().toUpperCase();
      const pPal = GRADE_PALETTES[pGrade] ?? GRADE_PALETTES.C;

      ctx.save();
      roundRectPath(ctx, colX, colY, colW, colH, 28);
      const colBg = ctx.createLinearGradient(colX, colY, colX, colY + colH);
      colBg.addColorStop(0, isMe ? 'rgba(20, 25, 42, 0.90)' : 'rgba(30, 21, 38, 0.90)');
      colBg.addColorStop(1, 'rgba(13, 13, 22, 0.95)');
      ctx.fillStyle = colBg;
      ctx.fill();
      ctx.strokeStyle = isMe ? 'rgba(125, 211, 252, 0.36)' : 'rgba(245, 206, 128, 0.36)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Header row: role badge + nickname
      const roleRes = drawPill(ctx, {
        x: colX + 20,
        y: colY + 18,
        h: 34,
        padX: 14,
        text: roleBadge,
        font: `800 16px ${FONT_SANS}`,
        fill: isMe ? 'rgba(56, 189, 248, 0.18)' : 'rgba(250, 204, 21, 0.18)',
        stroke: isMe ? 'rgba(125, 211, 252, 0.54)' : 'rgba(253, 224, 71, 0.54)',
        textColor: isMe ? '#bae6fd' : '#fef08a',
        align: 'left',
      });
      const nickX = roleRes.x + roleRes.w + 12;
      const nickMaxW = colX + colW - 20 - nickX;
      ctx.font = `800 22px ${FONT_SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff9eb';
      ctx.fillText(fitTextWithEllipsis(ctx, p.nick || 'KuroCat', Math.max(80, nickMaxW)), nickX, colY + 35);

      // Divider below header
      ctx.strokeStyle = 'rgba(232, 199, 123, 0.16)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(colX + 20, colY + 64);
      ctx.lineTo(colX + colW - 20, colY + 64);
      ctx.stroke();

      // Grade emblem circle (left)
      const gcx = colX + 86;
      const gcy = colY + 144;
      const halo = ctx.createRadialGradient(gcx, gcy, 12, gcx, gcy, 72);
      halo.addColorStop(0, pPal.halo);
      halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(gcx, gcy, 72, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(gcx, gcy, 52, 0, Math.PI * 2);
      const cGrad = ctx.createRadialGradient(gcx, gcy - 14, 8, gcx, gcy, 52);
      cGrad.addColorStop(0, '#242136');
      cGrad.addColorStop(1, '#0e0d17');
      ctx.fillStyle = cGrad;
      ctx.fill();

      ctx.save();
      ctx.shadowColor = pPal.glow;
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(gcx, gcy, 56, 0, Math.PI * 2);
      const rGrad = ctx.createLinearGradient(gcx, gcy - 56, gcx, gcy + 56);
      rGrad.addColorStop(0, pPal.top);
      rGrad.addColorStop(0.5, pPal.mid);
      rGrad.addColorStop(1, pPal.bot);
      ctx.strokeStyle = rGrad;
      ctx.lineWidth = 3.4;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.font = `900 ${pGrade.length >= 2 ? 50 : 60}px ${FONT_NUM}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = pPal.glow;
      ctx.shadowBlur = 14;
      const gtGrad = ctx.createLinearGradient(gcx, gcy - 30, gcx, gcy + 30);
      gtGrad.addColorStop(0, pPal.top);
      gtGrad.addColorStop(0.55, pPal.mid);
      gtGrad.addColorStop(1, pPal.bot);
      ctx.fillStyle = gtGrad;
      ctx.fillText(pGrade, gcx + (pGrade.length >= 2 ? 1 : 0), gcy - 1);
      ctx.restore();

      // Accuracy readout + bar (right of emblem)
      const accLeft = colX + 162;
      const accBarW = colX + colW - 22 - accLeft;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `800 18px ${FONT_SANS}`;
      ctx.fillStyle = 'rgba(232, 199, 123, 0.84)';
      ctx.fillText(
        fitTextWithEllipsis(ctx, compactDuetMetricLabel(pt('resultAccLabel', loc)), accBarW),
        accLeft,
        colY + 100,
      );

      ctx.save();
      ctx.font = `900 58px ${FONT_NUM}`;
      const aGrad = ctx.createLinearGradient(0, colY + 116, 0, colY + 176);
      aGrad.addColorStop(0, '#fffef8');
      aGrad.addColorStop(0.6, '#fde9a8');
      aGrad.addColorStop(1, '#e5b349');
      ctx.fillStyle = aGrad;
      ctx.fillText(`${pAcc.toFixed(1)}%`, accLeft, colY + 150, accBarW);
      ctx.restore();

      const pBarY = colY + 190;
      const pBarH = 10;
      roundRectPath(ctx, accLeft, pBarY, accBarW, pBarH, pBarH * 0.5);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.fill();
      if (pAcc > 0) {
        roundRectPath(ctx, accLeft, pBarY, Math.max(pBarH, Math.round((pAcc / 100) * accBarW)), pBarH, pBarH * 0.5);
        const pbGrad = ctx.createLinearGradient(accLeft, 0, accLeft + accBarW, 0);
        pbGrad.addColorStop(0, isMe ? '#7dd3fc' : '#f472b6');
        pbGrad.addColorStop(0.6, '#fde047');
        pbGrad.addColorStop(1, '#f59e0b');
        ctx.fillStyle = pbGrad;
        ctx.fill();
      }

      // Middle divider
      ctx.strokeStyle = 'rgba(232, 199, 123, 0.16)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(colX + 20, colY + 228);
      ctx.lineTo(colX + colW - 20, colY + 228);
      ctx.stroke();

      // Score & Max Combo row
      const midColX = colX + colW * 0.52;
      const scoreCellMaxW = midColX - colX - 34;
      const comboCellMaxW = colX + colW - midColX - 34;
      ctx.beginPath();
      ctx.moveTo(midColX, colY + 244);
      ctx.lineTo(midColX, colY + 330);
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.font = `700 18px ${FONT_SANS}`;
      ctx.fillStyle = 'rgba(216, 206, 190, 0.78)';
      ctx.fillText(
        fitTextWithEllipsis(ctx, compactDuetMetricLabel(pt('resultScoreLabel', loc)), scoreCellMaxW),
        colX + 24,
        colY + 260,
        scoreCellMaxW,
      );
      const pScoreStr = pScore.toLocaleString('en-US');
      ctx.font = `900 ${pScoreStr.length > 8 ? 30 : 36}px ${FONT_NUM}`;
      ctx.fillStyle = '#fff9eb';
      ctx.fillText(pScoreStr, colX + 24, colY + 306, scoreCellMaxW);

      ctx.font = `700 18px ${FONT_SANS}`;
      ctx.fillStyle = 'rgba(216, 206, 190, 0.78)';
      ctx.fillText(
        fitTextWithEllipsis(ctx, compactDuetMetricLabel(pt('resultComboLabel', loc)), comboCellMaxW),
        midColX + 20,
        colY + 260,
        comboCellMaxW,
      );
      const pComboStr = p.fullCombo ? `${pCombo} · FC` : `${pCombo}`;
      ctx.font = `900 36px ${FONT_NUM}`;
      ctx.fillStyle = p.fullCombo ? '#fde047' : '#f3e5c3';
      ctx.fillText(pComboStr, midColX + 20, colY + 306, comboCellMaxW);

      // Lower divider
      ctx.strokeStyle = 'rgba(232, 199, 123, 0.16)';
      ctx.beginPath();
      ctx.moveTo(colX + 20, colY + 346);
      ctx.lineTo(colX + colW - 20, colY + 346);
      ctx.stroke();

      // 4-Column Mini Judgement Strip
      const mPad = 20;
      const mGap = 10;
      const mW = (colW - mPad * 2 - mGap * 3) / 4;
      const mH = 132;
      const mY = colY + 364;
      const mTiles = [
        { label: 'PERF', value: pPerf, accent: '#fde047', bar: '#facc15', bg: 'rgba(250, 204, 21, 0.09)', border: 'rgba(250, 204, 21, 0.34)' },
        { label: 'GREAT', value: pGreat, accent: '#7dd3fc', bar: '#38bdf8', bg: 'rgba(56, 189, 248, 0.09)', border: 'rgba(56, 189, 248, 0.32)' },
        { label: 'GOOD', value: pGood, accent: '#6ee7b7', bar: '#10b981', bg: 'rgba(16, 185, 129, 0.09)', border: 'rgba(16, 185, 129, 0.30)' },
        { label: 'MISS', value: pMiss, accent: '#fda4af', bar: '#fb7185', bg: 'rgba(251, 113, 133, 0.09)', border: 'rgba(251, 113, 133, 0.28)' },
      ];
      for (let i = 0; i < mTiles.length; i++) {
        const mt = mTiles[i];
        const mx = colX + mPad + i * (mW + mGap);
        const mcx = mx + mW * 0.5;
        ctx.save();
        roundRectPath(ctx, mx, mY, mW, mH, 16);
        ctx.fillStyle = 'rgba(18, 17, 29, 0.88)';
        ctx.fill();
        ctx.fillStyle = mt.bg;
        ctx.fill();
        ctx.strokeStyle = mt.border;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        roundRectPath(ctx, mcx - 18, mY + 14, 36, 5, 2.5);
        ctx.fillStyle = mt.bar;
        ctx.fill();

        ctx.font = `800 14px ${FONT_NUM}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = mt.accent;
        ctx.fillText(mt.label, mcx, mY + 42);

        ctx.font = `900 38px ${FONT_NUM}`;
        ctx.fillStyle = '#fffdf8';
        ctx.fillText(String(mt.value), mcx, mY + 94, mW - 10);
        ctx.restore();
      }

      ctx.restore();
    };

    drawDuetPlayerColumn(60, hostP, isZhLoc ? '我的演奏' : 'MY PLAY', true);
    drawDuetPlayerColumn(60 + colW + colGap, peerP, isZhLoc ? '搭档演奏' : 'PARTNER', false);
  } else {
  // ---------------------------------------------------------------------------
  // 5) XL Grade Emblem + Giant Accuracy % + Dual Score/Combo Hero Card (960 x 346)
  // ---------------------------------------------------------------------------
  const heroRowX = 60;
  const heroRowY = 1134;
  const heroRowW = 960;
  const heroRowH = 346;

  ctx.save();
  roundRectPath(ctx, heroRowX, heroRowY, heroRowW, heroRowH, 30);
  const rowBg = ctx.createLinearGradient(heroRowX, heroRowY, heroRowX, heroRowY + heroRowH);
  rowBg.addColorStop(0, 'rgba(24, 22, 36, 0.88)');
  rowBg.addColorStop(1, 'rgba(14, 13, 22, 0.94)');
  ctx.fillStyle = rowBg;
  ctx.fill();
  ctx.strokeStyle = 'rgba(232, 199, 123, 0.30)';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 5a) Top-Left: Radiant Double-Ring XL Grade Emblem
  const gx = heroRowX + 144;
  const gy = heroRowY + 114;

  const gHalo = ctx.createRadialGradient(gx, gy, 22, gx, gy, 118);
  gHalo.addColorStop(0, palette.halo);
  gHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = gHalo;
  ctx.beginPath();
  ctx.arc(gx, gy, 118, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(gx, gy, 84, 0, Math.PI * 2);
  const coreGrad = ctx.createRadialGradient(gx, gy - 24, 12, gx, gy, 84);
  coreGrad.addColorStop(0, '#232034');
  coreGrad.addColorStop(1, '#0e0d17');
  ctx.fillStyle = coreGrad;
  ctx.fill();

  ctx.save();
  ctx.shadowColor = palette.glow;
  ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.arc(gx, gy, 92, 0, Math.PI * 2);
  const ringGrad = ctx.createLinearGradient(gx, gy - 92, gx, gy + 92);
  ringGrad.addColorStop(0, palette.top);
  ringGrad.addColorStop(0.5, palette.mid);
  ringGrad.addColorStop(1, palette.bot);
  ctx.strokeStyle = ringGrad;
  ctx.lineWidth = 4.2;
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.arc(gx, gy, 78, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 250, 232, 0.26)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  ctx.save();
  const gradeFontPx = gradeNorm.length >= 2 ? 84 : 98;
  ctx.font = `900 ${gradeFontPx}px ${FONT_NUM}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = palette.glow;
  ctx.shadowBlur = 20;
  const gTextGrad = ctx.createLinearGradient(gx, gy - 46, gx, gy + 46);
  gTextGrad.addColorStop(0, palette.top);
  gTextGrad.addColorStop(0.52, palette.mid);
  gTextGrad.addColorStop(1, palette.bot);
  ctx.fillStyle = gTextGrad;
  ctx.fillText(gradeNorm, gx + (gradeNorm.length >= 2 ? 2 : 0), gy - 2);
  ctx.restore();

  ctx.save();
  roundRectPath(ctx, gx - 38, gy + 72, 76, 26, 13);
  ctx.fillStyle = '#12111d';
  ctx.fill();
  ctx.strokeStyle = palette.ring;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.font = `800 13px ${FONT_NUM}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.top;
  ctx.fillText('RANK', gx, gy + 85.5);
  ctx.restore();

  // Upper vertical divider
  ctx.strokeStyle = 'rgba(232, 199, 123, 0.18)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(heroRowX + 286, heroRowY + 30);
  ctx.lineTo(heroRowX + 286, heroRowY + 204);
  ctx.stroke();

  // 5b) Top-Right: Giant Accuracy Readout + Wide Precision Bar
  const accX = heroRowX + 324;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.font = `800 22px ${FONT_SANS}`;
  ctx.fillStyle = 'rgba(232, 199, 123, 0.84)';
  ctx.fillText(pt('resultAccLabel', loc), accX, heroRowY + 52);

  const accStr = `${accPct.toFixed(1)}%`;
  ctx.font = `900 106px ${FONT_NUM}`;
  const accGrad = ctx.createLinearGradient(0, heroRowY + 76, 0, heroRowY + 172);
  accGrad.addColorStop(0, '#fffef8');
  accGrad.addColorStop(0.6, '#fde9a8');
  accGrad.addColorStop(1, '#e5b349');
  ctx.fillStyle = accGrad;
  ctx.shadowColor = 'rgba(253, 224, 71, 0.26)';
  ctx.shadowBlur = 16;
  ctx.fillText(accStr, accX, heroRowY + 126, 580);
  ctx.shadowBlur = 0;

  const barW = 572;
  const barH = 12;
  const barY = heroRowY + 194;
  roundRectPath(ctx, accX, barY, barW, barH, barH * 0.5);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.fill();
  const fillW = Math.max(barH, Math.round((accPct / 100) * barW));
  if (accPct > 0) {
    roundRectPath(ctx, accX, barY, fillW, barH, barH * 0.5);
    const barGrad = ctx.createLinearGradient(accX, 0, accX + barW, 0);
    barGrad.addColorStop(0, '#7dd3fc');
    barGrad.addColorStop(0.55, '#fde047');
    barGrad.addColorStop(1, '#f59e0b');
    ctx.fillStyle = barGrad;
    ctx.fill();
  }
  ctx.restore();

  // Middle horizontal separator across hero card
  ctx.strokeStyle = 'rgba(232, 199, 123, 0.18)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(heroRowX + 34, heroRowY + 228);
  ctx.lineTo(heroRowX + heroRowW - 34, heroRowY + 228);
  ctx.stroke();

  // Lower vertical divider between Score and Max Combo
  const botMidX = heroRowX + heroRowW * 0.5;
  ctx.beginPath();
  ctx.moveTo(botMidX, heroRowY + 244);
  ctx.lineTo(botMidX, heroRowY + heroRowH - 20);
  ctx.stroke();

  // 5c) Lower-Left: Total Score
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const scoreX = heroRowX + 44;
  ctx.font = `700 20px ${FONT_SANS}`;
  ctx.fillStyle = 'rgba(216, 206, 190, 0.78)';
  ctx.fillText(pt('resultScoreLabel', loc), scoreX, heroRowY + 260, 412);

  const scoreStr = scoreVal.toLocaleString('en-US');
  ctx.font = `900 ${scoreStr.length > 9 ? 42 : 50}px ${FONT_NUM}`;
  ctx.fillStyle = '#fff9eb';
  ctx.fillText(scoreStr, scoreX, heroRowY + 308, 412);

  // 5d) Lower-Right: Max Combo
  const comboX = botMidX + 44;
  ctx.font = `700 20px ${FONT_SANS}`;
  ctx.fillStyle = 'rgba(216, 206, 190, 0.78)';
  ctx.fillText(pt('resultComboLabel', loc), comboX, heroRowY + 260, 400);

  const comboStr = input.fullCombo ? `${maxComboVal} · FC` : `${maxComboVal}`;
  ctx.font = `900 50px ${FONT_NUM}`;
  ctx.fillStyle = input.fullCombo ? '#fde047' : '#f3e5c3';
  ctx.fillText(comboStr, comboX, heroRowY + 308, 400);
  ctx.restore();

  ctx.restore();

  // ---------------------------------------------------------------------------
  // 6) 4-Column XL Judgement Strip (PERFECT / GREAT / GOOD / MISS)
  // ---------------------------------------------------------------------------
  const stripX = 60;
  const stripY = 1498;
  const stripW = 960;
  const tileGap = 20;
  const tileW = (stripW - tileGap * 3) / 4;
  const tileH = 224;

  const tiles: ReadonlyArray<{
    label: string;
    value: number;
    accent: string;
    bar: string;
    bg: string;
    border: string;
  }> = [
    {
      label: 'PERFECT',
      value: perfectVal,
      accent: '#fde047',
      bar: '#facc15',
      bg: 'rgba(250, 204, 21, 0.09)',
      border: 'rgba(250, 204, 21, 0.34)',
    },
    {
      label: 'GREAT',
      value: greatVal,
      accent: '#7dd3fc',
      bar: '#38bdf8',
      bg: 'rgba(56, 189, 248, 0.09)',
      border: 'rgba(56, 189, 248, 0.32)',
    },
    {
      label: 'GOOD',
      value: goodVal,
      accent: '#6ee7b7',
      bar: '#10b981',
      bg: 'rgba(16, 185, 129, 0.09)',
      border: 'rgba(16, 185, 129, 0.30)',
    },
    {
      label: 'MISS',
      value: missVal,
      accent: '#fda4af',
      bar: '#fb7185',
      bg: 'rgba(251, 113, 133, 0.09)',
      border: 'rgba(251, 113, 133, 0.28)',
    },
  ];

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const tx = stripX + i * (tileW + tileGap);
    const tcx = tx + tileW * 0.5;

    ctx.save();
    roundRectPath(ctx, tx, stripY, tileW, tileH, 26);
    ctx.fillStyle = 'rgba(18, 17, 29, 0.88)';
    ctx.fill();
    ctx.fillStyle = t.bg;
    ctx.fill();
    ctx.strokeStyle = t.border;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Top luminous indicator bar
    roundRectPath(ctx, tcx - 32, stripY + 22, 64, 6, 3);
    ctx.fillStyle = t.bar;
    ctx.fill();

    // Judgement label
    ctx.font = `800 22px ${FONT_NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = t.accent;
    ctx.fillText(t.label, tcx, stripY + 62);

    // XL tabular integer readout
    ctx.font = `900 66px ${FONT_NUM}`;
    ctx.fillStyle = '#fffdf8';
    ctx.shadowColor = t.border;
    ctx.shadowBlur = 12;
    ctx.fillText(String(t.value), tcx, stripY + 148, tileW - 24);
    ctx.restore();
  }
  }

  // ---------------------------------------------------------------------------
  // 7) Clean Bottom Footer (ZERO URLs / Domains!)
  // ---------------------------------------------------------------------------
  ctx.save();
  const fRule = ctx.createLinearGradient(60, 0, POSTER_W - 60, 0);
  fRule.addColorStop(0, 'rgba(232, 199, 123, 0)');
  fRule.addColorStop(0.18, 'rgba(232, 199, 123, 0.28)');
  fRule.addColorStop(0.82, 'rgba(232, 199, 123, 0.28)');
  fRule.addColorStop(1, 'rgba(232, 199, 123, 0)');
  ctx.strokeStyle = fRule;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(60, 1766);
  ctx.lineTo(POSTER_W - 60, 1766);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.font = `800 26px ${FONT_SANS}`;
  ctx.fillStyle = 'rgba(238, 210, 146, 0.90)';
  ctx.fillText(pt('resultPosterFooter', loc), 68, 1818);

  ctx.textAlign = 'right';
  ctx.font = `600 24px ${FONT_NUM}`;
  ctx.fillStyle = 'rgba(196, 190, 178, 0.78)';
  ctx.fillText(formatDisplayTimestamp(playedAt), POSTER_W - 68, 1818);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

function pngDataUrlToBlob(dataUrl: string): Blob {
  const prefix = 'data:image/png;base64,';
  const trimmed = dataUrl.trim();
  if (!trimmed.startsWith(prefix)) {
    throw new Error(pt('posterPngOnlyErr'));
  }
  const b64 = trimmed.slice(prefix.length).replace(/\s+/g, '');
  const bin = window.atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'image/png' });
}

/**
 * Saves the rendered PNG poster directly to the user's Desktop in Tauri
 * (using `skill_save_png` with `{ dataUrl, filename }`), or triggers a clean
 * browser download in web preview mode.
 */
interface AndroidPosterBridge {
  savePosterPngBase64?: (filename: string, dataUrl: string) => string;
  sharePosterPngBase64?: (filename: string, dataUrl: string) => boolean;
}

function getAndroidPosterBridge(): AndroidPosterBridge | null {
  if (typeof window === 'undefined') return null;
  const host = (window as unknown as { KuroAndroidHost?: AndroidPosterBridge }).KuroAndroidHost;
  return host && (typeof host.savePosterPngBase64 === 'function' || typeof host.sharePosterPngBase64 === 'function')
    ? host
    : null;
}

export async function savePianoResultPosterToDesktop(
  dataUrl: string,
  pieceTitle: string,
): Promise<SavePianoResultPosterResult> {
  const safeTitle = sanitizePieceTitleForFilename(pieceTitle);
  const stamp = formatFilenameStamp(new Date());
  const filename = `KuroCat-${pt('resultFilenamePrefix')}-${safeTitle}-${stamp}.png`;

  const androidHost = getAndroidPosterBridge();
  if (androidHost?.savePosterPngBase64) {
    try {
      const savedPath = androidHost.savePosterPngBase64(filename, dataUrl);
      if (savedPath) {
        return {
          ok: true,
          path: savedPath,
          filename,
          method: 'desktop',
        };
      }
      return {
        ok: false,
        filename,
        method: 'desktop',
        error: pt('posterAlbumErr'),
      };
    } catch (err) {
      return {
        ok: false,
        filename,
        method: 'desktop',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (isTauriRuntime()) {
    const tauriFilename = buildAsciiTauriFilename(safeTitle, stamp);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const savedPath = await invoke<string>('skill_save_png', {
        dataUrl,
        filename: tauriFilename,
      });
      const actualFilename = savedPath.split(/[\\/]/).pop() || tauriFilename;
      return {
        ok: true,
        path: savedPath,
        filename: actualFilename,
        method: 'desktop',
      };
    } catch (err) {
      return {
        ok: false,
        filename,
        method: 'desktop',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  try {
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return {
      ok: true,
      filename,
      method: 'download',
    };
  } catch (err) {
    return {
      ok: false,
      filename,
      method: 'download',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Copies the rendered PNG poster to the system clipboard via Tauri `skill_copy_png`
 * (`{ dataUrl }`), or via Web Clipboard API (`ClipboardItem`) in browser preview.
 */
export async function copyPianoResultPoster(dataUrl: string, pieceTitle = 'recital'): Promise<boolean> {
  if (!dataUrl || !dataUrl.trim().startsWith('data:image/png;base64,')) {
    return false;
  }

  const androidHost = getAndroidPosterBridge();
  if (androidHost?.sharePosterPngBase64) {
    try {
      const safeTitle = sanitizePieceTitleForFilename(pieceTitle);
      const stamp = formatFilenameStamp(new Date());
      return Boolean(androidHost.sharePosterPngBase64(`KuroCat-${pt('resultFilenamePrefix')}-${safeTitle}-${stamp}.png`, dataUrl));
    } catch {
      return false;
    }
  }

  if (isTauriRuntime()) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('skill_copy_png', { dataUrl });
      return true;
    } catch {
      // Fall through to browser clipboard attempt below
    }
  }

  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof ClipboardItem !== 'undefined'
    ) {
      const blob = pngDataUrlToBlob(dataUrl);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return true;
    }
  } catch {
    // ignore clipboard errors
  }

  return false;
}
