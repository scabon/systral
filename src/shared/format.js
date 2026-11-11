// Systral - formatage + projection (portés de la pop-up de Netstral).
// Pur : la locale et `t` sont injectés, `now` aussi pour les tests.

const DAY_MS = 86400000;

const fmtEUR = (n, cur = "EUR", locale = "fr-FR") =>
  `${n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${cur}`;
const fmtTokens = (n, locale = "fr-FR") => n.toLocaleString(locale);

// Format compact yyyy-MM-dd, composantes UTC (les reset Mistral sont à 00:00:00Z).
function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

// "il y a X" à partir d'un timestamp, via t() injecté.
function makeIlYA(t, now = Date.now()) {
  return (ts) => {
    const min = Math.max(0, Math.round((now - ts) / 60000));
    if (min < 1) return t("ago_now");
    if (min < 60) return t("ago_min", { n: min });
    return t("ago_hour", { n: Math.round(min / 60) });
  };
}

// Projection à partir du % actuel et de la date de réinitialisation :
// rythme (%/jour), % estimé en fin de période (peut dépasser 100 %),
// jours restants avant 100 % à ce rythme. Sans resetAt connu, on prend le
// mois calendaire UTC comme période.
function computeProjection(b, now = Date.now()) {
  if (b?.pct == null) return null;
  const resetTs = b.resetAt ? Date.parse(b.resetAt) : NaN;
  let periodDays, daysLeft;
  if (!Number.isNaN(resetTs)) {
    const prev = new Date(resetTs);
    prev.setUTCMonth(prev.getUTCMonth() - 1);
    periodDays = Math.round((resetTs - prev.getTime()) / DAY_MS);
    daysLeft = Math.max(0, Math.ceil((resetTs - now) / DAY_MS));
  } else {
    const d = new Date(now);
    const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    periodDays = Math.round((end - start) / DAY_MS);
    daysLeft = Math.max(0, Math.ceil((end - now) / DAY_MS));
  }
  const daysElapsed = Math.max(1, periodDays - daysLeft);
  const rate = b.pct / daysElapsed; // % par jour
  const endPct = rate * periodDays;
  const daysTo100 = b.pct > 0 ? (100 - b.pct) / rate : Infinity;
  return { rate, endPct, daysTo100, daysLeft, periodDays };
}

const SystralFormatApi = { DAY_MS, fmtEUR, fmtTokens, fmtDate, makeIlYA, computeProjection };
if (typeof module !== "undefined" && module.exports) module.exports = SystralFormatApi;
if (typeof globalThis !== "undefined") globalThis.SystralFormat = SystralFormatApi;
