// Smoke test de la lecture de conso compte (budget.js) avec fetch mocké :
// header Cookie envoyé tel quel, parsing des crédits PAYG, priorité
// vibe_budget/api_budget de billing.budget, 401 et redirect login gérés,
// refreshAccount écrit les bonnes clés (et erreurs) dans le store.
// Usage : node tests/budget-smoke.mjs
import pkg from "../src/main/budget.js";
const {
  fetchConsoleCredits,
  fetchAccountBudget,
  fetchSubscriptionPlan,
  refreshAccount,
  cookiesToHeader,
  pickSessionCookies,
  CREDITS_URL,
  BUDGET_URL,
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

const COOKIE = "ory_session_abc=xyz; other=1";

// t factice : rend "clé cle=valeur,..." pour pouvoir checker les clés err_*
const tFake = (key, subs) =>
  subs && Object.keys(subs).length
    ? `${key} ${Object.entries(subs).map(([k, v]) => `${k}=${v}`).join(",")}`
    : key;

// --- cookiesToHeader (connexion intégrée : cookies lus dans le jar Electron) ---
check(
  "cookiesToHeader",
  cookiesToHeader([
    { name: "ory_session_abc", value: "xyz" },
    { name: "csrf", value: "t=o" },
    { name: "", value: "ignore" },
    null,
  ]) === "ory_session_abc=xyz; csrf=t=o"
);
check("cookiesToHeader vide", cookiesToHeader([]) === "" && cookiesToHeader(null) === "");

// piège __cf_bm : posé sur .mistral.ai dès la 1re réponse, même sans session
check(
  "pickSessionCookies ignore __cf_bm et ne garde que ory_session_*",
  pickSessionCookies([
    { name: "__cf_bm", value: "abc" },
    { name: "ory_session_mistral", value: "xyz" },
    { name: "csrf", value: "1" },
  ]).length === 1 &&
    pickSessionCookies([{ name: "__cf_bm", value: "abc" }]).length === 0 &&
    pickSessionCookies(null).length === 0
);

// --- crédits PAYG ---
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
  const r = await fetchConsoleCredits({ fetchImpl, cookie: COOKIE });
  check("credits url", calls[0].url === CREDITS_URL);
  check("cookie transmis en header", calls[0].opts.headers.Cookie === COOKIE);
  check(
    "credits parsés",
    r.ok && r.consoleCredits.total === 15 && r.consoleCredits.spent === 6 && Math.abs(r.consoleCredits.usage_percentage - 40) < 1e-9,
    JSON.stringify(r.consoleCredits)
  );
}

// --- billing.budget : vibe + api ---
{
  const fetchImpl = async (url) => {
    check("budget url", url === BUDGET_URL);
    return {
      ok: true,
      status: 200,
      redirected: false,
      url,
      json: async () => ({
        result: {
          data: {
            json: {
              usage_percentage: 0.0027,
              initial_budget: 25.5,
              api_budget: { usage_percentage: 0.0027, initial_budget: 25.5, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
              vibe_budget: { usage_percentage: 21.23, initial_budget: 255, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
            },
          },
        },
      }),
    };
  };
  const r = await fetchAccountBudget({ fetchImpl, cookie: COOKIE });
  check(
    "vibe_budget extrait (pas le top-level)",
    r.ok && r.accountBudget.vibe.usage_percentage === 21.23 && r.accountBudget.vibe.initial_budget === 255 && r.accountBudget.api.initial_budget === 25.5,
    JSON.stringify(r.accountBudget)
  );
}

// --- 401 / redirect login ---
{
  const r401 = await fetchAccountBudget({
    fetchImpl: async () => ({ ok: false, status: 401, redirected: false, url: BUDGET_URL }),
    cookie: COOKIE,
    t: tFake,
  });
  check(
    "401 -> err_session_http avec status",
    !r401.ok && r401.error.includes("err_session_http") && r401.error.includes("401"),
    r401.error
  );
  const rRedir = await fetchConsoleCredits({
    fetchImpl: async () => ({ ok: true, status: 200, redirected: true, url: "https://auth.mistral.ai/login" }),
    cookie: COOKIE,
    t: tFake,
  });
  check("redirect auth -> err_session_redirect", !rRedir.ok && rRedir.error.includes("err_session_redirect"), rRedir.error);
}

// --- plan via trpc ---
{
  const fetchImpl = async (url) => {
    if (url.includes("billing.subscriptions.current")) {
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () => ({ result: { data: { json: { subscription: { plan: "pro" } } } } }),
      };
    }
    return { ok: false, status: 404, redirected: false, url, json: async () => ({}) };
  };
  const r = await fetchSubscriptionPlan({ fetchImpl, cookie: COOKIE });
  check("plan trpc détecté", r.ok && r.subscriptionPlan.plan === "pro" && r.subscriptionPlan.source === "admin-trpc:billing.subscriptions.current", JSON.stringify(r.subscriptionPlan?.plan));
}

// --- refreshAccount : store + sans cookie ---
{
  const dir = mkdtempSync(join(tmpdir(), "systral-test-"));
  const store = createStore(join(dir, "store.json"));
  // sans cookie : tout échoue vite, erreurs (clés i18n) écrites, pas de crash
  const summary = await refreshAccount({ store, cookie: null, t: tFake });
  check("sans cookie -> err_no_cookie", summary.consoleCreditsError === "err_no_cookie" && summary.accountBudget === null);
  const st = await store.get(["consoleCreditsError", "accountBudgetError"]);
  check("erreurs persistées dans le store", st.consoleCreditsError === "err_no_cookie" && st.accountBudgetError === "err_no_cookie");

  const fetchImpl = async (url) => {
    if (url === CREDITS_URL) {
      return { ok: true, status: 200, redirected: false, url, json: async () => ({ wallet_amount: 10, credit_notes_amount: 0, ongoing_usage_balance: 2, currency: "EUR" }) };
    }
    return { ok: false, status: 404, redirected: false, url, json: async () => ({}) };
  };
  const s2 = await refreshAccount({ store, fetchImpl, cookie: COOKIE });
  check("refresh avec cookie -> credits ok", s2.consoleCredits?.total === 10 && s2.consoleCreditsError === null);
  // régression : les DONNÉES doivent être écrites dans le store (pas seulement
  // renvoyées dans le résumé) — sinon le badge ne passe jamais en mode account
  const persisted = await store.get(["consoleCredits", "consoleCreditsError"]);
  check(
    "données persistées dans le store",
    persisted.consoleCredits?.total === 10 && persisted.consoleCreditsError === null,
    JSON.stringify(persisted.consoleCredits?.total)
  );

  // régression : cookieFor ASYNC (auth.getCookieHeader lit le jar Electron et
  // renvoie une Promise) — il faut l'await, sinon le header Cookie vaut
  // "[object Promise]" et le BFF répond 401.
  const seenCookies = [];
  const fetchImpl2 = async (url, opts) => {
    seenCookies.push(opts?.headers?.Cookie);
    if (url === CREDITS_URL) {
      return { ok: true, status: 200, redirected: false, url, json: async () => ({ wallet_amount: 10, credit_notes_amount: 0, ongoing_usage_balance: 2, currency: "EUR" }) };
    }
    return { ok: false, status: 404, redirected: false, url, json: async () => ({}) };
  };
  const asyncCookieFor = async (url) =>
    url.includes("console.mistral.ai") ? "ory_session_x=abc; csrf_token_y=1" : "ory_session_x=abc";
  const s3 = await refreshAccount({ store, fetchImpl: fetchImpl2, cookieFor: asyncCookieFor });
  check(
    "cookieFor async awaité (header = string, pas [object Promise])",
    seenCookies.length > 0 &&
      seenCookies.every((c) => typeof c === "string" && c.includes("ory_session_x=abc")) &&
      !seenCookies.some((c) => c.includes("Promise")),
    JSON.stringify(seenCookies)
  );
  check("refresh avec cookieFor async -> credits ok", s3.consoleCredits?.total === 10 && s3.consoleCreditsError === null);
  rmSync(dir, { recursive: true, force: true });
}

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
