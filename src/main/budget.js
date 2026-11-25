// Systral - lecture de la conso réelle du compte Mistral via l'API publique
// en Bearer OAuth (porté du device flow de monstral). Plus de cookie de
// session : l'access token OIDC (audience https://api.mistral.ai, obtenu par
// device flow — voir auth.js/oauth.js) suffit pour
//   GET https://api.mistral.ai/v1/billing/budget
// qui renvoie directement { vibe_budget: {...}, api_budget: {...} }.
// Le BFF admin.mistral.ai ignore le Bearer ; c'est api.mistral.ai qui répond.
// Pur : fetch injectable, store injecté (createStore), testable en Node.

const { flattenNumeric, flattenStrings, classifyPlan } = require("../shared/plans.js");

const API_BUDGET_URL = "https://api.mistral.ai/v1/billing/budget";
const API_SUBSCRIPTION_URL = "https://api.mistral.ai/v1/billing/subscription";
// N'existe pas (encore ?) côté API publique : 404 = source indisponible,
// traité sans erreur (le wallet PAYG reste lisible sur la console).
const API_CREDITS_URL = "https://api.mistral.ai/v1/billing/credits";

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

// fetch GET avec le Bearer en header Authorization. `token` doit être une
// string (jamais une Promise — sinon le header vaudrait "[object Promise]").
async function fetchJsonWithBearer({ fetchImpl = fetch, url, token, t }) {
  const tn = makeTn(t);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  const authHeader = typeof token === "string" && token ? `Bearer ${token}` : null;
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

// Crédits PAYG (wallet). Endpoint API 404 tant qu'il n'existe pas : on
// renvoie ok avec consoleCredits=null et `unavailable` (pas d'erreur affichée).
async function fetchConsoleCredits({ fetchImpl, token, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({ fetchImpl, url: API_CREDITS_URL, token, t });
  if (res.status === 404) return { ok: true, consoleCredits: null, unavailable: true };
  if (!res.ok) return res;
  const data = res.json;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: tn("err_bad_format_credits") };
  }
  const num = (v) => (typeof v === "number" ? v : null);
  const wallet = num(data.wallet_amount);
  const notes = num(data.credit_notes_amount);
  const ongoing = num(data.ongoing_usage_balance);
  const total =
    wallet != null || notes != null ? (wallet ?? 0) + (notes ?? 0) : null;
  const record = {
    fetchedAt: Date.now(),
    source: "api-credits",
    wallet_amount: wallet,
    credit_notes_amount: notes,
    ongoing_usage_balance: ongoing,
    spent: ongoing, // hypothèse : ongoing = consommé ; debug pour confirmer
    total,
    currency: typeof data.currency === "string" ? data.currency : "EUR",
    usage_percentage:
      total != null && total > 0 && ongoing != null
        ? (ongoing / total) * 100
        : null,
    rawNumeric: flattenNumeric(data),
    rawPreview: safePreview(data),
  };
  return { ok: true, consoleCredits: record };
}

// Budget de l'abonnement. Réponse de GET /v1/billing/budget (JSON plat) :
//   { api_budget: {...}, vibe_budget: {...} } — le %/budget du plan Vibe
//   vit dans vibe_budget ; api_budget est l'allocation API (~25,50 €/mois).
// usage_percentage est un pourcentage (42 = 42 %).
async function fetchAccountBudget({ fetchImpl, token, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({ fetchImpl, url: API_BUDGET_URL, token, t });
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

// Palier du compte via GET /v1/billing/subscription (Bearer OIDC).
async function fetchSubscriptionPlan({ fetchImpl, token, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({
    fetchImpl,
    url: API_SUBSCRIPTION_URL,
    token,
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
  if (!found) return { ok: false, error: tn("err_no_plan") };
  return { ok: true, subscriptionPlan: record };
}

// Rafraîchit les trois sources « compte » dans le store et renvoie le résumé.
// `token` (string Bearer) ; sans token, tout échoue vite et le badge retombe
// en local.
async function refreshAccount({ store, fetchImpl = fetch, token, t }) {
  const tn = makeTn(t);
  const noToken = () => Promise.resolve({ ok: false, error: tn("err_no_token") });
  const hasToken = typeof token === "string" && token ? true : false;
  const [creditsRes, adminRes, planRes] = await Promise.allSettled([
    hasToken ? fetchConsoleCredits({ fetchImpl, token, t }) : noToken(),
    hasToken ? fetchAccountBudget({ fetchImpl, token, t }) : noToken(),
    hasToken ? fetchSubscriptionPlan({ fetchImpl, token, t }) : noToken(),
  ]);
  const out = {};
  const apply = (key, errKey, r) => {
    if (r.ok) {
      out[key] = r[key];
      // la donnée DOIT partir dans le store (sinon getBadgeState ne la voit
      // jamais et le badge ne passe jamais en mode "account")
      return { [key]: r[key], [errKey]: null };
    }
    return { [errKey]: r.error };
  };
  const patch = {};
  if (creditsRes.status === "fulfilled") {
    const r = creditsRes.value;
    // endpoint credits absent (404) : pas une erreur, la source est juste
    // indisponible côté API publique
    if (r.ok && r.unavailable) {
      patch.consoleCredits = null;
      patch.consoleCreditsError = null;
    } else {
      Object.assign(patch, apply("consoleCredits", "consoleCreditsError", r));
    }
  }
  if (adminRes.status === "fulfilled") Object.assign(patch, apply("accountBudget", "accountBudgetError", adminRes.value));
  if (planRes.status === "fulfilled") Object.assign(patch, apply("subscriptionPlan", "subscriptionPlanError", planRes.value));
  await store.set(patch);
  return {
    consoleCredits: out.consoleCredits ?? null,
    consoleCreditsError: patch.consoleCreditsError ?? null,
    accountBudget: out.accountBudget ?? null,
    accountBudgetError: patch.accountBudgetError ?? null,
    subscriptionPlan: out.subscriptionPlan ?? null,
    subscriptionPlanError: patch.subscriptionPlanError ?? null,
  };
}

module.exports = {
  API_BUDGET_URL,
  API_SUBSCRIPTION_URL,
  API_CREDITS_URL,
  fetchJsonWithBearer,
  fetchConsoleCredits,
  fetchAccountBudget,
  fetchSubscriptionPlan,
  refreshAccount,
};
