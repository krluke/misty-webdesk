{
  description = "Misty WebDesk - Misty Compositor dedicated Web-driven desktop runtime";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

  outputs = { self, nixpkgs }:
    let
      systems = [ "x86_64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f (import nixpkgs { inherit system; }));
    in
    {
      packages = forAllSystems (pkgs: {
        webdesk-host = pkgs.callPackage ./nix/host.nix { };
        misty-webdesk = pkgs.callPackage ./nix/package.nix {
          webdesk-host = self.packages.${pkgs.stdenv.hostPlatform.system}.webdesk-host;
          templates = ./templates;
        };
        default = self.packages.${pkgs.stdenv.hostPlatform.system}.misty-webdesk;
      });

      devShells = forAllSystems (pkgs:
        let
          hostRuntimeLibs = with pkgs; [
            wayland
            libxkbcommon
            fontconfig
            libGL
            libglvnd
            mesa
            libgbm
            libdrm
            gtk4
            webkitgtk_6_0
            gtk4-layer-shell
          ];
        in
        {
          default = pkgs.mkShell {
            name = "misty-webdesk";
            buildInputs = with pkgs; [
              cargo
              rustc
              pkg-config
              gtk4
              webkitgtk_6_0
              gtk4-layer-shell
              nodejs
              typescript
            ];
            shellHook = ''
              echo "=== misty-webdesk devShell ==="
              echo "  host:   nix develop .#host --command bash -c 'cd host && cargo test'"
              echo "  web:    npm run dev / npm run build / npm test"
            '';
          };
          # Cargo dev/test shell with the runtime libraries and EGL/GL setup
          # matching host/shell.nix (also used by CI).
          host = pkgs.mkShell {
            name = "misty-webdesk-host";
            buildInputs = hostRuntimeLibs ++ (with pkgs; [
              cargo
              rustc
              pkg-config
            ]);
            shellHook = ''
              export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath hostRuntimeLibs}''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
              export __EGL_VENDOR_LIBRARY_DIRS="${pkgs.mesa}/share/glvnd/egl_vendor.d''${__EGL_VENDOR_LIBRARY_DIRS:+:$__EGL_VENDOR_LIBRARY_DIRS}"
              export LIBGL_DRIVERS_PATH="${pkgs.mesa}/lib/dri''${LIBGL_DRIVERS_PATH:+:$LIBGL_DRIVERS_PATH}"
              echo "=== misty-webdesk host devShell ==="
            '';
          };
        });

      nixosModules = {
        mistyWebdesk = import ./nix/module.nix self;
        default = self.nixosModules.mistyWebdesk;
      };

      checks = forAllSystems (pkgs: {
        inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) webdesk-host misty-webdesk;
      });
    };
}
