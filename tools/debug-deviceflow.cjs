// One-off de debug : lance un VRAI device flow et loggue chaque poll du token
// endpoint (status + body tronqué) pour diagnostiquer un login qui ne se
// termine pas. Ne stocke rien.
// Lancer : npx electron tools/debug-deviceflow.cjs --no-sandbox
// puis valider le code affiché dans le navigateur qui s'ouvre.
const { app, shell } = require("electron");
const oauth = require("../src/main/oauth.js");

app.whenReady().then(async () => {
  try {
    const start = await oauth.startDeviceFlow({ fetchImpl: fetch });
    console.log(
      "START ok:",
      JSON.stringify(
        {
          userCode: start.userCode,
          verificationUriComplete: start.verificationUriComplete,
          expiresIn: start.expiresIn,
          interval: start.interval,
        },
        null,
        2
      )
    );
    if (start.verificationUriComplete) await shell.openExternal(start.verificationUriComplete);
    let intervalMs = Math.max(5, start.interval) * 1000;
    const deadline = Date.now() + Math.min(start.expiresIn, 240) * 1000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, intervalMs));
      try {
        const tokens = await oauth.pollDeviceToken({
          fetchImpl: fetch,
          deviceCode: start.deviceCode,
        });
        console.log(
          "TOKENS OK:",
          JSON.stringify({
            access: `<str:${tokens.accessToken.length}>`,
            refresh: tokens.refreshToken ? `<str:${tokens.refreshToken.length}>` : null,
            expiresIn: tokens.expiresIn,
          })
        );
        break;
      } catch (e) {
        console.log(
          `poll -> ${e.oauthError} HTTP ${e.status} body=${String(e.body ?? "").slice(0, 200)}`
        );
        if (e.oauthError === "slow_down") intervalMs += 5000;
        if (!["authorization_pending", "slow_down"].includes(e.oauthError)) {
          console.log("FATAL -> stop");
          break;
        }
      }
    }
    console.log("debug terminé");
  } catch (e) {
    console.log("startDeviceFlow EXC:", e.message, "| body:", String(e.body ?? "").slice(0, 300));
  }
  app.exit(0);
});
