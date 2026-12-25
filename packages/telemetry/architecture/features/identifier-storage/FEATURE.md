---
description: Feature specification of the telemetry identifier store: where the session and device identifiers are kept, browser storage or memory, how the consent gate sets that, the identity reset of both identifiers, and what happens when browser storage fails.
---

# Feature: Identifier Storage

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-identifier-storage`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Application Sets Consent And The Identifiers Follow](#application-sets-consent-and-the-identifiers-follow)
  - [Returning User With A Stored Grant](#returning-user-with-a-stored-grant)
  - [Application Resets The User](#application-resets-the-user)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Store Start](#store-start)
  - [Effective State From The Gate](#effective-state-from-the-gate)
  - [Switch To Browser Storage](#switch-to-browser-storage)
  - [Switch To Memory](#switch-to-memory)
  - [Device Identifier For A Record](#device-identifier-for-a-record)
  - [Session Read](#session-read)
  - [Session Refresh](#session-refresh)
  - [Browser-Storage Write](#browser-storage-write)
  - [Identity Reset Of The Identifiers](#identity-reset-of-the-identifiers)
  - [Store Destroy](#store-destroy)
- [4. States (CDSL)](#4-states-cdsl)
  - [Identifier Storage Mode State Machine](#identifier-storage-mode-state-machine)
  - [Reset Marker State Machine](#reset-marker-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [The Client Without Connectors Is As Shipped](#the-client-without-connectors-is-as-shipped)
  - [The Mode Follows The Effective State](#the-mode-follows-the-effective-state)
  - [Start In Memory](#start-in-memory)
  - [Switch To Browser Storage](#switch-to-browser-storage-1)
  - [Switch To Memory And Repeated Removal](#switch-to-memory-and-repeated-removal)
  - [A Denial Makes A New Pair](#a-denial-makes-a-new-pair)
  - [The Device Identifier](#the-device-identifier)
  - [The Session In Browser Storage](#the-session-in-browser-storage)
  - [The Identity Reset Of The Identifiers](#the-identity-reset-of-the-identifiers)
  - [Storage Failures Keep Records Whole](#storage-failures-keep-records-whole)
  - [Only The Store Touches The Keys](#only-the-store-touches-the-keys)
  - [The Gate Tells The Store First](#the-gate-tells-the-store-first)
  - [Nothing After Destroy](#nothing-after-destroy)
  - [Every Ordering Keeps The Three Promises](#every-ordering-keeps-the-three-promises)
  - [Existing Tests And Artifact Checks Pass](#existing-tests-and-artifact-checks-pass)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-identifier-storage` above carries this feature's identity instead.

### 1.1 Overview

Covers where a client keeps the session identifier and the device identifier. In a client without application connectors that collects, the collector-only client, both stay in browser storage, as shipped. A production build in the state without a connector stores nothing; the connector-delivery feature owns that state. In a client with application connectors the identifier store keeps the two identifiers in browser storage only while the effective consent state is granted, and in memory otherwise, with the stored identifiers removed. The store also replaces both identifiers on an identity reset and on every denial the client applies.

A few terms used throughout:
- The two keys are the browser-storage keys the package owns: the session key and the device key. The shipped key builder makes both from `telemetry_`, then the configured storage prefix and an underscore when a prefix is set, then `session` or `device_id`. Only the identifier store reads, writes or removes the two keys. The session manager and the device plugin go through the identifier store.
- A session record has an identifier, a start time and a last-activity time. A session is within the inactivity window while its last activity is less than the configured session duration ago. A stored session record is valid when the record's identifier is a string that is not empty, both times are timestamps, and the session is within the window. A timestamp here is a finite number above zero that is at most one second later than now; a numeric string is none. A stored value that cannot be parsed is not a valid record, and finding one is not a failed read.
- The mode is where the store keeps the two identifiers: browser storage or memory.
- The held session and the held device identifier are the values the store keeps in memory. The store keeps both values in both modes.
- A denial here is a change of the effective state to denied, or a start whose effective state is denied. A denied state set again is not another denial. A denial replaces the identifiers as an identity reset does, and counts as one for the reset time, the reset rule and "has applied a reset" everywhere below.
- The reset time is the time of the last identity reset this client applied. With no reset applied there is no reset time, and the reset rule excludes nothing. With one applied, a stored session whose start time is earlier than the reset time is from before the reset, and is absent under the reset rule. A stored session that starts at the reset time or later is not absent: such a session is the session the reset made, the first refresh's session after a reset applied at start, or the session of another client that applied the same reset, and clients on the same storage share that session.
- A failed write is a browser-storage write that threw. "A write has failed" means a session write: the store remembers the failure until a later session write succeeds. A device write that throws leaves the device identifier still to be written, which the store remembers until a write of that identifier succeeds.
- A client with application connectors is a client created with at least one connector the application supplies. The shipped collector is not an application connector.
- The effective state is the consent gate's effective consent state, as the consent-gate feature defines that state.

The store has no public method. The client builds it, the consent gate tells the store the effective state, and the client's `resetIdentity()` reaches the store through the gate, as does a reset another tab reports.

Out of scope:
- Tab sync, `cpt-frontx-telemetry-component-tab-sync`: the broadcast channel, the consent and reset messages, and applying another tab's change belong to the tab-sync feature. The identity reset here is one operation with no knowledge of tabs. For a reset another tab reports, the consent gate's identity reset calls the same operation as for the client's own.
- The consent source option and the source's read at start. Here the first mode comes from the state the gate has at start. In a client with application connectors and a consent source that is the answer the read at start returns, which replaces any state set through `setConsent` before start, as the consent-source feature defines.
- The catalog version.
- The event naming convention.
- The flow sequence number.

Not applicable to this feature:
- Authentication, authorization and audit: the store acts under no identity and keeps no audit trail.
- User interface and accessibility: the feature has no user interface.
- Rollout and rollback: a client without application connectors behaves as shipped, so there is nothing to switch on in stages.
- Sending: this feature sends nothing anywhere. Records carry the identifiers to connectors under the consent-gate feature's rules.

Read cost: in browser-storage mode the session plugin reads and parses the stored session record for every record. That is the shipped cost of the session plugin, and the store keeps that cost as it is.

### 1.2 Purpose

Realizes the identifier half of the consent requirement and of the identity-reset requirement, and keeps the session and device requirements met in both modes. A user who has not answered, or who declines, is left with no stored identifier. A user who has granted keeps the stored ones across page loads. After a reset, the next user's records share neither identifier with the previous user's.

The consent gate calls the store from four of the consent-gate feature's algorithms: `cpt-frontx-telemetry-algo-consent-gate-start-pass`, `cpt-frontx-telemetry-algo-consent-gate-consent-change`, `cpt-frontx-telemetry-algo-consent-gate-identity-reset` and `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`. Those steps are defined there. In a client with application connectors the session refresh of the event-collection feature, `cpt-frontx-telemetry-algo-event-collection-session-refresh`, reads and writes through the store, and the device plugin takes the device identifier from the store. A client without application connectors runs both as shipped.

**Requirements**: `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-fr-identity-consent`, `cpt-frontx-telemetry-fr-session-continuity`, `cpt-frontx-telemetry-fr-device-identity`, `cpt-frontx-telemetry-nfr-non-blocking-emission`

**Principles**: `cpt-frontx-telemetry-principle-sdk-owned-identity`, `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-recording-never-fails-caller`

**Components**: `cpt-frontx-telemetry-component-identifier-store`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-session-manager`, `cpt-frontx-telemetry-component-builtin-plugins`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-application-developer` | Supplies connectors, tells the client the consent state, before start or later, and resets the user |
| `cpt-frontx-telemetry-actor-end-user` | Gives or refuses consent through the application; the end user's browser keeps the identifiers only after a grant |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client, so the only identifier store, for the page |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives the session and device identifiers on records through a connector, under the consent rules |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md), the identifier store component and section 3.7
- **Dependencies**: The consent-gate feature: the gate tells the store the effective state at start and at every consent change, calls the store's reset and the store's destroy, and keeps the gate's own consent rules unchanged. The event-collection feature: that feature's session refresh, session plugin and device plugin keep their rules and read and write through the store. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

### Application Sets Consent And The Identifiers Follow

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-identifier-storage-follow-consent`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- The application creates a client with connectors and starts the client without setting consent. Browser storage holds neither key. Records carry a device identifier and a session that live in memory, and the session-start event is recorded as on a first visit.
- The application then calls `setConsent('granted')`. The store writes the held device identifier and the held session to browser storage, or takes over valid ones already stored. Records keep carrying identifiers.
- The application then calls `setConsent('denied')`. The store removes both keys and makes a new device identifier and a new session in memory. Records made after a later grant carry the new pair, so nothing joins them to the records from before the denial.
- The application calls `setConsent('unknown')` under a grant. The store removes both keys and keeps the same identifiers in memory, so records go on carrying the same identifiers.
- The application calls `setConsent('denied')` or `setConsent('unknown')` while the store is already in memory. The store removes both keys again, also when this client never had a grant.

**Error Scenarios**:
- A browser-storage read or write throws. Records still carry a session and a device identifier from memory, and a failed write goes to the shipped logger.
- The application calls `setConsent` after destroy: the gate ignores the call and the keys stay as they are.
- The application uses no connector and the client collects, the collector-only client: the store stays in browser storage and every rule in this flow is skipped.

**Steps**:
1. [x] - `p1` - Developer creates the client with at least one application connector; the client builds the identifier store, which reads and writes nothing yet - `inst-fc-create`
2. [x] - `p1` - Developer may call `setConsent` before start; the gate keeps the state until the read at start of the consent source replaces that state, and the store does nothing - `inst-fc-consent-before-start`
3. [x] - `p1` - Developer starts the client; the gate's start pass gives the store the first mode, using `cpt-frontx-telemetry-algo-identifier-storage-start` - `inst-fc-start`
4. [x] - `p1` - Application records events; the session plugin takes the session through `cpt-frontx-telemetry-algo-identifier-storage-session-read` and the device plugin takes the device identifier through `cpt-frontx-telemetry-algo-identifier-storage-device-identifier` - `inst-fc-record`
5. [x] - `p1` - Application calls `setConsent(state)`; the gate's consent change tells the store the effective state, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state`, before the gate passes anything to connectors - `inst-fc-set-consent`
6. [x] - `p1` - **IF** the effective state is granted and the store is in memory, the store switches to browser storage, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage` - `inst-fc-granted`
7. [x] - `p1` - **ELSE IF** the effective state is not granted, the store makes a new pair if the call is a denial, removes both keys and is in memory, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory` - `inst-fc-not-granted`
8. [x] - `p1` - Developer destroys the client; the gate's destroy drop closes the store, using `cpt-frontx-telemetry-algo-identifier-storage-destroy` - `inst-fc-destroy`
9. [x] - `p1` - **RETURN** nothing to the application; every call above returns as the consent-gate feature says - `inst-fc-return`

### Returning User With A Stored Grant

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-identifier-storage-returning-user`

**Actor**: `cpt-frontx-telemetry-actor-end-user`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- The end user granted consent on an earlier page load, and the application stored that answer. On this page load the client reads that answer through the consent source at start; a `setConsent('granted')` call before start is allowed and replaced by the read. The client starts in browser storage and takes over the stored device identifier, and the stored session if that session is still within the inactivity window.
- The stored session has expired. The client keeps the stored device identifier and the first refresh makes a new session, with the session-start event, as shipped.

**Error Scenarios**:
- The application calls `resetIdentity()` before start: the client does not take over the stored device identifier and writes a new one, and treats the stored session as absent.
- The consent source does not return granted at start, also after a `setConsent('granted')` call before start: the client starts in memory and removes both keys, so the stored device identifier is lost for the next page load.
- Reading browser storage throws at start: the client makes new identifiers and tries to write them.

**Steps**:
1. [x] - `p1` - End user returns, having granted consent on an earlier visit - `inst-ru-user-returns`
2. [x] - `p1` - At start the client reads the answer the application stored through the consent source, after any `setConsent` call before start, whose state the read replaces - `inst-ru-set-before-start`
3. [x] - `p1` - Application starts the client; the store starts in browser storage, using `cpt-frontx-telemetry-algo-identifier-storage-start` - `inst-ru-start`
4. [x] - `p1` - The store takes over the stored device identifier and a valid stored session, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage` - `inst-ru-take-over`
5. [x] - `p1` - The session plugin finds the taken-over session at setup and records no session-start event; with no valid stored session the first refresh makes one and the event is recorded - `inst-ru-session-start`
6. [x] - `p1` - **RETURN** records that carry the device identifier from the earlier page load - `inst-ru-return`

### Application Resets The User

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-identifier-storage-reset`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- A user signs out while consent is granted. The application calls `resetIdentity()`. Later records carry a new session and a new device identifier, and browser storage holds the new pair.
- The same while consent is unknown or denied: later records carry a new pair from memory, and browser storage holds neither key.
- The application calls `resetIdentity()` before start: the client starts with a new device identifier and takes over neither stored identifier. The first refresh makes a new session, and the session-start event is recorded as on a first visit.

**Error Scenarios**:
- Writing the new pair throws, after start or at start: the store removes both keys, records carry the new identifiers from memory, and the device identifier is written again with the next session write.
- The application calls `resetIdentity()` before start, and start stops before the first refresh, because a plugin's set-up throws or a connector or the consent source destroys the client: browser storage keeps neither identifier from before the reset, so the next page load takes up neither.
- A stored session that started before the reset appears in browser storage later: the store treats that session as absent and never stamps that session.
- The application uses no connector: the reset clears the identity as the consent-gate feature says and leaves both identifiers as shipped.

**Steps**:
1. [x] - `p1` - Application calls `resetIdentity()`; the gate's identity reset reaches the store, using `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`. A reset another tab reports reaches the store the same way, as the tab-sync feature defines - `inst-rs-call`
2. [x] - `p1` - **IF** the client has not started, the store remembers the reset and applies the reset at start, before the store reads anything, using `cpt-frontx-telemetry-algo-identifier-storage-start` - `inst-rs-before-start`
3. [x] - `p1` - **ELSE** the store makes a new pair and writes the pair or removes both keys, as the store's mode requires. A reset a connector handler makes during the start pass can come before the client has a session; the first refresh then makes the session - `inst-rs-after-start`
4. [x] - `p1` - Application records events; the records carry the new pair. For a reset applied after start the session plugin records no session-start event for the new session. For a reset applied before the client has a session the first refresh makes the session, and the session-start event is recorded as on a first visit - `inst-rs-record`
5. [x] - `p1` - **RETURN** nothing awaitable, as `resetIdentity()` does - `inst-rs-return`

## 3. Processes / Business Logic (CDSL)

### Store Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-start`

The consent gate's start pass calls this algorithm in a client with application connectors, after the start pass reads the effective state and before the start pass passes that state to connectors. The start pass runs before the plugins are set up and before the first session refresh, so the store has a mode and a device identifier before anything reads either. A client without application connectors does not call this algorithm: that client's store is in browser storage from construction and behaves as shipped.

**Input**: The effective state the gate has at start, and whether a reset was called before start

**Output**: The store in browser storage or in memory, with a held device identifier

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing; nothing is read, written or removed - `inst-st-check-closed`
2. [x] - `p1` - **IF** a reset was called before start, remember now as the reset time and remember that this client has applied a reset, before anything is read from browser storage. The steps below then make or keep new identifiers: no stored device identifier is taken over, and a stored session whose start time is earlier than now is absent. A reset applied at start itself makes no session: the first refresh makes one, and the session-start event is recorded as on a first visit - `inst-st-pending-reset`
3. [x] - `p1` - **IF** the effective state is denied, remember the same two things: the start applies a denial, so a later grant takes up no pair from before the denial - `inst-st-denied`
4. [x] - `p1` - **IF** the effective state is granted - `inst-st-check-granted`
   1. [x] - `p1` - Switch to browser storage, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`; the store holds no session yet, so the switch writes none and leaves the session to the first refresh - `inst-st-start-storage`
   2. [x] - `p1` - **IF** a reset was applied at this start and a write in that switch failed, remove both keys, as `inst-ir-write-failed` does, so browser storage keeps no pair from before the reset; the device identifier stays to be written with the next session write - `inst-st-reset-write-failed`
   3. [x] - `p1` - **ELSE IF** a reset was applied at this start and the switch took over no session, remove the session key, so a start that stops before the first refresh leaves no session from before the reset - `inst-st-reset-session`
5. [x] - `p1` - **ELSE** the effective state is unknown or denied - `inst-st-check-not-granted`
   1. [x] - `p1` - Remove both keys without reading either, including keys an earlier run of the application wrote, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory` - `inst-st-remove-keys`
   2. [x] - `p1` - Make a new device identifier in memory for the page load - `inst-st-make-device`
   3. [x] - `p1` - Hold no session. The session plugin finds none at setup, the first refresh makes one, and the session-start event is recorded as on a first visit - `inst-st-no-session`
6. [x] - `p1` - The store has left not started: the step above set the store's mode, so nothing more is marked - `inst-st-mark-started`
7. [x] - `p1` - **RETURN** nothing - `inst-st-return`

### Effective State From The Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-consent-state`

The consent gate's consent change calls this algorithm in a client with application connectors for every valid `setConsent` call, after the gate updates the set state and before the gate compares the effective state or passes anything to connectors. So this algorithm runs also when the effective state does not change.

**Input**: The effective state after the call, and whether the call is a denial, a change of the effective state to denied

**Output**: The store in the mode the state requires, with both keys removed for a state that is not granted, and with a new pair for a denial

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing - `inst-cs-check-closed`
2. [x] - `p1` - **IF** the store has not started, **RETURN** nothing; the start pass gives the store the state the gate has then - `inst-cs-check-started`
3. [x] - `p1` - **IF** the effective state is granted - `inst-cs-check-granted`
   1. [x] - `p1` - **IF** the store is in memory, switch to browser storage, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage` - `inst-cs-to-storage`
   2. [x] - `p1` - **ELSE** the store is already in browser storage and nothing changes - `inst-cs-stay-storage`
4. [x] - `p1` - **ELSE** the effective state is unknown or denied - `inst-cs-check-not-granted`
   1. [x] - `p1` - **IF** the call is a denial, make a new pair in memory and remember the reset time, as `inst-ir-remember` and `inst-ir-make-pair` of `cpt-frontx-telemetry-algo-identifier-storage-identity-reset` do. A change to unknown, and denied set again, keep the held pair - `inst-cs-new-pair`
   2. [x] - `p1` - Switch to memory, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`. In memory already, this removes both keys again, also when this client never had a grant - `inst-cs-to-memory`
5. [x] - `p1` - **RETURN** nothing - `inst-cs-return`

### Switch To Browser Storage

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`

**Input**: The held device identifier and the held session, if any; the reset time and whether this client has applied a reset since the client's page loaded

**Output**: The store in browser storage, with the held values taken over from browser storage or written to browser storage

**Steps**:
1. [x] - `p1` - Set the mode to browser storage, before any write below, since the write algorithm writes nothing outside browser-storage mode. A write below that fails leaves the store in browser storage with the held values - `inst-sw-set-mode`
2. [x] - `p1` - **TRY** read the stored device identifier, and in a separate **TRY** the stored session record, so one read that throws does not lose what the other gave - `inst-sw-read`
3. [x] - `p1` - **CATCH** a read that throws: log the failed read through the shipped logger and go on as if that value were not stored. A stored session that cannot be parsed is not a failed read: that session is not valid, and nothing is logged - `inst-sw-read-failed`
4. [x] - `p1` - **IF** a device identifier is stored and this client has applied no reset since the client's page loaded - `inst-sw-check-device`
   1. [x] - `p1` - Take the stored device identifier over as the held device identifier - `inst-sw-take-device`
5. [x] - `p1` - **ELSE** this client keeps its own device identifier. A client that has applied a reset cannot tell whether the stored device identifier is from before the reset - `inst-sw-own-device`
   1. [x] - `p1` - **IF** the store holds no device identifier, make one - `inst-sw-make-device`
   2. [x] - `p1` - Write the held device identifier, using `cpt-frontx-telemetry-algo-identifier-storage-write` - `inst-sw-write-device`
6. [x] - `p1` - **IF** the stored session record is valid and is not absent under the reset rule - `inst-sw-check-session`
   1. [x] - `p1` - Take the stored session over as the held session - `inst-sw-take-session`
7. [x] - `p1` - **ELSE IF** the store holds a session - `inst-sw-check-held-session`
   1. [x] - `p1` - Write the held session, using `cpt-frontx-telemetry-algo-identifier-storage-write` - `inst-sw-write-session`
8. [x] - `p1` - **RETURN** nothing; records already made keep the identifiers those records were stamped with - `inst-sw-return`

### Switch To Memory

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`

**Input**: The store in either mode

**Output**: The store in memory, with neither key in browser storage; the switch itself changes no held value

**Steps**:
1. [x] - `p1` - **TRY** remove the session key and the device key, without reading either - `inst-sm-remove`
2. [x] - `p1` - **CATCH** a removal that throws: log the failed removal through the shipped logger and go on - `inst-sm-remove-failed`
3. [x] - `p1` - Leave the held device identifier and the held session as the caller gives them: a denial and a reset have replaced both before this switch, and a change to unknown keeps both - `inst-sm-keep`
4. [x] - `p1` - Set the mode to memory - `inst-sm-set-mode`
5. [x] - `p1` - **RETURN** nothing - `inst-sm-return`

### Device Identifier For A Record

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-device-identifier`

In a client with application connectors this algorithm is not reached before start: the device plugin is set up after the start pass.

**Input**: A request from the device plugin, at setup or for one record

**Output**: The device identifier the plugin stamps as `context_device_id`

**Steps**:
1. [x] - `p1` - **IF** the client has no application connectors - `inst-dv-check-shipped`
   1. [x] - `p1` - At the device plugin's setup, read the stored device identifier; **IF** none is stored or the read throws, make a device identifier and write that identifier. Log a read or write that throws through the shipped logger - `inst-dv-shipped-read`
   2. [x] - `p1` - **RETURN** that value; the plugin keeps that value for every record of the page load - `inst-dv-shipped-return`
2. [x] - `p1` - **RETURN** the held device identifier, as the store's current value on every record. The store never reads browser storage for this; the store reads the stored identifier only at start and on a switch to browser storage, so a later change of the held value reaches the next record - `inst-dv-return-held`

### Session Read

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-session-read`

The session manager's session accessor calls this algorithm. The session plugin calls the accessor at setup, to decide whether to record the session-start event, and for every record. In a client with application connectors this algorithm is not reached before start: the session plugin is set up after the start pass.

**Input**: A request for the current session

**Output**: The current session, or none

**Steps**:
1. [x] - `p1` - **IF** the client has no application connectors, **RETURN** the stored session record if that record is valid, as shipped; a read that throws gives no session - `inst-sr-shipped`
2. [x] - `p1` - **IF** the store is not started, closed or in memory, **RETURN** the held session if that session is within the inactivity window, or none; before start the store holds none - `inst-sr-memory`
3. [x] - `p1` - **TRY** read the stored session record - `inst-sr-read`
4. [x] - `p1` - **CATCH** a read that throws: **RETURN** the held session if that session is within the inactivity window, or none. The failed read is not logged, as shipped - `inst-sr-read-failed`
5. [x] - `p1` - **IF** the stored record is valid and is not absent under the reset rule - `inst-sr-check-stored`
   1. [x] - `p1` - Take the stored session over as the held session and **RETURN** that session, so tabs on the same storage share one session. **IF** a write has failed and the held session is the same session with a later last activity, keep the held session, so activity the failed writes lost still counts - `inst-sr-take-stored`
6. [x] - `p1` - **IF** the store holds a session within the inactivity window, **AND** the stored record is absent under the reset rule or a write has failed, **RETURN** the held session - `inst-sr-held-after-failure`
7. [x] - `p1` - **RETURN** none; the session plugin then refreshes, and the refresh decides whether the held session continues - `inst-sr-none`

### Session Refresh

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

The session manager's refresh calls this algorithm. The algorithm keeps the rules of `cpt-frontx-telemetry-algo-event-collection-session-refresh`: a valid session continues, a missing or expired one gives a new session, last activity is set to now and the session is written. In a client with application connectors this algorithm is not reached before start: the first refresh and the activity listeners come after the start pass.

**Input**: A refresh, from start, observed activity, navigation or a record that found no session

**Output**: A held session whose last activity is now, written in browser-storage mode

**Steps**:
1. [x] - `p1` - **IF** the client has no application connectors, run `cpt-frontx-telemetry-algo-event-collection-session-refresh` as shipped, reading and writing through the store, and **RETURN** - `inst-sf-shipped`
2. [x] - `p1` - **IF** the store is not started, **RETURN** nothing; nothing is made, read or written - `inst-sf-check-started`
3. [x] - `p1` - **IF** the store is closed or in memory - `inst-sf-check-memory`
   1. [x] - `p1` - **IF** the held session is within the inactivity window, continue that session: keep the session's identifier and start time - `inst-sf-memory-continue`
   2. [x] - `p1` - **ELSE** make a new session with the start time now - `inst-sf-memory-new`
   3. [x] - `p1` - Set last activity to now and **RETURN**; nothing is written - `inst-sf-memory-return`
4. [x] - `p1` - **TRY** read the stored session record - `inst-sf-read`
5. [x] - `p1` - **CATCH** a read that throws: treat the stored record as unreadable. The failed read is not logged, as shipped - `inst-sf-read-failed`
6. [x] - `p1` - **IF** the stored record is valid and is not absent under the reset rule, continue the stored session: take that session's identifier and start time - `inst-sf-continue-stored`
7. [x] - `p1` - **ELSE IF** the store holds a session, the held session is within the inactivity window, **AND** (the stored record is absent under the reset rule **OR** a write has failed **OR** the read threw), continue the held session and make no other - `inst-sf-continue-held`
8. [x] - `p1` - **ELSE** make a new session with the start time now - `inst-sf-new`
9. [x] - `p1` - Set last activity to now, hold the session, and write the session, using `cpt-frontx-telemetry-algo-identifier-storage-write` - `inst-sf-write`
10. [x] - `p1` - **RETURN** nothing - `inst-sf-return`

### Browser-Storage Write

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-write`

In a client with application connectors this algorithm is reached before start only through the switch to browser storage that the start calls, and that switch sets the mode first.

**Input**: The held session, the held device identifier, or both, to write in browser-storage mode

**Output**: The values written, or the failure remembered and logged

**Steps**:
1. [x] - `p1` - **IF** the mode is not started, closed or memory, **RETURN** nothing; only browser-storage mode writes - `inst-wr-check-mode`
2. [x] - `p1` - **IF** a session write was asked - `inst-wr-check-session`
   1. [x] - `p1` - **TRY** write the held session - `inst-wr-write`
   2. [x] - `p1` - On success, forget that a write failed - `inst-wr-clear-session-failure`
   3. [x] - `p1` - **CATCH** a session write that throws: log the failed write through the shipped logger, and remember that a write failed - `inst-wr-catch`
3. [x] - `p1` - **IF** a device write was asked, or a session write was asked and the device identifier is still to be written - `inst-wr-check-device`
   1. [x] - `p1` - **TRY** write the held device identifier - `inst-wr-write-device`
   2. [x] - `p1` - On success, forget that the device identifier is still to be written - `inst-wr-clear-device-pending`
   3. [x] - `p1` - **CATCH** a device write that throws - `inst-wr-catch-device`
      1. [x] - `p1` - Log the failed write through the shipped logger - `inst-wr-log`
      2. [x] - `p1` - Remember that the device identifier is still to be written with the next session write - `inst-wr-remember`
4. [x] - `p1` - **RETURN** nothing; the held values stay as they are either way - `inst-wr-return`

### Identity Reset Of The Identifiers

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`

The consent gate's identity reset calls this algorithm in a client with application connectors, for the client's own `resetIdentity()` and for a reset another tab reports, as the tab-sync feature defines. The identity reset is one operation and knows nothing of tabs: each tab a reset reaches makes a pair of its own.

**Input**: A reset

**Output**: The result of a reset after start: a new held session and a new held device identifier; in browser-storage mode both written, in memory mode both keys removed. A reset applied before the client has a session gives a new held device identifier and no session

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing - `inst-ir-check-closed`
2. [x] - `p1` - **IF** the store has not started, remember that a reset was called and **RETURN** nothing; nothing is read or written, and the store applies the reset at start, using `cpt-frontx-telemetry-algo-identifier-storage-start` - `inst-ir-before-start`
3. [x] - `p1` - Remember now as the reset time and remember that this client has applied a reset since the client's page loaded. From then on a stored session whose start time is earlier than the reset time is absent - `inst-ir-remember`
4. [x] - `p1` - Make a new device identifier and a new session, with the start time and last activity now. No session-start event is recorded for that session, as for a session renewed after inactivity. **IF** the store holds no session yet, because the first refresh has not run, make no session: that refresh makes the session, and the session-start event is recorded - `inst-ir-make-pair`
5. [x] - `p1` - **IF** the store is in browser storage - `inst-ir-check-storage`
   1. [x] - `p1` - Write the new session and the new device identifier, using `cpt-frontx-telemetry-algo-identifier-storage-write` - `inst-ir-write`
   2. [x] - `p1` - **IF** either write failed, remove both keys, as `inst-sm-remove` and `inst-sm-remove-failed` do, so a removal that throws is logged. Remember that a session write has failed, so the session read returns the held session and the next refresh continues that session and writes that session again. Remember also that the device identifier is still to be written, so that identifier is written with the next session write and browser storage keeps no pair from before the reset - `inst-ir-write-failed`
6. [x] - `p1` - **ELSE** the store is in memory: remove both keys again, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory` - `inst-ir-memory-remove`
7. [x] - `p1` - **RETURN** nothing - `inst-ir-return`

### Store Destroy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-destroy`

The consent gate's destroy drop calls this in a client with application connectors. Records a destroy hook makes before then still read and write through the store as usual.

**Input**: The store in any state

**Output**: A closed store

**Steps**:
1. [x] - `p1` - **IF** a reset was called before start and the store never started, remove both keys: the stored pair is from before the reset. This happens when the application destroys a client that never started, or when the consent source destroys the client while start reads the source - `inst-ds-pending-reset`
2. [x] - `p1` - Mark the store closed. From then on the store reads, writes and removes nothing in browser storage, and a session read gives the held session from memory - `inst-ds-close`
3. [x] - `p1` - **RETURN** nothing; a consent change after destroy is ignored by the gate, so the keys stay unchanged until a client next starts - `inst-ds-return`

## 4. States (CDSL)

### Identifier Storage Mode State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-identifier-storage-mode`

**States**: not started, memory, browser storage, closed

**Initial State**: not started

This machine is for a client with application connectors. A client without application connectors that collects, the collector-only client, is in browser storage from construction to the end and never changes mode. A production build in the state without a connector stores nothing; the connector-delivery feature owns that state.

Session read, session refresh, the device identifier and the write are not reachable in the not-started state, because the plugins and the activity listeners are set up after the start pass. The one exception is the switch to browser storage the start calls, which leaves not started before writing. Closed is terminal, and no transition returns to not started.

**Transitions**:
1. [x] - `p1` - **FROM** not started **TO** memory **WHEN** the start pass gives an effective state that is unknown or denied; both keys are removed unread and a new device identifier is made - `inst-md-start-memory`
2. [x] - `p1` - **FROM** not started **TO** browser storage **WHEN** the start pass gives a granted effective state; stored identifiers are taken over as the switch to browser storage allows - `inst-md-start-storage`
3. [x] - `p1` - **FROM** memory **TO** browser storage **WHEN** the effective state changes to granted; the held values are written where browser storage has none - `inst-md-memory-storage`
4. [x] - `p1` - **FROM** browser storage **TO** memory **WHEN** the effective state changes to unknown or denied; both keys are removed, and the held values are kept for unknown and replaced for denied - `inst-md-storage-memory`
5. [x] - `p1` - **FROM** memory **TO** memory **WHEN** a state that is not granted is set, or an identity reset is applied; both keys are removed again, and a change to denied or a reset replaces the held values - `inst-md-memory-memory`
6. [x] - `p1` - **FROM** browser storage **TO** browser storage **WHEN** granted is set again, which changes nothing, or an identity reset is applied, which writes the new pair - `inst-md-storage-storage`
7. [x] - `p1` - **FROM** not started **TO** not started **WHEN** consent is set or a reset is called before start; nothing is read or written, and a reset is remembered for start - `inst-md-before-start`
8. [x] - `p1` - **FROM** not started, memory or browser storage **TO** closed **WHEN** the destroy drop runs; a reset still pending from before start removes both keys, and nothing is read, written or removed afterwards - `inst-md-close`

### Reset Marker State Machine

- [x] `p2` - **ID**: `cpt-frontx-telemetry-state-identifier-storage-reset`

**States**: none, pending, applied

**Initial State**: none

**Transitions**:
1. [x] - `p1` - **FROM** none **TO** pending **WHEN** a reset is called before start - `inst-rm-pending`
2. [x] - `p1` - **FROM** pending **TO** pending **WHEN** another reset is called before start; the store keeps one pending reset - `inst-rm-pending-again`
3. [x] - `p1` - **FROM** pending **TO** applied **WHEN** the store starts; the reset time is set before anything is read - `inst-rm-apply-at-start`
4. [x] - `p1` - **FROM** none **TO** applied **WHEN** a reset is called after start; the reset time is set - `inst-rm-apply`
5. [x] - `p1` - **FROM** applied **TO** applied **WHEN** another reset is applied; the reset time moves to that reset, and the client still takes over no stored device identifier for the rest of the client's page load - `inst-rm-again`
6. [x] - `p1` - **FROM** none, pending or applied **TO** applied **WHEN** the store starts with a denied effective state; the reset time is set before both keys are removed - `inst-rm-denied-start`
7. [x] - `p1` - **FROM** none or applied **TO** applied **WHEN** the effective state changes to denied after start; the reset time is set to that moment - `inst-rm-denial`

## 5. Definitions of Done

Unit tests that need to see what a record cannot, such as the mode, the reset time or the remembered write failure, are tests on the store module itself. These tests read those values through an internal accessor that is not part of the public API. Tests use a browser-storage stand-in whose reads, writes and removals can be made to throw.

### The Client Without Connectors Is As Shipped

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-shipped-without-connectors`

A client without application connectors that collects, the collector-only client, **MUST** keep the store in browser storage and **MUST** behave as shipped: the device plugin reads the device identifier once at setup, a session read that throws gives no session, and an identity reset leaves both identifiers unchanged. The collector-only client **MUST** produce the same keys and record fields as the shipped collector.

**Verification**: Unit tests build a client with only the collector, start it, and assert that the device identifier is read once at setup and stamped on every record, that a stored session is continued, that a session read that throws leaves records without a session, and that `resetIdentity()` leaves both keys and both record fields unchanged.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-device-identifier`
- `cpt-frontx-telemetry-algo-identifier-storage-session-read`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

**Touches**:
- Entities: `Session`, `Record`

### The Mode Follows The Effective State

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-mode-follows-consent`

In a client with application connectors, the store **MUST** be in browser storage while the effective state is granted and in memory while the effective state is unknown or denied. The store **MUST** take its first mode at start from the state the gate has then, which in a client with a consent source is the answer of the read at start, and **MUST NOT** read, write or remove anything before start.

**Verification**: Unit tests on the store start the store under each of the three states and assert the mode through the accessor. Tests on the client store each of the three states where the client's consent source reads that state and set the state before start, with `unsetCountsAsGranted` off and on, and assert through browser storage whether the pair is stored. A test calls `setConsent` before start with a storage stand-in that records every call, and asserts no call before start. Tests change consent after start in every direction and assert the mode after each change.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-start`
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`
- `cpt-frontx-telemetry-state-identifier-storage-mode`
- `cpt-frontx-telemetry-flow-identifier-storage-follow-consent`

**Touches**:
- Entities: `Identifier storage mode`, `TelemetryConsentState`

### Start In Memory

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-memory-start`

Starting in memory, the store **MUST** remove both keys without reading either, **MUST** make a device identifier in memory, and **MUST** hold no session until the first refresh makes one, so the session plugin records the session-start event. The inactivity rule **MUST** apply to the in-memory session.

**Verification**: A unit test stores a device identifier and a valid session, starts a client with consent unknown, and asserts both keys are gone, the storage stand-in saw no read, the records carry a device identifier and session other than the stored ones, and one session-start event was recorded. With fake timers, the test advances past the session duration with no activity and asserts the next record carries a new session.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-start`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

**Touches**:
- Entities: `Session`, `Record`

### Switch To Browser Storage

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-switch-to-storage`

On a start granted and on a switch to browser storage, the store **MUST** take over a stored device identifier and a valid stored session, and **MUST** write the held in-memory value where browser storage has none. A client that has applied a reset since the client's page loaded **MUST NOT** take over a stored device identifier and **MUST** write its own device identifier.

**Verification**: Unit tests start granted with a stored pair and assert both are taken over and no session-start event is recorded. The tests start in memory, grant, and assert the held pair is written. The tests start in memory, make writes throw, grant, and assert the store is in browser storage and records carry the held pair. The tests start in memory, then store a device identifier from outside the client, grant, and assert that identifier is taken over. The tests start granted with a stored device identifier and a stored session value that cannot be parsed, and assert the device identifier is kept and nothing is logged. The tests reset in memory, store a device identifier from outside the client, grant, and assert the client's own identifier is written and stamped.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`
- `cpt-frontx-telemetry-flow-identifier-storage-returning-user`

**Touches**:
- Entities: `Session`, `Identifier storage mode`

### Switch To Memory And Repeated Removal

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-switch-to-memory`

On a switch to memory, the store **MUST** remove both keys. A change to unknown **MUST** keep the held values; a denial replaces the held values, as `cpt-frontx-telemetry-dod-identifier-storage-denial-pair` says. In memory, the store **MUST** remove both keys again every time a state that is not granted is set, also when the client never had a grant, and on every identity reset.

**Verification**: A unit test grants, records, sets unknown, and asserts both keys are gone and the next record carries the same pair; the test then denies and asserts both keys are gone and the next record carries another pair. A test starts unknown, writes both keys from outside the client, calls `setConsent('unknown')`, then `setConsent('denied')` after writing both keys again, and asserts both are gone after each call. A test does the same with `resetIdentity()`.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`

**Touches**:
- Entities: `Identifier storage mode`

### A Denial Makes A New Pair

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-denial-pair`

In a client with application connectors, every change of the effective state to denied, from the application's own `setConsent`, from a connector handler or from a read of the consent source, **MUST** make a new session and a new device identifier, as an identity reset does, and **MUST** record no session-start event for a session the change replaces. A start whose effective state is denied, a locked client's included, **MUST** start with a new device identifier and no session. A later grant **MUST** store the new pair and **MUST NOT** take up a pair from before the denial, also when another tab has written that pair back. Denied set again, and a change between granted and unknown, **MUST** keep the pair.

**Verification**: Unit tests on the client, in `src/__tests__/denialIdentity.test.ts`, record under a grant, deny, grant and record again, and assert that the two records share neither identifier, that browser storage holds the second pair and that one session-start event was recorded. The tests write the first pair back to storage while consent is denied and assert the grant does not take that pair up. The tests do the same with a denial made in a linked client and with a denial a connector handler makes, and assert the linked clients end on one stored session. A test denies from a connector's consent handler during start on a first visit and asserts the session-start event is recorded. A test sets denied twice, and unknown between two grants, and asserts no other pair is made.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`
- `cpt-frontx-telemetry-algo-identifier-storage-start`
- `cpt-frontx-telemetry-state-identifier-storage-reset`

**Touches**:
- Entities: `Session`, `Record`, `TelemetryConsentState`

### The Device Identifier

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-device-identifier`

In a client with application connectors, the store **MUST** hold the device identifier in memory in both modes and give the device plugin that value on every record. The store **MUST** read the stored identifier only at start and on a switch to browser storage. The store **MUST** write the device identifier when the store makes one in browser-storage mode, on a switch to browser storage, and again with the next session write after a failed write.

**Verification**: Unit tests count storage reads of the device key across start, many records and a grant, and assert reads only at start and at the switch. A test changes the stored device key from outside the client after start and asserts records keep the held value. A test fills storage, grants, empties storage, records after activity, and asserts the device key is then written.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-device-identifier`
- `cpt-frontx-telemetry-algo-identifier-storage-write`

**Touches**:
- Entities: `Record`

### The Session In Browser Storage

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-session`

In browser-storage mode, the store **MUST** read the stored session on every record and every refresh, so clients on the same storage share one session. A missing or expired record **MUST** give a new session. Where the stored record is absent under the reset rule, or a write has failed, a refresh **MUST** continue the held session and **MUST NOT** make another.

**Verification**: Unit tests grant, write a different valid session from outside the client, record, and assert the record carries the outside session. The tests remove the session key from outside and assert the next refresh makes a new session. The tests reset, write a session that started before the reset from outside, record, and assert the record carries the reset's session. The tests reset, keep the reset's own session alive from outside past the inactivity window, and assert the client still reads that session. The tests write another session with the reset time as the start time and assert that session is taken, and a session that started a millisecond earlier and assert that session is not taken; the tests then trigger a refresh by activity and assert the stored record is the reset's session. The tests make writes throw, refresh repeatedly, and assert the session identifier does not change.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-session-read`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

**Touches**:
- Entities: `Session`, `Record`

### The Identity Reset Of The Identifiers

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-identity-reset`

In a client with application connectors, `resetIdentity()` called after start, and a reset another tab reports, **MUST** make a new session and a new device identifier, **MUST** write both in browser-storage mode, and **MUST** record no session-start event. The store **MUST** remember the reset time and treat a stored session whose start time is earlier than the reset time as absent. The store **MUST** go on reading from browser storage the session the store made at the reset, and **MUST** take a session another client made at that same time. When the write fails, the store **MUST** remove both keys and write the device identifier again with the next session write. A reset called before start **MUST** be applied at start, before anything is read from browser storage. Such a reset makes a new device identifier and no session: the first refresh makes the session, and the session-start event **MUST** be recorded as on a first visit. When a write at that start fails, the store **MUST** remove both keys. A start that stops before the first refresh, and a destroy of a client that never started, **MUST** leave no identifier from before that reset in browser storage. A reset made after the store started and before the first refresh **MUST** make no session either, so the session-start event is recorded.

**Verification**: Unit tests reset under granted and assert records carry a new pair, browser storage holds that pair, and no session-start event follows. The tests reset under unknown and assert a new pair and no key. The tests fill storage, reset under granted, and assert both keys are gone; then the tests empty storage, trigger a refresh, and assert both keys hold the new pair. The tests call `resetIdentity()` before start with a stored pair and a grant, and assert, through a storage stand-in that records every call, that no read came before the reset time was set, and that neither stored identifier was taken over. The tests call `resetIdentity()` before start and assert one session-start event is recorded for the first session. The tests call `resetIdentity()` before start with a stored pair and a grant, make writes throw, start, and assert both keys are gone. The tests call `resetIdentity()` before a start that a plugin's set-up, a connector's consent handler or the consent source ends early, and assert that neither stored identifier is left and that the next client on the same storage takes up neither. The tests reset from a connector's consent handler during start and assert one session-start event.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-state-identifier-storage-reset`
- `cpt-frontx-telemetry-flow-identifier-storage-reset`

**Touches**:
- Entities: `Session`, `Record`

### Storage Failures Keep Records Whole

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-storage-failure`

When a browser-storage read, write or removal throws, the store **MUST** keep working from the held values. A record **MUST** still carry a session and a device identifier, and no throw **MUST** reach the application. Every failed write, every failed removal and a failed read during a switch to browser storage **MUST** go to the shipped logger. A failed session read on a record or a refresh **MUST** stay silent, as shipped.

**Verification**: Unit tests make reads, writes and removals throw in turn, in each mode and around a grant, a denial and a reset. The tests assert every record carries a session and a device identifier, and every public call returns normally. The tests assert the logger received each failed write, each failed removal and each failed read during a switch, and nothing for a failed session read on a record or a refresh. A test makes writes throw, goes on with activity and records past the inactivity window of the last stored copy, and asserts the session identifier does not change.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-write`
- `cpt-frontx-telemetry-algo-identifier-storage-session-read`
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-algo-identifier-storage-device-identifier`

**Touches**:
- Entities: `Session`, `Record`

### Only The Store Touches The Keys

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-single-owner`

Only the identifier store **MUST** read, write or remove the two keys. The session manager and the device plugin **MUST** go through the identifier store, in both kinds of client.

**Verification**: A source check in the package's tests asserts that no module other than the store references browser storage.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-device-identifier`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

**Touches**:
- Entities: `Session`

### The Gate Tells The Store First

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-gate-tells-store`

In a client with application connectors, the consent gate **MUST** tell the store the effective state at start, at every change, and every time a state that is not granted is set again, before the gate passes a change to connectors. The gate **MUST** have the store replace the identifiers on every `resetIdentity()` and every reset another tab reports, and close the store at the destroy drop.

**Verification**: Unit tests supply a connector whose `onConsentChange` reads browser storage. At start under unknown, and on a change to denied, the tests assert the connector sees neither key; on a change to granted the tests assert the connector sees both. A test calls `setConsent('denied')` twice with both keys written from outside in between, and asserts both keys are removed while the connector receives one change. A test resets and asserts the next record carries a new pair, then destroys and asserts the storage stand-in sees no further call.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`
- `cpt-frontx-telemetry-algo-identifier-storage-start`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-algo-consent-gate-start-pass`
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`

**Touches**:
- Entities: `TelemetryConsentState`, `Connector`

### Nothing After Destroy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-destroy`

After the destroy drop, the store **MUST** read, write and remove nothing. The one removal the drop itself makes is that of a reset still pending from before start. A consent change made after the drop **MUST** leave the keys unchanged.

**Verification**: A unit test grants, destroys, then calls `setConsent('denied')` and `resetIdentity()`, and asserts the storage stand-in saw no call after destroy and both keys are still there.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-destroy`

**Touches**:
- Entities: `Identifier storage mode`

### Every Ordering Keeps The Three Promises

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-ordering`

The store **MUST** keep three promises for one client and a fresh client on the same browser storage, in every ordering of the two clients' events:
- While the effective state is not granted in a started client that is not destroyed, browser storage holds neither key. A removal that throws is logged, and this promise is checked without that failure.
- After a reset or a denial, the client never stamps a session or a device identifier made before that reset or denial.
- A client that starts granted with a stored device identifier, and with no reset called before start, keeps that identifier, in memory and in browser storage.

**Verification**: One test runs every sequence of up to 5 events drawn from these, and a seeded random walk of longer sequences, on a real client with a storage stand-in and fake timers: start, consent granted, consent denied, consent unknown, reset, record, storage full on, storage full off, destroy, and a new client on the same storage after the first client is destroyed, which the later events then act on. Consent and reset can come before start. An event that cannot apply at that place, such as a start of a started client or a record with no started client, is left out of a sequence, since that sequence does what the shorter one does. The test checks the first promise after every event, the second on every record, and the third at every start. The test runs once with empty storage and once with a stored device identifier and a valid session, each with `unsetCountsAsGranted` off and on. A broken promise fails the test and prints the ordering.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-start`
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

**Touches**:
- Entities: `Session`, `Record`, `Identifier storage mode`

### Existing Tests And Artifact Checks Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-checks-pass`

The package's existing tests **MUST** keep passing, and `cfs validate` **MUST** report no error.

**Verification**: The package's test run passes in full, and `cfs validate` reports 0 errors.

**Touches**:
- Entities: `Record`

## 6. Acceptance Criteria

- [x] A client without application connectors that collects keeps both identifiers in browser storage and behaves as shipped; a production build in the state without a connector stores nothing, as the connector-delivery feature says.
- [x] In a client with application connectors, browser storage holds neither key while the effective state is unknown or denied, and the store removes both keys again each time such a state is set.
- [x] A client with application connectors reads and writes nothing before start, and takes the store's first mode from the state the gate has at start.
- [x] A client that starts in memory records the session-start event and stamps an in-memory pair that the inactivity rule governs.
- [x] A grant writes the held pair or takes over valid stored ones; a client that has applied a reset takes over no stored device identifier.
- [x] The device identifier is read from browser storage only at start and on a switch to browser storage.
- [x] After a reset, records carry a new session and a new device identifier, and no session from before the reset is stamped. A reset applied after start records no session-start event; a reset called before start records that event as on a first visit.
- [x] After a denial, records carry a new session and a new device identifier too, and a later grant takes up no pair from before the denial.
- [x] A reset called before a start that stops early leaves no identifier from before the reset in browser storage.
- [x] A reset called before start is applied at start, before anything is read.
- [x] A storage read, write or removal that throws leaves every record with a session and a device identifier; a failed write, a failed removal and a failed read during a switch are logged.
- [x] Only the store reads or writes the two keys.
- [x] The consent gate tells the store the effective state before the gate passes a change to connectors.
- [x] After destroy the store does nothing.
- [x] The ordering test finds no ordering that breaks the three promises.
- [x] The package's existing tests pass and `cfs validate` reports no error.
