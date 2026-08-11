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

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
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
