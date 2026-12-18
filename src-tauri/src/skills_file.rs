//! User-consented local text file import/export for KuroCat Skill API v2 (`file.local`).
//!
//! Security guarantees:
//! - Skills can NEVER supply arbitrary filesystem paths; every read/write MUST go through a native
//!   OS file picker dialog so the user explicitly chooses the single target file.
//! - Strictly limited to safe plain-text extensions (`txt`, `md`, `json`, `csv`, `tsv`, `yaml`,
//!   `yml`, `lrc`) — executable/script extensions are always rejected.
//! - Caps payload size at 2 MB UTF-8 and only returns the file basename (never leaks full local
//!   paths or OS usernames to sandboxed skills).
//! - Uses Win32 `comdlg32.dll` (`GetOpenFileNameW` / `GetSaveFileNameW`) on Windows for instant
//!   native dialogs with full Windows 7 SP1 + x86/x64 compatibility and zero extra crates.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

pub const MAX_SKILL_TEXT_FILE_BYTES: usize = 2 * 1024 * 1024;

const ALLOWED_TEXT_EXTENSIONS: &[&str] = &[
    "txt", "md", "json", "csv", "tsv", "yaml", "yml", "lrc",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillFilePickResult {
    pub cancelled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<usize>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillFileSaveResult {
    pub cancelled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<usize>,
}

pub fn sanitize_allowed_extensions(raw: Option<&[String]>) -> Vec<&'static str> {
    let Some(list) = raw else {
        return vec!["txt", "json", "md", "csv"];
    };
    let mut out: Vec<&'static str> = Vec::new();
    for item in list {
        let norm = item.trim().trim_start_matches('.').to_ascii_lowercase();
        if let Some(&allowed) = ALLOWED_TEXT_EXTENSIONS.iter().find(|&&e| e == norm) {
            if !out.contains(&allowed) {
                out.push(allowed);
            }
        }
    }
    if out.is_empty() {
        vec!["txt", "json", "md", "csv"]
    } else {
        out
    }
}

pub fn sanitize_default_text_filename(suggested: Option<&str>, exts: &[&str]) -> String {
    let fallback_ext = exts.first().copied().unwrap_or("txt");
    let raw = suggested
        .unwrap_or("")
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("");
    let (stem_raw, ext_raw) = match raw.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s, Some(e.to_ascii_lowercase())),
        _ => (raw, None),
    };
    let ext = ext_raw
        .as_deref()
        .and_then(|e| exts.iter().copied().find(|&ok| ok == e))
        .unwrap_or(fallback_ext);

    let mut clean_stem = String::with_capacity(stem_raw.len().min(64));
    for ch in stem_raw.chars() {
        if ch.is_alphanumeric() || matches!(ch, '-' | '_' | ' ' | '.') {
            clean_stem.push(ch);
            if clean_stem.len() >= 64 {
                break;
            }
        }
    }
    let trimmed = clean_stem.trim().trim_matches('.');
    if trimmed.is_empty() {
        format!("kurocat-skill.{ext}")
    } else {
        format!("{trimmed}.{ext}")
    }
}

fn validate_chosen_extension(path: &Path, allowed: &[&str]) -> Result<(), String> {
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if ext.is_empty() || !allowed.iter().any(|&a| a == ext) {
        return Err(format!(
            "仅允许受支持的安全文本格式（{}）",
            allowed.join(", ")
        ));
    }
    Ok(())
}

fn basename_only(path: &Path) -> String {
    path.file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file.txt")
        .to_string()
}

pub fn pick_text_file(
    title: Option<&str>,
    extensions: Option<&[String]>,
) -> Result<SkillFilePickResult, String> {
    let allowed = sanitize_allowed_extensions(extensions);
    let clean_title = title
        .map(|s| s.trim().chars().take(64).collect::<String>())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "KuroCat · 选择导入文本文件".to_string());

    let Some(path) = show_open_dialog(&clean_title, &allowed)? else {
        return Ok(SkillFilePickResult {
            cancelled: true,
            name: None,
            content: None,
            bytes: None,
        });
    };

    validate_chosen_extension(&path, &allowed)?;
    let meta = fs::metadata(&path).map_err(|e| format!("无法读取文件信息: {e}"))?;
    if meta.len() as usize > MAX_SKILL_TEXT_FILE_BYTES {
        return Err("所选文件超过 2 MB 安全读取上限".to_string());
    }
    let bytes = fs::read(&path).map_err(|e| format!("读取文件失败: {e}"))?;
    if bytes.len() > MAX_SKILL_TEXT_FILE_BYTES {
        return Err("所选文件超过 2 MB 安全读取上限".to_string());
    }
    let content = String::from_utf8(bytes)
        .map_err(|_| "文件不是有效的 UTF-8 文本编码".to_string())?;
    let byte_len = content.len();
    Ok(SkillFilePickResult {
        cancelled: false,
        name: Some(basename_only(&path)),
        content: Some(content),
        bytes: Some(byte_len),
    })
}

pub fn save_text_file(
    title: Option<&str>,
    default_name: Option<&str>,
    extensions: Option<&[String]>,
    content: &str,
) -> Result<SkillFileSaveResult, String> {
    if content.len() > MAX_SKILL_TEXT_FILE_BYTES {
        return Err("导出的文本体积超过 2 MB 安全上限".to_string());
    }
    let allowed = sanitize_allowed_extensions(extensions);
    let clean_title = title
        .map(|s| s.trim().chars().take(64).collect::<String>())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "KuroCat · 导出文本文件".to_string());
    let clean_name = sanitize_default_text_filename(default_name, &allowed);

    let Some(mut path) = show_save_dialog(&clean_title, &clean_name, &allowed)? else {
        return Ok(SkillFileSaveResult {
            cancelled: true,
            name: None,
            bytes: None,
        });
    };

    if path.extension().is_none() {
        if let Some(ext) = allowed.first() {
            path.set_extension(ext);
        }
    }
    validate_chosen_extension(&path, &allowed)?;
    fs::write(&path, content.as_bytes()).map_err(|e| format!("保存文件失败: {e}"))?;
    Ok(SkillFileSaveResult {
        cancelled: false,
        name: Some(basename_only(&path)),
        bytes: Some(content.len()),
    })
}

#[cfg(windows)]
fn build_win_filter_wide(allowed: &[&str]) -> Vec<u16> {
    let patterns: Vec<String> = allowed.iter().map(|e| format!("*.{e}")).collect();
    let joined = patterns.join(";");
    let label = format!("Text Files ({})", joined);
    let mut wide: Vec<u16> = Vec::new();
    wide.extend(label.encode_utf16());
    wide.push(0);
    wide.extend(joined.encode_utf16());
    wide.push(0);
    wide.push(0);
    wide
}

#[cfg(windows)]
#[repr(C)]
struct OpenFileNameW {
    l_struct_size: u32,
    hwnd_owner: isize,
    h_instance: isize,
    lpstr_filter: *const u16,
    lpstr_custom_filter: *mut u16,
    n_max_cust_filter: u32,
    n_filter_index: u32,
    lpstr_file: *mut u16,
    n_max_file: u32,
    lpstr_file_title: *mut u16,
    n_max_file_title: u32,
    lpstr_initial_dir: *const u16,
    lpstr_title: *const u16,
    flags: u32,
    n_file_offset: u16,
    n_file_extension: u16,
    lpstr_def_ext: *const u16,
    l_cust_data: isize,
    lpfn_hook: isize,
    lp_template_name: *const u16,
    pv_reserved: *mut core::ffi::c_void,
    dw_reserved: u32,
    flags_ex: u32,
}

#[cfg(windows)]
#[link(name = "comdlg32")]
extern "system" {
    fn GetOpenFileNameW(lpofn: *mut OpenFileNameW) -> i32;
    fn GetSaveFileNameW(lpofn: *mut OpenFileNameW) -> i32;
}

#[cfg(windows)]
fn show_open_dialog(title: &str, allowed: &[&str]) -> Result<Option<PathBuf>, String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    const OFN_FILEMUSTEXIST: u32 = 0x0000_1000;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_EXPLORER: u32 = 0x0008_0000;

    let filter = build_win_filter_wide(allowed);
    let title_w: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
    let mut file_buf = vec![0u16; 4096];

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: 0,
        h_instance: 0,
        lpstr_filter: filter.as_ptr(),
        lpstr_custom_filter: std::ptr::null_mut(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: file_buf.len() as u32,
        lpstr_file_title: std::ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: std::ptr::null(),
        lpstr_title: title_w.as_ptr(),
        flags: OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: std::ptr::null(),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if ok == 0 {
        return Ok(None);
    }
    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    if len == 0 {
        return Ok(None);
    }
    Ok(Some(PathBuf::from(OsString::from_wide(&file_buf[..len]))))
}

#[cfg(windows)]
fn show_save_dialog(
    title: &str,
    default_name: &str,
    allowed: &[&str],
) -> Result<Option<PathBuf>, String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    const OFN_OVERWRITEPROMPT: u32 = 0x0000_0002;
    const OFN_PATHMUSTEXIST: u32 = 0x0000_0800;
    const OFN_NOCHANGEDIR: u32 = 0x0000_0008;
    const OFN_EXPLORER: u32 = 0x0008_0000;

    let filter = build_win_filter_wide(allowed);
    let title_w: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
    let def_ext_w: Vec<u16> = allowed
        .first()
        .copied()
        .unwrap_or("txt")
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let mut file_buf = vec![0u16; 4096];
    for (dst, src) in file_buf.iter_mut().zip(default_name.encode_utf16()) {
        *dst = src;
    }

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner: 0,
        h_instance: 0,
        lpstr_filter: filter.as_ptr(),
        lpstr_custom_filter: std::ptr::null_mut(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: file_buf.len() as u32,
        lpstr_file_title: std::ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: std::ptr::null(),
        lpstr_title: title_w.as_ptr(),
        flags: OFN_OVERWRITEPROMPT | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_EXPLORER,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: def_ext_w.as_ptr(),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    let ok = unsafe { GetSaveFileNameW(&mut ofn) };
    if ok == 0 {
        return Ok(None);
    }
    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    if len == 0 {
        return Ok(None);
    }
    Ok(Some(PathBuf::from(OsString::from_wide(&file_buf[..len]))))
}

#[cfg(target_os = "macos")]
fn show_open_dialog(title: &str, allowed: &[&str]) -> Result<Option<PathBuf>, String> {
    use std::process::Command;
    let esc_title = title.replace('\\', "\\\\").replace('"', "\\\"");
    let types = allowed
        .iter()
        .map(|e| format!("\"{e}\""))
        .collect::<Vec<_>>()
        .join(", ");
    let script = format!(
        "POSIX path of (choose file with prompt \"{esc_title}\" of type {{{types}}})"
    );
    let out = Command::new("osascript")
        .args(["-e", &script])
        .output()
        .map_err(|e| format!("无法打开文件选择框: {e}"))?;
    if !out.status.success() {
        return Ok(None);
    }
    let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok(if p.is_empty() { None } else { Some(PathBuf::from(p)) })
}

#[cfg(target_os = "macos")]
fn show_save_dialog(
    title: &str,
    default_name: &str,
    _allowed: &[&str],
) -> Result<Option<PathBuf>, String> {
    use std::process::Command;
    let esc_title = title.replace('\\', "\\\\").replace('"', "\\\"");
    let esc_name = default_name.replace('\\', "\\\\").replace('"', "\\\"");
    let script = format!(
        "POSIX path of (choose file name with prompt \"{esc_title}\" default name \"{esc_name}\")"
    );
    let out = Command::new("osascript")
        .args(["-e", &script])
        .output()
        .map_err(|e| format!("无法打开文件保存框: {e}"))?;
    if !out.status.success() {
        return Ok(None);
    }
    let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
    Ok(if p.is_empty() { None } else { Some(PathBuf::from(p)) })
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn show_open_dialog(title: &str, allowed: &[&str]) -> Result<Option<PathBuf>, String> {
    use std::process::Command;
    let filter_pats = allowed
        .iter()
        .map(|e| format!("*.{e}"))
        .collect::<Vec<_>>()
        .join(" ");
    let filter_arg = format!("Text Files | {filter_pats}");
    if let Ok(out) = Command::new("zenity")
        .args([
            "--file-selection",
            "--title",
            title,
            "--file-filter",
            &filter_arg,
        ])
        .output()
    {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return Ok(if p.is_empty() { None } else { Some(PathBuf::from(p)) });
        }
        return Ok(None);
    }
    if let Ok(out) = Command::new("kdialog")
        .args(["--getopenfilename", ".", &filter_pats, "--title", title])
        .output()
    {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return Ok(if p.is_empty() { None } else { Some(PathBuf::from(p)) });
        }
        return Ok(None);
    }
    Err("当前 Linux 环境缺少 zenity 或 kdialog 文件选择对话框".to_string())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
fn show_save_dialog(
    title: &str,
    default_name: &str,
    allowed: &[&str],
) -> Result<Option<PathBuf>, String> {
    use std::process::Command;
    let filter_pats = allowed
        .iter()
        .map(|e| format!("*.{e}"))
        .collect::<Vec<_>>()
        .join(" ");
    let filter_arg = format!("Text Files | {filter_pats}");
    if let Ok(out) = Command::new("zenity")
        .args([
            "--file-selection",
            "--save",
            "--confirm-overwrite",
            "--title",
            title,
            "--filename",
            default_name,
            "--file-filter",
            &filter_arg,
        ])
        .output()
    {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return Ok(if p.is_empty() { None } else { Some(PathBuf::from(p)) });
        }
        return Ok(None);
    }
    if let Ok(out) = Command::new("kdialog")
        .args([
            "--getsavefilename",
            default_name,
            &filter_pats,
            "--title",
            title,
        ])
        .output()
    {
        if out.status.success() {
            let p = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return Ok(if p.is_empty() { None } else { Some(PathBuf::from(p)) });
        }
        return Ok(None);
    }
    Err("当前 Linux 环境缺少 zenity 或 kdialog 文件保存对话框".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_extensions_blocks_executables_and_keeps_safe_text() {
        let req = vec![
            ".exe".to_string(),
            "bat".to_string(),
            "JSON".to_string(),
            ".md".to_string(),
            "ps1".to_string(),
            "html".to_string(),
        ];
        assert_eq!(sanitize_allowed_extensions(Some(&req)), vec!["json", "md"]);
        assert_eq!(
            sanitize_allowed_extensions(Some(&["exe".to_string(), "dll".to_string()])),
            vec!["txt", "json", "md", "csv"]
        );
    }

    #[test]
    fn sanitize_default_name_strips_paths_and_enforces_extension() {
        let exts = &["json", "txt"];
        assert_eq!(
            sanitize_default_text_filename(Some("../../evil.exe"), exts),
            "evil.json"
        );
        assert_eq!(
            sanitize_default_text_filename(Some("vocab-list.txt"), exts),
            "vocab-list.txt"
        );
        assert_eq!(
            sanitize_default_text_filename(Some("   "), exts),
            "kurocat-skill.json"
        );
    }
}
