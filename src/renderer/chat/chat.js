// Systral - fenêtre de chat (porté du side panel de Netstral) : streaming
// SSE via le process main (IPC), markdown minimal (shared/markdown.js),
// conversation persistée côté main. Le comptage de tokens alimenté ici
// nourrit le badge de l'icône du systray.

const api = window.systral;
const renderMarkdown = globalThis.SystralMarkdown.renderMarkdown;

let t = (k) => k; // remplacé au boot via getState().lang

async function bootI18n() {
  const state = await api.getState();
  const lang = state.lang ?? "fr";
  t = SystralI18n.makeT(lang);
  SystralI18n.applyI18n(document, t);
  SystralI18n.applyTheme(state.settings?.theme ?? "system");
  document.documentElement.lang = lang;
}

const DEFAULT_MODEL = "mistral-small-latest";
const FALLBACK_MODELS = [
  "mistral-small-latest",
  "mistral-medium-latest",
  "mistral-large-latest",
];

const chatEl = document.getElementById("chat");
const promptEl = document.getElementById("prompt");
const btnSend = document.getElementById("btn-send");
const btnNew = document.getElementById("btn-new");
const btnModels = document.getElementById("btn-models");
const modelSelect = document.getElementById("model-select");
const errorBanner = document.getElementById("error-banner");

let conversation = []; // [{role, content, usage?}]
let streaming = false;

// ---------- rendu conversation ----------

function bubble(role) {
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  chatEl.appendChild(div);
  return div;
}

function renderConversation() {
  chatEl.innerHTML = "";
  if (conversation.length === 0) {
    const hint = document.createElement("div");
    hint.className = "hint";
    hint.textContent = t("sp_hint");
    chatEl.appendChild(hint);
    return;
  }
  for (const m of conversation) {
    const el = bubble(m.role);
    el.innerHTML = renderMarkdown(m.content ?? "");
  }
  chatEl.scrollTop = chatEl.scrollHeight;
}

function showError(message) {
  errorBanner.textContent = message;
  errorBanner.classList.remove("hidden");
}

function clearError() {
  errorBanner.classList.add("hidden");
}

// ---------- persistance (côté main) ----------

async function loadState() {
  const { conversation: saved, models, defaultModel } = await api.getChatState();
  conversation = Array.isArray(saved) ? saved : [];
  const list = Array.isArray(models) && models.length ? models : FALLBACK_MODELS;
  modelSelect.innerHTML = "";
  for (const id of list) {
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = id;
    modelSelect.appendChild(opt);
  }
  modelSelect.value = defaultModel ?? DEFAULT_MODEL;
  if (modelSelect.value === "") modelSelect.value = DEFAULT_MODEL;
}

async function saveConversation() {
  await api.saveChatState({ conversation, defaultModel: modelSelect.value });
}

// ---------- streaming (événements du main) ----------

api.onChatEvent((msg) => {
  if (msg.type === "delta") {
    const last = conversation[conversation.length - 1];
    if (last?.role === "assistant") {
      last.content += msg.content;
      const el = chatEl.lastElementChild;
      el.innerHTML = renderMarkdown(last.content);
      chatEl.scrollTop = chatEl.scrollHeight;
    }
  } else if (msg.type === "done") {
    finishStreaming();
    const last = conversation[conversation.length - 1];
    if (msg.usage && last?.role === "assistant") {
      last.usage = msg.usage;
      const meta = document.createElement("div");
      meta.className = "meta";
      meta.textContent = t("sp_meta", {
        in: msg.usage.prompt_tokens,
        out: msg.usage.completion_tokens,
      });
      chatEl.appendChild(meta);
      chatEl.scrollTop = chatEl.scrollHeight;
    }
    saveConversation();
  } else if (msg.type === "error") {
    finishStreaming();
    showError(msg.messageKey ? t(msg.messageKey) : msg.message);
    // retire l'éventuelle bulle assistant vide
    const last = conversation[conversation.length - 1];
    if (last?.role === "assistant" && !last.content) conversation.pop();
    saveConversation();
    renderConversation();
  }
});

function setStreamingUI(on) {
  streaming = on;
  btnSend.disabled = on;
  promptEl.disabled = on;
  if (!on) promptEl.focus();
}

function finishStreaming() {
  setStreamingUI(false);
}

async function send() {
  const text = promptEl.value.trim();
  if (!text || streaming) return;
  clearError();

  const { apiKey } = await api.getSecrets();
  if (!apiKey) {
    showError(t("sp_err_no_key_local"));
    return;
  }

  conversation.push({ role: "user", content: text });
  conversation.push({ role: "assistant", content: "" });
  renderConversation();
  promptEl.value = "";
  setStreamingUI(true);

  // payload = historique complet moins les bulles vides (l'assistant
  // courant n'a pas encore de contenu).
  const payload = {
    model: modelSelect.value || DEFAULT_MODEL,
    messages: conversation
      .filter((m) => m.content)
      .map(({ role, content }) => ({ role, content })),
  };

  api.sendChat(payload);
  saveConversation();
}

// ---------- événements ----------

btnSend.addEventListener("click", send);
promptEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    send();
  }
});

btnNew.addEventListener("click", async () => {
  if (streaming) return;
  conversation = [];
  await saveConversation();
  renderConversation();
  clearError();
});

modelSelect.addEventListener("change", () => {
  api.saveChatState({ defaultModel: modelSelect.value });
});

btnModels.addEventListener("click", async () => {
  btnModels.classList.add("spin");
  try {
    const r = await api.refreshModels();
    if (!r.ok && r.error === "no-key") {
      showError(t("sp_err_no_key_local"));
    }
  } finally {
    await loadState();
    renderConversation();
    btnModels.classList.remove("spin");
  }
});

// ---------- démarrage ----------

bootI18n().then(() => loadState().then(renderConversation));
promptEl.focus();
