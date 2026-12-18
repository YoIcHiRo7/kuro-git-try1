use std::fs;
use std::path::{Path, PathBuf};

const MAX_PNG_BYTES: usize = 8 * 1024 * 1024;
const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

fn decode_base64_std(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for b in input.bytes() {
        let val = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            b'\r' | b'\n' | b' ' | b'\t' => continue,
            _ => return Err("无效的 Base64 图片数据".to_string()),
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
            if out.len() > MAX_PNG_BYTES {
                return Err("导出的图片体积超过 8 MB 上限".to_string());
            }
        }
    }
    Ok(out)
}

pub fn decode_png_data_url(data_url: &str) -> Result<Vec<u8>, String> {
    let trimmed = data_url.trim();
    let b64 = trimmed
        .strip_prefix("data:image/png;base64,")
        .ok_or_else(|| "仅支持 PNG 格式图片导出".to_string())?;
    let bytes = decode_base64_std(b64)?;
    if bytes.len() < 8 || &bytes[..8] != PNG_MAGIC {
        return Err("无效的 PNG 图片头部".to_string());
    }
    Ok(bytes)
}

fn sanitize_png_filename(suggested: &str) -> String {
    let base = suggested
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("KuroCat-Report.png");
    let stem = base.strip_suffix(".png").or_else(|| base.strip_suffix(".PNG")).unwrap_or(base);
    let mut clean = String::with_capacity(stem.len().min(64));
    for ch in stem.chars() {
        if ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '.') {
            clean.push(ch);
            if clean.len() >= 64 {
                break;
            }
        }
    }
    let clean = clean.trim_matches('.');
    if clean.is_empty() {
        "KuroCat-Report.png".to_string()
    } else {
        format!("{clean}.png")
    }
}

#[cfg(windows)]
fn resolve_windows_desktop_dir() -> Option<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    const CSIDL_DESKTOPDIRECTORY: i32 = 0x0010;
    const SHGFP_TYPE_CURRENT: u32 = 0;

    #[link(name = "shell32")]
    extern "system" {
        fn SHGetFolderPathW(
            hwnd: *mut std::ffi::c_void,
            csidl: i32,
            htoken: *mut std::ffi::c_void,
            dwflags: u32,
            pszpath: *mut u16,
        ) -> i32;
    }

    let mut buf = [0u16; 260];
    let hr = unsafe {
        SHGetFolderPathW(
            std::ptr::null_mut(),
            CSIDL_DESKTOPDIRECTORY,
            std::ptr::null_mut(),
            SHGFP_TYPE_CURRENT,
            buf.as_mut_ptr(),
        )
    };
    if hr == 0 {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        if len > 0 {
            let p = PathBuf::from(OsString::from_wide(&buf[..len]));
            if p.is_dir() {
                return Some(p);
            }
        }
    }
    None
}

#[cfg(any(test, all(not(windows), not(target_os = "macos"))))]
fn parse_xdg_desktop_dir(content: &str, home: &str) -> Option<PathBuf> {
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some(rest) = line.strip_prefix("XDG_DESKTOP_DIR=") else {
            continue;
        };
        let val = rest.trim().trim_matches('"').trim_matches('\'');
        if val.is_empty() {
            continue;
        }
        let expanded = if let Some(tail) = val.strip_prefix("$HOME/") {
            PathBuf::from(home).join(tail)
        } else if val == "$HOME" {
            PathBuf::from(home)
        } else if let Some(tail) = val.strip_prefix("${HOME}/") {
            PathBuf::from(home).join(tail)
        } else {
            PathBuf::from(val)
        };
        return Some(expanded);
    }
    None
}

fn preferred_export_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Some(desktop) = resolve_windows_desktop_dir() {
            return desktop;
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let desktop = PathBuf::from(&profile).join("Desktop");
            if desktop.is_dir() {
                return desktop;
            }
            let onedrive_desktop = PathBuf::from(&profile).join("OneDrive").join("Desktop");
            if onedrive_desktop.is_dir() {
                return onedrive_desktop;
            }
            let pics = PathBuf::from(&profile).join("Pictures");
            if pics.is_dir() {
                return pics;
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(home) = std::env::var("HOME") {
            let desktop = PathBuf::from(&home).join("Desktop");
            if desktop.is_dir() {
                return desktop;
            }
            let pics = PathBuf::from(&home).join("Pictures");
            if pics.is_dir() {
                return pics;
            }
        }
    }
    #[cfg(all(not(windows), not(target_os = "macos")))]
    {
        if let Ok(home) = std::env::var("HOME") {
            if let Ok(xdg_env) = std::env::var("XDG_DESKTOP_DIR") {
                let p = PathBuf::from(xdg_env.trim());
                if p.is_dir() {
                    return p;
                }
            }
            let config_base = std::env::var("XDG_CONFIG_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|_| PathBuf::from(&home).join(".config"));
            if let Ok(content) = fs::read_to_string(config_base.join("user-dirs.dirs")) {
                if let Some(p) = parse_xdg_desktop_dir(&content, &home) {
                    if p.is_dir() {
                        return p;
                    }
                }
            }
            for sub in ["Desktop", "桌面", "Pictures", "图片"] {
                let cand = PathBuf::from(&home).join(sub);
                if cand.is_dir() {
                    return cand;
                }
            }
        }
    }
    crate::config::app_data_dir().join("exports")
}

fn unique_path_in_dir(dir: &Path, filename: &str) -> PathBuf {
    let first = dir.join(filename);
    if !first.exists() {
        return first;
    }
    let stem = filename.strip_suffix(".png").unwrap_or(filename);
    for idx in 2..=999 {
        let cand = dir.join(format!("{stem}-{idx}.png"));
        if !cand.exists() {
            return cand;
        }
    }
    dir.join(format!("{stem}-export.png"))
}

pub fn save_png_data_url(data_url: &str, suggested_filename: &str) -> Result<String, String> {
    let bytes = decode_png_data_url(data_url)?;
    let dir = preferred_export_dir();
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建导出目录: {e}"))?;
    let name = sanitize_png_filename(suggested_filename);
    let dest = unique_path_in_dir(&dir, &name);
    fs::write(&dest, &bytes).map_err(|e| format!("保存战绩图失败: {e}"))?;
    Ok(dest.to_string_lossy().to_string())
}

pub fn copy_png_data_url(data_url: &str) -> Result<(), String> {
    let bytes = decode_png_data_url(data_url)?;
    let tmp_path = std::env::temp_dir().join(format!(
        "kurocat-skill-clip-{}.png",
        std::process::id()
    ));
    fs::write(&tmp_path, &bytes).map_err(|e| format!("写入剪贴板临时图片失败: {e}"))?;
    let res = copy_png_file_to_clipboard(&tmp_path);
    let _ = fs::remove_file(&tmp_path);
    res
}

#[cfg(windows)]
fn copy_png_file_to_clipboard(path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let path_str = path.to_string_lossy().replace('\'', "''");
    let script = format!(
        "Add-Type -AssemblyName System.Windows.Forms; \
         Add-Type -AssemblyName System.Drawing; \
         $img = [System.Drawing.Image]::FromFile('{path_str}'); \
         try {{ [System.Windows.Forms.Clipboard]::SetImage($img) }} finally {{ $img.Dispose() }}"
    );
    let out = Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-WindowStyle",
            "Hidden",
            "-Command",
            &script,
        ])
        .output()
        .map_err(|e| format!("写入系统剪贴板失败: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if err.is_empty() {
            "复制图片到剪贴板失败".to_string()
        } else {
            format!("复制图片到剪贴板失败: {err}")
        });
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn copy_png_file_to_clipboard(path: &Path) -> Result<(), String> {
    use std::process::Command;
    let escaped = path.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\"");
    let script = format!("set the clipboard to (read (POSIX file \"{escaped}\") as «class PNGf»)");
    let out = Command::new("/usr/bin/osascript")
        .args(["-e", &script])
        .output()
        .map_err(|e| format!("写入剪贴板失败: {e}"))?;
    if !out.status.success() {
        return Err("复制图片到 macOS 剪贴板失败".to_string());
    }
    Ok(())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn copy_png_file_to_clipboard(path: &Path) -> Result<(), String> {
    use std::process::{Command, Stdio};
    let bytes = fs::read(path).map_err(|e| format!("读取临时图片失败: {e}"))?;
    if std::env::var_os("WAYLAND_DISPLAY").is_some() {
        if let Ok(mut child) = Command::new("wl-copy")
            .args(["--type", "image/png"])
            .stdin(Stdio::piped())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                use std::io::Write;
                let _ = stdin.write_all(&bytes);
            }
            if child.wait().map(|s| s.success()).unwrap_or(false) {
                return Ok(());
            }
        }
    }
    let out = Command::new("xclip")
        .args(["-selection", "clipboard", "-t", "image/png", "-i"])
        .arg(path)
        .output()
        .map_err(|_| "未检测到 wl-copy 或 xclip，请使用「保存高清 PNG」".to_string())?;
    if !out.status.success() {
        return Err("复制图片到 Linux 剪贴板失败，请改用「保存高清 PNG」".to_string());
    }
    Ok(())
}

/// Writes UTF-8 plain text directly to the OS system clipboard.
/// Serves as a reliable native fallback when WebKit/WebView2 rejects async clipboard writes
/// (e.g., macOS 15 floating panels under `tauri://localhost` or Linux Wayland after polkit dialogs).
pub fn copy_text_to_system_clipboard(text: &str) -> Result<(), String> {
    const MAX_CLIPBOARD_TEXT_BYTES: usize = 4 * 1024 * 1024;
    if text.len() > MAX_CLIPBOARD_TEXT_BYTES {
        return Err("剪贴板文本超出 4 MB 上限".to_string());
    }
    copy_text_to_system_clipboard_impl(text)
}

#[cfg(windows)]
fn copy_text_to_system_clipboard_impl(text: &str) -> Result<(), String> {
    use std::ffi::c_void;
    use std::time::Duration;

    const CF_UNICODETEXT: u32 = 13;
    const GMEM_MOVEABLE: u32 = 0x0002;

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(hwnd_new_owner: *mut c_void) -> i32;
        fn EmptyClipboard() -> i32;
        fn SetClipboardData(uformat: u32, hmem: *mut c_void) -> *mut c_void;
        fn CloseClipboard() -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(uflags: u32, dwbytes: usize) -> *mut c_void;
        fn GlobalLock(hmem: *mut c_void) -> *mut c_void;
        fn GlobalUnlock(hmem: *mut c_void) -> i32;
        fn GlobalFree(hmem: *mut c_void) -> *mut c_void;
    }

    let utf16: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let byte_len = utf16.len() * std::mem::size_of::<u16>();

    let mut opened = false;
    for _ in 0..5 {
        if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
            opened = true;
            break;
        }
        std::thread::sleep(Duration::from_millis(12));
    }
    if !opened {
        return Err("无法打开 Windows 剪贴板（可能正被其他程序占用）".to_string());
    }

    let result = unsafe {
        if EmptyClipboard() == 0 {
            Err("清空 Windows 剪贴板失败".to_string())
        } else {
            let hmem = GlobalAlloc(GMEM_MOVEABLE, byte_len);
            if hmem.is_null() {
                Err("分配剪贴板内存失败".to_string())
            } else {
                let locked = GlobalLock(hmem) as *mut u16;
                if locked.is_null() {
                    let _ = GlobalFree(hmem);
                    Err("锁定剪贴板内存失败".to_string())
                } else {
                    std::ptr::copy_nonoverlapping(utf16.as_ptr(), locked, utf16.len());
                    let _ = GlobalUnlock(hmem);
                    if SetClipboardData(CF_UNICODETEXT, hmem).is_null() {
                        let _ = GlobalFree(hmem);
                        Err("写入 Windows 剪贴板失败".to_string())
                    } else {
                        // Ownership of hmem transferred to OS on success.
                        Ok(())
                    }
                }
            }
        }
    };
    unsafe {
        let _ = CloseClipboard();
    }
    result
}

#[cfg(target_os = "macos")]
fn copy_text_to_system_clipboard_impl(text: &str) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let mut child = Command::new("/usr/bin/pbcopy")
        .env("LANG", "en_US.UTF-8")
        .env("LC_ALL", "en_US.UTF-8")
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("启动 pbcopy 失败: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("写入 pbcopy 失败: {e}"))?;
    }
    let status = child.wait().map_err(|e| format!("等待 pbcopy 失败: {e}"))?;
    if !status.success() {
        return Err("写入 macOS 剪贴板失败".to_string());
    }
    Ok(())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn copy_text_to_system_clipboard_impl(text: &str) -> Result<(), String> {
    use std::io::Write;
    use std::process::{Command, Stdio};

    let run_pipe = |prog: &str, args: &[&str]| -> bool {
        let Ok(mut child) = Command::new(prog)
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        else {
            return false;
        };
        if let Some(mut stdin) = child.stdin.take() {
            if stdin.write_all(text.as_bytes()).is_err() {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
        child.wait().map(|s| s.success()).unwrap_or(false)
    };

    if std::env::var_os("WAYLAND_DISPLAY").is_some() && run_pipe("wl-copy", &[]) {
        return Ok(());
    }
    if run_pipe("xclip", &["-selection", "clipboard"]) {
        return Ok(());
    }
    if run_pipe("xsel", &["--clipboard", "--input"]) {
        return Ok(());
    }
    Err("未检测到 wl-copy、xclip 或 xsel，无法写入 Linux 剪贴板".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_valid_png_and_reject_invalid() {
        let mut fake_png = PNG_MAGIC.to_vec();
        fake_png.extend_from_slice(&[0, 0, 0, 0]);
        // Base64 of \x89PNG\r\n\x1a\n\x00\x00\x00\x00
        let url = "data:image/png;base64,iVBORw0KGgoAAAAA";
        let decoded = decode_png_data_url(url).unwrap();
        assert_eq!(decoded, fake_png);
        assert!(decode_png_data_url("data:image/jpeg;base64,AAAA").is_err());
        assert!(decode_png_data_url("data:image/png;base64,AAAA").is_err());
    }

    #[test]
    fn sanitize_filename_blocks_traversal() {
        assert_eq!(
            sanitize_png_filename("../../etc/passwd.png"),
            "passwd.png"
        );
        assert_eq!(
            sanitize_png_filename("KuroCat-Report-2026-12-09.png"),
            "KuroCat-Report-2026-12-09.png"
        );
    }

    #[test]
    fn parse_xdg_desktop_dir_handles_localized_and_custom_paths() {
        let sample = "# XDG\nXDG_DESKTOP_DIR=\"$HOME/桌面\"\nXDG_PICTURES_DIR=\"$HOME/图片\"\n";
        assert_eq!(
            parse_xdg_desktop_dir(sample, "/home/alice"),
            Some(PathBuf::from("/home/alice").join("桌面"))
        );
        let abs = "XDG_DESKTOP_DIR=\"/data/desktop\"\n";
        assert_eq!(
            parse_xdg_desktop_dir(abs, "/home/alice"),
            Some(PathBuf::from("/data/desktop"))
        );
    }

    #[cfg(windows)]
    #[test]
    fn windows_preferred_export_dir_resolves_real_shell_desktop() {
        let dir = preferred_export_dir();
        assert!(dir.is_dir(), "resolved export dir must exist: {:?}", dir);
        let resolved = resolve_windows_desktop_dir();
        assert_eq!(
            resolved,
            Some(dir.clone()),
            "should resolve Windows Known Folder Desktop instead of hardcoding USERPROFILE\\Desktop"
        );
    }
}
