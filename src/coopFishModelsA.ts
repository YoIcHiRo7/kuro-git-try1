import * as THREE from 'three';
import type { CoopCatch3DInstance } from './coopFishProcedural';
import {
  TAU,
  buildJewelEyeMesh,
  buildLoftedCurveBody,
  buildPlumpHeartGeo,
  buildRibbedFanGeo,
  buildSurface,
  buildTaperedSweep,
  makePaintedMat,
  makeSatinMat,
  paintCanvasTex,
  paintFinTex,
  paintMist,
  paintScales,
  paintStar4,
  type LoftStation,
  type Pt3,
} from './coopFishArtHelpers';

// =============================================================================
// 1. ☯️ 太极双生鲤 (Yin-Yang Twin Koi)
//    Two separated Obsidian-Gold & Pearl-Sakura butterfly koi with hand-painted
//    scales, flowing translucent veil fins & double-lobed forked tails swimming
//    forward together in a living 3D braided double-helix!
// =============================================================================
export function buildYinYangKoi3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  type KoiRig = {
    root: THREE.Group;
    tailPivot: THREE.Group;
    pecLPivot: THREE.Group;
    pecRPivot: THREE.Group;
  };

  const buildSingleKoi = (isDark: boolean): KoiRig => {
    const koi = new THREE.Group();

    const skinTex = paintCanvasTex(512, 256, (ctx, rand) => {
      const grad = ctx.createLinearGradient(0, 0, 0, 256);
      if (isDark) {
        grad.addColorStop(0.0, '#181a24');
        grad.addColorStop(0.35, '#262936');
        grad.addColorStop(0.7, '#343848');
        grad.addColorStop(1.0, '#4a4c56');
      } else {
        grad.addColorStop(0.0, '#fffaf5');
        grad.addColorStop(0.42, '#fff5ed');
        grad.addColorStop(0.78, '#fde8dc');
        grad.addColorStop(1.0, '#f5d5c8');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 512, 256);

      // Hand-painted koi scales from collar to tail peduncle
      paintScales(ctx, 512, 256, {
        xStart: 128,
        xEnd: 490,
        yStart: 12,
        yEnd: 244,
        stepX: 28,
        stepY: 22,
        strokeColor: isDark ? 'rgba(10,12,18,0.72)' : 'rgba(196,154,136,0.48)',
        highlightColor: isDark ? 'rgba(245,196,92,0.58)' : 'rgba(255,255,255,0.82)',
        fillTint: isDark ? 'rgba(22,24,34,0.32)' : 'rgba(253,230,218,0.22)',
        lineWidth: 2.0,
      });

      // Signature warm gold fleck patches on Obsidian Koi / soft sakura blush on Pearl Koi
      if (isDark) {
        for (let i = 0; i < 24; i++) {
          const sx = 155 + rand() * 210;
          const sy = 38 + rand() * 120;
          paintMist(ctx, sx, sy, 14 + rand() * 16, '#f6be58', 0.36);
        }
        paintMist(ctx, 98, 128, 28, '#d4a359', 0.22);
      } else {
        paintMist(ctx, 84, 148, 36, '#fca5a5', 0.58); // rosy cheek blush!
        paintMist(ctx, 210, 96, 60, '#fed7aa', 0.22);
      }
      // Subtle curved gill plate line
      ctx.strokeStyle = isDark ? 'rgba(235,190,104,0.36)' : 'rgba(218,148,136,0.58)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(110, 128, 46, -0.7, 0.7);
      ctx.stroke();
    }, isDark ? 101 : 202);

    const bodyMat = makePaintedMat(skinTex, {
      roughness: isDark ? 0.28 : 0.32,
      metalness: isDark ? 0.18 : 0.04,
      emissiveIntensity: isDark ? 0.26 : 0.28,
    });

    const finTex = paintFinTex(
      isDark ? '#242733' : '#f8d5c8',
      isDark ? '#b58845' : '#fde8e1',
      isDark ? '#f5d284' : '#ffffff',
      11,
      isDark ? 'rgba(253,224,138,0.55)' : 'rgba(255,255,255,0.68)',
      isDark ? 'rgba(15,18,28,0.45)' : 'rgba(210,152,140,0.3)',
    );
    const finMat = makePaintedMat(finTex, {
      roughness: 0.34,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      emissiveIntensity: 0.26,
    });

    // Sleek, graceful forward-swimming koi aligned along -X (snout at x = -0.20, tail peduncle at x = +0.16)
    // upHint = [0, 0, -1] pairs with +X spine tangent so dorsal back maps cleanly to +Y with outward normals!
    const stations: LoftStation[] = [
      { pos: [-0.200, -0.006, 0], ry: 0.006, rz: 0.006 }, // sleek snout tip
      { pos: [-0.168, -0.002, 0], ry: 0.028, rz: 0.026 }, // head & forehead
      { pos: [-0.115, 0.004, 0], ry: 0.048, rz: 0.042 }, // gill / shoulder
      { pos: [-0.045, 0.008, 0], ry: 0.056, rz: 0.046 }, // plump koi mid-body
      { pos: [0.028, 0.004, 0], ry: 0.046, rz: 0.036 }, // tapering waist
      { pos: [0.102, 0.000, 0], ry: 0.028, rz: 0.022 }, // tail base
      { pos: [0.160, 0.000, 0], ry: 0.015, rz: 0.012 }, // tail peduncle
    ];
    const bodyGeo = buildLoftedCurveBody(stations, 34, 22, [0, 0, -1]);
    koi.add(new THREE.Mesh(bodyGeo, bodyMat));

    // Expressive glossy jewel eyes on BOTH +Z and -Z sides of the head
    for (const sz of [-1, 1]) {
      const eye = buildJewelEyeMesh(
        0.0175,
        isDark ? '#fbbf24' : '#fda4af',
        isDark ? '#0e0f18' : '#7c4a46',
      );
      eye.position.set(-0.145, 0.012, sz * 0.031);
      eye.rotation.set(0, sz > 0 ? -0.32 : Math.PI + 0.32, 0);
      koi.add(eye);
    }

    // Delicate curving koi barbels (whiskers) sweeping back from snout corners
    const barbelMat = makeSatinMat(isDark ? '#2a2d3a' : '#f7d5ca', { roughness: 0.4 });
    for (const sz of [-1, 1]) {
      const barbel = new THREE.Mesh(
        buildTaperedSweep([
          [-0.192, -0.010, sz * 0.010, 0.0045],
          [-0.172, -0.026, sz * 0.032, 0.0032],
          [-0.142, -0.034, sz * 0.044, 0.0012],
        ]),
        barbelMat,
      );
      koi.add(barbel);
    }

    // Left & right flowing translucent veil pectoral fins on +-Z
    const pecGeo = buildRibbedFanGeo({
      length: 0.132,
      spreadAngle: 0.96,
      baseHalfWidth: 0.16,
      ribs: 9,
      scallopAmt: 0.06,
      cupZ: 0.024,
    });
    const pecLPivot = new THREE.Group();
    pecLPivot.position.set(-0.095, -0.022, 0.035);
    pecLPivot.rotation.y = -0.52;
    const pecL = new THREE.Mesh(pecGeo, finMat);
    pecL.rotation.set(0.54, 0, -0.22);
    pecLPivot.add(pecL);

    const pecRPivot = new THREE.Group();
    pecRPivot.position.set(-0.095, -0.022, -0.035);
    pecRPivot.rotation.y = 0.52;
    const pecR = new THREE.Mesh(pecGeo, finMat);
    pecR.scale.z = -1;
    pecR.rotation.set(-0.54, 0, -0.22);
    pecRPivot.add(pecR);
    koi.add(pecLPivot, pecRPivot);

    // Dainty ventral pelvic veil fins beneath the belly
    const pelvGeo = buildRibbedFanGeo({
      length: 0.068,
      spreadAngle: 0.72,
      baseHalfWidth: 0.14,
      ribs: 6,
      scallopAmt: 0.05,
      cupZ: 0.012,
    });
    for (const sz of [-1, 1]) {
      const pelv = new THREE.Mesh(pelvGeo, finMat);
      pelv.position.set(-0.005, -0.040, sz * 0.014);
      if (sz < 0) pelv.scale.z = -1;
      pelv.rotation.set(sz * 0.35, -sz * 0.32, -0.52);
      koi.add(pelv);
    }

    // Graceful flowing dorsal crest fin along +Y
    const dorsalGeo = buildSurface(18, 8, (s, t) => {
      const x = -0.082 + s * 0.178;
      const baseY = 0.048 * Math.cos((s - 0.28) * 1.35) + 0.004;
      const arch = Math.sin(Math.pow(s, 0.65) * Math.PI);
      const h = (0.058 * arch + 0.010) * t;
      const sweepBack = t * (0.032 + 0.018 * s);
      const wave = Math.sin(s * Math.PI * 3.0) * 0.012 * t;
      return [x + sweepBack, baseY + h, wave, t, s];
    });
    koi.add(new THREE.Mesh(dorsalGeo, finMat));

    // Delicate ventral anal fin near the tail base
    const analGeo = buildSurface(10, 6, (s, t) => {
      const x = 0.045 + s * 0.072;
      const baseY = -0.032 + s * 0.016;
      const h = (0.028 * Math.sin(s * Math.PI) + 0.006) * t;
      return [x + t * 0.018, baseY - h, 0, t, s];
    });
    koi.add(new THREE.Mesh(analGeo, finMat));

    // Dramatic sweeping forked double-lobed veil tail pivoted cleanly at x = +0.16!
    const tailPivot = new THREE.Group();
    tailPivot.position.set(0.156, 0, 0);
    const tailGeo = buildRibbedFanGeo({
      length: 0.178,
      spreadAngle: 1.32,
      baseHalfWidth: 0.12,
      ribs: 12,
      scallopAmt: 0.07,
      forkDepth: 0.36,
      cupZ: 0.026,
    });
    tailPivot.add(new THREE.Mesh(tailGeo, finMat));
    koi.add(tailPivot);

    return { root: koi, tailPivot, pecLPivot, pecRPivot };
  };

  const darkKoi = buildSingleKoi(true);
  const lightKoi = buildSingleKoi(false);
  group.add(darkKoi.root, lightKoi.root);

  // Drive both separated koi along a living 3D braided double-helix (never colliding, never spinning in a wheel!)
  const applyBraidPose = (braid: number, tailPhase: number, poke: number): void => {
    const c = Math.cos(braid);
    const s = Math.sin(braid);

    darkKoi.root.position.set(-0.048 + 0.045 * c, 0.085 * s, 0.092 * c);
    lightKoi.root.position.set(0.048 - 0.045 * c, -0.085 * s, -0.092 * c);

    // Subtle helical roll (X), weave yaw + head sway (Y), and climb/dive pitch (Z) along trajectory
    darkKoi.root.rotation.set(
      0.22 * s,
      -0.18 * s + Math.sin(tailPhase) * 0.04,
      -0.18 * c,
    );
    lightKoi.root.rotation.set(
      -0.22 * s,
      0.18 * s + Math.sin(tailPhase + Math.PI) * 0.04,
      0.18 * c,
    );

    const tailAmp = 0.30 + poke * 0.22;
    darkKoi.tailPivot.rotation.y = Math.sin(tailPhase) * tailAmp;
    lightKoi.tailPivot.rotation.y = Math.sin(tailPhase + Math.PI * 0.85) * tailAmp;

    const finAmp = 0.22 + poke * 0.10;
    const flutterDark = Math.sin(tailPhase + 0.5) * finAmp;
    const flutterLight = Math.sin(tailPhase + Math.PI * 0.85 + 0.5) * finAmp;
    darkKoi.pecLPivot.rotation.y = -0.52 + flutterDark;
    darkKoi.pecRPivot.rotation.y = 0.52 - flutterDark;
    lightKoi.pecLPivot.rotation.y = -0.52 + flutterLight;
    lightKoi.pecRPivot.rotation.y = 0.52 - flutterLight;
  };

  applyBraidPose(0.55, 0, 0);

  let braidPhase = 0.55;
  let swishPhase = 0;
  let splashCooldown = 0;

  return {
    group,
    animate(dt) {
      braidPhase = (braidPhase + dt * 2.15) % TAU;
      swishPhase = (swishPhase + dt * 7.8) % TAU;
      applyBraidPose(braidPhase, swishPhase, 0.15);
      splashCooldown = Math.max(0, splashCooldown - dt);
      let splashBurst = false;
      if (splashCooldown <= 0 && Math.sin(swishPhase) > 0.94) {
        splashBurst = true;
        splashCooldown = 0.52;
      }
      return { splashBurst, splashColor: '#fef08a' };
    },
    animateAquarium(phase, bob, poke) {
      // Strictly integer harmonics on TAU-wrapped `bob` and `phase` -> zero snap!
      const braid = bob * 2;
      applyBraidPose(braid, phase * 2, poke);
    },
  };
}

export interface SplitPair3DInstance {
  /** Partner A (Pink Gourami / Honey-Gold Seadragon): centered pivot, nose faces +X */
  partnerA: THREE.Group;
  /** Partner B (Golden Gourami / Seafoam-Jade Seadragon): centered pivot, nose faces +X (rotated by Math.PI in world when facing Partner A — NO negative scale!) */
  partnerB: THREE.Group;
  /** Interaction VFX group placed at rendezvous midpoint (hearts for gouramis, heart-knot stardust aura for seadragons) */
  fx: THREE.Group;
  /** Half-separation along X in unscaled model units when interactAmt = 1 (lips touch / tails lock) */
  interactHalfSep: number;
  /** Optional Z bias for partnerB during interactAmt = 1 */
  interactZBias: number;
  /** Animate fins/wings/lips/VFX; interactAmt in [0, 1] (0 = swimming separately, 1 = actively kissing/dancing together) */
  animatePair(phase: number, bob: number, poke: number, interactAmt: number, night: number): void;
}

// =============================================================================
// 2. 💘 贴贴接吻鱼 (Kissing Gourami Pair) — exact match to 02_kissing_gourami.png
//    Plump sakura-pink & butter-honey gouramis with painted scales, scalloped fins,
//    puckered kissing lips & translucent glossy hearts floating above!
// =============================================================================
type GouramiRig = {
  root: THREE.Group;
  tail: THREE.Mesh;
  pec: THREE.Mesh;
  pecB: THREE.Mesh;
  upperLip: THREE.Mesh;
  lowerLip: THREE.Mesh;
};

function buildGourami(isPink: boolean): GouramiRig {
  const f = new THREE.Group();

  const skinTex = paintCanvasTex(512, 256, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    if (isPink) {
      g.addColorStop(0.0, '#f38fa6');
      g.addColorStop(0.36, '#fab4c4');
      g.addColorStop(0.72, '#fdd5df');
      g.addColorStop(1.0, '#fff0f3');
    } else {
      g.addColorStop(0.0, '#f4b357');
      g.addColorStop(0.36, '#fbd383');
      g.addColorStop(0.72, '#fde8b4');
      g.addColorStop(1.0, '#fff8e2');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    // Delicate scalloped fish scales across flank
    paintScales(ctx, 512, 256, {
      xStart: 168,
      xEnd: 465,
      yStart: 22,
      yEnd: 234,
      stepX: 30,
      stepY: 24,
      strokeColor: isPink ? 'rgba(196,96,118,0.38)' : 'rgba(198,136,56,0.36)',
      highlightColor: 'rgba(255,255,255,0.68)',
      lineWidth: 2.0,
    });

    // Soft rosy cheek blush & pearlescent belly highlight
    paintMist(ctx, 118, 152, 42, isPink ? '#fb7185' : '#fb923c', 0.56);
    paintMist(ctx, 250, 96, 85, '#ffffff', 0.25);

    // Curved gill cover contour
    ctx.strokeStyle = isPink ? 'rgba(190,94,116,0.55)' : 'rgba(194,132,58,0.52)';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.arc(154, 134, 52, -0.78, 0.72);
    ctx.stroke();
  }, isPink ? 211 : 212);

  const bodyMat = makePaintedMat(skinTex, { roughness: 0.34, emissiveIntensity: 0.28 });
  const finTex = paintFinTex(
    isPink ? '#ee8ba3' : '#f2ae58',
    isPink ? '#fabec9' : '#fdd89b',
    isPink ? '#ffe8ee' : '#fff5de',
    10,
    'rgba(255,255,255,0.6)',
    isPink ? 'rgba(180,82,106,0.28)' : 'rgba(182,118,46,0.25)',
  );
  const finMat = makePaintedMat(finTex, {
    roughness: 0.35,
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
    emissiveIntensity: 0.28,
  });

  // Plump, tall gourami oval silhouette (nose at x = 0 facing right toward center kiss!)
  const stations: LoftStation[] = [
    { pos: [0.0, -0.004, 0], ry: 0.012, rz: 0.012 },
    { pos: [-0.032, -0.002, 0], ry: 0.046, rz: 0.034 },
    { pos: [-0.088, 0.002, 0], ry: 0.090, rz: 0.056 },
    { pos: [-0.158, 0.004, 0], ry: 0.112, rz: 0.064 },
    { pos: [-0.232, 0.002, 0], ry: 0.098, rz: 0.054 },
    { pos: [-0.288, 0.0, 0], ry: 0.056, rz: 0.030 },
    { pos: [-0.322, 0.0, 0], ry: 0.028, rz: 0.016 },
  ];
  f.add(new THREE.Mesh(buildLoftedCurveBody(stations, 28, 22, [0, 0, 1]), bodyMat));

  // Signature plump puckered kissing lips right at x = +0.010!
  const lipMat = makeSatinMat(isPink ? '#f47292' : '#f5a96b', { roughness: 0.22, emissiveIntensity: 0.22 });
  const upperLip = new THREE.Mesh(new THREE.SphereGeometry(0.020, 14, 10), lipMat);
  upperLip.scale.set(0.95, 0.72, 0.85);
  upperLip.position.set(0.010, 0.008, 0);
  const lowerLip = new THREE.Mesh(new THREE.SphereGeometry(0.019, 14, 10), lipMat);
  lowerLip.scale.set(0.95, 0.72, 0.85);
  lowerLip.position.set(0.009, -0.013, 0);
  f.add(upperLip, lowerLip);

  // Big sweet jewel eyes on both sides
  for (const sz of [-1, 1]) {
    const eye = buildJewelEyeMesh(0.025, isPink ? '#fbcfe8' : '#fde68a', '#4a232a');
    eye.position.set(-0.072, 0.018, sz * 0.044);
    eye.rotation.y = sz > 0 ? 0.3 : Math.PI - 0.3;
    f.add(eye);
  }

  // Long scalloped dorsal fin arching over the back
  const dorsalGeo = buildSurface(16, 8, (s, t) => {
    const x = -0.105 - s * 0.195;
    const baseY = 0.088 + Math.sin(s * Math.PI) * 0.024 - s * 0.036;
    const scallop = Math.sin(s * Math.PI * 10) ** 2 * 0.014;
    const h = (0.048 * Math.sin(Math.pow(s, 0.7) * Math.PI) + 0.014 + scallop) * t;
    return [x - t * 0.02, baseY + h, Math.sin(s * Math.PI * 2) * 0.008 * t, t, s];
  });
  f.add(new THREE.Mesh(dorsalGeo, finMat));

  // Scalloped ventral/anal fin + dainty symmetric pelvic fins on BOTH sides (z = ±0.012)
  const analGeo = buildSurface(12, 6, (s, t) => {
    const x = -0.165 - s * 0.135;
    const baseY = -0.084 + s * 0.042;
    const h = (0.038 * Math.sin(s * Math.PI) + 0.012) * t;
    return [x - t * 0.018, baseY - h, 0, t, s];
  });
  f.add(new THREE.Mesh(analGeo, finMat));

  for (const sz of [-1, 1] as const) {
    const pelvicGeo = buildRibbedFanGeo({
      length: 0.082,
      spreadAngle: 0.62,
      ribs: 6,
      cupZ: sz * 0.01,
    });
    const pelvic = new THREE.Mesh(pelvicGeo, finMat);
    pelvic.position.set(-0.125, -0.082, sz * 0.012);
    pelvic.rotation.set(sz * 0.08, 0, -Math.PI * 0.72);
    f.add(pelvic);
  }

  // Side pectoral fan fins (outward-cupped symmetrically on both +Z and -Z flanks)
  const pecGeo = buildRibbedFanGeo({ length: 0.088, spreadAngle: 0.86, ribs: 7, cupZ: 0.02 });
  const pec = new THREE.Mesh(pecGeo, finMat);
  pec.position.set(-0.132, -0.024, 0.056);
  pec.rotation.set(0.22, -0.35, Math.PI * 0.92);
  f.add(pec);
  const pecGeoB = buildRibbedFanGeo({ length: 0.088, spreadAngle: 0.86, ribs: 7, cupZ: -0.02 });
  const pecB = new THREE.Mesh(pecGeoB, finMat);
  pecB.position.set(-0.132, -0.024, -0.056);
  pecB.rotation.set(-0.22, 0.35, Math.PI * 0.92);
  f.add(pecB);

  // Forked ribbed fan tail
  const tailGeo = buildRibbedFanGeo({
    length: 0.128,
    spreadAngle: 1.18,
    baseHalfWidth: 0.16,
    ribs: 9,
    forkDepth: 0.24,
    cupZ: 0.018,
  });
  const tail = new THREE.Mesh(tailGeo, finMat);
  tail.position.set(-0.312, 0, 0);
  tail.rotation.z = Math.PI;
  f.add(tail);

  return { root: f, tail, pec, pecB, upperLip, lowerLip };
}

export function buildKissingGourami3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  const leftFish = buildGourami(true);
  leftFish.root.position.set(-0.022, -0.018, 0);
  const rightFish = buildGourami(false);
  rightFish.root.scale.x = -1; // mirror cleanly nose-to-nose!
  rightFish.root.position.set(0.022, -0.018, 0);
  group.add(leftFish.root, rightFish.root);

  // Glossy pearl-pink hearts floating joyfully above the kiss!
  const heartMat = makeSatinMat('#fda4af', {
    roughness: 0.16,
    metalness: 0.08,
    emissive: '#fb7185',
    emissiveIntensity: 0.42,
    transparent: true,
    opacity: 0.94,
  });
  const heart1 = new THREE.Mesh(buildPlumpHeartGeo(0.042, 0.014), heartMat);
  heart1.position.set(-0.018, 0.135, 0.025);
  heart1.rotation.z = 0.12;
  const heart2 = new THREE.Mesh(buildPlumpHeartGeo(0.032, 0.011), heartMat);
  heart2.position.set(0.042, 0.202, 0.018);
  heart2.rotation.z = -0.14;
  group.add(heart1, heart2);

  let kissPhase = 0;
  let finPhase = 0;
  let splashCooldown = 0;

  return {
    group,
    animate(dt) {
      kissPhase = (kissPhase + dt * 2.8) % TAU;
      finPhase = (finPhase + dt * 9.2) % TAU;
      const kiss = Math.pow(0.5 + 0.5 * Math.sin(kissPhase), 2.0);
      const sep = 0.018 + (1 - kiss) * 0.036;
      leftFish.root.position.x = -sep;
      rightFish.root.position.x = sep;
      leftFish.root.rotation.z = kiss * 0.05;
      rightFish.root.rotation.z = -kiss * 0.05;
      leftFish.tail.rotation.y = Math.sin(finPhase) * 0.24;
      rightFish.tail.rotation.y = -Math.sin(finPhase + 0.5) * 0.24;
      const leftPec = Math.sin(finPhase) * 0.22;
      const rightPec = Math.sin(finPhase + 0.5) * 0.22;
      leftFish.pec.rotation.y = -0.35 + leftPec;
      leftFish.pecB.rotation.y = 0.35 - leftPec;
      rightFish.pec.rotation.y = -0.35 + rightPec;
      rightFish.pecB.rotation.y = 0.35 - rightPec;
      heart1.position.y = 0.132 + kiss * 0.035;
      heart1.scale.setScalar(0.86 + kiss * 0.3);
      heart2.position.y = 0.198 + Math.sin(kissPhase + 0.8) * 0.028;
      heart2.scale.setScalar(0.8 + Math.max(0, Math.sin(kissPhase + 0.8)) * 0.28);
      splashCooldown = Math.max(0, splashCooldown - dt);
      let splashBurst = false;
      if (splashCooldown <= 0 && kiss > 0.92) {
        splashBurst = true;
        splashCooldown = 0.85;
      }
      return { splashBurst, splashColor: '#fbcfe8' };
    },
    animateAquarium(phase, bob, poke) {
      const kiss = 0.5 + 0.5 * Math.sin(bob * 2);
      const sep = 0.018 + (1 - kiss) * 0.032;
      leftFish.root.position.x = -sep;
      rightFish.root.position.x = sep;
      leftFish.tail.rotation.y = Math.sin(phase) * (0.24 + poke * 0.2);
      rightFish.tail.rotation.y = -Math.sin(phase + 0.4) * (0.24 + poke * 0.2);
      heart1.scale.setScalar(0.85 + kiss * 0.32 + poke * 0.22);
    },
  };
}

/**
 * Split-swimming Kissing Gourami pair for the Aquarium:
 * Pink & Golden gouramis cruise independently by default and periodically rendezvous
 * face-to-face (`partnerB` rotated by `Math.PI` in world — zero negative scale) to share
 * playful lip-tapping kisses under floating pearl-pink 3D hearts & rose-gold sparkles!
 */
export function buildKissingGouramiPair3D(): SplitPair3DInstance {
  const partnerA = new THREE.Group();
  const pink = buildGourami(true);
  pink.root.position.set(0.15, 0, 0);
  partnerA.add(pink.root);

  const partnerB = new THREE.Group();
  const gold = buildGourami(false);
  gold.root.position.set(0.15, 0, 0);
  partnerB.add(gold.root);

  // Kiss rendezvous VFX: 3 glossy pearl-pink 3D hearts + 2 tiny rose-gold sparkle diamonds
  const fx = new THREE.Group();
  const heartPrimaryMat = makeSatinMat('#fda4af', {
    roughness: 0.16,
    metalness: 0.08,
    emissive: '#fb7185',
    emissiveIntensity: 0.44,
    transparent: true,
    opacity: 0.94,
  });
  const heartPearlMat = makeSatinMat('#fbcfe8', {
    roughness: 0.15,
    metalness: 0.10,
    emissive: '#f472b6',
    emissiveIntensity: 0.42,
    transparent: true,
    opacity: 0.92,
  });
  const sparkleMat = makeSatinMat('#fde68a', {
    roughness: 0.14,
    metalness: 0.38,
    emissive: '#fda4af',
    emissiveIntensity: 0.62,
    transparent: true,
    opacity: 0.94,
  });

  type HeartSpec = {
    mesh: THREE.Mesh;
    baseX: number;
    baseY: number;
    baseRotZ: number;
    phaseOff: number;
  };
  const heartSpecs: HeartSpec[] = [
    {
      mesh: new THREE.Mesh(buildPlumpHeartGeo(0.042, 0.014), heartPrimaryMat),
      baseX: -0.022,
      baseY: 0.156,
      baseRotZ: 0.12,
      phaseOff: 0.0,
    },
    {
      mesh: new THREE.Mesh(buildPlumpHeartGeo(0.033, 0.011), heartPearlMat),
      baseX: 0.046,
      baseY: 0.228,
      baseRotZ: -0.14,
      phaseOff: 2.1,
    },
    {
      mesh: new THREE.Mesh(buildPlumpHeartGeo(0.024, 0.009), heartPrimaryMat),
      baseX: -0.008,
      baseY: 0.294,
      baseRotZ: 0.08,
      phaseOff: 4.2,
    },
  ];
  for (const h of heartSpecs) {
    h.mesh.position.set(h.baseX, h.baseY, h.phaseOff === 4.2 ? -0.010 : 0.020);
    h.mesh.rotation.z = h.baseRotZ;
    fx.add(h.mesh);
  }

  const sparkleGeo = new THREE.OctahedronGeometry(0.011, 0);
  const sparkles: Array<{ mesh: THREE.Mesh; baseX: number; baseY: number; baseZ: number; off: number }> = [
    { mesh: new THREE.Mesh(sparkleGeo, sparkleMat), baseX: -0.068, baseY: 0.214, baseZ: 0.020, off: 0.6 },
    { mesh: new THREE.Mesh(sparkleGeo, sparkleMat), baseX: 0.072, baseY: 0.276, baseZ: -0.014, off: 3.74 },
  ];
  for (const sp of sparkles) {
    sp.mesh.position.set(sp.baseX, sp.baseY, sp.baseZ);
    sp.mesh.scale.set(0.65, 1.35, 0.65);
    fx.add(sp.mesh);
  }
  fx.visible = false;

  const animatePair = (
    phase: number,
    bob: number,
    poke: number,
    interactAmt: number,
    night: number,
  ): void => {
    const ia = Number.isFinite(interactAmt) ? THREE.MathUtils.clamp(interactAmt, 0, 1) : 0;
    const pk = Number.isFinite(poke) ? Math.max(0, poke) : 0;
    const nt = Number.isFinite(night) ? THREE.MathUtils.clamp(night, 0, 1) : 0;

    // Tails & both left/right pectoral fins (strictly integer harmonics on phase!)
    const tailAmp = 0.24 + pk * 0.20 + ia * 0.06;
    pink.tail.rotation.y = Math.sin(phase) * tailAmp;
    gold.tail.rotation.y = Math.sin(phase + 0.7) * tailAmp;

    const pecAmp = 0.20 + pk * 0.14 + ia * 0.08;
    const pinkPec = Math.sin(phase + 0.35) * pecAmp;
    const goldPec = Math.sin(phase + 1.05) * pecAmp;
    pink.pec.rotation.y = -0.35 + pinkPec;
    pink.pecB.rotation.y = 0.35 - pinkPec;
    gold.pec.rotation.y = -0.35 + goldPec;
    gold.pecB.rotation.y = 0.35 - goldPec;

    // Playful lip-tap forward nudge & happy tilt during kiss rendezvous (bob * 3 integer harmonic!)
    const kissWave = 0.5 + 0.5 * Math.sin(bob * 3);
    const kissBop = kissWave * ia;
    const nudgeX = THREE.MathUtils.smoothstep(ia, 0.3, 0.6) * kissBop * 0.014;
    pink.root.position.x = 0.15 + nudgeX;
    gold.root.position.x = 0.15 + nudgeX;
    pink.root.rotation.z = kissBop * 0.06;
    gold.root.rotation.z = kissBop * 0.06;

    // Cute lip-pucker scale & forward purse when interactAmt > 0.3
    const puckerEnv = THREE.MathUtils.smoothstep(ia, 0.3, 0.85);
    const pucker = puckerEnv * (0.45 + 0.55 * kissWave);
    const lipSX = 0.95 + pucker * 0.30;
    const lipSY = 0.72 + pucker * 0.16;
    const lipSZ = 0.85 - pucker * 0.10;
    const lipFwd = pucker * 0.006;
    const lipPurse = pucker * 0.0015;
    for (const fish of [pink, gold]) {
      fish.upperLip.scale.set(lipSX, lipSY, lipSZ);
      fish.lowerLip.scale.set(lipSX, lipSY, lipSZ);
      fish.upperLip.position.set(0.010 + lipFwd, 0.008 - lipPurse, 0);
      fish.lowerLip.position.set(0.009 + lipFwd, -0.013 + lipPurse, 0);
    }

    // Floating glossy 3D hearts & rose-gold sparkles above the kiss
    fx.visible = ia > 0.03;
    if (fx.visible) {
      const fxEnv = THREE.MathUtils.smoothstep(ia, 0.03, 0.45);
      for (const h of heartSpecs) {
        const floatCycle = 0.5 + 0.5 * Math.sin(bob + h.phaseOff);
        const pulseCycle = 0.5 + 0.5 * Math.sin(bob * 2 + h.phaseOff);
        h.mesh.position.x = h.baseX + Math.sin(bob + h.phaseOff * 0.7) * 0.012;
        h.mesh.position.y = h.baseY + (floatCycle - 0.35) * 0.048;
        h.mesh.rotation.z = h.baseRotZ + Math.sin(bob + h.phaseOff) * 0.12;
        h.mesh.rotation.y = Math.sin(bob + h.phaseOff) * 0.28;
        const sc = Math.max(0.001, fxEnv * (0.76 + pulseCycle * 0.28 + pk * 0.18));
        h.mesh.scale.setScalar(sc);
      }

      for (const sp of sparkles) {
        const twinkle = 0.5 + 0.5 * Math.sin(bob * 2 + sp.off);
        sp.mesh.position.y = sp.baseY + Math.sin(bob + sp.off) * 0.024;
        sp.mesh.rotation.y = bob * 2 + sp.off;
        const sc = Math.max(0.001, fxEnv * (0.55 + twinkle * 0.55 + pk * 0.20));
        sp.mesh.scale.set(0.65 * sc, 1.35 * sc, 0.65 * sc);
      }

      heartPrimaryMat.emissiveIntensity = 0.44 + nt * 0.36 + pk * 0.22;
      heartPearlMat.emissiveIntensity = 0.42 + nt * 0.34 + pk * 0.20;
      sparkleMat.emissiveIntensity = 0.62 + nt * 0.48 + pk * 0.26;
      heartPrimaryMat.opacity = 0.94 * fxEnv;
      heartPearlMat.opacity = 0.92 * fxEnv;
      sparkleMat.opacity = 0.94 * fxEnv;
    }
  };

  animatePair(0, 0, 0, 0, 0);

  return {
    partnerA,
    partnerB,
    fx,
    interactHalfSep: 0.172,
    interactZBias: 0,
    animatePair,
  };
}

// =============================================================================
// 3. 🪼 星光双子水母 (Starlight Twin Jellies) — exact match to 03_twin_jellyfish.png
//    Translucent opalescent pastel-blue & sakura-pink scalloped starlight domes
//    with kawaii smiling faces, ruffled translucent ribbons & hand-holding tentacles!
// =============================================================================
export function buildTwinJellyfish3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  type JellyRig = {
    root: THREE.Group;
    bell: THREE.Mesh;
    innerCore: THREE.Mesh;
    innerCoreMat: THREE.MeshStandardMaterial;
    skirts: THREE.Group;
    ribbons: Array<{ pivot: THREE.Group; ang: number }>;
    tendrils: Array<{ pivot: THREE.Group; ang: number }>;
  };

  const buildJelly = (isBlue: boolean, scale: number): JellyRig => {
    const r = new THREE.Group();
    r.scale.setScalar(scale);

    const bellTex = paintCanvasTex(512, 256, (ctx, rand) => {
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      if (isBlue) {
        g.addColorStop(0.0, '#eff6ff');
        g.addColorStop(0.32, '#c8dafc');
        g.addColorStop(0.72, '#d9cdf9');
        g.addColorStop(1.0, '#b9c6f8');
      } else {
        g.addColorStop(0.0, '#fff7f8');
        g.addColorStop(0.34, '#fdd4de');
        g.addColorStop(0.74, '#f8bed0');
        g.addColorStop(1.0, '#e8a8c6');
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 512, 256);

      // Dreamy opalescent rainbow sheen patches
      paintMist(ctx, 130, 82, 110, isBlue ? '#a5f3fc' : '#fef08a', 0.36);
      paintMist(ctx, 360, 108, 120, isBlue ? '#f5d0fe' : '#fbcfe8', 0.42);
      // Soft glossy crown reflection
      paintMist(ctx, 180, 48, 72, '#ffffff', 0.58);

      // Twinkling starlight speckles + 4-point stars
      for (let i = 0; i < 42; i++) {
        const sx = rand() * 512;
        const sy = 24 + rand() * 190;
        const sr = 1.6 + rand() * 3.2;
        ctx.fillStyle = i % 3 === 0 ? '#fef9c3' : '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, TAU);
        ctx.fill();
      }
      for (let i = 0; i < 8; i++) {
        paintStar4(ctx, 40 + rand() * 432, 34 + rand() * 145, 9 + rand() * 10, i % 2 ? '#fef08a' : '#ffffff');
      }
    }, isBlue ? 301 : 302);

    const bellMat = makePaintedMat(bellTex, {
      roughness: 0.16,
      metalness: 0.04,
      emissiveIntensity: 0.42,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: true,
    });

    // Fluted scalloped translucent umbrella bell (10 soft rounded lobes around bottom rim!)
    const bellGeo = buildSurface(
      18,
      40,
      (s, t) => {
        const a = t * TAU;
        const theta = s * Math.PI * 0.58; // 0 = apex, 0.58*pi = tucked scalloped rim
        const flute = Math.sin(s * Math.PI) ** 1.4 * Math.cos(a * 10) * 0.008;
        const rRad = (0.142 * Math.sin(theta) + flute) * (1 + 0.08 * Math.pow(s, 3));
        const y = 0.118 * Math.cos(theta) + (s > 0.72 ? Math.cos(a * 10) * 0.007 * (s - 0.72) * 3.5 : 0);
        return [rRad * Math.cos(a), y, rRad * Math.sin(a), t, s];
      },
      true,
    );
    const bell = new THREE.Mesh(bellGeo, bellMat);
    r.add(bell);

    // Warm inner glowing core halo inside translucent dome
    const innerCoreMat = makeSatinMat(isBlue ? '#e0e7ff' : '#ffe4e6', {
      emissive: isBlue ? '#93c5fd' : '#f9a8d4',
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const innerCore = new THREE.Mesh(new THREE.SphereGeometry(0.082, 16, 12), innerCoreMat);
    innerCore.position.y = 0.022;
    r.add(innerCore);

    // Kawaii chibi smiling face right on front (+Z) of the translucent dome!
    const faceGroup = new THREE.Group();
    faceGroup.position.set(0, 0.022, 0.136);
    for (const sx of [-1, 1]) {
      const eye = buildJewelEyeMesh(0.0175, isBlue ? '#c4b5fd' : '#fda4af', '#352236');
      eye.position.set(sx * 0.044, 0.008, -0.005);
      eye.rotation.y = sx * 0.28;
      faceGroup.add(eye);
      // Soft rosy blush cheek
      const cheek = new THREE.Mesh(
        new THREE.SphereGeometry(0.015, 10, 8),
        makeSatinMat('#fb7185', { emissive: '#fda4af', emissiveIntensity: 0.42, transparent: true, opacity: 0.52 }),
      );
      cheek.scale.set(1.25, 0.65, 0.35);
      cheek.position.set(sx * 0.066, -0.012, -0.014);
      faceGroup.add(cheek);
    }
    // Tiny sweet curved smile `◡`
    const smile = new THREE.Mesh(
      buildTaperedSweep([
        [-0.016, -0.005, 0.004, 0.0034],
        [0, -0.016, 0.007, 0.0038],
        [0.016, -0.005, 0.004, 0.0034],
      ]),
      makeSatinMat('#4a2c44', { roughness: 0.3 }),
    );
    faceGroup.add(smile);
    bell.add(faceGroup);

    // Translucent ruffled ribbon oral arms + slender wavy outer tentacles!
    const skirts = new THREE.Group();
    const ribbonTex = paintFinTex(
      isBlue ? '#c4d2fb' : '#fbc5d5',
      isBlue ? '#ddd0fb' : '#fde0e4',
      isBlue ? '#f5f3ff' : '#fff5f7',
      7,
      'rgba(255,255,255,0.55)',
      isBlue ? 'rgba(130,120,210,0.22)' : 'rgba(215,120,150,0.22)',
    );
    const ribbonMat = makePaintedMat(ribbonTex, {
      roughness: 0.25,
      emissiveIntensity: 0.36,
      transparent: true,
      opacity: 0.84,
      side: THREE.DoubleSide,
    });
    const tendrilMat = makeSatinMat(isBlue ? '#c4b5fd' : '#fbcfe8', {
      emissive: isBlue ? '#a5b4fc' : '#f9a8d4',
      emissiveIntensity: 0.34,
      transparent: true,
      opacity: 0.86,
    });

    // 4 individually pivoted flowing ruffled ribbon skirts (phase-lagged underwater trailing!)
    const ribbons: Array<{ pivot: THREE.Group; ang: number }> = [];
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * TAU + 0.35;
      const ox = Math.cos(ang) * 0.042;
      const oz = Math.sin(ang) * 0.036;
      const len = 0.24 + (i % 2) * 0.05;
      const pivot = new THREE.Group();
      pivot.position.set(ox, -0.012, oz);
      const ribGeo = buildSurface(18, 6, (s, t) => {
        const u = t * 2 - 1;
        const y = -s * len;
        const sway = Math.sin(s * 5.2 + i * 1.4) * 0.032 * s;
        const ruffle = Math.sin(s * 14 + i) * 0.015 * Math.abs(u) * (1 - s * 0.3);
        const halfW = 0.026 * (1 - s * 0.62);
        return [sway + u * halfW, y, ruffle, t, s];
      });
      pivot.add(new THREE.Mesh(ribGeo, ribbonMat));
      skirts.add(pivot);
      ribbons.push({ pivot, ang });
    }

    // 6 individually pivoted graceful thin outer filament tentacles
    const tendrils: Array<{ pivot: THREE.Group; ang: number }> = [];
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * TAU;
      const rx = Math.cos(ang) * 0.105;
      const rz = Math.sin(ang) * 0.092;
      const swayDir = rx >= 0 ? 1 : -1;
      const pivot = new THREE.Group();
      pivot.position.set(rx, -0.014, rz);
      const tendril = new THREE.Mesh(
        buildTaperedSweep([
          [0, 0, 0, 0.0055],
          [swayDir * 0.024, -0.086, 0.012, 0.0042],
          [-swayDir * 0.012, -0.176, -0.01, 0.003],
          [swayDir * 0.016, -0.256, 0, 0.0012],
        ]),
        tendrilMat,
      );
      pivot.add(tendril);
      skirts.add(pivot);
      tendrils.push({ pivot, ang });
    }

    r.add(skirts);
    return { root: r, bell, innerCore, innerCoreMat, skirts, ribbons, tendrils };
  };

  const blueJ = buildJelly(true, 1.02);
  blueJ.root.position.set(-0.125, 0.052, 0.012);
  blueJ.root.rotation.z = 0.14;
  const pinkJ = buildJelly(false, 0.90);
  pinkJ.root.position.set(0.122, -0.008, 0.018);
  pinkJ.root.rotation.z = -0.12;
  group.add(blueJ.root, pinkJ.root);

  // Gracefully intertwined hand-holding glowing pastel ribbons between both jellyfish!
  const linkMat = makeSatinMat('#f5d0fe', {
    emissive: '#f9a8d4',
    emissiveIntensity: 0.48,
    transparent: true,
    opacity: 0.88,
  });
  const linkRibbon = new THREE.Mesh(
    buildTaperedSweep([
      [-0.075, -0.01, 0.025, 0.007],
      [-0.02, -0.082, 0.036, 0.0065],
      [0.03, -0.095, 0.036, 0.0065],
      [0.088, -0.055, 0.028, 0.007],
    ]),
    linkMat,
  );
  group.add(linkRibbon);

  // Shared realistic asymmetric jellyfish jet-propulsion + phase-lagged tentacle ballet
  const driveSingleJelly = (
    j: JellyRig,
    t: number,
    baseX: number,
    baseY: number,
    baseRoll: number,
    sideSign: -1 | 1,
    poke: number,
    night: number,
  ): number => {
    // Asymmetric jet pulse: brisk umbrella contraction -> upward propulsion surge -> graceful relaxed bloom & slow drift down
    const contract = Math.pow(0.5 + 0.5 * Math.sin(t), 1.65); // 1 = contracted jet, 0 = relaxed wide bloom
    const bellPulse = contract * 2 - 1; // [-1 (wide relaxed), +1 (tall contracted)]
    const surge = Math.sin(t - 0.85) + 0.22 * Math.sin(2 * t - 1.5); // lags contraction so rise follows jet thrust!
    const pokeAmp = 1 + poke * 0.55;

    // Volume-preserving dome squeeze & expand
    const xzScale = 1 - bellPulse * (0.115 + poke * 0.045);
    const yScale = 1 + bellPulse * (0.135 + poke * 0.05);
    j.bell.scale.set(xzScale, yScale, xzScale);
    j.innerCore.scale.set(
      1 - bellPulse * 0.08,
      1 + bellPulse * 0.14,
      1 - bellPulse * 0.08,
    );
    j.innerCoreMat.emissiveIntensity = 0.48 + contract * 0.34 + night * 0.35 + poke * 0.45;

    // Graceful duet vertical surge & subtle side-to-side breath
    const dy = surge * (0.036 + poke * 0.022);
    j.root.position.y = baseY + dy;
    j.root.position.x = baseX + sideSign * (Math.sin(t - 0.4) * 0.012);
    j.root.rotation.z = baseRoll + Math.sin(t - 0.65) * 0.09 * pokeAmp;
    j.root.rotation.x = Math.cos(t - 0.5) * 0.065 * pokeAmp;

    // Overall skirt follows rim expansion & trails vertically behind surge
    const lagBell = Math.pow(0.5 + 0.5 * Math.sin(t - 0.55), 1.45) * 2 - 1;
    j.skirts.position.y = -lagBell * 0.012;
    j.skirts.scale.set(1 - lagBell * 0.10, 1 + lagBell * 0.09, 1 - lagBell * 0.10);

    // Per-ribbon flowing wave (strictly integer harmonics of `t` for seamless TAU wrap!)
    j.ribbons.forEach(({ pivot, ang }, i) => {
      const lag = t - 0.65 - i * 0.38;
      const flare = (1 - contract) * 0.14; // fans out gently during relaxation, tucks sleekly during jet!
      const waveZ = Math.sin(lag) * (0.16 + poke * 0.14) + Math.sin(lag * 2 + i) * 0.055;
      const waveX = Math.cos(lag + i * 1.1) * (0.12 + poke * 0.10);
      pivot.rotation.z = -Math.cos(ang) * flare + waveZ;
      pivot.rotation.x = Math.sin(ang) * flare + waveX;
      pivot.scale.y = 1 + Math.sin(lag + 0.5) * 0.075;
    });

    // Per-tendril fine outer silk filaments with deeper trail lag
    j.tendrils.forEach(({ pivot, ang }, i) => {
      const lag = t - 0.92 - i * 0.32;
      const bloomOut = (1 - contract) * 0.24;
      pivot.rotation.z = -Math.cos(ang) * bloomOut + Math.sin(lag) * (0.20 + poke * 0.16);
      pivot.rotation.x = Math.sin(ang) * bloomOut + Math.cos(lag + i * 0.9) * (0.16 + poke * 0.12);
      pivot.scale.y = 1 + lagBell * 0.08 + Math.sin(lag) * 0.04;
    });
    return dy;
  };

  let pulsePhase = 0;
  return {
    group,
    animate(dt) {
      pulsePhase = (pulsePhase + dt * 2.55) % TAU;
      const dyBlue = driveSingleJelly(blueJ, pulsePhase, -0.125, 0.052, 0.14, -1, 0, 0);
      const dyPink = driveSingleJelly(pinkJ, pulsePhase + 0.95, 0.122, -0.008, -0.12, 1, 0, 0);
      linkRibbon.position.y = (dyBlue + dyPink) * 0.5;
      linkRibbon.rotation.z = (dyPink - dyBlue) * 2.4;
      linkRibbon.scale.setScalar(1 + Math.sin(pulsePhase + 0.45) * 0.05);
      return { splashBurst: false, splashColor: '#e9d5ff' };
    },
    animateAquarium(_phase, bob, poke, night) {
      // Integer harmonic `bob * 2` (~2.65 rad/s, 1 dreamy pulse per ~2.4s) — zero snap when `bob` wraps modulo TAU!
      const t = bob * 2;
      const dyBlue = driveSingleJelly(blueJ, t, -0.125, 0.052, 0.14, -1, poke, night);
      const dyPink = driveSingleJelly(pinkJ, t + 0.95, 0.122, -0.008, -0.12, 1, poke, night);
      linkRibbon.position.y = (dyBlue + dyPink) * 0.5;
      linkRibbon.rotation.z = (dyPink - dyBlue) * 2.5;
      linkRibbon.scale.set(
        1 + Math.sin(t + 0.45) * 0.045,
        1 + Math.cos(t + 0.45) * 0.06,
        1,
      );
      linkMat.emissiveIntensity = 0.44 + night * 0.36 + poke * 0.45 + 0.14 * Math.sin(t * 2);
    },
  };
}

// =============================================================================
// 4. 🫧 呆萌大翻车鱼 (Derpy Giant Sunfish) — exact match to 04_sunfish.png
//    Chubby watercolor silver-blue Mola mola with dappled seafoam coat, cute
//    puckered "O" mouth, dewy glossy eye + rosy cheek, tall dorsal/anal fins &
//    scalloped ruffled clavus tail frill!
// =============================================================================
export function buildSunfish3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  const skinTex = paintCanvasTex(512, 512, (ctx, rand) => {
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0.0, '#789bb4');
    g.addColorStop(0.28, '#a6c4d6');
    g.addColorStop(0.56, '#d3e5ee');
    g.addColorStop(0.82, '#f4f7f5');
    g.addColorStop(1.0, '#eae7dc');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);

    // Authentic watercolor seafoam-slate cloud mottling across back & flanks
    for (let i = 0; i < 68; i++) {
      const x = 110 + rand() * 380;
      const y = 30 + rand() * 340;
      const r = 16 + rand() * 44;
      paintMist(ctx, x, y, r, i % 3 === 0 ? '#7fa5bd' : i % 3 === 1 ? '#b2d0de' : '#64859d', 0.24);
    }
    // Bright specular watercolor highlight along dorsal crown
    paintMist(ctx, 185, 110, 72, '#ffffff', 0.42);
    // Airbrushed rosy cheek right under the eye!
    paintMist(ctx, 138, 290, 44, '#fda4af', 0.65);
    // Delicate curved gill crease
    ctx.strokeStyle = 'rgba(84,112,130,0.46)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(178, 268, 66, 0.35, 1.38);
    ctx.stroke();
  }, 401);

  const bodyMat = makePaintedMat(skinTex, { roughness: 0.36, emissiveIntensity: 0.28 });
  const finTex = paintFinTex('#83a4ba', '#b7d0de', '#e8f1f6', 10, 'rgba(255,255,255,0.42)', 'rgba(65,90,110,0.28)');
  const finMat = makePaintedMat(finTex, { roughness: 0.36, side: THREE.DoubleSide, emissiveIntensity: 0.26 });

  // Sculpted flat-oval chubby Mola mola body (nose at -X, tall oval in XY, chubby lenticular in Z)
  // Note: negate angle (-t * TAU) so outward normals face +Z cleanly toward camera!
  const bodyGeo = buildSurface(
    24,
    28,
    (s, t) => {
      const u = s * 2 - 1; // -1..1
      const profileH = Math.sqrt(Math.max(0.002, 1 - u * u)) * (0.188 + 0.016 * Math.sin(s * Math.PI));
      const profileW = Math.sqrt(Math.max(0.002, 1 - u * u)) * (0.095 * (1 - 0.22 * s));
      const a = -t * TAU;
      const x = u * 0.215;
      const y = Math.cos(a) * profileH;
      const z = Math.sin(a) * profileW;
      return [x, y, z, s, 0.5 - 0.5 * Math.cos(a)];
    },
    true,
  );
  group.add(new THREE.Mesh(bodyGeo, bodyMat));

  // Adorable protruding puckered "O" fish mouth on left snout (-X)!
  const lipMat = makeSatinMat('#f4dcd8', { roughness: 0.3 });
  const lipRing = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0095, 10, 20), lipMat);
  lipRing.position.set(-0.216, -0.018, 0);
  lipRing.rotation.y = Math.PI * 0.5;
  lipRing.scale.set(0.85, 1.15, 1.0);
  const mouthIn = new THREE.Mesh(new THREE.SphereGeometry(0.017, 10, 8), makeSatinMat('#8f4a50', { roughness: 0.5 }));
  mouthIn.position.set(-0.210, -0.018, 0);
  group.add(lipRing, mouthIn);

  // Dewy glossy eyes with cute outer lashes on both sides
  for (const sz of [-1, 1]) {
    const eye = buildJewelEyeMesh(0.031, '#bae6fd', '#3a4b5c');
    eye.position.set(-0.118, 0.032, sz * 0.072);
    eye.rotation.y = sz > 0 ? -0.35 : Math.PI + 0.35;
    group.add(eye);
  }

  // Tall sculpted Mola mola dorsal fin & ventral anal fin
  const buildTallFin = (signY: 1 | -1): THREE.Mesh => {
    const g = buildSurface(12, 12, (s, t) => {
      // s = 0 (base) .. 1 (rounded tip), t = 0 (leading) .. 1 (trailing)
      const chord = (1 - Math.pow(s, 1.35)) * 0.105 + 0.014;
      const sweepX = 0.055 + s * 0.068 + (t - 0.42) * chord;
      const y = signY * (0.145 + s * 0.148);
      const thick = Math.sin(t * Math.PI) * (1 - s * 0.72) * 0.014;
      return [sweepX, y, thick * (t > 0.5 ? 1 : -1) * 0.35, s, t];
    });
    return new THREE.Mesh(g, finMat);
  };
  const dorsalFin = buildTallFin(1);
  const analFin = buildTallFin(-1);
  group.add(dorsalFin, analFin);

  // Signature scalloped ruffled clavus tail frill wrapping the rear edge (+X)!
  const clavusGeo = buildSurface(8, 36, (s, t) => {
    const ang = (t - 0.5) * 1.95; // -0.97..+0.97 rad around rear arc
    const ruffle = Math.sin(t * Math.PI * 7) ** 2 * 0.022 * s;
    const waveZ = Math.sin(t * Math.PI * 5) * 0.016 * s;
    const rx = 0.188 + s * (0.058 + ruffle);
    const ry = 0.172 + s * (0.044 + ruffle);
    return [Math.cos(ang) * rx, Math.sin(ang) * ry, waveZ, s, t];
  });
  const clavus = new THREE.Mesh(clavusGeo, finMat);
  group.add(clavus);

  // Cute tiny fluttering pectoral fan fins
  const pecGeo = buildRibbedFanGeo({ length: 0.088, spreadAngle: 0.92, ribs: 7, cupZ: 0.018 });
  const pecL = new THREE.Mesh(pecGeo, finMat);
  pecL.position.set(-0.048, -0.015, 0.086);
  pecL.rotation.set(0.25, -0.22, 0.18);
  const pecR = new THREE.Mesh(pecGeo, finMat);
  pecR.position.set(-0.048, -0.015, -0.086);
  pecR.rotation.set(-0.25, 0.22, 0.18);
  group.add(pecL, pecR);

  let flapPhase = 0;
  let splashCooldown = 0;

  return {
    group,
    animate(dt) {
      flapPhase = (flapPhase + dt * 4.2) % TAU;
      dorsalFin.rotation.x = Math.sin(flapPhase) * 0.26;
      analFin.rotation.x = -Math.sin(flapPhase) * 0.26;
      pecL.rotation.y = -0.22 + Math.sin(flapPhase * 1.6) * 0.34;
      pecR.rotation.y = 0.22 - Math.sin(flapPhase * 1.6) * 0.34;
      clavus.rotation.y = Math.sin(flapPhase + 0.5) * 0.14;
      group.rotation.z = Math.sin(flapPhase * 0.5) * 0.06;
      splashCooldown = Math.max(0, splashCooldown - dt);
      let splashBurst = false;
      if (splashCooldown <= 0 && Math.sin(flapPhase) > 0.94) {
        splashBurst = true;
        splashCooldown = 0.72;
      }
      return { splashBurst, splashColor: '#e0f2fe' };
    },
    animateAquarium(phase, bob, poke) {
      dorsalFin.rotation.x = Math.sin(phase) * (0.28 + poke * 0.22);
      analFin.rotation.x = -Math.sin(phase) * (0.28 + poke * 0.22);
      pecL.rotation.y = -0.22 + Math.sin(phase * 1.5) * 0.32;
      pecR.rotation.y = 0.22 - Math.sin(phase * 1.5) * 0.32;
      group.rotation.z = Math.sin(bob) * 0.06;
    },
  };
}

// =============================================================================
// 5. 🍱 双猫双拼寿司船 (Twin-Cat Sushi Boat) — exact match to 05_sushi_boat.png
//    Planked Japanese wooden geta-boat with bamboo banner, shiso leaves,
//    marbled salmon nigiri, layered tamago, crispy shrimp tempura, AND adorable
//    black-cat & orange-tabby-cat rice balls!
// =============================================================================
export function buildSushiBoat3D(): CoopCatch3DInstance {
  const group = new THREE.Group();
  const boat = new THREE.Group();
  group.add(boat);

  // Hand-painted cedar wood-grain texture
  const woodTex = paintCanvasTex(256, 256, (ctx, rand) => {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, '#e3ba82');
    g.addColorStop(0.5, '#d4a367');
    g.addColorStop(1, '#ba864b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 34; i++) {
      const y = i * 7.6;
      ctx.strokeStyle = i % 3 === 0 ? 'rgba(130,78,34,0.28)' : 'rgba(255,236,202,0.24)';
      ctx.lineWidth = 1.4 + rand() * 1.6;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(85, y + Math.sin(i) * 6, 170, y - Math.cos(i) * 5, 256, y);
      ctx.stroke();
    }
    // Subtle plank seam lines
    ctx.strokeStyle = 'rgba(110,64,28,0.42)';
    ctx.lineWidth = 2.4;
    for (const py of [64, 128, 192]) {
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(256, py);
      ctx.stroke();
    }
  }, 501);
  const woodMat = makePaintedMat(woodTex, { roughness: 0.52, emissiveIntensity: 0.24 });
  const rimMat = makePaintedMat(woodTex, { roughness: 0.46, emissiveIntensity: 0.16 });

  // Sculpted authentic Japanese curved wooden sushi boat hull (pointed upturned bow at -X, stern deck at +X)
  const hullGeo = buildSurface(22, 16, (s, t) => {
    // s = 0 (bow) .. 1 (stern), t = 0 (back rim) .. 0.5 (keel) .. 1 (front rim)
    const x = -0.28 + s * 0.56;
    const hw = Math.sin(Math.pow(s, 0.72) * Math.PI * 0.92) * 0.145 + 0.024 * s;
    const u = t * 2 - 1; // -1..1
    const absU = Math.abs(u);
    const sheer = 0.022 + Math.pow(Math.max(0, 0.35 - s) / 0.35, 1.8) * 0.068 + Math.pow(Math.max(0, s - 0.72) / 0.28, 1.6) * 0.032;
    const keel = -0.072 + Math.pow(Math.max(0, 0.42 - s) / 0.42, 1.9) * 0.095 + Math.pow(Math.max(0, s - 0.75) / 0.25, 1.8) * 0.042;
    const y = keel + (sheer - keel) * Math.pow(absU, 1.35);
    const z = Math.sign(u) * Math.pow(absU, 0.72) * hw;
    return [x, y, z, s, t];
  });
  const hull = new THREE.Mesh(hullGeo, woodMat);
  hull.material.side = THREE.DoubleSide;
  boat.add(hull);

  // Wooden deck floor + bow cross-beams + stern wooden rail + bamboo mast & cloth flag
  const deckGeo = buildSurface(16, 8, (s, t) => {
    const x = -0.22 + s * 0.46;
    const hw = Math.sin(Math.pow(s, 0.75) * Math.PI * 0.92) * 0.128 + 0.018 * s;
    const z = (t * 2 - 1) * hw;
    return [x, 0.004, z, s, t];
  });
  boat.add(new THREE.Mesh(deckGeo, woodMat));

  // Gunwale rails wrapping both sides
  for (const sz of [-1, 1]) {
    const pts: Pt3[] = [];
    for (let i = 0; i <= 10; i++) {
      const s = i / 10;
      const x = -0.28 + s * 0.56;
      const hw = Math.sin(Math.pow(s, 0.72) * Math.PI * 0.92) * 0.145 + 0.024 * s;
      const sheer = 0.022 + Math.pow(Math.max(0, 0.35 - s) / 0.35, 1.8) * 0.068 + Math.pow(Math.max(0, s - 0.72) / 0.28, 1.6) * 0.032;
      pts.push([x, sheer, sz * hw]);
    }
    boat.add(new THREE.Mesh(buildTaperedSweep(pts.map(([x, y, z]) => [x, y, z, 0.011])), rimMat));
  }
  // Stern raised wooden rail & bamboo flag mast
  const sternRail = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.018, 0.16), rimMat);
  sternRail.position.set(0.24, 0.092, 0);
  boat.add(sternRail);
  for (const sz of [-0.062, 0.062]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.009, 0.065, 8), rimMat);
    post.position.set(0.24, 0.056, sz);
    boat.add(post);
  }
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.0085, 0.19, 8), rimMat);
  mast.position.set(0.20, 0.12, -0.048);
  const crossBar = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.078, 6), rimMat);
  crossBar.rotation.x = Math.PI * 0.5;
  crossBar.position.set(0.20, 0.195, -0.048);
  const flagTex = paintCanvasTex(64, 96, (ctx) => {
    ctx.fillStyle = '#f8e9c8';
    ctx.fillRect(0, 0, 64, 96);
    paintMist(ctx, 32, 48, 36, '#d9b982', 0.3);
    ctx.strokeStyle = '#9c6e3c';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 56, 88);
  });
  const flag = new THREE.Mesh(
    new THREE.PlaneGeometry(0.056, 0.088),
    makePaintedMat(flagTex, { side: THREE.DoubleSide, roughness: 0.72, emissiveIntensity: 0.25 }),
  );
  flag.position.set(0.20, 0.145, -0.025);
  flag.rotation.y = 0.55;
  boat.add(mast, crossBar, flag);

  // Fresh green serrated shiso leaves
  const leafTex = paintCanvasTex(128, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 128, 128);
    g.addColorStop(0, '#4ca64c');
    g.addColorStop(1, '#2f7a38');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(204,242,162,0.52)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(64, 120);
    ctx.lineTo(64, 10);
    for (let i = 0; i < 4; i++) {
      ctx.moveTo(64, 98 - i * 22);
      ctx.lineTo(22, 74 - i * 20);
      ctx.moveTo(64, 98 - i * 22);
      ctx.lineTo(106, 74 - i * 20);
    }
    ctx.stroke();
  });
  const leafMat = makePaintedMat(leafTex, { side: THREE.DoubleSide, roughness: 0.5, emissiveIntensity: 0.22 });
  const leafGeo = buildSurface(10, 8, (s, t) => {
    const u = t * 2 - 1;
    const serrate = 1 + 0.14 * Math.sin(s * Math.PI * 7);
    const w = Math.sin(s * Math.PI) * 0.055 * serrate;
    return [u * w, s * 0.095, -Math.sin(s * Math.PI) * 0.012, t, s];
  });
  for (const [lx, ly, lz, ry, rx] of [
    [-0.12, 0.02, -0.075, 0.25, -0.45],
    [0.04, 0.02, -0.088, -0.15, -0.52],
    [0.14, 0.02, 0.055, -2.4, -0.55],
  ] as const) {
    const lf = new THREE.Mesh(leafGeo, leafMat);
    lf.position.set(lx, ly, lz);
    lf.rotation.set(rx, ry, 0);
    boat.add(lf);
  }

  // Marbled glossy salmon nigiri (×2)
  const salmonTex = paintCanvasTex(128, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 128, 128);
    g.addColorStop(0, '#ff8754');
    g.addColorStop(0.55, '#f9673c');
    g.addColorStop(1, '#e6522e');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(255,244,235,0.78)';
    ctx.lineWidth = 7;
    for (let i = -1; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 26, 0);
      ctx.quadraticCurveTo(i * 26 + 14, 64, i * 26 - 6, 128);
      ctx.stroke();
    }
  });
  const salmonMat = makePaintedMat(salmonTex, { roughness: 0.18, emissiveIntensity: 0.24 });
  const riceMat = makeSatinMat('#fffdf8', { roughness: 0.56, emissiveIntensity: 0.24 });
  for (const [nx, nz, rotY] of [
    [-0.105, -0.015, 0.15],
    [-0.085, 0.058, -0.12],
  ] as const) {
    const nigiri = new THREE.Group();
    const rice = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 10), riceMat);
    rice.scale.set(1.5, 0.72, 0.92);
    const slice = new THREE.Mesh(new THREE.SphereGeometry(0.036, 16, 10, 0, TAU, 0, Math.PI * 0.55), salmonMat);
    slice.scale.set(1.62, 0.78, 0.98);
    slice.position.y = 0.008;
    nigiri.add(rice, slice);
    nigiri.position.set(nx, 0.032, nz);
    nigiri.rotation.y = rotY;
    boat.add(nigiri);
  }

  // Layered golden tamago omelette (×2)
  const tamagoTex = paintCanvasTex(128, 128, (ctx) => {
    ctx.fillStyle = '#fde068';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(196,132,36,0.45)';
    ctx.lineWidth = 4;
    for (let y = 18; y < 120; y += 20) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(128, y);
      ctx.stroke();
    }
    paintMist(ctx, 64, 34, 48, '#d97706', 0.24);
  });
  const tamagoMat = makePaintedMat(tamagoTex, { roughness: 0.42, emissiveIntensity: 0.26 });
  for (let i = 0; i < 2; i++) {
    const tam = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.036, 0.042), tamagoMat);
    tam.position.set(-0.018 + i * 0.022, 0.034 + i * 0.006, -0.048 + i * 0.036);
    tam.rotation.y = 0.42;
    boat.add(tam);
  }

  // Crispy golden shrimp tempura (×2) with coral-red prawn tails!
  const tempuraMat = makeSatinMat('#f4be62', { roughness: 0.72, emissiveIntensity: 0.22 });
  const tailMat = makeSatinMat('#f26a4b', { roughness: 0.34, emissiveIntensity: 0.24 });
  for (let i = 0; i < 2; i++) {
    const tmp = new THREE.Group();
    const body = new THREE.Mesh(
      buildTaperedSweep([
        [0, 0, 0, 0.018],
        [0.035, 0.012, -0.012, 0.022],
        [0.072, 0.034, -0.024, 0.016],
        [0.096, 0.056, -0.032, 0.010],
      ]),
      tempuraMat,
    );
    const tail = new THREE.Mesh(buildRibbedFanGeo({ length: 0.044, spreadAngle: 0.9, ribs: 5, forkDepth: 0.28 }), tailMat);
    tail.position.set(0.095, 0.056, -0.032);
    tail.rotation.z = 0.85;
    tmp.add(body, tail);
    tmp.position.set(0.025 + i * 0.038, 0.028, -0.046 + i * 0.022);
    boat.add(tmp);
  }

  // Adorable Black-Cat Onigiri (wrapped in nori with smiling ^ ^ eyes!)
  const blackCatFaceTex = paintCanvasTex(128, 128, (ctx) => {
    ctx.fillStyle = '#23282e';
    ctx.fillRect(0, 0, 128, 128);
    // White rice cheeks peeking at bottom sides
    ctx.fillStyle = '#fffdf8';
    ctx.beginPath();
    ctx.arc(16, 98, 28, 0, TAU);
    ctx.arc(112, 98, 28, 0, TAU);
    ctx.fill();
    // Happy white ^ ^ eyes & cute w smile + whiskers
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    for (const cx of [44, 84]) {
      ctx.beginPath();
      ctx.arc(cx, 66, 11, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(57, 78, 7, 0.15, Math.PI - 0.15);
    ctx.arc(71, 78, 7, 0.15, Math.PI - 0.15);
    ctx.stroke();
    ctx.lineWidth = 3;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(64 + s * 28, 74);
      ctx.lineTo(64 + s * 46, 70);
      ctx.moveTo(64 + s * 28, 84);
      ctx.lineTo(64 + s * 46, 86);
      ctx.stroke();
    }
  });
  const blackOni = new THREE.Group();
  const blackHead = new THREE.Mesh(
    new THREE.SphereGeometry(0.044, 18, 14),
    makePaintedMat(blackCatFaceTex, { roughness: 0.52, emissiveIntensity: 0.25 }),
  );
  blackHead.scale.set(1.12, 0.94, 0.92);
  blackHead.rotation.set(-0.34, -Math.PI * 0.5, 0);
  blackOni.add(blackHead);
  const noriMat = makeSatinMat('#23282e', { roughness: 0.58 });
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.017, 0.032, 8), noriMat);
    ear.position.set(sx * 0.026, 0.038, 0.004);
    ear.rotation.z = -sx * 0.26;
    blackOni.add(ear);
  }
  blackOni.position.set(0.045, 0.044, 0.056);
  blackOni.rotation.y = -0.25;
  boat.add(blackOni);

  // Adorable Orange-Tabby-Cat Rice Ball!
  const tabbyFaceTex = paintCanvasTex(128, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0.0, '#f3a148');
    g.addColorStop(0.52, '#fbd29d');
    g.addColorStop(0.68, '#fffcf5');
    g.addColorStop(1.0, '#fffdf8');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    // Cute orange tabby forehead stripes
    ctx.strokeStyle = '#d97724';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    for (const [x1, y1, x2, y2] of [
      [64, 18, 64, 42],
      [48, 22, 52, 42],
      [80, 22, 76, 42],
    ]) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    paintMist(ctx, 36, 78, 18, '#fb7185', 0.55);
    paintMist(ctx, 92, 78, 18, '#fb7185', 0.55);
    // Glossy eyes & tiny cat smile
    for (const cx of [44, 84]) {
      ctx.fillStyle = '#241a16';
      ctx.beginPath();
      ctx.arc(cx, 66, 7.5, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx - 2.2, 63.5, 2.5, 0, TAU);
      ctx.fill();
    }
    ctx.strokeStyle = '#5c3322';
    ctx.lineWidth = 3.6;
    ctx.beginPath();
    ctx.arc(58, 78, 6, 0.2, Math.PI - 0.1);
    ctx.arc(70, 78, 6, 0.1, Math.PI - 0.2);
    ctx.stroke();
  });
  const tabbyOni = new THREE.Group();
  const tabbyHead = new THREE.Mesh(
    new THREE.SphereGeometry(0.044, 18, 14),
    makePaintedMat(tabbyFaceTex, { roughness: 0.48, emissiveIntensity: 0.28 }),
  );
  tabbyHead.scale.set(1.12, 0.94, 0.92);
  tabbyHead.rotation.set(-0.34, -Math.PI * 0.5, 0);
  tabbyOni.add(tabbyHead);
  const tabbyEarMat = makeSatinMat('#f39c44', { roughness: 0.46 });
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.017, 0.032, 8), tabbyEarMat);
    ear.position.set(sx * 0.026, 0.038, 0.004);
    ear.rotation.z = -sx * 0.26;
    tabbyOni.add(ear);
  }
  tabbyOni.position.set(0.125, 0.048, 0.026);
  tabbyOni.rotation.y = -0.32;
  boat.add(tabbyOni);

  // Tiny bow garnishes: wasabi mound, ginger flower & orange star carrots!
  const wasabi = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.028, 8), makeSatinMat('#84cc52', { roughness: 0.6 }));
  wasabi.position.set(-0.185, 0.034, 0.018);
  const ginger = new THREE.Mesh(new THREE.DodecahedronGeometry(0.020, 0), makeSatinMat('#fde6c4', { roughness: 0.5 }));
  ginger.scale.set(1.1, 0.65, 1.1);
  ginger.position.set(-0.202, 0.032, -0.018);
  boat.add(wasabi, ginger);

  let rockPhase = 0;
  return {
    group,
    animate(dt) {
      rockPhase = (rockPhase + dt * 2.4) % TAU;
      // Strictly integer harmonics on TAU-wrapped rockPhase
      boat.position.y = Math.sin(rockPhase) * 0.016;
      boat.rotation.z = Math.sin(rockPhase) * 0.06;
      boat.rotation.x = Math.cos(rockPhase) * 0.04;
      flag.rotation.y = 0.55 + Math.sin(rockPhase * 2) * 0.22;
      flag.rotation.z = Math.cos(rockPhase * 2) * 0.06;
      return { splashBurst: false, splashColor: '#fed7aa' };
    },
    animateAquarium(_phase, bob, poke) {
      // Small buoyant local bob + gentle surface wave roll/pitch & fluttering bamboo flag (integer harmonics!)
      boat.position.y = Math.sin(bob) * (0.012 + poke * 0.012);
      boat.rotation.z = Math.sin(bob) * (0.06 + poke * 0.035);
      boat.rotation.x = Math.cos(bob) * (0.04 + poke * 0.025);
      flag.rotation.y = 0.55 + Math.sin(bob * 2) * (0.20 + poke * 0.14);
      flag.rotation.z = Math.cos(bob * 2) * 0.06;
    },
  };
}
