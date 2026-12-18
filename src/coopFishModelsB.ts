import * as THREE from 'three';
import type { CoopCatch3DInstance } from './coopFishProcedural';
import type { SplitPair3DInstance } from './coopFishModelsA';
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
  paintStar4,
  type Knot4,
  type LoftStation,
  type Pt3,
} from './coopFishArtHelpers';

// =============================================================================
// 6. ⚡ 霓虹双频电鳗 (Neon Twin Electric Eels) — exact match to 06_twin_electric_eel.png
//    Two sinuous watercolor cyan-aquamarine & butter-gold eels weaving gracefully
//    around each other with flowing dorsal/ventral ribbon fins & crackling arcs!
// =============================================================================
export function buildTwinElectricEel3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  const buildEel = (isCyan: boolean): { root: THREE.Group; fins: THREE.Mesh[] } => {
    const eel = new THREE.Group();

    const skinTex = paintCanvasTex(512, 256, (ctx, rand) => {
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      if (isCyan) {
        g.addColorStop(0.0, '#45a8b8');
        g.addColorStop(0.35, '#72ccd4');
        g.addColorStop(0.7, '#b5e8eb');
        g.addColorStop(1.0, '#eefafc');
      } else {
        g.addColorStop(0.0, '#eab338');
        g.addColorStop(0.35, '#f9d25c');
        g.addColorStop(0.7, '#fde99e');
        g.addColorStop(1.0, '#fffbeb');
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 512, 256);

      // Soft watercolor flank mottling + luminous electric spots along the spine!
      for (let i = 0; i < 42; i++) {
        const x = 60 + rand() * 420;
        const y = 30 + rand() * 145;
        paintMist(ctx, x, y, 12 + rand() * 22, isCyan ? '#99f6e4' : '#fef08a', 0.34);
      }
      for (let i = 0; i < 28; i++) {
        const x = 80 + rand() * 390;
        const y = 55 + rand() * 90;
        ctx.fillStyle = isCyan ? 'rgba(224,252,255,0.78)' : 'rgba(255,253,230,0.82)';
        ctx.beginPath();
        ctx.arc(x, y, 2.2 + rand() * 3.0, 0, TAU);
        ctx.fill();
      }
      // Rosy cheek blush + gentle smile crease
      paintMist(ctx, 56, 150, 28, '#fda4af', 0.58);
    }, isCyan ? 601 : 602);

    const bodyMat = makePaintedMat(skinTex, { roughness: 0.28, emissiveIntensity: 0.32 });
    const finTex = paintFinTex(
      isCyan ? '#7ad2da' : '#f7d066',
      isCyan ? '#bceef2' : '#fef0b8',
      '#ffffff',
      16,
      'rgba(255,255,255,0.65)',
      isCyan ? 'rgba(42,126,138,0.22)' : 'rgba(182,128,28,0.22)',
    );
    const finMat = makePaintedMat(finTex, {
      roughness: 0.28,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      emissiveIntensity: 0.34,
    });

    // Authentic sinuous double-helix weave matching 06_twin_electric_eel.png!
    const rawPts: Pt3[] = [];
    const stations: LoftStation[] = [];
    const nCtrl = 14;
    for (let i = 0; i <= nCtrl; i++) {
      const s = i / nCtrl;
      const x = (isCyan ? -0.26 : -0.20) + s * 0.50;
      const phaseOffset = isCyan ? 0.25 : Math.PI + 0.15;
      const waveY = Math.sin(s * Math.PI * 2.15 + phaseOffset) * (0.068 * (1 - 0.15 * s));
      const y = (isCyan ? 0.018 : -0.024) + waveY;
      const z = Math.cos(s * Math.PI * 2.15 + phaseOffset) * 0.044;
      rawPts.push([x, y, z]);
      const rad =
        s < 0.06
          ? 0.012 + (s / 0.06) * 0.020
          : s < 0.16
            ? 0.032 + ((s - 0.06) / 0.10) * 0.006
            : Math.max(0.005, 0.038 * (1 - Math.pow((s - 0.16) / 0.84, 1.35)));
      stations.push({ pos: [x, y, z], ry: rad * 1.06, rz: rad * 0.88 });
    }
    eel.add(new THREE.Mesh(buildLoftedCurveBody(stations, 44, 18, [0, 0, -1]), bodyMat));

    // Continuous translucent flowing dorsal & ventral ribbon fins along the eel spine!
    const spineCurve = new THREE.CatmullRomCurve3(rawPts.map((p) => new THREE.Vector3(...p)));
    const pt = new THREE.Vector3();
    const tan = new THREE.Vector3();
    const dorsalFinGeo = buildSurface(40, 5, (s, t) => {
      const u = 0.12 + s * 0.86;
      spineCurve.getPoint(u, pt);
      spineCurve.getTangent(u, tan);
      const rBody = Math.max(0.006, 0.036 * (1 - Math.pow((u - 0.12) / 0.88, 1.35)));
      const h = (0.026 * Math.sin(Math.pow(s, 0.55) * Math.PI) + 0.008 + Math.sin(s * 24) * 0.004) * t;
      return [pt.x, pt.y + rBody * 0.78 + h, pt.z + Math.sin(s * 18) * 0.007 * t, t, s];
    });
    const ventralFinGeo = buildSurface(34, 5, (s, t) => {
      const u = 0.28 + s * 0.70;
      spineCurve.getPoint(u, pt);
      const rBody = Math.max(0.006, 0.034 * (1 - Math.pow((u - 0.16) / 0.84, 1.35)));
      const h = (0.022 * Math.sin(s * Math.PI) + 0.006) * t;
      return [pt.x, pt.y - rBody * 0.78 - h, pt.z - Math.sin(s * 16) * 0.006 * t, t, s];
    });
    const dMesh = new THREE.Mesh(dorsalFinGeo, finMat);
    const vMesh = new THREE.Mesh(ventralFinGeo, finMat);
    eel.add(dMesh, vMesh);

    // Expressive jewel eye + dainty side pectoral fin on head!
    const headPt = spineCurve.getPoint(0.09);
    const neckPt = spineCurve.getPoint(0.17);
    for (const sz of [-1, 1]) {
      const eye = buildJewelEyeMesh(0.0155, isCyan ? '#a5f3fc' : '#fef08a', '#243038');
      eye.position.set(headPt.x, headPt.y + 0.008, headPt.z + sz * 0.024);
      eye.rotation.y = sz > 0 ? -0.3 : Math.PI + 0.3;
      eel.add(eye);
    }
    const pecGeo = buildRibbedFanGeo({ length: 0.052, spreadAngle: 0.85, ribs: 5, cupZ: 0.01 });
    const pec = new THREE.Mesh(pecGeo, finMat);
    pec.position.set(neckPt.x, neckPt.y - 0.014, neckPt.z + 0.028);
    pec.rotation.set(0.25, -0.3, -0.25);
    eel.add(pec);

    return { root: eel, fins: [dMesh, vMesh, pec] };
  };

  const cyanEel = buildEel(true);
  const goldEel = buildEel(false);
  group.add(cyanEel.root, goldEel.root);

  // Delicate luminous electric lightning arcs dancing between both eels!
  const arcBlueMat = new THREE.MeshBasicMaterial({ color: '#bae6fd', transparent: true, opacity: 0.92 });
  const arcGoldMat = new THREE.MeshBasicMaterial({ color: '#fef08a', transparent: true, opacity: 0.94 });
  const arcs: THREE.Mesh[] = [];
  const arcPaths: Pt3[][] = [
    [[-0.08, 0.055, 0.04], [-0.04, 0.098, 0.06], [0.01, 0.072, 0.05], [0.05, 0.115, 0.06]],
    [[-0.04, -0.055, 0.04], [0.01, -0.088, 0.06], [0.06, -0.048, 0.05], [0.10, -0.072, 0.05]],
    [[0.07, 0.032, 0.05], [0.11, 0.062, 0.06], [0.15, 0.025, 0.05], [0.19, 0.058, 0.05]],
  ];
  arcPaths.forEach((pts, idx) => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.0045, 5, false), idx % 2 === 0 ? arcGoldMat : arcBlueMat);
    group.add(mesh);
    arcs.push(mesh);
  });

  let zapPhase = 0;
  let splashCooldown = 0;

  return {
    group,
    animate(dt) {
      zapPhase = (zapPhase + dt * 9.5) % TAU;
      cyanEel.root.position.y = Math.sin(zapPhase * 0.45) * 0.014;
      goldEel.root.position.y = Math.sin(zapPhase * 0.45 + Math.PI) * 0.014;
      group.rotation.z = Math.sin(zapPhase * 0.3) * 0.055;
      arcs.forEach((arc, i) => {
        const flicker = Math.sin(zapPhase * 2.2 + i * 2.1);
        arc.visible = flicker > -0.35;
        arc.scale.setScalar(0.88 + Math.max(0, flicker) * 0.26);
      });
      splashCooldown = Math.max(0, splashCooldown - dt);
      let splashBurst = false;
      if (splashCooldown <= 0 && Math.sin(zapPhase) > 0.94) {
        splashBurst = true;
        splashCooldown = 0.48;
      }
      return { splashBurst, splashColor: '#7dd3fc' };
    },
    animateAquarium(phase, bob, poke) {
      cyanEel.root.position.y = Math.sin(bob) * 0.016;
      goldEel.root.position.y = -Math.sin(bob) * 0.016;
      arcs.forEach((arc, i) => {
        arc.visible = Math.sin(phase * 2.5 + i * 2.0) > -0.25 || poke > 0.3;
      });
    },
  };
}

// =============================================================================
// 7. 🐚 双层叠叠寄居蟹 (Duplex Hermit Crab) — exact match to 07_duplex_hermit_crab.png
//    Glossy speckled coral mama crab + multi-whorl spiral ribbed conch shell cottage
//    with cozy wooden arched door, porthole windows, flowerbox, glowing street lantern,
//    2nd-floor rope-railed wooden balcony, & smiling baby crab waving both pincers!
// =============================================================================
export function buildDuplexHermitCrab3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  // Hand-painted rich coral-vermilion carapace texture (matching bold vivid `crab` palette!)
  // SphereGeometry UVs: y=0 -> crown (+Y), y=256 -> belly (-Y), u=0.25 (x=64) -> front face (+Z)
  const crabTex = paintCanvasTex(256, 256, (ctx, rand) => {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0.0, '#ff7434');
    g.addColorStop(0.28, '#ff5822');
    g.addColorStop(0.58, '#fa4c1c');
    g.addColorStop(0.78, '#eb3e14');
    g.addColorStop(0.90, '#ffd498');
    g.addColorStop(1.0, '#ffe0aa');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 65; i++) {
      const x = rand() * 256;
      const y = 10 + rand() * 165;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(186,30,8,0.40)' : 'rgba(255,208,128,0.50)';
      ctx.beginPath();
      ctx.arc(x, y, 2 + rand() * 4.2, 0, TAU);
      ctx.fill();
    }
    // Bright rosy cheeks positioned on SphereGeometry front face (+Z around u=0.25 -> x=64)
    paintMist(ctx, 42, 148, 22, '#ff3d5a', 0.62);
    paintMist(ctx, 86, 148, 22, '#ff3d5a', 0.62);
  }, 701);
  const crabBodyMat = new THREE.MeshStandardMaterial({
    map: crabTex,
    emissiveMap: crabTex,
    emissive: new THREE.Color('#cc5224'),
    emissiveIntensity: 0.24,
    roughness: 0.28,
    metalness: 0.05,
  });
  const crabClawMat = makeSatinMat('#ff5822', {
    emissive: '#9a2408',
    emissiveIntensity: 0.24,
    roughness: 0.28,
    metalness: 0.05,
  });
  const crabClawTipMat = makeSatinMat('#e63b14', {
    emissive: '#821c06',
    emissiveIntensity: 0.22,
    roughness: 0.26,
    metalness: 0.06,
  });
  const crabLegMat = makeSatinMat('#ef4418', {
    emissive: '#8f1f06',
    emissiveIntensity: 0.22,
    roughness: 0.28,
    metalness: 0.05,
  });
  const crabJointMat = makeSatinMat('#be2b0c', {
    emissive: '#6e1604',
    emissiveIntensity: 0.18,
    roughness: 0.30,
    metalness: 0.06,
  });
  const crabCheekMat = makeSatinMat('#ff3d5a', {
    emissive: '#b91c3a',
    emissiveIntensity: 0.28,
    roughness: 0.30,
  });

  // Hand-painted creamy pearl-ivory ribbed spiral conch with warm toasted-gold grooves
  const shellTex = paintCanvasTex(512, 512, (ctx, rand) => {
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0.0, '#d99f66');
    g.addColorStop(0.16, '#f3d5a8');
    g.addColorStop(0.45, '#fff3de');
    g.addColorStop(0.76, '#f3d5a8');
    g.addColorStop(1.0, '#d99f66');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    // Longitudinal warm toasted-gold shell grooves & pearl-ivory growth flutes
    for (let x = 0; x < 512; x += 22) {
      ctx.fillStyle = x % 44 === 0 ? 'rgba(217,159,102,0.44)' : 'rgba(255,249,236,0.48)';
      ctx.fillRect(x, 0, 10, 512);
    }
    for (let i = 0; i < 45; i++) {
      paintMist(ctx, rand() * 512, rand() * 512, 24 + rand() * 34, '#d99f66', 0.20);
    }
  }, 702);
  const shellMat = makePaintedMat(shellTex, { roughness: 0.42, emissiveIntensity: 0.20 });

  // Rich warm mahogany-cedar timber contrast for terrace, doors, window frames & railing
  const woodMat = makeSatinMat('#8f5428', { roughness: 0.54, emissive: '#4d260c', emissiveIntensity: 0.16 });
  const woodDarkMat = makeSatinMat('#5e3214', { roughness: 0.58, emissive: '#331706', emissiveIntensity: 0.12 });
  const ropeMat = makeSatinMat('#e4c083', { roughness: 0.72, emissive: '#8f642b', emissiveIntensity: 0.16 });

  // ── 1. Sculptural Logarithmic Spiral Ribbed Conch Cottage (tilted up-right just like 07_duplex_hermit_crab.png!) ──
  const conchGroup = new THREE.Group();
  conchGroup.position.set(0.032, 0.052, -0.025);
  conchGroup.rotation.set(0.06, -0.15, -0.32);

  // 4 stacked sculpted ribbed conch whorls tapering gracefully into a pointed spire
  const whorlSpecs = [
    { y: -0.055, rx: 0.175, ry: 0.132, rz: 0.155, knobs: 8 },
    { y: 0.068, rx: 0.138, ry: 0.098, rz: 0.126, knobs: 7 },
    { y: 0.162, rx: 0.092, ry: 0.068, rz: 0.086, knobs: 6 },
    { y: 0.228, rx: 0.052, ry: 0.044, rz: 0.048, knobs: 5 },
  ];
  for (const w of whorlSpecs) {
    const wGeo = buildSurface(
      14,
      32,
      (s, t) => {
        const phi = s * Math.PI;
        const a = t * TAU;
        const rib = Math.sin(phi) ** 1.6 * (0.5 + 0.5 * Math.cos(a * w.knobs)) * 0.016;
        const r = Math.sin(phi);
        const x = (w.rx * r + rib) * Math.cos(a);
        const y = w.y - w.ry * Math.cos(phi);
        const z = (w.rz * r + rib * 0.8) * Math.sin(a);
        return [x, y, z, t, s];
      },
      true,
    );
    conchGroup.add(new THREE.Mesh(wGeo, shellMat));
  }
  const spireTip = new THREE.Mesh(new THREE.ConeGeometry(0.034, 0.065, 12), shellMat);
  spireTip.position.y = 0.278;
  conchGroup.add(spireTip);

  // Cozy 1st-floor arched wooden door + round porthole window + 2nd-floor window & leafy flowerbox!
  const addRoundWindow = (pos: Pt3, rotY: number, scale = 1, withFlowers = false) => {
    const win = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.TorusGeometry(0.030 * scale, 0.006 * scale, 8, 18), woodDarkMat);
    const pane = new THREE.Mesh(
      new THREE.CircleGeometry(0.028 * scale, 16),
      makeSatinMat('#fef0c7', { emissive: '#fbbf24', emissiveIntensity: 0.45 }),
    );
    const barV = new THREE.Mesh(new THREE.BoxGeometry(0.005 * scale, 0.056 * scale, 0.007 * scale), woodDarkMat);
    const barH = new THREE.Mesh(new THREE.BoxGeometry(0.056 * scale, 0.005 * scale, 0.007 * scale), woodDarkMat);
    win.add(pane, frame, barV, barH);
    if (withFlowers) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.066 * scale, 0.018 * scale, 0.022 * scale), woodMat);
      box.position.set(0, -0.034 * scale, 0.010 * scale);
      win.add(box);
      const leafMat = makeSatinMat('#529e3a', { roughness: 0.56, emissive: '#255618', emissiveIntensity: 0.14 });
      for (let i = -2; i <= 2; i++) {
        const bush = new THREE.Mesh(new THREE.SphereGeometry(0.010 * scale, 8, 6), leafMat);
        bush.position.set(i * 0.011 * scale, -0.022 * scale, 0.014 * scale);
        win.add(bush);
      }
    }
    win.position.set(...pos);
    win.rotation.y = rotY;
    conchGroup.add(win);
  };
  addRoundWindow([0.088, -0.065, 0.140], 0.55, 0.95, false);
  addRoundWindow([0.112, 0.068, 0.095], 0.85, 0.88, true);

  // Cute arched wooden door + mini side balcony on lower right
  const doorGroup = new THREE.Group();
  const doorBody = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.068, 0.014), woodMat);
  const doorArch = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.014, 14), woodMat);
  doorArch.rotation.x = Math.PI * 0.5;
  doorArch.position.y = 0.034;
  const miniStep = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.012, 0.046), woodDarkMat);
  miniStep.position.set(0, -0.036, 0.022);
  doorGroup.add(doorBody, doorArch, miniStep);
  doorGroup.position.set(0.158, -0.068, 0.072);
  doorGroup.rotation.y = 1.08;
  conchGroup.add(doorGroup);

  // Group conch cottage + 2nd-floor balcony + baby crab so the entire shell house rocks together with Mama's steps!
  const shellAssembly = new THREE.Group();
  shellAssembly.add(conchGroup);
  group.add(shellAssembly);

  // ── 2. 2nd-Floor Curved Wooden Terrace Balcony + Rope Railing + Glowing Brass Lantern! ──
  const balcony = new THREE.Group();
  balcony.position.set(-0.025, 0.082, 0.095);

  // Curved wooden terrace platform
  const deckGeo = new THREE.CylinderGeometry(0.108, 0.102, 0.018, 20, 1, false, -Math.PI * 0.65, Math.PI * 1.3);
  const deck = new THREE.Mesh(deckGeo, woodMat);
  balcony.add(deck);

  // Dark cozy arched doorway behind baby crab + glowing brass hanging lantern!
  const upperHole = new THREE.Mesh(
    new THREE.SphereGeometry(0.048, 14, 10),
    makeSatinMat('#3f2c24', { roughness: 0.9, emissiveIntensity: 0.04 }),
  );
  upperHole.scale.set(0.95, 1.28, 0.55);
  upperHole.position.set(0.022, 0.056, -0.055);
  balcony.add(upperHole);

  const lantern = new THREE.Mesh(
    new THREE.CylinderGeometry(0.010, 0.008, 0.022, 8),
    makeSatinMat('#fef08a', { emissive: '#f59e0b', emissiveIntensity: 1.1 }),
  );
  lantern.position.set(0.082, 0.095, -0.018);
  const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.012, 8), woodDarkMat);
  lanternCap.position.set(0.082, 0.110, -0.018);
  balcony.add(lantern, lanternCap);

  // Wooden balustrade posts + curved twisted rope handrail
  const railPts: Knot4[] = [];
  for (let i = 0; i <= 7; i++) {
    const a = -Math.PI * 0.58 + (i / 7) * Math.PI * 1.16;
    const px = Math.sin(a) * 0.098;
    const pz = Math.cos(a) * 0.098;
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.0055, 0.054, 6), woodDarkMat);
    post.position.set(px, 0.032, pz);
    balcony.add(post);
    railPts.push([px, 0.058, pz, 0.0062]);
  }
  balcony.add(new THREE.Mesh(buildTaperedSweep(railPts), ropeMat));
  shellAssembly.add(balcony);

  // ── 3. Smiling Baby Hermit Crab on the 2nd-Floor Balcony Waving BOTH Claws! ──
  const babyCrab = new THREE.Group();
  babyCrab.position.set(-0.028, 0.125, 0.122);
  const babyBody = new THREE.Mesh(new THREE.SphereGeometry(0.042, 16, 12), crabBodyMat);
  babyBody.scale.set(1.14, 0.86, 0.88);
  babyCrab.add(babyBody);
  // Cute happy open smile + glossy rosy cheeks on baby crab!
  const babyMouth = new THREE.Mesh(
    new THREE.CircleGeometry(0.011, 12, Math.PI, Math.PI),
    makeSatinMat('#6e1a14', { side: THREE.DoubleSide }),
  );
  babyMouth.position.set(0, -0.004, 0.037);
  babyCrab.add(babyMouth);
  for (const sx of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), crabCheekMat);
    cheek.scale.set(0.0078, 0.0046, 0.0032);
    cheek.position.set(sx * 0.024, -0.004, 0.032);
    cheek.rotation.y = sx * 0.52;
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.007, 0.024, 8), crabClawMat);
    stalk.position.set(sx * 0.018, 0.036, 0.016);
    const eye = buildJewelEyeMesh(0.013, '#fde68a', '#3b1c18');
    eye.position.set(sx * 0.019, 0.050, 0.020);
    babyCrab.add(cheek, stalk, eye);
  }
  const babyArmL = new THREE.Group();
  babyArmL.position.set(-0.040, 0.008, 0.015);
  const babyArmR = new THREE.Group();
  babyArmR.position.set(0.040, 0.008, 0.015);
  const buildMiniClaw = (sign: -1 | 1): THREE.Group => {
    const g = new THREE.Group();
    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.019, 12, 10), crabClawMat);
    palm.scale.set(1.0, 1.25, 0.82);
    palm.position.set(sign * 0.014, 0.022, 0.008);
    const pincer = new THREE.Mesh(new THREE.ConeGeometry(0.010, 0.024, 8), crabClawTipMat);
    pincer.position.set(sign * 0.004, 0.042, 0.010);
    pincer.rotation.z = sign * 0.45;
    g.add(palm, pincer);
    return g;
  };
  babyArmL.add(buildMiniClaw(-1));
  babyArmR.add(buildMiniClaw(1));
  babyCrab.add(babyArmL, babyArmR);
  shellAssembly.add(babyCrab);

  // ── 4. Mama Hermit Crab Below (Big Expressive Stalk Eyes, Rosy Cheeks, Articulated Legs & Plump Pincers!) ──
  const mama = new THREE.Group();
  mama.position.set(-0.068, -0.105, 0.075);

  const mamaBody = new THREE.Mesh(new THREE.SphereGeometry(0.082, 20, 14), crabBodyMat);
  mamaBody.scale.set(1.22, 0.84, 0.94);
  mama.add(mamaBody);

  // Warm sweet smile line + rosy cheeks on Mama's face
  const mamaSmile = new THREE.Mesh(
    buildTaperedSweep([
      [-0.024, -0.004, 0.074, 0.0036],
      [0, -0.016, 0.079, 0.004],
      [0.024, -0.004, 0.074, 0.0036],
    ]),
    makeSatinMat('#52150a', { roughness: 0.32 }),
  );
  mama.add(mamaSmile);
  for (const sx of [-1, 1]) {
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), crabCheekMat);
    cheek.scale.set(0.015, 0.0085, 0.006);
    cheek.position.set(sx * 0.050, -0.007, 0.066);
    cheek.rotation.y = sx * 0.52;
    mama.add(cheek);
  }

  // Tall adorable eyestalks + big glossy jewel eyes (grouped so Mama can curiously glance around!)
  const mamaEyes = new THREE.Group();
  for (const sx of [-1, 1]) {
    const stalk = new THREE.Mesh(
      buildTaperedSweep([
        [sx * 0.028, 0.042, 0.048, 0.012],
        [sx * 0.036, 0.095, 0.058, 0.011],
      ]),
      crabClawMat,
    );
    const eye = buildJewelEyeMesh(0.025, '#fed7aa', '#3b1a16');
    eye.position.set(sx * 0.038, 0.106, 0.064);
    mamaEyes.add(stalk, eye);
  }
  mama.add(mamaEyes);

  // Two plump sculpted coral-vermilion pincers tucked warmly in front
  const buildMamaClaw = (sx: -1 | 1): THREE.Group => {
    const c = new THREE.Group();
    const arm = new THREE.Mesh(
      buildTaperedSweep([
        [0, 0, 0, 0.022],
        [sx * 0.048, -0.026, 0.032, 0.026],
        [sx * 0.024, -0.062, 0.064, 0.032],
      ]),
      crabClawMat,
    );
    const clawBall = new THREE.Mesh(new THREE.SphereGeometry(0.042, 16, 12), crabClawMat);
    clawBall.scale.set(0.95, 1.25, 0.82);
    clawBall.position.set(sx * 0.015, -0.088, 0.074);
    clawBall.rotation.z = sx * 0.24;
    const thumb = new THREE.Mesh(
      buildTaperedSweep([
        [sx * 0.002, -0.096, 0.084, 0.016],
        [-sx * 0.018, -0.125, 0.092, 0.011],
        [-sx * 0.006, -0.145, 0.088, 0.004],
      ]),
      crabClawTipMat,
    );
    c.add(arm, clawBall, thumb);
    return c;
  };
  const mamaClawL = buildMamaClaw(-1);
  mamaClawL.position.set(-0.072, -0.012, 0.012);
  const mamaClawR = buildMamaClaw(1);
  mamaClawR.position.set(0.072, -0.012, 0.012);
  mama.add(mamaClawL, mamaClawR);

  // 6 articulated crimson-coral walking legs with burnt-vermilion joints/tips & hip pivots for true 1× tripod crawling!
  const legs: Array<{ pivot: THREE.Group; sx: -1 | 1; idx: number; hipX: number; baseY: number }> = [];
  for (const sx of [-1, 1] as const) {
    for (let i = 0; i < 3; i++) {
      const zOff = -0.01 - i * 0.044;
      const spread = 0.095 + i * 0.024;
      const hipX = sx * 0.062;
      const hipY = -0.022;
      const kneeX = sx * (spread + 0.045) - hipX;
      const ankleX = sx * (spread + 0.078) - hipX;
      const tipX = sx * (spread + 0.062) - hipX;
      const pivot = new THREE.Group();
      pivot.position.set(hipX, hipY, zOff);

      const upperLeg = new THREE.Mesh(
        buildTaperedSweep(
          [
            [0, 0, 0, 0.017],
            [kneeX, 0.016, 0.012, 0.0185],
            [ankleX, -0.046, 0.018, 0.014],
          ],
          1,
          14,
          8,
        ),
        crabLegMat,
      );
      const kneeCap = new THREE.Mesh(new THREE.SphereGeometry(0.0195, 10, 8), crabClawMat);
      kneeCap.position.set(kneeX, 0.016, 0.012);

      const ankleJoint = new THREE.Mesh(new THREE.SphereGeometry(0.0155, 10, 8), crabJointMat);
      ankleJoint.scale.set(1.12, 0.85, 1.12);
      ankleJoint.position.set(ankleX, -0.046, 0.018);

      const lowerTip = new THREE.Mesh(
        buildTaperedSweep(
          [
            [ankleX, -0.046, 0.018, 0.0135],
            [(ankleX + tipX) * 0.5 + sx * 0.004, -0.080, 0.020, 0.010],
            [tipX, -0.110, 0.022, 0.0045],
          ],
          1,
          10,
          8,
        ),
        crabJointMat,
      );

      pivot.add(upperLeg, kneeCap, ankleJoint, lowerTip);
      mama.add(pivot);
      legs.push({ pivot, sx, idx: i, hipX, baseY: hipY });
    }
  }
  group.add(mama);

  const driveHermitMotion = (
    stepPhase: number,
    bob: number,
    poke: number,
    moveAmt: number,
    moveDir: number,
  ): void => {
    const walk = Math.min(1, Math.max(0, moveAmt));
    const walkMove = THREE.MathUtils.smoothstep(walk, 0.04, 0.14) * walk;
    const walkLeg = THREE.MathUtils.smoothstep(walk, 0.04, 0.24);
    const pokeLeg = THREE.MathUtils.smoothstep(poke, 0.05, 0.16) * poke;
    const pauseWave = 1 - walk;
    const idle = Math.max(0, 1 - walkLeg - pokeLeg);
    const stepBounce = Math.abs(Math.sin(stepPhase));
    const stepSway = Math.sin(stepPhase);

    // 1) Mama's 6 hip-pivoted legs: true 1× distance-coupled alternating tripod scuttle + bob*4 poke tap-dance!
    //    For right legs (sx=+1, extending +X), +rotation.z raises y'; for left legs (sx=-1, extending -X),
    //    -rotation.z raises y'. Thus sx * (+0.34 * lift) lifts BOTH sides UP off the sand during swing,
    //    while stance plants flush (lift === 0) and pushes horizontally in -moveDir with zero sliding!
    for (const { pivot, sx, idx, hipX, baseY } of legs) {
      const tripod = (sx > 0 ? 1 : 0) + idx;
      const offset = (tripod % 2) * Math.PI + idx * 0.42;
      const lp = stepPhase + offset;
      const swing = Math.sin(lp);
      const lift = Math.pow(Math.max(0, Math.cos(lp)), 1.25);

      const pokePhase = bob * 4 + offset;
      const pokeSwing = Math.sin(pokePhase);
      const pokeLift = Math.pow(Math.max(0, Math.cos(pokePhase)), 1.25);

      const totalLift = Math.min(1.15, lift * walkLeg + pokeLift * pokeLeg * 0.85);
      const totalSwing = THREE.MathUtils.clamp(swing * walkLeg + pokeSwing * pokeLeg * 0.72, -1.15, 1.15);
      const strideX = totalSwing * moveDir;

      pivot.position.x = hipX + 0.038 * strideX;
      pivot.rotation.y = 0.22 * strideX;
      pivot.rotation.z = sx * (0.34 * totalLift + 0.02 * Math.sin(bob + idx) * idle);
      pivot.position.y = baseY + 0.022 * totalLift;
    }

    // 2) Mama body & protective pincers + curious eyestalks (strictly 1× stepPhase & integer bob harmonics!)
    mama.position.y =
      -0.105 +
      0.014 * stepBounce * walkMove +
      0.005 * Math.sin(bob) * pauseWave +
      (0.014 + 0.014 * Math.abs(Math.sin(bob * 4))) * poke;
    mama.rotation.z =
      0.055 * stepSway * walkMove -
      0.035 * moveDir * walkMove +
      0.055 * Math.sin(bob * 4) * poke;
    mamaEyes.rotation.z =
      0.075 * Math.sin(bob) * pauseWave +
      0.04 * stepSway * walkMove +
      0.06 * Math.sin(bob * 4) * poke;
    mamaEyes.rotation.y = 0.14 * Math.sin(bob) * pauseWave;

    const clawWave = Math.sin(bob * 2) * pauseWave;
    mamaClawL.rotation.x =
      -0.06 * walkMove +
      0.16 * stepSway * walkMove -
      0.22 * Math.max(0, clawWave) -
      (0.32 + 0.10 * Math.sin(bob * 4)) * poke;
    mamaClawR.rotation.x =
      -0.06 * walkMove -
      0.16 * stepSway * walkMove -
      0.22 * Math.max(0, -clawWave) -
      (0.32 - 0.10 * Math.sin(bob * 4)) * poke;
    mamaClawL.rotation.z = 0.10 * Math.sin(bob * 2) * pauseWave + 0.18 * poke;
    mamaClawR.rotation.z = -0.10 * Math.sin(bob * 2) * pauseWave - 0.18 * poke;

    // 3) Heavy conch cottage + balcony rocks with adorable shell inertia while Mama walks!
    shellAssembly.position.y =
      0.016 * Math.abs(Math.sin(stepPhase - 0.38)) * walkMove +
      0.006 * Math.sin(bob) * pauseWave +
      (0.018 + 0.014 * Math.abs(Math.sin(bob * 4))) * poke;
    shellAssembly.rotation.z =
      0.088 * Math.sin(stepPhase - 0.42) * walkMove -
      0.038 * moveDir * walkMove +
      0.022 * Math.sin(bob) * pauseWave +
      0.085 * Math.sin(bob * 4) * poke;
    shellAssembly.rotation.x = 0.035 * Math.cos(stepPhase - 0.3) * walkMove - 0.04 * poke;

    // 4) 2nd-floor baby crab bounces with the shell and enthusiastically waves BOTH mini claws during pauses & pokes!
    const babyWaveFreq = bob * 3;
    const waveBoost = 0.36 * walkMove + 0.62 * pauseWave + 0.45 * poke;
    babyArmL.rotation.z = 0.18 + Math.sin(babyWaveFreq) * waveBoost;
    babyArmR.rotation.z = -0.18 - Math.sin(babyWaveFreq + 0.75) * waveBoost;
    babyArmL.rotation.x = -0.18 * pauseWave + Math.cos(babyWaveFreq) * 0.18 * (pauseWave + poke);
    babyArmR.rotation.x = -0.18 * pauseWave + Math.cos(babyWaveFreq + 0.75) * 0.18 * (pauseWave + poke);
    babyCrab.position.y =
      0.125 +
      Math.abs(Math.sin(bob * 2)) * (0.012 + 0.014 * pauseWave) +
      0.032 * poke * Math.abs(Math.sin(bob * 4));
    babyCrab.rotation.z = 0.11 * Math.sin(bob * 2) * (pauseWave + 0.4 * walkMove + poke);
  };

  let wavePhase = 0;
  let bobPhase = 0;
  return {
    group,
    animate(dt) {
      wavePhase = (wavePhase + dt * 5.6) % TAU;
      bobPhase = (bobPhase + dt * 2.8) % TAU;
      driveHermitMotion(wavePhase, bobPhase, 0.25, 0.85, 1);
      return { splashBurst: false, splashColor: '#ffedd5' };
    },
    animateAquarium(phase, bob, poke, _night, moveAmt = 1, moveDir = 1) {
      driveHermitMotion(phase, bob, poke, moveAmt, moveDir);
    },
  };
}

// =============================================================================
// 8. 🐋 星海小蓝鲸 (Starlight Baby Whale) — exact match to 08_starlight_whale.png
//    Chubby dreamy nebula-indigo watercolor baby whale with cream pleated ventral
//    belly grooves, golden constellation star-lines, soulful eye, wide fluke &
//    pastel rainbow-mist blowhole fountain!
// =============================================================================
export function buildStarlightWhale3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  // Curved smile & cream belly boundary y(x) in 768x512 UV space (y=0 dorsal top, y=512 ventral bottom)
  const bellyEdgeY = (x: number): number => {
    const u = Math.max(0, Math.min(1, x / 768));
    if (u < 0.28) {
      // Snout tip (u=0) sweeps gently down across a cheerful smile and ticks UP into a cute corner under the eye!
      const p = u / 0.28;
      return 260 + Math.sin(p * Math.PI) * 34 - p * 4;
    }
    const q = (u - 0.28) / 0.72;
    return 256 + Math.pow(q, 0.85) * 142;
  };

  const skinTex = paintCanvasTex(768, 512, (ctx, rand) => {
    // 1. Rich twilight ocean-indigo to cerulean dorsal gradient across the upper whale
    const g = ctx.createLinearGradient(0, 0, 0, 420);
    g.addColorStop(0.0, '#44629a');
    g.addColorStop(0.32, '#5c84be');
    g.addColorStop(0.68, '#4a6da8');
    g.addColorStop(1.0, '#364d80');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 768, 512);

    // Nebula watercolor violet, periwinkle & cyan washes across the back & flank
    paintMist(ctx, 210, 108, 128, '#c4b5fd', 0.44);
    paintMist(ctx, 370, 165, 138, '#a78bfa', 0.40);
    paintMist(ctx, 510, 205, 120, '#67e8f9', 0.30);
    paintMist(ctx, 135, 92, 90, '#ffffff', 0.44); // soft glossy forehead highlight

    // 2. Plump cream-ivory whale lower jaw & belly filled cleanly below the curved smile boundary!
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, 512);
    for (let x = 0; x <= 768; x += 8) {
      ctx.lineTo(x, bellyEdgeY(x));
    }
    ctx.lineTo(768, 512);
    ctx.closePath();
    const bellyGrad = ctx.createLinearGradient(0, 240, 0, 512);
    bellyGrad.addColorStop(0.0, '#fffcf2');
    bellyGrad.addColorStop(0.45, '#f8f2e4');
    bellyGrad.addColorStop(1.0, '#e5ddd0');
    ctx.fillStyle = bellyGrad;
    ctx.fill();

    // Clip ventral pleats cleanly inside the cream whale belly
    ctx.clip();
    ctx.strokeStyle = 'rgba(135,142,162,0.44)';
    ctx.lineWidth = 3.2;
    for (let i = 0; i < 9; i++) {
      const off = 24 + i * 24;
      ctx.beginPath();
      for (let x = 0; x <= 560; x += 16) {
        const y = bellyEdgeY(x) + off + Math.sin((x / 560) * Math.PI) * 14;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    // Subtle warm shadow directly under the upper lip edge
    ctx.strokeStyle = 'rgba(72,90,126,0.28)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    for (let x = 0; x <= 260; x += 8) {
      const y = bellyEdgeY(x) + 4;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();

    // 3. Crisp dark-indigo curved smiling mouth line + adorable upturned corner dimple!
    ctx.strokeStyle = '#1e2b4a';
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let x = 0; x <= 228; x += 6) {
      const y = bellyEdgeY(x);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // Little smiling dimple curl at corner of mouth
    ctx.beginPath();
    ctx.arc(224, bellyEdgeY(224) - 8, 9, 0.25, 1.45);
    ctx.stroke();

    // Soft rosy-lavender cheek blush right behind the smile & eye!
    paintMist(ctx, 232, 232, 34, '#f9a8d4', 0.48);

    // 4. Delicate golden constellation lines + twinkling stardust across the back!
    const stars: [number, number][] = [
      [255, 108],
      [318, 138],
      [372, 174],
      [430, 158],
      [492, 198],
      [548, 184],
      [608, 210],
    ];
    ctx.strokeStyle = 'rgba(254,240,138,0.78)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    stars.forEach(([sx, sy], i) => {
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    });
    ctx.stroke();

    for (const [sx, sy] of stars) {
      paintMist(ctx, sx, sy, 18, '#fef08a', 0.48);
      paintStar4(ctx, sx, sy, 11, '#fffbeb');
    }
    for (let i = 0; i < 72; i++) {
      const sx = 115 + rand() * 585;
      const sy = 36 + rand() * 210;
      ctx.fillStyle = i % 3 === 0 ? '#fef08a' : '#ffffff';
      ctx.beginPath();
      ctx.arc(sx, sy, 1.5 + rand() * 2.8, 0, TAU);
      ctx.fill();
    }
  }, 801);

  const bodyMat = makePaintedMat(skinTex, { roughness: 0.34, emissiveIntensity: 0.26 });
  const finTex = paintCanvasTex(256, 256, (ctx, rand) => {
    const g = ctx.createLinearGradient(0, 0, 256, 256);
    g.addColorStop(0.0, '#4a6ba6');
    g.addColorStop(0.48, '#6690c8');
    g.addColorStop(0.82, '#8b9bd6');
    g.addColorStop(1.0, '#b5a8e6');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    paintMist(ctx, 165, 110, 88, '#c4b5fd', 0.42);
    paintMist(ctx, 90, 170, 75, '#7dd3fc', 0.30);
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = i % 3 === 0 ? '#fef08a' : '#ffffff';
      ctx.beginPath();
      ctx.arc(30 + rand() * 200, 30 + rand() * 200, 1.5 + rand() * 2.4, 0, TAU);
      ctx.fill();
    }
  }, 802);
  const finMat = makePaintedMat(finTex, {
    roughness: 0.32,
    emissiveIntensity: 0.28,
    side: THREE.DoubleSide,
  });

  // Sculpted chubby baby blue whale using PURE VERTICAL cross-section rings `[x, yTop, yBot, rz]`
  // (like aquariumStudio/ribbon.ts) so the rounded forehead AND plump lower cream chin are
  // 100% full, convex, and seamlessly closed with ZERO tangent-tilt shearing or chin notch!
  const whaleProfile: [number, number, number, number][] = [
    [-0.248, -0.008, -0.014, 0.002], // smoothly closed rounded snout lip
    [-0.242, 0.044, -0.050, 0.048], // plump rounded upper lip + full convex lower chin!
    [-0.222, 0.094, -0.088, 0.086], // chubby baby-whale forehead & smiling jaw
    [-0.175, 0.136, -0.118, 0.114], // broad dome & full pleated chin
    [-0.105, 0.150, -0.126, 0.124], // deepest chubby cheek & chest
    [-0.020, 0.134, -0.114, 0.112], // mid torso
    [0.068, 0.100, -0.088, 0.086], // tapering back
    [0.148, 0.066, -0.052, 0.054], // tail waist
    [0.215, 0.062, -0.006, 0.032], // curving upward tailstock
    [0.258, 0.082, 0.046, 0.020], // tapered peduncle entering fluke root
    [0.278, 0.070, 0.064, 0.002], // smoothly closed inside fluke hub (zero flat stump!)
  ];
  const topCurve = new THREE.CatmullRomCurve3(
    whaleProfile.map(([x, yTop]) => new THREE.Vector3(x, yTop, 0)),
  );
  const botCurve = new THREE.CatmullRomCurve3(
    whaleProfile.map(([x, , yBot]) => new THREE.Vector3(x, yBot, 0)),
  );
  const widCurve = new THREE.CatmullRomCurve3(
    whaleProfile.map(([x, , , rz]) => new THREE.Vector3(x, rz, 0)),
  );

  const whaleGeo = buildSurface(
    40,
    26,
    (s, t) => {
      const pTop = topCurve.getPoint(s);
      const pBot = botCurve.getPoint(s);
      const rz = Math.max(0.001, widCurve.getPoint(s).y);
      const x = (pTop.x + pBot.x) * 0.5;
      const cy = (pTop.y + pBot.y) * 0.5;
      const ry = Math.max(0.001, (pTop.y - pBot.y) * 0.5);
      // Negate angle (-t * TAU) so outward normals face +Z toward camera while t=0 is top & t=0.5 is bottom!
      const a = -t * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      // Subtle plumper lower-jaw fullness on the front belly half
      const bellyFull = ca < 0 && s < 0.55 ? 1 + 0.06 * Math.abs(ca) * (1 - s / 0.55) : 1;
      const y = cy + ca * ry * bellyFull;
      const z = sa * rz;
      const u = Math.max(0, Math.min(1, (x + 0.248) / (0.268 + 0.248)));
      const v = 0.5 - 0.5 * ca;
      return [x, y, z, u, v];
    },
    true,
  );
  group.add(new THREE.Mesh(whaleGeo, bodyMat));

  // Tiny adorable dorsal nub
  const nub = new THREE.Mesh(new THREE.SphereGeometry(0.024, 12, 10), finMat);
  nub.scale.set(1.5, 0.85, 0.45);
  nub.position.set(0.082, 0.095, 0);
  nub.rotation.z = -0.32;
  group.add(nub);

  // Expressive soulful jewel eyes positioned cleanly right above the smiling corner!
  for (const sz of [-1, 1]) {
    const eye = buildJewelEyeMesh(0.027, '#c4b5fd', '#1c2440');
    eye.position.set(-0.128, 0.012, sz * 0.112);
    eye.rotation.y = sz > 0 ? -0.32 : Math.PI + 0.32;
    group.add(eye);
  }

  // Sculpted curved pectoral flippers (front flipper + cute far-side flipper peeking under chin!)
  const flipGeo = buildSurface(12, 10, (s, t) => {
    const u = t * 2 - 1;
    const len = 0.128;
    const chord = Math.sin(Math.pow(s, 0.62) * Math.PI) * 0.040;
    const x = s * len * 0.72 + u * chord;
    const y = -s * len * 0.62 - Math.sin(s * Math.PI) * 0.014;
    const z = s * 0.058 + Math.cos(u * Math.PI * 0.5) * 0.009 * (1 - s * 0.5);
    return [x, y, z, s, t];
  });
  const flipL = new THREE.Mesh(flipGeo, finMat);
  flipL.position.set(-0.048, -0.068, 0.088);
  const flipR = new THREE.Mesh(flipGeo, finMat);
  flipR.scale.z = -1;
  flipR.position.set(-0.145, -0.092, -0.068);
  flipR.rotation.z = -0.32;
  group.add(flipL, flipR);

  // Volumetric, plump 3D double-lobed watercolor whale tail fluke (matching 08_starlight_whale.png!)
  // Seamlessly bridges out of the tapered tailstock with zero chopped stump or paper-thin blade!
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0.252, 0.064, 0);

  // Smooth rounded fluke root bridge blending organically into the tailstock
  const flukeHub = new THREE.Mesh(new THREE.SphereGeometry(0.024, 14, 10), finMat);
  flukeHub.scale.set(1.25, 0.92, 0.96);
  tailPivot.add(flukeHub);

  // Sculpted volumetric fluke lobe builder (plump rounded airfoil cross-sections tapering to graceful tip!)
  const buildFlukeLobe = (stations: LoftStation[], upHint: Pt3): THREE.Mesh =>
    new THREE.Mesh(buildLoftedCurveBody(stations, 22, 16, upHint), finMat);

  // Upper-back sweeping whale fluke blade (curves gracefully UP & slightly left-back like concept art!)
  const upperLobe = buildFlukeLobe(
    [
      { pos: [-0.006, 0.0, 0.0], ry: 0.018, rz: 0.015 },
      { pos: [0.010, 0.032, -0.014], ry: 0.036, rz: 0.014 },
      { pos: [0.002, 0.072, -0.026], ry: 0.038, rz: 0.011 },
      { pos: [-0.018, 0.104, -0.032], ry: 0.022, rz: 0.007 },
      { pos: [-0.030, 0.118, -0.034], ry: 0.003, rz: 0.002 },
    ],
    [0, 0, 1],
  );
  // Lower-front sweeping whale fluke blade (curves gracefully RIGHT-UP toward camera 3/4 view!)
  const lowerLobe = buildFlukeLobe(
    [
      { pos: [-0.006, 0.0, 0.0], ry: 0.018, rz: 0.015 },
      { pos: [0.034, 0.006, 0.014], ry: 0.035, rz: 0.014 },
      { pos: [0.082, 0.022, 0.026], ry: 0.036, rz: 0.011 },
      { pos: [0.118, 0.044, 0.032], ry: 0.020, rz: 0.007 },
      { pos: [0.136, 0.056, 0.034], ry: 0.003, rz: 0.002 },
    ],
    [0, 0, -1],
  );
  tailPivot.add(upperLobe, lowerLobe);
  group.add(tailPivot);

  // Airy, dreamy Pastel Rainbow-Mist Blowhole Fountain + tiny sparkling droplets!
  const sprayGroup = new THREE.Group();
  sprayGroup.position.set(-0.105, 0.148, 0);
  const blowholeRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.013, 0.004, 8, 16),
    makeSatinMat('#2b3c66', { roughness: 0.4 }),
  );
  blowholeRim.rotation.x = Math.PI * 0.5;
  blowholeRim.position.y = -0.002;
  sprayGroup.add(blowholeRim);

  const jet = new THREE.Mesh(
    buildTaperedSweep([
      [0, -0.006, 0, 0.006],
      [0.003, 0.052, 0, 0.011],
      [0.006, 0.095, 0, 0.022],
    ]),
    makeSatinMat('#bae6fd', { emissive: '#e0f2fe', emissiveIntensity: 0.58, transparent: true, opacity: 0.62 }),
  );
  sprayGroup.add(jet);
  const puffs: THREE.Mesh[] = [];
  const puffColors: [string, Pt3, number][] = [
    ['#fbcfe8', [-0.034, 0.114, 0.008], 0.032],
    ['#fef08a', [0.004, 0.132, 0.012], 0.035],
    ['#bae6fd', [0.038, 0.114, 0.006], 0.032],
    ['#e9d5ff', [-0.012, 0.102, -0.010], 0.028],
    ['#a7f3d0', [0.024, 0.098, -0.008], 0.026],
  ];
  for (const [col, pos, rad] of puffColors) {
    const p = new THREE.Mesh(
      new THREE.SphereGeometry(rad, 14, 10),
      makeSatinMat(col, {
        emissive: col,
        emissiveIntensity: 0.55,
        transparent: true,
        opacity: 0.68,
        depthWrite: false,
      }),
    );
    p.position.set(...pos);
    sprayGroup.add(p);
    puffs.push(p);
  }
  // Sparkling mist droplets dancing around the rainbow puff!
  const dropMat = new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.85 });
  for (const [dx, dy, dz] of [
    [-0.062, 0.118, 0.01],
    [0.064, 0.122, 0.01],
    [-0.018, 0.168, 0.01],
    [0.028, 0.162, 0.01],
  ] as const) {
    const d = new THREE.Mesh(new THREE.SphereGeometry(0.007, 8, 6), dropMat);
    d.position.set(dx, dy, dz);
    sprayGroup.add(d);
    puffs.push(d);
  }
  group.add(sprayGroup);

  let swimPhase = 0;
  let splashCooldown = 0;

  return {
    group,
    animate(dt) {
      swimPhase = (swimPhase + dt * 3.8) % TAU;
      tailPivot.rotation.z = Math.sin(swimPhase) * 0.24;
      flipL.rotation.z = Math.sin(swimPhase * 0.8) * 0.18;
      flipR.rotation.z = Math.sin(swimPhase * 0.8) * 0.18;
      puffs.forEach((p, idx) => {
        const s = 0.92 + Math.sin(swimPhase * 1.4 + idx * 1.2) * 0.16;
        p.scale.setScalar(s);
      });
      sprayGroup.scale.y = 0.92 + Math.sin(swimPhase * 1.2) * 0.14;
      splashCooldown = Math.max(0, splashCooldown - dt);
      let splashBurst = false;
      if (splashCooldown <= 0 && Math.sin(swimPhase) > 0.94) {
        splashBurst = true;
        splashCooldown = 0.65;
      }
      return { splashBurst, splashColor: '#c7d2fe' };
    },
    animateAquarium(phase, bob, poke) {
      tailPivot.rotation.z = Math.sin(phase) * (0.24 + poke * 0.18);
      flipL.rotation.z = Math.sin(bob) * 0.16;
      flipR.rotation.z = Math.sin(bob) * 0.16;
      sprayGroup.scale.setScalar(0.95 + Math.sin(bob * 1.5) * 0.12 + poke * 0.22);
    },
  };
}

// =============================================================================
// 9. 🐉 勾尾双生海龙 (Heart-Tail Leafy Seadragons) — exact match to 09_twin_seadragon.png
//    Imperial Honey-Gold & Celadon Seafoam-Jade symmetrical Leafy Seadragons with
//    long tubular snouts, arched ringed seahorse bodies, antler coral crowns,
//    sweeping multi-frond translucent leafy wing-fins & curled heart-knot tails!
// =============================================================================
type HalfDragonRig = {
  root: THREE.Group;
  wings: THREE.Mesh[];
};

function buildHalfDragon(isGold: boolean): HalfDragonRig {
  const d = new THREE.Group();

  const skinTex = paintCanvasTex(512, 256, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    if (isGold) {
      g.addColorStop(0.0, '#d88b2e');
      g.addColorStop(0.35, '#f6be52');
      g.addColorStop(0.7, '#fde08e');
      g.addColorStop(1.0, '#fff4cc');
    } else {
      g.addColorStop(0.0, '#4ca294');
      g.addColorStop(0.35, '#7fd1c2');
      g.addColorStop(0.7, '#bcebe0');
      g.addColorStop(1.0, '#ebfcf7');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);

    // Authentic segmented seahorse/seadragon bony dermal armor rings!
    for (let x = 75; x < 495; x += 22) {
      ctx.strokeStyle = isGold ? 'rgba(154,84,22,0.44)' : 'rgba(42,110,100,0.42)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.quadraticCurveTo(x + 8, 128, x, 256);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255,255,255,0.52)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 3, 0);
      ctx.quadraticCurveTo(x + 5, 128, x - 3, 256);
      ctx.stroke();
    }
  }, isGold ? 901 : 902);

  const bodyMat = makePaintedMat(skinTex, { roughness: 0.34, emissiveIntensity: 0.28 });
  const leafTex = paintFinTex(
    isGold ? '#e8a23c' : '#65bdae',
    isGold ? '#fbd87c' : '#a8e6d8',
    isGold ? '#fff8de' : '#ebfdf8',
    9,
    'rgba(255,255,255,0.62)',
    isGold ? 'rgba(168,94,24,0.28)' : 'rgba(42,116,104,0.26)',
  );
  const leafMat = makePaintedMat(leafTex, {
    roughness: 0.32,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    emissiveIntensity: 0.30,
  });
  const frondMat = makeSatinMat(isGold ? '#f7c862' : '#8ad8c8', { roughness: 0.34, emissiveIntensity: 0.26 });

  // Graceful seahorse S-curve spine (left side facing right toward center heart!)
  // Starts at long snout tip near center-top → bulbous head → arched neck → proud chest → inward tail hooking past X=0 into a heart spiral!
  const stations: LoftStation[] = [
    { pos: [-0.018, 0.140, 0.008], ry: 0.009, rz: 0.009 }, // slender snout tip
    { pos: [-0.068, 0.178, 0.008], ry: 0.014, rz: 0.013 }, // tubular snout
    { pos: [-0.098, 0.198, 0.008], ry: 0.036, rz: 0.032 }, // expressive seahorse head
    { pos: [-0.128, 0.168, 0.006], ry: 0.028, rz: 0.026 }, // arched neck
    { pos: [-0.132, 0.095, 0.005], ry: 0.044, rz: 0.038 }, // proud curved seahorse chest
    { pos: [-0.158, 0.012, 0.004], ry: 0.048, rz: 0.040 }, // plump dragon belly
    { pos: [-0.145, -0.072, 0.003], ry: 0.036, rz: 0.031 }, // lower torso
    { pos: [-0.095, -0.148, 0.002], ry: 0.024, rz: 0.022 }, // upper tail curve
    { pos: [-0.025, -0.198, 0.008], ry: 0.016, rz: 0.015 }, // crossing heart knot!
    { pos: [0.028, -0.236, 0.014], ry: 0.011, rz: 0.011 }, // spiral tail tip
    { pos: [0.056, -0.214, 0.014], ry: 0.007, rz: 0.007 }, // curled spiral end
  ];
  d.add(new THREE.Mesh(buildLoftedCurveBody(stations, 44, 18, [0, 0, 1]), bodyMat));

  // Expressive glossy jewel eye on the seahorse head
  for (const sz of [-1, 1]) {
    const eye = buildJewelEyeMesh(0.017, isGold ? '#fef08a' : '#99f6e4', '#382418');
    eye.position.set(-0.084, 0.194, 0.008 + sz * 0.028);
    eye.rotation.y = sz > 0 ? 0.25 : Math.PI - 0.25;
    d.add(eye);
  }

  // Antler-like leafy coral crown fronds fanning from top of head & arched neck!
  const crownFronds: Knot4[][] = [
    [[-0.095, 0.224, 0.008, 0.010], [-0.125, 0.275, 0.006, 0.008], [-0.158, 0.308, 0.004, 0.004]],
    [[-0.088, 0.228, 0.008, 0.009], [-0.096, 0.285, 0.008, 0.007], [-0.106, 0.322, 0.006, 0.004]],
    [[-0.072, 0.222, 0.008, 0.008], [-0.056, 0.268, 0.008, 0.006], [-0.052, 0.292, 0.006, 0.003]],
    [[-0.128, 0.185, 0.006, 0.009], [-0.175, 0.225, 0.004, 0.007], [-0.210, 0.252, 0.002, 0.003]],
    [[-0.135, 0.145, 0.005, 0.008], [-0.182, 0.172, 0.004, 0.006], [-0.214, 0.186, 0.002, 0.003]],
  ];
  for (const knots of crownFronds) {
    d.add(new THREE.Mesh(buildTaperedSweep(knots, 0.5), frondMat));
  }

  // Sweeping dramatic multi-lobed translucent leafy wing-fins (back, BOTH chest flanks & lower tail)!
  const wings: THREE.Mesh[] = [];
  const mainWingGeo = buildRibbedFanGeo({
    length: 0.185,
    spreadAngle: 1.25,
    baseHalfWidth: 0.14,
    ribs: 8,
    scallopAmt: 0.11,
    cupZ: 0.025,
  });
  const backWing = new THREE.Mesh(mainWingGeo, leafMat);
  backWing.position.set(-0.156, 0.058, 0.002);
  backWing.rotation.set(0.12, 0.14, Math.PI * 0.92);
  d.add(backWing);
  wings.push(backWing);

  const chestLeafGeo = buildRibbedFanGeo({
    length: 0.115,
    spreadAngle: 0.72,
    baseHalfWidth: 0.12,
    ribs: 5,
    scallopAmt: 0.09,
    cupZ: 0.04,
  });
  const chestLeaf = new THREE.Mesh(chestLeafGeo, leafMat);
  chestLeaf.position.set(-0.102, 0.052, 0.022);
  chestLeaf.rotation.z = -Math.PI * 0.36;
  d.add(chestLeaf);
  wings.push(chestLeaf);

  const chestLeafGeoB = buildRibbedFanGeo({
    length: 0.115,
    spreadAngle: 0.72,
    baseHalfWidth: 0.12,
    ribs: 5,
    scallopAmt: 0.09,
    cupZ: -0.04,
  });
  const chestLeafB = new THREE.Mesh(chestLeafGeoB, leafMat);
  chestLeafB.position.set(-0.102, 0.052, -0.022);
  chestLeafB.rotation.z = -Math.PI * 0.36;
  d.add(chestLeafB);
  wings.push(chestLeafB);

  const tailLeafGeo = buildRibbedFanGeo({
    length: 0.105,
    spreadAngle: 0.85,
    baseHalfWidth: 0.12,
    ribs: 5,
    scallopAmt: 0.10,
  });
  const tailLeaf = new THREE.Mesh(tailLeafGeo, leafMat);
  tailLeaf.position.set(-0.135, -0.098, 0.002);
  tailLeaf.rotation.z = Math.PI * 1.18;
  d.add(tailLeaf);
  wings.push(tailLeaf);

  return { root: d, wings };
}

export function buildTwinSeadragon3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  const goldDrag = buildHalfDragon(true);
  const jadeDrag = buildHalfDragon(false);
  jadeDrag.root.scale.x = -1; // Perfect symmetrical twin mirror forming the iconic heart!
  jadeDrag.root.position.z = -0.008; // Slight Z-offset so curled tails intertwine cleanly without Z-fighting!
  group.add(goldDrag.root, jadeDrag.root);

  let flutterPhase = 0;
  return {
    group,
    animate(dt) {
      flutterPhase = (flutterPhase + dt * 3.4) % TAU;
      goldDrag.wings[0].rotation.y = 0.14 + Math.sin(flutterPhase) * 0.24;
      jadeDrag.wings[0].rotation.y = 0.14 + Math.sin(flutterPhase + 0.5) * 0.24;
      const goldChest = Math.sin(flutterPhase * 1.3) * 0.22;
      const jadeChest = Math.sin(flutterPhase * 1.3 + 0.5) * 0.22;
      goldDrag.wings[1].rotation.y = goldChest;
      goldDrag.wings[2].rotation.y = -goldChest;
      jadeDrag.wings[1].rotation.y = jadeChest;
      jadeDrag.wings[2].rotation.y = -jadeChest;
      group.position.y = Math.sin(flutterPhase * 0.6) * 0.018;
      return { splashBurst: false, splashColor: '#99f6e4' };
    },
    animateAquarium(phase, bob, poke) {
      goldDrag.wings[0].rotation.y = 0.14 + Math.sin(phase) * (0.24 + poke * 0.22);
      jadeDrag.wings[0].rotation.y = 0.14 + Math.sin(phase + 0.5) * (0.24 + poke * 0.22);
      group.position.y = Math.sin(bob) * 0.016;
    },
  };
}

/**
 * Split-swimming Heart-Tail Leafy Seadragon pair for the Aquarium:
 * Imperial Honey-Gold & Celadon Seafoam-Jade seadragons cruise independently by default,
 * and occasionally rendezvous to lock their curled tails in a bioluminescent courtship
 * heart-knot dance (`partnerB` rotates by `Math.PI` in world — zero negative scale!).
 */
export function buildTwinSeadragonPair3D(): SplitPair3DInstance {
  const partnerA = new THREE.Group();
  const goldDrag = buildHalfDragon(true);
  goldDrag.root.position.set(0.10, 0, 0);
  partnerA.add(goldDrag.root);

  const partnerB = new THREE.Group();
  const jadeDrag = buildHalfDragon(false);
  jadeDrag.root.position.set(0.10, 0, 0);
  partnerB.add(jadeDrag.root);

  // Bioluminescent golden-seafoam courtship dance VFX centered at heart-knot (0, 0.02, 0)
  const fx = new THREE.Group();
  const auraCenter = new THREE.Group();
  auraCenter.position.set(0, 0.02, 0);
  fx.add(auraCenter);

  const haloMat = makeSatinMat('#fef08a', {
    roughness: 0.18,
    metalness: 0.26,
    emissive: '#5eead4',
    emissiveIntensity: 0.68,
    transparent: true,
    opacity: 0.64,
    depthWrite: false,
  });
  const haloRing = new THREE.Mesh(new THREE.TorusGeometry(0.215, 0.0052, 10, 48), haloMat);
  haloRing.position.set(0, 0, -0.028);
  haloRing.rotation.set(0.24, 0.10, 0);
  auraCenter.add(haloRing);

  const goldSparkMat = makeSatinMat('#fef08a', {
    roughness: 0.12,
    metalness: 0.36,
    emissive: '#fbbf24',
    emissiveIntensity: 0.78,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
  });
  const aquaSparkMat = makeSatinMat('#99f6e4', {
    roughness: 0.12,
    metalness: 0.28,
    emissive: '#2dd4bf',
    emissiveIntensity: 0.78,
    transparent: true,
    opacity: 0.94,
    depthWrite: false,
  });

  const sparkleGeo = new THREE.OctahedronGeometry(0.013, 0);
  const orbitSparkles: Array<{
    mesh: THREE.Mesh;
    baseAng: number;
    radX: number;
    radZ: number;
    baseY: number;
  }> = [];
  for (let i = 0; i < 4; i++) {
    const mesh = new THREE.Mesh(sparkleGeo, i % 2 === 0 ? goldSparkMat : aquaSparkMat);
    mesh.scale.set(0.70, 1.35, 0.70);
    auraCenter.add(mesh);
    orbitSparkles.push({
      mesh,
      baseAng: (i / 4) * TAU,
      radX: i % 2 === 0 ? 0.145 : 0.192,
      radZ: i % 2 === 0 ? 0.056 : 0.074,
      baseY: i % 2 === 0 ? -0.155 : 0.015,
    });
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

    // Smoothly slide each seadragon from centered torso pivot (+0.10) to heart-knot lock axis (0)
    const freeOffsetX = (1 - ia) * 0.10;
    goldDrag.root.position.x = freeOffsetX;
    jadeDrag.root.position.x = freeOffsetX;

    // Dreamy synchronized courtship sway (same local rotation.z tilts both symmetrically outward/inward!)
    const courtshipSway = ia * 0.045 * Math.sin(bob * 2);
    goldDrag.root.rotation.z = courtshipSway;
    jadeDrag.root.rotation.z = courtshipSway;

    // Flutter leafy back wings, BOTH symmetric chest leaves & lower tail leaf (strictly integer harmonics!)
    const backAmp = 0.22 + ia * 0.12 + pk * 0.20;
    const chestAmp = 0.18 + ia * 0.10 + pk * 0.16;
    const tailAmp = 0.16 + ia * 0.10 + pk * 0.14;

    goldDrag.wings[0].rotation.y = 0.14 + Math.sin(phase) * backAmp;
    jadeDrag.wings[0].rotation.y = 0.14 + Math.sin(phase + 0.55) * backAmp;

    const goldChest = Math.sin(phase * 2) * chestAmp;
    const jadeChest = Math.sin(phase * 2 + 0.55) * chestAmp;
    goldDrag.wings[1].rotation.y = goldChest;
    goldDrag.wings[2].rotation.y = -goldChest;
    jadeDrag.wings[1].rotation.y = jadeChest;
    jadeDrag.wings[2].rotation.y = -jadeChest;

    goldDrag.wings[3].rotation.y = Math.sin(phase + 0.9) * tailAmp;
    jadeDrag.wings[3].rotation.y = Math.sin(phase + 1.45) * tailAmp;

    // Bioluminescent golden-seafoam halo ring & 4 orbiting diamond sparkles
    fx.visible = ia > 0.03;
    if (fx.visible) {
      const fxEnv = THREE.MathUtils.smoothstep(ia, 0.03, 0.45);
      const pulse = 0.5 + 0.5 * Math.sin(bob * 2);

      const haloScale = Math.max(0.001, fxEnv * (0.94 + pulse * 0.10 + pk * 0.10));
      haloRing.scale.setScalar(haloScale);
      haloRing.rotation.x = 0.24 + Math.sin(bob * 2) * 0.06;
      haloRing.rotation.y = Math.cos(bob * 2) * 0.10;
      haloRing.rotation.z = bob;

      for (const sp of orbitSparkles) {
        const orbitAng = bob * 2 + sp.baseAng;
        sp.mesh.position.set(
          Math.cos(orbitAng) * sp.radX,
          sp.baseY + Math.sin(bob * 3 + sp.baseAng) * 0.036,
          Math.sin(orbitAng) * sp.radZ,
        );
        sp.mesh.rotation.y = bob * 3 + sp.baseAng;
        sp.mesh.rotation.z = Math.sin(bob * 2 + sp.baseAng) * 0.32;
        const twinkle = 0.65 + 0.45 * (0.5 + 0.5 * Math.sin(bob * 3 + sp.baseAng));
        const sc = Math.max(0.001, fxEnv * (twinkle + pk * 0.24));
        sp.mesh.scale.set(0.70 * sc, 1.35 * sc, 0.70 * sc);
      }

      const glowBase = 0.56 + pulse * 0.26 + nt * 0.58 + pk * 0.34;
      haloMat.emissiveIntensity = glowBase;
      haloMat.opacity = 0.64 * fxEnv;
      goldSparkMat.emissiveIntensity = glowBase + 0.24;
      goldSparkMat.opacity = 0.94 * fxEnv;
      aquaSparkMat.emissiveIntensity = glowBase + 0.24;
      aquaSparkMat.opacity = 0.94 * fxEnv;
    }
  };

  animatePair(0, 0, 0, 0, 0);

  return {
    partnerA,
    partnerB,
    fx,
    interactHalfSep: 0.0,
    interactZBias: 0.0,
    animatePair,
  };
}

// Shared hand-painted iridescent rainbow Mother-of-Pearl nacre texture!
function paintPearlNacreTex(seed = 1001): THREE.CanvasTexture {
  return paintCanvasTex(512, 512, (ctx, rand) => {
    const g = ctx.createRadialGradient(256, 440, 24, 256, 256, 360);
    g.addColorStop(0.0, '#fff7ed');
    g.addColorStop(0.32, '#fce7f3');
    g.addColorStop(0.58, '#ede9fe');
    g.addColorStop(0.80, '#e0f2fe');
    g.addColorStop(1.0, '#f3d5dc');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);

    // 9 radial iridescent pearlescent flute shading beams
    for (let i = 0; i < 9; i++) {
      const x = (i + 0.5) * (512 / 9);
      const beamCol =
        i % 3 === 0 ? '#fbcfe8' : i % 3 === 1 ? '#bae6fd' : '#fde68a';
      paintMist(ctx, x, 240, 62, beamCol, 0.34);
      ctx.strokeStyle = 'rgba(182,148,168,0.34)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(256, 512);
      ctx.lineTo(i * (512 / 9), 0);
      ctx.stroke();
    }
    // Delicate warm rose-gold outer scalloped lip contour + sparkles
    ctx.strokeStyle = 'rgba(180,136,130,0.52)';
    ctx.lineWidth = 10;
    ctx.strokeRect(0, 0, 512, 16);
    for (let i = 0; i < 36; i++) {
      paintStar4(ctx, 30 + rand() * 452, 40 + rand() * 380, 4 + rand() * 7, '#ffffff');
    }
  }, seed);
}

// Shared sculpted golden cat-ear bezel + faceted Obsidian Black / Amber Citrine gemstone!
function buildCatEarGemstoneMesh(
  goldMat: THREE.Material,
  isObsidian: boolean,
  earScale = 1,
): THREE.Group {
  const ear = new THREE.Group();
  const bezelPts: Knot4[] = [
    [-0.036, 0, 0, 0.0075],
    [-0.028, 0.056, 0, 0.0072],
    [0, 0.088, 0, 0.0072],
    [0.028, 0.056, 0, 0.0072],
    [0.036, 0, 0, 0.0075],
    [0, -0.006, 0, 0.0075],
    [-0.036, 0, 0, 0.0075],
  ];
  ear.add(new THREE.Mesh(buildTaperedSweep(bezelPts, 1, 24, 8), goldMat));

  const gemTex = paintCanvasTex(128, 128, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 128, 128);
    if (isObsidian) {
      g.addColorStop(0.0, '#64748b');
      g.addColorStop(0.32, '#2d354c');
      g.addColorStop(0.68, '#161b2e');
      g.addColorStop(1.0, '#475569');
    } else {
      g.addColorStop(0.0, '#fef08a');
      g.addColorStop(0.35, '#f59e0b');
      g.addColorStop(0.72, '#d97706');
      g.addColorStop(1.0, '#fde047');
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = isObsidian ? 'rgba(226,232,240,0.42)' : 'rgba(255,253,235,0.68)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(64, 6);
    ctx.lineTo(28, 64);
    ctx.lineTo(64, 122);
    ctx.lineTo(100, 64);
    ctx.closePath();
    ctx.moveTo(28, 64);
    ctx.lineTo(100, 64);
    ctx.stroke();
    paintStar4(ctx, 46, 38, 16, '#ffffff');
  });
  const gemGeo = new THREE.OctahedronGeometry(0.034, 1);
  gemGeo.scale(0.84, 1.32, 0.52);
  const gem = new THREE.Mesh(
    gemGeo,
    makePaintedMat(gemTex, {
      roughness: 0.08,
      metalness: isObsidian ? 0.36 : 0.25,
      emissiveIntensity: isObsidian ? 0.48 : 0.58,
    }),
  );
  gem.position.set(0, 0.040, 0.004);
  ear.add(gem);
  if (earScale !== 1) ear.scale.setScalar(earScale);
  return ear;
}

// =============================================================================
// 10. 👑 羁绊双子王冠 (Twin-Cat Bond Crown) — exact match to 10_twin_bond_crown.png
//     Sculptural 9-fluted iridescent Mother-of-Pearl giant clamshell cradling an
//     ornate filigree royal gold crown with pearl-beaded band, twin faceted pear-cut
//     obsidian & warm amber cat-ear gemstones & glowing central heart diamond!
// =============================================================================
export function buildTwinBondCrown3D(): CoopCatch3DInstance {
  const group = new THREE.Group();

  const pearlTex = paintPearlNacreTex(1001);
  const pearlMat = makePaintedMat(pearlTex, {
    roughness: 0.20,
    metalness: 0.22,
    emissiveIntensity: 0.34,
    side: THREE.DoubleSide,
  });

  // Sculptural 9-Fluted Giant Scallop Clamshell (upper fan shell + cupped lower bowl shell!)
  const buildFlutedShellValve = (isUpper: boolean): THREE.Mesh => {
    const geo = buildSurface(20, 48, (s, t) => {
      // s = 0 (hinge) .. 1 (wavy scalloped outer rim), t = 0..1 across fan angle
      const u = t * 2 - 1; // -1..1
      const fanAng = u * Math.PI * 0.56;
      const fluteWave = Math.cos(u * Math.PI * 9) * 0.5 + 0.5;
      const rimScallop = 1 + 0.052 * fluteWave * Math.pow(s, 1.8);
      const r = (0.036 + s * 0.205) * rimScallop;
      const x = Math.sin(fanAng) * r * 1.10;
      const bowl = Math.sin(s * Math.PI) * 0.068 + fluteWave * 0.015 * Math.sin(s * Math.PI);
      if (isUpper) {
        const y = -0.052 + Math.cos(fanAng) * r * 0.96;
        const z = -0.068 - bowl * 0.85 + s * 0.045;
        return [x, y, z, t, 1 - s];
      } else {
        const y = -0.058 - bowl * 0.65 - (1 - Math.cos(fanAng)) * 0.018;
        const z = -0.048 + Math.cos(fanAng) * r * 0.95;
        return [x, y, z, t, 1 - s];
      }
    });
    return new THREE.Mesh(geo, pearlMat);
  };
  group.add(buildFlutedShellValve(true), buildFlutedShellValve(false));

  // ── Ornate Filigree Royal Gold Crown with Twin Cat-Ear Gems & Center Heart Diamond ──
  const crown = new THREE.Group();
  crown.position.set(0, -0.032, 0.036);

  const goldMat = makeSatinMat('#f2bf48', {
    roughness: 0.22,
    metalness: 0.78,
    emissive: '#b47412',
    emissiveIntensity: 0.26,
  });
  const pearlBeadMat = makeSatinMat('#fffdf7', {
    roughness: 0.14,
    metalness: 0.15,
    emissive: '#fef3c7',
    emissiveIntensity: 0.34,
  });

  // Sculpted tapered royal gold crown base band + beaded pearl rim
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.106, 0.032, 32, 1, true), goldMat);
  band.material.side = THREE.DoubleSide;
  const lowerRim = new THREE.Mesh(new THREE.TorusGeometry(0.107, 0.0085, 10, 32), goldMat);
  lowerRim.rotation.x = Math.PI * 0.5;
  lowerRim.position.y = -0.014;
  const upperRim = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.0075, 10, 32), goldMat);
  upperRim.rotation.x = Math.PI * 0.5;
  upperRim.position.y = 0.016;
  crown.add(band, lowerRim, upperRim);

  // Luminous mini pearls studded evenly around the gold base band
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0072, 10, 8), pearlBeadMat);
    bead.position.set(Math.sin(a) * 0.116, 0.001, Math.cos(a) * 0.116);
    crown.add(bead);
  }

  // Ornate golden scrollwork arches circling the crown gallery!
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + Math.PI / 8;
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.026, 0.0055, 8, 16, Math.PI), goldMat);
    arch.position.set(Math.sin(a) * 0.114, 0.022, Math.cos(a) * 0.114);
    arch.rotation.y = a;
    crown.add(arch);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.0085, 10, 8), goldMat);
    finial.position.set(Math.sin(a) * 0.116, 0.052, Math.cos(a) * 0.116);
    crown.add(finial);
  }

  // Center filigree heart cradle + multi-faceted glowing Heart Diamond + top diamond crest!
  const centerCradle = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.0065, 8, 20), goldMat);
  centerCradle.position.set(0, 0.054, 0.114);
  const centerCrest = new THREE.Mesh(new THREE.OctahedronGeometry(0.018, 0), goldMat);
  centerCrest.scale.set(0.75, 1.35, 0.55);
  centerCrest.position.set(0, 0.106, 0.112);
  const heartDiamond = new THREE.Mesh(
    buildPlumpHeartGeo(0.044, 0.018),
    makeSatinMat('#ffffff', {
      roughness: 0.06,
      metalness: 0.18,
      emissive: '#fef9c3',
      emissiveIntensity: 0.72,
    }),
  );
  heartDiamond.position.set(0, 0.054, 0.120);
  crown.add(centerCradle, centerCrest, heartDiamond);

  // Twin Sculpted Cat-Ear Gemstones: Left Faceted Obsidian Black + Right Faceted Warm Amber Citrine!
  const leftEar = buildCatEarGemstoneMesh(goldMat, true, 1);
  leftEar.position.set(-0.072, 0.036, 0.092);
  leftEar.rotation.set(-0.08, -0.52, 0.24);
  const rightEar = buildCatEarGemstoneMesh(goldMat, false, 1);
  rightEar.position.set(0.072, 0.036, 0.092);
  rightEar.rotation.set(-0.08, 0.52, -0.24);
  crown.add(leftEar, rightEar);

  group.add(crown);

  // Orbiting fairy golden 4-point star sparkles
  const sparkleGroup = new THREE.Group();
  const spMat = new THREE.MeshBasicMaterial({ color: '#fef9c3' });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const sp = new THREE.Mesh(new THREE.OctahedronGeometry(0.012, 0), spMat);
    sp.scale.set(0.65, 1.5, 0.65);
    sp.position.set(Math.cos(a) * 0.22, 0.04 + (i % 3) * 0.055, Math.sin(a) * 0.14);
    sparkleGroup.add(sp);
  }
  group.add(sparkleGroup);

  let spinPhase = 0;
  let floatPhase = 0;

  return {
    group,
    animate(dt) {
      spinPhase = (spinPhase + dt * 1.15) % TAU;
      floatPhase = (floatPhase + dt * 2.4) % TAU;
      crown.position.y = -0.032 + Math.sin(floatPhase) * 0.012;
      sparkleGroup.rotation.y = spinPhase;
      heartDiamond.scale.setScalar(0.96 + Math.sin(floatPhase * 2) * 0.08);
      return { splashBurst: false, splashColor: '#fef08a' };
    },
    animateAquarium(_phase, bob, poke) {
      crown.position.y = -0.032 + Math.sin(bob) * (0.014 + poke * 0.018);
      sparkleGroup.rotation.y = bob;
    },
  };
}

/**
 * Wearable 3D Pearl Shell Twin-Cat Crown calibrated to `buildRoyalCrown3D(scale)`'s
 * exact head-mount proportions (`WEARABLE_CROWN_CALIBRATION`: base circlet radius `~0.178`,
 * sitting flush on `y = 0`, scaled by `scale`).
 * Features the ornate filigree gold band, pearl beads, scrollwork arches, central heart diamond,
 * twin Obsidian & Amber cat-ear gemstones (~1.56x), plus a delicate translucent iridescent
 * Mother-of-Pearl fluted shell crest halo fanning gracefully BEHIND the crown (`z < -0.02`)!
 */
export function buildWearableTwinShellCrown3D(scale = 1.26): THREE.Group {
  const group = new THREE.Group();

  const goldMat = makeSatinMat('#f4c14a', {
    roughness: 0.22,
    metalness: 0.78,
    emissive: '#b47412',
    emissiveIntensity: 0.28,
  });
  const pearlBeadMat = makeSatinMat('#fffdf7', {
    roughness: 0.14,
    metalness: 0.15,
    emissive: '#fef3c7',
    emissiveIntensity: 0.36,
  });
  const innerSilkMat = makeSatinMat('#fdf2f8', {
    roughness: 0.42,
    metalness: 0.06,
    emissive: '#fbcfe8',
    emissiveIntensity: 0.24,
  });

  // Solid-walled flared royal golden base circlet sitting flush on y = 0 (base radius ~0.178)
  const bandProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.162, 0.0),
    new THREE.Vector2(0.178, 0.0),
    new THREE.Vector2(0.184, 0.030),
    new THREE.Vector2(0.191, 0.060),
    new THREE.Vector2(0.174, 0.060),
    new THREE.Vector2(0.167, 0.030),
    new THREE.Vector2(0.162, 0.0),
  ];
  group.add(new THREE.Mesh(new THREE.LatheGeometry(bandProfile, 32), goldMat));

  const lowerRim = new THREE.Mesh(new THREE.TorusGeometry(0.178, 0.011, 10, 32), goldMat);
  lowerRim.rotation.x = Math.PI * 0.5;
  lowerRim.position.y = 0.009;
  const upperRim = new THREE.Mesh(new THREE.TorusGeometry(0.189, 0.0095, 10, 32), goldMat);
  upperRim.rotation.x = Math.PI * 0.5;
  upperRim.position.y = 0.060;
  group.add(lowerRim, upperRim);

  // Soft pearl-blush inner cushion cap nested inside the band
  const innerCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.170, 22, 12, 0, TAU, 0, Math.PI * 0.52),
    innerSilkMat,
  );
  innerCap.scale.set(1, 0.40, 1);
  innerCap.position.y = 0.016;
  group.add(innerCap);

  // 12 luminous mini pearls studded evenly around the golden base band
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU;
    const bead = new THREE.Mesh(new THREE.SphereGeometry(0.0115, 10, 8), pearlBeadMat);
    bead.position.set(Math.sin(a) * 0.186, 0.033, Math.cos(a) * 0.186);
    group.add(bead);
  }

  // 8 ornate golden scrollwork arches + finial orbs circling the crown gallery
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + Math.PI / 8;
    const arch = new THREE.Mesh(new THREE.TorusGeometry(0.041, 0.0085, 8, 16, Math.PI), goldMat);
    arch.position.set(Math.sin(a) * 0.182, 0.066, Math.cos(a) * 0.182);
    arch.rotation.y = a;
    group.add(arch);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.013, 10, 8), goldMat);
    finial.position.set(Math.sin(a) * 0.185, 0.112, Math.cos(a) * 0.185);
    group.add(finial);
  }

  // Center filigree heart cradle + glowing Heart Diamond + top diamond crest on front (+Z)
  const centerCradle = new THREE.Mesh(new THREE.TorusGeometry(0.056, 0.010, 10, 24), goldMat);
  centerCradle.position.set(0, 0.114, 0.182);
  const centerCrest = new THREE.Mesh(new THREE.OctahedronGeometry(0.028, 0), goldMat);
  centerCrest.scale.set(0.75, 1.35, 0.55);
  centerCrest.position.set(0, 0.196, 0.178);
  const heartDiamond = new THREE.Mesh(
    buildPlumpHeartGeo(0.068, 0.026),
    makeSatinMat('#ffffff', {
      roughness: 0.06,
      metalness: 0.18,
      emissive: '#fef9c3',
      emissiveIntensity: 0.78,
    }),
  );
  heartDiamond.position.set(0, 0.114, 0.192);
  group.add(centerCradle, centerCrest, heartDiamond);

  // Twin Sculpted Cat-Ear Gemstones (~1.56x): Left Faceted Obsidian Black + Right Faceted Amber Citrine
  const leftEar = buildCatEarGemstoneMesh(goldMat, true, 1.56);
  leftEar.position.set(-0.112, 0.084, 0.144);
  leftEar.rotation.set(-0.08, -0.52, 0.24);
  const rightEar = buildCatEarGemstoneMesh(goldMat, false, 1.56);
  rightEar.position.set(0.112, 0.084, 0.144);
  rightEar.rotation.set(-0.08, 0.52, -0.24);
  group.add(leftEar, rightEar);

  // Delicate translucent iridescent 9-fluted Mother-of-Pearl shell crest halo fanning BEHIND crown (z < -0.02)
  // Zero bottom clamshell so the cat's forehead & eyes stay 100% clear!
  const shellHaloTex = paintPearlNacreTex(1002);
  const shellHaloMat = makePaintedMat(shellHaloTex, {
    roughness: 0.16,
    metalness: 0.22,
    emissiveIntensity: 0.42,
    transparent: true,
    opacity: 0.86,
    side: THREE.DoubleSide,
    depthWrite: true,
  });
  const shellHaloGeo = buildSurface(18, 44, (s, t) => {
    const u = t * 2 - 1; // -1..1 across crest fan
    const fanAng = u * Math.PI * 0.50;
    const fluteWave = Math.cos(u * Math.PI * 9) * 0.5 + 0.5;
    const rimScallop = 1 + 0.062 * fluteWave * Math.pow(s, 1.6);
    const r = (0.048 + s * 0.232) * rimScallop;
    const x = Math.sin(fanAng) * r * 1.08;
    const y = 0.046 + Math.cos(fanAng) * r * 1.02;
    const cup = Math.sin(s * Math.PI) * 0.032 + fluteWave * 0.012 * Math.sin(s * Math.PI);
    // Strictly behind crown (z <= -0.10 everywhere, tilted gracefully back!)
    const z = -0.145 - s * 0.085 - cup + (1 - Math.cos(fanAng)) * 0.040;
    return [x, y, z, t, 1 - s];
  });
  group.add(new THREE.Mesh(shellHaloGeo, shellHaloMat));

  // Delicate golden rear shell clasp fusing the halo hinge onto the back of the crown band
  const rearClasp = new THREE.Mesh(new THREE.SphereGeometry(0.032, 14, 10), goldMat);
  rearClasp.scale.set(1.45, 0.85, 0.65);
  rearClasp.position.set(0, 0.056, -0.168);
  group.add(rearClasp);

  group.scale.setScalar(scale);
  return group;
}
