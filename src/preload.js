// Systral - preload : pont minimal et explicite entre le main et les
// renderers (contextIsolation, sandbox). Aucune API Node exposée.

const { contextBridge, ipcRenderer } = require("electron");

function on(channel, cb) {
  const listener = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld("systral", {
  platform: process.platform,

  getState: () => ipcRenderer.invoke("state:get"),
  refreshBudget: () => ipcRenderer.invoke("budget:refresh"),

  getSecrets: () => ipcRenderer.invoke("secrets:get"),
  setSecrets: (patch) => ipcRenderer.invoke("secrets:set", patch),
  saveSettings: (patch) => ipcRenderer.invoke("settings:save", patch),
  authStatus: () => ipcRenderer.invoke("auth:status"),
  authLogin: () => ipcRenderer.invoke("auth:login"),
  authLogout: () => ipcRenderer.invoke("auth:logout"),

  getChatState: () => ipcRenderer.invoke("chat:get"),
  saveChatState: (patch) => ipcRenderer.invoke("chat:save", patch),
  sendChat: (payload) => ipcRenderer.invoke("chat:send", payload),
  onChatEvent: (cb) => on("chat:event", cb),
  refreshModels: () => ipcRenderer.invoke("models:refresh"),

  onStoreChanged: (cb) => on("store:changed", cb),
  onBadgeChanged: (cb) => on("badge:changed", cb),
  onSettingsChanged: (cb) => on("settings:changed", cb),
  onShowView: (cb) => on("panel:showView", cb),

  openExternal: (url) => ipcRenderer.invoke("app:openExternal", url),
  openChatWindow: () => ipcRenderer.invoke("app:openChat"),
  openPanelWindow: (view) => ipcRenderer.invoke("app:openPanel", view),
  quit: () => ipcRenderer.invoke("app:quit"),

  // fenêtre cachée de rendu du badge
  badgeReady: () => ipcRenderer.send("badge:ready"),
  sendBadgeImages: (images) => ipcRenderer.send("badge:images", images),
  onBadgeRender: (cb) => on("badge:render", cb),
});
