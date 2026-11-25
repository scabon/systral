// Smoke test de la lecture de conso compte (budget.js) avec fetch mocké :
// header Bearer + headers tenant (x-external-organization-id), résolution du
// tenant via /v1/users/me/workspaces (cache 24 h dans le store), parsing de
// /v1/billing/budget (vibe_budget prioritaire, JSON plat), plan via
// /v1/billing/subscription, crédits 404 traité comme source indisponible,
// 401 géré, refreshAccount écrit les bonnes clés (et erreurs) dans le store.
// Usage : node tests/budget-smoke.mjs
import pkg from "../src/main/budget.js";

const {
  fetchConsoleCredits,
  fetchAccountBudget,
  fetchSubscriptionPlan,
  resolveTenant,
  tenantHeaders,
  refreshAccount,
  API_BUDGET_URL,
  API_SUBSCRIPTION_URL,
  API_CREDITS_URL,
  TENANT_URL,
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

const TOKEN = "id-token-test";
const TENANT = { organizationId: "org-1", workspaceId: "ws-1", fetchedAt: Date.now() };
const TENANT_HEADERS = tenantHeaders(TENANT);

// t factice : rend "clé cle=valeur,..." pour pouvoir checker les clés err_*
const tFake = (key, subs) =>
  subs && Object.keys(subs).length
    ? `${key} ${Object.entries(subs).map(([k, v]) => `${k}=${v}`).join(",")}`
    : key;

// --- resolveTenant ---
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
        workspaces: [{ id: "ws-1", name: "Default Workspace", organization_id: "org-1" }],
      }),
    };
  };
  const r = await resolveTenant({ fetchImpl, token: TOKEN, t: tFake });
  check("tenant url", calls[0].url === TENANT_URL);
  check("Bearer header", calls[0].opts.headers.Authorization === `Bearer ${TOKEN}`);
  check(
    "tenant résolu",
    r.ok && r.tenant.organizationId === "org-1" && r.tenant.workspaceId === "ws-1"
  );
  check(
    "tenantHeaders",
    TENANT_HEADERS["x-external-organization-id"] === "org-1" &&
      TENANT_HEADERS["x-external-workspace-id"] === "ws-1" &&
      Object.keys(tenantHeaders(null)).length === 0
  );
  const rEmpty = await resolveTenant({
    fetchImpl: async (url) => ({ ok: true, status: 200, redirected: false, url, json: async () => ({ workspaces: [] }) }),
    token: TOKEN,
    t: tFake,
  });
  check("pas de workspace -> err_no_tenant", !rEmpty.ok && rEmpty.error === "err_no_tenant");
}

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
  const r = await fetchConsoleCredits({ fetchImpl, token: TOKEN, headers: TENANT_HEADERS });
  check("credits url", calls[0].url === API_CREDITS_URL);
  check(
    "Bearer + tenant headers transmis",
    calls[0].opts.headers.Authorization === `Bearer ${TOKEN}` &&
      calls[0].opts.headers["x-external-organization-id"] === "org-1"
  );
  check(
    "credits parsés",
    r.ok && r.consoleCredits.total === 15 && r.consoleCredits.spent === 6 && Math.abs(r.consoleCredits.usage_percentage - 40) < 1e-9,
    JSON.stringify(r.consoleCredits)
  );

  const r404 = await fetchConsoleCredits({
    fetchImpl: async (url) => ({ ok: false, status: 404, redirected: false, url, json: async () => ({}) }),
    token: TOKEN,
    headers: TENANT_HEADERS,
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
  const r = await fetchAccountBudget({ fetchImpl, token: TOKEN, headers: TENANT_HEADERS });
  check("budget url", calls[0].url === API_BUDGET_URL);
  check(
    "Bearer + tenant headers",
    calls[0].opts.headers.Authorization === `Bearer ${TOKEN}` &&
      calls[0].opts.headers["x-external-organization-id"] === "org-1"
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
    token: TOKEN,
    headers: TENANT_HEADERS,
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
  const r = await fetchSubscriptionPlan({ fetchImpl, token: TOKEN, headers: TENANT_HEADERS });
  check("plan détecté", r.ok && r.subscriptionPlan.plan === "pro" && r.subscriptionPlan.source === "api-subscription", JSON.stringify(r.subscriptionPlan?.plan));
}

// --- refreshAccount : tenant résolu puis mis en cache, store, sans token ---
{
  const dir = mkdtempSync(join(tmpdir(), "systral-test-"));
  const store = createStore(join(dir, "store.json"));
  // sans token : tout échoue vite, erreurs (clés i18n) écrites, pas de crash
  const summary = await refreshAccount({ store, token: null, t: tFake });
  check("sans token -> err_no_token", summary.consoleCreditsError === "err_no_token" && summary.accountBudget === null);
  const st = await store.get(["consoleCreditsError", "accountBudgetError"]);
  check("erreurs persistées dans le store", st.consoleCreditsError === "err_no_token" && st.accountBudgetError === "err_no_token");

  const seenAuth = [];
  const seenTenant = [];
  const fetchImpl = async (url, opts) => {
    seenAuth.push(opts?.headers?.Authorization);
    seenTenant.push(opts?.headers?.["x-external-organization-id"]);
    if (url === TENANT_URL) {
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () => ({ workspaces: [{ id: "ws-1", organization_id: "org-1" }] }),
      };
    }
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
    "refresh avec token -> tenant résolu, budget ok, crédits 404 silencieux, plan ok",
    s2.accountBudget?.vibe?.usage_percentage === 42 &&
      s2.accountBudgetError === null &&
      s2.consoleCredits === null &&
      s2.consoleCreditsError === null &&
      s2.subscriptionPlan?.plan === "pro",
    JSON.stringify({ b: s2.accountBudget?.vibe?.usage_percentage, c: s2.consoleCreditsError, p: s2.subscriptionPlan?.plan })
  );
  check(
    "Bearer ID token + tenant header sur tous les appels (sauf le 1er tenant)",
    seenAuth.length === 4 &&
      seenAuth.every((h) => h === `Bearer ${TOKEN}`) &&
      seenTenant[0] === undefined && // appel tenant sans header
      seenTenant.slice(1).every((h) => h === "org-1") &&
      !seenAuth.some((h) => h.includes("Promise")),
    JSON.stringify({ seenAuth, seenTenant })
  );
  const persisted = await store.get(["accountBudget", "accountBudgetError", "consoleCredits", "subscriptionPlan", "tenant"]);
  check(
    "données + tenant persistés dans le store",
    persisted.accountBudget?.vibe?.usage_percentage === 42 &&
      persisted.accountBudgetError === null &&
      persisted.consoleCredits === null &&
      persisted.subscriptionPlan?.plan === "pro" &&
      persisted.tenant?.organizationId === "org-1",
    JSON.stringify(persisted.tenant?.organizationId)
  );

  // 2e refresh dans la foulée : tenant relu du cache (pas d'appel TENANT_URL)
  let tenantCalls = 0;
  const fetchImpl2 = async (url, opts) => {
    if (url === TENANT_URL) tenantCalls++;
    if (url === API_BUDGET_URL) {
      return { ok: true, status: 200, redirected: false, url, json: async () => ({ vibe_budget: { usage_percentage: 50, initial_budget: 255 } }) };
    }
    return { ok: false, status: 404, redirected: false, url, json: async () => ({}) };
  };
  const s3 = await refreshAccount({ store, fetchImpl: fetchImpl2, token: TOKEN, t: tFake });
  check("tenant en cache 24 h (pas de nouvel appel) + budget rafraîchi", tenantCalls === 0 && s3.accountBudget?.vibe?.usage_percentage === 50);

  rmSync(dir, { recursive: true, force: true });
}

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
