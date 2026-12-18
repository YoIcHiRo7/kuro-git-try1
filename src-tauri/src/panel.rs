#![cfg(windows)]

//! Panel window helper for Windows 10/11: prevents Explorer's "Show Desktop" (`Win+D` / taskbar
//! corner Peek) from minimizing KuroCat's `main` and `menu` windows or breaking the 2nd `Win+D`
//! restore toggle.
//!
//! `tao 0.37.x` rewrites `GWL_STYLE` / `GWL_EXSTYLE` on every window-flag update, unconditionally
//! re-adding `WS_CAPTION | WS_SYSMENU` (and `WS_EX_APPWINDOW` when unowned). Explorer's `Win+D`
//! minimizes any visible window carrying `WS_CAPTION` / `WS_SYSMENU` / `WS_EX_APPWINDOW`.
//! Subclassing via `SetWindowSubclass` intercepts `WM_STYLECHANGING` to strip those bits and keep
//! `WS_EX_TOOLWINDOW`, and suppresses non-client titlebar repaint on `WM_NCACTIVATE` (`lparam = -1`).
//!
//! Windows 7/8 ULW presenter (`win7_layered.rs`) already uses `WS_POPUP | WS_EX_TOOLWINDOW`
//! natively, so callers skip `make_panel` when `win_needs_win7_ulw()` is true.
//! Adapted from community PR #75 by LiMuhua (32-bit `i686` compatible via `win_{get,set}_window_long_ptr_w`).

use std::sync::Mutex;

use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::{
    RedrawWindow, RDW_ALLCHILDREN, RDW_ERASE, RDW_FRAME, RDW_INVALIDATE,
};
use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    IsWindow, SetWindowPos, GWL_EXSTYLE, GWL_STYLE, STYLESTRUCT, SWP_FRAMECHANGED, SWP_NOACTIVATE,
    SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WM_NCACTIVATE, WM_NCDESTROY, WM_STYLECHANGING,
    WS_CAPTION, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_SYSMENU,
};

use crate::{win_get_window_long_ptr_w, win_set_window_long_ptr_w};

/// Window styles stripped so Explorer's Show Desktop (`Win+D`) never minimizes this panel.
const DROPPED: u32 = WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;

/// Unique subclass ID ("KCPN"), distinct from `tao`'s internal subclass IDs.
const ID: usize = 0x4B43_504E;

/// Set of subclassed panel `HWND` values (stored as `isize` for thread-safe lookup).
static ATTACHED: Mutex<Vec<isize>> = Mutex::new(Vec::new());

/// Converts a borderless Windows 10/11 Tauri window into a `Win+D`-safe tool panel.
/// Dispatches to the window's UI thread as required by `SetWindowSubclass`.
pub fn make_panel(window: &tauri::WebviewWindow) {
    let Ok(raw) = window.hwnd() else {
        eprintln!("[kurocat] panel: failed to get HWND, skipping");
        return;
    };
    let value = raw.0 as isize;
    if value == 0 {
        eprintln!("[kurocat] panel: null HWND, skipping");
        return;
    }
    let dispatched = window.run_on_main_thread(move || {
        let hwnd = value as HWND;
        let _ = attach(hwnd);
        restyle(hwnd);
    });
    if let Err(err) = dispatched {
        eprintln!("[kurocat] panel: failed to dispatch to main thread: {err}");
    }
}

/// Installs the panel subclass on `hwnd` (idempotent). Returns `true` if attached.
pub(crate) fn attach(hwnd: HWND) -> bool {
    if hwnd.is_null() {
        return false;
    }
    let value = hwnd as isize;
    {
        let Ok(list) = ATTACHED.lock() else {
            eprintln!("[kurocat] panel: registry lock poisoned");
            return false;
        };
        if list.contains(&value) {
            return true;
        }
    }
    // Register before calling SetWindowSubclass so no synchronous message misses `is_panel`.
    if let Ok(mut list) = ATTACHED.lock() {
        if !list.contains(&value) {
            list.push(value);
        }
    }
    if unsafe { SetWindowSubclass(hwnd, Some(procedure), ID, 0) } == 0 {
        if let Ok(mut list) = ATTACHED.lock() {
            list.retain(|item| *item != value);
        }
        eprintln!("[kurocat] panel: SetWindowSubclass failed");
        return false;
    }
    true
}

/// Immediately applies panel window styles on the UI thread after `attach()`.
pub(crate) fn restyle(hwnd: HWND) {
    if hwnd.is_null() {
        return;
    }
    unsafe {
        if IsWindow(hwnd) == 0 {
            return;
        }
        let style = win_get_window_long_ptr_w(hwnd, GWL_STYLE);
        let ex = win_get_window_long_ptr_w(hwnd, GWL_EXSTYLE);
        let style = style & !(DROPPED as isize);
        let ex = (ex | WS_EX_TOOLWINDOW as isize) & !(WS_EX_APPWINDOW as isize);
        win_set_window_long_ptr_w(hwnd, GWL_STYLE, style);
        win_set_window_long_ptr_w(hwnd, GWL_EXSTYLE, ex);
        let _ = SetWindowPos(
            hwnd,
            std::ptr::null_mut(),
            0,
            0,
            0,
            0,
            SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
        );
        let _ = RedrawWindow(
            hwnd,
            std::ptr::null(),
            std::ptr::null_mut(),
            RDW_FRAME | RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN,
        );
    }
}

fn is_panel(hwnd: HWND) -> bool {
    ATTACHED
        .lock()
        .map(|list| list.contains(&(hwnd as isize)))
        .unwrap_or(false)
}

unsafe extern "system" fn procedure(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    if message == WM_NCDESTROY {
        if let Ok(mut list) = ATTACHED.lock() {
            list.retain(|item| *item != hwnd as isize);
        }
    }
    if message == WM_NCACTIVATE && is_panel(hwnd) {
        return unsafe { DefSubclassProc(hwnd, message, wparam, -1) };
    }
    if message == WM_STYLECHANGING && lparam != 0 && is_panel(hwnd) {
        let change = unsafe { &mut *(lparam as *mut STYLESTRUCT) };
        if wparam as i32 == GWL_STYLE {
            change.styleNew &= !DROPPED;
        } else if wparam as i32 == GWL_EXSTYLE {
            change.styleNew = (change.styleNew | WS_EX_TOOLWINDOW) & !WS_EX_APPWINDOW;
        }
    }
    unsafe { DefSubclassProc(hwnd, message, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow};

    fn create_normal_window() -> HWND {
        let class_name: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let title: Vec<u16> = "KuroCatPanelTest\0".encode_utf16().collect();
        let style = WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;
        unsafe {
            CreateWindowExW(
                WS_EX_APPWINDOW,
                class_name.as_ptr(),
                title.as_ptr(),
                style,
                100,
                100,
                200,
                200,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                GetModuleHandleW(std::ptr::null()),
                std::ptr::null(),
            )
        }
    }

    fn attached_records(hwnd: HWND) -> usize {
        ATTACHED
            .lock()
            .map(|list| list.iter().filter(|item| **item == hwnd as isize).count())
            .unwrap_or(0)
    }

    #[test]
    fn subclass_strips_caption_and_sysmenu_on_style_write() {
        let hwnd = create_normal_window();
        assert!(!hwnd.is_null(), "CreateWindowExW should succeed");
        assert!(attach(hwnd), "panel subclass should attach");
        restyle(hwnd);

        let style = (WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX) as isize;
        unsafe {
            win_set_window_long_ptr_w(hwnd, GWL_STYLE, style);
            win_set_window_long_ptr_w(hwnd, GWL_EXSTYLE, WS_EX_APPWINDOW as isize);

            let got = win_get_window_long_ptr_w(hwnd, GWL_STYLE) as u32;
            assert_eq!(got & DROPPED, 0, "subclass must strip caption/sysmenu/minmax");
            let ex = win_get_window_long_ptr_w(hwnd, GWL_EXSTYLE) as u32;
            assert_ne!(ex & WS_EX_TOOLWINDOW, 0, "exstyle must include WS_EX_TOOLWINDOW");
            assert_eq!(ex & WS_EX_APPWINDOW, 0, "exstyle must clear WS_EX_APPWINDOW");

            let _ = DestroyWindow(hwnd);
        }
    }

    #[test]
    fn make_panel_is_idempotent() {
        let hwnd = create_normal_window();
        assert!(!hwnd.is_null(), "CreateWindowExW should succeed");
        assert!(attach(hwnd));
        assert!(attach(hwnd));
        assert_eq!(attached_records(hwnd), 1);

        restyle(hwnd);
        unsafe {
            let got = win_get_window_long_ptr_w(hwnd, GWL_STYLE) as u32;
            assert_eq!(got & DROPPED, 0);
            let ex = win_get_window_long_ptr_w(hwnd, GWL_EXSTYLE) as u32;
            assert_ne!(ex & WS_EX_TOOLWINDOW, 0);
            assert_eq!(ex & WS_EX_APPWINDOW, 0);
            let _ = DestroyWindow(hwnd);
        }
    }
}
