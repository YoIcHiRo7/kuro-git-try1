//! Linux WebKitGTK 2.46.0–2.52.5 transparent window ghosting workaround (Issue #56, WebKit bug 319864).
//!
//! WebKitGTK 2.46 switched to Skia; until 2.52.6 restored source-copy semantics, transparent
//! overlay windows can composite new frames over stale pixels in the persistent backing store.
//! Capturing a clean transparent frame via `WebView::snapshot` (upstream of the backing store)
//! and painting it with `cairo::Operator::Source` eliminates trailing ghost frames.
//!
//! Based on community contribution by @wte-81 (`wte-81/kurocat`, commit 537c664), hardened with
//! mapped-visibility gating, device-scale bounds checks, and `KUROCAT_LINUX_SNAPSHOT_CLEAR=0|1`.

#[cfg(target_os = "linux")]
use gtk::cairo::{Context, ImageSurface, Operator};
#[cfg(target_os = "linux")]
use gtk::glib::{self, translate::FromGlibPtrBorrow, translate::IntoGlib, Propagation};
#[cfg(target_os = "linux")]
use gtk::prelude::*;
#[cfg(target_os = "linux")]
use std::cell::RefCell;
#[cfg(target_os = "linux")]
use std::rc::Rc;
#[cfg(target_os = "linux")]
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
#[cfg(target_os = "linux")]
use tauri::Manager;
#[cfg(target_os = "linux")]
use webkit2gtk::{
    ffi, gio, CacheModel, SettingsExt, SnapshotOptions, SnapshotRegion, WebContext, WebContextExt,
    WebView, WebViewExt,
};

/// Decides whether the GTK draw-snapshot `Operator::Source` workaround should activate.
/// - `KUROCAT_LINUX_SNAPSHOT_CLEAR=0|false|off` forces it off.
/// - `KUROCAT_LINUX_SNAPSHOT_CLEAR=1|true|on` forces it on.
/// - Otherwise enabled automatically on affected WebKitGTK versions `[2.46.0, 2.52.6)`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn should_enable_snapshot_clear(
    webkit_ver: (u32, u32, u32),
    env_override: Option<&str>,
) -> bool {
    if let Some(raw) = env_override {
        let v = raw.trim().to_ascii_lowercase();
        if matches!(v.as_str(), "0" | "false" | "off" | "no") {
            return false;
        }
        if matches!(v.as_str(), "1" | "true" | "on" | "yes") {
            return true;
        }
    }
    ((2, 46, 0)..(2, 52, 6)).contains(&webkit_ver)
}

/// During active Linux window drags on WebKitGTK 2.46–2.52.5, spawning new async
/// `WebView::snapshot` GPU/Skia readbacks lags 1–2 frames behind compositor movement and causes
/// visible drag tearing/smearing. Reuse the latest clean cached frame while dragging and resume
/// snapshots immediately upon drop.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn should_capture_snapshot_frame(is_dragging: bool, has_cached_frame: bool) -> bool {
    !is_dragging || !has_cached_frame
}

/// Normalizes target Linux floating pet logical dimensions to safe finite bounds so GTK geometry
/// hints (`min_size == max_size`) never pass invalid or fullscreen dimensions to Wayland compositors.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn clamp_linux_logical_size(w: f64, h: f64) -> (f64, f64) {
    let cw = if w.is_finite() {
        w.clamp(60.0, 8192.0)
    } else {
        420.0
    };
    let ch = if h.is_finite() {
        h.clamp(60.0, 8192.0)
    } else {
        440.0
    };
    (cw, ch)
}

/// Configures the Linux GTK pet window as a non-maximizable floating utility overlay so tiling
/// Wayland compositors (Hyprland / Sway / Niri) and auto-maximizing KWin / Mutter rules do not
/// force the pet fullscreen or lock out scale adjustments.
#[cfg(target_os = "linux")]
pub(crate) fn configure_floating_window(window: &tauri::WebviewWindow) {
    let _ = window.set_maximizable(false);
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    if let Ok(gtk_win) = window.gtk_window() {
        gtk_win.set_type_hint(gtk::gdk::WindowTypeHint::Utility);
        gtk_win.unmaximize();
    }
}

/// Resizes the Linux pet window in logical pixels while updating `min_size == max_size == target`
/// (with zero GTK `min > max` warning transitions). Keeping `resizable: true` in config allows
/// shrinking below 100% scale on GTK3, while matching `min_size == max_size` signals Wayland
/// compositors to float the exact requested size instead of tiling or maximizing it.
#[cfg(target_os = "linux")]
pub(crate) fn apply_floating_logical_size(
    window: &tauri::WebviewWindow,
    w: f64,
    h: f64,
) -> tauri::Result<()> {
    let (cw, ch) = clamp_linux_logical_size(w, h);
    let _ = window.set_maximizable(false);
    if window.is_maximized().unwrap_or(false) {
        let _ = window.unmaximize();
    }
    let target = tauri::Size::Logical(tauri::LogicalSize::new(cw, ch));
    let relaxed_min =
        tauri::Size::Logical(tauri::LogicalSize::new(60.0_f64.min(cw), 60.0_f64.min(ch)));
    let _ = window.set_min_size(Some(relaxed_min));
    let _ = window.set_max_size(Some(target));
    let res = window.set_size(target);
    let _ = window.set_min_size(Some(target));
    let _ = window.set_max_size(Some(target));
    res
}

/// Converts physical pixel dimensions into logical pixels on Linux before applying exact floating
/// geometry hints, preventing KWin/Wayland fractional-DPI size mismatches.
#[cfg(target_os = "linux")]
pub(crate) fn apply_floating_physical_size(
    window: &tauri::WebviewWindow,
    phys_w: u32,
    phys_h: u32,
) -> tauri::Result<()> {
    let sf = window.scale_factor().unwrap_or(1.0);
    let safe_sf = if sf.is_finite() && sf > 0.1 { sf } else { 1.0 };
    apply_floating_logical_size(
        window,
        f64::from(phys_w) / safe_sf,
        f64::from(phys_h) / safe_sf,
    )
}

#[cfg(target_os = "linux")]
pub(crate) fn request_redraw(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        webview.inner().queue_draw();
    });
}

#[cfg(target_os = "linux")]
type ViewSize = (i32, i32, i32);

#[cfg(target_os = "linux")]
fn view_size(view: &WebView) -> ViewSize {
    (
        view.allocated_width(),
        view.allocated_height(),
        view.scale_factor(),
    )
}

#[cfg(target_os = "linux")]
#[derive(Default)]
struct Frames {
    current: Option<(ViewSize, ImageSurface)>,
    capturing: bool,
    invalidated: bool,
    presenting: bool,
}

#[cfg(target_os = "linux")]
fn slice_has_nonzero(bytes: &[u8]) -> bool {
    let chunks = bytes.chunks_exact(8);
    let rem = chunks.remainder();
    for chunk in chunks {
        if u64::from_ne_bytes([
            chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
        ]) != 0
        {
            return true;
        }
    }
    rem.iter().any(|&b| b != 0)
}

/// Fast visible-pixel check (center-first `u64` scan): hits the cat's body/face in < 1us on
/// normal frames while still scanning the entire buffer before declaring a frame blank.
#[cfg(target_os = "linux")]
fn has_visible_pixels(img: &ImageSurface) -> bool {
    let mut visible = false;
    let _ = img.with_data(|bytes| {
        let mid = (bytes.len() / 2) & !7;
        visible = slice_has_nonzero(&bytes[mid..]) || slice_has_nonzero(&bytes[..mid]);
    });
    visible
}

#[cfg(target_os = "linux")]
fn capture(view: &WebView, frames: Rc<RefCell<Frames>>, size: ViewSize) {
    let weak_view = view.downgrade();
    view.snapshot(
        SnapshotRegion::Visible,
        SnapshotOptions::TRANSPARENT_BACKGROUND,
        None::<&gio::Cancellable>,
        move |result| {
            let Some(view) = weak_view.upgrade() else {
                return;
            };
            let mut state = frames.borrow_mut();
            state.capturing = false;
            let invalidated = std::mem::take(&mut state.invalidated);
            if !view.is_mapped() || !view.is_visible() {
                state.current = None;
                return;
            }
            let cur_size = view_size(&view);
            if cur_size != size {
                state.current = None;
                if cur_size.0 >= 1 && cur_size.1 >= 1 {
                    state.capturing = true;
                    drop(state);
                    capture(&view, Rc::clone(&frames), cur_size);
                }
                return;
            }
            if let Some(image) = result.ok().and_then(|s| ImageSurface::try_from(s).ok()) {
                if image.width() < 1 || image.height() < 1 {
                    return;
                }
                // Guard against blank all-zero snapshots (e.g. unreadable GPU DMA-BUF readback):
                // never overwrite WebKit's live draw with an empty transparent rectangle!
                if !has_visible_pixels(&image) {
                    if state.current.take().is_some() {
                        state.presenting = true;
                        drop(state);
                        view.queue_draw();
                        return;
                    }
                    if invalidated {
                        state.capturing = true;
                        drop(state);
                        capture(&view, Rc::clone(&frames), size);
                    }
                    return;
                }
                // GTK draws in logical coordinates while WebKit snapshots can be device-sized.
                image.set_device_scale(
                    f64::from(image.width()) / f64::from(size.0),
                    f64::from(image.height()) / f64::from(size.1),
                );
                state.current = Some((size, image));
                state.presenting = true;
                let need_recapture = invalidated;
                if need_recapture {
                    state.capturing = true;
                }
                drop(state);
                view.queue_draw();
                if need_recapture {
                    capture(&view, Rc::clone(&frames), size);
                }
            } else {
                let had_frame = state.current.take().is_some();
                if had_frame {
                    state.presenting = true;
                }
                let need_recapture = invalidated;
                if need_recapture {
                    state.capturing = true;
                }
                drop(state);
                if had_frame {
                    view.queue_draw();
                }
                if need_recapture {
                    capture(&view, Rc::clone(&frames), size);
                }
            }
        },
    );
}

/// Connects a `GtkWidget::draw` handler with `G_CONNECT_AFTER` so it runs right after
/// `WebKitWebViewBase::draw()` on the same `cairo::Context` (letting WebKit's default draw
/// always dispatch `frameComplete` to `ThreadedCompositor`, then cleanly replacing the buffer
/// with `Operator::Source` before presentation).
#[cfg(target_os = "linux")]
fn connect_draw_after<F: Fn(&WebView, &Context) -> Propagation + 'static>(view: &WebView, f: F) {
    unsafe extern "C" fn draw_after_trampoline<
        F: Fn(&WebView, &Context) -> Propagation + 'static,
    >(
        this: *mut gtk::ffi::GtkWidget,
        cr: *mut gtk::cairo::ffi::cairo_t,
        data: glib::ffi::gpointer,
    ) -> glib::ffi::gboolean {
        let cb: &F = &*(data as *const F);
        let widget = gtk::Widget::from_glib_borrow(this);
        let cr = Context::from_glib_borrow(cr);
        cb(widget.unsafe_cast_ref::<WebView>(), &cr).into_glib()
    }
    unsafe extern "C" fn destroy_cb<F>(data: glib::ffi::gpointer, _closure: *mut glib::gobject_ffi::GClosure) {
        drop(Box::from_raw(data as *mut F));
    }
    unsafe {
        let boxed = Box::into_raw(Box::new(f));
        glib::gobject_ffi::g_signal_connect_data(
            view.as_ptr() as *mut glib::gobject_ffi::GObject,
            b"draw\0".as_ptr() as *const _,
            Some(std::mem::transmute::<
                *const (),
                unsafe extern "C" fn(),
            >(draw_after_trampoline::<F> as *const ())),
            boxed as glib::ffi::gpointer,
            Some(destroy_cb::<F>),
            glib::gobject_ffi::G_CONNECT_AFTER,
        );
    }
}

#[cfg(target_os = "linux")]
pub(super) fn configure_transparent_webview(
    window: &tauri::WebviewWindow,
    dragging: Arc<AtomicBool>,
) -> tauri::Result<()> {
    let version = unsafe {
        (
            ffi::webkit_get_major_version(),
            ffi::webkit_get_minor_version(),
            ffi::webkit_get_micro_version(),
        )
    };
    let env_override = std::env::var("KUROCAT_LINUX_SNAPSHOT_CLEAR").ok();
    let enabled = should_enable_snapshot_clear(version, env_override.as_deref());
    eprintln!(
        "[kurocat] linux transparent snapshot-clear: webkit={:?} enabled={}",
        version, enabled
    );
    if !enabled {
        return Ok(());
    }

    window.with_webview(move |webview| {
        let view = webview.inner();
        let frames = Rc::new(RefCell::new(Frames::default()));

        // Before-handler: schedule a coalesced clean snapshot on real WebKit damage,
        // and ALWAYS return `Propagation::Proceed` so WebKitWebViewBase::draw() sends
        // `frameComplete` back to WebKitWebProcess (preventing 0.3 FPS WebGL stalls on WSLg/Wayland!).
        let frames_before = Rc::clone(&frames);
        let dragging_before = Arc::clone(&dragging);
        view.connect_draw(move |view, _cr| {
            if !view.is_mapped() || !view.is_visible() {
                return Propagation::Proceed;
            }
            let size = view_size(view);
            if size.0 < 1 || size.1 < 1 {
                return Propagation::Proceed;
            }
            let mut state = frames_before.borrow_mut();
            let is_dragging = dragging_before.load(Ordering::Relaxed);
            if !should_capture_snapshot_frame(is_dragging, state.current.is_some()) {
                return Propagation::Proceed;
            }
            if state.presenting {
                state.presenting = false;
            } else if state.capturing {
                state.invalidated = true;
            } else {
                state.capturing = true;
                drop(state);
                capture(view, Rc::clone(&frames_before), size);
            }
            Propagation::Proceed
        });

        // After-handler: runs right after WebKitWebViewBase::draw() on the same Cairo context,
        // replacing any ghosted backing-store pixels with `Operator::Source` before X11/Wayland flush.
        let frames_after = Rc::clone(&frames);
        connect_draw_after(&view, move |view, cr| {
            if !view.is_mapped() || !view.is_visible() {
                return Propagation::Proceed;
            }
            let size = view_size(view);
            if size.0 < 1 || size.1 < 1 {
                return Propagation::Proceed;
            }
            let state = frames_after.borrow();
            let Some((_, image)) = state.current.as_ref().filter(|(s, _)| *s == size) else {
                return Propagation::Proceed;
            };
            if cr.save().is_ok() {
                cr.set_operator(Operator::Source);
                let _ = cr.set_source_surface(image, 0.0, 0.0).and_then(|_| cr.paint());
                let _ = cr.restore();
            }
            Propagation::Proceed
        });
    })
}

/// Configures WebKitGTK's lowest-footprint cache model (`DocumentViewer`) and disables the
/// back/forward page cache so hidden/idle pages never retain extra decoded assets in RAM.
#[cfg(target_os = "linux")]
pub(super) fn apply_low_memory(window: &tauri::WebviewWindow) {
    let _ = window.with_webview(|webview| {
        let view = webview.inner();
        if let Some(ctx) = view.web_context() {
            ctx.set_cache_model(CacheModel::DocumentViewer);
        }
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_page_cache(false);
        }
    });
}

/// Clears WebKitGTK's in-memory resource cache on the GTK main thread during quiet idle,
/// screen-lock/sleep, or right after destroying the side-menu window. Purges both the active
/// `"main"` / `"live"` WebView's own `WebContext` (Tauri/wry creates a dedicated `WebContext`
/// rather than always using `WebContext::default()`) and the default context.
#[cfg(target_os = "linux")]
pub(super) fn clear_webview_cache(app: &tauri::AppHandle) {
    for label in ["main", "live"] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.with_webview(|webview| {
                if let Some(ctx) = webview.inner().web_context() {
                    ctx.clear_cache();
                }
            });
        }
    }
    let _ = app.run_on_main_thread(|| {
        if let Some(ctx) = WebContext::default() {
            ctx.clear_cache();
        }
    });
}

/// Specification of the native GTK/X11/Wayland input hit-test shape (`XShapeInput` /
/// `wl_surface.set_input_region`) for the Linux pet window.
///
/// Using a static silhouette region instead of toggling `set_ignore_cursor_events(true/false)`
/// from `XQueryPointer` polling eliminates the XWayland/WSLg/Wayland click-through deadlock
/// (GitHub #116): on Wayland compositors (GNOME, KDE, Hyprland, WSLg Weston), collapsing
/// `ShapeInput` to 1x1 stops pointer events from ever reaching XWayland again, freezing
/// `XQueryPointer` permanently outside the cat.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct LinuxInputRegionSpec {
    pub win_log_w: i32,
    pub win_log_h: i32,
    pub full_capture: bool,
    pub locked: bool,
    pub layout: &'static str,
    pub scale_millis: u16,
    pub peek_edge: &'static str,
    pub banner_open: bool,
    pub banner_height_log: u16,
    pub headroom_banner_open: bool,
    pub top_offset_log: i32,
    pub left_offset_log: i32,
    pub right_offset_log: i32,
    pub is_2d_stage: bool,
    pub skill_dock_active: bool,
    pub skill_dock_rect: Option<(i32, i32, i32, i32)>,
    pub night_lamp_rect: Option<(i32, i32, i32, i32)>,
    pub companion_gift_rect: Option<(i32, i32, i32, i32)>,
    pub ask_bubble_rect: Option<(i32, i32, i32, i32)>,
    pub picker_rects: Option<[(i32, i32, i32, i32); 3]>,
    pub extra_rects: Vec<(i32, i32, i32, i32)>,
    pub visit_rects: Vec<(i32, i32, i32, i32)>,
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum LinuxInputRegionShape {
    FullWindow,
    Empty,
    Rects(Vec<(i32, i32, i32, i32)>),
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn norm_box_to_logical_rect(
    bounds: [f64; 4],
    win_log_w: i32,
    win_log_h: i32,
) -> (i32, i32, i32, i32) {
    let w_f = f64::from(win_log_w.max(1));
    let h_f = f64::from(win_log_h.max(1));
    let x0 = (bounds[0] * w_f).floor() as i32;
    let y0 = (bounds[1] * h_f).floor() as i32;
    let x1 = (bounds[2] * w_f).ceil() as i32;
    let y1 = (bounds[3] * h_f).ceil() as i32;
    let cx0 = x0.clamp(0, win_log_w);
    let cy0 = y0.clamp(0, win_log_h);
    let cx1 = x1.clamp(cx0, win_log_w);
    let cy1 = y1.clamp(cy0, win_log_h);
    (cx0, cy0, cx1 - cx0, cy1 - cy0)
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn push_clamped_norm_rect(
    rects: &mut Vec<(i32, i32, i32, i32)>,
    nx0: f64,
    ny0: f64,
    nx1: f64,
    ny1: f64,
    win_log_w: i32,
    win_log_h: i32,
) {
    let rect = norm_box_to_logical_rect([nx0, ny0, nx1, ny1], win_log_w, win_log_h);
    if rect.2 > 0 && rect.3 > 0 {
        rects.push(rect);
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[allow(clippy::too_many_arguments)]
fn push_oval_scanline_bands(
    rects: &mut Vec<(i32, i32, i32, i32)>,
    cx: f64,
    cy: f64,
    rx: f64,
    ry: f64,
    x_off: f64,
    y_off: f64,
    x_scale: f64,
    y_scale: f64,
    win_log_w: i32,
    win_log_h: i32,
    bands: usize,
) {
    let n = bands.max(1);
    let step = 2.0 / (n as f64);
    for i in 0..n {
        let dy0 = -1.0 + (i as f64) * step;
        let dy1 = (dy0 + step).min(1.0);
        // Use the minimum |dy| within the strip so each band conservatively covers the oval.
        let min_abs_dy = if dy0 <= 0.0 && dy1 >= 0.0 {
            0.0
        } else {
            dy0.abs().min(dy1.abs())
        };
        let half_w = rx * (1.0 - min_abs_dy * min_abs_dy).max(0.0).sqrt();
        if half_w <= 0.001 {
            continue;
        }
        let nx0 = x_off + (cx - half_w) * x_scale;
        let nx1 = x_off + (cx + half_w) * x_scale;
        let ny0 = y_off + (cy + dy0 * ry) * y_scale;
        let ny1 = y_off + (cy + dy1 * ry) * y_scale;
        push_clamped_norm_rect(rects, nx0, ny0, nx1, ny1, win_log_w, win_log_h);
    }
}

/// Computes the exact logical-pixel input region matching `is_over_interactive_silhouette`,
/// update banner, and tail-picker overlays.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn build_linux_input_region_shape(
    spec: &LinuxInputRegionSpec,
) -> LinuxInputRegionShape {
    if spec.win_log_w < 1 || spec.win_log_h < 1 || spec.full_capture {
        return LinuxInputRegionShape::FullWindow;
    }
    if spec.locked {
        let mut locked_rects: Vec<(i32, i32, i32, i32)> = Vec::with_capacity(2);
        let top_off = spec.top_offset_log.clamp(0, (spec.win_log_h - 1).max(0));
        let stage_h = (spec.win_log_h - top_off).max(1);
        if spec.banner_open {
            let stage_y0_frac = f64::from(top_off) / f64::from(spec.win_log_h);
            let stage_h_frac = f64::from(stage_h) / f64::from(spec.win_log_h);
            let limit = crate::banner_hit_ry_limit_with_height(
                f64::from(stage_h),
                f64::from(spec.banner_height_log.max(54)),
            );
            push_clamped_norm_rect(
                &mut locked_rects,
                0.0,
                stage_y0_frac,
                1.0,
                stage_y0_frac + limit * stage_h_frac,
                spec.win_log_w,
                spec.win_log_h,
            );
        }
        if spec.headroom_banner_open {
            let top_h = (crate::headroom_banner_hit_height_log(
                f64::from(top_off),
                f64::from(stage_h),
                spec.peek_edge,
            )
            .ceil() as i32)
                .clamp(1, spec.win_log_h);
            locked_rects.push((0, 0, spec.win_log_w, top_h));
        }
        if let Some((x, y, w, h)) = spec.ask_bubble_rect {
            if w > 0 && h > 0 {
                let cx0 = x.clamp(0, spec.win_log_w);
                let cy0 = y.clamp(0, spec.win_log_h);
                let cx1 = (x + w).clamp(cx0, spec.win_log_w);
                let cy1 = (y + h).clamp(cy0, spec.win_log_h);
                if cx1 > cx0 && cy1 > cy0 {
                    locked_rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
                }
            }
        }
        for &(x, y, w, h) in &spec.visit_rects {
            if w > 0 && h > 0 {
                let cx0 = x.clamp(0, spec.win_log_w);
                let cy0 = y.clamp(0, spec.win_log_h);
                let cx1 = x.saturating_add(w).clamp(cx0, spec.win_log_w);
                let cy1 = y.saturating_add(h).clamp(cy0, spec.win_log_h);
                if cx1 > cx0 && cy1 > cy0 {
                    locked_rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
                }
            }
        }
        return if locked_rects.is_empty() {
            LinuxInputRegionShape::Empty
        } else {
            LinuxInputRegionShape::Rects(locked_rects)
        };
    }

    let mut rects: Vec<(i32, i32, i32, i32)> = Vec::with_capacity(18);
    let win_w = spec.win_log_w;
    let win_h = spec.win_log_h;
    let top_off = spec.top_offset_log.clamp(0, (win_h - 1).max(0));
    let left_off = spec.left_offset_log.clamp(0, (win_w - 1).max(0));
    let right_off = spec.right_offset_log.clamp(0, (win_w - 1 - left_off).max(0));
    let stage_w = (win_w - left_off - right_off).max(1);
    let stage_h = (win_h - top_off).max(1);
    let stage_x0_frac = f64::from(left_off) / f64::from(win_w);
    let stage_w_frac = f64::from(stage_w) / f64::from(win_w);
    let stage_y0_frac = f64::from(top_off) / f64::from(win_h);
    let stage_h_frac = f64::from(stage_h) / f64::from(win_h);

    if spec.peek_edge == "left" {
        push_oval_scanline_bands(
            &mut rects,
            0.16,
            0.50,
            0.28,
            0.34,
            stage_x0_frac,
            stage_y0_frac,
            stage_w_frac,
            stage_h_frac,
            win_w,
            win_h,
            10,
        );
    } else if spec.peek_edge == "right" {
        push_oval_scanline_bands(
            &mut rects,
            0.84,
            0.50,
            0.28,
            0.34,
            stage_x0_frac,
            stage_y0_frac,
            stage_w_frac,
            stage_h_frac,
            win_w,
            win_h,
            10,
        );
    } else {
        // Match Windows/macOS stage mapping: 2D anchors bottom-right when a WM enforces a min
        // floor larger than `base * scale`, whereas 3D always frames centered across `#pet-stage`.
        let (pet_x0, pet_y0, pet_w_frac, pet_h_frac) = if spec.is_2d_stage {
            let (bw, bh) = crate::base_dimensions(spec.layout);
            let cur_scale = (f64::from(spec.scale_millis) / 1000.0).clamp(0.20, 2.00);
            let pw = ((bw * cur_scale) / f64::from(win_w)).clamp(0.05, stage_w_frac);
            let ph = ((bh * cur_scale) / f64::from(win_h)).clamp(0.05, stage_h_frac);
            (stage_x0_frac + (stage_w_frac - pw), 1.0 - ph, pw, ph)
        } else {
            (stage_x0_frac, stage_y0_frac, stage_w_frac, stage_h_frac)
        };

        let (cat_cx, cat_rx, head_rx, tail_max_x, desk_min_x, desk_max_x, desk_max_y) =
            match spec.layout {
                "108" => (0.51, 0.21, 0.175, 0.85, 0.04, 0.96, 0.95),
                "98" => (0.495, 0.23, 0.195, 0.875, 0.05, 0.96, 0.94),
                _ => (0.48, 0.25, 0.215, 0.90, 0.06, 0.95, 0.94),
            };
        push_oval_scanline_bands(
            &mut rects,
            cat_cx,
            0.50,
            cat_rx,
            0.27,
            pet_x0,
            pet_y0,
            pet_w_frac,
            pet_h_frac,
            win_w,
            win_h,
            10,
        );
        push_oval_scanline_bands(
            &mut rects,
            cat_cx,
            0.28,
            head_rx,
            0.165,
            pet_x0,
            pet_y0,
            pet_w_frac,
            pet_h_frac,
            win_w,
            win_h,
            8,
        );
        // Tail zone
        push_clamped_norm_rect(
            &mut rects,
            pet_x0 + 0.64 * pet_w_frac,
            pet_y0 + 0.48 * pet_h_frac,
            pet_x0 + tail_max_x * pet_w_frac,
            pet_y0 + 0.72 * pet_h_frac,
            win_w,
            win_h,
        );
        // Keyboard & mouse desk zone
        push_clamped_norm_rect(
            &mut rects,
            pet_x0 + desk_min_x * pet_w_frac,
            pet_y0 + 0.65 * pet_h_frac,
            pet_x0 + desk_max_x * pet_w_frac,
            pet_y0 + desk_max_y * pet_h_frac,
            win_w,
            win_h,
        );
        // Legacy bottom Skill Dock fallback when dynamic hit rect has not been reported yet
        if spec.skill_dock_active && spec.skill_dock_rect.is_none() {
            push_clamped_norm_rect(
                &mut rects,
                pet_x0 + 0.14 * pet_w_frac,
                pet_y0 + 0.87 * pet_h_frac,
                pet_x0 + 0.86 * pet_w_frac,
                pet_y0 + 1.0 * pet_h_frac,
                win_w,
                win_h,
            );
        }
        // Night Lamp (+ floating × 关灯 pill) and Companion Desk Gift Charm
        for extra in [spec.night_lamp_rect, spec.companion_gift_rect].into_iter().flatten() {
            let (x, y, w, h) = extra;
            if w > 0 && h > 0 {
                let cx0 = x.clamp(0, win_w);
                let cy0 = y.clamp(0, win_h);
                let cx1 = (x + w).clamp(cx0, win_w);
                let cy1 = (y + h).clamp(cy0, win_h);
                if cx1 > cx0 && cy1 > cy0 {
                    rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
                }
            }
        }
    }

    // Dynamic Skill Dock hit rect (works in normal AND edge-peek modes across top / bottom / custom)
    if spec.skill_dock_active {
        if let Some((x, y, w, h)) = spec.skill_dock_rect {
            if w > 0 && h > 0 {
                let cx0 = x.clamp(0, win_w);
                let cy0 = y.clamp(0, win_h);
                let cx1 = (x + w).clamp(cx0, win_w);
                let cy1 = (y + h).clamp(cy0, win_h);
                if cx1 > cx0 && cy1 > cy0 {
                    rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
                }
            }
        }
    }

    // AI Ask Confirmation Bubble (#272) — clickable in both normal AND unlocked edge-peek modes
    if let Some((x, y, w, h)) = spec.ask_bubble_rect {
        if w > 0 && h > 0 {
            let cx0 = x.clamp(0, win_w);
            let cy0 = y.clamp(0, win_h);
            let cx1 = x.saturating_add(w).clamp(cx0, win_w);
            let cy1 = y.saturating_add(h).clamp(cy0, win_h);
            if cx1 > cx0 && cy1 > cy0 {
                rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
            }
        }
    }

    if spec.banner_open {
        let limit = crate::banner_hit_ry_limit_with_height(
            f64::from(stage_h),
            f64::from(spec.banner_height_log.max(54)),
        );
        push_clamped_norm_rect(
            &mut rects,
            0.0,
            stage_y0_frac,
            1.0,
            stage_y0_frac + limit * stage_h_frac,
            win_w,
            win_h,
        );
    }

    if spec.headroom_banner_open {
        let top_h = (crate::headroom_banner_hit_height_log(
            f64::from(top_off),
            f64::from(stage_h),
            spec.peek_edge,
        )
        .ceil() as i32)
            .clamp(1, win_h);
        rects.push((0, 0, win_w, top_h));
    }

    if let Some(picker_rects) = spec.picker_rects {
        for &(x, y, w, h) in &picker_rects {
            if w > 0 && h > 0 {
                let cx0 = x.clamp(0, win_w);
                let cy0 = y.clamp(0, win_h);
                let cx1 = (x + w).clamp(cx0, win_w);
                let cy1 = (y + h).clamp(cy0, win_h);
                if cx1 > cx0 && cy1 > cy0 {
                    rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
                }
            }
        }
    }

    for &(x, y, w, h) in &spec.extra_rects {
        if w > 0 && h > 0 {
            let cx0 = x.clamp(0, win_w);
            let cy0 = y.clamp(0, win_h);
            let cx1 = x.saturating_add(w).clamp(cx0, win_w);
            let cy1 = y.saturating_add(h).clamp(cy0, win_h);
            if cx1 > cx0 && cy1 > cy0 {
                rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
            }
        }
    }

    for &(x, y, w, h) in &spec.visit_rects {
        if w > 0 && h > 0 {
            let cx0 = x.clamp(0, win_w);
            let cy0 = y.clamp(0, win_h);
            let cx1 = x.saturating_add(w).clamp(cx0, win_w);
            let cy1 = y.saturating_add(h).clamp(cy0, win_h);
            if cx1 > cx0 && cy1 > cy0 {
                rects.push((cx0, cy0, cx1 - cx0, cy1 - cy0));
            }
        }
    }

    if rects.is_empty() {
        LinuxInputRegionShape::FullWindow
    } else {
        LinuxInputRegionShape::Rects(rects)
    }
}

/// Applies the computed input region directly to the GTK/GDK window (must run on GTK main thread).
#[cfg(target_os = "linux")]
pub(super) fn apply_input_region(window: &tauri::WebviewWindow, shape: &LinuxInputRegionShape) {
    let Ok(gtk_win) = window.gtk_window() else {
        return;
    };
    match shape {
        LinuxInputRegionShape::FullWindow => {
            gtk_win.input_shape_combine_region(None);
            if let Some(gdk_win) = gtk_win.window() {
                let full = gtk::cairo::Region::create_rectangle(&gtk::cairo::RectangleInt::new(
                    0,
                    0,
                    gtk_win.allocated_width().max(1),
                    gtk_win.allocated_height().max(1),
                ));
                gdk_win.input_shape_combine_region(&full, 0, 0);
            }
        }
        LinuxInputRegionShape::Empty => {
            let empty = gtk::cairo::Region::create();
            gtk_win.input_shape_combine_region(Some(&empty));
            if let Some(gdk_win) = gtk_win.window() {
                gdk_win.input_shape_combine_region(&empty, 0, 0);
            }
        }
        LinuxInputRegionShape::Rects(rects) => {
            let cairo_rects: Vec<gtk::cairo::RectangleInt> = rects
                .iter()
                .filter(|&&(_, _, w, h)| w > 0 && h > 0)
                .map(|&(x, y, w, h)| gtk::cairo::RectangleInt::new(x, y, w, h))
                .collect();
            let region = gtk::cairo::Region::create_rectangles(&cairo_rects);
            gtk_win.input_shape_combine_region(Some(&region));
            if let Some(gdk_win) = gtk_win.window() {
                gdk_win.input_shape_combine_region(&region, 0, 0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_linux_input_region_shape, clamp_linux_logical_size, should_capture_snapshot_frame,
        should_enable_snapshot_clear, LinuxInputRegionShape, LinuxInputRegionSpec,
    };

    #[test]
    fn snapshot_capture_pauses_while_dragging_when_cached_frame_exists() {
        assert!(should_capture_snapshot_frame(false, false));
        assert!(should_capture_snapshot_frame(false, true));
        assert!(should_capture_snapshot_frame(true, false));
        assert!(!should_capture_snapshot_frame(true, true));
    }

    #[test]
    fn clamp_linux_logical_size_keeps_valid_floating_bounds() {
        assert_eq!(clamp_linux_logical_size(420.0, 440.0), (420.0, 440.0));
        assert_eq!(clamp_linux_logical_size(3440.0, 440.0), (3440.0, 440.0));
        assert_eq!(clamp_linux_logical_size(20.0, 9999.0), (60.0, 8192.0));
        assert_eq!(clamp_linux_logical_size(f64::NAN, f64::INFINITY), (420.0, 440.0));
    }

    fn point_in_shape(shape: &LinuxInputRegionShape, x: i32, y: i32) -> bool {
        match shape {
            LinuxInputRegionShape::FullWindow => true,
            LinuxInputRegionShape::Empty => false,
            LinuxInputRegionShape::Rects(rects) => rects
                .iter()
                .any(|&(rx, ry, rw, rh)| x >= rx && x < rx + rw && y >= ry && y < ry + rh),
        }
    }

    #[test]
    fn snapshot_clear_targets_affected_webkitgtk_skia_versions() {
        assert!(!should_enable_snapshot_clear((2, 44, 4), None));
        assert!(should_enable_snapshot_clear((2, 46, 0), None));
        assert!(should_enable_snapshot_clear((2, 50, 4), None));
        assert!(should_enable_snapshot_clear((2, 52, 5), None));
        assert!(!should_enable_snapshot_clear((2, 52, 6), None));
        assert!(!should_enable_snapshot_clear((2, 54, 0), None));
    }

    #[test]
    fn snapshot_clear_honors_explicit_env_override() {
        assert!(!should_enable_snapshot_clear((2, 50, 4), Some("0")));
        assert!(!should_enable_snapshot_clear((2, 50, 4), Some("false")));
        assert!(should_enable_snapshot_clear((2, 54, 0), Some("1")));
        assert!(should_enable_snapshot_clear((2, 44, 0), Some("true")));
    }

    #[test]
    fn linux_input_region_covers_cat_and_passes_through_transparent_corners() {
        let base = LinuxInputRegionSpec {
            win_log_w: 420,
            win_log_h: 440,
            full_capture: false,
            locked: false,
            layout: "65",
            scale_millis: 1000,
            peek_edge: "none",
            banner_open: false,
            banner_height_log: 54,
            headroom_banner_open: false,
            top_offset_log: 0,
            left_offset_log: 0,
            right_offset_log: 0,
            is_2d_stage: false,
            skill_dock_active: false,
            skill_dock_rect: None,
            night_lamp_rect: None,
            companion_gift_rect: None,
            ask_bubble_rect: None,
            picker_rects: None,
            extra_rects: Vec::new(),
            visit_rects: Vec::new(),
        };
        let shape = build_linux_input_region_shape(&base);
        // Cat center, tail, and keyboard must ALWAYS be clickable
        assert!(point_in_shape(&shape, 200, 215)); // cat head/body center
        assert!(point_in_shape(&shape, 330, 260)); // tail curve
        assert!(point_in_shape(&shape, 200, 350)); // keyboard desk
        // Transparent top-left & top-right corners must pass straight through
        assert!(!point_in_shape(&shape, 10, 10));
        assert!(!point_in_shape(&shape, 405, 15));

        // Dragging expands to full window; click-through lock empties region completely
        let drag_shape = build_linux_input_region_shape(&LinuxInputRegionSpec {
            full_capture: true,
            ..base.clone()
        });
        assert_eq!(drag_shape, LinuxInputRegionShape::FullWindow);

        let locked_shape = build_linux_input_region_shape(&LinuxInputRegionSpec {
            locked: true,
            ..base.clone()
        });
        assert_eq!(locked_shape, LinuxInputRegionShape::Empty);

        // Update banner makes top bar clickable; expanding release notes grows hit region dynamically
        // to cover bullets and the changelog link, and collapsing restores transparent corners below 84px.
        let banner_shape = build_linux_input_region_shape(&LinuxInputRegionSpec {
            banner_open: true,
            banner_height_log: 54,
            ..base.clone()
        });
        assert!(point_in_shape(&banner_shape, 10, 10));
        assert!(!point_in_shape(&banner_shape, 10, 170)); // collapsed toast leaves y=170 corner click-through

        let expanded_banner_shape = build_linux_input_region_shape(&LinuxInputRegionSpec {
            banner_open: true,
            banner_height_log: 192,
            ..base.clone()
        });
        assert!(point_in_shape(&expanded_banner_shape, 10, 10));
        assert!(point_in_shape(&expanded_banner_shape, 10, 180)); // expanded release-notes card & changelog button clickable
        assert!(!point_in_shape(&expanded_banner_shape, 10, 230)); // below expanded toast remains click-through

        // Even while click-through lock is enabled, expanded update banner remains clickable while cat passes through
        let locked_expanded_banner = build_linux_input_region_shape(&LinuxInputRegionSpec {
            locked: true,
            banner_open: true,
            banner_height_log: 192,
            ..base.clone()
        });
        assert!(point_in_shape(&locked_expanded_banner, 200, 175));
        assert!(!point_in_shape(&locked_expanded_banner, 200, 320));

        // Upward & horizontal bubble aprons stay click-through while shifted pet stays clickable
        let headroom_shape = build_linux_input_region_shape(&LinuxInputRegionSpec {
            win_log_w: 280,
            win_log_h: 192,
            scale_millis: 300,
            top_offset_log: 60,
            left_offset_log: 77,
            right_offset_log: 77,
            banner_open: false,
            ..base.clone()
        });
        assert!(!point_in_shape(&headroom_shape, 140, 20)); // top bubble apron click-through
        assert!(!point_in_shape(&headroom_shape, 20, 120)); // left transparent apron click-through
        assert!(!point_in_shape(&headroom_shape, 260, 120)); // right transparent apron click-through
        assert!(point_in_shape(&headroom_shape, 140, 125)); // centered 30% cat body stays clickable

        let banner_headroom = build_linux_input_region_shape(&LinuxInputRegionSpec {
            win_log_h: 500,
            top_offset_log: 60,
            banner_open: true,
            ..base.clone()
        });
        assert!(!point_in_shape(&banner_headroom, 200, 20)); // top bubble apron click-through
        assert!(point_in_shape(&banner_headroom, 10, 70)); // banner shifted down into stage
        assert!(point_in_shape(&banner_headroom, 200, 275)); // cat center shifted down by 60px

        // Interactive headroom speech bubble (e.g. one-time Santa Hat unlock bubble) stays clickable in the top apron
        let santa_headroom = build_linux_input_region_shape(&LinuxInputRegionSpec {
            win_log_h: 500,
            top_offset_log: 60,
            headroom_banner_open: true,
            ..base.clone()
        });
        assert!(point_in_shape(&santa_headroom, 200, 20)); // top headroom bubble clickable
        assert!(point_in_shape(&santa_headroom, 200, 275)); // cat center still clickable

        // Even while click-through lock is enabled, the top Santa Hat bubble close button stays clickable while the cat passes through
        let santa_locked = build_linux_input_region_shape(&LinuxInputRegionSpec {
            win_log_h: 500,
            top_offset_log: 60,
            locked: true,
            headroom_banner_open: true,
            ..base.clone()
        });
        assert!(point_in_shape(&santa_locked, 200, 20));
        assert!(!point_in_shape(&santa_locked, 200, 275));

        // Interactive AI confirmation bubble (#272) remains clickable even when click-through lock is enabled
        let ask_locked = build_linux_input_region_shape(&LinuxInputRegionSpec {
            win_log_h: 520,
            top_offset_log: 100,
            locked: true,
            ask_bubble_rect: Some((80, 14, 260, 140)),
            ..base.clone()
        });
        assert!(point_in_shape(&ask_locked, 200, 120));
        assert!(!point_in_shape(&ask_locked, 200, 320));

        // Interactive AI confirmation bubble (#272) is also clickable during unlocked Edge-Peek
        let ask_edge_peek = build_linux_input_region_shape(&LinuxInputRegionSpec {
            win_log_h: 520,
            top_offset_log: 100,
            locked: false,
            peek_edge: "right",
            ask_bubble_rect: Some((80, 14, 260, 140)),
            ..base.clone()
        });
        assert!(point_in_shape(&ask_edge_peek, 200, 120));
        assert!(point_in_shape(&ask_edge_peek, 360, 310));
        assert!(!point_in_shape(&ask_edge_peek, 40, 320));

        // When a WM enforces a min floor wider than 20% pet (e.g. 160x160 > 84x88),
        // 3D centers across the full stage while 2D anchors bottom-right.
        let stage_3d = build_linux_input_region_shape(&LinuxInputRegionSpec {
            win_log_w: 160,
            win_log_h: 160,
            scale_millis: 200,
            is_2d_stage: false,
            ..base.clone()
        });
        assert!(point_in_shape(&stage_3d, 76, 78)); // centered 3D cat head
        let stage_2d = build_linux_input_region_shape(&LinuxInputRegionSpec {
            win_log_w: 160,
            win_log_h: 160,
            scale_millis: 200,
            is_2d_stage: true,
            ..base.clone()
        });
        assert!(!point_in_shape(&stage_2d, 20, 20)); // top-left empty in 2D floor
        assert!(point_in_shape(&stage_2d, 118, 125)); // bottom-right anchored 2D cat

        // Desktop Fishing (`full_capture = true, locked = false`) overrides click-through so
        // sailboat, water, and HUD buttons are clickable everywhere, even if click-through lock
        // was enabled beforehand; exiting fishing restores silhouette or hover-fade/lock cleanly.
        let fishing_shape = build_linux_input_region_shape(&LinuxInputRegionSpec {
            full_capture: true,
            locked: false,
            ..base.clone()
        });
        assert_eq!(fishing_shape, LinuxInputRegionShape::FullWindow);
        assert!(point_in_shape(&fishing_shape, 10, 10));
        assert!(point_in_shape(&fishing_shape, 405, 15));

        let restored_locked = build_linux_input_region_shape(&LinuxInputRegionSpec {
            full_capture: false,
            locked: true,
            ..base
        });
        assert_eq!(restored_locked, LinuxInputRegionShape::Empty);
    }

    #[test]
    fn linux_input_region_merges_multiple_extra_overlay_rects() {
        let base = LinuxInputRegionSpec {
            win_log_w: 420,
            win_log_h: 440,
            full_capture: false,
            locked: false,
            layout: "65",
            scale_millis: 1000,
            peek_edge: "none",
            banner_open: false,
            banner_height_log: 54,
            headroom_banner_open: false,
            top_offset_log: 0,
            left_offset_log: 0,
            right_offset_log: 0,
            is_2d_stage: false,
            skill_dock_active: false,
            skill_dock_rect: None,
            night_lamp_rect: None,
            companion_gift_rect: None,
            ask_bubble_rect: None,
            picker_rects: None,
            extra_rects: vec![
                (8, 8, 44, 30),      // top-left transparent apron overlay
                (360, 12, 52, 36),   // top-right transparent apron overlay
                (-10, 410, 40, 50),  // partially out-of-bounds -> clamps to (0, 410, 30, 30)
                (120, 10, 0, 24),    // zero width -> ignored
                (120, 10, 24, -4),   // negative height -> ignored
                (500, 10, 30, 30),   // completely off-window -> ignored
            ],
            visit_rects: Vec::new(),
        };
        let shape = build_linux_input_region_shape(&base);
        // Both apron overlays, clamped bottom-left overlay, and cat center must be clickable
        assert!(point_in_shape(&shape, 20, 20));
        assert!(point_in_shape(&shape, 385, 25));
        assert!(point_in_shape(&shape, 10, 425));
        assert!(point_in_shape(&shape, 200, 215));
        // Untouched transparent gap & invalid zero/negative rects remain click-through
        assert!(!point_in_shape(&shape, 125, 18));
        assert!(!point_in_shape(&shape, 260, 18));
        assert!(!point_in_shape(&shape, 35, 425));

        // Click-through lock keeps input region empty (extra_rects apply in unlocked mode)
        let locked_shape = build_linux_input_region_shape(&LinuxInputRegionSpec {
            locked: true,
            ..base.clone()
        });
        assert_eq!(locked_shape, LinuxInputRegionShape::Empty);
    }

    #[test]
    fn linux_input_region_keeps_visit_rects_clickable_in_unlocked_and_locked_modes() {
        let base = LinuxInputRegionSpec {
            win_log_w: 420,
            win_log_h: 440,
            full_capture: false,
            locked: false,
            layout: "65",
            scale_millis: 1000,
            peek_edge: "none",
            banner_open: false,
            banner_height_log: 54,
            headroom_banner_open: false,
            top_offset_log: 0,
            left_offset_log: 0,
            right_offset_log: 0,
            is_2d_stage: false,
            skill_dock_active: false,
            skill_dock_rect: None,
            night_lamp_rect: None,
            companion_gift_rect: None,
            ask_bubble_rect: None,
            picker_rects: None,
            extra_rects: Vec::new(),
            visit_rects: vec![
                (60, 12, 300, 74),   // knock card in top transparent apron
                (110, 396, 200, 36), // bottom invite cancel / hover pill
                (200, 10, 0, 20),    // zero-width rect -> ignored
                (500, 10, 40, 20),   // off-window -> ignored
            ],
        };

        // Unlocked mode: both knock card / cancel pill AND cat center are clickable; corners stay click-through
        let unlocked = build_linux_input_region_shape(&base);
        assert!(point_in_shape(&unlocked, 180, 40));
        assert!(point_in_shape(&unlocked, 200, 412));
        assert!(point_in_shape(&unlocked, 200, 215));
        assert!(!point_in_shape(&unlocked, 10, 10));
        assert!(!point_in_shape(&unlocked, 405, 15));

        // Locked mode: knock card & invite cancel bar MUST remain clickable while cat passes through
        let locked = build_linux_input_region_shape(&LinuxInputRegionSpec {
            locked: true,
            ..base
        });
        assert!(point_in_shape(&locked, 180, 40));
        assert!(point_in_shape(&locked, 200, 412));
        assert!(!point_in_shape(&locked, 200, 215));
        assert!(!point_in_shape(&locked, 10, 10));
    }
}
