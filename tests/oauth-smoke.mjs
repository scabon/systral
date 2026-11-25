// Smoke test du device flow OAuth2 (oauth.js) avec fetch mocké : startDeviceFlow
// (params client_id/scope/audience), poll pending -> slow_down -> succès,
// refresh token, stockage chiffré (encrypt/decrypt factices) et
// ensureAccessToken (valide / à renouveler / absent).
// Usage : node tests/oauth-smoke.mjs
import pkg from "../src/main/oauth.js";

const {
  DEVICE_AUTH_URL,
  TOKEN_URL,
  CLIENT_ID,
  AUDIENCE,
  SCOPE,
  OAuthError,
  startDeviceFlow,
  pollDeviceToken,
  refreshTokens,
  saveTokens,
  loadTokens,
  clearTokens,
  ensureAccessToken,
} = pkg;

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

// --- startDeviceFlow : form envoyée + champs extraits ---
{
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    const body = JSON.stringify({
      device_code: "dc123",
      user_code: "ABCD-EFGH",
      verification_uri: "https://auth.mistral.ai/oauth2/device/verify",
      verification_uri_complete: "https://auth.mistral.ai/oauth2/device/verify?user_code=ABCD-EFGH",
      expires_in: 600,
      interval: 5,
    });
    return { ok: true, status: 200, json: JSON.parse(body), text: async () => body };
  };
  const start = await startDeviceFlow({ fetchImpl });
  const sent = new URLSearchParams(calls[0].opts.body);
  check("device/auth url", calls[0].url === DEVICE_AUTH_URL);
  check(
    "form client_id/scope/audience",
    sent.get("client_id") === CLIENT_ID &&
      sent.get("scope") === SCOPE &&
      sent.get("audience") === AUDIENCE &&
      calls[0].opts.headers["Content-Type"] === "application/x-www-form-urlencoded"
  );
  check(
    "champs extraits",
    start.deviceCode === "dc123" && start.userCode === "ABCD-EFGH" &&
      start.verificationUriComplete.includes("user_code=ABCD-EFGH") &&
      start.expiresIn === 600 && start.interval === 5
  );
}

// --- pollDeviceToken : pending / slow_down / succès / erreur fatale ---
{
  const seq = [
    { ok: false, status: 400, json: { error: "authorization_pending" }, text: async () => '{"error":"authorization_pending"}' },
    { ok: false, status: 400, json: { error: "slow_down" }, text: async () => '{"error":"slow_down"}' },
    { ok: true, status: 200, json: { access_token: "at", refresh_token: "rt", expires_in: 3600 }, text: async () => '{"access_token":"at","refresh_token":"rt","expires_in":3600}' },
  ];
  let i = 0;
  const fetchImpl = async (url, opts) => {
    const r = seq[Math.min(i++, seq.length - 1)];
    return { ...r, url };
  };
  let e1 = null;
  try {
    await pollDeviceToken({ fetchImpl, deviceCode: "dc" });
  } catch (e) {
    e1 = e;
  }
  check("authorization_pending -> OAuthError relançable", e1 instanceof OAuthError && e1.oauthError === "authorization_pending");
  let e2 = null;
  try {
    await pollDeviceToken({ fetchImpl, deviceCode: "dc" });
  } catch (e) {
    e2 = e;
  }
  check("slow_down -> OAuthError relançable", e2?.oauthError === "slow_down");
  const tokens = await pollDeviceToken({ fetchImpl, deviceCode: "dc" });
  check("succès -> tokens parsés", tokens.accessToken === "at" && tokens.refreshToken === "rt" && tokens.expiresIn === 3600);
  const grant = new URLSearchParams((await (async () => {
    let lastBody = null;
    await pollDeviceToken({
      fetchImpl: async (url, opts) => {
        lastBody = opts.body;
        return { ok: true, status: 200, json: { access_token: "x", expires_in: 1 }, text: async () => "{}" };
      },
      deviceCode: "dc-xyz",
    }).catch(() => {});
    return lastBody;
  })()));
  check("grant device_code envoyé", grant.get("grant_type") === "urn:ietf:params:oauth:grant-type:device_code" && grant.get("device_code") === "dc-xyz" && grant.get("client_id") === CLIENT_ID);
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
  const fetchImpl2 = async (url, opts) => {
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
