# misty-webdesk

[![CI](https://github.com/krluke/misty-webdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/krluke/misty-webdesk/actions/workflows/ci.yml)

**Misty Compositor 専用の Web 駆動デスクトップ環境 / インタラクティブ UI ランタイム**

`misty-webdesk` は、Misty Compositor の上で動く Web 駆動のデスクトップ UI を
HTML / CSS / JavaScript / TypeScript で構築するためのプロジェクトです。
デスクトップの見た目・アニメーション・操作感を、Misty の宣言的なウィンドウ配置と
レイアウト契約に結び付け、統一感のある computing environment を作ることを目的とします。

> **Status: Phase 9 / v0.1.2 release prepared (eDP + HDMI real-device verified)**
> Phase 1〜8 で、Rust `webdesk-host`、参照 `webdesk` Template、SDK/mock、TypeScript
> Template ビルド、dev server、Nix flake / `programs.mistyWebdesk` セッション監督、
> ユーザー定義プロバイダ、CSP / 専用 WebKit profile / WebKit 周辺拒否、
> 自動 E2E / セキュリティ検査 / 性能計測、実機検証（DRM デフォルト DMA-BUF、
> fractional scale 1.25、2 出力 hotplug/hot-unplug、fcitx5 + mozc、swaylock
> ロック/解除、host 監督）を完了しました。
> Phase 9 では **設計哲学を改定**し（通知・トレイ・設定 GUI は実装しない。外部
> クライアントが動ける土台だけ提供する。Compositor 機能はコードでカスタマイズ可能に
> する）、host/SDK に **ウィンドウ管理 API**（`windows.setFlags` / `windows.move` /
> `windows.resize`）と、Template の入力ポリシー（ドラッグ/リサイズ結線）・ウィンドウ
> ルール用コマンドを追加しました。
>
> Design docs: [host protocol](docs/protocol.md) /
> [template manifest](docs/manifest.md) /
> [design guide](docs/design-guide.md) /
> [Template guide](docs/template-guide.md) /
> [daily operations guide](docs/operations.md) /
> [security model](docs/security.md) /
> [security verification checklist](docs/security-checklist.md) /
> [rich content note](docs/rich-content.md) /
> [Phase 0 engine spike report](docs/spike-report.md) /
> [Phase 1 progress report](docs/phase1-report.md) /
> [Phase 2 progress report](docs/phase2-report.md) /
> [Phase 3 progress report](docs/phase3-report.md) /
> [Phase 4 progress report](docs/phase4-report.md) /
> [Phase 5 progress report](docs/phase5-report.md) /
> [Phase 6 progress report](docs/phase6-report.md) /
> [Phase 7 progress report](docs/phase7-report.md) /
> [Phase 8 progress report](docs/phase8-report.md) /
> [Phase 9 progress report](docs/phase9-report.md) /
> [device verification procedure](docs/device-verification.md) /
> [device verification report](docs/device-verification-report.md) /
> [release notes v0.1.1](docs/release-notes-v0.1.1.md) /
> [release notes v0.1.2](docs/release-notes-v0.1.2.md) /
> [CHANGELOG](CHANGELOG.md)
>
> Related core project: [krluke/misty](https://github.com/krluke/misty)

---

## 1. これは何か

`misty-webdesk` は、単体のバーやランチャーを作るためのリポジトリではありません。
**Misty Compositor を土台にした Web 駆動のデスクトップ環境を構築するためのランタイムと
テンプレートのセット**です。

主な構成要素は次の 3 つです。

1. **`webdesk` Template**
   - Misty の Template 機能で読み込まれる、Misty 専用の統合パッケージ
   - ウィンドウの配置・フォーカス・ワークスペース・ルール・キーバインド・
     アニメーションを宣言的に定義する
2. **`webdesk-host` (Web Desk Host)**
   - Misty 専用の外部プロセス / Wayland クライアント
   - 借用した Web エンジンをホストし、HTML/CSS/JS/TS の UI を
     layer-shell サーフェスとして Misty 上に描画する
   - Web UI と Misty / ウィンドウ管理層の間を仲介する
3. **WebDesk SDK / Web UI**
   - Web ページ側で使う TypeScript SDK と、それを使ったデスクトップ UI
   - 時計・システム状態ウィジェット、パネル、ワークスペース切り替え、
     オーバービュー、レイアウト編集、アニメーション、テーマなどを担当する

イメージとしては、**Misty が画面と入力の土台、Template がウィンドウ管理の頭脳、
WebDesk がそれらを操作・可視化する Web 駆動の顔と神経系**になります。

---

## 2. 解決したい課題と動機

### 2.1 デスクトップの「一体感」をプログラム可能にしたい

既存のデスクトップ環境では、バー、通知、ランチャー、ワークスペース UI、壁紙、
ウィンドウ装飾が別々のソフトウェアとして存在し、見た目やアニメーションの統一が
取りにくいことがあります。

Misty は JS によるレイアウト定義と内蔵 Blitz scene を持っていますが、
よりリッチな Web 技術・アニメーション・インタラクティブな UI を使って、
**デスクトップ全体の見た目と操作感をひとつの作品として作れる環境**が欲しい。

`misty-webdesk` は、その「デスクトップの見せ方・操作感を構築する層」を担当します。

### 2.2 Firefox を固定アプリとして起動する方式の限界

以前の試作では、Firefox をアプリとして起動して閉じられないように固定し、
その上に Web UI を表示する方式が取られました。しかしこの方法には次の問題があります。

- Firefox 自体が「ブラウザアプリ」としてウィンドウ・タブ・終了処理を持つ
- Compositor から見ると単なる xdg-shell アプリであり、デスクトップの一部として
  統合されているとは言いにくい
- フォーカス、ウィンドウのライフサイクル、再起動、入力の所有権が
  アプリとコンポジタの間でねじれやすい
- 見た目を制御するためにブラウザのキオスク設定やウィンドウルールへ依存しがち

WebDesk では、ブラウザアプリをユーザー向けウィンドウとして起動するのではなく、
**Web エンジンをホストする専用ランタイム**を用意し、その描画先・入力・ライフサイクルを
Misty と WebDesk の責務として管理します。

### 2.3 宣言的なウィンドウ配置の自由さを最大限活かしたい

Misty の本質的な強みは、ウィンドウの操作・配置・遷移を
**宣言的な JavaScript / Template のレイアウト関数として書けること**です。

`misty-webdesk` は、Web UI 側でウィンドウ位置を命令的に直接操作するのではなく、
次の分担を守ります。

- **Template 側 (`config.js` / `lib/`)**: ウィンドウ配置の唯一の正本
  - `__misty_on_layout(windows, output, outputs)`
  - `__misty_on_transition`
  - `__misty_on_decoration` / `__misty_on_style`
  - `Misty.setWindowRules` / `Misty.setWindowFlags` / `Misty.setWorkspace`
- **Web UI 側**: 状態の可視化と、コードで書かれた操作 UI
  - レイアウトモードの選択、ギャップやカラム設定の変更（`template.command`）
  - ワークスペース切り替え、ウィンドウのフォーカス・クローズ・ワークスペース移動
  - フロート変換 / 矩形変更 / 最小化 / 常に前面（`windows.setFlags` / `move` / `resize`）
  - 入力ポリシー（ドラッグ・リサイズのボタン/修飾キー）やウィンドウルールの変更
    （Template コマンド経由で `Misty.setInputPolicy` / `Misty.setWindowRules` へ）
  - オーバービューやデスクトップ上のインタラクティブな UI
  - 美しいアニメーションとテーマの表現

Web UI からの操作は、ウィンドウ単位の実行状態を host 経由で Misty Core へ、
レイアウトやルール・入力ポリシーを Template の状態やポリシーへ伝え、Misty の
宣言的レイアウトやネイティブ WM が再計算される、という流れにします。

---

## 3. 基本アイデアと設計原則

### 3.0 設計哲学（2026-12-22 改定）

- **外部ソフトウェアを WebDesk が実装しない**: 通知、システムトレイ、ランチャー、
  IME、端末、ブラウザ等は、ユーザーが別 Repository から借用する。WebDesk は
  それらが動くための土台（layer-shell / xdg-shell / XWayland / ext-workspace /
  D-Bus・portal 互換、`/ui/` 静的配信、bridge、provider、surface 定義）だけを用意する。
  **通知センター・トレイ・設定 GUI は WebDesk の機能として作らない。**
- **Compositor の機能はコードでカスタマイズ可能にする**: ドラッグ、リサイズ、
  フロート変換、ワークスペース移動、ウィンドウルール、キーバインド、フォーカスは
  Compositor の責務。Rust Core の状態機械・入力機構と、Template JS / WebDesk host /
  SDK の型付き API を通じて、ユーザーコードから自由に制御・変更できるようにする。
- **対象は Linux ユーザー（コーディング前提）**: ノーコード GUI 設定画面は目標に
  しない。カスタマイズは JS/TS/HTML/CSS/Rust で行う前提で、TypeScript 型定義、
  API 契約、サンプルコード、ドキュメント、テストを整える。
- **参照 UI はサンプル**: 参照 Template のパネル / Overview / ランチャーは、設計の
  実例であり、必須機能や製品 UI ではない。ユーザーは自由に置き換え・削除できる。

### 3.1 Web 技術をユーザー作成の中心に置く

ユーザーがデスクトップの UI・テーマ・ウィジェット・インタラクションを作るための
主要言語は **HTML / CSS / JavaScript / TypeScript** とします。

- レイアウトとスタイル: HTML / CSS（flex / grid / transform / transition / `@keyframes`）
- ロジックと状態管理: JavaScript / TypeScript
- 型付きで使いやすい SDK を提供し、大規模なウィジェットやテーマは TypeScript で
  書けるようにする
- 標準的なフロントエンドツールチェーン（TypeScript コンパイラ、Vite / esbuild など）と
  プレビュー・HMR を活用できるようにする

p5.js や Three.js のようなクリエイティブコーディング / 3D ライブラリは
**必須依存にしません**。日常 UI は HTML/CSS + SVG + CSS アニメーション + JS/TS で
十分に構築できるため、p5.js / Three.js / Canvas / WebGL は必要になった場合に
Web エンジン内のオプションコンテンツとして隔離して扱います。

### 3.2 Misty 専用として設計する

まずは **Misty Compositor 専用**として設計します。

- Misty の Template 機構、ウィンドウ管理、`Misty.*` API、bridge、layer-shell を
  前提に最適化する
- 他の Compositor / Display Server への移植は初期スコープに含めない
- ただし、将来必要になった場合に「Web UI の実行部分」と「Compositor 接続部分」を
  分離できるよう、内部アーキテクチャは過度に密結合にしすぎない

Misty 以外への展開は、Sway / Hyprland などの IPC や layer-shell 対応の違いを
アダプタで吸収する将来課題とします。

### 3.3 Misty Core と WebDesk の責務を分ける

Misty Compositor Core には、Compositor にしかできないことを残します。

- DRM / KMS / GPU / 出力 / サーフェス合成
- Wayland プロトコル（xdg-shell / wlr-layer-shell / ext-workspace など）
- 入力、フォーカス、IME、セッションロック
- ウィンドウ管理の primitive、ワークスペース、exclusive zone、bridge API
- Template の `config.js` (deno_core) と Blitz scene の実行

Misty Core に Web エンジンや WebDesk 固有の UI 実装を持ち込みません。
Web エンジンは `webdesk-host` 側でプロセス隔離して借用します。

### 3.4 借用優先・非同梱

Misty Core と同じく、`misty-webdesk` も外部ソフトウェアを抱え込みません。

- Web エンジン本体（WPE WebKit 等）はリポジトリに同梱・vendoring せず、
  NixOS / ディストリビューションのパッケージから借用する
- バー、ランチャー、端末、ブラウザ、IME などは Waybar / wofi / fuzzel / foot /
  kitty / Firefox / fcitx5 など外部クライアントとの共存を前提とする
- WebDesk は「デスクトップの表現とインタラクションのランタイム」に集中し、
  単一の巨大な Ecosystem へ膨らませない

### 3.5 宣言的レイアウトと Web UI を結ぶ

- ウィンドウ配置の計算は Misty の Template 側に残す
- Web UI は Template の状態を操作・可視化する
- Web UI の CSS/JS アニメーションと、Misty のウィンドウ遷移アニメーションを
  共通のモーション・テーマ設計で揃える
- `Misty.reducedMotion()` / `/api/state` のアニメーション設定を尊重し、
  動きを抑制する設定を Web UI にも伝える

### 3.6 失敗隔離とセキュリティ

- Web エンジン / `webdesk-host` は Misty Core とは別プロセスにする
- Web エンジンや Web UI がクラッシュしても Misty とウィンドウ管理は継続する
- `webdesk-host` のクラッシュ時は自動再起動し、UI を復帰できるようにする
- Web ページには Misty bridge のトークンを直接渡さない
- Web ページから実行できる操作は、host が仲介する SDK の許可されたコマンドに限定する
- 基本的にローカルコンテンツのみを読み込み、任意の外部 URL への自由な遷移は
  デフォルトで許可しない

---

## 4. 全体アーキテクチャ

```text
┌──────────────────────────────────────────────────────────────┐
│ WebDesk ユーザー作成物 / WebDesk Template の UI               │
│                                                              │
│  HTML + CSS + JavaScript/TypeScript                          │
│  ・背景 / アンビエントアニメーション                           │
│  ・時計、CPU 等のウィジェット                                  │
│  ・パネル、ワークスペース切り替え、オーバービュー               │
│  ・レイアウト編集、ランチャー風 UI、テーマ                    │
└───────────────┬──────────────────────────────────────────────┘
                │ ビルド成果物を /ui/ で配信 / 開発時は dev server
                ▼
┌──────────────────────────────────────────────────────────────┐
│ misty-webdesk プロジェクト                                    │
│                                                              │
│  ┌────────────────────────────┐                              │
│  │ webdesk-host               │                              │
│  │  (Misty 専用外部プロセス)   │                              │
│  │                            │                              │
│  │ ・Web エンジンのホスト      │                              │
│  │   (WPE WebKit 等を借用)     │                              │
│  │ ・Wayland layer surfaces    │                              │
│  │ ・HTML/CSS/JS/TS 実行       │                              │
│  │ ・SDK のブリッジ            │                              │
│  │ ・入力/IME の受け渡し       │                              │
│  │ ・クラッシュ隔離と再起動     │                              │
│  └───────────────┬────────────┘                              │
│                  │                                           │
│  ┌───────────────▼────────────┐                              │
│  │ webdesk Template            │                              │
│  │  template.json / config.js  │                              │
│  │  lib/ (layout, rules, ...)  │                              │
│  │  ui/webdesk/ (Web assets)   │                              │
│  └───────────────┬────────────┘                              │
└──────────────────┼───────────────────────────────────────────┘
                   │
     Misty JS API / hooks          Wayland + Misty bridge
                   │                               │
                   ▼                               ▼
┌──────────────────────────────────────────────────────────────┐
│ Misty Compositor Core                                         │
│                                                              │
│ ・DRM / GPU / 出力 / サーフェス合成                           │
│ ・Wayland protocols / layer-shell / xdg-shell / ext-workspace │
│ ・入力、IME、フォーカス、ウィンドウ、ワークスペース             │
│ ・bridge: /api/windows, /api/outputs, /api/stats/*, /events   │
│ ・Template config.js (deno_core) / Blitz scene                 │
└──────────────────────────────────────────────────────────────┘
```

### 4.1 コンポーネント一覧

| コンポーネント | 役割 | 提供するもの |
|---|---|---|
| **Misty Compositor Core** | 表示・入力・ウィンドウ管理の土台 | DRM/GPU 合成、Wayland protocols、入力/IME、ウィンドウ/ワークスペース/レイヤー、Misty JS API、bridge API、`/ui/*` 静的配信、Template ローダー |
| **webdesk Template** | Misty セッションの設定・ウィンドウ管理ポリシー | `template.json`、`config.js`、`lib/*.js`、`ui/webdesk/*` の Web 用ビルド成果物、レイアウト/ルール/キーバインド/コマンド処理 |
| **webdesk-host** | Misty 専用 Web ランタイム | Web エンジンのホスト、layer-shell/サーフェス管理、Web ページのライフサイクル、SDK 注入、Misty bridge クライアント、プロバイダ集約、入力/IME 中継、クラッシュ隔離 |
| **WebDesk SDK** | Web ページから Misty/WebDesk を操作する TypeScript/JavaScript API | window/workspace/output/stats/clock の購読、レイアウト/フォーカス/起動/テーマコマンド、アニメーション用トークン |
| **Web UI (template 付属またはユーザー作成)** | 実際の見た目とインタラクション | HTML/CSS/TS のページ、ウィジェット、パネル、背景、オーバービュー、テーマ |
| **借用クライアント** | 必要に応じてユーザーが外部から導入 | Waybar、wofi / fuzzel、foot / kitty、Firefox、fcitx5 など。WebDesk はこれらと共存する |
| **Web エンジン (借用)** | 標準 Web コンテンツの実行環境 | WPE WebKit を第一候補として検証。WebKitGTK / CEF 等も比較候補。本体はリポジトリへ同梱しない |

---

## 5. Template (`webdesk`) の役割

### 5.1 Template は WebDesk の「Misty 側の脳」

Misty の Template は、主に次の 2 つで構成されます。

- `config.js`: Misty の V8 (deno_core) 上で評価される設定・挙動
- `ui/`: Misty の `/ui/*` から静的配信される資産

`webdesk` Template では、`config.js` と `lib/` が **ウィンドウ管理・レイアウト・
イベント処理の正本**になります。

- `__misty_on_layout(windows, output, outputs)` で配置を計算
  - `output.usableX/Y/W/H` を使った Waybar 等の排他ゾーン回避
  - 複数出力、出力ごとのレイアウト、ワークスペース
  - グリッド、カラム、マスター・スタック、フリーレイアウトなど
  - ウィンドウの `floating` / `hidden` / `z` / `output` 指定
- `__misty_on_transition` でウィンドウ開閉・移動時のアニメーションを指定
- `__misty_on_decoration` / `__misty_on_style` で装飾やエフェクトを指定
- `Misty.setKeybinds` でキーボード操作を定義
- `Misty.setWindowRules` でアプリごとの宣言的配置ルールを定義
- `Misty.setWindowFlags` / `Misty.setWorkspace` / `Misty.focus` などで状態を変更
- `Misty.on("window-opened" | "window-closed" | "window-focused" | ...)` で反応する

### 5.2 Template 内の TypeScript / JavaScript

Template の `config.js` は TypeScript を直接実行できないため、TypeScript で書いた
レイアウト・ルール・状態管理を JavaScript にビルドして `lib/*.js` に出力し、
`config.js` から `//@misty-import` で読み込む構成を想定します。

```js
// config.js
//@misty-import "./lib/layout.js"
//@misty-import "./lib/rules.js"
//@misty-import "./lib/commands.js"
//@misty-import "./lib/keybinds.js"
```

- 設定 JS の変更は Misty の設定ウォッチャーにより自動リロードされる
- import 先も監視されるため、`lib/*.js` を更新するだけでレイアウト変更を試せる
- `misty-compositor --check-template webdesk` で構文・未知 API・`template.json` を検証できる

### 5.3 Web 用資産の配置と Blitz overlay の注意

Misty は Template に **`ui/index.html`** があると、それを Blitz の初期 overlay として
自動で読み込みます。WebDesk の Web ページは Blitz 用ではないため、
**Web 用の入口は `ui/webdesk/index.html` に置き、`/ui/webdesk/...` で配信**します。

```text
webdesk/
  template.json
  config.js
  lib/
    layout.js
    rules.js
    commands.js
    keybinds.js
  ui/
    webdesk/
      index.html        # webdesk-host / Web エンジンが読む
      app.js
      style.css
      assets/
```

Misty の Blitz scene は必要に応じて `config.js` から `Misty.setOverlay()` /
`Misty.setLayer()` などで別途利用できますが、WebDesk の標準 UI は
`webdesk-host` の Web エンジン側で描画します。

### 5.4 Template の導入と選択

既存の Misty Template と同じ手順で導入・選択できます。

```sh
# 外部 Template ディレクトリを指定して起動
MISTY_TEMPLATE_DIR=~/my-templates misty-compositor --template webdesk

# Template の検証
misty-compositor --check-template webdesk
```

NixOS では `programs.misty.templates` に `webdesk` を追加することで、
Ly などのログイン画面から選択できるセッションとして利用できます。

```nix
programs.misty = {
  templateDir = ./templates; # ユーザー側で用意した外部テンプレート
  templates = [ "webdesk" "standard" ];
};
```

### 5.5 現行 Template 契約との関係

現在の Misty Template 契約では、テンプレートは JS と `/ui/` の静的資産のみで完結し、
追加のバイナリやランタイム依存を持たない方針です。`webdesk-host` と Web エンジンは
これに含めず、**Misty 専用の外部プロセスとして別途導入・起動する**想定です。

- 開発初期: `config.js` が `Misty.env("MISTY_WEBDESK_HOST")` 等を確認し、
  `Misty.spawn(...)` で `webdesk-host` を起動するプロトタイプも考えられる
- 実運用: systemd user service や Ly session wrapper から `webdesk-host` を起動し、
  PID 管理・自動再起動・ログ管理を行う
- 将来「Template を選ぶだけで host も自動起動」をより正式にしたい場合は、
  Misty 側の Template 拡張（外部 helper/runtime の宣言）を検討する。ただし
  Web エンジン自体は引き続きコア外の借用コンポーネントとする

---

## 6. 宣言的なウィンドウ管理と Web UI の連携

### 6.1 Template 側のレイアウト例

```ts
// src/template/layout.ts (ビルド後: lib/layout.js)
type LayoutState = {
  mode: "grid" | "columns";
  gap: number;
};

let state: LayoutState = { mode: "grid", gap: 8 };

globalThis.__misty_on_layout = (windows, output) => {
  const ux = Number.isFinite(output.usableX) ? output.usableX : 0;
  const uy = Number.isFinite(output.usableY) ? output.usableY : 0;
  const uw = Number.isFinite(output.usableW) ? output.usableW : output.w;
  const uh = Number.isFinite(output.usableH) ? output.usableH : output.h;

  if (windows.length === 0) return [];

  if (state.mode === "columns") {
    const w = Math.max(50, Math.floor((uw - state.gap * (windows.length + 1)) / windows.length));
    return windows.map((win, i) => ({
      id: win.id,
      x: ux + state.gap + i * (w + state.gap),
      y: uy + state.gap,
      w,
      h: Math.max(50, uh - state.gap * 2),
    }));
  }

  // grid example omitted
  return windows.map((win) => ({
    id: win.id,
    x: ux + state.gap,
    y: uy + state.gap,
    w: Math.max(50, uw - state.gap * 2),
    h: Math.max(50, uh - state.gap * 2),
  }));
};
```

実際にはグリッド、マスター・スタック、出力ごとのレイアウト、ワークスペース、
フローティング、ルール適用結果、アニメーション、フォールバックを組み合わせます。
重要なのは、**ウィンドウの位置・サイズを決める計算が Template 側の一か所に集約される**
ことです。

### 6.2 Web UI からの操作

Web UI はウィンドウの座標を直接命令せず、SDK 経由で高レベルなコマンドを送ります。

```ts
import { wui } from "@misty-webdesk/sdk";

// 状態の購読
wui.windows.onChange((windows) => renderWindowList(windows));
wui.workspace.onChange((ws) => renderWorkspaceBar(ws));
wui.stats.cpu.subscribe((cpu) => updateCpuGauge(cpu.usage));
wui.clock.subscribe((now) => updateClock(now));

// レイアウトポリシーの切り替え
await wui.layout.set({ mode: "columns", gap: 12 });

// ウィンドウ・ワークスペース操作
await wui.windows.focus(windowId);
await wui.windows.moveToWorkspace(windowId, 2);
await wui.workspace.activate(2);
await wui.apps.launch("foot");
```

Web UI は「タイルをどう並べるか」の状態を保持しません。
Template が保持するポリシー状態を読み書きし、Misty の
`__misty_on_layout` が再計算した結果を購読して表示します。

これにより次の利点が得られます。

- ウィンドウ配置の唯一の正本が Template にある
- Web UI からの操作でも、キーボード操作・ウィンドウルール・マルチ出力・
  ワークスペース・セッション復元と矛盾しない
- Web UI のテーマやアニメーションと Misty 側の遷移設定を共通の設計で揃えられる
- Web UI が落ちても、Misty のウィンドウ管理とキーバインドは継続できる

### 6.3 ウィンドウ管理・レイアウトのコードによるカスタマイズ

WebDesk の特徴として、次のような操作を Web UI / SDK や Template JS からコードで
行えます（GUI 設定画面の実装は目標ではない）。

- ワークスペースのクリック/コードによる切り替え（`workspace.activate`）
- レイアウトモード（グリッド/カラム/マスター等）とギャップの変更（`template.command`）
- ウィンドウのフォーカス・クローズ・ワークスペース移動
- ウィンドウのフロート化/解除、矩形変更、最小化、常に前面（`windows.setFlags` /
  `windows.move` / `windows.resize`）
- ドラッグ・リサイズのボタンや修飾キーの変更、入力ポリシーの変更
  （Template の `input.policy.set` → `Misty.setInputPolicy`）
- アプリごとの配置ルールを Template へ反映（`window.rules.set` → `Misty.setWindowRules`）
- 時計・CPU・メモリ・ネットワークなどのウィジェットは `providers` や
  `template.command` で自由に拡張
- テーマ、色、角丸、フォント、モーショントークンは Theme API と CSS 変数で変更

---

## 7. Web ホスト (`webdesk-host`) の役割

`webdesk-host` は Misty 専用の Web ランタイム・プロセスです。

### 7.1 Web エンジンのホスト

- WPE WebKit を第一候補として検証する
  - 組み込み / Wayland 向けで、ブラウザ UI を持たずに Web コンテンツを描画できる
  - WebKitGTK や CEF は代替候補として比較検討する
  - Web エンジン本体はリポジトリに同梱せず、Nix / ディストリビューションパッケージから借用する
- 複数の Web ビュー / ページを管理する
  - 背景、パネル、オーバービューごとに別ページまたは別ビューを割り当てる
  - 各ビューのクラッシュ・再読み込み・メモリ使用量を管理する
- ローカルコンテンツを読み込む
  - Misty の `/ui/webdesk/...`、または開発時のローカル dev server
  - 外部 URL への自由な遷移はデフォルトで許可しない

### 7.2 Wayland サーフェスと描画

- Misty に接続し、設定に応じて layer-shell サーフェスを作る
  - 背景: `layer=background` / anchor 等
  - パネル: `layer=top` / anchor / margin / exclusive zone
  - オーバービューやメニュー: `layer=overlay` 等
  - 開発時は通常の xdg-shell ウィンドウとしても開ける
- 出力の追加・削除・スケール・fractional scale・transform に追従する
- Web ビューの描画バッファを Wayland サーフェスとして提示する
- 必要に応じて複数ページを 1 サーフェスへ合成する（初期実装では
  「サーフェスとビューの対応を単純に保つ」方が望ましい）

### 7.3 入力・IME

- Wayland の pointer / keyboard / touch 入力を Web ビューの DOM イベントへ渡す
- text-input-v3 / IME (fcitx5 等) の入力経路を Web ページの `<input>` 等へ渡す
- フォーカス中の Web サーフェスと Misty のウィンドウフォーカスを整合させる
- Web UI 上のボタン操作で、誤ってアプリのキー入力を奪わないようにする

### 7.4 Misty bridge クライアントとプロバイダ

`webdesk-host` は Misty の bridge トークンを保持し、Web ページには直接渡しません。
ホストが以下を Misty / OS から取得し、SDK 向けの正規化されたデータとして配信します。

- Misty bridge:
  - `/api/windows`, `/api/outputs`, `/api/state`
  - `/api/stats/cpu`, `/api/stats/memory`, `/api/stats/battery`,
    `/api/stats/network`, `/api/stats/frame`
  - `/events` (window 系イベント等)
- OS プロバイダ:
  - システム時刻
  - `/proc/stat`, `/proc/meminfo`, `/sys/class/power_supply` 等
  - 必要に応じて D-Bus (UPower, NetworkManager, MPRIS 等) やユーザー定義コマンド
- ユーザー定義プロバイダ (Phase 4 実装済み):
  - manifest の `providers` に `file`（ローカルファイル）または `command`（argv 直接実行、
    shell なし）を宣言し、`text` / `json` として定期取得
  - capability `providers` を持つ surface だけが `snapshot.providers` と
    `providers.list` / `providers.get` を利用可能
  - メディア再生状況や通知風ウィジェットは、まず D-Bus CLI 等を command provider で
    ラップして表現可能。ネイティブ D-Bus プロバイダは将来課題

プロバイダは Web ページ側の都合ではなく **ホスト側で正規化**し、
ページには `wui.stats.cpu()` のような安定した SDK API を提供します。

### 7.5 ライフサイクルと障害隔離

- `webdesk-host` は systemd user service または Ly session wrapper から起動・監督する
- Web エンジンの子プロセスが落ちても host が再起動できるようにする
- host 自体が落ちても Misty とウィンドウ管理は継続し、再起動後に UI を復帰させる
- 設定エラーや Web ページの例外で Misty 全体を落とさない
- 再起動時は現在の Misty 状態（ウィンドウ、ワークスペース、出力）を再同期する

---

## 8. SDK / API の設計案

WebDesk SDK は Web UI が使う TypeScript 向けの公開 API です。
名前空間は仮に `@misty-webdesk/sdk` とします。

### 8.1 基本形

```ts
import { wui } from "@misty-webdesk/sdk";

const clock = wui.clock.subscribe((now) => {
  document.querySelector("#clock")!.textContent = now.toLocaleTimeString();
});

const offWindows = wui.windows.onChange((windows) => {
  // windows: [{ id, title, appId, output, x, y, w, h, active, workspace, ... }]
});

wui.layout.set({ mode: "grid", gap: 8 });
wui.workspace.activate(1);
```

### 8.2 API の領域案

| 領域 | 例 | 提供元 |
|---|---|---|
| `wui.clock` | `subscribe(fn)`, `now()` | OS / host |
| `wui.stats` | `cpu`, `memory`, `battery`, `network`, `frame` | Misty bridge / OS provider |
| `wui.windows` | `list()`, `onChange(fn)`, `focus(id)`, `close(id)`, `moveToWorkspace(id, ws)` | Misty bridge + Template コマンド |
| `wui.workspace` | `list()`, `active()`, `activate(n)`, `onChange(fn)` | Misty bridge / `ext-workspace-v1` |
| `wui.outputs` | `list()`, `onChange(fn)` | Misty bridge / `wl_output` |
| `wui.layout` | `set(policyPatch)`, `get()`, `onChange(fn)` | Template 制御チャネル |
| `wui.apps` | `list()`, `launch(id)` | Misty bridge / host |
| `wui.theme` | `get()`, `set(patch)`, `onChange(fn)` | Misty theme / template |
| `wui.motion` | duration / easing / reduceMotion tokens | Misty config / host |
| `wui.host` | `reload()`, `surfaceInfo()`, diagnostics | webdesk-host |
| `wui.providers` | `list()`, `get(id)`, `snapshot()`, `onChange(fn)` | manifest `providers` / host |

### 8.3 Template 制御チャネルについて

既存の Misty bridge だけでも、ウィンドウ一覧、出力、統計、フォーカス、
ワークスペース、ウィンドウフラグ、ルール追加、アプリ起動などは扱えます。
一方、次のような **Template 固有の状態** は既存の安定 API では直接扱いにくいです。

- 現在のレイアウトモード
- カスタムレイアウトのパラメータ
- オーバービューの開閉状態
- WebDesk 独自の設定

これらを本番品質で双方向同期するために、Misty 側に小さな汎用チャネルを追加することを
検討します。例えば次のようなものです（名称は仮）。

- `POST /api/template/event` `{ "name": "layout.set", "payload": {...} }`
  - 認証済みクライアントから実行中の Template へイベント配送
  - `config.js` は `Misty.on("template-event", e => ...)` で受信
- Template から外部へ状態を公開する仕組み
  - `/api/state` の追加フィールド、または SSE の template イベント
  - Web UI は host 経由で購読

プロトタイプ段階では既存の experimental な `/api/emit` と
`Misty.on("key")` である程度代用できますが、テスト用 API への依存は避け、
WebDesk の本実装では安定した汎用 Template 制御チャネルを用意する方針とします。
このチャネルは HTML/Web 固有ではなく、Misty の Template と外部 UI をつなぐ
汎用 primitive として設計します。

---

## 9. データ・操作の流れ

### 9.1 起動フロー

1. Ly などのログイン画面から `misty-compositor --template webdesk` が起動
2. Misty が `config.js` を評価し、`__misty_on_layout` / キーバインド /
   ウィンドウルール / コマンドハンドラを登録
3. `webdesk-host` が起動し、Wayland と Misty bridge に接続
4. host が設定に従い、出力ごとに背景・パネル・オーバーレイ等の
   Wayland layer-shell サーフェスを作成
5. Web エンジンが `/ui/webdesk/...` のページを読み込み、SDK を注入
6. host が Misty bridge から初期状態（windows, outputs, workspaces,
   stats, theme）を取得し、Web UI に配信
7. Web UI が必要に応じて `wui.layout.set()` 等で Template にコマンドを送り、
   Template が `Misty.relayout()` を実行
8. Misty がウィンドウを宣言的に配置し、遷移アニメーション付きで反映
9. 状態変化は bridge / Template イベント経由で Web UI に戻り、表示が更新される

### 9.2 ウィンドウが開いたとき

1. ユーザーがアプリを起動、または `wui.apps.launch()` 経由で起動
2. Misty が xdg-surface / toplevel を検出し、`window-opened` イベントを発行
3. `config.js` / `lib/layout.js` の `__misty_on_layout` が呼ばれる
4. Template がウィンドウを現在のレイアウトポリシーに従って配置
5. Misty が `Misty.configure` や `__misty_on_transition` に従い描画・遷移を実行
6. `webdesk-host` が window 状態を購読し、Web UI のオーバービューや
   ウィンドウ一覧、タスクバー風ウィジェットへ反映

### 9.3 Web UI からレイアウトを変えたとき

1. ユーザーが Web UI のレイアウトボタンやドラッグ操作を操作
2. Web ページの TS ハンドラが `wui.layout.set(...)` 等を呼ぶ
3. host が検証し、Template 制御チャネル経由で `config.js` にコマンドを送る
4. `config.js` が保持するレイアウトポリシー状態を更新
5. `Misty.relayout()` を呼ぶ
6. `__misty_on_layout` が再評価され、全ウィンドウの新しい配置が計算される
7. Misty が配置を反映し、`__misty_on_transition` 等でアニメーションする
8. Web UI は変更後の状態を購読して表示を同期する

### 9.4 Web UI のアニメーションと Misty のアニメーション

- **Web 側**
  - CSS `transition` / `@keyframes` / `transform` / `opacity` / `filter`
  - Web Animations API、`requestAnimationFrame`、SVG アニメーション
  - ボタン、パネル、ウィジェット、背景、オーバービューの演出
- **Misty / Template 側**
  - ウィンドウの開閉・移動・リサイズの配置遷移
  - `__misty_on_transition`、`Misty.configure({animations})`、timeline 等
  - `Misty.reducedMotion()` と `/api/state` のアニメーション設定に追従
- **共通化**
  - WebDesk のテーマ/モーショントークン（duration, easing, reducedMotion）を
    Template と Web UI で共有する
  - `prefers-reduced-motion` 相当の設定を SDK 経由でページへ伝える
  - 静止状態では不要な再描画を起こさない（CSS アニメーションや状態変化駆動）

---

## 10. 想定リポジトリ構成

将来の実装時の構成案です。

```text
misty-webdesk/
  README.md
  docs/
    architecture.md
    template.md
    sdk.md
    security.md
    development.md
  src/
    template/
      layout.ts          # __misty_on_layout 本体
      state.ts           # レイアウト状態・コマンド処理
      rules.ts           # window rules
      keybinds.ts
      theme.ts
    web/
      index.html
      main.ts            # SDK を使う WebDesk UI
      style.css
      components/
      widgets/
  template/
    template.json
    config.js            # Misty Template エントリ
    lib/                 # src/template のビルド成果物
    ui/
      webdesk/           # src/web のビルド成果物
        index.html
        app.js
        style.css
        assets/
  host/
    src/                 # webdesk-host (Rust 等)
    Cargo.toml
  nix/
    package.nix
    module.nix           # 将来: user service 等
  scripts/
    dev.sh
    check.sh
  tests/
```

### Misty Template 契約との関係

- `template.json` は Misty の Template メタ情報と `requires`（API メジャー / 最低バージョン）を持つ
- `config.js` と `lib/` は Misty の V8 設定ランタイムで動く
- `ui/webdesk/` は Misty の `/ui/webdesk/...` から静的配信される
- **`ui/index.html` は置かない**（Blitz の初期 overlay として自動ロードされるため）
- `webdesk-host` は Template に同梱せず、別の実行ファイル / Nix パッケージとして導入する
  - 開発時は `config.js` から環境変数でパスを確認して起動してもよい
  - 実運用は systemd user service またはセッションランチャーで監督する

---

## 11. 開発ワークフロー

### 11.1 前提環境（予定）

- NixOS / Nix
- Misty Compositor (`api: "1"`, 対応する `minVersion`)
- Rust（`webdesk-host`）
- Node.js と TypeScript ツールチェーン（Web UI、Template 側 TS のビルド）
- Web エンジン候補（WPE WebKit 等。Nix / システムパッケージから借用）
- 必要に応じて Waybar / wofi / fuzzel / foot / Firefox / fcitx5 など
  （WebDesk の動作確認用。WebDesk が同梱しない）

### 11.2 開発の流れ（予定）

1. **Web UI を単体開発する**
   - `src/web/` を Vite / esbuild などで開発
   - Misty の状態を模した mock SDK プロバイダを用意し、
     通常のブラウザでレイアウト・アニメーション・テーマを高速に確認
2. **Template のレイアウトを開発する**
   - `src/template/*.ts` をビルドして `template/lib/*.js` を生成
   - `MISTY_TEMPLATE_DIR=... misty-compositor --template webdesk` で起動
   - `config.js` / `lib/*.js` の変更は Misty の設定ウォッチャーで自動リロード
   - 変更前に `misty-compositor --check-template webdesk` で検証
3. **Web ホストと結合する**
   - `webdesk-host --dev` 等でローカル dev server または `/ui/webdesk/` を読む
   - Misty のウィンドウ開閉・フォーカス・ワークスペース・出力変更を流し、
     Web UI と Template の状態が同期することを確認
   - 入力・IME・スケール・multi-output を確認
4. **実機 DRM で確認する**
   - `webdesk-host` を systemd user service / session wrapper で起動
   - Waybar 等の既存クライアントと共存させる
   - パフォーマンス（damage、アニメーション、静止時アイドル）、
     再起動、エラー隔離を確認する

### 11.3 起動・検証コマンド

```sh
# 基本チェック (TS build / SDK / manifest / host cargo tests / template check)
npm run check

# ネスト Misty 上での自動 E2E + セキュリティ検査
# (Misty の devShell 内で実行。詳細は docs/phase3-report.md)
scripts/e2e-host.sh

# 性能計測 (idle 参照 UI + フルスクリーン CSS アニメーション)
scripts/perf-host.sh

# 実機のログイン済み DRM セッションに対する読み取り専用チェック
scripts/device-verify-webdesk.sh

# Template の検証
misty-compositor --check-template webdesk

# 外部テンプレートディレクトリで起動
MISTY_TEMPLATE_DIR=~/my-templates misty-compositor --template webdesk
```

実機手順は `docs/device-verification.md`、セキュリティ検証結果は
`docs/security-checklist.md` を参照してください。

---

## 12. セキュリティモデル

`misty-webdesk` は Web エンジンという大きな攻撃面を扱うため、
最初から境界を明確にします。

- **bridge token を Web ページへ渡さない**
  - `webdesk-host` だけが Misty bridge token を保持する
  - Web ページはホストが注入する SDK だけを使う
- **許可されたコマンドだけを公開する**
  - `wui.windows.focus()` 等の高レベル API を host が検証して Misty へ送る
  - 任意 URL の `fetch` や `/api/eval` 相当の操作をページから直接許可しない
- **ローカルコンテンツを基本とする**
  - Misty の `/ui/webdesk/` またはローカル dev server を読み込む
  - 外部 URL への遷移・外部スクリプト読み込みはデフォルトで拒否または明示許可制
- **プロセス隔離**
  - Web エンジンと host を別プロセスにし、クラッシュを Compositor へ波及させない
  - Web エンジンのサンドボックス・リソース制限を検討する
- **入力・フォーカスの整合**
  - Web UI がユーザーの意図しないキー入力を奪わない
  - layer-shell の `keyboard_interactivity` と Misty のフォーカス規則を尊重する
- **設定ファイルの信頼性**
  - `template.json` / `config.js` はユーザーまたは root 所有の信頼できるファイルを使う
  - Web エンジンのバイナリは Nix / ディストリビューションの管理下から借用する

---

## 13. スコープと非目標

### 13.1 やること

- Misty 専用の `webdesk` Template の設計・実装
- HTML/CSS/JS/TS で書ける Web UI ランタイム `webdesk-host` の設計・実装
- Web UI 向け TypeScript SDK とプロバイダ抽象化
- Misty の宣言的レイアウト（`__misty_on_layout` / transition / rules / workspace）と
  Web UI の双方向連携
- Web UI のアニメーション・テーマ・ウィジェット・オーバービュー・レイアウト編集
- 開発用 mock / dev server / `--check-template` 連携 / NixOS パッケージ・起動監督
- セキュリティ・失敗隔離・実機性能・回帰検証の文書化

### 13.2 初期スコープ外・非目標

- **他の Compositor / Display Server への初期対応**
  - まず Misty 専用に最適化する
  - 将来は Composition backend / adapter を分離して検討する
- **ブラウザアプリのキオスク固定**
  - Firefox をアプリとして固定する方式は採用しない
  - ブラウザの UI やタブ・履歴・ウィンドウ管理を WebDesk に持ち込まない
- **Web エンジン / ブラウザの自作**
  - WPE WebKit 等の既存エンジンを借用する
  - HTML/CSS/JS エンジンをスクラッチで作らない
- **Misty Core への Web エンジン組み込み**
  - Misty Core は最小・汎用のまま維持する
  - Web エンジンや WebDesk 固有 UI をコアへ持ち込まない
- **p5.js / Three.js を必須依存にすること**
  - 日常 UI は HTML/CSS + SVG + JS/TS + CSS/WAAPI を基本とする
  - Canvas/WebGL が必要なコンテンツは将来オプション / 隔離ビューとして検討する
- **単一の巨大 Ecosystem / 全クライアント同梱**
  - Waybar / wofi / fuzzel / foot / kitty / Firefox / fcitx5 等は
    ユーザーが外部から借用する前提を維持する
  - WebDesk はそれらと共存し、特定クライアントを強制同梱しない
- **Wayland Compositor の汎用機能網羅**
  - レイアウトポリシー、ウィンドウ操作、Web 駆動 UI に必要な範囲へ集中する

---

## 14. ロードマップ

### Phase 0 — 設計と最小 PoC

- `webdesk-host` の最小プロトタイプ
  - Misty に Wayland クライアントとして接続
  - WPE WebKit 等の借用候補で 1 枚の layer-shell サーフェスに
    ローカル HTML/CSS/JS/TS を描画
  - Misty bridge から最小限のデータ（CPU / windows / outputs）を取得
- `webdesk` Template の最小構成
  - `config.js` で単純な `__misty_on_layout` を定義
  - `ui/webdesk/index.html` を `/ui/` 経由で読み込む
  - `--check-template` で検証できるようにする
- Web エンジン候補（WPE / WebKitGTK / CEF）の
  NixOS・GPU・WebGL・Wayland・入力/IME 互換性を比較する

### Phase 1 — Template と Web UI の統合

- Template のレイアウト状態と WebDesk SDK のコマンド連携
  （必要なら Misty 側に汎用 Template 制御チャネルを追加）
- 複数出力・スケール・fractional scale・入力・IME の検証
- Web UI からワークスペース切り替え、ウィンドウフォーカス、
  レイアウトモード変更、アプリ起動を操作
- `webdesk-host` の systemd user service / session wrapper 起動と
  クラッシュ時の再起動
- Nix パッケージ / 開発スクリプト / mock SDK / テスト整備

### Phase 2 — デスクトップ体験の作り込み

- 背景アニメーション、時計、システム状態ウィジェット、パネル、
  オーバービュー、レイアウト編集 UI のリファレンス実装
- テーマ / モーショントークン / `reducedMotion` の統一
- dev server の HMR、ブラウザプレビュー、`--check-template` 連携の開発体験
- 静止時アイドル・damage・CPU 使用率・フルスクリーンアニメーションの性能検証
- ドキュメント・サンプルテンプレート・移行手順の整備

### Phase 3 — 品質・セキュリティ・性能・リリース準備（完了: 2026-12-21）

- host のセキュリティ強化（CSP、ナビゲーション検証、rate limit、トークン隔離、
  ダウンロード拒否）と自動 E2E/セキュリティ検査
- 性能計測（idle / フルスクリーン CSS アニメーション）と参照背景の静止化
- 実機検証スクリプト・手順・セキュリティチェックリスト・`v0.1.0` リリース準備

### Phase 4 — ユーザー定義プロバイダ（完了: 2026-12-21）

- manifest `providers`（`file` / `command`、`text` / `json`、interval/timeout/サイズ上限）
- capability `providers` による snapshot/RPC のアクセス制御
- SDK `wui.providers.list/get/snapshot`、mock、参照 UI の panel/overlay 表示
- ファイル/コマンドプロバイダ、能力ゲーティング、state push の E2E 検証

### Phase 5 — エンジン隔離強化・リッチコンテンツ検証（完了: 2026-12-21）

- WebKitGTK の `default-content-security-policy` により header 相当の CSP を全
  コンテンツ/ナビゲーションへ適用（`frame-ancestors 'none'` 含む）
- 専用 WebKit profile data/cache ディレクトリ
  （`$XDG_STATE_HOME/misty-webdesk/webkit-data` / `$XDG_CACHE_HOME/...`）
- Canvas 2D / WebGL2 を本番 CSP 下の隔離 surface で検証（WebGL 2.0 + pixel readback）
- E2E/perf のポートを WebKit restricted ports を避ける範囲へ変更

### Phase 6 — WebKit 周辺 API 拒否・設定硬化（完了: 2026-12-21）

- script dialog（alert/confirm/prompt）を非同期 close で抑止し、confirm=false /
  prompt="" を返却
- file/color chooser キャンセル、print 拒否、notification 拒否
- file URL/data navigation/encrypted media/media stream/clipboard/自動 window を設定で無効化
- geolocation 拒否・dialog・file chooser 試行を E2E probe で検証

### Phase 9 — 哲学改定・ウィンドウ管理 API 公開（完了: 2026-12-22）

- 設計哲学の明文化: 通知/トレイ/設定 GUI は実装せず、外部クライアント用の土台に徹する。
  対象はコーディングする Linux ユーザー。
- host/SDK に `windows.setFlags` / `windows.move` / `windows.resize` を追加
  （capability `windows`、パラメータ検証、存在確認、既存 `/api/window/flags` へ変換）。
- 参照 Template に `input.policy.set` / `window.rules.set` を追加し、
  `Misty.setInputPolicy` / `Misty.setWindowRules` によるドラッグ/リサイズ結線・
  ルールのコード制御と状態公開を実装。
- SDK 型定義 / mock / 参照 UI のフロート切替サンプル、unit + nested E2E 検証を追加。

### 今後の発展（優先度順）

- フロントエンド起点のドラッグ/リサイズ開始プリミティブ（Core の `Misty` / bridge
  側の追加 API。Template 装飾の `__misty_on_decoration` から開始できるようにするか検討）
- ウィンドウ操作のイベント転送（drag-drop / focus 等を Web UI へ直接配信）
- ネイティブ D-Bus プロバイダ（現状は command provider で `busctl`/`gdbus` を利用可能）
- オプションの隔離 WebGL リッチコンテンツ sample（基盤と実現性検証は完了）
- 他 Compositor 向けアダプタの実現可能性を、必要性が実証された場合のみ検討
- GPU 利用やレンダリング性能の改善（Misty 本体の性能方針と整合させる）

---

## 15. 未決事項・検討中の設計判断

実装前に決めるべき主な論点です。

1. **Web エンジンの最終選定**
   - WPE WebKit を第一候補として検証するが、WebGL / GPU / 入力/IME /
     NixOS パッケージング / バイナリサイズ / サンドボックスを比較して決定する
   - エンジン本体は `misty-webdesk` にも Misty Core にも同梱しない
2. **Template と host の起動契約**
   - 当面は外部 host を systemd user service / session wrapper で起動する
   - 「Template 選択だけで host も起動」を Misty の Template 拡張にするかは、
     PoC の後に判断する
3. **Template 制御チャネルの正式化**
   - Web UI と `config.js` の状態同期を既存 bridge の組み合わせだけで行うか、
     汎用の `template-event` API を Misty Core に追加するか
   - セキュリティ、認証、イベントの型、SSE との整合を設計する
4. **サーフェスと Web ビューの対応**
   - 背景 / パネル / オーバーレイごとに 1 サーフェス・1 ビューから始める
   - 将来、1 ページ内の複数領域を別サーフェスへ切り出す必要があるか検討する
5. **マルチ出力の UI モデル**
   - 出力ごとに別ページを割り当てるか、1 ページが `wui.outputs` を購読して
     自前で出力別 UI を構成するか
6. **性能とアニメーション**
   - Misty の CPU / DRM 環境でのフルスクリーンアニメーション性能を計測し、
     CSS/WAAPI 中心の設計で必要な予算を満たすか確認する
   - 必要に応じて damage / 描画更新の設計を見直す
7. **型・パッケージング・命名**
   - SDK の正式名称、Template 名 (`webdesk`)、host の CLI 名、
     NixOS module 名、バージョニング方針を決める

---

## 16. 検証方針（予定）

- **Template**: `misty-compositor --check-template webdesk` 相当の検証、
  `template.json` の `requires` 検証、`config.js` / `lib/` の unit テスト
- **レイアウト**: `__misty_on_layout` の配置テスト（複数出力、workspace、
  usable area、Waybar exclusive zone、floating、画面サイズ変更）
- **SDK / host**: mock provider と fixture による window / stats / command の
  状態遷移テスト
- **実機結合**: 隔離 headless / winit / DRM で、Web ページ表示、入力、IME、
  複数出力、ホスト再起動、Misty のエラー 0 件を確認
- **性能**: 静止時アイドル、ウィジェット更新、フルスクリーンアニメーション、
  `reducedMotion` を計測し、Misty の性能基準と突き合わせる
- **セキュリティ**: page から token へ到達できないこと、許可外コマンド・
  外部 URL が拒否されること、Web エンジン障害時に Misty が生存することを確認

---

## 17. 関連プロジェクト・参考

- [Misty Compositor Core](https://github.com/krluke/misty)
  - Wayland compositor、JS レイアウト契約、Template 機構、Blitz HTML/CSS scene、
    bridge API、`ext-workspace-v1`、実機検証基盤
- 借用を想定する外部ソフトウェア（このリポジトリには同梱しない）
  - Web エンジン: WPE WebKit 等
  - バー / ランチャー / 端末 / ブラウザ / IME:
    Waybar, wofi, fuzzel, foot, kitty, Firefox, fcitx5 など
- 関連する Misty の設計文書（Misty Core 側）
  - `docs/templates.md`: Template 契約、`config.js`、`ui/`、`--check-template`
  - `docs/html-css.md`: Blitz と外部ブラウザ/Web エンジンの位置付け
  - `docs/layout-contract.md`: `__misty_on_layout` / `Misty.layout.*`
  - `docs/js-api.md`: `Misty.*` API
  - `docs/bridge-api.md`: `/api/*` / `/events` / 認証
  - `docs/security.md`: bridge 認証・allowlist・信頼境界

---

## 18. まとめ

`misty-webdesk` は、Misty の宣言的なウィンドウ管理と Template 機構を土台に、
HTML / CSS / JavaScript / TypeScript でデスクトップの見た目・アニメーション・
インタラクションを構築するための Misty 専用 Web 駆動ランタイムです。

- **Misty Core**: 画面・入力・Wayland・bridge・Template 実行の土台
- **webdesk Template**: 宣言的レイアウト・ルール・キーバインド・状態の正本
- **webdesk-host**: 借用した Web エンジンを隔離ホストし、Wayland サーフェス・
  入力/IME・SDK・プロバイダを管理する Misty 専用プロセス
- **Web UI**: HTML/CSS/JS/TS で作る、魅力的でアニメーション豊かな
  インタラクティブなデスクトップ体験

ブラウザアプリを固定表示するのではなく、Web エンジンをホストする専用ランタイムとして
Misty に統合し、Web UI と宣言的レイアウトを双方向に結び付けることで、
「デスクトップの見せ方・操作感をプログラムする」という Misty の特徴を最大限に
活かす環境を目指します。
