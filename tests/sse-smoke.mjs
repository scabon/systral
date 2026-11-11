// Smoke test du parseur SSE : chunks découpés arbitrairement (y compris au
// milieu d'une ligne "data:"), lignes vides, commentaires, [DONE], fin de
// flux sans \n final (end()).
// Usage : node tests/sse-smoke.mjs
import pkg from "../src/shared/sse.js";
const { createSseParser } = pkg;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

function parse(payload, cutSizes) {
  const events = [];
  const parser = createSseParser((d) => events.push(d));
  let i = 0;
  let n = 0;
  while (i < payload.length) {
    const size = cutSizes[n % cutSizes.length];
    parser.push(payload.slice(i, i + size));
    i += size;
    n++;
  }
  parser.end();
  return events;
}

const payload =
  ': comment SSE\n\n' +
  'data: {"choices":[{"delta":{"content":"Bon"}}]}\n\n' +
  'data: {"choices":[{"delta":{"content":"jour"}}]}\n\n' +
  'data: [DONE]\n\n';

for (const cuts of [[1], [3, 17, 5, 40, 1], [7]]) {
  const ev = parse(payload, cuts);
  check(
    `découpage ${JSON.stringify(cuts)}`,
    ev.length === 3 &&
      ev[0] === '{"choices":[{"delta":{"content":"Bon"}}]}' &&
      ev[1] === '{"choices":[{"delta":{"content":"jour"}}]}' &&
      ev[2] === "[DONE]",
    JSON.stringify(ev)
  );
}

// CRLF + dernière ligne sans \n final
const ev2 = parse("data: a\r\ndata: b", [2]);
check("CRLF + fin sans newline", ev2.length === 2 && ev2[0] === "a" && ev2[1] === "b", JSON.stringify(ev2));

// flux vide
check("flux vide", parse("", [1]).length === 0);

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
