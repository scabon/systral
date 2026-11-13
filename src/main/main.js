// Systral - process main Electron.
// App systray multiplateforme : icône tray badgée (% conso), menu,
// fenêtre panneau (conso/réglages) et fenêtre chat streaming avec Mistral.
// BYOK : la clé API (et l'éventuel cookie de session) ne sortent jamais
// de la machine (store JSON en userData, droits 600).
//
//   npm start          lance l'app
//   npm run smoke      electron . --smoke : auto-vérification sans GUI
//   npm test           tests Node des modules purs (voir tests/)

const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { app, Notification, nativeTheme } = require("electron");

const I18N = require("../shared/i18n.js");
const badgeCore = require("../shared/badge-core.js");
const { createStore } = require("./store.js");
const budget = require("./budget.js");
const auth = require("./auth.js");
const { createWindows } = require("./windows.js");
const { createTray } = require("./tray.js");
const { registerIpc } = require("./ipc.js");

const SMOKE = process.argv.includes("--smoke");
const PROBE = process.argv.includes("--probe");

// ---------- contexte partagé ----------

const ctx = {
  isQuitting: false,
  nativeTheme,
  store: null,
  windows: null,
  tray: null,
  auth,
  tFor,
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
  const st = await ctx.store.get(["consoleCredits", "accountBudget", "usage"]);
  return badgeCore.computeBadgeState({
    settings,
    consoleCredits: st.consoleCredits,
    accountBudget: st.accountBudget,
    usage: st.usage,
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
    "usage",
  ]);
  const badge = await getBadgeState();
  const localUsage = st.usage?.[badgeCore.monthKey()] ?? {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
  };
  return {
    ok: true,
    version: app.getVersion(),
    lang: resolveLangFor(settings),
    badge,
    accountConnected: await auth.isConnected().catch(() => false),
    settings: {
      warnPct: settings.warnPct,
      dangerPct: settings.dangerPct,
      monthlyBudgetTokens: settings.monthlyBudgetTokens,
      lang: settings.lang ?? "system",
      theme: settings.theme ?? "system",
      alertsEnabled: settings.alertsEnabled !== false,
      alertPct: settings.alertPct ?? 90,
      notifyOnReset: settings.notifyOnReset !== false,
      autostart: settings.autostart === true,
      taskbarBadge: settings.taskbarBadge === true,
    },
    account: {
      consoleCredits: st.consoleCredits ?? null,
      consoleCreditsError: st.consoleCreditsError ?? null,
      accountBudget: st.accountBudget ?? null,
      accountBudgetError: st.accountBudgetError ?? null,
      subscriptionPlan: st.subscriptionPlan ?? null,
      subscriptionPlanError: st.subscriptionPlanError ?? null,
    },
    localUsage,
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

let lastBadgeState = null;
let lastT = null;

async function updateBadge() {
  const settings = await getSettings();
  const state = await getBadgeState();
  const t = tFor(settings);
  lastBadgeState = state;
  lastT = t;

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

  ctx.tray.update(state, t);
  // Badge natif de la barre des tâches (Windows) : un nombre sur le bouton de
  // la mini-fenêtre (ouverte via l'option taskbarBadge). Sur macOS, le badge
  // du dock est déjà posé par le tray (texte avec « % »).
  if (process.platform !== "darwin") {
    try {
      app.setBadgeCount(
        settings.taskbarBadge === true && state.pct != null ? state.pct : 0
      );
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
    await budget.refreshAccount({
      store: ctx.store,
      cookieFor: (url) => auth.getCookieHeader(url),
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
  if (settings.taskbarBadge === true) ctx.windows.showMini();
  else ctx.windows.hideMini();
  await updateBadge();
  ctx.windows.broadcast("settings:changed", settings);
}

// ---------- wiring ----------

function quit() {
  ctx.isQuitting = true;
  app.quit();
}

app.on("second-instance", () => {
  ctx.windows?.openPanel();
});

app.on("window-all-closed", () => {
  // app systray : on ne quitte pas quand les fenêtres se ferment
});

app.on("activate", () => {
  // macOS : clic sur l'icône du dock
  ctx.windows?.openPanel();
});

app.on("before-quit", () => {
  ctx.isQuitting = true;
});

app.whenReady().then(async () => {
  const storePath = path.join(app.getPath("userData"), "systral-store.json");
  ctx.store = createStore(storePath);
  ctx.windows = createWindows(ctx);
  ctx.tray = createTray({
    windows: ctx.windows,
    tFor,
    actions: {
      // « Ouvrir le chat » = raccourci vers chat.mistral.ai (comme Netstral)
      openChat: () => require("electron").shell.openExternal("https://chat.mistral.ai/"),
      openPanel: (view) => ctx.windows.openPanel(view ?? null),
      togglePanel: () => ctx.windows.togglePanel(),
      refresh: () => refreshBudgetAndBadge().catch((e) => console.error(e)),
      quit,
    },
  });

  ctx.getState = getState;
  ctx.getAccountSummary = getAccountSummary;
  ctx.refreshBudgetAndBadge = refreshBudgetAndBadge;
  ctx.applySettingsSideEffects = applySettingsSideEffects;
  ctx.onBadgeReady = () => {
    if (lastBadgeState && lastT) ctx.tray.requestRender(lastBadgeState, lastT);
  };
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
  if (settings.taskbarBadge) ctx.windows.showMini();

  ctx.store.onChanged((changes) => {
    const keys = Object.keys(changes);
    if (
      keys.some((k) =>
        ["usage", "consoleCredits", "accountBudget", "subscriptionPlan", "settings"].includes(k)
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
    await s.set({ someKey: "k", usage: { "2026-11": { total_tokens: 24 } } });
    const s2 = createStore(tmp);
    const got = await s2.get(["someKey", "usage"]);
    check("store persist", got.someKey === "k" && got.usage["2026-11"].total_tokens === 24);
    fs.rmSync(tmp, { force: true });

    // badge local
    const st = badgeCore.computeBadgeState({
      settings: { monthlyBudgetTokens: 100, warnPct: 70, dangerPct: 90 },
      usage: { "2026-11": { total_tokens: 24 } },
    });
    check("badge local 24%", st.mode === "local" && st.pct === 24 && st.color === "#1a7f37");

    // badge compte (vibe_budget prioritaire)
    const st2 = badgeCore.computeBadgeState({
      settings: {},
      accountBudget: {
        fetchedAt: Date.now(),
        vibe: { usage_percentage: 42, initial_budget: 255, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
        api: { usage_percentage: 1, initial_budget: 25.5, currency: "EUR", reset_at: "2026-12-01T00:00:00Z" },
      },
      usage: {},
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

// single instance : une seule app systray à la fois (pas en mode --smoke/--probe :
// les self-checks doivent pouvoir tourner même si l'app est déjà lancée)
if (!SMOKE && !PROBE) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}
