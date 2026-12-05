// Runbook — minimal test harness for tools/test/*.test.html.
// Loads the real extension scripts from /src with a stubbed `chrome` rather than copying
// their logic into the test, so the tests cannot drift from the shipped code.
// tools/test/run.sh reads the result from document.title (`PASS n/n` / `FAIL k/n`).

let testChain = Promise.resolve();
let currentTest = '';
let assertionsInTest = 0;
let total = 0;
const failures = [];

async function fetchSource(path) {
  const res = await fetch('/src/' + path, { cache: 'no-store' });
  if (!res.ok) throw new Error(`load ${path}: HTTP ${res.status}`);
  return res.text();
}

async function load(path, chromeStub) {
  new Function('chrome', await fetchSource(path))(chromeStub);
}

// Top-level function declarations stay local to the Function body, so the caller names
// the one it needs and gets it back.
async function loadReturning(path, chromeStub, expr) {
  return new Function('chrome', (await fetchSource(path)) + '; return ' + expr)(chromeStub);
}

// Tests run one after another in registration order; a throw is a failed assertion and
// does not stop the tests after it.
function test(name, fn) {
  testChain = testChain.then(async () => {
    currentTest = name;
    assertionsInTest = 0;
    try {
      await fn();
    } catch (err) {
      record(false, 'threw', String(err?.stack || err));
    }
  });
}

function record(pass, label, detail) {
  total++;
  assertionsInTest++;
  if (!pass) failures.push(`${currentTest}: ${label || '#' + assertionsInTest}${detail ? '\n  ' + detail : ''}`);
}

function isPlain(v) {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

// Deep equality; key order is ignored and a key whose value is undefined counts as absent.
// Anything that is neither an array nor a plain object (DOM nodes, …) compares by identity.
function same(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  }
  if (!isPlain(a) || !isPlain(b)) return false;
  const keys = (o) => Object.keys(o).filter((k) => o[k] !== undefined).sort();
  const ka = keys(a);
  const kb = keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same(a[k], b[k]));
}

function show(v) {
  if (v instanceof Element) return `<${v.tagName.toLowerCase()}${v.id ? '#' + v.id : ''}>`;
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function eq(actual, expected, label) {
  const pass = same(actual, expected);
  record(pass, label, pass ? '' : `actual   ${show(actual)}\n  expected ${show(expected)}`);
}

function ok(cond, label) {
  record(!!cond, label, cond ? '' : `actual   ${show(cond)}`);
}

// A 0 ms timeout only fires after every pending promise job has run.
function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function report() {
  return testChain.then(() => {
    const failed = failures.length;
    let out = document.getElementById('out');
    if (!out) {
      out = document.createElement('pre');
      out.id = 'out';
      document.body.append(out);
    }
    out.textContent = failures.join('\n');
    document.title = failed ? `FAIL ${failed}/${total}` : `PASS ${total}/${total}`;
  });
}
