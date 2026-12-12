// Systral - fenêtre de l'app (équivalent de la pop-up de Netstral) : conso
// (même % que le badge natif taskbar/dock), infos compte, projection, réglages
// (langue/thème/alertes/clés/budget/autostart) et vues aide/changelog/about.
// Toute la logique métier vit côté main ; ici seulement du rendu + IPC.

const $ = (id) => document.getElementById(id);
const api = window.systral;

let t = (k) => k; // remplacé au chargement via getState().lang
let currentLang = "fr"; // langue résolue (choix de l'URL Tipeee)
let didInitialResize = false; // la fenêtre ne s'ajuste qu'au 1er chargement + aux changements de vue

const versionEl = $("version");
const consoLabelEl = $("conso-label");
const consoPctEl = $("conso-pct");
const barFillEl = $("bar-fill");
const consoDetailEl = $("conso-detail");
const consoSourceEl = $("conso-source");
const planRowEl = $("plan-row");
const accPlanEl = $("acc-plan");
const accResetEl = $("acc-reset");
const accResetInEl = $("acc-reset-in");
const accErrorEl = $("acc-error");
const projEl = $("projection");
const projOver100El = $("proj-over100");
const projFillEl = $("proj-fill");
const projTick100El = $("proj-tick100");
const projMarkEl = $("proj-mark");
const projMarkLabelEl = $("proj-mark-label");
const projRateEl = $("proj-rate");
const proj100El = $("proj-100");

const themeSelect = $("themeSelect");
const langSelect = $("langSelect");
const alertsEnabledEl = $("alertsEnabled");
const alertPctInput = $("alertPct");
const notifyOnResetEl = $("notifyOnReset");
const autostartEl = $("autostart");
const taskbarBadgeEl = $("taskbarBadge");
const taskbarProgressEl = $("taskbarProgress");
const accConnEl = $("acc-conn");
const btnConnect = $("btn-connect");
const authStatusEl = $("auth-status");

const btnMenu = $("btn-menu");
const menuEl = $("menu");
const btnChat = $("btn-chat");
const btnRefresh = $("btn-refresh");
const btnSettings = $("btn-settings");
const btnMenuRefresh = $("btn-menu-refresh");
const btnHelp = $("btn-help");
const btnChangelog = $("btn-changelog");
const btnQuit = $("btn-quit");
const btnAbout = $("btn-about");

const fmtEUR = (n, cur = "EUR") =>
  `${n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
// Format compact yyyy-MM-dd, composantes UTC (les reset Mistral sont à 00:00:00Z).
const fmtDate = (iso) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
};
const ilYA = (ts) => {
  const min = Math.max(0, Math.round((Date.now() - ts) / 60000));
  if (min < 1) return t("ago_now");
  if (min < 60) return t("ago_min", { n: min });
  return t("ago_hour", { n: Math.round(min / 60) });
};

const DAY_MS = 86400000;

// Projection à partir du % actuel et de la date de réinitialisation :
// rythme (%/jour), % estimé en fin de période (peut dépasser 100 %),
// jours restants avant 100 % à ce rythme. Sans resetAt connu, on prend le
// mois calendaire UTC comme période.
function computeProjection(b) {
  if (b?.pct == null) return null;
  let resetTs = b.resetAt ? Date.parse(b.resetAt) : NaN;
  let periodDays, daysLeft;
  if (!Number.isNaN(resetTs)) {
    const prev = new Date(resetTs);
    prev.setUTCMonth(prev.getUTCMonth() - 1);
    periodDays = Math.round((resetTs - prev.getTime()) / DAY_MS);
    daysLeft = Math.max(0, Math.ceil((resetTs - Date.now()) / DAY_MS));
  } else {
    const now = new Date();
    const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
    const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
    periodDays = Math.round((end - start) / DAY_MS);
    daysLeft = Math.max(0, Math.ceil((end - now.getTime()) / DAY_MS));
  }
  const daysElapsed = Math.max(1, periodDays - daysLeft);
  const rate = b.pct / daysElapsed; // % par jour
  const endPct = rate * periodDays;
  const daysTo100 = b.pct > 0 ? (100 - b.pct) / rate : Infinity;
  return { rate, endPct, daysTo100, daysLeft, periodDays };
}

function renderProjection(b) {
  const p = computeProjection(b);
  if (!p) {
    projEl.classList.add("hidden");
    return;
  }
  projEl.classList.remove("hidden");

  // Échelle : 100 % minimum, sinon assez pour contenir la projection.
  const scaleMax = Math.max(100, Math.ceil(p.endPct / 10) * 10);
  const x = (v) => `${Math.min(100, (v / scaleMax) * 100)}%`;

  projOver100El.style.left = x(100);
  projOver100El.style.width = p.endPct > 100 ? x(scaleMax - 100) : "0%";
  projFillEl.style.width = x(b.pct);
  projFillEl.style.background = b.color ?? "#1a7f37";
  projTick100El.style.left = x(100);
  projMarkEl.style.left = x(p.endPct);
  projMarkLabelEl.style.left = x(p.endPct);
  projMarkLabelEl.textContent = `~${Math.round(p.endPct)} %`;
  projMarkLabelEl.classList.toggle("over", p.endPct > 100);

  projRateEl.textContent = t("proj_rate", {
    r: p.rate.toFixed(1),
    e: p.periodDays - p.daysLeft,
    p: p.periodDays,
    d: p.daysLeft,
  });
  if (Number.isFinite(p.daysTo100)) {
    const j = Math.round(p.daysTo100);
    const avant = p.daysTo100 <= p.daysLeft;
    proj100El.textContent = t(avant ? "proj_100_before" : "proj_100_after", { n: j });
    proj100El.classList.toggle("warn", avant);
  } else {
    proj100El.textContent = t("proj_100_none");
    proj100El.classList.remove("warn");
  }
}

function render(state) {
  versionEl.textContent = state.ok ? `v${state.version}` : "";

  // --- Barre de progression (même % et couleur que le badge) ---
  const b = state.badge;
  if (b && b.pct != null) {
    consoLabelEl.textContent = `${t("conso_title")} — ${t(b.labelKey)}`;
    consoPctEl.textContent = `${b.pct} %`;
    consoPctEl.style.color = b.color;
    barFillEl.style.width = `${b.pct}%`;
    barFillEl.style.background = b.color;
    if (b.mode === "account") {
      consoDetailEl.textContent =
        b.total != null
          ? t("amount_of", { a: fmtEUR(b.spent, b.currency), b: fmtEUR(b.total, b.currency) })
          : `${b.pct} %`;
    }
    consoSourceEl.textContent =
      b.mode === "account" && b.fetchedAt ? t("read_ago", { ago: ilYA(b.fetchedAt) }) : "";
  } else {
    consoLabelEl.textContent = t("conso_title");
    consoPctEl.textContent = "—";
    consoPctEl.style.color = "";
    barFillEl.style.width = "0%";
    barFillEl.style.background = "var(--bar-bg)";
    consoDetailEl.textContent = t("conso_no_budget");
    consoSourceEl.textContent = t("conso_no_budget_hint");
  }
  renderProjection(b);

  // --- Compte ---
  const acc = state.account ?? {};
  accConnEl.textContent = state.accountConnected ? t("account_connected") : t("account_not_connected");
  accConnEl.dataset.connected = state.accountConnected ? "1" : "0";
  btnConnect.textContent = state.accountConnected ? t("account_disconnect") : t("account_connect");
  const plan = acc.subscriptionPlan;
  if (plan?.plan) {
    const label = t(`plan_${plan.plan}`);
    accPlanEl.textContent = label.startsWith("plan_") ? plan.planRaw ?? plan.plan : label;
    planRowEl.classList.remove("hidden");
  } else {
    planRowEl.classList.add("hidden");
  }


  if (b?.resetAt) {
    accResetEl.textContent = fmtDate(b.resetAt);
    const days = Math.ceil((Date.parse(b.resetAt) - Date.now()) / DAY_MS);
    accResetInEl.textContent =
      days > 1 ? t("reset_in_days", { n: days }) : days === 1 ? t("reset_tomorrow") : t("reset_today");
    accResetInEl.classList.remove("hidden");
  } else {
    accResetEl.textContent = "—";
    accResetInEl.classList.add("hidden");
  }

  // Bandeau :
  // - hors mode account (aucune source compte lue) : « connectez-vous », avec
  //   le détail de l'erreur technique si on en a une (style error), sinon
  //   simple invitation avec lien (style hint). Porté de Netstral c1a9e27.
  // - en mode account mais refresh échoué (réseau coupé, ex. dans le train) :
  //   warn « les valeurs affichées sont les dernières connues » (port netstral
  //   46b68a1). En mode account, une erreur de la sonde du plan ne déclenche
  //   PAS le warning : seules les erreurs des sources du badge comptent
  //   (port netstral 709396b).
  const hasAccountSource = b?.mode === "account";
  const err = hasAccountSource
    ? (acc.accountBudgetError ?? null)
    : (acc.accountBudgetError ?? acc.subscriptionPlanError ?? null);
  const link = Object.assign(document.createElement("a"), {
    href: "https://console.mistral.ai/",
    textContent: "console.mistral.ai",
  });
  link.addEventListener("click", (e) => {
    e.preventDefault();
    api.openExternal(link.href);
  });
  if (!hasAccountSource) {
    accErrorEl.innerHTML = "";
    const key = err ? "session_error_connect" : "session_connect_hint";
    // Ne pas substituer {link} : il doit rester dans la chaîne pour le split
    // (sinon la ponctuation après le lien se retrouve collée AVANT le lien).
    const parts = t(key, { err: err ?? "" }).split("{link}");
    accErrorEl.append(parts[0], link, parts[1] ?? "");
    accErrorEl.className = err ? "error" : "hint";
  } else if (err) {
    accErrorEl.innerHTML = "";
    const parts = t("refresh_failed_cached", { err }).split("{link}");
    accErrorEl.append(parts[0], link, parts[1] ?? "");
    accErrorEl.className = "warn";
  } else {
    accErrorEl.className = "error hidden";
  }

  // --- Réglages (pré-remplis depuis le state) ---
  const s = state.settings ?? {};
  themeSelect.value = s.theme ?? "system";
  langSelect.value = s.lang ?? "system";
  alertsEnabledEl.checked = s.alertsEnabled !== false;
  alertPctInput.value = s.alertPct ?? 90;
  notifyOnResetEl.checked = s.notifyOnReset !== false;
  autostartEl.checked = s.autostart === true;
  taskbarBadgeEl.checked = s.taskbarBadge === true;
  taskbarProgressEl.value = s.taskbarProgress ?? "projection";
}

async function load() {
  try {
    const state = await api.getState();
    currentLang = state.lang ?? "fr";
    t = SystralI18n.makeT(currentLang);
    SystralI18n.applyI18n(document, t);
    buildHelp(); // contenus dynamiques : dépendent de la langue résolue
    buildAbout();
    buildChangelog();
    SystralI18n.applyTheme(state.settings?.theme ?? "system");
    document.documentElement.lang = state.lang ?? "fr";
    render(state);
    if (!didInitialResize) {
      didInitialResize = true;
      maybeResize();
    }
  } catch (err) {
    consoDetailEl.textContent = `${t("err_prefix")} ${err.message}`;
  }
}

// ---------- Réglages ----------

async function saveSettings(patch) {
  await api.saveSettings(patch);
}

themeSelect.addEventListener("change", async () => {
  await saveSettings({ theme: themeSelect.value });
  SystralI18n.applyTheme(themeSelect.value);
});

langSelect.addEventListener("change", async () => {
  await saveSettings({ lang: langSelect.value });
  await load(); // re-lit la langue résolue et réapplique les textes
});

alertsEnabledEl.addEventListener("change", () =>
  saveSettings({ alertsEnabled: alertsEnabledEl.checked })
);
alertPctInput.addEventListener("input", () => {
  const v = Math.min(100, Math.max(1, Number(alertPctInput.value) || 90));
  saveSettings({ alertPct: v });
});
notifyOnResetEl.addEventListener("change", () =>
  saveSettings({ notifyOnReset: notifyOnResetEl.checked })
);
autostartEl.addEventListener("change", () =>
  saveSettings({ autostart: autostartEl.checked })
);
taskbarBadgeEl.addEventListener("change", () =>
  saveSettings({ taskbarBadge: taskbarBadgeEl.checked })
);
taskbarProgressEl.addEventListener("change", () =>
  saveSettings({ taskbarProgress: taskbarProgressEl.value })
);

// Statut de connexion affiché 60 s puis effacé (les messages permanents
// passent par render/load, pas par authStatusEl).
let authStatusTimer = null;
function flashAuthStatus(text, ms = 60000) {
  authStatusEl.textContent = text;
  clearTimeout(authStatusTimer);
  authStatusTimer = setTimeout(() => {
    if (authStatusEl.textContent === text) authStatusEl.textContent = "";
  }, ms);
}


// Connexion au compte Mistral : browser sign-in (flow officiel CLI Vibe) — le
// navigateur par défaut s'ouvre sur console.mistral.ai, l'app polle en
// arrière-plan et reçoit une clé API. Lien affiché ici ; la clé est stockée
// chiffrée côté main (safeStorage), rien à copier-coller.
btnConnect.addEventListener("click", async () => {
  const connected = accConnEl.dataset.connected === "1";
  flashAuthStatus(connected ? t("auth_logged_out") : t("auth_login_hint"));
  btnConnect.disabled = true;
  try {
    if (connected) {
      await api.authLogout();
      flashAuthStatus(t("auth_logged_out"));
    } else {
      const r = await api.authLogin();
      if (r.pending && r.signInUrl) {
        // affiche « validez dans le navigateur » + lien cliquable (le flow continue en fond)
        authStatusEl.innerHTML = "";
        const link = Object.assign(document.createElement("a"), {
          href: r.signInUrl,
          textContent: "console.mistral.ai",
        });
        link.addEventListener("click", (e) => {
          e.preventDefault();
          api.openExternal(link.href);
        });
        const parts = t("auth_login_pending").split("{link}");
        authStatusEl.append(parts[0], link, parts[1] ?? "");
        // la page de consentement Mistral affiche « Authorize Mistral Vibe Code? »
        // (nom du client CLI officiel, fixé côté serveur) : on le précise pour
        // éviter toute surprise
        const note = document.createElement("span");
        note.textContent = ` — ${t("auth_login_note")}`;
        authStatusEl.append(note);
      } else {
        flashAuthStatus(r.ok ? t("auth_login_done") : t("auth_login_timeout"));
      }
    }
  } finally {
    btnConnect.disabled = false;
    await load();
  }
});

// ---------- Header / menu ----------

btnMenu.addEventListener("click", (e) => {
  e.stopPropagation();
  menuEl.classList.toggle("hidden");
});
document.addEventListener("click", (e) => {
  if (!menuEl.contains(e.target)) menuEl.classList.add("hidden");
});

// « Ouvrir le chat » = raccourci vers chat.mistral.ai (comme Netstral).
btnChat.addEventListener("click", () => api.openChat());

btnRefresh.addEventListener("click", async () => {
  btnRefresh.classList.add("spin");
  consoSourceEl.textContent = t("refresh_in_progress");
  try {
    await api.refreshBudget();
  } finally {
    await load();
    btnRefresh.classList.remove("spin");
  }
});

btnChangelog.addEventListener("click", () => showView("changelog"));
btnAbout.addEventListener("click", () => showView("about"));
btnMenuRefresh.addEventListener("click", async () => {
  menuEl.classList.add("hidden");
  btnRefresh.classList.add("spin");
  consoSourceEl.textContent = t("refresh_in_progress");
  try {
    await api.refreshBudget();
  } finally {
    await load();
    btnRefresh.classList.remove("spin");
  }
});

// Liens externes : ouverts dans le navigateur par défaut, jamais dans la
// fenêtre de l'app.
document.querySelectorAll('a[href^="http"]').forEach((a) => {
  a.addEventListener("click", (e) => {
    e.preventDefault();
    api.openExternal(a.getAttribute("href"));
  });
});

// Rafraîchit en direct quand le badge/les données/les réglages bougent.
api.onStoreChanged(() => load());
api.onBadgeChanged(() => load());
api.onAuthChanged((p) => {
  // fin du browser sign-in : si connecté, remplace le message « validez »
  if (p?.connected) flashAuthStatus(t("auth_login_done"));
  load();
});
api.onShowView((view) => showView(view));
btnQuit.addEventListener("click", () => api.quit());

// ---------- Navigation entre les vues ----------

const VIEWS = ["main", "settings", "help", "changelog", "about"];

// Hauteur naturelle de la vue active (header + contenu de <main>) : la
// fenêtre s'ajuste à son contenu au lieu d'afficher du vide dessous.
function desiredContentHeight() {
  const header = document.querySelector("header");
  const mainEl = document.querySelector("main");
  const cs = getComputedStyle(mainEl);
  const padV = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const gap = parseFloat(cs.gap) || 0;
  const view = [...mainEl.children].find(
    (c) => c.id.startsWith("view-") && !c.classList.contains("hidden")
  );
  if (!view) return window.innerHeight;
  let contentH;
  if (view.id === "view-main") {
    contentH = view.scrollHeight; // vue non clampée : hauteur = contenu
  } else {
    // vues avec .doc scrollable en interne : back-row + contenu complet du doc
    const back = view.querySelector(".back-row");
    const body = view.querySelector("section");
    contentH = (back ? back.offsetHeight + gap : 0) + (body ? body.scrollHeight : view.scrollHeight);
  }
  return Math.ceil(header.offsetHeight + padV + contentH);
}

function maybeResize() {
  requestAnimationFrame(() => {
    const h = desiredContentHeight();
    if (Number.isFinite(h) && Math.abs(h - window.innerHeight) > 2) api.resizePanel(h);
  });
}

function showView(name) {
  for (const v of VIEWS) $(`view-${v}`).classList.toggle("hidden", v !== name);
  menuEl.classList.add("hidden");
  maybeResize();
}
btnSettings.addEventListener("click", () => showView("settings"));
btnHelp.addEventListener("click", () => showView("help"));
document.querySelectorAll(".btn-back").forEach((b) =>
  b.addEventListener("click", () => showView("main"))
);

// ---------- Changelog (données embarquées, FR/EN selon la langue résolue) ----------

function buildChangelog() {
  const el = $("changelogContent");
  const lang = currentLang === "en" ? "en" : "fr";
  const frag = document.createDocumentFragment();
  for (const entry of globalThis.SystralChangelog ?? []) {
    const h = document.createElement("h3");
    h.textContent = entry.h?.[lang] ?? entry.h?.fr ?? entry.h;
    const p = document.createElement("p");
    p.innerHTML = entry.p?.[lang] ?? entry.p?.fr ?? entry.p; // contenu statique embarqué avec l'app
    frag.append(h, p);
  }
  el.replaceChildren(frag);
}
buildChangelog();

// ---------- Aide (contenu i18n, reconstruit à chaque changement de langue) ----------

const DONATION_LIBERAPAY = "https://liberapay.com/cabon14/";
// Tipeee sert une UI française sur fr.tipeee.com et anglaise sur en.tipeee.com
const DONATION_TIPEEE_FR = "https://fr.tipeee.com/cabon14/";
const DONATION_TIPEEE_EN = "https://en.tipeee.com/cabon14/";

function buildHelp() {
  const el = $("helpContent");
  const frag = document.createDocumentFragment();

  const lead = document.createElement("p");
  lead.className = "lead";
  lead.textContent = t("help_lead");
  frag.append(lead);

  const byokH = document.createElement("h3");
  byokH.textContent = t("help_byok_h");
  const byokP = document.createElement("p");
  byokP.textContent = t("help_byok_p");
  frag.append(byokH, byokP);

  const usageH = document.createElement("h3");
  usageH.textContent = t("help_usage_h");
  const usageP = document.createElement("p");
  usageP.textContent = t("help_usage_p");
  frag.append(usageH, usageP);

  const linksH = document.createElement("h3");
  linksH.textContent = t("help_links_h");
  const links = document.createElement("ul");
  links.className = "doc-links";
  const mkLink = (href, labelKey) => {
    const li = document.createElement("li");
    const a = document.createElement("a");
    a.href = href;
    a.textContent = t(labelKey);
    a.addEventListener("click", (e) => {
      e.preventDefault();
      api.openExternal(href);
    });
    li.append(a);
    return li;
  };
  links.append(
    mkLink("https://admin.mistral.ai/subscription", "help_links_sub"),
    mkLink("https://github.com/scabon/systral", "help_links_src")
  );
  frag.append(linksH, links);

  el.replaceChildren(frag);
}

// ---------- À propos ----------

function buildAbout() {
  const el = $("aboutContent");
  const frag = document.createDocumentFragment();

  const brand = document.createElement("p");
  brand.className = "brand-line";
  brand.textContent = `${t("appName")}${versionEl.textContent ? ` ${versionEl.textContent}` : ""}`;

  const tagline = document.createElement("p");
  tagline.textContent = t("about_tagline");

  const note = document.createElement("p");
  note.className = "about-note";
  note.textContent = t("about_note");

  const siteLine = document.createElement("p");
  siteLine.className = "about-line";
  const madeBy = document.createElement("span");
  madeBy.textContent = `${t("made_by")} `;
  const site = document.createElement("a");
  site.href = "https://cabon14.com/";
  site.textContent = t("about_site");
  site.addEventListener("click", (e) => {
    e.preventDefault();
    api.openExternal(site.href);
  });
  siteLine.append(madeBy, site);

  const supportLine = document.createElement("p");
  supportLine.className = "about-line";
  const supportLabel = document.createElement("span");
  supportLabel.textContent = `${t("support_label")} `;
  const support = document.createElement("a");
  support.href = `mailto:${t("support_email")}`;
  support.textContent = t("support_email");
  supportLine.append(supportLabel, support);

  const donateH = document.createElement("h3");
  donateH.textContent = t("donate_title");
  const donateRow = document.createElement("div");
  donateRow.className = "donate-row";
  const liberapay = document.createElement("a");
  liberapay.href = DONATION_LIBERAPAY;
  liberapay.className = "donate-liberapay";
  liberapay.textContent = t("donate_liberapay");
  liberapay.addEventListener("click", (e) => {
    e.preventDefault();
    api.openExternal(DONATION_LIBERAPAY);
  });
  const tipeee = document.createElement("a");
  const tipeeeUrl = currentLang === "fr" ? DONATION_TIPEEE_FR : DONATION_TIPEEE_EN;
  tipeee.href = tipeeeUrl;
  tipeee.className = "donate-tipeee";
  tipeee.textContent = t("donate_tipeee");
  tipeee.addEventListener("click", (e) => {
    e.preventDefault();
    api.openExternal(tipeeeUrl);
  });
  donateRow.append(liberapay, tipeee);

  frag.append(brand, tagline, note, siteLine, supportLine, donateH, donateRow);
  el.replaceChildren(frag);
}
buildHelp();
buildAbout();

load();
