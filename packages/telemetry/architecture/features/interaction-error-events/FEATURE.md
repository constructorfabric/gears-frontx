---
description: Feature specification of the telemetry interaction and error events: the dialog, key-action and caught-error calls on the client and on the microfrontend reporter, the shell's window error listeners, the two error allowances per 60 seconds, and the receiver's four package-defined names with their field allowlists.
---

# Feature: Interaction And Error Events

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-interaction-error-events`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Application Records A Dialog Or A Key Action](#application-records-a-dialog-or-a-key-action)
  - [Application Reports A Caught Error](#application-reports-a-caught-error)
  - [An Uncaught Error Or Unhandled Rejection In The Page](#an-uncaught-error-or-unhandled-rejection-in-the-page)
  - [Microfrontend Records Dialogs, Actions And Errors](#microfrontend-records-dialogs-actions-and-errors)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Name Check](#name-check)
  - [Shell Call](#shell-call)
  - [Error Allowance](#error-allowance)
  - [Error Listeners](#error-listeners)
  - [Reporter Call](#reporter-call)
  - [Receiver Entry Rebuild](#receiver-entry-rebuild)
  - [Recording A Package Entry](#recording-a-package-entry)
- [4. States (CDSL)](#4-states-cdsl)
  - [Error Listener State Machine](#error-listener-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [The Client's Four Calls](#the-clients-four-calls)
  - [Dialog And Action Records](#dialog-and-action-records)
  - [Identities And Kinds Are Valid Names](#identities-and-kinds-are-valid-names)
  - [A Caught Error Is Recorded By Kind](#a-caught-error-is-recorded-by-kind)
  - [The Window Listeners](#the-window-listeners)
  - [An Error Event Carries The Kind Only](#an-error-event-carries-the-kind-only)
  - [The Error Allowance](#the-error-allowance)
  - [The Reporter's Four Calls](#the-reporters-four-calls)
  - [The Reporter's Size](#the-reporters-size)
  - [The Receiver's Package-Defined Names](#the-receivers-package-defined-names)
  - [The Field Allowlist](#the-field-allowlist)
  - [Microfrontend Records And Attribution](#microfrontend-records-and-attribution)
  - [Through The Real Runtime](#through-the-real-runtime)
  - [The Package's Tests And Artifact Checks Pass](#the-packages-tests-and-artifact-checks-pass)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-interaction-error-events` above carries this feature's identity instead.

### 1.1 Overview

Covers three kinds of event the package defines: a dialog opened or closed, a key action, and an error. The application records a dialog and a key action under an identity the application's developer assigns. The application reports an error the application caught by a kind the application chooses. In a client with application connectors, window listeners record uncaught errors and unhandled promise rejections without application code. An error event carries the error kind only. Error events are limited per 60 seconds, so a failing connector cannot start a loop of error events. The shell's own error events and those from microfrontends have separate limits. A microfrontend records the same events through the microfrontend's reporter. The shell's receiver accepts those events as package-defined entries and rebuilds each one from the fields the event's kind has.

A few terms used throughout:
- A valid name is a string of 1 to 64 characters. Its first character is a lower-case ASCII letter, `a` to `z`. Each other character is a lower-case ASCII letter, a digit `0` to `9`, `_`, `.` or `-`. A dialog identity, an action identity and an error kind are each a valid name. `cpt-frontx-telemetry-algo-interaction-error-events-name-check` checks whether a value is a valid name.
- An action kind is `'primary'` or `'destructive'`, compared exactly.
- The package-set kinds are `uncaught_error`, for the window `error` event, and `unhandled_rejection`, for the window `unhandledrejection` event. Both are valid names.
- An application connector is a connector the application supplies. The shipped collector is not one.
- A collector-only client is a client created with no application connector. The collector of such a client is on by default, as the connector-delivery feature defines.
- An error event is a record named `frontx.error_occurred`, whether the application reported it, a window listener made the event, or the event arrived from a microfrontend.
- An error allowance is a count of the error events let through in the last 60 seconds, at most 10 of one kind and 30 of all kinds. `cpt-frontx-telemetry-algo-interaction-error-events-error-allowance` defines the allowance. Each client has two, made at construction and kept in memory for the client's life:
  - the shell allowance, for the shell's own error events, from the shell's calls and the shell's listeners;
  - the microfrontend allowance, for error entries that arrive through the receiver, shared by all microfrontends.
  Neither ever counts an event of the other.
- The monotonic clock is the page's `performance.now()`, in milliseconds. A change of the wall clock does not move the monotonic clock.
- A test connector is the connector stand-in from the package's test helpers, which keeps every record the connector's record handler receives.

The public names are:
- The client offers `recordDialogOpened(dialogId)`, `recordDialogClosed(dialogId)`, `recordAction(actionId, actionKind)` and `reportError(kind)`. The identities and the kind are strings, and `actionKind` is `'primary' | 'destructive'`, exported as the type `TelemetryActionKind`. Each call returns `undefined` and never throws.
- The reporter from `@gears-frontx/telemetry/reporter` offers the same four calls with the same parameters. Each returns `undefined` and never throws. That entry also exports the type `TelemetryActionKind`, so a microfrontend that imports only the reporter entry can name the action kind.
- No call takes a label parameter, so a visible label cannot become an identity.

The event names and their data fields are this feature's rule. The package-defined names follow the package's naming convention: the object and the past-tense action in one segment after `frontx`. Each record carries these data fields and no other:
- `frontx.dialog_opened` and `frontx.dialog_closed` carry `dialog_id`.
- `frontx.action_performed` carries `action_id` and `action_kind`.
- `frontx.error_occurred` carries `error_kind`.

How the parts connect:
- In the shell, each call runs `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`. The shell call checks the values, builds the name and the data, passes an error event through the shell allowance, and hands the record to the events manager as a call from a surface this design adds. Enrichment is contained, and the collector, the consent gate and dispatch handle the record as any record, as the event-collection, declared-events, connector-delivery and consent-gate features define.
- The window listeners are error capture's. `cpt-frontx-telemetry-algo-interaction-error-events-listeners` installs the listeners at start right after the page-lifecycle listeners, at `inst-install-page-listeners` of `cpt-frontx-telemetry-algo-connector-delivery-start`, only in a client with an application connector. The same algorithm removes the listeners at `inst-remove-page-listeners` of `cpt-frontx-telemetry-algo-connector-delivery-destroy`, after the page-lifecycle listeners, as the last teardown step. Each listener reports the listener's package-set kind through the shell call.
- In a microfrontend, each call runs `cpt-frontx-telemetry-algo-interaction-error-events-reporter-call`. The reporter builds the same name and data and buffers both as an entry of kind `'package'`, through the reporter-record algorithm of the microfrontend-reporting feature. The reporter checks nothing, installs no listener and keeps no allowance.
- In the shell's receiver, the fixed list of package-defined names holds this feature's four names. For an entry with one of them, `cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry` runs inside the entry check, after `inst-ec-drop-unknown-package` and before `inst-ec-measure` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`. The receiver entry algorithm checks the values again and rebuilds the data from the kind's field allowlist. Then `cpt-frontx-telemetry-algo-interaction-error-events-receiver-record` runs at `inst-rc-record-entry` of the receipt, after the receipt's step `inst-rc-drop-denied-period`, so an entry produced at a time whose records the consent gate drops is dropped first and uses no allowance: an accepted error entry passes through the microfrontend allowance unless the record path will drop the entry's record, and the entry is recorded through the marked record path with declared attribution.

The four calls, the window listeners and the receiver's record path are declared calls, so the consent gate measures the data of each of their records against its 2 KB data cap, as the consent-gate feature defines. These events carry short fields only, so only a plugin that adds to a record's data can bring one over the cap.

Why the client checks values and the reporter does not. The receiver must check every entry, because a payload can be built by hand. A check in the reporter would add size to every microfrontend bundle and could not tell anyone: the reporter prints nothing. So the reporter passes values as given, and the receiver refuses what is not valid and logs the refusal.

Why a valid name has this character set. The character set is the set the package-set kinds and event name segments already use, plus `-`. The set holds no space and no upper-case letter, so a sentence, a visible label or most entered text cannot pass as an identity or a kind.

Why the allowances count on the monotonic clock. A wall-clock change could otherwise end a window early or make a window last longer. A record's trigger time stays on the wall clock, as shipped.

What can throw. Nothing reaches the caller. A check that fails is logged through the shipped logger, which prints only when verbose logging is on. A failure inside the package while a call records is caught and logged the same way. A listener's handler catches and logs any failure in the same way, so the handler never raises an error event of its own.

Limits, each with its consequence. The limits are stated here and not removed by this feature:
- One `unhandled_rejection` allowance. The listener cannot tell a connector's unhandled request rejection from the application's own, so both share the shell allowance of that kind. A failing connector can use up that allowance and hide the application's unhandled rejections for the rest of the window. The connection guide tells connector authors to catch the rejections of the connector's own requests.
- One allowance for all microfrontends. Error entries from every microfrontend share the microfrontend allowance. A microfrontend that reports many errors can use up the microfrontend allowance and hide other microfrontends' reported errors for the rest of the window. Such a microfrontend cannot affect the shell allowance, so the shell's own error events are still recorded.
- An error event the consent gate drops still uses the event's allowance. Each allowance is checked before the consent gate, so an error event made while consent is denied, or unknown with holding off, or in a client whose gate is locked, counts although no connector receives the event. For up to 60 seconds after a grant, further error events of a kind that used up the kind's count, or all of them when the 30 are used, are dropped. This holds for the shell allowance and for the microfrontend allowance.
- An error reported before start uses the shell allowance. In a client with application connectors the collector is off and dispatch is not open yet, so the record is built and enriched, is not queued and is kept from connectors; the development build's inspector shows the record, and nothing delivers the record later. In a collector-only client the record is queued for the collector, as any record before start is.
- A shell that does not list these names. A reporter that offers these calls can send to a shell whose receiver's fixed list does not hold these names. That shell drops each dialog, action and error entry on its own and logs the drop, so those events are lost. The other entries in the payload are unaffected.
- Errors the package itself raises are recorded. After the listeners are installed, an error the package lets reach the window, for example a start hook that throws and that `start()` rethrows to a caller that does not catch the error, is recorded as `uncaught_error` like any other.
- A microfrontend's uncaught errors are the shell's own records. A microfrontend's code runs in the shell's window, so the shell's listeners record these errors as `uncaught_error` or `unhandled_rejection` with no microfrontend namespace.
- No error event before start or after teardown. The listeners exist only between those two steps, and a client with no application connector has none.
- A failed resource load is not recorded. The listeners are added without the capture option, and such an `error` event does not bubble to the window.
- No pairing. The client and the reporter keep no state of open dialogs. A dialog closed that was never opened is recorded as called.
- A microfrontend's invalid values reach the shell before they are dropped. These values take a place in the reporter's buffer and in the payload. The microfrontend is not told; the shell logs the drop when verbose logging is on.

Out of scope, each owned elsewhere:
- Flow and form events. The flow-events feature brings these events, with the event names in the receiver's fixed list and the events' field allowlists.
- List and tab events. The p3 requirement `cpt-frontx-telemetry-fr-list-tab-events` brings these events once the package offers them.
- A UI framework's error boundary. The error boundary lives in the templates repository and reports through `reportError`.
- The shipped DOM autocapture. The dom-autocapture feature owns DOM autocapture, and this feature does not change DOM autocapture.
- Session and navigation records. These records stay as shipped.
- The catalog version. The catalog version applies to declared events only, and these events are package-defined.
- The naming check, that a declared event name is an object followed by a past-tense action. The naming check is a lint rule in the templates repository.

Not applicable to this feature:
- Authentication, authorization and audit: the calls take developer-assigned names and nothing else. No credential passes through the calls, and nothing is audited.
- User interface and accessibility: the feature has no user interface.
- Persistence: the two error allowances live in memory and ends with the client. Nothing is stored in browser storage.
- Rollout and rollback: the calls are additive and unstable. A client without application connectors installs no listener, so what a shipped client sends does not change.
- Performance: each call does a few string checks and one record. Each allowance holds at most 30 times and 30 counts, so each check is bounded. The client runs no timer for the allowances.

### 1.2 Purpose

Realizes the dialog, key-action and error requirements, in the shell and in microfrontends. An analyst can compare dialogs and key actions across copy changes and translations, because dialogs and key actions are recorded under developer-assigned identities. A drop-off can be explained by an error, without the error's message or stack, which could leak what the user typed or how the code is built.

This feature adds four calls to the client and to the reporter. This feature attaches error capture's listeners to the client's start and teardown at the steps named in section 1.1. This feature adds four names to the receiver's fixed list, the rebuild of the entries with those names after step `inst-ec-drop-unknown-package` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`, and the microfrontend allowance at step `inst-rc-record-entry` of `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`, after that algorithm's step `inst-rc-drop-denied-period`. This feature sets `context_mfe_attribution` on this feature's package-defined entries at step `inst-mr-build-call` of `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`, as the DESIGN says of each accepted record.

**Requirements**: `cpt-frontx-telemetry-fr-dialog-events`, `cpt-frontx-telemetry-fr-action-events`, `cpt-frontx-telemetry-fr-error-events`, `cpt-frontx-telemetry-fr-event-namespace`, `cpt-frontx-telemetry-fr-mfe-reporting`, `cpt-frontx-telemetry-fr-mfe-report-scope`, `cpt-frontx-telemetry-fr-mfe-declared-attribution`, `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-nfr-non-blocking-emission`, `cpt-frontx-telemetry-nfr-unused-cost`

**Principles**: `cpt-frontx-telemetry-principle-recording-never-fails-caller`, `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-additive-cross-version`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`, `cpt-frontx-telemetry-constraint-silent-without-telemetry`, `cpt-frontx-telemetry-constraint-standalone-boundary`

**Components**: `cpt-frontx-telemetry-component-interaction-recorders`, `cpt-frontx-telemetry-component-error-capture`, `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-events-manager`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-mfe-reporter`, `cpt-frontx-telemetry-component-mfe-receiver`

**Interfaces**: `cpt-frontx-telemetry-interface-declared-capture-surface`, `cpt-frontx-telemetry-interface-reporter-entry`, `cpt-frontx-telemetry-interface-mfe-report-payload`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-application-developer` | Assigns dialog and action identities, calls the recording calls, and reports errors the application's code caught by a kind the developer chooses |
| `cpt-frontx-telemetry-actor-end-user` | Opens and closes dialogs and takes key actions; meets the errors the listeners record |
| `cpt-frontx-telemetry-actor-browser-runtime` | Dispatches the window `error` and `unhandledrejection` events the listeners receive |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client, the client's listeners, the client's shell allowance and the microfrontend allowance that all microfrontends share |
| `cpt-frontx-telemetry-actor-microfrontend` | Records dialogs, key actions and caught errors through the microfrontend's reporter; installs no error listener |
| `cpt-frontx-telemetry-actor-product-analyst` | Reads dialog and action records by identity, and error records by kind |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives these records only through the shell's connectors, under the shell's consent |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md), section 5.10
- **Design**: [DESIGN.md](../../DESIGN.md), the interaction recorders and error capture components, the receiver's package-defined entries and field allowlist, and the report payload
- **Dependencies**: The connector-delivery feature: that feature's start and destroy algorithms carry the listener install and removal steps, and that feature's record hand-off takes each record. The consent-gate feature: every record of this feature passes the gate's rules as any record does. The declared-events feature: that feature's contained enrichment applies to these records, a surface this design adds. The microfrontend-reporting feature: that feature's reporter-record and hand-over algorithms buffer and send the reporter's entries, that feature's entry check runs this feature's rebuild, and that feature's receipt and marked record path record the accepted entries. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-instrument-application`, `cpt-frontx-telemetry-usecase-measure-flow`

### Application Records A Dialog Or A Key Action

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-record-delivery`

**Success Scenarios**:
- The application opens a dialog and calls `recordDialogOpened('delete_user')`, then `recordDialogClosed('delete_user')` when the dialog closes. Each connector receives `frontx.dialog_opened` and then `frontx.dialog_closed`, each with `dialog_id` set to `delete_user` and the context fields the plugins add.
- The user confirms the deletion and the application calls `recordAction('delete_user.confirm', 'destructive')`. Connectors receive `frontx.action_performed` with `action_id` and `action_kind`.
- A collector-only client: the records are queued for the collector, as any record is.
- Consent is unknown with holding on: the records wait in the consent hold and are released on a grant.

**Error Scenarios**:
- The identity is not a valid name, for example `'Delete user'`, or the action kind is neither `'primary'` nor `'destructive'`: the call is refused and logged through the shipped logger, nothing is recorded, and the call returns `undefined`.
- The production build of a client in the state without a connector: the record path returns before building a record, as for any record.
- The call is made synchronously inside a connector handler: the record is dropped with a development notice, as for any record.
- The client is destroyed: the record path drops the record, as for any record after teardown.

**Steps**:
1. [x] - `p1` - Developer creates and starts the client as the other features specify; nothing in this flow needs an application connector - `inst-si-create`
2. [x] - `p1` - Developer calls `recordDialogOpened(dialogId)` when a dialog opens and `recordDialogClosed(dialogId)` when the dialog closes, under one identity the developer assigns to that dialog - `inst-si-dialog`
3. [x] - `p1` - Developer calls `recordAction(actionId, actionKind)` when the user takes a primary or destructive action, under an identity the developer assigns to that action - `inst-si-action`
4. [x] - `p1` - System runs `cpt-frontx-telemetry-algo-interaction-error-events-shell-call` for each call - `inst-si-run`
5. [x] - `p1` - The collector, the consent gate and dispatch handle each record as any record, as the connector-delivery and consent-gate features specify - `inst-si-deliver`
6. [x] - `p1` - **RETURN** `undefined` to the caller; no call throws - `inst-si-return`

### Application Reports A Caught Error

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-interaction-error-events-caught-error`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-record-delivery`

**Success Scenarios**:
- The application catches a failed save and calls `reportError('save_failed')`. Connectors receive `frontx.error_occurred` with `error_kind` set to `save_failed`, and nothing about the error itself.
- A collector-only client: the error event is queued for the collector. No listener is installed, and the explicit call records as any call does.
- A framework error boundary from the templates repository catches a render error and calls `reportError` with a kind the boundary sets.
- The application reports `uncaught_error` itself: the call is accepted and shares that kind's allowance.

**Error Scenarios**:
- The kind is not a valid name: the call is refused and logged, nothing is recorded, and no allowance is used.
- The kind already has 10 error events in the last 60 seconds, or all kinds together have 30: the event is dropped, nothing is printed, and the call returns `undefined`.
- The application passes an `Error` object instead of a kind: the object is not a string, so the call is refused and logged; neither the object's message nor the object's stack is recorded.

**Steps**:
1. [x] - `p1` - Developer catches an error and calls `reportError(kind)` with a kind the developer chooses - `inst-ce-call`
2. [x] - `p1` - System runs `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`, which passes the error event through `cpt-frontx-telemetry-algo-interaction-error-events-error-allowance` - `inst-ce-run`
3. [x] - `p1` - The collector, the consent gate and dispatch handle the record as any record - `inst-ce-deliver`
4. [x] - `p1` - **RETURN** `undefined` to the caller; the call never throws - `inst-ce-return`

### An Uncaught Error Or Unhandled Rejection In The Page

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error`

**Actor**: `cpt-frontx-telemetry-actor-browser-runtime`

**Realizes**: `cpt-frontx-telemetry-seq-record-delivery`

**Success Scenarios**:
- A client with an application connector is started. A script throws and nothing catches the error. The browser dispatches a window `error` event, and connectors receive `frontx.error_occurred` with `error_kind` set to `uncaught_error`.
- A promise rejects and no handler is attached. Connectors receive `frontx.error_occurred` with `error_kind` set to `unhandled_rejection`.
- The browser still reports each error in the console as usual, because the listeners do not cancel the event.

**Error Scenarios**:
- A connector's request rejects and the connector does not catch the rejection: the rejection becomes an `unhandled_rejection` error event, which goes to that connector, which fails again. The allowance stops the loop at 10 such events in the window.
- A collector-only client: no listener is installed, so nothing is recorded and what the client sends is unchanged.
- The error happens before start or after teardown: no listener is installed then, so nothing is recorded.

**Steps**:
1. [x] - `p1` - Developer starts a client created with at least one application connector; the client installs the window listeners, using `cpt-frontx-telemetry-algo-interaction-error-events-listeners` - `inst-ue-install`
2. [x] - `p1` - The browser dispatches a window `error` event for an uncaught error, or an `unhandledrejection` event for an unhandled rejection - `inst-ue-event`
3. [x] - `p1` - The listener reports the listener's package-set kind through `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`, reading nothing from the event - `inst-ue-record`
4. [x] - `p1` - Developer destroys the client; the listeners are removed at the last teardown step, using `cpt-frontx-telemetry-algo-interaction-error-events-listeners` - `inst-ue-remove`
5. [x] - `p1` - **RETURN** nothing; the listener lets the browser handle the event as the browser would without the listener - `inst-ue-return`

### Microfrontend Records Dialogs, Actions And Errors

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-interaction-error-events-microfrontend`

**Actor**: `cpt-frontx-telemetry-actor-microfrontend`

**Realizes**: `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Success Scenarios**:
- A microfrontend calls `reporter.recordDialogOpened('invoice_edit')`. The reporter buffers an entry of kind `'package'` and hands the entry over with the next batch. The shell's receiver accepts the entry, and connectors receive `frontx.dialog_opened` with `dialog_id`, the payload's namespace, the entry's reported time and declared attribution.
- A microfrontend calls `reporter.reportError('invoice_load_failed')`. The shell records the error event if the microfrontend allowance lets the error event through.

**Error Scenarios**:
- The microfrontend passes an identity, an action kind or an error kind that is not valid: the reporter buffers the value as given, and the receiver drops that entry on its own and logs the drop. The rest of the payload goes on.
- The entry's data carries fields beyond the allowlist of the entry's kind, for example a hand-built payload with a `message`: the receiver leaves those fields out and accepts the entry.
- The microfrontend allowance is used up: the receiver drops the error entry, and the rest of the payload goes on. The shell allowance is not touched.
- The shell does not accept reports, the reporter is disposed, or no report context answers when a call is made: the calls behave as `record` does, as the microfrontend-reporting feature specifies.
- The shell applies a reset or a denial after a call and before the call's entry is handed over: the receiver drops the entry, as for any entry of an older generation, and a dropped error entry uses no microfrontend allowance.

**Steps**:
1. [x] - `p1` - Developer calls one of the four calls on the microfrontend's reporter - `inst-mf-call`
2. [x] - `p1` - System runs `cpt-frontx-telemetry-algo-interaction-error-events-reporter-call`, which buffers an entry of kind `'package'` - `inst-mf-buffer`
3. [x] - `p1` - The reporter hands the reporter's buffer over as `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` defines, and the shell's handler calls `receiveReport` - `inst-mf-hand-over`
4. [x] - `p1` - The receiver runs `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`; for an entry with one of this feature's names, the receipt's entry check runs `cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry` - `inst-mf-receive`
5. [x] - `p1` - Each accepted entry is recorded using `cpt-frontx-telemetry-algo-interaction-error-events-receiver-record`, through the marked record path, and reaches the consent gate with the microfrontend mark - `inst-mf-record`
6. [x] - `p1` - **RETURN** `undefined` to the microfrontend's caller; no call throws - `inst-mf-return`

## 3. Processes / Business Logic (CDSL)

### Name Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-interaction-error-events-name-check`

The client's calls and the receiver both use this for a dialog identity, an action identity and an error kind. The reporter does not.

**Input**: A value given as a dialog identity, an action identity or an error kind

**Output**: Valid or not valid

**Steps**:
1. [x] - `p1` - **IF** the value is not a string, **RETURN** not valid - `inst-nm-check-string`
2. [x] - `p1` - **IF** the value is empty or longer than 64 characters, **RETURN** not valid - `inst-nm-check-length`
3. [x] - `p1` - **IF** the value's first character is not a lower-case ASCII letter, `a` to `z`, **RETURN** not valid - `inst-nm-check-first`
4. [x] - `p1` - **IF** any other character is not a lower-case ASCII letter, a digit `0` to `9`, `_`, `.` or `-`, **RETURN** not valid - `inst-nm-check-rest`
5. [x] - `p1` - **RETURN** valid - `inst-nm-return`

### Shell Call

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`

The client runs this algorithm for each of its four calls, and for each event a window listener receives. This algorithm runs before and after start, as any record call does.

**Input**: One call: a dialog opened or closed with its identity, an action with its identity and kind, or an error with its kind

**Output**: One record handed to the record path, or none; `undefined` to the caller

**Steps**:
1. [x] - `p1` - **TRY** the steps below - `inst-sc-try`
   1. [x] - `p1` - **IF** the call is a dialog call and the call's identity is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, log through the shipped logger that the dialog identity is not a valid name, and **RETURN** `undefined` - `inst-sc-check-dialog`
   2. [x] - `p1` - **IF** the call is an action call and the call's identity is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, or the action's kind is not exactly `'primary'` or `'destructive'`, log through the shipped logger which value is not valid, and **RETURN** `undefined` - `inst-sc-check-action`
   3. [x] - `p1` - **IF** the call is an error call and the call's kind is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, log through the shipped logger that the error kind is not a valid name, and **RETURN** `undefined`. The log names no part of the value, which could be an error's message - `inst-sc-check-error`
   4. [x] - `p1` - Build the name and the data from the checked values only: `frontx.dialog_opened` or `frontx.dialog_closed` with `dialog_id`; `frontx.action_performed` with `action_id` and `action_kind`; `frontx.error_occurred` with `error_kind`. Nothing else from the call reaches the record - `inst-sc-build`
   5. [x] - `p1` - **IF** the call is an error call and the record path will drop the record or build no record, skip the next step without using the shell allowance. That happens in exactly three cases: `window` is undefined, the events manager's teardown has closed the record path, or the call is made synchronously inside a connector handler. Without `window` the record path builds no record and prints nothing. In the other two cases the record path treats the record at step `inst-sc-record` as that path treats any record made in that state, with the log or the development notice the record path gives, and no connector receives it. A call from a destroy hook is made after `destroy()` began but before the events manager's teardown, so the record path still delivers the call's record and the error event passes through the shell allowance - `inst-sc-skip-allowance`
   6. [x] - `p1` - **IF** the call is an error call, pass the call's kind to the shell allowance, using `cpt-frontx-telemetry-algo-interaction-error-events-error-allowance`; **IF** the event is dropped, **RETURN** `undefined`, with nothing printed - `inst-sc-allowance`
   7. [x] - `p1` - Pass the name and the data to the events manager as a call from a surface this design adds, which runs `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`. Enrichment is contained, using `cpt-frontx-telemetry-algo-declared-events-contained-enrichment`, and the record passes the consent gate's rules as any record does - `inst-sc-record`
2. [x] - `p1` - **CATCH** a failure inside the package: log the failure through the shipped logger; nothing reaches the caller - `inst-sc-catch`
3. [x] - `p1` - **RETURN** `undefined` - `inst-sc-return`

### Error Allowance

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-interaction-error-events-error-allowance`

The client makes two allowances at construction, the shell allowance and the microfrontend allowance, and keeps both in memory for the client's life. Each allowance holds a list of the error events that allowance let through, each as the event's time on the monotonic clock and the event's kind, oldest first, and a count for each kind in that list. The shell call uses the shell allowance for each of the shell's own error events, from a call or a listener. The receiver uses the microfrontend allowance for each accepted error entry, from any microfrontend. No event is ever counted in both, and one allowance never reads or changes the other. The reporter has none. Each list never holds more than 30 items, and each allowance never holds more than 30 counts.

**Input**: One allowance, the shell allowance or the microfrontend allowance, and a valid error kind

**Output**: Let through or dropped, by that allowance alone

**Steps**:
1. [x] - `p1` - Read the current time from the monotonic clock - `inst-ea-now`
2. [x] - `p1` - **FOR EACH** item at the start of the list whose time is 60,000 milliseconds or more before the current time - `inst-ea-each-expired`
   1. [x] - `p1` - Remove the item, lower the count of the item's kind by one, and remove the count when the count reaches zero - `inst-ea-expire`
3. [x] - `p1` - **IF** the kind's count is 10, **RETURN** dropped - `inst-ea-check-kind`
4. [x] - `p1` - **IF** the list holds 30 items, **RETURN** dropped - `inst-ea-check-total`
5. [x] - `p1` - Add the current time and the kind at the end of the list, and raise the kind's count by one. A dropped event is not added, so a dropped event does not lengthen any window - `inst-ea-add`
6. [x] - `p1` - **RETURN** let through - `inst-ea-return`

### Error Listeners

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-interaction-error-events-listeners`

This algorithm attaches to `cpt-frontx-telemetry-algo-connector-delivery-start` right after that algorithm's step `inst-install-page-listeners`, and to `cpt-frontx-telemetry-algo-connector-delivery-destroy` at that algorithm's step `inst-remove-page-listeners`. A start that returns before the install step installs nothing: a missing `window`, a second start, a start after destroy, a production build in the state without a connector, and a destroy during the consent start pass all return earlier.

**Input**: The client's start, a window `error` or `unhandledrejection` event, or the client's teardown

**Output**: The two listeners installed or removed; an error event recorded

**Steps**:
1. [x] - `p1` - At start, **IF** the client has no application connector, install nothing; the client's collector receives no automatic error record - `inst-ls-check-connectors`
2. [x] - `p1` - At start, otherwise, add one window listener for `error` and one for `unhandledrejection`, without the capture option, right after the page-lifecycle listeners and before the shipped start steps, so a start hook that throws still leaves both listeners in place - `inst-ls-install`
3. [x] - `p1` - **IF** a window `error` event arrives, run `cpt-frontx-telemetry-algo-interaction-error-events-shell-call` as an error call with the kind `uncaught_error` - `inst-ls-on-error`
4. [x] - `p1` - **IF** an `unhandledrejection` event arrives, run `cpt-frontx-telemetry-algo-interaction-error-events-shell-call` as an error call with the kind `unhandled_rejection` - `inst-ls-on-rejection`
5. [x] - `p1` - In both handlers, read nothing from the event, neither the event's message, error, reason nor stack, and do not cancel the event, so the browser reports the event as the browser would without the listener. A failure in the handler is caught and logged through the shipped logger - `inst-ls-read-nothing`
6. [x] - `p1` - At teardown, at step `inst-remove-page-listeners` of `cpt-frontx-telemetry-algo-connector-delivery-destroy`, after the page-lifecycle listeners are removed, remove both listeners. This is the last teardown step. The removal runs also when a destroy hook or the final delivery threw, as that algorithm defines, and removing a listener that was never added does nothing - `inst-ls-remove`
7. [x] - `p1` - **RETURN** nothing - `inst-ls-return`

### Reporter Call

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-interaction-error-events-reporter-call`

The reporter runs this algorithm for each of its four calls. The reporter checks no value and prints nothing; the receiver checks every entry.

**Input**: One reporter call with the call's values, and the reporter's state

**Output**: One entry of kind `'package'` added to the buffer, dropped, or handed over with the buffer; `undefined` to the caller

**Steps**:
1. [x] - `p1` - Build the name and the data from the values as given, with the names and fields of step `inst-sc-build` of `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`; nothing else reaches the entry - `inst-rp-build`
2. [x] - `p1` - Run `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record` with that name and data, making an entry of kind `'package'` where that algorithm's step `inst-rr-make-entry` makes one of kind `'declared'`. The algorithm's disposed check, silent drop, stamp with the drop of a record that cannot be stamped, buffer limit, timer and hand-over apply unchanged, and the algorithm catches any failure - `inst-rp-record`
3. [x] - `p1` - **RETURN** `undefined`. The reporter keeps no allowance and installs no listener - `inst-rp-return`

### Receiver Entry Rebuild

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry`

The receiver's fixed list of package-defined names includes `frontx.dialog_opened`, `frontx.dialog_closed`, `frontx.action_performed` and `frontx.error_occurred`. An entry of kind `'declared'` with one of these names is still dropped at `inst-ec-drop-frontx` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`.

**Attach point**: an entry of kind `'package'` with one of the four names passes step `inst-ec-drop-unknown-package` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`, and this algorithm runs right after that step. When this algorithm returns rebuilt data, the entry check goes on at `inst-ec-measure` and `inst-ec-drop-oversize` with that data. When this algorithm drops the entry, the entry check returns the entry dropped.

**Input**: An entry of kind `'package'` with one of the four names, the entry's data as read once by the entry check, and the payload's namespace

**Output**: The entry's data rebuilt from the field allowlist of the entry's kind, or the entry dropped on its own

**Steps**:
1. [x] - `p1` - **IF** the entry has no data, drop the entry - `inst-pe-check-data`
2. [x] - `p1` - **IF** the name is `frontx.dialog_opened` or `frontx.dialog_closed`, read `dialog_id` once; **IF** the field's value is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, drop the entry; otherwise the rebuilt data is that field alone - `inst-pe-dialog`
3. [x] - `p1` - **IF** the name is `frontx.action_performed`, read `action_id` and `action_kind` once each; **IF** the identity is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, or the kind is not exactly `'primary'` or `'destructive'`, drop the entry; otherwise the rebuilt data is those two fields alone - `inst-pe-action`
4. [x] - `p1` - **IF** the name is `frontx.error_occurred`, read `error_kind` once; **IF** the field's value is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, drop the entry; otherwise the rebuilt data is that field alone. The package-set kinds are valid here too - `inst-pe-error`
5. [x] - `p1` - Leave out every other field of the data without dropping the entry, so nothing beyond the allowlist reaches a record - `inst-pe-allowlist`
6. [x] - `p1` - **IF** the entry was dropped, report the drop through the shipped logger, as the entry check reports the other drops. The log says which field is not valid and names no part of the field's value, which could be an error's message or entered text - `inst-pe-log-drop`
7. [x] - `p1` - **RETURN** the rebuilt data to the entry check, or the entry dropped - `inst-pe-return`

### Recording A Package Entry

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-interaction-error-events-receiver-record`

**Attach point**: this algorithm runs at step `inst-rc-record-entry` of `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`, after the entry check accepts an entry with one of the four names and the receipt's step `inst-rc-drop-denied-period` has not dropped the entry, in place of the plain call of `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`. Step `inst-pr-build` of this algorithm sets the attribution at step `inst-mr-build-call` of that algorithm, as the DESIGN says of each accepted record. A failure here is caught by the receipt's `inst-rc-catch-entry`, so the rest of the payload goes on.

**Input**: An entry the entry check accepted, with one of the four names and the entry's rebuilt data, and the payload's namespace

**Output**: One marked record handed on through the marked record path, or the entry dropped by the microfrontend allowance

**Steps**:
1. [x] - `p1` - **IF** the name is `frontx.error_occurred` and the record path will not drop the record, pass the entry's `error_kind` to the microfrontend allowance, using `cpt-frontx-telemetry-algo-interaction-error-events-error-allowance`; **IF** the event is dropped, **RETURN** the entry dropped, with nothing printed. Two of the cases of step `inst-sc-skip-allowance` of `cpt-frontx-telemetry-algo-interaction-error-events-shell-call` can occur here, because a receipt never runs without `window`: the events manager's teardown has closed the record path, or the receipt runs synchronously inside a connector handler. Such an entry uses no allowance and goes on to step `inst-pr-record`, where the record path drops the record. The shell allowance is not read or changed - `inst-pr-allowance`
2. [x] - `p1` - Build the record call as step `inst-mr-build-call` of `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record` does, and give the record call `context_mfe_attribution` set to `'declared'`, beside `context_mfe_namespace` and `context_mfe_produced_time`, as for a declared entry - `inst-pr-build`
3. [x] - `p1` - Run the rest of `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record` from that algorithm's step `inst-mr-pass`, so the record reaches the consent gate with the microfrontend mark - `inst-pr-record`
4. [x] - `p1` - **RETURN** the record handed on - `inst-pr-return`

## 4. States (CDSL)

### Error Listener State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-interaction-error-events-listeners`

One machine per client. A collector-only client stays in not installed until destroy. The client is single-use, so no state returns to not installed.

**States**: not installed, installed, removed

**Initial State**: not installed

**Transitions**:
1. [x] - `p1` - **FROM** not installed **TO** installed **WHEN** start reaches the install step in a client with at least one application connector - `inst-lst-install`
2. [x] - `p1` - **FROM** not installed **TO** not installed **WHEN** a client without application connectors starts, or start returns before the install step; the explicit calls still record - `inst-lst-none`
3. [x] - `p1` - **FROM** installed **TO** installed **WHEN** a window `error` or `unhandledrejection` event arrives; one error event is recorded if the shell allowance lets the event through - `inst-lst-event`
4. [x] - `p1` - **FROM** installed **TO** removed **WHEN** teardown reaches the last teardown step - `inst-lst-remove`
5. [x] - `p1` - **FROM** not installed **TO** removed **WHEN** destroy runs; there is nothing to remove - `inst-lst-destroy-unstarted`

## 5. Definitions of Done

Unit tests use the test connector and the package's existing test helpers, under both build-kind values where a notice or the production build matters. Tests that need time use fake timers, which also control the monotonic clock.

### The Client's Four Calls

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-client-calls`

The client **MUST** offer `recordDialogOpened(dialogId)`, `recordDialogClosed(dialogId)`, `recordAction(actionId, actionKind)` and `reportError(kind)`. Each **MUST NOT** take a label parameter. Each **MUST** return `undefined` and **MUST NOT** throw, also when a value is not valid or a plugin hook throws.

**Verification**: A type test asserts that `recordAction` with a third argument fails to compile, that `recordDialogOpened` with a second argument fails to compile, that an action kind other than the two values fails to compile, and that a correct call of each compiles and returns `undefined`. Unit tests call each with valid and invalid values, and with a plugin whose event hook throws, and assert that no call throws and each returns `undefined`.

**Implements**:
- `cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction`
- `cpt-frontx-telemetry-flow-interaction-error-events-caught-error`
- `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`

**Touches**:
- Entities: `Record`

### Dialog And Action Records

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-dialog-action`

A dialog call **MUST** record `frontx.dialog_opened` or `frontx.dialog_closed` with `dialog_id` and no other data field. An action call **MUST** record `frontx.action_performed` with `action_id` and `action_kind` and no other data field. Each record **MUST** pass the record path and the consent gate as any record does, and in a collector-only client **MUST** reach the collector queue.

**Verification**: A unit test with the test connector calls each dialog call and the action call with each action kind, and asserts each record's name and that the record's data has exactly the expected keys and values. A unit test in a collector-only client asserts the records are in the collector queue. A unit test with consent unknown and holding on asserts the records are held and reach the test connector on a grant.

**Implements**:
- `cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction`
- `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`

**Touches**:
- Entities: `Record`, `Consent state`

### Identities And Kinds Are Valid Names

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-names`

The client **MUST** refuse a dialog identity, an action identity or an error kind that is not a valid name, and an action kind that is not `'primary'` or `'destructive'`. A refused call **MUST** be logged through the shipped logger, **MUST** record nothing and **MUST NOT** use the shell allowance.

**Verification**: Unit tests assert that names of 1 and 64 characters are accepted and one of 65 is refused, and that each of these is refused: an empty string, a name starting with a digit, `_` or `-`, a name with an upper-case letter, a space or another character outside the set, and a value that is not a string, an `Error` object among them. For each refused call the unit tests assert one logger call that holds no part of the value, and no record at the test connector. A unit test makes 30 refused `reportError` calls, then 30 valid calls with distinct kinds, and asserts that all 30 are recorded. A unit test refuses an action kind of `'secondary'`.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-name-check`
- `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`

**Touches**:
- Entities: `Record`

### A Caught Error Is Recorded By Kind

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-caught-error`

`reportError(kind)` **MUST** record `frontx.error_occurred` with `error_kind` and no other data field, whether or not the listeners are installed. The call **MUST** accept the package-set kinds, which share an allowance with the listeners.

**Verification**: A unit test with the test connector reports a kind and asserts the record. A unit test in a collector-only client reports a kind and asserts the record is in the collector queue. A unit test reports `unhandled_rejection` 10 times, then lets the listener receive one more `unhandledrejection` event within the window, and asserts 10 error events of that kind.

**Implements**:
- `cpt-frontx-telemetry-flow-interaction-error-events-caught-error`
- `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`

**Touches**:
- Entities: `Record`

### The Window Listeners

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-listeners`

A client with at least one application connector **MUST** install the window `error` and `unhandledrejection` listeners at start, right after the page-lifecycle listeners, and **MUST** remove them at the end of teardown. A collector-only client **MUST** install neither, and that client's collector **MUST** receive no automatic error record. A start that returns before the install step **MUST** install neither. The listeners **MUST NOT** cancel the event.

**Verification**: A unit test spies on `window.addEventListener` and `removeEventListener`, starts a client with a test connector, and asserts both listeners are added after the page-lifecycle listeners and removed after the page-lifecycle listeners at destroy, also when a destroy hook throws. The test dispatches an `error` event and an `unhandledrejection` event, each created with `cancelable: true`, and asserts two records with the two package-set kinds, and that neither event's `defaultPrevented` is set. A unit test starts a collector-only client, asserts that neither listener is added, dispatches both events, and asserts that the collector queue holds no `frontx.error_occurred` record and equals the queue of the same run without the events. A unit test spies on `window.addEventListener` and `removeEventListener`, and asserts that neither listener is added before start and that both are removed at destroy. A unit test calls the listeners' handlers with a `reportError` that throws, and asserts that nothing escapes and that the failure is logged with the failure's message. A unit test asserts that a failed image load dispatched as a non-bubbling `error` event is not recorded.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-listeners`
- `cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error`
- `cpt-frontx-telemetry-state-interaction-error-events-listeners`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Record`, `Connector`

### An Error Event Carries The Kind Only

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-kind-only`

An error event **MUST** carry `error_kind` as its only data field, and **MUST NOT** carry an error's message or stack, from a listener, from a call or from a microfrontend.

**Verification**: A unit test dispatches, in a started client with a test connector, an `ErrorEvent` carrying an `Error` with a message and a stack, and an `unhandledrejection` event whose reason is such an `Error`, and asserts that each error event's data has exactly one key, `error_kind`, and that no field of the record holds the message or any line of the stack. The browser test `e2e/error-capture.spec.ts` throws such an `Error` from a timer callback and rejects a promise with one for real, and asserts the same. A receiver test sends an error entry whose data also carries `message` and `stack`, and asserts the record's data has only `error_kind`.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-listeners`
- `cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry`

**Touches**:
- Entities: `Record`

### The Error Allowance

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-allowance`

The client **MUST** record at most 10 of the shell's own error events of the same kind and at most 30 of all kinds in any 60 seconds on the monotonic clock, under the shell allowance, and **MUST** drop further ones, with nothing printed. Error entries that arrive through the receiver **MUST** be limited by the microfrontend allowance, with the same numbers, shared by all microfrontends. Neither allowance **MUST** ever count an event of the other. A dropped event **MUST NOT** count. A shell error call or a microfrontend error entry whose record the record path drops, because the events manager's teardown has closed the record path or the call is made inside a connector handler, **MUST NOT** use an allowance. A shell error call made from a destroy hook, whose record is still delivered, **MUST** use the shell allowance. Each allowance **MUST** hold at most 30 items.

**Verification**: The two tests the DESIGN names. A unit test with a connector whose request always rejects without the promise being returned delivers each rejection to the `unhandledrejection` listener by dispatching the event, as happy-dom does not dispatch that event, and asserts that error events of that kind stop at 10 in the window. The browser test `e2e/error-capture.spec.ts`, in Chromium, has a connector whose record handler makes a request that always rejects and that the handler neither catches nor returns, and asserts that `unhandled_rejection` events stop at 10. A unit test reports 40 distinct kinds and asserts the total stops at 30. Besides these, a unit test reports 10 events of one kind, advances the clock by 59,999 milliseconds and asserts the next one is dropped, then advances the clock by one more millisecond and asserts the next one is recorded. A unit test asserts that an event dropped by the allowance does not keep a kind blocked after the window of the events let through ends. A unit test sends 12 microfrontend error entries of one kind through `receiveReport`, asserts that 10 are recorded, then makes 10 `reportError` calls of that kind and asserts that all 10 are recorded. The reverse test makes 12 `reportError` calls of one kind, asserts that 10 are recorded, then sends 10 microfrontend error entries of that kind and asserts that all 10 are recorded. A unit test sends 40 microfrontend error entries of distinct kinds from two namespaces and asserts the total stops at 30. A unit test makes 10 `reportError` calls of one kind from inside a connector handler and asserts that 10 calls of that kind outside a handler are then recorded. A unit test sends 10 microfrontend error entries of one kind through `receiveReport` from inside a connector's record handler, asserts that none is recorded, then sends one entry of that kind outside a handler and asserts that the entry is recorded. A unit test has a plugin's destroy hook make 50 `reportError` calls of one kind and asserts that at most 10 reach the connector; another has a destroy hook dispatch 20 `ErrorEvent`s and asserts the same cap. A unit test makes `reportError` calls after destroy and asserts that none reaches a connector.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-error-allowance`
- `cpt-frontx-telemetry-algo-interaction-error-events-shell-call`
- `cpt-frontx-telemetry-algo-interaction-error-events-receiver-record`

**Touches**:
- Entities: `Record`

### The Reporter's Four Calls

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-reporter-calls`

The reporter **MUST** offer the same four calls with the same parameters, and no label parameter. Each **MUST** buffer an entry of kind `'package'` with the name and data fields of section 1.1, through the reporter-record algorithm, and **MUST** return `undefined` and never throw. The reporter **MUST NOT** check the values, print anything, install an error listener or keep an allowance.

**Verification**: A type test asserts the same signatures and failures as for the client. Unit tests with a send function that keeps each payload call each reporter call, flush, and assert each entry's kind, name, data and production time. The unit tests assert that an invalid identity is sent as given, that `window.addEventListener` is called only for the two page listeners, that every console method stays silent, and that calls after `dispose()` or while the shell does not accept reports send nothing.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-reporter-call`
- `cpt-frontx-telemetry-flow-interaction-error-events-microfrontend`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`

### The Reporter's Size

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-reporter-size`

The reporter entry with the four calls **MUST** stay within the size limit the package's size check, `scripts/check-reporter-size.mjs`, enforces.

**Verification**: That size check runs in the package build and passes.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-reporter-call`

**Touches**:
- Entities: `ReportPayload`

### The Receiver's Package-Defined Names

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-receiver-names`

The receiver's fixed list of package-defined names **MUST** include `frontx.dialog_opened`, `frontx.dialog_closed`, `frontx.action_performed` and `frontx.error_occurred`. The receiver **MUST** accept those names only on an entry of kind `'package'`, and **MUST** drop, each on its own, a package-defined entry with any other name and a declared entry in `frontx`.

**Verification**: Receiver tests send one payload mixing a valid entry of each of the four names with an entry of kind `'package'` named `frontx.unknown`, and an entry of kind `'declared'` named `frontx.dialog_opened`, and assert that only the four valid entries reach the test connector, in payload order.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry`
- `cpt-frontx-telemetry-flow-interaction-error-events-microfrontend`

**Touches**:
- Entities: `ReportPayload`

### The Field Allowlist

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-allowlist`

The receiver **MUST** rebuild each entry with one of the four names from the field allowlist of the entry's kind, reading each field once, and **MUST** leave out every other field. The receiver **MUST** drop, on its own and logged, an entry with no data, with an identity or an error kind that is not a valid name, or with an action kind other than the two values.

**Verification**: Receiver tests send entries with extra data fields, `label`, `message`, `stack` and a nested object among them, and assert each record's data has exactly the fields of the entry's kind. The tests send entries with no data, with `dialog_id` of `'Edit Invoice'`, with an `action_id` of 65 characters, with `action_kind` of `'secondary'`, and with an `error_kind` that is a number, and assert each is dropped with one logger call that holds no part of the value, while the rest of the entry's payload reaches the test connector. A receiver test passes a data object whose `dialog_id` getter returns a valid name on the first read and an invalid one after, and asserts the record carries the first value.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry`
- `cpt-frontx-telemetry-algo-interaction-error-events-name-check`

**Touches**:
- Entities: `ReportPayload`, `Record`

### Microfrontend Records And Attribution

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-mfe-records`

A record from an accepted entry with one of the four names **MUST** carry `context_mfe_namespace`, `context_mfe_produced_time` and `context_mfe_attribution` set to `'declared'`, and **MUST** reach the consent gate with the microfrontend mark.

**Verification**: A receiver test sends an entry of each of the four names and asserts each record carries the three fields. A test with consent unknown sends 501 microfrontend dialog entries, grants, and asserts the test connector receives the newest 500, so the entries were held within the microfrontend limit.

**Implements**:
- `cpt-frontx-telemetry-algo-interaction-error-events-receiver-record`
- `cpt-frontx-telemetry-flow-interaction-error-events-microfrontend`

**Touches**:
- Entities: `Record`

### Through The Real Runtime

- [x] `p2` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-runtime`

The reporter's calls **MUST** reach a shell connector through the real microfrontend runtime and type system.

**Verification**: The integration test of `cpt-frontx-telemetry-dod-microfrontend-reporting-runtime-forwarding` includes a case: the microfrontend calls `recordDialogOpened` and `reportError`, and the test asserts that the shell's test connector receives `frontx.dialog_opened` and `frontx.error_occurred` with the fields of each and the declared namespace.

**Implements**:
- `cpt-frontx-telemetry-flow-interaction-error-events-microfrontend`

**Constraints**: `cpt-frontx-telemetry-constraint-standalone-boundary`

**Touches**:
- Entities: `ReportPayload`, `Record`

### The Package's Tests And Artifact Checks Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-interaction-error-events-checks-pass`

The package's checks **MUST** keep passing, and `cfs validate` **MUST** report no error.

**Verification**: The package's type check, lint, test run and build, with the package's post-build check and size check, pass in full, and `cfs validate` reports 0 errors.

**Touches**:
- Entities: `Record`

## 6. Acceptance Criteria

- [x] The client and the reporter offer `recordDialogOpened`, `recordDialogClosed`, `recordAction` and `reportError`, with no label parameter; each returns `undefined` and never throws.
- [x] Dialog events carry `dialog_id`, the action event carries `action_id` and `action_kind`, and the error event carries `error_kind`, each and nothing else.
- [x] An identity or a kind that is not a valid name, or an action kind that is not `'primary'` or `'destructive'`, is refused and logged, in the client and in the receiver.
- [x] A client with an application connector records `uncaught_error` and `unhandled_rejection` from the client's window listeners, installed at start and removed at the end of teardown; a collector-only client installs none, and what a collector-only client sends is unchanged.
- [x] A caught error is recorded by the kind the caller gives, with or without the listeners; no error event carries a message or a stack.
- [x] The shell records at most 10 of the shell's own error events of one kind and 30 of all kinds in any 60 seconds, and drops the rest; error entries from microfrontends have a separate allowance with the same numbers, shared by all microfrontends, so no microfrontend can use up the shell's.
- [x] The receiver accepts the four names only as package-defined entries, rebuilds each entry from the entry's field allowlist, and gives the record the microfrontend's declared attribution and mark.
- [x] Every record of this feature passes the consent gate like any other record.
- [x] The reporter stays within the size limit the reporter's size check enforces.
- [x] The package's checks pass and `cfs validate` reports no error.
