import { IllustratedAquariumEngine } from './aquariumEngine';
import type { AquariumFishEntry, AquariumDockSide } from './aquariumTypes';
import type { createAquarium3D, LightMode } from './aquariumStudio/engine';

type Mode = '2d' | '3d';
type Aquarium3D = ReturnType<typeof createAquarium3D>;
const MODE_KEY = 'kurocat_aquarium_view_v1';
const LIGHT_KEY = 'kurocat_aquarium_light_v1';
const lights: LightMode[] = ['auto', 'day', 'sunset', 'night'];
const icon = { auto: '◐', day: '☀', sunset: '🌅', night: '☾' };

function readPref(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* The current window still works without storage. */
  }
}

interface ViewOptions {
  preview: boolean;
  locale: () => string;
  inspect: (entry: AquariumFishEntry) => void;
  toast: (text: string) => void;
  onDragWindow?: () => void;
}

// Keep graphics preferences separate from the cross-window fishing/collection snapshot.
export function mountAquariumView({ locale, inspect, toast, preview, onDragWindow }: ViewOptions) {
  const desktopDrag = !preview && Boolean(onDragWindow);
  const wrap = document.querySelector<HTMLElement>('.aq-tank-wrap')!;
  const labels = document.getElementById('aq-3d-labels')!;
  const empty = document.getElementById('aq-empty')!;
  const button = (name: string) => document.getElementById('aq-btn-' + name) as HTMLButtonElement;
  const flat = button('2d'),
    solid = button('3d'),
    lightBtn = button('light'),
    home = button('home'),
    orbit = button('orbit');
  const english = () => !locale().toLowerCase().startsWith('zh');
  let canvas = document.getElementById('aq-canvas') as HTMLCanvasElement;
  let tank: IllustratedAquariumEngine | Aquarium3D | undefined;
  let model: Aquarium3D | undefined;
  let entries: AquariumFishEntry[] = [];
  let names = true,
    crown = false,
    active = true,
    loading = false,
    disposed = false;
  const savedLight = preview ? null : readPref(LIGHT_KEY);
  let light = lights.find((v) => v === savedLight) ?? 'auto';
  let queued: { entry: AquariumFishEntry; side: AquariumDockSide } | undefined;

  function describe() {
    const en = english();
    const lighting = (en ? ['Automatic', 'Daylight', 'Sunset', 'Deep sea'] : ['自动', '日光', '黄昏', '深海'])[
      lights.indexOf(light)
    ];
    lightBtn.textContent = icon[light];
    lightBtn.title = (en ? 'Change lighting · ' : '切换光照 · ') + lighting;
    lightBtn.setAttribute('aria-label', lightBtn.title);
    home.title = en ? 'Reset camera' : '恢复视角';
    home.setAttribute('aria-label', home.title);
    orbit.title = en ? 'Auto orbit' : '自动环绕';
    orbit.setAttribute('aria-label', orbit.title);
    flat.title = desktopDrag
      ? en
        ? 'Illustrated tank · Drag to move'
        : '手绘鱼缸 · 左键拖动移动位置'
      : en
        ? 'Illustrated tank'
        : '手绘鱼缸';
    solid.title = desktopDrag
      ? en
        ? '3D tank · Drag to move, right-drag to rotate, scroll to zoom'
        : '立体鱼缸 · 左键拖动移动位置，右键拖动旋转视角，滚轮缩放'
      : en
        ? '3D tank · Drag to rotate, scroll to zoom'
        : '立体鱼缸 · 拖动旋转，滚轮缩放';
    empty.textContent = en ? 'Fish you catch will swim here 🎣' : '钓到的鱼儿会自动游进这里 🎣';
    empty.hidden = !model || entries.length !== 0;
    flat.setAttribute('aria-pressed', String(!model));
    solid.setAttribute('aria-pressed', String(!!model));
  }

  function sync() {
    tank?.setShowLabels(names);
    tank?.setShowCrownDecor(crown);
    tank?.syncFishList(entries);
    describe();
  }

  function attach(mode: Mode, create?: typeof createAquarium3D) {
    // A canvas cannot switch between an existing WebGL and 2D drawing context.
    const previous = tank;
    const next = document.createElement('canvas');
    next.id = canvas.id;
    canvas.replaceWith(next);
    canvas = next;
    previous?.dispose();
    tank = model = undefined;
    setOrbit(false);
    labels.hidden = true;
    wrap.classList.toggle('is-3d', mode === '3d');
    if (create) {
      model = create({
        canvas,
        labels,
        locale,
        desktop: true,
        light,
        onSelect(spec) {
          const entry = entries.find((e) => e.speciesId === spec.id);
          if (entry) inspect(entry);
        },
        onManualControl: () => setOrbit(false),
        onDragWindow: desktopDrag ? onDragWindow : undefined,
        onContextLost() {
          if (!disposed && model) fallback();
        },
      });
      tank = model;
    } else {
      tank = new IllustratedAquariumEngine({ canvas, locale, onFishClicked: inspect });
    }
    tank.setVisible(active);
    sync();
    if (queued && active && entries.some((e) => e.speciesId === queued!.entry.speciesId)) {
      tank.splashInFish(queued.entry, queued.side);
    }
    queued = undefined;
  }

  function fallback() {
    attach('2d');
    toast(english() ? '3D unavailable · Using 2D' : '3D 暂不可用，已切换到 2D');
  }

  async function switchMode(mode: Mode, remember = true) {
    if (disposed || loading || (tank && Boolean(model) === (mode === '3d'))) return;
    if (mode === '3d') {
      loading = flat.disabled = solid.disabled = true;
      try {
        const { createAquarium3D } = await import('./aquariumStudio/engine');
        if (disposed) return;
        attach('3d', createAquarium3D);
      } catch (err) {
        console.warn('[aquarium] 3D initialization failed', err);
        if (!disposed) fallback();
        return;
      } finally {
        loading = flat.disabled = solid.disabled = false;
      }
    } else attach('2d');
    if (remember && !preview) writePref(MODE_KEY, mode);
  }

  function setOrbit(on: boolean) {
    orbit.setAttribute('aria-pressed', String(on));
    model?.setAuto(on);
  }
  flat.onclick = () => void switchMode('2d');
  solid.onclick = () => void switchMode('3d');
  orbit.onclick = () => setOrbit(orbit.getAttribute('aria-pressed') !== 'true');
  home.onclick = () => {
    setOrbit(false);
    model?.resetView();
  };
  lightBtn.onclick = () => {
    light = lights[(lights.indexOf(light) + 1) % lights.length];
    model?.setTheme(light);
    if (!preview) writePref(LIGHT_KEY, light);
    describe();
    toast(lightBtn.title.split(' · ').pop()!);
  };
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    disposed = true;
    tank?.dispose();
  });

  return {
    start(legacy: boolean) {
      if (legacy) flat.parentElement!.classList.add('hidden');
      const viewParam = preview ? new URLSearchParams(location.search).get('view') : null;
      const initialMode: Mode =
        legacy || viewParam === '2d' || (!preview && readPref(MODE_KEY) === '2d') ? '2d' : '3d';
      return switchMode(initialMode, false);
    },
    setVisible(visible: boolean) {
      active = visible;
      tank?.setVisible(visible);
    },
    update(list: AquariumFishEntry[], showLabels: boolean, showCrown: boolean) {
      entries = list;
      names = showLabels;
      crown = showCrown;
      sync();
    },
    splashInFish(entry: AquariumFishEntry, side: AquariumDockSide) {
      if (!tank || loading) queued = { entry, side };
      else if (active) tank.splashInFish(entry, side);
    },
  };
}
