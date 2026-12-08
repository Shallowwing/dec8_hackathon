// Question text as HTML: ``` blocks become code boxes, `this` becomes inline
// code, and line breaks are kept. Everything is escaped first, so a question
// can never inject HTML. Used wherever a question is shown.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function inline(s: string): string {
  return esc(s)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\n/g, '<br>');
}

/** A whole prompt: may hold ``` code blocks and line breaks. */
export function richText(s: string): string {
  const parts = s.split('```');
  // An unclosed ``` is just text.
  if (parts.length % 2 === 0) parts[parts.length - 2] += '```' + parts.pop();
  return parts
    .map((seg, i) => {
      if (i % 2 === 1) {
        // An optional language name on the fence line ("```python") is dropped.
        const m = seg.match(/^[\w+#.-]*[ \t]*\n([\s\S]*)$/);
        const code = (m ? m[1] : seg).replace(/\n$/, '');
        return `<pre class="code"><code>${esc(code)}</code></pre>`;
      }
      // Text touching a code box loses the line break next to it.
      let t = seg;
      if (i > 0) t = t.replace(/^\n/, '');
      if (i < parts.length - 1) t = t.replace(/\n$/, '');
      return t ? `<span>${inline(t)}</span>` : '';
    })
    .join('');
}

/** One line, such as a choice: inline code only. */
export function richLine(s: string): string {
  return inline(s.replace(/\n/g, ' '));
}
