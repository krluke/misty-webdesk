use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const KNOWN_CAPABILITIES: &[&str] = &[
    "windows",
    "workspace",
    "template",
    "apps",
    "stats",
    "theme",
    "providers",
    "host.surface",
    "host.diagnostics",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LayerKind {
    Background,
    Bottom,
    Top,
    Overlay,
}

impl LayerKind {
    pub fn as_str(self) -> &'static str {
        match self {
            LayerKind::Background => "background",
            LayerKind::Bottom => "bottom",
            LayerKind::Top => "top",
            LayerKind::Overlay => "overlay",
        }
    }

    pub fn gtk_layer(self) -> gtk4_layer_shell::Layer {
        match self {
            LayerKind::Background => gtk4_layer_shell::Layer::Background,
            LayerKind::Bottom => gtk4_layer_shell::Layer::Bottom,
            LayerKind::Top => gtk4_layer_shell::Layer::Top,
            LayerKind::Overlay => gtk4_layer_shell::Layer::Overlay,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum KeyboardKind {
    None,
    OnDemand,
    Exclusive,
}

impl KeyboardKind {
    pub fn gtk_mode(self) -> gtk4_layer_shell::KeyboardMode {
        match self {
            KeyboardKind::None => gtk4_layer_shell::KeyboardMode::None,
            KeyboardKind::OnDemand => gtk4_layer_shell::KeyboardMode::OnDemand,
            KeyboardKind::Exclusive => gtk4_layer_shell::KeyboardMode::Exclusive,
        }
    }
}

fn default_keyboard() -> KeyboardKind {
    KeyboardKind::None
}

/// Manifest-level pointer input policy for a WebKit surface.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PointerInput {
    Auto,
    None,
}

impl Default for PointerInput {
    fn default() -> Self {
        PointerInput::Auto
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SurfaceEngine {
    Webkit,
    Native,
}

impl Default for SurfaceEngine {
    fn default() -> Self {
        SurfaceEngine::Webkit
    }
}

fn default_native_hud() -> bool {
    true
}

fn default_native_transition_ms() -> u32 {
    900
}

fn default_native_word() -> String {
    "WEB DESK".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativePaletteSpec {
    pub name: String,
    pub accent: String,
    pub accent2: String,
    pub base: String,
    pub deep: String,
    #[serde(default)]
    pub glow_a: Option<String>,
    #[serde(default)]
    pub glow_b: Option<String>,
    #[serde(default)]
    pub glow_c: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NativeBackgroundSpec {
    #[serde(default = "default_native_hud")]
    pub hud: bool,
    #[serde(default = "default_native_transition_ms")]
    pub transition_ms: u32,
    #[serde(default = "default_native_word")]
    pub word: String,
    #[serde(default)]
    pub palettes: Vec<NativePaletteSpec>,
}

impl Default for NativeBackgroundSpec {
    fn default() -> Self {
        Self {
            hud: default_native_hud(),
            transition_ms: default_native_transition_ms(),
            word: default_native_word(),
            palettes: Vec::new(),
        }
    }
}

pub(crate) fn parse_hex_color(value: &str) -> Option<(u8, u8, u8)> {
    let hex = value.strip_prefix('#')?;
    if hex.len() != 6 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let r = u8::from_str_radix(&hex[0..2], 16).ok()?;
    let g = u8::from_str_radix(&hex[2..4], 16).ok()?;
    let b = u8::from_str_radix(&hex[4..6], 16).ok()?;
    Some((r, g, b))
}

fn default_visible() -> bool {
    true
}

fn default_output() -> String {
    "*".to_string()
}

fn default_on_show() -> String {
    "focus".to_string()
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Margin {
    #[serde(default)]
    pub top: i32,
    #[serde(default)]
    pub right: i32,
    #[serde(default)]
    pub bottom: i32,
    #[serde(default)]
    pub left: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SurfaceSpec {
    pub id: String,
    #[serde(default)]
    pub page: String,
    #[serde(default)]
    pub engine: SurfaceEngine,
    pub layer: LayerKind,
    #[serde(default)]
    pub anchor: Vec<String>,
    #[serde(default)]
    pub width: i32,
    #[serde(default)]
    pub height: i32,
    #[serde(default)]
    pub margin: Margin,
    #[serde(default)]
    pub exclusive_zone: i32,
    #[serde(default = "default_keyboard")]
    pub keyboard: KeyboardKind,
    #[serde(default = "default_visible")]
    pub visible: bool,
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub namespace: Option<String>,
    #[serde(default = "default_output")]
    pub output: String,
    #[serde(default = "default_on_show")]
    pub on_show: String,
    #[serde(default)]
    pub native_background: Option<NativeBackgroundSpec>,
    /// Keep a hidden surface's WebView warm for this many milliseconds after
    /// `surface.hide`, so rapid show/hide cycles do not respawn the process.
    #[serde(default)]
    pub hidden_cache_ms: u32,
    /// Render the WebKit surface with a transparent background (WebKit only).
    /// The page must keep `html`/`body` transparent.
    #[serde(default)]
    pub transparent: bool,
    /// Pointer input policy: `"auto"` (default) or `"none"` (empty input region).
    #[serde(default, rename = "input")]
    pub input: PointerInput,
}

impl SurfaceSpec {
    pub fn namespace_value(&self) -> String {
        self.namespace
            .clone()
            .unwrap_or_else(|| format!("webdesk-{}", self.id))
    }

    pub fn has_capability(&self, cap: &str) -> bool {
        self.capabilities.iter().any(|c| c == cap)
    }

    /// Whether the surface may invoke a host method. Baseline read-only methods
    /// are always allowed; everything else is matched by capability.
    pub fn allows_method(&self, method: &str) -> bool {
        if matches!(method, "state.snapshot" | "host.info" | "surface.list") {
            return true;
        }
        let cap = match method {
            "surface.show" | "surface.hide" | "surface.setKeyboard" | "surface.setInput" => {
                "host.surface"
            }
            "host.diagnostics" => "host.diagnostics",
            _ => match method.split_once('.') {
                Some((head, _)) => head,
                None => return false,
            },
        };
        self.has_capability(cap)
    }

    pub fn surface_info(&self, output: &str, visible: bool) -> serde_json::Value {
        serde_json::json!({
            "id": self.id,
            "output": output,
            "layer": self.layer.as_str(),
            "width": self.width,
            "height": self.height,
            "scale": 1.0,
            "visible": visible,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderKind {
    File,
    Command,
}

impl ProviderKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ProviderKind::File => "file",
            ProviderKind::Command => "command",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderFormat {
    Json,
    Text,
}

impl ProviderFormat {
    pub fn as_str(self) -> &'static str {
        match self {
            ProviderFormat::Json => "json",
            ProviderFormat::Text => "text",
        }
    }
}

fn default_provider_format() -> ProviderFormat {
    ProviderFormat::Text
}

fn default_provider_interval() -> u64 {
    5_000
}

fn default_provider_timeout() -> u64 {
    2_000
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProviderSpec {
    pub id: String,
    pub kind: ProviderKind,
    #[serde(default = "default_provider_format")]
    pub format: ProviderFormat,
    #[serde(default = "default_provider_interval")]
    pub interval_ms: u64,
    #[serde(default = "default_provider_timeout")]
    pub timeout_ms: u64,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub command: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u32,
    pub surfaces: Vec<SurfaceSpec>,
    #[serde(default)]
    pub providers: Vec<ProviderSpec>,
}

impl Manifest {
    pub fn parse(json: &str) -> Result<Self, Vec<String>> {
        let manifest: Manifest = serde_json::from_str(json)
            .map_err(|e| vec![format!("manifest JSON error: {e}")])?;
        manifest.validate()?;
        Ok(manifest)
    }

    pub fn validate(&self) -> Result<(), Vec<String>> {
        let mut errors = Vec::new();
        if self.version != 1 {
            errors.push(format!("unsupported manifest version {} (expected 1)", self.version));
        }
        if self.surfaces.is_empty() {
            errors.push("manifest must declare at least one surface".to_string());
        }
        let mut ids = HashSet::new();
        for surface in &self.surfaces {
            if !valid_id(&surface.id) {
                errors.push(format!(
                    "surface id {:?} must match [a-z0-9][a-z0-9_-]* and be <= 32 bytes",
                    surface.id
                ));
            }
            if !ids.insert(surface.id.clone()) {
                errors.push(format!("duplicate surface id {:?}", surface.id));
            }
            if surface.page.is_empty() {
                if surface.engine == SurfaceEngine::Webkit {
                    errors.push(format!(
                        "surface {:?} page: required for webkit surfaces",
                        surface.id
                    ));
                }
            } else if let Err(e) = validate_page(&surface.page) {
                errors.push(format!("surface {:?} page: {e}", surface.id));
            }
            if surface.hidden_cache_ms > 300_000 {
                errors.push(format!(
                    "surface {:?}: hiddenCacheMs must be <= 300000",
                    surface.id
                ));
            }
            if surface.engine == SurfaceEngine::Native
                && !matches!(surface.layer, LayerKind::Background)
            {
                errors.push(format!(
                    "surface {:?}: native engine is only supported on background surfaces",
                    surface.id
                ));
            }
            if surface.transparent && surface.engine == SurfaceEngine::Native {
                errors.push(format!(
                    "surface {:?}: transparent is only supported for webkit surfaces",
                    surface.id
                ));
            }
            match (&surface.engine, &surface.native_background) {
                (SurfaceEngine::Webkit, Some(_)) => errors.push(format!(
                    "surface {:?}: nativeBackground is only valid with engine native",
                    surface.id
                )),
                (SurfaceEngine::Native, Some(native)) => {
                    if native.palettes.len() > 32 {
                        errors.push(format!(
                            "surface {:?}: nativeBackground supports at most 32 palettes",
                            surface.id
                        ));
                    }
                    if native.transition_ms > 5_000 {
                        errors.push(format!(
                            "surface {:?}: nativeBackground.transitionMs must be <= 5000",
                            surface.id
                        ));
                    }
                    if native.word.len() > 64 {
                        errors.push(format!(
                            "surface {:?}: nativeBackground.word must be <= 64 bytes",
                            surface.id
                        ));
                    }
                    for (i, palette) in native.palettes.iter().enumerate() {
                        if palette.name.is_empty() || palette.name.len() > 64 {
                            errors.push(format!(
                                "surface {:?}: nativeBackground.palettes[{i}].name must be 1..=64 bytes",
                                surface.id
                            ));
                        }
                        for (key, value) in [
                            ("accent", &palette.accent),
                            ("accent2", &palette.accent2),
                            ("base", &palette.base),
                            ("deep", &palette.deep),
                            ("glowA", palette.glow_a.as_ref().unwrap_or(&palette.accent)),
                            ("glowB", palette.glow_b.as_ref().unwrap_or(&palette.accent2)),
                            ("glowC", palette.glow_c.as_ref().unwrap_or(&palette.accent)),
                        ] {
                            if parse_hex_color(value).is_none() {
                                errors.push(format!(
                                    "surface {:?}: nativeBackground.palettes[{i}].{key} must be #rrggbb",
                                    surface.id
                                ));
                            }
                        }
                    }
                }
                _ => {}
            }
            if surface.width < 0 || surface.height < 0 {
                errors.push(format!("surface {:?}: width/height must be >= 0", surface.id));
            }
            if surface.margin.top < 0
                || surface.margin.right < 0
                || surface.margin.bottom < 0
                || surface.margin.left < 0
            {
                errors.push(format!("surface {:?}: margins must be >= 0", surface.id));
            }
            if surface.exclusive_zone < -1 {
                errors.push(format!(
                    "surface {:?}: exclusiveZone must be >= -1",
                    surface.id
                ));
            }
            if surface.exclusive_zone != 0
                && !matches!(surface.layer, LayerKind::Top | LayerKind::Bottom)
            {
                errors.push(format!(
                    "surface {:?}: exclusiveZone is only valid on top/bottom layers",
                    surface.id
                ));
            }
            let mut anchors = HashSet::new();
            for anchor in &surface.anchor {
                if !matches!(anchor.as_str(), "top" | "bottom" | "left" | "right") {
                    errors.push(format!(
                        "surface {:?}: unknown anchor {:?}",
                        surface.id, anchor
                    ));
                }
                if !anchors.insert(anchor.clone()) {
                    errors.push(format!(
                        "surface {:?}: duplicate anchor {:?}",
                        surface.id, anchor
                    ));
                }
            }
            let mut caps = HashSet::new();
            for cap in &surface.capabilities {
                if !KNOWN_CAPABILITIES.contains(&cap.as_str()) {
                    errors.push(format!(
                        "surface {:?}: unknown capability {:?}",
                        surface.id, cap
                    ));
                }
                if !caps.insert(cap.clone()) {
                    errors.push(format!(
                        "surface {:?}: duplicate capability {:?}",
                        surface.id, cap
                    ));
                }
            }
            let namespace = surface.namespace_value();
            if !valid_namespace(&namespace) {
                errors.push(format!(
                    "surface {:?}: namespace {:?} must match [a-zA-Z0-9_-]+ and be <= 64 bytes",
                    surface.id, namespace
                ));
            }
            if surface.output.is_empty() {
                errors.push(format!("surface {:?}: output must not be empty", surface.id));
            }
            if !matches!(surface.on_show.as_str(), "focus" | "passive") {
                errors.push(format!(
                    "surface {:?}: onShow must be \"focus\" or \"passive\"",
                    surface.id
                ));
            }
        }
        let mut provider_ids = HashSet::new();
        for provider in &self.providers {
            if !valid_id(&provider.id) {
                errors.push(format!(
                    "provider id {:?} must match [a-z0-9][a-z0-9_-]* and be <= 32 bytes",
                    provider.id
                ));
            }
            if !provider_ids.insert(provider.id.clone()) {
                errors.push(format!("duplicate provider id {:?}", provider.id));
            }
            if !(1_000..=3_600_000).contains(&provider.interval_ms) {
                errors.push(format!(
                    "provider {:?}: intervalMs must be between 1000 and 3600000",
                    provider.id
                ));
            }
            if !(100..=30_000).contains(&provider.timeout_ms) {
                errors.push(format!(
                    "provider {:?}: timeoutMs must be between 100 and 30000",
                    provider.id
                ));
            }
            match provider.kind {
                ProviderKind::File => {
                    match provider.path.as_deref() {
                        Some(path)
                            if path.starts_with('/')
                                && path.len() <= 4096
                                && !path.contains('\0')
                                && !path.chars().any(|c| c.is_control()) => {}
                        Some(_) => errors.push(format!(
                            "provider {:?}: file path must be an absolute path <= 4096 bytes without control characters",
                            provider.id
                        )),
                        None => errors.push(format!(
                            "provider {:?}: file providers require path",
                            provider.id
                        )),
                    }
                    if provider.command.is_some() {
                        errors.push(format!(
                            "provider {:?}: command is only valid for command providers",
                            provider.id
                        ));
                    }
                }
                ProviderKind::Command => {
                    match provider.command.as_deref() {
                        Some(argv)
                            if !argv.is_empty()
                                && argv.len() <= 32
                                && !argv[0].is_empty()
                                && argv.iter().all(|arg| {
                                    arg.len() <= 2048
                                        && !arg.contains('\0')
                                        && !arg.chars().any(|c| c.is_control())
                                })
                                && argv.iter().map(|arg| arg.len() + 1).sum::<usize>() <= 8192 => {}
                        Some(_) => errors.push(format!(
                            "provider {:?}: command must be 1..=32 argv items, each <= 2048 bytes without control characters, total <= 8192 bytes",
                            provider.id
                        )),
                        None => errors.push(format!(
                            "provider {:?}: command providers require command argv",
                            provider.id
                        )),
                    }
                    if provider.path.is_some() {
                        errors.push(format!(
                            "provider {:?}: path is only valid for file providers",
                            provider.id
                        ));
                    }
                }
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors)
        }
    }

    pub fn surface(&self, id: &str) -> Option<&SurfaceSpec> {
        self.surfaces.iter().find(|s| s.id == id)
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 32
        && id
            .bytes()
            .next()
            .is_some_and(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-')
}

fn valid_namespace(ns: &str) -> bool {
    !ns.is_empty()
        && ns.len() <= 64
        && ns
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn validate_page(page: &str) -> Result<(), String> {
    if page.is_empty() {
        return Err("page must not be empty".to_string());
    }
    if page.starts_with('/') || page.starts_with('\\') || page.contains("://") || page.starts_with("//")
    {
        return Err("page must be a relative URL".to_string());
    }
    if page.contains('\\') || page.contains('\0') {
        return Err("page contains disallowed characters".to_string());
    }
    if page.chars().any(|c| c.is_control()) {
        return Err("page contains control characters".to_string());
    }
    let path = page.split_once('?').map(|(p, _)| p).unwrap_or(page);
    let path = path.split_once('#').map(|(p, _)| p).unwrap_or(path);
    if path.split('/').any(|seg| seg == ".." || seg == ".") {
        return Err("page must not contain . or .. path segments".to_string());
    }
    Ok(())
}

/// Join an allowed Web UI base URL and a manifest-relative page.
pub fn resolve_page_url(base: &str, page: &str) -> String {
    if base.ends_with('/') {
        format!("{base}{page}")
    } else {
        format!("{base}/{page}")
    }
}

/// Derive the UI base URL from a manifest URL or fall back to the bridge's
/// active-template `/ui/webdesk/` namespace.
pub fn derive_ui_base(manifest_source: Option<&str>, bridge_base: &str) -> String {
    if let Some(src) = manifest_source {
        if src.contains("://") {
            if let Some((prefix, _)) = src.rsplit_once('/') {
                return format!("{prefix}/");
            }
        }
    }
    format!("{}/ui/webdesk/", bridge_base.trim_end_matches('/'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valid_manifest() -> &'static str {
        r#"{
          "version": 1,
          "surfaces": [
            {"id":"background","page":"background.html","layer":"background","anchor":["top","bottom","left","right"],"keyboard":"none","capabilities":[]},
            {"id":"panel","page":"index.html?surface=panel","layer":"top","anchor":["top","left","right"],"height":36,"exclusiveZone":36,"keyboard":"on_demand","capabilities":["windows","workspace","template"]},
            {"id":"overlay","page":"index.html?surface=overlay","layer":"overlay","anchor":["top","bottom","left","right"],"keyboard":"exclusive","visible":false,"capabilities":["host.surface"]}
          ]
        }"#
    }

    #[test]
    fn parses_and_validates_manifest() {
        let m = Manifest::parse(valid_manifest()).expect("valid manifest");
        assert_eq!(m.surfaces.len(), 3);
        let panel = m.surface("panel").expect("panel");
        assert_eq!(panel.namespace_value(), "webdesk-panel");
        assert_eq!(panel.keyboard, KeyboardKind::OnDemand);
        assert!(!m.surface("overlay").expect("overlay").visible);
        assert!(panel.allows_method("template.command"));
        assert!(!m.surface("background").unwrap().allows_method("template.command"));
        assert!(m.surface("overlay").unwrap().allows_method("surface.show"));
        assert!(!panel.allows_method("surface.show"));
    }

    #[test]
    fn rejects_bad_manifest_fields() {
        let bad = r#"{
          "version": 2,
          "surfaces": [
            {"id":"Bad ID","page":"../x.html","layer":"top","exclusiveZone":1,"capabilities":["nope"]},
            {"id":"Bad ID","page":"x.html","layer":"background","exclusiveZone":5}
          ]
        }"#;
        let errors = Manifest::parse(bad).expect_err("must reject");
        let text = errors.join("\n");
        assert!(text.contains("unsupported manifest version"));
        assert!(text.contains("surface id"));
        assert!(text.contains("duplicate surface id"));
        assert!(text.contains("page"));
        assert!(text.contains("unknown capability"));
        assert!(text.contains("only valid on top/bottom"));
    }

    #[test]
    fn capability_enforcement_covers_baseline_and_prefixes() {
        let m = Manifest::parse(valid_manifest()).expect("valid manifest");
        let background = m.surface("background").expect("background");
        for method in ["state.snapshot", "host.info", "surface.list"] {
            assert!(background.allows_method(method), "baseline {method}");
        }
        for method in [
            "windows.focus",
            "workspace.activate",
            "template.command",
            "apps.launch",
            "stats.subscribe",
            "theme.set",
            "surface.show",
            "surface.hide",
            "surface.setKeyboard",
            "surface.setInput",
        ] {
            assert!(!background.allows_method(method), "background must deny {method}");
        }

        let overlay = m.surface("overlay").expect("overlay");
        assert!(overlay.allows_method("surface.show"));
        assert!(overlay.allows_method("surface.hide"));
        assert!(overlay.allows_method("surface.setKeyboard"));
        assert!(overlay.allows_method("surface.setInput"));
        assert!(!overlay.allows_method("windows.focus"));

        let panel = m.surface("panel").expect("panel");
        assert!(panel.allows_method("windows.focus"));
        assert!(panel.allows_method("windows.setFlags"));
        assert!(panel.allows_method("windows.move"));
        assert!(panel.allows_method("windows.resize"));
        assert!(panel.allows_method("workspace.activate"));
        assert!(panel.allows_method("template.command"));
        assert!(!panel.allows_method("surface.show"));
        assert!(!panel.allows_method("theme.set"));
    }

    #[test]
    fn parses_transparent_and_input_passthrough_surface_fields() {
        let raw = r#"{
          "version": 1,
          "surfaces": [
            {"id":"chrome","page":"index.html","layer":"overlay","transparent":true,"input":"none","capabilities":["host.surface"]},
            {"id":"background","engine":"native","layer":"background"}
          ]
        }"#;
        let m = Manifest::parse(raw).expect("valid manifest");
        let chrome = m.surface("chrome").expect("chrome");
        assert!(chrome.transparent);
        assert_eq!(chrome.input, crate::manifest::PointerInput::None);
        assert!(chrome.allows_method("surface.setInput"));
        let bg = m.surface("background").expect("background");
        assert!(!bg.transparent);
        assert_eq!(bg.input, crate::manifest::PointerInput::Auto);

        let bad = r#"{
          "version": 1,
          "surfaces": [
            {"id":"background","engine":"native","layer":"background","transparent":true}
          ]
        }"#;
        let errors = Manifest::parse(bad).expect_err("native transparent rejected");
        assert!(errors.join("
").contains("transparent is only supported for webkit surfaces"));
    }

    #[test]
    fn parses_native_background_and_rejects_misuse() {
        let raw = r##"{
          "version": 1,
          "surfaces": [
            {
              "id": "background",
              "engine": "native",
              "layer": "background",
              "anchor": ["top", "bottom", "left", "right"],
              "nativeBackground": {
                "hud": true,
                "transitionMs": 400,
                "word": "MISTY",
                "palettes": [
                  {"name":"Core","accent":"#6fb6ff","accent2":"#67f0d0","base":"#071529","deep":"#020711","glowA":"#6fb6ff"}
                ]
              }
            },
            {"id":"panel","page":"index.html","layer":"top"}
          ]
        }"##;
        let m = Manifest::parse(raw).expect("native manifest");
        let bg = m.surface("background").expect("background");
        assert_eq!(bg.engine, SurfaceEngine::Native);
        let native = bg.native_background.as_ref().expect("native config");
        assert_eq!(native.transition_ms, 400);
        assert_eq!(native.palettes[0].name, "Core");

        let bad = r##"{
          "version": 1,
          "surfaces": [
            {"id":"panel","page":"index.html","layer":"top","engine":"native"},
            {"id":"bg","page":"bg.html","engine":"webkit","layer":"background","nativeBackground":{}},
            {"id":"badbg","engine":"native","layer":"background","nativeBackground":{"palettes":[{"name":"x","accent":"red","accent2":"#000000","base":"#000000","deep":"#000000"}]}},
            {"id":"web","engine":"webkit","layer":"background"}
          ]
        }"##;
        let errors = Manifest::parse(bad).expect_err("invalid native surfaces").join("\n");
        assert!(errors.contains("only supported on background"));
        assert!(errors.contains("only valid with engine native"));
        assert!(errors.contains("must be #rrggbb"));
        assert!(errors.contains("required for webkit surfaces"));
    }

    #[test]
    fn hidden_cache_ms_defaults_and_bounds() {
        let raw = r#"{
          "version": 1,
          "surfaces": [
            {"id":"panel","page":"index.html","layer":"top"},
            {"id":"overlay","page":"index.html?surface=overlay","layer":"overlay","visible":false,"hiddenCacheMs":5000}
          ]
        }"#;
        let m = Manifest::parse(raw).expect("cache manifest");
        assert_eq!(m.surface("panel").unwrap().hidden_cache_ms, 0);
        assert_eq!(m.surface("overlay").unwrap().hidden_cache_ms, 5000);

        let bad = r#"{
          "version": 1,
          "surfaces": [
            {"id":"overlay","page":"index.html","layer":"overlay","hiddenCacheMs":300001}
          ]
        }"#;
        let errors = Manifest::parse(bad).expect_err("cache limit").join("\n");
        assert!(errors.contains("hiddenCacheMs must be <= 300000"));
    }

    #[test]
    fn parses_and_validates_user_providers() {
        let raw = r#"{
          "version": 1,
          "surfaces": [
            {"id":"panel","page":"index.html","layer":"top","capabilities":["providers"]}
          ],
          "providers": [
            {"id":"loadavg","kind":"file","path":"/proc/loadavg","intervalMs":5000},
            {"id":"weather","kind":"command","command":["weather","--json"],"format":"json","intervalMs":30000,"timeoutMs":1500}
          ]
        }"#;
        let m = Manifest::parse(raw).expect("valid provider manifest");
        assert_eq!(m.providers.len(), 2);
        let load = m
            .providers
            .iter()
            .find(|p| p.id == "loadavg")
            .expect("loadavg");
        assert_eq!(load.kind, ProviderKind::File);
        assert_eq!(load.format, ProviderFormat::Text);
        assert_eq!(load.interval_ms, 5000);
        let weather = m
            .providers
            .iter()
            .find(|p| p.id == "weather")
            .expect("weather");
        assert_eq!(weather.kind, ProviderKind::Command);
        assert_eq!(weather.format, ProviderFormat::Json);
        assert_eq!(weather.timeout_ms, 1500);
        assert!(m.surface("panel").unwrap().allows_method("providers.list"));
        assert!(m.surface("panel").unwrap().allows_method("providers.get"));
    }

    #[test]
    fn rejects_bad_provider_specs() {
        let bad = r#"{
          "version": 1,
          "surfaces": [
            {"id":"panel","page":"index.html","layer":"top"}
          ],
          "providers": [
            {"id":"Bad ID","kind":"file","path":"relative.txt","intervalMs":100},
            {"id":"Bad ID","kind":"file","command":["echo"],"path":"/tmp/x"},
            {"id":"cmd","kind":"command","command":[]},
            {"id":"cmd2","kind":"command","command":["ok"],"path":"/tmp/x","timeoutMs":5}
          ]
        }"#;
        let errors = Manifest::parse(bad).expect_err("must reject bad providers");
        let text = errors.join("\n");
        assert!(text.contains("provider id"));
        assert!(text.contains("duplicate provider id"));
        assert!(text.contains("file path must be an absolute"));
        assert!(text.contains("intervalMs"));
        assert!(text.contains("command must be 1..=32 argv items"));
        assert!(text.contains("only valid for file providers"));
        assert!(text.contains("timeoutMs"));
        let unknown = r#"{
          "version": 1,
          "surfaces": [{"id":"panel","page":"index.html","layer":"top"}],
          "providers": [{"id":"p","kind":"command","command":["ok"],"unknownField":true}]
        }"#;
        assert!(Manifest::parse(unknown).is_err());
    }

    #[test]
    fn page_urls_are_joined_under_ui_base() {
        let base = derive_ui_base(Some("http://127.0.0.1:3939/ui/webdesk/webdesk.json"), "http://127.0.0.1:3939");
        assert_eq!(base, "http://127.0.0.1:3939/ui/webdesk/");
        assert_eq!(
            resolve_page_url(&base, "index.html?surface=panel"),
            "http://127.0.0.1:3939/ui/webdesk/index.html?surface=panel"
        );
        assert_eq!(
            derive_ui_base(None, "http://127.0.0.1:3935/"),
            "http://127.0.0.1:3935/ui/webdesk/"
        );
    }
}
