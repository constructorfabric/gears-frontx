---
description: Feature specification of the telemetry client lifecycle and the record path from a caller's call through enrichment and queueing to a delivered batch.
---

# Feature: Event Collection And Batched Delivery

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-event-collection`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Instrument An Application](#instrument-an-application)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Configuration Normalization](#configuration-normalization)
  - [Client Start](#client-start)
  - [Client Teardown](#client-teardown)
  - [Record Construction And Enrichment](#record-construction-and-enrichment)
  - [Queue Drain And Delivery](#queue-drain-and-delivery)
  - [Envelope Construction](#envelope-construction)
  - [Forced Drain Triggers](#forced-drain-triggers)
  - [Session Continuation](#session-continuation)
  - [Activity Observation](#activity-observation)
  - [Plugin Registration And Setup](#plugin-registration-and-setup)
  - [Page Key And Page View](#page-key-and-page-view)
- [4. States (CDSL)](#4-states-cdsl)
  - [Client Lifecycle State Machine](#client-lifecycle-state-machine)
  - [Session State Machine](#session-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Client Construction And Environment Safety](#client-construction-and-environment-safety)
  - [Single-Use Client Lifecycle](#single-use-client-lifecycle)
  - [SDK-Owned Record Identity](#sdk-owned-record-identity)
  - [Enrichment Before Queueing](#enrichment-before-queueing)
  - [Batching Policy And Forced Drains](#batching-policy-and-forced-drains)
  - [Delivery Suppression Leaves Collection Unchanged](#delivery-suppression-leaves-collection-unchanged)
  - [Envelope Versions](#envelope-versions)
  - [Session Continuity](#session-continuity)
  - [Plugin Registry Semantics](#plugin-registry-semantics)
  - [Built-In Context Enrichment](#built-in-context-enrichment)
  - [The Application States What A Page Is](#the-application-states-what-a-page-is)
  - [A Reset Or A Denial Clears The Page Reference](#a-reset-or-a-denial-clears-the-page-reference)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-event-collection` above carries this feature's identity instead.

### 1.1 Overview

Covers the client's lifecycle and the path every record takes from a caller's call to a delivered batch: configuration normalization, record construction with SDK-owned identity, enrichment through the plugin hook, the in-memory queue, the debounced drain with its forced triggers, envelope construction, and the request. Also covers session continuity and the plugin registry that all enrichment depends on.

### 1.2 Purpose

Realizes the collection and delivery requirements of the SDK and the sequence `cpt-frontx-telemetry-seq-record-delivery`. The behaviour here is what makes an application's instrumentation reduce to naming events: everything else on a record — identity, timing, session, device, application and navigation context — is added by this feature or by the plugins this feature sets up.

**Requirements**: `cpt-frontx-telemetry-fr-client-creation`, `cpt-frontx-telemetry-fr-client-lifecycle`, `cpt-frontx-telemetry-fr-custom-events`, `cpt-frontx-telemetry-fr-batched-delivery`, `cpt-frontx-telemetry-fr-collector-endpoint`, `cpt-frontx-telemetry-fr-delivery-disable`, `cpt-frontx-telemetry-fr-session-continuity`, `cpt-frontx-telemetry-fr-device-identity`, `cpt-frontx-telemetry-fr-builtin-context`, `cpt-frontx-telemetry-fr-locale-source`, `cpt-frontx-telemetry-fr-plugin-registration`, `cpt-frontx-telemetry-nfr-server-import-safety`

**Principles**: `cpt-frontx-telemetry-principle-enrichment-via-plugins`, `cpt-frontx-telemetry-principle-collection-delivery-separation`, `cpt-frontx-telemetry-principle-sdk-owned-identity`

**Components**: `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-events-manager`, `cpt-frontx-telemetry-component-session-manager`, `cpt-frontx-telemetry-component-user-info-manager`, `cpt-frontx-telemetry-component-plugins-manager`, `cpt-frontx-telemetry-component-builtin-plugins`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-application-developer` | Creates and configures the client, registers plugins, identifies the user, starts collection, logs domain events, tears the client down |
| `cpt-frontx-telemetry-actor-end-user` | The end user's activity continues or ends a session; in a client without application connectors the end user's browser holds the session and device identifiers; with application connectors the identifier-storage feature decides where the identifiers are kept |
| `cpt-frontx-telemetry-actor-collector` | Receives delivered batches |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**: None. The autocapture feature depends on this one — autocapture is registered through this feature's plugin registry and emits through this feature's events manager — but this feature depends on nothing.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-instrument-application`

### Instrument An Application

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-event-collection-instrument`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-record-delivery`

**Success Scenarios**:
- Developer creates a client with name, version and endpoint, starts the client at boot, logs domain events, and the collector receives enriched batches; teardown delivers what remains and leaves no listeners installed.

**Error Scenarios**:
- No `window` present: start, plugin registration and user identification return the client unchanged, and every record call, `setConsent`, `resetIdentity`, `receiveReport` and teardown do nothing. Collection never starts, no record is built, nothing is queued or held, and no timer is set.
- Start called a second time on the same client: refused and reported; the client stays in its already-started state.
- Start called after teardown: refused and reported, whether or not the client was started before teardown.
- Teardown called a second time: does nothing; no teardown hook runs again.
- Teardown hook throws: the events manager still tears down and delivers the queue, and the hook's error reaches the caller.
- Event logged after teardown or during the final delivery, or an event whose own enrichment hook called teardown: reported through the logger, and neither queued nor sent.
- Plugin registered after start: stored and never set up, so the plugin's enrichment silently does nothing.
- Delivery rejected by the network or the collector: the batch is already drained from the queue and is lost; the rejection reaches the console only.

**Steps**:
1. [x] - `p1` - Developer calls the factory with application name, version and collector endpoint - `inst-create-client`
2. [x] - `p1` - System normalizes configuration to concrete values and builds the shared context of configuration, hook registry and logger - `inst-normalize-config`
3. [x] - `p1` - System constructs the events, session, user info and plugins managers over that context and returns the client facade - `inst-construct-managers`
4. [x] - `p1` - Developer optionally registers additional plugins, which are stored by name - `inst-register-plugins`
5. [x] - `p1` - Developer optionally identifies the current user; where `window` is undefined the identifier is not kept - `inst-identify-user`
6. [x] - `p1` - Developer starts the client where the application boots - `inst-start-client`
7. [x] - `p1` - **IF** `window` is undefined - `inst-check-window`
   1. [x] - `p1` - **RETURN** the client unchanged; no collection occurs - `inst-no-window-noop`
8. [x] - `p1` - **IF** the client has already been started, or has been torn down - `inst-check-started`
   1. [x] - `p1` - Report the refusal through the logger (surfaced when verbose) and **RETURN** the client unchanged - `inst-refuse-restart`
9. [x] - `p1` - System registers the built-in plugins after any the developer registered, sets every plugin up, installs listeners, and refreshes the session - `inst-start-collection`
10. [x] - `p1` - Developer logs a domain event by name with optional data; where `window` is undefined no record is built, queued or scheduled - `inst-log-event`
11. [x] - `p1` - System builds the record, offers the record to the enrichment hook, queues the record and schedules the drain - `inst-collect-record`
12. [x] - `p1` - System drains the queue on the debounce, on the page becoming hidden, or on teardown, and delivers the batch to the collector - `inst-deliver-batch`
13. [x] - `p1` - Developer tears the client down on application teardown - `inst-destroy-client`
14. [x] - `p1` - System detaches session listeners, runs plugin teardown hooks, then delivers whatever the hooks queued along with the remaining records - `inst-teardown-order`
15. [x] - `p1` - **RETURN** control with no listeners and no timers installed, and nothing queued discarded - `inst-teardown-complete`

## 3. Processes / Business Logic (CDSL)

### Configuration Normalization

- [x] `p2` - **ID**: `cpt-frontx-telemetry-algo-event-collection-normalize-config`

**Input**: Raw configuration as supplied by the caller — application name and version required, everything else optional

**Output**: Normalized configuration in which every option holds a concrete value, except the page-key option, which stays absent unless the application supplied a callable value

**Steps**:
1. [x] - `p1` - Carry the required application name and version through unchanged - `inst-carry-required`
2. [x] - `p1` - Resolve the collector endpoint: use the supplied value, otherwise derive a same-origin default path from the envelope version, defaulting the version when unset - `inst-resolve-endpoint`
3. [x] - `p1` - Default delivery on and verbose logging off - `inst-default-flags`
4. [x] - `p1` - Default autocapture and navigation capture on, and the session inactivity window - `inst-default-values`
5. [x] - `p1` - Keep the page-key option when the supplied value is callable, and leave the option absent for any other value - `inst-keep-page-key`
6. [x] - `p1` - **RETURN** the normalized configuration, which is the only form any component reads - `inst-return-normalized`

### Client Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-event-collection-start`

**Input**: The constructed client and the client's managers

**Output**: A started client, or an unchanged one where start is not possible or not permitted

**Steps**:
1. [x] - `p1` - **IF** `window` is undefined - `inst-guard-window`
   1. [x] - `p1` - **RETURN** the client without touching any manager - `inst-return-unstarted`
2. [x] - `p1` - **IF** the client is already STARTED - `inst-guard-restart`
   1. [x] - `p1` - Report through the logger (surfaced when verbose) that the client is already started and a new client should be built - `inst-log-restart-refused`
   2. [x] - `p1` - **RETURN** the client unchanged - `inst-return-already-started`
3. [x] - `p1` - **IF** the client is DESTROYED - `inst-guard-destroyed`
   1. [x] - `p1` - Report through the logger (surfaced when verbose) that the client has been destroyed and a new client should be built - `inst-log-destroyed-refused`
   2. [x] - `p1` - **RETURN** the client unchanged - `inst-return-destroyed-unchanged`
4. [x] - `p1` - Mark the client STARTED - `inst-set-started`
5. [x] - `p1` - Register the built-in session, device, navigation, application-info and autocapture plugins, after any the caller registered so a colliding caller plugin is replaced, passing navigation through as falsy where navigation capture is disabled in configuration so the navigation plugin is never registered - `inst-register-builtins`
6. [x] - `p1` - Start the session manager's activity listeners - `inst-start-session`
7. [x] - `p1` - Start the events manager's visibility listener - `inst-start-events`
8. [x] - `p1` - Run every registered plugin's setup in one pass - `inst-setup-plugins`
9. [x] - `p1` - Refresh the session so a new session is minted or an existing one continued - `inst-refresh-session`
10. [x] - `p1` - Invoke the start hooks - `inst-call-start-hooks`
11. [x] - `p1` - **RETURN** the client for chaining - `inst-return-started`

### Client Teardown

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-event-collection-destroy`

**Input**: A client in any state

**Output**: No listeners installed, no timers pending, and everything queued delivered

**Steps**:
1. [x] - `p1` - **IF** `window` is undefined - `inst-guard-window-destroy`
   1. [x] - `p1` - **RETURN** without touching any manager - `inst-return-no-teardown`
2. [x] - `p1` - **IF** the client is already DESTROYED - `inst-guard-repeat-destroy`
   1. [x] - `p1` - **RETURN** without running teardown again - `inst-return-already-destroyed`
3. [x] - `p1` - Mark the client DESTROYED before teardown runs, so a start or teardown called from a teardown hook is refused rather than run partway through - `inst-set-destroyed`
4. [x] - `p1` - Detach the session manager's activity listeners - `inst-detach-session`
5. [x] - `p1` - Invoke the teardown hooks, so a plugin may log a parting event - `inst-call-destroy-hooks`
   1. [x] - `p1` - At this hook the navigation plugin stops observing navigation and restores each history method whose current value is still this client's wrapper. A method that another client or tool has wrapped since stays in place, and this client's wrapper there passes calls through with no session refresh, no record and no storage write - `inst-unwind-history`
6. [x] - `p1` - Tear the events manager down last, so a parting event reaches the queue before the final delivery. The events manager's teardown runs even when a teardown hook throws, because the client is already DESTROYED and no later teardown would reach the events manager; the hook's error then reaches the caller. If the final delivery also throws in that case, the delivery's failure is logged and the hook's error still reaches the caller - `inst-teardown-events-last`
7. [x] - `p1` - **RETURN** control; the client stays DESTROYED, so the client cannot be restarted - `inst-return-destroyed`

### Record Construction And Enrichment

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-event-collection-record-build`

**Input**: Either an event name with optional data, or a whole record

**Output**: An enriched record, queued, with a drain scheduled; after teardown, the record unqueued; without `window`, no record

**Steps**:
1. [x] - `p1` - **IF** `window` is undefined - `inst-guard-window-record`
   1. [x] - `p1` - **RETURN** no record, so nothing is enriched, queued, scheduled, handed toward connectors or shown by the inspector, whichever call made the record - `inst-return-no-record`
2. [x] - `p1` - Normalize the arguments: a leading string is a name-and-data call, otherwise the first argument is a whole record - `inst-normalize-params`
3. [x] - `p1` - Log the call through the logger when verbose - `inst-log-call`
4. [x] - `p1` - Build the record from name, data and any caller-supplied field overrides - `inst-build-record`
5. [x] - `p1` - Apply the SDK-assigned identifier and trigger timestamp **after** the caller's fields, so identity cannot be overridden - `inst-apply-identity-last`
6. [x] - `p1` - **IF** the events manager has been torn down - `inst-check-closed`
   1. [x] - `p1` - Report through the logger (surfaced when verbose) that the event was not sent - `inst-log-dropped`
   2. [x] - `p1` - **RETURN** the record without offering the record to the enrichment hook, queueing the record or scheduling a drain - `inst-return-dropped`
7. [x] - `p1` - Invoke the enrichment hook, letting every registered plugin mutate the record - `inst-call-event-hook`
8. [x] - `p1` - **IF** the events manager was torn down while the enrichment hook ran, because a hook called teardown - `inst-recheck-closed`
   1. [x] - `p1` - Report through the logger (surfaced when verbose) that the event was not sent - `inst-log-dropped-by-hook`
   2. [x] - `p1` - **RETURN** the record without queueing the record or scheduling a drain, since the final delivery has already run - `inst-return-dropped-by-hook`
9. [x] - `p1` - Push the record onto the queue - `inst-enqueue`
10. [x] - `p1` - Schedule the drain, resetting the debounce - `inst-schedule-drain`
11. [x] - `p1` - **RETURN** the record to the caller - `inst-return-record`

### Queue Drain And Delivery

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-event-collection-flush`

**Input**: The current queue, and normalized configuration

**Output**: A delivered batch, or none where the queue is empty or delivery is suppressed

**Steps**:
1. [x] - `p1` - **IF** the queue is empty - `inst-check-empty-queue`
   1. [x] - `p1` - **RETURN** without building an envelope or issuing a request - `inst-return-nothing-queued`
2. [x] - `p1` - Build the envelope for the configured version - `inst-build-envelope`
3. [x] - `p1` - Empty the queue - `inst-drain-queue`
4. [x] - `p1` - **IF** delivery is suppressed by configuration - `inst-check-delivery-flag`
   1. [x] - `p1` - **RETURN** without issuing a request; the records are already drained, so collection behaviour is unchanged - `inst-return-delivery-suppressed`
5. [x] - `p1` - **TRY** issue the request to the configured endpoint with `keepalive`, so the request survives page teardown - `inst-post-batch`
6. [x] - `p1` - **CATCH** rejection - `inst-catch-rejection`
   1. [x] - `p1` - Report to the console; the batch is not retried and not recovered - `inst-report-loss`

### Envelope Construction

- [x] `p2` - **ID**: `cpt-frontx-telemetry-algo-event-collection-envelope`

**Input**: The drained records, and the configured envelope version

**Output**: A request body in the configured envelope shape

**Steps**:
1. [x] - `p1` - Stamp each record with the send timestamp - `inst-stamp-sent`
2. [x] - `p1` - **FOR EACH** field on a record whose value is a non-array object - `inst-each-object-field`
   1. [x] - `p1` - Convert the object to the collector's expected representation - `inst-convert-object-field`
3. [x] - `p1` - **IF** the envelope version is the first - `inst-check-version`
   1. [x] - `p1` - Key each record by the record's identifier and **RETURN** the record set - `inst-v1-keyed-records`
4. [x] - `p1` - **ELSE** the hoisting version - `inst-version-two`
   1. [x] - `p1` - Remove the two identity fields the version omits - `inst-remove-omitted`
   2. [x] - `p1` - **IF** the batch holds more than one record - `inst-check-multi`
      1. [x] - `p1` - Find every field whose value is identical across all records - `inst-find-common`
      2. [x] - `p1` - Move those fields to the batch-level block and delete those fields from each record - `inst-hoist-common`
   3. [x] - `p1` - **RETURN** the batch-level block and the record set - `inst-v2-return`

### Forced Drain Triggers

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-event-collection-forced-drain`

**Input**: A document visibility change, or client teardown

**Output**: An immediate drain rather than a scheduled one

**Steps**:
1. [x] - `p1` - On visibility change, **IF** the document is not hidden - `inst-check-hidden`
   1. [x] - `p1` - **RETURN** without draining - `inst-return-still-visible`
2. [x] - `p1` - Execute the drain immediately rather than waiting for the debounce - `inst-exec-drain`
3. [x] - `p1` - On teardown, detach the visibility listener, stop accepting records, then drain rather than cancelling the pending timer, so a record logged during the final delivery or after that delivery is never sent. The teardown hooks have run by then, so a parting event is already queued - `inst-teardown-drain`

### Session Continuation

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-event-collection-session-refresh`

**Input**: The stored session record, if any, and the configured inactivity window

**Output**: A stored session record whose last-activity time is now, in a client without application connectors; with application connectors the identifier-storage feature decides where the session is kept

**Steps**:
1. [x] - `p1` - Read the stored session record for this client's storage keys - `inst-read-session`
2. [x] - `p1` - **IF** a record exists and is still within the inactivity window - `inst-check-window-elapsed`
   1. [x] - `p1` - Continue the session: keep the session's identifier and start time - `inst-continue-session`
3. [x] - `p1` - **ELSE** - `inst-session-expired`
   1. [x] - `p1` - Mint a new identifier and set the start time to now - `inst-mint-session`
4. [x] - `p1` - Set last activity to now and write the record back - `inst-write-session`
5. [x] - `p1` - **IF** the write failed - `inst-check-write-error`
   1. [x] - `p1` - Report through the logger (surfaced when verbose); collection continues without persisted session continuity - `inst-report-write-error`

### Activity Observation

- [x] `p2` - **ID**: `cpt-frontx-telemetry-algo-event-collection-activity-observation`

**Input**: Scroll, keydown and click events on the window

**Output**: A refreshed session, at most once per debounce interval

**Steps**:
1. [x] - `p1` - Attach one debounced refresh listener per observed activity type - `inst-attach-activity`
2. [x] - `p1` - **FOR EACH** activity event, restart the debounce timer rather than refreshing immediately - `inst-debounce-refresh`
3. [x] - `p1` - Refresh the session once the timer elapses, so an activity burst costs one write - `inst-refresh-once`
4. [x] - `p1` - On teardown, detach every listener using the same references - `inst-detach-activity`

### Plugin Registration And Setup

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-event-collection-plugin-setup`

**Input**: Plugins supplied by the caller and by the client's start path

**Output**: A registry keyed by name, and one setup pass over it

**Steps**:
1. [x] - `p1` - **FOR EACH** supplied entry - `inst-each-plugin`
   1. [x] - `p1` - **IF** the entry is falsy, skip the entry so conditional registration needs no branch - `inst-skip-falsy`
   2. [x] - `p1` - Store the plugin under the plugin's name, replacing any earlier plugin of the same name - `inst-store-by-name`
2. [x] - `p1` - On the setup pass, build the plugin context: normalized configuration, event logger, session accessors, logger, hook registrar - `inst-build-plugin-context`
3. [x] - `p1` - **FOR EACH** registered plugin, invoke the plugin's setup with that context - `inst-invoke-setup`
   1. [x] - `p1` - **IF** an earlier plugin's setup destroyed the client, stop the pass and set up no further plugin, since the destroy hooks have already run - `inst-stop-setup-destroyed`
4. [x] - `p1` - Leave any plugin registered after this pass stored but not set up - `inst-late-plugin-unset`

### Page Key And Page View

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-event-collection-page-key`

**Input**: The page's location after a `pushState`, a `replaceState` or a `popstate`, the application's `pageKey` option if any, and the page key of the last check, or nothing before the first check

**Output**: A page view that carries the page key as the `url` data field, or nothing where the page key is unchanged

**Steps**:
1. [x] - `p1` - **IF** the client is DESTROYED, or a call of `pageKey` is still running, **RETURN** nothing. A navigation that `pageKey` itself makes is therefore not checked - `inst-pk-guard`
2. [x] - `p1` - **IF** the application supplied no `pageKey`, take the location's path as the page key and go to step `inst-pk-compare` - `inst-pk-default`
3. [x] - `p1` - **TRY** call `pageKey` with the location - `inst-pk-call`
   1. [x] - `p1` - **IF** the returned value is a string, an empty string included, take the string as the page key, truncated at 1000 characters as the captured values are, and go to step `inst-pk-compare` - `inst-pk-string`
   2. [x] - `p1` - **ELSE** handle the rejection of a returned promise, so the rejection reaches no application handler, and count the call as failed - `inst-pk-not-string`
4. [x] - `p1` - **CATCH** a throw and count the call as failed - `inst-pk-catch`
5. [x] - `p1` - For a failed call, log the failure and, in the development build, show one development notice per client - `inst-pk-notice`
6. [x] - `p1` - For a failed call, take the location's path as the page key of this check - `inst-pk-fallback`
7. [x] - `p1` - **IF** `pageKey` destroyed the client, or the page key equals the page key of the last check, **RETURN** nothing - `inst-pk-compare`
8. [x] - `p1` - Refresh the session, keep the page key as the one of the last check, and record a page view with the page key as the `url` data field - `inst-pk-page-view`

## 4. States (CDSL)

### Client Lifecycle State Machine

- [x] `p2` - **ID**: `cpt-frontx-telemetry-state-event-collection-client-lifecycle`

**States**: CREATED, STARTED, DESTROYED

**Initial State**: CREATED

**Transitions**:
1. [x] - `p1` - **FROM** CREATED **TO** STARTED **WHEN** start is called with `window` present on a client that has been neither started nor torn down; built-ins are registered, plugins set up, listeners installed and the session refreshed - `inst-created-to-started`
2. [x] - `p1` - **FROM** STARTED **TO** STARTED **WHEN** start is called again; the call is refused and reported, and no plugin is set up a second time - `inst-started-to-started`
3. [x] - `p1` - **FROM** STARTED **TO** DESTROYED **WHEN** teardown is called; session listeners detach, teardown hooks run, and the queue is delivered - `inst-started-to-destroyed`
4. [x] - `p1` - **FROM** CREATED **TO** DESTROYED **WHEN** teardown is called on a client that was never started - `inst-created-to-destroyed`
5. [x] - `p1` - **FROM** DESTROYED **TO** DESTROYED **WHEN** start is called after teardown, whether or not the client was started before; the call is refused and reported, and the client remains single-use - `inst-destroyed-terminal`
6. [x] - `p1` - **FROM** DESTROYED **TO** DESTROYED **WHEN** teardown is called again; nothing runs, so no teardown hook runs twice - `inst-destroyed-repeat-destroy`
7. [x] - `p1` - **FROM** DESTROYED **TO** DESTROYED **WHEN** an event is logged after teardown; the event is reported, and neither queued nor sent - `inst-destroyed-drops-events`

### Session State Machine

- [x] `p2` - **ID**: `cpt-frontx-telemetry-state-event-collection-session`

**States**: ABSENT, ACTIVE, EXPIRED

**Initial State**: ABSENT

**Transitions**:
1. [x] - `p1` - **FROM** ABSENT **TO** ACTIVE **WHEN** the session is refreshed and no stored record exists; a new identifier is minted and the start time set to now - `inst-absent-to-active`
2. [x] - `p1` - **FROM** ACTIVE **TO** ACTIVE **WHEN** observed activity refreshes the session within the inactivity window; identifier and start time are preserved - `inst-active-to-active`
3. [x] - `p1` - **FROM** ACTIVE **TO** EXPIRED **WHEN** the inactivity window elapses with no observed activity - `inst-active-to-expired`
4. [x] - `p1` - **FROM** EXPIRED **TO** ACTIVE **WHEN** the session is next refreshed; a new identifier is minted, so the previous session is not resumed - `inst-expired-to-active`

## 5. Definitions of Done

### Client Construction And Environment Safety

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-construction`

The system **MUST** build a client from configuration requiring only application name and version, normalizing every other option to a documented default, and **MUST** do nothing in every client method when `window` is undefined, so that importing and using the package in a server process completes without error and simply collects nothing. The rule covers start, plugin registration, user identification, `setConsent`, `resetIdentity`, `receiveReport`, teardown and every record call: `logEvent`, `record`, the dialog, action and error calls, and the calls of a flow tracker. Each method **MUST** return what the method's type states, and **MUST NOT** keep a user identifier, a consent state or a namespace claim, use an error allowance, read the consent source or browser storage, call the consent writer, request a Web Lock, set a timer, open a channel, call a connector or issue a request. `acceptsReports` and `reportContext` only read values, so both still answer: `acceptsReports` keeps the value fixed at construction, and `reportContext` returns the generation the client was created with and a `null` page reference. `getRecords` returns an empty list.

**Implements**:
- `cpt-frontx-telemetry-flow-event-collection-instrument`
- `cpt-frontx-telemetry-algo-event-collection-normalize-config`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `NormalizedConfiguration`

### Single-Use Client Lifecycle

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-single-use`

The system **MUST** refuse a second start on the same client and report the refusal, **MUST** keep a torn-down client DESTROYED — refusing and reporting a start, running nothing on a second teardown, and neither queueing nor sending an event logged after teardown — and **MUST** order teardown so that session listeners detach, then teardown hooks run, then the events manager tears down and delivers — so that an event logged by a teardown hook still reaches the final batch — and **MUST** tear the events manager down even when a teardown hook throws.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-start`
- `cpt-frontx-telemetry-algo-event-collection-destroy`
- `cpt-frontx-telemetry-state-event-collection-client-lifecycle`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Record`

### SDK-Owned Record Identity

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-record-identity`

The system **MUST** apply the record identifier and trigger timestamp after every caller-supplied field, so that neither a caller nor a hook contribution merged into those fields can override them, and **MUST** accept both a name-and-data call and a whole-record call.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-record-build`

**Touches**:
- Entities: `Record`

### Enrichment Before Queueing

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-enrichment`

The system **MUST** invoke the enrichment hook on every record before the record enters the queue. Outside envelope building, the events manager **MUST NOT** reference any context field by name: context arrives through plugins, or through the identify surface, which writes the user identifier over the same event hook the plugins use. One exception is recorded: the V2 envelope builder names the context fields that API version does not accept (`context_user_id`, `context_tenant_id`) in order to omit them from the payload. That is a delivery-format rule owned by the envelope algorithm, not enrichment.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-record-build`
- `cpt-frontx-telemetry-algo-event-collection-plugin-setup`

**Touches**:
- Entities: `Record`, `Plugin`, `PluginContext`

### Batching Policy And Forced Drains

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-batching`

The system **MUST** drain the queue on a debounce that each new record resets, **MUST** additionally drain immediately when the document becomes hidden and on client teardown, **MUST** drain rather than cancel on teardown, and **MUST** issue the request with `keepalive` so a drain triggered by page teardown still completes.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-flush`
- `cpt-frontx-telemetry-algo-event-collection-forced-drain`

**Touches**:
- Entities: `BatchEnvelope`

### Delivery Suppression Leaves Collection Unchanged

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-delivery-suppression`

The system **MUST** build the envelope and empty the queue before consulting the delivery flag, so that suppressing delivery changes exactly one step and leaves collection, enrichment and queue behaviour identical. The documentation **MUST** state that the flag suppresses delivery only — collection continues and the storage identifiers are still written — and **MUST** direct a consent gate to client start instead.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-flush`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`

**Touches**:
- Entities: `BatchEnvelope`

### Envelope Versions

- [x] `p2` - **ID**: `cpt-frontx-telemetry-dod-event-collection-envelope`

The system **MUST** send only to the endpoint resolved from normalized configuration, **MUST** support both envelope versions, and in the hoisting version **MUST** lift fields whose value is identical across every record in a multi-record batch into the batch-level block and remove those fields from the records, while omitting the two identity fields that version drops.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-envelope`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`

**Touches**:
- Entities: `BatchEnvelope`, `Record`

### Session Continuity

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-session`

In a client without application connectors the system **MUST** persist the session record in browser storage; with application connectors the identifier-storage feature decides where the session is kept. The system **MUST** continue the session while within the configured inactivity window, mint a new identifier once that window has elapsed without observed activity, and treat scroll, keydown and click as activity, debounced so a burst costs one write. A failed write **MUST** be reported through the logger — surfaced only when verbose logging is on — and **MUST NOT** stop collection.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-session-refresh`
- `cpt-frontx-telemetry-algo-event-collection-activity-observation`
- `cpt-frontx-telemetry-state-event-collection-session`

**Touches**:
- Entities: `Session`

### Plugin Registry Semantics

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-plugin-registry`

The system **MUST** key plugins by name so a later registration replaces an earlier one, **MUST** ignore falsy entries, **MUST** run setup in a single pass triggered by client start that stops when a plugin's setup destroys the client, and **MUST** register the built-in plugins after any the caller registered. A plugin registered after the setup pass **MUST** be stored without being set up, and this ordering requirement **MUST** be documented along with the reservation of the built-in plugin names. A built-in switched off in configuration registers nothing, so the built-in occupies no name: a caller plugin under that name survives and is set up, and the reservation holds only for a built-in that registers.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-plugin-setup`

**Constraints**: `cpt-frontx-telemetry-constraint-reserved-plugin-names`

**Touches**:
- Entities: `Plugin`, `PluginContext`

### Built-In Context Enrichment

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-builtin-context`

The system **MUST** supply session, device, navigation and application-info enrichment as plugins registered through the ordinary plugin surface, **MUST** emit a session-start event at client start when no valid stored session exists (a session renewed mid-run after the inactivity window emits no event) and an event on every navigation path change, or change of the page key the application supplies, including History API transitions — stamping each later record, as its `caused_by_id`, with the identifier of the last page view the record path and the consent gate did not drop on arrival, made in the current generation, so a record links to the page the record occurred on, and none after a reset or an applied denial until the next page view — and **MUST** offer a locale plugin that reads the application's required locale source per record rather than capturing the locale at setup — when no locale enrichment sets a language, the device plugin fills the browser's reported one. Because the History API fires no event for `pushState` and `replaceState`, the navigation plugin **MUST** wrap those two methods to observe transitions, and on teardown **MUST** restore each original method whose current value is still this client's wrapper. Where another client or tool has wrapped a method since, the navigation plugin **MUST** leave the method in place, and this client's wrapper **MUST** pass calls through without effect: no session refresh, no record and no storage write. Consumers should know the SDK patches `window.history`; any other code wrapping the same methods must compose with the SDK's wrapping. Where navigation capture is disabled in configuration the client **MUST NOT** register the navigation plugin at all, so nothing is wrapped, no page view is recorded, no record is attributed, and a path change does not count as session activity — leaving scroll, key press (`keydown`) and click as the only activity, so an application that navigates without those three can have one visit split across two sessions. The documentation **MUST** name that fourth consequence rather than leaving that consequence to be discovered.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-plugin-setup`
- `cpt-frontx-telemetry-algo-event-collection-record-build`

**Touches**:
- Entities: `Record`, `Session`, `Plugin`

### The Application States What A Page Is

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-page-key`

The configuration **MUST** accept an optional `pageKey` that takes a `Location` and returns a string, the page key. The navigation plugin **MUST** call `pageKey` with `window.location` after each `pushState`, `replaceState` and `popstate`, and **MUST** record a page view exactly when the page key differs from the page key of the last check; the first check after start has none to compare with, so that check records a page view. The page view **MUST** carry the page key as the `url` data field: a page key that `pageKey` returns is truncated at 1000 characters as the captured values are, and a page key that is the location's path is carried whole. Everything else about a page view stays as for a path change: the session refresh, the page reference and the `caused_by_id` of later records. Without the option, or with a value that is not callable, the page key **MUST** be the location's path. Because `pageKey` runs inside the application's own history call, a throw, a value that is not a string and a rejection of a returned promise **MUST NOT** reach the caller: the path is the page key for that check, and the development build shows one notice per client. `pageKey` **MUST NOT** be called with navigation capture disabled, without a `window` or after teardown. The documentation **MUST** state that the page key is recorded, so the application keeps personal data out of the page key.

**Verification**: Unit tests in `src/__tests__/pageKey.test.ts` change only the query and assert no page view without the option; then the tests give a `pageKey` that names the screen in the query and assert a page view with the page key as `url` for a change of the screen and of the path, and none for a change of another query parameter, through `pushState`, `replaceState` and `popstate`. A test asserts that the report context, the report-context callback and the next record's `caused_by_id` name that page view. Further tests give a `pageKey` that throws, returns no string, returns a promise, returns an empty string, returns more than 1000 characters, navigates or destroys the client, and a value that is not callable; and assert that `pageKey` is not called with navigation capture disabled, without a `window` or after teardown.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-page-key`
- `cpt-frontx-telemetry-algo-event-collection-normalize-config`

**Touches**:
- Entities: `NormalizedConfiguration`, `Record`, `Session`, `Plugin`

### A Reset Or A Denial Clears The Page Reference

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-event-collection-page-reference-cleared`

The navigation plugin **MUST** keep, with the page view, the consent gate's generation the page view was made in, and name the page view only while that generation is the current one. So after an identity reset the client applies, its own, one another tab made or one implied by identifying a different user, no shell record **MUST** name a page view made before the reset: records carry no `caused_by_id` until the next page view. In a client with application connectors a denial the client applies **MUST** do the same. A page view during whose delivery a connector resets the user or denies **MUST** count as made before that change. No page view is recorded because of a reset or a denial. The page view later shell records name **MUST** be the last one that neither the record path nor the consent gate dropped on arrival; one the gate holds counts as not dropped. The page a microfrontend record names is owned by `cpt-frontx-telemetry-dod-microfrontend-reporting-page-reference`.

**Verification**: Unit tests in `src/__tests__/denialIdentity.test.ts` change the path, record an event and assert the event's `caused_by_id`; then the tests reset the user, identify a different user, or deny and grant, record again and assert there is no `caused_by_id`, change the path again and assert the new page view is named. A test links two clients and resets in the first. A test has a connector reset the user while the connector receives the page view. Unit tests in `src/__tests__/clientEdges.test.ts` change the path while consent is denied and then grant, change the path inside a connector handler, and change the path while consent is unknown and then grant; the tests assert that the next record names no page view, the last delivered one, and the held one in turn.

**Implements**:
- `cpt-frontx-telemetry-algo-event-collection-plugin-setup`

**Touches**:
- Entities: `Record`, `Plugin`

## 6. Acceptance Criteria

- [x] A client created with only application name, version and endpoint collects and delivers enriched records, with every other option resolved to its documented default.
- [x] Importing the package and calling every client method in a process without `window` completes without error, queues and holds nothing, sets no timer, opens no channel, calls no connector and sends nothing, in a client with application connectors and in one without.
- [x] A second start on the same client is refused and reported, and no plugin is set up twice; a client destroyed and then started stays refused, whether or not it was started before.
- [x] A second teardown runs no teardown hook again, and an event logged after teardown is never sent.
- [x] An event logged from a teardown hook appears in the batch delivered by teardown.
- [x] A teardown hook that throws still leaves no visibility listener installed and the queue delivered, and teardown rethrows the hook's error.
- [x] An event whose enrichment hook tears the client down is never sent, and neither is an event logged while the final batch is being sent.
- [x] A record's identifier and trigger timestamp are SDK-assigned and survive a caller supplying those fields explicitly.
- [x] A record is fully enriched when the record enters the queue, and the events manager contains no reference to any context field by name.
- [x] Records logged in a burst are delivered as one batch on the debounce; the page becoming hidden and client teardown each force an immediate delivery.
- [x] With delivery suppressed, records are still built, enriched and drained from the queue, and no request is issued.
- [x] In the hoisting envelope, a field with the same value on every record of a multi-record batch appears once at batch level and on no record; the two omitted identity fields appear nowhere.
- [x] A session survives a page reload within the inactivity window and is replaced by a new identifier once that window elapses without scroll, key press (`keydown`) or click.
- [x] An activity burst produces one session write rather than one per event.
- [x] Registering a plugin under an existing name replaces the earlier plugin; a falsy entry is ignored; a plugin registered after start is never set up.
- [x] A History API path change produces a page view carrying the new path.
- [x] With a page key supplied by the application, a page view is recorded when the page key changes and carries the page key; a page key callback that fails breaks no navigation, and the path is used in place of the page key.
- [x] Tearing down one of two clients on a page leaves the other recording page views, and after both are torn down a path change writes no storage and produces no record.
- [x] A wrapper another tool installs on a history method after client start stays in place and keeps working after teardown.
- [x] After an identity reset, or a denial in a client with application connectors, no record names an earlier page view.
- [x] With navigation capture disabled, the navigation plugin is never registered: a path change produces no page view, the history methods are the browser's own, and no record carries a `caused_by_id`.
