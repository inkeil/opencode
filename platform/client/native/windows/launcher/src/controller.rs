use crate::{
    Build, NAME,
    bridge::{Host, Window},
    browse,
    managed::{self, Installer, Theme},
    session::{Sessions, millis},
    shell::{self, Shell},
    ui::{Action, View, entry_model},
    updates::{Effect, Updates},
};
use serde_json::{Value, json};
use std::{
    io,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver},
    },
    thread,
    time::{Duration, Instant},
};

pub fn run(build: Build, resume: bool) -> io::Result<Option<Installer>> {
    let home = Build::home()?;
    let sessions = Sessions {
        directory: home.join("login"),
        failed: false,
        build: build.clone(),
    };
    if !resume {
        sessions.clear_handoff()
    }
    let mut app = App {
        host: Host::start(&build, &home)?,
        build,
        sessions,
        window: None,
        shell: None,
        tray: None,
        theme: None,
        refresh: None,
        view: View::default(),
        server: String::new(),
        updates: Updates::default(),
        automatic: false,
        pending: false,
        cancelling: false,
        invalid_link: false,
        authorization: None,
        poll: Instant::now(),
        check: Instant::now(),
        last_menu: None,
    };
    let mut first = true;
    let installer = loop {
        if let Some(line) = app.host.read(if app.window.is_some() { 25 } else { 200 })? {
            let (kind, data) = parse(&line)?;
            if app.notification(kind, &data) {
                continue;
            }
            match kind {
                "LOGIN" => {
                    app.reset();
                    let previous = data["origin"].as_str().unwrap_or_default();
                    let address = if managed::locked(&app.build) {
                        &app.build.origin
                    } else {
                        previous
                    };
                    app.server = managed::service(address).unwrap_or_default();
                    app.view.origin = address.to_owned();
                    app.brand(managed::load(&app.build, &app.server), false);
                    app.view.version = format!(
                        "v{} · {}",
                        managed::display_version(&app.build.version),
                        if app.build.channel == "beta" {
                            "测试版"
                        } else {
                            "稳定版"
                        }
                    );
                    if std::mem::take(&mut first)
                        && let Some(mut request) = app.sessions.resume(&app.server, resume)
                    {
                        request["display"] = app.workspace_display();
                        app.send(request, "正在恢复登录状态…")?;
                        continue;
                    }
                    app.show_login()?;
                }
                "RESULT" => {
                    app.reply(data)?;
                    if app.window.is_none() && !app.pending && !app.view.busy {
                        app.show_login()?;
                    }
                }
                "WINDOW" => {
                    if let Some(pid) = pid(&data) {
                        app.workspace(pid);
                    }
                }
                "DISPLAY" => {
                    if app.shell.is_some()
                        && let Ok(data) = serde_json::from_value(data)
                    {
                        let (send, rx) = mpsc::channel();
                        let stop = Arc::new(AtomicBool::new(false));
                        app.refresh = Some(Refresh {
                            stop: stop.clone(),
                            rx,
                        });
                        let (build, server) = (app.build.clone(), app.server.clone());
                        thread::spawn(move || {
                            if let Ok(theme) = managed::refresh(&build, &server, &data, &stop) {
                                let _ = send.send(theme);
                            }
                        });
                    }
                }
                "CLOSE" => {
                    if let Some(pid) = pid(&data) {
                        shell::close(pid, &app.host.native);
                    }
                }
                "WORKSPACE_EXIT" => {
                    let approved = app
                        .updates
                        .approved_until
                        .is_some_and(|end| end > Instant::now());
                    break if approved {
                        app.updates.ready.take()
                    } else {
                        None
                    };
                }
                _ => {}
            }
        }
        let mut closing = false;
        while let Some(action) = app.window.as_ref().and_then(Window::next) {
            if !app.action(action)? {
                closing = true;
                break;
            }
        }
        if closing {
            break None;
        }
        if app.tick()? {
            break app.updates.ready.take();
        }
    };
    app.finish(installer.as_ref())?;
    Ok(installer)
}

struct Refresh {
    stop: Arc<AtomicBool>,
    rx: Receiver<Theme>,
}
impl Drop for Refresh {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

struct App {
    build: Build,
    host: Host,
    sessions: Sessions,
    window: Option<Window>,
    shell: Option<Shell>,
    tray: Option<Receiver<shell::Action>>,
    last_menu: Option<(String, String, bool)>,
    view: View,
    server: String,
    theme: Option<Theme>,
    refresh: Option<Refresh>,
    updates: Updates,
    automatic: bool,
    pending: bool,
    cancelling: bool,
    invalid_link: bool,
    authorization: Option<(String, u64)>,
    poll: Instant,
    check: Instant,
}

fn parse(line: &str) -> io::Result<(&str, Value)> {
    let (kind, body) = line.split_once(' ').unwrap_or((line, "null"));
    match kind {
        "DEVICE_SAVE" | "DEVICE_CLEAR" | "RESULT" | "LOGIN" | "UPDATE_SESSION" | "WINDOW"
        | "CLOSE" | "DISPLAY" => Ok((kind, serde_json::from_str(body)?)),
        _ => Ok((kind, Value::Null)),
    }
}
fn pid(data: &Value) -> Option<u32> {
    u32::try_from(data.as_u64()?).ok().filter(|p| *p != 0)
}

impl App {
    fn reset(&mut self) {
        self.window = None;
        self.tray = None;
        self.shell = None;
        self.last_menu = None;
        self.refresh = None;
        self.view = View::default();
        self.updates = Updates::default();
        self.pending = false;
        self.cancelling = false;
        self.invalid_link = false;
        self.authorization = None;
        self.automatic = false;
    }

    fn notification(&mut self, kind: &str, data: &Value) -> bool {
        if !matches!(kind, "DEVICE_SAVE" | "DEVICE_CLEAR") {
            return false;
        }
        self.sessions
            .device(kind == "DEVICE_SAVE", data, &self.server);
        true
    }

    fn finish(&mut self, installer: Option<&Installer>) -> io::Result<()> {
        self.reset();
        if let Some(item) = installer.filter(|_| shell::registered()) {
            self.host.send(json!({"action":"updateExit"}))?;
            loop {
                let Some(line) = self.host.read(15000)? else {
                    return Err(io::ErrorKind::TimedOut.into());
                };
                let (kind, data) = parse(&line)?;
                if self.notification(kind, &data) {
                    continue;
                }
                if kind != "UPDATE_SESSION" {
                    return Err(io::ErrorKind::InvalidData.into());
                }
                if !data.is_null() {
                    let saved = self
                        .sessions
                        .save_handoff(data, &self.server, &item.version);
                    self.host
                        .send(json!({"action":if saved{"handoffSaved"}else{"quit"}}))?;
                }
                break;
            }
        } else {
            self.host.send(json!({"action":"quit"}))?;
        }
        self.host.wait()
    }

    fn brand(&mut self, theme: Option<Theme>, sync: bool) {
        let home = managed::is_home(&self.build, &self.server);
        let product = self.build.preset["brand"]["name"].as_str().unwrap_or(NAME);
        let view = &mut self.view;
        view.name = theme
            .as_ref()
            .map_or_else(|| product.to_owned(), |t| t.brand.name.clone());
        view.title = if home || view.name == product {
            view.name.clone()
        } else {
            format!("{} · {product}", view.name)
        };
        if self.shell.is_some() {
            view.title.push_str(" · 软件更新");
        }
        view.accent = theme
            .as_ref()
            .map(|t| t.brand.accent.clone())
            .unwrap_or_default();
        view.subtitle = theme
            .as_ref()
            .map(|t| t.brand.subtitle.clone())
            .unwrap_or_default();
        view.announcement = theme
            .as_ref()
            .map(|t| t.config.announcement.clone())
            .unwrap_or_default();
        view.logo = theme.as_ref().and_then(Theme::logo_path);
        view.icon = theme.as_ref().and_then(Theme::icon_path);
        view.locked = home
            && (self.build.preset["allowServerChange"] != true
                || theme
                    .as_ref()
                    .is_some_and(|t| t.config.allow_server_change == Some(false)));
        if let Some(shell) = &self.shell {
            shell.brand(&view.name, view.icon.as_deref());
        }
        if sync
            && home
            && theme
                .as_ref()
                .is_some_and(|t| t.brand.id == self.build.brand_id)
        {
            self.build.links(shell::LinkMode::Refresh, theme.as_ref());
        }
        if let Some(snapshot) = &mut self.host.about {
            let _ = snapshot.publish(&self.build, theme.as_ref());
        }
        self.theme = theme;
    }

    // Themes have already been validated on load/refresh. Bind them again to
    // the selected origin before sending anything across the account pipe.
    fn current_theme(&self) -> Option<&Theme> {
        let theme = self.theme.as_ref()?;
        if managed::service(&theme.origin)? != self.server
            || (managed::is_home(&self.build, &self.server)
                && theme.brand.id != self.build.brand_id)
        {
            return None;
        }
        Some(theme)
    }

    fn workspace_display(&self) -> Value {
        self.current_theme()
            .map(|t| json!({"brand":t.brand,"config":t.config}))
            .unwrap_or(Value::Null)
    }

    fn show_login(&mut self) -> io::Result<()> {
        self.window = Some(Window::open(&self.view)?);
        self.automatic = !self.server.is_empty();
        self.check = Instant::now();
        Ok(())
    }

    fn workspace(&mut self, pid: u32) {
        self.reset();
        self.brand(managed::load(&self.build, &self.server), false);
        let (send, rx) = mpsc::channel();
        let tray = shell::registered()
            .then(|| managed::is_home(&self.build, &self.server) && !self.build.modulus.is_empty());
        self.shell = Shell::new(
            pid,
            &self.host.native,
            &self.view.name,
            self.view.icon.as_deref(),
            &managed::display_version(&self.build.version),
            tray,
            send,
        )
        .ok();
        if self.shell.is_some() {
            self.tray = Some(rx);
            self.view.title.push_str(" · 软件更新");
            self.automatic = tray == Some(true);
            self.check = Instant::now();
        }
    }

    fn feedback(&mut self, msg: &str, error: bool) {
        self.view.feedback = msg.into();
        self.view.error = error;
    }

    fn send(&mut self, input: Value, msg: &str) -> io::Result<()> {
        self.host.send(input)?;
        self.pending = true;
        if !msg.is_empty() {
            self.view.busy = true;
            self.feedback(msg, false);
        }
        Ok(())
    }

    fn reply(&mut self, reply: Value) -> io::Result<()> {
        self.pending = false;
        self.view.busy = false;
        if std::mem::take(&mut self.cancelling) {
            return self.send(
                json!({"action":if reply["data"].is_null(){"cancel"}else{"logout"}}),
                "正在取消登录…",
            );
        }
        if reply["waiting"] == true {
            return Ok(());
        }
        self.authorization = None;
        self.view.remaining = None;
        if reply["running"] == true {
            self.reset();
            self.view.busy = true; // Do not reopen login between RESULT and WINDOW.
            return Ok(());
        }
        self.feedback("", false);
        if let Some(auth) = reply.get("authorization") {
            let url = auth["url"].as_str().unwrap_or_default();
            if !managed::trusted_link(&self.server, url) {
                self.send(json!({"action":"cancel"}), "正在取消无效授权…")?;
                self.invalid_link = true;
                return Ok(());
            }
            self.authorization =
                Some((url.to_owned(), auth["expires"].as_u64().unwrap_or_default()));
            self.poll = Instant::now();
            self.open();
            return Ok(());
        }
        if reply["data"].is_object() {
            self.view.session = Some(reply["data"].clone());
        } else if reply["expired"] == true || reply["error"].is_null() {
            self.view.session = None;
        }
        if std::mem::take(&mut self.invalid_link) {
            self.feedback("授权地址与服务地址不匹配，请核对服务地址后重试。", true);
        } else if let Some(error) = reply["error"].as_str() {
            self.feedback(error, true);
        } else if self.sessions.failed {
            self.feedback("无法保存设备登录状态，下次启动时可能需要重新授权。", true);
        } else if self
            .view
            .session
            .as_ref()
            .is_some_and(|s| s["info"].is_object() && entry_model(s).is_none())
        {
            self.feedback("暂无可用模型，请联系管理员检查工作区授权后刷新。", true);
        }
        Ok(())
    }

    fn open(&mut self) {
        if let Some((url, _)) = &self.authorization {
            if browse(url) {
                self.feedback("", false);
            } else {
                self.feedback(
                    "无法打开默认浏览器，请复制授权链接并在本机浏览器中打开。",
                    true,
                );
            }
        }
    }

    fn address(&mut self, raw: String) {
        if self.view.locked || self.view.origin == raw {
            return;
        }
        self.server = managed::service(raw.trim()).unwrap_or_default();
        self.view.origin = raw;
        self.automatic = false;
        self.updates = Updates::default();
        self.view.checking = false;
        self.view.remember_allowed = None;
        self.view.update.clear();
        self.view.available = false;
        self.feedback("", false);
        self.brand(None, false);
    }

    fn check(&mut self, manual: bool, restart: bool) {
        let workspace = self.shell.is_some();
        self.check = Instant::now() + Duration::from_secs(if workspace { 300 } else { 60 });
        self.updates.check(
            &self.build,
            &self.server,
            &mut self.view,
            manual,
            workspace,
            restart,
        );
    }

    fn action(&mut self, action: Action) -> io::Result<bool> {
        if self.shell.is_some() {
            match action {
                Action::Close => {
                    self.window = None;
                    self.updates.confirming = false;
                }
                Action::Accept if self.automatic => self.check(true, self.updates.ready.is_some()),
                _ => {}
            }
            return Ok(true);
        }
        match action {
            // An in-flight enter may start a workspace before Bun reads quit.
            // Wait for its RESULT even if the view exits unexpectedly.
            Action::Close if self.pending && self.view.session.is_some() => self.window = None,
            Action::Close => return Ok(false),
            Action::CancelDownload => self.updates.cancel(&mut self.view),
            Action::Cancel if self.authorization.is_some() => {
                if self.pending {
                    self.cancelling = true;
                    self.view.busy = true;
                    self.feedback("正在取消登录…", false);
                } else {
                    self.send(json!({"action":"cancel"}), "正在取消登录…")?
                }
            }
            Action::Reopen => self.open(),
            Action::Copy => {
                if let Some((url, _)) = &self.authorization {
                    if self.window.as_ref().is_some_and(|window| window.copy(url)) {
                        self.feedback("链接已复制，请在本机浏览器中打开，勿转发。", false);
                    } else {
                        self.feedback("剪贴板暂时不可用，请稍后重试。", true);
                    }
                }
            }
            _ if self.pending || self.authorization.is_some() || self.view.progress.is_some() => {}
            Action::Confirm(agree) => {
                if self.view.confirm.take().is_some() && agree {
                    self.updates
                        .download(&self.build, &self.server, &mut self.view, false);
                }
            }
            _ if self.view.confirm.is_some() => {}
            Action::Download if self.view.available && !self.updates.busy() => {
                if let Some(item) = &self.updates.item {
                    let detail = if shell::registered() {
                        "验证通过后将安装并重启，保留配置和历史。登录过期时需重新授权。"
                    } else {
                        "验证通过后将退出客户端并打开安装向导。"
                    };
                    self.view.confirm = Some(format!(
                        "从 {} 下载 {} v{}（约 {} MB）？\n{}",
                        self.server,
                        self.view.name,
                        managed::display_version(&item.version),
                        item.size.div_ceil(1048576),
                        detail
                    ));
                }
            }
            Action::Select { space, model } if self.view.session.is_some() => self.send(
                json!({"action":"select","space":space,"model":model}),
                "正在加载工作区和模型…",
            )?,
            Action::Refresh if self.view.session.is_some() => {
                self.send(json!({"action":"status"}), "正在刷新模型与用量…")?
            }
            Action::Enter => {
                if let Some(s) = &self.view.session
                    && let Some(model) = entry_model(s)
                {
                    let display = self.workspace_display();
                    self.send(
                        json!({"action":"enter","email":s["email"],"space":s["active"]["id"],"model":model,"display":display}),
                        "正在进入工作区…",
                    )?
                }
            }
            Action::Logout => self.send(json!({"action":"logout"}), "正在退出…")?,
            Action::Check(_) if self.view.session.is_some() => self.check(true, false),
            _ if self.view.session.is_some() => {}
            Action::Address(value) => self.address(value),
            Action::Check(value) => {
                self.address(value);
                if self.server.is_empty() {
                    self.view.update = "请先填写有效的服务地址。".into();
                } else {
                    self.automatic = true;
                    self.check(true, false);
                }
            }
            Action::Login { origin, remember } => {
                self.address(origin);
                if self.server.is_empty() {
                    self.feedback(
                        "请填写 HTTPS 服务地址或本机 HTTP 地址，不含路径或 /v1。",
                        true,
                    );
                } else {
                    self.automatic = true;
                    if self.updates.checked.as_ref() != Some(&self.server) {
                        self.check(false, false);
                    }
                    // The browser callback needs only presentation data. Use
                    // the bounded inline PNGs, never URLs or local file paths.
                    let cached = self
                        .current_theme()
                        .is_none()
                        .then(|| managed::load(&self.build, &self.server))
                        .flatten();
                    let display = self.current_theme().or(cached.as_ref()).map(|t| {
                        json!({
                            "origin": self.server,
                            "brand": {
                                "id": t.brand.id,
                                "name": t.brand.name,
                                "accent": t.brand.accent,
                                "subtitle": t.brand.subtitle,
                                "vendor": t.brand.vendor,
                                "copyright": t.brand.copyright,
                            },
                            "logo": t.logo,
                            "icon": t.icon,
                        })
                    });
                    self.send(
                        json!({
                            "action": "login",
                            "origin": self.server,
                            "remember": remember && self.view.remember_allowed != Some(false),
                            "supportsDeviceLogin": self.view.remember_allowed.filter(|v| *v),
                            "display": display,
                        }),
                        "正在准备浏览器登录…",
                    )?
                }
            }
            _ => {}
        }
        Ok(true)
    }

    fn prompt(&mut self) {
        if self.window.is_none() && self.view.dialog.is_some() {
            self.window = Window::open(&self.view).ok();
            if self.window.is_none()
                && let Some(shell) = &self.shell
            {
                shell.notice("无法打开更新窗口，请稍后重试。");
            }
        }
    }

    fn tick(&mut self) -> io::Result<bool> {
        if let Some((_, expires)) = &self.authorization {
            self.view.remaining = Some(expires.saturating_sub(millis()).div_ceil(1000));
            if !self.pending && Instant::now() >= self.poll {
                self.poll = Instant::now() + Duration::from_millis(800);
                self.send(json!({"action":"poll"}), "")?;
            }
        }
        if let Some(action) = self.tray.as_ref().and_then(|rx| rx.try_recv().ok()) {
            match action {
                shell::Action::Check if self.automatic => {
                    if self.updates.ready.is_none() && !self.updates.busy() {
                        self.check(true, false);
                    }
                    self.prompt();
                }
                shell::Action::Devices if !self.server.is_empty() => {
                    if !browse(&format!("{}/#/settings", self.server))
                        && let Some(shell) = &self.shell
                    {
                        shell.notice("无法打开浏览器，请在控制台个人设置中管理登录设备。");
                    }
                }
                _ => {}
            }
        }
        if self.automatic
            && Instant::now() >= self.check
            && !self.pending
            && self.view.confirm.is_none()
            && !self.updates.busy()
        {
            self.check(false, false);
        }
        if let Some(theme) = self.refresh.as_ref().and_then(|job| job.rx.try_recv().ok()) {
            self.refresh = None;
            self.brand(Some(theme), true);
        }
        match self.updates.tick(
            &self.build,
            &self.server,
            &mut self.view,
            self.shell.as_ref(),
        ) {
            Effect::Theme(theme) => self.brand(Some(theme), true),
            Effect::Prompt => self.prompt(),
            Effect::Install => return Ok(true),
            Effect::None => {}
        }
        if let Some(shell) = &self.shell
            && let Some(dialog) = &self.view.dialog
        {
            let status = (
                self.updates.menu.clone(),
                dialog.title.clone(),
                self.updates.confirming || self.updates.approved_until.is_some(),
            );
            if self.last_menu.as_ref() != Some(&status) {
                shell.status(&status.0, &status.1, status.2);
                self.last_menu = Some(status);
            }
            if self.updates.approved_until.is_some() {
                self.window = None;
            }
        }
        if let Some(window) = &mut self.window {
            window.update(&self.view);
        }
        Ok(false)
    }
}
