{ pkgs ? import <nixpkgs> { } }:
pkgs.mkShell {
  name = "misty-webdesk-webkitgtk-spike";
  buildInputs = with pkgs; [
    gcc
    pkg-config
    gtk4
    webkitgtk_6_0
    gtk4-layer-shell
  ];
}
