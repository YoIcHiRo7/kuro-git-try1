import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { AquariumSpeciesId } from '../aquariumTypes';
import type { StudioAnimal } from './model';

type Point = [number, number, number];
const pi = Math.PI;
const tau = pi * 2;
const vec = (p: Point) => new T.Vector3(...p);
const satin = (color: string) => new T.MeshStandardMaterial({ color, roughness: 0.37 });

function attach(parent: T.Object3D, geo: T.BufferGeometry, mat: T.Material, pos: Point = [0, 0, 0]) {
  const mesh = new T.Mesh(geo, mat);
  mesh.position.set(...pos);
  parent.add(mesh);
  return mesh;
}

function oval(parent: T.Object3D, mat: T.Material, pos: Point, scale: Point) {
  const mesh = attach(parent, new T.SphereGeometry(1, 20, 14), mat, pos);
  mesh.scale.set(...scale);
  return mesh;
}

function cord(parent: T.Object3D, mat: T.Material, radius: number, ...pts: Point[]) {
  const path = new T.CatmullRomCurve3(pts.map(vec));
  return attach(parent, new T.TubeGeometry(path, 24, radius, 8), mat);
}

// Parametric surfaces use a shared seam for cross sections that close around the body.
function surface(
  n: number,
  m: number,
  sample: (s: number, t: number) => [...Point, number, number],
  closed = false,
) {
  const pos: number[] = [],
    uv: number[] = [],
    idx: number[] = [];
  const stride = closed ? m : m + 1;
  for (let i = 0; i <= n; ++i) {
    for (let j = 0; j < stride; ++j) {
      const [x, y, z, u, v] = sample(i / n, j / m);
      pos.push(x, y, z);
      uv.push(u, 1 - v);
      if (i < n && j < m) {
        const a = i * stride + j,
          b = i * stride + ((j + 1) % stride);
        idx.push(a, a + stride, b, b, a + stride, b + stride);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// Canvas textures are painted once, and sampling uses surface coordinates, never a billboard.
function paint(draw: (ctx: CanvasRenderingContext2D, rand: () => number) => void, size = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(size / 512, size / 512);
  let seed = 9341;
  draw(ctx, () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

function mist(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + '00');
  ctx.fillStyle = g;
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
}

function eyes(parent: T.Object3D, x: number, y: number, z: number, r: number, gold = false) {
  const iris = paint((ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0.25, '#170f29');
    g.addColorStop(0.86, gold ? '#ffb15d' : '#52f3ea');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    const disk = (a: number, b: number, c: number, color: string) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(a, b, c, 0, tau);
      ctx.fill();
    };
    disk(256, 224, 165, '#120f22');
    disk(172, 135, 50, '#ffffff');
    disk(358, 201, 18, '#fffbea');
    ctx.strokeStyle = '#2a1124';
    ctx.lineWidth = 55;
    ctx.beginPath();
    ctx.arc(256, 256, 252, 0, tau);
    ctx.stroke();
  }, 128);
  const jewel = new T.MeshStandardMaterial({
    map: iris,
    emissiveMap: iris,
    emissive: 0xffffff,
    emissiveIntensity: 0.32,
    roughness: 0.21,
  });
  const geo = new T.SphereGeometry(1, 24, 16);
  const { position, uv } = geo.attributes;
  for (let i = 0; i < position.count; ++i)
    uv.setXY(i, 0.5 + 0.5 * position.getX(i), 0.5 + 0.5 * position.getY(i));
  const pair = [-1, 1].map((side) => {
    const normal = new T.Vector3(-0.68, 0.2, side * 0.72).normalize();
    const facing = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), normal);
    return geo
      .clone()
      .scale(r, r, 0.67 * r)
      .applyQuaternion(facing)
      .translate(x, y, side * z);
  });
  attach(parent, mergeGeometries(pair), jewel);
}

function smile(
  parent: T.Object3D,
  kind: 'puffer' | 'angler' | 'manta',
  nose: number,
  length: number,
  height: number,
) {
  const angler = kind === 'angler',
    ray = kind === 'manta';
  const w = angler ? 0.152 : ray ? 0.084 : 0.112;
  const h = angler ? 0.054 : ray ? 0.031 : 0.043;
  const y = angler ? -0.029 : ray ? -0.014 : 0.002;
  // The mouth follows the cheeks instead of protruding from the snout.
  function face(u: number, v: number, depth: number): Point {
    const z = u * w;
    const edge = u * u;
    const yy = y + h * (0.62 * edge + (0.88 * v - 0.12) * (1 - edge));
    const sag = ray ? 0.68 * edge : ((z / 0.958) ** 2 + yy ** 2) / (height * height);
    const x = nose + 0.5 * length * (1 - Math.sqrt(1 - sag));
    return [x - depth, yy, z];
  }
  const mouth = new T.Group();
  attach(
    mouth,
    surface(24, 8, (s, t) => [...face(s * 2 - 1, t * 2 - 1, 0.004), s, t]),
    satin('#56182a'),
  );
  attach(
    mouth,
    surface(20, 4, (s, t) => {
      const u = s * 2 - 1;
      return [...face(0.7 * u, t * 0.95 * (1 - u * u) - 1, 0.006), s, t];
    }),
    satin('#ff7f81'),
  );
  const lip = satin(ray ? '#fdd8c7' : angler ? '#726ac2' : '#fac16c');
  const contour = (v: number) => Array.from({ length: 13 }, (_, i) => face(i / 6 - 1, v, 0.005));
  cord(mouth, lip, h * 0.16, ...contour(-1));
  cord(mouth, lip, h * 0.11, ...contour(1));
  if (angler) {
    const ivory = satin('#fff1d4');
    for (const s of [-1, 1]) {
      const tooth = attach(mouth, new T.ConeGeometry(0.012, 0.026, 9), ivory, face(s * 0.47, 0.66, 0.006));
      tooth.rotation.z = pi;
    }
  }
  // Batch the lips, teeth and tongue into one draw.
  const parts = mouth.children.map((child) => {
    const piece = child as T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
    piece.updateMatrix();
    const g = piece.geometry.applyMatrix4(piece.matrix),
      p = g.attributes.position;
    const colors = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      piece.material.color.toArray(colors, i * 3);
    }
    g.setAttribute('color', new T.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  });
  attach(parent, mergeGeometries(parts), new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.44 }));
}

function scales(angler: boolean) {
  return paint((ctx, rand) => {
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    const colors = angler
      ? ['#9462de', '#493399', '#2f71ad', '#424393', '#9892e5']
      : ['#d88827', '#ffb443', '#ffce68', '#fff0c8', '#fff5db'];
    colors.forEach((c, i) => g.addColorStop(i / 4, c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < (angler ? 98 : 74); i++) {
      const x = rand() * 495 + 10,
        y = rand() * (angler ? 325 : 226);
      if (x < 135 && y > 105) continue;
      const r = angler ? rand() ** 3 * 6 + 1 : rand() ** 2 * 14 + 4;
      ctx.fillStyle = angler ? (i % 3 ? '#69f4ff' : '#fdbcff') : '#ffdc7e';
      if (angler && r > 4) mist(ctx, x, y, r * 4, '#39d8ff');
      ctx.beginPath();
      ctx.ellipse(x, y, r * 0.86, r * 1.2, 0, 0, tau);
      ctx.fill();
      if (!angler) {
        ctx.fillStyle = '#a55b27';
        ctx.beginPath();
        ctx.ellipse(x, y, r * 0.72, r, 0, 0, tau);
        ctx.fill();
      }
    }
    mist(ctx, 118, 269, 60, angler ? '#ff7d9d' : '#ff7366');
  });
}

// Lobed, ribbed fans with curved leading edges and pale scalloped margins.
function fans(parent: T.Group, angler: boolean) {
  const map = paint((ctx) => {
    const g = ctx.createLinearGradient(0, 0, 512, 0);
    g.addColorStop(0, angler ? '#412a89' : '#d98a39');
    g.addColorStop(0.74, angler ? '#4bc6e5' : '#ffd689');
    g.addColorStop(1, angler ? '#afffff' : '#fff3d5');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = '#ffffff70';
      ctx.fillRect(0, 30 + i * 64, 512, 9);
      ctx.fillStyle = '#38184830';
      ctx.fillRect(0, 42 + i * 64, 512, 6);
    }
  }, 256);
  const mat = new T.MeshStandardMaterial({ map, side: T.DoubleSide, roughness: 0.39 });
  const geo = surface(8, 40, (s, t) => {
    const a = (t - 0.5) * 1.45,
      rib = Math.sin(pi * t * 8) ** 2;
    const tip = Math.pow(2 * t - 1, 8);
    return [
      s * (Math.cos(a) + 0.028 * rib - 0.11 * tip),
      Math.sin(a) * (0.22 + s * 0.79),
      s * (0.15 * Math.cos(a * 2) + 0.025 * rib),
      s,
      t,
    ];
  });
  function fan(p: Point, size: number) {
    const f = attach(parent, geo, mat, p);
    f.scale.setScalar(size);
    return f;
  }
  const tail = fan([angler ? 0.287 : 0.186, 0, 0], angler ? 0.202 : 0.3);
  const top = fan(angler ? [0.016, 0.172, 0] : [0.124, 0.157, 0], angler ? 0.177 : 0.186);
  top.rotation.z = angler ? 0.68 : 0.9;
  const lower = fan(angler ? [0.105, -0.124, 0] : [0.128, -0.151, 0], 0.156);
  lower.rotation.z = -0.77;
  const sides = [-1, 1].map((s) =>
    fan(angler ? [0.017, -0.053, s * 0.192] : [-0.075, -0.028, s * 0.297], angler ? 0.135 : 0.159),
  );
  return (p: number) => {
    tail.rotation.y = Math.sin(p) * 0.46;
    top.rotation.x = Math.sin(p) * 0.15;
    sides.forEach((f, i) => {
      f.rotation.y = (i === 0 ? 1 : -1) * (0.58 + 0.35 * Math.sin(p * 2));
      f.rotation.z = 0.19 * Math.cos(p * 2);
    });
  };
}

function lightLure(body: T.Group) {
  const stalk = new T.Group();
  body.add(stalk);
  stalk.position.set(-0.092, 0.178, 0);
  cord(
    stalk,
    satin('#603a91'),
    0.014,
    [0, 0, 0],
    [-0.04, 0.101, 0],
    [-0.158, 0.183, 0],
    [-0.282, 0.162, 0],
    [-0.341, 0.062, 0],
  );
  const bulb = new T.Group();
  bulb.position.set(-0.341, 0.063, 0);
  stalk.add(bulb);
  const brass = new T.MeshStandardMaterial({ color: '#c17b31', metalness: 0.4, roughness: 0.28 });
  attach(bulb, new T.CylinderGeometry(0.018, 0.048, 0.036, 16), brass, [0, -0.014, 0]);
  oval(bulb, brass, [0, 0.004, 0], [0.023, 0.015, 0.023]);
  const crystal = new T.DodecahedronGeometry(0.068, 0);
  const amber = new T.MeshStandardMaterial({
    color: '#ffcf39',
    emissive: '#ffab08',
    emissiveIntensity: 0.94,
    flatShading: true,
  });
  const lamp = attach(bulb, crystal, amber, [0, -0.081, 0]);
  lamp.scale.y = 1.19;
  lamp.add(new T.LineSegments(new T.EdgesGeometry(crystal), new T.LineBasicMaterial({ color: '#fff4af' })));
  const light = new T.PointLight('#ffb943', 0.24, 1.7, 1.7);
  light.position.set(0, -0.08, 0);
  bulb.add(light);
  const halo = new T.Sprite(
    new T.SpriteMaterial({
      map: paint((ctx) => mist(ctx, 256, 256, 256, '#ffc944'), 128),
      blending: T.AdditiveBlending,
      depthWrite: false,
    }),
  );
  halo.position.copy(light.position);
  bulb.add(halo);
  return (bob: number, poke: number, night: number) => {
    stalk.rotation.z = 0.079 * Math.cos(bob) - poke * 0.19;
    bulb.rotation.z = -stalk.rotation.z + 0.125 * Math.sin(bob);
    light.intensity = 0.16 + 0.35 * night + poke * 0.7;
    amber.emissiveIntensity = 1 + poke + 0.2 * night;
    halo.scale.setScalar(0.36 + 0.17 * night + 0.22 * poke);
    halo.material.opacity = 0.46 + 0.24 * night + 0.29 * poke;
  };
}

function roundFish(angler: boolean): StudioAnimal {
  const root = new T.Group(),
    body = new T.Group();
  root.add(body);
  const length = angler ? 0.627 : 0.735,
    nose = angler ? -0.281 : -0.469,
    height = angler ? 0.24 : 0.309;
  const geo = surface(
    44,
    48,
    (s, t) => {
      const a = tau * t;
      const r = height * Math.sqrt(4 * s * (1 - s)) * (1 - 0.68 * s ** 4);
      return [
        nose + length * s,
        r * Math.sin(a),
        r * 0.958 * Math.cos(a),
        s,
        0.5 - Math.asin(Math.sin(a)) / pi,
      ];
    },
    true,
  );
  const map = scales(angler);
  const mat = new T.MeshStandardMaterial({
    map,
    roughness: 0.38,
    emissiveMap: map,
    emissive: 0xffffff,
    emissiveIntensity: 0.08,
  });
  attach(body, geo, mat);
  const flap = fans(body, angler);
  const lure = angler ? lightLure(body) : undefined;
  if (angler) {
    eyes(body, -0.187, 0.072, 0.154, 0.068);
    smile(body, 'angler', nose, length, height);
  } else {
    eyes(body, -0.352, 0.086, 0.205, 0.073);
    smile(body, 'puffer', nose, length, height);
    const tips = new T.InstancedMesh(new T.ConeGeometry(0.017, 0.048, 9), satin('#ffe7a1'), 48);
    const tip = new T.Object3D(),
      up = new T.Vector3(0, 1, 0);
    let count = 0;
    for (let j = 0; j < 8; j++) {
      const s = 0.13 + j * 0.087;
      const r = height * Math.sqrt(4 * s * (1 - s)) * (1 - 0.68 * s ** 4);
      for (let i = 0; i < 6; i++) {
        const a = pi * (i === 5 ? 0.44 + (j % 2) * 0.09 : 0.99 + i * 0.225 + (j % 2) * 0.105);
        tip.position.set(nose + s * length, r * Math.sin(a), r * 0.958 * Math.cos(a));
        tip.quaternion.setFromUnitVectors(
          up,
          new T.Vector3((s - 0.48) * 2, Math.sin(a), Math.cos(a)).normalize(),
        );
        tip.updateMatrix();
        tips.setMatrixAt(count++, tip.matrix);
      }
    }
    tips.count = count;
    body.add(tips);
  }
  return {
    root,
    animate(phase, bob, poke, night) {
      flap(phase);
      lure?.(bob, poke, night);
      body.scale.setScalar(1 + poke * (angler ? 0.045 : 0.35));
      mat.emissiveIntensity = 0.06 + night * (angler ? 0.39 : 0.13);
    },
  };
}

function nebula() {
  return paint((ctx, rand) => {
    ctx.fillStyle = '#151949';
    ctx.fillRect(0, 0, 512, 512);
    // Work in source-over so the broad nebula never clips the amber eye
    // or washes out the individual stars in a brightly lit tank.
    for (let j = 0; j < 96; j++) {
      const x = j * 5.4;
      const y = 243 + Math.sin(x * 0.024) * 48 + Math.cos(x * 0.057) * 9;
      const offset = (rand() - 0.5) * 41;
      mist(ctx, x, y + offset, 26 + rand() * 29, j % 4 ? '#2869cf70' : '#9e4fbd99');
      mist(ctx, x, y + offset * 0.5, 11, j % 3 ? '#42cfee85' : '#c591f679');
    }
    for (const [cx, cy, r] of [
      [365, 251, 54],
      [189, 221, 46],
      [97, 270, 28],
    ]) {
      mist(ctx, cx, cy, r * 1.43, '#8e3987');
      for (const sign of [-1, 1]) {
        for (let i = 0; i < 110; i++) {
          const a = i * 0.065;
          const x = cx + ((sign * r * a) / 7) * Math.cos(a);
          const y = cy + ((sign * r * a) / 7) * Math.sin(a);
          mist(ctx, x, y, r * (0.14 + 0.13 * rand()), i < 24 ? '#fff3c352' : '#ef99ff60');
        }
      }
      mist(ctx, cx, cy, r * 0.36, '#ffdf9d');
    }
    for (let i = 0; i < 245; i++) {
      const x = rand() * 512,
        y = rand() * 253 + 124;
      const r = rand() ** 3 * 2.2 + 0.6;
      ctx.fillStyle = i % 2 ? '#71dcef' : '#ffe8ee';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, tau);
      ctx.fill();
    }
    for (const [x, y] of [
      [86, 201],
      [150, 286],
      [258, 236],
      [292, 306],
      [321, 185],
      [417, 285],
      [443, 212],
    ]) {
      mist(ctx, x, y, 25, '#fa7acf');
      ctx.fillStyle = '#fff2ef';
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const r = i % 2 ? 2.5 : 11,
          a = (i * pi) / 4;
        ctx.lineTo(x + r * Math.cos(a), y + r * Math.sin(a));
      }
      ctx.fill();
    }
    for (const top of [true, false]) {
      const g = ctx.createLinearGradient(0, top ? 122 : 390, 0, top ? 140 : 372);
      g.addColorStop(0, '#fff0de');
      g.addColorStop(0.28, '#c6c8fa');
      g.addColorStop(1, '#736cc700');
      ctx.fillStyle = g;
      ctx.fillRect(0, top ? 0 : 372, 512, 140);
    }
  });
}

function manta(): StudioAnimal {
  const root = new T.Group();
  const map = nebula();
  const mat = new T.MeshStandardMaterial({
    map,
    emissiveMap: map,
    emissive: 0xffffff,
    emissiveIntensity: 0.12,
    roughness: 0.54,
  });
  // Elliptical chord sections taper into swept wing tips. The leading edge
  // hugs the head, with the cream underbelly visible when the wings roll up.
  const wings = surface(56, 36, (s, t) => {
    const angle = tau * t - pi / 2;
    const w = Math.abs(2 * s - 1);
    const head = Math.exp(-w * w * 16);
    const width = (0.144 + 0.121 * head) * Math.sqrt(1 - w ** 5);
    const thickness = (0.022 + 0.079 * head) * Math.sqrt(1 - w * w);
    const x = 0.009 + 0.195 * w * w - width * Math.cos(angle);
    const y = thickness * Math.sin(angle) + 0.12 * w ** 6 - 0.03 * w * w;
    return [x, y, s - 0.5, s, t];
  });
  attach(root, wings, mat);
  const tailMat = satin('#413d95');
  const path = new T.CatmullRomCurve3([
    new T.Vector3(0.206, 0, 0),
    new T.Vector3(0.339, 0.028, 0),
    new T.Vector3(0.583, 0.116, -0.023),
    new T.Vector3(0.793, 0.104, -0.09),
  ]);
  const thread = surface(
    30,
    8,
    (s, t) => {
      const p = path.getPoint(s);
      const r = 0.025 * (1 - s) ** 2 + 0.002;
      return [p.x, p.y + r * Math.sin(t * tau), p.z + r * Math.cos(t * tau), s, t];
    },
    true,
  );
  attach(root, thread, tailMat);
  const dorsal = oval(root, tailMat, [0.234, 0.054, 0], [0.03, 0.054, 0.022]);
  dorsal.rotation.z = -0.59;
  eyes(root, -0.177, 0.023, 0.103, 0.031, true);
  smile(root, 'manta', -0.256, 0.228, 0.1);
  const lobeMat = satin('#3a4794');
  for (const side of [-1, 1]) {
    // Rounded cephalic fins, continuously rolled into the leading edge.
    const lobe = surface(
      24,
      12,
      (t, s) => {
        const b = pi * t,
          a = tau * s;
        const r = 0.049 * Math.sqrt(1 - t ** 2.6);
        const x = -0.145 - 0.181 * t;
        const y = 0.004 + 0.016 * Math.sin(2 * b) - 0.72 * r * Math.sin(a);
        const z = side * (0.073 + 0.025 * t + 0.007 * Math.sin(2 * b)) + r * Math.cos(a);
        return [x, y, z, s, t];
      },
      true,
    );
    attach(root, lobe, lobeMat);
  }
  const wingPos = wings.attributes.position,
    tailPos = thread.attributes.position;
  const original = wingPos.array.slice(),
    rest = tailPos.array.slice();
  wings.boundingSphere = new T.Sphere(new T.Vector3(), 0.68);
  return {
    root,
    animate(phase, bob, poke, night) {
      const amount = 0.153 + 0.065 * poke;
      for (let i = 0; i < wingPos.count; i++) {
        const w = Math.max(0, (Math.abs(original[i * 3 + 2]) - 0.118) / 0.382);
        const wave = Math.sin(phase - 1.78 * w - original[3 * i] * 2);
        wingPos.setY(i, original[i * 3 + 1] + w * w * wave * amount);
        wingPos.setZ(i, original[i * 3 + 2] * (1 - 0.123 * w * w * wave * wave));
      }
      for (let i = 0; i < tailPos.count; i++) {
        const t = i / tailPos.count;
        tailPos.setZ(i, rest[i * 3 + 2] + t * t * 0.095 * Math.sin(bob - 3 * t));
      }
      wingPos.needsUpdate = tailPos.needsUpdate = true;
      wings.computeVertexNormals();
      mat.emissiveIntensity = 0.11 + night * 0.53 + poke * 0.36;
    },
  };
}

export function buildStars(id: AquariumSpeciesId): StudioAnimal {
  if (id === 'manta') return manta();
  if (id === 'puffer' || id === 'angler') return roundFish(id === 'angler');
  throw new Error('Unsupported species: ' + id);
}
