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
// kwallet/libsecret Linux). Sans trousseau (Linux sans keyring, headless),
// la clé n'est JAMAIS écrite sur disque : elle reste en mémoire le temps de
// la session (avant v1.3.2 : base64 brut dans le store = clé en clair).
// On garde les API SYNC (encryptString/decryptString) malgré la dépréciation :
// testé le 2026-11-26 sur Electron 45/Windows, le roundtrip async
// (encryptStringAsync -> decryptStringAsync) échoue, le sync fonctionne.
const canEncrypt = () => {
  try {
    return safeStorage.isEncryptionAvailable();
  } catch {
    return false;
  }
};

const encrypt = async (s) => safeStorage.encryptString(s).toString("base64");

const decrypt = async (s) => {
  try {
    return safeStorage.decryptString(Buffer.from(s, "base64"));
  } catch {
    return "";
  }
};

// Ancien repli (< v1.3.2) : clé stockée en base64 brut. On la reconnaît à
// son contenu ASCII imprimable une fois décodée (un blob chiffré ne l'est
// pas) pour la purger du disque.
const legacyPlain = (s) => {
  try {
    const txt = Buffer.from(s, "base64").toString("utf8");
    return /^[\x21-\x7e]{16,200}$/.test(txt) ? txt : null;
  } catch {
    return null;
  }
};

let memoryKey = null; // clé de session quand aucun trousseau n'est dispo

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
  if (memoryKey) return memoryKey;
  const { apiKey } = await storeRef.get("apiKey");
  if (typeof apiKey !== "string" || !apiKey) return null;
  if (!canEncrypt()) {
    // clé en clair héritée : on la garde en mémoire et on l'efface du disque
    const plain = legacyPlain(apiKey);
    if (plain) {
      memoryKey = plain;
      await storeRef.set({ apiKey: null });
      console.warn("[systral] clé API en clair héritée retirée du disque (pas de trousseau)");
      return plain;
    }
    return null; // blob chiffré mais trousseau indisponible pour l'instant
  }
  const key = await decrypt(apiKey);
  return key || null;
}

// true quand la clé n'est gardée qu'en mémoire (aucun trousseau système).
function isMemoryOnly() {
  return memoryKey != null;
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
      if (canEncrypt()) {
        memoryKey = null;
        await storeRef.set({ apiKey: await encrypt(r.apiKey) });
        console.log("[systral] browser sign-in: clé API reçue et stockée chiffrée");
      } else {
        memoryKey = r.apiKey;
        await storeRef.set({ apiKey: null });
        console.warn("[systral] browser sign-in: pas de trousseau système, clé gardée en mémoire seulement");
      }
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
// NB : la clé reste ACTIVE côté Mistral (aucune API de révocation connue) ;
// la fenêtre invite à la supprimer dans console.mistral.ai.
async function logout() {
  memoryKey = null;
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
  isMemoryOnly,
  startLogin,
  whenSettled,
  logout,
};
