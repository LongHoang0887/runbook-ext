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
      await chrome.scripting.executeScript({ target: { tabId }, files: ['selectors.js', 'content.js'] });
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
// it cannot close over anything in this worker. The selector ranking comes from
// selectors.js, injected into the page just before. Resolves with the chosen selector.
function runPicker() {
  const { unique, best, snap } = window.__runbookSel;
  return new Promise((resolve) => {
    if (window.__runbookPicking) return resolve({ ok: false, error: 'Already picking on this page.' });
    window.__runbookPicking = true;

    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;border:2px solid #2f6fdb;' +
      'background:rgba(47,111,219,.14);border-radius:2px;';
    const tip = document.createElement('div');
    tip.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;background:#12305e;color:#fff;' +
      'font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;padding:4px 7px;border-radius:4px;' +
      'max-width:70vw;box-shadow:0 2px 8px rgba(0,0,0,.3);';
    const tipSel = document.createElement('div');
    tipSel.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    tipSel.textContent = 'Hover an element — Esc to cancel';
    const tipHint = document.createElement('div');
    tipHint.style.cssText = 'opacity:.75;font-size:10px;margin-top:2px;white-space:nowrap;';
    tip.append(tipSel, tipHint);
    const prevCursor = document.documentElement.style.cursor;
    document.documentElement.style.cursor = 'crosshair';
    document.documentElement.append(box, tip);

    let current = null;
    let chain = []; // hovered leaf first, then its ancestors
    let idx = 0; // position of `current` within `chain`

    function place(el) {
      const r = el.getBoundingClientRect();
      box.style.left = r.left + 'px';
      box.style.top = r.top + 'px';
      box.style.width = r.width + 'px';
      box.style.height = r.height + 'px';
      const sel = best(el);
      const ok = unique(sel, el);
      tipSel.textContent = (ok ? '' : '⚠ not unique  ') + sel;
      tip.style.background = ok ? '#12305e' : '#7a4712';
      tipHint.textContent = `<${el.tagName.toLowerCase()}>  ·  ↑ parent  ↓ child  ·  click/Enter select  ·  Esc cancel`;
      const below = r.bottom + 6;
      tip.style.left = Math.max(4, Math.min(r.left, window.innerWidth - tip.offsetWidth - 8)) + 'px';
      tip.style.top = (below + tip.offsetHeight > window.innerHeight ? Math.max(4, r.top - tip.offsetHeight - 6) : below) + 'px';
    }

    function onMove(e) {
      // the overlay is pointer-events:none, so the real element is still the event target
      const el = e.target;
      if (!el || el === box || el === tip || el.nodeType !== 1) return;
      if (chain[0] === el) return; // same leaf — keep any ↑/↓ adjustment
      chain = [];
      for (let n = el; n && n.nodeType === 1 && n !== document.body && n !== document.documentElement && chain.length < 12; n = n.parentElement) {
        chain.push(n);
      }
      if (!chain.length) return;
      idx = snap(chain);
      current = chain[idx];
      place(current);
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

    function confirm(el) {
      const selector = best(el);
      cleanup();
      resolve({ ok: true, selector, tag: el.tagName.toLowerCase() });
    }

    function onClick(e) {
      // swallow it so the page does not act on the pick
      e.preventDefault();
      e.stopImmediatePropagation();
      confirm(current || e.target);
    }

    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        cleanup();
        resolve({ ok: false, cancelled: true });
        return;
      }
      if (e.key === 'Enter' && current) {
        e.preventDefault();
        e.stopImmediatePropagation();
        confirm(current);
        return;
      }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && chain.length) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === 'ArrowUp' && idx < chain.length - 1) idx++;
        else if (e.key === 'ArrowDown' && idx > 0) idx--;
        current = chain[idx];
        place(current);
      }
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

async function findAppTab(urlPatterns) {
  const tabs = await chrome.tabs.query({});
  return tabs.find(
    (t) => t.url && /^https?:/.test(t.url) && (urlPatterns || []).some((p) => patternToRegex(p).test(t.url))
  );
}

async function pickElement(urlPatterns, fromTabId) {
  const target = await findAppTab(urlPatterns);
  if (!target) {
    return {
      ok: false,
      error: "No open tab matches this app's URL patterns. Open the app in a tab, then pick again.",
    };
  }
  const busy = await recordingBlocks(target.id);
  if (busy) return busy;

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
    await chrome.scripting.executeScript({ target: { tabId: target.id }, files: ['selectors.js'] });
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
const cancelledTabs = new Set(); // tabs whose running flow should stop before its next step

// Inline `runFlow` steps by flow name, so login/setup flows are written once and reused.
// Depth-limited and cycle-checked; the runner then sees one flat list, which also keeps
// the "step i of n" progress accurate.
function expandSteps(steps, flows, stack = []) {
  const out = [];
  for (const step of steps || []) {
    if (step?.action !== 'runFlow') {
      out.push(step);
      continue;
    }
    const name = step.flow;
    if (stack.includes(name)) throw new Error(`runFlow cycle: ${[...stack, name].join(' → ')}`);
    if (stack.length >= 3) throw new Error('runFlow nested deeper than 3 levels');
    const sub = (flows || []).find((f) => f.name === name);
    if (!sub) throw new Error(`runFlow: no flow named "${name}" in this app`);
    out.push(...expandSteps(sub.steps, flows, [...stack, name]));
  }
  return out;
}

// {{rand}} and {{today±N[:format]}} in step strings, resolved once per run — the same
// {{rand}} in a fill and a later expectText refers to the same value.
function templateContext() {
  return { rand: Math.random().toString(36).slice(2, 8) };
}

function formatDate(d, fmt) {
  const p = (n) => String(n).padStart(2, '0');
  return fmt.replace(/yyyy/g, String(d.getFullYear())).replace(/MM/g, p(d.getMonth() + 1)).replace(/dd/g, p(d.getDate()));
}

function applyTemplates(step, ctx) {
  const out = {};
  for (const [k, v] of Object.entries(step)) {
    out[k] =
      k !== 'action' && typeof v === 'string'
        ? v.replace(/\{\{(.+?)\}\}/g, (whole, expr) => {
            expr = expr.trim();
            if (expr === 'rand') return ctx.rand;
            const m = /^today([+-]\d+)?(?::(.+))?$/.exec(expr);
            if (m) {
              const d = new Date();
              if (m[1]) d.setDate(d.getDate() + Number(m[1]));
              return formatDate(d, m[2] || 'yyyy-MM-dd');
            }
            return whole; // unknown token — leave it visible rather than eat it
          })
        : v;
  }
  return out;
}

function report(status) {
  // Persist as well as broadcast: the popup is destroyed as soon as it loses focus, so
  // a flow that fails after the user looks away would otherwise fail invisibly.
  chrome.storage.local
    .set({ lastStatus: { ...status, at: Date.now() } })
    .catch(() => {});
  chrome.runtime.sendMessage({ type: 'runbook:status', ...status }).catch(() => {});
}

async function runFlow(tabId, appIndex, flowIndex) {
  const config = await getConfig();
  const app = config.apps?.[appIndex];
  const flow = app?.flows?.[flowIndex];
  if (!flow) return { ok: false, error: 'Flow not found — config changed?' };
  let steps;
  try {
    steps = expandSteps(flow.steps || [], app.flows);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
  return guardedRun(tabId, steps);
}

// Run a flow in whichever open tab matches the app's URL patterns — the options page's
// "Run" button. The flow object comes from the caller, so unsaved edits run as edited;
// `flows` is the app's full list, for resolving runFlow steps against the edited state.
async function runFlowInApp(urlPatterns, flow, flows) {
  let steps;
  try {
    steps = expandSteps(flow?.steps || [], flows);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
  const target = await findAppTab(urlPatterns);
  if (!target) {
    return {
      ok: false,
      error: "No open tab matches this app's URL patterns. Open the app in a tab, then run again.",
    };
  }
  const origin = new URL(target.url).origin;
  if (!(await chrome.permissions.contains({ origins: [origin + '/*'] }))) {
    return { ok: false, error: `Runbook has no access to ${origin}. Allow it when prompted, then run again.` };
  }
  // Bring the app forward so the user can watch the flow run.
  await chrome.tabs.update(target.id, { active: true });
  if (target.windowId != null) {
    try {
      await chrome.windows.update(target.windowId, { focused: true });
    } catch {
      /* window may be gone; the tab update above is what matters */
    }
  }
  return guardedRun(target.id, steps);
}

async function guardedRun(tabId, steps) {
  // A replay would add waitForNavigation steps the author never performed.
  const busy = await recordingBlocks(tabId);
  if (busy) return busy;
  if (runningTabs.has(tabId)) {
    return { ok: false, error: 'A flow is already running in this tab.' };
  }
  runningTabs.add(tabId);
  const tpl = templateContext();
  try {
    for (let i = 0; i < steps.length; i++) {
      if (cancelledTabs.has(tabId)) {
        const error = 'Stopped.';
        report({ tabId, stepIndex: i, total: steps.length, state: 'error', error });
        return { ok: false, error };
      }
      const step = applyTemplates(steps[i], tpl);
      report({ tabId, stepIndex: i, total: steps.length, step, state: 'running' });

      if (step.action === 'waitForNavigation') {
        await waitForTabComplete(tabId, step.timeoutMs);
        continue;
      }

      if (step.action === 'goto') {
        if (!/^https?:/.test(step.url || '')) {
          const error = `Step ${i + 1} (goto): needs an http(s) url`;
          report({ tabId, stepIndex: i, total: steps.length, state: 'error', error });
          return { ok: false, error };
        }
        await chrome.tabs.update(tabId, { url: step.url });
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
    cancelledTabs.delete(tabId);
  }
}

// ---------- recording ----------

// The worker is suspended between the author's actions, so the session lives in
// chrome.storage.session, not in a variable. Every access goes through one promise chain:
// two recordStep messages a few ms apart would otherwise read the same steps, and the
// second write would drop the first step. `fn(session)` returns the session to store, or
// undefined for no change. It must not call withRecording itself: that would wait on its
// own place in the chain forever.
let recordingQueue = Promise.resolve();

function withRecording(fn) {
  const run = recordingQueue.then(async () => {
    const { recording } = await chrome.storage.session.get('recording');
    const next = await fn(recording);
    if (next !== undefined) await chrome.storage.session.set({ recording: next });
  });
  recordingQueue = run.catch(() => {}); // one failed access must not stall the rest
  return run;
}

async function recordingBlocks(tabId) {
  let blocked = false;
  await withRecording((s) => {
    blocked = s?.state === 'recording' && s.tabId === tabId;
  });
  return blocked ? { ok: false, error: 'A recording is in progress in this tab. Stop it first.' } : null;
}

async function injectRecorder(tabId, count) {
  await chrome.scripting.executeScript({ target: { tabId }, files: ['selectors.js', 'recorder.js'] });
  await chrome.scripting.executeScript({
    target: { tabId },
    func: (n) => window.__runbookRecorder.start(n),
    args: [count],
  });
}

async function recordStart(urlPatterns, appIndex, flowIndex, flowName, fromTabId) {
  let result;
  // Checks, store and injection all hold the queue, so a page load that completes
  // meanwhile is handled after the recorder is in place and not injected twice.
  await withRecording(async (session) => {
    if (session?.state === 'recording') {
      result = { ok: false, error: 'A recording is already in progress.' };
      return;
    }
    // The editor removes a `done` session once it has added the steps. One that still holds
    // steps was not added (its JSON did not parse, say), and a new start would drop them.
    // A `done` session with no steps is overwritten.
    if (session?.state === 'done' && session.steps?.length) {
      result = {
        ok: false,
        error: 'A finished recording has not been added to its flow yet. Open the Editor tab, fix the JSON if needed, then record again.',
      };
      return;
    }
    const target = await findAppTab(urlPatterns);
    if (!target) {
      result = {
        ok: false,
        error: "No open tab matches this app's URL patterns. Open the app in a tab, then record again.",
      };
      return;
    }
    const origin = new URL(target.url).origin;
    if (!(await chrome.permissions.contains({ origins: [origin + '/*'] }))) {
      result = { ok: false, error: `Runbook has no access to ${origin}. Allow it when prompted, then record again.` };
      return;
    }
    if (runningTabs.has(target.id)) {
      result = { ok: false, error: 'A flow is running in that tab. Wait for it to finish, then record.' };
      return;
    }

    await chrome.storage.session.set({
      recording: { state: 'recording', tabId: target.id, fromTabId, appIndex, flowIndex, flowName, steps: [], fragile: [] },
    });
    // Bring the app tab forward so the author can start working in it.
    await chrome.tabs.update(target.id, { active: true });
    if (target.windowId != null) {
      try {
        await chrome.windows.update(target.windowId, { focused: true });
      } catch {
        /* window may be gone; the tab update above is what matters */
      }
    }
    try {
      await injectRecorder(target.id, 0);
    } catch (err) {
      await chrome.storage.session.remove('recording');
      result = { ok: false, error: `Runbook could not attach to that page, so recording did not start. (${err.message})` };
      return;
    }
    result = { ok: true };
  });
  return result;
}

async function recordStep(msg, tabId) {
  let result = { ok: false };
  await withRecording((s) => {
    if (s?.state !== 'recording' || s.tabId !== tabId) return;
    const steps = [...s.steps];
    const last = steps[steps.length - 1];
    // The recorder asks to replace a field it is still typing into, or a p:autoComplete's
    // `type` with the suggestion pick that followed it; only honour that when the stored last
    // step really is that field, or a different step would be lost.
    const replace =
      msg.replaceLast &&
      last &&
      last.selector === msg.step.selector &&
      (last.action === msg.step.action || (last.action === 'type' && msg.step.action === 'autoComplete'));
    const index = replace ? steps.length - 1 : steps.length;
    steps[index] = msg.step;
    const fragile = s.fragile.filter((i) => i !== index);
    if (msg.fragile) fragile.push(index);
    result = { ok: true, count: steps.length };
    return { ...s, steps, fragile };
  });
  return result;
}

// Safe with no session or a finished one: it then changes nothing.
async function finishRecording(error) {
  let ended = null;
  await withRecording((s) => {
    if (s?.state !== 'recording') return;
    ended = s;
    return error ? { ...s, state: 'done', error } : { ...s, state: 'done' };
  });
  if (!ended) return;
  // The bar's Stop button only sends recordStop, so the page-side teardown happens here.
  try {
    await chrome.scripting.executeScript({
      target: { tabId: ended.tabId },
      func: () => window.__runbookRecorder?.stop(),
    });
  } catch {
    /* the tab may be gone or on a page we cannot reach */
  }
  if (ended.fromTabId != null) {
    try {
      await chrome.tabs.update(ended.fromTabId, { active: true });
    } catch {
      /* the options tab may have been closed while recording */
    }
  }
}

// Registered at top level so a page load or a closed tab wakes a suspended worker.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  let failure = null;
  await withRecording(async (s) => {
    if (s?.state !== 'recording' || s.tabId !== tabId) return;
    try {
      // `complete` also fires without a new document (hash change, some ajax); a live
      // recorder means the page did not change, so there is nothing to record or inject.
      const [probe] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => window.__runbookRecorder?.active === true,
      });
      if (probe?.result === true) return;
      const steps =
        s.steps[s.steps.length - 1]?.action === 'waitForNavigation' ? s.steps : [...s.steps, { action: 'waitForNavigation' }];
      await injectRecorder(tabId, steps.length);
      return { ...s, steps };
    } catch (err) {
      failure = err;
    }
  });
  if (failure) {
    await finishRecording(`Recording stopped: Runbook could not attach to the new page. (${failure.message})`);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  let recorded = false;
  await withRecording((s) => {
    recorded = s?.state === 'recording' && s.tabId === tabId;
  });
  if (recorded) await finishRecording('The recorded tab was closed.');
});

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
      case 'runbook:runFlowInApp':
        sendResponse(await runFlowInApp(msg.urlPatterns, msg.flow, msg.flows));
        break;
      case 'runbook:cancelFlow':
        if (msg.tabId != null && runningTabs.has(msg.tabId)) cancelledTabs.add(msg.tabId);
        sendResponse({ ok: true });
        break;
      // The recording cases always answer: the recorder treats an unanswered or rejected
      // message as fatal and tears itself down.
      case 'runbook:recordStart':
        try {
          sendResponse(await recordStart(msg.urlPatterns, msg.appIndex, msg.flowIndex, msg.flowName, sender.tab?.id));
        } catch (err) {
          sendResponse({ ok: false, error: String(err?.message || err) });
        }
        break;
      case 'runbook:recordStep':
        try {
          sendResponse(await recordStep(msg, sender.tab?.id));
        } catch {
          sendResponse({ ok: false });
        }
        break;
      case 'runbook:recordStop':
        try {
          await finishRecording();
        } catch {
          /* answer anyway */
        }
        sendResponse({ ok: true });
        break;
      default:
        return; // not ours; no response
    }
  })();
  return true; // async sendResponse
});
