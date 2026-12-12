// Systral - barre de progression SOUS l'icône de la barre des tâches Windows
// (ITaskbarList3::SetProgressValue, via win.setProgressBar d'Electron).
//
// Contrairement au badge WinRT (winbadge.js), cette API ne nécessite PAS
// l'identité de package : elle fonctionne en build MSIX comme en NSIS/dev.
// Windows uniquement ; no-op sur les autres plateformes.
//
// Pur : la fenêtre est injectable, testable en Node.

// prog = sortie de badgeCore.taskbarProgressFor() :
// { value: 0..1, mode: "normal"|"error" } ou { value: -1 } pour masquer.
function applyTaskbarProgress(win, prog, platform = process.platform) {
  if (platform !== "win32") return { ok: true, skipped: true };
  if (!win || win.isDestroyed()) return { ok: true, skipped: true };
  try {
    if (!prog || prog.value == null || prog.value < 0) {
      win.setProgressBar(-1); // masque la barre
      return { ok: true, hidden: true };
    }
    win.setProgressBar(prog.value, { mode: prog.mode === "error" ? "error" : "normal" });
    return { ok: true, value: prog.value, mode: prog.mode };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

module.exports = { applyTaskbarProgress };
