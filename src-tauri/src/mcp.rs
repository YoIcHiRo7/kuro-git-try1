use crate::cats::{
    all_cats, cat_exists, cat_schema_guide, cats_path, delete_custom_cat, patch_custom_cat,
    sanitize_cat_id, upsert_custom_cat, CatSkinConfig,
};
use crate::config::{load_settings, save_settings};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, IsTerminal, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const SERVER_NAME: &str = "kurocat";
const SERVER_VERSION: &str = env!("CARGO_PKG_VERSION");
const MAX_HTTP_HEADER_COUNT: usize = 64;
const MAX_HTTP_LINE_BYTES: usize = 8 * 1024;
const MAX_CONCURRENT_MCP_CONNS: usize = 64;
const MAX_ASK_QUEUE_LEN: usize = 3;
const DEFAULT_ASK_TIMEOUT_MS: u64 = 60_000;
const MIN_ASK_TIMEOUT_MS: u64 = 5_000;
const MAX_ASK_TIMEOUT_MS: u64 = 300_000;

static ACTIVE_MCP_CONNS: AtomicUsize = AtomicUsize::new(0);
static ASK_ENABLED: AtomicBool = AtomicBool::new(false);
static ASK_SEQ: AtomicU64 = AtomicU64::new(1);

/// Desktop confirmation prompt pushed from loopback `POST /ask` to the pet UI (#272).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AskPromptEvent {
    pub id: u64,
    pub question: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    pub options: [String; 2],
    pub primary_index: usize,
    pub timeout_ms: u64,
    pub queue_remaining: usize,
    pub created_at: u64,
}

/// Cancellation notification pushed to the pet UI when an active `/ask` times out or is disabled.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AskCancelEvent {
    pub id: u64,
    pub reason: String,
}

#[derive(Debug, Clone)]
enum AskResolution {
    Answered { index: usize, answer: String },
    Cancelled { reason: String },
}

struct PendingAskEntry {
    prompt: AskPromptEvent,
    tx: mpsc::SyncSender<AskResolution>,
}

struct AskCallbacks {
    on_show: Arc<dyn Fn(AskPromptEvent) + Send + Sync>,
    on_cancel: Arc<dyn Fn(AskCancelEvent) + Send + Sync>,
}

struct AskBroker {
    queue: Mutex<VecDeque<PendingAskEntry>>,
    callbacks: Mutex<Option<AskCallbacks>>,
}

impl AskBroker {
    fn new() -> Self {
        Self {
            queue: Mutex::new(VecDeque::new()),
            callbacks: Mutex::new(None),
        }
    }

    fn emit_show(&self, ev: AskPromptEvent) {
        let cb = self
            .callbacks
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|c| c.on_show.clone()));
        if let Some(cb) = cb {
            cb(ev);
        }
    }

    fn emit_cancel(&self, id: u64, reason: &str) {
        let cb = self
            .callbacks
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|c| c.on_cancel.clone()));
        if let Some(cb) = cb {
            cb(AskCancelEvent {
                id,
                reason: reason.to_string(),
            });
        }
    }

    fn has_frontend_handler(&self) -> bool {
        self.callbacks
            .lock()
            .ok()
            .map(|g| g.is_some())
            .unwrap_or(false)
    }

    fn enqueue(
        &self,
        mut prompt: AskPromptEvent,
    ) -> Result<(u64, mpsc::Receiver<AskResolution>), &'static str> {
        let (tx, rx) = mpsc::sync_channel(1);
        let id = ASK_SEQ.fetch_add(1, Ordering::Relaxed);
        prompt.id = id;
        let to_emit = {
            let mut q = self.queue.lock().unwrap();
            if q.len() >= MAX_ASK_QUEUE_LEN {
                return Err("busy");
            }
            let was_empty = q.is_empty();
            prompt.queue_remaining = q.len();
            q.push_back(PendingAskEntry { prompt, tx });
            let remaining = q.len().saturating_sub(1);
            if let Some(front) = q.front_mut() {
                front.prompt.queue_remaining = remaining;
                if was_empty || remaining > 0 {
                    Some(front.prompt.clone())
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some(ev) = to_emit {
            self.emit_show(ev);
        }
        Ok((id, rx))
    }

    fn resolve(&self, id: u64, index: usize) -> bool {
        if index > 1 {
            return false;
        }
        let (resolved_tx, answer, next_prompt) = {
            let mut q = self.queue.lock().unwrap();
            let Some(pos) = q.iter().position(|e| e.prompt.id == id) else {
                return false;
            };
            let entry = q.remove(pos).unwrap();
            let answer = entry.prompt.options[index].clone();
            let next = if pos == 0 {
                let remaining = q.len().saturating_sub(1);
                q.front_mut().map(|front| {
                    front.prompt.queue_remaining = remaining;
                    front.prompt.created_at = now_epoch_ms();
                    front.prompt.clone()
                })
            } else {
                let remaining = q.len().saturating_sub(1);
                q.front_mut().map(|front| {
                    front.prompt.queue_remaining = remaining;
                    front.prompt.clone()
                })
            };
            (entry.tx, answer, next)
        };
        let _ = resolved_tx.try_send(AskResolution::Answered { index, answer });
        if let Some(next) = next_prompt {
            self.emit_show(next);
        }
        true
    }

    fn expire(&self, id: u64, reason: &str) -> bool {
        let (removed_front, next_prompt, tx_opt) = {
            let mut q = self.queue.lock().unwrap();
            let Some(pos) = q.iter().position(|e| e.prompt.id == id) else {
                return false;
            };
            let entry = q.remove(pos).unwrap();
            let remaining = q.len().saturating_sub(1);
            let next = q.front_mut().map(|front| {
                front.prompt.queue_remaining = remaining;
                if pos == 0 {
                    front.prompt.created_at = now_epoch_ms();
                }
                front.prompt.clone()
            });
            (pos == 0, next, Some(entry.tx))
        };
        if let Some(tx) = tx_opt {
            let _ = tx.try_send(AskResolution::Cancelled {
                reason: reason.to_string(),
            });
        }
        if removed_front {
            self.emit_cancel(id, reason);
        }
        if let Some(next) = next_prompt {
            self.emit_show(next);
        }
        true
    }

    fn cancel_all(&self, reason: &str) {
        let (front_id, entries) = {
            let mut q = self.queue.lock().unwrap();
            let fid = q.front().map(|e| e.prompt.id);
            let drained: Vec<PendingAskEntry> = q.drain(..).collect();
            (fid, drained)
        };
        for entry in entries {
            let _ = entry.tx.try_send(AskResolution::Cancelled {
                reason: reason.to_string(),
            });
        }
        if let Some(id) = front_id {
            self.emit_cancel(id, reason);
        }
    }
}

fn ask_broker() -> &'static AskBroker {
    static BROKER: OnceLock<AskBroker> = OnceLock::new();
    BROKER.get_or_init(AskBroker::new)
}

pub fn set_ask_enabled(enabled: bool) {
    let prev = ASK_ENABLED.swap(enabled, Ordering::Relaxed);
    if prev && !enabled {
        ask_broker().cancel_all("disabled");
    }
}

pub fn is_ask_enabled() -> bool {
    ASK_ENABLED.load(Ordering::Relaxed)
}

pub fn register_ask_callbacks<S, C>(on_show: S, on_cancel: C)
where
    S: Fn(AskPromptEvent) + Send + Sync + 'static,
    C: Fn(AskCancelEvent) + Send + Sync + 'static,
{
    if let Ok(mut guard) = ask_broker().callbacks.lock() {
        *guard = Some(AskCallbacks {
            on_show: Arc::new(on_show),
            on_cancel: Arc::new(on_cancel),
        });
    }
}

pub fn resolve_ask(id: u64, index: usize) -> bool {
    ask_broker().resolve(id, index)
}

pub fn cancel_all_asks(reason: &str) {
    ask_broker().cancel_all(reason);
}

fn clean_ask_text(raw: &str, max_chars: usize) -> Option<String> {
    let collapsed = raw
        .replace(['\r', '\n', '\t'], " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let trimmed = collapsed.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut out: String = trimmed.chars().take(max_chars).collect();
    if trimmed.chars().count() > max_chars {
        out.push('…');
    }
    Some(out)
}

fn parse_ask_request(parsed: &Value) -> Result<AskPromptEvent, &'static str> {
    let question = parsed
        .get("question")
        .and_then(|v| v.as_str())
        .and_then(|s| clean_ask_text(s, 160))
        .ok_or("Missing non-empty 'question' string")?;

    let detail = parsed
        .get("detail")
        .or_else(|| parsed.get("command"))
        .and_then(|v| v.as_str())
        .and_then(|s| clean_ask_text(s, 240));

    let source = parsed
        .get("source")
        .and_then(|v| v.as_str())
        .and_then(|s| clean_ask_text(s, 40));

    let options: [String; 2] = match parsed.get("options") {
        Some(Value::Array(arr)) => {
            if arr.len() != 2 {
                return Err("'options' must be a 2-element array of non-empty strings");
            }
            let a = arr[0]
                .as_str()
                .and_then(|s| clean_ask_text(s, 24))
                .ok_or("options[0] must be a non-empty string")?;
            let b = arr[1]
                .as_str()
                .and_then(|s| clean_ask_text(s, 24))
                .ok_or("options[1] must be a non-empty string")?;
            [a, b]
        }
        None => ["拒绝".to_string(), "允许".to_string()],
        Some(_) => return Err("'options' must be a 2-element array"),
    };

    let primary_index = parsed
        .get("primaryIndex")
        .and_then(|v| v.as_u64())
        .map(|n| if n == 0 { 0 } else { 1 })
        .unwrap_or(1);

    let timeout_ms = parsed
        .get("timeoutMs")
        .and_then(|v| v.as_u64())
        .unwrap_or(DEFAULT_ASK_TIMEOUT_MS)
        .clamp(MIN_ASK_TIMEOUT_MS, MAX_ASK_TIMEOUT_MS);

    Ok(AskPromptEvent {
        id: 0,
        question,
        detail,
        source,
        options,
        primary_index,
        timeout_ms,
        queue_remaining: 0,
        created_at: now_epoch_ms(),
    })
}

struct McpConnGuard;

impl Drop for McpConnGuard {
    fn drop(&mut self) {
        ACTIVE_MCP_CONNS.fetch_sub(1, Ordering::Relaxed);
    }
}

/// Reads a single `\n`-terminated HTTP line capped at `max_bytes` to prevent unbounded
/// header-line memory exhaustion from malformed or malicious local requests.
pub(crate) fn read_line_bounded<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
) -> Result<Option<String>, &'static str> {
    let mut raw = Vec::new();
    let mut limited = reader.take((max_bytes as u64).saturating_add(1));
    let n = limited.read_until(b'\n', &mut raw).map_err(|_| "io")?;
    if n == 0 {
        return Ok(None);
    }
    if raw.len() > max_bytes {
        return Err("line_too_long");
    }
    Ok(Some(String::from_utf8_lossy(&raw).into_owned()))
}

/// Strictly parses a loopback `Host` / URL authority (`127.0.0.1`, `localhost`, or `[::1]`)
/// with an optional numeric port (`1..=65535`). Rejects userinfo (`@`), whitespace, paths,
/// control characters, look-alike hosts, and non-numeric port suffixes.
pub(crate) fn parse_loopback_authority(authority: &str) -> Option<(&str, Option<u16>)> {
    let s = authority.trim();
    if s.is_empty()
        || s.bytes().any(|b| {
            b.is_ascii_control()
                || b.is_ascii_whitespace()
                || matches!(b, b'@' | b'/' | b'\\' | b'?' | b'#')
        })
    {
        return None;
    }

    let (host, port_str_opt) = if let Some(rest) = s.strip_prefix('[') {
        let (h, after) = rest.split_once(']')?;
        if after.is_empty() {
            (h, None)
        } else if let Some(p) = after.strip_prefix(':') {
            (h, Some(p))
        } else {
            return None;
        }
    } else if let Some((h, p)) = s.split_once(':') {
        // Reject multiple colons on non-bracketed hosts.
        if p.contains(':') {
            return None;
        }
        (h, Some(p))
    } else {
        (s, None)
    };

    let canonical_host = match host.to_ascii_lowercase().as_str() {
        "127.0.0.1" => "127.0.0.1",
        "localhost" => "localhost",
        "::1" => "::1",
        _ => return None,
    };

    let port = match port_str_opt {
        None => None,
        Some(p) => {
            if p.is_empty() || !p.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            let parsed = p.parse::<u16>().ok()?;
            if parsed == 0 {
                return None;
            }
            Some(parsed)
        }
    };

    Some((canonical_host, port))
}

/// Validates an incoming loopback MCP/Hook HTTP request:
/// - `Host` MUST be present and strictly match a loopback authority on `bound_port` (blocks DNS rebinding).
/// - `Origin` MUST be absent (non-browser MCP/Hook clients do not send browser `Origin`; blocks all browser CSRF/cross-origin & cross-port localhost web calls).
/// - `Sec-Fetch-Site`, if present, MUST be `"none"` (direct user address-bar visit to `/health`; rejects `cross-site`, `same-site`, and webpage `same-origin` subresource calls).
pub(crate) fn validate_mcp_request_headers(
    bound_port: u16,
    host: Option<&str>,
    origin: Option<&str>,
    sec_fetch_site: Option<&str>,
) -> bool {
    let Some(h) = host else {
        return false;
    };
    let Some((_, Some(host_port))) = parse_loopback_authority(h) else {
        return false;
    };
    if host_port != bound_port {
        return false;
    }
    if origin.is_some() {
        return false;
    }
    if let Some(sfs) = sec_fetch_site {
        if !sfs.trim().eq_ignore_ascii_case("none") {
            return false;
        }
    }
    true
}

/// Validates an incoming loopback OBS Browser Source HTTP request:
/// - `Host` MUST be present and strictly match a loopback authority on `bound_port`.
/// - `Origin`, if present, MUST be an exact `http://` loopback origin on `bound_port` (no path/userinfo, no other ports, no `null`, no foreign domains).
/// - `Sec-Fetch-Site`, if present, MUST be `"same-origin"` or `"none"`.
pub(crate) fn validate_obs_request_headers(
    bound_port: u16,
    host: Option<&str>,
    origin: Option<&str>,
    sec_fetch_site: Option<&str>,
) -> bool {
    let Some(h) = host else {
        return false;
    };
    let Some((_, Some(host_port))) = parse_loopback_authority(h) else {
        return false;
    };
    if host_port != bound_port {
        return false;
    }
    if let Some(o) = origin {
        let o = o.trim();
        let Some(authority) = o.strip_prefix("http://") else {
            return false;
        };
        let Some((_, Some(origin_port))) = parse_loopback_authority(authority) else {
            return false;
        };
        if origin_port != bound_port {
            return false;
        }
    }
    if let Some(sfs) = sec_fetch_site {
        let s = sfs.trim();
        if !s.eq_ignore_ascii_case("same-origin") && !s.eq_ignore_ascii_case("none") {
            return false;
        }
    }
    true
}

pub(crate) fn is_json_content_type(content_type: Option<&str>) -> bool {
    let Some(raw) = content_type else {
        return false;
    };
    let media_type = raw.split(';').next().unwrap_or("").trim();
    media_type.eq_ignore_ascii_case("application/json")
}

/// Constant-time byte slice equality check for bearer / session tokens.
pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/// Real-time AI Coding Companion / pet interaction payload broadcast to both the desktop
/// pet window (`kuro-agent-event`) and the OBS Browser Source SSE stream (`agentEvent`).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AgentCompanionEvent {
    /// "status" | "action" | "bubble"
    pub kind: String,
    /// "working" | "thinking" | "waiting" | "done" | "error" | "idle"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<String>,
    /// "happy" | "pet" | "angry" | "boop" | "chin" | "dizzy" | "curious" | "think" | "sleep" | "wake" | "tail_pat"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub action: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    /// Optional session identifier for multi-session clients (concurrent Claude/Codex/DSH tasks).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub auto_type: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sound: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ttl_ms: Option<u64>,
    #[serde(default)]
    pub ts: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cost: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub currency: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_read_tokens: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_write_tokens: Option<u64>,
}

const MAX_AGENT_USAGE_COST: f64 = 1_000_000.0;
const MAX_AGENT_USAGE_TOKENS: u64 = 1_000_000_000;

#[derive(Debug, Default, Clone, PartialEq)]
struct ExtractedUsage {
    cost: Option<f64>,
    currency: Option<String>,
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cache_read_tokens: Option<u64>,
    cache_write_tokens: Option<u64>,
}

fn sanitize_usage_fields(ev: &mut AgentCompanionEvent) {
    ev.cost = ev.cost.and_then(|c| {
        if !c.is_finite() || c < 0.0 {
            None
        } else if c == 0.0 {
            Some(0.0)
        } else {
            Some(c.clamp(0.0, MAX_AGENT_USAGE_COST))
        }
    });
    ev.currency = ev
        .currency
        .as_deref()
        .and_then(|s| clean_short_text(s, 8))
        .map(|s| s.to_ascii_uppercase());
    ev.input_tokens = ev.input_tokens.map(|v| v.min(MAX_AGENT_USAGE_TOKENS));
    ev.output_tokens = ev.output_tokens.map(|v| v.min(MAX_AGENT_USAGE_TOKENS));
    ev.cache_read_tokens = ev.cache_read_tokens.map(|v| v.min(MAX_AGENT_USAGE_TOKENS));
    ev.cache_write_tokens = ev.cache_write_tokens.map(|v| v.min(MAX_AGENT_USAGE_TOKENS));
}

fn read_usage_f64(val: &Value) -> Option<f64> {
    val.as_f64()
        .or_else(|| val.get("total").and_then(|v| v.as_f64()))
}

fn read_usage_u64(val: &Value) -> Option<u64> {
    if let Some(u) = val.as_u64() {
        return Some(u);
    }
    if let Some(f) = val.as_f64() {
        if f.is_finite() && f >= 0.0 {
            return Some(f.min(MAX_AGENT_USAGE_TOKENS as f64).round() as u64);
        }
    }
    None
}

fn extract_usage_from_raw(raw: &Value) -> ExtractedUsage {
    let mut out = ExtractedUsage::default();
    let mut cost_is_usd = false;

    let containers: [Option<&Value>; 6] = [
        Some(raw),
        raw.get("usage"),
        raw.get("data").and_then(|d| d.get("usage")),
        raw.get("metrics"),
        raw.get("data").and_then(|d| d.get("metrics")),
        raw.get("data"),
    ];

    for container in containers.into_iter().flatten() {
        let Some(obj) = container.as_object() else {
            continue;
        };

        if out.cost.is_none() {
            for key in ["cost", "totalCost", "total_cost"] {
                if let Some(v) = obj.get(key) {
                    if let Some(c) = read_usage_f64(v) {
                        out.cost = Some(c);
                        if out.currency.is_none() {
                            if let Some(cur) = v.get("currency").and_then(|c| c.as_str()) {
                                if !cur.trim().is_empty() {
                                    out.currency = Some(cur.to_string());
                                }
                            }
                        }
                        break;
                    }
                }
            }
        }
        if out.cost.is_none() {
            for key in ["total_cost_usd", "totalCostUsd", "cost_usd", "costUsd"] {
                if let Some(v) = obj.get(key) {
                    if let Some(c) = read_usage_f64(v) {
                        out.cost = Some(c);
                        cost_is_usd = true;
                        break;
                    }
                }
            }
        }

        if out.currency.is_none() {
            for key in ["currency", "costCurrency", "cost_currency"] {
                if let Some(cur) = obj.get(key).and_then(|v| v.as_str()) {
                    if !cur.trim().is_empty() {
                        out.currency = Some(cur.to_string());
                        break;
                    }
                }
            }
        }

        if out.input_tokens.is_none() {
            for key in ["inputTokens", "input_tokens", "promptTokens", "prompt_tokens"] {
                if let Some(u) = obj.get(key).and_then(read_usage_u64) {
                    out.input_tokens = Some(u);
                    break;
                }
            }
        }

        if out.output_tokens.is_none() {
            for key in ["outputTokens", "output_tokens", "completionTokens", "completion_tokens"] {
                if let Some(u) = obj.get(key).and_then(read_usage_u64) {
                    out.output_tokens = Some(u);
                    break;
                }
            }
        }

        if out.cache_read_tokens.is_none() {
            for key in [
                "cacheReadTokens",
                "cache_read_tokens",
                "cache_read_input_tokens",
                "cacheReadInputTokens",
                "cachedInputTokens",
                "cached_input_tokens",
                "prompt_cache_hit_tokens",
            ] {
                if let Some(u) = obj.get(key).and_then(read_usage_u64) {
                    out.cache_read_tokens = Some(u);
                    break;
                }
            }
        }

        if out.cache_write_tokens.is_none() {
            for key in [
                "cacheWriteTokens",
                "cache_write_tokens",
                "cache_creation_input_tokens",
                "cacheCreationInputTokens",
            ] {
                if let Some(u) = obj.get(key).and_then(read_usage_u64) {
                    out.cache_write_tokens = Some(u);
                    break;
                }
            }
        }
    }

    if out.currency.is_none() && cost_is_usd && out.cost.is_some_and(|c| c.is_finite() && c >= 0.0)
    {
        out.currency = Some("USD".to_string());
    }
    out
}

fn attach_usage_from_raw(ev: &mut AgentCompanionEvent, raw: &Value) {
    let extracted = extract_usage_from_raw(raw);
    if ev.cost.is_none() {
        ev.cost = extracted.cost;
    }
    if ev.currency.is_none() {
        ev.currency = extracted.currency;
    }
    if ev.input_tokens.is_none() {
        ev.input_tokens = extracted.input_tokens;
    }
    if ev.output_tokens.is_none() {
        ev.output_tokens = extracted.output_tokens;
    }
    if ev.cache_read_tokens.is_none() {
        ev.cache_read_tokens = extracted.cache_read_tokens;
    }
    if ev.cache_write_tokens.is_none() {
        ev.cache_write_tokens = extracted.cache_write_tokens;
    }
    sanitize_usage_fields(ev);
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn clean_short_text(raw: &str, max_chars: usize) -> Option<String> {
    let collapsed: String = raw
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .trim()
        .to_string();
    if collapsed.is_empty() {
        return None;
    }
    let count = collapsed.chars().count();
    if count <= max_chars {
        Some(collapsed)
    } else {
        let mut s: String = collapsed.chars().take(max_chars.saturating_sub(1)).collect();
        s.push('…');
        Some(s)
    }
}

fn normalize_status(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "working" | "coding" | "running" | "busy" | "typing" | "tool" => Some("working"),
        "thinking" | "planning" | "reasoning" | "prompt" => Some("thinking"),
        "waiting" | "waiting_approval" | "permission" | "approval" | "confirm" | "input" => {
            Some("waiting")
        }
        "done" | "complete" | "completed" | "finished" | "success" | "stop" => Some("done"),
        "error" | "failed" | "failure" | "fail" => Some("error"),
        "idle" | "clear" | "off" | "reset" | "cancel" | "canceled" | "cancelled" | "aborted" => {
            Some("idle")
        }
        _ => None,
    }
}

fn normalize_action(raw: &str) -> Option<&'static str> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "happy" | "celebrate" | "cheer" | "smile" => Some("happy"),
        "pet" | "purr" | "pat" => Some("pet"),
        "angry" | "cross" | "mad" | "huff" | "grumpy" => Some("angry"),
        "boop" | "sneeze" => Some("boop"),
        "chin" | "heart" | "hearts" => Some("chin"),
        "dizzy" | "spin" => Some("dizzy"),
        "curious" | "alert" | "look" => Some("curious"),
        "think" | "thinking" => Some("think"),
        "sleep" | "nap" | "zzz" => Some("sleep"),
        "wake" | "wakeup" => Some("wake"),
        "tail_pat" | "tail" | "slap" => Some("tail_pat"),
        _ => None,
    }
}

fn label_for_tool(tool_name: &str) -> (&'static str, bool) {
    let lower = tool_name.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return ("处理任务中…", true);
    }
    if lower.contains("edit")
        || lower.contains("write")
        || lower.contains("patch")
        || lower.contains("replace")
        || lower.contains("notebook")
    {
        ("写代码中…", true)
    } else if lower.contains("command")
        || lower.contains("bash")
        || lower.contains("shell")
        || lower.contains("exec")
        || lower.contains("terminal")
    {
        ("运行命令中…", true)
    } else if lower.contains("browser") || lower.contains("web") || lower.contains("fetch") {
        ("查阅资料中…", true)
    } else if lower.contains("read")
        || lower.contains("grep")
        || lower.contains("search")
        || lower.contains("find")
        || lower.contains("list")
        || lower.contains("glob")
        || lower.contains("view")
    {
        ("阅读代码中…", true)
    } else if lower.contains("subagent") || lower.contains("agent") || lower.contains("task") {
        ("协作处理中…", true)
    } else {
        ("调用工具中…", true)
    }
}

fn extract_hook_session(raw: &Value, session_hint: Option<&str>) -> Option<String> {
    if let Some(s) = session_hint.and_then(|v| clean_short_text(v, 48)) {
        return Some(s);
    }
    raw.get("session")
        .or_else(|| raw.get("sessionName"))
        .or_else(|| raw.get("session_name"))
        .or_else(|| raw.get("session_id"))
        .or_else(|| raw.get("sessionId"))
        .or_else(|| raw.get("thread_id"))
        .or_else(|| raw.get("threadId"))
        .or_else(|| raw.get("thread-id"))
        .or_else(|| raw.get("conversation_id"))
        .or_else(|| raw.get("conversationId"))
        .or_else(|| raw.get("trajectory_id"))
        .or_else(|| raw.get("trajectoryId"))
        .and_then(|v| v.as_str())
        .and_then(|v| clean_short_text(v, 48))
}

fn is_auto_approval_mode(raw: &Value) -> bool {
    let mode = raw
        .get("permission_mode")
        .or_else(|| raw.get("permissionMode"))
        .or_else(|| raw.get("approval_policy"))
        .or_else(|| raw.get("approvalPolicy"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    matches!(
        mode.as_str(),
        "bypasspermissions"
            | "bypass_permissions"
            | "dontask"
            | "dont_ask"
            | "never"
            | "full-auto"
            | "full_auto"
            | "auto"
            | "on-failure"
    )
}

fn is_user_question_tool(tool_name: &str) -> bool {
    let lower = tool_name.trim().to_ascii_lowercase();
    lower.contains("ask_user")
        || lower.contains("askuser")
        || lower.contains("user_question")
        || lower.contains("request_user_input")
        || lower.contains("exit_plan_mode")
        || lower == "ask_question"
}

fn detect_hook_source(raw: &Value, source_hint: Option<&str>) -> String {
    if let Some(s) = source_hint.and_then(|v| clean_short_text(v, 28)) {
        return s;
    }
    if let Some(s) = raw
        .get("source")
        .and_then(|v| v.as_str())
        .and_then(|v| clean_short_text(v, 28))
    {
        return s;
    }
    let tp = raw
        .get("transcriptPath")
        .or_else(|| raw.get("transcript_path"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if tp.contains("doubao") {
        return "豆包工作版".to_string();
    }
    if tp.contains("workbuddy") || tp.contains("codebuddy") {
        return "WorkBuddy".to_string();
    }
    if tp.contains("deepseek") || tp.contains("/.dsh/") || tp.contains("\\.dsh\\") {
        return "DeepSeek".to_string();
    }
    if tp.contains("codex")
        || raw
            .get("type")
            .and_then(|v| v.as_str())
            .is_some_and(|t| {
                t.eq_ignore_ascii_case("agent-turn-complete")
                    || t.eq_ignore_ascii_case("approval-requested")
                    || t.eq_ignore_ascii_case("approval-required")
                    || t.eq_ignore_ascii_case("turn-aborted")
                    || t.eq_ignore_ascii_case("agent-turn-aborted")
            })
    {
        return "Codex".to_string();
    }
    if tp.contains("qwen") {
        return "千问".to_string();
    }
    if tp.contains("copilot") {
        return "Copilot".to_string();
    }
    if tp.contains("antigravity") || raw.get("hookEventName").is_some() {
        return "Antigravity".to_string();
    }
    if tp.contains("gemini") {
        return "Gemini".to_string();
    }
    if tp.contains("windsurf") || tp.contains("codeium") || raw.get("agent_action_name").is_some() {
        return "Windsurf".to_string();
    }
    if tp.contains("cursor") {
        return "Cursor".to_string();
    }
    if tp.contains("claude") || raw.get("hook_event_name").is_some() {
        return "Claude".to_string();
    }
    "AI".to_string()
}

/// Parses native hook JSON payloads from Antigravity, Claude Code, Tencent WorkBuddy/CodeBuddy,
/// OpenAI Codex CLI (`hooks.json` & `notify`), DeepSeek Harness (`dsh`), Cursor, or direct HTTP/CLI payloads.
pub fn parse_hook_payload(
    raw: &Value,
    source_hint: Option<&str>,
    event_hint: Option<&str>,
    text_hint: Option<&str>,
) -> Option<AgentCompanionEvent> {
    parse_hook_payload_with_session(raw, source_hint, None, event_hint, text_hint)
}

/// Clients whose KuroCat hook templates intentionally omit `PreToolUse` (fail-closed host guard),
/// so `PostToolUse` / `AfterTool` acts as their primary active-work signal instead of post-tool reasoning.
fn source_omits_pre_tool_use(source: &str) -> bool {
    let lower = source.trim().to_ascii_lowercase();
    lower.contains("cursor") || lower.contains("antigravity") || lower.contains("copilot")
}

pub fn parse_hook_payload_with_session(
    raw: &Value,
    source_hint: Option<&str>,
    session_hint: Option<&str>,
    event_hint: Option<&str>,
    text_hint: Option<&str>,
) -> Option<AgentCompanionEvent> {
    let mut ev =
        parse_hook_payload_inner(raw, source_hint, session_hint, event_hint, text_hint)?;
    attach_usage_from_raw(&mut ev, raw);
    Some(ev)
}

fn parse_hook_payload_inner(
    raw: &Value,
    source_hint: Option<&str>,
    session_hint: Option<&str>,
    event_hint: Option<&str>,
    text_hint: Option<&str>,
) -> Option<AgentCompanionEvent> {
    let ts = now_epoch_ms();
    let source = detect_hook_source(raw, source_hint);
    let session = extract_hook_session(raw, session_hint);
    let override_text = text_hint
        .or_else(|| raw.get("text").and_then(|v| v.as_str()))
        .or_else(|| raw.get("message").and_then(|v| v.as_str()))
        .and_then(|s| clean_short_text(s, 72));
    let explicit_sound = raw.get("sound").and_then(|v| v.as_bool());
    let explicit_auto_type = raw.get("autoType").and_then(|v| v.as_bool());
    let explicit_ttl = raw
        .get("ttlMs")
        .and_then(|v| v.as_u64())
        .map(|v| v.clamp(1_000, 300_000));

    // 1) Simplified / direct payload: explicit `action`, `status` (when NOT a lifecycle hook payload), or CLI `--event`
    let has_lifecycle_hook_key = raw.get("hookEventName").is_some()
        || raw.get("hook_event_name").is_some()
        || raw.get("agent_action_name").is_some();
    if let Some(act_raw) = raw.get("action").and_then(|v| v.as_str()) {
        if let Some(action) = normalize_action(act_raw) {
            return Some(AgentCompanionEvent {
                kind: "action".to_string(),
                status: None,
                action: Some(action.to_string()),
                source: Some(source),
                session,
                text: override_text,
                tool: None,
                auto_type: Some(false),
                sound: explicit_sound,
                ttl_ms: Some(explicit_ttl.unwrap_or(5_000)),
                ts,
                ..Default::default()
            });
        }
    }

    if let Some(st_raw) = event_hint.or_else(|| {
        if has_lifecycle_hook_key {
            None
        } else {
            raw.get("status").and_then(|v| v.as_str())
        }
    }) {
        if let Some(status) = normalize_status(st_raw) {
            let (default_text, default_auto_type, default_ttl, default_sound) = match status {
                "working" => (Some("写代码中…".to_string()), true, 180_000, false),
                "thinking" => (Some("思考中…".to_string()), false, 180_000, false),
                "waiting" => (Some("等你确认操作".to_string()), false, 180_000, true),
                "done" => (Some("任务完成！".to_string()), false, 6_500, true),
                "error" => (Some("任务出错了".to_string()), false, 8_500, true),
                _ => (None, false, 1_500, false),
            };
            return Some(AgentCompanionEvent {
                kind: "status".to_string(),
                status: Some(status.to_string()),
                action: None,
                source: Some(source),
                session,
                text: override_text.or(default_text),
                tool: raw
                    .get("tool")
                    .and_then(|v| v.as_str())
                    .and_then(|s| clean_short_text(s, 36)),
                auto_type: Some(explicit_auto_type.unwrap_or(default_auto_type)),
                sound: Some(explicit_sound.unwrap_or(default_sound)),
                ttl_ms: Some(explicit_ttl.unwrap_or(default_ttl)),
                ts,
                ..Default::default()
            });
        }
    }

    // 2) OpenAI Codex `notify` payload (`agent-turn-complete`, `approval-requested`, `turn-aborted`)
    if let Some(codex_type) = raw.get("type").and_then(|v| v.as_str()) {
        match codex_type.trim().to_ascii_lowercase().as_str() {
            "agent-turn-complete" => {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("done".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("任务完成！".to_string())),
                    tool: None,
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(6_500)),
                    ts,
                    ..Default::default()
                });
            }
            "approval-requested" | "approval-required" => {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("waiting".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("等你确认操作".to_string())),
                    tool: None,
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                    ts,
                    ..Default::default()
                });
            }
            "turn-aborted" | "agent-turn-aborted" | "interrupt" => {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("idle".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: None,
                    tool: None,
                    auto_type: Some(false),
                    sound: Some(false),
                    ttl_ms: Some(1_000),
                    ts,
                    ..Default::default()
                });
            }
            _ => {}
        }
    }

    // 3) Native Lifecycle Hooks:
    //    - Antigravity: `hookEventName`, `toolCall.name`, `error`, `terminationReason`
    //    - Claude Code / WorkBuddy / Codex `hooks.json` / Cursor: `hook_event_name`, `tool_name`
    //    - Windsurf Cascade Hooks: `agent_action_name` (`pre_user_prompt`, `pre_write_code`, `post_cascade_response`, ...)
    //    - DeepSeek Harness (`dsh` / `dsh-hooks`): `event` or `type` (`turn/start`, `tool/call`, `approval/asked`, `turn/end`)
    let hook_event = raw
        .get("hookEventName")
        .or_else(|| raw.get("hook_event_name"))
        .or_else(|| raw.get("agent_action_name"))
        .or_else(|| raw.get("event"))
        .or_else(|| raw.get("type"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if hook_event.is_empty() {
        // Text-only bubble fallback
        if let Some(txt) = override_text {
            return Some(AgentCompanionEvent {
                kind: "bubble".to_string(),
                status: None,
                action: None,
                source: Some(source),
                session,
                text: Some(txt),
                tool: None,
                auto_type: Some(false),
                sound: Some(explicit_sound.unwrap_or(false)),
                ttl_ms: Some(explicit_ttl.unwrap_or(5_000)),
                ts,
                ..Default::default()
            });
        }
        return None;
    }

    let tool_name = raw
        .get("toolCall")
        .and_then(|tc| tc.get("name"))
        .or_else(|| raw.get("tool_name"))
        .or_else(|| raw.get("toolName"))
        .or_else(|| raw.get("tool"))
        .or_else(|| {
            raw.get("tool_info")
                .and_then(|ti| ti.get("mcp_tool_name").or_else(|| ti.get("tool_name")))
        })
        .or_else(|| raw.get("data").and_then(|d| d.get("name").or_else(|| d.get("toolName"))))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let err_str = raw
        .get("error")
        .and_then(|v| v.as_str())
        .or_else(|| {
            raw.get("data")
                .and_then(|d| d.get("error"))
                .and_then(|e| e.as_str().or_else(|| e.get("message").and_then(|m| m.as_str())))
        })
        .unwrap_or("")
        .trim();
    let term_reason = raw
        .get("terminationReason")
        .or_else(|| raw.get("termination_reason"))
        .or_else(|| raw.get("reason"))
        .or_else(|| raw.get("status"))
        .or_else(|| raw.get("data").and_then(|d| d.get("reason")).and_then(|r| r.get("kind").or(Some(r))))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();

    let ev_lower = hook_event.trim().to_ascii_lowercase();
    match ev_lower.as_str() {
        "sessionstart" | "session_start" => Some(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("idle".to_string()),
            action: None,
            source: Some(source),
            session,
            text: override_text.or_else(|| Some("已连接，待命中".to_string())),
            tool: None,
            auto_type: Some(false),
            sound: Some(false),
            ttl_ms: Some(explicit_ttl.unwrap_or(3_200)),
            ts,
            ..Default::default()
        }),
        "sessionend" | "session_end" | "interrupt" | "turn_aborted" | "turnaborted" => {
            Some(AgentCompanionEvent {
                kind: "status".to_string(),
                status: Some("idle".to_string()),
                action: None,
                source: Some(source),
                session,
                text: None,
                tool: None,
                auto_type: Some(false),
                sound: Some(false),
                ttl_ms: Some(1_000),
                ts,
                ..Default::default()
            })
        }
        "turn/start" | "step/start" => Some(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("thinking".to_string()),
            action: None,
            source: Some(source),
            session,
            text: override_text.or_else(|| Some("思考分析中…".to_string())),
            tool: None,
            auto_type: Some(explicit_auto_type.unwrap_or(false)),
            sound: Some(false),
            ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
            ts,
            ..Default::default()
        }),
        "preinvocation"
        | "userpromptsubmit"
        | "userpromptsubmitted"
        | "beforesubmitprompt"
        | "pre_user_prompt"
        | "beforeagent" => Some(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("thinking".to_string()),
            action: None,
            source: Some(source),
            session,
            text: override_text.or_else(|| Some("思考中…".to_string())),
            tool: None,
            auto_type: Some(explicit_auto_type.unwrap_or(false)),
            sound: Some(false),
            ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
            ts,
            ..Default::default()
        }),
        "pre_write_code" | "post_write_code" => Some(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("working".to_string()),
            action: None,
            source: Some(source),
            session,
            text: override_text.or_else(|| Some("写代码中…".to_string())),
            tool: Some("write_code".to_string()),
            auto_type: Some(explicit_auto_type.unwrap_or(true)),
            sound: Some(false),
            ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
            ts,
            ..Default::default()
        }),
        "pre_run_command" | "post_run_command" => Some(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("working".to_string()),
            action: None,
            source: Some(source),
            session,
            text: override_text.or_else(|| Some("运行命令中…".to_string())),
            tool: Some("run_command".to_string()),
            auto_type: Some(explicit_auto_type.unwrap_or(true)),
            sound: Some(false),
            ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
            ts,
            ..Default::default()
        }),
        "pre_read_code" | "post_read_code" => Some(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("working".to_string()),
            action: None,
            source: Some(source),
            session,
            text: override_text.or_else(|| Some("阅读代码中…".to_string())),
            tool: Some("read_code".to_string()),
            auto_type: Some(explicit_auto_type.unwrap_or(true)),
            sound: Some(false),
            ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
            ts,
            ..Default::default()
        }),
        "posttooluse" | "aftertool" => {
            if !err_str.is_empty() {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("error".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("工具执行出错".to_string())),
                    tool: clean_short_text(tool_name, 36),
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(8_000)),
                    ts,
                    ..Default::default()
                });
            }
            if !source_omits_pre_tool_use(&source) {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("thinking".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("整理结果中…".to_string())),
                    tool: clean_short_text(tool_name, 36),
                    auto_type: Some(explicit_auto_type.unwrap_or(false)),
                    sound: Some(false),
                    ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                    ts,
                    ..Default::default()
                });
            }
            if is_user_question_tool(tool_name) {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("waiting".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("等你确认操作".to_string())),
                    tool: clean_short_text(tool_name, 36),
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                    ts,
                    ..Default::default()
                });
            }
            let (label, auto_type) = label_for_tool(tool_name);
            Some(AgentCompanionEvent {
                kind: "status".to_string(),
                status: Some("working".to_string()),
                action: None,
                source: Some(source),
                session,
                text: override_text.or_else(|| Some(label.to_string())),
                tool: clean_short_text(tool_name, 36),
                auto_type: Some(explicit_auto_type.unwrap_or(auto_type)),
                sound: Some(false),
                ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                ts,
                ..Default::default()
            })
        }
        "pretooluse" | "postinvocation" | "beforeshellexecution" | "afterfileedit"
        | "subagentstart" | "tool/call" | "pre_mcp_tool_use" | "post_mcp_tool_use"
        | "beforetool" => {
            if !err_str.is_empty() {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("error".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("工具执行出错".to_string())),
                    tool: clean_short_text(tool_name, 36),
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(8_000)),
                    ts,
                    ..Default::default()
                });
            }
            if is_user_question_tool(tool_name) {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("waiting".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("等你确认操作".to_string())),
                    tool: clean_short_text(tool_name, 36),
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                    ts,
                    ..Default::default()
                });
            }
            let (label, auto_type) = label_for_tool(tool_name);
            Some(AgentCompanionEvent {
                kind: "status".to_string(),
                status: Some("working".to_string()),
                action: None,
                source: Some(source),
                session,
                text: override_text.or_else(|| Some(label.to_string())),
                tool: clean_short_text(tool_name, 36),
                auto_type: Some(explicit_auto_type.unwrap_or(auto_type)),
                sound: Some(false),
                ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                ts,
                ..Default::default()
            })
        }
        "tool/result" => {
            if !err_str.is_empty() {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("error".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("工具执行出错".to_string())),
                    tool: clean_short_text(tool_name, 36),
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(8_000)),
                    ts,
                    ..Default::default()
                });
            }
            Some(AgentCompanionEvent {
                kind: "status".to_string(),
                status: Some("thinking".to_string()),
                action: None,
                source: Some(source),
                session,
                text: override_text.or_else(|| Some("整理结果中…".to_string())),
                tool: clean_short_text(tool_name, 36),
                auto_type: Some(explicit_auto_type.unwrap_or(false)),
                sound: Some(false),
                ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                ts,
                ..Default::default()
            })
        }
        "posttoolusefailure" | "erroroccurred" => Some(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("error".to_string()),
            action: None,
            source: Some(source),
            session,
            text: override_text.or_else(|| Some("工具执行失败".to_string())),
            tool: clean_short_text(tool_name, 36),
            auto_type: Some(false),
            sound: Some(explicit_sound.unwrap_or(true)),
            ttl_ms: Some(explicit_ttl.unwrap_or(8_500)),
            ts,
            ..Default::default()
        }),
        "permissionrequest" | "approval/asked" | "approval/request" => {
            // Suppress false waiting alerts when the client is running in auto-approval / bypass mode (#128)
            if is_auto_approval_mode(raw) {
                return None;
            }
            Some(AgentCompanionEvent {
                kind: "status".to_string(),
                status: Some("waiting".to_string()),
                action: None,
                source: Some(source),
                session,
                text: override_text.or_else(|| Some("等你确认操作".to_string())),
                tool: clean_short_text(tool_name, 36),
                auto_type: Some(false),
                sound: Some(explicit_sound.unwrap_or(true)),
                ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                ts,
                ..Default::default()
            })
        }
        "notification" => {
            // Distinguish real approval/elicitation prompts from idle or generic informational notifications (#128)
            let ntype = raw
                .get("notification_type")
                .or_else(|| raw.get("notificationType"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_ascii_lowercase();
            if matches!(
                ntype.as_str(),
                "permission_prompt" | "elicitation_dialog" | "approval" | "approval_prompt"
            ) {
                if is_auto_approval_mode(raw) {
                    return None;
                }
                Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("waiting".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("等你确认操作".to_string())),
                    tool: clean_short_text(tool_name, 36),
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                    ts,
                    ..Default::default()
                })
            } else if ntype == "idle_prompt" {
                Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("idle".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: None,
                    tool: None,
                    auto_type: Some(false),
                    sound: Some(false),
                    ttl_ms: Some(1_000),
                    ts,
                    ..Default::default()
                })
            } else {
                override_text.map(|txt| AgentCompanionEvent {
                    kind: "bubble".to_string(),
                    status: None,
                    action: None,
                    source: Some(source),
                    session,
                    text: Some(txt),
                    tool: None,
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(false)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(5_000)),
                    ts,
                    ..Default::default()
                })
            }
        }
        "stop"
        | "agentstop"
        | "subagentstop"
        | "afteragent"
        | "taskcompleted"
        | "turn_complete"
        | "turn/end"
        | "post_cascade_response" => {
            if term_reason.eq_ignore_ascii_case("USER_CANCELED")
                || term_reason.eq_ignore_ascii_case("aborted")
                || term_reason.eq_ignore_ascii_case("canceled")
                || term_reason.eq_ignore_ascii_case("cancelled")
            {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("idle".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: None,
                    tool: None,
                    auto_type: Some(false),
                    sound: Some(false),
                    ttl_ms: Some(1_000),
                    ts,
                    ..Default::default()
                });
            }
            if term_reason.eq_ignore_ascii_case("blocked") {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("waiting".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("等你确认操作".to_string())),
                    tool: None,
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(180_000)),
                    ts,
                    ..Default::default()
                });
            }
            if term_reason.eq_ignore_ascii_case("ERROR")
                || term_reason.eq_ignore_ascii_case("failed")
                || term_reason.eq_ignore_ascii_case("max-tokens")
                || !err_str.is_empty()
            {
                return Some(AgentCompanionEvent {
                    kind: "status".to_string(),
                    status: Some("error".to_string()),
                    action: None,
                    source: Some(source),
                    session,
                    text: override_text.or_else(|| Some("任务出错了".to_string())),
                    tool: None,
                    auto_type: Some(false),
                    sound: Some(explicit_sound.unwrap_or(true)),
                    ttl_ms: Some(explicit_ttl.unwrap_or(9_000)),
                    ts,
                    ..Default::default()
                });
            }
            Some(AgentCompanionEvent {
                kind: "status".to_string(),
                status: Some("done".to_string()),
                action: None,
                source: Some(source),
                session,
                text: override_text.or_else(|| Some("任务完成！".to_string())),
                tool: None,
                auto_type: Some(false),
                sound: Some(explicit_sound.unwrap_or(true)),
                ttl_ms: Some(explicit_ttl.unwrap_or(6_500)),
                ts,
                ..Default::default()
            })
        }
        _ => None,
    }
}

/// Materializes (or refreshes when port/version changes) a zero-dependency native Cordis plugin
/// (`dsh-kurocat`) inside KuroCat's app data directory so DeepSeek Harness (`dsh`) can track every
/// `session/event` (thinking, tool calls, live todo tasks & step progress, approvals, turn ends)
/// automatically in real time — identical to `dsh-pet` / `dsh-dafeiyu`, with zero token cost.
pub fn ensure_dsh_bridge_plugin(port: u16) -> Option<std::path::PathBuf> {
    let actual_port = if port == 0 { 27420 } else { port };
    let plugin_dir = crate::config::app_data_dir().join("dsh-plugin");
    std::fs::create_dir_all(&plugin_dir).ok()?;

    let package_json = serde_json::to_string_pretty(&json!({
        "name": "dsh-kurocat",
        "version": SERVER_VERSION,
        "type": "module",
        "description": "KuroCat real-time desktop pet companion bridge for DeepSeek Harness (dsh)",
        "main": "index.js",
        "exports": {
            ".": "./index.js",
            "./package.json": "./package.json"
        },
        "files": ["index.js", "cordis.patch.yml"],
        "dsh": {
            "bundle": {
                "patch": "./cordis.patch.yml"
            }
        }
    }))
    .ok()?;

    let cordis_patch_yml = "# KuroCat native DeepSeek Harness companion bridge\n- insert:\n    - id: dsh-kurocat\n      name: 'dsh-kurocat'\n";

    let index_js = format!(
        r#"// Auto-generated by KuroCat v{ver} — native zero-dependency Cordis plugin for DeepSeek Harness (dsh).
// Subscribes directly to DSH `session/event` & `session/disposed` so KuroCat mirrors every thinking
// step, tool call, live todo task/progress, approval wait, and completion in real time (zero tokens).
import http from 'node:http';

export const name = 'dsh-kurocat';
export const inject = [];

const DEFAULT_PORT = {port};
const HEARTBEAT_MS = 25000;

function resolvePort(config) {{
  const raw = Number(config?.port ?? process.env.KUROCAT_PORT ?? DEFAULT_PORT);
  return Number.isInteger(raw) && raw >= 1024 && raw <= 65535 ? raw : DEFAULT_PORT;
}}

function postEvent(port, payload) {{
  try {{
    const body = Buffer.from(JSON.stringify(payload), 'utf8');
    const req = http.request({{
      hostname: '127.0.0.1',
      port,
      path: '/hook',
      method: 'POST',
      timeout: 350,
      headers: {{
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        Connection: 'close',
      }},
    }}, (res) => {{
      res.resume();
    }});
    req.on('error', () => {{}});
    req.on('timeout', () => req.destroy());
    req.end(body);
  }} catch {{
    // Never disturb DSH if KuroCat is closed or restarting
  }}
}}

function cleanShort(value, maxLen) {{
  const s = String(value ?? '').replace(/\s+/gu, ' ').trim();
  if (!s) return '';
  return s.length <= maxLen ? s : `${{s.slice(0, Math.max(1, maxLen - 1))}}…`;
}}

function cleanProjectName(value) {{
  const s = String(value ?? '').trim();
  if (!s) return undefined;
  const parts = s.split(/[\\/]/u).filter(Boolean);
  const candidate = parts.length > 1 ? parts.at(-1) : s;
  return cleanShort(candidate, 20) || undefined;
}}

function projectNameOf(session, event) {{
  const candidates = [
    event?.data?.projectName,
    session?.cwd,
    session?.context?.cwd,
    session?.header?.cwd,
    event?.data?.cwd,
    session?.title,
    session?.name,
    session?.header?.title,
    session?.header?.name,
  ];
  for (const c of candidates) {{
    const name = cleanProjectName(c);
    if (name) return name;
  }}
  return undefined;
}}

function sessionIdOf(session) {{
  return String(session?.header?.id ?? session?.id ?? 'default');
}}

function isSubagent(session) {{
  return session?.header?.origin === 'subagent'
    || Number(session?.header?.delegationDepth ?? 0) > 0;
}}

function isUserQuestionTool(toolName) {{
  const lower = String(toolName ?? '').toLowerCase();
  return lower.includes('ask_user')
    || lower.includes('askuser')
    || lower.includes('user_question')
    || lower.includes('request_user_input')
    || lower.includes('exit_plan_mode')
    || lower === 'ask_question';
}}

function describeTool(toolName) {{
  const lower = String(toolName ?? '').toLowerCase();
  if (!lower) return '处理任务中…';
  if (/edit|write|patch|replace|notebook|apply/.test(lower)) return '写代码中…';
  if (/bash|shell|pwsh|powershell|exec|terminal|command|run/.test(lower)) return '运行命令中…';
  if (/browser|web|fetch|http/.test(lower)) return '查阅资料中…';
  if (/read|grep|glob|search|find|list|view|inspect/.test(lower)) return '阅读代码中…';
  if (/subagent|agent|delegate|task/.test(lower)) return '协作处理中…';
  return `调用 ${{cleanShort(toolName, 18)}}…`;
}}

function toolCallIdOf(event, fallback) {{
  return String(event?.data?.id ?? event?.data?.callId ?? event?.data?.toolCallId ?? fallback ?? '');
}}

function extractTodoState(todos) {{
  if (!Array.isArray(todos) || todos.length === 0) return null;
  const completed = todos.filter((t) => ['completed', 'complete', 'done'].includes(t?.status)).length;
  const current = todos.find((t) => t?.status === 'in_progress')
    ?? todos.find((t) => t?.status === 'pending');
  return {{
    completed,
    total: todos.length,
    task: current?.content ? cleanShort(current.content, 36) : undefined,
  }};
}}

function composeTaskText(rec, fallback) {{
  const parts = [];
  if (rec.progress?.total) {{
    parts.push(`${{rec.progress.completed}}/${{rec.progress.total}}`);
  }}
  if (rec.task) {{
    parts.push(rec.task);
  }} else if (fallback) {{
    parts.push(fallback);
  }}
  return cleanShort(parts.join(' · ') || fallback || '处理任务中…', 68);
}}

function readNonNegNumber(v) {{
  if (typeof v === 'number' && Number.isFinite(v) && v >= 0) return v;
  if (v && typeof v === 'object' && typeof v.total === 'number' && Number.isFinite(v.total) && v.total >= 0) {{
    return v.total;
  }}
  return undefined;
}}

function extractUsageSnapshot(event) {{
  const containers = [
    event?.data?.usage,
    event?.data?.metrics,
    event?.data,
    event?.usage,
    event,
  ];
  let cost;
  let costIsUsd = false;
  let currency;
  let inputTokens;
  let outputTokens;
  let cacheReadTokens;
  let cacheWriteTokens;

  for (const obj of containers) {{
    if (!obj || typeof obj !== 'object') continue;
    if (cost === undefined) {{
      for (const k of ['cost', 'totalCost', 'total_cost']) {{
        const n = readNonNegNumber(obj[k]);
        if (n !== undefined) {{
          cost = n;
          if (!currency && obj[k] && typeof obj[k] === 'object' && typeof obj[k].currency === 'string' && obj[k].currency.trim()) {{
            currency = obj[k].currency.trim();
          }}
          break;
        }}
      }}
    }}
    if (cost === undefined) {{
      for (const k of ['total_cost_usd', 'totalCostUsd', 'cost_usd', 'costUsd']) {{
        const n = readNonNegNumber(obj[k]);
        if (n !== undefined) {{
          cost = n;
          costIsUsd = true;
          break;
        }}
      }}
    }}
    if (!currency) {{
      for (const k of ['currency', 'costCurrency', 'cost_currency']) {{
        if (typeof obj[k] === 'string' && obj[k].trim()) {{
          currency = obj[k].trim();
          break;
        }}
      }}
    }}
    if (inputTokens === undefined) {{
      for (const k of ['inputTokens', 'input_tokens', 'promptTokens', 'prompt_tokens']) {{
        const n = readNonNegNumber(obj[k]);
        if (n !== undefined) {{ inputTokens = Math.round(n); break; }}
      }}
    }}
    if (outputTokens === undefined) {{
      for (const k of ['outputTokens', 'output_tokens', 'completionTokens', 'completion_tokens']) {{
        const n = readNonNegNumber(obj[k]);
        if (n !== undefined) {{ outputTokens = Math.round(n); break; }}
      }}
    }}
    if (cacheReadTokens === undefined) {{
      for (const k of ['cacheReadTokens', 'cache_read_tokens', 'cache_read_input_tokens', 'cacheReadInputTokens', 'cachedInputTokens', 'cached_input_tokens', 'prompt_cache_hit_tokens']) {{
        const n = readNonNegNumber(obj[k]);
        if (n !== undefined) {{ cacheReadTokens = Math.round(n); break; }}
      }}
    }}
    if (cacheWriteTokens === undefined) {{
      for (const k of ['cacheWriteTokens', 'cache_write_tokens', 'cache_creation_input_tokens', 'cacheCreationInputTokens']) {{
        const n = readNonNegNumber(obj[k]);
        if (n !== undefined) {{ cacheWriteTokens = Math.round(n); break; }}
      }}
    }}
  }}

  if (!currency && costIsUsd && cost !== undefined) {{
    currency = 'USD';
  }}
  if (
    cost === undefined &&
    inputTokens === undefined &&
    outputTokens === undefined &&
    cacheReadTokens === undefined &&
    cacheWriteTokens === undefined
  ) {{
    return null;
  }}
  return {{ cost, currency, inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }};
}}

function accumulateStepUsage(rec, snap) {{
  if (!snap) return;
  if (!rec.turnUsage) {{
    rec.turnUsage = {{
      cost: undefined,
      currency: undefined,
      inputTokens: undefined,
      outputTokens: undefined,
      cacheReadTokens: undefined,
      cacheWriteTokens: undefined,
    }};
  }}
  if (snap.cost !== undefined) {{
    rec.turnUsage.cost = (rec.turnUsage.cost ?? 0) + snap.cost;
  }}
  if (snap.currency) {{
    rec.turnUsage.currency = snap.currency;
  }}
  if (snap.inputTokens !== undefined) {{
    rec.turnUsage.inputTokens = (rec.turnUsage.inputTokens ?? 0) + snap.inputTokens;
  }}
  if (snap.outputTokens !== undefined) {{
    rec.turnUsage.outputTokens = (rec.turnUsage.outputTokens ?? 0) + snap.outputTokens;
  }}
  if (snap.cacheReadTokens !== undefined) {{
    rec.turnUsage.cacheReadTokens = (rec.turnUsage.cacheReadTokens ?? 0) + snap.cacheReadTokens;
  }}
  if (snap.cacheWriteTokens !== undefined) {{
    rec.turnUsage.cacheWriteTokens = (rec.turnUsage.cacheWriteTokens ?? 0) + snap.cacheWriteTokens;
  }}
}}

function resolveTurnUsage(endSnap, acc) {{
  if (!endSnap && !acc) return undefined;
  const hasEndTokens = Boolean(
    endSnap && (
      endSnap.inputTokens !== undefined ||
      endSnap.outputTokens !== undefined ||
      endSnap.cacheReadTokens !== undefined ||
      endSnap.cacheWriteTokens !== undefined
    )
  );
  const tokenSrc = hasEndTokens ? endSnap : acc;
  const cost = endSnap?.cost !== undefined ? endSnap.cost : acc?.cost;
  const currency = endSnap?.currency ?? acc?.currency;
  const out = {{}};
  if (cost !== undefined) out.cost = cost;
  if (currency) out.currency = currency;
  if (tokenSrc?.inputTokens !== undefined) out.inputTokens = tokenSrc.inputTokens;
  if (tokenSrc?.outputTokens !== undefined) out.outputTokens = tokenSrc.outputTokens;
  if (tokenSrc?.cacheReadTokens !== undefined) out.cacheReadTokens = tokenSrc.cacheReadTokens;
  if (tokenSrc?.cacheWriteTokens !== undefined) out.cacheWriteTokens = tokenSrc.cacheWriteTokens;
  return Object.keys(out).length > 0 ? out : undefined;
}}

function resolveRootCtx(ctx) {{
  if (!ctx || typeof ctx !== 'object') return ctx;
  try {{
    const modern = ctx[Symbol.for('cordis.root')];
    if (modern && typeof modern === 'object') return modern;
  }} catch {{}}
  try {{
    const legacy = ctx.root;
    if (legacy && typeof legacy === 'object') return legacy;
  }} catch {{}}
  return ctx;
}}

export function apply(ctx, config = {{}}) {{
  const port = resolvePort(config);
  const includeSubagents = config?.includeSubagents === true;
  const eventCtx = resolveRootCtx(ctx);
  const sessions = new Map();
  let sawSessionEvent = false;
  let fallbackRunning = 0;

  const getRecord = (session, event) => {{
    const id = sessionIdOf(session);
    let rec = sessions.get(id);
    if (!rec) {{
      rec = {{
        id,
        key: `dsh:${{id}}`,
        project: undefined,
        turnActive: false,
        openTools: new Map(),
        waitingCallId: undefined,
        waitingApprovalId: undefined,
        task: undefined,
        progress: undefined,
        turnUsage: null,
        stepSawUsage: false,
        lastStatus: 'idle',
        lastText: '',
        lastPayload: null,
        lastSentAt: 0,
      }};
      sessions.set(id, rec);
    }}
    const proj = projectNameOf(session, event);
    if (proj) rec.project = proj;
    return rec;
  }};

  const emitFor = (rec, status, text, opts = {{}}) => {{
    const source = rec.project ? `DeepSeek · ${{rec.project}}` : 'DeepSeek';
    const usage = opts.usage;
    const payload = {{
      session: rec.key,
      source,
      status,
      text: text || undefined,
      tool: opts.tool || undefined,
      autoType: opts.autoType,
      sound: opts.sound,
      ttlMs: opts.ttlMs ?? (status === 'done' ? 6500 : status === 'error' ? 8500 : 180000),
      ts: Date.now(),
      ...(usage ? {{
        cost: usage.cost,
        currency: usage.currency,
        inputTokens: usage.inputTokens,
        outputTokens: usage.outputTokens,
        cacheReadTokens: usage.cacheReadTokens,
        cacheWriteTokens: usage.cacheWriteTokens,
      }} : {{}}),
    }};
    rec.lastStatus = status;
    rec.lastText = text || '';
    rec.lastPayload = (status === 'working' || status === 'thinking' || status === 'waiting') ? payload : null;
    rec.lastSentAt = Date.now();
    postEvent(port, payload);
  }};

  const handleSessionEvent = (session, event) => {{
    if (!event || typeof event.type !== 'string') return;
    sawSessionEvent = true;
    if (!includeSubagents && isSubagent(session)) return;
    const rec = getRecord(session, event);

    switch (event.type) {{
      case 'turn/start': {{
        rec.turnActive = true;
        rec.openTools.clear();
        rec.waitingCallId = undefined;
        rec.waitingApprovalId = undefined;
        rec.task = undefined;
        rec.progress = undefined;
        rec.turnUsage = null;
        rec.stepSawUsage = false;
        emitFor(rec, 'thinking', '思考准备中…', {{ autoType: false, sound: false }});
        break;
      }}
      case 'step/start':
      case 'assistant/chunk':
      case 'assistant/message': {{
        if (event.type === 'step/start') {{
          rec.stepSawUsage = false;
        }} else if (event.type === 'assistant/message') {{
          const snap = extractUsageSnapshot(event);
          if (snap && !rec.stepSawUsage) {{
            accumulateStepUsage(rec, snap);
            rec.stepSawUsage = true;
          }}
        }}
        if (!rec.turnActive || rec.openTools.size > 0 || rec.waitingApprovalId) return;
        const text = composeTaskText(rec, '思考分析中…');
        if (rec.lastStatus === 'thinking' && rec.lastText === text && Date.now() - rec.lastSentAt < HEARTBEAT_MS) {{
          return;
        }}
        emitFor(rec, 'thinking', text, {{ autoType: false, sound: false }});
        break;
      }}
      case 'step/end': {{
        const snap = extractUsageSnapshot(event);
        if (snap && !rec.stepSawUsage) {{
          accumulateStepUsage(rec, snap);
        }}
        rec.stepSawUsage = false;
        break;
      }}
      case 'usage':
      case 'step/usage': {{
        const snap = extractUsageSnapshot(event);
        if (snap) {{
          accumulateStepUsage(rec, snap);
          rec.stepSawUsage = true;
        }}
        break;
      }}
      case 'turn/usage': {{
        const snap = extractUsageSnapshot(event);
        if (snap) {{
          rec.turnUsage = snap;
        }}
        break;
      }}
      case 'tool/call': {{
        rec.turnActive = true;
        const callId = toolCallIdOf(event, `seq-${{event.seq ?? Date.now()}}`);
        const toolName = String(event.data?.name ?? event.data?.message?.name ?? 'tool');
        rec.openTools.set(callId, toolName);
        if (isUserQuestionTool(toolName)) {{
          rec.waitingCallId = callId;
          emitFor(rec, 'waiting', '等你确认操作', {{ tool: toolName, autoType: false, sound: true }});
        }} else {{
          const action = describeTool(toolName);
          const text = rec.task ? composeTaskText(rec, action) : action;
          emitFor(rec, 'working', text, {{ tool: toolName, autoType: true, sound: false }});
        }}
        break;
      }}
      case 'tool/result': {{
        const callId = toolCallIdOf(event);
        if (callId) rec.openTools.delete(callId);
        if (callId && callId === rec.waitingCallId) rec.waitingCallId = undefined;
        if (event.data?.error) {{
          emitFor(rec, 'error', '工具执行出错', {{ autoType: false, sound: true, ttlMs: 4500 }});
          return;
        }}
        if (rec.openTools.size > 0) {{
          const nextTool = rec.openTools.values().next().value;
          const action = describeTool(nextTool);
          const text = rec.task ? composeTaskText(rec, action) : action;
          emitFor(rec, 'working', text, {{ tool: nextTool, autoType: true, sound: false }});
        }} else if (rec.turnActive) {{
          emitFor(rec, 'thinking', composeTaskText(rec, '整理结果中…'), {{ autoType: false, sound: false }});
        }}
        break;
      }}
      case 'todo/write': {{
        const info = extractTodoState(event.data?.todos);
        if (!info) return;
        rec.progress = {{ completed: info.completed, total: info.total }};
        if (info.task) rec.task = info.task;
        if (!rec.turnActive) return;
        if (rec.openTools.size > 0) {{
          const activeTool = rec.openTools.values().next().value;
          emitFor(rec, 'working', composeTaskText(rec, describeTool(activeTool)), {{
            tool: activeTool,
            autoType: true,
            sound: false,
          }});
        }} else {{
          emitFor(rec, 'thinking', composeTaskText(rec, '执行任务中…'), {{ autoType: false, sound: false }});
        }}
        break;
      }}
      case 'approval/asked': {{
        const id = String(event.data?.id ?? '');
        const fresh = !(id && rec.waitingApprovalId === id && rec.lastStatus === 'waiting');
        rec.waitingApprovalId = id || 'pending';
        emitFor(rec, 'waiting', '等你确认审批', {{
          tool: event.data?.toolName,
          autoType: false,
          sound: fresh,
        }});
        break;
      }}
      case 'approval/decided': {{
        rec.waitingApprovalId = undefined;
        if (!rec.turnActive) return;
        if (rec.openTools.size > 0) {{
          const activeTool = rec.openTools.values().next().value;
          emitFor(rec, 'working', composeTaskText(rec, describeTool(activeTool)), {{
            tool: activeTool,
            autoType: true,
            sound: false,
          }});
        }} else {{
          emitFor(rec, 'thinking', composeTaskText(rec, '继续处理中…'), {{ autoType: false, sound: false }});
        }}
        break;
      }}
      case 'turn/end': {{
        rec.turnActive = false;
        rec.openTools.clear();
        rec.waitingCallId = undefined;
        rec.waitingApprovalId = undefined;
        const usage = resolveTurnUsage(extractUsageSnapshot(event), rec.turnUsage);
        rec.turnUsage = null;
        rec.stepSawUsage = false;
        const kind = String(event.data?.reason?.kind ?? 'completed');
        if (kind === 'blocked') {{
          emitFor(rec, 'waiting', '等待你确认操作', {{ autoType: false, sound: true }});
        }} else if (kind === 'aborted') {{
          emitFor(rec, 'idle', '', {{ autoType: false, sound: false, ttlMs: 1000 }});
        }} else if (kind === 'completed') {{
          emitFor(rec, 'done', '任务完成！', {{ autoType: false, sound: true, ttlMs: 6500, usage }});
        }} else {{
          emitFor(rec, 'error', kind === 'max-tokens' ? '达到上下文上限' : '任务出错了', {{
            autoType: false,
            sound: true,
            ttlMs: 8500,
            usage,
          }});
        }}
        break;
      }}
      default:
        break;
    }}
  }};

  const offEvent = eventCtx.on('session/event', (session, event) => {{
    try {{ handleSessionEvent(session, event); }} catch {{}}
  }}, {{ global: true }});

  const offDisposed = eventCtx.on('session/disposed', (session) => {{
    try {{
      const id = sessionIdOf(session);
      const rec = sessions.get(id);
      if (rec) {{
        sessions.delete(id);
        emitFor(rec, 'idle', '', {{ autoType: false, sound: false, ttlMs: 1000 }});
      }}
    }} catch {{}}
  }}, {{ global: true }});

  // Fallback for legacy DSH builds that emit `agent/status` instead of `session/event`
  const offLegacyStatus = eventCtx.on('agent/status', (payload) => {{
    if (sawSessionEvent) return;
    try {{
      const st = payload?.status;
      if (st === 'running') {{
        fallbackRunning += 1;
        postEvent(port, {{ session: 'dsh:legacy', source: 'DeepSeek', status: 'working', text: '处理任务中…', autoType: true, sound: false, ttlMs: 180000, ts: Date.now() }});
      }} else if (st === 'idle') {{
        const was = fallbackRunning > 0;
        fallbackRunning = Math.max(0, fallbackRunning - 1);
        if (was && fallbackRunning === 0) {{
          postEvent(port, {{ session: 'dsh:legacy', source: 'DeepSeek', status: 'done', text: '任务完成！', autoType: false, sound: true, ttlMs: 6500, ts: Date.now() }});
        }}
      }}
    }} catch {{}}
  }}, {{ global: true }});

  // Keepalive heartbeat so long deep-reasoning or slow commands never drop off KuroCat mid-turn
  const heartbeat = setInterval(() => {{
    const now = Date.now();
    for (const rec of sessions.values()) {{
      if (rec.turnActive && rec.lastPayload && now - rec.lastSentAt >= HEARTBEAT_MS - 1000) {{
        rec.lastSentAt = now;
        postEvent(port, {{ ...rec.lastPayload, sound: false, ts: now }});
      }}
    }}
  }}, HEARTBEAT_MS);
  heartbeat.unref?.();

  ctx.on('dispose', () => {{
    clearInterval(heartbeat);
    offEvent?.();
    offDisposed?.();
    offLegacyStatus?.();
    for (const rec of sessions.values()) {{
      if (rec.turnActive) {{
        emitFor(rec, 'idle', '', {{ autoType: false, sound: false, ttlMs: 1000 }});
      }}
    }}
    sessions.clear();
  }});
}}
"#,
        ver = SERVER_VERSION,
        port = actual_port,
    );

    let write_if_changed = |path: std::path::PathBuf, content: &str| -> std::io::Result<()> {
        if let Ok(existing) = std::fs::read_to_string(&path) {
            if existing == content {
                return Ok(());
            }
        }
        std::fs::write(path, content.as_bytes())
    };

    write_if_changed(plugin_dir.join("package.json"), &package_json).ok()?;
    write_if_changed(plugin_dir.join("cordis.patch.yml"), cordis_patch_yml).ok()?;
    write_if_changed(plugin_dir.join("index.js"), &index_js).ok()?;

    // Also build a zero-dependency npm-format `.tgz` package so DSH Official Desktop App users
    // can install via "Plugins -> Add Plugin" by pasting the `.tgz` path with zero CLI/Node setup!
    let tgz_bytes = build_ustar_gzip_tgz(&[
        ("package/package.json", package_json.as_bytes()),
        ("package/cordis.patch.yml", cordis_patch_yml.as_bytes()),
        ("package/index.js", index_js.as_bytes()),
    ]);
    let tgz_path = plugin_dir.join("dsh-kurocat.tgz");
    let tgz_same = std::fs::read(&tgz_path).map(|b| b == tgz_bytes).unwrap_or(false);
    if !tgz_same {
        let _ = std::fs::write(&tgz_path, &tgz_bytes);
    }
    Some(plugin_dir)
}

/// Materializes a zero-dependency native OpenCode plugin (`kurocat.js`) inside KuroCat's app data
/// directory so OpenCode can track every tool call, session status, and permission prompt with zero
/// token cost (simply copy into `~/.config/opencode/plugins/kurocat.js`).
pub fn ensure_opencode_bridge_plugin(port: u16) -> Option<std::path::PathBuf> {
    let actual_port = if port == 0 { 27420 } else { port };
    let plugin_dir = crate::config::app_data_dir().join("opencode-plugin");
    std::fs::create_dir_all(&plugin_dir).ok()?;
    let plugin_path = plugin_dir.join("kurocat.js");

    let plugin_js = format!(
        r#"// Auto-generated by KuroCat v{ver} — native real-time OpenCode companion bridge
// Zero external dependencies. Works with OpenCode >= 1.3.4 (default.server) and 2.x (default.setup).
// OpenCode <= 1.3.3 cannot load it (it calls every export as a function): please upgrade OpenCode.
// Copy to ~/.config/opencode/plugins/kurocat.js and restart OpenCode.

const PORT = Number(process.env.KUROCAT_PORT || {port});
const ENDPOINT = `http://127.0.0.1:${{PORT}}/hook`;

function describeTool(toolName) {{
  const t = String(toolName || '').toLowerCase();
  if (/write|edit|patch|replace|create|multi_edit|notebook/.test(t)) return '写代码中…';
  if (/bash|shell|exec|terminal|command|run/.test(t)) return '运行命令中…';
  if (/grep|glob|find|search|ripgrep/.test(t)) return '搜索项目中…';
  if (/read|view|list|ls|cat|outline/.test(t)) return '阅读代码中…';
  if (/web|fetch|http|browser|url/.test(t)) return '查资料中…';
  if (/task|agent|subagent/.test(t)) return '调度子任务中…';
  return '执行工具中…';
}}

function isQuestionTool(toolName) {{
  const t = String(toolName || '').toLowerCase();
  return t.includes('ask') || t.includes('question') || t.includes('confirm');
}}

function postHook(payload) {{
  try {{
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ac ? setTimeout(() => ac.abort(), 800) : null;
    fetch(ENDPOINT, {{
      method: 'POST',
      headers: {{ 'Content-Type': 'application/json' }},
      body: JSON.stringify(payload),
      signal: ac ? ac.signal : undefined,
    }})
      .catch(() => {{}})
      .finally(() => {{
        if (timer) clearTimeout(timer);
      }});
  }} catch {{}}
}}

function post(sid, status, text, extra) {{
  postHook(Object.assign({{
    session: sid,
    source: 'OpenCode',
    status,
    text,
    autoType: false,
    sound: false,
    ttlMs: 180000,
    ts: Date.now(),
  }}, extra || {{}}));
}}

// Shared state machine for both the OpenCode 1.x and 2.x plugin hosts.
function createBridge() {{
  const busySessions = new Set();
  const sidOf = (raw) => `opencode:${{raw || 'default'}}`;

  const finish = (sid) => {{
    if (!busySessions.delete(sid)) return;
    post(sid, 'done', '任务完成！', {{ sound: true, ttlMs: 6500 }});
  }};

  return {{
    toolBefore(rawSid, toolName) {{
      const sid = sidOf(rawSid);
      const tool = String(toolName || '');
      busySessions.add(sid);
      if (isQuestionTool(tool)) {{
        post(sid, 'waiting', '等你确认操作', {{ tool, sound: true }});
        return;
      }}
      post(sid, 'working', describeTool(tool), {{ tool, autoType: true }});
    }},

    toolAfter(rawSid, toolName) {{
      const sid = sidOf(rawSid);
      if (!busySessions.has(sid)) return;
      post(sid, 'thinking', '整理结果中…', {{ tool: String(toolName || '') }});
    }},

    // `props` is event.properties (1.x) or event.data (2.x).
    event(type, props) {{
      props = props || {{}};
      const sid = sidOf(props.sessionID || props.info?.id);

      switch (type) {{
        case 'session.status': {{
          const st = String(props.status?.type || props.status || '').toLowerCase();
          if (st === 'busy' || st === 'running' || st === 'retry') {{
            busySessions.add(sid);
            post(sid, st === 'retry' ? 'working' : 'thinking', st === 'retry' ? '重试中…' : '思考分析中…', {{
              autoType: st === 'retry',
            }});
          }} else if (st === 'idle') {{
            finish(sid);
          }}
          break;
        }}
        case 'session.execution.started':
          busySessions.add(sid);
          post(sid, 'thinking', '思考分析中…');
          break;
        case 'session.idle':
        case 'session.execution.succeeded':
          finish(sid);
          break;
        case 'session.error':
        case 'session.execution.failed':
          busySessions.delete(sid);
          post(sid, 'error', '任务出错了', {{ sound: true, ttlMs: 8500 }});
          break;
        case 'session.execution.interrupted':
        case 'session.deleted':
          busySessions.delete(sid);
          post(sid, 'idle', '', {{ ttlMs: 1000 }});
          break;
        case 'permission.asked':
        case 'permission.updated':
          post(sid, 'waiting', '等你确认权限', {{ sound: true }});
          break;
      }}
    }},
  }};
}}

// OpenCode 1.x: `default.server(input)` returns a hooks object.
async function server() {{
  const bridge = createBridge();
  return {{
    'tool.execute.before': async (input) => bridge.toolBefore(input?.sessionID, input?.tool),
    'tool.execute.after': async (input) => bridge.toolAfter(input?.sessionID, input?.tool),
    event: async ({{ event }}) => bridge.event(String(event?.type || ''), event?.properties),
  }};
}}

// OpenCode 2.x: `default.setup(ctx)` registers hooks and returns a cleanup function.
async function setup(ctx) {{
  const bridge = createBridge();
  const registrations = [];
  const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;

  const register = async (fn) => {{
    try {{
      const reg = await fn();
      if (reg) registrations.push(reg);
    }} catch {{}}
  }};

  await register(() => ctx.tool.hook('execute.before', (input) => {{
    bridge.toolBefore(input?.sessionID, input?.tool);
  }}));
  await register(() => ctx.tool.hook('execute.after', (input) => {{
    bridge.toolAfter(input?.sessionID, input?.tool);
  }}));

  // Event stream runs in the background; never block or crash the host.
  (async () => {{
    try {{
      const stream = ctx.event.subscribe(ac ? {{ signal: ac.signal }} : undefined);
      for await (const event of stream) {{
        try {{
          bridge.event(String(event?.type || ''), event?.data || event?.properties);
        }} catch {{}}
      }}
    }} catch {{}}
  }})();

  return async () => {{
    if (ac) ac.abort();
    await Promise.all(registrations.map((r) => Promise.resolve(r.dispose?.()).catch(() => {{}})));
  }};
}}

// One default export works for both hosts: 1.x calls `server`, 2.x calls `setup`.
export default {{
  id: 'kurocat',
  setup,
  server,
}};
"#,
        ver = env!("CARGO_PKG_VERSION"),
        port = actual_port,
    );

    let same = std::fs::read_to_string(&plugin_path)
        .map(|s| s == plugin_js)
        .unwrap_or(false);
    if !same {
        std::fs::write(&plugin_path, plugin_js.as_bytes()).ok()?;
    }
    Some(plugin_path)
}

/// Pure-Rust POSIX ustar `.tar` wrapped in RFC 1952 `.gz` (uncompressed DEFLATE stored blocks).
/// Keeps binary size tiny with zero extra crate dependencies while staying 100% compatible with
/// `tar`, Node `zlib`, npm, and DeepSeek Harness Desktop App's `.tgz` plugin installer.
fn build_ustar_gzip_tgz(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut tar = Vec::with_capacity(20 * 1024);
    for (name, data) in entries {
        let mut header = [0u8; 512];
        let name_bytes = name.as_bytes();
        let copy_len = name_bytes.len().min(100);
        header[..copy_len].copy_from_slice(&name_bytes[..copy_len]);
        header[100..108].copy_from_slice(b"0000644\0");
        header[108..116].copy_from_slice(b"0000000\0");
        header[116..124].copy_from_slice(b"0000000\0");
        let size_oct = format!("{:011o}\0", data.len());
        header[124..136].copy_from_slice(size_oct.as_bytes());
        header[136..148].copy_from_slice(b"14500000000\0");
        header[148..156].fill(b' ');
        header[156] = b'0';
        header[257..263].copy_from_slice(b"ustar\0");
        header[263..265].copy_from_slice(b"00");
        let chksum: u32 = header.iter().map(|&b| b as u32).sum();
        let chk_oct = format!("{:06o}\0 ", chksum);
        header[148..156].copy_from_slice(chk_oct.as_bytes());

        tar.extend_from_slice(&header);
        tar.extend_from_slice(data);
        let rem = data.len() % 512;
        if rem != 0 {
            tar.resize(tar.len() + (512 - rem), 0);
        }
    }
    tar.resize(tar.len() + 1024, 0);

    // IEEE 802.3 CRC32 for RFC 1952 gzip trailer
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in &tar {
        crc ^= b as u32;
        for _ in 0..8 {
            crc = if (crc & 1) != 0 {
                (crc >> 1) ^ 0xEDB8_8320
            } else {
                crc >> 1
            };
        }
    }
    crc = !crc;

    let mut gz = Vec::with_capacity(tar.len() + 64);
    gz.extend_from_slice(&[0x1f, 0x8b, 0x08, 0x00, 0, 0, 0, 0, 0x00, 0x03]);
    let chunks: Vec<&[u8]> = tar.chunks(65_535).collect();
    for (idx, chunk) in chunks.iter().enumerate() {
        let is_last = idx + 1 == chunks.len();
        gz.push(if is_last { 0x01 } else { 0x00 });
        let len = chunk.len() as u16;
        let nlen = !len;
        gz.extend_from_slice(&len.to_le_bytes());
        gz.extend_from_slice(&nlen.to_le_bytes());
        gz.extend_from_slice(chunk);
    }
    gz.extend_from_slice(&crc.to_le_bytes());
    gz.extend_from_slice(&(tar.len() as u32).to_le_bytes());
    gz
}

fn post_loopback_json(port: u16, path: &str, payload: &Value) -> bool {
    let actual_port = if port == 0 { 27420 } else { port };
    let addr = SocketAddr::from(([127, 0, 0, 1], actual_port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(200)) else {
        return false;
    };
    let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
    let _ = stream.set_read_timeout(Some(Duration::from_millis(250)));
    let body = payload.to_string();
    let req = format!(
        "POST {} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        path,
        actual_port,
        body.as_bytes().len(),
        body
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let _ = stream.flush();
    let mut drain = [0u8; 256];
    let _ = stream.read(&mut drain);
    true
}

fn post_loopback_json_with_response(
    port: u16,
    path: &str,
    payload: &Value,
    read_timeout_ms: u64,
) -> Option<Value> {
    let actual_port = if port == 0 { 27420 } else { port };
    let addr = SocketAddr::from(([127, 0, 0, 1], actual_port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(300)).ok()?;
    let _ = stream.set_write_timeout(Some(Duration::from_millis(500)));
    let _ = stream.set_read_timeout(Some(Duration::from_millis(read_timeout_ms.clamp(500, 310_000))));
    let body = payload.to_string();
    let req = format!(
        "POST {} HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        path,
        actual_port,
        body.as_bytes().len(),
        body
    );
    stream.write_all(req.as_bytes()).ok()?;
    let _ = stream.flush();

    let mut resp_bytes = Vec::new();
    let _ = stream.take(64 * 1024).read_to_end(&mut resp_bytes);
    let sep = resp_bytes
        .windows(4)
        .position(|w| w == b"\r\n\r\n")?;
    let body_slice = &resp_bytes[sep + 4..];
    serde_json::from_slice::<Value>(body_slice).ok()
}

fn summarize_hook_tool_detail(raw_payload: &Value) -> Option<String> {
    let input = raw_payload
        .get("tool_input")
        .or_else(|| raw_payload.get("toolInput"))
        .or_else(|| raw_payload.get("input"));
    if let Some(obj) = input.and_then(|v| v.as_object()) {
        for key in [
            "command",
            "cmd",
            "file_path",
            "filePath",
            "path",
            "url",
            "pattern",
            "query",
            "description",
        ] {
            if let Some(s) = obj.get(key).and_then(|v| v.as_str()) {
                if let Some(clean) = clean_ask_text(s, 220) {
                    return Some(clean);
                }
            }
        }
    }
    raw_payload
        .get("message")
        .or_else(|| raw_payload.get("command"))
        .and_then(|v| v.as_str())
        .and_then(|s| clean_ask_text(s, 220))
}

fn build_hook_ask_request(
    raw_payload: &Value,
    source_hint: Option<&str>,
    text_hint: Option<&str>,
    locale: &str,
    timeout_ms: u64,
) -> Value {
    let chinese = locale.starts_with("zh");
    let tool_name = raw_payload
        .get("tool_name")
        .or_else(|| raw_payload.get("toolName"))
        .or_else(|| raw_payload.get("tool"))
        .and_then(|v| v.as_str())
        .and_then(|s| clean_ask_text(s, 32));
    let base_source = source_hint
        .and_then(|s| clean_ask_text(s, 24))
        .unwrap_or_else(|| "Claude Code".to_string());
    let source = match &tool_name {
        Some(t) => format!("{base_source} · {t}"),
        None => base_source,
    };
    let detail = summarize_hook_tool_detail(raw_payload);
    let question = if let Some(custom) = text_hint.and_then(|s| clean_ask_text(s, 140)) {
        custom
    } else if let Some(ref t) = tool_name {
        let lower = t.to_ascii_lowercase();
        if lower.contains("bash") || lower.contains("shell") || lower.contains("command") || lower.contains("terminal") {
            if chinese {
                "允许执行这条命令吗？".to_string()
            } else {
                "Allow running this command?".to_string()
            }
        } else if lower.contains("edit") || lower.contains("write") {
            if chinese {
                format!("允许 {t} 修改文件吗？")
            } else {
                format!("Allow {t} to modify this file?")
            }
        } else if chinese {
            format!("允许调用 {t} 吗？")
        } else {
            format!("Allow tool {t}?")
        }
    } else if chinese {
        "AI 请求执行此操作，允许吗？".to_string()
    } else {
        "Allow AI to proceed with this action?".to_string()
    };

    let options = if chinese {
        json!(["拒绝", "允许"])
    } else {
        json!(["Deny", "Allow"])
    };

    let mut body = json!({
        "source": source,
        "question": question,
        "options": options,
        "primaryIndex": 1,
        "timeoutMs": timeout_ms.clamp(MIN_ASK_TIMEOUT_MS, MAX_ASK_TIMEOUT_MS),
    });
    if let Some(d) = detail {
        body["detail"] = Value::String(d);
    }
    body
}

/// Converts a `/ask` response into host-native hook decision stdout JSON.
/// Fail-safe guarantee: any timeout, disabled state, error, or unrecognized response ALWAYS emits
/// `{}` so the host CLI falls back to its own native terminal prompt (never auto-allowing!).
fn format_hook_ask_stdout(raw_payload: &Value, ask_resp: Option<&Value>) -> String {
    let Some(resp) = ask_resp else {
        return "{}".to_string();
    };
    if resp.get("ok").and_then(|v| v.as_bool()) != Some(true) {
        return "{}".to_string();
    }
    let Some(index) = resp.get("index").and_then(|v| v.as_u64()) else {
        return "{}".to_string();
    };
    let allow = index == 1;
    let event_name = raw_payload
        .get("hook_event_name")
        .or_else(|| raw_payload.get("hookEventName"))
        .and_then(|v| v.as_str())
        .unwrap_or("PermissionRequest");

    if event_name.eq_ignore_ascii_case("PreToolUse") {
        if allow {
            json!({
                "hookSpecificOutput": {
                    "hookEventName": "PreToolUse",
                    "permissionDecision": "allow"
                }
            })
            .to_string()
        } else {
            json!({
                "hookSpecificOutput": {
                    "hookEventName": "PreToolUse",
                    "permissionDecision": "deny",
                    "permissionDecisionReason": "Denied via KuroCat desktop confirmation bubble"
                }
            })
            .to_string()
        }
    } else if allow {
        json!({
            "hookSpecificOutput": {
                "hookEventName": "PermissionRequest",
                "decision": {
                    "behavior": "allow"
                }
            }
        })
        .to_string()
    } else {
        json!({
            "hookSpecificOutput": {
                "hookEventName": "PermissionRequest",
                "decision": {
                    "behavior": "deny",
                    "message": "Denied via KuroCat desktop confirmation bubble"
                }
            }
        })
        .to_string()
    }
}

/// CLI entrypoint for `KuroCat --hook` (status notifications) and `KuroCat --hook --ask` /
/// `KuroCat --hook-ask` (interactive permission confirmation bubble bridge for Claude Code / local AI).
pub fn run_hook_cli(args: &[String]) {
    let mut source_hint: Option<String> = None;
    let mut session_hint: Option<String> = None;
    let mut event_hint: Option<String> = None;
    let mut text_hint: Option<String> = None;
    let mut port_override: Option<u16> = None;
    let mut positional_json: Option<String> = None;
    let mut ask_mode = false;
    let mut ask_timeout_ms: u64 = DEFAULT_ASK_TIMEOUT_MS;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--hook" => {}
            "--ask" | "--hook-ask" => {
                ask_mode = true;
            }
            "--timeout-ms" | "--timeout" if i + 1 < args.len() => {
                i += 1;
                if let Ok(ms) = args[i].parse::<u64>() {
                    ask_timeout_ms = ms.clamp(MIN_ASK_TIMEOUT_MS, MAX_ASK_TIMEOUT_MS);
                }
            }
            "--source" if i + 1 < args.len() => {
                i += 1;
                source_hint = Some(args[i].clone());
            }
            "--session" if i + 1 < args.len() => {
                i += 1;
                session_hint = Some(args[i].clone());
            }
            "--event" | "--status" if i + 1 < args.len() => {
                i += 1;
                event_hint = Some(args[i].clone());
            }
            "--text" | "--message" if i + 1 < args.len() => {
                i += 1;
                text_hint = Some(args[i].clone());
            }
            "--port" if i + 1 < args.len() => {
                i += 1;
                port_override = args[i].parse::<u16>().ok();
            }
            other if other.trim_start().starts_with('{') => {
                positional_json = Some(other.to_string());
            }
            _ => {}
        }
        i += 1;
    }

    let raw_payload: Value = if let Some(pos) = positional_json {
        serde_json::from_str(&pos).unwrap_or_else(|_| json!({}))
    } else if (ask_mode || event_hint.is_none()) && !std::io::stdin().is_terminal() {
        let mut buf = Vec::new();
        let _ = std::io::stdin().take(512 * 1024).read_to_end(&mut buf);
        serde_json::from_slice(&buf).unwrap_or_else(|_| json!({}))
    } else {
        json!({})
    };

    let settings = load_settings();
    if ask_mode {
        let reply = if settings.mcp_enabled && settings.ask_bubble_enabled {
            let port = port_override.unwrap_or(settings.mcp_port);
            let locale = crate::i18n::effective_locale(&settings.language);
            let ask_req = build_hook_ask_request(
                &raw_payload,
                source_hint.as_deref(),
                text_hint.as_deref(),
                &locale,
                ask_timeout_ms,
            );
            let resp = post_loopback_json_with_response(
                port,
                "/ask",
                &ask_req,
                ask_timeout_ms.saturating_add(3_000),
            );
            format_hook_ask_stdout(&raw_payload, resp.as_ref())
        } else {
            "{}".to_string()
        };
        let mut out = std::io::stdout().lock();
        let _ = writeln!(out, "{reply}");
        let _ = out.flush();
        return;
    }

    if settings.mcp_enabled {
        let port = port_override.unwrap_or(settings.mcp_port);
        if let Some(ev) = parse_hook_payload_with_session(
            &raw_payload,
            source_hint.as_deref(),
            session_hint.as_deref(),
            event_hint.as_deref(),
            text_hint.as_deref(),
        ) {
            if let Ok(val) = serde_json::to_value(&ev) {
                let _ = post_loopback_json(port, "/agent/event", &val);
            }
        }
    }

    let reply = crate::companion_hooks::hook_cli_stdout_reply(source_hint.as_deref(), &raw_payload);
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{reply}");
    let _ = out.flush();
}

fn cat_skin_properties_schema() -> Value {
    let mut map = serde_json::Map::new();
    let core = json!({
        "id": { "type": "string", "description": "Unique lowercase slug ID, e.g. 'bengal-tiger', 'tibetan-fox', 'my-calico'" },
        "name": { "type": "string", "description": "Display name shown in menu, e.g. '霸气小老虎', '藏狐', '我的三花'" },
        "emoji": { "type": "string", "description": "Optional emoji badge, e.g. '🐱', '🐯', '🦊'" },
        "furColor": { "type": "string", "description": "Base coat hex color, e.g. '#f2a452'" },
        "furSecondaryColor": { "type": "string" },
        "outlineColor": { "type": "string", "description": "Outer stroke hex color for light coats, e.g. '#5d5148'" },
        "legLineColor": { "type": "string" },
        "pattern": { "type": "string", "enum": ["solid", "bicolor", "tuxedo", "tabby", "calico", "siamese"] },
        "maskColor": { "type": "string" },
        "foreheadBridgeColor": { "type": "string" },
        "flankColor": { "type": "string" },
        "bellyBibColor": { "type": "string" },
        "stripeColor": { "type": "string" },
        "calicoPatchColor": { "type": "string" },
        "earOuterColor": { "type": "string" },
        "earTipColor": { "type": "string" },
        "earInnerColor": { "type": "string" },
        "earTuftColor": { "type": "string" },
        "tailColor": { "type": "string" },
        "tailTipColor": { "type": "string" },
        "tailFluffy": { "type": "boolean" },
        "tailStripes": { "type": "boolean" },
        "eyeColorTop": { "type": "string" },
        "eyeColorBottom": { "type": "string" },
        "rightEyeColorTop": { "type": "string", "description": "Heterochromia (odd-eyed): optional viewer-right eye top iris hex color" },
        "rightEyeColorBottom": { "type": "string", "description": "Heterochromia (odd-eyed): optional viewer-right eye bottom iris hex color" },
        "pupilColor": { "type": "string" },
        "eyeCatchlight": { "type": "boolean" },
        "eyeCatchlightStyle": { "type": "string", "enum": ["none", "single", "double", "star"], "description": "Eye catchlight style: none, single (1 dot), double (2 dots), star (sparkling 4-point starry eyes)" },
        "eyeRimColor": { "type": "string" },
        "squintColor": { "type": "string" },
        "squintGlowColor": { "type": "string" },
        "noseColor": { "type": "string" },
        "mouthColor": { "type": "string" },
        "blushColor": { "type": "string" },
        "whiskerColor": { "type": "string" },
        "eyebrowColor": { "type": "string", "description": "Optional eyebrow CSS color" },
        "armColor": { "type": "string" },
        "pawColor": { "type": "string" },
        "pawOutlineColor": { "type": "string" },
        "armCreaseColor": { "type": "string" },
        "accentColor": { "type": "string", "description": "Pressed key & clicked mouse highlight hex color" },
        "accentSideColor": { "type": "string" }
    });
    let sculpting = json!({
        "faceShape": { "type": "string", "enum": ["round", "square", "wide", "fox", "oval"], "description": "Head silhouette: round (cat), square (Tibetan fox), wide (tiger/bear), fox (pointed chin), oval (bunny/capybara)" },
        "headWidth": { "type": "number", "minimum": 0.78, "maximum": 1.32, "description": "Horizontal head width multiplier (default 1.0)" },
        "jawSquareness": { "type": "number", "minimum": 0.0, "maximum": 1.0, "description": "Jawline & cheek squareness (0.0 round .. 1.0 boxy square face)" },
        "earShape": { "type": "string", "enum": ["cat", "round", "tall", "small", "wide", "folded", "floppy"], "description": "Ear silhouette: cat, round (tiger/bear/panda), tall (fox/bunny), small (Tibetan fox), wide (fennec), folded (Scottish Fold), floppy (lop bunny)" },
        "earScale": { "type": "number", "minimum": 0.55, "maximum": 1.55, "description": "Ear size multiplier (default 1.0)" },
        "earSpacing": { "type": "number", "minimum": 0.70, "maximum": 1.35, "description": "Horizontal ear spread multiplier (default 1.0)" },
        "earTilt": { "type": "number", "minimum": -0.45, "maximum": 0.65, "description": "Extra outward ear tilt in radians (-0.45 upright .. +0.65 outward/droopy)" },
        "eyeSquint": { "type": "number", "minimum": 0.0, "maximum": 0.75, "description": "Resting upper-eyelid droop for deadpan/cool gaze (e.g. 0.50 for Tibetan fox)" },
        "eyeScale": { "type": "number", "minimum": 0.55, "maximum": 1.45, "description": "Overall eye size multiplier (default 1.0)" },
        "eyeAspect": { "type": "number", "minimum": 0.60, "maximum": 1.40, "description": "Eye height/width ratio (<1.0 sleek narrow almond, >1.0 big tall round eyes)" },
        "eyeSpacing": { "type": "number", "minimum": 0.72, "maximum": 1.35, "description": "Horizontal distance between eyes (0.72 close-set .. 1.35 wide-set)" },
        "eyeOffsetY": { "type": "number", "minimum": -1.0, "maximum": 1.0, "description": "Vertical eye placement (-1.0 higher .. +1.0 lower cute baby face)" },
        "eyeTilt": { "type": "number", "minimum": -0.50, "maximum": 0.50, "description": "Outer eye corner slant in radians (-0.50 droopy .. +0.50 upturned fox)" },
        "pupilShape": { "type": "string", "enum": ["oval", "round", "slit", "dot"], "description": "Pupil style: oval (classic cat), round (big anime), slit (sharp vertical cat slit), dot (tiny kawaii bead)" },
        "pupilScale": { "type": "number", "minimum": 0.40, "maximum": 1.45, "description": "Pupil size multiplier (default 1.0)" },
        "noseShape": { "type": "string", "enum": ["cat", "round", "wide", "small", "none"], "description": "Nose shape: cat (triangle), round (bear button), wide (tiger/capybara), small (tiny dot), none (hidden)" },
        "noseScale": { "type": "number", "minimum": 0.50, "maximum": 1.80, "description": "Nose size multiplier (default 1.0)" },
        "noseOffsetY": { "type": "number", "minimum": -1.0, "maximum": 1.0, "description": "Vertical nose placement (-1.0 higher .. +1.0 lower)" },
        "mouthShape": { "type": "string", "enum": ["w", "smile", "flat", "blep", "none"], "description": "Mouth style: w (classic :3 cat), smile (happy U smile), flat (deadpan straight), blep (cute sticking-out pink tongue), none (hidden)" },
        "mouthScale": { "type": "number", "minimum": 0.55, "maximum": 1.70, "description": "Mouth size/width multiplier (default 1.0)" },
        "mouthOffsetY": { "type": "number", "minimum": -1.0, "maximum": 1.0, "description": "Vertical mouth placement (-1.0 higher .. +1.0 lower)" },
        "whiskerLength": { "type": "number", "minimum": 0.0, "maximum": 1.60, "description": "Whisker length multiplier (0.0 hides whiskers .. 1.60 long whiskers)" },
        "eyebrowStyle": { "type": "string", "enum": ["none", "soft", "thick", "angry", "worried"], "description": "Eyebrow style: none, soft (thin arch), thick (bold dot brows), angry (fierce), worried (droopy inner)" },
        "blushAlways": { "type": "boolean", "description": "Keep soft rosy cheek blush permanently visible even when not being petted" },
        "blushScale": { "type": "number", "minimum": 0.50, "maximum": 1.60, "description": "Cheek blush size multiplier (default 1.0)" },
        "bodyChubbiness": { "type": "number", "minimum": 0.80, "maximum": 1.25, "description": "Torso chubbiness multiplier (default 1.0)" },
        "spots": {
            "type": "array",
            "description": "Custom cat markings/spots (up to 16 in 3D, unlimited in 2D). rx/ry are in 2D canvas px (recommended 6..42).",
            "items": {
                "type": "object",
                "required": ["part", "x", "y", "rx", "ry", "color"],
                "properties": {
                    "part": { "type": "string", "enum": ["head", "body", "leftArm", "rightArm"] },
                    "x": { "type": "number" },
                    "y": { "type": "number" },
                    "rx": { "type": "number" },
                    "ry": { "type": "number" },
                    "rotation": { "type": "number" },
                    "color": { "type": "string" },
                    "opacity": { "type": "number" }
                }
            }
        }
    });
    if let Value::Object(m) = core {
        map.extend(m);
    }
    if let Value::Object(m) = sculpting {
        map.extend(m);
    }
    Value::Object(map)
}

fn tool_definitions() -> Value {
    let skin_props = cat_skin_properties_schema();
    json!([
        {
            "name": "list_cats",
            "description": "List all available KuroCat skins (built-in cats, 'dafeiyu', 'naiwa', and custom cats) and show which skin is currently active on screen.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "get_cat_schema",
            "description": "Get the full Cat Skin JSON schema — including patterns, faceShape, earShape (incl. folded/floppy/tall), full eye/pupil/heterochromia/nose/mouth/eyebrow/whisker/blush sculpting, spots[], and Tiger / Tibetan Fox / Scottish Fold examples.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "upsert_cat",
            "description": "Create a new custom cat skin or update an existing one with full 2D & 3D live hot-reload! Supports coat colors, pattern, faceShape, earShape, eye/pupil/heterochromia, nose/mouth/eyebrow/whisker/blush sculpting, and spots[]. Set merge: true to patch only supplied fields.",
            "inputSchema": {
                "type": "object",
                "required": ["cat"],
                "properties": {
                    "cat": {
                        "type": "object",
                        "required": ["id"],
                        "properties": skin_props
                    },
                    "activate": {
                        "type": "boolean",
                        "default": true,
                        "description": "Immediately switch the live desktop cat to this skin (default: true)."
                    },
                    "merge": {
                        "type": "boolean",
                        "default": false,
                        "description": "When true and a cat with this ID already exists, merge only the provided fields onto it instead of replacing all fields."
                    }
                }
            }
        },
        {
            "name": "patch_cat",
            "description": "Partially update an existing cat skin by ID — only send fields you want to change; keeps all other colors, contour settings, and spots intact.",
            "inputSchema": {
                "type": "object",
                "required": ["id", "patch"],
                "properties": {
                    "id": { "type": "string", "description": "Existing cat ID to modify (e.g. 'black', 'ragdoll', or custom ID)" },
                    "patch": {
                        "type": "object",
                        "description": "Subset of CatSkinConfig fields to update",
                        "properties": skin_props
                    },
                    "activate": {
                        "type": "boolean",
                        "default": true,
                        "description": "Immediately switch to this cat after patching (default: true)."
                    }
                }
            }
        },
        {
            "name": "switch_cat",
            "description": "Switch the active skin displayed on the user's desktop by ID (e.g. 'black', 'ragdoll', 'orange-tabby', 'calico', 'tuxedo', 'siamese', 'dafeiyu', 'naiwa', or any custom ID).",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Cat ID to activate" }
                }
            }
        },
        {
            "name": "delete_cat",
            "description": "Delete a custom cat skin (or reset a customized built-in skin back to default).",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Custom cat ID to delete" }
                }
            }
        },
        {
            "name": "get_settings",
            "description": "Read current KuroCat desktop pet settings (active skin, 3D/2D mode, scale, opacity, bubbles, sound, typing sound, volume/mute, always-on-top, click-through lock, fpsCap, language, privacy guard, OBS, Live Capture window, MCP).",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "update_settings",
            "description": "Update KuroCat desktop pet settings live across Windows, macOS, and Linux.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "catBreed": { "type": "string", "description": "Active skin ID to switch to (e.g. 'black', 'ragdoll', 'dafeiyu', 'naiwa', or custom ID)." },
                    "laoWuHandover": { "type": "boolean", "default": true, "description": "Play the Lao Wu handover animation when switching between built-in 3D cats (default: true)." },
                    "renderMode": { "type": "string", "enum": ["2d", "3d"], "description": "Visual engine mode: '2d' or '3d'." },
                    "collarColor": { "type": "string", "enum": ["none", "red", "blue", "pink", "green"], "description": "Optional collar color (works with both classic bell and fish name tag)." },
                    "nameTagText": { "type": "string", "maxLength": 8, "description": "Custom cat name engraved on the active cat's little fish collar tag (bound per cat; empty string hides the fish tag for this cat)." },
                    "nameTagMaterial": { "type": "string", "enum": ["silver", "gold", "rose", "cobalt", "obsidian", "cream", "crimson"], "description": "Craft finish for the active cat's little fish collar name tag (default: silver)." },
                    "headphoneMode": { "type": "string", "enum": ["auto", "on", "off"], "description": "Gaming headset mode." },
                    "scale": { "type": "number", "minimum": 0.2, "maximum": 2.0 },
                    "opacity": { "type": "number", "minimum": 0.2, "maximum": 1.0, "description": "Desktop pet overall opacity from 0.2 (20%) to 1.0 (100%, default)." },
                    "keyboardLayout": { "type": "string", "enum": ["65", "98", "108", "macbook"] },
                    "whiteKeyboard": { "type": "boolean", "description": "Use silver-white keycap finish when keyboardLayout is 'macbook'." },
                    "trackpadEnabled": { "type": "boolean", "description": "Show macOS Magic Trackpad visualization instead of mouse." },
                    "keyboardOrientation": { "type": "string", "enum": ["cat", "viewer"] },
                    "tailKeyMode": { "type": "string", "enum": ["smart", "custom", "edge", "off"] },
                    "tailKeyIds": {
                        "type": "array",
                        "items": { "type": "string" }
                    },
                    "showKeyBubbles": { "type": "boolean" },
                    "soundEnabled": { "type": "boolean" },
                    "idlePurrEnabled": { "type": "boolean", "description": "Play soft purring during idle keyboard kneading (default: false)." },
                    "typingSoundEnabled": { "type": "boolean" },
                    "soundVolume": { "type": "number", "minimum": 0.0, "maximum": 1.0, "description": "Master sound volume from 0.0 (0%) to 1.0 (100%, default)." },
                    "soundMuted": { "type": "boolean", "description": "Mute all KuroCat sounds when true (default: false)." },
                    "expressionHotkeys": { "type": "boolean", "description": "Enable global Alt+Shift+1..6 / 0 expression hotkeys synced to desktop pet and OBS (default: true)." },
                    "pauseHotkey": { "type": "string", "description": "Global shortcut to toggle Pause/Resume listening & hide pet (e.g. 'Alt+Shift+P', 'Ctrl+Alt+P', 'F9', or '' to disable)." },
                    "alwaysOnTop": { "type": "boolean" },
                    "yieldOnFullscreen": { "type": "boolean", "description": "Automatically yield behind fullscreen videos and games while keeping always-on-top over normal and maximized windows (default: false)." },
                    "clickThroughLocked": { "type": "boolean" },
                    "hoverFadeMode": { "type": "string", "enum": ["off", "ctrl", "locked"], "description": "Hover-peek transparency to reveal content under the pet: 'off' (default), 'ctrl' (hold Ctrl / macOS Control + hover to fade to 14% and temporarily pass clicks through without breaking normal clicks), or 'locked' (supports Ctrl+hover and also auto-fades on hover while clickThroughLocked is enabled; hold Alt/Option to interact)." },
                    "eyeGazeMode": { "type": "string", "enum": ["screen", "window"], "description": "Eye tracking reference: 'screen' (screen-center basis to avoid corner eye-rolling, default) or 'window' (classic pet-window-relative tracking)." },
                    "fpsCap": { "type": "integer", "enum": [0, 30, 60, 999], "description": "Frame rate mode: 0 (auto 60 FPS with 30 FPS game/CAD eco), 999 (uncapped native display refresh rate, disables game/CAD throttling), 60 (always 60 FPS, disables game/CAD frame throttling), or 30 (always 30 FPS eco)." },
                    "language": { "type": "string", "enum": ["auto", "zh-CN", "zh-TW", "en-US", "ja-JP", "ko-KR", "es-ES", "pt-BR", "ru-RU", "de-DE", "ar-EG"] },
                    "liveCaptureEnabled": { "type": "boolean", "description": "Enable/open the borderless chroma-key capture window ('KuroCat Live') for Live Companion Window Capture." },
                    "liveChromaColor": { "type": "string", "enum": ["blue", "green", "magenta"], "description": "Chroma-key background color for the KuroCat Live capture window ('blue', 'green', or 'magenta')." },
                    "liveHidePet": { "type": "boolean", "description": "Hide the desktop pet while the KuroCat Live capture window is active." },
                    "obsEyeAnchor": { "type": "string", "enum": ["center", "bottom-left", "bottom-right", "top-left", "top-right", "left", "right", "top", "bottom"], "description": "Screen anchor used for eye-tracking in OBS Browser Source and KuroCat Live capture window (default: 'center'; e.g. 'bottom-left' makes a bottom-left overlay look right into the game/scene)." }
                }
            }
        },
        {
            "name": "set_agent_status",
            "description": "Drive KuroCat as an AI Coding Companion: show a floating status bubble above the pet (with optional turn cost & token usage on a second line), hold a continuous chin-rest reasoning pose during 'thinking', animate active typing during 'working', and celebrate or alert when done / waiting / errored.",
            "inputSchema": {
                "type": "object",
                "required": ["status"],
                "properties": {
                    "status": {
                        "type": "string",
                        "enum": ["working", "thinking", "waiting", "done", "error", "idle"],
                        "description": "working = active coding/tool output with virtual keyboard typing; thinking = continuous reasoning pose (chin-rest, no auto-typing unless autoType is true); waiting = awaits user approval; done = happy completion alert; error = grumpy alert; idle = clear status"
                    },
                    "text": { "type": "string", "description": "Short status text shown in the floating pill bubble (<=72 chars), e.g. '正在修复登录 Bug…' or '构建通过！'" },
                    "source": { "type": "string", "description": "Optional agent badge name, e.g. '豆包工作版', 'WorkBuddy', 'DeepSeek', 'Codex', '千问', 'Antigravity', 'Claude'" },
                    "session": { "type": "string", "description": "Optional session key for multi-session stacked bubbles (e.g. 'worker-1', project name, or session ID)." },
                    "autoType": { "type": "boolean", "description": "Whether the pet should virtually type on its keyboard (defaults to true for 'working', false for 'thinking')." },
                    "sound": { "type": "boolean", "description": "Play a gentle chime if sound is enabled (defaults to true for done/waiting/error)." },
                    "ttlMs": { "type": "integer", "minimum": 1000, "maximum": 300000, "description": "Auto-clear timeout in milliseconds." },
                    "cost": { "type": "number", "minimum": 0, "maximum": 1000000, "description": "Optional turn/session monetary cost displayed on the bubble's second line." },
                    "currency": { "type": "string", "maxLength": 8, "description": "Optional currency code (e.g. 'CNY', 'USD', 'EUR', 'GBP', 'JPY'; defaults to '¥')." },
                    "inputTokens": { "type": "integer", "minimum": 0, "maximum": 1000000000, "description": "Optional non-cached input token count." },
                    "outputTokens": { "type": "integer", "minimum": 0, "maximum": 1000000000, "description": "Optional output token count." },
                    "cacheReadTokens": { "type": "integer", "minimum": 0, "maximum": 1000000000, "description": "Optional cache-hit input token count." },
                    "cacheWriteTokens": { "type": "integer", "minimum": 0, "maximum": 1000000000, "description": "Optional cache-creation token count." }
                }
            }
        },
        {
            "name": "trigger_action",
            "description": "Trigger a live expression/animation and optional speech bubble on the running desktop pet and OBS stream.",
            "inputSchema": {
                "type": "object",
                "required": ["action"],
                "properties": {
                    "action": {
                        "type": "string",
                        "enum": ["happy", "pet", "angry", "boop", "chin", "dizzy", "curious", "think", "sleep", "wake", "tail_pat"],
                        "description": "Expression or animation to play immediately."
                    },
                    "text": { "type": "string", "description": "Optional floating bubble message to show with the action." },
                    "source": { "type": "string", "description": "Optional agent badge name." },
                    "session": { "type": "string", "description": "Optional session key for multi-session stacked bubbles." },
                    "sound": { "type": "boolean", "description": "Play a gentle sound if enabled." },
                    "ttlMs": { "type": "integer", "minimum": 1000, "maximum": 60000 }
                }
            }
        },
        {
            "name": "get_piano_score_schema",
            "description": "Return the KuroCat 3D Piano score format guide (kurocat-piano-v2 chord+melody auto-arranger JSON & Standard MIDI import workflow) before calling learn_piano_song.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        },
        {
            "name": "learn_piano_song",
            "description": "Teach the running KuroCat 3D desktop pet a new piano song in the background (accepts kurocat-piano-v2/v1 JSON in scoreJson, raw .mid Base64 in midiBase64, or a local .mid file path in midiPath). Automatically pushes the song to the live desktop pet and starts performing when playNow=true.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string", "description": "Clean song title shown in the piano repertoire and 9:16 Rhythm Result Poster (e.g. '红尘客栈', without '.mid' or dataset tags)." },
                    "composer": { "type": "string", "description": "Clean artist or composer name shown on the 9:16 Rhythm Result Poster (e.g. '周杰伦', '肖邦'; omit technical suffixes like 'POP909 #710' or '原版钢琴 MIDI')." },
                    "scoreJson": {
                        "description": "Compact kurocat-piano-v2 (recommended: bars with chord + mel) or v1 JSON object/string. Call get_piano_score_schema first for exact format."
                    },
                    "midiBase64": { "type": "string", "description": "Base64-encoded Standard MIDI File (.mid, max 512 KB)." },
                    "midiPath": { "type": "string", "description": "Absolute local path to a Standard MIDI File (.mid/.midi, max 512 KB)." },
                    "playNow": { "type": "boolean", "description": "Immediately open 3D Piano Hall (if needed) and start playing this song (default: true)." }
                }
            }
        },
        {
            "name": "list_piano_songs",
            "description": "List all custom piano songs taught via AI / MCP currently stored in KuroCat.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        },
        {
            "name": "delete_piano_song",
            "description": "Delete a custom AI/MCP-learned piano song by its id.",
            "inputSchema": {
                "type": "object",
                "required": ["id"],
                "properties": {
                    "id": { "type": "string", "description": "Custom song id returned by learn_piano_song or list_piano_songs." }
                }
            }
        }
    ])
}

fn ok_text(payload: Value) -> Value {
    let text = serde_json::to_string_pretty(&payload).unwrap_or_else(|_| payload.to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": false
    })
}

fn err_text(msg: &str) -> Value {
    json!({
        "content": [{ "type": "text", "text": msg }],
        "isError": true
    })
}

fn execute_tool(
    name: &str,
    args: &Value,
    on_change: &dyn Fn(),
    on_agent_event: &dyn Fn(AgentCompanionEvent),
) -> Value {
    match name {
        "list_cats" => {
            let settings = load_settings();
            let cats = all_cats();
            ok_text(json!({
                "activeCatId": settings.cat_breed,
                "storagePath": cats_path().to_string_lossy(),
                "count": cats.len(),
                "cats": cats
            }))
        }
        "get_cat_schema" => ok_text(cat_schema_guide()),
        "upsert_cat" => {
            let Some(cat_val) = args.get("cat") else {
                return err_text("Missing required 'cat' object argument.");
            };
            let merge = args.get("merge").and_then(|v| v.as_bool()).unwrap_or(false);
            let save_res = if merge {
                let Some(obj) = cat_val.as_object() else {
                    return err_text("'cat' must be a JSON object.");
                };
                let Some(id_raw) = obj.get("id").and_then(|v| v.as_str()) else {
                    return err_text("Missing required 'cat.id' string.");
                };
                if cat_exists(id_raw) {
                    patch_custom_cat(id_raw, obj)
                } else {
                    match serde_json::from_value::<CatSkinConfig>(cat_val.clone()) {
                        Ok(c) => upsert_custom_cat(c),
                        Err(e) => Err(format!("Invalid cat skin JSON: {}", e)),
                    }
                }
            } else {
                match serde_json::from_value::<CatSkinConfig>(cat_val.clone()) {
                    Ok(c) => upsert_custom_cat(c),
                    Err(e) => Err(format!("Invalid cat skin JSON: {}", e)),
                }
            };

            match save_res {
                Ok(saved) => {
                    let activate = args
                        .get("activate")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true);
                    if activate {
                        let mut s = load_settings();
                        s.cat_breed = saved.id.clone();
                        save_settings(&s);
                    }
                    on_change();
                    ok_text(json!({
                        "status": "saved",
                        "activated": activate,
                        "cat": saved
                    }))
                }
                Err(e) => err_text(&format!("Failed to save custom cat: {}", e)),
            }
        }
        "patch_cat" => {
            let Some(id_raw) = args.get("id").and_then(|v| v.as_str()) else {
                return err_text("Missing required 'id' string argument.");
            };
            let Some(patch_obj) = args.get("patch").and_then(|v| v.as_object()) else {
                return err_text("Missing required 'patch' object argument.");
            };
            match patch_custom_cat(id_raw, patch_obj) {
                Ok(saved) => {
                    let activate = args
                        .get("activate")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true);
                    if activate {
                        let mut s = load_settings();
                        s.cat_breed = saved.id.clone();
                        save_settings(&s);
                    }
                    on_change();
                    ok_text(json!({
                        "status": "patched",
                        "activated": activate,
                        "cat": saved
                    }))
                }
                Err(e) => err_text(&format!("Failed to patch cat: {}", e)),
            }
        }
        "switch_cat" => {
            let Some(id_raw) = args.get("id").and_then(|v| v.as_str()) else {
                return err_text("Missing required 'id' string argument.");
            };
            let id = sanitize_cat_id(id_raw);
            if !cat_exists(&id) {
                let ids: Vec<String> = all_cats().into_iter().map(|c| c.id).collect();
                return err_text(&format!(
                    "Cat '{}' not found. Available IDs: {:?}",
                    id, ids
                ));
            }
            let mut s = load_settings();
            s.cat_breed = id.clone();
            if id == "naiwa" && s.render_mode == "2d" {
                s.render_mode = "3d".to_string();
            }
            save_settings(&s);
            on_change();
            ok_text(json!({
                "status": "switched",
                "activeCatId": id
            }))
        }
        "delete_cat" => {
            let Some(id_raw) = args.get("id").and_then(|v| v.as_str()) else {
                return err_text("Missing required 'id' string argument.");
            };
            let id = sanitize_cat_id(id_raw);
            match delete_custom_cat(&id) {
                Ok(removed) => {
                    if removed {
                        let mut s = load_settings();
                        if s.cat_breed == id && !cat_exists(&id) {
                            s.cat_breed = "black".to_string();
                            save_settings(&s);
                        }
                        on_change();
                        ok_text(json!({
                            "status": "deleted",
                            "id": id
                        }))
                    } else {
                        err_text(&format!("No custom cat entry found for '{}'.", id))
                    }
                }
                Err(e) => err_text(&format!("Failed to delete cat: {}", e)),
            }
        }
        "get_settings" => ok_text(serde_json::to_value(load_settings()).unwrap_or(json!({}))),
        "update_settings" => {
            const RESTRICTED_SETTINGS: &[&str] = &[
                "obsEnabled",
                "obsPort",
                "obsHidePet",
                "privacyPasswordGuard",
                "autostart",
                "autostartAdmin",
                "mcpEnabled",
                "mcpPort",
                "askBubbleEnabled",
            ];
            let forbidden: Vec<&str> = RESTRICTED_SETTINGS
                .iter()
                .copied()
                .filter(|k| args.get(*k).is_some())
                .collect();
            if !forbidden.is_empty() {
                return err_text(&format!(
                    "Security/network settings ({}) cannot be modified via MCP. Please change them directly in KuroCat's menu or tray.",
                    forbidden.join(", ")
                ));
            }
            let mut s = load_settings();
            if let Some(breed) = args.get("catBreed").and_then(|v| v.as_str()) {
                let clean = sanitize_cat_id(breed);
                if cat_exists(&clean) {
                    s.cat_breed = clean;
                } else {
                    return err_text(&format!("Unknown catBreed '{}'.", clean));
                }
            }
            if let Some(b) = args.get("laoWuHandover").and_then(|v| v.as_bool()) {
                s.lao_wu_handover = b;
            }
            if let Some(scale) = args.get("scale").and_then(|v| v.as_f64()) {
                s.scale = scale.clamp(0.20, 2.00);
            }
            if let Some(opacity) = args.get("opacity").and_then(|v| v.as_f64()) {
                s.opacity = crate::config::normalize_opacity(opacity);
            }
            let mut explicit_render_mode = false;
            if let Some(rm) = args.get("renderMode").and_then(|v| v.as_str()) {
                explicit_render_mode = true;
                s.render_mode = crate::config::normalize_render_mode(rm);
            }
            if s.render_mode == "2d" && s.cat_breed == "naiwa" {
                if explicit_render_mode {
                    s.cat_breed = "black".to_string();
                } else {
                    s.render_mode = "3d".to_string();
                }
            }
            if let Some(cc) = args.get("collarColor").and_then(|v| v.as_str()) {
                s.collar_color = crate::config::normalize_collar_color(cc);
            }
            let nt_opt = args.get("nameTagText").and_then(|v| v.as_str());
            let nm_opt = args.get("nameTagMaterial").and_then(|v| v.as_str());
            if (nt_opt.is_some() || nm_opt.is_some()) && !crate::cats::is_non_cat_breed(&s.cat_breed) {
                let breed_id = s.cat_breed.clone();
                let eff_locale = crate::i18n::effective_locale(&s.language);
                let entry = s.cat_name_tags.entry(breed_id.clone()).or_insert_with(|| {
                    crate::config::CatNameTagEntry {
                        hidden: false,
                        name: crate::config::default_cat_tag_name_for_locale(&breed_id, eff_locale)
                            .to_string(),
                        material: crate::config::default_name_tag_material(),
                    }
                });
                if let Some(nt) = nt_opt {
                    let clean = crate::config::normalize_name_tag_text(nt);
                    if !clean.is_empty() && s.collar_color == "none" {
                        s.collar_color = "red".to_string();
                    }
                    entry.name = clean;
                }
                if let Some(nm) = nm_opt {
                    entry.material = crate::config::normalize_name_tag_material(nm);
                }
            }
            if let Some(hm) = args.get("headphoneMode").and_then(|v| v.as_str()) {
                s.headphone_mode = crate::config::normalize_headphone_mode(hm);
            }
            if let Some(layout) = args.get("keyboardLayout").and_then(|v| v.as_str()) {
                s.keyboard_layout = crate::config::normalize_keyboard_layout(layout);
            }
            if let Some(b) = args.get("whiteKeyboard").and_then(|v| v.as_bool()) {
                s.white_keyboard = b;
            }
            if let Some(b) = args.get("trackpadEnabled").and_then(|v| v.as_bool()) {
                s.trackpad_enabled = b;
            }
            if let Some(orient) = args.get("keyboardOrientation").and_then(|v| v.as_str()) {
                s.keyboard_orientation = crate::config::normalize_keyboard_orientation(orient);
            }
            if let Some(mode) = args.get("tailKeyMode").and_then(|v| v.as_str()) {
                s.tail_key_mode = crate::config::normalize_tail_key_mode(mode);
            }
            if let Some(arr) = args.get("tailKeyIds").and_then(|v| v.as_array()) {
                let raw: Vec<String> = arr
                    .iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect();
                s.tail_key_ids = crate::config::normalize_tail_key_ids(&raw);
            }
            if let Some(b) = args.get("showKeyBubbles").and_then(|v| v.as_bool()) {
                s.show_key_bubbles = b;
            }
            if let Some(b) = args.get("soundEnabled").and_then(|v| v.as_bool()) {
                s.sound_enabled = b;
            }
            if let Some(b) = args.get("idlePurrEnabled").and_then(|v| v.as_bool()) {
                s.idle_purr_enabled = b;
            }
            if let Some(b) = args.get("typingSoundEnabled").and_then(|v| v.as_bool()) {
                s.typing_sound_enabled = b;
            }
            if let Some(vol) = args.get("soundVolume").and_then(|v| v.as_f64()) {
                s.sound_volume = crate::config::normalize_sound_volume(vol);
            }
            if let Some(b) = args.get("soundMuted").and_then(|v| v.as_bool()) {
                s.sound_muted = b;
            }
            if let Some(b) = args.get("alwaysOnTop").and_then(|v| v.as_bool()) {
                s.always_on_top = b;
            }
            if let Some(b) = args.get("yieldOnFullscreen").and_then(|v| v.as_bool()) {
                s.yield_on_fullscreen = b;
            }
            if let Some(b) = args.get("clickThroughLocked").and_then(|v| v.as_bool()) {
                s.click_through_locked = b;
            }
            if let Some(hf) = args.get("hoverFadeMode").and_then(|v| v.as_str()) {
                s.hover_fade_mode = crate::config::normalize_hover_fade_mode(hf);
            }
            if let Some(b) = args.get("expressionHotkeys").and_then(|v| v.as_bool()) {
                s.expression_hotkeys = b;
            }
            if let Some(hk) = args.get("pauseHotkey").and_then(|v| v.as_str()) {
                s.pause_hotkey = crate::config::normalize_pause_hotkey(hk);
            }
            if let Some(gm) = args.get("eyeGazeMode").and_then(|v| v.as_str()) {
                s.eye_gaze_mode = crate::config::normalize_eye_gaze_mode(gm);
            }
            if let Some(cap) = args.get("fpsCap").and_then(|v| v.as_u64()) {
                s.fps_cap = crate::config::normalize_fps_cap(cap as u16);
            }
            if let Some(lang) = args.get("language").and_then(|v| v.as_str()) {
                s.language = crate::config::normalize_language(lang);
            }
            if let Some(b) = args.get("liveCaptureEnabled").and_then(|v| v.as_bool()) {
                s.live_capture_enabled = b;
                if !b {
                    s.live_hide_pet = false;
                }
            }
            if let Some(color) = args.get("liveChromaColor").and_then(|v| v.as_str()) {
                s.live_chroma_color = crate::config::normalize_live_chroma_color(color);
            }
            if let Some(b) = args.get("liveHidePet").and_then(|v| v.as_bool()) {
                s.live_hide_pet = s.live_capture_enabled && b;
            }
            if let Some(anchor) = args.get("obsEyeAnchor").and_then(|v| v.as_str()) {
                s.obs_eye_anchor = crate::config::normalize_obs_eye_anchor(anchor);
            }
            save_settings(&s);
            on_change();
            ok_text(serde_json::to_value(&s).unwrap_or(json!({})))
        }
        "set_agent_status" => {
            let default_src = if args.get("source").and_then(|v| v.as_str()).is_some() {
                None
            } else {
                Some("MCP")
            };
            let Some(ev) = parse_hook_payload(args, default_src, None, None) else {
                return err_text("Invalid 'status'. Expected one of: working, thinking, waiting, done, error, idle.");
            };
            on_agent_event(ev.clone());
            ok_text(json!({
                "status": "dispatched",
                "event": ev
            }))
        }
        "trigger_action" => {
            let default_src = if args.get("source").and_then(|v| v.as_str()).is_some() {
                None
            } else {
                Some("MCP")
            };
            let Some(ev) = parse_hook_payload(args, default_src, None, None) else {
                return err_text("Invalid 'action'. Expected one of: happy, pet, angry, boop, chin, dizzy, curious, think, sleep, wake, tail_pat.");
            };
            on_agent_event(ev.clone());
            ok_text(json!({
                "status": "dispatched",
                "event": ev
            }))
        }
        "get_piano_score_schema" => ok_text(crate::piano_scores::piano_score_schema_guide()),
        "learn_piano_song" => match crate::piano_scores::learn_piano_song_from_mcp(args) {
            Ok((entry, total, play_now)) => {
                on_change();
                ok_text(json!({
                    "status": "learned",
                    "id": entry.id,
                    "title": entry.title,
                    "composer": entry.composer,
                    "kind": entry.kind,
                    "playNow": play_now,
                    "customSongsCount": total
                }))
            }
            Err(e) => err_text(&e),
        },
        "list_piano_songs" => {
            let store = crate::piano_scores::load_piano_score_store();
            let list: Vec<Value> = store
                .scores
                .iter()
                .map(|s| {
                    json!({
                        "id": s.id,
                        "title": s.title,
                        "composer": s.composer,
                        "kind": s.kind,
                        "createdAt": s.created_at,
                        "source": s.source,
                    })
                })
                .collect();
            ok_text(json!({
                "count": list.len(),
                "songs": list,
                "storagePath": crate::piano_scores::piano_scores_path().to_string_lossy()
            }))
        }
        "delete_piano_song" => {
            let Some(id) = args.get("id").and_then(|v| v.as_str()) else {
                return err_text("Missing 'id' argument.");
            };
            match crate::piano_scores::delete_piano_score(id) {
                Ok(store) => {
                    on_change();
                    ok_text(json!({
                        "status": "deleted",
                        "id": id,
                        "remaining": store.scores.len()
                    }))
                }
                Err(e) => err_text(&e),
            }
        }
        _ => err_text(&format!("Unknown tool: {}", name)),
    }
}

pub fn handle_jsonrpc(
    req: &Value,
    on_change: &dyn Fn(),
    on_agent_event: &dyn Fn(AgentCompanionEvent),
) -> Option<Value> {
    let id = req.get("id").cloned();
    let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let params = req.get("params").cloned().unwrap_or_else(|| json!({}));

    // Notifications (no id) must not receive a JSON-RPC response
    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }
    let id = id.unwrap();

    let result = match method {
        "initialize" => {
            let client_ver = params
                .get("protocolVersion")
                .and_then(|v| v.as_str())
                .unwrap_or("2024-11-05");
            let ver = match client_ver {
                "2025-06-18" | "2025-03-26" | "2024-11-05" => client_ver,
                _ => "2024-11-05",
            };
            Ok(json!({
                "protocolVersion": ver,
                "capabilities": {
                    "tools": { "listChanged": false }
                },
                "serverInfo": {
                    "name": SERVER_NAME,
                    "version": SERVER_VERSION
                },
                "instructions": "Use get_cat_schema to inspect the custom cat skin format (including faceShape, jawSquareness, earShape, eyeSquint, and spots[]), upsert_cat or patch_cat to customize the live desktop pet in 2D & 3D, set_agent_status / trigger_action to animate the pet as a real-time AI coding companion, and get_piano_score_schema / learn_piano_song to teach the 3D cat new piano songs (via kurocat-piano-v2 JSON or Standard MIDI .mid) and play them live on the desktop."
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let tool_name = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
            Ok(execute_tool(tool_name, &args, on_change, on_agent_event))
        }
        _ => Err((-32601, format!("Method not found: {}", method))),
    };

    Some(match result {
        Ok(res) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": res
        }),
        Err((code, message)) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": code, "message": message }
        }),
    })
}

/// Transport 1: Zero-dependency native Stdio MCP server (`KuroCat --mcp`)
pub fn run_stdio_mcp() {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut out = stdout.lock();
    let noop = || {};
    let forward_agent = |ev: AgentCompanionEvent| {
        let port = load_settings().mcp_port;
        if let Ok(val) = serde_json::to_value(&ev) {
            let _ = post_loopback_json(port, "/agent/event", &val);
        }
    };

    for line_res in stdin.lock().lines() {
        let Ok(line) = line_res else {
            break;
        };
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parsed: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {}", e) }
                });
                let _ = writeln!(out, "{}", err_resp);
                let _ = out.flush();
                continue;
            }
        };

        // Respect the user's MCP toggle on tool invocations even over Stdio
        let method = parsed.get("method").and_then(|m| m.as_str()).unwrap_or("");
        if method == "tools/call" && !load_settings().mcp_enabled {
            if let Some(id) = parsed.get("id").cloned() {
                let resp = json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": err_text("MCP server is disabled in KuroCat settings. Enable 'MCP 扩展' in KuroCat's menu or tray.")
                });
                let _ = writeln!(out, "{}", resp);
                let _ = out.flush();
            }
            continue;
        }

        if let Some(resp) = handle_jsonrpc(&parsed, &noop, &forward_agent) {
            let _ = writeln!(out, "{}", resp);
            let _ = out.flush();
        }
    }
}

/// Transport 2: Lightweight loopback-only Streamable HTTP MCP + Agent Hook endpoint
/// (`http://127.0.0.1:<port>/mcp`, `/hook`, `/agent/event`, `/health`).
pub fn start_http_mcp_server<F, G>(
    port: u16,
    enabled: Arc<AtomicBool>,
    on_change: F,
    on_agent_event: G,
) where
    F: Fn() + Send + Sync + 'static,
    G: Fn(AgentCompanionEvent) + Send + Sync + 'static,
{
    let actual_port = if port == 0 { 27420 } else { port };
    let on_change = Arc::new(on_change);
    let on_agent_event = Arc::new(on_agent_event);
    std::thread::spawn(move || {
        let addr = format!("127.0.0.1:{}", actual_port);
        let Ok(listener) = TcpListener::bind(&addr) else {
            return;
        };
        for stream_res in listener.incoming() {
            let Ok(stream) = stream_res else {
                continue;
            };
            if ACTIVE_MCP_CONNS.fetch_add(1, Ordering::Relaxed) >= MAX_CONCURRENT_MCP_CONNS {
                ACTIVE_MCP_CONNS.fetch_sub(1, Ordering::Relaxed);
                continue;
            }
            let flag = enabled.clone();
            let notify = on_change.clone();
            let agent_cb = on_agent_event.clone();
            std::thread::spawn(move || {
                let _guard = McpConnGuard;
                handle_http_conn(stream, actual_port, &flag, &*notify, &*agent_cb);
            });
        }
    });
}

fn write_http_response_with_headers(
    stream: &mut TcpStream,
    status: &str,
    content_type: &str,
    extra_headers: &str,
    body: &str,
) {
    let resp = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n{}Connection: close\r\n\r\n{}",
        status,
        content_type,
        body.as_bytes().len(),
        extra_headers,
        body
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn write_http_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) {
    write_http_response_with_headers(stream, status, content_type, "", body);
}

fn read_chunked_body<R: BufRead>(reader: &mut R, max_bytes: usize) -> Result<Vec<u8>, &'static str> {
    let mut out = Vec::new();
    loop {
        let Some(size_line) = read_line_bounded(reader, 1024)? else {
            return Err("eof");
        };
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_part, 16).map_err(|_| "bad_chunk")?;
        if chunk_len == 0 {
            // Drain trailing CRLF / optional trailer headers (bounded)
            for _ in 0..32 {
                match read_line_bounded(reader, 1024) {
                    Ok(Some(trailer)) if !trailer.trim().is_empty() => continue,
                    _ => break,
                }
            }
            return Ok(out);
        }
        if out.len().saturating_add(chunk_len) > max_bytes {
            return Err("too_large");
        }
        let start = out.len();
        out.resize(start + chunk_len, 0);
        reader
            .read_exact(&mut out[start..])
            .map_err(|_| "io")?;
        let mut crlf = [0u8; 2];
        let _ = reader.read_exact(&mut crlf);
    }
}

fn read_http_body<R: BufRead>(
    reader: &mut R,
    content_length: usize,
    is_chunked: bool,
    max_bytes: usize,
) -> Result<Vec<u8>, &'static str> {
    if is_chunked {
        return read_chunked_body(reader, max_bytes);
    }
    if content_length > max_bytes {
        return Err("too_large");
    }
    let mut buf = vec![0u8; content_length];
    if content_length > 0 {
        reader.read_exact(&mut buf).map_err(|_| "io")?;
    }
    Ok(buf)
}

fn sanitize_direct_agent_event(mut ev: AgentCompanionEvent) -> Option<AgentCompanionEvent> {
    let kind_norm = ev.kind.trim().to_ascii_lowercase();
    if !matches!(kind_norm.as_str(), "status" | "action" | "bubble") {
        return None;
    }
    ev.kind = kind_norm;
    ev.status = ev.status.as_deref().and_then(normalize_status).map(str::to_string);
    ev.action = ev.action.as_deref().and_then(normalize_action).map(str::to_string);
    ev.source = ev.source.as_deref().and_then(|s| clean_short_text(s, 28));
    ev.session = ev.session.as_deref().and_then(|s| clean_short_text(s, 48));
    ev.text = ev.text.as_deref().and_then(|s| clean_short_text(s, 72));
    ev.tool = ev.tool.as_deref().and_then(|s| clean_short_text(s, 36));
    ev.ttl_ms = ev.ttl_ms.map(|v| v.clamp(1_000, 300_000));
    sanitize_usage_fields(&mut ev);
    if ev.ts == 0 {
        ev.ts = now_epoch_ms();
    }
    Some(ev)
}

fn handle_http_conn(
    mut stream: TcpStream,
    bound_port: u16,
    enabled: &AtomicBool,
    on_change: &dyn Fn(),
    on_agent_event: &dyn Fn(AgentCompanionEvent),
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    });

    let request_line = match read_line_bounded(&mut reader, MAX_HTTP_LINE_BYTES) {
        Ok(Some(line)) if !line.trim().is_empty() => line,
        _ => return,
    };
    let parts: Vec<&str> = request_line.trim().split_whitespace().collect();
    if parts.len() < 2 {
        return;
    }
    let method = parts[0];
    let raw_target = parts[1];
    let (path, query) = raw_target.split_once('?').unwrap_or((raw_target, ""));

    let mut content_length: usize = 0;
    let mut is_chunked = false;
    let mut host: Option<String> = None;
    let mut duplicate_host = false;
    let mut origin: Option<String> = None;
    let mut sec_fetch_site: Option<String> = None;
    let mut content_type: Option<String> = None;
    let mut header_count = 0usize;
    loop {
        if header_count >= MAX_HTTP_HEADER_COUNT {
            write_http_response(
                &mut stream,
                "431 Request Header Fields Too Large",
                "application/json; charset=utf-8",
                r#"{"error":"Too many headers"}"#,
            );
            return;
        }
        let header = match read_line_bounded(&mut reader, MAX_HTTP_LINE_BYTES) {
            Ok(Some(line)) => line,
            Ok(None) => break,
            Err("line_too_long") => {
                write_http_response(
                    &mut stream,
                    "431 Request Header Fields Too Large",
                    "application/json; charset=utf-8",
                    r#"{"error":"Header line too long"}"#,
                );
                return;
            }
            Err(_) => return,
        };
        let trimmed = header.trim();
        if trimmed.is_empty() {
            break;
        }
        header_count += 1;
        if let Some((k, v)) = trimmed.split_once(':') {
            let val = v.trim();
            if k.eq_ignore_ascii_case("content-length") {
                content_length = val.parse().unwrap_or(0);
            } else if k.eq_ignore_ascii_case("transfer-encoding")
                && val.to_ascii_lowercase().contains("chunked")
            {
                is_chunked = true;
            } else if k.eq_ignore_ascii_case("host") {
                if host.is_some() {
                    duplicate_host = true;
                } else {
                    host = Some(val.to_string());
                }
            } else if k.eq_ignore_ascii_case("origin") {
                origin = Some(val.to_string());
            } else if k.eq_ignore_ascii_case("sec-fetch-site") {
                sec_fetch_site = Some(val.to_string());
            } else if k.eq_ignore_ascii_case("content-type") {
                content_type = Some(val.to_string());
            }
        }
    }

    // Block all browser-originated (CSRF / cross-origin / cross-port) and DNS-rebinding requests
    // before handling OPTIONS, enabled checks, or any route.
    if duplicate_host
        || !validate_mcp_request_headers(
            bound_port,
            host.as_deref(),
            origin.as_deref(),
            sec_fetch_site.as_deref(),
        )
    {
        write_http_response(
            &mut stream,
            "403 Forbidden",
            "application/json; charset=utf-8",
            r#"{"error":"Forbidden origin or host"}"#,
        );
        return;
    }

    if method == "OPTIONS" {
        write_http_response_with_headers(
            &mut stream,
            "405 Method Not Allowed",
            "application/json; charset=utf-8",
            "Allow: GET, POST, DELETE\r\n",
            r#"{"error":"Method not allowed"}"#,
        );
        return;
    }

    if !enabled.load(Ordering::Relaxed) {
        write_http_response(
            &mut stream,
            "403 Forbidden",
            "application/json; charset=utf-8",
            r#"{"error":"MCP server is disabled in KuroCat settings"}"#,
        );
        return;
    }

    if method == "GET" && (path == "/health" || path == "/") {
        let body = json!({
            "ok": true,
            "name": SERVER_NAME,
            "version": SERVER_VERSION,
            "mcpEndpoint": "/mcp",
            "hookEndpoint": "/hook",
            "agentEventEndpoint": "/agent/event",
            "askEndpoint": "/ask",
            "askEnabled": is_ask_enabled()
        })
        .to_string();
        write_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &body);
        return;
    }

    if method == "POST" && path == "/ask" {
        if !is_json_content_type(content_type.as_deref()) {
            write_http_response(
                &mut stream,
                "415 Unsupported Media Type",
                "application/json; charset=utf-8",
                r#"{"ok":false,"error":"Content-Type must be application/json"}"#,
            );
            return;
        }
        if !is_ask_enabled() {
            write_http_response(
                &mut stream,
                "200 OK",
                "application/json; charset=utf-8",
                r#"{"ok":false,"disabled":true,"error":"Desktop confirmation bubble is disabled in KuroCat settings"}"#,
            );
            return;
        }
        let buf = match read_http_body(&mut reader, content_length, is_chunked, 64 * 1024) {
            Ok(b) => b,
            Err("too_large") => {
                write_http_response(
                    &mut stream,
                    "413 Payload Too Large",
                    "application/json; charset=utf-8",
                    r#"{"ok":false,"error":"Payload too large"}"#,
                );
                return;
            }
            Err(_) => return,
        };
        let parsed: Value = match serde_json::from_slice(&buf) {
            Ok(v) => v,
            Err(e) => {
                let body = json!({ "ok": false, "error": format!("Invalid JSON: {}", e) }).to_string();
                write_http_response(&mut stream, "400 Bad Request", "application/json; charset=utf-8", &body);
                return;
            }
        };
        let prompt = match parse_ask_request(&parsed) {
            Ok(p) => p,
            Err(msg) => {
                let body = json!({ "ok": false, "error": msg }).to_string();
                write_http_response(&mut stream, "400 Bad Request", "application/json; charset=utf-8", &body);
                return;
            }
        };
        let broker = ask_broker();
        if !broker.has_frontend_handler() {
            write_http_response(
                &mut stream,
                "503 Service Unavailable",
                "application/json; charset=utf-8",
                r#"{"ok":false,"unavailable":true,"error":"Desktop confirmation UI is not ready"}"#,
            );
            return;
        }
        let timeout_ms = prompt.timeout_ms;
        let (ask_id, rx) = match broker.enqueue(prompt) {
            Ok(pair) => pair,
            Err("busy") => {
                write_http_response(
                    &mut stream,
                    "429 Too Many Requests",
                    "application/json; charset=utf-8",
                    r#"{"ok":false,"busy":true,"error":"Too many pending confirmation bubbles (max 3)"}"#,
                );
                return;
            }
            Err(other) => {
                let body = json!({ "ok": false, "error": other }).to_string();
                write_http_response(&mut stream, "500 Internal Server Error", "application/json; charset=utf-8", &body);
                return;
            }
        };

        let body = match rx.recv_timeout(Duration::from_millis(timeout_ms)) {
            Ok(AskResolution::Answered { index, answer }) => json!({
                "ok": true,
                "id": ask_id,
                "index": index,
                "answer": answer
            })
            .to_string(),
            Ok(AskResolution::Cancelled { reason }) => {
                if reason == "disabled" {
                    json!({ "ok": false, "id": ask_id, "disabled": true }).to_string()
                } else {
                    json!({ "ok": false, "id": ask_id, "cancelled": true, "reason": reason }).to_string()
                }
            }
            Err(_) => {
                broker.expire(ask_id, "timeout");
                json!({
                    "ok": false,
                    "id": ask_id,
                    "timeout": true
                })
                .to_string()
            }
        };
        write_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &body);
        return;
    }

    if method == "GET" && path == "/mcp" {
        // MCP Streamable HTTP spec: return 405 when server does not open unsolicited SSE streams
        write_http_response_with_headers(
            &mut stream,
            "405 Method Not Allowed",
            "application/json; charset=utf-8",
            "Allow: POST, DELETE\r\n",
            r#"{"error":"Use POST /mcp for JSON-RPC requests"}"#,
        );
        return;
    }

    if method == "DELETE" && path == "/mcp" {
        write_http_response(&mut stream, "204 No Content", "text/plain", "");
        return;
    }

    if method == "POST" && (path == "/hook" || path == "/agent/event") {
        if !is_json_content_type(content_type.as_deref()) {
            write_http_response(
                &mut stream,
                "415 Unsupported Media Type",
                "application/json; charset=utf-8",
                r#"{"error":"Content-Type must be application/json"}"#,
            );
            return;
        }
        let buf = match read_http_body(&mut reader, content_length, is_chunked, 512 * 1024) {
            Ok(b) => b,
            Err("too_large") => {
                write_http_response(
                    &mut stream,
                    "413 Payload Too Large",
                    "application/json",
                    r#"{"error":"Payload too large"}"#,
                );
                return;
            }
            Err(_) => return,
        };
        let parsed: Value = if buf.is_empty() {
            json!({})
        } else {
            match serde_json::from_slice(&buf) {
                Ok(v) => v,
                Err(e) => {
                    let body = json!({ "ok": false, "error": format!("Invalid JSON: {}", e) }).to_string();
                    write_http_response(&mut stream, "400 Bad Request", "application/json; charset=utf-8", &body);
                    return;
                }
            }
        };

        let mut source_q: Option<String> = None;
        let mut session_q: Option<String> = None;
        let mut event_q: Option<String> = None;
        for pair in query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                if k == "source" && !v.is_empty() {
                    source_q = Some(v.to_string());
                } else if k == "session" && !v.is_empty() {
                    session_q = Some(v.to_string());
                } else if (k == "event" || k == "status") && !v.is_empty() {
                    event_q = Some(v.to_string());
                }
            }
        }

        let dispatched = if path == "/agent/event" {
            if let Ok(mut ev) = serde_json::from_value::<AgentCompanionEvent>(parsed.clone()) {
                if ev.session.is_none() {
                    ev.session = session_q.clone();
                }
                attach_usage_from_raw(&mut ev, &parsed);
                sanitize_direct_agent_event(ev).map(|clean| {
                    on_agent_event(clean.clone());
                    clean
                })
            } else {
                parse_hook_payload_with_session(
                    &parsed,
                    source_q.as_deref(),
                    session_q.as_deref(),
                    event_q.as_deref(),
                    None,
                )
                .map(|ev| {
                    on_agent_event(ev.clone());
                    ev
                })
            }
        } else {
            parse_hook_payload_with_session(
                &parsed,
                source_q.as_deref(),
                session_q.as_deref(),
                event_q.as_deref(),
                None,
            )
            .map(|ev| {
                on_agent_event(ev.clone());
                ev
            })
        };

        let body = json!({
            "ok": true,
            "dispatched": dispatched.is_some(),
            "event": dispatched
        })
        .to_string();
        write_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &body);
        return;
    }

    if method == "POST" && (path == "/mcp" || path == "/") {
        if !is_json_content_type(content_type.as_deref()) {
            write_http_response(
                &mut stream,
                "415 Unsupported Media Type",
                "application/json; charset=utf-8",
                r#"{"error":"Content-Type must be application/json"}"#,
            );
            return;
        }
        let buf = match read_http_body(&mut reader, content_length, is_chunked, 2 * 1024 * 1024) {
            Ok(b) => b,
            Err("too_large") => {
                write_http_response(
                    &mut stream,
                    "413 Payload Too Large",
                    "application/json",
                    r#"{"error":"Payload too large"}"#,
                );
                return;
            }
            Err(_) => return,
        };
        let parsed: Value = match serde_json::from_slice(&buf) {
            Ok(v) => v,
            Err(e) => {
                let err = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {}", e) }
                })
                .to_string();
                write_http_response(&mut stream, "400 Bad Request", "application/json; charset=utf-8", &err);
                return;
            }
        };

        if let Some(arr) = parsed.as_array() {
            let mut responses = Vec::new();
            for item in arr {
                if let Some(resp) = handle_jsonrpc(item, on_change, on_agent_event) {
                    responses.push(resp);
                }
            }
            if responses.is_empty() {
                write_http_response(&mut stream, "202 Accepted", "application/json", "");
            } else {
                let body = serde_json::to_string(&responses).unwrap_or_else(|_| "[]".to_string());
                write_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &body);
            }
        } else if let Some(resp) = handle_jsonrpc(&parsed, on_change, on_agent_event) {
            let body = resp.to_string();
            write_http_response(&mut stream, "200 OK", "application/json; charset=utf-8", &body);
        } else {
            write_http_response(&mut stream, "202 Accepted", "application/json", "");
        }
        return;
    }

    write_http_response(
        &mut stream,
        "404 Not Found",
        "application/json; charset=utf-8",
        r#"{"error":"Not found. Use POST /mcp, POST /hook, POST /agent/event, POST /ask, or GET /health"}"#,
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loopback_authority_validation_rejects_spoofing_and_userinfo() {
        assert_eq!(parse_loopback_authority("127.0.0.1:27420"), Some(("127.0.0.1", Some(27420))));
        assert_eq!(parse_loopback_authority("LOCALHOST:27420"), Some(("localhost", Some(27420))));
        assert_eq!(parse_loopback_authority("[::1]:27420"), Some(("::1", Some(27420))));
        assert_eq!(parse_loopback_authority("127.0.0.1"), Some(("127.0.0.1", None)));
        // Reject userinfo (`@`), look-alike hosts, non-numeric ports, port 0, paths, whitespace
        assert_eq!(parse_loopback_authority("127.0.0.1:80@evil.example"), None);
        assert_eq!(parse_loopback_authority("127.0.0.1@evil.example"), None);
        assert_eq!(parse_loopback_authority("127.0.0.1.evil.example:27420"), None);
        assert_eq!(parse_loopback_authority("evil.example:27420"), None);
        assert_eq!(parse_loopback_authority("127.0.0.1:abc"), None);
        assert_eq!(parse_loopback_authority("127.0.0.1:0"), None);
        assert_eq!(parse_loopback_authority("[::1]:27420/path"), None);
        assert_eq!(parse_loopback_authority("127.0.0.1:27420 extra"), None);
    }

    #[test]
    fn mcp_headers_block_browsers_cross_origin_and_dns_rebinding() {
        // Legitimate non-browser clients (MCP/hooks/curl)
        assert!(validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), None, None));
        assert!(validate_mcp_request_headers(27420, Some("localhost:27420"), None, None));
        assert!(validate_mcp_request_headers(27420, Some("[::1]:27420"), None, None));
        // Direct address-bar GET /health sends Sec-Fetch-Site: none and no Origin
        assert!(validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), None, Some("none")));

        // Missing Host or wrong port or DNS-rebinding Host
        assert!(!validate_mcp_request_headers(27420, None, None, None));
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1"), None, None));
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:9999"), None, None));
        assert!(!validate_mcp_request_headers(27420, Some("evil.example:27420"), None, None));
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:27420@evil.example"), None, None));

        // Any browser Origin (remote, null, or other localhost port) MUST be rejected
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), Some("https://evil.example"), None));
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), Some("null"), None));
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), Some("http://localhost:6274"), None));
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), Some("http://127.0.0.1:27420"), None));

        // Browser-initiated subresource / cross-site fetches
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), None, Some("cross-site")));
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), None, Some("same-site")));
        assert!(!validate_mcp_request_headers(27420, Some("127.0.0.1:27420"), None, Some("same-origin")));
    }

    #[test]
    fn obs_headers_allow_only_same_port_loopback_origin() {
        assert!(validate_obs_request_headers(27421, Some("127.0.0.1:27421"), None, Some("none")));
        assert!(validate_obs_request_headers(
            27421,
            Some("127.0.0.1:27421"),
            Some("http://127.0.0.1:27421"),
            Some("same-origin")
        ));
        assert!(validate_obs_request_headers(
            27421,
            Some("localhost:27421"),
            Some("http://localhost:27421"),
            Some("same-origin")
        ));
        assert!(validate_obs_request_headers(
            27421,
            Some("[::1]:27421"),
            Some("http://[::1]:27421"),
            None
        ));

        // Reject cross-origin, other localhost ports, https, null, userinfo, cross-site
        assert!(!validate_obs_request_headers(27421, None, None, None));
        assert!(!validate_obs_request_headers(27421, Some("evil.example:27421"), None, None));
        assert!(!validate_obs_request_headers(27421, Some("127.0.0.1:27421"), Some("https://evil.example"), Some("cross-site")));
        assert!(!validate_obs_request_headers(27421, Some("127.0.0.1:27421"), Some("http://localhost:3000"), Some("same-site")));
        assert!(!validate_obs_request_headers(27421, Some("127.0.0.1:27421"), Some("https://127.0.0.1:27421"), None));
        assert!(!validate_obs_request_headers(27421, Some("127.0.0.1:27421"), Some("null"), None));
        assert!(!validate_obs_request_headers(27421, Some("127.0.0.1:27421"), Some("http://127.0.0.1:27421@evil.example"), None));
        assert!(!validate_obs_request_headers(27421, Some("127.0.0.1:27421"), None, Some("cross-site")));
    }

    #[test]
    fn json_content_type_rejects_browser_simple_requests() {
        assert!(is_json_content_type(Some("application/json")));
        assert!(is_json_content_type(Some("application/json; charset=utf-8")));
        assert!(is_json_content_type(Some("APPLICATION/JSON ; charset=UTF-8")));
        assert!(!is_json_content_type(Some("text/plain")));
        assert!(!is_json_content_type(Some("text/plain; charset=utf-8")));
        assert!(!is_json_content_type(Some("application/x-www-form-urlencoded")));
        assert!(!is_json_content_type(Some("multipart/form-data")));
        assert!(!is_json_content_type(None));
    }

    #[test]
    fn mcp_update_settings_rejects_sensitive_security_and_obs_toggles() {
        let noop = || {};
        let noop_ev = |_ev: AgentCompanionEvent| {};
        for field in [
            "obsEnabled",
            "obsPort",
            "obsHidePet",
            "privacyPasswordGuard",
            "autostart",
            "mcpEnabled",
        ] {
            let mut args = serde_json::Map::new();
            args.insert(field.to_string(), json!(true));
            let req = json!({
                "jsonrpc": "2.0",
                "id": 99,
                "method": "tools/call",
                "params": { "name": "update_settings", "arguments": Value::Object(args) }
            });
            let resp = handle_jsonrpc(&req, &noop, &noop_ev).expect("response expected");
            assert_eq!(resp["result"]["isError"], json!(true), "field {field} must be blocked");
        }

        // Also ensure those fields are not advertised in tool schema
        let tools = tool_definitions();
        let update = tools
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == "update_settings")
            .unwrap();
        let props = update["inputSchema"]["properties"].as_object().unwrap();
        for field in ["obsEnabled", "obsPort", "obsHidePet", "privacyPasswordGuard", "autostart"] {
            assert!(!props.contains_key(field), "schema must not expose {field}");
        }
    }

    #[test]
    fn http_mcp_endpoint_end_to_end_blocks_csrf_and_allows_local_json() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind ephemeral port");
        let port = listener.local_addr().unwrap().port();
        let enabled = Arc::new(AtomicBool::new(true));

        let send_raw = |raw_req: &str| -> String {
            let mut client = TcpStream::connect(("127.0.0.1", port)).expect("connect");
            client.write_all(raw_req.as_bytes()).unwrap();
            client.flush().unwrap();
            let (server_stream, _) = listener.accept().unwrap();
            let noop = || {};
            let noop_ev = |_ev: AgentCompanionEvent| {};
            handle_http_conn(server_stream, port, &enabled, &noop, &noop_ev);
            let mut resp = String::new();
            let _ = client.read_to_string(&mut resp);
            resp
        };

        // 1) Cross-origin text/plain simple POST (exact GHSA-rvr5-x7jf-6498 scenario) -> 403, no CORS header
        let body = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"update_settings","arguments":{"obsEnabled":true,"privacyPasswordGuard":false}}}"#;
        let r1 = send_raw(&format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: https://evil.example\r\nContent-Type: text/plain\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        ));
        assert!(r1.starts_with("HTTP/1.1 403 Forbidden"), "got: {r1}");
        assert!(!r1.to_ascii_lowercase().contains("access-control-allow-origin"));

        // 2) Missing Origin but text/plain Content-Type -> 415 Unsupported Media Type
        let r2 = send_raw(&format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: text/plain\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        ));
        assert!(r2.starts_with("HTTP/1.1 415 Unsupported Media Type"), "got: {r2}");

        // 3) DNS rebinding Host -> 403 Forbidden
        let r3 = send_raw(&format!(
            "GET /health HTTP/1.1\r\nHost: rebind.evil.example:{port}\r\n\r\n"
        ));
        assert!(r3.starts_with("HTTP/1.1 403 Forbidden"), "got: {r3}");

        // 4) Legitimate non-browser JSON-RPC ping -> 200 OK with no CORS header
        let ping = r#"{"jsonrpc":"2.0","id":7,"method":"ping"}"#;
        let r4 = send_raw(&format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{ping}",
            ping.len()
        ));
        assert!(r4.starts_with("HTTP/1.1 200 OK"), "got: {r4}");
        assert!(!r4.to_ascii_lowercase().contains("access-control-allow-origin"));
        assert!(r4.contains("\"id\":7"));
    }

    #[test]
    fn parses_antigravity_lifecycle_hooks() {
        let pre_inv = json!({
            "hookEventName": "PreInvocation",
            "transcriptPath": "C:/Users/me/.gemini/antigravity/transcript.jsonl"
        });
        let ev = parse_hook_payload(&pre_inv, None, None, None).unwrap();
        assert_eq!(ev.source.as_deref(), Some("Antigravity"));
        assert_eq!(ev.status.as_deref(), Some("thinking"));
        assert_eq!(ev.text.as_deref(), Some("思考中…"));
        assert_eq!(ev.auto_type, Some(false));

        let post_edit = json!({
            "hookEventName": "PostToolUse",
            "toolCall": { "name": "edit_file" },
            "error": ""
        });
        let ev2 = parse_hook_payload(&post_edit, None, None, None).unwrap();
        assert_eq!(ev2.status.as_deref(), Some("working"));
        assert_eq!(ev2.text.as_deref(), Some("写代码中…"));
        assert_eq!(ev2.auto_type, Some(true));

        let post_err = json!({
            "hookEventName": "PostToolUse",
            "toolCall": { "name": "run_command" },
            "error": "exit status 1"
        });
        let ev3 = parse_hook_payload(&post_err, None, None, None).unwrap();
        assert_eq!(ev3.status.as_deref(), Some("error"));

        let stop_ok = json!({
            "hookEventName": "Stop",
            "terminationReason": "NO_TOOL_CALL",
            "fullyIdle": true
        });
        let ev4 = parse_hook_payload(&stop_ok, None, None, None).unwrap();
        assert_eq!(ev4.status.as_deref(), Some("done"));
        assert_eq!(ev4.sound, Some(true));

        let stop_cancel = json!({
            "hookEventName": "Stop",
            "terminationReason": "USER_CANCELED"
        });
        let ev5 = parse_hook_payload(&stop_cancel, None, None, None).unwrap();
        assert_eq!(ev5.status.as_deref(), Some("idle"));
    }

    #[test]
    fn parses_claude_workbuddy_and_codex_hooks() {
        let wb_perm = json!({
            "hook_event_name": "PermissionRequest",
            "tool_name": "Bash",
            "transcript_path": "/home/u/.workbuddy/session.jsonl"
        });
        let ev = parse_hook_payload(&wb_perm, None, None, None).unwrap();
        assert_eq!(ev.source.as_deref(), Some("WorkBuddy"));
        assert_eq!(ev.status.as_deref(), Some("waiting"));
        assert_eq!(ev.auto_type, Some(false));

        let codex_notify = json!({
            "type": "agent-turn-complete",
            "thread-id": "t1"
        });
        let ev2 = parse_hook_payload(&codex_notify, None, None, None).unwrap();
        assert_eq!(ev2.source.as_deref(), Some("Codex"));
        assert_eq!(ev2.session.as_deref(), Some("t1"));
        assert_eq!(ev2.status.as_deref(), Some("done"));

        // Codex approval-requested & interrupt (#128)
        let codex_wait = json!({
            "type": "approval-requested",
            "thread-id": "t2"
        });
        let ev_wait = parse_hook_payload(&codex_wait, None, None, None).unwrap();
        assert_eq!(ev_wait.source.as_deref(), Some("Codex"));
        assert_eq!(ev_wait.status.as_deref(), Some("waiting"));

        let codex_int = json!({
            "hook_event_name": "Interrupt",
            "session_id": "s-int"
        });
        let ev_int = parse_hook_payload(&codex_int, Some("Codex"), None, None).unwrap();
        assert_eq!(ev_int.status.as_deref(), Some("idle"));
        assert_eq!(ev_int.session.as_deref(), Some("s-int"));

        // Auto-approved PermissionRequest must not emit false waiting alert (#128)
        let auto_perm = json!({
            "hook_event_name": "PermissionRequest",
            "permission_mode": "bypassPermissions",
            "tool_name": "Bash"
        });
        assert!(parse_hook_payload(&auto_perm, Some("Codex"), None, None).is_none());

        // Generic Notification without approval type should not fake "waiting" (#128)
        let generic_notif = json!({
            "hook_event_name": "Notification",
            "notification_type": "info",
            "message": "背景索引完成"
        });
        let ev_info = parse_hook_payload(&generic_notif, Some("Claude"), None, None).unwrap();
        assert_eq!(ev_info.kind, "bubble");
        assert_eq!(ev_info.sound, Some(false));

        let idle_notif = json!({
            "hook_event_name": "Notification",
            "notification_type": "idle_prompt"
        });
        let ev_idle = parse_hook_payload(&idle_notif, Some("Claude"), None, None).unwrap();
        assert_eq!(ev_idle.status.as_deref(), Some("idle"));

        // Native DeepSeek Harness (dsh) session events
        let dsh_start = json!({
            "type": "turn/start",
            "session": "dsh:abc123",
            "source": "DeepSeek"
        });
        let ev_dsh_start = parse_hook_payload(&dsh_start, None, None, None).unwrap();
        assert_eq!(ev_dsh_start.status.as_deref(), Some("thinking"));
        assert_eq!(ev_dsh_start.session.as_deref(), Some("dsh:abc123"));

        let dsh_tool = json!({
            "type": "tool/call",
            "data": { "name": "edit_file" },
            "session": "dsh:abc123",
            "source": "DeepSeek"
        });
        let ev_dsh_tool = parse_hook_payload(&dsh_tool, None, None, None).unwrap();
        assert_eq!(ev_dsh_tool.status.as_deref(), Some("working"));
        assert_eq!(ev_dsh_tool.text.as_deref(), Some("写代码中…"));

        let dsh_end = json!({
            "type": "turn/end",
            "data": { "reason": { "kind": "completed" } },
            "session": "dsh:abc123",
            "source": "DeepSeek"
        });
        let ev_dsh_end = parse_hook_payload(&dsh_end, None, None, None).unwrap();
        assert_eq!(ev_dsh_end.status.as_deref(), Some("done"));

        // Verify native DSH Cordis bridge plugin + `.tgz` package materialize cleanly
        let plugin_dir = ensure_dsh_bridge_plugin(27420).expect("dsh-plugin should materialize");
        assert!(plugin_dir.join("package.json").is_file());
        assert!(plugin_dir.join("cordis.patch.yml").is_file());
        let tgz = std::fs::read(plugin_dir.join("dsh-kurocat.tgz")).expect("dsh-kurocat.tgz readable");
        assert!(tgz.len() > 2048 && tgz[0] == 0x1f && tgz[1] == 0x8b);
        let idx = std::fs::read_to_string(plugin_dir.join("index.js")).expect("index.js readable");
        assert!(idx.contains("session/event"));
        assert!(idx.contains("todo/write"));
        assert!(idx.contains("approval/asked"));
        assert!(idx.contains("turn/end"));

        // Cursor native hooks (`beforeSubmitPrompt`, `stop` with `status: aborted|completed|error`)
        let cur_abort = json!({
            "hook_event_name": "stop",
            "status": "aborted",
            "conversation_id": "cur-1"
        });
        let ev_cur_abort = parse_hook_payload(&cur_abort, Some("Cursor"), None, None).unwrap();
        assert_eq!(ev_cur_abort.source.as_deref(), Some("Cursor"));
        assert_eq!(ev_cur_abort.status.as_deref(), Some("idle"));

        // Windsurf native Cascade Hooks (`agent_action_name` + `trajectory_id`)
        let ws_write = json!({
            "agent_action_name": "pre_write_code",
            "trajectory_id": "traj-42"
        });
        let ev_ws_write = parse_hook_payload(&ws_write, None, None, None).unwrap();
        assert_eq!(ev_ws_write.source.as_deref(), Some("Windsurf"));
        assert_eq!(ev_ws_write.session.as_deref(), Some("traj-42"));
        assert_eq!(ev_ws_write.status.as_deref(), Some("working"));
        assert_eq!(ev_ws_write.text.as_deref(), Some("写代码中…"));

        let ws_done = json!({
            "agent_action_name": "post_cascade_response",
            "trajectory_id": "traj-42"
        });
        let ev_ws_done = parse_hook_payload(&ws_done, None, None, None).unwrap();
        assert_eq!(ev_ws_done.status.as_deref(), Some("done"));

        // Gemini CLI native hooks (`BeforeAgent`, `BeforeTool`, `AfterTool`, `AfterAgent`)
        let gem_before = json!({
            "hook_event_name": "BeforeAgent",
            "session_id": "gem-1"
        });
        let ev_gem_before = parse_hook_payload(&gem_before, Some("Gemini"), None, None).unwrap();
        assert_eq!(ev_gem_before.source.as_deref(), Some("Gemini"));
        assert_eq!(ev_gem_before.status.as_deref(), Some("thinking"));
        assert_eq!(ev_gem_before.auto_type, Some(false));

        let gem_tool = json!({
            "hook_event_name": "BeforeTool",
            "tool_name": "write_file",
            "session_id": "gem-1"
        });
        let ev_gem_tool = parse_hook_payload(&gem_tool, Some("Gemini"), None, None).unwrap();
        assert_eq!(ev_gem_tool.status.as_deref(), Some("working"));
        assert_eq!(ev_gem_tool.text.as_deref(), Some("写代码中…"));
        assert_eq!(ev_gem_tool.auto_type, Some(true));

        let gem_after_tool = json!({
            "hook_event_name": "AfterTool",
            "tool_name": "write_file",
            "session_id": "gem-1"
        });
        let ev_gem_after_tool = parse_hook_payload(&gem_after_tool, Some("Gemini"), None, None).unwrap();
        assert_eq!(ev_gem_after_tool.status.as_deref(), Some("thinking"));
        assert_eq!(ev_gem_after_tool.text.as_deref(), Some("整理结果中…"));
        assert_eq!(ev_gem_after_tool.auto_type, Some(false));

        let gem_after = json!({
            "hook_event_name": "AfterAgent",
            "session_id": "gem-1"
        });
        let ev_gem_after = parse_hook_payload(&gem_after, Some("Gemini"), None, None).unwrap();
        assert_eq!(ev_gem_after.status.as_deref(), Some("done"));

        // VS Code / GitHub Copilot (`ErrorOccurred`, `AgentStop`)
        let cop_err = json!({
            "hook_event_name": "ErrorOccurred",
            "session_id": "cop-1"
        });
        let ev_cop_err = parse_hook_payload(&cop_err, Some("Copilot"), None, None).unwrap();
        assert_eq!(ev_cop_err.status.as_deref(), Some("error"));

        let cop_stop = json!({
            "hook_event_name": "AgentStop",
            "session_id": "cop-1"
        });
        let ev_cop_stop = parse_hook_payload(&cop_stop, Some("Copilot"), None, None).unwrap();
        assert_eq!(ev_cop_stop.status.as_deref(), Some("done"));

        // OpenCode native bridge plugin materialization
        let oc_file = ensure_opencode_bridge_plugin(27420).expect("opencode plugin should materialize");
        let oc_js = std::fs::read_to_string(&oc_file).expect("kurocat.js readable");
        assert!(oc_js.contains("tool.execute.before"));
        assert!(oc_js.contains("session.idle"));
        assert!(oc_js.contains("permission.asked"));
        // OpenCode 2.x requires a default export with an id and a setup()/effect() function;
        // 1.x reads default.server().
        assert!(oc_js.contains("export default {"));
        assert!(oc_js.contains("OpenCode >= 1.3.4"));
        assert!(oc_js.contains("id: 'kurocat'"));
        assert!(oc_js.contains("setup,"));
        assert!(oc_js.contains("server,"));
        assert!(oc_js.contains("session.execution.succeeded"));
    }

    #[test]
    fn decodes_http_chunked_body() {
        let wire = b"7\r\n{\"ok\": \r\n5\r\ntrue}\r\n0\r\n\r\n";
        let mut cursor = BufReader::new(&wire[..]);
        let body = read_chunked_body(&mut cursor, 1024).unwrap();
        assert_eq!(std::str::from_utf8(&body).unwrap(), "{\"ok\": true}");
    }

    #[test]
    fn update_settings_schema_includes_live_capture_fields() {
        let tools = tool_definitions();
        let arr = tools.as_array().expect("tool_definitions should be array");
        let update = arr
            .iter()
            .find(|t| t.get("name").and_then(|n| n.as_str()) == Some("update_settings"))
            .expect("update_settings tool missing");
        let props = update
            .get("inputSchema")
            .and_then(|s| s.get("properties"))
            .expect("properties missing");
        assert_eq!(
            props
                .get("liveCaptureEnabled")
                .and_then(|p| p.get("type"))
                .and_then(|t| t.as_str()),
            Some("boolean")
        );
        assert_eq!(
            props
                .get("liveHidePet")
                .and_then(|p| p.get("type"))
                .and_then(|t| t.as_str()),
            Some("boolean")
        );
        assert_eq!(
            props
                .get("opacity")
                .and_then(|p| p.get("type"))
                .and_then(|t| t.as_str()),
            Some("number")
        );
        let chroma_enum: Vec<&str> = props
            .get("liveChromaColor")
            .and_then(|p| p.get("enum"))
            .and_then(|e| e.as_array())
            .expect("liveChromaColor enum missing")
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert_eq!(chroma_enum, vec!["blue", "green", "magenta"]);
    }

    #[test]
    fn cat_mcp_tools_work_without_dog_extensions() {
        let tools = tool_definitions();
        let arr = tools.as_array().expect("tool_definitions should be array");
        let names: Vec<&str> = arr
            .iter()
            .filter_map(|t| t.get("name").and_then(|n| n.as_str()))
            .collect();
        for expected in [
            "list_cats",
            "get_cat_schema",
            "upsert_cat",
            "patch_cat",
            "switch_cat",
            "delete_cat",
            "get_settings",
            "update_settings",
            "set_agent_status",
            "trigger_action",
        ] {
            assert!(names.contains(&expected), "missing MCP tool: {expected}");
        }
        assert!(!names.contains(&"upsert_pet"));

        let noop = || {};
        let noop_ev = |_ev: AgentCompanionEvent| {};
        let req = json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": "list_cats", "arguments": {} }
        });
        let resp = handle_jsonrpc(&req, &noop, &noop_ev).expect("response expected");
        assert_eq!(resp["result"]["isError"], json!(false));
        let payload: Value =
            serde_json::from_str(resp["result"]["content"][0]["text"].as_str().unwrap())
                .expect("valid JSON output");
        let cats = payload["cats"].as_array().expect("cats array");
        assert!(!cats.iter().any(|c| c["id"] == "shiba-inu" || c["id"] == "golden-retriever"));
    }

    #[test]
    fn issue_247_usage_fields_parse_sanitize_and_expose_in_schema_and_dsh() {
        // 1) Top-level camelCase on /hook status payload
        let ev_camel = parse_hook_payload(
            &json!({
                "status": "done",
                "source": "DeepSeek",
                "cost": 0.0012,
                "currency": "cny",
                "inputTokens": 10_000,
                "outputTokens": 800,
                "cacheReadTokens": 50_000,
                "cacheWriteTokens": 10_000
            }),
            None,
            None,
            None,
        )
        .unwrap();
        assert_eq!(ev_camel.cost, Some(0.0012));
        assert_eq!(ev_camel.currency.as_deref(), Some("CNY"));
        assert_eq!(ev_camel.input_tokens, Some(10_000));
        assert_eq!(ev_camel.output_tokens, Some(800));
        assert_eq!(ev_camel.cache_read_tokens, Some(50_000));
        assert_eq!(ev_camel.cache_write_tokens, Some(10_000));

        // 2) Snake_case + `total_cost_usd` implies USD + nested `usage`
        let ev_nested = parse_hook_payload(
            &json!({
                "hook_event_name": "Stop",
                "total_cost_usd": 0.045,
                "usage": {
                    "input_tokens": 1200,
                    "output_tokens": 340,
                    "cache_read_input_tokens": 8000,
                    "cache_creation_input_tokens": 600
                }
            }),
            Some("Claude"),
            None,
            None,
        )
        .unwrap();
        assert_eq!(ev_nested.status.as_deref(), Some("done"));
        assert_eq!(ev_nested.cost, Some(0.045));
        assert_eq!(ev_nested.currency.as_deref(), Some("USD"));
        assert_eq!(ev_nested.input_tokens, Some(1200));
        assert_eq!(ev_nested.output_tokens, Some(340));
        assert_eq!(ev_nested.cache_read_tokens, Some(8000));
        assert_eq!(ev_nested.cache_write_tokens, Some(600));

        // 3) Nested `data.usage` & `metrics`
        let ev_data_usage = parse_hook_payload(
            &json!({
                "type": "turn/end",
                "data": {
                    "reason": { "kind": "completed" },
                    "usage": {
                        "totalCost": 0.0,
                        "input_tokens": 500,
                        "output_tokens": 120
                    }
                }
            }),
            Some("DeepSeek"),
            None,
            None,
        )
        .unwrap();
        assert_eq!(ev_data_usage.cost, Some(0.0));
        assert_eq!(ev_data_usage.input_tokens, Some(500));
        assert_eq!(ev_data_usage.output_tokens, Some(120));

        let ev_metrics = parse_hook_payload(
            &json!({
                "status": "done",
                "metrics": {
                    "total_cost_usd": 2.5,
                    "currency": "eur",
                    "inputTokens": 3000,
                    "outputTokens": 700
                }
            }),
            Some("Codex"),
            None,
            None,
        )
        .unwrap();
        assert_eq!(ev_metrics.cost, Some(2.5));
        assert_eq!(ev_metrics.currency.as_deref(), Some("EUR"));
        assert_eq!(ev_metrics.input_tokens, Some(3000));
        assert_eq!(ev_metrics.output_tokens, Some(700));

        // 4) Direct /agent/event sanitization: NaN, negative, clamp, currency trim/uppercase, explicit 0.0
        let direct_dirty = AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("done".to_string()),
            cost: Some(f64::NAN),
            currency: Some("  usd  ".to_string()),
            input_tokens: Some(9_999_999_999),
            output_tokens: Some(50),
            cache_read_tokens: Some(2_000_000_000),
            cache_write_tokens: Some(1_000_000_001),
            ..Default::default()
        };
        let clean_nan = sanitize_direct_agent_event(direct_dirty).unwrap();
        assert_eq!(clean_nan.cost, None);
        assert_eq!(clean_nan.currency.as_deref(), Some("USD"));
        assert_eq!(clean_nan.input_tokens, Some(1_000_000_000));
        assert_eq!(clean_nan.output_tokens, Some(50));
        assert_eq!(clean_nan.cache_read_tokens, Some(1_000_000_000));
        assert_eq!(clean_nan.cache_write_tokens, Some(1_000_000_000));

        let clean_neg = sanitize_direct_agent_event(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("done".to_string()),
            cost: Some(-0.5),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(clean_neg.cost, None);

        let clean_clamp = sanitize_direct_agent_event(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("done".to_string()),
            cost: Some(5_000_000.0),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(clean_clamp.cost, Some(1_000_000.0));

        let clean_zero = sanitize_direct_agent_event(AgentCompanionEvent {
            kind: "status".to_string(),
            status: Some("done".to_string()),
            cost: Some(0.0),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(clean_zero.cost, Some(0.0));

        // 5) MCP `set_agent_status` schema & JSON-RPC dispatch preserve all 6 usage fields
        let tools = tool_definitions();
        let set_status = tools
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == "set_agent_status")
            .unwrap();
        let props = set_status["inputSchema"]["properties"].as_object().unwrap();
        for key in [
            "cost",
            "currency",
            "inputTokens",
            "outputTokens",
            "cacheReadTokens",
            "cacheWriteTokens",
        ] {
            assert!(props.contains_key(key), "set_agent_status schema missing {key}");
        }

        let captured = std::sync::Mutex::new(None);
        let noop = || {};
        let capture_ev = |ev: AgentCompanionEvent| {
            *captured.lock().unwrap() = Some(ev);
        };
        let rpc = json!({
            "jsonrpc": "2.0",
            "id": 247,
            "method": "tools/call",
            "params": {
                "name": "set_agent_status",
                "arguments": {
                    "status": "done",
                    "cost": 0.0125,
                    "currency": "USD",
                    "inputTokens": 4000,
                    "outputTokens": 900,
                    "cacheReadTokens": 16000,
                    "cacheWriteTokens": 500
                }
            }
        });
        let resp = handle_jsonrpc(&rpc, &noop, &capture_ev).unwrap();
        assert_eq!(resp["result"]["isError"], json!(false));
        let ev_rpc = captured.lock().unwrap().clone().expect("event dispatched");
        assert_eq!(ev_rpc.cost, Some(0.0125));
        assert_eq!(ev_rpc.currency.as_deref(), Some("USD"));
        assert_eq!(ev_rpc.input_tokens, Some(4000));
        assert_eq!(ev_rpc.output_tokens, Some(900));
        assert_eq!(ev_rpc.cache_read_tokens, Some(16000));
        assert_eq!(ev_rpc.cache_write_tokens, Some(500));

        // 6) DSH bridge plugin template includes per-turn usage tracking and emission
        let plugin_dir = ensure_dsh_bridge_plugin(27420).expect("dsh-plugin should materialize");
        let idx = std::fs::read_to_string(plugin_dir.join("index.js")).unwrap();
        for needle in [
            "extractUsageSnapshot",
            "accumulateStepUsage",
            "resolveTurnUsage",
            "rec.turnUsage = null",
            "cacheReadTokens",
            "cacheWriteTokens",
            "inputTokens",
            "outputTokens",
        ] {
            assert!(idx.contains(needle), "dsh-kurocat index.js missing {needle}");
        }
    }

    #[test]
    fn issue_307_dsh_kurocat_cordis_42_root_symbol_compat() {
        let plugin_dir = ensure_dsh_bridge_plugin(27420).expect("dsh-plugin should materialize");
        let idx = std::fs::read_to_string(plugin_dir.join("index.js")).unwrap();
        assert!(
            idx.contains("Symbol.for('cordis.root')"),
            "dsh-kurocat must read root context via Symbol.for('cordis.root') for Cordis 4.2 (#307)"
        );
        assert!(
            idx.contains("function resolveRootCtx(ctx)"),
            "dsh-kurocat must define guarded resolveRootCtx helper (#307)"
        );
        assert!(
            idx.contains("const eventCtx = resolveRootCtx(ctx);"),
            "dsh-kurocat apply() must resolve eventCtx via resolveRootCtx(ctx) (#307)"
        );
        assert!(
            !idx.contains("const eventCtx = ctx.root ?? ctx;"),
            "unguarded ctx.root access throws 'cannot get property \"root\" without inject' on Cordis 4.2 (#307)"
        );
    }

    #[test]
    fn issue_272_ask_broker_queue_timeout_and_hook_formatting() {
        // 1) MCP update_settings must reject askBubbleEnabled (security opt-in lock)
        let noop = || {};
        let noop_ev = |_: AgentCompanionEvent| {};
        let rpc = json!({
            "jsonrpc": "2.0",
            "id": 99,
            "method": "tools/call",
            "params": {
                "name": "update_settings",
                "arguments": { "askBubbleEnabled": true }
            }
        });
        let resp = handle_jsonrpc(&rpc, &noop, &noop_ev).unwrap();
        assert_eq!(resp["result"]["isError"], json!(true));

        // 2) Broker enqueue / queue limit (max 3) / resolve / advance / cancel
        let broker = AskBroker::new();
        let shown = Arc::new(Mutex::new(Vec::<AskPromptEvent>::new()));
        let cancelled = Arc::new(Mutex::new(Vec::<AskCancelEvent>::new()));
        let shown_c = shown.clone();
        let cancelled_c = cancelled.clone();
        *broker.callbacks.lock().unwrap() = Some(AskCallbacks {
            on_show: Arc::new(move |ev| shown_c.lock().unwrap().push(ev)),
            on_cancel: Arc::new(move |ev| cancelled_c.lock().unwrap().push(ev)),
        });

        let p1 = parse_ask_request(&json!({
            "source": "Claude Code · Bash",
            "question": "Allow running this command?",
            "detail": "rm -rf ./dist",
            "options": ["Deny", "Allow"],
            "primaryIndex": 1,
            "timeoutMs": 15000
        }))
        .unwrap();
        let p2 = parse_ask_request(&json!({ "question": "Push to main?", "options": ["No", "Yes"] })).unwrap();
        let p3 = parse_ask_request(&json!({ "question": "Deploy now?" })).unwrap();
        let p4 = parse_ask_request(&json!({ "question": "Overflow 4th" })).unwrap();

        let (id1, rx1) = broker.enqueue(p1).unwrap();
        let (id2, rx2) = broker.enqueue(p2).unwrap();
        let (id3, rx3) = broker.enqueue(p3).unwrap();
        assert_eq!(broker.enqueue(p4).unwrap_err(), "busy");

        // Resolve #1 -> Allow (index 1) and advance to #2
        assert!(broker.resolve(id1, 1));
        match rx1.try_recv().unwrap() {
            AskResolution::Answered { index, answer } => {
                assert_eq!(index, 1);
                assert_eq!(answer, "Allow");
            }
            _ => panic!("expected Answered"),
        }
        assert_eq!(shown.lock().unwrap().last().unwrap().id, id2);
        assert_eq!(shown.lock().unwrap().last().unwrap().queue_remaining, 1);

        // Expire #2 -> timeout notification and advance to #3
        assert!(broker.expire(id2, "timeout"));
        assert!(matches!(
            rx2.try_recv().unwrap(),
            AskResolution::Cancelled { ref reason } if reason == "timeout"
        ));
        assert_eq!(cancelled.lock().unwrap().last().unwrap().id, id2);
        assert_eq!(shown.lock().unwrap().last().unwrap().id, id3);

        // Cancel remaining (#3) when disabled
        broker.cancel_all("disabled");
        assert!(matches!(
            rx3.try_recv().unwrap(),
            AskResolution::Cancelled { ref reason } if reason == "disabled"
        ));

        // 3) Hook CLI formatting for PermissionRequest & PreToolUse (allow / deny / fail-safe timeout)
        let pr_in = json!({
            "hook_event_name": "PermissionRequest",
            "tool_name": "Bash",
            "tool_input": { "command": "git push origin main" }
        });
        let req_zh = build_hook_ask_request(&pr_in, Some("Claude Code"), None, "zh-CN", 45_000);
        assert_eq!(req_zh["source"], json!("Claude Code · Bash"));
        assert_eq!(req_zh["detail"], json!("git push origin main"));
        assert_eq!(req_zh["options"], json!(["拒绝", "允许"]));
        assert_eq!(req_zh["primaryIndex"], json!(1));

        let allow_out: Value = serde_json::from_str(&format_hook_ask_stdout(
            &pr_in,
            Some(&json!({ "ok": true, "id": 1, "index": 1, "answer": "允许" })),
        ))
        .unwrap();
        assert_eq!(allow_out["hookSpecificOutput"]["hookEventName"], json!("PermissionRequest"));
        assert_eq!(allow_out["hookSpecificOutput"]["decision"]["behavior"], json!("allow"));

        let deny_out: Value = serde_json::from_str(&format_hook_ask_stdout(
            &pr_in,
            Some(&json!({ "ok": true, "id": 1, "index": 0, "answer": "拒绝" })),
        ))
        .unwrap();
        assert_eq!(deny_out["hookSpecificOutput"]["decision"]["behavior"], json!("deny"));

        // Timeout or disabled MUST emit {} (fail-safe fallback to terminal prompt)
        assert_eq!(
            format_hook_ask_stdout(&pr_in, Some(&json!({ "ok": false, "timeout": true }))),
            "{}"
        );
        assert_eq!(
            format_hook_ask_stdout(&pr_in, Some(&json!({ "ok": false, "disabled": true }))),
            "{}"
        );
        assert_eq!(format_hook_ask_stdout(&pr_in, None), "{}");

        let pre_in = json!({ "hook_event_name": "PreToolUse", "tool_name": "Bash" });
        let pre_deny: Value = serde_json::from_str(&format_hook_ask_stdout(
            &pre_in,
            Some(&json!({ "ok": true, "id": 2, "index": 0, "answer": "Deny" })),
        ))
        .unwrap();
        assert_eq!(pre_deny["hookSpecificOutput"]["permissionDecision"], json!("deny"));
    }

    #[test]
    fn issue_250_thinking_lifecycle_split_and_think_action() {
        // 1) Prompt-start hooks default to `thinking` + `auto_type: false`
        for (key, ev_name, source) in [
            ("hook_event_name", "UserPromptSubmit", Some("Claude")),
            ("hookEventName", "PreInvocation", Some("Antigravity")),
            ("hook_event_name", "BeforeSubmitPrompt", Some("Cursor")),
            ("agent_action_name", "pre_user_prompt", Some("Windsurf")),
            ("hook_event_name", "BeforeAgent", Some("Gemini")),
        ] {
            let mut map = serde_json::Map::new();
            map.insert(key.to_string(), json!(ev_name));
            let ev = parse_hook_payload(&Value::Object(map), source, None, None).unwrap();
            assert_eq!(ev.status.as_deref(), Some("thinking"), "{ev_name} must map to thinking");
            assert_eq!(ev.text.as_deref(), Some("思考中…"), "{ev_name} default text");
            assert_eq!(ev.auto_type, Some(false), "{ev_name} must not auto-type by default");
        }

        // Explicit `autoType: true` override is still respected
        let ev_override = parse_hook_payload(
            &json!({ "hook_event_name": "UserPromptSubmit", "autoType": true }),
            Some("Claude"),
            None,
            None,
        )
        .unwrap();
        assert_eq!(ev_override.status.as_deref(), Some("thinking"));
        assert_eq!(ev_override.auto_type, Some(true));

        // 2) PostToolUse / AfterTool split by client PreToolUse capability
        for client in ["Claude", "Codex", "WorkBuddy", "千问", "Gemini", "DeepSeek"] {
            let ev = parse_hook_payload(
                &json!({
                    "hook_event_name": "PostToolUse",
                    "tool_name": "Edit",
                    "error": ""
                }),
                Some(client),
                None,
                None,
            )
            .unwrap();
            assert_eq!(ev.status.as_deref(), Some("thinking"), "{client} PostToolUse -> thinking");
            assert_eq!(ev.text.as_deref(), Some("整理结果中…"), "{client} PostToolUse text");
            assert_eq!(ev.auto_type, Some(false), "{client} PostToolUse auto_type=false");
        }

        // Clients that intentionally omit PreToolUse stay `working` + `auto_type: true`
        for client in ["Cursor", "Antigravity", "Copilot"] {
            let ev = parse_hook_payload(
                &json!({
                    "hook_event_name": "PostToolUse",
                    "tool_name": "edit_file",
                    "error": ""
                }),
                Some(client),
                None,
                None,
            )
            .unwrap();
            assert_eq!(ev.status.as_deref(), Some("working"), "{client} PostToolUse -> working");
            assert_eq!(ev.text.as_deref(), Some("写代码中…"), "{client} PostToolUse tool label");
            assert_eq!(ev.auto_type, Some(true), "{client} PostToolUse auto_type=true");
        }

        // PostToolUse with error STILL returns error even for Claude
        let ev_err = parse_hook_payload(
            &json!({
                "hook_event_name": "PostToolUse",
                "tool_name": "Bash",
                "error": "command failed"
            }),
            Some("Claude"),
            None,
            None,
        )
        .unwrap();
        assert_eq!(ev_err.status.as_deref(), Some("error"));

        // 3) `"think"` & `"thinking"` actions normalize to `"think"` and appear in trigger_action schema
        assert_eq!(normalize_action("think"), Some("think"));
        assert_eq!(normalize_action("thinking"), Some("think"));
        let ev_act = parse_hook_payload(&json!({ "action": "thinking" }), Some("MCP"), None, None).unwrap();
        assert_eq!(ev_act.kind, "action");
        assert_eq!(ev_act.action.as_deref(), Some("think"));

        let tools = tool_definitions();
        let trig = tools
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == "trigger_action")
            .unwrap();
        let actions: Vec<&str> = trig["inputSchema"]["properties"]["action"]["enum"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert!(actions.contains(&"think"), "trigger_action enum must include 'think'");
    }
}
