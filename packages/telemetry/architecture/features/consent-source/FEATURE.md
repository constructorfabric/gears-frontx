---
description: Feature specification of the telemetry consent answer: the consent source and consent writer the application supplies, the two markers the client makes, the consent write under a Web Lock, the read at start that sets the baseline, the consent check on a tab message, on a backup check every second and before a release, the `onIdentityCleared` callback after a denial or a reset found from another tab, and the locked gate.
---

# Feature: Consent Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-consent-source`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Application Starts A Client With A Consent Source](#application-starts-a-client-with-a-consent-source)
  - [Consent Changes In Another Tab](#consent-changes-in-another-tab)
  - [Application Supplies Connectors Without A Consent Source](#application-supplies-connectors-without-a-consent-source)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Reading The Source](#reading-the-source)
  - [The Read At Start](#the-read-at-start)
  - [The Read On A Tab Message](#the-read-on-a-tab-message)
  - [The Consent Check](#the-consent-check)
  - [The Consent Write](#the-consent-write)
  - [The Store At The Call](#the-store-at-the-call)
  - [The Backup Check](#the-backup-check)
  - [The Locked Gate](#the-locked-gate)
  - [The Identity Cleared Callback](#the-identity-cleared-callback)
- [4. States (CDSL)](#4-states-cdsl)
  - [Consent Source Use State Machine](#consent-source-use-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [The Consent Options](#the-consent-options)
  - [The Read At Start](#the-read-at-start-1)
  - [A Source That Cannot Be Read Pauses](#a-source-that-cannot-be-read-pauses)
  - [Calls The Source Makes While It Runs](#calls-the-source-makes-while-it-runs)
  - [A Locked Gate](#a-locked-gate)
  - [A Change In One Tab Takes Effect In The Others](#a-change-in-one-tab-takes-effect-in-the-others)
  - [Markers Find A Missed Denial Or Reset](#markers-find-a-missed-denial-or-reset)
  - [The Consent Write Runs Under A Web Lock](#the-consent-write-runs-under-a-web-lock)
  - [A Denial Or A Reset Is Stored At The Call](#a-denial-or-a-reset-is-stored-at-the-call)
  - [The Backup Check](#the-backup-check-1)
  - [A Denial Reaches Another Tab Within One Second](#a-denial-reaches-another-tab-within-one-second)
  - [The Ordering Test Covers The Source](#the-ordering-test-covers-the-source)
  - [Test Helpers Supply A Source And A Writer](#test-helpers-supply-a-source-and-a-writer)
  - [The Package's Tests And Artifact Checks Pass](#the-packages-tests-and-artifact-checks-pass)
  - [The Application Is Told Its User Was Cleared](#the-application-is-told-its-user-was-cleared)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-consent-source` above carries this feature's identity instead.

### 1.1 Overview

Covers how a client with application connectors reads and stores the consent answer, and how every open tab learns of a change made in another one. The application supplies two synchronous functions: a consent source that returns the stored answer with its two markers, and a consent writer that stores them. The package keeps no consent store of its own. The client makes the markers, stores every change made through it with the writer under a Web Lock, a denial or a reset of this tab first at the call that makes the change, and compares the markers it reads with the ones it last applied. The client reads at start, which sets the baseline, and then runs a consent check on every tab message, on a backup check every second while the page runs, when a suspended page runs again, before each release portion, before the page-hide pass, and before a record on the immediate path when the last check is more than one second old. A changed revocation marker makes the tab apply a denial it missed. A changed reset marker makes the tab apply a reset it missed. Tab messages make a change arrive sooner and are not relied on. A read that fails pauses the consent gate and never counts as a grant or a denial. A client with application connectors has a locked gate when the client lacks the source, the writer or the browser's Web Locks API, or when the read at start returns an incomplete snapshot.

A few terms used throughout:
- A consent snapshot is an object whose `state` is exactly `'unknown'`, `'granted'` or `'denied'` and whose `revocation` and `reset`, the two markers, are strings. Other fields are ignored. Before anything is stored, the source returns state unknown and an empty string for each marker.
- An incomplete snapshot is an object whose `state` is one of the three values and whose `revocation` or `reset` is not a string. At the read at start an incomplete snapshot locks the gate; after start an incomplete snapshot counts as a failed read.
- The consent source is `consentSource`, the synchronous function in the consent options that takes no argument and returns the snapshot as it stood at one moment.
- The consent writer is `consentWriter`, the synchronous function in the consent options that takes one snapshot and stores its three values together, so that the source returns it in every tab from then on. The consent writer makes no network call.
- The revocation marker changes on every change into denied, is never reused, and is not changed by a grant. The reset marker changes on every identity reset and survives the closing of every tab. Both are opaque strings, compared for equality only. The client makes each marker it changes with `crypto.randomUUID()` where the browser has it, and otherwise as a version 4 UUID from `crypto.getRandomValues`. A marker identifies no user, is never part of a record and never reaches a connector.
- A read is one call of the source by the client, with its result checked, using `cpt-frontx-telemetry-algo-consent-source-read`. A read gives a snapshot, an incomplete snapshot, a failed read, or no result when the client was destroyed while the source ran.
- A failed read is a read where the source throws or returns something that is neither a snapshot nor an incomplete snapshot. That includes `undefined`, a bare state string, an object without a valid `state`, and a promise, so an asynchronous function fails on every read.
- The applied markers are the two markers the client last took as applied. The first successful read sets them, the baseline, and replays nothing.
- The monotonic clock is the page's clock as milliseconds since the epoch, `performance.timeOrigin + performance.now()`. A change of the system clock does not move the monotonic clock.
- The time of the last check is the time on the monotonic clock of the last consent check, failed reads included. The read at start sets the time of the last check.
- The consent write is the client's internal function that stores one change made in this tab, `cpt-frontx-telemetry-algo-consent-source-write`. The consent write runs under the exclusive Web Lock whose name the shipped key builder, `getLocalStorageKey`, makes from the scope `consent` and the configured storage prefix: `telemetry_shop_consent` with the prefix `shop`, and `telemetry_consent` with no prefix. Every tab of one application computes the same name. The package offers this locked update, so the application never takes the lock itself. A write is outstanding from the call that asks for it until it has finished, whether it stored the change or failed.
- The store at the call is the step that stores an own denial or an own reset made after start once already at the call, synchronously, before the change's consent write asks for the lock, `cpt-frontx-telemetry-algo-consent-source-store-at-call`. The store at the call reads the snapshot through the source, builds the next snapshot by the same rules as the write under the lock, and stores the next snapshot through the writer. The stored change stands while the stored marker of the change's field is not the marker the store at the call replaced: the stored answer holds this change's marker, or the marker of a later change another tab built over this change. Until a write under the lock takes the stored markers as applied, a read that returns the marker the store at the call stored counts as returning the marker the store at the call replaced, so neither the consent check nor the page-hide pass applies this tab's own change as a change from another tab, and the state read beside an own denial stored at the call counts as the state of this tab's latest own consent change that is not stored yet, unless that change is a grant or unknown that another tab's denial found by the same read discards.
- The write line is the first-in, first-out queue of this tab's consent writes. Writes run one after the other, in call order.
- An unsaved change is a change of this tab whose write has not succeeded. A failed write leaves the unsaved change in this tab, and a later successful consent check writes that change again, ahead of any write asked for later. A later own change of the same kind supersedes the unsaved change: a consent change every earlier consent change, a reset every earlier reset, that is unsaved or waits on the write line and has not started, so no superseded change is written after the later one; a consent change that supersedes an unwritten denial carries that denial's marker obligation: the superseding change stores the denial's revocation marker only while none was stored for that denial, by the denial's store at the call, by a write under the lock that carried the obligation, or because the denial's read at the call found a denied state, which meets the obligation while the stored revocation marker is not the marker this tab applied before the denial; and the superseding change stores the denial's revocation marker again, the same marker, when the stored marker is back to the marker the store at the call replaced. A change that supersedes several such changes at once, with no own grant or unknown stored between them, carries the superseded changes' obligations as one obligation. So one own denial gets one revocation marker, and another tab applies that marker once. When the failed write has the consent gate schedule a release, the first consent check after that, normally the check that release runs, does not put the unsaved change back on the write line; the next successful check after that first one does, so a writer that keeps failing does not loop through releases, checks and writes.
- The tab-set state is the last state the application set in this tab through `setConsent` after start. The tab-set state equals the set state, except during a pause, where a grant or unknown is kept only as the tab-set state until the pause ends. The tab-set state stays recorded until its write succeeds, so the consent check can keep it against a read with unchanged markers. The effective-state algorithm of the consent gate reads the set state, never the tab-set state.
- The consent check is `cpt-frontx-telemetry-algo-consent-source-check`: one read and the comparison of its markers with the applied markers.
- The backup check is a `setInterval` of 1000 ms that runs the consent check while the page runs, together with a consent check on `visibilitychange` to visible and on `pageshow`, `cpt-frontx-telemetry-algo-consent-source-backup-check`.
- The pause is the consent gate's state after a failed read, as `cpt-frontx-telemetry-algo-consent-gate-pause` defines.
- A client with application connectors is a client created with at least one connector the application supplies. The shipped collector is not an application connector.
- A locked gate is the consent gate of a client with application connectors that has no consent source, no consent writer or no Web Locks API in its browser, decided when the client is created, or whose read at start returns an incomplete snapshot, decided at that read. Its effective state is denied whatever state the application sets and whatever `unsetCountsAsGranted` says. Its connectors receive the denied state once from the start pass, and after that no record, no identity change and no consent change. The client reads, writes and announces nothing more and runs no backup check. `cpt-frontx-telemetry-algo-consent-source-lock` defines it. This feature says locked so that a locked gate is not confused with the closed gate after the consent gate's destroy drop. A locked client is a client whose gate is locked.
- The lock notice is the development notice a locked client shows once at start. The notice names the cause: no consent source, no consent writer, no Web Locks API, or an incomplete snapshot at start. The notice says that the effective consent state is therefore denied: connectors receive the denied state once at start, and after that no record, no identity change and no consent change.
- The effective state is the consent gate's effective consent state, as the consent-gate feature defines it.
- A tab message is a message of the kind `'consent'` or `'reset'`, as the tab-sync feature defines it. A tab message carries only its kind.
- A development notice is a console message that only the development build shows, through the dev inspector.
- The identity-cleared callback is `onIdentityCleared`, an optional function in the client's configuration, beside the consent options and not inside them. The client calls the callback with one argument, `{ reason }`, after the client has applied a denial or a reset that did not come from a call in this tab: `reason` is `'consent-revoked'` for a missed denial and `'remote-reset'` for a missed reset. The argument carries no user identifier, no marker and no consent state. `cpt-frontx-telemetry-algo-consent-source-identity-cleared` defines when the callback is called.
- A call in this tab is a `setConsent`, `resetIdentity` or `identify` call made in this tab, by the application or by a connector handler. A denial or a reset that such a call makes is an own change, and the callback is never called for an own change.

How the parts connect:
- The consent options carry `consentSource` and `consentWriter` beside `unsetCountsAsGranted` and `holdWhileUnknown`. The configuration type requires both when application connectors are supplied. A client without application connectors needs neither, and never reads or writes one it is given; nothing in this feature applies to such a client.
- The client decides when it is created whether its gate is locked for a missing source, a missing writer or a missing Web Locks API, and at the read at start whether the gate is locked for an incomplete snapshot, using `cpt-frontx-telemetry-algo-consent-source-lock`. The gate reads the lock before every read of the effective state.
- In a client that is not locked, start runs the tab-sync lifecycle's channel open, `inst-lc-open` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle`, then the read at start, `cpt-frontx-telemetry-algo-consent-source-start-read`, before `cpt-frontx-telemetry-algo-consent-gate-start-pass`. The read gives its state to the gate as its set state, replacing any state set before start, and sets the baseline. The start pass then gives the identifier store its first mode and every connector the effective state once. A reset called before start is written after the start pass. The client starts its backup check right after the consent gate's start pass and the check that the client was not destroyed in that start pass, before the page-lifecycle listeners and the remaining start steps, so a start step that throws cannot leave a client that delivers records without the backup check.
- `setConsent` and `resetIdentity` take effect in this tab at once, through the consent gate. The client then stores the change through the consent write: a denial or a reset first at the call, through the store at the call, and then under the lock, a grant and unknown under the lock only. After the write under the lock has finished, the client has tab sync announce the change, unless a connector handler asked for the change. A call a connector handler makes takes effect, and a denial or a reset made by such a call is stored at the call, right after the gate operation that runs the handler.
- Tab sync hands the client every message from another tab, of either kind, at `inst-ap-consent` of `cpt-frontx-telemetry-algo-tab-sync-apply`. The client's entry for such a message, `cpt-frontx-telemetry-algo-consent-source-message-read`, runs the consent check. A message never sets the state or resets the identity by itself.
- The consent gate has the client run the consent check before each release portion, before the page-hide pass, and before a record on the immediate path when the time of the last check is more than one second ago on the monotonic clock, as the consent-gate feature defines.
- When a consent check or a consent write has applied a missed denial or a missed reset, the client calls the identity-cleared callback once, after the check or the write has finished its own steps and outside every gate operation. The application decides whether to identify the user again; the client never identifies the earlier user by itself. Only a client with application connectors whose gate is not locked runs checks and writes, so only such a client calls the callback.

Why the read at start comes after the channel opens. A change another tab stores before the channel opens is visible in what the read returns, and a change stored after the channel opens arrives as a message once start has returned, or on the backup check.

Why a message is not enough on its own. `localStorage` shows a write to another browser process a moment after the write is made, and a broadcast message does not wait for that moment. The check a message runs can therefore read the earlier snapshot, most often when the writing tab made a large write just before. The same can happen to the read at start. The backup check reads again within one second and finds the changed state and markers, so the change is applied then.

Why a state set before start is not written. A state set before start can be stale: another tab can store a different answer before this tab starts. The state the read at start gives replaces the state set before start, and the call is neither written nor announced. The consent gate still handles the call when the call is made: the gate keeps or drops an identity given before start.

Why markers, and why a failed read pauses: [ADR/0003](../../ADR/0003-cross-tab-consent-markers.md) and [ADR/0005](../../ADR/0005-unreadable-consent-answer-pauses.md).

Why the gate is locked without a source, a writer or Web Locks, or with an incomplete snapshot at start. Such a client could only run on the state set in its own tab, which another tab could not read or check. The lock keeps every such tab denied, so no tab passes records under an answer the other tabs cannot read.

What can throw. A read never throws into its caller: a throw from the source is caught and gives a failed read. A failed write is logged through the shipped logger and raises a development notice; the failure never reaches the application. A throw from the consent gate while it takes the result at start is not caught by this feature. Such a throw reaches the caller of `start()` as a throw from the start pass does. A throw from the gate while the consent check applies what the check read on a tab message reaches tab sync, which logs the throw, as `inst-ap-failed` of `cpt-frontx-telemetry-algo-tab-sync-apply` defines.

What the source does while it runs. The client calls the source synchronously, so the source can call the client:
- A consent call the source makes while it runs is applied when it is made, as any `setConsent` call is. The result of the read is applied after that call.
- At start the source runs after dispatch opens and before the consent start pass, when no connector has been told a state. A `setConsent`, `identify` or `resetIdentity` call the source makes then is handled as a call made before start, as the consent-gate feature defines for such a call: nothing reaches a connector at the call, and the start pass tells every connector the state once and handles the identity kept.
- A destroy the source makes while it runs ends the read without effect: its result is not applied.
- A record the source makes while it runs at start is kept from connectors and is not held, as a record made before start is, whatever state was set before start. A record the source makes while it runs on a later check follows the consent gate's rules under the state before the read; when the last check is more than one second old the record starts no further check and joins the pending list, which is released after the check.

Limits, each with its consequence. The limits are stated here and not removed by this feature:
- A tab whose page runs applies a change within one second of the moment the consent write stored it. A browser can throttle the timers of a hidden page; nothing reaches a connector there on a check older than one second, whether or not the message arrives. A page the browser has suspended checks when it runs again, before it releases anything. What a tab passes to connectors before then is outside the requirement.
- The design assumes that a write the writer makes is shown to every tab's next read of the source, as `localStorage` is within one browser process. Across browser processes a browser may show the write a moment later; a tab that reads no change on a message reads again on its next check.
- A change of the stored answer made around the client, other than through `setConsent`, a reset or `identify`, is outside these rules.
- No `BroadcastChannel`. A change reaches the other tabs through their backup check only.
- The source returns whatever the application stored. The client trusts what the source returns. A script that can write the application's stored answer can change the markers in the same way.
- Every tab reads the source once a second while its page runs.
- The two markers carry no order. A reset of this tab whose write stays unsaved, because the writer keeps failing, is stored when the writer works again. The other tabs then apply the reset and clear a user they identified in the meantime, also when that user was identified after this tab's reset call. No record carries a wrong user; the application identifies the user again.
- The write under the lock runs in a later task, since the browser grants a Web Lock in a later task, so a page that unloads right after a call can end before the write. A denial or a reset is stored at the call, so the denial or the reset survives a reload, a redirect or a closing tab right after the call. A grant or a change to unknown made right before the page unloads can stay unstored. Tab sync announces a change after the write under the lock, so when the page unloads before then, the other tabs find the change on their own checks.
- The store at the call runs outside the lock, so that store can displace a change another tab is storing at that same moment; this tab's denial or reset is not the change lost, as the write under the lock reads again and stores the denial or reset again when the stored marker of the change's field is back to the marker the store at the call replaced; when the page unloads before that write, the displaced denial or reset is not stored again. When another tab's write that read the answer before the store at the call lands right after the store at the call, and the page unloads before this tab's write under the lock reads, that denial or reset is lost.
- An own denial whose marker stood when the change that superseded the denial was dropped for another tab's denial is not written again. When another tab's write that read the answer before that marker was stored lands after the drop and puts the earlier marker back, that denial leaves no marker.
- A denial or a reset whose store at the call failed, because the read or the writer failed at the call, and that is still unsaved when the client is destroyed, is not written, so the other tabs do not learn of that denial or reset. This case needs a source or a writer that fails at the call and keeps failing. The stored answer then stays as it was, and the other tabs keep their consent state and their identifier pair. A reset whose write is already on the write line is still stored.
- A call the consent source or the consent writer makes into the client while either runs is stored under the lock only, so a source that calls `setConsent` on every read cannot loop through stores at the call.

Out of scope, each owned by the feature or decision named:
- The consent gate's rules: the pending list, the release, the pause, the start pass and the consent change. The consent-gate feature defines those rules; this feature gives the gate a state, the lock and the result of each check.
- Identifier storage modes, the identifier pair stored with its markers, and the new pair the store makes on every denial, which the identifier-storage feature owns.
- Record generations. A missed denial and a missed reset the check or the consent write applies each start a new generation in the consent gate, which empties the pending list and drops every record made before the denial or the reset, as [ADR/0004](../../ADR/0004-record-generations.md) decides. The generation is owned by `cpt-frontx-telemetry-featstatus-consent-gate`, and what a new generation does to a flow attempt by `cpt-frontx-telemetry-featstatus-flow-events`.
- An `identify` with a user other than the user the client knows. Such a call counts as the application's own reset followed by the identify, as `cpt-frontx-telemetry-featstatus-consent-gate` defines, and the consent write stores that reset like the reset of a `resetIdentity()` call.
- The tab channel itself: its name, opening, announcing, message check, receipt and close. The tab-sync feature defines them.
- The catalog version and the event naming convention, which the declared-events feature owns, the flow sequence number, which the flow-events feature owns, and error kinds, which the interaction-error-events feature owns. None of them depends on the consent answer.

Not applicable to this feature:
- Authentication, authorization and audit: the source and the writer carry a consent state and two opaque markers and nothing else. No credential passes through them, and nothing is audited.
- User interface and accessibility: the feature has no user interface. Asking the end user is the application's.
- Rollout and rollback: the configuration type requires the source and the writer with application connectors, and a client without them uses neither, so there is nothing to switch on in stages.
- Sending: nothing leaves the browser because of a read or a write. The writer makes no network call.
- Persistence: the client keeps no store of its own. The client stores the answer and the markers only through the application's writer, which keeps them where the application chooses.
- Performance: a read is one synchronous call and one value check. A read runs at start, on every tab message, once a second while the page runs, when a suspended page runs again, before each release portion and the page-hide pass, and before a record on the immediate path at most once a second. A write takes one Web Lock and one read and one write inside the lock, and a denial or a reset adds one read and one write at the call; the write under the lock stores nothing more while the change stored at the call stands.
- Compliance: a marker identifies no user and never reaches a connector or a record. A failed read never ends in a grant.

### 1.2 Purpose

Realizes the part of the consent requirement that keeps one answer across page loads and tabs, and the part of the identity requirement that carries a reset to every open tab. The client starts under the answer the application stored. A denial or a reset made in one tab takes effect in the others through the stored markers, also when a message is lost. A failed read never ends in a grant. A client that cannot read or store the answer, or cannot lock it, passes its connectors the denied state once at start, and after that no record, no identity change and no consent change.

The read at start sits in the client's start after `inst-lc-open` and before `cpt-frontx-telemetry-algo-consent-gate-start-pass`, at the place `inst-lc-start-pass` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle` names for that read. The message entry is the client's entry that `inst-ap-consent` of `cpt-frontx-telemetry-algo-tab-sync-apply` calls.

**Requirements**: `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-fr-identity-consent`

**Principles**: `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-recording-never-fails-caller`

**Components**: `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-tab-sync`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-application-developer` | Supplies the consent source and the consent writer with the connectors, over the place where the application keeps its answer and the two markers |
| `cpt-frontx-telemetry-actor-end-user` | Answers consent or signs out in one tab and expects the answer in every open tab and on the next page load |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client of each tab, so the only reads and writes of the answer in each tab |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives records only under the state the stored answer gives, and none from a locked client |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md), the client component's start, consent check, consent write and identity reset, the consent gate's pause, the tab sync component, the consent options and the consent state in the domain model, and the sequence `cpt-frontx-telemetry-seq-cross-tab-consent`
- **ADR**: [ADR/0003-cross-tab-consent-markers.md](../../ADR/0003-cross-tab-consent-markers.md), [ADR/0004-record-generations.md](../../ADR/0004-record-generations.md), [ADR/0005-unreadable-consent-answer-pauses.md](../../ADR/0005-unreadable-consent-answer-pauses.md)
- **Dependencies**: The consent-gate feature: its consent change applies a state the consent check reads, its pause takes every failed read, its start pass passes the state read at start, and the consent gate has the client run the consent check before each release portion, before the page-hide pass and before a record on the immediate path. This feature adds the lock, which its effective-state read and its start-pass hint follow. The tab-sync feature: its channel opens before the read at start, and tab sync hands every message to the client and announces a change after the consent write. The identifier-storage feature: its store follows the effective state the check sets. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

### Application Starts A Client With A Consent Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-source-start`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- A returning user granted on an earlier visit. The application creates the client with connectors, a source and a writer, and starts the client. The source returns a snapshot with granted and two markers. The client reads the snapshot after the channel opens, takes the markers as the baseline, and the start pass starts the gate granted. Connectors learn granted once, and the stored identifiers stay.
- A first visit. The source returns state unknown with two empty markers. The client starts unknown, records wait in the pending list, and the stored keys are removed.
- The source returns unknown and `unsetCountsAsGranted` is on. The effective state is granted, and connectors learn granted once.
- The application calls `setConsent('granted')` before start, and the source returns denied, because another tab stored a denial. The client starts denied: the read replaces the state set before start, connectors learn denied once, and the call is neither written nor announced.
- The application calls `resetIdentity()` before start. The client reads at start, takes the reset marker it reads as the baseline, and after the start pass stores the reset marker the call made through the consent write, which then announces the reset.
- The environment has no `BroadcastChannel`. Tab sync cannot open its channel, and the client still reads the source at start and starts its backup check.

**Error Scenarios**:
- The source throws, or returns something that is neither a snapshot nor an incomplete snapshot: the client starts paused. Connectors receive unknown once, nothing is held and nothing is passed, the development build shows one notice, and `start()` returns normally. The identifier store gets its first mode, and the start hint shows, only at the first successful read, which also sets the baseline. This holds also with `unsetCountsAsGranted` on.
- The source returns a promise: the read fails, and a later rejection of that promise is handled, so the rejection is not an unhandled one.
- The source returns an incomplete snapshot: the gate is locked, as `cpt-frontx-telemetry-flow-consent-source-missing` describes.
- The source calls `setConsent` while it runs: that call is applied when made, and the state read is applied after it. No connector is told the state that call set.
- The source calls `identify` or `resetIdentity` while it runs: the gate keeps or clears the identity as for a call before start, and the start pass handles the identity under the state read.
- The source destroys the client while it runs: the source's result is not applied, and start returns.
- The source records an event while it runs: the record reaches no connector and is not held, also when the application called `setConsent('granted')` before start.
- The consent gate throws while it takes the result: the throw reaches the caller of `start()` as a throw from the start pass does.
- The start guards return early, for a missing `window`, a second start or a start after destroy: the source is not read.

**Steps**:
1. [x] - `p1` - Developer creates the client with at least one application connector and supplies `consentSource` and `consentWriter` in the consent options - `inst-st-create`
2. [x] - `p1` - Developer may call `setConsent` before start; the gate handles the call as the consent-gate feature defines, the read at start replaces the state the call set, and the call is neither written nor announced - `inst-st-before-start`
3. [x] - `p1` - Developer starts the client; after dispatch opens, the tab-sync lifecycle opens the channel at `inst-lc-open` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle` - `inst-st-open`
4. [x] - `p1` - The client reads the source, gives the state read to the gate, replacing any state set before start, and takes the markers read as the baseline, using `cpt-frontx-telemetry-algo-consent-source-start-read` - `inst-st-read`
5. [x] - `p1` - The consent gate's start pass gives the identifier store its first mode and every connector the effective state once, using `cpt-frontx-telemetry-algo-consent-gate-start-pass` - `inst-st-start-pass`
6. [x] - `p1` - The client starts its backup check, using `cpt-frontx-telemetry-algo-consent-source-backup-check`, right after the consent gate's start pass and the check that the client was not destroyed in that start pass, before the page-lifecycle listeners and the remaining start steps, so a start step that throws cannot leave a client that delivers records without the backup check - `inst-st-backup`
7. [x] - `p1` - Start goes on: a reset called before start is stored through the consent write and then announced, using `cpt-frontx-telemetry-algo-tab-sync-post-pending`, and the plugins are set up and the session is first read, under the state read at step `inst-st-read` - `inst-st-go-on`
8. [x] - `p1` - **RETURN** the client from `start()`; a read that fails throws nothing - `inst-st-return`

### Consent Changes In Another Tab

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-source-other-tab`

**Actor**: `cpt-frontx-telemetry-actor-end-user`

**Realizes**: `cpt-frontx-telemetry-seq-cross-tab-consent`

**Success Scenarios**:
- Two started tabs have clients with connectors, sources and writers over one stored answer. The end user denies consent in the first tab, and the application calls `setConsent('denied')`. The first tab applies the denial at once, stores denied with a new revocation marker at the call, confirms the denial under the Web Lock, and then announces a consent message. The second tab runs its consent check, finds the changed revocation marker and applies the denial: a new generation starts, which empties the pending list, connectors receive the consent change, and the identity is cleared. A record the second tab made before the denial never reaches its connectors, also after a later grant. The second tab announces nothing.
- The message is lost, or the environment has no `BroadcastChannel`. The second tab's backup check finds the changed marker within one second while its page runs.
- The first tab's page reloads or closes right after the denial or the reset, before the write under the lock runs. The change was stored at the call: the second tab finds the change on the second tab's backup check, and the reloaded page starts under the stored change.
- The first tab denies and grants again at once. The second tab reads granted with a changed revocation marker. It applies the denial it missed first, and then the grant.
- The end user grants in the first tab. The second tab reads granted with unchanged markers, applies the grant, and releases its pending records in portions.
- The application resets the user in the first tab. The second tab finds the changed reset marker and applies the reset once, without announcing it: a new generation starts, which empties its pending list, and its connectors receive a cleared identity change whatever the second tab's consent state.
- The second tab already has the effective state the snapshot gives and the snapshot's markers are unchanged. The second tab reads the source, its identifier store is told the state again only when that state is not granted, and its connectors receive nothing.

**Error Scenarios**:
- The second tab's source throws, or returns something that is not a snapshot: the second tab pauses, as the consent-gate feature defines. A failed read never applies a grant or a denial.
- The second tab's page is suspended: the second tab applies the change when the browser next runs the page, before the tab releases anything.
- The second tab is destroyed: no message reaches its client, its backup check has stopped, and nothing is read.
- The gate throws while the check applies what the check read on a message: tab sync logs the throw.

**Steps**:
1. [x] - `p1` - Application calls `setConsent(state)` in the first tab; the change takes effect there at once, through `cpt-frontx-telemetry-algo-consent-gate-consent-change` - `inst-ot-store-then-call`
2. [x] - `p1` - The first tab's client stores the change through the consent write, using `cpt-frontx-telemetry-algo-consent-source-write`, a denial first at the call, using `cpt-frontx-telemetry-algo-consent-source-store-at-call`, and after the write under the lock has finished has tab sync announce a consent message - `inst-ot-announce`
3. [x] - `p1` - In a later task, the second tab's tab sync receives the message and hands the message to its client, as `cpt-frontx-telemetry-algo-tab-sync-apply` defines - `inst-ot-hand-off`
4. [x] - `p1` - The second tab's client runs the consent check, using `cpt-frontx-telemetry-algo-consent-source-message-read`, and applies what the check reads without announcing the change - `inst-ot-read`
5. [x] - `p1` - **IF** no message arrives, the second tab's backup check runs the same consent check within one second while its page runs, using `cpt-frontx-telemetry-algo-consent-source-backup-check` - `inst-ot-backup`
6. [x] - `p1` - The second tab's identifier store follows the effective state, as for any consent change, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state`; for a denial the second tab missed the store first makes a new pair without removing the stored pair, using `cpt-frontx-telemetry-algo-identifier-storage-missed-denial` - `inst-ot-store-follows`
7. [x] - `p1` - **RETURN** nothing to the application in either tab - `inst-ot-return`

### Application Supplies Connectors Without A Consent Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-source-missing`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Success Scenarios**:
- An application builds a client with connectors outside the configuration type, for example from untyped code, and supplies no source, or no writer. The gate is locked. At start the development build shows the lock notice, naming the cause, and no other development notice about consent. Connectors receive the denied state once from the start pass, and after that no record, no identity change and no consent change, also after `setConsent('granted')`. Tab sync opens no channel, and no backup check runs.
- The browser has no Web Locks API. The gate is locked in the same way, and the lock notice names that cause.
- The source returns an incomplete snapshot at start. The read at start locks the gate. Tab sync closes the channel it opened, and the lock notice names that cause.
- An application builds a client without application connectors and with no source or writer: nothing in this feature applies to that client.

**Error Scenarios**:
- The production build: the same lock, and no notice.
- The application resets the user in the locked client: the identity is cleared in that tab only; nothing is written or announced, so no other tab hears of the reset.
- The application destroys the locked client, before or after start: nothing is read, written or announced.

**Steps**:
1. [x] - `p1` - Developer creates the client with at least one application connector and no consent source, no consent writer, or in a browser without the Web Locks API; the gate is locked when the client is created, using `cpt-frontx-telemetry-algo-consent-source-lock` - `inst-ms-create`
2. [x] - `p1` - Developer starts the client; start skips the channel open, shows the lock notice once in the development build, naming the cause, and reads nothing - `inst-ms-start`
3. [x] - `p1` - **IF** the gate was not locked when the client was created and the read at start returns an incomplete snapshot, the read at start locks the gate and tab sync closes the channel it opened, using `cpt-frontx-telemetry-algo-consent-source-lock` - `inst-ms-start-markers`
4. [x] - `p1` - The start pass passes the effective state denied to every connector once and shows no hint notice, as `cpt-frontx-telemetry-algo-consent-gate-start-pass` defines with the lock on top - `inst-ms-start-pass`
5. [x] - `p1` - Application calls `setConsent` with any state; the effective state stays denied, so connectors receive nothing, as step `inst-chg-check-same` of `cpt-frontx-telemetry-algo-consent-gate-consent-change` defines, and nothing is announced - `inst-ms-set-consent`
6. [x] - `p1` - **RETURN** nothing more; the lock lasts for the client's life - `inst-ms-return`

## 3. Processes / Business Logic (CDSL)

### Reading The Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-read`

The read at start, the consent check, the page-hide pass and the consent write all call this algorithm. The algorithm is the only place the client calls the source, and never throws into its caller.

**Input**: The consent source

**Output**: A consent snapshot; an incomplete snapshot; a failed read; or no result, when the client was destroyed while the source ran

**Steps**:
1. [x] - `p1` - **TRY** call the source with no argument. A consent call the source makes while it runs is applied when it is made, as any `setConsent` call is - `inst-rd-call`
2. [x] - `p1` - **CATCH** a throw: take a failed read as the result - `inst-rd-threw`
3. [x] - `p1` - **IF** the source returned a promise, attach a rejection handler to the promise that does nothing more, so a later rejection is not an unhandled rejection. The client does not wait for the promise - `inst-rd-promise`
4. [x] - `p1` - **IF** the client was destroyed while the source ran, **RETURN** no result, whether the source returned or threw; nothing is applied. A consent write that got its lock after destroy skips this step - `inst-rd-destroyed`
5. [x] - `p1` - **IF** the source returned a value that is not an object, is null, or whose `state` is not exactly `'unknown'`, `'granted'` or `'denied'`, or reading `state`, `revocation`, `reset` or `then` from the value throws, take a failed read as the result - `inst-rd-invalid`
6. [x] - `p1` - **IF** the state is valid and `revocation` or `reset` is not a string, take an incomplete snapshot as the result. The read at start locks the gate for an incomplete snapshot; every other caller takes the incomplete snapshot as a failed read - `inst-rd-no-markers`
7. [x] - `p1` - **RETURN** the result: the snapshot `{ state, revocation, reset }` as read, with any other field ignored, an incomplete snapshot, or a failed read - `inst-rd-return`

### The Read At Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-start-read`

The client's start calls this algorithm in a client with application connectors whose gate was not locked when the client was created. The algorithm begins after `inst-lc-open` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle` and runs at the place `inst-lc-start-pass` of that flow names, before `cpt-frontx-telemetry-algo-consent-gate-start-pass`. The algorithm runs also when tab sync could not open its channel. The plugins' set-up and the first session read come later in start. The shipped start guards return before this point for a missing `window`, a second start and a start after destroy. A locked client and a client without application connectors do not call this algorithm.

**Input**: A client with application connectors, a consent source and a consent writer, whose dispatch and channel open have run

**Output**: The gate's set state, the baseline markers and the time of the last check; or the client paused with no baseline; or the gate locked; or nothing, when the source destroyed the client

**Steps**:
1. [x] - `p1` - Until start reaches the consent start pass, keep every record from connectors and out of the pending list, as a record made before start is. Only the source can make a record here, while the source runs at the next step - `inst-sr-keep-records`
2. [x] - `p1` - Until start reaches the consent start pass, have the gate handle a `setConsent`, `identify` or `resetIdentity` call as one made before start, so nothing reaches a connector at the call - `inst-sr-calls-before-start`
3. [x] - `p1` - Read the source, using `cpt-frontx-telemetry-algo-consent-source-read` - `inst-sr-read`
4. [x] - `p1` - **IF** the read gave no result, because the source destroyed the client, **RETURN** nothing; start returns as for a destroy during start - `inst-sr-destroyed`
5. [x] - `p1` - Set the time of the last check to now, on the monotonic clock, whatever the read gave - `inst-sr-note-time`
6. [x] - `p1` - **IF** the read gave an incomplete snapshot, lock the gate, using `cpt-frontx-telemetry-algo-consent-source-lock`, and **RETURN** nothing; start goes on to the start pass of a locked gate - `inst-sr-check-no-markers`
7. [x] - `p1` - **IF** the read failed, start the client paused, using `cpt-frontx-telemetry-algo-consent-gate-pause`: the start pass then tells connectors unknown, nothing is held and nothing is passed, and the identifier store's first mode, the start hint and the baseline wait for the first successful read. **RETURN** nothing - `inst-sr-check-failed`
8. [x] - `p1` - Give the state read to the gate as its set state, replacing any state set before start. A state read that changes the effective state to denied raises the re-grant marker, `inst-rm-raise` of `cpt-frontx-telemetry-state-consent-gate-regrant-marker`, as a denial set through `setConsent` does. Nothing reaches a connector, the identifier store or tab sync at this step, and nothing is written or announced: the start pass that follows tells the store and every connector the effective state once. A throw from the gate here is not caught by this feature and reaches the caller of `start()` as a throw from the start pass does - `inst-sr-give-gate`
9. [x] - `p1` - Take the two markers read as the applied markers, and give those markers to the identifier store as its current markers, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, before the start pass. These markers are the baseline: nothing is replayed, so a revocation or reset marker that differs from an empty one is not a missed denial or reset - `inst-sr-baseline`
10. [x] - `p1` - **RETURN** nothing; start goes on to `cpt-frontx-telemetry-algo-consent-gate-start-pass` - `inst-sr-return`

### The Read On A Tab Message

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-message-read`

This algorithm is the client's entry for a message from another tab, which step `inst-ap-consent` of `cpt-frontx-telemetry-algo-tab-sync-apply` calls once per message tab sync receives, of either kind. Tab sync's receipt check, `inst-rc-check-closed` of `cpt-frontx-telemetry-algo-tab-sync-receive`, already returns for a destroyed client, so this algorithm never runs after destroy. A browser delivers a message in a later task, so no gate operation is running when this algorithm starts. A locked client has no open channel, so this algorithm is never called there.

**Input**: A message from another tab, which carries only its kind

**Output**: What the consent check read, applied without an announcement

**Steps**:
1. [x] - `p1` - Run the consent check, using `cpt-frontx-telemetry-algo-consent-source-check`. The kind of the message makes no difference: a consent message and a reset message both only make the tab compare markers - `inst-mr-read`
2. [x] - `p1` - **IF** the source destroyed the client while it ran, **RETURN** nothing - `inst-mr-destroyed`
3. [x] - `p1` - The message itself sets no state and resets no identity. The message only makes the tab run the check, which applies the stored snapshot as the tab's next backup check would; with the stored snapshot unchanged, a forged message of either kind calls no connector and changes no consent state, identity or device identifier - `inst-mr-apply`
4. [x] - `p1` - **RETURN** nothing. A throw from the gate reaches tab sync, which logs the throw, as step `inst-ap-failed` of `cpt-frontx-telemetry-algo-tab-sync-apply` defines - `inst-mr-return`

### The Consent Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-check`

The client runs this algorithm on every tab message, on each tick of the backup check, on `visibilitychange` to visible and on `pageshow`, before each release portion, before the page-hide pass, inside destroy before its page-hide pass, and before a record on the immediate path when the time of the last check is more than one second ago on the monotonic clock. A client without application connectors and a locked client never run this algorithm. A change the check applies is never stored or announced.

**Input**: The consent source, the applied markers, the tab-set state and any unsaved change

**Output**: The gate paused, or what was read applied in order: a missed reset, a missed denial, then the state read, unless the tab-set state of an own change not stored yet is kept in its place; and the markers read taken as applied

**Steps**:
1. [x] - `p1` - **IF** the gate is locked or closed, or the client is destroyed and this is not the check destroy runs before its page-hide pass, or the consent source or the consent writer is running and this is not that check, so a call the source or the writer makes starts no read inside a read, **RETURN** nothing - `inst-chk-check-closed`
2. [x] - `p1` - **IF** a consent write of this tab is outstanding, **RETURN** nothing for now; the check runs once the write has finished. The check inside destroy and the page-hide pass do not wait, and read as `cpt-frontx-telemetry-algo-consent-gate-page-hide-pass` defines - `inst-chk-wait-write`
3. [x] - `p1` - Note the state the last of this tab's own `setConsent` calls waiting in the consent gate's queue asks for, if one waits: a connector handler made that call before this check, and the call runs before anything this check applies. A `setConsent` call the source itself makes while the source runs is not noted, so the state read is applied after that call - `inst-chk-note-queued`
4. [x] - `p1` - Read the source, using `cpt-frontx-telemetry-algo-consent-source-read` - `inst-chk-read`
5. [x] - `p1` - Set the time of the last check to now, on the monotonic clock. A failed read counts as a check - `inst-chk-note-time`
6. [x] - `p1` - **IF** the read gave no result, because the source destroyed the client, **RETURN** nothing - `inst-chk-destroyed`
7. [x] - `p1` - **IF** the read failed, or gave an incomplete snapshot, pause the gate, using `cpt-frontx-telemetry-algo-consent-gate-pause`, change nothing else, and **RETURN** nothing - `inst-chk-failed`
8. [x] - `p1` - Take a marker read that this tab stored at the call of an own denial or reset, and that no write under the lock has taken as applied yet, as the marker that own marker replaced, for every step below, so this tab's own change is not applied as a change from another tab. **IF** the marker read is the revocation marker of an own denial stored at the call, take the state read as the state of this tab's latest own consent change that is not stored yet, when there is one, a change noted at step `inst-chk-note-queued` being the latest of all, so a later own grant or unknown stays in effect over that denial. A grant or unknown is not taken when the revocation marker compared differs from the applied one: another tab's denial, which this tab missed, discards that change at step `inst-chk-apply-denial`, and the state read stays as the source returned it. The pause ends with the state read as this step takes it, at step `inst-chk-end-pause` - `inst-chk-own-at-call`
9. [x] - `p1` - **IF** the gate is paused, end the pause at this read, using `cpt-frontx-telemetry-algo-consent-gate-pause`, which only marks the gate not paused and tells the identifier store, passing the state that will be in force, the answer read and the markers read. The state that will be in force is the state of this tab's own consent change that is unsaved, outstanding or noted at step `inst-chk-note-queued` when step `inst-chk-keep-unsaved` or step `inst-chk-keep-unsaved-denial` keeps that change, and otherwise the state read as step `inst-chk-own-at-call` takes it. The answer read is the stored state itself and decides adoption only. A store that has not started takes the markers read before the store decides acceptance or adoption. The steps below apply what was read as usual - `inst-chk-end-pause`
10. [x] - `p1` - **IF** no baseline is set yet, because the read at start failed, take the markers read as the applied markers without replaying anything, give those markers to the identifier store as its current markers, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, and go on to step `inst-chk-apply-state` - `inst-chk-first-baseline`
11. [x] - `p1` - **IF** the reset marker read differs from the applied reset marker, this tab missed a reset - `inst-chk-check-reset`
    1. [x] - `p1` - Apply the reset once, as a reset from another tab, through `cpt-frontx-telemetry-algo-consent-gate-identity-reset`, without announcing the reset. The identifier store makes this tab's own new pair. Then give the identifier store the reset marker read as its current reset marker, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, so a gate step that fails moves neither; the store writes the new pair at the end of the check. A reset of this tab that is unsaved or outstanding is kept and still written, by the usual rule, so that reset's marker reaches the other tabs; only a later own reset supersedes an own reset - `inst-chk-apply-reset`
12. [x] - `p1` - **IF** the revocation marker read differs from the applied revocation marker and the effective state is not denied, this tab missed a denial. **IF** the revocation marker read differs while the effective state is already denied, give the identifier store the revocation marker read before the state read is applied, so a grant read next takes up no pair recorded under the earlier marker; the store keeps its pair, which this tab sent nothing under while denied - `inst-chk-check-revocation`
    1. [x] - `p1` - Apply the denial this tab missed, whatever state was read: the consent gate closes delivery, starts a new generation, which empties the pending list, drops the held identity and the kept identity, raises the re-grant marker and tells connectors denied, as steps `inst-chg-new-generation` and `inst-chg-drop-held` of `cpt-frontx-telemetry-algo-consent-gate-consent-change` define, and the identifier store drops its in-memory pair and makes a new pair for the page without removing the stored pair for this reason, using `cpt-frontx-telemetry-algo-identifier-storage-missed-denial`. Every grant or unknown of this tab whose `setConsent` call was made before the tab learned of this denial is discarded, however long the call waited in the consent gate's queue, whether that change is unsaved, waits on the write line or is the write waiting for its lock, which then stores nothing. A change a connector handler calls while the denial is applied is kept. An own denial that changed this tab's effective state always gets a revocation marker stored: when this discard drops a change that carried the marker obligation of an own denial it superseded before that denial was written, and no marker stored for that denial, at the denial's call or by a write under the lock, or found at the denial's call, stands, since no marker was stored or the marker from before that denial is back, the tab asks for a write of that denial in its place, with a new revocation marker when the stored state is not denied, and stays denied until the user acts again. Once the denial made the new pair, give the identifier store the revocation marker read as its current revocation marker, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, so a gate step that fails moves neither - `inst-chk-apply-denial`
13. [x] - `p1` - Apply the state read - `inst-chk-apply-state`
    1. [x] - `p1` - **IF** an unsaved consent change of this tab is waiting, a consent change of this tab is noted at step `inst-chk-note-queued`, or, in a check that does not wait, a consent write of this tab is outstanding, and both markers are unchanged, keep the tab-set state, which is the noted state when there is one, and have the consent write store the unsaved change again, ahead of any write asked for later, unless this is the first check after a failed write had a release scheduled at step `inst-wr-schedule`; the state read does not replace the tab-set state, so the identifier store is not told the state read and removes nothing for it. When the pause ended at this read, apply the tab-set state through `cpt-frontx-telemetry-algo-consent-gate-consent-change`, as a state the consent check applies, so a grant or unknown set during the pause takes effect and a denial tells connectors nothing further - `inst-chk-keep-unsaved`
    2. [x] - `p1` - **ELSE IF** a denial of this tab is unsaved, is noted at step `inst-chk-note-queued`, or waits in the consent gate's queue because step `inst-chk-apply-denial` asked for that denial in place of a dropped change, keep that denial; likewise keep a consent change of any state a connector handler asked for while this check applied a reset or a denial, unless that denial discarded the change, since that change was asked for after the read. A change a later own change superseded counts as no change of this tab in this step and the step before, and a noted change supersedes every earlier one. Have the consent write store an unsaved denial again, ahead of any write asked for later, unless this is the first check after a failed write had a release scheduled at step `inst-wr-schedule` - `inst-chk-keep-unsaved-denial`
    3. [x] - `p1` - **ELSE IF** the state read differs from the effective state, apply the state read through `cpt-frontx-telemetry-algo-consent-gate-consent-change`, as a state the consent check applies, and nothing is announced. Connectors receive a consent change only when the effective state changes, so unknown read with `unsetCountsAsGranted` on and an effective state of granted tells connectors nothing. **ELSE**, when the state read is not granted, tell the identifier store the effective state again. A reset of this tab that is unsaved or outstanding keeps no tab-set state: with both markers unchanged, the state read is applied and an unsaved reset is written again, ahead of any write asked for later, with the same exception as step `inst-chk-keep-unsaved` - `inst-chk-apply-read`
14. [x] - `p1` - **IF** the pause ended at this read and the application supplied an identity during the pause, handle that identity under the effective state now, as steps `inst-sp-kept-granted`, `inst-sp-kept-unknown` and `inst-sp-kept-denied` of `cpt-frontx-telemetry-algo-consent-gate-start-pass` handle a kept identity - `inst-chk-pause-identity`
15. [x] - `p1` - Take the markers read as the applied markers, give those markers to the identifier store, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, with whether an own change is still outstanding or unsaved, so a store whose last own changes this check discarded for another tab's denial settles under these markers, and have the consent gate schedule a release when records are pending, the effective state is granted, the gate is not paused and no consent write of this tab is outstanding, so records a portion left pending after a check that failed or threw are released - `inst-chk-take-markers`
16. [x] - `p1` - **RETURN** nothing - `inst-chk-return`

### The Consent Write

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-write`

The client runs this for every valid `setConsent` call made after start, and for every `resetIdentity()` call, in a client with application connectors whose gate is not locked. Resets called before start give one write after the consent gate's start pass. A consent state set before start is not written. The consent gate has already applied the change in this tab when this begins, and the call that asked has returned without waiting for the write. `crypto.randomUUID()` makes every marker the client changes, or, where the browser lacks it, a version 4 UUID from `crypto.getRandomValues`: the reset marker at the reset call, or, for resets called before start, at the step after the start pass, or when their one write runs if the marker could not be made there; the revocation marker of a denial at the store at the call, or inside the lock when the store at the call stored nothing.

**Input**: One change: a consent state, or a reset with its reset marker; and whether a connector handler asked for the change, which the client learns from dispatch's handler depth at the call

**Output**: The snapshot stored through the writer and the change announced; or an unsaved change kept in this tab for a later try

**Steps**:
1. [x] - `p1` - Add the write to the end of the write line, so writes run in call order. The write supersedes every earlier own change of its kind that is unsaved or waits on the line and has not started, so no superseded change is written, and an earlier change whose write has started is not kept for another try when that write fails. The write is outstanding from now until it has finished. While the write is outstanding, the consent check and the release wait - `inst-wr-queue`
2. [x] - `p1` - **IF** the change is an own denial or an own reset made after start, store the change at the call, using `cpt-frontx-telemetry-algo-consent-source-store-at-call`, before the lock is requested - `inst-wr-at-call`
3. [x] - `p1` - Request the exclusive Web Lock named, by `getLocalStorageKey`, from the scope `consent` and the configured storage prefix. The browser grants the lock in a later task - `inst-wr-lock`
4. [x] - `p1` - Inside the lock, read the snapshot, using `cpt-frontx-telemetry-algo-consent-source-read`. When the client was destroyed before the lock was granted, the read skips step `inst-rd-destroyed` and gives what the source returned - `inst-wr-read`
5. [x] - `p1` - **IF** the read fails or gives an incomplete snapshot, release the lock. **IF** the client is destroyed, **RETURN** nothing; nothing is stored. Otherwise log the failure through the shipped logger and have the dev inspector show a notice that the change could not be stored, at the first failure of a streak and then at most once a minute while the streak lasts, a successful write ending the streak; keep the change as an unsaved change unless a later own change superseded that change, mark the write finished, and go on at step `inst-wr-run-check` - `inst-wr-read-failed`
6. [x] - `p1` - **IF** the store at the call of this change stored the change and the stored marker of the change's field is not the marker that store replaced, the stored answer holds this change's marker or the marker of a later change another tab built over this change: store nothing more for this change, and go on at step `inst-wr-release` as for a write that stored, with the snapshot read as the snapshot stored. A started write that a later own change of the same kind superseded stores nothing either while that later change's store at the call stands, so the superseded write never replaces a denial or a reset stored at the call. Otherwise the steps below apply unchanged, a denial with the revocation marker the store at the call made. The markers read inside the lock are compared, at the steps below, with a marker this tab stored at the call taken as the marker that own marker replaced, as step `inst-chk-own-at-call` of the check does - `inst-wr-stands`
7. [x] - `p1` - Build the next snapshot. **IF** a consent change that is not a denial reads a revocation marker that differs from the applied one, whatever state is stored, or the tab has learned another tab's revocation marker since the `setConsent` call that asked for the change was made, however long that call waited in the consent gate's queue, store nothing: the change never saw that denial, and another tab's denial wins. After the lock the tab applies the reset and the denial it missed as steps `inst-chk-check-reset` and `inst-chk-check-revocation` of `cpt-frontx-telemetry-algo-consent-source-check` do, and then the state read, takes the markers read as applied and gives those markers to the identifier store, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, with whether an own change is still outstanding or unsaved, announces nothing and drops the change; when the dropped change carried the marker obligation of an own denial the dropped change superseded, the tab asks for a write of that denial in place of the dropped change, as step `inst-chk-apply-denial` says. A consent change keeps the reset marker read and sets the state; the consent change makes a new revocation marker when the state goes into denied, or when the consent change carries the marker obligation of an unwritten denial that no store met yet, as the unsaved-change term says, from a stored state that is not denied, and keeps the revocation marker read otherwise. A reset keeps the state and the revocation marker read and sets its reset marker - `inst-wr-build`
8. [x] - `p1` - **TRY** store the next snapshot through the writer - `inst-wr-store`
9. [x] - `p1` - **CATCH** a writer that throws, or one that returns a promise, since the writer must store synchronously: handle the failure as step `inst-wr-read-failed` does, with a development notice that the writer must store the snapshot synchronously; a rejection of that promise is handled, so nothing is left unhandled. Before that failure handling, after the lock, the write applies what its read inside the lock returned as steps `inst-wr-baseline` and `inst-wr-compare` do on the stored path: a changed reset marker as a missed reset, and a changed revocation marker as a missed denial with the discard of the own changes asked before it, the failed change itself included when that discard drops it, while a failed own reset is kept for another try; the write takes the markers read as applied and gives those markers to the identifier store, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, and applies no state, since the write stored none. A write whose read failed has read nothing and applies nothing - `inst-wr-store-failed`
10. [x] - `p1` - Release the lock and mark the write finished. No network call and no connector handler ran inside the lock - `inst-wr-release`
11. [x] - `p1` - **IF** the client was destroyed meanwhile, **RETURN** nothing more: the change is stored, and no marker is applied, no callback is called, no connector is called and no message is posted. The other tabs learn the change from their own checks - `inst-wr-destroyed`
12. [x] - `p1` - **IF** no baseline is set yet, because the read at start failed, take the markers read inside the lock as the baseline, give them to the identifier store as its current markers, using `cpt-frontx-telemetry-algo-identifier-storage-markers`, and replay nothing - `inst-wr-baseline`
13. [x] - `p1` - **ELSE** compare the markers read inside the lock with the applied markers, and handle a difference as steps `inst-chk-check-reset` and `inst-chk-check-revocation` of `cpt-frontx-telemetry-algo-consent-source-check` do, except that the state applied last is the one this write stored, unless step `inst-wr-keep-later` keeps a later change. A missed denial found here, or after a refused write, also discards every own consent change that is not a denial, whose call was made before the tab learned of that denial, and that is unsaved or waits on the write line and has not started, and the tab goes on under the state applied last, so no discarded change brings back a grant or an unknown called before that denial; a change a connector handler calls while the denial is applied is kept, as on the consent check. A dropped change that carried the marker obligation of an own denial it superseded is replaced by a write of that denial, as step `inst-chk-apply-denial` says, also when the dropped change is a failed write's own change. A write of either kind that read a reset marker different from the one this tab applied applies that reset as step `inst-chk-check-reset` of the check does: a new generation starts, the pending list is emptied, the held and the kept identity are dropped and the cleared identity is passed; a reset write then keeps the marker it stored as the applied one, at step `inst-wr-take` - `inst-wr-compare`
    1. [x] - `p1` - **IF** a consent change of this tab is on the write line or unsaved once the missed denial and its discard have run, apply no state here, and none after a refused write: a connector handler asked for that change after the read inside the lock, so the change stays in effect, and the write of that change compares the markers stored by then - `inst-wr-keep-later`
14. [x] - `p1` - Take the markers this write stored as the applied markers; the change stops being an unsaved change. Give those markers to the identifier store, with whether an own change of this tab is still outstanding or unsaved: when none is, as "own change settled", using `cpt-frontx-telemetry-algo-identifier-storage-settle`; otherwise using `cpt-frontx-telemetry-algo-identifier-storage-markers` - `inst-wr-take`
15. [x] - `p1` - Ask tab sync to announce the change, a consent message for a consent change and a reset message for a reset, using `cpt-frontx-telemetry-algo-tab-sync-announce`, and pass whether a connector handler asked for the change. A change that superseded an unwritten change the application asked for is passed as not asked for by a handler. Tab sync posts nothing for a change a handler asked for: that change is stored and not announced, and the other tabs find that change on their backup check - `inst-wr-announce`
16. [x] - `p1` - **IF** a consent check waited for this write and no write is left outstanding, run that check now, using `cpt-frontx-telemetry-algo-consent-source-check` - `inst-wr-run-check`
17. [x] - `p1` - **IF** records are pending, the effective state is granted, the gate is not paused and no write is left outstanding, have the consent gate schedule a release portion, using `cpt-frontx-telemetry-algo-consent-gate-release`. After a failed write, when a release is scheduled or running, the first consent check after this step does not put the unsaved change back on the write line - `inst-wr-schedule`
18. [x] - `p1` - **RETURN** nothing - `inst-wr-return`

### The Store At The Call

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-store-at-call`

The consent write runs this algorithm at step `inst-wr-at-call`, synchronously, after the change joined the write line and before the lock is requested. The call that asked has not returned yet: an application call returns after the store at the call, and a call a connector handler makes runs the store at the call right after the gate operation that runs the handler, where the call's change takes effect. Calls in this tab still run in order: the store at the call reads what an earlier own write that waits for its lock has not stored yet, and that write, when its lock comes, reads the answer again and keeps the change stored at the call.

**Input**: One change of this tab on the write line: a consent state, or a reset with its reset marker

**Output**: The next snapshot stored through the writer, and this change's marker noted with the marker replaced by this change; or nothing stored

**Steps**:
1. [x] - `p1` - **IF** the change is not a denial and not a reset that carries its marker, made at the reset's call or, for resets called before start, at the step after the start pass, so a grant, unknown and a reset whose marker could not be made there, or the client is destroyed, or the gate is locked or closed, or the call was made while the consent source or the consent writer ran, **RETURN** nothing; the write under the lock stores the change. Nothing reaches this step before start or after destroy, as the consent gate asks for no write then, and nothing in a locked gate - `inst-ac-check-kind`
2. [x] - `p1` - Read the snapshot, using `cpt-frontx-telemetry-algo-consent-source-read`. **IF** the read fails, gives an incomplete snapshot or gives no result, or the change is a denial and the state read is denied, **RETURN** nothing; nothing is logged or shown, and the write under the lock stores the change or leaves the change unsaved by the write's own steps. A denial over a stored denied state makes no marker, as the write under the lock makes none - `inst-ac-read`
3. [x] - `p1` - Build the next snapshot as step `inst-wr-build` of `cpt-frontx-telemetry-algo-consent-source-write` does: a denial keeps the reset marker read, sets denied and makes a new revocation marker; a reset keeps the state and the revocation marker read and sets its reset marker. Note this change's marker with the marker replaced by this change, so a later read that returns this change's marker counts as returning the replaced marker until a write under the lock takes the stored markers as applied - `inst-ac-build`
4. [x] - `p1` - **TRY** store the next snapshot through the writer. A writer that throws or returns a promise stores nothing here: a rejection of that promise is handled, nothing is logged or shown, and the change goes on to the write under the lock. Only a store that returned normally counts as standing at step `inst-wr-stands` - `inst-ac-store`
5. [x] - `p1` - **RETURN** nothing; the write asks for its lock next. Nothing is announced here, and no marker is applied: the tab takes the stored markers as applied at step `inst-wr-take` - `inst-ac-return`

### The Backup Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-backup-check`

In a client with application connectors whose gate is not locked, the client starts the backup check right after the consent gate's start pass and the check that the client was not destroyed in that start pass, before the page-lifecycle listeners and the remaining start steps, so a start step that throws cannot leave a client that delivers records without the backup check. Destroy stops the backup check right after tab sync closes its channel. A browser can throttle or stop the timers of a hidden or suspended page; the check on `visibilitychange` to visible and on `pageshow` runs when such a page runs again, and the checks before each release portion and before a stale record on the immediate path keep anything from reaching a connector on a check older than one second.

**Input**: A started client with application connectors whose gate is not locked

**Output**: The consent check run once a second while the page runs and whenever the page runs again, until destroy

**Steps**:
1. [x] - `p1` - **IF** the client has no application connector, or its gate is locked, **RETURN** nothing; no timer and no listener is added - `inst-bk-check-locked`
2. [x] - `p1` - Start a `setInterval` of 1000 ms - `inst-bk-start`
3. [x] - `p1` - On each tick, run the consent check, using `cpt-frontx-telemetry-algo-consent-source-check` - `inst-bk-tick`
4. [x] - `p1` - Listen for `visibilitychange` and for `pageshow`; on `pageshow`, and on `visibilitychange` when the page is visible, run the consent check - `inst-bk-resume`
5. [x] - `p1` - At destroy, right after tab sync closes its channel, stop the timer and remove both listeners - `inst-bk-stop`
6. [x] - `p1` - **RETURN** nothing - `inst-bk-return`

### The Locked Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-lock`

The client calls this algorithm at construction, before the client builds tab sync and the consent gate, so both are built knowing whether the gate is locked. The read at start calls the algorithm again when that read gives an incomplete snapshot. Once locked, the gate stays locked for the client's life. The rules apply on top of `cpt-frontx-telemetry-algo-consent-gate-effective-state`, `cpt-frontx-telemetry-algo-consent-gate-start-pass`, `cpt-frontx-telemetry-flow-tab-sync-lifecycle` and `cpt-frontx-telemetry-algo-tab-sync-announce`.

**Input**: The connectors and the consent options supplied when the client is created and the browser's Web Locks API; or, at start, a read that gave an incomplete snapshot

**Output**: The gate locked or not, for the client's life

**Steps**:
1. [x] - `p1` - **IF** the client has no application connector, **RETURN** not locked; a source supplied anyway is never read - `inst-lk-no-connectors`
2. [x] - `p1` - **IF** this is the call when the client is created, and the consent options carry a consent source and a consent writer, and the browser has the Web Locks API, **RETURN** not locked - `inst-lk-has-source`
3. [x] - `p1` - Lock the gate. Every read of the effective state gives denied before the steps of `cpt-frontx-telemetry-algo-consent-gate-effective-state` run, whatever state is set and whatever `unsetCountsAsGranted` says. The gate applies its rules as for denied: records and identities are dropped, the pending list stays empty, `setConsent` never changes the effective state, and the identifier store stays in memory with the stored keys removed - `inst-lk-lock`
4. [x] - `p1` - Have tab sync drop every announcement the client asks for, so the client announces nothing - `inst-lk-drop-announcements`
5. [x] - `p1` - Have the client write nothing and read nothing more: no consent write runs, no consent check runs, and no backup check starts - `inst-lk-no-write`
6. [x] - `p1` - At start, in a gate locked at construction, skip the channel open, `inst-lc-open` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle`, and the step after the start pass, `inst-lc-post-pending`. Tab sync stays not started until destroy closes it, so tab sync constructs no channel, posts nothing, receives nothing and shows no notice. The source is not read at start - `inst-lk-skip-channel`
7. [x] - `p1` - In a gate the read at start locks, have tab sync close the channel it opened, using `cpt-frontx-telemetry-algo-tab-sync-close`, so tab sync posts and receives nothing more - `inst-lk-close-channel`
8. [x] - `p1` - At start, before the start pass, **IF** the build is the development build, show the lock notice once, naming the cause - `inst-lk-notice`
9. [x] - `p1` - In the start pass, skip the hint notice of `inst-sp-check-hint` and `inst-sp-hint-notice` of `cpt-frontx-telemetry-algo-consent-gate-start-pass`, so the lock notice is the only development notice about consent. The start pass still passes every connector the denied state once - `inst-lk-no-hint`
10. [x] - `p1` - **RETURN** locked - `inst-lk-return`

### The Identity Cleared Callback

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-identity-cleared`

The consent check calls this algorithm at the end of the check, after step `inst-chk-take-markers` and before `inst-chk-return` of `cpt-frontx-telemetry-algo-consent-source-check`. The consent write calls this algorithm at the end of the write, after step `inst-wr-schedule` and before `inst-wr-return` of `cpt-frontx-telemetry-algo-consent-source-write`, also for a write that stored nothing because another tab's denial won, and for a write whose writer threw or returned a promise after the write's read. A check or a write calls this algorithm only when that check or write applied a missed reset, at step `inst-chk-apply-reset` or as that step does, or a missed denial, at step `inst-chk-apply-denial` or as that step does. A check does not run inside a gate operation, and a write runs in a task of its own, so the call comes after the gate operation that applied the change has ended, and after connectors have been told the change: denied for a missed denial, and the cleared identity for a missed reset. A failed read applies nothing and calls nothing, so a pause calls nothing while the pause lasts; the read that ends a pause that began after the baseline was set is a check like any other and calls this algorithm when that check applies a missed denial or a missed reset, and a denial or a reset the application asks for during the pause is an own change and calls nothing. The read at start and the first successful read of a client that started paused set the baseline and replay nothing, so these two reads call nothing. A denial or a reset that a call in this tab makes never calls this algorithm.

**Input**: What the check or the write applied: a missed denial, a missed reset, both, or neither

**Output**: The application's `onIdentityCleared` called once, or nothing

**Steps**:
1. [x] - `p1` - **IF** the application supplied no `onIdentityCleared`, or the check or the write applied neither a missed denial nor a missed reset, **RETURN** nothing - `inst-ic-check-applied`
2. [x] - `p1` - **IF** the client is destroyed, **RETURN** nothing. A destroyed client calls no callback, as a consent write that finishes after destroy calls none at step `inst-wr-destroyed` - `inst-ic-check-destroyed`
3. [x] - `p1` - **IF** a missed denial was applied, with or without a missed reset, take `'consent-revoked'` as the reason - `inst-ic-revoked`
4. [x] - `p1` - **ELSE** take `'remote-reset'` as the reason - `inst-ic-reset`
5. [x] - `p1` - **TRY** call `onIdentityCleared({ reason })` once, outside every gate operation. A call the callback makes is an ordinary call of this tab, handled like a call from the application: an `identify` is handled as any `identify`, so after a reset, which cleared the known user, an `identify` is no reset, and after a denial, which left the known user unchanged, an `identify` of another user is a reset; a `setConsent` or a `resetIdentity` is an own change, written and announced as usual; a `destroy` destroys the client, and dispatch then drops whatever the caller of the check would pass. A promise the callback returns is not awaited - `inst-ic-call`
6. [x] - `p1` - **CATCH** a throw - `inst-ic-catch`
   1. [x] - `p1` - **IF** the build is the development build, show one development notice that the `onIdentityCleared` callback threw, with the error. Nothing reaches the caller of the check or the write, which has already finished its steps - `inst-ic-notice`
7. [x] - `p1` - **RETURN** nothing. The client never identifies the earlier user by itself; whether to identify the user again is the application's decision - `inst-ic-return`

## 4. States (CDSL)

### Consent Source Use State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-consent-source-use`

**States**: unread, applied, no baseline, locked, destroyed

**Initial State**: locked, from the moment the client is created, for a client with application connectors and no consent source, no consent writer or no Web Locks API; unread for a client with application connectors, a source, a writer and Web Locks

A client without application connectors has no such state: such a client never reads a source. Applied means a baseline is set and the client compares every later read with the applied markers. No baseline means the read at start failed and the client is paused. Destroyed is terminal. Locked lasts until destroy. A valid `setConsent` call before start leaves the machine unread: the read at start replaces the state the call set. The client is single-use, so no state returns to unread.

**Transitions**:
1. [x] - `p1` - **FROM** unread **TO** applied **WHEN** the read at start gives a snapshot; the snapshot's state becomes the gate's set state, replacing any state set before start, and the snapshot's markers become the baseline - `inst-us-read`
2. [x] - `p1` - **FROM** applied **TO** applied **WHEN** a consent check or a consent write reads the snapshot; a missed reset, a missed denial and the state read are applied in that order, or a failed read pauses the gate, and the markers read become the applied markers - `inst-us-message`
3. [x] - `p1` - **FROM** unread **TO** no baseline **WHEN** the read at start fails; the client starts paused - `inst-us-no-baseline`
4. [x] - `p1` - **FROM** no baseline **TO** applied **WHEN** a consent check reads a snapshot; the snapshot's markers become the baseline and nothing is replayed - `inst-us-first-baseline`
5. [x] - `p1` - **FROM** unread **TO** locked **WHEN** the read at start gives an incomplete snapshot; tab sync closes its channel - `inst-us-locked-at-start`
6. [x] - `p1` - **FROM** no baseline **TO** no baseline **WHEN** a consent check, a consent write or the page-hide pass reads and the read fails or gives an incomplete snapshot; the gate stays paused - `inst-us-no-baseline-again`
7. [x] - `p1` - **FROM** no baseline **TO** applied **WHEN** a consent write reads a snapshot inside the lock; the snapshot's markers become the baseline and nothing is replayed - `inst-us-write-baseline`
8. [x] - `p1` - **FROM** locked **TO** locked **WHEN** the application calls `setConsent`, starts the client or resets the user; the effective state stays denied and no channel opens - `inst-us-locked`
9. [x] - `p1` - **FROM** any state but destroyed **TO** destroyed **WHEN** destroy runs, also when the source calls destroy while the source runs; nothing is read or applied afterwards - `inst-us-destroyed`

## 5. Definitions of Done

Unit tests use the stand-ins from the package's test helpers that the tab-sync feature describes: the browser-storage stand-in and the `BroadcastChannel` stand-in that links several clients on one browser-storage stand-in, with held delivery. The tests also use a fake consent source and writer over one shared stored snapshot, and a Web Locks stand-in that grants an exclusive lock in a later task and queues requests for a held lock, as a browser does. A test connector records every handler call. Fake timers drive the backup check and the page's monotonic clock.

### The Consent Options

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-option`

The consent options **MUST** carry `consentSource` and `consentWriter` beside `unsetCountsAsGranted` and `holdWhileUnknown`. The configuration type **MUST** reject a configuration that supplies application connectors without both, and **MUST** accept one that supplies no application connector and neither function. A client without application connectors **MUST NOT** read a source or call a writer it is given.

**Verification**: Type tests in the package's consent type test file assert that a configuration with a connector and no source, or no writer, fails to type-check, that one with a connector, a source and a writer type-checks, and that one with no connector and neither function type-checks. A unit test builds a client without application connectors and with a source and a writer that count their calls, starts the client, records, calls `setConsent` and `resetIdentity()`, advances the fake clock five seconds, and asserts no call of the source or the writer and records equal to those of the same run without a source and a writer.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-lock`

**Touches**:
- Entities: `Consent state`, `TelemetryConsentState`

### The Read At Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-start-read`

In a client with application connectors that is not locked, start **MUST** read the source once, after the channel open and before the consent gate's start pass, the plugins' set-up and the first session read, also when the application called `setConsent` before start, and the state read **MUST** replace the state that call set. That call **MUST NOT** be written or announced. Start **MUST** read also when tab sync could not open its channel. The state read **MUST** become the gate's set state with nothing passed to connectors at the read, so every connector learns the effective state once, from the start pass. A state read that changes the effective state to denied **MUST** raise the re-grant marker, so records passed after a later grant carry no user fields until the gate has passed an identity again. The markers read **MUST** become the baseline, and nothing **MUST** be replayed for those markers. A throw from the gate while it takes the result **MUST** reach the caller of `start()`. The backup check **MUST** start right after the consent gate's start pass and the check that the client was not destroyed in that start pass, before the page-lifecycle listeners and the remaining start steps, so a start step that throws cannot leave a client that delivers records without the backup check.

**Verification**: A unit test gives the channel stand-in, the browser-storage stand-in, the source and a connector's consent handler one call log, starts a client, and asserts the order: the channel is constructed and listened to, the source is called, the first storage call, then the consent handler. A test starts a client whose source returns granted with two non-empty markers, on storage that holds a valid session and a device identifier, and asserts that its connector's consent handler was called once, with granted, and that the connector received no cleared identity change. The same test with unknown and `unsetCountsAsGranted` on asserts the same. Tests with unknown and the option off, and with denied, assert that records are held or dropped and that both keys are removed. A test calls `setConsent('granted')` before start with a source that returns denied, and asserts one consent handler call, with denied, no writer call and no post. A test removes the channel stand-in and asserts the source is read at start and the backup check reads the source again one second later. Tests with a source that returns denied call `identify` before or after start, then grant and record an event, and assert the connector's record carries no `context_user_id`; an `identify` after the grant is passed and the next record carries it. The same is asserted for a denial found by the check that ends a pause at start and for a missed denial the first check finds. A test makes the gate throw while it takes the result and asserts that `start()` throws that error, that nothing is written and that tab sync posts nothing. A test destroys a client that has a source and was never started, and asserts no source call and no channel construction.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-read`
- `cpt-frontx-telemetry-flow-consent-source-start`
- `cpt-frontx-telemetry-state-consent-source-use`

**Touches**:
- Entities: `Consent state`, `Identifier storage mode`, `Session`

### A Source That Cannot Be Read Pauses

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-failing`

A source that throws, or returns something that is not a consent snapshot, **MUST** pause the consent gate, at start and on every later read, also when `unsetCountsAsGranted` is on. After start, an incomplete snapshot **MUST** pause too. A failed read **MUST NOT** apply a grant or a denial, and **MUST NOT** throw into `start()`, into tab sync's delivery or into the backup check. A promise the source returns **MUST** get a rejection handler, so a later rejection of that promise is not unhandled. A client whose read at start fails **MUST** start paused, with connectors told unknown, nothing held and nothing passed, and its first successful read **MUST** set the baseline without replaying anything. Such a client **MUST** give the identifier store its first mode and show the start hint only at that first successful read.

**Verification**: Unit tests run each of these sources at start, on a tab message and on a tick of the backup check, once with `unsetCountsAsGranted` off and once on: a source that throws, and sources that return `undefined`, `'granted'` as a bare string, an object without `state`, an object whose `state` is `'yes'`, a promise that resolves to a granted snapshot and a promise that rejects; after start also an incomplete snapshot with state granted and no `revocation`. At start the tests assert that `start()` returns, that the connector's consent handler was called once, with unknown, that a record reaches no connector and is not held, that no browser-storage key was read, written or removed and no start hint was shown, and that a later successful read with non-empty markers sets the baseline, replays no reset or denial, applies the state read, gives the identifier store its first mode and shows the start hint when the state is not granted. After start the tests assert the pause as `cpt-frontx-telemetry-dod-consent-gate-pause` states. For the rejecting promise the tests flush the microtask queue and assert that no unhandled rejection was reported.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-read`
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-check`
- `cpt-frontx-telemetry-algo-consent-gate-pause`

**Touches**:
- Entities: `Consent state`, `TelemetryConsentState`

### Calls The Source Makes While It Runs

- [x] `p2` - **ID**: `cpt-frontx-telemetry-dod-consent-source-reentry`

A consent call the source makes while it runs **MUST** be applied when it is made, and the state read **MUST** be applied after that call. A destroy the source makes while it runs **MUST** leave the source's result unapplied. A record the source makes while it runs at start **MUST NOT** reach a connector and **MUST NOT** be held, whatever state was set before start. A `setConsent` or `identify` call or a record the source makes while it runs **MUST NOT** start a consent check, however old the last check is. A `setConsent`, `identify` or `resetIdentity` call the source makes while it runs at start **MUST** reach no connector at the call: every connector **MUST** learn the state once, from the start pass, and an identity only after the state and only under a grant.

**Verification**: A unit test gives a client a source that calls `setConsent('denied')` and returns a granted snapshot with the baseline markers, starts the client, and asserts the client ends granted. The same source on a tab message ends granted, and the receiving client posts nothing. A test gives a client a source that calls `destroy()` and returns a granted snapshot, starts the client, and asserts no connector consent handler call after the destroy, no page-lifecycle listener installed and no throw from `start()`. Two more tests use a source that calls `destroy()` and then throws, and one that calls `destroy()` and returns a promise that rejects; both tests assert that nothing is applied after the destroy and that no unhandled rejection is reported. A test identifies a user and calls `setConsent('granted')` before start, with a source that records an event and returns denied, unknown or granted in turn. The test asserts that the connector's first call is the consent state from the start pass, that the record never reaches the connector, and that a later grant does not pass the record. A test identifies a user before start with a source that identifies another user and returns denied, unknown or granted in turn; the test asserts one consent call, with the state read, and an identity call only under granted, after the consent call and with the later user. In a started client whose last check is 2 seconds old, a source that calls `setConsent('granted')`, `setConsent('unknown')` or `identify`, or records, on every read is read once by one `pageshow` check, and the record is passed once.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-read`
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-message-read`

**Touches**:
- Entities: `Consent state`

### A Locked Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-missing`

A client with application connectors **MUST** have a locked gate when it has no consent source, when it has no consent writer, when the browser has no Web Locks API, and when the read at start returns an incomplete snapshot. Its effective state **MUST** be denied whatever the application sets. Its connectors **MUST** receive the denied state once from the start pass, and after that no record, no identity change and no consent change. The development build **MUST** show the lock notice once, naming the cause, and no other development notice about consent, and the production build none. The client **MUST NOT** call the writer, run a consent check, start the backup check or post anything. A gate locked at construction **MUST NOT** have tab sync construct a channel; a gate the read at start locks **MUST** have tab sync close the channel it opened. A client without application connectors **MUST** be unaffected.

**Verification**: One unit test per cause, each in the development build with the channel stand-in present: no source; no writer; no Web Locks stand-in in the environment; and a source that returns a granted state with `revocation` missing. Each starts the client, records, calls `identify`, `setConsent('granted')` and `resetIdentity()`, records again and advances the fake clock five seconds. Each test asserts the connector's consent handler was called once, with denied, and the connector's record and identity handlers never; that the dev inspector showed exactly one consent notice, the lock notice naming that cause, and no start-pass hint; that the writer, if supplied, was never called and the source was read at most once; and that the channel stand-in saw no post. The first three tests assert no channel construction; the fourth asserts one construction and one close. The same tests in the production build assert no notice. A test builds a client with only the collector and none of the four, and asserts no source read and that the collector's queue and post equal those of the same client built with them.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-lock`
- `cpt-frontx-telemetry-flow-consent-source-missing`
- `cpt-frontx-telemetry-state-consent-source-use`

**Touches**:
- Entities: `Consent state`, `Record`, `Tab message`

### A Change In One Tab Takes Effect In The Others

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-other-tab`

On every tab message, of either kind, the client **MUST** run the consent check once and **MUST NOT** announce what the check applies. The identifier store **MUST** follow the state applied as for any consent change. A message **MUST NOT** set a state or reset the identity by itself.

**Verification**: Unit tests link two started clients over one stored snapshot. The tests grant in the first, let the write finish, deliver, and assert one source read in the second on the message, its connector's consent change to granted, and no post from the second. The tests deny in the first and assert the second's consent change to denied, its pending list emptied and both keys removed. A test with the second client denied and `unsetCountsAsGranted` on calls `setConsent('unknown')` in the first, delivers, and asserts the second's connector receives a consent change to granted. A test posts a forged consent message and a forged reset message from the test's own instance with the stored snapshot unchanged, and asserts a source read in each client, no connector call and no change of either client's identity or pair.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-message-read`
- `cpt-frontx-telemetry-algo-consent-source-check`
- `cpt-frontx-telemetry-flow-consent-source-other-tab`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Tab message`, `Consent state`, `Identifier storage mode`

### Markers Find A Missed Denial Or Reset

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-markers`

A changed revocation marker **MUST** make a tab whose effective state is not denied apply the denial it missed, whatever state it reads, before it applies the state read. A changed reset marker **MUST** make a tab apply the reset once, without announcing the reset. The checks **MUST** apply a missed reset, then a missed denial, then the state read, and then take the markers read as applied. The baseline set at start **MUST** replay nothing. A marker **MUST NOT** appear in any record, any connector call or any tab message.

**Verification**: Unit tests link two clients over one stored snapshot with the channel stand-in removed, so only the backup check carries a change. Missed denial: the first client denies and then grants before the second reads; after one second of fake time the second's connector receives denied and then granted, the second's pending list was emptied and its identity cleared, and records the second made before the denial never reach its connector. Missed reset: the first client resets; after one second the second's next record carries no `context_user_id` and a pair the second did not stamp before, and a second check reads the same marker and applies nothing. Baseline: a client starts on a stored snapshot whose markers are both non-empty, and asserts no reset, no denial and one consent call from the start pass. A test makes the first client's own reset and a reset from another tab cross, and asserts the reset is applied once in each client. A test records every connector argument, every record and every posted message in a run of denials, grants and resets, and asserts that no string equals any marker the writer stored.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-check`
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-backup-check`

**Touches**:
- Entities: `Consent state`, `Record`, `Tab message`

### The Consent Write Runs Under A Web Lock

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-write`

Every valid `setConsent` call after start and every `resetIdentity()` call **MUST** be stored through the writer inside the exclusive Web Lock named `telemetry_<prefix>_consent`, or `telemetry_consent` with no prefix, in call order on the write line, except that a later own change of the same kind **MUST** supersede an earlier one that is unsaved or has not started, so the earlier one is never stored after the later one. A consent change into denied from a stored state that is not denied **MUST** store a new revocation marker made with `crypto.randomUUID()` where the browser has it, and otherwise as a version 4 UUID from `crypto.getRandomValues`; a grant **MUST NOT** change the stored revocation marker, unless the grant superseded an unwritten denial. A state that is not denied **MUST NOT** be stored when the stored revocation marker differs from the one this tab applied, whatever state is stored, or when the tab learned another tab's revocation marker after the call that asked for the change was made. A reset **MUST** store the reset marker made at the call. A denial and a reset **MUST** also be stored at the call, as `cpt-frontx-telemetry-dod-consent-source-store-at-call` states. No network call and no connector handler **MUST** run inside the lock. The change **MUST** be announced only after the write has finished, and not when a connector handler asked for the change. A write whose read fails, whose writer throws or whose writer returns a promise **MUST** be logged and **MUST** raise a development notice, at the first failure of a streak and then at most once a minute while the streak lasts, **MUST** count as finished so a waiting check runs, and **MUST** be tried again at a later successful check, ahead of any write asked for later: when the failed write has the consent gate schedule a release, the first check after that, normally the check that release runs, **MUST NOT** put the change back on the write line, and the next successful check after that first one **MUST**, so a writer that keeps failing does not loop through releases, checks and writes. A write requested before destroy **MUST** still store the change and do nothing else, and **MUST** store nothing when its read fails. A write that reads a snapshot while no baseline is set **MUST** take the snapshot's markers as the baseline and replay nothing. Several resets before start **MUST** give one write with one reset marker.

**Verification**: A unit test runs two clients that write at the same time on one stored snapshot, one a denial and one a reset, with the Web Locks stand-in granting the lock to one at a time, and asserts that the stored snapshot ends with both the new revocation marker and the new reset marker. A test asserts the lock names `telemetry_shop_consent` for the prefix `shop` and `telemetry_consent` for none, and that the writer is called only while the stand-in holds the lock. A test has a connector handler, the announcement and a consent check that waited note whether the stand-in holds the lock, asserts that the stand-in holds the lock for none of them, and has another client's write get the lock from inside that connector handler. A test asserts that the next write requests its lock only after the announcement of the write before it. A test asserts that two `setConsent('denied')` calls in a row store one new revocation marker, and a grant after them keeps that marker. A test gives the channel stand-in, the writer and the stand-in's lock grant one call log and asserts that the post comes after the writer call. A test has a connector handler call `setConsent('denied')` and asserts a writer call and no post. Tests make the read inside the lock throw, and the writer throw, and assert one logger call, one development notice, the change still in effect in the tab, that a consent check that waited runs at once, and that at the next successful check the unsaved change is written before a write asked for after the failure. A test destroys the client while a write waits for the lock and asserts that the writer is called and that no connector call and no post follow; the same test for a grant, with a source that throws inside the lock, asserts no writer call. A test starts a client whose read at start fails, grants, lets the write read a snapshot with non-empty markers, and asserts no reset and no denial are replayed. A test calls `resetIdentity()` three times before start and asserts one writer call after the start pass with one new reset marker.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-write`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Consent state`, `Tab message`

### A Denial Or A Reset Is Stored At The Call

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-store-at-call`

An own denial and an own reset made after start, in a client whose gate is not locked, **MUST** be stored through the writer at the call, and the one reset of the resets called before start at the step after the start pass, with the reset's marker made there, synchronously, before the consent write asks for its lock, with the snapshot built by the rules of the write under the lock; the denial or the reset of a call a connector handler makes **MUST** be stored right after the gate operation that runs the handler. A grant and a change to unknown **MUST NOT** be stored at the call, nor anything before start, after destroy or in a locked gate, nor a denial whose read finds a denied state, nor a call the source or the writer makes while the source or the writer runs. Inside the lock the write **MUST** read again and store nothing more for the change while the stored marker of the change's field is not the marker the store at the call replaced, and otherwise **MUST** store the change by the usual rules with the same marker. Until a write under the lock takes the stored markers as applied, the consent check, the page-hide pass and the write **MUST** compare a marker this tab stored at the call as the marker the store at the call replaced, so this tab never applies its own change as another tab's or calls `onIdentityCleared` for that change. A read or a store that fails at the call **MUST** leave the change to the write under the lock, which stores the change or keeps the change unsaved by the usual rules. Tab messages **MUST** still follow the write under the lock.

**Verification**: Unit tests in `src/__tests__/consentAtCall.test.ts` use a Web Locks stand-in that grants nothing until the test grants the lock, so a lock never granted is a page that unloaded right after the call. The tests assert that after `setConsent('denied')` the stored answer holds denied and a new revocation marker, and after `resetIdentity()` a new reset marker, with the lock never granted and nothing posted; that a second client created over the same stored answer and browser storage, the reloaded page, starts denied, delivers no record and later makes a pair other than the pair records carried before the denial, and after a reset replays nothing and makes a new pair; that another live client's backup check applies the denial or the reset, with the other client's `onIdentityCleared` called once, though the first client's lock was never granted; that the write under the lock calls the writer no more when the change stands, and still announces the change; that the page-hide pass and the backup check apply nothing again and a later grant is stored; that a writer that throws at the call and inside the lock leaves an unsaved change that the next successful check stores; that a read that fails at the call leaves the write under the lock to store the change; that a grant and unknown are stored only under the lock; that a denial over a stored denied state stores nothing at the call; that a denial a connector handler asks for during `identify` is stored before `identify` returns and is not announced; that nothing is stored at the call in a locked gate, before start or after destroy; that a source that calls `setConsent('denied')` on every read is read once at the call; and that a reset displaced by a write that put the earlier reset marker back is stored again under the lock with the same marker. Two tests store another tab's denial and grant that this tab has not read, call `setConsent('denied')` and `setConsent('granted')`, and dispatch `pagehide` before any lock is granted: the connector is told denied and no grant after it, and receives no identity and no record; with a grant another tab stored after this tab's denial, the connector is told that grant. A test has a connector handler call `setConsent('granted')` right before a page-hide pass that reads this tab's own denial stored at the call and another tab's reset, and asserts that the grant stays in effect and is stored. Tests call `resetIdentity()` before start on browser storage that holds a pair under the stored markers, and assert that right after `start()`, with no lock granted, the pair and its markers are gone from browser storage and the stored answer holds a new reset marker, that no pair is written until the write under the lock, which stores nothing more and announces the reset, and that the pair is then written with the new markers; with the page unloaded right after start, another live client that carried the old pair applies the reset on its backup check and makes a new pair, and a reloaded page takes up no pair from before the reset. Tests on the marker obligation of a superseded own denial assert that a grant superseding a denial whose read at the call found another tab's denial stores a new revocation marker when a third tab's write put the earlier marker back; that a grant superseding a denial stored at the call keeps the revocation marker another tab moved on to and this tab applied, and stores the denial's marker no second time; and that a grant dropped for another tab's later denial, whose obligation the store at the call met, has no denial written in the grant's place. The tests also assert that a grant superseding an own denial adds no second marker when the denial had found a denied state this tab had applied already, or that the denial's read at the call found with no baseline set, and another tab granted since; and that a grant dropped after a write put the marker from before the denial back has the denial written in the grant's place. The seeded walk in `src/__tests__/consentFuzz.test.ts` has a step that unloads the page right after an own denial or reset, dropping the page's lock requests unanswered, and asserts that the stored answer carries that denial or reset unless reads or writes fail at that moment. The package's browser end-to-end test holds the client's consent lock in a page, calls `setConsent('denied')` and reloads at once, and asserts that after the reload the stored answer is denied with a new revocation marker, the connector is told denied and receives no record; the same with `resetIdentity()` asserts a new stored reset marker. With the store at the call taken out, these unit tests, the walk and the browser test fail.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-store-at-call`
- `cpt-frontx-telemetry-algo-consent-source-write`
- `cpt-frontx-telemetry-algo-consent-source-check`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Consent state`, `Tab message`

### The Backup Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-backup-check`

A started client with application connectors whose gate is not locked **MUST** run the consent check every 1000 ms while the page runs, on `visibilitychange` to visible and on `pageshow`, and destroy **MUST** stop the timer and remove both listeners. A locked client and a client without application connectors **MUST NOT** run the consent check. While a consent write of this tab is outstanding, the check **MUST** wait and run once the write has finished.

**Verification**: Unit tests with fake timers count source reads: one per second after start, one on a `pageshow` event, one on `visibilitychange` with the page visible and none with the page hidden, none after destroy, and none in a locked client or a client without application connectors. A test holds the Web Locks stand-in's grant, advances the clock three seconds and asserts no read until the grant, then one read after the write. The browser test `e2e/consent-change.spec.ts` opens two tabs of one context, makes the writer store 1,000,000 characters in `localStorage` right before a denial, and in another test before a grant, and asserts the other tab applies the change, although the message arrives before the snapshot is visible there.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-backup-check`
- `cpt-frontx-telemetry-algo-consent-source-check`

**Touches**:
- Entities: `Consent state`

### A Denial Reaches Another Tab Within One Second

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-e2e`

In a browser, a denial made in one page whose client is started **MUST** stop delivery in another started page of the same application within one second of the moment the consent write stored it, also when no tab message arrives.

**Verification**: The package's browser end-to-end test, in Playwright with Chromium, opens two pages in one browser context, so they share one `localStorage`, each with a client whose source and writer use one stored answer there, and with `BroadcastChannel` stubbed in each page to drop every post. Both pages grant, and the second records an event every 50 ms to a test connector. The first page denies. The writer stores `Date.now()` beside the denial, and the second page's connector notes `Date.now()` for each call, the clock both pages share. The test asserts that the second page's connector receives the change to denied, and no record made more than one second after the time the denial was stored. The second page keeps a heartbeat on a timer of the page's own, and time in which the browser ran no timer of the second page does not count toward the one second.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-backup-check`
- `cpt-frontx-telemetry-algo-consent-source-write`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Consent state`, `Record`

### The Ordering Test Covers The Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-ordering`

The tab-sync ordering test **MUST** run every client with a consent source and a consent writer over one shared stored snapshot, and **MUST** check that a consent change or a reset in one tab takes effect in the others, besides the three promises the tab-sync feature states in `cpt-frontx-telemetry-dod-tab-sync-ordering`.

**Verification**: The test in `src/__tests__/tabSyncOrdering.test.ts` gives every client, including a client created again in a destroyed tab as a page load, a source and a writer over one shared stored snapshot, and the Web Locks stand-in. Every part of the test keeps the sequences, settings and timeouts `cpt-frontx-telemetry-dod-tab-sync-ordering` states: the exhaustive part with up to 4 events for two tabs and up to 3 for three, the targeted part, and 300 seeded walks of 24 events, each with `unsetCountsAsGranted` off and on and with empty and seeded storage, with a tick of the backup check and the grant of a pending Web Lock request as events. Besides the three promises, the test checks after every delivery of a message and every tick of the backup check that the receiving tab's effective state is the one the shared snapshot gives under that tab's options, unless that tab has an unsaved change; and after every start that the tab starts under that snapshot, also when it called `setConsent` before start. A broken check fails the test and prints the ordering.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-check`
- `cpt-frontx-telemetry-flow-consent-source-other-tab`

**Touches**:
- Entities: `Tab message`, `Consent state`, `Session`

### Test Helpers Supply A Source And A Writer

- [x] `p2` - **ID**: `cpt-frontx-telemetry-dod-consent-source-helpers`

A test helper or test that builds a client with application connectors **MUST** supply a consent source, a consent writer and the Web Locks stand-in, unless it tests a locked client. Tests that link clients **MUST** give those clients a source and a writer over one shared stored snapshot.

**Verification**: A test in the package's helper tests builds a client with every helper that builds one with application connectors, and asserts that each carries a source, a writer and the Web Locks stand-in, so a helper without them fails the test. The only clients built without them are those of `cpt-frontx-telemetry-dod-consent-source-missing` and the type test that rejects such a configuration. The package's test run passes in full.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-lock`

**Touches**:
- Entities: `Consent state`

### The Package's Tests And Artifact Checks Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-checks-pass`

The package's checks **MUST** keep passing, and `cfs validate` **MUST** report no error.

**Verification**: The package's type check, lint and test run pass in full, and `cfs validate` reports 0 errors.

**Implements**:
- `cpt-frontx-telemetry-flow-consent-source-start`
- `cpt-frontx-telemetry-flow-consent-source-other-tab`
- `cpt-frontx-telemetry-flow-consent-source-missing`

**Touches**:
- Entities: `Record`

### The Application Is Told Its User Was Cleared

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-identity-cleared`

The configuration **MUST** accept an optional `onIdentityCleared` function that takes `{ reason }`, with `reason` typed as `'consent-revoked' | 'remote-reset'`. In a client with application connectors whose gate is not locked, the client **MUST** call `onIdentityCleared` once after each consent check or consent write that applied a missed denial or a missed reset: with `'consent-revoked'` when the check or the write applied a missed denial, also together with a missed reset, and with `'remote-reset'` when the check or the write applied only a missed reset. The call **MUST** come after connectors have been told the change and after the gate operation has ended, so a call the callback makes into the client runs as an ordinary call. The client **MUST NOT** call the callback for a denial or a reset that a call in this tab made, for a failed read, at a read that sets the baseline, after destroy, in a locked client or in a client without application connectors, and **MUST NOT** identify the earlier user by itself. A callback that throws **MUST** be caught and **MUST** raise a development notice in the development build, and nothing **MUST** reach the caller.

**Verification**: Unit tests link two clients on the fake source and writer, the Web Locks stand-in and the `BroadcastChannel` stand-in, give the second an `onIdentityCleared` that notes each call in one log with a test connector's calls, and run each case. A denial in the first tab, delivered by message and then with messages dropped and found by the backup check, gives one call with `'consent-revoked'` after the connector's change to denied. A reset in the first tab gives one call with `'remote-reset'` after the connector's cleared identity change. A denial and a reset stored before one check give one call with `'consent-revoked'`. A missed reset found by a consent write of the second tab, which read the changed marker inside its lock, gives one call with `'remote-reset'`. A pause in the second tab that ends at a read with a changed reset marker gives one call. A callback that calls `setConsent('granted')` has the connector receive the change before the callback returns, with a writer call and a post after the callback. A callback that calls `identify('b')` after `'remote-reset'` has the connector receive `'b'` and no cleared identity change, and one that calls `identify` of another user after `'consent-revoked'` starts a generation. A callback that calls `destroy()` during the check before a release portion has no pending record reach the connector. A callback that throws gives one notice under the development build-kind value and none under the production value, and nothing reaches the tab message handler or the timer. No call follows the second tab's own `setConsent('denied')`, its own `resetIdentity()`, its own `identify` of a different user, a call its connector handler makes, a failed read, the read at start, a write that finishes after destroy, a locked client, or a client without application connectors. A type test asserts that the configuration accepts the callback and rejects a `reason` outside the two values.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-identity-cleared`
- `cpt-frontx-telemetry-flow-consent-source-other-tab`

**Touches**:
- Entities: `Consent state`

## 6. Acceptance Criteria

- [x] The consent options carry `consentSource` and `consentWriter`, and the configuration type requires both when application connectors are supplied; a client without application connectors needs neither and never uses one.
- [x] At start, after the channel open and before the consent gate's start pass, the client reads the source once, also after a `setConsent` call before start, whose state the read replaces and which is neither written nor announced, and also without `BroadcastChannel`; the markers read become the baseline and nothing is replayed.
- [x] A returning user whose stored snapshot is granted starts granted.
- [x] A source that throws or returns something that is not a snapshot pauses the gate, at start and on every later read, also with `unsetCountsAsGranted` on; such a read never applies a grant or a denial, and a returned promise that rejects causes no unhandled rejection.
- [x] A read never throws into its caller; a throw from the gate while it takes the result at start reaches the caller of `start()`.
- [x] A denial or a reset made after start is stored at the call, before the write asks for its lock, so a page that reloads or closes right after the call leaves the denial or the reset stored; a grant and unknown are stored under the lock only.
- [x] A consent call the source makes while it runs is applied first and the state read after that call; a destroy the source makes leaves the source's result unapplied; a record the source makes at start reaches no connector and is not held.
- [x] A client with application connectors has a locked gate without a source, without a writer, without Web Locks, or when the read at start gives an incomplete snapshot; its connectors receive the denied state once, the development build shows one lock notice naming the cause, and nothing is written, checked or posted.
- [x] Every change made through the client is stored through the writer under the Web Lock `telemetry_<prefix>_consent`, in call order, with markers made by `crypto.randomUUID()` or, where that method is missing, from `crypto.getRandomValues`, and announced only after the write; two concurrent writes keep both markers.
- [x] The client runs the consent check on every tab message, on the backup check every second and when a suspended page runs again (`cpt-frontx-telemetry-dod-consent-source-backup-check`), before each release portion (`cpt-frontx-telemetry-dod-consent-gate-scheduled-release`), before the page-hide pass (`cpt-frontx-telemetry-dod-consent-gate-page-hide-pass`) and before a stale immediate record (`cpt-frontx-telemetry-dod-consent-gate-immediate-path`); a changed revocation marker applies a missed denial, a changed reset marker applies a missed reset, and a message alone changes nothing (`cpt-frontx-telemetry-dod-consent-source-markers`).
- [x] A denial in one page stops delivery in another within one second in the browser end-to-end test, with tab messages blocked.
- [x] No marker appears in a record, a connector call or a tab message.
- [x] The tab-sync ordering test runs every client with a source and a writer over one shared snapshot, and a change in one tab takes effect in the others.
- [x] A test helper that builds a client with application connectors supplies a source, a writer and the Web Locks stand-in.
- [x] The package's checks pass and `cfs validate` reports no error.
- [x] After a consent check or a consent write applies a denial or a reset that did not come from a call in this tab, the application's `onIdentityCleared` is called once, with `'consent-revoked'` or `'remote-reset'`, after connectors were told and outside every gate operation; a callback that throws raises a development notice and reaches nothing, and the client never identifies the earlier user by itself.
