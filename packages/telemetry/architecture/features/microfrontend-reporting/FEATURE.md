---
description: "Feature specification of microfrontend reporting: the reporter in the second entry point, the report payload with the payload's protocol version and exported schema, the receiver on the shell's client, the microfrontend mark, and the consent gate's microfrontend limit."
---

# Feature: Microfrontend Reporting

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-microfrontend-reporting`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Microfrontend Reports Its Events](#microfrontend-reports-its-events)
  - [Shell Receives A Report](#shell-receives-a-report)
  - [Microfrontend Leaves The Page](#microfrontend-leaves-the-page)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Reporter Record](#reporter-record)
  - [Reporter Hand-Over](#reporter-hand-over)
  - [Accepts-Reports Answer](#accepts-reports-answer)
  - [Reporter Dispose](#reporter-dispose)
  - [Payload Check](#payload-check)
  - [Namespace Claim](#namespace-claim)
  - [Entry Check](#entry-check)
  - [Report Receipt](#report-receipt)
  - [Marked Record Path](#marked-record-path)
  - [Microfrontend Limit](#microfrontend-limit)
- [4. States (CDSL)](#4-states-cdsl)
  - [Reporter State Machine](#reporter-state-machine)
  - [Microfrontend Limit Notice State Machine](#microfrontend-limit-notice-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [The Second Entry Point](#the-second-entry-point)
  - [The Reporter's Size](#the-reporters-size)
  - [Declared Events In A Microfrontend](#declared-events-in-a-microfrontend)
  - [Reporter Buffer And Hand-Over](#reporter-buffer-and-hand-over)
  - [Silent Without Shell Telemetry](#silent-without-shell-telemetry)
  - [What The Reporter Cannot Do](#what-the-reporter-cannot-do)
  - [Dispose Removes Listeners And Timer](#dispose-removes-listeners-and-timer)
  - [The Payload Schema](#the-payload-schema)
  - [The Payload Check](#the-payload-check)
  - [The Protocol Version](#the-protocol-version)
  - [Names A Microfrontend May Report](#names-a-microfrontend-may-report)
  - [The Declared Data Cap](#the-declared-data-cap)
  - [Namespace Ownership](#namespace-ownership)
  - [Declared Attribution](#declared-attribution)
  - [The Microfrontend Mark](#the-microfrontend-mark)
  - [One Entry Never Stops The Rest](#one-entry-never-stops-the-rest)
  - [A Report While The Page Is Hidden](#a-report-while-the-page-is-hidden)
  - [Reports After Destroy](#reports-after-destroy)
  - [A Record Made Before A Denial Ended](#a-record-made-before-a-denial-ended)
  - [The Microfrontend Limit](#the-microfrontend-limit)
  - [The Microfrontend Limit Notice](#the-microfrontend-limit-notice)
  - [Development Notices](#development-notices)
  - [Forwarding Through The Runtime](#forwarding-through-the-runtime)
  - [The Page-Close Hand-Over](#the-page-close-hand-over)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-microfrontend-reporting` above carries this feature's identity instead.

### 1.1 Overview

Covers how records made inside a microfrontend reach the shell's connectors. A microfrontend is a part of the application that is built and deployed on its own and loaded by the shell at runtime. A microfrontend holds no client, no connector and no consent. Instead a microfrontend holds a reporter, a small object from the package's second entry point. The reporter batches the microfrontend's records into payloads and hands the payloads to the shell. On the shell's client, the receiver checks each payload, attributes the payload's records and records those records through the client, so enrichment, consent, the collector and connectors apply as they do to the shell's own records. While consent is unknown, the consent gate holds these records within a separate limit. A record meets the consent state the shell has when the record arrives, with one exception: in a client with application connectors, the receiver drops a record the microfrontend produced at or before the time the effective consent state last stopped being denied, so a record made while consent was denied, or before a denial, does not reach a connector after a later grant.

A few terms used throughout:
- The template wiring is code in the templates repository, not in this package. The wiring creates the reporter in a microfrontend, binds the reporter's send function to a transport, registers the payload's schema with that transport, and in the shell registers a handler that calls the receiver.
- The protocol version is the payload's major version number. The reporter writes 1, and the receiver supports 1. An addition to the payload does not change the protocol version.
- A payload is one batch from one reporter. The payload's fields are `protocol_version`, `namespace`, `mfe_entry_id` and `entries`; the receiver ignores every other top-level field. `protocol_version` is the protocol version, a positive integer. The namespace is the microfrontend's namespace, one segment as the declared-events feature defines a namespace: 1 to 64 characters, a lower-case letter first, then lower-case letters, digits, `_` or `-`. `mfe_entry_id` is the entry identity: the microfrontend's identifier as registered with the runtime, without a version or an instance number. `entries` holds 1 to 100 entries.
- An entry has the fields `kind`, `name`, `data` and `time_produced`. `kind` is `'package'` for a package-defined record or `'declared'` for a declared event. `data` is optional and is a record of named JSON-like values. `time_produced` is the time the reporter made the entry, in milliseconds since the epoch, read from the page's monotonic clock: `performance.timeOrigin + performance.now()`, rounded to a whole millisecond. A payload carries no record identifier, no enrichment, and no consent or identity.
- The microfrontend mark is a flag the receiver puts beside each record the receiver accepts. The mark is not a record field. The mark travels with the record through the client and the events manager to the consent gate. Plugins, the collector queue, the dev inspector and connectors never see the mark.
- The microfrontend limit is the consent gate's limit for marked records: up to 500, first in, first out by arrival at the gate. The shell limit, from the consent-gate feature, holds up to 1000 of the shell's own records.
- A namespace claim is the receiver's note of which entry identity first sent a payload for a namespace.
- A development notice is a console message that only the development build shows, through the dev inspector. A notice shown at most once per key keeps the keys in a list that exists only in the development build and holds at most 100 keys. Past that, no further notice of that kind is shown.

The public names are:
- The second entry point is `@gears-frontx/telemetry/reporter`. The entry exports `createTelemetryReporter(options)`, which returns a reporter with `record(name, data)`, `flush()` and `dispose()`. The options are `namespace`, `entryId`, `send(payload)` and `acceptsReportsSource`. All four are required, `namespace` also in a reporter with no catalog, whose records are all package-defined: the receiver refuses a payload without a valid namespace.
- `acceptsReportsSource` is a subscribe function. The reporter passes the source a listener and gets back a function that removes the listener. The source calls the listener with each answer, `true` or `false`, and calls the listener at once with the latest answer if the source has one.
- The main entry exports `telemetryReportPayloadSchema`, the payload's JSON Schema as plain data, and the type `TelemetryReportPayload`. The client gains `receiveReport(payload)`.
- A record the receiver accepts carries three fields beside the shell's own: `context_mfe_namespace`, `context_mfe_produced_time` and `context_mfe_attribution`, whose value `'declared'` says that the microfrontend stated the first two and nothing verified those two.

The client's `acceptsReports()` method and the value the method returns are specified by the connector-delivery feature: one value fixed at construction, true in the state with a connector, in the delivery-suppression mode and in development builds, and false otherwise. This feature reads that value and adds nothing to that value.

Out of scope, and touched only where a step meets one of these:
- The interaction recorders and error capture. The interaction-error-events feature brings the reporter's dialog, action and error calls, the names of those calls' events in the receiver's fixed list of package-defined names, and the field allowlist for each of those kinds.
- The flow tracker. The flow-events feature brings the reporter's flow tracker, the flow names in the fixed list and the flow events' field allowlists.
- The names in the fixed list. The receiver drops a package-defined entry whose name the list does not hold as an unknown name, on its own and not the whole payload.
- The template wiring. Registering the transport and the payload schema, the shell handler that calls the receiver, and the accepts-reports signal in the shell's base domains all live in the templates repository.
- Verifying which microfrontend sent a record. The runtime gives a handler no authenticated sender identity, so attribution is declared only.
- Limiting how often a microfrontend sends. Such a limit is not designed: the DESIGN states it as a trust boundary. Payload size is capped, and a flooding microfrontend can push only other microfrontend records out of the consent hold, and can grow the collector queue where the collector is on.
- The list and tab events, which the p3 requirement `cpt-frontx-telemetry-fr-list-tab-events` brings once the package offers those events.

Not applicable to this feature:
- Authentication, authorization and audit: the package sends nothing under an identity of the package, and the runtime gives no sender identity.
- Database and cache access: nothing is stored.
- Rollout and rollback: the surface is additive and unstable.
- Accessibility: the feature has no user interface.

### 1.2 Purpose

Realizes the microfrontend reporting requirements and the sequence `cpt-frontx-telemetry-seq-mfe-report-forwarding`. A microfrontend reports what happens inside the microfrontend, and nothing more, through the shell's one client. The microfrontend's records go to the shell's connectors under the shell's consent and identity, carry the namespace the microfrontend declared, and are not lost when the microfrontend leaves the page. In a shell without telemetry, the reporter sends and prints nothing.

This feature attaches the microfrontend limit to the consent-gate feature's hold, `cpt-frontx-telemetry-algo-consent-gate-hold`, before that algorithm's step `inst-hold-check-full`. This feature carries the microfrontend mark through step `inst-hand-toward-connectors` of `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`, step `inst-pass-at-once` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`, and step `inst-rules-hold` of `cpt-frontx-telemetry-algo-consent-gate-apply-rules`. This feature adds the mark to what those steps carry and changes nothing else in those steps. This feature changes the text of step `inst-sp-hint-notice` of `cpt-frontx-telemetry-algo-consent-gate-start-pass` so that the notice names both limits. This feature reads the consent gate's denied-end time through the gate's internal accessor, as `cpt-frontx-telemetry-algo-consent-gate-denied-end` gives that time, and changes nothing in the gate. This feature calls dispatch's flush-request entry, step `inst-flush-on-request` of `cpt-frontx-telemetry-algo-connector-delivery-page-flush`, and the collector's immediate drain, step `inst-exec-drain` of `cpt-frontx-telemetry-algo-event-collection-forced-drain`.

**Requirements**: `cpt-frontx-telemetry-fr-mfe-reporting`, `cpt-frontx-telemetry-fr-mfe-report-scope`, `cpt-frontx-telemetry-fr-mfe-declared-attribution`, `cpt-frontx-telemetry-fr-mfe-no-loss-on-removal`, `cpt-frontx-telemetry-fr-event-namespace`, `cpt-frontx-telemetry-fr-declared-events`, `cpt-frontx-telemetry-fr-connectors`, `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-fr-telemetry-states`, `cpt-frontx-telemetry-fr-dev-visibility`, `cpt-frontx-telemetry-fr-independent-publication`, `cpt-frontx-telemetry-nfr-non-blocking-emission`, `cpt-frontx-telemetry-nfr-unused-cost`, `cpt-frontx-telemetry-nfr-standalone`

**Principles**: `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-recording-never-fails-caller`, `cpt-frontx-telemetry-principle-sdk-owned-identity`, `cpt-frontx-telemetry-principle-additive-cross-version`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`, `cpt-frontx-telemetry-constraint-standalone-boundary`, `cpt-frontx-telemetry-constraint-external-record-schema`

**Components**: `cpt-frontx-telemetry-component-mfe-reporter`, `cpt-frontx-telemetry-component-mfe-receiver`, `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-events-manager`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-connector-dispatch`, `cpt-frontx-telemetry-component-dev-inspector`

**Interfaces**: `cpt-frontx-telemetry-interface-reporter-entry`, `cpt-frontx-telemetry-interface-mfe-report-payload`, `cpt-frontx-telemetry-interface-declared-capture-surface`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-microfrontend` | Records the microfrontend's declared events through a reporter, which hands the events to the shell; the microfrontend has no path to consent or identity |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client; the shell's handler calls the receiver with each payload, and the shell's consent gate and connectors apply to the records |
| `cpt-frontx-telemetry-actor-application-developer` | Writes a microfrontend's catalog and records the microfrontend's events; on the shell side, supplies connectors and consent as the other features specify |
| `cpt-frontx-telemetry-actor-product-analyst` | Reads a microfrontend's records with the records' declared namespace, marked as not verified |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives microfrontend records only through the shell's connectors, under the shell's consent |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **ADR**: [ADR/0001-declared-capture-connector-delivery.md](../../ADR/0001-declared-capture-connector-delivery.md); the root decision record [ADR/0007-action-dispatch-and-chaining.md](../../../../../architecture/ADR/0007-action-dispatch-and-chaining.md), which states that an action handler gets no authenticated sender identity
- **Dependencies**: The consent-gate feature: this feature attaches the microfrontend limit to that feature's hold, and that feature's release, denial, destroy drop and hold-off rules apply to that limit unchanged. The connector-delivery feature: that feature's record hand-off, gate stage, flush-request entry and accepts-reports value are used unchanged, with the mark added to what the first two carry. The declared-events feature: the reporter takes the microfrontend's catalog through that feature's catalog-check type and typed-call check, and the receiver's records are enriched by that feature's contained enrichment. The event-collection feature: the receiver's records are built by that feature's record path, and that feature's forced drain is called after a report handled while the page is hidden. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-measure-flow`

### Microfrontend Reports Its Events

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`

**Actor**: `cpt-frontx-telemetry-actor-microfrontend`

**Realizes**: `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Success Scenarios**:
- The shell accepts reports. The microfrontend records declared events, and the reporter hands the events over as one payload per batch, with protocol version 1: after a short timer, at 100 records, on flush, when the page becomes hidden, or on pagehide.
- The answer is late. The reporter holds up to 100 records, dropping the oldest, and hands the held records over at once when the answer is true.

**Error Scenarios**:
- The shell does not accept reports: the reporter drops what the reporter holds, sends nothing and prints nothing.
- The microfrontend records a name the microfrontend's catalog does not declare, or data of the wrong shape: the type check fails before the microfrontend is built.
- The send function throws or returns a rejected promise: that batch is lost, nothing reaches the microfrontend, and nothing is printed.
- The accepts-reports source throws when the reporter subscribes: the reporter has no answer. The reporter holds up to 100 records, drops the held records at dispose, and prints nothing.
- A call after dispose: the call is ignored.

**Steps**:
1. [x] - `p1` - Template wiring creates the reporter with `createTelemetryReporter`, giving the namespace, the entry identity, a send callback bound to the wiring's transport, and the accepts-reports source - `inst-rep-create`
2. [x] - `p1` - System starts the reporter with no answer, subscribes to the source with `cpt-frontx-telemetry-algo-microfrontend-reporting-answer`, and, where `window` exists, adds one listener for the page becoming hidden and one for pagehide; each runs `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`. A subscribe call that throws is discarded and leaves the reporter with no answer: the reporter holds up to 100 records, drops the held records at dispose, and prints nothing - `inst-rep-init`
3. [x] - `p1` - Developer writes the microfrontend's catalog and records a declared event through `record(name, data)`. The type checker applies `cpt-frontx-telemetry-algo-declared-events-catalog-rules` with the reporter's namespace, and `cpt-frontx-telemetry-algo-declared-events-typed-call-check` to the call - `inst-rep-record-call`
4. [x] - `p1` - **IF** the catalog, the namespace or the call breaks a rule, **RETURN** a type error before the microfrontend is built - `inst-rep-type-error`
5. [x] - `p1` - At runtime, system runs `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record` - `inst-rep-run-record`
6. [x] - `p1` - System hands buffered records over by `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` on each trigger that algorithm names; the template's transport carries each payload to the shell's handler, which calls `receiveReport` - `inst-rep-hand-over`
7. [x] - `p1` - **RETURN** nothing to the caller: no value, no promise and no thrown error - `inst-rep-return`

### Shell Receives A Report

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`

**Actor**: `cpt-frontx-telemetry-actor-shell`

**Realizes**: `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Success Scenarios**:
- The handler calls `receiveReport` with a payload. Each declared event that passes the checks is recorded through the client with a shell-assigned identifier and trigger time, the declared namespace and the reported time. The record then reaches the connectors, or the collector in a client without connectors, as the shell's own records do.
- While consent is unknown, the gate holds the records within the microfrontend limit and releases these records with the shell's held records on a grant, in arrival order.

**Error Scenarios**:
- The payload states a protocol version other than 1: the whole payload is refused, with a development notice. A payload with no protocol version, or one that is not a positive integer, is refused as malformed.
- The payload fails the payload check, claims the shell's namespace, or comes from a second entry identity for a taken namespace: the whole payload is dropped, and nothing reaches the handler.
- One entry fails the entry's checks or enrichment: that entry is dropped, and the rest of the payload goes on.
- In a client with application connectors, an entry was produced at or before the time the effective consent state last stopped being denied: that entry is dropped, the rest of the payload goes on, and the shipped logger reports the count once for the payload.
- The client is destroyed: the payload is dropped silently.
- No `window` present: the payload is dropped silently, before any check, and no namespace claim is made.
- The client has not started: each accepted record goes through the record hand-off as the shell's own records do before start, so the record is queued for the collector where the collector is on and reaches no connector. The namespace claim is still made.

**Steps**:
1. [x] - `p1` - Shell creates the client with the shell's namespace and connectors, and sets the accepts-reports signal from `acceptsReports()`, as the connector-delivery feature specifies - `inst-rcv-create-client`
2. [x] - `p1` - Shell starts the client. At step `inst-sp-hint-notice` of `cpt-frontx-telemetry-algo-consent-gate-start-pass`, with unknown and holding on, the development notice names both limits: up to 1000 of the shell's own records and up to 500 microfrontend records. The step's other cases stay unchanged - `inst-rcv-start-notice`
3. [x] - `p1` - Template wiring registers `telemetryReportPayloadSchema` with the wiring's transport and a handler that calls `receiveReport(payload)` - `inst-rcv-register`
4. [x] - `p1` - **IF** `window` is undefined when the handler calls `receiveReport`, **RETURN** nothing before the receipt runs, so the payload is not checked and no namespace claim is made - `inst-rcv-no-window`
5. [x] - `p1` - Handler calls `receiveReport(payload)`; system runs `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt` - `inst-rcv-call`
6. [x] - `p1` - Consent gate and connector dispatch handle each accepted record as the consent-gate and connector-delivery features specify, with the microfrontend limit of `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit` while consent is unknown - `inst-rcv-deliver`
7. [x] - `p1` - **RETURN** nothing to the handler; `receiveReport` never throws - `inst-rcv-return`

### Microfrontend Leaves The Page

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Actor**: `cpt-frontx-telemetry-actor-microfrontend`

**Realizes**: `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Success Scenarios**:
- The runtime unmounts the microfrontend. Inside unmount, the wiring calls `flush()` and then `dispose()`, and the records still pending reach the shell before unmount returns.
- The page becomes hidden or closes. The reporter hands over synchronously in the reporter's listener, and the shell follows that payload with another connector flush and an immediate collector drain.

**Error Scenarios**:
- Unmount happens before the shell's answer arrives: what the reporter holds is dropped at dispose, as `cpt-frontx-telemetry-component-mfe-reporter` states. At most 100 records are lost this way. This happens in two cases only: a microfrontend unmounts before the shell sets the accepts-reports signal, which the shell's base domains carry from the start, or the source threw when the reporter subscribed.
- The browser ends the page before a request leaves: the page-close hand-over is best effort.

**Steps**:
1. [x] - `p1` - Runtime calls the microfrontend's unmount; inside unmount, the wiring calls `flush()`, which runs `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` synchronously - `inst-lv-flush`
2. [x] - `p1` - Wiring then calls `dispose()`, which runs `cpt-frontx-telemetry-algo-microfrontend-reporting-dispose` - `inst-lv-dispose`
3. [x] - `p1` - **IF** the page becomes hidden or closes while the microfrontend is mounted, the reporter's listener runs `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` synchronously inside the event, and the receipt asks for another flush and an immediate drain, as `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt` says - `inst-lv-page-close`
4. [x] - `p1` - **RETURN** nothing - `inst-lv-return`

## 3. Processes / Business Logic (CDSL)

### Reporter Record

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`

**Input**: A declared name and the data given with that name, already accepted by the type check, and the reporter's state

**Output**: One entry added to the buffer, dropped, or handed over with the buffer; nothing returned

**Steps**:
1. [x] - `p1` - **IF** the reporter is disposed, **RETURN** nothing; the call is ignored - `inst-rr-check-disposed`
2. [x] - `p1` - **TRY** the steps below - `inst-rr-try`
   1. [x] - `p1` - **IF** the reporter is silent, because the last answer was false, **RETURN** nothing; the record is dropped at once - `inst-rr-check-silent`
   2. [x] - `p1` - Make an entry with `kind` `'declared'`, the name, the data, and `time_produced` set to the current time on the page's monotonic clock - `inst-rr-make-entry`
   3. [x] - `p1` - **IF** the buffer already holds 100 entries, which can happen only while there is no answer, drop the oldest entry - `inst-rr-evict-oldest`
   4. [x] - `p1` - Add the entry at the end of the buffer, so entries keep the order the entries were made in - `inst-rr-add`
   5. [x] - `p1` - **IF** the reporter is sending - `inst-rr-check-sending`
      1. [x] - `p1` - **IF** the buffer holds 100 entries after the add, hand over at once, using `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` - `inst-rr-full-hand-over`
      2. [x] - `p1` - **ELSE IF** no timer is running, start a timer of one second that runs the hand-over. Later records do not restart the timer, so no entry waits longer than one second - `inst-rr-start-timer`
3. [x] - `p1` - **CATCH** any failure: discard the failure; nothing is printed and nothing reaches the caller - `inst-rr-catch`
4. [x] - `p1` - **RETURN** nothing - `inst-rr-return`

### Reporter Hand-Over

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`

**Input**: One trigger: the timer, a full buffer, a call to `flush()`, the page becoming hidden, pagehide, or a true answer

**Output**: At most one payload passed to the send function, synchronously; an empty buffer when one was passed

**Steps**:
1. [x] - `p1` - **IF** the reporter is disposed or is not sending, **RETURN** nothing. With no answer yet, the buffer stays unchanged - `inst-ho-check-sending`
2. [x] - `p1` - **IF** the trigger is a visibility change and the page is not hidden, **RETURN** nothing - `inst-ho-check-hidden`
3. [x] - `p1` - Stop the timer if the timer is running - `inst-ho-stop-timer`
4. [x] - `p1` - **IF** the buffer is empty, **RETURN** nothing - `inst-ho-check-empty`
5. [x] - `p1` - Take every entry out of the buffer and clear the buffer, then build one payload: `protocol_version` 1, `namespace`, `mfe_entry_id` and `entries` in the order made. The buffer never holds more than 100 entries, so one payload carries every entry - `inst-ho-build`
6. [x] - `p1` - **TRY** call the send callback with the payload, synchronously, so a hand-over inside unmount or inside a page event happens before that unmount or event returns. **IF** the callback returns a promise, attach a rejection handler that discards the rejection, and do not wait for the promise - `inst-ho-send`
7. [x] - `p1` - **CATCH** a thrown value: discard the value; the batch is lost and nothing is printed - `inst-ho-catch`
8. [x] - `p1` - **RETURN** nothing - `inst-ho-return`

### Accepts-Reports Answer

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-answer`

**Input**: One answer from the accepts-reports source

**Output**: The reporter's state set from the answer; held entries handed over or dropped

**Steps**:
1. [x] - `p1` - **IF** the reporter is disposed, **RETURN** nothing - `inst-ans-check-disposed`
2. [x] - `p1` - **IF** the answer is `true` - `inst-ans-check-true`
   1. [x] - `p1` - Set the state to sending, using `cpt-frontx-telemetry-state-microfrontend-reporting-reporter` - `inst-ans-set-sending`
   2. [x] - `p1` - Hand over what the buffer holds at once, using `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` - `inst-ans-release`
3. [x] - `p1` - **ELSE IF** the answer is `false` - `inst-ans-check-false`
   1. [x] - `p1` - Set the state to silent, drop every entry in the buffer and stop the timer. Nothing is sent and nothing is printed - `inst-ans-drop`
4. [x] - `p1` - **ELSE** the value is neither: ignore the value, and keep the state - `inst-ans-ignore`
5. [x] - `p1` - **RETURN** nothing - `inst-ans-return`

### Reporter Dispose

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-dispose`

**Input**: A call to `dispose()`, which the wiring makes inside unmount after `flush()`

**Output**: A reporter with no listener, no timer and no subscription, which ignores later calls

**Steps**:
1. [x] - `p1` - **IF** the reporter is already disposed, **RETURN** nothing - `inst-dsp-check-disposed`
2. [x] - `p1` - Set the state to disposed first, so later `record`, `flush` and `dispose` calls and later answers are ignored, even if a step below fails - `inst-dsp-set-disposed`
3. [x] - `p1` - **TRY** the steps below - `inst-dsp-try`
   1. [x] - `p1` - Remove the listener for the page becoming hidden and the pagehide listener - `inst-dsp-remove-listeners`
   2. [x] - `p1` - Stop the timer, and remove the listener from the accepts-reports source if the subscribe call returned a remove callback - `inst-dsp-stop`
   3. [x] - `p1` - Drop whatever the buffer still holds. After `flush()` while sending, the buffer is already empty. With no answer yet, the records are dropped, as `cpt-frontx-telemetry-component-mfe-reporter` states. This happens only when the microfrontend unmounts before the shell sets the accepts-reports signal, or when the source threw at subscribe - `inst-dsp-drop`
4. [x] - `p1` - **CATCH** any failure: discard the failure; nothing is printed - `inst-dsp-catch`
5. [x] - `p1` - **RETURN** nothing - `inst-dsp-return`

### Payload Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`

**Input**: The value the handler passed to `receiveReport`

**Output**: The payload accepted so that the payload's entries are checked, or refused as a whole

**Steps**:
1. [x] - `p1` - **IF** the value is not a plain object, refuse the value - `inst-pc-check-object`
2. [x] - `p1` - **IF** the value is a plain object and the value's `protocol_version` is missing or is not a positive safe integer, such as `0`, `-1`, `1.5`, `null` or the string `'1'`, refuse the payload as malformed: report the refusal through the shipped logger, without the value, and **RETURN** refused. No other field is read - `inst-pc-check-version`
3. [x] - `p1` - **ELSE IF** the value is a plain object and the value's `protocol_version` is not 1, the one version this receiver supports - `inst-pc-check-supported`
   1. [x] - `p1` - Raise a development notice that names the version and says the shell supports version 1, at most once for each version, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices` - `inst-pc-version-notice`
   2. [x] - `p1` - Report the refusal through the shipped logger, and **RETURN** refused. No other field is read, so a payload of another major version is never misread - `inst-pc-refuse-version`
4. [x] - `p1` - **IF** `namespace` is not a string of 1 to 64 characters that starts with a lower-case letter and holds only lower-case letters, digits, `_` and `-`, or is reserved (`frontx`, `page_view`, `session_start`, or starting with `autocapture_`), refuse the payload - `inst-pc-check-namespace`
   1. [x] - `p1` - **IF** the namespace is a string longer than 64 characters, raise a development notice that names the namespace, at most once for each namespace, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices` - `inst-pc-long-namespace-notice`
5. [x] - `p1` - **IF** `mfe_entry_id` is not a non-empty string of at most 256 characters, refuse the payload - `inst-pc-check-entry-id`
   1. [x] - `p1` - **IF** the entry identity is a string longer than 256 characters, raise a development notice that names the namespace, at most once for each entry identity, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices` - `inst-pc-long-entry-id-notice`
6. [x] - `p1` - **IF** `entries` is not an array of 1 to 100 items, refuse the payload. The number of items is read once, here, and the receipt goes through that many entries - `inst-pc-check-entries`
7. [x] - `p1` - Ignore every other field of the payload, so a payload from a newer reporter passes - `inst-pc-ignore-unknown`
8. [x] - `p1` - **IF** the payload was refused, report the refusal through the shipped logger, which prints only when verbose logging is on, and **RETURN** refused - `inst-pc-refuse`
9. [x] - `p1` - **RETURN** accepted - `inst-pc-return`

### Namespace Claim

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim`

**Input**: An accepted payload's namespace and entry identity, the shell's namespace option, and the claims made so far on this client

**Output**: The payload allowed, or refused as a whole

**Steps**:
1. [x] - `p1` - **IF** the namespace equals the shell's namespace option - `inst-nc-check-shell`
   1. [x] - `p1` - Raise a development notice that a microfrontend payload claimed the shell's namespace, at most once for each pair of namespace and entry identity - `inst-nc-shell-notice`
   2. [x] - `p1` - **RETURN** refused; the namespace is not claimed - `inst-nc-refuse-shell`
2. [x] - `p1` - **IF** the namespace has no claim yet and the client already holds 64 claims - `inst-nc-check-claim-limit`
   1. [x] - `p1` - Raise a development notice that the client's limit of 64 claimed namespaces is reached, naming the namespace and the entry refused, at most once for each pair of namespace and entry identity - `inst-nc-limit-notice`
   2. [x] - `p1` - **RETURN** refused; the namespace is not claimed - `inst-nc-refuse-limit`
3. [x] - `p1` - **IF** the namespace has no claim yet, record a claim for this entry identity and **RETURN** allowed. A claim lasts for the client's life - `inst-nc-first-claim`
4. [x] - `p1` - **IF** the claim holds this same entry identity, **RETURN** allowed; a remount sends the same identity - `inst-nc-same-entry`
5. [x] - `p1` - **ELSE** the claim holds a different entry identity - `inst-nc-taken`
   1. [x] - `p1` - Raise a development notice that names the namespace, the entry that holds the namespace and the entry refused, at most once for each pair of namespace and refused entry identity - `inst-nc-taken-notice`
   2. [x] - `p1` - **RETURN** refused - `inst-nc-refuse-taken`

### Entry Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`

**Input**: One entry from an allowed payload, and the payload's namespace

**Output**: The entry's name, data and production time accepted, or the entry dropped on its own

**Steps**:
1. [x] - `p1` - **IF** the entry is not a plain object, `name` is not a string, `time_produced` is not a finite number, or `data` is present and is not a plain object, drop the entry - `inst-ec-check-shape`
2. [x] - `p1` - Ignore every other field of the entry - `inst-ec-ignore-unknown`
3. [x] - `p1` - **IF** `kind` is `'package'` - `inst-ec-check-package`
   1. [x] - `p1` - **IF** the name is not in the fixed list of package-defined names, drop the entry. The interaction-error-events feature adds the dialog, action and error names, and the rebuild of each of those kinds from the kind's field allowlist after this step; the flow-events feature adds the flow names and the rebuild of the entries with those names - `inst-ec-drop-unknown-package`
4. [x] - `p1` - **ELSE IF** `kind` is `'declared'` - `inst-ec-check-declared`
   1. [x] - `p1` - **IF** the name's first segment is `frontx`, drop the entry - `inst-ec-drop-frontx`
   2. [x] - `p1` - **IF** the name is `page_view` or `session_start`, or starts with `autocapture_`, drop the entry - `inst-ec-drop-shipped-name`
   3. [x] - `p1` - **IF** the name does not start with the payload's namespace followed by a dot and at least one more character, drop the entry - `inst-ec-drop-outside-namespace`
   4. [x] - `p1` - **IF** the name is longer than 128 characters, drop the entry - `inst-ec-drop-long-name`
      1. [x] - `p1` - Raise a development notice that names the namespace and the event name, at most once for each event name, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices` - `inst-ec-long-name-notice`
   5. [x] - `p1` - For every entry that passed the kind checks, whatever its kind: **IF** data is present, make the data's JSON-like copy by the copy rules of step `inst-deep-copy` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`, which the consent gate uses for records, so no `toJSON` method is called. The copy stops after 2048 visited values; an entry whose data has more values is dropped as over the data cap, as in the next step. **IF** the copy fails for any other reason, drop the entry. Otherwise use the copy as the record's data, serialize it as JSON and measure the JSON in UTF-8 bytes. Absent data measures 0 bytes - `inst-ec-measure`
   6. [x] - `p1` - For every entry that passed the kind checks, whatever its kind: **IF** the data is larger than 2048 bytes, or the copy stopped at the copy's value budget, drop the entry, and raise a development notice that names the namespace and the event name, at most once for each event name - `inst-ec-drop-oversize`
5. [x] - `p1` - **ELSE** the kind is unknown: drop the entry - `inst-ec-drop-unknown-kind`
6. [x] - `p1` - **RETURN** the accepted kind, name, data and production time, each read once from the entry; a dropped entry is reported through the shipped logger only - `inst-ec-return`

### Report Receipt

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`

**Input**: A call to `receiveReport(payload)` on the shell's client

**Output**: Each accepted entry recorded through the client with the microfrontend mark; nothing returned

**Steps**:
1. [x] - `p1` - **IF** the client is destroyed, **RETURN** nothing at once; the payload is dropped silently - `inst-rc-check-destroyed`
2. [x] - `p1` - **TRY** the steps below - `inst-rc-try`
   1. [x] - `p1` - Check the payload, using `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`. **IF** the payload is refused, **RETURN** nothing - `inst-rc-check-payload`
   2. [x] - `p1` - Check the namespace claim, using `cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim`. **IF** the claim is refused, **RETURN** nothing - `inst-rc-check-claim`
   3. [x] - `p1` - **FOR EACH** entry, in payload order - `inst-rc-each-entry`
      1. [x] - `p1` - **IF** the client was destroyed during this loop, stop - `inst-rc-stop-destroyed`
      2. [x] - `p1` - **TRY** check the entry, using `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`, and record an accepted one that the step below does not drop, using `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record` - `inst-rc-record-entry`
         1. [x] - `p1` - **IF** the client has application connectors, the consent gate has a denied-end time, read through the gate's internal accessor for each entry as `cpt-frontx-telemetry-algo-consent-gate-denied-end` gives that time, and the accepted entry's production time is at or before that time, drop the entry and count the drop. This runs for declared and package-defined entries alike and before anything else is done with the entry, so a dropped error entry uses no microfrontend allowance. A collector-only client skips this step - `inst-rc-drop-denied-period`
      3. [x] - `p1` - **CATCH** a failure for that entry: report the failure through the shipped logger and go on to the next entry - `inst-rc-catch-entry`
   4. [x] - `p1` - **IF** step `inst-rc-drop-denied-period` dropped at least one entry of the payload, report the count once through the shipped logger, which prints only when verbose logging is on. The report holds no part of an entry - `inst-rc-log-denied-period`
   5. [x] - `p1` - **IF** at least one entry was recorded, the client is not destroyed, and the page is hidden - `inst-rc-check-hidden`
      1. [x] - `p1` - Ask connector dispatch for another flush, through dispatch's flush-request entry, step `inst-flush-on-request` of `cpt-frontx-telemetry-algo-connector-delivery-page-flush` - `inst-rc-request-flush`
      2. [x] - `p1` - Ask the events manager for an immediate collector drain, as step `inst-exec-drain` of `cpt-frontx-telemetry-algo-event-collection-forced-drain` runs; with the collector off, the collector's queue is empty and nothing is posted - `inst-rc-request-drain`
3. [x] - `p1` - **CATCH** any other failure: report the failure through the shipped logger; nothing reaches the handler - `inst-rc-catch`
4. [x] - `p1` - **RETURN** nothing - `inst-rc-return`

### Marked Record Path

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

The client's internal record path for the receiver. No public client method offers this path, so nothing outside the receiver can set or clear the mark.

**Input**: An accepted entry's name, data and production time, and the payload's namespace

**Output**: One record built, enriched and handed on as any record from a surface this design adds, with the mark beside the record until the consent gate

**Steps**:
1. [x] - `p1` - Build the record call from the name, the data, `context_mfe_namespace` set to the payload's namespace, `context_mfe_produced_time` set to the entry's production time, and `context_mfe_attribution` set to `'declared'`, for every accepted entry. Nothing else from the entry or the payload reaches the record - `inst-mr-build-call`
2. [x] - `p1` - Pass the call and the mark to the events manager as a call from a surface this design adds. The record path assigns the record identifier and the trigger time after these fields, as steps `inst-normalize-params` to `inst-apply-identity-last` of `cpt-frontx-telemetry-algo-event-collection-record-build` say, so the reported time never replaces the trigger time - `inst-mr-pass`
3. [x] - `p1` - Run `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`. Enrichment is contained, using `cpt-frontx-telemetry-algo-declared-events-contained-enrichment`. The collector queue and the dev inspector receive the record without the mark - `inst-mr-handoff`
4. [x] - `p1` - At step `inst-hand-toward-connectors` of that hand-off, pass the mark with the record to the gate's stage. The stage's step `inst-pass-at-once` passes the mark to `cpt-frontx-telemetry-algo-consent-gate-apply-rules` - `inst-mr-carry-mark`
5. [x] - `p1` - The consent rules treat the record as any record: the rules drop the record, pass the record's frozen copy to dispatch without the mark, or at step `inst-rules-hold` hold the copy with the record's mark, using `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit` - `inst-mr-rules`
6. [x] - `p1` - **RETURN** whether the record was made and neither the record path nor the consent rules dropped the record, so the receipt counts only such a record as recorded - `inst-mr-return`

### Microfrontend Limit

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit`

This algorithm attaches to `cpt-frontx-telemetry-algo-consent-gate-hold` and runs at the start of that algorithm, before step `inst-hold-check-full`. A copy without the mark skips this algorithm and goes on to that step, which counts only the shell's own records against the shell limit. Records the shell's own listeners make from a microfrontend's activity, for example through autocapture, carry no mark and count against the shell limit. The consent-gate feature's other rules apply to both limits as they are. A grant releases every held record, from both limits, in the order the records arrived at the gate (steps `inst-chg-snapshot` and `inst-chg-each-held`). A denial drops all held records (`inst-chg-new-generation`). The destroy drop empties both (`inst-dd-drop-all`). With `holdWhileUnknown` off, step `inst-rules-check-drop` drops a marked record before it reaches the hold. Within the gate, a microfrontend record's reported time never orders, drops or releases anything. The receiver reads the reported time once, before the record reaches the gate, at step `inst-rc-drop-denied-period` of `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`.

**Input**: One frozen copy to hold, with the microfrontend mark and the generation the record carries

**Output**: The copy at the end of the hold; at most 500 marked records held, the oldest marked record evicted first; no held shell record touched

**Steps**:
1. [x] - `p1` - **IF** the microfrontend limit is full, with 500 marked records already held - `inst-ml-check-full`
   1. [x] - `p1` - Drop the oldest held marked record. Held shell records stay in place - `inst-ml-evict-oldest`
   2. [x] - `p1` - **IF** the build is the development build and the notice state of `cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice` allows the notice - `inst-ml-check-notice`
      1. [x] - `p1` - Show one development notice that the consent hold's microfrontend limit of 500 records is full and the oldest microfrontend records are being dropped - `inst-ml-notice`
2. [x] - `p1` - Add the copy at the end of the hold, keeping one arrival order across both limits, with its mark kept inside the gate so the limit can count the copy, and with the generation the record carries kept beside it, as `cpt-frontx-telemetry-algo-consent-gate-record-generation` defines - `inst-ml-add`
3. [x] - `p1` - **RETURN** nothing; the hold algorithm's shell steps are skipped for this copy, and the production build shows no notice - `inst-ml-return`

## 4. States (CDSL)

### Reporter State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-microfrontend-reporting-reporter`

**States**: NO_ANSWER, SENDING, SILENT, DISPOSED

**Initial State**: NO_ANSWER

**Transitions**:
1. [x] - `p1` - **FROM** NO_ANSWER **TO** NO_ANSWER **WHEN** a record is made; the record is held, at most 100 entries with the oldest dropped first, and nothing is sent - `inst-rs-hold`
2. [x] - `p1` - **FROM** NO_ANSWER **TO** SENDING **WHEN** the source answers `true`; what is held is handed over at once as one payload - `inst-rs-no-answer-sending`
3. [x] - `p1` - **FROM** NO_ANSWER **TO** SILENT **WHEN** the source answers `false`; what is held is dropped - `inst-rs-no-answer-silent`
4. [x] - `p1` - **FROM** SENDING **TO** SENDING **WHEN** a record is made or a hand-over trigger fires; payloads go to the send callback - `inst-rs-sending`
5. [x] - `p1` - **FROM** SENDING **TO** SILENT **WHEN** the source answers `false`; the buffer is dropped and the timer stopped - `inst-rs-sending-silent`
6. [x] - `p1` - **FROM** SILENT **TO** SILENT **WHEN** a record is made; the record is dropped at once, and nothing is sent or printed - `inst-rs-silent`
7. [x] - `p1` - **FROM** SILENT **TO** SENDING **WHEN** the source answers `true`; records made from then on are sent - `inst-rs-silent-sending`
8. [x] - `p1` - **FROM** NO_ANSWER, SENDING or SILENT **TO** DISPOSED **WHEN** `dispose()` is called - `inst-rs-dispose`
9. [x] - `p1` - **FROM** DISPOSED **TO** DISPOSED **WHEN** any call or answer arrives; the call or answer is ignored - `inst-rs-disposed`

### Microfrontend Limit Notice State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice`

One machine per consent gate. A period in which consent is unknown starts when the gate is built with an unknown effective state, or when the effective state changes to unknown. Such a period ends when the effective state changes to granted or denied. Only the development build shows the notice.

**States**: ARMED, SHOWN

**Initial State**: ARMED

**Transitions**:
1. [x] - `p1` - **FROM** ARMED **TO** SHOWN **WHEN** a marked record is dropped because the microfrontend limit is full; one notice is shown - `inst-ln-show`
2. [x] - `p1` - **FROM** SHOWN **TO** SHOWN **WHEN** another marked record is dropped in the same period; no notice is shown - `inst-ln-quiet`
3. [x] - `p1` - **FROM** SHOWN **TO** ARMED **WHEN** the effective state changes from unknown to granted or denied, which ends the period; a later period can show one notice again - `inst-ln-rearm`

## 5. Definitions of Done

Unit tests that need to see what a connector cannot, such as the size of each limit, are tests on the gate module itself. These tests read the shell limit's size and the microfrontend limit's size through the gate's internal accessor, which is not part of the public API. Unit tests run under both build-kind values where a notice is involved.

### The Second Entry Point

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-second-entry`

The package **MUST** add the export `./reporter` to its manifest, with declarations and a build in each module format, and **MUST** build that entry from a separate source module. The entry **MUST** export `createTelemetryReporter` and the reporter's types, and nothing else. The entry **MUST NOT** import the client, the events manager, the consent gate, a connector or the receiver. The entry shares type-only modules, such as the catalog types and the payload type, and the flow tracker module, which imports nothing from those. The entry has no development build, because it has no development-only code. The package **MUST NOT** import the microfrontend runtime, in either entry.

**Verification**: The package's post-build check asserts that the reporter's files exist in both module formats with declarations, that the manifest's `./reporter` export points at those files, and that the reporter bundle holds no client code. The package's existing lint and dependency rules, which forbid any ecosystem import from the package's source, cover the runtime.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`

**Constraints**: `cpt-frontx-telemetry-constraint-standalone-boundary`

**Touches**:
- Entities: `ReportPayload`

### The Reporter's Size

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-size`

The reporter entry **MUST** stay small. The entry's budget targets 2 kB minified and gzipped. The package build **MUST** include a size check that minifies and gzips the reporter's module build and fails when the result exceeds the limit. The limit **MUST** be the entry's measured size rounded up to a multiple of 100 bytes; a size that is already a multiple stays unchanged. The DESIGN's 2 kB is a target: if the measured size is above 2048 bytes, the implementing change records that in the DESIGN before setting the limit. The size check runs in the package build after the reporter bundle is built, beside the existing post-build check, and fails the build above the limit. The size check script, `scripts/check-reporter-size.mjs`, holds the limit.

**Verification**: The size check runs in the package build and fails the build above the limit. A test of the check itself asserts that the check fails for a file over the limit.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`

### Declared Events In A Microfrontend

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-declared-events`

The reporter **MUST** take the microfrontend's catalog as a type parameter, through the exported catalog-check type, with the reporter's namespace option typed from the catalog; a reporter with no catalog **MUST** take any string as the namespace option, and **MUST NOT** compile without a namespace. Every declared name **MUST** start with that namespace. `record(name, data)` **MUST** accept only declared names and the data shapes declared for those names. Each entry **MUST** carry the time the entry was produced, read from the page's monotonic clock.

**Verification**: Type tests assert that each of these fails to compile: a reporter whose catalog names do not start with the reporter's namespace, a namespace option that does not match the catalog, a call with an undeclared name, and a call with data of the wrong shape. The type tests also assert that a correct call compiles, and that a reporter with no catalog compiles with a namespace and not without a namespace. A unit test sends the dialog, action, error and flow records of a reporter with no catalog to a client's receiver and asserts that the records reach a test connector with the namespace. A unit test with the page clock driven through fake timers asserts that each entry carries the time of the entry's `record` call.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`

**Touches**:
- Entities: `EventCatalog`, `ReportPayload`

### Reporter Buffer And Hand-Over

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-buffer`

The reporter **MUST** buffer at most 100 entries and hand the entries over as one payload per batch: one second after the first buffered entry, at once when the buffer reaches 100, synchronously on `flush()`, when the page becomes hidden, and on pagehide. Entries **MUST** keep the order the entries were made in, within a payload and across payloads.

**Verification**: Unit tests with fake timers assert one payload one second after the first record, and that later records do not delay that payload. The tests assert that the 100th record hands over at once with 100 entries, and that `flush()` hands over before returning. The tests assert that the page becoming hidden and pagehide each hand over inside the event, and that a visibility change to visible hands over nothing. The tests also assert that entries arrive in the order made.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Touches**:
- Entities: `ReportPayload`

### Silent Without Shell Telemetry

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-accepts-reports`

While the accepts-reports source has no answer, the reporter **MUST** hold at most 100 entries, dropping the oldest first, and send nothing. On a `true` answer the reporter **MUST** hand over what the reporter holds and send from then on. On a `false` answer the reporter **MUST** drop what the reporter holds, send nothing and print nothing. This DoD covers the reporter's half of `cpt-frontx-telemetry-nfr-unused-cost`.

**Verification**: Unit tests record 105 entries with no answer, then answer `true`, and assert one payload with the newest 100 in order. A unit test answers `false` and asserts zero send calls and zero console output, with every console method spied on. A unit test answers `true`, then `false`, and asserts the buffer is dropped and nothing more is sent.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-answer`
- `cpt-frontx-telemetry-state-microfrontend-reporting-reporter`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`

### What The Reporter Cannot Do

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-reporter-scope`

The reporter **MUST NOT** offer an identify, reset or consent operation, **MUST NOT** install a window error listener, and **MUST NOT** print anything. The reporter's only listeners are for the page becoming hidden and for pagehide. `record`, `flush` and `dispose` **MUST** return nothing awaitable and **MUST NOT** throw, even when the send function throws or rejects.

**Verification**: A type test asserts that the reporter has no identify, reset or consent member. Unit tests spy on `addEventListener` and assert that only the two page listeners are added. A unit test with a send function that throws and one that rejects asserts that no call throws, nothing is printed, and the next batch is still sent. Unit tests with a source whose remove function throws, and with a source whose subscribe call throws, assert that `dispose()` does not throw, that a later `record` sends nothing, and that nothing is printed.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-dispose`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`

**Touches**:
- Entities: `ReportPayload`

### Dispose Removes Listeners And Timer

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-dispose`

`dispose()` **MUST** remove the reporter's two page listeners, stop the reporter's timer, remove the reporter's listener from the accepts-reports source, and drop what the reporter still holds. Later calls **MUST** be ignored.

**Verification**: A unit test disposes a reporter with a running timer and asserts that the listeners are removed, the timer does not fire, the source's listener is removed, and a later `record`, `flush` or answer sends nothing. A unit test records with no answer, then disposes, and asserts that what was held is dropped, nothing is sent and nothing is printed.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-dispose`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Touches**:
- Entities: `ReportPayload`

### The Payload Schema

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-payload-schema`

The main entry **MUST** export `telemetryReportPayloadSchema`, the payload's JSON Schema as plain data, and the type `TelemetryReportPayload`. The schema **MUST** use JSON Schema draft 2020-12, with `$schema` set to `https://json-schema.org/draft/2020-12/schema`, the draft the runtime's type system uses. The schema **MUST** require `protocol_version`, `namespace`, `mfe_entry_id` and `entries` with 1 to 100 items, and each entry's `kind`, `name` and `time_produced`. The schema **MUST** allow additional properties at payload and entry level. The schema **MUST NOT** restrict a field's value more than the receiver's own checks do:
- `protocol_version` is an integer of at least 1, with no fixed value, so a payload of another major version passes the transport and reaches the receiver's refusal and the refusal's notice;
- `namespace`, `mfe_entry_id`, `kind` and `name` are any string, with no enum, pattern or length rule;
- `time_produced` is a number;
- `data` is an object;
- the only count rule is 1 to 100 entries.

The schema is stricter in one way only. An entry that lacks `kind`, `name` or `time_produced` fails the whole payload at the transport, while the receiver would drop that entry on its own.

The receiver, not the schema, enforces values and lengths. The payload **MUST** evolve by addition only; a change that cannot be made by addition takes the next protocol version.

**Verification**: Unit tests validate sample payloads against the schema with a JSON Schema validator in the test only. The unit tests assert that a payload with an extra field and an entry with an extra field pass, that a payload with `protocol_version` 1, and one with 2, pass, that a payload without `protocol_version`, or with 0, -1, 1.5 or the string `'1'`, fails, that a payload of 101 entries or a missing required field fails, and that the schema survives a JSON round trip unchanged. A unit test asserts that an entry with an unknown `kind` passes the schema, and that the receiver drops that entry on its own.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`

**Touches**:
- Entities: `ReportPayload`

### The Payload Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-payload-check`

The receiver **MUST** refuse, as a whole, a payload that is not an object. The receiver **MUST** refuse, as a whole, a payload whose namespace is not 1 to 64 characters, a lower-case letter first and then lower-case letters, digits, `_` or `-`, or is reserved. The refusal is logged like the receiver's other refusals of a payload, without the namespace. The receiver **MUST** refuse, as a whole, a payload that has no entry identity or an entry identity longer than 256 characters, or that has no entries or more than 100. The receiver **MUST** ignore fields the receiver does not know, at payload and entry level, and **MUST NOT** copy such fields into a record.

**Verification**: Unit tests call `receiveReport` with each refused shape and assert that the test connector and the collector queue receive nothing. A unit test adds unknown fields to a payload and to an entry and asserts that the record is accepted and carries none of the unknown fields. Unit tests at each length limit assert that a namespace of 64 characters and an entry identity of 256 characters are accepted, and that one character more refuses the payload. Unit tests assert that the namespaces `Orders`, `orders.eu`, `1orders` and an empty one refuse the payload with one log line that does not repeat the namespace, and that `orders` and `acme-billing_2` are accepted.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`

**Touches**:
- Entities: `ReportPayload`, `Record`

### The Protocol Version

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-protocol-version`

Every payload the reporter hands over **MUST** state `protocol_version` 1. The receiver **MUST** refuse, as a whole, a payload whose `protocol_version` is missing or is not a positive integer, logged like the receiver's other refusals and with no development notice. The receiver **MUST** refuse, as a whole, a payload whose `protocol_version` is a positive integer other than 1, with a development notice that names the version, at most once for each version. The receiver **MUST** read no other field of a payload the receiver refuses for the payload's version. The receiver **MUST** ignore top-level fields the receiver does not know, and **MUST NOT** copy such fields into a record.

**Verification**: A unit test asserts that every payload the reporter hands over carries `protocol_version` 1. Unit tests call `receiveReport` with `protocol_version` missing, 0, -1, 1.5, `null` and the string `'1'`, and assert that each payload is refused with one logger line, no development notice, and nothing at the test connector or in the collector queue. A unit test sends two payloads with `protocol_version` 2 and asserts that both are refused and that the development build shows one notice naming 2, and the production build none. A unit test sends `protocol_version` 2 with a namespace of 65 characters and asserts that only the version notice is shown and no namespace is claimed. A unit test sends `protocol_version` 1 with an unknown top-level field and asserts that the records are accepted and carry nothing of the field.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over`

**Touches**:
- Entities: `ReportPayload`

### Names A Microfrontend May Report

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-names`

The receiver **MUST** accept a `frontx` name only on a package-defined entry and only from the fixed list, whose names come from the interaction-error-events feature, the dialog, action and error names, and from the flow-events feature, the eight flow names. The receiver **MUST** drop, each on its own, a package-defined entry with any other name and an entry of unknown kind. The receiver **MUST** also drop, each on its own, a declared entry whose name is in `frontx`, is `page_view` or `session_start`, starts with `autocapture_`, is outside the payload's namespace or is longer than 128 characters.

**Verification**: Unit tests send one payload mixing a valid declared entry with each dropped kind of entry, and assert that only the valid one reaches the test connector. A unit test sends a package-defined entry named in `frontx` outside the fixed list and asserts that the entry is dropped and the payload's other entries are not. A unit test asserts that a declared name of 128 characters is accepted, and that one of 129 characters is dropped while the rest of the payload goes on.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`

**Touches**:
- Entities: `ReportPayload`

### The Declared Data Cap

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-data-cap`

The receiver **MUST** make the JSON-like copy of every accepted entry's data, whatever its kind, by the copy rules of step `inst-deep-copy` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`, without calling `toJSON`, and use that copy as the record's data. The copy stops after 2048 visited values. The receiver **MUST** drop the entry when the copy fails, when the data has more values than that budget, or when the copy, serialized as JSON, is larger than 2048 bytes in UTF-8. An entry over the value budget is dropped as over the data cap, with the same notice. Absent data measures 0 bytes. The development build **MUST** show at most one notice for each event name dropped for the data's size, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices`.

**Verification**: Unit tests send entries with data of exactly 2048 bytes and of 2049 bytes, including multi-byte characters, and assert that the first is accepted and the second dropped. Under the development value the unit tests assert one notice for two oversized entries of the same name, and none under the production value. A unit test asserts that an entry without `data` is accepted. A unit test asserts that an entry whose data holds a nested Map larger than 2048 bytes once copied is dropped. A unit test asserts that an entry whose data is cyclic, or holds a function, is dropped while the rest of the entry's payload goes on, and that a `toJSON` method on the data is never called. Unit tests assert that an entry whose data is a shared-node structure of depth 30, and one whose data holds a sparse array of 5 million holes, are each dropped with the oversize notice. A unit test with a package-defined name added to the fixed list asserts that the entry's data is copied and capped like a declared entry's.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`

**Touches**:
- Entities: `ReportPayload`

### Namespace Ownership

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-namespace-owner`

The receiver **MUST** refuse a payload whose namespace equals the shell's namespace option. The receiver **MUST** keep one entry identity per namespace for the client's life. A payload from a different entry identity for a taken namespace **MUST** be refused, with a development notice. A payload from the same entry identity, as after a remount, **MUST** be accepted. In the development build, a payload claiming the shell's namespace **MUST** show at most one notice for each pair of namespace and entry identity, within the 100-key limit of `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices`. A client **MUST** hold at most 64 claimed namespaces: a payload that would claim a new namespace beyond that **MUST** be refused, with a development notice.

**Verification**: Unit tests create a client with namespace `shell` and assert that a payload with namespace `shell` is refused, and that the development build shows one notice for that payload. The tests send payloads for namespace `billing` from entry A, then entry B, then entry A again, and assert that A's payloads are accepted, B's is refused, and the development build shows one notice for B. A unit test claims 64 namespaces and asserts that a payload for a 65th is refused with one development notice, while a payload for a claimed namespace is still accepted.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim`

**Touches**:
- Entities: `ReportPayload`

### Declared Attribution

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-attribution`

Every record the receiver accepts **MUST** carry `context_mfe_namespace` with the payload's namespace and `context_mfe_produced_time` with the entry's production time. Every record the receiver accepts **MUST** also carry `context_mfe_attribution` set to `'declared'`. The shell **MUST** assign the record's identifier and trigger time on receipt, and neither the payload nor the reported time can replace either. These fields are additions to the external record schema and change no existing field.

**Verification**: A unit test sends an entry with a production time in the past and asserts that the connector's record carries the three fields, an identifier of the shell's own form, and a trigger time from receipt that differs from the reported time. A unit test asserts that a payload carrying `id` or `time_triggered` in an entry changes neither.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`

**Touches**:
- Entities: `Record`

### The Microfrontend Mark

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-mark`

Every record that arrives through the receiver **MUST** reach the consent gate with the microfrontend mark, whatever the payload carries. The mark **MUST NOT** be a record field, and plugins, the collector queue, the dev inspector and connectors **MUST NOT** see the mark. A public client method **MUST NOT** offer a way to set or clear the mark.

**Verification**: A unit test on the gate module passes copies with and without the mark to the gate's rules and asserts, through the internal accessor, that only marked copies count against the microfrontend limit. A client-level unit test sends 501 entries through `receiveReport` while consent is unknown, grants consent, and asserts that the test connector receives the newest 500. A unit test with a plugin's event hook, a test connector and the collector on asserts that none of the three finds a mark among the record's keys. A type test asserts that no public client method takes a mark.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

**Touches**:
- Entities: `Record`

### One Entry Never Stops The Rest

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-entry-isolation`

One entry that fails the entry's checks, enrichment or recording **MUST NOT** stop the rest of the payload. `receiveReport` **MUST NOT** throw and **MUST** return nothing awaitable. A plugin hook that throws **MUST** be contained as on every surface this design adds.

**Verification**: A unit test sends three entries, the second of which fails the entry check, with a plugin whose hook throws on the third, and asserts that the first and third reach the test connector, that `receiveReport` does not throw, and that `receiveReport` returns `undefined`.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`

**Touches**:
- Entities: `Record`, `Plugin`

### A Report While The Page Is Hidden

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-hidden-page`

After recording at least one entry of a payload, one whose record neither the record path nor the consent gate dropped, while the page is hidden, the receiver **MUST** ask dispatch for another flush and the events manager for an immediate collector drain. The receiver **MUST NOT** ask for either while the page is visible.

**Verification**: Unit tests set the page hidden, send a payload, and assert that every connector with a flush handler gets one more flush, and that in a client without connectors the collector posts the record without waiting for the debounce. With the page visible, the tests assert neither happens. Unit tests on a hidden page send a payload inside a connector handler, and one while consent is denied, and assert no connector is flushed.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Touches**:
- Entities: `Connector`, `Record`

### Reports After Destroy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-after-destroy`

After the client is destroyed, the receiver **MUST** drop every payload silently, with no record, no notice and no logger output. Before the client starts, each accepted record **MUST** go through the record hand-off as the shell's own records do before start, so the record is queued for the collector where the collector is on and reaches no connector. The namespace claim is still made.

**Verification**: A unit test destroys the client, sends a valid payload, and asserts that the test connector and the collector receive nothing and the console and logger stay silent. A unit test calls `receiveReport` before `start()` and asserts that the test connector receives nothing. A second one does the same in a client without connectors and asserts that the record is in the collector queue and that a later payload for the same namespace from another entry identity is refused.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`

**Touches**:
- Entities: `ReportPayload`

### A Record Made Before A Denial Ended

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-denied-period`

In a client with application connectors, the receiver **MUST** drop each entry whose production time is at or before the time the effective consent state last stopped being denied, so a record a microfrontend made while consent was denied, or before a denial, does not reach a connector after a later grant. The receiver **MUST** decide for each entry on its own, leaving the rest of the payload unaffected, for declared and package-defined entries alike, and **MUST** decide before the microfrontend allowance is used, so a dropped error entry uses no allowance. While consent has never stopped being denied, this rule **MUST** drop nothing. A drop **MUST** be reported through the shipped logger once per payload with the count, and with no part of an entry. A collector-only client **MUST NOT** apply this rule, since the rule concerns records that reach connectors through the consent gate. The entry's production time and the time consent stopped being denied are both read from the page's monotonic clock, as milliseconds since the epoch, so a change of the system clock moves neither. The rule has a limit: a payload built by hand can state a later production time.

**Verification**: Unit tests with the page clock driven through fake timers send payloads through `receiveReport` to a client with a test connector. The tests assert that an entry produced during a denial that a grant ended reaches no connector; that an entry produced while consent was unknown, before a denial and a grant, reaches none; that with consent granted from the start entries of any production time are delivered; that in one payload an entry produced before the grant is dropped while one produced after it is delivered; that an entry produced exactly at the kept time is dropped and one a millisecond later is delivered; and that after a denial set back to unknown, with holding on, an entry produced during the denial is neither held nor released by a later grant, while one produced after the change is held and released. A unit test denies and grants in another client and delivers the tab messages, and asserts the same drop. A unit test sets the system clock back an hour between an entry produced during a denial and the grant, and asserts that the entry still reaches no connector. A unit test sends error entries produced during the denial and then 12 produced after the grant, and asserts the 10 recorded error events are all from after the grant. A unit test asserts one log line for a payload with two such entries, naming the count and no data. A unit test in a collector-only client denies, grants, and asserts the collector posts an entry produced during the denial.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`
- `cpt-frontx-telemetry-algo-consent-gate-denied-end`

**Touches**:
- Entities: `ReportPayload`, `Record`, `TelemetryConsentState`

### The Microfrontend Limit

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-mfe-limit`

While consent is unknown, the consent gate **MUST** hold at most 500 marked records, first in, first out by arrival at the gate. A full microfrontend limit **MUST** drop the oldest marked record and **MUST NOT** drop a shell record, and a full shell limit **MUST NOT** drop a marked record. A grant **MUST** release both limits together in arrival order; a denial and a destroy **MUST** each empty both; with `holdWhileUnknown` off, neither limit keeps anything.

**Verification**: Unit tests on the gate module read both limit sizes through the internal accessor and assert each rule. A flood of 600 marked records leaves every held shell record in place and keeps the newest 500 marked. A flood of 1100 shell records leaves every held marked record in place. A copy without the mark counts against the shell limit. A grant releases interleaved shell and marked records in arrival order, whatever the records' reported times. A denial and a destroy each leave both limits empty. With holding off, both stay empty. A client-level unit test lets the shell's autocapture make a record from a click inside a microfrontend's element while consent is unknown. The test grants consent and asserts that the test connector receives that record, released in order with the shell's held records, and that the record counted against the shell limit while held.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`

**Touches**:
- Entities: `Record`, `TelemetryConsentState`

### The Microfrontend Limit Notice

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-limit-notice`

In the development build, a marked record dropped because the microfrontend limit is full **MUST** raise a notice at most once for each period in which consent is unknown. The production build **MUST** show none.

**Verification**: A unit test on the gate module fills the microfrontend limit and adds 10 more, and asserts one notice. The test sets consent granted, then unknown, overfills again, and asserts a second notice. Under the production value the test asserts none.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit`
- `cpt-frontx-telemetry-state-microfrontend-reporting-limit-notice`

**Touches**:
- Entities: `TelemetryConsentState`

### Development Notices

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices`

The dev inspector **MUST** show these notices, in the development build only:
- the receiver's notice for a refused namespace claim;
- the receiver's notice for a declared entry over the data size cap;
- the receiver's notice for a namespace longer than 64 characters, which refuses the payload;
- the receiver's notice for an entry identity longer than 256 characters, which refuses the payload;
- the receiver's notice for a declared event name longer than 128 characters, which drops the entry;
- the receiver's notice for a payload whose protocol version the receiver does not support, which refuses the payload;
- the gate's microfrontend limit notice.

The four length limits and their notices are those `cpt-frontx-telemetry-component-mfe-receiver` states. The production build **MUST** show none of these notices. The lists that keep each notice to once per key are created only in the development build. Each **MUST** keep at most 100 keys; past that, no further notice of that kind is shown. With consent unknown and holding on, the start notice of step `inst-sp-hint-notice` of `cpt-frontx-telemetry-algo-consent-gate-start-pass` **MUST** name both limits: up to 1000 of the shell's own records and up to 500 microfrontend records.

**Verification**: Unit tests under both build-kind values assert each notice in the development build and none in the production build. For a namespace over 64 characters, an entry identity over 256 characters, an event name over 128 characters and a payload with `protocol_version` 2, the tests assert one notice for each case in the development build and none in the production build. A unit test raises the oversize notice for 101 distinct event names and asserts that 100 notices are shown. A unit test on the gate module starts a gate with a record handler under unknown with holding on, and asserts that the start notice's text names both limits.

**Implements**:
- `cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-mfe-limit`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`

**Touches**:
- Entities: `Record`

### Forwarding Through The Runtime

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-runtime-forwarding`

The reporter and the receiver **MUST** work end to end through the real microfrontend runtime and type system, with the test standing in for the template wiring. Such a run proves `cpt-frontx-telemetry-fr-mfe-reporting` across the real boundary, and `cpt-frontx-telemetry-fr-mfe-no-loss-on-removal` for a reporter that has an accepts-reports answer.

**Verification**: One integration test. The test registers the payload's schema inside an action schema with the type system, registers a shell domain whose handler calls `receiveReport`, and mounts a microfrontend whose reporter's send function runs that action through the microfrontend's bridge. Every payload carries `protocol_version` 1, and the registered schema accepts the payload. The test asserts three things. First, a declared event recorded in the microfrontend reaches a test connector in the shell with `context_mfe_namespace` set to the declared namespace. Second, with the accepts-reports source answering `true`, records pending when the microfrontend is unmounted reach the connector through the synchronous `flush()` inside unmount, before the runtime deactivates the bridge. Third, with the accepts-reports source answering `false`, the microfrontend makes zero send calls and the console stays silent.

The test lives in the repository's `scripts/` directory and runs in the repo-scripts test project, `vitest.scripts.config.mjs`. That project gains source aliases beside the project's existing aliases for routing and the runtime: for `@gears-frontx/telemetry/reporter` and `@gears-frontx/telemetry`, with the subpath matched first, and for the type-system plugin package. The test file selects happy-dom as the DOM environment itself. The repository root gains happy-dom as a development dependency, at the version the telemetry package uses, because jsdom lacks the `matchMedia` the device plugin calls. For `type-check:scripts`, the test file adds the DOM lib itself, for example with a triple-slash `lib` reference. The test runs under the production build-kind value, because the scripts project defines no build kind and the package then falls back to production. The test cannot live in the telemetry package: that package's lint rule forbids any ecosystem import from the package's source. The test does not live in the type-system plugin package either: a test-only edge to telemetry would be the hidden coupling between two core members that the edge allowlist exists to catch. The repository root is not an ecosystem package, and the root's scripts project already carries source aliases for workspace packages, so a test there can run against package source.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-report-events`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report`
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`

**Constraints**: `cpt-frontx-telemetry-constraint-standalone-boundary`, `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`, `Record`, `Connector`

### The Page-Close Hand-Over

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-microfrontend-reporting-page-close`

The page-close hand-over is best effort, and unit tests cannot show browser timing, so the package's browser end-to-end test **MUST** measure the hand-over. This feature brings that test. The browser test runs outside the unit test run, in a real browser, from a separate package script.

The test uses Playwright (`@playwright/test`) with Chromium, a development dependency of the telemetry package only. The test lives in the folder `packages/telemetry/e2e/`, which holds the test file and a small page. The package script is `test:e2e`. The test is not part of the unit test run, and CI does not run the test by default.

**Verification**: The page builds a shell client with a test connector whose flush handler sends with `keepalive` to a local server. The page also builds a reporter whose send function calls the client's `receiveReport` directly; this direct call stands in for the template wiring. The test records events through the reporter, makes the page hidden, then closes the page. The test fails only if none of the records the reporter handed over when the page became hidden reach the server. The test reports, without asserting, how many records handed over on pagehide arrived, and whether those records arrived after the shell's own page-hide flush.

**Implements**:
- `cpt-frontx-telemetry-flow-microfrontend-reporting-leave-page`
- `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`

**Touches**:
- Entities: `Connector`, `Record`

## 6. Acceptance Criteria

- [x] `@gears-frontx/telemetry/reporter` is built to both module formats with declarations, imports neither the client, the events manager, the consent gate, a connector nor the receiver, and passes a size check whose limit is the entry's measured size rounded up to a multiple of 100 bytes. A measured size above the 2 kB target is recorded in the DESIGN before the limit is set.
- [x] A microfrontend's catalog whose names do not start with the microfrontend's namespace fails to compile, and each entry carries the entry's production time.
- [x] The reporter hands over one payload of at most 100 entries after one second, at 100 entries, on `flush()`, when the page becomes hidden, and on pagehide.
- [x] With no answer, the reporter holds at most 100 entries and drops the oldest; on `true` the reporter sends the held entries; on `false` the reporter drops the held entries, sends nothing and prints nothing.
- [x] The reporter has no identify, reset or consent operation, installs no error listener, never prints and never throws; `dispose()` removes the reporter's listeners and timer.
- [x] The main entry exports the payload's JSON Schema as plain data, which requires the protocol version as a positive integer without fixing that version's value and allows additional properties at payload and entry level.
- [x] The receiver refuses a malformed payload, a payload over 100 entries, a payload in the shell's namespace, and a second entry identity for a taken namespace, and accepts a remount.
- [x] Every payload states protocol version 1. The receiver refuses a payload with a missing or malformed protocol version, refuses one with another version with a development notice, and ignores unknown top-level fields.
- [x] The receiver drops, each on its own, every package-defined entry whose name is not in the fixed list, a declared entry with a reserved or shipped name or outside the payload's namespace, and declared data over 2048 bytes. The fixed list's names come from the interaction-error-events feature, the dialog, action and error names, and from the flow-events feature, the eight flow names.
- [x] An accepted record carries the declared namespace, the reported time and `'declared'` attribution, with a shell-assigned identifier and trigger time.
- [x] Every accepted record reaches the consent gate with the microfrontend mark, which no plugin, collector, inspector or connector sees.
- [x] One failing entry does not stop the rest of the payload, and `receiveReport` never throws.
- [x] A payload handled while the page is hidden is followed by another connector flush and an immediate collector drain.
- [x] After destroy, every payload is dropped silently.
- [x] In a client with application connectors, an entry produced at or before the time consent last stopped being denied is dropped on its own, before the entry uses any microfrontend allowance, and the drop is logged once per payload with the count.
- [x] While consent is unknown, the gate holds at most 500 marked records, and never displaces a shell record for a marked record or a marked record for a shell record. The gate releases both limits together in arrival order on a grant, and empties both on a denial and on destroy.
- [x] A development build shows the microfrontend limit notice at most once for each period in which consent is unknown, and the receiver's notices; a production build shows none.
- [x] An integration test through the real runtime and type system shows a declared event reaching a shell connector, pending records delivered by the flush inside unmount, and a silent reporter when the shell does not accept reports.
- [x] A browser end-to-end test measures the page-close hand-over.
