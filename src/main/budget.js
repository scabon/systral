// Systral - lecture de la conso réelle du compte Mistral via l'API publique,
// avec la **clé API** obtenue par browser sign-in (voir auth.js/signin.js) :
// Bearer « sk-… », AUCUN header tenant (testé 2026-11-25 : la clé suffit,
// /v1/billing/budget répond 200 avec vibe_budget). Plus de cookie de session
// nulle part. Les crédits PAYG ne sont pas exposés par l'API publique
// (/v1/billing/credits → 404) : partie retirée.
//
//   GET https://api.mistral.ai/v1/billing/budget    -> { vibe_budget, api_budget }
//   GET https://api.mistral.ai/v1/billing/subscription -> palier (plan_name…)
//
// Pur : fetch injectable, store injecté (createStore), testable en Node.

const { flattenNumeric, flattenStrings, classifyPlan } = require("../shared/plans.js");

const API_BUDGET_URL = "https://api.mistral.ai/v1/billing/budget";

const API_SUBSCRIPTION_URL = "https://api.mistral.ai/v1/billing/subscription";

// Aperçu JSON tronqué, sans jamais contenir de secret (endpoints billing :
// chiffres et dates uniquement).
function safePreview(data) {
  try {
    return JSON.stringify(data).slice(0, 1200);
  } catch {
    return "";
  }
}

// Des headers façon navigateur (UA Chrome, Accept JSON) : api.mistral.ai est
// derrière Cloudflare et peut traiter différemment un client node/undici.
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

// t injecté (depuis main.js, selon la langue des réglages) pour traduire les
// erreurs affichées dans le bandeau ; fallback = clé brute (tests Node).
function makeTn(t) {
  if (typeof t === "function") return t;
  return (key, subs) =>
    subs && Object.keys(subs).length ? `${key} ${JSON.stringify(subs)}` : key;
}

// fetch GET avec la clé API en Bearer. `apiKey` doit être une string (jamais
// une Promise — sinon le header vaudrait "[object Promise]").
async function fetchJsonWithBearer({ fetchImpl = fetch, url, apiKey, t }) {
  const tn = makeTn(t);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  const authHeader = typeof apiKey === "string" && apiKey ? `Bearer ${apiKey}` : null;
  let response;
  try {
    response = await fetchImpl(url, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json",
        ...(authHeader ? { Authorization: authHeader } : {}),
      },
      signal: ctrl.signal,
      redirect: "follow",
    });
  } catch (err) {
    return { ok: false, error: tn("err_network", { msg: err.message }) };
  } finally {
    clearTimeout(timer);
  }
  if (response.redirected && response.url.includes("auth.mistral.ai")) {
    return { ok: false, error: tn("err_token_redirect") };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, error: tn("err_token_http", { status: response.status }) };
  }
  if (!response.ok) {
    return { ok: false, status: response.status, error: tn("err_http", { status: response.status }) };
  }
  try {
    return { ok: true, json: await response.json() };
  } catch {
    return { ok: false, error: tn("err_not_json") };
  }
}

// Budget de l'abonnement. Réponse de GET /v1/billing/budget (JSON plat) :
//   { api_budget: {...}, vibe_budget: {...} } — le %/budget du plan Vibe
//   vit dans vibe_budget ; api_budget est l'allocation API (~25,50 €/mois).
// usage_percentage est un pourcentage (42 = 42 %).
async function fetchAccountBudget({ fetchImpl, apiKey, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({ fetchImpl, url: API_BUDGET_URL, apiKey, t });
  if (!res.ok) return res;
  const data = res.json ?? null;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: tn("err_bad_format") };
  }
  const pick = (o) =>
    o && typeof o === "object" && typeof o.usage_percentage === "number"
      ? {
          usage_percentage: o.usage_percentage,
          initial_budget: o.initial_budget ?? null,
          currency: o.currency ?? "EUR",
          reset_at: o.reset_at ?? null,
        }
      : null;
  const record = {
    fetchedAt: Date.now(),
    source: "api-budget",
    vibe: pick(data.vibe_budget),
    api: pick(data.api_budget) ?? pick(data),
    rawNumeric: flattenNumeric(data),
    rawPreview: safePreview(data),
  };
  if (!record.vibe && !record.api) {
    return { ok: false, error: tn("err_no_budget") };
  }
  return { ok: true, accountBudget: record };
}

// Palier du compte via GET /v1/billing/subscription.
async function fetchSubscriptionPlan({ fetchImpl, apiKey, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({
    fetchImpl,
    url: API_SUBSCRIPTION_URL,
    apiKey,
    t,
  });
  if (!res.ok) return res;
  const data = res.json ?? null;
  if (!data || typeof data !== "object") {
    return { ok: false, error: tn("err_bad_format") };
  }
  const strings = flattenStrings(data);
  const found = classifyPlan(strings);
  const record = {
    fetchedAt: Date.now(),
    source: "api-subscription",
    plan: found?.plan ?? null,
    planRaw: found?.raw ?? null,
    planPath: found?.path ?? null,
    rawStrings: strings,
    rawPreview: safePreview(data),
  };
  if (!found) return { ok: false, error: tn("err_no_plan"), debug: safePreview(data) };
  return { ok: true, subscriptionPlan: record };
}

// Rafraîchit les sources « compte » dans le store et renvoie le résumé.
// `apiKey` = clé API (Bearer) obtenue par browser sign-in. Sans clé, tout
// échoue vite (err_no_token).
async function refreshAccount({ store, fetchImpl = fetch, apiKey, t }) {
  const tn = makeTn(t);
  const failAll = async (err) => {
    await store.set({ accountBudgetError: err, subscriptionPlanError: err });
    return {
      accountBudget: null,
      accountBudgetError: err,
      subscriptionPlan: null,
      subscriptionPlanError: err,
    };
  };
  if (typeof apiKey !== "string" || !apiKey) return failAll(tn("err_no_token"));
  const [budgetRes, planRes] = await Promise.allSettled([
    fetchAccountBudget({ fetchImpl, apiKey, t }),
    fetchSubscriptionPlan({ fetchImpl, apiKey, t }),
  ]);
  const out = {};
  const apply = (key, errKey, r) => {
    if (r.ok) {
      out[key] = r[key];
      // la donnée DOIT partir dans le store (sinon getBadgeState ne la voit
      // jamais et le badge ne passe jamais en mode "account")
      return { [key]: r[key], [errKey]: null, [key + "Debug"]: null };
    }
    return { [errKey]: r.error, ...(r.debug ? { [key + "Debug"]: r.debug } : {}) };
  };
  const patch = {};
  if (budgetRes.status === "fulfilled") Object.assign(patch, apply("accountBudget", "accountBudgetError", budgetRes.value));
  if (planRes.status === "fulfilled") Object.assign(patch, apply("subscriptionPlan", "subscriptionPlanError", planRes.value));
  await store.set(patch);
  return {
    accountBudget: out.accountBudget ?? null,
    accountBudgetError: patch.accountBudgetError ?? null,
    subscriptionPlan: out.subscriptionPlan ?? null,
    subscriptionPlanError: patch.subscriptionPlanError ?? null,
  };
}

module.exports = {
  API_BUDGET_URL,
  API_SUBSCRIPTION_URL,
  fetchJsonWithBearer,
  fetchAccountBudget,
  fetchSubscriptionPlan,
  refreshAccount,
};
