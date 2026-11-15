// Systral - fenêtre de l'app : le panneau (conso/réglages), ouverte au
// démarrage. La croix réduit la fenêtre dans la barre des tâches (le badge
// natif y reste visible) ; « Quitter » (menu du panneau) ferme l'app.

const path = require("node:path");

const { BrowserWindow, screen } = require("electron");

const PRELOAD = path.join(__dirname, "..", "preload.js");
const ICON = path.join(__dirname, "..", "..", "assets", "icons", "icon-256.png");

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

  function ensurePanel() {
    if (panel && !panel.isDestroyed()) return panel;
    panel = new BrowserWindow({
      width: 400,
      height: 620, // ajusté au contenu de la vue active au 1er chargement (panel:resize)
      useContentSize: true,
      minWidth: 360,
      minHeight: 480,
      show: false,
      autoHideMenuBar: true,
      title: "Systral",
      icon: ICON,
      backgroundColor: ctx.nativeTheme.shouldUseDarkColors ? "#1e1e1e" : "#ffffff",
      webPreferences: baseWebPrefs(),
    });
    panel.loadFile(path.join(__dirname, "..", "renderer", "panel", "panel.html"));
    panel.on("close", (e) => {
      if (!ctx.isQuitting) {
        // La croix ne ferme pas l'app : elle réduit la fenêtre dans la
        // taskbar, où le badge natif (app.setBadgeCount) reste visible.
        e.preventDefault();
        panel.minimize();
      }
    });
    panel.on("closed", () => (panel = null));
    return panel;
  }

  return {
    get panel() {
      return panel;
    },

    openPanel(view) {
      // Sans vue demandée (jump list « Panneau », clic icône dock, clic sur
      // une notification), on revient toujours à la vue principale — sinon
      // la fenêtre restait sur la vue courante (ex. changelog) et l'action
      // « Panneau » semblait ne rien faire.
      if (!view) view = "main";
      const win = ensurePanel();
      const send = () => win.webContents.send("panel:showView", view);
      if (win.webContents.isLoading()) win.webContents.once("did-finish-load", send);
      else send();
      win.show();
      if (win.isMinimized()) win.restore();
      win.focus();
    },

    // Le renderer envoie la hauteur naturelle de la vue active : la fenêtre
    // épouse son contenu (clamp : minHeight 480, max 90 % de l'écran).
    resizePanel(h) {
      if (!panel || panel.isDestroyed()) return;
      if (typeof h !== "number" || !Number.isFinite(h)) return;
      const workArea = screen?.getPrimaryDisplay()?.workAreaSize?.height ?? 900;
      const max = Math.floor(workArea * 0.9);
      const height = Math.max(480, Math.min(max, Math.round(h)));
      const [w] = panel.getContentSize();
      panel.setContentSize(w, height);
    },

    togglePanel() {
      const win = ensurePanel();
      if (win.isVisible() && !win.isMinimized()) win.minimize();
      else {
        win.show();
        if (win.isMinimized()) win.restore();
        win.focus();
      }
    },

    broadcast(channel, payload) {
      if (panel && !panel.isDestroyed() && !panel.webContents.isDestroyed()) {
        panel.webContents.send(channel, payload);
      }
    },
  };
}

module.exports = { createWindows };
