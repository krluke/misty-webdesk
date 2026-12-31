mod bridge;
mod manifest;

use bridge::{BridgeClient, BridgeConfig, BridgeError, Mirror};
use gtk4 as gtk;
use gtk4_layer_shell::LayerShell;
use gtk::cairo::{
    Context as CairoContext, FontSlant, FontWeight, LinearGradient, RadialGradient,
};
use manifest::{
    derive_ui_base, parse_hex_color, resolve_page_url, KeyboardKind, Manifest, PointerInput,
    ProviderFormat, ProviderKind, ProviderSpec, SurfaceEngine, SurfaceSpec,
};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    collections::HashMap,
    env,
    fs::{self, File},
    io::Read,
    path::PathBuf,
    process::{Command, Stdio},
    rc::{Rc, Weak},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use url::Url;
use webkit6::{
    gio::prelude::ListModelExt, glib, prelude::*, LoadEvent, NetworkSession, Settings,
    UserContentInjectedFrames, UserContentManager, UserScript, UserScriptInjectionTime, WebView,
};

const BOOTSTRAP_JS: &str = include_str!("bootstrap.js");
const PRODUCTION_CSP: &str = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; media-src 'self'; object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MAX_PAGE_MESSAGE: usize = 64 * 1024;
const MAX_TEMPLATE_PAYLOAD: usize = 256 * 1024;
const MAX_PROVIDER_BYTES: usize = 64 * 1024;
const RATE_LIMIT_BURST: u32 = 30;
const RATE_LIMIT_PER_SEC: f64 = 30.0;
const MAX_WINDOW_COORD: i64 = 1_000_000;
const MAX_WINDOW_SIZE: i64 = 32_768;

#[derive(Debug, Clone)]
struct HostError {
    code: &'static str,
    message: String,
}

impl HostError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn to_json(&self) -> Value {
        json!({ "code": self.code, "message": self.message })
    }
}

impl From<BridgeError> for HostError {
    fn from(err: BridgeError) -> Self {
        let code = match err.status {
            Some(403) => "forbidden",
            Some(404) => "not-found",
            Some(429) => "rate-limited",
            Some(503) => "unavailable",
            Some(400 | 413 | 422) => "invalid-params",
            _ => "internal",
        };
        Self::new(code, err.message)
    }
}

#[derive(Debug)]
struct CommandJob {
    view_id: u64,
    request_id: Value,
    method: String,
    params: Value,
}

struct CommandReply {
    view_id: u64,
    request_id: Value,
    result: Result<Value, HostError>,
}

#[derive(Default)]
struct ProviderStoreInner {
    providers: serde_json::Map<String, Value>,
    generation: u64,
}

#[derive(Clone, Default)]
struct ProviderStore {
    inner: Arc<Mutex<ProviderStoreInner>>,
}

impl ProviderStore {
    fn new(specs: &[ProviderSpec]) -> Self {
        let mut providers = serde_json::Map::new();
        for spec in specs {
            providers.insert(
                spec.id.clone(),
                provider_entry(spec, "pending", Value::Null, None, None),
            );
        }
        Self {
            inner: Arc::new(Mutex::new(ProviderStoreInner {
                providers,
                generation: 0,
            })),
        }
    }

    fn generation(&self) -> u64 {
        self.inner.lock().map(|inner| inner.generation).unwrap_or(0)
    }

    fn update(&self, spec: &ProviderSpec, result: Result<Value, String>) -> bool {
        let (status, value, error) = match result {
            Ok(value) => ("ok", value, None),
            Err(message) => ("error", Value::Null, Some(message)),
        };
        let error_json = error
            .clone()
            .map(Value::String)
            .unwrap_or(Value::Null);
        if let Ok(mut inner) = self.inner.lock() {
            if let Some(existing) = inner.providers.get(&spec.id) {
                if existing.get("status").and_then(Value::as_str) == Some(status)
                    && existing.get("value") == Some(&value)
                    && existing.get("error") == Some(&error_json)
                {
                    return false;
                }
            }
            inner.providers.insert(
                spec.id.clone(),
                provider_entry(spec, status, value, error, Some(now_unix_ms())),
            );
            inner.generation = inner.generation.wrapping_add(1);
            return true;
        }
        false
    }

    fn snapshot(&self) -> Value {
        self.inner
            .lock()
            .map(|inner| Value::Object(inner.providers.clone()))
            .unwrap_or_else(|_| json!({}))
    }

    fn list(&self) -> Vec<Value> {
        self.inner
            .lock()
            .map(|inner| inner.providers.values().cloned().collect())
            .unwrap_or_default()
    }

    fn get(&self, id: &str) -> Option<Value> {
        self.inner
            .lock()
            .ok()
            .and_then(|inner| inner.providers.get(id).cloned())
    }
}

fn webkit_profile_paths() -> (PathBuf, PathBuf) {
    let home = env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let state_base = env::var_os("XDG_STATE_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .unwrap_or_else(|| home.join(".local/state"));
    let cache_base = env::var_os("XDG_CACHE_HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .unwrap_or_else(|| home.join(".cache"));
    (
        state_base.join("misty-webdesk/webkit-data"),
        cache_base.join("misty-webdesk/webkit-cache"),
    )
}

fn create_network_session() -> NetworkSession {
    let (data_dir, cache_dir) = webkit_profile_paths();
    if let Err(err) = fs::create_dir_all(&data_dir).and_then(|_| fs::create_dir_all(&cache_dir)) {
        eprintln!(
            "webdesk-host: cannot create WebKit profile directories: {err}; using ephemeral session"
        );
        return NetworkSession::new_ephemeral();
    }
    let session = NetworkSession::new(
        Some(data_dir.to_string_lossy().as_ref()),
        Some(cache_dir.to_string_lossy().as_ref()),
    );
    session.connect_download_started(|_session, download| {
        eprintln!("webdesk-host: blocked download");
        download.cancel();
    });
    eprintln!(
        "webdesk-host: WebKit profile data={} cache={}",
        data_dir.display(),
        cache_dir.display()
    );
    session
}

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn provider_entry(
    spec: &ProviderSpec,
    status: &str,
    value: Value,
    error: Option<String>,
    updated_at_ms: Option<u64>,
) -> Value {
    json!({
        "id": spec.id,
        "kind": spec.kind.as_str(),
        "format": spec.format.as_str(),
        "intervalMs": spec.interval_ms,
        "status": status,
        "value": value,
        "error": error,
        "updatedAtMs": updated_at_ms,
    })
}

fn parse_provider_output(format: ProviderFormat, bytes: &[u8]) -> Result<Value, String> {
    let text = String::from_utf8(bytes.to_vec())
        .map_err(|_| "provider output is not valid UTF-8".to_string())?;
    match format {
        ProviderFormat::Json => serde_json::from_str(text.trim())
            .map_err(|err| format!("provider output is not valid JSON: {err}")),
        ProviderFormat::Text => Ok(Value::String(
            text.trim_end_matches(['\r', '\n']).to_string(),
        )),
    }
}

fn read_provider_limited<R: Read>(reader: R) -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    reader
        .take((MAX_PROVIDER_BYTES + 1) as u64)
        .read_to_end(&mut buf)
        .map_err(|err| format!("read provider data: {err}"))?;
    if buf.len() > MAX_PROVIDER_BYTES {
        return Err(format!(
            "provider output exceeds {MAX_PROVIDER_BYTES} bytes"
        ));
    }
    Ok(buf)
}

fn execute_provider(spec: &ProviderSpec) -> Result<Value, String> {
    match spec.kind {
        ProviderKind::File => {
            let path = spec
                .path
                .as_deref()
                .ok_or_else(|| "file provider is missing path".to_string())?;
            let file = File::open(path).map_err(|err| format!("open provider file: {err}"))?;
            let bytes = read_provider_limited(file)?;
            parse_provider_output(spec.format, &bytes)
        }
        ProviderKind::Command => {
            let argv = spec
                .command
                .as_deref()
                .filter(|argv| !argv.is_empty())
                .ok_or_else(|| "command provider is missing command argv".to_string())?;
            let mut child = Command::new(&argv[0])
                .args(&argv[1..])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|err| format!("spawn provider command {:?}: {err}", argv[0]))?;
            let stdout = child
                .stdout
                .take()
                .ok_or_else(|| "provider command stdout unavailable".to_string())?;
            let reader = thread::spawn(move || read_provider_limited(stdout));
            let deadline = Instant::now() + Duration::from_millis(spec.timeout_ms);
            let status = loop {
                match child.try_wait() {
                    Ok(Some(status)) => break Some(status),
                    Ok(None) => {
                        if Instant::now() >= deadline {
                            let _ = child.kill();
                            let _ = child.wait();
                            break None;
                        }
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(err) => {
                        let _ = child.kill();
                        let _ = child.wait();
                        let _ = reader.join();
                        return Err(format!("wait for provider command: {err}"));
                    }
                }
            };
            let bytes = reader
                .join()
                .map_err(|_| "provider stdout reader panicked".to_string())??;
            match status {
                Some(status) if status.success() => parse_provider_output(spec.format, &bytes),
                Some(status) => {
                    let detail = status
                        .code()
                        .map(|code| format!("status {code}"))
                        .unwrap_or_else(|| "signal".to_string());
                    Err(format!("provider command exited with {detail}"))
                }
                None => Err(format!(
                    "provider command timed out after {} ms",
                    spec.timeout_ms
                )),
            }
        }
    }
}

fn spawn_provider_threads(specs: Vec<ProviderSpec>, store: ProviderStore) {
    for spec in specs {
        let store = store.clone();
        thread::spawn(move || loop {
            let result = execute_provider(&spec);
            let changed = store.update(&spec, result.clone());
            if changed {
                if let Err(err) = result {
                    eprintln!("webdesk-host: provider {:?} error: {err}", spec.id);
                }
                wake_host_main();
            }
            thread::sleep(Duration::from_millis(spec.interval_ms));
        });
    }
}

thread_local! {
    /// Main-thread AppState handle used by cross-thread immediate wakeups.
    static HOST_WAKE_RC: RefCell<Option<Rc<RefCell<AppState>>>> = const { RefCell::new(None) };
}

static HOST_WAKE_PENDING: AtomicBool = AtomicBool::new(false);

fn poll_host_once(rc: &Rc<RefCell<AppState>>) {
    poll_worker_replies(rc);
    flush_local_replies(rc);
    refresh_native_backgrounds(rc);
    broadcast_state(rc);
    drain_view_events(rc);
}

/// Wake the GTK main loop immediately after background SSE/provider/worker
/// activity instead of waiting for the 16ms fallback timer. Coalesces bursts
/// so a flood of events only schedules one idle callback.
fn wake_host_main() {
    if HOST_WAKE_PENDING.swap(true, Ordering::AcqRel) {
        return;
    }
    // Schedule asynchronously on the default (GTK main-thread) context at
    // default priority. Unlike `idle_add` (DEFAULT_IDLE priority) this is not
    // starved behind WebKit paint/timeout work while it is animating.
    glib::idle_add_full(glib::Priority::DEFAULT, move || {
        HOST_WAKE_PENDING.store(false, Ordering::Release);
        HOST_WAKE_RC.with(|slot| {
            if let Some(rc) = slot.borrow().clone() {
                poll_host_once(&rc);
            }
        });
        glib::ControlFlow::Break
    });
}

fn snapshot_for(shared: &Shared, surface_id: &str, include_providers: bool) -> Value {
    let mut snapshot = shared.mirror.snapshot(surface_id);
    if let Value::Object(map) = &mut snapshot {
        if include_providers {
            map.insert("providers".into(), shared.providers.snapshot());
        }
        if let Some(template) = map.get_mut("template").and_then(Value::as_object_mut) {
            template.insert("hostTimeMs".into(), json!(now_unix_ms()));
        }
    }
    snapshot
}

struct Shared {
    mirror: Mirror,
    manifest: Manifest,
    providers: ProviderStore,
    ui_base: String,
    cmd_tx: mpsc::Sender<CommandJob>,
    reply_rx: Mutex<mpsc::Receiver<CommandReply>>,
    view_events: Arc<Mutex<Vec<(String, Value)>>>,
}

struct ViewEntry {
    id: u64,
    surface_id: String,
    surface_idx: usize,
    output: String,
    window: gtk::ApplicationWindow,
    webview: WebView,
    initialized: bool,
    hidden: bool,
    hidden_seq: u64,
}

#[derive(Clone)]
struct NativePalette {
    name: String,
    accent: (f64, f64, f64),
    accent2: (f64, f64, f64),
    base: (f64, f64, f64),
    deep: (f64, f64, f64),
    glow_a: (f64, f64, f64),
    glow_b: (f64, f64, f64),
    glow_c: (f64, f64, f64),
}

struct NativeRenderState {
    palettes: Vec<NativePalette>,
    hud: bool,
    word: String,
    transition_ms: f64,
    current_ws: usize,
    previous_ws: usize,
    transition_started: Option<Instant>,
    transition_token: u64,
    windows_count: usize,
    active_title: Option<String>,
    last_generation: u64,
}

struct NativeBackgroundView {
    surface_id: String,
    surface_idx: usize,
    output: String,
    window: gtk::ApplicationWindow,
    area: gtk::DrawingArea,
    state: Rc<RefCell<NativeRenderState>>,
}

struct RateLimit {
    tokens: f64,
    last: Instant,
}

impl RateLimit {
    fn new(now: Instant) -> Self {
        Self {
            tokens: RATE_LIMIT_BURST as f64,
            last: now,
        }
    }

    fn allow(&mut self, now: Instant) -> bool {
        let elapsed = now.saturating_duration_since(self.last).as_secs_f64();
        self.tokens = (self.tokens + elapsed * RATE_LIMIT_PER_SEC).min(RATE_LIMIT_BURST as f64);
        self.last = now;
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

struct AppState {
    shared: Rc<Shared>,
    app: gtk::Application,
    network_session: NetworkSession,
    views: Vec<ViewEntry>,
    native_backgrounds: Vec<NativeBackgroundView>,
    surface_visible: HashMap<String, bool>,
    rate_limits: HashMap<String, RateLimit>,
    next_view_id: u64,
    next_hidden_seq: u64,
    /// Runtime overrides from `surface.setKeyboard` (`host.surface` capability).
    keyboard_overrides: HashMap<String, KeyboardKind>,
    /// Runtime overrides from `surface.setInput` (`host.surface` capability).
    input_overrides: HashMap<String, PointerInput>,
    last_generation: u64,
    last_provider_generation: u64,
    last_stats_serial: u64,
    started: Instant,
    web_process_terminations: HashMap<String, u64>,
    last_web_process_termination: Option<(String, String)>,
    pending_replies: Vec<(u64, Value, Result<Value, HostError>)>,
}

/// Host-side diagnostics exposed to the Web UI (`host.info` / `host.diagnostics`).
fn diagnostics_json(st: &AppState) -> Value {
    let mut surfaces = Vec::new();
    for view in &st.views {
        surfaces.push(json!({
            "id": view.surface_id,
            "output": view.output,
            "initialized": view.initialized,
            "hidden": view.hidden,
        }));
    }
    for bg in &st.native_backgrounds {
        surfaces.push(json!({
            "id": bg.surface_id,
            "output": bg.output,
            "initialized": true,
        }));
    }
    let mut terminations = serde_json::Map::new();
    let mut total = 0u64;
    for (surface, count) in &st.web_process_terminations {
        terminations.insert(surface.clone(), json!(count));
        total += count;
    }
    json!({
        "uptimeSeconds": st.started.elapsed().as_secs(),
        "views": st.views.len() + st.native_backgrounds.len(),
        "nativeViews": st.native_backgrounds.len(),
        "surfaces": surfaces,
        "webProcessTerminations": Value::Object(terminations),
        "totalWebProcessTerminations": total,
        "lastWebProcessTermination": match &st.last_web_process_termination {
            Some((surface, reason)) => json!({ "surface": surface, "reason": reason }),
            None => Value::Null,
        },
    })
}

fn eval_js(webview: &WebView, script: &str) {
    let webview = webview.clone();
    let script = script.to_string();
    // Run asynchronously at default priority; plain idle priority is starved
    // behind paint/timer work while the page is animating, delaying input.
    glib::idle_add_local_full(glib::Priority::DEFAULT, move || {
        webview.evaluate_javascript(
            &script,
            None,
            None,
            None::<&webkit6::gio::Cancellable>,
            move |result| {
                if let Err(err) = result {
                    eprintln!("webdesk-host: evaluate_javascript failed: {err}");
                }
            },
        );
        glib::ControlFlow::Break
    });
}

fn eval_reply(webview: &WebView, request_id: &Value, result: Result<Value, HostError>) {
    let (ok, body) = match result {
        Ok(value) => (true, value),
        Err(err) => (false, err.to_json()),
    };
    let script = format!(
        "window.__webdeskReply({}, {}, {});",
        serde_json::to_string(request_id).unwrap_or_else(|_| "null".into()),
        ok,
        serde_json::to_string(&body).unwrap_or_else(|_| "null".into()),
    );
    eval_js(webview, &script);
}

fn queue_reply(
    rc: &Rc<RefCell<AppState>>,
    view_id: u64,
    request_id: Value,
    result: Result<Value, HostError>,
) {
    rc.borrow_mut()
        .pending_replies
        .push((view_id, request_id, result));
}

fn flush_local_replies(rc: &Rc<RefCell<AppState>>) {
    let replies = std::mem::take(&mut rc.borrow_mut().pending_replies);
    if replies.is_empty() {
        return;
    }
    let st = rc.borrow();
    for (view_id, request_id, result) in replies {
        if let Some(view) = st.views.iter().find(|v| v.id == view_id) {
            eval_reply(&view.webview, &request_id, result);
        }
    }
}

fn poll_worker_replies(rc: &Rc<RefCell<AppState>>) {
    let mut incoming = Vec::new();
    if let Ok(rx) = rc.borrow().shared.reply_rx.lock() {
        while let Ok(reply) = rx.try_recv() {
            incoming.push(reply);
        }
    }
    if incoming.is_empty() {
        return;
    }
    let mut st = rc.borrow_mut();
    for reply in incoming {
        st.pending_replies
            .push((reply.view_id, reply.request_id, reply.result));
    }
}

fn send_init(rc: &Rc<RefCell<AppState>>, view_id: u64) {
    let (pos, surface_idx, output, window, webview) = {
        let st = rc.borrow();
        let Some(pos) = st
            .views
            .iter()
            .position(|v| v.id == view_id && !v.initialized)
        else {
            return;
        };
        let view = &st.views[pos];
        (
            pos,
            view.surface_idx,
            view.output.clone(),
            view.window.clone(),
            view.webview.clone(),
        )
    };
    let (spec, snapshot) = {
        let st = rc.borrow();
        let spec = st.shared.manifest.surfaces[surface_idx].clone();
        let snapshot = snapshot_for(&st.shared, &spec.id, spec.has_capability("providers"));
        (spec, snapshot)
    };
    let scale = window.scale_factor().max(1) as f64;
    let width = {
        let w = webview.width();
        if w > 0 { w } else { spec.width }
    };
    let height = {
        let h = webview.height();
        if h > 0 { h } else { spec.height }
    };
    let surface_info = json!({
        "id": spec.id,
        "output": output,
        "layer": spec.layer.as_str(),
        "width": width,
        "height": height,
        "scale": scale,
        "visible": true,
        "transparent": spec.transparent,
        "input": match spec.input {
            PointerInput::Auto => "auto",
            PointerInput::None => "none",
        },
    });
    rc.borrow_mut().views[pos].initialized = true;
    let script = format!(
        "window.__webdeskInit({}, {});",
        serde_json::to_string(&surface_info).unwrap_or_else(|_| "null".into()),
        serde_json::to_string(&snapshot).unwrap_or_else(|_| "{}".into()),
    );
    eval_js(&webview, &script);
}

fn dispatch_to_view(webview: &WebView, event: &str, payload: &Value) {
    let script = format!(
        "window.__webdeskDispatch({}, {});",
        serde_json::to_string(event).unwrap_or_else(|_| "\"\"".into()),
        serde_json::to_string(payload).unwrap_or_else(|_| "null".into())
    );
    eval_js(webview, &script);
}

fn window_event_payload(kind: &str, event: &Value) -> Option<(&'static str, Value)> {
    if !event.get("id").is_some_and(Value::is_number) {
        return None;
    }
    match kind {
        "window-opened" => Some((
            "windows.opened",
            json!({
                "id": event.get("id").cloned().unwrap_or(Value::Null),
                "title": event.get("title").cloned().unwrap_or(Value::Null),
                "appId": event.get("appId").cloned().unwrap_or(Value::Null),
                "pid": event.get("pid").cloned().unwrap_or(Value::Null),
                "cmd": event.get("cmd").cloned().unwrap_or(Value::Null),
            }),
        )),
        "window-closed" => Some((
            "windows.closed",
            json!({ "id": event.get("id").cloned().unwrap_or(Value::Null) }),
        )),
        "window-updated" => Some((
            "windows.updated",
            json!({
                "id": event.get("id").cloned().unwrap_or(Value::Null),
                "title": event.get("title").cloned().unwrap_or(Value::Null),
                "appId": event.get("appId").cloned().unwrap_or(Value::Null),
                "maximized": event.get("maximized").cloned().unwrap_or(Value::Bool(false)),
                "fullscreen": event.get("fullscreen").cloned().unwrap_or(Value::Bool(false)),
            }),
        )),
        "window-focused" => Some((
            "windows.focused",
            json!({ "id": event.get("id").cloned().unwrap_or(Value::Null) }),
        )),
        _ => None,
    }
}

fn window_transition_event_payload(event: &Value) -> Option<(&'static str, Value)> {
    if !event.get("id").is_some_and(Value::is_number) {
        return None;
    }
    Some((
        "windows.transitionDone",
        json!({
            "id": event.get("id").cloned().unwrap_or(Value::Null),
            "kind": event.get("kind").cloned().unwrap_or(Value::Null),
        }),
    ))
}

/// Forward a template-state SSE event as a lightweight WebView event.
/// `hostTimeMs` lets the page align CSS motion with compositor transitions.
fn template_state_view_payload(event: &Value) -> Value {
    json!({
        "template": event.get("template").cloned().unwrap_or(Value::Null),
        "revision": event.get("revision").cloned().unwrap_or(json!(0)),
        "state": event.get("state").cloned().unwrap_or(Value::Null),
        "hostTimeMs": now_unix_ms(),
    })
}

fn queue_view_event(events: &Mutex<Vec<(String, Value)>>, event: &str, payload: Value) {
    if let Ok(mut queue) = events.lock() {
        if queue.len() >= 64 {
            queue.remove(0);
        }
        queue.push((event.to_string(), payload));
    }
}

fn drain_view_events(rc: &Rc<RefCell<AppState>>) {
    let (events, visible_webviews, all_webviews) = {
        let st = rc.borrow();
        let events: Vec<(String, Value)> = st
            .shared
            .view_events
            .lock()
            .map(|mut queue| queue.drain(..).collect())
            .unwrap_or_default();
        if events.is_empty() {
            return;
        }
        let visible_webviews: Vec<WebView> = st
            .views
            .iter()
            .filter(|v| v.initialized && !v.hidden)
            .map(|v| v.webview.clone())
            .collect();
        // Hidden cached views still receive lightweight template state so a
        // cached surface can observe a state change and call surface.show().
        let all_webviews: Vec<WebView> = st
            .views
            .iter()
            .filter(|v| v.initialized)
            .map(|v| v.webview.clone())
            .collect();
        (events, visible_webviews, all_webviews)
    };
    for (event, payload) in events {
        let targets = if event == "template.state" {
            &all_webviews
        } else {
            &visible_webviews
        };
        for webview in targets {
            dispatch_to_view(webview, &event, &payload);
        }
    }
}

fn send_snapshot_to_view(rc: &Rc<RefCell<AppState>>, view_id: u64) {
    let target = {
        let st = rc.borrow();
        let Some(view) = st.views.iter().find(|v| v.id == view_id) else {
            return;
        };
        let spec = &st.shared.manifest.surfaces[view.surface_idx];
        (
            view.webview.clone(),
            snapshot_for(&st.shared, &view.surface_id, spec.has_capability("providers")),
        )
    };
    let (webview, snapshot) = target;
    dispatch_to_view(&webview, "state.reset", &snapshot);
}

fn broadcast_state(rc: &Rc<RefCell<AppState>>) {
    let (generation, provider_generation, stats_serial) = {
        let st = rc.borrow();
        (
            st.shared.mirror.generation(),
            st.shared.providers.generation(),
            st.shared.mirror.stats_serial(),
        )
    };
    let (targets, gen_changed, provider_changed, stats_changed, shared) = {
        let mut st = rc.borrow_mut();
        let gen_changed = generation != st.last_generation;
        let provider_changed = provider_generation != st.last_provider_generation;
        let stats_changed = stats_serial != st.last_stats_serial;
        if !gen_changed && !provider_changed && !stats_changed {
            return;
        }
        st.last_generation = generation;
        st.last_provider_generation = provider_generation;
        st.last_stats_serial = stats_serial;
        let shared = st.shared.clone();
        let targets: Vec<(String, bool, WebView)> = st
            .views
            .iter()
            .filter(|v| v.initialized && !v.hidden)
            .map(|v| {
                let include_providers = shared.manifest.surfaces[v.surface_idx]
                    .has_capability("providers");
                (v.surface_id.clone(), include_providers, v.webview.clone())
            })
            .collect();
        (targets, gen_changed, provider_changed, stats_changed, shared)
    };

    if gen_changed {
        for (surface_id, include_providers, webview) in targets {
            let snapshot = snapshot_for(&shared, &surface_id, include_providers);
            let script = format!(
                "window.__webdeskDispatch(\"state.reset\", {});",
                serde_json::to_string(&snapshot).unwrap_or_else(|_| "{}".into())
            );
            eval_js(&webview, &script);
        }
        return;
    }

    if provider_changed {
        let providers = shared.providers.snapshot();
        let script = format!(
            "window.__webdeskDispatch(\"providers.reset\", {});",
            serde_json::to_string(&providers).unwrap_or_else(|_| "{}".into())
        );
        for (_, include_providers, webview) in &targets {
            if *include_providers {
                eval_js(webview, &script);
            }
        }
    }

    if stats_changed {
        let stats = shared.mirror.stats_snapshot();
        let script = format!(
            "window.__webdeskDispatch(\"stats.reset\", {});",
            serde_json::to_string(&stats).unwrap_or_else(|_| "{}".into())
        );
        for (_, _, webview) in &targets {
            eval_js(webview, &script);
        }
    }
}

fn raw_monitors() -> Vec<(Option<gtk::gdk::Monitor>, String)> {
    let mut all: Vec<(Option<gtk::gdk::Monitor>, String)> = Vec::new();
    if let Some(display) = gtk::gdk::Display::default() {
        let monitors = display.monitors();
        for i in 0..monitors.n_items() {
            if let Some(obj) = monitors.item(i) {
                if let Ok(monitor) = obj.downcast::<gtk::gdk::Monitor>() {
                    let name = monitor.connector().map(|s| s.to_string()).unwrap_or_default();
                    all.push((Some(monitor), name));
                }
            }
        }
    }
    all
}

fn hex_val(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push(hi * 16 + lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn navigation_allowed(uri: &str, ui_base: &str) -> bool {
    let Ok(base) = Url::parse(ui_base) else {
        return false;
    };
    let Ok(candidate) = Url::parse(uri) else {
        return false;
    };
    if candidate.scheme() != base.scheme()
        || candidate.host_str() != base.host_str()
        || candidate.port_or_known_default() != base.port_or_known_default()
        || !candidate.username().is_empty()
        || candidate.password().is_some()
    {
        return false;
    }
    let base_path = base.path();
    if !base_path.ends_with('/') || !candidate.path().starts_with(base_path) {
        return false;
    }
    let mut rest = candidate.path()[base_path.len()..].to_string();
    for _ in 0..3 {
        let next = percent_decode(&rest);
        if next == rest {
            break;
        }
        rest = next;
    }
    if rest.contains('\\') {
        return false;
    }
    !rest.split('/').any(|segment| segment == "." || segment == "..")
}

fn is_known_method(method: &str) -> bool {
    matches!(
        method,
        "state.snapshot"
            | "host.info"
            | "host.diagnostics"
            | "surface.list"
            | "stats.subscribe"
            | "stats.unsubscribe"
            | "stats.get"
            | "surface.show"
            | "surface.hide"
            | "surface.setKeyboard"
            | "surface.setInput"
            | "windows.focus"
            | "windows.close"
            | "windows.moveToWorkspace"
            | "windows.setFlags"
            | "windows.move"
            | "windows.resize"
            | "workspace.activate"
            | "apps.list"
            | "apps.launch"
            | "template.command"
            | "template.state"
            | "theme.set"
            | "theme.setFor"
            | "providers.list"
            | "providers.get"
    )
}

fn matching_monitors(spec: &SurfaceSpec) -> Vec<(Option<gtk::gdk::Monitor>, String)> {
    let mut all = raw_monitors();
    if all.is_empty() {
        all.push((None, String::new()));
    }
    if spec.output == "*" {
        all
    } else {
        all.into_iter()
            .filter(|(_, name)| name == &spec.output)
            .collect()
    }
}

fn attach_monitor_watcher(rc: &Rc<RefCell<AppState>>) {
    let Some(display) = gtk::gdk::Display::default() else {
        return;
    };
    let monitors = display.monitors();
    let weak = Rc::downgrade(rc);
    monitors.connect_items_changed(move |_model, _position, _removed, _added| {
        let Some(rc) = weak.upgrade() else {
            return;
        };
        glib::idle_add_local_once(move || reconcile_monitors(&rc));
    });
}

fn reconcile_monitors(rc: &Rc<RefCell<AppState>>) {
    let monitors = raw_monitors();
    if monitors.is_empty() {
        return;
    }
    let names: Vec<String> = monitors.iter().map(|(_, name)| name.clone()).collect();
    let surfaces: Vec<(usize, SurfaceSpec, bool)> = {
        let st = rc.borrow();
        st.shared
            .manifest
            .surfaces
            .iter()
            .enumerate()
            .map(|(idx, spec)| {
                let visible = *st.surface_visible.get(&spec.id).unwrap_or(&spec.visible);
                (idx, spec.clone(), visible)
            })
            .collect()
    };
    for (surface_idx, spec, visible) in surfaces {
        if !visible {
            continue;
        }
        let desired: Vec<String> = if spec.output == "*" {
            names.clone()
        } else if names.iter().any(|n| n == &spec.output) {
            vec![spec.output.clone()]
        } else {
            Vec::new()
        };
        let existing: Vec<String> = {
            let st = rc.borrow();
            st.views
                .iter()
                .filter(|v| v.surface_idx == surface_idx)
                .map(|v| v.output.clone())
                .chain(
                    st.native_backgrounds
                        .iter()
                        .filter(|bg| bg.surface_idx == surface_idx)
                        .map(|bg| bg.output.clone()),
                )
                .collect()
        };
        // Remove views/native backgrounds whose output disappeared.
        let stale: Vec<u64> = {
            let st = rc.borrow();
            st.views
                .iter()
                .filter(|v| v.surface_idx == surface_idx && !desired.contains(&v.output))
                .map(|v| v.id)
                .collect()
        };
        if !stale.is_empty() {
            let removed: Vec<ViewEntry> = {
                let mut st = rc.borrow_mut();
                let mut keep = Vec::new();
                let mut removed = Vec::new();
                for view in st.views.drain(..) {
                    if stale.contains(&view.id) {
                        removed.push(view);
                    } else {
                        keep.push(view);
                    }
                }
                st.views = keep;
                removed
            };
            for view in removed {
                eprintln!(
                    "webdesk-host: output removed; closing surface id={} output={:?}",
                    view.surface_id, view.output
                );
                view.window.destroy();
            }
        }
        let removed_native: Vec<NativeBackgroundView> = {
            let mut st = rc.borrow_mut();
            let mut keep = Vec::new();
            let mut removed = Vec::new();
            for bg in st.native_backgrounds.drain(..) {
                if bg.surface_idx == surface_idx && !desired.contains(&bg.output) {
                    removed.push(bg);
                } else {
                    keep.push(bg);
                }
            }
            st.native_backgrounds = keep;
            removed
        };
        for bg in removed_native {
            eprintln!(
                "webdesk-host: output removed; closing native surface id={} output={:?}",
                bg.surface_id, bg.output
            );
            bg.window.destroy();
        }
        // Create views for newly appeared outputs.
        for (monitor, output) in monitors.clone() {
            if !desired.contains(&output) || existing.contains(&output) {
                continue;
            }
            create_view(rc, surface_idx, monitor, output);
        }
    }
}

fn apply_layer_shell(
    window: &gtk::ApplicationWindow,
    spec: &SurfaceSpec,
    monitor: Option<&gtk::gdk::Monitor>,
) {
    if spec.width > 0 || spec.height > 0 {
        window.set_default_size(spec.width, spec.height);
    }
    window.init_layer_shell();
    window.set_namespace(Some(&spec.namespace_value()));
    window.set_layer(spec.layer.gtk_layer());
    window.set_anchor(gtk4_layer_shell::Edge::Left, spec.anchor.iter().any(|a| a == "left"));
    window.set_anchor(gtk4_layer_shell::Edge::Right, spec.anchor.iter().any(|a| a == "right"));
    window.set_anchor(gtk4_layer_shell::Edge::Top, spec.anchor.iter().any(|a| a == "top"));
    window.set_anchor(gtk4_layer_shell::Edge::Bottom, spec.anchor.iter().any(|a| a == "bottom"));
    window.set_margin(gtk4_layer_shell::Edge::Top, spec.margin.top);
    window.set_margin(gtk4_layer_shell::Edge::Right, spec.margin.right);
    window.set_margin(gtk4_layer_shell::Edge::Bottom, spec.margin.bottom);
    window.set_margin(gtk4_layer_shell::Edge::Left, spec.margin.left);
    if spec.exclusive_zone < 0 {
        window.auto_exclusive_zone_enable();
    } else {
        window.set_exclusive_zone(spec.exclusive_zone);
    }
    window.set_keyboard_mode(spec.keyboard.gtk_mode());
    if let Some(monitor) = monitor {
        window.set_monitor(Some(monitor));
    }
}

fn rgb(hex: &str) -> (f64, f64, f64) {
    parse_hex_color(hex)
        .map(|(r, g, b)| (r as f64 / 255.0, g as f64 / 255.0, b as f64 / 255.0))
        .unwrap_or((0.0, 0.0, 0.0))
}

fn parse_native_palettes(spec: &SurfaceSpec) -> Vec<NativePalette> {
    let native = spec.native_background.clone().unwrap_or_default();
    let mut palettes = Vec::new();
    for palette in native.palettes {
        let accent = rgb(&palette.accent);
        let accent2 = rgb(&palette.accent2);
        let glow_a = palette.glow_a.as_deref().map(rgb).unwrap_or(accent);
        let glow_b = palette.glow_b.as_deref().map(rgb).unwrap_or(accent2);
        let glow_c = palette
            .glow_c
            .as_deref()
            .map(rgb)
            .unwrap_or((0.55, 0.45, 1.0));
        palettes.push(NativePalette {
            name: palette.name,
            accent,
            accent2,
            base: rgb(&palette.base),
            deep: rgb(&palette.deep),
            glow_a,
            glow_b,
            glow_c,
        });
    }
    if palettes.is_empty() {
        palettes.push(NativePalette {
            name: "Workspace".to_string(),
            accent: rgb("#6fb6ff"),
            accent2: rgb("#67f0d0"),
            base: rgb("#071529"),
            deep: rgb("#020711"),
            glow_a: rgb("#6fb6ff"),
            glow_b: rgb("#67f0d0"),
            glow_c: rgb("#8f7bff"),
        });
    }
    palettes
}

fn mix_color(a: (f64, f64, f64), b: (f64, f64, f64), t: f64) -> (f64, f64, f64) {
    (
        a.0 + (b.0 - a.0) * t,
        a.1 + (b.1 - a.1) * t,
        a.2 + (b.2 - a.2) * t,
    )
}

fn blend_palette(a: &NativePalette, b: &NativePalette, t: f64) -> NativePalette {
    let p = t * t * (3.0 - 2.0 * t);
    NativePalette {
        name: b.name.clone(),
        accent: mix_color(a.accent, b.accent, p),
        accent2: mix_color(a.accent2, b.accent2, p),
        base: mix_color(a.base, b.base, p),
        deep: mix_color(a.deep, b.deep, p),
        glow_a: mix_color(a.glow_a, b.glow_a, p),
        glow_b: mix_color(a.glow_b, b.glow_b, p),
        glow_c: mix_color(a.glow_c, b.glow_c, p),
    }
}

fn palette_at<'a>(palettes: &'a [NativePalette], index: usize) -> &'a NativePalette {
    &palettes[index % palettes.len()]
}

fn native_transition_progress(state: &NativeRenderState) -> f64 {
    match state.transition_started {
        Some(started) if state.transition_ms > 0.0 => {
            (started.elapsed().as_secs_f64() * 1000.0 / state.transition_ms).min(1.0)
        }
        Some(_) => 1.0,
        None => 1.0,
    }
}

fn draw_radial_glow(
    cr: &CairoContext,
    cx: f64,
    cy: f64,
    radius: f64,
    color: (f64, f64, f64),
    alpha: f64,
) {
    let gradient = RadialGradient::new(cx, cy, 0.0, cx, cy, radius);
    gradient.add_color_stop_rgba(0.0, color.0, color.1, color.2, alpha);
    gradient.add_color_stop_rgba(1.0, color.0, color.1, color.2, 0.0);
    let _ = cr.set_source(&gradient);
    cr.rectangle(cx - radius, cy - radius, radius * 2.0, radius * 2.0);
    let _ = cr.fill();
}

fn draw_native_text(
    cr: &CairoContext,
    text: &str,
    x: f64,
    y: f64,
    size: f64,
    bold: bool,
    color: (f64, f64, f64, f64),
    family: &str,
) {
    cr.select_font_face(
        family,
        FontSlant::Normal,
        if bold {
            FontWeight::Bold
        } else {
            FontWeight::Normal
        },
    );
    cr.set_font_size(size);
    cr.set_source_rgba(color.0, color.1, color.2, color.3);
    cr.move_to(x, y);
    let _ = cr.show_text(text);
}

fn draw_native_background(
    cr: &CairoContext,
    width: i32,
    height: i32,
    state: &NativeRenderState,
) {
    let w = width as f64;
    let h = height as f64;
    if w <= 0.0 || h <= 0.0 || state.palettes.is_empty() {
        return;
    }
    let current = palette_at(&state.palettes, state.current_ws);
    let previous = palette_at(&state.palettes, state.previous_ws);
    let progress = native_transition_progress(state);
    let palette = if progress < 1.0 && state.previous_ws != state.current_ws {
        blend_palette(previous, current, progress)
    } else {
        current.clone()
    };

    let base_gradient = LinearGradient::new(0.0, 0.0, w, h);
    base_gradient.add_color_stop_rgb(0.0, palette.base.0, palette.base.1, palette.base.2);
    base_gradient.add_color_stop_rgb(1.0, palette.deep.0, palette.deep.1, palette.deep.2);
    let _ = cr.set_source(&base_gradient);
    let _ = cr.paint();

    draw_radial_glow(
        cr,
        w * 0.18,
        h * 0.12,
        w.max(h) * 0.62,
        palette.glow_a,
        0.46,
    );
    draw_radial_glow(
        cr,
        w * 0.82,
        h * 0.78,
        w.max(h) * 0.58,
        palette.glow_b,
        0.36,
    );
    draw_radial_glow(
        cr,
        w * 0.54,
        h * 0.44,
        w * 0.44,
        palette.glow_c,
        0.26,
    );

    cr.set_source_rgba(0.62, 0.76, 0.96, 0.055);
    cr.set_line_width(1.0);
    let mut x = 52.0;
    while x < w {
        cr.move_to(x, 0.0);
        cr.line_to(x, h);
        x += 52.0;
    }
    let mut y = 52.0;
    while y < h {
        cr.move_to(0.0, y);
        cr.line_to(w, y);
        y += 52.0;
    }
    let _ = cr.stroke();

    let halo_cx = w * 0.72;
    let halo_cy = h * 0.55;
    let halo_r = h * 0.36;
    cr.arc(halo_cx, halo_cy, halo_r, 0.0, std::f64::consts::TAU);
    cr.set_source_rgba(1.0, 1.0, 1.0, 0.055);
    cr.set_line_width(1.5);
    let _ = cr.stroke();

    let mark = format!("{:02}", state.current_ws % 100);
    draw_native_text(
        cr,
        &mark,
        w * 0.50,
        h * 0.93,
        h * 0.38,
        true,
        (1.0, 1.0, 1.0, 0.045),
        "sans-serif",
    );

    if state.hud {
        let left = (w * 0.042).clamp(28.0, 76.0);
        let bottom = (h * 0.055).clamp(26.0, 66.0);
        let base = h - bottom;
        cr.rectangle(left, base - 112.0, 2.0, 112.0);
        cr.set_source_rgba(
            palette.accent.0,
            palette.accent.1,
            palette.accent.2,
            0.9,
        );
        let _ = cr.fill();

        let x0 = left + 18.0;
        let kicker = (w * 0.0042).clamp(9.0, 11.0);
        draw_native_text(
            cr,
            "MISTY / WORKSPACE",
            x0,
            base - 82.0,
            kicker,
            true,
            (0.88, 0.93, 1.0, 0.65),
            "sans-serif",
        );
        let index_size = (w * 0.017).clamp(20.0, 32.0);
        draw_native_text(
            cr,
            &mark,
            x0,
            base - 34.0,
            index_size,
            true,
            (palette.accent.0, palette.accent.1, palette.accent.2, 0.95),
            "monospace",
        );
        let name_size = (w * 0.035).clamp(32.0, 66.0);
        cr.select_font_face("Inter", FontSlant::Normal, FontWeight::Bold);
        cr.set_font_size(index_size);
        let index_advance = cr
            .text_extents(&mark)
            .map(|ext| ext.x_advance())
            .unwrap_or(30.0);
        draw_native_text(
            cr,
            &palette.name,
            x0 + index_advance + 14.0,
            base - 32.0,
            name_size,
            true,
            (0.96, 0.98, 1.0, 0.96),
            "Inter",
        );
        let meta = if let Some(title) = &state.active_title {
            format!("{}  ·  {}", title, state.windows_count)
        } else if state.windows_count > 0 {
            format!("{} windows", state.windows_count)
        } else {
            "NO OPEN WINDOWS".to_string()
        };
        draw_native_text(
            cr,
            &meta,
            x0,
            base,
            (w * 0.0063).clamp(10.0, 12.0),
            false,
            (0.83, 0.90, 1.0, 0.62),
            "monospace",
        );
    }

    if !state.word.is_empty() {
        let _ = cr.save();
        let _ = cr.translate(w - 44.0, 46.0);
        let _ = cr.rotate(std::f64::consts::FRAC_PI_2);
        draw_native_text(
            cr,
            &state.word,
            0.0,
            0.0,
            10.0,
            true,
            (0.89, 0.93, 1.0, 0.28),
            "sans-serif",
        );
        let _ = cr.restore();
    }
}

fn schedule_native_transition(
    area: gtk::DrawingArea,
    state: Rc<RefCell<NativeRenderState>>,
    duration_ms: u64,
    token: u64,
) {
    let started = Instant::now();
    glib::timeout_add_local(Duration::from_millis(16), move || {
        area.queue_draw();
        if started.elapsed() >= Duration::from_millis(duration_ms) {
            if let Ok(mut s) = state.try_borrow_mut() {
                if s.transition_token == token {
                    s.previous_ws = s.current_ws;
                    s.transition_started = None;
                }
            }
            area.queue_draw();
            glib::ControlFlow::Break
        } else {
            glib::ControlFlow::Continue
        }
    });
}

fn create_native_background(
    rc: &Rc<RefCell<AppState>>,
    surface_idx: usize,
    spec: SurfaceSpec,
    monitor: Option<gtk::gdk::Monitor>,
    output: String,
) {
    let (app, shared) = {
        let st = rc.borrow();
        (st.app.clone(), st.shared.clone())
    };
    let (generation, workspace, windows_count, active_title) =
        shared.mirror.background_status();
    let native = spec.native_background.clone().unwrap_or_default();
    let state = Rc::new(RefCell::new(NativeRenderState {
        palettes: parse_native_palettes(&spec),
        hud: native.hud,
        word: native.word,
        transition_ms: native.transition_ms as f64,
        current_ws: workspace as usize,
        previous_ws: workspace as usize,
        transition_started: None,
        transition_token: 0,
        windows_count,
        active_title,
        last_generation: generation,
    }));

    let window = gtk::ApplicationWindow::new(&app);
    window.set_title(Some(&format!("webdesk-{}", spec.id)));
    apply_layer_shell(&window, &spec, monitor.as_ref());

    let area = gtk::DrawingArea::new();
    area.set_hexpand(true);
    area.set_vexpand(true);
    {
        let draw_state = state.clone();
        area.set_draw_func(move |_area, cr, width, height| {
            if let Ok(state) = draw_state.try_borrow() {
                draw_native_background(cr, width, height, &state);
            }
        });
    }
    window.set_child(Some(&area));
    window.present();
    eprintln!(
        "webdesk-host: native background surface id={} output={:?}",
        spec.id, output
    );
    rc.borrow_mut().native_backgrounds.push(NativeBackgroundView {
        surface_id: spec.id,
        surface_idx,
        output,
        window,
        area,
        state,
    });
}

fn refresh_native_backgrounds(rc: &Rc<RefCell<AppState>>) {
    let (generation, workspace, windows_count, active_title) = {
        let st = rc.borrow();
        if st.native_backgrounds.is_empty() {
            return;
        }
        st.shared.mirror.background_status()
    };
    let mut updates: Vec<(gtk::DrawingArea, Rc<RefCell<NativeRenderState>>, bool, u64, u64)> =
        Vec::new();
    {
        let st = rc.borrow();
        for bg in &st.native_backgrounds {
            let Ok(mut state) = bg.state.try_borrow_mut() else {
                continue;
            };
            if state.last_generation == generation {
                continue;
            }
            state.last_generation = generation;
            let mut redraw = false;
            let mut animate = false;
            if state.current_ws != workspace as usize {
                state.previous_ws = state.current_ws;
                state.current_ws = workspace as usize;
                state.transition_token = state.transition_token.wrapping_add(1);
                state.transition_started = if state.transition_ms > 0.0 {
                    Some(Instant::now())
                } else {
                    None
                };
                animate = state.transition_ms > 0.0;
                redraw = true;
            }
            if state.windows_count != windows_count {
                state.windows_count = windows_count;
                redraw = true;
            }
            if state.active_title != active_title {
                state.active_title = active_title.clone();
                redraw = true;
            }
            if redraw {
                updates.push((
                    bg.area.clone(),
                    bg.state.clone(),
                    animate,
                    state.transition_ms as u64,
                    state.transition_token,
                ));
            }
        }
    }
    for (area, state, animate, ms, token) in updates {
        area.queue_draw();
        if animate && ms > 0 {
            schedule_native_transition(area, state, ms, token);
        }
    }
}

fn apply_pointer_input(window: &gtk::ApplicationWindow, mode: PointerInput) {
    let Some(surface) = window.surface() else {
        return;
    };
    match mode {
        PointerInput::Auto => surface.set_input_region(None),
        PointerInput::None => {
            let empty = gtk::cairo::Region::create();
            surface.set_input_region(Some(&empty));
        }
    }
}

fn apply_transparent_view(view: &WebView) {
    view.set_background_color(&gtk::gdk::RGBA::new(0.0, 0.0, 0.0, 0.0));
    let provider = gtk::CssProvider::new();
    provider.load_from_bytes(&gtk::glib::Bytes::from_static(
        b"window { background-color: transparent; }",
    ));
    if let Some(display) = gtk::gdk::Display::default() {
        gtk::style_context_add_provider_for_display(
            &display,
            &provider,
            gtk::STYLE_PROVIDER_PRIORITY_APPLICATION,
        );
    }
}

fn create_view(
    rc: &Rc<RefCell<AppState>>,
    surface_idx: usize,
    monitor: Option<gtk::gdk::Monitor>,
    output: String,
) {
    let spec = rc.borrow().shared.manifest.surfaces[surface_idx].clone();
    if spec.engine == SurfaceEngine::Native {
        create_native_background(rc, surface_idx, spec, monitor, output);
        return;
    }
    let (view_id, app, shared, network_session) = {
        let mut st = rc.borrow_mut();
        let view_id = st.next_view_id;
        st.next_view_id = st.next_view_id.wrapping_add(1);
        if view_id == 0 {
            st.next_view_id = 1;
        }
        let app = st.app.clone();
        let shared = st.shared.clone();
        let network_session = st.network_session.clone();
        (view_id, app, shared, network_session)
    };
    let spec = shared.manifest.surfaces[surface_idx].clone();
    let weak: Weak<RefCell<AppState>> = Rc::downgrade(rc);
    let (keyboard_mode, input_mode) = {
        let st = rc.borrow();
        (
            st.keyboard_overrides
                .get(&spec.id)
                .copied()
                .unwrap_or(spec.keyboard),
            st.input_overrides
                .get(&spec.id)
                .copied()
                .unwrap_or(spec.input),
        )
    };

    let window = gtk::ApplicationWindow::new(&app);
    window.set_title(Some(&format!("webdesk-{}", spec.id)));
    apply_layer_shell(&window, &spec, monitor.as_ref());
    window.set_keyboard_mode(keyboard_mode.gtk_mode());

    let ucm = UserContentManager::new();
    {
        let weak_msg = weak.clone();
        let surface_idx_msg = surface_idx;
        ucm.connect_script_message_received(Some("webdesk"), move |_mgr, value| {
            let Some(rc) = weak_msg.upgrade() else {
                return;
            };
            let text = value.to_str();
            if text.len() > MAX_PAGE_MESSAGE {
                eprintln!(
                    "webdesk-host: dropped oversized page message bytes={} surface_idx={}",
                    text.len(),
                    surface_idx_msg
                );
                return;
            }
            let Ok(msg) = serde_json::from_str::<Value>(text.as_str()) else {
                eprintln!("webdesk-host: invalid page message JSON");
                return;
            };
            handle_page_message(&rc, view_id, surface_idx_msg, msg);
            // Main-thread invoke responses are queued; deliver them now instead
            // of waiting for the fallback timer tick.
            flush_local_replies(&rc);
        });
    }
    if !ucm.register_script_message_handler("webdesk", None) {
        eprintln!("webdesk-host: failed to register webdesk message handler");
    }
    // Pass NULL allow/block lists: the high-level Rust binding's `&[]` is an
    // empty list, not "no allow list", which prevents injection on real URLs.
    let bootstrap = {
        use webkit6::glib::translate::{FromGlibPtrFull, IntoGlib, ToGlibPtr};
        let ptr = unsafe {
            webkit6::ffi::webkit_user_script_new(
                BOOTSTRAP_JS.to_glib_none().0,
                UserContentInjectedFrames::TopFrame.into_glib(),
                UserScriptInjectionTime::Start.into_glib(),
                std::ptr::null(),
                std::ptr::null(),
            )
        };
        unsafe { UserScript::from_glib_full(ptr) }
    };
    ucm.add_script(&bootstrap);

    let settings = Settings::new();
    settings.set_enable_javascript(true);
    settings.set_enable_developer_extras(false);
    settings.set_allow_file_access_from_file_urls(false);
    settings.set_allow_universal_access_from_file_urls(false);
    settings.set_allow_top_navigation_to_data_urls(false);
    settings.set_enable_encrypted_media(false);
    settings.set_enable_media_stream(false);
    settings.set_javascript_can_access_clipboard(false);
    settings.set_javascript_can_open_windows_automatically(false);
    let debug_console = std::env::var("WEBDESK_DEBUG").ok().as_deref() == Some("1");
    settings.set_enable_write_console_messages_to_stdout(debug_console);
    let view = WebView::builder()
        .network_session(&network_session)
        .default_content_security_policy(PRODUCTION_CSP)
        .settings(&settings)
        .user_content_manager(&ucm)
        .build();
    view.set_hexpand(true);
    view.set_vexpand(true);
    if spec.transparent {
        apply_transparent_view(&view);
    }

    {
        let weak_load = weak.clone();
        view.connect_load_changed(move |_view, event| {
            if event == LoadEvent::Finished {
                if let Some(rc) = weak_load.upgrade() {
                    send_init(&rc, view_id);
                }
            }
        });
    }
    {
        let surface_id = spec.id.clone();
        view.connect_load_failed(move |_view, _event, uri, err| {
            eprintln!("webdesk-host: load failed surface={surface_id} uri={uri}: {err}");
            false
        });
    }
    {
        let surface_id = spec.id.clone();
        let weak_termination = weak.clone();
        view.connect_web_process_terminated(move |view, reason| {
            let reason_text = format!("{reason:?}");
            eprintln!(
                "webdesk-host: web process terminated surface={surface_id} reason={reason_text}; reloading"
            );
            if let Some(rc) = weak_termination.upgrade() {
                if let Ok(mut st) = rc.try_borrow_mut() {
                    *st
                        .web_process_terminations
                        .entry(surface_id.clone())
                        .or_insert(0) += 1;
                    st.last_web_process_termination =
                        Some((surface_id.clone(), reason_text.clone()));
                }
            }
            view.reload();
        });
    }
    {
        let ui_base = shared.ui_base.clone();
        let surface_id = spec.id.clone();
        view.connect_decide_policy(move |_view, decision, decision_type| {
            match decision_type {
                webkit6::PolicyDecisionType::NewWindowAction => {
                    eprintln!("webdesk-host: blocked new window surface={surface_id}");
                    decision.ignore();
                    true
                }
                webkit6::PolicyDecisionType::NavigationAction => {
                    let uri = decision
                        .downcast_ref::<webkit6::NavigationPolicyDecision>()
                        .and_then(|d| d.navigation_action())
                        .and_then(|a| a.request())
                        .and_then(|r| r.uri())
                        .map(|s| s.to_string());
                    if let Some(uri) = uri {
                        if navigation_allowed(&uri, &ui_base) {
                            decision.use_();
                            return true;
                        }
                        eprintln!(
                            "webdesk-host: blocked navigation outside ui base surface={surface_id} uri={uri}"
                        );
                    }
                    decision.ignore();
                    true
                }
                _ => false,
            }
        });
    }
    view.connect_permission_request(|_view, request| {
        request.deny();
        true
    });
    view.connect_create(|_view, _action| None);
    {
        let surface_id = spec.id.clone();
        view.connect_run_file_chooser(move |_view, request| {
            eprintln!("webdesk-host: blocked file chooser surface={surface_id}");
            request.cancel();
            true
        });
    }
    {
        let surface_id = spec.id.clone();
        view.connect_run_color_chooser(move |_view, request| {
            eprintln!("webdesk-host: blocked color chooser surface={surface_id}");
            request.cancel();
            true
        });
    }
    {
        let surface_id = spec.id.clone();
        view.connect_script_dialog(move |_view, dialog| {
            eprintln!("webdesk-host: blocked script dialog surface={surface_id}");
            // Close asynchronously after returning TRUE: WebKitGTK documents
            // that a handler may keep a ref and close later, which avoids
            // tearing down the dialog while the signal emission is active.
            let dialog = dialog.clone();
            glib::idle_add_local_once(move || {
                match dialog.dialog_type() {
                    webkit6::ScriptDialogType::Confirm
                    | webkit6::ScriptDialogType::BeforeUnloadConfirm => {
                        dialog.confirm_set_confirmed(false);
                    }
                    webkit6::ScriptDialogType::Prompt => {
                        dialog.prompt_set_text("");
                    }
                    _ => {}
                }
                dialog.close();
            });
            true
        });
    }
    {
        let surface_id = spec.id.clone();
        view.connect_print(move |_view, _operation| {
            eprintln!("webdesk-host: blocked print surface={surface_id}");
            true
        });
    }
    {
        let surface_id = spec.id.clone();
        view.connect_show_notification(move |_view, notification| {
            eprintln!("webdesk-host: blocked notification surface={surface_id}");
            notification.close();
            true
        });
    }

    window.set_child(Some(&view));
    {
        let mut st = rc.borrow_mut();
        st.views.push(ViewEntry {
            id: view_id,
            surface_id: spec.id.clone(),
            surface_idx,
            output: output.clone(),
            window: window.clone(),
            webview: view.clone(),
            initialized: false,
            hidden: false,
            hidden_seq: 0,
        });
    }
    window.present();
    apply_pointer_input(&window, input_mode);
    let url = resolve_page_url(&shared.ui_base, &spec.page);
    eprintln!(
        "webdesk-host: surface id={} output={:?} layer={} url={}",
        spec.id,
        output,
        spec.layer.as_str(),
        url
    );
    view.load_uri(&url);
}

fn show_surface(rc: &Rc<RefCell<AppState>>, surface_id: &str) -> Result<Value, HostError> {
    let (surface_idx, spec, already_visible) = {
        let st = rc.borrow();
        let idx = st
            .shared
            .manifest
            .surfaces
            .iter()
            .position(|s| s.id == surface_id)
            .ok_or_else(|| HostError::new("not-found", format!("unknown surface {surface_id:?}")))?;
        let spec = st.shared.manifest.surfaces[idx].clone();
        let visible = *st.surface_visible.get(surface_id).unwrap_or(&false);
        (idx, spec, visible)
    };
    if already_visible {
        return Ok(json!({ "ok": true }));
    }
    rc.borrow_mut()
        .surface_visible
        .insert(surface_id.to_string(), true);
    let desired: Vec<String> = matching_monitors(&spec)
        .into_iter()
        .map(|(_, output)| output)
        .collect();
    let mut cached = Vec::new();
    {
        let mut st = rc.borrow_mut();
        for view in &mut st.views {
            if view.surface_id == surface_id && view.hidden && desired.contains(&view.output) {
                view.hidden = false;
                cached.push((view.id, view.window.clone(), view.webview.clone()));
            }
        }
    }
    for (view_id, window, webview) in cached {
        window.set_visible(true);
        window.present();
        dispatch_to_view(&webview, "surface.visibility", &json!({ "visible": true }));
        send_snapshot_to_view(rc, view_id);
    }
    let existing: Vec<String> = {
        let st = rc.borrow();
        st.views
            .iter()
            .filter(|v| v.surface_id == surface_id && !v.hidden)
            .map(|v| v.output.clone())
            .collect()
    };
    for (monitor, output) in matching_monitors(&spec) {
        if !existing.contains(&output) {
            create_view(rc, surface_idx, monitor, output);
        }
    }
    Ok(json!({ "ok": true }))
}

fn hide_surface(rc: &Rc<RefCell<AppState>>, surface_id: &str) -> Result<Value, HostError> {
    let hidden_cache_ms = {
        let st = rc.borrow();
        let Some(spec) = st.shared.manifest.surface(surface_id) else {
            return Err(HostError::new(
                "not-found",
                format!("unknown surface {surface_id:?}"),
            ));
        };
        spec.hidden_cache_ms
    };
    rc.borrow_mut()
        .surface_visible
        .insert(surface_id.to_string(), false);

    if hidden_cache_ms > 0 {
        let mut cached = Vec::new();
        {
            let mut st = rc.borrow_mut();
            let mut next_seq = st.next_hidden_seq;
            for view in &mut st.views {
                if view.surface_id == surface_id && !view.hidden {
                    next_seq = next_seq.wrapping_add(1);
                    view.hidden = true;
                    view.hidden_seq = next_seq;
                    cached.push((
                        view.id,
                        view.window.clone(),
                        view.webview.clone(),
                        next_seq,
                    ));
                }
            }
            st.next_hidden_seq = next_seq;
        }
        for (view_id, window, webview, seq) in cached {
            window.set_visible(false);
            dispatch_to_view(&webview, "surface.visibility", &json!({ "visible": false }));
            let weak = Rc::downgrade(rc);
            glib::timeout_add_local_once(
                Duration::from_millis(hidden_cache_ms as u64),
                move || {
                    let Some(rc) = weak.upgrade() else {
                        return;
                    };
                    let removed = {
                        let mut st = rc.borrow_mut();
                        st.views
                            .iter()
                            .position(|v| {
                                v.id == view_id && v.hidden && v.hidden_seq == seq
                            })
                            .map(|idx| st.views.remove(idx))
                    };
                    if let Some(view) = removed {
                        eprintln!(
                            "webdesk-host: expired hidden surface cache id={} output={:?}",
                            view.surface_id, view.output
                        );
                        view.window.destroy();
                    }
                },
            );
        }
        return Ok(json!({ "ok": true }));
    }

    let removed: Vec<ViewEntry> = {
        let mut st = rc.borrow_mut();
        let mut keep = Vec::new();
        let mut removed = Vec::new();
        for view in st.views.drain(..) {
            if view.surface_id == surface_id {
                removed.push(view);
            } else {
                keep.push(view);
            }
        }
        st.views = keep;
        removed
    };
    for view in removed {
        eprintln!(
            "webdesk-host: hiding surface id={} output={:?}",
            view.surface_id, view.output
        );
        view.window.destroy();
    }
    let removed_native: Vec<NativeBackgroundView> = {
        let mut st = rc.borrow_mut();
        let mut keep = Vec::new();
        let mut removed = Vec::new();
        for bg in st.native_backgrounds.drain(..) {
            if bg.surface_id == surface_id {
                removed.push(bg);
            } else {
                keep.push(bg);
            }
        }
        st.native_backgrounds = keep;
        removed
    };
    for bg in removed_native {
        eprintln!(
            "webdesk-host: hiding native surface id={} output={:?}",
            bg.surface_id, bg.output
        );
        bg.window.destroy();
    }
    Ok(json!({ "ok": true }))
}

fn surface_list_json(st: &AppState) -> Value {
    let items: Vec<Value> = st
        .shared
        .manifest
        .surfaces
        .iter()
        .map(|spec| {
            let visible = *st.surface_visible.get(&spec.id).unwrap_or(&spec.visible);
            spec.surface_info(&spec.output, visible)
        })
        .collect();
    Value::Array(items)
}

fn set_surface_keyboard(
    rc: &Rc<RefCell<AppState>>,
    params: &Value,
) -> Result<Value, HostError> {
    reject_unknown_params(params, &["id", "keyboard"], "surface.setKeyboard")?;
    let id = param_str(params, "id")?.to_string();
    if rc.borrow().shared.manifest.surface(&id).is_none() {
        return Err(HostError::new(
            "not-found",
            format!("unknown surface {id:?}"),
        ));
    }
    let keyboard = match param_str(params, "keyboard")? {
        "none" => KeyboardKind::None,
        "on_demand" => KeyboardKind::OnDemand,
        "exclusive" => KeyboardKind::Exclusive,
        other => {
            return Err(HostError::new(
                "invalid-params",
                format!("unknown keyboard mode {other:?}"),
            ))
        }
    };
    rc.borrow_mut()
        .keyboard_overrides
        .insert(id.clone(), keyboard);
    let windows: Vec<gtk::ApplicationWindow> = rc
        .borrow()
        .views
        .iter()
        .filter(|v| v.surface_id == id)
        .map(|v| v.window.clone())
        .collect();
    for window in windows {
        window.set_keyboard_mode(keyboard.gtk_mode());
    }
    Ok(json!({ "ok": true }))
}

fn set_surface_input(
    rc: &Rc<RefCell<AppState>>,
    params: &Value,
) -> Result<Value, HostError> {
    reject_unknown_params(params, &["id", "input"], "surface.setInput")?;
    let id = param_str(params, "id")?.to_string();
    if rc.borrow().shared.manifest.surface(&id).is_none() {
        return Err(HostError::new(
            "not-found",
            format!("unknown surface {id:?}"),
        ));
    }
    let input = match param_str(params, "input")? {
        "auto" => PointerInput::Auto,
        "none" => PointerInput::None,
        other => {
            return Err(HostError::new(
                "invalid-params",
                format!("unknown input mode {other:?}"),
            ))
        }
    };
    rc.borrow_mut().input_overrides.insert(id.clone(), input);
    let windows: Vec<gtk::ApplicationWindow> = rc
        .borrow()
        .views
        .iter()
        .filter(|v| v.surface_id == id)
        .map(|v| v.window.clone())
        .collect();
    for window in windows {
        apply_pointer_input(&window, input);
    }
    Ok(json!({ "ok": true }))
}

fn handle_page_message(
    rc: &Rc<RefCell<AppState>>,
    view_id: u64,
    surface_idx: usize,
    msg: Value,
) {
    match msg.get("kind").and_then(Value::as_str) {
        Some("ready") => {
            send_init(rc, view_id);
            return;
        }
        Some("invoke") => {}
        _ => return,
    }
    let request_id = msg.get("id").cloned().unwrap_or(Value::Null);
    let method = msg
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let params = msg.get("params").cloned().unwrap_or(Value::Null);
    let (spec, view_exists) = {
        let st = rc.borrow();
        let spec = st.shared.manifest.surfaces.get(surface_idx).cloned();
        let exists = st.views.iter().any(|v| v.id == view_id);
        (spec, exists)
    };
    let Some(spec) = spec else {
        return;
    };
    if !view_exists {
        return;
    }
    let allowed = {
        let mut st = rc.borrow_mut();
        let now = Instant::now();
        let entry = st
            .rate_limits
            .entry(spec.id.clone())
            .or_insert_with(|| RateLimit::new(now));
        entry.allow(now)
    };
    if !allowed {
        eprintln!(
            "webdesk-host: rate limited invocation surface={} method={:?}",
            spec.id, method
        );
        queue_reply(
            rc,
            view_id,
            request_id,
            Err(HostError::new(
                "rate-limited",
                format!(
                    "surface {} exceeded {} invocations/s",
                    spec.id, RATE_LIMIT_BURST
                ),
            )),
        );
        return;
    }
    if method.is_empty() || !is_known_method(&method) {
        eprintln!(
            "webdesk-host: denied method surface={} method={:?}",
            spec.id, method
        );
        queue_reply(
            rc,
            view_id,
            request_id,
            Err(HostError::new(
                "forbidden",
                format!("host method {method:?} is not allowed"),
            )),
        );
        return;
    }
    if !spec.allows_method(&method) {
        eprintln!(
            "webdesk-host: denied capability surface={} method={:?}",
            spec.id, method
        );
        queue_reply(
            rc,
            view_id,
            request_id,
            Err(HostError::new(
                "forbidden",
                format!("surface {} lacks capability for {method}", spec.id),
            )),
        );
        return;
    }

    match method.as_str() {
        "state.snapshot" => {
            let include_providers = spec.has_capability("providers");
            let snapshot = {
                let st = rc.borrow();
                snapshot_for(&st.shared, &spec.id, include_providers)
            };
            queue_reply(rc, view_id, request_id, Ok(snapshot));
        }
        "host.info" => {
            let info = {
                let st = rc.borrow();
                let mut info = st.shared.mirror.host_info(&spec.id);
                if let Value::Object(map) = &mut info {
                    map.insert("diagnostics".into(), diagnostics_json(&st));
                }
                info
            };
            queue_reply(rc, view_id, request_id, Ok(info));
        }
        "host.diagnostics" => {
            let diagnostics = {
                let st = rc.borrow();
                diagnostics_json(&st)
            };
            queue_reply(rc, view_id, request_id, Ok(diagnostics));
        }
        "providers.list" => {
            let providers = rc.borrow().shared.providers.list();
            queue_reply(rc, view_id, request_id, Ok(Value::Array(providers)));
        }
        "providers.get" => {
            let Some(id) = params.get("id").and_then(Value::as_str) else {
                queue_reply(
                    rc,
                    view_id,
                    request_id,
                    Err(HostError::new("invalid-params", "providers.get requires {id}")),
                );
                return;
            };
            let provider = rc.borrow().shared.providers.get(id);
            match provider {
                Some(value) => queue_reply(rc, view_id, request_id, Ok(value)),
                None => queue_reply(
                    rc,
                    view_id,
                    request_id,
                    Err(HostError::new(
                        "not-found",
                        format!("unknown provider {id:?}"),
                    )),
                ),
            }
        }
        "surface.list" => {
            let list = surface_list_json(&rc.borrow());
            queue_reply(rc, view_id, request_id, Ok(list));
        }
        "stats.subscribe" | "stats.unsubscribe" => {
            // Stats are already refreshed lazily in the host mirror (1 Hz).
            queue_reply(rc, view_id, request_id, Ok(json!({ "ok": true })));
        }
        "stats.get" => {
            let snapshot = rc.borrow().shared.mirror.snapshot(&spec.id);
            let stats = snapshot.get("stats").cloned().unwrap_or_else(|| json!({}));
            queue_reply(rc, view_id, request_id, Ok(stats));
        }
        "surface.setKeyboard" => {
            let result = set_surface_keyboard(rc, &params);
            queue_reply(rc, view_id, request_id, result);
        }
        "surface.setInput" => {
            let result = set_surface_input(rc, &params);
            queue_reply(rc, view_id, request_id, result);
        }
        "surface.show" => {
            let Some(id) = params.get("id").and_then(Value::as_str) else {
                queue_reply(
                    rc,
                    view_id,
                    request_id,
                    Err(HostError::new("invalid-params", "surface.show requires {id}")),
                );
                return;
            };
            let result = show_surface(rc, id);
            queue_reply(rc, view_id, request_id, result);
        }
        "surface.hide" => {
            let Some(id) = params.get("id").and_then(Value::as_str) else {
                queue_reply(
                    rc,
                    view_id,
                    request_id,
                    Err(HostError::new("invalid-params", "surface.hide requires {id}")),
                );
                return;
            };
            let result = hide_surface(rc, id);
            queue_reply(rc, view_id, request_id, result);
        }
        _ => {
            let job = CommandJob {
                view_id,
                request_id,
                method,
                params,
            };
            if rc.borrow().shared.cmd_tx.send(job).is_err() {
                queue_reply(
                    rc,
                    view_id,
                    Value::Null,
                    Err(HostError::new("unavailable", "host command worker stopped")),
                );
            }
        }
    }
}

fn param_u32(params: &Value, key: &str) -> Result<u32, HostError> {
    params
        .get(key)
        .and_then(Value::as_u64)
        .and_then(|v| u32::try_from(v).ok())
        .ok_or_else(|| HostError::new("invalid-params", format!("missing or invalid {key}")))
}

fn param_str<'a>(params: &'a Value, key: &str) -> Result<&'a str, HostError> {
    params
        .get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| HostError::new("invalid-params", format!("missing or invalid {key}")))
}

fn param_int_range(params: &Value, key: &str, min: i64, max: i64) -> Result<i64, HostError> {
    let value = params
        .get(key)
        .and_then(Value::as_i64)
        .ok_or_else(|| HostError::new("invalid-params", format!("missing or invalid {key}")))?;
    if value < min || value > max {
        return Err(HostError::new(
            "invalid-params",
            format!("{key} must be between {min} and {max}"),
        ));
    }
    Ok(value)
}

fn param_bool(params: &Value, key: &str) -> Result<bool, HostError> {
    params
        .get(key)
        .and_then(Value::as_bool)
        .ok_or_else(|| HostError::new("invalid-params", format!("{key} must be a boolean")))
}

fn reject_unknown_params(params: &Value, allowed: &[&str], method: &str) -> Result<(), HostError> {
    let Some(obj) = params.as_object() else {
        return Err(HostError::new(
            "invalid-params",
            format!("{method} requires a JSON object"),
        ));
    };
    for key in obj.keys() {
        if !allowed.contains(&key.as_str()) {
            return Err(HostError::new(
                "invalid-params",
                format!("{method}: unknown parameter {key:?}"),
            ));
        }
    }
    Ok(())
}

/// Validate `windows.setFlags` params and build the `/api/window/flags` patch.
fn window_flags_payload(params: &Value) -> Result<Value, HostError> {
    reject_unknown_params(
        params,
        &["id", "floating", "minimized", "alwaysOnTop", "workspace"],
        "windows.setFlags",
    )?;
    let id = param_u32(params, "id")?;
    let mut out = serde_json::Map::new();
    out.insert("id".into(), json!(id));
    if let Some(floating) = params.get("floating") {
        if floating.is_null() {
            out.insert("floating".into(), Value::Null);
        } else {
            reject_unknown_params(floating, &["x", "y", "w", "h"], "windows.setFlags floating")?;
            let x = param_int_range(floating, "x", -MAX_WINDOW_COORD, MAX_WINDOW_COORD)?;
            let y = param_int_range(floating, "y", -MAX_WINDOW_COORD, MAX_WINDOW_COORD)?;
            let w = param_int_range(floating, "w", 1, MAX_WINDOW_SIZE)?;
            let h = param_int_range(floating, "h", 1, MAX_WINDOW_SIZE)?;
            out.insert(
                "floating".into(),
                json!({ "x": x, "y": y, "w": w, "h": h }),
            );
        }
    }
    if params.get("minimized").is_some() {
        out.insert("minimized".into(), json!(param_bool(params, "minimized")?));
    }
    if params.get("alwaysOnTop").is_some() {
        out.insert("alwaysOnTop".into(), json!(param_bool(params, "alwaysOnTop")?));
    }
    if let Some(workspace) = params.get("workspace") {
        if workspace.is_null() {
            out.insert("workspace".into(), Value::Null);
        } else {
            let ws = workspace
                .as_u64()
                .and_then(|v| u32::try_from(v).ok())
                .ok_or_else(|| {
                    HostError::new(
                        "invalid-params",
                        "workspace must be a non-negative integer or null",
                    )
                })?;
            out.insert("workspace".into(), json!(ws));
        }
    }
    Ok(Value::Object(out))
}

fn find_window_geometry(windows: &Value, id: u32) -> Option<(i32, i32, u32, u32)> {
    let list = windows.as_array()?;
    for window in list {
        if window.get("id").and_then(Value::as_u64) != Some(id as u64) {
            continue;
        }
        let x = i32::try_from(window.get("x").and_then(Value::as_i64)?).ok()?;
        let y = i32::try_from(window.get("y").and_then(Value::as_i64)?).ok()?;
        let w = u32::try_from(window.get("w").and_then(Value::as_i64)?).ok()?;
        let h = u32::try_from(window.get("h").and_then(Value::as_i64)?).ok()?;
        if w == 0 || h == 0 {
            return None;
        }
        return Some((x, y, w, h));
    }
    None
}

fn window_move_payload(
    windows: &Value,
    id: u32,
    x: i64,
    y: i64,
) -> Result<Value, HostError> {
    let (_, _, w, h) = find_window_geometry(windows, id)
        .ok_or_else(|| HostError::new("not-found", format!("unknown window {id}")))?;
    Ok(json!({
        "id": id,
        "floating": { "x": x, "y": y, "w": w, "h": h },
    }))
}

fn window_resize_payload(
    windows: &Value,
    id: u32,
    w: i64,
    h: i64,
) -> Result<Value, HostError> {
    let (x, y, _, _) = find_window_geometry(windows, id)
        .ok_or_else(|| HostError::new("not-found", format!("unknown window {id}")))?;
    Ok(json!({
        "id": id,
        "floating": { "x": x, "y": y, "w": w, "h": h },
    }))
}

fn execute_bridge_command(
    client: &BridgeClient,
    method: &str,
    params: &Value,
) -> Result<Value, HostError> {
    match method {
        "windows.focus" => {
            let id = param_u32(params, "id")?;
            client.post_json("/api/focus", &json!({ "id": id }))?;
            Ok(json!({ "ok": true }))
        }
        "windows.close" => match params.get("id") {
            None | Some(Value::Null) => {
                client.post_json("/api/close", &json!({}))?;
                Ok(json!({ "ok": true }))
            }
            Some(_) => {
                let id = param_u32(params, "id")?;
                client.post_json("/api/close", &json!({ "id": id }))?;
                Ok(json!({ "ok": true }))
            }
        },
        "windows.moveToWorkspace" => {
            let id = param_u32(params, "id")?;
            let workspace = param_u32(params, "workspace")?;
            client.post_json(
                "/api/window/flags",
                &json!({ "id": id, "workspace": workspace }),
            )?;
            Ok(json!({ "ok": true }))
        }
        "windows.setFlags" => {
            let payload = window_flags_payload(params)?;
            let id = param_u32(params, "id")?;
            let windows = client.get_json("/api/windows")?;
            if find_window_geometry(&windows, id).is_none() {
                return Err(HostError::new(
                    "not-found",
                    format!("unknown window {id}"),
                ));
            }
            client.post_json("/api/window/flags", &payload)?;
            Ok(json!({ "ok": true }))
        }
        "windows.move" => {
            reject_unknown_params(params, &["id", "x", "y"], "windows.move")?;
            let id = param_u32(params, "id")?;
            let x = param_int_range(params, "x", -MAX_WINDOW_COORD, MAX_WINDOW_COORD)?;
            let y = param_int_range(params, "y", -MAX_WINDOW_COORD, MAX_WINDOW_COORD)?;
            let windows = client.get_json("/api/windows")?;
            let payload = window_move_payload(&windows, id, x, y)?;
            client.post_json("/api/window/flags", &payload)?;
            Ok(json!({ "ok": true }))
        }
        "windows.resize" => {
            reject_unknown_params(params, &["id", "w", "h"], "windows.resize")?;
            let id = param_u32(params, "id")?;
            let w = param_int_range(params, "w", 1, MAX_WINDOW_SIZE)?;
            let h = param_int_range(params, "h", 1, MAX_WINDOW_SIZE)?;
            let windows = client.get_json("/api/windows")?;
            let payload = window_resize_payload(&windows, id, w, h)?;
            client.post_json("/api/window/flags", &payload)?;
            Ok(json!({ "ok": true }))
        }
        "workspace.activate" => {
            let index = param_u32(params, "index")?;
            client.post_json("/api/workspace", &json!({ "index": index }))?;
            Ok(json!({ "ok": true }))
        }
        "apps.list" => Ok(client.get_json("/api/apps")?),
        "apps.launch" => {
            let id = param_str(params, "id")?;
            client.post_json("/api/launch", &json!({ "id": id }))?;
            Ok(json!({ "ok": true }))
        }
        "template.command" => {
            let name = param_str(params, "name")?;
            if name.len() > 128 {
                return Err(HostError::new(
                    "invalid-params",
                    "template command name must be <= 128 bytes",
                ));
            }
            let payload = params.get("payload").cloned().unwrap_or(Value::Null);
            let size = serde_json::to_string(&payload)
                .map(|s| s.len())
                .unwrap_or(usize::MAX);
            if size > MAX_TEMPLATE_PAYLOAD {
                return Err(HostError::new(
                    "invalid-params",
                    "template command payload too large",
                ));
            }
            client.post_json(
                "/api/template/event",
                &json!({ "name": name, "payload": payload }),
            )?;
            Ok(json!({ "accepted": true }))
        }
        "template.state" => Ok(client.get_json("/api/template/state")?),
        "theme.set" => {
            let patch = params
                .get("patch")
                .filter(|v| v.is_object())
                .ok_or_else(|| HostError::new("invalid-params", "theme.set requires object patch"))?;
            client.post_json("/api/theme", patch)?;
            Ok(json!({ "ok": true }))
        }
        "theme.setFor" => {
            let output = param_str(params, "output")?;
            let patch = params
                .get("patch")
                .filter(|v| v.is_object())
                .ok_or_else(|| HostError::new("invalid-params", "theme.setFor requires object patch"))?;
            client.post_json(
                "/api/theme-for",
                &json!({ "output": output, "theme": patch }),
            )?;
            Ok(json!({ "ok": true }))
        }
        _ => Err(HostError::new(
            "forbidden",
            format!("method {method} is not implemented by webdesk-host"),
        )),
    }
}

struct Cli {
    manifest: Option<String>,
    ui_base: Option<String>,
    version: bool,
    check_manifest: Option<String>,
}

fn parse_cli() -> Cli {
    let mut cli = Cli {
        manifest: None,
        ui_base: None,
        version: false,
        check_manifest: None,
    };
    let mut args = env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--help" | "-h" => {
                println!(
                    "usage: webdesk-host [--manifest PATH_OR_URL] [--ui-base URL] [--version]\n\
                     \x20      webdesk-host --check-manifest PATH_OR_URL\n\n\
                     Environment:\n  MISTY_BRIDGE_PORT / MISTY_BRIDGE_URL  Misty bridge endpoint\n  MISTY_BRIDGE_TOKEN                     bridge token (or XDG_RUNTIME_DIR/misty-bridge-token)"
                );
                std::process::exit(0);
            }
            "--version" => cli.version = true,
            "--manifest" => cli.manifest = args.next(),
            "--ui-base" => cli.ui_base = args.next(),
            "--check-manifest" => cli.check_manifest = args.next(),
            other => {
                eprintln!("webdesk-host: unknown argument {other:?} (try --help)");
                std::process::exit(2);
            }
        }
    }
    cli
}

fn check_manifest_source(source: &str) -> Result<(), String> {
    let text = if source.contains("://") {
        let response = ureq::get(source)
            .call()
            .map_err(|e| format!("fetch {source}: {e}"))?;
        response
            .into_string()
            .map_err(|e| format!("read {source}: {e}"))?
    } else {
        std::fs::read_to_string(source).map_err(|e| format!("read {source}: {e}"))?
    };
    let manifest = Manifest::parse(&text).map_err(|errors| errors.join("; "))?;
    println!(
        "OK: manifest version {} with {} surface(s) and {} provider(s): surfaces=[{}] providers=[{}]",
        manifest.version,
        manifest.surfaces.len(),
        manifest.providers.len(),
        manifest
            .surfaces
            .iter()
            .map(|s| s.id.as_str())
            .collect::<Vec<_>>()
            .join(", "),
        manifest
            .providers
            .iter()
            .map(|p| p.id.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    );
    Ok(())
}

fn main() {
    let cli = parse_cli();
    if cli.version {
        println!("webdesk-host {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if let Some(source) = cli.check_manifest.as_deref() {
        if let Err(err) = check_manifest_source(source) {
            eprintln!("webdesk-host: invalid manifest: {err}");
            std::process::exit(2);
        }
        return;
    }
    let manifest_arg = cli.manifest;

    // In a session wrapper the token file may appear shortly after the
    // compositor starts. Wait for it instead of exiting immediately.
    let config = {
        let token_from_env = env::var("MISTY_BRIDGE_TOKEN")
            .map(|v| !v.is_empty())
            .unwrap_or(false);
        let mut last_err = String::new();
        let mut found = None;
        for attempt in 0..100 {
            match BridgeConfig::from_env() {
                Ok(cfg) => {
                    found = Some(cfg);
                    break;
                }
                Err(err) => {
                    last_err = err;
                    if token_from_env {
                        break;
                    }
                    if attempt == 0 {
                        eprintln!("webdesk-host: waiting for bridge token file");
                    }
                    thread::sleep(Duration::from_millis(200));
                }
            }
        }
        match found {
            Some(cfg) => {
                // Do not let WebKit helper processes inherit the bridge token.
                // The host keeps it in memory for its own bridge client only.
                env::remove_var("MISTY_BRIDGE_TOKEN");
                cfg
            }
            None => {
                eprintln!("webdesk-host: {last_err}");
                std::process::exit(2);
            }
        }
    };
    let client = BridgeClient::new(config.clone());

    // Wait briefly for the bridge when fetching the active template manifest.
    if manifest_arg.is_none() {
        let mut ready = false;
        for attempt in 0..50 {
            if client.get_json("/api/version").is_ok() {
                ready = true;
                break;
            }
            if attempt == 0 {
                eprintln!("webdesk-host: waiting for Misty bridge at {}", config.base);
            }
            thread::sleep(Duration::from_millis(200));
        }
        if !ready {
            eprintln!(
                "webdesk-host: Misty bridge did not become ready at {}",
                config.base
            );
            std::process::exit(1);
        }
    }

    let manifest_text = match manifest_arg.as_deref() {
        Some(src) if src.contains("://") => client
            .get_public_text(src)
            .unwrap_or_else(|e| {
                eprintln!("webdesk-host: load manifest {src}: {e}");
                std::process::exit(2);
            }),
        Some(src) => std::fs::read_to_string(src).unwrap_or_else(|e| {
            eprintln!("webdesk-host: read manifest {src}: {e}");
            std::process::exit(2);
        }),
        None => {
            let url = client.ui_url("/ui/webdesk/webdesk.json");
            client.get_public_text(&url).unwrap_or_else(|e| {
                eprintln!("webdesk-host: load active template manifest {url}: {e}");
                std::process::exit(2);
            })
        }
    };
    let manifest = match Manifest::parse(&manifest_text) {
        Ok(m) => m,
        Err(errors) => {
            eprintln!("webdesk-host: invalid manifest:");
            for err in errors {
                eprintln!("  - {err}");
            }
            std::process::exit(2);
        }
    };
    let manifest_source = manifest_arg
        .as_deref()
        .filter(|s| s.contains("://"))
        .map(|s| s.to_string());
    let ui_base = cli
        .ui_base
        .unwrap_or_else(|| derive_ui_base(manifest_source.as_deref(), &config.base));

    let mirror = Mirror::new();
    mirror.refresh_full(&client);
    let providers = ProviderStore::new(&manifest.providers);
    spawn_provider_threads(manifest.providers.clone(), providers.clone());

    let view_events: Arc<Mutex<Vec<(String, Value)>>> = Arc::new(Mutex::new(Vec::new()));
    // Background SSE listener: refresh only the snapshot sections affected by
    // each event, and only bump the mirror generation when content changes.
    {
        let bridge = client.clone();
        let mirror = mirror.clone();
        let view_events = Arc::clone(&view_events);
        thread::spawn(move || loop {
            let result = bridge.stream_events(|event| {
                let kind = event.get("type").and_then(Value::as_str).unwrap_or("");
                match kind {
                    "bridge-connected" => {
                        eprintln!("webdesk-host: bridge event stream connected");
                        mirror.refresh_full(&bridge);
                        wake_host_main();
                    }
                    "state-changed" => {
                        let domains = event.get("domains").and_then(Value::as_array);
                        let has_domain = |name: &str| {
                            domains.is_some_and(|list| {
                                list.iter().any(|d| d.as_str() == Some(name))
                            })
                        };
                        if domains.is_none() {
                            mirror.refresh_windows(&bridge);
                            mirror.refresh_outputs(&bridge);
                            mirror.refresh_state(&bridge);
                        } else {
                            if has_domain("windows") {
                                mirror.refresh_windows(&bridge);
                            }
                            if has_domain("outputs") {
                                mirror.refresh_outputs(&bridge);
                            }
                            if has_domain("workspace") {
                                mirror.refresh_state(&bridge);
                            }
                        }
                        wake_host_main();
                    }
                    "window-opened" | "window-closed" | "window-updated" | "window-focused"
                    | "window-drag-drop" | "window-tagged" | "window-described" => {
                        if let Some((name, payload)) = window_event_payload(kind, &event) {
                            queue_view_event(&view_events, name, payload);
                        }
                        mirror.refresh_windows(&bridge);
                        wake_host_main();
                    }
                    "theme-changed" => {
                        mirror.refresh_theme(&bridge);
                        wake_host_main();
                    }
                    "template-state" => {
                        mirror.set_template_state_from_event(&event);
                        queue_view_event(
                            &view_events,
                            "template.state",
                            template_state_view_payload(&event),
                        );
                        wake_host_main();
                    }
                    "template-reloaded" => {
                        mirror.refresh_template_state(&bridge);
                        wake_host_main();
                    }
                    "window-transition-done" => {
                        if let Some((name, payload)) = window_transition_event_payload(&event) {
                            queue_view_event(&view_events, name, payload);
                            wake_host_main();
                        }
                    }
                    // These events do not change snapshot data consumed by the UI.
                    "bridge-ready" | "key" | "mark" | "timeline-done" => {}
                    _ => {}
                }
            });
            if let Err(err) = result {
                eprintln!("webdesk-host: bridge event stream: {err}");
                mirror.set_connected(false, Some(err.to_string()));
            } else {
                mirror.set_connected(false, Some("event stream ended".into()));
            }
            thread::sleep(Duration::from_millis(800));
        });
    }

    // Lazy stats refresh (1 Hz) so the reference panel can show CPU/memory.
    {
        let bridge = client.clone();
        let mirror = mirror.clone();
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(1));
            let before = mirror.stats_serial();
            mirror.refresh_stats(&bridge);
            if mirror.stats_serial() != before {
                wake_host_main();
            }
        });
    }

    let (cmd_tx, cmd_rx) = mpsc::channel::<CommandJob>();
    let (reply_tx, reply_rx) = mpsc::channel::<CommandReply>();
    {
        let bridge = client.clone();
        thread::spawn(move || {
            while let Ok(job) = cmd_rx.recv() {
                let result = execute_bridge_command(&bridge, &job.method, &job.params);
                let _ = reply_tx.send(CommandReply {
                    view_id: job.view_id,
                    request_id: job.request_id,
                    result,
                });
                wake_host_main();
            }
        });
    }

    let shared = Rc::new(Shared {
        mirror,
        manifest,
        providers,
        ui_base,
        cmd_tx,
        reply_rx: Mutex::new(reply_rx),
        view_events,
    });

    let app = gtk::Application::builder()
        .application_id("org.misty.WebdeskHost")
        .flags(webkit6::gio::ApplicationFlags::NON_UNIQUE)
        .build();
    {
        let shared = shared.clone();
        app.connect_activate(move |app| {
            if !gtk4_layer_shell::is_supported() {
                eprintln!("webdesk-host: wlr-layer-shell is not supported by this compositor");
                app.quit();
                return;
            }
            eprintln!(
                "webdesk-host: layer-shell protocol version {}",
                gtk4_layer_shell::protocol_version()
            );
            let network_session = create_network_session();
            let initial_visible: HashMap<String, bool> = shared
                .manifest
                .surfaces
                .iter()
                .map(|spec| (spec.id.clone(), spec.visible))
                .collect();
            let rc = Rc::new(RefCell::new(AppState {
                shared: shared.clone(),
                app: app.clone(),
                network_session,
                views: Vec::new(),
                native_backgrounds: Vec::new(),
                surface_visible: initial_visible,
                rate_limits: HashMap::new(),
                next_view_id: 1,
                next_hidden_seq: 0,
                keyboard_overrides: HashMap::new(),
                input_overrides: HashMap::new(),
                last_generation: shared.mirror.generation(),
                last_provider_generation: shared.providers.generation(),
                last_stats_serial: shared.mirror.stats_serial(),
                started: Instant::now(),
                web_process_terminations: HashMap::new(),
                last_web_process_termination: None,
                pending_replies: Vec::new(),
            }));
            HOST_WAKE_RC.with(|slot| {
                *slot.borrow_mut() = Some(rc.clone());
            });
            for idx in 0..shared.manifest.surfaces.len() {
                let spec = shared.manifest.surfaces[idx].clone();
                if spec.visible {
                    for (monitor, output) in matching_monitors(&spec) {
                        create_view(&rc, idx, monitor, output);
                    }
                }
            }
            attach_monitor_watcher(&rc);
            let poll_rc = rc.clone();
            // All cross-thread inputs wake the main loop explicitly; this timer
            // is only a safety net so idle CPU avoids 60 Hz polling.
            glib::timeout_add_local(Duration::from_millis(100), move || {
                poll_host_once(&poll_rc);
                glib::ControlFlow::Continue
            });
        });
    }
    let exit = app.run_with_args(&["webdesk-host"]);
    if exit != glib::ExitCode::SUCCESS {
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::{
        execute_provider, find_window_geometry, is_known_method, navigation_allowed,
        parse_provider_output, template_state_view_payload, window_event_payload,
        window_flags_payload, window_move_payload, window_resize_payload,
        window_transition_event_payload, ProviderStore, RateLimit,
    };
    use crate::manifest::{ProviderFormat, ProviderKind, ProviderSpec};
    use serde_json::{json, Value};
    use std::time::{Duration, Instant};

    const UI_BASE: &str = "http://127.0.0.1:3939/ui/webdesk/";

    #[test]
    fn navigation_only_allows_ui_base_without_traversal() {
        assert!(navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk/index.html?surface=panel",
            UI_BASE
        ));
        assert!(navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk/assets/app.js",
            UI_BASE
        ));
        assert!(navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk/index.html?next=%2e%2e%2fapi",
            UI_BASE
        ));
        assert!(!navigation_allowed("https://example.com/", UI_BASE));
        assert!(!navigation_allowed("file:///etc/passwd", UI_BASE));
        assert!(!navigation_allowed("javascript:alert(1)", UI_BASE));
        assert!(!navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk-evil/index.html",
            UI_BASE
        ));
        assert!(!navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk/../api/windows",
            UI_BASE
        ));
        assert!(!navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk/%2e%2e/api/windows",
            UI_BASE
        ));
        assert!(!navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk/%252e%252e/api/windows",
            UI_BASE
        ));
        assert!(!navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk/..%2fapi/windows",
            UI_BASE
        ));
        assert!(!navigation_allowed(
            "http://127.0.0.1:3940/ui/webdesk/index.html",
            UI_BASE
        ));
        assert!(!navigation_allowed(
            "http://user@127.0.0.1:3939/ui/webdesk/index.html",
            UI_BASE
        ));
        assert!(!navigation_allowed(
            "http://127.0.0.1:3939/ui/webdesk\\..\\api",
            UI_BASE
        ));
    }

    #[test]
    fn rate_limit_bursts_and_refills() {
        let mut limiter = RateLimit::new(Instant::now());
        let now = Instant::now();
        for _ in 0..super::RATE_LIMIT_BURST {
            assert!(limiter.allow(now), "burst token should be available");
        }
        assert!(!limiter.allow(now), "burst beyond cap must be rejected");
        assert!(limiter.allow(now + Duration::from_millis(40)));
    }

    #[test]
    fn providers_parse_formats_and_read_files() {
        assert_eq!(
            parse_provider_output(ProviderFormat::Text, b"  hello\n").unwrap(),
            serde_json::json!("  hello")
        );
        assert_eq!(
            parse_provider_output(ProviderFormat::Json, b"{\"answer\":42}\n").unwrap(),
            serde_json::json!({ "answer": 42 })
        );
        assert!(parse_provider_output(ProviderFormat::Json, b"not-json").is_err());
        assert!(parse_provider_output(ProviderFormat::Text, &[0xff]).is_err());

        let path = std::env::temp_dir().join(format!(
            "misty-webdesk-provider-{}-{}.json",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        std::fs::write(&path, "{\"ok\":true}").unwrap();
        let spec = ProviderSpec {
            id: "file-test".into(),
            kind: ProviderKind::File,
            format: ProviderFormat::Json,
            interval_ms: 1000,
            timeout_ms: 2000,
            path: Some(path.to_string_lossy().into_owned()),
            command: None,
        };
        assert_eq!(
            execute_provider(&spec).unwrap(),
            serde_json::json!({ "ok": true })
        );
        let _ = std::fs::remove_file(&path);
    }

    #[test]
    fn provider_store_starts_pending_and_tracks_updates() {
        let spec = ProviderSpec {
            id: "loadavg".into(),
            kind: ProviderKind::File,
            format: ProviderFormat::Text,
            interval_ms: 1000,
            timeout_ms: 2000,
            path: Some("/proc/loadavg".into()),
            command: None,
        };
        let store = ProviderStore::new(std::slice::from_ref(&spec));
        assert_eq!(store.generation(), 0);
        assert_eq!(store.get("loadavg").unwrap()["status"], "pending");
        assert!(store.update(&spec, Ok(serde_json::json!("0.10 0.20"))));
        assert_eq!(store.generation(), 1);
        assert_eq!(store.get("loadavg").unwrap()["status"], "ok");
        assert_eq!(store.get("loadavg").unwrap()["value"], "0.10 0.20");
        assert!(!store.update(&spec, Ok(serde_json::json!("0.10 0.20"))));
        assert_eq!(store.list().len(), 1);
    }

    #[test]
    fn window_flags_payload_validates_and_filters_fields() {
        let payload = window_flags_payload(&serde_json::json!({
            "id": 7,
            "floating": { "x": 10, "y": 20, "w": 300, "h": 200 },
            "minimized": true,
            "alwaysOnTop": false,
            "workspace": null
        }))
        .expect("valid patch");
        assert_eq!(
            payload,
            serde_json::json!({
                "id": 7,
                "floating": { "x": 10, "y": 20, "w": 300, "h": 200 },
                "minimized": true,
                "alwaysOnTop": false,
                "workspace": null
            })
        );
        assert_eq!(
            window_flags_payload(&serde_json::json!({ "id": 7, "floating": null }))
                .expect("clear floating"),
            serde_json::json!({ "id": 7, "floating": null })
        );
        assert_eq!(
            window_flags_payload(&serde_json::json!({ "id": 7, "workspace": 3 }))
                .expect("workspace patch"),
            serde_json::json!({ "id": 7, "workspace": 3 })
        );
        for bad in [
            serde_json::json!({ "id": 7, "floating": { "x": 0, "y": 0, "w": 0, "h": 10 } }),
            serde_json::json!({ "id": 7, "floating": true }),
            serde_json::json!({ "id": 7, "bogus": 1 }),
            serde_json::json!({ "id": 7, "workspace": -1 }),
            serde_json::json!({ "id": 7, "minimized": "yes" }),
            serde_json::json!({ "id": 7, "floating": { "x": 0, "y": 0, "w": 10, "h": 10, "z": 1 } }),
            serde_json::json!([]),
        ] {
            let err = window_flags_payload(&bad).expect_err("must reject invalid flags");
            assert_eq!(err.code, "invalid-params", "{bad}");
        }
    }

    #[test]
    fn window_geometry_helpers_resolve_move_and_resize() {
        let windows = serde_json::json!([
            { "id": 1, "x": 10, "y": 20, "w": 300, "h": 200 },
            { "id": 2, "x": -5, "y": -6, "w": 400, "h": 300 }
        ]);
        assert_eq!(find_window_geometry(&windows, 1), Some((10, 20, 300, 200)));
        assert_eq!(
            find_window_geometry(&windows, 2),
            Some((-5, -6, 400, 300))
        );
        assert_eq!(find_window_geometry(&windows, 3), None);
        assert_eq!(
            window_move_payload(&windows, 1, 40, 60).expect("move payload"),
            serde_json::json!({
                "id": 1,
                "floating": { "x": 40, "y": 60, "w": 300, "h": 200 }
            })
        );
        assert_eq!(
            window_resize_payload(&windows, 1, 640, 360).expect("resize payload"),
            serde_json::json!({
                "id": 1,
                "floating": { "x": 10, "y": 20, "w": 640, "h": 360 }
            })
        );
        let err = window_move_payload(&windows, 9, 0, 0).expect_err("unknown window");
        assert_eq!(err.code, "not-found");
        let err = window_resize_payload(&windows, 9, 100, 100).expect_err("unknown window");
        assert_eq!(err.code, "not-found");
    }

    #[test]
    fn bridge_config_debug_redacts_token() {
        let cfg = crate::bridge::BridgeConfig {
            base: "http://127.0.0.1:3939".into(),
            token: "super-secret-token".into(),
        };
        let text = format!("{cfg:?}");
        assert!(text.contains("<redacted>"));
        assert!(!text.contains("super-secret-token"));
    }

    #[test]
    fn window_events_are_normalized_for_views() {
        let opened = json!({
            "type": "window-opened",
            "id": 7,
            "title": "foot",
            "appId": "foot",
            "pid": 42,
            "cmd": "foot",
            "extra": "ignored",
        });
        let (name, payload) = window_event_payload("window-opened", &opened).expect("opened");
        assert_eq!(name, "windows.opened");
        assert_eq!(payload.get("id").and_then(Value::as_u64), Some(7));
        assert_eq!(payload.get("appId").and_then(Value::as_str), Some("foot"));
        assert!(payload.get("extra").is_none());

        let updated = window_event_payload(
            "window-updated",
            &json!({ "type": "window-updated", "id": 7, "title": "x", "appId": "a" }),
        )
        .expect("updated");
        assert_eq!(updated.0, "windows.updated");
        assert_eq!(updated.1.get("maximized"), Some(&Value::Bool(false)));

        let focused = window_event_payload("window-focused", &json!({ "id": 7 })).expect("focused");
        assert_eq!(focused.0, "windows.focused");
        assert_eq!(focused.1.get("id").and_then(Value::as_u64), Some(7));

        let closed = window_event_payload("window-closed", &json!({ "id": 7 })).expect("closed");
        assert_eq!(closed.0, "windows.closed");
        assert!(window_event_payload("window-closed", &json!({})).is_none());
        assert!(window_event_payload("other", &json!({ "id": 1 })).is_none());
    }

    #[test]
    fn host_methods_are_allowlisted() {
        for method in [
            "state.snapshot",
            "host.info",
            "surface.list",
            "windows.focus",
            "windows.close",
            "windows.moveToWorkspace",
            "windows.setFlags",
            "windows.move",
            "windows.resize",
            "workspace.activate",
            "apps.launch",
            "template.command",
            "template.state",
            "surface.show",
            "surface.hide",
            "surface.setKeyboard",
            "surface.setInput",
            "theme.set",
            "theme.setFor",
            "stats.subscribe",
            "providers.list",
            "providers.get",
        ] {
            assert!(is_known_method(method), "{method} should be known");
        }
        for method in ["", "spawn", "eval", "raw.get", "windows.explode", "/api/windows"] {
            assert!(!is_known_method(method), "{method:?} must be rejected");
        }
    }

    #[test]
    fn lightweight_view_event_payloads_carry_sync_metadata() {
        let payload = template_state_view_payload(&json!({
            "template": "webdesk",
            "revision": 4,
            "state": { "motion": { "kind": "workspace" } }
        }));
        assert_eq!(payload["template"], "webdesk");
        assert_eq!(payload["revision"], 4);
        assert_eq!(payload["state"]["motion"]["kind"], "workspace");
        assert!(payload["hostTimeMs"].as_u64().unwrap() > 0);

        let done = window_transition_event_payload(&json!({
            "id": 9,
            "kind": "zoom"
        }))
        .expect("transition payload");
        assert_eq!(done.0, "windows.transitionDone");
        assert_eq!(done.1["id"], 9);
        assert_eq!(done.1["kind"], "zoom");
        assert!(window_transition_event_payload(&json!({})).is_none());
    }
}
