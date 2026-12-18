import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

// Allow Node's native TS loader to resolve extensionless relative TS imports (e.g. `./plazaSeedPresets`)
// and stub `@tauri-apps/api/core` so frontend modules can be tested directly under `node`.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tauri-apps/api/core') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export async function invoke() { throw new Error("tauri unavailable in unit test"); }',
      };
    }
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !path.extname(specifier)) {
      const parentDir = context.parentURL ? path.dirname(fileURLToPath(context.parentURL)) : repoRoot;
      const tsCandidate = path.resolve(parentDir, `${specifier}.ts`);
      if (fs.existsSync(tsCandidate)) {
        return {
          shortCircuit: true,
          url: pathToFileURL(tsCandidate).href,
        };
      }
    }
    return nextResolve(specifier, context);
  },
});

const knitting = await import('../src/knittingState.ts');
const wardrobeCodec = await import('../src/wardrobeCodec.ts');
const plazaSeeds = await import('../src/plazaSeedPresets.ts');
const wardrobeTypes = await import('../src/wardrobeTypes.ts');

// =============================================================================
// 1. knittingState.ts: constants, defaults, monotonic merge, sticky bubble, unlock & persistence
// =============================================================================

test('knittingState: target duration is 5400s (1.5h) and defaults are locked/clean', () => {
  assert.equal(knitting.KNITTING_TARGET_SECONDS, 5400);
  assert.equal(knitting.KNITTING_SCARF_TARGET_SECONDS, 5400);
  assert.equal(knitting.KNITTING_MAX_SESSION_SECONDS, 1080);
  assert.deepEqual(knitting.DEFAULT_KNITTING_PERSISTED, {
    enabled: true,
    totalSeconds: 0,
    santaHatUnlocked: false,
    wearSantaHat: false,
    santaHatBubbleDismissed: false,
    scarfSeconds: 0,
    christmasScarfUnlocked: false,
    wearChristmasScarf: false,
    christmasScarfBubbleDismissed: false,
    sessionsCount: 0,
  });
});

test('knittingState: normalizeKnittingPersisted guards bounds & unlock gating', () => {
  assert.deepEqual(knitting.normalizeKnittingPersisted(null), knitting.DEFAULT_KNITTING_PERSISTED);

  // Cannot wear or dismiss bubble while still locked
  const lockedAttempt = knitting.normalizeKnittingPersisted({
    enabled: false,
    totalSeconds: -42,
    santaHatUnlocked: false,
    wearSantaHat: true,
    santaHatBubbleDismissed: true,
    sessionsCount: -5,
  });
  assert.equal(lockedAttempt.enabled, false);
  assert.equal(lockedAttempt.totalSeconds, 0);
  assert.equal(lockedAttempt.santaHatUnlocked, false);
  assert.equal(lockedAttempt.wearSantaHat, false);
  assert.equal(lockedAttempt.santaHatBubbleDismissed, false);
  assert.equal(lockedAttempt.sessionsCount, 0);

  // Reaching 5400s automatically unlocks Santa Hat
  const reachedTarget = knitting.normalizeKnittingPersisted({
    totalSeconds: 5400,
    santaHatUnlocked: false,
    wearSantaHat: true,
    santaHatBubbleDismissed: false,
    sessionsCount: 3.9,
  });
  assert.equal(reachedTarget.santaHatUnlocked, true);
  assert.equal(reachedTarget.wearSantaHat, true);
  assert.equal(reachedTarget.santaHatBubbleDismissed, false);
  assert.equal(reachedTarget.sessionsCount, 3);
});

test('knittingState: monotonic merge, sticky one-time bubble dismiss, unlock transition & wearSantaHat persistence', () => {
  // Stage progression across 0 -> 25% -> 65% -> 100%
  assert.equal(knitting.resolveKnittingStage(0, false), 0);
  assert.equal(knitting.resolveKnittingStage(0.249, false), 0);
  assert.equal(knitting.resolveKnittingStage(0.25, false), 1);
  assert.equal(knitting.resolveKnittingStage(0.65, false), 2);
  assert.equal(knitting.resolveKnittingStage(0.999, false), 2);
  assert.equal(knitting.resolveKnittingStage(1.0, false), 3);

  const beforeUnlock = knitting.buildKnittingSnapshot({
    ...knitting.DEFAULT_KNITTING_PERSISTED,
    totalSeconds: 5399,
  });
  assert.equal(beforeUnlock.santaHatUnlocked, false);
  assert.equal(beforeUnlock.stage, 2);

  // Unlock transition at 5400s
  const unlocked = knitting.mergeKnittingPersisted(beforeUnlock, {
    totalSeconds: 5400,
    wearSantaHat: true,
    sessionsCount: 4,
  });
  assert.equal(unlocked.santaHatUnlocked, true);
  assert.equal(unlocked.wearSantaHat, true);
  assert.equal(unlocked.santaHatBubbleDismissed, false);
  assert.equal(unlocked.totalSeconds, 5400);
  assert.equal(unlocked.sessionsCount, 4);

  const unlockedSnap = knitting.buildKnittingSnapshot(unlocked);
  assert.equal(unlockedSnap.stage, 3);
  assert.equal(unlockedSnap.christmasScarfUnlocked, false);
  assert.equal(unlockedSnap.scarfSeconds, 0);
  assert.equal(unlockedSnap.activeProject, 'scarf');

  // Red Christmas Scarf unlocks independently after 1.5h (5400s) scarfSeconds and coexists with Santa Hat
  const scarfHalf = knitting.mergeKnittingPersisted(unlocked, {
    totalSeconds: 12000,
    scarfSeconds: 2700,
    wearChristmasScarf: true,
  });
  assert.equal(scarfHalf.christmasScarfUnlocked, false);
  assert.equal(scarfHalf.wearChristmasScarf, false);

  const scarfUnlocked = knitting.mergeKnittingPersisted(scarfHalf, {
    scarfSeconds: 5400,
    wearChristmasScarf: true,
  });
  assert.equal(scarfUnlocked.christmasScarfUnlocked, true);
  assert.equal(scarfUnlocked.wearChristmasScarf, true);
  assert.equal(scarfUnlocked.wearSantaHat, true);
  assert.equal(scarfUnlocked.christmasScarfBubbleDismissed, false);

  const scarfSnap = knitting.buildKnittingSnapshot(scarfUnlocked, { active: true, project: 'scarf' });
  assert.equal(scarfSnap.scarfProgress, 1);
  assert.equal(scarfSnap.scarfStage, 3);
  assert.equal(scarfSnap.stage, 3);

  // Unhydrated zero-progress default cannot wipe unlocked scarf
  const afterBlank = knitting.mergeKnittingPersisted(scarfUnlocked, {
    ...knitting.DEFAULT_KNITTING_PERSISTED,
  });
  assert.equal(afterBlank.christmasScarfUnlocked, true);
  assert.equal(afterBlank.wearChristmasScarf, true);
  assert.equal(afterBlank.scarfSeconds, 5400);
  assert.equal(unlockedSnap.progress, 1);

  // Dismiss one-time bubble -> sticky true
  const dismissed = knitting.mergeKnittingPersisted(unlocked, {
    santaHatBubbleDismissed: true,
  });
  assert.equal(dismissed.santaHatBubbleDismissed, true);

  // Stale external broadcast with lower totalSeconds, unlocked=false, bubbleDismissed=false
  // MUST NOT regress totalSeconds, sessionsCount, santaHatUnlocked, santaHatBubbleDismissed,
  // OR wipe an already-worn Santa Hat (Issue #243 stale pre-unlock guard).
  const afterStalePreUnlock = knitting.mergeKnittingPersisted(dismissed, {
    totalSeconds: 1200,
    sessionsCount: 1,
    santaHatUnlocked: false,
    santaHatBubbleDismissed: false,
    wearSantaHat: false,
  });
  assert.equal(afterStalePreUnlock.totalSeconds, 5400);
  assert.equal(afterStalePreUnlock.sessionsCount, 4);
  assert.equal(afterStalePreUnlock.santaHatUnlocked, true);
  assert.equal(afterStalePreUnlock.santaHatBubbleDismissed, true);
  assert.equal(afterStalePreUnlock.wearSantaHat, true);

  // Explicit user toggle off (without stale santaHatUnlocked: false) MUST honor wearSantaHat: false!
  const afterStaleToggleOff = knitting.mergeKnittingPersisted(afterStalePreUnlock, {
    wearSantaHat: false,
  });
  assert.equal(afterStaleToggleOff.wearSantaHat, false);

  // Toggle wearSantaHat back on & verify localStorage persistence round-trip
  const store = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v));
      },
    },
  };
  try {
    const toggledOn = knitting.mergeKnittingPersisted(afterStaleToggleOff, { wearSantaHat: true });
    knitting.saveKnittingPersisted(toggledOn);
    const reloaded = knitting.loadKnittingPersisted();
    assert.deepEqual(reloaded, toggledOn);
    assert.equal(reloaded.wearSantaHat, true);
    assert.equal(reloaded.santaHatBubbleDismissed, true);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

// =============================================================================
// 2. wardrobeCodec.ts / plazaSeedPresets.ts: default URL, 5179 normalization, 2D/3D separation
// =============================================================================

test('wardrobeCodec: default Plaza URL is https://kurocat.org/skins and legacy 5179 URLs normalize', () => {
  assert.equal(wardrobeCodec.DEFAULT_PLAZA_BASE_URL, 'https://kurocat.org/skins');
  assert.equal(wardrobeCodec.normalizePlazaBaseUrl(''), 'https://kurocat.org/skins');
  assert.equal(wardrobeCodec.normalizePlazaBaseUrl(null), 'https://kurocat.org/skins');
  assert.equal(wardrobeCodec.normalizePlazaBaseUrl(undefined), 'https://kurocat.org/skins');
  assert.equal(wardrobeCodec.normalizePlazaBaseUrl('http://127.0.0.1:5179'), 'https://kurocat.org/skins');
  assert.equal(wardrobeCodec.normalizePlazaBaseUrl('http://127.0.0.1:5179/'), 'https://kurocat.org/skins');
  assert.equal(wardrobeCodec.normalizePlazaBaseUrl('http://localhost:5179/'), 'https://kurocat.org/skins');
  assert.equal(wardrobeCodec.normalizePlazaBaseUrl('https://kurocat.org/skins/'), 'https://kurocat.org/skins');
});

test('wardrobeCodec & plazaSeedPresets: 2D/3D accessory & preset dimension separation + safe deep clone', async () => {
  // Standalone accessory 2D/3D separation
  const halo = wardrobeCodec.resolveAccessoryCode('KCA-HALO');
  assert.ok(halo && halo.ok);
  assert.deepEqual(halo.payload.dimensions, ['3d']);

  const fish = wardrobeCodec.resolveAccessoryCode('KCA-FISH');
  assert.ok(fish && fish.ok);
  assert.deepEqual(fish.payload.dimensions, ['2d']);

  const blush = wardrobeCodec.resolveAccessoryCode('KCA-BLUSH');
  assert.ok(blush && blush.ok);
  assert.deepEqual(blush.payload.dimensions, ['2d']);

  const witch = wardrobeCodec.resolveAccessoryCode('KCA-WITCH');
  assert.ok(witch && witch.ok);
  assert.deepEqual(witch.payload.dimensions, ['3d', '2d']);

  // KCA1 self-contained base64url accessory preserves 2D-only vs 3D-only dimensions
  const b64 = Buffer.from(
    JSON.stringify({ slot: 'headTop', accessoryId: 'custom-crown', name: 'Test 2D Hat', dimensions: ['2d'] }),
    'utf8',
  )
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  const kca1 = wardrobeCodec.resolveAccessoryCode(`KCA1-${b64}`);
  assert.ok(kca1 && kca1.ok);
  assert.deepEqual(kca1.payload.dimensions, ['2d']);

  // Preset 2D/3D dimension routing
  const witch2d = plazaSeeds.findOfflinePlazaPreset('KC2D-WITCH1');
  const witch3d = plazaSeeds.findOfflinePlazaPreset('KC3D-WITCH1');
  assert.ok(witch2d && witch3d);
  assert.deepEqual(witch2d.dimensions, ['2d']);
  assert.equal(witch2d.preferredMode, '2d');
  assert.deepEqual(witch3d.dimensions, ['3d']);
  assert.equal(witch3d.preferredMode, '3d');

  // Strict separation: 3D-only preset rejects KC2D-, 2D-only preset rejects KC3D-
  assert.equal(plazaSeeds.findOfflinePlazaPreset('KC2D-ANGL88'), null);
  assert.ok(plazaSeeds.findOfflinePlazaPreset('KC3D-ANGL88'));
  assert.equal(plazaSeeds.findOfflinePlazaPreset('KC3D-FISH66'), null);
  assert.ok(plazaSeeds.findOfflinePlazaPreset('KC2D-FISH66'));

  // Mutating returned preset must not mutate PLAZA_SEED_PRESETS
  const originalTitle = plazaSeeds.PLAZA_SEED_PRESETS[0].title;
  witch3d.title = 'MUTATED';
  witch3d.skin.furColor = '#ff00ff';
  assert.equal(plazaSeeds.PLAZA_SEED_PRESETS[0].title, originalTitle);
  assert.notEqual(plazaSeeds.PLAZA_SEED_PRESETS[0].skin.furColor, '#ff00ff');

  // Offline adopt code round-trip
  const encoded = await wardrobeCodec.encodeOfflineAdoptCode(witch2d);
  assert.ok(encoded.startsWith('KCAT1-') || encoded.startsWith('KCAT0-'));
  const decoded = await wardrobeCodec.decodeOfflineAdoptCode(encoded);
  assert.ok(decoded);
  assert.equal(decoded.shortCode, 'KC2D-WITCH1');
  assert.equal(decoded.preferredMode, '2d');

  // cloneWardrobeData deep-clone check
  const src = { a: { b: [1, 2] } };
  const copy = wardrobeTypes.cloneWardrobeData(src);
  copy.a.b.push(3);
  assert.deepEqual(src.a.b, [1, 2]);
});

// =============================================================================
// 3. 9-Locale parity (desktop locales/*.json + Android KuroI18n.kt / KuroPrefs.kt)
// =============================================================================

function flattenJson(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === '_version') continue;
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flattenJson(v, key));
    } else {
      out[key] = v;
    }
  }
  return out;
}

test('10-locale parity: all locales/*.json have complete non-empty knitting, wardrobe/plaza, and naiwa keys', () => {
  const expectedLocales = [
    'zh-CN',
    'zh-TW',
    'en-US',
    'ja-JP',
    'ko-KR',
    'es-ES',
    'pt-BR',
    'ru-RU',
    'de-DE',
    'ar-EG',
  ];
  const localesDir = path.join(repoRoot, 'locales');
  const flatByLocale = {};
  const referenceKeys = new Set();

  for (const loc of expectedLocales) {
    const file = path.join(localesDir, `${loc}.json`);
    assert.ok(fs.existsSync(file), `Missing locale file: ${loc}.json`);
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    flatByLocale[loc] = flattenJson(parsed);
    for (const k of Object.keys(flatByLocale[loc])) referenceKeys.add(k);
  }

  const requiredKeys = [
    'knitting.unlock_bubble',
    'knitting.close_title',
    'menu.santa_hat_label',
    'breeds.naiwa',
    'menu.open_wardrobe',
    'menu.open_wardrobe_title',
    'menu.inline_open_studio',
    'menu.inline_import_btn',
    'menu.inline_import_title',
    'menu.inline_import_placeholder',
    'menu.inline_import_submit',
    'menu.inline_imported_skins',
    'menu.inline_plaza_acc',
    'menu.inline_acc_clear',
    'menu.inline_acc_empty',
    'menu.inline_noncat_gear_note',
    'fishing.toast_naiwa_auto_1',
    'fishing.toast_naiwa_auto_crown',
  ];

  const nonCjkLocales = new Set(['en-US', 'ko-KR', 'es-ES', 'pt-BR', 'ru-RU', 'de-DE', 'ar-EG']);

  for (const loc of expectedLocales) {
    const catalog = flatByLocale[loc];
    assert.equal(
      Object.keys(catalog).length,
      referenceKeys.size,
      `${loc}.json key count mismatch (${Object.keys(catalog).length} vs ${referenceKeys.size})`,
    );
    for (const key of referenceKeys) {
      const val = catalog[key];
      assert.ok(typeof val === 'string' && val.trim().length > 0, `${loc}.json missing/empty key: ${key}`);
    }
    for (const key of requiredKeys) {
      const val = catalog[key];
      assert.ok(typeof val === 'string' && val.trim().length > 0, `${loc}.json missing required key: ${key}`);
      if (nonCjkLocales.has(loc)) {
        assert.equal(
          /[\u4e00-\u9fff]/.test(val),
          false,
          `${loc}.json has untranslated Han characters in ${key}: ${val}`,
        );
      }
    }
  }
});

test('Android KuroI18n.kt & KuroPrefs.kt: 9-locale skins_badge(8), sw_santa_hat_*, skin.naiwa & 5400s parity', () => {
  const i18nKt = fs.readFileSync(
    path.join(repoRoot, 'android/app/src/main/java/com/kurocat/pet/KuroI18n.kt'),
    'utf8',
  );
  const blocks = ['ZH_CN', 'ZH_TW', 'EN_US', 'JA_JP', 'KO_KR', 'ES_ES', 'PT_BR', 'RU_RU', 'DE_DE'];

  for (let i = 0; i < blocks.length; i++) {
    const name = blocks[i];
    const startRe = new RegExp(`private val ${name}\\s*=`);
    const startMatch = startRe.exec(i18nKt);
    assert.ok(startMatch, `Missing ${name} map in KuroI18n.kt`);
    const nextStart =
      i + 1 < blocks.length
        ? new RegExp(`private val ${blocks[i + 1]}\\s*=`).exec(i18nKt)?.index ?? i18nKt.length
        : i18nKt.indexOf('private val STRINGS');
    const slice = i18nKt.slice(startMatch.index, nextStart);

    const badgeMatch = slice.match(/"skins_badge"\s+to\s+"([^"]+)"/);
    assert.ok(badgeMatch && badgeMatch[1].includes('8'), `${name} skins_badge must mention 8`);
    assert.match(slice, /"sw_santa_hat_title"\s+to\s+"[^"]+"/, `${name} missing sw_santa_hat_title`);
    assert.match(slice, /"sw_santa_hat_desc"\s+to\s+"[^"]+"/, `${name} missing sw_santa_hat_desc`);
    assert.match(slice, /"skin\.naiwa"\s+to\s+"[^"]+"/, `${name} missing skin.naiwa`);
  }

  const prefsKt = fs.readFileSync(
    path.join(repoRoot, 'android/app/src/main/java/com/kurocat/pet/KuroPrefs.kt'),
    'utf8',
  );
  assert.match(prefsKt, /KNITTING_TARGET_SECONDS\s*=\s*5400\.0/);
  assert.match(prefsKt, /KuroSkinOption\("naiwa"/);
});

// =============================================================================
// 4. Static compatibility, phase-drift, dev-leftover & ProGuard checks
// =============================================================================

test('Static compatibility: zero Safari <15.4 / WebKitGTK 2.28 APIs in production modules', () => {
  const srcDir = path.join(repoRoot, 'src');
  const checkedFiles = [
    'knittingState.ts',
    'knitting3d.ts',
    'knitting2dSantaHat.ts',
    'wardrobeAccessories.ts',
    'wardrobeCodec.ts',
    'wardrobeMain.ts',
    'wardrobeParts2d.ts',
    'wardrobeParts3d.ts',
    'wardrobeThumbRenderer.ts',
    'wardrobeThumbSvgs.ts',
    'wardrobeTypes.ts',
    'menuInlineWardrobe.ts',
    'naiwaCharacter3d.ts',
    'naiwaDeskGlbDev.ts',
    'naiwaSkinConfig.ts',
    'glbCharacter3d.ts',
    'customCharacterTypes.ts',
    'plazaSeedPresets.ts',
    'androidEntry.ts',
    'menuMain.ts',
    'main.ts',
    'obsMain.ts',
    'fishingDesktop.ts',
    'fishingDesktop2d.ts',
  ];

  const bannedApis = [
    { name: 'Object.hasOwn', re: /\bObject\.hasOwn\s*\(/ },
    { name: '.at()', re: /(?<![A-Za-z0-9_$])\.at\s*\(/ },
    { name: '.findLast', re: /\.findLast(?:Index)?\s*\(/ },
    { name: 'structuredClone', re: /\bstructuredClone\s*\(/ },
    { name: 'toSorted/toReversed/toSpliced', re: /\.(?:toSorted|toReversed|toSpliced|with)\s*\(/ },
    { name: 'crypto.randomUUID', re: /\brandomUUID\s*\(/ },
    { name: 'ctx.roundRect', re: /(?<!this)\.roundRect\s*\(/ },
  ];

  const violations = [];
  for (const file of checkedFiles) {
    const full = path.join(srcDir, file);
    assert.ok(fs.existsSync(full), `Expected source file missing: ${file}`);
    const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const api of bannedApis) {
        if (api.re.test(line)) {
          violations.push(`${file}:${idx + 1} uses ${api.name}: ${line.trim()}`);
        }
      }
    });
  }
  assert.deepEqual(violations, [], `Safari <15.4 / WebKitGTK 2.28 incompatible APIs found:\n${violations.join('\n')}`);
});

test('Static hygiene: zero 127.0.0.1:5189 fetches, zero __kc_dev_ seeds, zero dynamic Math.sin(elapsed * var)', () => {
  const srcDir = path.join(repoRoot, 'src');
  const allTs = fs.readdirSync(srcDir).filter((f) => f.endsWith('.ts'));

  for (const file of allTs) {
    const text = fs.readFileSync(path.join(srcDir, file), 'utf8');
    assert.equal(/(?:127\.0\.0\.1|localhost):5189/.test(text), false, `${file} references 127.0.0.1:5189`);
    assert.equal(/__kc_dev_/.test(text), false, `${file} contains __kc_dev_ leftover`);
  }

  // Zero dynamic-frequency Math.sin(elapsed * dynamicVar) in animation engines & v5.2.0 modules
  const animFiles = [
    'knitting3d.ts',
    'knitting2dSantaHat.ts',
    'naiwaCharacter3d.ts',
    'naiwaDeskGlbDev.ts',
    'catEngine3d.ts',
    'catEngine.ts',
    'wardrobeAccessories.ts',
    'wardrobeParts2d.ts',
    'wardrobeParts3d.ts',
  ];
  const dynamicSinViolations = [];
  for (const file of animFiles) {
    const lines = fs.readFileSync(path.join(srcDir, file), 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
      const matches = line.match(/Math\.(?:sin|cos)\s*\(([^()]*|\([^()]*\))*\)/g);
      if (!matches) return;
      for (const call of matches) {
        const inner = call.replace(/^Math\.(?:sin|cos)\s*\(/, '').slice(0, -1);
        if (/\b(?:elapsed|this\.elapsed)\b/.test(inner) && /\*/.test(inner)) {
          const cleaned = inner.replace(/Math\.PI|TWO_PI/g, '3.14');
          if (/[a-zA-Z_$][a-zA-Z0-9_$.]*\s*\*\s*[a-zA-Z_$][a-zA-Z0-9_$.]*/.test(cleaned)) {
            dynamicSinViolations.push(`${file}:${idx + 1} -> ${trimmed}`);
          }
        }
      }
    });
  }
  assert.deepEqual(dynamicSinViolations, [], `Dynamic Math.sin(elapsed * var) detected:\n${dynamicSinViolations.join('\n')}`);
});

test('Android ProGuard rules preserve all @JavascriptInterface bridge methods', () => {
  const pro = fs.readFileSync(path.join(repoRoot, 'android/app/proguard-rules.pro'), 'utf8');
  assert.match(pro, /-keep\s+class\s+com\.kurocat\.pet\.\*\*\s*\{\s*\*\s*;\s*\}/);
  assert.match(pro, /-keepattributes\s+\*Annotation\*/);
  assert.match(pro, /@android\.webkit\.JavascriptInterface\s+<methods>;/);
});
