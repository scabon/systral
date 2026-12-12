// winbadge-native : addon N-API qui pose le badge numérique natif Windows
// (BadgeUpdateManager) IN-PROCESS. Ne fonctionne que si le process courant a
// une identité de package (app MSIX) ; sinon setBadge renvoie ok:false avec
// 0x80070490. Voir src/main/winbadge.js pour le gating.
const path = require("node:path");

let native = null;
let loadError = null;
for (const p of [
  path.join(__dirname, "build", "Release", "winbadge.node"),
  path.join(__dirname, "build", "Debug", "winbadge.node"),
  path.join(__dirname, "prebuilds", process.platform + "-" + process.arch, "winbadge.node"),
]) {
  try {
    native = require(p);
    break;
  } catch (e) {
    loadError = e;
  }
}
if (!native) {
  throw loadError || new Error("winbadge.node introuvable (node-gyp rebuild nécessaire)");
}
module.exports = native;
