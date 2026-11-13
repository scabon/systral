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
  let badgeWin = null;
  let mini = null;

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

  // Petite fenêtre « barre des tâches » (option taskbarBadge) : affiche le %
  // en grand et donne à l'app un bouton dans la taskbar, ce qui permet au
  // badge natif Windows (app.setBadgeCount) de s'afficher dessus.
  function ensureMini() {
    if (mini && !mini.isDestroyed()) return mini;
    mini = new BrowserWindow({
      width: 180,
      height: 150,
      resizable: false,
      minimizable: true,
      maximizable: false,
      fullscreenable: false,
      show: false,
      autoHideMenuBar: true,
      title: "Systral",
      backgroundColor: ctx.nativeTheme.shouldUseDarkColors ? "#1e1e1e" : "#ffffff",
      webPreferences: baseWebPrefs(),
    });
    mini.loadFile(path.join(__dirname, "..", "renderer", "mini", "mini.html"));
    mini.on("closed", () => (mini = null));
    return mini;
  }

  function showMini() {
    const w = ensureMini();
    if (!w.isVisible()) w.show();
    // On ne garde que le bouton dans la taskbar : la fenêtre se réduit aussitôt,
    // le badge natif (app.setBadgeCount) s'affiche sur le bouton — comportement
    // « X notifications » de Teams/Outlook. Clic sur le bouton pour rouvrir.
    w.minimize();
  }

  function hideMini() {
    if (mini && !mini.isDestroyed()) mini.hide();
  }

  return {
    get panel() {
      return panel;
    },
    get badgeWin() {
      return badgeWin;
    },
    get mini() {
      return mini;
    },

    showMini,
    hideMini,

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

    requestBadgeRender(payload) {
      const win = ensureBadgeRenderer();
      const send = () => win.webContents.send("badge:render", payload);
      if (win.webContents.isLoading()) win.webContents.once("did-finish-load", send);
      else send();
    },

    broadcast(channel, payload) {
      for (const win of [panel, mini]) {
        if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
          win.webContents.send(channel, payload);
        }
      }
    },
  };
}

module.exports = { createWindows };
