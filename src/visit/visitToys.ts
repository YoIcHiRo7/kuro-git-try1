import { catAudio } from '../audio';
import { drawRoundRect } from '../roundRectCompat';

export type VisitTreatFlavor = 'chicken' | 'salmon' | 'lobster';

export interface StickyNoteRecord {
  fromNick: string;
  text: string;
  gift: string;
  createdAt: number;
}

const STICKY_NOTE_STORAGE_KEY = 'kurocat_visit_sticky_note_v1';

export const TREAT_FLAVOR_META: Record<VisitTreatFlavor, { label: string; emoji: string; color: string }> = {
  chicken: { label: '鲜鸡肉', emoji: '🍗', color: '#fde68a' },
  salmon: { label: '三文鱼', emoji: '🍣', color: '#fda4af' },
  lobster: { label: '小龙虾', emoji: '🦞', color: '#fb923c' },
};

export function loadPersistedStickyNote(): StickyNoteRecord | null {
  try {
    const raw = localStorage.getItem(STICKY_NOTE_STORAGE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw) as Partial<StickyNoteRecord>;
    if (typeof obj.text !== 'string' || !obj.text.trim()) return null;
    return {
      fromNick: typeof obj.fromNick === 'string' && obj.fromNick ? obj.fromNick.slice(0, 16) : '好友',
      text: obj.text.slice(0, 36),
      gift: typeof obj.gift === 'string' ? obj.gift.slice(0, 8) : '📝',
      createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function savePersistedStickyNote(note: StickyNoteRecord | null): void {
  try {
    if (!note) localStorage.removeItem(STICKY_NOTE_STORAGE_KEY);
    else localStorage.setItem(STICKY_NOTE_STORAGE_KEY, JSON.stringify(note));
  } catch {
    // ignore storage errors
  }
}

/** Plays floating animated treat stick feeding FX + authentic licking audio! */
export function playTreatStickFx(
  container: HTMLElement,
  flavor: VisitTreatFlavor,
  targetLeftPct: number,
  targetEngine: { applyRemotePet: (zone: 'head' | 'chin', petX?: number) => void } | null,
): void {
  const meta = TREAT_FLAVOR_META[flavor] ?? TREAT_FLAVOR_META.salmon;
  const el = document.createElement('div');
  el.className = 'visit-treat-fx';
  el.style.left = `${targetLeftPct}%`;
  el.innerHTML = `<span class="vtf-stick" style="border-color:${meta.color}">${meta.emoji} ${meta.label}猫条</span>`;
  container.appendChild(el);

  targetEngine?.applyRemotePet('chin', 0);
  catAudio.playTreatLick();
  window.setTimeout(() => {
    targetEngine?.applyRemotePet('chin', 0.25);
    catAudio.playTreatLick();
  }, 420);
  window.setTimeout(() => {
    targetEngine?.applyRemotePet('chin', -0.2);
    catAudio.playTreatFinish();
  }, 880);
  window.setTimeout(() => el.remove(), 1750);
}

/** Physics-driven bouncy red yarn ball batted back & forth between host and guest cats! */
export class VisitYarnBallController {
  private readonly ballEl: HTMLElement;
  private raf = 0;
  private active = false;
  private xPct = 50;
  private yPct = 66;
  private vx = 38;
  private vy = -65;
  private rot = 0;
  private remainingSec = 0;
  private lastTs = 0;
  private hostX = 40;
  private guestX = 72;
  private onBat?: (side: 'host' | 'guest') => void;

  constructor(ballEl: HTMLElement, onClickBat: () => void) {
    this.ballEl = ballEl;
    this.ballEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      onClickBat();
    });
  }

  public isActive(): boolean {
    return this.active;
  }

  public launch(
    hostPct: number,
    guestPct: number,
    initialDir: 1 | -1,
    onBat: (side: 'host' | 'guest') => void,
  ): void {
    this.hostX = hostPct;
    this.guestX = guestPct;
    this.onBat = onBat;
    this.xPct = (hostPct + guestPct) * 0.5;
    this.yPct = 44;
    this.vx = initialDir * 44;
    this.vy = -52;
    this.remainingSec = 8.5;
    this.ballEl.classList.remove('hidden');
    if (!this.active) {
      this.active = true;
      this.lastTs = performance.now();
      this.raf = requestAnimationFrame(this.step);
    }
    catAudio.playSoftLand();
  }

  public bat(dir?: 1 | -1): void {
    if (!this.active) return;
    const nextDir = dir ?? (this.vx >= 0 ? -1 : 1);
    this.vx = nextDir * (42 + Math.random() * 14);
    this.vy = -(58 + Math.random() * 18);
    this.remainingSec = Math.max(this.remainingSec, 5.5);
    catAudio.playSoftLand();
  }

  public stop(): void {
    this.active = false;
    if (this.raf) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
    this.ballEl.classList.add('hidden');
  }

  private readonly step = (now: number): void => {
    if (!this.active) return;
    const dt = Math.min(0.05, Math.max(0.004, (now - this.lastTs) / 1000));
    this.lastTs = now;
    this.remainingSec -= dt;
    if (this.remainingSec <= 0) {
      this.stop();
      return;
    }

    const minX = Math.min(this.hostX, this.guestX) - 4;
    const maxX = Math.max(this.hostX, this.guestX) + 4;
    const floorY = 74;

    this.vy += 175 * dt; // Gravity
    this.xPct += this.vx * dt;
    this.yPct += this.vy * dt;
    this.rot = (this.rot + this.vx * dt * 6.5) % 360;

    if (this.yPct >= floorY) {
      this.yPct = floorY;
      this.vy = -Math.max(40, Math.abs(this.vy) * 0.78);
      catAudio.playSoftLand();
    }

    if (this.xPct <= minX && this.vx < 0) {
      this.xPct = minX;
      this.vx = Math.abs(this.vx) * 0.96 + 4;
      this.vy = -56;
      const side: 'host' | 'guest' = this.hostX <= this.guestX ? 'host' : 'guest';
      this.onBat?.(side);
    } else if (this.xPct >= maxX && this.vx > 0) {
      this.xPct = maxX;
      this.vx = -(Math.abs(this.vx) * 0.96 + 4);
      this.vy = -56;
      const side: 'host' | 'guest' = this.hostX >= this.guestX ? 'host' : 'guest';
      this.onBat?.(side);
    }

    this.ballEl.style.left = `${this.xPct.toFixed(1)}%`;
    this.ballEl.style.top = `${this.yPct.toFixed(1)}%`;
    this.ballEl.style.transform = `translate(-50%, -50%) rotate(${this.rot.toFixed(1)}deg)`;
    this.raf = requestAnimationFrame(this.step);
  };
}

function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => reject(e);
    img.src = url;
  });
}

export interface DualPolaroidOptions {
  hostDataUrl: string | null;
  guestDataUrl: string | null;
  hostShiftPct: number;
  guestShiftPct: number;
  guestScale: number;
  isPianoScene: boolean;
  hostName: string;
  guestName: string;
}

/**
 * Composites BOTH live 3D cats into an adorable warm-ivory Polaroid memory card (680×800 PNG)
 * and copies it directly to the OS clipboard!
 */
export async function buildDualCatPolaroid(opts: DualPolaroidOptions): Promise<{
  dataUrl: string;
  blob: Blob | null;
  copied: boolean;
}> {
  const W = 680;
  const H = 800;
  const pad = 34;
  const photoW = W - pad * 2;
  const photoH = 590;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  // 1. Warm ivory Polaroid paper frame
  ctx.fillStyle = '#fbf8f1';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(180, 165, 138, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, W - 2, H - 2);

  // 2. Cozy dark-studio / concert spotlight photo backdrop
  ctx.save();
  ctx.beginPath();
  drawRoundRect(ctx, pad, pad, photoW, photoH, 14);
  ctx.clip();

  const bg = ctx.createRadialGradient(
    pad + photoW * 0.5,
    pad + photoH * 0.42,
    40,
    pad + photoW * 0.5,
    pad + photoH * 0.52,
    photoW * 0.85,
  );
  if (opts.isPianoScene) {
    bg.addColorStop(0, '#2a2235');
    bg.addColorStop(0.55, '#151421');
    bg.addColorStop(1, '#0b0c14');
  } else {
    bg.addColorStop(0, '#232838');
    bg.addColorStop(0.6, '#141824');
    bg.addColorStop(1, '#0d1018');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(pad, pad, photoW, photoH);

  // Subtle golden bokeh stars
  ctx.fillStyle = 'rgba(248, 223, 149, 0.16)';
  for (let i = 0; i < 18; i++) {
    const sx = pad + ((i * 173 + 47) % photoW);
    const sy = pad + ((i * 97 + 29) % (photoH * 0.6));
    const r = 1.5 + (i % 3) * 1.4;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 3. Draw Host & Guest 3D renders aligned cleanly in the Polaroid frame
  const drawLayer = async (url: string | null, shiftPct: number, scale: number) => {
    if (!url) return;
    try {
      const img = await loadImg(url);
      const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      let drawH = photoH * 0.86 * scale;
      let drawW = drawH * aspect;
      if (drawW > photoW * 0.92 * scale) {
        drawW = photoW * 0.92 * scale;
        drawH = drawW / aspect;
      }
      const cx = pad + photoW * 0.5 + (shiftPct / 100) * (photoW * 0.52);
      const cy = pad + photoH * 0.56;
      ctx.drawImage(img, cx - drawW * 0.5, cy - drawH * 0.5, drawW, drawH);
    } catch {
      // skip if one layer unavailable
    }
  };

  if (opts.isPianoScene) {
    await drawLayer(opts.hostDataUrl, 0, 1.0);
    await drawLayer(opts.guestDataUrl, 0, 1.0);
  } else {
    await drawLayer(opts.hostDataUrl, opts.hostShiftPct, 0.96);
    await drawLayer(opts.guestDataUrl, opts.guestShiftPct, opts.guestScale * 0.96);
  }

  // Subtle corner pill inside photo
  ctx.fillStyle = 'rgba(12, 15, 22, 0.62)';
  ctx.beginPath();
  drawRoundRect(ctx, pad + 14, pad + 14, opts.isPianoScene ? 148 : 136, 28, 999);
  ctx.fill();
  ctx.fillStyle = '#fde68a';
  ctx.font = '700 13px "Microsoft YaHei UI", "PingFang SC", sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(opts.isPianoScene ? '🎹 3D 钢琴合弹' : '🐾 桌面双猫串门', pad + 26, pad + 28);
  ctx.restore();

  // 4. Polaroid handwritten-style caption footer
  const now = new Date();
  const dateStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
  ctx.fillStyle = '#27231d';
  ctx.font = '800 28px "Microsoft YaHei UI", "PingFang SC", sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`${opts.hostName}  ×  ${opts.guestName}`, pad + 6, pad + photoH + 66);

  ctx.fillStyle = '#78716c';
  ctx.font = '600 16px ui-monospace, Consolas, "Microsoft YaHei UI", sans-serif';
  ctx.fillText(`KuroCat · ${dateStr}`, pad + 6, pad + photoH + 102);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#c2933b';
  ctx.font = '700 16px "Microsoft YaHei UI", "PingFang SC", sans-serif';
  ctx.fillText('✨ 双猫纪念拍立得', W - pad - 6, pad + photoH + 102);

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  let copied = false;
  if (blob && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copied = true;
    } catch {
      copied = false;
    }
  }
  return { dataUrl, blob, copied };
}
