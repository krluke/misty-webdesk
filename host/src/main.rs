mod bridge;
mod manifest;

use bridge::{BridgeClient, BridgeConfig, BridgeError, Mirror};
use gtk4 as gtk;
use gtk4_layer_shell::LayerShell;
use manifest::{derive_ui_base, resolve_page_url, Manifest, SurfaceSpec};
use serde_json::{json, Value};
use std::{
    cell::RefCell,
    collections::HashMap,
    env,
    rc::{Rc, Weak},
    sync::{mpsc, Mutex},
    thread,
    time::{Duration, Instant},
};
use url::Url;
use webkit6::{
    gio::prelude::ListModelExt, glib, prelude::*, LoadEvent, Settings, UserContentInjectedFrames,
    UserContentManager, UserScript, UserScriptInjectionTime, WebView,
};

const BOOTSTRAP_JS: &str = include_str!("bootstrap.js");
const MAX_PAGE_MESSAGE: usize = 64 * 1024;
const MAX_TEMPLATE_PAYLOAD: usize = 256 * 1024;
const RATE_LIMIT_BURST: u32 = 30;
const RATE_LIMIT_PER_SEC: f64 = 30.0;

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

struct Shared {
    mirror: Mirror,
    manifest: Manifest,
    ui_base: String,
    cmd_tx: mpsc::Sender<CommandJob>,
    reply_rx: Mutex<mpsc::Receiver<CommandReply>>,
}

struct ViewEntry {
    id: u64,
    surface_id: String,
    surface_idx: usize,
    output: String,
    window: gtk::ApplicationWindow,
    webview: WebView,
    initialized: bool,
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
    views: Vec<ViewEntry>,
    surface_visible: HashMap<String, bool>,
    rate_limits: HashMap<String, RateLimit>,
    next_view_id: u64,
    last_generation: u64,
    pending_replies: Vec<(u64, Value, Result<Value, HostError>)>,
}

fn eval_js(webview: &WebView, script: &str) {
    let webview = webview.clone();
    let script = script.to_string();
    glib::idle_add_local_once(move || {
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
        let snapshot = st.shared.mirror.snapshot(&spec.id);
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
    });
    rc.borrow_mut().views[pos].initialized = true;
    let script = format!(
        "window.__webdeskInit({}, {});",
        serde_json::to_string(&surface_info).unwrap_or_else(|_| "null".into()),
        serde_json::to_string(&snapshot).unwrap_or_else(|_| "{}".into()),
    );
    eval_js(&webview, &script);
}

fn broadcast_state(rc: &Rc<RefCell<AppState>>) {
    let generation = rc.borrow().shared.mirror.generation();
    let targets: Vec<(String, WebView)> = {
        let mut st = rc.borrow_mut();
        if generation == st.last_generation {
            return;
        }
        st.last_generation = generation;
        st.views
            .iter()
            .filter(|v| v.initialized)
            .map(|v| (v.surface_id.clone(), v.webview.clone()))
            .collect()
    };
    for (surface_id, webview) in targets {
        let snapshot = rc.borrow().shared.mirror.snapshot(&surface_id);
        let script = format!(
            "window.__webdeskDispatch(\"state.reset\", {});",
            serde_json::to_string(&snapshot).unwrap_or_else(|_| "{}".into())
        );
        eval_js(&webview, &script);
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
            | "surface.list"
            | "stats.subscribe"
            | "stats.unsubscribe"
            | "stats.get"
            | "surface.show"
            | "surface.hide"
            | "windows.focus"
            | "windows.close"
            | "windows.moveToWorkspace"
            | "workspace.activate"
            | "apps.list"
            | "apps.launch"
            | "template.command"
            | "template.state"
            | "theme.set"
            | "theme.setFor"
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
                .collect()
        };
        // Remove views whose output disappeared.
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

fn create_view(
    rc: &Rc<RefCell<AppState>>,
    surface_idx: usize,
    monitor: Option<gtk::gdk::Monitor>,
    output: String,
) {
    let (view_id, app, shared) = {
        let mut st = rc.borrow_mut();
        let view_id = st.next_view_id;
        st.next_view_id = st.next_view_id.wrapping_add(1);
        if view_id == 0 {
            st.next_view_id = 1;
        }
        let app = st.app.clone();
        let shared = st.shared.clone();
        (view_id, app, shared)
    };
    let spec = shared.manifest.surfaces[surface_idx].clone();
    let weak: Weak<RefCell<AppState>> = Rc::downgrade(rc);

    let window = gtk::ApplicationWindow::new(&app);
    window.set_title(Some(&format!("webdesk-{}", spec.id)));
    apply_layer_shell(&window, &spec, monitor.as_ref());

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
    let debug_console = std::env::var("WEBDESK_DEBUG").ok().as_deref() == Some("1");
    settings.set_enable_write_console_messages_to_stdout(debug_console);
    let view = WebView::builder()
        .settings(&settings)
        .user_content_manager(&ucm)
        .build();
    view.set_hexpand(true);
    view.set_vexpand(true);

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
        view.connect_web_process_terminated(move |view, reason| {
            eprintln!(
                "webdesk-host: web process terminated surface={surface_id} reason={reason:?}; reloading"
            );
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
        });
    }
    window.present();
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
    for (monitor, output) in matching_monitors(&spec) {
        create_view(rc, surface_idx, monitor, output);
    }
    Ok(json!({ "ok": true }))
}

fn hide_surface(rc: &Rc<RefCell<AppState>>, surface_id: &str) -> Result<Value, HostError> {
    {
        let st = rc.borrow();
        if st.shared.manifest.surface(surface_id).is_none() {
            return Err(HostError::new(
                "not-found",
                format!("unknown surface {surface_id:?}"),
            ));
        }
    }
    rc.borrow_mut()
        .surface_visible
        .insert(surface_id.to_string(), false);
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
            let snapshot = rc.borrow().shared.mirror.snapshot(&spec.id);
            queue_reply(rc, view_id, request_id, Ok(snapshot));
        }
        "host.info" => {
            let info = rc.borrow().shared.mirror.host_info(&spec.id);
            queue_reply(rc, view_id, request_id, Ok(info));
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
        "OK: manifest version {} with {} surface(s): {}",
        manifest.version,
        manifest.surfaces.len(),
        manifest
            .surfaces
            .iter()
            .map(|s| s.id.as_str())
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

    // Background SSE listener: any event refreshes the relevant snapshot.
    {
        let bridge = client.clone();
        let mirror = mirror.clone();
        thread::spawn(move || loop {
            let result = bridge.stream_events(|event| {
                let kind = event.get("type").and_then(Value::as_str).unwrap_or("");
                if kind == "bridge-connected" {
                    eprintln!("webdesk-host: bridge event stream connected");
                    mirror.refresh_full(&bridge);
                } else {
                    mirror.refresh_state(&bridge);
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
            mirror.refresh_stats(&bridge);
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
            }
        });
    }

    let shared = Rc::new(Shared {
        mirror,
        manifest,
        ui_base,
        cmd_tx,
        reply_rx: Mutex::new(reply_rx),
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
            if let Some(session) = webkit6::NetworkSession::default() {
                session.connect_download_started(|_session, download| {
                    eprintln!("webdesk-host: blocked download");
                    download.cancel();
                });
            }
            let initial_visible: HashMap<String, bool> = shared
                .manifest
                .surfaces
                .iter()
                .map(|spec| (spec.id.clone(), spec.visible))
                .collect();
            let rc = Rc::new(RefCell::new(AppState {
                shared: shared.clone(),
                app: app.clone(),
                views: Vec::new(),
                surface_visible: initial_visible,
                rate_limits: HashMap::new(),
                next_view_id: 1,
                last_generation: shared.mirror.generation(),
                pending_replies: Vec::new(),
            }));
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
            glib::timeout_add_local(Duration::from_millis(30), move || {
                poll_worker_replies(&poll_rc);
                flush_local_replies(&poll_rc);
                broadcast_state(&poll_rc);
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
    use super::{is_known_method, navigation_allowed, RateLimit};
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
    fn host_methods_are_allowlisted() {
        for method in [
            "state.snapshot",
            "host.info",
            "surface.list",
            "windows.focus",
            "windows.close",
            "windows.moveToWorkspace",
            "workspace.activate",
            "apps.launch",
            "template.command",
            "template.state",
            "surface.show",
            "surface.hide",
            "theme.set",
            "theme.setFor",
            "stats.subscribe",
        ] {
            assert!(is_known_method(method), "{method} should be known");
        }
        for method in ["", "spawn", "eval", "raw.get", "windows.explode", "/api/windows"] {
            assert!(!is_known_method(method), "{method:?} must be rejected");
        }
    }
}
