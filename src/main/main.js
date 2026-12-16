// Systral - process main Electron.
// App fenêtre multiplateforme : fenêtre panneau (conso/réglages) ouverte au
// démarrage + badge natif de la barre des tâches (Windows packagé MSIX :
// badge numérique WinRT via BadgeUpdateManager, voir winbadge.js ; sinon
// app.setBadgeCount ; macOS : texte sur le dock). Plus de systray.
// BYOK : la clé API ne sort jamais de la machine ; elle est stockée chiffrée
// (safeStorage) dans le store JSON (userData, droits 600) — obtenue par browser
// sign-in (console.mistral.ai), jamais saisie à la main ni loggée.
//
//   npm start          lance l'app (fenêtre ouverte)
//   npm run smoke      electron . --smoke : auto-vérification sans GUI
//   npm test           tests Node des modules purs (voir tests/)

const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { app, Menu, Notification, nativeTheme, powerMonitor, shell } = require("electron");

// AppUserModelID fixe (domaine possédé) : groupement propre du bouton dans la
// barre des tâches Windows, même en dev. En mode PACKAGÉ (appx Store), le bouton
// taskbar utilise le PFN du package comme AUMID : si on garde l'appId, la jump
// list écrite sous l'appId n'apparaît pas au clic droit (vu 2026-12-03).
let aumid = "com.cabon14.systral";
// Détection "packagé" fiable en dev register aussi : AppxManifest.xml à la
// racine du package (app.isPackaged ne voit que WindowsApps\...).
const pkgRoot = path.join(process.resourcesPath, "..", "..");
// Packagé MSIX/APPX (install Store ou dev register) : seul cas où Windows
// accorde le badge numérique WinRT (BadgeUpdateManager) — voir winbadge.js.
const packagedApp = fs.existsSync(path.join(pkgRoot, "AppxManifest.xml"));
if (packagedApp) {
  const m = process.execPath.match(/WindowsApps[\\/]+([^\\/]+)/i);
  if (m) {
    aumid = m[1]; // install Store : C:\Program Files\WindowsApps\<PFN>\...
  } else {
    // dev register (Add-AppxPackage -Register sur un dossier) : lire le PFN du
    // package dont l'InstallLocation est la racine du .appx décompressé
    try {
      const out = require("node:child_process").execFileSync(
        "powershell",
        ["-NoProfile", "-Command",
          "(Get-AppxPackage | Where-Object { $_.InstallLocation -and $_.InstallLocation.TrimEnd([char]92) -eq $env:SYSTRAL_PKG_ROOT }).PackageFamilyName"],
        { encoding: "utf8", timeout: 8000, env: { ...process.env, SYSTRAL_PKG_ROOT: pkgRoot } }
      );
      if (out.trim()) aumid = out.trim();
    } catch { /* garde l'appId */ }
  }
}
app.setAppUserModelId(aumid);

// Icône de l'AUMID lue par le shell pour le bouton taskbar (si l'icône de la
// fenêtre n'est pas retenue) : DefaultIcon -> icon.ico multi-tailles déployé
// hors asar (resources/icons/icon.ico) ; en dev, le .ico du repo. Le .ico
// vaut mieux que <exe>,0 : la taskbar lit directement les petites entrées DIB.
if (process.platform === "win32") {
  const resIcon = path.join(process.resourcesPath, "icons", "icon.ico");
  const devIcon = path.join(__dirname, "..", "..", "assets", "icons", "icon.ico");
  const aumidIcon = fs.existsSync(resIcon) ? resIcon : devIcon;
  try {
    require("node:child_process").execFileSync(
      "reg",
      [
        "add",
        "HKCU\\Software\\Classes\\AppUserModelId\\" + aumid + "\\DefaultIcon",
        "/ve",
        "/d",
        `${aumidIcon},0`,
        "/f",
      ],
      { stdio: "ignore" }
    );
  } catch {
    // reg indisponible : ignoré, l'icône fenêtre reste le canal principal
  }
}

const I18N = require("../shared/i18n.js");
const badgeCore = require("../shared/badge-core.js");
const { createStore } = require("./store.js");
const budget = require("./budget.js");
const winBadge = require("./winbadge.js");
const taskbar = require("./taskbar.js");
const auth = require("./auth.js");
const { createWindows } = require("./windows.js");
const { registerIpc } = require("./ipc.js");

const SMOKE = process.argv.includes("--smoke");
const PROBE = process.argv.includes("--probe");
const SIGNIN_DEBUG = process.argv.includes("--signin-debug");

// ---------- contexte partagé ----------

const ctx = {
  isQuitting: false,
  nativeTheme,
  store: null,
  windows: null,
  auth,
};

function tFor(settings) {
  return I18N.makeT(I18N.resolveLang(settings?.lang, app.getLocale()));
}

function resolveLangFor(settings) {
  return I18N.resolveLang(settings?.lang, app.getLocale());
}

async function getSettings() {
  const { settings } = await ctx.store.get("settings");
  return { ...badgeCore.DEFAULT_SETTINGS, ...(settings ?? {}) };
}

async function getBadgeState() {
  const settings = await getSettings();
  const st = await ctx.store.get("accountBudget");
  return badgeCore.computeBadgeState({
    settings,
    accountBudget: st.accountBudget,
  });
}

async function getState() {
  const settings = await getSettings();
  const st = await ctx.store.get([
    "accountBudget",
    "accountBudgetError",
    "subscriptionPlan",
    "subscriptionPlanError",
  ]);
  const badge = await getBadgeState();
  return {
    ok: true,
    version: app.getVersion(),
    lang: resolveLangFor(settings),
    badge,
    accountConnected: await auth.isConnected().catch(() => false),
    // pas de trousseau système (Linux sans keyring) : clé gardée en mémoire
    // seulement, jamais écrite en clair -> reconnexion au prochain lancement
    keyMemoryOnly: auth.isMemoryOnly(),
    settings: {
      warnPct: settings.warnPct,
      dangerPct: settings.dangerPct,
      lang: settings.lang ?? "system",
      theme: settings.theme ?? "system",
      alertsEnabled: settings.alertsEnabled !== false,
      alertPct: settings.alertPct ?? 90,
      notifyOnReset: settings.notifyOnReset !== false,
      autostart: settings.autostart === true,
      taskbarBadge: settings.taskbarBadge !== false,
      taskbarProgress: settings.taskbarProgress ?? "projection",
    },
    account: {
      accountBudget: st.accountBudget ?? null,
      accountBudgetError: st.accountBudgetError ?? null,
      subscriptionPlan: st.subscriptionPlan ?? null,
      subscriptionPlanError: st.subscriptionPlanError ?? null,
    },
  };
}

async function getAccountSummary() {
  const st = await ctx.store.get([
    "accountBudget",
    "accountBudgetError",
    "subscriptionPlan",
    "subscriptionPlanError",
  ]);
  return st;
}

// ---------- badge + notifications ----------

async function updateBadge() {
  const settings = await getSettings();
  const state = await getBadgeState();
  const t = tFor(settings);

  const { alertState, resetNotif } = await ctx.store.get(["alertState", "resetNotif"]);
  const a = badgeCore.checkAlert(state, settings, alertState);
  const r = badgeCore.checkReset(state, settings, resetNotif);
  const patch = {};
  if (a.alertState !== alertState) patch.alertState = a.alertState;
  if (r.resetNotif !== resetNotif) patch.resetNotif = r.resetNotif;
  if (Object.keys(patch).length) await ctx.store.set(patch);

  if (a.notify) {
    const amount =
      state.mode === "account" && state.total != null
        ? `${state.spent} ${state.currency} / ${state.total} ${state.currency}`
        : "";
    const n = new Notification({
      title: t("notif_title", { pct: state.pct }),
      body: t("notif_body", { label: t(state.labelKey), pct: state.pct, amount }),
    });
    n.on("click", () => ctx.windows.openPanel());
    n.show();
  }
  if (r.notify) {
    const n = new Notification({
      title: t("notif_reset_title"),
      body: t("notif_reset_body"),
    });
    n.on("click", () => ctx.windows.openPanel());
    n.show();
  }

  // Badge natif :
  // - macOS : texte « 42 % » sur l'icône du dock (app.dock.setBadge) ;
  // - Windows PACKAGÉ (MSIX) : badge numérique de la barre des tâches via
  //   l'API WinRT BadgeUpdateManager (winbadge.js). app.setBadgeCount n'y est
  //   qu'un overlay 16x16 (ITaskbarList3::SetOverlayIcon), ignoré par le shell
  //   Windows 11 (petites icônes forcées) — d'où aucun badge visible sinon ;
  // - Windows unpackagé / Linux : app.setBadgeCount (overlay, visible seulement
  //   en grandes icônes ex. Windows 10 ; Linux Unity), ignoré ailleurs.
  const showBadge = settings.taskbarBadge !== false && state.pct != null;
  if (process.platform === "darwin" && app.dock) {
    app.dock.setBadge(showBadge ? `${state.pct}%` : "");
  } else if (process.platform === "win32" && packagedApp) {
    const r = winBadge.setBadge({
      pct: showBadge ? state.pct : null,
      platform: process.platform,
      packaged: packagedApp,
    });
    if (!r.ok) console.error("[systral] badge WinRT:", r.error);
  } else {
    try {
      app.setBadgeCount(showBadge ? state.pct : 0);
    } catch {
      // setBadgeCount non supporté (ex. Linux sans Unity) : ignoré
    }
  }

  // Barre de progression sous l'icône taskbar (Windows uniquement, MSIX ou
  // non) : "month" = avancement du mois, "projection" = conso projetée à la
  // fin du mois, cappée à 100 % et passée en rouge au-delà. Indépendante du
  // badge : elle ne requiert pas l'identité de package.
  const prog = badgeCore.taskbarProgressFor(
    settings.taskbarProgress ?? "projection",
    showBadge ? state.pct : null,
    state.resetAt
  );
  const pr = taskbar.applyTaskbarProgress(ctx.windows.panel, prog);
  if (!pr.ok) console.error("[systral] taskbar progress:", pr.error);

  ctx.windows.broadcast("badge:changed", state);
}

// ---------- conso réelle du compte ----------

async function refreshBudgetAndBadge() {
  // Clé API obtenue par browser sign-in (stockée chiffrée via safeStorage),
  // envoyée en Bearer à api.mistral.ai — jamais de cookie de session. Non
  // connecté = on saute les appels compte sans erreur affichée (le panneau
  // propose le bouton « Se connecter »).
  const apiKey = await auth.getApiKey().catch(() => null);
  if (apiKey) {
    const settings = await getSettings();
    await budget.refreshAccount({
      store: ctx.store,
      apiKey,
      t: tFor(settings), // erreurs du bandeau traduites (port netstral 76cd6aa)
    });
  } else {
    await ctx.store.set({
      accountBudgetError: null,
      subscriptionPlanError: null,
    });
  }
  await updateBadge();
}

// ---------- réglages : effets de bord ----------

async function applySettingsSideEffects(settings) {
  nativeTheme.themeSource =
    settings.theme === "dark" ? "dark" : settings.theme === "light" ? "light" : "system";
  // isPackaged : une instance dev (electron .) ne doit jamais écrire dans la
  // clé Run — sinon on se retrouve avec des entrées "electron.exe" du dossier
  // node_modules au démarrage de Windows (vu le 2026-11-26).
  if (app.isPackaged && typeof settings.autostart === "boolean") {
    try {
      app.setLoginItemSettings({ openAtLogin: settings.autostart });
    } catch (err) {
      console.error("[systral] setLoginItemSettings:", err.message);
    }
  }
  await updateBadge();
  buildOsMenus(settings); // libellés de la jump list / du menu dock suivent la langue
  ctx.windows.broadcast("settings:changed", settings);
}

// ---------- actions (menu clic droit sur l'icône taskbar/dock) ----------

const OS_ACTIONS = ["open-chat", "refresh", "panel", "settings", "help", "changelog", "about", "exit"];

function actionFromArgs(argv) {
  const a = argv.find((x) => x.startsWith("--systral-action="));
  const name = a ? a.slice("--systral-action=".length) : null;
  return OS_ACTIONS.includes(name) ? name : null;
}

function doAction(name) {
  switch (name) {
    case "open-chat":
      shell.openExternal("https://chat.mistral.ai/");
      break;
    case "refresh":
      refreshBudgetAndBadge().catch((e) => console.error(e));
      break;
    case "panel":
      ctx.windows.openPanel();
      break;
    case "exit":
      // Atteint uniquement dans la 1re instance (second-instance y relaye
      // l'action ; la 2e quitte avant via !hasInstanceLock) -> quit() sûr.
      quit();
      break;
    default:
      ctx.windows.openPanel(name); // settings | help | changelog | about
  }
}

// Windows : jump list (clic droit sur l'icône de la barre des tâches) — les
// entrées relancent process.execPath avec --systral-action=<x>, repris au
// démarrage et dans second-instance. macOS : menu clic droit sur l'icône du
// dock, avec handlers directs.
function buildOsMenus(settings) {
  const t = tFor(settings);
  const items = [
    { label: t("menu_openChat"), action: "open-chat" },
    { label: t("menu_refresh"), action: "refresh" },
    { type: "separator" },
    { label: t("menu_panel"), action: "panel" },
    { label: t("menu_settings"), action: "settings" },
    { label: t("menu_help"), action: "help" },
    { label: t("menu_changelog"), action: "changelog" },
    { label: t("menu_about"), action: "about" },
    { type: "separator" },
    { label: t("menu_quit"), action: "exit" },
  ];
  if (process.platform === "win32") {
    // En dev (electron.exe <app>), il faut passer le chemin ABSOLU de l'app :
    // un "." relatif ne résout plus depuis le cwd de la jump list et Electron
    // ouvrirait sa fenêtre par défaut. En prod, execPath est déjà l'app.
    // Ne forward que les flags sûrs : --enable-logging (posé par le script
    // d'install pour diagnostiquer) ne doit PAS partir dans la jump list, sinon
    // chaque clic relance un process en mode log (flash console possible).
    const extraFlags = process.argv
      .slice(1)
      .filter((a) => a === "--no-sandbox");
    const baseArgs = process.defaultApp ? [app.getAppPath(), ...extraFlags] : [...extraFlags];
    // Vérifié le 2026-11-14 sur le build packagé (win-unpacked) : setJumpList
    // écrit bien le CustomDestinations de l'AppUserModelID (7 tâches), le
    // fichier persiste après quit, et l'arg --systral-action= arrive via
    // second-instance. Pièges (testés par probe) : `args` doit être une
    // STRING (join), et iconPath exige iconIndex (les deux ensemble, sinon
    // throw "Argument must be null or an array of categories" et RIEN n'est
    // écrit). Icônes par action : assets/icons/actions/<action>.ico générés
    // par tools/gen-icons.js. IMPORTANT : le shell Windows ne lit PAS dans
    // l'asar — les icônes sont shipées hors asar via extraResources
    // (resources/icons/actions/) et iconPath pointe vers ce vrai chemin
    // disque ; en dev on retombe sur le dossier source du repo.
    const resActions = path.join(process.resourcesPath, "icons", "actions");
    const devActions = path.join(__dirname, "..", "..", "assets", "icons", "actions");
    const actionsDir = fs.existsSync(path.join(resActions, "open-chat.ico")) ? resActions : devActions;
    try {
      app.setJumpList([
        {
          type: "tasks",
          items: items
            .filter((i) => i.action)
            .map((i) => ({
              type: "task",
              title: i.label,
              program: process.execPath,
              args: [...baseArgs, `--systral-action=${i.action}`].join(" "),
              iconPath: path.join(actionsDir, `${i.action}.ico`),
              iconIndex: 0,
            })),
        },
      ]);
    } catch {
      // setJumpList indisponible : ignoré
    }
  } else if (process.platform === "darwin" && app.dock) {
    app.dock.setMenu(
      Menu.buildFromTemplate(
        items.map((i) =>
          i.type === "separator"
            ? { type: "separator" }
            : { label: i.label, click: () => doAction(i.action) }
        )
      )
    );
  }
}

// ---------- wiring ----------

function quit() {
  ctx.isQuitting = true;
  app.quit();
}

app.on("second-instance", (_e, commandLine) => {
  // clic sur une entrée de la jump list Windows : l'action arrive en argument
  const a = actionFromArgs(commandLine);
  if (a) doAction(a);
  else ctx.windows?.openPanel();
});

app.on("window-all-closed", () => {
  // app fenêtre classique : fermer la dernière fenêtre quitte l'app
  // (la croix réduit la fenêtre dans la taskbar, elle ne la ferme pas)
  app.quit();
});

app.on("activate", () => {
  // macOS : clic sur l'icône du dock
  ctx.windows?.openPanel();
});

app.on("before-quit", () => {
  ctx.isQuitting = true;
});

// Répare l'icône des raccourcis .lnk créés par l'installeur NSIS :
// electron-builder appelle WinShell::SetLnkAUMI juste après CreateShortcut et
// ce plugin réécrit le .lnk en corrompant IconLocation (chaîne tronquée
// "exe?,0" constatée le 2026-11-27, reproductible sur machine propre) -> le
// shell affiche l'icône générique blanche, y compris épinglé dans la barre des
// tâches. On remet IconLocation = <exe>,0 une fois par installation (marqueur
// dans le store). Best effort : aucune erreur ne doit bloquer le démarrage.
async function fixShortcutIcons() {
  if (process.platform !== "win32" || !app.isPackaged) return;
  try {
    const { lnkIconFixedV1 } = await ctx.store.get("lnkIconFixedV1");
    if (lnkIconFixedV1) return;
    const esc = (s) => s.replace(/'/g, "''");
    const exe = esc(process.execPath);
    const pinnedDir = path.join(
      app.getPath("appData"), "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar"
    );
    // tous les .lnk Systral épinglés (y compris un éventuel « Systral (2).lnk »
    // créé par Windows en cas de collision de nom) : l'icône doit être bonne
    // partout, sinon c'est le doublon qui est épinglé et il garde la mauvaise.
    const pinnedLnks = fs.existsSync(pinnedDir)
      ? fs.readdirSync(pinnedDir).filter((f) => /^Systral.*\.lnk$/i.test(f)).map((f) => path.join(pinnedDir, f))
      : [];
    const candidates = [
      path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Systral.lnk"),
      ...pinnedLnks,
      path.join(app.getPath("desktop"), "Systral.lnk"),
    ].filter((p) => fs.existsSync(p));
    if (candidates.length) {
      const ps =
        "$w=New-Object -ComObject WScript.Shell;" +
        candidates.map((t) => `$l=$w.CreateShortcut('${esc(t)}');$l.IconLocation='${exe},0';$l.Save()`).join(";");
      require("node:child_process").execFileSync(
        "powershell",
        ["-NoProfile", "-NonInteractive", "-Command", ps],
        { stdio: "ignore", timeout: 20000 }
      );
      // notifie le shell que les icônes de raccourcis ont changé
      require("node:child_process").execFileSync("ie4uinit.exe", ["-ClearIconCache"], { stdio: "ignore", timeout: 10000 });
    }
    await ctx.store.set({ lnkIconFixedV1: true });
  } catch (err) {
    console.error("[systral] fixShortcutIcons:", err.message);
  }
}

app.whenReady().then(async () => {
  // 2e instance (pas le lock) : l'action --systral-action= a déjà été relayée
  // à la 1re instance via second-instance. Sur Electron, 'ready' fire quand
  // même après un app.quit() précoce -> sans ce garde-fou l'action serait
  // exécutée deux fois (ex. "Ouvrir le chat" ouvrait 2 onglets).
  if (!hasInstanceLock) return;
  const storePath = path.join(app.getPath("userData"), "systral-store.json");
  ctx.store = createStore(storePath);
  auth.bindStore(ctx.store);
  ctx.windows = createWindows(ctx);

  ctx.getState = getState;
  ctx.getAccountSummary = getAccountSummary;
  ctx.refreshBudgetAndBadge = refreshBudgetAndBadge;
  ctx.applySettingsSideEffects = applySettingsSideEffects;
  ctx.quit = quit;

  registerIpc(ctx);
  fixShortcutIcons();

  // réglages persistés -> effets (thème, autostart) + badge + relai fenêtres
  const settings = await getSettings();
  nativeTheme.themeSource =
    settings.theme === "dark" ? "dark" : settings.theme === "light" ? "light" : "system";
  if (app.isPackaged && settings.autostart) {
    try {
      app.setLoginItemSettings({ openAtLogin: true });
    } catch {
      // linux sans .desktop, etc.
    }
  }
  // App fenêtre : le panneau s'ouvre directement au démarrage (ou la vue
  // demandée par une entrée de la jump list Windows).
  buildOsMenus(settings);
  const bootAction = actionFromArgs(process.argv);
  if (bootAction) doAction(bootAction);
  else ctx.windows.openPanel();

  // Mode outil de dev : --screenshot=<dir> sauve une capture de la fenêtre
  // (webContents.capturePage, fiable quel que soit le z-order/DPI de l'écran)
  // puis quitte. Utilisé par tools/screenshot.py pour les assets du store.
  const shotArg = process.argv.find((a) => a.startsWith("--screenshot="));
  if (shotArg) {
    const dir = shotArg.slice("--screenshot=".length);
    const win = ctx.windows.panel;
    const name = bootAction ?? "panel";
    const shoot = async () => {
      try {
        console.log("[systral] screenshot: attends render + resize auto…");
        await new Promise((r) => setTimeout(r, 2000)); // render + resize auto
        const img = await win.webContents.capturePage();
        const file = path.join(dir, name + ".png");
        fs.writeFileSync(file, img.toPNG());
        console.log(`[systral] screenshot -> ${file}`);
        app.exit(0);
      } catch (e) {
        console.error("[systral] screenshot failed:", e);
        app.exit(1);
      }
    };
    if (win.webContents.isLoading()) {
      console.log("[systral] screenshot: page en chargement, attends did-finish-load");
      win.webContents.once("did-finish-load", () => {
        console.log("[systral] did-finish-load");
        shoot();
      });
    } else shoot();
  }

  ctx.store.onChanged((changes) => {
    const keys = Object.keys(changes);
    if (
      keys.some((k) =>
        ["accountBudget", "subscriptionPlan", "settings"].includes(k)
      )
    ) {
      updateBadge().catch((e) => console.error("[systral] updateBadge:", e));
    }
    ctx.windows.broadcast("store:changed", keys);
  });

  await updateBadge();
  // En mode --screenshot (captures store avec store seedé + fausse clé API),
  // on ne lance AUCUN refresh réseau : les relevés seedés sont affichés tels
  // quels et aucun bandeau d'erreur 401 n'apparaît sur les captures.
  if (!shotArg) {
    refreshBudgetAndBadge().catch((e) => console.error("[systral] refresh initial:", e));
    setInterval(() => {
      refreshBudgetAndBadge().catch((e) => console.error("[systral] refresh périodique:", e));
    }, 30 * 60 * 1000);
    // Sortie de veille : le setInterval ne rattrape pas le temps passé en
    // veille, et au-delà du TTL (1 h) le badge se viderait jusqu'au prochain
    // tick (jusqu'à 30 min). On relit tout de suite (petit délai : le réseau
    // n'est pas toujours remonté à l'instant du resume).
    powerMonitor.on("resume", () => {
      setTimeout(() => {
        refreshBudgetAndBadge().catch((e) => console.error("[systral] refresh au réveil:", e));
      }, 5000);
    });
  }

  if (PROBE) {
    await runProbe();
    return;
  }
  if (SIGNIN_DEBUG) {
    await runSigninDebug();
    return;
  }
  if (SMOKE) {
    await runSmoke();
    return;
  }
});

// ---------- signin-debug (electron . --signin-debug) ----------
// Lance un VRAI browser sign-in (ouvre le navigateur : valider la connexion
// sur console.mistral.ai), puis sonde /v1/billing/* avec la clé API obtenue.
// À lancer app quittée.

async function runSigninDebug() {
  console.log("[systral] signin-debug: lance un vrai browser sign-in (valide dans le navigateur ouvert)…");
  const s = await auth.startLogin();
  console.log("signInUrl:", (s.signInUrl ?? "").slice(0, 110) + "…");
  const ok = await s.promise;
  console.log("login ok =", ok);
  if (ok) {
    const apiKey = await auth.getApiKey();
    console.log("apiKey:", apiKey ? `<str:${apiKey.length}>` : "null");
    if (apiKey) {
      for (const [name, url] of Object.entries({
        models: "https://api.mistral.ai/v1/models",
        budget: budget.API_BUDGET_URL,
        subscription: budget.API_SUBSCRIPTION_URL,
      })) {
        const r = await budget.fetchJsonWithBearer({ url, apiKey });
        console.log(
          `--- ${name}: ok=${r.ok} status=${r.status ?? "-"}`,
          JSON.stringify(r.json ?? r.error ?? null).slice(0, 400)
        );
      }
    }
  }
  app.exit(ok ? 0 : 1);
}

// ---------- smoke (electron . --smoke) ----------

async function runSmoke() {
  const results = [];
  const check = (name, ok, extra = "") => {
    results.push(ok);
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
  };
  try {
    // store réel dans un tmp
    const tmp = path.join(os.tmpdir(), `systral-smoke-${Date.now()}.json`);
    const s = createStore(tmp);
    await s.set({ someKey: "k", demo: { n: 24 } });
    const s2 = createStore(tmp);
    const got = await s2.get(["someKey", "demo"]);
    check("store persist", got.someKey === "k" && got.demo.n === 24);
    fs.rmSync(tmp, { force: true });

    // sans source compte fraîche : pas de repli comptage local (retiré,
    // comme sur Netstral) -> mode "none", badge vide
    const st = badgeCore.computeBadgeState({
      settings: { warnPct: 70, dangerPct: 90 },
    });
    check("badge sans source compte -> none", st.mode === "none" && st.pct === null);

    // badge compte (vibe_budget prioritaire)
    const st2 = badgeCore.computeBadgeState({
      settings: {},
      accountBudget: {
        fetchedAt: Date.now(),
        vibe: { usage_percentage: 42, initial_budget: 255, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
        api: { usage_percentage: 1, initial_budget: 25.5, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
      },
    });
    check("badge compte vibe 42%", st2.mode === "account" && st2.labelKey === "badge_plan_vibe" && st2.pct === 42);

    // budget avec fetch mocké : header Bearer + parsing vibe_budget (JSON plat
    // de GET api.mistral.ai/v1/billing/budget)
    const calls = [];
    const mockFetch = async (url, opts) => {
      calls.push({ url, opts });
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () => ({
          api_budget: { usage_percentage: 0.1, initial_budget: 25.5 },
          vibe_budget: { usage_percentage: 42, initial_budget: 255, currency: "EUR" },
        }),
      };
    };
    const r = await budget.fetchAccountBudget({ fetchImpl: mockFetch, apiKey: "sk-key123" });
    check(
      "budget vibe_budget + Bearer header",
      r.ok &&
        r.accountBudget.vibe.usage_percentage === 42 &&
        calls[0].url === budget.API_BUDGET_URL &&
        calls[0].opts.headers.Authorization === "Bearer sk-key123"
    );

    // browser sign-in de bout en bout via auth.startLogin (fetch + ouverture
    // navigateur mockés, sleep instantané) : start -> poll completed ->
    // échange -> clé API stockée chiffrée -> isConnected true ; logout -> false
    {
      const authStore = createStore(path.join(os.tmpdir(), `systral-smoke-auth-${Date.now()}.json`));
      auth.bindStore(authStore);
      let opened = null;
      let startBody = null;
      let exchangeBody = null;
      const jsonResp = (j) => ({
        ok: true,
        status: 200,
        redirected: false,
        url: "https://console.mistral.ai/api",
        headers: { get: () => null },
        json: async () => j,
        text: async () => JSON.stringify(j),
      });
      const mockLogin = async (url, opts) => {
        const u = String(url);
        if (u.endsWith("/vibe/sign-in") && opts?.method === "POST") {
          startBody = JSON.parse(opts.body);
          return jsonResp({
            process_id: "proc-smoke",
            sign_in_url: "https://console.mistral.ai/sign-in?process=proc-smoke",
            poll_url: "https://console.mistral.ai/api/vibe/sign-in/poll/proc-smoke",
            expires_at: "2026-12-01T00:00:00Z",
          });
        }
        if (u.includes("/poll/")) return jsonResp({ status: "completed", exchange_token: "et-smoke" });
        if (u.endsWith("/exchange")) {
          exchangeBody = JSON.parse(opts.body);
          return jsonResp({ api_key: "sk-smoke" });
        }
        throw new Error("unexpected url " + u);
      };
      const s = await auth.startLogin({
        fetchImpl: mockLogin,
        openUrl: async (u) => { opened = u; },
        sleep: async () => {},
      });
      check(
        "startLogin démarre le process (PKCE S256) et renvoie signInUrl",
        s.pending === true &&
          s.signInUrl === "https://console.mistral.ai/sign-in?process=proc-smoke" &&
          typeof startBody?.code_challenge === "string" &&
          startBody?.code_challenge_method === "S256"
      );
      check("le navigateur par défaut s'ouvre sur signInUrl", opened === s.signInUrl);
      const loginOk = await auth.whenSettled();
      check(
        "poll completed -> échange (exchange_token + code_verifier) -> true",
        loginOk === true &&
          exchangeBody?.exchange_token === "et-smoke" &&
          typeof exchangeBody?.code_verifier === "string"
      );
      check("isConnected après login -> true", (await auth.isConnected()) === true);
      const rawKey = (await authStore.get("apiKey")).apiKey;
      check("clé API chiffrée au repos", typeof rawKey === "string" && !rawKey.includes("sk-smoke"));
      check("getApiKey après login -> clé déchiffrée", (await auth.getApiKey()) === "sk-smoke");
      await auth.logout();
      check(
        "logout -> isConnected false + apiKey vidé",
        (await auth.isConnected()) === false && (await authStore.get("apiKey")).apiKey === null
      );
      auth.bindStore(ctx.store); // restore le store réel
    }
    // resize auto : openPanel() -> showView "main" via IPC -> le renderer
    // renvoie la hauteur naturelle de la vue -> la fenêtre quitte sa hauteur
    // initiale (620), dans le clamp [480, 680]. Depuis la refonte v2 (textes
    // plus grands) la vue principale peut dépasser 620 : on vérifie que la
    // hauteur a bougé, pas qu'elle a baissé. Attente en boucle (max 3 s).
    ctx.windows.openPanel();
    let bootSize = ctx.windows.panel.getContentSize();
    const t0 = Date.now();
    while (Math.abs(bootSize[1] - 620) <= 2 && Date.now() - t0 < 3000) {
      await new Promise((r) => setTimeout(r, 200));
      bootSize = ctx.windows.panel.getContentSize();
    }
    check(
      "resize auto (showView main -> hauteur du contenu)",
      Math.abs(bootSize[1] - 620) > 2 && bootSize[1] >= 478 && bootSize[1] <= 688,
      JSON.stringify(bootSize)
    );

    // layout des vues doc : .doc doit occuper toute la hauteur de la fenêtre
    // (régression : max-height fixe 420px sur .doc dans panel.css)
    const w = ctx.windows?.panel;
    if (w && !w.isDestroyed()) {
      if (w.webContents.isLoading()) {
        await new Promise((r) => w.webContents.once("did-finish-load", r));
      }
      // contenu long dans la vue changelog : la fenêtre doit monter au clamp
      // max (680) et .doc occuper toute la hauteur en scrollant en interne
      await w.webContents.executeJavaScript(`(() => {
        const el = document.getElementById("changelogContent");
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 40; i++) {
          const h = document.createElement("h3");
          h.textContent = "Entrée " + i;
          const p = document.createElement("p");
          p.textContent = "x".repeat(200);
          frag.append(h, p);
        }
        el.append(frag);
        return el.childElementCount;
      })()`);
      ctx.windows.openPanel("changelog"); // envoie panel:showView=changelog
      // attendre le resize auto : la fenêtre doit atteindre le clamp max (~680)
      let sz = w.getContentSize();
      const t1 = Date.now();
      while (sz[1] < 670 && Date.now() - t1 < 3000) {
        await new Promise((r) => setTimeout(r, 200));
        sz = w.getContentSize();
      }
      await new Promise((r) => setTimeout(r, 300)); // laisse load()/render finir
      const m = await w.webContents.executeJavaScript(`(() => {
        const doc = document.getElementById("changelogContent");
        const mainEl = document.querySelector("main");
        return {
          winH: window.innerHeight,
          mainH: Math.round(mainEl.getBoundingClientRect().height),
          docH: Math.round(doc.getBoundingClientRect().height),
          docScrollH: doc.scrollHeight,
        };
      })()`);
      check(
        "layout vue doc longue: clamp 680 + .doc plein hauteur",
        m.winH > 600 && m.docH >= m.mainH - 90 && m.docScrollH > m.docH + 100,
        JSON.stringify(m)
      );
      // resize auto de la fenêtre (panel:resize -> setContentSize, clamp min 480)
      // tolérance ±8 px : setContentSize/getContentSize sont arrondis au
      // scale factor de l'écran côté Windows
      await new Promise((r) => setTimeout(r, 300)); // laisse passer le rAF du showView
      const w0 = w.getContentSize();
      ctx.windows.resizePanel(520);
      const w520 = w.getContentSize();
      check(
        "resizePanel(520)",
        Math.abs(w520[1] - 520) <= 8 && Math.abs(w520[0] - w0[0]) <= 8,
        JSON.stringify({ w0, w520 })
      );
      ctx.windows.resizePanel(10);
      check("resizePanel clamp min 480", Math.abs(w.getContentSize()[1] - 480) <= 8);
      ctx.windows.resizePanel(99999);
      check("resizePanel clamp max 680", Math.abs(w.getContentSize()[1] - 680) <= 8);
    } else {
      check("layout vue doc longue: clamp 680 + .doc plein hauteur", false, "fenêtre panneau absente");
    }
  } catch (err) {
    check("smoke exception", false, String(err));
  }
  const pass = results.every(Boolean);
  console.log(pass ? "SMOKE PASS" : "SMOKE FAIL");
  app.exit(pass ? 0 : 1);
}

// ---------- probe (electron . --probe) ----------
// Diagnostic : lit la clé API stockée (jamais sa valeur) et appelle les
// endpoints de facturation api.mistral.ai en Bearer — réponses sanitizées
// (les chaînes sont remplacées par <str:N>). Sans clé, tente quand même
// (401 attendu) pour cartographier les routes.

async function runProbe() {
  const apiKey = await auth.getApiKey().catch(() => null);
  console.log("apiKey:", apiKey ? `<str:${apiKey.length}>` : "aucune");

  const sanitize = (v, d = 0) => {
    if (v == null || typeof v === "number" || typeof v === "boolean") return v;
    if (typeof v === "string") return `<str:${v.length}>`;
    if (Array.isArray(v)) return v.map((x) => sanitize(x, d + 1));
    if (typeof v === "object" && d < 6) {
      const o = {};
      for (const [k, x] of Object.entries(v)) o[k] = sanitize(x, d + 1);
      return o;
    }
    return typeof v;
  };

  const urls = {
    models: "https://api.mistral.ai/v1/models",
    budget: budget.API_BUDGET_URL,
    subscription: budget.API_SUBSCRIPTION_URL,
  };
  for (const [name, url] of Object.entries(urls)) {
    try {
      const r = await budget.fetchJsonWithBearer({ url, apiKey: apiKey ?? "" });
      console.log(
        `--- ${name} ok=${r.ok} err=${r.error ?? "-"} status=${r.status ?? "-"} body=`,
        JSON.stringify(sanitize(r.json ?? null)).slice(0, 600)
      );
      // plan_name n'est pas un secret : loggé brut pour calibrer classifyPlan
      if (name === "subscription" && r.json?.plan_name) {
        console.log("--- subscription plan_name =", JSON.stringify(r.json.plan_name));
        const plan = await budget.fetchSubscriptionPlan({ fetchImpl: fetch, apiKey });
        console.log("--- fetchSubscriptionPlan ->", JSON.stringify(plan.subscriptionPlan?.plan ?? plan.error));
      }
    } catch (e) {
      console.log(`--- ${name} EXC ${e.message}`);
    }
  }
  app.exit(0);
}

// single instance : une seule instance de l'app à la fois (pas en mode --smoke/--probe :
// les self-checks doivent pouvoir tourner même si l'app est déjà lancée)
const hasInstanceLock = SMOKE || PROBE || SIGNIN_DEBUG || app.requestSingleInstanceLock();
if (!hasInstanceLock) {
  // 'ready' fire quand même ensuite : whenReady vérifie hasInstanceLock avant
  // de faire quoi que ce soit (sinon l'action de la jump list tournerait 2x).
  app.quit();
}
