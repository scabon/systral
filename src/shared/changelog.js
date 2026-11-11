// Systral - données du changelog, affichées dans la vue « Changelog » du
// panneau (src/shared/changelog.js -> globalThis.SystralChangelog).
// Entrées au format { h: "vX.Y.Z — titre", p: "paragraphe (HTML accepté)" }.
const SystralChangelogData = [
  {
    h: "v0.1.0 — première version",
    p: "App systray Windows/macOS/Linux (Electron) : chat streaming avec les modèles Mistral (BYOK), icône de systray badgée avec le % de consommation, panneau conso/réglages, notifications de seuil et de reset, comptage local de tokens en repli. Port de l'extension Netstral.",
  },
];
if (typeof module !== "undefined" && module.exports) module.exports = SystralChangelogData;
if (typeof globalThis !== "undefined") globalThis.SystralChangelog = SystralChangelogData;
