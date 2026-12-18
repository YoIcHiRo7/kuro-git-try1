import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { floorHeight, randomGenerator, TAU, SURFACE, BED } from './water';
import { ATLANTIS_CASTLE_CENTER, buildAtlantisCastle } from './atlantisCastle';

function radialMap() {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(48, 48, 0, 48, 48, 48);
  grad.addColorStop(0, 'white');
  grad.addColorStop(0.43, '#ffffffa8');
  grad.addColorStop(1, '#ffffff00');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 96, 96);
  return new T.CanvasTexture(c);
}

export function makeShadows(scene: T.Scene) {
  const map = radialMap();
  const plane = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  return (x: number, y: number, z: number, w: number, d: number, opacity: number) => {
    const s = new T.Mesh(
      plane,
      new T.MeshBasicMaterial({
        color: 0x081526,
        transparent: true,
        map,
        opacity,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    s.scale.set(w, 1, d);
    s.position.set(x, y, z);
    scene.add(s);
    return s;
  };
}

function crown() {
  const obj = new T.Group();
  const gold = new T.MeshStandardMaterial({
    color: 0xffb32f,
    metalness: 0.28,
    roughness: 0.21,
    emissive: 0x613100,
  });
  const jewel = new T.MeshStandardMaterial({ color: 0xf93252, roughness: 0.14 });
  const pts: number[] = [];
  const pearl = new T.SphereGeometry(0.024, 12, 8);
  const pieces: T.BufferGeometry[] = [];
  const N = 7;
  for (let i = 0; i < N; i++) {
    const a = (TAU * i) / N,
      b = (TAU * (i + 1)) / N;
    pts.push(
      0.197 * Math.sin(a),
      0.09,
      0.197 * Math.cos(a),
      0.197 * Math.sin(b),
      0.09,
      0.197 * Math.cos(b),
      0.234 * Math.sin((a + b) / 2),
      0.253,
      0.234 * Math.cos((a + b) / 2),
    );
    pieces.push(pearl.clone().translate(0.234 * Math.sin((a + b) / 2), 0.253, 0.234 * Math.cos((a + b) / 2)));
  }
  const spikes = new T.BufferGeometry();
  spikes.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
  spikes.setAttribute('uv', new T.BufferAttribute(new Float32Array(N * 6), 2));
  spikes.setIndex(Array.from({ length: N * 3 }, (_, i) => i));
  spikes.computeVertexNormals();
  gold.side = T.DoubleSide;
  pieces.push(
    spikes,
    new T.CylinderGeometry(0.198, 0.18, 0.13, 36, 1, true).translate(0, 0.055, 0),
    new T.TorusGeometry(0.18, 0.02, 8, 36).rotateX(Math.PI / 2),
  );
  const ruby = new T.Mesh(new T.OctahedronGeometry(0.073, 1), jewel);
  ruby.scale.set(0.77, 1, 0.6);
  ruby.position.set(0, 0.072, 0.199);
  obj.add(new T.Mesh(mergeGeometries(pieces), gold), ruby);
  obj.rotation.z = -0.21;
  obj.rotation.y = 0.18;
  obj.position.set(2.85, floorHeight(2.85, 1.19), 1.19);
  return obj;
}

export function plantGarden(scene: T.Scene, shadow: ReturnType<typeof makeShadows>) {
  const rnd = randomGenerator(721);
  const plants: T.Group[] = [];
  // Every fixed plant and pebble shares one translucent shadow layer.
  const patches: T.BufferGeometry[] = [];
  function patch(x: number, y: number, z: number, w: number, d: number) {
    patches.push(new T.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(x, y, z));
  }
  const foliage = new T.MeshStandardMaterial({ side: T.DoubleSide, vertexColors: true, roughness: 0.48 });
  // Folded, tapering leaves. One draw per swaying clump rather than per blade.
  for (const side of [-1, 1])
    for (let k = 0; k < 5; k++) {
      const plant = new T.Group();
      const x =
          side === -1
            ? [-4.06, -4.02, -4.12, -3.96, -3.72][k]
            : [3.82, 3.41, 3.94, 3.79, 3.34][k],
        z =
          side === -1
            ? [-1.36, -0.96, -0.32, 0.56, 1.24][k]
            : [-1.22, -0.96, -0.24, 0.4, 1.16][k];
      plant.position.set(x, floorHeight(x, z) - 0.08, z);
      const leaves: T.BufferGeometry[] = [];
      const tall = [2.93, 1.46, 1.87, 0.93, 0.43][k] * (side === 1 ? 0.93 : 1);
      for (let j = 0; j < 7; j++) {
        const g = new T.PlaneGeometry(1, 1, 4, 18);
        const pos = g.attributes.position;
        const colors = [];
        const h = tall * (0.45 + 0.55 * rnd()),
          w = 0.052 + 0.097 * rnd();
        const phase = rnd() * TAU;
        const bend = (rnd() - 0.74) * Math.min(tall * 0.39, 0.78) * side;
        const tip = new T.Color([0x9be988, 0x6ce7bc, 0x2dddaa, 0xcce973, 0x7bce80][Math.floor(5 * rnd())]);
        const base = new T.Color(0x076864);
        const zBias = (rnd() - 0.5) * 0.59;
        for (let i = 0; i < pos.count; i++) {
          const s = pos.getY(i) + 0.5,
            a = pos.getX(i) * 2;
          const r = w * Math.pow(Math.sin(s * Math.PI), 0.6) * (0.7 + s * 0.44);
          pos.setXYZ(
            i,
            a * r + bend * s ** 1.6 + 0.09 * s * Math.sin(s * 7 + phase),
            s * h,
            s * zBias + r * (0.6 - 0.8 * a * a + 0.55 * a * Math.cos(phase + s * 4)),
          );
          const c = base
            .clone()
            .lerp(tip, s ** 0.82)
            .multiplyScalar(1.14 - 0.32 * Math.abs(a));
          colors.push(c.r, c.g, c.b);
        }
        g.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
        g.computeVertexNormals();
        leaves.push(g);
      }
      plant.add(new T.Mesh(mergeGeometries(leaves), foliage));
      plants.push(plant);
      scene.add(plant);
      patch(x, plant.position.y + 0.13, z, 1.27, 0.74);
    }

  const stones = new T.InstancedMesh(
    new T.SphereGeometry(1, 16, 10),
    new T.MeshStandardMaterial({ roughness: 0.62 }),
    86,
  );
  const pebble = new T.Object3D();
  const tones = [0xfbf4ce, 0xc8b9ce, 0x9fa4b3, 0xc9bbb1, 0x7b94a3, 0xf5c999];
  for (let i = 0; i < stones.count; i++) {
    let x = (i % 2 === 0 ? -1 : 1) * (i < 32 ? 3 + rnd() * 1.02 : rnd() * 4.1);
    let z = rnd() * 2.8 - 1.4;
    const r = i < 32 ? 0.065 + 0.2 * rnd() : 0.018 + 0.058 * rnd();
    const sy = r * (0.42 + 0.44 * rnd());
    const sz = r * (0.62 + 0.33 * rnd());
    const rx = rnd() * 0.26;
    const ry = rnd() * TAU;
    const rz = rnd() * 0.34;
    const toneIdx = Math.floor(rnd() * tones.length);
    // Keep the enlarged 1.48x Atlantis hollow sanctuary floor & front-right crab archway unobstructed
    const dxC = x - ATLANTIS_CASTLE_CENTER.x;
    const dzC = z - ATLANTIS_CASTLE_CENTER.z;
    const distC = Math.hypot(dxC, dzC);
    if (distC < 1.54) {
      const ang = distC > 1e-4 ? Math.atan2(dzC, dxC) : 2.4;
      x = T.MathUtils.clamp(ATLANTIS_CASTLE_CENTER.x + Math.cos(ang) * 1.60, -4.06, 4.06);
      z = T.MathUtils.clamp(ATLANTIS_CASTLE_CENTER.z + Math.sin(ang) * 1.60, -1.42, 1.42);
    }
    pebble.scale.set(r * 1.2, sy, sz);
    pebble.rotation.set(rx, ry, rz);
    pebble.position.set(x, floorHeight(x, z), z);
    pebble.updateMatrix();
    stones.setMatrixAt(i, pebble.matrix);
    stones.setColorAt(i, new T.Color(tones[toneIdx]));
    if (r > 0.127) patch(x, pebble.position.y + 0.024, z, r * 3.8, r * 2.7);
  }
  const bedShadow: T.Mesh = shadow(0, 0, 0, 1, 1, 0.43);
  bedShadow.geometry = mergeGeometries(patches);
  const castle = buildAtlantisCastle(scene, shadow);
  const treasure = crown();
  scene.add(stones, treasure);
  const crownShadow = shadow(2.86, floorHeight(2.86, 1.19) + 0.023, 1.19, 0.87, 0.54, 0.52);

  const geometry = new T.BufferGeometry();
  const count = 145;
  const points = new T.BufferAttribute(new Float32Array(count * 3), 3).setUsage(T.DynamicDrawUsage);
  geometry.setAttribute('position', points);
  const starts = Array.from({ length: count }, (_, i) => ({
    x: i < 38 ? (i % 2 ? 1 : -1) * (2.8 + 0.89 * rnd()) : 8.05 * (rnd() - 0.5),
    h: rnd() * 4.1,
    z: (rnd() - 0.5) * 2.84,
    r: i < 38 ? 0.043 + 0.088 * rnd() : 0.008 + 0.02 * rnd(),
    speed: i < 38 ? 0.35 + 0.4 * rnd() : 0.03 + 0.055 * rnd(),
  }));
  geometry.setAttribute(
    'size',
    new T.Float32BufferAttribute(
      starts.map((p) => p.r),
      1,
    ),
  );
  const bubbles = new T.Points(
    geometry,
    new T.ShaderMaterial({
      uniforms: { px: { value: 1 } },
      vertexShader: `
      uniform float px;
      attribute float size;
      varying float diameter;
      void main(){
        diameter=size;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=max(1.0,size*px);
      }`,
      fragmentShader: `
      varying float diameter;
      void main(){
        vec2 q = gl_PointCoord*2.-1.;
        float d = length(q);
        float a = .53*smoothstep(.58,.91,d)+.89*(1.-smoothstep(.05,.31,length(q+vec2(.35,.45))));
        if(diameter<.04) a=.55;
        gl_FragColor=vec4(.82,.99,1.,a*(1.-smoothstep(.81,1.,d)));
      }`,
      transparent: true,
      depthWrite: false,
    }),
  );
  bubbles.frustumCulled = false;
  scene.add(bubbles);
  function update(time: number, dt: number, pixelScale: number, night = 0) {
    bubbles.material.uniforms.px.value = pixelScale;
    castle.update(time, dt, night);
    if (dt === 0 && points.version > 0) return;
    plants.forEach((p, i) => (p.rotation.z = 0.058 * Math.sin(time * 2 + i * 0.61)));
    starts.forEach((p, i) => {
      p.h = (p.h + dt * p.speed) % (SURFACE - BED - 0.19);
      points.setXYZ(i, p.x + 0.09 * Math.sin(i + time * 4 + p.h * 1.3), BED + 0.1 + p.h, p.z);
    });
    points.needsUpdate = true;
  }
  update.setCrown = (show: boolean) => {
    treasure.visible = crownShadow.visible = show;
  };
  return update;
}
