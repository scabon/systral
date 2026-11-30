// Smoke test du browser sign-in (signin.js) : makePkce (S256), start (POST
// /vibe/sign-in, UA navigateur, parsing), poll (pending/completed/expired/
// denied/410/429), exchange (api_key), et completeSignIn de bout en bout
// (séquence mockée, 429 qui ralentit, timeout, denied).
// Usage : node tests/signin-smoke.mjs
import pkg from "../src/main/signin.js";

const {
  API_BASE,
  UA_BROWSER,
  SignInError,
  makePkce,
  start,
  poll,
  exchange,
  completeSignIn,
} = pkg;

import crypto from "node:crypto";

const results = [];

const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

const jsonResp = (j, { status = 200, headers = {} } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  redirected: false,
  url: "https://console.mistral.ai/api",
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
  json: async () => j,
  text: async () => JSON.stringify(j),
});

// --- makePkce : challenge = base64url(SHA256(verifier)) ---
{
  const { verifier, challenge } = makePkce();
  const expected = crypto.createHash("sha256").update(verifier, "ascii").digest("base64url");
  check("makePkce S256", challenge === expected && verifier.length >= 40);
  check("makePkce aléatoire", makePkce().verifier !== makePkce().verifier);
}

// --- start : POST + body PKCE + UA + parsing ---
{
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return jsonResp({
      process_id: "proc-1",
      sign_in_url: "https://console.mistral.ai/sign-in?process=proc-1",
      poll_url: "https://console.mistral.ai/api/vibe/sign-in/poll/proc-1",
      expires_at: "2026-12-01T00:00:00Z",
    });
  };
  const s = await start({ fetchImpl, codeChallenge: "cc-1" });
  check("start url + method POST", calls[0].url === `${API_BASE}/vibe/sign-in` && calls[0].opts.method === "POST");
  const body = JSON.parse(calls[0].opts.body);
  check(
    "start body PKCE S256",
    body.code_challenge === "cc-1" && body.code_challenge_method === "S256"
  );
  check("UA navigateur envoyé", calls[0].opts.headers["User-Agent"] === UA_BROWSER);
  check(
    "start parsé",
    s.processId === "proc-1" &&
      s.signInUrl.includes("sign-in") &&
      s.pollUrl.includes("/poll/") &&
      s.expiresAt === "2026-12-01T00:00:00Z"
  );

  // erreur HTTP -> SignInError ; process_id absent -> SignInError
  let e = null;
  try {
    await start({ fetchImpl: async () => jsonResp({}, { status: 500 }), codeChallenge: "x" });
  } catch (err) { e = err; }
  check("start HTTP 500 -> SignInError", e instanceof SignInError && e.status === 500);
  e = null;
  try {
    await start({ fetchImpl: async () => jsonResp({}), codeChallenge: "x" });
  } catch (err) { e = err; }
  check("start sans process_id -> SignInError", e instanceof SignInError && e.signInError === "start_no_process");
}

// --- poll : tous les statuts ---
{
  const pollUrl = "https://console.mistral.ai/api/vibe/sign-in/poll/proc-1";
  const p1 = await poll({ fetchImpl: async () => jsonResp({ status: "pending" }), pollUrl });
  check("poll pending", p1.status === "pending");
  const p2 = await poll({ fetchImpl: async () => jsonResp({ status: "completed", exchange_token: "et-1" }), pollUrl });
  check("poll completed + exchange_token", p2.status === "completed" && p2.exchangeToken === "et-1");
  const p3 = await poll({ fetchImpl: async () => jsonResp({ status: "expired" }), pollUrl });
  check("poll expired (200)", p3.status === "expired");
  const p4 = await poll({ fetchImpl: async () => jsonResp({}, { status: 410 }), pollUrl });
  check("poll 410 -> expired", p4.status === "expired");
  const p5 = await poll({ fetchImpl: async () => jsonResp({ status: "denied", message: "refusé par l'utilisateur" }), pollUrl });
  check("poll denied + message", p5.status === "denied" && p5.message.includes("refusé"));
  const p6 = await poll({
    fetchImpl: async () => jsonResp({}, { status: 429, headers: { "retry-after": "42" } }),
    pollUrl,
  });
  check("poll 429 -> rate_limited + Retry-After", p6.status === "rate_limited" && p6.retryAfterSec === 42);
  let e = null;
  try {
    await poll({ fetchImpl: async () => jsonResp({}, { status: 403 }), pollUrl });
  } catch (err) { e = err; }
  check("poll 403 -> SignInError", e instanceof SignInError && e.signInError === "poll_http" && e.status === 403);
}

// --- exchange : body + api_key ---
{
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return jsonResp({ api_key: "sk-test-123" });
  };
  const key = await exchange({ fetchImpl, processId: "proc-1", exchangeToken: "et-1", codeVerifier: "ver-1" });
  check("exchange url", calls[0].url === `${API_BASE}/vibe/sign-in/proc-1/exchange`);
  const body = JSON.parse(calls[0].opts.body);
  check("exchange body", body.exchange_token === "et-1" && body.code_verifier === "ver-1");
  check("exchange -> api_key", key === "sk-test-123");
  let e = null;
  try {
    await exchange({
      fetchImpl: async () => jsonResp({}, { status: 400 }),
      processId: "p",
      exchangeToken: "x",
      codeVerifier: "y",
    });
  } catch (err) { e = err; }
  check("exchange HTTP 400 -> SignInError", e instanceof SignInError && e.signInError === "exchange_http");
}

// --- completeSignIn : séquence pending, pending, completed -> échange ---
{
  const polls = ["pending", "pending", "completed"];
  let exchangeDone = false;
  const fetchImpl = async (url, opts) => {
    const u = String(url);
    if (u.includes("/poll/")) {
      const s = polls.length > 1 ? polls.shift() : polls[0];
      return jsonResp(s === "completed" ? { status: "completed", exchange_token: "et-x" } : { status: s });
    }
    if (u.endsWith("/exchange")) {
      exchangeDone = true;
      return jsonResp({ api_key: "sk-final" });
    }
    throw new Error("unexpected " + u);
  };
  const sleeps = [];
  const r = await completeSignIn({
    fetchImpl,
    start: { processId: "p", pollUrl: "https://x/poll/p" },
    codeVerifier: "v",
    sleep: async (ms) => { sleeps.push(ms); },
    now: (() => { let t = 1000; return () => (t += 1000); })(), // avance le temps à chaque appel
  });
  check(
    "completeSignIn pending x2 puis completed -> clé échangée",
    r.ok === true && r.apiKey === "sk-final" && exchangeDone && sleeps.length === 3
  );
}

// --- completeSignIn : 429 ralentit l'intervalle (min 10 s) ---
{
  const statuses = ["rate_limited", "completed"];
  const fetchImpl = async (url) => {
    const u = String(url);
    if (u.includes("/poll/")) {
      const s = statuses.shift();
      return s === "rate_limited"
        ? jsonResp({}, { status: 429, headers: { "retry-after": "3" } }) // 3 s -> clamp 10 s
        : jsonResp({ status: "completed", exchange_token: "et" });
    }
    return jsonResp({ api_key: "sk-ok" });
  };
  const sleeps = [];
  let t = 0;
  const r = await completeSignIn({
    fetchImpl,
    start: { processId: "p", pollUrl: "https://x/poll/p" },
    codeVerifier: "v",
    sleep: async (ms) => { sleeps.push(ms); },
    now: () => (t += 60000),
    pollIntervalMs: 5000,
  });
  check(
    "429 -> intervalle relevé à 10 s min, puis completed ok",
    r.ok && r.apiKey === "sk-ok" && sleeps[0] === 5000 && sleeps[1] === 10000,
    JSON.stringify(sleeps)
  );
}

// --- completeSignIn : denied / expired / timeout ---
{
  const mk = (status) => async () =>
    status === "410" ? jsonResp({}, { status: 410 }) : jsonResp({ status });
  const rDenied = await completeSignIn({
    fetchImpl: mk("denied"),
    start: { processId: "p", pollUrl: "https://x/poll/p" },
    codeVerifier: "v",
    sleep: async () => {},
    now: (() => { let t = 0; return () => (t += 1000); })(),
  });
  check("denied -> {ok:false, reason:denied}", !rDenied.ok && rDenied.reason === "denied");
  const rExpired = await completeSignIn({
    fetchImpl: mk("410"),
    start: { processId: "p", pollUrl: "https://x/poll/p" },
    codeVerifier: "v",
    sleep: async () => {},
    now: (() => { let t = 0; return () => (t += 1000); })(),
  });
  check("410 -> {ok:false, reason:expired}", !rExpired.ok && rExpired.reason === "expired");
  // timeout : now avance de 1 h à chaque appel, deadline 10 min -> 1 itération puis stop
  const rTimeout = await completeSignIn({
    fetchImpl: async () => jsonResp({ status: "pending" }),
    start: { processId: "p", pollUrl: "https://x/poll/p" },
    codeVerifier: "v",
    sleep: async () => {},
    now: (() => { let t = 0; return () => (t += 3600_000); })(),
    timeoutMs: 10 * 60 * 1000,
  });
  check("deadline dépassée -> {ok:false, reason:timeout}", !rTimeout.ok && rTimeout.reason === "timeout");
  // erreur réseau transitoire sur le poll -> on continue (pas de throw)
  let n = 0;
  const rNet = await completeSignIn({
    fetchImpl: async (url) => {
      if (String(url).includes("/poll/")) {
        n++;
        if (n === 1) throw new SignInError("network", null, "ECONNRESET");
        return jsonResp({ status: "completed", exchange_token: "et" });
      }
      return jsonResp({ api_key: "sk-after-net" });
    },
    start: { processId: "p", pollUrl: "https://x/poll/p" },
    codeVerifier: "v",
    sleep: async () => {},
    now: (() => { let t = 0; return () => (t += 1000); })(),
  });
  check("poll réseau en erreur -> on retente puis ok", rNet.ok && rNet.apiKey === "sk-after-net" && n === 2);
}

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
