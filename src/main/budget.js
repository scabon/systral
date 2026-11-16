// Systral - lecture de la conso réelle du compte Mistral (porté du
// background de Netstral). Dans l'app desktop il n'y a pas de cookies de
// navigateur : le cookie de session (ory_session_*) est collé volontairement
// dans les réglages et envoyé en header Cookie uniquement à *.mistral.ai.
// Pur : fetch injectable, store injecté (createStore), testable en Node.

const { flattenNumeric, flattenStrings, classifyPlan, SUBSCRIPTION_PROCS } = require("../shared/plans.js");

const CREDITS_URL = "https://console.mistral.ai/api/billing/credits";
const BUDGET_URL =
  "https://admin.mistral.ai/api/local-trpc/billing.budget?input=" +
  encodeURIComponent('{"json":null,"meta":{"values":["undefined"],"v":1}}');

const NULL_INPUT = encodeURIComponent(
  '{"json":null,"meta":{"values":["undefined"],"v":1}}'
);
const subscriptionUrl = (proc) =>
  `https://admin.mistral.ai/api/local-trpc/${proc}?input=${NULL_INPUT}`;

// Aperçu JSON tronqué, sans jamais contenir de secret (endpoints billing :
// chiffres et dates uniquement).
function safePreview(data) {
  try {
    return JSON.stringify(data).slice(0, 1200);
  } catch {
    return "";
  }
}

// Ne garde que les cookies de session Ory (ory_session_*). Piège : le
// domaine .mistral.ai pose d'autres cookies dès la première réponse (ex.
// __cf_bm de Cloudflare, même sur une 302 de login) — s'en servir pour
// détecter la connexion ou construire le header ferait croire à une session
// valide (et le BFF renverrait 401).
function pickSessionCookies(cookies) {
  return (cookies ?? []).filter(
    (c) => c && typeof c.name === "string" && /^ory_session/.test(c.name)
  );
}

// Construit un header Cookie à partir d'une liste de cookies Electron
// ({name, value}[]) — ex. ceux lus via ses.cookies.get({url}). Pur.
function cookiesToHeader(cookies) {
  return (cookies ?? [])
    .filter((c) => c && c.name)
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

// fetch GET avec le cookie de session en header. `cookie` est la valeur
// complète du header Cookie (ex. "ory_session_x=abc; autre=def").
// Des headers façon navigateur (UA Chrome, Accept JSON) sont envoyés par
// défaut : le BFF est derrière Cloudflare/Kong et peut traiter différemment
// un client node/undici.
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

// t injecté (depuis main.js, selon la langue des réglages) pour traduire les
// erreurs affichées dans le bandeau ; fallback = clé brute (tests Node).
// Port de netstral 76cd6aa : plus de français en dur côté main.
function makeTn(t) {
  if (typeof t === "function") return t;
  return (key, subs) =>
    subs && Object.keys(subs).length ? `${key} ${JSON.stringify(subs)}` : key;
}

async function fetchJsonWithCookie({ fetchImpl = fetch, url, cookie, t }) {
  const tn = makeTn(t);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  // ne jamais sérialiser autre chose qu'une string dans le header Cookie
  const cookieHeader = typeof cookie === "string" && cookie ? cookie : null;
  let response;
  try {
    response = await fetchImpl(url, {
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "application/json",
        ...(cookieHeader ? { Cookie: cookieHeader } : {}),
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
    return { ok: false, error: tn("err_session_redirect") };
  }
  if (response.status === 401 || response.status === 403) {
    return { ok: false, error: tn("err_session_http", { status: response.status }) };
  }
  if (!response.ok) {
    return { ok: false, error: tn("err_http", { status: response.status }) };
  }
  try {
    return { ok: true, json: await response.json() };
  } catch {
    return { ok: false, error: tn("err_not_json") };
  }
}

// Crédits PAYG de la console.
async function fetchConsoleCredits({ fetchImpl, cookie, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithCookie({ fetchImpl, url: CREDITS_URL, cookie, t });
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
    source: "console-credits",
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

// Budget de l'abonnement. Réponse réelle (cf. projects/mistral-billing-api.md) :
//   { ..., api_budget: {...}, vibe_budget: {...} } — le %/budget du plan Vibe
//   vit dans vibe_budget ; le top-level ne reflète que l'allocation API.
async function fetchAccountBudget({ fetchImpl, cookie, t }) {
  const tn = makeTn(t);
  const res = await fetchJsonWithCookie({ fetchImpl, url: BUDGET_URL, cookie, t });
  if (!res.ok) return res;
  const data = res.json?.result?.data?.json ?? res.json?.result?.data ?? null;
  if (!data || typeof data !== "object") {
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
    source: "admin-budget",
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

// Sonde les procédures local-trpc de la famille subscriptions/info pour
// extraire le palier du compte.
async function fetchSubscriptionPlan({ fetchImpl, cookie, t }) {
  const tn = makeTn(t);
  let lastError = null;
  for (const proc of SUBSCRIPTION_PROCS) {
    const res = await fetchJsonWithCookie({
      fetchImpl,
      url: subscriptionUrl(proc),
      cookie,
      t,
    });
    if (!res.ok) {
      lastError = res.error;
      continue;
    }
    const data =
      res.json?.result?.data?.json ?? res.json?.result?.data ?? res.json ?? null;
    if (!data || typeof data !== "object") {
      lastError = tn("err_bad_format");
      continue;
    }
    const strings = flattenStrings(data);
    const found = classifyPlan(strings);
    const record = {
      fetchedAt: Date.now(),
      source: `admin-trpc:${proc}`,
      plan: found?.plan ?? null,
      planRaw: found?.raw ?? null,
      planPath: found?.path ?? null,
      rawStrings: strings,
      rawPreview: safePreview(data),
    };
    if (found) return { ok: true, subscriptionPlan: record };
    lastError = tn("err_no_plan");
  }
  return { ok: false, error: lastError ?? tn("err_no_response") };
}

// Rafraîchit les trois sources "compte" dans le store et renvoie le résumé.
// `cookie` (string) ou `cookieFor(url)` (fonction, ex. cookie jar par
// sous-domaine) ; sans cookie, tout échoue vite et le badge retombe en local.
async function refreshAccount({ store, fetchImpl = fetch, cookie, cookieFor, t }) {
  const tn = makeTn(t);
  // cookieFor est ASYNC (ex. auth.getCookieHeader lit le jar Electron) :
  // toujours l'await — un Promise passée telle quelle dans le header Cookie
  // sérialiserait en "[object Promise]" et le BFF répondrait 401.
  const forUrl = async (url) =>
    typeof cookieFor === "function" ? await cookieFor(url) : cookie;
  const creditsCookie = await forUrl(CREDITS_URL);
  const budgetCookie = await forUrl(BUDGET_URL);
  const noCookie = () => Promise.resolve({ ok: false, error: tn("err_no_cookie") });
  const [creditsRes, adminRes, planRes] = await Promise.allSettled([
    typeof creditsCookie === "string" && creditsCookie ? fetchConsoleCredits({ fetchImpl, cookie: creditsCookie, t }) : noCookie(),
    typeof budgetCookie === "string" && budgetCookie ? fetchAccountBudget({ fetchImpl, cookie: budgetCookie, t }) : noCookie(),
    typeof budgetCookie === "string" && budgetCookie ? fetchSubscriptionPlan({ fetchImpl, cookie: budgetCookie, t }) : noCookie(),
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
  if (creditsRes.status === "fulfilled") Object.assign(patch, apply("consoleCredits", "consoleCreditsError", creditsRes.value));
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
  CREDITS_URL,
  BUDGET_URL,
  cookiesToHeader,
  pickSessionCookies,
  fetchJsonWithCookie,
  fetchConsoleCredits,
  fetchAccountBudget,
  fetchSubscriptionPlan,
  refreshAccount,
};
