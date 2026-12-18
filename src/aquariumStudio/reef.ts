import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { getCrabSignText, type AquariumSpeciesId } from '../aquariumTypes';
import type { StudioAnimal } from './model';

type Point = [number, number, number];
type Knot = [number, number, number, number];
const sides = [-1, 1];
const tau = 2 * Math.PI;

// Batch the small enamel details of each moving piece into one indexed mesh.
class Piece {
  private parts: T.BufferGeometry[] = [];

  private paint(geometry: T.BufferGeometry, color: string, underside?: string) {
    const surface = new T.Color(color);
    const lower = new T.Color(underside ?? color);
    const rgb = new T.Color();
    const pos = geometry.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const t = T.MathUtils.smoothstep(pos.getY(i), -0.65, 0.25);
      rgb.lerpColors(lower, surface, t).toArray(colors, i * 3);
    }
    geometry.setAttribute('color', new T.BufferAttribute(colors, 3));
    this.parts.push(geometry);
  }

  oval(color: string, at: Point, scale: Point, tilt = 0, underside?: string) {
    const max = Math.max(...scale);
    const n = max > 0.11 ? 24 : max > 0.026 ? 12 : 8;
    const g = new T.SphereGeometry(1, n, n === 8 ? 5 : (n * 2) / 3);
    this.paint(g, color, underside);
    return g
      .scale(...scale)
      .rotateZ(tilt)
      .translate(...at);
  }

  // Each point gives the center and radius of a cross section along the spline.
  sweep(color: string, knots: Knot[], flatten = 1) {
    const path = new T.CatmullRomCurve3(knots.map(([x, y, z]) => new T.Vector3(x, y, z)));
    const steps = (knots.length - 1) * 4;
    const g = new T.TubeGeometry(path, steps, 1, 8);
    const p = g.attributes.position;
    const center = new T.Vector3();
    const radiusAt = (u: number) => {
      const t = u * (knots.length - 1);
      const a = Math.min(Math.floor(t), knots.length - 2);
      return T.MathUtils.lerp(knots[a][3], knots[a + 1][3], t - a);
    };
    for (let i = 0; i <= steps; i++) {
      path.getPointAt(i / steps, center);
      const r = radiusAt(i / steps);
      for (let j = 0; j <= 8; j++) {
        const k = i * 9 + j;
        p.setXYZ(
          k,
          center.x + (p.getX(k) - center.x) * r,
          center.y + (p.getY(k) - center.y) * r * flatten,
          center.z + (p.getZ(k) - center.z) * r,
        );
      }
    }
    g.computeVertexNormals();
    this.paint(g, color);
    // Place spots and suction cups on the moving appendage, including the
    // flattened cross section of a flipper. Keep their bases just inside it.
    return (u: number, angle: number): Point => {
      const tangent = path.getTangentAt(u);
      const right = new T.Vector3(tangent.z, 0, -tangent.x).normalize();
      const normal = new T.Vector3().crossVectors(tangent, right).applyAxisAngle(tangent, angle);
      normal.y *= flatten;
      const at = path.getPointAt(u).addScaledVector(normal, radiusAt(u) * 0.96);
      return [at.x, at.y, at.z];
    };
  }

  eye(x: number, y: number, z: number, r: number, side = 0) {
    this.oval('#411e22', [x, y, z], [r, r * 1.1, r]);
    const irisX = x - (side ? 0.38 : 0) * r;
    const irisZ = z + (side || 1) * 0.33 * r;
    this.oval('#180f1d', [irisX, y + r * 0.08, irisZ], [r * 0.84, r * 0.91, r * 0.79]);
    this.oval(
      '#ffffff',
      [irisX - r * (side ? 0.68 : 0.28), y + r * 0.51, irisZ + (side || 1) * r * (side ? 0.45 : 0.7)],
      [r * 0.27, r * 0.27, r * 0.27],
    );
    this.oval(
      '#ffefcc',
      [irisX + r * 0.18, y - r * 0.19, irisZ + (side || 1) * r * 0.76],
      [r * 0.096, r * 0.096, r * 0.096],
    );
  }

  attach(parent: T.Object3D, at: Point = [0, 0, 0]) {
    const g = mergeGeometries(this.parts);
    this.parts.forEach((part) => part.dispose());
    this.parts.length = 0;
    const mesh = new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.36 }));
    mesh.position.set(...at);
    parent.add(mesh);
    return mesh;
  }
}

function texture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const map = new T.CanvasTexture(c);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function sign(parent: T.Group, locale: () => string) {
  let language = locale();
  const draw = (ctx: CanvasRenderingContext2D) => {
    ctx.fillStyle = '#ffefd1';
    ctx.fillRect(0, 0, 768, 224);
    ctx.strokeStyle = '#cc834833';
    for (let i = 0; i < 40; i++) {
      const y = i * 6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(300, y + 12 * Math.sin(i), 560, y - 10, 768, y);
      ctx.stroke();
    }
    ctx.fillStyle = '#901908';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 158px "Microsoft YaHei UI", "PingFang SC", sans-serif';
    ctx.fillText(getCrabSignText(language), 384, 116, 692);
  };
  const wood = texture(768, 224, draw);
  const frame = new T.Mesh(
    new RoundedBoxGeometry(0.706, 0.234, 0.064, 3, 0.027),
    new T.MeshStandardMaterial({ color: '#de4924', roughness: 0.35 }),
  );
  const ink = new T.Mesh(
    new T.PlaneGeometry(0.656, 0.19),
    new T.MeshStandardMaterial({
      map: wood,
      roughness: 0.7,
      emissiveMap: wood,
      emissive: 0xffffff,
      emissiveIntensity: 0.26,
    }),
  );
  ink.position.z = 0.0322;
  frame.add(ink);
  frame.position.y = 0.26;
  parent.add(frame);
  // Update both the diffuse and emissive maps in-place on a language change.
  return () => {
    const next = locale();
    if (language === next) return;
    language = next;
    draw(wood.image.getContext('2d')!);
    wood.needsUpdate = true;
  };
}

function crab(locale: () => string): StudioAnimal {
  const root = new T.Group();
  const arms = new T.Group();
  const shell = new Piece();
  const claws = new Piece();
  const legs: T.Mesh[] = [];
  const red = '#fa5020';
  shell.oval('#ff6528', [0, -0.175, 0], [0.282, 0.179, 0.184], 0, '#ffca85');
  shell.oval('#ffd297', [0, -0.264, 0.072], [0.142, 0.086, 0.097]);
  shell.sweep('#6a190c', [
    [-0.081, -0.105, 0.163, 0.005],
    [-0.044, -0.136, 0.179, 0.012],
    [0, -0.146, 0.184, 0.019],
    [0.044, -0.136, 0.179, 0.012],
    [0.081, -0.105, 0.163, 0.005],
  ]);
  shell.oval('#ff8368', [0, -0.154, 0.198], [0.024, 0.008, 0.004]);
  for (const s of sides) {
    shell.oval('#ff794e', [s * 0.131, -0.154, 0.16], [0.036, 0.015, 0.009]);
    shell.oval(red, [s * 0.095, -0.006, 0.071], [0.021, 0.072, 0.021], -s * 0.23);
    shell.oval('#fff1cf', [s * 0.107, 0.052, 0.08], [0.05, 0.057, 0.048]);
    shell.eye(s * 0.102, 0.056, 0.109, 0.036);
    // Scalloped red edge of the carapace, freckles and pectoral plates.
    shell.sweep('#ed491c', [
      [s * 0.083, -0.101, 0.16, 0.009],
      [s * 0.145, -0.133, 0.149, 0.012],
      [s * 0.204, -0.149, 0.112, 0.012],
      [s * 0.257, -0.137, 0.068, 0.01],
      [s * 0.309, -0.123, 0.016, 0.002],
    ]);
    shell.oval('#ffaf64', [s * 0.056, -0.047, 0.115], [0.012, 0.009, 0.01]);
    shell.oval('#ffaf64', [s * 0.024, -0.064, 0.142], [0.009, 0.008, 0.008]);
    shell.oval('#ffda9c', [s * 0.047, -0.279, 0.136], [0.049, 0.051, 0.029], s * 0.21);
    shell.oval('#f75822', [s * 0.222, -0.151, 0], [0.072, 0.065, 0.064]);
    for (let i = 0; i < 3; i++) {
      shell.oval(
        '#ff8742',
        [s * (0.139 + i * 0.049), -0.039 - i * 0.033, 0.01],
        [0.028, 0.033, 0.022],
        -s * 0.6,
      );
    }
    const gait = [new Piece(), new Piece()];
    for (let i = 0; i < 4; i++) {
      const leg = gait[i % 2];
      const x = s * (0.124 + i * 0.054);
      const z = 0.201 - i * 0.119;
      leg.sweep(red, [
        [0, 0, 0, 0.03],
        [x * 0.57, 0.026, z * 0.6, 0.036],
        [x, -0.013, z, 0.026],
        [x * 1.16, -0.09, z * 1.13, 0.027],
        [x * 1.16, -0.145, z * 1.17, 0.019],
        [x * 1.12, -0.184, z * 1.19, 0.003],
      ]);
      leg.oval('#ff7733', [x, -0.013, z], [0.034, 0.035, 0.034]);
      leg.oval('#ff7333', [x * 1.12, -0.056, z * 1.08], [0.034, 0.051, 0.031], s * 0.3);
      leg.oval('#ca3a15', [x * 1.155, -0.095, z * 1.13], [0.028, 0.019, 0.028]);
    }
    for (const pair of gait) legs.push(pair.attach(root, [s * 0.17, -0.266, 0]));
    claws.sweep('#ef4818', [
      [s * 0.142, -0.233, 0, 0.038],
      [s * 0.297, -0.161, 0.013, 0.051],
      [s * 0.395, -0.079, 0.015, 0.052],
      [s * 0.403, 0.036, 0.012, 0.054],
    ]);
    claws.oval('#ff6c2e', [s * 0.39, -0.053, 0.014], [0.061, 0.074, 0.061], -s * 0.42);
    if (s > 0) {
      claws.oval('#d58f18', [0.294, -0.163, 0.012], [0.048, 0.069, 0.069], 0.58);
      claws.oval('#ffcb27', [0.305, -0.155, 0.013], [0.046, 0.069, 0.069], 0.58);
      claws.oval('#ffeb6a', [0.324, -0.14, 0.014], [0.033, 0.065, 0.065], 0.58);
    }
    claws.oval(red, [s * 0.404, 0.063, 0.011], [0.102, 0.101, 0.089], 0, '#d63514');
    claws.oval('#ffae63', [s * 0.435, 0.08, 0.095], [0.012, 0.012, 0.007]);
    claws.oval('#ffae63', [s * 0.416, 0.108, 0.091], [0.009, 0.009, 0.006]);
    claws.sweep('#ff6126', [
      [s * 0.423, 0.091, 0.025, 0.062],
      [s * 0.418, 0.162, 0.037, 0.048],
      [s * 0.38, 0.225, 0.041, 0.033],
      [s * 0.319, 0.247, 0.042, 0.004],
    ]);
    claws.sweep(red, [
      [s * 0.381, 0.073, 0.02, 0.054],
      [s * 0.326, 0.136, 0.034, 0.036],
      [s * 0.322, 0.184, 0.037, 0.003],
    ]);
  }
  const body = shell.attach(root);
  root.add(arms);
  claws.attach(arms);
  const refreshSign = sign(arms, locale);
  arms.position.y = 0.045;
  return {
    root,
    animate(phase, bob, poke, _night, moveAmt = 1, moveDir = 1) {
      refreshSign();
      const walk = Math.min(1, Math.max(0, moveAmt));
      const walkMove = T.MathUtils.smoothstep(walk, 0.04, 0.14) * walk;
      const walkLeg = T.MathUtils.smoothstep(walk, 0.04, 0.24);
      const pokeLeg = T.MathUtils.smoothstep(poke, 0.05, 0.16) * poke;
      const showOff = 1 - walk;
      const idle = Math.max(0, 1 - walkLeg - pokeLeg);
      // Strictly 1× distance-coupled `phase` & integer harmonics of `bob` so animation never snaps on TAU wrap!
      const stepGait = phase;
      const waddle = Math.sin(stepGait);
      const stepHop = Math.abs(Math.sin(stepGait));

      // Body: crisp weight-transfer bob & directional lean while scuttling; proud upright breathing when paused; excited hop on poke
      body.position.y =
        0.008 * Math.sin(bob) +
        0.022 * stepHop * walkMove +
        0.032 * poke * Math.abs(Math.sin(bob * 4));
      body.rotation.z =
        -0.075 * moveDir * walkMove +
        0.062 * waddle * walkMove +
        0.046 * Math.sin(bob * 2) * showOff +
        0.105 * Math.sin(bob * 4) * poke;
      body.rotation.x =
        0.034 * Math.sin(bob) * showOff -
        0.025 * walkMove -
        0.06 * poke;

      // Claws + "抓到摸鱼!" sign: crisp march sway while scuttling; proud raised left-right wave when paused; frantic shake on poke!
      const signWave =
        0.052 * waddle * walkMove +
        0.155 * Math.sin(bob * 2) * showOff +
        0.21 * Math.sin(bob * 4) * poke;
      arms.rotation.z = 0.028 + signWave;
      arms.rotation.x =
        -0.05 * showOff +
        0.062 * Math.sin(bob * 2 + 0.7) * showOff -
        0.12 * poke;
      arms.position.y =
        0.045 +
        0.015 * stepHop * walkMove +
        (0.034 + 0.02 * Math.sin(bob * 2)) * showOff +
        (0.062 + 0.024 * Math.abs(Math.sin(bob * 4))) * poke;
      arms.position.x =
        -0.01 * moveDir * walkMove +
        0.018 * Math.sin(bob * 2) * showOff +
        0.014 * Math.sin(bob * 4) * poke;

      // 8 walking legs (4 alternating left/right pairs): true distance-driven sideways crab scuttle + planted stance + poke tap-dance
      legs.forEach((leg, i) => {
        const sideSign = i < 2 ? -1 : 1;
        const offset = (i % 2) * Math.PI + (i < 2 ? 0 : Math.PI * 0.5);
        const pairPhase = stepGait + offset;
        const swing = Math.sin(pairPhase);
        const lift = Math.pow(Math.max(0, Math.cos(pairPhase)), 1.25);

        // Superpose `bob * 4` poke tap-dance cleanly so poked crab stays lively even while paused on the sand
        const pokePhase = bob * 4 + offset;
        const pokeSwing = Math.sin(pokePhase);
        const pokeLift = Math.pow(Math.max(0, Math.cos(pokePhase)), 1.25);

        const totalLift = Math.min(1.15, lift * walkLeg + pokeLift * pokeLeg * 0.85);
        const totalSwing = T.MathUtils.clamp(swing * walkLeg + pokeSwing * pokeLeg * 0.65, -1.15, 1.15);
        const strideX = totalSwing * moveDir;

        // Swing half (cos > 0): +sideSign rotation around +Z lifts knee & foot tip UP off the sand while reaching +moveDir;
        // Stance half (cos <= 0): lift === 0, foot plants flush on sand and sweeps -moveDir to propel body sideways.
        leg.rotation.z = sideSign * (0.30 * totalLift + 0.02 * Math.sin(bob + i) * idle);
        leg.rotation.y = 0.20 * strideX;
        leg.rotation.x = 0.08 * totalSwing;
        leg.position.y = -0.266 + 0.034 * totalLift;
        leg.position.x = sideSign * 0.17 + 0.062 * strideX;
      });
    },
  };
}

// Project individual gold-edged scutes over the dome; a thin extra ring
// around the rim keeps the marginal plates visible in a side view.
function carapace(parent: T.Group) {
  const plates = texture(512, 512, (ctx) => {
    ctx.translate(256, 256);
    ctx.fillStyle = '#fbe69f';
    ctx.fillRect(-256, -256, 512, 512);
    for (let i = -3; i <= 3; i++) {
      for (let j = -2; j <= 2; j++) {
        const x = 126 * i + (j % 2 ? 63 : 0),
          z = 112 * j;
        const fill = ctx.createRadialGradient(x - 12, z - 16, 0, x, z, 80);
        fill.addColorStop(0, '#ffbe47');
        fill.addColorStop(0.48, (i + j) % 2 ? '#b58632' : '#9e903b');
        fill.addColorStop(1, '#3c6a46');
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.moveTo(x, z - 72);
        ctx.lineTo(x + 61, z - 36);
        ctx.lineTo(x + 61, z + 36);
        ctx.lineTo(x, z + 72);
        ctx.lineTo(x - 61, z + 36);
        ctx.lineTo(x - 61, z - 36);
        ctx.closePath();
        ctx.fill();
      }
    }
    for (let i = 0; i < 18; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, 218, (i * tau) / 18 + 0.013, ((i + 1) * tau) / 18 - 0.013);
      ctx.arc(0, 0, 260, ((i + 1) * tau) / 18 - 0.013, (i * tau) / 18 + 0.013, true);
      ctx.closePath();
      const fill = ctx.createRadialGradient(0, 0, 213, 0, 0, 256);
      fill.addColorStop(0, '#386846');
      fill.addColorStop(0.7, '#967530');
      fill.addColorStop(1, '#e9aa45');
      ctx.fillStyle = fill;
      ctx.fill();
    }
  });
  const dome = new T.SphereGeometry(1, 40, 20, 0, tau, 0, Math.PI * 0.51);
  const p = dome.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      y = p.getY(i),
      z = p.getZ(i);
    dome.attributes.uv.setXY(i, 0.5 + 0.49 * x, 0.5 + 0.49 * z);
    const flare = 1 + Math.pow(1 - y, 6) * 0.076;
    p.setXYZ(i, x * flare, y, z * flare);
  }
  dome.computeVertexNormals();
  const top = new T.Mesh(dome, new T.MeshStandardMaterial({ map: plates, roughness: 0.34 }));
  top.scale.set(0.317, 0.206, 0.236);
  top.position.set(0.083, -0.028, 0);
  parent.add(top);
}

function turtle(): StudioAnimal {
  const root = new T.Group();
  const body = new Piece();
  const face = new Piece();
  const paddles: T.Mesh[] = [];
  const green = '#adbd78';
  const olive = '#617747';
  const cream = '#fff0bd';
  carapace(root);
  body.oval('#d5ac54', [0.083, -0.065, 0], [0.339, 0.069, 0.25], 0, cream);
  body.oval(cream, [0.06, -0.089, 0], [0.277, 0.071, 0.216]);
  body.sweep(green, [
    [-0.155, -0.08, 0, 0.093],
    [-0.274, -0.055, 0, 0.105],
    [-0.365, -0.005, 0, 0.094],
  ]);
  body.sweep(green, [
    [0.337, -0.078, 0, 0.041],
    [0.435, -0.075, 0, 0.028],
    [0.476, -0.062, 0, 0.002],
  ]);
  face.oval(green, [0, 0, 0], [0.159, 0.14, 0.145], 0, cream);
  face.oval(cream, [-0.104, -0.033, 0], [0.071, 0.061, 0.108]);
  face.sweep('#752a19', [
    [-0.133, -0.012, -0.095, 0.004],
    [-0.162, -0.044, -0.065, 0.008],
    [-0.175, -0.052, 0, 0.01],
    [-0.162, -0.044, 0.065, 0.008],
    [-0.133, -0.012, 0.095, 0.004],
  ]);
  for (const s of sides) {
    face.oval('#5c6738', [-0.159, 0.001, s * 0.029], [0.01, 0.005, 0.007]);
    face.oval('#f9ec99', [-0.092, 0.022, s * 0.104], [0.052, 0.056, 0.048]);
    face.eye(-0.105, 0.025, s * 0.119, 0.043, s);
    face.oval('#ff996b', [-0.058, -0.025, s * 0.133], [0.032, 0.019, 0.01]);
    for (let i = 0; i < 5; i++) {
      const y = 0.035 + i * 0.018;
      const x = 0.046 - i * 0.032;
      const z = Math.sqrt(Math.max(0, 1 - (x / 0.159) ** 2 - (y / 0.14) ** 2)) * 0.145;
      face.oval(olive, [x, y, s * z], [0.016, 0.015, 0.006]);
    }
    for (let i = 0; i < 3; i++) {
      const x = 0.099 - i * 0.032;
      face.oval(olive, [x, 0.001, s * Math.sqrt(1 - (x / 0.159) ** 2) * 0.145], [0.015, 0.014, 0.005]);
    }
    for (let i = 0; i < 4; i++) {
      const x = 0.012 - i * 0.033,
        z = s * 0.039;
      const y = Math.sqrt(1 - (x / 0.159) ** 2 - (z / 0.145) ** 2) * 0.14;
      face.oval(olive, [x, y, z], [0.014, 0.007, 0.018]);
    }
    for (const front of [true, false]) {
      const paddle = new Piece();
      const onPaddle = paddle.sweep(
        green,
        [
          [0, 0, 0, 0.054],
          [-0.02, -0.018, s * 0.092, 0.082],
          [0.02, -0.046, s * 0.18, 0.076],
          [0.084, -0.053, s * 0.254, 0.051],
          [0.165, -0.05, s * 0.309, 0.003],
        ],
        0.44,
      );
      for (let i = 0; i < 6; i++) {
        const u = 0.183 + i * 0.121,
          r = 0.023 - 0.0015 * i;
        paddle.oval(olive, onPaddle(u, s * 0.29), [r, 0.007, r * 0.9]);
        paddle.oval(olive, onPaddle(u + 0.02, -s * 0.32), [r * 0.83, 0.008, r * 0.76]);
        if (i < 4) paddle.oval(olive, onPaddle(u - 0.028, -s * 0.85), [r * 0.69, 0.006, r * 0.58]);
      }
      const mesh = paddle.attach(root, [front ? -0.14 : 0.281, -0.082, s * 0.151]);
      if (!front) mesh.scale.setScalar(0.65);
      paddles.push(mesh);
    }
  }
  body.attach(root);
  const head = face.attach(root, [-0.335, 0.011, 0]);
  return {
    root,
    animate(phase, bob, poke) {
      head.rotation.z = -0.15 - Math.sin(bob) * 0.08 - poke * 0.23;
      head.position.y = 0.011 + 0.011 * Math.sin(bob) + 0.017 * poke;
      head.rotation.y = 0.19 * Math.sin(phase) + 0.34 * poke;
      paddles.forEach((fin, i) => {
        const sign = i < 2 ? -1 : 1;
        const p = phase + (i % 2 ? Math.PI * 0.74 : 0);
        fin.rotation.x = sign * (0.24 + 0.6 * Math.sin(p) + poke * 0.24 * Math.sin(3 * p));
        fin.rotation.y = sign * (0.084 + 0.28 * Math.cos(p) + (i % 2 ? 0.4 : 0));
      });
    },
  };
}

function octopus(): StudioAnimal {
  const root = new T.Group();
  const head = new Piece();
  const coral = '#ff8679';
  const suckers = '#ffd7b8';
  const arms: T.Mesh[] = [];
  head.oval('#ff9182', [0, 0.119, 0], [0.297, 0.288, 0.27], 0, '#fa796b');
  head.oval('#fa796b', [0, -0.076, 0], [0.201, 0.114, 0.188]);
  head.sweep('#5f231d', [
    [-0.042, 0.035, 0.253, 0.005],
    [0, 0.017, 0.255, 0.009],
    [0.042, 0.035, 0.253, 0.005],
  ]);
  for (const s of sides) {
    head.oval('#ffede2', [s * 0.123, 0.099, 0.22], [0.071, 0.08, 0.067]);
    head.eye(s * 0.118, 0.099, 0.244, 0.059);
    head.oval('#ff525d', [s * 0.162, 0.017, 0.199], [0.046, 0.025, 0.021]);
    for (let j = 0; j < 3; j++) {
      const x = s * (0.215 - j * 0.045);
      const y = 0.264 + j * 0.031;
      const z = 0.27 * Math.sqrt(1 - (x / 0.297) ** 2 - ((y - 0.119) / 0.288) ** 2);
      head.oval('#ffb097', [x, y, z], [0.011, 0.011, 0.009]);
    }
  }
  const mantle = head.attach(root);
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) * tau) / 8;
    const limb = new Piece();
    // Preserve a thick web at the base with a tapered curl and two rows of discs.
    const onArm = limb.sweep(coral, [
      [0, 0, 0, 0.073],
      [0.01, -0.085, 0.073, 0.077],
      [0.022, -0.148, 0.164, 0.067],
      [0.061, -0.144, 0.267, 0.051],
      [0.103, -0.071, 0.346, 0.033],
      [0.127, -0.058, 0.401, 0.02],
      [0.147, -0.091, 0.447, 0.002],
    ]);
    for (const s of sides) {
      for (let j = 0; j < 5; j++) {
        const r = 0.017 - j * 0.001;
        limb.oval(suckers, onArm(0.245 + j * 0.108, Math.PI + s * 0.4), [r, r * 0.71, r]);
      }
    }
    const mesh = limb.attach(root, [0.108 * Math.sin(a), -0.11, 0.108 * Math.cos(a)]);
    mesh.rotation.order = 'YXZ';
    mesh.rotation.y = a;
    arms.push(mesh);
  }
  return {
    root,
    animate(phase, bob, poke) {
      const pulse = Math.sin(bob) * 0.033 + poke * 0.131;
      mantle.scale.set(1 - pulse * 0.5, 1 + pulse, 1 - pulse * 0.5);
      arms.forEach((arm, i) => {
        const a = phase + (i * tau) / 8;
        arm.rotation.x = 0.118 + 0.29 * Math.sin(a) - poke * 0.66;
        arm.rotation.y = ((i + 0.5) * tau) / 8 + 0.136 * Math.sin(a + bob);
      });
    },
  };
}

function lobster(): StudioAnimal {
  const root = new T.Group();
  const body = new Piece();
  const tail = new Piece();
  const red = '#ed3c15';
  const coral = '#ff6021';
  const legs: T.Mesh[] = [];
  const whiskers: T.Mesh[] = [];
  const pincers: T.Mesh[] = [];
  body.oval(red, [-0.029, 0.021, 0], [0.195, 0.118, 0.128], 0, '#ff9a51');
  body.oval(coral, [-0.161, 0.046, 0], [0.104, 0.092, 0.102], 0, '#ff7c35');
  body.sweep(red, [
    [-0.169, 0.094, 0, 0.045],
    [-0.242, 0.116, 0, 0.027],
    [-0.294, 0.143, 0, 0.002],
  ]);
  for (let i = 0; i < 5; i++) {
    const r = 0.104 - 0.009 * i;
    tail.oval(
      i % 2 ? '#f55016' : '#f96322',
      [0.063 * i, -0.012 * i ** 1.41, 0],
      [0.069, r * 0.89, r],
      -0.15 * i,
      '#ffa455',
    );
  }
  for (let i = -2; i <= 2; i++) {
    const lobe = tail.oval(i % 2 ? '#fb5323' : '#ff6d26', [0, 0, 0], [0.077, 0.032, 0.042]);
    lobe
      .rotateY(i * 0.38)
      .rotateZ(-0.45)
      .translate(0.323 - 0.009 * i * i, -0.134, 0.049 * i);
  }
  for (const s of sides) {
    body.oval('#ffa23c', [-0.188, 0.082, s * 0.091], [0.049, 0.054, 0.046]);
    body.eye(-0.205, 0.087, s * 0.112, 0.041, s);
    body.oval('#ff9567', [-0.151, 0.032, s * 0.103], [0.029, 0.014, 0.008]);
    body.sweep('#6f1615', [
      [-0.257, 0.031, s * 0.006, 0.004],
      [-0.242, 0.011, s * 0.045, 0.006],
      [-0.213, 0.021, s * 0.083, 0.002],
    ]);
    const gait = [new Piece(), new Piece()];
    for (let i = 0; i < 4; i++) {
      body.oval(
        '#ffb465',
        [-0.093 + i * 0.05, 0.086 - i * 0.008, s * (0.096 + i * 0.003)],
        [0.011, 0.01, 0.01],
      );
      const leg = gait[i % 2];
      const start = -0.114 + i * 0.076;
      const x = -0.109 + i * 0.055;
      leg.sweep('#f34615', [
        [start, 0, 0, 0.024],
        [start + x * 0.53, -0.021, s * 0.079, 0.02],
        [start + x, -0.088, s * 0.11, 0.014],
        [start + x * 1.26, -0.129, s * 0.101, 0.002],
      ]);
      leg.oval('#ff7125', [start + x * 0.53, -0.021, s * 0.079], [0.023, 0.021, 0.022]);
    }
    for (const pair of gait) legs.push(pair.attach(root, [0.031, -0.051, s * 0.075]));
    const whisker = new Piece();
    whisker.sweep('#de4210', [
      [0, 0, 0, 0.009],
      [-0.095, 0.096, s * 0.029, 0.008],
      [-0.026, 0.184, s * 0.081, 0.006],
      [0.197, 0.212, s * 0.146, 0.004],
      [0.431, 0.136, s * 0.204, 0.001],
    ]);
    whisker.sweep('#fb631a', [
      [0, 0, 0, 0.008],
      [-0.094, 0.023, s * 0.02, 0.005],
      [-0.158, 0.088, s * 0.042, 0.001],
    ]);
    whiskers.push(whisker.attach(root, [-0.245, 0.08, s * 0.043]));
    const claw = new Piece();
    claw.sweep(red, [
      [0, 0, 0, 0.042],
      [-0.074, -0.038, s * 0.073, 0.036],
      [-0.164, -0.019, s * 0.115, 0.038],
    ]);
    claw.oval(coral, [-0.081, -0.035, s * 0.078], [0.051, 0.045, 0.042]);
    claw.oval(red, [-0.205, 0.003, s * 0.132], [0.095, 0.069, 0.071], -0.11, '#ff7827');
    claw.oval('#ffae60', [-0.218, 0.042, s * 0.19], [0.012, 0.01, 0.007]);
    claw.oval('#ffae60', [-0.186, 0.029, s * 0.196], [0.009, 0.008, 0.006]);
    claw.sweep(red, [
      [-0.231, 0.023, s * 0.132, 0.058],
      [-0.293, 0.049, s * 0.127, 0.04],
      [-0.356, 0.051, s * 0.104, 0.023],
      [-0.394, 0.029, s * 0.086, 0.002],
    ]);
    claw.sweep('#ff5525', [
      [-0.224, -0.015, s * 0.132, 0.05],
      [-0.305, -0.032, s * 0.129, 0.03],
      [-0.361, -0.014, s * 0.111, 0.018],
      [-0.385, 0.006, s * 0.088, 0.002],
    ]);
    pincers.push(claw.attach(root, [-0.11, -0.042, s * 0.083]));
  }
  body.attach(root);
  const fan = tail.attach(root, [0.123, 0.02, 0]);
  return {
    root,
    animate(phase, bob, poke) {
      fan.rotation.y = 0.14 * Math.sin(bob) + 0.26 * poke;
      fan.rotation.z = 0.043 * Math.sin(phase) + 0.54 * poke;
      legs.forEach((leg, i) => {
        leg.rotation.y = 0.105 * Math.sin(phase + i * 2.4);
        leg.position.y = -0.051 + 0.019 * Math.max(0, Math.cos(phase + i * Math.PI));
      });
      pincers.forEach((claw, i) => {
        claw.rotation.z = -0.104 - 0.172 * Math.sin(phase + i * Math.PI) - poke * 0.47;
        claw.rotation.y = sides[i] * (0.08 + 0.07 * Math.cos(phase));
        whiskers[i].rotation.x = sides[i] * 0.14 * Math.cos(bob);
      });
    },
  };
}

export function buildReef(id: AquariumSpeciesId, locale: () => string = () => 'zh-CN'): StudioAnimal {
  switch (id) {
    case 'crab':
      return crab(locale);
    case 'turtle':
      return turtle();
    case 'octopus':
      return octopus();
    case 'lobster':
      return lobster();
    default:
      throw new Error('Unknown reef creature: ' + id);
  }
}
