// Smoke test de la lecture de conso compte (budget.js) avec fetch mocké :
// header Bearer envoyé tel quel, parsing de /v1/billing/budget (vibe_budget
// prioritaire, JSON plat), plan via /v1/billing/subscription, crédits 404
// traité comme source indisponible (pas d'erreur), 401 géré, refreshAccount
// écrit les bonnes clés (et erreurs) dans le store.
// Usage : node tests/budget-smoke.mjs
import pkg from "../src/main/budget.js";

const {
  fetchConsoleCredits,
  fetchAccountBudget,
  fetchSubscriptionPlan,
  refreshAccount,
  API_BUDGET_URL,
  API_SUBSCRIPTION_URL,
  API_CREDITS_URL,
} = pkg;

import { createStore } from "../src/main/store.js";

import { mkdtempSync, rmSync } from "node:fs";

import { tmpdir } from "node:os";

import { join } from "node:path";

const results = [];

const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

const TOKEN = "test-access-token";

// t factice : rend "clé cle=valeur,..." pour pouvoir checker les clés err_*
const tFake = (key, subs) =>
  subs && Object.keys(subs).length
    ? `${key} ${Object.entries(subs).map(([k, v]) => `${k}=${v}`).join(",")}`
    : key;

// --- crédits PAYG : 200 avec wallet, puis 404 = indisponible sans erreur ---
{
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () => ({ wallet_amount: 10, credit_notes_amount: 5, ongoing_usage_balance: 6, currency: "EUR" }),
    };
  };
  const r = await fetchConsoleCredits({ fetchImpl, token: TOKEN });
  check("credits url", calls[0].url === API_CREDITS_URL);
  check("Bearer transmis en header", calls[0].opts.headers.Authorization === `Bearer ${TOKEN}`);
  check(
    "credits parsés",
    r.ok && r.consoleCredits.total === 15 && r.consoleCredits.spent === 6 && Math.abs(r.consoleCredits.usage_percentage - 40) < 1e-9,
    JSON.stringify(r.consoleCredits)
  );

  const r404 = await fetchConsoleCredits({
    fetchImpl: async (url) => ({ ok: false, status: 404, redirected: false, url, json: async () => ({}) }),
    token: TOKEN,
  });
  check("credits 404 -> indisponible sans erreur", r404.ok && r404.consoleCredits === null && r404.unavailable === true);
}

// --- /v1/billing/budget : JSON plat, vibe_budget prioritaire ---
{
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () => ({
        usage_percentage: 0.0027,
        initial_budget: 25.5,
        api_budget: { usage_percentage: 0.0027, initial_budget: 25.5, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
        vibe_budget: { usage_percentage: 21.23, initial_budget: 255, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
      }),
    };
  };
  const r = await fetchAccountBudget({ fetchImpl, token: TOKEN });
  check("budget url", calls[0].url === API_BUDGET_URL);
  check("Bearer header", calls[0].opts.headers.Authorization === `Bearer ${TOKEN}`);
  check(
    "vibe_budget extrait (pas le top-level)",
    r.ok && r.accountBudget.vibe.usage_percentage === 21.23 && r.accountBudget.vibe.initial_budget === 255 && r.accountBudget.api.initial_budget === 25.5,
    JSON.stringify(r.accountBudget)
  );
}

// --- 401 / redirect login ---
{
  const r401 = await fetchAccountBudget({
    fetchImpl: async () => ({ ok: false, status: 401, redirected: false, url: API_BUDGET_URL }),
    token: TOKEN,
    t: tFake,
  });
  check(
    "401 -> err_token_http avec status",
    !r401.ok && r401.error.includes("err_token_http") && r401.error.includes("401"),
    r401.error
  );
  const rRedir = await fetchConsoleCredits({
    fetchImpl: async () => ({ ok: true, status: 200, redirected: true, url: "https://auth.mistral.ai/login" }),
    token: TOKEN,
    t: tFake,
  });
  check("redirect auth -> err_token_redirect", !rRedir.ok && rRedir.error.includes("err_token_redirect"), rRedir.error);
}

// --- plan via /v1/billing/subscription ---
{
  const fetchImpl = async (url) => {
    check("plan url", url === API_SUBSCRIPTION_URL);
    return {
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () => ({ subscription: { plan: "pro" }, status: "active" }),
    };
  };
  const r = await fetchSubscriptionPlan({ fetchImpl, token: TOKEN });
  check("plan détecté", r.ok && r.subscriptionPlan.plan === "pro" && r.subscriptionPlan.source === "api-subscription", JSON.stringify(r.subscriptionPlan?.plan));
}

// --- refreshAccount : store + sans token ---
{
  const dir = mkdtempSync(join(tmpdir(), "systral-test-"));
  const store = createStore(join(dir, "store.json"));
  // sans token : tout échoue vite, erreurs (clés i18n) écrites, pas de crash
  const summary = await refreshAccount({ store, token: null, t: tFake });
  check("sans token -> err_no_token", summary.consoleCreditsError === "err_no_token" && summary.accountBudget === null);
  const st = await store.get(["consoleCreditsError", "accountBudgetError"]);
  check("erreurs persistées dans le store", st.consoleCreditsError === "err_no_token" && st.accountBudgetError === "err_no_token");

  const fetchImpl = async (url) => {
    if (url === API_BUDGET_URL) {
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () => ({ vibe_budget: { usage_percentage: 42, initial_budget: 255, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" } }),
      };
    }
    if (url === API_SUBSCRIPTION_URL) {
      return { ok: true, status: 200, redirected: false, url, json: async () => ({ plan: "pro" }) };
    }
    // credits : 404 (endpoint inexistant côté API publique)
    return { ok: false, status: 404, redirected: false, url, json: async () => ({}) };
  };
  const s2 = await refreshAccount({ store, fetchImpl, token: TOKEN, t: tFake });
  check(
    "refresh avec token -> budget ok, crédits 404 silencieux, plan ok",
    s2.accountBudget?.vibe?.usage_percentage === 42 &&
      s2.accountBudgetError === null &&
      s2.consoleCredits === null &&
      s2.consoleCreditsError === null &&
      s2.subscriptionPlan?.plan === "pro",
    JSON.stringify({ b: s2.accountBudget?.vibe?.usage_percentage, c: s2.consoleCreditsError, p: s2.subscriptionPlan?.plan })
  );
  // régression : les DONNÉES doivent être écrites dans le store (pas seulement
  // renvoyées dans le résumé) — sinon le badge ne passe jamais en mode account
  const persisted = await store.get(["accountBudget", "accountBudgetError", "consoleCredits", "subscriptionPlan"]);
  check(
    "données persistées dans le store",
    persisted.accountBudget?.vibe?.usage_percentage === 42 &&
      persisted.accountBudgetError === null &&
      persisted.consoleCredits === null &&
      persisted.subscriptionPlan?.plan === "pro",
    JSON.stringify(persisted.accountBudget?.vibe?.usage_percentage)
  );

  // régression : token passé tel quel dans le header (jamais "[object Promise]")
  const seenAuth = [];
  const fetchImpl2 = async (url, opts) => {
    seenAuth.push(opts?.headers?.Authorization);
    if (url === API_BUDGET_URL) {
      return { ok: true, status: 200, redirected: false, url, json: async () => ({ vibe_budget: { usage_percentage: 10, initial_budget: 255 } }) };
    }
    return { ok: false, status: 404, redirected: false, url, json: async () => ({}) };
  };
  const s3 = await refreshAccount({ store, fetchImpl: fetchImpl2, token: TOKEN, t: tFake });
  check(
    "Authorization = Bearer <string> sur tous les appels",
    seenAuth.length === 3 &&
      seenAuth.every((h) => h === `Bearer ${TOKEN}`) &&
      !seenAuth.some((h) => h.includes("Promise")),
    JSON.stringify(seenAuth)
  );
  check("refresh -> budget ok", s3.accountBudget?.vibe?.usage_percentage === 10);

  rmSync(dir, { recursive: true, force: true });
}

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
