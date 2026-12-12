// Systral - badge NUMÉRIQUE natif de la barre des tâches Windows (pastille
// rendue par le shell, comme Teams/tbCPU) via l'API WinRT BadgeUpdateManager.
//
// Appelé IN-PROCESS par l'addon natif C++/WinRT `winbadge-native` (native/winbadge) :
// c'est le seul moyen fiable, car Windows n'accorde ce badge qu'à un process qui a
// une identité de package (build MSIX) — un process enfant (powershell, helper
// exe) n'hérite PAS de l'identité (0x80070490, testé). Electron n'expose pas
// cette API : app.setBadgeCount n'y est qu'un overlay 16x16 (ITaskbarList3,
// ignoré par le shell Win11 en petites icônes).
//
// Pur : addon injectable, testable en Node.

let nativeAddon = null;
let nativeLoadError = null;

function loadNative() {
  if (nativeAddon || nativeLoadError) return nativeAddon;
  try {
    nativeAddon = require("winbadge-native");
  } catch (e) {
    nativeLoadError = e;
  }
  return nativeAddon;
}

// Le badge numérique WinRT accepte 1..99 (au-delà, Windows affiche 99+).
// pct null ou <= 0 -> on efface le badge.
function clampBadge(pct) {
  if (pct == null) return null;
  const n = Math.round(Number(pct));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(99, n);
}

function isWinRtBadgeSupported({ platform, packaged }) {
  return platform === "win32" && packaged === true;
}

// Pose (ou efface) le badge WinRT in-process. Nécessite win32 + packagé (MSIX).
// Renvoie { ok, skipped?, pct?, error? }.
function setBadge({ pct, platform = process.platform, packaged = false, addon } = {}) {
  if (!isWinRtBadgeSupported({ platform, packaged })) return { ok: true, skipped: true };
  const a = addon || loadNative();
  if (!a || typeof a.setBadge !== "function") {
    return { ok: false, error: "addon natif winbadge indisponible: " + (nativeLoadError ? nativeLoadError.message : "non chargé") };
  }
  const v = clampBadge(pct);
  // l'addon prend un entier : 0 => Clear
  const r = a.setBadge(v == null ? 0 : v);
  if (!r || typeof r !== "object") return { ok: false, error: "addon a renvoyé une valeur invalide" };
  return { ok: r.ok === true, pct: r.pct ?? null, error: r.error };
}

module.exports = {
  clampBadge,
  isWinRtBadgeSupported,
  setBadge,
  _loadNative: loadNative,
};
