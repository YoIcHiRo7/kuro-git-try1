#![recursion_limit = "256"]

//! KuroCat for KylinOS V10 SP1 / Ubuntu 20.04 (glibc 2.31 + GTK3 + WebKitGTK-4.0).

#[path = "../../src-tauri/src/activity_stats.rs"]
pub mod activity_stats;
#[allow(dead_code)]
#[path = "../../src-tauri/src/bubble_headroom.rs"]
pub mod bubble_headroom;
#[path = "../../src-tauri/src/cats.rs"]
pub mod cats;
#[path = "../../src-tauri/src/companion_hooks.rs"]
mod companion_hooks;
#[path = "../../src-tauri/src/companion_memory.rs"]
pub mod companion_memory;
#[path = "../../src-tauri/src/config.rs"]
pub mod config;
#[path = "../../src-tauri/src/game_detect.rs"]
pub mod game_detect;
#[path = "../../src-tauri/src/gamepad.rs"]
pub mod gamepad;
#[allow(dead_code)]
#[path = "../../src-tauri/src/handover_stage.rs"]
pub mod handover_stage;
#[path = "../../src-tauri/src/i18n.rs"]
pub mod i18n;
#[path = "../../src-tauri/src/input_hook.rs"]
pub mod input_hook;
#[cfg(test)]
#[allow(dead_code)]
#[path = "../../src-tauri/src/mac_keycodes.rs"]
mod mac_keycodes;
#[cfg(test)]
#[allow(dead_code)]
#[path = "../../src-tauri/src/mac_modifier_mapping.rs"]
mod mac_modifier_mapping;
#[path = "../../src-tauri/src/mcp.rs"]
pub mod mcp;
#[path = "../../src-tauri/src/obs.rs"]
pub mod obs;
#[path = "../../src-tauri/src/piano_history.rs"]
pub mod piano_history;
#[path = "../../src-tauri/src/piano_scores.rs"]
pub mod piano_scores;
#[path = "../../src-tauri/src/privacy.rs"]
pub mod privacy;
#[allow(dead_code)]
#[path = "../../src-tauri/src/progress.rs"]
pub mod progress;
#[path = "../../src-tauri/src/skills.rs"]
pub mod skills;
#[path = "../../src-tauri/src/skills_file.rs"]
pub mod skills_file;
#[path = "../../src-tauri/src/skills_image.rs"]
pub mod skills_image;
#[path = "../../src-tauri/src/updater.rs"]
pub mod updater;
#[path = "../../src-tauri/src/wardrobe.rs"]
pub mod wardrobe;

pub mod app;
pub mod assets;
pub mod bridge_server;
pub mod gtk_shell;
pub mod linux_webview;
pub mod tray;

pub use app::{
    banner_hit_ry_limit, banner_hit_ry_limit_with_height, base_dimensions,
    headroom_banner_hit_height_log, is_live_window_open,
    linux_window_client_rect, shutdown_pet_windows, trim_os_idle_memory, window_dimensions,
    AppState,
};

use std::sync::{Mutex, OnceLock};

static SINGLE_INSTANCE_LOCK: OnceLock<Mutex<Option<std::fs::File>>> = OnceLock::new();

#[cfg(unix)]
fn acquire_single_instance_lock() -> bool {
    use std::fs::OpenOptions;
    use std::os::unix::io::AsRawFd;
    use std::time::Duration;

    const LOCK_EX: i32 = 2;
    const LOCK_NB: i32 = 4;
    extern "C" {
        fn flock(fd: i32, operation: i32) -> i32;
    }

    let dir = config::app_data_dir();
    let _ = std::fs::create_dir_all(&dir);
    let lock_path = dir.join("kurocat.lock");
    for i in 0..6 {
        let Ok(file) = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(&lock_path)
        else {
            return true;
        };

        if unsafe { flock(file.as_raw_fd(), LOCK_EX | LOCK_NB) } == 0 {
            if let Ok(mut guard) = SINGLE_INSTANCE_LOCK.get_or_init(|| Mutex::new(None)).lock() {
                *guard = Some(file);
            }
            return true;
        }
        if i + 1 < 6 {
            std::thread::sleep(Duration::from_millis(60));
        }
    }
    // Signal the already-running instance to unhide and self-heal on screen (#104).
    let wake_path = dir.join("kurocat.wake");
    let _ = std::fs::write(&wake_path, format!("{}", std::process::id()));
    false
}

#[cfg(not(unix))]
fn acquire_single_instance_lock() -> bool {
    true
}

pub fn release_single_instance_lock() {
    if let Some(slot) = SINGLE_INSTANCE_LOCK.get() {
        if let Ok(mut guard) = slot.lock() {
            guard.take();
        }
    }
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct LinuxWebkitEnvPlan {
    force_shm: bool,
    disable_dmabuf: bool,
    disable_compositing: bool,
    software_render: bool,
    disable_nv_explicit_sync: bool,
    prefer_x11: bool,
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
#[allow(clippy::too_many_arguments)]
fn select_linux_webkit_env(
    webkit_ver: Option<(u32, u32, u32)>,
    has_explicit_webkit_override: bool,
    has_nv_explicit_sync_override: bool,
    nvidia_driver: bool,
    domestic_os_or_gpu: bool,
    software_or_vm_gl: bool,
    has_wayland_display: bool,
    has_x11_display: bool,
    has_gdk_backend_override: bool,
    has_kurocat_wayland_override: bool,
) -> LinuxWebkitEnvPlan {
    let needs_shm_fallback = nvidia_driver || domestic_os_or_gpu || software_or_vm_gl;
    let supports_force_shm = webkit_ver.map_or(true, |(maj, min, _)| (maj, min) >= (2, 44));
    // WebKitGTK 2.28-2.40 (shipped on KylinOS V10 SP1 / UOS 20) predates DMABUF renderer env vars
    // and can leave transparent RGBA windows blank/invisible on domestic GPUs (e.g. Kirin 9000C
    // Maleoon) unless accelerated compositing is disabled before GTK/WebKit initializes.
    let is_legacy_webkit = webkit_ver.map_or(true, |(maj, min, _)| (maj, min) < (2, 42));

    let (force_shm, disable_dmabuf, disable_compositing, software_render) =
        if has_explicit_webkit_override || !needs_shm_fallback {
            (false, false, false, false)
        } else if domestic_os_or_gpu && is_legacy_webkit {
            (false, true, true, true)
        } else if supports_force_shm {
            (true, false, false, false)
        } else {
            (false, true, false, false)
        };

    let disable_nv_explicit_sync = nvidia_driver && !has_nv_explicit_sync_override;
    let prefer_x11 = has_wayland_display
        && has_x11_display
        && !has_gdk_backend_override
        && !has_kurocat_wayland_override;

    LinuxWebkitEnvPlan {
        force_shm,
        disable_dmabuf,
        disable_compositing,
        software_render,
        disable_nv_explicit_sync,
        prefer_x11,
    }
}

#[cfg(target_os = "linux")]
fn probe_linux_webkitgtk_version() -> Option<(u32, u32, u32)> {
    // Directly query the already-linked WebKitGTK-4.0 getters without dlopening libwebkit2gtk-4.1.
    let v = gtk_shell::webkit_version();
    if v.0 > 0 {
        Some(v)
    } else {
        None
    }
}

#[cfg(target_os = "linux")]
fn probe_linux_nvidia_driver() -> bool {
    use std::path::Path;
    if Path::new("/proc/driver/nvidia/version").exists()
        || Path::new("/sys/module/nvidia").exists()
        || Path::new("/sys/module/nvidia_drm").exists()
    {
        return true;
    }
    let Ok(entries) = std::fs::read_dir("/sys/class/drm") else {
        return false;
    };
    entries.flatten().any(|entry| {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with("card") || name.contains('-') {
            return false;
        }
        let device = entry.path().join("device");
        let vendor = std::fs::read_to_string(device.join("vendor")).unwrap_or_default();
        let driver = std::fs::read_link(device.join("driver")).ok();
        vendor.trim().eq_ignore_ascii_case("0x10de")
            && driver
                .as_deref()
                .and_then(Path::file_name)
                .is_some_and(|d| d == "nvidia")
    })
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn is_domestic_linux_os_release(os_release: &str) -> bool {
    for line in os_release.lines() {
        let trimmed = line.trim();
        let Some((key, raw_val)) = trimmed.split_once('=') else {
            continue;
        };
        if !matches!(key.trim(), "ID" | "ID_LIKE" | "NAME" | "PRETTY_NAME") {
            continue;
        }
        let val = raw_val
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .to_ascii_lowercase();
        if ["kylin", "uos", "uniontech", "loongnix"]
            .iter()
            .any(|needle| val.contains(needle))
        {
            return true;
        }
    }
    false
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn is_known_domestic_gpu_driver(driver: &str) -> bool {
    let lower = driver.trim().to_ascii_lowercase();
    [
        "loonggpu",
        "gsgpu",
        "mwv206",
        "jm7200",
        "jm9100",
        "jmgpu",
        "mtgpu",
        "arise",
        "zx",
        "hvgr",
        "maleoon",
        "kirin",
        "hisi",
        "mali",
        "bifrost",
        "valhall",
        "pvr",
    ]
    .iter()
    .any(|d| lower == *d || lower.starts_with(d))
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn is_known_domestic_soc_text(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    ["kirin", "hisilicon", "9000c", "9006c", "pangu", "maleoon"]
        .iter()
        .any(|needle| lower.contains(needle))
}

#[cfg(target_os = "linux")]
fn probe_linux_domestic_and_software_gl() -> (bool, bool) {
    use std::path::Path;
    let mut domestic_os_or_gpu = false;

    if Path::new("/etc/kylin-release").exists() || Path::new("/etc/uos-release").exists() {
        domestic_os_or_gpu = true;
    }
    if !domestic_os_or_gpu {
        if let Ok(os_release) = std::fs::read_to_string("/etc/os-release") {
            if is_domestic_linux_os_release(&os_release) {
                domestic_os_or_gpu = true;
            }
        }
    }
    if !domestic_os_or_gpu {
        for soc_path in [
            "/proc/cpuinfo",
            "/sys/firmware/devicetree/base/compatible",
            "/sys/firmware/devicetree/base/model",
        ] {
            if let Ok(bytes) = std::fs::read(soc_path) {
                let text = String::from_utf8_lossy(&bytes);
                if is_known_domestic_soc_text(&text) {
                    domestic_os_or_gpu = true;
                    break;
                }
            }
        }
    }

    const HW_MESA_DRIVERS: &[&str] = &[
        "amdgpu", "asahi", "etnaviv", "i915", "lima", "msm", "nouveau", "panfrost", "panthor",
        "radeon", "v3d", "xe",
    ];
    let mut has_hw_mesa = false;
    if let Ok(entries) = std::fs::read_dir("/sys/class/drm") {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if !name.starts_with("card") || name.contains('-') {
                continue;
            }
            if let Some(drv) = std::fs::read_link(entry.path().join("device/driver"))
                .ok()
                .and_then(|p| p.file_name().map(|s| s.to_string_lossy().into_owned()))
            {
                if is_known_domestic_gpu_driver(&drv) {
                    domestic_os_or_gpu = true;
                }
                if HW_MESA_DRIVERS.iter().any(|&hw| hw == drv) {
                    has_hw_mesa = true;
                }
            }
        }
    }

    if std::env::var("LIBGL_ALWAYS_SOFTWARE")
        .map(|v| !v.is_empty() && v != "0")
        .unwrap_or(false)
    {
        return (domestic_os_or_gpu, true);
    }

    if domestic_os_or_gpu {
        return (true, false);
    }
    if has_hw_mesa {
        return (false, false);
    }

    if Path::new("/dev/dxg").exists() {
        return (false, true);
    }
    let has_dri_node = std::fs::read_dir("/dev/dri")
        .ok()
        .map(|entries| {
            entries.flatten().any(|entry| {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                name.starts_with("renderD") || name.starts_with("card")
            })
        })
        .unwrap_or(false);
    if !has_dri_node {
        return (false, true);
    }

    for dmi_path in [
        "/sys/class/dmi/id/product_name",
        "/sys/class/dmi/id/sys_vendor",
    ] {
        if let Ok(text) = std::fs::read_to_string(dmi_path) {
            let lower = text.to_ascii_lowercase();
            if ["vmware", "virtualbox", "qemu", "kvm", "parallels", "bochs", "hyper-v"]
                .iter()
                .any(|vm| lower.contains(vm))
            {
                return (false, true);
            }
        }
    }
    (false, false)
}

#[cfg(target_os = "linux")]
fn configure_kylin_display_env() {
    let webkit_ver = probe_linux_webkitgtk_version();
    let has_explicit_webkit_override = [
        "WEBKIT_DISABLE_DMABUF_RENDERER",
        "WEBKIT_DMABUF_RENDERER_FORCE_SHM",
        "WEBKIT_FORCE_DMABUF_RENDERER",
        "WEBKIT_DISABLE_COMPOSITING_MODE",
        "KUROCAT_SOFTWARE_RENDER",
    ]
    .iter()
    .any(|k| std::env::var_os(k).is_some());

    let has_nv_explicit_sync_override = std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_some();
    let nvidia_driver = probe_linux_nvidia_driver();
    let (domestic_os_or_gpu, software_or_vm_gl) = probe_linux_domestic_and_software_gl();
    let has_wayland_display = std::env::var_os("WAYLAND_DISPLAY").is_some();
    let has_x11_display = std::env::var("DISPLAY")
        .map(|v| !v.is_empty())
        .unwrap_or(false);
    let has_gdk_backend_override = std::env::var_os("GDK_BACKEND").is_some();
    let has_kurocat_wayland_override = std::env::var_os("KUROCAT_WAYLAND").is_some();

    let plan = select_linux_webkit_env(
        webkit_ver,
        has_explicit_webkit_override,
        has_nv_explicit_sync_override,
        nvidia_driver,
        domestic_os_or_gpu,
        software_or_vm_gl,
        has_wayland_display,
        has_x11_display,
        has_gdk_backend_override,
        has_kurocat_wayland_override,
    );

    if plan.force_shm {
        std::env::set_var("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1");
    }
    if plan.disable_dmabuf {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    if plan.disable_compositing {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
    if plan.software_render {
        std::env::set_var("KUROCAT_SOFTWARE_RENDER", "1");
    }
    if plan.disable_nv_explicit_sync {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
    if plan.prefer_x11 {
        std::env::set_var("GDK_BACKEND", "x11");
    }

    eprintln!(
        "[kurocat-kylin] linux display: webkit={:?} nvidia={} domestic={} sw_or_vm={} force_shm={} disable_dmabuf={} disable_compositing={} sw_render={} nv_no_sync={} prefer_x11={}",
        webkit_ver,
        nvidia_driver,
        domestic_os_or_gpu,
        software_or_vm_gl,
        plan.force_shm,
        plan.disable_dmabuf,
        plan.disable_compositing,
        plan.software_render,
        plan.disable_nv_explicit_sync,
        plan.prefer_x11
    );
}

fn main() {
    let args: Vec<String> = std::env::args().collect();

    if args.iter().any(|a| a == "--version" || a == "-V") {
        #[cfg(target_arch = "loongarch64")]
        println!(
            "KuroCat {} (uos20/kylin-v10 loongarch64 abi1.0 gtk3+webkit2gtk-4.0)",
            updater::CURRENT_VERSION
        );
        #[cfg(not(target_arch = "loongarch64"))]
        println!(
            "KuroCat {} (kylin-v10 gtk3+webkit2gtk-4.0)",
            updater::CURRENT_VERSION
        );
        return;
    }

    if args.iter().any(|a| a == "--mcp") {
        mcp::run_stdio_mcp();
        return;
    }

    if args.iter().any(|a| a == "--hook" || a == "--hook-ask") {
        mcp::run_hook_cli(&args);
        return;
    }

    // Emergency CLI escape hatch: launching with `--unlock` clears click-through lock immediately,
    // even if an existing instance is already running (its storage watcher reloads within 400ms).
    if args.iter().any(|a| a == "--unlock") {
        let mut s = config::load_settings();
        if s.click_through_locked {
            s.click_through_locked = false;
            config::save_settings(&s);
        }
    }

    #[cfg(target_os = "linux")]
    configure_kylin_display_env();

    if !acquire_single_instance_lock() {
        eprintln!("[kurocat-kylin] another KuroCat instance is already running (sent wake signal).");
        return;
    }

    let _ = std::thread::Builder::new()
        .name("kurocat-hook-heal".into())
        .spawn(companion_hooks::repair_legacy_companion_hooks_on_startup);

    if let Err(err) = app::run_kylin_app() {
        eprintln!("[kurocat-kylin] fatal: {}", err);
        release_single_instance_lock();
        std::process::exit(1);
    }
    release_single_instance_lock();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webkit_env_plan_handles_old_and_new_webkit_and_nvidia() {
        // Kylin V10 SP1 / Kirin 9000C (WebKitGTK 2.28-2.38) -> disable compositing + software render
        let kylin_old = select_linux_webkit_env(
            Some((2, 28, 1)),
            false,
            false,
            false,
            true,
            false,
            false,
            true,
            false,
            false,
        );
        assert_eq!(
            kylin_old,
            LinuxWebkitEnvPlan {
                force_shm: false,
                disable_dmabuf: true,
                disable_compositing: true,
                software_render: true,
                disable_nv_explicit_sync: false,
                prefer_x11: false,
            }
        );

        // Generic Debian 10 / Ubuntu 20.04 container with software GL (llvmpipe) -> disable_dmabuf only
        let generic_sw = select_linux_webkit_env(
            Some((2, 38, 6)),
            false,
            false,
            false,
            false,
            true,
            false,
            true,
            false,
            false,
        );
        assert_eq!(
            generic_sw,
            LinuxWebkitEnvPlan {
                force_shm: false,
                disable_dmabuf: true,
                disable_compositing: false,
                software_render: false,
                disable_nv_explicit_sync: false,
                prefer_x11: false,
            }
        );

        // Updated WebKitGTK 2.46 + NVIDIA + Wayland/X11 -> FORCE_SHM + NV_NO_SYNC + X11
        let nv_new = select_linux_webkit_env(
            Some((2, 46, 0)),
            false,
            false,
            true,
            false,
            false,
            true,
            true,
            false,
            false,
        );
        assert_eq!(
            nv_new,
            LinuxWebkitEnvPlan {
                force_shm: true,
                disable_dmabuf: false,
                disable_compositing: false,
                software_render: false,
                disable_nv_explicit_sync: true,
                prefer_x11: true,
            }
        );

        // Healthy Mesa GPU -> native DMA-BUF
        let mesa = select_linux_webkit_env(
            Some((2, 44, 0)),
            false,
            false,
            false,
            false,
            false,
            false,
            true,
            false,
            false,
        );
        assert_eq!(
            mesa,
            LinuxWebkitEnvPlan {
                force_shm: false,
                disable_dmabuf: false,
                disable_compositing: false,
                software_render: false,
                disable_nv_explicit_sync: false,
                prefer_x11: false,
            }
        );
    }

    #[test]
    fn domestic_os_and_gpu_detection_covers_uos20_kylin_9000c_and_loongson() {
        assert!(is_domestic_linux_os_release(
            "PRETTY_NAME=\"UnionTech OS Desktop 20 Pro\"\nID=uos\nVERSION_ID=\"20\"\n"
        ));
        assert!(is_domestic_linux_os_release(
            "NAME=\"Loongnix GNU/Linux\"\nID=Loongnix\nVERSION_ID=\"20\"\n"
        ));
        assert!(is_domestic_linux_os_release(
            "NAME=\"Kylin\"\nID=kylin\nVERSION_ID=\"v10\"\n"
        ));
        assert!(!is_domestic_linux_os_release(
            "NAME=\"Ubuntu\"\nID=ubuntu\nVERSION_ID=\"22.04\"\n"
        ));

        assert!(is_known_domestic_gpu_driver("loonggpu"));
        assert!(is_known_domestic_gpu_driver("gsgpu"));
        assert!(is_known_domestic_gpu_driver("mwv206"));
        assert!(is_known_domestic_gpu_driver("jm9100"));
        assert!(is_known_domestic_gpu_driver("hvgr"));
        assert!(is_known_domestic_gpu_driver("maleoon"));
        assert!(is_known_domestic_gpu_driver("kirin-drm"));
        assert!(!is_known_domestic_gpu_driver("amdgpu"));
        assert!(!is_known_domestic_gpu_driver("i915"));

        assert!(is_known_domestic_soc_text("Hardware : HUAWEI Kirin 9000C"));
        assert!(is_known_domestic_soc_text("hisilicon,hi36a0"));
        assert!(!is_known_domestic_soc_text("Intel(R) Core(TM) i7"));
    }
}
