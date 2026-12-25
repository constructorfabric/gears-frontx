---
description: Feature specification of the telemetry consent source: the synchronous function the application supplies that returns the application's stored consent answer, the client's read of the source at start and on a consent message from another tab, a source that fails, and the locked gate of a client with application connectors and no source.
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
  - [The Read On A Consent Message](#the-read-on-a-consent-message)
  - [The Later Reads After A Consent Message](#the-later-reads-after-a-consent-message)
  - [The Locked Gate](#the-locked-gate)
- [4. States (CDSL)](#4-states-cdsl)
  - [Consent Source Use State Machine](#consent-source-use-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [The Consent Source Option](#the-consent-source-option)
  - [The Read At Start](#the-read-at-start-1)
  - [A Failing Source Counts As Denied](#a-failing-source-counts-as-denied)
  - [Calls The Source Makes While It Runs](#calls-the-source-makes-while-it-runs)
  - [No Consent Source Locks The Gate](#no-consent-source-locks-the-gate)
  - [A Change In One Tab Takes Effect In The Others](#a-change-in-one-tab-takes-effect-in-the-others)
  - [An Answer Visible After The Message Is Applied](#an-answer-visible-after-the-message-is-applied)
  - [The Ordering Test Covers The Source](#the-ordering-test-covers-the-source)
  - [Test Helpers Supply A Source](#test-helpers-supply-a-source)
  - [The Package's Tests And Artifact Checks Pass](#the-packages-tests-and-artifact-checks-pass)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-consent-source` above carries this feature's identity instead.

### 1.1 Overview

Covers how a client with application connectors learns the consent answer the application stored. The application supplies a consent source, a synchronous function that returns that answer. The client reads the source at start, so a returning user who granted starts granted and keeps the stored identifiers. The client reads the source again on each consent message from another tab, and twice more shortly after that message, so a change made in one tab takes effect in the others without a reload. A source that fails counts as denied. A client with application connectors and no source has a locked gate: the client's connectors receive the denied state once from the start pass, and after that no record, no identity change and no consent change, and tab sync opens no channel.

A few terms used throughout:
- The consent source is the function the application supplies in the consent options. The source takes no argument and returns the consent answer the application stored. The code names the option.
- A consent state is one of the three values of `TelemetryConsentState`: `'unknown'`, `'granted'` or `'denied'`, compared exactly.
- A read is one call of the consent source by the client, with the result checked, using `cpt-frontx-telemetry-algo-consent-source-read`. A read that returns a consent state gives that state. Any other read gives denied.
- A failing read is a read where the source throws, or returns anything but a consent state. That includes `undefined`, another string, an object and a promise, so an asynchronous function counts as failing on every read.
- A client with application connectors is a client created with at least one connector the application supplies. The shipped collector is not an application connector.
- A locked gate is the consent gate of a client with application connectors and no consent source. The effective state of a locked gate is denied whatever state the application sets and whatever `unsetCountsAsGranted` says. A locked gate applies every consent rule of the consent-gate feature as for denied, so the client's connectors receive the denied state once from the start pass, and after that no record, no identity change and no consent change. The client opens no channel, and the lock notice is the client's only development notice about consent. `cpt-frontx-telemetry-algo-consent-source-lock` defines the lock. The DESIGN calls this keeping the gate closed. This feature says locked so a locked gate is not confused with the closed gate after the consent gate's destroy drop. A locked client is a client whose gate is locked.
- The lock notice is the development notice a locked client shows once at start. The notice says that the client has application connectors and no consent source, so the client's effective consent state is denied: connectors receive the denied state once at start, and after that no record, no identity change and no consent change.
- The effective state is the consent gate's effective consent state, as the consent-gate feature defines that state.
- A consent message is a tab message of the kind `'consent'`, as the tab-sync feature defines that kind. A consent message carries no consent state.
- A development notice is a console message that only the development build shows, through the dev inspector.

How the parts connect:
- The consent options carry the source beside `unsetCountsAsGranted` and `holdWhileUnknown`. The configuration type requires the source when application connectors are supplied. A client without application connectors needs no source and does not read a source the application gives; nothing in this feature applies to such a client.
- The client decides at construction whether the client's gate is locked, using `cpt-frontx-telemetry-algo-consent-source-lock`. The gate reads the lock before every read of the effective state, ahead of the steps of `cpt-frontx-telemetry-algo-consent-gate-effective-state`.
- In a client that is not locked, start runs the tab-sync lifecycle's channel open, `inst-lc-open` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle`, and then the read at start, `cpt-frontx-telemetry-algo-consent-source-start-read`, before `cpt-frontx-telemetry-algo-consent-gate-start-pass`. The read gives the result to the gate as the gate's set state, replacing any state set before start. The start pass then gives the identifier store the first mode and every connector the effective state once. The plugins' set-up and the first session read come later in start, so the set-up and that session read meet the state read here.
- Tab sync hands the client each consent message from another tab, at `inst-ap-consent` of `cpt-frontx-telemetry-algo-tab-sync-apply`, through the client's entry for a consent hand-off. This feature defines that entry as `cpt-frontx-telemetry-algo-consent-source-message-read`: the entry reads the source and applies the result through `cpt-frontx-telemetry-algo-consent-gate-consent-change`, as a state the client applies from the consent source, and the entry has `cpt-frontx-telemetry-algo-consent-source-reread` read the source again later. Step `inst-chg-announce` of that algorithm skips such a state, so the state is not announced again. Step `inst-chg-tell-store` tells the identifier store the effective state, so the identifiers follow as for any consent change.
- In a locked client, the rules of `cpt-frontx-telemetry-algo-consent-source-lock` apply on top of `cpt-frontx-telemetry-flow-tab-sync-lifecycle`, `cpt-frontx-telemetry-algo-tab-sync-announce` and `cpt-frontx-telemetry-algo-consent-gate-start-pass`: start skips the channel open and the pending-announcement step, tab sync drops every announcement the gate asks for, and the start pass shows no hint notice.

Why the read at start comes after the channel opens. In a tab that reads the source at start, a change another tab makes before the channel opens is visible in what the read returns, apart from the limit below, and a change made after the channel opens arrives as a consent message once start has returned. The application stores the answer before calling `setConsent`, but a message can still arrive before the write behind the message is visible in the receiving tab.

Why the client reads the source again after a consent message. `localStorage` shows a write to another browser process a moment after the write is made, and a broadcast message does not wait for the write. The read made when the message arrives can therefore return the earlier answer, most often when the writing tab made a large write just before. So the client reads the source again 100 milliseconds and 1 second after the latest consent message, and applies an answer that differs from the last one the client read. The client does not listen for the browser's `storage` event, because the package does not know where the application keeps the answer.

Why the read at start runs also after a `setConsent` call before start. A state set before start can be stale: another tab can store a different answer before this tab's channel opens, and no message arrives for that change. The read at start sees that answer, so the read's result replaces the state set before start. The call is still handled by the consent gate when the call is made: an identity given before start is kept or dropped by the call, and the call's announcement is posted after the start pass.

Why a failing read counts as denied, also when `unsetCountsAsGranted` is on. A failing source then never ends in a grant. The read gives denied, not unknown, so the option that turns unknown into granted does not apply to a failing source. A source that returns `'unknown'` does not fail: with that option on, the effective state is granted.

Why a client with application connectors and no source is locked. Such a client could only run on the state the application sets in its own tab. Another tab could not read that state, so the tabs would disagree. The lock keeps every such tab denied, so no tab passes records under an answer the other tabs cannot read.

What can throw. A read never throws into the read's caller: a throw from the source is caught, counts as denied and is logged. A throw from the consent gate while taking the result at start is not caught by this feature. That throw reaches the caller of `start()` as a throw from the start pass does, and tab sync drops the pending announcements, as `inst-lc-start-pass-threw` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle` defines. A throw from the gate while applying the result of a read on a consent message reaches tab sync, which logs the throw, as `inst-ap-failed` of `cpt-frontx-telemetry-algo-tab-sync-apply` defines.

What the source does while it runs. The client calls the source synchronously, so the source can call the client:
- A consent call the source makes while the source runs is applied when the call is made, as any `setConsent` call is. The source's own result is applied after that call, as the later answer. On a consent message tab sync is applying, so such a call is not announced.
- At start the source runs before the consent start pass, when no connector has been told a state. A `setConsent`, `identify` or `resetIdentity` call the source makes then is handled as a call made before start, as the consent-gate feature defines for one: nothing reaches a connector at the call, the start pass tells every connector the state once and handles the identity kept, and the call's announcement is posted after the start pass.
- A destroy the source makes while the source runs ends the read without effect: the source's result is not applied.
- A record the source makes while the source runs at start is kept from connectors, as a record made before start is, whatever state was set before start. Dispatch is open by then, but the consent start pass has not begun, so connectors have not been told a state and the state set before start is about to be replaced. The record is not held either, so a later grant does not pass that record. A record the source makes while the source runs on a consent message follows the consent gate's rules under the state before the read.

Limits, each with its consequence. The limits are stated here and not removed by this feature:
- An answer that becomes visible more than 1 second after the message. The client reads nothing after the last of the two later reads, so the tab keeps the earlier state until the next consent message, the tab's own next `setConsent` or the tab's next page load.
- A change made in another tab a moment before this tab's channel opens, whose write is not visible yet when start reads the source. No message arrives for that change, and the read at start is not repeated, so the tab keeps the earlier answer until the next message, the tab's own next `setConsent` or the tab's next page load.
- Two changes made close together can reach another tab as one. A tab reads the answer as the answer is at the moment of the read. After a denial and an immediate grant in one tab, another tab can read granted on both messages and never apply the denial.
- No `BroadcastChannel`. A tab in an environment without `BroadcastChannel` reads the source at start only. A change made in another tab does not reach that tab, and a change made in that tab stays in that tab, as the tab-sync feature's limit says.
- A locked client's identity reset reaches no other tab, and a locked client hears none.
- A source that returns an answer the application did not store. The client trusts the source. The client cannot tell a stale or wrong answer from a right one.

Out of scope, each owned by its own feature:
- The consent gate's hold and release rules, the start pass and the consent change. The consent-gate feature defines these rules; this feature gives the gate a state and the lock.
- Identifier storage modes. The identifier-storage feature defines how the store follows the effective state.
- The tab channel itself: the channel's name, opening, announcing, message check, receipt and close. The tab-sync feature defines these parts; a consent message reaches this feature at the hand-off to the client.
- The catalog version.
- The event naming convention.
- The flow sequence number.
- Error kinds.

Not applicable to this feature:
- Authentication, authorization and audit: the source returns a consent state and nothing else. No credential passes through the source, and nothing is audited.
- User interface and accessibility: the feature has no user interface. Asking the end user and storing the answer are the application's.
- Rollout and rollback: the configuration type requires the source with application connectors, and a client without application connectors does not read the source, so there is nothing to switch on in stages.
- Sending: nothing leaves the browser because of a read.
- Persistence: the client stores nothing for this feature. The application stores the answer where every tab can read it.
- Performance: a read is one synchronous call and one value check. A read runs once at start, once per consent message, and twice more after the latest message. The two later reads are the client's only timers for consent, and the client polls nothing.
- Compliance: the source returns only a consent state. A failing source counts as denied, so a failure never sends what the user did not allow.

### 1.2 Purpose

Realizes the part of the consent requirement that keeps one answer across page loads and tabs. The client starts under the answer the application stored, and a change in one tab takes effect in the others through the stored answer, not through the message. A source that fails never ends in a grant. A client with application connectors and no source passes its connectors the denied state once at start, and after that no record, no identity change and no consent change.

The read at start sits in the client's start after `inst-lc-open` and before `cpt-frontx-telemetry-algo-consent-gate-start-pass`, at the place `inst-lc-start-pass` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle` names for that read. The read on a consent message is the client's entry that `inst-ap-consent` of `cpt-frontx-telemetry-algo-tab-sync-apply` calls.

**Requirements**: `cpt-frontx-telemetry-fr-consent-gate`

**Principles**: `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-recording-never-fails-caller`

**Components**: `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-tab-sync`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-application-developer` | Supplies the consent source with the connectors, stores the end user's answer where every tab reads it, and stores that answer before calling `setConsent` |
| `cpt-frontx-telemetry-actor-end-user` | Answers consent in one tab and expects the answer in every open tab and on the next page load |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client of each tab, so the only read of the source in each tab |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives records only under the state the source gives, and none from a locked client |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md), the client component's start, the tab sync component, the consent options interface and the consent state in the domain model
- **Dependencies**: The consent-gate feature: that feature's consent change applies a state read from the source and skips the announce step for that state, and that feature's start pass passes the state read at start. This feature adds the lock, which the gate's effective-state read and start-pass hint follow. The tab-sync feature: the tab channel opens before the read at start, and tab sync hands each consent message to the client. This feature adds that a locked client skips the channel open and the pending-announcement step and drops every announcement. The identifier-storage feature: the identifier store follows the effective state that a read sets. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

### Application Starts A Client With A Consent Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-source-start`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- A returning user granted on an earlier visit. The application creates the client with connectors and a source that returns `'granted'`, and starts the client. The client reads the source after the channel opens, and the start pass starts the gate granted. The identifier store takes browser storage as the store's first mode, so the stored identifiers stay, and connectors learn granted once.
- A first visit. The source returns `'unknown'`. The client starts unknown, records wait in the hold, and the stored keys are removed.
- The source returns `'unknown'` and `unsetCountsAsGranted` is on. The effective state is granted: the stored identifiers stay and connectors learn granted once.
- The application calls `setConsent('granted')` before start and the source returns `'denied'`, because another tab stored a denial. The client reads the source at start and starts denied: the read replaces the state set before start, connectors learn denied once, and the stored identifiers are removed.
- The environment has no `BroadcastChannel`. Tab sync cannot open the channel, and the client still reads the source at start.

**Error Scenarios**:
- The source throws, or returns anything but a consent state: the read is logged through the shipped logger, the client starts denied, and `start()` returns normally. This holds also with `unsetCountsAsGranted` on.
- The source returns a promise: the promise counts as denied and is logged, and a later rejection of that promise is handled, so that rejection is not an unhandled rejection.
- The source calls `setConsent` while the source runs: that call is applied when made, and the source's result is applied after that call. No connector is told the state that call set.
- The source calls `identify` or `resetIdentity` while the source runs: the gate keeps or clears the identity as for a call before start, and the start pass handles that identity under the state the source returned.
- The source destroys the client while the source runs: the source's result is not applied, and start returns.
- The source records an event while the source runs: the record reaches no connector and is not held, also when the application called `setConsent('granted')` before start.
- The consent gate throws while taking the result: the throw reaches the caller of `start()` as a throw from the start pass does.
- The start guards return early, for a missing `window`, a second start or a start after destroy: the source is not read.

**Steps**:
1. [x] - `p1` - Developer creates the client with at least one application connector and supplies the consent source in the consent options - `inst-st-create`
2. [x] - `p1` - Developer may call `setConsent` before start; the gate handles the call as the consent-gate feature defines, and the read at start replaces the state the call set - `inst-st-before-start`
3. [x] - `p1` - Developer starts the client; after dispatch opens, the tab-sync lifecycle opens the channel at `inst-lc-open` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle` - `inst-st-open`
4. [x] - `p1` - The client reads the source and gives the result to the gate, replacing any state set before start, using `cpt-frontx-telemetry-algo-consent-source-start-read` - `inst-st-read`
5. [x] - `p1` - The consent gate's start pass gives the identifier store the store's first mode and every connector the effective state once, using `cpt-frontx-telemetry-algo-consent-gate-start-pass` - `inst-st-start-pass`
6. [x] - `p1` - Start goes on: tab sync posts the pending announcements, then the plugins are set up and the session is first read, under the state read at step `inst-st-read` - `inst-st-go-on`
7. [x] - `p1` - **RETURN** the client from `start()`; a failing read throws nothing - `inst-st-return`

### Consent Changes In Another Tab

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-source-other-tab`

**Actor**: `cpt-frontx-telemetry-actor-end-user`

**Realizes**: `cpt-frontx-telemetry-seq-connector-delivery-under-consent`

**Success Scenarios**:
- Two started tabs have clients with connectors and sources that read one stored answer. The end user denies consent in the first tab. The application stores denied and calls `setConsent('denied')`. The first tab announces a consent message. The second tab's client reads the client's source, gets denied and applies that state: connectors receive the consent change, the hold is emptied, and the stored keys are removed. The second tab announces nothing.
- The end user grants in the first tab. The second tab reads granted, the second tab's connectors receive the consent change and what the gate held, and the second tab's identifier store takes over the identifiers the first tab stored.
- The application stores `'unknown'` in the first tab, and the second tab has `unsetCountsAsGranted` on. The second tab reads unknown, the second tab's effective state is granted, the second tab keeps its identifiers, and the second tab's connectors learn granted when the effective state was another.
- The second tab already has the effective state the source gives. The second tab reads the source, the second tab's identifier store is told the state again, and the second tab's connectors receive nothing.

**Error Scenarios**:
- The message arrives before the first tab's write is visible in the second tab: the read returns the earlier answer and nothing changes there. A later read returns the new answer, and the second tab applies that answer as the read on the message would have, without announcing the change.
- The second tab's source throws, or returns anything but a consent state: the read is logged, and the second tab applies denied, also with `unsetCountsAsGranted` on.
- The first tab denies and grants again at once: the second tab can read granted for both messages and never apply the denial, as section 1.1 states.
- The second tab is in an environment without `BroadcastChannel`, or is destroyed: no message reaches the second tab's client, and nothing is read.
- The gate throws while applying the result: tab sync logs the throw.

**Steps**:
1. [x] - `p1` - Application stores the end user's answer where every tab reads it, then calls `setConsent(state)` in the first tab - `inst-ot-store-then-call`
2. [x] - `p1` - The first tab's consent gate applies the change and has tab sync announce a consent message, as `cpt-frontx-telemetry-algo-consent-gate-consent-change` defines - `inst-ot-announce`
3. [x] - `p1` - In a later task, the second tab's tab sync receives the message and hands the message to the second tab's client, as `cpt-frontx-telemetry-algo-tab-sync-apply` defines - `inst-ot-hand-off`
4. [x] - `p1` - The second tab's client reads the client's source and applies the result without announcing the change, using `cpt-frontx-telemetry-algo-consent-source-message-read`, and reads the source again later for an answer that was not visible yet, using `cpt-frontx-telemetry-algo-consent-source-reread` - `inst-ot-read`
5. [x] - `p1` - The second tab's identifier store follows the effective state, as for any consent change, using `cpt-frontx-telemetry-algo-identifier-storage-consent-state` - `inst-ot-store-follows`
6. [x] - `p1` - **RETURN** nothing to the application in either tab - `inst-ot-return`

### Application Supplies Connectors Without A Consent Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-consent-source-missing`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Success Scenarios**:
- An application builds a client with connectors outside the configuration type, for example from untyped code, and supplies no source. The gate is locked. At start the development build shows the lock notice and no other development notice about consent. Connectors receive the denied state once from the start pass, and after that no record, no identity change and no consent change, also after `setConsent('granted')`. Tab sync opens no channel.
- An application builds a client without application connectors and no source: nothing in this feature applies to that client.

**Error Scenarios**:
- The production build: the same lock, and no notice.
- The application resets the user in the locked client: the identity is cleared and the pair is replaced in memory in that tab only; tab sync drops the announcement, so no other tab hears of the reset.
- The application destroys the locked client, before or after start: tab sync closes without ever having constructed a channel, and nothing is read.

**Steps**:
1. [x] - `p1` - Developer creates the client with at least one application connector and no consent source; the gate is locked, using `cpt-frontx-telemetry-algo-consent-source-lock` - `inst-ms-create`
2. [x] - `p1` - Developer starts the client; start skips the channel open, shows the lock notice once in the development build, and reads nothing - `inst-ms-start`
3. [x] - `p1` - The start pass passes the effective state denied to every connector once and shows no hint notice, as `cpt-frontx-telemetry-algo-consent-gate-start-pass` defines with the lock on top - `inst-ms-start-pass`
4. [x] - `p1` - Application calls `setConsent` with any state; the effective state stays denied, so connectors receive nothing, as step `inst-chg-check-same` of `cpt-frontx-telemetry-algo-consent-gate-consent-change` defines - `inst-ms-set-consent`
5. [x] - `p1` - **RETURN** nothing more; the lock lasts for the client's life - `inst-ms-return`

## 3. Processes / Business Logic (CDSL)

### Reading The Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-read`

The read at start and the read on a consent message both call this algorithm. This algorithm is the only place the client calls the source, and never throws into its caller.

**Input**: The consent source

**Output**: A consent state: the one the source returned, or denied; or no result, when the client was destroyed while the source ran

**Steps**:
1. [x] - `p1` - **TRY** call the source with no argument. A consent call the source makes while the source runs is applied when the call is made, as any `setConsent` call is - `inst-rd-call`
2. [x] - `p1` - **CATCH** a throw: log through the shipped logger that the consent source threw and consent counts as denied, and take denied as the result - `inst-rd-threw`
3. [x] - `p1` - **IF** the source returned a promise, attach a rejection handler to the promise that does nothing more, so a later rejection is not an unhandled rejection. The client does not wait for the promise. A value whose `then` throws, when `then` is read or called, gets no handler and the read goes on - `inst-rd-promise`
4. [x] - `p1` - **IF** the client was destroyed while the source ran, **RETURN** no result, whether the source returned or threw; nothing is applied - `inst-rd-destroyed`
5. [x] - `p1` - **IF** the source returned a value that is not exactly `'unknown'`, `'granted'` or `'denied'`, log through the shipped logger that the consent source returned an invalid value and consent counts as denied, and take denied as the result - `inst-rd-invalid`
6. [x] - `p1` - **RETURN** the result: the value the source returned, or denied. The caller applies the result after any consent call the source made, so the result is the later answer - `inst-rd-return`

### The Read At Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-start-read`

The client's start calls this algorithm in a client with application connectors whose gate is not locked. This algorithm begins after `inst-lc-open` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle` and runs at the place `inst-lc-start-pass` of that flow names, before `cpt-frontx-telemetry-algo-consent-gate-start-pass`. This algorithm runs also when tab sync could not open the channel. The plugins' set-up and the first session read come later in start. The shipped start guards return before this point for a missing `window`, a second start and a start after destroy. A locked client and a client without application connectors do not call this algorithm.

**Input**: A client with application connectors and a consent source, whose dispatch and channel open have run

**Output**: The gate's set state, which replaces any state set before start, or nothing when the source destroyed the client

**Steps**:
1. [x] - `p1` - Until start reaches the consent start pass, keep every record from connectors and out of the hold, as a record made before start is. Only the source can make a record here, while the source runs at the next step - `inst-sr-keep-records`
2. [x] - `p1` - Until start reaches the consent start pass, have the gate handle a `setConsent`, `identify` or `resetIdentity` call as one made before start, so nothing reaches a connector at the call - `inst-sr-calls-before-start`
3. [x] - `p1` - Read the source, using `cpt-frontx-telemetry-algo-consent-source-read` - `inst-sr-read`
4. [x] - `p1` - **IF** the read gave no result, because the source destroyed the client, **RETURN** nothing; start returns as for a destroy during start - `inst-sr-destroyed`
5. [x] - `p1` - Give the result to the gate as the gate's set state, replacing any state set before start. A result that changes the effective state to denied raises the re-grant marker, `inst-rm-raise` of `cpt-frontx-telemetry-state-consent-gate-regrant-marker`, as a denial set through `setConsent` does, and is told to the client as a denial, as `inst-chg-denial` of `cpt-frontx-telemetry-algo-consent-gate-consent-change` does. Nothing reaches a connector, the identifier store or tab sync at this step, and nothing is announced: the start pass that follows tells the store and every connector the effective state once. A throw from the gate here is not caught by this feature and reaches the caller of `start()` as a throw from the start pass does - `inst-sr-give-gate`
6. [x] - `p1` - **RETURN** nothing; start goes on to `cpt-frontx-telemetry-algo-consent-gate-start-pass` - `inst-sr-return`

### The Read On A Consent Message

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-message-read`

This is the client's entry for a consent hand-off, which step `inst-ap-consent` of `cpt-frontx-telemetry-algo-tab-sync-apply` calls once per consent message tab sync receives. Tab sync's receipt check, `inst-rc-check-closed` of `cpt-frontx-telemetry-algo-tab-sync-receive`, already returns for a destroyed client, so this algorithm never runs after destroy. Tab sync is applying while this algorithm runs, so a call a connector handler or the source makes meanwhile is not announced. A browser delivers a message in a later task, so no gate operation is running when this algorithm starts. A locked client opens no channel, so this algorithm is never called in a locked client.

**Input**: A consent message from another tab, which carries no state

**Output**: The source's answer applied through the gate, not announced

**Steps**:
1. [x] - `p1` - Read the source, using `cpt-frontx-telemetry-algo-consent-source-read` - `inst-mr-read`
2. [x] - `p1` - **IF** the read gave no result, because the source destroyed the client, **RETURN** nothing - `inst-mr-destroyed`
3. [x] - `p1` - Ask for the later reads, using `cpt-frontx-telemetry-algo-consent-source-reread`, before the result is applied, so a destroy a connector handler makes in the next step cancels the later reads - `inst-mr-later`
4. [x] - `p1` - Apply the result through the gate's entry for a consent change, as a `setConsent` call does, as a state the client applies from the consent source, using `cpt-frontx-telemetry-algo-consent-gate-consent-change`. The store is told the effective state, step `inst-chg-announce` is skipped, and connectors receive the change only when the effective state changes - `inst-mr-apply`
5. [x] - `p1` - **RETURN** nothing. A throw from the gate reaches tab sync, which logs the throw, as step `inst-ap-failed` of `cpt-frontx-telemetry-algo-tab-sync-apply` defines - `inst-mr-return`

### The Later Reads After A Consent Message

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-reread`

The read on a consent message calls this algorithm. Each later read runs in a separate task, so no gate operation is running then. A later read runs through tab sync's entry for a change applied later, `cpt-frontx-telemetry-algo-tab-sync-apply`, so tab sync is applying meanwhile: a call the source or a connector handler makes during a later read is not announced, and the tabs cannot answer one another in a loop.

**Input**: The answer the read on the message gave

**Output**: An answer that became visible later applied through the gate, not announced; or nothing

**Steps**:
1. [x] - `p1` - Cancel the later reads an earlier message asked for, then set two timers, 100 milliseconds and 1 second from this message, so there are never more than two - `inst-rr-schedule`
2. [x] - `p1` - When a timer runs, read the source, using `cpt-frontx-telemetry-algo-consent-source-read` - `inst-rr-read`
3. [x] - `p1` - **IF** the read gave no result, or gave the same answer as the last read, **RETURN** nothing; neither the gate nor the identifier store is told. The comparison is with the last answer read and not with the state set, so a change a connector handler made in this tab alone stands - `inst-rr-unchanged`
4. [x] - `p1` - Apply the answer through the gate's entry for a consent change, as `inst-mr-apply` of `cpt-frontx-telemetry-algo-consent-source-message-read` does. A throw from the gate is logged by tab sync - `inst-rr-apply`
5. [x] - `p1` - At destroy, cancel the timers that have not run, so the source is not read again - `inst-rr-cancel`

### The Locked Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-consent-source-lock`

The client calls this algorithm at construction, before the client builds tab sync and the consent gate, so both are built knowing whether the gate is locked. This algorithm decides whether the gate is locked, and the rules of the lock then apply for the client's life. The rules apply on top of `cpt-frontx-telemetry-algo-consent-gate-effective-state`, `cpt-frontx-telemetry-algo-consent-gate-start-pass`, `cpt-frontx-telemetry-flow-tab-sync-lifecycle` and `cpt-frontx-telemetry-algo-tab-sync-announce`.

**Input**: The connectors and the consent options supplied at construction

**Output**: The gate locked or not, for the client's life

**Steps**:
1. [x] - `p1` - **IF** the client has no application connector, **RETURN** not locked; a source supplied anyway is never read - `inst-lk-no-connectors`
2. [x] - `p1` - **IF** the consent options carry a consent source, **RETURN** not locked - `inst-lk-has-source`
3. [x] - `p1` - Lock the gate. Every read of the effective state gives denied before the steps of `cpt-frontx-telemetry-algo-consent-gate-effective-state` run, whatever state is set and whatever `unsetCountsAsGranted` says. The gate applies the gate's rules as for denied: records and identities are dropped, the hold stays empty, `setConsent` never changes the effective state, and the identifier store stays in memory with the stored keys removed - `inst-lk-lock`
4. [x] - `p1` - Have tab sync drop every announcement the gate asks for, instead of keeping the announcement pending or posting the announcement - `inst-lk-drop-announcements`
5. [x] - `p1` - At start, skip the channel open, `inst-lc-open` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle`, and the pending-announcement step, `inst-lc-post-pending`. Tab sync stays not started until destroy closes tab sync, so tab sync constructs no channel, posts nothing, receives nothing and shows no notice. The source read at start is not run - `inst-lk-skip-channel`
6. [x] - `p1` - At start, before the start pass, **IF** the build is the development build, show the lock notice once - `inst-lk-notice`
7. [x] - `p1` - In the start pass, skip the hint notice of `inst-sp-check-hint` and `inst-sp-hint-notice` of `cpt-frontx-telemetry-algo-consent-gate-start-pass`, so the lock notice is the only development notice about consent. The start pass still passes every connector the denied state once - `inst-lk-no-hint`
8. [x] - `p1` - **RETURN** locked - `inst-lk-return`

## 4. States (CDSL)

### Consent Source Use State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-consent-source-use`

**States**: unread, read at start, locked, destroyed

**Initial State**: locked for a client with application connectors and no consent source; unread for a client with application connectors and a source

A client without application connectors has no such state: such a client never reads a source. Destroyed is terminal. Locked lasts until destroy. A valid `setConsent` call before start leaves the machine unread: the read at start replaces the state the call set. A read on a consent message happens in read at start and does not change the state. The client is single-use, so no state returns to unread.

**Transitions**:
1. [x] - `p1` - **FROM** unread **TO** read at start **WHEN** start reaches the read after the channel open; the result, or denied for a failing read, becomes the gate's set state, replacing any state set before start - `inst-us-read`
2. [x] - `p1` - **FROM** read at start **TO** read at start **WHEN** a consent message from another tab is handed to the client; the source is read, and read again later, and each new answer is applied without announcing the change - `inst-us-message`
3. [x] - `p1` - **FROM** locked **TO** locked **WHEN** the application calls `setConsent`, starts the client or resets the user; the effective state stays denied and no channel opens - `inst-us-locked`
4. [x] - `p1` - **FROM** unread, read at start or locked **TO** destroyed **WHEN** destroy runs, also when the source makes the destroy call while the source runs; nothing is read or applied afterwards - `inst-us-destroyed`

## 5. Definitions of Done

Unit tests use the stand-ins from the package's test helpers that the tab-sync feature describes: the browser-storage stand-in and the `BroadcastChannel` stand-in that links several clients on one browser-storage stand-in, with held delivery. A test source is a function that reads one shared stored answer, which the test writes before each `setConsent` call, as an application does. A test helper that builds a client with application connectors supplies a consent source.

### The Consent Source Option

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-option`

The consent options **MUST** carry the consent source beside `unsetCountsAsGranted` and `holdWhileUnknown`. The configuration type **MUST** reject a configuration that supplies application connectors and no source, and **MUST** accept one that supplies no application connector and no source. A client without application connectors **MUST NOT** read a source the application gives.

**Verification**: Type tests in the package's consent type test file assert that a configuration with a connector and no source fails to type-check, that one with a connector and a source type-checks, and that one with no connector and no source type-checks. A unit test builds a client without application connectors and with a source that counts its calls, starts the client, records and calls `setConsent`, and asserts no call of the source and records equal to those of the same run without a source.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-lock`

**Touches**:
- Entities: `Consent state`, `TelemetryConsentState`

### The Read At Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-start-read`

In a client with application connectors and a source, start **MUST** read the source once, after the channel open and before the consent gate's start pass, the plugins' set-up and the first session read, also when the application called `setConsent` before start, and the result **MUST** replace the state that call set. Start **MUST** read the source also when tab sync could not open the channel. The result **MUST** become the gate's set state with nothing passed to connectors at the read, so every connector learns the effective state once, from the start pass. A returning user whose source returns granted, or unknown with `unsetCountsAsGranted` on, **MUST** keep the stored identifiers. A result that changes the effective state to denied **MUST** raise the re-grant marker, so records passed after a later grant carry no user fields until the gate has passed an identity again. A throw from the gate while taking the result **MUST** reach the caller of `start()`.

**Verification**: A unit test gives the channel stand-in, the browser-storage stand-in, the source and a connector's consent handler one call log, starts a client, and asserts the order: the channel is constructed and listened to, the source is called, the first storage call, then the consent handler. A test starts a client whose source returns granted on storage that holds a valid session and a device identifier, and asserts that the client's first record carries both and that the connector's consent handler was called once, with granted. The same test with the source returning unknown and `unsetCountsAsGranted` on asserts the same. Tests with the source returning unknown and the option off, and returning denied, assert the hold and the removal of both keys. A test calls `setConsent('granted')` before start with a source that returns denied, and asserts the source was read once at start, the connector's consent handler was called once, with denied, and the stored identifiers were removed. A test calls `setConsent('denied')` before start with a source that returns granted on storage that holds a valid session and a device identifier, and asserts the client starts granted and keeps both. A test calls `setConsent` with an invalid value before start and asserts the source is read. A test removes the channel stand-in from the environment and asserts the source is read at start and the source's result applied. Tests with a source that returns denied, or throws, call `identify` before or after start, then grant and record an event, and assert the connector's record carries no `context_user_id`; an `identify` after the grant is passed and the next record carries that identity. A test makes the gate throw while taking the result and asserts that `start()` throws that error and that tab sync posts nothing. A test destroys a client that has a source and was never started, and asserts no source call and no channel construction.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-read`
- `cpt-frontx-telemetry-flow-consent-source-start`
- `cpt-frontx-telemetry-state-consent-source-use`

**Touches**:
- Entities: `Consent state`, `Identifier storage mode`, `Session`

### A Failing Source Counts As Denied

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-failing`

A source that throws, or returns anything but a consent state, **MUST** count as denied and **MUST** be logged through the shipped logger, at start and on every read on a consent message, also when `unsetCountsAsGranted` is on. A read **MUST NOT** throw into `start()` or into tab sync's delivery. A promise the source returns **MUST** get a rejection handler, so a later rejection of that promise is not unhandled. A value whose `then` throws when `then` is read **MUST** count as denied too.

**Verification**: Unit tests run each of these sources at start and on a consent message, once with `unsetCountsAsGranted` off and once on: a source that throws, and sources that return `undefined`, `'yes'`, an object, a promise that resolves to granted and a promise that rejects. At start the tests assert that `start()` returns, one logger call, a connector consent handler called once with denied, and both keys removed. On a message the tests link two started clients, grant in the first with the second's source failing, deliver, and assert one logger call in the second, the second client's connector's consent change to denied where the second client's state was another, the second client's keys removed and no post from the second. For the rejecting promise the tests flush the microtask queue and assert that no unhandled rejection was reported. A unit test reads a source whose object has a `then` that throws when read, and asserts denied and one logger call.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-read`
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-message-read`

**Touches**:
- Entities: `Consent state`, `TelemetryConsentState`

### Calls The Source Makes While It Runs

- [x] `p2` - **ID**: `cpt-frontx-telemetry-dod-consent-source-reentry`

A consent call the source makes while the source runs **MUST** be applied when the call is made, and the source's own result **MUST** be applied after that call, as the later answer. A destroy the source makes while the source runs **MUST** leave the source's result unapplied. A record the source makes while the source runs at start **MUST NOT** reach a connector and **MUST NOT** be held, whatever state was set before start. A `setConsent`, `identify` or `resetIdentity` call the source makes while the source runs at start **MUST** reach no connector at the call: every connector **MUST** learn the state once, from the start pass, and an identity only after that state and only under a grant.

**Verification**: A unit test gives a client a source that calls `setConsent('denied')` and returns granted, starts the client, and asserts the client ends granted. The same source on a consent message ends granted, and the receiving client posts nothing. A test gives a client a source that calls `destroy()` and returns granted, starts the client, and asserts no connector consent handler call after the destroy, no page-lifecycle listener installed and no throw from `start()`. The same source on a consent message leads to no connector call and no browser-storage call after the destroy. Two more tests use a source that calls `destroy()` and then throws, and one that calls `destroy()` and returns a promise that rejects; the two tests assert that nothing is applied after the destroy and that no unhandled rejection is reported. A test identifies a user and calls `setConsent('granted')` before start, with a source that records an event and returns denied, unknown or granted in turn. The test asserts that the connector's first call is the consent state from the start pass, that the record never reaches the connector, and that a later grant does not pass that record. A test with no state set before start and a source that records and returns unknown asserts the same after a grant. A test has the source record on a consent message that brings a grant and asserts the connector receives the record. A test identifies a user and calls `setConsent('granted')` before start, with a source that identifies another user and returns denied, unknown or granted in turn; the test asserts one consent call, with the source's answer, and an identity call only under granted, after the consent call and with the later user. A test with a source that resets the user asserts that the earlier user never reaches the connector and that no identity call comes before the consent call. A test with a source that calls `setConsent('granted')` and returns denied asserts one consent call, with denied, and no record.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-read`
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-message-read`

**Touches**:
- Entities: `Consent state`

### No Consent Source Locks The Gate

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-missing`

A client with application connectors and no consent source **MUST** have an effective consent state of denied whatever the application sets. That client's connectors **MUST** receive the denied state once from the start pass, and after that no record, no identity change and no consent change. The development build **MUST** show the lock notice once and no other development notice about consent, and the production build none. Tab sync **MUST NOT** construct a channel or post anything, and **MUST** drop every announcement the gate asks for. A client without application connectors **MUST** be unaffected.

**Verification**: A unit test builds a development-build client with a connector that has a record handler and no source, with the channel stand-in present, starts the client, records, calls `identify`, `setConsent('granted')` and `resetIdentity()`, and records again. The test asserts the connector's consent handler was called once, with denied, and that the connector's record and identity handlers were never called. The test asserts that the dev inspector showed exactly one consent notice, the lock notice, and no start-pass hint, that the channel stand-in saw no construction and no post, and that the storage stand-in holds neither key. A test calls `setConsent` and `resetIdentity()` before start in such a client and asserts no post after start. The same tests in the production build assert no notice. A test destroys a locked client after start, and another destroys one that was never started, and each asserts no channel construction, no close on the stand-in, no source read and no throw. A test builds a client with only the collector and no source, and asserts no source read and that the collector's queue and post equal those of the same client built with a source.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-lock`
- `cpt-frontx-telemetry-flow-consent-source-missing`
- `cpt-frontx-telemetry-state-consent-source-use`

**Touches**:
- Entities: `Consent state`, `Record`, `Tab message`

### A Change In One Tab Takes Effect In The Others

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-other-tab`

On each consent message from another tab, the client **MUST** read the client's source once when the message arrives and apply the result through the consent gate, and **MUST NOT** announce the change. The identifier store **MUST** follow the result as for any consent change. A message **MUST NOT** carry the state the client applies.

**Verification**: Unit tests link two started clients with sources that read one shared stored answer. The tests store granted and grant in the first, deliver, and assert one source call in the second, the second client's connector's consent change to granted followed by what the second client's gate held, the second client's next record carrying the first client's stored session and device identifier, and no post from the second. The tests store denied and deny in the first, deliver, and assert the second's consent change to denied and both keys removed. A test with the second client denied and `unsetCountsAsGranted` on stores unknown and calls `setConsent('unknown')` in the first, delivers, and asserts the second's connector receives a consent change to granted and the second's identifiers are written to browser storage. A test delivers three consent messages and asserts three source calls. A test posts a forged consent message from the test's own instance with the stored answer unchanged and asserts a source call in each client and no connector call. A test denies and grants at once in the first client, delivers both messages, and asserts the second reads granted twice and never passes denied, as the limit in section 1.1 says.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-message-read`
- `cpt-frontx-telemetry-flow-consent-source-other-tab`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Tab message`, `Consent state`, `Identifier storage mode`

### An Answer Visible After The Message Is Applied

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-reread`

After a consent message, the client **MUST** read the client's source again after 100 milliseconds and after 1 second, counted from the latest message, and **MUST** apply an answer that differs from the last one the client read, a denial and a grant alike, as the read on the message applies an answer. An answer that is the same **MUST** reach neither a connector nor the identifier store. The later reads **MUST NOT** announce anything, also when a connector handler calls `setConsent` or `resetIdentity()` during one, and **MUST** ask for no further read. A destroy **MUST** cancel the later reads, and the source **MUST NOT** be read after the destroy.

**Verification**: Unit tests with fake timers, in `src/__tests__/consentReread.test.ts`, link two started clients whose sources can show different answers. The tests announce a denial, and in another test a grant, while the second client's source still returns the earlier answer, show the new answer before the first or the second later read, and assert one consent change, the keys removed or the held record passed once, and no post. With the answer unchanged the tests assert two more source calls in total, no connector call and no storage call. A test sends more messages before the timers run and asserts two later reads. A test destroys the client before the timers run, and another has the source destroy the client, and each asserts no further source call. The browser test `e2e/consent-change.spec.ts` opens two tabs of one context, makes a write of 1,000,000 characters to `localStorage` right before a denial, and in another test before a grant, and asserts the other tab applies the change.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-reread`
- `cpt-frontx-telemetry-flow-consent-source-other-tab`

**Touches**:
- Entities: `Tab message`, `Consent state`

### The Ordering Test Covers The Source

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-ordering`

The tab-sync ordering test **MUST** run every client with a consent source that reads one shared stored answer, and **MUST** check that a consent change in one tab takes effect in the others, besides the three promises the tab-sync feature states in `cpt-frontx-telemetry-dod-tab-sync-ordering`.

**Verification**: The test in `src/__tests__/tabSyncOrdering.test.ts` gives every client, including a client created again in a destroyed tab as a page load, a source that reads one shared stored answer. Each `setConsent` event first writes the call's state to that answer. Every part of the test, exhaustive, targeted and random walk, keeps the existing sequences, settings and timeouts. With sources, the third promise reads: a forged or malformed message never sets a tab's effective state to anything but the one the tab's source gives when the tab reads that source, and a malformed message leads to no connector call and no browser-storage call. Besides the three promises, the test checks after every delivery of a consent message, posted by a tab or forged, that the receiving tab's effective state is the one the shared answer gives under that tab's options, and after every start that the tab starts under that answer, also when the tab called `setConsent` before start. A broken check fails the test and prints the ordering.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-start-read`
- `cpt-frontx-telemetry-algo-consent-source-message-read`
- `cpt-frontx-telemetry-flow-consent-source-other-tab`

**Touches**:
- Entities: `Tab message`, `Consent state`, `Session`

### Test Helpers Supply A Source

- [x] `p2` - **ID**: `cpt-frontx-telemetry-dod-consent-source-helpers`

A test helper or test that builds a client with application connectors **MUST** supply a consent source, unless the helper or test covers a locked client. Tests that link clients through the channel stand-in **MUST** give those clients sources that read one shared stored answer.

**Verification**: A search of the package's tests finds no client built with application connectors and without a consent source, except the tests of `cpt-frontx-telemetry-dod-consent-source-missing` and the type test that rejects such a configuration. The package's test run passes in full.

**Implements**:
- `cpt-frontx-telemetry-algo-consent-source-lock`

**Touches**:
- Entities: `Consent state`

### The Package's Tests And Artifact Checks Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-consent-source-checks-pass`

The package's checks **MUST** keep passing, and `cfs validate` **MUST** report no error.

**Verification**: The package's type check, lint and test run pass in full, and `cfs validate` reports 0 errors.

**Touches**:
- Entities: `Record`

## 6. Acceptance Criteria

- [x] The consent options carry the consent source, and the configuration type requires the source when application connectors are supplied; a client without application connectors needs no source and never reads one.
- [x] At start, after the channel open and before the consent gate's start pass, the client reads the source once, also after a `setConsent` call before start, whose state the source's result replaces, and also without `BroadcastChannel`, and connectors learn the result once from the start pass.
- [x] A returning user whose source returns granted starts granted and keeps the stored identifiers.
- [x] A source that returns unknown with `unsetCountsAsGranted` on gives granted, at start and on a message: the identifiers are kept and connectors learn granted.
- [x] A source that throws or returns anything but a consent state counts as denied and is logged, at start and on every read on a message, also with `unsetCountsAsGranted` on; a returned promise that rejects causes no unhandled rejection.
- [x] A read never throws into the read's caller; a throw from the gate while taking the result at start reaches the caller of `start()`.
- [x] A consent call the source makes while the source runs is applied first and the source's result after that call; a destroy the source makes leaves the source's result unapplied; a record the source makes at start reaches no connector and is not held, and a consent or identity call the source makes at start reaches no connector at the call.
- [x] A client with application connectors and no source has an effective state of denied whatever the application sets. That client's connectors receive the denied state once from the start pass, and after that no record, no identity change and no consent change. The development build shows the lock notice as its only consent notice, and tab sync opens no channel and drops every announcement.
- [x] On each consent message from another tab the client reads the client's source, applies the result without announcing the change, and the client's identifier store follows.
- [x] An answer that becomes visible up to 1 second after the message is applied by a later read, and a later read that finds the same answer changes nothing.
- [x] The tab-sync ordering test runs every client with a source on one shared answer, and a consent change in one tab takes effect in the others.
- [x] A test helper that builds a client with application connectors supplies a source.
- [x] The package's checks pass and `cfs validate` reports no error.
