import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false },
});
after(() => vite.close());

function makeFakeCanvas2DContext() {
  const gradient = { addColorStop() {} };
  const target = {
    canvas: null,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '16px sans-serif',
    textAlign: 'center',
    textBaseline: 'middle',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: (text) => ({ width: String(text ?? '').length * 14 }),
  };
  return new Proxy(target, {
    get(obj, prop) {
      if (prop in obj) return obj[prop];
      return () => {};
    },
  });
}

function installFakeCanvasDom() {
  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      if (tag !== 'canvas') throw new Error(`Unexpected tag: ${tag}`);
      const ctx = makeFakeCanvas2DContext();
      const canvas = {
        width: 0,
        height: 0,
        getContext() {
          ctx.canvas = canvas;
          return ctx;
        },
      };
      return canvas;
    },
  };
  return () => {
    globalThis.document = prevDocument;
  };
}

function buildContourOutlineSamplePts(bodyChubbiness) {
  const mix = (a, b, t) => a + (b - a) * t;
  const hw = 1.0;
  const jawSq = 0.0;
  const chubby = bodyChubbiness;
  const BODY_H = 1.98;
  const ctrlPts = [
    [0.0, 0.0],
    [0.46 * mix(1, chubby, 0.65), 0.006],
    [0.60 * chubby, 0.06],
    [0.74 * chubby, 0.19],
    [0.80 * chubby, 0.43],
    [0.76 * chubby, 0.67],
    [0.68 * chubby, 0.91],
    [0.60 * mix(chubby, hw, 0.25), 1.12],
    [0.57 * mix(chubby, hw, 0.55) * (1 + jawSq * 0.06), 1.32],
    [0.65 * hw * (1 + jawSq * 0.05), 1.50],
    [0.61 * hw * (1 + jawSq * 0.08), 1.69],
    [0.52 * hw * (1 + jawSq * 0.18), 1.87],
    [0.34 * hw * (1 + jawSq * 0.38), 1.948 - jawSq * 0.018],
    [0.0, BODY_H - jawSq * 0.022],
  ];
  const bodyCurve = new THREE.CatmullRomCurve3(
    ctrlPts.map(([r, y]) => new THREE.Vector3(r, y, 0)),
    false,
    'centripetal',
  );
  return bodyCurve.getSpacedPoints(360);
}

test('#181 / PR #221: 3D name-tag strap matches ordinary collar scale without double bodyChubbiness scaling', async () => {
  const restoreDom = installFakeCanvasDom();
  try {
    const { CatNameTag3D } = await vite.ssrLoadModule('/src/catNameTag3d.ts');
    const { KuroCatEngine3D } = await vite.ssrLoadModule('/src/catEngine3d.ts');

    const collarY = 1.24;
    const defaultPts = buildContourOutlineSamplePts(1.0);
    const engine = Object.assign(Object.create(KuroCatEngine3D.prototype), {
      collarY,
      outlineSamplePts: defaultPts,
      headMount: new THREE.Group(),
      collarGroup: new THREE.Group(),
      redRibbonGroup: null,
      bellGroup: new THREE.Group(),
      bend: { x: 0.04, z: -0.02, squash: 0.01, bellySwell: 0.0 },
      headRot: { pitch: 0.08, yaw: 0, roll: 0 },
      sleepAmt: 0,
      scruffAmt: 0,
      scruffSwing: 0,
    });
    engine.collarGroup.visible = true;
    engine.collarR = engine.radiusAtY(collarY);

    const nameTag3d = new CatNameTag3D(engine.collarR);
    engine.nameTag3d = nameTag3d;

    for (const strapStyle of ['red', 'steelchain']) {
      nameTag3d.setConfig({
        enabled: true,
        name: '黑仔',
        strap: strapStyle,
        material: 'silver',
        withBell: true,
      });

      const strap = nameTag3d.collarTagRoot.children[0];
      assert.ok(strap, 'CatNameTag3D must mount strapGroup as first child of collarTagRoot');

      for (const bodyChubbiness of [1.22, 0.8, 1.0]) {
        engine.outlineSamplePts = buildContourOutlineSamplePts(bodyChubbiness);
        engine.currentContour = { bodyChubbiness };

        engine.placeHeadAndCollar(1 / 60);
        engine.updateNameTag3D(1 / 60);

        const ordinaryCollar = engine.collarGroup;
        assert.equal(
          strap.scale.x,
          ordinaryCollar.scale.x,
          `strap.scale.x must equal ordinaryCollar.scale.x at bodyChubbiness=${bodyChubbiness} (${strapStyle})`,
        );
        assert.equal(
          strap.scale.z,
          ordinaryCollar.scale.z,
          `strap.scale.z must equal ordinaryCollar.scale.z at bodyChubbiness=${bodyChubbiness} (${strapStyle})`,
        );
        assert.equal(strap.scale.y, 1);

        // Guard explicitly against regression to double-scaling by bodyChubbiness
        if (bodyChubbiness !== 1.0) {
          assert.ok(
            Math.abs(strap.scale.x - ordinaryCollar.scale.x * bodyChubbiness) > 0.05,
            `strap must not be double-scaled by bodyChubbiness=${bodyChubbiness}`,
          );
        }
      }
    }

    nameTag3d.dispose();
  } finally {
    restoreDom();
  }
});
