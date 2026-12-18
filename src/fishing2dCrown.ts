/**
 * Shared pure-2D jeweled Golden (1%), Diamond (0.2%), & Pearl-Shell Twin Bond Crown artwork used by both:
 *  - KuroCatEngine (persistent 2D crown outside fishing on Cats & DaFeiYu)
 *  - DesktopFishingController2D (in-fishing 2D crown wear & showcase)
 * Zero Three.js / WebGL dependencies.
 */
export type CrownArtVariant = 'gold' | 'diamond' | 'twin';

function drawCrownStarGlint2D(
  c: CanvasRenderingContext2D,
  gx: number,
  gy: number,
  radBig: number,
  alpha: number,
  fillStyle = '#ffffff',
): void {
  c.save();
  c.translate(gx, gy);
  c.globalAlpha = alpha;
  c.fillStyle = fillStyle;
  c.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? radBig : radBig * 0.28;
    if (i === 0) c.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
    else c.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
  }
  c.closePath();
  c.fill();
  c.restore();
}

function drawTwinShellCrown2DInternal(c: CanvasRenderingContext2D, phase: number): void {
  // 1) Iridescent pearl-rose-cyan shimmer aura
  const shimmer = 0.30 + 0.12 * Math.sin(phase * 2.4);
  const aura = c.createRadialGradient(0, -16, 4, 0, -16, 42);
  aura.addColorStop(0, `rgba(255, 247, 237, ${shimmer.toFixed(3)})`);
  aura.addColorStop(0.42, `rgba(251, 207, 232, ${(shimmer * 0.72).toFixed(3)})`);
  aura.addColorStop(0.76, `rgba(186, 230, 253, ${(shimmer * 0.48).toFixed(3)})`);
  aura.addColorStop(1, 'rgba(186, 230, 253, 0)');
  c.fillStyle = aura;
  c.beginPath();
  c.arc(0, -16, 42, 0, Math.PI * 2);
  c.fill();

  // 2) Scalloped mother-of-pearl clamshell fan crest rising gracefully behind the crown
  const shellOriginY = -2;
  const fluteCount = 7;
  const startA = -Math.PI * 0.89;
  const endA = -Math.PI * 0.11;
  const stepA = (endA - startA) / fluteCount;

  const shellPt = (ang: number, rMul: number): [number, number] => {
    const u = (ang + Math.PI * 0.5) / (Math.PI * 0.39);
    const env = 0.84 + 0.16 * Math.cos(u * Math.PI * 0.5);
    const rx = 31.5 * env * rMul;
    const ry = 34.5 * env * rMul;
    return [Math.cos(ang) * rx, shellOriginY + Math.sin(ang) * ry];
  };

  const shellGrad = c.createLinearGradient(-26, -36, 26, 2);
  shellGrad.addColorStop(0.0, '#fff7ed');
  shellGrad.addColorStop(0.46, '#fde8f0');
  shellGrad.addColorStop(0.76, '#ede9fe');
  shellGrad.addColorStop(1.0, '#e0f2fe');

  c.save();
  c.beginPath();
  c.moveTo(0, shellOriginY);
  const [sx0, sy0] = shellPt(startA, 0.90);
  c.lineTo(sx0, sy0);
  for (let i = 0; i < fluteCount; i++) {
    const aMid = startA + (i + 0.5) * stepA;
    const aEnd = startA + (i + 1) * stepA;
    const [cx, cy] = shellPt(aMid, 1.09);
    const [ex, ey] = shellPt(aEnd, 0.90);
    c.quadraticCurveTo(cx, cy, ex, ey);
  }
  c.closePath();
  c.fillStyle = shellGrad;
  c.fill();

  // Soft alternating iridescent nacre flute sheen beams clipped inside the clamshell
  c.save();
  c.clip();
  for (let i = 0; i < fluteCount; i++) {
    const a0 = startA + i * stepA;
    const a1 = a0 + stepA;
    const [p0x, p0y] = shellPt(a0, 1.05);
    const [p1x, p1y] = shellPt(a1, 1.05);
    c.fillStyle =
      i % 3 === 0
        ? 'rgba(255, 255, 255, 0.34)'
        : i % 3 === 1
          ? 'rgba(251, 207, 232, 0.24)'
          : 'rgba(186, 230, 253, 0.26)';
    c.beginPath();
    c.moveTo(0, shellOriginY);
    c.lineTo(p0x, p0y);
    c.lineTo(p1x, p1y);
    c.closePath();
    c.fill();
  }
  c.restore();

  // Subtle radial pearl ribs along the clamshell fan
  c.strokeStyle = 'rgba(190, 148, 168, 0.42)';
  c.lineWidth = 1.0;
  for (let i = 1; i < fluteCount; i++) {
    const aRib = startA + i * stepA;
    const [rx, ry] = shellPt(aRib, 0.89);
    c.beginPath();
    c.moveTo(0, shellOriginY);
    c.lineTo(rx, ry);
    c.stroke();
  }

  // Rose-pearl scalloped shell contour
  c.strokeStyle = '#c08497';
  c.lineWidth = 1.45;
  c.lineJoin = 'round';
  c.stroke();
  c.restore();

  // 3) Soft blush-velvet inner lining peeking inside the crown circlet
  c.fillStyle = '#831843';
  c.beginPath();
  c.ellipse(0, -1.8, 21, 5.6, 0, 0, Math.PI * 2);
  c.fill();

  // 4) Ornate golden filigree crown gallery with twin cat-ear crown peaks
  const goldBodyGrad = c.createLinearGradient(-24, -28, 24, 3);
  goldBodyGrad.addColorStop(0.0, '#fef08a');
  goldBodyGrad.addColorStop(0.45, '#facc15');
  goldBodyGrad.addColorStop(1.0, '#b45309');

  c.fillStyle = goldBodyGrad;
  c.strokeStyle = '#713f12';
  c.lineWidth = 1.75;
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-22.5, 1.8);
  c.lineTo(-24.5, -15.5);
  c.quadraticCurveTo(-19.5, -10.5, -16.5, -11.5);
  // Left sculpted cat-ear crown peak
  c.quadraticCurveTo(-19.5, -20.5, -14.8, -28.2);
  c.quadraticCurveTo(-8.2, -22.5, -6.4, -12.8);
  // Center royal filigree crest arch
  c.quadraticCurveTo(-3.2, -16.8, 0, -24.2);
  c.quadraticCurveTo(3.2, -16.8, 6.4, -12.8);
  // Right sculpted cat-ear crown peak
  c.quadraticCurveTo(8.2, -22.5, 14.8, -28.2);
  c.quadraticCurveTo(19.5, -20.5, 16.5, -11.5);
  c.quadraticCurveTo(19.5, -10.5, 24.5, -15.5);
  c.lineTo(22.5, 1.8);
  c.quadraticCurveTo(0, 7.2, -22.5, 1.8);
  c.closePath();
  c.fill();
  c.stroke();

  // Delicate golden filigree scrollwork highlight along gallery arches
  c.strokeStyle = 'rgba(255, 251, 235, 0.72)';
  c.lineWidth = 1.05;
  c.beginPath();
  c.arc(-11.5, -8.5, 4.2, Math.PI * 1.05, Math.PI * 1.95);
  c.stroke();
  c.beginPath();
  c.arc(11.5, -8.5, 4.2, Math.PI * 1.05, Math.PI * 1.95);
  c.stroke();

  // 5) Twin Faceted Cat-Ear Gemstones: Left Obsidian-Slate + Right Warm Amber-Gold
  const drawCatEarGem = (signX: -1 | 1, isObsidian: boolean): void => {
    c.save();
    c.translate(signX * 12.6, -18.8);
    c.rotate(signX * 0.24);

    const gemGrad = c.createLinearGradient(-4.5, -6.5, 4.5, 6.5);
    if (isObsidian) {
      gemGrad.addColorStop(0.0, '#94a3b8');
      gemGrad.addColorStop(0.35, '#334155');
      gemGrad.addColorStop(0.75, '#0f172a');
      gemGrad.addColorStop(1.0, '#475569');
    } else {
      gemGrad.addColorStop(0.0, '#fef9c3');
      gemGrad.addColorStop(0.35, '#fbbf24');
      gemGrad.addColorStop(0.75, '#d97706');
      gemGrad.addColorStop(1.0, '#fde047');
    }

    c.beginPath();
    c.moveTo(0, -6.4);
    c.quadraticCurveTo(4.8, -0.5, 3.8, 5.2);
    c.quadraticCurveTo(0, 6.8, -3.8, 5.2);
    c.quadraticCurveTo(-4.8, -0.5, 0, -6.4);
    c.closePath();
    c.fillStyle = gemGrad;
    c.fill();
    c.strokeStyle = '#fef08a';
    c.lineWidth = 1.15;
    c.stroke();

    // Faceted crystal highlight lines
    c.strokeStyle = isObsidian ? 'rgba(226, 232, 240, 0.56)' : 'rgba(255, 253, 235, 0.78)';
    c.lineWidth = 0.85;
    c.beginPath();
    c.moveTo(0, -5.2);
    c.lineTo(-2.1, 1.2);
    c.lineTo(0, 5.0);
    c.lineTo(2.1, 1.2);
    c.closePath();
    c.stroke();

    // Specular gem glint dot
    c.fillStyle = 'rgba(255, 255, 255, 0.9)';
    c.beginPath();
    c.arc(-1.1, -1.8, 1.15, 0, Math.PI * 2);
    c.fill();
    c.restore();
  };
  drawCatEarGem(-1, true);
  drawCatEarGem(1, false);

  // 6) Embossed golden filigree crown band studded with luminous white pearl beads
  const bandGrad = c.createLinearGradient(-22, -4.5, 22, 1.5);
  bandGrad.addColorStop(0, '#fef08a');
  bandGrad.addColorStop(0.5, '#facc15');
  bandGrad.addColorStop(1, '#ca8a04');
  c.fillStyle = bandGrad;
  c.beginPath();
  c.moveTo(-19.5, -4.4);
  c.arcTo(22.2, -4.4, 22.2, 1.2, 2.7);
  c.arcTo(22.2, 1.2, -22.2, 1.2, 2.7);
  c.arcTo(-22.2, 1.2, -22.2, -4.4, 2.7);
  c.arcTo(-22.2, -4.4, 22.2, -4.4, 2.7);
  c.closePath();
  c.fill();
  c.strokeStyle = '#854d0e';
  c.lineWidth = 1.2;
  c.stroke();

  const pearlBeadXs = [-16.8, -11.4, -6.2, 6.2, 11.4, 16.8];
  for (const bx of pearlBeadXs) {
    c.fillStyle = '#fffdf7';
    c.strokeStyle = '#b48a64';
    c.lineWidth = 0.85;
    c.beginPath();
    c.arc(bx, -1.6, 2.05, 0, Math.PI * 2);
    c.fill();
    c.stroke();
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(bx - 0.65, -2.2, 0.7, 0, Math.PI * 2);
    c.fill();
  }

  // 7) Glowing central heart diamond jewel in golden filigree cradle
  const heartPulse = 1 + 0.06 * Math.sin(phase * 3.2);
  c.save();
  c.translate(0, -3.4);
  c.scale(heartPulse, heartPulse);

  const heartGlow = c.createRadialGradient(0, 0, 1, 0, 0, 8.8);
  heartGlow.addColorStop(0, 'rgba(255, 248, 220, 0.82)');
  heartGlow.addColorStop(0.6, 'rgba(251, 207, 232, 0.36)');
  heartGlow.addColorStop(1, 'rgba(251, 207, 232, 0)');
  c.fillStyle = heartGlow;
  c.beginPath();
  c.arc(0, 0, 8.8, 0, Math.PI * 2);
  c.fill();

  const heartGrad = c.createRadialGradient(-1.2, -1.6, 0.6, 0, 0.5, 5.8);
  heartGrad.addColorStop(0.0, '#ffffff');
  heartGrad.addColorStop(0.5, '#fef9c3');
  heartGrad.addColorStop(1.0, '#f9a8d4');
  c.fillStyle = heartGrad;
  c.strokeStyle = '#b45309';
  c.lineWidth = 1.15;
  c.beginPath();
  c.moveTo(0, 4.4);
  c.bezierCurveTo(-5.8, 1.4, -6.2, -4.0, -2.6, -4.4);
  c.bezierCurveTo(-0.8, -4.6, 0, -2.8, 0, -2.0);
  c.bezierCurveTo(0, -2.8, 0.8, -4.6, 2.6, -4.4);
  c.bezierCurveTo(6.2, -4.0, 5.8, 1.4, 0, 4.4);
  c.closePath();
  c.fill();
  c.stroke();

  c.fillStyle = 'rgba(255, 255, 255, 0.94)';
  c.beginPath();
  c.arc(-1.8, -1.7, 1.1, 0, Math.PI * 2);
  c.fill();
  c.restore();

  // 8) Luminous pearl finials atop side peaks, twin cat-ear peaks & center crest
  const pearlTips: ReadonlyArray<[number, number, number]> = [
    [-24.8, -16.8, 2.6],
    [-15.1, -29.4, 2.8],
    [0, -26.2, 3.2],
    [15.1, -29.4, 2.8],
    [24.8, -16.8, 2.6],
  ];
  for (const [tx, ty, tr] of pearlTips) {
    const pGrad = c.createRadialGradient(tx - tr * 0.3, ty - tr * 0.3, 0.3, tx, ty, tr);
    pGrad.addColorStop(0, '#ffffff');
    pGrad.addColorStop(0.65, '#fff5f7');
    pGrad.addColorStop(1, '#e2d9f3');
    c.fillStyle = pGrad;
    c.strokeStyle = '#a16207';
    c.lineWidth = 1.05;
    c.beginPath();
    c.arc(tx, ty, tr, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }

  // 9) Twin twinkling fairy starlight glints
  const glint1 = 0.55 + 0.45 * Math.sin(phase * 3.8);
  const glint2 = 0.45 + 0.55 * Math.sin(phase * 4.4 + 1.85);
  drawCrownStarGlint2D(c, 13.5, -31, 4.8, glint1, '#fffbeb');
  drawCrownStarGlint2D(c, -15.5, -28.5, 4.2, glint2, '#ffffff');
}

export function drawGoldenCrown2D(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  tilt: number,
  phase: number,
  scale = 1,
  variant: CrownArtVariant = 'gold',
): void {
  const isDiamond = variant === 'diamond';
  c.save();
  c.translate(x, y);
  c.rotate(tilt);
  c.scale(scale, scale);

  if (variant === 'twin') {
    drawTwinShellCrown2DInternal(c, phase);
    c.restore();
    return;
  }

  // Subtle royal aura shimmer
  const shimmer = (isDiamond ? 0.30 : 0.25) + 0.12 * Math.sin(phase * 2.4);
  const aura = c.createRadialGradient(0, -14, 4, 0, -14, isDiamond ? 38 : 34);
  if (isDiamond) {
    aura.addColorStop(0, `rgba(125, 211, 252, ${shimmer.toFixed(3)})`);
    aura.addColorStop(0.55, `rgba(192, 132, 252, ${(shimmer * 0.42).toFixed(3)})`);
    aura.addColorStop(1, 'rgba(56, 189, 248, 0)');
  } else {
    aura.addColorStop(0, `rgba(255, 224, 96, ${shimmer.toFixed(3)})`);
    aura.addColorStop(1, 'rgba(255, 210, 60, 0)');
  }
  c.fillStyle = aura;
  c.beginPath();
  c.arc(0, -14, isDiamond ? 38 : 34, 0, Math.PI * 2);
  c.fill();

  // Soft velvet inner lining peeking inside the crown
  c.fillStyle = isDiamond ? '#1e3a8a' : '#991b1b';
  c.beginPath();
  c.ellipse(0, -2, 22, 6.2, 0, 0, Math.PI * 2);
  c.fill();

  // 5-peak crown silhouette
  const bodyGrad = c.createLinearGradient(-24, -26, 24, 2);
  if (isDiamond) {
    bodyGrad.addColorStop(0, '#f8fafc');
    bodyGrad.addColorStop(0.32, '#bae6fd');
    bodyGrad.addColorStop(0.68, '#38bdf8');
    bodyGrad.addColorStop(1, '#0284c7');
  } else {
    bodyGrad.addColorStop(0, '#fde047');
    bodyGrad.addColorStop(0.5, '#facc15');
    bodyGrad.addColorStop(1, '#ca8a04');
  }
  c.fillStyle = bodyGrad;
  c.strokeStyle = isDiamond ? '#0c4a6e' : '#713f12';
  c.lineWidth = 2.0;
  c.lineJoin = 'round';
  c.beginPath();
  c.moveTo(-24, 2);
  c.lineTo(-27, -18);
  c.lineTo(-14, -10);
  c.lineTo(-11, -24);
  c.lineTo(-4, -13);
  c.lineTo(0, -29);
  c.lineTo(4, -13);
  c.lineTo(11, -24);
  c.lineTo(14, -10);
  c.lineTo(27, -18);
  c.lineTo(24, 2);
  c.quadraticCurveTo(0, 8, -24, 2);
  c.closePath();
  c.fill();
  c.stroke();

  // Faceted crystal highlight lines for Diamond Crown
  if (isDiamond) {
    c.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    c.lineWidth = 1.1;
    c.beginPath();
    c.moveTo(0, -27);
    c.lineTo(0, -6);
    c.moveTo(-11, -22);
    c.lineTo(-12, -6);
    c.moveTo(11, -22);
    c.lineTo(12, -6);
    c.stroke();
  }

  // Embossed base rim
  c.fillStyle = isDiamond ? '#e0f2fe' : '#fef08a';
  c.beginPath();
  c.moveTo(-19.4, -4.5);
  c.arcTo(22, -4.5, 22, 0.7, 2.6);
  c.arcTo(22, 0.7, -22, 0.7, 2.6);
  c.arcTo(-22, 0.7, -22, -4.5, 2.6);
  c.arcTo(-22, -4.5, 22, -4.5, 2.6);
  c.closePath();
  c.fill();
  c.strokeStyle = isDiamond ? '#0369a1' : '#854d0e';
  c.lineWidth = 1.2;
  c.stroke();

  // Tip finials (faceted diamonds for Diamond Crown, warm pearls for Golden Crown)
  const tips: Array<[number, number]> = [
    [-27, -19],
    [-11, -25.5],
    [0, -30.5],
    [11, -25.5],
    [27, -19],
  ];
  for (const [tx, ty] of tips) {
    c.fillStyle = isDiamond ? '#f0f9ff' : '#fef9c3';
    c.strokeStyle = isDiamond ? '#0284c7' : '#854d0e';
    c.lineWidth = 1.2;
    c.beginPath();
    if (isDiamond) {
      const r = tx === 0 ? 4.2 : 3.2;
      c.moveTo(tx, ty - r);
      c.lineTo(tx + r * 0.78, ty);
      c.lineTo(tx, ty + r);
      c.lineTo(tx - r * 0.78, ty);
      c.closePath();
    } else {
      c.arc(tx, ty, 3.0, 0, Math.PI * 2);
    }
    c.fill();
    c.stroke();
  }

  // Jeweled circlet band
  const jewels: Array<{ jx: number; jy: number; col: string; r: number }> = isDiamond
    ? [
        { jx: 0, jy: -2, col: '#e0f2fe', r: 4.0 },
        { jx: -12.5, jy: -1.6, col: '#c084fc', r: 2.9 },
        { jx: 12.5, jy: -1.6, col: '#22d3ee', r: 2.9 },
      ]
    : [
        { jx: 0, jy: -2, col: '#ef4444', r: 3.6 },
        { jx: -12.5, jy: -1.6, col: '#38bdf8', r: 2.8 },
        { jx: 12.5, jy: -1.6, col: '#34d399', r: 2.8 },
      ];
  for (const j of jewels) {
    c.fillStyle = j.col;
    c.strokeStyle = isDiamond ? '#0c4a6e' : '#713f12';
    c.lineWidth = 1.1;
    c.beginPath();
    if (isDiamond) {
      c.moveTo(j.jx, j.jy - j.r);
      c.lineTo(j.jx + j.r * 0.85, j.jy);
      c.lineTo(j.jx, j.jy + j.r);
      c.lineTo(j.jx - j.r * 0.85, j.jy);
      c.closePath();
    } else {
      c.arc(j.jx, j.jy, j.r, 0, Math.PI * 2);
    }
    c.fill();
    c.stroke();
    c.fillStyle = 'rgba(255, 255, 255, 0.84)';
    c.beginPath();
    c.arc(j.jx - j.r * 0.28, j.jy - j.r * 0.28, j.r * 0.32, 0, Math.PI * 2);
    c.fill();
  }

  // Twinkling starlight glint on crown peak
  const glint = 0.55 + 0.45 * Math.sin(phase * 3.8);
  drawCrownStarGlint2D(c, 10, -24, 5.2, glint);
  if (isDiamond) {
    const glint2 = 0.45 + 0.55 * Math.sin(phase * 4.6 + 1.9);
    drawCrownStarGlint2D(c, -12, -26, 4.4, glint2);
  }

  c.restore();
}

export function drawDiamondCrown2D(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  tilt: number,
  phase: number,
  scale = 1,
): void {
  drawGoldenCrown2D(c, x, y, tilt, phase, scale, 'diamond');
}

export function drawTwinCrown2D(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  tilt: number,
  phase: number,
  scale = 1,
): void {
  drawGoldenCrown2D(c, x, y, tilt, phase, scale, 'twin');
}
