use opencode_ui::{
    one_line::one_line,
    palette::{Pal, kit},
    popup::{self, Menu, MenuButton, Popup, PopupHost},
    widgets::{self, BODY_MED},
};
use rune::{El, Tx, col, row, text};
use rune_kit::{Select, SelectAppearance};
use rune_knobs::Knobs;
use serde_json::Value;

use super::{
    Action, State,
    controls::{caption, notice, primary, secondary},
    entry_model,
};

impl PopupHost for State {
    fn popup(&self) -> &Popup<Self> {
        &self.popup
    }

    fn popup_mut(&mut self) -> &mut Popup<Self> {
        &mut self.popup
    }

    fn knobs(&self) -> &Knobs {
        &self.knobs
    }

    fn clock(&self) -> f64 {
        self.clock
    }

    fn max_width(&self) -> Option<f32> {
        Some(360.0)
    }
}

fn selector(
    s: &State,
    p: &Pal,
    label: &'static str,
    options: Vec<(String, String)>,
    current: String,
    select: impl Fn(&str) -> Option<Action> + Copy + 'static,
) -> El {
    let anchor = format!("{label}-trigger");
    let shown = options
        .iter()
        .find(|(id, _)| *id == current)
        .map(|(_, caption)| caption.as_str())
        .unwrap_or(if options.is_empty() {
            "暂无可用选项"
        } else {
            "请选择"
        });
    let disabled = !s.interactive() || options.is_empty();
    let trigger = Select::new(label, &[shown])
        .current(Some(shown))
        .label(label)
        .open(s.popup.open_at(&anchor))
        .appearance(SelectAppearance::Field)
        .fill()
        .disabled(disabled)
        .trigger(&kit(p))
        .min_h(36.0);
    let trigger = if disabled {
        widgets::not_allowed(trigger, true)
    } else {
        trigger.menu_button(anchor.clone(), move |s: &mut State, tx: &mut Tx| {
            let menu = Menu::picker(label, options.clone(), &current)
                .align(rune::Align::Start)
                .width(360.0)
                .rows_before_scroll(6.0)
                .gap(4.0);
            let selected = current.clone();
            popup::open(s, menu, anchor.clone(), tx, move |state, picked, _| {
                if let Some(id) = picked
                    && id != selected
                    && state.interactive()
                    && let Some(action) = select(id)
                {
                    state.send(action);
                }
            });
        })
    };
    col()
        .w_full()
        .gap(6.0)
        .child(text(label).font(BODY_MED).color(p.text))
        .child(trigger)
}

fn amount(n: i64) -> String {
    let digits = n.unsigned_abs().to_string();
    let mut result = if n < 0 { "-".to_owned() } else { String::new() };
    for (offset, digit) in digits.chars().enumerate() {
        if offset > 0 && (digits.len() - offset).is_multiple_of(3) {
            result.push(',');
        }
        result.push(digit);
    }
    result
}

pub fn panel(s: &State, p: &Pal, session: &Value) -> El {
    let internal = session["billingMode"] == "internal";
    let email = session["email"].as_str().unwrap_or_default();
    let active = session["active"]["id"].as_i64();
    let model = session["model"].as_str().unwrap_or_default();
    let entry = entry_model(session);
    let spaces = session["spaces"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|space| {
            let id = space["id"].as_i64()?.to_string();
            let name = one_line(space["name"].as_str()?);
            let role = one_line(space["role"].as_str().unwrap_or_default());
            Some((id, format!("{name} · {role}")))
        })
        .collect();
    let models = session["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| {
            let name = item["name"].as_str()?;
            let price = item["price"]
                .as_i64()
                .map(amount)
                .unwrap_or_else(|| "—".into());
            let estimate = if internal { "预估 " } else { "" };
            Some((
                name.to_owned(),
                format!("{} · {estimate}{price} 点 / 次", one_line(name)),
            ))
        })
        .collect();
    let mut body = col()
        .key("workspace")
        .w_full()
        .gap(10.0)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .center_y()
                .child(
                    text(email)
                        .font(widgets::BODY)
                        .color(p.muted)
                        .grow(1.0)
                        .shrink()
                        .truncate(),
                )
                .child(secondary(p, "刷新", Action::Refresh, s.interactive()))
                .child(secondary(p, "退出登录", Action::Logout, s.interactive())),
        )
        .child(selector(
            s,
            p,
            "工作区",
            spaces,
            active.map(|n| n.to_string()).unwrap_or_default(),
            |id| {
                Some(Action::Select {
                    space: id.parse().ok()?,
                    model: String::new(),
                })
            },
        ));
    if entry == Some("") {
        body = body.child(notice(
            p,
            "当前工作区没有共享模型。进入后可在设置 → 个人模型接入自己的模型。",
        ));
    } else {
        body = body.child(selector(
            s,
            p,
            "模型",
            models,
            model.to_owned(),
            move |name| {
                Some(Action::Select {
                    space: active?,
                    model: name.to_owned(),
                })
            },
        ));
    }

    let info = &session["info"];
    let ready = entry.is_some();
    if info.is_object() {
        let mut usage = if internal {
            "内部使用".to_owned()
        } else {
            let plan = info["plan"].as_str().unwrap_or("未开通套餐");
            let balance = amount(info["balance"].as_i64().unwrap_or_default());
            let quota = info["quota"].as_i64().unwrap_or_default();
            let left = amount(quota.saturating_sub(info["used"].as_i64().unwrap_or_default()));
            format!("商业计费 · {plan} · 余额 {balance} 点 · 剩余 {left} 次")
        };
        if let Some(tokens) = info["tokens"].as_i64() {
            usage.push_str(&format!("\n个人本月 {} Token", amount(tokens)));
            if let Some(cost) = info["cost"].as_i64() {
                usage.push_str(&format!(" · 预估成本 {} 点", amount(cost)));
            }
        }
        body = body.child(notice(p, &usage));
        if !ready && s.view.feedback.is_empty() {
            body = body.child(caption(
                "暂无可用模型，请联系管理员检查工作区授权后刷新。",
                p.danger,
            ));
        }
    } else {
        body = body.child(notice(p, "请联系管理员，将你的账号加入工作区。"));
    }
    body.child(primary(p, "进入工作区", Action::Enter, ready && s.interactive()).w_full())
}
