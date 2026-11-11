// Systral - handlers IPC exposés aux fenêtres via le preload (window.systral).

const { ipcMain, shell } = require("electron");

function registerIpc(ctx) {
  ipcMain.handle("state:get", () => ctx.getState());

  ipcMain.handle("budget:refresh", async () => {
    await ctx.refreshBudgetAndBadge();
    return ctx.getAccountSummary();
  });

  ipcMain.handle("secrets:get", async () => {
    const { apiKey, sessionCookie } = await ctx.store.get(["apiKey", "sessionCookie"]);
    return { apiKey: apiKey ?? "", sessionCookie: sessionCookie ?? "" };
  });

  ipcMain.handle("secrets:set", async (_e, patch) => {
    const clean = {};
    if (typeof patch.apiKey === "string") clean.apiKey = patch.apiKey.trim();
    if (typeof patch.sessionCookie === "string") clean.sessionCookie = patch.sessionCookie.trim();
    await ctx.store.set(clean);
    return { ok: true };
  });

  ipcMain.handle("settings:save", async (_e, patch) => {
    const { settings: prev = {} } = await ctx.store.get("settings");
    const next = { ...prev, ...patch };
    await ctx.store.set({ settings: next });
    await ctx.applySettingsSideEffects(next);
    return { ok: true };
  });

  ipcMain.handle("chat:get", async () => {
    const { conversation, models, defaultModel } = await ctx.store.get([
      "conversation",
      "models",
      "defaultModel",
    ]);
    return {
      conversation: Array.isArray(conversation) ? conversation : [],
      models,
      defaultModel,
    };
  });

  ipcMain.handle("chat:save", async (_e, patch) => {
    const clean = {};
    if (Array.isArray(patch.conversation)) clean.conversation = patch.conversation;
    if (typeof patch.defaultModel === "string") clean.defaultModel = patch.defaultModel;
    await ctx.store.set(clean);
    return { ok: true };
  });

  ipcMain.handle("chat:send", (event, payload) => {
    ctx.streamChatTo(event.sender, payload);
    return { ok: true };
  });

  ipcMain.handle("models:refresh", async () => {
    const { apiKey } = await ctx.store.get("apiKey");
    if (!apiKey) return { ok: false, error: "no-key" };
    const r = await ctx.fetchModels(apiKey);
    if (r.ok) await ctx.store.set({ models: r.models });
    return r;
  });

  ipcMain.handle("app:openExternal", (_e, url) => {
    if (typeof url === "string" && /^https?:\/\//.test(url)) {
      shell.openExternal(url);
      return { ok: true };
    }
    return { ok: false, error: "bad-url" };
  });

  ipcMain.handle("app:openChat", () => ctx.windows.openChat());
  ipcMain.handle("app:openPanel", (_e, view) => ctx.windows.openPanel(view ?? null));
  ipcMain.handle("app:quit", () => ctx.quit());

  // fenêtre cachée de rendu du badge
  ipcMain.on("badge:ready", () => ctx.onBadgeReady());
  ipcMain.on("badge:images", (_e, images) => ctx.tray.onBadgeImages(images));
}

module.exports = { registerIpc };
