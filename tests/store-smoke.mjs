// Smoke test du store JSON : get (string / array / null), set + onChanged
// (changes oldValue/newValue), persistance entre deux instances, fichier
// relu propre, droits 600 sur POSIX.
// Usage : node tests/store-smoke.mjs
import { createStore } from "../src/main/store.js";
import { mkdtempSync, rmSync, readFileSync, statSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

const dir = mkdtempSync(join(tmpdir(), "systral-store-"));
const file = join(dir, "store.json");

const store = createStore(file);

check("get string sur store vide", (await store.get("someKey")).someKey === undefined);
{
  const r = await store.get(["a", "b"]);
  check("get array (clés présentes, valeurs undefined)", "a" in r && "b" in r && r.a === undefined && r.b === undefined);
}

const events = [];
store.onChanged((changes, area) => events.push({ changes, area }));

await store.set({ someKey: "k1", settings: { lang: "fr" } });
await store.set({ someKey: "k2" });

check("get string après set", (await store.get("someKey")).someKey === "k2");
check("get array après set", (await store.get(["someKey", "settings"])).settings.lang === "fr");
check("get null -> tout", (await store.get(null)).someKey === "k2");
check(
  "onChanged notifié 2x avec oldValue/newValue",
  events.length === 2 &&
    events[1].changes.someKey.oldValue === "k1" &&
    events[1].changes.someKey.newValue === "k2" &&
    events[1].area === "local",
  JSON.stringify(events)
);

// persistance : nouvelle instance sur le même fichier
const store2 = createStore(file);
check("persistance entre instances", (await store2.get("someKey")).someKey === "k2");

// contenu JSON lisible et sans tmp qui traîne
const raw = JSON.parse(readFileSync(file, "utf8"));
check("fichier JSON valide", raw.someKey === "k2" && raw.settings.lang === "fr");
check("pas de .tmp restant", !existsSync(`${file}.tmp`));
if (process.platform !== "win32") {
  const mode = statSync(file).mode & 0o777;
  check("droits 600 (POSIX)", mode === 0o600, mode.toString(8));
}

// store sur fichier inexistant puis corrompu -> démarre à vide sans crash
await store.set({ ok: true });
writeFileSync(file, "{pas du json");
const store3 = createStore(file);
check("fichier corrompu -> store vide", (await store3.get(null)).ok === undefined);

rmSync(dir, { recursive: true, force: true });

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
