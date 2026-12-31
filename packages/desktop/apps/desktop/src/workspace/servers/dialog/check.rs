//! The password dialog shares one deadline between the initial probe and one transient retry.

use std::time::Duration;

use opencode_i18n::t;
use opencode_kit::servers::probe::{self, RequestError};
use rune::Tx;

use super::machine::{self, Stage};
use super::{App, Apply, DIALOG, Error, Event, State, Status};

pub(super) fn timeout(s: &App) -> Duration {
    match s.kernel.slots.untracked(&DIALOG).session.state().map(|state| &state.status) {
        Some(Status::Submitting { stage: Stage::Check | Stage::Retry, .. }) => probe::PROBE_TIMEOUT,
        _ => Duration::from_millis(machine::CONNECT_TIMEOUT_MS),
    }
}

pub(super) fn hint(state: &State, cx: &rune::Cx<App>) -> String {
    let Status::Submitting { started, stage, .. } = state.status else {
        return t!("rune.dialog.server.passwordHint").to_owned();
    };
    let elapsed = started.elapsed();
    cx.wake_at_wall_time(cx.wall_time() + (Duration::from_secs(elapsed.as_secs() + 1) - elapsed));
    let label = match stage {
        Stage::Retry => t!("ui.sessionTurn.retry.retrying"),
        _ if elapsed.as_secs() >= 4 => t!("rune.dialog.server.slow"),
        _ => t!("rune.home.noServer.checking"),
    };
    format!("{} · {}", label, t!("ui.message.duration.seconds", count = elapsed.as_secs()))
}

fn failure(error: RequestError) -> Error {
    match error {
        RequestError::Timeout => Error::Timeout,
        RequestError::Status(401 | 403) => Error::Unauthorized,
        RequestError::Status(code) => Error::HttpStatus(code),
        RequestError::Body(_) | RequestError::Intercepted(_) => Error::InvalidResponse,
        RequestError::Transport(_) => Error::ConnectionFailed,
    }
}

pub(super) fn run(s: &mut App, attempt: u64, http: machine::Http) {
    let Some(Status::Submitting { started, stage, .. }) =
        s.kernel.slots.untracked(&DIALOG).session.state().map(|state| state.status.clone())
    else { return };
    let deliver = s.deliverer();
    crate::plugin_host::tasks::run_foreground_async(async move {
        let mut endpoint = super::super::build_check_http(
            &http.url, http.username.as_deref(), super::super::expose_secret_password(http.password.as_ref()),
        );
        let left = probe::PROBE_TIMEOUT.saturating_sub(started.elapsed());
        let result = if left.is_zero() {
            Err(RequestError::Timeout)
        } else {
            probe::info(&endpoint, left).await
        };
        #[cfg(not(target_arch = "wasm32"))]
        let cached = result.as_ref().ok().map(|info| (
            machine::SecretString::new(endpoint.credentials()),
            opencode_servers::health::ProbeResult::Healthy {
                version: Some(info.version.clone()), hostname: info.hostname.clone(),
            },
        ));
        if let Some(password) = endpoint.password.as_mut() {
            machine::wipe_string(password);
        }
        let elapsed = started.elapsed();
        let event = match result {
            Ok(_) => Event::SubmitSucceeded { attempt, http },
            Err(RequestError::Transport(_) | RequestError::Timeout | RequestError::Status(408 | 502 | 503 | 504))
                if stage == Stage::Check && elapsed + probe::PROBE_RETRY_DELAY < probe::PROBE_TIMEOUT =>
            {
                opencode_kit::async_task::sleep_async(probe::PROBE_RETRY_DELAY).await;
                Event::RetryHttp { attempt, http }
            }
            Err(error) => Event::SubmitFailed { attempt, error: failure(error) },
        };
        deliver(Box::new(move |s: &mut App, tx: &mut Tx| {
            // A close, timeout, or new submission invalidates the result, including the cache.
            if !s.kernel.slots.untracked(&DIALOG).session.is_submitting(attempt) {
                return;
            }
            if started.elapsed() >= probe::PROBE_TIMEOUT {
                super::dispatch(s, Event::SubmitTimedOut { attempt }, tx);
                return;
            }
            if let Event::SubmitSucceeded { http, .. } = &event {
                probe::clear_intercepted(&http.url);
                #[cfg(not(target_arch = "wasm32"))]
                if let Some((identity, health)) = cached {
                    super::super::health::remember(identity.expose_secret(str::to_owned), health);
                }
                crate::status_toast::say(s, t!("rune.dialog.server.connected", ms = elapsed.as_millis()), "");
            }
            super::dispatch(s, event, tx);
        }) as Apply);
    });
}
