// Runbook — form editor for the config, for people who would rather not hand-write JSON.
//
// The JSON textarea remains the single source of truth. The form is a projection over it:
// every form edit is written straight back into the textarea, so Save / Export / Import and
// validation keep working exactly as before. The form re-reads the textarea when it becomes
// visible, or when something else rewrites it (load, Reset, Import).
//
// Depends on two globals from options.js: setEditorValue() and say().

(() => {
  const editor = document.getElementById('editor');
  const panelForm = document.getElementById('panelForm');
  const panelJson = document.getElementById('panelJson');
  const tabForm = document.getElementById('tabForm');
  const tabJson = document.getElementById('tabJson');
  if (!editor || !panelForm) return;

  // ---------- what fields each action takes ----------

  const txt = (key, label, ph) => ({ key, label, type: 'text', ph: ph || '' });
  const num = (key, label, ph) => ({ key, label, type: 'number', ph: ph || '' });
  const bool = (key, label) => ({ key, label, type: 'bool' });
  const enm = (key, label, options) => ({ key, label, type: 'enum', options });
  // Required at run time — leaving it empty gets an amber outline, not a hard block.
  const req = (f) => Object.assign(f, { req: true });

  const selectorField = () => req(txt('selector', 'Selector', "[id$=':firstName']"));

  const SPEC = {
    fill: [selectorField(), txt('value', 'Value')],
    type: [selectorField(), txt('value', 'Value')],
    autoComplete: [selectorField(), req(txt('value', 'Type', 'Zur')), txt('pick', 'Pick suggestion', 'first match')],
    setText: [selectorField(), txt('value', 'Value')],
    select: [selectorField(), txt('value', 'Option value')],
    selectOne: [selectorField(), req(txt('label', 'Option label', 'Switzerland'))],
    click: [selectorField()],
    check: [selectorField()],
    uncheck: [selectorField()],
    clickByText: [
      req(txt('text', 'Visible text', 'Continue')),
      txt('selector', 'Narrow to', 'optional'),
      enm('match', 'Match', [['', 'exact'], ['contains', 'contains']]),
    ],
    radioByLabel: [req(txt('group', 'Radio group', 'acceptSelectOneRadio')), req(txt('label', 'Label', 'Yes'))],
    hover: [selectorField()],
    pressKey: [txt('selector', 'Selector', 'optional — focused element'), req(txt('key', 'Key', 'Enter'))],
    waitFor: [selectorField(), bool('visible', 'Only once rendered'), bool('gone', 'Until it disappears')],
    waitForNavigation: [],
    expectText: [
      req(txt('text', 'Expected text', 'Done')),
      txt('selector', 'In element', 'optional — whole page'),
      enm('match', 'Match', [['', 'exact'], ['contains', 'contains']]),
    ],
    goto: [req(txt('url', 'URL', 'http://localhost:8081/app/start'))],
    sleep: [req(num('ms', 'Milliseconds', '800'))],
    runFlow: [req(txt('flow', 'Flow name', 'Login'))],
  };
  const COMMON = [num('timeoutMs', 'Timeout ms', '5000'), bool('optional', 'Skip if missing')];
  const ACTIONS = Object.keys(SPEC);

  // ---------- state ----------

  let model = { apps: [] };
  let appIdx = 0;
  let flowIdx = 0;
  let active = 'form';
  let suppress = false; // set while we are the ones writing, so we don't rebuild on our own echo

  // ---------- helpers ----------

  function h(tag, attrs = {}, kids = []) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else if (v !== null && v !== undefined && v !== false) n.setAttribute(k, v);
    }
    for (const kid of [].concat(kids)) if (kid) n.appendChild(kid);
    return n;
  }

  const iconBtn = (label, title, onclick, cls = 'op') =>
    h('button', { class: cls, type: 'button', title, 'aria-label': title, text: label, onclick });

  // Empty means "not set" — keep it out of the JSON entirely rather than emitting "" or false.
  function setVal(obj, key, v) {
    if (v === '' || v === false || v === null || v === undefined || (typeof v === 'number' && Number.isNaN(v))) {
      delete obj[key];
    } else {
      obj[key] = v;
    }
  }

  // Switching action leaves fields behind that the new action does not understand.
  function prune(step) {
    const allowed = new Set(['action', ...(SPEC[step.action] || []).map((f) => f.key), ...COMMON.map((f) => f.key)]);
    for (const k of Object.keys(step)) if (!allowed.has(k)) delete step[k];
  }

  function write() {
    suppress = true;
    setEditorValue(JSON.stringify(model, null, 2));
    suppress = false;
  }

  const currentApp = () => model.apps?.[appIdx];
  const currentFlow = () => currentApp()?.flows?.[flowIdx];

  // ---------- field rendering ----------

  // Origins we can legitimately ask for, derived from the app's own URL patterns. Chrome
  // only allows '*' in a host as a leading '*.', so anything else is not a requestable
  // pattern and is skipped rather than thrown at chrome.permissions.
  function originPatterns(app) {
    const out = new Set();
    for (const p of app?.urlPatterns || []) {
      const m = /^(https?:\/\/)([^/]+)/.exec(p);
      if (!m) continue;
      const host = m[2];
      if (host.includes('*') && !/^\*\.[^*]+$/.test(host)) continue;
      out.add(m[1] + host + '/*');
    }
    return [...out];
  }

  async function pickInto(input, step, key) {
    const app = currentApp();
    const origins = originPatterns(app);
    if (!origins.length) {
      say('err', 'Add an http(s) URL pattern for this app first — the picker needs to know which site to open.');
      return;
    }
    // Must be the first await in this click: chrome.permissions.request() needs the user
    // gesture, and anything awaited before it can invalidate that.
    let granted;
    try {
      granted = await chrome.permissions.request({ origins });
    } catch (e) {
      say('err', `Could not request access: ${e.message}`);
      return;
    }
    if (!granted) {
      say('err', 'Runbook needs access to the app to pick an element there.');
      return;
    }

    say('ok', 'Switching to the app — click an element, or press Esc to cancel.');
    const res = await chrome.runtime.sendMessage({
      type: 'runbook:pickElement',
      urlPatterns: app.urlPatterns || [],
    });
    if (res?.cancelled) {
      clearOwnError();
      return;
    }
    if (!res?.ok) {
      say('err', res?.error || 'Picking failed.');
      return;
    }
    input.value = res.selector;
    setVal(step, key, res.selector);
    write();
    say('ok', `Picked ${res.tag ? '<' + res.tag + '>' : 'element'} → ${res.selector}`);
  }

  // ---------- run from the editor ----------

  // Runs the flow as it currently stands in the form, saved or not. Same gesture rule as
  // pickInto: chrome.permissions.request() must be the first await in the click.
  let running = false;
  async function runCurrentFlow() {
    const app = currentApp();
    const flow = currentFlow();
    if (!flow || running) return;
    const origins = originPatterns(app);
    if (!origins.length) {
      say('err', 'Add an http(s) URL pattern for this app first — Run needs to know which site to use.');
      return;
    }
    let granted;
    try {
      granted = await chrome.permissions.request({ origins });
    } catch (e) {
      say('err', `Could not request access: ${e.message}`);
      return;
    }
    if (!granted) {
      say('err', 'Runbook needs access to the app to run the flow there.');
      return;
    }
    running = true;
    say('ok', 'Running…');
    let res;
    try {
      res = await chrome.runtime.sendMessage({
        type: 'runbook:runFlowInApp',
        urlPatterns: app.urlPatterns || [],
        flow: JSON.parse(JSON.stringify(flow)),
        flows: JSON.parse(JSON.stringify(app.flows || [])), // for resolving runFlow steps
      });
    } finally {
      running = false;
    }
    if (res?.ok) say('ok', 'Flow finished ✓');
    else say('err', res?.error || 'Flow failed.');
  }

  // Step-by-step progress for a run this page started. Guarded so the page still loads
  // over plain http during layout previews (no chrome.*).
  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((m) => {
      if (!running || m?.type !== 'runbook:status' || m.state !== 'running') return;
      say('ok', `Step ${m.stepIndex + 1}/${m.total}: ${m.step.action} ${m.step.selector || ''}`);
    });
  }

  // ---------- record from the editor ----------

  // The background keeps the recording session in chrome.storage.session under 'recording'.
  // This page only starts and stops it, and consumes a finished ('done') one by appending
  // its steps to the flow it was started from.
  let isRecording = false; // a session in state 'recording' exists: the button reads Stop
  let loaded = false; // rebuild() has parsed a real config at least once

  // Same gesture rule as pickInto: callers must await nothing before calling this, so that
  // chrome.permissions.request() stays the first await in the click.
  async function requestAppAccess(app, forWhat) {
    const origins = originPatterns(app);
    if (!origins.length) {
      say('err', 'Add an http(s) URL pattern for this app first — Record needs to know which site to use.');
      return false;
    }
    let granted;
    try {
      granted = await chrome.permissions.request({ origins });
    } catch (e) {
      say('err', `Could not request access: ${e.message}`);
      return false;
    }
    if (!granted) {
      say('err', `Runbook needs access to the app to ${forWhat}.`);
      return false;
    }
    return true;
  }

  async function startRecording() {
    const app = currentApp();
    const flow = currentFlow();
    if (!flow) return;
    if (!(await requestAppAccess(app, 'record there'))) return;
    const res = await chrome.runtime.sendMessage({
      type: 'runbook:recordStart',
      urlPatterns: app.urlPatterns || [],
      appIndex: appIdx,
      flowIndex: flowIdx,
      flowName: flow.name || '',
    });
    if (res?.ok) say('ok', 'Recording in the app tab. Press Stop in the page bar, or Esc, when you are done.');
    else say('err', res?.error || 'Recording could not start.');
  }

  function stopRecording() {
    return chrome.runtime.sendMessage({ type: 'runbook:recordStop' });
  }

  // Syncs run one after another, each reading storage afresh. The onChanged event and a
  // rebuild() can both ask for one at nearly the same moment; queueing them means the
  // second read happens after the first apply removed the session, so it is applied once.
  let syncQueue = Promise.resolve();
  function syncRecording() {
    if (typeof chrome === 'undefined' || !chrome.storage?.session) return; // plain-http preview
    const run = syncQueue.then(syncOnce);
    syncQueue = run.catch(() => {}); // keep the queue alive; the rejection still surfaces via run
    return run;
  }

  async function syncOnce() {
    const { recording: session } = await chrome.storage.session.get('recording');
    const now = session?.state === 'recording';
    if (now !== isRecording) {
      isRecording = now;
      if (loaded && active === 'form') render();
    }
    // Before the first real config is parsed, model is still the empty placeholder and
    // options.js is about to overwrite the textarea, so applying now would lose the steps.
    if (session?.state === 'done' && loaded) await applyRecording(session);
  }

  async function applyRecording(session) {
    const steps = session.steps || [];
    const n = steps.length;
    const s = n === 1 ? '' : 's';
    if (!n) {
      await chrome.storage.session.remove('recording');
      if (session.error) say('err', session.error);
      else say('ok', 'Nothing was recorded.');
      return;
    }

    // Parse the textarea rather than trusting model: with the JSON tab showing it may hold
    // hand edits that model never saw, and write() would overwrite them.
    let parsed;
    try {
      parsed = JSON.parse(editor.value);
    } catch {
      parsed = null;
    }
    if (!Array.isArray(parsed?.apps)) {
      // Left in storage: the next rebuild() that parses applies it.
      say('err', `Recording finished, but the JSON is not valid. Fix it and the ${n} recorded step${s} will be added.`);
      return;
    }
    model = parsed;

    // The flow it was started from, unless it was deleted or renamed meanwhile; then a new
    // flow (in a new app only when no app is at that index) so the steps are never dropped.
    let app = model.apps[session.appIndex];
    let flow = app?.flows?.[session.flowIndex];
    let offset = 0;
    if (flow && (flow.name || '') === session.flowName) {
      offset = (flow.steps ||= []).length;
      flow.steps.push(...steps);
      appIdx = session.appIndex;
      flowIdx = session.flowIndex;
    } else {
      flow = { name: 'Recorded flow', steps };
      if (app) {
        (app.flows ||= []).push(flow);
        appIdx = session.appIndex;
      } else {
        app = { name: 'Recorded app', urlPatterns: [], flows: [flow] };
        model.apps.push(app);
        appIdx = model.apps.length - 1;
      }
      flowIdx = app.flows.length - 1;
    }
    write();
    if (active === 'form') render();
    await chrome.storage.session.remove('recording');

    const nums = (session.fragile || []).map((i) => offset + i + 1);
    const check = nums.length
      ? ` Check step${nums.length === 1 ? '' : 's'} ${nums.join(', ')}: auto-generated selectors.`
      : '';
    if (session.error) say('err', `${session.error} ${n} recorded step${s} ${n === 1 ? 'was' : 'were'} kept.${check}`);
    else say('ok', `Recorded ${n} step${s}. Review them, then Save.${check}`);
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'session' && 'recording' in changes) syncRecording();
    });
  }

  let uid = 0;
  function fieldNode(step, f) {
    const id = 'fld' + ++uid;

    if (f.type === 'bool') {
      const input = h('input', { type: 'checkbox', id });
      input.checked = step[f.key] === true;
      input.addEventListener('change', () => {
        setVal(step, f.key, input.checked);
        write();
      });
      return h('label', { class: 'fld fld-bool', for: id }, [input, h('span', { text: f.label })]);
    }

    let input;
    if (f.type === 'enum') {
      input = h('select', { id });
      for (const [val, lab] of f.options) {
        const o = h('option', { value: val, text: lab });
        if ((step[f.key] || '') === val) o.selected = true;
        input.appendChild(o);
      }
      input.addEventListener('change', () => {
        setVal(step, f.key, input.value);
        write();
      });
    } else {
      input = h('input', {
        type: f.type === 'number' ? 'number' : 'text',
        id,
        placeholder: f.ph,
        spellcheck: 'false',
      });
      input.value = step[f.key] ?? '';
      const markMissing = () => {
        if (!f.req) return;
        const missing = String(input.value).trim() === '';
        input.classList.toggle('missing', missing);
        input.title = missing ? 'Required — the step will fail at run time without it' : '';
      };
      markMissing();
      // Deliberately no re-render here: rebuilding the DOM on each keystroke would
      // drop focus and the caret out of the field being typed into.
      input.addEventListener('input', () => {
        const raw = input.value;
        setVal(step, f.key, f.type === 'number' ? (raw === '' ? '' : Number(raw)) : raw);
        markMissing();
        write();
      });
    }
    if (f.key !== 'selector') {
      return h('label', { class: 'fld', for: id }, [h('span', { class: 'fld-lbl', text: f.label }), input]);
    }
    // Selectors are the one thing a non-technical user cannot reasonably type.
    const pickBtn = h('button', {
      class: 'pick',
      type: 'button',
      text: 'Pick',
      title: 'Click an element in the app to fill this in',
      onclick: () => pickInto(input, step, f.key),
    });
    return h('label', { class: 'fld', for: id }, [
      h('span', { class: 'fld-lbl', text: f.label }),
      h('span', { class: 'fld-pick' }, [input, pickBtn]),
    ]);
  }

  function stepRow(steps, i) {
    const step = steps[i];
    const sel = h('select', { class: 'act', 'aria-label': 'Action' });
    for (const a of ACTIONS) {
      const o = h('option', { value: a, text: a });
      if (step.action === a) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener('change', () => {
      step.action = sel.value;
      prune(step);
      write();
      render();
    });

    const fields = [...(SPEC[step.action] || []), ...COMMON].map((f) => fieldNode(step, f));

    return h('li', { class: 'step' }, [
      h('span', { class: 'idx', text: String(i + 1) }),
      sel,
      h('div', { class: 'flds' }, fields.length ? fields : [h('span', { class: 'none', text: 'no fields' })]),
      h('div', { class: 'ops' }, [
        iconBtn('↑', 'Move up', () => {
          if (i === 0) return;
          [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]];
          write();
          render();
        }),
        iconBtn('↓', 'Move down', () => {
          if (i === steps.length - 1) return;
          [steps[i + 1], steps[i]] = [steps[i], steps[i + 1]];
          write();
          render();
        }),
        iconBtn('⧉', 'Duplicate step', () => {
          steps.splice(i + 1, 0, JSON.parse(JSON.stringify(step)));
          write();
          render();
        }),
        iconBtn(
          '×',
          'Remove step',
          () => {
            steps.splice(i, 1);
            write();
            render();
          },
          'op danger'
        ),
      ]),
    ]);
  }

  // ---------- whole-panel render ----------

  function picker(label, items, index, onPick, onAdd, onDelete, addLabel, extras = []) {
    const sel = h('select', { 'aria-label': label });
    items.forEach((it, i) => {
      const o = h('option', { value: String(i), text: it.name || `${label} ${i + 1}` });
      if (i === index) o.selected = true;
      sel.appendChild(o);
    });
    sel.addEventListener('change', () => onPick(Number(sel.value)));
    return h('div', { class: 'picker' }, [
      h('span', { class: 'picker-lbl', text: label }),
      items.length ? sel : h('span', { class: 'none', text: `no ${label.toLowerCase()} yet` }),
      h('button', { class: 'ghost', type: 'button', text: addLabel, onclick: onAdd }),
      ...(items.length ? extras : []),
      items.length ? h('button', { class: 'ghost danger', type: 'button', text: 'Delete', onclick: onDelete }) : null,
    ]);
  }

  function textRow(label, value, ph, onInput) {
    const id = 'fld' + ++uid;
    const input = h('input', { type: 'text', id, placeholder: ph || '', spellcheck: 'false' });
    input.value = value ?? '';
    input.addEventListener('input', () => onInput(input.value));
    return h('label', { class: 'row-fld', for: id }, [h('span', { text: label }), input]);
  }

  function render() {
    panelForm.textContent = '';
    const apps = (model.apps ||= []);

    panelForm.appendChild(
      picker(
        'App',
        apps,
        appIdx,
        (i) => {
          appIdx = i;
          flowIdx = 0;
          render();
        },
        () => {
          apps.push({ name: 'New app', urlPatterns: [], flows: [] });
          appIdx = apps.length - 1;
          flowIdx = 0;
          write();
          render();
        },
        () => {
          const app = apps[appIdx];
          const n = app?.flows?.length || 0;
          const what = `app "${app?.name || 'App ' + (appIdx + 1)}"${n ? ` and its ${n} flow${n > 1 ? 's' : ''}` : ''}`;
          if (!confirm(`Delete ${what}?`)) return;
          apps.splice(appIdx, 1);
          appIdx = Math.max(0, appIdx - 1);
          flowIdx = 0;
          write();
          render();
        },
        '+ App'
      )
    );

    const app = currentApp();
    if (!app) return;

    panelForm.appendChild(
      h('div', { class: 'card' }, [
        textRow('App name', app.name, 'My app (local)', (v) => {
          app.name = v;
          write();
        }),
        (() => {
          const id = 'fld' + ++uid;
          const ta = h('textarea', {
            id,
            rows: '3',
            spellcheck: 'false',
            placeholder: 'http://localhost:8081/app/*\nhttps://staging.example.com/*',
          });
          ta.value = (app.urlPatterns || []).join('\n');
          ta.addEventListener('input', () => {
            app.urlPatterns = ta.value.split('\n').map((s) => s.trim()).filter(Boolean);
            write();
          });
          return h('label', { class: 'row-fld col', for: id }, [
            h('span', { text: 'URL patterns — one per line, * is a wildcard' }),
            ta,
          ]);
        })(),
      ])
    );

    const flows = (app.flows ||= []);
    panelForm.appendChild(
      picker(
        'Flow',
        flows,
        flowIdx,
        (i) => {
          flowIdx = i;
          render();
        },
        () => {
          flows.push({ name: 'New flow', steps: [] });
          flowIdx = flows.length - 1;
          write();
          render();
        },
        () => {
          const flow = flows[flowIdx];
          if (!confirm(`Delete flow "${flow?.name || 'Flow ' + (flowIdx + 1)}"?`)) return;
          flows.splice(flowIdx, 1);
          flowIdx = Math.max(0, flowIdx - 1);
          write();
          render();
        },
        '+ Flow',
        [
          h('button', {
            class: 'ghost',
            type: 'button',
            text: 'Duplicate',
            onclick: () => {
              const copy = JSON.parse(JSON.stringify(flows[flowIdx]));
              copy.name = (copy.name || 'Flow') + ' (copy)';
              flows.splice(flowIdx + 1, 0, copy);
              flowIdx++;
              write();
              render();
            },
          }),
          h('button', {
            class: 'ghost',
            type: 'button',
            text: '▶ Run',
            title: 'Run this flow, as edited, in an open tab matching the URL patterns',
            onclick: runCurrentFlow,
          }),
          h('button', {
            class: isRecording ? 'ghost rec' : 'ghost',
            type: 'button',
            text: isRecording ? '■ Stop' : '● Record',
            title: isRecording
              ? 'Stop recording and add the recorded steps to the flow'
              : 'Record clicks and typing in an open tab matching the URL patterns, as steps at the end of this flow',
            onclick: isRecording ? stopRecording : startRecording,
          }),
        ]
      )
    );

    const flow = currentFlow();
    if (!flow) return;

    panelForm.appendChild(
      h('div', { class: 'card' }, [
        textRow('Flow name', flow.name, 'Start process — sample data', (v) => {
          flow.name = v;
          write();
        }),
        textRow('Description', flow.description, 'Shown under the name in the popup', (v) => {
          setVal(flow, 'description', v);
          write();
        }),
      ])
    );

    const steps = (flow.steps ||= []);
    const list = h('ol', { class: 'steps' }, steps.map((_, i) => stepRow(steps, i)));
    panelForm.appendChild(list);
    if (!steps.length) {
      panelForm.appendChild(h('p', { class: 'none', text: 'No steps yet — add the first one below.' }));
    }
    panelForm.appendChild(
      h('div', { class: 'add-step' }, [
        h('button', {
          class: 'ghost',
          type: 'button',
          text: '+ Add step',
          onclick: () => {
            steps.push({ action: 'fill', selector: '', value: '' });
            prune(steps[steps.length - 1]);
            write();
            render();
          },
        }),
      ])
    );
  }

  // ---------- syncing with the JSON tab ----------

  // say('err', …) is sticky by design, so a parse error we reported earlier would linger
  // after the JSON is fixed. Clear only our own error, never a real "Saved ✓".
  function clearOwnError() {
    const el = document.getElementById('msg');
    if (el && el.className === 'err') {
      el.className = '';
      el.textContent = '';
    }
  }

  function rebuild() {
    const text = editor.value.trim();
    if (!text) {
      panelForm.textContent = '';
      panelForm.appendChild(h('p', { class: 'none', text: 'Loading…' }));
      return true;
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      say('err', `The JSON is not valid, so the form can't be shown: ${e.message}`);
      return false;
    }
    if (!Array.isArray(parsed.apps)) {
      say('err', 'The JSON needs a top-level "apps" array before the form can show it.');
      return false;
    }
    model = parsed;
    // options.js just appended an app (the popup's "Set this site up") — show it selected.
    if (window.__runbookSelectApp != null) {
      appIdx = window.__runbookSelectApp;
      flowIdx = 0;
      window.__runbookSelectApp = null;
    }
    appIdx = Math.min(appIdx, Math.max(0, model.apps.length - 1));
    const f = currentApp()?.flows || [];
    flowIdx = Math.min(flowIdx, Math.max(0, f.length - 1));
    clearOwnError();
    render();
    loaded = true;
    syncRecording(); // applies a finished recording once a real config is here, or once the JSON is fixed
    return true;
  }

  function show(which) {
    if (which === 'form' && !rebuild()) return; // stay on JSON while it is unparseable
    active = which;
    panelForm.hidden = which !== 'form';
    panelJson.hidden = which !== 'json';
    tabForm.setAttribute('aria-selected', String(which === 'form'));
    tabJson.setAttribute('aria-selected', String(which === 'json'));
  }

  tabForm.addEventListener('click', () => show('form'));
  tabJson.addEventListener('click', () => show('json'));

  // ARIA tabs keyboard pattern — two tabs, so left/right just toggle.
  tabForm.parentElement.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const next = document.activeElement === tabForm ? tabJson : tabForm;
    next.focus();
    next.click();
  });

  // Someone else rewrote the editor (initial load, Reset, Import) — refresh the form.
  editor.addEventListener('input', () => {
    if (suppress || active !== 'form') return;
    rebuild();
  });

  show('form');
})();
