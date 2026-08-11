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
describe the path once as JSON and run it with one click.

Built for developers and testers working on internal applications — it was written against
Axon Ivy / JSF / PrimeFaces process screens, but works on any http/https page.

• Steps: fill, type, click, clickByText, select, check, radioByLabel, setText, waitFor,
  waitForNavigation, sleep
• Survives full page navigations, so a flow can walk an entire multi-page wizard
• Handles framework-specific widgets: PrimeFaces dropdowns, autocompletes that only search
  on keystrokes, and ajax panels that re-render mid-flow
• Config is a single JSON document you can export, version and share with your team
• Progress and failures are reported per step, naming the exact step and selector

All configuration is stored locally in your browser. Runbook does not collect, transmit or
sell any data, and executes no remotely hosted code.
```

**Homepage / support URL:** https://github.com/long-vo/meso.runbook

---

## Privacy practices tab

**Single purpose**

```
Runbook automates filling and stepping through multi-step forms on websites the user has
explicitly configured. Every action it takes is defined by the user's own JSON configuration
and is triggered by the user clicking a flow.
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
the configured fill and click actions. The injected script is bundled with the extension;
no remotely hosted code is ever loaded or executed.
```

`tabs`
```
Reads the active tab's URL to decide which of the user's configured flows apply to the current
page, and detects when a page has finished loading so a flow can continue across a navigation
in a multi-page form.
```

`optional_host_permissions` (`*://*/*`)
```
A flow can only run on a page if the extension can inject its step executor there. Users
configure their own internal applications, whose hostnames are not known to the developer
ahead of time, so a fixed list is not possible. The extension therefore requests NO host
access at install time: access is requested at run time, for one specific origin, from a user
gesture, the first time the user launches a flow on that origin. Access is used solely to
locate the elements named by the user's own selectors and dispatch input to them; page
content is never read, stored or transmitted.
```

**Data usage disclosures** — declare that the extension does *not* collect any of the listed
categories. See `PRIVACY.md` for the reasoning: configuration values are authored and held
locally by the user, and nothing leaves the device.

**Privacy policy URL:** https://github.com/long-vo/meso.runbook/blob/main/PRIVACY.md

---

## Distribution tab

Recommended visibility: **Unlisted** — installable by link, not surfaced in store search.
Appropriate for an internal developer tool, and avoids competing on a very generic name.

---

## Graphic assets

| Asset | Spec | Source page |
|---|---|---|
| Store icon | 128×128 | `icons/icon128.png` (ready) |
| Screenshot 1 | 1280×800 | `tools/store/shot1.html` |
| Screenshot 2 | 1280×800 | `tools/store/shot2.html` |
| Screenshot 3 | 1280×800 | `tools/store/shot3.html` |
| Small promo tile | 440×280 | `tools/store/tile.html` |
| Marquee promo tile | 1400×560 | optional, not prepared |

To capture: open the page in Chrome → DevTools (⌥⌘I) → toggle device toolbar (⇧⌘M) → set
the dimensions to the exact size → ⋮ menu → **Capture screenshot**. Save into `store-assets/`.
The pages are sized exactly to their target dimensions, so no cropping is needed.

`tools/store/verify.html` shows all four at once for a layout check.

---

## Still outstanding

- Account prerequisites: one-time $5 developer registration fee, publisher display name, and
  2-Step Verification enabled on the Google account.
