// Smoke test des données du changelog (src/shared/changelog.js) : chaque
// entrée a un titre et un paragraphe FR + EN non vides, et la première
// entrée matche la version du package.json (convention aussi utilisée côté
// netstral avec tools/check-changelog.py).
// Usage : node tests/changelog-smoke.mjs
import data from "../src/shared/changelog.js";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

const here = dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));

check("entrées présentes", Array.isArray(data) && data.length > 0, `${data.length} entrées`);

let allBilingual = true;
for (const [i, e] of data.entries()) {
  const ok =
    e.h && typeof e.h.fr === "string" && e.h.fr && typeof e.h.en === "string" && e.h.en &&
    e.p && typeof e.p.fr === "string" && e.p.fr && typeof e.p.en === "string" && e.p.en;
  if (!ok) {
    allBilingual = false;
    console.log(`  entrée ${i} incomplète:`, JSON.stringify(e).slice(0, 120));
  }
}
check("toutes les entrées ont h/p en fr ET en", allBilingual);

check(
  `la première entrée matche la version du package.json (v${pkg.version})`,
  typeof data[0]?.h?.fr === "string" && data[0].h.fr.startsWith(`v${pkg.version} `),
  data[0]?.h?.fr
);
check("même check côté EN", typeof data[0]?.h?.en === "string" && data[0].h.en.startsWith(`v${pkg.version} `), data[0]?.h?.en);

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
