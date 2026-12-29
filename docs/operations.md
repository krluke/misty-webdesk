# WebDesk 日常運用ガイド

Misty + WebDesk を日常で使うための運用メモです。WebDesk は通知・トレイ・設定 GUI・
端末・ブラウザ等を同梱しない方針なので、外部クライアントとの組み合わせ方と、
状態のバックアップ・更新・トラブルシュートをここにまとめます。

---

## 1. 起動と確認

通常は NixOS の `programs.mistyWebdesk` で supervise されたセッションを使います。

```sh
# 起動中のセッションを読み取り専用で確認（token は表示しない）
./scripts/device-verify-webdesk.sh

# 明示的に環境を渡す場合
XDG_RUNTIME_DIR=/run/user/1000 \
WAYLAND_DISPLAY=wayland-misty-0 \
MISTY_BRIDGE_PORT=3939 \
./scripts/device-verify-webdesk.sh
```

よく使う確認:

```sh
TOKEN="$(cat "$XDG_RUNTIME_DIR/misty-bridge-token")"
api() { curl -fsS -H "X-Misty-Token: $TOKEN" "http://127.0.0.1:${MISTY_BRIDGE_PORT:-3939}$1"; }

api /api/version | jq .
api /api/outputs | jq .
api /api/layers | jq .
api /api/template/state | jq .
api /api/windows | jq .
api /api/errors | jq .
```

- WebDesk の UI が消えた: `pgrep -af webdesk-host` と `/api/layers` を確認
- host だけ落ちた: session wrapper が再起動する。手動起動時はホストを再実行
- WebKit だけ落ちた: 該当 surface のみ再読み込みされる
- Misty 自体は生存しており、window 管理と keybind は継続する

---

## 2. 日々の操作

### パネル / Overview

- Overview ボタン、または設定したキーで overlay を開閉
- `Esc` で閉じる（フォーカスは直前の window に戻る）
- workspace は panel のボタン、Overview の tile、`Super+1..0`
- Overview 内の window 行を **workspace tile へドラッグ＆ドロップ** すると
  その workspace へ移動できる
- `/` または `k` で Overview の検索へフォーカス
- 数字キー `0..9` で Overview から workspace 切替

### レイアウト

- パネルの layout pill をクリックで `columns -> grid -> master` を循環
- `+` / `-` または Overview のスライダーで gap を変更
- レイアウトは **workspace ごとに保存** される
  - 新しい workspace は従来のデフォルト設定を使う
  - 同じ workspace に戻ると、その workspace の mode / gap が復元される
- UI から変更できない設定は Template state / `template.command` / `config.js` で行う

### ウィンドウ

- タイル内のドラッグ・リサイズ: `inputPolicy`（初期値は Ctrl+Alt+左 / Ctrl+Alt+右）
- Overview から:
  - Focus / Close
  - Float / Tile
  - Pin（常に前面）
  - Minimize
  - workspace 移動セレクタ
  - ドラッグ＆ドロップで workspace 移動

### 品質とモーション

- `quality` は `full` / `balanced` / `minimal`
  - `balanced`: blur と常時アニメーションを抑制
  - `minimal`: blur・animation・transition を停止
- OS 側の reduced motion（`prefers-reduced-motion` / `MISTY_REDUCE_MOTION`）は
  Web UI と `snapshot.motion.reducedMotion` に反映される
- 常時アニメーションの背景はバッテリー/CPU に影響するため、通常は native
  background を使う

```sh
# Template command で quality を変更する例
# （WebDesk UI から送る場合は w.template.command("ui.quality.set", "balanced")）
curl -fsS -X POST -H "X-Misty-Token: $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"name":"ui.quality.set","payload":"balanced"}' \
  "http://127.0.0.1:${MISTY_BRIDGE_PORT:-3939}/api/template/event"
```

---

## 3. 外部クライアントとの組み合わせ

WebDesk は標準プロトコルの受け口を提供し、外部クライアントを同梱しません。
以下はユーザーが各自導入する例です。

### 通知

- `mako` / `dunst` などの layer-shell 通知デーモンをそのまま起動
- WebDesk の overlay と衝突しないレイヤー/位置を選ぶ
- WebDesk は通知 UI を持たない（設計哲学）

```sh
mako &
# または dunst
```

### クリップボード

- `wl-clipboard` を導入し、端末/ブラウザ側で通常通り使う
- Web ページの JavaScript からクリップボードへ直接アクセスする権限は
  意図的に無効化されている
- 端末から:

```sh
wl-copy < file
wl-paste
```

### スクリーンショット

- `grim` / `slurp` などの標準クライアントを使う

```sh
grim "$HOME/Pictures/shot-$(date +%s).png"
grim -g "$(slurp)" "$HOME/Pictures/region.png"
```

### 画面ロック / アイドル

- `swaylock` / `swayidle` など。`MISTY_SESSION_LOCK_CLIENTS` にロッククライアント
  を allowlist する
- WebDesk の panel はロック中も compositor のロック画面より下に描画される

### IME

- `fcitx5` + `mozc` などの標準構成
- WebDesk は `text-input-v3` / `input-method-v2` の受け渡しと WebView の IME を担当
- 検証手順は `docs/device-verification.md` の 3.4 を参照

### 端末・ブラウザ・ランチャー

- `foot` / `kitty` / `alacritty` など通常の xdg-shell クライアントを起動
- ブラウザも通常の xdg-shell クライアントとして動く
- WebDesk の Overview 検索は `.desktop` アプリ一覧を `/api/apps` 経由で表示
- 外部ランチャー（wofi / fuzzel）と併用してもよい

### 壁紙・背景

- 通常は WebDesk の native background（`webdesk.json` の `nativeBackground`）を
  デバイスごとのテーマとして使う
- 静止画像や動画/GIF を使いたい場合は background surface を
  `"engine": "webkit"` に切り替えるか、外部の `swaybg` 等を併用する
- native 背景のパレットは manifest で workspace 番号ごとに指定できる

---

## 4. 状態の保存場所とバックアップ

WebDesk / Misty の状態は以下にあります。

| 内容 | 場所 |
|---|---|
| Template の永続状態（layout, inputPolicy, windowRules, quality など） | `$XDG_STATE_HOME/misty/<template>.json`（通常 `~/.local/state/misty/webdesk.json`） |
| WebKit profile データ | `$XDG_STATE_HOME/misty-webdesk/webkit-data` |
| WebKit キャッシュ | `$XDG_CACHE_HOME/misty-webdesk/webkit-cache` |
| 設定・自作 Template | `~/.config/misty/templates/<name>/` など |
| NixOS 設定 | `/etc/nixos` または lab flake ディレクトリ |

バックアップ例:

```sh
tar -C "$HOME" -czf "misty-webdesk-backup-$(date +%Y%m%d).tar.gz" \
  .local/state/misty \
  .config/misty/templates \
  2>/dev/null || true
```

- WebKit のキャッシュはバックアップ不要（再生成される）
- `~/.local/state/misty/<template>.json` があればレイアウト等の設定は復元可能
- 復元後は一度ログアウト/ログインするか、対象 host/session を再起動する

### Template を更新するとき

1. 現在の Template と状態をバックアップする
2. 新しい Template をテスト用ディレクトリに配置し、まず検証する

```sh
webdesk-host --check-manifest /path/to/new/template/ui/webdesk/webdesk.json
misty-compositor --template mydesk # テスト用に別名で起動
```

3. 問題なければ本番の Template ディレクトリへ反映
4. セッションを再ログイン（または NixOS なら `nixos-rebuild switch` + 再ログイン）
5. `./scripts/device-verify-webdesk.sh` で読み取り専用チェック
6. 問題があればバックアップから Template と state を戻す

参照実装を fork した場合、`template.json` の `name` を変えると別 Template として
共存できます。NixOS の `programs.mistyWebdesk.templates` に追加すればログイン
画面に並びます。

---

## 5. トラブルシューティング

### パネルや背景が出ない

1. `pgrep -af 'misty-compositor|webdesk-host'`
2. `/api/layers` に `webdesk-panel` / `webdesk-background` があるか
3. host のログ（journal または端末）に manifest / WebKit のエラーがないか
4. `webdesk-host --check-manifest ...` で manifest を検証
5. `/api/errors` を確認

### オーバーレイが開かない / フォーカスが戻らない

- `webdesk.json` の overlay に `visible: false`、`keyboard: "exclusive"` があるか
- `surface.show` / `surface.hide` に `host.surface` capability が必要
- `hiddenCacheMs` 中は window が unmapped でも WebView が残る
  - `host.diagnostics` の `surfaces[].hidden` で確認可能
- TTL 経過で自然に破棄される。即時破棄したい場合は `hiddenCacheMs: 0`

### ワークスペース切替でウィンドウが消えない / サイズが崩れる

- Core が `Misty.workspace()` と `state-changed.workspace` を提供しているか
  （`docs/js-api.md` / `docs/bridge-api.md`）
- Template が `Misty.workspace()` を優先して配置計算しているか
- `/api/state.workspace` と `/api/windows` の各 window の `workspace` を確認

### レイアウトが workspace ごとに戻らない

- 参照 Template の `template.state.workspaceLayouts` を確認
- `layout.set` / `layout.cycle` は現在の workspace に保存される
- custom Template の場合は `config.js` の `publish()` に `workspaceLayouts` が
  含まれているか確認

### Web UI の表示が古い / 更新されない

- `state.reset` が来ているか（host の `WEBDESK_DEBUG=1` で確認）
- `/api/template/state` の `revision` が増えているか
- SDK の `ready` 前にイベント購読していないか
- `onState` は `state.reset` のみ、`stats.reset` / `providers.reset` は
  `onStats` / `onProviders` で受ける

### WebKit プロセスが増え続ける / メモリが高い

- overlay を閉じた直後は `hiddenCacheMs` の間だけ保持される
- `host.diagnostics()` で `views` と `webProcessTerminations` を確認
- background を `"engine": "webkit"` にしている場合、native に切り替えると
  WebKitWebProcess を 1 つ減らせる
- `quality` を `balanced` / `minimal` にする

### 入力・IME がおかしい

- `fcitx5` / `mozc` が動いているか、環境変数
  `GTK_IM_MODULE=fcitx` `QT_IM_MODULE=fcitx` `XMODIFIERS=@im=fcitx` がセッションに
  渡っているか
- `docs/device-verification.md` の IME 手順を参照
- overlay を閉じた後にフォーカスが通常ウィンドウへ戻るか確認

---

## 6. 定期メンテナンス

- Template 更新後は `scripts/check.sh`、`scripts/e2e-host.sh`（開発機）、
  `scripts/device-verify-webdesk.sh`（実機）を実行
- 性能変化を見たいときは `scripts/perf-host.sh` を実行し、
  `docs/performance.md` のベースラインと比較
- WebKit キャッシュが肥大化した場合は
  `$XDG_CACHE_HOME/misty-webdesk/webkit-cache` を削除して再ログイン
- Template state のバックアップは定期的に取得
