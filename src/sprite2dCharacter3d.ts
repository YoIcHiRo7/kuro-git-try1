import * as THREE from 'three';
import type { Character3DAdapter, Character3DFrameState } from './customCharacterTypes';
import type { Sprite2DLayerKey, Sprite2DSpec } from './wardrobeTypes';
import dafeiyuIdleUrl from './assets/dafeiyu/notail_idle.webp';
import dafeiyuBlinkUrl from './assets/dafeiyu/notail_blink.webp';
import dafeiyuShyUrl from './assets/dafeiyu/notail_shy.webp';
import dafeiyuHappyUrl from './assets/dafeiyu/notail_happy2.webp';

export type Sprite2DCharacter3DInput =
  | { kind: 'sprite_2d'; id: string; sprite2d: Sprite2DSpec }
  | { kind: 'dafeiyu_2d'; id: 'dafeiyu' };

const CANVAS_SIZE = 512;
const STANDEE_HEIGHT = 1.56;
const REDRAW_MIN_INTERVAL_MS = 42;

const MULTI_LAYER_KEYS: readonly Sprite2DLayerKey[] = [
  'leftPaw',
  'rightPaw',
  'leftPawDown',
  'rightPawDown',
  'leftPawMouse',
  'tail',
  'eyes',
];

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

type DaFeiYuExpr = 'idle' | 'blink' | 'shy' | 'happy';

/**
 * Lightweight 3D standee adapter for 2D characters inside KuroCat's 3D scenes
 * (Dual Fishing, Dual Cat Cafe, Visit Guest window, etc.):
 * - `sprite_2d`: composites Skin Plaza layered / animeChibi `Sprite2DSpec` sprites onto a crisp CanvasTexture.
 * - `dafeiyu_2d`: composites built-in DaFeiYu (大肥鱼) sprites + ocean-blue whale tail & chibi hands.
 *
 * Uses self-lit `MeshBasicMaterial` (KuroCatEngine3D's scene has no global lights) and strictly
 * phase-accumulated animation clocks (no `elapsed * dynamicFreq` glitches).
 */
export class Sprite2DCharacter3DAdapter implements Character3DAdapter {
  public readonly id: string;
  public readonly root = new THREE.Group();

  private readonly input: Sprite2DCharacter3DInput;
  private readonly onLoaded?: () => void;
  private readonly cardGroup = new THREE.Group();
  private readonly planeGeo: THREE.PlaneGeometry;
  private readonly planeMat: THREE.MeshBasicMaterial;
  private readonly planeMesh: THREE.Mesh;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly texture: THREE.CanvasTexture;

  private readonly spriteImages = new Map<Sprite2DLayerKey, HTMLImageElement>();
  private readonly dafeiyuImages: Partial<Record<DaFeiYuExpr, HTMLImageElement>> = {};
  private readonly trackedImages: HTMLImageElement[] = [];
  private readonly hasMultiLayerParts: boolean;

  private visible = false;
  private ready = false;
  private disposed = false;
  private dirty = true;
  private lastDrawAt = -1;
  private lastDrawSig = '';

  // Strictly phase-accumulated clocks (zero elapsed * dynamicFreq glitches)
  private breathPhase = 0;
  private tailPhase = 0;
  private leftTap = 0;
  private rightTap = 0;
  private leftKickUntil = 0;
  private rightKickUntil = 0;
  private boopBounce = 0;

  constructor(input: Sprite2DCharacter3DInput, onLoaded?: () => void) {
    this.input = input;
    this.id = input.id;
    this.onLoaded = onLoaded;
    this.root.name = `Sprite2DCharacter3D_${input.kind}_${input.id}`;
    this.root.visible = false;

    this.hasMultiLayerParts =
      input.kind === 'sprite_2d' &&
      !input.sprite2d.animeChibi?.enabled &&
      MULTI_LAYER_KEYS.some((k) => {
        const ref = input.sprite2d.layers?.[k];
        return Boolean(ref && (ref.dataUrl || ref.url));
      });

    this.canvas = document.createElement('canvas');
    this.canvas.width = CANVAS_SIZE;
    this.canvas.height = CANVAS_SIZE;
    this.ctx = this.canvas.getContext('2d');

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;

    this.planeGeo = new THREE.PlaneGeometry(STANDEE_HEIGHT, STANDEE_HEIGHT);
    this.planeMat = new THREE.MeshBasicMaterial({
      map: this.texture,
      transparent: true,
      alphaTest: 0.04,
      side: THREE.DoubleSide,
      depthWrite: true,
    });
    this.planeMesh = new THREE.Mesh(this.planeGeo, this.planeMat);
    // Anchor bottom cleanly at y = 0 inside cardGroup so breathing & tilt pivot from the base
    this.planeMesh.position.set(0, STANDEE_HEIGHT * 0.5, 0);
    this.cardGroup.add(this.planeMesh);
    this.root.add(this.cardGroup);

    if (input.kind === 'dafeiyu_2d') {
      // Immediately ready with a charming chibi placeholder until bundled webp sprites finish decoding
      this.ready = true;
      this.redrawDaFeiYu('idle', 0, 0, 0, 0, 0);
      this.loadDaFeiYuSprites();
    } else {
      this.applySprite2DAspect(input.sprite2d, null);
      this.loadSprite2DLayers(input.sprite2d);
    }
  }

  private applySprite2DAspect(spec: Sprite2DSpec, baseImg: HTMLImageElement | null): void {
    if (spec.animeChibi?.enabled) {
      this.planeMesh.scale.set(1, 1, 1);
      return;
    }
    let aspect = 1;
    if (spec.canvasWidth && spec.canvasHeight && spec.canvasHeight > 0) {
      aspect = spec.canvasWidth / spec.canvasHeight;
    } else if (!this.hasMultiLayerParts && baseImg && baseImg.naturalWidth > 0 && baseImg.naturalHeight > 0) {
      aspect = baseImg.naturalWidth / baseImg.naturalHeight;
    }
    this.planeMesh.scale.set(clampNum(aspect, 0.62, 1.55), 1, 1);
  }

  private loadDaFeiYuSprites(): void {
    const entries: ReadonlyArray<readonly [DaFeiYuExpr, string]> = [
      ['idle', dafeiyuIdleUrl],
      ['blink', dafeiyuBlinkUrl],
      ['shy', dafeiyuShyUrl],
      ['happy', dafeiyuHappyUrl],
    ];
    for (const [key, src] of entries) {
      const img = new Image();
      img.decoding = 'async';
      this.trackedImages.push(img);
      img.onload = () => {
        if (this.disposed) return;
        this.dafeiyuImages[key] = img;
        this.dirty = true;
        if (key === 'idle') {
          this.redrawDaFeiYu('idle', 0, 0, 0, 0, 0);
          this.onLoaded?.();
        }
      };
      img.onerror = () => {
        // Keep charming procedural fallback if an image fails to load
      };
      img.src = src;
    }
  }

  private loadSprite2DLayers(spec: Sprite2DSpec): void {
    const layers = spec.layers || {};
    for (const [k, ref] of Object.entries(layers)) {
      if (!ref) continue;
      const src = ref.dataUrl || ref.url;
      if (!src) continue;
      const layerKey = k as Sprite2DLayerKey;
      const img = new Image();
      img.decoding = 'async';
      if (!src.startsWith('data:')) {
        img.crossOrigin = 'anonymous';
      }
      this.trackedImages.push(img);
      img.onload = () => {
        if (this.disposed) return;
        this.spriteImages.set(layerKey, img);
        if (layerKey === 'base') {
          this.applySprite2DAspect(spec, img);
        }
        this.ready = true;
        this.dirty = true;
        this.root.visible = this.visible && this.ready;
        this.redrawSprite2D(spec, 0, 0, 0, 0, 0, 0, 0, 0);
        this.onLoaded?.();
      };
      img.onerror = () => {
        // Ignore individual broken optional layers
      };
      img.src = src;
    }
  }

  public isReady(): boolean {
    return this.ready && !this.disposed;
  }

  public setVisible(visible: boolean): void {
    this.visible = visible && !this.disposed;
    this.root.visible = this.visible && this.ready;
  }

  public isAnimating(): boolean {
    return this.leftTap > 0.03 || this.rightTap > 0.03 || this.boopBounce > 0.03;
  }

  public onKeyDown(_worldTarget: THREE.Vector3, side: -1 | 1): void {
    const now = performance.now();
    if (side < 0) this.leftKickUntil = now + 140;
    else this.rightKickUntil = now + 140;
  }

  public onTapZone(_zone: 'nose' | 'chin' | 'tail' | 'head' | 'body'): void {
    this.boopBounce = 1;
  }

  public update(state: Character3DFrameState): void {
    if (!this.visible || !this.ready || this.disposed) return;

    const dt = Math.min(0.05, Math.max(0.001, state.dt));
    const now = performance.now();

    const breathFreq = state.sleepAmt > 0.35 ? 1.35 : 2.35;
    const tailFreq = state.sleepAmt > 0.35 ? 1.1 : 3.0;
    this.breathPhase = (this.breathPhase + dt * breathFreq) % (Math.PI * 2);
    this.tailPhase = (this.tailPhase + dt * tailFreq) % (Math.PI * 2);
    this.boopBounce = Math.max(0, this.boopBounce - dt * 3.8);

    // Follow KuroCat's world root transform (boat seat, cafe counter, visit guest window, scruff drag, edge-peek)
    this.root.position.copy(state.rootPos);
    this.root.rotation.copy(state.rootRot);
    this.root.scale.setScalar(state.rootScale);

    const leftActive =
      state.leftPawDown || state.leftPawMode === 'key' || state.leftPawMode === 'mouse' || now < this.leftKickUntil;
    const rightActive = state.rightPawDown || state.rightPawMode === 'key' || now < this.rightKickUntil;

    const rise = Math.min(1, dt * 34);
    const fall = Math.min(1, dt * 14);
    const lTarget = leftActive ? 1 : 0;
    const rTarget = rightActive ? 1 : 0;
    this.leftTap += (lTarget - this.leftTap) * (lTarget > this.leftTap ? rise : fall);
    this.rightTap += (rTarget - this.rightTap) * (rTarget > this.rightTap ? rise : fall);

    const breathAmp =
      this.input.kind === 'sprite_2d' ? clampNum(this.input.sprite2d.breathAmp ?? 0.025, 0.008, 0.06) : 0.024;
    const breath = Math.sin(this.breathPhase) * breathAmp * (1 + state.sleepAmt * 0.4);
    const sq = clampNum(state.squash * 0.055, -0.05, 0.085);
    const scruffStretch = state.scruffAmt * 0.065;
    const hopY =
      this.boopBounce * 0.065 +
      (state.petEnergy > 0.1 ? Math.abs(Math.sin(this.breathPhase * 2.2)) * 0.032 * state.petEnergy : 0) +
      state.bodyBob * 0.018;

    const peekTiltZ =
      state.peekAmt > 0.02
        ? (state.peekEdge === 'left' ? -0.14 : state.peekEdge === 'right' ? 0.14 : 0) * state.peekAmt
        : 0;

    this.cardGroup.position.set(0, hopY, 0);
    this.cardGroup.scale.set(
      1 - breath * 0.45 + sq * 0.55 - scruffStretch * 0.4,
      1 + breath - sq + scruffStretch,
      1,
    );
    this.cardGroup.rotation.set(
      clampNum(-state.lookY * 0.08, -0.12, 0.12) +
        state.sleepAmt * 0.06 +
        (this.leftTap + this.rightTap) * 0.025,
      clampNum(state.lookX * 0.16, -0.22, 0.22) + (this.rightTap - this.leftTap) * 0.035,
      (this.rightTap - this.leftTap) * 0.068 +
        state.scruffSwing * 0.16 * Math.max(0.25, state.scruffAmt) +
        peekTiltZ,
    );

    if (this.input.kind === 'dafeiyu_2d') {
      const expr: DaFeiYuExpr =
        state.privacyAmt > 0.35 || state.sleepAmt > 0.45
          ? 'blink'
          : state.happyAmt > 0.32 || state.petEnergy > 0.25
            ? 'happy'
            : state.crossAmt > 0.35 || state.boopAmt > 0.3
              ? 'shy'
              : state.blinkAmt > 0.48
                ? 'blink'
                : 'idle';
      const blush = clampNum(
        Math.max(state.happyAmt * 0.85, state.petEnergy * 0.9, state.typingEnergy * 0.6),
        0,
        1,
      );
      const tailStep = Math.round(Math.sin(this.tailPhase) * 6);
      const sig = `df:${expr}:${Math.round(this.leftTap * 10)}:${Math.round(this.rightTap * 10)}:${Math.round(state.privacyAmt * 5)}:${Math.round(blush * 5)}:${tailStep}`;
      if (this.dirty || (sig !== this.lastDrawSig && now - this.lastDrawAt >= REDRAW_MIN_INTERVAL_MS)) {
        this.dirty = false;
        this.lastDrawSig = sig;
        this.lastDrawAt = now;
        this.redrawDaFeiYu(expr, this.leftTap, this.rightTap, state.privacyAmt, blush, Math.sin(this.tailPhase));
      }
      return;
    }

    const spec = this.input.sprite2d;
    const exprBucket =
      state.privacyAmt > 0.35
        ? 'p'
        : state.sleepAmt > 0.45
          ? 's'
          : state.happyAmt > 0.32 || state.petEnergy > 0.25
            ? 'h'
            : state.blinkAmt > 0.48
              ? 'b'
              : 'i';
    const hasTail = this.spriteImages.has('tail');
    const hasEyes = this.spriteImages.has('eyes');
    const tailBucket = hasTail ? Math.round(Math.sin(this.tailPhase) * 6) : 0;
    const eyeBucketX = hasEyes ? Math.round(clampNum(state.lookX, -1, 1) * 5) : 0;
    const eyeBucketY = hasEyes ? Math.round(clampNum(state.lookY, -1, 1) * 5) : 0;
    const sig = `sp:${exprBucket}:${Math.round(this.leftTap * 10)}:${Math.round(this.rightTap * 10)}:${tailBucket}:${eyeBucketX}:${eyeBucketY}`;
    if (this.dirty || (sig !== this.lastDrawSig && now - this.lastDrawAt >= REDRAW_MIN_INTERVAL_MS)) {
      this.dirty = false;
      this.lastDrawSig = sig;
      this.lastDrawAt = now;
      this.redrawSprite2D(
        spec,
        state.lookX,
        state.lookY,
        state.privacyAmt,
        state.sleepAmt,
        Math.max(state.happyAmt, state.petEnergy),
        state.blinkAmt,
        this.leftTap,
        this.rightTap,
      );
    }
  }

  private drawLayerOnCanvas(
    ctx: CanvasRenderingContext2D,
    spec: Sprite2DSpec,
    key: Sprite2DLayerKey,
    boxSize: number,
    extraRotDeg = 0,
    extraDx = 0,
    extraDy = 0,
  ): void {
    const img = this.spriteImages.get(key);
    const ref = spec.layers[key];
    if (!img || !ref || !img.complete || img.naturalWidth <= 0) return;
    const scale = ref.scale ?? 1;
    const px = ((ref.pivotX ?? 0.5) - 0.5) * boxSize;
    const py = ((ref.pivotY ?? 0.5) - 0.5) * boxSize;
    ctx.save();
    ctx.translate(
      CANVAS_SIZE * 0.5 + (ref.x ?? 0) * boxSize * 0.5 + extraDx + px,
      CANVAS_SIZE * 0.5 + (ref.y ?? 0) * boxSize * 0.5 + extraDy + py,
    );
    if (extraRotDeg) ctx.rotate((extraRotDeg * Math.PI) / 180);
    ctx.scale(scale, scale);
    ctx.drawImage(img, -boxSize * 0.5 - px, -boxSize * 0.5 - py, boxSize, boxSize);
    ctx.restore();
  }

  private redrawSprite2D(
    spec: Sprite2DSpec,
    lookX: number,
    lookY: number,
    privacyAmt: number,
    sleepAmt: number,
    happyAmt: number,
    blinkAmt: number,
    leftTap: number,
    rightTap: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // Anime-chibi sprite_2d packages (e.g. 奶糖) use portrait base/blink/happy sprites + curved sleeves
    if (spec.animeChibi?.enabled) {
      const exprKey: Sprite2DLayerKey =
        privacyAmt > 0.35 || sleepAmt > 0.45
          ? 'blink'
          : happyAmt > 0.32
            ? 'happy'
            : blinkAmt > 0.48
              ? 'blink'
              : 'base';
      const img = this.spriteImages.get(exprKey) || this.spriteImages.get('base');
      if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
        const aspect = img.naturalWidth / img.naturalHeight;
        const maxH = 468;
        const maxW = 468;
        let drawH = maxH;
        let drawW = drawH * aspect;
        if (drawW > maxW) {
          drawW = maxW;
          drawH = drawW / aspect;
        }
        const cx = CANVAS_SIZE * 0.5;
        const bottomY = CANVAS_SIZE - 14;
        ctx.drawImage(img, cx - drawW * 0.5, bottomY - drawH, drawW, drawH);

        const pal = spec.animeChibi.sleevePalette;
        const sleeveTop = pal?.top || '#4f6aa8';
        const sleeveMid = pal?.mid || '#3b528c';
        const cuffCol = pal?.cuff || '#ffffff';
        const outlineCol = pal?.outline || '#1f2942';
        const skinCol = pal?.skin || '#ffe2cf';
        const shY = bottomY - drawH * 0.34;
        const shOffX = drawW * 0.24;
        const handY = bottomY - drawH * 0.14;
        const lHandX = privacyAmt > 0.35 ? cx - drawW * 0.12 : cx - drawW * 0.32;
        const lHandY = privacyAmt > 0.35 ? bottomY - drawH * 0.52 : handY - leftTap * 22;
        const rHandX = privacyAmt > 0.35 ? cx + drawW * 0.12 : cx + drawW * 0.32;
        const rHandY = privacyAmt > 0.35 ? bottomY - drawH * 0.52 : handY - rightTap * 22;
        this.drawChibiSleeveArm(ctx, cx - shOffX, shY, lHandX, lHandY, sleeveTop, sleeveMid, cuffCol, outlineCol, skinCol);
        this.drawChibiSleeveArm(ctx, cx + shOffX, shY, rHandX, rHandY, sleeveTop, sleeveMid, cuffCol, outlineCol, skinCol);
      }
      this.texture.needsUpdate = true;
      return;
    }

    const boxSize = CANVAS_SIZE;
    this.drawLayerOnCanvas(ctx, spec, 'tail', boxSize, Math.sin(this.tailPhase) * 9);
    this.drawLayerOnCanvas(ctx, spec, 'base', boxSize);
    this.drawLayerOnCanvas(
      ctx,
      spec,
      'eyes',
      boxSize,
      0,
      clampNum(lookX, -1, 1) * boxSize * 0.02,
      clampNum(lookY, -1, 1) * boxSize * 0.015,
    );

    if (privacyAmt > 0.35 && this.spriteImages.has('privacy')) {
      this.drawLayerOnCanvas(ctx, spec, 'privacy', boxSize);
    } else if (sleepAmt > 0.45 && this.spriteImages.has('sleep')) {
      this.drawLayerOnCanvas(ctx, spec, 'sleep', boxSize);
    } else if (happyAmt > 0.32 && this.spriteImages.has('happy')) {
      this.drawLayerOnCanvas(ctx, spec, 'happy', boxSize);
    } else if (blinkAmt > 0.48 && this.spriteImages.has('blink')) {
      this.drawLayerOnCanvas(ctx, spec, 'blink', boxSize);
    }

    this.drawLayerOnCanvas(ctx, spec, 'overlay', boxSize);

    const strikeDrop = boxSize * 0.036;
    if (leftTap > 0.35 && this.spriteImages.has('leftPawDown')) {
      this.drawLayerOnCanvas(ctx, spec, 'leftPawDown', boxSize, 0, 0, leftTap * boxSize * 0.018);
    } else {
      const lp = spec.layers.leftPaw;
      const deg = (lp?.restDeg ?? 0) + ((lp?.tapDeg ?? -16) - (lp?.restDeg ?? 0)) * leftTap;
      this.drawLayerOnCanvas(ctx, spec, 'leftPaw', boxSize, deg, 0, leftTap * strikeDrop);
    }

    if (rightTap > 0.35 && this.spriteImages.has('rightPawDown')) {
      this.drawLayerOnCanvas(ctx, spec, 'rightPawDown', boxSize, 0, 0, rightTap * boxSize * 0.018);
    } else {
      const rp = spec.layers.rightPaw;
      const deg = (rp?.restDeg ?? 0) + ((rp?.tapDeg ?? 16) - (rp?.restDeg ?? 0)) * rightTap;
      this.drawLayerOnCanvas(ctx, spec, 'rightPaw', boxSize, deg, 0, rightTap * strikeDrop);
    }

    this.texture.needsUpdate = true;
  }

  private drawChibiSleeveArm(
    ctx: CanvasRenderingContext2D,
    sx: number,
    sy: number,
    hx: number,
    hy: number,
    sleeveTop: string,
    sleeveMid: string,
    cuffCol: string,
    outlineCol: string,
    skinCol: string,
  ): void {
    const dx = hx - sx;
    const dy = hy - sy;
    const ang = Math.atan2(dy, dx);
    const cuffX = hx - Math.cos(ang) * 14;
    const cuffY = hy - Math.sin(ang) * 14;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer stroke of sleeve
    ctx.strokeStyle = outlineCol;
    ctx.lineWidth = 31;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(cuffX, cuffY);
    ctx.stroke();

    // Inner sleeve gradient
    const grad = ctx.createLinearGradient(sx, sy, cuffX, cuffY);
    grad.addColorStop(0, sleeveTop);
    grad.addColorStop(1, sleeveMid);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 24;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(cuffX, cuffY);
    ctx.stroke();

    // Flared lace cuff
    ctx.save();
    ctx.translate(cuffX, cuffY);
    ctx.rotate(ang + Math.PI * 0.5);
    ctx.fillStyle = cuffCol;
    ctx.strokeStyle = outlineCol;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, 15.5, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Plump round chibi hand
    ctx.fillStyle = skinCol;
    ctx.strokeStyle = '#b97e68';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(hx, hy, 12.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  private drawDaFeiYuTail(ctx: CanvasRenderingContext2D, rootX: number, rootY: number, wagSin: number): void {
    const tipX = rootX + 128 + wagSin * 14;
    const tipY = rootY - 22 + Math.cos(wagSin * 1.4) * 10;
    const ctrlX = rootX + 74;
    const ctrlY = rootY + 18;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Tail stem outline + ocean-blue gradient
    const stemGrad = ctx.createLinearGradient(rootX, rootY, tipX, tipY);
    stemGrad.addColorStop(0, '#18254a');
    stemGrad.addColorStop(0.28, '#1d3269');
    stemGrad.addColorStop(0.65, '#2957a4');
    stemGrad.addColorStop(1, '#52b2eb');

    ctx.strokeStyle = '#121e3a';
    ctx.lineWidth = 30;
    ctx.beginPath();
    ctx.moveTo(rootX, rootY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
    ctx.stroke();

    ctx.strokeStyle = stemGrad;
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(rootX, rootY);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
    ctx.stroke();

    // Twin whale fluke lobes
    const tipAng = Math.atan2(tipY - ctrlY, tipX - ctrlX) + wagSin * 0.16;
    ctx.translate(tipX, tipY);
    ctx.rotate(tipAng);

    const flukeGrad = ctx.createLinearGradient(-10, -40, 34, 40);
    flukeGrad.addColorStop(0, '#3a86d6');
    flukeGrad.addColorStop(0.55, '#5ec2f7');
    flukeGrad.addColorStop(1, '#9be0ff');

    ctx.fillStyle = flukeGrad;
    ctx.strokeStyle = '#121e3a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.bezierCurveTo(6, -14, 18, -46, 38, -40);
    ctx.bezierCurveTo(44, -22, 28, -4, 12, 0);
    ctx.bezierCurveTo(28, 4, 44, 22, 38, 40);
    ctx.bezierCurveTo(18, 46, 6, 14, -6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Soft aqua sheen on upper lobe
    ctx.fillStyle = 'rgba(235, 250, 255, 0.42)';
    ctx.beginPath();
    ctx.ellipse(20, -18, 9, 4.5, -0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawDaFeiYuFallback(
    ctx: CanvasRenderingContext2D,
    expr: DaFeiYuExpr,
    blush: number,
    wagSin: number,
  ): void {
    const cx = 248;
    const cy = 304;
    ctx.save();

    // Waving blue tail fin behind body
    this.drawDaFeiYuTail(ctx, cx + 68, cy + 54, wagSin);

    // Dorsal fin
    ctx.fillStyle = '#3c8fd6';
    ctx.strokeStyle = '#162b52';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(cx - 24, cy - 134);
    ctx.quadraticCurveTo(cx + 12, cy - 196, cx + 48, cy - 122);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Round whale-fish chibi body
    const bodyGrad = ctx.createLinearGradient(cx, cy - 148, cx, cy + 168);
    bodyGrad.addColorStop(0, '#6bc8ff');
    bodyGrad.addColorStop(0.58, '#4199e8');
    bodyGrad.addColorStop(1, '#2668b8');
    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = '#162b52';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.ellipse(cx, cy + 8, 152, 146, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Soft cream-white belly
    ctx.fillStyle = '#ebf7ff';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 66, 114, 78, 0, 0, Math.PI * 2);
    ctx.fill();

    // Little side pectoral fins
    ctx.fillStyle = '#4ba4ef';
    ctx.strokeStyle = '#162b52';
    ctx.lineWidth = 6;
    for (const s of [-1, 1] as const) {
      ctx.save();
      ctx.translate(cx + s * 134, cy + 44);
      ctx.rotate(s * (0.45 + wagSin * 0.1));
      ctx.beginPath();
      ctx.ellipse(0, 0, 34, 20, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Big shiny eyes
    for (const s of [-1, 1] as const) {
      const ex = cx + s * 54;
      const ey = cy - 6;
      if (expr === 'blink' || expr === 'happy') {
        ctx.strokeStyle = '#162b52';
        ctx.lineWidth = 7;
        ctx.lineCap = 'round';
        ctx.beginPath();
        if (expr === 'happy') {
          ctx.arc(ex, ey + 6, 18, Math.PI * 1.15, Math.PI * 1.85);
        } else {
          ctx.arc(ex, ey - 4, 18, Math.PI * 0.15, Math.PI * 0.85);
        }
        ctx.stroke();
      } else {
        ctx.fillStyle = '#142347';
        ctx.beginPath();
        ctx.ellipse(ex, ey, 20, 24, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ex - 6, ey - 8, 7.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ex + 7, ey + 6, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Rosy cheeks
    const cheekAlpha = 0.42 + blush * 0.35;
    ctx.fillStyle = `rgba(255, 134, 168, ${cheekAlpha.toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(cx - 88, cy + 28, 22, 13, 0, 0, Math.PI * 2);
    ctx.ellipse(cx + 88, cy + 28, 22, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cute smile
    ctx.strokeStyle = '#162b52';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx - 8, cy + 22, 10, 0.15 * Math.PI, 0.88 * Math.PI);
    ctx.arc(cx + 12, cy + 22, 10, 0.12 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();

    ctx.restore();
  }

  private redrawDaFeiYu(
    expr: DaFeiYuExpr,
    leftTap: number,
    rightTap: number,
    privacyAmt: number,
    blush: number,
    wagSin: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    const img = this.dafeiyuImages[expr] || this.dafeiyuImages.idle;
    if (!img || !img.complete || img.naturalWidth <= 0) {
      this.drawDaFeiYuFallback(ctx, expr, blush, wagSin);
      this.texture.needsUpdate = true;
      return;
    }

    const cx = 232;
    const bottomY = 496;
    const drawH = 456;
    const aspect = img.naturalWidth / Math.max(1, img.naturalHeight);
    const drawW = drawH * aspect;

    // 1) Authentic ocean-blue whale tail curling out from behind her skirt
    this.drawDaFeiYuTail(ctx, cx + drawW * 0.14, bottomY - drawH * 0.16, wagSin);

    // 2) Real official DaFeiYu sailor-maid sprite (224x278 aspect preserved, bottom-anchored)
    ctx.drawImage(img, cx - drawW * 0.5, bottomY - drawH, drawW, drawH);

    // 3) Soft watercolor cheek blush when happy/typing
    if (blush > 0.12) {
      const cheeks = [
        { x: cx - drawW * 0.128, y: bottomY - drawH * 0.438 },
        { x: cx + drawW * 0.116, y: bottomY - drawH * 0.438 },
      ];
      for (const ch of cheeks) {
        const rx = 18 + blush * 6;
        const ry = 10 + blush * 3;
        const grad = ctx.createRadialGradient(ch.x, ch.y, 1, ch.x, ch.y, rx);
        grad.addColorStop(0, `rgba(255, 110, 148, ${(blush * 0.4).toFixed(3)})`);
        grad.addColorStop(1, 'rgba(255, 140, 170, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(ch.x, ch.y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 4) Matching navy sailor-maid sleeves + lace cuffs + round chibi hands
    const shY = bottomY - drawH * 0.34;
    const shL = cx - drawW * 0.21;
    const shR = cx + drawW * 0.21;
    const restHandY = bottomY - drawH * 0.15;
    const lHandX = privacyAmt > 0.35 ? cx - drawW * 0.11 : cx - drawW * 0.31;
    const lHandY = privacyAmt > 0.35 ? bottomY - drawH * 0.52 : restHandY - leftTap * 22;
    const rHandX = privacyAmt > 0.35 ? cx + drawW * 0.11 : cx + drawW * 0.31;
    const rHandY = privacyAmt > 0.35 ? bottomY - drawH * 0.52 : restHandY - rightTap * 22;

    this.drawChibiSleeveArm(ctx, shL, shY, lHandX, lHandY, '#263a70', '#18264c', '#f8fbff', '#121b33', '#ffe2cf');
    this.drawChibiSleeveArm(ctx, shR, shY, rHandX, rHandY, '#263a70', '#18264c', '#f8fbff', '#121b33', '#ffe2cf');

    this.texture.needsUpdate = true;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.visible = false;
    this.ready = false;
    this.root.visible = false;
    for (const img of this.trackedImages) {
      img.onload = null;
      img.onerror = null;
      img.src = '';
    }
    this.trackedImages.length = 0;
    this.spriteImages.clear();
    delete this.dafeiyuImages.idle;
    delete this.dafeiyuImages.blink;
    delete this.dafeiyuImages.shy;
    delete this.dafeiyuImages.happy;
    this.planeGeo.dispose();
    this.planeMat.dispose();
    this.texture.dispose();
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.root.clear();
  }
}
