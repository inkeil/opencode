use opencode_ui::{
    palette::{Pal, kit},
    widgets::{self, BODY_MED},
};
use rune::{El, Tx, col, el, row, text};
use rune_kit::{Checkbox, TextInput};

use super::{
    Action, State,
    controls::{caption, primary, secondary},
};

impl State {
    // Capability checks can change while editing. Keep the user's choice independent.
    fn remember_device(&self) -> bool {
        self.remember && self.view.remember_allowed != Some(false)
    }

    fn login(&self) -> Action {
        Action::Login {
            origin: self.address.text.trim().to_owned(),
            remember: self.remember_device(),
        }
    }

    fn edited(&mut self, _: &mut Tx) {
        self.editing = true;
        self.send(Action::Address(self.address.text.clone()));
    }

    fn submit(&mut self, _: &mut Tx) {
        if self.interactive() && self.view.remaining.is_none() {
            self.send(self.login());
        }
    }
}

pub fn panel(s: &State, p: &Pal) -> El {
    let v = &s.view;
    let k = kit(p);
    let mut address = TextInput::new(&s.address)
        .large()
        .label("服务地址")
        .placeholder("https://example.com")
        .max_len(2048)
        .width(None)
        .selection_style(p.field_selection)
        .spellcheck(false)
        .read_only(v.locked || v.remaining.is_some())
        .disabled(!s.interactive())
        .on_edit(|s: &mut State| &mut s.address)
        .on_change(State::edited)
        .on_submit(State::submit)
        .build(&k)
        .min_h(40.0)
        .key("address");
    if s.address.text.is_empty() && !v.locked {
        address = address.autofocus();
    }
    let field = col()
        .w_full()
        .gap(7.0)
        .child(text("服务地址").font(BODY_MED).color(p.text))
        .child(address);
    let mut body = col().key("login").w_full().gap(16.0).child(field);
    if let Some(seconds) = v.remaining {
        return body.child(waiting(p, seconds, !v.busy));
    }

    let hint = if v.locked {
        "服务地址由管理员指定。请在浏览器中登录后选择工作区。"
    } else {
        "请确认服务地址可信，授权后在此选择工作区。"
    };
    let allowed = v.remember_allowed != Some(false);
    let remember = Checkbox::new(s.remember_device())
        .label(if allowed {
            "记住此设备 30 天（仅限个人电脑）"
        } else {
            "当前服务暂不支持记住设备"
        })
        .disabled(!s.interactive() || !allowed)
        .on_toggle_tx(|s: &mut State, _: &mut Tx| s.remember = !s.remember)
        .build(&k)
        .key("remember");
    let mut login = primary(p, "在浏览器中登录", s.login(), s.interactive()).w_full();
    if !s.address.text.is_empty() {
        login = login.autofocus();
    }
    body = body
        .child(caption(hint, p.muted))
        .child(remember)
        .child(login);
    body
}

fn waiting(p: &Pal, seconds: u64, enabled: bool) -> El {
    let countdown = format!("{:02}:{:02}", seconds / 60, seconds % 60);
    let status = row()
        .w_full()
        .center_y()
        .child(widgets::status_row(p, "await-auth", "等待浏览器授权"))
        .child(el().grow(1.0))
        .child(widgets::badge(p, countdown));
    let info = col()
        .w_full()
        .gap(8.0)
        .px(14.0)
        .py(12.0)
        .radius(8.0)
        .fill(p.layer2)
        .child(status)
        .child(caption(
            "请在本机浏览器中确认登录。保持此窗口打开，授权后将自动显示工作区。",
            p.text,
        ));
    col()
        .w_full()
        .key("waiting")
        .gap(12.0)
        .child(info)
        .child(primary(p, "重新打开浏览器", Action::Reopen, enabled && seconds > 0).w_full())
        .child(
            row()
                .w_full()
                .gap(10.0)
                .child(secondary(p, "复制授权链接", Action::Copy, enabled && seconds > 0).grow(1.0))
                .child(secondary(p, "取消登录", Action::Cancel, enabled).grow(1.0)),
        )
}
