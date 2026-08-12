// Runbook — options page: edit config JSON, import/export.

const editor = document.getElementById('editor');
const msg = document.getElementById('msg');

function say(cls, text) {
  msg.className = cls;
  msg.textContent = text;
  if (cls === 'ok') setTimeout(() => (msg.textContent = ''), 2500);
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

async function load() {
  const { config } = await chrome.runtime.sendMessage({ type: 'runbook:getConfig' });
  setEditorValue(JSON.stringify(config, null, 2));
}

document.getElementById('save').addEventListener('click', async () => {
  try {
    const config = validate(editor.value);
    await chrome.runtime.sendMessage({ type: 'runbook:setConfig', config });
    say('ok', 'Saved ✓');
  } catch (e) {
    say('err', e.message);
  }
});

document.getElementById('reset').addEventListener('click', async () => {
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
