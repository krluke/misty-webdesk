use serde_json::{json, Value};
use std::{
    fs,
    io::{BufRead, BufReader},
    sync::{Arc, Mutex},
    time::Duration,
};

#[derive(Clone)]
pub struct BridgeConfig {
    pub base: String,
    pub token: String,
}

impl std::fmt::Debug for BridgeConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BridgeConfig")
            .field("base", &self.base)
            .field("token", &"<redacted>")
            .finish()
    }
}

impl BridgeConfig {
    pub fn from_env() -> Result<Self, String> {
        let base = if let Ok(url) = std::env::var("MISTY_BRIDGE_URL") {
            let trimmed = url.trim().trim_end_matches('/').to_string();
            if trimmed.is_empty() {
                return Err("MISTY_BRIDGE_URL is empty".into());
            }
            trimmed
        } else {
            let port = std::env::var("MISTY_BRIDGE_PORT")
                .ok()
                .filter(|p| !p.trim().is_empty())
                .unwrap_or_else(|| "3939".into());
            format!("http://127.0.0.1:{}", port.trim())
        };
        let token = if let Ok(t) = std::env::var("MISTY_BRIDGE_TOKEN") {
            if !t.is_empty() {
                t
            } else {
                read_token_file()?
            }
        } else {
            read_token_file()?
        };
        Ok(Self { base, token })
    }

    pub fn ui_url(&self, path: &str) -> String {
        format!("{}{}", self.base, path)
    }
}

fn read_token_file() -> Result<String, String> {
    let runtime_dir = std::env::var("XDG_RUNTIME_DIR")
        .map_err(|_| "MISTY_BRIDGE_TOKEN is unset and XDG_RUNTIME_DIR is unavailable".to_string())?;
    let path = std::path::Path::new(&runtime_dir).join("misty-bridge-token");
    let text = fs::read_to_string(&path)
        .map_err(|e| format!("cannot read bridge token {}: {e}", path.display()))?;
    let token = text.trim().to_string();
    if token.is_empty() {
        return Err(format!("bridge token file {} is empty", path.display()));
    }
    Ok(token)
}

#[derive(Debug, Clone)]
pub struct BridgeError {
    pub status: Option<u16>,
    pub message: String,
}

impl std::fmt::Display for BridgeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.status {
            Some(code) => write!(f, "bridge HTTP {code}: {}", self.message),
            None => write!(f, "bridge error: {}", self.message),
        }
    }
}

#[derive(Clone)]
pub struct BridgeClient {
    cfg: BridgeConfig,
    agent: ureq::Agent,
    sse_agent: ureq::Agent,
}

impl BridgeClient {
    pub fn new(cfg: BridgeConfig) -> Self {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_millis(800))
            .timeout_read(Duration::from_secs(5))
            .build();
        // SSE sends a ping comment every 15s. Keep a little headroom before
        // treating a quiet stream as disconnected.
        let sse_agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_millis(800))
            .timeout_read(Duration::from_secs(35))
            .build();
        Self {
            cfg,
            agent,
            sse_agent,
        }
    }

    pub fn ui_url(&self, path: &str) -> String {
        self.cfg.ui_url(path)
    }

    pub fn get_public_text(&self, url: &str) -> Result<String, BridgeError> {
        let response = self
            .agent
            .get(url)
            .call()
            .map_err(|e| bridge_error(e, "GET public URL failed"))?;
        response
            .into_string()
            .map_err(|e| BridgeError {
                status: None,
                message: format!("read body: {e}"),
            })
    }

    pub fn get_json(&self, path: &str) -> Result<Value, BridgeError> {
        let url = format!("{}{}", self.cfg.base, path);
        let response = self
            .agent
            .get(&url)
            .set("X-Misty-Token", &self.cfg.token)
            .call()
            .map_err(|e| bridge_error(e, &format!("GET {path} failed")))?;
        let text = response.into_string().map_err(|e| BridgeError {
            status: None,
            message: format!("GET {path} body: {e}"),
        })?;
        serde_json::from_str(&text).map_err(|e| BridgeError {
            status: None,
            message: format!("GET {path} invalid JSON: {e}"),
        })
    }

    pub fn post_json(&self, path: &str, body: &Value) -> Result<Value, BridgeError> {
        let url = format!("{}{}", self.cfg.base, path);
        let response = self
            .agent
            .post(&url)
            .set("X-Misty-Token", &self.cfg.token)
            .set("Content-Type", "application/json")
            .send_string(&body.to_string())
            .map_err(|e| bridge_error(e, &format!("POST {path} failed")))?;
        let text = response.into_string().map_err(|e| BridgeError {
            status: None,
            message: format!("POST {path} body: {e}"),
        })?;
        if text.trim().is_empty() {
            return Ok(json!({ "ok": true }));
        }
        serde_json::from_str(&text).map_err(|e| BridgeError {
            status: None,
            message: format!("POST {path} invalid JSON: {e}"),
        })
    }

    /// Blocking SSE reader. Returns when the stream ends or errors.
    pub fn stream_events<F: FnMut(Value)>(&self, mut on_event: F) -> Result<(), BridgeError> {
        let url = format!("{}/events", self.cfg.base);
        let response = self
            .sse_agent
            .get(&url)
            .set("X-Misty-Token", &self.cfg.token)
            .set("Accept", "text/event-stream")
            .call()
            .map_err(|e| bridge_error(e, "GET /events failed"))?;
        on_event(json!({ "type": "bridge-connected" }));
        let reader = response.into_reader();
        let mut reader = BufReader::new(reader);
        let mut line = String::new();
        loop {
            line.clear();
            let n = reader.read_line(&mut line).map_err(|e| BridgeError {
                status: None,
                message: format!("SSE read: {e}"),
            })?;
            if n == 0 {
                return Ok(());
            }
            if let Some(data) = line.strip_prefix("data:") {
                let data = data.trim();
                if let Ok(value) = serde_json::from_str::<Value>(data) {
                    on_event(value);
                }
            }
        }
    }
}

fn record_err(error: &mut Option<String>, result: &Result<Value, BridgeError>, name: &str) {
    if let Err(e) = result {
        if error.is_none() {
            *error = Some(format!("{name}: {e}"));
        }
    }
}

fn bridge_error(err: ureq::Error, context: &str) -> BridgeError {
    match err {
        ureq::Error::Status(code, response) => {
            let body = response.into_string().unwrap_or_default();
            BridgeError {
                status: Some(code),
                message: format!("{context}: {}", body.trim()),
            }
        }
        ureq::Error::Transport(t) => BridgeError {
            status: None,
            message: format!("{context}: {t}"),
        },
    }
}

#[derive(Debug, Default)]
struct MirrorInner {
    version: Value,
    templates: Value,
    windows: Value,
    outputs: Value,
    state: Value,
    theme: Value,
    apps: Value,
    template_state: Value,
    cpu: Value,
    memory: Value,
    connected: bool,
    generation: u64,
    stats_serial: u64,
    last_error: Option<String>,
}

#[derive(Clone, Default)]
pub struct Mirror {
    inner: Arc<Mutex<MirrorInner>>,
}

impl Mirror {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(MirrorInner {
                version: json!({ "api": "0", "apiVersion": "0.0.0", "compositor": "unknown" }),
                templates: json!({ "templates": [], "active": null, "items": [] }),
                windows: json!([]),
                outputs: json!([]),
                state: json!({}),
                theme: json!({}),
                apps: json!([]),
                template_state: json!({ "template": null, "revision": 0, "state": null }),
                cpu: json!({}),
                memory: json!({}),
                connected: false,
                generation: 0,
                stats_serial: 0,
                last_error: None,
            })),
        }
    }

    pub fn generation(&self) -> u64 {
        self.inner.lock().map(|g| g.generation).unwrap_or(0)
    }

    pub fn stats_serial(&self) -> u64 {
        self.inner.lock().map(|g| g.stats_serial).unwrap_or(0)
    }

    /// Snapshot for the lightweight `stats.reset` push channel.
    pub fn stats_snapshot(&self) -> Value {
        match self.inner.lock() {
            Ok(g) => json!({ "cpu": g.cpu, "memory": g.memory }),
            Err(_) => json!({}),
        }
    }

    /// Small state summary used by native (non-WebKit) background surfaces:
    /// `(generation, active workspace, window count, active window title)`.
    pub fn background_status(&self) -> (u64, u32, usize, Option<String>) {
        let Ok(g) = self.inner.lock() else {
            return (0, 0, 0, None);
        };
        let workspace = g
            .state
            .get("workspace")
            .and_then(Value::as_u64)
            .unwrap_or(0) as u32;
        let windows = g.windows.as_array().map(Vec::as_slice).unwrap_or(&[]);
        let active_title = windows
            .iter()
            .find(|w| w.get("active").and_then(Value::as_bool) == Some(true))
            .and_then(|w| w.get("title").and_then(Value::as_str))
            .filter(|t| !t.is_empty())
            .map(str::to_string);
        (g.generation, workspace, windows.len(), active_title)
    }

    pub fn set_connected(&self, connected: bool, error: Option<String>) {
        if let Ok(mut g) = self.inner.lock() {
            let changed = g.connected != connected;
            g.connected = connected;
            g.last_error = error;
            if changed {
                g.generation = g.generation.wrapping_add(1);
            }
        }
    }

    pub fn refresh_full(&self, client: &BridgeClient) {
        let version = client.get_json("/api/version");
        let templates = client.get_json("/api/templates");
        let windows = client.get_json("/api/windows");
        let outputs = client.get_json("/api/outputs");
        let state = client.get_json("/api/state");
        let theme = client.get_json("/api/theme");
        let apps = client.get_json("/api/apps");
        let template_state = client.get_json("/api/template/state");
        let cpu = client.get_json("/api/stats/cpu");
        let memory = client.get_json("/api/stats/memory");

        let mut error: Option<String> = None;
        record_err(&mut error, &version, "version");
        record_err(&mut error, &templates, "templates");
        record_err(&mut error, &windows, "windows");
        record_err(&mut error, &outputs, "outputs");
        record_err(&mut error, &state, "state");
        record_err(&mut error, &theme, "theme");
        record_err(&mut error, &apps, "apps");
        record_err(&mut error, &template_state, "template state");
        record_err(&mut error, &cpu, "cpu");
        record_err(&mut error, &memory, "memory");

        let version_ok = version
            .as_ref()
            .is_ok_and(|v| v.get("api").and_then(Value::as_str) == Some("1"));
        if !version_ok {
            if let Ok(v) = &version {
                if error.is_none() {
                    error = Some(format!(
                        "unsupported Misty API: {}",
                        v.get("api").and_then(Value::as_str).unwrap_or("missing")
                    ));
                }
            }
        }
        let required_ok = version_ok && windows.is_ok() && outputs.is_ok() && state.is_ok();
        if let Ok(mut g) = self.inner.lock() {
            if let Ok(v) = version {
                if version_ok {
                    g.version = v;
                }
            }
            if let Ok(v) = templates {
                g.templates = v;
            }
            if let Ok(v) = windows {
                g.windows = v;
            }
            if let Ok(v) = outputs {
                g.outputs = v;
            }
            if let Ok(v) = state {
                g.state = v;
            }
            if let Ok(v) = theme {
                g.theme = v;
            }
            if let Ok(v) = apps {
                g.apps = v;
            }
            if let Ok(v) = template_state {
                g.template_state = v;
            }
            if let Ok(v) = cpu {
                g.cpu = v;
            }
            if let Ok(v) = memory {
                g.memory = v;
            }
            g.connected = required_ok;
            g.last_error = if required_ok { None } else { error };
            g.generation = g.generation.wrapping_add(1);
        }
    }

    /// Apply one fetched state section, bumping `generation` only when its
    /// content actually changed (or bridge connectivity/error state changed).
    fn apply_section<F>(&self, section: &str, result: Result<Value, BridgeError>, apply: F)
    where
        F: FnOnce(&mut MirrorInner, Value) -> bool,
    {
        let Ok(mut g) = self.inner.lock() else {
            return;
        };
        match result {
            Ok(value) => {
                let changed = apply(&mut g, value);
                let recovered = !g.connected || g.last_error.is_some();
                g.connected = true;
                g.last_error = None;
                if changed || recovered {
                    g.generation = g.generation.wrapping_add(1);
                }
            }
            Err(err) => {
                let message = format!("{section}: {err}");
                let changed = g.connected || g.last_error.as_deref() != Some(message.as_str());
                g.connected = false;
                g.last_error = Some(message);
                if changed {
                    g.generation = g.generation.wrapping_add(1);
                }
            }
        }
    }

    pub fn refresh_windows(&self, client: &BridgeClient) {
        let result = client.get_json("/api/windows");
        self.apply_section("windows", result, |g, value| {
            if g.windows == value {
                false
            } else {
                g.windows = value;
                true
            }
        });
    }

    pub fn refresh_outputs(&self, client: &BridgeClient) {
        let result = client.get_json("/api/outputs");
        self.apply_section("outputs", result, |g, value| {
            if g.outputs == value {
                false
            } else {
                g.outputs = value;
                true
            }
        });
    }

    pub fn refresh_state(&self, client: &BridgeClient) {
        let result = client.get_json("/api/state");
        self.apply_section("state", result, |g, value| {
            if g.state == value {
                false
            } else {
                g.state = value;
                true
            }
        });
    }

    pub fn refresh_theme(&self, client: &BridgeClient) {
        let result = client.get_json("/api/theme");
        self.apply_section("theme", result, |g, value| {
            if g.theme == value {
                false
            } else {
                g.theme = value;
                true
            }
        });
    }

    pub fn refresh_template_state(&self, client: &BridgeClient) {
        let result = client.get_json("/api/template/state");
        self.apply_section("template state", result, |g, value| {
            if g.template_state == value {
                false
            } else {
                g.template_state = value;
                true
            }
        });
    }

    /// Update template state directly from the SSE `template-state` event so
    /// no extra HTTP round-trip is needed.
    ///
    /// The same event is forwarded to WebViews as the lightweight
    /// `template.state` message. Do not bump `generation` here: `broadcast_state`
    /// would otherwise send a full `state.reset` snapshot (windows/outputs/etc.)
    /// for every template transition, duplicating the event and evaluating an
    /// extra full-page JS payload on the animation critical path.
    pub fn set_template_state_from_event(&self, event: &Value) {
        let value = json!({
            "template": event.get("template").cloned().unwrap_or(Value::Null),
            "revision": event.get("revision").cloned().unwrap_or(json!(0)),
            "state": event.get("state").cloned().unwrap_or(Value::Null),
        });
        if let Ok(mut g) = self.inner.lock() {
            g.template_state = value;
        }
    }

    pub fn refresh_stats(&self, client: &BridgeClient) {
        let cpu = client.get_json("/api/stats/cpu");
        let memory = client.get_json("/api/stats/memory");
        if let Ok(mut g) = self.inner.lock() {
            let mut changed = false;
            if let Ok(v) = cpu {
                if g.cpu != v {
                    g.cpu = v;
                    changed = true;
                }
            }
            if let Ok(v) = memory {
                if g.memory != v {
                    g.memory = v;
                    changed = true;
                }
            }
            if changed {
                g.stats_serial = g.stats_serial.wrapping_add(1);
            }
        }
    }

    pub fn host_info(&self, surface_id: &str) -> Value {
        let g = self.inner.lock().ok();
        let (connected, error) = g
            .as_ref()
            .map(|g| (g.connected, g.last_error.clone()))
            .unwrap_or((false, None));
        json!({
            "version": env!("CARGO_PKG_VERSION"),
            "surfaceId": surface_id,
            "bridge": if connected { "connected" } else { "disconnected" },
            "engine": "webkitgtk",
            "error": error,
        })
    }

    pub fn snapshot(&self, surface_id: &str) -> Value {
        let g = match self.inner.lock() {
            Ok(g) => g,
            Err(_) => return json!({}),
        };
        let connected = g.connected;
        let last_error = g.last_error.clone();
        let active_name = g.templates.get("active").cloned().unwrap_or(Value::Null);
        let active_dir = active_name
            .as_str()
            .and_then(|name| {
                g.templates
                    .get("items")
                    .and_then(Value::as_array)
                    .and_then(|items| {
                        items
                            .iter()
                            .find(|item| item.get("name").and_then(Value::as_str) == Some(name))
                            .and_then(|item| item.get("dir"))
                            .cloned()
                    })
            })
            .unwrap_or(Value::Null);
        let active = g.state.get("workspace").and_then(Value::as_u64).unwrap_or(0);
        let mut used: Vec<u64> = vec![active];
        if let Some(windows) = g.windows.as_array() {
            for w in windows {
                if let Some(ws) = w.get("workspace").and_then(Value::as_u64) {
                    if !used.contains(&ws) {
                        used.push(ws);
                    }
                }
            }
        }
        used.sort_unstable();
        let reduced_motion = g
            .state
            .get("animation")
            .and_then(|a| a.get("reduceMotion"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let easing = g
            .state
            .get("animation")
            .and_then(|a| a.get("easing"))
            .cloned()
            .unwrap_or(Value::Null);
        let workspaces = json!({
            "indices": (0..10).collect::<Vec<u64>>(),
            "active": active,
            "used": used,
        });
        json!({
            "protocolVersion": 1,
            "compositor": g.version,
            "activeTemplate": { "name": active_name, "dir": active_dir },
            "windows": g.windows,
            "outputs": g.outputs,
            "workspaces": workspaces,
            "theme": g.theme,
            "motion": {
                "reducedMotion": reduced_motion,
                "animationsEnabled": !reduced_motion,
                "durationMs": Value::Null,
                "easing": easing,
            },
            "template": g.template_state,
            "apps": g.apps,
            "stats": {
                "cpu": g.cpu,
                "memory": g.memory,
            },
            "host": {
                "version": env!("CARGO_PKG_VERSION"),
                "surfaceId": surface_id,
                "bridge": if connected { "connected" } else { "disconnected" },
                "engine": "webkitgtk",
                "error": last_error,
            },
        })
    }
}

#[cfg(test)]
mod mirror_tests {
    use super::{BridgeError, Mirror};
    use serde_json::json;

    #[test]
    fn section_updates_only_bump_generation_on_change() {
        let mirror = Mirror::new();
        mirror.set_connected(true, None);
        let start = mirror.generation();

        mirror.apply_section("windows", Ok(json!([])), |g, value| {
            if g.windows == value {
                false
            } else {
                g.windows = value;
                true
            }
        });
        assert_eq!(mirror.generation(), start);

        mirror.apply_section("windows", Ok(json!([{ "id": 1 }])), |g, value| {
            if g.windows == value {
                false
            } else {
                g.windows = value;
                true
            }
        });
        assert_eq!(mirror.generation(), start + 1);

        mirror.apply_section("windows", Ok(json!([{ "id": 1 }])), |g, value| {
            if g.windows == value {
                false
            } else {
                g.windows = value;
                true
            }
        });
        assert_eq!(mirror.generation(), start + 1);
    }

    #[test]
    fn template_state_event_updates_snapshot_without_bumping_generation() {
        let mirror = Mirror::new();
        mirror.set_connected(true, None);
        let start = mirror.generation();
        mirror.set_template_state_from_event(&json!({
            "type": "template-state",
            "template": "compositor",
            "revision": 7,
            "state": { "activeWorkspace": 2 }
        }));
        assert_eq!(mirror.generation(), start);
        let snapshot = mirror.snapshot("desk");
        assert_eq!(snapshot["template"]["template"], "compositor");
        assert_eq!(snapshot["template"]["revision"], 7);
        assert_eq!(snapshot["template"]["state"]["activeWorkspace"], 2);
    }

    #[test]
    fn section_errors_and_recovery_affect_connectivity() {
        let mirror = Mirror::new();
        let start = mirror.generation();
        mirror.apply_section(
            "state",
            Err(BridgeError {
                status: None,
                message: "offline".into(),
            }),
            |g, value| {
                g.state = value;
                true
            },
        );
        assert_eq!(mirror.generation(), start + 1);

        mirror.apply_section("state", Ok(json!({ "workspace": 1 })), |g, value| {
            if g.state == value {
                false
            } else {
                g.state = value;
                true
            }
        });
        assert_eq!(mirror.generation(), start + 2);
        let snapshot = mirror.snapshot("panel");
        assert_eq!(snapshot["workspaces"]["active"], 1);
        assert_eq!(snapshot["host"]["bridge"], "connected");
    }
}
