// Smoke test du client API Mistral avec fetch mocké : streaming SSE dont les
// chunks sont découpés arbitrairement (reconstitution des deltas + usage),
// erreur HTTP (401 avec message du body), erreur réseau, liste des modèles,
// sonde de plan via la clé API.
// Usage : node tests/mistral-smoke.mjs
import { streamChat, fetchModels, fetchPlanWithApiKey, FALLBACK_MODELS, DEFAULT_MODEL } from "../src/main/mistral.js";

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

function ssePayload(events) {
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("") + "data: [DONE]\n\n";
}

function sseChunks(payload, cutSizes) {
  const chunks = [];
  let i = 0;
  let n = 0;
  while (i < payload.length) {
    const size = cutSizes[n % cutSizes.length];
    chunks.push(payload.slice(i, i + size));
    i += size;
    n++;
  }
  return chunks.map((s) => new TextEncoder().encode(s));
}

const usageTurn = { prompt_tokens: 7, completion_tokens: 5, total_tokens: 12 };

function mockStreamFetch(cutSizes = [3, 17, 5, 40, 1]) {
  const chunks = sseChunks(
    ssePayload([
      { choices: [{ delta: { content: "Bon" } }] },
      { choices: [{ delta: { content: "jour **mon" } }] },
      { choices: [{ delta: { content: "de** 42" } }] },
      { choices: [{ delta: {} }], usage: usageTurn },
    ]),
    cutSizes
  );
  let i = 0;
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: true,
      status: 200,
      body: {
        getReader: () => ({
          read: async () =>
            i < chunks.length ? { value: chunks[i++], done: false } : { value: undefined, done: true },
        }),
      },
    };
  };
  return { fetchImpl, calls };
}

// --- streaming OK ---
{
  const { fetchImpl, calls } = mockStreamFetch();
  const deltas = [];
  let doneUsage = null;
  let err = null;
  const usage = await streamChat(
    { fetchImpl, apiKey: "test-key", model: "mistral-small-latest", messages: [{ role: "user", content: "salut" }] },
    { onDelta: (c) => deltas.push(c), onDone: (u) => (doneUsage = u), onError: (m) => (err = m) }
  );
  const req = calls[0];
  check("url chat/completions", req.url === "https://api.mistral.ai/v1/chat/completions");
  check("header Authorization", req.opts.headers.Authorization === "Bearer test-key");
  check("body stream:true + messages", JSON.parse(req.opts.body).stream === true && JSON.parse(req.opts.body).messages.length === 1);
  check("deltas reconstitués", deltas.join("") === "Bonjour **monde** 42", JSON.stringify(deltas.join("")));
  check("usage final", usage?.total_tokens === 12 && doneUsage === usage);
  check("pas d'erreur", err === null);
}

// --- streaming avec découpage extrême (1 octet) ---
{
  const { fetchImpl } = mockStreamFetch([1]);
  const deltas = [];
  await streamChat(
    { fetchImpl, apiKey: "k", model: "m", messages: [] },
    { onDelta: (c) => deltas.push(c), onDone: () => {}, onError: () => {} }
  );
  check("découpage 1 octet", deltas.join("") === "Bonjour **monde** 42");
}

// --- erreur HTTP 401 avec message JSON ---
{
  const fetchImpl = async () => ({
    ok: false,
    status: 401,
    statusText: "Unauthorized",
    json: async () => ({ message: "Invalid API key" }),
  });
  let err = null;
  const usage = await streamChat(
    { fetchImpl, apiKey: "bad", model: "m", messages: [] },
    { onDelta: () => {}, onDone: () => {}, onError: (m) => (err = m) }
  );
  check("erreur 401 relayée", err === "Mistral API : Invalid API key" && usage === null, String(err));
}

// --- erreur réseau ---
{
  const fetchImpl = async () => {
    throw new Error("ECONNREFUSED");
  };
  let err = null;
  await streamChat(
    { fetchImpl, apiKey: "k", model: "m", messages: [] },
    { onDelta: () => {}, onDone: () => {}, onError: (m) => (err = m) }
  );
  check("erreur réseau relayée", err.includes("ECONNREFUSED"), String(err));
}

// --- modèles ---
{
  const fetchImpl = async (url, opts) => {
    check("url /v1/models + auth", url === "https://api.mistral.ai/v1/models" && opts.headers.Authorization === "Bearer k");
    return {
      ok: true,
      json: async () => ({ object: "list", data: [{ id: "mistral-large-latest" }, { id: "mistral-small-latest" }, { id: "codestral-latest" }] }),
    };
  };
  const r = await fetchModels({ fetchImpl, apiKey: "k" });
  check("models triés", r.ok && JSON.stringify(r.models) === JSON.stringify(["codestral-latest", "mistral-large-latest", "mistral-small-latest"]), JSON.stringify(r.models));
}
{
  const r = await fetchModels({ fetchImpl: async () => ({ ok: false, status: 401 }), apiKey: "bad" });
  check("models en erreur -> ok:false", r.ok === false && r.error === "HTTP 401");
}

// --- plan via clé API ---
{
  const fetchImpl = async (url) => {
    check("url billing/subscription", url === "https://api.mistral.ai/v1/billing/subscription");
    return { ok: true, json: async () => ({ subscription: { plan: "pro", seats: 1 } }) };
  };
  const r = await fetchPlanWithApiKey({ fetchImpl, apiKey: "k" });
  check("plan détecté (pro)", r.ok && r.plan === "pro", JSON.stringify(r));
}

check("constantes modèles", FALLBACK_MODELS[0] === DEFAULT_MODEL && FALLBACK_MODELS.length === 3);

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
