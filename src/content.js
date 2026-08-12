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

  async function executeStep(step) {
    const timeout = step.timeoutMs;

    switch (step.action) {
      case 'sleep': {
        await sleep(step.ms || 500);
        return { ok: true };
      }

      case 'waitFor': {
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
        // Like 'fill' but keystroke-driven, for widgets that only search on keyup
        // (p:autoComplete). Deliberately never blurs — forceSelection wipes the
        // value on blur when no suggestion has been picked yet.
        const el = await waitForSelector(step.selector, timeout);
        if (!el) return missing(step);
        el.focus();
        setNativeValue(el, '');
        for (const ch of String(step.value ?? '')) {
          setNativeValue(el, el.value + ch);
          el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ch }));
          el.dispatchEvent(new KeyboardEvent('keypress', { bubbles: true, key: ch }));
          el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: ch }));
          await sleep(30);
        }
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
