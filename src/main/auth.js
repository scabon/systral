// Systral - connexion au compte Mistral par **browser sign-in** (flow officiel
// de la CLI Vibe, cf. signin.js — identique à monstral MistralBrowserSignIn) :
// le navigateur PAR DÉFAUT s'ouvre sur sign_in_url (console.mistral.ai, SSO
// instantané si une session Mistral y est déjà active), l'app polle poll_url
// en arrière-plan et échange le token contre une **clé API** (sk-…).
//
// La clé est stockée CHIFFRÉE via safeStorage dans le store JSON (clé
// « apiKey ») — jamais loggée, jamais copiée. La conso se lit ensuite en
// Bearer sur api.mistral.ai/v1/billing/budget (voir budget.js) : plus besoin
// de cookie de session, ni du header tenant (testé 2026-11-25 : la clé
// suffit, HTTP 200 avec vibe_budget).
//
// La partition persist:mistral de l'ancien mécanisme (fenêtre intégrée) et
// l'ancienne clé « oauth » (code flow + loopback, retiré en v1.3.0) sont
// nettoyées au passage (migration).

const { shell, safeStorage, session } = require("electron");

const signin = require("./signin.js");

// Chiffrement de la clé : safeStorage (DPAPI Windows / Keychain macOS /
// kwallet Linux) quand dispo, base64 brut sinon (dégradé, ex. headless).
// On garde les API SYNC (encryptString/decryptString) malgré la dépréciation :
// testé le 2026-11-26 sur Electron 45/Windows, le roundtrip async
// (encryptStringAsync -> decryptStringAsync) échoue, le sync fonctionne.
// Fonctions async côté interface (signin/await encrypt/decrypt).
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

// Anciens mécanismes retirés en v1.3.0 : fenêtre intégrée (cookie) et code
// flow OAuth2 + loopback (tokens « oauth »).
const LEGACY_PARTITION = "persist:mistral";

const LEGACY_URL = "https://admin.mistral.ai/";

let storeRef = null;
let pending = null; // promesse du login en cours (ou null)

function bindStore(store) {
  storeRef = store;
  // migration : vide l'ancienne clé « oauth » (code flow) si elle existe
  store.get("oauth").then(({ oauth }) => {
    if (oauth) return store.set({ oauth: null });
  }).catch(() => {});
}

// Clé API déchiffrée (ou null si non connecté / illisible).
async function getApiKey() {
  const { apiKey } = await storeRef.get("apiKey");
  if (typeof apiKey !== "string" || !apiKey) return null;
  const key = await decrypt(apiKey);
  return key || null;
}

async function isConnected() {
  return !!(await getApiKey().catch(() => null));
}

// Démarre un browser sign-in : POST /vibe/sign-in (PKCE), ouvre le navigateur
// par défaut sur signInUrl, puis polle + échange en arrière-plan.
// Renvoie {pending, signInUrl, promise} ; promise résout true/false.
// `fetchImpl`/`openUrl`/`sleep` injectables (tests).
async function startLogin({ fetchImpl = fetch, openUrl, sleep } = {}) {
  if (pending) return { pending: true, alreadyRunning: true, promise: pending };
  const open = openUrl ?? ((url) => shell.openExternal(url).catch(() => {}));
  const { verifier, challenge } = signin.makePkce();
  // étape 1 synchrone-ish (await) : on veut signInUrl pour l'UI avant de
  // rendre la main ; le reste (poll + échange) tourne en fond.
  const started = await signin.start({ fetchImpl, codeChallenge: challenge });
  const promise = (async () => {
    try {
      console.log("[systral] browser sign-in: ouverture du navigateur…");
      await open(started.signInUrl);
      const r = await signin.completeSignIn({
        fetchImpl,
        start: started,
        codeVerifier: verifier,
        sleep,
      });
      if (!r.ok) {
        console.error(`[systral] browser sign-in: échec (${r.reason}${r.message ? ` — ${r.message}` : ""})`);
        return false;
      }
      await storeRef.set({ apiKey: await encrypt(r.apiKey) });
      console.log("[systral] browser sign-in: clé API reçue et stockée chiffrée");
      return true;
    } catch (err) {
      console.error(
        `[systral] browser sign-in: échec ${err?.signInError ?? err?.message ?? err} (HTTP ${err?.status ?? "?"})`
      );
      return false;
    }
  })();
  pending = promise.finally(() => {
    pending = null;
  });
  return { pending: true, signInUrl: started.signInUrl, promise: pending };
}

// Attend la fin du login en cours (si un flow tourne).
async function whenSettled() {
  return pending ?? Promise.resolve(false);
}

// Supprime la clé API + nettoie les anciens mécanismes (migration).
async function logout() {
  await storeRef.set({ apiKey: null, oauth: null });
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
  getApiKey,
  startLogin,
  whenSettled,
  logout,
};
