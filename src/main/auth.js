// Systral - connexion au compte Mistral SANS copier-coller de cookie.
//
// Le BFF de facturation (admin.mistral.ai/api/local-trpc/*) n'accepte que le
// cookie de session Ory (domaine .mistral.ai) : un Bearer OAuth est ignoré
// (302 vers le login, vérifié le 2026-11-11), et api.mistral.ai n'expose
// aucune route d'usage pour une clé standard. Seule la session navigateur
// convient.
//
// Au lieu de demander à l'utilisateur de coller son cookie, l'app ouvre
// console.mistral.ai dans une fenêtre Electron dédiée (partition persistante
// "persist:mistral") : la connexion (mot de passe, SSO, MFA…) se fait dans
// un vrai contexte navigateur, et le cookie ory_session_* atterrit dans le
// cookie jar chiffré de l'app. On le relit à chaque refresh via
// ses.cookies.get({url}) — il n'est jamais copié dans notre store JSON ni
// dans le presse-papiers. Déconnexion = on vide les cookies de la partition.

const path = require("node:path");
const { BrowserWindow, session } = require("electron");
const { cookiesToHeader, pickSessionCookies } = require("./budget.js");

const MISTRAL_PARTITION = "persist:mistral";
const LOGIN_URL = "https://console.mistral.ai/";
const TARGET_URL = "https://admin.mistral.ai/"; // les cookies .mistral.ai s'y appliquent
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const POLL_MS = 1500;

function getSes() {
  return session.fromPartition(MISTRAL_PARTITION);
}

// Uniquement les cookies de session Ory (ory_session_*) : les autres cookies
// du domaine (.mistral.ai pose __cf_bm dès la première réponse, même sans
// session) ne doivent pas faire croire à une connexion valide.
async function getSessionCookies() {
  const cookies = await getSes().cookies.get({ url: TARGET_URL });
  return pickSessionCookies(cookies);
}

// Tous les cookies applicables à `url`, comme un navigateur les enverrait
// (ory_session_* + csrf_token_* + __cf_bm + …, y compris les host-only du
// sous-domaine cible) — le BFF peut attendre les cookies de bord
// (CSRF/Cloudflare) en plus de la session.
async function getCookieHeader(url = TARGET_URL) {
  const cookies = await getSes().cookies.get({ url });
  return cookiesToHeader(cookies);
}

async function isConnected() {
  return (await getSessionCookies()).length > 0;
}

// Ouvre la fenêtre de connexion et résout true quand le cookie de session
// apparaît (ou false si l'utilisateur ferme la fenêtre / timeout).
function login() {
  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 520,
      height: 740,
      title: "Systral — Connexion Mistral",
      autoHideMenuBar: true,
      webPreferences: { partition: MISTRAL_PARTITION },
    });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearInterval(timer);
      clearTimeout(timeout);
      if (!win.isDestroyed()) win.close();
      resolve(ok);
    };
    const timer = setInterval(async () => {
      try {
        if (await isConnected()) {
          // flush disque : la session survit à un crash de l'app
          await getSes().cookies.flushStore().catch(() => {});
          finish(true);
        }
      } catch {
        // on retente au prochain tick
      }
    }, POLL_MS);
    const timeout = setTimeout(() => finish(false), LOGIN_TIMEOUT_MS);
    win.on("closed", () => finish(false));
    win.loadURL(LOGIN_URL).catch(() => finish(false));
  });
}

// Supprime tous les cookies de la partition Mistral (déconnexion).
async function logout() {
  const ses = getSes();
  const cookies = await ses.cookies.get({ url: TARGET_URL });
  for (const c of cookies) {
    await ses.cookies.remove(TARGET_URL, c.name);
  }
}

module.exports = {
  MISTRAL_PARTITION,
  LOGIN_URL,
  TARGET_URL,
  getCookieHeader,
  isConnected,
  login,
  logout,
};
