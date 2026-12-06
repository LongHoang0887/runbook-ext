# Privacy Policy — Runbook

_Last updated: 5 December 2026_

Runbook is a browser extension that replays multi-step form flows on web applications you
configure. This policy describes every piece of data it touches.

## Summary

Runbook sends nothing anywhere. It has no server, makes no network requests of its own,
contains no analytics or telemetry, and loads no remotely hosted code. Everything it stores
stays in your browser's extension storage on your own device.

## What is stored

**1. Your configuration.** The JSON document you enter on the options page — application
names, URL patterns, flow names and the ordered steps of each flow. Because you author the
steps, this may include values you choose to type as form input, such as names or email
addresses. Runbook stores these values verbatim, in plain text, exactly as you entered them.
It does not inspect, classify or transmit them.

**2. The last run status.** After each step, Runbook records the outcome of the run in
progress — the step number, the action and selector, any error message, the id of the tab it
ran in, and a timestamp. This exists so the popup can still show you what happened if it was
closed while a flow was running. It is overwritten by the next run.

Both are held in `chrome.storage.local`, which is local to your browser profile and is not
synced to a Google account by Runbook.

**3. A recording that has not been added to a flow yet.** While you record a flow, the steps
recorded so far are held in `chrome.storage.session`, together with the ids of the recorded tab
and the options tab and the position and name of the flow. This storage is kept in memory and
is cleared when the browser closes or the extension is reloaded. The options page removes the
recording from there as soon as it has added the steps to the flow in the editor.

## What is not collected

Runbook does not collect, transmit, sell or share personally identifiable information,
health information, financial information, authentication information, personal
communications, location, web history, or user activity. It does not track you across sites,
build a profile, or serve advertising.

## Page access

Runbook needs permission to access the pages you run flows on, because filling a form
requires running its step executor inside that page. When a flow runs, that access is used for
one thing: locating the elements named by your own selectors and dispatching input to them.
Runbook does not transmit page contents, and it only acts on a page when you run a flow from
its popup or with the editor's Run button, or press the editor's Pick or Record button.

A recording is started with the Record button on the options page and runs in one tab of the
app, chosen by the app's URL patterns. While it runs, Runbook reads what you do in that tab to
turn it into steps: the text of the buttons and links you click, the labels of the radio
buttons you choose, the text of the option or suggestion you pick, the values you type, and
the element ids and names that make up each step's selector. To check that a step will find
the same element when it runs, it also compares that text with the text of the other buttons,
links and radio button labels on the page; that text is not kept. Values typed into password fields are stored as the placeholder
`CHANGE_ME`. The steps stay in `chrome.storage.session` until they are added to the flow, and
become part of your configuration in `chrome.storage.local` when you save. Nothing recorded is
transmitted.

## Data retention and removal

Everything is removed when you uninstall the extension, which clears its local storage. You
can also clear the configuration yourself at any time by editing it on the options page.

## A caution about what you put in flows

Because flow values are stored in plain text and appear in exported JSON files, do not put
real credentials, production secrets, or real customer data into a flow. Use test data.

## Contact

Questions or issues: https://github.com/LongHoang0887/runbook-ext/issues
