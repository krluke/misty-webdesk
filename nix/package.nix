{ lib, stdenvNoCC, webdesk-host, templates }:

stdenvNoCC.mkDerivation {
  pname = "misty-webdesk";
  version = "0.1.2";

  dontUnpack = true;
  dontBuild = true;

  installPhase = ''
    runHook preInstall
    mkdir -p $out/bin $out/share/misty-webdesk/templates
    ln -s ${webdesk-host}/bin/webdesk-host $out/bin/webdesk-host
    cp -r ${templates}/webdesk $out/share/misty-webdesk/templates/webdesk
    runHook postInstall
  '';

  meta = with lib; {
    description = "Misty Compositor dedicated Web-driven desktop environment runtime and reference template";
    license = licenses.mit;
    mainProgram = "webdesk-host";
    platforms = platforms.linux;
  };
}
