//! Shared update flow for the sign-in page and workspace. Network jobs have
//! their own receiver, so results from an abandoned server cannot reach the UI.
use crate::{
    Build,
    managed::{self, Bootstrap, Installer, Release, Theme},
    shell,
    ui::{Dialog, View},
};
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

enum Event {
    Checked(io::Result<(Bootstrap, Option<Theme>)>),
    Progress(u8),
    Downloaded(io::Result<Installer>),
}

struct Job {
    stop: Arc<AtomicBool>,
    events: Receiver<Event>,
}
impl Drop for Job {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

#[derive(Default)]
pub struct Updates {
    job: Option<Job>,
    pub item: Option<Release>,
    pub ready: Option<Installer>,
    pub manual: bool,
    pub confirming: bool,
    pub approved_until: Option<Instant>,
    pub checked: Option<String>,
    pub menu: String,
}

pub enum Effect {
    None,
    Theme(Theme),
    Prompt,
    Install,
}

fn dialog(view: &mut View, title: &str, detail: &str, button: Option<&str>, dismiss: &str) {
    view.dialog = Some(Dialog {
        title: title.into(),
        detail: detail.into(),
        action: button.map(String::from),
        dismiss: dismiss.into(),
    });
}

impl Updates {
    pub fn busy(&self) -> bool {
        self.job.is_some() || self.approved_until.is_some()
    }

    pub fn check(
        &mut self,
        build: &Build,
        origin: &str,
        view: &mut View,
        manual: bool,
        workspace: bool,
        restart: bool,
    ) {
        if self.busy() {
            return;
        }
        self.confirming = restart;
        self.manual = manual;
        self.checked = Some(origin.into());
        view.checking = true;
        if workspace {
            let title = if restart {
                "正在确认发布状态…"
            } else {
                "正在检查更新…"
            };
            if self.ready.is_none() || manual {
                dialog(
                    view,
                    title,
                    &format!("当前版本 v{}", managed::display_version(&build.version)),
                    None,
                    "关闭",
                );
                self.menu = title.into();
            }
        } else if manual {
            view.update = "正在检查更新…".into();
            view.available = false;
        }
        let (send, events) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        self.job = Some(Job {
            stop: stop.clone(),
            events,
        });
        let (build, origin) = (build.clone(), origin.to_owned());
        thread::spawn(move || {
            let result = managed::fetch(&build, &origin, &stop).and_then(|data| {
                let theme = if workspace {
                    None
                } else {
                    Some(managed::refresh(&build, &origin, &data, &stop)?)
                };
                Ok((data, theme))
            });
            let _ = send.send(Event::Checked(result));
        });
    }

    pub fn download(&mut self, build: &Build, origin: &str, view: &mut View, workspace: bool) {
        let Some(item) = self.item.clone() else {
            return;
        };
        if self.busy() || self.checked.as_deref() != Some(origin) {
            return;
        }
        view.progress = Some(0);
        view.available = false;
        view.update = "正在连接下载服务…".into();
        if workspace {
            self.menu = format!("正在下载 v{}", managed::display_version(&item.version));
            dialog(
                view,
                &self.menu,
                "下载完成后会提示你重启更新，可继续工作。",
                None,
                "后台下载",
            );
        }
        let (send, events) = mpsc::channel();
        let stop = Arc::new(AtomicBool::new(false));
        self.job = Some(Job {
            stop: stop.clone(),
            events,
        });
        let (build, origin) = (build.clone(), origin.to_owned());
        thread::spawn(move || {
            let mut last = None;
            let result = managed::download(&build, &origin, &item, &stop, |value| {
                if last != Some(value) {
                    last = Some(value);
                    let _ = send.send(Event::Progress(value));
                }
            });
            let _ = send.send(Event::Downloaded(result));
        });
    }

    pub fn cancel(&mut self, view: &mut View) {
        if view.progress.is_none() {
            return;
        }
        if let Some(job) = &self.job {
            job.stop.store(true, Ordering::Release);
        }
        view.update = "正在取消下载…".into();
    }

    fn ready(&mut self, view: &mut View, text: &str) {
        let Some(item) = &self.item else { return };
        let version = managed::display_version(&item.version);
        self.menu = format!("重启更新至 v{version}…");
        let notes = item.notes.chars().take(300).collect::<String>();
        let info = format!("{notes}\n\n{text} 请先保存工作。选择稍后可从托盘右键菜单重新打开。");
        dialog(
            view,
            &format!("v{version} 已下载并验证"),
            info.trim(),
            Some("重启更新"),
            "稍后",
        );
    }

    fn fail(&mut self, view: &mut View, workspace: bool, msg: &str) {
        self.confirming = false;
        self.ready = None;
        if workspace {
            self.menu = "重试更新…".into();
            dialog(view, "更新未完成", msg, Some("重试"), "关闭");
        } else {
            view.update = msg.into();
            view.available = self.item.is_some();
        }
    }

    pub fn tick(
        &mut self,
        build: &Build,
        origin: &str,
        view: &mut View,
        shell: Option<&shell::Shell>,
    ) -> Effect {
        let workspace = shell.is_some();
        if self.approved_until.is_some_and(|end| end <= Instant::now()) {
            self.approved_until = None;
            self.ready(view, "工作区仍在运行，已暂停重启。");
            return Effect::Prompt;
        }
        let Some(job) = &self.job else {
            return Effect::None;
        };
        let mut event = match job.events.try_recv() {
            Ok(event) => event,
            Err(mpsc::TryRecvError::Empty) => return Effect::None,
            Err(_) => Event::Checked(Err(io::ErrorKind::BrokenPipe.into())),
        };
        // The host spends most of its time asleep. Coalesce queued percentages
        // instead of delaying completion by one wakeup per percentage point.
        while matches!(event, Event::Progress(_)) {
            let Ok(next) = job.events.try_recv() else {
                break;
            };
            event = next;
        }
        if let Event::Progress(value) = event {
            view.progress = Some(value);
            view.update = if value == 100 {
                "正在验证安装包…".into()
            } else {
                format!("正在下载更新  {value}%")
            };
            if let Some(dialog) = view.dialog.as_mut() {
                dialog.title = view.update.clone();
                self.menu = dialog.title.clone();
            }
            return Effect::None;
        }
        let cancelled = job.stop.load(Ordering::Acquire);
        self.job = None;
        view.progress = None;
        view.checking = false;
        if cancelled {
            view.update = "下载已取消。".into();
            view.available = true;
            return Effect::None;
        }
        match event {
            Event::Checked(result) => {
                let Ok((data, theme)) = result else {
                    self.checked = None;
                    self.item = None;
                    self.fail(
                        view,
                        workspace,
                        if self.manual || workspace {
                            "未能获取版本信息。请核对服务地址和网络后重试。"
                        } else {
                            ""
                        },
                    );
                    return Effect::None;
                };
                let changed = theme.map(Effect::Theme).unwrap_or(Effect::None);
                view.remember_allowed = Some(data.supports_device_login);
                let next = data.update.filter(|item| {
                    data.config.check_updates
                        && (!workspace || data.brand.id == build.brand_id)
                        && managed::newer(build, item)
                });
                let Some(item) = next else {
                    self.ready = None;
                    self.item = None;
                    self.confirming = false;
                    view.available = false;
                    let message = if data.config.check_updates {
                        "当前通道没有新版本"
                    } else {
                        "管理员已暂停更新"
                    };
                    if workspace {
                        self.menu = "检查更新".into();
                        dialog(
                            view,
                            message,
                            &format!("当前版本 v{}", managed::display_version(&build.version)),
                            Some("重新检查"),
                            "关闭",
                        );
                    } else {
                        view.update = if self.manual {
                            message.into()
                        } else {
                            String::new()
                        };
                    }
                    return changed;
                };
                if managed::verify(build, origin, &item).is_err() {
                    self.item = None;
                    self.fail(
                        view,
                        workspace,
                        if build.modulus.is_empty() {
                            "发现新版本。此安装包未配置发布公钥，请向管理员获取安装包。"
                        } else {
                            "更新签名或发布信息无效。已阻止下载，请联系管理员。"
                        },
                    );
                    return changed;
                }
                if let Some(shell) = shell {
                    if self.ready.is_some()
                        && self.item.as_ref().is_some_and(|old| {
                            old.version == item.version && old.sha256 == item.sha256
                        })
                    {
                        let restart = std::mem::take(&mut self.confirming);
                        self.ready(view, "重启后将安装更新并重新打开客户端。");
                        if restart {
                            if shell.close() {
                                self.approved_until =
                                    Some(Instant::now() + Duration::from_secs(15));
                                self.menu = "等待工作区退出…".into();
                                dialog(
                                    view,
                                    &self.menu,
                                    "请在工作区处理尚未保存的内容。",
                                    None,
                                    "关闭",
                                );
                            } else {
                                self.ready(view, "无法关闭工作区，请返回工作区确认后重试。");
                            }
                        }
                    } else {
                        // A changed release always requires separate confirmation, even on a restart click.
                        self.ready = None;
                        self.confirming = false;
                        self.item = Some(item);
                        self.download(build, origin, view, true);
                    }
                } else {
                    view.available = true;
                    view.update = format!(
                        "发现新版本 v{}  {}",
                        managed::display_version(&item.version),
                        item.notes.chars().take(200).collect::<String>()
                    );
                    self.item = Some(item);
                }
                changed
            }
            Event::Downloaded(Ok(installer)) => {
                self.ready = Some(installer);
                if workspace {
                    self.ready(view, "重启后将安装更新并重新打开客户端。");
                    Effect::Prompt
                } else {
                    Effect::Install
                }
            }
            Event::Downloaded(Err(error)) => {
                self.fail(
                    view,
                    workspace,
                    if error.kind() == io::ErrorKind::InvalidData {
                        "安装包校验失败，未启动安装。请联系管理员。"
                    } else {
                        "下载失败，请检查网络和可用磁盘空间后重试。"
                    },
                );
                Effect::None
            }
            Event::Progress(_) => unreachable!(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn response(check: bool) -> Bootstrap {
        serde_json::from_value(json!({
            "brand":{"id":"default","name":"示例工作区","accent":"#2255aa"},
            "config":{"checkUpdates":check,"colorIcons":true,"showTemplates":true,"showQuickStart":true},
            "supportsDeviceLogin":true,
            "update":{"version":"2.6.12","channel":"stable","size":18,"signature":"invalid","url":"invalid","sha256":"invalid"}
        })).unwrap()
    }
    fn state() -> (Updates, mpsc::Sender<Event>) {
        let (send, events) = mpsc::channel();
        (
            Updates {
                job: Some(Job {
                    stop: Arc::new(AtomicBool::new(false)),
                    events,
                }),
                manual: true,
                ..Default::default()
            },
            send,
        )
    }
    #[test]
    fn untrusted_or_paused_release_never_enables_download() {
        let build = Build {
            version: "2.6.11".into(),
            channel: "stable".into(),
            modulus: "invalid".into(),
            ..Default::default()
        };
        for enabled in [true, false] {
            let (mut flow, send) = state();
            let mut view = View {
                checking: true,
                ..Default::default()
            };
            assert!(
                send.send(Event::Checked(Ok((response(enabled), None))))
                    .is_ok()
            );
            let _ = flow.tick(&build, "https://example.org", &mut view, None);
            assert!(
                !view.checking && !view.available && flow.ready.is_none() && flow.item.is_none()
            );
            assert_eq!(view.remember_allowed, Some(true));
            assert!(view.update.contains(if enabled { "签名" } else { "暂停" }));
        }
    }
    #[test]
    fn cancellation_wins_over_queued_progress_and_completion() {
        let (mut flow, send) = state();
        let mut view = View {
            progress: Some(3),
            ..Default::default()
        };
        assert!(send.send(Event::Progress(99)).is_ok());
        assert!(
            send.send(Event::Downloaded(Err(io::ErrorKind::Interrupted.into())))
                .is_ok()
        );
        flow.cancel(&mut view);
        assert!(matches!(
            flow.tick(&Build::default(), "", &mut view, None),
            Effect::None
        ));
        assert!(!flow.busy() && view.progress.is_none() && view.update.contains("取消"));
    }
    #[test]
    fn changing_origin_cancels_outstanding_request() {
        let (flow, send) = state();
        let stop = flow.job.as_ref().unwrap().stop.clone();
        drop(flow);
        assert!(stop.load(Ordering::Acquire));
        assert!(send.send(Event::Progress(1)).is_err());
    }
}
