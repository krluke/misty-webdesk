{ pkgs ? import <nixpkgs> { } }:
let
  runtimeLibs = with pkgs; [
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
pkgs.mkShell {
  name = "misty-webdesk-host";
  buildInputs = with pkgs; [
    cargo
    rustc
    pkg-config
    gtk4
    webkitgtk_6_0
    gtk4-layer-shell
    wayland
    libxkbcommon
    fontconfig
    libGL
    libglvnd
    mesa
    libgbm
    libdrm
  ];
  shellHook = ''
    export LD_LIBRARY_PATH="${pkgs.lib.makeLibraryPath runtimeLibs}''${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
    export __EGL_VENDOR_LIBRARY_DIRS="${pkgs.mesa}/share/glvnd/egl_vendor.d''${__EGL_VENDOR_LIBRARY_DIRS:+:$__EGL_VENDOR_LIBRARY_DIRS}"
    export LIBGL_DRIVERS_PATH="${pkgs.mesa}/lib/dri''${LIBGL_DRIVERS_PATH:+:$LIBGL_DRIVERS_PATH}"
  '';
}
