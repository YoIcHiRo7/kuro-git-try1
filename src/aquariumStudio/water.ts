import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const W = 8.6,
  D = 3.38,
  H = 4.9,
  SURFACE = 2.23,
  BED = -2.05;
export const TAU = 2 * Math.PI;
export function randomGenerator(seed: number) {
  return () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
}

// Tileable distance to cell boundaries. The water surface and the sand refract
// different samples of this same field, without a separate render pass.
function makeCaustics() {
  const random = randomGenerator(412);
  const n = 7,
    size = 256;
  const offsets = Array.from({ length: n * n }, () => [0.15 + 0.7 * random(), 0.15 + 0.7 * random()]);
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (n * x) / size,
        v = (n * y) / size;
      let a = 10,
        b = 10;
      for (let i = Math.floor(u) - 1; i <= Math.floor(u) + 1; i++)
        for (let j = Math.floor(v) - 1; j <= Math.floor(v) + 1; j++) {
          const p = offsets[((i + n) % n) + n * ((j + n) % n)];
          const d = (u - i - p[0]) ** 2 + (v - j - p[1]) ** 2;
          if (d < a) {
            b = a;
            a = d;
          } else b = Math.min(b, d);
        }
      const val = Math.round(255 * Math.exp(-9 * (Math.sqrt(b) - Math.sqrt(a))));
      const idx = (y * size + x) * 4;
      pixels[idx] = val;
      pixels[idx + 1] = val;
      pixels[idx + 2] = val;
      pixels[idx + 3] = 255;
    }
  const tex = new T.DataTexture(pixels, size, size, T.RGBAFormat);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const common = `
  uniform float t, dusk, night;
  uniform sampler2D field;
  varying vec3 wp, norm;
  varying vec2 vUv;
  vec3 palette(vec3 dayColor, vec3 duskColor, vec3 nightColor) {
    return mix(mix(dayColor,duskColor,dusk),nightColor,night);
  }
  float pattern(vec2 p) {
    p += .023*sin(13.*p.yx+t*3.)+.012*cos(23.*p+t*2.);
    vec2 drift = .073*vec2(cos(t),sin(t));
    float a = texture2D(field,p+drift).r;
    float b = texture2D(field,p*1.17-drift).r;
    return a*.48 + b*.22 + a*b*.7;
  }
  float wave(vec2 p) {
    return .022*sin(p.x*4.+t*5.+sin(3.*p.y-t*2.))
      +.012*cos(6.*p.y+3.*p.x+t*4.) + .009*sin(p.x*6.-p.y*8.-t*3.);
  }
`;
const transform = `
    vec4 world = modelMatrix*vec4(p,1.);
    wp = world.xyz;
    norm = normalize(mat3(modelMatrix)*normal);
    vUv = uv;
    gl_Position = projectionMatrix*viewMatrix*world;
`;

// Palette values are chosen directly in display space for the unlit layers.
const background = `
  float h = clamp((wp.y+2.28)/4.55,0.,1.);
  float u = wp.x*.7 + wp.z*.45;
  float v = u - h*1.25 + .07*sin(u*3.5+t*2.);
  float shafts = pow(.5+.5*sin(v*4.2+t+cos(v*4.)),4.) * (.7+.3*sin(v*13.+t))
             + .27*pow(.5+.5*cos(v*16.-t*2.),9.);
  vec3 high = palette(vec3(.21,.83,.88),vec3(1.,.61,.44),vec3(.045,.31,.57));
  vec3 low = palette(vec3(.012,.31,.46),vec3(.22,.18,.42),vec3(.007,.029,.116));
  vec3 col = mix(low,high,h*h*.7+.3*h);
  col += (.1+.22*h)*shafts*vec3(.82,1.,1.)*h;
  col += .13*exp(-.57*pow(abs(u+1.3),2.)-6.*(1.-h))*vec3(1.,.92,.65);
  col += smoothstep(.81,1.,h)*pattern(vec2(u*.29,wp.y*1.4))*.24;
  col += .06*cos(u*.94-.4)*vec3(.15,1.,.9)*(1.-night*.65);
  col *= 1. - .09*smoothstep(2.7,4.3,abs(wp.x)) - .10*smoothstep(.88,1.,abs(norm.x));
  gl_FragColor = vec4(col,1.);
`;
const sand = `
  vec2 p = wp.xz;
  float h = clamp((wp.y+2.45)*2.5,0.,1.);
  float grain = fract(52.982*fract(dot(floor((p+wp.y*.27)*182.), vec2(.06711056,.00583715))));
  float ripple = sin(p.y*23.+4.*sin(p.x*2.+p.y))*.025;
  float shade = .78 + .2*h + ripple + .14*(grain-.5) - .12*abs(p.x/4.3);
  float caustic = pattern(p*.33)*h;
  vec3 color = palette(vec3(.99,.86,.66),vec3(.99,.63,.42),vec3(.13,.24,.39))*shade;
  color += caustic * palette(vec3(.46,.52,.44),vec3(.65,.41,.22),vec3(.12,.29,.41));
  color *= mix(.87,1.,norm.y);
  if (lamp.w > 0.) {
    vec2 delta=wp.xz-lamp.xz;
    float pool = exp(-dot(delta,delta)*1.68);
    color += vec3(.98,.56,.11)*pool*(.42+caustic*1.9)*(.11+.82*night+.39*dusk)*lamp.w;
  }
  gl_FragColor = vec4(color,1.);
`;
const surface = `
  vec2 p = wp.xz;
  float s = wave(p);
  float fx=(wave(p+vec2(.02,0.))-s)*50., fz=(wave(p+vec2(0.,.02))-s)*50.;
  float lines = pattern(vec2(p.x*.29,p.y*.53) + vec2(fx,fz)*.17);
  float light = smoothstep(.06,.22,fx*.5+fz);
  float edge = smoothstep(0.,.08,min(4.28-abs(p.x),1.68-abs(p.y)));
  vec3 col = palette(vec3(.21,.82,.92),vec3(1.,.62,.35),vec3(.035,.39,.78));
  col += light*.47 + lines*.55 + (1.-edge)*.5;
  gl_FragColor = vec4(col, .21+light*.52+lines*.54+.46*(1.-edge));
`;
const glass = `
  vec3 V = normalize(cameraPosition-wp);
  float fres = pow(1.-abs(dot(V,norm)),3.);
  float rim = smoothstep(2.398,2.45,abs(wp.y));
  vec3 d = vec3(4.3,2.45,1.69)-abs(wp);
  float corner = 1.-smoothstep(.015,.08,min(max(d.x,d.z),max(d.y,min(d.x,d.z))));
  float x = wp.x + wp.y*.42 - wp.z*.23;
  float reflection = smoothstep(.88,1.,sin(x*1.9)) * smoothstep(.4,2.5,wp.y);
  float seam = 0.;
  if (abs(wp.y-2.23)<.09) seam = 1.-smoothstep(.0,.042,abs(wp.y-2.23-wave(wp.xz)));
  vec3 c = mix(vec3(.32,.88,1.),vec3(.91,.99,1.),.2+.55*corner+.4*reflection+rim*.3);
  c = mix(c,vec3(1.,.89,.78),dusk*.85);
  gl_FragColor = vec4(c,min(.95,.009 + fres*.21 + corner*.64 + rim*.14 + seam*.53+reflection*.1));
`;
const wood = `
  float a = wp.x + wp.z;
  float v = wp.y*136.+2.7*sin(a*1.38+sin(a*2.3))+1.44*sin(a*3.2+wp.y*10.);
  float grain = .55 + .12*sin(v)+.05*sin(v*2.64) + .18*cos(wp.y*21.);
  vec3 col = mix(vec3(.25,.104,.053),vec3(.83,.51,.26),grain);
  col *= clamp(.84+.48*norm.y+.1*cos(a),.3,1.35);
  gl_FragColor = vec4(col*palette(vec3(1.),vec3(1.,.78,.62),vec3(.41,.47,.64)),1.);
`;

export function floorHeight(x: number, z: number) {
  return (
    BED + 0.048 * Math.sin(2.1 * x + z * 1.2) + 0.036 * Math.cos(x * 3.3 - z * 2.1) + 0.09 * (x / 4.3) ** 4
  );
}

export function addWater(scene: T.Scene, animals: T.Group[]) {
  const uniforms = {
    t: { value: 0 },
    dusk: { value: 0 },
    night: { value: 0 },
    field: { value: makeCaustics() },
    lamp: { value: new T.Vector4(0, 0, 0, 0) },
  };
  const angler = animals.find((root) => root.name === 'angler');
  const light = angler?.getObjectByProperty('isPointLight', true);
  const pos = new T.Vector3();
  // Project an animated caustic onto dorsal surfaces in world coordinates.
  // All species reuse the same sampler, including the ones with animated fins.
  for (const root of animals)
    root.traverse((obj) => {
      if (!(obj instanceof T.Mesh)) return;
      const mat = obj.material;
      if (!(mat instanceof T.MeshStandardMaterial || mat instanceof T.MeshPhongMaterial)) return;
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.aqTime = uniforms.t;
        shader.uniforms.aqMap = uniforms.field;
        shader.uniforms.aqNight = uniforms.night;
        shader.vertexShader =
          'varying vec3 aqPos;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            '#include <project_vertex>\n aqPos=(modelMatrix*vec4(transformed,1.)).xyz;',
          );
        shader.fragmentShader =
          'varying vec3 aqPos; uniform float aqTime, aqNight; uniform sampler2D aqMap;\n' +
          shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `
          vec2 texCoord=(aqPos.xz+aqPos.y*vec2(.21,.3))*.48;
          texCoord+=vec2(.09*cos(aqTime*3.),.08*sin(aqTime*2.))+.02*sin(texCoord.yx*22.+aqTime*4.);
          float glint=texture2D(aqMap,texCoord).r;
          float upFacing=clamp((vec4(normal,0.)*viewMatrix).y,0.,1.);
          float edgeLight=pow(1.-abs(normal.z),3.);
          outgoingLight*=.94+.41*glint*upFacing;
          outgoingLight+=vec3(.33,.74,1.)*(edgeLight*(.095+.42*aqNight)+.065*glint*upFacing);
          #include <opaque_fragment>`,
          );
      };
    });
  function layer(
    geometry: T.BufferGeometry,
    frag: string,
    y: number,
    opts: T.ShaderMaterialParameters = {},
    vertex = '',
  ) {
    const m = new T.ShaderMaterial({
      uniforms,
      vertexShader: common + 'void main(){vec3 p=position;' + vertex + transform + '}',
      fragmentShader: common + 'uniform vec4 lamp; void main(){' + frag + '}',
      ...opts,
    });
    const obj = new T.Mesh(geometry, m);
    obj.position.y = y;
    scene.add(obj);
    return obj;
  }
  layer(new T.BoxGeometry(W - 0.06, SURFACE + 2.39, D - 0.06), background, (SURFACE - 2.39) / 2, {
    side: T.BackSide,
  });
  const bottom = new T.BoxGeometry(W - 0.056, 0.42, D - 0.056, 100, 1, 44);
  const a = bottom.attributes.position;
  for (let i = 0; i < a.count; i++) if (a.getY(i) > 0) a.setY(i, floorHeight(a.getX(i), a.getZ(i)) + 2.22);
  bottom.computeVertexNormals();
  layer(bottom, sand, -2.22);
  const top = new T.PlaneGeometry(W - 0.05, D - 0.05, 108, 42).rotateX(-Math.PI / 2);
  layer(
    top,
    surface,
    SURFACE,
    { transparent: true, depthWrite: false, side: T.DoubleSide },
    'p.y+=wave(p.xz);',
  ).renderOrder = 6;
  layer(new RoundedBoxGeometry(W, H, D, 4, 0.09), glass, 0, {
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  }).renderOrder = 8;
  layer(new RoundedBoxGeometry(W + 0.02, 0.23, D + 0.02, 3, 0.092), wood, -2.53);
  const band = new T.Mesh(
    new RoundedBoxGeometry(W + 0.005, 0.044, D + 0.005, 2, 0.021),
    new T.MeshStandardMaterial({ color: 0x51311f, roughness: 0.45 }),
  );
  band.position.y = -2.42;
  scene.add(band);

  // Thin polished lip visible from above and from the opposite side.
  const frame = new T.MeshBasicMaterial({
    color: 0xc9fdff,
    transparent: true,
    opacity: 0.76,
    depthWrite: false,
  });
  const edges: T.BufferGeometry[] = [];
  for (const y of [2.444, -2.39])
    for (const s of [-1, 1]) {
      for (const front of [true, false]) {
        const edge = new T.CylinderGeometry(0.011, 0.011, front ? W - 0.15 : D - 0.15, 8);
        if (front) edge.rotateZ(Math.PI / 2);
        else edge.rotateX(Math.PI / 2);
        edges.push(edge.translate(front ? 0 : s * (W / 2 - 0.054), y, front ? s * (D / 2 - 0.054) : 0));
      }
    }
  const lip = new T.Mesh(mergeGeometries(edges), frame);
  lip.renderOrder = 9;
  scene.add(lip);
  return (time: number, dusk: number, night: number) => {
    if (angler?.visible && light instanceof T.PointLight && light.visible) {
      light.getWorldPosition(pos);
      uniforms.lamp.value.set(pos.x, pos.y, pos.z, 0.72 + 0.8 * light.intensity);
    } else {
      uniforms.lamp.value.w = 0;
    }
    uniforms.t.value = time;
    uniforms.dusk.value = dusk;
    uniforms.night.value = night;
  };
}
