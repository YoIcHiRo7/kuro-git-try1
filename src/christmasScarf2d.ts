import type {
  ChristmasScarfCharm,
  ChristmasScarfCoverage,
  ChristmasScarfStyle,
} from './christmasScarf3d';

/**
 * Pure-2D handmade plush Red Christmas Scarf & Knitting WIP artwork
 * matching `WearableChristmasScarf3D` & `ScarfKnittingProps3D` in `christmasScarf3d.ts`.
 * Zero Three.js / WebGL dependencies — ready to plug straight into `KuroCatEngine` (2D Classic mode).
 */

export interface ChristmasScarf2DOptions {
  x: number;
  y: number;
  neckHalfW: number;
  headTilt: number;
  phase: number;
  swayOffset?: number;
  popScale?: number;
  style: ChristmasScarfStyle;
  charm: ChristmasScarfCharm;
  coverage?: ChristmasScarfCoverage;
}

function drawSnowflake2D(
  c: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
): void {
  c.save();
  c.translate(cx, cy);
  c.strokeStyle = '#fff8ee';
  c.lineWidth = Math.max(1.2, r * 0.24);
  c.lineCap = 'round';
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 4;
    const dx = Math.cos(a) * r;
    const dy = Math.sin(a) * r;
    c.beginPath();
    c.moveTo(-dx, -dy);
    c.lineTo(dx, dy);
    c.stroke();
  }
  // Tiny diagonal branch tips
  c.fillStyle = '#fff8ee';
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    c.beginPath();
    c.arc(Math.cos(a) * (r * 0.72), Math.sin(a) * (r * 0.72), r * 0.16, 0, Math.PI * 2);
    c.fill();
  }
  // Warm champagne gold center stitch
  c.fillStyle = '#f5cb6e';
  c.beginPath();
  c.arc(0, 0, Math.max(1.3, r * 0.24), 0, Math.PI * 2);
  c.fill();
  c.restore();
}

function drawPlushPom2D(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
): void {
  const grad = c.createRadialGradient(x - r * 0.3, y - r * 0.34, r * 0.16, x, y, r * 1.1);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.68, '#f0eae3');
  grad.addColorStop(1, '#c8bec9');
  c.fillStyle = grad;
  c.strokeStyle = '#8b7f8c';
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.fill();
  c.stroke();
}

function drawHollyCharm2D(c: CanvasRenderingContext2D, x: number, y: number): void {
  c.save();
  c.translate(x, y);

  const drawLeaf = (angle: number, scale: number) => {
    c.save();
    c.rotate(angle);
    c.scale(scale, scale);
    const lg = c.createLinearGradient(0, 0, 14, 0);
    lg.addColorStop(0, '#145232');
    lg.addColorStop(0.55, '#1e784b');
    lg.addColorStop(1, '#319660');
    c.fillStyle = lg;
    c.strokeStyle = '#0d3621';
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(4, -5.5, 9, -4);
    c.quadraticCurveTo(12, -2, 16, 0);
    c.quadraticCurveTo(12, 2, 9, 4);
    c.quadraticCurveTo(4, 5.5, 0, 0);
    c.closePath();
    c.fill();
    c.stroke();
    // Tiny center vein
    c.strokeStyle = 'rgba(174, 240, 200, 0.45)';
    c.lineWidth = 0.9;
    c.beginPath();
    c.moveTo(2, 0);
    c.lineTo(13, 0);
    c.stroke();
    c.restore();
  };

  drawLeaf(-2.35, 0.92);
  drawLeaf(-0.42, 0.86);

  // Three glossy ruby holly berries
  const berries: Array<[number, number]> = [
    [0, -1.8],
    [-3.1, 1.9],
    [2.9, 1.8],
  ];
  for (const [bx, by] of berries) {
    c.fillStyle = '#e11d3a';
    c.strokeStyle = '#6c0a1a';
    c.lineWidth = 1.0;
    c.beginPath();
    c.arc(bx, by, 2.9, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.fillStyle = 'rgba(255, 224, 230, 0.85)';
    c.beginPath();
    c.arc(bx - 0.9, by - 0.9, 0.95, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

function drawGoldBellCharm2D(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  swing: number,
): void {
  c.save();
  c.translate(x, y);
  c.rotate(swing);
  // Top loop
  c.strokeStyle = '#8b6214';
  c.lineWidth = 1.5;
  c.beginPath();
  c.arc(0, 1.5, 2.2, 0, Math.PI * 2);
  c.stroke();

  // Golden jingle bell body
  const bg = c.createRadialGradient(-2, 6, 1, 0, 8, 6.8);
  bg.addColorStop(0, '#fff5c4');
  bg.addColorStop(0.45, '#f0c04a');
  bg.addColorStop(1, '#a97416');
  c.fillStyle = bg;
  c.strokeStyle = '#6e490a';
  c.lineWidth = 1.3;
  c.beginPath();
  c.arc(0, 8.2, 5.5, 0, Math.PI * 2);
  c.fill();
  c.stroke();

  // Slit + center hole
  c.strokeStyle = '#3d2606';
  c.lineWidth = 1.4;
  c.beginPath();
  c.moveTo(-3.4, 9.6);
  c.lineTo(3.4, 9.6);
  c.stroke();
  c.fillStyle = '#3d2606';
  c.beginPath();
  c.arc(0, 9.6, 1.3, 0, Math.PI * 2);
  c.fill();
  c.restore();
}

export function drawChristmasScarf2D(
  c: CanvasRenderingContext2D,
  opts: ChristmasScarf2DOptions,
): void {
  const {
    x,
    y,
    neckHalfW,
    headTilt,
    phase,
    swayOffset = 0,
    popScale = 1,
    style,
    charm,
    coverage = 'neck',
  } = opts;
  if (popScale <= 0.02) return;

  const isSnug = coverage === 'snug';
  c.save();
  c.translate(x, y + 3);
  c.rotate(headTilt * (isSnug ? 0.48 : 0.34));
  c.scale(popScale, popScale);

  const rx = neckHalfW * (isSnug ? 1.18 : 1.08);
  const sway = Math.sin(phase) * 2.8 + swayOffset * 10;
  const bob = Math.cos(phase * 1.3) * 1.2;

  // Knot sits slightly viewer-left to balance the right-drooping Santa Hat!
  const knotX = -rx * 0.44;
  const knotY = isSnug ? 13.5 : 12.5;

  // 1) Soft grounding shadow beneath the chunky knit neck wrap
  c.fillStyle = 'rgba(20, 8, 14, 0.24)';
  c.beginPath();
  c.moveTo(-rx - 4, 3);
  c.quadraticCurveTo(0, 25, rx + 4, 3);
  c.quadraticCurveTo(0, 32, -rx - 4, 3);
  c.closePath();
  c.fill();

  // 2) Secondary Under Scarf Tail (peeks neatly to the right of main tail)
  c.save();
  c.translate(knotX + 7, knotY + 4);
  c.rotate(-0.18 + sway * 0.015);
  const subGrad = c.createLinearGradient(-8, 0, 12, 34);
  subGrad.addColorStop(0, '#b5172a');
  subGrad.addColorStop(0.55, '#9d1223');
  subGrad.addColorStop(1, '#750c1a');
  c.fillStyle = subGrad;
  c.strokeStyle = '#560813';
  c.lineWidth = 1.7;
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-6, 0);
  c.quadraticCurveTo(-7, 17, -10 + sway * 0.25, 34 + bob * 0.5);
  c.lineTo(10 + sway * 0.28, 32 + bob * 0.5);
  c.quadraticCurveTo(8, 16, 6, 0);
  c.closePath();
  c.fill();
  c.stroke();

  // Under-tail festive trim
  if (style === 'plush-pom') {
    c.fillStyle = '#f8f4ee';
    c.fillRect(-9 + sway * 0.22, 26 + bob * 0.4, 18.5, 5.5);
    drawPlushPom2D(c, sway * 0.26, 38 + bob * 0.5, 5.8);
  } else {
    c.strokeStyle = '#fff7ea';
    c.lineWidth = 2.2;
    c.beginPath();
    c.moveTo(-8 + sway * 0.2, 25 + bob * 0.4);
    c.lineTo(8.5 + sway * 0.23, 23.5 + bob * 0.4);
    c.stroke();
    c.strokeStyle = '#f2c768';
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(-8.5 + sway * 0.22, 28.5 + bob * 0.4);
    c.lineTo(9 + sway * 0.25, 27 + bob * 0.4);
    c.stroke();
    // Cream tassels
    c.strokeStyle = '#f6f0e8';
    c.lineWidth = 2.0;
    c.lineCap = 'round';
    for (let i = -2; i <= 2; i++) {
      const tx = i * 3.8 + sway * 0.26;
      c.beginPath();
      c.moveTo(tx, 33 + bob * 0.5);
      c.lineTo(tx + sway * 0.14 + i * 0.4, 41 + bob * 0.5);
      c.stroke();
    }
  }
  c.restore();

  // 3) Chunky Double-Wrap Red Knitted Neck Collar
  // Lower wrap layer
  const lowerGrad = c.createLinearGradient(0, -4, 0, 24);
  lowerGrad.addColorStop(0, '#c61c31');
  lowerGrad.addColorStop(0.6, '#a51427');
  lowerGrad.addColorStop(1, '#750c1b');
  c.fillStyle = lowerGrad;
  c.strokeStyle = '#560813';
  c.lineWidth = 1.9;
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-rx - 2, -2);
  c.bezierCurveTo(-rx - 6, 13, -rx * 0.4, 24, 0, 24.5);
  c.bezierCurveTo(rx * 0.4, 24, rx + 6, 13, rx + 2, -2);
  c.bezierCurveTo(rx * 0.55, 8, -rx * 0.55, 8, -rx - 2, -2);
  c.closePath();
  c.fill();
  c.stroke();

  // Upper cozy wrap (or oversized 2-tier mouth-covering bundled cowl when coverage === 'snug'!)
  const upperGrad = c.createLinearGradient(0, isSnug ? -28 : -10, 0, 17);
  upperGrad.addColorStop(0, '#f24356');
  upperGrad.addColorStop(0.5, '#d11f35');
  upperGrad.addColorStop(1, '#8c1021');
  c.fillStyle = upperGrad;
  c.strokeStyle = '#5a0915';
  c.lineWidth = 1.9;
  if (isSnug) {
    // Mid snug cheek wrap
    c.beginPath();
    c.moveTo(-rx - 1.5, -8.5);
    c.bezierCurveTo(-rx - 5.5, 4, -rx * 0.44, 15.5, 0, 16.5);
    c.bezierCurveTo(rx * 0.44, 15.5, rx + 5.5, 4, rx + 1.5, -8.5);
    c.bezierCurveTo(rx * 0.5, -1, -rx * 0.5, -1, -rx - 1.5, -8.5);
    c.closePath();
    c.fill();
    c.stroke();

    // Top oversized mouth-covering cowl fold rising smoothly over lower cheeks & mouth, cleanly below eyes!
    const topCowlGrad = c.createLinearGradient(0, -20.5, 0, 5);
    topCowlGrad.addColorStop(0, '#f54b5d');
    topCowlGrad.addColorStop(0.55, '#d32036');
    topCowlGrad.addColorStop(1, '#931122');
    c.fillStyle = topCowlGrad;
    c.beginPath();
    c.moveTo(-rx - 0.5, -15.0);
    c.bezierCurveTo(-rx * 0.55, -18.2, -rx * 0.24, -19.8, 0, -19.8);
    c.bezierCurveTo(rx * 0.24, -19.8, rx * 0.55, -18.2, rx + 0.5, -15.0);
    c.bezierCurveTo(rx + 4.0, -4.5, rx * 0.44, 4.5, 0, 5.2);
    c.bezierCurveTo(-rx * 0.44, 4.5, -rx - 4.0, -4.5, -rx - 0.5, -15.0);
    c.closePath();
    c.fill();
    c.stroke();

    // Cozy knit rib grooves along the high mouth-covering cowl
    c.save();
    c.strokeStyle = 'rgba(84, 8, 20, 0.26)';
    c.lineWidth = 1.25;
    c.lineCap = 'round';
    for (let i = -5; i <= 5; i++) {
      const u = i / 5.5;
      const gx = u * rx * 0.88;
      const topArch = -18.2 + u * u * 4.2;
      const botArch = 3.5 - u * u * 7.5;
      c.beginPath();
      c.moveTo(gx - u * 1.4, topArch + 1.5);
      c.lineTo(gx + u * 0.8, botArch - 1);
      c.stroke();
    }
    // Delicate top rim highlight under eyes
    c.strokeStyle = 'rgba(255, 212, 218, 0.46)';
    c.lineWidth = 1.9;
    c.beginPath();
    c.moveTo(-rx * 0.72, -16.0);
    c.quadraticCurveTo(0, -18.8, rx * 0.72, -16.0);
    c.stroke();
    // Optional white fleece/nordic top edge trim on snug cowl
    if (style === 'plush-pom') {
      c.strokeStyle = '#faf6f0';
      c.lineWidth = 3.0;
      c.beginPath();
      c.moveTo(-rx + 1, -14.5);
      c.quadraticCurveTo(0, -19.4, rx - 1, -14.5);
      c.stroke();
    } else if (style === 'nordic') {
      c.strokeStyle = '#fff8ec';
      c.lineWidth = 1.65;
      c.beginPath();
      c.moveTo(-rx + 4, -12.5);
      c.quadraticCurveTo(0, -16.5, rx - 4, -12.5);
      c.stroke();
      c.strokeStyle = '#f2c768';
      c.lineWidth = 1.25;
      c.setLineDash([3.0, 3.0]);
      c.beginPath();
      c.moveTo(-rx + 6, -9.8);
      c.quadraticCurveTo(0, -13.8, rx - 6, -9.8);
      c.stroke();
      c.setLineDash([]);
    }
    c.restore();
  } else {
    c.beginPath();
    c.moveTo(-rx - 1, -7);
    c.bezierCurveTo(-rx - 5, 5, -rx * 0.42, 16, 0, 16.5);
    c.bezierCurveTo(rx * 0.42, 16, rx + 5, 5, rx + 1, -7);
    c.bezierCurveTo(rx * 0.46, 2.5, -rx * 0.46, 2.5, -rx - 1, -7);
    c.closePath();
    c.fill();
    c.stroke();
  }

  // Subtle knit vertical rib grooves across the collar
  c.save();
  c.strokeStyle = 'rgba(84, 8, 20, 0.28)';
  c.lineWidth = 1.25;
  c.lineCap = 'round';
  for (let i = -5; i <= 5; i++) {
    const u = i / 5.5;
    const gx = u * rx * 0.88;
    const dip = (1 - u * u) * 11;
    c.beginPath();
    c.moveTo(gx - u * 1.8, -1 + dip * 0.45);
    c.lineTo(gx + u * 0.8, 12.5 + dip * 0.65);
    c.stroke();
  }
  c.restore();

  // Style-matched collar trim detail
  if (style === 'plush-pom') {
    c.strokeStyle = '#faf6f0';
    c.lineWidth = 3.4;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-rx + 2, 10.5);
    c.quadraticCurveTo(0, 26, rx - 2, 10.5);
    c.stroke();
  } else if (style === 'nordic') {
    c.strokeStyle = '#fff8ec';
    c.lineWidth = 1.9;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-rx + 4, 8.5);
    c.quadraticCurveTo(0, 23, rx - 4, 8.5);
    c.stroke();
    c.strokeStyle = '#f2c768';
    c.lineWidth = 1.4;
    c.setLineDash([3.2, 3.2]);
    c.beginPath();
    c.moveTo(-rx + 6, 11.5);
    c.quadraticCurveTo(0, 25.5, rx - 6, 11.5);
    c.stroke();
    c.setLineDash([]);
  } else {
    c.strokeStyle = '#fff8ec';
    c.lineWidth = 1.8;
    c.beginPath();
    c.moveTo(-rx + 4, 8.5);
    c.quadraticCurveTo(0, 23, rx - 4, 8.5);
    c.stroke();
    c.strokeStyle = '#f2c768';
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(-rx + 6, 11.5);
    c.quadraticCurveTo(0, 25.5, rx - 6, 11.5);
    c.stroke();
  }

  // Warm sunlit velvet highlight along upper collar rim
  c.strokeStyle = 'rgba(255, 206, 212, 0.42)';
  c.lineWidth = 2.0;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(-rx * 0.72, -1);
  c.quadraticCurveTo(0, 7.5, rx * 0.72, -1);
  c.stroke();

  // 4) Primary Front Draped Knit Scarf Tail
  c.save();
  c.translate(knotX, knotY + 2);
  c.rotate(0.11 + sway * 0.02);

  const tailGrad = c.createLinearGradient(-12, 0, 14, 46);
  tailGrad.addColorStop(0, '#ec384b');
  tailGrad.addColorStop(0.5, '#cc1d33');
  tailGrad.addColorStop(1, '#850e20');
  c.fillStyle = tailGrad;
  c.strokeStyle = '#560813';
  c.lineWidth = 1.85;
  c.lineJoin = 'round';

  const txTip = sway * 0.45;
  const tyTip = 43 + bob;
  c.beginPath();
  c.moveTo(-7.5, 0);
  c.bezierCurveTo(-10.5, 16, -12.5 + txTip * 0.5, 31, -13 + txTip, tyTip);
  c.quadraticCurveTo(txTip, tyTip + 3.2, 13 + txTip, tyTip - 1.5);
  c.bezierCurveTo(12.5 + txTip * 0.5, 30, 10.5, 15, 8.0, 0);
  c.closePath();
  c.fill();
  c.stroke();

  // Clip inner Christmas knit motifs to primary tail silhouette
  c.save();
  c.clip();
  if (style === 'nordic') {
    // Cream + Pine/Gold Fair Isle bands
    c.strokeStyle = '#fff8ee';
    c.lineWidth = 2.2;
    c.beginPath();
    c.moveTo(-14 + txTip, tyTip - 9.5);
    c.lineTo(14 + txTip, tyTip - 11);
    c.stroke();

    c.strokeStyle = '#1d6846';
    c.lineWidth = 3.2;
    c.beginPath();
    c.moveTo(-14 + txTip, tyTip - 6.2);
    c.lineTo(14 + txTip, tyTip - 7.7);
    c.stroke();

    c.strokeStyle = '#f2c768';
    c.lineWidth = 1.7;
    c.setLineDash([2.8, 2.8]);
    c.beginPath();
    c.moveTo(-14 + txTip, tyTip - 6.2);
    c.lineTo(14 + txTip, tyTip - 7.7);
    c.stroke();
    c.setLineDash([]);

    c.strokeStyle = '#fff8ee';
    c.lineWidth = 1.9;
    c.beginPath();
    c.moveTo(-14 + txTip, tyTip - 3.2);
    c.lineTo(14 + txTip, tyTip - 4.7);
    c.stroke();

    // Knitted Nordic snowflake centerpiece!
    drawSnowflake2D(c, txTip * 0.65, 22.5 + bob * 0.45, 6.2);
  } else if (style === 'plush-pom') {
    // Plush snow-cream cuffed hem + warm gold accent thread
    c.fillStyle = '#faf5ee';
    c.fillRect(-16 + txTip, tyTip - 8.5, 32, 12);
    c.strokeStyle = '#f2c768';
    c.lineWidth = 1.8;
    c.beginPath();
    c.moveTo(-14 + txTip * 0.85, tyTip - 11.5);
    c.lineTo(14 + txTip * 0.85, tyTip - 13);
    c.stroke();
  } else {
    // Classic twin holiday cream + gold + pine stripes
    c.strokeStyle = '#fff8ee';
    c.lineWidth = 2.6;
    c.beginPath();
    c.moveTo(-14 + txTip, tyTip - 12);
    c.lineTo(14 + txTip, tyTip - 13.5);
    c.stroke();
    c.strokeStyle = '#f2c768';
    c.lineWidth = 2.0;
    c.beginPath();
    c.moveTo(-14 + txTip, tyTip - 8);
    c.lineTo(14 + txTip, tyTip - 9.5);
    c.stroke();
    c.strokeStyle = '#fff8ee';
    c.lineWidth = 2.4;
    c.beginPath();
    c.moveTo(-14 + txTip, tyTip - 4.2);
    c.lineTo(14 + txTip, tyTip - 5.7);
    c.stroke();
  }
  c.restore();

  // Primary tail hem finish (Tassels vs Plush Pom-Pom)
  if (style === 'plush-pom') {
    drawPlushPom2D(c, txTip, tyTip + 6.8, 7.2);
  } else {
    c.strokeStyle = '#faf5ed';
    c.lineWidth = 2.3;
    c.lineCap = 'round';
    for (let i = -2.5; i <= 2.5; i += 1) {
      const fx = i * 4.2 + txTip;
      c.beginPath();
      c.moveTo(fx, tyTip + 1);
      c.lineTo(fx + sway * 0.22 + i * 0.55, tyTip + 10.5);
      c.stroke();
    }
  }
  c.restore();

  // 5) Plump Folded Knit Knot hiding the join cleanly
  const knotGrad = c.createRadialGradient(knotX - 3, knotY - 3, 2, knotX, knotY, 13.5);
  knotGrad.addColorStop(0, '#f44759');
  knotGrad.addColorStop(0.55, '#cc1d32');
  knotGrad.addColorStop(1, '#780c1c');
  c.fillStyle = knotGrad;
  c.strokeStyle = '#560813';
  c.lineWidth = 1.85;
  c.beginPath();
  c.ellipse(knotX, knotY, 13.2, 9.8, -0.14, 0, Math.PI * 2);
  c.fill();
  c.stroke();

  // Knot tuck fold crease
  c.strokeStyle = 'rgba(84, 8, 20, 0.42)';
  c.lineWidth = 1.45;
  c.beginPath();
  c.moveTo(knotX - 6, knotY - 4);
  c.quadraticCurveTo(knotX + 1, knotY + 1, knotX + 7, knotY + 4);
  c.stroke();

  // 6) Optional Holly Pin or Swinging Mini Gold Jingle Bell
  if (charm === 'holly') {
    drawHollyCharm2D(c, knotX + 1.5, knotY - 0.5);
  } else if (charm === 'bell') {
    drawGoldBellCharm2D(c, knotX + 1, knotY + 5.5, sway * 0.045);
  }

  c.restore();
}

// =============================================================================
// 2D Active Scarf Knitting Scene Overlay (Yarn Ball + Needles + 4-Stage Scarf WIP)
// =============================================================================

export interface ScarfKnitting2DOptions {
  stitchX: number;
  stitchY: number;
  yarnX: number;
  yarnY: number;
  knitPhase: number;
  progress: number;
  style: ChristmasScarfStyle;
}

export function drawScarfKnitting2D(
  c: CanvasRenderingContext2D,
  opts: ScarfKnitting2DOptions,
): void {
  const { stitchX, stitchY, yarnX, yarnY, knitPhase, progress, style } = opts;
  const p = Math.max(0, Math.min(1, progress));
  const tap = Math.sin(knitPhase);
  const hop = Math.max(0, Math.sin(knitPhase * 2.0)) * 3.2;

  c.save();

  // 1) Cozy crimson yarn ball on the desk to the left
  c.save();
  c.translate(yarnX, yarnY);
  // Soft shadow
  c.fillStyle = 'rgba(12, 10, 18, 0.34)';
  c.beginPath();
  c.ellipse(0, 15, 19, 6, 0, 0, Math.PI * 2);
  c.fill();

  c.translate(0, -hop);
  c.rotate(knitPhase * 0.25);
  const yg = c.createRadialGradient(-6, -6, 2, 0, 0, 18);
  yg.addColorStop(0, '#f03e52');
  yg.addColorStop(0.55, '#c81d32');
  yg.addColorStop(1, '#750c1b');
  c.fillStyle = yg;
  c.strokeStyle = '#560813';
  c.lineWidth = 1.8;
  c.beginPath();
  c.arc(0, 0, 16.5, 0, Math.PI * 2);
  c.fill();
  c.stroke();

  // Criss-crossing yarn strands
  c.strokeStyle = 'rgba(255, 182, 192, 0.42)';
  c.lineWidth = 1.4;
  for (let i = -1; i <= 1; i++) {
    c.beginPath();
    c.arc(i * 4, 0, 14, -1.1, 1.1);
    c.stroke();
    c.beginPath();
    c.arc(0, i * 4, 14, 0.3, 2.5);
    c.stroke();
  }
  c.restore();

  // 2) Flowing catenary yarn strand up to the needles
  c.strokeStyle = '#d62238';
  c.lineWidth = 2.6;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(yarnX + 10, yarnY - 8 - hop);
  c.quadraticCurveTo(
    (yarnX + stitchX) * 0.5 - 8,
    Math.max(yarnY, stitchY) + 18 - tap * 5,
    stitchX - 10,
    stitchY + 2 + tap * 2,
  );
  c.stroke();

  // 3) Growing 4-stage Wide Red Christmas Scarf WIP hanging below the crossed needles
  const scarfLen = 18 + p * 46;
  const halfW = 15 + Math.min(1, p * 3) * 5;
  const sway = Math.sin(knitPhase) * 3.8;

  c.save();
  c.translate(stitchX, stitchY + 4);
  c.rotate(sway * 0.018);

  const wg = c.createLinearGradient(-halfW, 0, halfW, scarfLen);
  wg.addColorStop(0, '#ee3c4f');
  wg.addColorStop(0.5, '#cc1d33');
  wg.addColorStop(1, '#840e1f');
  c.fillStyle = wg;
  c.strokeStyle = '#560813';
  c.lineWidth = 1.8;
  c.lineJoin = 'round';

  c.beginPath();
  c.moveTo(-halfW * 0.78, 0);
  c.quadraticCurveTo(-halfW * 1.05, scarfLen * 0.5, -halfW + sway * 0.4, scarfLen);
  c.quadraticCurveTo(sway * 0.4, scarfLen + 4, halfW + sway * 0.4, scarfLen);
  c.quadraticCurveTo(halfW * 1.05, scarfLen * 0.5, halfW * 0.78, 0);
  c.closePath();
  c.fill();
  c.stroke();

  // Clip WIP Christmas motifs inside the growing strip
  c.save();
  c.clip();
  // Rib stitch vertical grooves
  c.strokeStyle = 'rgba(84, 8, 20, 0.24)';
  c.lineWidth = 1.1;
  for (let i = -3; i <= 3; i++) {
    const gx = i * (halfW * 0.28);
    c.beginPath();
    c.moveTo(gx, 2);
    c.lineTo(gx + sway * 0.35, scarfLen + 2);
    c.stroke();
  }

  if (style === 'nordic') {
    if (p >= 0.14) {
      c.strokeStyle = '#fff8ee';
      c.lineWidth = 2.4;
      c.beginPath();
      c.moveTo(-halfW - 2, scarfLen - 9);
      c.lineTo(halfW + 4, scarfLen - 9);
      c.stroke();
      c.strokeStyle = '#1d6846';
      c.lineWidth = 3.0;
      c.beginPath();
      c.moveTo(-halfW - 2, scarfLen - 5.5);
      c.lineTo(halfW + 4, scarfLen - 5.5);
      c.stroke();
      c.strokeStyle = '#f2c768';
      c.lineWidth = 1.8;
      c.setLineDash([3, 3]);
      c.beginPath();
      c.moveTo(-halfW - 2, scarfLen - 5.5);
      c.lineTo(halfW + 4, scarfLen - 5.5);
      c.stroke();
      c.setLineDash([]);
    }
    if (p >= 0.36) {
      drawSnowflake2D(c, sway * 0.25, scarfLen - 22, 7.0);
    }
    if (p >= 0.70) {
      c.strokeStyle = '#fff8ee';
      c.lineWidth = 2.0;
      c.beginPath();
      c.moveTo(-halfW - 2, scarfLen - 35);
      c.lineTo(halfW + 4, scarfLen - 35);
      c.stroke();
    }
  } else if (style === 'plush-pom') {
    c.fillStyle = '#faf5ee';
    c.fillRect(-halfW - 2, scarfLen - 9, (halfW + 4) * 2, 12);
    if (p >= 0.3) {
      c.strokeStyle = '#f2c768';
      c.lineWidth = 1.9;
      c.beginPath();
      c.moveTo(-halfW - 2, scarfLen - 12.5);
      c.lineTo(halfW + 4, scarfLen - 12.5);
      c.stroke();
    }
  } else {
    c.strokeStyle = '#fff8ee';
    c.lineWidth = 2.4;
    c.beginPath();
    c.moveTo(-halfW - 2, scarfLen - 11);
    c.lineTo(halfW + 4, scarfLen - 11);
    c.stroke();
    c.strokeStyle = '#f2c768';
    c.lineWidth = 1.8;
    c.beginPath();
    c.moveTo(-halfW - 2, scarfLen - 7);
    c.lineTo(halfW + 4, scarfLen - 7);
    c.stroke();
  }
  c.restore();

  // Stage 3 hem finishing (84% -> 100%)
  if (p >= 0.84) {
    const fin = Math.min(1, (p - 0.84) / 0.14);
    if (style === 'plush-pom') {
      drawPlushPom2D(c, sway * 0.4, scarfLen + 6.5 * fin, 6.8 * fin);
    } else {
      c.strokeStyle = '#faf5ed';
      c.lineWidth = 2.2;
      c.lineCap = 'round';
      for (let i = -2.5; i <= 2.5; i += 1) {
        const fx = i * 5.8 + sway * 0.4;
        c.beginPath();
        c.moveTo(fx, scarfLen + 1);
        c.lineTo(fx + sway * 0.15, scarfLen + 1 + 9.5 * fin);
        c.stroke();
      }
    }
  }
  c.restore();

  // 4) Crossed Bamboo Knitting Needles with brass stopper beads!
  const drawNeedle = (x0: number, y0: number, x1: number, y1: number) => {
    c.strokeStyle = '#7c5524';
    c.lineWidth = 5.4;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();

    c.strokeStyle = '#e5bd80';
    c.lineWidth = 3.2;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();

    // Brass butt bead
    c.fillStyle = '#efc04e';
    c.strokeStyle = '#7c5514';
    c.lineWidth = 1.3;
    c.beginPath();
    c.arc(x0, y0, 4.4, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  };

  drawNeedle(
    stitchX - 44,
    stitchY + 14 + tap * 2.5,
    stitchX + 24,
    stitchY - 12 - tap * 2.0,
  );
  drawNeedle(
    stitchX + 44,
    stitchY + 14 - tap * 3.0,
    stitchX - 24,
    stitchY - 12 + tap * 3.5,
  );

  // Cute stitch loops perched right at the needle crossing
  c.fillStyle = p > 0.22 && p < 0.36 ? '#fff8ee' : '#d62238';
  c.strokeStyle = '#560813';
  c.lineWidth = 1.2;
  for (let i = -2; i <= 2; i++) {
    c.beginPath();
    c.ellipse(stitchX + i * 5.2, stitchY + 2.5, 3.0, 2.2, 0, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }

  c.restore();
}
