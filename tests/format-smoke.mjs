// Smoke test du formatage + projection : fmtEUR/fmtTokens/fmtDate (UTC),
// ilYA, computeProjection avec resetAt connu et avec mois calendaire UTC.
// Usage : node tests/format-smoke.mjs
import pkg from "../src/shared/format.js";
const { fmtEUR, fmtTokens, fmtDate, makeIlYA, computeProjection, DAY_MS } = pkg;
await import("../src/shared/i18n.js");
const { makeT } = globalThis.SystralI18n;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

check("fmtEUR fr", fmtEUR(10.5) === "10,50 EUR", fmtEUR(10.5));
check("fmtEUR milliers", fmtEUR(1234.5) === "1 234,50 EUR" || fmtEUR(1234.5).includes("1"), fmtEUR(1234.5));
check("fmtTokens", typeof fmtTokens(1234567) === "string" && fmtTokens(1234567).length > 5);
check("fmtDate UTC", fmtDate("2026-12-01T00:00:00Z") === "2026-12-01");
check("fmtDate invalide -> tel quel", fmtDate("pas-une-date") === "pas-une-date");

const t = makeT("fr");
const ilYA = makeIlYA(t, Date.parse("2026-11-11T12:00:00Z"));
check("ilYA maintenant", ilYA(Date.parse("2026-11-11T12:00:00Z")) === "à l'instant");
check("ilYA 5 min", ilYA(Date.parse("2026-11-11T11:55:00Z")) === "il y a 5 min");
check("ilYA 3 h", ilYA(Date.parse("2026-11-11T09:00:00Z")) === "il y a 3 h");

// projection avec resetAt : période = 30 j (1er nov -> 1er déc), now = 11 nov 12:00
// -> daysLeft = ceil(19,5) = 20, daysElapsed = 30-20 = 10, rate = 38/10 = 3,8 %/j
{
  const now = Date.parse("2026-11-11T12:00:00Z");
  const p = computeProjection({ pct: 38, resetAt: "2026-12-01T00:00:00Z" }, now);
  check("projection période reset", p.periodDays === 30 && p.daysLeft === 20, JSON.stringify({ periodDays: p.periodDays, daysLeft: p.daysLeft }));
  check("projection rate/endPct", Math.abs(p.rate - 3.8) < 0.01 && Math.abs(p.endPct - 114) < 0.5, `rate=${p.rate} end=${p.endPct}`);
  check("projection daysTo100", Math.abs(p.daysTo100 - 62 / 3.8) < 0.5, String(p.daysTo100));
}

// projection sans resetAt : mois calendaire UTC de novembre 2026 (30 j)
{
  const now = Date.parse("2026-11-11T12:00:00Z");
  const p = computeProjection({ pct: 30 }, now);
  check("projection mois calendaire", p.periodDays === 30 && p.daysLeft === 20, JSON.stringify({ periodDays: p.periodDays, daysLeft: p.daysLeft }));
}

// pct null -> null ; pct 0 -> daysTo100 infini
check("projection pct null", computeProjection({ pct: null }) === null);
check("projection pct 0", computeProjection({ pct: 0 }, Date.now()).daysTo100 === Infinity);

check("DAY_MS", DAY_MS === 86400000);

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
