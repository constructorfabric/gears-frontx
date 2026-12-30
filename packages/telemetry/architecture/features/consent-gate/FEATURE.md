---
description: Feature specification of the telemetry consent gate: the consent state and its two options, the effective state, the pending list and its scheduled release in portions, the immediate path, the pause, identify and identity reset under consent, the reset an identify of a different user implies, record generations, the data cap on records from declared calls, the start-time consent pass, the page-hide pass, the re-grant field removal, and the destroy drop.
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
  - [Application Identifies A Different User](#application-identifies-a-different-user)
  - [Connector Author Reads Consent And Identity Changes](#connector-author-reads-consent-and-identity-changes)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Effective Consent State](#effective-consent-state)
  - [Consent Rules Applied To A Frozen Copy](#consent-rules-applied-to-a-frozen-copy)
  - [Pending List Add And Evict](#pending-list-add-and-evict)
  - [Gate Operation Queue](#gate-operation-queue)
  - [Consent Change](#consent-change)
  - [Release In Portions](#release-in-portions)
  - [Delivery Open Between Connectors](#delivery-open-between-connectors)
  - [Page-Hide Pass](#page-hide-pass)
  - [Pause And Its End](#pause-and-its-end)
  - [Time A Denial Ended](#time-a-denial-ended)
  - [Stale Check Before A Call](#stale-check-before-a-call)
  - [Identity Through The Gate](#identity-through-the-gate)
  - [Identity Reset](#identity-reset)
  - [Identify Of A Different User](#identify-of-a-different-user)
  - [Start-Time Consent Pass](#start-time-consent-pass)
  - [Destroy Drop](#destroy-drop)
  - [Re-Grant Field Removal](#re-grant-field-removal)
  - [Generation](#generation)
  - [The Generation A Record Carries](#the-generation-a-record-carries)
  - [Declared-Call Data Cap](#declared-call-data-cap)
- [4. States (CDSL)](#4-states-cdsl)
  - [Consent State Machine](#consent-state-machine)
  - [Re-Grant Marker State Machine](#re-grant-marker-state-machine)
  - [Pause State Machine](#pause-state-machine)
  - [Release State Machine](#release-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [No Delivery Before A Grant](#no-delivery-before-a-grant)
  - [A Grant Releases What Waited, In Order](#a-grant-releases-what-waited-in-order)
  - [Unset Counts As Granted](#unset-counts-as-granted)
  - [The Collector Is Unchanged](#the-collector-is-unchanged)
  - [The Pending List Is Bounded](#the-pending-list-is-bounded)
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
  - [A Check Waits For The Running Operation](#a-check-waits-for-the-running-operation)
  - [One Operation At A Time](#one-operation-at-a-time)
  - [The Queue Drain Is Capped](#the-queue-drain-is-capped)
  - [Invalid Input And Non-Blocking Calls](#invalid-input-and-non-blocking-calls)
  - [Nothing Is Copied For A Dropped Record](#nothing-is-copied-for-a-dropped-record)
  - [The Time A Denial Ended Is Kept](#the-time-a-denial-ended-is-kept)
  - [A Grant Passes No Record Inside The Call](#a-grant-passes-no-record-inside-the-call)
  - [The Immediate Path](#the-immediate-path)
  - [A Denial Between Two Connectors](#a-denial-between-two-connectors)
  - [A Failed Read Pauses The Gate](#a-failed-read-pauses-the-gate)
  - [The Page-Hide Pass](#the-page-hide-pass)
  - [Records Of An Older Generation Are Never Passed](#records-of-an-older-generation-are-never-passed)
  - [The Random Walk Checks Generations](#the-random-walk-checks-generations)
  - [An Identify Of A Different User Is A Reset](#an-identify-of-a-different-user-is-a-reset)
  - [Declared Calls Carry At Most 2 KB Of Data](#declared-calls-carry-at-most-2-kb-of-data)
  - [The Random Walk Identifies Three Users](#the-random-walk-identifies-three-users)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-consent-gate` above carries this feature's identity instead.

### 1.1 Overview

Covers how the end user's consent decides what the application's connectors receive. A connector is an object the application writes for its own analytics backend. The application asks the user for consent and tells the client. The client stores the answer through the application's consent writer, as the consent-source feature defines. The consent gate then lets records and the user's identity through, keeps records in the pending list, or drops them. The consent rules are the pass-through step of the connector-delivery feature. This feature defines them, the consent state, the two consent options, the pending list and its release, the pause, the identity reset, the generation, the start-time consent pass and the page-hide pass. In a client with application connectors the gate also tells the identifier store the effective state, has it replace the session and device identifier on a reset, closes it on destroy, and has the client store a consent change or a reset made in this tab through the consent write, which announces the change or the reset after the write. The identifier-storage feature says what the store does, the consent-source feature says what the client reads and writes, and the tab-sync feature says what tab sync does.

A few terms used throughout:
- The consent state is one value, `TelemetryConsentState`: `'unknown'`, `'granted'` or `'denied'`. The consent state starts as unknown.
- The effective state is the set state, except that unknown counts as granted when the option `unsetCountsAsGranted` is on. Every rule below reads the effective state. With that option on, the gate has no unknown state and keeps nothing waiting for an answer.
- A locked gate is the gate of a client with application connectors that has no consent source, no consent writer, no Web Locks API in its browser, or a read at start that returns a valid state without both markers. Its effective state is denied whatever the application sets and whatever `unsetCountsAsGranted` says, so its connectors receive the denied state once from the start pass, and after that no record, no identity change and no consent change. A locked gate shows no start-pass hint. The consent-source feature defines the lock. A locked gate is not the closed gate of the destroy drop: a locked gate applies every rule below, and only its effective state differs.
- The pending list is the gate's one ordered list of frozen record copies that wait to pass, in arrival order. Records wait in the pending list while consent is unknown, when holding is on; behind other pending records while records are pending; and while a consent write of this tab is outstanding. Its shell limit holds up to 1000 of the shell's own records. The microfrontend-reporting feature attaches a second limit to the pending list, the microfrontend limit of 500 records, for records the receiver marks as microfrontend records. Each limit drops its own oldest record, also while a release runs. The pending list lives in memory only. A held identity is the identity the application supplied while consent was unknown. The held identity waits beside the pending list. A reset leaves no cleared identity held: the reset passes the cleared identity change at once. A kept identity is the latest identity the application supplied before the client started.
- A release passes the pending list to dispatch in portions of at most 100 records, each portion in a later browser task, `cpt-frontx-telemetry-algo-consent-gate-release`. The gate schedules a portion by posting a message on a `MessageChannel` the gate opens at start and closes on destroy, or, where `MessageChannel` is missing, by a timer of 0 ms, which still runs the portion in a later task. One release runs at a time. The client runs the consent check before each portion.
- The immediate path is the pass of a record to dispatch at once, in the caller's stack. A record takes the immediate path only when the effective state is granted, the gate is not paused, nothing is pending, no gate operation is running and no consent write of this tab is outstanding.
- The pause is the gate's state after a read of the consent source fails, `cpt-frontx-telemetry-algo-consent-gate-pause`. During the pause the pending list and the kept identity stay as they are, except that a denial or a reset the application asks for empties the list and drops the kept identity, records that arrive are dropped, and connectors have been told unknown. A failing source never ends in a grant.
- The page-hide pass is the one pass over the pending list the gate runs when the page becomes hidden, on pagehide and inside destroy, before connectors are asked to flush, `cpt-frontx-telemetry-algo-consent-gate-page-hide-pass`.
- Delivery is open for a record while no call a connector handler made asks for a consent change that ends the grant (to denied, or to unknown unless unknown counts as granted), resets the identity or identifies a different user. Dispatch asks after each record handler returns, `cpt-frontx-telemetry-algo-consent-gate-delivery-open`.
- The consent check and the consent write are the client's, as the consent-source feature defines them. A consent write of this tab is outstanding from the call that asks for the write until the write has finished, whether the write stored the change or failed.
- An incomplete snapshot is a read of the consent source whose `state` is one of the three values and whose `revocation` or `reset` marker is not a string. At the read at start an incomplete snapshot locks the gate; after start an incomplete snapshot counts as a failed read, which pauses the gate.
- An unsaved change is a change of this tab whose consent write has not succeeded. A later successful consent check writes the unsaved change again, ahead of any write asked for later, unless a later own change of the same kind has superseded the unsaved change.
- The tab-set state is the last state the application set in this tab through `setConsent` after start. The tab-set state equals the set state, except during a pause, where a grant or unknown is kept only as the tab-set state until the pause ends. The effective-state algorithm reads the set state, never the tab-set state.
- The write line is the first-in, first-out queue of this tab's consent writes, run one after the other in call order.
- While destroy runs its consent check and its page-hide pass, the client counts as closing, from before that check until the pass has ended: a denial or a reset the check finds is applied, and the rules that stop delivery for a destroyed client apply only after that pass has ended.
- The generation is a number the gate keeps, an integer from 0, `cpt-frontx-telemetry-algo-consent-gate-generation`. The gate takes the generation from one counter the page keeps for all its clients, when the client is created and each time a new generation starts, so no two clients of one page load share a generation. A reset the gate applies and a denial the gate applies each start a new generation: the gate takes the counter's next number, higher than the number before, and the pending list is emptied. A reset the gate applies is the application's own `resetIdentity()`, the reset a different-user identify implies, or a reset the consent check or the consent write found. A denial the gate applies is a change of the effective state to denied, whoever found it: set in this tab, also during a pause, or a denial the consent check or the consent write finds this tab missed. A denial that leaves the effective state as it is, the state the read at start gives, a grant, unknown, a pause and its end start none. The gate and its generation exist in every client, one without application connectors included, so `resetIdentity()` starts a generation there too. In a client without application connectors consent does not govern the collector, so a denial there starts no generation. A record carries the generation the record was made in, beside the record and outside its fields, as `cpt-frontx-telemetry-algo-consent-gate-record-generation` defines. A record made before start is kept from connectors, so its generation is never compared. A record whose generation is not the current one is of an older generation: the gate drops such a record wherever the gate finds the record and never passes the record, with the next user's identity or without one, as [ADR/0004](../../ADR/0004-record-generations.md) decides.
- The known user is the identifier the shipped user-info path stamps at the moment an `identify` call is made, before that call stamps anything. `identify` sets the known user at the call and a reset clears the known user at the call, whether the reset is the application's own, a reset a different-user identify implies, or a reset the consent check or the consent write found from another tab. A denial, direct or missed, a pause and the end of a pause leave the known user unchanged: the shipped path keeps stamping the known user, and the re-grant field removal keeps the user fields off records until an identity is passed again. The user-info manager keeps the known user in memory only, so after a page load the client knows no user until the application calls `identify`. Before start, during a pause, in a locked gate and in a client without application connectors the known user is set and cleared in the same way, because the stamp changes at the call and is never queued. An `identify` that waits behind a running gate operation, or that a connector handler or the consent source makes, is compared with the known user at the call, which already reflects every earlier call, queued or not. Two identifiers are the same user when the two are strictly equal, so the number `1` and the string `'1'` are different users. The shell stamps the known user on a microfrontend record when the shell's receiver takes the entry, not when the reporter made the entry: a record a microfrontend made while no user was known, handed over after an `identify` that is no reset, carries that user within the same generation.
- A different-user identify is an `identify(id)` call made while a user is known, with an `id` that is not the known user. Such a call counts as the application's own `resetIdentity()` followed by `identify(id)`, `cpt-frontx-telemetry-algo-consent-gate-different-user`. An `identify` while no user is known, the first one after a page load or after a reset included, and an `identify` of the known user again, are not resets.
- A declared call is a recording call on a surface this design adds: the typed record call, the interaction recorders, a flow tracker in the shell, error capture, the error-capture window listeners included, and the microfrontend receiver's record path. The shipped `logEvent`, a plugin's event logger and the shipped automatic capture are not declared calls. The declared-call mark is a flag the events manager keeps beside a record made through a declared call, outside the record's fields, as the events manager keeps the generation; no plugin, hook, collector or connector sees the mark.
- The data cap is 2048 bytes for the data of a record with the declared-call mark, serialized as JSON and measured in UTF-8 bytes, `cpt-frontx-telemetry-algo-consent-gate-data-cap`. The data cap is the cap the microfrontend receiver applies to an entry, applied again by the gate to every record from a declared call, the shell's own included.
- The denied-end time is the time, on the page's monotonic clock as milliseconds since the epoch (`performance.timeOrigin + performance.now()`, rounded to a whole millisecond), at which the gate last began to take records after a time whose records it drops for good: the start pass of a gate that is not locked; a change of the effective state from denied to granted, or to unknown with holding on; and, with holding off, a change of the effective state from unknown to granted. The gate has none before the first of these. With `unsetCountsAsGranted` on there is no unknown state, so records made while the state is unset are not dropped. The denied-end time is not part of the public API.
- A pause period is the time from the start of a pause to the pause's end, both on the clock of the denied-end time. The gate keeps the pause periods that ended after the denied-end time, at most 100; past 100, the end of the oldest period becomes the denied-end time and the gate removes that period. A pause keeps the pending list, so a pause period covers only the records made during the pause, while the denied-end time covers every record made before that time.
- The microfrontend receiver asks the gate, through the gate's internal accessor, whether a reported record was produced at or before the denied-end time, or within a pause period with both edges included, and drops such a record. So a record a microfrontend made while the shell dropped its own records reaches no connector, however long the record waited in a reporter's buffer. A record produced in the same millisecond as an edge can have been made on either side of the edge, and is dropped.
- A frozen copy is the JSON-like deep copy of a record, locked against change, that the connector-delivery stage makes. Connector dispatch is the part that calls every connector's handlers.
- The user fields are the top-level record keys `context_user_id`, `context_user_distinct_id`, `context_user_email`, `context_user_username`, `context_user_first_name` and `context_user_last_name`. The key `context_user_data` is not one of the user fields.
- A development notice is a console message that only the development build shows.
- A client with application connectors is a client created with at least one connector the application supplies. The shipped collector is not an application connector.

The consent options live under one configuration option, `consent`. Besides the consent source and the consent writer, which the consent-source feature defines, `consent` has two optional settings:
- `unsetCountsAsGranted`, default `false`: an unknown state, whether it was never set or was set to unknown, counts as granted. The option is on only when its value is exactly `true`.
- `holdWhileUnknown`, default `true`: records made while the effective state is unknown wait in the pending list. With `false`, those records are dropped, and a change to unknown empties the list. The option is off only when its value is exactly `false`.

The client has two methods for this feature, `setConsent(state)` and `resetIdentity()`. The shipped `identify(id)` goes through the gate as well. A connector's consent handler, `onConsentChange(state: TelemetryConsentState)`, receives a `TelemetryConsentState`.

When a connector handler runs. A consent call passes the consent change and any held identity inside the call, and passes no record. After start, a reset passes the cleared identity change inside the call, whatever the consent state, except in a locked gate, which passes the connector nothing. A reset before start passes nothing to connectors, at the call or at the start pass. A record handler runs inside the recording call on the immediate path, and in a later task when the record was pending. The package promises neither, as [ADR/0002](../../ADR/0002-scheduled-release-of-pending-records.md) decides.

Out of scope, and touched only where a step meets one of these:
- The collector path. The gate applies only to connectors the application supplies. The shipped collector delivery is unchanged, including for an application that sets no consent.
- The microfrontend reporter and receiver. A microfrontend has no path to consent or identity. The microfrontend-reporting feature owns the receiver and the microfrontend limit of 500 records, which attaches to this feature's pending-list algorithm, `cpt-frontx-telemetry-algo-consent-gate-hold`. The microfrontend-reporting feature also owns the receiver's microfrontend mark, the gate's development notice for a microfrontend record dropped because the microfrontend limit is full, the receiver's request for another page-hide pass after a payload handled while the page is hidden, and the part of the start notice of step `inst-sp-hint-notice` that names both limits. The microfrontend limit never displaces the shell's records. A record without the receiver's mark is the shell's own. The receiver's drop of a record produced at or before the denied-end time, or within a pause period, belongs to the microfrontend-reporting feature too; this feature only keeps the times and answers the receiver through the internal accessor.
- Where the session and device identifiers are kept: the mode, the removal of the stored keys, their replacement on a reset and what the store does during a pause belong to the identifier-storage feature. The gate only calls the store.
- Reading and storing the consent answer, the markers, the consent check, the backup check and the locked gate. The consent-source feature defines all of these; the gate takes what the check applies.
- Flow attempts. A flow tracker in the shell reads the generation through the client on every call, and an attempt started in an earlier generation ends with no record. That is owned by `cpt-frontx-telemetry-featstatus-flow-events`.
- The generation and the page reference a microfrontend record carries, which its reporter stamps from the shell's report context, the client's `reportContext()`, and the receiver's drop of an entry of an older generation. These are owned by `cpt-frontx-telemetry-featstatus-microfrontend-reporting`. Here a microfrontend record reaches the gate with the generation its reporter stamped, and the gate applies the same rules to that record.
- The `onIdentityCleared` callback after a denial or a reset that did not come from a call in this tab. The consent-source feature defines the callback beside the consent check and the consent write that find such a change.
- The duties a connector has on a denial, on a cleared identity and on unknown. The connector contract states these duties, and the connector-delivery feature owns that contract's text.
- Measurements. Nothing calls a connector's handler for a measurement.
- Asking for consent. The application asks.
- The other open tabs: the channel and the messages belong to the tab-sync feature. The gate only applies what the client's consent check applies.

Not applicable to this feature:
- Authentication, authorization and audit: the gate decides only what reaches connectors in the browser. No credential passes through the gate, and nothing is audited.
- User interface and accessibility: the feature has no user interface. Asking the end user is the application's.
- Rollout and rollback: the gate applies only in a client with application connectors, and a client without them delivers as shipped, so there is nothing to switch on in stages.
- Sending: the gate passes records to connectors and sends nothing itself; each connector sends to its own backend.
- Persistence: the gate keeps the pending list, the generation and the held and kept identity in memory only, and stores nothing. The identifier store and the consent write own what is stored.
- Performance: a record costs one effective-state read, one generation comparison, one copy, one serialization of the record's data when the record comes from a declared call, and at most one dispatch call per connector on the immediate path; a release passes at most 100 records in one task, and the pending list holds at most 1000 shell records and 500 microfrontend records.
- Compliance: no record and no set identity reaches a connector while consent is not effectively granted, during a pause, or in a locked gate. No record made before a reset or an applied denial reaches a connector after that reset or denial.

### 1.2 Purpose

Realizes the consent and identity requirements, and the consent half of the sequence `cpt-frontx-telemetry-seq-connector-delivery-under-consent`. No connector may receive a record, or an identifier, that the user has not allowed. A user who has not answered yet loses nothing the application wants to keep: records wait, up to a bound, until the answer arrives, and a grant releases them in portions that never stall the page. A denial stops delivery at once, also between two connectors of one record. A record made before a reset or a denial never reaches a connector after that reset or denial, so one user's records never pass under the next user's identity. A consent answer that cannot be read never sends what the user did not allow.

The consent rules of this feature are step `inst-pass-at-once` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`. This feature attaches at the start attach point, between `inst-open-dispatch` and `inst-install-page-listeners` of `cpt-frontx-telemetry-algo-connector-delivery-start`, and at the destroy attach point, between `inst-close-dispatch` and `inst-remove-page-listeners` of `cpt-frontx-telemetry-algo-connector-delivery-destroy`. The page-hide pass runs before `inst-flush-on-hidden` and `inst-flush-on-pagehide` of `cpt-frontx-telemetry-algo-connector-delivery-page-flush`, and inside destroy before `inst-destroy-flush`, after tab sync has closed its channel and the client has stopped its backup check. Dispatch asks the gate whether delivery is still open after `inst-call-record-handler` of `cpt-frontx-telemetry-algo-connector-delivery-dispatch-record`, before the next connector. In the connector-delivery feature, the pass-at-once step is these consent rules, and the copy step of the pass-through algorithm runs inside these consent rules.

**Requirements**: `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-fr-identity-consent`, `cpt-frontx-telemetry-fr-connectors`, `cpt-frontx-telemetry-fr-mfe-no-loss-on-removal`, `cpt-frontx-telemetry-nfr-non-blocking-emission`

**Principles**: `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-sdk-owned-identity`, `cpt-frontx-telemetry-principle-recording-never-fails-caller`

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
- **Design**: [DESIGN.md](../../DESIGN.md), the consent gate and connector dispatch components and the sequence `cpt-frontx-telemetry-seq-connector-delivery-under-consent`
- **ADR**: [ADR/0001-declared-capture-connector-delivery.md](../../ADR/0001-declared-capture-connector-delivery.md), [ADR/0002-scheduled-release-of-pending-records.md](../../ADR/0002-scheduled-release-of-pending-records.md), [ADR/0004-record-generations.md](../../ADR/0004-record-generations.md), [ADR/0005-unreadable-consent-answer-pauses.md](../../ADR/0005-unreadable-consent-answer-pauses.md)
- **Dependencies**: The connector-delivery feature: its pass-through step is this feature's consent rules, and this feature attaches at its named points in start, page flush, record dispatch and destroy. Its frozen copy, its record dispatch and its signal dispatch are used as they are, and its record hand-off carries each record's generation beside the record to the gate's stage. The flow-events feature: a flow tracker in the shell reads the generation through the client. The event-collection feature: `identify` stamps through the user-info manager as shipped, and the user-info manager's `clear` removes that stamp on a reset. The identifier-storage feature: in a client with application connectors the gate calls its store at start, at every consent change, on a reset, at the start and end of a pause and at destroy, and that feature defines what the store does. The consent-source feature: that feature gives the gate the state read at start, runs the consent check before each portion, before the page-hide pass and before a stale immediate record, stores every change through the consent write and decides the lock. The tab-sync feature: tab sync announces a change after the consent write. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

### Application Sets Consent

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-gate-set-consent`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- The application creates the client with the default options. Records made before the user answers wait in the pending list. When the application calls `setConsent('granted')`, connectors receive the consent change and the identity if one was held inside the call. The call schedules a release and returns. The pending records then reach connectors in portions of at most 100, each in a later task, in the order they arrived at the gate.
- A record made while records are pending goes behind the pending records. A record made while consent is granted and nothing is pending passes at once, inside the recording call.
- The application calls `setConsent('denied')`. A new generation starts, which empties the pending list. Connectors receive the consent change, the held identity is dropped, and later records are dropped. A release that was running stops. A record made before the denial is never passed, also after a later grant.
- The application sets `unsetCountsAsGranted` on. Records and identity reach connectors at once and nothing waits for an answer.
- The application sets `holdWhileUnknown` off. Records made before an answer are dropped. A grant then passes the consent change and any held identity, but none of the records made before the answer.
- The page becomes hidden while records are pending under a grant. The gate passes them in one page-hide pass in that task, before connectors are asked to flush.

**Error Scenarios**:
- The application sets a state that gives the same effective state again: nothing reaches any connector; the call is still written.
- The application calls `setConsent` after destroy, or from a connector's flush or shutdown handler while destroy runs: the call is ignored.
- The application calls `setConsent` with a value that is not one of the three states: nothing changes, nothing is passed, nothing is written, and the shipped logger reports an error.
- A connector handler calls `setConsent` while the gate is dispatching to that handler: the call waits and runs right after the running gate operation, so every connector sees the same order of consent changes. A denial the handler asks for, or unknown unless unknown counts as granted, ends the operation at once, also between two connectors of one record. The call is written and not announced.
- The application calls `setConsent` before start: the state is kept, and nothing reaches connectors until the consent start pass. In a client with application connectors the read at start replaces that state, or the client starts paused or locked, and the call is neither written nor announced, as the consent-source feature defines.
- The gate is paused: a denial takes effect at once, and a grant or unknown takes effect when the pause ends.

**Steps**:
1. [x] - `p1` - Developer creates the client, optionally supplying the `consent` option with `unsetCountsAsGranted` and `holdWhileUnknown` - `inst-set-create-client`
2. [x] - `p1` - System starts the gate with consent unknown and the two settings fixed, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` for every later read - `inst-set-init-gate`
3. [x] - `p1` - Developer starts the client; system makes the start-time pass of the effective state, using `cpt-frontx-telemetry-algo-consent-gate-start-pass` - `inst-set-start-client`
4. [x] - `p1` - Application records events; system applies the consent rules to each frozen copy, using `cpt-frontx-telemetry-algo-consent-gate-apply-rules` - `inst-set-record-events`
5. [x] - `p1` - Application asks the end user and learns the answer; the package does not ask for the answer - `inst-set-ask-user`
6. [x] - `p1` - **IF** `window` is undefined when the application calls `setConsent`, **RETURN** before the state is checked or queued, so no state is kept or stored, nothing is announced and nothing is logged - `inst-set-no-window`
7. [x] - `p1` - Application calls `setConsent(state)` with the answer; system runs the call through `cpt-frontx-telemetry-algo-consent-gate-operation-queue`, which runs `cpt-frontx-telemetry-algo-consent-gate-consent-change` - `inst-set-call-set-consent`
8. [x] - `p1` - **IF** the change is a grant, the pending records reach connectors after the call, in portions in later tasks, using `cpt-frontx-telemetry-algo-consent-gate-release` - `inst-set-release`
9. [x] - `p1` - The client stores the answer through the consent write, a denial first at the call, before the write asks for its lock, and after the write under the lock tab sync announces the change, as the consent-source feature defines - `inst-set-write`
10. [x] - `p1` - **RETURN** nothing awaitable; connectors that have a consent handler have received any change - `inst-set-return`

### Application Identifies And Resets The User

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-gate-identify-reset`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- While consent is granted, `identify(id)` passes an identity change to connectors.
- `resetIdentity()` starts a new generation, which empties the pending list, and drops any held identity. After start the reset passes a cleared identity change to connectors inside the call, whatever the consent state and also while the gate is paused. Before start the reset passes nothing, at the call or at the start pass. A record made before the reset is never passed, with the next user's identity or without one.
- In a client with application connectors, `resetIdentity()` also has the identifier store replace the session and the device identifier, whatever the consent state, and the client stores a new reset marker through the consent write, at the call and then under the lock, after which then announces the reset.
- While consent is unknown, `identify(id)` holds the identity, and a later call replaces the held one. A grant passes the held identity after the consent change.
- After a denial and a new grant, no record passed to connectors carries a user field until the application identifies the user again and the gate has passed that identity.

**Error Scenarios**:
- While consent is denied, `identify(id)` passes nothing and holds nothing.
- The gate is locked: `resetIdentity()` clears the stamped identifier and passes nothing to connectors.
- A connector throws on the identity change: the error is caught by dispatch, as for any signal, and nothing reaches the application.
- A call after destroy: nothing is kept, held or passed.
- A call made from a connector handler while the gate is dispatching to that handler waits and runs right after the running gate operation. A reset the handler asks for ends the operation at once, also between two connectors of one record.

**Steps**:
1. [x] - `p1` - **IF** `window` is undefined when the application calls `identify` or `resetIdentity`, **RETURN** what the call always returns before the stamp and the queue, so no identity is stamped, kept, held or announced, no reset is kept or stored, and no flow attempt ends - `inst-idr-no-window`
2. [x] - `p1` - Application calls `identify(id)`; the client stamps the identifier through the user-info manager as shipped - `inst-idr-identify-stamp`
3. [x] - `p1` - System runs `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate` for that identifier, through `cpt-frontx-telemetry-algo-consent-gate-operation-queue`. The stamping is not queued; only the gate's rules are - `inst-idr-identify-gate`
4. [x] - `p1` - Application calls `resetIdentity()`; system runs `cpt-frontx-telemetry-algo-consent-gate-identity-reset` through `cpt-frontx-telemetry-algo-consent-gate-operation-queue` - `inst-idr-reset`
5. [x] - `p1` - In a client with application connectors whose gate is not locked, the client stores the reset marker the call made through the consent write, first at the call, before the write asks for its lock, as the consent-source feature defines - `inst-idr-reset-write`
6. [x] - `p1` - **RETURN** the client from `identify`, as shipped, and nothing from `resetIdentity` that can be awaited - `inst-idr-return`

### Application Identifies A Different User

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-gate-different-user`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- User A signs out and user B signs in, and the application calls `identify('b')` without calling `resetIdentity()` first. The client knows `'a'`, so the call counts as a reset followed by the identify. The development build shows one notice. A new generation starts, which empties the pending list and ends an open flow attempt. Connectors receive the cleared identity change, and then `'b'` as the consent state allows. No record made while `'a'` was the known user reaches a connector after the call: not a record that waits in the pending list, not a record a microfrontend's reporter still holds, and not a record of a flow attempt started before the call.
- In a client with application connectors whose gate is not locked, the identifier store replaces the session and the device identifier and stays unsettled until the reset is stored. The client stores a new reset marker through the consent write, and tab sync announces a reset after the write, as for `resetIdentity()`.
- The application calls `identify('a')` after anonymous use, or calls `identify('a')` again while `'a'` is the known user. Nothing is reset, no generation starts, no notice is shown and nothing is written.
- The page loads again. The client knows no user, so the first `identify` is not a reset, whatever user the page load before identified.
- The application's `onIdentityCleared` callback, after a reset from another tab, calls `identify('b')`. The reset cleared the known user, so the call is not a reset and passes `'b'` as the consent state allows.

**Error Scenarios**:
- The call is made before start: the implied reset starts a generation, clears the kept identity and passes nothing; that reset joins the resets called before start, which give one write after the start pass. `'b'` is kept for the start pass.
- The call is made while the gate is paused: the implied reset takes effect at once and in full, as a reset during a pause does, and `'b'` is kept until the pause ends.
- The gate is locked: the stamp moves to `'b'`, a generation starts and the identifier store makes a new pair in memory. Nothing reaches connectors after the start pass, and nothing is written or announced.
- The client has no application connector: the stamp moves to `'b'` and a generation starts, which ends an open flow attempt and clears the page reference. The collector queue keeps the records already in the queue, as for `resetIdentity()` in such a client.
- A connector handler makes the call, or the call waits behind a running gate operation: the stamp moves at the call, and the reset and then the identify run right after the running operation. The waiting reset closes delivery at once. A reset a handler asked for is stored and not announced.
- The call is made after destroy: the call is ignored, as any call after destroy.

**Steps**:
1. [x] - `p1` - Application calls `identify(id)` while a user is known and `id` is not that user - `inst-du-call`
2. [x] - `p1` - System runs `cpt-frontx-telemetry-algo-consent-gate-different-user`, which clears the stamp, stamps `id`, and runs a reset and then the identity rules for `id` through `cpt-frontx-telemetry-algo-consent-gate-operation-queue` - `inst-du-run`
3. [x] - `p1` - In a client with application connectors whose gate is not locked, the client stores the implied reset through the consent write, first at the call, as for `resetIdentity()`, and tab sync announces a reset after the write unless a connector handler made the call, as the consent-source and tab-sync features define - `inst-du-write`
4. [x] - `p1` - **RETURN** the client from `identify`, as shipped - `inst-du-return`

### Connector Author Reads Consent And Identity Changes

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-gate-connector-reads`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- The connector's consent handler receives the effective state once at client start, then again on every change of the effective state, and always as one of the three values of `TelemetryConsentState`. During a pause the handler receives unknown once.
- The connector's identity handler receives an identity set only while consent is granted, and an identity cleared on every reset the gate applies after start, whatever the consent state, except in a locked gate.
- The connector's record handler runs inside the recording call when the record passes at once, and in a later task when the record was pending. The connector relies on neither.
- A connector that has no consent handler or no identity handler is skipped for that signal only.

**Error Scenarios**:
- The connector's handler throws or returns a rejected promise: dispatch contains it, as for every signal, and the other connectors still receive the signal.
- The connector's record handler asks for a denial: the record goes to no further connector, and nothing is replayed.

**Steps**:
1. [x] - `p1` - Connector author writes a consent handler that takes a `TelemetryConsentState` and an identity handler, each only if the backend needs that handler - `inst-cr-write-handlers`
2. [x] - `p1` - At client start, dispatch calls the consent handler with the effective state, using `cpt-frontx-telemetry-algo-consent-gate-start-pass` - `inst-cr-start-call`
3. [x] - `p1` - On a change of the effective state, dispatch calls the consent handler with the new effective state before any identity change or pending record, using `cpt-frontx-telemetry-algo-consent-gate-consent-change` - `inst-cr-change-call`
4. [x] - `p1` - **IF** the new state is granted - `inst-cr-check-granted`
   1. [x] - `p1` - Connector learns that records may now be sent, so the connector may start the connector's own sending after the consent change and the identity - `inst-cr-may-send`
5. [x] - `p1` - **ELSE IF** the new state is denied - `inst-cr-check-denied`
   1. [x] - `p1` - Connector learns that sending must stop; the connector clears whatever it holds for its backend, since the package cannot reach into the connector - `inst-cr-must-stop`
6. [x] - `p1` - On every reset the gate applies after start, dispatch calls the identity handler with a cleared identity inside the operation that applies the reset, whatever the consent state and also while the gate is paused, using `cpt-frontx-telemetry-algo-consent-gate-identity-reset`. In a locked gate dispatch calls the identity handler for no reset - `inst-cr-cleared-call`
7. [x] - `p1` - Dispatch calls the record handler inside the recording call on the immediate path, or in a later task in a release portion or the page-hide pass; the package promises neither - `inst-cr-no-promise`
8. [x] - `p1` - **RETURN** nothing; a connector handler may call `setConsent`, `identify` and `resetIdentity`, and those calls are queued and run after the running gate step - `inst-cr-return`

## 3. Processes / Business Logic (CDSL)

### Effective Consent State

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-effective-state`

A locked gate comes first. Its effective state is denied whatever state is set and whatever `unsetCountsAsGranted` says. The steps below then do not run. `cpt-frontx-telemetry-algo-consent-source-lock` defines the lock and that read. The pause does not change this read; `cpt-frontx-telemetry-algo-consent-gate-pause` says what the gate does while paused.

**Input**: The set consent state and the setting `unsetCountsAsGranted`, for a gate that is not locked

**Output**: The effective state: `'granted'`, `'denied'` or `'unknown'`

**Steps**:
1. [x] - `p1` - **IF** the set state is granted or denied, **RETURN** the set state - `inst-eff-return-set`
2. [x] - `p1` - **IF** the set state is unknown and `unsetCountsAsGranted` is on, **RETURN** granted. This covers a state that was never set and a state that was set to unknown - `inst-eff-unset-granted`
3. [x] - `p1` - **RETURN** unknown - `inst-eff-return-unknown`

### Consent Rules Applied To A Frozen Copy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-apply-rules`

This algorithm is step `inst-pass-at-once` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through`. The skip where no connector has a record handler stays as the first step there. The copy step of that algorithm, `inst-deep-copy` with its failure path, runs inside this algorithm, only for a record that will be passed or kept pending. The failure path is unchanged: the failure goes through the shipped logger and nothing reaches connectors.

**Input**: One enriched record handed toward connectors, after the skip step, with the generation the record carries beside the record and, for a microfrontend record, its microfrontend mark. The gate's stage takes both beside the record, as `cpt-frontx-telemetry-algo-consent-gate-record-generation` defines

**Output**: A frozen copy passed to dispatch on the immediate path, added to the pending list, or nothing, with the record dropped; and whether the record was dropped

**Steps**:
1. [x] - `p1` - **IF** the gate is closed, **RETURN** dropped at once; nothing is copied, held or passed. The gate closes when the destroy drop runs, after dispatch closes, so a record a plugin's destroy hook logs during teardown is still handled by the rules below; dispatch itself drops anything after dispatch closes - `inst-rules-check-closed`
2. [x] - `p1` - Read the effective state, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` - `inst-rules-read-state`
3. [x] - `p1` - **IF** that state is granted, the gate is not paused, nothing is pending, no gate operation is running, no consent write of this tab is outstanding, and the time of the last consent check is more than one second ago on the monotonic clock, have the client run the consent check first, using `cpt-frontx-telemetry-algo-consent-source-check`, and read the effective state again, so the record goes on under what the check leaves. A check that read nothing, failed or threw keeps the record off the immediate path: a failed read has paused the gate, which drops the record, and otherwise the record joins the pending list - `inst-rules-stale-check`
4. [x] - `p1` - **IF** the generation the record carries is not the current generation, read using `cpt-frontx-telemetry-algo-consent-gate-generation`, drop the record without copying it, and **RETURN** dropped. This step runs after the check above, so a record made before a reset or a denial that check applied is dropped too. **ELSE** go on with the record - `inst-rules-check-generation`
5. [x] - `p1` - **IF** the gate is paused, drop the record without copying it, and **RETURN** dropped. The pending list stays as it is - `inst-rules-check-paused`
6. [x] - `p1` - **IF** the effective state is denied, or unknown with `holdWhileUnknown` off - `inst-rules-check-drop`
   1. [x] - `p1` - Drop the record without copying or stripping it, so no copy failure is reported for a dropped record - `inst-rules-drop`
   2. [x] - `p1` - **RETURN** dropped - `inst-rules-return-dropped`
7. [x] - `p1` - Make the frozen copy, as `inst-deep-copy` of `cpt-frontx-telemetry-algo-connector-delivery-gate-pass-through` says. **IF** the copy fails, take that algorithm's failure path and **RETURN** dropped - `inst-rules-copy`
8. [x] - `p1` - On receipt, remove the user fields from the copy where the re-grant marker is raised, using `cpt-frontx-telemetry-algo-consent-gate-regrant-removal`. This step runs before the branches below, so a copy that then waits in the pending list keeps that decision - `inst-rules-strip`
9. [x] - `p1` - **IF** the effective state is granted - `inst-rules-check-granted`
   1. [x] - `p1` - **IF** nothing is pending, no gate operation is running and no consent write of this tab is outstanding, pass the copy to dispatch at once, in the caller's stack, as one gate operation, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-record`. This is the immediate path - `inst-rules-pass`
   2. [x] - `p1` - **ELSE** add the copy to the end of the pending list, behind the records there, using `cpt-frontx-telemetry-algo-consent-gate-hold`, and have a release scheduled, using `cpt-frontx-telemetry-algo-consent-gate-release`: at once when no gate operation is running, or when the running operation ends, if records are pending, the effective state is granted and no consent write of this tab is outstanding. A write that is outstanding schedules the release when the write finishes - `inst-rules-pending-behind`
10. [x] - `p1` - **ELSE** the effective state is unknown with holding on - `inst-rules-check-hold`
   1. [x] - `p1` - Put the copy in the pending list, using `cpt-frontx-telemetry-algo-consent-gate-hold` - `inst-rules-hold`
11. [x] - `p1` - **RETURN** not dropped; the gate keeps no reference to a record it passed or dropped - `inst-rules-return`

### Pending List Add And Evict

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-hold`

The shell limit counts only the shell's own records. Each limit drops its own oldest record, also while a release runs, because a portion takes a record off the list before the portion passes that record.

**Input**: One frozen copy to add to the pending list, with the generation the record carries and, for a microfrontend record, its microfrontend mark

**Output**: The copy at the end of the pending list; at most 1000 shell records pending within the shell limit, the oldest dropped first

**Steps**:
1. [x] - `p1` - **IF** the shell limit is full, with 1000 shell records already pending - `inst-hold-check-full`
   1. [x] - `p1` - Drop the oldest pending shell record - `inst-hold-evict-oldest`
   2. [x] - `p1` - **IF** the build is the development build and no such notice has been shown yet - `inst-hold-check-notice`
      1. [x] - `p1` - Show one development notice that says the limit of 1000 records is full and the oldest records waiting for connectors are being dropped - `inst-hold-notice`
2. [x] - `p1` - Add the copy at the end of the pending list, with the generation the record carries kept beside the copy inside the gate, so the list keeps the records in the order they arrived at the gate and a release portion can compare each one's generation - `inst-hold-add`
3. [x] - `p1` - **RETURN** nothing; the production build shows no notice - `inst-hold-return`

### Gate Operation Queue

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-operation-queue`

The gate runs one operation at a time. Its operations are a consent call, an identity call, the start pass, a change the consent check applies, passing one record on the immediate path, a release portion and the page-hide pass, the one inside destroy included. A connector handler that the gate is dispatching to can call back into the client, for example `setConsent`. Such a call must not run in the middle of an operation, or connectors would see consent changes in different orders.

**Input**: A call to `setConsent`, `identify` or `resetIdentity`; or a consent check, a page-hide pass or a destroy a connector handler asks for. A consent check, and the steps of a consent write after its lock, are each one gate operation of their own: what they apply, a missed reset, a missed denial or a state read, runs at once as part of that operation and never waits in the queue

**Output**: The call run now, or queued and run in arrival order right after the outermost gate operation ends; the first error any of these calls threw, rethrown to the outermost caller once the queue is empty

**Steps**:
1. [x] - `p1` - Run the part of the call that is not a gate rule at once: the shipped stamping of `identify` and the clearing of the stamp for `resetIdentity`. These do not reach connectors and are not queued - `inst-q-run-stamp`
2. [x] - `p1` - **IF** a gate operation is running - `inst-q-check-busy`
   1. [x] - `p1` - **IF** the running operation is a consent check or the steps of a consent write, and that check or write itself makes the call, or the consent source makes the call while the check reads the source, run the call at once as part of the operation; a call of the source that finds older calls waiting is the latest of them and waits behind them. **ELSE** go on to the steps below. A call made after a connector handler called destroy during this operation, and before destroy's own steps run, is ignored. While those steps close the client, from their consent check until their last pass has ended, a grant, an unknown and an `identify` asked for are ignored, the reset an `identify` of another user implies included, and a denial and a reset wait as any call does - `inst-q-own-steps`
   2. [x] - `p1` - **IF** what is asked for is a consent check, a page-hide pass with its flush request, or a destroy, keep the request until the running operation has ended, and **RETURN** nothing. Several requests collapse into one: a pass covers a check, and a destroy, whose last pass reads and flushes, covers both. A client that is destroyed keeps no check and no pass. A check the consent source or the consent writer asks for while the source or the writer runs is neither kept nor made. A page-hide pass the consent source asks for while a consent check reads the source is kept as one a connector handler asks for, and so is one the source or the writer asks for while a denial or a reset is stored at its call; when that check is the check of a page-hide pass, the page hide is part of that pass, whose flush request follows, so a source that hides the page in every read comes to rest. Inside the lock of a consent write no gate operation runs and no call waits: a pass the source or the writer asks for there passes nothing and requests the flush at once, also when that write then finds a denial or a reset of another tab - `inst-q-defer-check`
   3. [x] - `p1` - Add the call to the end of the queue and **RETURN** nothing - `inst-q-enqueue`
3. [x] - `p1` - Mark the gate busy and run the call's algorithm: `cpt-frontx-telemetry-algo-consent-gate-consent-change`, `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate` or `cpt-frontx-telemetry-algo-consent-gate-identity-reset` - `inst-q-run`
   1. [x] - `p1` - Once an operation, or a queued call, has ended, and before the next queued call, run what step `inst-q-defer-check` kept, once: the consent check or the connector steps of destroy. For a page-hide pass run its consent check at this point, and the pass itself, with a check of its own, once no call waits, and then the flush request once no call waits again, so connectors hear of every waiting call, one a handler of the pass makes included, before they are asked to flush. When no call waits, all of these run at once and the pass makes the one check. So a check never starts inside another check, inside the steps of a consent write or while a connector is being told of a change, and a call that waited is dropped at step `inst-q-discard-older` before it runs when the check finds a denial. A connector handler that one of them calls can ask again; one outermost operation runs at most 100 kept checks and at most 100 kept passes and drops the requests after them, and the backup check follows within a second. A destroy always runs - `inst-q-run-deferred`
   2. [x] - `p1` - **IF** the client learns another tab's denial, take off the queue every waiting `setConsent` call that asks for a grant or unknown and every waiting `identify`, as step `inst-chk-apply-denial` of `cpt-frontx-telemetry-algo-consent-source-check` says: each was made before the client learned of that denial. **IF** a check finds a reset of another tab, take off the queue every waiting `identify`, whose stamp that reset clears. A call taken off never runs and tells connectors nothing - `inst-q-discard-older`
4. [x] - `p1` - **FOR EACH** queued call, oldest first, including calls added while this loop runs - `inst-q-each-queued`
   1. [x] - `p1` - **IF** 100 queued calls have already run in this loop, drop the rest of the queue and stop, after the two steps below - `inst-q-check-limit`
      1. [x] - `p1` - **IF** the development build has not shown this notice yet, show one development notice that connector handlers keep calling `setConsent`, `identify` or `resetIdentity` and the remaining queued calls were dropped - `inst-q-limit-notice`
      2. [x] - `p1` - Of the calls left in the queue, keep the last denial and the last reset, if there are any, in that order, then the last consent change to a valid state, and then the last `identify` the other calls leave in force, so connectors end on the identity the records carry, and run each as step `inst-q-run` says, with the kept requests of step `inst-q-run-deferred` between them, so the limit of this loop never loses a denial or a reset that waits when the limit is reached; a reset a handler asks for while the kept calls run is dropped, as step `inst-q-limit-denial` says. To find that `identify`, walk the calls in order with the consent state as of each call, starting from the gate's effective state: the last `identify` is kept only when neither a reset nor a denial was asked after it and the state as of its call was not denied, so an identity from before a denial, or one supplied while denied, is not passed after a grant. When a denial drops the `identify`, the re-grant marker that denial raised keeps the user fields off later records. The kept `identify` runs after the kept reset, so an `identify` of another user, which waits as a reset and then an `identify`, ends as it does below the limit, and it is held, as any identify is, while an unknown waits. Every other `identify` and every invalid value among them is dropped; when nothing else was left, the loop ends. A user a handler identifies in place of another while these calls run is the exception: that call is dropped, the records carry that user, and connectors keep the last identity they were told, the cleared one after a kept reset, until the next identity change - `inst-q-limit-last-consent`
         1. [x] - `p1` - **IF** a handler asks for a denial while these calls run, that denial takes the place of every kept grant, unknown and `identify`, which are older, and runs next. A denial another tab made, found by a check, drops them at step `inst-q-discard-older`, and another tab's reset drops the `identify`; a denial the tab knows already, read again, drops nothing. Drop every other call a handler makes past the limit; when the stamp has moved since, by a reset or by an `identify` of another user, the kept `identify` is dropped too, since the records carry its user no more. A handler that resets the user and identifies the same one again leaves the kept `identify` in place. So the gate ends denied whenever a denial was the last consent change asked - `inst-q-limit-denial`
         2. [x] - `p1` - **IF** a handler asked for unknown while these calls or the kept requests run, the effective state is granted, whether a kept call or a consent check granted it, unknown does not count as granted, and no denial was asked for, run the last such change to unknown next, in place of a kept consent change, so the pending records and the held identity wait under an unknown state, not a granted one - `inst-q-limit-unknown`
   2. [x] - `p1` - Run each queued call as step `inst-q-run` says. Each call checks the destroyed state first, so a call queued before destroy is ignored once destroy has ended its last pass. While the client is closing, from before destroy's consent check until its last page-hide pass has ended, the calls that wait in the gate, at most 100 of them, run right after that check and before that pass, in arrival order; a reset or a denial among them starts its generation and empties the pending list, so the last pass passes nothing older. Behind the first 100 calls, the calls step `inst-q-limit-last-consent` keeps run too, so a denial or a reset that waits there is told to every connector and stored before that pass - `inst-q-run-queued`
   3. [x] - `p1` - **IF** the consent check or a consent write applies a state read from the consent source while one of this tab's own `setConsent` calls with a valid state waits in the queue, skip that state: the own call decides. A missed denial is never skipped, and drops the grants and unknowns that wait - `inst-q-skip-read`
5. [x] - `p1` - **IF** the running call or a queued call threw, remember the first error and go on, so a throw does not strand the queue and each later call still runs in arrival order - `inst-q-remember-throw`
6. [x] - `p1` - Mark the gate not busy, whatever failed above, so the gate always takes the next call, then rethrow the first remembered error if there is one, so the caller still sees that error, and **RETURN** nothing - `inst-q-return`

Passing one record on the immediate path, from step `inst-rules-pass` of `cpt-frontx-telemetry-algo-consent-gate-apply-rules` on, after the stale check, the start pass, a release portion and the page-hide pass mark the gate busy in the same way, so a `setConsent`, `identify` or `resetIdentity` call made from a handler during these operations is queued. These operations are not queued themselves. An operation that passes records ends at once, also between two connectors of one record, when a queued call asks for a consent change that ends the grant (to denied, or to unknown unless unknown counts as granted), resets the identity or identifies a different user, or when a handler calls destroy; the call then runs before anything more is passed, as `cpt-frontx-telemetry-algo-consent-gate-delivery-open` defines. A release portion also ends before its next record when a handler asks for a consent check. The flush request and the shutdown request are gate operations too: what a flush or shutdown handler asks for waits until every connector has been asked. A call the application makes outside every operation runs at once. The destroy drop is not marked busy: the drop runs once after dispatch closes, clears the queue and closes the gate, so nothing queued can run after the drop.

### Consent Change

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Input**: A new consent state, from the application's own `setConsent(state)` call in this tab, or a state the consent check or the consent write applies, as the consent-source feature defines

**Output**: The identifier store told the effective state and the consent write asked for the application's own call, in a client with application connectors; connectors told of any change of the effective state, a new generation started on a change to denied, the held identity passed or dropped, and a release scheduled, stopped or emptied, as the new state requires

**Steps**:
1. [x] - `p1` - **IF** the client is destroyed and not closing, or the gate is closed, **RETURN** nothing; the call is ignored and nothing is kept, held or passed. Destroyed means the client's lifecycle, which is set the moment destroy begins, so a call from a flush or shutdown handler during teardown is ignored too. While the client is closing, a call that waits in the gate still runs, as step `inst-q-run-queued` of `cpt-frontx-telemetry-algo-consent-gate-operation-queue` says - `inst-chg-check-destroyed`
2. [x] - `p1` - **IF** the value is not `'unknown'`, `'granted'` or `'denied'`, report an error through the shipped logger and **RETURN** nothing; nothing changes and nothing is passed - `inst-chg-check-valid`
3. [x] - `p1` - **IF** the gate is paused and the value is granted or unknown, keep the value as the tab-set state, to take effect when the pause ends, ask for the consent write as step `inst-chg-announce` says, tell the identifier store an own change was made, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state`, so the store stays unsettled, and **RETURN** nothing. A denial goes on at once and in full, the identifier store included - `inst-chg-check-paused`
4. [x] - `p1` - Note the effective state before the call, using `cpt-frontx-telemetry-algo-consent-gate-effective-state`, then update the set state - `inst-chg-update`
5. [x] - `p1` - **IF** the effective state before the call was not denied and the effective state after the update, read using `cpt-frontx-telemetry-algo-consent-gate-effective-state`, is denied, start a new generation, using `cpt-frontx-telemetry-algo-consent-gate-generation`, which empties the pending list. This runs right after the update, before the identifier store is told, before the consent write is asked for and before anything reaches a connector. The step holds for a denial the application sets, one the application sets while the gate is paused, one a connector handler asks for, and a missed denial the consent check or the consent write applies. **ELSE** the generation stays as it is: a grant, a change to unknown, and a denial that leaves the effective state as it is start none, and so does any denial in a client without application connectors, where consent does not govern the collector - `inst-chg-new-generation`
6. [x] - `p1` - In a client with application connectors, tell the identifier store the effective state after the update, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state`, before the comparison below and before anything reaches a connector: when the effective state changes, and every time a state that is not granted is set again or the consent check reads such a state again, so the store removes the stored pair again when the state was read. Tell the store with the state whether the call is a denial, a change of the effective state to denied, so only then does the store make a new pair, and whether the call is an own change, a call in this tab, or a state the consent check read. An own change is the store's "own change made": an own change leaves the store unsettled until no own change is outstanding or unsaved, and the store removes the stored pair for an own change that moves the effective state from granted to unknown or denied, and for a denial. For an own call that sets granted again, tell the store only that an own change was made. For a denial the consent check or a consent write found this tab missed, tell the store through `cpt-frontx-telemetry-algo-identifier-storage-missed-denial` instead, so the store makes a new pair and removes nothing stored. A granted state read again tells the store nothing. Before start the store does nothing, and the start pass tells the store the state - `inst-chg-tell-store`
7. [x] - `p1` - **IF** the call is the application's own `setConsent` call, made after start in a client with application connectors whose gate is not locked, have the client store the change through the consent write, using `cpt-frontx-telemetry-algo-consent-source-write`. A denial is stored at this step already, through `cpt-frontx-telemetry-algo-consent-source-store-at-call`, before connectors hear of the denial; for a call a connector handler made, this step runs right after the gate operation that ran the handler. The write under the lock runs in a later task; the client announces the change after the write, unless a connector handler made the call. A call that leaves the effective state the same asks for the write too; the write calls no writer and is not announced when the stored answer holds that state already. A call before start is not written, because the read at start replaces the state the call set. A state the consent check or the consent write applies skips this step - `inst-chg-announce`
8. [x] - `p1` - Keep the denied-end time when the change ends a denial, or an unknown state with holding off, using `cpt-frontx-telemetry-algo-consent-gate-denied-end` with the effective state noted at step `inst-chg-update`, before the comparison below and before anything reaches a connector, so a report a connector handler passes in meets the kept time. The noted state counts here also when a pause at start told connectors unknown over a denial set before start, so the end of that denial is kept - `inst-chg-denied-end`
9. [x] - `p1` - Read the effective state again. **IF** the effective state equals the state before the call, which is unknown when a pause told connectors unknown since the last consent change and otherwise the state noted at step `inst-chg-update`, **RETURN** nothing; connectors receive nothing and the pending list stays as it is, except that step `inst-chg-unknown-stop` empties the list first when `holdWhileUnknown` is off - `inst-chg-check-same`
10. [x] - `p1` - Pass the new effective state to every connector at once, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`. Before the consent start pass is reached, no connector is called and the state is kept for the start pass - `inst-chg-pass-state`
11. [x] - `p1` - **IF** the effective state is now granted - `inst-chg-check-granted`
    1. [x] - `p1` - **IF** a connector handler has asked, while the consent change was passed, for a consent change that ends the grant: to denied, or to unknown unless unknown counts as granted. An invalid value stops nothing - `inst-chg-stop-consent-waiting`
       1. [x] - `p1` - Leave the held identity held and the records pending, and **RETURN** nothing; no identity is passed and no release is scheduled. The waiting change runs next and drops the list and the held identity, or keeps both - `inst-chg-stop-identity-waiting`
    2. [x] - `p1` - Take the held identity out of the gate and clear the held identity there before passing it, so the identity cannot be passed twice whatever happens during the pass. The pending records stay in the pending list - `inst-chg-snapshot`
    3. [x] - `p1` - **IF** an identity was held and delivery is open, as `cpt-frontx-telemetry-algo-consent-gate-delivery-open` decides, pass the identity as an identity change, using `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`; while a reset or a different identify waits, the identity stays held for that call - `inst-chg-release-identity`
    4. [x] - `p1` - **IF** the client was destroyed during this call, **RETURN** nothing; no release is scheduled - `inst-chg-stop-destroyed`
    5. [x] - `p1` - Schedule a release of the pending records, using `cpt-frontx-telemetry-algo-consent-gate-release`. No pending record is passed inside this call - `inst-chg-each-held`
       1. [x] - `p1` - Each pending record is passed later as the record was when the gate received it. The re-grant decision was made then, and is not made again - `inst-chg-pass-held`
12. [x] - `p1` - **ELSE IF** the effective state is now denied - `inst-chg-check-denied`
    1. [x] - `p1` - Drop the held identity and the kept identity, and raise the re-grant marker, using `cpt-frontx-telemetry-state-consent-gate-regrant-marker`. The pending list is already empty, from step `inst-chg-new-generation`. The identifier pair is the identifier store's, as step `inst-chg-tell-store` says - `inst-chg-drop-held`
    2. [x] - `p1` - Stop a release: cancel a scheduled portion, and end a running portion or page-hide pass at once, as `cpt-frontx-telemetry-algo-consent-gate-delivery-open` defines - `inst-chg-stop-release`
13. [x] - `p1` - **ELSE** the effective state is now unknown - `inst-chg-check-unknown`
    1. [x] - `p1` - Stop a release in the same way and keep the pending list, or empty the list when `holdWhileUnknown` is off. The list is emptied before the comparison at step `inst-chg-check-same`, so an unknown applied after a pause, which has told connectors unknown already, empties the list too - `inst-chg-unknown-stop`
14. [x] - `p1` - **RETURN** nothing. A `setConsent` call a handler made during this call was queued and runs now, so every connector sees the consent changes in the same order - `inst-chg-return`

### Release In Portions

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-release`

A grant schedules a release, the end of a consent write of this tab and a consent check that succeeds schedule one when records are pending, the end of a pause under a grant schedules one, and a record that joins the pending list under a grant schedules one, at once when no gate operation is running or when the running operation ends, if records are pending, consent is effectively granted and no consent write of this tab is outstanding. A portion runs in a later browser task: the gate posts a message on the `MessageChannel` it opens at start, because browsers clamp nested timers and throttle timers in hidden pages, and a microtask chain would run the whole list in the task that scheduled the chain. Where `MessageChannel` is missing, a timer of 0 ms runs the portion in a later task instead. In a hidden page a release goes on whenever the browser runs the page's tasks. A pause that starts cancels a scheduled portion. The generation check of a portion, step `inst-rel-skip-older`, and the one of the page-hide pass are a second guard: every new generation empties the pending list and `inst-rules-check-generation` of `cpt-frontx-telemetry-algo-consent-gate-apply-rules` drops an older record on arrival, so a test reaches these two checks only by placing an older-generation record in the list through the gate's test hook.

**Input**: The pending list, the effective state and whether the gate is paused or a consent write of this tab is outstanding

**Output**: At most 100 pending records taken off the list in one later task, each passed to dispatch in arrival order or, when of an older generation, dropped, and the next portion scheduled while records are pending; or nothing

**Steps**:
1. [x] - `p1` - **IF** a portion is scheduled or running, **RETURN** nothing; one release runs at a time - `inst-rel-check-running`
2. [x] - `p1` - Post a message on the gate's `MessageChannel`, or set a timer of 0 ms where `MessageChannel` is missing, so the portion runs in a later browser task - `inst-rel-schedule`
3. [x] - `p1` - In that task, **IF** the client is destroyed or the gate is closed, **RETURN** nothing - `inst-rel-check-closed`
4. [x] - `p1` - Have the client run the consent check, using `cpt-frontx-telemetry-algo-consent-source-check` - `inst-rel-check-consent`
5. [x] - `p1` - **IF** the check read nothing, its read failed or the check threw, or the effective state is not granted, the gate is paused, or a consent write of this tab is outstanding, **RETURN** nothing; nothing is passed. A finished write or the end of a pause schedules again - `inst-rel-check-state`
6. [x] - `p1` - Mark the gate busy for this portion, as a gate operation - `inst-rel-busy`
7. [x] - `p1` - **FOR EACH** record taken off the list, up to 100 taken, while the pending list is not empty. A record of an older generation that the portion drops counts toward the 100 - `inst-rel-each`
   1. [x] - `p1` - **IF** delivery is closed, as `cpt-frontx-telemetry-algo-consent-gate-delivery-open` decides, stop the portion before the record; otherwise take the record at the front of the list off the list, so that record is never passed twice - `inst-rel-take`
   2. [x] - `p1` - **IF** the generation kept beside the record is not the current generation, read using `cpt-frontx-telemetry-algo-consent-gate-generation`, drop the record without passing it and go on with the next one. **ELSE** go on to the step below - `inst-rel-skip-older`
   3. [x] - `p1` - Pass the record to dispatch, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-record` - `inst-rel-pass`
   4. [x] - `p1` - **IF** delivery closed during that pass, or the gate was closed, stop the portion at once; nothing is replayed - `inst-rel-stop-closed`
   5. [x] - `p1` - **IF** a handler asked for a consent check during that pass, stop the portion before the next record, so the check runs at step `inst-q-run-deferred` of `cpt-frontx-telemetry-algo-consent-gate-operation-queue` before anything more is released; step `inst-rel-next` goes on by the state the check leaves - `inst-rel-stop-check`
8. [x] - `p1` - Mark the gate not busy; a call a handler made during the portion runs now, as `cpt-frontx-telemetry-algo-consent-gate-operation-queue` defines - `inst-rel-end`
9. [x] - `p1` - **IF** records are pending, the effective state is granted, the gate is not paused and no consent write of this tab is outstanding, schedule the next portion as step `inst-rel-schedule` says - `inst-rel-next`
10. [x] - `p1` - **RETURN** nothing - `inst-rel-return`

### Delivery Open Between Connectors

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-delivery-open`

Dispatch asks this question after each record handler call returns, after `inst-call-record-handler` of `cpt-frontx-telemetry-algo-connector-delivery-dispatch-record` and before the next connector, during every gate operation that passes records: the immediate path, a release portion and the page-hide pass. In a release portion and the page-hide pass the gate asks the question too before the gate takes each record off the pending list, the first included. The gate asks the question before passing a held, kept or supplied identity under a grant, and dispatch asks it before each further connector of a set identity change; an identity the answer stops stays held for the call that closed delivery.

**Input**: The calls queued during the running gate operation

**Output**: Open, or closed for the rest of the running operation

**Steps**:
1. [x] - `p1` - **IF** a queued call asks for a consent change that ends the grant (to denied, or to unknown unless unknown counts as granted), resets the identity, or identifies a user other than the one the client knows, **RETURN** closed. During the page-hide pass inside destroy, only a queued denial or reset closes delivery. The record goes to no further connector, the operation that passes records ends at once, and the queued call runs before anything more is passed - `inst-do-check-waiting`
2. [x] - `p1` - **IF** a connector handler called destroy during the running operation, **RETURN** closed: the operation ends, and destroy's last pass passes the records still pending. No denial, reset or pause is applied between two connectors, since a call and a consent check wait for the operation to end. A client destroyed outside an operation does not close delivery: a record a destroy hook made reaches every connector, and dispatch drops everything once destroy has closed dispatch - `inst-do-check-destroyed`
3. [x] - `p1` - **RETURN** open. One connector can therefore have received a record that the next one does not get, and nothing is replayed - `inst-do-return`

### Page-Hide Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-page-hide-pass`

This algorithm runs in the handlers for the page becoming hidden and for pagehide, in that task, before `inst-flush-on-hidden` and `inst-flush-on-pagehide` of `cpt-frontx-telemetry-algo-connector-delivery-page-flush`. The algorithm runs once more inside destroy, after tab sync has closed its channel and the client has stopped its backup check, and before `inst-destroy-flush` of `cpt-frontx-telemetry-algo-connector-delivery-destroy`; there the client counts as closing, not destroyed, from before the consent check destroy runs until the pass has ended. A pass asked for by a connector handler, or by the consent source while a consent check reads the source, or by the source or the consent writer while a denial or a reset is stored at its call, and a destroy a handler calls, wait for the running gate operation, as step `inst-q-defer-check` of `cpt-frontx-telemetry-algo-consent-gate-operation-queue` says. Such a pass runs after the calls that wait, and the flush request follows the pass and every call its handlers make; past the queue's limit the calls the limit keeps come first in the same way. Every call that waits in the gate when destroy runs its check, one made before a handler called destroy, runs right after that check and before the pass, while the client is closing, so connectors are told a denial or a reset the check found; a call that throws does not stop the calls after it. At most 100 of them run, and then those step `inst-q-limit-last-consent` keeps. A reset or a denial among them starts its generation and empties the pending list, so the last pass passes nothing older. A denial or a reset a connector handler asks for during the last pass stops the pass and runs right after it, before the flush. The microfrontend receiver asks for the pass again after a payload handled while the page is hidden. Passing a record to a connector is not delivery, so delivery at page close stays best effort.

**Input**: The pending list, the effective state and whether a consent write of this tab is outstanding

**Output**: Every pending record passed to dispatch in this task under a grant, by the rules of a portion; or nothing

**Steps**:
1. [x] - `p1` - **IF** the gate is closed or locked, **RETURN** nothing - `inst-ph-check-closed`
2. [x] - `p1` - **IF** a consent write of this tab is outstanding, read the snapshot without waiting, apply a changed revocation or reset marker as the consent check does, and otherwise go by the tab-set state while a consent change of this tab is unsaved or outstanding; with only a reset write of this tab waiting, apply the state read - `inst-ph-write-outstanding`
3. [x] - `p1` - **ELSE** have the client run the consent check, using `cpt-frontx-telemetry-algo-consent-source-check`; inside destroy too, where the client counts as closing from before that check, so a denial or a reset the check finds is applied - `inst-ph-check`
4. [x] - `p1` - **IF** the read failed, gave an incomplete snapshot or gave no result, or the check threw, pass nothing and go on to step `inst-ph-return`; a failed read or an incomplete snapshot pauses the gate by the usual rule, and the flush request still follows - `inst-ph-check-read`
5. [x] - `p1` - **IF** the effective state is granted, the gate is not paused and no call that resets the identity or asks for a consent change that ends the grant (to denied, or to unknown unless unknown counts as granted) waits for the running gate operation, mark the gate busy and pass every pending record, at most what the two limits hold, as steps `inst-rel-take`, `inst-rel-skip-older`, `inst-rel-pass` and `inst-rel-stop-closed` of `cpt-frontx-telemetry-algo-consent-gate-release` do, so a record of an older generation is dropped and not passed. Inside destroy the calls that waited in the gate have run before this step, so the list holds no older record, and only a denial or a reset a handler asks for during the pass stops the pass. Then mark the gate not busy. Unlike a release portion, the pass does not stop for a consent check or another pass a handler asks for: the request waits until this pass has ended, and in destroy's last pass it is ignored. A handler that asks on every record would otherwise reach the limit of step `inst-q-run-deferred` of `cpt-frontx-telemetry-algo-consent-gate-operation-queue` and leave the rest unpassed at page close - `inst-ph-pass`
6. [x] - `p1` - **ELSE** pass nothing; with consent unknown, or while the gate is paused, the pending list stays as it is - `inst-ph-nothing`
7. [x] - `p1` - **RETURN** nothing; dispatch's flush request follows in the same task, as a gate operation of its own - `inst-ph-return`

### Pause And Its End

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-pause`

The client calls this algorithm when a read of the consent source fails: at start, from the read at start, and after start, from the consent check. The consent check calls the algorithm again to end the pause at the first successful read. A pause is never a grant and never a denial, as [ADR/0005](../../ADR/0005-unreadable-consent-answer-pauses.md) decides. A locked gate never pauses. A denial or a reset the application asks for during the pause is applied in full at once, the identifier store included, which removes the stored pair and its markers; the rule that storage is not touched covers only what the failed read itself would cause.

**Input**: A failed read, or the first successful read after a failed read

**Output**: The gate paused, with connectors told unknown once; or the pause ended and the state in force applied by the consent check

**Steps**:
1. [x] - `p1` - **IF** the gate is locked or closed, **RETURN** nothing - `inst-ps-check-closed`
2. [x] - `p1` - **IF** the read failed and the gate is already paused, the failure belongs to the same pause: pass nothing to connectors. **IF** the build is the development build and no pause notice was shown in the last minute, show one. **RETURN** nothing - `inst-ps-again`
3. [x] - `p1` - **IF** the read failed, start the pause - `inst-ps-start`
   1. [x] - `p1` - Mark the gate paused, note the current time on the page's monotonic clock as the start of the pause period, and cancel a scheduled portion. The pending list stays as it is, within its limits: nothing is released and nothing is added. The held identity, the client's identity and the kept identity stay in memory, and an `identify` during the pause is kept and reaches no connector. A denial or a reset the application asks for during the pause is the one exception: such a denial or reset starts a new generation, which empties the pending list, and drops the kept identity, a reset passes the cleared identity change at once, and the identifier store removes the stored pair and its markers at once and makes a new pair in memory, writing nothing until the pause has ended and the store has settled - `inst-ps-mark`
   2. [x] - `p1` - Tell the identifier store the pause started, using `cpt-frontx-telemetry-algo-identifier-storage-pause`; the store keeps its current values in memory and neither reads, writes nor removes stored ones because of the failure - `inst-ps-tell-store`
   3. [x] - `p1` - **IF** the effective state before the pause was granted or unknown, pass unknown to every connector once, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`; a pause that starts while the effective state is denied tells connectors nothing, and the connectors stay at denied. At start, the start pass passes unknown - `inst-ps-pass-unknown`
   4. [x] - `p1` - **IF** the build is the development build, show one development notice that the consent source could not be read and consent is paused - `inst-ps-notice`
4. [x] - `p1` - **ELSE** the read succeeded: end the pause - `inst-ps-end`
   1. [x] - `p1` - Keep the pause period, from the start noted at step `inst-ps-mark` to the current time on the page's monotonic clock. **IF** more than 100 periods are kept, take the end of the oldest period as the denied-end time and remove that period - `inst-ps-keep-period`
   2. [x] - `p1` - Mark the gate not paused, and tell the identifier store the pause ended, using `cpt-frontx-telemetry-algo-identifier-storage-end-pause`, with the state that will be in force, the answer read and the markers read. The consent check gives the gate the state that will be in force: the state of this tab's own consent change that is not stored yet, a change waiting in the gate's queue included, when `inst-chk-keep-unsaved` or `inst-chk-keep-unsaved-denial` of `cpt-frontx-telemetry-algo-consent-source-check` keeps that change, and the state read otherwise. The store takes the mode that state gives, an identity kept during the pause is dropped when that state is denied, and in a client that started paused the store takes those markers as current and then its first mode here, so acceptance and adoption use those markers - `inst-ps-end-store`
   3. [x] - `p1` - **RETURN** to the consent check, which alone applies the state in force, counting the effective state before the check as what connectors were told during the pause. The effect: a grant or unknown the application set during the pause takes effect as an unsaved change when the markers are unchanged, and an unknown also when only the reset marker changed, also over a denied answer read, unless that answer is the first a client that started paused has read, which discards the grant or unknown; an own denial that is not stored yet, set before or during the pause, stays in force over a granted answer read, so connectors are told nothing and receive no record and no identity; with unchanged markers and no own change left to store, granted is passed to connectors and resumes the release, and unknown keeps the list pending, or empties the list when `holdWhileUnknown` is off; a denial, or a changed revocation marker, empties the list; an identity kept during the pause is handled under the state in force; a client that started paused gives the identifier store its first mode and shows the start hint; and a failing source never ends in a grant - `inst-ps-end-apply`
5. [x] - `p1` - **RETURN** nothing - `inst-ps-return`

### Time A Denial Ended

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-denied-end`

The gate keeps the denied-end time and the pause periods in memory for the client's life and starts with none. The start pass keeps the denied-end time at step `inst-sp-keep-time`, and the end of a pause keeps a pause period at step `inst-ps-keep-period`. This algorithm runs after every change of the set state: from the consent change, at step `inst-chg-denied-end`, for the application's own `setConsent` call and for a state the client reads from the consent source; and when the gate takes the consent source's answer at start as the set state, so a denial set before start that the answer ends counts as ended at start. A locked gate is denied for life, so a locked gate never keeps a time; nothing reaches its connectors anyway. While the effective state is denied, or unknown with holding off, and during a pause, the consent rules drop every record that arrives, so the kept times matter only afterwards, for a record a reporter hands over late. A record made before a denial, or before an unknown state with holding off, is dropped too, because either state empties the pending list; a record made before a pause is not dropped, because a pause keeps the list. Keeping a denied-end time removes the pause periods kept so far, because each of them ended earlier. The time is read on the same page clock the reporter stamps `time_produced` with, the page's monotonic clock, so a change of the system clock between a record's production and the end of a denial moves neither time.

**Input**: The effective state before a change of the set state; or a reported record's production time, given through the gate's internal accessor

**Output**: The denied-end time kept or left unchanged; or, for a production time, whether a record made at that time is dropped

**Steps**:
1. [x] - `p1` - **IF** the call gives a production time through the internal accessor, **RETURN** true when the production time is at or before the denied-end time, or within a kept pause period with both edges included, and false otherwise, also when neither is kept. Only the client's microfrontend receiver asks, in a client with application connectors; no public client method offers the times - `inst-de-read`
2. [x] - `p1` - **IF** the effective state before the change was denied, or unknown with holding off, and the effective state after the change, read using `cpt-frontx-telemetry-algo-consent-gate-effective-state`, is granted, or unknown with holding on - `inst-de-check`
   1. [x] - `p1` - Keep the current time on the page's monotonic clock as the denied-end time, replacing any earlier one, and remove the kept pause periods - `inst-de-keep`
3. [x] - `p1` - **RETURN** nothing; any other change leaves the kept time unchanged: with holding on, a change between granted and unknown; with holding off, a change to unknown; and a change to denied - `inst-de-return`

### Stale Check Before A Call

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-stale-call-check`

The client runs this at the start of every `identify` call and every `setConsent` call that is not a denial, before the call reaches the gate, because such a call can pass an identity or a consent change to connectors inside the call. A denial and a reset pass nothing a missed change would withdraw, so a denial and a reset skip the check; the store at the call of a denial or a reset reads the stored answer but applies nothing from that read.

**Input**: The client's consent answer, the gate and the time of the last consent check

**Output**: The consent check run first, when the last check is stale, so a denial or a reset another tab stored is applied before anything further reaches a connector; or nothing

**Steps**:
1. [x] - `p1` - **IF** the client has no consent answer, the consent start pass has not been reached or dispatch is not open, a gate operation is running, which includes a call a connector handler makes, the gate is closed or paused, a consent write of this tab is outstanding, since the check waits for that write, the consent source or the consent writer is running, so the call is one the source or the writer makes, or the last consent check is at most one second old on the monotonic clock, **RETURN** nothing; the call goes on - `inst-scc-conditions`
2. [x] - `p1` - Run the consent check, using `cpt-frontx-telemetry-algo-consent-source-check`, and go on with the call. A throw from the gate is logged and the call goes on. A missed denial the check applies starts a new generation and drops the held identity before the call runs, so an identity held before that denial never reaches a connector. A missed reset the check applies changes nothing for the call, which goes on. When the consent source hides the page while this check reads the source, the page-hide pass and its flush request end with the check, so connectors are asked to flush before the call is applied - `inst-scc-check`
3. [x] - `p1` - **IF** the call is a `setConsent` with a grant or unknown and the check learned another tab's revocation marker, the call counts as made before the tab learned of that denial: the call is discarded, as step `inst-chk-apply-denial` of `cpt-frontx-telemetry-algo-consent-source-check` discards such a change. The tab takes the state the check read: denied when the other tab's denial is still stored, and granted when that tab granted again since, also when the discarded call asked for unknown. Nothing reaches a connector for the call and nothing is stored or announced. A grant stands only from a call made after this call. The call is discarded in the same way when a connector handler or the `onIdentityCleared` callback asks for a denial on hearing what the check applied, since that denial is the later call; a denial the source or the writer asks for while it runs does not count - `inst-scc-discard`

### Identity Through The Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`

**Input**: An identifier the application supplied through `identify(id)`, or a held identity being released

**Output**: An identity change passed to connectors, held, kept for start, or dropped

**Steps**:
1. [x] - `p1` - The shipped stamping has already run through the user-info manager, which `identify` calls first. This algorithm adds only the gate's rules - `inst-idg-shipped-stamp`
2. [x] - `p1` - **IF** the client is destroyed, or the gate is closed, **RETURN** nothing; nothing is kept, held or passed - `inst-idg-check-closed`
3. [x] - `p1` - **IF** the consent start pass has not been reached, which never means closed, keep the identifier as the latest kept identity, replacing any identity already kept, unless the effective state is denied, in which case drop the identifier and keep nothing; then **RETURN** nothing. The start pass decides what happens to a kept identity - `inst-idg-keep-before-start`
4. [x] - `p1` - **IF** the gate is paused, keep the identifier as the kept identity, replacing any identity already kept, and **RETURN** nothing. The kept identity reaches no connector during the pause; the consent check that ends the pause handles the kept identity under the state the pause ends in - `inst-idg-check-paused`
5. [x] - `p1` - Read the effective state, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` - `inst-idg-read-state`
6. [x] - `p1` - **IF** the effective state is granted - `inst-idg-check-granted`
   1. [x] - `p1` - Clear any held identity: one left held when a grant or a pass stopped is older than this one, so a later grant does not pass the older one - `inst-idg-replace-held`
   2. [x] - `p1` - Pass an identity change to dispatch, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`: a set identity carrying the identifier. A set identity replaces one still held, waits as the held identity while delivery is closed, as `cpt-frontx-telemetry-algo-consent-gate-delivery-open` decides, and stops before the next connector when delivery closes during the identity change, also through a pause that starts inside a handler, staying held - `inst-idg-pass`
   3. [x] - `p1` - **IF** the identity change set an identity, lower the re-grant marker, since the application has supplied an identity again and the gate has passed that identity. Records the gate receives from now on keep their user fields. A cleared identity change does not lower the marker - `inst-idg-lower-marker`
7. [x] - `p1` - **ELSE IF** the effective state is unknown - `inst-idg-check-unknown`
   1. [x] - `p1` - Hold the identifier, replacing any identity already held, so only the latest identify waits - `inst-idg-hold`
8. [x] - `p1` - **ELSE** the effective state is denied - `inst-idg-check-denied`
   1. [x] - `p1` - Drop the identifier; nothing is held and nothing is passed - `inst-idg-drop`
9. [x] - `p1` - **RETURN** nothing - `inst-idg-return`

### Identity Reset

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-identity-reset`

A reset carries no identity, so after start the gate passes the cleared identity change whatever the consent state: no consent state keeps a cleared identity back for a later grant. A reset starts a new generation, so a record made before the reset is never passed, with the next user's identity or without one, and a flow attempt started before the reset records nothing more, as `cpt-frontx-telemetry-featstatus-flow-events` defines. A locked gate passes connectors nothing. A reset a connector handler asks for waits for the running gate operation, as every such call does, and is passed when the reset runs.

**Input**: A call to `resetIdentity()`, the application's own, or one the consent check or the consent write makes after reading a changed reset marker

**Output**: The stamped identifier cleared; a new generation started, the pending list emptied and any held identity dropped; the session and device identifier replaced by the identifier store and, for the application's own call, the consent write asked for, in a client with application connectors; a cleared identity change passed to every connector, or nothing in a locked gate

**Steps**:
1. [x] - `p1` - The stamped identifier was cleared at the call, before the call ran or was queued, by step `inst-q-run-stamp` of `cpt-frontx-telemetry-algo-consent-gate-operation-queue`: the user-info manager's `clear` does this, beside its operation that sets the identifier. A queued reset does not clear the stamped identifier again when the reset runs. After the clear, records do not carry `context_user_id` from that path - `inst-rst-clear-stamp`
2. [x] - `p1` - **IF** the client is destroyed and not closing, or the gate is closed, **RETURN** nothing; nothing is kept, held or passed. While the client is closing, a reset that waits in the gate still runs, as step `inst-q-run-queued` of `cpt-frontx-telemetry-algo-consent-gate-operation-queue` says - `inst-rst-check-closed`
3. [x] - `p1` - **IF** the reset is the application's own `resetIdentity()` call, made after start in a client with application connectors whose gate is not locked, make a new reset marker, with `crypto.randomUUID()` where the browser has it, and otherwise as a version 4 UUID from `crypto.getRandomValues`, before the reset changes anything, so a failure to make the marker leaves everything as it was. **ELSE** make no marker here: resets before start get one marker when their one write runs, and a reset the consent check applies has the marker the check read - `inst-rst-make-marker`
4. [x] - `p1` - Start a new generation, using `cpt-frontx-telemetry-algo-consent-gate-generation`, which empties the pending list. This step holds in every consent state, while the gate is paused, before start and in a locked gate - `inst-rst-strip-held`
5. [x] - `p1` - Drop the identity kept during a pause, so that identity never reaches a connector when the pause ends - `inst-rst-drop-kept`
6. [x] - `p1` - Drop any held identity, and hold no cleared identity in its place - `inst-rst-hold-cleared`
7. [x] - `p1` - In a client with application connectors, have the identifier store replace the session and the device identifier, using `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`, telling the store whether the reset is the application's own. For the application's own reset, also one called before start, this is the store's "own change made": the store removes the stored pair and its markers and stays unsettled until no own change is outstanding or unsaved. For a reset the consent check applies, the client gives the store the reset marker read after this step. Before start the store remembers the reset and applies the reset at start, before the store reads anything - `inst-rst-replace-identifiers`
8. [x] - `p1` - **IF** the reset is the application's own `resetIdentity()` call, in a client with application connectors whose gate is not locked, have the client store a reset through the consent write, using `cpt-frontx-telemetry-algo-consent-source-write`, which announces the reset after the write. After start the write carries the marker step `inst-rst-make-marker` made, and stores the reset at this step already, through `cpt-frontx-telemetry-algo-consent-source-store-at-call`, before the cleared identity reaches a connector. Before start the client only keeps one flag that a reset was called; several resets before start give one write after the consent gate's start pass, with one reset marker made at the step after the start pass, which stores that reset at once, as a reset after start is stored at the reset's call. A reset the consent check applies skips this step, so that reset is not written or announced again - `inst-rst-announce`
9. [x] - `p1` - **IF** the consent start pass has not been reached, which never means closed, clear the kept identity and **RETURN** nothing. A reset before start passes nothing to connectors, at the call or at the start pass: connectors cannot have received a set identity before start - `inst-rst-before-start`
10. [x] - `p1` - Read whether the gate is locked, as `cpt-frontx-telemetry-algo-consent-source-lock` decides. The effective state and the pause make no difference to the steps below - `inst-rst-read-state`
11. [x] - `p1` - **IF** the gate is not locked, whatever the effective state is and also while the gate is paused - `inst-rst-check-granted`
    1. [x] - `p1` - Pass a cleared identity change to dispatch at once, inside the operation that applies the reset, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`. The change reaches every connector: a cleared identity change is never stopped between connectors, as a set identity change is when delivery closes - `inst-rst-pass-cleared`
    2. [x] - `p1` - Leave the held identity empty, under unknown and denied alike, so a grant after the reset passes no identity change - `inst-rst-check-denied`
12. [x] - `p1` - **ELSE** the gate is locked - `inst-rst-check-unknown`
    1. [x] - `p1` - Pass nothing; a locked gate's connectors receive no identity change after the start pass - `inst-rst-nothing`
13. [x] - `p1` - **RETURN** nothing; a passed cleared identity change does not lower the re-grant marker, which only a passed set identity lowers - `inst-rst-return`

### Identify Of A Different User

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-different-user`

This algorithm attaches to `identify(id)` at step `inst-q-run-stamp` of `cpt-frontx-telemetry-algo-consent-gate-operation-queue`, before the shipped stamping. The algorithm runs in every client, a client without application connectors included, as `resetIdentity()` does. The reset such an `identify` implies is the application's own reset in every rule of this feature and of the identifier-storage, consent-source and tab-sync features: that reset starts a generation, makes a reset marker, is stored through the consent write and announced as any own reset is, and leaves the identifier store unsettled until the reset is stored. A call a connector handler makes while destroy runs the consent check and the page-hide pass, while the client counts as closing, is ignored as a whole, as step `inst-q-own-steps` says: no reset is made, told or stored, and the pass goes on with the pending records. A call made after destroy has returned is ignored, and nothing is written for that call.

**Input**: An `identify(id)` call, and the known user at the call

**Output**: For an `identify` that is not a reset, nothing beyond the shipped stamping and the identity rules. For a different-user identify, the stamp cleared and set to `id`, and a reset and then the identity rules for `id`, run or queued in that order

**Steps**:
1. [x] - `p1` - Read the known user from the user-info manager, before anything is stamped - `inst-du-read-known`
2. [x] - `p1` - **IF** no user is known, or `id` is strictly equal to the known user - `inst-du-check-same`
   1. [x] - `p1` - Go on as `identify` does without this algorithm: stamp `id` at step `inst-q-run-stamp`, and run `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate` through the operation queue. No generation starts, no notice is shown and nothing is written - `inst-du-not-reset`
   2. [x] - `p1` - **RETURN** nothing - `inst-du-return-same`
3. [x] - `p1` - **IF** the build is the development build, show one development notice that an `identify` of a user other than the known one was taken as a reset - `inst-du-notice`
4. [x] - `p1` - At the call, and not queued, clear the stamp through the user-info manager's `clear`, as step `inst-q-run-stamp` does for `resetIdentity()`, and then stamp `id`, so a record built after the call carries `id` and never the earlier user - `inst-du-restamp`
5. [x] - `p1` - Through `cpt-frontx-telemetry-algo-consent-gate-operation-queue`, run a reset and then the identity rules for `id`, in that order: first `cpt-frontx-telemetry-algo-consent-gate-identity-reset` as the application's own `resetIdentity()` call, whose stamp was cleared at step `inst-du-restamp`, and then `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate` for `id`. When a gate operation is running, both are queued, one after the other. When a connector handler made the call, the reset is marked as asked by a handler, so the consent write stores the reset and tab sync does not announce the reset - `inst-du-queue`
6. [x] - `p1` - Treat the queued reset as a reset in every rule that reads the queue. While the queued reset waits, that reset closes delivery, as step `inst-do-check-waiting` of `cpt-frontx-telemetry-algo-consent-gate-delivery-open` does for a reset. Past the queue's limit of 100 calls the implied reset counts as a reset for step `inst-q-limit-last-consent`, and the `identify` after that reset is kept there when that `identify` is the last `identify` asked, no reset and no denial was asked later and the consent state as of that `identify` was not denied, and dropped otherwise - `inst-du-queue-rules`
7. [x] - `p1` - **RETURN** nothing; `identify` returns the client, as shipped - `inst-du-return`

### Start-Time Consent Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-start-pass`

This algorithm runs at the start attach point of `cpt-frontx-telemetry-algo-connector-delivery-start`, between `inst-open-dispatch` and `inst-install-page-listeners`, after tab sync has opened its channel and the client has read the consent source, and before the client writes a reset called before start, as the tab-sync and consent-source features define. A gate locked at construction opens no channel and reads no source. A connector's consent handler runs inside the start pass and may call `destroy()`, so the pass checks for a destroyed client after each step that calls connectors. This check is the rule `inst-stop-if-destroyed` of `cpt-frontx-telemetry-algo-connector-delivery-start` states for the shipped start steps.

**Input**: A client whose dispatch has just opened

**Output**: The identifier store given its first mode, in a client with application connectors; every connector with a consent handler called once with the effective state, or with unknown when the client starts paused, and any identity kept before start handled by that state; or nothing more, once the client is destroyed

**Steps**:
1. [x] - `p1` - **IF** the client is destroyed, or the gate is closed, **RETURN** nothing at once - `inst-sp-check-closed`
2. [x] - `p1` - **IF** the gate is not locked, keep the current time on the page's monotonic clock as the denied-end time, whatever the effective state, because every record made before this pass is kept from connectors - `inst-sp-keep-time`
3. [x] - `p1` - Read the effective state, using `cpt-frontx-telemetry-algo-consent-gate-effective-state` - `inst-sp-read-state`
4. [x] - `p1` - **IF** the client starts paused, because the read at start failed, take unknown as the state for the steps below, and skip steps `inst-sp-tell-store`, `inst-sp-check-hint` and `inst-sp-hint-notice`: the identifier store keeps its values in memory and gets its first mode, and the start hint shows, only at the first successful read. Nothing is held and nothing is passed until the pause ends - `inst-sp-check-paused`
5. [x] - `p1` - In a client with application connectors, give the identifier store its first mode from that effective state, using `cpt-frontx-telemetry-algo-identifier-storage-start`, before any connector is called and before the plugins read either identifier - `inst-sp-tell-store`
6. [x] - `p1` - In a client with application connectors whose gate is not locked, open the `MessageChannel` that a release posts on, using `cpt-frontx-telemetry-algo-consent-gate-release` - `inst-sp-open-channel`
7. [x] - `p1` - **IF** at least one connector has a record handler, the effective state is not granted and the gate is not locked. A locked gate shows no hint, so the lock notice of `cpt-frontx-telemetry-algo-consent-source-lock` is its only development notice about consent - `inst-sp-check-hint`
   1. [x] - `p1` - Show one development notice. With unknown and holding on, the notice says records for connectors wait, up to 1000 of the shell's own records and up to 500 microfrontend records, until `setConsent('granted')`, or that `consent.unsetCountsAsGranted` passes them at once. With unknown and holding off, or with denied, the notice says records for connectors are dropped until `setConsent('granted')` - `inst-sp-hint-notice`
8. [x] - `p1` - Pass the effective state to every connector, using `cpt-frontx-telemetry-algo-connector-delivery-dispatch-signal`, even when that state never changes later, so a connector learns the state it starts under - `inst-sp-pass`
9. [x] - `p1` - **IF** the client was destroyed during that pass, **RETURN** at once: pass no kept identity, and let start install no listener and run no start step - `inst-sp-check-destroyed-after-state`
10. [x] - `p1` - **IF** an identity was kept before start, handle that identity by the effective state read in step `inst-sp-read-state`, after the state has been passed - `inst-sp-check-kept`
   1. [x] - `p1` - **IF** the effective state is granted and a connector handler told of the state has asked for a consent change that ends the grant: to denied, or to unknown unless unknown counts as granted, leave the identity held; the waiting change then drops the identity or leaves the identity held - `inst-sp-kept-waiting`
   2. [x] - `p1` - **ELSE IF** the effective state is granted, pass the kept identity as an identity change, using `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`, which lowers the re-grant marker, and clear the kept identity; while a call a handler made during the pass closes delivery, the identity is held for that call instead - `inst-sp-kept-granted`
   3. [x] - `p1` - **ELSE IF** the effective state is unknown, leave the identity held as usual for a later grant - `inst-sp-kept-unknown`
   4. [x] - `p1` - **ELSE** the effective state is denied, drop the identity - `inst-sp-kept-denied`
11. [x] - `p1` - **IF** the client was destroyed during that handling, **RETURN** at once with the same effect as step `inst-sp-check-destroyed-after-state` - `inst-sp-check-destroyed-after-kept`
12. [x] - `p1` - **RETURN** nothing; start goes on, in a client with application connectors whose gate is not locked, to the consent write of a reset called before start, and then installs the page-lifecycle listeners. When this pass throws, the error reaches the caller and nothing called before start is written or announced; the client still starts its backup check and installs the page-lifecycle listeners, because the client still delivers records. Calls a handler made to `setConsent`, `identify` or `resetIdentity` during this pass were queued and run now - `inst-sp-return`

### Destroy Drop

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`

This algorithm runs at the destroy attach point of `cpt-frontx-telemetry-algo-connector-delivery-destroy`, between `inst-close-dispatch` and `inst-remove-page-listeners`. The last page-hide pass, `cpt-frontx-telemetry-algo-consent-gate-page-hide-pass`, has run before the connectors' flush.

**Input**: A client whose connectors have been flushed and shut down and whose dispatch has just closed

**Output**: An empty pending list, no held or kept identity, no queued call and no scheduled portion; the identifier store closed, in a client with application connectors; later calls ignored

**Steps**:
1. [x] - `p1` - Drop every pending record, the held identity, the kept identity and every queued call. Nothing is passed to any connector - `inst-dd-drop-all`
2. [x] - `p1` - Cancel a scheduled portion and close the gate's `MessageChannel` - `inst-dd-cancel-release`
3. [x] - `p1` - In a client with application connectors, close the identifier store, using `cpt-frontx-telemetry-algo-identifier-storage-destroy`, so the store reads, writes and removes nothing in browser storage afterwards - `inst-dd-close-store`
4. [x] - `p1` - Mark the gate closed. The closed mark is a second guard beside the client's destroyed state, which every gate entry point checks first, so a later `setConsent`, `identify` or `resetIdentity` is ignored and nothing reaches dispatch. Dispatch's own CLOSED state never counts as "before start" in any step - `inst-dd-close`
5. [x] - `p1` - **RETURN** nothing; destroy goes on to remove the page-lifecycle listeners - `inst-dd-return`

### Re-Grant Field Removal

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-regrant-removal`

The reason this algorithm exists: the shipped user-info path may still stamp the identifier that path was given before a denial. A record made after the denial could then carry an identifier the user withdrew consent for, even if the record waits in the pending list and is released later. So the decision is made when the gate receives the copy, whether the copy is then passed, kept pending or dropped. A pending record keeps that decision when it is released. So records that wait after a denial lose the user fields even when a new identity is passed first at the grant, because records that waited before that identity was supplied may still carry the earlier identifier.

**Input**: One frozen copy the gate has just made for a record the gate will pass or keep pending, and the re-grant marker

**Output**: The copy unchanged, or a new frozen object without the user fields

**Steps**:
1. [x] - `p1` - **IF** the re-grant marker is not raised, **RETURN** the copy unchanged - `inst-rg-check-marker`
2. [x] - `p1` - Make a new object from the copy's top-level keys, leaving out `context_user_id`, `context_user_distinct_id`, `context_user_email`, `context_user_username`, `context_user_first_name` and `context_user_last_name`. `context_user_data` stays - `inst-rg-build`
3. [x] - `p1` - Reuse the copy's nested values, which are already frozen, and freeze the new object, so one frozen object still goes to every connector - `inst-rg-freeze`
4. [x] - `p1` - **RETURN** the new object - `inst-rg-return`

### Generation

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-generation`

The gate keeps one generation at a time and takes each from the page's generation counter. The counter starts at 0 when the page loads, gives each number once and goes up by one each time. The counter is kept on `globalThis` under the key `Symbol.for('@gears-frontx/telemetry/next-generation')`, so all clients of the page share the counter, also clients of a second loaded copy of the package. The first client of a page therefore starts from 0, a later client starts from a number no client had, and a stamp made under one client never matches the generation of another client, whether the two clients follow one another or are alive at once. Two steps start a new one: step `inst-chg-new-generation` of `cpt-frontx-telemetry-algo-consent-gate-consent-change`, on a change of the effective state to denied, whoever found the denial, and step `inst-rst-strip-held` of `cpt-frontx-telemetry-algo-consent-gate-identity-reset`, on every reset the client applies: its own, or one its consent check or its consent write found. Each runs inside a gate operation, so a call a connector handler makes during that operation waits and runs under the new generation. A grant, a change to unknown, a pause and its end start none. A denial that leaves the effective state as it is starts none, and the state the read at start gives starts none either, because the gate takes that state as its set state without a consent change. The gate exists in every client, so a client without application connectors keeps a generation too, and its `resetIdentity()` starts one; a denial there starts none, because consent does not govern the collector. A different-user identify starts a generation through step `inst-rst-strip-held` as well, because `cpt-frontx-telemetry-algo-consent-gate-different-user` runs that algorithm as the application's own reset.

The generation is not a record field. Each record carries the generation beside the record, outside its fields, as the microfrontend mark travels, so the frozen copy a connector receives does not carry the generation.

**Input**: The creation of the client; a request to start a new generation; or a read of the current generation

**Output**: At creation, the client's first generation; for a new generation, a higher generation and the pending list empty; for a read, the current generation

**Steps**:
1. [x] - `p1` - **IF** the client is being created, take the counter's number as the client's first generation, raise the counter by one, and **RETURN** nothing - `inst-gen-create`
2. [x] - `p1` - **IF** the call is a read, **RETURN** the current generation. The events manager reads the generation for each record that manager builds, as `cpt-frontx-telemetry-algo-consent-gate-record-generation` defines, and a flow tracker in the shell reads the generation through the client at `start` and on every later call, as `cpt-frontx-telemetry-featstatus-flow-events` defines. **ELSE** start a new generation, as the steps below say - `inst-gen-read`
3. [x] - `p1` - Take the counter's number as the generation and raise the counter by one. After this step every record of an earlier generation is of an older generation - `inst-gen-raise`
4. [x] - `p1` - Empty the pending list: drop every pending record, in the shell limit and in the microfrontend limit, without passing the record. A release that is scheduled finds the list empty; no portion and no page-hide pass runs at that moment, since each is a gate operation and so is the change that starts the generation - `inst-gen-empty`
5. [x] - `p1` - **RETURN** nothing - `inst-gen-return`

### The Generation A Record Carries

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-record-generation`

This algorithm attaches to `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`. The gate's stage and the pending list take each record's generation beside the record and, for a microfrontend record, its microfrontend mark; this feature defines that hand-off. A record made before start does not reach the gate's stage: the hand-off keeps the record from connectors, so its generation is never compared. The algorithm covers the shell's own records: those the shipped `logEvent`, the plugins, automatic capture and every surface this design adds make. A record from the microfrontend receiver carries the generation its reporter stamped, which `cpt-frontx-telemetry-featstatus-microfrontend-reporting` owns, and reaches the gate's rules with the generation beside it in the same way.

**Input**: A record the events manager builds for the shell, at step `inst-shipped-build-steps` of `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`

**Output**: The record handed toward connectors with the generation the record was made in beside the record

**Steps**:
1. [x] - `p1` - When the events manager builds the record, read the current generation, using `cpt-frontx-telemetry-algo-consent-gate-generation`, and keep the generation beside the record, outside its fields. No plugin, hook or collector sees the generation, and no plugin can set or change it - `inst-rgen-stamp`
2. [x] - `p1` - Carry the generation with the record through enrichment, and hand both to the consent gate's stage at step `inst-hand-toward-connectors` of `cpt-frontx-telemetry-algo-connector-delivery-record-handoff`, which passes it to `cpt-frontx-telemetry-algo-consent-gate-apply-rules`. A record that a reset or a denial overtakes after the record was built, such as one the consent check at step `inst-rules-stale-check` of those rules applies, keeps its older generation and is dropped at step `inst-rules-check-generation` - `inst-rgen-carry`
3. [x] - `p1` - Keep the generation beside the frozen copy in the pending list, as step `inst-hold-add` of `cpt-frontx-telemetry-algo-consent-gate-hold` says. Dispatch passes the copy without the generation, so no connector receives the generation - `inst-rgen-keep`
4. [x] - `p1` - **RETURN** nothing - `inst-rgen-return`

### Declared-Call Data Cap

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-gate-data-cap`

The events manager sets the declared-call mark when the events manager builds a record, as for the generation, and the gate's stage takes the mark beside the record. The check runs inside `cpt-frontx-telemetry-algo-consent-gate-apply-rules`, right after step `inst-rules-copy` and before step `inst-rules-strip`, so the check measures only a record the rules then pass or keep pending. A record the rules drop for the record's generation, for the pause or for the consent state is never measured and raises no notice. Where no connector has a handler for a record, the stage returns at the stage's first step, so nothing is measured; a client without application connectors is such a client, and that client's records reach only the collector queue. The receiver applies the same cap to a microfrontend entry before the record is made, at step `inst-ec-measure` of `cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check`; the gate measures the enriched record again, because a plugin can add to the record's data. The shipped `logEvent`, a plugin's event logger and the shipped automatic capture are outside the cap: records from these three carry no mark.

**Input**: A record built by the events manager; at the check, the frozen copy the rules have just made and the declared-call mark beside the record

**Output**: The copy going on to `inst-rules-strip`, or dropped with a development notice

**Steps**:
1. [x] - `p1` - When the events manager builds a record from a declared call, keep the declared-call mark beside the record, outside the record's fields, as step `inst-rgen-stamp` of `cpt-frontx-telemetry-algo-consent-gate-record-generation` keeps the generation. A record from the shipped `logEvent`, from a plugin's event logger or from the shipped automatic capture gets no mark. No plugin, hook, collector or connector sees the mark, and no plugin can set or change the mark - `inst-cap-mark`
2. [x] - `p1` - Carry the mark with the record through enrichment, and hand the mark to the consent gate's stage with the record and the record's generation at step `inst-hand-toward-connectors` of `cpt-frontx-telemetry-algo-connector-delivery-record-handoff` - `inst-cap-carry`
3. [x] - `p1` - **IF** the record has no declared-call mark - `inst-cap-check-mark`
   1. [x] - `p1` - Go on to step `inst-rules-strip` without measuring - `inst-cap-skip`
4. [x] - `p1` - **ELSE** serialize the `data` of the frozen copy as JSON and count the UTF-8 bytes of the result. Absent data measures 0 bytes. The copy holds JSON-like values only, so no `toJSON` method runs - `inst-cap-measure`
   1. [x] - `p1` - **IF** the data measures more than 2048 bytes - `inst-cap-check-over`
      1. [x] - `p1` - Drop the copy: the copy is neither passed nor kept pending - `inst-cap-drop`
      2. [x] - `p1` - **IF** the build is the development build, show one development notice for this record, naming the record's event name and saying that the record's data is over 2048 bytes - `inst-cap-notice`
      3. [x] - `p1` - **RETURN** nothing from the rules - `inst-cap-return-dropped`
   2. [x] - `p1` - **ELSE** go on to step `inst-rules-strip`; data of exactly 2048 bytes goes on - `inst-cap-go-on`
5. [x] - `p1` - **RETURN** nothing - `inst-cap-return`

## 4. States (CDSL)

### Consent State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-consent-gate-consent-state`

**States**: unknown, granted, denied

**Initial State**: unknown

The set state moves as `setConsent` and the consent check say. The effective state is read from the set state: with `unsetCountsAsGranted` on, unknown reads as granted. A transition passes the new effective state to connectors only where the effective state changes.

**Transitions**:
1. [x] - `p1` - **FROM** unknown **TO** granted **WHEN** `setConsent('granted')` is called; connectors receive the consent change, then the held identity, inside the call, and then the pending records in portions in later tasks - `inst-cs-unknown-granted`
2. [x] - `p1` - **FROM** unknown **TO** denied **WHEN** `setConsent('denied')` is called, or the consent check applies a missed denial; a new generation starts, which empties the pending list, connectors receive the consent change, and the held identity is dropped - `inst-cs-unknown-denied`
3. [x] - `p1` - **FROM** granted **TO** denied **WHEN** `setConsent('denied')` is called, or the consent check applies a missed denial; a new generation starts, which empties the pending list, and connectors receive the consent change - `inst-cs-granted-denied`
4. [x] - `p1` - **FROM** granted **TO** unknown **WHEN** `setConsent('unknown')` is called; with `unsetCountsAsGranted` off connectors receive the consent change, with the option on nothing changes and nothing is passed - `inst-cs-granted-unknown`
5. [x] - `p1` - **FROM** denied **TO** granted **WHEN** `setConsent('granted')` is called; connectors receive the consent change, and the re-grant marker stays raised - `inst-cs-denied-granted`
6. [x] - `p1` - **FROM** denied **TO** unknown **WHEN** `setConsent('unknown')` is called; with `unsetCountsAsGranted` off connectors receive the consent change and records wait in the pending list again, with the option on this is a change to granted - `inst-cs-denied-unknown`
7. [x] - `p1` - **FROM** any state **TO** the same state **WHEN** `setConsent` is called with that state; nothing is passed - `inst-cs-same-state`

### Re-Grant Marker State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-consent-gate-regrant-marker`

**States**: lowered, raised

**Initial State**: lowered

**Transitions**:
1. [x] - `p1` - **FROM** lowered **TO** raised **WHEN** the effective state changes to denied - `inst-rm-raise`
2. [x] - `p1` - **FROM** raised **TO** lowered **WHEN** the gate passes an identity change that sets an identity to dispatch; while raised, every record the gate receives loses the user fields at receipt, and records received after the lowering keep the user fields - `inst-rm-lower`
3. [x] - `p1` - **FROM** raised **TO** raised **WHEN** a cleared identity change is passed or a grant happens without an identity; the marker stays raised - `inst-rm-stay`

### Pause State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-consent-gate-pause`

**States**: reading, paused

**Initial State**: reading; paused when the read at start fails

A locked gate stays reading and never pauses. The destroy drop ends both states.

**Transitions**:
1. [x] - `p1` - **FROM** reading **TO** paused **WHEN** a read of the consent source fails; connectors receive unknown once when the effective state was granted or unknown, and nothing when it was denied; nothing is released or added, and the identifier store touches no stored identifier because of the failure - `inst-pz-pause`
2. [x] - `p1` - **FROM** paused **TO** paused **WHEN** another read fails; nothing reaches connectors, and a development notice is shown at most once a minute - `inst-pz-again`
3. [x] - `p1` - **FROM** paused **TO** paused **WHEN** the application sets a denial; the denial takes effect at once and in full, the identifier store included, and starts a new generation, which empties the pending list. A grant or unknown the application sets waits for the end of the pause as the tab-set state, and an `identify` waits as the kept identity - `inst-pz-denial`
4. [x] - `p1` - **FROM** paused **TO** paused **WHEN** the application resets the identity; a new generation starts, which empties the pending list, the kept identity is dropped, connectors receive the cleared identity change at once, and the identifier store removes the stored pair and its markers at once - `inst-pz-reset`
5. [x] - `p1` - **FROM** paused **TO** reading **WHEN** a read succeeds; the consent check applies the state that will be in force, which is this tab's own consent change that is not stored yet when the check keeps that change, and the answer read otherwise, so granted resumes the release, unknown keeps the list pending, or empties the list when `holdWhileUnknown` is off, and a denial or a changed revocation marker empties the list - `inst-pz-end`

### Release State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-consent-gate-release`

**States**: idle, scheduled, running

**Initial State**: idle

At most one portion is scheduled or running at a time. The destroy drop cancels a scheduled portion and closes the `MessageChannel`.

**Transitions**:
1. [x] - `p1` - **FROM** idle **TO** scheduled **WHEN** a grant is applied, a consent write of this tab finishes with records pending, a pause ends under a grant, or a record joins the pending list under a grant, at once or when the running gate operation ends, while no consent write is outstanding - `inst-rs-schedule`
2. [x] - `p1` - **FROM** scheduled **TO** running **WHEN** the posted message arrives in a later task and the consent check leaves consent effectively granted, the gate not paused and no consent write outstanding - `inst-rs-run`
3. [x] - `p1` - **FROM** scheduled **TO** idle **WHEN** the posted message arrives and the state does not allow a release, or a denial or a change to unknown cancels the portion - `inst-rs-cancel`
4. [x] - `p1` - **FROM** running **TO** scheduled **WHEN** the portion ends with records still pending and the state still allows a release - `inst-rs-next`
5. [x] - `p1` - **FROM** running **TO** idle **WHEN** the list is empty, delivery closed, or the state does not allow a release - `inst-rs-end`
6. [x] - `p1` - **FROM** scheduled **TO** idle **WHEN** a pause starts; the scheduled portion is cancelled. A running portion has ended by then, since the check that pauses waits for it - `inst-rs-pause`
7. [x] - `p1` - **FROM** idle, scheduled or running **TO** idle **WHEN** the destroy drop runs; a scheduled portion is cancelled and the `MessageChannel` is closed - `inst-rs-destroy`

## 5. Definitions of Done

Unit tests that need to see what a connector cannot, such as the pending list's size, the held identity or the kept identity, are tests on the gate module itself. Those tests read those values through an internal accessor that is not part of the public API. Tests of the release drive browser tasks with a `MessageChannel` stand-in that delivers each posted message in a separate step, so a test can assert what happened inside a call and in each later task. Tests that need a consent source use the fake source and writer and the Web Locks stand-in the consent-source feature describes.

### No Delivery Before A Grant

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-no-delivery-before-grant`

While the effective state is unknown or denied, the gate **MUST NOT** pass any record or any set identity change to a connector. This rule holds for every record kind, error events included. A record passes to dispatch at once only while the effective state is granted. The collector path **MUST** stay as it is.

**Verification**: Unit tests supply a test connector, leave consent unset, and record events, call `identify`, and record error events. The tests assert the connector receives no record and no identity. The tests set consent to denied and repeat, with the same result.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`
- `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`
- `cpt-frontx-telemetry-flow-consent-gate-set-consent`

**Touches**:
- Entities: `Record`, `Connector`, `TelemetryConsentState`

### A Grant Releases What Waited, In Order

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-grant-releases-in-order`

On a change of the effective state to granted, the gate **MUST** pass the consent change first, then the held identity if there is one, inside the consent call, and then the pending records in the order they arrived at the gate, in later tasks. Records made while records are pending **MUST** follow the pending records.

**Verification**: A unit test records several events and calls `identify` while consent is unknown, then sets consent to granted. The test asserts that, when the call returns, the test connector has received the consent change and the identity and no record; that the records then arrive once each and in order in the following tasks; and that a record made after the grant while records are still pending arrives after the pending records. A second identify before the grant is asserted to replace the first, so only the latest identity is passed.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-algo-consent-gate-release`
- `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`

**Touches**:
- Entities: `Record`, `Connector`

### Unset Counts As Granted

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-unset-counts-as-granted`

With `unsetCountsAsGranted` on, the effective state **MUST** be granted whenever the set state is unknown, whether never set or set to unknown. Records and the identity **MUST** reach connectors at once and nothing **MUST** wait for an answer.

**Verification**: A unit test creates the client with the option on and sets no consent. The test records events and calls `identify`, and asserts the test connector receives each record and the identity at once. A unit test on the gate module reads the pending list's size and the held identity through the internal accessor and asserts both are empty. With consent set to unknown, both tests assert that nothing is passed and nothing waits.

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

### The Pending List Is Bounded

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-hold-bound`

The pending list **MUST** keep at most 1000 of the shell's own records, first in, first out by arrival at the gate; this is the shell limit. When the shell limit is full, adding a shell record **MUST** drop the oldest pending shell record, also while a release runs. In a development build, the first such drop **MUST** show one development notice, and no later drop shows another. The production build **MUST** show none.

**Verification**: A unit test records 1005 events while consent is unknown, then grants consent and lets the release run. The test asserts the test connector receives the newest 1000 in order and that the first five are gone. A test grants with 1000 records pending, records 150 more shell records after the first portion, and asserts that the 50 oldest records not yet passed are dropped and the size never exceeds 1000. A unit test on the gate module asserts that the shell limit's size, read through the internal accessor, never exceeds 1000. Under the development build the test asserts one notice; under the production build the test asserts none.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-hold`

**Touches**:
- Entities: `Record`

### Holding Switched Off

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-holding-off`

With `holdWhileUnknown` off, a record made while the effective state is unknown **MUST** be dropped, also a microfrontend's record that arrives after a later grant, and a change to unknown **MUST** empty the pending list, also when a pause has told connectors unknown before the change. The held identity does not depend on this option. A grant then passes the consent change and any held identity, but none of the records made before the answer.

**Verification**: A unit test sets the option off, records events and calls `identify` while consent is unknown, and grants consent. The test asserts the test connector receives the consent change and then the identity, and none of those records, and receives records made after the grant. A test with a record pending behind an outstanding write has another tab store unknown, once after a failed read paused the gate and once without a pause, grants consent and asserts that the record never reaches the connector. Client-level tests in `src/__tests__/droppingPeriod.test.ts` pipe a real reporter into the client. One records a dialog in the microfrontend while consent is unknown, grants 500 ms later and lets the reporter's timer hand the dialog over, and asserts that the connector receives no dialog. Others assert that a microfrontend record made after the grant arrives, that one made in a second unknown period does not, and that with `unsetCountsAsGranted` on one made while the state is unset does.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`
- `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`

**Touches**:
- Entities: `Record`

### A Denial Drops What Waited

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-denial-drops`

On a change of the effective state to denied, the gate **MUST** start a new generation, which empties the pending list, before the gate passes the consent change, and **MUST** drop the held identity. A later grant **MUST NOT** pass any of the dropped records or that identity. This rule **MUST** hold for a denial the application sets, one the application sets while the gate is paused, one a connector handler asks for, and a missed denial the consent check applies.

**Verification**: A unit test keeps records pending and holds an identity while consent is unknown, sets denied, and asserts the test connector receives the consent change and nothing else. The test then grants consent and asserts none of the earlier records or the earlier identity is passed. A unit test on the gate module gives the connector a consent handler that reads the pending list's size and the generation through the internal accessor when the handler receives denied, and asserts an empty list and a generation one higher than before the call. The same assertions hold when the denial is set while the gate is paused, asked for by a record handler, and applied by the consent check as a missed denial.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-algo-consent-gate-generation`
- `cpt-frontx-telemetry-state-consent-gate-consent-state`
- `cpt-frontx-telemetry-state-consent-gate-pause`

**Touches**:
- Entities: `Record`, `Connector`, `Generation`

### The Start Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-start-pass`

At the start attach point, the gate **MUST** pass every connector with a consent handler the effective state once, even when the state never changes.

**Verification**: Unit tests start clients whose consent source answers unknown, unknown with `unsetCountsAsGranted` on, and denied after `setConsent('granted')` before start. The tests assert each test connector's consent handler is called once at start, with unknown, granted and denied in turn, before the page listeners are installed, and that a connector without the handler is skipped.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### The Start Pass Shows A Development Hint

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-start-hint`

At the start pass, when at least one connector has a record handler and the effective state is not granted, the development build **MUST** show one notice that says what happens to records for connectors. With unknown and holding on, the notice says those records wait, up to 1000 of the shell's own records and up to 500 microfrontend records, until `setConsent('granted')`, or that `consent.unsetCountsAsGranted` passes them at once. With unknown and holding off, or with denied, the notice says those records are dropped until `setConsent('granted')`. The development build **MUST** show nothing when the state is granted, when no connector has a record handler, or when the gate is locked.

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

`resetIdentity()` **MUST** clear the identifier the shipped user-info path stamps, through a clear operation on the user-info manager. `resetIdentity()` **MUST** start a new generation, which empties the pending list, drop any held identity and the identity kept during a pause, and, after start, pass a cleared identity change to every connector inside the call, whatever the consent state and also while the gate is paused, never stopped between two connectors. A reset before start **MUST** start a generation and pass nothing to connectors, at the call or at the start pass. A locked gate **MUST** pass connectors nothing. A call from a connector handler **MUST** pass the cleared identity change when the call runs, right after the running gate operation. No cleared identity **MUST** be held for a later grant. A passed cleared identity **MUST NOT** lower the re-grant marker. A record made before the reset **MUST NOT** be passed after the reset, with the next user's identity or without one. In a client with application connectors, a reset also has the identifier store replace the session and the device identifier; that call is held to `cpt-frontx-telemetry-dod-identifier-storage-gate-tells-store`.

**Verification**: Unit tests identify the user, reset, and assert later records carry no `context_user_id`. Unit tests with a test connector call `resetIdentity()` under granted, under unknown with holding on, under unknown with holding off, under denied and while the gate is paused, and assert each time that the connector received the cleared identity change before the call returned. A test in each of the four locked-gate causes asserts that the connector receives no identity change for a reset. A unit test identifies A under granted, sets unknown, calls `resetIdentity()`, then sets granted, and asserts the connector receives the cleared identity change inside the reset call and only the consent change on the grant. A unit test identifies A while consent is unknown, records an event, calls `resetIdentity()`, then sets granted, and asserts the pending record never reaches the connector. A unit test on the gate module reads the pending list's size, the held identity and the generation through the internal accessor after a reset, and asserts an empty list, no held identity and a generation one higher.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-algo-consent-gate-generation`
- `cpt-frontx-telemetry-flow-consent-gate-identify-reset`
- `cpt-frontx-telemetry-flow-consent-gate-connector-reads`
- `cpt-frontx-telemetry-state-consent-gate-pause`

**Touches**:
- Entities: `Record`, `Connector`

### The Re-Grant Rule

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-regrant-removal`

After a denial, the gate **MUST** remove the six user fields, leaving `context_user_data`, from every record the gate receives and then passes or keeps pending, until the application supplies an identity again and the gate has passed that identity. A pending record **MUST** keep that decision when it is released. The result **MUST** be a new frozen object that reuses the copy's frozen nested values. Records received after the identity is passed **MUST** keep their user fields.

**Verification**: Unit tests use a plugin that adds all six user fields to every record, because the shipped path stamps only `context_user_id`. A first test identifies the user, denies, grants, and records an event. The test asserts the connector's record has none of the six fields, keeps `context_user_data`, and is frozen. The test then identifies again and asserts the identity change is passed and the next record carries the user fields. A second test runs this sequence: identify A under granted, deny, set unknown, record events that wait in the pending list, identify B, grant. The test asserts the connector receives the consent change, then B, then the pending records with none of the six user fields, and that records made after B was passed carry B. A third test, on the gate module, asserts that a nested object in the stripped record is the same reference as in the copy. A fourth test runs identify A, deny, grant, `resetIdentity()`, then records an event, and asserts the record still has none of the plugin-added user fields, so the reset did not lower the marker.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-regrant-removal`
- `cpt-frontx-telemetry-state-consent-gate-regrant-marker`

**Touches**:
- Entities: `Record`

### An Identity Supplied Before Start Is Kept

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-identity-before-start`

Before the consent start pass is reached, the gate **MUST** keep the latest identity unless the effective state is denied, which drops it, and a denial **MUST** also drop an identity already kept; and `resetIdentity()` before start **MUST** clear what the gate keeps. At the start pass, after passing the effective state, the gate **MUST** pass the kept identity at once if the state is granted, keep the identity held if unknown, and drop the identity if denied. When a connector handler told of a granted state asks for a consent change that ends the grant: to denied, or to unknown unless unknown counts as granted, the gate **MUST NOT** pass the kept identity: the waiting change drops the identity or leaves the identity held.

**Verification**: A unit test sets `unsetCountsAsGranted`, calls `identify` before start, and starts. The test asserts the test connector receives the consent state and then the identity at start. Further tests assert that a second identify before start replaces the first, that a reset before start leaves nothing to pass, that an unknown state keeps the identity for a later grant, and that a denied state drops the identity. Two sequences end with no identity passed at start: identify, deny, grant, start; and deny, identify, grant, start. Unit tests on the gate module read the kept identity through the internal accessor. Unit tests on the gate module have a handler ask for denied, and for unknown, when the start pass tells the handler the granted state, and assert that the identity is dropped and held in turn; with `unsetCountsAsGranted` on, the tests assert that asking for unknown leaves the identity passed.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-identity-through-gate`
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### The Destroy Drop And The Closed Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-destroy-drop`

The entry points `setConsent`, `identify`, `resetIdentity` and the start pass **MUST** first check whether the client is destroyed, and if so return at once with nothing kept, held or passed. Applying the rules **MUST** check only whether the gate is closed, so a record a plugin's destroy hook makes, before the gate closes, is still passed, held or dropped by the effective state. The client's destroyed state is set the moment `destroy()` begins. At the destroy attach point, the gate **MUST** drop its pending records, held identity, kept identity and queued calls, and **MUST** mark itself closed as a second guard. Nothing **MUST** reach a connector after dispatch closes. Dispatch's closed state **MUST NOT** count as before start.

**Verification**: A unit test on the gate module keeps records pending and holds an identity, destroys the client, and reads the pending list's size, the held identity and the kept identity through the internal accessor; all are empty. The connector received flush and shutdown and none of the pending records or the held identity. The test then calls `setConsent('granted')` and asserts nothing reaches the connector. A test calls `identify()` after destroy and asserts, through the accessor, that nothing is kept. A test has a connector whose `onShutdown` calls `setConsent('granted')` with records pending, and asserts nothing is released.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Touches**:
- Entities: `Record`, `Connector`

### The Same Effective State Passes Nothing

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-same-state-passes-nothing`

Setting a state that leaves the effective state unchanged **MUST** pass nothing to any connector and leave the pending list as it is. A call before start **MUST** reach no connector until the consent start pass; in a client with application connectors the state the consent source answers at start replaces the state that call set.

**Verification**: Unit tests call `setConsent('granted')` twice and assert one consent change. With `unsetCountsAsGranted` on, the tests call `setConsent('unknown')` and assert nothing is passed. The tests call `setConsent` before start and assert no connector is called until start, when the start pass gives the state the consent source answers.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-flow-consent-gate-set-consent`

**Touches**:
- Entities: `TelemetryConsentState`, `Connector`

### The Consent Handler Receives A Typed State

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-typed-consent-change`

A connector's `onConsentChange` handler **MUST** receive a `TelemetryConsentState`, one of `'unknown'`, `'granted'` or `'denied'`, and the handler's parameter type **MUST** be `TelemetryConsentState`.

**Verification**: A type test assigns a handler typed with `TelemetryConsentState` to the connector contract and fails the build if the assignment does not compile. A unit test asserts the values received at start and at each change are only those three strings.

**Implements**:
- `cpt-frontx-telemetry-flow-consent-gate-connector-reads`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### A Check Waits For The Running Operation

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-deferred-check`

A consent check, a page-hide pass and a destroy asked for while a gate operation runs **MUST** wait for that operation and **MUST** run once, before control returns to the caller of the outermost operation. A check, the one of a page-hide pass included, and a destroy **MUST** run right after the operation, before the calls that wait in the gate. The pass itself **MUST** run after those calls, and its flush request after the calls the pass's own handlers make too, so every connector hears of a change a handler asked for before its flush. A page hide the consent source causes while a consent check reads the source **MUST** follow the same order, so every connector also hears of a denial or a reset that read returns before its flush, and **MUST NOT** add a pass or a flush when the check is the check of a page-hide pass. A page hide the source or the writer causes while a denial or a reset is stored at its call **MUST** follow the same order, so every connector hears of that denial, or of that reset and the user an `identify` passes after the reset, before its flush. A consent check and the steps of a consent write after its lock **MUST** each run as one gate operation, so no check finds applied markers, a write's stored markers or the identifier store halfway through another one. A connector handler that asks for a check **MUST** leave connectors told, and the answer stored, as without it, with two exceptions. A grant, an unknown or an `identify` asked for before that check finds a denial another tab stored meanwhile is dropped. A check that ends a pause ends it before the calls that wait, so an identity and then a grant given on hearing the pause reach connectors in the order they were given, and the identity is not kept until after the grant. Several requests **MUST** make one check, and one outermost operation **MUST** run at most 100 kept checks and at most 100 kept passes. After a handler calls destroy, no connector **MUST** get a record or a set identity before the running operation has ended, a consent change or a cleared identity being passed **MUST** still reach every connector, a later call into the client **MUST** be ignored until destroy's own steps run, and the client **MUST** be closed, with its last pass, flush and shutdown done, when the outermost operation returns. While destroy runs its consent check, the waiting calls and its last pass, whoever called destroy, a grant, an unknown and an `identify` a connector handler asks for **MUST** be neither told nor stored, and a denial and a reset a handler asks for **MUST** be told to every connector and stored at its call, both before the flush; from that flush on every call **MUST** be ignored. A call the consent source makes during a check **MUST** run behind the calls that wait, so the later call decides.

**Verification**: Tests in `src/__tests__/consentCheckDeferral.test.ts` run each scenario with a handler that asks for no check, for one by a page hide, a page show and a visible page, and for several, and assert the same told sequence and stored answer: an own grant not stored yet over a denial and a grant of another tab, a found reset, a reset and a denial found by one read, an own reset write and an own denial write that find a change, and two resets in a row. A test stores a second denial while the first is told and asserts that a grant asked for in between is dropped when a check was asked for, and followed by the denial when none was. Tests hide the page in the handler that makes a denial, a reset, a grant under unknown and an `identify`, before and after the call, also behind more than 100 calls, in a flush handler, in a handler of the pass and in a report recorded while the page is hidden, and assert that both connectors hear of the call before their flush, that a grant's held records pass before it and that nothing from before a reset does; a page hide with nothing waiting reads once and flushes once. Tests have the consent source hide the page while a check reads the source, with a denial, a reset and an `identify` waiting, with a page hide the handler asked for in the same operation, and with a denial, a reset and a grant that read returns, and assert the same order and one flush; a source that hides the page in every read makes one flush for each check. Tests have the source and the writer hide the page while a denial, a reset and the reset an `identify` of another user implies are stored at the call, and assert that both connectors hear of the change before one flush, with the change stored, and that `onReportContextChange` and then `onIdentityCleared` follow the flush. Tests assert one check for several requests, one flush after the pass, the order of a destroy a handler calls with a second connector and with calls before and after it, a destroy while a check tells of a reset, and that a handler that asks for a check at every change comes to rest after 100 kept checks. Tests exhaust the queue's limit with `identify` calls and with invalid values only and assert that a later denial is told and stored, a later grant passes records, and destroy flushes and shuts down each connector once. Tests assert that a flush handler that hides the page every time is never called inside itself and comes to rest, that destroy flushes once although a flush handler hides the page, and the order of a destroy a flush handler calls. A test pins the order after a pause. Tests have the consent source make a call in a check a handler asked for, after the handler made one, and assert that the later call decides. Tests make each call from a record handler of destroy's last pass, with destroy called by a handler and by the application, and assert that a denial and a reset are told to both connectors and stored before the flush, also behind more than 100 calls, that a grant, an unknown and an `identify` are neither told nor stored, that a handler that denies and resets at every change comes to rest, and that a call from destroy's flush is ignored. The seeded random walk in `src/__tests__/consentFuzz.test.ts` has handlers ask for checks and destroy the client.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-operation-queue`
- `cpt-frontx-telemetry-algo-consent-gate-delivery-open`
- `cpt-frontx-telemetry-algo-consent-source-check`
- `cpt-frontx-telemetry-algo-consent-source-write`

**Touches**:
- Entities: `Consent state`, `Connector`

### One Operation At A Time

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-serialized-operations`

The gate **MUST** run one operation at a time, a release portion and the page-hide pass included. A `setConsent`, `identify` or `resetIdentity` call that arrives while a gate operation is running **MUST** be queued and run in arrival order right after the outermost operation ends. Every connector **MUST** see the same order of consent changes. A portion **MUST** take each record off the pending list before passing that record, so no record is passed twice, and **MUST** end at once when a handler's call closes delivery; the records not yet taken **MUST** stay pending for the call to act on. The flush request and the shutdown request **MUST** each be an operation too, so a call from a flush or shutdown handler waits. The gate **MUST** take the next call whatever an operation, a queued call or the queue's limit did, also when the limit leaves nothing to run. A throw from an operation or from a queued call **MUST NOT** strand the queue: every queued call still runs in arrival order, the gate is left not busy, and the first error is rethrown to the outermost caller.

**Verification**: A unit test supplies connectors whose `onConsentChange` calls `setConsent('denied')` during a grant. The test asserts every connector ends with granted and then denied in that order, and that no record reaches a connector. A second test supplies a connector whose record handler calls `setConsent('denied')` during a portion. The test asserts the portion stops after that record, the denial applies and empties the list, and no record or identity is passed twice. A further test asks for unknown instead and asserts the records not yet passed stay pending and reach the connector on the next grant. A test sets an invalid value from a record handler, and one with `unsetCountsAsGranted` on asks for unknown from a consent handler and a record handler; both assert that the held identity and every pending record are passed. Tests have a consent handler told of a grant identify another user, or reset, and then ask for unknown, and assert that the next grant does not pass the earlier identity. A third test throws inside an operation with calls queued behind it, and asserts the queued calls ran in order, the gate is not busy afterwards and the error reached the caller.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-operation-queue`
- `cpt-frontx-telemetry-algo-consent-gate-release`

**Touches**:
- Entities: `Record`, `Connector`, `TelemetryConsentState`

### The Queue Drain Is Capped

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-queue-drain-limit`

The outermost gate operation **MUST** run at most 100 queued calls. When that limit is reached, the gate **MUST** drop the rest of the queue and, in the development build, show one notice the first time this happens. From the dropped calls the gate **MUST** still apply the last denial and the last reset, if there are any, then the last consent change to a valid state, and then, after the reset, the last `identify` when neither a reset nor a denial was asked after it and the consent state as of that `identify` was not denied, holding that `identify`, as any identify, while an unknown waits. Once a handler asked for a denial or the tab learned another tab's denial while these calls ran, no grant, unknown or `identify` among them **MUST** run, and once a check found a reset of another tab meanwhile, no `identify` among them, since such a denial or reset is newer. A denial the tab knows already, read again, **MUST NOT** drop any of them. When a handler asks for a denial while these calls run, the gate **MUST** apply that denial too, and what a check finds of another tab **MUST** be applied. When that last consent change is a grant and a handler asks for unknown, with no denial asked for, the gate **MUST** run that change to unknown too, unless unknown counts as granted, and then a denial asked for while the change to unknown runs. The gate **MUST** drop every other call made past the limit, every other `identify` included, so a denial or a reset that waits when the limit is reached is never lost, the gate still stops, and connectors end on the identity the records carry. A user a handler identifies in place of another while these calls run is the exception: that call is dropped, the records carry that user, and connectors keep the last identity they were told, the cleared one after a kept reset, until the next identity change. A reset a handler asks for while these calls run is dropped in the same way. At most 100 calls that wait when a connector handler destroys the client run while the client is closing, and then the calls kept by the same rule **MUST** run, so a denial and a reset are told and stored.

**Verification**: A unit test supplies a connector whose `onConsentChange` flips consent between granted and denied on every call. The test asserts the first `setConsent` returns, one notice is shown, the queue is empty afterwards, and a later run shows no second notice. A unit test supplies a connector whose `onConsentChange` on a grant calls `identify` more than 100 times, then `resetIdentity()` and then `setConsent('granted')`; the test asserts the reset was applied and no dropped `identify` reached the connector. A unit test with a denial among the dropped calls followed by a grant asserts the gate applied the denial and then ends granted. A unit test supplies a connector that, past the limit, answers the kept grant with `setConsent('denied')` and answers that denial with `setConsent('granted')`. The test asserts the gate ends denied. A unit test supplies a connector that, past the limit, asks for unknown when told of the kept grant, and asserts that the gate ends unknown and that the next grant passes the held identity and the pending records. A client test has a check grant past the limit and the connector answer with unknown, and asserts unknown told and stored. A unit test has the connector answer that unknown state with a denial and asserts the gate ends denied with nothing held. A unit test queues an invalid value after a denial past the limit and asserts the gate ends denied. Client tests in `src/__tests__/consentCheck.test.ts` have a handler deny and then run a check that finds another tab denied and granted, with the denial among the dropped calls, asked for by the handler of the kept reset, and before the limit; each asserts that connectors end denied and the denial is stored. A client test asserts that a grant and then a denial of another tab, each found by a check a handler asked for, are told in that order. Client tests have a handler make the tab read a denial it knows already and assert that the grant asked for stays. Client tests, each past the limit and before it, have a handler deny on hearing the kept reset, and on hearing a kept denial, with an older grant queued, and assert that connectors end denied and the denial is stored; and have the handler of the kept reset run a check that finds another tab's reset, and assert a further cleared identity, a new pair and that no record from before that reset is passed. A client test identifies 150 different users from one connector handler and asserts that connectors end on the last user and that a record made afterwards carries that user; with a `resetIdentity()` asked after those calls, connectors end on the cleared identity and the record carries no user. A unit test asserts that a kept `identify` is held while a kept unknown waits and passed at the next grant.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-operation-queue`

**Touches**:
- Entities: `Connector`, `TelemetryConsentState`

### Invalid Input And Non-Blocking Calls

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-input-validation`

`setConsent` with a value other than `'unknown'`, `'granted'` or `'denied'` **MUST** change nothing, pass nothing, and go to the shipped logger as an error. `setConsent`, `identify` and `resetIdentity` **MUST** never throw. `setConsent` and `resetIdentity` **MUST** return nothing awaitable, and `identify` **MUST** keep its shipped return value, the client, so calls can be chained. This DoD covers `cpt-frontx-telemetry-nfr-non-blocking-emission` for the client methods.

**Verification**: Unit tests call `setConsent` with an invalid value and assert the state, the pending list and the connectors are unchanged and the logger received one error. The tests call all three methods with connectors that throw and assert no call throws. The tests assert `setConsent` and `resetIdentity` return `undefined` and that `identify(id)` returns the client, with a chained call working.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-flow-consent-gate-identify-reset`

**Touches**:
- Entities: `TelemetryConsentState`

### Nothing Is Copied For A Dropped Record

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-drop-before-copy`

The gate **MUST** read the effective state before it copies a record. A record that will be dropped, because the state is denied or unknown with holding off, **MUST** be dropped without copying or stripping, so no copy failure is logged for that record. The copy step of the connector-delivery stage runs only for a record that is passed or kept pending.

**Verification**: A unit test records an event whose data holds a function, under denied and under unknown with holding off, and asserts the logger reports no copy failure. Under granted and under unknown with holding on, the test asserts the failure is reported once and no connector receives the record.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`

**Touches**:
- Entities: `Record`

### The Time A Denial Ended Is Kept

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-denied-end`

The gate **MUST** keep, as the denied-end time, the time on the page's monotonic clock of the start pass, of every change of the effective state from denied to granted, or to unknown with holding on, and, with holding off, of every change from unknown to granted, whether the change comes from the application's `setConsent`, from a state the client reads from the consent source, or from the consent source's answer at start ending a denial set before start. The gate **MUST** keep no time before the first of these, and a locked gate **MUST** keep none. With holding on, a change between granted and unknown **MUST** leave the kept time as it is. The gate **MUST** keep the start and the end of each pause that ended after the denied-end time, at most 100 of them, and past 100 **MUST** take the end of the oldest as the denied-end time. The gate **MUST** answer, for a production time, whether that time is at or before the denied-end time or within a kept pause with both edges included. The times **MUST** be reachable through the gate's internal accessor only, never through the public client API.

**Verification**: Unit tests on the gate module, with the page clock driven through fake timers, read the time through the internal accessor. The tests assert there is none before any denial and none while denied, that a grant and a set to unknown after a denial each keep the time the call ran at, that unknown to granted keeps the earlier time, that with `unsetCountsAsGranted` on a set to unknown after a denial keeps its time, that the consent source's answer at start keeps the time when it ends a denial set before start, that a grant after the system clock was set back an hour keeps the page-clock time, and that a locked gate keeps none, also after its start pass. The tests also assert that the start pass keeps its time under each stored state; that with holding off a change from unknown to granted keeps the time, and a change from denied to unknown or from granted to unknown does not; that with `unsetCountsAsGranted` on a change between unknown and granted keeps none; that both edges of a pause and the time between them count as dropped and the millisecond on either side does not; and that a 101st pause moves the denied-end time to the end of the first. A client-level unit test denies and then grants in one client, delivers the tab messages to a second client on the same stored answer, and asserts that an entry the second client receives, produced during the denial, reaches no connector while one produced after the grant does, so the change read from the consent source kept the time. Further client-level tests, with `unsetCountsAsGranted` off and on, end a denial after a pause: one set before start with a source that throws at start and then returns granted or unknown, or with a grant set during the pause, one set after start, one set during the pause and one found from another tab. More tests end the denial through the stale check of an `identify` or a grant, one of these tests with a check that fails and pauses. Each reports an entry produced during the denial and one produced after it, both of the current generation, and asserts that only the second reaches the connector, and that connectors are told unknown once by a pause, or nothing when the state before the pause was denied.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-denied-end`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`
- `cpt-frontx-telemetry-algo-consent-gate-pause`

**Touches**:
- Entities: `TelemetryConsentState`, `Record`

### A Grant Passes No Record Inside The Call

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-scheduled-release`

A consent call **MUST NOT** pass a record to any connector. A release **MUST** pass at most 100 pending records in one browser task, each portion in a later task scheduled through the gate's `MessageChannel`, in arrival order, with the client's consent check run before each portion. Only one release **MUST** run at a time. A portion **MUST NOT** run while the effective state is not granted, the gate is paused or a consent write of this tab is outstanding. A change to unknown **MUST** stop the release and keep the list, or empty the list when holding is off. A denial **MUST** empty the list. The gate **MUST** close its `MessageChannel` on destroy.

**Verification**: A unit test with a test connector and the fake consent source and writer records 250 events while consent is unknown, grants, and asserts that the connector received the consent change and no record before `setConsent` returned. The test then delivers the `MessageChannel` stand-in's messages one by one and asserts 100, 100 and 50 records in three separate tasks, in arrival order, and one source read before each portion. A test changes the stored snapshot to a new revocation marker between two portions and asserts the second portion passes nothing and the connector receives denied. A test sets unknown between portions and asserts the rest stay pending, and with holding off that the list is empty. A test holds the Web Locks stand-in's grant after a second `setConsent('granted')` and asserts no portion runs until the write has finished. A test grants twice in a row and asserts that only one portion is scheduled at a time. A test destroys the client with a portion scheduled and asserts the channel stand-in recorded a close and no portion ran.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-release`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-state-consent-gate-release`
- `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`

**Touches**:
- Entities: `Record`, `Connector`, `TelemetryConsentState`

### The Immediate Path

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-immediate-path`

A record **MUST** pass to dispatch inside the recording call only when the effective state is granted, the gate is not paused, nothing is pending, no gate operation is running and no consent write of this tab is outstanding. Before such a record, the client **MUST** run the consent check when the last check is more than one second old on the monotonic clock, and so **MUST** the client at the start of an `identify` call and a `setConsent` call that is not a denial, under the same conditions, so a tab that missed a denial or a reset applies the denial or the reset before the tab passes anything further to connectors. Any other record under a grant **MUST** go to the end of the pending list. The connector contract **MUST NOT** promise that a handler runs inside the recording call or the consent call.

**Verification**: A unit test grants, lets the write finish and the release end, records an event, and asserts the test connector received it before the recording call returned. A test records with one record pending and asserts the new record arrives after the pending one, in a later task. A test records while a consent write is outstanding and asserts the record arrives only after the write and a consent check. A test advances the page clock by 1500 ms with the backup check's timer stopped, changes the stored snapshot to denied with a new revocation marker, records, and asserts one source read inside the recording call and no record at the connector. The same test at 900 ms asserts no source read inside the call. Tests stop the backup check's timer and advance the page clock 40 s, as in a hidden page whose timers the browser throttled: after another tab stored a denial, `identify` reads the source once inside the call and the connector receives denied and no identity; after another tab stored a reset, the connector receives the cleared identity before the identity; with an identity held under unknown and another tab's denial stored, `setConsent('granted')` reads once, the connector receives denied and neither granted nor the held identity, nothing is written, and a second `setConsent('granted')` is stored; `setConsent('unknown')` after another tab's denial is discarded the same way. Two linked clients, the first stale, assert that the first one's `setConsent('granted')` or `setConsent('unknown')` set again after the second one's denial leaves both denied and the stored state denied, that `setConsent('unknown')` in a stale tab after a denial and a grant stored by another tab is discarded, with the connector told denied and then granted and nothing written, and that an `identify` of another user after the second one's reset still passes that user after the cleared identity. At 900 ms, and while a consent write of this tab is outstanding, no source read happens inside the call. A denial a connector handler makes on hearing the reset that check found stands over the call's grant or unknown, and a source that sets the denied state it reads discards no grant.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`
- `cpt-frontx-telemetry-algo-consent-gate-stale-call-check`

**Touches**:
- Entities: `Record`, `Connector`

### A Denial Between Two Connectors

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-denial-between-connectors`

When a connector's record handler asks for a denial, unknown or a reset, the record **MUST NOT** reach any later connector, the running operation **MUST** end at once, the call **MUST** run before anything more is passed, and nothing **MUST** be replayed. This rule holds on the immediate path, in a release portion and in the page-hide pass.

**Verification**: A unit test supplies two test connectors; the first one's record handler calls `setConsent('denied')` on its third record. On the immediate path, in a portion and in the page-hide pass, the test asserts that the second connector receives the first two records and not the third, that both connectors then receive denied, and that no record reaches either connector after the denial. The same test with `resetIdentity()` asserts the second connector does not receive the third record and receives the cleared identity change. The same test with `setConsent('unknown')` asserts that the records not yet taken stay pending.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-delivery-open`
- `cpt-frontx-telemetry-algo-consent-gate-release`
- `cpt-frontx-telemetry-algo-consent-gate-page-hide-pass`

**Touches**:
- Entities: `Record`, `Connector`

### A Failed Read Pauses The Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-pause`

A failed read of the consent source **MUST** pause the gate. During the pause the pending list and the kept identity **MUST** stay as they are, except that a denial or a reset the application asks for **MUST** empty the list and drop the kept identity, and a reset **MUST** pass the cleared identity change at once; nothing **MUST** be released or added, a record that arrives **MUST** be dropped, a microfrontend's record made during the pause **MUST** be dropped also when the record arrives after the pause has ended, connectors **MUST** be told unknown once per pause when the effective state before the pause was granted or unknown, and nothing when that state was denied, the identity and the identifiers **MUST** stay in memory, an `identify` during the pause **MUST** reach no connector until the pause ends, and the identifier store **MUST NOT** read, write or remove stored identifiers because of the failure. A client that starts paused **MUST** give the identifier store its first mode and show the start hint only at the first successful read. A denial the application sets during the pause **MUST** take effect at once and in full, the identifier store included; a grant or unknown the application sets **MUST** take effect when the pause ends, unless another tab's changed marker was read; for an unknown only a changed revocation marker counts. An own denial that is not stored yet **MUST** stay in force when the pause ends, whatever answer was read: connectors **MUST NOT** be told granted and **MUST NOT** receive a record or an identity. The pause **MUST** end at the first successful read: with unchanged markers and no own consent change left to store, granted resumes the release, unknown keeps the list pending, or empties the list when `holdWhileUnknown` is off, and a denial or a changed revocation marker empties the list. A failing source **MUST NOT** end in a grant, also with `unsetCountsAsGranted` on. The first failed read of a pause **MUST** raise a development notice, and further failures at most one a minute.

**Verification**: Unit tests use a fake consent source that throws on demand, then one that returns a value that is no snapshot, each once at start, with the pending list empty, and once after start with 10 records pending under unknown. The tests assert one consent change to unknown at the connector per pause however many reads fail; that a record made during the pause reaches no connector and the list size stays as it was, 0 at start and 10 after start; that the storage stand-in records no call because of the failure; and one development notice at the first failure, none at a second failure 30 seconds later and one more after 61 seconds. The tests end the pause in each way: a granted snapshot with unchanged markers, which passes granted to the connector and releases the 10 records in later tasks; unknown with unchanged markers, which keeps the records pending; denied, which empties the list; and granted with a changed revocation marker, which passes denied before granted and empties the list. A test calls `setConsent('denied')` during the pause and asserts denied at the connector at once and an empty list; a test calls `setConsent('granted')` during the pause and asserts nothing at the connector until the pause ends. A test with `unsetCountsAsGranted` on and a throwing source at start asserts the connector receives unknown, not granted, that the storage stand-in records no call and no start hint is shown until the first successful read, and that both happen then. A test pauses a denied client and asserts no consent change reaches the connector. A test calls `identify` during a pause and asserts the identity reaches no connector during the pause, and reaches the connector after the pause ends under a grant. A test calls `setConsent('denied')` during a pause and asserts the identifier store removes both keys at once. A test keeps 10 records pending and an identity kept during a pause, calls `resetIdentity()`, and asserts the cleared identity change at the connector before the call returns, an empty list and no kept identity; after the pause ends under a grant none of the 10 records and not the kept identity reaches the connector. Tests end the pause while an own consent change is not stored yet: a denial set during the pause, a denial whose write failed before the pause, a denial whose writer keeps failing, and a denial in a client that started paused each assert that the connector receives no grant, no identity and no record; an own unknown keeps the held records pending; and a grant over a stored denial passes granted and then the identity kept during the pause. The seeded random-walk test in `src/__tests__/consentFuzz.test.ts` asserts the same for every own denial until this tab sets another state, or until that denial is stored and another tab then stores a state that is not denied; for a denial a connector handler calls right before the handler destroys the client, the walk asserts records and identities only. A test fails the source and asks for a check inside the first connector's record handler and asserts that the second connector receives that record and then both are told unknown. The same holds for an identity. A test records data whose nested getter fails the source and asks for a check, and asserts that the pause starts after that record and drops the next one. Client-level tests in `src/__tests__/droppingPeriod.test.ts` hand over, after a pause over a stored grant, one microfrontend record made before the pause, one during the pause and one after the pause, and assert that only the one made during the pause is dropped; a test with two pauses asserts that a record made between the two is delivered.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-pause`
- `cpt-frontx-telemetry-state-consent-gate-pause`
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`

**Touches**:
- Entities: `Consent state`, `Record`, `Identifier storage mode`

### The Page-Hide Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-page-hide-pass`

When the page becomes hidden and on pagehide, the gate **MUST** run one pass in that task, after the consent check and before dispatch's flush request, that passes every pending record under a grant by the rules of a portion, and nothing with consent unknown or while paused. While a consent write of this tab is outstanding, the pass **MUST NOT** wait: the pass reads the snapshot, applies a changed revocation or reset marker, and otherwise goes by the tab-set state. When the read fails, gives an incomplete snapshot or gives no result, the pass **MUST** pass nothing, the gate **MUST** pause by the usual rule, and the flush request **MUST** still follow. Destroy **MUST** run one consent check that does not wait for an outstanding write and one last such pass before the connectors' flush and shutdown; during that pass only a denial or a reset a handler asks for **MUST** stop the pass.

**Verification**: A unit test keeps 150 records pending under a grant with a portion scheduled, fires `visibilitychange` with the page hidden, and asserts that all 150 reach the test connector before its flush handler is called, inside the event. A test does the same under unknown and while paused and asserts no record and a flush. A test with a consent write outstanding and an unchanged stored snapshot asserts the records pass under the state this tab set; with a new revocation marker stored, the test asserts denied and no record. A test destroys a client with records pending under a grant and asserts one source read, the records at the connector before its flush and shutdown handlers, and that a connector handler that calls `setConsent('unknown')` during that pass does not stop the pass while one that calls `resetIdentity()` does. Tests make the read before the pass throw, return an incomplete snapshot, and destroy the client, and assert no record, a paused gate for the first two, and a flush request in each case, also with a consent write outstanding.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-page-hide-pass`
- `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`

**Touches**:
- Entities: `Record`, `Connector`

### Records Of An Older Generation Are Never Passed

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-generations`

The gate **MUST** keep a generation, an integer from 0 that no other client of the page load has or had, and **MUST** start a new one on every reset and every denial the gate applies, and on nothing else this feature defines. Every record **MUST** carry the generation the record was made in, beside the record and outside its fields, and no connector **MUST** receive the generation. A record of an older generation **MUST** be dropped without copying on arrival at the gate, **MUST** be dropped from the pending list when a reset or a denial empties the list, and **MUST** be dropped without passing by a release portion and by the page-hide pass that find it. So a record made before a reset **MUST NOT** reach a connector after the reset, with the next user's identity or without one, and a record made before an applied denial **MUST NOT** reach a connector after a later grant.

**Verification**: Unit tests with a test connector cover each rule on its own. Tests read the generation through the gate's internal accessor, which has a read of the generation, and place a record in the pending list through the gate module's test hooks, `ConsentGateTestHooks`, whose `holdAdd` takes the generation to keep beside the copy; the accessor stays read-only. A record made before a reset is asserted never to reach the connector after the reset, under granted, under unknown with holding on followed by a grant, and with the record made before a pause and the reset called during that pause, followed by a successful read under a grant. A record made before an applied denial is asserted never to reach the connector after a later grant, for a denial the application sets, one set during a pause and a missed denial the consent check applies. A reset and a denial are each asserted to empty the microfrontend-marked records in the list as well as the shell's own. A test has a record handler call `resetIdentity()` during a release portion with records still pending, and asserts that none of them reaches any connector after the cleared identity change. A test has a record handler call `resetIdentity()` and then `destroy()`, and asserts that the queued reset runs before destroy's last pass and that the pass passes none of the records pending before the reset. A test calls `identify('b')` from a connector handler right after a queued `resetIdentity()`, and asserts that records made after both calls run carry `b` as their user identifier. A test records an event while consent is granted with the last consent check more than one second old and a changed reset marker stored, and asserts the check applies the reset and the record does not reach the connector. Unit tests on the gate module place copies of an older generation in the pending list through `holdAdd` and assert that a release portion and the page-hide pass each drop them, that a dropped copy counts toward the portion's 100, that the copies of the current generation pass in order, and that nothing of the older generation stays pending. A test asserts that a grant, a change to unknown, a pause with its end, a denial while the effective state is already denied, and a denied state read at start leave the generation as it was. A test in a client without application connectors asserts that `resetIdentity()` raises the generation. Tests run two clients of one page, one of them also from a second loaded copy of the package, and assert that no generation is given twice, that each client's generations rise, and that one client's creation and resets leave the other client's generation, page reference and open flow attempt as they are. A test asserts that every record the connector receives has no field that holds the generation and that the frozen copy is the same object for every connector.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-generation`
- `cpt-frontx-telemetry-algo-consent-gate-record-generation`
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`
- `cpt-frontx-telemetry-algo-consent-gate-hold`
- `cpt-frontx-telemetry-algo-consent-gate-release`
- `cpt-frontx-telemetry-algo-consent-gate-page-hide-pass`
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Touches**:
- Entities: `Record`, `Pending list`, `Generation`

### The Random Walk Checks Generations

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-generation-walk`

The seeded random-walk test **MUST** check that no record made before a reset or an applied denial reaches a connector after that reset or denial. That check protects the arrival rule `inst-rules-check-generation` of `cpt-frontx-telemetry-algo-consent-gate-apply-rules` together with the emptying of the pending list. The check **MUST** have a test of its own that shows the check fails on a trace that breaks the rule.

**Verification**: The seeded random-walk test in `src/__tests__/consentFuzz.test.ts` gives the walk's connector a record handler, a consent handler and an identity handler. The walk notes the step that makes each record. Some steps move the page's monotonic clock on by 1.5 seconds and fire no timer, make a record and then fire `pageshow`, so that record can meet a consent check on arrival, and the walk asserts that a record made before a reset or a denial that check reads is dropped by the arrival rule. The walk does not assert that a stale last check starts a check, because the walk notes another tab's change only when a read returns it; the test of 1500 ms since the last check in `src/__tests__/backupCheck.test.ts` covers the stale check before a record. The walk notes, from the harness side and not from what connectors were told, each reset and each applied denial: a reset when the walk calls `resetIdentity()`, or when the source returns a reset marker the walk's other tab stored and the client has not yet read; a denial when the walk calls `setConsent('denied')` while the effective state the walk tracks is not denied, or when the source returns a revocation marker the other tab stored and the client has not yet read. After every step the test asserts that no record a connector received in that step was made before a reset or a denial noted before the record was received. A failure prints the seed and the steps. A test of the oracle itself feeds it a trace in which a record made before a reset reaches the connector after the reset, and one with a record made before a denial that reaches the connector after a grant, and asserts that the oracle reports each.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-generation`
- `cpt-frontx-telemetry-algo-consent-gate-apply-rules`
- `cpt-frontx-telemetry-algo-consent-gate-release`
- `cpt-frontx-telemetry-algo-consent-gate-page-hide-pass`

**Touches**:
- Entities: `Record`, `Generation`

### An Identify Of A Different User Is A Reset

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-different-user`

An `identify(id)` call made while a user is known, with an `id` that is not strictly equal to the known user, **MUST** count as the application's own `resetIdentity()` followed by `identify(id)`, with one development notice. The stamp **MUST** be cleared and set to `id` at the call. The reset **MUST** start a new generation, empty the pending list, drop the held and the kept identity, and after start pass the cleared identity change before `id` is passed, whatever the consent state and also while the gate is paused; in a client with application connectors whose gate is not locked the reset **MUST** make a reset marker, be stored through the consent write, leave the identifier store unsettled until the reset is stored, and be announced after the write unless a connector handler made the call. An `identify` while no user is known, which includes the first one after a page load or a reset, and an `identify` of the known user again, **MUST NOT** start a generation, show the notice or write anything. The known user **MUST** be the identifier the shipped user-info path stamps at the call: a reset clears the known user, a denial and a pause leave the known user unchanged, and a page load starts with none. No record made while one user was known **MUST** reach a connector after an `identify` of another, with the next user's identity or without one. An `identify` a connector handler calls while destroy closes the client **MUST** be ignored as a whole, so these rules do not apply to it.

**Verification**: Unit tests with a test connector. A shell record made under `identify('a')` waits in the pending list, under unknown and under a grant behind an outstanding consent write; `identify('b')` follows, then a grant; the test asserts the record never reaches the connector. A microfrontend record made through a reporter wired to the client's `reportContext()` under `'a'` is handed over after `identify('b')`, and the test asserts the record never reaches the connector. A flow attempt started in the shell under `'a'` gets `stepViewed` after `identify('b')`, and the test asserts that call records nothing; the same with a reporter's tracker in a microfrontend. Under a grant, the connector's call log shows the cleared identity change and then `'b'`, both before the `identify` call returns. `identify('a')` after anonymous use, and `identify('a')` twice, are asserted to leave the generation unchanged, read through the gate's internal accessor, to pass no cleared identity and to call the fake writer for nothing. Across a reload: a client on the fake source and writer identifies `'a'` and is destroyed; a second client on the same storage and stored answer starts and calls `identify('b')`, and the test asserts no generation change, no cleared identity, no writer call and no notice. Further tests cover the rule before start, where nothing reaches the connector until the start pass and one write follows the start pass; during a pause, where the cleared identity reaches the connector inside the call and `'b'` only after the pause ends under a grant; in each locked-gate cause, where the connector receives no identity change and the writer is not called; in a client without application connectors, where the generation goes up; from a connector's record handler, where the record goes to no later connector and the reset is written and not announced; with `identify(1)` after `identify('1')`, which is a reset; and under both build-kind values, one notice under the development value and none under the production value. A test with the storage stand-in asserts that the store writes no pair between the call and the write that stores the reset marker.

**Implements**:
- `cpt-frontx-telemetry-flow-consent-gate-different-user`
- `cpt-frontx-telemetry-algo-consent-gate-different-user`

**Touches**:
- Entities: `Record`, `Connector`, `Generation`, `Consent state`

### Declared Calls Carry At Most 2 KB Of Data

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-data-cap`

The events manager **MUST** keep the declared-call mark beside every record from a declared call, and beside no other record. The consent gate **MUST** measure the data of a marked record that the gate then passes or keeps pending, serialized as JSON in UTF-8 bytes, after the gate has made the frozen copy, and **MUST** drop a record whose data is over 2048 bytes, with one development notice for each such record in the development build and none in the production build. A record of exactly 2048 bytes **MUST** go on. A record the rules drop for another reason **MUST NOT** be measured. Records from the shipped `logEvent`, a plugin's event logger and the shipped automatic capture **MUST NOT** be capped.

**Verification**: Unit tests with a test connector under a grant. A typed record call with data of exactly 2048 bytes, multi-byte characters included, reaches the connector, and a call with data of 2049 bytes does not, with one notice under the development build-kind value and none under the production value. A plugin whose event hook pads `data` brings a record from each other declared call, a dialog, an action, a reported error, an error from the window listeners and a flow record, to exactly 2048 bytes and to 2049 bytes, and the test asserts the first reaches the connector and the second does not. A microfrontend entry of 2000 bytes that the receiver accepts is padded by the same plugin to 2049 bytes and is dropped at the gate. A `logEvent` call and an automatic click record whose data is over 2048 bytes both reach the connector. A record over the cap made while consent is denied raises no notice. A unit test on the gate module asserts that a dropped record joins no pending list.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-data-cap`

**Constraints**: `cpt-frontx-telemetry-constraint-external-record-schema`

**Touches**:
- Entities: `Record`, `Pending list`

### The Random Walk Identifies Three Users

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-gate-different-user-walk`

The seeded random-walk test **MUST** include `identify` of a first, a second and a third user as walk steps, and the `onIdentityCleared` callback as an observer, and **MUST** judge every walk by the existing oracles and by one further oracle: every record a connector receives that carries `context_user_id` was made while that user was the known user, or was made by a microfrontend while no user was known and received in the same generation after that user was identified.

**Verification**: The seeded random-walk test in `src/__tests__/consentFuzz.test.ts` has steps that call `identify` with one of three user identifiers, and gives the client an `onIdentityCleared` callback that only notes each call and the call's reason in the trace. The harness notes the known user at each step from the harness's own calls: set by `identify`, cleared by `resetIdentity()` and by a reset the other tab stored that the client has read. After every step the test asserts the existing oracles: no record made before a reset or an applied denial reaches a connector after that reset or denial, with an `identify` of a different user counted as a reset; and no identifier an earlier user's records carried is stamped for the next user. The test also asserts the known-user oracle: every record a connector received that carries `context_user_id` was made while that identifier was the known user, or was made by a microfrontend while no user was known and received with no reset or applied denial noted between the record's call and the record's receipt. A failure prints the seed and the steps. A test of the known-user oracle feeds the oracle a trace in which a record made while `'a'` was known carries `'b'`, and asserts that the oracle reports that record; another test feeds the oracle records made while no user was known and carrying `'a'`, and asserts that the oracle allows only the microfrontend record received in the same generation. Unit tests assert that a microfrontend record made while no user was known and handed over after `identify('a')` carries `'a'`, and that a record made under `'a'` and handed over after `identify('b')` is never received.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-gate-different-user`
- `cpt-frontx-telemetry-algo-consent-gate-generation`

**Touches**:
- Entities: `Record`, `Generation`

## 6. Acceptance Criteria

- [x] A test connector receives no record and no set identity while consent is not granted.
- [x] Once consent is granted, the test connector receives the consent change and the identity inside the call, and the records made before the answer after the call, in order, in portions of at most 100 in later tasks.
- [x] With `unsetCountsAsGranted` on, the test connector receives records and the identity at once, and nothing waits for an answer.
- [x] An application that uses only the shipped collector and sets no consent delivers as before.
- [x] The pending list's shell limit keeps at most 1000 records, drops the oldest first, also while a release runs, and a development build shows one notice at the first drop.
- [x] With `holdWhileUnknown` off, records made while consent is unknown are dropped, and a grant passes the consent change and any held identity but none of those records, also not a microfrontend's that arrives after the grant.
- [x] A denial starts a new generation, which empties the pending list, passes the consent change and drops the held identity.
- [x] At start, every connector receives the effective state once, and a development build hints at what happens to records when consent is not granted, a connector has a record handler and the gate is not locked.
- [x] A connector that destroys the client in its consent handler during start leaves no page listener, receives no identity, and no shipped start step runs.
- [x] `resetIdentity()` clears the stamped identifier, starts a new generation, which empties the pending list, drops any held identity, and after start passes a cleared identity change inside the call whatever the consent state and also while paused; before start and in a locked gate the reset passes nothing. In a client with application connectors the reset also has the identifier store replace the session and the device identifier.
- [x] After a denial, records the gate receives, passed or pending, carry none of the six user fields until a new identity is passed; a pending record keeps that decision on release, and records received after the new identity is passed carry the new identity.
- [x] An identity supplied before start is kept and handled by the effective state at the start pass: passed after the consent state when granted, kept held when unknown, dropped when denied.
- [x] In a client with application connectors whose gate is not locked, the application's own valid `setConsent` call after start and its own `resetIdentity()` are stored through the consent write and announced after the write, except a consent change the stored answer holds already; a call a connector handler makes is stored and not announced; a change the consent check applies is neither written nor announced (`cpt-frontx-telemetry-dod-consent-source-write`, `cpt-frontx-telemetry-dod-tab-sync-announce-consent`, `cpt-frontx-telemetry-dod-tab-sync-announce-reset`, `cpt-frontx-telemetry-dod-tab-sync-no-echo`).
- [x] Every consent and identity call is ignored once the client is destroyed, a record a destroy hook makes is still handled until the gate closes, destroy drops what the gate holds, and nothing reaches connectors after dispatch closes.
- [x] Setting the same effective state passes nothing.
- [x] `onConsentChange` receives a `TelemetryConsentState`.
- [x] A call made from a connector handler during a gate operation is queued, a portion takes each record off the list before passing it, and no item is passed twice.
- [x] A throw inside a gate operation does not strand the queue, and a handler that calls back on every change cannot keep the gate running: the drain stops at 100 queued calls and still applies one denial, one reset and the last consent change, and passes no identity from before a denial or a reset or from a denied state.
- [x] An invalid consent value is ignored and logged as an error, the three methods never throw, and `identify` still returns the client.
- [x] A record that is dropped for consent is not copied, so no copy failure is logged for that record.
- [x] The gate keeps the time it last began to take records after dropping them for good, from the start pass and from every path that ends a denial or, with holding off, an unknown state by a grant, keeps the start and end of each later pause, and answers for a production time only through its internal accessor.
- [x] A consent call passes no record; a release passes at most 100 records per later task, with a consent check before each portion.
- [x] A record passes inside the recording call only when consent is granted, nothing is pending, no gate operation runs and no consent write is outstanding, after a consent check when the last one is more than one second old; an `identify` and a `setConsent` that is not a denial run the consent check first under the same one-second rule, and a grant or unknown whose check learns of another tab's denial is discarded.
- [x] A denial, unknown or a reset a record handler asks for stops the record before the next connector, and nothing is replayed.
- [x] A failed read pauses the gate: nothing is released or added, records are dropped, connectors are told unknown once, storage is untouched, and the first successful read ends the pause without ever granting by itself.
- [x] When the page becomes hidden, on pagehide and inside destroy, one pass passes every pending record under a grant before the flush request.
- [x] Every record carries the generation the record was made in, beside the record and outside its fields; a record of an older generation is dropped on arrival, from the pending list, in a release portion and in the page-hide pass, so no record made before a reset or an applied denial reaches a connector after that reset or denial.
- [x] The seeded random-walk test checks, from the harness side, that no record made before a reset or an applied denial reaches a connector after that reset or denial, and a test of that check shows the check fails on a trace that breaks the rule.
- [x] An `identify` of a user other than the known one counts as a reset followed by the identify, with a development notice: a new generation starts, connectors receive the cleared identity and then the new user, and no record made under the earlier user reaches a connector after that reset; an `identify` after anonymous use, of the same user again, or the first `identify` after a page load is no reset.
- [x] A record from a declared call, from the shell or from a microfrontend, whose data is over 2048 bytes is dropped at the consent gate, with a development notice; records from the shipped `logEvent` and the shipped automatic capture are not capped.
- [x] The seeded random-walk test identifies three users and observes `onIdentityCleared`, and checks that every record carrying `context_user_id` was made while that user was known, or was made by a microfrontend while no user was known and received in the same generation after that user was identified.
