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
const mistral = require("./mistral.js");
const budget = require("./budget.js");
const auth = require("./auth.js");
const { createWindows } = require("./windows.js");
const { createTray } = require("./tray.js");
const { registerIpc } = require("./ipc.js");

const SMOKE = process.argv.includes("--smoke");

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
    "apiKey",
    "models",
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
    hasApiKey: Boolean(st.apiKey),
    modelCount: Array.isArray(st.models) ? st.models.length : 0,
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
  ctx.windows.broadcast("badge:changed", state);
}

// ---------- conso réelle du compte ----------

async function refreshBudgetAndBadge() {
  const { apiKey } = await ctx.store.get("apiKey");
  // Cookie de session lu dans le cookie jar de l'app (fenêtre de connexion
  // intégrée) — jamais stocké dans notre store JSON. Non connecté = on
  // saute les appels compte sans erreur affichée (le panneau propose le
  // bouton « Se connecter »).
  const cookie = await auth.getCookieHeader().catch(() => "");
  if (cookie) {
    await budget.refreshAccount({ store: ctx.store, cookie });
  } else {
    await ctx.store.set({
      consoleCreditsError: null,
      accountBudgetError: null,
      subscriptionPlanError: null,
    });
  }
  // plan via la clé API standard si la session n'a rien donné
  const { subscriptionPlan } = await ctx.store.get("subscriptionPlan");
  if (!subscriptionPlan?.plan && apiKey) {
    const r = await mistral.fetchPlanWithApiKey({ apiKey });
    if (r.ok) {
      await ctx.store.set({
        subscriptionPlan: {
          fetchedAt: Date.now(),
          source: "api-key:billing/subscription",
          plan: r.plan,
          planRaw: r.planRaw,
          planPath: r.planPath,
          rawStrings: {},
          rawPreview: "",
        },
        subscriptionPlanError: null,
      });
    }
  }
  await updateBadge();
}

// ---------- chat ----------

async function streamChatTo(sender, payload) {
  const send = (m) => {
    if (!sender.isDestroyed()) sender.send("chat:event", m);
  };
  const { apiKey } = await ctx.store.get("apiKey");
  if (!apiKey) {
    send({ type: "error", messageKey: "sp_err_no_key" });
    return;
  }
  const usage = await mistral.streamChat(
    { apiKey, model: payload?.model, messages: payload?.messages },
    {
      onDelta: (content) => send({ type: "delta", content }),
      onDone: (u) => send({ type: "done", usage: u }),
      onError: (message) => send({ type: "error", message }),
    }
  );
  if (usage) {
    const { usage: all } = await ctx.store.get("usage");
    await ctx.store.set({ usage: badgeCore.recordUsageInto(all, usage) });
  }
  await updateBadge();
  // refresh du compte throttlé (5 min), comme dans Netstral
  const st = await ctx.store.get(["accountBudget", "consoleCredits"]);
  const last = Math.max(
    st.accountBudget?.fetchedAt ?? 0,
    st.consoleCredits?.fetchedAt ?? 0
  );
  if (Date.now() - last > 5 * 60 * 1000) {
    refreshBudgetAndBadge().catch(() => {});
  }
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
      openChat: () => ctx.windows.openChat(),
      openPanel: (view) => ctx.windows.openPanel(view ?? null),
      togglePanel: () => ctx.windows.togglePanel(),
      refresh: () => refreshBudgetAndBadge().catch((e) => console.error(e)),
      quit,
    },
  });

  ctx.getState = getState;
  ctx.getAccountSummary = getAccountSummary;
  ctx.refreshBudgetAndBadge = refreshBudgetAndBadge;
  ctx.streamChatTo = streamChatTo;
  ctx.applySettingsSideEffects = applySettingsSideEffects;
  ctx.fetchModels = (apiKey) => mistral.fetchModels({ apiKey });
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
    await s.set({ apiKey: "k", usage: { "2026-11": { total_tokens: 24 } } });
    const s2 = createStore(tmp);
    const got = await s2.get(["apiKey", "usage"]);
    check("store persist", got.apiKey === "k" && got.usage["2026-11"].total_tokens === 24);
    fs.rmSync(tmp, { force: true });

    // badge local
    const st = badgeCore.computeBadgeState({
      settings: { monthlyBudgetTokens: 100, warnPct: 70, dangerPct: 90 },
      usage: { "2026-11": { total_tokens: 24 } },
    });
    check("badge local 24%", st.mode === "local" && st.pct === 24 && st.color === "#1a7f37");

    // SSE + streamChat avec fetch mocké
    const sse = require("../shared/sse.js");
    const events = [];
    const parser = sse.createSseParser((d) => events.push(d));
    parser.push('data: {"choices":[{"delta":{"content":"a"}}]}\ndata: [DO');
    parser.push('NE]\n\n');
    parser.end();
    check("sse parse", events.length === 2 && events[1] === "[DONE]");

    const chunks = [
      'data: {"choices":[{"delta":{"content":"Bon"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"jour"}}],"usage":{"prompt_tokens":7,"completion_tokens":5,"total_tokens":12}}\n\n',
      "data: [DONE]\n\n",
    ].map((c) => new TextEncoder().encode(c));
    let i = 0;
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      body: { getReader: () => ({ read: async () => (i < chunks.length ? { value: chunks[i++], done: false } : { value: undefined, done: true }) }) },
    });
    const deltas = [];
    let doneUsage = null;
    const usage = await mistral.streamChat(
      { fetchImpl: mockFetch, apiKey: "k", model: "m", messages: [{ role: "user", content: "salut" }] },
      { onDelta: (c) => deltas.push(c), onDone: (u) => (doneUsage = u), onError: (m) => check("stream error", false, m) }
    );
    check("streamChat deltas", deltas.join("") === "Bonjour" && usage?.total_tokens === 12 && doneUsage === usage);
  } catch (err) {
    check("smoke exception", false, String(err));
  }
  const pass = results.every(Boolean);
  console.log(pass ? "SMOKE PASS" : "SMOKE FAIL");
  app.exit(pass ? 0 : 1);
}

// single instance : une seule app systray à la fois
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // rien : le whenReady ci-dessus s'exécute dans l'instance primaire
}
