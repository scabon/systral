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
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

function badgeColor(pct, settings) {
  return pct >= settings.dangerPct
    ? "#b3261e" // rouge
    : pct >= settings.warnPct
      ? "#f9a825" // orange
      : "#1a7f37"; // vert
}

// Choisit la source de % la plus fraîche et la plus pertinente.
function pickBudgetRecord(consoleCredits, accountBudget, now = Date.now(), ttlMs = BUDGET_TTL_MS) {
  const fresh = (rec) => rec && now - rec.fetchedAt < ttlMs;
  if (fresh(accountBudget)) {
    if (accountBudget.vibe) {
      return {
        ...accountBudget.vibe,
        total: accountBudget.vibe.initial_budget,
        label: "plan Vibe",
        labelKey: "badge_plan_vibe",
        fetchedAt: accountBudget.fetchedAt,
        source: accountBudget.source,
      };
    }
    if (accountBudget.api) {
      return {
        ...accountBudget.api,
        total: accountBudget.api.initial_budget,
        label: "allocation API",
        labelKey: "badge_allocation",
        fetchedAt: accountBudget.fetchedAt,
        source: accountBudget.source,
      };
    }
  }
  if (
    fresh(consoleCredits) &&
    consoleCredits.usage_percentage != null &&
    (consoleCredits.total ?? 0) > 0
  ) {
    return { ...consoleCredits, label: "crédits PAYG", labelKey: "badge_payg" };
  }
  return null;
}

// État du badge, partagé entre le badge natif (taskbar/dock) et la fenêtre :
// même source prioritaire, même % et même couleur.
function computeBadgeState({ settings, consoleCredits, accountBudget, now = Date.now() }) {
  const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
  const record = pickBudgetRecord(consoleCredits, accountBudget, now);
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
    label: record.label,
    labelKey: record.labelKey,
    pct,
    color: badgeColor(pct, s),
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

// Décide si une notification de reset de période doit partir (une seule
// fois par période, et jamais au premier démarrage : pas de période
// précédente connue). Sans resetAt connu (pas de source compte), rien.
function checkReset(state, settings, resetNotif, now = Date.now()) {
  const s = { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
  if (s.notifyOnReset === false || state.resetAt == null) return { notify: false, resetNotif };
  const periodKey = state.resetAt;
  const last = resetNotif?.period ?? null;
  if (last === periodKey) return { notify: false, resetNotif };
  const notify = last != null;
  return { notify, resetNotif: { period: periodKey, at: now } };
}

const SystralBadgeCoreApi = {
  BUDGET_TTL_MS,
  DEFAULT_SETTINGS,
  round2,
  badgeColor,
  pickBudgetRecord,
  computeBadgeState,
  checkAlert,
  checkReset,
};
if (typeof module !== "undefined" && module.exports) module.exports = SystralBadgeCoreApi;
if (typeof globalThis !== "undefined") globalThis.SystralBadgeCore = SystralBadgeCoreApi;
