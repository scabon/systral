// One-off de test : pose un FAUX cookie ory_session_* dans la partition
// persist:mistral d'un userData de démo, pour que l'app apparaisse « connectée »
// dans les captures d'écran du store (tools/screenshot.py).
// Lancer : electron tools/seed-cookie.cjs --user-data-dir=<dir> --no-sandbox
// JAMAIS utilisé en production — la vraie connexion passe par auth.login().
const { app, session } = require("electron");

app.whenReady().then(async () => {
  const ses = session.fromPartition("persist:mistral");
  await ses.cookies.set({
    url: "https://admin.mistral.ai/",
    name: "ory_session_screenshots",
    value: "demo-not-a-real-session",
    domain: ".mistral.ai",
    // cookie persistant (avec expiration) : un cookie de session ne survit
    // pas au disque à la fermeture du process seed
    expirationDate: Math.floor(Date.now() / 1000) + 30 * 86400,
  });
  await ses.cookies.flushStore(); // persiste sur disque à la fermeture
  console.log("seed-cookie: cookie de démo posé");
  app.exit(0);
});
