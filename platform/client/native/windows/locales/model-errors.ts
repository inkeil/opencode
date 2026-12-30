// Provider failures are dynamic session data, not entries in Rune's string catalog.
// Change the display only, including when an old conversation is reopened.
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"

export async function modelErrors(desktop: string, check = false) {
  const timeline = "crates/session-view/src/turn_errors.rs"
  const notifications = "apps/desktop/src/workspace/system/notifications.rs"
  const changes = [
    [timeline, "use std::borrow::Cow;", "mod prism;\npub use prism::localized as prism_error;\n\nuse std::borrow::Cow;"],
    [
      timeline,
      "let message = unwrap_error(failure.map_or(fallback, |f| f.message.as_str()));",
      "let message = prism_error(failure, fallback)\n        .unwrap_or_else(|| unwrap_error(failure.map_or(fallback, |f| f.message.as_str())));",
    ],
    [timeline, "unwrap_error(&r.message)", "prism_error(None, &r.message).unwrap_or_else(|| unwrap_error(&r.message))"],
    [
      "crates/session-view/src/compaction.rs",
      "Piece::Error => error_card(p, error(c).unwrap_or_default()),",
      `Piece::Error => {
            let message = error(c).unwrap_or_default();
            let failure = c.error.as_ref().map(|(kind, _)| opencode_kit::model::StepError {
                kind: kind.clone(), message: message.to_owned(), ..Default::default()
            });
            let hint = crate::turn_errors::prism_error(failure.as_ref(), message);
            error_card(p, hint.as_deref().unwrap_or(message))
        }`,
    ],
    // The event may arrive before the transcript. Keep the existing preview
    // opt-in and let the desktop supply the same translation in both paths.
    [
      "features/notifications/src/host.rs",
      "/// Latest assistant error text from the current turn of `session_id`, if loaded.",
      `fn prism_error_hint(&self, _error: &serde_json::Value) -> Option<String> { None }
    /// Latest assistant error text from the current turn of \`session_id\`, if loaded.`,
    ],
    [
      "features/notifications/src/events.rs",
      ".and_then(preview::summarize_plain)",
      `.and_then(|raw| {
                        let hint = host.prism_error_hint(&data["error"]);
                        preview::summarize_plain(hint.as_deref().unwrap_or(raw))
                    })`,
    ],
    [
      notifications,
      "fn session_error_text(&self, session_id: &str) -> Option<String> {",
      `fn prism_error_hint(&self, error: &serde_json::Value) -> Option<String> {
        let failure = opencode_kit::model::StepError::parse(error);
        session_view::turn_errors::prism_error(failure.as_ref(), error.as_str().unwrap_or_default())
    }

    fn session_error_text(&self, session_id: &str) -> Option<String> {`,
    ],
    [
      notifications,
      "let detail = failure.message.trim();",
      'if let Some(text) = session_view::turn_errors::prism_error(Some(failure), "") { return Some(text); }\n                        let detail = failure.message.trim();',
    ],
    [
      notifications,
      "let detail = error.trim();",
      "if let Some(text) = session_view::turn_errors::prism_error(None, error) { return Some(text); }\n                        let detail = error.trim();",
    ],
  ] as const
  const files = new Map<string, string>()
  for (const [file, before, after] of changes) {
    const path = join(desktop, file)
    const source = files.get(path) ?? (await Bun.file(path).text())
    const next = source.includes("\r\n") ? after.replaceAll("\n", "\r\n") : after
    if (source.includes(next)) continue
    if (source.split(before).length !== 2) throw Error("上游对话错误显示逻辑已变化，请检查 " + file)
    files.set(path, source.replace(before, next))
  }
  const target = join(desktop, "crates/session-view/src/turn_errors/prism.rs")
  const module = await Bun.file(join(import.meta.dir, "model-errors.rs")).text()
  if (check) return
  await mkdir(dirname(target), { recursive: true })
  await Bun.write(target, module)
  for (const [file, contents] of files) await Bun.write(file, contents)
}
