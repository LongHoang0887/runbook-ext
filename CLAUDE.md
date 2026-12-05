# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Runbook is a Chrome Manifest V3 extension that replays multi-step form flows on configured web apps. It targets Axon Ivy / JSF / PrimeFaces process screens but works on any http/https page, Angular single-page apps included.

There is **no build step, no bundler, no `package.json`, and no npm test runner**. The files ship as-is. Don't look for npm scripts. Tests are HTML pages in `tools/test/` that load the real scripts with a stubbed `chrome`.

The extension itself lives entirely under `src/` (manifest, scripts, pages, icons, seed config); everything else at the root is docs and tooling (`README.md`, `tools/`, `store-assets/`). The store package is `git archive --format=zip -o runbook-<version>.zip HEAD:src` — see `.gitattributes`.

## Commands

`node` is **not on PATH in this directory** — asdf has installs but the repo has no `.tool-versions`, so bare `node` and `asdf exec node` both fail. Use the absolute path (or add a `.tool-versions`):

```bash
NODE=~/.asdf/installs/nodejs/22.22.0/bin/node

# Syntax check — run after editing any script
for f in src/background.js src/content.js src/selectors.js src/recorder.js src/popup.js src/options.js src/editor-highlight.js src/flow-editor.js; do
  $NODE --check "$f" || break
done

# Config files must stay valid JSON
$NODE -e "JSON.parse(require('fs').readFileSync('src/config.sample.json','utf8'))"

# Test pages: runs each tools/test/*.test.html in headless Chrome and prints `<name>: PASS n/n`
# per page (FAIL plus the failed assertions otherwise). Needs the static server below on
# 127.0.0.1:8099 and must run outside the sandbox.
tools/test/run.sh
tools/test/run.sh recorder   # one page: tools/test/recorder.test.html

# Regenerate icons (concept 'b'; 'a' and 'c' are alternates kept in the script)
python3 tools/icongen.py b src/icons

# Preview options.html / popup.html while iterating on layout
python3 -m http.server 8099 --bind 127.0.0.1   # then open http://localhost:8099/src/options.html
```

Both the http server and Chrome need to run **outside the sandbox** — binding a socket and Chrome's profile directory are both blocked inside it.

Loading and reloading is manual: `chrome://extensions` → **Load unpacked** → the `src` folder (the manifest lives there, not at the repo root); press the reload icon on the card after any edit.

**Verification without an npm test runner.** The established pattern is to exercise the real code in a page rather than reimplement it: serve the repo over localhost, `fetch()` the script, and evaluate it with a stubbed `chrome` object — e.g. `new Function('chrome', src + '; return runPicker;')(stub)` — then drive it with synthetic events and assert. Copy-pasting logic into a test harness causes drift; don't. The pages in `tools/test/` do this through `harness.js`.

**Two traps when iterating on UI:** loading `options.html` over `file://` serves *cached* `.js` files, and a `?v=` query on the HTML does not bust the script URLs — use the localhost server. And `options.js`/`popup.js` need `chrome.runtime`, so over `file://` the config never loads; seed the page by calling `setEditorValue(...)` yourself.

## Architecture

Five surfaces (options page, popup, background, content script, and the recorder in `recorder.js`) talk over `chrome.runtime` messages, all prefixed `runbook:`:

| message | direction |
|---|---|
| `getConfig`, `setConfig` | options → background |
| `matchUrl`, `runFlow` | popup → background |
| `pickElement` | options → background |
| `recordStart`, `recordStop` | options → background |
| `recordStep`, `recordStop` | recorder → background |
| `status` | background → popup (broadcast) |
| `ping`, `step` | background → content script |

Every type needs both a sender and a handler. A half-completed rename of the prefix breaks the surfaces silently — grep both sides after touching it.

**Flow runner (`background.js`).** The background worker owns the step loop; `content.js` only executes one step per message and returns `{ok}` or `{ok:false,error}`. Two consequences: `waitForNavigation` is handled in the background (via `chrome.tabs.onUpdated`) and never reaches the content script, and after a real navigation the worker re-injects `content.js` and retries the step once.

**Config** is a single JSON document in `chrome.storage.local`, seeded from `config.sample.json` on first run. Shape: `apps[] → flows[] → steps[]`, with `urlPatterns` matched by `patternToRegex()` (plain strings, `*` → `.*`, anchored).

**Options page has two tabs over one config.** The JSON `<textarea>` is the **single source of truth**:

- `flow-editor.js` renders the form from a per-action field schema (`SPEC`) and writes every edit straight back into the textarea. It re-reads the textarea when its tab becomes visible, and refuses to show the form while the JSON is unparseable.
- `editor-highlight.js` provides syntax colour by stacking a `<pre>` behind a `color: transparent` textarea. **Both layers must keep byte-identical font metrics, padding and wrapping** or the colours drift out of register with the caret — and because the textarea's own text is invisible, that misalignment looks fine on screen. The CSS pins these together with a comment; the global `code` rule is scoped to `header code` for the same reason.

**Assigning `editor.value` fires no `input` event**, so both the highlight layer and the form would go stale. All programmatic writes go through `setEditorValue()` in `options.js`, which dispatches the event. Keep that invariant.

**Permissions.** There is no static `host_permissions`; access is `optional_host_permissions` granted per origin at run time. `chrome.permissions.request()` only works from a **user gesture in an extension page** — it fails in the service worker — and an awaited call before it can invalidate the gesture. So it must be the first `await` in a click handler (`popup.js` before running a flow, `flow-editor.js` before picking). The background may only call `permissions.contains()`. Origins are derived from the app's own `urlPatterns`; hosts with an interior `*` are skipped because Chrome only allows a leading `*.`.

**Element picker.** `runPicker()` in `background.js` is injected with `chrome.scripting.executeScript({func})` and returns a Promise that Chrome awaits. It is **serialized into the page**, so it must stay entirely self-contained — no references to anything else in the worker.

**Recording session.** The session lives in `chrome.storage.session` under `recording`, not in a variable, because the worker is suspended between the author's actions; every access goes through the `withRecording()` queue so steps arriving a few ms apart are not lost. A page load replaces the page and the recorder with it, so the worker re-injects `recorder.js` on `tabs.onUpdated` `complete` (listener registered at top level, which wakes a suspended worker). `selectors.js` is injected before the picker, the runner and the recorder, all of which read `window.__runbookSel`.

**Status reporting.** `report()` both broadcasts and persists `lastStatus` to `chrome.storage.local`, because the popup is destroyed the moment it loses focus and would otherwise never show a failure. `popup.js` renders live broadcasts and, on open, the stored record if it belongs to the current tab and is under 10 minutes old.

## Selector conventions for the target apps

These are the rules the flows depend on; getting them wrong produces silent no-ops rather than errors.

- Use `[id$=':fieldName']`, not `#id` — JSF ids contain colons, and suffix matching survives container renames.
- Ids that are fully auto-generated (`form:j_id_2j`) change between deployments. Use `clickByText` for buttons and `radioByLabel` for radio groups instead.
- **PrimeFaces TabView keeps every tab's markup in the DOM at once.** A plain `waitFor` therefore returns instantly against the pre-ajax node, and the ajax response then replaces it — discarding anything written in between. Use `"visible": true`, which flips at exactly the moment the node is swapped.
- `p:autoComplete` searches on keystrokes and clears itself on blur, so `fill` leaves it empty. Use `type` (no blur), then `click` the suggestion, e.g. `li.ui-autocomplete-item`.
- `p:selectOneMenu`: `click` the `_label`, then `click` `[id$=':x_panel'] li[data-label='…']`. The panel is built lazily on first open.
- Angular bindings pick `fill` up because `setNativeValue()` writes through the prototype `value` setter and dispatches bubbling `input`/`change`; the trailing `blur` marks the control touched, which is what surfaces validation messages.
- **`waitForNavigation` waits for nothing in an SPA.** It watches the tab's load state, and a router `pushState` never leaves `complete` — so `waitForTabComplete()` takes its already-complete branch and resolves 300 ms later. For an Angular view change use `waitFor` on a node unique to the next view, with `"visible": true` when the outgoing view animates out.
- Angular Material widgets are not native controls: `select` hard-fails on `mat-select` (`select target is not a <select>`). `click` the `mat-select`, then `clickByText` narrowed with `"selector": "mat-option"` — the default candidate set is buttons and links only, and the panel renders into `.cdk-overlay-container` at the end of `<body>`, not inline.
- Material ids (`mat-input-3`) are index-based and shift with the form, the same trap as `j_id_2j`. Prefer `[formcontrolname='…']`.
- `click` does **not** require visibility, so hidden-but-present elements are clickable. Only `clickByText` filters on visibility.

## Repo conventions

- The GitHub repo is **public**. Client hostnames, work emails, internal field ids and process ids must not appear in tracked files, including PNG screenshots — those need reading, not grepping.
- `*.config.json` is gitignored so local client flow configs stay out of the repo. `config.sample.json` is the sanitized seed and is tracked.
- MV3 CSP forbids inline scripts on extension pages; new page logic goes in its own `.js` file.
- Commit messages follow `Runbook | <message>`.
- `tools/store/listing.md` holds the Chrome Web Store submission copy and permission justifications; `tools/store/*.html` are the sources for the 1280×800 screenshots in `store-assets/`. Uploading a new package replaces a pending review, so bump `manifest.version` only when actually resubmitting.
