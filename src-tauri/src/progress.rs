#![cfg_attr(not(any(windows, test)), allow(dead_code))]

use serde_json::{Map, Number, Value};
#[cfg(any(windows, test))]
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
#[cfg(windows)]
use std::sync::atomic::AtomicBool;
#[cfg(any(not(windows), test))]
use std::sync::atomic::AtomicUsize;
use std::sync::atomic::Ordering;
use std::sync::{Mutex, OnceLock};
#[cfg(not(windows))]
use std::time::Duration;
#[cfg(any(windows, test))]
use std::time::UNIX_EPOCH;

pub const FISHING_STORAGE_KEY: &str = "kurocat_fishing_v1";
pub const KNITTING_STORAGE_KEY: &str = "kurocat_knitting_v1";

const KNITTING_TARGET_SECONDS: f64 = 5400.0;
const KNITTING_MAX_TOTAL_SECONDS: f64 = KNITTING_TARGET_SECONDS * 99.0;

const LEVELDB_TABLE_MAGIC: u64 = 0xdb47_7524_8b80_fb57;
const LEVELDB_LOG_BLOCK_SIZE: usize = 32 * 1024;
#[cfg(any(windows, test))]
const MAX_LEVELDB_FILE_BYTES: u64 = 32 * 1024 * 1024;
const MAX_SNAPPY_BLOCK_BYTES: usize = 16 * 1024 * 1024;
const MAX_JSON_SCAN_BYTES: usize = 64 * 1024;
const MAX_MARKER_TO_BRACE_GAP: usize = 64;

static FISHING_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static KNITTING_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
#[cfg(not(windows))]
static NEXT_WRITE_ID: AtomicUsize = AtomicUsize::new(0);
#[cfg(windows)]
static FISHING_LEGACY_CHECKED: AtomicBool = AtomicBool::new(false);
#[cfg(windows)]
static KNITTING_LEGACY_CHECKED: AtomicBool = AtomicBool::new(false);

fn fishing_lock() -> &'static Mutex<()> {
    FISHING_IO_LOCK.get_or_init(|| Mutex::new(()))
}

fn knitting_lock() -> &'static Mutex<()> {
    KNITTING_IO_LOCK.get_or_init(|| Mutex::new(()))
}

pub fn fishing_path() -> PathBuf {
    crate::config::app_data_dir().join("fishing.json")
}

pub fn knitting_path() -> PathBuf {
    crate::config::app_data_dir().join("knitting.json")
}

fn backup_path_for(path: &Path) -> PathBuf {
    let mut os = path.as_os_str().to_os_string();
    os.push(".bak");
    PathBuf::from(os)
}

#[cfg(not(windows))]
fn temp_path_for(path: &Path, write_id: usize) -> PathBuf {
    let mut os = path.as_os_str().to_os_string();
    os.push(format!(".{}.{write_id}.tmp", std::process::id()));
    PathBuf::from(os)
}

fn value_to_u64(v: &Value) -> u64 {
    if let Some(n) = v.as_u64() {
        return n;
    }
    if let Some(n) = v.as_i64() {
        return if n > 0 { n as u64 } else { 0 };
    }
    if let Some(f) = v.as_f64() {
        if f.is_finite() && f > 0.0 {
            return f.floor().min(u64::MAX as f64) as u64;
        }
    }
    0
}

fn value_to_nonneg_f64(v: &Value) -> f64 {
    if let Some(f) = v.as_f64() {
        if f.is_finite() && f > 0.0 {
            return f;
        }
    }
    0.0
}

fn json_u64(obj: &Map<String, Value>, key: &str) -> u64 {
    obj.get(key).map(value_to_u64).unwrap_or(0)
}

fn json_bool(obj: &Map<String, Value>, key: &str) -> Option<bool> {
    obj.get(key).and_then(Value::as_bool)
}

fn f64_to_json_number(val: f64) -> Value {
    let clean = if val.is_finite() && val > 0.0 { val } else { 0.0 };
    if clean.fract() == 0.0 && clean <= u64::MAX as f64 {
        Value::Number(Number::from(clean as u64))
    } else if let Some(num) = Number::from_f64(clean) {
        Value::Number(num)
    } else {
        Value::Number(Number::from(0u64))
    }
}

fn normalize_fishing_rule_mode(raw: Option<&str>) -> &'static str {
    match raw.map(str::trim) {
        Some("focus") | Some("anti_slack") | Some("anti-slack") => "focus",
        _ => "casual",
    }
}

fn is_valid_fishing_json(val: &Value) -> bool {
    let Some(obj) = val.as_object() else {
        return false;
    };
    obj.contains_key("dexCounts")
        || obj.contains_key("crownUnlocked")
        || obj.contains_key("caughtCount")
        || obj.contains_key("goldRodUnlocked")
        || obj.contains_key("treatBag")
        || obj.contains_key("typingTotalKeys")
}

fn is_valid_knitting_json(val: &Value) -> bool {
    let Some(obj) = val.as_object() else {
        return false;
    };
    obj.contains_key("totalSeconds")
        || obj.contains_key("progressSeconds")
        || obj.contains_key("santaHatUnlocked")
        || obj.contains_key("scarfSeconds")
        || obj.contains_key("christmasScarfUnlocked")
        || obj.contains_key("sessionsCount")
}

fn has_fishing_progress_obj(obj: &Map<String, Value>) -> bool {
    if json_u64(obj, "caughtCount") > 0
        || json_u64(obj, "perfectCount") > 0
        || json_u64(obj, "typingTotalKeys") > 0
        || json_u64(obj, "typingProgress") > 0
        || json_bool(obj, "crownUnlocked").unwrap_or(false)
        || json_bool(obj, "goldRodUnlocked").unwrap_or(false)
        || json_bool(obj, "diamondCrownUnlocked").unwrap_or(false)
        || json_bool(obj, "diamondRodUnlocked").unwrap_or(false)
    {
        return true;
    }
    if let Some(dex) = obj.get("dexCounts").and_then(Value::as_object) {
        if dex.values().any(|v| value_to_u64(v) > 0) {
            return true;
        }
    }
    false
}

fn merge_dex_counts(
    old_obj: Option<&Map<String, Value>>,
    new_obj: Option<&Map<String, Value>>,
) -> Map<String, Value> {
    let mut merged: Map<String, Value> = Map::new();
    for key in ["drumstick", "salmon", "lobster", "crown", "diamond_crown"] {
        merged.insert(key.to_string(), Value::Number(Number::from(0u64)));
    }
    for source in [old_obj, new_obj].into_iter().flatten() {
        if let Some(dex) = source.get("dexCounts").and_then(Value::as_object) {
            for (k, v) in dex {
                let candidate = value_to_u64(v);
                let prev = merged.get(k).map(value_to_u64).unwrap_or(0);
                merged.insert(k.clone(), Value::Number(Number::from(prev.max(candidate))));
            }
        }
    }
    merged
}

fn normalize_treat_bag_map(raw: Option<&Value>) -> Map<String, Value> {
    let mut out = Map::new();
    for flv in ["chicken", "salmon", "lobster"] {
        out.insert(flv.to_string(), Value::Number(Number::from(2u64)));
    }
    if let Some(obj) = raw.and_then(Value::as_object) {
        for (k, v) in obj {
            out.insert(k.clone(), Value::Number(Number::from(value_to_u64(v))));
        }
    }
    out
}

/// Monotonically merges an incoming fishing snapshot against any existing on-disk snapshot.
///
/// Guarantees:
/// - `crownUnlocked` & `goldRodUnlocked` are sticky `OR` (and auto-inferred when `dexCounts.crown > 0`).
/// - `caughtCount`, `perfectCount`, `typingTotalKeys`, and every numeric entry in `dexCounts`
///   never regress (`MAX`).
/// - Mutable user preferences (`wearCrown`, `useGoldRod`, `ruleMode`, `playMode`, `treatBag`,
///   `fishingCasts`, `typingProgress`, `luckyCastsLeft`) take `incoming` when hydrated, EXCEPT
///   when `incoming` is an unhydrated empty-progress default while `existing` already has real
///   progress (preventing startup/upgrade wipes).
/// - `active` is forced to `false` for safe restart persistence.
pub fn merge_fishing_json(existing: Option<&Value>, incoming: &Value) -> Value {
    let old_obj = existing.and_then(Value::as_object);
    let new_obj = incoming.as_object();

    let existing_has_progress = old_obj.map(has_fishing_progress_obj).unwrap_or(false);
    let incoming_has_progress = new_obj.map(has_fishing_progress_obj).unwrap_or(false);
    let prefer_existing_mutable =
        new_obj.is_none() || (existing_has_progress && !incoming_has_progress);

    let mut out = old_obj.cloned().unwrap_or_default();
    if let Some(inc) = new_obj {
        if prefer_existing_mutable {
            for (k, v) in inc {
                out.entry(k.clone()).or_insert_with(|| v.clone());
            }
        } else {
            for (k, v) in inc {
                out.insert(k.clone(), v.clone());
            }
        }
    }

    let dex_counts = merge_dex_counts(old_obj, new_obj);
    let dex_crown = dex_counts.get("crown").map(value_to_u64).unwrap_or(0);
    let dex_diamond_crown = dex_counts
        .get("diamond_crown")
        .map(value_to_u64)
        .unwrap_or(0);

    let caught_count = old_obj
        .map(|o| json_u64(o, "caughtCount"))
        .unwrap_or(0)
        .max(new_obj.map(|o| json_u64(o, "caughtCount")).unwrap_or(0));
    let perfect_count = old_obj
        .map(|o| json_u64(o, "perfectCount"))
        .unwrap_or(0)
        .max(new_obj.map(|o| json_u64(o, "perfectCount")).unwrap_or(0));
    let typing_total_keys = old_obj
        .map(|o| json_u64(o, "typingTotalKeys"))
        .unwrap_or(0)
        .max(new_obj.map(|o| json_u64(o, "typingTotalKeys")).unwrap_or(0));

    let old_crown_explicit = old_obj
        .and_then(|o| json_bool(o, "crownUnlocked"))
        .unwrap_or(false);
    let new_crown_explicit = new_obj
        .and_then(|o| json_bool(o, "crownUnlocked"))
        .unwrap_or(false);
    let crown_unlocked = old_crown_explicit || new_crown_explicit || dex_crown > 0;

    let old_gold_explicit = old_obj
        .and_then(|o| json_bool(o, "goldRodUnlocked"))
        .unwrap_or(false)
        || old_crown_explicit;
    let new_gold_explicit = new_obj
        .and_then(|o| json_bool(o, "goldRodUnlocked"))
        .unwrap_or(false)
        || new_crown_explicit;
    let gold_rod_unlocked = old_gold_explicit || new_gold_explicit || crown_unlocked;

    let old_wear_crown = old_obj.and_then(|o| json_bool(o, "wearCrown"));
    let new_wear_crown = new_obj.and_then(|o| json_bool(o, "wearCrown"));
    let wear_crown = if !crown_unlocked {
        false
    } else if prefer_existing_mutable {
        old_wear_crown.unwrap_or(false)
    } else if new_crown_explicit {
        new_wear_crown.unwrap_or_else(|| old_wear_crown.unwrap_or(false))
    } else if old_crown_explicit {
        // Incoming came from a profile that did not know the crown was unlocked yet.
        old_wear_crown.unwrap_or(false)
    } else {
        new_wear_crown.or(old_wear_crown).unwrap_or(false)
    };

    let old_use_gold = old_obj.and_then(|o| json_bool(o, "useGoldRod"));
    let new_use_gold = new_obj.and_then(|o| json_bool(o, "useGoldRod"));
    let use_gold_rod = if !gold_rod_unlocked {
        false
    } else if prefer_existing_mutable {
        if old_gold_explicit {
            old_use_gold.unwrap_or(true)
        } else {
            true
        }
    } else if new_gold_explicit {
        new_use_gold.unwrap_or(true)
    } else if old_gold_explicit {
        old_use_gold.unwrap_or(true)
    } else {
        // Newly inferred from dexCounts.crown > 0 without prior explicit unlock flag.
        true
    };

    let old_diamond_crown_explicit = old_obj
        .and_then(|o| json_bool(o, "diamondCrownUnlocked"))
        .unwrap_or(false);
    let new_diamond_crown_explicit = new_obj
        .and_then(|o| json_bool(o, "diamondCrownUnlocked"))
        .unwrap_or(false);
    let diamond_crown_unlocked =
        old_diamond_crown_explicit || new_diamond_crown_explicit || dex_diamond_crown > 0;

    let old_diamond_rod_explicit = old_obj
        .and_then(|o| json_bool(o, "diamondRodUnlocked"))
        .unwrap_or(false)
        || old_diamond_crown_explicit;
    let new_diamond_rod_explicit = new_obj
        .and_then(|o| json_bool(o, "diamondRodUnlocked"))
        .unwrap_or(false)
        || new_diamond_crown_explicit;
    let diamond_rod_unlocked =
        old_diamond_rod_explicit || new_diamond_rod_explicit || diamond_crown_unlocked;

    let old_wear_diamond_crown = old_obj.and_then(|o| json_bool(o, "wearDiamondCrown"));
    let new_wear_diamond_crown = new_obj.and_then(|o| json_bool(o, "wearDiamondCrown"));
    let wear_diamond_crown = if !diamond_crown_unlocked {
        false
    } else if prefer_existing_mutable {
        old_wear_diamond_crown.unwrap_or(false)
    } else if new_diamond_crown_explicit {
        new_wear_diamond_crown.unwrap_or_else(|| old_wear_diamond_crown.unwrap_or(false))
    } else if old_diamond_crown_explicit {
        old_wear_diamond_crown.unwrap_or(false)
    } else {
        new_wear_diamond_crown
            .or(old_wear_diamond_crown)
            .unwrap_or(false)
    };

    let old_use_diamond = old_obj.and_then(|o| json_bool(o, "useDiamondRod"));
    let new_use_diamond = new_obj.and_then(|o| json_bool(o, "useDiamondRod"));
    let use_diamond_rod = if !diamond_rod_unlocked {
        false
    } else if prefer_existing_mutable {
        if old_diamond_rod_explicit {
            old_use_diamond.unwrap_or(true)
        } else {
            true
        }
    } else if new_diamond_rod_explicit {
        new_use_diamond.unwrap_or(true)
    } else if old_diamond_rod_explicit {
        old_use_diamond.unwrap_or(true)
    } else {
        true
    };

    let wear_crown = wear_crown && !wear_diamond_crown;
    let use_gold_rod = use_gold_rod && !use_diamond_rod;

    let auth_obj = if prefer_existing_mutable {
        old_obj.or(new_obj)
    } else {
        new_obj.or(old_obj)
    };
    let fallback_obj = if prefer_existing_mutable {
        new_obj
    } else {
        old_obj
    };

    let raw_rule_mode = auth_obj
        .and_then(|o| o.get("ruleMode").and_then(Value::as_str))
        .or_else(|| fallback_obj.and_then(|o| o.get("ruleMode").and_then(Value::as_str)));
    let rule_mode = normalize_fishing_rule_mode(raw_rule_mode);

    let treat_bag_val = auth_obj
        .and_then(|o| o.get("treatBag"))
        .filter(|v| v.is_object())
        .or_else(|| {
            fallback_obj
                .and_then(|o| o.get("treatBag"))
                .filter(|v| v.is_object())
        });
    let treat_bag = normalize_treat_bag_map(treat_bag_val);

    out.insert("active".to_string(), Value::Bool(false));
    out.insert("ruleMode".to_string(), Value::String(rule_mode.to_string()));
    out.insert(
        "typingCountEnabled".to_string(),
        Value::Bool(rule_mode == "focus"),
    );
    out.insert(
        "caughtCount".to_string(),
        Value::Number(Number::from(caught_count)),
    );
    out.insert(
        "perfectCount".to_string(),
        Value::Number(Number::from(perfect_count)),
    );
    out.insert(
        "typingTotalKeys".to_string(),
        Value::Number(Number::from(typing_total_keys)),
    );
    out.insert("treatBag".to_string(), Value::Object(treat_bag));
    out.insert("crownUnlocked".to_string(), Value::Bool(crown_unlocked));
    out.insert("wearCrown".to_string(), Value::Bool(wear_crown));
    out.insert("goldRodUnlocked".to_string(), Value::Bool(gold_rod_unlocked));
    out.insert("useGoldRod".to_string(), Value::Bool(use_gold_rod));
    out.insert(
        "diamondCrownUnlocked".to_string(),
        Value::Bool(diamond_crown_unlocked),
    );
    out.insert(
        "wearDiamondCrown".to_string(),
        Value::Bool(wear_diamond_crown),
    );
    out.insert(
        "diamondRodUnlocked".to_string(),
        Value::Bool(diamond_rod_unlocked),
    );
    out.insert("useDiamondRod".to_string(), Value::Bool(use_diamond_rod));
    out.insert("dexCounts".to_string(), Value::Object(dex_counts));

    Value::Object(out)
}

fn extract_knitting_seconds(obj: &Map<String, Value>) -> f64 {
    let total = obj
        .get("totalSeconds")
        .map(value_to_nonneg_f64)
        .unwrap_or(0.0);
    let progress = obj
        .get("progressSeconds")
        .map(value_to_nonneg_f64)
        .unwrap_or(0.0);
    total.max(progress).clamp(0.0, KNITTING_MAX_TOTAL_SECONDS)
}

fn extract_scarf_seconds(obj: &Map<String, Value>) -> f64 {
    obj.get("scarfSeconds")
        .map(value_to_nonneg_f64)
        .unwrap_or(0.0)
        .clamp(0.0, KNITTING_MAX_TOTAL_SECONDS)
}

/// Monotonically merges an incoming knitting state against any existing on-disk state.
///
/// Canonical frontend schema uses `totalSeconds` (unlocking Santa Hat at >= 5400s,
/// allowing post-unlock fun-knitting up to `5400 * 99` seconds) and `scarfSeconds`
/// (unlocking Red Christmas Scarf at >= 5400s independently without retroactively
/// unlocking from legacy post-hat fun-knitting seconds). Also transparently accepts
/// `progressSeconds` as an alias when present (clamping `progressSeconds` at `5400`).
pub fn merge_knitting_json(existing: Option<&Value>, incoming: &Value) -> Value {
    let old_obj = existing.and_then(Value::as_object);
    let new_obj = incoming.as_object();

    let old_sec = old_obj.map(extract_knitting_seconds).unwrap_or(0.0);
    let new_sec = new_obj.map(extract_knitting_seconds).unwrap_or(0.0);
    let merged_sec = old_sec.max(new_sec).clamp(0.0, KNITTING_MAX_TOTAL_SECONDS);

    let old_scarf_sec = old_obj.map(extract_scarf_seconds).unwrap_or(0.0);
    let new_scarf_sec = new_obj.map(extract_scarf_seconds).unwrap_or(0.0);
    let merged_scarf_sec = old_scarf_sec
        .max(new_scarf_sec)
        .clamp(0.0, KNITTING_MAX_TOTAL_SECONDS);

    let old_sessions = old_obj.map(|o| json_u64(o, "sessionsCount")).unwrap_or(0);
    let new_sessions = new_obj.map(|o| json_u64(o, "sessionsCount")).unwrap_or(0);
    let merged_sessions = old_sessions.max(new_sessions);

    let old_unlocked = old_obj
        .and_then(|o| json_bool(o, "santaHatUnlocked"))
        .unwrap_or(false)
        || old_sec >= KNITTING_TARGET_SECONDS;
    let new_unlocked = new_obj
        .and_then(|o| json_bool(o, "santaHatUnlocked"))
        .unwrap_or(false)
        || new_sec >= KNITTING_TARGET_SECONDS;
    let santa_hat_unlocked = old_unlocked || new_unlocked || merged_sec >= KNITTING_TARGET_SECONDS;

    let old_dismissed = old_obj
        .and_then(|o| json_bool(o, "santaHatBubbleDismissed"))
        .unwrap_or(false);
    let new_dismissed = new_obj
        .and_then(|o| json_bool(o, "santaHatBubbleDismissed"))
        .unwrap_or(false);
    let santa_hat_bubble_dismissed = santa_hat_unlocked && (old_dismissed || new_dismissed);

    let old_scarf_unlocked = old_obj
        .and_then(|o| json_bool(o, "christmasScarfUnlocked"))
        .unwrap_or(false)
        || old_scarf_sec >= KNITTING_TARGET_SECONDS;
    let new_scarf_unlocked = new_obj
        .and_then(|o| json_bool(o, "christmasScarfUnlocked"))
        .unwrap_or(false)
        || new_scarf_sec >= KNITTING_TARGET_SECONDS;
    let christmas_scarf_unlocked =
        old_scarf_unlocked || new_scarf_unlocked || merged_scarf_sec >= KNITTING_TARGET_SECONDS;

    let old_scarf_dismissed = old_obj
        .and_then(|o| json_bool(o, "christmasScarfBubbleDismissed"))
        .unwrap_or(false);
    let new_scarf_dismissed = new_obj
        .and_then(|o| json_bool(o, "christmasScarfBubbleDismissed"))
        .unwrap_or(false);
    let christmas_scarf_bubble_dismissed =
        christmas_scarf_unlocked && (old_scarf_dismissed || new_scarf_dismissed);

    let existing_has_progress = old_sec > 0.0
        || old_unlocked
        || old_scarf_sec > 0.0
        || old_scarf_unlocked
        || old_sessions > 0;
    let incoming_is_unhydrated_default = match new_obj {
        None => true,
        Some(inc) => {
            let has_progress_keys = inc.is_empty()
                || inc.contains_key("totalSeconds")
                || inc.contains_key("progressSeconds")
                || inc.contains_key("santaHatUnlocked")
                || inc.contains_key("scarfSeconds")
                || inc.contains_key("christmasScarfUnlocked")
                || inc.contains_key("sessionsCount");
            has_progress_keys
                && new_sec == 0.0
                && !new_unlocked
                && new_scarf_sec == 0.0
                && !new_scarf_unlocked
                && new_sessions == 0
                && json_bool(inc, "wearSantaHat") != Some(true)
                && json_bool(inc, "santaHatBubbleDismissed") != Some(true)
                && json_bool(inc, "wearChristmasScarf") != Some(true)
                && json_bool(inc, "christmasScarfBubbleDismissed") != Some(true)
                && json_bool(inc, "enabled") != Some(false)
        }
    };
    let prefer_existing_mutable = existing_has_progress && incoming_is_unhydrated_default;

    let mut out = old_obj.cloned().unwrap_or_default();
    if let Some(inc) = new_obj {
        if prefer_existing_mutable {
            for (k, v) in inc {
                out.entry(k.clone()).or_insert_with(|| v.clone());
            }
        } else {
            for (k, v) in inc {
                out.insert(k.clone(), v.clone());
            }
        }
    }

    let old_wear = old_obj.and_then(|o| json_bool(o, "wearSantaHat"));
    let new_wear = new_obj.and_then(|o| json_bool(o, "wearSantaHat"));
    let new_explicitly_locked = new_obj.and_then(|o| json_bool(o, "santaHatUnlocked")) == Some(false)
        && !new_unlocked;
    let wear_santa_hat = if !santa_hat_unlocked {
        false
    } else if prefer_existing_mutable {
        old_wear.unwrap_or(false)
    } else if new_explicitly_locked && old_unlocked {
        // Incoming snapshot came from a profile that had not unlocked the Santa Hat yet.
        old_wear.unwrap_or(false)
    } else {
        new_wear.or(old_wear).unwrap_or(false)
    };

    let old_wear_scarf = old_obj.and_then(|o| json_bool(o, "wearChristmasScarf"));
    let new_wear_scarf = new_obj.and_then(|o| json_bool(o, "wearChristmasScarf"));
    let new_scarf_explicitly_locked = new_obj.and_then(|o| json_bool(o, "christmasScarfUnlocked"))
        == Some(false)
        && !new_scarf_unlocked;
    let wear_christmas_scarf = if !christmas_scarf_unlocked {
        false
    } else if prefer_existing_mutable {
        old_wear_scarf.unwrap_or(false)
    } else if new_scarf_explicitly_locked && old_scarf_unlocked {
        // Incoming snapshot came from a profile that had not unlocked the Christmas Scarf yet.
        old_wear_scarf.unwrap_or(false)
    } else {
        new_wear_scarf.or(old_wear_scarf).unwrap_or(false)
    };

    let enabled = if prefer_existing_mutable {
        old_obj.and_then(|o| json_bool(o, "enabled")).unwrap_or(true)
    } else {
        new_obj
            .and_then(|o| json_bool(o, "enabled"))
            .or_else(|| old_obj.and_then(|o| json_bool(o, "enabled")))
            .unwrap_or(true)
    };

    let had_progress_seconds_key = old_obj
        .map(|o| o.contains_key("progressSeconds"))
        .unwrap_or(false)
        || new_obj
            .map(|o| o.contains_key("progressSeconds"))
            .unwrap_or(false);

    out.insert("enabled".to_string(), Value::Bool(enabled));
    out.insert("totalSeconds".to_string(), f64_to_json_number(merged_sec));
    if had_progress_seconds_key {
        out.insert(
            "progressSeconds".to_string(),
            f64_to_json_number(merged_sec.min(KNITTING_TARGET_SECONDS)),
        );
    }
    out.insert(
        "santaHatUnlocked".to_string(),
        Value::Bool(santa_hat_unlocked),
    );
    out.insert("wearSantaHat".to_string(), Value::Bool(wear_santa_hat));
    out.insert(
        "santaHatBubbleDismissed".to_string(),
        Value::Bool(santa_hat_bubble_dismissed),
    );
    out.insert(
        "scarfSeconds".to_string(),
        f64_to_json_number(merged_scarf_sec),
    );
    out.insert(
        "christmasScarfUnlocked".to_string(),
        Value::Bool(christmas_scarf_unlocked),
    );
    out.insert(
        "wearChristmasScarf".to_string(),
        Value::Bool(wear_christmas_scarf),
    );
    out.insert(
        "christmasScarfBubbleDismissed".to_string(),
        Value::Bool(christmas_scarf_bubble_dismissed),
    );
    out.insert(
        "sessionsCount".to_string(),
        Value::Number(Number::from(merged_sessions)),
    );

    Value::Object(out)
}

fn read_valid_json_file(path: &Path, validator: fn(&Value) -> bool) -> Option<Value> {
    let raw = fs::read_to_string(path).ok()?;
    let trimmed = raw.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return None;
    }
    let val: Value = serde_json::from_str(trimmed).ok()?;
    if validator(&val) {
        Some(val)
    } else {
        None
    }
}

fn load_json_with_backup(path: &Path, validator: fn(&Value) -> bool) -> Option<Value> {
    if let Some(primary) = read_valid_json_file(path, validator) {
        return Some(primary);
    }
    // Primary is missing or corrupt — NEVER delete or overwrite it on read; fall back to `.bak`.
    let bak = backup_path_for(path);
    read_valid_json_file(&bak, validator)
}

fn write_bytes_in_place(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create directory {}: {e}", parent.display()))?;
    }
    let mut f = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(path)
        .map_err(|e| format!("Failed to open {}: {e}", path.display()))?;
    f.write_all(bytes)
        .map_err(|e| format!("Failed to write {}: {e}", path.display()))?;
    let _ = f.sync_all();
    Ok(())
}

#[cfg(not(windows))]
fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create directory {}: {e}", parent.display()))?;
    }
    let write_id = NEXT_WRITE_ID.fetch_add(1, Ordering::Relaxed);
    let tmp = temp_path_for(path, write_id);

    let write_res = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        let _ = f.sync_all();
        Ok(())
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(format!("Failed to write temp file {}: {e}", tmp.display()));
    }

    let mut last_err = None;
    for attempt in 0..3 {
        match fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = Some(e);
                if attempt < 2 {
                    std::thread::sleep(Duration::from_millis(15));
                }
            }
        }
    }

    // Fallback (antivirus/indexer transient rename lock): write directly and clean temp.
    let direct_res = write_bytes_in_place(path, bytes);
    let _ = fs::remove_file(&tmp);
    match direct_res {
        Ok(()) => Ok(()),
        Err(e) => Err(format!(
            "Failed to replace {} (rename err: {:?}; direct write err: {e})",
            path.display(),
            last_err
        )),
    }
}

fn save_json_atomic(
    path: &Path,
    value: &Value,
    validator: fn(&Value) -> bool,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create progress dir {}: {e}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed to serialize progress JSON: {e}"))?;

    let bak = backup_path_for(path);
    // Only back up `path` if it currently parses as valid progress JSON (never overwrite a good `.bak` with corrupt bytes).
    // Write `.bak` in-place while primary is still intact so `.bak` never creates `.tmp` / rename churn (#295).
    if let Some(_valid_prev) = read_valid_json_file(path, validator) {
        if let Ok(prev_bytes) = fs::read(path) {
            let _ = write_bytes_in_place(&bak, &prev_bytes);
        }
    }

    // On Windows (#295), overwrite primary in-place once `.bak` is synced on disk: avoids creating
    // `.tmp` files and `MoveFileExW(MOVEFILE_REPLACE_EXISTING)` that third-party recycle-bin /
    // anti-delete minifilters divert into `$Recycle.Bin`.
    #[cfg(windows)]
    write_bytes_in_place(path, json.as_bytes())?;
    #[cfg(not(windows))]
    atomic_write_bytes(path, json.as_bytes())?;

    // Ensure `.bak` exists even after the very first save so a crash/corruption before save #2 is still recoverable.
    if read_valid_json_file(&bak, validator).is_none() {
        let _ = write_bytes_in_place(&bak, json.as_bytes());
    }
    Ok(())
}

// ============================================================================
// Pure-Rust LevelDB (.ldb SSTable + Snappy + .log WAL + UTF-8/UTF-16LE) Scanner
// ============================================================================

fn read_varint64(buf: &[u8], pos: &mut usize) -> Option<u64> {
    let mut result: u64 = 0;
    let mut shift: u32 = 0;
    while *pos < buf.len() && shift < 64 {
        let b = buf[*pos];
        *pos += 1;
        result |= u64::from(b & 0x7f) << shift;
        if (b & 0x80) == 0 {
            return Some(result);
        }
        shift += 7;
    }
    None
}

fn read_le_usize(buf: &[u8], pos: &mut usize, count: usize) -> Option<usize> {
    if count == 0 || count > 4 || pos.checked_add(count)? > buf.len() {
        return None;
    }
    let mut val: usize = 0;
    for i in 0..count {
        val |= (buf[*pos + i] as usize) << (i * 8);
    }
    *pos += count;
    Some(val)
}

fn snappy_decompress(src: &[u8]) -> Option<Vec<u8>> {
    let mut pos = 0;
    let uncompressed_len = usize::try_from(read_varint64(src, &mut pos)?).ok()?;
    if uncompressed_len > MAX_SNAPPY_BLOCK_BYTES {
        return None;
    }
    let mut out = Vec::with_capacity(uncompressed_len.min(64 * 1024));
    while pos < src.len() {
        let tag = src[pos];
        pos += 1;
        match tag & 0x03 {
            0 => {
                let code = (tag >> 2) as usize;
                let len = if code < 60 {
                    code + 1
                } else {
                    let extra = code - 59;
                    read_le_usize(src, &mut pos, extra)?.checked_add(1)?
                };
                if pos.checked_add(len)? > src.len()
                    || out.len().checked_add(len)? > uncompressed_len
                {
                    return None;
                }
                out.extend_from_slice(&src[pos..pos + len]);
                pos += len;
            }
            1 => {
                let len = (((tag >> 2) & 0x07) as usize) + 4;
                let next = *src.get(pos)?;
                pos += 1;
                let offset = (((tag & 0xe0) as usize) << 3) | (next as usize);
                if offset == 0 || offset > out.len() || out.len().checked_add(len)? > uncompressed_len
                {
                    return None;
                }
                for _ in 0..len {
                    let byte = out[out.len() - offset];
                    out.push(byte);
                }
            }
            2 => {
                let len = ((tag >> 2) as usize) + 1;
                let offset = read_le_usize(src, &mut pos, 2)?;
                if offset == 0 || offset > out.len() || out.len().checked_add(len)? > uncompressed_len
                {
                    return None;
                }
                for _ in 0..len {
                    let byte = out[out.len() - offset];
                    out.push(byte);
                }
            }
            _ => {
                let len = ((tag >> 2) as usize) + 1;
                let offset = read_le_usize(src, &mut pos, 4)?;
                if offset == 0 || offset > out.len() || out.len().checked_add(len)? > uncompressed_len
                {
                    return None;
                }
                for _ in 0..len {
                    let byte = out[out.len() - offset];
                    out.push(byte);
                }
            }
        }
    }
    if out.len() == uncompressed_len {
        Some(out)
    } else {
        None
    }
}

fn read_leveldb_block(bytes: &[u8], offset: u64, size: u64) -> Option<Vec<u8>> {
    let off = usize::try_from(offset).ok()?;
    let sz = usize::try_from(size).ok()?;
    let end = off.checked_add(sz)?;
    let comp_type = *bytes.get(end)?;
    let raw = bytes.get(off..end)?;
    match comp_type {
        0 => Some(raw.to_vec()),
        1 => snappy_decompress(raw),
        _ => None,
    }
}

fn parse_leveldb_block_entries(block: &[u8]) -> Option<Vec<(Vec<u8>, Vec<u8>)>> {
    if block.len() < 4 {
        return None;
    }
    let num_restarts =
        u32::from_le_bytes(block[block.len() - 4..].try_into().ok()?) as usize;
    let restarts_bytes = num_restarts.checked_mul(4)?.checked_add(4)?;
    if restarts_bytes > block.len() {
        return None;
    }
    let entries_end = block.len() - restarts_bytes;
    let mut pos = 0usize;
    let mut prev_key: Vec<u8> = Vec::new();
    let mut entries = Vec::new();

    while pos < entries_end {
        let shared = usize::try_from(read_varint64(block, &mut pos)?).ok()?;
        let non_shared = usize::try_from(read_varint64(block, &mut pos)?).ok()?;
        let val_len = usize::try_from(read_varint64(block, &mut pos)?).ok()?;
        if shared > prev_key.len() {
            return None;
        }
        let key_end = pos.checked_add(non_shared)?;
        let val_end = key_end.checked_add(val_len)?;
        if val_end > entries_end {
            return None;
        }
        let mut full_key = Vec::with_capacity(shared + non_shared);
        full_key.extend_from_slice(&prev_key[..shared]);
        full_key.extend_from_slice(&block[pos..key_end]);
        let val = block[key_end..val_end].to_vec();
        prev_key = full_key.clone();
        entries.push((full_key, val));
        pos = val_end;
    }
    Some(entries)
}

fn encode_utf16le(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() * 2);
    for u in s.encode_utf16() {
        out.extend_from_slice(&u.to_le_bytes());
    }
    out
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn parse_chromium_localstorage_value_as_json(val: &[u8]) -> Option<Value> {
    if val.is_empty() {
        return None;
    }
    // Chromium prefixes LocalStorage values with 0x01 (Latin-1/UTF-8) or 0x00 (UTF-16LE).
    if val[0] == 0x01 {
        if let Ok(v) = serde_json::from_slice::<Value>(&val[1..]) {
            if v.is_object() {
                return Some(v);
            }
        }
    } else if val[0] == 0x00 && (val.len() - 1) % 2 == 0 {
        let units: Vec<u16> = val[1..]
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        if let Ok(s) = String::from_utf16(&units) {
            if let Ok(v) = serde_json::from_str::<Value>(&s) {
                if v.is_object() {
                    return Some(v);
                }
            }
        }
    }
    if let Ok(v) = serde_json::from_slice::<Value>(val) {
        if v.is_object() {
            return Some(v);
        }
    }
    if val.len() >= 4 && val.len() % 2 == 0 {
        let units: Vec<u16> = val
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        if let Ok(s) = String::from_utf16(&units) {
            if let Ok(v) = serde_json::from_str::<Value>(&s) {
                if v.is_object() {
                    return Some(v);
                }
            }
        }
    }
    None
}

fn extract_from_sstable(bytes: &[u8], marker_utf8: &[u8], marker_utf16: &[u8]) -> Option<Vec<Value>> {
    if bytes.len() < 48 {
        return None;
    }
    let footer = &bytes[bytes.len() - 48..];
    let magic = u64::from_le_bytes(footer[40..48].try_into().ok()?);
    if magic != LEVELDB_TABLE_MAGIC {
        return None;
    }
    let mut fp = 0usize;
    let _meta_off = read_varint64(footer, &mut fp)?;
    let _meta_sz = read_varint64(footer, &mut fp)?;
    let idx_off = read_varint64(footer, &mut fp)?;
    let idx_sz = read_varint64(footer, &mut fp)?;

    let idx_block = read_leveldb_block(bytes, idx_off, idx_sz)?;
    let idx_entries = parse_leveldb_block_entries(&idx_block)?;

    let mut sequenced: Vec<(u64, Value)> = Vec::new();
    for (_k, handle) in idx_entries {
        let mut hp = 0usize;
        let Some(data_off) = read_varint64(&handle, &mut hp) else {
            continue;
        };
        let Some(data_sz) = read_varint64(&handle, &mut hp) else {
            continue;
        };
        let Some(data_block) = read_leveldb_block(bytes, data_off, data_sz) else {
            continue;
        };
        let Some(data_entries) = parse_leveldb_block_entries(&data_block) else {
            continue;
        };
        for (internal_key, val) in data_entries {
            if internal_key.len() < 8 {
                continue;
            }
            let tag_offset = internal_key.len() - 8;
            let tag = u64::from_le_bytes(internal_key[tag_offset..].try_into().ok()?);
            let value_type = tag & 0xff;
            if value_type == 0 {
                // LevelDB deletion tombstone
                continue;
            }
            let seq = tag >> 8;
            let user_key = &internal_key[..tag_offset];
            let matches_marker = find_subslice(user_key, marker_utf8).is_some()
                || (!marker_utf16.is_empty() && find_subslice(user_key, marker_utf16).is_some());
            if !matches_marker {
                continue;
            }
            if let Some(parsed) = parse_chromium_localstorage_value_as_json(&val) {
                sequenced.push((seq, parsed));
            }
        }
    }

    // Sort ascending by LevelDB sequence number (oldest -> newest) so folding applies latest toggles last.
    sequenced.sort_by_key(|(seq, _)| *seq);
    Some(sequenced.into_iter().map(|(_, v)| v).collect())
}

/// Reassembles LevelDB WAL (`.log`) logical records across 32 KiB physical block boundaries.
fn reassemble_leveldb_wal_records(bytes: &[u8]) -> Option<Vec<u8>> {
    if bytes.len() <= LEVELDB_LOG_BLOCK_SIZE {
        return None;
    }
    let mut out = Vec::new();
    let mut current_fragment = Vec::new();
    let mut in_fragment = false;
    let mut valid_records = 0usize;

    let mut block_start = 0usize;
    while block_start < bytes.len() {
        let block_end = (block_start + LEVELDB_LOG_BLOCK_SIZE).min(bytes.len());
        let mut pos = block_start;
        while pos + 7 <= block_end {
            let len = u16::from_le_bytes([bytes[pos + 4], bytes[pos + 5]]) as usize;
            let rec_type = bytes[pos + 6];
            if rec_type == 0 && len == 0 {
                // Zero-padded trailer at end of 32 KiB block
                break;
            }
            if !(1..=4).contains(&rec_type) || pos + 7 + len > block_end {
                return None;
            }
            let payload = &bytes[pos + 7..pos + 7 + len];
            pos += 7 + len;
            match rec_type {
                1 => {
                    // Full record
                    in_fragment = false;
                    current_fragment.clear();
                    out.extend_from_slice(payload);
                    out.push(0);
                    valid_records += 1;
                }
                2 => {
                    // First fragment
                    current_fragment.clear();
                    current_fragment.extend_from_slice(payload);
                    in_fragment = true;
                }
                3 => {
                    // Middle fragment
                    if in_fragment {
                        current_fragment.extend_from_slice(payload);
                    }
                }
                4 => {
                    // Last fragment
                    if in_fragment {
                        current_fragment.extend_from_slice(payload);
                        out.extend_from_slice(&current_fragment);
                        out.push(0);
                        current_fragment.clear();
                        in_fragment = false;
                        valid_records += 1;
                    }
                }
                _ => {}
            }
        }
        block_start = block_end;
    }

    if valid_records > 0 {
        Some(out)
    } else {
        None
    }
}

fn extract_balanced_utf8_json(slice: &[u8]) -> Option<(Value, usize)> {
    if slice.first() != Some(&b'{') {
        return None;
    }
    let limit = slice.len().min(MAX_JSON_SCAN_BYTES);
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;

    for (i, &b) in slice[..limit].iter().enumerate() {
        if in_string {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_string = false;
            }
        } else {
            match b {
                b'"' => in_string = true,
                b'{' => depth += 1,
                b'}' => {
                    depth = depth.checked_sub(1)?;
                    if depth == 0 {
                        let end = i + 1;
                        let val: Value = serde_json::from_slice(&slice[..end]).ok()?;
                        if val.is_object() {
                            return Some((val, end));
                        }
                        return None;
                    }
                }
                _ => {}
            }
        }
    }
    None
}

fn extract_balanced_utf16le_json(slice: &[u8]) -> Option<(Value, usize)> {
    if slice.len() < 4 || slice[0] != b'{' || slice[1] != 0 {
        return None;
    }
    let max_bytes = slice.len().min(MAX_JSON_SCAN_BYTES * 2);
    let mut units: Vec<u16> = Vec::with_capacity(256);
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;

    let mut i = 0usize;
    while i + 1 < max_bytes {
        let u = u16::from_le_bytes([slice[i], slice[i + 1]]);
        i += 2;
        units.push(u);
        if in_string {
            if escaped {
                escaped = false;
            } else if u == u16::from(b'\\') {
                escaped = true;
            } else if u == u16::from(b'"') {
                in_string = false;
            }
        } else if u == u16::from(b'"') {
            in_string = true;
        } else if u == u16::from(b'{') {
            depth += 1;
        } else if u == u16::from(b'}') {
            depth = depth.checked_sub(1)?;
            if depth == 0 {
                let s = String::from_utf16(&units).ok()?;
                let val: Value = serde_json::from_str(&s).ok()?;
                if val.is_object() {
                    return Some((val, i));
                }
                return None;
            }
        }
    }
    None
}

fn scan_raw_bytes_for_marker(
    bytes: &[u8],
    needle: &[u8],
    prefer_utf16_value: bool,
    out: &mut Vec<(usize, Value)>,
) {
    if needle.is_empty() || bytes.len() < needle.len() {
        return;
    }
    let mut cursor = 0usize;
    while cursor + needle.len() <= bytes.len() {
        let Some(rel) = find_subslice(&bytes[cursor..], needle) else {
            break;
        };
        let match_pos = cursor + rel;
        let after = match_pos + needle.len();
        let search_end = (after + MAX_MARKER_TO_BRACE_GAP).min(bytes.len());
        let mut matched_end: Option<usize> = None;

        for pos in after..search_end {
            if bytes[pos] != b'{' {
                continue;
            }
            let is_utf16_brace = pos + 1 < bytes.len() && bytes[pos + 1] == 0;
            if prefer_utf16_value || is_utf16_brace {
                if let Some((val, consumed)) = extract_balanced_utf16le_json(&bytes[pos..]) {
                    out.push((match_pos, val));
                    matched_end = Some(pos + consumed);
                    break;
                }
            }
            if let Some((val, consumed)) = extract_balanced_utf8_json(&bytes[pos..]) {
                out.push((match_pos, val));
                matched_end = Some(pos + consumed);
                break;
            }
        }

        cursor = matched_end.unwrap_or(after);
    }
}

fn scan_raw_bytes_ordered(bytes: &[u8], marker_utf8: &[u8], marker_utf16: &[u8]) -> Vec<Value> {
    let mut positioned: Vec<(usize, Value)> = Vec::new();
    scan_raw_bytes_for_marker(bytes, marker_utf8, false, &mut positioned);
    scan_raw_bytes_for_marker(bytes, marker_utf16, true, &mut positioned);
    positioned.sort_by_key(|(offset, _)| *offset);
    positioned.into_iter().map(|(_, v)| v).collect()
}

/// Extracts all valid JSON objects stored under `marker` (e.g. `"kurocat_fishing_v1"` or
/// `"kurocat_knitting_v1"`) from raw Chromium/WebView2 LevelDB `.ldb` or `.log` bytes.
///
/// Handles:
/// - Snappy-compressed and uncompressed LevelDB `.ldb` SSTables (sorted oldest -> newest by seq)
/// - Multi-block LevelDB `.log` WAL files (reassembling records across 32 KiB boundaries)
/// - Arbitrary UTF-8 and UTF-16LE buffers surrounded by arbitrary binary garbage bytes
pub fn extract_json_objects_from_leveldb_bytes(bytes: &[u8], marker: &str) -> Vec<Value> {
    if bytes.is_empty() || marker.is_empty() {
        return Vec::new();
    }
    let marker_utf8 = marker.as_bytes();
    let marker_utf16 = encode_utf16le(marker);

    // Pass 1: Structured LevelDB SSTable (.ldb) with pure-Rust Snappy decompression.
    if let Some(sstable_values) = extract_from_sstable(bytes, marker_utf8, &marker_utf16) {
        if !sstable_values.is_empty() {
            return sstable_values;
        }
    }

    // Pass 2: LevelDB WAL (.log) record reassembly for multi-block files (> 32 KiB).
    if let Some(reassembled) = reassemble_leveldb_wal_records(bytes) {
        let wal_out = scan_raw_bytes_ordered(&reassembled, marker_utf8, &marker_utf16);
        if !wal_out.is_empty() {
            return wal_out;
        }
    }

    // Pass 3: Direct UTF-8 & UTF-16LE marker + balanced JSON scan over raw bytes (byte-offset ordered).
    scan_raw_bytes_ordered(bytes, marker_utf8, &marker_utf16)
}

#[cfg(any(windows, test))]
fn collect_leveldb_dirs_for_profile_roots(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    let mut dirs = Vec::new();
    for root in roots {
        for candidate in [
            root.join("Default").join("Local Storage").join("leveldb"),
            root.join("EBWebView")
                .join("Default")
                .join("Local Storage")
                .join("leveldb"),
        ] {
            if candidate.is_dir() && seen.insert(candidate.clone()) {
                dirs.push(candidate);
            }
        }
    }
    dirs
}

#[cfg(windows)]
fn legacy_webview2_leveldb_dirs() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        roots.push(local_app_data.join("com.kurocat.pet").join("EBWebView"));
        roots.push(local_app_data.join("com.kurocat.pet").join("EBWebView-Admin"));
        roots.push(local_app_data.join("KuroCat").join("EBWebView-Win7"));
    }
    if let Some(roaming_app_data) = std::env::var_os("APPDATA").map(PathBuf::from) {
        roots.push(roaming_app_data.join("com.kurocat.pet").join("EBWebView"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            roots.push(exe_dir.join("WebView2Data"));
            roots.push(exe_dir.join("WebView2Data-Admin"));
        }
    }
    collect_leveldb_dirs_for_profile_roots(&roots)
}

#[cfg(any(windows, test))]
fn recover_from_leveldb_dirs(
    dirs: &[PathBuf],
    storage_key: &str,
    validator: fn(&Value) -> bool,
    merger: fn(Option<&Value>, &Value) -> Value,
) -> Option<Value> {
    let mut files: Vec<(u128, u8, String, PathBuf)> = Vec::new();
    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase());
            let ext_rank = match ext.as_deref() {
                Some("ldb") | Some("sst") => 0u8,
                Some("log") => 1u8,
                _ => continue,
            };
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.len() == 0 || meta.len() > MAX_LEVELDB_FILE_BYTES {
                continue;
            }
            let mtime_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis())
                .unwrap_or(0);
            let name = entry.file_name().to_string_lossy().to_string();
            files.push((mtime_ms, ext_rank, name, path));
        }
    }

    // Fold oldest -> newest across profiles so monotonic counters/unlocks unite while newest
    // user preferences (`wearCrown`, `useGoldRod`, `treatBag`, `wearSantaHat`) win.
    files.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));

    let mut merged: Option<Value> = None;
    for (_, _, _, path) in files {
        let Ok(bytes) = fs::read(&path) else {
            continue;
        };
        for candidate in extract_json_objects_from_leveldb_bytes(&bytes, storage_key) {
            if !validator(&candidate) {
                continue;
            }
            merged = Some(merger(merged.as_ref(), &candidate));
        }
    }
    merged
}

#[cfg(windows)]
fn recover_legacy_webview2_local_storage(
    storage_key: &str,
    validator: fn(&Value) -> bool,
    merger: fn(Option<&Value>, &Value) -> Value,
) -> Option<Value> {
    let dirs = legacy_webview2_leveldb_dirs();
    if dirs.is_empty() {
        return None;
    }
    recover_from_leveldb_dirs(&dirs, storage_key, validator, merger)
}

// ============================================================================
// Public Load / Save APIs (Path-parameterized internals for unit testing)
// ============================================================================

fn load_fishing_state_at(path: &Path, allow_legacy_recovery: bool) -> Option<Value> {
    if let Some(on_disk) = load_json_with_backup(path, is_valid_fishing_json) {
        return Some(merge_fishing_json(None, &on_disk));
    }
    #[cfg(windows)]
    if allow_legacy_recovery {
        FISHING_LEGACY_CHECKED.store(true, Ordering::Relaxed);
        if let Some(recovered) = recover_legacy_webview2_local_storage(
            FISHING_STORAGE_KEY,
            is_valid_fishing_json,
            merge_fishing_json,
        ) {
            // Only persist automatically if neither primary nor `.bak` exists (never overwrite corrupt files).
            if !path.exists() && !backup_path_for(path).exists() {
                let _ = save_json_atomic(path, &recovered, is_valid_fishing_json);
            }
            return Some(recovered);
        }
    }
    #[cfg(not(windows))]
    let _ = allow_legacy_recovery;
    None
}

fn save_fishing_state_at(
    path: &Path,
    incoming: &Value,
    allow_legacy_recovery: bool,
) -> Result<Value, String> {
    let mut existing = load_json_with_backup(path, is_valid_fishing_json);
    #[cfg(windows)]
    if existing.is_none()
        && allow_legacy_recovery
        && !FISHING_LEGACY_CHECKED.swap(true, Ordering::Relaxed)
        && !path.exists()
        && !backup_path_for(path).exists()
    {
        existing = recover_legacy_webview2_local_storage(
            FISHING_STORAGE_KEY,
            is_valid_fishing_json,
            merge_fishing_json,
        );
    }
    #[cfg(not(windows))]
    let _ = allow_legacy_recovery;

    let merged = merge_fishing_json(existing.as_ref(), incoming);
    if read_valid_json_file(path, is_valid_fishing_json).as_ref() == Some(&merged)
        && backup_path_for(path).exists()
    {
        return Ok(merged);
    }
    save_json_atomic(path, &merged, is_valid_fishing_json)?;
    Ok(merged)
}

fn load_knitting_state_at(path: &Path, allow_legacy_recovery: bool) -> Option<Value> {
    if let Some(on_disk) = load_json_with_backup(path, is_valid_knitting_json) {
        return Some(merge_knitting_json(None, &on_disk));
    }
    #[cfg(windows)]
    if allow_legacy_recovery {
        KNITTING_LEGACY_CHECKED.store(true, Ordering::Relaxed);
        if let Some(recovered) = recover_legacy_webview2_local_storage(
            KNITTING_STORAGE_KEY,
            is_valid_knitting_json,
            merge_knitting_json,
        ) {
            if !path.exists() && !backup_path_for(path).exists() {
                let _ = save_json_atomic(path, &recovered, is_valid_knitting_json);
            }
            return Some(recovered);
        }
    }
    #[cfg(not(windows))]
    let _ = allow_legacy_recovery;
    None
}

fn save_knitting_state_at(
    path: &Path,
    incoming: &Value,
    allow_legacy_recovery: bool,
) -> Result<Value, String> {
    let mut existing = load_json_with_backup(path, is_valid_knitting_json);
    #[cfg(windows)]
    if existing.is_none()
        && allow_legacy_recovery
        && !KNITTING_LEGACY_CHECKED.swap(true, Ordering::Relaxed)
        && !path.exists()
        && !backup_path_for(path).exists()
    {
        existing = recover_legacy_webview2_local_storage(
            KNITTING_STORAGE_KEY,
            is_valid_knitting_json,
            merge_knitting_json,
        );
    }
    #[cfg(not(windows))]
    let _ = allow_legacy_recovery;

    let merged = merge_knitting_json(existing.as_ref(), incoming);
    if read_valid_json_file(path, is_valid_knitting_json).as_ref() == Some(&merged)
        && backup_path_for(path).exists()
    {
        return Ok(merged);
    }
    save_json_atomic(path, &merged, is_valid_knitting_json)?;
    Ok(merged)
}

/// Loads durable fishing progress from `<app_data_dir>/fishing.json` (with `.bak` fallback
/// and read-only legacy Windows WebView2 LevelDB rescue on first migration).
pub fn load_fishing_state() -> Option<Value> {
    let _guard = fishing_lock().lock().unwrap_or_else(|e| e.into_inner());
    load_fishing_state_at(&fishing_path(), true)
}

/// Monotonically merges `incoming` with existing on-disk fishing progress, writes atomically
/// with `.bak` backup, and returns the canonical merged JSON value.
pub fn save_fishing_state(incoming: &Value) -> Result<Value, String> {
    let _guard = fishing_lock().lock().unwrap_or_else(|e| e.into_inner());
    save_fishing_state_at(&fishing_path(), incoming, true)
}

/// Loads durable knitting progress from `<app_data_dir>/knitting.json` (with `.bak` fallback
/// and read-only legacy Windows WebView2 LevelDB rescue on first migration).
pub fn load_knitting_state() -> Option<Value> {
    let _guard = knitting_lock().lock().unwrap_or_else(|e| e.into_inner());
    load_knitting_state_at(&knitting_path(), true)
}

/// Monotonically merges `incoming` with existing on-disk knitting progress, writes atomically
/// with `.bak` backup, and returns the canonical merged JSON value.
pub fn save_knitting_state(incoming: &Value) -> Result<Value, String> {
    let _guard = knitting_lock().lock().unwrap_or_else(|e| e.into_inner());
    save_knitting_state_at(&knitting_path(), incoming, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn make_temp_dir(label: &str) -> PathBuf {
        static NEXT_DIR: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT_DIR.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "kurocat_progress_test_{}_{}_{}",
            label,
            std::process::id(),
            id
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    #[test]
    fn merge_fishing_preserves_progress_against_unhydrated_default_and_honors_hydrated_actions() {
        let existing = json!({
            "active": false,
            "ruleMode": "focus",
            "playMode": "manual",
            "reelMode": "bar",
            "sceneId": "boat",
            "typingCountEnabled": true,
            "keysPerCast": 500,
            "typingProgress": 312,
            "typingTotalKeys": 12812,
            "fishingCasts": 42,
            "caughtCount": 27,
            "perfectCount": 14,
            "luckyCastsLeft": 2,
            "ingredients": { "chicken": 0, "salmon": 0, "lobster": 0 },
            "treatBag": { "chicken": 9, "salmon": 5, "lobster": 4 },
            "crownUnlocked": true,
            "wearCrown": true,
            "goldRodUnlocked": true,
            "useGoldRod": true,
            "dexCounts": { "drumstick": 12, "salmon": 8, "lobster": 6, "crown": 1 }
        });

        let unhydrated_default = json!({
            "active": false,
            "ruleMode": "casual",
            "playMode": "companion",
            "reelMode": "bar",
            "sceneId": "boat",
            "typingCountEnabled": false,
            "keysPerCast": 500,
            "typingProgress": 0,
            "typingTotalKeys": 0,
            "fishingCasts": 5,
            "caughtCount": 0,
            "perfectCount": 0,
            "luckyCastsLeft": 0,
            "ingredients": { "chicken": 0, "salmon": 0, "lobster": 0 },
            "treatBag": { "chicken": 2, "salmon": 2, "lobster": 2 },
            "crownUnlocked": false,
            "wearCrown": false,
            "goldRodUnlocked": false,
            "useGoldRod": false,
            "dexCounts": { "drumstick": 0, "salmon": 0, "lobster": 0, "crown": 0 }
        });

        // 1. Unhydrated startup default must NOT wipe unlocks, counts, treats, or wear prefs.
        let rescued = merge_fishing_json(Some(&existing), &unhydrated_default);
        assert_eq!(rescued["crownUnlocked"].as_bool(), Some(true));
        assert_eq!(rescued["wearCrown"].as_bool(), Some(true));
        assert_eq!(rescued["goldRodUnlocked"].as_bool(), Some(true));
        assert_eq!(rescued["useGoldRod"].as_bool(), Some(true));
        assert_eq!(rescued["caughtCount"].as_u64(), Some(27));
        assert_eq!(rescued["perfectCount"].as_u64(), Some(14));
        assert_eq!(rescued["typingTotalKeys"].as_u64(), Some(12812));
        assert_eq!(rescued["fishingCasts"].as_u64(), Some(42));
        assert_eq!(rescued["ruleMode"].as_str(), Some("focus"));
        assert_eq!(rescued["typingCountEnabled"].as_bool(), Some(true));
        assert_eq!(rescued["treatBag"]["chicken"].as_u64(), Some(9));
        assert_eq!(rescued["treatBag"]["lobster"].as_u64(), Some(4));
        assert_eq!(rescued["dexCounts"]["crown"].as_u64(), Some(1));
        assert_eq!(rescued["dexCounts"]["drumstick"].as_u64(), Some(12));

        // 2. Hydrated user legitimately unequips crown, disables gold rod, switches to casual,
        //    and consumes 1 lobster treat.
        let hydrated_action = json!({
            "active": true,
            "ruleMode": "casual",
            "playMode": "companion",
            "typingProgress": 312,
            "typingTotalKeys": 12812,
            "fishingCasts": 41,
            "caughtCount": 27,
            "perfectCount": 14,
            "luckyCastsLeft": 3,
            "treatBag": { "chicken": 9, "salmon": 5, "lobster": 3 },
            "crownUnlocked": true,
            "wearCrown": false,
            "goldRodUnlocked": true,
            "useGoldRod": false,
            "dexCounts": { "drumstick": 12, "salmon": 8, "lobster": 6, "crown": 1 }
        });
        let updated = merge_fishing_json(Some(&rescued), &hydrated_action);
        assert_eq!(updated["active"].as_bool(), Some(false));
        assert_eq!(updated["crownUnlocked"].as_bool(), Some(true));
        assert_eq!(updated["wearCrown"].as_bool(), Some(false));
        assert_eq!(updated["goldRodUnlocked"].as_bool(), Some(true));
        assert_eq!(updated["useGoldRod"].as_bool(), Some(false));
        assert_eq!(updated["ruleMode"].as_str(), Some("casual"));
        assert_eq!(updated["typingCountEnabled"].as_bool(), Some(false));
        assert_eq!(updated["treatBag"]["lobster"].as_u64(), Some(3));
        assert_eq!(updated["luckyCastsLeft"].as_u64(), Some(3));
    }

    #[test]
    fn merge_fishing_infers_crown_and_gold_rod_from_dex_counts() {
        let dex_only = json!({
            "caughtCount": 4,
            "crownUnlocked": false,
            "wearCrown": false,
            "goldRodUnlocked": false,
            "useGoldRod": false,
            "dexCounts": { "drumstick": 2, "salmon": 1, "lobster": 0, "crown": 1 }
        });
        let merged = merge_fishing_json(None, &dex_only);
        assert_eq!(merged["dexCounts"]["crown"].as_u64(), Some(1));
        assert_eq!(merged["crownUnlocked"].as_bool(), Some(true));
        assert_eq!(merged["goldRodUnlocked"].as_bool(), Some(true));
        assert_eq!(merged["useGoldRod"].as_bool(), Some(true));
    }

    #[test]
    fn merge_knitting_is_monotonic_and_guards_unhydrated_default() {
        let existing = json!({
            "enabled": false,
            "totalSeconds": 5620.5,
            "santaHatUnlocked": true,
            "wearSantaHat": true,
            "santaHatBubbleDismissed": true,
            "sessionsCount": 6
        });

        let unhydrated_default = json!({
            "enabled": true,
            "totalSeconds": 0,
            "santaHatUnlocked": false,
            "wearSantaHat": false,
            "santaHatBubbleDismissed": false,
            "sessionsCount": 0
        });

        // Unhydrated default must not reset totalSeconds, unlock, wearSantaHat, or enabled=false.
        let preserved = merge_knitting_json(Some(&existing), &unhydrated_default);
        assert_eq!(preserved["santaHatUnlocked"].as_bool(), Some(true));
        assert_eq!(preserved["wearSantaHat"].as_bool(), Some(true));
        assert_eq!(preserved["santaHatBubbleDismissed"].as_bool(), Some(true));
        assert_eq!(preserved["enabled"].as_bool(), Some(false));
        assert_eq!(preserved["sessionsCount"].as_u64(), Some(6));
        assert!((preserved["totalSeconds"].as_f64().unwrap() - 5620.5).abs() < 1e-6);

        // Hydrated user explicitly un-equips Santa Hat & advances sessionsCount.
        let hydrated_unequip = json!({
            "enabled": true,
            "totalSeconds": 3000,
            "santaHatUnlocked": true,
            "wearSantaHat": false,
            "santaHatBubbleDismissed": false,
            "sessionsCount": 8
        });
        let updated = merge_knitting_json(Some(&preserved), &hydrated_unequip);
        assert_eq!(updated["santaHatUnlocked"].as_bool(), Some(true));
        assert_eq!(updated["wearSantaHat"].as_bool(), Some(false));
        assert_eq!(updated["santaHatBubbleDismissed"].as_bool(), Some(true));
        assert_eq!(updated["enabled"].as_bool(), Some(true));
        assert_eq!(updated["sessionsCount"].as_u64(), Some(8));
        assert!((updated["totalSeconds"].as_f64().unwrap() - 5620.5).abs() < 1e-6);

        // Auto-unlocks at 5400s and supports legacy `progressSeconds` alias capped at 5400.
        let via_alias = json!({
            "progressSeconds": 6200,
            "santaHatUnlocked": false,
            "wearSantaHat": true,
            "sessionsCount": 2
        });
        let aliased = merge_knitting_json(None, &via_alias);
        assert_eq!(aliased["santaHatUnlocked"].as_bool(), Some(true));
        assert_eq!(aliased["wearSantaHat"].as_bool(), Some(true));
        assert_eq!(aliased["totalSeconds"].as_u64(), Some(6200));
        assert_eq!(aliased["progressSeconds"].as_u64(), Some(5400));
    }

    #[test]
    fn extract_json_objects_recovers_utf8_and_utf16le_from_binary_garbage() {
        let utf8_json = r#"{"caughtCount":19,"crownUnlocked":true,"wearCrown":true,"goldRodUnlocked":true,"dexCounts":{"drumstick":10,"salmon":5,"lobster":3,"crown":1}}"#;
        let utf16_json = r#"{"caughtCount":24,"crownUnlocked":true,"wearCrown":false,"goldRodUnlocked":true,"dexCounts":{"drumstick":12,"salmon":7,"lobster":4,"crown":1}}"#;

        let mut buf: Vec<u8> = Vec::new();
        // Leading random binary garbage including stray '{' bytes
        buf.extend_from_slice(&[0xFF, 0x00, 0x7B, 0xDE, 0xAD, 0xBE, 0xEF, 0x01]);
        // UTF-8 Chromium LocalStorage record (with stray 0x7B inside header gap!)
        buf.extend_from_slice(b"_http://tauri.localhost\x00\x01kurocat_fishing_v1");
        buf.extend_from_slice(&[0xAA, 0x01]);
        buf.extend_from_slice(utf8_json.as_bytes());
        // Middle binary garbage
        buf.extend_from_slice(&[0x00, 0x01, 0x02, 0x7D, 0xFE, 0xCA, 0x11, 0x22]);
        // UTF-16LE key + UTF-16LE JSON payload
        buf.extend_from_slice(&encode_utf16le("kurocat_fishing_v1"));
        buf.extend_from_slice(&[0x05, 0x00]);
        buf.extend_from_slice(&encode_utf16le(utf16_json));
        // UTF-8 key + UTF-16LE JSON payload (Chromium mixed encoding)
        let mixed_json = r#"{"caughtCount":30,"crownUnlocked":true,"dexCounts":{"crown":2}}"#;
        buf.extend_from_slice(&[0x99, 0x88]);
        buf.extend_from_slice(b"kurocat_fishing_v1\x03\x00");
        buf.extend_from_slice(&encode_utf16le(mixed_json));
        buf.extend_from_slice(&[0xFF, 0xFF, 0x00]);

        let recovered = extract_json_objects_from_leveldb_bytes(&buf, FISHING_STORAGE_KEY);
        assert_eq!(recovered.len(), 3, "should recover UTF-8, UTF-16LE, and mixed records");
        assert_eq!(recovered[0]["caughtCount"].as_u64(), Some(19));
        assert_eq!(recovered[0]["wearCrown"].as_bool(), Some(true));
        assert_eq!(recovered[1]["caughtCount"].as_u64(), Some(24));
        assert_eq!(recovered[1]["wearCrown"].as_bool(), Some(false));
        assert_eq!(recovered[2]["caughtCount"].as_u64(), Some(30));
        assert_eq!(recovered[2]["dexCounts"]["crown"].as_u64(), Some(2));
    }

    #[test]
    fn extract_json_objects_decompresses_snappy_leveldb_sstable() {
        fn push_varint(out: &mut Vec<u8>, mut v: u64) {
            loop {
                let mut b = (v & 0x7f) as u8;
                v >>= 7;
                if v != 0 {
                    b |= 0x80;
                }
                out.push(b);
                if v == 0 {
                    break;
                }
            }
        }
        fn build_block(entries: &[(&[u8], &[u8])]) -> Vec<u8> {
            let mut blk = Vec::new();
            for (k, v) in entries {
                push_varint(&mut blk, 0);
                push_varint(&mut blk, k.len() as u64);
                push_varint(&mut blk, v.len() as u64);
                blk.extend_from_slice(k);
                blk.extend_from_slice(v);
            }
            blk.extend_from_slice(&0u32.to_le_bytes()); // restart[0] = 0
            blk.extend_from_slice(&1u32.to_le_bytes()); // num_restarts = 1
            blk
        }
        fn snappy_encode_with_literal_and_copy(raw: &[u8]) -> Vec<u8> {
            // Valid Snappy block: varint length + literal chunk(s)
            let mut out = Vec::new();
            push_varint(&mut out, raw.len() as u64);
            let mut pos = 0;
            while pos < raw.len() {
                let chunk = (raw.len() - pos).min(60);
                out.push(((chunk - 1) as u8) << 2);
                out.extend_from_slice(&raw[pos..pos + chunk]);
                pos += chunk;
            }
            out
        }

        let mut key_old = b"_http://tauri.localhost\x00\x01kurocat_fishing_v1".to_vec();
        key_old.extend_from_slice(&((10u64 << 8) | 1u64).to_le_bytes()); // seq=10, Put
        let val_old = b"\x01{\"caughtCount\":5,\"crownUnlocked\":false,\"dexCounts\":{\"crown\":0}}";

        let mut key_new = b"_http://tauri.localhost\x00\x01kurocat_fishing_v1".to_vec();
        key_new.extend_from_slice(&((25u64 << 8) | 1u64).to_le_bytes()); // seq=25, Put
        let val_new = b"\x01{\"caughtCount\":12,\"crownUnlocked\":true,\"wearCrown\":true,\"dexCounts\":{\"crown\":1}}";

        // LevelDB SSTable orders same user key by DESCENDING seq (newest first).
        let data_blk = build_block(&[(&key_new, val_new), (&key_old, val_old)]);
        let comp_data = snappy_encode_with_literal_and_copy(&data_blk);

        let mut sstable = Vec::new();
        let data_off = 0u64;
        let data_sz = comp_data.len() as u64;
        sstable.extend_from_slice(&comp_data);
        sstable.push(1); // kSnappyCompression
        sstable.extend_from_slice(&[0u8; 4]); // crc placeholder

        let mut handle = Vec::new();
        push_varint(&mut handle, data_off);
        push_varint(&mut handle, data_sz);
        let idx_blk = build_block(&[(b"z", &handle)]);
        let idx_off = sstable.len() as u64;
        let idx_sz = idx_blk.len() as u64;
        sstable.extend_from_slice(&idx_blk);
        sstable.push(0); // uncompressed
        sstable.extend_from_slice(&[0u8; 4]);

        let mut footer = Vec::new();
        push_varint(&mut footer, 0); // metaindex offset
        push_varint(&mut footer, 0); // metaindex size
        push_varint(&mut footer, idx_off);
        push_varint(&mut footer, idx_sz);
        footer.resize(40, 0);
        footer.extend_from_slice(&LEVELDB_TABLE_MAGIC.to_le_bytes());
        sstable.extend_from_slice(&footer);

        let extracted = extract_json_objects_from_leveldb_bytes(&sstable, FISHING_STORAGE_KEY);
        assert_eq!(extracted.len(), 2);
        // Sorted ascending by sequence number (oldest first, newest last)!
        assert_eq!(extracted[0]["caughtCount"].as_u64(), Some(5));
        assert_eq!(extracted[1]["caughtCount"].as_u64(), Some(12));
        assert_eq!(extracted[1]["crownUnlocked"].as_bool(), Some(true));
        assert_eq!(extracted[1]["wearCrown"].as_bool(), Some(true));
    }

    #[test]
    fn atomic_save_and_bak_corruption_fallback_preserves_corrupt_primary() {
        let dir = make_temp_dir("atomic_bak");
        let fishing_file = dir.join("fishing.json");
        let fishing_bak = backup_path_for(&fishing_file);

        // Save #1: unlocks crown
        let snap1 = json!({
            "ruleMode": "focus",
            "caughtCount": 18,
            "perfectCount": 9,
            "typingTotalKeys": 4500,
            "treatBag": { "chicken": 6, "salmon": 4, "lobster": 3 },
            "crownUnlocked": true,
            "wearCrown": true,
            "goldRodUnlocked": true,
            "useGoldRod": true,
            "dexCounts": { "drumstick": 10, "salmon": 5, "lobster": 2, "crown": 1 }
        });
        let saved1 = save_fishing_state_at(&fishing_file, &snap1, false).expect("save 1 should succeed");
        assert_eq!(saved1["crownUnlocked"].as_bool(), Some(true));
        assert!(fishing_file.is_file());
        assert!(fishing_bak.is_file());

        // Save #2: advances caughtCount to 22 (now .bak holds snap1, primary holds snap2)
        let snap2 = json!({
            "ruleMode": "focus",
            "caughtCount": 22,
            "perfectCount": 11,
            "typingTotalKeys": 5500,
            "treatBag": { "chicken": 7, "salmon": 4, "lobster": 3 },
            "crownUnlocked": true,
            "wearCrown": true,
            "goldRodUnlocked": true,
            "useGoldRod": true,
            "dexCounts": { "drumstick": 12, "salmon": 6, "lobster": 3, "crown": 1 }
        });
        let saved2 = save_fishing_state_at(&fishing_file, &snap2, false).expect("save 2 should succeed");
        assert_eq!(saved2["caughtCount"].as_u64(), Some(22));

        // Corrupt primary fishing.json (truncated/garbage bytes)
        let corrupt_payload = b"{ \"caughtCount\": 22, TRUNCATED";
        fs::write(&fishing_file, corrupt_payload).expect("corrupt write should succeed");

        // Load must transparently fall back to `.bak` WITHOUT deleting or modifying corrupt primary!
        let recovered = load_fishing_state_at(&fishing_file, false).expect("should fall back to .bak");
        assert_eq!(recovered["crownUnlocked"].as_bool(), Some(true));
        assert_eq!(recovered["caughtCount"].as_u64(), Some(18));
        assert_eq!(
            fs::read(&fishing_file).expect("corrupt file should still exist untouched"),
            corrupt_payload
        );

        // Subsequent unhydrated save while primary is corrupt must merge with `.bak` (NOT wipe!)
        // and must NOT overwrite healthy `.bak` with corrupt bytes!
        let unhydrated = json!({
            "caughtCount": 0,
            "crownUnlocked": false,
            "goldRodUnlocked": false,
            "typingTotalKeys": 0,
            "treatBag": { "chicken": 2, "salmon": 2, "lobster": 2 },
            "dexCounts": { "drumstick": 0, "salmon": 0, "lobster": 0, "crown": 0 }
        });
        let healed = save_fishing_state_at(&fishing_file, &unhydrated, false).expect("heal save should succeed");
        assert_eq!(healed["crownUnlocked"].as_bool(), Some(true));
        assert_eq!(healed["caughtCount"].as_u64(), Some(18));
        assert_eq!(healed["treatBag"]["chicken"].as_u64(), Some(6));

        // Same check for knitting `.bak` fallback
        let knit_file = dir.join("knitting.json");
        let knit_snap = json!({
            "enabled": true,
            "totalSeconds": 5500,
            "santaHatUnlocked": true,
            "wearSantaHat": true,
            "santaHatBubbleDismissed": true,
            "sessionsCount": 4
        });
        save_knitting_state_at(&knit_file, &knit_snap, false).expect("knit save should succeed");
        fs::write(&knit_file, b"not-json").expect("corrupt knit write");
        let knit_loaded = load_knitting_state_at(&knit_file, false).expect("knit .bak fallback");
        assert_eq!(knit_loaded["santaHatUnlocked"].as_bool(), Some(true));
        assert_eq!(knit_loaded["totalSeconds"].as_u64(), Some(5500));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn multi_profile_leveldb_dir_recovery_rescues_crown_from_nested_ebwebview_admin() {
        let dir = make_temp_dir("multi_profile_recovery");
        let std_root = dir.join("EBWebView");
        let admin_root = dir.join("EBWebView-Admin");

        let std_ldb = std_root.join("Default").join("Local Storage").join("leveldb");
        let admin_ldb = admin_root
            .join("EBWebView")
            .join("Default")
            .join("Local Storage")
            .join("leveldb");
        fs::create_dir_all(&std_ldb).unwrap();
        fs::create_dir_all(&admin_ldb).unwrap();

        // Standard profile has 3 catches, no crown.
        let std_log = b"_http://tauri.localhost\x00\x01kurocat_fishing_v1\x01{\"caughtCount\":3,\"crownUnlocked\":false,\"wearCrown\":false,\"dexCounts\":{\"drumstick\":3,\"salmon\":0,\"lobster\":0,\"crown\":0}}";
        fs::write(std_ldb.join("000003.log"), std_log).unwrap();

        // Admin profile (nested EBWebView/Default/...) holds the trapped Golden Crown!
        let admin_log = b"_http://tauri.localhost\x00\x01kurocat_fishing_v1\x01{\"caughtCount\":15,\"crownUnlocked\":true,\"wearCrown\":true,\"goldRodUnlocked\":true,\"useGoldRod\":true,\"treatBag\":{\"chicken\":5,\"salmon\":5,\"lobster\":5},\"dexCounts\":{\"drumstick\":8,\"salmon\":4,\"lobster\":2,\"crown\":1}}";
        fs::write(admin_ldb.join("000004.log"), admin_log).unwrap();

        let leveldb_dirs = collect_leveldb_dirs_for_profile_roots(&[std_root, admin_root]);
        assert_eq!(leveldb_dirs.len(), 2);

        let rescued = recover_from_leveldb_dirs(
            &leveldb_dirs,
            FISHING_STORAGE_KEY,
            is_valid_fishing_json,
            merge_fishing_json,
        )
        .expect("should rescue crown from EBWebView-Admin");

        assert_eq!(rescued["crownUnlocked"].as_bool(), Some(true));
        assert_eq!(rescued["wearCrown"].as_bool(), Some(true));
        assert_eq!(rescued["goldRodUnlocked"].as_bool(), Some(true));
        assert_eq!(rescued["caughtCount"].as_u64(), Some(15));
        assert_eq!(rescued["dexCounts"]["crown"].as_u64(), Some(1));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn merge_knitting_json_tracks_independent_1_5h_christmas_scarf_monotonically() {
        // Legacy profile with >10800s post-hat fun knitting must NOT auto-unlock scarf
        let legacy_hat = json!({
            "enabled": true,
            "totalSeconds": 12000,
            "santaHatUnlocked": true,
            "wearSantaHat": true,
            "santaHatBubbleDismissed": true,
            "sessionsCount": 9
        });
        let merged_legacy = merge_knitting_json(None, &legacy_hat);
        assert_eq!(merged_legacy["santaHatUnlocked"].as_bool(), Some(true));
        assert_eq!(merged_legacy["scarfSeconds"].as_u64(), Some(0));
        assert_eq!(merged_legacy["christmasScarfUnlocked"].as_bool(), Some(false));
        assert_eq!(merged_legacy["wearChristmasScarf"].as_bool(), Some(false));

        // Scarf unlocks cleanly at 5400s (1.5h) while preserving Santa Hat combo wear
        let scarf_unlocked = merge_knitting_json(
            Some(&merged_legacy),
            &json!({
                "totalSeconds": 12000,
                "scarfSeconds": 5400,
                "christmasScarfUnlocked": true,
                "wearChristmasScarf": true,
                "christmasScarfBubbleDismissed": false,
                "sessionsCount": 12
            }),
        );
        assert_eq!(scarf_unlocked["christmasScarfUnlocked"].as_bool(), Some(true));
        assert_eq!(scarf_unlocked["wearChristmasScarf"].as_bool(), Some(true));
        assert_eq!(scarf_unlocked["wearSantaHat"].as_bool(), Some(true));
        assert_eq!(scarf_unlocked["christmasScarfBubbleDismissed"].as_bool(), Some(false));

        // Unhydrated zero-progress default cannot wipe unlocked scarf or regress scarfSeconds
        let after_blank = merge_knitting_json(
            Some(&scarf_unlocked),
            &json!({
                "enabled": true,
                "totalSeconds": 0,
                "santaHatUnlocked": false,
                "wearSantaHat": false,
                "scarfSeconds": 0,
                "christmasScarfUnlocked": false,
                "wearChristmasScarf": false,
                "sessionsCount": 0
            }),
        );
        assert_eq!(after_blank["scarfSeconds"].as_u64(), Some(5400));
        assert_eq!(after_blank["christmasScarfUnlocked"].as_bool(), Some(true));
        assert_eq!(after_blank["wearChristmasScarf"].as_bool(), Some(true));

        // Explicit user toggle-off & sticky bubble dismiss are respected
        let after_toggle = merge_knitting_json(
            Some(&after_blank),
            &json!({
                "christmasScarfUnlocked": true,
                "wearChristmasScarf": false,
                "christmasScarfBubbleDismissed": true
            }),
        );
        assert_eq!(after_toggle["wearChristmasScarf"].as_bool(), Some(false));
        assert_eq!(after_toggle["christmasScarfBubbleDismissed"].as_bool(), Some(true));
    }
}
