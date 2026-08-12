// Runbook — background service worker: config access + flow runner.
// Runs flows step by step, surviving page navigations (re-injects content script).

const NAV_TIMEOUT_MS = 15000;

// ---------- config ----------

async function getConfig() {
  const { config } = await chrome.storage.local.get('config');
  if (config) return config;
  const seeded = await fetch(chrome.runtime.getURL('config.sample.json')).then((r) =>
    r.json()
  );
  await chrome.storage.local.set({ config: seeded });
  return seeded;
}

function patternToRegex(pattern) {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`);
}

function appsForUrl(config, url) {
  const result = [];
  (config.apps || []).forEach((app, appIndex) => {
    const patterns = app.urlPatterns || [];
    if (patterns.some((p) => patternToRegex(p).test(url))) {
      result.push({ app, appIndex });
    }
  });
  return result;
}

// ---------- content script plumbing ----------

async function ensureInjected(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'runbook:ping' });
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    } catch (err) {
      // Host access is optional and per-origin, so this is the expected failure when the
      // user has not granted it — or when a flow navigated to an origin they have not.
      throw new Error(
        `No access to this page, so the step could not run. Open the Runbook popup and ` +
        `allow access when prompted. (${err.message})`
      );
    }
  }
}

function sendStep(tabId, step) {
  return chrome.tabs.sendMessage(tabId, { type: 'runbook:step', step });
}

function waitForTabComplete(tabId, timeoutMs = NAV_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error('Timed out waiting for page load'));
    }, timeoutMs);

    function listener(updatedTabId, info) {
      if (updatedTabId === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(listener);
        clearTimeout(timer);
        resolve();
      }
    }

    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === 'complete') {
        // Might already be loaded; still listen briefly in case a nav just started.
        setTimeout(() => {
          chrome.tabs.get(tabId).then((t) => {
            if (t.status === 'complete') {
              chrome.tabs.onUpdated.removeListener(listener);
              clearTimeout(timer);
              resolve();
            }
          });
        }, 300);
      }
    });

    chrome.tabs.onUpdated.addListener(listener);
  });
}

// ---------- element picker ----------

// Injected into the target page and run there, so it must be entirely self-contained —
// it cannot close over anything in this worker. Resolves with the chosen selector.
function runPicker() {
  return new Promise((resolve) => {
    if (window.__runbookPicking) return resolve({ ok: false, error: 'Already picking on this page.' });
    window.__runbookPicking = true;

    const AUTO = /^j_id/i; // JSF auto-generated ids are unstable across deployments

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

    // Ordered best-first. Suffix matching on the id tail is what survives the surrounding
    // JSF container being renamed between deployments.
    function candidates(el) {
      const out = [];
      const id = el.id || '';
      if (id) {
        const t = tail(id);
        if (id.includes(':') && t && !AUTO.test(t)) out.push(`[id$=':${t}']`);
        if (!id.includes(':') && !AUTO.test(id)) out.push('#' + CSS.escape(id));
        out.push(`[id='${id}']`);
      }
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

    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #2f6fdb;' +
      'background:rgba(47,111,219,.14);border-radius:2px;';
    const tip = document.createElement('div');
    tip.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;background:#12305e;color:#fff;' +
      'font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;padding:4px 7px;border-radius:4px;' +
      'max-width:70vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
      'box-shadow:0 2px 8px rgba(0,0,0,.3);';
    tip.textContent = 'Click an element — Esc to cancel';
    const prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';
    document.documentElement.append(box, tip);

    let current = null;

    function place(el) {
      const r = el.getBoundingClientRect();
      box.style.left = r.left + 'px';
      box.style.top = r.top + 'px';
      box.style.width = r.width + 'px';
      box.style.height = r.height + 'px';
      tip.textContent = best(el);
      const below = r.bottom + 6;
      tip.style.left = Math.max(4, Math.min(r.left, window.innerWidth - tip.offsetWidth - 8)) + 'px';
      tip.style.top = (below + tip.offsetHeight > window.innerHeight ? Math.max(4, r.top - tip.offsetHeight - 6) : below) + 'px';
    }

    function onMove(e) {
      // the overlay is pointer-events:none, so the real element is still the event target
      const el = e.target;
      if (!el || el === box || el === tip || el.nodeType !== 1) return;
      current = el;
      place(el);
    }

    function cleanup() {
      window.__runbookPicking = false;
      document.documentElement.style.cursor = prevCursor;
      box.remove();
      tip.remove();
      removeEventListener('mousemove', onMove, true);
      removeEventListener('click', onClick, true);
      removeEventListener('keydown', onKey, true);
      removeEventListener('scroll', onScroll, true);
    }

    function onClick(e) {
      // swallow it so the page does not act on the pick
      e.preventDefault();
      e.stopImmediatePropagation();
      const el = current || e.target;
      const selector = best(el);
      cleanup();
      resolve({ ok: true, selector, tag: el.tagName.toLowerCase() });
    }

    function onKey(e) {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cleanup();
      resolve({ ok: false, cancelled: true });
    }

    function onScroll() {
      if (current) place(current);
    }

    addEventListener('mousemove', onMove, true);
    addEventListener('click', onClick, true);
    addEventListener('keydown', onKey, true);
    addEventListener('scroll', onScroll, true);
  });
}

async function pickElement(urlPatterns, fromTabId) {
  const tabs = await chrome.tabs.query({});
  const target = tabs.find(
    (t) => t.url && /^https?:/.test(t.url) && (urlPatterns || []).some((p) => patternToRegex(p).test(t.url))
  );
  if (!target) {
    return {
      ok: false,
      error: "No open tab matches this app's URL patterns. Open the app in a tab, then pick again.",
    };
  }

  const origin = new URL(target.url).origin;
  if (!(await chrome.permissions.contains({ origins: [origin + '/*'] }))) {
    return { ok: false, error: `Runbook has no access to ${origin}. Allow it when prompted, then pick again.` };
  }

  // Bring the app tab forward so the user can actually click something in it.
  await chrome.tabs.update(target.id, { active: true });
  if (target.windowId != null) {
    try {
      await chrome.windows.update(target.windowId, { focused: true });
    } catch {
      /* window may be gone; the tab update above is what matters */
    }
  }

  let result;
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: target.id }, func: runPicker });
    result = r?.result;
  } catch (err) {
    result = { ok: false, error: `Could not start the picker on that page: ${err.message}` };
  }

  // Hand focus back to the options page regardless of outcome.
  if (fromTabId != null) {
    try {
      await chrome.tabs.update(fromTabId, { active: true });
    } catch {
      /* the options tab may have been closed while picking */
    }
  }
  return result || { ok: false, error: 'The picker returned nothing.' };
}

// ---------- flow runner ----------

const runningTabs = new Set();

function report(status) {
  // Persist as well as broadcast: the popup is destroyed as soon as it loses focus, so
  // a flow that fails after the user looks away would otherwise fail invisibly.
  chrome.storage.local
    .set({ lastStatus: { ...status, at: Date.now() } })
    .catch(() => {});
  chrome.runtime.sendMessage({ type: 'runbook:status', ...status }).catch(() => {});
}

async function runFlow(tabId, appIndex, flowIndex) {
  if (runningTabs.has(tabId)) {
    return { ok: false, error: 'A flow is already running in this tab.' };
  }
  runningTabs.add(tabId);
  try {
    const config = await getConfig();
    const flow = config.apps?.[appIndex]?.flows?.[flowIndex];
    if (!flow) return { ok: false, error: 'Flow not found — config changed?' };

    const steps = flow.steps || [];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      report({ tabId, stepIndex: i, total: steps.length, step, state: 'running' });

      if (step.action === 'waitForNavigation') {
        await waitForTabComplete(tabId, step.timeoutMs);
        continue;
      }

      await ensureInjected(tabId);

      let result;
      try {
        result = await sendStep(tabId, step);
      } catch {
        // Message channel died — page probably navigated. Wait, re-inject, retry once.
        await waitForTabComplete(tabId);
        await ensureInjected(tabId);
        result = await sendStep(tabId, step);
      }

      if (!result?.ok) {
        const error = `Step ${i + 1} (${step.action} ${step.selector || ''}): ${
          result?.error || 'failed'
        }`;
        report({ tabId, stepIndex: i, total: steps.length, state: 'error', error });
        return { ok: false, error };
      }
    }

    report({ tabId, state: 'done', total: steps.length });
    return { ok: true };
  } catch (err) {
    const error = String(err?.message || err);
    report({ tabId, state: 'error', error });
    return { ok: false, error };
  } finally {
    runningTabs.delete(tabId);
  }
}

// ---------- message API for popup/options ----------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case 'runbook:pickElement':
        sendResponse(await pickElement(msg.urlPatterns, sender.tab?.id));
        break;
      case 'runbook:getConfig':
        sendResponse({ ok: true, config: await getConfig() });
        break;
      case 'runbook:setConfig':
        await chrome.storage.local.set({ config: msg.config });
        sendResponse({ ok: true });
        break;
      case 'runbook:matchUrl': {
        const config = await getConfig();
        sendResponse({ ok: true, matches: appsForUrl(config, msg.url) });
        break;
      }
      case 'runbook:runFlow':
        sendResponse(await runFlow(msg.tabId, msg.appIndex, msg.flowIndex));
        break;
      default:
        return; // not ours; no response
    }
  })();
  return true; // async sendResponse
});
