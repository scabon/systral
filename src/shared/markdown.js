// Systral - petit moteur markdown (extrait du side panel de Netstral).
// Pur : aucun DOM requis hors renderMarkdown qui renvoie du HTML échappé.
// Utilisable en <script> classique (globalThis.SystralMarkdown) et en Node.

function escapeHtml(s) {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderInline(s) {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
}

function renderMarkdown(text) {
  const escaped = escapeHtml(text);
  const out = [];
  const parts = escaped.split(/```(?:\w*\n)?/);
  // alternance : texte, bloc de code, texte, bloc de code…
  for (let i = 0; i < parts.length; i++) {
    if (i % 2 === 1) {
      out.push(`<pre><code>${parts[i]}</code></pre>`);
      continue;
    }
    const lines = parts[i].split("\n");
    let para = [];
    let list = null; // "ul" | "ol"

    const flushPara = () => {
      if (para.length) {
        out.push(`<p>${para.map(renderInline).join("<br>")}</p>`);
        para = [];
      }
    };
    const flushList = () => {
      if (list) {
        out.push(`</${list}>`);
        list = null;
      }
    };

    for (const line of lines) {
      const t = line.trim();
      if (!t) {
        flushPara();
        flushList();
        continue;
      }
      const h = t.match(/^(#{1,4})\s+(.*)$/);
      if (h) {
        flushPara();
        flushList();
        const level = h[1].length;
        out.push(`<h${level}>${renderInline(h[2])}</h${level}>`);
        continue;
      }
      const ul = t.match(/^[-*]\s+(.*)$/);
      const ol = t.match(/^\d+[.)]\s+(.*)$/);
      if (ul || ol) {
        flushPara();
        const kind = ul ? "ul" : "ol";
        if (list !== kind) {
          flushList();
          out.push(`<${kind}>`);
          list = kind;
        }
        out.push(`<li>${renderInline((ul ?? ol)[1])}</li>`);
        continue;
      }
      flushList();
      para.push(t);
    }
    flushPara();
    flushList();
  }
  return out.join("");
}

const SystralMarkdownApi = { escapeHtml, renderInline, renderMarkdown };
if (typeof module !== "undefined" && module.exports) module.exports = SystralMarkdownApi;
if (typeof globalThis !== "undefined") globalThis.SystralMarkdown = SystralMarkdownApi;
