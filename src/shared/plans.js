// Systral - détection du plan Mistral à partir de réponses JSON diverses
// (porté du background de Netstral). Pur, testable en Node.

const PLAN_PATTERNS = [
  [/(enterprise|entreprise)/i, "enterprise"],
  [/^(free|gratuit)$/i, "free"],
  [/^pro$/i, "pro"],
  [/^(basic|starter)$/i, "basic"],
  [/^(team|équipe)$/i, "team"],
  [/^scale$/i, "scale"],
  [/(trial|essai)/i, "trial"],
  [/(payg|pay[- ]as[- ]you[- ]go)/i, "payg"],
];

const SUBSCRIPTION_PROCS = [
  "billing.subscriptions.current",
  "billing.subscription",
  "billing.subscriptions.list",
  "billing.info",
];

// Aplati un objet JSON en "chemin.pointé=valeur" pour les chaînes (profondeur 5).
function flattenStrings(obj, prefix = "", depth = 0, out = {}) {
  if (depth > 5 || !obj || typeof obj !== "object") return out;
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out[path] = v;
    else if (v && typeof v === "object")
      flattenStrings(v, path, depth + 1, out);
  }
  return out;
}

// Aplati un objet JSON en "chemin.pointé=valeur" pour les nombres (profondeur 4).
function flattenNumeric(obj, prefix = "", depth = 0, out = {}) {
  if (depth > 4 || !obj || typeof obj !== "object") return out;
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "number") out[path] = v;
    else if (v && typeof v === "object" && !Array.isArray(v))
      flattenNumeric(v, path, depth + 1, out);
  }
  return out;
}

// Cherche un nom de plan dans les chaînes aplaties : d'abord les chemins
// explicites (plan/tier/subscription/…), puis toutes les autres. Les
// valeurs d'email/URL sont ignorées (faux positifs).
function classifyPlan(strings) {
  const entries = Object.entries(strings).filter(
    ([, v]) => !v.includes("@") && !v.includes("/")
  );
  const explicit = entries.filter(([p]) =>
    /(plan|tier|subscription|level|package|name)/i.test(p)
  );
  for (const [path, v] of [...explicit, ...entries]) {
    for (const [re, label] of PLAN_PATTERNS) {
      if (re.test(v)) return { plan: label, raw: v, path };
    }
  }
  return null;
}

const SystralPlansApi = {
  PLAN_PATTERNS,
  SUBSCRIPTION_PROCS,
  flattenStrings,
  flattenNumeric,
  classifyPlan,
};
if (typeof module !== "undefined" && module.exports) module.exports = SystralPlansApi;
if (typeof globalThis !== "undefined") globalThis.SystralPlans = SystralPlansApi;
