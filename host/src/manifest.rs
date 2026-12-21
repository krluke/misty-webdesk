use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub const KNOWN_CAPABILITIES: &[&str] = &[
    "windows",
    "workspace",
    "template",
    "apps",
    "stats",
    "theme",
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
    pub page: String,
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
            "surface.show" | "surface.hide" => "host.surface",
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

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Manifest {
    pub version: u32,
    pub surfaces: Vec<SurfaceSpec>,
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
            if let Err(e) = validate_page(&surface.page) {
                errors.push(format!("surface {:?} page: {e}", surface.id));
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
        ] {
            assert!(!background.allows_method(method), "background must deny {method}");
        }

        let overlay = m.surface("overlay").expect("overlay");
        assert!(overlay.allows_method("surface.show"));
        assert!(overlay.allows_method("surface.hide"));
        assert!(!overlay.allows_method("windows.focus"));

        let panel = m.surface("panel").expect("panel");
        assert!(panel.allows_method("windows.focus"));
        assert!(panel.allows_method("workspace.activate"));
        assert!(panel.allows_method("template.command"));
        assert!(!panel.allows_method("surface.show"));
        assert!(!panel.allows_method("theme.set"));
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
