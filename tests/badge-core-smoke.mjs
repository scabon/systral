// Smoke test du cœur du badge : priorités des sources (vibe > api > PAYG >
// local > rien), couleurs selon les seuils, cumul mensuel du compteur,
// décisions de notification (seuil + reset de période).
// Usage : node tests/badge-core-smoke.mjs
import pkg from "../src/shared/badge-core.js";
const { computeBadgeState, pickBudgetRecord, badgeColor, recordUsageInto, checkAlert, checkReset, monthKey, BUDGET_TTL_MS } = pkg;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

const NOW = Date.parse("2026-11-11T12:00:00Z");
const settings = { monthlyBudgetTokens: 1000, warnPct: 70, dangerPct: 90, alertPct: 90 };

// --- priorités ---
const vibeBudget = {
  fetchedAt: NOW,
  source: "admin-budget",
  vibe: { usage_percentage: 21.23, initial_budget: 255, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
  api: { usage_percentage: 0.0027, initial_budget: 25.5, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
};
const payg = {
  fetchedAt: NOW,
  source: "console-credits",
  total: 10,
  spent: 4,
  usage_percentage: 40,
  currency: "EUR",
};

let st = computeBadgeState({
  settings,
  accountBudget: vibeBudget,
  consoleCredits: payg,
  usage: {},
  now: NOW,
});
check("priorité vibe_budget", st.mode === "account" && st.labelKey === "badge_plan_vibe" && st.pct === 21 && st.total === 255 && st.spent === 54.14, JSON.stringify(st));

st = computeBadgeState({
  settings,
  accountBudget: { ...vibeBudget, vibe: null },
  consoleCredits: payg,
  usage: {},
  now: NOW,
});
check("repli api_budget", st.labelKey === "badge_allocation" && st.pct === 0 && st.total === 25.5);

st = computeBadgeState({ settings, consoleCredits: payg, accountBudget: null, usage: {}, now: NOW });
check("repli crédits PAYG", st.labelKey === "badge_payg" && st.pct === 40);

// record périmé (> TTL) -> ignoré, retombe sur PAYG périmé aussi -> local
st = computeBadgeState({
  settings,
  accountBudget: { ...vibeBudget, fetchedAt: NOW - BUDGET_TTL_MS - 1 },
  consoleCredits: { ...payg, fetchedAt: NOW - BUDGET_TTL_MS - 1 },
  usage: { [monthKey(new Date(NOW))]: { total_tokens: 500 } },
  now: NOW,
});
check("records périmés -> comptage local", st.mode === "local" && st.pct === 50, JSON.stringify(st));

st = computeBadgeState({ settings: { ...settings, monthlyBudgetTokens: null }, usage: {}, now: NOW });
check("sans budget -> mode none", st.mode === "none" && st.pct === null && st.spentTokens === 0);

// --- couleurs ---
check("couleur verte", badgeColor(10, settings) === "#1a7f37");
check("couleur orange", badgeColor(70, settings) === "#f9a825");
check("couleur rouge", badgeColor(90, settings) === "#b3261e");
check("pct capé à 100", computeBadgeState({ settings, consoleCredits: { ...payg, usage_percentage: 140 }, now: NOW }).pct === 100);

// --- cumul mensuel ---
let all = {};
all = recordUsageInto(all, { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12 }, new Date(NOW));
all = recordUsageInto(all, { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 }, new Date(NOW));
const mk = monthKey(new Date(NOW));
check(
  "cumul usage mois",
  all[mk].prompt_tokens === 10 && all[mk].completion_tokens === 6 && all[mk].total_tokens === 16,
  JSON.stringify(all[mk])
);
check("recordUsageInto sans usage = no-op", recordUsageInto(all, null, new Date(NOW)) === all);

// --- notifications ---
const alertState0 = { alertedPct: null };
let r = checkAlert({ pct: 95 }, settings, alertState0, NOW);
check("alerte au-dessus du seuil", r.notify === true && r.alertState.alertedPct === 95);
r = checkAlert({ pct: 95 }, settings, r.alertState, NOW);
check("pas de double alerte", r.notify === false);
r = checkAlert({ pct: 50 }, settings, r.alertState, NOW);
check("reset alerte sous le seuil", r.notify === false && r.alertState.alertedPct === null);
r = checkAlert({ pct: 95 }, { ...settings, alertsEnabled: false }, null, NOW);
check("alertes désactivées", r.notify === false);

let rr = checkReset({ pct: 1, resetAt: "2026-12-01T00:00:00Z" }, settings, null, NOW);
check("premier démarrage : pas de notif reset", rr.notify === false && rr.resetNotif.period === "2026-12-01T00:00:00Z");
rr = checkReset({ pct: 1, resetAt: "2026-12-01T00:00:00Z" }, settings, rr.resetNotif, NOW);
check("même période : pas de notif", rr.notify === false);
rr = checkReset({ pct: 1, resetAt: "2027-01-01T00:00:00Z" }, settings, rr.resetNotif, NOW);
check("nouvelle période : notif", rr.notify === true && rr.resetNotif.period === "2027-01-01T00:00:00Z");

// pickBudgetRecord direct
check(
  "pickBudgetRecord vibe prioritaire",
  pickBudgetRecord(payg, vibeBudget, NOW)?.labelKey === "badge_plan_vibe"
);

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
