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
    else if mistyAvailable && config.programs.misty.templateDir != null then
      "${config.programs.misty.templateDir}"
    else
      "${cfg.package}/share/misty-webdesk/templates";

  mkSessionLauncher =
    name:
    pkgs.writeShellScript "misty-webdesk-session-${name}" ''
      set -eu

      export MISTY_TEMPLATE_DIR=${lib.escapeShellArg templateDirValue}
      ${lib.concatMapStringsSep "\n" (
        key: "export ${key}=${lib.escapeShellArg (toString cfg.settings.${key})}"
      ) (builtins.attrNames (removeAttrs cfg.settings [ "MISTY_TEMPLATE_DIR" ]))}

      SOCKET="${"$"}{MISTY_SOCKET:-wayland-misty-0}"
      PORT="${"$"}{MISTY_BRIDGE_PORT:-3939}"
      RUNTIME_DIR="${"$"}{XDG_RUNTIME_DIR:?XDG_RUNTIME_DIR must be set}"
      TOKEN_FILE="$RUNTIME_DIR/misty-bridge-token"
      COMPOSITOR=${lib.escapeShellArg "${cfg.compositor}/bin/misty-compositor"}
      HOST=${lib.escapeShellArg "${cfg.package}/bin/webdesk-host"}
      TEMPLATE=${lib.escapeShellArg name}

      "$COMPOSITOR" --template "$TEMPLATE" &
      COMP_PID=$!
      HOST_PID=""

      cleanup() {
        trap - EXIT INT TERM
        if [ -n "${"$"}{HOST_PID:-}" ]; then
          kill "$HOST_PID" 2>/dev/null || true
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

      start_host() {
        env WAYLAND_DISPLAY="$SOCKET" "$HOST" &
        HOST_PID=$!
      }
      start_host

      # Supervise webdesk-host while the compositor lives.
      while kill -0 "$COMP_PID" 2>/dev/null; do
        if ! kill -0 "${"$"}{HOST_PID:-0}" 2>/dev/null; then
          wait "$HOST_PID" 2>/dev/null || true
          sleep 1
          if kill -0 "$COMP_PID" 2>/dev/null; then
            echo "misty-webdesk-session: restarting webdesk-host" >&2
            start_host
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
      default =
        if mistyAvailable && config.programs.misty.templateDir != null then
          config.programs.misty.templateDir
        else
          null;
      defaultText = literalExpression "config.programs.misty.templateDir";
      description = ''
        Directory containing user-provided templates. Falls back to the
        reference templates shipped by the misty-webdesk package.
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
      description = "Environment variables passed to the compositor and host.";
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
