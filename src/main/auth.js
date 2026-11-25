// Systral - connexion au compte Mistral SANS copier-coller de cookie ni
// fenêtre intégrée : **device flow OAuth2 (RFC 8628)**, comme monstral.
//
// Le navigateur PAR DÉFAUT s'ouvre sur verification_uri_complete (SSO
// instantané si une session Mistral y est déjà active) ; l'app polle
// https://auth.mistral.ai/oauth2/token jusqu'à obtention des tokens.
// L'access token (audience api.mistral.ai) est stocké CHIFFRÉ via
// safeStorage dans le store JSON — jamais loggé, jamais copié ailleurs.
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

let storeRef = null;
let pending = null; // promesse du poll de login en cours (ou null)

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

// Démarre un device flow : ouvre le navigateur par défaut sur la page de
// vérification et lance le poll en arrière-plan. Renvoie immédiatement le
// code à valider (affiché dans le panneau) ; `promise` résout true/false.
// `fetchImpl`/`openUrl` injectables (tests) ; par défaut fetch global +
// shell.openExternal.
async function startLogin({ fetchImpl = fetch, openUrl } = {}) {
  const open = openUrl ?? ((url) => shell.openExternal(url).catch(() => {}));
  if (pending) return { pending: true, alreadyRunning: true, promise: pending };
  const start = await oauth.startDeviceFlow({ fetchImpl });
  const url = start.verificationUriComplete || start.verificationUri;
  if (url) {
    await open(url);
  }
  const promise = (async () => {
    let intervalMs = Math.max(5, start.interval) * 1000;
    const deadline = Date.now() + start.expiresIn * 1000;
    let fatal = 0;
    console.log(
      `[systral] device flow: poll toutes les ${intervalMs} ms, code=${start.userCode}, expire dans ${start.expiresIn} s`
    );
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, intervalMs));
      if (Date.now() >= deadline) break;
      try {
        const tokens = await oauth.pollDeviceToken({
          fetchImpl,
          deviceCode: start.deviceCode,
        });
        await oauth.saveTokens({ store: storeRef, encrypt, tokens });
        console.log("[systral] device flow: tokens reçus et stockés");
        return true;
      } catch (err) {
        if (err?.oauthError === "authorization_pending") {
          fatal = 0;
          continue;
        }
        if (err?.oauthError === "slow_down") {
          intervalMs += 5000;
          continue;
        }
        // erreur fatale (403 Cloudflare, réseau…) : on abandonne après 3
        // consécutives — une erreur isolée ne tue pas le flow
        fatal++;
        console.log(
          `[systral] device flow poll: ${err?.oauthError ?? err?.message} (HTTP ${err?.status ?? "?"}) body=${String(err?.body ?? "").slice(0, 160)} [${fatal}/3]`
        );
        if (fatal >= 3) return false;
      }
    }
    console.log("[systral] device flow: deadline atteinte sans tokens");
    return false;
  })();
  pending = promise.finally(() => {
    pending = null;
  });
  return {
    pending: true,
    userCode: start.userCode,
    verificationUri: url,
    expiresIn: start.expiresIn,
    promise: pending,
  };
}

// Attend la fin du login en cours (si un poll tourne).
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
  startLogin,
  whenSettled,
  logout,
};
