// Runbook — content script step executor.
// Injected on demand by the background service worker; executes one step per message.
(() => {
  if (window.__runbookInjected) return;
  window.__runbookInjected = true;

  const DEFAULT_TIMEOUT_MS = 5000;
  const POLL_INTERVAL_MS = 100;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function pollFor(fn, timeoutMs) {
    const deadline = Date.now() + (timeoutMs || DEFAULT_TIMEOUT_MS);
    for (;;) {
      const el = fn();
      if (el) return el;
      if (Date.now() > deadline) return null;
      await sleep(POLL_INTERVAL_MS);
    }
  }

  function waitForSelector(selector, timeoutMs) {
    return pollFor(() => document.querySelector(selector), timeoutMs);
  }

  function isVisible(el) {
    return el.getClientRects().length > 0;
  }

  function normText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  // Find a clickable element by its visible text.
  function findByText(selector, text, match) {
    const wanted = normText(text);
    const candidates = document.querySelectorAll(
      selector || "button, a, input[type='button'], input[type='submit'], .ui-button, [role='button']"
    );
    for (const el of candidates) {
      const label =
        el instanceof HTMLInputElement ? normText(el.value) : normText(el.textContent);
      const hit = match === 'contains' ? label.includes(wanted) : label === wanted;
      if (hit && isVisible(el)) return el;
    }
    return null;
  }

  // Find the <label> of a radio option by group name suffix + label text.
  function findRadioLabel(group, labelText) {
    const wanted = normText(labelText);
    for (const input of document.querySelectorAll("input[type='radio']")) {
      const name = input.name || '';
      if (!(name === group || name.endsWith(':' + group))) continue;
      const label = input.id
        ? document.querySelector(`label[for='${CSS.escape(input.id)}']`)
        : null;
      if (label && normText(label.textContent) === wanted) return label;
    }
    return null;
  }

  // Set a value the way frameworks (React/Angular/JSF+ajax) can observe.
  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) {
      setter.call(el, value);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function fireMouse(el, type) {
    el.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, view: window })
    );
  }

  // Keystroke-driven input for widgets that only react to key events (p:autoComplete).
  // Never blurs — forceSelection wipes the value on blur before a suggestion is picked.
  async function typeInto(el, value) {
    el.focus();
    setNativeValue(el, '');
    for (const ch of String(value ?? '')) {
      setNativeValue(el, el.value + ch);
      el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ch }));
      el.dispatchEvent(new KeyboardEvent('keypress', { bubbles: true, key: ch }));
      el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ch }));
      await sleep(30);
    }
  }

  async function executeStep(step) {
    const timeout = step.timeoutMs;

    switch (step.action) {
      case 'sleep': {
        await sleep(step.ms || 500);
        return { ok: true };
      }

      case 'waitFor': {
        // `gone: true` inverts the wait: until nothing (visible) matches any more.
        // For ajax overlays and spinners (.ui-blockui) that a plain sleep only guesses at.
        if (step.gone) {
          const cleared = await pollFor(() => {
            const found = document.querySelector(step.selector);
            return !found || (step.visible && !isVisible(found)) ? true : null;
          }, timeout);
          if (!cleared) return { ok: false, error: `waitFor gone timed out: ${step.selector}` };
          return { ok: true };
        }
        // `visible: true` waits for the element to be rendered, not merely present.
        // Needed when a framework keeps every tab/panel in the DOM at once (PrimeFaces
        // TabView): existence is true from the start, so it proves nothing, and an ajax
        // re-render will discard anything written before the panel becomes visible.
        const el = step.visible
          ? await pollFor(() => {
              const found = document.querySelector(step.selector);
              return found && isVisible(found) ? found : null;
            }, timeout)
          : await waitForSelector(step.selector, timeout);
        if (!el) return { ok: false, error: `waitFor timed out: ${step.selector}` };
        return { ok: true };
      }

      case 'fill': {
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        el.focus();
        setNativeValue(el, String(step.value ?? ''));
        el.dispatchEvent(new Event('blur', { bubbles: true }));
        return { ok: true };
      }

      case 'type': {
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        await typeInto(el, step.value);
        return { ok: true };
      }

      case 'autoComplete': {
        // The whole p:autoComplete recipe in one step: type (no blur), wait for the
        // suggestion list, click the first suggestion — or the one matching `pick`.
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        await typeInto(el, step.value);
        const wanted = normText(step.pick);
        const item = await pollFor(() => {
          const items = [...document.querySelectorAll('li.ui-autocomplete-item')].filter(isVisible);
          if (!wanted) return items[0] || null;
          return items.find((li) => normText(li.textContent).includes(wanted)) || null;
        }, timeout);
        if (!item) {
          if (step.optional) return { ok: true, skipped: true };
          return {
            ok: false,
            error: `No suggestion${step.pick ? ` "${step.pick}"` : ''} appeared for: ${step.value}`,
          };
        }
        clickEl(item);
        return { ok: true };
      }

      case 'select': {
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        if (el instanceof HTMLSelectElement) {
          el.value = String(step.value ?? '');
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true };
        }
        return { ok: false, error: `select target is not a <select>: ${step.selector}` };
      }

      case 'selectOne': {
        // The p:selectOneMenu recipe in one step: open the widget, click the item by
        // its label. Also handles a native <select> by option text, so one action
        // covers both kinds of dropdown.
        const root = await waitForSelector(step.selector, timeout);
        if (!root) return missing(step);
        const wanted = normText(step.label);
        if (root instanceof HTMLSelectElement) {
          const opt = [...root.options].find((o) => normText(o.textContent) === wanted);
          if (!opt) {
            if (step.optional) return { ok: true, skipped: true };
            return { ok: false, error: `No option "${step.label}" in: ${step.selector}` };
          }
          root.value = opt.value;
          root.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true };
        }
        clickEl(root); // the panel is built lazily on first open
        const item = await pollFor(() => {
          for (const li of document.querySelectorAll('.ui-selectonemenu-panel li')) {
            if (!isVisible(li)) continue;
            if (normText(li.getAttribute('data-label')) === wanted || normText(li.textContent) === wanted) return li;
          }
          return null;
        }, timeout);
        if (!item) {
          if (step.optional) return { ok: true, skipped: true };
          return { ok: false, error: `No option "${step.label}" in: ${step.selector}` };
        }
        clickEl(item);
        return { ok: true };
      }

      case 'check':
      case 'uncheck': {
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        const want = step.action === 'check';
        if (el.checked !== want) el.click();
        return { ok: true };
      }

      case 'click': {
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        clickEl(el);
        return { ok: true };
      }

      case 'clickByText': {
        const el = await pollFor(
          () => findByText(step.selector, step.text, step.match),
          timeout
        );
        if (!el) {
          if (step.optional) return { ok: true, skipped: true };
          return { ok: false, error: `No visible element with text: ${step.text}` };
        }
        clickEl(el);
        return { ok: true };
      }

      case 'radioByLabel': {
        const label = await pollFor(
          () => findRadioLabel(step.group, step.label),
          timeout
        );
        if (!label) {
          if (step.optional) return { ok: true, skipped: true };
          return {
            ok: false,
            error: `No radio option "${step.label}" in group: ${step.group}`,
          };
        }
        clickEl(label);
        return { ok: true };
      }

      case 'hover': {
        // For menus that open on mouseenter (PrimeFaces menubar, tiered menus).
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        el.scrollIntoView({ block: 'center' });
        fireMouse(el, 'mouseover');
        fireMouse(el, 'mouseenter');
        fireMouse(el, 'mousemove');
        return { ok: true };
      }

      case 'pressKey': {
        // Synthetic keys reach the app's own handlers (JSF/Angular listeners), not
        // native browser behaviour — an untrusted Enter won't submit a form by itself.
        const el = step.selector
          ? await waitForSelector(step.selector, timeout)
          : document.activeElement || document.body;
        if (!el) return missing(step);
        const opts = { bubbles: true, cancelable: true, key: String(step.key || 'Enter') };
        el.dispatchEvent(new KeyboardEvent('keydown', opts));
        el.dispatchEvent(new KeyboardEvent('keypress', opts));
        el.dispatchEvent(new KeyboardEvent('keyup', opts));
        return { ok: true };
      }

      case 'expectText': {
        // Assertion step: fail the flow if the expected text is not on screen.
        const wanted = normText(step.text);
        if (!step.selector) {
          const hit = await pollFor(
            () => (normText(document.body.innerText).includes(wanted) ? true : null),
            timeout
          );
          if (hit) return { ok: true };
          if (step.optional) return { ok: true, skipped: true };
          return { ok: false, error: `Text not found on page: ${step.text}` };
        }
        let last = null;
        const hit = await pollFor(() => {
          const n = document.querySelector(step.selector);
          if (!n) return null;
          last = n.textContent;
          const t = normText(last);
          return (step.match === 'contains' ? t.includes(wanted) : t === wanted) ? n : null;
        }, timeout);
        if (hit) return { ok: true };
        if (step.optional) return { ok: true, skipped: true };
        return {
          ok: false,
          error:
            last == null
              ? `Element not found: ${step.selector}`
              : `Expected "${step.text}", found "${String(last).replace(/\s+/g, ' ').trim().slice(0, 120)}"`,
        };
      }

      case 'setText': {
        // For contenteditable or rich-text hosts.
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        el.focus();
        el.textContent = String(step.value ?? '');
        el.dispatchEvent(new InputEvent('input', { bubbles: true }));
        return { ok: true };
      }

      default:
        return { ok: false, error: `Unknown action: ${step.action}` };
    }

    function clickEl(el) {
      el.scrollIntoView({ block: 'center' });
      fireMouse(el, 'mousedown');
      fireMouse(el, 'mouseup');
      el.click();
    }

    function missing(s) {
      if (s.optional) return { ok: true, skipped: true };
      return { ok: false, error: `Element not found: ${s.selector}` };
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === 'runbook:ping') {
      sendResponse({ ok: true });
      return false;
    }
    if (msg?.type === 'runbook:step') {
      executeStep(msg.step)
        .then(sendResponse)
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true; // async response
    }
    return false;
  });
})();
