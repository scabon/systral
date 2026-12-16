// Systral - i18n embarqué (fr/en). La langue "system" suit la locale de l'OS
// (résolue côté main via app.getLocale(), passée aux fenêtres dans l'état).
// Les éléments portant data-flag (selects de langue/thème, style wagonBAR)
// voient leur texte préfixé par l'emoji du flag.
// Utilisable en <script> classique (attache globalThis.SystralI18n), en
// require() Node (module.exports) et en test (vm / import).

const I18N_MESSAGES = {
  fr: {
    appName: "Systral",
    menu_openChat: "Ouvrir le chat",
    menu_panel: "Panneau",
    menu_quit: "Quitter",
    menu_refresh: "Actualiser la conso",
    menu_changelog: "Changelog",
    menu_about: "À propos",
    menu_settings: "Réglages",
    menu_help: "Aide",
    back: "Retour",
    menu_console: "Console Mistral",
    menu_subscription: "Abonnement (admin)",
    conso_title: "Consommation",
    conso_no_budget: "Aucune donnée de compte pour l'instant.",
    conso_no_budget_hint:
      "Cliquez sur « Se connecter » pour lire la conso réelle du compte.",
    refresh_in_progress: "Actualisation…",
    err_prefix: "Erreur :",
    ago_now: "à l'instant",
    ago_min: "il y a {n} min",
    ago_hour: "il y a {n} h",
    read_ago: "lu {ago}",
    amount_of: "{a} sur {b}",
    badge_plan_vibe: "plan Vibe",
    badge_allocation: "allocation API",
    plan_label: "Type de plan",
    plan_free: "Gratuit",
    plan_pro: "Pro",
    plan_enterprise: "Entreprise",
    plan_team: "Team",
    plan_scale: "Scale",
    plan_trial: "Essai",
    plan_basic: "Basique",
    plan_payg: "PAYG",
    plan_individual: "Individuel",
    reset_label: "Réinitialisation",
    reset_in_days: "dans {n} jours",
    reset_tomorrow: "demain",
    reset_today: "aujourd'hui",
    session_error_connect: "{err} Connectez-vous sur {link}.",
    session_connect_hint:
      "Connectez-vous à votre compte Mistral (bouton « Se connecter ») pour afficher votre consommation réelle — {link}.",
    // erreurs de lecture du compte (budget.js, traduites via t injecté —
    // port de netstral 76cd6aa : plus de français en dur côté main)
    err_network: "Réseau : {msg}",
    err_token_redirect: "Redirection vers la connexion Mistral (clé invalide ?).",
    err_token_http: "Clé API Mistral refusée (HTTP {status}).",
    err_http: "HTTP {status}",
    err_not_json: "Réponse non-JSON (clé invalide ?)",
    err_bad_format: "Format de réponse inattendu.",
    err_no_budget: "Aucun budget exploitable dans la réponse.",
    err_no_plan: "Réponse reçue mais aucun nom de plan reconnu.",
    err_no_response: "Aucune réponse exploitable.",
    err_no_token: "Pas de clé API Mistral — reconnectez-vous.",
    // refresh échoué mais valeurs en cache (réseau coupé, ex. train) :
    // {link} en fin de phrase, SANS point après (le split gère le lien)
    refresh_failed_cached:
      "Dernier rafraîchissement échoué ({err}) : les valeurs affichées sont les dernières connues. Reconnexion : {link}",
    proj_title: "Projection fin de période",
    proj_rate: "Rythme actuel : {r} %/jour ({e} j écoulés sur {p}, réinit dans {d} j)",
    proj_stat_rate: "Rythme",
    proj_stat_rate_v: "{r} %/jour",
    proj_stat_elapsed: "Écoulés",
    proj_stat_elapsed_v: "{e} / {p} j",
    proj_stat_reset: "Réinitialisation",
    proj_stat_reset_v: "dans {d} j",
    proj_100_before: "À ce rythme, 100 % atteints dans ~{n} j (avant la réinitialisation)",
    proj_100_after: "À ce rythme, 100 % atteints dans ~{n} j (après la réinitialisation)",
    proj_100_none: "Aucune conso pour l'instant — 100 % hors de portée à ce rythme.",
    proj_too_early: "Projection disponible à partir du {n}e jour de la période (trop peu de recul avant).",
    menu_label: "Menu",
    auth_logged_out_key: "Déconnecté. La clé API créée à la connexion reste active : supprimez-la si besoin sur {link}.",
    auth_memory_only: "Aucun trousseau système disponible : la clé API est gardée en mémoire seulement (reconnexion au prochain lancement).",
    notif_title: "Systral — consommation à {pct} %",
    notif_body: "{label} : {pct} % du budget consommé ({amount}).",
    // réglages (dans le panneau)
    set_title: "Réglages",
    account_label: "Compte Mistral",
    account_connected: "connecté",
    account_not_connected: "non connecté",
    account_connect: "Se connecter",
    account_disconnect: "Se déconnecter",
    auth_login_hint: "Votre navigateur va s'ouvrir sur la page de connexion Mistral (console.mistral.ai)…",
    auth_login_pending: "Validez la connexion dans votre navigateur : {link}",
    auth_login_note:
      "La page Mistral affichera « Authorize Mistral Vibe Code? » : c'est le nom du client CLI officiel utilisé pour cette connexion — validez normalement.",
    auth_login_done: "Connecté à Mistral — conso du compte disponible.",
    auth_login_timeout: "Connexion annulée ou expirée (validation non faite à temps).",
    auth_logged_out: "Déconnecté du compte Mistral.",
    set_theme_label: "Thème",
    set_theme_system: "Système",
    set_theme_light: "Clair",
    set_theme_dark: "Sombre",
    set_lang_label: "Langue",
    set_lang_system: "Système",
    set_alerts_enabled: "Activer les notifications",
    set_alert_pct_label: "Me notifier à (%)",
    set_notify_reset: "Me notifier à la réinitialisation du quota",
    set_autostart: "Lancer au démarrage",
    set_taskbar_badge: "Afficher le % sur la barre des tâches (badge natif)",
    set_taskbar_progress_label: "Barre sous l'icône (Windows)",
    set_taskbar_progress_none: "Aucune",
    set_taskbar_progress_month: "Avancement de la période",
    set_taskbar_progress_projection: "Projection du quota (fin de période)",
    notif_reset_title: "Systral — quota réinitialisé",
    notif_reset_body: "Nouveau cycle de facturation : la consommation repart de 0.",
    // aide (contenu de la vue Aide)
    help_lead:
      "Suivez votre consommation Mistral (fenêtre + badge % sur la barre des tâches) et ouvrez chat.mistral.ai en un clic.",
    help_byok_h: "Aucune clé API à saisir",
    help_byok_p:
      "Systral n'a besoin d'aucune clé API saisie à la main : le chat se fait sur chat.mistral.ai. L'app lit la facturation avec une clé API créée automatiquement par le bouton « Se connecter » (browser sign-in) ; aucune donnée ne transite par un serveur intermédiaire.",
    help_usage_h: "Consommation du compte",
    help_usage_p:
      "Via le bouton « Se connecter », votre navigateur s'ouvre sur la page de connexion Mistral (console.mistral.ai, browser sign-in comme la CLI Vibe) : aucun mot de passe ni code à copier, la clé API reçue est stockée chiffrée sur la machine (safeStorage). L'app lit alors la consommation réelle du compte via l'API Mistral et l'affiche sur la barre des tâches (badge natif) et dans la fenêtre. Sans connexion, aucune donnée de compte n'est disponible.",
    help_links_h: "Liens",
    help_links_sub: "Abonnement (admin.mistral.ai)",
    help_links_src: "Code source (GitHub scabon/systral)",
    // à propos (vue À propos, style wagonBAR : site / support / dons)
    about_tagline:
      "Application fenêtre pour suivre sa consommation Mistral : badge % sur la barre des tâches (natif) et raccourci vers chat.mistral.ai.",
    about_note:
      "Projet personnel, non affilié à Mistral. Vos données restent sur votre machine.",
    made_by: "Créé par :",
    about_site: "cabon14.com",
    support_label: "Assistance :",
    support_email: "support@cabon14.com",
    donate_title: "Soutenir Systral",
    donate_liberapay: "Soutenir sur Liberapay",
    donate_tipeee: "Pourboire sur Tipeee",
  },
  en: {
    appName: "Systral",
    menu_openChat: "Open chat",
    menu_panel: "Panel",
    menu_quit: "Quit",
    menu_refresh: "Refresh usage",
    menu_changelog: "Changelog",
    menu_about: "About",
    menu_settings: "Settings",
    menu_help: "Help",
    back: "Back",
    menu_console: "Mistral console",
    menu_subscription: "Subscription (admin)",
    conso_title: "Usage",
    conso_no_budget: "No account data yet.",
    conso_no_budget_hint: "Click \"Sign in\" to read the account's real usage.",
    refresh_in_progress: "Refreshing…",
    err_prefix: "Error:",
    ago_now: "just now",
    ago_min: "{n} min ago",
    ago_hour: "{n} h ago",
    read_ago: "read {ago}",
    amount_of: "{a} of {b}",
    badge_plan_vibe: "Vibe plan",
    badge_allocation: "API allowance",
    plan_label: "Plan type",
    plan_free: "Free",
    plan_pro: "Pro",
    plan_enterprise: "Enterprise",
    plan_team: "Team",
    plan_scale: "Scale",
    plan_trial: "Trial",
    plan_basic: "Basic",
    plan_payg: "PAYG",
    plan_individual: "Individual",
    reset_label: "Reset",
    reset_in_days: "in {n} days",
    reset_tomorrow: "tomorrow",
    reset_today: "today",
    session_error_connect: "{err} Sign in to {link}.",
    session_connect_hint:
      "Sign in to your Mistral account (\"Sign in\" button) to show your real usage — {link}.",
    // account read errors (budget.js, translated via injected t —
    // port of netstral 76cd6aa: no hardcoded French on the main side)
    err_network: "Network: {msg}",
    err_token_redirect: "Redirected to Mistral login (invalid API key?).",
    err_token_http: "Mistral API key rejected (HTTP {status}).",
    err_http: "HTTP {status}",
    err_not_json: "Non-JSON response (invalid API key?)",
    err_bad_format: "Unexpected response format.",
    err_no_budget: "No usable budget in the response.",
    err_no_plan: "Response received but no plan name recognized.",
    err_no_response: "No usable response.",
    err_no_token: "No Mistral API key — sign in again.",
    // refresh failed but cached values shown (network down, e.g. on a train):
    // {link} at the end, NO trailing period (the split handles the link)
    refresh_failed_cached:
      "Last refresh failed ({err}): showing the last known values. Sign in again: {link}",
    proj_title: "End-of-period projection",
    proj_rate: "Current rate: {r} %/day ({e} of {p} days elapsed, reset in {d} d)",
    proj_stat_rate: "Rate",
    proj_stat_rate_v: "{r} %/day",
    proj_stat_elapsed: "Elapsed",
    proj_stat_elapsed_v: "{e} / {p} d",
    proj_stat_reset: "Reset",
    proj_stat_reset_v: "in {d} d",
    proj_100_before: "At this rate, 100 % reached in ~{n} d (before reset)",
    proj_100_after: "At this rate, 100 % reached in ~{n} d (after reset)",
    proj_100_none: "No usage yet — 100 % out of reach at this rate.",
    proj_too_early: "Projection available from day {n} of the billing period (not enough data before).",
    menu_label: "Menu",
    auth_logged_out_key: "Signed out. The API key created at sign-in is still active: delete it if needed on {link}.",
    auth_memory_only: "No system keyring available: the API key is kept in memory only (sign in again at next launch).",
    notif_title: "Systral — usage at {pct} %",
    notif_body: "{label}: {pct} % of the budget used ({amount}).",
    set_title: "Settings",
    account_label: "Mistral account",
    account_connected: "connected",
    account_not_connected: "not connected",
    account_connect: "Sign in",
    account_disconnect: "Sign out",
    auth_login_hint: "Your browser will open the Mistral sign-in page (console.mistral.ai)…",
    auth_login_pending: "Approve the sign-in in your browser: {link}",
    auth_login_note:
      "The Mistral page will show \"Authorize Mistral Vibe Code?\": that is the official CLI client name used for this sign-in — just approve.",
    auth_login_done: "Signed in to Mistral — account usage available.",
    auth_login_timeout: "Sign-in cancelled or expired (not validated in time).",
    auth_logged_out: "Signed out of the Mistral account.",
    set_theme_label: "Theme",
    set_theme_system: "System",
    set_theme_light: "Light",
    set_theme_dark: "Dark",
    set_lang_label: "Language",
    set_lang_system: "System",
    set_alerts_enabled: "Enable notifications",
    set_alert_pct_label: "Notify me at (%)",
    set_notify_reset: "Notify me when the quota resets",
    set_autostart: "Launch at login",
    set_taskbar_badge: "Show % on the taskbar (native badge)",
    set_taskbar_progress_label: "Progress bar under the icon (Windows)",
    set_taskbar_progress_none: "None",
    set_taskbar_progress_month: "Billing period progress",
    set_taskbar_progress_projection: "Quota projection (end of period)",
    notif_reset_title: "Systral — quota reset",
    notif_reset_body: "New billing cycle: usage is back to 0.",
    help_lead:
      "Track your Mistral usage (window + % badge on the taskbar) and open chat.mistral.ai in one click.",
    help_byok_h: "No API key to type in",
    help_byok_p:
      "Systral needs no API key entered by hand: chat happens on chat.mistral.ai. The app reads billing with an API key created automatically by the \"Sign in\" button (browser sign-in); no data goes through any intermediary server.",
    help_usage_h: "Account usage",
    help_usage_p:
      "With the \"Sign in\" button, your browser opens the Mistral sign-in page (console.mistral.ai, browser sign-in like the Vibe CLI): no password or code to paste, the API key received is stored encrypted on the machine (safeStorage). The app then reads the account's real usage through the Mistral API and shows it on the taskbar (native badge) and in the window. Without sign-in, no account data is available.",
    help_links_h: "Links",
    help_links_sub: "Subscription (admin.mistral.ai)",
    help_links_src: "Source code (GitHub scabon/systral)",
    about_tagline:
      "Windowed app to track your Mistral usage, with a % badge on the taskbar (native) and a shortcut to chat.mistral.ai.",
    about_note:
      "Personal project, not affiliated with Mistral. Your data stays on your machine.",
    made_by: "Made by:",
    about_site: "cabon14.com",
    support_label: "Support:",
    support_email: "support@cabon14.com",
    donate_title: "Support Systral",
    donate_liberapay: "Donate on Liberapay",
    donate_tipeee: "Tip on Tipeee",
  },
};

function resolveLang(setting, uiLang) {
  if (setting === "fr" || setting === "en") return setting;
  return String(uiLang || "").toLowerCase().startsWith("fr") ? "fr" : "en";
}

// t(key, subs) avec interpolation {name}
function makeT(lang) {
  const dict = I18N_MESSAGES[lang] ?? I18N_MESSAGES.fr;
  const fr = I18N_MESSAGES.fr;
  return (key, subs) => {
    let s = dict[key] ?? fr[key] ?? key;
    if (subs) {
      for (const [k, v] of Object.entries(subs)) {
        s = s.replaceAll(`{${k}}`, String(v));
      }
    }
    return s;
  };
}

// Applique t() au DOM : [data-i18n] -> textContent (préfixé de data-flag si
// présent, style wagonBAR pour les selects), [data-i18n-ph] -> placeholder,
// [data-i18n-title] -> title.
function applyI18n(root, t) {
  for (const el of root.querySelectorAll("[data-i18n]")) {
    const flag = el.dataset.flag ? el.dataset.flag + " " : "";
    el.textContent = flag + t(el.getAttribute("data-i18n"));
  }
  for (const el of root.querySelectorAll("[data-i18n-ph]")) {
    el.setAttribute("placeholder", t(el.getAttribute("data-i18n-ph")));
  }
  for (const el of root.querySelectorAll("[data-i18n-title]")) {
    el.setAttribute("title", t(el.getAttribute("data-i18n-title")));
  }
  // Boutons icône (emoji/symbole) : nom accessible explicite.
  for (const el of root.querySelectorAll("[data-i18n-aria]")) {
    el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria")));
  }
}

// Thème : applique data-theme="dark"|"light" sur <html>.
function applyTheme(theme) {
  const dark =
    theme === "dark" ||
    (theme !== "light" &&
      typeof matchMedia === "function" &&
      matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  return dark;
}

const SystralI18nApi = { I18N_MESSAGES, resolveLang, makeT, applyI18n, applyTheme };
if (typeof module !== "undefined" && module.exports) module.exports = SystralI18nApi;
if (typeof globalThis !== "undefined") globalThis.SystralI18n = SystralI18nApi;
