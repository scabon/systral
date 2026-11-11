// Smoke test du moteur markdown : échappement HTML (XSS), code inline/bloc,
// gras/italique/liens, titres, listes, paragraphes.
// Usage : node tests/markdown-smoke.mjs
import pkg from "../src/shared/markdown.js";
const { renderMarkdown, escapeHtml } = pkg;

const results = [];
const check = (name, ok, extra = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${extra ? " — " + extra : ""}`);
};

check("échappement <script>", renderMarkdown("<script>alert(1)</script>").includes("&lt;script&gt;"));
check("échappement dans code block", renderMarkdown("```\n<b>x</b>\n```").includes("&lt;b&gt;"));
check("code inline", renderMarkdown("`x=1`") === "<p><code>x=1</code></p>");
check("gras", renderMarkdown("**gras**") === "<p><strong>gras</strong></p>");
check("italique", renderMarkdown("*it*") === "<p><em>it</em></p>");
check("lien", renderMarkdown("[site](https://cabon14.com/)") === '<p><a href="https://cabon14.com/" target="_blank" rel="noreferrer">site</a></p>');
check("titre h2", renderMarkdown("## Titre") === "<h2>Titre</h2>");
check("liste ul", renderMarkdown("- a\n- b") === "<ul><li>a</li><li>b</li></ul>");
check("liste ol", renderMarkdown("1. a\n2. b") === "<ol><li>a</li><li>b</li></ol>");

const codeInput = "avant\n```js\nlet x = 1;\n```\naprès";
const codeExpected = "<p>avant</p><pre><code>let x = 1;\n</code></pre><p>après</p>";
check("bloc de code après texte", renderMarkdown(codeInput) === codeExpected, JSON.stringify(renderMarkdown(codeInput)));
check("saut de ligne dans paragraphe", renderMarkdown("a\nb") === "<p>a<br>b</p>");
check("escapeHtml quotes", escapeHtml('a"b') === "a&quot;b");

const pass = results.every(Boolean);
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
