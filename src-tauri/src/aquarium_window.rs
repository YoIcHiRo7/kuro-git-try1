use crate::AppState;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
#[cfg(not(target_os = "linux"))]
use tauri::{LogicalSize, Size};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, State};

pub const AQUARIUM_WINDOW_LABEL: &str = "aquarium";
pub const AQUARIUM_BASE_LOGICAL_W: f64 = 472.0;
pub const AQUARIUM_BASE_LOGICAL_H: f64 = 364.0;
pub const AQUARIUM_MIN_USER_SCALE: f64 = 0.62;
pub const AQUARIUM_MAX_USER_SCALE: f64 = 1.65;

pub fn clamp_user_scale(v: f64) -> f64 {
    if v.is_finite() && v > 0.0 {
        v.clamp(AQUARIUM_MIN_USER_SCALE, AQUARIUM_MAX_USER_SCALE)
    } else {
        1.0
    }
}

pub fn extract_user_scale_from_snapshot(snapshot: &Option<serde_json::Value>) -> f64 {
    snapshot
        .as_ref()
        .and_then(|v| v.get("userScale"))
        .and_then(|v| v.as_f64())
        .map(clamp_user_scale)
        .unwrap_or(1.0)
}

static AQUARIUM_IO_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static PROGRAMMATIC_MOVE: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "macos")]
static AQUARIUM_DRAG_ACTIVE: AtomicBool = AtomicBool::new(false);

fn apply_aquarium_logical_size(win: &tauri::WebviewWindow, lw: f64, lh: f64) {
    #[cfg(target_os = "linux")]
    {
        let _ = crate::apply_floating_logical_size(win, lw, lh);
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = win.set_size(Size::Logical(LogicalSize::new(lw, lh)));
    }
}

fn aquarium_window_rect(win: &tauri::WebviewWindow) -> Option<(i32, i32, u32, u32)> {
    #[cfg(target_os = "linux")]
    {
        crate::linux_window_client_rect(win)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let pos = win.outer_position().ok()?;
        let sz = win.outer_size().or_else(|_| win.inner_size()).ok()?;
        Some((pos.x, pos.y, sz.width, sz.height))
    }
}

fn aquarium_window_pos(win: &tauri::WebviewWindow) -> Option<(i32, i32)> {
    #[cfg(target_os = "linux")]
    {
        crate::linux_window_client_rect(win).map(|(x, y, _, _)| (x, y))
    }
    #[cfg(not(target_os = "linux"))]
    {
        win.outer_position().ok().map(|p| (p.x, p.y))
    }
}

fn io_lock() -> &'static Mutex<()> {
    AQUARIUM_IO_LOCK.get_or_init(|| Mutex::new(()))
}

pub fn aquarium_path() -> PathBuf {
    crate::config::app_data_dir().join("aquarium.json")
}

pub fn load_aquarium_state() -> Option<serde_json::Value> {
    let _guard = io_lock().lock().ok()?;
    let path = aquarium_path();
    let raw = fs::read_to_string(&path).ok()?;
    serde_json::from_str::<serde_json::Value>(&raw).ok()
}

pub fn save_aquarium_state(snapshot: &serde_json::Value) -> Result<serde_json::Value, String> {
    let _guard = io_lock().lock().map_err(|e| e.to_string())?;
    let path = aquarium_path();
    let bytes = serde_json::to_vec_pretty(snapshot).map_err(|e| e.to_string())?;
    crate::config::write_file_safely(&path, &bytes).map_err(|e| e.to_string())?;
    Ok(snapshot.clone())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AquariumDockInfo {
    pub open: bool,
    pub docked: bool,
    pub dock_side: String,
    pub x: i32,
    pub y: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AquariumRectInfo {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale_factor: f64,
    pub docked: bool,
    pub dock_side: String,
    pub user_scale: f64,
    pub base_logical_w: f64,
    pub base_logical_h: f64,
}

/// Computes logical `(width, height)` for the aquarium window proportionally scaled to KuroCat's
/// height and the user's custom resize multiplier while strictly locking aspect ratio `472:364`.
pub fn aquarium_logical_size(scale: f64, user_scale: f64) -> (f64, f64) {
    let pet_factor = scale.clamp(0.75, 1.32);
    let user_factor = clamp_user_scale(user_scale);
    let factor = (pet_factor * user_factor).clamp(0.58, 1.75);
    let w = (AQUARIUM_BASE_LOGICAL_W * factor).round();
    let h = (w * (AQUARIUM_BASE_LOGICAL_H / AQUARIUM_BASE_LOGICAL_W)).round();
    (w, h)
}

/// Computes the physical `(ax, ay, dock_side)` for the floating aquarium beside the cat window:
/// - When KuroCat is in the LEFT half / near the LEFT screen edge -> prefers docking on the RIGHT.
/// - When KuroCat is in the RIGHT half / near the RIGHT screen edge -> prefers docking on the LEFT.
/// - Falls back to the opposite side if the preferred side lacks horizontal room, always clamped
///   inside `work_area` and vertically centered dead-level beside KuroCat / the boat ("正左 / 正右").
pub fn compute_aquarium_dock_pos(
    pet_rect: (i32, i32, i32, i32),
    work_area: (i32, i32, i32, i32),
    aq_size: (i32, i32),
    gap: i32,
    pad: i32,
) -> (i32, i32, &'static str) {
    let (px, py, pw, ph) = pet_rect;
    let (wx, wy, ww, wh) = work_area;
    let (aw, ah) = aq_size;

    let min_x = wx + pad;
    let max_x = (wx + ww - aw - pad).max(min_x);
    let min_y = wy + pad;
    let max_y = (wy + wh - ah - pad).max(min_y);

    let pet_center_x = px + pw / 2;
    let work_center_x = wx + ww / 2;
    let prefer_right = pet_center_x <= work_center_x;

    let space_left = (px - gap) - min_x;
    let space_right = (wx + ww - pad) - (px + pw + gap);

    let right_x = (px + pw + gap).clamp(min_x, max_x);
    let left_x = (px - aw - gap).clamp(min_x, max_x);
    let ay = (py + (ph - ah) / 2).clamp(min_y, max_y);

    if prefer_right {
        if space_right >= aw {
            return (right_x, ay, "right");
        }
        if space_left >= aw {
            return (left_x, ay, "left");
        }
        if space_right >= space_left {
            return (right_x, ay, "right");
        }
        return (left_x, ay, "left");
    }

    if space_left >= aw {
        return (left_x, ay, "left");
    }
    if space_right >= aw {
        return (right_x, ay, "right");
    }
    if space_left >= space_right {
        (left_x, ay, "left")
    } else {
        (right_x, ay, "right")
    }
}

/// Computes the fraction (`0.0..=1.0`) of `aq_rect`'s area that overlaps `pet_rect`.
pub fn rect_overlap_ratio(
    aq_rect: (i32, i32, i32, i32),
    pet_rect: (i32, i32, i32, i32),
) -> f64 {
    let (ax, ay, aw, ah) = aq_rect;
    let (px, py, pw, ph) = pet_rect;
    if aw <= 0 || ah <= 0 || pw <= 0 || ph <= 0 {
        return 0.0;
    }
    let inter_w = ((ax + aw).min(px + pw) - ax.max(px)).max(0);
    let inter_h = ((ay + ah).min(py + ph) - ay.max(py)).max(0);
    let inter_area = f64::from(inter_w) * f64::from(inter_h);
    let aq_area = f64::from(aw) * f64::from(ah);
    (inter_area / aq_area).clamp(0.0, 1.0)
}

/// Resolves the opening `(x, y, dock_side, effective_docked)` for the aquarium window:
/// - If already docked, or no saved free position exists, or the saved free position is off-screen
///   (`free_monitor_work_area == None`), or the saved free position overlaps more than 8% of the
///   aquarium area with the current `pet_rect` (e.g. expanded Dual Fishing boat or judge bar),
///   places the aquarium cleanly dead-level to the LEFT or RIGHT of `pet_rect` via
///   `compute_aquarium_dock_pos`.
/// - Otherwise preserves the free position clamped cleanly within `free_monitor_work_area`.
#[allow(clippy::too_many_arguments)]
pub fn resolve_aquarium_open_pos(
    docked: bool,
    free_pos: Option<(i32, i32)>,
    pet_rect: (i32, i32, i32, i32),
    work_area: (i32, i32, i32, i32),
    free_monitor_work_area: Option<(i32, i32, i32, i32)>,
    aq_size: (i32, i32),
    gap: i32,
    pad: i32,
) -> (i32, i32, &'static str, bool) {
    let (dock_x, dock_y, dock_side) =
        compute_aquarium_dock_pos(pet_rect, work_area, aq_size, gap, pad);
    if docked {
        return (dock_x, dock_y, dock_side, true);
    }
    let (Some((fx, fy)), Some((wx, wy, ww, wh))) = (free_pos, free_monitor_work_area) else {
        return (dock_x, dock_y, dock_side, true);
    };
    let (aw, ah) = aq_size;
    let min_x = wx + pad;
    let max_x = (wx + ww - aw - pad).max(min_x);
    let min_y = wy + pad;
    let max_y = (wy + wh - ah - pad).max(min_y);
    let clamped_x = fx.clamp(min_x, max_x);
    let clamped_y = fy.clamp(min_y, max_y);
    if rect_overlap_ratio((clamped_x, clamped_y, aw, ah), pet_rect) > 0.08 {
        return (dock_x, dock_y, dock_side, true);
    }
    (clamped_x, clamped_y, dock_side, false)
}

struct AquariumLayout {
    dock_x: i32,
    dock_y: i32,
    dock_side: &'static str,
    lw: f64,
    lh: f64,
    aw: i32,
    ah: i32,
    gap: i32,
    pad: i32,
    sf: f64,
    pet_rect: (i32, i32, i32, i32),
    work_area: (i32, i32, i32, i32),
}

fn current_aquarium_layout(app: &AppHandle, override_scale: Option<f64>) -> Option<AquariumLayout> {
    let (pet_rect, work_area, sf) = crate::current_pet_visual_rect_and_monitor(app)?;
    let state = app.state::<AppState>();
    let scale = override_scale.unwrap_or_else(|| {
        state
            .settings
            .lock()
            .map(|s| s.scale)
            .unwrap_or(1.0)
    });
    let user_scale = state
        .aquarium_custom_scale
        .lock()
        .map(|u| clamp_user_scale(*u))
        .unwrap_or(1.0);
    let (lw, lh) = aquarium_logical_size(scale, user_scale);
    let aw = (lw * sf).round() as i32;
    let ah = (lh * sf).round() as i32;
    // Keep a clean positive 10px gap beside the cat / expanded Dual Fishing boat so the tank never overlaps the boat or judge bar.
    let gap = (10.0 * sf).round() as i32;
    let pad = (8.0 * sf).round() as i32;
    let (dock_x, dock_y, dock_side) =
        compute_aquarium_dock_pos(pet_rect, work_area, (aw, ah), gap, pad);
    Some(AquariumLayout {
        dock_x,
        dock_y,
        dock_side,
        lw,
        lh,
        aw,
        ah,
        gap,
        pad,
        sf,
        pet_rect,
        work_area,
    })
}

fn current_aquarium_geometry(app: &AppHandle, override_scale: Option<f64>) -> Option<(i32, i32, &'static str, f64, f64, f64)> {
    let layout = current_aquarium_layout(app, override_scale)?;
    Some((
        layout.dock_x,
        layout.dock_y,
        layout.dock_side,
        layout.lw,
        layout.lh,
        layout.sf,
    ))
}

fn work_area_for_free_pos(
    app: &AppHandle,
    fx: i32,
    fy: i32,
    aw: i32,
    ah: i32,
    fallback_work_area: (i32, i32, i32, i32),
    pad: i32,
) -> Option<(i32, i32, i32, i32)> {
    let monitors = app
        .get_webview_window("main")
        .and_then(|w| w.available_monitors().ok())
        .unwrap_or_default();
    if monitors.is_empty() {
        let (wx, wy, ww, wh) = fallback_work_area;
        let visible = fx + aw > wx + pad
            && fx < wx + ww - pad
            && fy + ah > wy + pad
            && fy < wy + wh - pad;
        return visible.then_some(fallback_work_area);
    }
    let extract_work = |mon: &tauri::Monitor| {
        let wa = mon.work_area();
        if wa.size.width > 0 && wa.size.height > 0 {
            (
                wa.position.x,
                wa.position.y,
                wa.size.width as i32,
                wa.size.height as i32,
            )
        } else {
            let p = mon.position();
            let s = mon.size();
            (p.x, p.y, s.width as i32, s.height as i32)
        }
    };
    let cx = fx + aw / 2;
    let cy = fy + ah / 2;
    for mon in &monitors {
        let work = extract_work(mon);
        if cx >= work.0 && cx < work.0 + work.2 && cy >= work.1 && cy < work.1 + work.3 {
            return Some(work);
        }
    }
    for mon in &monitors {
        let work = extract_work(mon);
        let visible = fx + aw > work.0 + pad
            && fx < work.0 + work.2 - pad
            && fy + ah > work.1 + pad
            && fy < work.1 + work.3 - pad;
        if visible {
            return Some(work);
        }
    }
    None
}

/// Returns the side (`"left"` or `"right"`) currently occupied by the docked open aquarium,
/// so the right-click context menu can open on the opposite side and avoid covering the tank.
pub fn docked_side_if_open(app: &AppHandle) -> Option<String> {
    let state = app.state::<AppState>();
    if !state.aquarium_open.load(Ordering::Acquire) || !state.aquarium_docked.load(Ordering::Acquire) {
        return None;
    }
    app.get_webview_window(AQUARIUM_WINDOW_LABEL)?;
    state
        .aquarium_dock_side
        .lock()
        .ok()
        .map(|s| s.clone())
}

fn apply_programmatic_position(win: &tauri::WebviewWindow, x: i32, y: i32) {
    PROGRAMMATIC_MOVE.store(true, Ordering::Release);
    let _ = win.set_position(PhysicalPosition::new(x, y));
    PROGRAMMATIC_MOVE.store(false, Ordering::Release);
}

fn build_dock_info(app: &AppHandle, x: i32, y: i32, side: &str) -> AquariumDockInfo {
    let state = app.state::<AppState>();
    AquariumDockInfo {
        open: state.aquarium_open.load(Ordering::Acquire),
        docked: state.aquarium_docked.load(Ordering::Acquire),
        dock_side: side.to_string(),
        x,
        y,
    }
}

fn patch_snapshot_dock_fields(
    snapshot: &mut serde_json::Value,
    docked: bool,
    dock_side: Option<&str>,
) -> bool {
    let Some(obj) = snapshot.as_object_mut() else {
        return false;
    };
    let mut changed = false;
    if obj.get("docked").and_then(|v| v.as_bool()) != Some(docked) {
        obj.insert("docked".to_string(), serde_json::Value::Bool(docked));
        changed = true;
    }
    if let Some(side) = dock_side {
        if obj.get("dockSide").and_then(|v| v.as_str()) != Some(side) {
            obj.insert(
                "dockSide".to_string(),
                serde_json::Value::String(side.to_string()),
            );
            changed = true;
        }
    }
    changed
}

fn sync_snapshot_dock_state(app: &AppHandle, docked: bool, dock_side: &str) {
    let state = app.state::<AppState>();
    let updated = {
        let mut guard = state.aquarium_snapshot.lock().unwrap();
        if guard.is_none() {
            *guard = load_aquarium_state();
        }
        if let Some(ref mut snap) = *guard {
            if patch_snapshot_dock_fields(snap, docked, Some(dock_side)) {
                Some(snap.clone())
            } else {
                None
            }
        } else {
            None
        }
    };
    if let Some(snap) = updated {
        let _ = save_aquarium_state(&snap);
    }
}

/// Repositions the aquarium window next to KuroCat when `aquarium_docked` is true.
/// Safe to call from `main`'s `WindowEvent::Moved`, `Resized`, or scale changes.
pub fn sync_if_docked(app: &AppHandle, override_scale: Option<f64>) -> Option<AquariumDockInfo> {
    let state = app.state::<AppState>();
    if !state.aquarium_open.load(Ordering::Acquire) || !state.aquarium_docked.load(Ordering::Acquire) {
        return None;
    }
    let aq_win = app.get_webview_window(AQUARIUM_WINDOW_LABEL)?;
    let (ax, ay, side, lw, lh, _sf) = current_aquarium_geometry(app, override_scale)?;

    let prev_side = {
        let mut s = state.aquarium_dock_side.lock().unwrap();
        let prev = s.clone();
        *s = side.to_string();
        prev
    };

    let aq_sf = aq_win.scale_factor().unwrap_or(_sf);
    let needs_resize = match aquarium_window_rect(&aq_win) {
        Some((_, _, sw, sh)) => {
            let target_w = (lw * aq_sf).round() as i32;
            let target_h = (lh * aq_sf).round() as i32;
            (sw as i32 - target_w).abs() > 2 || (sh as i32 - target_h).abs() > 2
        }
        None => override_scale.is_some(),
    };
    if override_scale.is_some() || needs_resize {
        apply_aquarium_logical_size(&aq_win, lw, lh);
    }

    let needs_move = match aquarium_window_pos(&aq_win) {
        Some((cx, cy)) => (cx - ax).abs() > 1 || (cy - ay).abs() > 1,
        None => true,
    };
    if needs_move {
        apply_programmatic_position(&aq_win, ax, ay);
    }

    let info = build_dock_info(app, ax, ay, side);
    if prev_side != side || override_scale.is_some() {
        let _ = app.emit("kuro-aquarium-dock", &info);
    }
    Some(info)
}

pub fn sync_visibility(app: &AppHandle, visible: bool) {
    let state = app.state::<AppState>();
    if !state.aquarium_open.load(Ordering::Acquire) {
        return;
    }
    if let Some(win) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) {
        if visible {
            let _ = sync_if_docked(app, None);
            let _ = win.show();
            let (on_top, yield_fs) = state
                .settings
                .lock()
                .map(|s| (s.always_on_top, s.yield_on_fullscreen))
                .unwrap_or((true, false));
            sync_always_on_top(app, on_top, yield_fs);
        } else {
            let _ = win.hide();
        }
    }
}

pub fn sync_always_on_top(
    app: &AppHandle,
    on_top: bool,
    #[allow(unused_variables)] yield_on_fullscreen: bool,
) {
    if let Some(win) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) {
        #[cfg(target_os = "macos")]
        {
            crate::macos_window::configure_fullscreen(&win, on_top, yield_on_fullscreen);
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = win.set_always_on_top(on_top);
        }
    }
}

pub fn destroy_for_shutdown(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) {
        let _ = win.destroy();
    }
}

#[tauri::command]
pub async fn open_aquarium_window(app: AppHandle) -> Result<AquariumDockInfo, String> {
    struct ResetFlag(Arc<AtomicBool>);
    impl Drop for ResetFlag {
        fn drop(&mut self) {
            self.0.store(false, Ordering::Release);
        }
    }

    let Some(layout) = current_aquarium_layout(&app, None) else {
        return Err("aquarium geometry unavailable (main window not ready)".into());
    };
    let (ax, ay, side, lw, lh) = (
        layout.dock_x,
        layout.dock_y,
        layout.dock_side,
        layout.lw,
        layout.lh,
    );

    let (on_top, yield_fs) = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| (s.always_on_top, s.yield_on_fullscreen))
        .unwrap_or((true, false));

    let aq_win = if let Some(existing) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) {
        existing
    } else {
        let creating_flag = app.state::<AppState>().aquarium_creating.clone();
        if creating_flag
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            let info = build_dock_info(&app, ax, ay, side);
            return Ok(info);
        }
        let _reset_guard = ResetFlag(creating_flag);

        if let Some(existing) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) {
            existing
        } else {
            #[cfg(windows)]
            let use_transparent = !crate::win_needs_win7_ulw();
            #[cfg(not(windows))]
            let use_transparent = true;

            let created = tauri::WebviewWindowBuilder::new(
                &app,
                AQUARIUM_WINDOW_LABEL,
                tauri::WebviewUrl::App("aquarium.html".into()),
            )
            .title("KuroCat Aquarium")
            .inner_size(lw, lh)
            .decorations(false)
            .resizable(cfg!(target_os = "linux"))
            .transparent(use_transparent)
            .shadow(false)
            .always_on_top(on_top)
            .skip_taskbar(true)
            .focused(false)
            .visible(false)
            .additional_browser_args(crate::WEBVIEW_BROWSER_ARGS)
            .build()
            .map_err(|err| {
                eprintln!("[kurocat] open_aquarium_window: failed to build aquarium window: {err}");
                err.to_string()
            })?;

            #[cfg(windows)]
            crate::win_apply_webview_low_memory(&created);
            #[cfg(target_os = "macos")]
            {
                crate::macos_window::apply_webview_low_memory(&created);
                crate::macos_window::configure_fullscreen(&created, on_top, yield_fs);
            }
            #[cfg(target_os = "linux")]
            {
                crate::linux_webview::configure_floating_window(&created);
                let _ = crate::linux_webview::configure_transparent_webview(
                    &created,
                    std::sync::Arc::new(AtomicBool::new(false)),
                );
                crate::linux_webview::apply_low_memory(&created);
            }

            let app_ev = app.clone();
            created.on_window_event(move |event| match event {
                tauri::WindowEvent::Moved(pos) => {
                    if !PROGRAMMATIC_MOVE.load(Ordering::Acquire) {
                        let state = app_ev.state::<AppState>();
                        if !state.aquarium_docked.load(Ordering::Acquire) {
                            *state.aquarium_free_pos.lock().unwrap() = Some((pos.x, pos.y));
                        }
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    let state = app_ev.state::<AppState>();
                    state.aquarium_open.store(false, Ordering::Release);
                    let _ = app_ev.emit("kuro-aquarium-visibility", false);
                }
                _ => {}
            });

            created
        }
    };

    let state = app.state::<AppState>();
    state.aquarium_open.store(true, Ordering::Release);

    let docked = state.aquarium_docked.load(Ordering::Acquire);
    let saved_free = *state.aquarium_free_pos.lock().unwrap();
    let free_monitor_work_area = saved_free.and_then(|(fx, fy)| {
        work_area_for_free_pos(
            &app,
            fx,
            fy,
            layout.aw,
            layout.ah,
            layout.work_area,
            layout.pad,
        )
    });
    let (target_x, target_y, resolved_side, effective_docked) = resolve_aquarium_open_pos(
        docked,
        saved_free,
        layout.pet_rect,
        layout.work_area,
        free_monitor_work_area,
        (layout.aw, layout.ah),
        layout.gap,
        layout.pad,
    );
    if effective_docked {
        state.aquarium_docked.store(true, Ordering::Release);
        *state.aquarium_free_pos.lock().unwrap() = None;
    } else if saved_free != Some((target_x, target_y)) {
        *state.aquarium_free_pos.lock().unwrap() = Some((target_x, target_y));
    }

    *state.aquarium_dock_side.lock().unwrap() = resolved_side.to_string();
    sync_snapshot_dock_state(&app, effective_docked, resolved_side);
    // Move to target monitor first so mixed-DPI monitors apply the right scale factor before sizing, then re-pin.
    apply_programmatic_position(&aq_win, target_x, target_y);
    apply_aquarium_logical_size(&aq_win, lw, lh);
    apply_programmatic_position(&aq_win, target_x, target_y);
    sync_always_on_top(&app, on_top, yield_fs);

    let should_show = !state.paused_guard.load(Ordering::Acquire)
        && !state
            .settings
            .lock()
            .map(|s| crate::should_hide_desktop_pet(&s))
            .unwrap_or(false);
    if should_show {
        let _ = aq_win.show();
    }

    let info = build_dock_info(&app, target_x, target_y, resolved_side);
    let _ = app.emit("kuro-aquarium-visibility", true);
    let _ = app.emit("kuro-aquarium-dock", &info);
    Ok(info)
}

#[tauri::command]
pub fn close_aquarium_window(app: AppHandle) {
    let state = app.state::<AppState>();
    state.aquarium_open.store(false, Ordering::Release);
    if let Some(win) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) {
        let _ = win.hide();
    }
    let _ = app.emit("kuro-aquarium-visibility", false);
}

#[tauri::command]
pub fn aquarium_sync_dock(app: AppHandle) -> Option<AquariumDockInfo> {
    sync_if_docked(&app, None)
}

#[tauri::command]
pub fn aquarium_snap_to_pet(app: AppHandle) -> Option<AquariumDockInfo> {
    let state = app.state::<AppState>();
    state.aquarium_docked.store(true, Ordering::Release);
    *state.aquarium_free_pos.lock().unwrap() = None;
    let info = sync_if_docked(&app, None)?;
    sync_snapshot_dock_state(&app, info.docked, &info.dock_side);
    let _ = app.emit("kuro-aquarium-dock", &info);
    Some(info)
}

#[cfg(target_os = "macos")]
struct AquariumDragGuard;
#[cfg(target_os = "macos")]
impl Drop for AquariumDragGuard {
    fn drop(&mut self) {
        AQUARIUM_DRAG_ACTIVE.store(false, Ordering::Release);
    }
}

#[cfg(target_os = "macos")]
fn run_macos_aquarium_native_drag(app: AppHandle) -> Result<(), String> {
    if !crate::input_hook::macos_hook::is_left_mouse_down() {
        return Ok(());
    }
    if AQUARIUM_DRAG_ACTIVE
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Ok(());
    }
    let _drag_guard = AquariumDragGuard;
    let Some(win) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) else {
        return Err("aquarium window not open".into());
    };
    let Some((start_cx, start_cy)) = crate::input_hook::macos_hook::cursor_pos_points() else {
        return Ok(());
    };
    let Some(snap) = crate::macos_window::drag_snapshot_for_window(&win) else {
        return Ok(());
    };
    if snap.width <= 0.0 || snap.height <= 0.0 {
        return Ok(());
    }

    let paused_guard = app.state::<AppState>().paused_guard.clone();
    let bounds = (snap.min_x, snap.max_x, snap.min_y, snap.max_y);
    let mut last_x = snap.origin_x;
    let mut last_y = snap.origin_y;
    let mut none_streak: u8 = 0;

    while crate::input_hook::macos_hook::is_left_mouse_down() {
        if paused_guard.load(Ordering::Relaxed) {
            break;
        }
        if let Some((cur_x, cur_y)) = crate::input_hook::macos_hook::cursor_pos_points() {
            none_streak = 0;
            let (nx, ny) = crate::macos_drag_target_origin(
                (snap.origin_x, snap.origin_y),
                (start_cx, start_cy),
                (cur_x, cur_y),
                bounds,
            );
            if (nx - last_x).abs() >= 0.5 || (ny - last_y).abs() >= 0.5 {
                last_x = nx;
                last_y = ny;
                crate::macos_window::set_window_origin_for_window(&win, nx, ny);
            }
        } else {
            none_streak = none_streak.saturating_add(1);
            if none_streak >= 10 {
                break;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(8));
    }

    // Drain any queued main-thread `setFrameOrigin` before `aquarium_finish_drag` reads position.
    let _ = crate::macos_window::query_main_window_geom(&win);
    Ok(())
}

#[tauri::command]
pub async fn start_aquarium_drag(app: AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    state.aquarium_docked.store(false, Ordering::Release);
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || run_macos_aquarium_native_drag(app))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let Some(win) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) else {
            return Err("aquarium window not open".into());
        };
        win.start_dragging().map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn aquarium_finish_drag(app: AppHandle) -> Option<AquariumDockInfo> {
    let win = app.get_webview_window(AQUARIUM_WINDOW_LABEL)?;
    let (cur_x, cur_y) = aquarium_window_pos(&win)?;
    let (ideal_x, ideal_y, side, _lw, _lh, sf) = current_aquarium_geometry(&app, None)?;
    let snap_dx = (64.0 * sf).round() as i32;
    let snap_dy = (92.0 * sf).round() as i32;
    let state = app.state::<AppState>();

    let info = if (cur_x - ideal_x).abs() <= snap_dx && (cur_y - ideal_y).abs() <= snap_dy {
        state.aquarium_docked.store(true, Ordering::Release);
        *state.aquarium_free_pos.lock().unwrap() = None;
        *state.aquarium_dock_side.lock().unwrap() = side.to_string();
        apply_programmatic_position(&win, ideal_x, ideal_y);
        build_dock_info(&app, ideal_x, ideal_y, side)
    } else {
        state.aquarium_docked.store(false, Ordering::Release);
        *state.aquarium_free_pos.lock().unwrap() = Some((cur_x, cur_y));
        *state.aquarium_dock_side.lock().unwrap() = side.to_string();
        build_dock_info(&app, cur_x, cur_y, side)
    };
    sync_snapshot_dock_state(&app, info.docked, &info.dock_side);
    let _ = app.emit("kuro-aquarium-dock", &info);
    Some(info)
}

#[tauri::command]
pub fn aquarium_get_dock_info(app: AppHandle) -> AquariumDockInfo {
    let state = app.state::<AppState>();
    let side = state
        .aquarium_dock_side
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| "right".to_string());
    let (x, y) = app
        .get_webview_window(AQUARIUM_WINDOW_LABEL)
        .and_then(|w| aquarium_window_pos(&w))
        .unwrap_or((0, 0));
    build_dock_info(&app, x, y, &side)
}

#[tauri::command]
pub fn aquarium_get_state(state: State<'_, AppState>) -> Option<serde_json::Value> {
    let mut guard = state.aquarium_snapshot.lock().unwrap();
    if guard.is_none() {
        *guard = load_aquarium_state();
    }
    let docked = state.aquarium_docked.load(Ordering::Acquire);
    let side = if state.aquarium_open.load(Ordering::Acquire) {
        state.aquarium_dock_side.lock().ok().map(|s| s.clone())
    } else {
        None
    };
    if let Some(ref mut snap) = *guard {
        patch_snapshot_dock_fields(snap, docked, side.as_deref());
    }
    guard.clone()
}

#[tauri::command]
pub fn aquarium_get_rect(app: AppHandle) -> Option<AquariumRectInfo> {
    let win = app.get_webview_window(AQUARIUM_WINDOW_LABEL)?;
    let (px, py, sw, sh) = aquarium_window_rect(&win)?;
    let sf = win.scale_factor().unwrap_or(1.0);
    let state = app.state::<AppState>();
    let docked = state.aquarium_docked.load(Ordering::Acquire);
    let dock_side = state
        .aquarium_dock_side
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| "right".to_string());
    let user_scale = state
        .aquarium_custom_scale
        .lock()
        .map(|u| clamp_user_scale(*u))
        .unwrap_or(1.0);
    let pet_scale = state.settings.lock().map(|s| s.scale).unwrap_or(1.0);
    let (base_logical_w, base_logical_h) = aquarium_logical_size(pet_scale, 1.0);
    Some(AquariumRectInfo {
        x: px,
        y: py,
        width: sw,
        height: sh,
        scale_factor: sf,
        docked,
        dock_side,
        user_scale,
        base_logical_w,
        base_logical_h,
    })
}

#[tauri::command]
pub fn aquarium_resize_proportional(
    app: AppHandle,
    user_scale: f64,
    free_x: Option<i32>,
    free_y: Option<i32>,
) -> Option<AquariumDockInfo> {
    let clamped = clamp_user_scale(user_scale);
    let state = app.state::<AppState>();
    *state.aquarium_custom_scale.lock().unwrap() = clamped;
    let win = app.get_webview_window(AQUARIUM_WINDOW_LABEL)?;

    if state.aquarium_docked.load(Ordering::Acquire) {
        return sync_if_docked(&app, None);
    }

    let pet_scale = state.settings.lock().map(|s| s.scale).unwrap_or(1.0);
    let (lw, lh) = aquarium_logical_size(pet_scale, clamped);
    apply_aquarium_logical_size(&win, lw, lh);
    if let (Some(x), Some(y)) = (free_x, free_y) {
        *state.aquarium_free_pos.lock().unwrap() = Some((x, y));
        apply_programmatic_position(&win, x, y);
        let side = state
            .aquarium_dock_side
            .lock()
            .map(|s| s.clone())
            .unwrap_or_else(|_| "right".to_string());
        return Some(build_dock_info(&app, x, y, &side));
    }
    Some(aquarium_get_dock_info(app))
}

#[tauri::command]
pub fn aquarium_sync_state(
    app: AppHandle,
    state: State<'_, AppState>,
    mut snapshot: serde_json::Value,
) -> serde_json::Value {
    let docked = state.aquarium_docked.load(Ordering::Acquire);
    let side = if state.aquarium_open.load(Ordering::Acquire) {
        state.aquarium_dock_side.lock().ok().map(|s| s.clone())
    } else {
        None
    };
    patch_snapshot_dock_fields(&mut snapshot, docked, side.as_deref());
    let canonical = save_aquarium_state(&snapshot).unwrap_or(snapshot);
    let next_user_scale = extract_user_scale_from_snapshot(&Some(canonical.clone()));
    *state.aquarium_custom_scale.lock().unwrap() = next_user_scale;
    *state.aquarium_snapshot.lock().unwrap() = Some(canonical.clone());
    let _ = app.emit("kuro-aquarium-state", canonical.clone());
    canonical
}

#[tauri::command]
pub fn aquarium_emit_catch(app: AppHandle, payload: serde_json::Value) {
    if let Some(win) = app.get_webview_window(AQUARIUM_WINDOW_LABEL) {
        let _ = win.emit("kuro-aquarium-catch", payload);
    }
}

#[tauri::command]
pub fn aquarium_feed_treat_from_tank(app: AppHandle, flavor: String) {
    let clean = match flavor.trim().to_ascii_lowercase().as_str() {
        "salmon" => "salmon",
        "lobster" => "lobster",
        _ => "chicken",
    };
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("kuro-aquarium-feed-treat", clean);
    }
}

#[tauri::command]
pub fn aquarium_exchange_treat_delta(app: AppHandle, deltas: serde_json::Value) {
    if let Some(main_win) = app.get_webview_window("main") {
        let _ = main_win.emit("kuro-aquarium-treat-delta", deltas);
    }
}

#[cfg(test)]
mod tests {
    use super::{
        aquarium_logical_size, compute_aquarium_dock_pos, patch_snapshot_dock_fields,
        rect_overlap_ratio, resolve_aquarium_open_pos,
    };

    #[test]
    fn docks_right_when_cat_is_at_left_screen_edge() {
        let work = (0, 0, 1920, 1030);
        let pet = (12, 580, 420, 440);
        let aq = (384, 296);
        let (ax, ay, side) = compute_aquarium_dock_pos(pet, work, aq, -10, 8);
        assert_eq!(side, "right");
        assert_eq!(ax, 12 + 420 - 10);
        assert_eq!(ay, 580 + (440 - 296) / 2);
    }

    #[test]
    fn flips_left_when_cat_is_at_right_screen_edge() {
        let work = (0, 0, 1920, 1030);
        let pet = (1490, 580, 420, 440);
        let aq = (384, 296);
        let (ax, ay, side) = compute_aquarium_dock_pos(pet, work, aq, -10, 8);
        assert_eq!(side, "left");
        assert_eq!(ax, 1490 - 384 + 10);
        assert_eq!(ay, 580 + (440 - 296) / 2);
    }

    #[test]
    fn vertically_centers_aquarium_level_beside_cat_and_dual_fishing_boat() {
        let work = (0, 0, 1920, 1030);
        let aq = (472, 364);

        // Standard Solo Cat (~315x410) on right half -> dead-level LEFT (正左), never bottom-aligned
        let solo_right = (1280, 420, 315, 410);
        let (lx, ly, lside) = compute_aquarium_dock_pos(solo_right, work, aq, 10, 8);
        assert_eq!(lside, "left");
        assert_eq!(lx, 1280 - 472 - 10);
        assert_eq!(ly, 420 + (410 - 364) / 2);
        assert_eq!(ly + aq.1 / 2, solo_right.1 + solo_right.3 / 2);

        // Standard Solo Cat on left half -> dead-level RIGHT (正右)
        let solo_left = (160, 420, 315, 410);
        let (rx, ry, rside) = compute_aquarium_dock_pos(solo_left, work, aq, 10, 8);
        assert_eq!(rside, "right");
        assert_eq!(rx, 160 + 315 + 10);
        assert_eq!(ry, 420 + (410 - 364) / 2);
        assert_eq!(ry + aq.1 / 2, solo_left.1 + solo_left.3 / 2);

        // Tall expanded Dual Fishing boat (540x480 with headroom/ocean) -> dead-level LEFT, not lower-left
        let tall_boat = (1260, 340, 540, 480);
        let (bx, by, bside) = compute_aquarium_dock_pos(tall_boat, work, aq, 10, 8);
        assert_eq!(bside, "left");
        assert_eq!(bx, 1260 - 472 - 10);
        assert_eq!(by, 340 + (480 - 364) / 2);
        assert_eq!(by + aq.1 / 2, tall_boat.1 + tall_boat.3 / 2);
        assert!(by < tall_boat.1 + tall_boat.3 - aq.1);

        // Oversized aquarium taller than Dual Fishing boat (540x380) -> stays centered rather than rising above
        let large_aq = (590, 455);
        let wide_boat = (1260, 420, 540, 380);
        let (ox, oy, oside) = compute_aquarium_dock_pos(wide_boat, work, large_aq, 10, 8);
        assert_eq!(oside, "left");
        assert_eq!(ox, 1260 - 590 - 10);
        assert_eq!(oy, 420 + (380 - 455) / 2);
    }

    #[test]
    fn flips_smoothly_across_screen_midline() {
        let work = (0, 0, 1920, 1030);
        let aq = (384, 296);
        let (_, _, left_half_side) = compute_aquarium_dock_pos((300, 500, 420, 440), work, aq, -10, 8);
        let (_, _, right_half_side) = compute_aquarium_dock_pos((1100, 500, 420, 440), work, aq, -10, 8);
        assert_eq!(left_half_side, "right");
        assert_eq!(right_half_side, "left");
    }

    #[test]
    fn clamps_to_work_area_on_narrow_monitor() {
        let work = (0, 0, 800, 600);
        let pet = (10, 200, 320, 340);
        let aq = (384, 296);
        let (ax, ay, side) = compute_aquarium_dock_pos(pet, work, aq, -10, 8);
        assert_eq!(side, "right");
        assert!(ax >= 8 && ax + aq.0 <= 800 - 8);
        assert!(ay >= 8 && ay + aq.1 <= 600 - 8);
    }

    #[test]
    fn logical_size_scales_and_clamps_reasonably() {
        assert_eq!(aquarium_logical_size(1.0, 1.0), (472.0, 364.0));
        let (sw, sh) = aquarium_logical_size(0.3, 1.0);
        assert!(sw >= 340.0 && sh >= 260.0);
        let (lw, lh) = aquarium_logical_size(1.5, 1.0);
        assert!(lw <= 640.0 && lh <= 500.0);
        let (uw, uh) = aquarium_logical_size(1.0, 1.25);
        let aspect = uw / uh;
        assert!((aspect - (472.0 / 364.0)).abs() < 0.02);
    }

    #[test]
    fn docks_cleanly_beside_wide_dual_fishing_boat_with_10px_gap() {
        let work = (0, 0, 1920, 1030);
        let aq = (472, 364);

        // Dual Fishing boat (540x380) on right half -> docks cleanly dead-level LEFT with 10px gap, zero overlap
        let boat_right = (1300, 620, 540, 380);
        let (lx, ly, lside) = compute_aquarium_dock_pos(boat_right, work, aq, 10, 8);
        assert_eq!(lside, "left");
        assert_eq!(lx, 1300 - 472 - 10);
        assert_eq!(ly, 620 + (380 - 364) / 2);
        assert_eq!(rect_overlap_ratio((lx, ly, aq.0, aq.1), boat_right), 0.0);
        assert!(lx >= 8 && lx + aq.0 <= work.2 - 8);

        // Dual Fishing boat (540x380) centered -> docks cleanly dead-level RIGHT with 10px gap, zero overlap
        let boat_center = (690, 620, 540, 380);
        let (rx, ry, rside) = compute_aquarium_dock_pos(boat_center, work, aq, 10, 8);
        assert_eq!(rside, "right");
        assert_eq!(rx, 690 + 540 + 10);
        assert_eq!(ry, 620 + (380 - 364) / 2);
        assert_eq!(rect_overlap_ratio((rx, ry, aq.0, aq.1), boat_center), 0.0);
        assert!(rx >= 8 && rx + aq.0 <= work.2 - 8);
    }

    #[test]
    fn open_pos_redocks_when_saved_free_pos_overlaps_expanded_boat() {
        let work = (0, 0, 1920, 1030);
        let aq = (472, 364);
        let boat = (1160, 620, 540, 380);

        // Saved free pos overlaps the left side of the expanded Dual Fishing boat & judge bar (> 8%)
        let overlapping_free = Some((940, 636));
        assert!(rect_overlap_ratio((940, 636, aq.0, aq.1), boat) > 0.25);

        let (x, y, side, effective_docked) =
            resolve_aquarium_open_pos(false, overlapping_free, boat, work, Some(work), aq, 10, 8);
        assert!(effective_docked, "overlapping saved free pos must auto re-dock");
        assert_eq!(side, "left");
        assert_eq!(x, 1160 - 472 - 10);
        assert_eq!(y, 620 + (380 - 364) / 2);
        assert_eq!(rect_overlap_ratio((x, y, aq.0, aq.1), boat), 0.0);

        // Slight overlap (~12%, between old 25% threshold and new 8% threshold) must also snap back dead-level
        let slight_overlap = Some((760, 660));
        let ratio = rect_overlap_ratio((760, 660, aq.0, aq.1), boat);
        assert!(ratio > 0.08 && ratio < 0.25, "expected slight overlap 8%..25%, got {ratio}");
        let (sx, sy, sside, sdocked) =
            resolve_aquarium_open_pos(false, slight_overlap, boat, work, Some(work), aq, 10, 8);
        assert!(sdocked, "slight >8% overlap must auto re-dock cleanly beside boat");
        assert_eq!(sside, "left");
        assert_eq!(sx, 1160 - 472 - 10);
        assert_eq!(sy, 620 + (380 - 364) / 2);
        assert_eq!(rect_overlap_ratio((sx, sy, aq.0, aq.1), boat), 0.0);
    }

    #[test]
    fn open_pos_redocks_when_free_pos_missing_and_preserves_clear_free_pos() {
        let work = (0, 0, 1920, 1030);
        let aq = (472, 364);
        let boat = (1300, 620, 540, 380);

        // Fresh launch with docked=false but no free_pos must re-dock cleanly dead-level beside boat
        let (mx, my, mside, mdocked) =
            resolve_aquarium_open_pos(false, None, boat, work, None, aq, 10, 8);
        assert!(mdocked, "missing free_pos must re-dock");
        assert_eq!(mside, "left");
        assert_eq!(mx, 1300 - 472 - 10);
        assert_eq!(my, 620 + (380 - 364) / 2);

        // Non-overlapping free pos near top-left is preserved and clamped within work_area
        let (fx, fy, _side, docked_clear) =
            resolve_aquarium_open_pos(false, Some((40, 40)), boat, work, Some(work), aq, 10, 8);
        assert!(!docked_clear, "clear free pos should stay free");
        assert_eq!((fx, fy), (40, 40));

        // Disconnected/off-screen free pos (free_monitor_work_area = None) re-docks cleanly beside boat
        let (dx, dy, dside, docked_offscreen) =
            resolve_aquarium_open_pos(false, Some((4200, 200)), boat, work, None, aq, 10, 8);
        assert!(docked_offscreen, "off-screen saved free pos must re-dock");
        assert_eq!(dside, "left");
        assert_eq!(dx, 1300 - 472 - 10);
        assert_eq!(dy, 620 + (380 - 364) / 2);
        assert_eq!(rect_overlap_ratio((dx, dy, aq.0, aq.1), boat), 0.0);
    }

    #[test]
    fn patch_snapshot_dock_fields_syncs_stale_json_without_clobbering_other_fields() {
        let mut snap = serde_json::json!({
            "enabled": true,
            "docked": false,
            "dockSide": "right",
            "userScale": 1.15,
            "tankFish": ["koi"]
        });
        assert!(patch_snapshot_dock_fields(&mut snap, true, Some("left")));
        assert_eq!(snap["docked"], serde_json::json!(true));
        assert_eq!(snap["dockSide"], serde_json::json!("left"));
        assert_eq!(snap["userScale"], serde_json::json!(1.15));
        assert_eq!(snap["tankFish"], serde_json::json!(["koi"]));
        assert!(!patch_snapshot_dock_fields(&mut snap, true, Some("left")));
    }
}
