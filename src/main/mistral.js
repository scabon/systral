// Systral - client API Mistral (porté du background de Netstral).
// Pur : fetch est injectable (tests), aucun import Electron.
// - streamChat : chat en streaming SSE (parseur shared/sse.js)
// - fetchModels : liste des modèles disponibles pour la clé
// - fetchPlanWithApiKey : sonde /v1/billing/subscription avec la clé API
//   (acceptée par cet endpoint, ne renvoie que le plan — cf. cartographie
//   projects/mistral-billing-api.md)

const { createSseParser } = require("../shared/sse.js");
const { flattenStrings, classifyPlan } = require("../shared/plans.js");

const API_BASE = "https://api.mistral.ai/v1";

const FALLBACK_MODELS = [
  "mistral-small-latest",
  "mistral-medium-latest",
  "mistral-large-latest",
];
const DEFAULT_MODEL = "mistral-small-latest";

// Stream un chat. handlers : { onDelta(content), onDone(usage), onError(message) }.
// Renvoie l'usage reçu (ou null).
async function streamChat({ fetchImpl = fetch, apiKey, model, messages }, handlers) {
  let response;
  try {
    response = await fetchImpl(`${API_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ model, messages, stream: true }),
    });
  } catch (err) {
    handlers.onError(`Impossible de joindre api.mistral.ai : ${err.message}`);
    return null;
  }

  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      detail = body?.message ?? detail;
    } catch {
      // corps non-JSON, on garde le code HTTP
    }
    handlers.onError(`Mistral API : ${detail}`);
    return null;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let usage = null;
  let done = false;

  const parser = createSseParser((data) => {
    if (data === "[DONE]") {
      done = true;
      return;
    }
    try {
      const chunk = JSON.parse(data);
      const delta = chunk.choices?.[0]?.delta?.content ?? "";
      if (delta) handlers.onDelta(delta);
      if (chunk.usage) usage = chunk.usage;
    } catch {
      // chunk malformé : on ignore et on continue
    }
  });

  while (!done) {
    const { value, done: streamDone } = await reader.read();
    if (streamDone) break;
    parser.push(decoder.decode(value, { stream: true }));
  }
  parser.end();

  handlers.onDone(usage);
  return usage;
}

// Liste des modèles : GET /v1/models avec la clé. Renvoie { ok, models?, error? }.
async function fetchModels({ fetchImpl = fetch, apiKey }) {
  let response;
  try {
    response = await fetchImpl(`${API_BASE}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  } catch (err) {
    return { ok: false, error: `Réseau : ${err.message}` };
  }
  if (!response.ok) {
    return { ok: false, error: `HTTP ${response.status}` };
  }
  try {
    const body = await response.json();
    const ids = Array.isArray(body?.data)
      ? body.data.map((m) => m?.id).filter(Boolean).sort()
      : [];
    return ids.length ? { ok: true, models: ids } : { ok: false, error: "Liste vide." };
  } catch {
    return { ok: false, error: "Réponse non-JSON." };
  }
}

// Sonde le plan du compte avec la clé API standard (plan seulement).
// Renvoie { ok, plan?, planRaw?, planPath?, error? }.
async function fetchPlanWithApiKey({ fetchImpl = fetch, apiKey }) {
  let response;
  try {
    response = await fetchImpl(`${API_BASE}/billing/subscription`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
  } catch (err) {
    return { ok: false, error: `Réseau : ${err.message}` };
  }
  if (!response.ok) {
    return { ok: false, error: `HTTP ${response.status}` };
  }
  try {
    const body = await response.json();
    const found = classifyPlan(flattenStrings(body));
    if (!found) return { ok: false, error: "Aucun nom de plan reconnu." };
    return { ok: true, plan: found.plan, planRaw: found.raw, planPath: found.path };
  } catch {
    return { ok: false, error: "Réponse non-JSON." };
  }
}

module.exports = { API_BASE, FALLBACK_MODELS, DEFAULT_MODEL, streamChat, fetchModels, fetchPlanWithApiKey };
