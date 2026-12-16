// Smoke test de la barre de progression taskbar (src/shared/badge-core.js :
// monthElapsedFraction / monthProjectionPct / taskbarProgressFor, et
// src/main/taskbar.js : applyTaskbarProgress avec fenêtre mock).
// Usage : node tests/taskbar-progress-smoke.mjs
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const badgeCore = require("../src/shared/badge-core.js");
const { applyTaskbarProgress } = require("../src/main/taskbar.js");

const { periodProgress, projectionPct, projectionDetails, taskbarProgressFor, DEFAULT_SETTINGS } = badgeCore;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};
const approx = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

// Projection sur la PÉRIODE DE FACTURATION (fin = resetAt), même calcul que
// la fenêtre — plus le mois calendaire local (v1.3.2).
const RESET = "2027-01-01T00:00:00Z";
const DEC12 = Date.UTC(2026, 11, 12, 12); // 19,5 j restants -> 20 -> 11 j écoulés sur 31

// --- periodProgress ---
const pp = periodProgress(RESET, DEC12);
check("reset 1er jan, 12 déc midi -> 11 j écoulés sur 31", pp.periodDays === 31 && pp.daysElapsed === 11 && pp.daysLeft === 20, JSON.stringify(pp));
const pp14 = periodProgress("2027-01-14T00:00:00Z", Date.UTC(2026, 11, 20, 12));
check("reset le 14 : période 14 déc -> 14 jan, 6 j écoulés le 20", pp14.periodDays === 31 && pp14.daysElapsed === 6, JSON.stringify(pp14));
check("sans resetAt -> mois calendaire UTC", periodProgress(null, DEC12).daysElapsed === 11);
check("resetAt passé -> mois calendaire UTC", periodProgress("2026-12-01T00:00:00Z", DEC12).daysElapsed === 11);
check("février 2026 (28 j) : 14 j écoulés le 15 midi", periodProgress("2026-03-01T00:00:00Z", Date.UTC(2026, 1, 15, 12)).fraction === 0.5);

// --- projectionPct / projectionDetails ---
check("projection 11 % à 11/31 -> 31 %", approx(projectionPct(11, RESET, DEC12), 31));
check("projection pct null -> null", projectionPct(null, RESET, DEC12) === null);
check("projection trop tôt (1 j écoulé) -> null", projectionPct(5, RESET, Date.UTC(2026, 11, 1, 12)) === null);
const det = projectionDetails(11, RESET, DEC12);
check("projectionDetails : rythme 1 %/j, fin 31 %, 100 % dans 89 j", approx(det.rate, 1) && approx(det.endPct, 31) && approx(det.daysTo100, 89) && det.tooEarly === false, JSON.stringify(det));
check("projectionDetails tooEarly le 1er jour", projectionDetails(5, RESET, Date.UTC(2026, 11, 1, 12)).tooEarly === true);

// --- taskbarProgressFor ---
const m = taskbarProgressFor("month", 11, RESET, DEC12);
check("month -> value 11/31, mode normal", approx(m.value, 11 / 31) && m.mode === "normal", JSON.stringify(m));
const p = taskbarProgressFor("projection", 11, RESET, DEC12);
check("projection 11 % -> value 0.31, normal, rawPct 31", approx(p.value, 0.31) && p.mode === "normal" && p.rawPct === 31, JSON.stringify(p));
const over = taskbarProgressFor("projection", 50, RESET, DEC12); // 50*31/11 ≈ 141 %
check("projection > 100 % -> value 1, mode error", over.value === 1 && over.mode === "error" && over.rawPct > 100, JSON.stringify(over));
check("projection sans pct -> value -1", taskbarProgressFor("projection", null, RESET, DEC12).value === -1);
check("projection trop tôt -> value -1 (pas de barre rouge le 1er jour)", taskbarProgressFor("projection", 5, RESET, Date.UTC(2026, 11, 1, 12)).value === -1);
check("none -> value -1", taskbarProgressFor("none", 11, RESET, DEC12).value === -1);
check("inconnu -> value -1", taskbarProgressFor("xxx", 11, RESET, DEC12).value === -1);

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
