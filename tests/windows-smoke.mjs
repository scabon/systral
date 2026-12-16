// Smoke test de src/main/windows.js SANS Electron : le module "electron" est
// mocké via Module._load. Vérifie que openPanel() relaie toujours
// "panel:showView" au renderer, avec "main" comme vue par défaut, et que
// resizePanel() clampe la hauteur demandée (min 480, max 680 fixe).
// Régression : la jump list « Panneau » (openPanel() sans vue) n'envoyait
// rien si la fenêtre était déjà ouverte sur une autre vue (ex. changelog).
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Module = require("node:module");

let failures = 0;
const check = (name, ok, extra = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

function makeFakeWindow() {
  const sends = [];
  const onceCbs = {};
  const sizes = [];
  let loading = true;
  return {
    sends,
    sizes,
    setLoading(v) {
      loading = v;
    },
    fire(ev) {
      const cb = onceCbs[ev];
      if (cb) cb();
    },
    isDestroyed: () => false,
    isMinimized: () => false,
    show() {},
    restore() {},
    focus() {},
    minimize() {},
    on() {},
    loadFile() {},
    getContentSize: () => [400, 620],
    setContentSize: (w, h) => sizes.push([w, h]),
    webContents: {
      isLoading: () => loading,
      once: (ev, cb) => {
        onceCbs[ev] = cb;
      },
      send: (ch, payload) => sends.push([ch, payload]),
      isDestroyed: () => false,
      setWindowOpenHandler: (fn) => {
        nav.openHandler = fn;
      },
      on: (ev, cb) => {
        nav[ev] = cb;
      },
    },
  };
}

const nav = {}; // handlers de navigation posés par windows.js
const opened = []; // URLs envoyées à shell.openExternal
const fakeWin = makeFakeWindow();
class FakeBrowserWindow {
  constructor() {
    return fakeWin; // un constructeur qui retourne un objet remplace `this`
  }
}

const origLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") {
    return {
      BrowserWindow: FakeBrowserWindow,
      shell: { openExternal: async (u) => opened.push(u) },
    };
  }
  return origLoad.call(this, request, ...rest);
};
const { createWindows } = require("../src/main/windows.js");
Module._load = origLoad;

const ctx = { isQuitting: false, nativeTheme: { shouldUseDarkColors: false } };
const windows = createWindows(ctx);
const sent = (v) => fakeWin.sends.some(([ch, p]) => ch === "panel:showView" && p === v);

// 1) page en cours de chargement : rien n'est envoyé avant did-finish-load
windows.openPanel();
check("openPanel() pendant le chargement : envoi différé", fakeWin.sends.length === 0);
fakeWin.fire("did-finish-load");
check("openPanel() sans vue -> panel:showView main", sent("main"), JSON.stringify(fakeWin.sends));

// 2) page chargée : openPanel("changelog") envoie la vue demandée aussitôt
fakeWin.setLoading(false);
fakeWin.sends.length = 0;
windows.openPanel("changelog");
check("openPanel(changelog) -> showView changelog", sent("changelog"));

// 3) fenêtre déjà ouverte sur une autre vue : openPanel() ramène à main
fakeWin.sends.length = 0;
windows.openPanel();
check("openPanel() sans vue -> retour main (fix jump list Panneau)", sent("main"));

// 4) openPanel(null) (IPC app:openPanel sans view) -> main aussi
fakeWin.sends.length = 0;
windows.openPanel(null);
check("openPanel(null) -> main", sent("main"));

// 5) resizePanel : la fenêtre épouse le contenu, clamp [480, 680]
windows.resizePanel(520);
check("resizePanel(520) -> [400, 520]", fakeWin.sizes.at(-1)?.[0] === 400 && fakeWin.sizes.at(-1)[1] === 520, JSON.stringify(fakeWin.sizes.at(-1)));
windows.resizePanel(10);
check("resizePanel clamp min 480", fakeWin.sizes.at(-1)[1] === 480, JSON.stringify(fakeWin.sizes.at(-1)));
windows.resizePanel(99999);
check("resizePanel clamp max 680", fakeWin.sizes.at(-1)[1] === 680, JSON.stringify(fakeWin.sizes.at(-1)));
windows.resizePanel("nope");
check("resizePanel ignore un non-nombre", fakeWin.sizes.at(-1)[1] === 680, JSON.stringify(fakeWin.sizes.at(-1)));

// 6) garde-fous de navigation : la fenêtre n'affiche que panel.html
const deny = nav.openHandler?.({ url: "https://example.com/x" });
check("window.open -> deny + navigateur par défaut", deny?.action === "deny" && opened.at(-1) === "https://example.com/x");
nav.openHandler?.({ url: "file:///C:/Windows/win.ini" });
check("window.open file:// -> rien d'ouvert", opened.at(-1) === "https://example.com/x");
let prevented = false;
nav["will-navigate"]?.({ preventDefault: () => (prevented = true) }, "mailto:support@cabon14.com");
check("will-navigate bloqué, mailto -> client mail", prevented && opened.at(-1) === "mailto:support@cabon14.com");

console.log(failures ? "FAIL" : "PASS");
process.exit(failures ? 1 : 0);
