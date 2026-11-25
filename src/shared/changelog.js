// Systral - données du changelog, affichées dans la vue « Changelog » du
// panneau (src/shared/changelog.js -> globalThis.SystralChangelog).
// Entrées au format { h: "vX.Y.Z — titre", p: "paragraphe (HTML accepté)" }.
// Depuis la v1.0.0, l'historique est condensé : une entrée par version majeure
// (plus les changements notables de connexion/sécurité).
const SystralChangelogData = [
  {
    h: "v1.2.0 — connexion par code flow OAuth2 + PKCE, conso via l'API Mistral",
    p: "Le bouton « Se connecter » n'ouvre plus de fenêtre intégrée : votre navigateur s'ouvre sur la page d'autorisation Mistral (code flow OAuth2 + PKCE, redirect local 127.0.0.1:8766, comme la CLI Vibe) et Systral stocke les jetons <b>chiffrés sur la machine</b> (safeStorage) — aucun cookie, rien à copier-coller. La consommation se lit en Bearer sur l'API Mistral (`api.mistral.ai/v1/billing/budget`) avec l'ID token + l'organisation du compte : plan Vibe « X € sur Y € », palier (ex. Individuel) et réinitialisation affichés en temps réel. Les crédits PAYG ne sont pas exposés par l'API publique : la tuile affiche « — ».",
  },
  {
    h: "v1.1.0 — première version sans cookie",
    p: "Connexion par device flow OAuth2 (remplacé en v1.2.0 : le token émis avait une audience « Sign in » refusée par l'API Mistral).",
  },
  {
    h: "v1.0.0 — première version publique",
    p: "App fenêtre Windows/macOS/Linux (Electron) : <b>badge % natif</b> sur la barre des tâches (Windows) / le dock (macOS), fenêtre qui s'ajuste à la hauteur de la vue affichée, <b>conso réelle du compte Mistral</b> via le bouton « Se connecter » (fenêtre intégrée sur console.mistral.ai, session dans le cookie jar chiffré — aucune clé API, aucun serveur intermédiaire), projection de fin de période, notifications de seuil et de réinitialisation, menu clic droit sur l'icône de la barre des tâches. Chat sur chat.mistral.ai en un clic.",
  },
];
if (typeof module !== "undefined" && module.exports) module.exports = SystralChangelogData;
if (typeof globalThis !== "undefined") globalThis.SystralChangelog = SystralChangelogData;
