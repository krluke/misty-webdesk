// Reference WebDesk template entry point.
// Layout policy lives in ./lib/layout.js; workspace keybinds live here.
// The Web UI only sends high-level host/template events.

//@misty-import "./lib/layout.js"

const workspaceKeys = [
  { code: 10, index: 1 },
  { code: 11, index: 2 },
  { code: 12, index: 3 },
  { code: 13, index: 4 },
  { code: 14, index: 5 },
  { code: 15, index: 6 },
  { code: 16, index: 7 },
  { code: 17, index: 8 },
  { code: 18, index: 9 },
  { code: 19, index: 0 },
];

// Keep the Core defaults (Super+T/J/K/Q/R/Enter) and add:
//   Super+1..0        switch workspace
//   Super+Shift+1..0  move the active window to that workspace and follow it
const keybinds = [
  { mods: ["logo"], code: 28, action: "spawn:foot" },
  { mods: ["logo"], code: 36, action: "spawn:alacritty" },
  { mods: ["logo"], code: 24, action: "close" },
  { mods: ["logo"], code: 44, action: "focus-next" },
  { mods: ["logo"], code: 45, action: "focus-prev" },
  { mods: ["logo"], code: 27, action: "reload" },
];

for (const key of workspaceKeys) {
  keybinds.push({
    mods: ["logo"],
    code: key.code,
    action: `emit:ws-${key.index}`,
    repeat: false,
  });
  keybinds.push({
    mods: ["logo", "shift"],
    code: key.code,
    action: `emit:move-ws-${key.index}`,
    repeat: false,
  });
}

Misty.setKeybinds(keybinds);

Misty.on("key", (ev) => {
  if (!ev || typeof ev.name !== "string") return;
  const workspaceApi = globalThis.__webdeskWorkspace;
  const switchTo = (index) => {
    if (workspaceApi && typeof workspaceApi.set === "function") {
      workspaceApi.set(index);
    } else {
      Misty.setWorkspace(index);
    }
  };
  const wsMatch = /^ws-(\d)$/.exec(ev.name);
  if (wsMatch) {
    switchTo(Number(wsMatch[1]));
    return;
  }
  const moveMatch = /^move-ws-(\d)$/.exec(ev.name);
  if (moveMatch) {
    const index = Number(moveMatch[1]);
    const active = (Misty.windows() || []).find((win) => win.active);
    if (!active) return;
    Misty.setWindowFlags(active.id, { workspace: index });
    switchTo(index);
  }
});

Misty.log("info", "webdesk template loaded");
