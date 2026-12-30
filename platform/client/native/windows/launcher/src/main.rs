#![windows_subsystem = "windows"]

mod about;
mod bridge;
mod controller;
mod managed;
mod session;
mod shell;
mod ui;
mod updates;

use serde::Deserialize;
use serde_json::Value;
use std::{env, io, path::PathBuf, ptr::null_mut};
use windows_sys::{
    Win32::{
        Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError},
        System::{LibraryLoader::*, Threading::CreateMutexW},
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::*},
    },
    core::w,
};

const NAME: &str = "OpenCode Prism";

#[derive(Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Build {
    version: String,
    channel: String,
    brand_id: String,
    origin: String,
    modulus: String,
    exponent: String,
    preset: Value,
}

impl Build {
    fn load() -> io::Result<Self> {
        // The packager embeds the public configuration as RT_RCDATA, ID 101.
        // Never load the release verification key from a user-writable settings file.
        let bytes = unsafe {
            let module = GetModuleHandleW(std::ptr::null());
            let data = FindResourceW(module, 101usize as _, 10usize as _);
            if data.is_null() {
                return Err(io::ErrorKind::NotFound.into());
            }
            let len = SizeofResource(module, data) as usize;
            let ptr = LockResource(LoadResource(module, data));
            if ptr.is_null() || !(1..=600_000).contains(&len) {
                return Err(io::ErrorKind::InvalidData.into());
            }
            std::slice::from_raw_parts(ptr.cast::<u8>(), len)
        };
        let build: Build = serde_json::from_slice(bytes)?;
        managed::preset(&build)?;
        Ok(build)
    }
    fn links(&self, mode: shell::LinkMode, theme: Option<&managed::Theme>) -> bool {
        let name = theme.map_or(NAME, |t| t.brand.name.as_str());
        let vendor = theme.map_or("", |t| t.brand.vendor.as_str());
        let icon = theme
            .filter(|_| mode == shell::LinkMode::Refresh)
            .and_then(managed::Theme::icon_path);
        shell::sync_links(mode, name, vendor, icon.as_deref())
    }
    fn home() -> io::Result<PathBuf> {
        let local = env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .ok_or(io::ErrorKind::NotFound)?;
        Ok(local.join(NAME).join("User Data"))
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}
fn message(title: &str, text: &str) {
    unsafe {
        MessageBoxW(
            null_mut(),
            wide(text).as_ptr(),
            wide(title).as_ptr(),
            MB_OK | MB_ICONINFORMATION,
        );
    }
}

fn browse(url: &str) -> bool {
    unsafe {
        ShellExecuteW(
            null_mut(),
            w!("open"),
            wide(url).as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        ) as isize
            > 32
    }
}

fn launch(build: Build, resume: bool) -> io::Result<Option<managed::Installer>> {
    let mutex = unsafe { CreateMutexW(std::ptr::null(), 0, w!("Local\\OpenCodePrismDesktop")) };
    if mutex.is_null() {
        return Err(io::Error::last_os_error());
    }
    let existing = unsafe { GetLastError() } == ERROR_ALREADY_EXISTS;
    let result = if existing {
        message(
            build.preset["brand"]["name"].as_str().unwrap_or(NAME),
            "客户端正在运行，请切换到已打开的窗口。",
        );
        Ok(None)
    } else {
        controller::run(build, resume)
    };
    unsafe {
        CloseHandle(mutex);
    }
    result
}

fn main() -> std::process::ExitCode {
    let args = env::args_os().skip(1).collect::<Vec<_>>();
    let flag = if args.len() == 1 {
        args[0].to_str().unwrap_or_default()
    } else {
        ""
    };
    let ok = std::process::ExitCode::SUCCESS;
    let fail = std::process::ExitCode::FAILURE;
    if flag == "--view" {
        return if bridge::view().is_ok() { ok } else { fail };
    }
    let Ok(build) = Build::load() else {
        if !flag.ends_with("-links") && flag != "--version" {
            message(NAME, "无法读取客户端安装信息，请重新安装完整客户端。");
        }
        return fail;
    };
    if flag == "--version" {
        println!("{}", managed::display_version(&build.version));
        return ok;
    }
    if matches!(flag, "--install-links" | "--uninstall-links") {
        let mode = if flag == "--install-links" {
            shell::LinkMode::Install
        } else {
            shell::LinkMode::Remove
        };
        return if build.links(mode, managed::preset(&build).ok().flatten().as_ref()) {
            ok
        } else {
            fail
        };
    }
    let title = build.preset["brand"]["name"]
        .as_str()
        .unwrap_or(NAME)
        .to_owned();
    match launch(build, flag == "--resume-update") {
        Err(_) => {
            message(
                &title,
                "客户端启动或运行失败，请检查安装文件是否完整，关闭其他客户端窗口后再试。",
            );
            fail
        }
        Ok(None) => ok,
        Ok(Some(installer)) => {
            if installer.start().is_ok() {
                return ok;
            }
            if let Ok(home) = Build::home() {
                let _ = std::fs::remove_file(home.join("login/pending-update.dat"));
            }
            message(&title, "未能启动更新，请重新打开客户端检查更新。");
            fail
        }
    }
}
