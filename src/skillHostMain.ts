import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  normalizeSkillBubbleAccent,
  SKILL_HUD_CHANNEL_NAME,
  type SkillHudBroadcastMessage,
} from './overheadStack';
import {
  evaluateDockLiveRate,
  formatDockCountdown,
  removeCustomSkillDockSlot,
  sanitizeCountdownTo,
  sanitizeDockFinishBubble,
  sanitizeDockLiveRate,
  sanitizeDockNextSlot,
  sanitizeDockProgress,
  sanitizeDockQuickAction,
  saveCustomSkillDockSlot,
} from './skillDockPrefs';

const skillHudChannel: BroadcastChannel | null =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(SKILL_HUD_CHANNEL_NAME) : null;

function broadcastSkillHud(msg: SkillHudBroadcastMessage): void {
  try {
    skillHudChannel?.postMessage(msg);
  } catch {
    // ignore closed channel
  }
}

interface SkillPackage {
  schemaVersion: number;
  id: string;
  code: string;
  version: string;
  apiVersion: number;
  minClientVersion: string;
  manifest: {
    id: string;
    code: string;
    name?: Record<string, string>;
    permissions?: string[];
    sourceUrl?: string;
  };
  bundleHtml: string;
}

interface CatSnapshotReply {
  dataUrl: string;
  mode: string;
  breed: string;
}

interface HostBridgeRequest {
  __kuroSkill?: boolean;
  nonce?: string;
  reqId?: number;
  method?: string;
  params?: Record<string, unknown>;
}

const STRICT_OFFLINE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';";

const ALLOWED_PET_REACTIONS = new Set([
  'happy',
  'cheer',
  'wave',
  'curious',
  'doze',
  'yawn',
  'stretch',
  'groom',
  'knead',
  'slow_blink',
  'chin_scratch',
  'tail_pat',
  'purr',
  'wake',
]);

const ALLOWED_PET_SFX = new Set([
  'chime',
  'notice',
  'alert',
  'sneeze',
  'meow',
  'purr',
  'land',
  'click',
]);

let lastPetReactAt = 0;
let lastPetSfxAt = 0;

const frameEl = document.getElementById('skill-frame') as HTMLIFrameElement;
const errorEl = document.getElementById('skill-error') as HTMLDivElement;
const errorMsgEl = document.getElementById('skill-error-msg') as HTMLParagraphElement;

let activeSkillId = '';
let activePermissions = new Set<string>();
let activeNonce = '';
let activePkg: SkillPackage | null = null;
let resolvedLocale = 'zh-CN';
let currentPetMeta = {
  breed: 'black',
  name: 'KuroCat',
  renderMode: '3d',
  locale: 'zh-CN',
};

function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function showError(message: string): void {
  frameEl.style.display = 'none';
  errorEl.classList.add('visible');
  errorMsgEl.textContent = message;
}

function clearError(): void {
  errorEl.classList.remove('visible');
  frameEl.style.display = 'block';
}

function buildInjectedBridgeScript(nonce: string): string {
  return `<script>
(function () {
  var NONCE = ${JSON.stringify(nonce)};
  var nextId = 1;
  var pending = {};
  var listeners = {};
  function callHost(method, params) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      pending[id] = { resolve: resolve, reject: reject };
      window.parent.postMessage({
        __kuroSkill: true,
        nonce: NONCE,
        reqId: id,
        method: method,
        params: params || {}
      }, '*');
    });
  }
  window.addEventListener('message', function (ev) {
    var msg = ev.data;
    if (!msg || !msg.__kuroSkillHost || msg.nonce !== NONCE) return;
    if (msg.type === 'response') {
      var entry = pending[msg.reqId];
      if (!entry) return;
      delete pending[msg.reqId];
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(msg.error || 'Host error'));
    } else if (msg.type === 'event') {
      var list = listeners[msg.event];
      if (Array.isArray(list)) {
        for (var i = 0; i < list.length; i++) {
          try { list[i](msg.payload); } catch (e) {}
        }
      }
    }
  });
  window.KuroSkill = Object.freeze({
    apiVersion: 2,
    ready: function () { return callHost('ready'); },
    on: function (event, fn) {
      if (typeof fn !== 'function') return function () {};
      if (!listeners[event]) listeners[event] = [];
      listeners[event].push(fn);
      return function () {
        var arr = listeners[event];
        if (!arr) return;
        var idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      };
    },
    activity: Object.freeze({
      getDay: function (date) { return callHost('activity.getDay', { date: date || null }); },
      getHistory: function (days) { return callHost('activity.getHistory', { days: days || 90 }); },
      getLiveState: function () { return callHost('activity.getLiveState'); },
      clockOut: function () { return callHost('activity.clockOut'); },
      clearClockOut: function () { return callHost('activity.clearClockOut'); },
      getWorkdayConfig: function () { return callHost('activity.getWorkdayConfig'); },
      setWorkdayConfig: function (config) { return callHost('activity.setWorkdayConfig', { config: config }); }
    }),
    pet: Object.freeze({
      getMeta: function () { return callHost('pet.getMeta'); },
      getMemory: function () { return callHost('pet.getMemory'); },
      captureSnapshot: function (opts) { return callHost('pet.captureSnapshot', opts || {}); },
      react: function (action, opts) { return callHost('pet.react', Object.assign({ action: action }, opts || {})); },
      playSfx: function (sound) { return callHost('pet.playSfx', { sound: sound }); }
    }),
    system: Object.freeze({
      getStatus: function () { return callHost('system.getStatus'); }
    }),
    reminder: Object.freeze({
      set: function (rule) { return callHost('reminder.set', { rule: rule }); },
      list: function () { return callHost('reminder.list'); },
      remove: function (ruleId) { return callHost('reminder.remove', { ruleId: ruleId }); },
      clear: function () { return callHost('reminder.clear'); }
    }),
    storage: Object.freeze({
      get: function (key) { return callHost('storage.get', { key: key }); },
      set: function (key, value) { return callHost('storage.set', { key: key, value: value }); },
      remove: function (key) { return callHost('storage.remove', { key: key }); },
      listKeys: function () { return callHost('storage.listKeys'); }
    }),
    file: Object.freeze({
      pickText: function (opts) { return callHost('file.pickText', opts || {}); },
      saveText: function (opts) { return callHost('file.saveText', opts || {}); }
    }),
    image: Object.freeze({
      savePng: function (dataUrl, filename) { return callHost('image.savePng', { dataUrl: dataUrl, filename: filename }); },
      copyPng: function (dataUrl) { return callHost('image.copyPng', { dataUrl: dataUrl }); }
    }),
    window: Object.freeze({
      openSource: function () { return callHost('window.openSource'); }
    }),
    dock: Object.freeze({
      supportsCountdown: true,
      supportsProgress: true,
      supportsQuickAction: true,
      supportsLiveRate: true,
      set: function (opts) { return callHost('dock.set', opts || {}); },
      clear: function () { return callHost('dock.clear'); }
    }),
    bubble: Object.freeze({
      show: function (opts) { return callHost('bubble.show', opts || {}); },
      dismiss: function () { return callHost('bubble.dismiss'); }
    })
  });
})();
</script>`;
}

function injectSandboxPrelude(rawHtml: string, nonce: string): string {
  const cspTag = `<meta http-equiv="Content-Security-Policy" content="${STRICT_OFFLINE_CSP}">`;
  const prelude = `${cspTag}\n${buildInjectedBridgeScript(nonce)}`;
  if (/<head[^>]*>/i.test(rawHtml)) {
    return rawHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${prelude}`);
  }
  return `<!doctype html><html><head>${prelude}</head><body>${rawHtml}</body></html>`;
}

function requirePerm(perm: string): void {
  if (!activePermissions.has(perm)) {
    throw new Error(`Permission denied: ${perm}`);
  }
}

function postToSkill(payload: Record<string, unknown>): void {
  if (!frameEl.contentWindow || !activeNonce) return;
  frameEl.contentWindow.postMessage(
    {
      __kuroSkillHost: true,
      nonce: activeNonce,
      ...payload,
    },
    '*',
  );
}

async function refreshPetMeta(): Promise<void> {
  try {
    const [settings, loc] = await Promise.all([
      invoke<Record<string, unknown>>('get_settings').catch(() => null),
      invoke<string>('get_resolved_locale').catch(() => 'zh-CN'),
    ]);
    if (typeof loc === 'string' && loc) {
      resolvedLocale = loc;
    }
    if (settings && typeof settings === 'object') {
      currentPetMeta = {
        breed: String(settings.catBreed || 'black'),
        name: String(settings.catNameText || 'KuroCat'),
        renderMode: String(settings.renderMode || '3d'),
        locale: resolvedLocale,
      };
    }
  } catch {
    // ignore
  }
}

async function handleBridgeCall(method: string, params: Record<string, unknown>): Promise<unknown> {
  switch (method) {
    case 'ready':
      await refreshPetMeta();
      return {
        locale: resolvedLocale,
        skill: activePkg
          ? {
              id: activePkg.id,
              code: activePkg.code,
              version: activePkg.version,
              permissions: Array.from(activePermissions),
            }
          : null,
        petMeta: currentPetMeta,
      };

    case 'pet.getMeta':
      requirePerm('pet.meta');
      await refreshPetMeta();
      return currentPetMeta;

    case 'pet.getMemory':
      requirePerm('pet.memory');
      return invoke('companion_get_snapshot', { catId: null });

    case 'pet.react': {
      requirePerm('pet.react');
      if (!activeSkillId) throw new Error('No active skill');
      const action = typeof params.action === 'string' ? params.action.trim().toLowerCase() : '';
      if (!ALLOWED_PET_REACTIONS.has(action)) {
        throw new Error(`Unsupported pet reaction: ${action}`);
      }
      const now = performance.now();
      if (now - lastPetReactAt < 1200) {
        return { ok: false, throttled: true };
      }
      lastPetReactAt = now;
      const durationMs =
        typeof params.durationMs === 'number' && Number.isFinite(params.durationMs)
          ? Math.max(800, Math.min(6000, Math.round(params.durationMs)))
          : 2400;
      broadcastSkillHud({
        type: 'pet-react',
        skillId: activeSkillId,
        payload: { action, durationMs },
      });
      return { ok: true };
    }

    case 'pet.playSfx': {
      requirePerm('pet.react');
      if (!activeSkillId) throw new Error('No active skill');
      const sound = typeof params.sound === 'string' ? params.sound.trim().toLowerCase() : '';
      if (!ALLOWED_PET_SFX.has(sound)) {
        throw new Error(`Unsupported pet sfx: ${sound}`);
      }
      const now = performance.now();
      if (now - lastPetSfxAt < 800) {
        return { ok: false, throttled: true };
      }
      lastPetSfxAt = now;
      broadcastSkillHud({
        type: 'pet-sfx',
        skillId: activeSkillId,
        payload: { sound },
      });
      return { ok: true };
    }

    case 'pet.captureSnapshot': {
      requirePerm('pet.snapshot');
      const pose = typeof params.pose === 'string' ? params.pose : 'exhausted';
      const width = typeof params.width === 'number' ? params.width : 960;
      const height = typeof params.height === 'number' ? params.height : 640;
      return invoke<CatSnapshotReply>('skill_request_cat_snapshot', { pose, width, height });
    }

    case 'activity.getDay': {
      requirePerm('activity.daily_stats');
      const date = typeof params.date === 'string' && params.date ? params.date : null;
      return invoke('activity_get_day', { date });
    }

    case 'activity.getHistory': {
      requirePerm('activity.daily_stats');
      const limit = typeof params.days === 'number' ? params.days : 90;
      return invoke('activity_get_history', { limit });
    }

    case 'activity.getLiveState':
      requirePerm('activity.daily_stats');
      return invoke('activity_get_live_state');

    case 'system.getStatus':
      requirePerm('system.status');
      return invoke('skills_get_system_status');

    case 'reminder.set': {
      requirePerm('pet.reminder');
      if (!activeSkillId) throw new Error('No active skill');
      const rule = params.rule && typeof params.rule === 'object' ? params.rule : params;
      return invoke('skills_reminder_upsert', { id: activeSkillId, rule });
    }

    case 'reminder.list': {
      requirePerm('pet.reminder');
      if (!activeSkillId) return [];
      return invoke('skills_reminder_list', { id: activeSkillId });
    }

    case 'reminder.remove': {
      requirePerm('pet.reminder');
      if (!activeSkillId) return { ok: true };
      const ruleId = typeof params.ruleId === 'string' ? params.ruleId : '';
      await invoke('skills_reminder_remove', { id: activeSkillId, ruleId });
      return { ok: true };
    }

    case 'reminder.clear': {
      requirePerm('pet.reminder');
      if (!activeSkillId) return { ok: true };
      await invoke('skills_reminder_clear', { id: activeSkillId });
      return { ok: true };
    }

    case 'activity.clockOut':
      requirePerm('activity.daily_stats');
      return invoke('activity_clock_out');

    case 'activity.clearClockOut':
      requirePerm('activity.daily_stats');
      return invoke('activity_clear_clock_out');

    case 'activity.getWorkdayConfig':
      requirePerm('activity.daily_stats');
      return invoke('activity_get_workday_config');

    case 'activity.setWorkdayConfig':
      requirePerm('activity.daily_stats');
      return invoke('activity_set_workday_config', { config: params.config });

    case 'storage.get': {
      requirePerm('storage.local');
      const key = typeof params.key === 'string' ? params.key : '';
      return invoke('skills_storage_get', { id: activeSkillId, key });
    }

    case 'storage.set': {
      requirePerm('storage.local');
      const key = typeof params.key === 'string' ? params.key : '';
      return invoke('skills_storage_set', { id: activeSkillId, key, value: params.value ?? null });
    }

    case 'storage.remove': {
      requirePerm('storage.local');
      const key = typeof params.key === 'string' ? params.key : '';
      return invoke('skills_storage_set', { id: activeSkillId, key, value: null });
    }

    case 'storage.listKeys': {
      requirePerm('storage.local');
      return invoke('skills_storage_list_keys', { id: activeSkillId });
    }

    case 'file.pickText': {
      requirePerm('file.local');
      const title = typeof params.title === 'string' ? params.title : null;
      const extensions = Array.isArray(params.extensions)
        ? params.extensions.filter((x): x is string => typeof x === 'string')
        : null;
      return invoke('skill_pick_text_file', { title, extensions });
    }

    case 'file.saveText': {
      requirePerm('file.local');
      const title = typeof params.title === 'string' ? params.title : null;
      const defaultName = typeof params.defaultName === 'string' ? params.defaultName : null;
      const extensions = Array.isArray(params.extensions)
        ? params.extensions.filter((x): x is string => typeof x === 'string')
        : null;
      const content = typeof params.content === 'string' ? params.content : '';
      return invoke('skill_save_text_file', { title, defaultName, extensions, content });
    }

    case 'image.savePng': {
      requirePerm('image.export');
      const dataUrl = typeof params.dataUrl === 'string' ? params.dataUrl : '';
      const filename = typeof params.filename === 'string' ? params.filename : 'KuroCat-Report.png';
      const savedPath = await invoke<string>('skill_save_png', { dataUrl, filename });
      return { path: savedPath };
    }

    case 'image.copyPng': {
      requirePerm('image.export');
      const dataUrl = typeof params.dataUrl === 'string' ? params.dataUrl : '';
      await invoke('skill_copy_png', { dataUrl });
      return { ok: true };
    }

    case 'window.openSource':
      await invoke('skills_open_source_url', { id: activeSkillId });
      return { ok: true };

    case 'dock.set': {
      if (!activeSkillId) throw new Error('No active skill');
      const now = Date.now();
      const countdownTo = sanitizeCountdownTo(params.countdownTo, now);
      const liveRate = sanitizeDockLiveRate(params.liveRate, now);
      const liveEval = liveRate ? evaluateDockLiveRate(liveRate, now) : null;
      const rawValueText = typeof params.value === 'string'
        ? params.value.trim().slice(0, 24)
        : typeof params.valueText === 'string'
          ? params.valueText.trim().slice(0, 24)
          : '';
      const valueText =
        rawValueText ||
        (liveEval ? liveEval.text : '') ||
        (countdownTo ? formatDockCountdown(Math.max(0, countdownTo - now)) : '');
      if (!valueText) throw new Error('dock.set requires a non-empty value, countdownTo, or liveRate');
      const accentRaw = params.accent;
      const accent: 'violet' | 'lime' | 'amber' =
        accentRaw === 'lime' || accentRaw === 'amber' ? accentRaw : 'violet';
      const unitText = typeof params.unit === 'string'
        ? params.unit.trim().slice(0, 10)
        : typeof params.unitText === 'string'
          ? params.unitText.trim().slice(0, 10)
          : undefined;
      const badgeText = typeof params.badge === 'string'
        ? params.badge.trim().slice(0, 12)
        : typeof params.badgeText === 'string'
          ? params.badgeText.trim().slice(0, 12)
          : undefined;
      const tooltip = typeof params.tooltip === 'string' ? params.tooltip.trim().slice(0, 96) : undefined;
      const progress = sanitizeDockProgress(params.progress) ?? liveEval?.progress;
      const quickAction = sanitizeDockQuickAction(params.quickAction);
      const onFinishBubble = sanitizeDockFinishBubble(params.onFinishBubble);
      let onFinish: 'clear' | 'keep' | undefined;
      let onFinishNext = sanitizeDockNextSlot(params.onFinishNext, now);
      if (params.onFinish === 'keep') {
        onFinish = 'keep';
      } else if (params.onFinish === 'clear') {
        onFinish = 'clear';
      } else if (!onFinishNext && params.onFinish && typeof params.onFinish === 'object') {
        onFinishNext = sanitizeDockNextSlot(params.onFinish, now);
      }
      saveCustomSkillDockSlot({
        skillId: activeSkillId,
        accent,
        valueText,
        unitText: unitText || undefined,
        badgeText: badgeText || undefined,
        tooltip: tooltip || undefined,
        progress,
        quickAction,
        countdownTo,
        liveRate,
        onFinish,
        onFinishBubble,
        onFinishNext,
        updatedAt: now,
      });
      broadcastSkillHud({ type: 'dock-set', skillId: activeSkillId });
      return { ok: true };
    }

    case 'dock.clear': {
      if (!activeSkillId) return { ok: true };
      removeCustomSkillDockSlot(activeSkillId);
      broadcastSkillHud({ type: 'dock-clear', skillId: activeSkillId });
      return { ok: true };
    }

    case 'bubble.show': {
      if (!activeSkillId) throw new Error('No active skill');
      const title = typeof params.title === 'string'
        ? params.title.replace(/\s+/g, ' ').trim().slice(0, 72)
        : typeof params.text === 'string'
          ? params.text.replace(/\s+/g, ' ').trim().slice(0, 72)
          : '';
      if (!title) throw new Error('bubble.show requires title');
      const sub = typeof params.sub === 'string' ? params.sub.replace(/\s+/g, ' ').trim().slice(0, 84) : '';
      const icon = typeof params.icon === 'string' ? params.icon.trim().slice(0, 6) : '✨';
      const actionLabel = typeof params.actionLabel === 'string' ? params.actionLabel.trim().slice(0, 18) : '';
      const accent = normalizeSkillBubbleAccent(params.accent);
      const ttlMs = typeof params.ttlMs === 'number' && Number.isFinite(params.ttlMs)
        ? Math.max(2500, Math.min(60_000, Math.round(params.ttlMs)))
        : 12_000;
      broadcastSkillHud({
        type: 'bubble-show',
        skillId: activeSkillId,
        payload: { icon, title, sub, actionLabel, accent, ttlMs },
      });
      return { ok: true };
    }

    case 'bubble.dismiss': {
      if (!activeSkillId) return { ok: true };
      broadcastSkillHud({ type: 'bubble-dismiss', skillId: activeSkillId });
      return { ok: true };
    }

    default:
      throw new Error(`Unsupported method: ${method}`);
  }
}

window.addEventListener('message', (ev: MessageEvent) => {
  if (ev.source !== frameEl.contentWindow) return;
  const req = ev.data as HostBridgeRequest | null;
  if (!req || !req.__kuroSkill || req.nonce !== activeNonce || typeof req.reqId !== 'number') {
    return;
  }
  const reqId = req.reqId;
  const method = String(req.method || '');
  const params = (req.params && typeof req.params === 'object' ? req.params : {}) as Record<string, unknown>;

  void handleBridgeCall(method, params)
    .then((result) => {
      postToSkill({ type: 'response', reqId, ok: true, result });
    })
    .catch((err) => {
      postToSkill({
        type: 'response',
        reqId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });
});

async function loadSkill(skillId: string, onlyIfChanged = false): Promise<void> {
  const cleanId = skillId.trim();
  if (!cleanId) {
    showError('未指定技能 ID');
    return;
  }
  clearError();
  try {
    await refreshPetMeta();
    const pkg = await invoke<SkillPackage>('skills_load_package', { id: cleanId });
    if (
      onlyIfChanged &&
      activePkg &&
      activePkg.id === pkg.id &&
      activePkg.version === pkg.version &&
      activePkg.bundleHtml === pkg.bundleHtml
    ) {
      return;
    }
    activePkg = pkg;
    activeSkillId = pkg.id;
    activePermissions = new Set<string>(
      Array.isArray(pkg.manifest?.permissions) ? pkg.manifest.permissions : [],
    );
    activeNonce = generateNonce();
    frameEl.srcdoc = injectSandboxPrelude(pkg.bundleHtml, activeNonce);
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

async function init(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const initialId = params.get('skill') || '';
  await loadSkill(initialId);

  await listen<string>(
    'kuro-skill-select',
    (ev) => {
      if (typeof ev.payload === 'string' && ev.payload) {
        const sameSkill = ev.payload === activeSkillId;
        void loadSkill(ev.payload, sameSkill);
      }
    },
    { target: 'skill-host' },
  );

  await listen<Array<{ id?: string; version?: string }>>('kuro-skills-updated', (ev) => {
    if (!activeSkillId || !Array.isArray(ev.payload)) return;
    const hit = ev.payload.find((s) => s?.id === activeSkillId);
    if (hit) {
      void loadSkill(activeSkillId, true);
    }
  });

  await listen<unknown>(
    'kuro-activity-tick',
    (ev) => {
      if (activePermissions.has('activity.daily_stats')) {
        postToSkill({ type: 'event', event: 'activity-tick', payload: ev.payload });
      }
    },
    { target: 'skill-host' },
  );

  let petChangeTimer: number | null = null;
  const notifyPetChanged = () => {
    if (!activePermissions.has('pet.snapshot')) return;
    if (petChangeTimer !== null) window.clearTimeout(petChangeTimer);
    petChangeTimer = window.setTimeout(() => {
      petChangeTimer = null;
      void refreshPetMeta().then(() => {
        postToSkill({ type: 'event', event: 'pet-changed', payload: currentPetMeta });
      });
    }, 320);
  };

  await listen('kuro-settings', notifyPetChanged);
  await listen('kuro-wardrobe', notifyPetChanged);

  if (skillHudChannel) {
    skillHudChannel.onmessage = (ev: MessageEvent<SkillHudBroadcastMessage>) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'dock-action' && msg.skillId === activeSkillId) {
        postToSkill({ type: 'event', event: 'dock-action', payload: msg.payload || {} });
      }
    };
  }
}

void init();
