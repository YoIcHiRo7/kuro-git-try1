import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { floorHeight, randomGenerator, TAU } from './water';
import type { makeShadows } from './garden';

const CASTLE_X = -2.30;
const CASTLE_Z = -0.18;
const DEG = Math.PI / 180;

export const ATLANTIS_CASTLE_SCALE = 1.48;
export const ATLANTIS_CASTLE_CENTER = { x: CASTLE_X, z: CASTLE_Z } as const;
export const ATLANTIS_COLLIDER = {
  x: CASTLE_X,
  z: CASTLE_Z,
  bodyRadius: 1.14,
  roofY: 1.32,
  upperFloorY: -0.54,
  upperCeilY: 0.72,
} as const;

export const ATLANTIS_PORTALS = {
  // Ground sand-level front-right archway for crabs / hermit crab / lobster
  sandApproach: [-0.66, 0.72] as readonly [number, number],
  sandDoor: [-1.42, 0.34] as readonly [number, number],
  sandInside: [-2.28, -0.16] as readonly [number, number],
  // Mid-water grand colonnade archway for swimming fish
  swimApproachRight: [-0.60, 0.14, 0.38] as readonly [number, number, number],
  swimInside: [-2.28, 0.10, -0.12] as readonly [number, number, number],
  swimExitFront: [-1.84, 0.28, 1.08] as readonly [number, number, number],
} as const;

// ─── Procedural 256×256 Canvas Textures ─────────────────────────────────────

function makeLimestoneTextures(): { map: T.CanvasTexture; bumpMap: T.CanvasTexture } {
  const size = 256;
  const rnd = randomGenerator(9183);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d')!;

  // Base warm bleached pearl-limestone gradient (slightly more seafoam-washed near bottom)
  const baseGrad = ctx.createLinearGradient(0, 0, 0, size);
  baseGrad.addColorStop(0, '#eee6d4');
  baseGrad.addColorStop(0.58, '#e3d9c3');
  baseGrad.addColorStop(0.84, '#d1d5c5');
  baseGrad.addColorStop(1, '#b5c8be');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  bctx.fillStyle = '#c8c8c8';
  bctx.fillRect(0, 0, size, size);

  // Staggered ashlar masonry courses
  const rows = 8;
  const rowH = size / rows;
  const blockTones = ['#efe7d6', '#e7dec9', '#dfd4bc', '#e5e0cf', '#d7d5c6', '#ece2cc'];
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    const cols = 4;
    const colW = size / cols;
    const offset = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * colW + offset;
      const tone = blockTones[Math.floor(rnd() * blockTones.length)];
      ctx.fillStyle = tone;
      ctx.globalAlpha = 0.45 + rnd() * 0.35;
      ctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);

      // Subtle top highlight & lower bevel
      ctx.fillStyle = 'rgba(255, 252, 242, 0.32)';
      ctx.fillRect(x + 2, y + 2, colW - 4, 2.5);
      ctx.fillStyle = 'rgba(72, 66, 56, 0.16)';
      ctx.fillRect(x + 2, y + rowH - 4, colW - 4, 2);

      // Bump face relief
      const bVal = 185 + Math.floor(rnd() * 35);
      bctx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
      bctx.fillRect(x + 2, y + 2, colW - 4, rowH - 4);
    }
    // Horizontal mortar seam
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(62, 74, 72, 0.34)';
    ctx.fillRect(0, y, size, 2);
    bctx.fillStyle = '#5a5a5a';
    bctx.fillRect(0, y, size, 2.2);

    // Vertical mortar joints
    for (let c = 0; c <= cols; c++) {
      const jx = (c * colW + offset) % size;
      ctx.fillStyle = 'rgba(62, 74, 72, 0.30)';
      ctx.fillRect(jx, y, 2, rowH);
      bctx.fillStyle = '#626262';
      bctx.fillRect(jx, y, 2, rowH);
    }
  }
  ctx.globalAlpha = 1;

  // Seafoam marble veining
  for (let i = 0; i < 16; i++) {
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(92, 168, 162, 0.14)' : 'rgba(255, 250, 238, 0.22)';
    ctx.lineWidth = 0.8 + rnd() * 1.8;
    ctx.beginPath();
    let vx = rnd() * size;
    let vy = rnd() * size;
    ctx.moveTo(vx, vy);
    for (let s = 0; s < 5; s++) {
      vx += (rnd() - 0.3) * 34;
      vy += (rnd() - 0.5) * 20;
      ctx.lineTo(vx, vy);
    }
    ctx.stroke();
  }

  // Pitted limestone weathering speckles
  for (let i = 0; i < 420; i++) {
    const px = rnd() * size;
    const py = rnd() * size;
    const pr = 0.7 + rnd() * 1.8;
    const dark = rnd() > 0.45;
    ctx.fillStyle = dark ? 'rgba(84, 80, 68, 0.14)' : 'rgba(255, 252, 240, 0.20)';
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, TAU);
    ctx.fill();
    if (dark) {
      bctx.fillStyle = 'rgba(95, 95, 95, 0.45)';
      bctx.fillRect(px, py, pr, pr);
    }
  }

  // Delicate weathered hairline stone cracks
  for (let i = 0; i < 9; i++) {
    let cx = rnd() * size;
    let cy = rnd() * size;
    ctx.strokeStyle = 'rgba(54, 62, 58, 0.36)';
    ctx.lineWidth = 1.05;
    bctx.strokeStyle = '#3c3c3c';
    bctx.lineWidth = 1.4;
    ctx.beginPath();
    bctx.beginPath();
    ctx.moveTo(cx, cy);
    bctx.moveTo(cx, cy);
    for (let seg = 0; seg < 6; seg++) {
      cx += (rnd() - 0.5) * 20;
      cy += 5 + rnd() * 12;
      ctx.lineTo(cx, cy);
      bctx.lineTo(cx, cy);
    }
    ctx.stroke();
    bctx.stroke();
  }

  // Soft teal mossy wash near the base of the stone
  for (let i = 0; i < 95; i++) {
    const mx = rnd() * size;
    const my = size * (0.64 + rnd() * 0.36);
    const mr = 6 + rnd() * 18;
    const strength = Math.max(0, (my / size - 0.62) / 0.38);
    const g = ctx.createRadialGradient(mx, my, 1, mx, my, mr);
    g.addColorStop(0, `rgba(26, 128, 118, ${0.26 * strength})`);
    g.addColorStop(1, 'rgba(26, 128, 118, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(mx - mr, my - mr, mr * 2, mr * 2);
  }

  // Subtle antique gold hairline inlay accent along the top trim course
  ctx.fillStyle = 'rgba(214, 172, 78, 0.48)';
  ctx.fillRect(0, 3, size, 2.5);

  const map = new T.CanvasTexture(colorCanvas);
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new T.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = bumpMap.wrapT = T.RepeatWrapping;

  return { map, bumpMap };
}

function makeGreekKeyFriezeTexture(): T.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Weathered seafoam-ivory background
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#ebe3cf');
  bg.addColorStop(0.5, '#dfd6be');
  bg.addColorStop(1, '#c8d1c7');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Recessed deep sea-teal frieze band
  ctx.fillStyle = '#14444e';
  ctx.fillRect(0, 24, w, 80);

  // Top & bottom molded antique-gold border bars
  const drawGoldBar = (y: number, bh: number) => {
    const g = ctx.createLinearGradient(0, y, 0, y + bh);
    g.addColorStop(0, '#f8e096');
    g.addColorStop(0.5, '#d9a944');
    g.addColorStop(1, '#9f7222');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, w, bh);
  };
  drawGoldBar(14, 10);
  drawGoldBar(104, 10);

  // Repeating antique gold Greek-key meander pattern (4 crisp tiles across 256px)
  const tiles = 4;
  const tw = w / tiles;
  ctx.strokeStyle = '#ebc25c';
  ctx.lineWidth = 7.5;
  ctx.lineCap = 'square';
  ctx.lineJoin = 'miter';

  for (let i = 0; i < tiles; i++) {
    const ox = i * tw;
    const u = tw / 8;
    const yTop = 36;
    const yMid1 = 50;
    const yMid2 = 76;
    const yBot = 92;

    ctx.beginPath();
    ctx.moveTo(ox, yBot);
    ctx.lineTo(ox + u * 6.2, yBot);
    ctx.lineTo(ox + u * 6.2, yTop);
    ctx.lineTo(ox + u * 1.4, yTop);
    ctx.lineTo(ox + u * 1.4, yMid2);
    ctx.lineTo(ox + u * 4.4, yMid2);
    ctx.lineTo(ox + u * 4.4, yMid1);
    ctx.lineTo(ox + u * 3.0, yMid1);
    ctx.stroke();

    // Inner bright specular highlight pass
    ctx.strokeStyle = 'rgba(255, 243, 194, 0.55)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    ctx.strokeStyle = '#ebc25c';
    ctx.lineWidth = 7.5;
  }

  const tex = new T.CanvasTexture(canvas);
  tex.wrapS = T.RepeatWrapping;
  tex.wrapT = T.ClampToEdgeWrapping;
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeFloorMosaicTexture(): T.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;

  // Pearl stone disk background
  ctx.fillStyle = '#ddd4be';
  ctx.fillRect(0, 0, size, size);

  // Concentric turquoise & gold Atlantean medallion rings
  const ring = (r: number, color: string, width: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(half, half, r, 0, TAU);
    ctx.stroke();
  };

  ctx.fillStyle = '#154e5d';
  ctx.beginPath();
  ctx.arc(half, half, 94, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#e6dec9';
  ctx.beginPath();
  ctx.arc(half, half, 74, 0, TAU);
  ctx.fill();

  ctx.fillStyle = '#0e5b6e';
  ctx.beginPath();
  ctx.arc(half, half, 46, 0, TAU);
  ctx.fill();

  // 8-point Atlantean compass star
  ctx.fillStyle = '#e6bc58';
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a = (i * Math.PI) / 8;
    const rad = i % 2 === 0 ? 42 : 17;
    const px = half + Math.cos(a) * rad;
    const py = half + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();

  // Glowing aqua core jewel
  const g = ctx.createRadialGradient(half, half, 2, half, half, 20);
  g.addColorStop(0, '#c8fbff');
  g.addColorStop(0.55, '#22d3ee');
  g.addColorStop(1, '#0e7490');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(half, half, 18, 0, TAU);
  ctx.fill();

  ring(108, '#d9ab48', 5);
  ring(94, '#f0d07c', 3);
  ring(74, '#d9ab48', 4);
  ring(47, '#38e8ff', 2.5);

  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function makeOrbGlowTexture(): T.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 2, half, half, half);
  grad.addColorStop(0, 'rgba(240, 255, 255, 1)');
  grad.addColorStop(0.22, 'rgba(116, 245, 255, 0.85)');
  grad.addColorStop(0.52, 'rgba(20, 195, 232, 0.34)');
  grad.addColorStop(0.82, 'rgba(10, 145, 196, 0.08)');
  grad.addColorStop(1, 'rgba(10, 145, 196, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new T.CanvasTexture(c);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

// ─── Geometry Normalization & Custom Classical Architecture Primitives ──────

function normalizeGeo(g: T.BufferGeometry): T.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  if (!out.attributes.normal) out.computeVertexNormals();
  if (!out.attributes.uv) {
    const count = out.attributes.position.count;
    out.setAttribute('uv', new T.Float32BufferAttribute(new Float32Array(count * 2), 2));
  }
  for (const key of Object.keys(out.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      out.deleteAttribute(key);
    }
  }
  if (out !== g) g.dispose();
  return out;
}

function mergeAndDispose(geos: T.BufferGeometry[]): T.BufferGeometry {
  const normalized = geos.map(normalizeGeo);
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) throw new Error('Failed to merge Atlantis castle geometries');
  return merged;
}

function mergeColoredAndDispose(geos: T.BufferGeometry[]): T.BufferGeometry {
  const normalized = geos.map((g) => {
    const out = g.index ? g.toNonIndexed() : g;
    if (!out.attributes.normal) out.computeVertexNormals();
    for (const key of Object.keys(out.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'color') {
        out.deleteAttribute(key);
      }
    }
    if (out !== g) g.dispose();
    return out;
  });
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) throw new Error('Failed to merge Atlantis organic geometries');
  return merged;
}

function colorizeGeo(g: T.BufferGeometry, baseHex: number, topHex: number): T.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.computeBoundingBox();
  const bb = out.boundingBox!;
  const span = Math.max(1e-4, bb.max.y - bb.min.y);
  const pos = out.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c0 = new T.Color(baseHex);
  const c1 = new T.Color(topHex);
  const tmp = new T.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = T.MathUtils.clamp((pos.getY(i) - bb.min.y) / span, 0, 1);
    tmp.copy(c0).lerp(c1, t);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  out.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
  if (out !== g) g.dispose();
  return out;
}

/**
 * Watertight annular sector wall / terrace block using math angles (x = r*cos(a), z = r*sin(a)).
 * All 6 faces have verified outward right-handed winding and masonry-friendly UVs.
 */
function makeArcBlock(
  rIn: number,
  rOut: number,
  y0: number,
  y1: number,
  aStart: number,
  aEnd: number,
  segs: number,
  uvScaleU = 1.4,
  uvScaleV = 1.0,
  vOffset = 0,
): T.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const pushQuad = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    ua: number,
    va: number,
    ub: number,
    vb: number,
    uc: number,
    vc: number,
    ud: number,
    vd: number,
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    uvs.push(ua, va, ub, vb, uc, vc, ua, va, uc, vc, ud, vd);
  };

  const fullCircle = Math.abs(aEnd - aStart) >= TAU - 1e-4;
  const dA = (aEnd - aStart) / segs;
  const h = y1 - y0;
  const v0 = vOffset;
  const v1 = vOffset + h * uvScaleV;

  for (let i = 0; i < segs; i++) {
    const a0 = aStart + i * dA;
    const a1 = aStart + (i + 1) * dA;
    const c0 = Math.cos(a0),
      s0 = Math.sin(a0);
    const c1 = Math.cos(a1),
      s1 = Math.sin(a1);

    const uOut0 = i * dA * rOut * uvScaleU;
    const uOut1 = (i + 1) * dA * rOut * uvScaleU;
    const uIn0 = i * dA * rIn * uvScaleU;
    const uIn1 = (i + 1) * dA * rIn * uvScaleU;

    // Outer face (+radial)
    pushQuad(
      rOut * c0,
      y0,
      rOut * s0,
      rOut * c0,
      y1,
      rOut * s0,
      rOut * c1,
      y1,
      rOut * s1,
      rOut * c1,
      y0,
      rOut * s1,
      uOut0,
      v0,
      uOut0,
      v1,
      uOut1,
      v1,
      uOut1,
      v0,
    );

    // Inner face (-radial)
    pushQuad(
      rIn * c0,
      y0,
      rIn * s0,
      rIn * c1,
      y0,
      rIn * s1,
      rIn * c1,
      y1,
      rIn * s1,
      rIn * c0,
      y1,
      rIn * s0,
      uIn0,
      v0,
      uIn1,
      v0,
      uIn1,
      v1,
      uIn0,
      v1,
    );

    // Top cap (+Y)
    pushQuad(
      rIn * c0,
      y1,
      rIn * s0,
      rIn * c1,
      y1,
      rIn * s1,
      rOut * c1,
      y1,
      rOut * s1,
      rOut * c0,
      y1,
      rOut * s0,
      uIn0,
      0,
      uIn1,
      0,
      uOut1,
      (rOut - rIn) * uvScaleU,
      uOut0,
      (rOut - rIn) * uvScaleU,
    );

    // Bottom cap (-Y)
    pushQuad(
      rIn * c0,
      y0,
      rIn * s0,
      rOut * c0,
      y0,
      rOut * s0,
      rOut * c1,
      y0,
      rOut * s1,
      rIn * c1,
      y0,
      rIn * s1,
      uIn0,
      0,
      uOut0,
      (rOut - rIn) * uvScaleU,
      uOut1,
      (rOut - rIn) * uvScaleU,
      uIn1,
      0,
    );
  }

  if (!fullCircle) {
    const cs = Math.cos(aStart),
      ss = Math.sin(aStart);
    const ce = Math.cos(aEnd),
      se = Math.sin(aEnd);
    const capW = (rOut - rIn) * uvScaleU;

    // Start cap (-da)
    pushQuad(
      rIn * cs,
      y0,
      rIn * ss,
      rIn * cs,
      y1,
      rIn * ss,
      rOut * cs,
      y1,
      rOut * ss,
      rOut * cs,
      y0,
      rOut * ss,
      0,
      v0,
      0,
      v1,
      capW,
      v1,
      capW,
      v0,
    );

    // End cap (+da)
    pushQuad(
      rIn * ce,
      y0,
      rIn * se,
      rOut * ce,
      y0,
      rOut * se,
      rOut * ce,
      y1,
      rOut * se,
      rIn * ce,
      y1,
      rIn * se,
      0,
      v0,
      capW,
      v0,
      capW,
      v1,
      0,
      v1,
    );
  }

  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Curved classical archway spandrel spanning between two angles on the circular colonnade.
 * Bottom soffit arches gracefully upward so creatures pass underneath with wide clearance.
 */
function makeCurvedArchSpan(
  rIn: number,
  rOut: number,
  ySpring: number,
  yTop: number,
  aStart: number,
  aEnd: number,
  archRise: number,
  segs = 18,
): T.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const pushQuad = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    ua: number,
    va: number,
    ub: number,
    vb: number,
    uc: number,
    vc: number,
    ud: number,
    vd: number,
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz, ax, ay, az, cx, cy, cz, dx, dy, dz);
    uvs.push(ua, va, ub, vb, uc, vc, ua, va, uc, vc, ud, vd);
  };

  const yArch = (u: number) => ySpring + archRise * Math.pow(Math.max(0, Math.sin(Math.PI * u)), 0.72);
  const dA = (aEnd - aStart) / segs;

  for (let i = 0; i < segs; i++) {
    const u0 = i / segs;
    const u1 = (i + 1) / segs;
    const a0 = aStart + i * dA;
    const a1 = aStart + (i + 1) * dA;
    const c0 = Math.cos(a0),
      s0 = Math.sin(a0);
    const c1 = Math.cos(a1),
      s1 = Math.sin(a1);
    const yb0 = yArch(u0);
    const yb1 = yArch(u1);

    // Outer face
    pushQuad(
      rOut * c0,
      yb0,
      rOut * s0,
      rOut * c0,
      yTop,
      rOut * s0,
      rOut * c1,
      yTop,
      rOut * s1,
      rOut * c1,
      yb1,
      rOut * s1,
      u0,
      0.56,
      u0,
      0.96,
      u1,
      0.96,
      u1,
      0.56,
    );

    // Inner face
    pushQuad(
      rIn * c0,
      yb0,
      rIn * s0,
      rIn * c1,
      yb1,
      rIn * s1,
      rIn * c1,
      yTop,
      rIn * s1,
      rIn * c0,
      yTop,
      rIn * s0,
      u0,
      0.56,
      u1,
      0.56,
      u1,
      0.96,
      u0,
      0.96,
    );

    // Top face
    pushQuad(
      rIn * c0,
      yTop,
      rIn * s0,
      rIn * c1,
      yTop,
      rIn * s1,
      rOut * c1,
      yTop,
      rOut * s1,
      rOut * c0,
      yTop,
      rOut * s0,
      u0,
      0.65,
      u1,
      0.65,
      u1,
      0.92,
      u0,
      0.92,
    );

    // Arched bottom soffit face (-Y / inward)
    pushQuad(
      rIn * c0,
      yb0,
      rIn * s0,
      rOut * c0,
      yb0,
      rOut * s0,
      rOut * c1,
      yb1,
      rOut * s1,
      rIn * c1,
      yb1,
      rIn * s1,
      u0,
      0.58,
      u0,
      0.84,
      u1,
      0.84,
      u1,
      0.58,
    );
  }

  // End caps at springing points
  const cs = Math.cos(aStart),
    ss = Math.sin(aStart);
  const ce = Math.cos(aEnd),
    se = Math.sin(aEnd);
  pushQuad(
    rIn * cs,
    ySpring,
    rIn * ss,
    rIn * cs,
    yTop,
    rIn * ss,
    rOut * cs,
    yTop,
    rOut * ss,
    rOut * cs,
    ySpring,
    rOut * ss,
    0,
    0.56,
    0,
    0.96,
    0.25,
    0.96,
    0.25,
    0.56,
  );
  pushQuad(
    rIn * ce,
    ySpring,
    rIn * se,
    rOut * ce,
    ySpring,
    rOut * se,
    rOut * ce,
    yTop,
    rOut * se,
    rIn * ce,
    yTop,
    rIn * se,
    0,
    0.56,
    0.25,
    0.56,
    0.25,
    0.96,
    0,
    0.96,
  );

  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  g.computeVertexNormals();
  return g;
}

/**
 * Real 3D fluted Doric column shaft with smooth indexed shading along 12 concave flutes.
 */
function makeFlutedShaft(
  rBot: number,
  rTop: number,
  height: number,
  flutes = 12,
  fractureSlope = 0,
): T.BufferGeometry {
  const radSegs = flutes * 2;
  const hSegs = flutes >= 10 ? 3 : 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= hSegs; iy++) {
    const v = iy / hSegs;
    const baseR = T.MathUtils.lerp(rBot, rTop, v);
    // Classical subtle entasis swell around 1/3 height
    const entasis = 1 + 0.032 * Math.sin(Math.PI * v);
    for (let ix = 0; ix <= radSegs; ix++) {
      const u = ix / radSegs;
      const theta = u * TAU;
      const fluteDepth = 0.078 * Math.abs(Math.sin(flutes * theta * 0.5));
      const r = baseR * entasis * (1 - fluteDepth);
      const x = r * Math.cos(theta);
      const z = r * Math.sin(theta);
      const topTilt = fractureSlope !== 0 ? v * fractureSlope * Math.cos(theta - 0.5) * rTop * 2.4 : 0;
      const y = v * height + topTilt;
      positions.push(x, y, z);
      uvs.push(u * 2, v * 1.4);
    }
  }

  const stride = radSegs + 1;
  for (let iy = 0; iy < hSegs; iy++) {
    for (let ix = 0; ix < radSegs; ix++) {
      const a = iy * stride + ix;
      const b = (iy + 1) * stride + ix;
      const c = (iy + 1) * stride + (ix + 1);
      const d = iy * stride + (ix + 1);
      // Outward winding (+radial)
      indices.push(a, b, c, a, c, d);
    }
  }

  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return normalizeGeo(g);
}

/**
 * Complete classical Doric column with square base plinth, molded torus, 12-flute shaft,
 * antique gold necking ring, flared echinus, and square abacus capital.
 */
function addClassicalColumn(
  stoneParts: T.BufferGeometry[],
  goldParts: T.BufferGeometry[],
  x: number,
  y0: number,
  z: number,
  height: number,
  rShaft: number,
  yaw = 0,
) {
  const plinthH = Math.min(0.055, height * 0.08);
  const torusH = Math.min(0.028, height * 0.04);
  const capH = Math.min(0.055, height * 0.08);
  const abacusH = Math.min(0.036, height * 0.055);
  const shaftH = Math.max(0.08, height - plinthH - torusH - capH - abacusH);

  const place = (g: T.BufferGeometry, dy: number) => {
    if (yaw !== 0) g.rotateY(yaw);
    g.translate(x, y0 + dy, z);
    return g;
  };

  const isMini = rShaft < 0.03;
  const capSegs = isMini ? 10 : 14;
  // Base plinth + torus
  stoneParts.push(place(new T.BoxGeometry(rShaft * 2.75, plinthH, rShaft * 2.75), plinthH * 0.5));
  stoneParts.push(
    place(new T.CylinderGeometry(rShaft * 1.18, rShaft * 1.32, torusH, capSegs), plinthH + torusH * 0.5),
  );

  // Fluted Doric shaft
  stoneParts.push(place(makeFlutedShaft(rShaft, rShaft * 0.86, shaftH, isMini ? 8 : 12), plinthH + torusH));

  // Antique gold astragal collar ring below echinus
  const neckY = plinthH + torusH + shaftH;
  goldParts.push(
    place(
      new T.TorusGeometry(rShaft * 0.91, Math.max(0.009, rShaft * 0.16), 6, isMini ? 10 : 14).rotateX(Math.PI / 2),
      neckY + 0.004,
    ),
  );

  // Flared echinus + square abacus capital
  stoneParts.push(place(new T.CylinderGeometry(rShaft * 1.28, rShaft * 0.87, capH, capSegs), neckY + capH * 0.5));
  stoneParts.push(
    place(new T.BoxGeometry(rShaft * 2.7, abacusH, rShaft * 2.7), neckY + capH + abacusH * 0.5),
  );
}

/**
 * Sculpted Atlantis ogee/onion crystal dome + raised golden meridian ribs + collar ring.
 */
function buildCrystalDome(
  baseR: number,
  height: number,
  ribCount: number,
  ribRadius: number,
): { domeGeo: T.BufferGeometry; goldParts: T.BufferGeometry[] } {
  const steps = 18;
  const profile: T.Vector2[] = [];
  const radiusAt = (t: number) => {
    if (t <= 0) return baseR * 0.95;
    if (t >= 1) return 0.005;
    // Slight Atlantean temple-onion bulge near base, sweeping to refined ogee crown
    const bulge = 1 + 0.08 * Math.sin(Math.min(1, t * 2.2) * Math.PI);
    const dome = Math.cos(t * Math.PI * 0.5);
    const ogee = Math.pow(1 - t, 1.28);
    return baseR * (0.58 * dome + 0.42 * ogee) * bulge;
  };
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    profile.push(new T.Vector2(radiusAt(t), t * height));
  }
  const domeGeo = normalizeGeo(new T.LatheGeometry(profile, 28));

  const goldParts: T.BufferGeometry[] = [];
  // Golden scalloped collar at base of dome
  goldParts.push(
    new T.TorusGeometry(baseR * 0.99, ribRadius * 1.65, 8, 32).rotateX(Math.PI / 2).translate(0, ribRadius * 0.6, 0),
  );

  // Raised golden meridian ribs hugging the crystal shell
  for (let r = 0; r < ribCount; r++) {
    const a = (r * TAU) / ribCount;
    const ca = Math.cos(a),
      sa = Math.sin(a);
    const pts: T.Vector3[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const rad = radiusAt(t) + ribRadius * 0.45;
      pts.push(new T.Vector3(rad * ca, t * height, rad * sa));
    }
    const curve = new T.CatmullRomCurve3(pts);
    goldParts.push(new T.TubeGeometry(curve, 14, ribRadius, 6, false));
  }

  // Golden lotus cap at apex
  goldParts.push(new T.CylinderGeometry(baseR * 0.05, baseR * 0.14, height * 0.11, 12).translate(0, height * 0.96, 0));

  return { domeGeo, goldParts };
}

/**
 * Miniature iconic Poseidon Golden Trident spire crowning the central crystal dome.
 */
function buildGoldenTridentSpire(height: number): T.BufferGeometry[] {
  const parts: T.BufferGeometry[] = [];
  // Central shaft
  parts.push(new T.CylinderGeometry(0.008, 0.014, height * 0.84, 8).translate(0, height * 0.42, 0));
  // Central diamond spearhead
  parts.push(new T.ConeGeometry(0.019, height * 0.28, 4).translate(0, height * 0.88, 0));
  // Ornamental ring collar
  parts.push(new T.TorusGeometry(0.022, 0.007, 6, 14).rotateX(Math.PI / 2).translate(0, height * 0.34, 0));

  // Graceful curved trident fork (oriented facing front-right toward default camera)
  const forkSpan = 0.072;
  const forkY0 = height * 0.46;
  const forkY1 = height * 0.80;
  const curve = new T.CatmullRomCurve3([
    new T.Vector3(-forkSpan, forkY1, 0),
    new T.Vector3(-forkSpan * 0.78, forkY0 + 0.012, 0),
    new T.Vector3(0, forkY0, 0),
    new T.Vector3(forkSpan * 0.78, forkY0 + 0.012, 0),
    new T.Vector3(forkSpan, forkY1, 0),
  ]);
  parts.push(new T.TubeGeometry(curve, 16, 0.0085, 6, false));

  // Left & right trident prong tips
  for (const s of [-1, 1]) {
    parts.push(
      new T.ConeGeometry(0.013, height * 0.22, 4)
        .rotateZ(-s * 0.14)
        .translate(s * (forkSpan + 0.003), forkY1 + height * 0.09, 0),
    );
  }
  return parts;
}

/**
 * Small Atlantean golden crest keystone emblem mounted over the front-right grand archways.
 */
function addArchKeystoneCrest(goldParts: T.BufferGeometry[], x: number, y: number, z: number, facingAngle: number, scale = 1) {
  const yaw = Math.PI * 0.5 - facingAngle;
  const place = (g: T.BufferGeometry) => {
    g.scale(scale, scale, scale);
    g.rotateY(yaw);
    g.translate(x, y, z);
    goldParts.push(g);
  };
  place(new T.OctahedronGeometry(0.044, 0).scale(0.95, 1.25, 0.45));
  place(new T.TorusGeometry(0.056, 0.009, 6, 16));
  place(new T.ConeGeometry(0.014, 0.052, 4).translate(0, 0.068, 0));
}

// ─── Main Castle Builder ────────────────────────────────────────────────────

export function buildAtlantisCastle(scene: T.Scene, shadow: ReturnType<typeof makeShadows>) {
  const baseY = floorHeight(CASTLE_X, CASTLE_Z);
  const root = new T.Group();
  root.name = 'atlantis_castle';
  root.position.set(CASTLE_X, baseY, CASTLE_Z);
  root.scale.setScalar(ATLANTIS_CASTLE_SCALE);

  // Materials
  const { map: limestoneMap, bumpMap: limestoneBump } = makeLimestoneTextures();
  const friezeMap = makeGreekKeyFriezeTexture();
  const floorMosaicMap = makeFloorMosaicTexture();
  const orbGlowMap = makeOrbGlowTexture();

  const limestoneMat = new T.MeshStandardMaterial({
    map: limestoneMap,
    bumpMap: limestoneBump,
    bumpScale: 0.018,
    roughness: 0.72,
    metalness: 0.04,
  });

  const friezeMat = new T.MeshStandardMaterial({
    map: friezeMap,
    roughness: 0.56,
    metalness: 0.16,
  });

  const floorMosaicMat = new T.MeshStandardMaterial({
    map: floorMosaicMap,
    roughness: 0.48,
    metalness: 0.1,
  });

  const interiorWallMat = new T.MeshStandardMaterial({
    color: 0x071e30,
    emissive: 0x031320,
    emissiveIntensity: 0.4,
    roughness: 0.9,
    metalness: 0.04,
  });

  const goldMat = new T.MeshStandardMaterial({
    color: 0xe6b94c,
    emissive: 0x513004,
    emissiveIntensity: 0.34,
    metalness: 0.52,
    roughness: 0.26,
  });

  const mainDomeMat = new T.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.34,
    roughness: 0.14,
    metalness: 0.12,
    transparent: true,
    opacity: 0.86,
  });

  const sideDomeMat = new T.MeshStandardMaterial({
    color: 0x5eead4,
    emissive: 0x0891b2,
    emissiveIntensity: 0.3,
    roughness: 0.16,
    metalness: 0.1,
    transparent: true,
    opacity: 0.87,
  });

  const orbCoreMat = new T.MeshStandardMaterial({
    color: 0xcffafe,
    emissive: 0x22d3ee,
    emissiveIntensity: 1.05,
    roughness: 0.08,
    metalness: 0.1,
  });

  const towerBeaconMat = new T.MeshStandardMaterial({
    color: 0xa5f3fc,
    emissive: 0x22d3ee,
    emissiveIntensity: 0.7,
    roughness: 0.12,
  });

  const organicMat = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.02,
  });

  const stoneParts: T.BufferGeometry[] = [];
  const friezeParts: T.BufferGeometry[] = [];
  const interiorParts: T.BufferGeometry[] = [];
  const goldParts: T.BufferGeometry[] = [];
  const sideDomeParts: T.BufferGeometry[] = [];
  const beaconParts: T.BufferGeometry[] = [];
  const organicParts: T.BufferGeometry[] = [];

  // ── 1. Stepped Horseshoe Terraced Foundation & Sunken Entrance Steps ──────
  // Leaves the widened front-right crab corridor (-28°..+106°, sandDoor at local +0.60, +0.35) 100% open!
  stoneParts.push(makeArcBlock(0.58, 0.79, -0.15, 0.055, 103 * DEG, 335 * DEG, 26, 1.3, 1.2));
  stoneParts.push(makeArcBlock(0.59, 0.75, 0.04, 0.115, 108 * DEG, 330 * DEG, 24, 1.3, 1.2));

  // Flanking miniature sunken stone steps descending outward outside the -28°..+106° crab doorway
  // Left cheek steps (outside G3 at 106°, max radius <= 0.95 so frontmost world Z <= +1.20)
  stoneParts.push(makeArcBlock(0.64, 0.78, -0.12, 0.055, 105 * DEG, 128 * DEG, 6, 1.4, 1.0));
  stoneParts.push(makeArcBlock(0.75, 0.87, -0.14, 0.022, 104 * DEG, 126 * DEG, 6, 1.4, 1.0));
  stoneParts.push(makeArcBlock(0.84, 0.95, -0.15, -0.012, 103 * DEG, 124 * DEG, 6, 1.4, 1.0));

  // Right cheek steps (outside G4 at -28°, tucked smoothly toward G5 & right watchtower)
  stoneParts.push(makeArcBlock(0.64, 0.78, -0.12, 0.055, -38 * DEG, -22 * DEG, 6, 1.4, 1.0));
  stoneParts.push(makeArcBlock(0.75, 0.86, -0.14, 0.022, -36 * DEG, -20 * DEG, 6, 1.4, 1.0));
  stoneParts.push(makeArcBlock(0.84, 0.94, -0.15, -0.012, -34 * DEG, -18 * DEG, 6, 1.4, 1.0));

  // Buried stone footing pads beneath outer portico wing columns G5 & G6
  stoneParts.push(new T.BoxGeometry(0.19, 0.19, 0.19).translate(0.80, -0.048, -0.26));
  stoneParts.push(new T.BoxGeometry(0.18, 0.19, 0.18).translate(-0.72, -0.048, 0.22));

  // Sunken antique threshold flagstones kissed flush into sand along sandDoor -> sandApproach
  // (Kept <= -0.015 so crabs walk smoothly right over them with zero clipping)
  for (const [fx, fz, fw, fd, fyRot] of [
    [0.52, 0.28, 0.24, 0.17, 0.54],
    [0.74, 0.44, 0.22, 0.16, 0.52],
    [0.95, 0.55, 0.19, 0.14, 0.58],
    [0.24, 0.14, 0.28, 0.20, 0.50],
  ]) {
    stoneParts.push(
      new T.BoxGeometry(fw, 0.045, fd).rotateY(-fyRot).translate(fx, -0.036, fz),
    );
  }

  // Subtle recessed dark sanctuary inner floor rim (flush at -0.028 so crab shadow floats cleanly above)
  interiorParts.push(new T.CylinderGeometry(0.58, 0.59, 0.03, 28).translate(0, -0.04, 0));

  // Low decorative gold cheek-post finials flanking outside the -28°..+106° entrance terrace edges
  for (const [bx, bz] of [
    [0.78 * Math.cos(106 * DEG), 0.78 * Math.sin(106 * DEG)],
    [0.86, -0.30],
  ]) {
    stoneParts.push(new T.CylinderGeometry(0.055, 0.068, 0.14, 10).translate(bx, 0.06, bz));
    goldParts.push(new T.SphereGeometry(0.04, 12, 8).translate(bx, 0.155, bz));
  }

  // ── 2. Hollow Ground Sanctuary Chamber (ly = 0.00 → 0.92) ─────────────────
  // Back curved stone apse wall sweeps from a = 144° (front-left) around 180° & 270° to 332° (-28°, back-right).
  // Front (+Z) and Right (+X) remain completely open across a massive 134° bay (-28° → +106°)!
  stoneParts.push(makeArcBlock(0.58, 0.72, -0.06, 0.92, 144 * DEG, 332 * DEG, 26, 1.5, 1.05));

  // Deep shadowed dark-teal interior backdrop wall (#071e30) + dark sanctuary vaulted ceiling disk
  interiorParts.push(makeArcBlock(0.552, 0.585, -0.04, 0.92, 145 * DEG, 331 * DEG, 24, 1.0, 1.0));
  interiorParts.push(new T.CylinderGeometry(0.61, 0.61, 0.022, 28).translate(0, 0.912, 0));

  // Subtle recessed carved interior ribs & golden sanctuary niche trim along the back curve
  for (const aDeg of [180, 225, 270, 310]) {
    const a = aDeg * DEG;
    const rx = 0.548 * Math.cos(a);
    const rz = 0.548 * Math.sin(a);
    goldParts.push(
      new T.TorusGeometry(0.09, 0.008, 6, 16, Math.PI)
        .rotateY(Math.PI * 0.5 - a)
        .translate(rx, 0.59, rz),
    );
  }

  // 6 Fluted Classical Doric Columns framing the widened open front & front-right archways
  // Ground bay spans -28° → +106° (134° clear opening, height 0.88 -> 1.36 world units clear height!)
  const groundCols: Array<[number, number, number]> = [
    [0.64 * Math.cos(146 * DEG), 0.64 * Math.sin(146 * DEG), 0.056], // G1: front-left apse corner
    [0.62 * Math.cos(126 * DEG), 0.62 * Math.sin(126 * DEG), 0.055], // G2: front-left occlusion pillar
    [0.60 * Math.cos(106 * DEG), 0.60 * Math.sin(106 * DEG), 0.056], // G3: front-center hero occlusion pillar
    [0.64 * Math.cos(-28 * DEG), 0.64 * Math.sin(-28 * DEG), 0.056], // G4: right-back grand arch pier
    [0.80, -0.26, 0.052], // G5: right outer entrance portico wing column (wide clear of crab & fish paths)
    [-0.72, 0.22, 0.050], // G6: left outer portico flank column
  ];
  for (const [cx, cz, cr] of groundCols) {
    addClassicalColumn(stoneParts, goldParts, cx, 0.04, cz, 0.88, cr);
  }

  // Curved classical stone archivolts framing the open ground bays:
  // Grand Front-Right Crab Archway (-28° → +106°, 134° wide open bay, arch crown height 0.92 -> ~1.36 world!)
  stoneParts.push(makeCurvedArchSpan(0.56, 0.67, 0.78, 0.93, -28 * DEG, 106 * DEG, 0.14, 22));
  // Front-Left twin viewing arches (+106° → +126°, +126° → +146°)
  stoneParts.push(makeCurvedArchSpan(0.56, 0.67, 0.76, 0.93, 106 * DEG, 126 * DEG, 0.15, 10));
  stoneParts.push(makeCurvedArchSpan(0.56, 0.67, 0.76, 0.93, 126 * DEG, 146 * DEG, 0.15, 10));
  // Short right portico lintel linking G4 to G5
  stoneParts.push(new T.BoxGeometry(0.30, 0.09, 0.14).rotateY(-0.17).translate(0.68, 0.91, -0.28));
  // Short left portico lintel linking G1 to G6
  stoneParts.push(new T.BoxGeometry(0.28, 0.09, 0.14).rotateY(-0.63).translate(-0.625, 0.91, 0.289));

  // Golden keystone crest crowning the Grand Front-Right Crab Archway (center of -28°..+106° = +39°)
  addArchKeystoneCrest(goldParts, 0.685 * Math.cos(39 * DEG), 0.935, 0.685 * Math.sin(39 * DEG), 39 * DEG, 0.92);

  // ── 3. Mid-Tier Entablature, Greek-Key Frieze & Upper Gallery Mosaic Floor ─
  // Continuous carved circular architrave + crisp gold Greek-key band (ly = 0.92 → 1.00)
  stoneParts.push(makeArcBlock(0.55, 0.70, 0.915, 0.975, 0, TAU, 36, 1.5, 1.0, 0.55));
  friezeParts.push(makeArcBlock(0.698, 0.716, 0.922, 0.976, 0, TAU, 36, 1.15, 1 / (0.976 - 0.922)));
  // Projecting classical upper cornice lip
  stoneParts.push(makeArcBlock(0.54, 0.745, 0.972, 1.006, 0, TAU, 36, 1.4, 1.0, 0.65));
  goldParts.push(new T.TorusGeometry(0.746, 0.011, 8, 40).rotateX(Math.PI / 2).translate(0, 1.004, 0));

  // Upper gallery mosaic floor disk (radius 0.59, top at ly = 1.00, glowing Atlantean compass under the orb)
  const mosaicFloor = new T.Mesh(new T.CylinderGeometry(0.59, 0.59, 0.03, 32), floorMosaicMat);
  mosaicFloor.position.set(0, 0.985, 0);
  root.add(mosaicFloor);

  // Low classical balustrade parapet along the back-left outer rim only (keeps front & right 100% open for fish!)
  stoneParts.push(makeArcBlock(0.65, 0.71, 1.004, 1.088, 146 * DEG, 332 * DEG, 20, 1.6, 1.0, 0.52));

  // Miniature decorative golden corner finials perched along the Tier 1 cornice edge
  for (const aDeg of [106, 126, 146, -28]) {
    const a = aDeg * DEG;
    const fx = 0.695 * Math.cos(a);
    const fz = 0.695 * Math.sin(a);
    goldParts.push(new T.CylinderGeometry(0.016, 0.026, 0.055, 8).translate(fx, 1.032, fz));
    goldParts.push(new T.SphereGeometry(0.022, 10, 8).translate(fx, 1.069, fz));
  }

  // ── 4. Tier 2 — Upper Open Colonnade Pavilion (ly = 1.00 → 1.84) ──────────
  // Open front (+Z) & right (+X) grand 144° swimming archway (-26° → +118°) on R2 = 0.59
  // so even large koi, turtle, sunfish & puffer glide smoothly through swimInside & swimExitFront!
  // Partial back curved screen wall behind the crystal orb (deep dark-teal interior lining boosts orb contrast)
  stoneParts.push(makeArcBlock(0.56, 0.64, 1.00, 1.79, 198 * DEG, 296 * DEG, 16, 1.5, 1.05));
  interiorParts.push(makeArcBlock(0.538, 0.565, 1.00, 1.79, 199 * DEG, 295 * DEG, 16, 1.0, 1.0));
  // Dark-teal upper dome inner ceiling shadow disk
  interiorParts.push(new T.CylinderGeometry(0.53, 0.53, 0.02, 24).translate(0, 1.825, 0));

  // 6 Slender Fluted Classical Upper Columns on R2 = 0.59, height 0.80 (ly = 1.00 → 1.80)
  // Creates a huge 144° unobstructed front-right grand swimming archway (-26° → +118°)!
  const upperAnglesDeg = [118, 156, 198, 246, 296, -26];
  for (const aDeg of upperAnglesDeg) {
    const a = aDeg * DEG;
    addClassicalColumn(stoneParts, goldParts, 0.59 * Math.cos(a), 1.00, 0.59 * Math.sin(a), 0.80, 0.042);
  }

  // Sculpted upper semicircular arches around the open colonnade pavilion:
  // Grand Front-Right Swimming Portal (-26° → +118°, soffit 1.66..1.80, top 1.81 -> ~1.69w × 1.24h world clearance!)
  stoneParts.push(makeCurvedArchSpan(0.53, 0.63, 1.66, 1.81, -26 * DEG, 118 * DEG, 0.14, 24));
  // Front-Left scenic open arch (+118° → +156°)
  stoneParts.push(makeCurvedArchSpan(0.53, 0.63, 1.61, 1.81, 118 * DEG, 156 * DEG, 0.18, 12));
  // Far-Left open arch (+156° → +198°)
  stoneParts.push(makeCurvedArchSpan(0.53, 0.63, 1.61, 1.81, 156 * DEG, 198 * DEG, 0.18, 12));
  // Back-Right open arch (+296° → +334°)
  stoneParts.push(makeCurvedArchSpan(0.53, 0.63, 1.61, 1.81, 296 * DEG, 334 * DEG, 0.18, 12));

  // Upper circular entablature + gold Greek-key frieze drum + molded cornice (ly = 1.80 → 1.868)
  stoneParts.push(makeArcBlock(0.48, 0.635, 1.795, 1.848, 0, TAU, 36, 1.4, 1.0, 0.55));
  friezeParts.push(makeArcBlock(0.632, 0.648, 1.80, 1.848, 0, TAU, 36, 1.1, 1 / (1.848 - 1.80)));
  stoneParts.push(makeArcBlock(0.46, 0.665, 1.842, 1.868, 0, TAU, 36, 1.4, 1.0, 0.65));
  goldParts.push(new T.TorusGeometry(0.662, 0.01, 8, 36).rotateX(Math.PI / 2).translate(0, 1.868, 0));

  // Golden trident crest above the upper fish archway (center of -26°..+118° = +46°)
  addArchKeystoneCrest(goldParts, 0.658 * Math.cos(46 * DEG), 1.825, 0.658 * Math.sin(46 * DEG), 46 * DEG, 0.78);

  // ── 5. Central Ribbed Turquoise Crystal Dome & Golden Trident Spire ───────
  // Dome: ly = 1.855 → 2.105 (baseR = 0.48, height = 0.25)
  // Golden Trident Spire: ly = 2.08 → 2.218 (World apex y ≈ +1.30, cleanly below SURFACE = 2.23!)
  const centralDome = buildCrystalDome(0.48, 0.25, 8, 0.0095);
  centralDome.domeGeo.translate(0, 1.855, 0);
  const mainDomeMesh = new T.Mesh(centralDome.domeGeo, mainDomeMat);
  root.add(mainDomeMesh);

  for (const gp of centralDome.goldParts) {
    gp.translate(0, 1.855, 0);
    goldParts.push(gp);
  }

  const spireParts = buildGoldenTridentSpire(0.135);
  for (const sp of spireParts) {
    sp.rotateY(0.22); // Subtle 3/4 face toward the default aquarium camera
    sp.translate(0, 2.08, 0);
    goldParts.push(sp);
  }

  // ── 6. Two Flanking Tiered Pastel-Aqua Watchtower Domes ───────────────────
  const buildWatchtower = (tx: number, tz: number, shaftH: number, radius: number, domeH: number, faceAngle: number) => {
    // Stepped circular stone footing buried cleanly into sand
    stoneParts.push(new T.CylinderGeometry(radius * 1.28, radius * 1.38, 0.22, 16).translate(tx, -0.02, tz));
    stoneParts.push(new T.CylinderGeometry(radius * 1.12, radius * 1.22, 0.10, 16).translate(tx, 0.13, tz));

    // Main turret shaft with subtle taper
    stoneParts.push(new T.CylinderGeometry(radius * 0.94, radius * 1.05, shaftH, 16).translate(tx, 0.18 + shaftH * 0.5, tz));

    // Mid-height antique gold collar band + cornice ring
    const midY = 0.18 + shaftH * 0.56;
    goldParts.push(new T.TorusGeometry(radius * 1.01, 0.011, 6, 20).rotateX(Math.PI / 2).translate(tx, midY, tz));

    // Dark-teal recessed lancet window slit facing outward
    const wx = tx + Math.cos(faceAngle) * (radius * 0.97);
    const wz = tz + Math.sin(faceAngle) * (radius * 0.97);
    const wYaw = Math.PI * 0.5 - faceAngle;
    interiorParts.push(new T.BoxGeometry(radius * 0.42, shaftH * 0.28, 0.04).rotateY(wYaw).translate(wx, midY + 0.14, wz));
    goldParts.push(
      new T.TorusGeometry(radius * 0.22, 0.007, 6, 12, Math.PI)
        .rotateY(wYaw)
        .translate(wx + Math.cos(faceAngle) * 0.01, midY + 0.14 + shaftH * 0.14, wz + Math.sin(faceAngle) * 0.01),
    );

    // Upper turret cornice collar
    const belfryY0 = 0.18 + shaftH;
    stoneParts.push(new T.CylinderGeometry(radius * 1.16, radius * 0.98, 0.06, 16).translate(tx, belfryY0 + 0.03, tz));
    friezeParts.push(new T.CylinderGeometry(radius * 1.06, radius * 1.06, 0.045, 16, 1, true).translate(tx, belfryY0 - 0.02, tz));

    // Miniature 4-column open lantern belfry
    const belfryH = 0.24;
    const colR = radius * 0.78;
    for (let i = 0; i < 4; i++) {
      const a = faceAngle + Math.PI * 0.25 + (i * Math.PI) / 2;
      addClassicalColumn(stoneParts, goldParts, tx + colR * Math.cos(a), belfryY0 + 0.06, tz + colR * Math.sin(a), belfryH, 0.021);
    }

    // Tiny glowing cyan crystal beacon hovering inside the open watchtower lantern
    beaconParts.push(new T.OctahedronGeometry(0.044, 0).scale(0.85, 1.25, 0.85).translate(tx, belfryY0 + 0.06 + belfryH * 0.52, tz));

    // Lantern roof cap
    const domeY0 = belfryY0 + 0.06 + belfryH;
    stoneParts.push(new T.CylinderGeometry(radius * 1.12, radius * 1.06, 0.05, 16).translate(tx, domeY0 + 0.025, tz));

    // Ribbed pastel-aqua crystal dome + golden needle finial
    const towerDome = buildCrystalDome(radius * 0.98, domeH, 6, 0.006);
    towerDome.domeGeo.translate(tx, domeY0 + 0.045, tz);
    sideDomeParts.push(towerDome.domeGeo);
    for (const gp of towerDome.goldParts) {
      gp.translate(tx, domeY0 + 0.045, tz);
      goldParts.push(gp);
    }
    // Delicate golden needle spire
    const finialBaseY = domeY0 + 0.045 + domeH - 0.015;
    goldParts.push(new T.CylinderGeometry(0.004, 0.011, 0.115, 8).translate(tx, finialBaseY + 0.055, tz));
    goldParts.push(new T.SphereGeometry(0.017, 8, 8).translate(tx, finialBaseY + 0.028, tz));
  };

  // Left-Back Watchtower (taller sister turret, keeps backmost Z well clear of back glass)
  buildWatchtower(-0.68, -0.42, 1.00, 0.215, 0.24, 0.55);
  // Right-Back Watchtower (asymmetric sister turret, backmost Z >= -1.32)
  buildWatchtower(0.64, -0.50, 0.84, 0.195, 0.21, 1.05);

  // Curved curtain-wall stone buttresses uniting both watchtowers seamlessly into the central rotunda
  stoneParts.push(new T.BoxGeometry(0.32, 0.82, 0.14).rotateY(-0.52).translate(-0.55, 0.38, -0.34));
  stoneParts.push(new T.BoxGeometry(0.32, 0.76, 0.14).rotateY(0.66).translate(0.53, 0.35, -0.40));

  // ── 7. Far-Left Romantic Ancient Broken Arch Ruin Column ──────────────────
  // One gently leaning tall fluted column + one snapped half-column + cantilevered broken arch stub
  // + half-buried tumbled fluted column drum in the sand (pulled inward for generous left-glass margin)!
  const ruinPivotX = -0.84;
  const ruinPivotZ = 0.04;
  // Base plinths
  stoneParts.push(new T.BoxGeometry(0.24, 0.16, 0.24).rotateY(0.18).translate(ruinPivotX, 0.01, ruinPivotZ));
  stoneParts.push(new T.BoxGeometry(0.22, 0.15, 0.22).rotateY(-0.22).translate(-0.79, 0.0, 0.34));

  // Tall weathered fluted ruin column (slight poetic 3° lean outward)
  const tallRuinShaft = makeFlutedShaft(0.058, 0.05, 0.76, 12);
  tallRuinShaft.rotateZ(0.05);
  tallRuinShaft.translate(ruinPivotX, 0.08, ruinPivotZ);
  stoneParts.push(tallRuinShaft);
  stoneParts.push(
    new T.BoxGeometry(0.17, 0.05, 0.17).rotateZ(0.05).rotateY(0.18).translate(ruinPivotX - 0.038, 0.86, ruinPivotZ),
  );
  goldParts.push(
    new T.TorusGeometry(0.054, 0.008, 6, 16)
      .rotateX(Math.PI / 2)
      .rotateZ(0.05)
      .translate(ruinPivotX - 0.035, 0.825, ruinPivotZ),
  );

  // Cantilevered broken stone voussoir arch stub springing upward off the tall ruin column
  // toward the snapped column and fracturing authentically in mid-air!
  const archDirX = 0.28;
  const archDirZ = 0.96;
  const archYaw = Math.atan2(archDirX, archDirZ);
  const archR = 0.175;
  const archCenterX = ruinPivotX - 0.038 + archDirX * archR;
  const archCenterZ = ruinPivotZ + archDirZ * archR;
  const archCenterY = 0.875;
  for (let i = 0; i < 5; i++) {
    // 5 carved stone voussoir blocks sweeping from the tall column top (0°) up to ~98° (just past crown!)
    const ang = (i + 0.4) * (19.5 * DEG);
    const radial = -Math.cos(ang) * archR;
    const vy = archCenterY + Math.sin(ang) * archR;
    const vx = archCenterX + archDirX * radial;
    const vz = archCenterZ + archDirZ * radial;
    const block = new T.BoxGeometry(0.115, 0.072, i === 4 ? 0.068 : 0.088);
    block.rotateX(ang - Math.PI * 0.5);
    block.rotateY(archYaw);
    block.translate(vx, vy, vz);
    stoneParts.push(block);
  }

  // Snapped half-height fluted ruin column with angled fractured stone top
  const snappedShaft = makeFlutedShaft(0.056, 0.052, 0.38, 12, 0.75);
  snappedShaft.rotateZ(-0.04);
  snappedShaft.translate(-0.79, 0.07, 0.34);
  stoneParts.push(snappedShaft);

  // Fallen fluted column drum resting half-buried in the sand beside the ruin (centered on -0.91)
  const fallenDrum = makeFlutedShaft(0.055, 0.055, 0.24, 12);
  fallenDrum.translate(0, -0.12, 0);
  fallenDrum.rotateZ(Math.PI * 0.48);
  fallenDrum.rotateY(0.62);
  fallenDrum.translate(-0.91, 0.018, 0.24);
  stoneParts.push(fallenDrum);

  // ── 8. Organic Sea-Moss & Tiny Coral Cushions ─────────────────────────────
  const orgRnd = randomGenerator(4242);
  const addMossCluster = (mx: number, my: number, mz: number, scale: number, puffs = 4) => {
    for (let i = 0; i < puffs; i++) {
      const a = (i / puffs) * TAU + orgRnd() * 0.9;
      const dist = i === 0 ? 0 : scale * (0.35 + orgRnd() * 0.45);
      const r = scale * (0.45 + orgRnd() * 0.45);
      const puff = new T.IcosahedronGeometry(r, 1);
      puff.scale(1.15, 0.56 + orgRnd() * 0.25, 1.05);
      puff.translate(mx + Math.cos(a) * dist, my + r * 0.22, mz + Math.sin(a) * dist);
      const baseC = orgRnd() > 0.4 ? 0x0e5c52 : 0x156e5d;
      const topC = orgRnd() > 0.45 ? 0x2ec492 : 0x4ad69d;
      organicParts.push(colorizeGeo(puff, baseC, topC));
    }
  };

  const addCoralCushion = (cx: number, cy: number, cz: number, scale: number, baseHex: number, tipHex: number) => {
    for (let i = 0; i < 5; i++) {
      const a = (i * TAU) / 5 + orgRnd() * 0.5;
      const tilt = 0.22 + orgRnd() * 0.38;
      const h = scale * (0.75 + orgRnd() * 0.55);
      const twig = new T.CylinderGeometry(scale * 0.14, scale * 0.22, h, 7);
      twig.translate(0, h * 0.5, 0);
      twig.rotateZ(Math.cos(a) * tilt);
      twig.rotateX(Math.sin(a) * tilt);
      twig.translate(cx + Math.cos(a) * scale * 0.18, cy, cz + Math.sin(a) * scale * 0.18);
      organicParts.push(colorizeGeo(twig, baseHex, tipHex));

      const bud = new T.SphereGeometry(scale * 0.18, 7, 6);
      bud.translate(
        cx + Math.cos(a) * (scale * 0.18 + Math.sin(tilt) * h * 0.9),
        cy + Math.cos(tilt) * h,
        cz + Math.sin(a) * (scale * 0.18 + Math.sin(tilt) * h * 0.9),
      );
      organicParts.push(colorizeGeo(bud, tipHex, 0xfff0f5));
    }
  };

  // Sea-moss cushions nestled along terrace steps, column bases, watchtower crevices & far-left ruin
  addMossCluster(-0.66, 0.05, 0.44, 0.11, 5);
  addMossCluster(-0.28, 0.06, 0.72, 0.10, 4);
  addMossCluster(-0.83, 0.03, 0.14, 0.11, 5);
  addMossCluster(-0.79, 0.42, 0.34, 0.075, 3); // Moss cap crowning the snapped ruin column!
  addMossCluster(-0.89, 0.05, 0.24, 0.08, 3); // Moss clinging to the fallen column drum
  addMossCluster(0.86, 0.02, -0.24, 0.11, 4);
  addMossCluster(0.72, 0.04, -0.58, 0.10, 4);
  addMossCluster(-0.72, 0.04, -0.56, 0.11, 4);
  addMossCluster(-0.62, 1.005, 0.24, 0.07, 3); // Tiny moss tuft on upper terrace ledge

  // Delicate pastel coral cushions accenting the stone steps & ruin base
  addCoralCushion(-0.46, 0.06, 0.68, 0.095, 0xd94b6b, 0xfda4af); // Rose-pink coral cushion front-left
  addCoralCushion(0.90, 0.01, -0.18, 0.085, 0xd97706, 0xfcd34d); // Warm amber-gold coral right steps
  addCoralCushion(-0.91, 0.01, -0.10, 0.085, 0x7c3aed, 0xc4b5fd); // Soft sea-lavender coral far-left
  addCoralCushion(-0.26, 0.03, 0.83, 0.072, 0xe11d48, 0xfb7185); // Tiny ruby polyp tuft near front step

  // Merge static architectural layers into minimal high-craft draw calls
  root.add(
    new T.Mesh(mergeAndDispose(stoneParts), limestoneMat),
    new T.Mesh(mergeAndDispose(friezeParts), friezeMat),
    new T.Mesh(mergeAndDispose(interiorParts), interiorWallMat),
    new T.Mesh(mergeAndDispose(goldParts), goldMat),
    new T.Mesh(mergeAndDispose(sideDomeParts), sideDomeMat),
    new T.Mesh(mergeAndDispose(beaconParts), towerBeaconMat),
    new T.Mesh(mergeColoredAndDispose(organicParts), organicMat),
  );

  // ── 9. Pulsing Atlantean Runic Crystal Orb (Castle-local [0, 1.44, -0.26]) ─
  const orbLocalY = 1.44;
  const orbLocalZ = -0.26; // Recessed cleanly behind swimInside (local z ≈ +0.04) so fish swim in front!
  const orbGroup = new T.Group();
  orbGroup.position.set(0, orbLocalY, orbLocalZ);

  const orbCore = new T.Mesh(new T.OctahedronGeometry(0.105, 1), orbCoreMat);
  orbCore.scale.set(0.84, 1.18, 0.84);
  orbGroup.add(orbCore);

  // Two delicate counter-rotating golden runic gyroscope rings
  const ring1 = new T.Mesh(new T.TorusGeometry(0.148, 0.0085, 8, 32), goldMat);
  ring1.rotation.x = 0.58;
  const ring2 = new T.Mesh(new T.TorusGeometry(0.182, 0.0068, 8, 32), goldMat);
  ring2.rotation.z = 0.72;
  orbGroup.add(ring1, ring2);

  // Soft additive bioluminescent glow halo
  const haloMat = new T.SpriteMaterial({
    map: orbGlowMap,
    color: 0x5ceeff,
    transparent: true,
    opacity: 0.62,
    blending: T.AdditiveBlending,
    depthWrite: false,
  });
  const orbHalo = new T.Sprite(haloMat);
  orbHalo.scale.setScalar(0.56);
  orbGroup.add(orbHalo);

  // Local aqua point light illuminating the grander 1.48x upper colonnade & marble arches from within
  const orbLight = new T.PointLight(0x38e8ff, 0.45, 3.4, 2);
  orbGroup.add(orbLight);

  root.add(orbGroup);
  scene.add(root);

  // Soft seabed contact shadows grounded beneath the 1.48x terrace & shifted far-left ruin arch
  shadow(CASTLE_X - 0.09, baseY + 0.022, CASTLE_Z - 0.11, 3.28, 2.42, 0.46);
  shadow(CASTLE_X - 1.24, baseY + 0.024, CASTLE_Z + 0.24, 1.06, 0.98, 0.34);

  // ── 10. Seamless Integer-Harmonic Animation Loop ──────────────────────────
  function update(phase: number, _dt: number, night: number) {
    // Strictly integer harmonics of `phase` (which wraps mod TAU) so motion never snaps
    const bob = Math.sin(phase * 2);
    const pulse = 0.5 + 0.5 * Math.sin(phase * 3);
    const shimmer = 0.5 + 0.5 * Math.cos(phase * 4);

    // Gentle hover & crystal spin inside the upper colonnade sanctuary
    orbGroup.position.y = orbLocalY + 0.036 * bob;
    orbCore.rotation.y = phase * 2;
    orbCore.rotation.z = 0.14 * Math.sin(phase);

    ring1.rotation.y = phase * 2;
    ring1.rotation.x = 0.58 + 0.22 * Math.sin(phase);
    ring2.rotation.y = -phase * 3;
    ring2.rotation.x = 0.35 + 0.24 * Math.cos(phase * 2);

    // Soft aqua-cyan bioluminescent glow intensifying gently at sunset/night
    orbCoreMat.emissiveIntensity = 0.88 + 0.32 * pulse + night * (1.05 + 0.35 * pulse);
    haloMat.opacity = 0.48 + 0.16 * pulse + night * (0.30 + 0.10 * shimmer);
    const haloScale = 0.52 + 0.07 * pulse + night * 0.18;
    orbHalo.scale.setScalar(haloScale);
    orbLight.intensity = 0.42 + 0.16 * pulse + night * (1.38 + 0.32 * pulse);

    // Shimmering translucent turquoise crystal domes & watchtower lantern beacons
    mainDomeMat.emissiveIntensity = 0.28 + 0.10 * shimmer + night * (0.58 + 0.16 * pulse);
    sideDomeMat.emissiveIntensity = 0.24 + 0.09 * pulse + night * (0.52 + 0.14 * shimmer);
    towerBeaconMat.emissiveIntensity = 0.55 + 0.22 * shimmer + night * (1.15 + 0.30 * pulse);
    goldMat.emissiveIntensity = 0.30 + night * 0.22;
  }

  // Initialize starting pose cleanly
  update(0, 0, 0);

  return { root, update };
}
