// Systral - process main Electron.
// App fenêtre multiplateforme : fenêtre panneau (conso/réglages) ouverte au
// démarrage + badge natif de la barre des tâches (Windows : nombre via
// app.setBadgeCount ; macOS : texte sur le dock). Plus de systray.
// BYOK : la clé API (et l'éventuel cookie de session) ne sortent jamais
// de la machine (store JSON en userData, droits 600).
//
//   npm start          lance l'app (fenêtre ouverte)
//   npm run smoke      electron . --smoke : auto-vérification sans GUI
//   npm test           tests Node des modules purs (voir tests/)

const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { app, Menu, Notification, nativeTheme, shell } = require("electron");

// AppUserModelID fixe (domaine possédé) : groupement propre du bouton dans la
// barre des tâches Windows, même en dev.
app.setAppUserModelId("com.cabon14.systral");

const I18N = require("../shared/i18n.js");
const badgeCore = require("../shared/badge-core.js");
const { createStore } = require("./store.js");
const budget = require("./budget.js");
const auth = require("./auth.js");
const { createWindows } = require("./windows.js");
const { registerIpc } = require("./ipc.js");

const SMOKE = process.argv.includes("--smoke");
const PROBE = process.argv.includes("--probe");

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
  const st = await ctx.store.get(["consoleCredits", "accountBudget"]);
  return badgeCore.computeBadgeState({
    settings,
    consoleCredits: st.consoleCredits,
    accountBudget: st.accountBudget,
  });
}

async function getState() {
  const settings = await getSettings();
  const st = await ctx.store.get([
    "consoleCredits",
    "consoleCreditsError",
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
    },
    account: {
      consoleCredits: st.consoleCredits ?? null,
      consoleCreditsError: st.consoleCreditsError ?? null,
      accountBudget: st.accountBudget ?? null,
      accountBudgetError: st.accountBudgetError ?? null,
      subscriptionPlan: st.subscriptionPlan ?? null,
      subscriptionPlanError: st.subscriptionPlanError ?? null,
    },
  };
}

async function getAccountSummary() {
  const st = await ctx.store.get([
    "consoleCredits",
    "consoleCreditsError",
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

  // Badge natif : macOS -> texte « 42 % » sur l'icône du dock ; Windows ->
  // nombre sur le bouton de la fenêtre dans la barre des tâches (mécanisme
  // « X notifications » de Teams/Outlook : lisible jusqu'à 99, « 99+ » après).
  const showBadge = settings.taskbarBadge !== false && state.pct != null;
  if (process.platform === "darwin" && app.dock) {
    app.dock.setBadge(showBadge ? `${state.pct}%` : "");
  } else {
    try {
      app.setBadgeCount(showBadge ? state.pct : 0);
    } catch {
      // setBadgeCount non supporté (ex. Linux sans Unity) : ignoré
    }
  }
  ctx.windows.broadcast("badge:changed", state);
}

// ---------- conso réelle du compte ----------

async function refreshBudgetAndBadge() {
  // Cookies lus dans le cookie jar de l'app (fenêtre de connexion intégrée)
  // — jamais stockés dans notre store JSON. Le header est construit par URL
  // cible (les cookies host-only de console.mistral.ai ne partent qu'à
  // console, etc.). Non connecté = on saute les appels compte sans erreur
  // affichée (le panneau propose le bouton « Se connecter »).
  const connected = await auth.isConnected().catch(() => false);
  if (connected) {
    const settings = await getSettings();
    await budget.refreshAccount({
      store: ctx.store,
      cookieFor: (url) => auth.getCookieHeader(url),
      t: tFor(settings), // erreurs du bandeau traduites (port netstral 76cd6aa)
    });
  } else {
    await ctx.store.set({
      consoleCreditsError: null,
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
  if (typeof settings.autostart === "boolean") {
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

const OS_ACTIONS = ["open-chat", "refresh", "panel", "settings", "help", "changelog", "about"];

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

app.whenReady().then(async () => {
  // 2e instance (pas le lock) : l'action --systral-action= a déjà été relayée
  // à la 1re instance via second-instance. Sur Electron, 'ready' fire quand
  // même après un app.quit() précoce -> sans ce garde-fou l'action serait
  // exécutée deux fois (ex. "Ouvrir le chat" ouvrait 2 onglets).
  if (!hasInstanceLock) return;
  const storePath = path.join(app.getPath("userData"), "systral-store.json");
  ctx.store = createStore(storePath);
  ctx.windows = createWindows(ctx);

  ctx.getState = getState;
  ctx.getAccountSummary = getAccountSummary;
  ctx.refreshBudgetAndBadge = refreshBudgetAndBadge;
  ctx.applySettingsSideEffects = applySettingsSideEffects;
  ctx.quit = quit;

  registerIpc(ctx);

  // réglages persistés -> effets (thème, autostart) + badge + relai fenêtres
  const settings = await getSettings();
  nativeTheme.themeSource =
    settings.theme === "dark" ? "dark" : settings.theme === "light" ? "light" : "system";
  if (settings.autostart) {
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
        ["consoleCredits", "accountBudget", "subscriptionPlan", "settings"].includes(k)
      )
    ) {
      updateBadge().catch((e) => console.error("[systral] updateBadge:", e));
    }
    ctx.windows.broadcast("store:changed", keys);
  });

  await updateBadge();
  refreshBudgetAndBadge().catch((e) => console.error("[systral] refresh initial:", e));
  setInterval(() => {
    refreshBudgetAndBadge().catch((e) => console.error("[systral] refresh périodique:", e));
  }, 30 * 60 * 1000);

  if (PROBE) {
    await runProbe();
    return;
  }
  if (SMOKE) {
    await runSmoke();
    return;
  }
});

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

    // budget avec fetch mocké : header Cookie + parsing vibe_budget
    const calls = [];
    const mockFetch = async (url, opts) => {
      calls.push({ url, opts });
      return {
        ok: true,
        status: 200,
        redirected: false,
        url,
        json: async () => ({
          result: { data: { json: { api_budget: { usage_percentage: 0.1, initial_budget: 25.5 }, vibe_budget: { usage_percentage: 42, initial_budget: 255, currency: "EUR" } } } },
        }),
      };
    };
    const r = await budget.fetchAccountBudget({ fetchImpl: mockFetch, cookie: "ory_session_x=1" });
    check(
      "budget vibe_budget + cookie header",
      r.ok && r.accountBudget.vibe.usage_percentage === 42 && calls[0].opts.headers.Cookie === "ory_session_x=1"
    );

    // piège __cf_bm : posé sur .mistral.ai dès la 1re réponse, même sans
    // session — la détection de connexion ne doit retenir que ory_session_*
    const { session } = require("electron");
    const ses = session.fromPartition("systral-smoke"); // partition mémoire, jetable
    await ses.cookies.set({ url: auth.TARGET_URL, name: "__cf_bm", value: "x", domain: ".mistral.ai" });
    const c1 = await ses.cookies.get({ url: auth.TARGET_URL });
    check("__cf_bm seul -> non connecté", budget.pickSessionCookies(c1).length === 0);
    await ses.cookies.set({ url: auth.TARGET_URL, name: "ory_session_test", value: "y", domain: ".mistral.ai" });
    const c2 = await ses.cookies.get({ url: auth.TARGET_URL });
    check(
      "ory_session_* -> connecté + header",
      budget.pickSessionCookies(c2).length === 1 &&
        budget.cookiesToHeader(budget.pickSessionCookies(c2)) === "ory_session_test=y"
    );
    // resize auto : openPanel() -> showView "main" via IPC -> le renderer
    // renvoie la hauteur naturelle de la vue -> la fenêtre quitte sa hauteur
    // initiale (620). Attente en boucle (max 3 s) : rAF + IPC varient.
    ctx.windows.openPanel();
    let bootSize = ctx.windows.panel.getContentSize();
    const t0 = Date.now();
    while (bootSize[1] >= 620 && Date.now() - t0 < 3000) {
      await new Promise((r) => setTimeout(r, 200));
      bootSize = ctx.windows.panel.getContentSize();
    }
    check("resize auto (showView main -> hauteur du contenu)", bootSize[1] < 620, JSON.stringify(bootSize));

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
// Diagnostic : lit le cookie jar persist:mistral (noms uniquement, jamais
// les valeurs) et appelle les endpoints de facturation avec (a) tous les
// cookies du domaine, (b) la session seule — réponses sanitizées (les
// chaînes sont remplacées par <str:N>). À lancer app quittée proprement
// (les cookies sont alors flushés sur disque).

async function runProbe() {
  const ses = require("electron").session.fromPartition(auth.MISTRAL_PARTITION);
  const all = await ses.cookies.get({ url: auth.TARGET_URL });
  console.log(
    "cookies:",
    JSON.stringify(
      all.map((c) => ({ name: c.name, domain: c.domain, hostOnly: c.hostOnly }))
    )
  );
  const sess = budget.pickSessionCookies(all);
  console.log("session cookies:", sess.length);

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
    credits: budget.CREDITS_URL,
    budget: budget.BUDGET_URL,
    plan: "https://admin.mistral.ai/api/local-trpc/billing.info?input=" +
      encodeURIComponent('{"json":null,"meta":{"values":["undefined"],"v":1}}'),
  };
  for (const [name, url] of Object.entries(urls)) {
    for (const [label, header] of [
      ["all-cookies", budget.cookiesToHeader(all)],
      ["session-only", budget.cookiesToHeader(sess)],
    ]) {
      try {
        const r = await budget.fetchJsonWithCookie({ url, cookie: header });
        console.log(
          `--- ${name} [${label}] ok=${r.ok} status-err=${r.error ?? "-"} body=`,
          JSON.stringify(sanitize(r.json ?? null)).slice(0, 600)
        );
      } catch (e) {
        console.log(`--- ${name} [${label}] EXC ${e.message}`);
      }
    }
  }
  app.exit(0);
}

// single instance : une seule instance de l'app à la fois (pas en mode --smoke/--probe :
// les self-checks doivent pouvoir tourner même si l'app est déjà lancée)
const hasInstanceLock = SMOKE || PROBE || app.requestSingleInstanceLock();
if (!hasInstanceLock) {
  // 'ready' fire quand même ensuite : whenReady vérifie hasInstanceLock avant
  // de faire quoi que ce soit (sinon l'action de la jump list tournerait 2x).
  app.quit();
}
