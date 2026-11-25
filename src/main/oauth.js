// Systral - connexion au compte Mistral par **device flow OAuth2 (RFC 8628)**,
// même mécanisme que monstral (Android) : aucune WebView, aucun cookie de
// session. Le navigateur PAR DÉFAUT ouvre la page de vérification
// (verification_uri_complete, SSO instantané si une session Mistral y est
// déjà ouverte) ; on polle le token endpoint jusqu'à obtention des tokens.
//
// L'access token (audience https://api.mistral.ai) sert à lire
// GET https://api.mistral.ai/v1/billing/budget (vibe_budget) — testé
// fonctionnel via monstral le 2026-11-25. Le BFF admin.mistral.ai ignore le
// Bearer, mais api.mistral.ai l'accepte.
//
// Les tokens sont stockés CHIFFRÉS dans le store (encrypt/decrypt injectés :
// safeStorage côté Electron, identité côté tests) et ne sont JAMAIS loggés.
// Pur : fetch injectable, store injecté, testable en Node.

const ISSUER = "https://auth.mistral.ai";
const DEVICE_AUTH_URL = `${ISSUER}/oauth2/device/auth`;
const TOKEN_URL = `${ISSUER}/oauth2/token`;

// Client public de la CLI Vibe (registration « dedicated CLI », issuer
// https://auth.mistral.ai) — même client que monstral, testé le 2026-11-25.
const CLIENT_ID = "829da7e7-628f-4795-829a-8cca609c76d4";
const AUDIENCE = "https://api.mistral.ai";
const SCOPE = "openid offline_access email profile";

// Marge d'expiration : on renouvelle 60 s avant la fin théorique.
const EXPIRY_MARGIN_MS = 60_000;

class OAuthError extends Error {
  constructor(code, status, body) {
    super(`oauth ${code}${status ? ` (HTTP ${status})` : ""}`);
    this.oauthError = code;
    this.status = status ?? null;
    this.body = body ?? "";
  }
}

// auth.mistral.ai est derrière Cloudflare : comme pour le BFF billing, un
// client node/undici sans UA navigateur peut être traité différemment
// (challenge 403 HTML au lieu du JSON attendu).
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

async function postForm(fetchImpl, url, params) {
  const body = new URLSearchParams(params).toString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "User-Agent": BROWSER_UA,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
      signal: ctrl.signal,
      redirect: "follow",
    });
  } catch (err) {
    throw new OAuthError("network", null, err.message);
  } finally {
    clearTimeout(timer);
  }
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // body non-JSON : géré ci-dessous
  }
  return { status: response.status, ok: response.ok, json, text };
}

// Démarre un device flow : renvoie le code à valider dans le navigateur.
async function startDeviceFlow({ fetchImpl = fetch } = {}) {
  const r = await postForm(fetchImpl, DEVICE_AUTH_URL, {
    client_id: CLIENT_ID,
    scope: SCOPE,
    audience: AUDIENCE,
  });
  if (!r.ok || !r.json) {
    throw new OAuthError("device_auth", r.status, r.text.slice(0, 300));
  }
  const j = r.json;
  const deviceCode = j.device_code;
  if (!deviceCode) throw new OAuthError("device_auth_no_code", r.status, r.text.slice(0, 300));
  return {
    deviceCode,
    userCode: j.user_code ?? "",
    verificationUri: j.verification_uri ?? "",
    verificationUriComplete:
      j.verification_uri_complete ?? j.verification_uri ?? "",
    expiresIn: typeof j.expires_in === "number" ? j.expires_in : 600,
    interval: typeof j.interval === "number" ? j.interval : 5,
  };
}

function parseTokens(j) {
  if (!j || typeof j.access_token !== "string" || !j.access_token) {
    throw new OAuthError("no_access_token", null, JSON.stringify(j ?? null).slice(0, 300));
  }
  return {
    accessToken: j.access_token,
    refreshToken: typeof j.refresh_token === "string" ? j.refresh_token : null,
    expiresIn: typeof j.expires_in === "number" ? j.expires_in : 3600,
  };
}

// Un poll du token endpoint. `authorization_pending` / `slow_down` ne sont
// pas des échecs définitifs : l'appelant relance (voir auth.js).
async function pollDeviceToken({ fetchImpl = fetch, deviceCode }) {
  const r = await postForm(fetchImpl, TOKEN_URL, {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: deviceCode,
    client_id: CLIENT_ID,
  });
  if (r.ok && r.json) return parseTokens(r.json);
  const code = r.json?.error ?? "token_http";
  throw new OAuthError(code, r.status, r.text.slice(0, 300));
}

// Renouvelle l'access token via le refresh token (grant refresh_token).
async function refreshTokens({ fetchImpl = fetch, refreshToken }) {
  const r = await postForm(fetchImpl, TOKEN_URL, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: CLIENT_ID,
  });
  if (r.ok && r.json) return parseTokens(r.json);
  throw new OAuthError(r.json?.error ?? "refresh_http", r.status, r.text.slice(0, 300));
}

// Stockage chiffré dans le store JSON : { oauth: { access, refresh, expiry } }
// où access/refresh sont des strings base64 chiffrées par `encrypt` (async :
// safeStorage.encryptStringAsync côté Electron ; `await` sur une valeur
// synchrone fonctionne aussi, les tests passent des encrypt/decrypt sync).
async function saveTokens({ store, encrypt, tokens, now = Date.now() }) {
  const record = {
    access: await encrypt(tokens.accessToken),
    refresh: tokens.refreshToken ? await encrypt(tokens.refreshToken) : "",
    expiry: now + tokens.expiresIn * 1000,
  };
  await store.set({ oauth: record });
  return record;
}

async function loadTokens({ store, decrypt }) {
  const { oauth } = await store.get("oauth");
  if (!oauth || typeof oauth.access !== "string" || !oauth.access) return null;
  const accessToken = (await decrypt(oauth.access)) ?? "";
  const refreshToken = oauth.refresh ? (await decrypt(oauth.refresh)) ?? "" : "";
  if (!accessToken && !refreshToken) return null;
  return {
    accessToken,
    refreshToken,
    expiry: typeof oauth.expiry === "number" ? oauth.expiry : 0,
  };
}

async function clearTokens({ store }) {
  await store.set({ oauth: null });
}

// Access token valide : réutilise celui stocké s'il expire dans > 60 s,
// sinon le renouvelle via le refresh token et met à jour le store.
// Renvoie null si aucun token (jamais connecté).
async function ensureAccessToken({
  store,
  encrypt,
  decrypt,
  fetchImpl = fetch,
  now = Date.now(),
}) {
  const tokens = await loadTokens({ store, decrypt });
  if (!tokens) return null;
  if (tokens.accessToken && tokens.expiry > now + EXPIRY_MARGIN_MS) {
    return tokens.accessToken;
  }
  if (!tokens.refreshToken) return null;
  try {
    const fresh = await refreshTokens({ fetchImpl, refreshToken: tokens.refreshToken });
    await saveTokens({ store, encrypt, tokens: fresh, now });
    return fresh.accessToken;
  } catch {
    return null; // refresh refusé -> reconnexion nécessaire
  }
}

module.exports = {
  ISSUER,
  DEVICE_AUTH_URL,
  TOKEN_URL,
  CLIENT_ID,
  AUDIENCE,
  SCOPE,
  EXPIRY_MARGIN_MS,
  OAuthError,
  startDeviceFlow,
  pollDeviceToken,
  refreshTokens,
  saveTokens,
  loadTokens,
  clearTokens,
  ensureAccessToken,
};
