//! Prism's Chinese presentation of a provider failure. Never mutate the
//! transcript, retry decision or provider finish reason to localize a message.
use super::StepError;

const FILTERED: &str =
    "模型供应商过滤了本次回答，已显示的内容可能不完整。本次请求可能已计入用量，请调整问题后重试。";
const CONTEXT: &str = "对话内容超出模型的上下文限制。请压缩对话、减少附件或新建会话。";
const LIMIT: &str = "模型请求过于频繁，请稍后重试。";
const TIMEOUT: &str = "模型响应超时。请先确认已执行的操作，再决定是否重试。";
const NETWORK: &str = "无法连接模型服务，请检查网络和网关状态。";
const INTERRUPTED: &str = "模型响应中断，回答可能不完整。请先检查已执行的操作，再决定是否重试。";
const INVALID: &str = "模型返回了无法解析的响应，请检查供应商接口和模型配置。";
const BUSY: &str = "模型服务暂时不可用，请稍后重试。";
const REQUEST: &str = "模型未接受请求，请检查输入内容和模型支持的参数。";
const MODEL: &str = "当前模型不可用，请检查模型配置和工作区授权。";
const QUOTA: &str = "模型可用额度不足，请联系管理员核对用量和预算。";

pub fn localized(failure: Option<&StepError>, fallback: &str) -> Option<String> {
    if opencode_i18n::locale().id() != "zh" {
        return None;
    }
    let kind = failure.map_or("", |e| e.kind.as_str());
    let status = failure.and_then(|e| e.status);
    let raw = failure.map_or(fallback, |e| &e.message);
    let text = raw.strip_prefix("Error:").unwrap_or(raw).trim();
    if text.starts_with("Model unavailable:") {
        return Some(MODEL.to_owned());
    }
    if text.starts_with("Variant unavailable for ") {
        return Some("该模型不支持当前推理档位，请切换到默认档位。".to_owned());
    }
    if !kind.starts_with("provider.") && !matches!(kind, "" | "unknown" | "output-limit") {
        return None;
    }
    if kind == "provider.content-filter" || text.starts_with("Provider blocked the response") {
        return Some(FILTERED.to_owned());
    }
    // Use the gateway's specific, sanitized message (e.g. personal vs. workspace
    // budget). A response body can contain addresses, credentials or user data;
    // never interpolate it or an arbitrary upstream error into these hints.
    let body = failure.and_then(|e| e.body.as_deref()).unwrap_or(text).trim();
    if body.len() <= 8 * 1024
        && body.starts_with('{')
        && let Ok(json) = serde_json::from_str::<serde_json::Value>(body)
    {
        let error = &json["error"];
        if matches!(error["type"].as_str(), Some("platform_error" | "upstream_error")) {
            if error["code"].as_str() == Some("content_filter") {
                return Some(FILTERED.to_owned());
            }
            if let Some(message) = error["message"].as_str().filter(|m| chinese_hint(m)) {
                return Some(message.to_owned());
            }
            if let Some(hint) = error["code"].as_str().and_then(gateway_hint) {
                return Some(hint.to_owned());
            }
        }
    }
    let text = text
        .strip_prefix("platform_error: ")
        .or_else(|| text.strip_prefix("upstream_error: "))
        .unwrap_or(text);
    if chinese_hint(text) {
        return Some(text.to_owned());
    }
    let lower = text.to_ascii_lowercase();
    let contains = |patterns: &[&str]| patterns.iter().any(|part| lower.contains(part));
    let hint = match kind {
        "output-limit" => "回答已达到输出长度上限，请分段提问或缩小任务范围。",
        "provider.quota" => QUOTA,
        "provider.rate-limit" => LIMIT,
        "provider.timeout" => TIMEOUT,
        "provider.no-route" => MODEL,
        "provider.unsupported-operation" => "当前模型不支持此操作，请检查模型能力或选择其他模型。",
        _ if status == Some(413)
            || contains(&[
                "context length",
                "context window",
                "context_length_exceeded",
                "too many tokens",
                "input is too long",
                "payload too large",
            ]) =>
        {
            CONTEXT
        }
        _ if contains(&["content_filter", "content filter", "content policy"]) => FILTERED,
        _ if contains(&["timed out", "timeout", "deadline exceeded"]) => TIMEOUT,
        _ if contains(&["rate limit", "too many requests", "rate_limit_exceeded"]) => LIMIT,
        _ if contains(&["insufficient_quota", "quota exceeded", "insufficient balance"]) => QUOTA,
        _ if contains(&["certificate", "tls handshake"]) => "模型服务的安全连接失败，请检查证书和网络配置。",
        _ if contains(&[
            "stream ended",
            "stream closed",
            "stream interrupted",
            "connection reset",
            "socket closed",
            "econnreset",
        ]) =>
        {
            INTERRUPTED
        }
        _ if contains(&[
            "failed to fetch",
            "fetch failed",
            "network error",
            "can't reach",
            "unable to connect",
            "econnrefused",
            "enotfound",
        ]) =>
        {
            NETWORK
        }
        _ => match (kind, status) {
            ("provider.free-limit" | "provider.go-limit" | "provider.go-access", _) => QUOTA,
            ("provider.go-active", _) => MODEL,
            (_, Some(408 | 504)) => TIMEOUT,
            (_, Some(429)) => LIMIT,
            (_, Some(402)) => QUOTA,
            (_, Some(401)) => "模型请求未通过身份验证，请检查登录状态和供应商凭据。",
            (_, Some(403)) => "当前账号无权调用该模型，请联系管理员检查授权。",
            (_, Some(404)) => MODEL,
            (_, Some(500..=599)) => BUSY,
            ("provider.auth", _) => "模型服务认证失败，请检查授权或联系管理员。",
            ("provider.transport", _) => NETWORK,
            ("provider.invalid-request", _) => REQUEST,
            ("provider.invalid-output", _) => INVALID,
            ("provider.internal" | "provider.unknown", _) => BUSY,
            _ => return None,
        },
    };
    Some(hint.to_owned())
}

fn chinese_hint(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 640
        && text
            .chars()
            .all(|c| matches!(c, '一'..='鿿' | '，' | '。' | '、' | '！' | '（' | '）' | ' ' | '…'))
}

fn gateway_hint(code: &str) -> Option<&'static str> {
    Some(match code {
        "content_filter" => FILTERED,
        "context_length_exceeded" => CONTEXT,
        "rate_limit_exceeded" => LIMIT,
        "upstream_auth" => "模型供应商认证失败，请联系管理员检查供应商凭据。",
        "upstream_quota" => "供应商可用额度不足，请联系管理员。",
        "insufficient_quota" => QUOTA,
        "upstream_timeout" => TIMEOUT,
        "upstream_unavailable" => BUSY,
        "model_not_found" => MODEL,
        "invalid_request" => REQUEST,
        "stream_interrupted" => INTERRUPTED,
        "missing_usage" => "模型服务未返回完整用量，请联系管理员检查接口兼容性。",
        "invalid_response" => INVALID,
        "connection_failed" => NETWORK,
        "cancelled" => "本次请求已取消。",
        "accounting_failed" => "用量更新失败，请联系管理员核对。",
        _ => return None,
    })
}
