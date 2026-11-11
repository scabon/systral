// Systral - fenêtres de l'app : panneau (équivalent pop-up), chat
// (équivalent side panel) et fenêtre cachée de rendu de l'icône badgée.

const path = require("node:path");
const { BrowserWindow } = require("electron");

const PRELOAD = path.join(__dirname, "..", "preload.js");

function baseWebPrefs() {
  return {
    preload: PRELOAD,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };
}

function createWindows(ctx) {
  let panel = null;
  let chat = null;
  let badgeWin = null;

  function ensurePanel() {
    if (panel && !panel.isDestroyed()) return panel;
    panel = new BrowserWindow({
      width: 400,
      height: 680,
      minWidth: 360,
      minHeight: 480,
      show: false,
      autoHideMenuBar: true,
      title: "Systral",
      backgroundColor: ctx.nativeTheme.shouldUseDarkColors ? "#1e1e1e" : "#ffffff",
      webPreferences: baseWebPrefs(),
    });
    panel.loadFile(path.join(__dirname, "..", "renderer", "panel", "panel.html"));
    panel.on("close", (e) => {
      if (!ctx.isQuitting) {
        e.preventDefault();
        panel.hide();
      }
    });
    panel.on("closed", () => (panel = null));
    return panel;
  }

  function ensureChat() {
    if (chat && !chat.isDestroyed()) return chat;
    chat = new BrowserWindow({
      width: 720,
      height: 780,
      minWidth: 420,
      minHeight: 480,
      show: false,
      autoHideMenuBar: true,
      title: "Systral",
      backgroundColor: ctx.nativeTheme.shouldUseDarkColors ? "#1e1e1e" : "#ffffff",
      webPreferences: baseWebPrefs(),
    });
    chat.loadFile(path.join(__dirname, "..", "renderer", "chat", "chat.html"));
    chat.on("close", (e) => {
      if (!ctx.isQuitting) {
        e.preventDefault();
        chat.hide();
      }
    });
    chat.on("closed", () => (chat = null));
    return chat;
  }

  // Fenêtre cachée qui dessine l'icône du tray avec le badge % sur un
  // <canvas> (seul moyen fiable cross-plateforme d'écrire du texte sur
  // l'icône : nativeImage ne rasterise pas le texte, et seul macOS a un
  // vrai badge dock).
  function ensureBadgeRenderer() {
    if (badgeWin && !badgeWin.isDestroyed()) return badgeWin;
    badgeWin = new BrowserWindow({
      width: 8,
      height: 8,
      show: false,
      focusable: false,
      skipTaskbar: true,
      webPreferences: baseWebPrefs(),
    });
    badgeWin.loadFile(path.join(__dirname, "..", "renderer", "badge", "badge.html"));
    badgeWin.on("closed", () => (badgeWin = null));
    return badgeWin;
  }

  return {
    get panel() {
      return panel;
    },
    get chat() {
      return chat;
    },
    get badgeWin() {
      return badgeWin;
    },

    openPanel(view) {
      const win = ensurePanel();
      if (view) {
        const send = () => win.webContents.send("panel:showView", view);
        if (win.webContents.isLoading()) win.webContents.once("did-finish-load", send);
        else send();
      }
      if (win.isVisible() && !view) win.hide();
      else {
        win.show();
        win.focus();
      }
    },

    togglePanel() {
      const win = ensurePanel();
      if (win.isVisible()) win.hide();
      else {
        win.show();
        win.focus();
      }
    },

    openChat() {
      const win = ensureChat();
      win.show();
      win.focus();
    },

    requestBadgeRender(payload) {
      const win = ensureBadgeRenderer();
      const send = () => win.webContents.send("badge:render", payload);
      if (win.webContents.isLoading()) win.webContents.once("did-finish-load", send);
      else send();
    },

    broadcast(channel, payload) {
      for (const win of [panel, chat]) {
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send(channel, payload);
        }
      }
    },
  };
}

module.exports = { createWindows };
