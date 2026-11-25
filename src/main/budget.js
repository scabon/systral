// Systral - lecture de la conso réelle du compte Mistral via l'API publique.
// Auth : ID token OIDC (code flow + PKCE, voir auth.js/oauth.js) en Bearer,
// PLUS le header tenant `x-external-organization-id` lu via
//   GET https://api.mistral.ai/v1/users/me/workspaces  (Bearer ID token)
// — c'est la chaîne de la CLI Vibe (vibe/setup/auth/_oidc_tenant.py). Sans le
// header tenant, /v1/billing/* répond 401 « Invalid API Key » (testé
// 2026-11-26). L'access token (opaque, aud=client_id) est lui aussi refusé.
// Plus de cookie de session nulle part.
//
//   GET https://api.mistral.ai/v1/billing/budget   (+ tenant) -> { vibe_budget, api_budget }
//   GET https://api.mistral.ai/v1/billing/subscription (+ tenant) -> palier
//   GET https://api.mistral.ai/v1/billing/credits  -> 404 (n'existe pas côté
//   API publique : wallet PAYG lisible uniquement sur la console).
//
// Pur : fetch injectable, store injecté (createStore), testable en Node.

const { flattenNumeric, flattenStrings, classifyPlan } = require("../shared/plans.js");

const API_BUDGET_URL = "https://api.mistral.ai/v1/billing/budget";
const API_SUBSCRIPTION_URL = "https://api.mistral.ai/v1/billing/subscription";
const API_CREDITS_URL = "https://api.mistral.ai/v1/billing/credits";
const TENANT_URL = "https://api.mistral.ai/v1/users/me/workspaces";

// Le tenant est mis en cache 24 h dans le store (évite un appel à chaque
// refresh de 30 min).
const TENANT_TTL_MS = 24 * 3600 * 1000;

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

// fetch GET avec le Bearer en header Authorization (+ headers extra, ex.
// tenant). `token` doit être une string (jamais une Promise — sinon le header
// vaudrait "[object Promise]").
async function fetchJsonWithBearer({ fetchImpl = fetch, url, token, headers = {}, t }) {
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
        ...headers,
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

// Résout le tenant (organisation/workspace) du compte : premier workspace de
// /v1/users/me/workspaces. Renvoie { organizationId, workspaceId } ou null.
async function resolveTenant({ fetchImpl, token, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({ fetchImpl, url: TENANT_URL, token, t });
  if (!res.ok) return res;
  const list = res.json?.workspaces;
  if (!Array.isArray(list) || list.length === 0) {
    return { ok: false, error: tn("err_no_tenant") };
  }
  const ws = list.find((w) => w && typeof w === "object") ?? {};
  const organizationId = typeof ws.organization_id === "string" ? ws.organization_id : null;
  const workspaceId = typeof ws.id === "string" ? ws.id : null;
  if (!organizationId) return { ok: false, error: tn("err_no_tenant") };
  return {
    ok: true,
    tenant: { organizationId, workspaceId, fetchedAt: Date.now() },
  };
}

// Headers tenant à poser sur les appels billing (chaîne CLI Vibe).
function tenantHeaders(tenant) {
  if (!tenant?.organizationId) return {};
  const h = { "x-external-organization-id": tenant.organizationId };
  if (tenant.workspaceId) h["x-external-workspace-id"] = tenant.workspaceId;
  return h;
}

// Crédits PAYG (wallet). Endpoint API 404 tant qu'il n'existe pas : on
// renvoie ok avec consoleCredits=null et `unavailable` (pas d'erreur affichée).
async function fetchConsoleCredits({ fetchImpl, token, headers, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({ fetchImpl, url: API_CREDITS_URL, token, headers, t });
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
async function fetchAccountBudget({ fetchImpl, token, headers, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({ fetchImpl, url: API_BUDGET_URL, token, headers, t });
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

// Palier du compte via GET /v1/billing/subscription (+ tenant).
async function fetchSubscriptionPlan({ fetchImpl, token, headers, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithBearer({
    fetchImpl,
    url: API_SUBSCRIPTION_URL,
    token,
    headers,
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
// `token` = ID token (Bearer) ; le tenant est résolu (ou relu du cache store)
// puis passé en headers. Sans token, tout échoue vite (err_no_token).
async function refreshAccount({ store, fetchImpl = fetch, token, t }) {
  const tn = makeTn(t);
  const hasToken = typeof token === "string" && token ? true : false;
  if (!hasToken) {
    const err = tn("err_no_token");
    await store.set({
      consoleCreditsError: err,
      accountBudgetError: err,
      subscriptionPlanError: err,
    });
    return {
      consoleCredits: null,
      consoleCreditsError: err,
      accountBudget: null,
      accountBudgetError: err,
      subscriptionPlan: null,
      subscriptionPlanError: err,
    };
  }
  // tenant : cache 24 h dans le store
  let tenant = (await store.get("tenant")).tenant ?? null;
  if (!tenant || !tenant.organizationId || Date.now() - (tenant.fetchedAt ?? 0) > TENANT_TTL_MS) {
    const r = await resolveTenant({ fetchImpl, token, t });
    if (r.ok) {
      tenant = r.tenant;
      await store.set({ tenant });
    } else {
      const err = r.error;
      await store.set({
        consoleCreditsError: err,
        accountBudgetError: err,
        subscriptionPlanError: err,
      });
      return {
        consoleCredits: null,
        consoleCreditsError: err,
        accountBudget: null,
        accountBudgetError: err,
        subscriptionPlan: null,
        subscriptionPlanError: err,
      };
    }
  }
  const headers = tenantHeaders(tenant);
  const [creditsRes, adminRes, planRes] = await Promise.allSettled([
    fetchConsoleCredits({ fetchImpl, token, headers, t }),
    fetchAccountBudget({ fetchImpl, token, headers, t }),
    fetchSubscriptionPlan({ fetchImpl, token, headers, t }),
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
  TENANT_URL,
  TENANT_TTL_MS,
  fetchJsonWithBearer,
  resolveTenant,
  tenantHeaders,
  fetchConsoleCredits,
  fetchAccountBudget,
  fetchSubscriptionPlan,
  refreshAccount,
};
