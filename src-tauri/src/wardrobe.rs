use crate::cats::{self, CatSkinConfig};
use crate::config;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const BUILTIN_CAT_IDS: &[&str] = &[
    "black",
    "ragdoll",
    "orange-tabby",
    "calico",
    "tuxedo",
    "siamese",
    "dafeiyu",
    "naiwa",
];

fn default_plaza_base_url() -> String {
    "https://kurocat.org/skins".to_string()
}

fn default_dims() -> Vec<String> {
    vec!["3d".to_string(), "2d".to_string()]
}

fn default_preferred_mode() -> String {
    "3d".to_string()
}

pub fn empty_accessories() -> serde_json::Value {
    serde_json::json!({
        "headTop": null,
        "face": null,
        "neck": null,
        "headset": false
    })
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WardrobeImportedSkin {
    pub id: String,
    pub short_code: String,
    pub name: String,
    #[serde(default)]
    pub author: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub character_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub character_type: Option<String>,
    #[serde(default = "default_dims")]
    pub dimensions: Vec<String>,
    #[serde(default = "default_preferred_mode")]
    pub preferred_mode: String,
    pub skin: CatSkinConfig,
    #[serde(default = "empty_accessories")]
    pub accessories: serde_json::Value,
    #[serde(default, rename = "hasCustomParts2D", alias = "hasCustomParts2d")]
    pub has_custom_parts_2d: bool,
    #[serde(default, rename = "hasCustomParts3D", alias = "hasCustomParts3d")]
    pub has_custom_parts_3d: bool,
    #[serde(default, rename = "hasSprite2D", alias = "hasSprite2d")]
    pub has_sprite_2d: bool,
    #[serde(default, rename = "hasProcedural3D", alias = "hasProcedural3d")]
    pub has_procedural_3d: bool,
    #[serde(default, rename = "hasGlb3D", alias = "hasGlb3d")]
    pub has_glb_3d: bool,
    #[serde(default)]
    pub pinned_first: bool,
    #[serde(default)]
    pub imported_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WardrobeImportedAccessory {
    pub id: String,
    #[serde(default)]
    pub source_skin_id: Option<String>,
    /// "2d" | "3d"
    #[serde(default)]
    pub dimension: Option<String>,
    /// "headTop" | "face" | "neck" | "headset"
    pub slot: String,
    /// Built-in plaza accessory ID (e.g. "witch-hat"), "custom", or "community:<id>"
    pub accessory_id: String,
    pub name: String,
    #[serde(default)]
    pub short_code: Option<String>,
    #[serde(default)]
    pub community_mode: Option<String>,
    #[serde(default)]
    pub has_community_spec: bool,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub accent: Option<String>,
    #[serde(default)]
    pub transform: Option<serde_json::Value>,
    #[serde(default)]
    pub has_custom_image: bool,
    #[serde(default)]
    pub image_hash: Option<String>,
    #[serde(default)]
    pub imported_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WardrobeState {
    #[serde(default = "default_plaza_base_url")]
    pub plaza_base_url: String,
    #[serde(default = "empty_accessories")]
    pub active_accessories: serde_json::Value,
    #[serde(default)]
    pub active_asset_skin_id: Option<String>,
    /// Saved per-skin accessory loadouts for built-in / non-imported skins, keyed by "{dim}:{skinId}".
    #[serde(default, skip_serializing_if = "std::collections::HashMap::is_empty")]
    pub skin_accessories: std::collections::HashMap<String, serde_json::Value>,
    /// Saved asset-owner skin ID for built-in / non-imported skins wearing custom-image accessories, keyed by "{dim}:{skinId}".
    #[serde(default, skip_serializing_if = "std::collections::HashMap::is_empty")]
    pub skin_asset_owners: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub imported_skins: Vec<WardrobeImportedSkin>,
    #[serde(default)]
    pub imported_accessories: Vec<WardrobeImportedAccessory>,
}

impl Default for WardrobeState {
    fn default() -> Self {
        Self {
            plaza_base_url: default_plaza_base_url(),
            active_accessories: empty_accessories(),
            active_asset_skin_id: None,
            skin_accessories: std::collections::HashMap::new(),
            skin_asset_owners: std::collections::HashMap::new(),
            imported_skins: Vec::new(),
            imported_accessories: Vec::new(),
        }
    }
}

pub fn wardrobe_path() -> PathBuf {
    config::app_data_dir().join("wardrobe.json")
}

pub fn wardrobe_skins_dir() -> PathBuf {
    config::app_data_dir().join("wardrobe-skins")
}

pub fn wardrobe_accessories_dir() -> PathBuf {
    config::app_data_dir().join("wardrobe-accessories")
}

pub fn wardrobe_thumbs_dir() -> PathBuf {
    config::app_data_dir().join("wardrobe-thumbs")
}

pub fn dropin_packs_dir() -> PathBuf {
    config::app_data_dir().join("dropin-packs")
}

pub fn skin_assets_path(id: &str) -> PathBuf {
    let clean = cats::sanitize_cat_id(id);
    wardrobe_skins_dir().join(format!("{clean}.json"))
}

pub fn accessory_spec_path(id: &str) -> PathBuf {
    let clean = cats::sanitize_cat_id(id);
    wardrobe_accessories_dir().join(format!("{clean}.json"))
}

pub fn sanitize_thumb_key(key: &str) -> String {
    let mut out = String::with_capacity(key.len().min(96));
    for ch in key.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch.to_ascii_lowercase());
            if out.len() >= 96 {
                break;
            }
        }
    }
    out
}

pub fn thumb_file_path(key: &str) -> Option<PathBuf> {
    let clean = sanitize_thumb_key(key);
    if clean.is_empty() {
        return None;
    }
    Some(wardrobe_thumbs_dir().join(format!("{clean}.thumb")))
}

const MAX_THUMB_DATA_URL_BYTES: usize = 256 * 1024;

pub fn save_thumb_data_url(key: &str, data_url: &str) -> Result<(), String> {
    let trimmed = data_url.trim();
    if !(trimmed.starts_with("data:image/webp;base64,")
        || trimmed.starts_with("data:image/png;base64,"))
    {
        return Err("缩略图仅支持 data:image/webp 或 data:image/png".to_string());
    }
    if trimmed.len() > MAX_THUMB_DATA_URL_BYTES {
        return Err("缩略图体积过大，超过 256 KB 限制".to_string());
    }
    let Some(path) = thumb_file_path(key) else {
        return Err("无效的缩略图 key".to_string());
    };
    crate::config::write_file_safely(&path, trimmed.as_bytes())
        .map_err(|e| format!("Failed to write thumb: {e}"))
}

pub fn load_thumb_data_url(key: &str) -> Option<String> {
    let path = thumb_file_path(key)?;
    let raw = fs::read_to_string(&path).ok()?;
    let trimmed = raw.trim();
    if trimmed.starts_with("data:image/webp;base64,") || trimmed.starts_with("data:image/png;base64,")
    {
        Some(trimmed.to_string())
    } else {
        None
    }
}

pub fn delete_thumb(key: &str) {
    if let Some(path) = thumb_file_path(key) {
        let _ = fs::remove_file(path);
    }
}

pub fn delete_thumbs_with_prefix(prefix: &str) {
    let clean_prefix = sanitize_thumb_key(prefix);
    if clean_prefix.is_empty() {
        return;
    }
    let dir = wardrobe_thumbs_dir();
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if let Some(name) = entry.file_name().to_str() {
            if name.starts_with(&clean_prefix) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

pub fn is_builtin_cat_id(id: &str) -> bool {
    let clean = cats::sanitize_cat_id(id);
    BUILTIN_CAT_IDS.iter().any(|&b| b == clean)
}

pub fn load_wardrobe_state() -> WardrobeState {
    let path = wardrobe_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return WardrobeState::default();
    };
    let mut parsed: WardrobeState = serde_json::from_str(&raw).unwrap_or_default();
    let trimmed_plaza = parsed.plaza_base_url.trim().trim_end_matches('/');
    if trimmed_plaza.is_empty() || trimmed_plaza == "http://127.0.0.1:5179" {
        parsed.plaza_base_url = default_plaza_base_url();
    }
    if !parsed.active_accessories.is_object() {
        parsed.active_accessories = empty_accessories();
    }
    // Backfill legacy imported_accessories without explicit dimension from their source skin
    let skin_dims: std::collections::HashMap<String, String> = parsed
        .imported_skins
        .iter()
        .map(|s| (s.id.clone(), s.preferred_mode.clone()))
        .collect();
    for acc in &mut parsed.imported_accessories {
        if acc.dimension.is_none() {
            let inferred = acc
                .source_skin_id
                .as_deref()
                .and_then(|sid| skin_dims.get(sid))
                .cloned()
                .or_else(|| {
                    acc.source_skin_id.as_deref().and_then(|sid| {
                        if sid.ends_with("-2d") {
                            Some("2d".to_string())
                        } else if sid.ends_with("-3d") {
                            Some("3d".to_string())
                        } else {
                            None
                        }
                    })
                })
                .unwrap_or_else(|| "3d".to_string());
            acc.dimension = Some(inferred);
        }
    }
    dedup_imported_accessories(&mut parsed.imported_accessories);
    let cleaned_skins = reconcile_dangling_accessories(&mut parsed);
    if !cleaned_skins.is_empty() {
        for skin_id in &cleaned_skins {
            delete_thumbs_with_prefix(&format!("cat-3d-{skin_id}"));
            delete_thumbs_with_prefix(&format!("cat-2d-{skin_id}"));
        }
        let _ = save_wardrobe_state(&parsed);
    }
    parsed
}

fn fnv1a_64_hex(s: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn acc_dim_str(acc: &WardrobeImportedAccessory) -> &str {
    match acc.dimension.as_deref() {
        Some("2d") => "2d",
        _ => "3d",
    }
}

pub fn skin_dim_str(skin: &WardrobeImportedSkin) -> &'static str {
    if skin.has_sprite_2d || skin.character_kind.as_deref() == Some("sprite_2d") {
        "2d"
    } else if skin.has_procedural_3d
        || skin.has_glb_3d
        || matches!(
            skin.character_kind.as_deref(),
            Some("procedural_3d") | Some("glb_3d")
        )
    {
        "3d"
    } else if skin.has_custom_parts_3d && !skin.has_custom_parts_2d {
        "3d"
    } else if skin.has_custom_parts_2d && !skin.has_custom_parts_3d {
        "2d"
    } else if skin.short_code.starts_with("KC2D-") || skin.preferred_mode == "2d" {
        "2d"
    } else if skin.dimensions.len() == 1 && skin.dimensions[0] == "2d" {
        "2d"
    } else {
        "3d"
    }
}

pub fn loadout_has_custom_slot_meta(raw: &serde_json::Value) -> bool {
    raw.get("customSlotMeta")
        .and_then(|v| v.as_object())
        .map(|m| !m.is_empty())
        .unwrap_or(false)
}

pub fn loadout_has_community_slot_meta(raw: &serde_json::Value) -> bool {
    raw.get("communitySlotMeta")
        .and_then(|v| v.as_object())
        .map(|m| !m.is_empty())
        .unwrap_or(false)
}

pub fn loadout_has_any_accessory(raw: &serde_json::Value) -> bool {
    let Some(obj) = raw.as_object() else {
        return false;
    };
    let has_slot = ["headTop", "face", "neck"].iter().any(|k| {
        obj.get(*k)
            .and_then(|v| v.as_str())
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false)
    });
    let has_headset = obj.get("headset").and_then(|v| v.as_bool()).unwrap_or(false);
    has_slot
        || has_headset
        || loadout_has_custom_slot_meta(raw)
        || loadout_has_community_slot_meta(raw)
}

fn remove_slot_transform(obj: &mut serde_json::Map<String, serde_json::Value>, slot: &str) {
    let remove_transforms = if let Some(tf) = obj.get_mut("transforms").and_then(|v| v.as_object_mut()) {
        tf.remove(slot);
        tf.is_empty()
    } else {
        false
    };
    if remove_transforms {
        obj.remove("transforms");
    }
}

fn strip_builtin_accessory_from_loadout(
    loadout: &mut serde_json::Value,
    slot: &str,
    accessory_id: &str,
) -> bool {
    let Some(obj) = loadout.as_object_mut() else {
        return false;
    };
    if slot == "headset" {
        if obj.get("headset").and_then(|v| v.as_bool()) == Some(true) {
            obj.insert("headset".to_string(), serde_json::Value::Bool(false));
            remove_slot_transform(obj, slot);
            return true;
        }
        return false;
    }
    if obj.get(slot).and_then(|v| v.as_str()) == Some(accessory_id) {
        obj.insert(slot.to_string(), serde_json::Value::Null);
        if slot == "headTop" {
            obj.remove("headTopColor");
            obj.remove("headTopAccent");
        } else if slot == "neck" {
            obj.remove("neckColor");
            obj.remove("neckAccent");
        }
        remove_slot_transform(obj, slot);
        return true;
    }
    false
}

fn strip_custom_accessory_from_loadout(
    loadout: &mut serde_json::Value,
    slot: &str,
    entry_id: Option<&str>,
    image_hash: Option<&str>,
    match_any_in_slot: bool,
) -> bool {
    let Some(obj) = loadout.as_object_mut() else {
        return false;
    };
    let (removed, meta_empty) = if let Some(meta) = obj.get_mut("customSlotMeta").and_then(|v| v.as_object_mut()) {
        let should_remove = meta.get(slot).map(|val| {
            match_any_in_slot
                || entry_id
                    .map(|eid| val.get("id").and_then(|v| v.as_str()) == Some(eid))
                    .unwrap_or(false)
                || image_hash
                    .map(|ih| val.get("imageHash").and_then(|v| v.as_str()) == Some(ih))
                    .unwrap_or(false)
        }).unwrap_or(false);
        if should_remove {
            meta.remove(slot);
            (true, meta.is_empty())
        } else {
            (false, false)
        }
    } else {
        (false, false)
    };
    if removed {
        if meta_empty {
            obj.remove("customSlotMeta");
        }
        remove_slot_transform(obj, slot);
    }
    removed
}

fn strip_community_accessory_from_loadout(
    loadout: &mut serde_json::Value,
    slot: &str,
    accessory_id: Option<&str>,
    match_any_in_slot: bool,
) -> bool {
    let Some(obj) = loadout.as_object_mut() else {
        return false;
    };
    let (removed, meta_empty) =
        if let Some(meta) = obj.get_mut("communitySlotMeta").and_then(|v| v.as_object_mut()) {
            let should_remove = meta
                .get(slot)
                .map(|val| {
                    match_any_in_slot
                        || accessory_id
                            .map(|aid| val.get("id").and_then(|v| v.as_str()) == Some(aid))
                            .unwrap_or(false)
                })
                .unwrap_or(false);
            if should_remove {
                meta.remove(slot);
                (true, meta.is_empty())
            } else {
                (false, false)
            }
        } else {
            (false, false)
        };
    if removed {
        if meta_empty {
            obj.remove("communitySlotMeta");
        }
        remove_slot_transform(obj, slot);
    }
    removed
}

fn has_imported_community_accessory(
    list: &[WardrobeImportedAccessory],
    dim: Option<&str>,
    slot: &str,
    meta_id: Option<&str>,
) -> bool {
    let Some(mid) = meta_id.filter(|s| !s.is_empty()) else {
        return false;
    };
    list.iter().any(|a| {
        a.has_community_spec
            && dim.map(|d| acc_dim_str(a) == d).unwrap_or(true)
            && a.slot == slot
            && (a.accessory_id == mid || a.id == mid)
    })
}

fn has_imported_builtin_accessory(
    list: &[WardrobeImportedAccessory],
    dim: Option<&str>,
    slot: &str,
    acc_id: &str,
) -> bool {
    list.iter().any(|a| {
        !a.has_custom_image
            && !a.has_community_spec
            && dim.map(|d| acc_dim_str(a) == d).unwrap_or(true)
            && a.slot == slot
            && a.accessory_id == acc_id
    })
}

fn has_imported_custom_accessory(
    list: &[WardrobeImportedAccessory],
    dim: Option<&str>,
    slot: &str,
    meta_id: Option<&str>,
    meta_image_hash: Option<&str>,
    owner_skin_id: Option<&str>,
) -> bool {
    let exact_or_owner = list.iter().any(|a| {
        a.has_custom_image
            && dim.map(|d| acc_dim_str(a) == d).unwrap_or(true)
            && a.slot == slot
            && (meta_id.map(|mid| a.id == mid).unwrap_or(false)
                || meta_image_hash
                    .map(|ih| a.image_hash.as_deref() == Some(ih))
                    .unwrap_or(false)
                || owner_skin_id
                    .map(|oid| a.source_skin_id.as_deref() == Some(oid))
                    .unwrap_or(false))
    });
    if exact_or_owner {
        return true;
    }
    // Backwards-compatibility for pre-imageHash remixed skins whose customSlotMeta.id held raw plaza IDs (e.g. "c2")
    if meta_image_hash.is_none() && !meta_id.map(|m| m.starts_with("acc-custom-")).unwrap_or(false) {
        if let Some(oid) = owner_skin_id {
            let disk_assets = load_skin_assets(oid);
            if let Some(data_url) = disk_assets
                .get("customSlotAccessories")
                .and_then(|s| s.get(slot))
                .and_then(|e| e.get("dataUrl"))
                .and_then(|d| d.as_str())
                .filter(|s| !s.is_empty())
            {
                let disk_hash = fnv1a_64_hex(data_url);
                return list.iter().any(|a| {
                    a.has_custom_image
                        && dim.map(|d| acc_dim_str(a) == d).unwrap_or(true)
                        && a.slot == slot
                        && a.image_hash.as_deref() == Some(disk_hash.as_str())
                });
            }
        }
    }
    false
}

/// Strips dangling accessory references (accessories that were deleted from `imported_accessories`)
/// from `imported_skins`, `skin_accessories`, and `active_accessories`.
/// Returns the IDs of imported skins whose saved accessories changed.
pub fn reconcile_dangling_accessories(state: &mut WardrobeState) -> Vec<String> {
    let mut changed_skin_ids = Vec::new();
    let accs = state.imported_accessories.clone();

    for skin in &mut state.imported_skins {
        let dim = skin_dim_str(skin);
        let mut changed = false;

        for slot in ["headTop", "face", "neck"] {
            let acc_id = skin
                .accessories
                .get(slot)
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            if let Some(id) = acc_id {
                if !has_imported_builtin_accessory(&accs, Some(dim), slot, &id) {
                    if strip_builtin_accessory_from_loadout(&mut skin.accessories, slot, &id) {
                        changed = true;
                    }
                }
            }
        }

        let custom_entries: Vec<(String, Option<String>, Option<String>, Option<String>)> = skin
            .accessories
            .get("customSlotMeta")
            .and_then(|v| v.as_object())
            .map(|m| {
                m.iter()
                    .map(|(slot, v)| {
                        (
                            slot.clone(),
                            v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()),
                            v.get("imageHash").and_then(|x| x.as_str()).map(|s| s.to_string()),
                            v.get("sourceSkinId").and_then(|x| x.as_str()).map(|s| s.to_string()),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        for (slot, meta_id, meta_hash, meta_owner) in custom_entries {
            if !has_imported_custom_accessory(
                &accs,
                Some(dim),
                &slot,
                meta_id.as_deref(),
                meta_hash.as_deref(),
                meta_owner.as_deref().or(Some(&skin.id)),
            ) {
                if strip_custom_accessory_from_loadout(&mut skin.accessories, &slot, None, None, true) {
                    changed = true;
                }
            }
        }

        let community_entries: Vec<(String, Option<String>)> = skin
            .accessories
            .get("communitySlotMeta")
            .and_then(|v| v.as_object())
            .map(|m| {
                m.iter()
                    .map(|(slot, v)| {
                        (
                            slot.clone(),
                            v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        for (slot, meta_id) in community_entries {
            if !has_imported_community_accessory(&accs, Some(dim), &slot, meta_id.as_deref()) {
                if strip_community_accessory_from_loadout(&mut skin.accessories, &slot, None, true) {
                    changed = true;
                }
            }
        }

        if changed {
            changed_skin_ids.push(skin.id.clone());
        }
    }

    let mut empty_keys = Vec::new();
    for (key, loadout) in &mut state.skin_accessories {
        let dim = key.split(':').next().filter(|d| *d == "2d" || *d == "3d");
        let owner_id = state.skin_asset_owners.get(key).cloned();
        for slot in ["headTop", "face", "neck"] {
            let acc_id = loadout
                .get(slot)
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            if let Some(id) = acc_id {
                if !has_imported_builtin_accessory(&accs, dim, slot, &id) {
                    strip_builtin_accessory_from_loadout(loadout, slot, &id);
                }
            }
        }
        let custom_entries: Vec<(String, Option<String>, Option<String>, Option<String>)> = loadout
            .get("customSlotMeta")
            .and_then(|v| v.as_object())
            .map(|m| {
                m.iter()
                    .map(|(slot, v)| {
                        (
                            slot.clone(),
                            v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()),
                            v.get("imageHash").and_then(|x| x.as_str()).map(|s| s.to_string()),
                            v.get("sourceSkinId").and_then(|x| x.as_str()).map(|s| s.to_string()),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        for (slot, meta_id, meta_hash, meta_owner) in custom_entries {
            if !has_imported_custom_accessory(
                &accs,
                dim,
                &slot,
                meta_id.as_deref(),
                meta_hash.as_deref(),
                meta_owner.as_deref().or(owner_id.as_deref()),
            ) {
                strip_custom_accessory_from_loadout(loadout, &slot, None, None, true);
            }
        }
        let community_entries: Vec<(String, Option<String>)> = loadout
            .get("communitySlotMeta")
            .and_then(|v| v.as_object())
            .map(|m| {
                m.iter()
                    .map(|(slot, v)| {
                        (
                            slot.clone(),
                            v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()),
                        )
                    })
                    .collect()
            })
            .unwrap_or_default();
        for (slot, meta_id) in community_entries {
            if !has_imported_community_accessory(&accs, dim, &slot, meta_id.as_deref()) {
                strip_community_accessory_from_loadout(loadout, &slot, None, true);
            }
        }
        if !loadout_has_custom_slot_meta(loadout) {
            state.skin_asset_owners.remove(key);
        }
        if !loadout_has_any_accessory(loadout) {
            empty_keys.push(key.clone());
        }
    }
    for k in empty_keys {
        state.skin_accessories.remove(&k);
        state.skin_asset_owners.remove(&k);
    }

    for slot in ["headTop", "face", "neck"] {
        let acc_id = state
            .active_accessories
            .get(slot)
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        if let Some(id) = acc_id {
            if !has_imported_builtin_accessory(&accs, None, slot, &id) {
                strip_builtin_accessory_from_loadout(&mut state.active_accessories, slot, &id);
            }
        }
    }
    let active_custom_entries: Vec<(String, Option<String>, Option<String>, Option<String>)> = state
        .active_accessories
        .get("customSlotMeta")
        .and_then(|v| v.as_object())
        .map(|m| {
            m.iter()
                .map(|(slot, v)| {
                    (
                        slot.clone(),
                        v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()),
                        v.get("imageHash").and_then(|x| x.as_str()).map(|s| s.to_string()),
                        v.get("sourceSkinId").and_then(|x| x.as_str()).map(|s| s.to_string()),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    let active_owner = state.active_asset_skin_id.clone();
    for (slot, meta_id, meta_hash, meta_owner) in active_custom_entries {
        if !has_imported_custom_accessory(
            &accs,
            None,
            &slot,
            meta_id.as_deref(),
            meta_hash.as_deref(),
            meta_owner.as_deref().or(active_owner.as_deref()),
        ) {
            strip_custom_accessory_from_loadout(&mut state.active_accessories, &slot, None, None, true);
        }
    }
    let active_community_entries: Vec<(String, Option<String>)> = state
        .active_accessories
        .get("communitySlotMeta")
        .and_then(|v| v.as_object())
        .map(|m| {
            m.iter()
                .map(|(slot, v)| {
                    (
                        slot.clone(),
                        v.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()),
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    for (slot, meta_id) in active_community_entries {
        if !has_imported_community_accessory(&accs, None, &slot, meta_id.as_deref()) {
            strip_community_accessory_from_loadout(&mut state.active_accessories, &slot, None, true);
        }
    }

    changed_skin_ids
}

pub fn resolve_custom_asset_owner(
    state: &WardrobeState,
    dim: &str,
    loadout: &serde_json::Value,
) -> Option<String> {
    let meta = loadout.get("customSlotMeta").and_then(|v| v.as_object())?;
    for val in meta.values() {
        if let Some(src) = val
            .get("sourceSkinId")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
        {
            return Some(src.to_string());
        }
    }
    for (slot, val) in meta {
        let meta_id = val.get("id").and_then(|v| v.as_str());
        let meta_hash = val.get("imageHash").and_then(|v| v.as_str());
        if let Some(found) = state.imported_accessories.iter().find(|a| {
            a.has_custom_image
                && acc_dim_str(a) == dim
                && a.slot == *slot
                && (meta_hash.map(|ih| a.image_hash.as_deref() == Some(ih)).unwrap_or(false)
                    || meta_id.map(|mid| a.id == mid).unwrap_or(true))
        }) {
            if let Some(src) = &found.source_skin_id {
                return Some(src.clone());
            }
        }
    }
    None
}

pub fn stamp_custom_slot_meta_owner(loadout: &mut serde_json::Value, skin_id: &str) {
    if skin_id.trim().is_empty() {
        return;
    }
    if let Some(meta) = loadout
        .get_mut("customSlotMeta")
        .and_then(|v| v.as_object_mut())
    {
        for val in meta.values_mut() {
            if let Some(obj) = val.as_object_mut() {
                let has_owner = obj
                    .get("sourceSkinId")
                    .and_then(|v| v.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                if !has_owner {
                    obj.insert(
                        "sourceSkinId".to_string(),
                        serde_json::Value::String(skin_id.to_string()),
                    );
                }
            }
        }
    }
}

/// Switches `active_accessories` and `active_asset_skin_id` to match `breed_id` (imported skin or built-in preset).
/// Returns an optional forced render mode (`Some("2d")` or `Some("3d")`) when the skin requires it.
pub fn apply_skin_loadout_in_memory(
    state: &mut WardrobeState,
    breed_id: &str,
    dim: &str,
    has_disk_assets: bool,
) -> Option<String> {
    let clean_id = cats::sanitize_cat_id(breed_id);
    let norm_dim = if dim == "2d" { "2d" } else { "3d" };
    let _ = reconcile_dangling_accessories(state);

    if let Some(imp) = state.imported_skins.iter().find(|s| s.id == clean_id).cloned() {
        let imp_dim = skin_dim_str(&imp);
        state.active_accessories = imp.accessories.clone();
        let owns_parts_or_file = imp.has_custom_parts_2d
            || imp.has_custom_parts_3d
            || imp.has_sprite_2d
            || imp.has_procedural_3d
            || imp.has_glb_3d
            || has_disk_assets;
        state.active_asset_skin_id = if owns_parts_or_file {
            Some(imp.id.clone())
        } else if loadout_has_custom_slot_meta(&imp.accessories) {
            resolve_custom_asset_owner(state, imp_dim, &imp.accessories)
                .or_else(|| Some(imp.id.clone()))
        } else {
            None
        };
        if imp.has_sprite_2d
            || imp.character_kind.as_deref() == Some("sprite_2d")
            || (imp.has_custom_parts_2d && !imp.has_custom_parts_3d)
            || imp.preferred_mode == "2d"
        {
            Some("2d".to_string())
        } else if imp.has_procedural_3d
            || imp.has_glb_3d
            || matches!(
                imp.character_kind.as_deref(),
                Some("procedural_3d") | Some("glb_3d")
            )
            || imp.preferred_mode == "3d"
        {
            Some("3d".to_string())
        } else if imp.dimensions.len() == 1 && imp.dimensions[0] == "2d" {
            Some("2d".to_string())
        } else if imp.dimensions.len() == 1 && imp.dimensions[0] == "3d" {
            Some("3d".to_string())
        } else {
            None
        }
    } else {
        // Naiwa is strictly 3D-only (and DaFeiYu is strictly 2D-only); resolve saved loadout under their native dim!
        let effective_dim = if clean_id == "naiwa" {
            "3d"
        } else if clean_id == "dafeiyu" {
            "2d"
        } else {
            norm_dim
        };
        let key = format!("{effective_dim}:{clean_id}");
        if let Some(saved) = state.skin_accessories.get(&key).cloned() {
            state.active_accessories = saved;
            state.active_asset_skin_id = if loadout_has_custom_slot_meta(&state.active_accessories) {
                state
                    .skin_asset_owners
                    .get(&key)
                    .cloned()
                    .or_else(|| resolve_custom_asset_owner(state, effective_dim, &state.active_accessories))
            } else {
                None
            };
        } else {
            state.active_accessories = empty_accessories();
            state.active_asset_skin_id = None;
        }
        if clean_id == "naiwa" {
            Some("3d".to_string())
        } else {
            None
        }
    }
}

pub fn apply_skin_loadout(state: &mut WardrobeState, breed_id: &str, dim: &str) -> Option<String> {
    let clean_id = cats::sanitize_cat_id(breed_id);
    let has_disk_assets = skin_assets_path(&clean_id).is_file();
    apply_skin_loadout_in_memory(state, &clean_id, dim, has_disk_assets)
}

fn remove_custom_slot_from_skin_assets_file(skin_id: &str, slot: &str) {
    let path = skin_assets_path(skin_id);
    if !path.is_file() {
        return;
    }
    let mut doc = load_skin_assets(skin_id);
    let Some(obj) = doc.as_object_mut() else {
        return;
    };
    let mut changed = false;
    if let Some(slots) = obj.get_mut("customSlotAccessories").and_then(|v| v.as_object_mut()) {
        if slots.remove(slot).is_some() {
            changed = true;
        }
    }
    if !changed {
        return;
    }
    let has_parts_2d = obj
        .get("customParts2D")
        .and_then(|v| v.as_object())
        .map(|m| !m.is_empty())
        .unwrap_or(false);
    let has_parts_3d = obj
        .get("customParts3D")
        .and_then(|v| v.as_object())
        .map(|m| !m.is_empty())
        .unwrap_or(false);
    let has_custom_slots = obj
        .get("customSlotAccessories")
        .and_then(|v| v.as_object())
        .map(|m| !m.is_empty())
        .unwrap_or(false);
    let has_sticker = obj
        .get("customSticker")
        .and_then(|v| v.get("dataUrl"))
        .and_then(|d| d.as_str())
        .map(|s| !s.is_empty())
        .unwrap_or(false);
    let has_sprite_2d = obj
        .get("sprite2d")
        .and_then(|v| v.get("layers"))
        .and_then(|l| l.as_object())
        .map(|m| !m.is_empty())
        .unwrap_or(false);
    let has_procedural_3d = obj
        .get("procedural3d")
        .and_then(|v| v.get("primitives"))
        .and_then(|p| p.as_array())
        .map(|a| !a.is_empty())
        .unwrap_or(false);
    let has_glb_3d = obj
        .get("glb3d")
        .and_then(|v| v.as_object())
        .map(|m| {
            m.get("dataUrl").and_then(|x| x.as_str()).map(|s| !s.is_empty()).unwrap_or(false)
                || m.get("url").and_then(|x| x.as_str()).map(|s| !s.is_empty()).unwrap_or(false)
        })
        .unwrap_or(false);
    if !has_parts_2d
        && !has_parts_3d
        && !has_custom_slots
        && !has_sticker
        && !has_sprite_2d
        && !has_procedural_3d
        && !has_glb_3d
    {
        delete_skin_assets(skin_id);
    } else {
        let _ = save_skin_assets(skin_id, &doc);
    }
}

fn dedup_imported_accessories(list: &mut Vec<WardrobeImportedAccessory>) {
    let mut seen_keys = std::collections::HashSet::<String>::new();
    list.retain(|item| {
        let dim = acc_dim_str(item);
        let key = if item.has_community_spec {
            format!("community:{dim}:{}:{}", item.slot, item.accessory_id)
        } else if item.has_custom_image {
            if let Some(h) = item.image_hash.as_deref().filter(|s| !s.is_empty()) {
                format!("custom:{dim}:{}:{h}", item.slot)
            } else {
                format!("custom-name:{dim}:{}:{}", item.slot, item.name)
            }
        } else {
            format!("builtin:{dim}:{}:{}", item.slot, item.accessory_id)
        };
        seen_keys.insert(key)
    });
}

pub fn save_wardrobe_state(state: &WardrobeState) -> Result<(), String> {
    let path = wardrobe_path();
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize wardrobe: {e}"))?;
    crate::config::write_file_safely(&path, json.as_bytes())
        .map_err(|e| format!("Failed to write wardrobe: {e}"))
}

pub fn save_skin_assets(id: &str, assets: &serde_json::Value) -> Result<(), String> {
    let path = skin_assets_path(id);
    let json = serde_json::to_string(assets)
        .map_err(|e| format!("Failed to serialize skin assets: {e}"))?;
    crate::config::write_file_safely(&path, json.as_bytes())
        .map_err(|e| format!("Failed to write skin assets: {e}"))
}

pub fn load_skin_assets(id: &str) -> serde_json::Value {
    let path = skin_assets_path(id);
    let Ok(raw) = fs::read_to_string(&path) else {
        return serde_json::json!({});
    };
    serde_json::from_str(&raw).unwrap_or_else(|_| serde_json::json!({}))
}

pub fn delete_skin_assets(id: &str) {
    let _ = fs::remove_file(skin_assets_path(id));
}

pub fn save_accessory_spec(id: &str, spec: &serde_json::Value) -> Result<(), String> {
    let path = accessory_spec_path(id);
    let json = serde_json::to_string(spec)
        .map_err(|e| format!("Failed to serialize accessory spec: {e}"))?;
    crate::config::write_file_safely(&path, json.as_bytes())
        .map_err(|e| format!("Failed to write accessory spec: {e}"))
}

pub fn load_accessory_spec(id: &str) -> serde_json::Value {
    let path = accessory_spec_path(id);
    let Ok(raw) = fs::read_to_string(&path) else {
        return serde_json::Value::Null;
    };
    serde_json::from_str(&raw).unwrap_or(serde_json::Value::Null)
}

pub fn delete_accessory_spec(id: &str) {
    let _ = fs::remove_file(accessory_spec_path(id));
}

fn known_accessory_label(id: &str) -> String {
    match id {
        "witch-hat" => "星夜小巫师帽",
        "beret" => "法式奶油贝雷帽",
        "sprout" => "幸运小发芽",
        "halo" => "浮空天使光环",
        "straw-hat" => "夏日海风草帽",
        "fish-clip" => "招财小鱼发卡",
        "chef-hat" => "小主厨高帽",
        "bucket-hat" => "软萌奶酪渔夫帽",
        "pixel-shades" => "大佬像素黑超墨镜",
        "round-glasses" => "学霸金丝圆框眼镜",
        "heart-blush" => "星光爱心腮红贴",
        "red-bowtie" => "绅士丝绒蝴蝶领结",
        "headset" => "KuroCat 霓虹电竞耳机",
        other => other,
    }
    .to_string()
}

fn normalize_community_acc_id(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.starts_with("community:") {
        trimmed.to_string()
    } else {
        format!("community:{trimmed}")
    }
}

/// Strips heavy data URLs out of an accessories JSON object for compact storage in `wardrobe.json`
/// while preserving slot IDs, colors, and X/Y/scale transforms.
pub fn strip_heavy_accessory_fields(raw: &serde_json::Value) -> serde_json::Value {
    let Some(obj) = raw.as_object() else {
        return empty_accessories();
    };
    let mut clean = serde_json::Map::new();
    for k in [
        "headTop",
        "headTopColor",
        "headTopAccent",
        "face",
        "neck",
        "neckColor",
        "neckAccent",
        "headset",
        "transforms",
    ] {
        if let Some(v) = obj.get(k) {
            clean.insert(k.to_string(), v.clone());
        }
    }
    if let Some(slots) = obj.get("customSlotAccessories").and_then(|v| v.as_object()) {
        let mut meta = serde_json::Map::new();
        for (slot, val) in slots {
            if let Some(s_obj) = val.as_object() {
                if let Some(data_url) = s_obj
                    .get("dataUrl")
                    .and_then(|d| d.as_str())
                    .filter(|s| !s.is_empty())
                {
                    let mut entry = serde_json::json!({
                        "id": s_obj.get("id").and_then(|v| v.as_str()).unwrap_or("custom"),
                        "slot": slot,
                        "name": s_obj.get("name").and_then(|v| v.as_str()).unwrap_or("自定义饰品"),
                        "imageHash": fnv1a_64_hex(data_url),
                    });
                    if let Some(src) = s_obj
                        .get("sourceSkinId")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                    {
                        entry["sourceSkinId"] = serde_json::Value::String(src.to_string());
                    }
                    meta.insert(slot.clone(), entry);
                }
            }
        }
        if !meta.is_empty() {
            clean.insert("customSlotMeta".to_string(), serde_json::Value::Object(meta));
        }
    } else if let Some(existing_meta) = obj.get("customSlotMeta").and_then(|v| v.as_object()) {
        if !existing_meta.is_empty() {
            clean.insert(
                "customSlotMeta".to_string(),
                serde_json::Value::Object(existing_meta.clone()),
            );
        }
    }
    if let Some(existing_cmeta) = obj.get("communitySlotMeta").and_then(|v| v.as_object()) {
        if !existing_cmeta.is_empty() {
            clean.insert(
                "communitySlotMeta".to_string(),
                serde_json::Value::Object(existing_cmeta.clone()),
            );
        }
    } else if let Some(cslots) = obj.get("communitySlotAccessories").and_then(|v| v.as_object()) {
        let mut cmeta = serde_json::Map::new();
        for (slot, val) in cslots {
            if let Some(c_obj) = val.as_object() {
                if let Some(raw_cid) = c_obj
                    .get("id")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    let cid = normalize_community_acc_id(raw_cid);
                    let mode = c_obj
                        .get("spec")
                        .and_then(|s| s.get("mode"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("procedural_3d");
                    let mut entry = serde_json::json!({
                        "id": cid,
                        "slot": slot,
                        "name": c_obj.get("name").and_then(|v| v.as_str()).unwrap_or("社区饰品"),
                        "mode": mode,
                    });
                    if let Some(sc) = c_obj.get("shortCode").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                        entry["shortCode"] = serde_json::Value::String(sc.to_string());
                    }
                    cmeta.insert(slot.clone(), entry);
                }
            }
        }
        if !cmeta.is_empty() {
            clean.insert(
                "communitySlotMeta".to_string(),
                serde_json::Value::Object(cmeta),
            );
        }
    }
    serde_json::Value::Object(clean)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSkinResult {
    pub skin: WardrobeImportedSkin,
    pub wardrobe: WardrobeState,
}

/// Imports a full plaza skin package (skin + accessories + optional customParts2D & custom slot PNGs),
/// saves into `cats.json`, `wardrobe.json`, and `wardrobe-skins/<id>.json`, and extracts worn plaza
/// accessories into `wardrobe.imported_accessories`.
pub fn import_skin_package(
    state: &mut WardrobeState,
    payload: serde_json::Value,
) -> Result<ImportSkinResult, String> {
    let Some(obj) = payload.as_object() else {
        return Err("导出码内容必须是合法 JSON 对象".to_string());
    };

    let raw_skin = obj
        .get("skin")
        .ok_or_else(|| "缺少 skin 字段，无法导入".to_string())?;
    let mut cat: CatSkinConfig =
        serde_json::from_value(raw_skin.clone()).map_err(|e| format!("皮肤参数格式无效：{e}"))?;

    let raw_acc = obj
        .get("accessories")
        .cloned()
        .unwrap_or_else(empty_accessories);
    let mut compact_acc = strip_heavy_accessory_fields(&raw_acc);

    let has_part_entries = |v: &serde_json::Value| -> bool {
        v.as_object()
            .map(|m| {
                m.values().any(|p| {
                    p.get("croppedDataUrl")
                        .and_then(|d| d.as_str())
                        .map(|s| !s.is_empty())
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false)
    };
    let custom_parts_2d = obj.get("customParts2D").filter(|v| has_part_entries(v));
    let custom_parts_3d = obj.get("customParts3D").filter(|v| has_part_entries(v));
    let has_custom_parts_2d = custom_parts_2d.is_some();
    let has_custom_parts_3d = custom_parts_3d.is_some();

    let sprite_2d = obj.get("sprite2d").filter(|v| {
        v.get("layers")
            .and_then(|l| l.as_object())
            .map(|m| !m.is_empty())
            .unwrap_or(false)
    });
    let procedural_3d = obj.get("procedural3d").filter(|v| {
        v.get("primitives")
            .and_then(|p| p.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false)
    });
    let glb_3d = obj.get("glb3d").filter(|v| {
        v.as_object()
            .map(|m| {
                m.get("dataUrl").and_then(|s| s.as_str()).map(|s| !s.is_empty()).unwrap_or(false)
                    || m.get("url").and_then(|s| s.as_str()).map(|s| !s.is_empty()).unwrap_or(false)
                    || m.get("assetId").and_then(|s| s.as_str()).map(|s| !s.is_empty()).unwrap_or(false)
            })
            .unwrap_or(false)
    });
    let has_sprite_2d = sprite_2d.is_some();
    let has_procedural_3d = procedural_3d.is_some();
    let has_glb_3d = glb_3d.is_some();
    let character_kind: Option<String> = if has_sprite_2d {
        Some("sprite_2d".to_string())
    } else if has_procedural_3d {
        Some("procedural_3d".to_string())
    } else if has_glb_3d {
        Some("glb_3d".to_string())
    } else {
        obj.get("characterKind")
            .or_else(|| obj.get("kind"))
            .and_then(|v| v.as_str())
            .filter(|&k| k == "parametric_cat" || k == "sprite_2d" || k == "procedural_3d" || k == "glb_3d")
            .map(|s| s.to_string())
    };

    let character_type: Option<String> = obj
        .get("characterType")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| matches!(s.as_str(), "cat" | "animal" | "anime" | "mascot" | "meme"));

    let raw_short_code = obj
        .get("shortCode")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty());

    let code_mode: Option<&str> = raw_short_code.as_deref().and_then(|sc| {
        if sc.starts_with("KC2D-") {
            Some("2d")
        } else if sc.starts_with("KC3D-") {
            Some("3d")
        } else {
            None
        }
    });

    let parsed_dimensions: Vec<String> = obj
        .get("dimensions")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .filter(|&s| s == "2d" || s == "3d")
                .map(|s| s.to_string())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let preferred_mode = if has_sprite_2d {
        "2d".to_string()
    } else if has_procedural_3d || has_glb_3d {
        "3d".to_string()
    } else if has_custom_parts_3d && !has_custom_parts_2d {
        "3d".to_string()
    } else if has_custom_parts_2d && !has_custom_parts_3d {
        "2d".to_string()
    } else if let Some(pm) = obj
        .get("preferredMode")
        .and_then(|v| v.as_str())
        .filter(|&s| s == "2d" || s == "3d")
    {
        pm.to_string()
    } else if let Some(cm) = code_mode {
        cm.to_string()
    } else if parsed_dimensions.iter().any(|d| d == "3d") {
        "3d".to_string()
    } else if !parsed_dimensions.is_empty() {
        parsed_dimensions[0].clone()
    } else {
        "3d".to_string()
    };

    let dimensions: Vec<String> = if !parsed_dimensions.is_empty() {
        parsed_dimensions
    } else {
        vec![preferred_mode.clone()]
    };

    let short_code = raw_short_code.unwrap_or_else(|| {
        let prefix = if preferred_mode == "2d" { "KC2D" } else { "KC3D" };
        format!("{prefix}-{}", now_unix_secs() % 1_000_000)
    });

    let raw_id = obj
        .get("id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&cat.id);
    let base_id_sanitized = cats::sanitize_cat_id(raw_id);
    let base_stripped = base_id_sanitized
        .strip_suffix("-2d")
        .or_else(|| base_id_sanitized.strip_suffix("-3d"))
        .unwrap_or(&base_id_sanitized);
    let clean_id = if is_builtin_cat_id(base_stripped) || base_stripped.is_empty() {
        let code_slug = cats::sanitize_cat_id(&short_code);
        let slug_base = code_slug
            .strip_suffix("-2d")
            .or_else(|| code_slug.strip_suffix("-3d"))
            .unwrap_or(&code_slug);
        cats::sanitize_cat_id(&format!("plaza-{slug_base}-{preferred_mode}"))
    } else {
        cats::sanitize_cat_id(&format!("{base_stripped}-{preferred_mode}"))
    };

    let title = obj
        .get("title")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if cat.name.trim().is_empty() {
                "导入小猫"
            } else {
                cat.name.trim()
            }
        })
        .chars()
        .take(32)
        .collect::<String>();

    cat.id = clean_id.clone();
    cat.name = title.clone();
    cat.builtin = false;
    let saved_cat = cats::upsert_custom_cat(cat)?;
    stamp_custom_slot_meta_owner(&mut compact_acc, &clean_id);

    // Persist any embedded communitySlotAccessories specs (e.g. parametric cats carrying procedural_3d / sticker_2d / glb_3d features)
    if let Some(comm_slots) = raw_acc
        .get("communitySlotAccessories")
        .and_then(|v| v.as_object())
    {
        for (slot, val) in comm_slots {
            if !matches!(slot.as_str(), "headTop" | "face" | "neck") {
                continue;
            }
            if let Some(c_obj) = val.as_object() {
                if let (Some(raw_cid), Some(spec)) = (
                    c_obj.get("id").and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()),
                    c_obj.get("spec").filter(|v| v.is_object()),
                ) {
                    let cid = normalize_community_acc_id(raw_cid);
                    save_accessory_spec(&cid, spec)?;
                }
            }
        }
    }

    let custom_slot_accs = raw_acc.get("customSlotAccessories").filter(|v| {
        v.as_object()
            .map(|m| {
                m.values().any(|entry| {
                    entry
                        .get("dataUrl")
                        .and_then(|d| d.as_str())
                        .map(|s| !s.is_empty())
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false)
    });
    let custom_sticker = raw_acc.get("customSticker").filter(|v| {
        v.get("dataUrl")
            .and_then(|d| d.as_str())
            .map(|s| !s.is_empty())
            .unwrap_or(false)
    });

    let has_assets = has_custom_parts_2d
        || has_custom_parts_3d
        || has_sprite_2d
        || has_procedural_3d
        || has_glb_3d
        || custom_slot_accs.is_some()
        || custom_sticker.is_some();
    if has_assets {
        let assets_doc = serde_json::json!({
            "customParts2D": custom_parts_2d.cloned().unwrap_or_else(|| serde_json::json!({})),
            "customParts3D": custom_parts_3d.cloned().unwrap_or_else(|| serde_json::json!({})),
            "customSlotAccessories": custom_slot_accs.cloned().unwrap_or_else(|| serde_json::json!({})),
            "customSticker": custom_sticker.cloned().unwrap_or(serde_json::Value::Null),
            "sprite2d": sprite_2d.cloned().unwrap_or(serde_json::Value::Null),
            "procedural3d": procedural_3d.cloned().unwrap_or(serde_json::Value::Null),
            "glb3d": glb_3d.cloned().unwrap_or(serde_json::Value::Null),
        });
        save_skin_assets(&clean_id, &assets_doc)?;
    } else {
        delete_skin_assets(&clean_id);
    }

    // Clear stale thumbnails for this skin and persist incoming thumbnail if provided
    delete_thumbs_with_prefix(&format!("cat-3d-{clean_id}"));
    delete_thumbs_with_prefix(&format!("cat-2d-{clean_id}"));
    if let Some(thumb) = obj.get("thumbnail").and_then(|v| v.as_str()) {
        let _ = save_thumb_data_url(&format!("cat-{preferred_mode}-{clean_id}"), thumb);
    }

    let now = now_unix_secs();
    let pinned_first = obj
        .get("pinnedFirst")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let mut entry = WardrobeImportedSkin {
        id: clean_id.clone(),
        short_code: short_code.clone(),
        name: title,
        author: obj
            .get("author")
            .and_then(|v| v.as_str())
            .unwrap_or("社区创作者")
            .trim()
            .chars()
            .take(24)
            .collect(),
        description: obj
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .chars()
            .take(160)
            .collect(),
        character_kind,
        character_type,
        dimensions,
        preferred_mode,
        skin: saved_cat,
        accessories: compact_acc.clone(),
        has_custom_parts_2d,
        has_custom_parts_3d,
        has_sprite_2d,
        has_procedural_3d,
        has_glb_3d,
        pinned_first,
        imported_at: now,
    };

    if let Some(pos) = state
        .imported_skins
        .iter()
        .position(|s| s.id == entry.id || s.short_code == entry.short_code)
    {
        entry.imported_at = state.imported_skins[pos]
            .imported_at
            .saturating_add(1)
            .max(now);
        if entry.pinned_first && pos != 0 {
            state.imported_skins.remove(pos);
            state.imported_skins.insert(0, entry.clone());
        } else {
            state.imported_skins[pos] = entry.clone();
        }
    } else if entry.pinned_first {
        state.imported_skins.insert(0, entry.clone());
    } else {
        let first_unpinned = state
            .imported_skins
            .iter()
            .position(|s| !s.pinned_first)
            .unwrap_or(state.imported_skins.len());
        state.imported_skins.insert(first_unpinned, entry.clone());
    }

    // Extract any worn plaza accessories from this skin into `imported_accessories` (scoped to 2D/3D)
    extract_accessories_into_wardrobe(state, &clean_id, &entry.preferred_mode, &raw_acc, now);

    state.active_accessories = compact_acc;
    state.active_asset_skin_id = if has_assets {
        Some(clean_id.clone())
    } else {
        None
    };

    save_wardrobe_state(state)?;
    Ok(ImportSkinResult {
        skin: entry,
        wardrobe: state.clone(),
    })
}

/// Scans `%APPDATA%\kuro-cat-pet\dropin-packs\*.json` on startup, atomically imports any pending
/// local skin packages via `import_skin_package`, optionally activates them on first import,
/// and marks each file `.imported` so user preferences are never overridden on later launches.
/// Returns `true` if `settings` was modified and should be persisted to disk.
pub fn ingest_dropin_packs(
    state: &mut WardrobeState,
    settings: &mut config::AppSettings,
) -> bool {
    let dir = dropin_packs_dir();
    let Ok(read_dir) = fs::read_dir(&dir) else {
        return false;
    };
    let mut files: Vec<PathBuf> = read_dir
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .and_then(|s| s.to_str())
                    .map(|ext| ext.eq_ignore_ascii_case("json"))
                    .unwrap_or(false)
        })
        .collect();
    files.sort();

    let mut settings_changed = false;
    for path in files {
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        let Ok(payload) = serde_json::from_str::<serde_json::Value>(&raw) else {
            continue;
        };
        let Some(obj) = payload.as_object() else {
            continue;
        };
        if obj.get("kind").and_then(|v| v.as_str()) != Some("kurocat_skin_package") {
            continue;
        }
        let activate_on_import = obj
            .get("activateOnImport")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let pref_kb_layout = obj
            .get("preferredKeyboardLayout")
            .and_then(|v| v.as_str())
            .map(config::normalize_keyboard_layout);
        let pref_kb_orient = obj
            .get("preferredKeyboardOrientation")
            .and_then(|v| v.as_str())
            .map(config::normalize_keyboard_orientation);

        match import_skin_package(state, payload) {
            Ok(imported) => {
                if activate_on_import {
                    settings.cat_breed = imported.skin.id.clone();
                    if imported.skin.preferred_mode == "2d" || imported.skin.preferred_mode == "3d" {
                        settings.render_mode = imported.skin.preferred_mode.clone();
                    }
                    if let Some(layout) = pref_kb_layout {
                        settings.keyboard_layout = layout;
                    }
                    if let Some(orient) = pref_kb_orient {
                        settings.keyboard_orientation = orient;
                    }
                    settings_changed = true;
                }
                let done_name = format!(
                    "{}.imported",
                    path.file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("pack.json")
                );
                let done_path = dir.join(done_name);
                let _ = fs::remove_file(&done_path);
                if fs::rename(&path, &done_path).is_err() {
                    let _ = fs::remove_file(&path);
                }
            }
            Err(err) => {
                eprintln!("[KuroCat] dropin pack import skipped ({:?}): {}", path, err);
            }
        }
    }
    settings_changed
}

fn extract_accessories_into_wardrobe(
    state: &mut WardrobeState,
    skin_id: &str,
    dimension: &str,
    raw_acc: &serde_json::Value,
    now: u64,
) {
    let Some(obj) = raw_acc.as_object() else {
        return;
    };
    let dim = if dimension == "2d" { "2d" } else { "3d" };
    let transforms = obj.get("transforms").and_then(|v| v.as_object());

    for (slot, color_key, accent_key) in [
        ("headTop", Some("headTopColor"), Some("headTopAccent")),
        ("face", None, None),
        ("neck", Some("neckColor"), Some("neckAccent")),
    ] {
        if let Some(acc_id) = obj
            .get(slot)
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            // Never add a duplicate if this accessory already exists for the same (dimension, slot, accessory_id)
            let already_exists = state.imported_accessories.iter().any(|existing| {
                !existing.has_custom_image
                    && acc_dim_str(existing) == dim
                    && existing.slot == slot
                    && existing.accessory_id == acc_id
            });
            if already_exists {
                continue;
            }
            let color = color_key
                .and_then(|k| obj.get(k))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let accent = accent_key
                .and_then(|k| obj.get(k))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let transform = transforms.and_then(|t| t.get(slot)).cloned();
            let item_id = format!("acc-{dim}-{slot}-{acc_id}");
            let item = WardrobeImportedAccessory {
                id: item_id,
                source_skin_id: Some(skin_id.to_string()),
                dimension: Some(dim.to_string()),
                slot: slot.to_string(),
                accessory_id: acc_id.to_string(),
                name: known_accessory_label(acc_id),
                short_code: None,
                community_mode: None,
                has_community_spec: false,
                color,
                accent,
                transform,
                has_custom_image: false,
                image_hash: None,
                imported_at: now,
            };
            state.imported_accessories.insert(0, item);
        }
    }

    if let Some(custom_slots) = obj.get("customSlotAccessories").and_then(|v| v.as_object()) {
        for (slot, val) in custom_slots {
            if let Some(s_obj) = val.as_object() {
                let Some(data_url) = s_obj
                    .get("dataUrl")
                    .and_then(|d| d.as_str())
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                let name = s_obj
                    .get("name")
                    .and_then(|v| v.as_str())
                    .unwrap_or("自定义饰品")
                    .to_string();
                let img_hash = fnv1a_64_hex(data_url);
                let transform = transforms.and_then(|t| t.get(slot)).cloned();
                // Never add a duplicate custom uploaded accessory with the same image hash in the same (dim, slot),
                // but refresh metadata & ensure source_skin_id still points to an existing assets file.
                if let Some(existing) = state.imported_accessories.iter_mut().find(|existing| {
                    existing.has_custom_image
                        && acc_dim_str(existing) == dim
                        && existing.slot == *slot
                        && (existing.image_hash.as_deref() == Some(img_hash.as_str())
                            || (existing.image_hash.is_none() && existing.name == name))
                }) {
                    existing.name = name;
                    if existing.image_hash.is_none() {
                        existing.image_hash = Some(img_hash);
                    }
                    if transform.is_some() {
                        existing.transform = transform;
                    }
                    let old_file_exists = existing
                        .source_skin_id
                        .as_deref()
                        .map(|sid| skin_assets_path(sid).is_file())
                        .unwrap_or(false);
                    if !old_file_exists || existing.source_skin_id.as_deref() == Some(skin_id) {
                        existing.source_skin_id = Some(skin_id.to_string());
                    }
                    existing.imported_at = existing.imported_at.saturating_add(1).max(now);
                    continue;
                }
                let item_id = format!("acc-custom-{dim}-{slot}-{}", &img_hash[..8]);
                let item = WardrobeImportedAccessory {
                    id: item_id,
                    source_skin_id: Some(skin_id.to_string()),
                    dimension: Some(dim.to_string()),
                    slot: slot.clone(),
                    accessory_id: "custom".to_string(),
                    name,
                    short_code: None,
                    community_mode: None,
                    has_community_spec: false,
                    color: None,
                    accent: None,
                    transform,
                    has_custom_image: true,
                    image_hash: Some(img_hash),
                    imported_at: now,
                };
                state.imported_accessories.insert(0, item);
            }
        }
    }

    if let Some(comm_slots) = obj
        .get("communitySlotAccessories")
        .and_then(|v| v.as_object())
    {
        for (slot, val) in comm_slots {
            if !matches!(slot.as_str(), "headTop" | "face" | "neck") {
                continue;
            }
            let Some(c_obj) = val.as_object() else {
                continue;
            };
            let Some(raw_cid) = c_obj
                .get("id")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let cid = normalize_community_acc_id(raw_cid);
            let Some(spec) = c_obj.get("spec").filter(|v| v.is_object()) else {
                continue;
            };
            let mode = spec
                .get("mode")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| matches!(*s, "procedural_3d" | "sticker_2d" | "glb_3d"))
                .unwrap_or("procedural_3d");
            let name = c_obj
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("社区饰品")
                .to_string();
            let short_code = c_obj
                .get("shortCode")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_ascii_uppercase())
                .filter(|s| !s.is_empty());
            let transform = transforms.and_then(|t| t.get(slot)).cloned();
            let target_dims: Vec<&str> = if mode == "sticker_2d" {
                vec!["3d", "2d"]
            } else {
                vec!["3d"]
            };
            for target_dim in target_dims {
                if let Some(existing) = state.imported_accessories.iter_mut().find(|a| {
                    a.has_community_spec
                        && acc_dim_str(a) == target_dim
                        && a.slot == *slot
                        && a.accessory_id == cid
                }) {
                    existing.name = name.clone();
                    if short_code.is_some() {
                        existing.short_code = short_code.clone();
                    }
                    existing.community_mode = Some(mode.to_string());
                    if transform.is_some() {
                        existing.transform = transform.clone();
                    }
                    existing.imported_at = existing.imported_at.saturating_add(1).max(now);
                } else {
                    let item = WardrobeImportedAccessory {
                        id: format!("acc-{target_dim}-{slot}-{cid}"),
                        source_skin_id: Some(skin_id.to_string()),
                        dimension: Some(target_dim.to_string()),
                        slot: slot.clone(),
                        accessory_id: cid.to_string(),
                        name: name.clone(),
                        short_code: short_code.clone(),
                        community_mode: Some(mode.to_string()),
                        has_community_spec: true,
                        color: None,
                        accent: None,
                        transform: transform.clone(),
                        has_custom_image: false,
                        image_hash: None,
                        imported_at: now,
                    };
                    state.imported_accessories.insert(0, item);
                }
            }
        }
    }
}

/// Syncs user accessory adjustments (X/Y/scale transforms and colors) made in the client Wardrobe
/// back into the active imported skin (if wearing one) and the corresponding `imported_accessories` entries.
pub fn sync_adjusted_accessories(
    state: &mut WardrobeState,
    active_skin_id: &str,
    active_dim: &str,
    persist_to_skin: bool,
) {
    let dim = if active_dim == "2d" { "2d" } else { "3d" };
    if persist_to_skin {
        if let Some(skin_entry) = state
            .imported_skins
            .iter_mut()
            .find(|s| s.id == active_skin_id)
        {
            skin_entry.accessories = state.active_accessories.clone();
        } else {
            let clean_id = cats::sanitize_cat_id(active_skin_id);
            if !clean_id.is_empty() {
                let key = format!("{dim}:{clean_id}");
                if loadout_has_any_accessory(&state.active_accessories) {
                    state
                        .skin_accessories
                        .insert(key.clone(), state.active_accessories.clone());
                    if loadout_has_custom_slot_meta(&state.active_accessories) {
                        if let Some(owner) = &state.active_asset_skin_id {
                            state.skin_asset_owners.insert(key, owner.clone());
                        }
                    } else {
                        state.skin_asset_owners.remove(&key);
                    }
                } else {
                    state.skin_accessories.remove(&key);
                    state.skin_asset_owners.remove(&key);
                }
            }
        }
    }

    let Some(obj) = state.active_accessories.as_object() else {
        return;
    };
    let transforms = obj.get("transforms").and_then(|v| v.as_object());

    for (slot, color_key, accent_key) in [
        ("headTop", Some("headTopColor"), Some("headTopAccent")),
        ("face", None, None),
        ("neck", Some("neckColor"), Some("neckAccent")),
    ] {
        if let Some(acc_id) = obj.get(slot).and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            let tf = transforms.and_then(|t| t.get(slot)).cloned();
            let col = color_key
                .and_then(|k| obj.get(k))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            let accent = accent_key
                .and_then(|k| obj.get(k))
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            if let Some(entry) = state.imported_accessories.iter_mut().find(|a| {
                !a.has_custom_image
                    && acc_dim_str(a) == dim
                    && a.slot == slot
                    && a.accessory_id == acc_id
            }) {
                if tf.is_some() {
                    entry.transform = tf;
                }
                if col.is_some() {
                    entry.color = col;
                }
                if accent.is_some() {
                    entry.accent = accent;
                }
            }
        }
    }

    if let Some(custom_meta) = obj.get("customSlotMeta").and_then(|v| v.as_object()) {
        for (slot, meta_val) in custom_meta {
            let custom_id = meta_val.get("id").and_then(|v| v.as_str());
            let custom_hash = meta_val.get("imageHash").and_then(|v| v.as_str());
            let custom_owner = meta_val
                .get("sourceSkinId")
                .and_then(|v| v.as_str())
                .or(state.active_asset_skin_id.as_deref());
            let tf = transforms.and_then(|t| t.get(slot)).cloned();
            if let Some(tf_val) = tf {
                if let Some(entry) = state.imported_accessories.iter_mut().find(|a| {
                    a.has_custom_image
                        && acc_dim_str(a) == dim
                        && a.slot == *slot
                        && (custom_hash
                            .map(|ih| a.image_hash.as_deref() == Some(ih))
                            .unwrap_or(false)
                            || custom_id.map(|cid| a.id == cid).unwrap_or(false)
                            || custom_owner
                                .map(|oid| a.source_skin_id.as_deref() == Some(oid))
                                .unwrap_or(false))
                }) {
                    entry.transform = Some(tf_val);
                }
            }
        }
    }

    if let Some(comm_meta) = obj.get("communitySlotMeta").and_then(|v| v.as_object()) {
        for (slot, meta_val) in comm_meta {
            let Some(cid) = meta_val.get("id").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) else {
                continue;
            };
            let tf = transforms.and_then(|t| t.get(slot)).cloned();
            if let Some(tf_val) = tf {
                if let Some(entry) = state.imported_accessories.iter_mut().find(|a| {
                    a.has_community_spec
                        && acc_dim_str(a) == dim
                        && a.slot == *slot
                        && a.accessory_id == cid
                }) {
                    entry.transform = Some(tf_val);
                }
            }
        }
    }
}

pub fn delete_imported_skin(state: &mut WardrobeState, id: &str) -> Result<bool, String> {
    let clean_id = cats::sanitize_cat_id(id);
    if is_builtin_cat_id(&clean_id) {
        return Err("客户端初始预设不可删除".to_string());
    }
    let before = state.imported_skins.len();
    state.imported_skins.retain(|s| s.id != clean_id);
    // Remove custom-image accessories strictly owned by this skin
    state
        .imported_accessories
        .retain(|a| !(a.has_custom_image && a.source_skin_id.as_deref() == Some(clean_id.as_str())));
    let _ = reconcile_dangling_accessories(state);
    let _ = cats::delete_custom_cat(&clean_id);
    delete_skin_assets(&clean_id);
    delete_thumbs_with_prefix(&format!("cat-3d-{clean_id}"));
    delete_thumbs_with_prefix(&format!("cat-2d-{clean_id}"));
    if state.active_asset_skin_id.as_deref() == Some(clean_id.as_str()) {
        state.active_asset_skin_id = None;
        state.active_accessories = empty_accessories();
    }
    save_wardrobe_state(state)?;
    Ok(state.imported_skins.len() < before)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportAccessoryResult {
    pub accessory: WardrobeImportedAccessory,
    pub wardrobe: WardrobeState,
}

/// Imports a standalone accessory from a `KCA-` / `KCA1-` code (built-in or community `procedural_3d`/`sticker_2d`/`glb_3d`)
/// into `imported_accessories` (deduplicated per supported dimension) and optionally equips ONLY its slot onto the active cat
/// without replacing the current cat skin or other accessory slots.
pub fn import_single_accessory(
    state: &mut WardrobeState,
    payload: serde_json::Value,
    equip_immediately: bool,
) -> Result<ImportAccessoryResult, String> {
    let community_spec_to_save = payload
        .get("communitySpec")
        .filter(|v| v.is_object())
        .cloned();
    let res = import_single_accessory_in_memory(state, payload, equip_immediately)?;
    if let Some(spec) = community_spec_to_save {
        save_accessory_spec(&res.accessory.accessory_id, &spec)?;
    }
    save_wardrobe_state(state)?;
    Ok(res)
}

fn import_single_accessory_in_memory(
    state: &mut WardrobeState,
    payload: serde_json::Value,
    equip_immediately: bool,
) -> Result<ImportAccessoryResult, String> {
    let obj = payload
        .as_object()
        .ok_or_else(|| "饰品包格式无效：必须为 JSON 对象".to_string())?;
    let slot = obj
        .get("slot")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| matches!(*s, "headTop" | "face" | "neck" | "headset"))
        .ok_or_else(|| "饰品槽位无效（仅支持 headTop / face / neck / headset）".to_string())?;
    let accessory_id = obj
        .get("accessoryId")
        .or_else(|| obj.get("id"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && s.len() <= 96)
        .ok_or_else(|| "饰品 ID 无效".to_string())?;

    let community_spec = obj.get("communitySpec").filter(|v| v.is_object());
    let has_community_spec = community_spec.is_some();
    if has_community_spec && slot == "headset" {
        return Err("社区饰品仅支持 headTop / face / neck 槽位".to_string());
    }
    let community_mode = community_spec
        .and_then(|v| v.get("mode"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| matches!(s.as_str(), "procedural_3d" | "sticker_2d" | "glb_3d"));
    let short_code = obj
        .get("shortCode")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_uppercase())
        .filter(|s| !s.is_empty());

    let display_name = obj
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| known_accessory_label(accessory_id));

    let color = obj
        .get("color")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let accent = obj
        .get("accent")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let transform = obj.get("transform").filter(|v| v.is_object()).cloned();

    let mut dims: Vec<String> = obj
        .get("dimensions")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().to_ascii_lowercase())
                .filter(|s| s == "3d" || s == "2d")
                .collect()
        })
        .unwrap_or_default();
    if dims.is_empty() {
        dims = if has_community_spec && community_mode.as_deref() != Some("sticker_2d") {
            vec!["3d".to_string()]
        } else {
            vec!["3d".to_string(), "2d".to_string()]
        };
    }
    dims.sort();
    dims.dedup();
    // Keep 3d first when both are present
    dims.sort_by(|a, b| b.cmp(a));

    let now = now_unix_secs();
    let mut primary_entry: Option<WardrobeImportedAccessory> = None;

    for dim in &dims {
        if let Some(existing) = state.imported_accessories.iter_mut().find(|a| {
            !a.has_custom_image
                && a.has_community_spec == has_community_spec
                && acc_dim_str(a) == dim.as_str()
                && a.slot == slot
                && a.accessory_id == accessory_id
        }) {
            existing.name = display_name.clone();
            if short_code.is_some() {
                existing.short_code = short_code.clone();
            }
            if community_mode.is_some() {
                existing.community_mode = community_mode.clone();
            }
            if color.is_some() {
                existing.color = color.clone();
            }
            if accent.is_some() {
                existing.accent = accent.clone();
            }
            if transform.is_some() {
                existing.transform = transform.clone();
            }
            existing.imported_at = existing.imported_at.saturating_add(1).max(now);
            if primary_entry.is_none() {
                primary_entry = Some(existing.clone());
            }
        } else {
            let item = WardrobeImportedAccessory {
                id: format!("acc-{dim}-{slot}-{accessory_id}"),
                source_skin_id: None,
                dimension: Some(dim.clone()),
                slot: slot.to_string(),
                accessory_id: accessory_id.to_string(),
                name: display_name.clone(),
                short_code: short_code.clone(),
                community_mode: community_mode.clone(),
                has_community_spec,
                color: color.clone(),
                accent: accent.clone(),
                transform: transform.clone(),
                has_custom_image: false,
                image_hash: None,
                imported_at: now,
            };
            if primary_entry.is_none() {
                primary_entry = Some(item.clone());
            }
            state.imported_accessories.insert(0, item);
        }
    }

    if equip_immediately {
        if !state.active_accessories.is_object() {
            state.active_accessories = empty_accessories();
        }
        if let Some(active) = state.active_accessories.as_object_mut() {
            if has_community_spec {
                // Clear built-in & customSlotMeta on this slot and equip communitySlotMeta
                active.insert(slot.to_string(), serde_json::Value::Null);
                if slot == "headTop" {
                    active.remove("headTopColor");
                    active.remove("headTopAccent");
                } else if slot == "neck" {
                    active.remove("neckColor");
                    active.remove("neckAccent");
                }
                let remove_meta = if let Some(meta) =
                    active.get_mut("customSlotMeta").and_then(|v| v.as_object_mut())
                {
                    meta.remove(slot);
                    meta.is_empty()
                } else {
                    false
                };
                if remove_meta {
                    active.remove("customSlotMeta");
                }
                let mut c_entry = serde_json::json!({
                    "id": accessory_id,
                    "slot": slot,
                    "name": display_name,
                    "mode": community_mode.as_deref().unwrap_or("procedural_3d"),
                });
                if let Some(sc) = &short_code {
                    c_entry["shortCode"] = serde_json::Value::String(sc.clone());
                }
                let cmap = active
                    .entry("communitySlotMeta".to_string())
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(cobj) = cmap.as_object_mut() {
                    cobj.insert(slot.to_string(), c_entry);
                }
            } else if slot == "headset" {
                active.insert("headset".to_string(), serde_json::Value::Bool(true));
            } else {
                active.insert(
                    slot.to_string(),
                    serde_json::Value::String(accessory_id.to_string()),
                );
                if slot == "headTop" {
                    if let Some(c) = &color {
                        active.insert("headTopColor".to_string(), serde_json::Value::String(c.clone()));
                    } else {
                        active.remove("headTopColor");
                    }
                    if let Some(a) = &accent {
                        active.insert("headTopAccent".to_string(), serde_json::Value::String(a.clone()));
                    } else {
                        active.remove("headTopAccent");
                    }
                } else if slot == "neck" {
                    if let Some(c) = &color {
                        active.insert("neckColor".to_string(), serde_json::Value::String(c.clone()));
                    } else {
                        active.remove("neckColor");
                    }
                    if let Some(a) = &accent {
                        active.insert("neckAccent".to_string(), serde_json::Value::String(a.clone()));
                    } else {
                        active.remove("neckAccent");
                    }
                }
                let remove_cmeta = if let Some(cmeta) =
                    active.get_mut("communitySlotMeta").and_then(|v| v.as_object_mut())
                {
                    cmeta.remove(slot);
                    cmeta.is_empty()
                } else {
                    false
                };
                if remove_cmeta {
                    active.remove("communitySlotMeta");
                }
            }
            if !has_community_spec {
                let remove_meta = if let Some(meta) =
                    active.get_mut("customSlotMeta").and_then(|v| v.as_object_mut())
                {
                    meta.remove(slot);
                    meta.is_empty()
                } else {
                    false
                };
                if remove_meta {
                    active.remove("customSlotMeta");
                }
            }
            if let Some(tf) = &transform {
                let tmap = active
                    .entry("transforms".to_string())
                    .or_insert_with(|| serde_json::json!({}));
                if let Some(tobj) = tmap.as_object_mut() {
                    tobj.insert(slot.to_string(), tf.clone());
                }
            } else {
                remove_slot_transform(active, slot);
            }
        }
    }

    Ok(ImportAccessoryResult {
        accessory: primary_entry.unwrap(),
        wardrobe: state.clone(),
    })
}

pub fn delete_imported_accessory_in_memory(
    state: &mut WardrobeState,
    acc_entry_id: &str,
) -> Option<(WardrobeImportedAccessory, Vec<String>)> {
    let target = state
        .imported_accessories
        .iter()
        .find(|a| a.id == acc_entry_id)
        .cloned()?;
    let removed_dim = acc_dim_str(&target).to_string();
    state.imported_accessories.retain(|a| a.id != acc_entry_id);

    // 1) Unequip from active_accessories if currently worn
    let slot = target.slot.as_str();
    if target.has_community_spec {
        strip_community_accessory_from_loadout(
            &mut state.active_accessories,
            slot,
            Some(&target.accessory_id),
            false,
        );
    } else if target.has_custom_image {
        let is_active_owner = target.source_skin_id.is_some()
            && state.active_asset_skin_id.as_deref() == target.source_skin_id.as_deref();
        strip_custom_accessory_from_loadout(
            &mut state.active_accessories,
            slot,
            Some(&target.id),
            target.image_hash.as_deref(),
            is_active_owner,
        );
    } else {
        strip_builtin_accessory_from_loadout(&mut state.active_accessories, slot, &target.accessory_id);
    }

    // 2) Strip the deleted accessory from every matching-dimension imported skin so clicking Skin A never resurrects it!
    let mut affected_skin_ids = Vec::new();
    let now = now_unix_secs();
    for skin in &mut state.imported_skins {
        if skin_dim_str(skin) != removed_dim {
            continue;
        }
        let changed = if target.has_community_spec {
            strip_community_accessory_from_loadout(
                &mut skin.accessories,
                slot,
                Some(&target.accessory_id),
                false,
            )
        } else if target.has_custom_image {
            let is_owner = target.source_skin_id.as_deref() == Some(skin.id.as_str());
            strip_custom_accessory_from_loadout(
                &mut skin.accessories,
                slot,
                Some(&target.id),
                target.image_hash.as_deref(),
                is_owner,
            )
        } else {
            strip_builtin_accessory_from_loadout(&mut skin.accessories, slot, &target.accessory_id)
        };
        if changed {
            if target.has_custom_image || target.has_community_spec {
                skin.imported_at = skin.imported_at.saturating_add(1).max(now);
            }
            affected_skin_ids.push(skin.id.clone());
        }
    }

    // 3) Strip from saved built-in / non-imported skin loadouts in the same dimension
    let dim_prefix = format!("{removed_dim}:");
    let mut empty_keys = Vec::new();
    for (key, loadout) in &mut state.skin_accessories {
        if !key.starts_with(&dim_prefix) {
            continue;
        }
        if target.has_community_spec {
            strip_community_accessory_from_loadout(
                loadout,
                slot,
                Some(&target.accessory_id),
                false,
            );
        } else if target.has_custom_image {
            let is_owner = target.source_skin_id.is_some()
                && state.skin_asset_owners.get(key).map(|s| s.as_str())
                    == target.source_skin_id.as_deref();
            strip_custom_accessory_from_loadout(
                loadout,
                slot,
                Some(&target.id),
                target.image_hash.as_deref(),
                is_owner,
            );
        } else {
            strip_builtin_accessory_from_loadout(loadout, slot, &target.accessory_id);
        }
        if !loadout_has_custom_slot_meta(loadout) {
            state.skin_asset_owners.remove(key);
        }
        if !loadout_has_any_accessory(loadout) {
            empty_keys.push(key.clone());
        }
    }
    for k in empty_keys {
        state.skin_accessories.remove(&k);
        state.skin_asset_owners.remove(&k);
    }

    Some((target, affected_skin_ids))
}

pub fn delete_imported_accessory(state: &mut WardrobeState, acc_entry_id: &str) -> Result<bool, String> {
    let Some((removed, affected_skin_ids)) = delete_imported_accessory_in_memory(state, acc_entry_id)
    else {
        return Ok(false);
    };

    if removed.has_community_spec {
        let still_referenced = state.imported_accessories.iter().any(|a| {
            a.has_community_spec && a.accessory_id == removed.accessory_id
        });
        if !still_referenced {
            delete_accessory_spec(&removed.accessory_id);
        }
        delete_thumbs_with_prefix(&format!("acc-3d-{}", cats::sanitize_cat_id(&removed.accessory_id)));
    } else if removed.has_custom_image {
        delete_thumb(&format!("acc-custom-{}", removed.id));
        if let Some(src_id) = removed.source_skin_id.as_deref() {
            remove_custom_slot_from_skin_assets_file(src_id, &removed.slot);
        }
        for skin_id in &affected_skin_ids {
            if removed.source_skin_id.as_deref() != Some(skin_id.as_str()) {
                remove_custom_slot_from_skin_assets_file(skin_id, &removed.slot);
            }
        }
    }

    for skin_id in &affected_skin_ids {
        delete_thumbs_with_prefix(&format!("cat-3d-{skin_id}"));
        delete_thumbs_with_prefix(&format!("cat-2d-{skin_id}"));
    }

    save_wardrobe_state(state)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_single_accessory_equips_without_duplicating_or_wiping_other_slots() {
        let mut state = WardrobeState::default();
        // Start with face accessory already worn
        state.active_accessories = serde_json::json!({
            "headTop": null,
            "face": "pixel-shades",
            "neck": null,
            "headset": false
        });
        let hat = serde_json::json!({
            "slot": "headTop",
            "accessoryId": "witch-hat",
            "name": "星夜小巫师帽",
            "color": "#2d214a",
            "accent": "#f5c842",
            "dimensions": ["3d", "2d"]
        });
        let res = import_single_accessory_in_memory(&mut state, hat.clone(), true).expect("import should succeed");
        assert_eq!(res.accessory.accessory_id, "witch-hat");
        assert_eq!(state.imported_accessories.len(), 2); // 3d + 2d
        assert_eq!(state.active_accessories["headTop"], "witch-hat");
        assert_eq!(state.active_accessories["face"], "pixel-shades"); // preserved!

        // Re-importing same accessory should deduplicate instead of adding duplicates
        let _ = import_single_accessory_in_memory(&mut state, hat, true).expect("re-import should succeed");
        assert_eq!(state.imported_accessories.len(), 2);
    }

    #[test]
    fn reimporting_remix_does_not_duplicate_existing_accessories_and_separates_2d_3d() {
        let mut state = WardrobeState::default();
        let acc1 = serde_json::json!({
            "headTop": "witch-hat",
            "headTopColor": "#2d214a",
            "face": "pixel-shades",
            "neck": "red-bowtie",
            "customSlotAccessories": {
                "headset": { "id": "c1", "slot": "headset", "name": "自制耳麦", "dataUrl": "data:image/png;base64,AAAA" }
            }
        });
        extract_accessories_into_wardrobe(&mut state, "fox-3d", "3d", &acc1, 100);
        assert_eq!(state.imported_accessories.len(), 4);

        // Remix import in 3D with different hat color + enlarged shades + same custom image should NOT duplicate any item
        let acc2 = serde_json::json!({
            "headTop": "witch-hat",
            "headTopColor": "#ff5566",
            "face": "pixel-shades",
            "neck": "red-bowtie",
            "transforms": { "face": { "x": 0.12, "y": -0.08, "scale": 1.35 } },
            "customSlotAccessories": {
                "headset": { "id": "c2", "slot": "headset", "name": "自制耳麦二创", "dataUrl": "data:image/png;base64,AAAA" }
            }
        });
        extract_accessories_into_wardrobe(&mut state, "fox-remix-3d", "3d", &acc2, 200);
        assert_eq!(state.imported_accessories.len(), 4);

        // Importing the 2D version keeps 2D accessories cleanly separate from 3D
        extract_accessories_into_wardrobe(&mut state, "fox-2d", "2d", &acc1, 300);
        assert_eq!(state.imported_accessories.len(), 8);

        // Syncing adjusted sunglasses transform updates the 3D pixel-shades entry in place
        state.active_accessories = serde_json::json!({
            "face": "pixel-shades",
            "transforms": { "face": { "x": 0.2, "y": 0.1, "scale": 1.4 } }
        });
        sync_adjusted_accessories(&mut state, "fox-remix-3d", "3d", false);
        let shades_3d = state
            .imported_accessories
            .iter()
            .find(|a| a.slot == "face" && a.accessory_id == "pixel-shades" && a.dimension.as_deref() == Some("3d"))
            .expect("3d pixel-shades should exist");
        assert_eq!(
            shades_3d.transform.as_ref().and_then(|t| t.get("scale")).and_then(|v| v.as_f64()),
            Some(1.4)
        );
    }

    #[test]
    fn thumb_key_sanitization_and_validation_rejects_bad_inputs() {
        assert_eq!(sanitize_thumb_key("cat-3d-Black_01!../"), "cat-3d-black_01");
        assert!(save_thumb_data_url("cat-3d-test", "data:image/svg+xml,<svg/>").is_err());
        assert!(save_thumb_data_url("///", "data:image/webp;base64,AA==").is_err());
    }

    #[test]
    fn imported_skin_deserializes_legacy_entries_without_has_custom_parts_3d() {
        let legacy = serde_json::json!({
            "id": "plaza-demo-2d",
            "shortCode": "KC2D-DEMO01",
            "name": "旧版小猫",
            "skin": {
                "id": "plaza-demo-2d",
                "name": "旧版小猫",
                "furColor": "#141314",
                "eyeColorTop": "#d4f044",
                "eyeColorBottom": "#a8c030"
            },
            "hasCustomParts2D": true
        });
        let parsed: WardrobeImportedSkin = serde_json::from_value(legacy).expect("legacy json should parse");
        assert!(parsed.has_custom_parts_2d);
        assert!(!parsed.has_custom_parts_3d);

        // Verify serde emits exact camelCase+D keys matching TypeScript (`hasCustomParts2D` / `hasCustomParts3D`)
        let serialized = serde_json::to_value(&parsed).expect("serialize should succeed");
        assert_eq!(serialized.get("hasCustomParts2D").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(serialized.get("hasCustomParts3D").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(serialized.get("hasSprite2D").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(serialized.get("hasProcedural3D").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(serialized.get("hasGlb3D").and_then(|v| v.as_bool()), Some(false));
    }

    #[test]
    fn imported_skin_roundtrips_open_character_flags_matching_typescript() {
        let open_entry = serde_json::json!({
            "id": "skin-6b1589c1-54174d-2d",
            "shortCode": "KC2D-MHBMCA",
            "name": "金链胖奶牛 · 高顶礼帽",
            "characterKind": "sprite_2d",
            "characterType": "cat",
            "dimensions": ["2d"],
            "preferredMode": "2d",
            "skin": {
                "id": "skin-6b1589c1-54174d-2d",
                "name": "金链胖奶牛 · 高顶礼帽",
                "furColor": "#17161c",
                "eyeColorTop": "#d4f044",
                "eyeColorBottom": "#a8c030"
            },
            "hasSprite2D": true,
            "hasProcedural3D": false,
            "hasGlb3D": false
        });
        let parsed: WardrobeImportedSkin =
            serde_json::from_value(open_entry).expect("open character json should parse");
        assert_eq!(parsed.character_kind.as_deref(), Some("sprite_2d"));
        assert_eq!(parsed.character_type.as_deref(), Some("cat"));
        assert!(parsed.has_sprite_2d);
        assert!(!parsed.has_procedural_3d);
        assert!(!parsed.has_glb_3d);

        let serialized = serde_json::to_value(&parsed).expect("serialize should succeed");
        assert_eq!(
            serialized.get("characterKind").and_then(|v| v.as_str()),
            Some("sprite_2d")
        );
        assert_eq!(
            serialized.get("characterType").and_then(|v| v.as_str()),
            Some("cat")
        );
        assert_eq!(serialized.get("hasSprite2D").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(serialized.get("hasProcedural3D").and_then(|v| v.as_bool()), Some(false));
        assert_eq!(serialized.get("hasGlb3D").and_then(|v| v.as_bool()), Some(false));
    }

    fn make_test_skin(id: &str, dim: &str, accessories: serde_json::Value) -> WardrobeImportedSkin {
        let cat: CatSkinConfig = serde_json::from_value(serde_json::json!({
            "id": id,
            "name": id,
            "furColor": "#f6f2eb",
            "eyeColorTop": "#5bb4f0",
            "eyeColorBottom": "#2d79c7",
            "builtin": false
        }))
        .expect("cat config should parse");
        WardrobeImportedSkin {
            id: id.to_string(),
            short_code: if dim == "2d" {
                format!("KC2D-{id}")
            } else {
                format!("KC3D-{id}")
            },
            name: id.to_string(),
            author: "tester".to_string(),
            description: String::new(),
            character_kind: None,
            character_type: None,
            dimensions: vec![dim.to_string()],
            preferred_mode: dim.to_string(),
            skin: cat,
            accessories,
            has_custom_parts_2d: false,
            has_custom_parts_3d: false,
            has_sprite_2d: false,
            has_procedural_3d: false,
            has_glb_3d: false,
            pinned_first: false,
            imported_at: 1000,
        }
    }

    #[test]
    fn switching_skins_swaps_accessories_and_deleting_accessory_never_resurrects_on_skin_a() {
        let mut state = WardrobeState::default();
        let acc_a = serde_json::json!({
            "headTop": "beret",
            "headTopColor": "#c44552",
            "headTopAccent": "#f5d27a",
            "face": "round-glasses",
            "neck": null,
            "headset": false,
            "transforms": { "headTop": { "x": 0.1, "y": -0.05, "scale": 1.1 } }
        });
        let skin_a = make_test_skin("scholar-ragdoll-beret-3d", "3d", acc_a.clone());
        state.imported_skins.push(skin_a);
        extract_accessories_into_wardrobe(&mut state, "scholar-ragdoll-beret-3d", "3d", &acc_a, 1000);

        // 1) Equip Skin A -> beret + round-glasses active
        apply_skin_loadout_in_memory(&mut state, "scholar-ragdoll-beret-3d", "3d", false);
        assert_eq!(state.active_accessories["headTop"], "beret");
        assert_eq!(state.active_accessories["face"], "round-glasses");

        // 2) BUG 1 check: Click built-in Skin B ("ragdoll") -> Skin A's beret & glasses are unequipped!
        apply_skin_loadout_in_memory(&mut state, "ragdoll", "3d", false);
        assert!(state.active_accessories["headTop"].is_null());
        assert!(state.active_accessories["face"].is_null());

        // 3) While on Skin B, delete Skin A's beret from imported_accessories
        let (_, affected) = delete_imported_accessory_in_memory(&mut state, "acc-3d-headTop-beret")
            .expect("beret should exist and be deleted");
        assert_eq!(affected, vec!["scholar-ragdoll-beret-3d".to_string()]);
        assert!(state.imported_skins[0].accessories["headTop"].is_null());
        assert!(state.imported_skins[0].accessories.get("headTopColor").is_none());
        assert!(state.imported_skins[0].accessories.get("transforms").is_none());
        assert_eq!(state.imported_skins[0].accessories["face"], "round-glasses");

        // 4) BUG 2 check: Click Skin A again -> beret must NOT reappear, while round-glasses remains!
        apply_skin_loadout_in_memory(&mut state, "scholar-ragdoll-beret-3d", "3d", false);
        assert!(state.active_accessories["headTop"].is_null());
        assert_eq!(state.active_accessories["face"], "round-glasses");
    }

    #[test]
    fn builtin_skins_remember_their_own_accessories_and_switch_cleanly_between_presets() {
        let mut state = WardrobeState::default();
        let chef_hat = serde_json::json!({
            "slot": "headTop",
            "accessoryId": "chef-hat",
            "name": "小主厨高帽",
            "dimensions": ["3d"]
        });
        import_single_accessory_in_memory(&mut state, chef_hat, false).expect("import chef hat");

        let acc_a = serde_json::json!({
            "headTop": "beret",
            "face": null,
            "neck": null,
            "headset": false
        });
        state
            .imported_skins
            .push(make_test_skin("skin-a-3d", "3d", acc_a.clone()));
        extract_accessories_into_wardrobe(&mut state, "skin-a-3d", "3d", &acc_a, 1000);

        // Equip chef-hat onto built-in "ragdoll" and persist
        state.active_accessories = serde_json::json!({
            "headTop": "chef-hat",
            "face": null,
            "neck": null,
            "headset": false
        });
        sync_adjusted_accessories(&mut state, "ragdoll", "3d", true);

        // Switch to Skin A -> beret replaces chef-hat
        apply_skin_loadout_in_memory(&mut state, "skin-a-3d", "3d", false);
        assert_eq!(state.active_accessories["headTop"], "beret");

        // Switch to built-in "black" (no saved accessories) -> unequipped completely
        apply_skin_loadout_in_memory(&mut state, "black", "3d", false);
        assert!(state.active_accessories["headTop"].is_null());

        // Switch back to built-in "ragdoll" -> restores ragdoll's chef-hat!
        apply_skin_loadout_in_memory(&mut state, "ragdoll", "3d", false);
        assert_eq!(state.active_accessories["headTop"], "chef-hat");

        // Deleting chef-hat while on Skin A also removes it from ragdoll's saved loadout
        apply_skin_loadout_in_memory(&mut state, "skin-a-3d", "3d", false);
        delete_imported_accessory_in_memory(&mut state, "acc-3d-headTop-chef-hat")
            .expect("delete chef-hat");
        apply_skin_loadout_in_memory(&mut state, "ragdoll", "3d", false);
        assert!(state.active_accessories["headTop"].is_null());
    }

    #[test]
    fn deleting_3d_accessory_preserves_2d_skin_and_reconcile_heals_legacy_orphans() {
        let mut state = WardrobeState::default();
        let acc_3d = serde_json::json!({ "headTop": "beret", "face": "round-glasses", "neck": null, "headset": false });
        let acc_2d = serde_json::json!({ "headTop": "beret", "face": null, "neck": null, "headset": false });
        state.imported_skins.push(make_test_skin("cat-a-3d", "3d", acc_3d.clone()));
        state.imported_skins.push(make_test_skin("cat-b-2d", "2d", acc_2d.clone()));
        extract_accessories_into_wardrobe(&mut state, "cat-a-3d", "3d", &acc_3d, 100);
        extract_accessories_into_wardrobe(&mut state, "cat-b-2d", "2d", &acc_2d, 100);

        // Delete only the 3D beret
        delete_imported_accessory_in_memory(&mut state, "acc-3d-headTop-beret").expect("delete 3d beret");
        assert!(state.imported_skins[0].accessories["headTop"].is_null());
        assert_eq!(state.imported_skins[1].accessories["headTop"], "beret"); // 2D untouched!

        // Simulate legacy pre-fix corrupted wardrobe.json (skin still holds "round-glasses" after it was removed)
        state.imported_accessories.retain(|a| a.accessory_id != "round-glasses");
        let healed = reconcile_dangling_accessories(&mut state);
        assert_eq!(healed, vec!["cat-a-3d".to_string()]);
        assert!(state.imported_skins[0].accessories["face"].is_null());
    }

    #[test]
    fn strip_heavy_preserves_custom_slot_meta_and_deleting_custom_accessory_cleans_skin() {
        let raw = serde_json::json!({
            "headTop": null,
            "face": null,
            "neck": null,
            "headset": false,
            "customSlotMeta": {
                "headTop": { "id": "acc-custom-3d-headTop-12345678", "slot": "headTop", "name": "自制皇冠" }
            }
        });
        let stripped = strip_heavy_accessory_fields(&raw);
        assert_eq!(stripped["customSlotMeta"]["headTop"]["name"], "自制皇冠");

        let mut state = WardrobeState::default();
        state.imported_skins.push(make_test_skin("custom-cat-3d", "3d", stripped.clone()));
        state.imported_accessories.push(WardrobeImportedAccessory {
            id: "acc-custom-3d-headTop-12345678".to_string(),
            source_skin_id: Some("custom-cat-3d".to_string()),
            dimension: Some("3d".to_string()),
            slot: "headTop".to_string(),
            accessory_id: "custom".to_string(),
            name: "自制皇冠".to_string(),
            short_code: None,
            community_mode: None,
            has_community_spec: false,
            color: None,
            accent: None,
            transform: None,
            has_custom_image: true,
            image_hash: Some("12345678".to_string()),
            imported_at: 100,
        });

        apply_skin_loadout_in_memory(&mut state, "custom-cat-3d", "3d", true);
        assert!(loadout_has_custom_slot_meta(&state.active_accessories));

        // Switch to built-in "black", delete custom accessory, switch back to custom-cat-3d
        apply_skin_loadout_in_memory(&mut state, "black", "3d", false);
        let (_, affected) = delete_imported_accessory_in_memory(&mut state, "acc-custom-3d-headTop-12345678")
            .expect("custom accessory deleted");
        assert_eq!(affected, vec!["custom-cat-3d".to_string()]);
        assert!(!loadout_has_custom_slot_meta(&state.imported_skins[0].accessories));

        apply_skin_loadout_in_memory(&mut state, "custom-cat-3d", "3d", false);
        assert!(!loadout_has_custom_slot_meta(&state.active_accessories));
    }

    #[test]
    fn reconcile_preserves_remix_custom_accessory_and_deleting_strips_both() {
        let mut state = WardrobeState::default();
        let raw_acc_1 = serde_json::json!({
            "customSlotAccessories": {
                "headTop": { "id": "c1", "slot": "headTop", "name": "自制皇冠", "dataUrl": "data:image/png;base64,REMIX_IMG" }
            }
        });
        let raw_acc_2 = serde_json::json!({
            "customSlotAccessories": {
                "headTop": { "id": "c2", "slot": "headTop", "name": "自制皇冠二创", "dataUrl": "data:image/png;base64,REMIX_IMG" }
            }
        });
        let stripped_1 = strip_heavy_accessory_fields(&raw_acc_1);
        let stripped_2 = strip_heavy_accessory_fields(&raw_acc_2);
        state.imported_skins.push(make_test_skin("fox-3d", "3d", stripped_1));
        state.imported_skins.push(make_test_skin("fox-remix-3d", "3d", stripped_2));
        extract_accessories_into_wardrobe(&mut state, "fox-3d", "3d", &raw_acc_1, 100);
        extract_accessories_into_wardrobe(&mut state, "fox-remix-3d", "3d", &raw_acc_2, 200);
        assert_eq!(state.imported_accessories.len(), 1);

        // Reconcile must NOT strip the valid deduplicated custom accessory from fox-remix-3d
        let changed = reconcile_dangling_accessories(&mut state);
        assert!(changed.is_empty());
        assert!(loadout_has_custom_slot_meta(&state.imported_skins[1].accessories));

        // Deleting the deduplicated custom accessory strips it from BOTH skins
        let acc_id = state.imported_accessories[0].id.clone();
        let (_, affected) = delete_imported_accessory_in_memory(&mut state, &acc_id).expect("deleted");
        assert!(affected.contains(&"fox-3d".to_string()));
        assert!(affected.contains(&"fox-remix-3d".to_string()));
        assert!(!loadout_has_custom_slot_meta(&state.imported_skins[0].accessories));
        assert!(!loadout_has_custom_slot_meta(&state.imported_skins[1].accessories));
    }

    #[test]
    fn switching_from_2d_to_naiwa_restores_3d_accessories_and_open_char_routes_correctly() {
        let mut state = WardrobeState::default();
        let hat = serde_json::json!({
            "slot": "headTop",
            "accessoryId": "witch-hat",
            "name": "星夜小巫师帽",
            "dimensions": ["3d"]
        });
        let _ = import_single_accessory_in_memory(&mut state, hat, true).expect("import hat");
        sync_adjusted_accessories(&mut state, "naiwa", "3d", true);

        // Switch to 2D open sprite character
        let mut sprite_skin = make_test_skin("tux-sprite-2d", "2d", empty_accessories());
        sprite_skin.character_kind = Some("sprite_2d".to_string());
        sprite_skin.has_sprite_2d = true;
        state.imported_skins.push(sprite_skin);

        let mode_sprite = apply_skin_loadout_in_memory(&mut state, "tux-sprite-2d", "3d", false);
        assert_eq!(mode_sprite.as_deref(), Some("2d"));
        assert_eq!(state.active_asset_skin_id.as_deref(), Some("tux-sprite-2d"));

        // Switch from 2D mode back to Naiwa -> must restore 3D:naiwa witch-hat!
        let mode_naiwa = apply_skin_loadout_in_memory(&mut state, "naiwa", "2d", false);
        assert_eq!(mode_naiwa.as_deref(), Some("3d"));
        assert_eq!(state.active_accessories["headTop"], "witch-hat");
    }

    #[test]
    fn import_and_delete_community_procedural_accessory_persists_meta_and_cleans_slots() {
        let mut state = WardrobeState::default();
        // Pre-equip a built-in hat and face glasses
        state.active_accessories = serde_json::json!({
            "headTop": "witch-hat",
            "face": "pixel-shades",
            "neck": null,
            "headset": false
        });
        let crown_payload = serde_json::json!({
            "slot": "headTop",
            "accessoryId": "community:acc-9kp5y2",
            "shortCode": "KCA-9KP5Y2",
            "name": "黄金大皇冠",
            "dimensions": ["3d"],
            "communitySpec": {
                "slot": "headTop",
                "mode": "procedural_3d",
                "anim": "float",
                "procedural3d": {
                    "primitives": [
                        { "shape": "torus", "pos": [0, 0, 0], "scale": [0.3, 0.3, 0.3], "color": "#f5c842" }
                    ]
                }
            }
        });
        let res = import_single_accessory_in_memory(&mut state, crown_payload, true)
            .expect("community accessory import should succeed");
        assert!(res.accessory.has_community_spec);
        assert_eq!(res.accessory.short_code.as_deref(), Some("KCA-9KP5Y2"));
        assert_eq!(res.accessory.community_mode.as_deref(), Some("procedural_3d"));
        // Built-in headTop must be cleared, face must stay intact, communitySlotMeta.headTop set
        assert!(state.active_accessories["headTop"].is_null());
        assert_eq!(state.active_accessories["face"], "pixel-shades");
        assert_eq!(
            state.active_accessories["communitySlotMeta"]["headTop"]["id"],
            "community:acc-9kp5y2"
        );
        assert!(loadout_has_community_slot_meta(&state.active_accessories));
        assert!(loadout_has_any_accessory(&state.active_accessories));

        // Persist to black cat & verify reconcile keeps valid communitySlotMeta
        sync_adjusted_accessories(&mut state, "black", "3d", true);
        let changed = reconcile_dangling_accessories(&mut state);
        assert!(changed.is_empty());
        assert_eq!(
            state.active_accessories["communitySlotMeta"]["headTop"]["id"],
            "community:acc-9kp5y2"
        );

        // strip_heavy_accessory_fields must strip communitySlotAccessories while keeping communitySlotMeta
        let heavy = serde_json::json!({
            "headTop": null,
            "face": null,
            "neck": null,
            "headset": false,
            "communitySlotMeta": state.active_accessories["communitySlotMeta"],
            "communitySlotAccessories": {
                "headTop": {
                    "id": "community:acc-9kp5y2",
                    "name": "黄金大皇冠",
                    "spec": { "slot": "headTop", "mode": "procedural_3d", "procedural3d": { "primitives": [] } }
                }
            }
        });
        let stripped = strip_heavy_accessory_fields(&heavy);
        assert!(stripped.get("communitySlotAccessories").is_none());
        assert_eq!(
            stripped["communitySlotMeta"]["headTop"]["id"],
            "community:acc-9kp5y2"
        );

        // Deleting the imported accessory cleans active_accessories AND saved skin_accessories
        let entry_id = res.accessory.id.clone();
        let removed = delete_imported_accessory_in_memory(&mut state, &entry_id);
        assert!(removed.is_some());
        assert!(!loadout_has_community_slot_meta(&state.active_accessories));
        assert!(!state.skin_accessories.contains_key("3d:black"));
    }

    #[test]
    fn pinned_first_roundtrips_and_defaults_false_for_legacy_entries() {
        let mut pinned = make_test_skin("vip-chibi-2d", "2d", empty_accessories());
        pinned.pinned_first = true;
        pinned.has_sprite_2d = true;
        let json = serde_json::to_string(&pinned).expect("serialize pinned skin");
        assert!(json.contains("\"pinnedFirst\":true"));
        let parsed: WardrobeImportedSkin = serde_json::from_str(&json).expect("deserialize pinned skin");
        assert!(parsed.pinned_first);
        assert!(parsed.has_sprite_2d);

        // Legacy entries without pinnedFirst must default cleanly to false
        let legacy_json = json.replace(",\"pinnedFirst\":true", "");
        let parsed_legacy: WardrobeImportedSkin =
            serde_json::from_str(&legacy_json).expect("deserialize legacy skin");
        assert!(!parsed_legacy.pinned_first);
    }

    #[test]
    fn parametric_2d_cat_with_custom_slot_accessory_imports_wears_and_unequips_individually() {
        let mut state = WardrobeState::default();
        let skin_id = "skin-6b1922eb-fbdec5-2d";
        let raw_acc = serde_json::json!({
            "headTop": null,
            "face": null,
            "neck": null,
            "headset": false,
            "customSlotAccessories": {
                "headTop": {
                    "id": "custom-headTop-mxfxtjlt",
                    "slot": "headTop",
                    "name": "image005.pngfe",
                    "assetId": "ast_6e8b8d7e7fed4915",
                    "dataUrl": "data:image/webp;base64,UklGRogAAABXRUJQVlA4"
                }
            },
            "transforms": {
                "headTop": { "x": -0.2, "y": -0.24, "scale": 0.54 }
            }
        });
        let mut compact = strip_heavy_accessory_fields(&raw_acc);
        stamp_custom_slot_meta_owner(&mut compact, skin_id);

        assert_eq!(compact["customSlotMeta"]["headTop"]["name"], "image005.pngfe");
        assert_eq!(compact["customSlotMeta"]["headTop"]["sourceSkinId"], skin_id);
        assert!(compact["customSlotMeta"]["headTop"]["imageHash"]
            .as_str()
            .map(|s| !s.is_empty())
            .unwrap_or(false));
        assert_eq!(compact["transforms"]["headTop"]["scale"], 0.54);

        let skin = make_test_skin(skin_id, "2d", compact.clone());
        state.imported_skins.push(skin);
        extract_accessories_into_wardrobe(&mut state, skin_id, "2d", &raw_acc, 100);
        state.active_accessories = compact;
        state.active_asset_skin_id = Some(skin_id.to_string());

        assert_eq!(state.imported_accessories.len(), 1);
        assert!(state.imported_accessories[0].has_custom_image);
        assert_eq!(state.imported_accessories[0].dimension.as_deref(), Some("2d"));
        assert_eq!(
            state.imported_accessories[0].source_skin_id.as_deref(),
            Some(skin_id)
        );

        // Switching to built-in black cat and back to KC2D-32TR69 preserves custom headTop
        apply_skin_loadout_in_memory(&mut state, "black", "2d", false);
        assert!(!loadout_has_custom_slot_meta(&state.active_accessories));
        apply_skin_loadout_in_memory(&mut state, skin_id, "2d", true);
        assert!(loadout_has_custom_slot_meta(&state.active_accessories));
        assert_eq!(state.active_asset_skin_id.as_deref(), Some(skin_id));

        // Individually unequip headTop while keeping the cat AND the accessory entry in wardrobe
        state.active_accessories = strip_heavy_accessory_fields(&empty_accessories());
        state.active_asset_skin_id = None;
        sync_adjusted_accessories(&mut state, skin_id, "2d", true);
        assert_eq!(state.imported_accessories.len(), 1);
        assert!(!loadout_has_custom_slot_meta(&state.imported_skins[0].accessories));

        // Switching away and back keeps headTop unequipped!
        apply_skin_loadout_in_memory(&mut state, "black", "2d", false);
        apply_skin_loadout_in_memory(&mut state, skin_id, "2d", true);
        assert!(!loadout_has_custom_slot_meta(&state.active_accessories));

        // Re-equipping the custom accessory from imported_accessories works cleanly
        let acc_entry = state.imported_accessories[0].clone();
        state.active_accessories = strip_heavy_accessory_fields(&serde_json::json!({
            "headTop": null,
            "face": null,
            "neck": null,
            "headset": false,
            "customSlotMeta": {
                "headTop": {
                    "id": acc_entry.id,
                    "slot": "headTop",
                    "name": acc_entry.name,
                    "imageHash": acc_entry.image_hash,
                    "sourceSkinId": acc_entry.source_skin_id
                }
            },
            "transforms": {
                "headTop": acc_entry.transform
            }
        }));
        state.active_asset_skin_id = resolve_custom_asset_owner(&state, "2d", &state.active_accessories);
        sync_adjusted_accessories(&mut state, skin_id, "2d", true);
        assert_eq!(state.active_asset_skin_id.as_deref(), Some(skin_id));
        assert!(loadout_has_custom_slot_meta(&state.imported_skins[0].accessories));
    }

    #[test]
    fn parametric_cat_with_community_slot_accessories_extracts_survives_reconcile_and_unequips_single_slot() {
        let mut state = WardrobeState::default();
        let skin_id = "skin-6b18fe31-499666-3d";
        let raw_acc = serde_json::json!({
            "headTop": null,
            "face": null,
            "neck": null,
            "headset": false,
            "communitySlotAccessories": {
                "face": {
                    "id": "ugly-bill-v1",
                    "name": "歪嘴鸭嘴",
                    "spec": { "slot": "face", "mode": "procedural_3d", "procedural3d": { "primitives": [] } }
                },
                "headTop": {
                    "id": "ahoge-trio-v1",
                    "name": "三根呆毛",
                    "spec": { "slot": "headTop", "mode": "procedural_3d", "procedural3d": { "primitives": [] } }
                },
                "neck": {
                    "id": "crooked-tie-v1",
                    "name": "歪领带",
                    "spec": { "slot": "neck", "mode": "procedural_3d", "procedural3d": { "primitives": [] } }
                }
            }
        });
        let compact = strip_heavy_accessory_fields(&raw_acc);
        state
            .imported_skins
            .push(make_test_skin(skin_id, "3d", compact.clone()));
        extract_accessories_into_wardrobe(&mut state, skin_id, "3d", &raw_acc, 200);
        state.active_accessories = compact;

        assert_eq!(state.imported_accessories.len(), 3);
        assert!(state.imported_accessories.iter().all(|a| a.has_community_spec));

        // reconcile_dangling_accessories must preserve all 3 community slots!
        let changed = reconcile_dangling_accessories(&mut state);
        assert!(changed.is_empty());
        assert_eq!(
            state.active_accessories["communitySlotMeta"]
                .as_object()
                .map(|m| m.len()),
            Some(3)
        );

        // Unequip ONLY `face` while keeping `headTop` and `neck` worn
        let mut next = state.active_accessories.clone();
        next["communitySlotMeta"].as_object_mut().unwrap().remove("face");
        state.active_accessories = strip_heavy_accessory_fields(&next);
        sync_adjusted_accessories(&mut state, skin_id, "3d", true);

        apply_skin_loadout_in_memory(&mut state, "black", "3d", false);
        apply_skin_loadout_in_memory(&mut state, skin_id, "3d", false);
        let cmeta = state.active_accessories["communitySlotMeta"].as_object().unwrap();
        assert!(!cmeta.contains_key("face"));
        assert!(cmeta.contains_key("headTop"));
        assert!(cmeta.contains_key("neck"));
        // All 3 community accessories remain available in wardrobe for re-equipping
        assert_eq!(state.imported_accessories.len(), 3);
    }

    #[test]
    fn cross_skin_multi_slot_custom_accessories_preserve_per_slot_owners_and_unequip_cleanly() {
        let mut state = WardrobeState::default();
        let raw_a = serde_json::json!({
            "customSlotAccessories": {
                "headTop": { "id": "c-hat", "slot": "headTop", "name": "帽子A", "dataUrl": "data:image/png;base64,AAAA" }
            }
        });
        let raw_b = serde_json::json!({
            "customSlotAccessories": {
                "face": { "id": "c-glass", "slot": "face", "name": "眼镜B", "dataUrl": "data:image/png;base64,BBBB" }
            }
        });
        let mut compact_a = strip_heavy_accessory_fields(&raw_a);
        stamp_custom_slot_meta_owner(&mut compact_a, "skin-a-3d");
        let mut compact_b = strip_heavy_accessory_fields(&raw_b);
        stamp_custom_slot_meta_owner(&mut compact_b, "skin-b-3d");
        state.imported_skins.push(make_test_skin("skin-a-3d", "3d", compact_a));
        state.imported_skins.push(make_test_skin("skin-b-3d", "3d", compact_b));
        extract_accessories_into_wardrobe(&mut state, "skin-a-3d", "3d", &raw_a, 100);
        extract_accessories_into_wardrobe(&mut state, "skin-b-3d", "3d", &raw_b, 101);

        let hat = state.imported_accessories.iter().find(|a| a.slot == "headTop").unwrap().clone();
        let glass = state.imported_accessories.iter().find(|a| a.slot == "face").unwrap().clone();

        let combined = strip_heavy_accessory_fields(&serde_json::json!({
            "headTop": null,
            "face": null,
            "neck": null,
            "headset": false,
            "customSlotMeta": {
                "headTop": {
                    "id": hat.id,
                    "slot": "headTop",
                    "name": hat.name,
                    "imageHash": hat.image_hash,
                    "sourceSkinId": "skin-a-3d"
                },
                "face": {
                    "id": glass.id,
                    "slot": "face",
                    "name": glass.name,
                    "imageHash": glass.image_hash,
                    "sourceSkinId": "skin-b-3d"
                }
            }
        }));
        state.active_accessories = combined;
        state.active_asset_skin_id = Some("skin-b-3d".to_string());
        sync_adjusted_accessories(&mut state, "black", "3d", true);

        let changed = reconcile_dangling_accessories(&mut state);
        assert!(changed.is_empty());
        assert_eq!(state.active_accessories["customSlotMeta"]["headTop"]["sourceSkinId"], "skin-a-3d");
        assert_eq!(state.active_accessories["customSlotMeta"]["face"]["sourceSkinId"], "skin-b-3d");

        // Unequip ONLY headTop -> face must stay pointing at skin-b-3d
        let mut only_face = state.active_accessories.clone();
        only_face["customSlotMeta"].as_object_mut().unwrap().remove("headTop");
        state.active_accessories = strip_heavy_accessory_fields(&only_face);
        state.active_asset_skin_id = resolve_custom_asset_owner(&state, "3d", &state.active_accessories);
        assert_eq!(state.active_asset_skin_id.as_deref(), Some("skin-b-3d"));
        assert!(state.active_accessories["customSlotMeta"].get("headTop").is_none());
        assert_eq!(state.active_accessories["customSlotMeta"]["face"]["sourceSkinId"], "skin-b-3d");
    }
}
