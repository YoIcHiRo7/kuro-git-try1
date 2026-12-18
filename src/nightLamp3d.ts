import * as THREE from 'three';
import { approach, clamp, smoothstep } from './keyboard3d';

function makeSoftGlowTexture(
  innerRgba: string,
  midRgba: string,
  outerRgba: string,
  size = 128,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half * 0.78);
  grad.addColorStop(0, innerRgba);
  grad.addColorStop(0.28, midRgba);
  grad.addColorStop(0.60, outerRgba);
  grad.addColorStop(1, 'rgba(255, 160, 60, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeFloorPoolTexture(size = 192): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;

  const warm = ctx.createRadialGradient(half, half, 0, half, half, half * 0.78);
  warm.addColorStop(0, 'rgba(255, 202, 114, 0.34)');
  warm.addColorStop(0.32, 'rgba(255, 174, 78, 0.14)');
  warm.addColorStop(0.64, 'rgba(255, 148, 56, 0.035)');
  warm.addColorStop(1, 'rgba(255, 140, 48, 0)');
  ctx.fillStyle = warm;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeBaseShadowTexture(size = 96): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0, 'rgba(8, 6, 4, 0.64)');
  g.addColorStop(0.55, 'rgba(8, 6, 4, 0.30)');
  g.addColorStop(1, 'rgba(8, 6, 4, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const CHAIN_ANCHOR_X = 0.18;
const CHAIN_ANCHOR_Y = 0.95;
const CHAIN_ANCHOR_Z = -0.10;
const CHAIN_REST_LEN = 0.35;
const LAMP_DESK_SCALE = 0.66;

/**
 * Classic vintage pleated-silk & antique-brass pull-chain table lamp that sits elegantly
 * beside the cat on the desk's left-back corner (zero overlap with mouse, keyboard, cat, or tail).
 *
 * Features a real animated beaded brass pull-chain + turned acorn finial that the cat's left paw
 * reaches out and tugs downward to click the warm incandescent bulb ON/OFF.
 */
export class NightLamp3D {
  public readonly root = new THREE.Group();
  private readonly lampRig = new THREE.Group();
  private readonly shadeGroup = new THREE.Group();
  private readonly chainPivot = new THREE.Group();
  private readonly chainWireMesh: THREE.Mesh;
  private readonly chainBeads: THREE.Mesh[] = [];
  private readonly chainFinial: THREE.Group;

  // Separate presence (lamp on desk) vs lit (bulb glowing) so the unlit vintage lamp appears first,
  // then ignites at the exact moment the cat's paw pulls the brass chain down!
  private presenceTarget = false;
  private litTarget = false;
  private lastSuppressed = false;
  private presence = 0;
  private litAmount = 0;
  private hovered = false;
  private hoverAmt = 0;
  private breathPhase = 0;
  private motePhase = 0;
  private readonly hitTargets: THREE.Object3D[] = [];
  private readonly tmpProj = new THREE.Vector3();

  // Pull-chain & lampshade secondary motion physics
  private pullDrop = 0; // 0..0.18 vertical tug displacement controlled by cat paw
  private chainSwingAngle = 0;
  private chainSwingVel = 0;
  private shadeNodAngle = 0;
  private shadeNodVel = 0;

  private readonly shadeUniforms: {
    uGlow: THREE.IUniform<number>;
    uOpacity: THREE.IUniform<number>;
  };
  private readonly brassUniforms: {
    uGlow: THREE.IUniform<number>;
    uOpacity: THREE.IUniform<number>;
  };
  private readonly baseUniforms: {
    uGlow: THREE.IUniform<number>;
    uOpacity: THREE.IUniform<number>;
  };
  private readonly coneUniforms: {
    uGlow: THREE.IUniform<number>;
  };

  private readonly bulbMat: THREE.MeshBasicMaterial;
  private readonly haloMat: THREE.SpriteMaterial;
  private readonly poolMat: THREE.MeshBasicMaterial;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private readonly haloSprite: THREE.Sprite;
  private readonly motes: Array<{
    sprite: THREE.Sprite;
    mat: THREE.SpriteMaterial;
    baseX: number;
    baseY: number;
    baseZ: number;
    phaseOffset: number;
    radiusX: number;
    radiusY: number;
  }> = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly materials: THREE.Material[] = [];
  private readonly textures: THREE.Texture[] = [];

  constructor(parent: THREE.Object3D) {
    this.root.name = 'NightLamp3D';
    // Placed in the open left-back desk corner BEHIND the desk mouse so it never occludes
    // the mouse or clips its warm halo against the transparent window border (#310).
    this.root.position.set(-1.04, 0, -0.18);
    this.root.rotation.y = 0.14;
    this.root.scale.setScalar(LAMP_DESK_SCALE);
    this.root.visible = false;
    this.root.add(this.lampRig);
    parent.add(this.root);

    this.shadeUniforms = {
      uGlow: { value: 0 },
      uOpacity: { value: 0 },
    };
    this.brassUniforms = {
      uGlow: { value: 0 },
      uOpacity: { value: 0 },
    };
    this.baseUniforms = {
      uGlow: { value: 0 },
      uOpacity: { value: 0 },
    };
    this.coneUniforms = {
      uGlow: { value: 0 },
    };

    // 1) Warm projected floor light pool + subtle base contact shadow
    const poolTex = makeFloorPoolTexture();
    const shadowTex = makeBaseShadowTexture();
    const haloTex = makeSoftGlowTexture(
      'rgba(255, 234, 182, 0.86)',
      'rgba(255, 194, 102, 0.36)',
      'rgba(255, 152, 58, 0.08)',
      160,
    );
    const moteTex = makeSoftGlowTexture(
      'rgba(255, 248, 224, 0.95)',
      'rgba(255, 214, 132, 0.45)',
      'rgba(255, 180, 80, 0)',
      48,
    );
    this.textures.push(poolTex, shadowTex, haloTex, moteTex);

    const poolGeo = new THREE.PlaneGeometry(1.42, 1.24);
    this.poolMat = new THREE.MeshBasicMaterial({
      map: poolTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0,
    });
    const poolMesh = new THREE.Mesh(poolGeo, this.poolMat);
    poolMesh.rotation.x = -Math.PI / 2;
    // Biased forward-right across the mouse, left keyboard keys & cat with zero left/bottom window-edge clip (#310).
    poolMesh.position.set(0.38, 0.004, 0.34);
    this.lampRig.add(poolMesh);
    this.geometries.push(poolGeo);
    this.materials.push(this.poolMat);

    const shadowGeo = new THREE.PlaneGeometry(0.80, 0.70);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, this.shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.set(0, 0.005, 0);
    this.lampRig.add(shadowMesh);
    this.geometries.push(shadowGeo);
    this.materials.push(this.shadowMat);

    // 2) Classic stepped dark-walnut & bronze weighted pedestal base (trimmed elegantly for front-left desk corner)
    const baseProfile = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.228, 0.0),
      new THREE.Vector2(0.242, 0.018),
      new THREE.Vector2(0.238, 0.048),
      new THREE.Vector2(0.212, 0.068),
      new THREE.Vector2(0.204, 0.095),
      new THREE.Vector2(0.168, 0.122),
      new THREE.Vector2(0.112, 0.152),
      new THREE.Vector2(0.068, 0.175),
      new THREE.Vector2(0.0, 0.178),
    ];
    const baseGeo = new THREE.LatheGeometry(baseProfile, 36);
    const baseMat = new THREE.ShaderMaterial({
      uniforms: this.baseUniforms,
      transparent: true,
      vertexShader: `
        varying vec3 vNormalV;
        varying vec3 vPos;
        void main() {
          vPos = position;
          vNormalV = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uGlow;
        uniform float uOpacity;
        varying vec3 vNormalV;
        varying vec3 vPos;
        void main() {
          vec3 n = normalize(vNormalV);
          float topLit = clamp(dot(n, normalize(vec3(0.22, 0.88, 0.42))) * 0.5 + 0.5, 0.0, 1.0);
          // Rich dark espresso walnut lacquer
          vec3 col = mix(vec3(0.085, 0.056, 0.042), vec3(0.23, 0.148, 0.102), topLit);
          // Subtle wood-grain turned ring sheen
          float ring = 0.5 + 0.5 * sin(vPos.y * 85.0);
          col *= (0.94 + 0.06 * ring);
          // Warm candlelight spill reflected across the stepped base top
          float topMask = smoothstep(0.03, 0.17, vPos.y) * max(0.0, n.y * 0.7 + 0.3);
          col += vec3(0.28, 0.155, 0.048) * topMask * uGlow;
          gl_FragColor = vec4(col, uOpacity);
          #include <colorspace_fragment>
        }
      `,
    });
    const baseMesh = new THREE.Mesh(baseGeo, baseMat);
    this.lampRig.add(baseMesh);
    this.geometries.push(baseGeo);
    this.materials.push(baseMat);

    // 3) Antique brushed-brass material (shared by turned baluster column, shade rings, finial & pull chain)
    const brassMat = new THREE.ShaderMaterial({
      uniforms: this.brassUniforms,
      transparent: true,
      vertexShader: `
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        varying vec3 vLocalY;
        void main() {
          vLocalY = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uGlow;
        uniform float uOpacity;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        varying vec3 vLocalY;
        void main() {
          vec3 n = normalize(vNormalV);
          vec3 v = normalize(vViewDir);
          float keyL = clamp(dot(n, normalize(vec3(-0.35, 0.74, 0.58))) * 0.5 + 0.5, 0.0, 1.0);
          vec3 halfV = normalize(normalize(vec3(-0.22, 0.80, 0.56)) + v);
          float spec = pow(max(0.0, dot(n, halfV)), 20.0);
          float fres = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 2.4);
          // Warm antique French brass (rich bronze-gold shadows + soft champagne specular)
          vec3 col = mix(vec3(0.28, 0.19, 0.075), vec3(0.76, 0.57, 0.26), keyL);
          col += vec3(0.46, 0.35, 0.17) * spec;
          col += vec3(0.16, 0.11, 0.04) * fres;
          // Warm tungsten reflection intensifying toward the lamp socket
          col += vec3(0.24, 0.135, 0.038) * uGlow;
          gl_FragColor = vec4(col, uOpacity);
          #include <colorspace_fragment>
        }
      `,
    });
    this.materials.push(brassMat);

    // Recessed antique-brass plinth trim ring on the stepped walnut base
    const baseTrimGeo = new THREE.TorusGeometry(0.204, 0.011, 10, 32);
    const baseTrimMesh = new THREE.Mesh(baseTrimGeo, brassMat);
    baseTrimMesh.rotation.x = Math.PI / 2;
    baseTrimMesh.position.set(0, 0.095, 0);
    this.lampRig.add(baseTrimMesh);
    this.geometries.push(baseTrimGeo);

    // Classic turned antique-brass baluster column (urn waist + collared neck + vintage socket cup)
    const stemProfile = [
      new THREE.Vector2(0.072, 0.172),
      new THREE.Vector2(0.088, 0.188),
      new THREE.Vector2(0.056, 0.218),
      new THREE.Vector2(0.044, 0.285),
      // Graceful classical urn belly
      new THREE.Vector2(0.074, 0.355),
      new THREE.Vector2(0.088, 0.435),
      new THREE.Vector2(0.078, 0.515),
      new THREE.Vector2(0.044, 0.580),
      // Decorative beaded waist ring
      new THREE.Vector2(0.064, 0.608),
      new THREE.Vector2(0.038, 0.638),
      // Slender tapered upper candlestick shaft
      new THREE.Vector2(0.033, 0.785),
      new THREE.Vector2(0.046, 0.875),
      // Vintage brass bulb socket cup
      new THREE.Vector2(0.068, 0.915),
      new THREE.Vector2(0.062, 0.995),
      new THREE.Vector2(0.0, 0.995),
    ];
    const stemGeo = new THREE.LatheGeometry(stemProfile, 30);
    const stemMesh = new THREE.Mesh(stemGeo, brassMat);
    this.lampRig.add(stemMesh);
    this.geometries.push(stemGeo);

    // 4) Classic Vintage Pleated Ivory-Silk Empire Lampshade (pivots subtly on pull-chain tug!)
    this.shadeGroup.position.set(0, 0.96, 0);
    this.lampRig.add(this.shadeGroup);

    const shadeProfile = [
      new THREE.Vector2(0.328, -0.012),
      new THREE.Vector2(0.324, 0.020),
      new THREE.Vector2(0.304, 0.115),
      new THREE.Vector2(0.272, 0.225),
      new THREE.Vector2(0.234, 0.330),
      new THREE.Vector2(0.192, 0.422),
      new THREE.Vector2(0.162, 0.478),
    ];
    const shadeGeo = new THREE.LatheGeometry(shadeProfile, 48);
    const shadeMat = new THREE.ShaderMaterial({
      uniforms: this.shadeUniforms,
      transparent: true,
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uGlow;
        uniform float uOpacity;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vec3 n = normalize(vNormalV);
          if (!gl_FrontFacing) n = -n;
          vec3 v = normalize(vViewDir);
          float ndv = clamp(dot(n, v), 0.0, 1.0);
          float fresnel = pow(1.0 - ndv, 2.1);

          // Classic tailored pleated linen/silk ribs around the empire shade!
          float theta = atan(vLocalPos.x, vLocalPos.z);
          float pleatWave = sin(theta * 24.0);
          float pleatCrest = 0.5 + 0.5 * pleatWave;

          // Height along shade (0 = scalloped bottom rim, 1 = top brass gallery)
          float h = clamp((vLocalPos.y + 0.012) / 0.49, 0.0, 1.0);
          // Warm internal tungsten hotspot centered near the lower-middle bulb waist
          float bulbBand = exp(-pow((h - 0.34) / 0.38, 2.0));

          // Unlit vintage ivory-oatmeal pleated linen (classy before the cat pulls the chain!)
          float studioKey = clamp(dot(n, normalize(vec3(-0.32, 0.62, 0.72))) * 0.5 + 0.5, 0.0, 1.0);
          vec3 offShadow = vec3(0.46, 0.41, 0.34);
          vec3 offLit = vec3(0.76, 0.70, 0.60);
          vec3 offCol = mix(offShadow, offLit, studioKey * 0.72 + pleatCrest * 0.28);
          offCol *= (0.90 + 0.12 * pleatCrest);

          // Lit warm candlelight / honey-amber pleated silk glow
          vec3 litCore = vec3(1.0, 0.91, 0.68);
          vec3 litAmber = vec3(0.97, 0.66, 0.28);
          vec3 litTop = vec3(0.88, 0.55, 0.23);
          vec3 onCol = mix(litAmber, litCore, clamp(bulbBand * 0.95 + (1.0 - h) * 0.18, 0.0, 1.0));
          onCol = mix(onCol, litTop, smoothstep(0.68, 1.0, h) * 0.52);
          // Pleat translucency: thinner valleys glow slightly warmer, crests catch soft cream sheen
          onCol *= (0.87 + 0.16 * (1.0 - pleatCrest) * 0.55 + 0.11 * pleatCrest);
          onCol += vec3(0.24, 0.14, 0.04) * fresnel;

          // Underside lining glows bright warm ivory when switched on
          if (!gl_FrontFacing) {
            onCol = mix(onCol, vec3(1.0, 0.95, 0.80), 0.65);
            offCol *= 0.72;
          }

          vec3 col = mix(offCol, onCol, uGlow);
          gl_FragColor = vec4(col, uOpacity);
          #include <colorspace_fragment>
        }
      `,
    });
    const shadeMesh = new THREE.Mesh(shadeGeo, shadeMat);
    this.shadeGroup.add(shadeMesh);
    this.geometries.push(shadeGeo);
    this.materials.push(shadeMat);

    // Vintage antique-brass bottom & top gallery trim rings framing the pleated silk shade
    const bottomRimGeo = new THREE.TorusGeometry(0.327, 0.011, 10, 48);
    const bottomRim = new THREE.Mesh(bottomRimGeo, brassMat);
    bottomRim.rotation.x = Math.PI / 2;
    bottomRim.position.set(0, -0.010, 0);
    this.shadeGroup.add(bottomRim);
    this.geometries.push(bottomRimGeo);

    const topRimGeo = new THREE.TorusGeometry(0.163, 0.010, 10, 36);
    const topRim = new THREE.Mesh(topRimGeo, brassMat);
    topRim.rotation.x = Math.PI / 2;
    topRim.position.set(0, 0.478, 0);
    this.shadeGroup.add(topRim);
    this.geometries.push(topRimGeo);

    // Classic turned brass spire finial crowning the lampshade top
    const finialProfile = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.052, 0.0),
      new THREE.Vector2(0.046, 0.018),
      new THREE.Vector2(0.022, 0.036),
      new THREE.Vector2(0.036, 0.068),
      new THREE.Vector2(0.028, 0.098),
      new THREE.Vector2(0.010, 0.125),
      new THREE.Vector2(0.0, 0.138),
    ];
    const finialGeo = new THREE.LatheGeometry(finialProfile, 20);
    const finialMesh = new THREE.Mesh(finialGeo, brassMat);
    finialMesh.position.set(0, 0.476, 0);
    this.shadeGroup.add(finialMesh);
    this.geometries.push(finialGeo);

    // 5) Classic Vintage Beaded Brass Pull-Chain + Turned Acorn Finial (cat-facing right-front!)
    this.chainPivot.position.set(CHAIN_ANCHOR_X, CHAIN_ANCHOR_Y, CHAIN_ANCHOR_Z);
    this.lampRig.add(this.chainPivot);

    // Fine vertical brass cord (unit length 1, scaled live with CHAIN_REST_LEN + pullDrop)
    const wireGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 1, 8);
    wireGeo.translate(0, -0.5, 0);
    this.chainWireMesh = new THREE.Mesh(wireGeo, brassMat);
    this.chainWireMesh.scale.set(1, CHAIN_REST_LEN, 1);
    this.chainPivot.add(this.chainWireMesh);
    this.geometries.push(wireGeo);

    // 6 delicate antique brass chain beads spaced cleanly along the pull cord
    const beadGeo = new THREE.SphereGeometry(0.0125, 10, 8);
    for (let i = 0; i < 6; i++) {
      const bead = new THREE.Mesh(beadGeo, brassMat);
      this.chainPivot.add(bead);
      this.chainBeads.push(bead);
    }
    this.geometries.push(beadGeo);

    // Turned vintage brass teardrop / acorn pull weight at the end of the chain (cat's paw target!)
    this.chainFinial = new THREE.Group();
    const acornProfile = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.015, -0.008),
      new THREE.Vector2(0.028, -0.026),
      new THREE.Vector2(0.036, -0.056),
      new THREE.Vector2(0.032, -0.088),
      new THREE.Vector2(0.018, -0.108),
      new THREE.Vector2(0.0, -0.118),
    ];
    const acornGeo = new THREE.LatheGeometry(acornProfile, 18);
    const acornMesh = new THREE.Mesh(acornGeo, brassMat);
    this.chainFinial.add(acornMesh);
    const acornRingGeo = new THREE.TorusGeometry(0.033, 0.006, 8, 18);
    const acornRing = new THREE.Mesh(acornRingGeo, brassMat);
    acornRing.rotation.x = Math.PI / 2;
    acornRing.position.set(0, -0.038, 0);
    this.chainFinial.add(acornRing);
    this.chainPivot.add(this.chainFinial);
    this.geometries.push(acornGeo, acornRingGeo);
    this.syncChainGeometry();

    // 6) Glowing warm Edison bulb pearl softly tucked inside the shade
    const bulbGeo = new THREE.SphereGeometry(0.088, 20, 16);
    this.bulbMat = new THREE.MeshBasicMaterial({
      color: '#fff6dc',
      transparent: true,
      opacity: 0,
    });
    const bulbMesh = new THREE.Mesh(bulbGeo, this.bulbMat);
    bulbMesh.position.set(0, 0.06, 0);
    this.shadeGroup.add(bulbMesh);
    this.geometries.push(bulbGeo);
    this.materials.push(this.bulbMat);

    // 7) Soft downward volumetric light cone (gentle additive fade, zero hard border)
    const coneGeo = new THREE.ConeGeometry(0.62, 0.96, 28, 1, true);
    const coneMat = new THREE.ShaderMaterial({
      uniforms: this.coneUniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: `
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNormalV = normalize(normalMatrix * normal);
          vViewDir = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform float uGlow;
        varying vec2 vUv;
        varying vec3 vNormalV;
        varying vec3 vViewDir;
        void main() {
          vec3 n = normalize(vNormalV);
          vec3 v = normalize(vViewDir);
          float edgeSoft = pow(abs(dot(n, v)), 1.75);
          float vertFade = smoothstep(0.0, 0.60, vUv.y) * (1.0 - smoothstep(0.84, 1.0, vUv.y));
          float alpha = edgeSoft * vertFade * 0.145 * uGlow;
          gl_FragColor = vec4(1.0, 0.78, 0.40, alpha);
        }
      `,
    });
    const coneMesh = new THREE.Mesh(coneGeo, coneMat);
    coneMesh.position.set(0.02, -0.46, 0.01);
    this.shadeGroup.add(coneMesh);
    this.geometries.push(coneGeo);
    this.materials.push(coneMat);

    // 8) Soft compact warm radial halo sprite (bounded cleanly inside left canvas edge!)
    this.haloMat = new THREE.SpriteMaterial({
      map: haloTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0,
    });
    this.haloSprite = new THREE.Sprite(this.haloMat);
    this.haloSprite.position.set(0.06, 0.21, 0.02);
    this.haloSprite.scale.set(0.74, 0.74, 1);
    this.shadeGroup.add(this.haloSprite);
    this.materials.push(this.haloMat);

    // 9) 3 gentle drifting golden dust motes floating inside the warm lamp spill toward the cat & mouse
    const moteSeeds = [
      { x: 0.16, y: 0.64, z: -0.14, p: 0.4, rx: 0.05, ry: 0.07 },
      { x: 0.34, y: 0.80, z: -0.08, p: 2.5, rx: 0.045, ry: 0.065 },
      { x: 0.24, y: 0.44, z: -0.22, p: 4.3, rx: 0.055, ry: 0.05 },
    ];
    for (const s of moteSeeds) {
      const mMat = new THREE.SpriteMaterial({
        map: moteTex,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0,
      });
      const sp = new THREE.Sprite(mMat);
      sp.scale.set(0.054, 0.054, 1);
      sp.position.set(s.x, s.y, s.z);
      this.lampRig.add(sp);
      this.materials.push(mMat);
      this.motes.push({
        sprite: sp,
        mat: mMat,
        baseX: s.x,
        baseY: s.y,
        baseZ: s.z,
        phaseOffset: s.p,
        radiusX: s.rx,
        radiusY: s.ry,
      });
    }

    // Tight cylindrical hit-collider covering pedestal, shade, and pull-chain without eating surrounding space (#310)
    const hitGeo = new THREE.CylinderGeometry(0.34, 0.28, 1.56, 12);
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
    });
    const hitMesh = new THREE.Mesh(hitGeo, hitMat);
    hitMesh.position.set(0.02, 0.78, 0);
    this.lampRig.add(hitMesh);
    this.hitTargets.push(hitMesh);
    this.geometries.push(hitGeo);
    this.materials.push(hitMat);
  }

  private syncChainGeometry(): void {
    const len = CHAIN_REST_LEN + this.pullDrop;
    this.chainWireMesh.scale.set(1, len, 1);
    for (let i = 0; i < this.chainBeads.length; i++) {
      const frac = (i + 1) / (this.chainBeads.length + 1);
      this.chainBeads[i].position.set(0, -len * frac, 0);
    }
    this.chainFinial.position.set(0, -len, 0);
  }

  /** Keeps lamp positioned neatly behind the desk mouse across 65%/98%/108%/MacBook layouts (#310). */
  public setDeskLayout(layoutId: string): void {
    const x = layoutId === '108' ? -1.24 : layoutId === '98' ? -1.16 : -1.04;
    const z = -0.18;
    if (this.root.position.x !== x || this.root.position.z !== z) {
      this.root.position.set(x, 0, z);
    }
  }

  /** Set lamp presence on desk and whether the warm bulb is lit (decoupled for pull-chain ignition!). */
  public setState(present: boolean, lit: boolean): void {
    this.presenceTarget = Boolean(present);
    this.litTarget = Boolean(present && lit);
  }

  /** Convenience shortcut when setting both presence and light together. */
  public setActive(active: boolean): void {
    this.setState(active, active);
  }

  public isActive(): boolean {
    return this.presenceTarget;
  }

  public isLit(): boolean {
    return this.litTarget;
  }

  public isInteractable(): boolean {
    return (
      this.root.visible &&
      !this.lastSuppressed &&
      this.presenceTarget &&
      this.litTarget &&
      this.presence > 0.35
    );
  }

  public setHovered(hovered: boolean): void {
    const next = Boolean(hovered) && this.isInteractable();
    if (next && !this.hovered) {
      // Tiny inviting pull-chain micro-shimmer on hover entry
      this.chainSwingVel += 0.65;
    }
    this.hovered = next;
  }

  public hitTestRay(raycaster: THREE.Raycaster): boolean {
    if (!this.isInteractable()) return false;
    this.root.updateMatrixWorld(true);
    return raycaster.intersectObjects(this.hitTargets, false).length > 0;
  }

  public getTopAnchorScreenPos(
    camera: THREE.Camera,
    canvasRect: DOMRect,
  ): { x: number; y: number } | null {
    if (!this.isInteractable() || canvasRect.width < 4 || canvasRect.height < 4) return null;
    this.root.updateMatrixWorld(true);
    // Exact tip of the turned brass spire finial (shadeGroup.y=0.96 + finial top 0.614 = 1.574)
    this.tmpProj.set(0, 1.574, 0).applyMatrix4(this.lampRig.matrixWorld).project(camera);
    if (!Number.isFinite(this.tmpProj.x) || !Number.isFinite(this.tmpProj.y)) return null;
    return {
      x: canvasRect.left + (this.tmpProj.x * 0.5 + 0.5) * canvasRect.width,
      y: canvasRect.top + (-this.tmpProj.y * 0.5 + 0.5) * canvasRect.height,
    };
  }

  /**
   * Projects the full 3D lamp extents (base to spire finial) into client coordinates so Rust's
   * click-through hit silhouette covers the entire lamp and floating turn-off pill accurately.
   */
  public getScreenBounds(
    camera: THREE.Camera,
    canvasRect: DOMRect,
  ): { left: number; top: number; right: number; bottom: number } | null {
    if (!this.isInteractable() || canvasRect.width < 4 || canvasRect.height < 4) return null;
    this.root.updateMatrixWorld(true);
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const pts: ReadonlyArray<[number, number, number]> = [
      [-0.28, 0.0, -0.28],
      [0.28, 0.0, -0.28],
      [-0.28, 0.0, 0.28],
      [0.28, 0.0, 0.28],
      [-0.30, 1.56, -0.30],
      [0.30, 1.56, -0.30],
      [-0.30, 1.56, 0.30],
      [0.30, 1.56, 0.30],
    ];
    for (const [x, y, z] of pts) {
      this.tmpProj.set(x, y, z).applyMatrix4(this.lampRig.matrixWorld).project(camera);
      if (!Number.isFinite(this.tmpProj.x) || !Number.isFinite(this.tmpProj.y)) continue;
      const sx = canvasRect.left + (this.tmpProj.x * 0.5 + 0.5) * canvasRect.width;
      const sy = canvasRect.top + (-this.tmpProj.y * 0.5 + 0.5) * canvasRect.height;
      if (sx < minX) minX = sx;
      if (sy < minY) minY = sy;
      if (sx > maxX) maxX = sx;
      if (sy > maxY) maxY = sy;
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;
    return { left: minX, top: minY, right: maxX, bottom: maxY };
  }

  /** Set live vertical downward tug distance (0..0.18) while the cat's left paw pulls the chain. */
  public setPullDrop(drop: number): void {
    this.pullDrop = clamp(drop, 0, 0.19);
    this.syncChainGeometry();
  }

  /** Kick the pull-chain pendulum and lampshade with a delicate tactile rebound impulse on release/click. */
  public kickClickImpulse(dir = 1): void {
    this.chainSwingVel += dir * 2.4;
    this.shadeNodVel -= dir * 0.42;
  }

  /** Computes the exact world-space coordinate of the brass acorn pull weight for paw IK targeting. */
  public getPullHandleWorldPos(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    // Target right at the middle of the brass acorn finial so the paw pads grasp it naturally
    return out.set(0, -0.055, 0.015).applyMatrix4(this.chainFinial.matrixWorld);
  }

  public isTransitioning(suppressed = this.lastSuppressed): boolean {
    const pTarget = this.presenceTarget && !suppressed ? 1 : 0;
    const lTarget = this.litTarget && !suppressed ? 1 : 0;
    const hTarget = this.hovered && pTarget > 0 && lTarget > 0 ? 1 : 0;
    return (
      Math.abs(this.presence - pTarget) > 0.008 ||
      Math.abs(this.litAmount - lTarget) > 0.008 ||
      Math.abs(this.hoverAmt - hTarget) > 0.01 ||
      this.pullDrop > 0.002 ||
      Math.abs(this.chainSwingAngle) > 0.005 ||
      Math.abs(this.chainSwingVel) > 0.015 ||
      Math.abs(this.shadeNodAngle) > 0.003
    );
  }

  public getIntensity(): number {
    return this.presence * this.litAmount;
  }

  /**
   * Advances lamp presence fade, filament ignition glow, pull-chain pendulum sway, and dust motes.
   * Returns effective warm glow intensity (`0..1`) to drive `FurShaderSystem.uNightLamp`.
   */
  public step(dt: number, suppressed: boolean): number {
    this.lastSuppressed = suppressed;
    const pTarget = this.presenceTarget && !suppressed ? 1 : 0;
    const lTarget = this.litTarget && !suppressed ? 1 : 0;

    this.presence += (pTarget - this.presence) * approach(pTarget > this.presence ? 9.5 : 8.5, dt);
    if (this.presence < 0.004 && pTarget === 0) {
      this.presence = 0;
    }

    // Crisp filament bloom when clicked ON, warm ember decay when clicked OFF
    this.litAmount += (lTarget - this.litAmount) * approach(lTarget > this.litAmount ? 14.0 : 10.5, dt);
    if (this.litAmount < 0.004 && lTarget === 0) {
      this.litAmount = 0;
    }

    const hoverGoal = this.hovered && pTarget > 0 && lTarget > 0 ? 1 : 0;
    this.hoverAmt += (hoverGoal - this.hoverAmt) * approach(14.0, dt);
    if (this.hoverAmt < 0.004 && hoverGoal === 0) this.hoverAmt = 0;

    // Damped spring physics for pull-chain swing & subtle shade nod
    const chainSpring = -32.0 * this.chainSwingAngle - 4.4 * this.chainSwingVel;
    this.chainSwingVel += chainSpring * dt;
    this.chainSwingAngle = clamp(this.chainSwingAngle + this.chainSwingVel * dt, -0.35, 0.35);

    const shadeSpring = -42.0 * this.shadeNodAngle - 6.2 * this.shadeNodVel;
    this.shadeNodVel += shadeSpring * dt;
    this.shadeNodAngle = clamp(this.shadeNodAngle + this.shadeNodVel * dt, -0.10, 0.10);

    if (this.presence <= 0.001) {
      this.root.visible = false;
      return 0;
    }

    this.root.visible = true;
    // Strict incremental phase accumulation (zero elapsed*freq glitches!)
    this.breathPhase = (this.breathPhase + dt * 1.32) % (Math.PI * 2);
    this.motePhase = (this.motePhase + dt * 0.65) % (Math.PI * 2);

    const breathe = 0.96 + 0.04 * Math.sin(this.breathPhase);
    const glow = clamp(this.presence * this.litAmount * breathe * (1 + 0.08 * this.hoverAmt), 0, 1.12);

    // Gentle elastic entrance onto desk + tiny inviting hover lift
    const pop = smoothstep(0, 1, this.presence);
    const easeScale = (0.86 + 0.14 * pop) * (1 + 0.03 * this.hoverAmt);
    this.lampRig.scale.setScalar(easeScale);
    this.lampRig.position.y = (1 - pop) * -0.045;

    // Subtle vintage shade tilt when chain is tugged + pendulum swing on release
    this.shadeGroup.rotation.z = this.shadeNodAngle - this.pullDrop * 0.24;
    this.chainPivot.rotation.z = this.chainSwingAngle + this.pullDrop * 0.18;
    this.chainPivot.rotation.x = Math.sin(this.breathPhase * 0.5) * 0.008;
    this.syncChainGeometry();

    const op = clamp(this.presence * 1.18, 0, 1);
    this.shadeUniforms.uGlow.value = glow;
    this.shadeUniforms.uOpacity.value = op;
    this.brassUniforms.uGlow.value = glow;
    this.brassUniforms.uOpacity.value = op;
    this.baseUniforms.uGlow.value = glow;
    this.baseUniforms.uOpacity.value = op;
    this.coneUniforms.uGlow.value = glow;

    this.bulbMat.opacity = op * (0.28 + 0.72 * this.litAmount);
    this.haloMat.opacity = 0.46 * glow;
    const haloScale = 0.70 + 0.05 * Math.sin(this.breathPhase);
    this.haloSprite.scale.set(haloScale, haloScale, 1);
    this.poolMat.opacity = 0.90 * glow;
    this.shadowMat.opacity = 0.84 * op;

    for (const m of this.motes) {
      const ph = this.motePhase + m.phaseOffset;
      m.sprite.position.set(
        m.baseX + Math.sin(ph * 1.15) * m.radiusX,
        m.baseY + Math.cos(ph * 0.85) * m.radiusY,
        m.baseZ + Math.sin(ph * 0.7) * 0.03,
      );
      m.mat.opacity = 0.50 * glow * (0.55 + 0.45 * Math.sin(ph * 1.7));
    }

    return glow;
  }

  public dispose(): void {
    this.root.removeFromParent();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.textures.length = 0;
  }
}
