# WebDesk Design Guide — Misty のためのデスクトップデザイン

このガイドは、WebDesk を使って **Misty らしい見た目・操作感・情報設計** を作るための
デザイン原則、トークン、コンポーネント、モーション、アクセシビリティ、実装レシピを
まとめたものです。

- **何を作るか（API の使い方）** → [`template-guide.md`](template-guide.md)
- **Core 側（Blitz scene / layout / theme / decoration）** →
  Misty Compositor の `docs/design-guide.md`
- **全 manifest フィールド** → [`manifest.md`](manifest.md)
- **host プロトコル / SDK イベント** → [`protocol.md`](protocol.md)
- **日常運用・外部クライアント** → [`operations.md`](operations.md)

WebDesk は「かっこいい設定画面」を作るためのキットではありません。
**HTML / CSS / SVG / Canvas / WebGL と SDK を使って、デスクトップの見せ方と
操作感そのものを設計するランタイム**です。参照 UI（`templates/webdesk`）は
その一例であり、正解ではありません。

---

## 1. デザインの基本原則

### 1.1 三層で考える

WebDesk のデザインは、次の 3 つの surface の役割分担から始まります。

| surface | 役割 | デザインの中心 |
|---|---|---|
| **background** | デスクトップの空気・文脈・workspace の個性 | 色、グラデーション、緩やかな動き、HUD |
| **panel** | 常設の操作・状態表示 | 情報密度、一貫した操作、workspace / window / layout の可視化 |
| **overlay** | 意図的に開く集中 UI | Overview、ランチャー、設定、検索、詳細操作 |

panel に全部を詰め込まない。overlay を常設しない。background に情報を
詰め込みすぎない。**「常に見えるもの」「見たい時に開くもの」「背景として感じるもの」**
を分けるのが Misty / WebDesk らしい情報設計です。

### 1.2 Misty らしさ

- **workspace を文脈として扱う**
  - workspace ごとに layout mode / gap、背景 palette、accent、名前を持つ
  - workspace 切替は「画面を切り替える」ではなく「作業モードを切り替える」体験にする
- **コードで表現する**
  - デザインは CSS 変数・SVG・HTML 構造・状態クラスで表現する
  - 設定 GUI に押し込まず、Template と UI のコードを作品として扱う
- **軽さもデザインの一部**
  - 常時フルスクリーンアニメーションは避ける
  - native background を基本に、必要な時だけ WebKit / Canvas / WebGL を使う
  - reduced motion / quality tier を最初から設計に入れる
- **借用と共存**
  - 通知・トレイ・IME・端末・ブラウザは外部クライアントを前提にする
  - WebDesk はそれらと衝突しない layer / focus / 入力設計を行う

### 1.3 参照 UI の位置づけ

`templates/webdesk/ui/webdesk/` の参照 UI は **デザインのサンプル**です。

- panel: 40px の top layer surface、ブランド / workspace strip / layout / window / stats / clock / Overview
- overlay: Overview（workspace tile、window list、layout policy、providers、system、launcher）
- background: native GTK/Cairo 描画（`webdesk.json`）と WebKit 版 `background.html`

自由に fork して名前・レイアウト・色・コンポーネントを変えてください。
参照 UI のクラス名や CSS 構造は互換 API ではありません。

---

## 2. サーフェスとレイアウト設計

### 2.1 manifest の基本設計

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
      "height": 40,
      "exclusiveZone": 40,
      "keyboard": "on_demand",
      "capabilities": ["windows", "workspace", "template", "apps", "stats", "providers", "host.surface"]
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

デザイン上の判断:

- **panel の高さと `exclusiveZone` を揃える**
  - 40px なら `exclusiveZone: 40`。`usableY` がその分だけ下がる
  - 高さを変えたら CSS の `.panel` も同じ値に揃える
  - 高さを変えたら `docs/operations.md` のレイアウト前提も更新する
- **overlay は `visible: false` で必要時だけ表示**
  - `keyboard: "exclusive"` は開いている間フォーカスを保持する
  - `hiddenCacheMs` で開閉の再表示を速くする（5 秒程度が目安）
- **capability は最小限**
  - background はなし
  - panel / overlay は必要なものだけ（`host.surface` は overlay 等）
- **multi-output を意識**
  - `output: "*"` なら全出力に同じ surface が作られる
  - 出力ごとに別 UI を出したい場合は `output: "HDMI-A-1"` などで分ける

### 2.2 panel の設計

参照 panel の構造:

```text
[brand + status] | [workspace strip] | [layout pill] [gap -/+]
  [active window pill] ... [CPU][MEM][LOAD] [clock] [Overview]
```

- 左: ブランド / 接続状態 / workspace
- 中央: layout 制御、active window
- 右: stats、時計、Overview
- 横幅が足りない時に優先して隠すもの（stats → clock → brand など）を決める
  - 参照 CSS は `max-width` ブレークポイントで折り返し・縮小を行う
  - 重要操作（workspace / Overview）は消さない
- ボタンのヒット領域は 28〜36px 程度を確保する
- hover だけに情報を出さない。title / aria-label と常時表示の状態を併用する
- 高さ 40px で文字が収まるよう、font-size 8–13px の階層を使う
  - **ただし** 重要情報を 8–9px に頼らない。高コントラスト / text scale を考慮する

### 2.3 overlay の設計

参照 Overview の構造:

```text
header: brand / current workspace chip / clock / Close(Esc)
grid:
  左カラム:
    Workspaces (10 tiles)
    Open windows (rows + actions + drag to workspace)
    Launcher (search + app list)
  右カラム:
    Layout policy (mode / gap / policy line)
    Host providers
    System / outputs / bridge
footer: keyboard hints / bridge status
```

デザイン原則:

- **開いた瞬間に何をすればいいか分かる**
  - 現在 workspace をチップで明示
  - 検索フィールドに `/` または `k` のヒント
  - `Esc` で閉じることを Close ボタンとフッターに明記
- **card を詰め込みすぎない**
  - 1 画面で見る情報は「workspace / window / layout / launcher / health」に絞る
  - 詳細設定やログは別 overlay / 別 template に逃がす
- **drag & drop のフィードバック**
  - window row を workspace tile へドラッグ中は tile を
    `.drop-target` で強調する
  - 移動成功を toast で通知する
- **overlay 再表示の状態**
  - `hiddenCacheMs` 中の再表示では DOM が保持される
  - 古い snapshot を表示し続けないよう、`state.reset` / `state.snapshot` で再描画する
  - 非表示中は `html.surface-hidden` でアニメーションが pause される

### 2.4 background の設計

WebDesk は 2 つの背景エンジンを選べます。

| engine | 向いているデザイン | コスト |
|---|---|---|
| `native` | workspace ごとの色・グラデーション・HUD・緩いトランジション | 軽い（WebKitWebProcess なし） |
| `webkit` | CSS animation、Canvas、WebGL、GIF、インタラクティブ背景 | WebKitWebProcess 1 つ |

#### native background

`webdesk.json` の `nativeBackground` で設定します。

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
        "name": "Core",
        "accent": "#6fb6ff",
        "accent2": "#67f0d0",
        "base": "#071529",
        "deep": "#020711",
        "glowA": "rgba(70, 140, 255, 0.55)"
      }
    ]
  }
}
```

- `palettes` は workspace index に対応（0 始まり）
- `glowA/B/C` は任意。指定しない場合は既定の glow が使われる
- `transitionMs` は workspace 切替時のクロスフェード
- `word` は背景 HUD の文字
- workspace の名前・accent は `workspaces.js` にもあるため、
  **native background の palette と `workspaces.js` の値を揃える**こと

#### WebKit background

`background.html` / `background.css` / `background.js` を使う場合:

- workspace 切替に反応するクラス/データ属性を付ける
- `prefers-reduced-motion` と `snapshot.motion.reducedMotion` を尊重する
- `data-quality`（`full` / `balanced` / `minimal`）で重い処理を止める
- 常時 animation は避け、必要なら 1 秒あたりの更新数を制限する
- Canvas/WebGL は `visibilitychange` / `surface.visibility` で停止する
- 背景は操作を受けない（`keyboard: "none"` / `pointer-events: none`）

---

## 3. デザイントークン

参照 UI のトークンは CSS 変数として定義されています。独自 UI でも同じ構造を使うと、
テーマ・workspace・quality tier と一貫させやすくなります。

### 3.1 グローバルトークン

| 変数 | 既定値 | 用途 |
|---|---|---|
| `--bg` | `#07101f` | 最背面のベース色 |
| `--panel` | `rgba(10, 18, 34, 0.96)` | panel / card の背景 |
| `--panel-2` | `rgba(17, 29, 51, 0.88)` | 入れ子パネル・強調背景 |
| `--border` | `rgba(160, 198, 255, 0.14)` | 標準の境界線 |
| `--text` | `#eaf3ff` | 本文テキスト |
| `--muted` | `#8fa9ca` | 補助テキスト |
| `--accent` | `#6fb6ff` | 主アクセント |
| `--accent-2` | `#67f0d0` | 副アクセント |
| `--danger` | `#fb7185` | 危険・エラー |
| `--radius` | `12px` | 標準角丸 |
| `--sans` | `Inter, JetBrainsMono Nerd Font, system-ui, sans-serif` | UI フォント |
| `--mono` | `JetBrainsMono Nerd Font, DejaVu Sans Mono, monospace` | 数値・コード |

### 3.2 workspace トークン

| 変数 | 由来 | 用途 |
|---|---|---|
| `--ws-accent` | `workspaceMeta(index).accent` | 現在 workspace の主色 |
| `--ws-accent-2` | `workspaceMeta(index).accent2` | 補助色 |
| `--ws-glow` | `workspaceMeta(index).glowA` | 背景グロー・強調 |

`app.js` の `applyWorkspaceTheme(index)` が `:root` に設定します。
workspace を切り替えたら更新されます。

### 3.3 コンポーネント用のローカル変数

| 変数 | 設定場所 | 用途 |
|---|---|---|
| `--app-a` / `--app-b` | `appPalette(appId)` | アプリアイコンのグラデーション |
| `--tile-a` / `--tile-b` | `workspaceMeta(ws.id)` | workspace tile のグラデーション |
| `--ws-a` / `--ws-b` | `workspaceMeta(index)` | Overview の workspace chip dot |
| `--i` / `--j` | 描画時 | stagger animation の delay index |

### 3.4 Core Theme API との接続

`snapshot.theme.global` のキーは `applyVisualContext()` で以下へ反映されます:

| `snapshot.theme.global` キー | CSS 変数 |
|---|---|
| `accent` | `--accent` |
| `text` | `--text` |
| `muted` | `--muted` |
| `background` | `--bg` |
| `panel` | `--panel` |
| `panelAlt` | `--panel-2` |
| `border` | `--border` |
| `radius` | `--radius` |
| `font` | `--sans` |

注意:

- Core の Theme API は `Misty.setTheme(patch)` で変更でき、WebDesk の
  `snapshot.theme.global` に反映されます
- `theme.set(patch)` で WebDesk 側から変更する場合は `theme` capability が必要です
- **workspace accent は Core theme ではなく `workspaces.js` が正本**です
- 独自のテーマキーを使う場合は `snapshot.theme` から読み、CSS 変数へマッピングする
  関数を1か所に集約してください

### 3.5 色の選び方

- 背景は **深いニュートラル**（青みがかった黒）を基本にする
- テキストは純白 `#fff` より `#eaf3ff` のようなわずかに色付けした白を使う
- アクセントは workspace ごとに 1 組（主色 + 副色）を定義する
- 状態色:
  - active / focus: `--ws-accent`
  - success / connected: `#34d399`
  - warning: `#fbbf24`
  - danger / error / disconnected: `--danger` / `#fb7185`
- コントラスト:
  - 背景に対する本文テキストは 7:1 を目安（最低 4.5:1）
  - muted テキストは 4.5:1 を下回らない
  - active tab の「暗い文字 on 明るい accent」の組み合わせは
    `--ws-accent` の明度と揃える
  - `prefers-contrast: more` で `--muted` / border を強化する

### 3.6 タイポグラフィ

- スケール例（参照 UI）:
  - ブランド: 8–12px / uppercase / letter-spacing
  - panel 本文: 10–12px
  - card title: 10px / uppercase / letter-spacing 0.17em
  - overview h1: `clamp(22px, 2.1vw, 30px)`
  - workspace tile name: 15px / 800
- 数値（時計・stats）は `font-family: var(--mono)` +
  `font-variant-numeric: tabular-nums`
- 本文を 8–9px にしない。操作ラベル・重要状態は 10px 以上を基本にする
- `text-transform: uppercase` は短いラベルに限定し、長文に使わない

### 3.7 スペーシング・角丸・影

参照 UI の目安:

| 要素 | 値 |
|---|---|
| panel 内 padding | `0 10px` |
| gap 系 | 4 / 8 / 10 / 12 / 16px |
| pill / button 高さ | 28–32px |
| card padding | 14–16px |
| card 角丸 | 16px |
| 小ボタン角丸 | 8–10px |
| workspace tile 角丸 | 14px |
| overlay 全体 padding | 16–24px |

- shadow は控えめに（`0 12px 28px rgba(0,0,0,.35)` 程度）
- blur は `backdrop-filter` を多用しない。`balanced` / `minimal` で無効化される
- 状態変化は border / background / transform で示す

---

## 4. モーションと品質

### 4.1 モーションの基本

| 対象 | 目安 | 実装 |
|---|---|---|
| hover / active | 120–180ms | CSS `transition` |
| panel / workspace 切替 | 180–260ms | CSS animation / class |
| overlay 開閉 | 200–300ms（CSS） / host hide | overlay CSS |
| background workspace 切替 | 600–1200ms | native `transitionMs` |
| toast | 240ms in / 200ms out | `toast-in` keyframes |

- transform / opacity を基本にする
- `width` / `height` / `top` / `left` の連続アニメーションは避ける
- 同時に動かす要素は少なくする（4–8 個程度）
- `will-change` は常時付けない

### 4.2 state / class によるモーション制御

参照 UI では以下を HTML ルートに付与します:

| class / attribute | 意味 |
|---|---|
| `data-quality="full"` | 全エフェクト |
| `data-quality="balanced"` | blur / 常時 aura を抑える |
| `data-quality="minimal"` | blur / animation / transition を停止 |
| `html.reduce-motion` | OS / Misty の reduced motion |
| `html.surface-hidden` | hidden cache 中（animation pause） |
| `prefers-reduced-motion: reduce` | CSS media query |
| `prefers-contrast: more` | 高コントラスト |

デザイン時は **全 quality / reduce-motion の状態で崩れないか** を確認してください。

### 4.3 背景のモーション

- native background の `transitionMs` は 600–1200ms が心地よい
- WebKit background では、workspace 切替時だけアニメーションさせる
- 常時動くパーティクル / オーロラは CPU を消費する。`balanced` で静止、
  `minimal` で非表示にする
- `surface.visibility` で非表示になったら Canvas/WebGL の rAF を止める

---

## 5. コンポーネントカタログ

参照実装のクラスと役割です。独自 UI を作る際の出発点にしてください。

### 5.1 panel

| クラス | 役割 | デザインポイント |
|---|---|---|
| `.panel` | top bar 本体 | `exclusiveZone` と同じ高さ、横 overflow 抑制 |
| `.brand` / `.brand-mark` | ブランド | 小さいロゴは SVG / CSS で |
| `.status-dot` | bridge 接続状態 | 色だけに頼らず title / aria-label |
| `.ws-strip` / `.ws-btn` | workspace 切替 | active / used 状態を明示 |
| `.ws-indicator` | アクティブ位置 | transform で移動 |
| `.pill.layout-pill` | layout mode | 現在値を常時表示 |
| `.gap-control` / `.mini-btn` | gap 調整 | 値の読み取りを併記 |
| `.win-pill` | active window | idle / active / notice の状態 |
| `.stats-strip` / `.stat-cell` | CPU / MEM / LOAD | 数値は tabular-nums |
| `.clock` | 時刻・日付 | 秒はアクセント色等で階層化 |
| `.overview-btn` | Overview 起動 | キーボードからも到達可能 |

状態:

- `.is-idle` / `.has-active`（window pill）
- `.is-disconnected`（panel）
- `.ws-changed`（切替時フラッシュ）
- `:focus-visible`（必ず可視）

### 5.2 overlay / card

| クラス | 役割 |
|---|---|
| `.overlay` | overlay ルート、背景 / aura |
| `.ov-shell` | 中央コンテンツ |
| `.ov-head` | ヘッダー（brand、workspace chip、clock、close） |
| `.ov-columns` / `.ov-col` | 2 カラムレイアウト（狭幅で 1 カラム） |
| `.card` | 情報カード |
| `.card-head` / `.card-title` / `.card-badge` | カード見出し |
| `.ov-ws-grid` / `.ws-tile` | workspace tile |
| `.win-list` / `.win-row` | ウィンドウ一覧（draggable） |
| `.win-actions` / `.win-act` / `.win-ws` | ウィンドウ操作 |
| `.mode-grid` / `.mode-btn` | layout mode 選択 |
| `.gap-slider` / `.gap-value-pill` | gap 調整 |
| `.provider-list` / `.provider-row` | provider 表示 |
| `.system-grid` | 出力 / bridge / host 情報 |
| `.search-wrap` / `.search-input` / `.app-list` / `.app-btn` | ランチャー |
| `.toast-stack` / `.toast` | 通知（成功 / エラー） |
| `.ov-foot` | キーボードヒント / 接続状態 |

### 5.3 window row の状態

- `.active`: フォーカス中のウィンドウ
- `.minimized`: 最小化（透明度で表現）
- `.dragging`: ドラッグ中
- `.win-row` は `draggable="true"`、workspace tile への drop で移動
- 操作ボタンは `aria-label` と `title` を両方持つ
- 危険操作（Close）は `.is-danger` で色を分ける

### 5.4 workspace の見た目

`workspaces.js` の `WORKSPACES` は以下の情報を持ちます。

| フィールド | 用途 |
|---|---|
| `id` | workspace index |
| `name` / `tagline` | tile / title / 通知表示 |
| `accent` / `accent2` | UI アクセント、tile グラデーション |
| `base` / `deep` | 背景の基調色 |
| `glowA` / `glowB` / `glowC` | 背景グロー |

`workspaceMeta(index)` は範囲外を循環参照し、`workspaceNumber(index)` は
2 桁表示を返します。

**注意**: workspace の見た目は現在、以下の複数箇所に情報があります。

1. `workspaces.js`（name, accent, base, deep, glow）
2. `webdesk.json` の `nativeBackground.palettes`（native 背景の色）
3. Core の workspace 状態（アクティブ index）
4. `template.state.workspaceLayouts`（workspace ごとの layout）

デザイン変更時は **1 と 2 を同期** してください。独自 Template では
`workspaces.js` 相当のデータを単一の JSON/TS にまとめ、manifest と UI の両方へ
配る構成にすると管理しやすくなります。

---

## 6. SDK の関数・型（設計に使える API）

`createWebdesk()` は実ホストでも mock でも同じ API を返します。
型定義は `sdk/misty-webdesk-sdk.d.ts` にあります。

### 6.1 基本

```ts
import { createWebdesk } from "./sdk.js";

const w = createWebdesk();

// 初期スナップショット（state.reset と同じ形）
const snapshot = await w.ready;

w.snapshot();                 // 現在の InitialSnapshot | null
w.currentSurface();           // SurfaceInfo | null（id, layer, width, height, scale, visible）
w.invoke("state.snapshot");   // 生の host method（型引数で結果型を指定可能）
```

### 6.2 購読

| 関数 | 引数 | 発火タイミング |
|---|---|---|
| `w.onState(cb)` | `(snapshot: InitialSnapshot) => void` | `state.reset`（フル再同期・変更時） |
| `w.onStats(cb)` | `(stats: StatsSnapshot) => void` | `stats.reset`（軽量） |
| `w.onProviders(cb)` | `(providers: Record<string, ProviderEntry>) => void` | `providers.reset`（軽量、capability 必要） |
| `w.onVisibility(cb)` | `({ visible }) => void` | `surface.visibility` |
| `w.on(event, cb)` | イベント名と payload | 生イベント（下記） |

`onState` は `stats.reset` / `providers.reset` では発火しません。
軽量イベントとフルスナップショットを分離するのが WebDesk の設計です。

### 6.3 イベント一覧

| イベント | payload | 用途 |
|---|---|---|
| `state.reset` | `InitialSnapshot` | 全体再描画 |
| `stats.reset` | `{ cpu?, memory?, battery?, network? }` | CPU/MEM 表示 |
| `providers.reset` | `Record<string, ProviderEntry>` | 外部データ表示 |
| `surface.visibility` | `{ visible: boolean }` | hidden cache / animation pause |
| `windows.opened` | `{ id, title, appId, pid, cmd }` | 新規ウィンドウ演出 |
| `windows.closed` | `{ id }` | リスト更新の補助 |
| `windows.updated` | `{ id, title, appId, maximized, fullscreen }` | タイトル / 状態更新 |
| `windows.focused` | `{ id }` | フォーカス演出 |
| `template.state` | `{ template, revision, state }` | Template 状態の変化 |
| `theme.changed` | `{ scope, theme }` | Core テーマ変更 |
| `host.bridge` | `{ status }` | 接続状態演出 |

`onState` / `onStats` / `onProviders` / `onVisibility` の戻り値は解除関数です。

### 6.4 操作 API

```ts
// windows（capability: windows）
await w.windows.focus(id);
await w.windows.close(id);          // id 省略で active window
await w.windows.moveToWorkspace(id, workspace);
await w.windows.setFlags(id, {
  floating: { x, y, w, h } | null,
  minimized: boolean,
  alwaysOnTop: boolean,
  workspace: number | null,
});
await w.windows.move(id, x, y);
await w.windows.resize(id, w, h);

// workspace（capability: workspace）
await w.workspace.activate(index);

// template（capability: template）
await w.template.command("layout.set", { mode: "master", gap: 16 });
await w.template.command("ui.quality.set", "balanced");
await w.template.state();

// apps（capability: apps）
await w.apps.list();
await w.apps.launch("foot");

// stats（capability: stats）
await w.stats.subscribe(["cpu", "memory"]);
await w.stats.unsubscribe();
await w.stats.get();
w.stats.snapshot();

// surface（capability: host.surface）
await w.surface.show("overlay");
await w.surface.hide("overlay");
await w.surface.list();

// theme（capability: theme）
await w.theme.set({ accent: "#6fb6ff", panel: "#0a1222" });
await w.theme.setFor("eDP-1", { accent: "#67f0d0" });

// providers（capability: providers）
await w.providers.list();
await w.providers.get("loadavg");
w.providers.snapshot();

// host（host.diagnostics は capability、host.info は常時）
await w.host.info();
await w.host.diagnostics();
```

### 6.5 組み込み型

`sdk/misty-webdesk-sdk.d.ts` で主に以下を提供します。

| 型 | 内容 |
|---|---|
| `InitialSnapshot` | 全体スナップショット |
| `MistyWindow` | ウィンドウ情報（floating / workspace / minimized 等） |
| `MistyOutput` | 出力情報（usable 領域、scale） |
| `WorkspaceState` | active / indices / used |
| `ThemeState` / `ThemePatch` | Core theme のグローバル / 出力別 / patch |
| `MotionTokens` | reducedMotion / easing 等 |
| `TemplateStateEnvelope` | Template state と revision |
| `WebdeskTemplateState` | layout / workspace / workspaceLayouts / quality 等 |
| `AppInfo` | アプリ一覧の要素 |
| `StatsSnapshot` | cpu / memory / battery / network |
| `ProviderEntry` | provider の状態と値 |
| `SurfaceInfo` | 現在の surface 情報 |
| `HostInfo` / `HostDiagnostics` | host 状態、views、surfaces、crash 回数 |
| `WindowFlagsPatch` / `WindowRect` | ウィンドウ操作 |
| `WebdeskEventMap` | イベント名 → payload 型 |
| `WebdeskError` | `{ code, message }`（invoke の reject） |

### 6.6 エラー処理

`invoke` や SDK メソッドは `{ code, message }` で reject されます。

主なコード:

- `forbidden` — その surface に capability がない
- `invalid-params` — 引数の型・範囲が不正
- `not-found` — 対象が存在しない
- `rate-limited` — 呼び出しが多すぎる
- `bridge` — Misty bridge との通信失敗

UI では `err.code` を見て表示を分け、`forbidden` はデザイン上隠す / 無効化する
判断にも使えます。

---

## 7. デザインレシピ

### 7.1 独自トークンを追加する

```css
:root {
  --my-surface: rgba(10, 18, 34, 0.78);
  --my-radius: 14px;
}
.card-my {
  background: var(--my-surface);
  border: 1px solid var(--border);
  border-radius: var(--my-radius);
}
html[data-quality="balanced"] .card-my { backdrop-filter: none; }
html[data-quality="minimal"] .card-my { box-shadow: none; }
```

### 7.2 workspace ごとに panel の演出を変える

```js
w.onState((snap) => {
  const ws = snap.workspaces?.active ?? 0;
  const meta = workspaceMeta(ws);
  document.documentElement.style.setProperty("--ws-accent", meta.accent);
  document.documentElement.style.setProperty("--ws-accent-2", meta.accent2);
  document.documentElement.style.setProperty("--ws-glow", meta.glowA);
});
```

### 7.3 provider をカードで表示する

```js
const card = el("div", { class: "card card-providers" }, [
  el("div", { class: "card-head" }, [
    el("div", { class: "card-title", text: "Host providers" }),
  ]),
  el("div", { class: "provider-list" }),
]);

w.onProviders((providers) => {
  const list = card.querySelector(".provider-list");
  list.replaceChildren(
    ...Object.values(providers).map((p) =>
      el("div", { class: "provider-row" }, [
        el("span", { class: `provider-dot ${p.status === "ok" ? "ok" : "error"}` }),
        el("span", { class: "provider-id", text: p.id }),
        el("span", { class: "provider-value", text: String(p.value ?? "…") }),
      ]),
    ),
  );
});
```

manifest 側の provider 宣言は `template-guide.md` の 4 章を参照してください。

### 7.4 hidden overlay で開閉を速くする

1. `overlay` surface に `"hiddenCacheMs": 5000` を設定
2. 閉じる時は `w.surface.hide("overlay")`
3. 再表示は `w.surface.show("overlay")`
4. UI は `w.onVisibility(({ visible }) => ...)` でアニメーションを制御
5. CSS では `html.surface-hidden` の animation pause が自動で効く

### 7.5 WebKit background を workspace と連動させる

```js
// background.js
const w = createWebdesk();
await w.ready;
w.onState((snap) => {
  const ws = snap.workspaces?.active ?? 0;
  document.body.dataset.workspace = String(ws);
  const meta = workspaceMeta(ws);
  document.documentElement.style.setProperty("--ws-accent", meta.accent);
  document.documentElement.style.setProperty("--ws-accent-2", meta.accent2);
});
w.onVisibility(({ visible }) => {
  document.documentElement.classList.toggle("surface-hidden", !visible);
});
```

### 7.6 高コントラスト / reduced motion 対応を追加する

```css
@media (prefers-contrast: more) {
  :root { --muted: #d6e4f7; --border: rgba(220, 235, 255, 0.5); }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 1ms !important;
    transition-duration: 1ms !important;
  }
}
html.reduce-motion *,
html.reduce-motion *::before,
html.reduce-motion *::after {
  animation: none !important;
  transition: none !important;
}
```

---

## 8. アクセシビリティと品質チェック

### 8.1 アクセシビリティ

- [ ] すべての操作要素がキーボードで到達できる
- [ ] `:focus-visible` のリングが見える（`outline-offset: 2px` 以上）
- [ ] icon-only button に `aria-label` と `title` がある
- [ ] workspace tab は矢印キー / Home / End で移動できる
- [ ] `Esc` で overlay を閉じ、フォーカスが通常ウィンドウへ戻る
- [ ] 情報を色だけで伝えていない（ラベル・形・数値も併用）
- [ ] `prefers-contrast: more` でコントラストが上がる
- [ ] `prefers-reduced-motion` / `html.reduce-motion` で動きが止まる
- [ ] 8–9px の極小文字を重要情報に使っていない
- [ ] `html lang="en"` 等の言語属性を UI の言語に合わせる

### 8.2 パフォーマンス

- [ ] 常時フルスクリーンアニメーションを避けている
- [ ] 背景は native を基本にしている（WebKit は必要な時だけ）
- [ ] `quality` tier で blur / animation を段階的に止めている
- [ ] 高頻度更新は DOM の部分更新にしている（`replaceChildren` 全消しを避ける）
- [ ] `surface.visibility` で非表示時にアニメーション / rAF を止めている
- [ ] 画像・フォントはローカル配信（CSP・外部 URL なし）

### 8.3 テーマ / workspace の一貫性

- [ ] workspace の名前・accent が `workspaces.js` と
      `webdesk.json` の native palette で揃っている
- [ ] すべての強調色が `--ws-accent` / `--accent` のどちらを使うか決まっている
- [ ] Core `theme` と WebDesk の `--*` の対応が 1 箇所に集約されている
- [ ] workspace 切替時に layout（mode / gap）と背景 palette が同期する
- [ ] `template.state.workspace` / `workspaceLayouts` の意味と UI 表示が一致する

### 8.4 セキュリティ

- [ ] 外部 URL の読み込み・遷移・iframe に依存していない
- [ ] インラインスクリプトや eval を使っていない（CSP に従う）
- [ ] `innerHTML` に信頼できない文字列を入れていない
- [ ] token や host 内部情報を DOM / storage / URL に出していない
- [ ] capability は最小限（manifest の `capabilities`）

---

## 9. デザインワークフロー

```sh
# 1. ブラウザ mock で UI を反復
npm run dev
#   http://127.0.0.1:5173/?surface=panel
#   http://127.0.0.1:5173/?surface=overlay

# 2. Template / SDK のビルドとテスト
npm run build
npm test
scripts/check.sh

# 3. manifest 検証
webdesk-host --check-manifest templates/webdesk/ui/webdesk/webdesk.json

# 4. nested Misty 上での実結合 E2E
# （Misty devShell 内で）
bash scripts/e2e-host.sh

# 5. 実機で読み取り検証
./scripts/device-verify-webdesk.sh
```

デザイン変更時の確認:

- panel: 1920 / 1536（fractional scale 1.25）/ 1280 幅で崩れないか
- overlay: 1 カラム / 2 カラム、狭幅、長いウィンドウ名、多数ウィンドウ
- 状態: disconnected / provider error / empty windows / drag 中 / notice
- motion: full / balanced / minimal / reduce-motion
- a11y: Tab 巡回、Enter / Space、矢印キー、Esc、focus-visible
- background: native / webkit、workspace 切替、hidden surface

---

## 10. アンチパターン

- **panel に全情報を載せる**: 読めない密度になる。overlay に逃がす
- **overlay を常設する**: `keyboard: "exclusive"` は開いている間フォーカスを奪う
- **background を毎フレーム更新する**: native の palette / transition か、
  WebKit でも要件を絞る
- **色だけに依存する**: active / error / connected を色のみで表現しない
- **`--ws-accent` と `--accent` を混在させる**: どちらが正本か決める
- **workspace 情報を 3 箇所以上に重複させる**: 同期漏れの原因になる
- **8px 文字を多用する**: 高解像度では読めても、fractional scale / 高コントラストで弱い
- **transition で `width/height` を動かす**: transform / opacity / grid 変更を基本に
- **CSP を破る外部リソースを使う**: ビルド時にローカルへ同梱する

---

## 11. デザインレビュー用チェックリスト（まとめ）

- [ ] background / panel / overlay の役割が分かれている
- [ ] 情報は「常時 / 意図した時 / 背景」に分類されている
- [ ] トークン（色・角丸・フォント・間隔）が一貫している
- [ ] workspace の見た目が layout / background / accent で同期している
- [ ] motion が reduce-motion / quality / hidden surface に対応している
- [ ] キーボード操作と focus 表示がある
- [ ] 高コントラスト・文字サイズ・色覚配慮の最低ラインを満たす
- [ ] capability が最小限で、外部 URL / インラインスクリプトに依存しない
- [ ] mock / check / E2E / 実機検証の手順で確認した
- [ ] 参照 UI から変えた点と理由をコードコメント / README に残した
