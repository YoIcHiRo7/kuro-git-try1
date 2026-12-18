import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AquariumSpeciesId } from '../aquariumTypes';
import type { StudioAnimal } from './model';

type Fish = 'oarfish' | 'arowana' | 'narwhal' | 'salmon' | 'koi';
type Point = [number, number, number];
// Rings of an oval cross section: x, elevation, vertical radius, lateral radius.
type Ring = [number, number, number, number];
const profiles: Record<Fish, Ring[]> = {
  oarfish: [
    [-0.5, 0, 0.001, 0.001],
    [-0.492, 0, 0.022, 0.021],
    [-0.462, 0, 0.044, 0.041],
    [-0.423, 0, 0.049, 0.045],
    [-0.361, 0, 0.044, 0.034],
    [-0.2, 0, 0.042, 0.024],
    [0.025, 0, 0.038, 0.019],
    [0.214, 0, 0.025, 0.012],
    [0.413, 0, 0.01, 0.006],
    [0.5, 0, 0.001, 0.001],
  ],
  arowana: [
    [-0.432, 0.018, 0.003, 0.002],
    [-0.411, 0.015, 0.04, 0.04],
    [-0.343, 0.01, 0.086, 0.076],
    [-0.243, 0.004, 0.123, 0.099],
    [-0.09, 0, 0.132, 0.103],
    [0.06, 0, 0.125, 0.087],
    [0.163, 0, 0.092, 0.062],
    [0.264, 0, 0.046, 0.036],
    [0.331, 0, 0.032, 0.023],
    [0.36, 0, 0.005, 0.003],
  ],
  narwhal: [
    [-0.243, 0, 0.002, 0.002],
    [-0.23, 0.002, 0.05, 0.064],
    [-0.186, 0.006, 0.097, 0.098],
    [-0.097, 0, 0.133, 0.134],
    [0.036, -0.009, 0.137, 0.129],
    [0.17, -0.006, 0.105, 0.099],
    [0.28, 0.022, 0.06, 0.058],
    [0.356, 0.068, 0.036, 0.034],
    [0.42, 0.109, 0.005, 0.006],
  ],
  koi: [
    [-0.48, -0.018, 0.003, 0.002],
    [-0.46, -0.009, 0.051, 0.046],
    [-0.399, 0, 0.094, 0.078],
    [-0.312, 0.01, 0.131, 0.101],
    [-0.164, 0.014, 0.141, 0.106],
    [-0.045, 0.009, 0.112, 0.086],
    [0.067, 0.002, 0.063, 0.049],
    [0.148, 0, 0.044, 0.027],
    [0.21, 0, 0.004, 0.002],
  ],
  salmon: [
    [-0.5, 0, 0.003, 0.002],
    [-0.48, 0.005, 0.045, 0.041],
    [-0.4, 0, 0.084, 0.068],
    [-0.285, 0, 0.112, 0.087],
    [-0.118, 0.008, 0.121, 0.091],
    [0.043, 0.008, 0.101, 0.077],
    [0.219, 0, 0.059, 0.046],
    [0.333, 0, 0.04, 0.024],
    [0.38, 0, 0.003, 0.001],
  ],
};

const coat: Record<Fish, string[]> = {
  oarfish: ['#6c78bf', '#9ecefc', '#e8b8e8', '#baf1ff', '#fff1ca'],
  arowana: ['#854018', '#f1900f', '#ffba19', '#ffbb46', '#ffe593'],
  narwhal: ['#384e9e', '#609fd7', '#9fd5e7', '#fff2d7', '#fffbee'],
  salmon: ['#22445f', '#699dad', '#ff8a83', '#ffded6', '#edf5ff'],
  koi: ['#d2dfed', '#f3f6fa', '#fffbf0', '#fff9e7', '#ffeacc'],
};

// Eye position in profile, eye radius and smile width.
const faces: Record<Fish, [number, number, number, number]> = {
  oarfish: [-0.438, 0.007, 0.015, 0.036],
  arowana: [-0.332, 0.024, 0.029, 0.067],
  narwhal: [-0.117, 0.013, 0.028, 0.08],
  koi: [-0.386, 0.015, 0.027, 0.062],
  salmon: [-0.403, 0.019, 0.026, 0.071],
};

function skin(id: Fish) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 256;
  const c = canvas.getContext('2d')!;
  const g = c.createLinearGradient(0, 0, 0, 256);
  coat[id].forEach((color, i) => g.addColorStop(i / 4, color));
  c.fillStyle = g;
  c.fillRect(0, 0, 768, 256);
  const oval = (x: number, y: number, w: number, h: number, color: string) => {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, w, h, 0, 0, Math.PI * 2);
    c.fill();
  };
  if (id === 'koi') {
    for (const [x, y, w, h] of [
      [142, 19, 115, 79],
      [254, 70, 48, 92],
      [406, 32, 68, 108],
      [476, 20, 50, 60],
      [606, 34, 45, 74],
    ]) {
      oval(x, y, w, h, '#fd542a');
    }
  }
  if (id === 'narwhal' || id === 'salmon') {
    // Irregular pearl constellations rather than repeated rows. Keep the eyes clear.
    let seed = 57;
    const sample = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 1; i < 134; i++) {
      const size = id === 'salmon' ? 1.8 + sample() * 3 : 3.6 + sample() ** 2 * 9;
      const x = 89 + sample() * 601;
      const y = sample() * (id === 'salmon' ? 85 : 142);
      if (x < 223 && y > 62) continue;
      const pearl = i % 3 ? '#fff8dcd8' : '#3364ac85';
      oval(x, y, size, size * 0.78, id === 'salmon' ? '#14293691' : pearl);
      if (id === 'narwhal' && i % 7 === 0) oval(x, y, size * 0.41, size * 1.55, '#eeffffa6');
    }
  } else {
    const gold = id === 'arowana';
    const ribbon = id === 'oarfish';
    const step = gold ? 46 : ribbon ? 25 : 28;
    if (ribbon) {
      for (let x = 73; x < 754; x += step) {
        c.beginPath();
        c.moveTo(x, 0);
        c.quadraticCurveTo(x + 17, 68, x + 17, 245);
        c.strokeStyle = '#6176a283';
        c.lineWidth = 4;
        c.stroke();
        c.strokeStyle = '#fff8fcb3';
        c.lineWidth = 2;
        c.stroke();
        oval(x + 12, 45, 2.3, 12, '#ffffffcf');
      }
    }
    for (let row = 0; !ribbon && row <= (gold ? 6 : 10); row++) {
      const y = row * (gold ? 41 : 24);
      for (let x = 770 - (row % 2) * step * 0.5; x > 185; x -= step) {
        const h = gold ? 40 : 23;
        const tint = c.createLinearGradient(x - step * 0.7, y - h * 0.43, x + step * 0.74, y + h * 0.24);
        tint.addColorStop(0, '#ffffff00');
        tint.addColorStop(0.46, gold ? '#b45214bc' : '#ffffff12');
        tint.addColorStop(0.84, gold ? '#ffe259d1' : '#ffffff73');
        tint.addColorStop(1, gold ? '#fffdcf' : '#5d5e8054');
        c.fillStyle = tint;
        c.beginPath();
        c.moveTo(x - step * 0.8, y - h);
        c.bezierCurveTo(x + step * 1.2, y - h * 0.6, x + step * 1.2, y + h * 0.6, x - step * 0.8, y + h);
        c.fill();
        if (gold) {
          c.strokeStyle = '#924211b5';
          c.lineWidth = 6;
          c.stroke();
          c.strokeStyle = '#fff6b7bf';
          c.lineWidth = 2;
          c.stroke();
          oval(x + 14, y - 18, 7, 4, '#fffabbc2');
        }
      }
    }
  }
  const [eye] = faces[id];
  const rings = profiles[id];
  const cx = (768 * (eye - rings[0][0])) / (rings[rings.length - 1][0] - rings[0][0]) + 23;
  c.save();
  c.translate(cx, 157);
  c.scale(id === 'oarfish' ? 0.51 : 1.12, 1);
  const blush = c.createRadialGradient(0, 0, 0, 0, 0, 47);
  blush.addColorStop(0, '#ff655de9');
  blush.addColorStop(1, '#ff898900');
  c.fillStyle = blush;
  c.fillRect(-48, -48, 96, 96);
  c.restore();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

// A shell swept along the length of a fish. Each ring has identical topology
// so the spine and the fins can flex as a single continuous surface.
function shell(rings: Ring[], slices: number, tint?: string, ribs = 0, spread = 0) {
  const pos: number[] = [],
    uv: number[] = [],
    colors: number[] = [],
    index: number[] = [];
  const segments = ribs ? 32 : 24;
  const line = new THREE.CatmullRomCurve3(
    rings.map(([x, y, r]) => new THREE.Vector3(x, y, r)),
    false,
    'catmullrom',
  );
  const width = new THREE.CatmullRomCurve3(
    rings.map(([x, , , w]) => new THREE.Vector3(x, w, 0)),
    false,
    'catmullrom',
  );
  const color = new THREE.Color(tint ?? '#ffffff');
  const edge = new THREE.Color('#ffe8a4');
  for (let i = 0; i <= slices; i++) {
    const t = i / slices;
    const { x, y, z: ry } = line.getPoint(t);
    const rz = width.getPoint(t).y;
    for (let j = 0; j <= segments; j++) {
      const a = (j / segments) * Math.PI * 2 - Math.PI / 2;
      const v = Math.sin(a);
      const ridge = 0.5 + 0.5 * Math.cos(v * ribs * Math.PI);
      pos.push(x, y + v * ry, t * spread + Math.cos(a) * rz * (0.78 + 0.22 * ridge));
      uv.push((x - rings[0][0]) / (rings[rings.length - 1][0] - rings[0][0]), 0.5 + v * 0.5);
      if (tint) {
        const c = color.clone().lerp(edge, 0.12 * ridge + 0.16 * t);
        c.multiplyScalar(0.8 + 0.22 * ridge);
        colors.push(c.r, c.g, c.b);
      }
      if (i && j) {
        const k = i * (segments + 1) + j;
        index.push(k - segments - 2, k - 1, k, k - segments - 2, k, k - segments - 1);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (tint) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(index);
  geo.computeVertexNormals();
  return geo;
}

// Precompute coefficients of the travelling wave and its derivative. Normal
// correction keeps the highlights travelling over the bend, even at the tail.
function flex(geo: THREE.BufferGeometry, id: Fish) {
  const pos = geo.getAttribute('position'),
    norm = geo.getAttribute('normal');
  const coeff = new Float32Array(pos.count * 7);
  const ribbon = id === 'oarfish';
  const whale = id === 'narwhal';
  const start = ribbon ? -0.39 : whale ? -0.015 : -0.18;
  const frequency = ribbon ? 14 : 7.3;
  for (let i = 0; i < pos.count; i++) {
    const dx = Math.max(0, pos.getX(i) - start);
    const t = dx / (0.5 - start);
    const a = ribbon ? 0.056 * Math.sin(t * 1.9) : 0.158 * t * t;
    const da = dx === 0 ? 0 : (ribbon ? 0.056 * 1.9 * Math.cos(t * 1.9) : 0.316 * t) / (0.5 - start);
    const s = Math.sin(-dx * frequency),
      c = Math.cos(-dx * frequency);
    coeff.set(
      [
        pos.getY(i),
        pos.getZ(i),
        norm.getX(i),
        a * c,
        a * s,
        da * c + a * frequency * s,
        da * s - a * frequency * c,
      ],
      i * 7,
    );
  }
  geo.computeBoundingSphere();
  geo.boundingSphere!.radius += 0.2;
  const dz = whale ? 0.21 : ribbon ? 0.64 : 1;
  const dy = whale ? 0.68 : ribbon ? 1 : 0.1;
  return (phase: number, poke: number) => {
    const s = Math.sin(phase) * (1 + 0.35 * poke),
      c = Math.cos(phase) * (1 + 0.35 * poke);
    for (let i = 0, k = 0; i < pos.count; i++, k += 7) {
      const side = s * coeff[k + 3] + c * coeff[k + 4];
      const up = c * coeff[k + 3] - s * coeff[k + 4];
      pos.setY(i, coeff[k] + up * dy);
      pos.setZ(i, coeff[k + 1] + side * dz);
      norm.setX(
        i,
        coeff[k + 2] -
          norm.getY(i) * dy * (c * coeff[k + 5] - s * coeff[k + 6]) -
          norm.getZ(i) * dz * (s * coeff[k + 5] + c * coeff[k + 6]),
      );
    }
    pos.needsUpdate = norm.needsUpdate = true;
  };
}

function paint(geo: THREE.BufferGeometry, color: string) {
  const c = new THREE.Color(color);
  const a = new Float32Array(geo.getAttribute('position').count * 3);
  for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

function bead(at: Point, scale: Point, color: string) {
  const tiny = scale[0] < 0.01;
  return paint(
    new THREE.SphereGeometry(1, tiny ? 8 : 14, tiny ? 6 : 10).scale(...scale).translate(...at),
    color,
  );
}

function stroke(points: Point[], radius: number, color: string, taper = false) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, 20, radius, 8);
  if (taper) {
    const pos = g.getAttribute('position');
    for (let i = 0; i <= 20; i++) {
      const mid = curve.getPointAt(i / 20);
      for (let j = 0; j < 9; j++) {
        const k = i * 9 + j;
        const q = new THREE.Vector3().fromBufferAttribute(pos, k).lerp(mid, 0.9 * (i / 20) ** 2);
        pos.setXYZ(k, q.x, q.y, q.z);
      }
    }
  }
  return paint(g, color);
}

function face(
  id: Fish,
  body: THREE.BufferGeometry,
  bits: THREE.BufferGeometry[],
  glints: THREE.BufferGeometry[],
) {
  const [ex, ey, r, smile] = faces[id];
  const [x0, y0] = profiles[id][0];
  const pos = body.getAttribute('position');
  // Project the mouth and eyes onto the curved head. The side seam is at j=6.
  const surface = (x: number, y: number) => {
    let i = 25;
    while (i + 25 < pos.count && pos.getX(i) < x) i += 25;
    const t = (x - pos.getX(i - 25)) / (pos.getX(i) - pos.getX(i - 25));
    const height = (j: number) => THREE.MathUtils.lerp(pos.getY(i + j - 25), pos.getY(i + j), t);
    const v = (y - height(6)) / (height(12) - height(6));
    return THREE.MathUtils.lerp(pos.getZ(i - 19), pos.getZ(i + 6), t) * Math.sqrt(Math.max(0, 1 - v * v));
  };
  const ez = surface(ex, ey);
  const smileLine: Point[] = [];
  const lip = id === 'arowana' ? -0.012 : id === 'narwhal' ? -0.025 : -r * 0.34;
  for (const side of [-1, 1]) {
    const bright = id === 'arowana' ? '#ffe78a' : '#d6efff';
    bits.push(
      bead([ex, ey, side * (ez - r * 0.27)], [r * 1.24, r * 1.24, r * 0.74], bright),
      bead([ex - r * 0.12, ey, side * ez], [r, r * 1.07, r * 0.69], '#382537'),
      bead([ex - r * 0.16, ey + r * 0.08, side * (ez + r * 0.17)], [r * 0.87, r * 0.88, r * 0.64], '#100e24'),
    );
    glints.push(
      bead([ex - r * 0.47, ey + r * 0.49, side * (ez + r * 0.69)], [r * 0.224, r * 0.224, r * 0.17], '#ffffff'),
      bead([ex + r * 0.24, ey - r * 0.24, side * (ez + r * 0.73)], [r * 0.101, r * 0.101, r * 0.09], '#fffbe3'),
    );
    for (let step = 1; step <= 10; step++) {
      const f = step / 10;
      const x = x0 + f * smile;
      const y = y0 + lip * (1 - Math.exp(-f * 12)) + r * 0.75 * f ** 3;
      const p: Point = [x - r * 0.04, y, side * (surface(x, y) + r * 0.04)];
      if (side === -1) smileLine.unshift(p);
      else smileLine.push(p);
      if (step === 10) glints.push(bead(p, [r * 0.22, r * 0.22, r * 0.22], '#632226'));
    }
    if (id === 'arowana' || id === 'koi') {
      const d = id === 'arowana' ? 1 : -1;
      const l = id === 'arowana' ? 0.07 : 0.02;
      bits.push(
        stroke(
          [
            [x0 + 0.021, y0 + 0.004, 0.016 * side],
            [x0 - 0.016, y0 - 0.003, 0.026 * side],
            [x0 - l * 0.7, y0 + 0.007 * d, 0.047 * side],
            [x0 - l, y0 + 0.034 * d, 0.057 * side],
          ],
          id === 'koi' ? 0.0045 : 0.0075,
          '#ffbe43',
          true,
        ),
      );
    }
  }
  glints.push(stroke(smileLine, r * 0.19, '#632226'));
}

function regalia(bits: THREE.BufferGeometry[]) {
  const red = '#ff132d';
  bits.push(
    shell(
      [
        [-0.433, 0.035, 0.001, 0.002],
        [-0.364, 0.049, 0.015, 0.009],
        [-0.23, 0.049, 0.016, 0.007],
        [0.004, 0.046, 0.015, 0.007],
        [0.18, 0.034, 0.012, 0.005],
        [0.35, 0.023, 0.008, 0.004],
        [0.498, 0, 0.001, 0.001],
      ],
      118,
      red,
    ),
  );
  // The continuous scarlet dorsal sail is pleated along the length.
  const sail = bits[0];
  const pos = sail.getAttribute('position'),
    colors = sail.getAttribute('color');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i);
    const rib = 0.5 + 0.5 * Math.cos(2 * Math.PI * (x * 39 - y * 14));
    pos.setY(i, y * (0.97 + 0.1 * rib));
    colors.setXYZ(i, 0.82 + 0.18 * rib, 0.014 + 0.095 * rib, 0.044 + 0.071 * rib);
  }
  sail.computeVertexNormals();
  for (let i = 0; i < 3; i++) {
    const z = (i - 1) * 0.01;
    const y = 0.139 - i * 0.024;
    bits.push(
      stroke(
        [
          [-0.469 + i * 0.011, 0.03, z],
          [-0.453 + i * 0.011, y * 0.69, z * 1.8],
          [-0.379, y, z * 2.4],
          [-0.293, y + 0.013, z * 2.75],
          [-0.244 + i * 0.026, y + 0.002, z * 3.1],
        ],
        0.009 - i * 0.001,
        '#ff3841',
        true,
      ),
    );
  }
  for (const s of [-1, 1]) {
    bits.push(
      stroke(
        [
          [-0.405, -0.037, 0.011 * s],
          [-0.367, -0.068, 0.026 * s],
          [-0.293, -0.085, 0.037 * s],
          [-0.235, -0.107 - s * 0.011, 0.046 * s],
        ],
        0.005,
        '#ff514c',
        true,
      ),
    );
  }
}

function tusk(bits: THREE.BufferGeometry[]) {
  const base = new THREE.Vector3(-0.211, 0.037, 0);
  const axis = new THREE.Vector3(-0.98, 0.21, 0).normalize();
  const length = 0.294;
  const cone = new THREE.ConeGeometry(0.029, length, 20, 10);
  cone.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis));
  cone.translate(
    ...base
      .clone()
      .addScaledVector(axis, length / 2)
      .toArray(),
  );
  bits.push(paint(cone, '#ffedc2'));
  const spiral: THREE.Vector3[] = [];
  const up = new THREE.Vector3(axis.y, -axis.x, 0);
  for (let i = 0; i <= 90; i++) {
    const t = i / 90;
    const a = t * 12 * Math.PI;
    const r = (1 - t) * 0.028;
    const v = base
      .clone()
      .addScaledVector(axis, length * t)
      .addScaledVector(up, Math.cos(a) * r);
    v.z = r * Math.sin(a);
    spiral.push(v);
  }
  const helix = new THREE.CatmullRomCurve3(spiral);
  const groove = new THREE.TubeGeometry(helix, 112, 0.0044, 6);
  const pos = groove.getAttribute('position');
  for (let i = 0; i <= 112; i++) {
    const center = helix.getPointAt(i / 112);
    for (let j = 0; j <= 6; j++) {
      const k = i * 7 + j;
      const v = new THREE.Vector3().fromBufferAttribute(pos, k).lerp(center, i / 112);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  bits.push(paint(groove, '#e09d3e'));
}

function fins(id: Fish, out: THREE.BufferGeometry[]) {
  if (id === 'oarfish') {
    regalia(out);
  } else if (id === 'narwhal') {
    for (const d of [-1, 1]) {
      // Horizontal flukes curl away from the caudal peduncle.
      out.push(
        shell(
          [
            [0.298, -0.021, 0.007, 0.009],
            [0.347, 0.003, 0.041, 0.044],
            [0.399, 0.022, 0.055, 0.049],
            [0.453, 0.034, 0.044, 0.035],
            [0.499, 0.066, 0.002, 0.002],
          ],
          16,
          '#498bcf',
          0,
          d * 0.163,
        )
          .rotateX(0.51)
          .translate(0, 0.073, 0),
      );
    }
  } else if (id === 'arowana') {
    const orange = '#ff4d0c';
    out.push(
      shell(
        [
          [0.28, 0, 0.032, 0.024],
          [0.338, 0, 0.067, 0.021],
          [0.422, 0, 0.115, 0.022],
          [0.475, 0, 0.089, 0.018],
          [0.499, 0, 0.001, 0.002],
        ],
        22,
        orange,
        8,
      ),
    );
    for (const s of [-1, 1]) {
      out.push(
        shell(
          [
            [0.102, s * 0.082, 0.006, 0.006],
            [0.177, s * 0.107, 0.055, 0.016],
            [0.243, s * 0.104, 0.052, 0.014],
            [0.296, s * 0.079, 0.036, 0.012],
            [0.321, s * 0.061, 0.004, 0.004],
          ],
          16,
          orange,
          6,
        ),
      );
      out.push(
        shell(
          [
            [-0.093, -0.087, 0.01, 0.008],
            [-0.039, -0.133, 0.027, 0.011],
            [0.04, -0.174, 0.002, 0.002],
          ],
          10,
          '#f8902b',
          4,
          s * 0.046,
        ).translate(0, 0, s * 0.018),
      );
    }
  } else {
    const koi = id === 'koi';
    const color = koi ? '#ffe8c5' : '#c47b70';
    for (const s of [-1, 1]) {
      const lobes: Ring[] = koi
        ? [
            [0.122, 0, 0.028, 0.024],
            [0.203, s * 0.03, 0.05, 0.017],
            [0.294, s * 0.082, 0.068, 0.018],
            [0.402, s * 0.133, 0.046, 0.012],
            [0.498, s * 0.121, 0.001, 0.001],
          ]
        : [
            [0.299, 0, 0.027, 0.021],
            [0.369, s * 0.025, 0.047, 0.021],
            [0.446, s * 0.062, 0.056, 0.015],
            [0.493, s * 0.125, 0.004, 0.003],
          ];
      out.push(shell(lobes, 20, color, 6));
      out.push(
        shell(
          [
            [-0.201, -0.085, 0.01, 0.008],
            [-0.11, -0.135, 0.027, 0.011],
            [koi ? 0.002 : -0.03, -0.18, 0.002, 0.002],
          ],
          10,
          color,
          4,
          s * 0.052,
        ).translate(0, 0, s * 0.035),
      );
    }
    out.push(
      shell(
        [
          [-0.222, 0.101, 0.004, 0.004],
          [-0.131, 0.145, 0.06, 0.012],
          [-0.069, 0.151, 0.062, 0.014],
          [0.005, 0.099, 0.029, 0.01],
          [0.062, 0.08, 0.005, 0.003],
        ],
        16,
        color,
        5,
      ),
    );
    if (!koi)
      out.push(
        shell(
          [
            [0.12, -0.046, 0.006, 0.004],
            [0.201, -0.079, 0.037, 0.012],
            [0.265, -0.104, 0.003, 0.003],
          ],
          12,
          color,
          5,
        ),
      );
  }
}

function flippers(id: Fish, mat: THREE.Material, parent: THREE.Group) {
  const pectoral: Record<Fish, [Point, number, number, string]> = {
    oarfish: [[-0.383, -0.013, 0.03], 0.067, 0.019, '#f38982'],
    arowana: [[-0.216, -0.056, 0.076], 0.217, 0.038, '#ff7824'],
    koi: [[-0.286, -0.046, 0.083], 0.215, 0.047, '#fff4d7'],
    salmon: [[-0.247, -0.043, 0.07], 0.165, 0.037, '#f29079'],
    narwhal: [[0.003, -0.04, 0.104], 0.19, 0.05, '#5796d3'],
  };
  const [at, w, h, c] = pectoral[id];
  return [-1, 1].map((d) => {
    const geo = shell(
      [
        [0, 0, h * 0.21, h * 0.22],
        [0.23 * w, 0, h * 0.82, h * 0.52],
        [0.54 * w, 0, h, h * 0.45],
        [0.83 * w, 0, h * 0.71, h * 0.33],
        [w, 0, 0.001, 0.001],
      ],
      14,
      c,
      id === 'narwhal' ? 0 : 5,
    );
    const fin = new THREE.Mesh(geo, mat);
    fin.position.set(at[0], at[1], at[2] * d);
    fin.rotation.order = 'YXZ';
    parent.add(fin);
    return fin;
  });
}

export function buildRibbon(species: AquariumSpeciesId): StudioAnimal {
  if (!(species in profiles)) throw new Error('Unknown ribbon species ' + species);
  const id = species as Fish;
  const root = new THREE.Group();
  const body = shell(profiles[id], id === 'oarfish' ? 72 : 54);
  const gold = id === 'arowana';
  const map = skin(id);
  const coatMat = new THREE.MeshPhongMaterial({
    map,
    emissiveMap: map,
    shininess: gold ? 28 : 38,
    specular: gold ? '#ffcd5b' : '#81798a',
  });
  const lacquer = new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 42, specular: '#93746d' });
  const enamel =
    gold || id === 'oarfish'
      ? new THREE.MeshPhongMaterial({
          vertexColors: true,
          shininess: 32,
          specular: gold ? '#ffc350' : '#ffadba',
          emissive: gold ? '#913904' : '#780115',
        })
      : lacquer;
  const glints: THREE.BufferGeometry[] = [],
    detail: THREE.BufferGeometry[] = [],
    finsList: THREE.BufferGeometry[] = [];
  face(id, body, detail, glints);
  if (id === 'narwhal') tusk(detail);
  fins(id, finsList);
  const fan = mergeGeometries(finsList);
  root.add(
    new THREE.Mesh(body, coatMat),
    new THREE.Mesh(fan, enamel),
    new THREE.Mesh(mergeGeometries(detail), lacquer),
    new THREE.Mesh(mergeGeometries(glints), new THREE.MeshBasicMaterial({ vertexColors: true })),
  );
  const paddles = flippers(id, enamel, root);
  const swim = flex(body, id),
    wave = flex(fan, id);
  return {
    root,
    animate(phase, bob, poke, night) {
      swim(phase, poke);
      wave(phase, poke);
      const beat = Math.sin(phase + Math.PI * 0.4);
      for (let i = 0; i < 2; i++) {
        const sign = i === 0 ? -1 : 1;
        const paddle = paddles[i];
        paddle.rotation.y = -sign * ((id === 'narwhal' ? 0.85 : 0.4) + 0.2 * beat + 0.21 * poke);
        paddle.rotation.z = (id === 'oarfish' ? 0.19 : -0.48) + 0.2 * Math.sin(bob) + 0.27 * poke;
      }
      if (gold) coatMat.emissive.setRGB(0.39, 0.29, 0.09).multiplyScalar(1 + 0.24 * night + 0.35 * poke);
      else
        coatMat.emissive
          .setRGB(0.5, 0.73, 0.95)
          .multiplyScalar((id === 'narwhal' || id === 'oarfish' ? 0.2 : 0.08) * night + 0.16 * poke);
    },
  };
}
