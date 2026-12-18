import * as THREE from 'three';
import type { CoopFishingCatchId, FishingSceneId } from './fishingTypes';
import {
  buildKissingGourami3D,
  buildSunfish3D,
  buildSushiBoat3D,
  buildTwinJellyfish3D,
  buildYinYangKoi3D,
} from './coopFishModelsA';
import {
  buildDuplexHermitCrab3D,
  buildStarlightWhale3D,
  buildTwinBondCrown3D,
  buildTwinElectricEel3D,
  buildTwinSeadragon3D,
  buildWearableTwinShellCrown3D,
} from './coopFishModelsB';
import { ensureStudioCoopSprites, getStudioCoopCanvas } from './coopFishSpriteStudio';
import {
  COOP_FISH_DESIGN_META,
  registerCoopFishSpriteUrlProvider,
  type CoopFishDesignMeta,
} from './coopFishMeta';
import {
  resolveCoopExclusiveUpgrade,
  resolveDualFishingVictoryCatch,
  rollDualFishingBite,
  type CoopCatchRollContext,
} from './coopFishingLoot';

export {
  buildWearableTwinShellCrown3D,
  ensureStudioCoopSprites,
  COOP_FISH_DESIGN_META,
  resolveCoopExclusiveUpgrade,
  resolveDualFishingVictoryCatch,
  rollDualFishingBite,
};
export type { CoopFishDesignMeta, CoopCatchRollContext };

const TAU = Math.PI * 2;

export interface CoopCatch3DInstance {
  group: THREE.Group;
  animate(dt: number): { splashBurst: boolean; splashColor: string };
  animateAquarium(
    phase: number,
    bob: number,
    poke: number,
    night: number,
    moveAmt?: number,
    moveDir?: number,
  ): void;
}


// =============================================================================
// PART 1: 10 MASTER-SCULPTED PURE-CODE 3D MODELS (Parametric Loft + Watercolor Textures)
// =============================================================================

const COOP_MODEL_HERO_CALIBRATION: Record<
  CoopFishingCatchId,
  { scale: number; tiltX?: number; offsetY?: number }
> = {
  yin_yang_koi: { scale: 1.24, offsetY: 0.01 },
  kissing_gourami: { scale: 1.12, offsetY: -0.01 },
  twin_jellyfish: { scale: 1.22, offsetY: 0.03 },
  sunfish: { scale: 1.24, offsetY: 0.01 },
  sushi_boat: { scale: 1.38, tiltX: 0.42, offsetY: -0.02 },
  twin_electric_eel: { scale: 1.28, offsetY: 0.01 },
  duplex_hermit_crab: { scale: 1.18, offsetY: -0.03 },
  starlight_whale: { scale: 1.18, offsetY: -0.01 },
  twin_seadragon: { scale: 1.18, offsetY: 0.0 },
  twin_bond_crown: { scale: 1.32, tiltX: 0.16, offsetY: -0.02 },
};

export function buildCoopCatch3D(id: CoopFishingCatchId): CoopCatch3DInstance {
  let raw: CoopCatch3DInstance;
  switch (id) {
    case 'yin_yang_koi':
      raw = buildYinYangKoi3D();
      break;
    case 'kissing_gourami':
      raw = buildKissingGourami3D();
      break;
    case 'twin_jellyfish':
      raw = buildTwinJellyfish3D();
      break;
    case 'sunfish':
      raw = buildSunfish3D();
      break;
    case 'sushi_boat':
      raw = buildSushiBoat3D();
      break;
    case 'twin_electric_eel':
      raw = buildTwinElectricEel3D();
      break;
    case 'duplex_hermit_crab':
      raw = buildDuplexHermitCrab3D();
      break;
    case 'starlight_whale':
      raw = buildStarlightWhale3D();
      break;
    case 'twin_seadragon':
      raw = buildTwinSeadragon3D();
      break;
    case 'twin_bond_crown':
      raw = buildTwinBondCrown3D();
      break;
  }
  const cal = COOP_MODEL_HERO_CALIBRATION[id];
  const outer = new THREE.Group();
  raw.group.scale.setScalar(cal.scale);
  if (cal.tiltX) raw.group.rotation.x = cal.tiltX;
  if (cal.offsetY) raw.group.position.y = cal.offsetY;
  outer.add(raw.group);
  return {
    group: outer,
    animate: (dt) => raw.animate(dt),
    animateAquarium: (phase, bob, poke, night, moveAmt, moveDir) =>
      raw.animateAquarium(phase, bob, poke, night, moveAmt, moveDir),
  };
}

// =============================================================================
// PART 2: PURE-CODE STORYBOOK 2D SPRITE & ICON RENDERER (Zero .webp files!)
// =============================================================================

function draw2DEye(c: CanvasRenderingContext2D, x: number, y: number, r: number, blush?: string): void {
  if (blush) {
    c.fillStyle = blush;
    c.beginPath();
    c.ellipse(x + r * 1.0, y + r * 1.15, r * 1.25, r * 0.72, 0, 0, TAU);
    c.fill();
  }
  c.fillStyle = '#1f1926';
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();
  c.fillStyle = '#ffffff';
  c.beginPath();
  c.arc(x - r * 0.32, y - r * 0.34, r * 0.36, 0, TAU);
  c.fill();
}

function draw2DHeart(c: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  c.save();
  c.translate(x, y);
  c.fillStyle = fill;
  c.strokeStyle = 'rgba(159, 18, 57, 0.34)';
  c.lineWidth = Math.max(0.9, r * 0.12);
  c.beginPath();
  c.moveTo(0, r * 0.78);
  c.bezierCurveTo(-r * 1.15, r * 0.05, -r * 1.1, -r * 0.92, -r * 0.45, -r * 0.92);
  c.bezierCurveTo(-r * 0.12, -r * 0.92, 0, -r * 0.58, 0, -r * 0.42);
  c.bezierCurveTo(0, -r * 0.58, r * 0.12, -r * 0.92, r * 0.45, -r * 0.92);
  c.bezierCurveTo(r * 1.1, -r * 0.92, r * 1.15, r * 0.05, 0, r * 0.78);
  c.closePath();
  c.fill();
  c.stroke();
  c.restore();
}

/**
 * Draws a crisp, hand-crafted storybook watercolor vector sprite centered at `(0, 0)`
 * within radius `~100` (scaled cleanly to any canvas size: 32px mini icon -> 256px aquarium sprite!).
 */
export function drawCoopFish2D(
  c: CanvasRenderingContext2D,
  id: CoopFishingCatchId,
  radiusPx = 100,
): void {
  c.save();
  const s = radiusPx / 100;
  c.scale(s, s);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  const outline = 'rgba(74, 52, 68, 0.34)';

  if (id === 'yin_yang_koi') {
    // Two separated Obsidian-Gold & Pearl-Sakura koi swimming intertwined forward (facing left -X!)
    const drawForwardKoi = (dark: boolean, ox: number, oy: number, tilt: number, sc: number) => {
      c.save();
      c.translate(ox, oy);
      c.rotate(tilt);
      c.scale(sc, sc);
      c.strokeStyle = outline;
      c.lineWidth = 1.6;

      // Flowing forked double-lobed veil tail on +X (right)
      c.fillStyle = dark ? '#d99b38' : '#fbd8cf';
      c.beginPath();
      c.moveTo(32, 0);
      c.bezierCurveTo(50, -24, 72, -30, 82, -16);
      c.quadraticCurveTo(64, -4, 58, 0);
      c.quadraticCurveTo(64, 4, 82, 16);
      c.bezierCurveTo(72, 30, 50, 24, 32, 0);
      c.closePath();
      c.fill();
      c.stroke();

      // Graceful flowing dorsal veil crest along top (-Y)
      c.fillStyle = dark ? '#eab354' : '#fde8e2';
      c.beginPath();
      c.moveTo(-26, -15);
      c.bezierCurveTo(-6, -34, 22, -30, 34, -10);
      c.quadraticCurveTo(10, -14, -26, -15);
      c.closePath();
      c.fill();
      c.stroke();

      // Sleek tapered koi body facing left (-X)
      const g = c.createLinearGradient(-56, -18, 36, 20);
      g.addColorStop(0, dark ? '#383c4c' : '#fffcf8');
      g.addColorStop(0.55, dark ? '#222532' : '#fdeee6');
      g.addColorStop(1, dark ? '#14161f' : '#f5d8cb');
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(-58, 2);
      c.bezierCurveTo(-48, -20, -4, -22, 36, -5);
      c.quadraticCurveTo(42, 0, 36, 5);
      c.bezierCurveTo(-4, 22, -48, 20, -58, 2);
      c.closePath();
      c.fill();
      c.stroke();

      // Golden scale shimmer flecks on dark koi / delicate sakura highlights on pearl koi
      c.fillStyle = dark ? 'rgba(246,190,88,0.55)' : 'rgba(252,165,165,0.34)';
      for (const [fx, fy, fr] of [
        [-12, -6, 6.2],
        [4, -3, 5.4],
        [18, 0, 4.6],
      ] as const) {
        c.beginPath();
        c.ellipse(fx, fy, fr, fr * 0.65, -0.15, 0, TAU);
        c.fill();
      }

      // Sweeping translucent veil pectoral fin
      c.fillStyle = dark ? '#eab354' : '#fbd5cd';
      c.beginPath();
      c.moveTo(-22, 10);
      c.bezierCurveTo(-12, 30, 10, 32, 18, 18);
      c.quadraticCurveTo(0, 14, -22, 10);
      c.closePath();
      c.fill();
      c.stroke();

      // Delicate curving koi barbel near snout (-X)
      c.strokeStyle = dark ? '#b58845' : '#e0a99b';
      c.lineWidth = 2.0;
      c.beginPath();
      c.moveTo(-54, 6);
      c.quadraticCurveTo(-46, 18, -36, 17);
      c.stroke();

      draw2DEye(c, -40, -1, 5.2, dark ? 'rgba(251,191,36,0.35)' : 'rgba(251,113,133,0.42)');
      c.restore();
    };

    // Subtle luminous braided current ribbon connecting both separated koi
    c.save();
    c.strokeStyle = 'rgba(254,240,138,0.38)';
    c.lineWidth = 3.2;
    c.beginPath();
    c.moveTo(-64, 4);
    c.bezierCurveTo(-24, -24, 24, 24, 68, -4);
    c.stroke();
    c.restore();

    // Upper-rear Pearl-Sakura koi weaving over + Lower-front Obsidian-Gold koi weaving ahead
    drawForwardKoi(false, 10, -32, 0.10, 0.88);
    drawForwardKoi(true, -10, 30, -0.10, 0.90);
  } else if (id === 'kissing_gourami') {
    const drawGourami = (left: boolean) => {
      c.save();
      if (!left) c.scale(-1, 1);
      // Tail + dorsal fin
      c.fillStyle = left ? '#f472b6' : '#f59e0b';
      c.strokeStyle = outline;
      c.lineWidth = 1.6;
      c.beginPath();
      c.moveTo(-66, 4);
      c.lineTo(-92, -20);
      c.quadraticCurveTo(-84, 4, -92, 26);
      c.closePath();
      c.fill();
      c.stroke();
      // Chubby body
      const g = c.createRadialGradient(-36, -6, 6, -34, 4, 42);
      g.addColorStop(0, left ? '#ffd6e7' : '#fff3c4');
      g.addColorStop(1, left ? '#f48fb1' : '#f7c260');
      c.fillStyle = g;
      c.beginPath();
      c.ellipse(-38, 6, 36, 28, 0, 0, TAU);
      c.fill();
      c.stroke();
      // Puckered kiss lip
      c.fillStyle = '#fb7185';
      c.beginPath();
      c.arc(-3, 8, 5.5, 0, TAU);
      c.fill();
      c.stroke();
      draw2DEye(c, -18, 0, 6.2, 'rgba(244,114,182,0.42)');
      c.restore();
    };
    drawGourami(true);
    drawGourami(false);
    draw2DHeart(c, -8, -32, 11, '#fb7185');
    draw2DHeart(c, 12, -52, 8.5, '#f9a8d4');
  } else if (id === 'twin_jellyfish') {
    const drawJ = (cx: number, cy: number, sc: number, domeTop: string, domeBot: string) => {
      c.save();
      c.translate(cx, cy);
      c.scale(sc, sc);
      c.strokeStyle = outline;
      c.lineWidth = 1.6;
      // Tentacles
      for (const tx of [-28, -12, 4, 20, 32]) {
        c.strokeStyle = domeBot;
        c.lineWidth = 4.5;
        c.beginPath();
        c.moveTo(tx, 10);
        c.bezierCurveTo(tx - 10, 42, tx + 12, 62, tx - 4, 88);
        c.stroke();
      }
      // Dome
      const g = c.createRadialGradient(-10, -28, 8, 0, -10, 52);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.35, domeTop);
      g.addColorStop(1, domeBot);
      c.fillStyle = g;
      c.strokeStyle = outline;
      c.lineWidth = 1.6;
      c.beginPath();
      c.arc(0, 0, 44, Math.PI, 0);
      c.quadraticCurveTo(44, 16, 0, 14);
      c.quadraticCurveTo(-44, 16, -44, 0);
      c.closePath();
      c.fill();
      c.stroke();
      draw2DEye(c, -14, -6, 5.2, 'rgba(244,114,182,0.4)');
      draw2DEye(c, 14, -6, 5.2, 'rgba(244,114,182,0.4)');
      c.strokeStyle = 'rgba(74, 52, 68, 0.56)';
      c.lineWidth = 1.8;
      c.beginPath();
      c.arc(0, -1, 6, 0.15 * Math.PI, 0.85 * Math.PI);
      c.stroke();
      c.restore();
    };
    drawJ(-32, -16, 0.92, '#ddd6fe', '#a78bfa');
    drawJ(34, 2, 0.80, '#fce7f3', '#f472b6');
  } else if (id === 'sunfish') {
    c.strokeStyle = outline;
    c.lineWidth = 1.6;
    // Tall dorsal & anal fins
    c.fillStyle = '#7da5be';
    c.beginPath();
    c.moveTo(6, -54);
    c.quadraticCurveTo(38, -94, 46, -46);
    c.closePath();
    c.fill();
    c.stroke();
    c.beginPath();
    c.moveTo(6, 54);
    c.quadraticCurveTo(38, 94, 46, 46);
    c.closePath();
    c.fill();
    c.stroke();
    // Giant round flat-disc body
    const g = c.createLinearGradient(-56, -56, 48, 56);
    g.addColorStop(0, '#8fb8d0');
    g.addColorStop(0.58, '#c5dfeb');
    g.addColorStop(1, '#f4f9fc');
    c.fillStyle = g;
    c.beginPath();
    c.ellipse(-4, 0, 62, 58, 0, 0, TAU);
    c.fill();
    c.stroke();
    // Derpy big sclera + tiny mouth
    c.fillStyle = '#ffffff';
    c.beginPath();
    c.arc(-36, -10, 12.5, 0, TAU);
    c.fill();
    c.stroke();
    draw2DEye(c, -38, -10, 7.2, 'rgba(251,113,133,0.42)');
    c.fillStyle = '#475569';
    c.beginPath();
    c.ellipse(-62, 6, 5.5, 7, 0, 0, TAU);
    c.fill();
  } else if (id === 'sushi_boat') {
    c.strokeStyle = outline;
    c.lineWidth = 1.6;
    // Wooden boat hull
    c.fillStyle = '#c89258';
    c.beginPath();
    c.moveTo(-84, 8);
    c.quadraticCurveTo(-56, 54, 0, 54);
    c.quadraticCurveTo(58, 54, 84, 4);
    c.lineTo(64, -12);
    c.lineTo(-68, -6);
    c.closePath();
    c.fill();
    c.stroke();
    // Salmon nigiri & tamago
    c.fillStyle = '#fb7c43';
    c.beginPath();
    c.ellipse(-40, 2, 22, 12, -0.15, 0, TAU);
    c.fill();
    c.stroke();
    c.fillStyle = '#fbbf24';
    c.fillRect(-16, -24, 24, 18);
    c.strokeRect(-16, -24, 24, 18);
    // Mini black cat & orange tabby cat onigiri!
    const drawMiniCatBall = (x: number, y: number, col: string) => {
      c.fillStyle = col;
      c.beginPath();
      c.arc(x, y, 18, 0, TAU);
      c.fill();
      c.stroke();
      c.fillStyle = '#1f2428';
      for (const ex of [-11, 11]) {
        c.beginPath();
        c.moveTo(x + ex - 5, y - 13);
        c.lineTo(x + ex, y - 24);
        c.lineTo(x + ex + 5, y - 13);
        c.closePath();
        c.fill();
      }
      draw2DEye(c, x - 6, y - 2, 2.8);
      draw2DEye(c, x + 6, y - 2, 2.8);
    };
    drawMiniCatBall(14, 2, '#272730');
    drawMiniCatBall(44, -12, '#f59e42');
  } else if (id === 'twin_electric_eel') {
    const drawWaveEel = (col: string, yOff: number, flip: number) => {
      c.strokeStyle = outline;
      c.lineWidth = 19.2;
      c.beginPath();
      c.moveTo(-70, yOff);
      c.bezierCurveTo(-24, yOff - 36 * flip, 24, yOff + 36 * flip, 74, yOff - 10 * flip);
      c.stroke();
      c.strokeStyle = col;
      c.lineWidth = 16;
      c.stroke();
      draw2DEye(c, -68, yOff - 2, 4.5);
    };
    drawWaveEel('#38bdf8', -12, 1);
    drawWaveEel('#fde047', 16, -1);
    // Sparkling lightning zigzag
    c.strokeStyle = '#fef08a';
    c.lineWidth = 3.5;
    c.beginPath();
    c.moveTo(-22, -26);
    c.lineTo(-4, -8);
    c.lineTo(-14, 4);
    c.lineTo(14, 24);
    c.stroke();
  } else if (id === 'duplex_hermit_crab') {
    c.strokeStyle = outline;
    c.lineWidth = 1.6;
    // Spiral 2-story creamy pearl-ivory conch cottage with warm toasted-gold grooves
    const shellGrad = c.createLinearGradient(-22, -84, 56, 40);
    shellGrad.addColorStop(0, '#f3d5a8');
    shellGrad.addColorStop(0.45, '#fff3de');
    shellGrad.addColorStop(0.82, '#f3d5a8');
    shellGrad.addColorStop(1, '#d99f66');
    c.fillStyle = shellGrad;
    c.beginPath();
    c.moveTo(-30, 32);
    c.quadraticCurveTo(64, 42, 54, -22);
    c.quadraticCurveTo(44, -86, 12, -88);
    c.quadraticCurveTo(-26, -64, -30, 32);
    c.closePath();
    c.fill();
    c.stroke();
    // Warm toasted-gold spiral whorl ridges
    c.strokeStyle = '#d99f66';
    c.lineWidth = 2.6;
    c.beginPath();
    c.moveTo(-12, -46);
    c.quadraticCurveTo(18, -56, 38, -42);
    c.moveTo(-18, -16);
    c.quadraticCurveTo(22, -26, 52, -8);
    c.stroke();
    c.strokeStyle = outline;
    c.lineWidth = 1.6;

    // Upstairs waving baby crab in vivid coral-vermilion (#ff5822 / #ef4418)!
    c.fillStyle = '#ef4418';
    for (const sx of [-1, 1]) {
      c.beginPath();
      c.ellipse(2 + sx * 20, -40, 7, 9, sx * 0.45, 0, TAU);
      c.fill();
      c.stroke();
    }
    const babyGrad = c.createLinearGradient(2, -48, 2, -16);
    babyGrad.addColorStop(0, '#ff7434');
    babyGrad.addColorStop(0.6, '#ff5822');
    babyGrad.addColorStop(1, '#ef4418');
    c.fillStyle = babyGrad;
    c.beginPath();
    c.arc(2, -32, 16, 0, TAU);
    c.fill();
    c.stroke();
    c.fillStyle = 'rgba(255,61,90,0.52)';
    c.beginPath();
    c.ellipse(-8.5, -29.5, 4.0, 2.3, 0, 0, TAU);
    c.ellipse(12.5, -29.5, 4.0, 2.3, 0, 0, TAU);
    c.fill();
    draw2DEye(c, -4, -34, 3.2);
    draw2DEye(c, 8, -34, 3.2);

    // Rich mahogany-cedar 2nd-floor wooden terrace & deep railing posts
    c.fillStyle = '#8f5428';
    c.fillRect(-18, -20, 42, 10);
    c.strokeRect(-18, -20, 42, 10);
    c.fillStyle = '#5e3214';
    c.fillRect(-18, -13, 42, 4);

    // Vivid crimson-coral walking legs with deeper burnt-vermilion tips
    c.strokeStyle = outline;
    c.lineWidth = 7.2;
    for (const [lx, tx] of [
      [-50, -68],
      [-36, -54],
      [-6, 12],
      [4, 24],
    ] as const) {
      c.beginPath();
      c.moveTo(lx, 46);
      c.lineTo(tx, 68);
      c.stroke();
      c.strokeStyle = '#ef4418';
      c.lineWidth = 4.6;
      c.stroke();
      c.fillStyle = '#be2b0c';
      c.beginPath();
      c.arc(tx, 68, 3.2, 0, TAU);
      c.fill();
      c.strokeStyle = outline;
      c.lineWidth = 7.2;
    }
    c.lineWidth = 1.6;

    // Mama vivid coral-vermilion hermit crab below (matching `crab` vibrancy!)
    const mamaGrad = c.createLinearGradient(-26, 8, -26, 62);
    mamaGrad.addColorStop(0, '#ff7434');
    mamaGrad.addColorStop(0.42, '#ff5822');
    mamaGrad.addColorStop(0.78, '#ef4418');
    mamaGrad.addColorStop(1, '#ffe0aa');
    c.fillStyle = mamaGrad;
    c.beginPath();
    c.ellipse(-26, 36, 36, 26, 0, 0, TAU);
    c.fill();
    c.stroke();
    // Plump vivid coral-vermilion front pincers
    c.fillStyle = '#ff5822';
    for (const [px, rot] of [
      [-58, -0.35],
      [6, 0.35],
    ] as const) {
      c.beginPath();
      c.ellipse(px, 44, 11, 13, rot, 0, TAU);
      c.fill();
      c.stroke();
    }
    c.fillStyle = 'rgba(255,61,90,0.55)';
    c.beginPath();
    c.ellipse(-46, 34, 7.2, 4.2, 0, 0, TAU);
    c.ellipse(-8, 34, 7.2, 4.2, 0, 0, TAU);
    c.fill();
    draw2DEye(c, -40, 26, 6);
    draw2DEye(c, -14, 26, 6);
  } else if (id === 'starlight_whale') {
    c.strokeStyle = outline;
    c.lineWidth = 1.6;
    // Rainbow mist spray from blowhole
    for (const [mx, my, mr, mc] of [
      [-36, -64, 14, '#93c5fd'],
      [-20, -74, 13, '#f9a8d4'],
      [-10, -58, 12, '#fde68a'],
    ] as const) {
      c.fillStyle = mc;
      c.beginPath();
      c.arc(mx, my, mr, 0, TAU);
      c.fill();
    }
    // Whale body + flukes
    const g = c.createLinearGradient(-74, -38, 76, 44);
    g.addColorStop(0, '#4f64a8');
    g.addColorStop(0.55, '#6b5eb8');
    g.addColorStop(1, '#3b528c');
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(-74, 16);
    c.bezierCurveTo(-78, -42, 12, -46, 56, 2);
    c.quadraticCurveTo(84, -22, 90, -14);
    c.quadraticCurveTo(80, 12, 56, 20);
    c.bezierCurveTo(22, 48, -56, 48, -74, 16);
    c.closePath();
    c.fill();
    c.stroke();
    // Creamy belly
    c.fillStyle = '#eef4ff';
    c.beginPath();
    c.ellipse(-26, 28, 42, 16, 0.08, 0, Math.PI);
    c.fill();
    // Constellation golden dots
    c.fillStyle = '#fef08a';
    for (const [sx, sy] of [
      [-28, -14],
      [-6, -20],
      [18, -10],
      [34, 4],
    ]) {
      c.beginPath();
      c.arc(sx, sy, 3.6, 0, TAU);
      c.fill();
    }
    draw2DEye(c, -48, 8, 6.8, 'rgba(249,168,212,0.45)');
  } else if (id === 'twin_seadragon') {
    const drawHalf = (side: -1 | 1, bodyCol: string, finCol: string) => {
      c.save();
      c.scale(side, 1);
      c.strokeStyle = outline;
      c.lineWidth = 1.6;
      // Leafy fins
      c.fillStyle = finCol;
      for (const fy of [-34, -4, 24]) {
        c.beginPath();
        c.ellipse(56, fy, 26, 10, -0.35, 0, TAU);
        c.fill();
        c.stroke();
      }
      // Curved heart-forming body
      c.strokeStyle = outline;
      c.lineWidth = 19.2;
      c.beginPath();
      c.moveTo(22, -56);
      c.bezierCurveTo(56, -42, 52, 26, 0, 74);
      c.stroke();
      c.strokeStyle = bodyCol;
      c.lineWidth = 16;
      c.stroke();
      // Snout + head
      c.fillStyle = bodyCol;
      c.strokeStyle = outline;
      c.lineWidth = 1.6;
      c.beginPath();
      c.arc(24, -56, 15, 0, TAU);
      c.fill();
      c.stroke();
      draw2DEye(c, 20, -58, 4.5);
      c.restore();
    };
    drawHalf(-1, '#f5b942', '#fde68a');
    drawHalf(1, '#56c4b0', '#a7f3d0');
  } else if (id === 'twin_bond_crown') {
    c.strokeStyle = outline;
    c.lineWidth = 1.6;
    // Open mother-of-pearl clamshell
    const pg = c.createRadialGradient(0, -14, 12, 0, -4, 78);
    pg.addColorStop(0, '#fff9fc');
    pg.addColorStop(0.55, '#f3d9eb');
    pg.addColorStop(1, '#c8d5f0');
    c.fillStyle = pg;
    c.beginPath();
    c.arc(0, 12, 72, Math.PI, 0);
    c.quadraticCurveTo(72, 48, 0, 56);
    c.quadraticCurveTo(-72, 48, -72, 12);
    c.closePath();
    c.fill();
    c.stroke();
    // Golden twin-cat-ear crown
    c.fillStyle = '#f5be3d';
    c.beginPath();
    c.moveTo(-42, 26);
    c.lineTo(-48, -28);
    c.lineTo(-18, -4);
    c.lineTo(0, -24);
    c.lineTo(18, -4);
    c.lineTo(48, -28);
    c.lineTo(42, 26);
    c.closePath();
    c.fill();
    c.stroke();
    // Obsidian left cat-ear gem + Amber right cat-ear gem + central diamond heart
    c.fillStyle = '#1e1b2e';
    c.beginPath();
    c.ellipse(-34, -8, 10, 14, -0.2, 0, TAU);
    c.fill();
    c.fillStyle = '#f59e0b';
    c.beginPath();
    c.ellipse(34, -8, 10, 14, 0.2, 0, TAU);
    c.fill();
    draw2DHeart(c, 0, 8, 12, '#fffbeb');
  }

  c.restore();
}

const spriteDataUrlCache = new Map<CoopFishingCatchId, string>();
const studioSpriteDataUrlCache = new Map<CoopFishingCatchId, string>();

/**
 * Returns the cached studio-lit 3D-to-2D sprite canvas for a co-op species once baked,
 * or `null` if studio sprites are still baking / unavailable (so callers fall back seamlessly).
 */
export function getCoop2DSpriteCanvas(id: CoopFishingCatchId): HTMLCanvasElement | null {
  return getStudioCoopCanvas(id);
}

/**
 * Lazily renders a transparent PNG data URL for any Co-op Exclusive Fish purely in code.
 * Prefers the studio-lit 3D-baked sprite canvas once available, otherwise falls back cleanly
 * to the 256×256 watercolor 2D renderer with ZERO `.webp` files!
 */
export function getCoopFishSpriteDataUrl(id: CoopFishingCatchId): string {
  const studioCanvas = getStudioCoopCanvas(id);
  if (studioCanvas) {
    const cachedStudio = studioSpriteDataUrlCache.get(id);
    if (cachedStudio) return cachedStudio;
    try {
      const studioUrl = studioCanvas.toDataURL('image/png');
      if (studioUrl) {
        studioSpriteDataUrlCache.set(id, studioUrl);
        return studioUrl;
      }
    } catch {
      // fall through to 2D fallback below
    }
  }
  const cached = spriteDataUrlCache.get(id);
  if (cached) return cached;
  if (typeof document === 'undefined') return '';
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(size * 0.5, size * 0.5);
  drawCoopFish2D(ctx, id, size * 0.44);
  ctx.restore();
  const url = canvas.toDataURL('image/png');
  spriteDataUrlCache.set(id, url);
  return url;
}

registerCoopFishSpriteUrlProvider(getCoopFishSpriteDataUrl);

export type CoopPairPartnerSpeciesId = 'kissing_gourami' | 'twin_seadragon';
export type CoopPairPartnerRole = 'a' | 'b';

const PAIR_PARTNER_CANVAS_W = 220;
const PAIR_PARTNER_CANVAS_H = 160;
const pairPartnerCanvasCache = new Map<string, HTMLCanvasElement>();

function draw2DJewelEye(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  irisTint: string,
  blush: string,
): void {
  c.save();
  // Soft rosy cheek blush beneath the eye
  c.fillStyle = blush;
  c.beginPath();
  c.ellipse(x + r * 0.55, y + r * 1.45, r * 1.18, r * 0.68, 0, 0, TAU);
  c.fill();

  // Deep glossy pupil/iris disc
  c.fillStyle = '#1f1926';
  c.beginPath();
  c.arc(x, y, r, 0, TAU);
  c.fill();

  // Warm pastel lower iris crescent
  c.fillStyle = irisTint;
  c.globalAlpha = 0.62;
  c.beginPath();
  c.arc(x + r * 0.08, y + r * 0.24, r * 0.56, 0.12 * Math.PI, 0.88 * Math.PI);
  c.fill();
  c.globalAlpha = 1;

  // Primary & tiny secondary sparkle catchlights
  c.fillStyle = '#ffffff';
  c.beginPath();
  c.arc(x - r * 0.30, y - r * 0.34, r * 0.36, 0, TAU);
  c.fill();
  c.beginPath();
  c.arc(x + r * 0.34, y + r * 0.28, r * 0.16, 0, TAU);
  c.fill();
  c.restore();
}

/**
 * Draws one single Kissing Gourami partner centered at `(0, 0)` facing `+X` (right)
 * inside a `220×160` sprite canvas. Partner `'a'` = Sakura-Pink, `'b'` = Butter-Honey Gold.
 */
function drawSingleKissingGourami(
  c: CanvasRenderingContext2D,
  partner: CoopPairPartnerRole,
): void {
  const isPink = partner === 'a';
  const outline = 'rgba(74, 52, 68, 0.34)';

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = outline;

  const makeFinGrad = (x0: number, y0: number, x1: number, y1: number) => {
    const g = c.createLinearGradient(x0, y0, x1, y1);
    if (isPink) {
      g.addColorStop(0, '#f472b6');
      g.addColorStop(0.58, '#fab4cc');
      g.addColorStop(1, '#ffeaf2');
    } else {
      g.addColorStop(0, '#f59e0b');
      g.addColorStop(0.58, '#fcd581');
      g.addColorStop(1, '#fff6db');
    }
    return g;
  };
  const rayCol = isPink ? 'rgba(186, 78, 114, 0.34)' : 'rgba(184, 116, 36, 0.32)';

  // 1. Forked scalloped fan tail trailing on -X (left)
  c.fillStyle = makeFinGrad(-48, 2, -94, 2);
  c.lineWidth = 1.6;
  c.beginPath();
  c.moveTo(-48, -6);
  c.bezierCurveTo(-64, -22, -82, -35, -94, -31);
  c.quadraticCurveTo(-86, -15, -83, -6);
  c.quadraticCurveTo(-75, 2, -83, 10);
  c.quadraticCurveTo(-86, 20, -94, 34);
  c.bezierCurveTo(-80, 38, -62, 24, -48, 9);
  c.closePath();
  c.fill();
  c.stroke();

  c.save();
  c.strokeStyle = rayCol;
  c.lineWidth = 1.6;
  for (const ty of [-22, -11, 2, 14, 25]) {
    c.beginPath();
    c.moveTo(-51, 2);
    c.quadraticCurveTo(-70, ty * 0.52, -88, ty);
    c.stroke();
  }
  c.restore();

  // 2. Scalloped dorsal fin arching along top back (-Y)
  c.fillStyle = makeFinGrad(-10, -34, -14, -64);
  c.strokeStyle = outline;
  c.lineWidth = 1.6;
  c.beginPath();
  c.moveTo(-42, -26);
  c.quadraticCurveTo(-48, -50, -32, -55);
  c.quadraticCurveTo(-22, -62, -10, -58);
  c.quadraticCurveTo(4, -64, 16, -54);
  c.quadraticCurveTo(30, -54, 33, -36);
  c.quadraticCurveTo(0, -40, -42, -26);
  c.closePath();
  c.fill();
  c.stroke();

  c.save();
  c.strokeStyle = rayCol;
  c.lineWidth = 1.5;
  for (const [bx, tx, ty] of [
    [-30, -36, -50],
    [-14, -14, -55],
    [4, 6, -54],
    [18, 22, -48],
  ] as const) {
    c.beginPath();
    c.moveTo(bx, -35);
    c.lineTo(tx, ty);
    c.stroke();
  }
  c.restore();

  // 3. Scalloped anal fin + dainty pelvic fin beneath belly (+Y)
  c.fillStyle = makeFinGrad(-14, 34, -18, 60);
  c.strokeStyle = outline;
  c.lineWidth = 1.6;
  c.beginPath();
  c.moveTo(-42, 25);
  c.quadraticCurveTo(-44, 49, -28, 53);
  c.quadraticCurveTo(-14, 60, -2, 54);
  c.quadraticCurveTo(10, 56, 16, 40);
  c.quadraticCurveTo(-14, 41, -42, 25);
  c.closePath();
  c.fill();
  c.stroke();

  // Dainty front pelvic fin
  c.fillStyle = makeFinGrad(16, 36, 6, 58);
  c.beginPath();
  c.moveTo(14, 38);
  c.bezierCurveTo(6, 54, 14, 61, 24, 54);
  c.quadraticCurveTo(28, 45, 25, 36);
  c.closePath();
  c.fill();
  c.stroke();

  // 4. Plump chubby gourami oval body facing +X (right)
  const bodyPath = () => {
    c.beginPath();
    c.moveTo(72, 4);
    c.bezierCurveTo(70, -28, 34, -44, -4, -41);
    c.bezierCurveTo(-32, -38, -50, -19, -54, 2);
    c.bezierCurveTo(-50, 23, -32, 41, -4, 44);
    c.bezierCurveTo(34, 47, 70, 32, 72, 4);
    c.closePath();
  };

  const bodyGrad = c.createRadialGradient(20, -14, 8, 8, 4, 76);
  if (isPink) {
    bodyGrad.addColorStop(0, '#fff2f7');
    bodyGrad.addColorStop(0.36, '#ffd6e7');
    bodyGrad.addColorStop(0.76, '#f9a9c2');
    bodyGrad.addColorStop(1, '#f082a5');
  } else {
    bodyGrad.addColorStop(0, '#fffceb');
    bodyGrad.addColorStop(0.36, '#fff3c4');
    bodyGrad.addColorStop(0.76, '#fbd17e');
    bodyGrad.addColorStop(1, '#f3ae46');
  }
  c.fillStyle = bodyGrad;
  bodyPath();
  c.fill();

  // Interior watercolor scales, dorsal sheen & curved gill contour
  c.save();
  bodyPath();
  c.clip();

  // Soft pearlescent dorsal highlight
  c.fillStyle = 'rgba(255, 255, 255, 0.34)';
  c.beginPath();
  c.ellipse(14, -22, 34, 12, -0.06, 0, TAU);
  c.fill();

  // Delicate scalloped flank scales
  c.strokeStyle = isPink ? 'rgba(196, 86, 118, 0.26)' : 'rgba(194, 126, 44, 0.25)';
  c.lineWidth = 1.7;
  for (let row = 0; row < 3; row += 1) {
    const sy = -14 + row * 15;
    const xOff = (row % 2) * 8;
    for (let col = 0; col < 4; col += 1) {
      const sx = -32 + col * 14 + xOff;
      c.beginPath();
      c.arc(sx, sy, 6.2, -0.58 * Math.PI, 0.58 * Math.PI);
      c.stroke();
    }
  }

  // Curved gill cover line
  c.strokeStyle = isPink ? 'rgba(190, 86, 116, 0.48)' : 'rgba(192, 126, 44, 0.45)';
  c.lineWidth = 2.2;
  c.beginPath();
  c.arc(38, 4, 22, 0.68 * Math.PI, 1.32 * Math.PI);
  c.stroke();
  c.restore();

  // Soft watercolor outer body edge
  c.strokeStyle = outline;
  c.lineWidth = 1.6;
  bodyPath();
  c.stroke();

  // 5. Translucent side pectoral fan fin on flank
  c.save();
  c.globalAlpha = 0.88;
  c.fillStyle = makeFinGrad(14, 12, -16, 22);
  c.strokeStyle = outline;
  c.lineWidth = 1.6;
  c.beginPath();
  c.moveTo(15, 10);
  c.bezierCurveTo(2, 6, -12, 10, -18, 18);
  c.quadraticCurveTo(-14, 29, -4, 30);
  c.bezierCurveTo(6, 29, 14, 20, 15, 10);
  c.closePath();
  c.fill();
  c.stroke();
  c.strokeStyle = rayCol;
  c.lineWidth = 1.3;
  c.beginPath();
  c.moveTo(11, 14);
  c.lineTo(-12, 18);
  c.moveTo(11, 16);
  c.lineTo(-6, 25);
  c.stroke();
  c.restore();

  // 6. Signature plump puckered kissing lips right at the +X nose (outer tip ~ x = +85)
  const lipCol = isPink ? '#fb7185' : '#f98482';
  c.fillStyle = lipCol;
  c.strokeStyle = outline;
  c.lineWidth = 1.6;
  // Lower puckered lip
  c.beginPath();
  c.ellipse(76.5, 9.5, 7.2, 5.1, 0.16, 0, TAU);
  c.fill();
  c.stroke();
  // Upper puckered lip
  c.beginPath();
  c.ellipse(77.5, 1.2, 7.6, 5.4, -0.18, 0, TAU);
  c.fill();
  c.stroke();
  // Glossy lip highlight
  c.fillStyle = 'rgba(255, 241, 244, 0.82)';
  c.beginPath();
  c.ellipse(78.2, -0.6, 2.8, 1.5, -0.22, 0, TAU);
  c.fill();

  // 7. Big expressive rosy-blush jewel eye
  draw2DJewelEye(
    c,
    44,
    -8,
    9.2,
    isPink ? '#fbcfe8' : '#fde68a',
    isPink ? 'rgba(244, 114, 182, 0.44)' : 'rgba(251, 146, 60, 0.40)',
  );

  c.restore();
}

/**
 * Draws one single Leafy Seadragon partner centered at `(0, 0)` facing `+X` (right)
 * inside a `220×160` sprite canvas. When Partner `'a'` (facing `+X`) meets Partner `'b'`
 * (mirrored `-X`), their arched necks & curled tails interlock into a symmetrical heart!
 */
function drawSingleLeafySeadragon(
  c: CanvasRenderingContext2D,
  partner: CoopPairPartnerRole,
): void {
  const isGold = partner === 'a';
  const outline = 'rgba(74, 52, 68, 0.34)';

  c.save();
  c.lineCap = 'round';
  c.lineJoin = 'round';

  const makeLeafGrad = (x0: number, y0: number, x1: number, y1: number) => {
    const g = c.createLinearGradient(x0, y0, x1, y1);
    if (isGold) {
      g.addColorStop(0, '#e59d36');
      g.addColorStop(0.55, '#fde08e');
      g.addColorStop(1, '#fff9e6');
    } else {
      g.addColorStop(0, '#4bb3a0');
      g.addColorStop(0.55, '#a7f3d0');
      g.addColorStop(1, '#ecfdf5');
    }
    return g;
  };
  const veinCol = isGold ? 'rgba(168, 92, 22, 0.36)' : 'rgba(34, 108, 96, 0.36)';
  const frondFill = isGold ? '#f6c453' : '#7dd6c5';

  // Helper for a translucent sculpted leafy wing-frond with central vein
  const drawLeafFrond = (
    rx: number,
    ry: number,
    len: number,
    wid: number,
    angle: number,
  ) => {
    c.save();
    c.translate(rx, ry);
    c.rotate(angle);
    c.globalAlpha = 0.92;
    c.fillStyle = makeLeafGrad(0, 0, -len, 0);
    c.strokeStyle = outline;
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(-len * 0.28, -wid * 0.92, -len * 0.72, -wid * 1.02, -len, -wid * 0.14);
    c.quadraticCurveTo(-len * 0.86, 0, -len * 0.96, wid * 0.24);
    c.bezierCurveTo(-len * 0.68, wid * 0.98, -len * 0.26, wid * 0.88, 0, 0);
    c.closePath();
    c.fill();
    c.stroke();

    // Delicate translucent leaf vein
    c.strokeStyle = veinCol;
    c.lineWidth = 1.4;
    c.beginPath();
    c.moveTo(-4, 0);
    c.quadraticCurveTo(-len * 0.48, -wid * 0.08, -len * 0.82, 0);
    c.stroke();
    c.restore();
  };

  // 1. Antler-like leafy coral crown fronds fanning from top of head & upper neck
  c.fillStyle = frondFill;
  c.strokeStyle = outline;
  c.lineWidth = 1.6;
  const drawCrownAntler = (pts: readonly [number, number, number, number, number, number]) => {
    const [x0, y0, cx, cy, x1, y1] = pts;
    c.beginPath();
    c.moveTo(x0, y0);
    c.quadraticCurveTo(cx, cy, x1, y1);
    c.stroke();
    c.beginPath();
    c.ellipse(x1, y1, 5.2, 3.0, Math.atan2(y1 - cy, x1 - cx), 0, TAU);
    c.fill();
    c.stroke();
  };
  drawCrownAntler([14, -56, 2, -68, -10, -70]);
  drawCrownAntler([22, -57, 20, -68, 16, -73]);
  drawCrownAntler([28, -54, 34, -64, 36, -68]);
  drawCrownAntler([-2, -46, -16, -54, -26, -56]);

  // 2. Sweeping multi-lobed translucent leafy fins trailing behind (-X)
  drawLeafFrond(-8, -28, 48, 14, 0.34);
  drawLeafFrond(-20, -12, 62, 17, 0.14);
  drawLeafFrond(-24, 4, 68, 19, -0.08);
  drawLeafFrond(-20, 22, 54, 15, -0.34);
  drawLeafFrond(-4, 42, 40, 12, -0.68);

  // 3. Arched ringed seadragon body + long tubular snout (+X) + curled heart-knot tail (+X, +Y)
  const bodyPath = () => {
    c.beginPath();
    // Top of slender flared tubular snout tip at (+67, -36)
    c.moveTo(67, -36);
    c.quadraticCurveTo(48, -39, 34, -44);
    // Expressive rounded seahorse crown
    c.bezierCurveTo(28, -60, 6, -61, -4, -46);
    // Arched neck & proud curving back
    c.bezierCurveTo(-24, -30, -34, -2, -24, 26);
    // Sweeping outer tail curving down and forward toward heart point
    c.bezierCurveTo(-14, 52, 16, 69, 48, 66);
    // Curled prehensile tail spiral tip (clean non-self-intersecting C-hook)
    c.bezierCurveTo(66, 65, 72, 54, 66, 46);
    c.bezierCurveTo(61, 41, 54, 43, 55, 47);
    c.bezierCurveTo(56, 50, 62, 50, 60, 55);
    c.quadraticCurveTo(56, 58, 46, 57);
    // Inner curve returning along tail up to proud chest
    c.bezierCurveTo(22, 54, 10, 44, 1, 26);
    c.bezierCurveTo(10, 8, 12, -14, 11, -30);
    // Under chin & lower tubular snout
    c.bezierCurveTo(24, -31, 44, -31, 66, -30);
    // Flared trumpet mouth tip
    c.quadraticCurveTo(70, -33, 67, -36);
    c.closePath();
  };

  const bodyGrad = c.createLinearGradient(-28, -58, 56, 64);
  if (isGold) {
    bodyGrad.addColorStop(0, '#d88b2e');
    bodyGrad.addColorStop(0.38, '#f6be52');
    bodyGrad.addColorStop(0.72, '#fde08e');
    bodyGrad.addColorStop(1, '#fff3c4');
  } else {
    bodyGrad.addColorStop(0, '#3e9c8c');
    bodyGrad.addColorStop(0.38, '#66cab8');
    bodyGrad.addColorStop(0.72, '#a7f3d0');
    bodyGrad.addColorStop(1, '#e6fcf5');
  }
  c.fillStyle = bodyGrad;
  bodyPath();
  c.fill();

  // Clipped interior bony dermal armor rings & luminous chest sheen
  c.save();
  bodyPath();
  c.clip();

  // Luminous soft belly/chest highlight
  c.fillStyle = 'rgba(255, 255, 255, 0.30)';
  c.beginPath();
  c.ellipse(2, -4, 12, 26, 0.14, 0, TAU);
  c.fill();

  // Authentic segmented seadragon armor ridges following the S-curve spine
  const ringDark = isGold ? 'rgba(148, 78, 18, 0.42)' : 'rgba(30, 102, 92, 0.40)';
  const ringHi = 'rgba(255, 255, 255, 0.50)';
  const spineRings: readonly [number, number, number, number][] = [
    [-12, -36, 12, -26],
    [-22, -22, 12, -14],
    [-28, -6, 12, -2],
    [-28, 10, 10, 12],
    [-22, 26, 6, 26],
    [-12, 40, 12, 38],
    [4, 52, 22, 46],
    [22, 60, 34, 52],
    [40, 64, 46, 54],
  ];
  for (const [x0, y0, x1, y1] of spineRings) {
    c.strokeStyle = ringDark;
    c.lineWidth = 2.0;
    c.beginPath();
    c.moveTo(x0, y0);
    c.quadraticCurveTo((x0 + x1) * 0.5, (y0 + y1) * 0.5 + 3, x1, y1);
    c.stroke();

    c.strokeStyle = ringHi;
    c.lineWidth = 1.1;
    c.beginPath();
    c.moveTo(x0, y0 - 2.2);
    c.quadraticCurveTo((x0 + x1) * 0.5, (y0 + y1) * 0.5 + 0.8, x1, y1 - 2.2);
    c.stroke();
  }
  c.restore();

  // Soft watercolor outer body edge
  c.strokeStyle = outline;
  c.lineWidth = 1.6;
  bodyPath();
  c.stroke();

  // 4. Delicate translucent pectoral leafy fin peeking from the chest
  drawLeafFrond(4, -2, 22, 7.5, -Math.PI * 0.78);

  // 5. Expressive glossy jewel eye on the seahorse head
  draw2DJewelEye(
    c,
    18,
    -45,
    5.6,
    isGold ? '#fef08a' : '#99f6e4',
    isGold ? 'rgba(251, 146, 60, 0.42)' : 'rgba(94, 234, 212, 0.42)',
  );

  c.restore();
}

/**
 * Returns a cached transparent canvas of a single partner for split-pair Co-op species
 * (`kissing_gourami` or `twin_seadragon`), cleanly centered and natively facing `+X` (right).
 * Prefers the studio-lit 3D-baked sprite canvas once ready, falling back to the 220×160 2D canvas.
 */
export function getCoopPairPartnerCanvas(
  id: CoopPairPartnerSpeciesId,
  partner: CoopPairPartnerRole,
): HTMLCanvasElement {
  const key = `${id}:${partner}`;
  const studio = getStudioCoopCanvas(key);
  if (studio) return studio;

  const cached = pairPartnerCanvasCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = PAIR_PARTNER_CANVAS_W;
  canvas.height = PAIR_PARTNER_CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, PAIR_PARTNER_CANVAS_W, PAIR_PARTNER_CANVAS_H);
    ctx.save();
    ctx.translate(PAIR_PARTNER_CANVAS_W * 0.5, PAIR_PARTNER_CANVAS_H * 0.5);
    if (id === 'kissing_gourami') {
      drawSingleKissingGourami(ctx, partner);
    } else {
      drawSingleLeafySeadragon(ctx, partner);
    }
    ctx.restore();
  }
  pairPartnerCanvasCache.set(key, canvas);
  return canvas;
}
