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

      devShells = forAllSystems (pkgs: {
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
            echo "  host:   nix-shell host/shell.nix --run 'cargo test'"
            echo "  web:    npm run dev / npm run build / npm test"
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
