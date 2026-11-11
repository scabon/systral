// Lance tous les tests smoke du dossier tests/ (node tests/run-all.mjs).
import { readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const files = readdirSync(here)
  .filter((f) => f.endsWith("-smoke.mjs") || f === "dom-refs-check.cjs")
  .sort();

let failed = 0;
for (const f of files) {
  console.log(`\n=== ${f} ===`);
  const r = spawnSync(process.execPath, [join(here, f)], { stdio: "inherit" });
  if (r.status !== 0) failed++;
}

console.log(`\n${files.length - failed}/${files.length} tests OK`);
process.exit(failed ? 1 : 0);
