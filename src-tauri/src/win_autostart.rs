//! Windows Task Scheduler (native COM `ITaskService`) elevated autostart + mutual-exclusion policy.
//!
//! Architecture:
//! - Standard autostart uses `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\KuroCat` (no UAC).
//! - Elevated autostart uses Task Scheduler `\KuroCat\AutoStartAdmin` (`LogonTrigger` + `HighestAvailable`).
//!   Users only approve UAC once when enabling/disabling (or 0 times if KuroCat is already elevated);
//!   every subsequent Windows logon launches KuroCat silently with Administrator privileges.
//! - The two channels are strictly mutually exclusive so Windows never double-launches normal + admin copies.

pub const ADMIN_TASK_FOLDER_NAME: &str = "KuroCat";
pub const ADMIN_TASK_NAME: &str = "AutoStartAdmin";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AdminAutostartCliAction {
    Enable { user_sid: Option<String> },
    Disable,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WindowsRunQuery {
    Absent,
    Enabled(String),
    DisabledByWindows(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AdminTaskQuery {
    Absent,
    Present {
        exe_path: Option<String>,
        enabled: bool,
        target_exists: bool,
    },
    AccessDenied,
    Error(String),
}

/// Evaluates Windows 10/11 `Explorer\StartupApproved\Run` binary state.
/// Per Windows Shell convention, an even first byte (`0x00`, `0x02`, `0x06`) means Enabled,
/// while an odd first byte (`0x01`, `0x03`, `0x05`, `0x07`) means Disabled in Task Manager / Settings.
pub fn is_startup_approved_disabled(raw: &[u8]) -> bool {
    raw.first().is_some_and(|b| (b & 0x01) != 0)
}

/// Returns `true` if a Windows `AppCompatFlags\Layers` string contains the `RUNASADMIN` token,
/// which causes Explorer's `HKCU\...\Run` logon launcher to silently skip the executable with
/// `ERROR_ELEVATION_REQUIRED (740)`.
pub fn has_runasadmin_compat_flag(value: &str) -> bool {
    value
        .split_whitespace()
        .any(|tok| tok.eq_ignore_ascii_case("RUNASADMIN"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AutostartApplyErrorKind {
    Cancelled,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AutostartApplyError {
    pub kind: AutostartApplyErrorKind,
    pub message: String,
}

impl AutostartApplyError {
    pub fn cancelled() -> Self {
        Self {
            kind: AutostartApplyErrorKind::Cancelled,
            message: "UAC_CANCELLED".to_string(),
        }
    }

    pub fn failed(msg: impl Into<String>) -> Self {
        Self {
            kind: AutostartApplyErrorKind::Failed,
            message: msg.into(),
        }
    }
}

/// Validates a Windows security identifier string such as `S-1-5-21-...`.
pub fn is_valid_windows_user_sid(sid: &str) -> bool {
    let trimmed = sid.trim();
    if !trimmed.starts_with("S-1-") || trimmed.len() < 7 || trimmed.len() > 96 {
        return false;
    }
    let mut parts = trimmed.split('-');
    let Some("S") = parts.next() else {
        return false;
    };
    let mut count = 0usize;
    for seg in parts {
        if seg.is_empty() || !seg.bytes().all(|b| b.is_ascii_digit()) {
            return false;
        }
        count += 1;
    }
    count >= 2
}

/// Parses `--admin-autostart enable [--user-sid S-1-...] | disable`.
/// Intentionally does NOT accept an arbitrary executable path: elevated registration always binds
/// to `std::env::current_exe()` so local callers cannot abuse the helper to register other binaries.
pub fn parse_admin_autostart_cli_action<I, S>(args: I) -> Option<AdminAutostartCliAction>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let list: Vec<String> = args.into_iter().map(|s| s.as_ref().to_string()).collect();
    let idx = list.iter().position(|a| a == "--admin-autostart")?;
    let mode = list.get(idx + 1)?.trim().to_ascii_lowercase();
    match mode.as_str() {
        "enable" => {
            let mut user_sid = None;
            if let Some(sid_idx) = list.iter().position(|a| a == "--user-sid") {
                if let Some(raw) = list.get(sid_idx + 1) {
                    let trimmed = raw.trim();
                    if is_valid_windows_user_sid(trimmed) {
                        user_sid = Some(trimmed.to_string());
                    }
                }
            }
            Some(AdminAutostartCliAction::Enable { user_sid })
        }
        "disable" => Some(AdminAutostartCliAction::Disable),
        _ => None,
    }
}

pub fn xml_escape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn xml_unescape(raw: &str) -> String {
    raw.replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// Builds Task Scheduler 1.2 XML for silent, elevated logon startup:
/// - `HighestAvailable` + `InteractiveToken` bound to the interactive user SID (zero UAC at logon)
/// - `Delay = PT3S` so Explorer & system tray are ready before KuroCat registers its tray icon
/// - `DisallowStartIfOnBatteries = false` & `StopIfGoingOnBatteries = false` (laptop safe)
/// - `ExecutionTimeLimit = PT0S` (never killed after 72 hours)
/// - `MultipleInstancesPolicy = IgnoreNew`
pub fn build_admin_autostart_task_xml(exe_path: &str, working_dir: &str, user_id: &str) -> String {
    let command = if exe_path.starts_with('"') && exe_path.ends_with('"') {
        exe_path.to_string()
    } else {
        format!("\"{}\"", exe_path)
    };
    let cmd_xml = xml_escape(&command);
    let dir_xml = xml_escape(working_dir);
    let user_xml = xml_escape(user_id);

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-16\"?>\r\n\
<Task version=\"1.2\" xmlns=\"http://schemas.microsoft.com/windows/2004/02/mit/task\">\r\n\
  <RegistrationInfo>\r\n\
    <Author>KuroCat</Author>\r\n\
    <Description>KuroCat desktop companion elevated autostart</Description>\r\n\
  </RegistrationInfo>\r\n\
  <Triggers>\r\n\
    <LogonTrigger>\r\n\
      <Enabled>true</Enabled>\r\n\
      <UserId>{user_xml}</UserId>\r\n\
      <Delay>PT3S</Delay>\r\n\
    </LogonTrigger>\r\n\
  </Triggers>\r\n\
  <Principals>\r\n\
    <Principal id=\"Author\">\r\n\
      <UserId>{user_xml}</UserId>\r\n\
      <LogonType>InteractiveToken</LogonType>\r\n\
      <RunLevel>HighestAvailable</RunLevel>\r\n\
    </Principal>\r\n\
  </Principals>\r\n\
  <Settings>\r\n\
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>\r\n\
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>\r\n\
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>\r\n\
    <AllowHardTerminate>true</AllowHardTerminate>\r\n\
    <StartWhenAvailable>false</StartWhenAvailable>\r\n\
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>\r\n\
    <IdleSettings>\r\n\
      <StopOnIdleEnd>false</StopOnIdleEnd>\r\n\
      <RestartOnIdle>false</RestartOnIdle>\r\n\
    </IdleSettings>\r\n\
    <AllowStartOnDemand>true</AllowStartOnDemand>\r\n\
    <Enabled>true</Enabled>\r\n\
    <Hidden>false</Hidden>\r\n\
    <RunOnlyIfIdle>false</RunOnlyIfIdle>\r\n\
    <WakeToRun>false</WakeToRun>\r\n\
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>\r\n\
    <Priority>7</Priority>\r\n\
  </Settings>\r\n\
  <Actions Context=\"Author\">\r\n\
    <Exec>\r\n\
      <Command>{cmd_xml}</Command>\r\n\
      <WorkingDirectory>{dir_xml}</WorkingDirectory>\r\n\
    </Exec>\r\n\
  </Actions>\r\n\
</Task>\r\n"
    )
}

/// Extracts the unquoted executable path from Task Scheduler `<Command>...</Command>` XML.
pub fn extract_command_from_task_xml(xml: &str) -> Option<String> {
    let start_tag = "<Command>";
    let end_tag = "</Command>";
    let start = xml.find(start_tag)? + start_tag.len();
    let end = start + xml[start..].find(end_tag)?;
    let unescaped = xml_unescape(xml[start..end].trim());
    let cleaned = unescaped.trim().trim_matches('"').trim();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned.to_string())
    }
}

/// Checks whether a Task Scheduler 1.2 XML definition keeps both `<Settings>` and `<LogonTrigger>`
/// enabled (each defaults to `true` when `<Enabled>` is omitted per the MS Task Scheduler schema).
pub fn is_task_xml_enabled(xml: &str) -> bool {
    fn section_enabled(xml: &str, open: &str, close: &str) -> bool {
        let Some(s) = xml.find(open) else {
            return true;
        };
        let rest = &xml[s + open.len()..];
        let Some(e) = rest.find(close) else {
            return true;
        };
        let body = &rest[..e];
        let Some(es) = body.find("<Enabled>") else {
            return true;
        };
        let after = &body[es + "<Enabled>".len()..];
        let Some(ee) = after.find("</Enabled>") else {
            return true;
        };
        !after[..ee].trim().eq_ignore_ascii_case("false")
    }

    section_enabled(xml, "<Settings>", "</Settings>")
        && section_enabled(xml, "<LogonTrigger>", "</LogonTrigger>")
}

pub fn paths_match_windows_exe(a: &str, b: &str) -> bool {
    let norm = |s: &str| {
        s.trim()
            .trim_matches('"')
            .replace('/', "\\")
            .to_ascii_lowercase()
    };
    norm(a) == norm(b)
}

/// Pure startup reconciliation logic comparing persisted settings against actual Windows state.
/// Returns `(next_autostart, next_autostart_admin, needs_refresh_run, needs_refresh_task)`.
pub fn reconcile_windows_autostart_state(
    saved_autostart: bool,
    saved_autostart_admin: bool,
    run_query: &WindowsRunQuery,
    task_query: &AdminTaskQuery,
    current_exe: &str,
    self_elevated: bool,
) -> (bool, bool, bool, bool) {
    match task_query {
        AdminTaskQuery::Present {
            exe_path,
            enabled: true,
            target_exists,
        } => {
            let matches_current = exe_path
                .as_deref()
                .is_some_and(|p| paths_match_windows_exe(p, current_exe));
            if matches_current {
                let needs_cleanup_run = !matches!(run_query, WindowsRunQuery::Absent);
                return (true, true, needs_cleanup_run, false);
            }
            if self_elevated {
                let needs_cleanup_run = !matches!(run_query, WindowsRunQuery::Absent);
                return (true, true, needs_cleanup_run, true);
            }
            if *target_exists {
                // Another existing copy owns the elevated task (e.g. a dev/portable build launched
                // beside an installed copy): keep the active admin status truthful and avoid double-start.
                let needs_cleanup_run = matches!(run_query, WindowsRunQuery::Enabled(_));
                return (true, true, needs_cleanup_run, false);
            }
            // The elevated task points to a deleted/moved executable and we are not elevated so we
            // cannot silently rewrite it. Never claim admin autostart works or delete a working Run key!
            if let WindowsRunQuery::Enabled(run_path) = run_query {
                let stale_run = !paths_match_windows_exe(run_path, current_exe);
                (true, false, stale_run, false)
            } else {
                (false, false, false, false)
            }
        }
        AdminTaskQuery::Present { enabled: false, .. } | AdminTaskQuery::Absent => {
            if let WindowsRunQuery::Enabled(run_path) = run_query {
                let stale_run = !paths_match_windows_exe(run_path, current_exe);
                (true, false, stale_run, false)
            } else {
                // Neither an enabled Task Scheduler entry nor an approved HKCU\Run entry is active.
                (false, false, false, false)
            }
        }
        AdminTaskQuery::AccessDenied | AdminTaskQuery::Error(_) => {
            // Do not overwrite admin intent if Task Scheduler could not be queried.
            let norm_admin = saved_autostart && saved_autostart_admin;
            if saved_autostart && !norm_admin {
                match run_query {
                    WindowsRunQuery::Enabled(run_path) => {
                        let stale_run = !paths_match_windows_exe(run_path, current_exe);
                        (true, false, stale_run, false)
                    }
                    WindowsRunQuery::DisabledByWindows(_) | WindowsRunQuery::Absent => {
                        (false, false, false, false)
                    }
                }
            } else {
                (saved_autostart, norm_admin, false, false)
            }
        }
    }
}

#[cfg(windows)]
mod win_impl {
    use super::*;
    use std::ffi::{c_void, OsStr};
    use std::os::windows::ffi::OsStrExt;
    use windows::core::{BSTR, VARIANT};
    use windows::Win32::Foundation::VARIANT_TRUE;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows::Win32::System::TaskScheduler::{
        ITaskFolder, ITaskService, TaskScheduler, TASK_CREATE_OR_UPDATE,
        TASK_LOGON_INTERACTIVE_TOKEN,
    };
    use windows_sys::Win32::Foundation::{CloseHandle, GetLastError, LocalFree, BOOL, HANDLE};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE,
        KEY_QUERY_VALUE, REG_BINARY, REG_SZ,
    };
    use windows_sys::Win32::System::Threading::{
        GetCurrentProcess, GetExitCodeProcess, WaitForSingleObject,
    };
    use windows_sys::Win32::UI::Shell::{
        ShellExecuteExW, SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

    const ERROR_CANCELLED: u32 = 1223;
    const WAIT_OBJECT_0: u32 = 0;
    const HRESULT_FILE_NOT_FOUND: i32 = 0x80070002u32 as i32;
    const HRESULT_PATH_NOT_FOUND: i32 = 0x80070003u32 as i32;
    const HRESULT_ACCESS_DENIED: i32 = 0x80070005u32 as i32;

    struct ComGuard(bool);
    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe {
                    CoUninitialize();
                }
            }
        }
    }

    fn init_com_sta() -> ComGuard {
        let ok = unsafe {
            CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE).is_ok()
        };
        ComGuard(ok)
    }

    fn to_wide(s: &OsStr) -> Vec<u16> {
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    /// Queries the current process user SID (`S-1-5-21-...`) via Advapi32.
    pub fn current_user_sid() -> Option<String> {
        #[link(name = "advapi32")]
        extern "system" {
            fn OpenProcessToken(
                process_handle: HANDLE,
                desired_access: u32,
                token_handle: *mut HANDLE,
            ) -> BOOL;
            fn GetTokenInformation(
                token_handle: HANDLE,
                token_information_class: u32,
                token_information: *mut c_void,
                token_information_length: u32,
                return_length: *mut u32,
            ) -> BOOL;
            fn ConvertSidToStringSidW(sid: *mut c_void, string_sid: *mut *mut u16) -> BOOL;
        }

        #[repr(C)]
        struct SidAndAttributes {
            sid: *mut c_void,
            attributes: u32,
        }

        const TOKEN_QUERY: u32 = 0x0008;
        const TOKEN_USER_CLASS: u32 = 1;

        unsafe {
            let mut token: HANDLE = std::ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0
                || token.is_null()
            {
                return None;
            }
            let mut needed: u32 = 0;
            let _ = GetTokenInformation(token, TOKEN_USER_CLASS, std::ptr::null_mut(), 0, &mut needed);
            if needed == 0 {
                let _ = CloseHandle(token);
                return None;
            }
            let mut buf = vec![0u8; needed as usize];
            let ok = GetTokenInformation(
                token,
                TOKEN_USER_CLASS,
                buf.as_mut_ptr().cast(),
                needed,
                &mut needed,
            );
            let _ = CloseHandle(token);
            if ok == 0 {
                return None;
            }
            let user = &*(buf.as_ptr().cast::<SidAndAttributes>());
            if user.sid.is_null() {
                return None;
            }
            let mut str_ptr: *mut u16 = std::ptr::null_mut();
            if ConvertSidToStringSidW(user.sid, &mut str_ptr) == 0 || str_ptr.is_null() {
                return None;
            }
            let mut len = 0usize;
            while *str_ptr.add(len) != 0 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(str_ptr, len);
            let sid = String::from_utf16_lossy(slice);
            let _ = LocalFree(str_ptr.cast());
            if is_valid_windows_user_sid(&sid) {
                Some(sid)
            } else {
                None
            }
        }
    }

    fn connect_task_service() -> Result<(ITaskService, ITaskFolder), windows::core::Error> {
        unsafe {
            let service: ITaskService =
                CoCreateInstance(&TaskScheduler, None, CLSCTX_INPROC_SERVER)?;
            let empty = VARIANT::default();
            service.Connect(&empty, &empty, &empty, &empty)?;
            let root = service.GetFolder(&BSTR::from("\\"))?;
            Ok((service, root))
        }
    }

    pub fn query_admin_autostart_task() -> AdminTaskQuery {
        let _com = init_com_sta();
        let (_service, root) = match connect_task_service() {
            Ok(v) => v,
            Err(e) => {
                if e.code().0 == HRESULT_ACCESS_DENIED {
                    return AdminTaskQuery::AccessDenied;
                }
                return AdminTaskQuery::Error(e.to_string());
            }
        };

        let folder = match unsafe { root.GetFolder(&BSTR::from(ADMIN_TASK_FOLDER_NAME)) } {
            Ok(f) => f,
            Err(e) => {
                let code = e.code().0;
                if code == HRESULT_FILE_NOT_FOUND || code == HRESULT_PATH_NOT_FOUND {
                    return AdminTaskQuery::Absent;
                }
                if code == HRESULT_ACCESS_DENIED {
                    return AdminTaskQuery::AccessDenied;
                }
                return AdminTaskQuery::Error(e.to_string());
            }
        };

        match unsafe { folder.GetTask(&BSTR::from(ADMIN_TASK_NAME)) } {
            Ok(task) => {
                let com_enabled = unsafe { task.Enabled().map(|v| v.as_bool()).unwrap_or(true) };
                let xml = unsafe { task.Xml().ok() }.map(|b| b.to_string());
                let xml_enabled = xml.as_deref().map(is_task_xml_enabled).unwrap_or(true);
                let exe_path = xml.as_deref().and_then(extract_command_from_task_xml);
                let target_exists = exe_path
                    .as_deref()
                    .is_some_and(|p| std::path::Path::new(p).is_file());
                AdminTaskQuery::Present {
                    exe_path,
                    enabled: com_enabled && xml_enabled,
                    target_exists,
                }
            }
            Err(e) => {
                let code = e.code().0;
                if code == HRESULT_FILE_NOT_FOUND || code == HRESULT_PATH_NOT_FOUND {
                    AdminTaskQuery::Absent
                } else if code == HRESULT_ACCESS_DENIED {
                    AdminTaskQuery::AccessDenied
                } else {
                    AdminTaskQuery::Error(e.to_string())
                }
            }
        }
    }

    fn query_startup_approved_disabled_in(subkey_name: &str) -> bool {
        let subkey = to_wide(OsStr::new(subkey_name));
        let value_name = to_wide(OsStr::new("KuroCat"));
        unsafe {
            let mut hkey: HKEY = std::ptr::null_mut();
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_QUERY_VALUE,
                &mut hkey,
            ) != 0
            {
                return false;
            }
            let mut value_type: u32 = 0;
            let mut byte_len: u32 = 0;
            let st = RegQueryValueExW(
                hkey,
                value_name.as_ptr(),
                std::ptr::null_mut(),
                &mut value_type,
                std::ptr::null_mut(),
                &mut byte_len,
            );
            if st != 0 || value_type != REG_BINARY || byte_len == 0 || byte_len > 64 {
                RegCloseKey(hkey);
                return false;
            }
            let mut buf = vec![0u8; byte_len as usize];
            let st2 = RegQueryValueExW(
                hkey,
                value_name.as_ptr(),
                std::ptr::null_mut(),
                &mut value_type,
                buf.as_mut_ptr(),
                &mut byte_len,
            );
            RegCloseKey(hkey);
            st2 == 0 && is_startup_approved_disabled(&buf[..(byte_len as usize).min(buf.len())])
        }
    }

    /// Queries the existing `HKCU\...\Run\KuroCat` string value AND cross-checks
    /// Windows 10/11 `Explorer\StartupApproved\Run` so Task Manager / Settings disables
    /// are honestly detected instead of misleadingly showing autostart as enabled (#282).
    pub fn query_windows_run_autostart() -> WindowsRunQuery {
        let subkey = to_wide(OsStr::new("Software\\Microsoft\\Windows\\CurrentVersion\\Run"));
        let value_name = to_wide(OsStr::new("KuroCat"));
        let raw_path = unsafe {
            let mut hkey: HKEY = std::ptr::null_mut();
            if RegOpenKeyExW(
                HKEY_CURRENT_USER,
                subkey.as_ptr(),
                0,
                KEY_QUERY_VALUE,
                &mut hkey,
            ) != 0
            {
                return WindowsRunQuery::Absent;
            }
            let mut value_type: u32 = 0;
            let mut byte_len: u32 = 0;
            let st = RegQueryValueExW(
                hkey,
                value_name.as_ptr(),
                std::ptr::null_mut(),
                &mut value_type,
                std::ptr::null_mut(),
                &mut byte_len,
            );
            if st != 0 || value_type != REG_SZ || byte_len < 2 {
                RegCloseKey(hkey);
                return WindowsRunQuery::Absent;
            }
            let mut buf = vec![0u16; (byte_len as usize + 1) / 2];
            let st2 = RegQueryValueExW(
                hkey,
                value_name.as_ptr(),
                std::ptr::null_mut(),
                &mut value_type,
                buf.as_mut_ptr().cast(),
                &mut byte_len,
            );
            RegCloseKey(hkey);
            if st2 != 0 {
                return WindowsRunQuery::Absent;
            }
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            let raw = String::from_utf16_lossy(&buf[..end]);
            let trimmed = raw.trim().trim_matches('"').trim();
            if trimmed.is_empty() {
                return WindowsRunQuery::Absent;
            }
            trimmed.to_string()
        };

        let disabled = query_startup_approved_disabled_in(
            "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run",
        ) || {
            #[cfg(target_arch = "x86")]
            {
                query_startup_approved_disabled_in(
                    "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32",
                )
            }
            #[cfg(not(target_arch = "x86"))]
            {
                false
            }
        };

        if disabled {
            WindowsRunQuery::DisabledByWindows(raw_path)
        } else {
            WindowsRunQuery::Enabled(raw_path)
        }
    }

    /// Checks whether the user marked `exe_path` with "Run this program as an administrator"
    /// (`RUNASADMIN`) in Windows compatibility layers, which silently blocks `HKCU\Run` logon launch.
    pub fn query_exe_has_runasadmin_compat(exe_path: &str) -> bool {
        let subkey = to_wide(OsStr::new(
            "Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers",
        ));
        let value_name = to_wide(OsStr::new(exe_path));
        for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            unsafe {
                let mut hkey: HKEY = std::ptr::null_mut();
                if RegOpenKeyExW(root, subkey.as_ptr(), 0, KEY_QUERY_VALUE, &mut hkey) != 0 {
                    continue;
                }
                let mut value_type: u32 = 0;
                let mut byte_len: u32 = 0;
                let st = RegQueryValueExW(
                    hkey,
                    value_name.as_ptr(),
                    std::ptr::null_mut(),
                    &mut value_type,
                    std::ptr::null_mut(),
                    &mut byte_len,
                );
                if st == 0 && value_type == REG_SZ && byte_len >= 2 && byte_len <= 1024 {
                    let mut buf = vec![0u16; (byte_len as usize + 1) / 2];
                    let st2 = RegQueryValueExW(
                        hkey,
                        value_name.as_ptr(),
                        std::ptr::null_mut(),
                        &mut value_type,
                        buf.as_mut_ptr().cast(),
                        &mut byte_len,
                    );
                    RegCloseKey(hkey);
                    if st2 == 0 {
                        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                        let val = String::from_utf16_lossy(&buf[..end]);
                        if has_runasadmin_compat_flag(&val) {
                            return true;
                        }
                    }
                } else {
                    RegCloseKey(hkey);
                }
            }
        }
        false
    }

    /// Registers `\KuroCat\AutoStartAdmin` directly using the current elevated token.
    pub fn register_admin_autostart_task_direct(user_sid: Option<&str>) -> Result<(), String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let exe_str = exe.to_string_lossy().to_string();
        let work_dir = exe
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let resolved_sid = user_sid
            .filter(|s| is_valid_windows_user_sid(s))
            .map(|s| s.to_string())
            .or_else(current_user_sid)
            .ok_or_else(|| "Unable to determine Windows user SID".to_string())?;

        let xml = build_admin_autostart_task_xml(&exe_str, &work_dir, &resolved_sid);

        let _com = init_com_sta();
        let (_service, root) = connect_task_service().map_err(|e| e.to_string())?;
        let empty = VARIANT::default();
        let folder = unsafe {
            match root.GetFolder(&BSTR::from(ADMIN_TASK_FOLDER_NAME)) {
                Ok(f) => f,
                Err(_) => root
                    .CreateFolder(&BSTR::from(ADMIN_TASK_FOLDER_NAME), &empty)
                    .map_err(|e| format!("CreateFolder failed: {}", e))?,
            }
        };
        unsafe {
            let registered = folder
                .RegisterTask(
                    &BSTR::from(ADMIN_TASK_NAME),
                    &BSTR::from(xml),
                    TASK_CREATE_OR_UPDATE.0,
                    &empty,
                    &empty,
                    TASK_LOGON_INTERACTIVE_TOKEN,
                    &empty,
                )
                .map_err(|e| format!("RegisterTask failed: {}", e))?;
            // Explicitly ensure the task is enabled even if an older copy had been disabled in Task Scheduler.
            let _ = registered.SetEnabled(VARIANT_TRUE);
        }
        Ok(())
    }

    /// Deletes `\KuroCat\AutoStartAdmin` (and best-effort removes empty `\KuroCat` folder).
    pub fn delete_admin_autostart_task_direct() -> Result<(), String> {
        let _com = init_com_sta();
        let (_service, root) = connect_task_service().map_err(|e| e.to_string())?;
        let folder = match unsafe { root.GetFolder(&BSTR::from(ADMIN_TASK_FOLDER_NAME)) } {
            Ok(f) => f,
            Err(e) => {
                let code = e.code().0;
                if code == HRESULT_FILE_NOT_FOUND || code == HRESULT_PATH_NOT_FOUND {
                    return Ok(());
                }
                return Err(format!("GetFolder failed: {}", e));
            }
        };

        if let Err(e) = unsafe { folder.DeleteTask(&BSTR::from(ADMIN_TASK_NAME), 0) } {
            let code = e.code().0;
            if code != HRESULT_FILE_NOT_FOUND && code != HRESULT_PATH_NOT_FOUND {
                return Err(format!("DeleteTask failed: {}", e));
            }
        }
        let _ = unsafe { root.DeleteFolder(&BSTR::from(ADMIN_TASK_FOLDER_NAME), 0) };
        Ok(())
    }

    /// Runs a short-lived elevated helper (`KuroCat.exe --admin-autostart enable|disable`) via UAC.
    fn run_elevated_autostart_helper(enable: bool) -> Result<(), AutostartApplyError> {
        let exe = std::env::current_exe().map_err(|e| AutostartApplyError::failed(e.to_string()))?;
        let _com = init_com_sta();

        let verb = to_wide(OsStr::new("runas"));
        let file = to_wide(exe.as_os_str());
        let params_str = if enable {
            if let Some(sid) = current_user_sid() {
                format!("--admin-autostart enable --user-sid {}", sid)
            } else {
                "--admin-autostart enable".to_string()
            }
        } else {
            "--admin-autostart disable".to_string()
        };
        let params = to_wide(OsStr::new(&params_str));
        let dir = exe.parent().map(|p| to_wide(p.as_os_str()));
        let dir_ptr = dir.as_ref().map_or(std::ptr::null(), |v| v.as_ptr());

        let mut sei: SHELLEXECUTEINFOW = unsafe { std::mem::zeroed() };
        sei.cbSize = std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
        sei.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
        sei.lpVerb = verb.as_ptr();
        sei.lpFile = file.as_ptr();
        sei.lpParameters = params.as_ptr();
        sei.lpDirectory = dir_ptr;
        sei.nShow = SW_HIDE;

        let launched = unsafe { ShellExecuteExW(&mut sei) != 0 };
        if !launched {
            let err = unsafe { GetLastError() };
            if err == ERROR_CANCELLED {
                return Err(AutostartApplyError::cancelled());
            }
            return Err(AutostartApplyError::failed(format!(
                "ShellExecuteExW error {}",
                err
            )));
        }

        let proc_handle: HANDLE = sei.hProcess;
        if proc_handle.is_null() {
            return Err(AutostartApplyError::failed("Missing helper process handle"));
        }

        let wait = unsafe { WaitForSingleObject(proc_handle, 20_000) };
        let mut exit_code: u32 = 1;
        let got_exit = if wait == WAIT_OBJECT_0 {
            unsafe { GetExitCodeProcess(proc_handle, &mut exit_code) != 0 }
        } else {
            false
        };
        unsafe {
            let _ = CloseHandle(proc_handle);
        }

        if wait != WAIT_OBJECT_0 {
            return Err(AutostartApplyError::failed("Elevated helper timed out"));
        }
        if got_exit && exit_code == 0 {
            Ok(())
        } else {
            Err(AutostartApplyError::failed(format!(
                "Elevated helper exited with code {}",
                exit_code
            )))
        }
    }

    pub fn ensure_admin_task(enable: bool) -> Result<(), AutostartApplyError> {
        if crate::win_is_elevated() {
            let res = if enable {
                register_admin_autostart_task_direct(None)
            } else {
                delete_admin_autostart_task_direct()
            };
            res.map_err(AutostartApplyError::failed)
        } else {
            run_elevated_autostart_helper(enable)
        }
    }

    pub fn apply_windows_autostart_mode(
        autostart: bool,
        autostart_admin: bool,
    ) -> Result<(bool, bool), AutostartApplyError> {
        let want_admin = autostart && autostart_admin;
        if want_admin {
            // 1) Create/update Task Scheduler entry first; only remove HKCU\Run after success
            //    so cancelling UAC leaves any existing normal autostart untouched.
            ensure_admin_task(true)?;
            let _ = crate::config::set_windows_autostart(false);
            Ok((true, true))
        } else if autostart {
            // 2) Normal autostart: if an *enabled* admin task exists (or cannot be queried),
            //    remove it first to preserve mutual exclusion without triggering a pointless UAC
            //    prompt when a user previously disabled the task in Task Scheduler.
            let task_q = query_admin_autostart_task();
            let needs_delete_admin = match task_q {
                AdminTaskQuery::Present { enabled: true, .. } | AdminTaskQuery::AccessDenied => {
                    true
                }
                AdminTaskQuery::Present { enabled: false, .. } => crate::win_is_elevated(),
                _ => false,
            };
            if needs_delete_admin {
                ensure_admin_task(false)?;
            }
            crate::config::set_windows_autostart(true).map_err(AutostartApplyError::failed)?;
            Ok((true, false))
        } else {
            // 3) Fully disabled: remove active admin task first (if UAC is cancelled, report honestly
            //    so the UI does not falsely show autostart off while the admin task remains active).
            let task_q = query_admin_autostart_task();
            let needs_delete_admin = match task_q {
                AdminTaskQuery::Present { enabled: true, .. } | AdminTaskQuery::AccessDenied => {
                    true
                }
                AdminTaskQuery::Present { enabled: false, .. } => crate::win_is_elevated(),
                _ => false,
            };
            if needs_delete_admin {
                ensure_admin_task(false)?;
            }
            crate::config::set_windows_autostart(false).map_err(AutostartApplyError::failed)?;
            Ok((false, false))
        }
    }

    pub fn run_admin_autostart_cli(action: AdminAutostartCliAction) -> i32 {
        if !crate::win_is_elevated() {
            eprintln!("[kurocat] --admin-autostart requires Administrator privileges");
            return 2;
        }
        let result = match action {
            AdminAutostartCliAction::Enable { user_sid } => {
                register_admin_autostart_task_direct(user_sid.as_deref())
            }
            AdminAutostartCliAction::Disable => delete_admin_autostart_task_direct(),
        };
        match result {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("[kurocat] --admin-autostart failed: {}", e);
                1
            }
        }
    }
}

#[cfg(windows)]
pub use win_impl::{
    apply_windows_autostart_mode, query_admin_autostart_task, query_exe_has_runasadmin_compat,
    query_windows_run_autostart, register_admin_autostart_task_direct, run_admin_autostart_cli,
};

#[cfg(not(windows))]
pub fn run_admin_autostart_cli(_action: AdminAutostartCliAction) -> i32 {
    1
}

#[cfg(not(windows))]
pub fn apply_windows_autostart_mode(
    autostart: bool,
    _autostart_admin: bool,
) -> Result<(bool, bool), AutostartApplyError> {
    crate::config::set_windows_autostart(autostart).map_err(AutostartApplyError::failed)?;
    Ok((autostart, false))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_windows_user_sids_strictly() {
        assert!(is_valid_windows_user_sid("S-1-5-21-3623811015-3361044348-30300820-1001"));
        assert!(is_valid_windows_user_sid("S-1-5-18"));
        assert!(!is_valid_windows_user_sid(""));
        assert!(!is_valid_windows_user_sid("S-1-"));
        assert!(!is_valid_windows_user_sid("S-1-5--1001"));
        assert!(!is_valid_windows_user_sid("DOMAIN\\User"));
        assert!(!is_valid_windows_user_sid("S-1-5-21-1001; calc.exe"));
    }

    #[test]
    fn parses_admin_autostart_cli_args_safely() {
        assert_eq!(
            parse_admin_autostart_cli_action(["KuroCat.exe", "--admin-autostart", "enable"]),
            Some(AdminAutostartCliAction::Enable { user_sid: None })
        );
        assert_eq!(
            parse_admin_autostart_cli_action([
                "KuroCat.exe",
                "--admin-autostart",
                "enable",
                "--user-sid",
                "S-1-5-21-123-456-789-1001"
            ]),
            Some(AdminAutostartCliAction::Enable {
                user_sid: Some("S-1-5-21-123-456-789-1001".to_string())
            })
        );
        // Invalid SID must be ignored rather than injected into XML
        assert_eq!(
            parse_admin_autostart_cli_action([
                "KuroCat.exe",
                "--admin-autostart",
                "enable",
                "--user-sid",
                "S-1-5<evil>"
            ]),
            Some(AdminAutostartCliAction::Enable { user_sid: None })
        );
        assert_eq!(
            parse_admin_autostart_cli_action(["KuroCat.exe", "--admin-autostart", "disable"]),
            Some(AdminAutostartCliAction::Disable)
        );
        assert_eq!(
            parse_admin_autostart_cli_action(["KuroCat.exe", "--admin-autostart", "bogus"]),
            None
        );
        assert_eq!(parse_admin_autostart_cli_action(["KuroCat.exe"]), None);
    }

    #[test]
    fn builds_safe_task_xml_with_laptop_and_unlimited_runtime_flags() {
        let exe = r"D:\My Apps & Cats\小黑猫\KuroCat.exe";
        let dir = r"D:\My Apps & Cats\小黑猫";
        let sid = "S-1-5-21-111-222-333-1001";
        let xml = build_admin_autostart_task_xml(exe, dir, sid);

        assert!(xml.contains("<RunLevel>HighestAvailable</RunLevel>"));
        assert!(xml.contains("<LogonType>InteractiveToken</LogonType>"));
        assert!(xml.contains("<DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>"));
        assert!(xml.contains("<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>"));
        assert!(xml.contains("<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>"));
        assert!(xml.contains("<Delay>PT3S</Delay>"));
        assert!(xml.contains("<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>"));
        assert!(xml.contains("&amp;"));
        assert_eq!(
            extract_command_from_task_xml(&xml).as_deref(),
            Some(exe)
        );
    }

    #[test]
    fn parses_startup_approved_and_runasadmin_and_task_xml_enabled_flags() {
        // StartupApproved\Run even/odd first-byte rule
        assert!(!is_startup_approved_disabled(&[]));
        assert!(!is_startup_approved_disabled(&[0x02, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        assert!(!is_startup_approved_disabled(&[0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        assert!(is_startup_approved_disabled(&[0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
        assert!(is_startup_approved_disabled(&[0x03, 0, 0, 0, 0x10, 0x20, 0x30, 0x40, 0, 0, 0, 0]));
        assert!(is_startup_approved_disabled(&[0x07, 0, 0, 0]));

        // AppCompatFlags\Layers RUNASADMIN token detection
        assert!(has_runasadmin_compat_flag("~ RUNASADMIN HIGHDPIAWARE"));
        assert!(has_runasadmin_compat_flag("runasadmin"));
        assert!(!has_runasadmin_compat_flag("~ HIGHDPIAWARE"));
        assert!(!has_runasadmin_compat_flag(""));

        // Task Scheduler XML <Settings><Enabled> and <LogonTrigger><Enabled>
        let enabled_xml = build_admin_autostart_task_xml(
            r"C:\KuroCat\KuroCat.exe",
            r"C:\KuroCat",
            "S-1-5-21-1-2-3-1001",
        );
        assert!(is_task_xml_enabled(&enabled_xml));
        let disabled_settings = enabled_xml.replace(
            "<AllowStartOnDemand>true</AllowStartOnDemand>\r\n<Enabled>true</Enabled>",
            "<AllowStartOnDemand>true</AllowStartOnDemand>\r\n<Enabled>false</Enabled>",
        );
        assert_ne!(disabled_settings, enabled_xml);
        assert!(!is_task_xml_enabled(&disabled_settings));
        let disabled_trigger = enabled_xml.replace(
            "<LogonTrigger>\r\n<Enabled>true</Enabled>",
            "<LogonTrigger>\r\n<Enabled>false</Enabled>",
        );
        assert_ne!(disabled_trigger, enabled_xml);
        assert!(!is_task_xml_enabled(&disabled_trigger));
    }

    #[test]
    fn reconciles_autostart_channels_and_detects_moved_exe() {
        let exe = r"D:\Tools\KuroCat.exe";
        let old = r"C:\Downloads\KuroCat.exe";

        // Admin task present + stale path + stray HKCU\Run entry -> heal both when elevated
        let (a, adm, fix_run, fix_task) = reconcile_windows_autostart_state(
            true,
            true,
            &WindowsRunQuery::Enabled(old.to_string()),
            &AdminTaskQuery::Present {
                exe_path: Some(old.to_string()),
                enabled: true,
                target_exists: false,
            },
            exe,
            true,
        );
        assert_eq!((a, adm, fix_run, fix_task), (true, true, true, true));

        // Admin task points to deleted old exe while current process is non-elevated:
        // do NOT claim admin autostart works and do NOT delete a valid normal HKCU\Run key!
        let (a_dead_with_run, adm_dead_with_run, fix_run_dead, fix_task_dead) =
            reconcile_windows_autostart_state(
                true,
                true,
                &WindowsRunQuery::Enabled(exe.to_string()),
                &AdminTaskQuery::Present {
                    exe_path: Some(old.to_string()),
                    enabled: true,
                    target_exists: false,
                },
                exe,
                false,
            );
        assert_eq!(
            (a_dead_with_run, adm_dead_with_run, fix_run_dead, fix_task_dead),
            (true, false, false, false)
        );
        let (a_dead_no_run, adm_dead_no_run, fix_run_dead2, fix_task_dead2) =
            reconcile_windows_autostart_state(
                true,
                true,
                &WindowsRunQuery::Absent,
                &AdminTaskQuery::Present {
                    exe_path: Some(old.to_string()),
                    enabled: true,
                    target_exists: false,
                },
                exe,
                false,
            );
        assert_eq!(
            (a_dead_no_run, adm_dead_no_run, fix_run_dead2, fix_task_dead2),
            (false, false, false, false)
        );

        // Disabled admin task in Task Scheduler must NOT be treated as active or delete HKCU\Run
        let (a_dis_task, adm_dis_task, fix_run_dis, fix_task_dis) =
            reconcile_windows_autostart_state(
                true,
                true,
                &WindowsRunQuery::Absent,
                &AdminTaskQuery::Present {
                    exe_path: Some(exe.to_string()),
                    enabled: false,
                    target_exists: true,
                },
                exe,
                false,
            );
        assert_eq!(
            (a_dis_task, adm_dis_task, fix_run_dis, fix_task_dis),
            (false, false, false, false)
        );

        // HKCU\Run exists, but Windows StartupApproved\Run disabled it -> honestly report OFF
        let (a_sa, adm_sa, fix_run_sa, fix_task_sa) = reconcile_windows_autostart_state(
            true,
            false,
            &WindowsRunQuery::DisabledByWindows(exe.to_string()),
            &AdminTaskQuery::Absent,
            exe,
            false,
        );
        assert_eq!((a_sa, adm_sa, fix_run_sa, fix_task_sa), (false, false, false, false));

        // Admin task manually deleted by user, no Run key -> reflect honest off state
        let (a2, adm2, fix_run2, fix_task2) = reconcile_windows_autostart_state(
            true,
            true,
            &WindowsRunQuery::Absent,
            &AdminTaskQuery::Absent,
            exe,
            false,
        );
        assert_eq!((a2, adm2, fix_run2, fix_task2), (false, false, false, false));

        // Normal Run entry present with moved EXE -> refresh Run path
        let (a3, adm3, fix_run3, fix_task3) = reconcile_windows_autostart_state(
            true,
            false,
            &WindowsRunQuery::Enabled(old.to_string()),
            &AdminTaskQuery::Absent,
            exe,
            false,
        );
        assert_eq!((a3, adm3, fix_run3, fix_task3), (true, false, true, false));

        // Access denied reading Task Scheduler -> preserve persisted admin flags without false reset
        let (a4, adm4, fix_run4, fix_task4) = reconcile_windows_autostart_state(
            true,
            true,
            &WindowsRunQuery::Absent,
            &AdminTaskQuery::AccessDenied,
            exe,
            false,
        );
        assert_eq!((a4, adm4, fix_run4, fix_task4), (true, true, false, false));
    }
}
