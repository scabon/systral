// Systral - données du changelog, affichées dans la vue « Changelog » du
// panneau (src/shared/changelog.js -> globalThis.SystralChangelog).
// Entrées au format { h: {fr, en}, p: {fr, en} } (HTML accepté dans p) ;
// le panneau choisit la langue résolue de l'app, fallback fr.
// Depuis la v1.0.0, l'historique est condensé : une entrée par version majeure
// (plus les changements notables de connexion/sécurité).
// La première entrée doit matcher la version du package.json.
const SystralChangelogData = [
  {
    h: {
      fr: "v1.3.2 — Interface rafraîchie, projection plus juste",
      en: "v1.3.2 — Refreshed interface, more accurate projection",
    },
    p: {
      fr: "Nouvelle interface : textes plus grands, pourcentage mis en avant, icônes vectorielles, cartes et bandeaux plus aérés, messages de connexion dans un bandeau lisible. La barre sous l'icône de la barre des tâches et la fenêtre projettent désormais sur la même période (celle qui se termine à la réinitialisation du quota), sans projection les deux premiers jours. Contrastes renforcés (pourcentage, textes secondaires, liens, bouton <b>Se connecter</b>), focus clavier visible, menu utilisable au clavier (Échap, flèches), boutons icônes nommés pour les lecteurs d'écran, montants au format de la langue choisie. Plus de fausse notification de réinitialisation, conso relue dès la sortie de veille. À la déconnexion, un rappel indique que la clé API reste active sur la console Mistral. Sans trousseau système (Linux), la clé n'est plus jamais écrite en clair : elle reste en mémoire.",
      en: "New interface: larger text, prominent percentage, vector icons, airier cards and banners, sign-in messages in a readable banner. The taskbar progress bar and the window now project over the same period (the one ending at the quota reset), with no projection during the first two days. Stronger contrast (percentage, secondary text, links, <b>Sign in</b> button), visible keyboard focus, keyboard-friendly menu (Escape, arrows), named icon buttons for screen readers, amounts in the chosen language format. No more false reset notifications, and usage is re-read right after waking from sleep. On sign-out, a reminder explains that the API key stays active on the Mistral console. Without a system keyring (Linux), the key is never written in clear text anymore: it stays in memory.",
    },
  },
  {
    h: {
      fr: "v1.3.1 — badge numérique natif de la barre des tâches en build MSIX (Windows 11)",
      en: "v1.3.1 — native numeric taskbar badge in MSIX builds (Windows 11)",
    },
    p: {
      fr: "En build packagé (MSIX), le % du quota est posé comme <b>badge numérique natif</b> sur le bouton de la barre des tâches (pastille rendue par Windows, comme Teams) via un petit addon natif C++/WinRT qui appelle <code>BadgeUpdateManager</code> <b>dans le process de l'app</b> — Windows n'accorde ce badge qu'aux apps packagées. Auparavant, <code>app.setBadgeCount</code> n'était sur Windows qu'un overlay 16x16, ignoré par le shell Windows 11 (petites icônes forcées) : aucun badge n'apparaissait. Hors MSIX (NSIS/dev) et sur macOS/Linux, le comportement est inchangé (overlay / dock). Le fond des tuiles appx repasse en <b>transparent</b>, et des variantes <code>Square44x44Logo.targetsize-*_altform-unplated.png</code> sont embarquées (indexées dans <code>resources.pri</code>) : sans elles, Windows 11 plaque l'icône de la barre des tâches sur la couleur d'accent du système (carré bleu) — avec, l'icône est rendue telle quelle, transparente et ronde. Enfin, une barre de progression peut s'afficher <b>sous</b> l'icône de la barre des tâches (Windows, MSIX ou non) : au choix « avancement du mois en cours » ou « projection de la conso à la fin du mois » (cappée à 100 %, et passée en rouge si la projection dépasse 100 %), réglable dans les paramètres.",
      en: "In packaged (MSIX) builds, the quota % is set as a <b>native numeric badge</b> on the taskbar button (shell-rendered badge, like Teams) via a small C++/WinRT native addon that calls <code>BadgeUpdateManager</code> <b>in the app's own process</b> — Windows only grants this badge to packaged apps. Previously, <code>app.setBadgeCount</code> on Windows was just a 16x16 overlay, ignored by the Windows 11 shell (forced small icons), so no badge showed. Outside MSIX (NSIS/dev) and on macOS/Linux, behavior is unchanged (overlay / dock). The appx tile background is back to <b>transparent</b>, and <code>Square44x44Logo.targetsize-*_altform-unplated.png</code> variants are shipped (indexed in <code>resources.pri</code>): without them, Windows 11 plates the taskbar icon on the system accent color (blue square) — with them, the icon renders as-is, transparent and round. Finally, a progress bar can show <b>under</b> the taskbar icon (Windows, MSIX or not): choose “current month progress” or “projected quota consumption at end of month” (capped at 100%, and shown red when the projection exceeds 100%), configurable in the settings.",
    },
  },
  {
    h: {
      fr: "v1.3.0 — connexion par browser sign-in (clé API), comme monstral",
      en: "v1.3.0 — browser sign-in (API key), aligned with monstral",
    },
    p: {
      fr: "Le bouton « Se connecter » utilise désormais le <b>browser sign-in</b> (flow officiel de la CLI Vibe, identique à monstral) : votre navigateur s'ouvre sur console.mistral.ai, vous validez, et Systral reçoit une <b>clé API</b> stockée <b>chiffrée sur la machine</b> (safeStorage) — aucun cookie, aucun serveur intermédiaire, plus de redirect local (port 8766 libéré). La consommation se lit en Bearer sur l'API Mistral (`api.mistral.ai/v1/billing/budget`) <b>sans header d'organisation</b> : plan Vibe « X € sur Y € », palier et réinitialisation affichés en temps réel.",
      en: "The \"Sign in\" button now uses <b>browser sign-in</b> (the official Vibe CLI flow, identical to monstral): your browser opens console.mistral.ai, you approve, and Systral receives an <b>API key</b> stored <b>encrypted on the machine</b> (safeStorage) — no cookies, no intermediary server, and the local redirect is gone (port 8766 freed). Usage is read as a Bearer API key on the Mistral API (`api.mistral.ai/v1/billing/budget`) <b>without an organization header</b>: Vibe plan \"X € of Y €\", tier and reset shown in real time.",
    },
  },
  {
    h: {
      fr: "v1.2.0 — connexion par code flow OAuth2 + PKCE, conso via l'API Mistral",
      en: "v1.2.0 — OAuth2 code flow + PKCE sign-in, usage via the Mistral API",
    },
    p: {
      fr: "Le bouton « Se connecter » n'ouvre plus de fenêtre intégrée : votre navigateur s'ouvre sur la page d'autorisation Mistral (code flow OAuth2 + PKCE, redirect local 127.0.0.1:8766, comme la CLI Vibe) et Systral stocke les jetons <b>chiffrés sur la machine</b> (safeStorage) — aucun cookie, rien à copier-coller. La consommation se lit en Bearer sur l'API Mistral (`api.mistral.ai/v1/billing/budget`) avec l'ID token + l'organisation du compte : plan Vibe « X € sur Y € », palier (ex. Individuel) et réinitialisation affichés en temps réel. La partie crédits PAYG est retirée (non exposée par l'API publique).",
      en: "The \"Sign in\" button no longer opens an embedded window: your browser opens the Mistral authorization page (OAuth2 code flow + PKCE, local redirect 127.0.0.1:8766, like the Vibe CLI) and Systral stores the tokens <b>encrypted on the machine</b> (safeStorage) — no cookies, nothing to copy-paste. Usage is read as a Bearer on the Mistral API (`api.mistral.ai/v1/billing/budget`) with the ID token + the account's organization: Vibe plan \"X € of Y €\", tier (e.g. Individual) and reset in real time. The PAYG credits part is removed (not exposed by the public API).",
    },
  },
  {
    h: {
      fr: "v1.1.0 — première version sans cookie",
      en: "v1.1.0 — first cookie-less version",
    },
    p: {
      fr: "Connexion par device flow OAuth2 (remplacé en v1.2.0 : le token émis avait une audience « Sign in » refusée par l'API Mistral).",
      en: "Sign-in via the OAuth2 device flow (replaced in v1.2.0: the issued token had a \"Sign in\" audience rejected by the Mistral API).",
    },
  },
  {
    h: {
      fr: "v1.0.0 — première version publique",
      en: "v1.0.0 — first public release",
    },
    p: {
      fr: "App fenêtre Windows/macOS/Linux (Electron) : <b>badge % natif</b> sur la barre des tâches (Windows) / le dock (macOS), fenêtre qui s'ajuste à la hauteur de la vue affichée, <b>conso réelle du compte Mistral</b> via le bouton « Se connecter » (fenêtre intégrée sur console.mistral.ai, session dans le cookie jar chiffré — aucune clé API, aucun serveur intermédiaire), projection de fin de période, notifications de seuil et de réinitialisation, menu clic droit sur l'icône de la barre des tâches. Chat sur chat.mistral.ai en un clic.",
      en: "Cross-platform window app (Windows/macOS/Linux, Electron): <b>native % badge</b> on the taskbar (Windows) / dock (macOS), window that fits the height of the current view, <b>real Mistral account usage</b> via the \"Sign in\" button (embedded window on console.mistral.ai, session in the encrypted cookie jar — no API key, no intermediary server), end-of-period projection, threshold and reset notifications, right-click menu on the taskbar icon. Chat on chat.mistral.ai in one click.",
    },
  },
];
if (typeof module !== "undefined" && module.exports) module.exports = SystralChangelogData;
if (typeof globalThis !== "undefined") globalThis.SystralChangelog = SystralChangelogData;
