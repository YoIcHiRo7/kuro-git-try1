import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildSchool, labelSchool, SPLASH_DELAY, splashX } from './school';
import { addWater, TAU, W, D, H, SURFACE } from './water';
import { makeShadows, plantGarden } from './garden';

import {
  resolveAquariumThemeByClock,
  type AquariumSpeciesSpec,
  type AquariumFishEntry,
  type AquariumDockSide,
  type AquariumTimeTheme,
} from '../aquariumTypes';

export type LightMode = AquariumTimeTheme | 'auto';
interface SceneOptions {
  canvas: HTMLCanvasElement;
  labels: HTMLElement;
  desktop?: boolean;
  locale?: () => string;
  light?: LightMode;
  onSelect: (spec: AquariumSpeciesSpec) => void;
  onMiss?: () => void;
  onManualControl?: () => void;
  onDragWindow?: () => void;
  onResume?: () => void;
  onContextLost?: () => void;
}

function disposeScene(scene: T.Scene, renderer: T.WebGLRenderer) {
  const resources = new Set<{ dispose(): void }>();
  scene.traverse((obj) => {
    if (obj instanceof T.InstancedMesh) resources.add(obj);
    if (!(obj instanceof T.Mesh || obj instanceof T.Sprite || obj instanceof T.Points || obj instanceof T.Line))
      return;
    resources.add(obj.geometry);
    for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
      resources.add(mat);
      for (const val of Object.values(mat)) if (val instanceof T.Texture) resources.add(val);
      if (mat instanceof T.ShaderMaterial)
        for (const u of Object.values(mat.uniforms)) if (u.value instanceof T.Texture) resources.add(u.value);
    }
  });
  resources.forEach((r) => r.dispose());
  const context = renderer.getContext();
  renderer.dispose();
  if (!context.isContextLost()) context.getExtension('WEBGL_lose_context')?.loseContext();
}

export function createAquarium3D(opts: SceneOptions) {
  const { canvas, labels, locale, desktop = false } = opts;
  const cleanups: Array<() => void> = [];
  const on = <K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    listener: (ev: WindowEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ) => {
    target.addEventListener(type, listener, options);
    cleanups.push(() => target.removeEventListener(type, listener, options));
  };
  const onCanvas = <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (ev: HTMLElementEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ) => {
    canvas.addEventListener(type, listener, options);
    cleanups.push(() => canvas.removeEventListener(type, listener, options));
  };
  let renderer: T.WebGLRenderer;
  try {
    renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  } catch {
    renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
  }
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-5, 5, 3, -3, 0.1, 70);
  const windowDragMode = Boolean(opts.onDragWindow);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.1;
  controls.minPolarAngle = 0.26;
  controls.maxPolarAngle = Math.PI / 2 + 0.025;
  controls.minZoom = 0.74;
  controls.maxZoom = 3.6;
  controls.autoRotateSpeed = 0.72;
  controls.rotateSpeed = 0.52;
  if (windowDragMode) {
    // Desktop window mode: plain left-drag moves the aquarium window rather than orbiting.
    // Right-drag, middle-drag, or Shift/Ctrl/Meta + left-drag rotates the 3D view
    // (with enablePan = false, OrbitControls ignores plain LEFT=PAN and maps Shift+Left to ROTATE).
    controls.mouseButtons = {
      LEFT: T.MOUSE.PAN,
      MIDDLE: T.MOUSE.ROTATE,
      RIGHT: T.MOUSE.ROTATE,
    };
  }
  const reset = () => {
    controls.target.set(0, -0.08, 0);
    camera.position.set(0, 2.25, 19);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    controls.update();
    controls.saveState();
  };
  reset();
  const sky = new T.HemisphereLight(0xfaffff, 0xd7efff, 1.85);
  const sun = new T.DirectionalLight(0xfff1d5, 2);
  sun.position.set(-4, 7, 4);
  const rim = new T.DirectionalLight(0xb0faff, 1.8);
  rim.position.set(2, 4, -5);
  scene.add(sky, sun, rim);
  const shadow = makeShadows(scene);
  shadow(0, -2.68, 0, 12, 5.7, 0.95);
  const garden = plantGarden(scene, shadow);
  const school = buildSchool(scene, shadow, labels, locale);
  const water = addWater(
    scene,
    school.map((a) => a.root),
  );

  let w = 0,
    h = 0,
    dirty = true;
  controls.addEventListener('change', () => {
    dirty = true;
  });
  // Project the outer box on the camera's local axes. Fit the whole tank
  // during an orbit without interfering with explicit wheel/pinch zoom.
  const fit = () => {
    const e = camera.matrixWorld.elements;
    const extent = (i: number) => W * Math.abs(e[i]) + (H + 0.26) * Math.abs(e[i + 1]) + D * Math.abs(e[i + 2]);
    const pad = desktop ? 0.13 : 0.52;
    const worldHeight = Math.max(
      5.65 + pad,
      extent(4) + pad,
      (Math.max(desktop ? 9.05 : 9.64, extent(0) + pad) * h) / w,
    );
    camera.top = worldHeight / 2;
    camera.bottom = -camera.top;
    camera.right = (worldHeight * 0.5 * w) / h;
    camera.left = -camera.right;
    camera.updateProjectionMatrix();
  };
  const resize = () => {
    dirty = true;
    w = Math.max(1, canvas.clientWidth);
    h = Math.max(1, canvas.clientHeight);
    fit();
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio, Math.sqrt(3100000 / (w * h))));
    renderer.setSize(w, h, false);
  };
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(resize);
    observer.observe(canvas);
  } else {
    on(window, 'resize', resize);
  }
  resize();

  let paused = false,
    showNames = false,
    full = false,
    visible = true,
    disposed = false;
  let themeMode: LightMode = opts.light ?? 'day';
  let theme = themeMode === 'auto' ? resolveAquariumThemeByClock() : themeMode;
  let night = Number(theme === 'night'),
    dusk = Number(theme === 'sunset'),
    nextClockCheck = 0;
  let raf: number | undefined;
  if (desktop) {
    for (const a of school) a.setPresent(false);
    garden.setCrown(false);
  }
  labels.hidden = true;
  const ripple = new T.Mesh(
    new T.RingGeometry(0.82, 1, 48),
    new T.MeshBasicMaterial({ color: 0xd8ffff, transparent: true, side: T.DoubleSide, depthWrite: false }),
  );
  ripple.rotation.x = -Math.PI / 2;
  ripple.renderOrder = 7;
  ripple.visible = false;
  scene.add(ripple);
  let rippleTime = 1;
  function updateRipple(dt: number) {
    if (rippleTime >= 1) return;
    rippleTime += dt;
    const t = (rippleTime - SPLASH_DELAY) / 0.65;
    ripple.visible = t >= 0 && t < 1;
    if (ripple.visible) {
      ripple.scale.setScalar(0.16 + 0.98 * Math.sqrt(t));
      ripple.material.opacity = (1 - t) * 0.87;
    }
  }
  const ray = new T.Raycaster();
  let startX = 0,
    startY = 0,
    dragged = true,
    leftDown = false,
    activeLeftPointerId = -1,
    windowDragStarted = false,
    suppressedControlsDown = false,
    orbitPointerActive = false,
    orbitStartX = 0,
    orbitStartY = 0;
  onCanvas(
    'pointerdown',
    (e) => {
      const isPlainLeft =
        windowDragMode &&
        e.isPrimary &&
        e.pointerType !== 'touch' &&
        e.button === 0 &&
        !e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey;
      if (isPlainLeft) {
        // Prevent OrbitControls from calling setPointerCapture on plain left-button press so
        // native window dragging never leaves stuck pointer state inside OrbitControls.
        if (controls.enabled) {
          controls.enabled = false;
          suppressedControlsDown = true;
        }
        startX = e.clientX;
        startY = e.clientY;
        dragged = e.altKey;
        leftDown = !e.altKey;
        activeLeftPointerId = e.pointerId;
        windowDragStarted = false;
        orbitPointerActive = false;
        return;
      }
      leftDown = false;
      activeLeftPointerId = -1;
      windowDragStarted = false;
      if (!windowDragMode) {
        controls.autoRotate = false;
        opts.onManualControl?.();
        startX = e.clientX;
        startY = e.clientY;
        dragged = !e.isPrimary || e.button !== 0;
        orbitPointerActive = false;
      } else {
        dragged = true;
        orbitPointerActive = true;
        orbitStartX = e.clientX;
        orbitStartY = e.clientY;
      }
    },
    true,
  );
  onCanvas('pointerdown', () => {
    if (suppressedControlsDown) {
      suppressedControlsDown = false;
      controls.enabled = true;
    }
  });
  on(window, 'pointermove', (e) => {
    if (leftDown && e.pointerId === activeLeftPointerId) {
      if ((e.buttons & 1) === 0) {
        leftDown = false;
        activeLeftPointerId = -1;
        return;
      }
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 4) {
        dragged = true;
        leftDown = false;
        activeLeftPointerId = -1;
        if (!windowDragStarted) {
          windowDragStarted = true;
          opts.onDragWindow?.();
        }
      }
      return;
    }
    if (orbitPointerActive) {
      if (Math.hypot(e.clientX - orbitStartX, e.clientY - orbitStartY) > 3) {
        orbitPointerActive = false;
        controls.autoRotate = false;
        opts.onManualControl?.();
      }
      return;
    }
    if (!windowDragMode && Math.hypot(startX - e.clientX, startY - e.clientY) > 5) dragged = true;
  });
  onCanvas('pointerup', (e) => {
    if (e.pointerId === activeLeftPointerId) {
      leftDown = false;
      activeLeftPointerId = -1;
    }
    orbitPointerActive = false;
    if (dragged || windowDragStarted || !e.isPrimary || e.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(
      new T.Vector2((2 * (e.clientX - rect.left)) / w - 1, 1 - (2 * (e.clientY - rect.top)) / h),
      camera,
    );
    const hits = ray.intersectObjects(
      school.filter((a) => a.root.visible).map((a) => a.root),
      true,
    );
    const hit = hits.find((h) => h.object instanceof T.Mesh);
    if (!hit) {
      opts.onMiss?.();
      return;
    }
    let o = hit.object;
    while (o.parent && o.parent !== scene) o = o.parent;
    const animal = school.find((a) => a.root === o);
    if (!animal) return;
    if (paused) opts.onResume?.();
    animal.poke();

    opts.onSelect(animal.spec);
  });
  const clearPointerState = () => {
    leftDown = false;
    activeLeftPointerId = -1;
    orbitPointerActive = false;
    if (suppressedControlsDown) {
      suppressedControlsDown = false;
      controls.enabled = true;
    }
  };
  on(window, 'pointerup', clearPointerState);
  on(window, 'pointercancel', clearPointerState);
  on(window, 'blur', clearPointerState);
  const handleContextLost = () => opts.onContextLost?.();
  canvas.addEventListener('webglcontextlost', handleContextLost);
  cleanups.push(() => canvas.removeEventListener('webglcontextlost', handleContextLost));
  let phase = 0,
    previous = performance.now();
  const dayLight = new T.Color(0xfff1d5),
    sunsetLight = new T.Color(0xff9757),
    moonLight = new T.Color(0x82cbff);
  const daylightSky = new T.Color(0xfaffff),
    darkSky = new T.Color(0x8aa9fc);
  function frame(now: number) {
    raf = requestAnimationFrame(frame);
    if (desktop && !dirty && now - previous < 1000 / 30 - 1) return;
    if (themeMode === 'auto' && now >= nextClockCheck) {
      theme = resolveAquariumThemeByClock();
      nextClockCheck = now + 15000;
    }
    const dt = Math.max(0, Math.min(0.1, (now - previous) / 1000));
    previous = now;
    const tick = paused ? 0 : dt;
    controls.update(dt);
    const toNight = theme === 'night' ? 1 : 0,
      toDusk = theme === 'sunset' ? 1 : 0;
    if (paused && !dirty && Math.abs(night - toNight) + Math.abs(dusk - toDusk) < 0.001) return;
    if (dirty) fit();
    dirty = false;
    phase = (phase + tick * 0.43) % TAU;
    night = T.MathUtils.damp(night, toNight, 5, dt);
    dusk = T.MathUtils.damp(dusk, toDusk, 5, dt);
    sun.color.copy(dayLight).lerp(sunsetLight, dusk).lerp(moonLight, night);
    sky.color.copy(daylightSky).lerp(darkSky, night);
    sky.intensity = 1.85 - 0.66 * night - 0.4 * dusk;
    rim.intensity = 1.65 + 1.13 * night;
    garden(phase, tick, (renderer.domElement.height * camera.zoom) / (camera.top - camera.bottom), night);
    for (const a of school) a.step(tick, full, night);
    if (showNames) labelSchool(school, camera, w, h, desktop);
    water(phase, dusk, night);
    updateRipple(tick);
    renderer.render(scene, camera);
  }

  function updateVisibility() {
    if (disposed || !visible || document.hidden) {
      if (raf !== undefined) cancelAnimationFrame(raf);
      raf = undefined;
    } else if (raf === undefined) {
      dirty = true;
      previous = performance.now();
      nextClockCheck = 0;
      frame(previous);
    }
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    updateVisibility();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    observer?.disconnect();
    controls.dispose();
    labels.textContent = '';
    disposeScene(scene, renderer);
  }
  document.addEventListener('visibilitychange', updateVisibility);
  cleanups.push(() => document.removeEventListener('visibilitychange', updateVisibility));
  try {
    updateVisibility();
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    setVisible(active: boolean) {
      visible = active;
      updateVisibility();
    },
    setPaused(active: boolean) {
      paused = active;
      dirty = true;
    },
    setAuto(active: boolean) {
      controls.autoRotate = active;
    },
    resetView() {
      controls.autoRotate = false;
      controls.enableDamping = false;
      controls.update();
      controls.reset();
      controls.enableDamping = true;
      dirty = true;
    },
    setTheme(mode: LightMode) {
      themeMode = mode;
      theme = mode === 'auto' ? resolveAquariumThemeByClock() : mode;
      dirty = true;
    },
    setFull(enabled: boolean) {
      full = enabled;
      dirty = true;
    },
    setShowLabels(enabled: boolean) {
      showNames = enabled;
      labels.hidden = !enabled;
      dirty = true;
    },
    setShowCrownDecor(enabled: boolean) {
      garden.setCrown(enabled);
      dirty = true;
    },
    syncFishList(entries: AquariumFishEntry[]) {
      const present = new Set(entries.map((e) => e.speciesId));
      full = school.some((a) => present.has(a.spec.id) && !a.hasBasicLayout);
      for (const animal of school) animal.setPresent(present.has(animal.spec.id));
      dirty = true;
    },
    splashInFish(entry: AquariumFishEntry, side: AquariumDockSide) {
      const a = school.find((a) => a.spec.id === entry.speciesId);
      if (!a) return;
      a.splash(side);
      ripple.position.set(splashX(side), SURFACE + 0.05, 0);
      rippleTime = 0;
      dirty = true;
    },
    dispose,
  };
}
