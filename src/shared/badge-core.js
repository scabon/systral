// Systral - cœur du badge de consommation (porté du background de Netstral).
// 100 % pur : aucune dépendance Electron/chrome, `now` injectable pour les tests.
//
// Priorité des sources pour le % :
// 1. plan Vibe (admin billing.budget.vibe_budget — la page /subscription) ;
// 2. allocation API incluse dans l'abonnement (api_budget) ;
// 3. crédits PAYG de la console (wallet non nul).
// mode "account" = une source 1-3 fraîche, mode "none" = aucune : pas de
// repli (le comptage local de tokens a été retiré, comme sur Netstral).

const BUDGET_TTL_MS = 60 * 60 * 1000; // 1 h

const DEFAULT_SETTINGS = {
  warnPct: 70,
  dangerPct: 90,
  lang: "system", // system | fr | en
  theme: "system", // system | light | dark
  alertsEnabled: true,
  alertPct: 90,
  notifyOnReset: true,
  autostart: false,
  taskbarBadge: true, // badge natif taskbar/dock (Windows/macOS), activé par défaut
  // barre de progression SOUS l'icône taskbar (Windows) : "none" | "month" |
  // "projection" (conso projetée à la fin du mois, cappée à 100 % à l'affichage)
  taskbarProgress: "projection",
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

// Niveau (ok/warn/danger) : la fenêtre colore le TEXTE via des variables CSS
// contrastées par thème ; la couleur hexa ne sert qu'aux barres.
function badgeLevel(pct, settings) {
  return pct >= settings.dangerPct ? "danger" : pct >= settings.warnPct ? "warn" : "ok";
}

function badgeColor(pct, settings) {
  return pct >= settings.dangerPct
    ? "#b3261e" // rouge
    : pct >= settings.warnPct
      ? "#f9a825" // orange
      : "#1a7f37"; // vert
}

// Choisit la source de % la plus fraîche et la plus pertinente.
function pickBudgetRecord(accountBudget, now = Date.now(), ttlMs = BUDGET_TTL_MS) {
  const fresh = (rec) => rec && now - rec.fetchedAt < ttlMs;
  if (fresh(accountBudget)) {
    if (accountBudget.vibe) {
      return {
        ...accountBudget.vibe,
        total: accountBudget.vibe.initial_budget,
        labelKey: "badge_plan_vibe",
        fetchedAt: accountBudget.fetchedAt,
        source: accountBudget.source,
      };
    }
    if (accountBudget.api) {
      return {
        ...accountBudget.api,
        total: accountBudget.api.initial_budget,
        labelKey: "badge_allocation",
        fetchedAt: accountBudget.fetchedAt,
        source: accountBudget.source,
      };
    }
  }
  return null;
}

// État du badge, partagé entre le badge natif (taskbar/dock) et la fenêtre :
// même source prioritaire, même % et même couleur.
function computeBadgeState({ settings, accountBudget, now = Date.now() }) {
  const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
  const record = pickBudgetRecord(accountBudget, now);
  if (!record) {
    return { mode: "none", pct: null, color: null };
  }
  const pct = Math.min(100, Math.round(record.usage_percentage));
  const spent =
    record.total != null
      ? round2((record.usage_percentage / 100) * record.total)
      : null;
  return {
    mode: "account",
    source: record.source ?? null,
    labelKey: record.labelKey,
    pct,
    color: badgeColor(pct, s),
    level: badgeLevel(pct, s),
    spent,
    total: record.total != null ? round2(record.total) : null,
    currency: record.currency ?? "EUR",
    resetAt: record.reset_at ?? null,
    fetchedAt: record.fetchedAt ?? null,
  };
}

// Décide si une notification de seuil doit partir (une seule fois par
// passage au-dessus du seuil ; reset quand on redescend sous le seuil).
// Renvoie { notify, alertState } — alertState à persister tel quel.
function checkAlert(state, settings, alertState, now = Date.now()) {
  const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
  if (s.alertsEnabled === false || state.pct == null) return { notify: false, alertState };
  const alerted = alertState?.alertedPct ?? null;
  if (state.pct >= s.alertPct && alerted == null) {
    return { notify: true, alertState: { alertedPct: state.pct, at: now } };
  }
  if (state.pct < s.alertPct && alerted != null) {
    return { notify: false, alertState: { alertedPct: null } };
  }
  return { notify: false, alertState };
}

// ---------- notification de reset de période ----------
// Porté de Netstral (v1.0.2) : la notif « quota réinitialisé » ne part que
// quand la période de facturation AVANCE (resetAt strictement postérieur à
// la dernière période connue). Une oscillation de lecture (source vibe vs
// api, valeur qui revient en arrière, format différent de la même date) ne
// doit jamais notifier.
//
// parseResetTs n'accepte qu'une date ISO (string) ou un timestamp unix (s/ms)
// dans une plage crédible : Date.parse(0) vaut ~an 2000, d'où la borne
// explicite (aucune date avant 2020 n'est un reset crédible).
const MIN_RESET_TS = Date.parse("2020-01-01T00:00:00Z");

function parseResetTs(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw >= 1e12 && raw < 4e12) return raw; // timestamp ms
    if (raw >= 1e9 && raw < 4e9) return raw * 1000; // timestamp s
    return NaN;
  }
  if (typeof raw !== "string") return NaN;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) && ts >= MIN_RESET_TS ? ts : NaN;
}

// Décide si une notification de reset doit partir. Jamais au premier
// démarrage (pas de période précédente connue). Lecture dégénérée (null, 0,
// date illisible) : ignorée SANS toucher resetNotif.
// Renvoie { notify, resetNotif } — resetNotif à persister tel quel.
function checkReset(state, settings, resetNotif, now = Date.now()) {
  const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
  if (s.notifyOnReset === false) return { notify: false, resetNotif };
  const ts = parseResetTs(state.resetAt);
  if (!Number.isFinite(ts)) return { notify: false, resetNotif };
  const periodKey = new Date(ts).toISOString();
  const last = resetNotif?.period ?? null;
  if (last === periodKey) return { notify: false, resetNotif };
  const lastEnd = parseResetTs(last);
  const lastKnown = Number.isFinite(lastEnd) ? lastEnd : null;
  // même période sous un autre format, ou période qui recule : rien
  if (lastKnown != null && ts <= lastKnown) return { notify: false, resetNotif };
  // premier démarrage ou clé héritée illisible : on enregistre sans notifier
  const notify = last != null && lastKnown != null;
  return { notify, resetNotif: { period: periodKey, at: now } };
}

// ---------- période de facturation, projection ----------
// Même calcul pour la barre sous l'icône taskbar (main) et la projection de
// la fenêtre (renderer, qui charge ce fichier) : la période se termine à
// resetAt (un mois après son début) ; sans resetAt crédible et futur, mois
// calendaire UTC. Avant v1.3.2 la barre taskbar utilisait le mois calendaire
// local, d'où des chiffres différents de la fenêtre pour un reset le 14.

const DAY_MS = 86400000;
// En dessous, la projection extrapole 1-2 jours de conso (5 % le 1er jour
// -> ~150 %) : on ne l'affiche pas.
const MIN_PROJECTION_DAYS = 3;

function periodProgress(resetAt, now = Date.now()) {
  const nowTs = typeof now === "number" ? now : now.getTime();
  const resetTs = parseResetTs(resetAt);
  let start, end;
  if (Number.isFinite(resetTs) && resetTs > nowTs) {
    const prev = new Date(resetTs);
    prev.setUTCMonth(prev.getUTCMonth() - 1);
    start = prev.getTime();
    end = resetTs;
  } else {
    const d = new Date(nowTs);
    start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }
  const periodDays = Math.round((end - start) / DAY_MS);
  const daysLeft = Math.min(periodDays, Math.max(0, Math.ceil((end - nowTs) / DAY_MS)));
  const daysElapsed = Math.max(1, periodDays - daysLeft);
  return { periodDays, daysLeft, daysElapsed, fraction: Math.min(1, daysElapsed / periodDays) };
}

// % de quota projeté à la fin de la période (peut dépasser 100), ou null
// (pas de %, ou trop tôt dans la période).
function projectionPct(pct, resetAt, now = Date.now()) {
  if (pct == null || !Number.isFinite(Number(pct))) return null;
  const p = periodProgress(resetAt, now);
  if (p.daysElapsed < MIN_PROJECTION_DAYS) return null;
  return Number(pct) / p.fraction;
}

// Projection détaillée pour la fenêtre : rythme (%/jour), % estimé en fin de
// période, jours avant 100 % ; tooEarly = pas assez de recul pour extrapoler.
function projectionDetails(pct, resetAt, now = Date.now()) {
  if (pct == null || !Number.isFinite(Number(pct))) return null;
  const { periodDays, daysLeft, daysElapsed } = periodProgress(resetAt, now);
  const rate = pct / daysElapsed; // % par jour
  return {
    rate,
    endPct: rate * periodDays,
    daysTo100: pct > 0 ? (100 - pct) / rate : Infinity,
    daysLeft,
    periodDays,
    daysElapsed,
    tooEarly: daysElapsed < MIN_PROJECTION_DAYS,
  };
}

// ---------- barre de progression sous l'icône taskbar (Windows) ----------
// ITaskbarList3::SetProgressValue, exposé par Electron via win.setProgressBar.
// Contrairement au badge WinRT, PAS besoin d'identité de package : la barre
// fonctionne en build MSIX comme en NSIS/dev. Windows uniquement.
// "month" = avancement de la période ; "projection" = % de quota projeté à
// la fin de la période (peut dépasser 100 %).
// Renvoie { value: 0..1, mode: "normal"|"error", rawPct? } ou { value: -1 }
// pour masquer. value cappée à 1 ; au-delà, mode "error" (barre rouge).
function taskbarProgressFor(setting, pct, resetAt = null, now = Date.now()) {
  if (setting === "month") {
    return { value: periodProgress(resetAt, now).fraction, mode: "normal" };
  }
  if (setting === "projection") {
    const proj = projectionPct(pct, resetAt, now);
    if (proj == null) return { value: -1 };
    return {
      value: Math.min(1, Math.max(0, proj / 100)),
      mode: proj > 100 ? "error" : "normal",
      rawPct: round2(proj),
    };
  }
  return { value: -1 }; // "none" ou valeur inconnue
}

const SystralBadgeCoreApi = {
  BUDGET_TTL_MS,
  DEFAULT_SETTINGS,
  round2,
  badgeColor,
  badgeLevel,
  pickBudgetRecord,
  computeBadgeState,
  checkAlert,
  checkReset,
  parseResetTs,
  DAY_MS,
  MIN_PROJECTION_DAYS,
  periodProgress,
  projectionPct,
  projectionDetails,
  taskbarProgressFor,
};
if (typeof module !== "undefined" && module.exports) module.exports = SystralBadgeCoreApi;
if (typeof globalThis !== "undefined") globalThis.SystralBadgeCore = SystralBadgeCoreApi;
