# Chrome Web Store submission — copy & answers

Paste-ready text for the Developer Dashboard. Keep this in sync with the actual behaviour of
the extension and with `PRIVACY.md` — inconsistency between dashboard disclosures, the privacy
policy and real behaviour is itself a policy violation.

---

## Store listing tab

**Product name** — not editable in the dashboard; it is read from `manifest.json` → `name`,
which now holds this text. Shown here for reference only. (49 / 75 chars)

```
Runbook — multi-step form autofill for developers
```

**Summary** — seeded from `manifest.json` → `description`, which now holds this text.
(124 / 132 chars)

```
Replay whole multi-step forms on your own web apps. Define the steps as JSON, run the wizard with one click. For dev and QA.
```

**Category:** Developer Tools
**Language:** English

**Detailed description**

```
Runbook replays multi-step form flows on web apps you configure. Instead of hand-typing the
same sample data through a seven-screen wizard every time you need to reach screen five, you
describe the path once and run it with one click.

Built for developers and testers working on internal applications. It was written against
Axon Ivy / JSF / PrimeFaces process screens and is equally at home on an Angular app — or on
any other http/https page, server-rendered or single-page.


Setting up a flow

1. Open your app in a tab and click the Runbook icon. If nothing is configured for that URL
   yet, the popup offers to set the site up and creates an app entry with the origin already
   filled in.
2. Add a flow and build its steps in the editor: choose an action from a dropdown and fill in
   only the fields that action takes. No JSON knowledge needed.
3. Or press Record and work through the app once. Runbook writes one step per click, choice
   and filled-in field, across page loads, and adds them to the flow when you stop. It knows
   the PrimeFaces dropdowns, autocompletes, radios and checkboxes, stores password fields as
   CHANGE_ME, and names the steps it could only pin to a generated id so you can tighten them.
4. Use Pick next to any selector field instead of hunting through DevTools. Runbook brings
   the app tab forward, outlines whatever you hover, shows the selector it would write, and
   warns you when that selector matches more than one element. Arrow up and down walks the
   element tree when it snapped to the wrong node; click or Enter takes it, Esc cancels.
5. Press Run while you are still editing, as often as you like. The flow runs in the open app
   tab as edited, saved or not, and the editor names each step as it executes — so a flow
   that breaks tells you which step broke and why.
6. Save. From then on the flow is one click in the popup.

Flows are driven by the extension's background worker, so they keep going after the popup
closes. Reopen it and it shows where the run got to, including the failing step and its error
message. Stop cancels a run in progress.


What a flow can do

• Enter values — fill (native setter plus input/change/blur, so React, Angular and JSF ajax
  bindings notice), type (character by character, never blurs), autoComplete (types and picks
  the matching suggestion in one step), setText for contenteditable hosts, select, selectOne
  (picks a dropdown option by its visible label, framework widget or native select alike),
  check, uncheck
• Press things — click, clickByText (matches the visible label of a button or link),
  radioByLabel (picks a radio option by its group and its label text), hover for menus that
  open on mouseover, pressKey to send Enter or Escape to the app's own handlers
• Control timing — waitFor a selector, until it is actually rendered or until it disappears
  (ajax spinners, blocking overlays); waitForNavigation between wizard screens; goto to open
  the entry URL first, so a flow can start from anywhere; sleep for everything else
• Check the outcome — expectText asserts that a screen says what it should, and fails the
  run with expected-versus-found
• Reuse — runFlow runs another of the app's flows by name, so a shared login is written once;
  values can contain {{rand}} and {{today+3}} templates, resolved fresh on every run for
  forms that insist on unique or current data
• Every element step waits for its own selector (5 seconds by default, overridable per step),
  and a step marked optional is skipped when its element is absent instead of failing the run
• A flow stops at the first step that fails, and says which one and why


The awkward parts it handles

Generic autofill and naive click recording tend to fall apart on enterprise form frameworks.
Runbook's runner and its recorder both handle the usual traps:

• Generated ids. JSF ids like form:j_id_2j change between deployments, so clickByText and
  radioByLabel target visible text instead. Picked selectors prefer [id$=':lastSegment'], so
  renaming a surrounding container does not break the flow.
• Tabs that are already in the DOM. PrimeFaces TabView renders every tab up front, so waiting
  for a selector to exist returns instantly and the ajax response then discards whatever you
  typed. Waiting for it to be rendered lands on the right moment.
• Autocompletes that only search on keystrokes. p:autoComplete clears itself on blur, so a
  plain fill leaves it empty. autoComplete types without blurring, waits for the suggestion
  list and clicks the right entry — one step instead of a fragile three-step dance.
• Dropdown panels built lazily on first open — selectOne opens the widget and clicks the
  option by its visible label, waiting for the panel to exist. Ajax that swaps nodes
  mid-flow and real page loads between screens: after a navigation the worker re-injects its
  step executor and carries on, so one flow can walk an entire multi-page wizard.
• Single-page apps. On an Angular app, fill goes through the native value setter and fires
  input, change and blur, so form bindings and touched-state validation react as if you had
  typed. A router change is not a page load, so you wait for an element of the next view
  rather than for navigation, and one flow walks the whole app just the same.


What it does not do

Worth knowing before you install:

• Top frame only. Elements inside an iframe or a shadow root are out of reach.
• http and https pages only. It cannot run on chrome:// pages, the Web Store, or the pages of
  other extensions.
• It is not a test framework. expectText gives a flow one basic assertion — the screen says
  what it should — but there are no reports and no CI integration. It gets you to the screen
  you care about; judging everything else on that screen is still your job.
• Page access is granted one origin at a time, at run time, from your own click. The
  extension asks for nothing at install. A flow that navigates to an origin you have not
  granted stops and says so, and you can revoke any origin from chrome://extensions.
• Flow values are stored as plain text and appear in exported files. Use test data. Do not
  put real credentials or customer data into a flow.


Config and sharing

The whole configuration is a single JSON document. The editor form and the syntax-coloured
JSON tab are two views of it and always agree, and Export/Import round-trips it as a file —
so a set of flows can live in your project repo and be shared with the team.

All configuration is stored locally in your browser. Runbook does not collect, transmit or
sell any data, and executes no remotely hosted code.

Source and issue tracker: https://github.com/LongHoang0887/runbook-ext
```

**Homepage / support URL:** https://github.com/LongHoang0887/runbook-ext

---

## Privacy practices tab

**Single purpose**

```
Runbook automates filling and stepping through multi-step forms on websites the user has
explicitly configured. Every action it takes on a page is defined by the user's own flow
configuration and starts with a click by the user: running a flow, picking an element, or
recording a flow, which turns the user's own clicks and typing into steps of that
configuration.
```

**Permission justifications**

`storage`
```
Stores the user's flow configuration and the status of the most recent run, so that
configuration survives browser restarts and the popup can report the outcome of a flow that
finished while the popup was closed. Local only; never transmitted.
```

`scripting`
```
Injects the step executor into the page the user is running a flow on. This is what performs
the configured fill and click actions. When the user records a flow from the options page, it
injects the recorder into the recorded tab, which turns the user's clicks and typing there
into flow steps. Both are injected together with a shared file of selector helpers. The
injected scripts are bundled with the extension; no remotely hosted code is ever loaded or
executed.
```

`tabs`
```
Reads tab URLs to decide which of the user's configured flows apply to the current page, and
to find the already-open tab of a configured app when the user picks an element or runs a
flow from the options page. Detects when a page has finished loading so a flow can continue
across a navigation in a multi-page form, and navigates the tab when a flow's goto step opens
the app's entry URL. When the user records a flow, it brings the recorded tab forward and,
after each page load in that tab, injects the recorder again so the recording continues
across a multi-page form. URLs are matched locally against the user's own patterns; never stored
beyond the current operation or transmitted.
```

`optional_host_permissions` (`*://*/*`)
```
A flow can only run on a page if the extension can inject its step executor there. Users
configure their own internal applications, whose hostnames are not known to the developer
ahead of time, so a fixed list is not possible. The extension therefore requests NO host
access at install time: access is requested at run time, for one specific origin, from a user
gesture, the first time the user runs a flow, picks an element or starts a recording on that
origin. Access is used solely to
locate the elements named by the user's own selectors and dispatch input to them, and, while
the user records a flow, to read the text of the elements the user clicks and the values the
user types in the recorded tab. The recorded steps are kept in the extension's session storage
until they are added to a flow, which the user then saves; values typed into password fields
are stored as CHANGE_ME. Page content is never transmitted.
```

**Data usage disclosures** — declare that the extension does *not* collect any of the listed
categories. See `PRIVACY.md` for the reasoning: configuration values are authored and held
locally by the user, and nothing leaves the device.

**Privacy policy URL:** https://github.com/LongHoang0887/runbook-ext/blob/main/PRIVACY.md

---

## Distribution tab

Recommended visibility: **Unlisted** — installable by link, not surfaced in store search.
Appropriate for an internal developer tool, and avoids competing on a very generic name.

---

## Graphic assets

| Asset | Spec | Source page → captured file |
|---|---|---|
| Store icon | 128×128 | `src/icons/icon128.png` (ready) |
| Screenshot 1 | 1280×800 | `tools/store/shot1.html` → `store-assets/screenshot-1.png` |
| Screenshot 2 | 1280×800 | `tools/store/shot2.html` → `store-assets/screenshot-2.png` |
| Screenshot 3 | 1280×800 | `tools/store/shot3.html` → `store-assets/screenshot-3.png` |
| Screenshot 4 | 1280×800 | `tools/store/shot4.html` → `store-assets/screenshot-4.png` (the recorder) |
| Small promo tile | 440×280 | `tools/store/tile.html` → `store-assets/promo-tile-440x280.png` |
| Marquee promo tile | 1400×560 | `tools/store/marquee.html` → `store-assets/marquee-1400x560.png` |

To capture: open the page in Chrome → DevTools (⌥⌘I) → toggle device toolbar (⇧⌘M) → set
the dimensions to the exact size → ⋮ menu → **Capture screenshot**. Save into `store-assets/`.
The pages are sized exactly to their target dimensions, so no cropping is needed.

`tools/store/verify.html` shows the three screenshots and the small tile at once for a layout
check; the marquee is not in it.

---

## Still outstanding

- Account prerequisites: one-time $5 developer registration fee, publisher display name, and
  2-Step Verification enabled on the Google account.
