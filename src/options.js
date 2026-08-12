// Runbook — options page: edit config JSON, import/export.

const editor = document.getElementById('editor');
const msg = document.getElementById('msg');
const saveBtn = document.getElementById('save');

let sayTimer = null;

function say(cls, text) {
  clearTimeout(sayTimer);
  msg.className = cls;
  msg.textContent = text;
  if (cls === 'ok') {
    sayTimer = setTimeout(() => {
      msg.className = '';
      msg.textContent = '';
    }, 2500);
  }
}

function validate(text) {
  const config = JSON.parse(text); // throws on bad JSON
  if (!Array.isArray(config.apps)) throw new Error('Top-level "apps" must be an array.');
  config.apps.forEach((app, i) => {
    if (!Array.isArray(app.urlPatterns) || !app.urlPatterns.length)
      throw new Error(`apps[${i}] needs a non-empty "urlPatterns" array.`);
    if (!Array.isArray(app.flows))
      throw new Error(`apps[${i}] needs a "flows" array.`);
    app.flows.forEach((flow, j) => {
      if (!Array.isArray(flow.steps))
        throw new Error(`apps[${i}].flows[${j}] needs a "steps" array.`);
    });
  });
  return config;
}

// Assigning .value fires no input event, so the syntax-highlight layer behind the editor
// would keep showing the previous text. Every programmatic write goes through here.
function setEditorValue(text) {
  editor.value = text;
  editor.dispatchEvent(new Event('input'));
}

// ---------- unsaved-changes guard ----------

// null until the stored config has loaded, so a slow load never counts as "dirty".
let savedText = null;

function isDirty() {
  return savedText !== null && editor.value !== savedText;
}

function updateDirty() {
  saveBtn.classList.toggle('dirty', isDirty());
}

editor.addEventListener('input', updateDirty);

window.addEventListener('beforeunload', (e) => {
  if (isDirty()) e.preventDefault();
});

// ---------- "Set this site up" handoff from the popup ----------

// The popup can't pass parameters to openOptionsPage(), so it leaves the origin pattern
// in storage. Consumed on load, and via onChanged when this page is already open.
async function applyPendingSetup(pattern) {
  await chrome.storage.local.remove('pendingSetup');
  let config;
  try {
    config = JSON.parse(editor.value);
  } catch {
    return; // the editor holds broken JSON; don't make it worse
  }
  if (!Array.isArray(config.apps)) config.apps = [];
  let host = 'New app';
  try {
    host = new URL(pattern.slice(0, -1)).host; // "https://x/*" → "https://x/"
  } catch {
    /* keep the placeholder name */
  }
  config.apps.push({ name: host, urlPatterns: [pattern], flows: [] });
  window.__runbookSelectApp = config.apps.length - 1; // form editor selects it on rebuild
  setEditorValue(JSON.stringify(config, null, 2));
  updateDirty();
  say('ok', `Added an app for ${host} — add a flow, then Save.`);
}

// Guarded so the page still works over plain http during layout previews (no chrome.*).
if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.pendingSetup?.newValue) applyPendingSetup(changes.pendingSetup.newValue);
  });
}

async function load() {
  const { config } = await chrome.runtime.sendMessage({ type: 'runbook:getConfig' });
  savedText = JSON.stringify(config, null, 2);
  setEditorValue(savedText);
  updateDirty();
  const { pendingSetup } = await chrome.storage.local.get('pendingSetup');
  if (pendingSetup) await applyPendingSetup(pendingSetup);
}

saveBtn.addEventListener('click', async () => {
  try {
    const config = validate(editor.value);
    await chrome.runtime.sendMessage({ type: 'runbook:setConfig', config });
    savedText = editor.value;
    updateDirty();
    say('ok', 'Saved ✓');
  } catch (e) {
    say('err', e.message);
  }
});

document.getElementById('reset').addEventListener('click', async () => {
  if (!confirm('Replace the editor contents with the sample config? Unsaved edits will be lost.')) return;
  const sample = await fetch(chrome.runtime.getURL('config.sample.json')).then((r) => r.json());
  setEditorValue(JSON.stringify(sample, null, 2));
  say('ok', 'Sample loaded — press Save to apply.');
});

document.getElementById('export').addEventListener('click', () => {
  const blob = new Blob([editor.value], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'runbook-config.json';
  a.click();
  URL.revokeObjectURL(a.href);
});

const importFile = document.getElementById('importFile');
document.getElementById('import').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files[0];
  if (!file) return;
  setEditorValue(await file.text());
  say('ok', 'Imported — press Save to apply.');
  importFile.value = '';
});

load();
