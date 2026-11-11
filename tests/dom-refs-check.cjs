// Vérification statique : les ids DOM utilisés par panel.js / chat.js
// existent dans le HTML correspondant, et les <script>/<link> pointent
// vers des fichiers existants. Lancé par run-all.mjs (pas un smoke test).
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
let failures = 0;
const fail = (msg) => {
  failures++;
  console.log("FAIL " + msg);
};

for (const [js, html] of [
  ["src/renderer/panel/panel.js", "src/renderer/panel/panel.html"],
  ["src/renderer/chat/chat.js", "src/renderer/chat/chat.html"],
]) {
  const j = fs.readFileSync(path.join(root, js), "utf8");
  const h = fs.readFileSync(path.join(root, html), "utf8");
  const ids = new Set();
  for (const m of j.matchAll(/\$\("([a-zA-Z0-9-]+)"\)/g)) ids.add(m[1]);
  for (const m of j.matchAll(/getElementById\("([a-zA-Z0-9-]+)"\)/g)) ids.add(m[1]);
  if (js.includes("panel")) {
    for (const v of ["main", "settings", "help", "changelog", "about"]) ids.add(`view-${v}`);
  }
  for (const id of ids) {
    if (!h.includes(`id="${id}"`)) fail(`${js}: id "${id}" absent de ${html}`);
  }
  const dir = path.dirname(path.join(root, html));
  for (const m of h.matchAll(/<script src="([^"]+)"><\/script>/g)) {
    if (!fs.existsSync(path.join(dir, m[1]))) fail(`${html}: script manquant ${m[1]}`);
  }
  for (const m of h.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)) {
    if (!fs.existsSync(path.join(dir, m[1]))) fail(`${html}: css manquant ${m[1]}`);
  }
  // data-i18n référencés dans le JS (buildHelp/buildAbout) -> clés i18n
  const i18n = fs.readFileSync(path.join(root, "src/shared/i18n.js"), "utf8");
  for (const m of j.matchAll(/\bt\("([a-zA-Z0-9_]+)"/g)) {
    if (!i18n.includes(`${m[1]}:`)) fail(`${js}: clé i18n "${m[1]}" absente de i18n.js`);
  }
  // data-i18n du HTML -> clés i18n
  for (const m of h.matchAll(/data-i18n(?:-ph|-title)?="([a-zA-Z0-9_]+)"/g)) {
    if (!i18n.includes(`${m[1]}:`)) fail(`${html}: clé i18n "${m[1]}" absente de i18n.js`);
  }
}

// main.js / tray.js / ipc.js : cohérence des canaux IPC preload <-> ipc.js
const preload = fs.readFileSync(path.join(root, "src/preload.js"), "utf8");
const ipc = fs.readFileSync(path.join(root, "src/main/ipc.js"), "utf8");
const channels = new Set();
for (const m of preload.matchAll(/ipcRenderer\.(?:invoke|on|send)\("([a-z:-]+)"/g)) channels.add(m[1]);
for (const m of ipc.matchAll(/ipcMain\.(?:handle|on)\("([a-z:-]+)"/g)) channels.add(m[1]);
for (const ch of channels) {
  const inPreload = preload.includes(`"${ch}"`);
  const inIpc = ipc.includes(`"${ch}"`);
  // badge:render est envoyé par main (tray) -> écouté par preload ; badge:ready/images envoyés par preload -> écoutés par ipc
  if (!inPreload && !inIpc) fail(`canal IPC "${ch}" orphelin`);
  if (ch.startsWith("badge:") && ch !== "badge:render" && !inIpc) fail(`canal ${ch} non géré côté main`);
  if (ch === "badge:render" && !preload.includes(`on("badge:render"`)) fail("badge:render non écouté côté preload");
}

if (failures) {
  console.log("FAIL");
  process.exit(1);
}
console.log("PASS");
process.exit(0);
