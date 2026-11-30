// Smoke test de la lecture de conso compte (budget.js) avec fetch mocké :
// header Bearer avec la clé API (browser sign-in), parsing de
// /v1/billing/budget (vibe_budget prioritaire, JSON plat), plan via
// /v1/billing/subscription, 401 géré, refreshAccount écrit les bonnes clés
// (et erreurs) dans le store. La partie crédits PAYG a été retirée.
// Usage : node tests/budget-smoke.mjs
import pkg from "../src/main/budget.js";

const {
  fetchAccountBudget,
  fetchSubscriptionPlan,
  refreshAccount,
  API_BUDGET_URL,
  API_SUBSCRIPTION_URL,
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

const API_KEY = "sk-test-key";

// t factice : rend "clé cle=valeur,..." pour pouvoir checker les clés err_*
const tFake = (key, subs) =>
  subs && Object.keys(subs).length
    ? `${key} ${Object.entries(subs).map(([k, v]) => `${k}=${v}`).join(",")}`
    : key;

// --- /v1/billing/budget : JSON plat, vibe_budget prioritaire, Bearer clé ---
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
  const r = await fetchAccountBudget({ fetchImpl, apiKey: API_KEY });
  check("budget url", calls[0].url === API_BUDGET_URL);
  check(
    "Bearer = clé API (pas de header tenant)",
    calls[0].opts.headers.Authorization === `Bearer ${API_KEY}` &&
      calls[0].opts.headers["x-external-organization-id"] === undefined
  );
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
    apiKey: API_KEY,
    t: tFake,
  });
  check(
    "401 -> err_token_http avec status",
    !r401.ok && r401.error.includes("err_token_http") && r401.error.includes("401"),
    r401.error
  );
  const rRedir = await fetchAccountBudget({
    fetchImpl: async () => ({ ok: true, status: 200, redirected: true, url: "https://auth.mistral.ai/login" }),
    apiKey: API_KEY,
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
      json: async () => ({ plan_name: "INDIVIDUAL", payg_enabled: false, enterprise: false }),
    };
  };
  const r = await fetchSubscriptionPlan({ fetchImpl, apiKey: API_KEY });
  check("plan détecté (INDIVIDUAL)", r.ok && r.subscriptionPlan.plan === "individual" && r.subscriptionPlan.source === "api-subscription", JSON.stringify(r.subscriptionPlan?.plan));
}

// --- refreshAccount : sans clé puis avec clé, persistance store ---
{
  const dir = mkdtempSync(join(tmpdir(), "systral-test-"));
  const store = createStore(join(dir, "store.json"));
  // sans clé : tout échoue vite, erreurs (clés i18n) écrites, pas de crash
  const summary = await refreshAccount({ store, apiKey: null, t: tFake });
  check("sans clé -> err_no_token", summary.accountBudgetError === "err_no_token" && summary.accountBudget === null && summary.subscriptionPlanError === "err_no_token");
  const st = await store.get(["accountBudgetError", "subscriptionPlanError"]);
  check("erreurs persistées dans le store", st.accountBudgetError === "err_no_token" && st.subscriptionPlanError === "err_no_token");

  const seenAuth = [];
  const fetchImpl = async (url, opts) => {
    seenAuth.push(opts?.headers?.Authorization);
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
      return { ok: true, status: 200, redirected: false, url, json: async () => ({ plan_name: "INDIVIDUAL" }) };
    }
    return { ok: false, status: 404, redirected: false, url, json: async () => ({}) };
  };
  const s2 = await refreshAccount({ store, fetchImpl, apiKey: API_KEY, t: tFake });
  check(
    "refresh avec clé -> budget ok, plan ok",
    s2.accountBudget?.vibe?.usage_percentage === 42 &&
      s2.accountBudgetError === null &&
      s2.subscriptionPlan?.plan === "individual",
    JSON.stringify({ b: s2.accountBudget?.vibe?.usage_percentage, p: s2.subscriptionPlan?.plan })
  );
  check(
    "Bearer clé API sur les deux appels (jamais de Promise dans le header)",
    seenAuth.length === 2 &&
      seenAuth.every((h) => h === `Bearer ${API_KEY}`) &&
      !seenAuth.some((h) => h.includes("Promise")),
    JSON.stringify(seenAuth)
  );
  const persisted = await store.get(["accountBudget", "accountBudgetError", "subscriptionPlan"]);
  check(
    "données persistées dans le store",
    persisted.accountBudget?.vibe?.usage_percentage === 42 &&
      persisted.accountBudgetError === null &&
      persisted.subscriptionPlan?.plan === "individual"
  );

  // 2e refresh : budget mis à jour
  const fetchImpl2 = async (url) => {
    if (url === API_BUDGET_URL) {
      return { ok: true, status: 200, redirected: false, url, json: async () => ({ vibe_budget: { usage_percentage: 50, initial_budget: 255 } }) };
    }
    return { ok: false, status: 404, redirected: false, url, json: async () => ({}) };
  };
  const s3 = await refreshAccount({ store, fetchImpl: fetchImpl2, apiKey: API_KEY, t: tFake });
  check("2e refresh -> budget rafraîchi", s3.accountBudget?.vibe?.usage_percentage === 50);

  rmSync(dir, { recursive: true, force: true });
}

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
