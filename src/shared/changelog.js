// Systral - données du changelog, affichées dans la vue « Changelog » du
// panneau (src/shared/changelog.js -> globalThis.SystralChangelog).
// Entrées au format { h: "vX.Y.Z — titre", p: "paragraphe (HTML accepté)" }.
const SystralChangelogData = [
  {
    h: "v0.1.1 — alignement sur Netstral : plus de chat interne ni de clé API",
    p: "Comme l'extension Netstral (nettoyée le 2026-11-11), Systral ne fait plus de chat interne : « Ouvrir le chat » renvoie vers chat.mistral.ai et aucune clé API n'est demandée. La conso réelle du compte se lit via le bouton « Se connecter » (fenêtre intégrée sur console.mistral.ai, session dans le cookie jar chiffré de l'app). Bandeau « connectez-vous » quand aucune source compte n'est lue.",
  },
  {
    h: "v0.1.0 — première version",
    p: "App systray Windows/macOS/Linux (Electron) : icône de systray badgée avec le % de consommation, panneau conso/réglages, notifications de seuil et de reset. Port de l'extension Netstral.",
  },
];
if (typeof module !== "undefined" && module.exports) module.exports = SystralChangelogData;
if (typeof globalThis !== "undefined") globalThis.SystralChangelog = SystralChangelogData;
