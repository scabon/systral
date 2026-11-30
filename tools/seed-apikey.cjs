// One-off de test : pose une FAUSSE clé API dans le store d'un userData de
// démo, pour que l'app apparaisse « connectée » dans les captures d'écran du
// store (tools/screenshot.py). Valeur chiffrée avec safeStorage comme en
// prod. En mode --screenshot, main.js ne lance aucun refresh réseau, donc
// aucun appel ne part avec cette fausse clé (les relevés seedés dans le
// store sont affichés tels quels).
// JAMAIS utilisé en production — la vraie connexion passe par
// auth.startLogin() (browser sign-in).
// Lancer : electron tools/seed-apikey.cjs --user-data-dir=<dir> --no-sandbox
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
  store.apiKey = enc("demo-not-a-real-key");
  delete store.oauth; // migration : ancienne clé code flow
  fs.writeFileSync(file, JSON.stringify(store, null, 2), { mode: 0o600 });
  console.log("seed-apikey: fausse clé posée dans", file);
  app.exit(0);
});
