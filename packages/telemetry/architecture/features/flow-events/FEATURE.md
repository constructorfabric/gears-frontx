---
description: Feature specification of the telemetry flow events: the flow tracker created from a flow declaration on the client and on the microfrontend reporter, its eight package-defined events with attempt identity, sequence number and monotonic timing, its guards against calls out of order, the end of an attempt when the generation changes, and the receiver's eight flow names with their field allowlists.
---

# Feature: Flow Events

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-flow-events`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Application Tracks A Flow In The Shell](#application-tracks-a-flow-in-the-shell)
  - [The User Leaves Without Finishing](#the-user-leaves-without-finishing)
  - [Microfrontend Tracks A Flow](#microfrontend-tracks-a-flow)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Declaration Check](#declaration-check)
  - [Shell Tracker](#shell-tracker)
  - [Reporter Tracker](#reporter-tracker)
  - [Tracker Call](#tracker-call)
  - [Event Data](#event-data)
  - [Receiver Entry Rebuild](#receiver-entry-rebuild)
- [4. States (CDSL)](#4-states-cdsl)
  - [Tracker State Machine](#tracker-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [The Client's Tracker Factory](#the-clients-tracker-factory)
  - [Declarations Are Checked](#declarations-are-checked)
  - [The Eight Events And Their Fields](#the-eight-events-and-their-fields)
  - [Attempts And Sequence Numbers](#attempts-and-sequence-numbers)
  - [Time Spent](#time-spent)
  - [Validation Failures Carry No Value](#validation-failures-carry-no-value)
  - [Calls Out Of Order](#calls-out-of-order)
  - [A Reset Or A Denial Ends The Open Attempt In The Shell](#a-reset-or-a-denial-ends-the-open-attempt-in-the-shell)
  - [No Abandonment Event](#no-abandonment-event)
  - [Flow Records Pass The Record Path And The Consent Gate](#flow-records-pass-the-record-path-and-the-consent-gate)
  - [The Reporter's Tracker](#the-reporters-tracker)
  - [The Reporter's Size](#the-reporters-size)
  - [The Receiver's Flow Names](#the-receivers-flow-names)
  - [The Flow Field Allowlist](#the-flow-field-allowlist)
  - [Microfrontend Flow Records And Attribution](#microfrontend-flow-records-and-attribution)
  - [Through The Real Runtime](#through-the-real-runtime)
  - [The Package's Tests And Artifact Checks Pass](#the-packages-tests-and-artifact-checks-pass)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-flow-events` above carries this feature's identity instead.

### 1.1 Overview

Covers the flow tracker. The application declares a flow once: a stable flow identity and an ordered list of step identities. A form is a flow with one step. The application creates a tracker from the declaration and tells the tracker what happened: the flow started, a step was shown, a field failed validation, the step failed, the step completed, the user went back, the flow completed or the user cancelled. The tracker only observes. The tracker adds the attempt identity, the step's position, the step count, a sequence number and the time spent, and records one of eight events. In the shell the tracker's sink is the client. In a microfrontend the tracker's sink is the reporter, and the shell's receiver accepts the events as package-defined entries and rebuilds each one from the fields the event's kind has. The events carry the same names in both places.

A few terms used throughout:
- A valid name is the rule of the interaction-error-events feature, checked by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`: a string of 1 to 64 characters, whose first character is a lower-case ASCII letter, `a` to `z`, and each other character a lower-case ASCII letter, a digit `0` to `9`, `_`, `.` or `-`. A flow identity, a step identity, a field identity and a failure kind are each a valid name.
- A flow declaration is an object with `flowId`, the flow identity, and `steps`, the ordered list of step identities. A valid declaration has a valid flow identity and 1 to 50 step identities, each a valid name, with no identity twice. 50 is the step maximum.
- The step position is the step's place in the declaration, counted from 1. The step count is the number of steps in the declaration.
- The generation is the number the shell's consent gate keeps, as the consent-gate feature defines it. No two clients of one page load share a generation, so an attempt a microfrontend opened under one client ends when the shell replaces that client. A reset the client applies, its own or one its consent check or its consent write found, and a denial that changes the client's effective state to denied, whoever found the denial, each start a new generation. The gate and its generation exist in every client, so in a client without application connectors `resetIdentity()` starts a generation too and ends an open flow attempt. A denial there starts no generation and ends no attempt, because consent does not govern the collector. In the shell a tracker reads the generation from its sink, the client. In a microfrontend a tracker reads the generation from the shell's report context, through its sink, the reporter, as `cpt-frontx-telemetry-featstatus-microfrontend-reporting` defines.
- An attempt is one run through a declared flow, as the DESIGN's Attempt entity defines. The attempt holds the attempt identity, the current step, the sequence number of the last call that took a number, the generation the tracker's sink gave at `start()`, and the monotonic start times of the current step and of the attempt. The attempt lives only in memory, inside its tracker. An attempt is open from the `start()` that opens the attempt until `complete()`, `cancel()`, the next `start()` or the next change of the generation the tracker's sink gives.
- The current step is the step the step events of the open attempt are about. `start()` sets the current step to the first declared step. An accepted `stepViewed(stepId)` sets the current step to the step the call names. No other call changes the current step.
- The attempt identity is a string from `crypto.randomUUID()`, the generator the package uses for record, session and device identifiers: 36 characters, lower-case hexadecimal digits in groups of 8, 4, 4, 4 and 12 separated by `-`.
- The sequence number is the tracker's own count for the open attempt. Flow started is 1, and each later call that passes the state and step guards takes the next number, also when the client then refuses the call for the call's values. A call refused for the tracker's state or for an undeclared step takes no number.
- The monotonic clock is the page's `performance.now()`, in milliseconds. A change of the wall clock does not move the monotonic clock.
- A tracker call is one of the eight operations on a tracker. A refused call records nothing. A call refused for the tracker's state or for an undeclared step leaves the tracker unchanged; a call the client refuses for the call's values has taken a sequence number.
- An inert tracker is one whose declaration was refused, or whose creation failed. Such a tracker is inert from creation, and every call on an inert tracker records nothing and logs nothing.
- A test connector is the connector stand-in from the package's test helpers, which keeps every record the connector's record handler receives.

The public names are:
- The client offers `createFlowTracker(declaration)`, where `declaration` is `{ flowId, steps }`. The method returns a tracker and never throws. The declaration type is exported as `TelemetryFlowDeclaration`, and the tracker type as `TelemetryFlowTracker`.
- The reporter from `@gears-frontx/telemetry/reporter` offers `createFlowTracker(declaration)` with the same parameter and the same tracker type. That entry also exports both types, so a microfrontend that imports only the reporter entry can name both types.
- A tracker offers `start()`, `stepViewed(stepId)`, `validationFailed(fieldId, failureKind)`, `stepFailed()`, `stepCompleted()`, `stepWentBack()`, `complete()` and `cancel()`. The parameters are strings. Each call returns `undefined` and never throws.
- `validationFailed` has no parameter for the entered value or the message shown, so neither can reach a record.

The event names and their data fields are this feature's rule. Every flow record carries these six data fields:
- `flow_id`, the flow identity;
- `step_id`, the current step's identity;
- `step_position`, the current step's position, an integer from 1 to `step_count`;
- `step_count`, the number of declared steps, an integer from 1 to 50;
- `attempt_id`, the attempt identity;
- `sequence_number`, a positive integer.

The package-defined names follow the package's naming convention: the object and the past-tense action in one segment after `frontx`. The eight names, and the fields each adds to the six:
- `frontx.flow_started`, from `start()`, adds nothing. The event's step fields name the first declared step, position 1.
- `frontx.flow_step_viewed`, from `stepViewed(stepId)`, adds nothing. The event's step fields name the step just viewed.
- `frontx.flow_step_validation_failed`, from `validationFailed(fieldId, failureKind)`, adds `field_id` and `failure_kind`.
- `frontx.flow_step_failed`, from `stepFailed()`, adds nothing.
- `frontx.flow_step_completed`, from `stepCompleted()`, adds `duration_ms`: the milliseconds on the monotonic clock since the current step started, rounded to the nearest whole number with `Math.round`.
- `frontx.flow_step_went_back`, from `stepWentBack()`, adds nothing. The event's step fields name the step the user left.
- `frontx.flow_completed`, from `complete()`, adds `duration_ms`: the milliseconds on the monotonic clock since the attempt started, rounded to the nearest whole number with `Math.round`.
- `frontx.flow_discarded`, from `cancel()`, adds nothing.

No record carries any other data field. Every step field on every event names the current step after the call's own change, so a backend can read all eight events the same way.

How the parts connect:
- One shared tracker module holds the tracker's state, its guards and the building of each event's data. Both entries use the module. The module takes a sink, the function a record is written to, an optional check-and-log part that only the client supplies, and an optional read of the generation, which the client supplies in the shell. The module imports nothing from the client, so the reporter entry bundles the module without the client. The shell and the reporter do not each carry their own copy of the tracker logic; this is a review obligation, and the testable part of it is that both entries produce their trackers through the one factory that module exports.
- In the shell, `createFlowTracker` runs `cpt-frontx-telemetry-algo-flow-events-declaration-check` and builds a tracker over the shared module, using `cpt-frontx-telemetry-algo-flow-events-shell-tracker`. The tracker's sink hands each record to the events manager as a call from a surface this design adds, and the client gives the tracker the read of the consent gate's generation. Enrichment is contained, and the collector, the consent gate and dispatch handle the record as any record, as the event-collection, declared-events, connector-delivery and consent-gate features define.
- In a microfrontend, the reporter's `createFlowTracker` builds a tracker over the same module, using `cpt-frontx-telemetry-algo-flow-events-reporter-tracker`. The tracker's sink buffers an entry of kind `'package'` through the reporter-record algorithm of the microfrontend-reporting feature, and the reporter gives the tracker the read of the generation from the shell's report context. The tracker checks no name and prints nothing.
- Each tracker call runs `cpt-frontx-telemetry-algo-flow-events-tracker-call` in the shared module, which builds the data using `cpt-frontx-telemetry-algo-flow-events-event-data`.
- In the shell's receiver, the fixed list of package-defined names holds the eight flow names beside the dialog, action and error names. For an entry with a flow name, `cpt-frontx-telemetry-algo-flow-events-receiver-entry` runs inside the entry check, after `inst-ec-drop-unknown-package` and before `inst-ec-measure` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`. The receiver entry algorithm checks each value again and rebuilds the data from the kind's field allowlist. The receipt's step `inst-rc-drop-denied-period` then applies as to any entry, and the accepted entry is recorded through `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record` with declared attribution. Flow entries use no allowance.

A flow tracker in the shell and the receiver's record path are declared calls, so the consent gate measures the data of each flow record against its 2 KB data cap, as the consent-gate feature defines. A flow record carries short fields only, so only a plugin that adds to a record's data can bring one over the cap.

Why flow started names the first step. Every record then carries all six fields with valid values, so a backend needs no special case for the first record or for the two closing ones. The alternative, leaving the step fields off flow started until a step is viewed, would give three event shapes for one flow.

Why `stepWentBack()` does not move the current step. The tracker does not navigate: the application decides which step the application shows after going back, and tells the tracker with `stepViewed(stepId)`. Until then step events stay on the step the user left, which is the step `step_went_back` names.

Why the client checks values and the reporter checks fewer. The receiver must check every entry, because a payload can be built by hand. A name check in the reporter would add size to every microfrontend bundle and could not tell anyone: the reporter prints nothing. So the reporter's tracker passes names as given, and the receiver refuses what is not valid and logs the refusal. The guards that keep the data's meaning, which call may record in which state and which step a position belongs to, hold on both sides, because the receiver cannot rebuild the guards: the receiver sees single entries, not attempts. A call the client refuses for the call's values still takes a sequence number, as the reporter's call does, so for a declaration the client accepts the two sides number the same calls the same way.

Why a reset or a denial ends the open attempt in the shell. A reset, the one an `identify` of a different user implies included, means the next records belong to another user, and the client replaces the session and device identity so the two users share neither. A denial means records made before the denial must not reach a connector after a later grant. The attempt identity is a third identifier the package assigns, and an attempt is one user's run through a flow. So a tracker takes the generation from its sink at `start()` and reads the generation again on every later call, before the call takes a number. When the two generations differ, the attempt ends with no record, neither a flow discarded nor a flow completed, and every call but `start()` is refused until the next `start()`, as after `cancel()`, as [ADR/0004](../../ADR/0004-record-generations.md) decides. In the shell the sink is the client, which gives the consent gate's generation. The generation a microfrontend's tracker reads through the reporter is owned by `cpt-frontx-telemetry-featstatus-microfrontend-reporting`.

Why `duration_ms` has no upper bound. The shell's tracker records whatever time passed, and a tab left open overnight can give a step of many hours. A bound in the receiver alone would drop a microfrontend's record that the shell would have kept for the same calls. The receiver checks that the value is a non-negative safe integer.

What can throw. Nothing reaches the caller. A refused call in the shell is logged through the shipped logger, which prints only when verbose logging is on. A failure inside the package while a call records is caught: the client logs the failure the same way, and the reporter discards the failure.

Limits, each with its consequence. The limits are stated here and not removed by this feature:
- No abandonment event. The tracker installs no listener, so a user who closes the tab, hides the page or navigates away leaves an attempt with no closing record. The analyst reads the attempt as incomplete in the backend, as `cpt-frontx-telemetry-seq-flow-attempt` describes.
- A page reload starts over. The attempt lives in memory, so a flow that spans a reload has the attempt before the reload, left open, and a separate attempt after the reload, when the application calls `start()` again.
- No journey across microfrontends. An attempt belongs to the tracker that opened the attempt. A flow that continues in another microfrontend, or moves between the shell and a microfrontend, is two attempts with two attempt identities.
- A start during an open attempt ends that attempt silently. The old attempt gets no closing record and reads as incomplete.
- A reset or an applied denial in the shell ends every open attempt of the shell's trackers silently, in the tab that makes the change and in each tab whose consent check or consent write finds the change. Each ended attempt reads as incomplete, and the application calls `start()` again. Records the attempt made before the change and that still wait in the consent gate's pending list are dropped, as the consent-gate feature defines.
- A `start()` a connector handler calls while a reset's or a denial's change is dispatched takes the generation that change started. Its flow started record is dropped by the record path's handler rule, as any record made inside a handler, so the attempt goes on without one.
- A `start()` a connector handler calls after a `resetIdentity()` call in the same handler takes the generation before that reset, because the reset waits in the consent gate's queue until the running gate operation ends. When the reset runs, the reset ends that attempt: every later call but `start()` is refused, and the attempt records nothing.
- What a reset or a denial does to an attempt in a microfrontend is owned by `cpt-frontx-telemetry-featstatus-microfrontend-reporting`.
- Gaps in the sequence. A call the client refuses for its values takes a number and records nothing. A record the record path, the consent gate, the reporter or the receiver drops after the sink keeps its number, so the records that reach a backend can skip numbers. The backend can still order what arrives.
- Records before the client starts. A record made before `start()` of the client follows the record path's behaviour before start. In a client with application connectors the collector is off and dispatch is not open yet, so the record is built and enriched, is not queued and is kept from connectors; the development build's inspector shows it, and nothing delivers it later. In a collector-only client the record is queued for the collector, as any record before start is. A flow started before the client starts can therefore reach connectors without its flow started record.
- A shell that does not list these names. A reporter that offers the flow tracker can send to a shell whose receiver's fixed list does not hold the flow names. That shell drops each flow entry on its own and logs it, so those events are lost. The other entries in the payload are unaffected.
- A declaration the client would refuse still records in a microfrontend. With invalid or duplicate step identities, or more than 50 steps, the reporter's tracker records as declared. The entries take a place in the reporter's buffer and in the payload, and the receiver drops each one whose values fail its checks. The microfrontend is not told; the shell logs each drop when verbose logging is on.
- A duplicate step identity in a microfrontend's declaration is not detected. The reporter's tracker resolves a step identity to its first position, and the receiver sees one entry at a time, so those entries pass with that position.
- The tracker checks only whether an attempt is open and whether a step is declared, and records every other sequence as called. `stepCompleted()` twice records twice, and the second duration counts from the same step start. `stepWentBack()` at position 1 is recorded. `validationFailed` after `stepCompleted()` is recorded. `complete()` is recorded although the last step was never completed. A repeated `stepViewed` of the current step is recorded and restarts the step clock. Two trackers of one flow identity give two attempts, each numbered on its own.
- The receiver keeps no state about attempts. It does not check that sequence numbers rise, that an attempt started, that a step identity belongs to the declared flow, or that the step at a position is the one named. The receiver checks each entry's values on their own.
- No limit on how often flow entries arrive. Flow entries use no allowance. A microfrontend that calls the tracker in a loop is bounded only by the reporter's buffer and the payload limits, as for its declared events.

Out of scope, each owned elsewhere:
- A form-library binding, and any wizard or stepper component. Both live in the templates repository and call the tracker.
- List and tab events. The p3 requirement `cpt-frontx-telemetry-fr-list-tab-events` brings these events once the package offers them.
- Performance measurements, such as how long a step takes to render. The tracker measures time spent between calls the application makes, and nothing else.
- Funnels and abandonment analysis. A backend builds both from the records; `cpt-frontx-telemetry-fr-no-abandonment-event` leaves this work to the backend.
- The catalog version. The catalog version applies to declared events only, and these events are package-defined.
- The naming check, that a declared event name is an object followed by a past-tense action. The naming check is a lint rule in the templates repository.

Not applicable to this feature:
- Authentication, authorization and audit: the calls take developer-assigned names and nothing else. No credential passes through the calls, and nothing is audited.
- User interface and accessibility: the feature has no user interface. The application presents the steps.
- Persistence: the attempt lives in memory and ends with the attempt's tracker. Nothing is stored in browser storage.
- Rollout and rollback: `createFlowTracker` is additive and unstable. A client that never creates a tracker makes no flow record, and the client's other records are as the other features define those records.
- Performance: each call does a few comparisons, at most one array search over the declared step identities, which in the shell are at most 50, at most one clock read and one record. A refused call reads no clock. The tracker runs no timer and holds one attempt.

### 1.2 Purpose

Realizes the flow requirements, in the shell and in microfrontends. A form and a wizard yield the same eight events under the same names, so an analyst builds one funnel for the application, without per-flow setup. The attempt identity and the sequence number let the records of one attempt be told apart and put in order, whatever the records' times and whatever order the records arrive in. A validation failure is recorded by field and kind, without the entered value or the message, which often repeats what the user typed.

This feature adds `createFlowTracker` to the client and to the reporter, and one tracker module that both use. This feature adds eight names to the receiver's fixed list, and the rebuild of the entries with those names after step `inst-ec-drop-unknown-package` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`. This feature's entries are recorded at step `inst-rc-record-entry` of `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`, after that algorithm's step `inst-rc-drop-denied-period`, through the marked record path, which sets `context_mfe_attribution` at step `inst-mr-build-call` of `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`, as the DESIGN says of each accepted record.

**Requirements**: `cpt-frontx-telemetry-fr-flow-declaration`, `cpt-frontx-telemetry-fr-flow-events`, `cpt-frontx-telemetry-fr-no-abandonment-event`, `cpt-frontx-telemetry-fr-uniform-flow-events`, `cpt-frontx-telemetry-fr-event-namespace`, `cpt-frontx-telemetry-fr-mfe-reporting`, `cpt-frontx-telemetry-fr-mfe-report-scope`, `cpt-frontx-telemetry-fr-mfe-declared-attribution`, `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-nfr-non-blocking-emission`, `cpt-frontx-telemetry-nfr-unused-cost`

**Principles**: `cpt-frontx-telemetry-principle-recording-never-fails-caller`, `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-additive-cross-version`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`, `cpt-frontx-telemetry-constraint-silent-without-telemetry`, `cpt-frontx-telemetry-constraint-standalone-boundary`, `cpt-frontx-telemetry-constraint-browser-runtime`

**Components**: `cpt-frontx-telemetry-component-flow-tracker`, `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-events-manager`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-mfe-reporter`, `cpt-frontx-telemetry-component-mfe-receiver`

**Interfaces**: `cpt-frontx-telemetry-interface-declared-capture-surface`, `cpt-frontx-telemetry-interface-reporter-entry`, `cpt-frontx-telemetry-interface-mfe-report-payload`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-application-developer` | Declares each flow once, creates a tracker from the declaration, and calls the tracker as the flow's user interface changes |
| `cpt-frontx-telemetry-actor-end-user` | Goes through the flow: views steps, submits, meets validation and server failures, goes back, finishes, cancels or leaves |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client, whose trackers record through that client, and the receiver that checks every microfrontend flow entry |
| `cpt-frontx-telemetry-actor-microfrontend` | Creates trackers through the microfrontend's reporter, which buffers the trackers' records as package-defined entries |
| `cpt-frontx-telemetry-actor-product-analyst` | Builds funnels from flow records, grouped by attempt identity and ordered by sequence number |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives these records only through the shell's connectors, under the shell's consent |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md), section 5.9
- **ADR**: [ADR/0004-record-generations.md](../../ADR/0004-record-generations.md)
- **Design**: [DESIGN.md](../../DESIGN.md), the flow tracker component, the Flow declaration and Attempt entities, the flow attempt sequence, the receiver's package-defined entries and field allowlist, the reporter entry and the report payload
- **Dependencies**: The interaction-error-events feature: that feature's name check is the rule for every identity and kind here, and that feature's reporter helper for package-defined entries is the reporter tracker's sink. The connector-delivery feature: that feature's record hand-off takes each shell record. The consent-gate feature: every record of this feature passes the gate's rules as any record does. The declared-events feature: that feature's contained enrichment applies to these records, a surface this design adds. The microfrontend-reporting feature: that feature's reporter-record and hand-over algorithms buffer and send the reporter's entries, that feature's entry check runs this feature's rebuild, and that feature's receipt and marked record path record the accepted entries. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-measure-flow`, `cpt-frontx-telemetry-usecase-instrument-application`

### Application Tracks A Flow In The Shell

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-flow-events-shell`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-flow-attempt`, `cpt-frontx-telemetry-seq-record-delivery`

**Success Scenarios**:
- A two-step checkout declared as `{ flowId: 'checkout', steps: ['address', 'payment'] }`. The application calls `start()`, then `stepViewed('address')`, `stepCompleted()`, `stepViewed('payment')`, `stepCompleted()` and `complete()`. Each connector receives six records with sequence numbers 1 to 6 and one attempt identity; the two step completed records and the flow completed record carry `duration_ms`.
- A form declared as one step: `{ flowId: 'profile_edit', steps: ['profile'] }`. The application calls `start()`, `stepViewed('profile')`, `validationFailed('email', 'format')` when a check fails, `stepFailed()` when the server refuses, and `stepCompleted()` and `complete()` when the save succeeds.
- The user goes back from payment: the application calls `stepWentBack()`, which records the step left, and then `stepViewed('address')` for the step the application shows.
- The user cancels explicitly: the application calls `cancel()`, and connectors receive `frontx.flow_discarded`.
- The user starts the flow again after finishing or cancelling: `start()` opens a second attempt with a different attempt identity, and that attempt's flow started has sequence number 1.
- Consent is unknown with holding on: the records wait in the consent hold and are released on a grant.

**Error Scenarios**:
- The declaration is not valid, for example `flowId` is `'Checkout'`, `steps` is empty, holds 51 identities or holds `'address'` twice: the client logs the refusal once at creation and returns an inert tracker. The inert tracker's calls record nothing.
- A call out of order, for example `stepCompleted()` before `start()`, or `stepViewed('shipping')` for an identity the declaration does not hold: the call is refused and logged, nothing is recorded, no sequence number is taken, and the tracker stays unchanged.
- `validationFailed` with a field identity or a failure kind that is not a valid name: the call is refused and logged, and takes a sequence number; the log names no part of the value, which could be entered text.
- The production build of a client in the state without a connector: the record path returns before building a record, as for any record. The tracker still counts the sequence number.
- The call is made synchronously inside a connector handler, or after the client is destroyed: the record path drops the record, as for any record.
- The user signs out during the flow and the application calls `resetIdentity()`, or consent is denied in this tab or in another: the open attempt ends with no record, neither flow discarded nor flow completed. Every later call but `start()` is refused and logged, and the next `start()` opens an attempt with another attempt identity, numbered from 1.

**Steps**:
1. [x] - `p1` - Developer declares the flow once, with a stable flow identity and the flow's ordered step identities; a form is declared with one step - `inst-fs-declare`
2. [x] - `p1` - Developer calls `createFlowTracker(declaration)` on the client, which runs `cpt-frontx-telemetry-algo-flow-events-shell-tracker` and returns a tracker - `inst-fs-create`
3. [x] - `p1` - Developer calls `start()` when the user opens the flow, and `stepViewed(stepId)` each time the application shows a step - `inst-fs-start`
4. [x] - `p1` - Developer calls `validationFailed(fieldId, failureKind)`, `stepFailed()`, `stepCompleted()` and `stepWentBack()` as the user meets each of these cases on the current step - `inst-fs-step-calls`
5. [x] - `p1` - Developer calls `complete()` when the user finishes, or `cancel()` when the user cancels explicitly - `inst-fs-close`
6. [x] - `p1` - System runs `cpt-frontx-telemetry-algo-flow-events-tracker-call` for each call - `inst-fs-run`
7. [x] - `p1` - The collector, the consent gate and dispatch handle each record as any record, as the connector-delivery and consent-gate features specify - `inst-fs-deliver`
8. [x] - `p1` - **RETURN** `undefined` to the caller; no call throws - `inst-fs-return`

### The User Leaves Without Finishing

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-flow-events-leave`

**Actor**: `cpt-frontx-telemetry-actor-end-user`

**Realizes**: `cpt-frontx-telemetry-seq-flow-attempt`

**Success Scenarios**:
- The user is on the payment step and closes the tab. No flow record is made. The backend sees an attempt with flow started and step records but no flow completed or flow discarded, and reads the attempt as incomplete.
- The user hides the page and returns later. Nothing is recorded on hide or on return. The attempt stays open, and the next call records with the next sequence number.
- The page reloads during a flow, and the application calls `start()` again. The attempt before the reload stays without a closing record; the attempt after the reload has a different attempt identity.

**Error Scenarios**:
- The application calls `cancel()` when the page hides, to report an abandonment. The tracker records flow discarded, because the tracker cannot tell why `cancel()` was called. The connection guide tells developers to call `cancel()` only on the user's explicit cancel.

**Steps**:
1. [x] - `p1` - The user leaves the flow by closing, hiding, reloading or navigating away from the page, without finishing and without cancelling - `inst-lv-leave`
2. [x] - `p1` - The tracker receives no call and listens to no page event, so the tracker records nothing - `inst-lv-nothing`
3. [x] - `p1` - **RETURN** nothing; the attempt stays open in memory until the next `start()` or until the page goes away - `inst-lv-return`

### Microfrontend Tracks A Flow

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-flow-events-microfrontend`

**Actor**: `cpt-frontx-telemetry-actor-microfrontend`

**Realizes**: `cpt-frontx-telemetry-seq-flow-attempt`, `cpt-frontx-telemetry-seq-mfe-report-forwarding`

**Success Scenarios**:
- A microfrontend calls `reporter.createFlowTracker({ flowId: 'invoice_create', steps: ['details', 'review'] })` and calls the tracker as the shell would. The reporter buffers each record as an entry of kind `'package'` and hands the entry over with the next batch. The shell's receiver accepts the entry, and connectors receive the same names and data fields as for the shell's own tracker, with the payload's namespace, the entry's reported time and declared attribution.

**Error Scenarios**:
- The microfrontend's declaration holds an identity that is not a valid name, or more than 50 steps: the reporter's tracker records as given, and the receiver drops each entry with a value that fails the receiver's checks, each on its own and logged. The rest of the payload goes on.
- A call out of order: the reporter's tracker refuses the call, records nothing and prints nothing.
- The entry's data carries fields beyond the allowlist of the entry's kind, for example a hand-built payload with a `value`: the receiver leaves those fields out and accepts the entry.
- The shell does not accept reports, the reporter is disposed, or no report context answers when a call records: the reporter drops the entries like any other entry, as the microfrontend-reporting feature specifies. The tracker still counts the sequence numbers.
- The shell applies a reset or a denial while an attempt is open: the generation the reporter reads from the shell's report context changes, so the attempt ends with no record and every call but `start()` is refused until the next `start()`, as `cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation` gives the generation. Records of the attempt made before the change and not yet handed over are dropped by the receiver.
- The entry was produced at a time whose records the consent gate drops: the receipt drops the entry, as any entry.

**Steps**:
1. [x] - `p1` - Developer calls `createFlowTracker(declaration)` on the microfrontend's reporter, which runs `cpt-frontx-telemetry-algo-flow-events-reporter-tracker` and returns a tracker - `inst-fm-create`
2. [x] - `p1` - Developer calls the tracker's operations as in `cpt-frontx-telemetry-flow-flow-events-shell` - `inst-fm-call`
3. [x] - `p1` - System runs `cpt-frontx-telemetry-algo-flow-events-tracker-call`, whose sink buffers an entry of kind `'package'` - `inst-fm-buffer`
4. [x] - `p1` - The reporter hands the reporter's buffer over as `cpt-frontx-telemetry-algo-microfrontend-reporting-hand-over` defines, and the shell's handler calls `receiveReport` - `inst-fm-hand-over`
5. [x] - `p1` - The receiver runs `cpt-frontx-telemetry-algo-microfrontend-reporting-receipt`; for an entry with a flow name, the receipt's entry check runs `cpt-frontx-telemetry-algo-flow-events-receiver-entry` - `inst-fm-receive`
6. [x] - `p1` - Each accepted entry that the receipt's step `inst-rc-drop-denied-period` does not drop is recorded through `cpt-frontx-telemetry-algo-microfrontend-reporting-marked-record`, and reaches the consent gate with the microfrontend mark - `inst-fm-record`
7. [x] - `p1` - **RETURN** `undefined` to the microfrontend's caller; no call throws - `inst-fm-return`

## 3. Processes / Business Logic (CDSL)

### Declaration Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-flow-events-declaration-check`

The client runs this algorithm once, when the client creates a tracker. The reporter does not; the receiver checks the values each entry carries.

**Input**: The value given as a flow declaration

**Output**: Valid, with a copy of the step identities, or not valid with the reason

**Steps**:
1. [x] - `p1` - **IF** the value is not an object, **RETURN** not valid: the declaration is not an object. A callable value counts as not an object, so the client refuses a callable value; the reporter makes no such check - `inst-dc-check-object`
2. [x] - `p1` - Read `flowId` and `steps` once each - `inst-dc-read`
3. [x] - `p1` - **IF** the flow identity is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, **RETURN** not valid: the flow identity is not a valid name - `inst-dc-check-flow-id`
4. [x] - `p1` - **IF** `steps` is not an array, **RETURN** not valid: the step list is empty, too long or not a list. Read the array's length once; **IF** that length is not an integer from 1 to 50, **RETURN** not valid for the same reason - `inst-dc-check-count`
5. [x] - `p1` - **FOR EACH** item of `steps` up to the length read at step `inst-dc-check-count`, in order, so a list whose length changes between reads gives as many steps as were checked - `inst-dc-each-step`
   1. [x] - `p1` - **IF** the item is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, **RETURN** not valid: a step identity is not a valid name - `inst-dc-check-step`
   2. [x] - `p1` - **IF** an earlier item is the same string, **RETURN** not valid: a step identity is given twice - `inst-dc-check-duplicate`
6. [x] - `p1` - **RETURN** valid, with a copy of the step identities, so a later change to the caller's array does not change positions - `inst-dc-return`

### Shell Tracker

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-flow-events-shell-tracker`

The client runs this algorithm for each `createFlowTracker` call. This algorithm may run before or after start, as any record call may.

**Input**: The value given as a flow declaration

**Output**: A tracker over the shared module, inert when the declaration is refused

**Steps**:
1. [x] - `p1` - **TRY** the steps below - `inst-ss-try`
   1. [x] - `p1` - Check the declaration, using `cpt-frontx-telemetry-algo-flow-events-declaration-check` - `inst-ss-check`
   2. [x] - `p1` - **IF** the declaration is not valid, log through the shipped logger that the declaration was refused and the reason, naming no part of any value, and **RETURN** an inert tracker: the one the shared module's factory returns when given no declaration - `inst-ss-refuse`
   3. [x] - `p1` - Build a tracker over the shared module with the flow identity and the copied step identities, with a sink that passes the name and the data to the events manager as a call from a surface this design adds, which runs `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`. Enrichment is contained, using `cpt-frontx-telemetry-algo-declared-events-contained-enrichment`, and the record passes the consent gate's rules as any record does - `inst-ss-build`
   4. [x] - `p1` - Give the tracker the client's check-and-log part: that part checks the values of `validationFailed` by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, and logs each refused call through the shipped logger, naming the call and the reason and no part of any value. Give the tracker also the client's read of the generation, `cpt-frontx-telemetry-algo-consent-gate-generation`, which the tracker calls at `start()` and on every later call - `inst-ss-inject`
2. [x] - `p1` - **CATCH** a failure inside the package: log it through the shipped logger and return an inert tracker, built as at step `inst-ss-refuse`; nothing reaches the caller - `inst-ss-catch`
3. [x] - `p1` - **RETURN** the tracker - `inst-ss-return`

### Reporter Tracker

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-flow-events-reporter-tracker`

The reporter runs this algorithm for each `createFlowTracker` call. The reporter checks no name and prints nothing; the receiver checks every entry. Steps `inst-rk-try`, `inst-rk-check-steps` and `inst-rk-catch` run in the shared module's factory, which the shell's tracker also runs; a declaration the shell's check accepted always passes these steps, and given no declaration these steps return the inert tracker of step `inst-ss-refuse` of `cpt-frontx-telemetry-algo-flow-events-shell-tracker`.

**Input**: The value given as a flow declaration, and the reporter's state

**Output**: A tracker over the shared module, inert when the step list cannot give a first step

**Steps**:
1. [x] - `p1` - **TRY** the steps below - `inst-rk-try`
   1. [x] - `p1` - **IF** the declaration's `steps` is not an array with at least one item, **RETURN** an inert tracker, with nothing printed - `inst-rk-check-steps`
   2. [x] - `p1` - Build a tracker over the shared module with the flow identity and a copy of the step identities, as given. The tracker's sink runs `cpt-frontx-telemetry-algo-microfrontend-reporting-reporter-record` with the name and the data, making an entry of kind `'package'` through the same helper as step `inst-rp-record` of `cpt-frontx-telemetry-algo-interaction-error-events-reporter-call`. The reporter-record algorithm's disposed check, silent drop, stamp with the drop of a record that cannot be stamped, buffer limit, timer and hand-over apply unchanged - `inst-rk-build`
   3. [x] - `p1` - Give the tracker no check-and-log part, so `validationFailed` passes the call's values as given and a refused call is not printed - `inst-rk-no-check`
   4. [x] - `p1` - Give the tracker the reporter's read of the generation, `cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation`, which the tracker calls at `start()` and on every later call, so an attempt ends with no record when the shell's generation changes - `inst-rk-generation`
2. [x] - `p1` - **CATCH** a failure: discard the failure and return an inert tracker - `inst-rk-catch`
3. [x] - `p1` - **RETURN** the tracker - `inst-rk-return`

### Tracker Call

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-flow-events-tracker-call`

The shared module runs this algorithm for each call on a tracker, in the shell and in a microfrontend. The guards in this algorithm hold on both sides. Only the check-and-log part, which the client supplies, differs. Extra arguments beyond a call's parameters are ignored. The monotonic clock is read only at steps `inst-tc-make-attempt` and `inst-tc-set-step` and for `duration_ms` in `cpt-frontx-telemetry-algo-flow-events-event-data`, after the guards, so a refused call reads no clock.

**Input**: One tracker call with its arguments, the tracker's declaration, its state from `cpt-frontx-telemetry-state-flow-events-tracker`, its open attempt if any, its check-and-log part if any, and in the shell the client's current generation

**Output**: One record written to the sink, or none; `undefined` to the caller

**Steps**:
1. [x] - `p1` - **TRY** the steps below - `inst-tc-try`
   1. [x] - `p1` - **IF** the tracker is inert, **RETURN** `undefined`, with nothing logged - `inst-tc-inert`
   2. [x] - `p1` - **IF** an attempt is open and the tracker has a read of the generation, read the generation, using `cpt-frontx-telemetry-algo-consent-gate-generation` in the shell, and **IF** the generation read differs from the generation the attempt took at `start()`, end the attempt with no record, neither flow discarded nor flow completed, so the steps below see no open attempt; **ELSE** the attempt stays open. With no open attempt, or with no read of the generation, go on to the next step; what a reporter's tracker reads is owned by `cpt-frontx-telemetry-featstatus-microfrontend-reporting`. This step runs before the call takes a number and reads no clock - `inst-tc-reset-ended`
   3. [x] - `p1` - **IF** the call is `start()` - `inst-tc-start`
      1. [x] - `p1` - Make the attempt identity with `crypto.randomUUID()` and read the monotonic clock, before any state changes, so a failure here leaves the tracker as it was - `inst-tc-make-attempt`
      2. [x] - `p1` - Open the attempt: set the attempt identity, take the generation where the tracker has a read of the generation, set the current step to the first declared step, set the attempt's and the step's start time to the clock reading, and set the last sequence number to 0. An attempt that was open ends here with no record - `inst-tc-open`
   4. [x] - `p1` - **ELSE IF** no attempt is open, because `start()` was never called, the last attempt completed or was discarded, or a change of the generation ended the last attempt at step `inst-tc-reset-ended`, refuse the call: log it through the check-and-log part, and **RETURN** `undefined` - `inst-tc-refuse-closed`
   5. [x] - `p1` - **ELSE IF** the call is `stepViewed(stepId)` - `inst-tc-step-viewed`
      1. [x] - `p1` - **IF** the declaration does not hold `stepId`, compared exactly, refuse the call: log the refusal through the check-and-log part, and **RETURN** `undefined`; the current step does not change - `inst-tc-refuse-unknown-step`
      2. [x] - `p1` - Read the monotonic clock as the step's start time, then set the current step to `stepId`, at that step's first position in the declaration - `inst-tc-set-step`
   6. [x] - `p1` - Raise the attempt's last sequence number by one. Every call that reaches this step takes a number on both sides, so for a declaration the client accepts the shell and the reporter number the same calls the same way - `inst-tc-number`
   7. [x] - `p1` - **IF** the call is `validationFailed(fieldId, failureKind)` and the tracker has a check-and-log part, and either value is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, refuse the call: log which parameter is not valid, naming no part of the value, and **RETURN** `undefined`. The call keeps the number the call took, which no record carries - `inst-tc-check-validation`
   8. [x] - `p1` - Build the name and the data, using `cpt-frontx-telemetry-algo-flow-events-event-data` - `inst-tc-build`
   9. [x] - `p1` - **IF** the call is `complete()` or `cancel()`, close the attempt, so every later call except `start()` is refused - `inst-tc-close`
   10. [x] - `p1` - Write the name and the data to the sink - `inst-tc-write`
2. [x] - `p1` - **CATCH** a failure inside the package: log the failure through the check-and-log part if the tracker has one, or discard the failure; nothing reaches the caller - `inst-tc-catch`
3. [x] - `p1` - **RETURN** `undefined` - `inst-tc-return`

The calls in each state, as the steps above give those calls. A refused call records nothing and, in the client, is logged once. A call refused for the tracker's state or for an undeclared step takes no sequence number; a `validationFailed` the client refuses for the call's values takes one.

In the shell, an attempt that a change of the generation ended counts as closed in this table.

| Call | No attempt yet | Attempt open | Attempt closed | Inert |
|------|----------------|--------------|----------------|-------|
| `start()` | Opens an attempt; flow started, number 1 | Ends the open attempt with no record, opens another; flow started, number 1 | Opens an attempt; flow started, number 1 | Nothing, not logged |
| `stepViewed(stepId)`, `stepId` declared | Refused | Sets the current step; step viewed | Refused | Nothing, not logged |
| `stepViewed(stepId)`, `stepId` not declared | Refused | Refused; the current step does not change | Refused | Nothing, not logged |
| `validationFailed(fieldId, failureKind)` | Refused | Step validation failed; in the client, refused after taking a number when either value is not a valid name | Refused | Nothing, not logged |
| `stepFailed()`, `stepCompleted()`, `stepWentBack()` | Refused | The event for the current step; the current step does not change | Refused | Nothing, not logged |
| `complete()`, `cancel()` | Refused | Flow completed or flow discarded; closes the attempt | Refused | Nothing, not logged |

### Event Data

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-flow-events-event-data`

**Input**: The call, the call's checked or given arguments, the declaration and the open attempt after `inst-tc-number` of `cpt-frontx-telemetry-algo-flow-events-tracker-call`

**Output**: The event name and the event's data

**Steps**:
1. [x] - `p1` - Take the name for the call: `start()` gives `frontx.flow_started`, `stepViewed` `frontx.flow_step_viewed`, `validationFailed` `frontx.flow_step_validation_failed`, `stepFailed` `frontx.flow_step_failed`, `stepCompleted` `frontx.flow_step_completed`, `stepWentBack` `frontx.flow_step_went_back`, `complete` `frontx.flow_completed` and `cancel` `frontx.flow_discarded` - `inst-ed-name`
2. [x] - `p1` - Build the six fields every flow record carries: `flow_id` from the declaration, `step_id` and `step_position` from the current step, `step_count` from the declaration, `attempt_id` and `sequence_number` from the attempt - `inst-ed-common`
3. [x] - `p1` - **IF** the call is `stepCompleted()`, add `duration_ms`: the monotonic clock minus the step's start time, rounded to the nearest whole millisecond with `Math.round` - `inst-ed-step-duration`
4. [x] - `p1` - **IF** the call is `complete()`, add `duration_ms`: the monotonic clock minus the attempt's start time, rounded to the nearest whole millisecond with `Math.round` - `inst-ed-flow-duration`
5. [x] - `p1` - **IF** the call is `validationFailed`, add `field_id` and `failure_kind` from the call's two arguments, and nothing else from the call - `inst-ed-validation`
6. [x] - `p1` - **RETURN** the name and the data; no other field is added - `inst-ed-return`

### Receiver Entry Rebuild

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-flow-events-receiver-entry`

The receiver's fixed list of package-defined names includes `frontx.flow_started`, `frontx.flow_step_viewed`, `frontx.flow_step_validation_failed`, `frontx.flow_step_failed`, `frontx.flow_step_completed`, `frontx.flow_step_went_back`, `frontx.flow_completed` and `frontx.flow_discarded`. An entry of kind `'declared'` with one of these names is still dropped at `inst-ec-drop-frontx` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`.

**Attach point**: an entry of kind `'package'` with one of the eight names passes step `inst-ec-drop-unknown-package` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`, and this algorithm runs right after that step. When this algorithm returns rebuilt data, the entry check goes on at `inst-ec-measure` and `inst-ec-drop-oversize` with that data. Rebuilt flow data holds at most eight short fields, far below the 2 KB data cap. When this algorithm drops the entry, the entry check returns the entry dropped. The receiver keeps no state between entries: each entry is checked on its own.

**Input**: An entry of kind `'package'` with one of the eight names, the entry's data as read once by the entry check, and the payload's namespace

**Output**: The entry's data rebuilt from the field allowlist of the entry's kind, or the entry dropped on its own

**Steps**:
1. [x] - `p1` - **IF** the entry has no data, drop the entry - `inst-fe-check-data`
2. [x] - `p1` - Read each field of the kind's allowlist once: the six common fields for every flow name, `duration_ms` also for `frontx.flow_step_completed` and `frontx.flow_completed`, and `field_id` and `failure_kind` also for `frontx.flow_step_validation_failed` - `inst-fe-read`
3. [x] - `p1` - **IF** `flow_id` or `step_id` is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, drop the entry - `inst-fe-check-ids`
4. [x] - `p1` - **IF** `step_count` is not an integer from 1 to 50, drop the entry - `inst-fe-check-count`
5. [x] - `p1` - **IF** `step_position` is not an integer from 1 to that `step_count`, drop the entry - `inst-fe-check-position`
6. [x] - `p1` - **IF** `attempt_id` is not a string of 36 characters made of lower-case hexadecimal digits in groups of 8, 4, 4, 4 and 12 separated by `-`, drop the entry - `inst-fe-check-attempt`
7. [x] - `p1` - **IF** `sequence_number` is not a safe integer of at least 1, drop the entry - `inst-fe-check-sequence`
8. [x] - `p1` - **IF** the name carries `duration_ms` and `duration_ms` is not a safe integer of at least 0, drop the entry - `inst-fe-check-duration`
9. [x] - `p1` - **IF** the name is `frontx.flow_step_validation_failed` and `field_id` or `failure_kind` is not valid by `cpt-frontx-telemetry-algo-interaction-error-events-name-check`, drop the entry - `inst-fe-check-validation`
10. [x] - `p1` - The rebuilt data holds the values read at step `inst-fe-read` only, taken into the rebuilt data as each value is read; every other field of the data is left out without dropping the entry, so nothing beyond the allowlist reaches a record - `inst-fe-allowlist`
11. [x] - `p1` - **IF** the entry was dropped, report the drop through the shipped logger, as the entry check reports the other drops. The log says which field is not valid and names no part of the field's value, which could be entered text - `inst-fe-log-drop`
12. [x] - `p1` - **RETURN** the rebuilt data to the entry check, or the entry dropped - `inst-fe-return`

## 4. States (CDSL)

### Tracker State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-flow-events-tracker`

One machine per tracker that creation does not make inert, in the shell and in a microfrontend. The attempt that the open state holds is described in section 1.1. The table under `cpt-frontx-telemetry-algo-flow-events-tracker-call` gives every call in every state. A tracker whose declaration the client's declaration check or the reporter's step-list check refuses, or whose creation fails, is inert from creation and has no transitions: every call on an inert tracker records nothing and logs nothing.

**States**: no attempt yet, attempt open, attempt closed

**Initial State**: no attempt yet

**Transitions**:
1. [x] - `p1` - **FROM** no attempt yet **TO** attempt open **WHEN** `start()` is called; flow started is recorded with sequence number 1 - `inst-fst-start`
2. [x] - `p1` - **FROM** attempt open **TO** attempt open **WHEN** an accepted step call is made; an accepted `stepViewed` sets the current step and that step's start time, and the call records with the next sequence number - `inst-fst-step`
3. [x] - `p1` - **FROM** attempt open **TO** attempt open **WHEN** `start()` is called; the open attempt ends with no record, and another opens with flow started, sequence number 1 - `inst-fst-restart`
4. [x] - `p1` - **FROM** attempt open **TO** attempt closed **WHEN** `complete()` or `cancel()` is called; flow completed or flow discarded is recorded - `inst-fst-close`
5. [x] - `p1` - **FROM** attempt open **TO** attempt closed **WHEN** the generation the tracker's sink gives differs from the generation the attempt took at `start()`. In the shell, the client starts a new generation when it applies a reset, its own or one its consent check or its consent write found, or a denial that changes the client's effective state to denied, whoever found the denial. In a microfrontend, the read is the shell's report context through the reporter, as `cpt-frontx-telemetry-algo-microfrontend-reporting-tracker-generation` gives the generation. Nothing is recorded, neither flow discarded nor flow completed, and the tracker sees the change at the tracker's next call, before that call takes a number - `inst-fst-reset`
6. [x] - `p1` - **FROM** attempt closed **TO** attempt open **WHEN** `start()` is called; flow started is recorded with sequence number 1 - `inst-fst-reopen`
7. [x] - `p1` - **FROM** no attempt yet **TO** no attempt yet **WHEN** any call other than `start()` is made; the call is refused - `inst-fst-refuse-unstarted`
8. [x] - `p1` - **FROM** attempt closed **TO** attempt closed **WHEN** any call other than `start()` is made; the call is refused - `inst-fst-refuse-closed`

## 5. Definitions of Done

Unit tests use the test connector and the package's existing test helpers, under both build-kind values where a notice or the production build matters. Tests that need time use fake timers, which also control the monotonic clock.

### The Client's Tracker Factory

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-client-factory`

The client **MUST** offer `createFlowTracker(declaration)`, returning a tracker with the eight calls of section 1.1. `createFlowTracker` **MUST NOT** throw. Each tracker call **MUST** return `undefined` and **MUST NOT** throw, also when the call is refused, a plugin hook throws or `crypto.randomUUID` throws. The main entry **MUST** export the types `TelemetryFlowDeclaration` and `TelemetryFlowTracker`.

**Verification**: A type test asserts that a correct declaration and each correct call compile and return `undefined`, that `stepViewed` without an argument fails to compile, and that `stepCompleted` with an argument fails to compile. Unit tests call each operation in each state and with a plugin whose event hook throws, and assert that no call throws and each returns `undefined`. A unit test opens an attempt, records a step, stubs `crypto.randomUUID` to throw on the second `start()`, calls `start()` and then `stepFailed()`, and asserts that `start()` recorded nothing and that `stepFailed()` carries the earlier `attempt_id` and the next sequence number of that attempt.

**Implements**:
- `cpt-frontx-telemetry-flow-flow-events-shell`
- `cpt-frontx-telemetry-algo-flow-events-shell-tracker`
- `cpt-frontx-telemetry-algo-flow-events-tracker-call`

**Touches**:
- Entities: `Flow declaration`, `Attempt`

### Declarations Are Checked

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-declaration`

The client **MUST** refuse a declaration that is not an object, whose flow identity is not a valid name, whose step list is not a list of 1 to 50 items, or which holds a step identity that is not a valid name or that is given twice. The client **MUST** log the refusal once at creation, naming no part of any value, and **MUST** return an inert tracker whose calls record nothing and log nothing. The client **MUST** copy the step identities, so a later change to the caller's array does not change positions.

**Verification**: Unit tests create trackers from declarations with 1 and 50 steps and assert those trackers record, and from each refused case: no declaration, `flowId` of `'Checkout'`, an empty step list, 51 steps, a step identity of `'Step 1'`, a step identity that is a number, and `'address'` twice. For each refused case the tests assert one logger call that holds no part of the values, and that calling all eight operations records nothing at the test connector and makes no further logger call. A unit test changes the caller's step array after creation and asserts that positions follow the original. A unit test passes a declaration whose `steps` getter returns a different list on each read, and asserts that the tracker's records follow the list of the first read. A unit test passes a step list whose length reads 3 on the first read and 60 after, and asserts a `step_count` of 3 and one read of the length.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-declaration-check`
- `cpt-frontx-telemetry-algo-flow-events-shell-tracker`
- `cpt-frontx-telemetry-state-flow-events-tracker`

**Touches**:
- Entities: `Flow declaration`

### The Eight Events And Their Fields

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-records`

Each tracker call that is accepted **MUST** record the name section 1.1 gives that call, with the six common data fields, `duration_ms` on step completed and flow completed, `field_id` and `failure_kind` on step validation failed, and no other data field. The record's step fields **MUST** name the current step: the first declared step, position 1, on flow started, and on every other event the step set by the last accepted `stepViewed`, or the first step when none was accepted. `stepWentBack()` **MUST NOT** change the current step.

**Verification**: A unit test with the test connector and a declaration of three steps calls each operation and asserts each record's name and that the record's data has exactly the expected keys and values. A unit test calls `start()` and then `stepFailed()` without `stepViewed`, and asserts that both records name the first step, position 1. A unit test calls `stepViewed('b')`, `stepWentBack()` and `stepFailed()`, and asserts that the last two records name step `b`; the test then calls `stepViewed('a')` and asserts the next record names `a`, position 1.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-event-data`
- `cpt-frontx-telemetry-algo-flow-events-tracker-call`
- `cpt-frontx-telemetry-flow-flow-events-shell`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`

**Touches**:
- Entities: `Record`, `Attempt`

### Attempts And Sequence Numbers

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-attempt`

Each `start()` **MUST** open an attempt with an identity from `crypto.randomUUID()`. Flow started **MUST** carry sequence number 1, and each later call of that attempt that passes the state and step guards **MUST** take the next number, counted by the tracker whatever happens to the record after the tracker's sink, so a call the client then refuses for the call's values leaves a gap in the numbers the attempt's records carry. A call refused for the tracker's state or for an undeclared step **MUST NOT** take a number; a `validationFailed` the client refuses for the call's values **MUST** take one. A `start()` during an open attempt **MUST** open another attempt, with a different identity and numbers from 1, and **MUST NOT** record anything for the attempt that start ends.

**Verification**: A unit test runs the calls of `cpt-frontx-telemetry-seq-flow-attempt` in that sequence's order, on the branch where the user finishes: `start()`, `stepViewed`, `validationFailed`, `stepFailed`, `stepCompleted`, `stepWentBack`, `complete()`. The test asserts the seven records event by event: names in that order, sequence numbers 1 to 7, and one attempt identity of the generator's form. A second run takes the cancel branch and asserts `frontx.flow_discarded` as the seventh record. A unit test calls `start()` twice and asserts two flow started records, both with sequence number 1 and with different attempt identities, and no other record between them. A unit test makes calls refused for the tracker's state and an undeclared `stepViewed` between accepted ones and asserts no gap in the numbers. A unit test makes a `validationFailed('Email', 'format')` between two accepted calls and asserts that the second accepted call's number is two higher than the first's. A unit test makes one call from inside a connector handler, where the record path drops the record, and asserts that the next record outside the handler carries the number after the dropped one. A unit test opens attempts on two trackers of one client and asserts that each tracker numbers its own records from 1.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-tracker-call`
- `cpt-frontx-telemetry-state-flow-events-tracker`

**Touches**:
- Entities: `Attempt`, `Record`

### Time Spent

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-timing`

Step completed **MUST** carry `duration_ms`, the milliseconds on the monotonic clock since the last accepted `stepViewed`, or since `start()` when none was accepted, rounded with `Math.round`. Flow completed **MUST** carry `duration_ms`, the milliseconds on the monotonic clock since `start()`, rounded with `Math.round`. A change of the wall clock **MUST NOT** change either.

**Verification**: Unit tests under fake timers call `start()`, advance 1,000 milliseconds, call `stepViewed`, advance 2,500.6 milliseconds and call `stepCompleted()`, then advance 500 and call `complete()`, and assert `duration_ms` of 2501 and of 4001, which a floor would give as 2500 and 4000. A unit test calls `stepCompleted()` right after `start()` and asserts 0. A unit test sets the system time back by an hour between two calls and asserts that the durations follow the monotonic clock.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-event-data`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Attempt`

### Validation Failures Carry No Value

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-validation`

`validationFailed` **MUST** take a field identity and a failure kind only, and **MUST** record the two as `field_id` and `failure_kind` and nothing else from the call. In the client `validationFailed` **MUST** refuse and log a field identity or a failure kind that is not a valid name, and the log **MUST** name no part of the value.

**Verification**: A type test asserts that `validationFailed('email', 'format', 'jane@example')` fails to compile. A unit test calls `validationFailed` through a cast with a third and a fourth argument, a string and an object, and asserts that the record's data has exactly the eight expected keys. Unit tests pass a field identity of `'jane@example.com'` and a failure kind of `'Please enter a valid email'`, and assert that each is refused with one logger call that holds no part of the value, and that nothing is recorded.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-tracker-call`
- `cpt-frontx-telemetry-algo-flow-events-event-data`

**Touches**:
- Entities: `Record`

### Calls Out Of Order

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-guards`

The tracker **MUST** refuse every call the table under `cpt-frontx-telemetry-algo-flow-events-tracker-call` marks refused, on both sides. A refused call **MUST** record nothing and leave the tracker's state and current step unchanged. A call refused for the tracker's state or for an undeclared step **MUST NOT** take a sequence number. In the client each refused call **MUST** be logged once through the shipped logger, naming no part of any value.

**Verification**: Unit tests drive the client's tracker into each state and make each refused call of the table: every call except `start()` before the first `start()` and after `complete()` and after `cancel()`, and `stepViewed` with an undeclared identity during an open attempt. For each the tests assert no record at the test connector and exactly one logger call. After the undeclared `stepViewed` the tests call `stepFailed()` and assert the record names the step that was current before.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-tracker-call`
- `cpt-frontx-telemetry-state-flow-events-tracker`

**Touches**:
- Entities: `Attempt`

### A Reset Or A Denial Ends The Open Attempt In The Shell

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-reset-ends-attempt`

In the shell, a tracker **MUST** take the client's generation at `start()` and read the generation again on every later call, before the call takes a number. When a reset the client applies, its own or one its consent check or its consent write found, or a denial that changes the client's effective state to denied, whoever found the denial, has changed the generation, the open attempt of every tracker of that client **MUST** end with no record, neither flow discarded nor flow completed. Every call except `start()` **MUST** then be refused and logged, as after `cancel()`, and the next `start()` **MUST** open an attempt with another attempt identity, numbered from 1. No record made after the change **MUST** carry the attempt identity of an attempt opened before the change. A reset or a denial with no open attempt **MUST** change nothing. The generation a reporter's tracker reads is owned by `cpt-frontx-telemetry-featstatus-microfrontend-reporting`. The state the read at start gives starts no generation, so an attempt opened before start goes on under that state; no record of that attempt made before start reaches a connector.

**Verification**: Unit tests with the test connector start an attempt in the client's tracker and record a step, then call `resetIdentity()`; in a second run `setConsent('denied')` and then `setConsent('granted')`; in a third run a missed denial the consent check applies, followed by a grant. Each run makes every other call and asserts no further record and no flow discarded or flow completed, and one logger call per refused call; then it calls `start()` and `complete()` and asserts two records numbered 1 and 2 with one attempt identity that differs from the first. A test with two trackers of one client asserts that a reset ends both attempts and that the next call on each is logged once. A test resets with no open attempt and asserts that an attempt opened afterwards records as usual. A test asserts that a grant and a change to unknown leave an open attempt open. A test links three started clients through the channel stand-in, two on one storage prefix and one on another, starts an attempt in the second and the third, resets in the first, delivers, and asserts that the second's next call records nothing and the third's records. Tests in `src/__tests__/denialIdentity.test.ts` cover a denial another tab made, a client whose source returns denied at start, a locked client and a client without application connectors.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-tracker-call`
- `cpt-frontx-telemetry-algo-flow-events-shell-tracker`
- `cpt-frontx-telemetry-state-flow-events-tracker`

**Touches**:
- Entities: `Attempt`, `Generation`

### No Abandonment Event

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-no-abandonment`

The tracker **MUST NOT** install a listener on `window` or `document`, and **MUST NOT** record anything when the page hides, unloads or reloads. Flow discarded **MUST** be recorded only from `cancel()`.

**Verification**: A unit test spies on `addEventListener` of `window` and `document`, creates a tracker on the client and on a reporter, calls every operation, and asserts that no listener is added beyond those the client and the reporter add without a tracker. A unit test opens an attempt, dispatches `visibilitychange` with the page hidden and `pagehide`, and asserts that no flow record is made beyond those made before the events, on the client's test connector and in the reporter's payloads.

**Implements**:
- `cpt-frontx-telemetry-flow-flow-events-leave`

**Touches**:
- Entities: `Attempt`

### Flow Records Pass The Record Path And The Consent Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-record-path`

Each flow record in the shell **MUST** pass the record path as a call from a surface this design adds, with contained enrichment, and **MUST** pass the consent gate as any record does. A record made before the client starts **MUST** follow the record path's behaviour before start.

**Verification**: A unit test with consent unknown and holding on asserts the records are held and reach the test connector on a grant, and with consent denied asserts none reaches the test connector. A unit test in a collector-only client asserts the records are in the collector queue. A unit test in a client with a test connector calls `start()` on a tracker before the client starts, starts the client, then calls `stepViewed`, and asserts that the connector receives only step viewed, with sequence number 2. A unit test with a plugin whose event hook throws asserts the record is still delivered.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-shell-tracker`
- `cpt-frontx-telemetry-flow-flow-events-shell`

**Touches**:
- Entities: `Record`, `Consent state`

### The Reporter's Tracker

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-reporter-tracker`

The reporter **MUST** offer `createFlowTracker(declaration)` with the same tracker type, and the reporter entry **MUST** export `TelemetryFlowDeclaration` and `TelemetryFlowTracker`. Each accepted call **MUST** buffer an entry of kind `'package'`. For a declaration the client accepts, the same calls **MUST** give the same names, the same data fields and the same sequence numbers as the shell's tracker records, apart from the values of `attempt_id` and `duration_ms`, and apart from the `validationFailed` calls the client refuses for the calls' values, which the reporter sends. The reporter's tracker **MUST** apply the same state guards and the same unknown-step guard, and **MUST NOT** check names, print anything or install a listener. The client's and the reporter's trackers **MUST** be produced by the one factory the shared tracker module exports. That neither side carries a second copy of the tracker logic is a review obligation, not test-verified.

**Verification**: A type test asserts the same signatures and failures as for the client. A unit test runs one script of calls on a declaration the client accepts, covering all eight operations, calls refused for the tracker's state, an undeclared `stepViewed` and a `validationFailed('Email', 'format')`, against a client with a test connector and against a reporter with a send function that keeps each payload. The test asserts that the client's records equal the reporter's entries in order, names, data and sequence numbers, apart from `attempt_id` and `duration_ms`, once the reporter's entry for the value-refused call is left out. A unit test spies on the shared module's exported factory and asserts that the client's `createFlowTracker` and the reporter's `createFlowTracker` each call that factory. Unit tests assert that a declaration with an invalid flow identity and a `validationFailed` with an invalid field identity are sent as given, that a call before `start()` and a `stepViewed` with an undeclared identity send nothing, that every console method stays silent, and that calls after `dispose()` or while the shell does not accept reports send nothing. The tests of the table in `cpt-frontx-telemetry-dod-flow-events-guards` run against the shared module once with each sink.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-reporter-tracker`
- `cpt-frontx-telemetry-flow-flow-events-microfrontend`

**Constraints**: `cpt-frontx-telemetry-constraint-silent-without-telemetry`

**Touches**:
- Entities: `ReportPayload`

### The Reporter's Size

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-reporter-size`

The reporter entry with the flow tracker **MUST** stay within the DESIGN's budget target of 2 kB, 2048 bytes minified and gzipped. The size check, `scripts/check-reporter-size.mjs`, **MUST** hold a limit that is the entry's measured size rounded up to a multiple of 100 bytes and at most 2000, the largest multiple of 100 within 2048.

**Verification**: The size check runs in the package build and passes. A test of the size check asserts that the check's `LIMIT` is a multiple of 100 and at most 2000.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-reporter-tracker`

**Touches**:
- Entities: `ReportPayload`

### The Receiver's Flow Names

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-receiver-names`

The receiver's fixed list of package-defined names **MUST** include the eight flow names beside the dialog, action and error names. The receiver **MUST** accept the flow names only on an entry of kind `'package'`, and **MUST** drop, each on its own, a package-defined entry with any other name and a declared entry in `frontx`.

**Verification**: Receiver tests send one payload mixing a valid entry of each of the eight names with an entry of kind `'package'` named `frontx.flow_abandoned`, and an entry of kind `'declared'` named `frontx.flow_started`, and assert that only the eight valid entries reach the test connector, in payload order. The unknown-name receiver test uses a name outside the list.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-receiver-entry`
- `cpt-frontx-telemetry-flow-flow-events-microfrontend`

**Touches**:
- Entities: `ReportPayload`

### The Flow Field Allowlist

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-allowlist`

The receiver **MUST** rebuild each entry with a flow name from the field allowlist of the entry's kind, reading each field once, and **MUST** leave out every other field. The receiver **MUST** drop, on its own and logged, an entry with no data or with any allowlisted field that fails the field's check in `cpt-frontx-telemetry-algo-flow-events-receiver-entry`, and the log **MUST** name the field and no part of the field's value. The receipt's denied-period drop **MUST** apply to flow entries as to any entry. Rebuilt flow data is far below the 2 KB data cap.

**Verification**: Receiver tests send entries with extra data fields, `value`, `message`, `label` and a nested object among them, and assert each record's data has exactly the fields of the entry's kind. The tests send, each with an otherwise valid entry, one invalid value per field: `flow_id` of `'Checkout'`, `step_id` of 65 characters, `step_count` of 0, 51 and 2.5, `step_position` of 0 and of `step_count` plus one, `attempt_id` in upper case and of 35 characters, `sequence_number` of 0 and of a string, `duration_ms` of -1, `NaN` and 1.5, a missing `duration_ms` on step completed, `field_id` of `'Email address'`, and `failure_kind` of `'Please enter a valid email'`. The tests assert each is dropped with one logger call that holds no part of the value, while the rest of the entry's payload reaches the test connector. A receiver test passes a data object whose `step_position` getter returns a valid value on the first read and an invalid one after, and asserts the record carries the first value. A receiver test with consent denied and then granted sends a flow entry produced before the grant, and asserts the entry is dropped by the denied-period step.

**Implements**:
- `cpt-frontx-telemetry-algo-flow-events-receiver-entry`

**Touches**:
- Entities: `ReportPayload`, `Record`

### Microfrontend Flow Records And Attribution

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-mfe-records`

A record from an accepted entry with a flow name **MUST** carry `context_mfe_namespace`, `context_mfe_produced_time` and `context_mfe_attribution` set to `'declared'`, and **MUST** reach the consent gate with the microfrontend mark. Such a record **MUST NOT** use an error allowance.

**Verification**: A receiver test sends an entry of each of the eight names and asserts each record carries the three fields. A test with consent unknown sends 501 microfrontend flow entries, grants, and asserts the test connector receives the newest 500, so the entries were held within the microfrontend limit. A test sends 40 flow entries and then 10 error entries of one kind, and asserts all 50 are recorded.

**Implements**:
- `cpt-frontx-telemetry-flow-flow-events-microfrontend`

**Touches**:
- Entities: `Record`

### Through The Real Runtime

- [x] `p2` - **ID**: `cpt-frontx-telemetry-dod-flow-events-runtime`

The reporter's flow tracker **MUST** reach a shell connector through the real microfrontend runtime and type system.

**Verification**: The repository-root integration test `scripts/telemetry-mfe-forwarding.test.ts`, of `cpt-frontx-telemetry-dod-microfrontend-reporting-runtime-forwarding`, includes a case: the microfrontend creates a tracker, calls `start()`, `stepViewed` and `complete()`, and the test asserts that the shell's test connector receives the three flow records with the fields of each, sequence numbers 1 to 3, one attempt identity and the declared namespace.

**Implements**:
- `cpt-frontx-telemetry-flow-flow-events-microfrontend`

**Constraints**: `cpt-frontx-telemetry-constraint-standalone-boundary`

**Touches**:
- Entities: `ReportPayload`, `Record`

### The Package's Tests And Artifact Checks Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-flow-events-checks-pass`

The package's checks **MUST** keep passing, and `cfs validate` **MUST** report no error.

**Verification**: The package's type check, lint, test run and build, with the package's post-build check and size check, pass in full, and `cfs validate` reports 0 errors.

**Touches**:
- Entities: `Record`

## 6. Acceptance Criteria

- [x] The client and the reporter offer `createFlowTracker(declaration)`; `createFlowTracker` never throws, and each of the tracker's eight calls returns `undefined` and never throws.
- [x] A form is declared as a one-step flow, and a refused declaration gives a tracker that records nothing.
- [x] Each accepted call records one of the eight `frontx.flow_*` events with `flow_id`, `step_id`, `step_position`, `step_count`, `attempt_id` and `sequence_number`; step completed and flow completed add `duration_ms` on the monotonic clock, and step validation failed adds `field_id` and `failure_kind` only.
- [x] Each `start()` opens an attempt with a separate identity, and the records of an attempt are numbered from 1; a call refused for the tracker's state or for an undeclared step takes no number.
- [x] Calls out of order are refused on both sides, and logged in the client.
- [x] In the shell a reset or an applied denial ends every open attempt with no record, neither flow discarded nor flow completed, and every call but `start()` is refused until the next `start()`, so no attempt identity spans two users.
- [x] No flow record is made when the page hides, unloads or reloads; flow discarded comes only from `cancel()`.
- [x] For a declaration the client accepts, the same calls give the same names, data fields and sequence numbers in the shell and in a microfrontend, apart from the attempt identity and the durations.
- [x] The receiver accepts the eight names only as package-defined entries, rebuilds each entry from the entry's field allowlist, checks each value, and drops an invalid entry on its own.
- [x] Every flow record passes the consent gate like any other record.
- [x] The reporter entry stays within 2048 bytes minified and gzipped, under a size-check limit of at most 2000.
- [x] The package's checks pass and `cfs validate` reports no error.
