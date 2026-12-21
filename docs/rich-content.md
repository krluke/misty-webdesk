# Optional Rich Content (Canvas / WebGL / 3D)

WebDesk's daily UI stays HTML/CSS/SVG/JS/TS, and p5.js / Three.js are **not**
required dependencies or vendored assets. The host and manifest can still carry
optional rich content when a user wants it:

- **Isolation model:** every manifest surface is its own layer-shell surface and
  its own `WebKitWebView` / `WebKitWebProcess`. Put rich content on a dedicated
  surface (for example `background`, or a separate effect surface) with
  `"capabilities": []` (or only the minimal capabilities it needs). It cannot
  call window/template/provider RPCs beyond the read-only baseline.
- **Assets:** serve scripts and data from the active Template's `/ui/webdesk/`
  (self origin). CSP is `script-src 'self'`, so keep scripts as external files
  under `/ui/webdesk/`. No CDN or external network is allowed
  (`connect-src 'none'`, `default-src 'self'`).
- **Engine policy:** WebKitGTK's `default-content-security-policy` applies like
  an HTTP header to all loaded content/navigation; user bootstrap scripts and
  `evaluate_javascript` bypass CSP by design.
- **Verified feasibility (nested E2E, 2026-12-21):** Canvas 2D context creation
  and fill succeeded; WebGL2 context creation (`WebGL 2.0`), green clear, and
  `readPixels` readback `0,255,0,255` succeeded under the production CSP and
  network policy.
- **Performance:** rich animation cost belongs to the dedicated surface's
  WebProcess. Measure with `scripts/perf-host.sh` or a dedicated fixture; do not
  put continuous full-screen animation on the default idle background.
- **Dependencies:** if a user chooses p5.js/Three.js, it is their own optional
  asset (or an external Template dependency) served from `/ui/`; it is not added
  to the WebDesk package or slimmed reference template.
