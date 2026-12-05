// Runbook — step recorder. Injected into the target page after selectors.js, which it reads
// back through window.__runbookSel. interpret() turns one DOM event into one step using the
// DOM alone (plus the small state the caller passes in), so the rules can be exercised with
// real nodes and no extension. Wrapped in a function so nothing leaks into the extension's
// isolated world, and guarded so injecting it again is a no-op.

(() => {
  if (window.__runbookRecorder) return;

  const S = window.__runbookSel;

  const TEXT_TYPES = new Set([
    'text', 'email', 'tel', 'url', 'search', 'number', 'password',
    'date', 'time', 'datetime-local', 'month', 'week',
  ]);
  const INTERACTIVE = '[role], [onclick], [tabindex], summary, .ui-widget';

  // The query last typed into each p:autoComplete input. The widget may clear or rewrite
  // the field on blur before the suggestion click arrives, so the pick cannot read it then.
  const typed = new WeakMap();

  // Labels, picks and texts keep their case; the runner lower-cases when it compares.
  function clean(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function isTextField(el) {
    return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.type));
  }

  // A step aimed at `el`. Recorded even when only a j_id or structural path singles the
  // element out, since a missing step is worse than a brittle one; `fragile` flags it.
  function on(el, action, fields) {
    const stable = S.stable(el);
    const out = { step: { action, selector: stable || S.best(el), ...fields } };
    if (!stable) out.fragile = true;
    return out;
  }

  function sameStep(a, b) {
    if (!a || !b) return false;
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
  }

  // The widget a PrimeFaces overlay panel belongs to: the panel id is the widget id plus
  // "_panel", and the panel itself is appended far from the widget in the DOM.
  function widgetOf(panel, suffix) {
    if (!panel || !panel.id.endsWith('_panel')) return null;
    return document.getElementById(panel.id.slice(0, -'_panel'.length) + suffix);
  }

  // --- click rules, in the spec's order ---

  // p:autoComplete suggestion. Typing alone records nothing, because the widget clears
  // itself on blur; the pick is what replays the whole recipe in one step.
  function autoCompletePick(target, state) {
    const item = target.closest('li.ui-autocomplete-item');
    if (!item) return null;
    const input = widgetOf(item.closest('.ui-autocomplete-panel'), '_input') || state.acDirty;
    if (!input) return null;
    state.acDirty = null;
    const value = typed.has(input) ? typed.get(input) : input.value;
    typed.delete(input);
    const out = on(input, 'autoComplete', { value, pick: clean(item.textContent) });
    // Pressing the suggestion blurs the input first, which already recorded a `type`.
    if (state.last && state.last.action === 'type' && state.last.selector === out.step.selector) {
      out.replaceLast = true;
    }
    return out;
  }

  // p:selectOneMenu item. The panel is built lazily and lives outside the widget, so the
  // step targets the widget and the runner reopens it.
  function selectOneMenuPick(target) {
    const item = target.closest('.ui-selectonemenu-panel li');
    if (!item) return null;
    const widget = widgetOf(item.closest('.ui-selectonemenu-panel'), '');
    if (!widget) return null;
    return on(widget, 'selectOne', { label: clean(item.getAttribute('data-label') || item.textContent) });
  }

  // The radio input behind a click on the input itself, its label, or a PrimeFaces
  // .ui-radiobutton box (whose real input is visually hidden).
  function radioInput(target) {
    if (target instanceof HTMLInputElement && target.type === 'radio') return target;
    const label = target.closest('label');
    if (label && label.control instanceof HTMLInputElement && label.control.type === 'radio') return label.control;
    const box = target.closest('.ui-radiobutton');
    return box ? box.querySelector("input[type='radio']") : null;
  }

  // One step per option whichever part was clicked. A click on a label is followed by the
  // browser's own click on the input, so the step depends on the input alone and the
  // repeat is dropped as a duplicate of the last step.
  function radio(input, state) {
    const label = (input.id && document.querySelector(`label[for='${CSS.escape(input.id)}']`)) || input.closest('label');
    const group = (input.name || '').split(':').pop();
    // findRadioLabel is the runner's own lookup: only record radioByLabel if it replays here.
    const out = group && !S.AUTO.test(group) && label && S.findRadioLabel(group, label.textContent) === label
      ? { step: { action: 'radioByLabel', group, label: clean(label.textContent) } }
      : on(label || input, 'click');
    return sameStep(out.step, state.last) ? null : out;
  }

  // p:selectBooleanCheckbox: the native input is hidden, the box takes the click.
  function primeCheckbox(target) {
    const widget = target.closest('.ui-chkbox');
    if (!widget) return null;
    const out = on(widget, 'click');
    out.step.selector += ' .ui-chkbox-box';
    return out;
  }

  // Buttons and links: a stable selector, else the text when it singles the button out
  // the way the runner's findByText will, else whatever best() can do.
  function button(target) {
    const el = target.closest(S.BUTTONISH);
    if (!el) return null;
    if (S.stable(el)) return on(el, 'click');
    const text = clean(el instanceof HTMLInputElement ? el.value : el.textContent);
    if (text) {
      const wanted = S.normText(text);
      const same = [...document.querySelectorAll(S.BUTTONISH)].filter((b) =>
        S.normText(b instanceof HTMLInputElement ? b.value : b.textContent) === wanted && S.isVisible(b));
      if (same.length === 1 && S.findByText(null, text) === el) {
        return { step: { action: 'clickByText', text } };
      }
    }
    return on(el, 'click');
  }

  // Clicks into a field only move focus; the input/change events record the value.
  function focusOnly(target) {
    if (target.closest('input, select, textarea, option')) return true;
    const label = target.closest('label');
    // A label without a control can be a widget trigger (p:selectCheckboxMenu), so it is
    // left to the generic rule.
    return !!label && !!label.control && !(label.control instanceof HTMLInputElement && label.control.type === 'radio');
  }

  // Anything else that looks clickable, snapped the way the picker snaps a hovered leaf.
  function generic(target) {
    const chain = [];
    for (let n = target; n && n.nodeType === 1 && n !== document.body && n !== document.documentElement && chain.length < 12; n = n.parentElement) {
      chain.push(n);
    }
    if (!chain.length) return null;
    const el = chain[S.snap(chain)];
    if (!el.matches(INTERACTIVE) && getComputedStyle(el).cursor !== 'pointer') return null;
    return on(el, 'click');
  }

  function click(target, state) {
    const r = autoCompletePick(target, state) || selectOneMenuPick(target);
    if (r) return r;
    if (target.closest('.ui-selectonemenu')) return null; // opening it; the item click records
    const rb = radioInput(target);
    if (rb) return radio(rb, state);
    return primeCheckbox(target) || button(target) || (focusOnly(target) ? null : generic(target));
  }

  // --- value rules ---

  function change(target) {
    if (target.closest('.ui-chkbox')) return null; // recorded from the box click
    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      return on(target, target.checked ? 'check' : 'uncheck');
    }
    if (target instanceof HTMLSelectElement) {
      const opt = target.selectedOptions[0];
      return opt ? on(target, 'selectOne', { label: clean(opt.textContent) }) : null;
    }
    return null;
  }

  function input(target, state) {
    if (!isTextField(target)) return null;
    // p:autoComplete searches per keystroke; wait for the pick or for the field to be left.
    if (target.closest('.ui-autocomplete')) {
      state.acDirty = target;
      typed.set(target, target.value);
      return null;
    }
    const isPw = target.type === 'password' ||
      (target.getAttribute('autocomplete') || '').includes('password') || state.pw.has(target);
    const out = on(target, 'fill', { value: isPw ? 'CHANGE_ME' : target.value });
    // One field, one fill: every keystroke re-sends the step and replaces the last one.
    if (state.last && state.last.action === 'fill' && state.last.selector === out.step.selector) {
      out.replaceLast = true;
    }
    return out;
  }

  // Typed into a p:autoComplete and left without picking: keep the text as a `type`,
  // which does not blur, so the widget does not clear it on replay.
  function focusout(target, state) {
    if (state.acDirty !== target) return null;
    state.acDirty = null;
    return target.value.trim() ? on(target, 'type', { value: target.value }) : null;
  }

  function interpret(type, target, state) {
    if (!target || target.nodeType !== 1 || !target.isConnected) return null;
    // Remember password fields, so a show-password toggle (type=text) still records CHANGE_ME.
    if (target instanceof HTMLInputElement && target.type === 'password') state.pw.add(target);
    switch (type) {
      case 'click': return click(target, state);
      case 'change': return change(target);
      case 'input': return input(target, state);
      case 'focusout': return focusout(target, state);
      case 'enter': return on(target, 'pressKey', { key: 'Enter' });
      default: return null;
    }
  }

  window.__runbookRecorder = { interpret };
})();
