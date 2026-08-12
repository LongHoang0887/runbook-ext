// Runbook — JSON syntax colouring for the options editor.
//
// A <textarea> cannot render coloured text, so the visible colour comes from a <pre>
// sitting directly behind a textarea whose own text is transparent. The two share
// identical font metrics, padding and wrapping, so the glyphs line up exactly; we only
// have to mirror the scroll position.

(() => {
  const ta = document.getElementById('editor');
  const code = document.getElementById('highlightCode');
  if (!ta || !code) return;

  // One pass: strings (a key if followed by a colon), literals, numbers, punctuation.
  const TOKEN =
    /("(?:\\.|[^"\\])*"\s*:?)|(\b(?:true|false|null)\b)|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\],])/g;

  function esc(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function paint() {
    const src = ta.value;
    let out = '';
    let last = 0;
    let m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(src)) !== null) {
      out += esc(src.slice(last, m.index));
      const text = m[0];
      let cls;
      if (m[1]) cls = /:\s*$/.test(text) ? 'tk-key' : 'tk-str';
      else if (m[2]) cls = 'tk-bool';
      else if (m[3]) cls = 'tk-num';
      else cls = 'tk-punct';
      out += `<span class="${cls}">${esc(text)}</span>`;
      last = m.index + text.length;
    }
    out += esc(src.slice(last));
    // Trailing newline keeps the final line scrollable to the same offset as the textarea.
    code.innerHTML = out + '\n';
    sync();
  }

  function sync() {
    code.parentNode.scrollTop = ta.scrollTop;
    code.parentNode.scrollLeft = ta.scrollLeft;
  }

  ta.addEventListener('input', paint);
  ta.addEventListener('scroll', sync);
  paint();
})();
