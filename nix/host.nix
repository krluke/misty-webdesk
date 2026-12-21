{ lib, rustPlatform, pkg-config, wrapGAppsHook4, gtk4, webkitgtk_6_0, gtk4-layer-shell }:

rustPlatform.buildRustPackage {
  pname = "webdesk-host";
  version = "0.1.0";

  src = lib.cleanSourceWith {
    src = ../host;
    filter =
      path: type:
      let
        base = builtins.baseNameOf (toString path);
      in
      !(builtins.elem base [ "target" ]);
  };

  cargoLock.lockFile = ../host/Cargo.lock;

  nativeBuildInputs = [
    pkg-config
    wrapGAppsHook4
  ];

  buildInputs = [
    gtk4
    webkitgtk_6_0
    gtk4-layer-shell
  ];

  doCheck = true;

  meta = with lib; {
    description = "Misty WebDesk host process (WebKitGTK + GTK4 layer-shell)";
    license = licenses.mit;
    mainProgram = "webdesk-host";
    platforms = platforms.linux;
  };
}
