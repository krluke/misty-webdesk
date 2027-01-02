# NixOS module for misty-webdesk sessions.
#
#   imports = [ misty.nixosModules.misty misty-webdesk.nixosModules.default ];
#   programs.mistyWebdesk = {
#     enable = true;
#     templates = [ "webdesk" ];
#   };
#
# Sessions are generated as session-package .desktop entries so Ly/greetd can
# launch the Misty compositor and supervise webdesk-host from the same wrapper.
self:
{ config, lib, pkgs, ... }:

with lib;

let
  cfg = config.programs.mistyWebdesk;
  mistyAvailable = config.programs ? misty;
  system = pkgs.stdenv.hostPlatform.system;

  templateDirValue =
    if cfg.templateDir != null then
      "${cfg.templateDir}"
    else
      "${cfg.package}/share/misty-webdesk/templates";

  coreSettings = if mistyAvailable then config.programs.misty.settings else { };
  mergedSettings = coreSettings // cfg.settings;
  sessionSettings = removeAttrs mergedSettings [ "MISTY_TEMPLATE_DIR" ];

  imeEnabled =
    cfg.autostartIme
    && config.i18n.inputMethod.enable
    && config.i18n.inputMethod.type == "fcitx5";
  imeBin = if imeEnabled then "${config.i18n.inputMethod.package}/bin/fcitx5" else "";

  sessionWaylandDir = "/run/misty-webdesk/wayland-sessions";

  templateManifestPath = name: "${templateDirValue}/${name}/template.json";

  # Generates one .desktop entry from template.json at runtime. The runtime
  # directory is used by Ly so editing template.json displayName/description
  # does not require rebuilding the compositor or session wrapper.
  mkSessionEntryWriter = pkgs.writeShellScript "misty-webdesk-session-entry" ''
    set -eu
    out_dir="$1"
    name="$2"
    launcher="$3"
    manifest="$4"

    display="Misty WebDesk ($name)"
    comment="Misty Compositor WebDesk Session ($name)"
    if [ -r "$manifest" ]; then
      parsed_display="$(${pkgs.jq}/bin/jq -r '.displayName // empty' "$manifest" 2>/dev/null || true)"
      parsed_comment="$(${pkgs.jq}/bin/jq -r '.description // empty' "$manifest" 2>/dev/null || true)"
      if [ -n "$parsed_display" ]; then display="$parsed_display"; fi
      if [ -n "$parsed_comment" ]; then comment="$parsed_comment"; fi
    fi
    display="$(printf '%s' "$display" | tr '\n\r' '  ')"
    comment="$(printf '%s' "$comment" | tr '\n\r' '  ')"
    tmp="$out_dir/.misty-webdesk-$name.desktop.tmp"
    {
      printf '[Desktop Entry]\n'
      printf 'Name=%s\n' "$display"
      printf 'Comment=%s\n' "$comment"
      printf 'Exec=%s\n' "$launcher"
      printf 'Type=Application\n'
      printf 'DesktopNames=misty-webdesk-%s\n' "$name"
    } > "$tmp"
    mv "$tmp" "$out_dir/misty-webdesk-$name.desktop"
  '';

  mkSessionSyncScript = pkgs.writeShellScript "misty-webdesk-sync-sessions" ''
    set -eu
    out_dir=${lib.escapeShellArg sessionWaylandDir}
    default_dir=${lib.escapeShellArg "${config.services.displayManager.sessionData.desktops}/share/wayland-sessions"}
    rm -rf "$out_dir"
    mkdir -p "$out_dir"
    if [ -d "$default_dir" ]; then
      for entry in "$default_dir"/*.desktop; do
        [ -e "$entry" ] || continue
        base="$(basename "$entry")"
        case "$base" in
          misty-webdesk-*.desktop) continue ;;
        esac
        ln -s "$entry" "$out_dir/$base"
      done
    fi
    ${lib.concatMapStringsSep "\n" (name: ''
      ${mkSessionEntryWriter} "$out_dir" ${lib.escapeShellArg name} ${
        lib.escapeShellArg (mkSessionLauncher name)
      } ${lib.escapeShellArg (templateManifestPath name)}
    '') cfg.templates}
  '';

  mkSessionLauncher =
    name:
    pkgs.writeShellScript "misty-webdesk-session-${name}" ''
      set -eu

      export MISTY_TEMPLATE_DIR=${lib.escapeShellArg templateDirValue}
      ${lib.concatMapStringsSep "\n" (
        key: "export ${key}=${lib.escapeShellArg (toString sessionSettings.${key})}"
      ) (builtins.attrNames sessionSettings)}

      SOCKET="${"$"}{MISTY_SOCKET:-wayland-misty-0}"
      PORT="${"$"}{MISTY_BRIDGE_PORT:-3939}"
      RUNTIME_DIR="${"$"}{XDG_RUNTIME_DIR:?XDG_RUNTIME_DIR must be set}"
      TOKEN_FILE="$RUNTIME_DIR/misty-bridge-token"
      COMPOSITOR=${lib.escapeShellArg "${cfg.compositor}/bin/misty-compositor"}
      HOST=${lib.escapeShellArg "${cfg.package}/bin/webdesk-host"}
      IME_BIN=${lib.escapeShellArg imeBin}
      TEMPLATE=${lib.escapeShellArg name}

      "$COMPOSITOR" --template "$TEMPLATE" &
      COMP_PID=$!
      HOST_PID=""
      IME_PID=""

      cleanup() {
        trap - EXIT INT TERM
        if [ -n "${"$"}{HOST_PID:-}" ]; then
          kill "$HOST_PID" 2>/dev/null || true
        fi
        if [ -n "${"$"}{IME_PID:-}" ]; then
          kill "$IME_PID" 2>/dev/null || true
        fi
        kill "$COMP_PID" 2>/dev/null || true
        wait "$COMP_PID" 2>/dev/null || true
      }
      trap cleanup EXIT INT TERM

      # Wait for the bridge token and HTTP endpoint before starting the host.
      ready=0
      i=0
      while kill -0 "$COMP_PID" 2>/dev/null && [ "$i" -lt 150 ]; do
        if [ -r "$TOKEN_FILE" ]; then
          TOKEN="$(cat "$TOKEN_FILE")"
          if ${pkgs.curl}/bin/curl -fsS --max-time 1 \
            -H "X-Misty-Token: $TOKEN" \
            "http://127.0.0.1:$PORT/api/version" >/dev/null 2>&1; then
            ready=1
            break
          fi
        fi
        i=$((i + 1))
        sleep 0.2
      done

      if [ "$ready" -ne 1 ]; then
        echo "misty-webdesk-session: Misty bridge did not become ready" >&2
        exit 1
      fi

      start_ime() {
        if [ -n "$IME_BIN" ] && [ -x "$IME_BIN" ]; then
          # Start the configured fcitx5 daemon after the compositor advertises
          # its input-method globals. -D keeps it attached to this supervisor.
          env WAYLAND_DISPLAY="$SOCKET" "$IME_BIN" -D >/dev/null 2>&1 &
          IME_PID=$!
          echo "misty-webdesk-session: started IME $IME_BIN (pid $IME_PID)" >&2
        fi
      }
      start_host() {
        env WAYLAND_DISPLAY="$SOCKET" "$HOST" &
        HOST_PID=$!
      }

      start_ime
      start_host

      # Supervise webdesk-host and IME while the compositor lives.
      while kill -0 "$COMP_PID" 2>/dev/null; do
        if ! kill -0 "${"$"}{HOST_PID:-0}" 2>/dev/null; then
          wait "$HOST_PID" 2>/dev/null || true
          sleep 1
          if kill -0 "$COMP_PID" 2>/dev/null; then
            echo "misty-webdesk-session: restarting webdesk-host" >&2
            start_host
          fi
        fi
        if [ -n "$IME_BIN" ] && ! kill -0 "${"$"}{IME_PID:-0}" 2>/dev/null; then
          wait "$IME_PID" 2>/dev/null || true
          sleep 1
          if kill -0 "$COMP_PID" 2>/dev/null; then
            echo "misty-webdesk-session: restarting IME" >&2
            start_ime
          fi
        fi
        sleep 1
      done

      wait "$COMP_PID" 2>/dev/null || true
    '';
in
{
  options.programs.mistyWebdesk = {
    enable = mkEnableOption "Misty WebDesk host and session wrappers";

    package = mkOption {
      type = types.package;
      default = self.packages.${system}.misty-webdesk;
      defaultText = literalExpression "misty-webdesk.packages.\${system}.misty-webdesk";
      description = "The misty-webdesk package to use.";
    };

    compositor = mkOption {
      type = types.package;
      default =
        if mistyAvailable then
          config.programs.misty.package
        else
          throw "programs.mistyWebdesk requires the Misty core NixOS module (programs.misty).";
      defaultText = literalExpression "config.programs.misty.package";
      description = "Misty Compositor package providing bin/misty-compositor.";
    };

    templateDir = mkOption {
      type = types.nullOr types.path;
      default = null;
      defaultText = literalExpression "null";
      description = ''
        Directory containing user-provided templates. When null, uses the
        reference templates shipped by the misty-webdesk package
        (`share/misty-webdesk/templates`). It intentionally does not fall back
        to `programs.misty.templateDir`, which may only contain non-webdesk
        templates.
      '';
    };

    templates = mkOption {
      type = types.listOf types.str;
      default = [ "webdesk" ];
      description = ''
        Template names exposed as Ly/greetd sessions. Each session wrapper starts
        `misty-compositor --template <name>` and supervises `webdesk-host`.
      '';
    };

    settings = mkOption {
      type = types.attrsOf types.str;
      default = { };
      example = {
        MISTY_BRIDGE_PORT = "3939";
        MISTY_SCALE = "1.0";
      };
      description = ''
        Environment variables passed to the compositor and host. The final
        environment is `config.programs.misty.settings // this set`, so
        WebDesk-specific overrides win without duplicating Core settings.
      '';
    };

    autostartIme = mkOption {
      type = types.bool;
      default = true;
      description = ''
        When `i18n.inputMethod.enable` is true and its type is `fcitx5`, start
        the configured fcitx5-with-addons daemon in the WebDesk session wrapper
        once the Misty bridge is ready and supervise it. Ignored for other IME
        types.
      '';
    };
  };

  config = mkIf cfg.enable {
    assertions = [
      {
        assertion = mistyAvailable;
        message = "programs.mistyWebdesk requires the Misty core NixOS module (programs.misty).";
      }
    ];

    environment.systemPackages = [ cfg.package ];

    # Ly reads its session list from this directory. Regenerate it from each
    # template.json (displayName / description) and keep all non-Misty sessions.
    systemd.services.misty-webdesk-sessions = {
      description = "Generate Misty WebDesk Wayland session entries";
      wantedBy = [ "display-manager.service" ];
      before = [ "display-manager.service" ];
      serviceConfig = {
        Type = "oneshot";
        ExecStart = mkSessionSyncScript;
        RuntimeDirectory = "misty-webdesk";
        RuntimeDirectoryPreserve = "yes";
      };
    };
    systemd.paths.misty-webdesk-sessions = {
      wantedBy = [ "multi-user.target" ];
      pathConfig = {
        PathChanged =
          [ templateDirValue ]
          ++ map (name: templateManifestPath name) cfg.templates;
        Unit = "misty-webdesk-sessions.service";
      };
    };
    services.displayManager.ly.settings = lib.mkIf config.services.displayManager.ly.enable {
      waylandsessions = sessionWaylandDir;
    };

    services.displayManager.sessionPackages = map (
      name:
      let
        launcher = mkSessionLauncher name;
      in
      (pkgs.runCommand "misty-webdesk-session-${name}" { } ''
        mkdir -p $out/share/wayland-sessions
        cat > $out/share/wayland-sessions/misty-webdesk-${name}.desktop <<EOF
        [Desktop Entry]
        Name=Misty WebDesk (${name})
        Comment=Misty Compositor WebDesk Session (${name})
        Exec=${launcher}
        Type=Application
        DesktopNames=misty-webdesk-${name}
        EOF
      '').overrideAttrs
        (_: {
          passthru.providedSessions = [ "misty-webdesk-${name}" ];
        })
    ) cfg.templates;
  };
}
