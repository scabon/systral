// Systral - handlers IPC exposés aux fenêtres via le preload (window.systral).

const { ipcMain, shell } = require("electron");

function registerIpc(ctx) {
  ipcMain.handle("state:get", () => ctx.getState());

  ipcMain.handle("budget:refresh", async () => {
    await ctx.refreshBudgetAndBadge();
    return ctx.getAccountSummary();
  });



  // Connexion au compte Mistral : fenêtre intégrée sur console.mistral.ai,
  // le cookie de session reste dans le cookie jar chiffré de l'app.
  ipcMain.handle("auth:status", async () => ({
    connected: await ctx.auth.isConnected(),
  }));
  ipcMain.handle("auth:login", async () => {
    const ok = await ctx.auth.login();
    if (ok) await ctx.refreshBudgetAndBadge();
    return { ok, connected: await ctx.auth.isConnected() };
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
  ipcMain.handle("app:quit", () => ctx.quit());

  // fenêtre cachée de rendu du badge
  ipcMain.on("badge:ready", () => ctx.onBadgeReady());
  ipcMain.on("badge:images", (_e, images) => ctx.tray.onBadgeImages(images));
}

module.exports = { registerIpc };
