// Tiny, safe markdown subset for chat bubbles: fenced code, inline code, bold, italics, line breaks.
// Everything is HTML-escaped first and only attribute-less tags are added, so model output can't inject markup.
window.renderMarkdown = function renderMarkdown(src) {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const parts = String(src).split(/```/);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) {
        // code block (drop an optional language tag on the first line)
        const code = part.replace(/^[\w+-]*\n/, "");
        return `<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre>`;
      }
      // Pull inline code out first so * inside it is never treated as emphasis.
      const spans = [];
      const text = esc(part.replace(/\u0000/g, "")).replace(/`([^`\n]+)`/g, (_m, code) => {
        spans.push(`<code>${code}</code>`);
        return `\u0000${spans.length - 1}\u0000`;
      });
      return text
        .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, "<b>$1</b>")
        .replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?![*\w])/g, "$1<i>$2</i>")
        .replace(/\u0000(\d+)\u0000/g, (_m, n) => spans[Number(n)])
        .replace(/^\n+|\n+$/g, "")
        .replace(/\n/g, "<br>");
    })
    .join("");
};
