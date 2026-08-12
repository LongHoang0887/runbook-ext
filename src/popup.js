// Runbook — popup: lists flows matching the current tab's URL.

const flowsEl = document.getElementById('flows');
const statusEl = document.getElementById('status');
const stopEl = document.getElementById('stop');

let currentTab = null;

document.getElementById('openOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

const STALE_STATUS_MS = 10 * 60 * 1000;

function setStatus(cls, text) {
  statusEl.className = cls;
  statusEl.textContent = text;
}

// Render one status record from the background worker. Shared by the live broadcast and
// the record persisted in storage, so the same outcome shows whether the popup stayed
// open or is being reopened after the flow already finished.
function renderStatus(s) {
  if (s.state === 'running') {
    setStatus('running', `Step ${s.stepIndex + 1}/${s.total}: ${s.step.action} ${s.step.selector || ''}`);
  } else if (s.state === 'error') {
    setStatus('error', s.error || 'Failed');
  } else if (s.state === 'done') {
    setStatus('done', 'Done ✓');
  }
  stopEl.classList.toggle('visible', s.state === 'running');
}

function send(msg) {
  return chrome.runtime.sendMessage(msg);
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;
  if (!tab?.url || !/^https?:/.test(tab.url)) {
    flowsEl.innerHTML = '<div class="empty">This page can’t be autofilled (not an http/https page).</div>';
    return;
  }

  const { matches } = await send({ type: 'runbook:matchUrl', url: tab.url });

  if (!matches?.length) {
    flowsEl.innerHTML =
      '<div class="empty">No app configured for this URL.<br><br><a id="setupSite">Set this site up →</a></div>';
    // openOptionsPage() takes no parameters, so leave the origin in storage for the
    // options page to pick up and prefill a new app with.
    document.getElementById('setupSite').addEventListener('click', async () => {
      await chrome.storage.local.set({ pendingSetup: new URL(tab.url).origin + '/*' });
      chrome.runtime.openOptionsPage();
    });
    return;
  }

  flowsEl.innerHTML = '';
  for (const { app, appIndex } of matches) {
    const appDiv = document.createElement('div');
    appDiv.className = 'app';

    const nameDiv = document.createElement('div');
    nameDiv.className = 'app-name';
    nameDiv.textContent = app.name || `App ${appIndex + 1}`;
    appDiv.appendChild(nameDiv);

    (app.flows || []).forEach((flow, flowIndex) => {
      const btn = document.createElement('button');
      btn.className = 'flow';
      btn.textContent = flow.name || `Flow ${flowIndex + 1}`;
      if (flow.description) {
        const d = document.createElement('div');
        d.className = 'flow-desc';
        d.textContent = flow.description;
        btn.appendChild(d);
      }
      btn.addEventListener('click', () => start(tab, appIndex, flowIndex));
      appDiv.appendChild(btn);
    });

    flowsEl.appendChild(appDiv);
  }

  // Surface the outcome of a run that finished while the popup was closed.
  const { lastStatus } = await chrome.storage.local.get('lastStatus');
  if (lastStatus?.tabId === tab.id && Date.now() - lastStatus.at < STALE_STATUS_MS) {
    renderStatus(lastStatus);
  }
}

// Host access is optional and granted per origin, so ask for this tab's origin before
// running. chrome.permissions.request() only works from a user gesture in an extension page
// — never from the service worker — and an awaited call before it can invalidate the
// gesture, so this must be the first thing the click does. Chrome returns true without
// prompting when the origin is already granted, so there is no need to check first.
async function start(tab, appIndex, flowIndex) {
  const origin = new URL(tab.url).origin + '/*';
  let granted;
  try {
    granted = await chrome.permissions.request({ origins: [origin] });
  } catch (e) {
    setStatus('error', `Could not request access to ${new URL(tab.url).origin}: ${e.message}`);
    return;
  }
  if (!granted) {
    setStatus('error', `Runbook needs access to ${new URL(tab.url).origin} to run a flow there.`);
    return;
  }
  run(tab.id, appIndex, flowIndex);
}

async function run(tabId, appIndex, flowIndex) {
  document.querySelectorAll('button.flow').forEach((b) => (b.disabled = true));
  setStatus('running', 'Running…');
  let result;
  try {
    result = await send({ type: 'runbook:runFlow', tabId, appIndex, flowIndex });
  } catch {
    return; // message channel gone; the broadcast and stored record still carry the outcome
  }
  if (result?.ok) {
    setStatus('done', 'Done ✓');
  } else {
    setStatus('error', result?.error || 'Failed');
  }
  document.querySelectorAll('button.flow').forEach((b) => (b.disabled = false));
}

stopEl.addEventListener('click', () => {
  if (!currentTab) return;
  stopEl.disabled = true; // the run loop confirms via a status broadcast
  send({ type: 'runbook:cancelFlow', tabId: currentTab.id }).catch(() => {});
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== 'runbook:status') return;
  // Runs started from the options page broadcast too — only show this tab's.
  if (msg.tabId != null && msg.tabId !== currentTab?.id) return;
  renderStatus(msg);
  if (msg.state === 'error' || msg.state === 'done') {
    stopEl.disabled = false;
    document.querySelectorAll('button.flow').forEach((b) => (b.disabled = false));
  }
});

init();
