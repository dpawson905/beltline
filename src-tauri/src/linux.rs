//! Small corrections for Linux, and for Linux inside Windows (WSL).

use std::process::Command;
use tauri::{Theme, WebviewWindow};

pub fn in_wsl() -> bool {
    std::fs::read_to_string("/proc/sys/kernel/osrelease")
        .is_ok_and(|v| v.to_lowercase().contains("microsoft"))
}

/// Must run before any window exists, while there is only one thread.
pub fn prepare() {
    const KEY: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    // WSL has no display driver to share pictures with. Looking for one makes the
    // first click wait for more than a second.
    if in_wsl() && std::env::var_os(KEY).is_none() {
        unsafe { std::env::set_var(KEY, "1") };
    }
    // An AppImage fixes the theme when it starts, without knowing about Windows.
    if in_wsl() && std::env::var_os("APPDIR").is_some() {
        // SAFETY: nothing else runs yet, so no other thread reads the environment.
        unsafe { std::env::remove_var("GTK_THEME") };
    }
    // Without a hint, 3D is drawn by the processor there instead of the graphics card.
    const DRIVER: &str = "GALLIUM_DRIVER";
    let card = std::path::Path::new("/dev/dxg").exists();
    if in_wsl() && card && std::env::var_os(DRIVER).is_none() {
        // SAFETY: nothing else runs yet, so no other thread reads the environment.
        unsafe { std::env::set_var(DRIVER, "d3d12") };
    }
}

fn parse(answer: &str) -> Option<Theme> {
    let value = answer
        .lines()
        .find(|l| l.contains("AppsUseLightTheme"))?
        .split_whitespace()
        .last()?;
    Some(if value == "0x0" {
        Theme::Dark
    } else {
        Theme::Light
    })
}

/// Inside WSL the desktop belongs to Windows, so its theme counts.
pub fn follow_windows(window: WebviewWindow) {
    std::thread::spawn(move || {
        let answer = Command::new("/mnt/c/Windows/System32/reg.exe")
            .args([
                "query",
                r"HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "/v",
                "AppsUseLightTheme",
            ])
            .output();
        if let Ok(answer) = answer
            && let Some(theme) = parse(&String::from_utf8_lossy(&answer.stdout))
        {
            let _ = window.set_theme(Some(theme));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_windows_theme() {
        let line = |v| {
            format!("\r\nHKEY_CURRENT_USER\\...\r\n    AppsUseLightTheme    REG_DWORD    {v}\r\n")
        };
        assert_eq!(parse(&line("0x0")), Some(Theme::Dark));
        assert_eq!(parse(&line("0x1")), Some(Theme::Light));
        assert_eq!(parse("ERROR: not found"), None);
    }
}
