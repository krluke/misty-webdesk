# WebDesk Template Guide（Template 作者向けクックブック）

Misty WebDesk の Template は、**Misty Core 側の「ウィンドウ管理の頭脳」** と
**Web 側の「見た目・操作 UI」** をひとつのパッケージにしたものです。
このガイドでは、独自 Template を作るための最小構成から、レイアウト・状態・
プロバイダ・背景・デバッグまでを実例付きで説明します。

参考実装は `templates/webdesk/` にあります。まずは動く参照実装を読むのが最短です。

---

## 1. Template の構成

```text
my-template/
  template.json                 # 名前・説明・requires
  config.js                     # Misty Core が読む Template JS（レイアウト/ルール/キー）
  lib/                          # config.js から @misty-import するビルド済み JS
  ui/
    webdesk/
      webdesk.json              # webdesk-host が読むサーフェス/プロバイダ manifest
      index.html                # Web UI（panel / overlay など）
      assets...                 # CSS / JS / 画像（すべてローカル配信）
```

責務の分担:

| 層 | 役割 | 担当 |
|---|---|---|
| Misty Core | Wayland、出力、入力、合成、bridge、Template 実行 | Rust |
| `config.js` / `lib/` | レイアウト、キーバインド、window rules、input policy、workspace | Template JS |
| `webdesk-host` | layer-shell サーフェス、WebView、bridge 中継、provider | Rust |
| `ui/webdesk/*` | パネル・オーバーレイ・背景・設定 UI などの表現 | HTML/CSS/JS/TS |
| `webdesk.json` | サーフェス構成、capability、プロバイダ、native/WebKit 背景 | JSON |

### `template.json` の最小例

```json
{
  "name": "mydesk",
  "displayName": "My Desk",
  "description": "Custom Misty WebDesk template",
  "author": "you",
  "version": "0.1.0",
  "requires": { "api": 1, "minVersion": "0.1.0" }
}
```

NixOS の Ly セッション一覧では、`template.json` の `displayName` が
ログイン画面のセッション名として使われます（未指定・不正 JSON 時は
`Misty WebDesk (<template name>)` にフォールバック）。`description` は
セッションの `Comment` に使われます。`template.json` を編集すると
`programs.mistyWebdesk` の同期サービスが `/run/misty-webdesk/wayland-sessions`
を更新するため、NixOS の再ビルドは不要です（Ly が一覧を再読み込みする
タイミングで反映されます）。

Template は `$MISTY_TEMPLATE_DIR`、`./templates`、`~/.config/misty/templates`、
`/usr/share/misty/templates` の順で探索されます。外部 Template を試すときは:

```sh
MISTY_TEMPLATE_DIR="$HOME/my-templates" misty-compositor --template mydesk
```

検証:

```sh
misty-compositor --check-template mydesk
webdesk-host --check-manifest "$HOME/my-templates/mydesk/ui/webdesk/webdesk.json"
```

---

## 2. 最小の `config.js`

Template の JS は Misty Core の `deno_core` 上で実行されます。DOM はありません。
レイアウト関数と `Misty.*` API だけを使います。

```js
// 最小: カラム配置 + 公開状態
const MODES = ["columns", "grid", "master"];

function layoutWindows(windows, output) {
  const gap = 12;
  const n = Math.max(1, windows.length);
  const w = Math.floor((output.w - gap * (n - 1)) / n);
  return windows.map((win, i) => ({
    id: win.id,
    x: i * (w + gap),
    y: 0,
    w,
    h: output.h,
    output: output.name,
  }));
}

globalThis.__misty_on_layout = (windows, output) => layoutWindows(windows, output);

Misty.publishTemplateState({
  layout: { mode: "columns", gap: 12 },
  modes: MODES,
});

Misty.setKeybinds([
  { mods: ["logo"], code: 36, action: "spawn:foot" },
]);
```

実用上は `config.js` から `//@misty-import "./lib/layout.js"` で TypeScript の
ビルド成果物を読み込む構成を推奨します（参照実装は `src/template/layout.ts` →
`templates/webdesk/lib/layout.js`）。

### レイアウトで必ず守ること

- `__misty_on_layout(windows, output, outputs)` は **純粋な配置計算** にする
  - 直接ウィンドウを動かさず、`{id, x, y, w, h, hidden?, output?}` を返す
- `output.usableX / usableY / usableW / usableH` を基準にする
  - パネルの `exclusiveZone` を自動的に避けられる
- フォーカスやウィンドウ状態を壊さないため、レイアウト計算中に副作用を避ける
- workspace を扱う場合は `Misty.workspace()` を正とする

```js
globalThis.__misty_on_layout = (windows, output) => {
  const ws = typeof Misty.workspace === "function" ? Misty.workspace() : 0;
  const placements = [];
  for (const win of windows) {
    const belongs = win.workspace == null || Number(win.workspace) === ws;
    placements.push(
      belongs
        ? { id: win.id, x: 0, y: 0, w: output.w, h: output.h, output: output.name }
        : { id: win.id, x: 0, y: 0, w: 1, h: 1, hidden: true },
    );
  }
  return placements;
};
```

`hidden: true` を返すと、その window はレイアウト上除外されます。
Misty Core 側も workspace 切替時に古い workspace の mapped window を
`hidden_by_wm` へ移すので、通常は両者の防御が揃っています。

### window rules / input policy / keybinds

```js
Misty.setWindowRules([
  { appId: "pavucontrol", floating: true },
  { appId: "Picture-in-Picture", floating: { x: 40, y: 40, w: 480, h: 270 } },
  { appId: "firefox", workspace: 1 },
]);

Misty.setInputPolicy({
  dragButton: "left",
  dragMods: ["ctrl", "alt"],
  resizeButton: "right",
  resizeMods: ["ctrl", "alt"],
});

Misty.setKeybinds([
  { mods: ["logo"], code: 10, action: "emit:ws-1" },
  { mods: ["logo"], code: 24, action: "close" },
  { mods: ["logo"], code: 27, action: "reload" },
]);
```

- window rule keys: `appId`, `title`, `cmd`, `floating`, `workspace`,
  `alwaysOnTop`, `minimized`, `output`, `fullscreen`, `consumeCloseKeys`
- rule は最大 64 件。不明なキーや過大な payload は無視されます
- drag/resize の実体は Misty Core のネイティブ機構です。Template は
  ボタン/修飾キーを設定するだけです

---

## 3. WebDesk manifest (`ui/webdesk/webdesk.json`)

`webdesk-host` はこの manifest を読んで layer-shell サーフェスを作ります。
完全なスキーマは `docs/manifest.md` を参照してください。

### 最小構成

```json
{
  "version": 1,
  "surfaces": [
    {
      "id": "background",
      "engine": "native",
      "layer": "background",
      "anchor": ["top", "bottom", "left", "right"],
      "keyboard": "none",
      "capabilities": []
    },
    {
      "id": "panel",
      "page": "index.html?surface=panel",
      "layer": "top",
      "anchor": ["top", "left", "right"],
      "width": 0,
      "height": 36,
      "exclusiveZone": 36,
      "keyboard": "on_demand",
      "capabilities": ["windows", "workspace", "template", "apps", "stats"]
    },
    {
      "id": "overlay",
      "page": "index.html?surface=overlay",
      "layer": "overlay",
      "anchor": ["top", "bottom", "left", "right"],
      "width": 0,
      "height": 0,
      "keyboard": "exclusive",
      "visible": false,
      "hiddenCacheMs": 5000,
      "capabilities": ["windows", "workspace", "template", "apps", "stats", "providers", "host.surface"]
    }
  ]
}
```

### Capability の目安

| surface | 推奨 capability |
|---|---|
| background | なし |
| panel | `windows`, `workspace`, `template`, `apps`, `stats`（必要なら `providers`, `theme`） |
| overlay | panel と同じ + `host.surface`、必要なら `providers`, `host.diagnostics` |

capability は最小限にしてください。1 つの surface に複数ページを詰め込むより、
必要に応じて surface を分けた方が権限を絞れます。

### 背景: native と WebKit の選択

- `engine: "native"`（推奨デフォルト）
  - host が GTK/Cairo で直接描画。**WebKitWebProcess を作らない**
  - `nativeBackground` でパレット、HUD、トランジションを設定可能
  - workspace 切替、ウィンドウ数、active title に反応できる
- `engine: "webkit"`
  - HTML/CSS/JS の自由な背景（Canvas / WebGL / GIF / インタラクティブ背景）
  - CSS アニメーションを多用する場合は性能と quality tier に注意
  - 同じ manifest の `"engine"` を変えるだけで切替可能

```json
{
  "id": "background",
  "engine": "native",
  "layer": "background",
  "anchor": ["top", "bottom", "left", "right"],
  "keyboard": "none",
  "nativeBackground": {
    "hud": true,
    "transitionMs": 900,
    "word": "MY DESK",
    "palettes": [
      {
        "name": "focus",
        "accent": "#60a5fa",
        "accent2": "#22d3ee",
        "base": "#0b1224",
        "deep": "#050814"
      }
    ]
  }
}
```

### hiddenCacheMs

`surface.hide(id)` のあと、指定 ms だけ WebView を保持します。

- 0: 即破棄
- 5000 など: window を unmapped にし、再表示時に同じ WebView を再利用
- 非表示中は `surface.visibility` イベントが飛び、CSS アニメーションを一時停止
- TTL 経過後は破棄され、次回表示で再作成

オーバーレイのように頻繁に開閉する surface に設定すると、WebKit プロセスの
再生成コストを避けられます。

---

## 4. プロバイダ（読み取り専用データ）

manifest に `providers` を宣言すると、host が定期的にその値を集め、
`providers` capability を持つ surface に配信します。

```json
{
  "version": 1,
  "providers": [
    {
      "id": "loadavg",
      "kind": "file",
      "path": "/proc/loadavg",
      "format": "text",
      "intervalMs": 5000
    },
    {
      "id": "git_status",
      "kind": "command",
      "command": ["git", "-C", "/home/me/project", "status", "--porcelain"],
      "format": "text",
      "intervalMs": 10000,
      "timeoutMs": 2000
    }
  ],
  "surfaces": []
}
```

ルール:

- `file`: 絶対パス、最大 64 KiB、`intervalMs` 1000..3600000
- `command`: shell を経由しない argv 配列（1..32 要素）、stdout のみ、stderr は捨てる
- `format`: `"text"` または `"json"`
- Web ページ側からは `providers.list` / `providers.get` で参照。
  ページが任意のコマンドを実行できる API はありません

Web 側の購読例:

```js
import { createWebdesk } from "./sdk.js";

const w = createWebdesk();
await w.ready;

const off = w.onProviders((providers) => {
  console.log(providers.loadavg?.status, providers.loadavg?.value);
});
```

---

## 5. SDK の使い方

`webdesk-host` はページに `window.__webdesk` を注入します。
`createWebdesk()` は実ホストでも mock でも同じ API を返します。

```js
import { createWebdesk } from "./sdk.js";

const w = createWebdesk();
const snapshot = await w.ready;

// フルスナップショット（state.reset）
w.onState((snap) => {
  const ws = snap.workspaces.active;
  const layout = snap.template.state.layout;
});

// 軽量差分イベント
w.onStats((stats) => { /* { cpu, memory } */ });
w.onProviders((providers) => { /* Record<string, ProviderEntry> */ });
w.onVisibility(({ visible }) => { /* surface.show/hide */ });

// 細粒度イベント（生の host event）
w.on("windows.opened", ({ id, title, appId }) => {});
w.on("windows.closed", ({ id }) => {});
w.on("windows.updated", ({ id, title }) => {});
w.on("windows.focused", ({ id }) => {});

// ウィンドウ操作
await w.windows.focus(3);
await w.windows.moveToWorkspace(3, 1);
await w.windows.setFlags(3, { floating: { x: 100, y: 100, w: 640, h: 400 } });
await w.windows.move(3, 200, 150);
await w.windows.resize(3, 800, 500);

// Template ポリシー操作
await w.template.command("layout.set", { mode: "master", gap: 16 });
await w.template.command("ui.quality.set", "balanced");

// サーフェス制御
await w.surface.show("overlay");
await w.surface.hide("overlay");
```

### SDK イベント契約

- `state.reset` → `onState` / `snapshot()`
- `stats.reset` → `onStats` / `stats.snapshot()`（`onState` は発火しない）
- `providers.reset` → `onProviders` / `providers.snapshot()`（同上）
- `surface.visibility` → `onVisibility` / `currentSurface().visible`
- `windows.opened/closed/updated/focused` → 生イベントとして `w.on(...)`

イベントは再接続時にリプレイされません。初期状態は必ず `await w.ready` か
`state.snapshot` で取得してください。

---

## 6. Template state とコマンド

`webdesk` 参照 Template の public state 例:

```json
{
  "layout": { "mode": "columns", "gap": 12 },
  "workspace": 0,
  "workspaceLayouts": {
    "0": { "mode": "master", "gap": 20 },
    "2": { "mode": "grid", "gap": 4 }
  },
  "modes": ["columns", "grid", "master"],
  "inputPolicy": {
    "clickToFocus": true,
    "dragButton": "left",
    "dragMods": ["ctrl", "alt"],
    "resizeButton": "right",
    "resizeMods": ["ctrl", "alt"]
  },
  "windowRules": [],
  "quality": "full"
}
```

- `layout` は常に **現在の workspace の実効レイアウト**
- workspace を切り替えると `layout` が更新され、UI も追従する
- `template.command` は非同期承認です。反映後の値は `state.reset` /
  `template.state` を待って読んでください

---

## 7. セキュリティと品質

- 本番では外部 URL への遷移は許可されません
- bridge token はページに渡されません
- `eval` / 任意 shell 実行 / raw bridge 呼び出しはありません
- CSP が適用されるため、リモート CDN やインラインスクリプトに依存しない
- アニメーションは `Misty.reducedMotion()` / `snapshot.motion.reducedMotion` を
  尊重する
- quality tier（`full` / `balanced` / `minimal`）では `backdrop-filter` や
  animation を段階的に止める
- 重い CSS/WebGL アニメーションは常時動かさず、表示中だけ動かす

---

## 8. 開発・デバッグ

```sh
# Template TS/JS のビルドと SDK 同期
npm run build

# ユニットテスト + 静的チェック
npm test
scripts/check.sh

# ブラウザで mock UI をプレビュー（ファイル変更で自動リロード）
npm run dev
# http://127.0.0.1:5173/?surface=panel
# http://127.0.0.1:5173/?surface=overlay

# manifest の検証
webdesk-host --check-manifest templates/webdesk/ui/webdesk/webdesk.json

# nested Misty 上での実結合 E2E
# （Misty devShell 内）
bash scripts/e2e-host.sh
```

デバッグのコツ:

- `WEBDESK_DEBUG=1` を付けると WebView のコンソール出力が host の stdout に出る
- host の診断は `w.host.diagnostics()` で取得できる
- `w.host.diagnostics()` の `surfaces[].hidden` で warm cache 中かを確認できる
- `/api/template/state`、`/api/windows`、`/api/layers` は bridge API で直接確認できる
- Web UI が更新されないときは「Template state が更新されたか」「host が
  `state.reset` を送ったか」を切り分ける

---

## 8.5 実ウィンドウと WebKit クロームの組み合わせ

- 実アプリを表示する領域は Template の `__misty_on_layout` が配置し、WebDesk の
  WebKit surface は `layer: "background"` に置くと背面のキャンバスとして機能する。
- 実ウィンドウの上に WebKit の装飾を重ねたい場合は manifest の surface に
  `"transparent": true` と必要に応じて `"input": "none"` を設定する。
- 実行時の入力制御は `surface.setKeyboard` / `surface.setInput`（`host.surface`）で行える。
- `template-state` は `w.onTemplateState(cb)`（`template.state` イベント、`hostTimeMs` 付き）で
  低遅延に購読でき、`w.on("windows.transitionDone", cb)` でウィンドウ遷移完了を観測できる。
- `__misty_on_transition` は `cubic-bezier(...)`、`from`、`resize: "defer"`、`close` を
  サポートする（Misty Core `docs/js-api.md` 参照）。

## 9. 次に読むもの

- `docs/design-guide.md` — デザイン原則、トークン、コンポーネント、モーション、レシピ
- `docs/manifest.md` — manifest の全フィールド
- `docs/protocol.md` — host メソッド、イベント、診断、セキュリティ境界
- `docs/operations.md` — 日常運用、外部クライアント連携、バックアップ、更新
- `docs/security.md` — Web エンジンの隔離・CSP・権限モデル
- 参照実装 `templates/webdesk/` と `src/template/layout.ts`
