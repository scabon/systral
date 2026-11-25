// Systral - handlers IPC exposés aux fenêtres via le preload (window.systral).

const { ipcMain, shell } = require("electron");

function registerIpc(ctx) {
  ipcMain.handle("state:get", () => ctx.getState());

  ipcMain.handle("budget:refresh", async () => {
    await ctx.refreshBudgetAndBadge();
    return ctx.getAccountSummary();
  });



  // Connexion au compte Mistral : device flow OAuth2 (comme monstral) —
  // le navigateur par défaut s'ouvre sur la page de vérification, l'app
  // polle le token endpoint en arrière-plan. Les tokens sont stockés
  // chiffrés (safeStorage), jamais copiés ailleurs.
  ipcMain.handle("auth:status", async () => ({
    connected: await ctx.auth.isConnected(),
  }));
  ipcMain.handle("auth:login", async () => {
    const start = await ctx.auth.startLogin();
    if (!start.pending) return { ok: false, error: "no-flow" };
    // poll en arrière-plan : à la fin, refresh + notification des fenêtres
    // (le broadcast part dans tous les cas, même si le refresh plante)
    start.promise
      .then(async (ok) => {
        console.log(`[systral] auth:login terminé: ok=${ok}`);
        try {
          if (ok) await ctx.refreshBudgetAndBadge();
        } catch (e) {
          console.error("[systral] refresh après login:", e);
        } finally {
          ctx.windows.broadcast("auth:changed", { connected: ok });
        }
      })
      .catch((e) => {
        console.error("[systral] auth:login promise rejetée:", e);
        ctx.windows.broadcast("auth:changed", { connected: false });
      });
    return {
      ok: true,
      pending: true,
      userCode: start.userCode ?? null,
      verificationUri: start.verificationUri ?? null,
      expiresIn: start.expiresIn ?? null,
      connected: await ctx.auth.isConnected(),
    };
  });
  ipcMain.handle("auth:logout", async () => {
    await ctx.auth.logout();
    await ctx.store.set({
      consoleCredits: null,
      accountBudget: null,
      subscriptionPlan: null,
      consoleCreditsError: null,
      accountBudgetError: null,
      subscriptionPlanError: null,
    });
    ctx.windows.broadcast("auth:changed", { connected: false });
    await ctx.refreshBudgetAndBadge();
    return { ok: true, connected: false };
  });

  ipcMain.handle("settings:save", async (_e, patch) => {
    const { settings: prev = {} } = await ctx.store.get("settings");
    const next = { ...prev, ...patch };
    await ctx.store.set({ settings: next });
    await ctx.applySettingsSideEffects(next);
    return { ok: true };
  });

  ipcMain.handle("app:openExternal", (_e, url) => {
    if (typeof url === "string" && /^https?:\/\//.test(url)) {
      shell.openExternal(url);
      return { ok: true };
    }
    return { ok: false, error: "bad-url" };
  });

  // « Ouvrir le chat » = raccourci vers chat.mistral.ai (comme Netstral)
  ipcMain.handle("app:openChat", () =>
    shell.openExternal("https://chat.mistral.ai/")
  );
  ipcMain.handle("app:openPanel", (_e, view) => ctx.windows.openPanel(view ?? null));
  // la fenêtre épouse la hauteur naturelle de la vue active (clamp côté windows.js)
  ipcMain.handle("panel:resize", (_e, h) => ctx.windows.resizePanel(h));
  ipcMain.handle("app:quit", () => ctx.quit());
}

module.exports = { registerIpc };
