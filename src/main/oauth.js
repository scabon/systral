// Systral - connexion au compte Mistral par **authorization code flow + PKCE
// S256 avec redirect loopback** (http://127.0.0.1:8766/callback), exactement
// comme la CLI Vibe (vibe/setup/auth/_oidc_client.py) : c'est ce flow qui
// délivre un access token avec audience https://api.mistral.ai, accepté par
// api.mistral.ai (GET /v1/billing/budget). Le device flow (RFC 8628) émet un
// token « Sign in » (aud=client_id) — refusé 401 par /v1/* (testé
// 2026-11-26).
//
// Le navigateur PAR DÉFAUT s'ouvre sur l'URL d'autorisation (SSO instantané si
// une session Mistral y est déjà active) ; l'app écoute le callback sur
// 127.0.0.1:8766 (port pré-enregistré du client CLI Vibe), échange le code
// contre les tokens, puis les stocke CHIFFRÉS dans le store (encrypt/decrypt
// injectés : safeStorage côté Electron, identité côté tests) — jamais loggés.
// Pur : fetch injectable, http injectable, store injecté, testable en Node.

const crypto = require("node:crypto");
const http = require("node:http");

const ISSUER = "https://auth.mistral.ai";
const AUTHORIZATION_URL = `${ISSUER}/oauth2/auth`;
const TOKEN_URL = `${ISSUER}/oauth2/token`;

// Client public de la CLI Vibe (registration « dedicated CLI », issuer
// https://auth.mistral.ai) — redirect loopback pré-enregistré, port 8766.
const CLIENT_ID = "829da7e7-628f-4795-829a-8cca609c76d4";
const AUDIENCE = "https://api.mistral.ai";
const SCOPE = "openid offline_access email profile";
const REDIRECT_URI = "http://127.0.0.1:8766/callback";
const CALLBACK_PORT = 8766;
const CALLBACK_PATH = "/callback";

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

const base64url = (buf) => buf.toString("base64url");

// state / nonce : tokens urlsafe (comme la CLI : secrets.token_urlsafe).
function randomToken(bytes = 32) {
  return base64url(crypto.randomBytes(bytes));
}

// PKCE S256 : verifier = token urlsafe 64 octets, challenge = SHA-256.
function makePkce() {
  const verifier = randomToken(64);
  const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

// URL d'autorisation (ouverte dans le navigateur par défaut).
function buildAuthorizationUrl({ state, nonce, codeChallenge, redirectUri = REDIRECT_URI }) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    scope: SCOPE,
    audience: AUDIENCE,
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return `${AUTHORIZATION_URL}?${params.toString()}`;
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

// Échange le code du callback contre les tokens (grant authorization_code +
// code_verifier PKCE, client public : pas de secret).
async function exchangeCode({ fetchImpl = fetch, code, codeVerifier, redirectUri = REDIRECT_URI }) {
  const r = await postForm(fetchImpl, TOKEN_URL, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: CLIENT_ID,
    code_verifier: codeVerifier,
  });
  if (r.ok && r.json) return parseTokens(r.json);
  throw new OAuthError(r.json?.error ?? "token_http", r.status, r.text.slice(0, 300));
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

function parseTokens(j) {
  if (!j || typeof j.access_token !== "string" || !j.access_token) {
    throw new OAuthError("no_access_token", null, JSON.stringify(j ?? null).slice(0, 300));
  }
  return {
    accessToken: j.access_token,
    // L'ID token (aud=client_id) est celui que api.mistral.ai accepte en Bearer
    // (la CLI Vibe appelle /v1/users/me/workspaces avec l'ID token — testé
    // 2026-11-26 ; l'access token reçoit « Invalid API Key »).
    idToken: typeof j.id_token === "string" ? j.id_token : null,
    refreshToken: typeof j.refresh_token === "string" ? j.refresh_token : null,
    expiresIn: typeof j.expires_in === "number" ? j.expires_in : 3600,
  };
}

const CALLBACK_HTML_OK =
  "<html><body style=\"font-family:sans-serif\"><p>Systral est connecté à Mistral — vous pouvez fermer cet onglet.</p></body></html>";
const CALLBACK_HTML_ERR =
  "<html><body style=\"font-family:sans-serif\"><p>Échec de la connexion à Mistral — réessayez dans Systral.</p></body></html>";

// Écoute le redirect loopback (127.0.0.1:8766/callback) et résout avec le
// `code` (vérifie le state ; un state qui ne matche pas est ignoré).
// Le serveur DOIT être démarré AVANT d'ouvrir le navigateur.
function waitForCallback({
  port = CALLBACK_PORT,
  path = CALLBACK_PATH,
  state,
  timeoutMs = 5 * 60 * 1000,
  httpModule = http,
}) {
  return new Promise((resolve, reject) => {
    const server = httpModule.createServer((req, res) => {
      try {
        const u = new URL(req.url, `http://127.0.0.1:${port}`);
        if (u.pathname !== path) {
          res.writeHead(404).end();
          return;
        }
        const err = u.searchParams.get("error");
        if (err) {
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" }).end(CALLBACK_HTML_ERR);
          cleanup();
          reject(new OAuthError(`callback_${err}`));
          return;
        }
        const code = u.searchParams.get("code");
        const st = u.searchParams.get("state");
        if (!code) {
          res.writeHead(400).end();
          return;
        }
        if (st !== state) {
          res.writeHead(400).end("state mismatch");
          return; // on continue d'attendre
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(CALLBACK_HTML_OK);
        cleanup();
        resolve({ code, state: st });
      } catch (e) {
        res.writeHead(500).end();
      }
    });
    const timer = setTimeout(() => {
      cleanup();
      reject(new OAuthError("callback_timeout"));
    }, timeoutMs);
    function cleanup() {
      clearTimeout(timer);
      server.close();
    }
    server.on("error", (e) => {
      clearTimeout(timer);
      reject(e); // ex. EADDRINUSE si le port 8766 est déjà pris (CLI Vibe…)
    });
    server.listen(port, "127.0.0.1");
  });
}

// Stockage chiffré dans le store JSON : { oauth: { access, refresh, expiry } }
// où access/refresh sont des strings base64 chiffrées par `encrypt` (async :
// safeStorage côté Electron ; `await` sur une valeur synchrone fonctionne
// aussi, les tests passent des encrypt/decrypt sync).
async function saveTokens({ store, encrypt, tokens, now = Date.now() }) {
  const record = {
    access: await encrypt(tokens.accessToken),
    id: tokens.idToken ? await encrypt(tokens.idToken) : "",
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
  const idToken = oauth.id ? (await decrypt(oauth.id)) ?? "" : "";
  const refreshToken = oauth.refresh ? (await decrypt(oauth.refresh)) ?? "" : "";
  if (!accessToken && !refreshToken) return null;
  return {
    accessToken,
    idToken,
    refreshToken,
    expiry: typeof oauth.expiry === "number" ? oauth.expiry : 0,
  };
}

async function clearTokens({ store }) {
  await store.set({ oauth: null });
}

// Tokens valides : réutilise ceux stockés si l'access expire dans > 60 s,
// sinon renouvelle via le refresh token et met à jour le store.
// Renvoie l'objet tokens (accessToken, idToken, refreshToken) ou null.
async function ensureTokens({
  store,
  encrypt,
  decrypt,
  fetchImpl = fetch,
  now = Date.now(),
}) {
  const tokens = await loadTokens({ store, decrypt });
  if (!tokens) return null;
  if (tokens.accessToken && tokens.expiry > now + EXPIRY_MARGIN_MS) {
    return tokens;
  }
  if (!tokens.refreshToken) return null;
  try {
    const fresh = await refreshTokens({ fetchImpl, refreshToken: tokens.refreshToken });
    await saveTokens({ store, encrypt, tokens: fresh, now });
    return fresh;
  } catch {
    return null; // refresh refusé -> reconnexion nécessaire
  }
}

// Access token valide (renouvelé si besoin) ou null.
async function ensureAccessToken(opts) {
  const tokens = await ensureTokens(opts);
  return tokens?.accessToken ?? null;
}

// ID token valide (renouvelé avec l'access token via le refresh) ou null.
// C'est LUI qu'il faut présenter à api.mistral.ai en Bearer : l'access token
// reçoit {"detail":"Invalid API Key"} (testé 2026-11-26).
async function ensureIdToken(opts) {
  const tokens = await ensureTokens(opts);
  return tokens?.idToken || tokens?.accessToken || null;
}

module.exports = {
  ISSUER,
  AUTHORIZATION_URL,
  TOKEN_URL,
  CLIENT_ID,
  AUDIENCE,
  SCOPE,
  REDIRECT_URI,
  CALLBACK_PORT,
  CALLBACK_PATH,
  EXPIRY_MARGIN_MS,
  OAuthError,
  randomToken,
  makePkce,
  buildAuthorizationUrl,
  exchangeCode,
  refreshTokens,
  waitForCallback,
  saveTokens,
  loadTokens,
  clearTokens,
  ensureTokens,
  ensureAccessToken,
  ensureIdToken,
};
