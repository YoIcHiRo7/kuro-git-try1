import * as THREE from 'three';

export const TAU = Math.PI * 2;
export type Pt3 = [number, number, number];
export type Knot4 = [number, number, number, number]; // x, y, z, radius

/** Seeded deterministic PRNG so hand-painted procedural textures never flicker. */
export function makeRand(seedInit = 9341): () => number {
  let seed = seedInit >>> 0;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/** Paints a high-craft procedural watercolor / scale / nacre CanvasTexture once. */
export function paintCanvasTex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, rand: () => number) => void,
  seed = 7331,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, makeRand(seed));
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Soft radial watercolor mist / rosy blush wash (inspired by aquariumStudio/stars.ts). */
export function paintMist(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  hexColor: string,
  alpha = 0.45,
): void {
  const col = new THREE.Color(hexColor);
  const r8 = Math.round(col.r * 255);
  const g8 = Math.round(col.g * 255);
  const b8 = Math.round(col.b * 255);
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, `rgba(${r8},${g8},${b8},${alpha})`);
  g.addColorStop(0.55, `rgba(${r8},${g8},${b8},${alpha * 0.45})`);
  g.addColorStop(1, `rgba(${r8},${g8},${b8},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Paints authentic layered storybook fish scales across a UV skin canvas. */
export function paintScales(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: {
    xStart: number;
    xEnd: number;
    yStart?: number;
    yEnd?: number;
    stepX: number;
    stepY: number;
    strokeColor: string;
    highlightColor: string;
    fillTint?: string;
    lineWidth?: number;
  },
): void {
  const y0 = opts.yStart ?? 0;
  const y1 = opts.yEnd ?? h;
  const lw = opts.lineWidth ?? 2.2;
  let row = 0;
  for (let y = y0; y <= y1; y += opts.stepY) {
    const offset = (row % 2) * opts.stepX * 0.5;
    for (let x = opts.xStart + offset; x <= opts.xEnd; x += opts.stepX) {
      const rx = opts.stepX * 0.56;
      const ry = opts.stepY * 0.68;
      if (opts.fillTint) {
        ctx.fillStyle = opts.fillTint;
        ctx.beginPath();
        ctx.ellipse(x, y, rx * 0.9, ry * 0.85, 0, -Math.PI * 0.55, Math.PI * 0.55);
        ctx.fill();
      }
      // Subtle rim highlight crescent
      ctx.strokeStyle = opts.highlightColor;
      ctx.lineWidth = lw * 0.85;
      ctx.beginPath();
      ctx.ellipse(x - 1.5, y - 1, rx * 0.88, ry * 0.82, 0, -Math.PI * 0.48, Math.PI * 0.48);
      ctx.stroke();

      // Delicate scale contour arc
      ctx.strokeStyle = opts.strokeColor;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, -Math.PI * 0.52, Math.PI * 0.52);
      ctx.stroke();
    }
    row++;
  }
}

/** Paints a glowing 4-point storybook star sparkle onto a CanvasTexture. */
export function paintStar4(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  color = '#fffbeb',
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(r * 0.16, -r * 0.16, r, 0);
  ctx.quadraticCurveTo(r * 0.16, r * 0.16, 0, r);
  ctx.quadraticCurveTo(-r * 0.16, r * 0.16, -r, 0);
  ctx.quadraticCurveTo(-r * 0.16, -r * 0.16, 0, -r);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Storybook-luminous satin MeshStandardMaterial:
 * Uses `emissiveMap` at soft intensity (~0.24) so hand-painted watercolor textures
 * remain radiant and crisp in both bright day sea & deep night aquarium themes.
 */
export function makePaintedMat(
  map: THREE.CanvasTexture,
  opts: {
    roughness?: number;
    metalness?: number;
    emissiveIntensity?: number;
    transparent?: boolean;
    opacity?: number;
    side?: THREE.Side;
    depthWrite?: boolean;
  } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    map,
    emissiveMap: map,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: opts.emissiveIntensity ?? 0.24,
    roughness: opts.roughness ?? 0.36,
    metalness: opts.metalness ?? 0.04,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
    depthWrite: opts.depthWrite ?? !(opts.transparent && (opts.opacity ?? 1) < 0.92),
  });
}

/** Warm solid satin studio material (never flat/chalky). */
export function makeSatinMat(
  color: string,
  opts: {
    roughness?: number;
    metalness?: number;
    emissive?: string;
    emissiveIntensity?: number;
    transparent?: boolean;
    opacity?: number;
    side?: THREE.Side;
    depthWrite?: boolean;
  } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? 0.36,
    metalness: opts.metalness ?? 0.05,
    emissive: opts.emissive ?? color,
    emissiveIntensity: opts.emissiveIntensity ?? 0.14,
    transparent: opts.transparent ?? false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
    depthWrite: opts.depthWrite ?? !(opts.transparent && (opts.opacity ?? 1) < 0.92),
  });
}

/**
 * Parametric UV surface generator (matching aquariumStudio/stars.ts).
 * Sample returns `[x, y, z, u, v]` for `s, t in [0, 1]`.
 */
export function buildSurface(
  nu: number,
  nv: number,
  sample: (s: number, t: number) => [number, number, number, number, number],
  closedV = false,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const stride = closedV ? nv : nv + 1;
  for (let i = 0; i <= nu; i++) {
    const s = i / nu;
    for (let j = 0; j < stride; j++) {
      const t = j / nv;
      const [x, y, z, u, v] = sample(s, t);
      pos.push(x, y, z);
      uv.push(u, 1 - v);
      if (i < nu && j < nv) {
        const a = i * stride + j;
        const b = i * stride + ((j + 1) % stride);
        idx.push(a, a + stride, b, b, a + stride, b + stride);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export interface LoftStation {
  pos: Pt3;
  ry: number; // height radius (along local up)
  rz: number; // width radius (along local right/side)
}

/**
 * Smooth curved organic body lofter along a 3D CatmullRom spine with elliptical cross-sections.
 * Produces seamless UV coordinates (`u = 0..1` nose-to-tail, `v = 0..1` top-to-bottom)
 * so hand-painted fish scales, dorsal gradients, belly pleats, and blush wrap naturally!
 */
export function buildLoftedCurveBody(
  stations: LoftStation[],
  slices = 32,
  radialSegs = 22,
  upHint: Pt3 = [0, 0, 1],
): THREE.BufferGeometry {
  const spineCurve = new THREE.CatmullRomCurve3(
    stations.map((st) => new THREE.Vector3(...st.pos)),
    false,
    'catmullrom',
    0.5,
  );
  const ryCurve = new THREE.CatmullRomCurve3(
    stations.map((st, idx) => new THREE.Vector3(idx / (stations.length - 1), st.ry, 0)),
  );
  const rzCurve = new THREE.CatmullRomCurve3(
    stations.map((st, idx) => new THREE.Vector3(idx / (stations.length - 1), st.rz, 0)),
  );

  const hint = new THREE.Vector3(...upHint).normalize();
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const binorm = new THREE.Vector3();
  const norm = new THREE.Vector3();

  for (let i = 0; i <= slices; i++) {
    const s = i / slices;
    spineCurve.getPoint(s, pt);
    spineCurve.getTangent(s, tan).normalize();

    // Stable parallel-ish frame aligned to upHint (prevents Frenet twists on 2D/3D curves!)
    binorm.crossVectors(tan, hint);
    if (binorm.lengthSq() < 1e-5) {
      binorm.set(0, 1, 0);
    } else {
      binorm.normalize();
    }
    norm.crossVectors(binorm, tan).normalize();

    const ry = Math.max(0.001, ryCurve.getPoint(s).y);
    const rz = Math.max(0.001, rzCurve.getPoint(s).y);

    for (let j = 0; j <= radialSegs; j++) {
      const a = (j / radialSegs) * TAU;
      // a = 0 -> dorsal (+binorm), a = pi/2 -> front (+norm), a = pi -> ventral (-binorm)
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const px = pt.x + binorm.x * ca * ry + norm.x * sa * rz;
      const py = pt.y + binorm.y * ca * ry + norm.y * sa * rz;
      const pz = pt.z + binorm.z * ca * ry + norm.z * sa * rz;
      pos.push(px, py, pz);
      // v = 0 at dorsal top (ca = +1), v = 1 at ventral bottom (ca = -1)
      const vCoord = 0.5 - 0.5 * ca;
      uv.push(s, 1 - vCoord);

      if (i > 0 && j > 0) {
        const k = i * (radialSegs + 1) + j;
        idx.push(k - radialSegs - 2, k - 1, k, k - radialSegs - 2, k, k - radialSegs - 1);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Smooth tapered 3D tube sweep along `[x, y, z, radius]` knots (like aquariumStudio/reef.ts).
 */
export function buildTaperedSweep(
  knots: Knot4[],
  flattenZ = 1,
  tubularSegs = Math.max(16, (knots.length - 1) * 5),
  radialSegs = 10,
): THREE.BufferGeometry {
  const path = new THREE.CatmullRomCurve3(knots.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const g = new THREE.TubeGeometry(path, tubularSegs, 1, radialSegs, false);
  const p = g.attributes.position;
  const center = new THREE.Vector3();
  const radiusAt = (u: number): number => {
    const t = u * (knots.length - 1);
    const a = Math.min(Math.floor(t), knots.length - 2);
    return THREE.MathUtils.lerp(knots[a][3], knots[a + 1][3], t - a);
  };
  for (let i = 0; i <= tubularSegs; i++) {
    const u = i / tubularSegs;
    path.getPointAt(u, center);
    const r = Math.max(0.0008, radiusAt(u));
    for (let j = 0; j <= radialSegs; j++) {
      const k = i * (radialSegs + 1) + j;
      p.setXYZ(
        k,
        center.x + (p.getX(k) - center.x) * r,
        center.y + (p.getY(k) - center.y) * r,
        center.z + (p.getZ(k) - center.z) * r * flattenZ,
      );
    }
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Paints a soft translucent ribbed fin CanvasTexture (inspired by aquariumStudio/stars.ts fans).
 */
export function paintFinTex(
  rootHex: string,
  midHex: string,
  tipHex: string,
  rayCount = 10,
  rayHighlight = 'rgba(255,255,255,0.48)',
  rayShadow = 'rgba(60,30,45,0.22)',
): THREE.CanvasTexture {
  return paintCanvasTex(256, 256, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 256, 0);
    g.addColorStop(0, rootHex);
    g.addColorStop(0.62, midHex);
    g.addColorStop(1, tipHex);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);

    const step = 256 / Math.max(4, rayCount);
    for (let i = 0; i < rayCount; i++) {
      const y = (i + 0.5) * step;
      ctx.fillStyle = rayHighlight;
      ctx.fillRect(0, y - 2.2, 256, 3.8);
      ctx.fillStyle = rayShadow;
      ctx.fillRect(0, y + 2.0, 256, 2.2);
    }
    // Delicate pale scalloped outer margin glow
    const rim = ctx.createLinearGradient(210, 0, 256, 0);
    rim.addColorStop(0, 'rgba(255,255,255,0)');
    rim.addColorStop(1, 'rgba(255,255,255,0.34)');
    ctx.fillStyle = rim;
    ctx.fillRect(210, 0, 46, 256);
  });
}

/**
 * Sculptural ribbed fan fin mesh with scalloped outer margin & curved natural wave.
 */
export function buildRibbedFanGeo(opts: {
  length: number;
  spreadAngle: number;
  baseHalfWidth?: number;
  ribs?: number;
  scallopAmt?: number;
  forkDepth?: number;
  cupZ?: number;
}): THREE.BufferGeometry {
  const {
    length,
    spreadAngle,
    baseHalfWidth = 0.14,
    ribs = 8,
    scallopAmt = 0.055,
    forkDepth = 0,
    cupZ = 0.04,
  } = opts;
  return buildSurface(10, 32, (s, t) => {
    const u = t * 2 - 1; // -1..1
    const a = u * spreadAngle * 0.5;
    const rib = Math.sin(Math.PI * t * ribs) ** 2;
    const fork = forkDepth > 0 ? forkDepth * (1 - Math.abs(u)) ** 1.6 : 0;
    const tipEnv = 1 - 0.12 * Math.pow(Math.abs(u), 6);
    const r = length * s * (tipEnv + scallopAmt * rib - fork);
    const x = r * Math.cos(a);
    const y = Math.sin(a) * (baseHalfWidth * length + r * 0.88);
    const z = s * (cupZ * Math.cos(a * 1.8) + 0.012 * length * rib);
    return [x, y, z, s, t];
  });
}

const EYE_TEX_CACHE = new Map<string, THREE.CanvasTexture>();

/**
 * Authentic studio jewel eye (inspired directly by aquariumStudio/stars.ts):
 * Glossy dark-to-luminous iris gradient + deep pupil + twin crisp specular catchlights + dark lash rim!
 */
export function buildJewelEyeMesh(
  radius: number,
  irisBottomHex = '#6ee7d8',
  rimHex = '#2a1822',
): THREE.Mesh {
  const key = `${irisBottomHex}_${rimHex}`;
  let tex = EYE_TEX_CACHE.get(key);
  if (!tex) {
    tex = paintCanvasTex(128, 128, (ctx) => {
      const g = ctx.createLinearGradient(0, 0, 0, 128);
      g.addColorStop(0.18, '#160f22');
      g.addColorStop(0.68, '#281d38');
      g.addColorStop(0.92, irisBottomHex);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);

      const disk = (x: number, y: number, r: number, col: string) => {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
      };
      disk(64, 58, 39, '#120d1d'); // deep glossy pupil
      disk(43, 35, 13.5, '#ffffff'); // primary bright studio catchlight
      disk(86, 52, 5.2, '#fffbeb'); // secondary sparkle
      disk(58, 88, 11, 'rgba(255,255,255,0.22)'); // soft lower iris bounce

      ctx.strokeStyle = rimHex;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(64, 64, 61, 0, TAU);
      ctx.stroke();
    });
    EYE_TEX_CACHE.set(key, tex);
  }

  const geo = new THREE.SphereGeometry(1, 20, 14);
  const { position, uv } = geo.attributes;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, 0.5 + 0.5 * position.getX(i), 0.5 + 0.5 * position.getY(i));
  }
  geo.scale(radius, radius, radius * 0.72);
  const mat = new THREE.MeshStandardMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 0.34,
    roughness: 0.16,
    metalness: 0.08,
  });
  return new THREE.Mesh(geo, mat);
}

/** Sculpted plump glossy 3D heart geometry (for Kissing Gourami & Bond Crown). */
export function buildPlumpHeartGeo(size = 0.06, depth = 0.022): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, -size * 0.65);
  s.bezierCurveTo(size * 0.88, -size * 0.06, size * 0.94, size * 0.68, size * 0.44, size * 0.72);
  s.bezierCurveTo(size * 0.18, size * 0.74, size * 0.04, size * 0.48, 0, size * 0.34);
  s.bezierCurveTo(-size * 0.04, size * 0.48, -size * 0.18, size * 0.74, -size * 0.44, size * 0.72);
  s.bezierCurveTo(-size * 0.94, size * 0.68, -size * 0.88, -size * 0.06, 0, -size * 0.65);
  const g = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelSegments: 4,
    steps: 1,
    bevelSize: size * 0.16,
    bevelThickness: depth * 0.65,
  });
  g.center();
  return g;
}
