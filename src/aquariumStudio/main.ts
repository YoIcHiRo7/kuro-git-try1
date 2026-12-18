import { createAquarium3D } from './engine';
import type { AquariumTimeTheme } from '../aquariumTypes';
const $ = <E extends HTMLElement = HTMLElement>(id: string) => document.querySelector<E>(id)!;
const status = $('#startup');
function start() {
  const card = $('#specimen');
  let timer = 0,
    paused = false,
    full = false,
    showNames = false,
    rotating = false;
  const engine = createAquarium3D({
    canvas: $<HTMLCanvasElement>('canvas'),
    labels: $('#labels'),
    onManualControl: () => auto(false),
    onResume: () => pause(),
    onMiss: () => {
      card.hidden = true;
    },
    onSelect: ({ spriteUrl, nameZh, bioZh }) => {
      $<HTMLImageElement>('#specimen img').src = spriteUrl;
      $('#specimen b').textContent = nameZh;
      $('#specimen p').textContent = bioZh;
      card.hidden = false;
      clearTimeout(timer);
      timer = window.setTimeout(() => (card.hidden = true), 4500);
    },
  });
  status.hidden = true;
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) engine.dispose();
  });
  const modes = document.querySelectorAll<HTMLButtonElement>('[data-theme]');
  modes.forEach(
    (b) =>
      (b.onclick = () => {
        const theme = b.dataset.theme as AquariumTimeTheme;
        engine.setTheme(theme);
        document.documentElement.dataset.time = theme;
        modes.forEach((btn) => btn.setAttribute('aria-pressed', String(btn === b)));
      }),
  );
  const setButton = (id: string, on: boolean, title?: string) => {
    const btn = $(id);
    btn.setAttribute('aria-pressed', String(on));
    if (title) {
      btn.title = title;
      btn.setAttribute('aria-label', title);
    }
  };
  const pause = () => {
    paused = !paused;
    engine.setPaused(paused);
    setButton('#pause', paused, paused ? '继续游动' : '暂停游动');
  };
  $('#pause').onclick = pause;
  const auto = (active: boolean) => {
    rotating = active;
    engine.setAuto(active);
    setButton('#rotate', active, active ? '停止环绕' : '自动环绕');
  };
  $('#rotate').onclick = () => auto(!rotating);
  $('#home').onclick = () => {
    auto(false);
    engine.resetView();
  };
  $('#close').onclick = () => {
    card.hidden = true;
  };
  $('#population').onclick = () => {
    full = !full;
    engine.setFull(full);
    card.hidden = true;
    setButton('#population', full, full ? '返回精选 8 种' : '展示全部 12 种');
    $('#population span').textContent = full ? '精选 8 种' : '全部 12 种';
  };
  $('#names').onclick = () => {
    showNames = !showNames;
    engine.setShowLabels(showNames);
    setButton('#names', showNames);
  };
  $('#expand').hidden = !document.fullscreenEnabled;
  $('#expand').onclick = async () => {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  };
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && e.target === document.body) {
      e.preventDefault();
      pause();
    }
    if (e.key === 'Escape') card.hidden = true;
  });
}
try {
  start();
} catch (err) {
  status.textContent = '鱼缸启动失败，请使用支持 WebGL 2 的浏览器并开启硬件加速。';
  console.error(err);
}
