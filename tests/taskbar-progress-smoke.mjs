// Smoke test de la barre de progression taskbar (src/shared/badge-core.js :
// monthElapsedFraction / monthProjectionPct / taskbarProgressFor, et
// src/main/taskbar.js : applyTaskbarProgress avec fenêtre mock).
// Usage : node tests/taskbar-progress-smoke.mjs
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const badgeCore = require("../src/shared/badge-core.js");
const { applyTaskbarProgress } = require("../src/main/taskbar.js");

const { monthElapsedFraction, monthProjectionPct, taskbarProgressFor, DEFAULT_SETTINGS } = badgeCore;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

// --- monthElapsedFraction ---
// 2026-12-12 : décembre = 31 jours -> 12/31
check(
  "fraction 2026-12-12 = 12/31",
  Math.abs(monthElapsedFraction(new Date(2026, 11, 12)) - 12 / 31) < 1e-12,
  String(monthElapsedFraction(new Date(2026, 11, 12)))
);
check("dernier jour du mois -> 1", monthElapsedFraction(new Date(2026, 11, 31)) === 1);
check("février 2026 (28 j) le 14 -> 0.5", monthElapsedFraction(new Date(2026, 1, 14)) === 0.5);
check("février 2028 (29 j, bissextile) le 29 -> 1", monthElapsedFraction(new Date(2028, 1, 29)) === 1);

// --- monthProjectionPct ---
// 11 % consommé le 12/12 -> 11 / (12/31) = 28.4 % projeté
check(
  "projection 11 % au 12/12 ≈ 28.42",
  Math.abs(monthProjectionPct(11, new Date(2026, 11, 12)) - (11 * 31) / 12) < 1e-9,
  String(monthProjectionPct(11, new Date(2026, 11, 12)))
);
check("projection dernier jour = pct", monthProjectionPct(42, new Date(2026, 11, 31)) === 42);
check("projection pct null -> null", monthProjectionPct(null, new Date(2026, 11, 12)) === null);

// --- taskbarProgressFor ---
// mode "month" : valeur = fraction du mois, toujours normal
const m = taskbarProgressFor("month", 11, new Date(2026, 11, 12));
check("month -> value 12/31, normal", Math.abs(m.value - 12 / 31) < 1e-12 && m.mode === "normal");

// mode "projection" sous 100 % : barre normale, value = proj/100
const p = taskbarProgressFor("projection", 11, new Date(2026, 11, 12));
check(
  "projection 11 % au 12/12 -> value ≈ 0.284, normal",
  Math.abs(p.value - (11 * 31) / 12 / 100) < 1e-9 && p.mode === "normal",
  JSON.stringify(p)
);

// mode "projection" au-delà de 100 % : cappée à 1 (100 %) + mode "error" (rouge)
const over = taskbarProgressFor("projection", 50, new Date(2026, 11, 12)); // 50*31/12 ≈ 129 %
check("projection >100 % -> value 1, mode error", over.value === 1 && over.mode === "error", JSON.stringify(over));

// pct inconnu en projection -> masquée
check("projection sans pct -> value -1", taskbarProgressFor("projection", null, new Date(2026, 11, 12)).value === -1);

// "none" ou valeur inconnue -> masquée
check("none -> value -1", taskbarProgressFor("none", 11, new Date(2026, 11, 12)).value === -1);
check("inconnu -> value -1", taskbarProgressFor("xxx", 11, new Date(2026, 11, 12)).value === -1);

// default du réglage
check("DEFAULT_SETTINGS.taskbarProgress = projection", DEFAULT_SETTINGS.taskbarProgress === "projection");

// --- applyTaskbarProgress (fenêtre mock) ---
const mkWin = () => {
  const calls = [];
  return {
    calls,
    destroyed: false,
    isDestroyed() {
      return this.destroyed;
    },
    setProgressBar(value, options) {
      calls.push({ value, options });
    },
  };
};

const w = mkWin();
let r = applyTaskbarProgress(w, { value: 0.5, mode: "normal" }, "win32");
check("win32 value 0.5 -> setProgressBar(0.5, normal)", r.ok && w.calls.length === 1 && w.calls[0].value === 0.5 && w.calls[0].options.mode === "normal");

r = applyTaskbarProgress(w, { value: 1, mode: "error" }, "win32");
check("error -> mode error transmis", r.ok && w.calls[1].options.mode === "error");

r = applyTaskbarProgress(w, { value: -1 }, "win32");
check("value -1 -> setProgressBar(-1) (masque)", r.ok && r.hidden === true && w.calls[2].value === -1);

r = applyTaskbarProgress(w, { value: 0.5 }, "linux");
check("linux -> skipped, aucun appel", r.skipped === true && w.calls.length === 3);

r = applyTaskbarProgress(null, { value: 0.5 }, "win32");
check("fenêtre null -> skipped", r.skipped === true);

const wDead = mkWin();
wDead.destroyed = true;
r = applyTaskbarProgress(wDead, { value: 0.5 }, "win32");
check("fenêtre détruite -> skipped", r.skipped === true && wDead.calls.length === 0);

const wThrow = { isDestroyed: () => false, setProgressBar() { throw new Error("boom"); } };
r = applyTaskbarProgress(wThrow, { value: 0.5 }, "win32");
check("setProgressBar qui throw -> ok:false", r.ok === false && r.error === "boom");

const failed = results.filter((x) => !x).length;
console.log(`\n${failed === 0 ? "TASKBAR PROGRESS SMOKE PASS" : "TASKBAR PROGRESS SMOKE FAIL (" + failed + ")"}`);
process.exit(failed ? 1 : 0);
