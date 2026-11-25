// One-off de test : pose de FAUX tokens OAuth dans le store d'un userData de
// démo, pour que l'app apparaisse « connectée » dans les captures d'écran du
// store (tools/screenshot.py). Valeurs chiffrées avec safeStorage comme en
// prod, mais expiry passée + refresh vide : ensureAccessToken renvoie null,
// donc aucun appel réseau pendant les captures (les relevés seedés dans le
// store sont affichés tels quels, sans erreur de refresh).
// JAMAIS utilisé en production — la vraie connexion passe par
// auth.startLogin() (code flow + PKCE).
// Lancer : electron tools/seed-oauth.cjs --user-data-dir=<dir> --no-sandbox
const fs = require("node:fs");
const path = require("node:path");
const { app, safeStorage } = require("electron");

app.whenReady().then(async () => {
  const dir = app.getPath("userData");
  const file = path.join(dir, "systral-store.json");
  let store = {};
  try {
    store = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // store absent : créé à vide
  }
  const enc = (s) =>
    safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(s).toString("base64")
      : Buffer.from(s, "utf8").toString("base64");
  store.oauth = {
    access: enc("demo-not-a-real-token"),
    refresh: "", // pas de refresh -> ensureAccessToken -> null, pas d'appel réseau
    expiry: 0, // expiré
  };
  fs.writeFileSync(file, JSON.stringify(store, null, 2), { mode: 0o600 });
  console.log("seed-oauth: faux tokens posés dans", file);
  app.exit(0);
});
