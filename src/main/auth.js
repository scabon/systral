// Systral - connexion au compte Mistral SANS copier-coller de cookie ni
// fenêtre intégrée : **authorization code flow + PKCE S256 avec redirect
// loopback** (http://127.0.0.1:8766/callback), exactement comme la CLI Vibe.
// C'est ce flow qui délivre un access token audience api.mistral.ai, accepté
// par l'API (le device flow émet un token « Sign in » refusé 401 — testé
// 2026-11-26).
//
// Le navigateur PAR DÉFAUT s'ouvre sur l'URL d'autorisation (SSO instantané
// si une session Mistral y est déjà active) ; l'app écoute le callback sur
// 127.0.0.1:8766 et échange le code contre les tokens. Les tokens sont stockés
// CHIFFRÉS via safeStorage dans le store JSON — jamais loggés, jamais copiés.
// La conso se lit ensuite en Bearer sur api.mistral.ai/v1/billing/budget
// (voir budget.js) : plus besoin du cookie ory_session admin.mistral.ai.
//
// La partition persist:mistral de l'ancien mécanisme (fenêtre intégrée)
// n'est plus utilisée ; logout() la nettoie au passage (migration).

const { shell, safeStorage, session } = require("electron");

const oauth = require("./oauth.js");

// Chiffrement des tokens : safeStorage (DPAPI Windows / Keychain macOS /
// kwallet Linux) quand dispo, base64 brut sinon (dégradé, ex. headless).
// On garde les API SYNC (encryptString/decryptString) malgré la dépréciation :
// testé le 2026-11-26 sur Electron 45/Windows, le roundtrip async
// (encryptStringAsync -> decryptStringAsync) échoue, le sync fonctionne.
// Fonctions async côté interface (oauth.js awaite encrypt/decrypt).
const encrypt = async (s) =>
  safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(s).toString("base64")
    : Buffer.from(s, "utf8").toString("base64");

const decrypt = async (s) => {
  try {
    const buf = Buffer.from(s, "base64");
    return safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(buf)
      : buf.toString("utf8");
  } catch {
    return "";
  }
};

// Partition de l'ancien mécanisme (fenêtre intégrée) — nettoyée au logout.
const LEGACY_PARTITION = "persist:mistral";
const LEGACY_URL = "https://admin.mistral.ai/";

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

let storeRef = null;
let pending = null; // promesse du login en cours (ou null)

function bindStore(store) {
  storeRef = store;
}

async function isConnected() {
  const tokens = await oauth.loadTokens({ store: storeRef, decrypt });
  return !!(tokens && (tokens.accessToken || tokens.refreshToken));
}

// Access token valide (renouvelé via le refresh token si besoin) ou null.
async function ensureAccessToken() {
  return oauth.ensureAccessToken({
    store: storeRef,
    encrypt,
    decrypt,
    fetchImpl: fetch,
  });
}

// Token à présenter à api.mistral.ai en Bearer : l'**ID token** (aud=client_id)
// — l'access token reçoit {"detail":"Invalid API Key"} (testé 2026-11-26).
async function ensureApiToken() {
  return oauth.ensureIdToken({
    store: storeRef,
    encrypt,
    decrypt,
    fetchImpl: fetch,
  });
}

// Démarre un code flow + PKCE : ouvre le navigateur par défaut sur l'URL
// d'autorisation et attend le callback loopback. Renvoie immédiatement l'URL
// (affichée dans le panneau) ; `promise` résout true/false.
// `fetchImpl`/`openUrl`/`waitCallback` injectables (tests).
async function startLogin({ fetchImpl = fetch, openUrl, waitCallback } = {}) {
  if (pending) return { pending: true, alreadyRunning: true, promise: pending };
  const open = openUrl ?? ((url) => shell.openExternal(url).catch(() => {}));
  const { verifier, challenge } = oauth.makePkce();
  const state = oauth.randomToken(32);
  const nonce = oauth.randomToken(32);
  const authorizationUrl = oauth.buildAuthorizationUrl({
    state,
    nonce,
    codeChallenge: challenge,
  });
  const wait = waitCallback ?? (() =>
    oauth.waitForCallback({ port: oauth.CALLBACK_PORT, state, timeoutMs: LOGIN_TIMEOUT_MS })
  );
  const promise = (async () => {
    try {
      console.log("[systral] code flow: écoute 127.0.0.1:8766, ouverture du navigateur…");
      const cbPromise = wait(); // le serveur écoute AVANT l'ouverture du navigateur
      await open(authorizationUrl);
      const { code } = await cbPromise;
      const tokens = await oauth.exchangeCode({
        fetchImpl,
        code,
        codeVerifier: verifier,
      });
      await oauth.saveTokens({ store: storeRef, encrypt, tokens });
      console.log("[systral] code flow: tokens reçus et stockés");
      return true;
    } catch (err) {
      if (err?.code === "EADDRINUSE") {
        console.error("[systral] code flow: port 8766 déjà pris (CLI Vibe ?) — login impossible");
      } else {
        console.error(
          `[systral] code flow: échec ${err?.oauthError ?? err?.message ?? err} (HTTP ${err?.status ?? "?"})`
        );
      }
      return false;
    }
  })();
  pending = promise.finally(() => {
    pending = null;
  });
  return { pending: true, authorizationUrl, promise: pending };
}

// Attend la fin du login en cours (si un flow tourne).
async function whenSettled() {
  return pending ?? Promise.resolve(false);
}

// Supprime les tokens + nettoie l'ancienne partition cookie (migration).
async function logout() {
  await oauth.clearTokens({ store: storeRef });
  try {
    const ses = session.fromPartition(LEGACY_PARTITION);
    const cookies = await ses.cookies.get({ url: LEGACY_URL });
    for (const c of cookies) {
      await ses.cookies.remove(LEGACY_URL, c.name);
    }
  } catch {
    // partition jamais utilisée : rien à faire
  }
}

module.exports = {
  bindStore,
  isConnected,
  ensureAccessToken,
  ensureApiToken,
  startLogin,
  whenSettled,
  logout,
};
