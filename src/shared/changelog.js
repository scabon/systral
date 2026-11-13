// Systral - données du changelog, affichées dans la vue « Changelog » du
// panneau (src/shared/changelog.js -> globalThis.SystralChangelog).
// Entrées au format { h: "vX.Y.Z — titre", p: "paragraphe (HTML accepté)" }.
const SystralChangelogData = [
  {
    h: "v0.2.1 — menu clic droit sur l'icône de la barre des tâches, icône 256 px",
    p: "Clic droit sur l'icône de la barre des tâches (jump list Windows) ou du dock (macOS) : Ouvrir le chat, <b>Actualiser</b>, Fenêtre, Réglages, Aide, Changelog, À propos (mêmes entrées que le menu ⋮ de la fenêtre, « Actualiser » en plus, sans Quitter). En dev, les entrées de la jump list passent le chemin absolu de l'app (`app.getAppPath()`) — un « . » relatif ouvrait la fenêtre par défaut d'Electron — et leur icône est un vrai <code>.ico</code> (généré par <code>npm run icons</code>). L'icône de l'app passe en 256 px pour le build Windows. AppUserModelID fixé (`com.cabon14.systral`) pour un groupement propre. Refresh auto toutes les 30 min.",
  },
  {
    h: "v0.2.0 — app fenêtre native : le systray est viré",
    p: "Systral démarre maintenant directement avec sa fenêtre (conso, compte, réglages) et pousse le % vers le <b>badge natif de la barre des tâches</b> (Windows, comme les notifications Teams/Outlook — lisible jusqu'à 99) ou du <b>dock</b> (macOS, texte « 42 % »). L'icône du systray et son rendu canvas disparaissent ; la croix de la fenêtre la réduit dans la taskbar (le badge y reste), « Quitter » est dans le menu de la fenêtre. L'option « Afficher le % sur la barre des tâches » permet de couper ce badge natif.",
  },
  {
    h: "v0.1.2 — nouvelle icône, badge tray plus lisible, badge barre des tâches",
    p: "Nouvelle icône (planète + fusée, pixel art) générée depuis <code>assets/icon-source.png</code>. Badge du systray : le « % » est retiré de l'icône (trop petit à 16-24 px) — le nombre seul est affiché, en disque plein coloré sur les petites tailles. Nouvelle option « Badge % sur la barre des tâches » : une petite fenêtre réduite à son bouton dans la taskbar, avec le % en badge natif Windows (comme les notifications Teams/Outlook) — lisible jusqu'à 99, « 99+ » au-delà ; clic sur le bouton pour voir le % en grand.",
  },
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
