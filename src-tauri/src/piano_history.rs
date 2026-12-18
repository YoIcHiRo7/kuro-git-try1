//! Local Rhythm-mode play history ("历史战绩") for the KuroCat Piano Hall.
//!
//! Lightweight by design: `piano_history.json` keeps ONLY text stats per finished run
//! (~0.4 KB each, newest first, capped at `MAX_RECORDS`). No screenshots or posters are
//! stored; the shareable poster is re-rendered on demand and only written to disk when the
//! user explicitly taps Save.
//!
//! 100% offline: nothing here touches the network.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_RECORDS: usize = 300;
pub const HISTORY_CHANGED_EVENT: &str = "kuro-piano-history-changed";

static HISTORY_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static ID_SEQ: AtomicU32 = AtomicU32::new(0);

fn history_lock() -> &'static Mutex<()> {
    HISTORY_LOCK.get_or_init(|| Mutex::new(()))
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn history_path() -> PathBuf {
    crate::config::app_data_dir().join("piano_history.json")
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PianoHistoryRecord {
    pub id: String,
    pub played_at: u64,
    pub piece_key: String,
    pub piece_title: String,
    pub composer: String,
    pub grade: String,
    pub accuracy: f64,
    pub score: f64,
    pub max_combo: u32,
    pub perfect: u32,
    pub great: u32,
    pub good: u32,
    pub miss: u32,
    pub total_notes: u32,
    pub lane_count: u8,
    pub keymap: String,
    pub difficulty: String,
    pub is_clipped: bool,
    pub assist_on: bool,
    pub full_combo: bool,
    pub stage_kind: String,
    pub breed_label: String,
    /// `false` for runs abandoned midway (switched song / restarted / left Rhythm mode).
    #[serde(default = "default_true")]
    pub finished: bool,
    /// Song progress reached in [0, 1] (1.0 for finished runs).
    pub progress: f64,
    /// Always `false` (history stores no images); kept for forward-compatible payloads.
    pub has_shot: bool,
    /// Computed on read: personal best (by score) for this song + lanes + difficulty.
    pub is_best: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct PianoHistoryStore {
    records: Vec<PianoHistoryRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PianoHistoryAddResult {
    pub record: PianoHistoryRecord,
    /// Previous best score for the same song + lanes + difficulty (None on first clear).
    pub prev_best_score: Option<f64>,
    pub is_new_best: bool,
    pub total: usize,
}

fn default_true() -> bool {
    true
}

fn group_key(r: &PianoHistoryRecord) -> (String, u8, String) {
    (r.piece_key.clone(), r.lane_count, r.difficulty.clone())
}

fn better(a: &PianoHistoryRecord, b: &PianoHistoryRecord) -> bool {
    a.score > b.score || (a.score == b.score && a.accuracy > b.accuracy)
}

fn mark_bests(records: &mut [PianoHistoryRecord]) {
    use std::collections::HashMap;
    let mut best_idx: HashMap<(String, u8, String), usize> = HashMap::new();
    for (i, r) in records.iter().enumerate() {
        // Only fully finished runs can be a personal best.
        if !r.finished {
            continue;
        }
        let k = group_key(r);
        match best_idx.get(&k) {
            Some(&j) if !better(r, &records[j]) => {}
            _ => {
                best_idx.insert(k, i);
            }
        }
    }
    for r in records.iter_mut() {
        r.is_best = false;
    }
    for (_, i) in best_idx {
        records[i].is_best = true;
    }
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    crate::config::write_file_safely(path, bytes)
        .map_err(|e| format!("Failed to write history: {e}"))
}

fn load_unlocked() -> PianoHistoryStore {
    fs::read_to_string(history_path())
        .ok()
        .and_then(|raw| serde_json::from_str::<PianoHistoryStore>(&raw).ok())
        .unwrap_or_default()
}

fn save_unlocked(store: &PianoHistoryStore) -> Result<(), String> {
    let bytes = serde_json::to_vec(store).map_err(|e| format!("Failed to serialize history: {e}"))?;
    write_atomic(&history_path(), &bytes)
}

fn clamp_str(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

fn sanitize(mut r: PianoHistoryRecord) -> PianoHistoryRecord {
    r.piece_key = clamp_str(&r.piece_key, 96);
    r.piece_title = clamp_str(&r.piece_title, 96);
    r.composer = clamp_str(&r.composer, 120);
    r.grade = clamp_str(&r.grade, 4);
    r.keymap = clamp_str(&r.keymap, 8);
    r.difficulty = clamp_str(&r.difficulty, 12);
    r.stage_kind = clamp_str(&r.stage_kind, 4);
    r.breed_label = clamp_str(&r.breed_label, 40);
    r.accuracy = if r.accuracy.is_finite() { r.accuracy.clamp(0.0, 100.0) } else { 0.0 };
    r.score = if r.score.is_finite() { r.score.clamp(0.0, 1.0e9).round() } else { 0.0 };
    if !matches!(r.lane_count, 2 | 4 | 6) {
        r.lane_count = 4;
    }
    r.progress = if r.finished {
        1.0
    } else if r.progress.is_finite() {
        r.progress.clamp(0.0, 1.0)
    } else {
        0.0
    };
    r.has_shot = false;
    r.is_best = false;
    r
}

pub fn add_record(record: PianoHistoryRecord) -> Result<PianoHistoryAddResult, String> {
    let _guard = history_lock().lock().map_err(|_| "history lock poisoned".to_string())?;
    let mut store = load_unlocked();

    let now = now_unix_ms();
    let seq = ID_SEQ.fetch_add(1, Ordering::Relaxed) % 1000;
    let mut rec = sanitize(record);
    rec.id = format!("{now}-{seq}");
    if rec.played_at == 0 {
        rec.played_at = now;
    }

    let key = group_key(&rec);
    let prev_best_score = store
        .records
        .iter()
        .filter(|r| r.finished && group_key(r) == key)
        .map(|r| r.score)
        .fold(None, |acc: Option<f64>, s| Some(acc.map_or(s, |a| a.max(s))));
    let is_new_best = rec.finished && prev_best_score.is_some_and(|p| rec.score > p);

    store.records.insert(0, rec.clone());
    store.records.truncate(MAX_RECORDS);
    save_unlocked(&store)?;
    mark_bests(&mut store.records);
    let saved = store.records.first().cloned().unwrap_or(rec);
    Ok(PianoHistoryAddResult {
        record: saved,
        prev_best_score,
        is_new_best,
        total: store.records.len(),
    })
}

pub fn list_records() -> Vec<PianoHistoryRecord> {
    let Ok(_guard) = history_lock().lock() else {
        return Vec::new();
    };
    let mut store = load_unlocked();
    mark_bests(&mut store.records);
    store.records
}

pub fn delete_record(id: &str) -> Result<usize, String> {
    let _guard = history_lock().lock().map_err(|_| "history lock poisoned".to_string())?;
    let mut store = load_unlocked();
    store.records.retain(|r| r.id != id);
    save_unlocked(&store)?;
    Ok(store.records.len())
}

pub fn clear_records() -> Result<(), String> {
    let _guard = history_lock().lock().map_err(|_| "history lock poisoned".to_string())?;
    save_unlocked(&PianoHistoryStore::default())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rec(key: &str, lanes: u8, diff: &str, score: f64, acc: f64) -> PianoHistoryRecord {
        PianoHistoryRecord {
            piece_key: key.into(),
            lane_count: lanes,
            difficulty: diff.into(),
            score,
            accuracy: acc,
            finished: true,
            ..Default::default()
        }
    }

    #[test]
    fn unfinished_runs_never_count_as_best() {
        let mut partial = rec("canon", 4, "easy", 5000.0, 90.0);
        partial.finished = false;
        let mut v = vec![partial, rec("canon", 4, "easy", 900.0, 80.0)];
        mark_bests(&mut v);
        assert_eq!(v.iter().map(|r| r.is_best).collect::<Vec<_>>(), vec![false, true]);
    }

    #[test]
    fn missing_finished_field_defaults_to_true() {
        let r: PianoHistoryRecord = serde_json::from_str(r#"{"pieceKey":"x"}"#).unwrap();
        assert!(r.finished);
    }

    #[test]
    fn bests_are_per_song_lanes_and_difficulty() {
        let mut v = vec![
            rec("canon", 4, "easy", 900.0, 80.0),
            rec("canon", 4, "easy", 1200.0, 70.0),
            rec("canon", 4, "master", 500.0, 60.0),
            rec("canon", 6, "easy", 300.0, 50.0),
        ];
        mark_bests(&mut v);
        assert_eq!(v.iter().map(|r| r.is_best).collect::<Vec<_>>(), vec![false, true, true, true]);
    }

    #[test]
    fn sanitize_clamps_and_never_claims_images() {
        let mut r = rec("x", 9, "easy", f64::NAN, 140.0);
        r.has_shot = true;
        let s = sanitize(r);
        assert_eq!(s.lane_count, 4);
        assert_eq!(s.score, 0.0);
        assert_eq!(s.accuracy, 100.0);
        assert!(!s.has_shot);
    }
}
