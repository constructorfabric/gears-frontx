---
description: Feature specification of the telemetry identifier store: where the session and device identifiers are kept, browser storage or memory, the consent markers recorded beside a stored pair and the rule that decides whether a stored pair is taken up, the unsettled store between a tab's own denial or reset and its stored write, the new pair on every denial and identity reset, the pause, and what happens when browser storage fails.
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
  - [Current Markers](#current-markers)
  - [Own Change Settled](#own-change-settled)
  - [Stored Pair Acceptance](#stored-pair-acceptance)
  - [Switch To Browser Storage](#switch-to-browser-storage)
  - [Switch To Memory](#switch-to-memory)
  - [Missed Denial](#missed-denial)
  - [Store Pause](#store-pause)
  - [End Of A Pause](#end-of-a-pause)
  - [Device Identifier For A Record](#device-identifier-for-a-record)
  - [Session Read](#session-read)
  - [Session Refresh](#session-refresh)
  - [Browser-Storage Write](#browser-storage-write)
  - [Identity Reset Of The Identifiers](#identity-reset-of-the-identifiers)
  - [Store Destroy](#store-destroy)
- [4. States (CDSL)](#4-states-cdsl)
  - [Identifier Storage Mode State Machine](#identifier-storage-mode-state-machine)
  - [Identifier Store Pause State Machine](#identifier-store-pause-state-machine)
  - [Reset Marker State Machine](#reset-marker-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [The Client Without Connectors Is As Shipped](#the-client-without-connectors-is-as-shipped)
  - [The Mode Follows The Effective State](#the-mode-follows-the-effective-state)
  - [Start In Memory](#start-in-memory)
  - [Switch To Browser Storage](#switch-to-browser-storage-1)
  - [Switch To Memory And Repeated Removal](#switch-to-memory-and-repeated-removal)
  - [The Device Identifier](#the-device-identifier)
  - [The Session In Browser Storage](#the-session-in-browser-storage)
  - [The Marker Rule](#the-marker-rule)
  - [The Unsettled Store](#the-unsettled-store)
  - [Adoption Of A Pair From An Earlier Version](#adoption-of-a-pair-from-an-earlier-version)
  - [A New Pair On Every Denial And Reset](#a-new-pair-on-every-denial-and-reset)
  - [The Identity Reset Of The Identifiers](#the-identity-reset-of-the-identifiers)
  - [The Pause](#the-pause)
  - [Tabs Under Different Effective States](#tabs-under-different-effective-states)
  - [Storage Failures Keep Records Whole](#storage-failures-keep-records-whole)
  - [Only The Store Touches The Keys](#only-the-store-touches-the-keys)
  - [The Gate Tells The Store First](#the-gate-tells-the-store-first)
  - [Nothing After Destroy](#nothing-after-destroy)
  - [Every Ordering Keeps The Three Promises](#every-ordering-keeps-the-three-promises)
  - [The Random Walk Checks The Identifiers](#the-random-walk-checks-the-identifiers)
  - [Existing Tests And Artifact Checks Pass](#existing-tests-and-artifact-checks-pass)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-identifier-storage` above carries this feature's identity instead.

### 1.1 Overview

Covers where a client keeps the session identifier and the device identifier. In a client without application connectors that collects, the collector-only client, both stay in browser storage, as shipped. A production build in the state without a connector stores nothing; the connector-delivery feature owns that state. In a client with application connectors the identifier store keeps them in browser storage only while the effective consent state is granted, and in memory otherwise, with the stored ones removed. In browser storage the store records beside the identifiers the two consent markers the identifiers belong to, and the store takes up stored identifiers only when those markers are the current ones. The store makes a new pair on every denial, direct or missed, and on every identity reset. While a consent change or a reset of this tab's own is not yet stored, the store takes up and stores nothing, so browser storage follows the stored answer. A pair from before a denial or a reset is never taken up again, in any tab.

A few terms used throughout:
- The pair is a session identifier, with the session record it belongs to, and a device identifier.
- The keys are the browser-storage keys the package owns for the pair: the session key, the device key and the markers key. The shipped key builder makes the session key and the device key from `telemetry_`, then the configured storage prefix and an underscore when a prefix is set, then `session` or `device_id`. The markers key comes from the same builder and the same storage prefix, so it has the same storage scope. Only the identifier store reads, writes or removes the keys. The session manager and the device plugin go through the store. A client without application connectors never reads or writes the markers key.
- The stored pair is what browser storage holds under the session key and the device key. The recorded markers of the stored pair are what browser storage holds under the markers key: the revocation marker and the reset marker the stored pair was written with. A stored pair with nothing under the markers key is handled as one an earlier version of the package wrote. A value under the markers key that cannot be parsed as both markers, and a read of the markers key that throws, count as recorded markers that differ from the current ones, never as no recorded markers.
- A stale stored session is a session stored under the session key beside a stored pair that counts as absent.
- A session record has an identifier, a start time and a last-activity time. A session is within the inactivity window while its last activity is less than the configured session duration ago. A stored session record is valid when its identifier is a string that is not empty, both times are timestamps, and the session is within the window. A timestamp here is a finite number above zero that is at most one second later than now; a numeric string is none. A stored value that cannot be parsed is not a valid record, and finding one is not a failed read.
- The current markers are the revocation marker and the reset marker the client gives the store as the ones the client treats as current. The store never reads the consent source. The client gives the current markers at the moments `cpt-frontx-telemetry-algo-identifier-storage-markers` lists.
- The marker rule decides whether the store takes up a stored pair. A stored pair is accepted when its recorded markers equal the current markers, or when the store adopts it. A stored pair that is not accepted counts as absent: the store takes up neither identifier from it, whichever tab wrote it. Nothing stored under the session key and the device key is nothing stored, which is not an absent pair.
- Adoption is the one case in which the store accepts a stored pair with no recorded markers. The store adopts such a pair only at the store's start, when the consent answer read at that start is granted, both current markers are empty, and the store is not unsettled. Both markers stay empty until a denial or a reset has been stored. The store then takes the pair up as a returning user's and records the current markers beside the pair. The adoption is complete once those markers are written: while their write has not succeeded the store keeps the adopted pair, removes nothing because of the failure, writes the markers again with its next write of the pair, and adopts the same unmarked pair again on a read under the same conditions. An answer that counts as granted only through `unsetCountsAsGranted`, a non-empty marker, an unsettled store, any other start and any time after start, outside such an incomplete adoption, each leave such a pair absent.
- An own change is a `setConsent` call of this tab, of any state, made after start by the application or by a connector handler in this tab, the client's own `resetIdentity()`, also one called before start, and the reset that an `identify` of a user other than the known one implies, which the consent gate applies as the client's own `resetIdentity()`. Every own change is stored through the consent write. A state set before start is replaced by the read at start and never written, so such a state is no own change. An own denial is an own change that is a denial, and an own reset is an own change that is a reset. A denial and a reset found from another tab, through a changed marker, are not own, and neither is a state read from the consent source.
- The store is unsettled from any own change until no own change of this tab is outstanding or unsaved and the client has taken as applied the markers of its last own stored write. The store also settles when this tab's last own changes were discarded for another tab's denial, under the markers the client then takes as applied. An own denial never loses its marker that way: a discarded change that carried the denial's marker is replaced by a write of that denial, so the store settles by that write. An own reset is always written, since only a later own reset supersedes an own reset, so the store settles by the reset's own write or by that later reset's write. While unsettled the store accepts no stored pair and writes nothing to browser storage; its removals happen as in a settled store. The store settles when the client says so, as `cpt-frontx-telemetry-algo-identifier-storage-settle` defines, and only at a handover of both markers made after everything the read or the write found has been applied: at the end of a consent check, at the end of a refused or failed consent write, and when the client takes the markers of its own stored write. A single marker, handed over when a missed reset or a missed denial is applied, never settles the store. A locked gate stores nothing, so an own change there is never written and the store, which stays in memory, stays unsettled for the client's life.
- The mode is where the store keeps the pair: browser storage or memory. The store is paused from the start of the consent gate's pause to the end of the pause; the mode stays as it was during a pause. A store that gave up browser storage for the page stays in memory until the page unloads, whatever the effective state.
- The held session and the held device identifier are the values the store keeps in memory. The store keeps both values in both modes.
- A denial is a change of the effective state to denied that the consent gate applies, and the gate tells the store whether a call is a denial; the store does not infer a denial. A denial is direct when a call in this tab sets the denied state or the consent check reads that state, and missed when the consent check or a consent write finds a changed revocation marker while the effective state is not denied. A denied state set or read again while the effective state is already denied is not a denial: a denied state read again has the store remove the stored pair again, and a denied state set again by this tab removes nothing.
- A failed write is a browser-storage write or removal, within one call of `cpt-frontx-telemetry-algo-identifier-storage-write`, that threw. The write tells its caller whether the write failed. "A write has failed" means a session write, a stale-session removal or a markers write failed: the store remembers the failure until a later session write and its markers write succeed. A device write that throws leaves the device identifier still to be written, which the store remembers until a write of that identifier succeeds.
- A client with application connectors is a client created with at least one connector the application supplies. The shipped collector is not an application connector.
- The effective state is the consent gate's effective consent state, as the consent-gate feature defines that state.

The store has no public method. The client builds it. Its inputs are:
- the effective state, with whether the call is a denial and whether it is an own change or a read of the consent source, which the consent gate gives through `cpt-frontx-telemetry-algo-identifier-storage-consent-state` for every own `setConsent` call, a granted state set again included, and for every state read that the gate applies; "own change made" is this call for an own change;
- a missed denial, through `cpt-frontx-telemetry-algo-identifier-storage-missed-denial`;
- a reset, with whether it is an own reset, through `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`; for an own reset this is "own change made" too;
- the current markers, which the client gives through `cpt-frontx-telemetry-algo-identifier-storage-markers`, each time with whether an own change is still outstanding or unsaved;
- "own change settled, with these markers", which the client gives through `cpt-frontx-telemetry-algo-identifier-storage-settle` when the client takes markers as applied and no own change is outstanding or unsaved;
- the start, the pause and its end, and destroy, from the consent gate.

Who changes the stored pair. Only a started store that is not closed changes the stored pair, and only in these cases:
- A store removes the stored pair and its recorded markers when a read of the consent source gives a state that is not granted: at the store's start, without reading the pair or the markers, and every time the consent check applies such a state, as a change or again. The store removes the stored pair whatever markers the pair carries, and in memory mode the store writes nothing.
- Any store removes the stored pair and its recorded markers at a denial, at an own reset and at a reset found from another tab in memory mode, also during a pause, and when a write over a stale stored session fails.
- An own change that moves this tab's effective state from granted to a state that is not granted removes the stored pair and its recorded markers at once, for unknown as for denied. Only a denial also makes a new pair; a change to unknown keeps the held pair in memory. An own change that leaves the effective state as it is, a state that is not granted set again or granted set again, and an own grant remove nothing.

Browser storage follows the stored answer, with these deliberate exceptions: an own change from granted to unknown or denied and an own reset remove the stored pair before the change or the reset is stored; a locked gate removes the stored pair at its start and at each reset it applies; and a tab that is granted and settled can write its pair between another tab's change and its own next check.
- A store in browser-storage mode that is neither paused nor unsettled writes its own pair, and then the current markers once every write of the pair it asked for succeeded: at a switch to browser storage, where the stored pair is not accepted, after the store removed a stale stored session; at a switch at the store's start that adopts a stored pair, where the store writes the markers only; at every session refresh, with its device identifier too when the stored pair counted as absent; at a reset found from another tab; at the end of a pause in which the store settled; and when the store settles. A tab that grants therefore keeps its pair in memory until its grant is stored, and then records that pair.
- No store removes or writes anything for a missed denial, nothing during a pause because of the failed read, nothing while unsettled other than the removals above, and nothing after destroy.

Configuration requirement. Every client that shares a storage scope and one stored answer **MUST** use the same `unsetCountsAsGranted` setting. With different settings, while the stored answer is unknown, a tab that counts unknown as granted stores its pair and a tab that does not removes that pair each time its consent check reads unknown, about once a second: the first tab then gets a new session after each removal, with no session-start event, keeps its device identifier in memory for the page, and loses the stored device identifier for the next page load.

Limits, each with its consequence. The limits are stated here and not removed by this feature:
- Tabs under different `unsetCountsAsGranted` settings. Clients that break the configuration requirement above keep removing each other's stored pair, with the consequences that requirement states. A forged tab message makes the tab that does not count unknown as granted read again, which has the same effect as that tab's next backup check.
- A change in flight. From an own change until that change is stored, the tab that made the change accepts no stored pair and writes none, so no other tab can accept a pair recorded under markers about to change, and no other tab's check removes a pair this tab has just written. From the stored write until another tab's next check, the two tabs have different current markers. The other tab can write its pair under the earlier markers; the first tab counts that pair as absent and overwrites that pair, and the other tab drops its pair when it applies the change. The markers carry no order, so a stored pair whose markers are newer than this tab's and one whose markers are older are handled alike.
- An unsaved own change. While the consent writer keeps failing, the tab stays unsettled: the tab accepts no stored pair and stores none, so the tab's session and device identifier last for the page only, and a grant the tab could not store stores no pair at all. A change from granted to unknown or denied removes the stored pair at once even when that change is never stored; another granted tab beside that tab then writes its own session back, without its own device identifier, while the stored answer is still granted. An own reset still unsaved when the client is destroyed is not written; the stored pair is then what the other rules left.
- Two writes, not one step. The pair and its markers are written one after the other, so a tab that has not yet applied a change can write its pair between another tab's two writes. Such a pair is taken up at most until the next write of either tab.
- Tabs granted at the same moment. Tabs that start or are granted at the same moment with nothing stored, and tabs a reset has reached, can hold different device identifiers until the next page load, when every tab reads the stored one.
- A client that starts paused. Until the first successful read the store has not started. A device request then makes and holds a device identifier in memory, and a refresh makes and holds a session; nothing is read or written. The store's start can replace both, so records before that start and after it can carry different identifiers.

Out of scope:
- Tab sync, `cpt-frontx-telemetry-component-tab-sync`: the broadcast channel, the consent and reset messages, and applying another tab's change belong to the tab-sync feature. The identity reset here is one operation with no knowledge of tabs. For a reset another tab made, the consent gate's identity reset calls that operation as for the client's own reset, and a reset another tab made is not an own reset.
- The consent source option, its read at start, the consent check, the consent write and the markers the client makes and applies: owned by `cpt-frontx-telemetry-featstatus-consent-source`. Here the first mode comes from the state the gate has at start. In a client with application connectors and a consent source that state is the answer the read at start returns, which replaces any state set through `setConsent` before start. A state set before start is never written, so a denial set before start is no own denial.
- Record generations: owned by `cpt-frontx-telemetry-featstatus-consent-gate`. The store makes a new pair at the same denials and resets that start a generation, and keeps no generation.
- The catalog version.
- The event naming convention.
- The flow sequence number.

Not applicable to this feature:
- Authentication, authorization and audit: the store acts under no identity and keeps no audit trail.
- User interface and accessibility: the feature has no user interface.
- Rollout and rollback: a client without application connectors behaves as shipped, so there is nothing to switch on in stages. A pair an earlier version stored is taken up once, by adoption.
- Sending: this feature sends nothing anywhere. Records carry the identifiers to connectors under the consent-gate feature's rules.

Read cost: in browser-storage mode the session plugin reads and parses the stored session record for every record, as the shipped session plugin does. In a client with application connectors the store also reads the markers key on each such read, to apply the marker rule.

### 1.2 Purpose

Realizes the identifier half of the consent requirement and of the identity-reset requirement, and keeps the session and device requirements met in both modes. A user who has not answered, or who declines, is left with no stored identifier. A user who has granted keeps the stored ones across page loads, also across the upgrade from an earlier version. After a denial or a reset, records share neither identifier with the records before it, in any tab.

The consent gate calls the store from five of the consent-gate feature's algorithms: `cpt-frontx-telemetry-algo-consent-gate-start-pass`, `cpt-frontx-telemetry-algo-consent-gate-consent-change`, `cpt-frontx-telemetry-algo-consent-gate-identity-reset`, `cpt-frontx-telemetry-algo-consent-gate-pause` and `cpt-frontx-telemetry-algo-consent-gate-destroy-drop`. The client gives the store the current markers and the settle from `cpt-frontx-telemetry-algo-consent-source-start-read`, `cpt-frontx-telemetry-algo-consent-source-check` and `cpt-frontx-telemetry-algo-consent-source-write`. A missed denial and a missed reset reach the store through the consent change and the identity reset, which the consent check applies. Those steps are defined there. In a client with application connectors the session refresh of the event-collection feature, `cpt-frontx-telemetry-algo-event-collection-session-refresh`, reads and writes through the store, and the device plugin takes its identifier from the store. A client without application connectors runs both as shipped.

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
- **Design**: [DESIGN.md](../../DESIGN.md), the identifier store component and section 3.7; [ADR/0003](../../ADR/0003-cross-tab-consent-markers.md) for the markers recorded beside the stored pair; [ADR/0005](../../ADR/0005-unreadable-consent-answer-pauses.md) for the pause
- **Dependencies**: The consent-gate feature: it tells the store the effective state at start, for every own `setConsent` call and every state read the gate applies that changes the effective state or is not granted, with whether the call is a denial and whether the call is an own change or a read; the gate tells the store a missed denial, every reset with whether it is own, the pause and its end, calls the store's destroy, and keeps its own consent rules unchanged. The consent-source feature: the client makes and applies the markers, gives the store the current markers and the settle of an own change, and its consent check finds a missed denial or a missed reset. The event-collection feature: its session refresh, its session plugin and its device plugin keep their rules and read and write through the store. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

### Application Sets Consent And The Identifiers Follow

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-identifier-storage-follow-consent`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- The application creates a client with connectors and starts the client without setting consent. Browser storage holds none of the keys. Records carry a device identifier and a session that live in memory, and the session-start event is recorded as on a first visit.
- The application then calls `setConsent('granted')`. The store keeps its pair in memory until the grant is stored, then writes its device identifier and its session to browser storage with the current markers, or takes over identifiers already stored that the marker rule accepts. Records keep carrying identifiers.
- The application then calls `setConsent('denied')`. The store removes the stored pair and its markers and makes a new pair in memory, so later records carry a session and a device identifier that differ from the ones before the denial. The store is unsettled until the denial is stored.
- The application calls `setConsent('granted')` again before the denial is stored. The store is in browser storage but writes nothing and takes up nothing stored until both changes are stored; then the store writes its new pair with the markers the last write stored.
- The consent check reads unknown or denied while the store is already in memory. The store removes the stored pair and its markers again, also when this client never had a grant. The application calling `setConsent('unknown')` after a grant removes the stored pair at once and keeps the held pair; setting a state that is not granted again removes nothing.
- The consent check finds a denial this tab missed. The client gives the store the revocation marker read, and the store makes a new pair in memory and removes nothing; the state the check then applies sets the mode.

**Error Scenarios**:
- A browser-storage read or write throws. Records still carry a session and a device identifier from memory, and a failed write goes to the shipped logger.
- A read of the consent source fails, and the gate pauses. The store keeps its values in memory and neither reads, writes nor removes stored ones because of the failure, until the first successful read ends the pause.
- The consent writer keeps failing after an own change: the store stays unsettled and stores nothing for the page; a grant that is never stored stores no pair.
- The application calls `setConsent` after destroy: the gate ignores it and the keys stay as they are.
- The application uses no connector and the client collects, the collector-only client: the store stays in browser storage and every rule in this flow is skipped.

**Steps**:
1. [x] - `p1` - Developer creates the client with at least one application connector; the client builds the identifier store, which reads and writes nothing yet - `inst-fc-create`
2. [x] - `p1` - Developer may call `setConsent` before start; the gate keeps the state until the read at start of the consent source replaces it, and the store does nothing - `inst-fc-consent-before-start`
3. [x] - `p1` - Developer starts the client; the client gives the store the markers read at start, and the gate's start pass gives the store its first mode, using `cpt-frontx-telemetry-algo-identifier-storage-start` - `inst-fc-start`
4. [x] - `p1` - Application records events; the session plugin takes the session through `cpt-frontx-telemetry-algo-identifier-storage-session-read` and the device plugin takes the device identifier through `cpt-frontx-telemetry-algo-identifier-storage-device-identifier` - `inst-fc-record`
5. [x] - `p1` - Application calls `setConsent(state)`, or the consent check applies a state the check read; the gate's consent change tells the store the effective state, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state`, before the gate passes anything to connectors - `inst-fc-set-consent`
6. [x] - `p1` - **IF** the effective state is granted and the store is in memory, the store switches to browser storage, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage` - `inst-fc-granted`
7. [x] - `p1` - **ELSE IF** the effective state is not granted, the store makes a new pair when the gate says the call is a denial, removes the stored pair and its markers for a denial, a state read or an own change from granted, and is in memory, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`. After an own call the store is unsettled in either branch until the change is stored - `inst-fc-not-granted`
8. [x] - `p1` - **IF** the consent check finds a denial this tab missed, the gate tells the store before the gate applies the state read, using `cpt-frontx-telemetry-algo-identifier-storage-missed-denial`; the state applied next sets the mode, as step `inst-fc-set-consent` says - `inst-fc-missed-denial`
9. [x] - `p1` - **IF** a read of the consent source fails, the gate tells the store of the pause, using `cpt-frontx-telemetry-algo-identifier-storage-pause`, and the first successful read ends the pause, using `cpt-frontx-telemetry-algo-identifier-storage-end-pause` - `inst-fc-pause`
10. [x] - `p1` - **IF** no own change is outstanding or unsaved when the client takes markers as applied, the client tells the store, using `cpt-frontx-telemetry-algo-identifier-storage-settle` - `inst-fc-settle`
11. [x] - `p1` - Developer destroys the client; the gate's destroy drop closes the store, using `cpt-frontx-telemetry-algo-identifier-storage-destroy` - `inst-fc-destroy`
12. [x] - `p1` - **RETURN** nothing to the application; every call above returns as the consent-gate feature says - `inst-fc-return`

### Returning User With A Stored Grant

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-identifier-storage-returning-user`

**Actor**: `cpt-frontx-telemetry-actor-end-user`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- The end user granted consent on an earlier page load, and the application stored that answer with its markers. On this page load the client reads that answer through the consent source at start; a `setConsent('granted')` call before start is allowed and replaced by the read. The client starts in browser storage and takes over the stored device identifier, and the stored session if it is still within the inactivity window, because the recorded markers equal the current ones.
- The stored session has expired. The client keeps the stored device identifier and the first refresh makes a new session, with the session-start event, as shipped.
- An earlier version of the package stored the pair, with no markers beside it, and no denial or reset has been stored since. The read at start gives granted with both markers empty. The client adopts the pair, takes the pair over as above, and records the current markers beside the pair.

**Error Scenarios**:
- The application calls `resetIdentity()` before start: the store is unsettled from its start, takes over neither stored identifier, and writes its new pair when the reset's write is stored. The first refresh makes the session.
- The recorded markers differ from the current ones, because a denial or a reset was stored since the pair was written: the pair counts as absent, and the client writes its own new pair.
- The pair has no markers beside it and the read at start does not give granted with both markers empty: the pair counts as absent and is not adopted, at this start or any later one.
- The consent source does not return granted at start, also after a `setConsent('granted')` call before start: the client starts in memory and removes the stored pair and its markers, so the stored device identifier is lost for the next page load.
- Reading browser storage throws at start: the client makes its own identifiers and tries to write them.

**Steps**:
1. [x] - `p1` - End user returns, having granted consent on an earlier visit - `inst-ru-user-returns`
2. [x] - `p1` - At start the client reads the answer the application stored through the consent source, after any `setConsent` call before start, whose state the read replaces - `inst-ru-set-before-start`
3. [x] - `p1` - Application starts the client; the store starts in browser storage, using `cpt-frontx-telemetry-algo-identifier-storage-start` - `inst-ru-start`
4. [x] - `p1` - The store takes over the stored device identifier and a valid stored session when the marker rule accepts the stored pair, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage` - `inst-ru-take-over`
5. [x] - `p1` - **IF** the stored pair has no markers beside it, the store adopts the pair only as `cpt-frontx-telemetry-algo-identifier-storage-accept` allows, and records the current markers beside the pair - `inst-ru-adopt`
6. [x] - `p1` - The session plugin finds the taken-over session at setup and records no session-start event; with no valid stored session the first refresh makes one and the event is recorded - `inst-ru-session-start`
7. [x] - `p1` - **RETURN** records that carry the device identifier from the earlier page load, when the marker rule accepted or adopted the stored pair - `inst-ru-return`

### Application Resets The User

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-identifier-storage-reset`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- A user signs out while consent is granted. The application calls `resetIdentity()`. Later records carry a new session and a new device identifier. Browser storage holds none of the keys until the reset's write is stored, and then holds the new pair with the reset's marker.
- The same while consent is unknown or denied: later records carry a new pair from memory, and browser storage holds none of the keys.
- Another tab applies the same reset. That tab records its own new pair with the same reset marker by the end of the check that found the reset, so each tab accepts the other's pair once both are settled, and in browser-storage mode the tabs end on one session.
- The application calls `resetIdentity()` before start: the client starts with a new device identifier and takes over neither stored identifier. The first refresh makes a new session, and the session-start event is recorded as on a first visit.

**Error Scenarios**:
- Writing the new pair throws: records carry the new identifiers from memory, and the device identifier is written again with the next session write. After a reset found from another tab the store removes the stored pair and its markers. At the settle of an own reset, a part of the new pair can stay stored without the current markers, and it counts as absent.
- A pair recorded with an earlier reset marker appears in browser storage later: the store treats that pair as absent and never stamps the pair.
- The gate is paused when the reset is applied: the store removes the stored pair and its markers at once, makes the new pair in memory, and writes the new pair once the pause has ended and the store has settled.
- The consent writer keeps failing: the store stays unsettled and the new pair lasts for the page only.
- The application calls `resetIdentity()` before start, and start stops before the first refresh, because a plugin's set-up throws or a connector or the consent source destroys the client: browser storage keeps neither identifier from before the reset, so the next page load takes up neither.
- The application uses no connector: the reset clears the identity as the consent-gate feature says and leaves both identifiers as shipped.

**Steps**:
1. [x] - `p1` - Application calls `resetIdentity()`; the gate's identity reset reaches the store, using `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`. A reset another tab made reaches the store the same way, as the tab-sync feature defines - `inst-rs-call`
2. [x] - `p1` - **IF** the client has not started, the store remembers the reset and applies the reset at start, before the store reads anything, using `cpt-frontx-telemetry-algo-identifier-storage-start` - `inst-rs-before-start`
3. [x] - `p1` - **ELSE** the store makes a new pair; for an own reset the store becomes unsettled and removes the stored pair and its markers, and for a reset from another tab the store writes the new pair with the reset marker read or removes the stored pair, as the store's mode requires. A reset a connector handler makes during the start pass can come before the client has a session; the first refresh then makes the session - `inst-rs-after-start`
4. [x] - `p1` - Application records events; the records carry the new pair. For a reset applied after start the session plugin records no session-start event for the new session. For a reset applied before the client has a session the first refresh makes the session, and the session-start event is recorded as on a first visit - `inst-rs-record`
5. [x] - `p1` - **RETURN** nothing awaitable, as `resetIdentity()` does - `inst-rs-return`

## 3. Processes / Business Logic (CDSL)

### Store Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-start`

The consent gate's start pass calls this algorithm in a client with application connectors, after it reads the effective state and before it passes that state to connectors. The client has given the store the markers read at start before then. The start pass runs before the plugins are set up and before the first session refresh, so the store has its mode and its device identifier before anything reads them. A client whose read at start fails starts paused, and the store's start runs at the end of that pause instead, using `cpt-frontx-telemetry-algo-identifier-storage-end-pause`, which gives the store the answer and the markers read. A client whose gate is locked starts the store with denied. A client without application connectors does not call this algorithm: that client's store is in browser storage from construction and behaves as shipped.

**Input**: The effective state the gate has at start, the consent answer read at start, the current markers, and whether a reset was called before start

**Output**: The store in browser storage or in memory, with a held device identifier

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing; nothing is read, written or removed - `inst-st-check-closed`
2. [x] - `p1` - **IF** a reset was called before start, apply it now, before anything is read from browser storage: remove the stored pair and its markers without reading either, as at any own reset, make a new device identifier, hold no session, and become unsettled, unless the client has already told the store that the reset's write was stored. While unsettled the stored pair counts as absent and nothing is written; the settle writes the new pair. A reset applied at start makes no session itself: the first refresh makes one, and the session-start event is recorded as on a first visit - `inst-st-pending-reset`
3. [x] - `p1` - **IF** the effective state is granted - `inst-st-check-granted`
   1. [x] - `p1` - Switch to browser storage, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`; the store holds no session yet, so it writes none and leaves the session to the first refresh - `inst-st-start-storage`
   2. [x] - `p1` - **IF** a write in that switch failed, the write has handled it as `cpt-frontx-telemetry-algo-identifier-storage-write` defines, so browser storage keeps no stale stored session beside the current markers - `inst-st-reset-write-failed`
4. [x] - `p1` - **ELSE** the effective state is unknown or denied - `inst-st-check-not-granted`
   1. [x] - `p1` - Remove the stored pair without reading it, including one an earlier run of the application wrote, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory` - `inst-st-remove-keys`
   2. [x] - `p1` - Make a new device identifier in memory for the page load - `inst-st-make-device`
   3. [x] - `p1` - Hold no session. The session plugin finds none at setup, the first refresh makes one, and the session-start event is recorded as on a first visit - `inst-st-no-session`
5. [x] - `p1` - The store has left not started: the step above set its mode, so nothing more is marked - `inst-st-mark-started`
6. [x] - `p1` - **RETURN** nothing - `inst-st-return`

### Effective State From The Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-consent-state`

The consent gate's consent change calls this algorithm in a client with application connectors after it updates the set state and before it compares the effective state or passes anything to connectors: for every own `setConsent` call, also during a pause and for a granted state set again, and for every state read from the consent source that the gate applies when the effective state changes or is not granted. For a denial the consent check found this tab missed, the gate calls `cpt-frontx-telemetry-algo-identifier-storage-missed-denial` instead, and then this algorithm for the state the check applies.

**Input**: The effective state after the call, whether the call is a denial, and whether the call is an own change or a read of the consent source

**Output**: The store in the mode the state requires, unsettled after an own change, with a new pair after a denial, and the stored pair and its markers removed for a state read that is not granted and for a denial

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing - `inst-cs-check-closed`
2. [x] - `p1` - **IF** the call is an own change, become unsettled before anything below, so a switch to browser storage takes up and writes nothing until the change is stored - `inst-cs-own`
3. [x] - `p1` - **IF** the store has not started, **RETURN** nothing; the start, or the end of the pause a client started in, gives the store the state the gate has then - `inst-cs-check-started`
4. [x] - `p1` - **IF** the store is paused and the effective state is not denied, **RETURN** nothing; the end of the pause applies the state the pause ends in, using `cpt-frontx-telemetry-algo-identifier-storage-end-pause`. A denial goes on during a pause as outside a pause - `inst-cs-check-paused`
5. [x] - `p1` - **IF** the effective state is granted - `inst-cs-check-granted`
   1. [x] - `p1` - **IF** the store is in memory, switch to browser storage, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage` - `inst-cs-to-storage`
   2. [x] - `p1` - **ELSE** the store is already in browser storage and nothing changes - `inst-cs-stay-storage`
   3. [x] - `p1` - **IF** the store gave up browser storage for the page, it stays in memory and the switch above does not run - `inst-cs-given-up`
6. [x] - `p1` - **ELSE** the effective state is unknown or denied - `inst-cs-check-not-granted`
   1. [x] - `p1` - **IF** the gate says the call is a denial, drop the held pair: make a new device identifier and hold no session, so the next record makes a new session and records no session-start event for that session. **ELSE** keep the held values, so a later grant stores them - `inst-cs-new-pair`
   2. [x] - `p1` - Switch to memory, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`, with the removal when the state was read from the consent source, the call is a denial, or the call is an own change that moves the effective state from granted to unknown, also in memory already and when this client never had a grant. An own change that leaves the effective state as it is switches nothing and removes nothing; the store is unsettled after every own change, so nothing is written back until that change is stored - `inst-cs-to-memory`
7. [x] - `p1` - **RETURN** nothing - `inst-cs-return`

### Current Markers

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-markers`

The client calls this algorithm with the markers the client treats as current. The store never reads the consent source. The client calls the algorithm at these moments, and at no other:
- with both markers, at the baseline: the read at start, before the start pass, and the first successful read after a client started paused, which the end of the pause passes with the answer read, before the store decides acceptance or adoption;
- with the reset marker read, at the step that applies a reset found from another tab, once the store has made the new pair, so a step that fails before moves neither;
- with the revocation marker read, at the step that applies a denial found from another tab, once the store has made the new pair, and when the revocation marker read differs while the effective state is already denied, before the state read is applied;
- with both markers, when the client takes the markers of its own stored write as applied, through `cpt-frontx-telemetry-algo-identifier-storage-settle` for a write that settles the store and through this algorithm for any other own write, also one that failed after its read;
- with both markers read, at the end of a consent check.

**Input**: One or both markers, and whether an own change of this tab is still outstanding or unsaved

**Output**: The current markers updated; the store settled when no own change is left

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing - `inst-mk-check-closed`
2. [x] - `p1` - Take the markers given as the current markers - `inst-mk-take`
3. [x] - `p1` - **IF** the markers given equal the markers the store had, nothing changes. This is the case for a plain own write, which stores the markers the store already had, and for the end of a check that applied nothing - `inst-mk-same`
4. [x] - `p1` - **ELSE IF** no reset or denial was applied with the markers given, a stored pair recorded with the earlier markers counts as absent from the next read on: the next session read keeps the held session and the next refresh writes the held pair with the new markers - `inst-mk-changed`
5. [x] - `p1` - **IF** the store is unsettled, both markers are given after everything the read or the write found has been applied, and no own change is outstanding or unsaved, settle under these markers, using `cpt-frontx-telemetry-algo-identifier-storage-settle`; this is how a store settles when its last own change was discarded for another tab's denial. A single marker, given when a missed reset or a missed denial is applied, never settles the store, since a settle there would write the pair from before that reset or denial under the new marker - `inst-mk-settle`
6. [x] - `p1` - **RETURN** nothing - `inst-mk-return`

### Own Change Settled

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-settle`

The client calls this algorithm, as "own change settled, with these markers", when the client takes markers as applied and no own change of this tab is outstanding or unsaved: the markers of its last own stored write, or, when its last own changes were discarded for another tab's denial, the markers of that denial, which the client learned after those changes. An own reset is always written, so a store a reset made unsettled settles by that reset's write or a later own reset's write.

**Input**: The markers the write stored

**Output**: A settled store, with its held pair written under those markers in browser-storage mode

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing - `inst-se-check-closed`
2. [x] - `p1` - Take the markers as current, as `cpt-frontx-telemetry-algo-identifier-storage-markers` does - `inst-se-markers`
3. [x] - `p1` - Stop being unsettled. **IF** the store has not started, **RETURN** nothing: the start then finds the store settled - `inst-se-unmark`
4. [x] - `p1` - **IF** the store is paused, remember that a write is owed, so the end of the pause writes the held pair, and **RETURN** nothing - `inst-se-paused`
5. [x] - `p1` - **IF** the store is in browser storage, write the held session and the held device identifier, using `cpt-frontx-telemetry-algo-identifier-storage-write`, over the stored pair, which counts as absent unless its markers equal the ones just taken: one write of the pair and then the markers. The held pair is written also over a stored pair with equal markers, so a grant set again in an idle tab writes that tab's held session over the session another tab continues - `inst-se-write`
6. [x] - `p1` - **RETURN** nothing - `inst-se-return`

### Stored Pair Acceptance

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-accept`

The marker rule. The switch to browser storage, the session read and the session refresh apply the marker rule to what they read in browser-storage mode.

**Input**: What browser storage holds under the session key, the device key and the markers key, and whether the markers read threw; the current markers; whether the store is unsettled; whether this is the store's start, and the consent answer read at that start

**Output**: The stored pair accepted, adopted, absent, or nothing stored

**Steps**:
1. [x] - `p1` - **IF** neither the session key nor the device key holds a value, **RETURN** nothing stored - `inst-ac-nothing`
2. [x] - `p1` - **IF** the store is unsettled, which includes a start that applied a reset called before start whose write is not stored yet, **RETURN** absent, whatever the stored pair and its markers hold - `inst-ac-reset-at-start`
3. [x] - `p1` - **IF** the markers key holds both markers and those markers equal the current markers, **RETURN** accepted - `inst-ac-equal`
4. [x] - `p1` - **ELSE IF** the markers key holds a value, with markers that differ from the current ones or that cannot be parsed as both markers, or the read of the markers key threw, **RETURN** absent - `inst-ac-differ`
5. [x] - `p1` - **ELSE** the stored pair has no markers beside it, as an earlier version wrote it - `inst-ac-no-markers`
   1. [x] - `p1` - **IF** this is the store's start, or the store adopted a pair at its start whose markers the store has not yet written, the consent answer read at start is granted, and both current markers are empty, **RETURN** adopted; the switch to browser storage, or the next refresh, then records the current markers beside the pair - `inst-ac-adopt`
   2. [x] - `p1` - **ELSE** **RETURN** absent. A consent answer that counts as granted only through `unsetCountsAsGranted`, a non-empty marker and any time after start, outside an adoption whose markers are not yet written, each leave the pair absent - `inst-ac-not-adopted`

### Switch To Browser Storage

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`

**Input**: The held device identifier and the held session, if any; the current markers; whether the store is unsettled; whether this is the store's start, and the consent answer read at that start

**Output**: The store in browser storage, with its held values taken over from an accepted stored pair or written to browser storage with the current markers

**Steps**:
1. [x] - `p1` - Set the mode to browser storage, before any write below, since the write algorithm writes nothing outside browser-storage mode. A write below that fails leaves the store in browser storage with its held values - `inst-sw-set-mode`
2. [x] - `p1` - **TRY** read the stored device identifier, in a **TRY** of its own the stored session record, and in a third the recorded markers, so one read that throws does not lose what the others gave. While unsettled the store reads nothing: it takes over nothing and writes nothing, makes a device identifier when it holds none, and **RETURN**s - `inst-sw-read`
3. [x] - `p1` - **CATCH** a read that throws: log it through the shipped logger and go on as if that value were not stored. A stored session that cannot be parsed is not a failed read: such a session is not valid, and nothing is logged - `inst-sw-read-failed`
4. [x] - `p1` - Decide whether the stored pair is accepted, using `cpt-frontx-telemetry-algo-identifier-storage-accept`; a markers read that threw counts as differing markers - `inst-sw-accept`
5. [x] - `p1` - **IF** the stored pair is accepted or adopted and a device identifier is stored - `inst-sw-check-device`
   1. [x] - `p1` - Take the stored device identifier over as the held device identifier - `inst-sw-take-device`
6. [x] - `p1` - **ELSE** this client keeps its own device identifier. A stored pair that counts as absent, from before a denial or a reset or from a tab that has not applied one, gives nothing - `inst-sw-own-device`
   1. [x] - `p1` - **IF** the store holds no device identifier, make one - `inst-sw-make-device`
   2. [x] - `p1` - Ask for a write of the held device identifier, made at step `inst-sw-write-asked` - `inst-sw-write-device`
7. [x] - `p1` - **IF** the stored pair is accepted or adopted and the stored session record is valid - `inst-sw-check-session`
   1. [x] - `p1` - Take the stored session over as the held session - `inst-sw-take-session`
8. [x] - `p1` - **ELSE IF** the store holds a session - `inst-sw-check-held-session`
   1. [x] - `p1` - Ask for a write of the held session, made at step `inst-sw-write-asked` - `inst-sw-write-session`
9. [x] - `p1` - **IF** the stored pair counts as absent, the write is over a stale stored session, so the write removes the stale stored session before the markers are written when no session of this store replaces it - `inst-sw-remove-stale-session`
10. [x] - `p1` - **IF** the stored pair was adopted, ask for the markers only, so the pair is accepted from then on by the equal markers. The adoption is complete once that write succeeds; when that write fails the store keeps the pair, removes nothing because of the failure, and writes the markers with its next write of the pair - `inst-sw-adopt-markers`
11. [x] - `p1` - Make the writes asked for in one call, using `cpt-frontx-telemetry-algo-identifier-storage-write`, which tells whether the write failed - `inst-sw-write-asked`
12. [x] - `p1` - **RETURN** nothing; records already made keep the identifiers they were stamped with - `inst-sw-return`

### Switch To Memory

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`

**Input**: The store in either mode, and whether the caller asks for the removal

**Output**: The store in memory, with none of the keys in browser storage when the removal was asked, and its held values unchanged

**Steps**:
1. [x] - `p1` - **IF** the caller asks for the removal, **TRY** remove the session key, the device key and the markers key, without reading any of them; the start, a read of a state that is not granted, a denial, an own change from granted to unknown and a reset ask for the removal, and an own change that leaves the effective state as it is does not - `inst-sm-remove`
2. [x] - `p1` - **CATCH** a removal that throws: log it through the shipped logger and go on - `inst-sm-remove-failed`
3. [x] - `p1` - Keep the held device identifier and the held session as they are; after a denial the held values are the new pair the store made before this switch - `inst-sm-keep`
4. [x] - `p1` - Set the mode to memory - `inst-sm-set-mode`
5. [x] - `p1` - **RETURN** nothing - `inst-sm-return`

### Missed Denial

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-missed-denial`

The consent gate's consent change calls this algorithm in a client with application connectors when the consent check or a consent write applies a denial this tab missed, after the gate has started the new generation and before the gate applies the state read. The client gives the store the revocation marker read once this algorithm has made the new pair, so a step that fails before moves neither. The stored pair stays: another tab can have stored a valid pair after a grant that followed the denial, and the marker rule decides whether that pair is taken up. A missed denial does not make the store unsettled, because the denial's marker is known from the read.

**Input**: A denial this tab missed

**Output**: A new held pair in memory, and nothing stored removed

**Steps**:
1. [x] - `p1` - **IF** the store is closed or has not started, **RETURN** nothing - `inst-mi-check-closed`
2. [x] - `p1` - Set the mode to memory, without removing anything stored. The state the check or the write applies next sets the mode, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state`: granted switches to browser storage, and a state that is not granted removes the stored pair, as at any read - `inst-mi-memory`
3. [x] - `p1` - Drop the held pair: make a new device identifier and hold no session, so the next record makes a new session and records no session-start event for that session - `inst-mi-new-pair`
4. [x] - `p1` - **RETURN** nothing - `inst-mi-return`

### Store Pause

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-pause`

The consent gate's pause calls this algorithm in a client with application connectors when a read of the consent source fails, at start or after start, as the consent-gate feature defines. A locked gate never pauses.

**Input**: The gate's pause

**Output**: A paused store, with its mode and its held values as they were

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing - `inst-pa-check-closed`
2. [x] - `p1` - Mark the store paused and keep its mode and its held values. Until the pause ends, the session read and the session refresh work from the held session as in memory mode, the write writes nothing, a state that is not denied is not applied, and a denial and a reset apply as `inst-cs-new-pair` and `inst-ir-paused` say: both remove the stored pair and its markers at once and make a new pair in memory. A settle during the pause leaves the settle's write owed. The store reads, writes and removes nothing stored because of the failure - `inst-pa-mark`
3. [x] - `p1` - **RETURN** nothing - `inst-pa-return`

### End Of A Pause

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-end-pause`

The consent gate calls this algorithm at the first successful read after a pause, before the consent check applies what the check read.

**Input**: The effective state that will be in force after the consent check that ends the pause, as `inst-ps-end-store` of `cpt-frontx-telemetry-algo-consent-gate-pause` defines, which is the state of this tab's own unsaved change when the check keeps that change; and the consent answer and the markers read

**Output**: A store that is not paused, in the mode that state requires

**Steps**:
1. [x] - `p1` - **IF** the store is not paused, **RETURN** nothing - `inst-ep-check-paused`
2. [x] - `p1` - Mark the store not paused - `inst-ep-unmark`
3. [x] - `p1` - **IF** the store has not started, because the client started paused, take the markers read as current, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, and then start the store with that effective state and the answer read, using `cpt-frontx-telemetry-algo-identifier-storage-start`, so acceptance and adoption use those markers - `inst-ep-first-mode`
4. [x] - `p1` - **ELSE** apply that effective state, and not the answer read, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state`, so a store whose tab keeps an own unsaved denial stays in memory mode - `inst-ep-mode`
5. [x] - `p1` - **IF** a write is owed from a settle during the pause, the store is in browser storage now and is not unsettled, write the held session and the held device identifier with the current markers, using `cpt-frontx-telemetry-algo-identifier-storage-write` - `inst-ep-write-reset`
6. [x] - `p1` - Forget the owed write and **RETURN** nothing - `inst-ep-return`

### Device Identifier For A Record

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-device-identifier`

In a client with application connectors the device plugin is set up after the start pass. The device plugin reaches this algorithm before the store has started only in a client that started paused.

**Input**: A request from the device plugin, at setup or for one record

**Output**: The device identifier the plugin stamps as `context_device_id`

**Steps**:
1. [x] - `p1` - **IF** the client has no application connectors - `inst-dv-check-shipped`
   1. [x] - `p1` - At the device plugin's setup, read the stored device identifier; **IF** none is stored or the read throws, make a device identifier and write that identifier. Log a read or write that throws through the shipped logger - `inst-dv-shipped-read`
   2. [x] - `p1` - **RETURN** that value; the plugin keeps the value for every record of the page load - `inst-dv-shipped-return`
2. [x] - `p1` - **IF** the store holds no device identifier, which happens only before the store has started, make a device identifier and hold that identifier in memory; nothing is read or written, and the store's start can replace that identifier - `inst-dv-make-before-start`
3. [x] - `p1` - **RETURN** the held device identifier, as the store's current value on every record. The store never reads browser storage for this algorithm; the store reads the stored identifier only at start and on a switch to browser storage, so a later change of the held value reaches the next record - `inst-dv-return-held`

### Session Read

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-session-read`

The session manager's session accessor calls this algorithm. The session plugin calls the accessor at setup, to decide whether to record the session-start event, and for every record. In a client with application connectors the session plugin is set up after the start pass, so this algorithm is reached before the store has started only in a client that started paused.

**Input**: A request for the current session

**Output**: The current session, or none

**Steps**:
1. [x] - `p1` - **IF** the client has no application connectors, **RETURN** the stored session record if it is valid, as shipped; a read that throws gives no session - `inst-sr-shipped`
2. [x] - `p1` - **IF** the store is not started, closed, in memory, paused or unsettled, **RETURN** the held session if it is within the inactivity window, or none. Before start the held session is one a refresh made in memory, and the store's start can replace that session - `inst-sr-memory`
3. [x] - `p1` - **TRY** read the stored session record and the recorded markers - `inst-sr-read`
4. [x] - `p1` - **CATCH** a read that throws: **RETURN** the held session if it is within the inactivity window, or none. The failed read is not logged, as shipped - `inst-sr-read-failed`
5. [x] - `p1` - **IF** the stored record is valid and the stored pair is accepted or adopted, using `cpt-frontx-telemetry-algo-identifier-storage-accept` - `inst-sr-check-stored`
   1. [x] - `p1` - Take the stored session over as the held session and **RETURN** the held session, so tabs on the same storage under the same markers share one session. **IF** a write has failed and the held session is the same one with a later last activity, keep the held one, so activity the failed writes lost still counts - `inst-sr-take-stored`
6. [x] - `p1` - **IF** the store holds a session within the inactivity window, **AND** the stored pair counts as absent or a write has failed, **RETURN** the held session - `inst-sr-held-after-failure`
7. [x] - `p1` - **RETURN** none; the session plugin then refreshes, and the refresh decides whether the held session continues - `inst-sr-none`

### Session Refresh

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

The session manager's refresh calls this algorithm. The refresh keeps the rules of `cpt-frontx-telemetry-algo-event-collection-session-refresh`: a valid session continues, a missing or expired one gives a new session, last activity is set to now and the session is written. In a client with application connectors the first refresh and the activity listeners come after the start pass, so this algorithm is reached before the store has started only in a client that started paused.

**Input**: A refresh, from start, observed activity, navigation or a record that found no session

**Output**: A held session whose last activity is now, written with the current markers in browser-storage mode

**Steps**:
1. [x] - `p1` - **IF** the client has no application connectors, run `cpt-frontx-telemetry-algo-event-collection-session-refresh` as shipped, reading and writing through the store, and **RETURN** - `inst-sf-shipped`
2. [x] - `p1` - **IF** the store is not started, continue or make the held session in memory as step `inst-sf-check-memory` does; nothing is read or written, and the store's start can replace that session - `inst-sf-check-started`
3. [x] - `p1` - **IF** the store is closed, in memory, paused or unsettled - `inst-sf-check-memory`
   1. [x] - `p1` - **IF** the held session is within the inactivity window, continue the held session: keep its identifier and start time - `inst-sf-memory-continue`
   2. [x] - `p1` - **ELSE** make a new session with the start time now - `inst-sf-memory-new`
   3. [x] - `p1` - Set last activity to now and **RETURN**; nothing is written - `inst-sf-memory-return`
4. [x] - `p1` - **TRY** read the stored session record and the recorded markers - `inst-sf-read`
5. [x] - `p1` - **CATCH** a read that throws: treat the stored record as unreadable and the stored pair as not known. The failed read is not logged, as shipped - `inst-sf-read-failed`
6. [x] - `p1` - **IF** the stored record is valid and the stored pair is accepted or adopted, using `cpt-frontx-telemetry-algo-identifier-storage-accept`, continue the stored session: take its identifier and start time; for an adopted pair the write below records the markers too - `inst-sf-continue-stored`
7. [x] - `p1` - **ELSE IF** the store holds a session, the held session is within the inactivity window, **AND** (the stored pair counts as absent **OR** a write has failed **OR** the read threw), continue the held session and make no other - `inst-sf-continue-held`
8. [x] - `p1` - **ELSE** make a new session with the start time now - `inst-sf-new`
9. [x] - `p1` - **IF** the stored pair counts as absent, ask for a device write too, and make the write over a stale stored session; **IF** the read threw, ask for a device write too. So the markers this write records sit beside this store's own pair and not beside another tab's identifiers - `inst-sf-absent-device`
10. [x] - `p1` - Set last activity to now, hold the session, and write the session, using `cpt-frontx-telemetry-algo-identifier-storage-write` - `inst-sf-write`
11. [x] - `p1` - **RETURN** nothing - `inst-sf-return`

### Browser-Storage Write

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-write`

In a client with application connectors this algorithm is reached before start only through the switch to browser storage that the start calls, and that switch sets the mode first. The pair and its markers are separate keys, written one after the other, not in one step.

**Input**: The writes asked for: the held session, the held device identifier, the markers only after an adoption, or the pair; whether the write is over a stale stored session; the current markers

**Output**: Whether the write failed; the values written with the current markers, or the failure remembered and logged

**Steps**:
1. [x] - `p1` - **IF** the store is not started, closed, in memory, paused or unsettled, **RETURN** that nothing was written, which is not a failure; only browser-storage mode writes, and not during a pause or while unsettled - `inst-wr-check-mode`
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
4. [x] - `p1` - **IF** the write is over a stale stored session and no session was written above, **TRY** remove the stored session. **CATCH** a removal that throws: log the failed removal and remember that a write failed - `inst-wr-remove-stale`
5. [x] - `p1` - **IF** the write is over a stale stored session and the session write or the stale-session removal failed, **TRY** remove the session key, the device key and the markers key, keep the held pair in memory, and remember that a write failed and that the device identifier is still to be written. **CATCH** a removal that throws: log the failed removal once, give up browser storage for the page, set the mode to memory, and **RETURN** that the write failed - `inst-wr-stale-failed`
6. [x] - `p1` - **IF** every write and removal asked above succeeded and something was written, or only the markers were asked after an adoption, **TRY** write the current markers under the markers key, after the pair. **CATCH** a markers write that throws: log it through the shipped logger and remember that a write failed. **ELSE** write no markers, so a stored pair that counted as absent still counts as absent - `inst-wr-markers`
7. [x] - `p1` - **RETURN** whether any write or removal above failed; the held values stay as they are either way, and every caller handles a failure of the pair or of the markers as a failed write - `inst-wr-return`

### Identity Reset Of The Identifiers

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`

The consent gate's identity reset calls this algorithm in a client with application connectors, for the client's own `resetIdentity()` and for a reset another tab made, which the consent check or a consent write applies, as the tab-sync feature defines. For a reset from another tab the client gives the store the reset marker read once this algorithm has made the new pair, and the store writes that pair at the handover of both markers that ends the check or the write that found the reset, after the state read of that check or write has been applied. The identity reset here is one operation and knows nothing of tabs: each tab a reset reaches makes its own pair, and tabs that apply the same reset record the same reset marker, so they accept each other's pair.

**Input**: A reset, and whether it is an own reset

**Output**: The result of a reset after start: a new held session and a new held device identifier. For an own reset the store is unsettled and the stored pair and its markers removed. For a reset from another tab, in browser-storage mode the new session and the new device identifier are written with the reset marker read, in memory mode the stored pair and its markers removed. A reset applied at start gives a new held device identifier and no session

**Steps**:
1. [x] - `p1` - **IF** the store is closed, **RETURN** nothing - `inst-ir-check-closed`
2. [x] - `p1` - **IF** the store has not started, remember that a reset was called and **RETURN** nothing; nothing is read or written, and the store applies the reset at start, using `cpt-frontx-telemetry-algo-identifier-storage-start` - `inst-ir-before-start`
3. [x] - `p1` - **IF** the reset is an own reset, become unsettled. **ELSE** the client gives the reset marker read as the current reset marker once the new pair is made. From then on a stored pair recorded with an earlier reset marker counts as absent, so the previous user's pair is not picked up again - `inst-ir-remember`
4. [x] - `p1` - Make a new device identifier and a new session, with the start time and last activity now. No session-start event is recorded for the new session, as for a session renewed after inactivity. **IF** the store holds no session, because the first refresh has not run or a denial has dropped it, make no session: the next refresh or record makes one, and before the first refresh the session-start event is recorded - `inst-ir-make-pair`
5. [x] - `p1` - **IF** the store is paused, or the reset is an own reset, remove the stored pair and its markers at once, as `inst-sm-remove` and `inst-sm-remove-failed` do, because the reset causes the removal and not the failed read; write nothing, and **RETURN** nothing. The settle, or the end of the pause after it, writes the new pair - `inst-ir-paused`
6. [x] - `p1` - **IF** the store is in browser storage - `inst-ir-check-storage`
   1. [x] - `p1` - Write nothing yet: the state read of the same check or write may not be granted. Owe the write of the new session and the new device identifier, and make that write at the handover of both markers that ends that check or write, after the state read has been applied, over the stored pair, whose session is removed when the store holds none, only if the store is then in browser storage, settled, not paused and not closed, using `cpt-frontx-telemetry-algo-identifier-storage-write` - `inst-ir-write`
   2. [x] - `p1` - **IF** the write failed, remove the stored pair and its markers, as `inst-sm-remove` and `inst-sm-remove-failed` do, so a removal that throws is logged. Remember that a session write has failed, so the session read returns the held session and the next refresh continues that session and writes it again. Remember also that the device identifier is still to be written, so that identifier is written with the next session write and browser storage keeps no pair from before the reset - `inst-ir-write-failed`
7. [x] - `p1` - **ELSE** the store is in memory: remove the stored pair again, using `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory` - `inst-ir-memory-remove`
8. [x] - `p1` - **RETURN** nothing - `inst-ir-return`

### Store Destroy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-identifier-storage-destroy`

The consent gate's destroy drop calls this in a client with application connectors. Records a destroy hook makes before then still read and write through the store as usual.

**Input**: The store in any state

**Output**: A closed store

**Steps**:
1. [x] - `p1` - **IF** a reset was called before start and the store never started, remove the stored pair and its markers: both are from before the reset. This happens when the application destroys a client it never started, when the consent source destroys the client while start reads the source, or when a client that started paused is destroyed before its first successful read - `inst-ds-pending-reset`
2. [x] - `p1` - Mark the store closed. From then on the store reads, writes and removes nothing in browser storage, and a session read gives the held session from memory - `inst-ds-close`
3. [x] - `p1` - **RETURN** nothing; a consent change after destroy is ignored by the gate, so the keys stay as they are until a client next starts - `inst-ds-return`

## 4. States (CDSL)

### Identifier Storage Mode State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-identifier-storage-mode`

**States**: not started, memory, browser storage, closed

**Initial State**: not started

This machine is for a client with application connectors. A client without application connectors that collects, the collector-only client, is in browser storage from construction to the end and never changes mode. A production build in the state without a connector stores nothing; the connector-delivery feature owns that state.

Session read, session refresh and the device identifier are reachable in the not-started state only in a client that started paused, and then work in memory and read and write nothing. The write is not reachable there, except through the switch to browser storage the start calls, which leaves not started before the switch writes. Closed is terminal, and no transition returns to not started. A pause keeps the mode, as `cpt-frontx-telemetry-state-identifier-storage-pause` says. Unsettled keeps the mode too, as `cpt-frontx-telemetry-state-identifier-storage-reset` says.

**Transitions**:
1. [x] - `p1` - **FROM** not started **TO** memory **WHEN** the start pass, or the end of the pause a client started in, gives an effective state that is unknown or denied; the stored pair and its markers are removed unread and a new device identifier is made - `inst-md-start-memory`
2. [x] - `p1` - **FROM** not started **TO** browser storage **WHEN** the start pass, or the end of the pause a client started in, gives a granted effective state; a stored pair is taken over when the marker rule accepts or adopts it - `inst-md-start-storage`
3. [x] - `p1` - **FROM** memory **TO** browser storage **WHEN** the effective state changes to granted and the store has not given up browser storage; a stored pair the marker rule accepts is taken over, and otherwise the held values are written with the current markers unless the store is unsettled - `inst-md-memory-storage`
4. [x] - `p1` - **FROM** browser storage **TO** memory **WHEN** the effective state changes to unknown or denied; the stored pair and its markers are removed at once, for a state read and for an own change alike, the held values are kept on a change to unknown, and a denial makes a new pair - `inst-md-storage-memory`
5. [x] - `p1` - **FROM** memory **TO** memory **WHEN** a state that is not granted is read again from the consent source, or an identity reset is applied; the stored pair and its markers are removed again. A state that is not granted set again by this tab removes nothing - `inst-md-memory-memory`
6. [x] - `p1` - **FROM** browser storage **TO** browser storage **WHEN** granted is set again, which changes nothing; an own reset, which removes the stored pair and its markers; a reset from another tab, which writes the new pair with the reset marker read; or a settle, which writes the held pair - `inst-md-storage-storage`
7. [x] - `p1` - **FROM** browser storage or memory **TO** memory **WHEN** the consent check or a consent write applies a denial this tab missed; a new pair is made and nothing stored is removed, and the state applied next moves the store on by the transitions above - `inst-md-missed-denial`
8. [x] - `p1` - **FROM** not started **TO** memory **WHEN** the start pass of a locked gate gives denied; the store stays in memory for the client's life; it removes the stored pair at its start and at each reset it applies, and an own call that leaves its effective state at denied removes nothing - `inst-md-locked`
9. [x] - `p1` - **FROM** browser storage **TO** memory **WHEN** a write over a stale stored session failed and the removal of the three keys after that write failed too; the store gives up browser storage for the page - `inst-md-give-up`
10. [x] - `p1` - **FROM** memory **TO** memory **WHEN** the effective state changes to granted after the store gave up browser storage; nothing is read or written - `inst-md-given-up`
11. [x] - `p1` - **FROM** not started **TO** not started **WHEN** consent is set or a reset is called before start, or a session or device identifier is asked for in a client that started paused; nothing is read or written, a reset is remembered for start, and a pair asked for is made in memory - `inst-md-before-start`
12. [x] - `p1` - **FROM** not started, memory or browser storage **TO** closed **WHEN** the destroy drop runs; a reset still pending from before start removes the stored pair and its markers, and nothing is read, written or removed afterwards - `inst-md-close`

### Identifier Store Pause State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-identifier-storage-pause`

**States**: not paused, paused

**Initial State**: not paused

This machine is for a client with application connectors, beside the mode machine: a pause keeps the mode. A locked gate never pauses.

**Transitions**:
1. [x] - `p1` - **FROM** not paused **TO** paused **WHEN** the consent gate pauses after a failed read of the consent source, at start or after start; the store keeps its mode and its held values - `inst-pm-pause`
2. [x] - `p1` - **FROM** paused **TO** paused **WHEN** the application sets a denial; the store removes the stored pair and its markers at once, makes a new pair and becomes unsettled, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state` - `inst-pm-denial`
3. [x] - `p1` - **FROM** paused **TO** paused **WHEN** a grant or unknown is set; the store applies nothing until the pause ends - `inst-pm-other-state`
4. [x] - `p1` - **FROM** paused **TO** paused **WHEN** a reset is applied; the store removes the stored pair and its markers at once, makes the new pair in memory and becomes unsettled for an own reset; the store writes nothing until the pause has ended and the store has settled - `inst-pm-reset`
5. [x] - `p1` - **FROM** paused **TO** paused **WHEN** the client tells the store an own change settled; the store stops being unsettled and owes the write to the end of the pause - `inst-pm-settle`
6. [x] - `p1` - **FROM** paused **TO** not paused **WHEN** the first successful read ends the pause; the store takes its first mode with the answer and the markers read, or the mode the effective state that will be in force gives, and makes an owed write, using `cpt-frontx-telemetry-algo-identifier-storage-end-pause` - `inst-pm-end`
7. [x] - `p1` - **FROM** paused or not paused **TO** the same **WHEN** the destroy drop runs; the store is closed, as `inst-md-close` says, and no end of a pause reaches the store after that - `inst-pm-close`

### Reset Marker State Machine

- [x] `p2` - **ID**: `cpt-frontx-telemetry-state-identifier-storage-reset`

**States**: none, pending, unsettled, applied

**Initial State**: none

In none the current reset marker is the one the client gave at the baseline. In unsettled an own change is outstanding or unsaved, and the store accepts no stored pair and writes nothing. In applied the current reset marker is the one of the last reset this tab applied and the store is settled.

**Transitions**:
1. [x] - `p1` - **FROM** none **TO** pending **WHEN** a reset is called before start - `inst-rm-pending`
2. [x] - `p1` - **FROM** pending **TO** pending **WHEN** another reset is called before start; the store keeps one pending reset - `inst-rm-pending-again`
3. [x] - `p1` - **FROM** pending **TO** unsettled **WHEN** the store starts and the reset's write has not been stored; the stored pair counts as absent and nothing is written - `inst-rm-apply-at-start`
4. [x] - `p1` - **FROM** pending **TO** applied **WHEN** the store starts after the client told it the reset's write was stored, which happens only in a client that started paused - `inst-rm-apply-at-start-settled`
5. [x] - `p1` - **FROM** none, unsettled or applied **TO** unsettled **WHEN** an own change is made after start, any `setConsent` call or a reset, also while the store has not started in a client that started paused or while it is paused - `inst-rm-own`
6. [x] - `p1` - **FROM** unsettled **TO** unsettled **WHEN** a reset or a denial found from another tab is applied; the client gives the store the marker read, the store makes a new pair, and the store stays unsettled - `inst-rm-found-while-unsettled`
7. [x] - `p1` - **FROM** unsettled **TO** applied **WHEN** the client takes markers as applied and no own change is outstanding or unsaved: the markers of its last own stored write, or the markers read when its last own changes were discarded for another tab's denial; in browser-storage mode, outside a pause, the store writes its held pair under those markers - `inst-rm-settle`
8. [x] - `p1` - **FROM** none **TO** applied **WHEN** a reset found from another tab is applied after start; the store makes the new pair, the client gives the store the reset marker read once the new pair is made, and in browser-storage mode the new pair is written at the handover of both markers that ends the check or the write that found the reset - `inst-rm-apply`
9. [x] - `p1` - **FROM** applied **TO** applied **WHEN** another reset found from another tab is applied, or an own write without a denial or a reset is stored; the current markers move to the ones given, and a stored pair recorded with earlier ones counts as absent - `inst-rm-again`

## 5. Definitions of Done

Unit tests that need to see what a record cannot, such as the mode, the current markers, whether the store is unsettled or the remembered write failure, are tests on the store module itself. Those tests read those values through an internal accessor that is not part of the public API. Tests use a browser-storage stand-in whose reads, writes and removals can be made to throw. Tests with two clients put both on one browser-storage stand-in and one stored consent snapshot, with a consent writer whose writes the test can hold back.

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

In a client with application connectors, the store **MUST** be in browser storage while the effective state is granted, unless it gave up browser storage for the page, and in memory while the effective state is unknown or denied. The store **MUST** take its first mode at start from the state the gate has then, which in a client with a consent source is the answer of the read at start, and **MUST NOT** read, write or remove anything before start.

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

Starting in memory, the store **MUST** remove the stored pair and its markers without reading them, **MUST** make a device identifier in memory, and **MUST** hold no session until the first refresh makes one, so the session plugin records the session-start event. The inactivity rule **MUST** apply to the in-memory session.

**Verification**: A unit test stores a device identifier, a valid session and markers equal to the current ones, starts a client with consent unknown, and asserts all three keys are gone, the storage stand-in saw no read, the records carry a device identifier and session other than the stored ones, and one session-start event was recorded. With fake timers, the test advances past the session duration with no activity and asserts the next record carries a new session.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-start`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

**Touches**:
- Entities: `Session`, `Record`

### Switch To Browser Storage

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-switch-to-storage`

On a start granted and on a switch to browser storage, the store **MUST** take over a stored device identifier and a valid stored session when the marker rule accepts or adopts the stored pair, and **MUST** write its own in-memory values with the current markers otherwise, unless the store is unsettled. The store **MUST NOT** leave a stale stored session beside the current markers. A returning user under a stored grant **MUST** keep the device identifier across a reload.

**Verification**: Unit tests start granted with a stored pair recorded with the current markers and assert both are taken over and no session-start event is recorded. The tests start in memory, grant, and assert the held pair is written with the current markers. The tests start in memory, make writes throw, grant, and assert the store is in browser storage and records carry the held pair. The tests start in memory, then store a pair from outside the client with the current markers, grant, and assert that pair is taken over. The tests start granted with a stored device identifier, current markers and a stored session value that cannot be parsed, and assert the device identifier is kept and nothing is logged. The tests start granted on a stored pair whose markers differ and that holds a valid session, and assert that neither identifier is stamped, that the stored session is removed before the markers are written, and that the first record carries a new session. A test grants in one client, records, destroys it, starts a second client on the same storage with the stored grant, and asserts its first record carries the first client's device identifier.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`
- `cpt-frontx-telemetry-algo-identifier-storage-accept`
- `cpt-frontx-telemetry-flow-identifier-storage-returning-user`

**Touches**:
- Entities: `Session`, `Identifier storage mode`

### Switch To Memory And Repeated Removal

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-switch-to-memory`

On a switch to memory, which a read of the consent source, a denial or an own change from granted to unknown causes, the store **MUST** remove the stored pair and its markers at once. On a change to unknown the store **MUST** keep its held values; on a denial the store **MUST** make a new pair. In memory, the store **MUST** remove the stored pair and its markers again every time the consent source is read with a state that is not granted, also when the client never had a grant, and on every identity reset, and **MUST NOT** remove anything when this tab sets a state that is not granted again.

**Verification**: A unit test grants, records, sets unknown with its write held back, and asserts the three keys are gone at once, that nothing is written back before the write is stored, and that the next record carries the same pair. A test starts unknown, writes the three keys from outside the client, calls `setConsent('unknown')`, which leaves the effective state as it is, and asserts the keys stay, then calls `setConsent('denied')` and asserts the keys are gone at once. A test writes the keys again and runs a consent check that reads unknown again, and asserts the keys are gone; the test does the same with `resetIdentity()`.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`

**Touches**:
- Entities: `Identifier storage mode`

### The Device Identifier

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-device-identifier`

In a client with application connectors, the store **MUST** hold the device identifier in memory in both modes and give the device plugin that value on every record. The store **MUST** read the stored identifier only at start and on a switch to browser storage. The store **MUST** write the device identifier, with the current markers, when the store makes one in browser-storage mode, on a switch to browser storage, with a refresh that found the stored pair absent, when the store settles, and again with the next session write after a failed write. Before the store has started, in a client that started paused, the store **MUST** make and hold a device identifier in memory on the first request, and the store's start **MAY** replace that identifier.

**Verification**: Unit tests count storage reads of the device key across start, many records and a grant, and assert reads only at start and at the switch. A test changes the stored device key from outside the client after start and asserts records keep the held value. A test fills storage, grants, empties storage, records after activity, and asserts the device key is then written, followed by the markers key. A test starts a client paused, records, and asserts the record carries a device identifier and a session and that the storage stand-in saw no call; the first successful read then starts the store.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-device-identifier`
- `cpt-frontx-telemetry-algo-identifier-storage-write`

**Touches**:
- Entities: `Record`

### The Session In Browser Storage

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-session`

In browser-storage mode, the store **MUST** read the stored session and the recorded markers on every record and every refresh, so clients on the same storage under the same markers share one session. A missing or expired record **MUST** give a new session. Where the stored pair counts as absent under the marker rule, or a write has failed, a refresh **MUST** continue the held session and **MUST NOT** make another.

**Verification**: Unit tests grant, write a different valid session from outside the client with the current markers, record, and assert the record carries the outside session. The tests remove the session key from outside and assert the next refresh makes a new session. The tests write a valid session with markers that differ, record, and assert the record carries the held session, and that after the next refresh the stored session is the held one with the current markers and the stored device identifier is the held one. The tests make writes throw, refresh repeatedly, and assert the session identifier does not change. The tests make only the markers write throw and assert the same.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-session-read`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`
- `cpt-frontx-telemetry-algo-identifier-storage-accept`

**Touches**:
- Entities: `Session`, `Record`

### The Marker Rule

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-marker-rule`

In a client with application connectors, the store **MUST** write the current markers under the markers key only after every write of the pair the store asked for, and any stale-session removal, succeeded, and **MUST** accept a stored pair only when its recorded markers equal the current markers, or by adoption. A stored pair whose markers differ, that has no markers outside adoption, whose markers value cannot be parsed or whose markers read threw **MUST** count as absent: the store **MUST NOT** stamp either identifier from such a pair and **MUST** use its held pair instead. The current markers **MUST** change only at the moments `cpt-frontx-telemetry-algo-identifier-storage-markers` lists, and the store **MUST NOT** read the consent source.

**Verification**: Unit tests against the storage stand-in store a valid pair with markers equal to the current ones and assert that pair is taken over at a grant, at start and on a record. The tests store the pair with a revocation marker that differs, then with a reset marker that differs, then with a markers value that cannot be parsed, then with a markers read that throws, and assert in each case that neither stored identifier is stamped, that records carry the held pair, that the pair is not adopted, and that the next write records the held pair with the current markers. A test asserts the markers key is written after the session key and the device key in every write. A two-client test denies in the first client and grants at once, holds back the first client's writes, and has the second client write its pair back under the earlier markers; then the test lets the writes finish. The test asserts the first client neither stamps that pair nor writes anything until the first client has settled, that the first client then writes its new pair under the stored markers, and that the second client takes over the first client's new pair only after the first has settled and the second has applied the new markers, and never the pair from before the denial.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-accept`
- `cpt-frontx-telemetry-algo-identifier-storage-markers`
- `cpt-frontx-telemetry-algo-identifier-storage-write`
- `cpt-frontx-telemetry-algo-identifier-storage-session-read`

**Touches**:
- Entities: `Session`, `TelemetryConsentState`

### The Unsettled Store

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-unsettled`

From any own change until no own change is outstanding or unsaved and the client has taken the markers of its last own stored write as applied, or the markers read when its last own changes were discarded for another tab's denial, the store **MUST** accept no stored pair and **MUST NOT** write anything to browser storage, while its removals **MUST** happen as they do while the store is not unsettled. When the store settles in browser-storage mode, outside a pause, the store **MUST** write its held pair and then the markers just taken, also over a stored pair with equal markers. So a grant set again in a tab idle past the inactivity window stores that tab's expired session, and the next record of another tab starts a new session: one visit is split into more sessions, and no identifier from before a denial or a reset returns. A settle during a pause **MUST** write at the end of the pause. A denial or a reset found from another tab **MUST NOT** make the store unsettled.

**Verification**: Two-client tests on one storage, with the first client's consent writes held back. Denial then grant: the first client denies and grants before the denial's write is stored, while the second, granted client writes the old pair back; the test asserts the first client never stamps that pair and the storage stand-in records no write of the first client until that client's own write is stored, and that afterwards both clients converge on the first client's new pair once the second has applied the denial. Reset before start: the first client calls `resetIdentity()` before start under a stored grant while the second writes the old pair back; the first stamps neither stored identifier and writes nothing until the reset's write is stored, then writes its new pair with the new reset marker. Denial before the store started: a client whose read at start fails calls `setConsent('denied')` and then `setConsent('granted')`, its source recovers, and the test asserts the client accepts no stored pair until the denial's write is stored. A test makes the writer keep failing after a denial and a grant and asserts the store stays unsettled and stores nothing for the page. A test applies a missed denial and a missed reset and asserts the store is not unsettled. A test settles during a pause and asserts the write happens at the end of the pause. Grant held back: the first client starts unknown and grants with its write held back while the second client, unknown, runs consent checks; the test asserts the first client stores no pair until its write is stored, that the second client's checks remove nothing of the first client's, and that the first client writes its pair once settled. Grant never stored: the first client's writer keeps failing after a grant, and the test asserts no key is ever written by the first client. Discarded denial: the first client denies and grants, its writes held back; the second client denies; the first client's grant write is refused; the test asserts the first client writes its own denial in place of the refused grant, which carried that denial's marker obligation, stays denied, settles by that write under the stored revocation marker, and then stores its new pair when granted again. An own denial discarded behind another tab's denial and regrant: the test asserts a revocation marker made for the own denial is stored and the other client's later records do not carry the pair its earlier record carried. Reset settles by its write: the first client resets twice with its writes held back, and the test asserts the first client settles at the second reset's write.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-settle`
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-state-identifier-storage-reset`

**Touches**:
- Entities: `Session`, `Record`, `TelemetryConsentState`

### Adoption Of A Pair From An Earlier Version

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-adoption`

The store **MUST** adopt a stored pair with no markers beside it only at its start, when the consent answer read at that start is granted, both current markers are empty and the store is not unsettled, and **MUST** then record the current markers beside the pair. When that write fails the store **MUST** keep the adopted pair, remove nothing because of the failure, and write the markers with its next write of the pair, adopting the unmarked pair again until then. In every other case such a pair **MUST** count as absent.

**Verification**: Unit tests store a device identifier and a valid session with no markers key. Adopting: the source returns granted with both markers empty; the test starts and asserts both identifiers are stamped, no session-start event is recorded, and the markers key then holds the two empty markers. Not adopting, one test each: the source returns granted with a non-empty revocation marker; granted with a non-empty reset marker; unknown with `unsetCountsAsGranted` on; unknown and denied, where the stored pair is removed unread; a client that starts unknown and is granted after start; and a reset called before start. In each, neither stored identifier is stamped. A test starts paused with such a pair and asserts adoption at the first successful read that gives granted with both markers empty. A test adopts with browser storage full and asserts the pair is kept in browser storage and stamped, and that the markers are written once storage has room.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-accept`
- `cpt-frontx-telemetry-flow-identifier-storage-returning-user`

**Touches**:
- Entities: `Session`, `TelemetryConsentState`

### A New Pair On Every Denial And Reset

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-new-pair`

The store **MUST** make a new pair on every denial, direct or missed, and on every identity reset, and only there: the consent gate tells the store whether a call is a denial, and a denied state read again **MUST** only remove the stored pair, and a denied state set again by this tab **MUST** change nothing stored. On a direct denial the store **MUST** remove the stored pair and its markers. On a missed denial the store **MUST NOT** remove anything stored, and the state applied next **MUST** set the mode. After a reset in browser-storage mode only the new pair, recorded with the reset's marker, **MUST** be stored.

**Verification**: Tests in `src/__tests__/denialIdentity.test.ts` deny and grant through the client, by its own call, through another tab and from a connector handler, and assert that no record after the grant shares an identifier with one from before the denial and that one session-start event is recorded. Unit tests grant, record, and then, one test each: deny directly, and assert the next record carries a session and a device identifier other than before and that none of the keys is stored; apply a missed denial with the state read granted and a stored pair with the earlier revocation marker, and assert a new pair on records, the earlier pair still stored until the store writes its new pair with the current markers, and never stamped; apply a missed denial with the state read unknown, and assert a new pair and none of the keys stored; reset, and assert a new pair on records and, once settled, in storage with the reset's marker. A test sets denied again while denied, and reads denied again, and asserts the pair on records does not change. A test applies a reset another tab made in two granted clients and asserts both record the same reset marker and end on one session.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`
- `cpt-frontx-telemetry-algo-identifier-storage-missed-denial`
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-state-identifier-storage-reset`

**Touches**:
- Entities: `Session`, `Record`, `TelemetryConsentState`

### The Identity Reset Of The Identifiers

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-identity-reset`

In a client with application connectors, `resetIdentity()` called after start, and a reset another tab made, **MUST** make a new session and a new device identifier and **MUST** record no session-start event. An own reset **MUST** remove the stored pair and its markers and write the new pair, with the reset's marker, when the store settles; a reset from another tab **MUST** write the new pair in browser-storage mode with the reset marker read, at the end of the check or the write that found the reset, once the state read of that check or write has been applied, and **MUST NOT** write the new pair when that state is not granted. From then on a stored pair recorded with an earlier reset marker **MUST** count as absent. When the write of a found reset's new pair fails, the store **MUST** remove the stored pair and its markers and write the device identifier again with the next session write. When a device or a markers write fails at the settle of an own reset, what was stored of the new pair can stay without the current markers; such a pair counts as absent, and the next session write **MUST** store the pair with the current markers. A reset called before start **MUST** be applied at start, before anything is read from browser storage. Such a reset makes a new device identifier and no session: the first refresh makes the session, and the session-start event **MUST** be recorded as on a first visit. A reset made after the store started and before the first refresh **MUST** make no session either, so that event is recorded. A start that stops before the first refresh, and a destroy of a client whose store never started, **MUST** leave no identifier from before a reset called before start in browser storage.

**Verification**: Unit tests reset under granted and assert records carry a new pair, browser storage holds none of the keys until the reset's write is stored and then the new pair with the reset's marker, and no session-start event follows. The tests reset under unknown and assert a new pair and none of the keys. The tests apply a reset from another tab under granted and assert the new pair is written by the end of that check with the reset marker read; a check that finds a reset and a state that is not granted writes nothing to browser storage, also when the removal throws; with writes throwing the tests assert the keys are gone, and after storage works again and a refresh, that the keys hold the new pair and the current markers. The tests write a pair recorded with the earlier reset marker from outside after the reset and assert that pair is never stamped. The tests call `resetIdentity()` before start with a stored pair and a grant, and assert, through a storage stand-in that records every call, that nothing was read before the reset was applied, and that neither stored identifier was taken over. The tests call `resetIdentity()` before start and assert one session-start event is recorded for the first session. The tests reset from a connector's consent handler during start and assert the same. The tests call `resetIdentity()` before a start that a plugin's set-up, a connector's consent handler or the consent source ends early, and assert that neither stored identifier is left and that the next client on the same storage takes up neither. The tests have the consent check find a reset in a client whose start stopped before the first refresh and assert that no session from before the reset stays stored.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-state-identifier-storage-reset`
- `cpt-frontx-telemetry-flow-identifier-storage-reset`

**Touches**:
- Entities: `Session`, `Record`

### The Pause

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-pause`

While the consent gate is paused, the store **MUST** keep its mode and its held values and **MUST NOT** read, write or remove anything stored because of the failure. A denial set and a reset made during the pause **MUST** remove the stored pair and its markers at once and make a new pair in memory; nothing **MUST** be written until the pause has ended and the store has settled. A grant or unknown **MUST** wait for the end of the pause. A store that never started **MUST** take its first mode at the end of the pause, with the answer and the markers read, and a started one the mode the effective state that will be in force gives; an own denial that is not stored yet **MUST** keep the store in memory mode over a granted answer read. A store of a client without application connectors and a closed store **MUST** ignore the pause and its end.

**Verification**: Unit tests on the store start the store granted on a stored pair, pause the store, refresh, read the session, and tell the store granted and unknown, and assert the storage stand-in saw no call and the mode stays browser storage. A test pauses a granted store, tells the store denied and asserts the mode is memory and the three keys are gone at once. A test resets during the pause in browser storage and asserts the three keys are gone at once, that the new pair is written neither during the pause nor at the end of the pause before the settle, and that the new pair is written at the settle after the pause. A test settles during a pause and asserts the write at the end of the pause. A test pauses a store that never started and ends the pause granted and unknown, with markers, and asserts the first mode in each and that acceptance used the markers given. A test ends a pause of a started store with unknown and then granted and asserts the mode after each. A test pauses and ends the pause in a store without application connectors and in a destroyed store and asserts nothing changes. A client test sets a denial during a pause, stores another tab's reset before the source recovers, and asserts that browser storage holds none of the three keys once the denial is stored.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-pause`
- `cpt-frontx-telemetry-algo-identifier-storage-end-pause`
- `cpt-frontx-telemetry-state-identifier-storage-pause`

**Touches**:
- Entities: `Identifier storage mode`

### Tabs Under Different Effective States

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-tabs-disagree`

Clients on one storage scope with different `unsetCountsAsGranted` settings break the configuration requirement of section 1.1; this DoD pins what happens then. A store in memory **MUST NOT** write anything to browser storage. The removals of a store in memory **MUST** happen only at the points `cpt-frontx-telemetry-algo-identifier-storage-consent-state`, `cpt-frontx-telemetry-algo-identifier-storage-start` and `cpt-frontx-telemetry-algo-identifier-storage-identity-reset` name, and never for a missed denial, for an own change that is neither a denial nor a reset, or during a pause because of the failure. A granted tab whose stored pair another tab removed **MUST** keep stamping its device identifier and its identity, and **MUST** write a session with the current markers on its next record. A forged tab message **MUST** have no other effect on either tab's identifiers than the next backup check of the tab that reads it.

**Verification**: Two-client tests on one storage stand-in and one stored snapshot that holds unknown. The first client has `unsetCountsAsGranted` on, so the first client is granted; the second client has the setting off, so the second client is unknown; both are identified and have recorded. The second client's consent check reads unknown again. The test asserts the second client wrote nothing, that the first client's next record carries the device identifier and the identity it stamped before and a session with no session-start event, and that the stored session and the markers key then hold the first client's session and current markers while the device key stays empty. The same test with the second client denied. A forged consent message and a forged reset message posted from the test's own instance give each client's records the same identifiers as a backup check tick in its place.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`
- `cpt-frontx-telemetry-algo-identifier-storage-start`
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`
- `cpt-frontx-telemetry-algo-identifier-storage-missed-denial`

**Touches**:
- Entities: `Session`, `Record`, `Tab message`

### Storage Failures Keep Records Whole

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-storage-failure`

When a browser-storage read, write or removal throws, the markers key included, the store **MUST** keep working from its held values. A record **MUST** still carry a session and a device identifier, and no throw **MUST** reach the application. Every failed write, every failed removal and a failed read during a switch to browser storage **MUST** go to the shipped logger. A failed session read on a record or a refresh **MUST** stay silent, as shipped. A failure of the pair write or of the markers write **MUST** count as a failed write for every caller. When a write over a stale stored session fails, the store **MUST** remove the three keys and keep its pair in memory, and when that removal fails too the store **MUST** log the failed removal once and stay in memory for the page.

**Verification**: Unit tests make reads, writes and removals of each key throw in turn, in each mode and around a grant, a denial, a reset and a settle. The tests assert every record carries a session and a device identifier, and every public call returns normally. The tests assert the logger received each failed write, each failed removal and each failed read during a switch, and nothing for a failed session read on a record or a refresh. A test makes writes throw, goes on with activity and records past the inactivity window of the last stored copy, and asserts the session identifier does not change. A test resets, writes the pair from before the reset back with the earlier reset marker, makes the session read throw on one refresh, and asserts that browser storage holds the store's own session and device identifier beside the current markers. Over a stale stored session, one test for each order: the session write throws; the stale-session removal throws; the device write throws; the markers write throws; and the removal of the three keys after a failed session write throws too. Each asserts that no stale session is left beside the current markers, that the markers are not written after a failed pair write, and in the last case one log entry and memory mode for the rest of the page, also after a later grant.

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

Only the identifier store **MUST** read, write or remove the keys. The session manager and the device plugin **MUST** go through the store, in both kinds of client.

**Verification**: A source check in the package's tests asserts that no module other than the store references browser storage.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-device-identifier`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`

**Touches**:
- Entities: `Session`

### The Gate Tells The Store First

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-gate-tells-store`

In a client with application connectors, the consent gate **MUST** tell the store the effective state at start, for every own `setConsent` call and for every state read the gate applies that changes the effective state or is not granted, with whether the call is a denial and whether the call is an own change or a read, before the gate passes a change to connectors. The gate **MUST** tell the store of a denial the consent check found this tab missed through the store's missed-denial entry. The gate **MUST** have the store replace the identifiers on every `resetIdentity()` and every reset another tab made, and close the store at the destroy drop.

**Verification**: Unit tests supply a connector whose `onConsentChange` reads browser storage. At start under unknown, and on a change to denied, the tests assert the connector sees neither key; on a grant the consent check reads from the source the tests assert the connector sees both. On an own grant the store is unsettled, so the keys appear once the grant is stored. A test calls `setConsent('denied')`, writes both keys from outside, runs a consent check that reads denied again, and asserts both keys are removed while the connector receives one change; a test grants, calls `setConsent('denied')` and asserts the keys are gone, writes the keys again from outside, calls `setConsent('denied')` again and asserts the second call removes nothing. A test has the gate apply a missed denial and a plain denial to a store stand-in and asserts the missed-denial entry for the first and the effective state for the second. A test resets and asserts the next record carries a new pair, then destroys and asserts the storage stand-in sees no further call.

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

The store **MUST** keep three promises for two live clients on the same browser storage and a fresh client after either is destroyed, in every ordering of their events:
- While a started client that is not destroyed and not paused has an effective state that is not granted, and so does every other live client on the storage, browser storage holds none of the keys, once no own change of either client is outstanding or unsaved and each live client has run a consent check since. A removal that throws is logged, and this promise is checked without that failure. Both clients use the same `unsetCountsAsGranted` setting, as section 1.1 requires.
- After a reset or a denial, no record the client makes carries a session or a device identifier that a record a connector received before that reset or denial carried. A tab that was already denied when it learned another tab's denial has sent nothing under its pair, so that tab keeps its pair.
- A client that starts granted with a stored pair the marker rule accepts or adopts, and with no reset called before start, keeps its device identifier, in memory and in browser storage.

**Verification**: One test runs every sequence of up to 3 events drawn from the events below, and a seeded random walk of 200 sequences of up to 24 events; with two live clients there are about 22 events at each place, so every sequence of 5 would be millions of runs per scenario. The test runs the sequences on two real clients with a storage stand-in, a shared stored snapshot, a consent writer whose writes can be held back and fake timers: for either client start, consent granted, consent denied, consent unknown, reset, record, write released, write failing on and off, backup check tick, and destroy; storage full on and off; another tab writing a pair back under the earlier markers; and a new client on the same storage after a client is destroyed, which the later events then act on. Consent and reset can come before start. An event that cannot apply at its place, such as a start of a started client or a record with no started client, is left out of a sequence, since that sequence does what the shorter one does. The test checks the first promise after every event, the second on every record, and the third at every start. The test runs with empty storage, with a stored pair recorded with the current markers, with one recorded with differing markers, with one whose markers value cannot be parsed, and with one with no markers, each with `unsetCountsAsGranted` off and on. A broken promise fails the test and prints the ordering.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-start`
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-storage`
- `cpt-frontx-telemetry-algo-identifier-storage-switch-to-memory`
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-algo-identifier-storage-session-refresh`
- `cpt-frontx-telemetry-algo-identifier-storage-settle`

**Touches**:
- Entities: `Session`, `Record`, `Identifier storage mode`

### The Random Walk Checks The Identifiers

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-identifier-oracle`

The seeded random-walk test in `src/__tests__/consentFuzz.test.ts` **MUST** check the identifiers on every record a connector receives: no record carries a session identifier or a device identifier that a record of an earlier user carried, once that user was reset; and no record made after a denial, followed by a grant, carries a session identifier or a device identifier that a record a connector received before that denial carried. The walk **MUST** have a second live tab on the same storage that writes pairs back. The oracle **MUST** have its own test that feeds it a trace that breaks each rule.

**Verification**: The walk adds a second live tab, a client on the same storage and stored snapshot, whose records and pair writes interleave with the first client's steps. The walk keeps, for each reset and each denial the walk notes by the rules its generation oracle uses, the session and device identifiers records carried before that reset or denial. On each record a connector receives, the walk asserts that neither identifier is one of those kept for a reset or a denial the client applied before the record was made. A test of the oracle feeds it a trace with a record after a reset that carries the earlier session identifier, one that carries the earlier device identifier, and one after a denial and a grant that carries the pair from before the denial, and asserts the oracle reports each; a trace with the new pair after each reports nothing.

**Implements**:
- `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`
- `cpt-frontx-telemetry-algo-identifier-storage-consent-state`
- `cpt-frontx-telemetry-algo-identifier-storage-missed-denial`
- `cpt-frontx-telemetry-algo-identifier-storage-settle`

**Touches**:
- Entities: `Record`, `Session`

### Existing Tests And Artifact Checks Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-identifier-storage-checks-pass`

The package's existing tests **MUST** keep passing, and `cfs validate` **MUST** report no error.

**Verification**: The package's test run passes in full, and `cfs validate` reports 0 errors.

**Implements**:
- `cpt-frontx-telemetry-flow-identifier-storage-follow-consent`
- `cpt-frontx-telemetry-flow-identifier-storage-returning-user`
- `cpt-frontx-telemetry-flow-identifier-storage-reset`

**Touches**:
- Entities: `Record`

## 6. Acceptance Criteria

- [x] A client without application connectors that collects keeps both identifiers in browser storage and behaves as shipped; a production build in the state without a connector stores nothing, as the connector-delivery feature says.
- [x] In a client with application connectors, browser storage holds none of the keys while the stored answer is unknown or denied and the client's effective state follows it, and the store removes the keys again each time the consent source is read with such a state; an own change from granted to unknown or denied removes the keys at once, and an own change that leaves the effective state as it is removes nothing.
- [x] A client with application connectors reads and writes nothing before start, and takes its first mode from the state the gate has at start, or at the first successful read when it starts paused.
- [x] A client that starts in memory records the session-start event and stamps an in-memory pair that the inactivity rule governs.
- [x] A stored pair is written with the current markers and taken up only when its recorded markers equal the current ones; a pair whose markers differ or cannot be read counts as absent and is never stamped.
- [x] A pair an earlier version stored is adopted only at a start under a stored grant whose two markers are both empty, in a store that is not unsettled, and counts as absent otherwise.
- [x] Every denial, direct or missed, and every reset gives a new pair; a missed denial removes nothing stored; after a reset only the new pair is stored.
- [x] From any own change until no own change is outstanding or unsaved, the store takes up no stored pair and writes nothing; a grant is recorded only once it is stored.
- [x] The device identifier is read from browser storage only at start and on a switch to browser storage.
- [x] After a reset, records carry a new session and a new device identifier, and no session from before the reset is stamped. A reset applied after start records no session-start event; a reset called before start records that event as on a first visit.
- [x] A reset called before start is applied at start, before anything is read.
- [x] A reset called before a start that stops early leaves no identifier from before the reset in browser storage.
- [x] During a pause the store reads, writes and removes nothing stored because of the failure; a denial and a reset remove the stored pair at once, and nothing is written until the pause has ended and the store has settled.
- [x] A tab in memory writes nothing to browser storage; with clients that break the configuration requirement, a granted tab whose stored pair another tab removed keeps stamping its device identifier and writes a session again with the current markers.
- [x] A storage read, write or removal that throws leaves every record with a session and a device identifier; a failed write, a failed removal and a failed read during a switch are logged, and no stale stored session is left beside the current markers.
- [x] Only the store reads or writes the keys.
- [x] The consent gate tells the store the effective state before it passes a change to connectors.
- [x] After destroy the store does nothing.
- [x] The ordering test finds no ordering that breaks the three promises, and the random walk's identifier oracle reports nothing.
- [x] The package's existing tests pass and `cfs validate` reports no error.
