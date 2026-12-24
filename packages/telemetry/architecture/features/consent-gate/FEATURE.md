---
description: Feature specification of the telemetry consent gate: the consent state and its two options, the effective state, the hold, identify and identity reset under consent, the start-time consent pass, the re-grant field removal, and the destroy drop.
---

# Feature: Consent Gate And Identity Under Consent

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-consent-gate`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Application Sets Consent](#application-sets-consent)
  - [Application Identifies And Resets The User](#application-identifies-and-resets-the-user)
  - [Connector Author Reads Consent And Identity Changes](#connector-author-reads-consent-and-identity-changes)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Effective Consent State](#effective-consent-state)
  - [Consent Rules Applied To A Frozen Copy](#consent-rules-applied-to-a-frozen-copy)
  - [Hold Add And Evict](#hold-add-and-evict)
  - [Gate Operation Queue](#gate-operation-queue)
  - [Consent Change](#consent-change)
  - [Time A Denial Ended](#time-a-denial-ended)
  - [Identity Through The Gate](#identity-through-the-gate)
  - [Identity Reset](#identity-reset)
  - [Start-Time Consent Pass](#start-time-consent-pass)
  - [Destroy Drop](#destroy-drop)
  - [Re-Grant Field Removal](#re-grant-field-removal)
- [4. States (CDSL)](#4-states-cdsl)
  - [Consent State Machine](#consent-state-machine)
  - [Re-Grant Marker State Machine](#re-grant-marker-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [No Delivery Before A Grant](#no-delivery-before-a-grant)
  - [A Grant Releases What Waited, In Order](#a-grant-releases-what-waited-in-order)
  - [Unset Counts As Granted](#unset-counts-as-granted)
  - [The Collector Is Unchanged](#the-collector-is-unchanged)
  - [The Hold Is Bounded](#the-hold-is-bounded)
  - [Holding Switched Off](#holding-switched-off)
  - [A Denial Drops What Waited](#a-denial-drops-what-waited)
  - [The Start Pass](#the-start-pass)
  - [The Start Pass Shows A Development Hint](#the-start-pass-shows-a-development-hint)
  - [Destroy During The Start Pass](#destroy-during-the-start-pass)
  - [Identity Reset](#identity-reset-1)
  - [The Re-Grant Rule](#the-re-grant-rule)
  - [An Identity Supplied Before Start Is Kept](#an-identity-supplied-before-start-is-kept)
  - [The Destroy Drop And The Closed Gate](#the-destroy-drop-and-the-closed-gate)
  - [The Same Effective State Passes Nothing](#the-same-effective-state-passes-nothing)
  - [The Consent Handler Receives A Typed State](#the-consent-handler-receives-a-typed-state)
  - [One Operation At A Time](#one-operation-at-a-time)
  - [The Queue Drain Is Capped](#the-queue-drain-is-capped)
  - [Invalid Input And Non-Blocking Calls](#invalid-input-and-non-blocking-calls)
  - [Nothing Is Copied For A Dropped Record](#nothing-is-copied-for-a-dropped-record)
  - [The Time A Denial Ended Is Kept](#the-time-a-denial-ended-is-kept)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-consent-gate` above carries this feature's identity instead.

### 1.1 Overview

Covers how the end user's consent decides what the application's connectors receive. A connector is an object the application writes for the application's own analytics backend. The application asks the user for consent, stores the answer and tells the client. The consent gate then lets records and the user's identity through, holds both, or drops both. This feature replaces the pass-through step of the connector-delivery feature with the consent rules, and adds the consent state, the two consent options, the hold, the identity reset and the start-time consent pass. In a client with application connectors the gate also tells the identifier store the effective state, has the store replace the session and device identifier on a reset and on a denial, tells the client of each denial the gate applies, closes the store on destroy, has tab sync announce a consent change and an identity reset the application made in this tab, and runs a reset another tab reports without announcing that reset. The identifier-storage feature says what the store does, and the tab-sync feature says what tab sync does.

A few terms used throughout:
- The consent state is one value, `TelemetryConsentState`: `'unknown'`, `'granted'` or `'denied'`. The consent state starts as unknown.
- The effective state is the set state, except that unknown counts as granted when the option `unsetCountsAsGranted` is on. Every rule below reads the effective state. With that option on, the gate has no unknown state and holds nothing.
- A locked gate is the gate of a client with application connectors and no consent source. The effective state of a locked gate is denied whatever the application sets and whatever `unsetCountsAsGranted` says, so the client's connectors receive the denied state once from the start pass, and after that no record, no identity change and no consent change. A locked gate shows no start-pass hint. The consent-source feature defines the lock. A locked gate is not the closed gate of the destroy drop: a locked gate applies every rule below, and only the effective state differs.
- The hold is the gate's store of records that wait for an answer, first in, first out by arrival at the gate. The hold's shell limit holds up to 1000 of the shell's own records. The microfrontend-reporting feature attaches a second limit to the hold, the microfrontend limit, for records the receiver marks as microfrontend records. A held identity is the identity the application supplied while consent was unknown, or a cleared identity that a reset left there. A held identity waits beside the hold. A kept identity is the latest identity the application supplied before the client started.
- The denied-end time is the time, on the page's monotonic clock as milliseconds since the epoch (`performance.timeOrigin + performance.now()`, rounded to a whole millisecond), at which the effective state last changed from denied to granted or unknown. The gate has none while the effective state has never stopped being denied. The microfrontend receiver reads the denied-end time through the gate's internal accessor and drops a reported record produced at or before that time, so a record a microfrontend made while consent was denied, or before a denial, does not reach a connector after a later grant. The denied-end time is not part of the public API.
- A frozen copy is the JSON-like deep copy of a record, locked against change, that the connector-delivery stage makes. Connector dispatch is the part that calls every connector's handlers.
- The user fields are the top-level record keys `context_user_id`, `context_user_distinct_id`, `context_user_email`, `context_user_username`, `context_user_first_name` and `context_user_last_name`. The key `context_user_data` is not one of the user fields.
- A development notice is a console message that only the development build shows.
- A client with application connectors is a client created with at least one connector the application supplies. The shipped collector is not an application connector.

The consent options live under one configuration option, `consent`, with two optional settings:
- `unsetCountsAsGranted`, default `false`: an unknown state, whether the state was never set or was set to unknown, counts as granted. The option is on only when the value is exactly `true`.
- `holdWhileUnknown`, default `true`: records made while the effective state is unknown wait in the hold. With `false`, those records are dropped. The option is off only when the value is exactly `false`.

The client gains two methods, `setConsent(state)` and `resetIdentity()`. The shipped `identify(id)` keeps its name and behaviour and also goes through the gate. A connector's consent handler, `onConsentChange(state: TelemetryConsentState)`, keeps its place in the connector contract; only the type of the handler's argument narrows from `unknown`.

Out of scope, and touched only where a step meets one of these:
- The collector path. The gate applies only to connectors the application supplies. The shipped collector delivery is unchanged, including for an application that sets no consent.
- The microfrontend reporter and receiver. A microfrontend has no path to consent or identity. The microfrontend-reporting feature brings the receiver and the microfrontend limit of 500 records, which attaches to this feature's hold algorithm, `cpt-frontx-telemetry-algo-consent-gate-hold`. That feature also brings the receiver's microfrontend mark and the gate's development notice for a microfrontend record dropped because that limit is full. That feature also changes the start notice of step `inst-sp-hint-notice` so that, with unknown and holding on, the notice names both limits. That limit never displaces the shell's records. A record without the receiver's mark is the shell's own. The receiver's drop of a record produced at or before the denied-end time belongs to that feature too; this feature only keeps the time and gives that time through the internal accessor.
- Where the session and device identifiers are kept: the mode, the removal of the stored keys and the replacement of the identifiers on a reset belong to the identifier-storage feature. The gate only calls the store. Keeping both identifiers always in memory, with no stored identifier at all, is out of scope.
- Measurements. Nothing calls a connector's handler for a measurement.
- Persisting or asking for consent. The application does both.
- The other open tabs: the channel, the messages and when a message from another tab is applied belong to the tab-sync feature, and reading the consent source belongs to the consent-source feature. The gate only asks tab sync to announce, and runs a reset another tab reports.

### 1.2 Purpose

Realizes the consent and identity requirements, and the consent half of the sequence `cpt-frontx-telemetry-seq-connector-delivery-under-consent`. No connector may receive a record, or an identifier, that the user has not allowed. A user who has not answered yet loses nothing the application wants to keep: records wait, up to a bound, until the answer arrives.

This feature replaces the step `inst-pass-at-once` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through` with the consent rules. This feature attaches at the start attach point, between `inst-open-dispatch` and `inst-install-page-listeners` of `cpt-frontx-telemetry-algo-connector-delivery-start`, and at the destroy attach point, between `inst-close-dispatch` and `inst-remove-page-listeners` of `cpt-frontx-telemetry-algo-connector-delivery-destroy`. This feature changes the connector-delivery feature in one place: that feature's pass-at-once step is replaced by the consent rules, and that feature's copy step moves into the consent rules. The feature names the start and destroy points. Within the start point, the tab-sync feature opens the tab-sync channel before this feature's start pass and posts the pending announcements right after that pass, or drops them when the pass throws; the tab-sync close at destroy comes before connectors are flushed, outside this feature's destroy point.

**Requirements**: `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-fr-identity-consent`, `cpt-frontx-telemetry-nfr-non-blocking-emission`

**Principles**: `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-sdk-owned-identity`

**Components**: `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-connector-dispatch`, `cpt-frontx-telemetry-component-identifier-store`, `cpt-frontx-telemetry-component-tab-sync`

**Interfaces**: `cpt-frontx-telemetry-interface-connector`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-application-developer` | Chooses the two consent options, tells the client the consent state, identifies and resets the user, and writes connectors that read consent and identity changes |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client, so the only consent state and identity, for the whole application |
| `cpt-frontx-telemetry-actor-end-user` | Gives or refuses consent through the application's own consent screen; the gate acts on the answer the application passes on |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives records and identity only through a connector, and only while consent allows both |
| `cpt-frontx-telemetry-actor-microfrontend` | Has no path to consent or identity; the microfrontend's records reach connectors through the shell's client under the shell's consent |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **ADR**: [ADR/0001-declared-capture-connector-delivery.md](../../ADR/0001-declared-capture-connector-delivery.md)
- **Dependencies**: The connector-delivery feature: this feature replaces that feature's pass-through step and attaches at that feature's named points in start and destroy. That feature's frozen copy, record dispatch and signal dispatch are used unchanged. The event-collection feature: `identify` keeps its shipped stamping through the user-info manager, which gains one clear operation here. The identifier-storage feature: in a client with application connectors the gate calls that feature's store at start, at every consent change, on a reset and at destroy, and that feature defines what the store does. The tab-sync feature: in a client with application connectors the gate asks tab sync to announce the application's own consent changes and resets, and runs a reset another tab reports through the gate's operation queue. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

### Application Sets Consent

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-gate-set-consent`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- The application creates the client with the default options. Records made before the user answers wait in the hold. When the application calls `setConsent('granted')`, connectors receive the consent change, the identity if one was held, and then the held records in the order the records arrived at the gate.
- The application calls `setConsent('denied')`. Connectors receive the consent change, the held records and the held identity are dropped, and later records are dropped.
- The application sets `unsetCountsAsGranted` on. Records and identity reach connectors at once and nothing is held.
- The application sets `holdWhileUnknown` off. Records made before an answer are dropped. A grant then passes the consent change and any held identity, but none of the records made before the answer.

**Error Scenarios**:
- The application sets a state that gives the same effective state again: nothing reaches any connector.
- The application calls `setConsent` after destroy, or from a connector's flush or shutdown handler while destroy runs: the call is ignored.
- The application calls `setConsent` with a value that is not one of the three states: nothing changes, nothing is passed, and the shipped logger reports an error.
- A connector handler calls `setConsent` while the gate is dispatching to that handler: the call waits and runs right after the running gate operation, so every connector sees the same order of consent changes.
- The application calls `setConsent` before start: the state is kept, and nothing reaches connectors until dispatch opens. In a client with a consent source the read at start then replaces that state, as the consent-source feature defines; the call's effect on an identity kept before start, and the call's announcement, stay.

**Steps**:
1. [x] - `p1` - Developer creates the client, optionally supplying the `consent` option with `unsetCountsAsGranted` and `holdWhileUnknown` - `inst-set-create-client`
2. [x] - `p1` - System starts the gate with consent unknown and the two settings fixed, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` for every later read - `inst-set-init-gate`
3. [x] - `p1` - Developer starts the client; system makes the start-time pass of the effective state, using `cpt-frontx-telemetry-algo-consent-gate-start-pass` - `inst-set-start-client`
4. [x] - `p1` - Application records events; system applies the consent rules to each frozen copy, using `cpt-frontx-telemetry-algo-consent-gate-apply-rules` - `inst-set-record-events`
5. [x] - `p1` - Application asks the end user and learns the answer, which the package neither asks for nor stores - `inst-set-ask-user`
6. [x] - `p1` - **IF** `window` is undefined when the application calls `setConsent`, **RETURN** before the state is checked or queued, so no state is kept, nothing is announced and nothing is logged - `inst-set-no-window`
7. [x] - `p1` - Application calls `setConsent(state)` with the answer; system runs the call through `cpt-frontx-telemetry-algo-consent-gate-operation-queue`, which runs `cpt-frontx-telemetry-algo-consent-gate-consent-change` - `inst-set-call-set-consent`
8. [x] - `p1` - **RETURN** nothing awaitable; connectors that have a consent handler have received any change - `inst-set-return`

### Application Identifies And Resets The User

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-gate-identify-reset`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- While consent is granted, `identify(id)` passes an identity change to connectors, and `resetIdentity()` passes a cleared identity change.
- In a client with application connectors, `resetIdentity()` also has the identifier store replace the session and the device identifier, whatever the consent state.
- While consent is unknown, `identify(id)` holds the identity, and a later call replaces the held one. `resetIdentity()` replaces any held identity with a held cleared identity, which a grant passes as a cleared identity change after the consent change.
- After a denial and a new grant, no record passed to connectors carries a user field until the application identifies the user again and the gate has passed that identity.

**Error Scenarios**:
- While consent is denied, `identify(id)` passes nothing and holds nothing. `resetIdentity()` passes nothing.
- A connector throws on the identity change: the error is caught by dispatch, as for any signal, and nothing reaches the application.
- A call after destroy: nothing is kept, held or passed.
- A call made from a connector handler while the gate is dispatching to that handler waits and runs right after the running gate operation.

**Steps**:
1. [x] - `p1` - **IF** `window` is undefined when the application calls `identify` or `resetIdentity`, **RETURN** what the call always returns before the stamp and the queue, so no identity is stamped, kept, held or announced and no flow attempt ends - `inst-idr-no-window`
2. [x] - `p1` - Application calls `identify(id)`; the client stamps the identifier through the user-info manager as shipped - `inst-idr-identify-stamp`
3. [x] - `p1` - System runs `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate` for that identifier, through `cpt-frontx-telemetry-algo-consent-gate-operation-queue`. The stamping is not queued; only the gate's rules are - `inst-idr-identify-gate`
4. [x] - `p1` - Application calls `resetIdentity()`; system runs `cpt-frontx-telemetry-algo-consent-gate-identity-reset` through `cpt-frontx-telemetry-algo-consent-gate-operation-queue` - `inst-idr-reset`
5. [x] - `p1` - **RETURN** the client from `identify`, as shipped, and nothing from `resetIdentity` that can be awaited - `inst-idr-return`

### Connector Author Reads Consent And Identity Changes

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-gate-connector-reads`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- The connector's consent handler receives the effective state once at client start, then again on every change of the effective state, and always as one of the three values of `TelemetryConsentState`.
- The connector's identity handler receives an identity set or an identity cleared, only while consent is granted.
- A connector that has no consent handler or no identity handler is skipped for that signal only.

**Error Scenarios**:
- The connector's handler throws or returns a rejected promise: dispatch contains the failure, as for every signal, and the other connectors still receive the signal.

**Steps**:
1. [x] - `p1` - Connector author writes a consent handler that takes a `TelemetryConsentState` and an identity handler, each only if the backend needs that handler - `inst-cr-write-handlers`
2. [x] - `p1` - At client start, dispatch calls the consent handler with the effective state, using `cpt-frontx-telemetry-algo-consent-gate-start-pass` - `inst-cr-start-call`
3. [x] - `p1` - On a change of the effective state, dispatch calls the consent handler with the new effective state before any identity change or held record, using `cpt-frontx-telemetry-algo-consent-gate-consent-change` - `inst-cr-change-call`
4. [x] - `p1` - **IF** the new state is granted - `inst-cr-check-granted`
   1. [x] - `p1` - Connector learns that records may now be sent, so the connector may start the connector's own sending after the consent change and the identity - `inst-cr-may-send`
5. [x] - `p1` - **ELSE IF** the new state is denied - `inst-cr-check-denied`
   1. [x] - `p1` - Connector learns that sending must stop; the connector clears whatever the connector holds for the backend, since the package cannot reach into the connector - `inst-cr-must-stop`
6. [x] - `p1` - **RETURN** nothing; a connector handler may call `setConsent`, `identify` and `resetIdentity`, and those calls are queued and run after the running gate step - `inst-cr-return`

## 3. Processes / Business Logic (CDSL)

### Effective Consent State

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-effective-state`

A locked gate comes first. In a client with application connectors and no consent source the gate is locked, and the effective state is denied whatever state is set and whatever `unsetCountsAsGranted` says. The steps below then do not run. `cpt-frontx-telemetry-algo-consent-source-lock` defines the lock and that read.

**Input**: The set consent state and the setting `unsetCountsAsGranted`, for a gate that is not locked

**Output**: The effective state: `'granted'`, `'denied'` or `'unknown'`

**Steps**:
1. [x] - `p1` - **IF** the set state is granted or denied, **RETURN** the set state - `inst-eff-return-set`
2. [x] - `p1` - **IF** the set state is unknown and `unsetCountsAsGranted` is on, **RETURN** granted. This covers a state that was never set and a state that was set to unknown - `inst-eff-unset-granted`
3. [x] - `p1` - **RETURN** unknown - `inst-eff-return-unknown`

### Consent Rules Applied To A Frozen Copy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-apply-rules`

This replaces step `inst-pass-at-once` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`. The skip where no connector has a record handler stays as the first step there. The copy step of that algorithm, `inst-deep-copy` with its failure path, runs inside this algorithm, only for a record that will be passed or held. The failure path is unchanged: the failure goes through the shipped logger and nothing reaches connectors.

**Input**: One enriched record handed toward connectors, after the skip step

**Output**: A frozen copy passed to dispatch, held, or nothing, with the record dropped; nothing returned

**Steps**:
1. [x] - `p1` - **IF** the gate is closed, **RETURN** dropped at once; nothing is copied, held or passed. The gate closes when the destroy drop runs, after dispatch closes, so a record a plugin's destroy hook logs during teardown is still handled by the rules below; dispatch itself drops anything after dispatch closes - `inst-rules-check-closed`
2. [x] - `p1` - Read the effective state, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` - `inst-rules-read-state`
3. [x] - `p1` - **IF** the effective state is denied, or unknown with `holdWhileUnknown` off - `inst-rules-check-drop`
   1. [x] - `p1` - Drop the record without copying or stripping the record, so no copy failure is reported for a dropped record - `inst-rules-drop`
   2. [x] - `p1` - **RETURN** dropped - `inst-rules-return-dropped`
4. [x] - `p1` - Make the frozen copy, as `inst-deep-copy` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through` says. **IF** the copy fails, take that algorithm's failure path and **RETURN** dropped - `inst-rules-copy`
5. [x] - `p1` - On receipt, remove the user fields from the copy where the re-grant marker is raised, using `cpt-frontx-telemetry-algo-consent-gate-regrant-removal`. This happens before the branches below, so a copy that is then held keeps that decision - `inst-rules-strip`
6. [x] - `p1` - **IF** the effective state is granted - `inst-rules-check-granted`
   1. [x] - `p1` - Pass the copy to dispatch at once, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-record` - `inst-rules-pass`
7. [x] - `p1` - **ELSE** the effective state is unknown with holding on - `inst-rules-check-hold`
   1. [x] - `p1` - Put the copy in the hold, using `cpt-frontx-telemetry-algo-consent-gate-hold` - `inst-rules-hold`
8. [x] - `p1` - **RETURN** not dropped; the gate keeps no reference to a record the gate passed or dropped - `inst-rules-return`

### Hold Add And Evict

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-hold`

**Input**: One frozen copy to hold

**Output**: The copy at the end of the hold; at most 1000 records held within the shell limit, the oldest evicted first

**Steps**:
1. [x] - `p1` - **IF** the shell limit is full, with 1000 shell records already held - `inst-hold-check-full`
   1. [x] - `p1` - Drop the oldest held shell record - `inst-hold-evict-oldest`
   2. [x] - `p1` - **IF** the build is the development build and no such notice has been shown yet - `inst-hold-check-notice`
      1. [x] - `p1` - Show one development notice that the consent hold is full at the shell limit of 1000 records and the oldest held records are being dropped - `inst-hold-notice`
2. [x] - `p1` - Add the copy at the end of the hold, so the hold keeps the records in the order the records arrived at the gate - `inst-hold-add`
3. [x] - `p1` - **RETURN** nothing; the production build shows no notice - `inst-hold-return`

### Gate Operation Queue

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-operation-queue`

The gate runs one operation at a time. The gate's operations are `setConsent`, `identify`, `resetIdentity`, applying the rules to a record and the start pass. A connector handler that the gate is dispatching to can call back into the client, for example `setConsent`. Such a call must not run in the middle of an operation, or connectors would see consent changes in different orders.

**Input**: A call to `setConsent`, `identify` or `resetIdentity`. A reset another tab reports enters as a `resetIdentity` call marked as received; a browser delivers the message in a separate task, so no gate operation is running then and the reset runs at once

**Output**: The call run now, or queued and run in arrival order right after the outermost gate operation ends; the first error any of these calls threw, rethrown to the outermost caller once the queue is empty

**Steps**:
1. [x] - `p1` - Run the part of the call that is not a gate rule at once: the shipped stamping of `identify` and the clearing of the stamp for `resetIdentity`. These do not reach connectors and are not queued - `inst-q-run-stamp`
2. [x] - `p1` - **IF** a gate operation is running - `inst-q-check-busy`
   1. [x] - `p1` - Add the call to the end of the queue and **RETURN** nothing - `inst-q-enqueue`
3. [x] - `p1` - Mark the gate busy and run the call's algorithm: `cpt-frontx-telemetry-algo-consent-gate-consent-change`, `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate` or `cpt-frontx-telemetry-algo-consent-gate-identity-reset` - `inst-q-run`
4. [x] - `p1` - **FOR EACH** queued call, oldest first, including calls added while this loop runs - `inst-q-each-queued`
   1. [x] - `p1` - **IF** 100 queued calls have already run in this loop, drop the rest of the queue and stop, after the two steps below - `inst-q-check-limit`
      1. [x] - `p1` - **IF** the development build has not shown this notice yet, show one development notice that connector handlers keep calling `setConsent`, `identify` or `resetIdentity` and the remaining queued calls were dropped - `inst-q-limit-notice`
      2. [x] - `p1` - **IF** the dropped calls include a consent change to a valid state, run the last such call as step `inst-q-run` says, then apply the steps below and drop every other call a handler queues while that consent change runs - `inst-q-limit-last-consent`
         1. [x] - `p1` - **IF** a handler asked for a denial while that consent change ran, run the last such denial as step `inst-q-run` says, and drop every call a handler queues while that denial runs. A grant asked for at that point is dropped, so past the limit the gate ends denied whenever a denial was the last thing asked - `inst-q-limit-denial`
         2. [x] - `p1` - **ELSE IF** that consent change is a grant and a handler asked for unknown while that change ran, unless unknown counts as granted, run the last such change as step `inst-q-run` says, so what the stopped release put back in the hold waits under an unknown state, not a granted one; then apply the step above to a denial a handler asks for while the change to unknown runs, and drop every other call - `inst-q-limit-unknown`
   2. [x] - `p1` - Run the queued call as step `inst-q-run` says. Each call checks the destroyed state first, so a call queued before destroy is ignored after destroy - `inst-q-run-queued`
5. [x] - `p1` - **IF** the running call or a queued call threw, remember the first error and go on, so a throw does not strand the queue and each later call still runs in arrival order - `inst-q-remember-throw`
6. [x] - `p1` - Mark the gate not busy, then rethrow the first remembered error if there is one, so the caller still sees that error, and **RETURN** nothing - `inst-q-return`

Applying the rules to a record and the start pass mark the gate busy in the same way, so a `setConsent`, `identify` or `resetIdentity` call made from a handler during either is queued. Neither of the two is queued itself. A handler the gate does not run, such as a flush or shutdown handler, calls in while the gate is not busy, so the handler's call runs at once. The destroy drop is not marked busy: the drop runs once after dispatch closes, clears the queue and closes the gate, so nothing queued can run after the drop.

### Consent Change

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Input**: A new consent state, from the application's own `setConsent(state)` call in this tab, or from the consent source when the client applies that state, as the consent-source feature defines

**Output**: The identifier store told the effective state and tab sync asked to announce the application's own call, in a client with application connectors; connectors told of any change of the effective state, held records and identity released or dropped, as the new state requires

**Steps**:
1. [x] - `p1` - **IF** the client is destroyed, or the gate is closed, **RETURN** nothing; the call is ignored and nothing is kept, held or passed. Destroyed means the client's lifecycle, which is set the moment destroy begins, so a call from a flush or shutdown handler during teardown is ignored too - `inst-chg-check-destroyed`
2. [x] - `p1` - **IF** the value is not `'unknown'`, `'granted'` or `'denied'`, report an error through the shipped logger and **RETURN** nothing; nothing changes and nothing is passed - `inst-chg-check-valid`
3. [x] - `p1` - Note the effective state before the call, using `cpt-frontx-telemetry-algo-consent-gate-effective-state`, then update the set state - `inst-chg-update`
4. [x] - `p1` - In a client with application connectors, tell the identifier store the effective state after the update, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state`, before the comparison below and before anything reaches a connector. The store acts also when the effective state is the same, so a state that is not granted, set again, removes both keys again. With the state goes whether the call is a denial, a change of the effective state to denied, for which the store makes a new pair. Before start the store does nothing, and the start pass tells the store the state - `inst-chg-tell-store`
5. [x] - `p1` - **IF** the call is a denial, in a client with application connectors, tell the client a denial was applied, before anything reaches a connector: the client ends the open flow attempts, as the flow-events feature defines, and clears the page view later records name, as the event-collection feature defines. A client without application connectors is told nothing, since consent does not govern the shipped collector. An answer read at start that changes the effective state to denied is told to the client in the same way - `inst-chg-denial`
6. [x] - `p1` - **IF** the call is the application's own `setConsent` call, in a client with application connectors, have tab sync announce a consent change, using `cpt-frontx-telemetry-algo-tab-sync-announce`. This comes after the store has acted, so a tab that receives the message finds browser storage in this tab's new state, and before the comparison below, so a call that leaves the effective state the same is announced too. Before start, and during the start pass, tab sync keeps the announcement and posts the announcement right after the start pass. A state the client applies from the consent source, as the consent-source feature defines, skips this step, so a change another tab reported is not announced again - `inst-chg-announce`
7. [x] - `p1` - Read the effective state again. **IF** the effective state equals the earlier one, **RETURN** nothing; connectors receive nothing and the hold stays unchanged - `inst-chg-check-same`
8. [x] - `p1` - Keep the denied-end time when the change ends a denial, using `cpt-frontx-telemetry-algo-consent-gate-denied-end` with the effective state noted at step `inst-chg-update`, before anything reaches a connector, so a report a connector handler passes in meets the kept time - `inst-chg-denied-end`
9. [x] - `p1` - Pass the new effective state to every connector at once, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`. Before start, dispatch is WAITING, so no connector is called and the state is kept for the start pass - `inst-chg-pass-state`
10. [x] - `p1` - **IF** the effective state is now granted - `inst-chg-check-granted`
   1. [x] - `p1` - Take the held records and the held identity out of the gate, and clear both in the gate, before releasing any item, so the release cannot pass an item twice whatever happens during the release - `inst-chg-snapshot`
   2. [x] - `p1` - **IF** a connector handler told of the grant has asked for a consent change that ends the grant: to denied, or to unknown unless unknown counts as granted, put the held identity back in the hold and pass none. The waiting change then drops the identity or leaves the identity held, so no held identity is passed after a handler asked for consent to end - `inst-chg-stop-identity-waiting`
   3. [x] - `p1` - **ELSE IF** an identity was held, set or cleared, pass the held identity as an identity change, using `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate` - `inst-chg-release-identity`
   4. [x] - `p1` - **FOR EACH** held record taken out, in the order the records arrived at the gate - `inst-chg-each-held`
      1. [x] - `p1` - **IF** the client was destroyed during this release, stop at once and pass no more - `inst-chg-stop-destroyed`
      2. [x] - `p1` - **IF** a connector handler has asked, during this release, for a consent change that ends the grant: to denied, or to unknown unless unknown counts as granted, put this record and the ones after this record back in the hold, in order, and stop. The waiting change then drops those records or leaves those records held, so no held record is passed after a handler asked for consent to end. An invalid value stops nothing - `inst-chg-stop-consent-waiting`
      3. [x] - `p1` - Pass the record to dispatch as held, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-record`. The re-grant decision was made when the gate received the record, and is not made again - `inst-chg-pass-held`
11. [x] - `p1` - **ELSE IF** the effective state is now denied - `inst-chg-check-denied`
   1. [x] - `p1` - Drop the held records, the held identity and the kept identity, and raise the re-grant marker, using `cpt-frontx-telemetry-state-consent-gate-regrant-marker` - `inst-chg-drop-held`
12. [x] - `p1` - **RETURN** nothing. A `setConsent` call a handler made during this release was queued and runs now, so the release has finished first and every connector sees the consent changes in the same order - `inst-chg-return`

### Time A Denial Ended

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-denied-end`

The gate keeps the denied-end time in memory for the client's life and starts with none. This algorithm runs after every change of the set state: from the consent change, at step `inst-chg-denied-end`, for the application's own `setConsent` call and for a state the client takes from the consent source after another tab reported a change; and when the gate takes the consent source's answer at start as the set state, so a denial set before start that the answer ends counts as ended at start. A locked gate is denied for life, so a locked gate never keeps a time; nothing reaches the locked client's connectors anyway. While the effective state is denied, the consent rules already drop every record, so this time matters only after a denial has ended. The time is read on the same page clock the reporter stamps `time_produced` with, the page's monotonic clock, so a change of the system clock between a record's production and the end of a denial moves neither time.

**Input**: The effective state before a change of the set state; or a read through the gate's internal accessor

**Output**: The denied-end time kept or left unchanged; or, for a read, the kept time or none

**Steps**:
1. [x] - `p1` - **IF** the call is a read through the internal accessor, **RETURN** the kept time, or none when the effective state has never stopped being denied. Only the client's microfrontend receiver reads the time, in a client with application connectors; no public client method offers the time - `inst-de-read`
2. [x] - `p1` - **IF** the effective state before the change was denied and the effective state after the change, read using `cpt-frontx-telemetry-algo-consent-gate-effective-state`, is granted or unknown - `inst-de-check`
   1. [x] - `p1` - Keep the current time on the page's monotonic clock as the denied-end time, replacing any earlier one - `inst-de-keep`
3. [x] - `p1` - **RETURN** nothing; a change between granted and unknown, or one that stays denied, leaves the kept time unchanged - `inst-de-return`

### Identity Through The Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`

**Input**: An identifier the application supplied through `identify(id)`, or a held identity, set or cleared, being released

**Output**: An identity change passed to connectors, held, kept for start, or dropped

**Steps**:
1. [x] - `p1` - The shipped stamping has already run through the user-info manager, which `identify` calls first. This algorithm adds only the gate's rules - `inst-idg-shipped-stamp`
2. [x] - `p1` - **IF** the client is destroyed, or the gate is closed, **RETURN** nothing; nothing is kept, held or passed - `inst-idg-check-closed`
3. [x] - `p1` - **IF** dispatch is WAITING, which means the client has not started and never means closed, keep the identifier as the latest kept identity, replacing any identity already kept, unless the effective state is denied, in which case drop the identifier and keep nothing; then **RETURN** nothing. The start pass decides what happens to a kept identity - `inst-idg-keep-before-start`
4. [x] - `p1` - Read the effective state, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` - `inst-idg-read-state`
5. [x] - `p1` - **IF** the effective state is granted - `inst-idg-check-granted`
   1. [x] - `p1` - Clear any held identity: one put back when a release stopped is older than this one, so a later grant does not pass the older one - `inst-idg-replace-held`
   2. [x] - `p1` - Pass an identity change to dispatch, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`: a set identity carrying the identifier, or a cleared one for a released cleared identity - `inst-idg-pass`
   3. [x] - `p1` - **IF** the identity change set an identity, lower the re-grant marker, since the application has supplied an identity again and the gate has passed that identity. Records the gate receives from now on keep the user fields. A cleared identity change does not lower the marker - `inst-idg-lower-marker`
6. [x] - `p1` - **ELSE IF** the effective state is unknown - `inst-idg-check-unknown`
   1. [x] - `p1` - Hold the identifier, replacing any identity already held, so only the latest identify waits - `inst-idg-hold`
7. [x] - `p1` - **ELSE** the effective state is denied - `inst-idg-check-denied`
   1. [x] - `p1` - Drop the identifier; nothing is held and nothing is passed - `inst-idg-drop`
8. [x] - `p1` - **RETURN** nothing - `inst-idg-return`

### Identity Reset

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-identity-reset`

A reset follows the same rule as an identify with no identifier.

**Input**: A call to `resetIdentity()`, the application's own or one the client makes for a reset another tab reports

**Output**: The stamped identifier cleared; the session and device identifier replaced by the identifier store and, for the application's own call, tab sync asked to announce the reset, in a client with application connectors; a cleared identity change passed, held, or dropped, as the effective state requires

**Steps**:
1. [x] - `p1` - Clear the identifier the shipped user-info path stamps. The user-info manager has a clear operation for this beside the operation that sets the identifier; the code names the clear operation. After the clear operation, records carry no `context_user_id` from that path - `inst-rst-clear-stamp`
2. [x] - `p1` - **IF** the client is destroyed, or the gate is closed, **RETURN** nothing; nothing is kept, held or passed - `inst-rst-check-closed`
3. [x] - `p1` - Replace every record in the hold with a frozen copy without the user fields `cpt-frontx-telemetry-algo-consent-gate-regrant-removal` removes, keeping the record's place in the hold. The hold has records only while consent is unknown, so a record made before the reset is not passed on a later grant with the earlier user's fields - `inst-rst-strip-held`
4. [x] - `p1` - In a client with application connectors, have the identifier store replace the session and the device identifier, using `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`. Before start the store remembers the reset and applies the reset at start, before the store reads anything - `inst-rst-replace-identifiers`
5. [x] - `p1` - **IF** the reset is the application's own `resetIdentity()` call, in a client with application connectors, have tab sync announce an identity reset, using `cpt-frontx-telemetry-algo-tab-sync-announce`, after the store has replaced the pair, so a tab that receives the message finds browser storage in this tab's new state. Before start, and during the start pass, tab sync keeps the announcement and posts the announcement right after the start pass. A reset another tab reports skips this step, so that reset is not announced again - `inst-rst-announce`
6. [x] - `p1` - **IF** dispatch is WAITING, which means the client has not started and never means closed, clear the kept identity and **RETURN** nothing. Connectors cannot have received a set identity before start, so nothing is passed for the reset at start - `inst-rst-before-start`
7. [x] - `p1` - Read the effective state, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` - `inst-rst-read-state`
8. [x] - `p1` - **IF** the effective state is granted - `inst-rst-check-granted`
   1. [x] - `p1` - Pass a cleared identity change to dispatch, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`, and clear any held identity, as `inst-idg-replace-held` of `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate` does - `inst-rst-pass-cleared`
9. [x] - `p1` - **ELSE IF** the effective state is unknown - `inst-rst-check-unknown`
   1. [x] - `p1` - Replace any held identity with a held cleared identity. A grant passes the held cleared identity in the identity slot, after the consent change and before the held records - `inst-rst-hold-cleared`
10. [x] - `p1` - **ELSE** the effective state is denied - `inst-rst-check-denied`
   1. [x] - `p1` - Drop the cleared identity; nothing is held and nothing is passed - `inst-rst-nothing`
11. [x] - `p1` - **RETURN** nothing; a cleared identity change, passed or held, does not lower the re-grant marker, which only a passed set identity lowers - `inst-rst-return`

### Start-Time Consent Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-start-pass`

This algorithm runs at the start attach point of `cpt-frontx-telemetry-algo-connector-delivery-start`, between `inst-open-dispatch` and `inst-install-page-listeners`, after tab sync has opened the channel and the client has read the consent source, and before tab sync posts the pending announcements, as the tab-sync and consent-source features define. A locked client opens no channel and reads no source. A connector's consent handler runs inside the pass and may call `destroy()`, so the pass checks for a destroy after each step that calls connectors. This is the rule `inst-stop-if-destroyed` of `cpt-frontx-telemetry-algo-connector-delivery-start` states for the shipped start steps.

**Input**: A client whose dispatch has just opened

**Output**: The identifier store given the store's first mode, in a client with application connectors; every connector with a consent handler called once with the effective state, and any identity kept before start handled by that state; or nothing more, once the client is destroyed

**Steps**:
1. [x] - `p1` - **IF** the client is destroyed, or the gate is closed, **RETURN** nothing at once - `inst-sp-check-closed`
2. [x] - `p1` - Read the effective state, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` - `inst-sp-read-state`
3. [x] - `p1` - In a client with application connectors, give the identifier store the store's first mode from that effective state, using `cpt-frontx-telemetry-algo-identifier-storage-start`, before any connector is called and before the plugins read either identifier - `inst-sp-tell-store`
4. [x] - `p1` - **IF** the gate is locked, tell the client a denial was applied, as `inst-chg-denial` of `cpt-frontx-telemetry-algo-consent-gate-consent-change` does: a locked gate is denied from construction, so no change of state tells the client - `inst-sp-locked-denial`
5. [x] - `p1` - **IF** at least one connector has a record handler, the effective state is not granted and the gate is not locked. A locked gate shows no hint, so the lock notice of `cpt-frontx-telemetry-algo-consent-source-lock` is the locked client's only development notice about consent - `inst-sp-check-hint`
   1. [x] - `p1` - Show one development notice. With unknown and holding on, the notice says records for connectors wait in the hold, up to 1000 of the shell's own records and up to 500 microfrontend records, until `setConsent('granted')`, or that `consent.unsetCountsAsGranted` passes those records at once. With unknown and holding off, or with denied, the notice says records for connectors are dropped until `setConsent('granted')` - `inst-sp-hint-notice`
6. [x] - `p1` - Pass the effective state to every connector, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`, even when the state never changes later, so a connector learns the state the connector starts under - `inst-sp-pass`
7. [x] - `p1` - **IF** the client was destroyed during that pass, **RETURN** at once: pass no kept identity, and let start install no listener and run no start step - `inst-sp-check-destroyed-after-state`
8. [x] - `p1` - **IF** an identity was kept before start, handle it by the effective state read in step `inst-sp-read-state`, after the state has been passed - `inst-sp-check-kept`
   1. [x] - `p1` - **IF** the effective state is granted and a connector handler told of the state has asked for a consent change that ends the grant: to denied, or to unknown unless unknown counts as granted, leave the identity held; the waiting change then drops the identity or leaves the identity held - `inst-sp-kept-waiting`
   2. [x] - `p1` - **ELSE IF** the effective state is granted, pass the kept identity as an identity change, using `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`, which lowers the re-grant marker, and clear the kept identity - `inst-sp-kept-granted`
   3. [x] - `p1` - **ELSE IF** the effective state is unknown, leave the identity held as usual for a later grant - `inst-sp-kept-unknown`
   4. [x] - `p1` - **ELSE** the effective state is denied, drop the identity - `inst-sp-kept-denied`
9. [x] - `p1` - **IF** the client was destroyed during that handling, **RETURN** at once with the same effect as step `inst-sp-check-destroyed-after-state` - `inst-sp-check-destroyed-after-kept`
10. [x] - `p1` - **RETURN** nothing; start goes on to tab sync's pending announcements, in a client with application connectors, and then installs the page-lifecycle listeners. When this pass throws, the client has tab sync drop the pending announcements before the error reaches the caller. Calls a handler made to `setConsent`, `identify` or `resetIdentity` during this pass were queued and run now - `inst-sp-return`

### Destroy Drop

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`

This runs at the destroy attach point of `cpt-frontx-telemetry-algo-connector-delivery-destroy`, between `inst-close-dispatch` and `inst-remove-page-listeners`.

**Input**: A client whose connectors have been flushed and shut down and whose dispatch has just closed

**Output**: An empty hold, no held or kept identity and no queued call; the identifier store closed, in a client with application connectors; later calls ignored

**Steps**:
1. [x] - `p1` - Drop every held record, the held identity, the kept identity and every queued call. Nothing is passed to any connector - `inst-dd-drop-all`
2. [x] - `p1` - In a client with application connectors, close the identifier store, using `cpt-frontx-telemetry-algo-identifier-storage-destroy`, so the store reads, writes and removes nothing in browser storage afterwards - `inst-dd-close-store`
3. [x] - `p1` - Mark the gate closed. This is a second guard beside the client's destroyed state, which every gate entry point checks first, so a later `setConsent`, `identify` or `resetIdentity` is ignored and nothing reaches dispatch. Dispatch's own CLOSED state never counts as "before start" in any step - `inst-dd-close`
4. [x] - `p1` - **RETURN** nothing; destroy goes on to remove the page-lifecycle listeners - `inst-dd-return`

### Re-Grant Field Removal

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-regrant-removal`

The reason this exists: the shipped user-info path may still stamp the identifier given before a denial. A record made after the denial could then carry an identifier the user withdrew consent for, even if the record waits in the hold and is released later. So the decision is made when the gate receives the copy, whether the copy is then passed, held or dropped. A held record keeps that decision when released. This means records held after a denial lose the user fields even when a new identity is passed first at the grant, because records held before that identity was supplied may still carry the earlier identifier.

**Input**: One frozen copy the gate has just made for a record the gate will pass or hold, and the re-grant marker

**Output**: The copy unchanged, or a new frozen object without the user fields

**Steps**:
1. [x] - `p1` - **IF** the re-grant marker is not raised, **RETURN** the copy unchanged - `inst-rg-check-marker`
2. [x] - `p1` - Make a new object from the copy's top-level keys, leaving out `context_user_id`, `context_user_distinct_id`, `context_user_email`, `context_user_username`, `context_user_first_name` and `context_user_last_name`. `context_user_data` stays - `inst-rg-build`
3. [x] - `p1` - Reuse the copy's nested values, which are already frozen, and freeze the new object, so one frozen object still goes to every connector - `inst-rg-freeze`
4. [x] - `p1` - **RETURN** the new object - `inst-rg-return`

## 4. States (CDSL)

### Consent State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-consent-gate-consent-state`

**States**: unknown, granted, denied

**Initial State**: unknown

The set state moves as `setConsent` says. The effective state is read from the set state: with `unsetCountsAsGranted` on, unknown reads as granted. A transition passes the new effective state to connectors only where the effective state changes.

**Transitions**:
1. [x] - `p1` - **FROM** unknown **TO** granted **WHEN** `setConsent('granted')` is called; connectors receive the consent change, then the held identity, set or cleared, then the held records in order - `inst-cs-unknown-granted`
2. [x] - `p1` - **FROM** unknown **TO** denied **WHEN** `setConsent('denied')` is called; connectors receive the consent change, and the held records and held identity are dropped - `inst-cs-unknown-denied`
3. [x] - `p1` - **FROM** granted **TO** denied **WHEN** `setConsent('denied')` is called; connectors receive the consent change - `inst-cs-granted-denied`
4. [x] - `p1` - **FROM** granted **TO** unknown **WHEN** `setConsent('unknown')` is called; with `unsetCountsAsGranted` off connectors receive the consent change, with the option on nothing changes and nothing is passed - `inst-cs-granted-unknown`
5. [x] - `p1` - **FROM** denied **TO** granted **WHEN** `setConsent('granted')` is called; connectors receive the consent change, and the re-grant marker stays raised - `inst-cs-denied-granted`
6. [x] - `p1` - **FROM** denied **TO** unknown **WHEN** `setConsent('unknown')` is called; with `unsetCountsAsGranted` off connectors receive the consent change and holding begins, with the option on this is a change to granted - `inst-cs-denied-unknown`
7. [x] - `p1` - **FROM** any state **TO** the same state **WHEN** `setConsent` is called with that state; nothing is passed - `inst-cs-same-state`

### Re-Grant Marker State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-consent-gate-regrant-marker`

**States**: lowered, raised

**Initial State**: lowered

**Transitions**:
1. [x] - `p1` - **FROM** lowered **TO** raised **WHEN** the effective state changes to denied - `inst-rm-raise`
2. [x] - `p1` - **FROM** raised **TO** lowered **WHEN** the gate passes an identity change that sets an identity to dispatch; while raised, every record the gate receives loses the user fields at receipt, and records received after the lowering keep the user fields - `inst-rm-lower`
3. [x] - `p1` - **FROM** raised **TO** raised **WHEN** a cleared identity change is passed or a grant happens without an identity; the marker stays raised - `inst-rm-stay`

## 5. Definitions of Done

Unit tests that need to see what a connector cannot, such as the hold's size, the held identity or the kept identity, are tests on the gate module itself. These tests read those values through an internal accessor that is not part of the public API.

### No Delivery Before A Grant

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-no-delivery-before-grant`

While the effective state is unknown or denied, the gate **MUST NOT** pass any record or any identity change to a connector. This holds for every record kind, error events included. A record passes to dispatch at once only while the effective state is granted. The collector path **MUST** stay unchanged.

**Verification**: Unit tests supply a test connector, leave consent unset, and record events, call `identify`, and record error events. The tests assert the connector receives no record and no identity. The tests set consent to denied and repeat, with the same result.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`
- `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`
- `cpt-frontx-telemetry-flow-consent-gate-set-consent`

**Touches**:
- Entities: `Record`, `Connector`, `TelemetryConsentState`

### A Grant Releases What Waited, In Order

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-grant-releases-in-order`

On a change of the effective state to granted, the gate **MUST** pass the consent change first, then the held identity if there is one, then the held records in the order the records arrived at the gate. Records made after the grant **MUST** follow the held records. When a connector handler told of the grant, or given a held record, asks for a consent change that ends the grant: to denied, or to unknown unless unknown counts as granted, the gate **MUST** put what the gate has not yet passed, the identity included, back in the hold and pass no more held items. An identity passed later **MUST** replace one put back in the hold.

**Verification**: A unit test records several events and calls `identify` while consent is unknown, then sets consent to granted. The test asserts the test connector receives the records made before the answer, once each and in order, after the consent change and the identity, and that a later record follows those records. A second identify before the grant is asserted to replace the first, so only the latest identity is passed. Unit tests have a connector ask for denied, and for unknown, when the connector is told of the grant; the tests assert that neither the identity nor a record is passed, that the denial drops both, and that after unknown the next grant passes both. A unit test has a connector set an invalid value during a release and asserts that every held record is passed. Unit tests have a connector identify another user, or reset, and then ask for unknown, and assert that the next grant does not pass the earlier identity.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`

**Touches**:
- Entities: `Record`, `Connector`

### Unset Counts As Granted

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-unset-counts-as-granted`

With `unsetCountsAsGranted` on, the effective state **MUST** be granted whenever the set state is unknown, whether never set or set to unknown. Records and the identity **MUST** reach connectors at once and nothing **MUST** be held.

**Verification**: A unit test creates the client with the option on and sets no consent. The test records events and calls `identify`, and asserts the test connector receives each record and the identity at once. A unit test on the gate module reads the hold size and the held identity through the internal accessor and asserts both are empty. With consent set to unknown, both tests assert that nothing is passed and nothing is held.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-effective-state`
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`

**Touches**:
- Entities: `TelemetryConsentState`, `Record`

### The Collector Is Unchanged

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-collector-unchanged`

The gate **MUST** apply only to connectors the application supplies. An application that uses only the shipped collector and sets no consent **MUST** deliver as before.

**Verification**: A unit test builds a client with no connector, the shipped collector on and no consent option, records events, and asserts the collector queue and post are as shipped. A second test supplies a connector, switches the collector on and leaves consent unset, and asserts that nothing is posted and the connector receives no record.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`

**Touches**:
- Entities: `Record`

### The Hold Is Bounded

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-hold-bound`

The hold **MUST** keep at most 1000 of the shell's own records, first in, first out by arrival at the gate; this is the shell limit. When the shell limit is full, adding a shell record **MUST** drop the oldest held shell record. In a development build, the first such drop **MUST** show one development notice, and no later drop shows another. The production build **MUST** show none.

**Verification**: A unit test records 1005 events while consent is unknown, then grants consent. The test asserts the test connector receives the newest 1000 in order and that the first five are gone. A unit test on the gate module asserts that the shell limit's size, read through the internal accessor, never exceeds 1000. Under the development build the test asserts one notice; under the production build the test asserts none.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-hold`

**Touches**:
- Entities: `Record`

### Holding Switched Off

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-holding-off`

With `holdWhileUnknown` off, a record made while the effective state is unknown **MUST** be dropped. The held identity does not depend on this option. A grant then passes the consent change and any held identity, but none of the records made before the answer.

**Verification**: A unit test sets the option off, records events and calls `identify` while consent is unknown, and grants consent. The test asserts the test connector receives the consent change and then the identity, and none of those records, and receives records made after the grant.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`
- `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`

**Touches**:
- Entities: `Record`

### A Denial Drops What Waited

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-denial-drops`

On a change of the effective state to denied, the gate **MUST** pass the consent change, then drop the held records and the held identity. A later grant **MUST NOT** pass any of the dropped items.

**Verification**: A unit test holds records and an identity while consent is unknown, sets denied, and asserts the test connector receives the consent change and nothing else. The test then grants consent and asserts none of the earlier records or the earlier identity is passed.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-state-consent-gate-consent-state`

**Touches**:
- Entities: `Record`, `Connector`

### The Start Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-start-pass`

At the start attach point, the gate **MUST** pass every connector with a consent handler the effective state once, even when the state never changes.

**Verification**: Unit tests start clients with consent unset, with `unsetCountsAsGranted` on, and with consent set before start. The tests assert each test connector's consent handler is called once at start, with unknown, granted and the set state in turn, before the page listeners are installed, and that a connector without the handler is skipped.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### The Start Pass Shows A Development Hint

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-start-hint`

At the start pass, when at least one connector has a record handler and the effective state is not granted, the development build **MUST** show one notice that says what happens to records for connectors. With unknown and holding on, the notice says those records wait in the hold, up to 1000 of the shell's own records and up to 500 microfrontend records, until `setConsent('granted')`, or that `consent.unsetCountsAsGranted` passes those records at once. With unknown and holding off, or with denied, the notice says those records are dropped until `setConsent('granted')`. The development build **MUST** show nothing when the state is granted, when no connector has a record handler, or when the gate is locked.

**Verification**: Unit tests on the gate module start a gate with a record handler under unknown with holding on, unknown with holding off and denied, and assert one notice each with the matching text. The tests assert no notice under granted, with `unsetCountsAsGranted` on, with no record handler, and in a locked gate.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### Destroy During The Start Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-destroy-during-start`

If a connector's consent handler destroys the client during the start pass, the gate **MUST** return at once after the state pass and again after the kept-identity handling: the gate **MUST NOT** pass a kept identity, install a listener or run a shipped start step. This is the same rule as `inst-stop-if-destroyed` of the connector-delivery start.

**Verification**: A unit test supplies a connector whose `onConsentChange` calls `destroy()`, with an identity kept before start. After `start()` the test asserts that no `visibilitychange` or `pagehide` listener is installed, the connector received no identity, and no shipped start step ran. A second test destroys from a handler during the kept-identity pass and asserts the same.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`

**Touches**:
- Entities: `Connector`

### Identity Reset

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-reset-identity`

`resetIdentity()` **MUST** clear the identifier the shipped user-info path stamps, through a new clear operation on the user-info manager. `resetIdentity()` **MUST** then follow the identity rule like an identify with no identifier: while consent is granted, pass a cleared identity change; while unknown, replace any held identity with a held cleared identity, which a grant passes after the consent change and before the held records; while denied, drop the cleared identity. A passed or held cleared identity **MUST NOT** lower the re-grant marker. A reset **MUST** also remove the user fields from every record in the hold, so a record made before the reset is passed on a later grant without the earlier user's fields. In a client with application connectors, a reset also has the identifier store replace the session and the device identifier; that call is held to `cpt-frontx-telemetry-dod-identifier-storage-gate-tells-store`.

**Verification**: Unit tests identify the user, reset, and assert later records carry no `context_user_id`. The tests assert the test connector receives a cleared identity change under granted, and nothing under denied. A unit test identifies A under granted, sets unknown, calls `resetIdentity()`, then sets granted, and asserts the connector receives the consent change and then a cleared identity change, before any held record. A unit test identifies A while consent is unknown, records an event, calls `resetIdentity()`, then sets granted, and asserts the held record reaches the connector without any user field and with the record's other fields unchanged.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-flow-consent-gate-identify-reset`

**Touches**:
- Entities: `Record`, `Connector`

### The Re-Grant Rule

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-regrant-removal`

After a denial, the gate **MUST** remove the six user fields, leaving `context_user_data`, from every record the gate receives and then passes or holds, until the application supplies an identity again and the gate has passed that identity. A held record **MUST** keep that decision when released. The result **MUST** be a new frozen object that reuses the copy's frozen nested values. Records received after the identity is passed **MUST** keep the user fields.

**Verification**: Unit tests use a plugin that adds all six user fields to every record, because the shipped path stamps only `context_user_id`. A first test identifies the user, denies, grants, and records an event. The test asserts the connector's record has none of the six fields, keeps `context_user_data`, and is frozen. The test then identifies again and asserts the identity change is passed and the next record carries the user fields. A second test runs this sequence: identify A under granted, deny, set unknown, record events that go into the hold, identify B, grant. The second test asserts the connector receives the consent change, then B, then the held records with none of the six user fields, and that records made after B was passed carry B. A third test, on the gate module, asserts that a nested object in the stripped record is the same reference as in the copy. A fourth test runs identify A, deny, grant, `resetIdentity()`, then records an event, and asserts the record still has none of the plugin-added user fields, so the reset did not lower the marker.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-regrant-removal`
- `cpt-frontx-telemetry-state-consent-gate-regrant-marker`

**Touches**:
- Entities: `Record`

### An Identity Supplied Before Start Is Kept

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-identity-before-start`

Before dispatch opens, which means dispatch is WAITING, the gate **MUST** keep the latest identity unless the effective state is denied, which drops the latest identity, and a denial **MUST** also drop an identity already kept; and `resetIdentity()` before start **MUST** clear what the gate keeps. At the start pass, after passing the effective state, the gate **MUST** pass the kept identity at once if the state is granted, keep that identity held if unknown, and drop that identity if denied. When a connector handler told of a granted state asks for a consent change that ends the grant: to denied, or to unknown unless unknown counts as granted, the gate **MUST NOT** pass the kept identity: the waiting change drops the identity or leaves the identity held.

**Verification**: A unit test sets `unsetCountsAsGranted`, calls `identify` before start, and starts. The test asserts the test connector receives the consent state and then the identity at start. Further tests assert that a second identify before start replaces the first, that a reset before start leaves nothing to pass, that an unknown state keeps the identity for a later grant, and that a denied state drops the identity. Two sequences end with no identity passed at start: identify, deny, grant, start; and deny, identify, grant, start. Unit tests on the gate module read the kept identity through the internal accessor. Unit tests on the gate module have a handler ask for denied, and for unknown, when the start pass tells the handler the granted state, and assert that the identity is dropped and held in turn; with `unsetCountsAsGranted` on, the tests assert that asking for unknown leaves the identity passed.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### The Destroy Drop And The Closed Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-destroy-drop`

The entry points `setConsent`, `identify`, `resetIdentity` and the start pass **MUST** first check whether the client is destroyed, and if so return at once with nothing kept, held or passed. Applying the rules **MUST** check only whether the gate is closed, so a record a plugin's destroy hook makes, before the gate closes, is still passed, held or dropped by the effective state. The client's destroyed state is set the moment `destroy()` begins. At the destroy attach point, the gate **MUST** drop the gate's held records, held identity, kept identity and queued calls, and **MUST** mark the gate closed as a second guard. Nothing **MUST** reach a connector after dispatch closes. Dispatch's closed state **MUST NOT** count as before start.

**Verification**: A unit test on the gate module holds records and an identity, destroys the client, and reads the hold size, the held identity and the kept identity through the internal accessor; all are empty. The connector received flush and shutdown and none of the held items. The test then calls `setConsent('granted')` and asserts nothing reaches the connector. A test calls `identify()` after destroy and asserts, through the accessor, that nothing is kept. A test has a connector whose `onShutdown` calls `setConsent('granted')` with records held, and asserts nothing is released.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Touches**:
- Entities: `Record`, `Connector`

### The Same Effective State Passes Nothing

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-same-state-passes-nothing`

Setting a state that leaves the effective state unchanged **MUST** pass nothing to any connector and leave the hold unchanged. A call before start **MUST** keep the state and reach no connector until dispatch opens.

**Verification**: Unit tests call `setConsent('granted')` twice and assert one consent change. With `unsetCountsAsGranted` on, the tests call `setConsent('unknown')` and assert nothing is passed. The tests call `setConsent` before start and assert no connector is called until start, when the start pass gives the set state.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-flow-consent-gate-set-consent`

**Touches**:
- Entities: `TelemetryConsentState`, `Connector`

### The Consent Handler Receives A Typed State

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-typed-consent-change`

A connector's `onConsentChange` handler **MUST** receive a `TelemetryConsentState`, one of `'unknown'`, `'granted'` or `'denied'`, and the type of the handler's argument **MUST** narrow from `unknown` to that value. Nothing else about the connector contract changes.

**Verification**: A type test assigns a handler typed with `TelemetryConsentState` to the connector contract and fails the build if the assignment does not compile. A unit test asserts the values received at start and at each change are only those three strings.

**Implements**:
- `cpt-frontx-telemetry-flow-consent-gate-connector-reads`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### One Operation At A Time

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-serialized-operations`

The gate **MUST** run one operation at a time. A `setConsent`, `identify` or `resetIdentity` call that arrives while a gate operation is running **MUST** be queued and run in arrival order right after the outermost operation ends. A grant's release **MUST** end before a queued call runs, and every connector **MUST** see the same order of consent changes. The release **MUST** stop passing held records as soon as a handler has asked for a change to denied, or to unknown unless unknown counts as granted, and return the records not yet passed to the hold for that change to act on. The gate **MUST** take the held records and the held identity out of the gate and clear both in the gate before releasing any item, so no item is passed twice. A call from a handler the gate does not run, such as a flush or shutdown handler, **MUST NOT** be queued. A throw from an operation or from a queued call **MUST NOT** strand the queue: every queued call still runs in arrival order, the gate is left not busy, and the first error is rethrown to the outermost caller.

**Verification**: A unit test supplies connectors whose `onConsentChange` calls `setConsent('denied')` during a grant. The test asserts every connector ends with granted and then denied in that order, and that no record made after the denial reaches a connector. A second test supplies a connector whose record handler calls `setConsent('denied')` during the release of held records. The second test asserts the release stops after the record being passed, the denial applies and empties the hold, and no record or identity is passed twice. A further test asks for unknown instead and asserts the records not yet passed stay held and reach the connector on the next grant. A third test throws inside an operation with calls queued behind that operation, and asserts the queued calls ran in order, the gate is not busy afterwards and the error reached the caller.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-operation-queue`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Touches**:
- Entities: `Record`, `Connector`, `TelemetryConsentState`

### The Queue Drain Is Capped

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-queue-drain-limit`

The outermost gate operation **MUST** run at most 100 queued calls. When that limit is reached, the gate **MUST** drop the rest of the queue and, in the development build, show one notice the first time this happens. When the dropped calls include a consent change to a valid state, the gate **MUST** still run the last such change. When a handler asks for a denial while that consent change runs, the gate **MUST** run that denial too. When that last consent change is a grant and a handler asks for unknown, with no denial asked for, the gate **MUST** run that change to unknown too, unless unknown counts as granted, and then a denial asked for while the change to unknown runs. The gate **MUST** drop every other call made past the limit, so the gate still stops. A denial among the dropped calls that a later dropped consent change follows is not run. A connector handler that calls `setConsent`, `identify` or `resetIdentity` on every change therefore cannot keep the gate running forever.

**Verification**: A unit test supplies a connector whose `onConsentChange` flips consent between granted and denied on every call. The test asserts the first `setConsent` returns, one notice is shown, the queue is empty afterwards, and a later run shows no second notice. A unit test supplies a connector whose `onConsentChange` on a grant calls `identify` more than 100 times and then `setConsent('denied')`. The test asserts the gate ends denied and a later record reaches no connector. A unit test supplies a connector that, past the limit, answers the kept grant with `setConsent('denied')` and answers that denial with `setConsent('granted')`. The test asserts the gate ends denied. A unit test supplies a connector that, past the limit, asks for unknown when the kept grant gives that connector the first of three held records. The test asserts the gate ends unknown and that the next grant passes the other two. A unit test has the connector answer that unknown state with a denial and asserts the gate ends denied with nothing held.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-operation-queue`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### Invalid Input And Non-Blocking Calls

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-input-validation`

`setConsent` with a value other than `'unknown'`, `'granted'` or `'denied'` **MUST** change nothing, pass nothing, and go to the shipped logger as an error. `setConsent`, `identify` and `resetIdentity` **MUST** never throw. `setConsent` and `resetIdentity` **MUST** return nothing awaitable, and `identify` **MUST** keep the shipped return value, the client, so calls can be chained. This DoD covers `cpt-frontx-telemetry-nfr-non-blocking-emission` for the new client methods.

**Verification**: Unit tests call `setConsent` with an invalid value and assert the state, the hold and the connectors are unchanged and the logger received one error. The tests call all three methods with connectors that throw and assert no call throws. The tests assert `setConsent` and `resetIdentity` return `undefined` and that `identify(id)` returns the client, with a chained call working.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-flow-consent-gate-identify-reset`

**Touches**:
- Entities: `TelemetryConsentState`

### Nothing Is Copied For A Dropped Record

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-drop-before-copy`

The gate **MUST** read the effective state before copying a record. A record that will be dropped, because the state is denied or unknown with holding off, **MUST** be dropped without copying or stripping, so no copy failure is logged for that record. The copy step of the connector-delivery stage runs only for a record that is passed or held.

**Verification**: A unit test records an event whose data holds a function, under denied and under unknown with holding off, and asserts the logger reports no copy failure. Under granted and under unknown with holding on, the test asserts the failure is reported once and no connector receives the record.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`

**Touches**:
- Entities: `Record`

### The Time A Denial Ended Is Kept

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-denied-end`

The gate **MUST** keep the time, on the page's monotonic clock, of every change of the effective state from denied to granted or unknown, whether the change comes from the application's `setConsent`, from a state the client reads from the consent source after another tab's message, or from the consent source's answer at start ending a denial set before start. The gate **MUST** keep no time while the effective state has never stopped being denied, and a locked gate **MUST** keep none. A change between granted and unknown **MUST** leave the kept time unchanged. The time **MUST** be readable through the gate's internal accessor only, never through the public client API.

**Verification**: Unit tests on the gate module, with the page clock driven through fake timers, read the time through the internal accessor. The tests assert there is no time before any denial and none while denied, that a grant and a set to unknown after a denial each keep the time the call ran at, that unknown to granted keeps the earlier time, that with `unsetCountsAsGranted` on a set to unknown after a denial keeps that call's time, that the consent source's answer at start keeps the time when that answer ends a denial set before start, that a grant after the system clock was set back an hour keeps the page-clock time, and that a locked gate keeps none. A client-level unit test denies and then grants in one client, delivers the tab messages to a second client on the same stored answer, and asserts that an entry the second client receives, produced during the denial, reaches no connector while one produced after the grant does, so the change read from the consent source kept the time.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-denied-end`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Touches**:
- Entities: `TelemetryConsentState`, `Record`

## 6. Acceptance Criteria

- [x] A test connector receives no record and no identity while consent is not granted.
- [x] Once consent is granted, the test connector receives the records made before the answer, in order, after the consent change and the identity.
- [x] With `unsetCountsAsGranted` on, the test connector receives records and the identity at once, and the gate holds nothing.
- [x] An application that uses only the shipped collector and sets no consent delivers as before.
- [x] The hold's shell limit keeps at most 1000 records, drops the oldest first, and a development build shows one notice at the first drop.
- [x] With `holdWhileUnknown` off, records made while consent is unknown are dropped, and a grant passes the consent change and any held identity but none of those records.
- [x] A denial passes the consent change and drops the held records and the held identity.
- [x] At start, every connector receives the effective state once, and a development build hints at what happens to records when consent is not granted, a connector has a record handler and the gate is not locked.
- [x] A connector that destroys the client in the connector's consent handler during start leaves no page listener, receives no identity, and no shipped start step runs.
- [x] `resetIdentity()` clears the stamped identifier and passes a cleared identity change under granted, holds a cleared identity under unknown for the grant, and drops the cleared identity under denial. In a client with application connectors `resetIdentity()` also has the identifier store replace the session and the device identifier.
- [x] In a client with application connectors, a denial the gate applies, the start of a locked client included, has the identifier store replace the pair and is told to the client before anything reaches a connector.
- [x] After a denial, records the gate receives, passed or held, carry none of the six user fields until a new identity is passed; a held record keeps that decision on release, and records received after the new identity is passed carry that identity.
- [x] An identity supplied before start is kept and handled by the effective state at the start pass: passed after the consent state when granted, kept held when unknown, dropped when denied.
- [x] In a client with application connectors, the application's own valid `setConsent` call and the application's own `resetIdentity()` are announced to the other tabs after the identifier store has acted and before anything reaches a connector, those made before start once each after the start pass, and a reset another tab reports goes through the gate's identity reset without being announced again. A call a connector handler makes while a change from another tab is applied takes effect and is not announced, as the tab-sync feature defines.
- [x] Every consent and identity call is ignored once the client is destroyed, a record a destroy hook makes is still handled until the gate closes, destroy drops what the gate holds, and nothing reaches connectors after dispatch closes.
- [x] Setting the same effective state passes nothing.
- [x] `onConsentChange` receives a `TelemetryConsentState`.
- [x] A call made from a connector handler during a gate operation is queued, a grant's release completes before a denial from a handler applies, and no item is passed twice.
- [x] A throw inside a gate operation does not strand the queue, and a handler that calls back on every change cannot keep the gate running: the drain stops at 100 queued calls.
- [x] An invalid consent value is ignored and logged as an error, the three methods never throw, and `identify` still returns the client.
- [x] A record that is dropped for consent is not copied, so no copy failure is logged for that record.
- [x] The gate keeps the time the effective state last stopped being denied, from every path that ends a denial, and gives that time only through the gate's internal accessor.
