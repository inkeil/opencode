//! Two separate pipes. Bun owns the account protocol. Rune receives only view
//! models and returns typed actions. No credentials are passed in arguments.
use crate::{
    Build, managed,
    ui::{self, Action, View},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    env, fs,
    io::{self, BufRead, BufReader, Write},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::System::Threading::CREATE_NO_WINDOW;
use windows_sys::Win32::{
    Foundation::*,
    System::{DataExchange::*, Memory::*},
    UI::WindowsAndMessaging::*,
};

fn write(pipe: &mut impl Write, data: &impl Serialize) -> io::Result<()> {
    serde_json::to_writer(&mut *pipe, data)?;
    pipe.write_all(b"\n")?;
    pipe.flush()
}

pub fn view() -> io::Result<()> {
    let mut input = String::new();
    io::stdin().read_line(&mut input)?;
    let first = serde_json::from_str(&input)?;
    let (tx, rx) = mpsc::channel();
    let (actions, output) = mpsc::channel::<Action>();
    thread::spawn(move || {
        for line in io::stdin().lines().map_while(Result::ok) {
            let Ok(next) = serde_json::from_str(&line) else {
                break;
            };
            if tx.send(next).is_err() {
                break;
            }
        }
    });
    let writer = thread::spawn(move || {
        for action in output {
            let mut pipe = io::stdout().lock();
            if pipe.write_all(b"PRISM ").is_err() || write(&mut pipe, &action).is_err() {
                break;
            }
        }
    });
    ui::run(first, rx, actions);
    // Rune can retain its app state until process teardown. Do not block
    // teardown on a retained action sender. EOF also means Close to the host.
    if writer.is_finished() {
        let _ = writer.join();
    }
    Ok(())
}

fn clean(exe: &Path) -> Command {
    let mut cmd = Command::new(exe);
    for (key, _) in env::vars_os() {
        let name = key.to_string_lossy().to_ascii_uppercase();
        if ["OPENCODE_", "UPSTREAM_", "PRISM_", "RUNE_"]
            .iter()
            .any(|p| name.starts_with(p))
            || matches!(
                name.as_str(),
                "ADMIN_PASSWORD" | "BUN_OPTIONS" | "NODE_OPTIONS"
            )
        {
            cmd.env_remove(key);
        }
    }
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
    cmd
}

pub struct Window {
    child: Child,
    actions: Receiver<Action>,
    views: mpsc::Sender<View>,
    previous: Vec<u8>,
}

impl Window {
    pub fn open(view: &View) -> io::Result<Self> {
        let mut child = clean(&env::current_exe()?).arg("--view").spawn()?;
        let mut pipe = child.stdin.take().unwrap();
        let output = child.stdout.take().unwrap();
        let (send, actions) = mpsc::channel();
        let (views, rx) = mpsc::channel::<View>();
        thread::spawn(move || {
            for next in rx {
                if write(&mut pipe, &next).is_err() {
                    break;
                }
            }
        });
        thread::spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if let Some(data) = line.strip_prefix("PRISM ")
                    && let Ok(action) = serde_json::from_str(data)
                    && send.send(action).is_err()
                {
                    return;
                }
            }
            let _ = send.send(Action::Close);
        });
        let mut window = Self {
            child,
            actions,
            views,
            previous: vec![],
        };
        window.update(view);
        Ok(window)
    }

    pub fn next(&self) -> Option<Action> {
        self.actions.try_recv().ok()
    }
    pub fn update(&mut self, view: &View) {
        let next = serde_json::to_vec(view).unwrap_or_default();
        if self.previous != next {
            self.previous = next;
            let _ = self.views.send(view.clone());
        }
    }

    pub fn copy(&self, text: &str) -> bool {
        unsafe extern "system" fn find(hwnd: HWND, arg: LPARAM) -> i32 {
            let target = unsafe { &mut *(arg as *mut (u32, HWND)) };
            let mut pid = 0;
            unsafe {
                GetWindowThreadProcessId(hwnd, &mut pid);
            }
            if pid == target.0 && unsafe { IsWindowVisible(hwnd) } != 0 {
                target.1 = hwnd;
                return 0;
            }
            1
        }
        let mut target: (u32, HWND) = (self.child.id(), std::ptr::null_mut());
        let data = crate::wide(text);
        unsafe {
            EnumWindows(Some(find), (&mut target as *mut (u32, HWND)) as _);
            if target.1.is_null() || OpenClipboard(target.1) == 0 {
                return false;
            }
            let mem = GlobalAlloc(GMEM_MOVEABLE, data.len() * 2);
            let mut ok = false;
            if !mem.is_null() {
                let ptr = GlobalLock(mem);
                if !ptr.is_null() {
                    std::ptr::copy_nonoverlapping(data.as_ptr(), ptr.cast(), data.len());
                    GlobalUnlock(mem);
                    ok = EmptyClipboard() != 0 && !SetClipboardData(13, mem).is_null();
                }
                if !ok {
                    GlobalFree(mem);
                }
            }
            CloseClipboard();
            ok
        }
    }
}

impl Drop for Window {
    fn drop(&mut self) {
        // Closing the writer signals the Rune loop to release its window.
        let (empty, _) = mpsc::channel();
        self.views = empty;
        let until = Instant::now() + Duration::from_secs(2);
        while self.child.try_wait().ok().flatten().is_none() {
            if Instant::now() >= until {
                // Only the disposable view we own. Never terminate a workspace.
                let _ = self.child.kill();
                let _ = self.child.wait();
                break;
            }
            thread::sleep(Duration::from_millis(15));
        }
    }
}

pub struct Host {
    pub about: Option<crate::about::About>,
    child: Child,
    out: Receiver<String>,
    pub native: PathBuf,
}

impl Host {
    pub fn start(build: &Build, home: &Path) -> io::Result<Self> {
        let exe = env::current_exe()?;
        let root = exe.parent().ok_or(io::ErrorKind::NotFound)?;
        // File paths are part of this installation. Live branding can change
        // pictures and labels, never select an executable or a plugin directory.
        let brand = &build.preset["brand"];
        let prefix = brand["filePrefix"].as_str().unwrap_or_default();
        if prefix.len() > 32
            || prefix.bytes().enumerate().any(|(i, c)| {
                !c.is_ascii_alphabetic()
                    && (i == 0 || !(c.is_ascii_digit() || matches!(c, b'-' | b'_')))
            })
        {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let stem = if prefix.is_empty() {
            "opencode"
        } else {
            prefix
        };
        let native = root.join("desktop").join(format!("{stem}-desktop.exe"));
        let work = home.join("Workspace");
        fs::create_dir_all(&work)?;
        let mut cmd = clean(&root.join("runtime/bun.exe"));
        let about = crate::about::About::new().ok();
        if let Some(ref snapshot) = about {
            cmd.env("PRISM_ABOUT", snapshot.file());
        }
        cmd.arg("--no-env-file")
            .arg(root.join("platform/client/native/main.ts"))
            .current_dir(work)
            .env(
                "PRISM_CLI",
                root.join("desktop").join(format!("{stem}-cli.exe")),
            )
            .env("PRISM_PROJECT_CONFIG_NAME", prefix)
            .env("PRISM_DESKTOP", &native)
            .env("PRISM_HOME", home)
            .env("PRISM_UPDATE_BRIDGE", "1")
            .env("PRISM_DEVICE_BRIDGE", "1")
            .env(
                "NO_PROXY",
                format!(
                    "127.0.0.1,localhost,::1,{}",
                    env::var("NO_PROXY").unwrap_or_default()
                ),
            );
        if !build.preset.is_null() {
            cmd.env("PRISM_DEFAULT_ORIGIN", &build.origin)
                .env("PRISM_BRAND_ID", &build.brand_id);
            if managed::locked(build) {
                cmd.env("PRISM_FIXED_ORIGIN", "1");
            }
        }
        for name in ["DATA", "STATE", "CONFIG", "CACHE"] {
            cmd.env(
                format!("XDG_{name}_HOME"),
                home.join("login").join(name.to_ascii_lowercase()),
            );
        }
        let mut child = cmd.spawn()?;
        let pipe = child.stdout.take().unwrap();
        let (tx, out) = mpsc::channel();
        thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            out,
            native,
            about,
        })
    }
    pub fn send(&mut self, data: Value) -> io::Result<()> {
        write(
            self.child.stdin.as_mut().ok_or(io::ErrorKind::BrokenPipe)?,
            &data,
        )
    }
    pub fn read(&self, ms: u64) -> io::Result<Option<String>> {
        match self.out.recv_timeout(Duration::from_millis(ms)) {
            Ok(line) => Ok(Some(line)),
            Err(mpsc::RecvTimeoutError::Timeout) => Ok(None),
            Err(_) => Err(io::ErrorKind::UnexpectedEof.into()),
        }
    }
    pub fn wait(&mut self) -> io::Result<()> {
        self.child.stdin.take();
        if self.child.wait()?.success() {
            Ok(())
        } else {
            Err(io::ErrorKind::BrokenPipe.into())
        }
    }
}
