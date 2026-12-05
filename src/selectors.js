// Runbook — selector ranking shared by the element picker and the step recorder.
// Injected into the target page (executeScript files) ahead of the code that uses it, which
// reads it back through window.__runbookSel. Wrapped in a function so nothing leaks into the
// extension's isolated world, and guarded so injecting it again is a no-op.

(() => {
  if (window.__runbookSel) return;

  // Generated ids that change between deployments or form edits: JSF's `j_id…`, and the
  // page-order counters of `bal-*` web components (`bal-field-8-ctrl`, `bal-selopt-3`) and
  // Angular Material (`mat-input-3`).
  const AUTO = /j_id|\b(?:bal|mat)-[a-z-]+-\d/i;

  function unique(sel, el) {
    try {
      return document.querySelectorAll(sel).length === 1 && document.querySelector(sel) === el;
    } catch {
      return false;
    }
  }

  function structural(el) {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 5; n = n.parentElement) {
      let p = n.tagName.toLowerCase();
      if (n.parentElement) {
        const sibs = [...n.parentElement.children].filter((c) => c.tagName === n.tagName);
        if (sibs.length > 1) p += `:nth-of-type(${sibs.indexOf(n) + 1})`;
      }
      parts.unshift(p);
      if (n.id && !AUTO.test(n.id) && !n.id.includes(':')) {
        parts[0] = '#' + CSS.escape(n.id);
        break;
      }
    }
    return parts.join(' > ');
  }

  // The meaningful tail of a JSF id. PrimeFaces suffixes radio and checkbox items with
  // an index (":taxObligationSelectOneRadio:0"), so a bare last segment would be "0" —
  // ambiguous across every group on the page. Keep the group when the tail is numeric.
  function tail(v) {
    const segs = v.split(':');
    let last = segs.pop();
    if (/^\d+$/.test(last) && segs.length) last = segs.pop() + ':' + last;
    return last;
  }

  function quote(v) {
    return v.replace(/['\\]/g, '\\$&');
  }

  // Angular reactive forms name every control, and the name survives what renumbers the
  // generated ids. It sits on the control itself or on the component wrapping it
  // (`<app-input-text formcontrolname="lastName"><input>`); inside a select-like widget the
  // option's data-label tells the options apart. A component can hold more than one of the
  // tag (the `bal-*` date input keeps a hidden native one), so data-testid narrows it then.
  function formControl(el) {
    const own = el.getAttribute('formcontrolname');
    if (own) return `[formcontrolname='${quote(own)}']`;
    const host = el.parentElement && el.parentElement.closest('[formcontrolname]');
    if (!host) return null;
    const label = el.getAttribute('data-label');
    let part = label ? `[data-label='${quote(label)}']` : el.tagName.toLowerCase();
    const testid = el.getAttribute('data-testid');
    if (!label && testid && host.querySelectorAll(part).length > 1) part += `[data-testid='${quote(testid)}']`;
    return `[formcontrolname='${quote(host.getAttribute('formcontrolname'))}'] ${part}`;
  }

  // Ordered best-first. Suffix matching on the id tail is what survives the surrounding
  // JSF container being renamed between deployments.
  function candidates(el) {
    const out = [];
    const id = el.id || '';
    if (id) {
      const t = tail(id);
      if (id.includes(':') && t && !AUTO.test(t)) out.push(`[id$=':${t}']`);
      if (!id.includes(':') && !AUTO.test(id)) out.push('#' + CSS.escape(id));
    }
    const fc = formControl(el);
    if (fc) out.push(fc);
    if (id) out.push(`[id='${id}']`);
    if (el.tagName === 'LABEL' && el.getAttribute('for')) {
      const f = el.getAttribute('for');
      const t = tail(f);
      if (t && !AUTO.test(t)) out.push(f.includes(':') ? `label[for$=':${t}']` : `label[for='${f}']`);
    }
    const name = el.getAttribute('name');
    if (name) {
      const t = tail(name);
      if (t && !AUTO.test(t)) out.push(name.includes(':') ? `[name$=':${t}']` : `[name='${name}']`);
    }
    out.push(structural(el));
    return out;
  }

  function best(el) {
    const list = candidates(el);
    return list.find((s) => unique(s, el)) || list[list.length - 1];
  }

  // Composite widgets (PrimeFaces buttons, selectOneMenus, …) put the pointer on a
  // decorative leaf span. Snap to the nearest self-or-ancestor that either yields a
  // stable attribute-based selector or is a native control — but only two levels up,
  // so table cells don't snap to the whole table. ↑/↓ let the user adjust further.
  function snap(chain) {
    for (let i = 0; i < chain.length && i < 3; i++) {
      const el = chain[i];
      const list = candidates(el);
      if (list.slice(0, -1).some((s) => unique(s, el))) return i;
      if (/^(INPUT|SELECT|TEXTAREA|BUTTON|A|LABEL)$/.test(el.tagName)) return i;
    }
    return 0;
  }

  // An attribute-based selector that will still match after a redeploy, or null when only
  // the structural path or an auto-generated id would single the element out.
  function stable(el) {
    return candidates(el).slice(0, -1).find((s) => unique(s, el) && !AUTO.test(s)) || null;
  }

  // The runner's text and label matchers, kept here so the recorder can check a step
  // against exactly the logic that will replay it.
  const BUTTONISH = "button, a, input[type='button'], input[type='submit'], .ui-button, [role='button']";

  function isVisible(el) {
    return el.getClientRects().length > 0;
  }

  function normText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  // Find a clickable element by its visible text.
  function findByText(selector, text, match) {
    const wanted = normText(text);
    const candidates = document.querySelectorAll(selector || BUTTONISH);
    for (const el of candidates) {
      const label =
        el instanceof HTMLInputElement ? normText(el.value) : normText(el.textContent);
      const hit = match === 'contains' ? label.includes(wanted) : label === wanted;
      if (hit && isVisible(el)) return el;
    }
    return null;
  }

  // The label naming one radio option. PrimeFaces keeps the input apart and links the
  // option's label with `for`. `bal-*` web components wrap each input in its own label and points the
  // question's label (`for`) at the first option, so a label wrapping only this radio wins.
  function radioLabel(input) {
    const wrap = input.closest('label');
    if (wrap && wrap.querySelectorAll("input[type='radio']").length === 1) return wrap;
    return input.id ? document.querySelector(`label[for='${CSS.escape(input.id)}']`) : null;
  }

  // Find the <label> of a radio option by group name suffix + label text.
  function findRadioLabel(group, labelText) {
    const wanted = normText(labelText);
    for (const input of document.querySelectorAll("input[type='radio']")) {
      const name = input.name || '';
      if (!(name === group || name.endsWith(':' + group))) continue;
      const label = radioLabel(input);
      if (label && normText(label.textContent) === wanted) return label;
    }
    return null;
  }

  window.__runbookSel = {
    AUTO, unique, structural, tail, candidates, best, snap, stable,
    BUTTONISH, normText, isVisible, findByText, radioLabel, findRadioLabel,
  };
})();
