// Smoke test : settings:save (src/main/ipc.js) n'accepte du renderer que les
// réglages connus, avec le type / la valeur attendus.
// Usage : node tests/settings-sanitize-smoke.mjs
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Module = require("node:module");
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") return { ipcMain: { handle() {} }, shell: {} };
  return origLoad.call(this, request, ...rest);
};
const { sanitizeSettingsPatch } = require("../src/main/ipc.js");
Module._load = origLoad;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

check("clé inconnue ignorée", eq(sanitizeSettingsPatch({ evil: 1, __proto__x: 2 }), {}));
check("choix valides", eq(sanitizeSettingsPatch({ theme: "dark", lang: "en", taskbarProgress: "month" }), { theme: "dark", lang: "en", taskbarProgress: "month" }));
check("choix invalide ignoré", eq(sanitizeSettingsPatch({ theme: "neon", lang: "de" }), {}));
check("% borné et arrondi", eq(sanitizeSettingsPatch({ alertPct: 250, warnPct: 0, dangerPct: "89.6" }), { alertPct: 100, warnPct: 1, dangerPct: 90 }));
check("% non numérique ignoré", eq(sanitizeSettingsPatch({ alertPct: "abc" }), {}));
check("booléens : type strict", eq(sanitizeSettingsPatch({ autostart: true, taskbarBadge: "yes" }), { autostart: true }));
check("patch non-objet -> {}", eq(sanitizeSettingsPatch(null), {}) && eq(sanitizeSettingsPatch("x"), {}));

const ok = results.every(Boolean);
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
