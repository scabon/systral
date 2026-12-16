// Systral - fenêtre de l'app : le panneau (conso/réglages), ouverte au
// démarrage. La croix réduit la fenêtre dans la barre des tâches (le badge
// natif y reste visible) ; « Quitter » (menu du panneau) ferme l'app.

const path = require("node:path");
const fs = require("node:fs");

const { BrowserWindow, shell } = require("electron");

const PRELOAD = path.join(__dirname, "..", "preload.js");
// Icône de la fenêtre = icon.ico multi-tailles (16/32/48/256). Un PNG 256
// laissait la barre des tâches afficher un carré blanc (ICON_SMALL non
// dérivé). En packagé, Windows ne lit pas dans l'asar : icon.ico est shipé
// hors asar via extraResources (resources/icons/icon.ico) ; en dev on
// retombe sur le fichier source du repo.
const resIcon = process.resourcesPath ? path.join(process.resourcesPath, "icons", "icon.ico") : "";
const devIcon = path.join(__dirname, "..", "..", "assets", "icons", "icon.ico");
const ICON = resIcon && fs.existsSync(resIcon) ? resIcon : devIcon;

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
    // La fenêtre n'affiche QUE panel.html : toute navigation ou ouverture de
    // fenêtre (lien oublié, contenu injecté) est bloquée ; les liens http(s)
    // partent dans le navigateur par défaut.
    const openOutside = (url) => {
      if (/^(https:\/\/|mailto:)/.test(url)) shell.openExternal(url).catch(() => {});
    };
    panel.webContents.setWindowOpenHandler(({ url }) => {
      openOutside(url);
      return { action: "deny" };
    });
    panel.webContents.on("will-navigate", (e, url) => {
      e.preventDefault();
      openOutside(url);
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
    // épouse son contenu (clamp : min 480, max 680 fixe — la taille d'avant
    // suffisait aux vues doc, une fenêtre plus haute que large fait bizarre).
    resizePanel(h) {
      if (!panel || panel.isDestroyed()) return;
      if (typeof h !== "number" || !Number.isFinite(h)) return;
      const height = Math.max(480, Math.min(680, Math.round(h)));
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
