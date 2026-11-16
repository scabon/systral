// Systral - données du changelog, affichées dans la vue « Changelog » du
// panneau (src/shared/changelog.js -> globalThis.SystralChangelog).
// Entrées au format { h: "vX.Y.Z — titre", p: "paragraphe (HTML accepté)" }.
// Depuis la v1.0.0, l'historique est condensé : une entrée par version majeure.
const SystralChangelogData = [
  {
    h: "v1.0.0 — première version publique",
    p: "App fenêtre Windows/macOS/Linux (Electron) : <b>badge % natif</b> sur la barre des tâches (Windows) / le dock (macOS), fenêtre qui s'ajuste à la hauteur de la vue affichée, <b>conso réelle du compte Mistral</b> via le bouton « Se connecter » (fenêtre intégrée sur console.mistral.ai, session dans le cookie jar chiffré — aucune clé API, aucun serveur intermédiaire), projection de fin de période, notifications de seuil et de réinitialisation, menu clic droit sur l'icône de la barre des tâches. Chat sur chat.mistral.ai en un clic.",
  },
];
if (typeof module !== "undefined" && module.exports) module.exports = SystralChangelogData;
if (typeof globalThis !== "undefined") globalThis.SystralChangelog = SystralChangelogData;
