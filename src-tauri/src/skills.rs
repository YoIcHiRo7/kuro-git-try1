use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

pub const SUPPORTED_SKILL_API_VERSION: u32 = 2;
const MAX_SKILL_PACK_BYTES: usize = 2 * 1024 * 1024;
const MAX_SKILL_STORAGE_BYTES: usize = 512 * 1024;
const MAX_REMINDERS_PER_SKILL: usize = 8;

/// Multi-source skill registry & package mirrors:
/// 1. Official kurocat.org (Cloudflare edge cached)
/// 2. Tencent Cloud CNB China mainland mirror (`skills-mirror` branch on `cnb.cool/kurocat/KuroCat`)
/// 3. GitHub raw fallback (`qianyiai/KuroCat-Skills`)
const SKILL_MIRRORS: &[(&str, &str)] = &[
    ("kurocat.org", "https://kurocat.org/skills-cdn"),
    (
        "cnb.cool",
        "https://cnb.cool/kurocat/KuroCat/-/git/raw/skills-mirror/dist",
    ),
    (
        "github",
        "https://raw.githubusercontent.com/qianyiai/KuroCat-Skills/main/dist",
    ),
];

const ALLOWED_PERMISSIONS: &[&str] = &[
    "activity.daily_stats",
    "pet.snapshot",
    "pet.meta",
    "pet.memory",
    "pet.react",
    "storage.local",
    "image.export",
    "pet.reminder",
    "system.status",
    "file.local",
];

const ALLOWED_PET_REACTIONS: &[&str] = &[
    "happy",
    "cheer",
    "wave",
    "curious",
    "doze",
    "yawn",
    "stretch",
    "groom",
    "knead",
    "slow_blink",
    "chin_scratch",
    "tail_pat",
    "purr",
    "wake",
];

const ALLOWED_PET_SFX: &[&str] = &[
    "chime",
    "notice",
    "alert",
    "sneeze",
    "meow",
    "purr",
    "land",
    "click",
];

const SKILL_UPDATE_CACHE_TTL_SECS: u64 = 30 * 60;

static SKILLS_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static LAST_SKILL_UPDATE_CHECK: OnceLock<Mutex<Option<SkillUpdateCheckResult>>> = OnceLock::new();

fn skills_lock() -> &'static Mutex<()> {
    SKILLS_LOCK.get_or_init(|| Mutex::new(()))
}

fn update_cache_lock() -> &'static Mutex<Option<SkillUpdateCheckResult>> {
    LAST_SKILL_UPDATE_CHECK.get_or_init(|| Mutex::new(None))
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub fn skills_root_dir() -> PathBuf {
    crate::config::app_data_dir().join("skills")
}

fn installed_index_path() -> PathBuf {
    skills_root_dir().join("installed.json")
}

fn pack_file_path(skill_id: &str) -> PathBuf {
    skills_root_dir()
        .join("packs")
        .join(format!("{}.kcskill.json", sanitize_skill_id(skill_id)))
}

fn storage_file_path(skill_id: &str) -> PathBuf {
    skills_root_dir()
        .join("storage")
        .join(format!("{}.json", sanitize_skill_id(skill_id)))
}

pub fn sanitize_skill_id(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(64));
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch.to_ascii_lowercase());
            if out.len() >= 64 {
                break;
            }
        }
    }
    out
}

pub fn current_platform_name() -> &'static str {
    if cfg!(windows) {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

/// Accepts raw code (`KCS-DAILY-STATS`), lowercase (`kcs-daily-stats`),
/// wrapped text (`「KCS-DAILY-STATS」`), or a skills URL (`https://kurocat.org/skills/?code=KCS-DAILY-STATS`).
pub fn normalize_skill_code(raw: &str) -> Result<String, String> {
    let trimmed = raw
        .trim()
        .trim_matches(|c: char| matches!(c, '`' | '"' | '\'' | '「' | '」' | '【' | '】' | ' ' | '\t' | '\n' | '\r'));

    // Extract `?code=...` or `#KCS-...` from pasted URLs
    let candidate = if let Some(pos) = trimmed.to_ascii_uppercase().find("KCS-") {
        let slice = &trimmed[pos..];
        let end = slice
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'))
            .unwrap_or(slice.len());
        &slice[..end]
    } else {
        trimmed
    };

    let upper = candidate.to_ascii_uppercase();
    if !upper.starts_with("KCS-") || upper.len() < 7 || upper.len() > 40 {
        return Err("无效的技能码，请粘贴以 KCS- 开头的技能码（例如 KCS-DAILY-STATS）".to_string());
    }
    if !upper
        .chars()
        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '-' || c == '_')
    {
        return Err("技能码包含非法字符，请检查后重试".to_string());
    }
    Ok(upper)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillWindowSpec {
    #[serde(default = "default_win_w")]
    pub width: f64,
    #[serde(default = "default_win_h")]
    pub height: f64,
    #[serde(default = "default_true")]
    pub resizable: bool,
    #[serde(default = "default_min_w")]
    pub min_width: f64,
    #[serde(default = "default_min_h")]
    pub min_height: f64,
}

fn default_win_w() -> f64 {
    500.0
}
fn default_win_h() -> f64 {
    790.0
}
fn default_min_w() -> f64 {
    420.0
}
fn default_min_h() -> f64 {
    580.0
}
fn default_true() -> bool {
    true
}

impl Default for SkillWindowSpec {
    fn default() -> Self {
        Self {
            width: default_win_w(),
            height: default_win_h(),
            resizable: true,
            min_width: default_min_w(),
            min_height: default_min_h(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillRegistryEntry {
    pub id: String,
    pub code: String,
    pub version: String,
    #[serde(default = "default_api_v1")]
    pub api_version: u32,
    #[serde(default = "default_min_client")]
    pub min_client_version: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub license: String,
    #[serde(default)]
    pub official: bool,
    #[serde(default)]
    pub platforms: Vec<String>,
    #[serde(default)]
    pub permissions: Vec<String>,
    #[serde(default = "default_true")]
    pub offline_only: bool,
    #[serde(default)]
    pub name: BTreeMap<String, String>,
    #[serde(default)]
    pub tagline: BTreeMap<String, String>,
    #[serde(default)]
    pub privacy_note: BTreeMap<String, String>,
    #[serde(default)]
    pub source_url: String,
    pub pack_file: String,
    pub pack_sha256: String,
    #[serde(default)]
    pub pack_bytes: usize,
    #[serde(default)]
    pub icon_svg: String,
    #[serde(default)]
    pub window: SkillWindowSpec,
    #[serde(default, deserialize_with = "deserialize_localized_or_string")]
    pub changelog: BTreeMap<String, String>,
}

fn deserialize_localized_or_string<'de, D>(
    deserializer: D,
) -> Result<BTreeMap<String, String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let val = Option::<serde_json::Value>::deserialize(deserializer)?;
    let mut out = BTreeMap::new();
    match val {
        Some(serde_json::Value::String(s)) => {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                out.insert("zh-CN".to_string(), trimmed.to_string());
                out.insert("en-US".to_string(), trimmed.to_string());
            }
        }
        Some(serde_json::Value::Object(map)) => {
            for (k, v) in map {
                if let Some(s) = v.as_str() {
                    let trimmed = s.trim();
                    if !trimmed.is_empty() {
                        out.insert(k, trimmed.to_string());
                    }
                }
            }
        }
        _ => {}
    }
    Ok(out)
}

fn default_api_v1() -> u32 {
    1
}
fn default_min_client() -> String {
    "5.2.3".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SkillRegistryDoc {
    schema_version: u32,
    #[serde(default)]
    skills: Vec<SkillRegistryEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillPackage {
    pub schema_version: u32,
    pub id: String,
    pub code: String,
    pub version: String,
    pub api_version: u32,
    pub min_client_version: String,
    pub manifest: serde_json::Value,
    pub bundle_html: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledSkillMeta {
    pub id: String,
    pub code: String,
    pub version: String,
    pub api_version: u32,
    pub min_client_version: String,
    pub author: String,
    pub official: bool,
    pub enabled: bool,
    pub permissions: Vec<String>,
    pub name: BTreeMap<String, String>,
    pub tagline: BTreeMap<String, String>,
    pub source_url: String,
    pub icon_svg: String,
    pub pack_sha256: String,
    pub installed_source: String,
    pub installed_at: u64,
    #[serde(default)]
    pub window: SkillWindowSpec,
}

pub const BUILTIN_CAT_PIANO_ID: &str = "cat-piano";
pub const BUILTIN_CAT_PIANO_CODE: &str = "KCS-CAT-PIANO";
const BUILTIN_DEFAULT_SKILL_IDS: &[&str] = &[BUILTIN_CAT_PIANO_ID];

const BUILTIN_CAT_PIANO_ICON_SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5" fill="rgba(245,206,128,0.18)"/><path d="M7.5 4v9.5M12 4v9.5M16.5 4v9.5"/><rect x="6.1" y="4" width="2.8" height="8.2" rx="0.7" fill="currentColor" stroke="none"/><rect x="10.6" y="4" width="2.8" height="8.2" rx="0.7" fill="currentColor" stroke="none"/><rect x="15.1" y="4" width="2.8" height="8.2" rx="0.7" fill="currentColor" stroke="none"/><path d="M9.7 13.5V20M14.3 13.5V20"/></svg>"#;

const BUILTIN_CAT_PIANO_HTML: &str = r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0" />
<title>KuroCat · 猫猫钢琴厅</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: 'PingFang SC', 'Microsoft YaHei', -apple-system, sans-serif;
    background: radial-gradient(circle at 20% 0%, #241b13 0%, #100e14 62%, #09090d 100%);
    color: #f6efe2;
    min-height: 100vh;
    padding: 18px;
  }
  .card { max-width: 440px; margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
  .head {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    padding: 14px 16px; border-radius: 16px;
    background: rgba(255, 240, 212, 0.06);
    border: 1px solid rgba(245, 206, 128, 0.28);
  }
  .pill {
    display: inline-block; font-size: 11px; font-weight: 700; color: #f5d388;
    background: rgba(245, 206, 128, 0.14); border: 1px solid rgba(245, 206, 128, 0.32);
    padding: 2px 9px; border-radius: 999px; margin-bottom: 6px;
  }
  h1 { font-size: 18px; font-weight: 800; letter-spacing: 0.4px; }
  .sub { font-size: 12px; color: rgba(246, 239, 226, 0.72); margin-top: 4px; line-height: 1.45; }
  .avatar {
    width: 66px; height: 66px; flex-shrink: 0; border-radius: 14px;
    background: rgba(12, 12, 18, 0.7); border: 1px solid rgba(245, 206, 128, 0.26);
    display: flex; align-items: center; justify-content: center; overflow: hidden; font-size: 28px;
  }
  .avatar img { width: 100%; height: 100%; object-fit: contain; }
  .box {
    padding: 13px 15px; border-radius: 14px;
    background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.08);
    display: flex; flex-direction: column; gap: 9px;
  }
  .box h2 { font-size: 13px; color: #f5d388; font-weight: 800; letter-spacing: 0.5px; }
  .row { font-size: 12.5px; line-height: 1.55; color: rgba(246, 239, 226, 0.88); }
  .row b { color: #fff6e4; }
  .tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
  .tag {
    font-size: 11px; padding: 3px 9px; border-radius: 999px;
    background: rgba(245, 206, 128, 0.12); color: #f8e3b0;
    border: 1px solid rgba(245, 206, 128, 0.22);
  }
  .foot { font-size: 11px; color: rgba(246, 239, 226, 0.52); text-align: center; padding-top: 4px; }
</style>
</head>
<body>
<main class="card">
  <header class="head">
    <div>
      <span class="pill">KCS-CAT-PIANO · 内置默认技能</span>
      <h1 id="t-title">猫猫钢琴厅</h1>
      <p id="t-sub" class="sub">在右键「互动」→「✨ 互动技能」里点击「猫猫钢琴厅」，即可在桌面展开 3D 音乐厅三角钢琴。</p>
    </div>
    <div class="avatar">
      <img id="cat-snap" alt="KuroCat" hidden />
      <span id="cat-fb">🎹</span>
    </div>
  </header>
  <section class="box">
    <h2>四种演奏玩法</h2>
    <div class="row"><b>⌨️ 打字成曲：</b>日常在任意软件敲键盘，每次按键都会按乐谱顺畅弹出下一个和弦与旋律，停手后小猫自动衔接不冷场。</div>
    <div class="row"><b>🎵 自动联弹：</b>小猫穿上燕尾服自动完整弹奏整首曲目，你的打字会化成高音区和声与它四手联弹。</div>
    <div class="row"><b>🎮 桌面音游：</b>内置 2K 蓝金卷轴 / 4K / 6K 星河瀑布与 DFJK / QWER / WASD 键位，带零延迟护航不断曲。</div>
    <div class="row"><b>🎹 自由弹奏：</b>直接点击 3D 琴键滑奏，或用键盘自由即兴创作；支持导入本地 .mid / .json 乐谱。</div>
  </section>
  <section class="box">
    <h2>舞台与曲库特性</h2>
    <div class="tags">
      <span class="tag">Yamaha C5 真实采样</span>
      <span class="tag">70+ 内置名曲与热曲</span>
      <span class="tag">全猫咪 + 奶娃 3D 兼容</span>
      <span class="tag">3 视角 + 4 礼服 + 双琴漆</span>
      <span class="tag">本地 MIDI 导入</span>
      <span class="tag">100% 离线隐私安全</span>
    </div>
  </section>
  <div class="foot">输密码自动静音保护隐私 · Esc 一键退出钢琴厅</div>
</main>
<script>
(async function () {
  try {
    if (!window.KuroSkill) return;
    await window.KuroSkill.ready();
    var snap = await window.KuroSkill.pet.captureSnapshot({ pose: 'current' });
    if (snap && snap.dataUrl) {
      var img = document.getElementById('cat-snap');
      var fb = document.getElementById('cat-fb');
      img.src = snap.dataUrl;
      img.hidden = false;
      if (fb) fb.style.display = 'none';
    }
  } catch (e) {}
})();
</script>
</body>
</html>"#;

fn build_builtin_cat_piano_meta() -> InstalledSkillMeta {
    let mut name = BTreeMap::new();
    name.insert("zh-CN".to_string(), "猫猫钢琴厅".to_string());
    name.insert("zh-TW".to_string(), "貓貓鋼琴廳".to_string());
    name.insert("en-US".to_string(), "Cat Concert Piano".to_string());
    name.insert("ja-JP".to_string(), "ねこコンサートピアノ".to_string());
    name.insert("ko-KR".to_string(), "고양이 콘서트 피아노".to_string());
    name.insert("es-ES".to_string(), "Piano de Concierto".to_string());
    name.insert("pt-BR".to_string(), "Piano de Concerto".to_string());
    name.insert("ru-RU".to_string(), "Кото-Рояль".to_string());
    name.insert("de-DE".to_string(), "Katzen-Konzertflügel".to_string());
    name.insert("ar-EG".to_string(), "بيانو حفلات القطط".to_string());

    let mut tagline = BTreeMap::new();
    tagline.insert(
        "zh-CN".to_string(),
        "3D 透明三角钢琴舞台：打字成曲、自动联弹、桌面音游、70+ 曲库与 MIDI 导入（支持猫咪与奶娃）".to_string(),
    );
    tagline.insert(
        "zh-TW".to_string(),
        "3D 透明三角鋼琴舞台：打字成曲、自動聯彈、桌面音遊、70+ 曲庫與 MIDI 匯入".to_string(),
    );
    tagline.insert(
        "en-US".to_string(),
        "3D desktop concert grand: type-to-play, auto duet, 2K/4K/6K rhythm game, 70+ pieces & MIDI import".to_string(),
    );
    tagline.insert(
        "ja-JP".to_string(),
        "3D透過グランドピアノ：タイピング演奏・自動連弾・リズムゲーム・70曲以上＆MIDI対応".to_string(),
    );
    tagline.insert(
        "ko-KR".to_string(),
        "3D 투명 그랜드 피아노: 타이핑 연주·자동 듀엣·리듬게임·70곡+ & MIDI 불러오기".to_string(),
    );
    tagline.insert(
        "es-ES".to_string(),
        "Piano de cola 3D en escritorio: toca al escribir, dúo automático, juego rítmico y MIDI".to_string(),
    );
    tagline.insert(
        "pt-BR".to_string(),
        "Piano de cauda 3D no desktop: toque digitando, dueto automático, ritmo e importação MIDI".to_string(),
    );
    tagline.insert(
        "ru-RU".to_string(),
        "3D-рояль на рабочем столе: музыка от печати, авто-дуэт, ритм-игра и импорт MIDI".to_string(),
    );
    tagline.insert(
        "de-DE".to_string(),
        "3D-Konzertflügel auf dem Desktop: Tippen-als-Musik, Auto-Duett, Rhythmusspiel & MIDI".to_string(),
    );
    tagline.insert(
        "ar-EG".to_string(),
        "بيانو حفلات ثلاثي الأبعاد على سطح المكتب: اعزف بالكتابة، وعزف ثنائي تلقائي، ولعبة إيقاع، وأكثر من 70 مقطوعة، واستيراد MIDI".to_string(),
    );

    InstalledSkillMeta {
        id: BUILTIN_CAT_PIANO_ID.to_string(),
        code: BUILTIN_CAT_PIANO_CODE.to_string(),
        version: "1.0.0".to_string(),
        api_version: 1,
        min_client_version: "5.2.4".to_string(),
        author: "谦一".to_string(),
        official: true,
        enabled: true,
        permissions: vec![
            "pet.meta".to_string(),
            "pet.snapshot".to_string(),
            "storage.local".to_string(),
        ],
        name,
        tagline,
        source_url: "https://github.com/qianyiai/KuroCat".to_string(),
        icon_svg: BUILTIN_CAT_PIANO_ICON_SVG.to_string(),
        pack_sha256: crate::updater::sha256_hex(BUILTIN_CAT_PIANO_HTML.as_bytes()),
        installed_source: "builtin".to_string(),
        installed_at: now_unix_secs(),
        window: SkillWindowSpec {
            width: 460.0,
            height: 620.0,
            resizable: true,
            min_width: 380.0,
            min_height: 500.0,
        },
    }
}

fn build_builtin_cat_piano_package() -> SkillPackage {
    let meta = build_builtin_cat_piano_meta();
    SkillPackage {
        schema_version: 1,
        id: meta.id.clone(),
        code: meta.code.clone(),
        version: meta.version.clone(),
        api_version: meta.api_version,
        min_client_version: meta.min_client_version.clone(),
        manifest: serde_json::json!({
            "id": meta.id,
            "code": meta.code,
            "name": meta.name,
            "permissions": meta.permissions,
            "sourceUrl": meta.source_url,
        }),
        bundle_html: BUILTIN_CAT_PIANO_HTML.to_string(),
    }
}

fn ensure_default_builtins_unlocked(idx: &mut InstalledIndex) -> bool {
    let mut changed = false;
    // Permanent default built-in skill (`cat-piano`): always installed & enabled, never removable.
    if idx.dismissed_builtins.iter().any(|id| id == BUILTIN_CAT_PIANO_ID) {
        idx.dismissed_builtins.retain(|id| id != BUILTIN_CAT_PIANO_ID);
        changed = true;
    }
    if let Some(existing) = idx.skills.iter_mut().find(|s| s.id == BUILTIN_CAT_PIANO_ID) {
        if !existing.enabled {
            existing.enabled = true;
            changed = true;
        }
    } else {
        idx.skills.insert(0, build_builtin_cat_piano_meta());
        changed = true;
    }
    changed
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct InstalledIndex {
    #[serde(default = "default_api_v1")]
    schema_version: u32,
    #[serde(default)]
    skills: Vec<InstalledSkillMeta>,
    #[serde(default)]
    dismissed_builtins: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInstallResult {
    pub skill: InstalledSkillMeta,
    pub updated: bool,
    pub mirror_used: String,
    pub installed: Vec<InstalledSkillMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillUpdateItem {
    pub id: String,
    pub code: String,
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub compatible: bool,
    pub min_client_version: String,
    pub api_version: u32,
    pub incompat_reason: Option<String>,
    pub changelog: BTreeMap<String, String>,
    pub pack_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillUpdateCheckResult {
    pub checked_at: u64,
    pub mirror_used: String,
    pub updates: Vec<SkillUpdateItem>,
    pub available_count: usize,
    pub compatible_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillBatchUpdateFailure {
    pub id: String,
    pub code: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillBatchUpdateResult {
    pub updated_ids: Vec<String>,
    pub failed: Vec<SkillBatchUpdateFailure>,
    pub mirror_used: String,
    pub installed: Vec<InstalledSkillMeta>,
    pub remaining: SkillUpdateCheckResult,
}

fn write_file_atomic(path: &PathBuf, bytes: &[u8]) -> Result<(), String> {
    crate::config::write_file_safely(path, bytes).map_err(|e| format!("写入技能文件失败: {e}"))
}

fn load_installed_index_unlocked() -> InstalledIndex {
    let path = installed_index_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return InstalledIndex::default();
    };
    serde_json::from_str::<InstalledIndex>(&raw).unwrap_or_default()
}

fn save_installed_index_unlocked(idx: &InstalledIndex) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(idx).map_err(|e| format!("序列化技能列表失败: {e}"))?;
    write_file_atomic(&installed_index_path(), &bytes)
}

fn has_enabled_activity_skill(idx: &InstalledIndex) -> bool {
    idx.skills.iter().any(|s| {
        s.enabled
            && s.permissions.iter().any(|p| {
                matches!(
                    p.as_str(),
                    "activity.daily_stats" | "pet.reminder" | "system.status"
                )
            })
    })
}

pub fn sync_activity_tracking_flag() {
    let enabled = {
        let _guard = skills_lock().lock();
        let idx = load_installed_index_unlocked();
        has_enabled_activity_skill(&idx) || crate::companion_memory::wants_activity_tracking()
    };
    crate::activity_stats::set_tracking_enabled(enabled);
}

pub fn list_installed_skills() -> Vec<InstalledSkillMeta> {
    let _guard = skills_lock().lock();
    let mut idx = load_installed_index_unlocked();
    if ensure_default_builtins_unlocked(&mut idx) {
        let _ = save_installed_index_unlocked(&idx);
    }
    idx.skills
}

pub fn get_installed_skill(skill_id: &str) -> Option<InstalledSkillMeta> {
    let clean = sanitize_skill_id(skill_id);
    let _guard = skills_lock().lock();
    let mut idx = load_installed_index_unlocked();
    if ensure_default_builtins_unlocked(&mut idx) {
        let _ = save_installed_index_unlocked(&idx);
    }
    idx.skills.into_iter().find(|s| s.id == clean)
}

pub fn has_enabled_reminder_skill() -> Option<InstalledSkillMeta> {
    let _guard = skills_lock().lock();
    load_installed_index_unlocked().skills.into_iter().find(|s| {
        s.enabled
            && s.permissions.iter().any(|p| p == "pet.reminder")
            && s.permissions.iter().any(|p| p == "activity.daily_stats")
    })
}

fn validate_entry_compatibility(
    entry: &SkillRegistryEntry,
    current_client_ver: &str,
) -> Result<(), String> {
    if entry.api_version > SUPPORTED_SKILL_API_VERSION {
        return Err(format!(
            "该技能需要新版技能引擎（API v{}），请先更新 KuroCat 至 v{} 及以上版本",
            entry.api_version, entry.min_client_version
        ));
    }
    if crate::updater::parse_semver(current_client_ver)
        < crate::updater::parse_semver(&entry.min_client_version)
    {
        return Err(format!(
            "该技能需要 KuroCat v{} 及以上版本（当前 v{}），请先检查更新",
            entry.min_client_version, current_client_ver
        ));
    }
    let plat = current_platform_name();
    if !entry.platforms.is_empty() && !entry.platforms.iter().any(|p| p.eq_ignore_ascii_case(plat)) {
        return Err(format!("该技能暂不支持当前操作系统 ({})", plat));
    }
    for perm in &entry.permissions {
        if !ALLOWED_PERMISSIONS.contains(&perm.as_str()) {
            return Err(format!("技能声明了不受支持的权限: {}", perm));
        }
    }
    let clean_pack = entry.pack_file.trim();
    if clean_pack.is_empty()
        || clean_pack.contains("..")
        || clean_pack.starts_with('/')
        || clean_pack.contains('\\')
    {
        return Err("技能包路径不合法".to_string());
    }
    let sha = entry.pack_sha256.trim().to_ascii_lowercase();
    if sha.len() != 64 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("技能清单缺少有效的 SHA-256 校验值".to_string());
    }
    Ok(())
}

fn verify_and_parse_pack(
    raw_pack: &str,
    entry: &SkillRegistryEntry,
) -> Result<SkillPackage, String> {
    if raw_pack.len() > MAX_SKILL_PACK_BYTES {
        return Err("技能包超过 2 MB 安全体积限制".to_string());
    }
    let actual_sha = crate::updater::sha256_hex(raw_pack.as_bytes());
    let expected_sha = entry.pack_sha256.trim().to_ascii_lowercase();
    if actual_sha != expected_sha {
        return Err(format!(
            "技能包完整性校验失败（SHA-256 不匹配：期望 {}…，实际 {}…）",
            &expected_sha[..12],
            &actual_sha[..12]
        ));
    }
    let pkg: SkillPackage =
        serde_json::from_str(raw_pack).map_err(|e| format!("技能包 JSON 解析失败: {e}"))?;
    if pkg.schema_version != 1 {
        return Err("不支持的技能包格式版本".to_string());
    }
    if pkg.id != entry.id || !pkg.code.eq_ignore_ascii_case(&entry.code) {
        return Err("技能包内部 ID/技能码与清单不一致".to_string());
    }
    if pkg.bundle_html.trim().is_empty() {
        return Err("技能包内容为空".to_string());
    }
    Ok(pkg)
}

fn fetch_registry_with_fallback() -> Result<(SkillRegistryDoc, usize, String), String> {
    let mut errs = Vec::new();
    for (idx, (label, base)) in SKILL_MIRRORS.iter().enumerate() {
        let url = format!("{}/registry.json", base.trim_end_matches('/'));
        match crate::updater::fetch_text_from_url(&url, 3_500, 6_000) {
            Ok(text) => match serde_json::from_str::<SkillRegistryDoc>(&text) {
                Ok(doc) if doc.schema_version == 1 => {
                    return Ok((doc, idx, (*label).to_string()));
                }
                Ok(_) => errs.push(format!("{}: 索引版本不兼容", label)),
                Err(e) => errs.push(format!("{}: 索引解析失败({})", label, e)),
            },
            Err(e) => errs.push(format!("{}: {}", label, e)),
        }
    }
    Err(format!(
        "无法连接技能仓库（已尝试官方与腾讯云 CNB 兜底：{}）",
        errs.join("；")
    ))
}

fn fetch_pack_with_fallback(
    preferred_mirror_idx: usize,
    entry: &SkillRegistryEntry,
) -> Result<(String, String), String> {
    let mut order: Vec<usize> = Vec::with_capacity(SKILL_MIRRORS.len());
    if preferred_mirror_idx < SKILL_MIRRORS.len() {
        order.push(preferred_mirror_idx);
    }
    for i in 0..SKILL_MIRRORS.len() {
        if !order.contains(&i) {
            order.push(i);
        }
    }

    let mut errs = Vec::new();
    for idx in order {
        let (label, base) = SKILL_MIRRORS[idx];
        let url = format!(
            "{}/{}",
            base.trim_end_matches('/'),
            entry.pack_file.trim_start_matches('/')
        );
        match crate::updater::fetch_text_from_url(&url, 4_000, 10_000) {
            Ok(raw) => match verify_and_parse_pack(&raw, entry) {
                Ok(_) => return Ok((raw, (*label).to_string())),
                Err(e) => errs.push(format!("{}: {}", label, e)),
            },
            Err(e) => errs.push(format!("{}: {}", label, e)),
        }
    }
    Err(format!(
        "下载技能包失败（已尝试官方与 CNB 兜底：{}）",
        errs.join("；")
    ))
}

fn is_updatable_installed_skill(skill: &InstalledSkillMeta) -> bool {
    skill.installed_source != "builtin"
        && !BUILTIN_DEFAULT_SKILL_IDS.contains(&skill.id.as_str())
}

fn compute_skill_updates_from_registry(
    installed: &[InstalledSkillMeta],
    registry: &SkillRegistryDoc,
    current_client_ver: &str,
    checked_at: u64,
    mirror_used: &str,
) -> SkillUpdateCheckResult {
    let mut updates = Vec::new();
    for skill in installed {
        if !is_updatable_installed_skill(skill) {
            continue;
        }
        let Some(entry) = registry
            .skills
            .iter()
            .find(|e| e.id == skill.id || e.code.eq_ignore_ascii_case(&skill.code))
        else {
            continue;
        };
        let remote_ver = crate::updater::parse_semver(&entry.version);
        let local_ver = crate::updater::parse_semver(&skill.version);
        if remote_ver <= local_ver {
            continue;
        }
        let (compatible, incompat_reason) =
            match validate_entry_compatibility(entry, current_client_ver) {
                Ok(()) => (true, None),
                Err(reason) => (false, Some(reason)),
            };
        updates.push(SkillUpdateItem {
            id: skill.id.clone(),
            code: entry.code.to_ascii_uppercase(),
            current_version: skill.version.clone(),
            latest_version: entry.version.clone(),
            has_update: true,
            compatible,
            min_client_version: entry.min_client_version.clone(),
            api_version: entry.api_version,
            incompat_reason,
            changelog: entry.changelog.clone(),
            pack_bytes: entry.pack_bytes,
        });
    }
    let available_count = updates.len();
    let compatible_count = updates.iter().filter(|u| u.compatible).count();
    SkillUpdateCheckResult {
        checked_at,
        mirror_used: mirror_used.to_string(),
        updates,
        available_count,
        compatible_count,
    }
}

fn prune_update_result_against_installed(
    mut res: SkillUpdateCheckResult,
    installed: &[InstalledSkillMeta],
) -> SkillUpdateCheckResult {
    res.updates.retain(|item| {
        installed.iter().any(|s| {
            is_updatable_installed_skill(s)
                && s.id == item.id
                && crate::updater::parse_semver(&item.latest_version)
                    > crate::updater::parse_semver(&s.version)
        })
    });
    res.available_count = res.updates.len();
    res.compatible_count = res.updates.iter().filter(|u| u.compatible).count();
    res
}

fn store_cached_skill_updates(res: &SkillUpdateCheckResult) {
    if let Ok(mut guard) = update_cache_lock().lock() {
        *guard = Some(res.clone());
    }
}

fn prune_cached_skill_updates_with(installed: &[InstalledSkillMeta]) -> Option<SkillUpdateCheckResult> {
    let mut guard = update_cache_lock().lock().ok()?;
    let existing = guard.take()?;
    let pruned = prune_update_result_against_installed(existing, installed);
    *guard = Some(pruned.clone());
    Some(pruned)
}

pub fn get_cached_skill_updates() -> Option<SkillUpdateCheckResult> {
    let installed = list_installed_skills();
    prune_cached_skill_updates_with(&installed)
}

pub fn has_updatable_installed_skills() -> bool {
    list_installed_skills()
        .iter()
        .any(is_updatable_installed_skill)
}

pub fn check_skill_updates(force: bool) -> Result<SkillUpdateCheckResult, String> {
    let installed = list_installed_skills();
    let now = now_unix_secs();
    if !installed.iter().any(is_updatable_installed_skill) {
        let empty = SkillUpdateCheckResult {
            checked_at: now,
            mirror_used: "none".to_string(),
            updates: Vec::new(),
            available_count: 0,
            compatible_count: 0,
        };
        store_cached_skill_updates(&empty);
        return Ok(empty);
    }

    if !force {
        if let Some(cached) = prune_cached_skill_updates_with(&installed) {
            if cached.checked_at > 0
                && now.saturating_sub(cached.checked_at) < SKILL_UPDATE_CACHE_TTL_SECS
                && cached.mirror_used != "none"
            {
                return Ok(cached);
            }
        }
    }

    let (registry, _winner_idx, reg_mirror) = fetch_registry_with_fallback()?;
    let result = compute_skill_updates_from_registry(
        &installed,
        &registry,
        crate::updater::CURRENT_VERSION,
        now,
        &reg_mirror,
    );
    store_cached_skill_updates(&result);
    Ok(result)
}

fn commit_verified_skill_pack(
    entry: &SkillRegistryEntry,
    raw_pack: &str,
    mirror_used: &str,
) -> Result<(InstalledSkillMeta, bool, Vec<InstalledSkillMeta>), String> {
    let clean_id = sanitize_skill_id(&entry.id);
    if clean_id.is_empty() {
        return Err("技能 ID 无效".to_string());
    }

    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    write_file_atomic(&pack_file_path(&clean_id), raw_pack.as_bytes())?;

    let mut idx = load_installed_index_unlocked();
    let existing_pos = idx.skills.iter().position(|s| s.id == clean_id);
    let prev_enabled = existing_pos.map(|p| idx.skills[p].enabled).unwrap_or(true);
    let updated = existing_pos.is_some();

    let meta = InstalledSkillMeta {
        id: clean_id.clone(),
        code: entry.code.to_ascii_uppercase(),
        version: entry.version.clone(),
        api_version: entry.api_version,
        min_client_version: entry.min_client_version.clone(),
        author: entry.author.clone(),
        official: entry.official,
        enabled: prev_enabled,
        permissions: entry.permissions.clone(),
        name: entry.name.clone(),
        tagline: entry.tagline.clone(),
        source_url: entry.source_url.clone(),
        icon_svg: entry.icon_svg.clone(),
        pack_sha256: entry.pack_sha256.to_ascii_lowercase(),
        installed_source: mirror_used.to_string(),
        installed_at: now_unix_secs(),
        window: entry.window.clone(),
    };

    if let Some(pos) = existing_pos {
        idx.skills[pos] = meta.clone();
    } else {
        idx.skills.push(meta.clone());
    }
    save_installed_index_unlocked(&idx)?;
    let tracking =
        has_enabled_activity_skill(&idx) || crate::companion_memory::wants_activity_tracking();
    crate::activity_stats::set_tracking_enabled(tracking);
    Ok((meta, updated, idx.skills))
}

pub fn install_skill_by_code(raw_code: &str) -> Result<SkillInstallResult, String> {
    let code = normalize_skill_code(raw_code)?;
    if code == BUILTIN_CAT_PIANO_CODE {
        let _guard = skills_lock()
            .lock()
            .map_err(|_| "Skills lock poisoned".to_string())?;
        let mut idx = load_installed_index_unlocked();
        idx.dismissed_builtins.retain(|id| id != BUILTIN_CAT_PIANO_ID);
        let existing_pos = idx.skills.iter().position(|s| s.id == BUILTIN_CAT_PIANO_ID);
        let updated = existing_pos.is_some();
        let meta = build_builtin_cat_piano_meta();
        if let Some(pos) = existing_pos {
            idx.skills[pos] = meta.clone();
        } else {
            idx.skills.insert(0, meta.clone());
        }
        save_installed_index_unlocked(&idx)?;
        return Ok(SkillInstallResult {
            skill: meta,
            updated,
            mirror_used: "builtin".to_string(),
            installed: idx.skills,
        });
    }
    let (registry, winner_idx, _reg_mirror) = fetch_registry_with_fallback()?;
    let entry = registry
        .skills
        .iter()
        .find(|s| s.code.eq_ignore_ascii_case(&code))
        .ok_or_else(|| format!("未找到技能码 {}，请确认已复制完整官方技能码", code))?;

    validate_entry_compatibility(entry, crate::updater::CURRENT_VERSION)?;
    let (raw_pack, mirror_used) = fetch_pack_with_fallback(winner_idx, entry)?;
    let (meta, updated, installed) = commit_verified_skill_pack(entry, &raw_pack, &mirror_used)?;
    let _ = prune_cached_skill_updates_with(&installed);

    #[cfg(not(test))]
    {
        let ping_id = meta.id.clone();
        let ping_code = meta.code.clone();
        let _ = std::thread::Builder::new()
            .name("kuro-skill-dl-ping".to_string())
            .spawn(move || {
                let body = serde_json::json!({
                    "targetType": "skill",
                    "id": ping_id,
                    "shortCode": ping_code,
                })
                .to_string();
                crate::updater::post_json_fire_and_forget(
                    "https://kurocat.org/api/v1/adopts",
                    &body,
                );
            });
    }

    Ok(SkillInstallResult {
        skill: meta,
        updated,
        mirror_used,
        installed,
    })
}

pub fn update_skill_by_id(skill_id: &str) -> Result<SkillInstallResult, String> {
    let clean_id = sanitize_skill_id(skill_id);
    if clean_id.is_empty() || BUILTIN_DEFAULT_SKILL_IDS.contains(&clean_id.as_str()) {
        return Err("内置默认技能随主程序一起更新".to_string());
    }
    let current = get_installed_skill(&clean_id).ok_or_else(|| "技能未安装".to_string())?;
    if !is_updatable_installed_skill(&current) {
        return Err("内置默认技能随主程序一起更新".to_string());
    }

    let (registry, winner_idx, reg_mirror) = fetch_registry_with_fallback()?;
    let entry = registry
        .skills
        .iter()
        .find(|e| e.id == current.id || e.code.eq_ignore_ascii_case(&current.code))
        .ok_or_else(|| format!("技能仓库中未找到 {}", current.code))?;

    validate_entry_compatibility(entry, crate::updater::CURRENT_VERSION)?;
    let (raw_pack, mirror_used) = fetch_pack_with_fallback(winner_idx, entry)?;
    let (meta, updated, installed) = commit_verified_skill_pack(entry, &raw_pack, &mirror_used)?;

    let refreshed = compute_skill_updates_from_registry(
        &installed,
        &registry,
        crate::updater::CURRENT_VERSION,
        now_unix_secs(),
        &reg_mirror,
    );
    store_cached_skill_updates(&refreshed);

    Ok(SkillInstallResult {
        skill: meta,
        updated,
        mirror_used,
        installed,
    })
}

pub fn update_all_compatible_skills() -> Result<SkillBatchUpdateResult, String> {
    let installed_before = list_installed_skills();
    let (registry, winner_idx, reg_mirror) = fetch_registry_with_fallback()?;
    let check = compute_skill_updates_from_registry(
        &installed_before,
        &registry,
        crate::updater::CURRENT_VERSION,
        now_unix_secs(),
        &reg_mirror,
    );

    let mut updated_ids = Vec::new();
    let mut failed = Vec::new();
    let mut last_mirror = reg_mirror.clone();
    let mut latest_installed = installed_before;

    for item in check.updates.iter().filter(|u| u.compatible) {
        let Some(entry) = registry
            .skills
            .iter()
            .find(|e| e.id == item.id || e.code.eq_ignore_ascii_case(&item.code))
        else {
            continue;
        };
        match fetch_pack_with_fallback(winner_idx, entry)
            .and_then(|(raw, mirror)| {
                commit_verified_skill_pack(entry, &raw, &mirror)
                    .map(|(_meta, _upd, installed)| (mirror, installed))
            }) {
            Ok((mirror, installed)) => {
                updated_ids.push(item.id.clone());
                last_mirror = mirror;
                latest_installed = installed;
            }
            Err(err) => {
                failed.push(SkillBatchUpdateFailure {
                    id: item.id.clone(),
                    code: item.code.clone(),
                    error: err,
                });
            }
        }
    }

    let remaining = compute_skill_updates_from_registry(
        &latest_installed,
        &registry,
        crate::updater::CURRENT_VERSION,
        now_unix_secs(),
        &reg_mirror,
    );
    store_cached_skill_updates(&remaining);

    Ok(SkillBatchUpdateResult {
        updated_ids,
        failed,
        mirror_used: last_mirror,
        installed: latest_installed,
        remaining,
    })
}

pub fn set_skill_enabled(skill_id: &str, enabled: bool) -> Result<Vec<InstalledSkillMeta>, String> {
    let clean = sanitize_skill_id(skill_id);
    if BUILTIN_DEFAULT_SKILL_IDS.contains(&clean.as_str()) && !enabled {
        return Err("内置默认技能不支持停用".to_string());
    }
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let mut idx = load_installed_index_unlocked();
    let Some(item) = idx.skills.iter_mut().find(|s| s.id == clean) else {
        return Err("未找到指定技能".to_string());
    };
    item.enabled = enabled;
    save_installed_index_unlocked(&idx)?;
    crate::activity_stats::set_tracking_enabled(
        has_enabled_activity_skill(&idx) || crate::companion_memory::wants_activity_tracking(),
    );
    let _ = prune_cached_skill_updates_with(&idx.skills);
    Ok(idx.skills)
}

pub fn uninstall_skill(skill_id: &str) -> Result<Vec<InstalledSkillMeta>, String> {
    let clean = sanitize_skill_id(skill_id);
    if BUILTIN_DEFAULT_SKILL_IDS.contains(&clean.as_str()) {
        return Err("内置默认技能不支持卸载".to_string());
    }
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let mut idx = load_installed_index_unlocked();
    idx.skills.retain(|s| s.id != clean);
    save_installed_index_unlocked(&idx)?;
    let _ = fs::remove_file(pack_file_path(&clean));
    let _ = fs::remove_file(storage_file_path(&clean));
    remove_all_reminders_for_skill_unlocked(&clean);
    crate::activity_stats::set_tracking_enabled(
        has_enabled_activity_skill(&idx) || crate::companion_memory::wants_activity_tracking(),
    );
    let _ = prune_cached_skill_updates_with(&idx.skills);
    Ok(idx.skills)
}

pub fn load_skill_package(skill_id: &str) -> Result<SkillPackage, String> {
    let clean = sanitize_skill_id(skill_id);
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let mut idx = load_installed_index_unlocked();
    if ensure_default_builtins_unlocked(&mut idx) {
        let _ = save_installed_index_unlocked(&idx);
    }
    let Some(meta) = idx.skills.iter().find(|s| s.id == clean) else {
        return Err("技能未安装".to_string());
    };
    if clean == BUILTIN_CAT_PIANO_ID && meta.installed_source == "builtin" {
        return Ok(build_builtin_cat_piano_package());
    }
    let raw = fs::read_to_string(pack_file_path(&clean))
        .map_err(|e| format!("读取本地技能包失败: {e}"))?;
    let actual_sha = crate::updater::sha256_hex(raw.as_bytes());
    if actual_sha != meta.pack_sha256 {
        return Err("本地技能包已被修改或损坏，请重新安装".to_string());
    }
    serde_json::from_str::<SkillPackage>(&raw).map_err(|e| format!("解析本地技能包失败: {e}"))
}

pub fn get_skill_storage(skill_id: &str, key: &str) -> Result<serde_json::Value, String> {
    let clean = sanitize_skill_id(skill_id);
    let clean_key = key.trim();
    if clean_key.is_empty() || clean_key.len() > 64 {
        return Err("无效的存储键名".to_string());
    }
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let path = storage_file_path(&clean);
    let Ok(raw) = fs::read_to_string(&path) else {
        return Ok(serde_json::Value::Null);
    };
    let map: BTreeMap<String, serde_json::Value> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(map.get(clean_key).cloned().unwrap_or(serde_json::Value::Null))
}

pub fn set_skill_storage(
    skill_id: &str,
    key: &str,
    value: serde_json::Value,
) -> Result<(), String> {
    let clean = sanitize_skill_id(skill_id);
    let clean_key = key.trim();
    if clean_key.is_empty() || clean_key.len() > 64 {
        return Err("无效的存储键名".to_string());
    }
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let path = storage_file_path(&clean);
    let mut map: BTreeMap<String, serde_json::Value> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    if value.is_null() {
        map.remove(clean_key);
    } else {
        map.insert(clean_key.to_string(), value);
    }
    let bytes = serde_json::to_vec(&map).map_err(|e| format!("序列化技能配置失败: {e}"))?;
    if bytes.len() > MAX_SKILL_STORAGE_BYTES {
        return Err("技能本地存储超出 512 KB 上限".to_string());
    }
    write_file_atomic(&path, &bytes)
}

pub fn list_skill_storage_keys(skill_id: &str) -> Result<Vec<String>, String> {
    let clean = sanitize_skill_id(skill_id);
    if clean.is_empty() {
        return Err("无效的技能 ID".to_string());
    }
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let path = storage_file_path(&clean);
    let Ok(raw) = fs::read_to_string(&path) else {
        return Ok(Vec::new());
    };
    let map: BTreeMap<String, serde_json::Value> = serde_json::from_str(&raw).unwrap_or_default();
    Ok(map.into_keys().collect())
}

/// Atomically increments/decrements a numeric key inside a skill's isolated local storage
/// for host-managed Skill Dock quick actions (e.g. "+1 cup of water") even while the skill
/// window is closed.
pub fn step_skill_storage_counter(
    skill_id: &str,
    key: &str,
    delta: i64,
    min_val: i64,
    max_val: i64,
) -> Result<i64, String> {
    let clean = sanitize_skill_id(skill_id);
    let clean_key = key.trim();
    if clean.is_empty() || clean_key.is_empty() || clean_key.len() > 64 {
        return Err("无效的计数器参数".to_string());
    }
    let lo = min_val.min(max_val);
    let hi = min_val.max(max_val);
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let path = storage_file_path(&clean);
    let mut map: BTreeMap<String, serde_json::Value> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    let cur = map
        .get(clean_key)
        .and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f.round() as i64)))
        .unwrap_or(0);
    let next = cur.saturating_add(delta).clamp(lo, hi);
    map.insert(clean_key.to_string(), serde_json::json!(next));
    let bytes = serde_json::to_vec(&map).map_err(|e| format!("序列化技能配置失败: {e}"))?;
    if bytes.len() > MAX_SKILL_STORAGE_BYTES {
        return Err("技能本地存储超出 512 KB 上限".to_string());
    }
    write_file_atomic(&path, &bytes)?;
    Ok(next)
}

// =============================================================================
// Skill API v2: Desensitized System Status (`system.status`)
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillBatteryInfo {
    pub percent: u8,
    pub charging: bool,
    pub on_ac_power: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillSystemStatus {
    pub game_active: bool,
    pub heavy_gpu_active: bool,
    pub tablet_active: bool,
    pub gamepad_active: bool,
    pub idle_secs: u64,
    pub battery: Option<SkillBatteryInfo>,
    pub local_hour: u8,
    pub local_minute: u8,
    pub weekday: u8,
    pub platform: &'static str,
}

#[cfg(windows)]
fn read_os_battery_info() -> Option<SkillBatteryInfo> {
    #[repr(C)]
    struct SystemPowerStatus {
        ac_line_status: u8,
        battery_flag: u8,
        battery_life_percent: u8,
        system_status_flag: u8,
        battery_life_time: u32,
        battery_full_life_time: u32,
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetSystemPowerStatus(lp_system_power_status: *mut SystemPowerStatus) -> i32;
    }
    let mut sps = SystemPowerStatus {
        ac_line_status: 255,
        battery_flag: 255,
        battery_life_percent: 255,
        system_status_flag: 0,
        battery_life_time: u32::MAX,
        battery_full_life_time: u32::MAX,
    };
    let ok = unsafe { GetSystemPowerStatus(&mut sps) };
    if ok == 0 {
        return None;
    }
    // 128 = No system battery (desktop PC), 255 = Unknown status
    if (sps.battery_flag & 128) != 0 || sps.battery_flag == 255 || sps.battery_life_percent > 100 {
        return None;
    }
    Some(SkillBatteryInfo {
        percent: sps.battery_life_percent,
        charging: (sps.battery_flag & 8) != 0,
        on_ac_power: sps.ac_line_status == 1,
    })
}

#[cfg(target_os = "macos")]
fn read_os_battery_info() -> Option<SkillBatteryInfo> {
    use std::process::Command;
    static CACHE: OnceLock<Mutex<(u64, Option<SkillBatteryInfo>)>> = OnceLock::new();
    let now = now_unix_secs();
    let lock = CACHE.get_or_init(|| Mutex::new((0, None)));
    if let Ok(guard) = lock.lock() {
        if guard.0 > 0 && now.saturating_sub(guard.0) < 20 {
            return guard.1.clone();
        }
    }
    let parsed = Command::new("pmset")
        .args(["-g", "batt"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| {
            let text = String::from_utf8_lossy(&o.stdout);
            let on_ac_power = text.contains("AC Power");
            let line = text.lines().find(|l| l.contains('%'))?;
            let pct_idx = line.find('%')?;
            let digits: String = line[..pct_idx]
                .chars()
                .rev()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            let percent = digits.parse::<u8>().ok()?.min(100);
            let lower = line.to_ascii_lowercase();
            let charging = lower.contains("charging") && !lower.contains("discharging");
            Some(SkillBatteryInfo {
                percent,
                charging,
                on_ac_power,
            })
        });
    if let Ok(mut guard) = lock.lock() {
        *guard = (now, parsed.clone());
    }
    parsed
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn read_os_battery_info() -> Option<SkillBatteryInfo> {
    let entries = fs::read_dir("/sys/class/power_supply").ok()?;
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if !name_str.starts_with("BAT") {
            continue;
        }
        let dir = entry.path();
        let cap_raw = fs::read_to_string(dir.join("capacity")).ok()?;
        let percent = cap_raw.trim().parse::<u8>().ok()?.min(100);
        let status = fs::read_to_string(dir.join("status"))
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let charging = status == "charging";
        let on_ac_power = charging || status == "full" || status == "not charging";
        return Some(SkillBatteryInfo {
            percent,
            charging,
            on_ac_power,
        });
    }
    None
}

pub fn get_skill_system_status() -> SkillSystemStatus {
    let clock = crate::activity_stats::now_local_clock();
    #[cfg(windows)]
    let idle_secs = crate::input_hook::windows_idle_ms()
        .map(|ms| (ms / 1000) as u64)
        .unwrap_or_else(|| crate::activity_stats::get_live_activity_state().idle_secs);
    #[cfg(not(windows))]
    let idle_secs = crate::activity_stats::get_live_activity_state().idle_secs;

    SkillSystemStatus {
        game_active: crate::game_detect::is_game_active(),
        heavy_gpu_active: crate::game_detect::is_heavy_gpu_app_active(),
        tablet_active: crate::game_detect::is_tablet_active(),
        gamepad_active: crate::gamepad::is_gamepad_active(),
        idle_secs,
        battery: read_os_battery_info(),
        local_hour: clock.hour as u8,
        local_minute: clock.minute as u8,
        weekday: clock.weekday,
        platform: current_platform_name(),
    }
}

// =============================================================================
// Skill API v2: Host-Managed Background Reminders (`pet.reminder`)
// =============================================================================

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillReminderInput {
    pub id: String,
    /// One of: "interval" | "daily" | "focus_streak" | "idle"
    pub kind: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub interval_minutes: Option<u32>,
    #[serde(default)]
    pub time: Option<String>,
    #[serde(default)]
    pub weekdays: Vec<u8>,
    #[serde(default)]
    pub threshold_minutes: Option<u32>,
    #[serde(default)]
    pub quiet_start: Option<String>,
    #[serde(default)]
    pub quiet_end: Option<String>,
    pub title: String,
    #[serde(default)]
    pub sub: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub accent: Option<String>,
    #[serde(default)]
    pub action_label: Option<String>,
    #[serde(default)]
    pub ttl_ms: Option<u32>,
    #[serde(default)]
    pub reaction: Option<String>,
    #[serde(default)]
    pub sfx: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillReminderRule {
    pub skill_id: String,
    pub id: String,
    pub kind: String,
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub interval_minutes: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub time: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub weekdays: Vec<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub threshold_minutes: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quiet_start: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub quiet_end: Option<String>,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sub: Option<String>,
    pub icon: String,
    pub accent: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_label: Option<String>,
    pub ttl_ms: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reaction: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sfx: Option<String>,
    #[serde(default)]
    pub created_at: u64,
    #[serde(default)]
    pub last_fired_at: u64,
    #[serde(default)]
    pub last_fired_date: Option<String>,
    #[serde(default = "default_true")]
    pub armed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillReminderDue {
    pub skill_id: String,
    pub id: String,
    pub kind: String,
    pub title: String,
    pub sub: String,
    pub icon: String,
    pub accent: String,
    pub action_label: String,
    pub ttl_ms: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reaction: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sfx: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ReminderStore {
    #[serde(default = "default_api_v1")]
    schema_version: u32,
    #[serde(default)]
    rules: Vec<SkillReminderRule>,
}

fn reminders_file_path() -> PathBuf {
    skills_root_dir().join("reminders.json")
}

fn load_reminders_unlocked() -> ReminderStore {
    let path = reminders_file_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return ReminderStore::default();
    };
    serde_json::from_str::<ReminderStore>(&raw).unwrap_or_default()
}

fn save_reminders_unlocked(store: &ReminderStore) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(store).map_err(|e| format!("序列化技能提醒失败: {e}"))?;
    write_file_atomic(&reminders_file_path(), &bytes)
}

fn remove_all_reminders_for_skill_unlocked(skill_id: &str) {
    let mut store = load_reminders_unlocked();
    let before = store.rules.len();
    store.rules.retain(|r| r.skill_id != skill_id);
    if store.rules.len() != before {
        let _ = save_reminders_unlocked(&store);
    }
}

fn sanitize_rule_id(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(48));
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_') {
            out.push(ch.to_ascii_lowercase());
            if out.len() >= 48 {
                break;
            }
        }
    }
    out
}

fn clamp_clean_text(raw: &str, max_chars: usize) -> String {
    raw.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max_chars)
        .collect()
}

fn parse_hhmm_to_mins(hhmm: &str) -> Option<u32> {
    let norm = crate::activity_stats::normalize_hhmm(hhmm)?;
    let mut it = norm.split(':');
    let h = it.next()?.parse::<u32>().ok()?;
    let m = it.next()?.parse::<u32>().ok()?;
    Some(h * 60 + m)
}

pub fn is_in_quiet_hours(now_mins: u32, start: Option<&str>, end: Option<&str>) -> bool {
    let (Some(s), Some(e)) = (start.and_then(parse_hhmm_to_mins), end.and_then(parse_hhmm_to_mins)) else {
        return false;
    };
    if s == e {
        return false;
    }
    if s < e {
        now_mins >= s && now_mins < e
    } else {
        // Overnight window (e.g. 22:00 -> 08:00)
        now_mins >= s || now_mins < e
    }
}

pub fn upsert_skill_reminder(
    skill_id: &str,
    input: SkillReminderInput,
) -> Result<SkillReminderRule, String> {
    let clean_skill = sanitize_skill_id(skill_id);
    let clean_id = sanitize_rule_id(&input.id);
    if clean_skill.is_empty() || clean_id.is_empty() {
        return Err("无效的提醒 ID".to_string());
    }
    let kind = input.kind.trim().to_ascii_lowercase();
    if !matches!(kind.as_str(), "interval" | "daily" | "focus_streak" | "idle") {
        return Err("不支持的提醒类型（仅支持 interval / daily / focus_streak / idle）".to_string());
    }
    let title = clamp_clean_text(&input.title, 72);
    if title.is_empty() {
        return Err("提醒标题不能为空".to_string());
    }

    let interval_minutes = if kind == "interval" {
        let mins = input.interval_minutes.unwrap_or(0);
        if !(1..=1440).contains(&mins) {
            return Err("间隔提醒需在 1–1440 分钟之间".to_string());
        }
        Some(mins)
    } else {
        None
    };

    let time = if kind == "daily" {
        let raw_t = input.time.as_deref().unwrap_or("");
        let Some(norm) = crate::activity_stats::normalize_hhmm(raw_t) else {
            return Err("每日定时提醒需提供 HH:MM 格式时间".to_string());
        };
        Some(norm)
    } else {
        None
    };

    let mut weekdays: Vec<u8> = input
        .weekdays
        .into_iter()
        .filter(|&d| (1..=7).contains(&d))
        .collect();
    weekdays.sort_unstable();
    weekdays.dedup();

    let threshold_minutes = match kind.as_str() {
        "focus_streak" => {
            let mins = input.threshold_minutes.unwrap_or(0);
            if !(5..=480).contains(&mins) {
                return Err("连续专注提醒需在 5–480 分钟之间".to_string());
            }
            Some(mins)
        }
        "idle" => {
            let mins = input.threshold_minutes.unwrap_or(0);
            if !(2..=240).contains(&mins) {
                return Err("空闲发呆提醒需在 2–240 分钟之间".to_string());
            }
            Some(mins)
        }
        _ => None,
    };

    let quiet_start = input
        .quiet_start
        .as_deref()
        .and_then(crate::activity_stats::normalize_hhmm);
    let quiet_end = input
        .quiet_end
        .as_deref()
        .and_then(crate::activity_stats::normalize_hhmm);
    let (quiet_start, quiet_end) = match (quiet_start, quiet_end) {
        (Some(s), Some(e)) => (Some(s), Some(e)),
        _ => (None, None),
    };

    let sub = input
        .sub
        .as_deref()
        .map(|s| clamp_clean_text(s, 84))
        .filter(|s| !s.is_empty());
    let icon = input
        .icon
        .as_deref()
        .map(|s| s.trim().chars().take(6).collect::<String>())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "✨".to_string());
    let accent = match input.accent.as_deref().unwrap_or("violet") {
        a @ ("violet" | "sky" | "amber" | "lime" | "rose") => a.to_string(),
        _ => "violet".to_string(),
    };
    let action_label = input
        .action_label
        .as_deref()
        .map(|s| clamp_clean_text(s, 18))
        .filter(|s| !s.is_empty());
    let ttl_ms = input.ttl_ms.unwrap_or(14_000).clamp(2_500, 60_000);
    let reaction = input
        .reaction
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| ALLOWED_PET_REACTIONS.contains(&s.as_str()));
    let sfx = input
        .sfx
        .as_deref()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| ALLOWED_PET_SFX.contains(&s.as_str()));

    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let mut store = load_reminders_unlocked();
    let now = now_unix_secs();

    if let Some(existing) = store
        .rules
        .iter_mut()
        .find(|r| r.skill_id == clean_skill && r.id == clean_id)
    {
        let schedule_changed = existing.kind != kind
            || existing.interval_minutes != interval_minutes
            || existing.time != time
            || existing.threshold_minutes != threshold_minutes;
        existing.kind = kind;
        existing.enabled = input.enabled;
        existing.interval_minutes = interval_minutes;
        existing.time = time;
        existing.weekdays = weekdays;
        existing.threshold_minutes = threshold_minutes;
        existing.quiet_start = quiet_start;
        existing.quiet_end = quiet_end;
        existing.title = title;
        existing.sub = sub;
        existing.icon = icon;
        existing.accent = accent;
        existing.action_label = action_label;
        existing.ttl_ms = ttl_ms;
        existing.reaction = reaction;
        existing.sfx = sfx;
        if schedule_changed {
            existing.last_fired_at = now;
            existing.last_fired_date = None;
            existing.armed = true;
        }
        let cloned = existing.clone();
        save_reminders_unlocked(&store)?;
        return Ok(cloned);
    }

    let count_for_skill = store.rules.iter().filter(|r| r.skill_id == clean_skill).count();
    if count_for_skill >= MAX_REMINDERS_PER_SKILL {
        return Err(format!("每个技能最多注册 {} 条后台提醒", MAX_REMINDERS_PER_SKILL));
    }

    let rule = SkillReminderRule {
        skill_id: clean_skill,
        id: clean_id,
        kind,
        enabled: input.enabled,
        interval_minutes,
        time,
        weekdays,
        threshold_minutes,
        quiet_start,
        quiet_end,
        title,
        sub,
        icon,
        accent,
        action_label,
        ttl_ms,
        reaction,
        sfx,
        created_at: now,
        last_fired_at: now,
        last_fired_date: None,
        armed: true,
    };
    store.rules.push(rule.clone());
    save_reminders_unlocked(&store)?;
    Ok(rule)
}

pub fn list_skill_reminders(skill_id: &str) -> Result<Vec<SkillReminderRule>, String> {
    let clean = sanitize_skill_id(skill_id);
    if clean.is_empty() {
        return Ok(Vec::new());
    }
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let store = load_reminders_unlocked();
    Ok(store
        .rules
        .into_iter()
        .filter(|r| r.skill_id == clean)
        .collect())
}

pub fn remove_skill_reminder(skill_id: &str, rule_id: &str) -> Result<(), String> {
    let clean_skill = sanitize_skill_id(skill_id);
    let clean_id = sanitize_rule_id(rule_id);
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    let mut store = load_reminders_unlocked();
    let before = store.rules.len();
    store
        .rules
        .retain(|r| !(r.skill_id == clean_skill && r.id == clean_id));
    if store.rules.len() != before {
        save_reminders_unlocked(&store)?;
    }
    Ok(())
}

pub fn clear_skill_reminders(skill_id: &str) -> Result<(), String> {
    let clean_skill = sanitize_skill_id(skill_id);
    let _guard = skills_lock()
        .lock()
        .map_err(|_| "Skills lock poisoned".to_string())?;
    remove_all_reminders_for_skill_unlocked(&clean_skill);
    Ok(())
}

fn evaluate_reminder_due(
    rule: &mut SkillReminderRule,
    clock: crate::activity_stats::LocalClock,
    now_secs: u64,
    active_session_secs: u64,
    idle_secs: u64,
) -> bool {
    if !rule.enabled {
        return false;
    }
    let now_mins = clock.minutes_of_day();
    let in_quiet = is_in_quiet_hours(now_mins, rule.quiet_start.as_deref(), rule.quiet_end.as_deref());

    match rule.kind.as_str() {
        "interval" => {
            if in_quiet {
                return false;
            }
            let interval_secs = (rule.interval_minutes.unwrap_or(60) as u64).max(1) * 60;
            let anchor = if rule.last_fired_at > 0 {
                rule.last_fired_at
            } else {
                rule.created_at
            };
            if now_secs.saturating_sub(anchor) >= interval_secs {
                rule.last_fired_at = now_secs;
                return true;
            }
            false
        }
        "daily" => {
            if in_quiet {
                return false;
            }
            if !rule.weekdays.is_empty() && !rule.weekdays.contains(&clock.weekday) {
                return false;
            }
            let Some(target_mins) = rule.time.as_deref().and_then(parse_hhmm_to_mins) else {
                return false;
            };
            let today = clock.date_iso();
            if rule.last_fired_date.as_deref() == Some(today.as_str()) {
                return false;
            }
            // Trigger within a 15-minute window after target HH:MM so waking up hours later doesn't spam stale alerts
            if now_mins >= target_mins && now_mins <= target_mins.saturating_add(15) {
                rule.last_fired_date = Some(today);
                rule.last_fired_at = now_secs;
                return true;
            }
            false
        }
        "focus_streak" => {
            let threshold_secs = (rule.threshold_minutes.unwrap_or(45) as u64).max(5) * 60;
            if active_session_secs < 60 {
                // User took a genuine break -> re-arm for the next focus streak
                rule.armed = true;
                return false;
            }
            if in_quiet || !rule.armed {
                return false;
            }
            if active_session_secs >= threshold_secs {
                rule.armed = false;
                rule.last_fired_at = now_secs;
                return true;
            }
            false
        }
        "idle" => {
            let threshold_secs = (rule.threshold_minutes.unwrap_or(10) as u64).max(2) * 60;
            if idle_secs < 30 {
                // User became active again -> re-arm
                rule.armed = true;
                return false;
            }
            if in_quiet || !rule.armed {
                return false;
            }
            if idle_secs >= threshold_secs {
                rule.armed = false;
                rule.last_fired_at = now_secs;
                return true;
            }
            false
        }
        _ => false,
    }
}

pub fn poll_due_custom_reminders() -> Vec<SkillReminderDue> {
    let _guard = match skills_lock().lock() {
        Ok(g) => g,
        Err(_) => return Vec::new(),
    };
    let mut store = load_reminders_unlocked();
    if store.rules.is_empty() {
        return Vec::new();
    }
    let idx = load_installed_index_unlocked();
    let enabled_reminder_skills: std::collections::HashSet<&str> = idx
        .skills
        .iter()
        .filter(|s| s.enabled && s.permissions.iter().any(|p| p == "pet.reminder"))
        .map(|s| s.id.as_str())
        .collect();
    if enabled_reminder_skills.is_empty() {
        return Vec::new();
    }

    let clock = crate::activity_stats::now_local_clock();
    let now_secs = now_unix_secs();
    let live = crate::activity_stats::get_live_activity_state();
    #[cfg(windows)]
    let idle_secs = crate::input_hook::windows_idle_ms()
        .map(|ms| (ms / 1000) as u64)
        .unwrap_or(live.idle_secs);
    #[cfg(not(windows))]
    let idle_secs = live.idle_secs;

    let mut due_out = Vec::new();
    let mut dirty = false;
    for rule in &mut store.rules {
        if !enabled_reminder_skills.contains(rule.skill_id.as_str()) {
            continue;
        }
        let prev_armed = rule.armed;
        let prev_fired = rule.last_fired_at;
        let fired = evaluate_reminder_due(
            rule,
            clock,
            now_secs,
            live.active_session_secs,
            idle_secs,
        );
        if rule.armed != prev_armed || rule.last_fired_at != prev_fired {
            dirty = true;
        }
        if fired {
            due_out.push(SkillReminderDue {
                skill_id: rule.skill_id.clone(),
                id: rule.id.clone(),
                kind: rule.kind.clone(),
                title: rule.title.clone(),
                sub: rule.sub.clone().unwrap_or_default(),
                icon: rule.icon.clone(),
                accent: rule.accent.clone(),
                action_label: rule.action_label.clone().unwrap_or_default(),
                ttl_ms: rule.ttl_ms,
                reaction: rule.reaction.clone(),
                sfx: rule.sfx.clone(),
            });
        }
    }
    if dirty {
        let _ = save_reminders_unlocked(&store);
    }
    due_out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_skill_code_supports_plain_and_urls() {
        assert_eq!(
            normalize_skill_code("  kcs-daily-stats ").unwrap(),
            "KCS-DAILY-STATS"
        );
        assert_eq!(
            normalize_skill_code("https://kurocat.org/skills/?code=KCS-DAILY-STATS&ref=x").unwrap(),
            "KCS-DAILY-STATS"
        );
        assert_eq!(
            normalize_skill_code("「KCS-DAILY-STATS」").unwrap(),
            "KCS-DAILY-STATS"
        );
        assert!(normalize_skill_code("KC3D-ABC123").is_err());
        assert!(normalize_skill_code("KCS-").is_err());
    }

    #[test]
    fn compatibility_rejects_newer_client_or_api_or_bad_sha() {
        let mut entry = SkillRegistryEntry {
            id: "daily-typing-report".to_string(),
            code: "KCS-DAILY-STATS".to_string(),
            version: "1.0.0".to_string(),
            api_version: 1,
            min_client_version: "5.2.3".to_string(),
            author: "KuroCat".to_string(),
            license: "MIT".to_string(),
            official: true,
            platforms: vec![current_platform_name().to_string()],
            permissions: vec!["activity.daily_stats".to_string()],
            offline_only: true,
            name: BTreeMap::new(),
            tagline: BTreeMap::new(),
            privacy_note: BTreeMap::new(),
            source_url: "https://github.com/qianyiai/KuroCat-Skills".to_string(),
            pack_file: "packs/daily-typing-report@1.0.0.kcskill.json".to_string(),
            pack_sha256: "a".repeat(64),
            pack_bytes: 1024,
            icon_svg: String::new(),
            window: SkillWindowSpec::default(),
            changelog: BTreeMap::new(),
        };

        assert!(validate_entry_compatibility(&entry, "5.2.3").is_ok());
        assert!(validate_entry_compatibility(&entry, "5.2.2").is_err());

        // API v2 is supported alongside v1, while future v3 is cleanly rejected
        entry.api_version = 2;
        assert!(validate_entry_compatibility(&entry, "5.3.0").is_ok());
        entry.api_version = 3;
        assert!(validate_entry_compatibility(&entry, "5.3.0").is_err());
        entry.api_version = 1;

        entry.permissions.push("pet.react".to_string());
        entry.permissions.push("system.status".to_string());
        entry.permissions.push("file.local".to_string());
        assert!(validate_entry_compatibility(&entry, "5.3.0").is_ok());

        entry.permissions.push("system.shell".to_string());
        assert!(validate_entry_compatibility(&entry, "5.3.0").is_err());
    }

    #[test]
    fn quiet_hours_and_custom_reminder_evaluator_cover_all_trigger_kinds() {
        assert!(is_in_quiet_hours(23 * 60 + 30, Some("22:00"), Some("08:00")));
        assert!(is_in_quiet_hours(7 * 60 + 15, Some("22:00"), Some("08:00")));
        assert!(!is_in_quiet_hours(10 * 60, Some("22:00"), Some("08:00")));
        assert!(is_in_quiet_hours(13 * 60, Some("12:00"), Some("14:00")));
        assert!(!is_in_quiet_hours(15 * 60, Some("12:00"), Some("14:00")));

        let clock = crate::activity_stats::LocalClock {
            year: 2026,
            month: 12,
            day: 15,
            hour: 10,
            minute: 30,
            weekday: 2,
        };

        // 1) Interval reminder fires once elapsed >= interval and respects quiet hours
        let mut interval_rule = SkillReminderRule {
            skill_id: "water".to_string(),
            id: "hydrate".to_string(),
            kind: "interval".to_string(),
            enabled: true,
            interval_minutes: Some(30),
            time: None,
            weekdays: vec![],
            threshold_minutes: None,
            quiet_start: Some("22:00".to_string()),
            quiet_end: Some("08:00".to_string()),
            title: "喝口水吧".to_string(),
            sub: None,
            icon: "💧".to_string(),
            accent: "sky".to_string(),
            action_label: None,
            ttl_ms: 12_000,
            reaction: Some("wave".to_string()),
            sfx: Some("chime".to_string()),
            created_at: 1_000,
            last_fired_at: 1_000,
            last_fired_date: None,
            armed: true,
        };
        assert!(!evaluate_reminder_due(&mut interval_rule, clock, 2_799, 0, 0));
        assert!(evaluate_reminder_due(&mut interval_rule, clock, 2_800, 0, 0));
        assert!(!evaluate_reminder_due(&mut interval_rule, clock, 2_810, 0, 0));

        // 2) Focus streak reminder fires once >= threshold and re-arms after break
        let mut focus_rule = SkillReminderRule {
            kind: "focus_streak".to_string(),
            interval_minutes: None,
            threshold_minutes: Some(45),
            armed: true,
            ..interval_rule.clone()
        };
        assert!(!evaluate_reminder_due(&mut focus_rule, clock, 5_000, 44 * 60, 0));
        assert!(evaluate_reminder_due(&mut focus_rule, clock, 5_100, 45 * 60, 0));
        assert!(!focus_rule.armed);
        // Still focused -> does not double-fire
        assert!(!evaluate_reminder_due(&mut focus_rule, clock, 5_200, 50 * 60, 0));
        // Took a break (active_session_secs resets to 0) -> re-arms
        assert!(!evaluate_reminder_due(&mut focus_rule, clock, 6_000, 0, 300));
        assert!(focus_rule.armed);

        // 3) Daily reminder fires once per day on matching weekday
        let mut daily_rule = SkillReminderRule {
            kind: "daily".to_string(),
            interval_minutes: None,
            time: Some("10:30".to_string()),
            weekdays: vec![1, 2, 3, 4, 5],
            ..interval_rule
        };
        assert!(evaluate_reminder_due(&mut daily_rule, clock, 7_000, 0, 0));
        assert!(!evaluate_reminder_due(&mut daily_rule, clock, 7_060, 0, 0));
    }

    #[test]
    fn verify_pack_rejects_tampered_sha256() {
        let pack_json = r#"{"schemaVersion":1,"id":"daily-typing-report","code":"KCS-DAILY-STATS","version":"1.0.0","apiVersion":1,"minClientVersion":"5.2.3","manifest":{},"bundleHtml":"<html></html>"}"#;
        let real_sha = crate::updater::sha256_hex(pack_json.as_bytes());
        let mut entry = SkillRegistryEntry {
            id: "daily-typing-report".to_string(),
            code: "KCS-DAILY-STATS".to_string(),
            version: "1.0.0".to_string(),
            api_version: 1,
            min_client_version: "5.2.3".to_string(),
            author: "KuroCat".to_string(),
            license: "MIT".to_string(),
            official: true,
            platforms: vec![current_platform_name().to_string()],
            permissions: vec!["activity.daily_stats".to_string()],
            offline_only: true,
            name: BTreeMap::new(),
            tagline: BTreeMap::new(),
            privacy_note: BTreeMap::new(),
            source_url: String::new(),
            pack_file: "packs/test.kcskill.json".to_string(),
            pack_sha256: real_sha,
            pack_bytes: pack_json.len(),
            icon_svg: String::new(),
            window: SkillWindowSpec::default(),
            changelog: BTreeMap::new(),
        };
        assert!(verify_and_parse_pack(pack_json, &entry).is_ok());
        entry.pack_sha256 = "0".repeat(64);
        assert!(verify_and_parse_pack(pack_json, &entry).is_err());
    }

    #[test]
    fn default_builtin_cat_piano_is_permanent_and_non_removable() {
        let mut idx = InstalledIndex::default();
        assert!(ensure_default_builtins_unlocked(&mut idx));
        assert_eq!(idx.skills.len(), 1);
        assert_eq!(idx.skills[0].id, BUILTIN_CAT_PIANO_ID);
        assert_eq!(idx.skills[0].code, BUILTIN_CAT_PIANO_CODE);
        assert!(idx.skills[0].enabled);
        assert_eq!(idx.skills[0].installed_source, "builtin");

        // Second pass is idempotent
        assert!(!ensure_default_builtins_unlocked(&mut idx));
        assert_eq!(idx.skills.len(), 1);

        // Even if legacy dismissed list contains it, permanent built-in is always restored & enabled
        idx.skills.clear();
        idx.dismissed_builtins.push(BUILTIN_CAT_PIANO_ID.to_string());
        assert!(ensure_default_builtins_unlocked(&mut idx));
        assert_eq!(idx.skills.len(), 1);
        assert!(idx.dismissed_builtins.is_empty());

        // Direct disable / uninstall calls are rejected
        assert!(uninstall_skill(BUILTIN_CAT_PIANO_ID).is_err());
        assert!(set_skill_enabled(BUILTIN_CAT_PIANO_ID, false).is_err());
    }

    #[test]
    fn builtin_cat_piano_package_is_valid_offline_html() {
        let pkg = build_builtin_cat_piano_package();
        assert_eq!(pkg.schema_version, 1);
        assert_eq!(pkg.id, BUILTIN_CAT_PIANO_ID);
        assert_eq!(pkg.code, BUILTIN_CAT_PIANO_CODE);
        assert!(pkg.bundle_html.contains("KCS-CAT-PIANO"));
        assert!(!pkg.bundle_html.contains("http://"));
        assert!(!pkg.bundle_html.contains("https://"));
    }

    #[test]
    fn compute_updates_detects_semver_compat_and_skips_builtin() {
        let mut reg_json = serde_json::json!({
            "schemaVersion": 1,
            "skills": [
                {
                    "id": "daily-typing-report",
                    "code": "KCS-DAILY-STATS",
                    "version": "1.2.0",
                    "apiVersion": 1,
                    "minClientVersion": "5.2.3",
                    "platforms": [current_platform_name()],
                    "permissions": ["activity.daily_stats"],
                    "packFile": "packs/daily@1.2.0.kcskill.json",
                    "packSha256": "a".repeat(64),
                    "changelog": { "zh-CN": "新增海报主题", "en-US": "New poster themes" }
                },
                {
                    "id": "starlight-pinball",
                    "code": "KCS-STARLIGHT-PINBALL",
                    "version": "2.0.0",
                    "apiVersion": 1,
                    "minClientVersion": "9.9.0",
                    "platforms": [current_platform_name()],
                    "permissions": ["storage.local"],
                    "packFile": "packs/pinball@2.0.0.kcskill.json",
                    "packSha256": "b".repeat(64),
                    "changelog": "Requires newer KuroCat"
                },
                {
                    "id": "uptodate-skill",
                    "code": "KCS-UPTODATE",
                    "version": "1.0.0",
                    "apiVersion": 1,
                    "minClientVersion": "5.2.3",
                    "platforms": [current_platform_name()],
                    "permissions": [],
                    "packFile": "packs/u@1.0.0.kcskill.json",
                    "packSha256": "c".repeat(64)
                }
            ]
        });
        let doc: SkillRegistryDoc = serde_json::from_value(reg_json.take()).expect("parse reg");

        let make_installed = |id: &str, code: &str, ver: &str, src: &str| InstalledSkillMeta {
            id: id.to_string(),
            code: code.to_string(),
            version: ver.to_string(),
            api_version: 1,
            min_client_version: "5.2.3".to_string(),
            author: "KuroCat".to_string(),
            official: true,
            enabled: true,
            permissions: vec![],
            name: BTreeMap::new(),
            tagline: BTreeMap::new(),
            source_url: String::new(),
            icon_svg: String::new(),
            pack_sha256: "0".repeat(64),
            installed_source: src.to_string(),
            installed_at: 100,
            window: SkillWindowSpec::default(),
        };

        let installed = vec![
            build_builtin_cat_piano_meta(),
            make_installed("daily-typing-report", "KCS-DAILY-STATS", "1.0.0", "kurocat.org"),
            make_installed("starlight-pinball", "KCS-STARLIGHT-PINBALL", "1.0.0", "cnb.cool"),
            make_installed("uptodate-skill", "KCS-UPTODATE", "1.0.0", "kurocat.org"),
        ];

        let res = compute_skill_updates_from_registry(&installed, &doc, "5.2.4", 999, "kurocat.org");
        assert_eq!(res.available_count, 2);
        assert_eq!(res.compatible_count, 1);
        assert_eq!(res.updates[0].id, "daily-typing-report");
        assert!(res.updates[0].compatible);
        assert_eq!(res.updates[0].changelog.get("zh-CN").map(String::as_str), Some("新增海报主题"));
        assert_eq!(res.updates[1].id, "starlight-pinball");
        assert!(!res.updates[1].compatible);
        assert!(res.updates[1].incompat_reason.is_some());
        assert_eq!(res.updates[1].changelog.get("en-US").map(String::as_str), Some("Requires newer KuroCat"));

        // Pruning after upgrading daily-typing-report leaves only starlight-pinball
        let installed_after = vec![
            build_builtin_cat_piano_meta(),
            make_installed("daily-typing-report", "KCS-DAILY-STATS", "1.2.0", "kurocat.org"),
            make_installed("starlight-pinball", "KCS-STARLIGHT-PINBALL", "1.0.0", "cnb.cool"),
        ];
        let pruned = prune_update_result_against_installed(res, &installed_after);
        assert_eq!(pruned.available_count, 1);
        assert_eq!(pruned.compatible_count, 0);
        assert_eq!(pruned.updates[0].id, "starlight-pinball");
    }

    #[test]
    #[ignore = "requires live internet access to kurocat.org & CNB mirrors"]
    fn live_fetch_and_verify_daily_stats_from_official_and_cnb() {
        let (reg, idx, mirror_label) = fetch_registry_with_fallback().expect("fetch registry");
        assert!(
            reg.skills.iter().any(|s| s.code == "KCS-DAILY-STATS"),
            "missing KCS-DAILY-STATS in {}",
            mirror_label
        );
        let entry = reg
            .skills
            .iter()
            .find(|s| s.code == "KCS-DAILY-STATS")
            .unwrap();
        validate_entry_compatibility(entry, "5.2.3").expect("compat check");
        // Verify winning mirror pack download + SHA-256
        let (raw1, used1) = fetch_pack_with_fallback(idx, entry).expect("fetch primary pack");
        let pkg1 = verify_and_parse_pack(&raw1, entry).expect("verify primary pack");
        assert_eq!(pkg1.code, "KCS-DAILY-STATS");
        assert!(!used1.is_empty());
        // Explicitly verify Tencent CNB fallback mirror (index 1) + SHA-256
        let (raw_cnb, used_cnb) = fetch_pack_with_fallback(1, entry).expect("fetch CNB pack");
        assert_eq!(used_cnb, "cnb.cool");
        assert_eq!(raw1, raw_cnb);
    }
}
