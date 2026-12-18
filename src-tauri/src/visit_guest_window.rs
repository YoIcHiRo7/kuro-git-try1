use crate::AppState;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
#[cfg(all(not(windows), not(target_os = "linux")))]
use tauri::LogicalSize;
#[cfg(windows)]
use tauri::PhysicalSize;
#[cfg(not(target_os = "linux"))]
use tauri::Size;
use tauri::{AppHandle, Emitter, Listener, Manager, PhysicalPosition};

pub const VISIT_GUEST_WINDOW_LABEL: &str = "visit-guest";
pub const VISIT_COOP_WINDOW_LABEL: &str = "visit-coop";
const GUEST_TOP_PAD_BESIDE: f64 = 56.0;
const GUEST_TOP_PAD_STACK: f64 = 44.0;
const GUEST_BASE_DIST: f64 = 8.1;
const GUEST_NEAR_MAIN_THRESHOLD_LOG: f64 = 420.0;
const GUEST_NEAR_EDGE_THRESHOLD_LOG: f64 = 160.0;

static PROGRAMMATIC_MOVE: AtomicBool = AtomicBool::new(false);
static HOST_DRAG_FOLLOWING: AtomicBool = AtomicBool::new(false);
static COTYPE_PREFER_LEFT: AtomicBool = AtomicBool::new(false);
static MAIN_PRIORITY_ON_TOP: AtomicBool = AtomicBool::new(false);
static GLIDE_GEN: AtomicU64 = AtomicU64::new(0);
static DEFERRED_SYNC_GEN: AtomicU64 = AtomicU64::new(0);
static VISIT_GUEST_DRAG_ACTIVE: AtomicBool = AtomicBool::new(false);
static GUEST_INTERACTIVE_UI_ACTIVE: AtomicBool = AtomicBool::new(false);
static GUEST_CHAT_FOCUSED: AtomicBool = AtomicBool::new(false);
static GUEST_CLICK_THROUGH_ACTIVE: AtomicBool = AtomicBool::new(false);
static GUEST_UI_LISTENER_STARTED: AtomicBool = AtomicBool::new(false);
#[cfg(any(windows, target_os = "macos"))]
static GUEST_CURSOR_MONITOR_STARTED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "linux")]
fn linux_guest_drag_flag() -> &'static Arc<AtomicBool> {
    static FLAG: OnceLock<Arc<AtomicBool>> = OnceLock::new();
    FLAG.get_or_init(|| Arc::new(AtomicBool::new(false)))
}

fn set_guest_click_through(win: &tauri::WebviewWindow, ignore: bool, force: bool) {
    let prev = GUEST_CLICK_THROUGH_ACTIVE.swap(ignore, Ordering::AcqRel);
    if force || prev != ignore {
        let _ = win.set_ignore_cursor_events(ignore);
    }
}

/// Determines whether `visit-guest` should pass mouse clicks/hovers straight through (`WS_EX_TRANSPARENT`)
/// to windows underneath (especially `main`'s bottom `#visit-hover-pill` `[✨ 互动]`, `[💬]`, `[👋]`!).
#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
fn should_guest_window_ignore_cursor(
    mode: &str,
    rx: f64,
    ry: f64,
    dragging: bool,
    chat_focused: bool,
    interactive_ui_active: bool,
    over_main_visit_ui: bool,
) -> bool {
    if dragging || chat_focused || interactive_ui_active {
        return false;
    }
    if over_main_visit_ui {
        return true;
    }
    let (min_x, max_x, min_y, max_y) = match mode {
        "co-type" => (0.08, 0.92, 0.06, 0.74),
        "edge-left" => (0.0, 0.78, 0.06, 0.84),
        "edge-right" => (0.22, 1.0, 0.06, 0.84),
        _ => (0.08, 0.92, 0.06, 0.78),
    };
    let on_cat = rx >= min_x && rx <= max_x && ry >= min_y && ry <= max_y;
    !on_cat
}

fn ensure_guest_ui_listener(app: &AppHandle) {
    if GUEST_UI_LISTENER_STARTED
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let app_c = app.clone();
    app.listen("kuro-visit-guest-ui-state", move |ev| {
        let active = serde_json::from_str::<serde_json::Value>(ev.payload())
            .ok()
            .and_then(|v| v.get("interactiveUiOpen").and_then(|b| b.as_bool()))
            .unwrap_or(false);
        GUEST_INTERACTIVE_UI_ACTIVE.store(active, Ordering::Release);
        if active {
            if let Some(win) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                set_guest_click_through(&win, false, false);
            }
        }
    });
}

#[cfg(windows)]
fn ensure_guest_cursor_monitor(app: &AppHandle) {
    if crate::win_needs_win7_ulw() {
        return;
    }
    if GUEST_CURSOR_MONITOR_STARTED
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let app_c = app.clone();
    std::thread::spawn(move || {
        use windows_sys::Win32::Foundation::POINT;
        use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

        loop {
            let state = app_c.state::<AppState>();
            if !state.visit_guest_open.load(Ordering::Acquire) {
                if GUEST_CLICK_THROUGH_ACTIVE.load(Ordering::Acquire) {
                    if let Some(win) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                        set_guest_click_through(&win, false, true);
                    } else {
                        GUEST_CLICK_THROUGH_ACTIVE.store(false, Ordering::Release);
                    }
                }
                std::thread::sleep(Duration::from_millis(250));
                continue;
            }

            let Some(guest_win) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
                GUEST_CLICK_THROUGH_ACTIVE.store(false, Ordering::Release);
                std::thread::sleep(Duration::from_millis(250));
                continue;
            };

            if !guest_win.is_visible().unwrap_or(false) {
                if GUEST_CLICK_THROUGH_ACTIVE.load(Ordering::Acquire) {
                    set_guest_click_through(&guest_win, false, true);
                }
                std::thread::sleep(Duration::from_millis(250));
                continue;
            }

            let dragging = VISIT_GUEST_DRAG_ACTIVE.load(Ordering::Acquire)
                || HOST_DRAG_FOLLOWING.load(Ordering::Acquire);
            let chat_focused = GUEST_CHAT_FOCUSED.load(Ordering::Acquire);
            let interactive_ui = GUEST_INTERACTIVE_UI_ACTIVE.load(Ordering::Acquire);

            let should_ignore = if dragging || chat_focused || interactive_ui {
                false
            } else {
                let mut pt = POINT { x: 0, y: 0 };
                if unsafe { GetCursorPos(&mut pt) } != 0 {
                    let mode = state
                        .visit_guest_dock_mode
                        .lock()
                        .map(|g| g.clone())
                        .unwrap_or_else(|_| "beside".to_string());
                    let over_main_visit_ui = app_c
                        .get_webview_window("main")
                        .and_then(|mw| {
                            let mp = mw.outer_position().ok()?;
                            let ms = mw.outer_size().ok()?;
                            let mw_f = f64::from(ms.width.max(1));
                            let mh_f = f64::from(ms.height.max(1));
                            let mx = f64::from(pt.x - mp.x) / mw_f;
                            let my = f64::from(pt.y - mp.y) / mh_f;
                            if !(0.0..=1.0).contains(&mx) || !(0.0..=1.0).contains(&my) {
                                return Some(false);
                            }
                            let hit = state
                                .visit_hit_rects
                                .lock()
                                .map(|rects| {
                                    rects
                                        .iter()
                                        .any(|r| mx >= r[0] && mx <= r[2] && my >= r[1] && my <= r[3])
                                })
                                .unwrap_or(false);
                            Some(hit)
                        })
                        .unwrap_or(false);

                    match (guest_win.outer_position().ok(), guest_win.outer_size().ok()) {
                        (Some(gp), Some(gs)) if gs.width > 0 && gs.height > 0 => {
                            let rx = f64::from(pt.x - gp.x) / f64::from(gs.width);
                            let ry = f64::from(pt.y - gp.y) / f64::from(gs.height);
                            should_guest_window_ignore_cursor(
                                &mode,
                                rx,
                                ry,
                                false,
                                false,
                                false,
                                over_main_visit_ui,
                            )
                        }
                        _ => false,
                    }
                } else {
                    false
                }
            };

            set_guest_click_through(&guest_win, should_ignore, false);
            std::thread::sleep(Duration::from_millis(if dragging || chat_focused { 80 } else { 33 }));
        }
    });
}

#[cfg(target_os = "macos")]
fn ensure_guest_cursor_monitor(app: &AppHandle) {
    if GUEST_CURSOR_MONITOR_STARTED
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let app_c = app.clone();
    std::thread::spawn(move || loop {
        if crate::macos_window::is_display_sleeping() {
            std::thread::sleep(Duration::from_millis(500));
            continue;
        }
        let state = app_c.state::<AppState>();
        if !state.visit_guest_open.load(Ordering::Acquire) {
            if GUEST_CLICK_THROUGH_ACTIVE.load(Ordering::Acquire) {
                if let Some(win) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                    set_guest_click_through(&win, false, true);
                } else {
                    GUEST_CLICK_THROUGH_ACTIVE.store(false, Ordering::Release);
                }
            }
            std::thread::sleep(Duration::from_millis(250));
            continue;
        }

        let Some(guest_win) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
            GUEST_CLICK_THROUGH_ACTIVE.store(false, Ordering::Release);
            std::thread::sleep(Duration::from_millis(250));
            continue;
        };

        let Some((visible, guest_sf, gx, gy, gw, gh)) =
            crate::macos_window::query_main_window_geom(&guest_win)
        else {
            std::thread::sleep(Duration::from_millis(250));
            continue;
        };

        if !visible {
            if GUEST_CLICK_THROUGH_ACTIVE.load(Ordering::Acquire) {
                set_guest_click_through(&guest_win, false, true);
            }
            std::thread::sleep(Duration::from_millis(250));
            continue;
        }

        let dragging = VISIT_GUEST_DRAG_ACTIVE.load(Ordering::Acquire)
            || HOST_DRAG_FOLLOWING.load(Ordering::Acquire);
        let chat_focused = GUEST_CHAT_FOCUSED.load(Ordering::Acquire);
        let interactive_ui = GUEST_INTERACTIVE_UI_ACTIVE.load(Ordering::Acquire);

        let should_ignore = if dragging || chat_focused || interactive_ui {
            false
        } else if let Some((cx_pts, cy_pts)) = crate::input_hook::macos_hook::cursor_pos_points() {
            let mode = state
                .visit_guest_dock_mode
                .lock()
                .map(|g| g.clone())
                .unwrap_or_else(|_| "beside".to_string());
            let has_visit_rects = state
                .visit_hit_rects
                .lock()
                .map(|r| !r.is_empty())
                .unwrap_or(false);
            let over_main_visit_ui = if has_visit_rects {
                app_c
                    .get_webview_window("main")
                    .and_then(|mw| crate::macos_window::query_main_window_geom(&mw))
                    .and_then(|(mvis, main_sf, mx0, my0, mw_u, mh_u)| {
                        if !mvis || mw_u == 0 || mh_u == 0 {
                            return Some(false);
                        }
                        let mx = (cx_pts * main_sf - f64::from(mx0)) / f64::from(mw_u);
                        let my = (cy_pts * main_sf - f64::from(my0)) / f64::from(mh_u);
                        if !(0.0..=1.0).contains(&mx) || !(0.0..=1.0).contains(&my) {
                            return Some(false);
                        }
                        let hit = state
                            .visit_hit_rects
                            .lock()
                            .map(|rects| {
                                rects
                                    .iter()
                                    .any(|r| mx >= r[0] && mx <= r[2] && my >= r[1] && my <= r[3])
                            })
                            .unwrap_or(false);
                        Some(hit)
                    })
                    .unwrap_or(false)
            } else {
                false
            };

            if gw > 0 && gh > 0 {
                let rx = (cx_pts * guest_sf - f64::from(gx)) / f64::from(gw);
                let ry = (cy_pts * guest_sf - f64::from(gy)) / f64::from(gh);
                should_guest_window_ignore_cursor(
                    &mode,
                    rx,
                    ry,
                    false,
                    false,
                    false,
                    over_main_visit_ui,
                )
            } else {
                false
            }
        } else {
            false
        };

        set_guest_click_through(&guest_win, should_ignore, false);
        std::thread::sleep(Duration::from_millis(if dragging || chat_focused {
            80
        } else {
            33
        }));
    });
}

fn guest_window_rect(win: &tauri::WebviewWindow) -> Option<(i32, i32, u32, u32)> {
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

fn guest_window_pos(win: &tauri::WebviewWindow) -> Option<(i32, i32)> {
    #[cfg(target_os = "linux")]
    {
        crate::linux_window_client_rect(win).map(|(x, y, _, _)| (x, y))
    }
    #[cfg(not(target_os = "linux"))]
    {
        win.outer_position().ok().map(|p| (p.x, p.y))
    }
}

fn guest_window_size(win: &tauri::WebviewWindow) -> Option<(u32, u32)> {
    #[cfg(target_os = "linux")]
    {
        crate::linux_window_client_rect(win).map(|(_, _, w, h)| (w, h))
    }
    #[cfg(not(target_os = "linux"))]
    {
        win.outer_size()
            .or_else(|_| win.inner_size())
            .ok()
            .map(|sz| (sz.width, sz.height))
    }
}

fn apply_guest_window_size(win: &tauri::WebviewWindow, lw: f64, lh: f64, sf: f64) {
    #[cfg(windows)]
    {
        let pw = (lw * sf).round().max(1.0) as u32;
        let ph = (lh * sf).round().max(1.0) as u32;
        let _ = win.set_size(Size::Physical(PhysicalSize::new(pw, ph)));
    }
    #[cfg(target_os = "linux")]
    {
        let _ = sf;
        let _ = crate::apply_floating_logical_size(win, lw, lh);
    }
    #[cfg(all(not(windows), not(target_os = "linux")))]
    {
        let _ = sf;
        let _ = win.set_size(Size::Logical(LogicalSize::new(lw, lh)));
    }
}

fn last_emitted_dock_key() -> &'static Mutex<String> {
    static KEY: OnceLock<Mutex<String>> = OnceLock::new();
    KEY.get_or_init(|| Mutex::new(String::new()))
}

fn record_and_emit_dock(app: &AppHandle, info: &VisitGuestDockInfo, force: bool) {
    let key = format!("{}|{}|{}|{}", info.open, info.mode, info.side, info.near_main);
    let changed = if let Ok(mut g) = last_emitted_dock_key().lock() {
        if *g != key {
            *g = key;
            true
        } else {
            false
        }
    } else {
        true
    };
    if force || changed {
        let _ = app.emit("kuro-visit-guest-dock", info);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisitGuestDockInfo {
    pub open: bool,
    /// One of `"beside"`, `"co-type"`, `"stack"`, `"stack-host-top"`, `"free"`, `"edge-left"`, `"edge-right"`.
    pub mode: String,
    /// `"right"`, `"left"`, `"above"`, `"stack"`, `"stack-host-top"`, `"stack-edge-left"`, `"stack-edge-right"`, `"free"`, `"edge-left"`, or `"edge-right"`.
    pub side: String,
    pub x: i32,
    pub y: i32,
    /// True when docked with `main` or parked close enough in `free`/`edge` mode that only `main`'s
    /// single hover menu bar should appear.
    pub near_main: bool,
}

fn compute_guest_near_main_at(
    pet_rect: (i32, i32, i32, i32),
    sf: f64,
    mode: &str,
    gx: i32,
    gy: i32,
    gw: i32,
    gh: i32,
) -> bool {
    if mode != "free" && mode != "edge-left" && mode != "edge-right" {
        return true;
    }
    let (px, py, pw, ph) = pet_rect;
    let scale = sf.max(0.5);
    let main_cx = f64::from(px) + f64::from(pw) * 0.5;
    let main_cy = f64::from(py) + f64::from(ph) * 0.5;
    let top_pad_phys = GUEST_TOP_PAD_BESIDE * scale;
    let guest_cx = f64::from(gx) + f64::from(gw) * 0.5;
    let guest_cy = f64::from(gy) + top_pad_phys + (f64::from(gh) - top_pad_phys).max(1.0) * 0.5;
    let center_dist_log = (guest_cx - main_cx).hypot(guest_cy - main_cy) / scale;
    let edge_dx = (gx - (px + pw)).max(px - (gx + gw)).max(0);
    let edge_dy = (gy - (py + ph)).max(py - (gy + gh)).max(0);
    let edge_dist_log = f64::from(edge_dx).hypot(f64::from(edge_dy)) / scale;
    center_dist_log < GUEST_NEAR_MAIN_THRESHOLD_LOG
        || edge_dist_log < GUEST_NEAR_EDGE_THRESHOLD_LOG
}

fn compute_guest_near_main_for_app(
    app: &AppHandle,
    mode: &str,
    override_pos: Option<(i32, i32)>,
) -> bool {
    if mode != "free" && mode != "edge-left" && mode != "edge-right" {
        return true;
    }
    let Some((raw_pet_rect, _, sf)) = crate::current_pet_rect_and_monitor(app) else {
        return true;
    };
    let host_peek = app
        .state::<AppState>()
        .peek_edge
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "none".to_string());
    let pet_rect = canonicalize_pet_rect_for_app(app, raw_pet_rect, sf, None, &host_peek);
    let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
        return true;
    };
    let (gx, gy) = match override_pos {
        Some(pos) => pos,
        None => match guest_window_pos(&win) {
            Some(pos) => pos,
            None => return true,
        },
    };
    let (gw, gh) = match guest_window_size(&win) {
        Some((w, h)) => (w as i32, h as i32),
        None => {
            let (lw, lh, _) = guest_logical_size(app, pet_rect.3, sf, mode, None);
            ((lw * sf).round() as i32, (lh * sf).round() as i32)
        }
    };
    compute_guest_near_main_at(pet_rect, sf, mode, gx, gy, gw, gh)
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
struct VisitGuestDragPayload {
    active: bool,
    vx: f64,
    vy: f64,
    preview: &'static str,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GuestDropIntent {
    Stack,
    CoTypeLeft,
    CoTypeRight,
    EdgeLeft,
    EdgeRight,
    Beside,
    Free,
}

fn intent_preview_tag(intent: GuestDropIntent) -> &'static str {
    match intent {
        GuestDropIntent::Stack => "stack",
        GuestDropIntent::CoTypeLeft | GuestDropIntent::CoTypeRight => "co-type",
        GuestDropIntent::EdgeLeft => "edge-left",
        GuestDropIntent::EdgeRight => "edge-right",
        GuestDropIntent::Beside | GuestDropIntent::Free => "",
    }
}

/// Single unified drop-zone classifier shared 1:1 between the live drag preview pill and
/// `visit_guest_finish_drag`, ensuring zero overlap between `stack` (head / tight center)
/// and `co-type` (keyboard sides) so the preview pill always matches the drop outcome.
#[allow(clippy::too_many_arguments)]
fn classify_guest_drop_zone(
    cur_x: i32,
    cur_y: i32,
    gw: i32,
    gh: i32,
    top_pad_phys: i32,
    sf: f64,
    pet_rect: (i32, i32, i32, i32),
    mon_work: (i32, i32, i32, i32),
    ideal_beside: (i32, i32),
) -> GuestDropIntent {
    let (px, py, pw, ph) = pet_rect;
    let stage_h = (gh - top_pad_phys).max(1);
    let guest_cx = cur_x + gw / 2;
    let guest_stage_cy = cur_y + top_pad_phys + stage_h / 2;
    let host_cx = px + pw / 2;
    let host_cy = py + ph / 2;

    let dx = guest_cx - host_cx;
    let dy = guest_stage_cy - host_cy;
    let cat_w = f64::from(gw.max(1));
    let kb_span_w = f64::from(pw.max(gw).max(1));

    // Exact vertical midline between Chin-Rest Stack (-0.30 * stage_h) and Co-Type (0.00):
    // above -0.15 * stage_h -> generous head zone for Stack; below -> tight center only for Stack,
    // leaving left/right keyboard sides (±0.30 * gw) 100% clean for Co-Type!
    let head_split_dy = -(f64::from(stage_h) * 0.15).round() as i32;
    let stack_head_zone = dy >= -(f64::from(stage_h) * 0.62).round() as i32
        && dy < head_split_dy
        && dx.abs() <= (cat_w * 0.42).round() as i32;
    let stack_center_zone = dy >= head_split_dy
        && dy <= (f64::from(ph) * 0.36).round() as i32
        && dx.abs() <= (cat_w * 0.17).round() as i32;
    if stack_head_zone || stack_center_zone {
        return GuestDropIntent::Stack;
    }

    let cotype_min_dx = (cat_w * 0.17).round() as i32;
    let cotype_max_dx = (kb_span_w * 0.68).round() as i32;
    let in_cotype_y = dy >= head_split_dy && dy <= (f64::from(ph) * 0.46).round() as i32;
    if in_cotype_y && dx.abs() > cotype_min_dx && dx.abs() <= cotype_max_dx {
        return if dx < 0 {
            GuestDropIntent::CoTypeLeft
        } else {
            GuestDropIntent::CoTypeRight
        };
    }

    let edge_thresh = (22.0 * sf).round() as i32;
    let mon_left = mon_work.0;
    let mon_right = mon_work.0 + mon_work.2;
    if cur_x <= mon_left + edge_thresh {
        return GuestDropIntent::EdgeLeft;
    }
    if cur_x + gw >= mon_right - edge_thresh {
        return GuestDropIntent::EdgeRight;
    }

    let snap_dx = (64.0 * sf).round() as i32;
    let snap_dy = (86.0 * sf).round() as i32;
    if (cur_x - ideal_beside.0).abs() <= snap_dx && (cur_y - ideal_beside.1).abs() <= snap_dy {
        return GuestDropIntent::Beside;
    }

    GuestDropIntent::Free
}

fn normalize_mode(raw: &str) -> &'static str {
    match raw {
        "co-type" => "co-type",
        "stack" => "stack",
        "stack-host-top" => "stack-host-top",
        "free" => "free",
        "edge-left" => "edge-left",
        "edge-right" => "edge-right",
        _ => "beside",
    }
}

/// Recovers the exact un-extended pet stage bounds `(px, py, pw, ph)` even during a mid-frame
/// `bubble_headroom` expand/collapse transition where Windows fires `WindowEvent::Moved/Resized`
/// before `guard.phys` commits:
/// - Vertically, `bubble_headroom` only extends upward so `py + ph` (bottom edge) is invariant.
/// - Horizontally:
///   - When `host_peek_edge == "right"`, headroom only expands leftward so right edge `px + pw` is invariant.
///   - When `host_peek_edge == "left"`, headroom only expands rightward so left edge `px` is invariant.
///   - Otherwise (`"none"`), symmetric expansion preserves the horizontal center `px + pw / 2`.
fn canonicalize_pet_rect_for_headroom(
    pet_rect: (i32, i32, i32, i32),
    canon_w_phys: i32,
    canon_h_phys: i32,
    host_peek_edge: &str,
) -> (i32, i32, i32, i32) {
    let (mut px, mut py, mut pw, mut ph) = pet_rect;
    if canon_w_phys >= 64 && (pw - canon_w_phys).abs() > 4 {
        match host_peek_edge {
            "right" => {
                px = (px + pw) - canon_w_phys;
            }
            "left" => {}
            _ => {
                px += (pw - canon_w_phys) / 2;
            }
        }
        pw = canon_w_phys;
    }
    if canon_h_phys >= 64 && (ph - canon_h_phys).abs() > 4 {
        py = (py + ph) - canon_h_phys;
        ph = canon_h_phys;
    }
    (px, py, pw, ph)
}

fn canonicalize_pet_rect_for_app(
    app: &AppHandle,
    pet_rect: (i32, i32, i32, i32),
    sf: f64,
    override_scale: Option<f64>,
    host_peek_edge: &str,
) -> (i32, i32, i32, i32) {
    let state = app.state::<AppState>();
    let (settings_scale, layout) = state
        .settings
        .lock()
        .map(|s| (s.scale.clamp(0.20, 2.00), s.keyboard_layout.clone()))
        .unwrap_or_else(|_| (1.0, "65".to_string()));
    let eff_scale = override_scale.unwrap_or(settings_scale).clamp(0.20, 2.00);
    let (canon_w_log, canon_h_log) = crate::window_dimensions(&layout, eff_scale);
    let canon_w_phys = (canon_w_log * sf).round() as i32;
    let canon_h_phys = (canon_h_log * sf).round() as i32;
    canonicalize_pet_rect_for_headroom(pet_rect, canon_w_phys, canon_h_phys, host_peek_edge)
}

fn monitor_work_area(m: &tauri::Monitor) -> (i32, i32, i32, i32) {
    let wa = m.work_area();
    if wa.size.width > 0 && wa.size.height > 0 {
        (
            wa.position.x,
            wa.position.y,
            wa.size.width as i32,
            wa.size.height as i32,
        )
    } else {
        let p = m.position();
        let s = m.size();
        (p.x, p.y, s.width as i32, s.height as i32)
    }
}

fn resolve_guest_monitor_work_area(
    win: &tauri::WebviewWindow,
    center_x: i32,
    center_y: i32,
    fallback_work: (i32, i32, i32, i32),
) -> (i32, i32, i32, i32) {
    win.available_monitors()
        .ok()
        .and_then(|monitors| {
            monitors
                .into_iter()
                .find(|m| {
                    let p = m.position();
                    let s = m.size();
                    center_x >= p.x
                        && center_x < p.x + s.width as i32
                        && center_y >= p.y
                        && center_y < p.y + s.height as i32
                })
                .map(|m| monitor_work_area(&m))
        })
        .or_else(|| {
            win.current_monitor()
                .ok()
                .flatten()
                .map(|m| monitor_work_area(&m))
        })
        .unwrap_or(fallback_work)
}

/// Computes exact 1:1 cat-pixel-matching logical size `(window_w, window_h, top_pad)` so the
/// visiting guest cat ALWAYS matches the host cat's rendered body size across every scale
/// (`0.20..=2.00`) and every keyboard layout (`65%`, `98%`, `108%`), immune to transient
/// `bubble_headroom` expand/collapse races on edge-peek transitions.
fn guest_logical_size(
    app: &AppHandle,
    _pet_ph: i32,
    _sf: f64,
    mode: &str,
    override_scale: Option<f64>,
) -> (f64, f64, f64) {
    let state = app.state::<AppState>();
    let (settings_scale, layout) = state
        .settings
        .lock()
        .map(|s| (s.scale.clamp(0.20, 2.00), s.keyboard_layout.clone()))
        .unwrap_or_else(|_| (1.0, "65".to_string()));
    let eff_scale = override_scale.unwrap_or(settings_scale).clamp(0.20, 2.00);

    // Host camera distance grows on wider keyboards (98% -> 8.95, 108% -> 9.7), while the guest
    // window always renders with the 65% camera distance (8.1). Scaling stage_h by (8.1 / host_dist)
    // guarantees identical 3D projected pixel size between host & guest cats on every layout.
    let host_dist = match layout.as_str() {
        "108" => 9.7,
        "98" => 8.95,
        _ => 8.1,
    };
    let (_, canon_h) = crate::window_dimensions(&layout, eff_scale);
    let host_stage_h_log = canon_h.max(84.0);

    let stage_h = (host_stage_h_log * (GUEST_BASE_DIST / host_dist))
        .round()
        .clamp(84.0, 920.0);
    let stage_w = (stage_h * (crate::BASE_WIDTH / crate::BASE_HEIGHT))
        .round()
        .clamp(80.0, 880.0);
    let top_pad = if mode == "stack" || mode == "stack-host-top" {
        GUEST_TOP_PAD_STACK
    } else {
        GUEST_TOP_PAD_BESIDE
    };
    (stage_w, stage_h + top_pad, top_pad)
}

/// Computes comfortable `beside` dock position with automatic vertical side-edge fallback
/// so when the host cat is pinned near a monitor side edge, the guest cat sits cleanly ABOVE it
/// along the same edge instead of getting clipped off-screen!
fn compute_beside_pos(
    pet_rect: (i32, i32, i32, i32),
    work_area: (i32, i32, i32, i32),
    guest_size: (i32, i32),
    top_pad_phys: i32,
    sf: f64,
) -> (i32, i32, &'static str) {
    let (px, py, pw, ph) = pet_rect;
    let (wx, wy, ww, wh) = work_area;
    let (gw, gh) = guest_size;

    let pad = (6.0 * sf).round() as i32;
    let gap = (-(f64::from(gw) * 0.10)).round() as i32;
    let min_x = wx + pad;
    let max_x = (wx + ww - gw - pad).max(min_x);
    let min_y = wy + pad;
    let max_y = (wy + wh - gh - pad).max(min_y);

    let space_right = (wx + ww - pad) - (px + pw + gap);
    let space_left = (px - gap) - min_x;
    let right_x = (px + pw + gap).clamp(min_x, max_x);
    let left_x = (px - gw - gap).clamp(min_x, max_x);
    // Bottom-align desk baselines (guest window has top_pad_phys above its cat stage)
    let ay = (py + ph - gh).clamp(min_y, max_y);

    // Prefer right side naturally unless host cat is tucked near right screen edge
    let host_near_right = space_right < (gw as f64 * 0.72) as i32;
    let host_near_left = space_left < (gw as f64 * 0.72) as i32;

    if !host_near_right {
        return (right_x, ay, "right");
    }
    if !host_near_left {
        return (left_x, ay, "left");
    }

    // Both sides tight (e.g. narrow monitor or pinned corner) -> stack vertically above host cat!
    let above_x = (px + (pw - gw) / 2).clamp(min_x, max_x);
    let above_y = (py - gh + top_pad_phys + (ph as f64 * 0.16).round() as i32).clamp(min_y, max_y);
    (above_x, above_y, "above")
}

/// Computes bidirectional straight upright Chin-Rest (`stack` / `stack-host-top`),
/// and automatically switches to tight stacked screen-edge peeking (`stack-edge-left` / `stack-edge-right`)
/// ONLY when the host cat is genuinely peeking on the left or right monitor edge!
fn compute_stack_pos(
    pet_rect: (i32, i32, i32, i32),
    work_area: (i32, i32, i32, i32),
    guest_size: (i32, i32),
    top_pad_phys: i32,
    host_on_top: bool,
    host_peek_edge: &str,
) -> (i32, i32, &'static str) {
    let (px, py, pw, ph) = pet_rect;
    let (wx, wy, ww, wh) = work_area;
    let (gw, gh) = guest_size;
    let stage_h_phys = (gh - top_pad_phys).max(1);
    let edge_gap = (f64::from(stage_h_phys) * 0.48).round() as i32;
    // Exact 1:1 match to `visit-demo.html` (STACK_UPRIGHT_GAP = 68 on 230/242 stage -> 0.300 * stage_h):
    // guest chin & white paws rest snugly right on top of host's head crown between its ears, with
    // host's ears poking up cleanly below guest's paws and guest's full face/eyes 100% visible above!
    // Center-aligned vertically with `ph` so 65%, 98%, and 108% layouts match pixel-for-pixel.
    let base_aligned_gy = py + (ph - stage_h_phys) / 2 - top_pad_phys;
    let chin_offset = (f64::from(stage_h_phys) * 0.30).round() as i32;

    // Allow the guest window's invisible transparent top padding + sky above ears (~22% of stage_h)
    // to extend above `wy`, so stacking near the top of the monitor NEVER crushes the guest cat
    // down behind the host cat's head/face!
    let top_sky_phys = top_pad_phys + (f64::from(stage_h_phys) * 0.22).round() as i32;
    let min_gy = wy - top_sky_phys;
    let max_gy = (wy + wh - gh + (f64::from(stage_h_phys) * 0.08).round() as i32).max(min_gy);

    if host_peek_edge == "left" || host_peek_edge == "right" {
        let near_left = host_peek_edge == "left";
        // Anchor directly to `main`'s actual snapped monitor edge (`px` / `px + pw`) and strictly
        // clamp inside the monitor bezel so `visit-guest` can NEVER overhang off-screen!
        let gx = if near_left {
            px.max(wx)
        } else {
            (px + pw - gw).min(wx + ww - gw).max(wx)
        };
        let gy = if host_on_top {
            let below = base_aligned_gy + edge_gap;
            if below <= max_gy {
                below
            } else {
                (base_aligned_gy - edge_gap).clamp(min_gy, max_gy)
            }
        } else {
            let above = base_aligned_gy - edge_gap;
            // If host is peeking near the very top edge, flip guest cleanly BELOW host instead
            // of clamping its face down behind host's head!
            if above >= min_gy {
                above
            } else if base_aligned_gy + edge_gap <= max_gy {
                base_aligned_gy + edge_gap
            } else {
                above.clamp(min_gy, max_gy)
            }
        };
        return (gx, gy, if near_left { "stack-edge-left" } else { "stack-edge-right" });
    }

    // Allow transparent horizontal side air (~34% of guest width + half width delta, matching/exceeding
    // host's 28% drag clearance) past monitor edges so stacked cats ALWAYS stay dead-center horizontally
    // even when the host cat is parked near the left or right screen bezel!
    let extra_w_half = ((pw - gw).abs() + 1) / 2;
    let side_air = (f64::from(gw) * 0.34).round() as i32 + extra_w_half;
    let min_gx = wx - side_air;
    let max_gx = (wx + ww - gw + side_air).max(min_gx);
    let gx = (px + (pw - gw) / 2).clamp(min_gx, max_gx);
    let gy = if host_on_top {
        (base_aligned_gy + chin_offset).clamp(min_gy, max_gy)
    } else {
        (base_aligned_gy - chin_offset).clamp(min_gy, max_gy)
    };
    (gx, gy, if host_on_top { "stack-host-top" } else { "stack" })
}

/// Computes snug shoulder-to-shoulder `co-type` position right beside the host cat so both cats
/// share the host's single visible 3D keyboard (zero cushion, guest taps its side of the keyboard!).
fn compute_cotype_pos(
    pet_rect: (i32, i32, i32, i32),
    work_area: (i32, i32, i32, i32),
    guest_size: (i32, i32),
    top_pad_phys: i32,
    prefer_left: bool,
) -> (i32, i32, &'static str) {
    let (px, py, pw, ph) = pet_rect;
    let (wx, wy, ww, wh) = work_area;
    let (gw, gh) = guest_size;
    let stage_h_phys = (gh - top_pad_phys).max(1);
    let side_air = (f64::from(gw) * 0.16).round() as i32;
    let min_x = wx - side_air;
    let max_x = (wx + ww - gw + side_air).max(min_x);
    let top_sky = top_pad_phys + (f64::from(stage_h_phys) * 0.12).round() as i32;
    let min_y = wy - top_sky;
    let max_y = (wy + wh - gh + (f64::from(stage_h_phys) * 0.08).round() as i32).max(min_y);

    // Snug shoulder-to-shoulder offset paired with host cat scooting -0.34 toward the mouse:
    // +0.30 * gw centers guest right over the right half of host's visible keyboard (dx_kb = 0.894 world units)!
    let center_x = px + (pw - gw) / 2;
    let offset_x = (f64::from(gw) * 0.30).round() as i32;
    let right_x = center_x + offset_x;
    let left_x = center_x - offset_x;
    let ay = (py + (ph - stage_h_phys) / 2 - top_pad_phys).clamp(min_y, max_y);

    let fits_right = right_x <= max_x;
    let fits_left = left_x >= min_x;
    if prefer_left && fits_left {
        return (left_x.clamp(min_x, max_x), ay, "left");
    }
    if fits_right {
        return (right_x.clamp(min_x, max_x), ay, "right");
    }
    (left_x.clamp(min_x, max_x), ay, "left")
}

fn current_guest_geometry(
    app: &AppHandle,
    mode: &str,
    override_scale: Option<f64>,
) -> Option<(i32, i32, &'static str, f64, f64, f64, (i32, i32, i32, i32), (i32, i32, i32, i32))> {
    let (raw_pet_rect, work_area, sf) = crate::current_pet_rect_and_monitor(app)?;
    let host_peek = app
        .state::<AppState>()
        .peek_edge
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "none".to_string());
    let pet_rect = canonicalize_pet_rect_for_app(app, raw_pet_rect, sf, override_scale, &host_peek);
    let (lw, lh, top_pad_log) = guest_logical_size(app, pet_rect.3, sf, mode, override_scale);
    let gw = (lw * sf).round() as i32;
    let gh = (lh * sf).round() as i32;
    let top_pad_phys = (top_pad_log * sf).round() as i32;

    if mode == "stack" || mode == "stack-host-top" {
        let (sx, sy, side) = compute_stack_pos(
            pet_rect,
            work_area,
            (gw, gh),
            top_pad_phys,
            mode == "stack-host-top",
            &host_peek,
        );
        Some((sx, sy, side, lw, lh, sf, pet_rect, work_area))
    } else if mode == "co-type" {
        let prefer_left = COTYPE_PREFER_LEFT.load(Ordering::Acquire);
        let (cx, cy, side) = compute_cotype_pos(pet_rect, work_area, (gw, gh), top_pad_phys, prefer_left);
        Some((cx, cy, side, lw, lh, sf, pet_rect, work_area))
    } else {
        let (bx, by, side) = compute_beside_pos(pet_rect, work_area, (gw, gh), top_pad_phys, sf);
        Some((bx, by, side, lw, lh, sf, pet_rect, work_area))
    }
}

/// Enforces clean front/back window Z-order between `main` and `visit-guest`:
/// - Whenever `MAIN_PRIORITY_ON_TOP` is true (e.g., `main` is showing `#visit-knock-card` or a
///   pop-up picker), ALWAYS places `visit-guest` IMMEDIATELY BEHIND `main` regardless of mode so
///   `visit-guest` can never steal mouse clicks from `main`'s invite buttons!
/// - In `"stack"` (guest perched on host's head), places `visit-guest` IMMEDIATELY BEHIND `main`
///   so host's face/eyes stay 100% unobstructed in front while guest's body hides behind host's back.
/// - In `"stack-host-top"`, places `main` immediately behind `visit-guest`.
/// - When dragging or unstacked (`"free"` / `"beside"` / `"co-type"`), ensures `visit-guest` sits cleanly on top.
pub(crate) fn apply_stack_z_order(app: &AppHandle, mode: &str) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetWindowPos, HWND_TOP, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        };
        let Some(guest_win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
            return;
        };
        let Ok(guest_raw) = guest_win.hwnd() else {
            return;
        };
        let guest_hwnd = guest_raw.0 as HWND;
        let Some(main_win) = app.get_webview_window("main") else {
            return;
        };
        let Ok(main_raw) = main_win.hwnd() else {
            return;
        };
        let main_hwnd = main_raw.0 as HWND;
        let main_priority = MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire);

        unsafe {
            if main_priority || mode == "stack" {
                // Place guest window immediately behind main window (stays TOPMOST if main is TOPMOST!)
                let _ = SetWindowPos(
                    guest_hwnd,
                    main_hwnd,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            } else if mode == "stack-host-top" {
                let _ = SetWindowPos(
                    main_hwnd,
                    guest_hwnd,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            } else {
                let on_top = app
                    .state::<AppState>()
                    .settings
                    .lock()
                    .map(|s| s.always_on_top)
                    .unwrap_or(true);
                let z_after = if on_top { HWND_TOPMOST } else { HWND_TOP };
                let _ = SetWindowPos(
                    guest_hwnd,
                    z_after,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                );
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let Some(guest_win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
            return;
        };
        let Some(main_win) = app.get_webview_window("main") else {
            return;
        };
        let main_priority = MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire);
        if main_priority || mode == "stack" {
            crate::macos_window::order_window_relative(&guest_win, &main_win, false);
        } else {
            crate::macos_window::order_window_relative(&guest_win, &main_win, true);
        }
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        let _ = (app, mode);
    }
}

/// Fast-path continuous Z-order verifier for `"stack"`, `"stack-host-top"`, and `MAIN_PRIORITY_ON_TOP`.
/// Clicking or interacting with `visit-guest` on Windows can promote it above `main` in the
/// topmost band (causing the guest cat's belly to cover the host cat's face, or blocking `#visit-knock-card`).
/// This checks `GetWindow(..., GW_HWNDNEXT)` in ~1µs and immediately restores strict behind/front order
/// whenever Windows DWM drifts it.
pub(crate) fn enforce_stack_z_order_if_needed(app: &AppHandle) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindow, GW_HWNDNEXT};

        if HOST_DRAG_FOLLOWING.load(Ordering::Relaxed)
            || VISIT_GUEST_DRAG_ACTIVE.load(Ordering::Relaxed)
        {
            return;
        }
        let state = app.state::<AppState>();
        if !state.visit_guest_open.load(Ordering::Relaxed) {
            return;
        }
        let main_priority = MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire);
        let mode = state
            .visit_guest_dock_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        if !main_priority && mode != "stack" && mode != "stack-host-top" {
            return;
        }
        let Some(guest_win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
            return;
        };
        let Some(main_win) = app.get_webview_window("main") else {
            return;
        };
        let (Ok(guest_raw), Ok(main_raw)) = (guest_win.hwnd(), main_win.hwnd()) else {
            return;
        };
        let guest_hwnd = guest_raw.0 as HWND;
        let main_hwnd = main_raw.0 as HWND;

        let drifted = unsafe {
            // Walk GW_HWNDNEXT from the window that MUST be behind toward the back; if we find
            // the window that MUST be in front, the Z-order has inverted (immune to invisible
            // IME/system windows sitting between them).
            let (must_be_behind, must_be_in_front) = if main_priority || mode == "stack" {
                (guest_hwnd, main_hwnd)
            } else {
                (main_hwnd, guest_hwnd)
            };
            let mut cur = GetWindow(must_be_behind, GW_HWNDNEXT);
            let mut inverted = false;
            let mut steps = 0usize;
            while !cur.is_null() && steps < 128 {
                if cur == must_be_in_front {
                    inverted = true;
                    break;
                }
                cur = GetWindow(cur, GW_HWNDNEXT);
                steps += 1;
            }
            inverted
        };
        if drifted {
            apply_stack_z_order(app, &mode);
        }
    }
    #[cfg(target_os = "macos")]
    {
        if HOST_DRAG_FOLLOWING.load(Ordering::Relaxed)
            || VISIT_GUEST_DRAG_ACTIVE.load(Ordering::Relaxed)
        {
            return;
        }
        let state = app.state::<AppState>();
        if !state.visit_guest_open.load(Ordering::Relaxed) {
            return;
        }
        let main_priority = MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire);
        let mode = state
            .visit_guest_dock_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();
        if !main_priority && mode != "stack" && mode != "stack-host-top" {
            return;
        }
        apply_stack_z_order(app, &mode);
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        let _ = app;
    }
}

#[tauri::command]
pub fn enforce_visit_guest_stack_z_order(app: AppHandle) {
    enforce_stack_z_order_if_needed(&app);
}

#[tauri::command]
pub fn set_visit_main_priority_on_top(app: AppHandle, priority: bool) {
    let prev = MAIN_PRIORITY_ON_TOP.swap(priority, Ordering::AcqRel);
    let state = app.state::<AppState>();
    if !state.visit_guest_open.load(Ordering::Acquire) {
        return;
    }
    let mode = state
        .visit_guest_dock_mode
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "beside".to_string());
    if priority || prev != priority {
        apply_stack_z_order(&app, &mode);
    }
}

#[tauri::command]
pub fn get_visit_guest_near_main(app: AppHandle) -> bool {
    let state = app.state::<AppState>();
    if !state.visit_guest_open.load(Ordering::Acquire) {
        return true;
    }
    let mode = state
        .visit_guest_dock_mode
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "beside".to_string());
    compute_guest_near_main_for_app(&app, &mode, None)
}

#[tauri::command]
pub fn sync_visit_guest_dock(app: AppHandle) -> Option<VisitGuestDockInfo> {
    sync_if_docked(&app, None)
}

fn apply_programmatic_position(win: &tauri::WebviewWindow, x: i32, y: i32) {
    GLIDE_GEN.fetch_add(1, Ordering::AcqRel);
    PROGRAMMATIC_MOVE.store(true, Ordering::Release);
    let _ = win.set_position(PhysicalPosition::new(x, y));
    PROGRAMMATIC_MOVE.store(false, Ordering::Release);
}

/// Smooth 180ms `easeOutCubic` magnetic glide matching `visit-demo.html`'s silky snap feel!
/// Instantly cancels via `GLIDE_GEN` if either cat is grabbed or another move begins.
fn glide_programmatic_position(app: &AppHandle, target_x: i32, target_y: i32, mode: &str, duration_ms: u64) {
    let gen = GLIDE_GEN.fetch_add(1, Ordering::AcqRel) + 1;
    let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
        return;
    };
    let Some((start_x, start_y)) = guest_window_pos(&win) else {
        apply_programmatic_position(&win, target_x, target_y);
        apply_stack_z_order(app, mode);
        return;
    };
    let dx = target_x - start_x;
    let dy = target_y - start_y;
    if dx.abs() <= 3 && dy.abs() <= 3 || duration_ms < 20 {
        PROGRAMMATIC_MOVE.store(true, Ordering::Release);
        let _ = win.set_position(PhysicalPosition::new(target_x, target_y));
        PROGRAMMATIC_MOVE.store(false, Ordering::Release);
        apply_stack_z_order(app, mode);
        return;
    }

    // Tuck guest behind host right away when gliding into `stack` so it slides cleanly behind host's ears!
    apply_stack_z_order(app, mode);

    let app_c = app.clone();
    let mode_owned = mode.to_string();
    std::thread::spawn(move || {
        #[cfg(windows)]
        let hwnd_raw: Option<isize> = app_c
            .get_webview_window(VISIT_GUEST_WINDOW_LABEL)
            .and_then(|w| w.hwnd().ok().map(|h| h.0 as isize));

        let t0 = Instant::now();
        let dur = Duration::from_millis(duration_ms);
        let mut last_x = start_x;
        let mut last_y = start_y;

        loop {
            if GLIDE_GEN.load(Ordering::Acquire) != gen
                || HOST_DRAG_FOLLOWING.load(Ordering::Acquire)
                || VISIT_GUEST_DRAG_ACTIVE.load(Ordering::Acquire)
            {
                return;
            }
            let elapsed = t0.elapsed();
            let u = (elapsed.as_secs_f64() / dur.as_secs_f64()).clamp(0.0, 1.0);
            let ease = 1.0 - (1.0 - u).powi(3);
            let cx = start_x + (f64::from(dx) * ease).round() as i32;
            let cy = start_y + (f64::from(dy) * ease).round() as i32;

            if cx != last_x || cy != last_y || u >= 1.0 {
                let fx = if u >= 1.0 { target_x } else { cx };
                let fy = if u >= 1.0 { target_y } else { cy };
                PROGRAMMATIC_MOVE.store(true, Ordering::Release);
                #[cfg(windows)]
                if let Some(raw) = hwnd_raw {
                    use windows_sys::Win32::Foundation::HWND;
                    use windows_sys::Win32::UI::WindowsAndMessaging::{
                        SetWindowPos, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
                    };
                    let moved = unsafe {
                        SetWindowPos(
                            raw as HWND,
                            std::ptr::null_mut(),
                            fx,
                            fy,
                            0,
                            0,
                            SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                        ) != 0
                    };
                    if !moved {
                        if let Some(w) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                            let _ = w.set_position(PhysicalPosition::new(fx, fy));
                        }
                    }
                } else if let Some(w) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                    let _ = w.set_position(PhysicalPosition::new(fx, fy));
                }
                #[cfg(not(windows))]
                if let Some(w) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                    let _ = w.set_position(PhysicalPosition::new(fx, fy));
                }
                PROGRAMMATIC_MOVE.store(false, Ordering::Release);
                last_x = fx;
                last_y = fy;
            }
            if u >= 1.0 {
                apply_stack_z_order(&app_c, &mode_owned);
                // If main window's bubble headroom settled mid-glide, immediately align to the settled target
                if matches!(
                    mode_owned.as_str(),
                    "stack" | "stack-host-top" | "co-type" | "beside"
                ) {
                    let _ = sync_if_docked_inner(&app_c, None, false);
                }
                return;
            }
            std::thread::sleep(Duration::from_millis(8));
        }
    });
}

/// 120Hz lockstep DWM rigid-body follower for `run_windows_native_drag`:
/// Moves BOTH `main` and docked `visit-guest` (`stack` / `stack-host-top` / `beside`) in the
/// exact same atomic Windows compositor commit (`BeginDeferWindowPos` / `DeferWindowPos` / `EndDeferWindowPos`)
/// with zero `WindowEvent::Moved` re-entry, zero IPC JSON churn, and zero WebGL `resize()` stalls!
#[cfg(windows)]
pub(crate) struct HostDragFollower {
    app: AppHandle,
    guest_hwnd_raw: Option<isize>,
    dx: i32,
    dy: i32,
    stack_behind_main: bool,
    active: bool,
}

#[cfg(windows)]
impl HostDragFollower {
    pub(crate) fn begin(app: &AppHandle, host_start_x: i32, host_start_y: i32) -> Self {
        let state = app.state::<AppState>();
        if !state.visit_guest_open.load(Ordering::Acquire) {
            return Self {
                app: app.clone(),
                guest_hwnd_raw: None,
                dx: 0,
                dy: 0,
                stack_behind_main: false,
                active: false,
            };
        }
        let mode = state
            .visit_guest_dock_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "beside".to_string());
        if mode != "beside" && mode != "co-type" && mode != "stack" && mode != "stack-host-top" {
            return Self {
                app: app.clone(),
                guest_hwnd_raw: None,
                dx: 0,
                dy: 0,
                stack_behind_main: false,
                active: false,
            };
        }
        let Some(guest_win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
            return Self {
                app: app.clone(),
                guest_hwnd_raw: None,
                dx: 0,
                dy: 0,
                stack_behind_main: false,
                active: false,
            };
        };
        let (Ok(mut g_pos), Ok(g_hwnd)) = (guest_win.outer_position(), guest_win.hwnd()) else {
            return Self {
                app: app.clone(),
                guest_hwnd_raw: None,
                dx: 0,
                dy: 0,
                stack_behind_main: false,
                active: false,
            };
        };

        // If host was just pulled out of edge-peek while in `stack` mode (`peek_edge` was just cleared
        // to `"none"` right before HostDragFollower::begin), immediately transition `visit-guest` out of
        // sideways `stack-edge-*` back onto host's upright crown BEFORE locking `(dx, dy)`!
        if mode == "stack" || mode == "stack-host-top" {
            let was_stack_edge = last_emitted_dock_key()
                .lock()
                .map(|k| k.contains("|stack-edge-"))
                .unwrap_or(false);
            let host_peek = state
                .peek_edge
                .lock()
                .map(|g| g.clone())
                .unwrap_or_else(|_| "none".to_string());
            if was_stack_edge && host_peek == "none" {
                if let Some((tx, ty, side, lw, lh, sf, _, _)) =
                    current_guest_geometry(app, &mode, None)
                {
                    apply_guest_window_size(&guest_win, lw, lh, sf);
                    apply_programmatic_position(&guest_win, tx, ty);
                    g_pos = PhysicalPosition::new(tx, ty);
                    let info = build_dock_info(app, &mode, side, tx, ty);
                    record_and_emit_dock(app, &info, true);
                }
            }
        }

        GLIDE_GEN.fetch_add(1, Ordering::AcqRel);
        HOST_DRAG_FOLLOWING.store(true, Ordering::Release);
        Self {
            app: app.clone(),
            guest_hwnd_raw: Some(g_hwnd.0 as isize),
            dx: g_pos.x - host_start_x,
            dy: g_pos.y - host_start_y,
            stack_behind_main: mode == "stack" || MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire),
            active: true,
        }
    }

    pub(crate) fn is_active(&self) -> bool {
        self.active && self.guest_hwnd_raw.is_some()
    }

    /// Moves `main` and docked `visit-guest` together in ONE atomic DWM frame!
    /// Returns `true` if `main` moved successfully.
    pub(crate) fn move_both_windows(
        &self,
        main_hwnd: windows_sys::Win32::Foundation::HWND,
        nx: i32,
        ny: i32,
    ) -> bool {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            BeginDeferWindowPos, DeferWindowPos, EndDeferWindowPos, SetWindowPos,
            SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
        };
        let Some(guest_raw) = self.guest_hwnd_raw else {
            return false;
        };
        let guest_hwnd = guest_raw as HWND;
        let gx = nx + self.dx;
        let gy = ny + self.dy;

        PROGRAMMATIC_MOVE.store(true, Ordering::Release);
        let ok = unsafe {
            let hdwp = BeginDeferWindowPos(2);
            if !hdwp.is_null() {
                let hdwp = DeferWindowPos(
                    hdwp,
                    main_hwnd,
                    std::ptr::null_mut(),
                    nx,
                    ny,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
                if !hdwp.is_null() {
                    let (g_after, g_flags) = if self.stack_behind_main {
                        (main_hwnd, SWP_NOSIZE | SWP_NOACTIVATE)
                    } else {
                        (std::ptr::null_mut(), SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
                    };
                    let hdwp = DeferWindowPos(hdwp, guest_hwnd, g_after, gx, gy, 0, 0, g_flags);
                    if !hdwp.is_null() && EndDeferWindowPos(hdwp) != 0 {
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            } else {
                false
            }
        };

        let final_ok = if ok {
            true
        } else {
            unsafe {
                let r1 = SetWindowPos(
                    main_hwnd,
                    std::ptr::null_mut(),
                    nx,
                    ny,
                    0,
                    0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                );
                let (g_after, g_flags) = if self.stack_behind_main {
                    (main_hwnd, SWP_NOSIZE | SWP_NOACTIVATE)
                } else {
                    (std::ptr::null_mut(), SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)
                };
                let _ = SetWindowPos(guest_hwnd, g_after, gx, gy, 0, 0, g_flags);
                r1 != 0
            }
        };
        PROGRAMMATIC_MOVE.store(false, Ordering::Release);
        final_ok
    }

    pub(crate) fn finish(mut self) {
        if self.active {
            self.active = false;
            HOST_DRAG_FOLLOWING.store(false, Ordering::Release);
            let _ = sync_if_docked(&self.app, None);
            // Schedule a post-drag settle verification pass in case `finalize_peek_edge_for_app` or
            // `bubble_headroom` finishes resizing/collapsing asynchronously right after drag release!
            let app_c = self.app.clone();
            let gen = DEFERRED_SYNC_GEN.fetch_add(1, Ordering::AcqRel) + 1;
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(140));
                if DEFERRED_SYNC_GEN.load(Ordering::Acquire) == gen {
                    let _ = sync_if_docked(&app_c, None);
                }
            });
        }
    }
}

#[cfg(windows)]
impl Drop for HostDragFollower {
    fn drop(&mut self) {
        if self.active {
            self.active = false;
            HOST_DRAG_FOLLOWING.store(false, Ordering::Release);
        }
    }
}

fn build_dock_info(app: &AppHandle, mode: &str, side: &str, x: i32, y: i32) -> VisitGuestDockInfo {
    let state = app.state::<AppState>();
    let near_main = compute_guest_near_main_for_app(app, mode, Some((x, y)));
    VisitGuestDockInfo {
        open: state.visit_guest_open.load(Ordering::Acquire),
        mode: mode.to_string(),
        side: side.to_string(),
        x,
        y,
        near_main,
    }
}

pub fn sync_if_docked(app: &AppHandle, override_scale: Option<f64>) -> Option<VisitGuestDockInfo> {
    sync_if_docked_inner(app, override_scale, false)
}

fn sync_if_docked_inner(
    app: &AppHandle,
    override_scale: Option<f64>,
    allow_non_canonical: bool,
) -> Option<VisitGuestDockInfo> {
    if HOST_DRAG_FOLLOWING.load(Ordering::Acquire) || VISIT_GUEST_DRAG_ACTIVE.load(Ordering::Acquire) {
        return None;
    }
    let state = app.state::<AppState>();
    if !state.visit_guest_open.load(Ordering::Acquire) {
        return None;
    }
    let mode = state
        .visit_guest_dock_mode
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| "beside".to_string());
    let win = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL)?;
    // Guard against asymmetric near-edge horizontal apron races inside bubble_headroom::apply_atomic_frame
    // BEFORE guard.phys commits (symmetric races are canonicalized immediately, and asymmetric races
    // cleanly settle 55ms later once guard.phys updates).
    if override_scale.is_none() && !allow_non_canonical {
        if let Some((raw_pet_rect, _, raw_sf)) = crate::current_pet_rect_and_monitor(app) {
            let (canon_w_log, _) = {
                let (sc, lay) = state
                    .settings
                    .lock()
                    .map(|s| (s.scale.clamp(0.20, 2.00), s.keyboard_layout.clone()))
                    .unwrap_or_else(|_| (1.0, "65".to_string()));
                crate::window_dimensions(&lay, sc)
            };
            let canon_w_phys = (canon_w_log * raw_sf).round() as i32;
            if (raw_pet_rect.2 - canon_w_phys).abs() > 10 {
                let gen = DEFERRED_SYNC_GEN.fetch_add(1, Ordering::AcqRel) + 1;
                let app_c = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(55));
                    if DEFERRED_SYNC_GEN.load(Ordering::Acquire) == gen {
                        let _ = sync_if_docked_inner(&app_c, None, true);
                    }
                });
                return None;
            }
        }
    }

    let (tx, ty, side, lw, lh, sf, _pet_rect, work_area) =
        current_guest_geometry(app, &mode, override_scale)?;

    let guest_sf = win.scale_factor().unwrap_or(sf);
    let needs_resize = match guest_window_size(&win) {
        Some((sw, sh)) => {
            let tw = (lw * guest_sf).round() as i32;
            let th = (lh * guest_sf).round() as i32;
            (sw as i32 - tw).abs() > 2 || (sh as i32 - th).abs() > 2
        }
        None => false,
    };
    if needs_resize {
        apply_guest_window_size(&win, lw, lh, guest_sf);
    }

    // Even in free / edge modes, keep size locked 1:1 with host cat (and keep edge-right flush)
    // AND re-evaluate `near_main` whenever `main` moves so single-pill suppression stays live!
    if mode != "beside" && mode != "co-type" && mode != "stack" && mode != "stack-host-top" {
        let (cur_x, cur_y) = if needs_resize && mode == "edge-right" {
            let gw = (lw * guest_sf).round() as i32;
            let gh = (lh * guest_sf).round() as i32;
            let cur_pos = guest_window_pos(&win);
            let cy = cur_pos.map(|(_, y)| y).unwrap_or(ty);
            let mon_work = cur_pos
                .map(|(x, y)| resolve_guest_monitor_work_area(&win, x + gw / 2, y + gh / 2, work_area))
                .unwrap_or(work_area);
            let fx = (mon_work.0 + mon_work.2 - gw).max(mon_work.0);
            *state.visit_guest_free_pos.lock().unwrap() = Some((fx, cy));
            apply_programmatic_position(&win, fx, cy);
            (fx, cy)
        } else {
            guest_window_pos(&win).unwrap_or((tx, ty))
        };
        if MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire) {
            apply_stack_z_order(app, &mode);
        }
        let cur_side = match mode.as_str() {
            "edge-left" => "edge-left",
            "edge-right" => "edge-right",
            _ => "free",
        };
        let info = build_dock_info(app, &mode, cur_side, cur_x, cur_y);
        record_and_emit_dock(app, &info, false);
        return None;
    }

    let needs_move = match guest_window_pos(&win) {
        Some((cx, cy)) => (cx - tx).abs() > 1 || (cy - ty).abs() > 1,
        None => true,
    };
    if needs_move {
        apply_programmatic_position(&win, tx, ty);
    }
    if mode == "stack" || mode == "stack-host-top" || MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire) {
        apply_stack_z_order(app, &mode);
    }

    let info = build_dock_info(app, &mode, side, tx, ty);
    // Only emit to JS when mode/side/near_main actually changes (never spam resize on pure position moves!)
    record_and_emit_dock(app, &info, false);
    Some(info)
}

pub fn sync_visibility(app: &AppHandle, visible: bool) {
    let state = app.state::<AppState>();
    if !state.visit_guest_open.load(Ordering::Acquire) {
        return;
    }
    if let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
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
            GUEST_INTERACTIVE_UI_ACTIVE.store(false, Ordering::Release);
            GUEST_CHAT_FOCUSED.store(false, Ordering::Release);
            set_guest_click_through(&win, false, true);
            let _ = win.hide();
        }
    }
}

pub fn sync_always_on_top(
    app: &AppHandle,
    on_top: bool,
    #[allow(unused_variables)] yield_on_fullscreen: bool,
) {
    if let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
        #[cfg(target_os = "macos")]
        {
            crate::macos_window::configure_fullscreen(&win, on_top, yield_on_fullscreen);
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = win.set_always_on_top(on_top);
        }
        let mode = app
            .state::<AppState>()
            .visit_guest_dock_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "beside".to_string());
        if mode == "stack" || mode == "stack-host-top" || MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire) {
            apply_stack_z_order(app, &mode);
        }
    }
}

pub fn destroy_for_shutdown(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
        let _ = win.destroy();
    }
    if let Some(win) = app.get_webview_window(VISIT_COOP_WINDOW_LABEL) {
        let _ = win.destroy();
    }
}

#[tauri::command]
pub async fn open_visit_guest_window(
    app: AppHandle,
    initial_mode: Option<String>,
) -> Result<VisitGuestDockInfo, String> {
    struct ResetFlag(Arc<AtomicBool>);
    impl Drop for ResetFlag {
        fn drop(&mut self) {
            self.0.store(false, Ordering::Release);
        }
    }

    let state = app.state::<AppState>();
    let mode = if let Some(ref m) = initial_mode {
        let norm = normalize_mode(m).to_string();
        *state.visit_guest_dock_mode.lock().unwrap() = norm.clone();
        norm
    } else {
        state
            .visit_guest_dock_mode
            .lock()
            .map(|g| g.clone())
            .unwrap_or_else(|_| "beside".to_string())
    };

    let Some((bx, by, side, lw, lh, sf, _, _)) = current_guest_geometry(&app, &mode, None) else {
        return Err("visit-guest geometry unavailable (main window not ready)".into());
    };

    let (on_top, yield_fs) = state
        .settings
        .lock()
        .map(|s| (s.always_on_top, s.yield_on_fullscreen))
        .unwrap_or((true, false));

    let guest_win = if let Some(existing) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
        existing
    } else {
        let creating = state.visit_guest_creating.clone();
        if creating
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Ok(build_dock_info(&app, &mode, side, bx, by));
        }
        let _guard = ResetFlag(creating);

        if let Some(existing) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
            existing
        } else {
            #[cfg(windows)]
            let use_transparent = !crate::win_needs_win7_ulw();
            #[cfg(not(windows))]
            let use_transparent = true;

            let created = tauri::WebviewWindowBuilder::new(
                &app,
                VISIT_GUEST_WINDOW_LABEL,
                tauri::WebviewUrl::App("visit-guest.html".into()),
            )
            .title("KuroCat Friend")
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
            .map_err(|err| err.to_string())?;

            #[cfg(windows)]
            {
                let _ = created.set_focusable(false);
                crate::win_apply_webview_low_memory(&created);
            }
            #[cfg(target_os = "macos")]
            {
                let _ = created.set_focusable(false);
                crate::macos_window::apply_webview_low_memory(&created);
                crate::macos_window::configure_fullscreen(&created, on_top, yield_fs);
            }
            #[cfg(target_os = "linux")]
            {
                crate::linux_webview::configure_floating_window(&created);
                let _ = crate::linux_webview::configure_transparent_webview(
                    &created,
                    linux_guest_drag_flag().clone(),
                );
                crate::linux_webview::apply_low_memory(&created);
            }

            let app_ev = app.clone();
            created.on_window_event(move |event| match event {
                tauri::WindowEvent::Moved(pos) => {
                    if !PROGRAMMATIC_MOVE.load(Ordering::Acquire) {
                        let st = app_ev.state::<AppState>();
                        let cur_mode = st
                            .visit_guest_dock_mode
                            .lock()
                            .map(|g| g.clone())
                            .unwrap_or_default();
                        if cur_mode == "free" || cur_mode == "edge-left" || cur_mode == "edge-right" {
                            *st.visit_guest_free_pos.lock().unwrap() = Some((pos.x, pos.y));
                            let cur_side = match cur_mode.as_str() {
                                "edge-left" => "edge-left",
                                "edge-right" => "edge-right",
                                _ => "free",
                            };
                            let info = build_dock_info(&app_ev, &cur_mode, cur_side, pos.x, pos.y);
                            record_and_emit_dock(&app_ev, &info, false);
                        }
                    }
                }
                tauri::WindowEvent::Focused(_) => {
                    enforce_stack_z_order_if_needed(&app_ev);
                }
                tauri::WindowEvent::Destroyed => {
                    let st = app_ev.state::<AppState>();
                    st.visit_guest_open.store(false, Ordering::Release);
                }
                _ => {}
            });

            created
        }
    };

    state.visit_guest_open.store(true, Ordering::Release);
    GUEST_INTERACTIVE_UI_ACTIVE.store(false, Ordering::Release);
    GUEST_CHAT_FOCUSED.store(false, Ordering::Release);
    set_guest_click_through(&guest_win, false, true);
    ensure_guest_ui_listener(&app);
    #[cfg(any(windows, target_os = "macos"))]
    ensure_guest_cursor_monitor(&app);

    let (target_x, target_y, out_side) = if mode == "beside" || mode == "co-type" || mode == "stack" || mode == "stack-host-top" {
        (bx, by, side)
    } else if let Some((fx, fy)) = *state.visit_guest_free_pos.lock().unwrap() {
        let s = match mode.as_str() {
            "edge-left" => "edge-left",
            "edge-right" => "edge-right",
            _ => "free",
        };
        (fx, fy, s)
    } else {
        *state.visit_guest_dock_mode.lock().unwrap() = "beside".to_string();
        (bx, by, side)
    };

    apply_guest_window_size(&guest_win, lw, lh, sf);
    apply_programmatic_position(&guest_win, target_x, target_y);
    sync_always_on_top(&app, on_top, yield_fs);

    let should_show = !state.paused_guard.load(Ordering::Acquire)
        && !state
            .settings
            .lock()
            .map(|s| crate::should_hide_desktop_pet(&s))
            .unwrap_or(false);
    if should_show {
        let _ = guest_win.show();
        if mode == "stack" || mode == "stack-host-top" || MAIN_PRIORITY_ON_TOP.load(Ordering::Acquire) {
            apply_stack_z_order(&app, &mode);
        }
    }

    let info = build_dock_info(&app, &mode, out_side, target_x, target_y);
    record_and_emit_dock(&app, &info, true);
    Ok(info)
}

#[tauri::command]
pub fn close_visit_guest_window(app: AppHandle) {
    GLIDE_GEN.fetch_add(1, Ordering::AcqRel);
    let state = app.state::<AppState>();
    state.visit_guest_open.store(false, Ordering::Release);
    GUEST_INTERACTIVE_UI_ACTIVE.store(false, Ordering::Release);
    GUEST_CHAT_FOCUSED.store(false, Ordering::Release);
    if let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
        set_guest_click_through(&win, false, true);
        let _ = win.hide();
    } else {
        GUEST_CLICK_THROUGH_ACTIVE.store(false, Ordering::Release);
    }
    let info = VisitGuestDockInfo {
        open: false,
        mode: "beside".to_string(),
        side: "right".to_string(),
        x: 0,
        y: 0,
        near_main: true,
    };
    record_and_emit_dock(&app, &info, true);
}

#[tauri::command]
pub fn set_visit_guest_dock_mode(app: AppHandle, mode: String) -> Option<VisitGuestDockInfo> {
    let norm = normalize_mode(&mode);
    let state = app.state::<AppState>();
    *state.visit_guest_dock_mode.lock().unwrap() = norm.to_string();
    let win = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL)?;
    let (tx, ty, side, lw, lh, sf, _, work_area) = current_guest_geometry(&app, norm, None)?;
    apply_guest_window_size(&win, lw, lh, sf);

    let (final_x, final_y, final_side) = match norm {
        "beside" | "co-type" | "stack" | "stack-host-top" => {
            *state.visit_guest_free_pos.lock().unwrap() = None;
            glide_programmatic_position(&app, tx, ty, norm, 180);
            (tx, ty, side)
        }
        "edge-left" => {
            let cur = guest_window_pos(&win);
            let sz = guest_window_size(&win);
            let gw = sz.map(|(w, _)| w as i32).unwrap_or_else(|| (lw * sf).round() as i32);
            let gh = sz.map(|(_, h)| h as i32).unwrap_or_else(|| (lh * sf).round() as i32);
            let mon_work = cur
                .map(|(x, y)| resolve_guest_monitor_work_area(&win, x + gw / 2, y + gh / 2, work_area))
                .unwrap_or(work_area);
            let top_pad_phys = (GUEST_TOP_PAD_BESIDE * sf).round() as i32;
            let min_y = mon_work.1 - top_pad_phys;
            let max_y = (mon_work.1 + mon_work.3 - gh).max(mon_work.1).max(min_y);
            let fy = cur.map(|(_, y)| y).unwrap_or(ty).clamp(min_y, max_y);
            let fx = mon_work.0;
            *state.visit_guest_free_pos.lock().unwrap() = Some((fx, fy));
            glide_programmatic_position(&app, fx, fy, "edge-left", 160);
            (fx, fy, "edge-left")
        }
        "edge-right" => {
            let cur = guest_window_pos(&win);
            let sz = guest_window_size(&win);
            let gw = sz.map(|(w, _)| w as i32).unwrap_or_else(|| (lw * sf).round() as i32);
            let gh = sz.map(|(_, h)| h as i32).unwrap_or_else(|| (lh * sf).round() as i32);
            let mon_work = cur
                .map(|(x, y)| resolve_guest_monitor_work_area(&win, x + gw / 2, y + gh / 2, work_area))
                .unwrap_or(work_area);
            let top_pad_phys = (GUEST_TOP_PAD_BESIDE * sf).round() as i32;
            let min_y = mon_work.1 - top_pad_phys;
            let max_y = (mon_work.1 + mon_work.3 - gh).max(mon_work.1).max(min_y);
            let fy = cur.map(|(_, y)| y).unwrap_or(ty).clamp(min_y, max_y);
            let fx = (mon_work.0 + mon_work.2 - gw).max(mon_work.0);
            *state.visit_guest_free_pos.lock().unwrap() = Some((fx, fy));
            glide_programmatic_position(&app, fx, fy, "edge-right", 160);
            (fx, fy, "edge-right")
        }
        _ => {
            let cur = guest_window_pos(&win).unwrap_or((tx, ty));
            *state.visit_guest_free_pos.lock().unwrap() = Some(cur);
            apply_stack_z_order(&app, "free");
            (cur.0, cur.1, "free")
        }
    };

    let info = build_dock_info(&app, norm, final_side, final_x, final_y);
    record_and_emit_dock(&app, &info, true);
    Some(info)
}

struct GuestDragGuard;
impl Drop for GuestDragGuard {
    fn drop(&mut self) {
        VISIT_GUEST_DRAG_ACTIVE.store(false, Ordering::Release);
        #[cfg(target_os = "linux")]
        linux_guest_drag_flag().store(false, Ordering::Release);
    }
}

#[cfg(windows)]
fn run_windows_guest_native_drag(app: AppHandle) -> Result<Option<VisitGuestDockInfo>, String> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetCursorPos, GetSystemMetrics, SetWindowPos, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SWP_NOACTIVATE, SWP_NOSIZE, SWP_NOZORDER,
    };

    if VISIT_GUEST_DRAG_ACTIVE
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Ok(None);
    }
    let _drag_guard = GuestDragGuard;
    GLIDE_GEN.fetch_add(1, Ordering::AcqRel);

    let state = app.state::<AppState>();
    let was_stack = state
        .visit_guest_dock_mode
        .lock()
        .map(|g| *g == "stack" || *g == "stack-host-top")
        .unwrap_or(false);
    *state.visit_guest_dock_mode.lock().unwrap() = "free".to_string();

    let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
        return Err("visit-guest window not open".into());
    };
    set_guest_click_through(&win, false, true);
    let sf = win.scale_factor().unwrap_or(1.0);

    // Immediately bring guest cat cleanly above host cat while picked up in mid-air!
    apply_stack_z_order(&app, "free");

    let mut start_pos = win
        .outer_position()
        .map_err(|e| e.to_string())?;
    let mut start_sz = win
        .outer_size()
        .map_err(|e| e.to_string())?;
    let beside_geom = current_guest_geometry(&app, "beside", None);

    if was_stack {
        // Restore full beside size cleanly while shifting Y up by the 12px top-pad delta so the cat stays glued to the cursor!
        if let Some((_, _, _, lw, lh, geom_sf, _, _)) = beside_geom {
            let pad_delta = ((GUEST_TOP_PAD_BESIDE - GUEST_TOP_PAD_STACK) * geom_sf).round() as i32;
            let adjusted_y = start_pos.y - pad_delta;
            apply_guest_window_size(&win, lw, lh, geom_sf);
            apply_programmatic_position(&win, start_pos.x, adjusted_y);
            start_pos.y = adjusted_y;
            start_sz.width = (lw * geom_sf).round().max(1.0) as u32;
            start_sz.height = (lh * geom_sf).round().max(1.0) as u32;
        }
    }

    let hwnd_raw: isize = win.hwnd().map_err(|e| e.to_string())?.0 as isize;
    let hwnd = hwnd_raw as windows_sys::Win32::Foundation::HWND;

    let mut start_pt = POINT { x: 0, y: 0 };
    if unsafe { GetCursorPos(&mut start_pt) } == 0 {
        let _ = win.emit("kuro-visit-guest-drag", VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" });
        drop(_drag_guard);
        return Ok(visit_guest_finish_drag(app));
    }

    let async_initial = crate::input_hook::win_async_primary_button_down();
    let hook_initial = crate::input_hook::win_hook_left_button_down();
    if !async_initial && !hook_initial {
        let _ = win.emit("kuro-visit-guest-drag", VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" });
        drop(_drag_guard);
        return Ok(visit_guest_finish_drag(app));
    }

    let offset_x = start_pt.x - start_pos.x;
    let offset_y = start_pt.y - start_pos.y;
    let win_w = start_sz.width as i32;
    let win_h = start_sz.height as i32;
    let geom_sf = beside_geom.map(|g| g.5).unwrap_or(sf);
    let top_pad_phys = (GUEST_TOP_PAD_BESIDE * geom_sf).round() as i32;
    let stage_h_phys = (win_h - top_pad_phys).max(1);
    let top_sky_phys = top_pad_phys + (f64::from(stage_h_phys) * 0.14).round() as i32;
    let side_air = (f64::from(win_w) * 0.16).round() as i32;

    let monitors_info: Vec<((i32, i32, i32, i32), (i32, i32, i32, i32))> = win
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| {
            let p = m.position();
            let s = m.size();
            (
                (p.x, p.y, s.width as i32, s.height as i32),
                monitor_work_area(&m),
            )
        })
        .collect();

    let compute_preview = |cx: i32, cy: i32| -> &'static str {
        let Some((ideal_x, ideal_y, _, _, _, g_sf, pet_rect, fallback_work)) = beside_geom else {
            return "";
        };
        let center_x = cx + win_w / 2;
        let center_y = cy + win_h / 2;
        let mon_work = monitors_info
            .iter()
            .find(|((mx, my, mw, mh), _)| {
                center_x >= *mx && center_x < *mx + *mw && center_y >= *my && center_y < *my + *mh
            })
            .map(|(_, wa)| *wa)
            .unwrap_or(fallback_work);
        let intent = classify_guest_drop_zone(
            cx,
            cy,
            win_w,
            win_h,
            top_pad_phys,
            g_sf,
            pet_rect,
            mon_work,
            (ideal_x, ideal_y),
        );
        intent_preview_tag(intent)
    };

    let mut last_preview = compute_preview(start_pos.x, start_pos.y);

    // Immediately notify guest window to drop chin-rest, hide cushion/prop, and engage scruff dangle + live drop preview!
    let _ = win.emit(
        "kuro-visit-guest-drag",
        VisitGuestDragPayload { active: true, vx: 0.0, vy: 0.0, preview: last_preview },
    );

    let paused_guard = state.paused_guard.clone();
    let mut last_x = start_pos.x;
    let mut last_y = start_pos.y;
    let mut prev_vel_x = start_pt.x;
    let mut prev_vel_y = start_pt.y;
    let mut last_vel_emit = Instant::now();
    let mut use_async_only = async_initial;

    loop {
        if paused_guard.load(Ordering::Relaxed) {
            break;
        }
        let async_down = crate::input_hook::win_async_primary_button_down();
        if async_down {
            use_async_only = true;
        }
        let btn_down = if use_async_only {
            async_down
        } else {
            async_down || crate::input_hook::win_hook_left_button_down()
        };
        if !btn_down {
            break;
        }

        let mut pt = POINT { x: 0, y: 0 };
        if unsafe { GetCursorPos(&mut pt) } != 0 {
            let (v_left, v_top, v_w, v_h) = unsafe {
                (
                    GetSystemMetrics(SM_XVIRTUALSCREEN),
                    GetSystemMetrics(SM_YVIRTUALSCREEN),
                    GetSystemMetrics(SM_CXVIRTUALSCREEN),
                    GetSystemMetrics(SM_CYVIRTUALSCREEN),
                )
            };
            let min_x = v_left - side_air;
            let max_x = (v_left + v_w - win_w + side_air).max(min_x);
            let min_y = v_top - top_sky_phys;
            let max_y = (v_top + v_h - win_h + (f64::from(stage_h_phys) * 0.10).round() as i32).max(min_y);
            let nx = (pt.x - offset_x).clamp(min_x, max_x);
            let ny = (pt.y - offset_y).clamp(min_y, max_y);

            if nx != last_x || ny != last_y {
                PROGRAMMATIC_MOVE.store(true, Ordering::Release);
                unsafe {
                    let _ = SetWindowPos(
                        hwnd,
                        std::ptr::null_mut(),
                        nx,
                        ny,
                        0,
                        0,
                        SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
                    );
                }
                PROGRAMMATIC_MOVE.store(false, Ordering::Release);
                last_x = nx;
                last_y = ny;
            }

            let cur_preview = compute_preview(last_x, last_y);
            let preview_changed = cur_preview != last_preview;
            if preview_changed {
                last_preview = cur_preview;
            }

            let vel_due = last_vel_emit.elapsed() >= Duration::from_millis(16);
            if vel_due || preview_changed {
                let (vx, vy) = if vel_due {
                    let dx = pt.x - prev_vel_x;
                    let dy = pt.y - prev_vel_y;
                    prev_vel_x = pt.x;
                    prev_vel_y = pt.y;
                    last_vel_emit = Instant::now();
                    if dx != 0 || dy != 0 {
                        (f64::from(dx) / 28.0, f64::from(dy) / 28.0)
                    } else {
                        (0.0, 0.0)
                    }
                } else {
                    (0.0, 0.0)
                };
                if preview_changed || vx != 0.0 || vy != 0.0 {
                    let _ = win.emit(
                        "kuro-visit-guest-drag",
                        VisitGuestDragPayload { active: true, vx, vy, preview: cur_preview },
                    );
                }
            }
        }

        std::thread::sleep(Duration::from_millis(8));
    }

    let _ = win.emit(
        "kuro-visit-guest-drag",
        VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" },
    );
    drop(_drag_guard);
    Ok(visit_guest_finish_drag(app))
}

#[cfg(target_os = "macos")]
fn run_macos_guest_native_drag(app: AppHandle) -> Result<Option<VisitGuestDockInfo>, String> {
    if VISIT_GUEST_DRAG_ACTIVE
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Ok(None);
    }
    let _drag_guard = GuestDragGuard;
    GLIDE_GEN.fetch_add(1, Ordering::AcqRel);

    let state = app.state::<AppState>();
    let was_stack = state
        .visit_guest_dock_mode
        .lock()
        .map(|g| *g == "stack" || *g == "stack-host-top")
        .unwrap_or(false);
    *state.visit_guest_dock_mode.lock().unwrap() = "free".to_string();

    let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
        return Err("visit-guest window not open".into());
    };
    set_guest_click_through(&win, false, true);
    apply_stack_z_order(&app, "free");

    let beside_geom = current_guest_geometry(&app, "beside", None);
    if was_stack {
        if let Some((_, _, _, lw, lh, geom_sf, _, _)) = beside_geom {
            let guest_sf = win.scale_factor().unwrap_or(geom_sf);
            let pad_delta = ((GUEST_TOP_PAD_BESIDE - GUEST_TOP_PAD_STACK) * guest_sf).round() as i32;
            if let Ok(cur_pos) = win.outer_position() {
                let adjusted_y = cur_pos.y - pad_delta;
                apply_guest_window_size(&win, lw, lh, guest_sf);
                apply_programmatic_position(&win, cur_pos.x, adjusted_y);
            } else {
                apply_guest_window_size(&win, lw, lh, guest_sf);
            }
        }
    }

    let Some((start_cx, start_cy)) = crate::input_hook::macos_hook::cursor_pos_points() else {
        let _ = win.emit(
            "kuro-visit-guest-drag",
            VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" },
        );
        drop(_drag_guard);
        return Ok(visit_guest_finish_drag(app));
    };
    if !crate::input_hook::macos_hook::is_left_mouse_down() {
        let _ = win.emit(
            "kuro-visit-guest-drag",
            VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" },
        );
        drop(_drag_guard);
        return Ok(visit_guest_finish_drag(app));
    }
    let Some(snap) = crate::macos_window::drag_snapshot_for_window(&win) else {
        let _ = win.emit(
            "kuro-visit-guest-drag",
            VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" },
        );
        drop(_drag_guard);
        return Ok(visit_guest_finish_drag(app));
    };

    let sf = win.scale_factor().unwrap_or(1.0);
    let geom_sf = beside_geom.map(|g| g.5).unwrap_or(sf);
    let win_w = (snap.width * geom_sf).round().max(1.0) as i32;
    let win_h = (snap.height * geom_sf).round().max(1.0) as i32;
    let top_pad_phys = (GUEST_TOP_PAD_BESIDE * geom_sf).round() as i32;

    let monitors_info: Vec<((i32, i32, i32, i32), (i32, i32, i32, i32))> = win
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| {
            let p = m.position();
            let s = m.size();
            (
                (p.x, p.y, s.width as i32, s.height as i32),
                monitor_work_area(&m),
            )
        })
        .collect();

    let compute_preview = |ak_x: f64, ak_y: f64| -> &'static str {
        let Some((ideal_x, ideal_y, _, _, _, g_sf, pet_rect, fallback_work)) = beside_geom else {
            return "";
        };
        let qx = ak_x;
        let qy = snap.primary_height - (ak_y + snap.height);
        let cx = (qx * g_sf).round() as i32;
        let cy = (qy * g_sf).round() as i32;
        let center_x = cx + win_w / 2;
        let center_y = cy + win_h / 2;
        let mon_work = monitors_info
            .iter()
            .find(|((mx, my, mw, mh), _)| {
                center_x >= *mx && center_x < *mx + *mw && center_y >= *my && center_y < *my + *mh
            })
            .map(|(_, wa)| *wa)
            .unwrap_or(fallback_work);
        let intent = classify_guest_drop_zone(
            cx,
            cy,
            win_w,
            win_h,
            top_pad_phys,
            g_sf,
            pet_rect,
            mon_work,
            (ideal_x, ideal_y),
        );
        intent_preview_tag(intent)
    };

    let mut last_preview = compute_preview(snap.origin_x, snap.origin_y);
    let _ = win.emit(
        "kuro-visit-guest-drag",
        VisitGuestDragPayload { active: true, vx: 0.0, vy: 0.0, preview: last_preview },
    );

    let paused_guard = state.paused_guard.clone();
    let bounds = (snap.min_x, snap.max_x, snap.min_y, snap.max_y);
    let mut last_x = snap.origin_x;
    let mut last_y = snap.origin_y;
    let mut prev_vel_x = start_cx;
    let mut prev_vel_y = start_cy;
    let mut last_vel_emit = Instant::now();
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

            let cur_preview = compute_preview(last_x, last_y);
            let preview_changed = cur_preview != last_preview;
            if preview_changed {
                last_preview = cur_preview;
            }

            let vel_due = last_vel_emit.elapsed() >= Duration::from_millis(16);
            if vel_due || preview_changed {
                let (vx, vy) = if vel_due {
                    let dx = cur_x - prev_vel_x;
                    let dy = cur_y - prev_vel_y;
                    prev_vel_x = cur_x;
                    prev_vel_y = cur_y;
                    last_vel_emit = Instant::now();
                    if dx.abs() > 0.01 || dy.abs() > 0.01 {
                        (dx / 28.0, dy / 28.0)
                    } else {
                        (0.0, 0.0)
                    }
                } else {
                    (0.0, 0.0)
                };
                if preview_changed || vx != 0.0 || vy != 0.0 {
                    let _ = win.emit(
                        "kuro-visit-guest-drag",
                        VisitGuestDragPayload { active: true, vx, vy, preview: cur_preview },
                    );
                }
            }
        } else {
            none_streak = none_streak.saturating_add(1);
            if none_streak >= 10 {
                break;
            }
        }
        std::thread::sleep(Duration::from_millis(8));
    }

    // Drain any queued main-thread `setFrameOrigin` before `visit_guest_finish_drag` reads `outer_position`.
    let _ = crate::macos_window::query_main_window_geom(&win);
    let _ = win.emit(
        "kuro-visit-guest-drag",
        VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" },
    );
    drop(_drag_guard);
    Ok(visit_guest_finish_drag(app))
}

#[tauri::command]
pub async fn start_visit_guest_drag(app: AppHandle) -> Result<Option<VisitGuestDockInfo>, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || run_windows_guest_native_drag(app))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(move || run_macos_guest_native_drag(app))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(target_os = "linux")]
    {
        if VISIT_GUEST_DRAG_ACTIVE
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return Ok(None);
        }
        linux_guest_drag_flag().store(true, Ordering::Release);
        let drag_guard = GuestDragGuard;
        GLIDE_GEN.fetch_add(1, Ordering::AcqRel);

        let state = app.state::<AppState>();
        let was_stack = state
            .visit_guest_dock_mode
            .lock()
            .map(|g| *g == "stack" || *g == "stack-host-top")
            .unwrap_or(false);
        *state.visit_guest_dock_mode.lock().unwrap() = "free".to_string();
        let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
            drop(drag_guard);
            return Err("visit-guest window not open".into());
        };
        let beside_geom = current_guest_geometry(&app, "beside", None);
        if was_stack {
            if let Some((_, _, _, lw, lh, geom_sf, _, _)) = beside_geom {
                let guest_sf = win.scale_factor().unwrap_or(geom_sf);
                let pad_delta =
                    ((GUEST_TOP_PAD_BESIDE - GUEST_TOP_PAD_STACK) * guest_sf).round() as i32;
                if let Some((cur_x, cur_y)) = guest_window_pos(&win) {
                    apply_guest_window_size(&win, lw, lh, guest_sf);
                    apply_programmatic_position(&win, cur_x, cur_y - pad_delta);
                } else {
                    apply_guest_window_size(&win, lw, lh, guest_sf);
                }
            }
        }
        let _ = win.emit(
            "kuro-visit-guest-drag",
            VisitGuestDragPayload { active: true, vx: 0.0, vy: 0.0, preview: "" },
        );
        // On Linux GTK3, `start_dragging()` (`gtk_window_begin_move_drag`) returns immediately
        // while the user is still dragging. Poll pointer release before finishing so the guest
        // cat never snaps back to its old dock slot on the very first tick.
        if let Err(err) = win.start_dragging() {
            let _ = win.emit(
                "kuro-visit-guest-drag",
                VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" },
            );
            drop(drag_guard);
            return Err(err.to_string());
        }

        let app_c = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let _guard = drag_guard;
            let paused_guard = app_c.state::<AppState>().paused_guard.clone();
            let started = Instant::now();

            if let Some(initial_ptr) = crate::input_hook::linux_hook::query_pointer_buttons() {
                let drag_via_middle = initial_ptr.3 && !initial_ptr.2;
                let start_cursor = (initial_ptr.0, initial_ptr.1);
                let start_pos = app_c
                    .get_webview_window(VISIT_GUEST_WINDOW_LABEL)
                    .and_then(|w| guest_window_pos(&w));
                let allow_manual_drag = crate::should_allow_linux_manual_drag_fallback(
                    std::env::var("WAYLAND_DISPLAY").ok().as_deref(),
                    std::env::var("WSL_DISTRO_NAME").ok().as_deref(),
                    std::env::var("WSL_INTEROP").ok().as_deref(),
                );
                let monitors_info: Vec<((i32, i32, i32, i32), (i32, i32, i32, i32))> = app_c
                    .get_webview_window(VISIT_GUEST_WINDOW_LABEL)
                    .and_then(|w| w.available_monitors().ok())
                    .unwrap_or_default()
                    .into_iter()
                    .map(|m| {
                        let p = m.position();
                        let s = m.size();
                        (
                            (p.x, p.y, s.width as i32, s.height as i32),
                            monitor_work_area(&m),
                        )
                    })
                    .collect();

                let mut wm_moving = false;
                let mut manual_drag = false;
                let mut last_manual_pos: Option<(i32, i32)> = None;
                let mut last_preview: &'static str = "";
                let mut prev_vel_x = initial_ptr.0;
                let mut prev_vel_y = initial_ptr.1;
                let mut last_vel_emit = Instant::now();

                while started.elapsed() < Duration::from_secs(60) {
                    if paused_guard.load(Ordering::Relaxed) {
                        break;
                    }
                    let Some((cur_x, cur_y, left_down, mid_down)) =
                        crate::input_hook::linux_hook::query_pointer_buttons()
                    else {
                        break;
                    };
                    let btn_down = if drag_via_middle { mid_down } else { left_down };
                    if !btn_down {
                        break;
                    }
                    if let Some(w) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                        if let Some((pos_x, pos_y, raw_w, raw_h)) =
                            crate::linux_window_client_rect(&w)
                        {
                            let gw = raw_w as i32;
                            let gh = raw_h as i32;
                            let mut eff_x = pos_x;
                            let mut eff_y = pos_y;

                            if let Some((spx, spy)) = start_pos {
                                if !manual_drag
                                    && ((pos_x - spx).abs() >= 2 || (pos_y - spy).abs() >= 2)
                                {
                                    wm_moving = true;
                                }
                                if allow_manual_drag && !wm_moving && !manual_drag {
                                    let moved = f64::from(cur_x - start_cursor.0)
                                        .hypot(f64::from(cur_y - start_cursor.1));
                                    if moved >= 8.0
                                        && started.elapsed() >= Duration::from_millis(140)
                                    {
                                        manual_drag = true;
                                    }
                                }
                                if manual_drag {
                                    let tx = spx + (cur_x - start_cursor.0);
                                    let ty = spy + (cur_y - start_cursor.1);
                                    eff_x = tx;
                                    eff_y = ty;
                                    if last_manual_pos != Some((tx, ty)) {
                                        last_manual_pos = Some((tx, ty));
                                        apply_programmatic_position(&w, tx, ty);
                                    }
                                }
                            }

                            let cur_preview = if let Some((
                                ideal_x,
                                ideal_y,
                                _,
                                _,
                                _,
                                g_sf,
                                pet_rect,
                                fallback_work,
                            )) = beside_geom
                            {
                                let top_pad_phys = (GUEST_TOP_PAD_BESIDE * g_sf).round() as i32;
                                let center_x = eff_x + gw / 2;
                                let center_y = eff_y + gh / 2;
                                let mon_work = monitors_info
                                    .iter()
                                    .find(|((mx, my, mw, mh), _)| {
                                        center_x >= *mx
                                            && center_x < *mx + *mw
                                            && center_y >= *my
                                            && center_y < *my + *mh
                                    })
                                    .map(|(_, wa)| *wa)
                                    .unwrap_or(fallback_work);
                                intent_preview_tag(classify_guest_drop_zone(
                                    eff_x,
                                    eff_y,
                                    gw,
                                    gh,
                                    top_pad_phys,
                                    g_sf,
                                    pet_rect,
                                    mon_work,
                                    (ideal_x, ideal_y),
                                ))
                            } else {
                                ""
                            };

                            let preview_changed = cur_preview != last_preview;
                            if preview_changed {
                                last_preview = cur_preview;
                            }
                            let vel_due = last_vel_emit.elapsed() >= Duration::from_millis(16);
                            if vel_due || preview_changed {
                                let (vx, vy) = if vel_due {
                                    let dx = cur_x - prev_vel_x;
                                    let dy = cur_y - prev_vel_y;
                                    prev_vel_x = cur_x;
                                    prev_vel_y = cur_y;
                                    last_vel_emit = Instant::now();
                                    if dx != 0 || dy != 0 {
                                        (f64::from(dx) / 28.0, f64::from(dy) / 28.0)
                                    } else {
                                        (0.0, 0.0)
                                    }
                                } else {
                                    (0.0, 0.0)
                                };
                                if preview_changed || vx != 0.0 || vy != 0.0 {
                                    let _ = w.emit(
                                        "kuro-visit-guest-drag",
                                        VisitGuestDragPayload {
                                            active: true,
                                            vx,
                                            vy,
                                            preview: cur_preview,
                                        },
                                    );
                                }
                            }
                        }
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
            } else {
                // Pure Wayland without X11 pointer query: wait briefly for position updates to settle
                // so async compositor move does not snap back immediately on frame 0.
                let mut last_pos = app_c
                    .get_webview_window(VISIT_GUEST_WINDOW_LABEL)
                    .and_then(|w| guest_window_pos(&w));
                let mut last_change = Instant::now();
                while started.elapsed() < Duration::from_secs(4) {
                    if paused_guard.load(Ordering::Relaxed) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(20));
                    let cur_pos = app_c
                        .get_webview_window(VISIT_GUEST_WINDOW_LABEL)
                        .and_then(|w| guest_window_pos(&w));
                    if cur_pos != last_pos {
                        last_pos = cur_pos;
                        last_change = Instant::now();
                    } else if last_change.elapsed() >= Duration::from_millis(280) {
                        break;
                    }
                }
            }

            linux_guest_drag_flag().store(false, Ordering::Release);
            let app_redraw = app_c.clone();
            let _ = app_c.run_on_main_thread(move || {
                if let Some(w) = app_redraw.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                    crate::linux_webview::request_redraw(&w);
                }
            });
            if let Some(w) = app_c.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
                let _ = w.emit(
                    "kuro-visit-guest-drag",
                    VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" },
                );
            }
            drop(_guard);
            visit_guest_finish_drag(app_c)
        })
        .await
        .map_err(|e| e.to_string())
    }
    #[cfg(all(not(windows), not(target_os = "macos"), not(target_os = "linux")))]
    {
        let state = app.state::<AppState>();
        let was_stack = state
            .visit_guest_dock_mode
            .lock()
            .map(|g| *g == "stack" || *g == "stack-host-top")
            .unwrap_or(false);
        *state.visit_guest_dock_mode.lock().unwrap() = "free".to_string();
        let Some(win) = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL) else {
            return Err("visit-guest window not open".into());
        };
        if was_stack {
            if let Some((_, _, _, lw, lh, geom_sf, _, _)) = current_guest_geometry(&app, "beside", None) {
                apply_guest_window_size(&win, lw, lh, geom_sf);
            }
        }
        let _ = win.emit(
            "kuro-visit-guest-drag",
            VisitGuestDragPayload { active: true, vx: 0.0, vy: 0.0, preview: "" },
        );
        let res = win.start_dragging().map_err(|e| e.to_string());
        let _ = win.emit(
            "kuro-visit-guest-drag",
            VisitGuestDragPayload { active: false, vx: 0.0, vy: 0.0, preview: "" },
        );
        res?;
        Ok(visit_guest_finish_drag(app))
    }
}

#[tauri::command]
pub fn visit_guest_finish_drag(app: AppHandle) -> Option<VisitGuestDockInfo> {
    let win = app.get_webview_window(VISIT_GUEST_WINDOW_LABEL)?;
    let (cur_x, cur_y, cur_w, cur_h) = guest_window_rect(&win)?;
    let gw = cur_w as i32;
    let gh = cur_h as i32;
    let (ideal_x, ideal_y, beside_side, _lw, _lh, sf, pet_rect, fallback_work) =
        current_guest_geometry(&app, "beside", None)?;

    // Resolve the monitor that the guest cat is currently on via center-point scan (supports multi-monitor!)
    let center_x = cur_x + gw / 2;
    let center_y = cur_y + gh / 2;
    let mon_work = resolve_guest_monitor_work_area(&win, center_x, center_y, fallback_work);

    let top_pad_phys = (GUEST_TOP_PAD_BESIDE * sf).round() as i32;
    let state = app.state::<AppState>();

    match classify_guest_drop_zone(
        cur_x,
        cur_y,
        gw,
        gh,
        top_pad_phys,
        sf,
        pet_rect,
        mon_work,
        (ideal_x, ideal_y),
    ) {
        GuestDropIntent::Stack => set_visit_guest_dock_mode(app, "stack".to_string()),
        GuestDropIntent::CoTypeLeft => {
            COTYPE_PREFER_LEFT.store(true, Ordering::Release);
            set_visit_guest_dock_mode(app, "co-type".to_string())
        }
        GuestDropIntent::CoTypeRight => {
            COTYPE_PREFER_LEFT.store(false, Ordering::Release);
            set_visit_guest_dock_mode(app, "co-type".to_string())
        }
        GuestDropIntent::EdgeLeft => {
            *state.visit_guest_dock_mode.lock().unwrap() = "edge-left".to_string();
            let mon_left = mon_work.0;
            let min_y = mon_work.1 - top_pad_phys;
            let max_y = (mon_work.1 + mon_work.3 - gh).max(mon_work.1).max(min_y);
            let fy = cur_y.clamp(min_y, max_y);
            *state.visit_guest_free_pos.lock().unwrap() = Some((mon_left, fy));
            glide_programmatic_position(&app, mon_left, fy, "edge-left", 160);
            let info = build_dock_info(&app, "edge-left", "edge-left", mon_left, fy);
            record_and_emit_dock(&app, &info, true);
            Some(info)
        }
        GuestDropIntent::EdgeRight => {
            *state.visit_guest_dock_mode.lock().unwrap() = "edge-right".to_string();
            let mon_left = mon_work.0;
            let mon_right = mon_work.0 + mon_work.2;
            let fx = (mon_right - gw).max(mon_left);
            let min_y = mon_work.1 - top_pad_phys;
            let max_y = (mon_work.1 + mon_work.3 - gh).max(mon_work.1).max(min_y);
            let fy = cur_y.clamp(min_y, max_y);
            *state.visit_guest_free_pos.lock().unwrap() = Some((fx, fy));
            glide_programmatic_position(&app, fx, fy, "edge-right", 160);
            let info = build_dock_info(&app, "edge-right", "edge-right", fx, fy);
            record_and_emit_dock(&app, &info, true);
            Some(info)
        }
        GuestDropIntent::Beside => {
            *state.visit_guest_dock_mode.lock().unwrap() = "beside".to_string();
            *state.visit_guest_free_pos.lock().unwrap() = None;
            glide_programmatic_position(&app, ideal_x, ideal_y, "beside", 180);
            let info = build_dock_info(&app, "beside", beside_side, ideal_x, ideal_y);
            record_and_emit_dock(&app, &info, true);
            Some(info)
        }
        GuestDropIntent::Free => {
            *state.visit_guest_dock_mode.lock().unwrap() = "free".to_string();
            *state.visit_guest_free_pos.lock().unwrap() = Some((cur_x, cur_y));
            apply_stack_z_order(&app, "free");
            let info = build_dock_info(&app, "free", "free", cur_x, cur_y);
            record_and_emit_dock(&app, &info, true);
            Some(info)
        }
    }
}

#[tauri::command]
pub fn set_visit_guest_chat_focus(app: AppHandle, focused: bool) {
    GUEST_CHAT_FOCUSED.store(focused, Ordering::Release);
    let app_for_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = app_for_main.get_webview_window(VISIT_GUEST_WINDOW_LABEL) {
            if focused {
                set_guest_click_through(&win, false, true);
            }
            let _ = win.set_focusable(focused);
            if focused {
                let _ = win.set_focus();
            }
            enforce_stack_z_order_if_needed(&app_for_main);
        }
    });
}

/// Opens (or switches) the compact desktop Co-op Mini-Game window (`🎣 双猫钓鱼` / `☕ 双猫咖啡厅`).
#[tauri::command]
pub async fn open_visit_coop_window(
    app: AppHandle,
    game: String,
    host_nick: Option<String>,
    peer_nick: Option<String>,
) -> Result<(), String> {
    let tab = if game == "cafe" { "cafe" } else { "fishing" };
    let title = if tab == "cafe" {
        "☕ KuroCat 双猫咖啡厅"
    } else {
        "🎣 KuroCat 双猫钓鱼"
    };
    let (win_w, win_h) = if tab == "cafe" {
        (560.0_f64, 650.0_f64)
    } else {
        (860.0_f64, 580.0_f64)
    };
    let h_name = host_nick.unwrap_or_default().chars().take(16).collect::<String>();
    let p_name = peer_nick.unwrap_or_default().chars().take(16).collect::<String>();
    let url_path = format!(
        "visit-coop-demos.html?tab={}&embed=1&host={}&peer={}",
        tab,
        url_encode_basic(&h_name),
        url_encode_basic(&p_name),
    );

    if let Some(existing) = app.get_webview_window(VISIT_COOP_WINDOW_LABEL) {
        let _ = existing.destroy();
    }

    let created = tauri::WebviewWindowBuilder::new(
        &app,
        VISIT_COOP_WINDOW_LABEL,
        tauri::WebviewUrl::App(url_path.into()),
    )
    .title(title)
    .inner_size(win_w, win_h)
    .min_inner_size(460.0, 480.0)
    .decorations(true)
    .resizable(true)
    .center()
    .always_on_top(false)
    .additional_browser_args(crate::WEBVIEW_BROWSER_ARGS)
    .build()
    .map_err(|e| e.to_string())?;

    let _ = created.show();
    let _ = created.set_focus();
    Ok(())
}

#[tauri::command]
pub fn close_visit_coop_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window(VISIT_COOP_WINDOW_LABEL) {
        let _ = win.destroy();
    }
}

fn url_encode_basic(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 3);
    for b in input.as_bytes() {
        match *b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            _ => {
                out.push_str(&format!("%{:02X}", b));
            }
        }
    }
    out
}

#[cfg(test)]
mod drop_zone_tests {
    use super::{classify_guest_drop_zone, intent_preview_tag, GuestDropIntent};

    #[test]
    fn stack_and_cotype_zones_never_overlap() {
        // 65% layout at 100% DPI: pet_rect = (500, 400, 250, 230), guest = (250, 286), top_pad = 56 -> stage_h = 230
        let pet = (500, 400, 250, 230);
        let work = (0, 0, 1920, 1040);
        let gw = 250;
        let gh = 286;
        let top_pad = 56;
        let sf = 1.0;
        let ideal_beside = (725, 344); // beside right
        let base_gy = 400 - top_pad; // guest_stage_cy == host_cy (dy == 0)

        // 1) Directly at co-type right (+0.30 * gw = +75px) & co-type left (-0.30 * gw = -75px) -> MUST be CoType!
        assert_eq!(
            classify_guest_drop_zone(500 + 75, base_gy, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::CoTypeRight
        );
        assert_eq!(
            classify_guest_drop_zone(500 - 75, base_gy, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::CoTypeLeft
        );
        assert_eq!(intent_preview_tag(GuestDropIntent::CoTypeRight), "co-type");

        // 2) Slightly raised beside keyboard (+0.32 * gw, dy = -20px) -> STILL CoTypeRight, NOT Stack!
        assert_eq!(
            classify_guest_drop_zone(500 + 80, base_gy - 20, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::CoTypeRight
        );

        // 3) Over host's head (dy = -69px = -0.30 * stage_h, even offset +80px horizontally) -> Stack!
        assert_eq!(
            classify_guest_drop_zone(500 + 80, base_gy - 69, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::Stack
        );
        assert_eq!(intent_preview_tag(GuestDropIntent::Stack), "stack");

        // 4) Dead-center over host body (dx = +25px <= 0.17 * 250 = 42, dy = 0) -> Stack!
        assert_eq!(
            classify_guest_drop_zone(500 + 25, base_gy, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::Stack
        );

        // 5) Near ideal beside spot -> Beside (no special preview pill)
        assert_eq!(
            classify_guest_drop_zone(725, 344, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::Beside
        );
        assert_eq!(intent_preview_tag(GuestDropIntent::Beside), "");

        // 6) Monitor left / right edges -> EdgeLeft / EdgeRight
        assert_eq!(
            classify_guest_drop_zone(8, 300, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::EdgeLeft
        );
        assert_eq!(
            classify_guest_drop_zone(1920 - gw - 10, 300, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::EdgeRight
        );

        // 7) Open desktop -> Free
        assert_eq!(
            classify_guest_drop_zone(1200, 200, gw, gh, top_pad, sf, pet, work, ideal_beside),
            GuestDropIntent::Free
        );
    }

    #[test]
    fn headroom_collapse_and_expand_races_preserve_exact_stack_y() {
        use super::{
            canonicalize_pet_rect_for_headroom, compute_cotype_pos, compute_guest_near_main_at,
            compute_stack_pos, should_guest_window_ignore_cursor,
        };

        let base_pet = (800, 400, 252, 264);
        let work = (0, 0, 1920, 1040);
        let guest_sz = (252, 308); // stage_h = 264, top_pad = 44
        let top_pad = 44;

        // Mid-collapse race: stale top=72 stripped from already-collapsed 264px window -> (800, 472, 252, 192)
        let stale_collapse = (800, 472, 252, 192);
        assert_eq!(canonicalize_pet_rect_for_headroom(stale_collapse, 252, 264, "none"), base_pet);

        // Mid-expand race: stale top=0 on newly-expanded 336px window -> (800, 328, 252, 336)
        let stale_expand = (800, 328, 252, 336);
        assert_eq!(canonicalize_pet_rect_for_headroom(stale_expand, 252, 264, "none"), base_pet);

        // Co-type horizontal apron expand/collapse races MUST preserve exact guest X & Y (zero horizontal drift!)
        let cotype_guest = (252, 320); // stage_h = 264, top_pad = 56
        let cotype_base = compute_cotype_pos(base_pet, work, cotype_guest, 56, false);
        // Symmetric mid-expand race (+48px on both left and right before guard.phys commits)
        let horiz_expand_race = (800 - 48, 400 - 72, 252 + 96, 264 + 72);
        assert_eq!(
            canonicalize_pet_rect_for_headroom(horiz_expand_race, 252, 264, "none"),
            base_pet
        );
        assert_eq!(
            compute_cotype_pos(
                canonicalize_pet_rect_for_headroom(horiz_expand_race, 252, 264, "none"),
                work,
                cotype_guest,
                56,
                false
            ),
            cotype_base
        );
        // Symmetric mid-collapse race (stale left=48, right=48 stripped from collapsed window)
        let horiz_collapse_race = (800 + 48, 400 + 72, 252 - 96, 264 - 72);
        assert_eq!(
            canonicalize_pet_rect_for_headroom(horiz_collapse_race, 252, 264, "none"),
            base_pet
        );

        // Asymmetric edge-peek headroom races:
        // - Right peek preserves right edge `px + pw == 1920` (headroom expands leftward only)
        let right_edge_pet = (1668, 400, 252, 264);
        assert_eq!(
            canonicalize_pet_rect_for_headroom((1668 - 96, 400 - 72, 252 + 96, 264 + 72), 252, 264, "right"),
            right_edge_pet
        );
        assert_eq!(
            canonicalize_pet_rect_for_headroom((1668 + 96, 400 + 72, 252 - 96, 264 - 72), 252, 264, "right"),
            right_edge_pet
        );
        // - Left peek preserves left edge `px == 0` (headroom expands rightward only)
        let left_edge_pet = (0, 400, 252, 264);
        assert_eq!(
            canonicalize_pet_rect_for_headroom((0, 400 - 72, 252 + 96, 264 + 72), 252, 264, "left"),
            left_edge_pet
        );
        assert_eq!(
            canonicalize_pet_rect_for_headroom((0, 400 + 72, 252 - 96, 264 - 72), 252, 264, "left"),
            left_edge_pet
        );

        // Normal upright stack sits 30% of stage_h (~79px) above host crown
        let (sx, sy, side) = compute_stack_pos(base_pet, work, guest_sz, top_pad, false, "none");
        assert_eq!(side, "stack");
        assert_eq!(sx, 800);
        assert_eq!(sy, 400 - top_pad - 79);

        // Side-edge peek stack aligns flush to main's snapped edge and clears host head by 48% (~127px)
        let edge_pet = (1668, 400, 252, 264);
        let (ex, ey, eside) = compute_stack_pos(edge_pet, work, guest_sz, top_pad, false, "right");
        assert_eq!(eside, "stack-edge-right");
        assert_eq!(ex, 1668);
        assert_eq!(ey, 400 - top_pad - 127);

        // `stack-edge-right` MUST strictly clamp inside monitor bezel (`<= wx + ww - gw`) even if host rect overshoots!
        let overhanging_right_pet = (1735, 400, 252, 264); // px + pw = 1987 > 1920
        let (ox, _, oside) = compute_stack_pos(overhanging_right_pet, work, guest_sz, top_pad, false, "right");
        assert_eq!(oside, "stack-edge-right");
        assert_eq!(ox, work.0 + work.2 - guest_sz.0);
        assert!(ox + guest_sz.0 <= work.0 + work.2);

        // Secondary monitor / wider 108% host layout also never overhangs right bezel
        let sec_work = (1920, 0, 1920, 1040);
        let wide_overhang_pet = (3550, 400, 340, 264); // px + pw = 3890 > 3840
        let wide_guest = (210, 308);
        let (sox, _, soside) = compute_stack_pos(wide_overhang_pet, sec_work, wide_guest, top_pad, false, "right");
        assert_eq!(soside, "stack-edge-right");
        assert_eq!(sox, sec_work.0 + sec_work.2 - wide_guest.0);
        assert!(sox + wide_guest.0 <= sec_work.0 + sec_work.2);

        // `stack-edge-left` strictly clamps to `>= wx`
        let overhanging_left_pet = (-45, 400, 252, 264);
        let (lx, _, lside) = compute_stack_pos(overhanging_left_pet, work, guest_sz, top_pad, false, "left");
        assert_eq!(lside, "stack-edge-left");
        assert_eq!(lx, work.0);

        // Near top of monitor during edge-peek flips guest cleanly BELOW host rather than crushing face!
        let top_edge_pet = (1668, 20, 252, 264);
        let (_, tey, teside) = compute_stack_pos(top_edge_pet, work, guest_sz, top_pad, false, "right");
        assert_eq!(teside, "stack-edge-right");
        assert!(tey > top_edge_pet.1 - top_pad);

        // Proximity single-pill helper: docked or close => true, far away in free mode => false
        assert!(compute_guest_near_main_at(base_pet, 1.0, "co-type", 875, 344, 252, 320));
        assert!(compute_guest_near_main_at(base_pet, 1.0, "free", 1060, 344, 252, 320));
        assert!(!compute_guest_near_main_at(base_pet, 1.0, "free", 1400, 344, 252, 320));

        // OS-level click-through on visit-guest:
        // 1) Co-type empty bottom strip over `main`'s `#visit-hover-pill` (`ry = 0.85 > 0.74`) -> click-through!
        assert!(should_guest_window_ignore_cursor("co-type", 0.35, 0.85, false, false, false, false));
        // 2) Directly over `main`'s interactive visit UI rect -> ALWAYS click-through even higher up!
        assert!(should_guest_window_ignore_cursor("co-type", 0.45, 0.68, false, false, false, true));
        // 3) Directly on guest cat head/body/paws -> interactive (NOT click-through)!
        assert!(!should_guest_window_ignore_cursor("co-type", 0.50, 0.45, false, false, false, false));
        // 4) Guest's own pill/popover active (far-apart free mode), dragging, or chat focused -> interactive!
        assert!(!should_guest_window_ignore_cursor("free", 0.50, 0.92, false, false, true, false));
        assert!(!should_guest_window_ignore_cursor("co-type", 0.50, 0.92, true, false, false, false));
        assert!(!should_guest_window_ignore_cursor("free", 0.50, 0.92, false, true, false, false));
        // 5) Edge-peek left/right keeps peeking edge interactive
        assert!(!should_guest_window_ignore_cursor("edge-left", 0.04, 0.50, false, false, false, false));
        assert!(!should_guest_window_ignore_cursor("edge-right", 0.96, 0.50, false, false, false, false));
    }
}
