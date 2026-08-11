# Privacy Policy — Runbook

_Last updated: 11 August 2026_

Runbook is a browser extension that replays multi-step form flows on web applications you
configure. This policy describes every piece of data it touches.

## Summary

Runbook sends nothing anywhere. It has no server, makes no network requests of its own,
contains no analytics or telemetry, and loads no remotely hosted code. Everything it stores
stays in your browser's local extension storage on your own device.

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

## What is not collected

Runbook does not collect, transmit, sell or share personally identifiable information,
health information, financial information, authentication information, personal
communications, location, web history, or user activity. It does not track you across sites,
build a profile, or serve advertising.

## Page access

Runbook needs permission to access the pages you run flows on, because filling a form
requires running its step executor inside that page. That access is used for one thing:
locating the elements named by your own selectors and dispatching input to them. Runbook does
not read, copy, store or transmit page contents, and it only acts on a page when you click a
flow in its popup.

## Data retention and removal

Everything is removed when you uninstall the extension, which clears its local storage. You
can also clear the configuration yourself at any time by editing it on the options page.

## A caution about what you put in flows

Because flow values are stored in plain text and appear in exported JSON files, do not put
real credentials, production secrets, or real customer data into a flow. Use test data.

## Contact

Questions or issues: https://github.com/long-vo/meso.runbook/issues
