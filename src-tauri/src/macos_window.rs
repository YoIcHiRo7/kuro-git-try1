use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use std::sync::{OnceLock, RwLock};
use std::time::Duration;

use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{
    NSApplication, NSApplicationDidChangeScreenParametersNotification, NSEvent,
    NSFloatingWindowLevel, NSModalPanelWindowLevel, NSNormalWindowLevel, NSScreen,
    NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior as Behavior, NSWorkspace,
    NSWorkspaceDidWakeNotification, NSWorkspaceSessionDidBecomeActiveNotification,
};
use objc2_core_foundation::{CFRetained, CFUUID};
use objc2_foundation::{
    NSNotification, NSNotificationCenter, NSNumber, NSOperationQueue, NSPoint, NSRect, NSSize,
    NSString,
};
use tauri::menu::{CheckMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::config::save_settings;
use crate::AppState;

const DISPLAY_ITEM_PREFIX: &str = "mac_display:";
const FREE_PLACEMENT_ITEM: &str = "mac_display_free";

#[link(name = "ColorSync", kind = "framework")]
extern "C" {
    fn CGDisplayCreateUUIDFromDisplayID(display: u32) -> Option<NonNull<CFUUID>>;
}

struct Display {
    id: String,
    name: String,
    visible_frame: NSRect,
}

struct DisplayMenu(std::sync::Mutex<Submenu<tauri::Wry>>);

fn displays(mtm: MainThreadMarker) -> Vec<Display> {
    // AppKit returns the primary display first.
    NSScreen::screens(mtm)
        .iter()
        .filter_map(|screen| {
            let number = screen
                .deviceDescription()
                .objectForKey(&NSString::from_str("NSScreenNumber"))?
                .downcast::<NSNumber>()
                .ok()?
                .unsignedIntValue();
            let id = unsafe { CGDisplayCreateUUIDFromDisplayID(number) }
                .map(|uuid| unsafe { CFRetained::from_raw(uuid) })
                .and_then(|uuid| CFUUID::new_string(None, Some(&uuid)))
                .map(|uuid| uuid.to_string())
                .unwrap_or_else(|| number.to_string());
            Some(Display {
                id,
                name: screen.localizedName().to_string(),
                visible_frame: screen.visibleFrame(),
            })
        })
        .collect()
}

fn target_display<'a>(displays: &'a [Display], preferred: Option<&str>) -> Option<&'a Display> {
    preferred
        .and_then(|id| displays.iter().find(|display| display.id == id))
        .or_else(|| displays.first())
}

fn with_native_window<T>(
    window: &WebviewWindow,
    action: impl FnOnce(MainThreadMarker, &NSWindow) -> T,
) -> Option<T> {
    let mtm = MainThreadMarker::new()?;
    let native = window.ns_window().ok()?.cast::<NSWindow>();
    // Tauri owns the NSWindow, and the reference stays on the main thread for this call.
    let native = unsafe { native.as_ref()? };
    Some(action(mtm, native))
}

fn run_on_main_sync<T: Send + 'static>(
    app: &AppHandle,
    f: impl FnOnce(MainThreadMarker) -> T + Send + 'static,
) -> Option<T> {
    if let Some(mtm) = MainThreadMarker::new() {
        return Some(objc2::rc::autoreleasepool(|_| f(mtm)));
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    if app
        .run_on_main_thread(move || {
            if let Some(mtm) = MainThreadMarker::new() {
                let res = objc2::rc::autoreleasepool(|_| f(mtm));
                let _ = tx.send(res);
            }
        })
        .is_err()
    {
        return None;
    }
    rx.recv_timeout(Duration::from_millis(500)).ok()
}

fn screen_metrics_for_point(
    mtm: MainThreadMarker,
    px: f64,
    py: f64,
) -> Option<(NSRect, NSRect, f64)> {
    let screens = NSScreen::screens(mtm);
    let matched = screens
        .iter()
        .find(|s| {
            let f = s.frame();
            px >= f.origin.x
                && px < f.origin.x + f.size.width
                && py >= f.origin.y
                && py < f.origin.y + f.size.height
        })
        .or_else(|| {
            screens.iter().find(|s| {
                let f = s.frame();
                px >= f.origin.x
                    && px <= f.origin.x + f.size.width
                    && py >= f.origin.y
                    && py <= f.origin.y + f.size.height
            })
        })
        .or_else(|| {
            screens.iter().min_by(|a, b| {
                let fa = a.frame();
                let fb = b.frame();
                let da = (px - (fa.origin.x + fa.size.width * 0.5))
                    .hypot(py - (fa.origin.y + fa.size.height * 0.5));
                let db = (px - (fb.origin.x + fb.size.width * 0.5))
                    .hypot(py - (fb.origin.y + fb.size.height * 0.5));
                da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
            })
        })
        .or_else(|| screens.firstObject())?;
    Some((
        matched.frame(),
        matched.visibleFrame(),
        matched.backingScaleFactor().max(1.0),
    ))
}

fn bottom_right_frame(visible: NSRect, size: NSSize) -> NSRect {
    const RIGHT_MARGIN: f64 = 28.0;
    const BOTTOM_MARGIN: f64 = 16.0;
    NSRect::new(
        NSPoint::new(
            (visible.origin.x + visible.size.width - size.width - RIGHT_MARGIN)
                .max(visible.origin.x),
            visible.origin.y + BOTTOM_MARGIN,
        ),
        size,
    )
}

pub fn place(window: &WebviewWindow, preferred: Option<&str>) -> bool {
    crate::bubble_headroom::collapse_for_resize_on_main_thread(window.app_handle());
    let placed = with_native_window(window, |mtm, native| {
        let connected = displays(mtm);
        let Some(display) = target_display(&connected, preferred) else {
            return false;
        };
        native
            .setFrameOrigin(bottom_right_frame(display.visible_frame, native.frame().size).origin);
        crate::invalidate_macos_window_geom_cache();
        true
    })
    .unwrap_or(false);
    crate::bubble_headroom::notify_resize_settled(window.app_handle());
    placed
}

/// Atomically adjusts top/left/right bubble aprons in AppKit Y-up coordinates while locking
/// `frame.origin.y` (the visual bottom of the pet) and the pet's visual X anchor so the cat
/// never shifts on screen.
pub fn set_window_bubble_insets(
    window: &WebviewWindow,
    current_log: (f64, f64, f64),
    requested_top_log: f64,
    requested_horiz_log: f64,
) -> Option<(f64, f64, f64)> {
    with_native_window(window, |mtm, native| {
        let mut frame = native.frame();
        let safe_cur = crate::bubble_headroom::sanitize_log_insets_for_window(
            crate::bubble_headroom::BubbleInsetsLog {
                top: current_log.0,
                left: current_log.1,
                right: current_log.2,
                epoch: 0,
                stale: false,
                base_width: 0.0,
                base_height: 0.0,
            },
            frame.size.width,
            frame.size.height,
        );
        let (cur_top, cur_left, cur_right) = (safe_cur.top, safe_cur.left, safe_cur.right);
        let base_x = frame.origin.x + cur_left;
        let base_w = (frame.size.width - cur_left - cur_right).max(1.0);
        let base_h = (frame.size.height - cur_top).max(1.0);

        let vis_opt = native
            .screen()
            .or_else(|| NSScreen::screens(mtm).firstObject())
            .map(|screen| screen.visibleFrame());

        let (max_up, avail_left, avail_right) = if let Some(vis) = vis_opt {
            (
                ((vis.origin.y + vis.size.height) - (frame.origin.y + base_h)).max(0.0),
                (base_x - vis.origin.x).max(0.0),
                ((vis.origin.x + vis.size.width) - (base_x + base_w)).max(0.0),
            )
        } else {
            (0.0, 0.0, 0.0)
        };

        let target_top = requested_top_log.clamp(0.0, max_up).round();
        let total_horiz = requested_horiz_log
            .max(0.0)
            .min(avail_left + avail_right)
            .round();
        let (target_left, target_right) = if total_horiz <= 0.0 {
            (0.0, 0.0)
        } else {
            let ideal_left = (total_horiz * 0.5).floor();
            let ideal_right = total_horiz - ideal_left;
            if ideal_left > avail_left {
                let l = avail_left.floor();
                let r = (total_horiz - l).min(avail_right.floor()).max(0.0);
                (l, r)
            } else if ideal_right > avail_right {
                let r = avail_right.floor();
                let l = (total_horiz - r).min(avail_left.floor()).max(0.0);
                (l, r)
            } else {
                (ideal_left, ideal_right)
            }
        };

        if (target_top - current_log.0).abs() < 0.5
            && (target_left - current_log.1).abs() < 0.5
            && (target_right - current_log.2).abs() < 0.5
            && (cur_top - current_log.0).abs() < 0.5
            && (cur_left - current_log.1).abs() < 0.5
            && (cur_right - current_log.2).abs() < 0.5
        {
            return (cur_top, cur_left, cur_right);
        }

        let target_w = base_w + target_left + target_right;
        let target_h = base_h + target_top;
        frame.origin.x = base_x - target_left;
        frame.size.width = target_w;
        frame.size.height = target_h;
        native.setFrame_display(frame, true);
        crate::invalidate_macos_window_geom_cache();

        if target_top <= 0.0 && target_left <= 0.0 && target_right <= 0.0 {
            return (0.0, 0.0, 0.0);
        }
        // Read back the actual AppKit frame so OS min-size or screen-edge clamping never
        // desyncs stored insets from real window bounds.
        let actual = native.frame();
        if (actual.size.width - target_w).abs() < 0.5 && (actual.size.height - target_h).abs() < 0.5
        {
            (target_top, target_left, target_right)
        } else {
            let extra_w = (actual.size.width - base_w).max(0.0);
            let extra_h = (actual.size.height - base_h).max(0.0);
            let left = (base_x - actual.origin.x).clamp(0.0, extra_w);
            let right = (extra_w - left).max(0.0);
            let top = extra_h;
            let safe_actual = crate::bubble_headroom::sanitize_log_insets_for_window(
                crate::bubble_headroom::BubbleInsetsLog {
                    top,
                    left,
                    right,
                    epoch: 0,
                    stale: false,
                    base_width: 0.0,
                    base_height: 0.0,
                },
                actual.size.width,
                actual.size.height,
            );
            (safe_actual.top, safe_actual.left, safe_actual.right)
        }
    })
}

/// Reads `"main"`'s live AppKit logical dimensions and available rightward work-area room
/// `(live_w_log, live_h_log, avail_right_log)` on the main thread for 老吴换班 stage expansion.
pub fn handover_stage_frame(window: &WebviewWindow) -> Option<(f64, f64, f64)> {
    with_native_window(window, |mtm, native| {
        let frame = native.frame();
        let vis_opt = native
            .screen()
            .or_else(|| NSScreen::screens(mtm).firstObject())
            .map(|screen| screen.visibleFrame());
        let avail_right = vis_opt
            .map(|vis| {
                ((vis.origin.x + vis.size.width) - (frame.origin.x + frame.size.width)).max(0.0)
            })
            .unwrap_or(0.0);
        (
            frame.size.width.max(1.0),
            frame.size.height.max(1.0),
            avail_right,
        )
    })
}

/// Atomically resizes `"main"` in AppKit logical points while locking bottom-left `frame.origin`
/// so the seated pet never shifts horizontally or vertically during 老吴换班 stage expand/restore.
pub fn apply_handover_stage_size(
    window: &WebviewWindow,
    width_log: f64,
    height_log: f64,
) -> bool {
    with_native_window(window, |_, native| {
        let mut frame = native.frame();
        let target_w = width_log.max(60.0);
        let target_h = height_log.max(60.0);
        if (frame.size.width - target_w).abs() >= 0.5
            || (frame.size.height - target_h).abs() >= 0.5
        {
            frame.size.width = target_w;
            frame.size.height = target_h;
            native.setFrame_display(frame, true);
            crate::invalidate_macos_window_geom_cache();
        }
    })
    .is_some()
}

static YIELDED_BELOW_RDP: AtomicBool = AtomicBool::new(false);
static MAIN_WEBVIEW_WINDOW: OnceLock<WebviewWindow> = OnceLock::new();
static PET_SHOULD_BE_VISIBLE: AtomicBool = AtomicBool::new(false);
static PET_ALWAYS_ON_TOP: AtomicBool = AtomicBool::new(true);
static PET_YIELD_ON_FULLSCREEN: AtomicBool = AtomicBool::new(false);
static SPACE_WATCHER_STARTED: AtomicBool = AtomicBool::new(false);
static LAST_SPACE_BOUNCE_MS: AtomicU64 = AtomicU64::new(0);

/// Registers `"main"` once at startup so hot-path JS dispatch (`eval`) and main-thread AppKit
/// queries borrow `&'static WebviewWindow` without cloning `tao::EventLoopProxy` (which leaks a
/// `CFRunLoopSource` per clone in tao 0.37.3, #161).
pub fn register_main_window(win: WebviewWindow) {
    let _ = MAIN_WEBVIEW_WINDOW.set(win);
}

/// Dispatches a serialized JSON payload directly to `window.<fn_name>(payload)` on `"main"`
/// via `WebviewWindow::eval(&self)` with zero `tao::EventLoopProxy::clone()` calls (#161).
pub fn eval_main_json_dispatch(fn_name: &str, json_payload: &str) -> bool {
    let Some(win) = MAIN_WEBVIEW_WINDOW.get() else {
        return false;
    };
    let js = format!("window.{fn_name}&&window.{fn_name}({json_payload})");
    win.eval(&js).is_ok()
}

/// Records whether the desktop pet is logically supposed to be visible so the
/// `NSWorkspaceActiveSpaceDidChangeNotification` self-heal watcher never resurrects an
/// intentionally hidden or paused pet (#228).
pub fn set_pet_should_be_visible(visible: bool) {
    PET_SHOULD_BE_VISIBLE.store(visible, Ordering::Release);
}

#[inline]
fn cached_main_if_same(window: &WebviewWindow) -> Option<&'static WebviewWindow> {
    MAIN_WEBVIEW_WINDOW
        .get()
        .filter(|cached| cached.label() == window.label())
}

fn collect_screen_rect_pairs(
    mtm: MainThreadMarker,
) -> Vec<((f64, f64, f64, f64), (f64, f64, f64, f64))> {
    NSScreen::screens(mtm)
        .iter()
        .map(|screen| {
            let f = screen.frame();
            let v = screen.visibleFrame();
            (
                (f.origin.x, f.origin.y, f.size.width, f.size.height),
                (v.origin.x, v.origin.y, v.size.width, v.size.height),
            )
        })
        .collect()
}

const COMPANION_PET_LABELS: [&str; 2] = ["visit-guest", "aquarium"];

fn apply_main_window_level_on_main(
    app: &AppHandle,
    native: &NSWindow,
    always_on_top: bool,
    menu_open_override: Option<bool>,
) {
    let menu_open = menu_open_override.unwrap_or_else(|| {
        let state = app.state::<AppState>();
        state.menu_open.load(Ordering::Acquire)
            || state.wardrobe_open.load(Ordering::Acquire)
            || state.piano_menu_open.load(Ordering::Acquire)
    });
    let yielded = YIELDED_BELOW_RDP.load(Ordering::Acquire);
    let (main_level, _) = crate::macos_window_levels(always_on_top, menu_open, yielded);
    let _ = (NSNormalWindowLevel, NSFloatingWindowLevel, NSStatusWindowLevel);
    native.setLevel(main_level);
}

fn sync_companion_levels_on_main(
    app: &AppHandle,
    always_on_top: bool,
    panel_open_override: Option<bool>,
) {
    for label in COMPANION_PET_LABELS {
        if let Some(win) = app.get_webview_window(label) {
            let _ = with_native_window(&win, |_, native| {
                apply_main_window_level_on_main(app, native, always_on_top, panel_open_override);
            });
        }
    }
}

fn sync_main_level_on_main(app: &AppHandle, panel_open_override: Option<bool>) {
    let always_on_top = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.always_on_top)
        .unwrap_or(true);
    if let Some(main_win) = MAIN_WEBVIEW_WINDOW.get() {
        let _ = with_native_window(main_win, |_, native| {
            apply_main_window_level_on_main(app, native, always_on_top, panel_open_override);
        });
    } else if let Some(main_win) = app.get_webview_window("main") {
        let _ = with_native_window(&main_win, |_, native| {
            apply_main_window_level_on_main(app, native, always_on_top, panel_open_override);
        });
    }
    sync_companion_levels_on_main(app, always_on_top, panel_open_override);
    if app.state::<AppState>().visit_guest_open.load(Ordering::Acquire) {
        crate::visit_guest_window::enforce_stack_z_order_if_needed(app);
    }
}

fn order_window_relative_on_main(win: &WebviewWindow, other: &WebviewWindow, above: bool) {
    use objc2::msg_send;
    let Some(other_num) = with_native_window(other, |_, other_native| {
        if !other_native.isVisible() {
            return 0isize;
        }
        unsafe {
            let num: isize = msg_send![other_native, windowNumber];
            num
        }
    }) else {
        return;
    };
    if other_num <= 0 {
        return;
    }
    // NSWindowAbove = 1, NSWindowBelow = -1 (NSWindowOrderingMode : NSInteger).
    let mode: isize = if above { 1 } else { -1 };
    let _ = with_native_window(win, |_, native| {
        if !native.isVisible() {
            return;
        }
        unsafe {
            let _: () = msg_send![native, orderWindow: mode, relativeTo: other_num];
        }
    });
}

/// Orders `win` immediately above (`above == true`, `NSWindowAbove`) or immediately below
/// (`above == false`, `NSWindowBelow`) `other` via AppKit `[NSWindow orderWindow:relativeTo:]`.
pub fn order_window_relative(win: &WebviewWindow, other: &WebviewWindow, above: bool) {
    if MainThreadMarker::new().is_some() {
        order_window_relative_on_main(win, other, above);
        return;
    }
    let win_c = win.clone();
    let other_c = other.clone();
    let _ = win.app_handle().run_on_main_thread(move || {
        order_window_relative_on_main(&win_c, &other_c, above);
    });
}

/// Restores `"main"` back to `NSStatusWindowLevel` (when `always_on_top && !yielded_rdp` and
/// neither the side menu nor the wardrobe panel is currently open) after a panel closes (#168).
pub fn on_menu_closed(app: &AppHandle) {
    if MainThreadMarker::new().is_some() {
        sync_main_level_on_main(app, None);
        return;
    }
    if let Some(main_win) = MAIN_WEBVIEW_WINDOW.get() {
        let _ = app.run_on_main_thread(move || {
            sync_main_level_on_main(main_win.app_handle(), None);
        });
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        sync_main_level_on_main(&handle, None);
    });
}

fn read_logical_origin_on_main(
    win: &WebviewWindow,
    raw_ins: crate::bubble_headroom::BubbleInsetsLog,
) -> Option<(f64, f64)> {
    with_native_window(win, |_, native| {
        let frame = native.frame();
        let ins = crate::bubble_headroom::sanitize_log_insets_for_window(
            raw_ins,
            frame.size.width,
            frame.size.height,
        );
        (frame.origin.x + ins.left, frame.origin.y)
    })
}

/// Returns the current pet logical AppKit origin `(origin.x + bubble_left, origin.y)` for
/// DPI-independent persistence across mixed-DPI displays & macOS 26/27 restarts (#169).
pub fn current_logical_origin(window: &WebviewWindow) -> Option<(f64, f64)> {
    let raw_ins = crate::bubble_headroom::insets_log(window.app_handle());
    if let Some(main_win) = cached_main_if_same(window) {
        run_on_main_sync(main_win.app_handle(), move |_| {
            read_logical_origin_on_main(main_win, raw_ins)
        })
        .flatten()
    } else {
        let win = window.clone();
        run_on_main_sync(window.app_handle(), move |_| {
            read_logical_origin_on_main(&win, raw_ins)
        })
        .flatten()
    }
}

fn resize_anchored_on_main(
    win: &WebviewWindow,
    width: f64,
    height: f64,
    peek: &str,
) -> Option<(i32, i32, f64, f64)> {
    let app = win.app_handle();
    crate::bubble_headroom::collapse_for_resize_on_main_thread(app);
    let (preferred, should_show) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().unwrap();
        let paused = state.paused_guard.load(Ordering::Relaxed);
        (s.display_id.clone(), !crate::should_hide_desktop_pet(&s) && !paused)
    };
    let result = with_native_window(win, |mtm, native| {
        let size = NSSize::new(width.max(1.0), height.max(1.0));
        let old = native.frame();
        let connected = displays(mtm);
        let screen_pairs = collect_screen_rect_pairs(mtm);
        let target = if peek == "none" {
            if let Some(display) = preferred
                .as_deref()
                .and_then(|id| target_display(&connected, Some(id)))
            {
                bottom_right_frame(display.visible_frame, size)
            } else {
                let (nx, ny, nw, nh) = crate::macos_anchored_resize_frame(
                    (old.origin.x, old.origin.y, old.size.width, old.size.height),
                    size.width,
                    size.height,
                    peek,
                    &screen_pairs,
                );
                NSRect::new(NSPoint::new(nx, ny), NSSize::new(nw, nh))
            }
        } else {
            let (nx, ny, nw, nh) = crate::macos_anchored_resize_frame(
                (old.origin.x, old.origin.y, old.size.width, old.size.height),
                size.width,
                size.height,
                peek,
                &screen_pairs,
            );
            NSRect::new(NSPoint::new(nx, ny), NSSize::new(nw, nh))
        };
        native.setFrame_display(target, true);
        if should_show {
            native.orderFrontRegardless();
        }
        crate::invalidate_macos_window_geom_cache();
        let actual = native.frame();
        let pos = win.outer_position().ok();
        let (px, py) = pos
            .map(|p| (p.x, p.y))
            .unwrap_or((actual.origin.x.round() as i32, actual.origin.y.round() as i32));
        (px, py, actual.origin.x, actual.origin.y)
    });
    crate::bubble_headroom::notify_resize_settled(app);
    result
}

/// Atomically resizes `"main"` on the AppKit main thread in logical points, anchored to
/// bottom-right (or active Edge-Peek edge) and clamped onto connected screens so scale/layout
/// changes can NEVER push the pet off-screen or hide it on macOS 26/27 (#169).
/// Returns `Some((phys_x, phys_y, logical_origin_x, logical_origin_y))`.
pub fn resize_anchored(
    window: &WebviewWindow,
    width: f64,
    height: f64,
    peek_edge: &str,
) -> Option<(i32, i32, f64, f64)> {
    let peek = peek_edge.to_string();
    if let Some(main_win) = cached_main_if_same(window) {
        return run_on_main_sync(main_win.app_handle(), move |_| {
            resize_anchored_on_main(main_win, width, height, &peek)
        })
        .flatten();
    }
    let win = window.clone();
    run_on_main_sync(window.app_handle(), move |_| {
        resize_anchored_on_main(&win, width, height, &peek)
    })
    .flatten()
}

fn ensure_on_screen_on_main(
    win: &WebviewWindow,
    order_front: bool,
) -> Option<(i32, i32, f64, f64)> {
    let healed = with_native_window(win, |mtm, native| {
        let cur = native.frame();
        let screen_pairs = collect_screen_rect_pairs(mtm);
        let (hx, hy, hw, hh) = crate::macos_clamp_frame_to_screens(
            (cur.origin.x, cur.origin.y, cur.size.width, cur.size.height),
            &screen_pairs,
        );
        let moved = (hx - cur.origin.x).abs() > 0.5 || (hy - cur.origin.y).abs() > 0.5;
        if moved {
            native.setFrame_display(
                NSRect::new(NSPoint::new(hx, hy), NSSize::new(hw, hh)),
                true,
            );
            crate::invalidate_macos_window_geom_cache();
        }
        if order_front {
            native.orderFrontRegardless();
        }
        if moved {
            let actual = native.frame();
            let (px, py) = win
                .outer_position()
                .ok()
                .map(|p| (p.x, p.y))
                .unwrap_or((actual.origin.x.round() as i32, actual.origin.y.round() as i32));
            Some((px, py, actual.origin.x, actual.origin.y))
        } else {
            None
        }
    })
    .flatten();
    ensure_frontmost_app_watcher_on_main();
    ensure_display_sleep_watcher_on_main(win.app_handle());
    ensure_space_change_watcher_on_main();
    healed
}

/// Verifies `"main"` lies on at least one connected `NSScreen`; if corrupted or stranded on a
/// disconnected monitor, atomically moves it back onto a visible screen (#169, #104).
/// Returns `Some((phys_x, phys_y, logical_x, logical_y))` when healed.
pub fn ensure_on_screen(
    window: &WebviewWindow,
    order_front: bool,
) -> Option<(i32, i32, f64, f64)> {
    if let Some(main_win) = cached_main_if_same(window) {
        return run_on_main_sync(main_win.app_handle(), move |_| {
            ensure_on_screen_on_main(main_win, order_front)
        })
        .flatten();
    }
    let win = window.clone();
    run_on_main_sync(window.app_handle(), move |_| {
        ensure_on_screen_on_main(&win, order_front)
    })
    .flatten()
}

#[allow(clippy::too_many_arguments)]
fn setup_initial_window_on_main(
    win: &WebviewWindow,
    always_on_top: bool,
    yield_on_fullscreen: bool,
    should_show: bool,
    display_id: Option<String>,
    mac_origin: Option<(f64, f64)>,
    legacy_pos: Option<(i32, i32)>,
) -> Option<(i32, i32, f64, f64)> {
    let persist = with_native_window(win, |mtm, native| {
        // If `tauri.conf.json` created `"main"` already visible, atomically order it out
        // before setting `collectionBehavior` / `level` / frame so macOS 26 Tahoe WindowServer
        // registers the window fresh across all Spaces and fullscreen Spaces (#228).
        if native.isVisible() {
            native.orderOut(None);
        }
        apply_fullscreen_behavior_on_main(
            win.app_handle(),
            native,
            always_on_top,
            yield_on_fullscreen,
        );
        let size = native.frame().size;
        let connected = displays(mtm);
        let screen_pairs = collect_screen_rect_pairs(mtm);
        let mut needs_persist = false;

        if let Some(id) = display_id.as_deref() {
            if let Some(display) = target_display(&connected, Some(id)) {
                native.setFrame_display(bottom_right_frame(display.visible_frame, size), true);
            }
        } else if let Some((mx, my)) = mac_origin {
            let (hx, hy, hw, hh) = crate::macos_clamp_frame_to_screens(
                (mx, my, size.width, size.height),
                &screen_pairs,
            );
            if (hx - mx).abs() > 0.5 || (hy - my).abs() > 0.5 {
                needs_persist = true;
            }
            native.setFrame_display(
                NSRect::new(NSPoint::new(hx, hy), NSSize::new(hw, hh)),
                true,
            );
        } else if let Some((lx, ly)) = legacy_pos {
            let _ = win.set_position(tauri::PhysicalPosition::new(lx, ly));
            let cur = native.frame();
            let (hx, hy, hw, hh) = crate::macos_clamp_frame_to_screens(
                (cur.origin.x, cur.origin.y, cur.size.width, cur.size.height),
                &screen_pairs,
            );
            if (hx - cur.origin.x).abs() > 0.5 || (hy - cur.origin.y).abs() > 0.5 {
                native.setFrame_display(
                    NSRect::new(NSPoint::new(hx, hy), NSSize::new(hw, hh)),
                    true,
                );
            }
            // Always migrate legacy PhysicalPosition into DPI-independent mac_origin_x/y.
            needs_persist = true;
        } else if let Some(display) = target_display(&connected, None) {
            native.setFrame_display(bottom_right_frame(display.visible_frame, size), true);
        }

        if should_show {
            native.orderFrontRegardless();
        }
        crate::invalidate_macos_window_geom_cache();

        if needs_persist {
            let actual = native.frame();
            let (px, py) = win
                .outer_position()
                .ok()
                .map(|p| (p.x, p.y))
                .unwrap_or((actual.origin.x.round() as i32, actual.origin.y.round() as i32));
            Some((px, py, actual.origin.x, actual.origin.y))
        } else {
            None
        }
    })
    .flatten();

    // Install workspace observers strictly AFTER collectionBehavior / orderFrontRegardless
    // so `NSWorkspace::sharedWorkspace()` initialization never races initial window setup (#228).
    ensure_frontmost_app_watcher_on_main();
    ensure_display_sleep_watcher_on_main(win.app_handle());
    ensure_space_change_watcher_on_main();
    persist
}

/// Synchronously configures `"main"` at startup on macOS: registers the zero-clone window cache,
/// bounces an already-visible startup window through `orderOut` before applying `collectionBehavior`
/// / `level` / frame so macOS 26 Tahoe WindowServer registers Space & fullscreen affinity fresh,
/// restores pinned display / DPI-independent `mac_origin` / legacy `(x, y)` with automatic
/// off-screen self-heal, orders front when visible, and installs workspace watchers afterwards
/// (#228, #169, #161, #104).
pub fn setup_initial_window(
    window: &WebviewWindow,
    settings: &crate::config::AppSettings,
    should_show: bool,
) -> Option<(i32, i32, f64, f64)> {
    // Register `"main"` once at startup (single clone) so subsequent hot paths stay zero-clone.
    register_main_window(window.clone());
    set_pet_should_be_visible(should_show);

    let always_on_top = settings.always_on_top;
    let yield_on_fullscreen = settings.yield_on_fullscreen;
    PET_ALWAYS_ON_TOP.store(always_on_top, Ordering::Release);
    PET_YIELD_ON_FULLSCREEN.store(yield_on_fullscreen, Ordering::Release);

    let display_id = settings.display_id.clone();
    let mac_origin = settings.mac_origin_x.zip(settings.mac_origin_y);
    let legacy_pos = settings.x.zip(settings.y);

    if let Some(main_win) = cached_main_if_same(window) {
        run_on_main_sync(main_win.app_handle(), move |_| {
            setup_initial_window_on_main(
                main_win,
                always_on_top,
                yield_on_fullscreen,
                should_show,
                display_id,
                mac_origin,
                legacy_pos,
            )
        })
        .flatten()
    } else {
        let win = window.clone();
        run_on_main_sync(window.app_handle(), move |_| {
            setup_initial_window_on_main(
                &win,
                always_on_top,
                yield_on_fullscreen,
                should_show,
                display_id,
                mac_origin,
                legacy_pos,
            )
        })
        .flatten()
    }
}

pub fn resize_pinned(window: &WebviewWindow, width: f64, height: f64) {
    let _ = resize_anchored(window, width, height, "none");
}

pub fn is_at_display_corner(window: &WebviewWindow, preferred: &str) -> bool {
    let raw_ins = crate::bubble_headroom::insets_log(window.app_handle());
    with_native_window(window, |mtm, native| {
        let connected = displays(mtm);
        let Some(display) = target_display(&connected, Some(preferred)) else {
            return true;
        };
        let frame = native.frame();
        let ins = crate::bubble_headroom::sanitize_log_insets_for_window(
            raw_ins,
            frame.size.width,
            frame.size.height,
        );
        let pet_size = NSSize::new(
            (frame.size.width - ins.left - ins.right).max(1.0),
            (frame.size.height - ins.top).max(1.0),
        );
        let pet_origin_x = frame.origin.x + ins.left;
        let expected = bottom_right_frame(display.visible_frame, pet_size).origin;
        (pet_origin_x - expected.x).abs() <= 1.0 && (frame.origin.y - expected.y).abs() <= 1.0
    })
    .unwrap_or(true)
}

fn apply_fullscreen_behavior_on_main(
    app: &AppHandle,
    native: &NSWindow,
    always_on_top: bool,
    yield_on_fullscreen: bool,
) {
    PET_ALWAYS_ON_TOP.store(always_on_top, Ordering::Release);
    PET_YIELD_ON_FULLSCREEN.store(yield_on_fullscreen, Ordering::Release);
    if !always_on_top {
        // Clear any lingering Remote Desktop / fullscreen-game yield flag when always-on-top is
        // disabled so re-enabling always-on-top later never stays stuck at NSNormalWindowLevel.
        YIELDED_BELOW_RDP.store(false, Ordering::Release);
    }
    // Accessory apps can otherwise hide windows on deactivation; keep the desktop pet visible (#228).
    native.setHidesOnDeactivate(false);

    let next_bits = crate::apply_macos_collection_behavior_bits(
        native.collectionBehavior().bits(),
        always_on_top,
        yield_on_fullscreen,
        objc2::available!(macos = 13.0),
    );
    native.setCollectionBehavior(Behavior::from_bits_retain(next_bits));
    apply_main_window_level_on_main(app, native, always_on_top, None);
}

pub fn configure_fullscreen(window: &WebviewWindow, always_on_top: bool, yield_on_fullscreen: bool) {
    PET_ALWAYS_ON_TOP.store(always_on_top, Ordering::Release);
    PET_YIELD_ON_FULLSCREEN.store(yield_on_fullscreen, Ordering::Release);
    if MainThreadMarker::new().is_some() {
        let _ = with_native_window(window, |_, native| {
            apply_fullscreen_behavior_on_main(
                window.app_handle(),
                native,
                always_on_top,
                yield_on_fullscreen,
            );
        });
        return;
    }
    if let Some(main_win) = cached_main_if_same(window) {
        let _ = main_win.run_on_main_thread(move || {
            let _ = with_native_window(main_win, |_, native| {
                apply_fullscreen_behavior_on_main(
                    main_win.app_handle(),
                    native,
                    always_on_top,
                    yield_on_fullscreen,
                );
            });
        });
        return;
    }
    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = with_native_window(&win_clone, |_, native| {
            apply_fullscreen_behavior_on_main(
                win_clone.app_handle(),
                native,
                always_on_top,
                yield_on_fullscreen,
            );
        });
    });
}

/// Event-driven snapshot of the frontmost macOS application maintained exclusively on the main
/// thread via `NSWorkspaceDidActivateApplicationNotification` (#161).
/// Eliminates hundreds of thousands of non-thread-safe background `NSWorkspace.frontmostApplication`
/// calls across `privacy.rs`, `game_detect.rs`, and the hit-test loop.
#[derive(Clone, Debug, Default)]
pub struct MacFrontmostApp {
    pub pid: i32,
    pub bundle_id: String,
    pub localized_name: String,
}

static FRONTMOST_PID: AtomicI32 = AtomicI32::new(0);
static FRONTMOST_WATCHER_STARTED: AtomicBool = AtomicBool::new(false);
static FRONTMOST_APP_CACHE: OnceLock<RwLock<MacFrontmostApp>> = OnceLock::new();
static DISPLAY_SLEEPING: AtomicBool = AtomicBool::new(false);
static DISPLAY_SLEEP_WATCHER_STARTED: AtomicBool = AtomicBool::new(false);
static DISPLAY_SLEEP_TRACKER: std::sync::Mutex<crate::MacDisplaySleepTracker> =
    std::sync::Mutex::new(crate::MacDisplaySleepTracker::new());

/// Lock-free O(1) check of whether macOS displays are asleep or the user session is locked (#161).
#[inline]
pub fn is_display_sleeping() -> bool {
    DISPLAY_SLEEPING.load(Ordering::Acquire)
}

fn apply_display_sleep_transition(
    app: &AppHandle,
    update: impl FnOnce(&mut crate::MacDisplaySleepTracker) -> Option<bool>,
) {
    let transition = DISPLAY_SLEEP_TRACKER
        .lock()
        .ok()
        .and_then(|mut guard| update(&mut guard));
    let Some(sleeping) = transition else {
        return;
    };
    DISPLAY_SLEEPING.store(sleeping, Ordering::Release);
    let _ = app.emit_to("main", "kuro-display-sleep", sleeping);
    if sleeping {
        trim_idle_memory(app, true);
    }
}

/// Observes macOS display sleep, system sleep, fast-user-switch, and lock-screen
/// (`com.apple.screenIsLocked` / `com.apple.screenIsUnlocked`) transitions so background watchers
/// and the WebView render loop suspend immediately at 0 FPS and release idle caches whenever the
/// screen is off or locked, without falsely waking while still on the lock screen (#161).
pub fn ensure_display_sleep_watcher_on_main(app: &AppHandle) {
    use objc2::msg_send;
    use objc2::runtime::AnyClass;

    if DISPLAY_SLEEP_WATCHER_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    let shared_app = std::sync::Arc::new(app.clone());
    let app_screens_sleep = std::sync::Arc::clone(&shared_app);
    let app_system_sleep = std::sync::Arc::clone(&shared_app);
    let app_session_resign = std::sync::Arc::clone(&shared_app);
    let app_screens_wake = std::sync::Arc::clone(&shared_app);
    let app_system_wake = std::sync::Arc::clone(&shared_app);
    let app_session_active = std::sync::Arc::clone(&shared_app);
    let app_screen_lock = std::sync::Arc::clone(&shared_app);
    let app_screen_unlock = shared_app;
    objc2::rc::autoreleasepool(|_| {
        let center = NSWorkspace::sharedWorkspace().notificationCenter();
        let screens_sleep = NSString::from_str("NSWorkspaceScreensDidSleepNotification");
        let will_sleep = NSString::from_str("NSWorkspaceWillSleepNotification");
        let session_resign = NSString::from_str("NSWorkspaceSessionDidResignActiveNotification");
        let screens_wake = NSString::from_str("NSWorkspaceScreensDidWakeNotification");

        let on_screens_sleep = RcBlock::new(move |_: NonNull<NSNotification>| {
            apply_display_sleep_transition(&app_screens_sleep, |tr| tr.on_screens_sleep());
        });
        let on_system_sleep = RcBlock::new(move |_: NonNull<NSNotification>| {
            apply_display_sleep_transition(&app_system_sleep, |tr| tr.on_system_sleep());
        });
        let on_session_resign = RcBlock::new(move |_: NonNull<NSNotification>| {
            apply_display_sleep_transition(&app_session_resign, |tr| tr.on_session_resign());
        });
        let on_screens_wake = RcBlock::new(move |_: NonNull<NSNotification>| {
            apply_display_sleep_transition(&app_screens_wake, |tr| tr.on_screens_wake());
        });
        let on_system_wake = RcBlock::new(move |_: NonNull<NSNotification>| {
            apply_display_sleep_transition(&app_system_wake, |tr| tr.on_system_wake());
        });
        let on_session_active = RcBlock::new(move |_: NonNull<NSNotification>| {
            apply_display_sleep_transition(&app_session_active, |tr| tr.on_session_become_active());
        });
        let on_screen_lock = RcBlock::new(move |_: NonNull<NSNotification>| {
            apply_display_sleep_transition(&app_screen_lock, |tr| tr.on_screen_lock());
        });
        let on_screen_unlock = RcBlock::new(move |_: NonNull<NSNotification>| {
            apply_display_sleep_transition(&app_screen_unlock, |tr| tr.on_screen_unlock());
        });
        // NSWorkspace & NSDistributedNotificationCenter retain these observers for the app's lifetime.
        unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(&*screens_sleep),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &on_screens_sleep,
            );
            center.addObserverForName_object_queue_usingBlock(
                Some(&*will_sleep),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &on_system_sleep,
            );
            center.addObserverForName_object_queue_usingBlock(
                Some(&*session_resign),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &on_session_resign,
            );
            center.addObserverForName_object_queue_usingBlock(
                Some(&*screens_wake),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &on_screens_wake,
            );
            center.addObserverForName_object_queue_usingBlock(
                Some(NSWorkspaceDidWakeNotification),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &on_system_wake,
            );
            center.addObserverForName_object_queue_usingBlock(
                Some(NSWorkspaceSessionDidBecomeActiveNotification),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &on_session_active,
            );
            if let Some(dist_cls) = AnyClass::get(c"NSDistributedNotificationCenter") {
                let dist_ptr: *const NSNotificationCenter = msg_send![dist_cls, defaultCenter];
                if let Some(dist_center) = dist_ptr.as_ref() {
                    let screen_locked = NSString::from_str("com.apple.screenIsLocked");
                    let screen_unlocked = NSString::from_str("com.apple.screenIsUnlocked");
                    dist_center.addObserverForName_object_queue_usingBlock(
                        Some(&*screen_locked),
                        None,
                        Some(&NSOperationQueue::mainQueue()),
                        &on_screen_lock,
                    );
                    dist_center.addObserverForName_object_queue_usingBlock(
                        Some(&*screen_unlocked),
                        None,
                        Some(&NSOperationQueue::mainQueue()),
                        &on_screen_unlock,
                    );
                }
            }
        }
    });
}

/// Observes `NSWorkspaceActiveSpaceDidChangeNotification` on the main queue and self-heals
/// macOS 26 Tahoe WindowServer regressions where `"main"` loses Space/fullscreen affinity
/// despite `CanJoinAllSpaces | Stationary | FullScreenAuxiliary | CanJoinAllApplications` (#228).
pub fn ensure_space_change_watcher_on_main() {
    if SPACE_WATCHER_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    objc2::rc::autoreleasepool(|_| {
        let center = NSWorkspace::sharedWorkspace().notificationCenter();
        let space_changed = NSString::from_str("NSWorkspaceActiveSpaceDidChangeNotification");
        let on_space_change = RcBlock::new(move |_: NonNull<NSNotification>| {
            objc2::rc::autoreleasepool(|_| {
                if !PET_SHOULD_BE_VISIBLE.load(Ordering::Acquire) || is_display_sleeping() {
                    return;
                }
                let on_top = PET_ALWAYS_ON_TOP.load(Ordering::Acquire);
                let yield_fs = PET_YIELD_ON_FULLSCREEN.load(Ordering::Acquire);
                if !on_top || yield_fs {
                    return;
                }
                let Some(main_win) = MAIN_WEBVIEW_WINDOW.get() else {
                    return;
                };
                let app = main_win.app_handle();
                let (visit_open, aq_open) = {
                    let state = app.state::<AppState>();
                    if state.paused_guard.load(Ordering::Acquire)
                        || state.dragging.load(Ordering::Acquire)
                    {
                        return;
                    }
                    (
                        state.visit_guest_open.load(Ordering::Acquire),
                        state.aquarium_open.load(Ordering::Acquire),
                    )
                };
                let now_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                let prev_ms = LAST_SPACE_BOUNCE_MS.load(Ordering::Relaxed);
                let can_bounce = now_ms.saturating_sub(prev_ms) >= 1_000;
                let mut did_bounce = false;
                let _ = with_native_window(main_win, |_, native| {
                    if native.isOnActiveSpace() {
                        return;
                    }
                    apply_fullscreen_behavior_on_main(app, native, on_top, yield_fs);
                    native.orderFrontRegardless();
                    if !native.isOnActiveSpace() && can_bounce {
                        did_bounce = true;
                        native.orderOut(None);
                        apply_fullscreen_behavior_on_main(app, native, on_top, yield_fs);
                        native.orderFrontRegardless();
                    }
                });
                for (is_open, label) in [(visit_open, "visit-guest"), (aq_open, "aquarium")] {
                    if !is_open {
                        continue;
                    }
                    if let Some(comp_win) = app.get_webview_window(label) {
                        let _ = with_native_window(&comp_win, |_, native| {
                            if native.isOnActiveSpace() {
                                return;
                            }
                            apply_fullscreen_behavior_on_main(app, native, on_top, yield_fs);
                            native.orderFrontRegardless();
                            if !native.isOnActiveSpace() && can_bounce {
                                did_bounce = true;
                                native.orderOut(None);
                                apply_fullscreen_behavior_on_main(app, native, on_top, yield_fs);
                                native.orderFrontRegardless();
                            }
                        });
                    }
                }
                if did_bounce {
                    LAST_SPACE_BOUNCE_MS.store(now_ms, Ordering::Relaxed);
                }
                if visit_open {
                    crate::visit_guest_window::enforce_stack_z_order_if_needed(app);
                }
            });
        });
        // NSWorkspace's notification center retains this observer for the app's lifetime.
        unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(&*space_changed),
                None,
                Some(&NSOperationQueue::mainQueue()),
                &on_space_change,
            );
        }
    });
}

fn frontmost_app_store() -> &'static RwLock<MacFrontmostApp> {
    FRONTMOST_APP_CACHE.get_or_init(|| RwLock::new(MacFrontmostApp::default()))
}

unsafe fn store_frontmost_app_from_objc(app: *mut objc2::runtime::AnyObject) {
    use objc2::msg_send;

    if app.is_null() {
        return;
    }
    let pid: i32 = msg_send![app, processIdentifier];
    let bid_obj: *const NSString = msg_send![app, bundleIdentifier];
    let name_obj: *const NSString = msg_send![app, localizedName];
    let bundle_id = if !bid_obj.is_null() {
        (*bid_obj).to_string()
    } else {
        String::new()
    };
    let localized_name = if !name_obj.is_null() {
        (*name_obj).to_string()
    } else {
        String::new()
    };
    FRONTMOST_PID.store(pid, Ordering::Release);
    if let Ok(mut guard) = frontmost_app_store().write() {
        guard.pid = pid;
        guard.bundle_id = bundle_id;
        guard.localized_name = localized_name;
    }
}

fn refresh_frontmost_app_from_workspace_on_main() {
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject};

    autoreleasepool(|_| unsafe {
        let Some(cls) = AnyClass::get(c"NSWorkspace") else {
            return;
        };
        let ws: *mut AnyObject = msg_send![cls, sharedWorkspace];
        if ws.is_null() {
            return;
        }
        let app: *mut AnyObject = msg_send![ws, frontmostApplication];
        store_frontmost_app_from_objc(app);
    });
}

fn update_frontmost_cache_from_notification(notif: NonNull<NSNotification>) {
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject};

    autoreleasepool(|_| unsafe {
        let n: *const AnyObject = notif.as_ptr().cast();
        let user_info: *mut AnyObject = msg_send![n, userInfo];
        let mut app: *mut AnyObject = core::ptr::null_mut();
        if !user_info.is_null() {
            let key = NSString::from_str("NSWorkspaceApplicationKey");
            app = msg_send![user_info, objectForKey: &*key];
        }
        if app.is_null() {
            if let Some(cls) = AnyClass::get(c"NSWorkspace") {
                let ws: *mut AnyObject = msg_send![cls, sharedWorkspace];
                if !ws.is_null() {
                    app = msg_send![ws, frontmostApplication];
                }
            }
        }
        store_frontmost_app_from_objc(app);
    });
}

/// Registers a single main-thread `NSWorkspace` observer that keeps `cached_frontmost_pid()`
/// and `cached_frontmost_app()` fresh with zero background polling.
pub fn ensure_frontmost_app_watcher_on_main() {
    if FRONTMOST_WATCHER_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    refresh_frontmost_app_from_workspace_on_main();
    objc2::rc::autoreleasepool(|_| {
        let center = NSWorkspace::sharedWorkspace().notificationCenter();
        let activate_name = NSString::from_str("NSWorkspaceDidActivateApplicationNotification");
        let observer = RcBlock::new(|notif: NonNull<NSNotification>| {
            update_frontmost_cache_from_notification(notif);
        });
        // NSWorkspace's notification center retains this observer for the lifetime of the app.
        unsafe {
            for name in [
                &*activate_name,
                NSWorkspaceDidWakeNotification,
                NSWorkspaceSessionDidBecomeActiveNotification,
            ] {
                center.addObserverForName_object_queue_usingBlock(
                    Some(name),
                    None,
                    Some(&NSOperationQueue::mainQueue()),
                    &observer,
                );
            }
        }
    });
}

/// Lock-free O(1) read of the frontmost macOS application's PID.
#[inline]
pub fn cached_frontmost_pid() -> i32 {
    FRONTMOST_PID.load(Ordering::Acquire)
}

/// Cheap thread-safe read of the cached frontmost macOS application's PID, bundle ID, and name.
pub fn cached_frontmost_app() -> MacFrontmostApp {
    frontmost_app_store()
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

fn read_main_window_geom_on_main(win: &WebviewWindow) -> Option<(bool, f64, i32, i32, u32, u32)> {
    let visible = win.is_visible().unwrap_or(false);
    if !visible {
        return Some((false, 1.0, 0, 0, 1, 1));
    }
    let sf = win.scale_factor().unwrap_or(1.0);
    let pos = win.outer_position().ok()?;
    let size = win.outer_size().ok()?;
    Some((true, sf, pos.x, pos.y, size.width, size.height))
}

/// Queries `(visible, scale_factor, outer_x, outer_y, outer_w, outer_h)` in a single main-thread
/// hop wrapped in an `autoreleasepool` so background loops never issue 4 separate cross-thread
/// Tauri window round-trips, leak autoreleased AppKit objects, or clone `tao::Proxy` (#161).
pub fn query_main_window_geom(window: &WebviewWindow) -> Option<(bool, f64, i32, i32, u32, u32)> {
    if let Some(main_win) = cached_main_if_same(window) {
        run_on_main_sync(main_win.app_handle(), move |_| {
            read_main_window_geom_on_main(main_win)
        })
        .flatten()
    } else {
        let win = window.clone();
        run_on_main_sync(window.app_handle(), move |_| {
            read_main_window_geom_on_main(&win)
        })
        .flatten()
    }
}

/// Checks whether the frontmost macOS application is a Remote Desktop / screen-sharing client
/// so KuroCat can temporarily yield beneath it without hiding (#40 cross-platform parity).
pub fn frontmost_is_remote_desktop() -> bool {
    let front = cached_frontmost_app();
    if front.pid <= 0 {
        return false;
    }
    crate::macos_is_remote_desktop_app(&front.bundle_id, &front.localized_name)
}

#[repr(C)]
#[derive(Clone, Copy, Debug)]
struct CgPoint {
    x: f64,
    y: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug)]
struct CgSize {
    width: f64,
    height: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug)]
struct CgRect {
    origin: CgPoint,
    size: CgSize,
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGGetActiveDisplayList(
        max_displays: u32,
        active_displays: *mut u32,
        display_count: *mut u32,
    ) -> i32;
    fn CGDisplayBounds(display: u32) -> CgRect;
    fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> *const core::ffi::c_void;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
    fn CFRelease(cf: *const core::ffi::c_void);
}

extern "C" {
    fn malloc_zone_pressure_relief(zone: *mut core::ffi::c_void, goal: usize) -> usize;
}

struct CfRefGuard(*const core::ffi::c_void);
impl Drop for CfRefGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { CFRelease(self.0) };
        }
    }
}

unsafe fn cg_dict_i32(dict: *mut objc2::runtime::AnyObject, key_str: &str) -> Option<i32> {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    let key = NSString::from_str(key_str);
    let val: *mut AnyObject = msg_send![dict, objectForKey: &*key];
    if val.is_null() {
        return None;
    }
    let n: i32 = msg_send![val, intValue];
    Some(n)
}

unsafe fn cg_dict_f64(dict: *mut objc2::runtime::AnyObject, key_str: &str) -> Option<f64> {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    let key = NSString::from_str(key_str);
    let val: *mut AnyObject = msg_send![dict, objectForKey: &*key];
    if val.is_null() {
        return None;
    }
    let v: f64 = msg_send![val, doubleValue];
    Some(v)
}

unsafe fn cg_window_bounds(dict: *mut objc2::runtime::AnyObject) -> Option<(f64, f64, f64, f64)> {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;
    let key = NSString::from_str("kCGWindowBounds");
    let bounds: *mut AnyObject = msg_send![dict, objectForKey: &*key];
    if bounds.is_null() {
        return None;
    }
    let x = cg_dict_f64(bounds, "X")?;
    let y = cg_dict_f64(bounds, "Y")?;
    let w = cg_dict_f64(bounds, "Width")?;
    let h = cg_dict_f64(bounds, "Height")?;
    Some((x, y, w, h))
}

/// Checks whether the frontmost macOS application is an active game running in fullscreen
/// (covering the full bounds of an active display) so KuroCat yields smoothly beneath Metal /
/// exclusive fullscreen games just like Windows `QUNS_RUNNING_D3D_FULL_SCREEN` & Linux X11.
pub fn frontmost_is_fullscreen_game() -> bool {
    if !crate::game_detect::is_game_active() {
        return false;
    }
    let fg_pid = cached_frontmost_pid();
    if fg_pid <= 0 || fg_pid as u32 == std::process::id() {
        return false;
    }
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::AnyObject;

    const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1 << 0;
    const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;

    autoreleasepool(|_| unsafe {
        let mut disp_ids = [0u32; 16];
        let mut disp_count = 0u32;
        if CGGetActiveDisplayList(disp_ids.len() as u32, disp_ids.as_mut_ptr(), &mut disp_count)
            != 0
            || disp_count == 0
        {
            return false;
        }
        let disp_bounds: Vec<CgRect> = disp_ids[..(disp_count as usize).min(disp_ids.len())]
            .iter()
            .map(|&id| CGDisplayBounds(id))
            .collect();

        let raw_list = CGWindowListCopyWindowInfo(
            K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
            0,
        );
        if raw_list.is_null() {
            return false;
        }
        let _guard = CfRefGuard(raw_list);
        let arr = raw_list as *mut AnyObject;
        let count: usize = msg_send![arr, count];
        for idx in 0..count {
            let dict: *mut AnyObject = msg_send![arr, objectAtIndex: idx];
            if dict.is_null() {
                continue;
            }
            if cg_dict_i32(dict, "kCGWindowOwnerPID") != Some(fg_pid) {
                continue;
            }
            let layer = cg_dict_i32(dict, "kCGWindowLayer").unwrap_or(-1);
            if layer != 0 {
                continue;
            }
            let Some((wx, wy, ww, wh)) = cg_window_bounds(dict) else {
                continue;
            };
            for db in &disp_bounds {
                if (wx - db.origin.x).abs() <= 4.0
                    && (wy - db.origin.y).abs() <= 4.0
                    && ww >= db.size.width - 4.0
                    && wh >= db.size.height - 4.0
                {
                    return true;
                }
            }
        }
        false
    })
}

/// Returns `true` when the topmost visible non-transparent macOS window at Quartz point `(px, py)`
/// belongs to KuroCat's own process, preventing unfocused click/drag fallbacks from firing through
/// overlapping apps or popups (matching Windows `win_point_belongs_to_pet`).
pub fn point_belongs_to_pet(px: f64, py: f64) -> bool {
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::AnyObject;

    const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1 << 0;
    const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;

    let self_pid = std::process::id() as i32;
    autoreleasepool(|_| unsafe {
        let raw_list = CGWindowListCopyWindowInfo(
            K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
            0,
        );
        if raw_list.is_null() {
            return true;
        }
        let _guard = CfRefGuard(raw_list);
        let arr = raw_list as *mut AnyObject;
        let count: usize = msg_send![arr, count];
        for idx in 0..count {
            let dict: *mut AnyObject = msg_send![arr, objectAtIndex: idx];
            if dict.is_null() {
                continue;
            }
            let alpha = cg_dict_f64(dict, "kCGWindowAlpha").unwrap_or(1.0);
            if alpha <= 0.01 {
                continue;
            }
            let layer = cg_dict_i32(dict, "kCGWindowLayer").unwrap_or(0);
            // Skip desktop/wallpaper layers (< 0) and WindowServer cursor/shield overlays (>= 1000)
            // while respecting normal apps (0), floating/modal/IME/menubar/popup layers (0..=200).
            if !(0..=200).contains(&layer) {
                continue;
            }
            let Some((wx, wy, ww, wh)) = cg_window_bounds(dict) else {
                continue;
            };
            if ww <= 1.0 || wh <= 1.0 {
                continue;
            }
            if px >= wx && px <= wx + ww && py >= wy && py <= wy + wh {
                return cg_dict_i32(dict, "kCGWindowOwnerPID") == Some(self_pid);
            }
        }
        false
    })
}

/// Configures zero-budget `NSURLCache` caps on macOS startup since all KuroCat assets are
/// served from embedded `tauri://localhost` resources rather than HTTP caches (#161).
pub fn apply_webview_low_memory(_window: &WebviewWindow) {
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject};

    autoreleasepool(|_| unsafe {
        if let Some(cls) = AnyClass::get(c"NSURLCache") {
            let cache: *mut AnyObject = msg_send![cls, sharedURLCache];
            if !cache.is_null() {
                let _: () = msg_send![cache, setMemoryCapacity: 0usize];
                let _: () = msg_send![cache, setDiskCapacity: 0usize];
                let _: () = msg_send![cache, removeAllCachedResponses];
            }
        }
    });
}

/// Posts a benign `NSEventTypeApplicationDefined` marker event to `NSApplication` so an unfocused
/// `ActivationPolicy::Accessory` app exits `nextEventMatchingMask:` once and drains its outer
/// main-thread `@autoreleasepool` during long idle stretches (#161).
unsafe fn drain_main_appkit_autorelease_pool_on_main(mtm: MainThreadMarker) {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};

    let Some(ev_cls) = AnyClass::get(c"NSEvent") else {
        return;
    };
    let dummy_event: *mut AnyObject = msg_send![
        ev_cls,
        otherEventWithType: 15usize, // NSEventTypeApplicationDefined
        location: NSPoint::new(0.0, 0.0),
        modifierFlags: 0usize,
        timestamp: 0.0f64,
        windowNumber: 0isize,
        context: core::ptr::null::<AnyObject>(),
        subtype: 0i16,
        data1: 0x4B43_5452isize, // "KCTR"
        data2: 0isize
    ];
    if !dummy_event.is_null() {
        let app = NSApplication::sharedApplication(mtm);
        let _: () = msg_send![&*app, postEvent: dummy_event, atStart: false];
    }
}

/// Purges ONLY WebKit's memory & disk caches (`WKWebsiteDataTypeMemoryCache` /
/// `WKWebsiteDataTypeDiskCache`) across `WebContent` / `GPU` / `Networking` child processes,
/// strictly preserving `localStorage` user UI state (#161).
unsafe fn purge_webkit_caches_on_main() {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject};

    let Some(store_cls) = AnyClass::get(c"WKWebsiteDataStore") else {
        return;
    };
    let store: *mut AnyObject = msg_send![store_cls, defaultDataStore];
    if store.is_null() {
        return;
    }
    let Some(set_cls) = AnyClass::get(c"NSMutableSet") else {
        return;
    };
    let set: *mut AnyObject = msg_send![set_cls, setWithCapacity: 2usize];
    if set.is_null() {
        return;
    }
    let mem_key = NSString::from_str("WKWebsiteDataTypeMemoryCache");
    let disk_key = NSString::from_str("WKWebsiteDataTypeDiskCache");
    let _: () = msg_send![set, addObject: &*mem_key];
    let _: () = msg_send![set, addObject: &*disk_key];

    let Some(date_cls) = AnyClass::get(c"NSDate") else {
        return;
    };
    let epoch: *mut AnyObject = msg_send![date_cls, dateWithTimeIntervalSince1970: 0.0f64];
    if epoch.is_null() {
        return;
    }
    let handler = RcBlock::new(|| {});
    let _: () = msg_send![
        store,
        removeDataOfTypes: set,
        modifiedSince: epoch,
        completionHandler: &*handler
    ];
}

/// Releases cold malloc pages, drains the main-thread AppKit autorelease pool (crucial for
/// unfocused `Accessory` apps that receive no `NSEvent`s for hours), clears `NSURLCache`, and
/// periodically purges WebKit memory/disk caches across helper processes (#161).
pub fn trim_idle_memory(app: &AppHandle, force: bool) {
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject};
    use std::time::{SystemTime, UNIX_EPOCH};

    static LAST_TRIM_MS: AtomicU64 = AtomicU64::new(0);
    static LAST_WK_PURGE_MS: AtomicU64 = AtomicU64::new(0);
    const WK_PURGE_INTERVAL_MS: u64 = 300_000; // 5 minutes unless forced

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let prev = LAST_TRIM_MS.load(Ordering::Relaxed);
    if !force && now_ms.saturating_sub(prev) < 8_000 {
        return;
    }
    LAST_TRIM_MS.store(now_ms, Ordering::Relaxed);

    let prev_wk = LAST_WK_PURGE_MS.load(Ordering::Relaxed);
    let should_purge_wk = force || now_ms.saturating_sub(prev_wk) >= WK_PURGE_INTERVAL_MS;
    if should_purge_wk {
        LAST_WK_PURGE_MS.store(now_ms, Ordering::Relaxed);
    }

    let _ = app.run_on_main_thread(move || {
        autoreleasepool(|_| unsafe {
            if let Some(cls) = AnyClass::get(c"NSURLCache") {
                let cache: *mut AnyObject = msg_send![cls, sharedURLCache];
                if !cache.is_null() {
                    let _: () = msg_send![cache, removeAllCachedResponses];
                }
            }
            if should_purge_wk {
                purge_webkit_caches_on_main();
            }
            if let Some(mtm) = MainThreadMarker::new() {
                drain_main_appkit_autorelease_pool_on_main(mtm);
            }
        });
    });

    if MainThreadMarker::new().is_none() {
        // Give the main run loop a beat to dequeue the dummy event and drain its outer pool
        // before handing empty malloc magazine pages back to macOS.
        std::thread::sleep(Duration::from_millis(120));
    }
    autoreleasepool(|_| unsafe {
        let _ = malloc_zone_pressure_relief(core::ptr::null_mut(), 0);
    });
}

fn sync_rdp_yield_level_on_main(win: &WebviewWindow) {
    let app = win.app_handle();
    let always_on_top = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|s| s.always_on_top)
        .unwrap_or(true);
    let _ = with_native_window(win, |_, native| {
        apply_main_window_level_on_main(app, native, always_on_top, None);
    });
    sync_companion_levels_on_main(app, always_on_top, None);
    if app.state::<AppState>().visit_guest_open.load(Ordering::Acquire) {
        crate::visit_guest_window::enforce_stack_z_order_if_needed(app);
    }
}

/// Smoothly yields KuroCat from `NSStatusWindowLevel` down to `NSNormalWindowLevel` while a
/// Remote Desktop app is active, then restores the appropriate level when switching away (#40, #168).
pub fn set_yielded_below_remote_desktop(window: &WebviewWindow, yielded: bool) {
    YIELDED_BELOW_RDP.store(yielded, Ordering::Release);
    if let Some(main_win) = cached_main_if_same(window) {
        let _ = main_win.run_on_main_thread(move || sync_rdp_yield_level_on_main(main_win));
        return;
    }
    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || sync_rdp_yield_level_on_main(&win_clone));
}

static DISPLAY_WATCHER_STARTED: AtomicBool = AtomicBool::new(false);

pub fn ensure_display_watcher(app: &AppHandle) {
    if DISPLAY_WATCHER_STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    let handle = app.clone();
    let observer = RcBlock::new(move |_: NonNull<NSNotification>| {
        restore_pinned_position(&handle);
        let _ = refresh_menu(&handle);
    });
    // The notification center retains the observer for the lifetime of the app.
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSApplicationDidChangeScreenParametersNotification),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &observer,
        );
    }
}

pub fn create_display_menu(app: &AppHandle) -> tauri::Result<Submenu<tauri::Wry>> {
    let lang = app.state::<AppState>().settings.lock().unwrap().language.clone();
    let menu = Submenu::with_id(
        app,
        "mac_display_menu",
        crate::i18n::t(&lang, "tray.display_menu"),
        true,
    )?;
    if let Some(existing) = app.try_state::<DisplayMenu>() {
        *existing.0.lock().unwrap() = menu.clone();
    } else {
        app.manage(DisplayMenu(std::sync::Mutex::new(menu.clone())));
    }
    refresh_menu(app)?;
    ensure_display_watcher(app);
    Ok(menu)
}

pub fn refresh_menu(app: &AppHandle) -> tauri::Result<()> {
    let Some(menu_state) = app.try_state::<DisplayMenu>() else {
        return Ok(());
    };
    let menu = menu_state.0.lock().unwrap().clone();
    let Some(mtm) = MainThreadMarker::new() else {
        return Ok(());
    };
    let (preferred, lang) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().unwrap();
        (s.display_id.clone(), s.language.clone())
    };
    let connected = displays(mtm);
    let selected = preferred
        .as_deref()
        .and_then(|id| target_display(&connected, Some(id)));

    for index in (0..menu.items()?.len()).rev() {
        menu.remove_at(index)?;
    }
    for (index, display) in connected.iter().enumerate() {
        let role = if index == 0 {
            crate::i18n::t(&lang, "menu.display_primary")
        } else {
            crate::i18n::tf(&lang, "menu.display_nth", &[("n", (index + 1).to_string())])
        };
        let label = format!("{} ({})", display.name, role);
        let item = CheckMenuItem::with_id(
            app,
            format!("{DISPLAY_ITEM_PREFIX}{}", display.id),
            label,
            true,
            selected.is_some_and(|selected| selected.id == display.id),
            None::<&str>,
        )?;
        menu.append(&item)?;
    }
    let free = CheckMenuItem::with_id(
        app,
        FREE_PLACEMENT_ITEM,
        crate::i18n::t(&lang, "menu.display_free"),
        true,
        preferred.is_none(),
        None::<&str>,
    )?;
    menu.append(&free)
}

pub fn restore_pinned_position(app: &AppHandle) {
    let (preferred, should_show) = {
        let state = app.state::<AppState>();
        let s = state.settings.lock().unwrap();
        let paused = state.paused_guard.load(Ordering::Relaxed);
        (s.display_id.clone(), !crate::should_hide_desktop_pet(&s) && !paused)
    };
    let apply = |window: &WebviewWindow| {
        if let Some(id) = preferred.as_deref() {
            place(window, Some(id));
        } else if let Some((px, py, mx, my)) = ensure_on_screen(window, should_show) {
            let state = app.state::<AppState>();
            let mut s = state.settings.lock().unwrap();
            s.x = Some(px);
            s.y = Some(py);
            s.mac_origin_x = Some(mx);
            s.mac_origin_y = Some(my);
            save_settings(&s);
        }
    };
    if let Some(window) = MAIN_WEBVIEW_WINDOW.get() {
        apply(window);
    } else if let Some(window) = app.get_webview_window("main") {
        apply(&window);
    }
}

fn selector_state_on_main(app: &AppHandle, mtm: MainThreadMarker) -> crate::DisplaySelectorState {
    let preferred = app
        .state::<AppState>()
        .settings
        .lock()
        .unwrap()
        .display_id
        .clone();
    let connected = displays(mtm);
    let selected_id = preferred
        .as_deref()
        .and_then(|id| target_display(&connected, Some(id)).map(|d| d.id.clone()));
    let options = connected
        .into_iter()
        .enumerate()
        .map(|(idx, d)| crate::DisplayOption {
            id: d.id,
            name: d.name,
            index: idx + 1,
            primary: idx == 0,
        })
        .collect();
    crate::DisplaySelectorState {
        supported: true,
        selected_id,
        displays: options,
    }
}

pub fn selector_state(app: &AppHandle) -> crate::DisplaySelectorState {
    let res = if let Some(main_win) = MAIN_WEBVIEW_WINDOW.get() {
        run_on_main_sync(app, move |mtm| selector_state_on_main(main_win.app_handle(), mtm))
    } else {
        let handle = app.clone();
        run_on_main_sync(app, move |mtm| selector_state_on_main(&handle, mtm))
    };
    res.unwrap_or_else(|| {
        let preferred = app
            .state::<AppState>()
            .settings
            .lock()
            .unwrap()
            .display_id
            .clone();
        crate::DisplaySelectorState {
            supported: true,
            selected_id: preferred,
            displays: Vec::new(),
        }
    })
}

fn apply_display_selection_on_main(app: &AppHandle, preferred: Option<String>) {
    let owned_fallback;
    let window: &WebviewWindow = if let Some(cached) = MAIN_WEBVIEW_WINDOW.get() {
        cached
    } else if let Some(found) = app.get_webview_window("main") {
        owned_fallback = found;
        &owned_fallback
    } else {
        return;
    };
    if let Some(id) = preferred.as_deref() {
        crate::handover_stage::cancel(app);
        if !place(window, Some(id)) {
            return;
        }
    }
    let position = window.outer_position().ok();
    let logical_origin = current_logical_origin(window);
    let state = app.state::<AppState>();
    let updated = {
        let mut settings = state.settings.lock().unwrap();
        settings.display_id = preferred;
        if let Some(position) = position {
            settings.x = Some(position.x);
            settings.y = Some(position.y);
        }
        if let Some((mx, my)) = logical_origin {
            settings.mac_origin_x = Some(mx);
            settings.mac_origin_y = Some(my);
        }
        save_settings(&settings);
        settings.clone()
    };
    let _ = refresh_menu(app);
    let _ = app.emit("kuro-settings", updated);
}

pub fn select_display(app: &AppHandle, preferred: Option<String>) -> crate::DisplaySelectorState {
    let res = if let Some(main_win) = MAIN_WEBVIEW_WINDOW.get() {
        run_on_main_sync(app, move |mtm| {
            let handle = main_win.app_handle();
            apply_display_selection_on_main(handle, preferred);
            selector_state_on_main(handle, mtm)
        })
    } else {
        let handle = app.clone();
        run_on_main_sync(app, move |mtm| {
            apply_display_selection_on_main(&handle, preferred);
            selector_state_on_main(&handle, mtm)
        })
    };
    res.unwrap_or_else(|| {
        let current = app
            .state::<AppState>()
            .settings
            .lock()
            .unwrap()
            .display_id
            .clone();
        crate::DisplaySelectorState {
            supported: true,
            selected_id: current,
            displays: Vec::new(),
        }
    })
}

pub fn handle_display_menu(app: &AppHandle, item_id: &str) {
    let preferred = match item_id.strip_prefix(DISPLAY_ITEM_PREFIX) {
        Some(id) => Some(id.to_owned()),
        None if item_id == FREE_PLACEMENT_ITEM => None,
        None => return,
    };
    apply_display_selection_on_main(app, preferred);
}

fn configure_menu_native_window(native: &NSWindow) {
    let next_bits = crate::apply_macos_collection_behavior_bits(
        native.collectionBehavior().bits(),
        true,
        false,
        objc2::available!(macos = 13.0),
    );
    native.setCollectionBehavior(Behavior::from_bits_retain(next_bits));
    // `NSModalPanelWindowLevel` (8): strictly above normal apps (0) and `"main"` while menu is
    // open (`NSFloatingWindowLevel` = 3), yet strictly below macOS built-in SCIM IME candidates
    // (~20), menu bar (24), third-party IMK IMEs (25), and native `<select>` popups (101) (#168).
    native.setLevel(NSModalPanelWindowLevel);
}

fn activate_menu_native(app: &AppHandle, mtm: MainThreadMarker, native: &NSWindow) {
    sync_main_level_on_main(app, Some(true));
    configure_menu_native_window(native);
    #[allow(deprecated)]
    NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
    native.makeKeyAndOrderFront(None);
    native.orderFrontRegardless();
}

pub fn extract_tray_click_anchor_points(rect: &tauri::Rect) -> Option<(i32, i32)> {
    let mtm = MainThreadMarker::new()?;
    let mouse = NSEvent::mouseLocation();
    if !mouse.x.is_finite() || !mouse.y.is_finite() {
        return None;
    }
    let screens = NSScreen::screens(mtm);
    let primary_h = screens
        .firstObject()
        .map(|s| s.frame().size.height)
        .unwrap_or(900.0);
    let sf = screen_metrics_for_point(mtm, mouse.x, mouse.y)
        .map(|(_, _, sf)| sf)
        .unwrap_or(1.0);

    if let (tauri::Position::Physical(pos), tauri::Size::Physical(sz)) = (rect.position, rect.size)
    {
        if sz.width > 0 && sz.height > 0 {
            let rcx = pos.x as f64 / sf + sz.width as f64 / (2.0 * sf);
            let r_bottom = primary_h - (pos.y as f64 / sf + sz.height as f64 / sf);
            if rcx.is_finite()
                && r_bottom.is_finite()
                && (rcx - mouse.x).abs() <= 96.0
                && (r_bottom - mouse.y).abs() <= 96.0
            {
                return Some((rcx.round() as i32, r_bottom.round() as i32));
            }
        }
    }
    Some((mouse.x.round() as i32, mouse.y.round() as i32))
}

pub fn present_menu_window(
    app: &AppHandle,
    window: &WebviewWindow,
    tray_anchor_pt: Option<(i32, i32)>,
) {
    let win_clone = window.clone();
    let _ = app.run_on_main_thread(move || {
        let app = win_clone.app_handle();
        let _ = with_native_window(&win_clone, |mtm, native| {
            configure_menu_native_window(native);
            if let Some((ax, ay)) = tray_anchor_pt {
                if let Some((frame, vis, _sf)) =
                    screen_metrics_for_point(mtm, ax as f64, ay as f64)
                {
                    let full = (
                        frame.origin.x,
                        frame.origin.y,
                        frame.size.width,
                        frame.size.height,
                    );
                    let visible = (
                        vis.origin.x,
                        vis.origin.y,
                        vis.size.width,
                        vis.size.height,
                    );
                    let (ox, oy, mw, mh) = crate::compute_macos_tray_menu_frame_appkit(
                        (ax as f64, ay as f64),
                        full,
                        visible,
                        crate::SIDE_MENU_LOGICAL_W,
                        608.0,
                        10.0,
                    );
                    native.setFrame_display(
                        NSRect::new(NSPoint::new(ox, oy), NSSize::new(mw, mh)),
                        true,
                    );
                }
            }
            activate_menu_native(app, mtm, native);
            let state = app.state::<AppState>();
            if win_clone.label() == "wardrobe" {
                *state.wardrobe_opened_at.lock().unwrap() = std::time::Instant::now();
            } else {
                *state.menu_opened_at.lock().unwrap() = std::time::Instant::now();
            }
        });
    });
}

pub fn activate_menu_window(window: &WebviewWindow) {
    let win_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        let app = win_clone.app_handle();
        let _ = with_native_window(&win_clone, |mtm, native| {
            activate_menu_native(app, mtm, native);
        });
    });
}

pub fn is_menu_still_focused(window: &WebviewWindow) -> bool {
    with_native_window(window, |_, native| native.isKeyWindow()).unwrap_or(false)
}

/// Clears AppKit's stuck blue highlight on `NSStatusBarButton` / `NSStatusBarWindow`
/// after a right-click when `tray-icon` has no native menu attached.
pub fn clear_status_item_highlight() {
    use objc2::rc::autoreleasepool;
    use objc2::runtime::AnyObject;
    use objc2::{msg_send, sel};

    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let highlight_sel = sel!(highlight:);
    let windows = NSApplication::sharedApplication(mtm).windows();
    autoreleasepool(|_| {
        for win in windows.iter() {
            let cls_name = win.class().name().to_string_lossy();
            if !cls_name.contains("StatusBar") {
                continue;
            }
            unsafe {
                let cv: *mut AnyObject = msg_send![&*win, contentView];
                if cv.is_null() {
                    continue;
                }
                let cv_responds: bool = msg_send![cv, respondsToSelector: highlight_sel];
                if cv_responds {
                    let _: () = msg_send![cv, highlight: false];
                }
                let subviews: *mut AnyObject = msg_send![cv, subviews];
                if !subviews.is_null() {
                    let count: usize = msg_send![subviews, count];
                    for idx in 0..count {
                        let sub: *mut AnyObject = msg_send![subviews, objectAtIndex: idx];
                        if !sub.is_null() {
                            let responds: bool =
                                msg_send![sub, respondsToSelector: highlight_sel];
                            if responds {
                                let _: () = msg_send![sub, highlight: false];
                            }
                        }
                    }
                }
            }
        }
    });
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScreenRects {
    /// Full `NSScreen::frame()` in AppKit logical points (Y-up): `(x, y, w, h)`.
    pub frame: (f64, f64, f64, f64),
    /// Usable `NSScreen::visibleFrame()` (excluding menu bar & Dock) in AppKit logical points (Y-up).
    pub visible_frame: (f64, f64, f64, f64),
}

#[derive(Debug, Clone)]
pub struct DragSnapshot {
    pub origin_x: f64,
    pub origin_y: f64,
    pub width: f64,
    pub height: f64,
    pub min_x: f64,
    pub max_x: f64,
    pub min_y: f64,
    pub max_y: f64,
    /// Height of the primary `NSScreen` (origin `(0, 0)`) in AppKit logical points,
    /// used to convert Quartz Y-down cursor coordinates into AppKit Y-up points.
    pub primary_height: f64,
    /// Per-screen `(frame, visibleFrame)` rectangles in AppKit logical points (Y-up).
    pub screens: Vec<ScreenRects>,
}

#[allow(dead_code)]
pub fn clamp_drag_origin(
    x: f64,
    y: f64,
    win_w: f64,
    win_h: f64,
    bounds: NSRect,
) -> (f64, f64) {
    let (min_x, max_x, min_y, max_y) = crate::macos_drag_bounds(
        win_w,
        win_h,
        bounds.origin.x,
        bounds.origin.y,
        bounds.origin.x + bounds.size.width,
        bounds.origin.y + bounds.size.height,
    );
    (x.clamp(min_x, max_x), y.clamp(min_y, max_y))
}

fn query_window_drag_snapshot_on_main(window: &WebviewWindow) -> Option<DragSnapshot> {
    with_native_window(window, |mtm, native| {
        let frame = native.frame();
        let screens: Vec<ScreenRects> = NSScreen::screens(mtm)
            .iter()
            .map(|screen| {
                let rect = screen.frame();
                let vis = screen.visibleFrame();
                ScreenRects {
                    frame: (
                        rect.origin.x,
                        rect.origin.y,
                        rect.size.width,
                        rect.size.height,
                    ),
                    visible_frame: (vis.origin.x, vis.origin.y, vis.size.width, vis.size.height),
                }
            })
            .collect();
        let screen_frames: Vec<(f64, f64, f64, f64)> = screens.iter().map(|s| s.frame).collect();
        let primary_height = screens
            .iter()
            .find(|s| s.frame.0.abs() < 0.5 && s.frame.1.abs() < 0.5)
            .or_else(|| screens.first())
            .map(|s| s.frame.3)
            .unwrap_or(900.0);
        let (u_min_x, u_min_y, u_max_x, u_max_y) = crate::macos_screens_union(&screen_frames)?;
        let (min_x, max_x, min_y, max_y) = crate::macos_drag_bounds(
            frame.size.width,
            frame.size.height,
            u_min_x,
            u_min_y,
            u_max_x,
            u_max_y,
        );
        Some(DragSnapshot {
            origin_x: frame.origin.x,
            origin_y: frame.origin.y,
            width: frame.size.width,
            height: frame.size.height,
            min_x,
            max_x,
            min_y,
            max_y,
            primary_height,
            screens,
        })
    })
    .flatten()
}

fn query_drag_snapshot_on_main(app: &AppHandle) -> Option<DragSnapshot> {
    let owned_fallback;
    let window: &WebviewWindow = if let Some(cached) = MAIN_WEBVIEW_WINDOW.get() {
        cached
    } else {
        owned_fallback = app.get_webview_window("main")?;
        &owned_fallback
    };
    query_window_drag_snapshot_on_main(window)
}

pub fn drag_snapshot_for_window(window: &WebviewWindow) -> Option<DragSnapshot> {
    if MainThreadMarker::new().is_some() {
        return query_window_drag_snapshot_on_main(window);
    }
    if let Some(main_win) = cached_main_if_same(window) {
        return run_on_main_sync(main_win.app_handle(), move |_| {
            query_window_drag_snapshot_on_main(main_win)
        })
        .flatten();
    }
    let win = window.clone();
    run_on_main_sync(window.app_handle(), move |_| {
        query_window_drag_snapshot_on_main(&win)
    })
    .flatten()
}

pub fn drag_snapshot(app: &AppHandle) -> Option<DragSnapshot> {
    if MainThreadMarker::new().is_some() {
        return query_drag_snapshot_on_main(app);
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let sent = if let Some(main_win) = MAIN_WEBVIEW_WINDOW.get() {
        app.run_on_main_thread(move || {
            let _ = tx.send(query_drag_snapshot_on_main(main_win.app_handle()));
        })
    } else {
        let handle = app.clone();
        app.run_on_main_thread(move || {
            let _ = tx.send(query_drag_snapshot_on_main(&handle));
        })
    };
    if sent.is_err() {
        return None;
    }
    rx.recv_timeout(std::time::Duration::from_millis(250))
        .ok()
        .flatten()
}

pub fn set_window_origin_for_window(window: &WebviewWindow, x: f64, y: f64) {
    if !x.is_finite() || !y.is_finite() {
        return;
    }
    if MainThreadMarker::new().is_some() {
        let _ = with_native_window(window, |_, native| {
            native.setFrameOrigin(NSPoint::new(x, y));
            if window.label() == "main" {
                crate::invalidate_macos_window_geom_cache();
            }
        });
        return;
    }
    if let Some(main_win) = cached_main_if_same(window) {
        let _ = main_win.app_handle().run_on_main_thread(move || {
            let _ = with_native_window(main_win, |_, native| {
                native.setFrameOrigin(NSPoint::new(x, y));
                crate::invalidate_macos_window_geom_cache();
            });
        });
        return;
    }
    let win = window.clone();
    let _ = window.app_handle().run_on_main_thread(move || {
        let _ = with_native_window(&win, |_, native| {
            native.setFrameOrigin(NSPoint::new(x, y));
            if win.label() == "main" {
                crate::invalidate_macos_window_geom_cache();
            }
        });
    });
}

pub fn set_window_origin(app: &AppHandle, x: f64, y: f64) {
    if !x.is_finite() || !y.is_finite() {
        return;
    }
    if MainThreadMarker::new().is_some() {
        if let Some(window) = MAIN_WEBVIEW_WINDOW.get() {
            let _ = with_native_window(window, |_, native| {
                native.setFrameOrigin(NSPoint::new(x, y));
                crate::invalidate_macos_window_geom_cache();
            });
        } else if let Some(window) = app.get_webview_window("main") {
            let _ = with_native_window(&window, |_, native| {
                native.setFrameOrigin(NSPoint::new(x, y));
                crate::invalidate_macos_window_geom_cache();
            });
        }
        return;
    }
    if let Some(window) = MAIN_WEBVIEW_WINDOW.get() {
        let _ = app.run_on_main_thread(move || {
            let _ = with_native_window(window, |_, native| {
                native.setFrameOrigin(NSPoint::new(x, y));
                crate::invalidate_macos_window_geom_cache();
            });
        });
        return;
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = handle.get_webview_window("main") {
            let _ = with_native_window(&window, |_, native| {
                native.setFrameOrigin(NSPoint::new(x, y));
                crate::invalidate_macos_window_geom_cache();
            });
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn corners_use_global_appkit_coordinates() {
        let visible = NSRect::new(NSPoint::new(-2304.0, 120.0), NSSize::new(2304.0, 1250.0));
        let frame = bottom_right_frame(visible, NSSize::new(260.0, 410.0));
        assert_eq!(frame.origin, NSPoint::new(-288.0, 136.0));
    }

    #[test]
    fn drag_origin_clamp_respects_appkit_y_up_headroom_and_margins() {
        let union = NSRect::new(NSPoint::new(-2304.0, 0.0), NSSize::new(3816.0, 1416.0));
        let (x, y_top) = clamp_drag_origin(200.0, 2000.0, 420.0, 440.0, union);
        assert_eq!(x, 200.0);
        // 1416 - 440 + round(440 * 0.17) = 1051
        assert_eq!(y_top, 1051.0);

        let (x_left, y_bottom) = clamp_drag_origin(-5000.0, -900.0, 420.0, 440.0, union);
        // -2304 - round(420 * 0.28) = -2422 (allows >=24% deliberate Edge-Peek push)
        assert_eq!(x_left, -2422.0);
        // 0 + round(440 * 0.68) - 440 = -141
        assert_eq!(y_bottom, -141.0);
    }

    #[test]
    fn disconnected_preference_falls_back_to_primary() {
        let screen = |id: &str| Display {
            id: id.to_owned(),
            name: id.to_owned(),
            visible_frame: NSRect::default(),
        };
        let connected = [screen("main"), screen("external")];
        assert_eq!(
            target_display(&connected, Some("external")).unwrap().id,
            "external"
        );
        assert_eq!(
            target_display(&connected, Some("absent")).unwrap().id,
            "main"
        );
    }
}
