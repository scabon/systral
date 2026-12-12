// Smoke test du badge WinRT Windows (src/main/winbadge.js) : clamp de la
// valeur (1..99, clear si <=0), gating win32+packagé, appel in-process à
// l'addon natif injecté (mock), gestion d'erreur de l'addon.
// Usage : node tests/winbadge-smoke.mjs
import winbadge from "../src/main/winbadge.js";

const { clampBadge, isWinRtBadgeSupported, setBadge } = winbadge;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

// --- clamp ---
check("clamp 42 -> 42", clampBadge(42) === 42);
check("clamp 42.6 -> 43", clampBadge(42.6) === 43);
check("clamp 150 -> 99", clampBadge(150) === 99);
check("clamp 0 -> null (clear)", clampBadge(0) === null);
check("clamp null -> null", clampBadge(null) === null);
check("clamp NaN -> null", clampBadge(NaN) === null);

// --- support ---
check("supporté win32 packagé", isWinRtBadgeSupported({ platform: "win32", packaged: true }) === true);
check("pas supporté win32 unpackagé (NSIS)", isWinRtBadgeSupported({ platform: "win32", packaged: false }) === false);
check("pas supporté darwin", isWinRtBadgeSupported({ platform: "darwin", packaged: true }) === false);

// --- setBadge avec addon mocké ---
{
  const calls = [];
  const addonOk = { setBadge: (n) => { calls.push(n); return { ok: true, pct: n }; } };

  const r = setBadge({ pct: 42, platform: "win32", packaged: true, addon: addonOk });
  check("setBadge ok via addon", r.ok === true && r.pct === 42 && calls[0] === 42);

  const rClear = setBadge({ pct: null, platform: "win32", packaged: true, addon: addonOk });
  check("setBadge null -> addon appelé avec 0 (Clear)", rClear.ok === true && calls[1] === 0);

  const r0 = setBadge({ pct: 0, platform: "win32", packaged: true, addon: addonOk });
  check("setBadge 0 -> 0 (Clear)", calls[2] === 0);

  const r99 = setBadge({ pct: 250, platform: "win32", packaged: true, addon: addonOk });
  check("setBadge 250 -> clamp 99", calls[3] === 99 && r99.pct === 99);

  const rSkip = setBadge({ pct: 42, platform: "win32", packaged: false, addon: addonOk });
  check("non packagé -> skipped, addon non appelé", rSkip.ok === true && rSkip.skipped === true && calls.length === 4);

  const addonErr = { setBadge: () => ({ ok: false, error: "0x80070490" }) };
  const rErr = setBadge({ pct: 42, platform: "win32", packaged: true, addon: addonErr });
  check("erreur addon (hors package) -> ok:false + error", rErr.ok === false && /80070490/.test(rErr.error));

  const addonBad = { setBadge: () => null };
  const rBad = setBadge({ pct: 42, platform: "win32", packaged: true, addon: addonBad });
  check("addon renvoie une valeur invalide -> ok:false", rBad.ok === false);

  const noAddon = { setBadge: undefined };
  const rNo = setBadge({ pct: 42, platform: "win32", packaged: true, addon: noAddon });
  check("addon sans setBadge -> ok:false", rNo.ok === false);
}

const pass = results.every(Boolean);
console.log(pass ? "WINBADGE SMOKE PASS" : "WINBADGE SMOKE FAIL");
process.exit(pass ? 0 : 1);
