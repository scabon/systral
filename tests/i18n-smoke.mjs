// Smoke test du moteur i18n embarqué : resolveLang (system/fr/en + locale OS),
// makeT (fr/en, interpolation {name}, fallback clé inconnue), parité fr/en.
// Usage : node tests/i18n-smoke.mjs
await import("../src/shared/i18n.js");
const { resolveLang, makeT, I18N_MESSAGES } = globalThis.SystralI18n;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

check("system + locale fr-FR -> fr", resolveLang("system", "fr-FR") === "fr");
check("system + locale en-US -> en", resolveLang("system", "en-US") === "en");
check("system + locale vide -> en", resolveLang("system", "") === "en");
check("fr forcé -> fr", resolveLang("fr", "en-US") === "fr");
check("en forcé -> en", resolveLang("en", "fr-FR") === "en");

const tfr = makeT("fr");
const ten = makeT("en");
check("fr appName", tfr("appName") === "Systral");
check("fr menu_quit", tfr("menu_quit") === "Quitter");
check("en menu_quit", ten("menu_quit") === "Quit");
check("fr account_connect présent", tfr("account_connect") === "Se connecter");
check("en account_connect", ten("account_connect") === "Sign in");
check("fr auth_login_done présent", tfr("auth_login_done").includes("Connecté"));
check("fr interpolation", tfr("ago_min", { n: 5 }) === "il y a 5 min");
check("en interpolation", ten("reset_in_days", { n: 3 }) === "in 3 days");
check("fr tray_line", tfr("tray_line", { pct: 42, label: "plan Vibe" }) === "42 % — plan Vibe");
check("clé inconnue -> clé", tfr("nope") === "nope");
check(
  "parité fr/en",
  Object.keys(I18N_MESSAGES.fr).length === Object.keys(I18N_MESSAGES.en).length,
  `fr=${Object.keys(I18N_MESSAGES.fr).length} en=${Object.keys(I18N_MESSAGES.en).length}`
);
I18N_MESSAGES.fr.test_only = "valeur-fr";
check("clé présente en fr seul -> fallback fr", ten("test_only") === "valeur-fr");

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
