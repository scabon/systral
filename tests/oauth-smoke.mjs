// Smoke test du code flow OAuth2 + PKCE (oauth.js) : makePkce (S256),
// buildAuthorizationUrl (params complets), exchangeCode (form grant
// authorization_code + code_verifier), waitForCallback (vrai serveur HTTP sur
// port éphémère : state ok, state mismatch ignoré, error OAuth), refresh,
// stockage chiffré et ensureAccessToken.
// Usage : node tests/oauth-smoke.mjs
import pkg from "../src/main/oauth.js";

const {
  AUTHORIZATION_URL,
  TOKEN_URL,
  CLIENT_ID,
  AUDIENCE,
  SCOPE,
  REDIRECT_URI,
  OAuthError,
  randomToken,
  makePkce,
  buildAuthorizationUrl,
  exchangeCode,
  refreshTokens,
  waitForCallback,
  saveTokens,
  loadTokens,
  clearTokens,
  ensureAccessToken,
} = pkg;

import crypto from "node:crypto";
import { createStore } from "../src/main/store.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

const enc = (s) => Buffer.from(s, "utf8").toString("base64");
const dec = (s) => Buffer.from(s, "base64").toString("utf8");

// --- makePkce : challenge = base64url(SHA256(verifier)) ---
{
  const { verifier, challenge } = makePkce();
  const expected = crypto.createHash("sha256").update(verifier).digest("base64url");
  check("makePkce S256", challenge === expected && verifier.length >= 80);
  const a = makePkce();
  const b = makePkce();
  check("makePkce aléatoire", a.verifier !== b.verifier);
}

// --- buildAuthorizationUrl : tous les params ---
{
  const url = new URL(
    buildAuthorizationUrl({ state: "st1", nonce: "no1", codeChallenge: "cc1" })
  );
  check("authorization url", url.origin + url.pathname === AUTHORIZATION_URL);
  const p = url.searchParams;
  check(
    "params authorization",
    p.get("response_type") === "code" &&
      p.get("client_id") === CLIENT_ID &&
      p.get("redirect_uri") === REDIRECT_URI &&
      p.get("scope") === SCOPE &&
      p.get("audience") === AUDIENCE &&
      p.get("state") === "st1" &&
      p.get("nonce") === "no1" &&
      p.get("code_challenge") === "cc1" &&
      p.get("code_challenge_method") === "S256"
  );
}

// --- exchangeCode : form envoyée + tokens parsés ---
{
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    const j = { access_token: "at", refresh_token: "rt", expires_in: 3600, token_type: "Bearer" };
    return { ok: true, status: 200, json: j, text: async () => JSON.stringify(j) };
  };
  const tokens = await exchangeCode({ fetchImpl, code: "code-1", codeVerifier: "ver-1" });
  const sent = new URLSearchParams(calls[0].opts.body);
  check("token url", calls[0].url === TOKEN_URL);
  check(
    "form authorization_code + PKCE",
    sent.get("grant_type") === "authorization_code" &&
      sent.get("code") === "code-1" &&
      sent.get("code_verifier") === "ver-1" &&
      sent.get("redirect_uri") === REDIRECT_URI &&
      sent.get("client_id") === CLIENT_ID
  );
  check("tokens parsés", tokens.accessToken === "at" && tokens.refreshToken === "rt" && tokens.expiresIn === 3600);
  check(
    "UA navigateur envoyé",
    typeof calls[0].opts.headers["User-Agent"] === "string" && calls[0].opts.headers["User-Agent"].includes("Chrome")
  );
  // erreur OAuth -> OAuthError avec code
  let e = null;
  try {
    await exchangeCode({
      fetchImpl: async () => ({ ok: false, status: 400, json: { error: "invalid_grant" }, text: async () => '{"error":"invalid_grant"}' }),
      code: "x",
      codeVerifier: "y",
    });
  } catch (err) {
    e = err;
  }
  check("invalid_grant -> OAuthError", e instanceof OAuthError && e.oauthError === "invalid_grant" && e.status === 400);
}

// --- waitForCallback : vrai serveur HTTP, state ok / mismatch / error ---
{
  const port = 18766;
  const state = "state-xyz";
  const p = waitForCallback({ port, state, timeoutMs: 8000 });
  await new Promise((r) => setTimeout(r, 200)); // laisse le serveur écouter
  // state mismatch -> ignoré (400), la promesse continue
  const r1 = await fetch(`http://127.0.0.1:${port}/callback?code=bad&state=nope`);
  check("state mismatch -> 400, promesse en cours", r1.status === 400);
  // bon state -> 200 + résout avec le code
  const r2 = await fetch(`http://127.0.0.1:${port}/callback?code=good-code&state=${state}`);
  const cb = await p;
  check("callback ok -> 200 + code reçu", r2.status === 200 && cb.code === "good-code" && cb.state === state);

  // error OAuth dans le callback -> rejette (catch attaché d'emblée pour
  // éviter un unhandled rejection pendant le fetch)
  const p2 = waitForCallback({ port: port + 1, state: "s2", timeoutMs: 8000 });
  const p2settled = p2.then(() => null, (e) => e);
  await new Promise((r) => setTimeout(r, 200));
  await fetch(`http://127.0.0.1:${port + 1}/callback?error=access_denied&state=s2`);
  const e2 = await p2settled;
  check("callback error=access_denied -> OAuthError", e2 instanceof OAuthError && e2.oauthError === "callback_access_denied");
}

// --- refreshTokens ---
{
  let body = null;
  const fetchImpl = async (url, opts) => {
    body = opts.body;
    const j = { access_token: "at2", refresh_token: "rt2", expires_in: 7200 };
    return { ok: true, status: 200, json: j, text: async () => JSON.stringify(j) };
  };
  const tokens = await refreshTokens({ fetchImpl, refreshToken: "rt-old" });
  const sent = new URLSearchParams(body);
  check("refresh grant + token", sent.get("grant_type") === "refresh_token" && sent.get("refresh_token") === "rt-old");
  check("refresh -> nouveaux tokens", tokens.accessToken === "at2" && tokens.expiresIn === 7200);
}

// --- stockage chiffré + ensureAccessToken ---
{
  const dir = mkdtempSync(join(tmpdir(), "systral-oauth-test-"));
  const store = createStore(join(dir, "store.json"));

  check("loadTokens sans oauth -> null", (await loadTokens({ store, decrypt: dec })) === null);

  await saveTokens({
    store,
    encrypt: enc,
    tokens: { accessToken: "a1", refreshToken: "r1", expiresIn: 3600 },
    now: 1_000_000,
  });
  const raw = (await store.get("oauth")).oauth;
  check("tokens chiffrés au repos (pas en clair)", raw.access === enc("a1") && raw.access !== "a1" && raw.expiry === 1_000_000 + 3600 * 1000);
  const loaded = await loadTokens({ store, decrypt: dec });
  check("loadTokens déchiffre", loaded.accessToken === "a1" && loaded.refreshToken === "r1");

  // token encore valide (> 60 s de marge) -> réutilisé, aucun appel réseau
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    throw new Error("ne doit pas être appelé");
  };
  const t1 = await ensureAccessToken({ store, encrypt: enc, decrypt: dec, fetchImpl, now: 1_000_000 + 3000 * 1000 });
  check("ensureAccessToken token valide -> réutilisé", t1 === "a1" && calls === 0);

  // token expiré + refresh -> renouvelé et persisté
  const fetchImpl2 = async (url) => {
    calls++;
    check("refresh url", url === TOKEN_URL);
    const j = { access_token: "a2", refresh_token: "r2", expires_in: 3600 };
    return { ok: true, status: 200, json: j, text: async () => JSON.stringify(j) };
  };
  const t2 = await ensureAccessToken({ store, encrypt: enc, decrypt: dec, fetchImpl: fetchImpl2, now: 1_000_000 + 3600 * 1000 + 1 });
  const reloaded = await loadTokens({ store, decrypt: dec });
  check("ensureAccessToken expiré -> refresh", t2 === "a2" && calls === 1 && reloaded.accessToken === "a2" && reloaded.refreshToken === "r2");

  // refresh refusé -> null (reconnexion nécessaire)
  const fetchImpl3 = async () => ({ ok: false, status: 400, json: { error: "invalid_grant" }, text: async () => '{"error":"invalid_grant"}' });
  const t3 = await ensureAccessToken({ store, encrypt: enc, decrypt: dec, fetchImpl: fetchImpl3, now: Date.now() + 10 * 365 * 86400 * 1000 });
  check("ensureAccessToken refresh refusé -> null", t3 === null);

  await clearTokens({ store });
  check("clearTokens", (await loadTokens({ store, decrypt: dec })) === null);

  rmSync(dir, { recursive: true, force: true });
}

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
