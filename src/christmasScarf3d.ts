import * as THREE from 'three';
import {
  Spring1D,
  TaperTube3D,
  approach,
  clamp,
  mergeStaticGeometries,
  mix,
  smoothstep,
} from './keyboard3d';
import type { CatContourResolved } from './catSkins';
import type { RenderStyle3D } from './furShader3d';

export type ChristmasScarfStyle = 'nordic' | 'plush-pom' | 'holly-ribbon';
export type ChristmasScarfCharm = 'holly' | 'bell' | 'none';
export type ChristmasScarfCoverage = 'neck' | 'snug';

const Z_SCALE = 0.82;

// =============================================================================
// 1. Self-Lit Volumetric Plush Knit, Fair Isle & Fleece Shaders
// Matches KuroCatEngine3D & WearableSantaHat3D studio key light (zero textures!)
// =============================================================================

function createChristmasScarfKnitMaterial(opts?: {
  isCollar?: boolean;
  isWip?: boolean;
  patternMode?: number;
}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLit: { value: new THREE.Color('#eb3648') },
      uMid: { value: new THREE.Color('#c81d32') },
      uShadow: { value: new THREE.Color('#6b0b1a') },
      uRim: { value: new THREE.Color('#ff96a3') },
      uCreamLit: { value: new THREE.Color('#fffdf7') },
      uCreamShadow: { value: new THREE.Color('#cfc6c0') },
      uGold: { value: new THREE.Color('#f2c768') },
      uPine: { value: new THREE.Color('#1d6846') },
      uIsCollar: { value: opts?.isCollar ? 1.0 : 0.0 },
      uIsWip: { value: opts?.isWip ? 1.0 : 0.0 },
      uPatternMode: { value: opts?.patternMode ?? 0.0 }, // 0=nordic, 1=plush-pom, 2=holly-ribbon
      uWipProgress: { value: 1.0 },
      uIs3D: { value: 1.0 },
    },
    vertexShader: `
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      varying vec2 vUv;
      void main() {
        vLocalPos = position;
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uLit;
      uniform vec3 uMid;
      uniform vec3 uShadow;
      uniform vec3 uRim;
      uniform vec3 uCreamLit;
      uniform vec3 uCreamShadow;
      uniform vec3 uGold;
      uniform vec3 uPine;
      uniform float uIsCollar;
      uniform float uIsWip;
      uniform float uPatternMode;
      uniform float uWipProgress;
      uniform float uIs3D;

      varying vec3 vNormalV;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      varying vec2 vUv;

      // Crisp stitch-quantized 7x7 Nordic snowflake motif (pure math, looks genuinely hand-knitted!)
      float evalSnowflakeMask(float col, float row) {
        float ax = abs(col);
        float ay = abs(row);
        float diag = abs(ax - ay);
        float crossAxis = (ax < 0.55 && ay <= 3.1) || (ay < 0.55 && ax <= 3.1) ? 1.0 : 0.0;
        float diagAxis = (diag < 0.55 && ax <= 2.2 && ay <= 2.2) ? 1.0 : 0.0;
        float branch = ((ax > 1.5 && ax < 2.5 && ay > 0.5 && ay < 1.5) ||
                        (ay > 1.5 && ay < 2.5 && ax > 0.5 && ax < 1.5)) ? 0.0 : 0.0;
        float tipDot = ((abs(ax - 2.0) < 0.55 && abs(ay - 3.0) < 0.55) ||
                        (abs(ay - 2.0) < 0.55 && abs(ax - 3.0) < 0.55)) ? 1.0 : 0.0;
        return clamp(crossAxis + diagAxis + branch + tipDot, 0.0, 1.0);
      }

      void main() {
        // vUv.x = along length (0..1), vUv.y = across width (0..1)
        float u = vUv.x;
        float v = vUv.y;

        // Effective row count scales cleanly on WIP as scarf grows
        float rowScale = uIsCollar > 0.5 ? 64.0 : (uIsWip > 0.5 ? mix(10.0, 34.0, uWipProgress) : 34.0);
        float colScale = uIsCollar > 0.5 ? 11.0 : 13.0;

        float rowF = u * rowScale;
        float colF = v * colScale;
        float rowI = floor(rowF);
        float colI = floor(colF);
        vec2 cell = fract(vec2(colF, rowF));

        // Authentic V-stitch knit grain inside each stitch cell
        float halfX = abs(cell.x - 0.5) * 2.0; // 0 at stitch center, 1 at stitch groove
        float vAngle = abs(cell.y - (0.35 + halfX * 0.42));
        float stitchBump = (1.0 - smoothstep(0.08, 0.42, vAngle)) * (1.0 - smoothstep(0.68, 1.0, halfX));
        float ribWave = sin(colF * 6.2831853) * 0.5 + 0.5;
        float knitRelief = (stitchBump - 0.48) * 0.14 + (ribWave - 0.5) * 0.075;

        // Base festive crimson palette
        vec3 baseLit = uLit;
        vec3 baseMid = uMid;
        vec3 baseShadow = uShadow;
        vec3 baseRim = uRim;

        float isCream = 0.0;
        float isGold = 0.0;
        float isPine = 0.0;

        if (uIsCollar > 0.5) {
          // Neck wrap: subtle cozy border stripes near upper/lower knit trim so face stays clean
          // (uPatternMode >= 2.5 => solid pure crimson yarn ball!)
          float edgeDist = min(v, 1.0 - v);
          if (uPatternMode < 0.5) {
            // Nordic collar: delicate cream + warm gold stitched hem border & diamond dots
            if (edgeDist > 0.07 && edgeDist < 0.145) {
              isCream = 1.0;
            } else if (edgeDist >= 0.155 && edgeDist < 0.215) {
              float checker = mod(rowI + floor(colF), 2.0);
              isGold = step(0.5, checker);
              isPine = 1.0 - isGold;
            }
          } else if (uPatternMode < 1.5) {
            // Plush-pom collar: thick creamy sherpa trim along outer edge
            if (edgeDist < 0.145) {
              isCream = 1.0;
            }
          } else if (uPatternMode < 2.5) {
            // Holly-ribbon collar: classic twin cream + gold festive stripes
            if (edgeDist > 0.09 && edgeDist < 0.155) {
              isCream = 1.0;
            } else if (edgeDist > 0.185 && edgeDist < 0.23) {
              isGold = 1.0;
            }
          }
        } else {
          // Tail or Knitting WIP strip: full Christmas motif oriented cleanly along length u!
          // Measure row index from the hem end (u = 1) upward so WIP reveals motifs as it grows!
          float rowsFromHem = (1.0 - u) * rowScale;
          float centeredCol = colI - (colScale * 0.5 - 0.5);

          if (uPatternMode < 0.5) {
            // Style 0: Nordic Christmas Fair Isle (Cream/Gold/Pine bands + Knitted Snowflake!)
            if (rowsFromHem >= 2.0 && rowsFromHem < 3.6) {
              isCream = 1.0;
            } else if (rowsFromHem >= 3.6 && rowsFromHem < 5.4) {
              // Pine & gold festive Fair Isle zigzag band
              float zig = mod(colI + floor(rowsFromHem), 2.0);
              isPine = 1.0 - zig * 0.65;
              isGold = zig;
            } else if (rowsFromHem >= 5.4 && rowsFromHem < 6.8) {
              isCream = 1.0;
            } else if (rowsFromHem >= 8.0 && rowsFromHem < 15.0) {
              // Crisp 7x7 knitted Nordic snowflake centered on the scarf!
              float sRow = floor(rowsFromHem) - 11.0;
              float flake = evalSnowflakeMask(centeredCol, sRow);
              if (flake > 0.5) {
                if (abs(centeredCol) < 0.6 && abs(sRow) < 0.6) {
                  isGold = 1.0;
                } else {
                  isCream = 1.0;
                }
              }
            } else if (rowsFromHem >= 16.0 && rowsFromHem < 17.4) {
              isCream = 1.0;
            } else if (rowsFromHem >= 17.4 && rowsFromHem < 19.0) {
              float diamond = mod(colI, 2.0);
              isGold = diamond;
              isPine = 1.0 - diamond;
            } else if (rowsFromHem >= 19.0 && rowsFromHem < 20.2) {
              isCream = 1.0;
            } else if (rowsFromHem >= 22.5 && rowsFromHem < 26.5) {
              // Secondary delicate mini-star row higher up the scarf
              float sRow2 = floor(rowsFromHem) - 24.0;
              float smallStar = (abs(centeredCol) + abs(sRow2) <= 1.2) ? 1.0 : 0.0;
              float sideDot = (abs(abs(centeredCol) - 4.0) < 0.6 && abs(sRow2) < 0.6) ? 1.0 : 0.0;
              isCream = max(smallStar, sideDot);
            }
          } else if (uPatternMode < 1.5) {
            // Style 1: Plush Fleece Snowball (Chunky velvet crimson + plush snow-cream cuffed hem + subtle gold thread)
            if (rowsFromHem < 4.5) {
              isCream = 1.0;
            } else if (rowsFromHem >= 5.3 && rowsFromHem < 6.5) {
              isGold = 1.0;
            } else if (rowsFromHem >= 7.5 && rowsFromHem < 8.7) {
              isCream = 1.0;
            }
          } else {
            // Style 2: Holly Ribbon Classic (Twin crisp cream-white + champagne gold Christmas stripes)
            if (rowsFromHem >= 2.2 && rowsFromHem < 4.4) {
              isCream = 1.0;
            } else if (rowsFromHem >= 5.2 && rowsFromHem < 6.6) {
              isGold = 1.0;
            } else if (rowsFromHem >= 7.4 && rowsFromHem < 9.4) {
              isCream = 1.0;
            } else if (rowsFromHem >= 10.6 && rowsFromHem < 12.0) {
              isPine = 1.0;
            }
          }
        }

        // Apply woven motif colors cleanly into 3-stop shading ramps
        if (isCream > 0.5) {
          baseLit = uCreamLit;
          baseMid = mix(uCreamShadow, uCreamLit, 0.72);
          baseShadow = uCreamShadow;
          baseRim = vec3(1.0, 0.99, 0.96);
        } else if (isGold > 0.5) {
          baseLit = vec3(1.0, 0.91, 0.62);
          baseMid = uGold;
          baseShadow = vec3(0.56, 0.38, 0.12);
          baseRim = vec3(1.0, 0.94, 0.74);
        } else if (isPine > 0.5) {
          baseLit = vec3(0.18, 0.54, 0.36);
          baseMid = uPine;
          baseShadow = vec3(0.06, 0.24, 0.16);
          baseRim = vec3(0.45, 0.80, 0.60);
        }

        vec3 col = baseMid;
        if (uIs3D > 0.5) {
          vec3 N = normalize(vNormalV);
          vec3 V = normalize(vViewPos);
          vec3 L = normalize(vec3(-0.34, 0.74, 0.58));
          float ndl = dot(N, L);
          float litT = smoothstep(-0.48, 0.85, ndl);

          vec3 base = mix(baseShadow, baseMid, smoothstep(0.0, 0.54, litT));
          base = mix(base, baseLit, smoothstep(0.46, 1.0, litT));

          // Soft ambient occlusion near tucked knot / underside of wrap
          float knotAo = uIsCollar > 0.5 ? 1.0 : smoothstep(0.0, 0.14, u) * 0.24 + 0.76;
          float undersideAo = mix(0.80, 1.0, smoothstep(-0.88, 0.22, N.y));

          // Plush wool peach-fuzz rim light
          float ndv = max(dot(N, V), 0.0);
          float velvetRim = pow(1.0 - ndv, 2.35) * (0.26 + 0.14 * litT);

          // Soft wool micro-sheen
          vec3 H = normalize(L + V);
          float softSpec = pow(max(dot(N, H), 0.0), 10.0) * 0.07;

          col = base * (1.0 + knitRelief) * knotAo * undersideAo + baseRim * velvetRim + vec3(1.0, 0.88, 0.86) * softSpec;
        } else {
          col = baseMid * (1.0 + knitRelief * 0.45);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createPlushFleeceMaterial(opts?: { grainAmp?: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uLit: { value: new THREE.Color('#fffdf8') },
      uMid: { value: new THREE.Color('#ede7df') },
      uShadow: { value: new THREE.Color('#b6aeb8') },
      uRim: { value: new THREE.Color('#ffffff') },
      uGrainAmp: { value: opts?.grainAmp ?? 0.032 },
      uIs3D: { value: 1 },
    },
    vertexShader: `
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      void main() {
        vLocalPos = position;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uLit;
      uniform vec3 uMid;
      uniform vec3 uShadow;
      uniform vec3 uRim;
      uniform float uGrainAmp;
      uniform float uIs3D;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      varying vec3 vLocalPos;
      void main() {
        vec3 col = vec3(0.97, 0.95, 0.92);
        if (uIs3D > 0.5) {
          vec3 N = normalize(vNormalV);
          vec3 V = normalize(vViewPos);
          vec3 L = normalize(vec3(-0.34, 0.74, 0.58));
          float ndl = dot(N, L);
          float litT = smoothstep(-0.55, 0.85, ndl);
          vec3 base = mix(uShadow, uMid, smoothstep(0.0, 0.52, litT));
          base = mix(base, uLit, smoothstep(0.45, 1.0, litT));
          float g1 = sin(vLocalPos.x * 58.0 + sin(vLocalPos.z * 49.0)) * cos(vLocalPos.y * 54.0 + vLocalPos.x * 23.0);
          float g2 = sin((vLocalPos.x + vLocalPos.y - vLocalPos.z) * 86.0);
          float fleece = (g1 * 0.6 + g2 * 0.4) * uGrainAmp;
          float underShadow = mix(0.84, 1.0, smoothstep(-0.92, 0.20, N.y));
          float ndv = max(dot(N, V), 0.0);
          float rim = pow(1.0 - ndv, 2.8) * 0.16;
          col = base * (1.0 + fleece) * underShadow + uRim * rim;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function createSatinPropMaterial(
  baseHex: string,
  rimHex: string,
  specAmt = 0.36,
  rimAmt = 0.24,
  specPow = 28.0,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uBase: { value: new THREE.Color(baseHex) },
      uRim: { value: new THREE.Color(rimHex) },
      uSpec: { value: specAmt },
      uSpecPow: { value: specPow },
      uRimAmt: { value: rimAmt },
      uIs3D: { value: 1 },
    },
    vertexShader: `
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uBase;
      uniform vec3 uRim;
      uniform float uSpec;
      uniform float uSpecPow;
      uniform float uRimAmt;
      uniform float uIs3D;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vec3 col = uBase;
        if (uIs3D > 0.5) {
          vec3 N = normalize(vNormalV);
          vec3 V = normalize(vViewPos);
          vec3 L = normalize(vec3(-0.35, 0.72, 0.60));
          float wrap = clamp(dot(N, L) * 0.50 + 0.58, 0.24, 1.15);
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), uSpecPow) * uSpec;
          float fres = pow(1.0 - max(dot(N, V), 0.0), 2.3) * uRimAmt;
          col = uBase * mix(0.62, 1.16, wrap) + vec3(spec) + uRim * fres;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

// =============================================================================
// 2. Live-Deformable Thick Knitted Ribbon Mesh (`KnitRibbon3D`)
// Soft squircle cross-section + clean planar UVs + end caps + zero per-frame GC
// =============================================================================

class KnitRibbon3D {
  public readonly mesh: THREE.Mesh;
  private readonly geo: THREE.BufferGeometry;
  private readonly posAttr: THREE.BufferAttribute;
  private readonly normAttr: THREE.BufferAttribute;
  private readonly segs: number;
  private readonly ringSegs: number;

  // Preallocated scratch vectors
  private readonly centers: THREE.Vector3[] = [];
  private readonly tangents: THREE.Vector3[] = [];
  private readonly rights: THREE.Vector3[] = [];
  private readonly normals: THREE.Vector3[] = [];
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpN = new THREE.Vector3();
  private readonly ringCos: number[] = [];
  private readonly ringSin: number[] = [];
  private readonly ringSquircleX: number[] = [];
  private readonly ringSquircleY: number[] = [];

  public readonly endCenter = new THREE.Vector3();
  public readonly endRight = new THREE.Vector3(1, 0, 0);
  public readonly endNormal = new THREE.Vector3(0, 0, 1);
  public readonly endTangent = new THREE.Vector3(0, -1, 0);

  constructor(segs: number, ringSegs: number, material: THREE.Material, renderOrder = 22) {
    this.segs = segs;
    this.ringSegs = ringSegs;

    for (let j = 0; j <= ringSegs; j++) {
      const a = (j / ringSegs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      this.ringCos.push(ca);
      this.ringSin.push(sa);
      // Plump flat-woven squircle cross-section (broad knitted face + softly rounded wool edges!)
      this.ringSquircleX.push(Math.sign(ca) * Math.pow(Math.abs(ca), 0.62));
      this.ringSquircleY.push(Math.sign(sa) * Math.pow(Math.abs(sa), 0.76));
    }

    for (let i = 0; i <= segs; i++) {
      this.centers.push(new THREE.Vector3());
      this.tangents.push(new THREE.Vector3());
      this.rights.push(new THREE.Vector3());
      this.normals.push(new THREE.Vector3());
    }

    const ringStride = ringSegs + 1;
    const sideVerts = (segs + 1) * ringStride;
    const capVerts = 2 * (ringStride + 1); // start cap center+ring, end cap center+ring
    const totalVerts = sideVerts + capVerts;

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    const indices: number[] = [];

    // Side surface UVs: u = lengthwise (0..1), v = across width (0..1 cleanly mirrored front/back)
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      for (let j = 0; j <= ringSegs; j++) {
        const idx = i * ringStride + j;
        const vAcross = this.ringCos[j] * 0.5 + 0.5;
        uvs[idx * 2] = u;
        uvs[idx * 2 + 1] = vAcross;
      }
    }

    for (let i = 0; i < segs; i++) {
      for (let j = 0; j < ringSegs; j++) {
        const a = i * ringStride + j;
        const b = a + 1;
        const c = (i + 1) * ringStride + j;
        const d = c + 1;
        // Outward CCW winding in right-handed (R, N, T) frame where N = T x R
        indices.push(a, b, c, b, d, c);
      }
    }

    // Start cap (u = 0, outward normal -T) & End cap (u = 1, outward normal +T)
    const startCapCenter = sideVerts;
    uvs[startCapCenter * 2] = 0;
    uvs[startCapCenter * 2 + 1] = 0.5;
    for (let j = 0; j <= ringSegs; j++) {
      const vi = startCapCenter + 1 + j;
      uvs[vi * 2] = 0;
      uvs[vi * 2 + 1] = this.ringCos[j] * 0.5 + 0.5;
    }
    for (let j = 0; j < ringSegs; j++) {
      indices.push(startCapCenter, startCapCenter + 2 + j, startCapCenter + 1 + j);
    }

    const endCapCenter = startCapCenter + 1 + ringStride;
    uvs[endCapCenter * 2] = 1;
    uvs[endCapCenter * 2 + 1] = 0.5;
    for (let j = 0; j <= ringSegs; j++) {
      const vi = endCapCenter + 1 + j;
      uvs[vi * 2] = 1;
      uvs[vi * 2 + 1] = this.ringCos[j] * 0.5 + 0.5;
    }
    for (let j = 0; j < ringSegs; j++) {
      indices.push(endCapCenter, endCapCenter + 1 + j, endCapCenter + 2 + j);
    }

    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(positions, 3);
    this.normAttr = new THREE.BufferAttribute(normals, 3);
    this.geo.setAttribute('position', this.posAttr);
    this.geo.setAttribute('normal', this.normAttr);
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geo.setIndex(indices);

    this.mesh = new THREE.Mesh(this.geo, material);
    this.mesh.renderOrder = renderOrder;
    this.mesh.frustumCulled = false;
  }

  public update(
    spineFn: (u: number, out: THREE.Vector3) => void,
    rightHintFn: (u: number, out: THREE.Vector3) => void,
    halfWidthFn: (u: number) => number,
    halfThickFn: (u: number) => number,
  ): void {
    const segs = this.segs;
    const ringSegs = this.ringSegs;
    const ringStride = ringSegs + 1;

    for (let i = 0; i <= segs; i++) {
      spineFn(i / segs, this.centers[i]);
    }

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const prev = this.centers[Math.max(0, i - 1)];
      const next = this.centers[Math.min(segs, i + 1)];
      const T = this.tangents[i].subVectors(next, prev);
      if (T.lengthSq() < 1e-8) T.set(0, -1, 0);
      else T.normalize();

      rightHintFn(u, this.tmpV);
      // Orthogonalize right vector against tangent so ribbon never twists
      const R = this.rights[i].copy(this.tmpV).addScaledVector(T, -this.tmpV.dot(T));
      if (R.lengthSq() < 1e-8) R.set(1, 0, 0);
      else R.normalize();

      // Outward front normal N = cross(T, R) so front face points cleanly forward (+Z) when T=-Y, R=+X
      const N = this.normals[i].crossVectors(T, R).normalize();
      // Re-orthogonalize R = cross(N, T) to guarantee right-handed (R, N, T)
      R.crossVectors(N, T).normalize();
    }

    const posArr = this.posAttr.array as Float32Array;
    const normArr = this.normAttr.array as Float32Array;

    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const hw = halfWidthFn(u);
      const ht = halfThickFn(u);
      const C = this.centers[i];
      const R = this.rights[i];
      const N = this.normals[i];
      // Subtle knitted lengthwise ripple on loft
      const woolLoft = 1.0 + Math.sin(u * 42.0) * 0.025;

      for (let j = 0; j <= ringSegs; j++) {
        const sx = this.ringSquircleX[j] * hw;
        const sy = this.ringSquircleY[j] * ht * woolLoft;
        const idx = (i * ringStride + j) * 3;
        posArr[idx] = C.x + R.x * sx + N.x * sy;
        posArr[idx + 1] = C.y + R.y * sx + N.y * sy;
        posArr[idx + 2] = C.z + R.z * sx + N.z * sy;

        // Smooth analytic outward normal on squircle
        const nxLocal = this.ringCos[j] / Math.max(0.005, hw);
        const nyLocal = this.ringSin[j] / Math.max(0.005, ht);
        this.tmpN
          .set(
            R.x * nxLocal + N.x * nyLocal,
            R.y * nxLocal + N.y * nyLocal,
            R.z * nxLocal + N.z * nyLocal,
          )
          .normalize();
        normArr[idx] = this.tmpN.x;
        normArr[idx + 1] = this.tmpN.y;
        normArr[idx + 2] = this.tmpN.z;
      }
    }

    // Update start cap
    const sideVerts = (segs + 1) * ringStride;
    const startCap = sideVerts;
    const C0 = this.centers[0];
    const T0 = this.tangents[0];
    posArr[startCap * 3] = C0.x;
    posArr[startCap * 3 + 1] = C0.y;
    posArr[startCap * 3 + 2] = C0.z;
    normArr[startCap * 3] = -T0.x;
    normArr[startCap * 3 + 1] = -T0.y;
    normArr[startCap * 3 + 2] = -T0.z;
    for (let j = 0; j <= ringSegs; j++) {
      const src = j * 3;
      const dst = (startCap + 1 + j) * 3;
      posArr[dst] = posArr[src];
      posArr[dst + 1] = posArr[src + 1];
      posArr[dst + 2] = posArr[src + 2];
      normArr[dst] = -T0.x;
      normArr[dst + 1] = -T0.y;
      normArr[dst + 2] = -T0.z;
    }

    // Update end cap
    const endCap = startCap + 1 + ringStride;
    const CE = this.centers[segs];
    const TE = this.tangents[segs];
    posArr[endCap * 3] = CE.x;
    posArr[endCap * 3 + 1] = CE.y;
    posArr[endCap * 3 + 2] = CE.z;
    normArr[endCap * 3] = TE.x;
    normArr[endCap * 3 + 1] = TE.y;
    normArr[endCap * 3 + 2] = TE.z;
    const lastRingOffset = segs * ringStride;
    for (let j = 0; j <= ringSegs; j++) {
      const src = (lastRingOffset + j) * 3;
      const dst = (endCap + 1 + j) * 3;
      posArr[dst] = posArr[src];
      posArr[dst + 1] = posArr[src + 1];
      posArr[dst + 2] = posArr[src + 2];
      normArr[dst] = TE.x;
      normArr[dst + 1] = TE.y;
      normArr[dst + 2] = TE.z;
    }

    this.endCenter.copy(CE);
    this.endRight.copy(this.rights[segs]);
    this.endNormal.copy(this.normals[segs]);
    this.endTangent.copy(TE);

    this.posAttr.needsUpdate = true;
    this.normAttr.needsUpdate = true;
  }

  public dispose(): void {
    this.geo.dispose();
  }
}

// =============================================================================
// 3. Static Sculpted Plush Scarf Collar, Knot, Pom-Pom, Holly & Bell Builders
// =============================================================================

/**
 * Builds a single closed stadium-section knitted wrap ring around KuroCat's oval neck (Z_SCALE = 0.82).
 * Clean UVs: u = around neck, v = vertical across wrap height so stripes & knit ribs align naturally!
 */
function buildScarfWrapRingGeometry(opts: {
  radius: number;
  yBase: number;
  frontDip: number;
  tiltAngle: number;
  halfHeight: number;
  halfThick: number;
  backDrop?: number;
  uSegs?: number;
  vSegs?: number;
}): THREE.BufferGeometry {
  const {
    radius,
    yBase,
    frontDip,
    tiltAngle,
    halfHeight,
    halfThick,
    backDrop = 0,
    uSegs = 56,
    vSegs = 18,
  } = opts;

  const verts = (uSegs + 1) * (vSegs + 1);
  const pos = new Float32Array(verts * 3);
  const uv = new Float32Array(verts * 2);
  const indices: number[] = [];

  for (let i = 0; i <= uSegs; i++) {
    const u = i / uSegs;
    const a = u * Math.PI * 2;
    const sinA = Math.sin(a);
    const cosA = Math.cos(a);

    // Subtle organic hand-wrapped pillow fullness around the neck
    const organic = 1.0 + Math.sin(a * 5.0 + tiltAngle) * 0.018 + Math.cos(a * 9.0) * 0.010;
    const r = radius * organic;
    const cx = sinA * r;
    const cz = cosA * r * Z_SCALE;
    // Slight cozy chin dip (or negative frontDip = front mouth-cover rise!) + optional nape drop
    const frontShift = Math.max(0, cosA) * frontDip;
    const backShift = Math.max(0, -cosA) * backDrop;
    const diagTilt = Math.sin(a + 0.44) * tiltAngle;
    const cy = yBase - frontShift - backShift + diagTilt;

    // Outward radial unit vector on the oval neck
    const outX = sinA;
    const outZ = cosA / Z_SCALE;
    const outLen = Math.hypot(outX, outZ) || 1;
    const rxDir = outX / outLen;
    const rzDir = outZ / outLen;

    for (let j = 0; j <= vSegs; j++) {
      const vFrac = j / vSegs;
      const b = vFrac * Math.PI * 2;
      const cb = Math.cos(b); // outward radial
      const sb = Math.sin(b); // vertical Y

      // Plump rounded scarf-fold cross-section (tall cozy knit collar)
      const radOff = Math.sign(cb) * Math.pow(Math.abs(cb), 0.76) * halfThick * organic;
      const yOff = Math.sign(sb) * Math.pow(Math.abs(sb), 0.64) * halfHeight * organic;

      // Gently tuck top edge slightly inward toward neck fur so scarf hugs snugly with zero gap
      const topTuck = sb > 0 ? -sb * 0.014 : sb * -0.008;

      const idx = i * (vSegs + 1) + j;
      pos[idx * 3] = cx + rxDir * (radOff + topTuck);
      pos[idx * 3 + 1] = cy + yOff;
      pos[idx * 3 + 2] = cz + rzDir * (radOff + topTuck) * Z_SCALE;

      // v in [0,1] runs bottom -> top cleanly across both inner & outer faces
      uv[idx * 2] = u;
      uv[idx * 2 + 1] = sb * 0.5 + 0.5;
    }
  }

  const stride = vSegs + 1;
  for (let i = 0; i < uSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      // Outward CCW winding around the oval neck
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Plump sculpted folded knit knot pillow where the collar loops into the twin hanging tails.
 */
function buildScarfKnotGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.112, 22, 16);
  const pos = geo.attributes.position;
  const uv = geo.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const nx = x / 0.112;
    const ny = y / 0.112;
    const nz = z / 0.112;
    // Soft diagonal knit tuck pinch across the knot center so it reads as looped wool, not a ball!
    const pinch = 1.0 - Math.exp(-Math.pow((nx * 0.85 - ny * 0.55) / 0.34, 2)) * 0.11;
    const fluff = 1.0 + Math.sin(nx * 6.0 + ny * 5.0) * 0.025;
    x *= 1.18 * pinch * fluff;
    y *= 0.88 * fluff;
    z *= 0.78 * pinch * fluff;
    pos.setXYZ(i, x, y, z);
    // Keep collar UV centered in rich crimson (away from edge stripes)
    uv.setXY(i, (nx * 0.12 + 0.5), 0.5 + ny * 0.12);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildPlushPomGeometry(radius: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(radius, 20, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = x / radius;
    const ny = y / radius;
    const nz = z / radius;
    const fluff =
      1.0 +
      Math.sin(nx * 5.2 + ny * 4.4) * Math.cos(nz * 5.0) * 0.036 +
      Math.cos(ny * 7.5 - nx * 4.8) * 0.018;
    pos.setXYZ(i, x * fluff, y * fluff * 0.96, z * fluff);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted 3D festive holly leaf with gentle scalloped points & central fold crease.
 */
function buildHollyLeafGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.028, 0.015, 0.046, 0.044);
  shape.quadraticCurveTo(0.032, 0.062, 0.044, 0.088);
  shape.quadraticCurveTo(0.024, 0.105, 0.0, 0.132);
  shape.quadraticCurveTo(-0.024, 0.105, -0.044, 0.088);
  shape.quadraticCurveTo(-0.032, 0.062, -0.046, 0.044);
  shape.quadraticCurveTo(-0.028, 0.015, 0, 0);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.010,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.translate(0, 0, -0.005);
  // Gently cup the holly leaf outward for lush 3D figurine volume
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const cup = Math.abs(x) * 0.24 - y * y * 0.65;
    pos.setZ(i, z + cup);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildYarnBallGeometry(radius: number): THREE.BufferGeometry {
  const parts: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }> = [];
  const disposeLater: THREE.BufferGeometry[] = [];

  const core = new THREE.SphereGeometry(radius * 0.94, 14, 11);
  core.scale(1.03, 0.94, 1.01);
  parts.push({ geo: core });
  disposeLater.push(core);

  const band = new THREE.TorusGeometry(radius * 0.94, radius * 0.145, 7, 22);
  disposeLater.push(band);
  const wraps: Array<[number, number, number]> = [
    [0.25, 0.0, 0.15],
    [1.20, 0.55, 0.10],
    [0.65, 1.25, -0.30],
    [-0.45, 0.85, 0.72],
    [1.48, -0.40, 0.95],
    [0.10, -1.05, 0.45],
  ];
  const euler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();
  for (const [rx, ry, rz] of wraps) {
    euler.set(rx, ry, rz);
    quat.setFromEuler(euler);
    parts.push({ geo: band, matrix: new THREE.Matrix4().compose(pos, quat, scl) });
  }

  const merged = mergeStaticGeometries(parts);
  // Set smooth spherical UVs so knit shader renders evenly on yarn ball
  const pAttr = merged.attributes.position;
  const uvArr = new Float32Array(pAttr.count * 2);
  for (let i = 0; i < pAttr.count; i++) {
    const x = pAttr.getX(i);
    const y = pAttr.getY(i);
    const z = pAttr.getZ(i);
    const ang = Math.atan2(z, x) / (Math.PI * 2) + 0.5;
    uvArr[i * 2] = ang;
    uvArr[i * 2 + 1] = clamp(y / (radius * 2) + 0.5, 0.35, 0.65);
  }
  merged.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  for (const g of disposeLater) g.dispose();
  return merged;
}

function buildNeedleGeometry(): { shaftGeo: THREE.BufferGeometry; beadGeo: THREE.BufferGeometry } {
  const shaftGeo = new THREE.CylinderGeometry(0.0055, 0.0135, 0.61, 8);
  shaftGeo.translate(0, 0.035, 0);
  const beadGeo = new THREE.SphereGeometry(0.028, 9, 8);
  beadGeo.translate(0, -0.275, 0);
  return { shaftGeo, beadGeo };
}

function makeYarnShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 3, 32, 32, 30);
  grad.addColorStop(0, 'rgba(8, 8, 12, 0.42)');
  grad.addColorStop(0.6, 'rgba(8, 8, 12, 0.16)');
  grad.addColorStop(1, 'rgba(8, 8, 12, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function styleToModeNumber(style: ChristmasScarfStyle): number {
  return style === 'plush-pom' ? 1 : style === 'holly-ribbon' ? 2 : 0;
}

// =============================================================================
// 4. Wearable 3D Red Christmas Scarf (`WearableChristmasScarf3D`)
// Attached to `catRoot`, tracks neck radius, spine bend, squash, head tilt,
// typing impulse & scruff physics with live spring-driven draping knit tails!
// =============================================================================

export interface WearableChristmasScarfUpdateInput {
  dt: number;
  visible: boolean;
  style: ChristmasScarfStyle;
  charm: ChristmasScarfCharm;
  coverage?: ChristmasScarfCoverage;
  collarY: number;
  collarR: number;
  radiusAtY: number;
  spineWeight: number;
  spineSlope: number;
  sinkWeight: number;
  bendX: number;
  bendZ: number;
  squash: number;
  headRoll: number;
  headPitch: number;
  headYaw: number;
  scruffSwing: number;
  scruffAmt: number;
  typingExcite?: number;
  contour?: CatContourResolved;
  renderStyle: RenderStyle3D;
}

export class WearableChristmasScarf3D {
  public readonly root = new THREE.Group();

  private readonly collarMat: THREE.ShaderMaterial;
  private readonly tailMat: THREE.ShaderMaterial;
  private readonly fleeceMat: THREE.ShaderMaterial;
  private readonly hollyLeafMat: THREE.ShaderMaterial;
  private readonly berryMat: THREE.ShaderMaterial;
  private readonly goldBellMat: THREE.ShaderMaterial;
  private readonly darkSlitMat: THREE.MeshBasicMaterial;

  private readonly neckCollarGroup = new THREE.Group();
  private readonly lowerWrapMesh: THREE.Mesh;
  private readonly upperWrapMesh: THREE.Mesh;
  private readonly snugCollarGroup = new THREE.Group();
  private readonly knotAnchor = new THREE.Group();
  private readonly knotMesh: THREE.Mesh;

  // Twin live-deformable flat woven knit tails
  private readonly mainTail: KnitRibbon3D;
  private readonly subTail: KnitRibbon3D;

  // Fringe tassels (shown for 'nordic' and 'holly-ribbon')
  private readonly fringeGroup = new THREE.Group();
  private readonly mainTassels: THREE.Mesh[] = [];
  private readonly subTassels: THREE.Mesh[] = [];

  // Plush snow-white fleece pom-poms (shown for 'plush-pom')
  private readonly pomGroup = new THREE.Group();
  private readonly mainPom: THREE.Mesh;
  private readonly subPom: THREE.Mesh;

  // Optional knot charms (Holly & Berries / Mini Gold Bell)
  private readonly hollyGroup = new THREE.Group();
  private readonly bellPivot = new THREE.Group();

  // Live springs & strictly incremental phase accumulators
  private readonly popSpring = new Spring1D(0, 6.4, 0.54);
  private readonly swayXSpring = new Spring1D(0, 3.6, 0.44);
  private readonly liftSpring = new Spring1D(0, 4.4, 0.48);
  private readonly bellSpring = new Spring1D(0, 4.8, 0.36);

  private flutterPhase = 0;
  private prevHeadRoll = 0;
  private prevBendX = 0;
  private prevSquash = 0;
  private readonly baseCollarR: number;

  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor(baseCollarR = 0.57) {
    this.baseCollarR = baseCollarR;
    this.root.name = 'wearableChristmasScarf3D';

    this.collarMat = createChristmasScarfKnitMaterial({ isCollar: true, patternMode: 0 });
    this.tailMat = createChristmasScarfKnitMaterial({ isCollar: false, patternMode: 0 });
    this.fleeceMat = createPlushFleeceMaterial({ grainAmp: 0.032 });
    this.hollyLeafMat = createSatinPropMaterial('#1c6d44', '#6ee7a8', 0.30, 0.24, 22.0);
    this.berryMat = createSatinPropMaterial('#e11d3a', '#ff99a8', 0.62, 0.28, 38.0);
    this.goldBellMat = createSatinPropMaterial('#efc04e', '#fff4c2', 0.65, 0.30, 34.0);
    this.darkSlitMat = new THREE.MeshBasicMaterial({ color: '#2b1b0a' });

    // 1) Chunky double-wrap knitted neck collar (classic 'neck' coverage — preserved unchanged!)
    const lowerGeo = buildScarfWrapRingGeometry({
      radius: baseCollarR + 0.060,
      yBase: -0.052,
      frontDip: 0.026,
      tiltAngle: -0.012,
      halfHeight: 0.072,
      halfThick: 0.056,
    });
    this.lowerWrapMesh = new THREE.Mesh(lowerGeo, this.collarMat);
    this.lowerWrapMesh.renderOrder = 21;
    this.neckCollarGroup.add(this.lowerWrapMesh);

    const upperGeo = buildScarfWrapRingGeometry({
      radius: baseCollarR + 0.052,
      yBase: 0.024,
      frontDip: 0.030,
      tiltAngle: 0.018,
      halfHeight: 0.070,
      halfThick: 0.054,
    });
    this.upperWrapMesh = new THREE.Mesh(upperGeo, this.collarMat);
    this.upperWrapMesh.renderOrder = 22;
    this.neckCollarGroup.add(this.upperWrapMesh);
    this.root.add(this.neckCollarGroup);

    // 1b) Cozy oversized 3-wrap high cowl ('snug' coverage — snuggles up over cheeks & covers mouth!)
    const snugLowGeo = buildScarfWrapRingGeometry({
      radius: baseCollarR + 0.068,
      yBase: -0.054,
      frontDip: 0.022,
      tiltAngle: -0.010,
      halfHeight: 0.074,
      halfThick: 0.058,
    });
    const snugLowMesh = new THREE.Mesh(snugLowGeo, this.collarMat);
    snugLowMesh.renderOrder = 21;

    const snugMidGeo = buildScarfWrapRingGeometry({
      radius: baseCollarR + 0.098,
      yBase: 0.048,
      frontDip: 0.008,
      tiltAngle: 0.016,
      backDrop: 0.018,
      halfHeight: 0.078,
      halfThick: 0.062,
    });
    const snugMidMesh = new THREE.Mesh(snugMidGeo, this.collarMat);
    snugMidMesh.renderOrder = 22;

    const snugTopGeo = buildScarfWrapRingGeometry({
      radius: baseCollarR + 0.112,
      yBase: 0.156,
      frontDip: -0.024, // Gentle cozy rise over the mouth right below the big glowing eyes!
      tiltAngle: -0.012,
      backDrop: 0.045, // Softly curves slightly lower at back of head like a real bundled winter wrap
      halfHeight: 0.072,
      halfThick: 0.060,
    });
    const snugTopMesh = new THREE.Mesh(snugTopGeo, this.collarMat);
    snugTopMesh.renderOrder = 23;

    this.snugCollarGroup.add(snugLowMesh, snugMidMesh, snugTopMesh);
    this.snugCollarGroup.visible = false;
    this.root.add(this.snugCollarGroup);

    // 2) Asymmetric front-left cozy loop-through knot (balances Santa Hat drooping right!)
    const knotAng = -0.44;
    const rKnot = baseCollarR + 0.095;
    this.knotAnchor.position.set(
      Math.sin(knotAng) * rKnot,
      -0.052,
      Math.cos(knotAng) * rKnot * Z_SCALE,
    );
    this.root.add(this.knotAnchor);

    const knotGeo = buildScarfKnotGeometry();
    this.knotMesh = new THREE.Mesh(knotGeo, this.collarMat);
    this.knotMesh.rotation.set(0.10, -0.36, 0.14);
    this.knotMesh.renderOrder = 24;
    this.knotAnchor.add(this.knotMesh);

    // 3) Twin live-animated thick woven knit scarf tails
    this.mainTail = new KnitRibbon3D(16, 14, this.tailMat, 25);
    this.subTail = new KnitRibbon3D(14, 12, this.tailMat, 23);
    this.knotAnchor.add(this.subTail.mesh, this.mainTail.mesh);

    // 4) Fluffy cream twisted yarn fringe tassels at both hems (for 'nordic' & 'holly-ribbon')
    const tasselGeo = new THREE.CapsuleGeometry(0.0115, 0.068, 4, 8);
    tasselGeo.translate(0, -0.044, 0);
    for (let i = 0; i < 6; i++) {
      const m = new THREE.Mesh(tasselGeo, this.fleeceMat);
      m.renderOrder = 26;
      this.fringeGroup.add(m);
      this.mainTassels.push(m);
    }
    for (let i = 0; i < 5; i++) {
      const m = new THREE.Mesh(tasselGeo, this.fleeceMat);
      m.renderOrder = 24;
      this.fringeGroup.add(m);
      this.subTassels.push(m);
    }
    this.knotAnchor.add(this.fringeGroup);

    // 5) Twin velvety white snow-fleece pom-poms (for 'plush-pom', 1:1 sibling to Santa Hat!)
    const pomGeoMain = buildPlushPomGeometry(0.066);
    const pomGeoSub = buildPlushPomGeometry(0.054);
    this.mainPom = new THREE.Mesh(pomGeoMain, this.fleeceMat);
    this.mainPom.renderOrder = 26;
    this.subPom = new THREE.Mesh(pomGeoSub, this.fleeceMat);
    this.subPom.renderOrder = 24;
    this.pomGroup.add(this.subPom, this.mainPom);
    this.knotAnchor.add(this.pomGroup);

    // 6) Optional Holly Leaves & Glossy Red Berries Pin on the knot
    const leafGeo = buildHollyLeafGeometry();
    const leafL = new THREE.Mesh(leafGeo, this.hollyLeafMat);
    leafL.position.set(-0.012, 0.008, 0.088);
    leafL.rotation.set(-0.18, -0.35, 0.78);
    leafL.scale.setScalar(1.05);
    leafL.renderOrder = 27;

    const leafR = new THREE.Mesh(leafGeo, this.hollyLeafMat);
    leafR.position.set(0.016, 0.002, 0.090);
    leafR.rotation.set(-0.14, 0.16, -0.92);
    leafR.scale.setScalar(0.95);
    leafR.renderOrder = 27;

    const berryGeo = new THREE.SphereGeometry(0.022, 12, 10);
    const berryOffsets: Array<[number, number, number]> = [
      [0.0, 0.016, 0.104],
      [-0.022, -0.008, 0.102],
      [0.020, -0.006, 0.103],
    ];
    for (const [bx, by, bz] of berryOffsets) {
      const b = new THREE.Mesh(berryGeo, this.berryMat);
      b.position.set(bx, by, bz);
      b.renderOrder = 28;
      this.hollyGroup.add(b);
    }
    this.hollyGroup.add(leafL, leafR);
    this.knotAnchor.add(this.hollyGroup);

    // 7) Optional Mini Christmas Gold Jingle Bell hanging below the knot
    this.bellPivot.position.set(0.012, -0.048, 0.095);
    const bellBallGeo = new THREE.SphereGeometry(0.046, 16, 12);
    const bellBall = new THREE.Mesh(bellBallGeo, this.goldBellMat);
    bellBall.position.y = -0.046;
    bellBall.renderOrder = 28;

    const bellRingGeo = new THREE.TorusGeometry(0.015, 0.005, 8, 14);
    const bellRing = new THREE.Mesh(bellRingGeo, this.goldBellMat);
    bellRing.position.y = -0.005;
    bellRing.renderOrder = 28;

    const bellSlitGeo = new THREE.BoxGeometry(0.044, 0.009, 0.012);
    const bellSlit = new THREE.Mesh(bellSlitGeo, this.darkSlitMat);
    bellSlit.position.set(0, -0.062, 0.040);
    bellSlit.renderOrder = 29;

    const bellCenterDotGeo = new THREE.SphereGeometry(0.010, 8, 8);
    const bellDot = new THREE.Mesh(bellCenterDotGeo, this.darkSlitMat);
    bellDot.position.set(0, -0.062, 0.043);
    bellDot.renderOrder = 29;

    this.bellPivot.add(bellRing, bellBall, bellSlit, bellDot);
    this.knotAnchor.add(this.bellPivot);

    this.root.visible = false;

    this.disposables.push(
      this.collarMat,
      this.tailMat,
      this.fleeceMat,
      this.hollyLeafMat,
      this.berryMat,
      this.goldBellMat,
      this.darkSlitMat,
      lowerGeo,
      upperGeo,
      snugLowGeo,
      snugMidGeo,
      snugTopGeo,
      knotGeo,
      tasselGeo,
      pomGeoMain,
      pomGeoSub,
      leafGeo,
      berryGeo,
      bellBallGeo,
      bellRingGeo,
      bellSlitGeo,
      bellCenterDotGeo,
      this.mainTail,
      this.subTail,
    );
  }

  public triggerPopIn(celebrate = false): void {
    this.popSpring.set(0.01);
    this.popSpring.kick(celebrate ? 9.8 : 5.8);
    this.liftSpring.kick(celebrate ? 3.2 : 1.5);
    this.swayXSpring.kick(celebrate ? -2.6 : -1.0);
    this.bellSpring.kick(celebrate ? 4.2 : 1.8);
  }

  public kickImpulse(dirX = 1, strength = 1): void {
    this.swayXSpring.kick(dirX * 1.15 * strength);
    this.liftSpring.kick(0.75 * strength);
    this.bellSpring.kick(dirX * 2.1 * strength);
  }

  public snapVisible(visible: boolean): void {
    this.popSpring.set(visible ? 1 : 0);
    this.root.visible = visible;
  }

  public update(input: WearableChristmasScarfUpdateInput): void {
    const {
      dt,
      visible,
      style,
      charm,
      coverage = 'neck',
      collarY,
      collarR,
      radiusAtY,
      spineWeight,
      spineSlope,
      sinkWeight,
      bendX,
      bendZ,
      squash,
      headRoll,
      headPitch,
      headYaw,
      scruffSwing,
      scruffAmt,
      typingExcite = 0,
      renderStyle,
    } = input;

    const popScale = clamp(this.popSpring.step(visible ? 1 : 0, dt), 0, 1.32);
    if (!visible && popScale < 0.012) {
      this.root.visible = false;
      this.prevHeadRoll = headRoll;
      this.prevBendX = bendX;
      this.prevSquash = squash;
      return;
    }
    this.root.visible = true;

    const is3d = renderStyle === '3d' ? 1.0 : 0.0;
    const modeNum = styleToModeNumber(style);
    this.collarMat.uniforms.uIs3D.value = is3d;
    this.collarMat.uniforms.uPatternMode.value = modeNum;
    this.tailMat.uniforms.uIs3D.value = is3d;
    this.tailMat.uniforms.uPatternMode.value = modeNum;
    this.fleeceMat.uniforms.uIs3D.value = is3d;
    this.hollyLeafMat.uniforms.uIs3D.value = is3d;
    this.berryMat.uniforms.uIs3D.value = is3d;
    this.goldBellMat.uniforms.uIs3D.value = is3d;

    // Toggle hem finish, coverage & knot charms cleanly
    const isSnug = coverage === 'snug';
    this.neckCollarGroup.visible = !isSnug;
    this.snugCollarGroup.visible = isSnug;
    const knotAng = -0.44;
    const rKnot = this.baseCollarR + (isSnug ? 0.118 : 0.095);
    this.knotAnchor.position.set(
      Math.sin(knotAng) * rKnot,
      isSnug ? -0.044 : -0.052,
      Math.cos(knotAng) * rKnot * Z_SCALE,
    );

    const usePoms = style === 'plush-pom';
    this.pomGroup.visible = usePoms;
    this.fringeGroup.visible = !usePoms;
    this.hollyGroup.visible = charm === 'holly';
    this.bellPivot.visible = charm === 'bell';

    // Strictly incremental phase accumulation (zero elapsed*freq drift!)
    const flutterFreq = 1.65 + clamp(typingExcite, 0, 1) * 2.4 + scruffAmt * 2.2;
    this.flutterPhase = (this.flutterPhase + dt * flutterFreq) % (Math.PI * 2);

    const safeDt = Math.max(0.004, dt);
    const dRoll = clamp((headRoll - this.prevHeadRoll) / safeDt, -6, 6);
    const dBendX = clamp((bendX - this.prevBendX) / safeDt, -6, 6);
    const dSquash = clamp((squash - this.prevSquash) / safeDt, -6, 6);
    this.prevHeadRoll = headRoll;
    this.prevBendX = bendX;
    this.prevSquash = squash;

    // Spring-driven cloth inertia on the twin scarf tails
    const swayTarget = clamp(
      -headRoll * 0.28 -
        dRoll * 0.048 -
        dBendX * 0.085 +
        scruffSwing * scruffAmt * 0.36 -
        headYaw * 0.08 +
        Math.sin(this.flutterPhase) * (0.016 + typingExcite * 0.022),
      -0.38,
      0.38,
    );
    const liftTarget = clamp(
      -dSquash * 0.068 +
        Math.abs(swayTarget) * 0.16 +
        Math.cos(this.flutterPhase * 0.7) * 0.010,
      -0.14,
      0.24,
    );
    const swayX = this.swayXSpring.step(swayTarget, dt);
    const lift = this.liftSpring.step(liftTarget, dt);
    const bellAng = this.bellSpring.step(clamp(swayTarget * 1.45, -0.58, 0.58), dt);

    // Track exact neck position & contour scale on KuroCat's live deformable spine
    const y = collarY - 0.028 - 0.14 * clamp(headPitch + 0.05, 0, 0.42);
    const radiusScale = (radiusAtY / Math.max(0.05, collarR)) * (collarR / this.baseCollarR);
    const tx = clamp(Math.atan(bendZ * spineSlope) * 0.42, -0.15, 0.15);
    const tz = clamp(-Math.atan(bendX * spineSlope) * 0.42, -0.15, 0.15);

    this.root.position.set(
      bendX * spineWeight,
      y * (1 - squash * sinkWeight),
      bendZ * spineWeight,
    );
    this.root.rotation.set(tx, headYaw * 0.12, tz);
    this.root.scale.set(
      radiusScale * popScale,
      popScale,
      radiusScale * popScale,
    );

    // 1) Update Primary Front Scarf Tail (curves forward cleanly over chubby chest!)
    const mainLen = 0.42;
    this.mainTail.update(
      (u, out) => {
        const flex = u * u;
        const breeze = Math.sin(this.flutterPhase - u * 1.8) * 0.012 * flex;
        const x =
          -0.018 -
          u * 0.058 +
          swayX * 0.42 * flex +
          breeze;
        const yPos =
          -0.012 -
          u * mainLen +
          lift * 0.24 * flex;
        // Gentle forward drape clearing KuroCat's swelling upper/mid chest with zero clipping!
        const z =
          0.032 +
          Math.sin(u * Math.PI * 0.62) * 0.088 +
          u * 0.062 +
          lift * 0.16 * flex;
        out.set(x, yPos, z);
      },
      (u, out) => {
        // Slightly angled along the front-left chest surface
        out.set(0.92, -0.06 * u, 0.38).normalize();
      },
      (u) => mix(0.068, 0.104, smoothstep(0.0, 0.85, u)),
      (u) => mix(0.026, 0.022, u),
    );

    // 2) Update Secondary Under Scarf Tail (peeks neatly inward-right behind main tail!)
    const subLen = 0.33;
    this.subTail.update(
      (u, out) => {
        const flex = u * u;
        const breeze = Math.sin(this.flutterPhase - 0.7 - u * 1.9) * 0.010 * flex;
        const x =
          0.038 +
          u * 0.105 +
          swayX * 0.34 * flex +
          breeze;
        const yPos =
          -0.018 -
          u * subLen +
          lift * 0.18 * flex;
        const z =
          0.010 +
          Math.sin(u * Math.PI * 0.60) * 0.072 +
          u * 0.048 +
          lift * 0.12 * flex;
        out.set(x, yPos, z);
      },
      (u, out) => {
        out.set(0.95, 0.04 * u, 0.28).normalize();
      },
      (u) => mix(0.058, 0.086, smoothstep(0.0, 0.85, u)),
      (u) => mix(0.022, 0.019, u),
    );

    // 3) Sync hem fringe tassels OR snow-white pom-poms directly to live tail ends
    if (!usePoms) {
      const mCount = this.mainTassels.length;
      for (let i = 0; i < mCount; i++) {
        const frac = mCount > 1 ? (i / (mCount - 1)) * 2 - 1 : 0;
        const tassel = this.mainTassels[i];
        tassel.position
          .copy(this.mainTail.endCenter)
          .addScaledVector(this.mainTail.endRight, frac * 0.086)
          .addScaledVector(this.mainTail.endNormal, 0.004);
        const phaseLag = Math.sin(this.flutterPhase * 1.15 + i * 0.55) * 0.07;
        tassel.rotation.set(
          0.14 + lift * 0.45,
          0,
          swayX * 0.95 + frac * 0.14 + phaseLag,
        );
      }

      const sCount = this.subTassels.length;
      for (let i = 0; i < sCount; i++) {
        const frac = sCount > 1 ? (i / (sCount - 1)) * 2 - 1 : 0;
        const tassel = this.subTassels[i];
        tassel.position
          .copy(this.subTail.endCenter)
          .addScaledVector(this.subTail.endRight, frac * 0.070)
          .addScaledVector(this.subTail.endNormal, 0.004);
        const phaseLag = Math.sin(this.flutterPhase * 1.15 + i * 0.65 + 1.1) * 0.06;
        tassel.rotation.set(
          0.12 + lift * 0.35,
          0,
          swayX * 0.78 + frac * 0.12 + phaseLag,
        );
      }
    } else {
      this.mainPom.position
        .copy(this.mainTail.endCenter)
        .addScaledVector(this.mainTail.endTangent, 0.044)
        .addScaledVector(this.mainTail.endNormal, 0.008);
      this.mainPom.rotation.set(lift * 1.1, 0, -swayX * 1.3);

      this.subPom.position
        .copy(this.subTail.endCenter)
        .addScaledVector(this.subTail.endTangent, 0.036)
        .addScaledVector(this.subTail.endNormal, 0.006);
      this.subPom.rotation.set(lift * 0.9, 0, -swayX * 1.1);
    }

    // 4) Gentle bell swing if bell charm active
    if (charm === 'bell') {
      this.bellPivot.rotation.set(0.08 + lift * 0.45, 0, bellAng);
    }
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

// =============================================================================
// 5. Active 3D Scarf Knitting Props (`ScarfKnittingProps3D`)
// Crimson yarn ball + live yarn strand + crossed bamboo needles +
// 4-Stage Growing Wide Knitted Christmas Scarf WIP!
// =============================================================================

export interface ScarfKnittingPropsUpdateInput {
  dt: number;
  knitAmt: number;
  knitPhase: number;
  progress: number;
  style: ChristmasScarfStyle;
  pawL: THREE.Vector3;
  pawR: THREE.Vector3;
  stitchCenter: THREE.Vector3;
  yarnHome: THREE.Vector3;
  yarnCtrl?: THREE.Vector3;
  renderStyle: RenderStyle3D;
}

export class ScarfKnittingProps3D {
  public readonly root = new THREE.Group();

  private readonly yarnBallMat: THREE.ShaderMaterial;
  private readonly wipScarfMat: THREE.ShaderMaterial;
  private readonly whiteFleeceMat: THREE.ShaderMaterial;
  private readonly bambooMat: THREE.ShaderMaterial;
  private readonly beadMat: THREE.ShaderMaterial;
  private readonly shadowTex: THREE.CanvasTexture;
  private readonly shadowMat: THREE.MeshBasicMaterial;

  private readonly yarnBallRoot = new THREE.Group();
  private readonly yarnBallMesh: THREE.Mesh;
  private readonly yarnShadow: THREE.Mesh;
  private readonly yarnStrand: TaperTube3D;

  private readonly needleL = new THREE.Group();
  private readonly needleR = new THREE.Group();
  private readonly stitchBeadL: THREE.Mesh;
  private readonly stitchBeadR: THREE.Mesh;

  private readonly wipGroup = new THREE.Group();
  private readonly wipRibbon: KnitRibbon3D;
  private readonly wipTasselGroup = new THREE.Group();
  private readonly wipTassels: THREE.Mesh[] = [];
  private readonly wipPom: THREE.Mesh;

  private yarnRollX = 0;
  private yarnRollZ = 0;
  private lastStitchHalf = 0;
  private readonly yarnHopSpring = new Spring1D(0, 6.2, 0.52);

  // Scratch vectors
  private readonly vDirL = new THREE.Vector3();
  private readonly vDirR = new THREE.Vector3();
  private readonly vUp = new THREE.Vector3(0, 1, 0);
  private readonly vYarnStart = new THREE.Vector3();
  private readonly vYarnEnd = new THREE.Vector3();
  private readonly vYarnCtrl = new THREE.Vector3();

  private readonly disposables: Array<{ dispose(): void }> = [];

  constructor() {
    this.root.name = 'scarfKnittingProps3D';

    this.yarnBallMat = createChristmasScarfKnitMaterial({ isCollar: true, patternMode: 3 });
    this.wipScarfMat = createChristmasScarfKnitMaterial({ isCollar: false, isWip: true, patternMode: 0 });
    this.whiteFleeceMat = createPlushFleeceMaterial({ grainAmp: 0.032 });
    this.bambooMat = createSatinPropMaterial('#dfb477', '#fff0cf', 0.34, 0.24);
    this.beadMat = createSatinPropMaterial('#e8b23c', '#fff4bd', 0.56, 0.32);

    this.shadowTex = makeYarnShadowTexture();
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: this.shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.72,
    });

    // 1) Cozy Crimson Yarn Ball resting on the desk beside the cat's left hip
    const ballGeo = buildYarnBallGeometry(0.185);
    this.yarnBallMesh = new THREE.Mesh(ballGeo, this.yarnBallMat);
    this.yarnBallMesh.renderOrder = 8;

    const shadowGeo = new THREE.PlaneGeometry(0.46, 0.40);
    this.yarnShadow = new THREE.Mesh(shadowGeo, this.shadowMat);
    this.yarnShadow.rotation.x = -Math.PI / 2;
    this.yarnShadow.position.y = -0.178;
    this.yarnShadow.renderOrder = 1;

    this.yarnBallRoot.add(this.yarnShadow, this.yarnBallMesh);
    this.root.add(this.yarnBallRoot);

    // 2) Live Catenary Yarn Strand from yarn ball up to working stitch
    this.yarnStrand = new TaperTube3D(10, 6, this.yarnBallMat, 14);
    this.root.add(this.yarnStrand.mesh);

    // 3) Pair of Bamboo Knitting Needles with brass beads & live stitch loops
    const { shaftGeo, beadGeo } = buildNeedleGeometry();
    const stitchLoopGeo = new THREE.TorusGeometry(0.017, 0.0085, 6, 12);
    stitchLoopGeo.rotateX(Math.PI / 2);

    const makeNeedle = (group: THREE.Group): THREE.Mesh => {
      const shaft = new THREE.Mesh(shaftGeo, this.bambooMat);
      shaft.renderOrder = 22;
      const bead = new THREE.Mesh(beadGeo, this.beadMat);
      bead.renderOrder = 22;
      const stitch = new THREE.Mesh(stitchLoopGeo, this.yarnBallMat);
      stitch.position.y = 0.14;
      stitch.renderOrder = 23;
      group.add(shaft, bead, stitch);
      return stitch;
    };
    this.stitchBeadL = makeNeedle(this.needleL);
    this.stitchBeadR = makeNeedle(this.needleR);
    this.root.add(this.needleL, this.needleR);

    // 4) Growing 4-Stage Wide Knitted Christmas Scarf WIP hanging from the needles!
    this.wipRibbon = new KnitRibbon3D(18, 14, this.wipScarfMat, 20);
    this.wipGroup.add(this.wipRibbon.mesh);

    // Stage 3 finishing details (86% -> 100%): Cream fringe tassels OR plush pom-pom blossoming at bottom hem!
    const tasselGeo = new THREE.CapsuleGeometry(0.010, 0.056, 4, 8);
    tasselGeo.translate(0, -0.036, 0);
    for (let i = 0; i < 6; i++) {
      const tMesh = new THREE.Mesh(tasselGeo, this.whiteFleeceMat);
      tMesh.renderOrder = 21;
      this.wipTasselGroup.add(tMesh);
      this.wipTassels.push(tMesh);
    }
    this.wipGroup.add(this.wipTasselGroup);

    const pomGeo = buildPlushPomGeometry(0.056);
    this.wipPom = new THREE.Mesh(pomGeo, this.whiteFleeceMat);
    this.wipPom.renderOrder = 21;
    this.wipGroup.add(this.wipPom);

    this.root.add(this.wipGroup);
    this.root.visible = false;

    this.disposables.push(
      this.yarnBallMat,
      this.wipScarfMat,
      this.whiteFleeceMat,
      this.bambooMat,
      this.beadMat,
      this.shadowTex,
      this.shadowMat,
      ballGeo,
      shadowGeo,
      shaftGeo,
      beadGeo,
      stitchLoopGeo,
      tasselGeo,
      pomGeo,
      this.yarnStrand.mesh.geometry,
      this.wipRibbon,
    );
  }

  public update(input: ScarfKnittingPropsUpdateInput): void {
    const {
      dt,
      knitAmt,
      knitPhase,
      progress,
      style,
      pawL,
      pawR,
      stitchCenter,
      yarnHome,
      yarnCtrl,
      renderStyle,
    } = input;

    const pop = smoothstep(0.02, 0.92, knitAmt);
    if (pop <= 0.004) {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;

    const is3d = renderStyle === '3d' ? 1.0 : 0.0;
    const modeNum = styleToModeNumber(style);
    const p = clamp(progress, 0, 1);

    this.yarnBallMat.uniforms.uIs3D.value = is3d;
    this.wipScarfMat.uniforms.uIs3D.value = is3d;
    this.wipScarfMat.uniforms.uPatternMode.value = modeNum;
    this.wipScarfMat.uniforms.uWipProgress.value = p;
    this.whiteFleeceMat.uniforms.uIs3D.value = is3d;
    this.bambooMat.uniforms.uIs3D.value = is3d;
    this.beadMat.uniforms.uIs3D.value = is3d;

    // Gentle yarn tug whenever a stitch completes
    const stitchHalf = Math.floor(knitPhase / Math.PI);
    if (stitchHalf !== this.lastStitchHalf) {
      this.lastStitchHalf = stitchHalf;
      this.yarnHopSpring.kick(0.55);
    }
    const hop = Math.max(0, this.yarnHopSpring.step(0, dt));
    const stitchPulse = 0.5 + 0.5 * Math.sin(knitPhase);

    // 1) Yarn ball rolls & hops subtly on desk
    this.yarnRollX = (this.yarnRollX + dt * (0.28 + stitchPulse * 0.55) * pop) % (Math.PI * 2);
    this.yarnRollZ = (this.yarnRollZ + dt * (0.18 + hop * 0.9) * pop) % (Math.PI * 2);
    this.yarnBallRoot.position.set(yarnHome.x, yarnHome.y, yarnHome.z);
    this.yarnBallRoot.scale.setScalar(pop);
    this.yarnBallMesh.position.y = hop * 0.035;
    this.yarnBallMesh.rotation.set(this.yarnRollX, 0.35, this.yarnRollZ);
    this.yarnShadow.scale.setScalar(1 - hop * 0.14);

    // 2) Aim crossed bamboo needles cleanly through cat paws
    const crossTap = Math.sin(knitPhase);
    const crossLift = Math.sin(knitPhase * 2.0);

    this.vDirL.set(
      stitchCenter.x + 0.035 - pawL.x,
      stitchCenter.y + 0.088 + crossLift * 0.010 - pawL.y,
      stitchCenter.z + 0.012 - pawL.z,
    );
    if (this.vDirL.lengthSq() > 1e-6) this.vDirL.normalize();
    else this.vDirL.set(0.75, 0.62, 0.16).normalize();
    this.needleL.position.copy(pawL).addScaledVector(this.vDirL, 0.12);
    this.needleL.quaternion.setFromUnitVectors(this.vUp, this.vDirL);
    this.needleL.scale.setScalar(pop);

    this.vDirR.set(
      stitchCenter.x - 0.035 + crossTap * 0.024 - pawR.x,
      stitchCenter.y + 0.095 + crossTap * 0.032 - pawR.y,
      stitchCenter.z + 0.034 + Math.cos(knitPhase) * 0.020 - pawR.z,
    );
    if (this.vDirR.lengthSq() > 1e-6) this.vDirR.normalize();
    else this.vDirR.set(-0.75, 0.62, 0.16).normalize();
    this.needleR.position.copy(pawR).addScaledVector(this.vDirR, 0.12);
    this.needleR.quaternion.setFromUnitVectors(this.vUp, this.vDirR);
    this.needleR.scale.setScalar(pop);

    // Stitch loops subtly flip to cream while knitting the snowflake/stripe bands!
    const onCreamBand = (p > 0.18 && p < 0.34) || (p > 0.56 && p < 0.72) || p > 0.88;
    const stitchMat = onCreamBand ? this.whiteFleeceMat : this.yarnBallMat;
    if (this.stitchBeadL.material !== stitchMat) this.stitchBeadL.material = stitchMat;
    if (this.stitchBeadR.material !== stitchMat) this.stitchBeadR.material = stitchMat;

    // 3) Live catenary yarn strand
    const rightSideBall = yarnHome.x > stitchCenter.x;
    this.vYarnStart.set(
      yarnHome.x + (yarnCtrl ? (rightSideBall ? -0.04 : 0.04) : 0.12) * pop,
      yarnHome.y + 0.13 * pop,
      yarnHome.z + 0.09 * pop,
    );
    const feedPawX = rightSideBall ? pawR.x : pawL.x;
    this.vYarnEnd.set(
      mix(feedPawX, stitchCenter.x, yarnCtrl ? 0.78 : 0.72),
      stitchCenter.y + 0.015 + crossTap * 0.015,
      stitchCenter.z + 0.025,
    );
    const slack = 0.15 - stitchPulse * 0.045;
    if (yarnCtrl) {
      this.vYarnCtrl.set(
        yarnCtrl.x + (rightSideBall ? 1 : -1) * stitchPulse * 0.015,
        yarnCtrl.y - slack * 0.35,
        yarnCtrl.z,
      );
    } else {
      this.vYarnCtrl.set(
        mix(this.vYarnStart.x, this.vYarnEnd.x, 0.45),
        Math.min(this.vYarnStart.y, this.vYarnEnd.y) - slack + 0.06,
        mix(this.vYarnStart.z, this.vYarnEnd.z, 0.55) + 0.11,
      );
    }
    const strandR = 0.0125 * pop;
    this.yarnStrand.update(
      (u, out) => {
        const inv = 1 - u;
        out.set(
          inv * inv * this.vYarnStart.x + 2 * inv * u * this.vYarnCtrl.x + u * u * this.vYarnEnd.x,
          inv * inv * this.vYarnStart.y + 2 * inv * u * this.vYarnCtrl.y + u * u * this.vYarnEnd.y,
          inv * inv * this.vYarnStart.z + 2 * inv * u * this.vYarnCtrl.z + u * u * this.vYarnEnd.z,
        );
      },
      () => strandR,
    );

    // 4) Growing 4-Stage Knitted Christmas Scarf WIP draping gracefully off the crossed needles!
    const swayZ = Math.sin(knitPhase) * 0.048;
    const swayX = Math.cos(knitPhase * 0.5) * 0.028;

    this.wipGroup.position.set(stitchCenter.x, stitchCenter.y + 0.006, stitchCenter.z + 0.026);
    this.wipGroup.rotation.set(0.12 + swayX, 0.0, swayZ);
    this.wipGroup.scale.setScalar(pop);

    // Length smoothly grows from short cast-on tab (0.095) -> long curling scarf (0.39)
    const scarfLen = mix(0.095, 0.39, smoothstep(0.0, 0.96, p));
    const curlAmt = smoothstep(0.42, 1.0, p);
    const halfW = mix(0.092, 0.118, smoothstep(0.0, 0.28, p));

    this.wipRibbon.update(
      (u, out) => {
        const u2 = u * u;
        // Soft natural forward drape & playful slight bottom curl once scarf grows long
        const x = Math.sin(u * Math.PI * 1.15) * 0.016 * curlAmt + Math.sin(knitPhase - u * 1.6) * 0.012 * u2;
        const yPos = -u * scarfLen + Math.max(0, u - 0.72) * 0.045 * curlAmt;
        const z = 0.014 + Math.sin(u * Math.PI * 0.72) * 0.042 + u2 * 0.072 * curlAmt;
        out.set(x, yPos, z);
      },
      (_u, out) => {
        out.set(1, 0, 0);
      },
      (u) => {
        // Gently gathered right at the needle crossing (u = 0), plump full scarf width below!
        return mix(halfW * 0.74, halfW, smoothstep(0.0, 0.24, u));
      },
      (u) => mix(0.022, 0.026, smoothstep(0.0, 0.35, u)),
    );

    // Stage 3 finishing bloom (84% -> 100%): cream fringe tassels OR plush pom-pom appear on bottom hem!
    const finishGrow = smoothstep(0.84, 0.98, p);
    const usePom = style === 'plush-pom';
    this.wipTasselGroup.visible = !usePom && finishGrow > 0.02;
    this.wipPom.visible = usePom && finishGrow > 0.02;

    if (this.wipTasselGroup.visible) {
      const n = this.wipTassels.length;
      for (let i = 0; i < n; i++) {
        const frac = n > 1 ? (i / (n - 1)) * 2 - 1 : 0;
        const tm = this.wipTassels[i];
        tm.position
          .copy(this.wipRibbon.endCenter)
          .addScaledVector(this.wipRibbon.endRight, frac * halfW * 0.84);
        tm.scale.setScalar(finishGrow);
        tm.rotation.set(
          0.22,
          0,
          frac * 0.14 + Math.sin(knitPhase + i * 0.6) * 0.08,
        );
      }
    }

    if (this.wipPom.visible) {
      this.wipPom.position
        .copy(this.wipRibbon.endCenter)
        .addScaledVector(this.wipRibbon.endTangent, 0.042);
      this.wipPom.scale.setScalar(finishGrow);
    }
  }

  public dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}
