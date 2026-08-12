# Runbook

A Chrome extension (Manifest V3) that fills forms and runs multi-step flows on configured apps with one click. Built for developer use against apps like Axon Ivy process screens (`*.ivp`), but works on any http/https page.

## Install (unpacked, no store needed)

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select this folder
4. Pin the "Runbook" icon to the toolbar

After editing any file in this folder, click the reload icon on the extension card in `chrome://extensions`.

## Usage

1. Open a configured page, e.g. `http://localhost:8081/designer/pro/my-app/1234ABCD5678EF90/startMyProcess.ivp`
2. Click the Runbook toolbar icon — the popup lists every flow whose URL pattern matches the current tab
3. Click a flow to run it; progress and errors show in the popup

Flows keep running even if you close the popup (the background worker drives them). Reopen the popup and it shows where the flow got to — including the failing step and its error if it broke while you weren't watching.

## Configuring apps and flows

Open the popup → **Edit flows / apps…** (or right-click the icon → Options). There are two tabs over the same config:

- **Editor** — pick an app and a flow, then build steps with a dropdown per action and only the fields that action takes. Add, remove and reorder steps. No JSON knowledge needed.
- **JSON** — the raw document, syntax-coloured, for bulk edits and pasting.

Every selector field in the Editor has a **Pick** button: it brings the app tab forward, you click the element you mean, and Runbook writes a selector back into the field (Esc cancels). It prefers `[id$=':lastSegment']` so the selector survives the surrounding JSF container being renamed, keeps the group when PrimeFaces has suffixed an index (`label[for$=':taxObligationSelectOneRadio:0']`), skips auto-generated `j_id_*` segments, and falls back to a structural path — always checking the result resolves to exactly the element you clicked. Picking needs an open tab matching the app's URL patterns, and grants Runbook access to that origin the first time.

The JSON is the source of truth; the form writes straight into it, so both tabs always agree. Switching to **Editor** while the JSON is invalid is refused, with the parse error shown — fix the JSON first. Export/Import round-trips the whole document as a file.

```json
{
  "apps": [
    {
      "name": "My Ivy app (local Designer)",
      "urlPatterns": ["http://localhost:8081/designer/pro/my-app/*"],
      "flows": [
        {
          "name": "Start process — sample data",
          "description": "Optional text shown in the popup",
          "steps": [
            { "action": "fill",  "selector": "[id$=':firstName']", "value": "Jane" },
            { "action": "click", "selector": "[id$=':nextButton']" },
            { "action": "waitForNavigation" }
          ]
        }
      ]
    }
  ]
}
```

- `urlPatterns` — plain URL strings with `*` as a wildcard. One app can have several patterns; several apps can match the same URL (all their flows are shown).
- `flows` — each has a `name`, optional `description`, and `steps` run in order. A flow stops at the first failed step.

### Step actions

| action | fields | behavior |
|---|---|---|
| `fill` | `selector`, `value` | Sets an input/textarea value via the native setter and fires `input`, `change`, `blur` — works with React/Angular/JSF-ajax bindings |
| `type` | `selector`, `value` | Types character by character (keydown/keypress/keyup per char) and never blurs. Use for `p:autoComplete` and anything else that only searches on keystrokes — a plain `fill` leaves such fields empty, because `forceSelection` clears the value on blur when no suggestion was picked. Follow it with a `click` on the suggestion, e.g. `[id$=':zipCity_panel'] li.ui-autocomplete-item` |
| `setText` | `selector`, `value` | For `contenteditable` / rich-text hosts |
| `select` | `selector`, `value` | Sets a native `<select>` by option value |
| `check` / `uncheck` | `selector` | Clicks a checkbox/radio only if its state differs |
| `click` | `selector` | Scrolls into view, fires mousedown/mouseup/click |
| `clickByText` | `text`, optional `selector`, `match` | Clicks the first **visible** button/link whose text equals `text` (case/whitespace-insensitive). `"match": "contains"` for partial match; `selector` narrows the candidate set (default: buttons, links, `.ui-button`, `[role=button]`). Use this for JSF buttons with auto-generated IDs like `form:j_id_2j` |
| `radioByLabel` | `group`, `label` | Selects a radio option by its group name (suffix match on the input's `name`) and visible label text — clicks the label so PrimeFaces handlers run. E.g. `{ "group": "termsAcceptedSelectOneRadio", "label": "Yes" }` |
| `waitFor` | `selector`, optional `visible` | Waits until the element exists (default timeout 5 s). Add `"visible": true` to wait until it is actually *rendered* — essential for PrimeFaces TabView, which keeps every tab's markup in the DOM, so plain existence is true from the start and an ajax re-render will silently discard values written before the panel appears |
| `waitForNavigation` | — | Waits for the tab to finish loading — put this after a `click` that submits/navigates |
| `sleep` | `ms` | Fixed pause, e.g. for animations or ajax you can't `waitFor` |

Optional fields on any step: `timeoutMs` (overrides the 5 s wait), and `optional: true` (a missing element is skipped instead of failing the flow — useful for "fill whatever is on this screen" flows).

Every element-based step auto-waits for its selector, so you rarely need explicit `waitFor` except after page transitions or slow ajax re-renders.

## Selector tips for Axon Ivy / JSF / PrimeFaces

Ivy Html Dialogs render JSF component IDs like `form:panel:firstName`, and colons are special in CSS. Use attribute selectors instead of `#`:

- `[id='form:firstName']` — exact ID
- `[id$=':firstName']` — ends-with, survives surrounding container/panel renames (recommended)

To find IDs: right-click the field → Inspect, and copy the `id` of the actual `<input>` (PrimeFaces often wraps widgets in a div whose ID lacks the `_input` suffix — for `p:calendar`, `p:autoComplete` etc. the real input is usually `[id$=':fieldName_input']`).

Many JSF IDs are fully auto-generated (`form:j_id_2j`) and unstable across deployments — never target those directly. Use `clickByText` for buttons ("Continue", "Next") and `radioByLabel` for radio groups instead.

PrimeFaces custom widgets that are **not** native inputs need click sequences instead of `fill`/`select`:

- `p:selectOneMenu` (dropdown): `click` the widget `[id$=':country']`, then `waitFor` + `click` the item `li[data-label='Vietnam']` (or `[id$=':country_panel'] li:nth-child(3)`)
- `p:selectBooleanCheckbox`: `click` the styled box `[id$=':accept'] .ui-chkbox-box`
- Ajax re-renders replace DOM nodes — if a fill "disappears", add a short `sleep` or `waitFor` after the step that triggers the ajax update

## Multi-page flows

A flow can walk through an entire Ivy wizard: fill screen 1, `click` Next, `waitForNavigation` (or `waitFor` a selector unique to screen 2 when Ivy swaps content via ajax without a full page load), fill screen 2, and so on. The background worker re-injects the content script after real navigations automatically.

## Files

- `manifest.json` — MV3 manifest
- `background.js` — flow runner (service worker), config storage, URL matching
- `content.js` — in-page step executor (fill/click/wait with framework-friendly events)
- `popup.html/js` — flow launcher for the current tab
- `options.html/js` — config editor (Editor + JSON tabs) with validation, import/export
- `flow-editor.js` — the form editor: per-action field schema, add/remove/reorder steps
- `editor-highlight.js` — JSON syntax colouring for the JSON tab
- `config.sample.json` — seed config (loaded on first run and via "Reset to sample")
- `icons/` — toolbar and extension icons (16/32/48/128), generated by `tools/icongen.py`

## Notes

- Page access is an **optional permission granted per origin**, not blanket `<all_urls>`. The first time you run a flow on a new origin, Chrome asks whether to allow it; after that the grant persists. If the prompt closes the popup, click the flow again — the permission is already granted by then, so it runs.
- Revoke access any time from `chrome://extensions` → Runbook → **Site access**. A flow that navigates to an origin you have not granted stops with a message saying so.
- Config lives in `chrome.storage.local` — it survives extension reloads, but keep an exported JSON in this repo for versioning.
- Values are stored in plain text; don't put real credentials or customer data in flows.
