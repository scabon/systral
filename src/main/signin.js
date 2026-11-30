// Systral - « Se connecter à Mistral » : **browser sign-in**, le flow officiel
// de la CLI Vibe (vibe/setup/auth/http_browser_sign_in_gateway.py), identique
// à monstral (MistralBrowserSignIn.kt) :
//
//   1. POST {API_BASE}/vibe/sign-in {code_challenge (PKCE S256)}
//      -> {process_id, sign_in_url, poll_url, expires_at}
//   2. Ouvrir sign_in_url dans le NAVIGATEUR PAR DÉFAUT (SSO si déjà connecté
//      à Mistral) ; l'utilisateur valide -> le process passe à « completed ».
//   3. GET poll_url (poll) -> {status, exchange_token}
//   4. POST {API_BASE}/vibe/sign-in/{process_id}/exchange {exchange_token, code_verifier}
//      -> {api_key: "sk-…"}
//
// La clé API reçue est stockée chiffrée (auth.js, safeStorage) et sert à lire
// la conso sur GET api.mistral.ai/v1/billing/budget en Bearer — testé
// 2026-11-25 (monstral) : HTTP 200 avec vibe_budget, SANS header tenant.
//
// Le host console.mistral.ai est derrière Cloudflare : il faut un User-Agent
// navigateur (UA Chrome -> 200, curl -> challenge CF).
//
// Pur : aucun import electron, fetch/sleep/now injectables, testable en Node.

const crypto = require("node:crypto");

const API_BASE = "https://console.mistral.ai/api";

// Cloudflare (bot fight) exige un UA navigateur sur console.mistral.ai.
const UA_BROWSER =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

class SignInError extends Error {
  constructor(code, status, body) {
    super(`sign-in ${code}${status ? ` (HTTP ${status})` : ""}`);
    this.signInError = code;
    this.status = status ?? null;
    this.body = body ?? "";
  }
}

// PKCE S256 : verifier = 32 octets aléatoires en base64url, challenge =
// base64url(SHA-256(verifier)) — comme monstral generatePkce().
function makePkce() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier, "ascii").digest("base64url");
  return { verifier, challenge };
}

async function requestJson(fetchImpl, url, { method = "GET", body = null, timeoutMs = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(url, {
      method,
      headers: {
        "User-Agent": UA_BROWSER,
        Accept: "application/json",
        ...(body != null ? { "Content-Type": "application/json" } : {}),
      },
      body: body != null ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
      redirect: "follow",
    });
  } catch (err) {
    throw new SignInError("network", null, err.message);
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // body non-JSON : géré par l'appelant via status
  }
  return {
    status: response.status,
    ok: response.ok,
    json,
    text,
    redirected: response.redirected,
    url: response.url,
    headers: response.headers,
  };
}

// Étape 1 : démarre le process avec le code_challenge (PKCE).
async function start({ fetchImpl = fetch, codeChallenge }) {
  const r = await requestJson(fetchImpl, `${API_BASE}/vibe/sign-in`, {
    method: "POST",
    body: { code_challenge: codeChallenge, code_challenge_method: "S256" },
  });
  if (!r.ok || !r.json) throw new SignInError("start_http", r.status, r.text.slice(0, 300));
  const j = r.json;
  const processId = typeof j.process_id === "string" ? j.process_id : null;
  if (!processId) throw new SignInError("start_no_process", r.status, r.text.slice(0, 300));
  return {
    processId,
    signInUrl: typeof j.sign_in_url === "string" ? j.sign_in_url : "",
    pollUrl: typeof j.poll_url === "string" ? j.poll_url : "",
    expiresAt: typeof j.expires_at === "string" ? j.expires_at : "",
  };
}

// Étape 3 : poll. Renvoie {status: "pending"|"completed"|"expired"|"denied"|
// "rate_limited", exchangeToken?, message?, retryAfterSec?}.
// - 410 Gone -> expired ; 429 -> rate_limited (Retry-After en secondes) ;
// - autre erreur HTTP -> SignInError (401/403 = session perdue côté console).
async function poll({ fetchImpl = fetch, pollUrl }) {
  const r = await requestJson(fetchImpl, pollUrl);
  if (r.status === 410) return { status: "expired" };
  if (r.status === 429) {
    const retry = Number(r.headers?.get?.("Retry-After") ?? r.headers?.["retry-after"] ?? 15);
    return { status: "rate_limited", retryAfterSec: Number.isFinite(retry) && retry > 0 ? retry : 15 };
  }
  if (!r.ok || !r.json) throw new SignInError("poll_http", r.status, r.text.slice(0, 300));
  const s = r.json.status;
  if (s === "completed") {
    return { status: "completed", exchangeToken: typeof r.json.exchange_token === "string" ? r.json.exchange_token : "" };
  }
  if (s === "expired") return { status: "expired" };
  if (s === "denied" || s === "error") return { status: "denied", message: typeof r.json.message === "string" ? r.json.message : "refusé" };
  return { status: "pending" };
}

// Étape 4 : échange le token contre la clé API. Renvoie la clé ("sk-…").
async function exchange({ fetchImpl = fetch, processId, exchangeToken, codeVerifier }) {
  const r = await requestJson(fetchImpl, `${API_BASE}/vibe/sign-in/${processId}/exchange`, {
    method: "POST",
    body: { exchange_token: exchangeToken, code_verifier: codeVerifier },
  });
  if (!r.ok || !r.json) throw new SignInError("exchange_http", r.status, r.text.slice(0, 300));
  const apiKey = r.json.api_key;
  if (typeof apiKey !== "string" || !apiKey) throw new SignInError("exchange_no_key", r.status, r.text.slice(0, 300));
  return apiKey;
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Boucle de poll complète (comme monstral MistralLoginActivity.poll) :
// poll toutes les pollIntervalMs jusqu'à complétion, puis échange.
// - 429 -> on ralentit (retryAfterSec, min 10 s) ;
// - erreur réseau transitoire -> on continue de poller ;
// - deadline dépassée -> {ok:false, reason:"timeout"}.
// Renvoie {ok:true, apiKey} ou {ok:false, reason:"expired"|"denied"|"timeout", message?}.
async function completeSignIn({
  fetchImpl = fetch,
  start: startInfo,
  codeVerifier,
  sleep = defaultSleep,
  now = Date.now,
  timeoutMs = 10 * 60 * 1000,
  pollIntervalMs = 5000,
}) {
  const deadline = now() + timeoutMs;
  let intervalMs = pollIntervalMs;
  while (now() < deadline) {
    await sleep(intervalMs);
    let p;
    try {
      p = await poll({ fetchImpl, pollUrl: startInfo.pollUrl });
    } catch (err) {
      if (err instanceof SignInError && err.signInError === "network") continue; // transitoire
      throw err;
    }
    if (p.status === "rate_limited") {
      intervalMs = Math.max((p.retryAfterSec ?? 15) * 1000, 10000);
      continue;
    }
    intervalMs = pollIntervalMs;
    if (p.status === "pending") continue;
    if (p.status === "completed") {
      const apiKey = await exchange({
        fetchImpl,
        processId: startInfo.processId,
        exchangeToken: p.exchangeToken,
        codeVerifier,
      });
      return { ok: true, apiKey };
    }
    if (p.status === "expired") return { ok: false, reason: "expired" };
    if (p.status === "denied") return { ok: false, reason: "denied", message: p.message };
    return { ok: false, reason: "unknown" };
  }
  return { ok: false, reason: "timeout" };
}

module.exports = {
  API_BASE,
  UA_BROWSER,
  SignInError,
  makePkce,
  start,
  poll,
  exchange,
  completeSignIn,
};
