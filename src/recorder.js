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
  // Replaced by start(), so a second recording on the same page does not inherit a query.
  let typed = new WeakMap();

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
    const label = S.radioLabel(input);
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
  // the way the runner's findByText will, else whatever best() can do. Hidden buttons with
  // the same text count too: one revealed only on hover is the sole visible match while
  // the author clicks it and none at all on replay, where `click` still reaches it.
  function button(target) {
    const el = target.closest(S.BUTTONISH);
    if (!el) return null;
    if (S.stable(el)) return on(el, 'click');
    const text = clean(el instanceof HTMLInputElement ? el.value : el.textContent);
    if (text) {
      const wanted = S.normText(text);
      const same = [...document.querySelectorAll(S.BUTTONISH)].filter((b) =>
        S.normText(b instanceof HTMLInputElement ? b.value : b.textContent) === wanted);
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
    state.entered.delete(target); // input events record this field; focusout need not
    // A menu's filter field: its panel is built lazily and filters on keyup, so a `fill`
    // would fail or do nothing on replay. The item click records the pick.
    if (target.closest('.ui-selectonemenu-panel, .ui-selectcheckboxmenu-panel')) return null;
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
    if (state.acDirty === target) {
      state.acDirty = null;
      return target.value.trim() ? on(target, 'type', { value: target.value }) : null;
    }
    return masked(target, state);
  }

  // A masked field (the `bal-*` date input) cancels every keystroke and writes the value
  // itself, so no input event fires. Note the value on focus; if it changed by the time
  // focus leaves and no input event claimed the field, record the fill then.
  function focusin(target, state) {
    if (isTextField(target)) state.entered.set(target, target.value);
    return null;
  }

  function masked(target, state) {
    if (!state.entered.has(target)) return null;
    const was = state.entered.get(target);
    state.entered.delete(target);
    if (target.value === was || target.closest('.ui-autocomplete')) return null;
    return input(target, state);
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
      case 'focusin': return focusin(target, state);
      case 'enter': return on(target, 'pressKey', { key: 'Enter' });
      default: return null;
    }
  }

  // --- session: listeners, bar, messages ---

  const TYPES = ['click', 'input', 'change', 'keydown', 'focusin', 'focusout'];

  let active = false;
  let state = null;
  let bar = null;
  let countEl = null;
  let lastEl = null;
  // Pending Enter/focusout deferrals, cleared by stop() so none can send after it.
  const timers = new Set();

  function later(ms, fn) {
    const id = setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  }

  function inBar(target) {
    return !!bar && target instanceof Node && bar.contains(target);
  }

  // Looked up on every call: after an extension reload the old `chrome.runtime` throws
  // "Extension context invalidated", and an orphaned recorder must take itself down.
  function send(msg) {
    try {
      return Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => {
        stop();
        return null;
      });
    } catch {
      stop();
      return Promise.resolve(null);
    }
  }

  function describe(step) {
    if (step.selector) return `${step.action} ${step.selector}`;
    if (step.text) return `${step.action} ${step.text}`;
    if (step.action === 'radioByLabel') return `${step.action} ${step.group} ${step.label}`;
    return step.action;
  }

  function showCount(n) {
    countEl.textContent = `● Recording · ${n} ${n === 1 ? 'step' : 'steps'}`;
  }

  // Drawn like the picker overlay, but it takes pointer events: the Stop button is clicked.
  function drawBar(count) {
    bar = document.createElement('div');
    bar.id = '__runbookRecBar';
    bar.style.cssText =
      'position:fixed;z-index:2147483647;right:8px;bottom:8px;pointer-events:auto;display:flex;' +
      'align-items:center;gap:10px;max-width:70vw;background:#12305e;color:#fff;' +
      'font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;padding:4px 7px;border-radius:4px;' +
      'box-shadow:0 2px 8px rgba(0,0,0,.3);';
    countEl = document.createElement('span');
    countEl.style.cssText = 'white-space:nowrap;';
    lastEl = document.createElement('span');
    lastEl.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.85;';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Stop';
    btn.style.cssText =
      'font:inherit;color:#12305e;background:#fff;border:0;border-radius:3px;padding:0 8px;' +
      'margin:0;cursor:pointer;';
    // No trust check here: the recording listener ignores the bar, and a page script
    // stopping a recording does no harm.
    btn.addEventListener('click', () => send({ type: 'runbook:recordStop' }));
    bar.append(countEl, lastEl, btn);
    showCount(count);
    document.documentElement.append(bar);
  }

  // A show-password toggle turns the field into type=text before the author types, so a
  // field first seen then would record its value. Marking every password field at start
  // and on each action (the capture listener sees the toggle click before the page flips
  // the type) keeps it CHANGE_ME.
  function markPasswords() {
    for (const el of document.querySelectorAll("input[type='password']")) state.pw.add(el);
  }

  async function handle(type, target) {
    if (!active || inBar(target)) return;
    markPasswords();
    const r = interpret(type, target, state);
    if (!r) return;
    const session = state;
    const reply = send({ type: 'runbook:recordStep', step: r.step, replaceLast: r.replaceLast, fragile: r.fragile });
    session.last = r.step;
    if (!active) return; // send() failed synchronously and stopped the recorder
    const s = r.step;
    const warn = r.fragile || (s.selector && document.querySelectorAll(s.selector).length !== 1);
    lastEl.textContent = (warn ? '⚠ ' : '') + describe(s);
    const res = await reply;
    // The session may have ended, or another begun, while the background answered.
    if (state === session && res && res.ok === true) showCount(res.count);
  }

  // Esc does not move focus, so a value half-typed into a p:autoComplete or a masked field
  // would never reach the focusout rule. Record it as leaving the field would, then end
  // the session.
  async function escapeKey() {
    if (state?.acDirty) await handle('focusout', state.acDirty);
    const field = document.activeElement;
    if (field && state?.entered.has(field)) await handle('focusout', field);
    return send({ type: 'runbook:recordStop' });
  }

  // Thin by design: trust check, our own bar, then the rules. Never prevents or stops the
  // event, so the page behaves exactly as it would without the recorder.
  function onEvent(e) {
    if (!e.isTrusted) return;
    if (e.type === 'keydown' && e.key === 'Escape') {
      escapeKey();
      return;
    }
    const target = e.target;
    if (inBar(target)) return;
    if (e.type === 'keydown') {
      if (e.key !== 'Enter' || !(target instanceof HTMLInputElement)) return;
      // Enter in a form makes the browser click the default button (implicit submission).
      // If a click is recorded within 50 ms it is the step; otherwise record the key.
      const before = state.last;
      later(50, () => {
        if (state.last === before) handle('enter', target);
      });
    } else if (e.type === 'focusout') {
      // Let the widget's own blur handler run first (p:autoComplete may rewrite the field).
      later(0, () => handle('focusout', target));
    } else {
      handle(e.type, target);
    }
  }

  function start(count) {
    if (active) {
      showCount(count);
      return;
    }
    active = true;
    state = { last: null, acDirty: null, pw: new WeakSet(), entered: new WeakMap() };
    markPasswords();
    typed = new WeakMap();
    drawBar(count);
    for (const t of TYPES) window.addEventListener(t, onEvent, true);
  }

  function stop() {
    if (!active) return;
    active = false;
    for (const t of TYPES) window.removeEventListener(t, onEvent, true);
    for (const id of timers) clearTimeout(id);
    timers.clear();
    bar.remove();
    bar = countEl = lastEl = null;
    state = null;
  }

  window.__runbookRecorder = {
    interpret, start, stop, handle, escapeKey,
    get active() { return active; },
  };
})();
