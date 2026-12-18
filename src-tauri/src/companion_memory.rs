use crate::activity_stats::{self, DayActivityRecord, LocalClock};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(not(windows))]
use std::sync::atomic::AtomicUsize;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const SCHEMA_VERSION: u32 = 1;
const MAX_MILESTONES: usize = 60;
const MAX_GIFTS: usize = 60;
const FLUSH_INTERVAL_SECS: u64 = 60;
const CHIN_ANTICIPATE_THRESHOLD: u32 = 12;
const TAIL_GUARD_THRESHOLD: u32 = 8;
const FAVORITE_TREAT_THRESHOLD: u32 = 2;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CatBondMemory {
    #[serde(default)]
    pub chin_scratches: u32,
    #[serde(default)]
    pub head_pats: u32,
    #[serde(default)]
    pub nose_boops: u32,
    #[serde(default)]
    pub tail_pokes: u32,
    #[serde(default)]
    pub scruff_drags: u32,
    #[serde(default)]
    pub treats_by_flavor: BTreeMap<String, u32>,
    #[serde(default)]
    pub worry_tossed: u32,
    #[serde(default)]
    pub rest_accepted: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionMilestone {
    pub id: String,
    pub date: String,
    pub kind: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CompanionGift {
    pub id: String,
    pub date: String,
    pub kind: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionMemoryStore {
    #[serde(default = "schema_v1")]
    pub schema_version: u32,
    #[serde(default)]
    pub first_met_date: String,
    #[serde(default)]
    pub active_days: u32,
    #[serde(default)]
    pub last_active_ts: u64,
    #[serde(default)]
    pub last_active_date: String,
    #[serde(default)]
    pub best_day_keys: u64,
    #[serde(default)]
    pub best_day_date: Option<String>,
    #[serde(default)]
    pub prev_best_day_keys: u64,
    #[serde(default)]
    pub last_late_night_date: Option<String>,
    #[serde(default)]
    pub last_late_night_hour: Option<u8>,
    #[serde(default)]
    pub prev_late_night_date: Option<String>,
    #[serde(default)]
    pub late_night_ack_date: Option<String>,
    #[serde(default)]
    pub anniversary_greeted_date: Option<String>,
    #[serde(default)]
    pub daily_bubble_date: String,
    #[serde(default)]
    pub daily_bubbles_used: u32,
    #[serde(default)]
    pub last_bubble_ts: u64,
    #[serde(default)]
    pub milestones: Vec<CompanionMilestone>,
    #[serde(default)]
    pub gifts: Vec<CompanionGift>,
    #[serde(default)]
    pub cats: BTreeMap<String, CatBondMemory>,
    #[serde(default)]
    pub cooldowns: BTreeMap<String, u64>,
}

fn schema_v1() -> u32 {
    SCHEMA_VERSION
}

impl Default for CompanionMemoryStore {
    fn default() -> Self {
        Self {
            schema_version: SCHEMA_VERSION,
            first_met_date: String::new(),
            active_days: 0,
            last_active_ts: 0,
            last_active_date: String::new(),
            best_day_keys: 0,
            best_day_date: None,
            prev_best_day_keys: 0,
            last_late_night_date: None,
            last_late_night_hour: None,
            prev_late_night_date: None,
            late_night_ack_date: None,
            anniversary_greeted_date: None,
            daily_bubble_date: String::new(),
            daily_bubbles_used: 0,
            last_bubble_ts: 0,
            milestones: Vec::new(),
            gifts: Vec::new(),
            cats: BTreeMap::new(),
            cooldowns: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionSnapshot {
    pub first_met_date: String,
    pub active_days: u32,
    pub days_together: u32,
    pub hours_since_last_active: u64,
    pub has_baseline: bool,
    pub baseline_sample_days: usize,
    pub today_date: String,
    pub today_keys_so_far: u64,
    pub today_clicks_so_far: u64,
    pub baseline_keys_at_current_hour: u64,
    pub usual_end_hour: Option<u8>,
    pub best_day_keys: u64,
    pub best_day_date: Option<String>,
    pub prev_best_day_keys: u64,
    pub stayed_up_last_night: bool,
    pub last_late_night_hour: Option<u8>,
    pub prev_late_night_date: Option<String>,
    pub is_anniversary_day: Option<u32>,
    pub anniversary_greeted_today: bool,
    pub preferred_pet_zone: Option<String>,
    pub chin_anticipate_unlocked: bool,
    pub tail_guard_unlocked: bool,
    pub favorite_treat_flavor: Option<String>,
    pub cat_bond: CatBondMemory,
    pub daily_bubbles_used: u32,
    pub last_bubble_ts: u64,
    pub gift_count: usize,
    pub recent_gifts: Vec<CompanionGift>,
    pub cooldowns: BTreeMap<String, u64>,
}

struct RuntimeState {
    store: CompanionMemoryStore,
    dirty: bool,
    last_flush: Instant,
    last_observed_activity_date: String,
    last_observed_activity_total: u64,
}

static RUNTIME: OnceLock<Mutex<RuntimeState>> = OnceLock::new();
static BOOT_ABSENCE_HOURS: AtomicU64 = AtomicU64::new(0);
#[cfg(not(windows))]
static WRITE_SEQ: AtomicUsize = AtomicUsize::new(0);

/// Companion v1 always uses pure local numeric counts from `activity_stats` (zero keystroke
/// content, zero network) so personal typing baselines and quiet habits work out of the box.
pub fn wants_activity_tracking() -> bool {
    true
}

pub fn companion_memory_path() -> PathBuf {
    crate::config::app_data_dir().join("companion_memory.json")
}

fn backup_path(path: &Path) -> PathBuf {
    let mut os = path.as_os_str().to_os_string();
    os.push(".bak");
    PathBuf::from(os)
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Earliest plausible KuroCat release year (guards against bogus 1970/2000 filesystem timestamps).
const MIN_PLAUSIBLE_INSTALL_DATE: &str = "2024-01-01";

/// Computes local timezone offset in seconds (rounded to nearest 15 minutes) from `LocalClock` + UTC epoch.
fn local_utc_offset_secs(clock: LocalClock, now_utc_secs: u64) -> i64 {
    let local_days = days_from_civil(clock.year, clock.month, clock.day);
    let local_approx_secs =
        local_days * 86_400 + (clock.hour as i64) * 3_600 + (clock.minute as i64) * 60;
    let raw_diff = local_approx_secs - (now_utc_secs as i64);
    // Round to nearest 900s (15 min) so seconds mismatch cancels cleanly across all world timezones
    let rounded = ((raw_diff + if raw_diff >= 0 { 450 } else { -450 }) / 900) * 900;
    rounded.clamp(-14 * 3_600, 14 * 3_600)
}

fn system_time_to_local_iso(st: SystemTime, utc_offset_secs: i64) -> Option<String> {
    let unix_secs = st.duration_since(UNIX_EPOCH).ok()?.as_secs() as i64;
    let local_days = (unix_secs + utc_offset_secs).div_euclid(86_400);
    let (y, m, d) = civil_from_days(local_days);
    if !(1970..=2100).contains(&y) {
        return None;
    }
    Some(format!("{y:04}-{m:02}-{d:02}"))
}

fn consider_candidate_date(best: &mut Option<String>, candidate: String, today: &str) {
    if parse_iso_date(&candidate).is_none() {
        return;
    }
    if candidate.as_str() < MIN_PLAUSIBLE_INSTALL_DATE || candidate.as_str() > today {
        return;
    }
    if best.as_deref().map_or(true, |cur| candidate.as_str() < cur) {
        *best = Some(candidate);
    }
}

fn scan_metadata_timestamps(
    path: &Path,
    utc_offset_secs: i64,
    today: &str,
    best: &mut Option<String>,
) {
    let Ok(meta) = fs::metadata(path) else {
        return;
    };
    if let Ok(created) = meta.created() {
        if let Some(d) = system_time_to_local_iso(created, utc_offset_secs) {
            consider_candidate_date(best, d, today);
        }
    }
    if let Ok(modified) = meta.modified() {
        if let Some(d) = system_time_to_local_iso(modified, utc_offset_secs) {
            consider_candidate_date(best, d, today);
        }
    }
}

fn platform_local_app_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(windows)]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            dirs.push(PathBuf::from(local).join("com.kurocat.pet"));
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            let h = PathBuf::from(home);
            dirs.push(h.join("Library").join("WebKit").join("com.kurocat.pet"));
            dirs.push(h.join("Library").join("Caches").join("com.kurocat.pet"));
        }
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        if let Ok(home) = std::env::var("HOME") {
            dirs.push(
                PathBuf::from(home)
                    .join(".local")
                    .join("share")
                    .join("com.kurocat.pet"),
            );
        }
    }
    dirs
}

/// Infers the user's true original KuroCat installation date from pre-existing local data
/// (`app_data_dir` birth time, `settings.json`/`cats.json`/`aquarium.json`, WebView profile dir,
/// and `activity_stats.json`) so upgrading users seamlessly keep their real days-together count!
fn infer_earliest_install_date(
    data_dir: &Path,
    extra_dirs: &[PathBuf],
    recent_days: &[(String, DayActivityRecord)],
    today: &str,
    utc_offset_secs: i64,
) -> Option<String> {
    let mut best: Option<String> = None;

    // 1) Earliest recorded active day in activity_stats.json
    for (date, rec) in recent_days {
        if rec.total_keys() > 0 || rec.total_clicks() > 0 {
            consider_candidate_date(&mut best, date.clone(), today);
        }
    }

    // 2) app_data_dir() birth time & pre-existing persisted config/data files
    scan_metadata_timestamps(data_dir, utc_offset_secs, today, &mut best);
    if let Ok(entries) = fs::read_dir(data_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                if name.starts_with("companion_memory.json") {
                    continue;
                }
            }
            scan_metadata_timestamps(&path, utc_offset_secs, today, &mut best);
        }
    }

    // 3) Platform WebView / local data dir created on first-ever launch
    for dir in extra_dirs {
        scan_metadata_timestamps(dir, utc_offset_secs, today, &mut best);
    }

    best
}

fn sanitize_cat_key(raw: &str) -> String {
    let clean: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(48)
        .collect();
    if clean.is_empty() {
        "black".to_string()
    } else {
        clean
    }
}

/// Howard Hinnant Gregorian civil date -> days since Unix epoch (1970-01-01).
fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = i64::from(year) - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let m = u64::from(month);
    let d = u64::from(day);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + (doe as i64) - 719_468
}

/// Inverse of `days_from_civil`: Unix epoch days -> `(year, month, day)`.
fn civil_from_days(z: i64) -> (i32, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = (y + if m <= 2 { 1 } else { 0 }) as i32;
    (year, m as u32, d as u32)
}

fn parse_iso_date(date: &str) -> Option<(i32, u32, u32)> {
    let bytes = date.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let y = date[0..4].parse::<i32>().ok()?;
    let m = date[5..7].parse::<u32>().ok()?;
    let d = date[8..10].parse::<u32>().ok()?;
    if !(1970..=2100).contains(&y) || !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some((y, m, d))
}

pub(crate) fn yesterday_iso(clock: LocalClock) -> String {
    let prev = days_from_civil(clock.year, clock.month, clock.day) - 1;
    let (y, m, d) = civil_from_days(prev);
    format!("{y:04}-{m:02}-{d:02}")
}

pub(crate) fn days_between_iso(start: &str, end: &str) -> i64 {
    let Some((sy, sm, sd)) = parse_iso_date(start) else {
        return 0;
    };
    let Some((ey, em, ed)) = parse_iso_date(end) else {
        return 0;
    };
    days_from_civil(ey, em, ed) - days_from_civil(sy, sm, sd)
}

fn load_store_from(path: &Path) -> CompanionMemoryStore {
    for candidate in [path.to_path_buf(), backup_path(path)] {
        if let Ok(raw) = fs::read_to_string(&candidate) {
            if let Ok(mut parsed) = serde_json::from_str::<CompanionMemoryStore>(&raw) {
                parsed.schema_version = SCHEMA_VERSION;
                return parsed;
            }
        }
    }
    CompanionMemoryStore::default()
}

fn write_bytes_in_place(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(path)?;
    f.write_all(bytes)?;
    let _ = f.sync_all();
    Ok(())
}

fn save_store_atomic(path: &Path, store: &CompanionMemoryStore) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create companion dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(store)
        .map_err(|e| format!("Failed to serialize companion memory: {e}"))?;
    let bak = backup_path(path);
    if let Ok(prev_bytes) = fs::read(path) {
        if serde_json::from_slice::<CompanionMemoryStore>(&prev_bytes).is_ok() {
            let _ = write_bytes_in_place(&bak, &prev_bytes);
        }
    }

    // On Windows (#295), write in-place after syncing `.bak` to avoid `.tmp` rename/delete
    // syscalls that third-party recycle-bin / anti-delete minifilters intercept.
    #[cfg(windows)]
    {
        write_bytes_in_place(path, json.as_bytes())
            .map_err(|e| format!("Failed to write companion memory: {e}"))?;
        if !bak.exists() {
            let _ = write_bytes_in_place(&bak, json.as_bytes());
        }
        return Ok(());
    }

    #[cfg(not(windows))]
    {
        let seq = WRITE_SEQ.fetch_add(1, Ordering::Relaxed);
        let mut tmp_os = path.as_os_str().to_os_string();
        tmp_os.push(format!(".{}.{seq}.tmp", std::process::id()));
        let tmp = PathBuf::from(tmp_os);
        {
            let mut f = fs::File::create(&tmp).map_err(|e| format!("Failed to create tmp: {e}"))?;
            f.write_all(json.as_bytes())
                .map_err(|e| format!("Failed to write tmp: {e}"))?;
            let _ = f.sync_all();
        }
        if fs::rename(&tmp, path).is_err() {
            write_bytes_in_place(path, json.as_bytes())
                .map_err(|e| format!("Failed to write companion memory: {e}"))?;
            let _ = fs::remove_file(&tmp);
        }
        Ok(())
    }
}

fn runtime() -> &'static Mutex<RuntimeState> {
    RUNTIME.get_or_init(|| {
        let mut store = load_store_from(&companion_memory_path());
        let clock = activity_stats::now_local_clock();
        let today = clock.date_iso();
        let now_ts = now_unix_secs();

        // Capture boot-time absence duration BEFORE updating `last_active_ts` so Scene 4
        // (reunion after >= 72h away) can inspect the real gap on the user's first keystroke.
        let absence_h = if store.last_active_ts > 0 && now_ts > store.last_active_ts {
            (now_ts - store.last_active_ts) / 3600
        } else {
            0
        };
        BOOT_ABSENCE_HOURS.store(absence_h, Ordering::Relaxed);

        let recent = activity_stats::get_recent_day_records(400);
        let utc_offset_secs = local_utc_offset_secs(clock, now_ts);
        let inferred_earliest = infer_earliest_install_date(
            &crate::config::app_data_dir(),
            &platform_local_app_dirs(),
            &recent,
            &today,
            utc_offset_secs,
        );

        // Seamless install-date backfill for upgrading users: inherit the earliest reliable
        // local install/data date (and allow monotonic backfill if an earlier artifact exists).
        if store.first_met_date.is_empty() || parse_iso_date(&store.first_met_date).is_none() {
            store.first_met_date = inferred_earliest.unwrap_or_else(|| today.clone());
        } else if let Some(earlier) = inferred_earliest {
            if earlier.as_str() < store.first_met_date.as_str() {
                store.first_met_date = earlier;
            }
        }

        // Sync historical best day & active day count floor from activity_stats
        let stats_active_days = recent
            .iter()
            .filter(|(_, r)| r.total_keys() > 0 || r.total_clicks() > 0)
            .count() as u32;
        if stats_active_days > store.active_days {
            store.active_days = stats_active_days;
        }
        for (date, rec) in &recent {
            let keys = rec.total_keys();
            if date.as_str() < today.as_str() && keys > store.prev_best_day_keys {
                store.prev_best_day_keys = keys;
            }
            if keys > store.best_day_keys {
                if store.best_day_date.as_deref() != Some(today.as_str())
                    && date == &today
                    && store.best_day_keys > store.prev_best_day_keys
                {
                    store.prev_best_day_keys = store.best_day_keys;
                }
                store.best_day_keys = keys;
                store.best_day_date = Some(date.clone());
            }
        }
        if store.best_day_date.as_deref() != Some(today.as_str())
            && store.best_day_keys > store.prev_best_day_keys
        {
            store.prev_best_day_keys = store.best_day_keys;
        }

        if store.last_active_date != today {
            store.active_days = store.active_days.saturating_add(1).max(1);
            store.last_active_date = today.clone();
        }
        let initial_today_total = recent
            .iter()
            .find(|(d, _)| d == &today)
            .map(|(_, r)| r.total_keys().saturating_add(r.total_clicks()))
            .unwrap_or(0);
        let initial_today_date = today.clone();
        if store.daily_bubble_date != today {
            store.daily_bubble_date = today;
            store.daily_bubbles_used = 0;
        }
        store.last_active_ts = now_ts;

        let _ = save_store_atomic(&companion_memory_path(), &store);

        Mutex::new(RuntimeState {
            store,
            dirty: false,
            last_flush: Instant::now(),
            last_observed_activity_date: initial_today_date,
            last_observed_activity_total: initial_today_total,
        })
    })
}

pub fn init_from_disk() {
    let _ = runtime();
}

pub fn touch_last_active(force_flush: bool) {
    let clock = activity_stats::now_local_clock();
    let today = clock.date_iso();
    let now_ts = now_unix_secs();
    let Ok(mut st) = runtime().lock() else {
        return;
    };
    if st.store.last_active_date != today {
        st.store.active_days = st.store.active_days.saturating_add(1).max(1);
        st.store.last_active_date = today.clone();
    }
    if st.store.daily_bubble_date != today {
        st.store.daily_bubble_date = today;
        st.store.daily_bubbles_used = 0;
    }
    if now_ts > st.store.last_active_ts {
        st.store.last_active_ts = now_ts;
        st.dirty = true;
    }
    if st.dirty {
        flush_locked(&mut st, force_flush);
    }
}

fn apply_observed_activity_delta(
    st: &mut RuntimeState,
    today: &str,
    now_ts: u64,
    today_activity_total: u64,
) {
    let has_new_activity = today_activity_total > 0
        && (st.last_observed_activity_date != today
            || today_activity_total > st.last_observed_activity_total);
    if st.last_observed_activity_date != today {
        st.last_observed_activity_date = today.to_string();
        st.last_observed_activity_total = today_activity_total;
    } else if today_activity_total > st.last_observed_activity_total {
        st.last_observed_activity_total = today_activity_total;
    }
    if has_new_activity {
        if st.store.last_active_date != today {
            st.store.active_days = st.store.active_days.saturating_add(1).max(1);
            st.store.last_active_date = today.to_string();
            st.dirty = true;
        }
        if now_ts.saturating_sub(st.store.last_active_ts) >= 60 {
            st.store.last_active_ts = now_ts;
            st.dirty = true;
        }
    }
}

pub fn flush_if_dirty(force: bool) {
    let clock = activity_stats::now_local_clock();
    let today = clock.date_iso();
    let now_ts = now_unix_secs();
    let today_activity_total = activity_stats::get_recent_day_records(2)
        .iter()
        .find(|(d, _)| d == &today)
        .map(|(_, r)| r.total_keys().saturating_add(r.total_clicks()))
        .unwrap_or(0);
    let Ok(mut st) = runtime().lock() else {
        return;
    };
    apply_observed_activity_delta(&mut st, &today, now_ts, today_activity_total);
    if !st.dirty {
        return;
    }
    if force || st.last_flush.elapsed() >= Duration::from_secs(FLUSH_INTERVAL_SECS) {
        if save_store_atomic(&companion_memory_path(), &st.store).is_ok() {
            st.dirty = false;
            st.last_flush = Instant::now();
        }
    }
}

fn flush_locked(st: &mut RuntimeState, force: bool) {
    if force || st.last_flush.elapsed() >= Duration::from_secs(FLUSH_INTERVAL_SECS) {
        if save_store_atomic(&companion_memory_path(), &st.store).is_ok() {
            st.dirty = false;
            st.last_flush = Instant::now();
        }
    }
}

fn median_u64(values: &mut [u64]) -> u64 {
    if values.is_empty() {
        return 0;
    }
    values.sort_unstable();
    let mid = values.len() / 2;
    if values.len() % 2 == 1 {
        values[mid]
    } else {
        (values[mid - 1].saturating_add(values[mid])) / 2
    }
}

fn latest_active_hour(rec: &DayActivityRecord) -> Option<u8> {
    // Prefer latest hour with real typing (>= 25 keys) so one stray key doesn't skew stop time.
    for h in (0..24).rev() {
        if rec.hourly_keys[h] >= 25 {
            return Some(h as u8);
        }
    }
    if rec.total_keys() >= 100 {
        for h in (0..24).rev() {
            if rec.hourly_keys[h] > 0 {
                return Some(h as u8);
            }
        }
    }
    None
}

fn p80_hour(hours: &mut [u8]) -> Option<u8> {
    if hours.is_empty() {
        return None;
    }
    hours.sort_unstable();
    let idx = ((hours.len() as f64 * 0.80).ceil() as usize)
        .saturating_sub(1)
        .min(hours.len() - 1);
    Some(hours[idx])
}

fn compute_preferred_pet_zone(bond: &CatBondMemory) -> Option<String> {
    let candidates = [
        ("chin", bond.chin_scratches),
        ("head", bond.head_pats),
        ("tail", bond.tail_pokes),
    ];
    let best = candidates.iter().max_by_key(|(_, c)| *c)?;
    if best.1 == 0 {
        None
    } else {
        Some(best.0.to_string())
    }
}

fn compute_favorite_treat(bond: &CatBondMemory) -> Option<String> {
    bond.treats_by_flavor
        .iter()
        .max_by(|a, b| a.1.cmp(b.1).then_with(|| b.0.cmp(a.0)))
        .and_then(|(flavor, count)| {
            if *count >= FAVORITE_TREAT_THRESHOLD {
                Some(flavor.clone())
            } else {
                None
            }
        })
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

/// Checks calendar-exact yearly anniversaries (1st, 2nd, 3rd year... even across leap years)
/// plus curated early & romantic day milestones:
/// 7, 30, 52 (52.1 easter egg), 60, 90, 100, 180, 520, 521, and every 100 days (200, 300, ..., 1000, ...).
fn anniversary_milestone_for(first_met: &str, today: &str, days_together: u32) -> Option<u32> {
    if let (Some((fy, fm, fd)), Some((ty, tm, td))) =
        (parse_iso_date(first_met), parse_iso_date(today))
    {
        if ty > fy {
            let target_day = if fm == 2 && fd == 29 && !is_leap_year(ty) {
                28
            } else {
                fd
            };
            if tm == fm && td == target_day {
                let years = (ty - fy) as u32;
                return Some(years.saturating_mul(365));
            }
        }
    }

    match days_together {
        7 | 30 | 52 | 60 | 90 | 180 | 520 | 521 => Some(days_together),
        d if d >= 100 && d % 100 == 0 => Some(d),
        _ => None,
    }
}

pub(crate) fn build_snapshot(
    store: &CompanionMemoryStore,
    cat_id: &str,
    clock: LocalClock,
    boot_absence_hours: u64,
    recent_days: &[(String, DayActivityRecord)],
) -> CompanionSnapshot {
    let today = clock.date_iso();
    let yesterday = yesterday_iso(clock);
    let cur_hour = clock.hour.min(23);
    let cat_key = sanitize_cat_key(cat_id);

    let mut today_keys = 0u64;
    let mut today_clicks = 0u64;
    let mut past_best_from_recent = 0u64;
    let mut past_cum_at_hour: Vec<u64> = Vec::with_capacity(14);
    let mut past_end_hours: Vec<u8> = Vec::with_capacity(14);

    for (date, rec) in recent_days {
        if date == &today {
            today_keys = rec.total_keys();
            today_clicks = rec.total_clicks();
            continue;
        }
        if date.as_str() > today.as_str() {
            continue;
        }
        let day_keys = rec.total_keys();
        if day_keys > past_best_from_recent {
            past_best_from_recent = day_keys;
        }
        if day_keys == 0 {
            continue;
        }
        if past_cum_at_hour.len() < 14 {
            let cum: u64 = rec.hourly_keys[..=cur_hour]
                .iter()
                .map(|&v| u64::from(v))
                .sum();
            past_cum_at_hour.push(cum);
            if let Some(end_h) = latest_active_hour(rec) {
                past_end_hours.push(end_h);
            }
        }
    }

    let baseline_sample_days = past_cum_at_hour.len();
    let has_baseline = baseline_sample_days >= 3;
    let baseline_keys_at_current_hour = if has_baseline {
        median_u64(&mut past_cum_at_hour)
    } else {
        0
    };
    let usual_end_hour = if past_end_hours.len() >= 3 {
        p80_hour(&mut past_end_hours)
    } else {
        None
    };

    let first_met = if store.first_met_date.is_empty() {
        today.clone()
    } else {
        store.first_met_date.clone()
    };
    let days_together = (days_between_iso(&first_met, &today).max(0) as u32).saturating_add(1);
    let is_anniversary_day = anniversary_milestone_for(&first_met, &today, days_together);
    let anniversary_greeted_today = store.anniversary_greeted_date.as_deref() == Some(today.as_str());

    let stayed_up_last_night = store.last_late_night_date.as_deref() == Some(yesterday.as_str())
        && store.late_night_ack_date.as_deref() != Some(today.as_str());

    let prev_late_night_date = match store.last_late_night_date.as_deref() {
        Some(d) if d != today.as_str() => Some(d.to_string()),
        _ => store.prev_late_night_date.clone(),
    };

    let cat_bond = store.cats.get(&cat_key).cloned().unwrap_or_default();
    let preferred_pet_zone = compute_preferred_pet_zone(&cat_bond);
    let chin_anticipate_unlocked = cat_bond.chin_scratches >= CHIN_ANTICIPATE_THRESHOLD
        && cat_bond.chin_scratches >= cat_bond.head_pats
        && cat_bond.chin_scratches >= cat_bond.tail_pokes;
    let tail_guard_unlocked = cat_bond.tail_pokes >= TAIL_GUARD_THRESHOLD;
    let favorite_treat_flavor = compute_favorite_treat(&cat_bond);

    let daily_bubbles_used = if store.daily_bubble_date == today {
        store.daily_bubbles_used
    } else {
        0
    };

    let prev_best_day_keys = {
        let mut prev = store.prev_best_day_keys.max(past_best_from_recent);
        if store.best_day_date.as_deref() != Some(today.as_str()) {
            prev = prev.max(store.best_day_keys);
        }
        prev
    };
    let best_day_keys = store.best_day_keys.max(prev_best_day_keys).max(today_keys);
    let best_day_date = if today_keys > prev_best_day_keys && today_keys >= store.best_day_keys && today_keys > 0 {
        Some(today.clone())
    } else {
        store.best_day_date.clone()
    };

    let recent_gifts: Vec<CompanionGift> = store.gifts.iter().rev().take(12).cloned().collect();

    CompanionSnapshot {
        first_met_date: first_met,
        active_days: store.active_days.max(1),
        days_together,
        hours_since_last_active: boot_absence_hours,
        has_baseline,
        baseline_sample_days,
        today_date: today,
        today_keys_so_far: today_keys,
        today_clicks_so_far: today_clicks,
        baseline_keys_at_current_hour,
        usual_end_hour,
        best_day_keys,
        best_day_date,
        prev_best_day_keys,
        stayed_up_last_night,
        last_late_night_hour: store.last_late_night_hour,
        prev_late_night_date,
        is_anniversary_day,
        anniversary_greeted_today,
        preferred_pet_zone,
        chin_anticipate_unlocked,
        tail_guard_unlocked,
        favorite_treat_flavor,
        cat_bond,
        daily_bubbles_used,
        last_bubble_ts: store.last_bubble_ts,
        gift_count: store.gifts.len(),
        recent_gifts,
        cooldowns: store.cooldowns.clone(),
    }
}

pub fn get_snapshot(cat_id: &str) -> CompanionSnapshot {
    let clock = activity_stats::now_local_clock();
    let recent = activity_stats::get_recent_day_records(20);
    let absence = BOOT_ABSENCE_HOURS.load(Ordering::Relaxed);
    let Ok(st) = runtime().lock() else {
        return build_snapshot(
            &CompanionMemoryStore::default(),
            cat_id,
            clock,
            absence,
            &recent,
        );
    };
    build_snapshot(&st.store, cat_id, clock, absence, &recent)
}

pub fn record_interaction(cat_id: &str, kind: &str, detail: Option<&str>) -> CompanionSnapshot {
    let clock = activity_stats::now_local_clock();
    let today = clock.date_iso();
    let now_ts = now_unix_secs();
    let cat_key = sanitize_cat_key(cat_id);
    let recent = activity_stats::get_recent_day_records(20);
    let absence = BOOT_ABSENCE_HOURS.load(Ordering::Relaxed);

    let Ok(mut st) = runtime().lock() else {
        return build_snapshot(
            &CompanionMemoryStore::default(),
            &cat_key,
            clock,
            absence,
            &recent,
        );
    };

    if st.store.last_active_date != today {
        st.store.active_days = st.store.active_days.saturating_add(1).max(1);
        st.store.last_active_date = today.clone();
    }
    if st.store.daily_bubble_date != today {
        st.store.daily_bubble_date = today.clone();
        st.store.daily_bubbles_used = 0;
    }
    st.store.last_active_ts = now_ts;

    let mut force_flush = false;
    let bond = st.store.cats.entry(cat_key.clone()).or_default();
    match kind.trim().to_ascii_lowercase().as_str() {
        "chin" => bond.chin_scratches = bond.chin_scratches.saturating_add(1),
        "head" => bond.head_pats = bond.head_pats.saturating_add(1),
        "nose" | "boop" => bond.nose_boops = bond.nose_boops.saturating_add(1),
        "tail" => bond.tail_pokes = bond.tail_pokes.saturating_add(1),
        "scruff" => bond.scruff_drags = bond.scruff_drags.saturating_add(1),
        "treat" => {
            let flavor = crate::config::normalize_treat_flavor(detail.unwrap_or("chicken"));
            let entry = bond.treats_by_flavor.entry(flavor).or_insert(0);
            *entry = entry.saturating_add(1);
            force_flush = true;
        }
        "worry" => {
            bond.worry_tossed = bond.worry_tossed.saturating_add(1);
            force_flush = true;
        }
        "rest_accept" => {
            bond.rest_accepted = bond.rest_accepted.saturating_add(1);
            force_flush = true;
        }
        _ => {}
    }

    // Keep best_day_keys fresh from today's count without clobbering prior-days prev_best_day_keys
    if let Some((_, rec)) = recent.iter().find(|(d, _)| d == &today) {
        let tk = rec.total_keys();
        if tk > st.store.best_day_keys {
            if st.store.best_day_date.as_deref() != Some(today.as_str())
                && st.store.best_day_keys > st.store.prev_best_day_keys
            {
                st.store.prev_best_day_keys = st.store.best_day_keys;
            }
            st.store.best_day_keys = tk;
            st.store.best_day_date = Some(today);
        }
    }

    st.dirty = true;
    flush_locked(&mut st, force_flush);
    build_snapshot(&st.store, &cat_key, clock, absence, &recent)
}

pub fn record_scene_trigger(
    cat_id: &str,
    scene_id: &str,
    counts_as_bubble: bool,
    late_night_hour: Option<u8>,
    milestone_note: Option<&str>,
) -> CompanionSnapshot {
    let clock = activity_stats::now_local_clock();
    let today = clock.date_iso();
    let now_ts = now_unix_secs();
    let cat_key = sanitize_cat_key(cat_id);
    let clean_scene: String = scene_id
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(48)
        .collect();
    let recent = activity_stats::get_recent_day_records(20);
    let absence = BOOT_ABSENCE_HOURS.load(Ordering::Relaxed);

    let Ok(mut st) = runtime().lock() else {
        return build_snapshot(
            &CompanionMemoryStore::default(),
            &cat_key,
            clock,
            absence,
            &recent,
        );
    };

    if st.store.daily_bubble_date != today {
        st.store.daily_bubble_date = today.clone();
        st.store.daily_bubbles_used = 0;
    }
    if counts_as_bubble {
        st.store.daily_bubbles_used = st.store.daily_bubbles_used.saturating_add(1);
        st.store.last_bubble_ts = now_ts;
    }
    if !clean_scene.is_empty() {
        st.store.cooldowns.insert(clean_scene.clone(), now_ts);
    }

    match clean_scene.as_str() {
        "late_night" => {
            // Hours 00:00–05:59 belong to the logical evening that started yesterday, so
            // `morning_after_late` triggers on the real next morning (06:00–12:59) instead of 24h late!
            let logical_night_date = if clock.hour < 6 {
                yesterday_iso(clock)
            } else {
                today.clone()
            };
            if st.store.last_late_night_date.as_deref() != Some(logical_night_date.as_str()) {
                if let Some(prev) = st.store.last_late_night_date.clone() {
                    st.store.prev_late_night_date = Some(prev);
                }
                st.store.last_late_night_date = Some(logical_night_date);
            }
            st.store.last_late_night_hour = Some(late_night_hour.unwrap_or(clock.hour as u8).min(23));
        }
        "morning_after_late" => {
            st.store.late_night_ack_date = Some(today.clone());
        }
        "anniversary" => {
            st.store.anniversary_greeted_date = Some(today.clone());
        }
        "reunion" => {
            // Once reunion has fired this boot, clear boot absence so it won't double-fire.
            BOOT_ABSENCE_HOURS.store(0, Ordering::Relaxed);
        }
        _ => {}
    }

    if let Some(note) = milestone_note.map(str::trim).filter(|s| !s.is_empty()) {
        let mid = format!("{clean_scene}:{today}");
        if !st.store.milestones.iter().any(|m| m.id == mid) {
            st.store.milestones.push(CompanionMilestone {
                id: mid,
                date: today.clone(),
                kind: clean_scene,
                note: note.chars().take(120).collect(),
            });
            while st.store.milestones.len() > MAX_MILESTONES {
                st.store.milestones.remove(0);
            }
        }
    }

    st.store.last_active_ts = now_ts;
    st.dirty = true;
    flush_locked(&mut st, true);

    let next_absence = BOOT_ABSENCE_HOURS.load(Ordering::Relaxed);
    build_snapshot(&st.store, &cat_key, clock, next_absence, &recent)
}

pub fn claim_gift(cat_id: &str, gift_id: &str, kind: &str, note: &str) -> CompanionSnapshot {
    let clock = activity_stats::now_local_clock();
    let today = clock.date_iso();
    let cat_key = sanitize_cat_key(cat_id);
    let clean_id: String = gift_id
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | ':'))
        .take(64)
        .collect();
    let clean_kind: String = kind
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(32)
        .collect();
    let recent = activity_stats::get_recent_day_records(20);
    let absence = BOOT_ABSENCE_HOURS.load(Ordering::Relaxed);

    let Ok(mut st) = runtime().lock() else {
        return build_snapshot(
            &CompanionMemoryStore::default(),
            &cat_key,
            clock,
            absence,
            &recent,
        );
    };

    if !clean_id.is_empty()
        && !clean_kind.is_empty()
        && !st.store.gifts.iter().any(|g| g.id == clean_id)
    {
        st.store.gifts.push(CompanionGift {
            id: clean_id,
            date: today,
            kind: clean_kind,
            note: note.trim().chars().take(120).collect(),
        });
        while st.store.gifts.len() > MAX_GIFTS {
            st.store.gifts.remove(0);
        }
        st.dirty = true;
        flush_locked(&mut st, true);
    }

    build_snapshot(&st.store, &cat_key, clock, absence, &recent)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_day(hourly: &[(usize, u32)]) -> DayActivityRecord {
        let mut r = DayActivityRecord::default();
        for &(h, count) in hourly {
            if h < 24 {
                r.hourly_keys[h] = count;
            }
        }
        r
    }

    #[test]
    fn calendar_math_handles_leap_year_and_year_rollover() {
        let jan1 = LocalClock {
            year: 2027,
            month: 1,
            day: 1,
            hour: 9,
            minute: 0,
            weekday: 5,
        };
        assert_eq!(yesterday_iso(jan1), "2026-12-31");

        let mar1_leap = LocalClock {
            year: 2024,
            month: 3,
            day: 1,
            hour: 9,
            minute: 0,
            weekday: 5,
        };
        assert_eq!(yesterday_iso(mar1_leap), "2024-02-29");
        assert_eq!(days_between_iso("2026-12-01", "2026-12-12"), 11);
    }

    #[test]
    fn baseline_median_and_usual_end_hour_compute_accurately() {
        let mut store = CompanionMemoryStore::default();
        store.first_met_date = "2026-12-01".to_string();
        store.active_days = 6;
        store.last_late_night_date = Some("2026-12-11".to_string());
        store.last_late_night_hour = Some(1);

        let recent = vec![
            (
                "2026-12-12".to_string(),
                mk_day(&[(10, 2200), (14, 2400)]), // today = 4600
            ),
            (
                "2026-12-11".to_string(),
                mk_day(&[(10, 900), (14, 900), (22, 300)]), // at 14h: 1800, end 22
            ),
            (
                "2026-12-10".to_string(),
                mk_day(&[(10, 1000), (14, 1200), (21, 400)]), // at 14h: 2200, end 21
            ),
            (
                "2026-12-09".to_string(),
                mk_day(&[(10, 800), (14, 1100), (20, 500)]), // at 14h: 1900, end 20
            ),
            (
                "2026-12-08".to_string(),
                mk_day(&[(10, 1200), (14, 1300), (23, 200)]), // at 14h: 2500, end 23
            ),
        ];

        let clock = LocalClock {
            year: 2026,
            month: 12,
            day: 12,
            hour: 14,
            minute: 30,
            weekday: 6,
        };
        let snap = build_snapshot(&store, "black", clock, 80, &recent);

        assert!(snap.has_baseline);
        assert_eq!(snap.baseline_sample_days, 4);
        assert_eq!(snap.today_keys_so_far, 4600);
        // Sorted cumulative at hour 14: [1800, 1900, 2200, 2500] -> median = (1900 + 2200) / 2 = 2050
        assert_eq!(snap.baseline_keys_at_current_hour, 2050);
        // End hours sorted: [20, 21, 22, 23] -> P80 idx = ceil(3.2)-1 = 3 -> 23
        assert_eq!(snap.usual_end_hour, Some(23));
        assert!(snap.stayed_up_last_night);
        assert_eq!(snap.hours_since_last_active, 80);
        assert_eq!(snap.days_together, 12);
        // Prior days best strictly excludes today's 4600: max(2100, 2600, 2400, 2700) = 2700
        assert_eq!(snap.prev_best_day_keys, 2700);
        assert_eq!(snap.best_day_keys, 4600);
    }

    #[test]
    fn pet_habit_evolution_unlocks_at_thresholds() {
        let mut store = CompanionMemoryStore::default();
        let mut bond = CatBondMemory::default();
        bond.chin_scratches = 12;
        bond.head_pats = 6;
        bond.tail_pokes = 8;
        bond.treats_by_flavor.insert("salmon".to_string(), 3);
        bond.treats_by_flavor.insert("chicken".to_string(), 1);
        store.cats.insert("black".to_string(), bond);

        let clock = LocalClock {
            year: 2026,
            month: 12,
            day: 12,
            hour: 11,
            minute: 0,
            weekday: 6,
        };
        let snap = build_snapshot(&store, "black", clock, 0, &[]);
        assert_eq!(snap.preferred_pet_zone.as_deref(), Some("chin"));
        assert!(snap.chin_anticipate_unlocked);
        assert!(snap.tail_guard_unlocked);
        assert_eq!(snap.favorite_treat_flavor.as_deref(), Some("salmon"));
    }

    #[test]
    fn anniversary_detects_full_milestone_ladder_and_yearly_dates() {
        let mut store = CompanionMemoryStore::default();
        store.first_met_date = "2026-12-06".to_string();
        let day7 = LocalClock {
            year: 2026,
            month: 12,
            day: 12,
            hour: 10,
            minute: 0,
            weekday: 6,
        };
        let snap = build_snapshot(&store, "black", day7, 0, &[]);
        assert_eq!(snap.days_together, 7);
        assert_eq!(snap.is_anniversary_day, Some(7));
        assert!(!snap.anniversary_greeted_today);

        // Curated early + romantic + every-100-day milestones
        for d in [7, 30, 52, 60, 90, 100, 180, 200, 300, 520, 521, 1000] {
            assert_eq!(
                anniversary_milestone_for("2025-01-01", "2025-06-15", d),
                Some(d),
                "expected milestone for day {d}"
            );
        }
        for d in [1, 6, 15, 51, 53, 59, 99, 143, 364, 366, 522] {
            assert_eq!(
                anniversary_milestone_for("2025-01-01", "2025-06-15", d),
                None,
                "did not expect milestone for day {d}"
            );
        }

        // Exact calendar-date 1st / 2nd / 3rd year anniversaries (including leap year 2028)
        assert_eq!(anniversary_milestone_for("2025-03-10", "2026-03-10", 366), Some(365));
        assert_eq!(anniversary_milestone_for("2025-03-10", "2027-03-10", 731), Some(730));
        assert_eq!(anniversary_milestone_for("2025-03-10", "2028-03-10", 1097), Some(1095));
        // Feb 29 install celebrates on Feb 28 in non-leap years
        assert_eq!(anniversary_milestone_for("2024-02-29", "2025-02-28", 366), Some(365));
    }

    #[test]
    fn install_date_inference_backfills_earliest_and_clamps_bogus_dates() {
        let mut best: Option<String> = None;
        consider_candidate_date(&mut best, "1970-01-01".to_string(), "2026-12-12");
        consider_candidate_date(&mut best, "2099-05-01".to_string(), "2026-12-12");
        assert_eq!(best, None);

        consider_candidate_date(&mut best, "2025-11-20".to_string(), "2026-12-12");
        consider_candidate_date(&mut best, "2025-06-08".to_string(), "2026-12-12");
        consider_candidate_date(&mut best, "2026-01-15".to_string(), "2026-12-12");
        assert_eq!(best.as_deref(), Some("2025-06-08"));

        // Verify local UTC+8 offset recovery & timestamp conversion
        let clock = LocalClock {
            year: 2026,
            month: 12,
            day: 12,
            hour: 14,
            minute: 30,
            weekday: 6,
        };
        let utc_secs = (days_from_civil(2026, 12, 12) * 86_400 + 6 * 3_600 + 30 * 60 + 42) as u64;
        assert_eq!(local_utc_offset_secs(clock, utc_secs), 8 * 3_600);
        let st = UNIX_EPOCH + Duration::from_secs(utc_secs);
        assert_eq!(
            system_time_to_local_iso(st, 8 * 3_600).as_deref(),
            Some("2026-12-12")
        );
    }

    #[test]
    fn idle_activity_delta_does_not_dirty_companion_memory() {
        let mut st = RuntimeState {
            store: CompanionMemoryStore {
                last_active_date: "2026-12-14".to_string(),
                last_active_ts: 1_000,
                ..CompanionMemoryStore::default()
            },
            dirty: false,
            last_flush: Instant::now(),
            last_observed_activity_date: "2026-12-14".to_string(),
            last_observed_activity_total: 250,
        };
        // Unchanged daily count while idle should NEVER bump last_active_ts or mark dirty (#295)
        apply_observed_activity_delta(&mut st, "2026-12-14", 1_120, 250);
        assert!(!st.dirty);
        assert_eq!(st.store.last_active_ts, 1_000);

        // Real new input after >= 60s advances last_active_ts and marks dirty
        apply_observed_activity_delta(&mut st, "2026-12-14", 1_120, 255);
        assert!(st.dirty);
        assert_eq!(st.store.last_active_ts, 1_120);
        assert_eq!(st.last_observed_activity_total, 255);
    }

    #[test]
    fn atomic_save_and_reload_roundtrip() {
        let mut p = std::env::temp_dir();
        p.push(format!("kurocat_companion_test_{}.json", std::process::id()));
        let mut store = CompanionMemoryStore::default();
        store.first_met_date = "2026-12-01".to_string();
        store.gifts.push(CompanionGift {
            id: "gift:1".to_string(),
            date: "2026-12-12".to_string(),
            kind: "ginkgo".to_string(),
            note: "autumn leaf".to_string(),
        });
        save_store_atomic(&p, &store).expect("save");
        save_store_atomic(&p, &store).expect("second save updates backup");
        let reloaded = load_store_from(&p);
        assert_eq!(reloaded.first_met_date, "2026-12-01");
        assert_eq!(reloaded.gifts.len(), 1);
        assert_eq!(reloaded.gifts[0].kind, "ginkgo");
        // Corrupt primary and ensure .bak recovers cleanly
        fs::write(&p, b"{corrupt").expect("corrupt primary");
        let recovered = load_store_from(&p);
        assert_eq!(recovered.first_met_date, "2026-12-01");
        assert_eq!(recovered.gifts.len(), 1);
        let _ = fs::remove_file(&p);
        let _ = fs::remove_file(backup_path(&p));
    }
}
