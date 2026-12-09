// Tiny, safe markdown subset for chat bubbles: fenced code, inline code, bold, italics, line breaks.
// Everything is HTML-escaped first and only attribute-less tags are added, so model output can't inject markup.
window.renderMarkdown = function renderMarkdown(src) {
  // Escaping turns <, >, & and " into harmless entities, so text like <script> is shown, not run.
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  // Splitting on ``` gives alternating pieces: even indexes are normal text, odd ones are inside a code
  // block. An unclosed fence (common mid-stream) just makes the rest a code block until it closes.
  const parts = String(src).split(/```/);
  return parts
    .map((part, i) => {
      if (i % 2 === 1) {
        // code block (drop an optional language tag on the first line)
        const code = part.replace(/^[\w+-]*\n/, "");
        return `<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre>`;
      }
      // Pull inline code out first so * inside it is never treated as emphasis. Each `code` span is
      // swapped for a placeholder (NUL + number + NUL) and put back at the end. Any NUL characters
      // already in the text are removed first, so the text can't fake a placeholder.
      const spans = [];
      const text = esc(part.replace(/\u0000/g, "")).replace(/`([^`\n]+)`/g, (_m, code) => {
        spans.push(`<code>${code}</code>`);
        return `\u0000${spans.length - 1}\u0000`;
      });
      return text
        .replace(/\*\*(?=\S)([^*\n]*?\S)\*\*/g, "<b>$1</b>") // **bold**
        // *italic*, only when the stars hug a word, so "2 * 3 * 4" stays as it is
        .replace(/(^|[^*\w])\*(?=\S)([^*\n]*?\S)\*(?![*\w])/g, "$1<i>$2</i>")
        .replace(/\u0000(\d+)\u0000/g, (_m, n) => spans[Number(n)]) // put the code spans back
        .replace(/^\n+|\n+$/g, "") // trim blank lines next to code blocks
        .replace(/\n/g, "<br>");
    })
    .join("");
};
