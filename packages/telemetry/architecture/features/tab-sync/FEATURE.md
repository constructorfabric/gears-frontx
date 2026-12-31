---
description: Feature specification of telemetry tab sync: the broadcast channel a client with application connectors opens at start when its gate is not locked, the consent and identity-reset messages tab sync announces after the client's consent write, how a tab hands another tab's message to the client's consent check, and what stays out of reach.
---

# Feature: Tab Sync

- [x] `p1` - **ID**: `cpt-frontx-telemetry-featstatus-tab-sync`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Application Changes Consent In One Tab](#application-changes-consent-in-one-tab)
  - [Application Resets The User In One Tab](#application-resets-the-user-in-one-tab)
  - [Tab Sync Through The Client's Lifecycle](#tab-sync-through-the-clients-lifecycle)
  - [A Script Posts On The Channel](#a-script-posts-on-the-channel)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Channel Open At Start](#channel-open-at-start)
  - [Announce](#announce)
  - [After The Start Pass](#after-the-start-pass)
  - [Message Receipt](#message-receipt)
  - [Message Check](#message-check)
  - [Applying A Received Message](#applying-a-received-message)
  - [Channel Close At Destroy](#channel-close-at-destroy)
- [4. States (CDSL)](#4-states-cdsl)
  - [Tab Sync State Machine](#tab-sync-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Only In A Client With Application Connectors](#only-in-a-client-with-application-connectors)
  - [The Channel Name](#the-channel-name)
  - [The Channel Opens Before The Store Reads](#the-channel-opens-before-the-store-reads)
  - [A Message Carries Its Kind Only](#a-message-carries-its-kind-only)
  - [Own Consent Calls Are Announced](#own-consent-calls-are-announced)
  - [Own Resets Are Announced](#own-resets-are-announced)
  - [A Reset Called Before Start](#a-reset-called-before-start)
  - [A Received Change Is Not Announced Again](#a-received-change-is-not-announced-again)
  - [Each Tab Applies A Reset It Missed Itself](#each-tab-applies-a-reset-it-missed-itself)
  - [A Received Consent Message Goes To The Client](#a-received-consent-message-goes-to-the-client)
  - [Anything Else On The Channel Is Ignored](#anything-else-on-the-channel-is-ignored)
  - [A Forged Message](#a-forged-message)
  - [No Channel, Or A Channel That Fails](#no-channel-or-a-channel-that-fails)
  - [Nothing After Destroy](#nothing-after-destroy)
  - [Every Ordering Across Tabs Keeps The Three Promises](#every-ordering-across-tabs-keeps-the-three-promises)
  - [The Package's Tests And Artifact Checks Pass](#the-packages-tests-and-artifact-checks-pass)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-telemetry-featstatus-tab-sync` above carries this feature's identity instead.

### 1.1 Overview

Covers how a consent change and an identity reset that the application makes in one tab reach the application's other open tabs in the same browser sooner than those tabs' backup check. In a client with application connectors whose gate is not locked, tab sync opens one broadcast channel at start. After the client's consent write has stored a change under the lock, tab sync posts a message that says only which kind of change happened. A denial or a reset is stored already at the call that makes the change, before that write, so a tab whose page unloads before the write under the lock leaves the change for the other tabs' backup checks to find, with no message. Tab sync hands each message from another tab to the client, which runs its consent check: the client reads the stored answer and compares the two markers with the markers the client last applied, as the consent-source feature defines. A message of either kind only makes the tab compare markers. A message never sets a state or resets the identity by itself, so a forged message applies nothing the tab's next backup check would not apply, and with the stored snapshot unchanged a forged message changes no consent state, identity or device identifier. Messages make a change arrive sooner and are not relied on: the backup check finds every change within one second while the page runs.

A few terms used throughout:
- A tab is one page of the application with a client of its own. Any page or frame of the same origin that opens a channel of the same name is another tab to that tab. A started tab is a tab whose client's `start()` has run and whose client is not destroyed.
- The pair is a tab's session identifier and device identifier. The identity is the user identity only: the identifier the application supplies through `identify` and that the shipped user-info path stamps.
- The channel is the one `BroadcastChannel` a client's tab sync opens. The shipped key builder, `getLocalStorageKey` in the package's utilities, makes the channel's name from the scope `tab_sync` and the configured storage prefix: `telemetry_`, then the prefix and an underscore when a prefix is set, then `tab_sync`. With the prefix `shop` the name is `telemetry_shop_tab_sync`; with no prefix it is `telemetry_tab_sync`. The two storage keys come from the same builder, so clients that share the pair in browser storage share the channel, and applications on one origin with different prefixes do not hear each other.
- A tab message is a plain object whose field `kind` is `'consent'` for a consent change or `'reset'` for an identity reset. Tab sync posts a message with that one field and nothing else: no consent state, no marker, no identity, no pair, and no identifier of the message itself. A browser delivers each posted message once to each other channel of the same name, so a message needs no identity to be handled once, and a forged message could always carry a fresh one.
- A received value is a tab message when it is an object, not null and not an array, whose `kind` is one of the two kinds. Any other field is ignored and never read, so tabs that run different versions of the package keep hearing each other across a deployment. Anything else on the channel is not a tab message.
- An own change is a valid `setConsent` call made after start, a `resetIdentity()` call, or the reset that an `identify` of a user other than the known one implies, that the application makes in this tab, as the consent-gate feature defines that reset. The client stores the own change through the consent write and, after the write has finished, asks tab sync to announce the change. A change a connector handler asks for is stored and not announced; the other tabs find such a change on their backup check. A change the consent check applies is neither stored nor announced.
- To announce is to post one tab message of a kind on the channel.
- While tab sync hands a message to the client, tab sync is applying.
- The step after the start pass is `cpt-frontx-telemetry-algo-tab-sync-post-pending`, which the client's start runs right after the consent gate's start pass. The step has the consent write store a reset the application called before start, and tab sync announces that reset after the write. A consent state set before start is replaced by the read at start and is neither written nor announced.
- The consent source, the consent writer, the markers, the consent write, the consent check and the backup check are the client's, as the consent-source feature defines them. A locked gate is the gate of a client with application connectors and no consent source, no consent writer or no Web Locks API, or whose read at start returns an incomplete snapshot, as `cpt-frontx-telemetry-algo-consent-source-lock` defines.
- A client with application connectors is a client created with at least one connector the application supplies. The shipped collector is not an application connector.
- The effective state is the consent gate's effective consent state, as the consent-gate feature defines it.
- A development notice is a console message that only the development build shows, through the dev inspector.

Tab sync has no public method. A client with application connectors builds tab sync, opens it at start when the gate is not locked at construction, and closes it when the read at start locks the gate and at destroy. The client asks tab sync to announce after each consent write that called the writer. In a locked client tab sync drops every announcement the client asks for. A client without application connectors has no tab sync and behaves as shipped.

How the parts connect:
- The client builds tab sync before the consent gate. The client asks tab sync to announce at `inst-wr-announce` of `cpt-frontx-telemetry-algo-consent-source-write`, after a write has finished. The client tells tab sync at construction whether the gate is locked, so a locked client's tab sync drops each announcement.
- The client builds tab sync with the configured storage prefix, the shipped logger, the dev inspector, the client's destroyed state, and the client's entry for a message from another tab, `cpt-frontx-telemetry-algo-consent-source-message-read`. A message of either kind goes to that entry.

Receipt is never re-entrant with this tab's own work. `start()`, `destroy()` and every consent gate operation run synchronously, and a browser delivers a posted message in a later task. So no message arrives during this tab's start, during this tab's destroy, or while this tab's gate runs an operation, including one inside a connector handler. A message is applied when it is received, also while the page is hidden. While a consent write of this tab is outstanding, the consent check the message asks for waits and runs once the write has finished. The test stand-in delivers a message outside any client call for the same reason.

Why the channel opens before the consent gate's start pass. The client reads the consent source after the channel opens and before the start pass, in which the identifier store first reads browser storage. A change another tab stores before the channel opens is therefore visible in what start reads, and a change stored after the channel opens arrives as a message once start has returned, or on the backup check.

What the tabs hold after a reset. A tab applies a reset when its consent check reads a changed reset marker. The tab's consent gate then starts a new generation, which empties its pending list, and passes a cleared identity change to the tab's connectors whatever the tab's consent state, as the consent-gate feature defines and as [ADR/0004](../../ADR/0004-record-generations.md) decides. Every tab the reset reaches makes its own new pair; the message carries none. Tabs that apply the same reset record the same reset marker beside their pair, so they accept each other's stored pair, and none takes up a pair recorded with the earlier reset marker. In browser-storage mode the last tab to write sets the stored session, which the other tabs take up on their next record, and the stored device identifier, which they take up at the next page load. The marker rule the identifier store applies to a stored pair belongs to the identifier-storage feature.

Limits, each with its consequence. The limits are stated here and not removed by this feature:
- A locked gate. A client with application connectors and no consent source, no consent writer or no Web Locks API opens no channel, and a client whose read at start lacks the markers closes the channel it opened, as `cpt-frontx-telemetry-dod-consent-source-missing` defines. Neither the consent changes nor the identity resets of such a client reach another tab, and the client hears none from other tabs. While the client is started its effective state is denied, so the client removes the stored pair of a granted tab at its start and at each reset it applies.
- No `BroadcastChannel`, or a channel that cannot be opened. No message crosses in either direction. A consent change and an identity reset reach the other tabs through their backup check only, within one second while their page runs.
- A change in flight. Between a change in one tab and the other tab's next check, a record the other tab makes carries that tab's earlier consent treatment, identity and pair. A record that passes at once in that gap reaches the other tab's connectors; a record that still waits in the other tab's pending list when the check applies a denial or a reset is dropped there. The tab that made a consent change or a reset of its own takes up and writes no stored pair until its consent write has stored the change, as `cpt-frontx-telemetry-dod-identifier-storage-unsettled` states. From then until the other tab applies the change, the two tabs can overwrite each other's stored pair, each treating the other's as absent. A granted tab can write the session back between a denial in another tab and its own next check, and the device identifier too when a reset reaches the granted tab in that gap; the granted tab removes both when its check reads the denial.
- A reset reaching a tab without a grant, while tabs disagree on consent. A tab in memory removes the stored pair and the pair's markers when it applies a reset, its own or another tab's, and again every time its consent check reads a state that is not granted; a state the tab sets itself removes nothing unless that state is a denial or moves the tab's effective state from granted. A granted tab then finds no stored session on its next record, makes a new session and writes that session with the current markers, but writes its device identifier again only after a failed write of that identifier, so the stored device identifier is gone and that tab's device identifier is lost at its next page load. A repeated removal happens only between clients with different `unsetCountsAsGranted` settings, which the identifier-storage feature requires clients not to use, as `cpt-frontx-telemetry-dod-identifier-storage-tabs-disagree` states. The same removal is one of the ways a tab ends the exception in the second ordering promise.
- A call a connector handler makes. The call takes effect in the handler's own tab and is stored, and is not announced; the other tabs find the change on their backup check.
- A tab closed or destroyed before it applies a change. A tab closed before it applies a reset can leave in browser storage the pair it wrote last; that pair carries the earlier reset marker, so the next page load does not take that pair up. A granted tab closed before it applies a denial leaves both keys with the earlier revocation marker, so a client that starts later under a grant does not take up what the keys hold, and a client that starts without a grant removes both keys.
- A page in the back/forward cache, or frozen or discarded by the browser. Such a page receives no message and runs no timer. When the page runs again, it checks before it releases anything, as the consent-gate feature defines. A discarded page that is loaded again is a new page load.
- Two consent changes in quick succession. A tab reads the answer as the answer stands at the time of the read, so two changes can reach the tab as one. A denial followed at once by a grant still shows as a changed revocation marker, so the tab applies the denial it missed before the grant.
- Other browsers, other browser profiles, other origins and other storage prefixes are not reached.
- `identify` is not carried. After a reset the other tabs are anonymous until their own application code identifies the user.
- Any script on the origin can post on the channel. A message such a script forges, of either kind, only makes each tab run its consent check, which reads the application's own answer and markers, so the script cannot change consent or reset the user through the channel. A script that can write the application's stored answer can change the markers in the same way; such a change is outside what the package can prevent. The package's reporting surface gives a microfrontend no reset: neither the reporter nor the receiver offers one.

Out of scope:
- The consent source and the consent writer, their read at start, the consent check, the consent write, the backup check and the locked gate, which `cpt-frontx-telemetry-flow-consent-source-start`, `cpt-frontx-telemetry-flow-consent-source-other-tab` and `cpt-frontx-telemetry-flow-consent-source-missing` cover. Here a message ends at the hand-off to the client. The consent-source feature also owns the end-to-end test that a denial in one page stops delivery in another within one second.
- The `onIdentityCleared` callback after a denial or a reset the check applies, which the consent-source feature defines.
- The identifier pair stored with its markers, which the identifier-storage feature defines.
- The catalog version and the event naming convention, which the declared-events feature owns, and the flow sequence number, which the flow-events feature owns. A tab message carries none of them.

Not applicable to this feature:
- Authentication, authorization and audit: a tab message carries no credential and names no sender, and is trusted only as far as the limit on scripts above says; nothing is audited.
- User interface and accessibility: the feature has no user interface.
- Rollout and rollback: a client without application connectors has no tab sync, so there is nothing to switch on in stages.
- Sending: nothing leaves the browser. The channel reaches only pages of the same origin in the same browser profile.
- Persistence: tab sync stores nothing and keeps nothing pending.
- Performance: a message costs one object check and one consent check of the client. Tab sync runs no timer, polls nothing and reads no browser storage itself.
- Compliance: a message carries no personal data and no marker, and tab sync keeps nothing. The consent and reset rules the receiving tab applies are those of the requirements cited in section 1.2, which the consent-gate, consent-source and identifier-storage features apply.
- Health and operations: tab sync runs no process of its own to monitor. A failed post or close goes to the shipped logger, and a channel that cannot be opened raises one development notice.

### 1.2 Purpose

Realizes the cross-tab half of the consent requirement and of the identity-reset requirement, together with the consent-source feature. A consent change or a reset made in one tab reaches the application's other open tabs without a reload, usually through a message and always through the stored markers. A message carries only its kind, so a script that posts on the channel cannot change consent or reset the user.

The client asks tab sync to announce from step `inst-wr-announce` of `cpt-frontx-telemetry-algo-consent-source-write`, after a write has finished. The client's start opens the channel after `inst-open-dispatch` of `cpt-frontx-telemetry-algo-connector-delivery-start` and before `cpt-frontx-telemetry-algo-consent-gate-start-pass`, and runs the step after the start pass right after it. The client's destroy closes the channel after `inst-attach-after-shipped-teardown` and before `inst-destroy-flush` of `cpt-frontx-telemetry-algo-connector-delivery-destroy`, first among the steps destroy adds.

Tab sync never throws into the application's call and holds nothing in memory beyond its channel and two flags.

**Requirements**: `cpt-frontx-telemetry-fr-consent-gate`, `cpt-frontx-telemetry-fr-identity-consent`, `cpt-frontx-telemetry-nfr-non-blocking-emission`

**Principles**: `cpt-frontx-telemetry-principle-shell-owns-application-state`, `cpt-frontx-telemetry-principle-recording-never-fails-caller`

**Components**: `cpt-frontx-telemetry-component-tab-sync`, `cpt-frontx-telemetry-component-client`, `cpt-frontx-telemetry-component-consent-gate`, `cpt-frontx-telemetry-component-identifier-store`, `cpt-frontx-telemetry-component-dev-inspector`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-telemetry-actor-application-developer` | Supplies connectors, a consent source and a consent writer, and changes consent or resets the user in one tab |
| `cpt-frontx-telemetry-actor-end-user` | Has several tabs of the application open, and answers consent or signs out in one of them |
| `cpt-frontx-telemetry-actor-shell` | Owns the only client of each tab, so the only tab sync of each tab |
| `cpt-frontx-telemetry-actor-microfrontend` | Runs script on the same origin, which can post on the channel; a forged message only makes a tab run its consent check, which applies the stored snapshot as the tab's next backup check would |
| `cpt-frontx-telemetry-actor-analytics-backend` | Receives records from every tab under that tab's consent state, identity and pair |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md), the tab sync component, the tab message in the domain model and the sequence `cpt-frontx-telemetry-seq-cross-tab-consent`
- **ADR**: [ADR/0003-cross-tab-consent-markers.md](../../ADR/0003-cross-tab-consent-markers.md), [ADR/0004-record-generations.md](../../ADR/0004-record-generations.md)
- **Dependencies**: The consent-source feature: its consent write asks tab sync to announce, its message entry takes every message, and its lock decides whether tab sync opens. The consent-gate feature: the consent check applies what it reads through the consent gate. The identifier-storage feature: its identity reset makes each tab's own new pair, and its session read-through is how the tabs end on one session. The connector-delivery feature: its start and destroy name the points where the channel opens, the step after the start pass runs and the channel closes. Sibling features are named rather than cited by identifier, because the identifier kind that would name a feature belongs to a DECOMPOSITION.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-telemetry-usecase-connect-backend`

### Application Changes Consent In One Tab

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-tab-sync-consent-change`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-cross-tab-consent`

**Success Scenarios**:
- Two started tabs of one application have clients with connectors, consent sources and consent writers over one stored answer. The end user denies consent in the first tab, and the application calls `setConsent('denied')`. The first tab applies the denial at once and stores the denial with a new revocation marker at the call; the write under the Web Lock finds the denial stored and stores nothing more, and the tab then posts one consent message. The second tab receives the message and hands the message to its client, which runs the consent check and applies the denial read there, as the consent-source feature defines.
- The application calls `setConsent` with a state that leaves the effective state unchanged. When the stored answer holds another state, the tab stores the state and posts a consent message, so a receiving tab that disagrees reads the answer again. When the stored answer holds that state already, the tab calls no writer and posts nothing, with two exceptions. A denial over a stored denial whose revocation marker the tab does not know as a denial, such as the one the tab started under, stores a new marker and posts a message. A change to unknown or denied that a reset of the tab has stored with it is posted by the change's own write, which stores nothing more.
- The application calls `setConsent` before start. The read at start replaces the state the call set, and nothing is stored or posted for that call.

**Error Scenarios**:
- The second tab's gate is locked: the second tab has no open channel, so the message does not reach that tab, as `cpt-frontx-telemetry-dod-consent-source-missing` defines.
- The channel cannot be opened: nothing is posted, the development build shows one notice at start, and the second tab finds the change on its backup check.
- Posting throws: the failure goes to the shipped logger, the second tab finds the change on its backup check, and `setConsent` has already returned normally.
- The application calls `setConsent` with a value that is not a consent state, or after destroy: nothing is stored or announced.
- A connector handler calls `setConsent`: the change is stored and not announced.
- The first tab's gate is locked: nothing is stored, and tab sync drops the announcement.

**Steps**:
1. [x] - `p1` - Application calls `setConsent(state)` in the first tab; the change takes effect there at once - `inst-cc-call`
2. [x] - `p1` - The first tab's client stores the change through the consent write, and after the write has finished asks tab sync to announce a consent change, using `cpt-frontx-telemetry-algo-tab-sync-announce` - `inst-cc-announce`
3. [x] - `p1` - Tab sync posts a consent message, unless a connector handler asked for the change - `inst-cc-post`
4. [x] - `p1` - In a later task, the second tab's tab sync receives the message, using `cpt-frontx-telemetry-algo-tab-sync-receive` - `inst-cc-receive`
5. [x] - `p1` - **IF** the value is a tab message, tab sync hands the message to the client, using `cpt-frontx-telemetry-algo-tab-sync-apply` - `inst-cc-hand-off`
6. [x] - `p1` - The client runs the consent check and applies what the check reads, as the consent-source feature defines, and does not announce the change - `inst-cc-read-source`
7. [x] - `p1` - **IF** no message arrives, the second tab's backup check finds the change within one second while its page runs - `inst-cc-backup`
8. [x] - `p1` - **RETURN** nothing to the application in either tab - `inst-cc-return`

### Application Resets The User In One Tab

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-tab-sync-reset`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Realizes**: `cpt-frontx-telemetry-seq-cross-tab-consent`

**Success Scenarios**:
- A user signs out in the first tab and the application calls `resetIdentity()`. The first tab clears its identity, replaces its pair, makes a new reset marker, stores the marker under the Web Lock, and posts one reset message. The second tab runs its consent check, reads the changed reset marker and applies the reset once: the tab clears its identity, starts a new generation, which empties its pending list, passes a cleared identity change to its connectors whatever the tab's consent state, makes its own new pair, and does not announce the reset.
- Both tabs are granted. Each writes its own new pair, so browser storage holds the pair of the last tab to apply the reset. On its next record the other tab takes up that session. Each tab keeps its own device identifier in memory until its next page load.
- The application calls `resetIdentity()` before start. The tab stores the reset marker after the consent gate's start pass and then posts one reset message.

**Error Scenarios**:
- The second tab is closed or destroyed before it applies the reset: nothing changes there, and its last written pair may stay in browser storage, as section 1.1 states.
- The channel cannot be opened, or the message is lost: the second tab applies the reset on its backup check.
- The second tab's gate throws while the check applies the reset: tab sync catches the error and logs it through the shipped logger, and nothing reaches the channel.
- The second tab is not granted: the second tab removes the stored pair and the pair's markers, so the stored pair of a granted first tab is gone, as the limit on a reset reaching a tab without a grant says.
- A connector handler in the second tab calls `resetIdentity()` or `setConsent` while the reset is applied: the call takes effect in the second tab, is stored, and is not announced.

**Steps**:
1. [x] - `p1` - Application calls `resetIdentity()` in the first tab - `inst-rr-call`
2. [x] - `p1` - The first tab's consent gate clears the stamped identifier and has the identifier store replace the pair; the client stores the new reset marker through the consent write, and after the write asks tab sync to announce an identity reset, using `cpt-frontx-telemetry-algo-tab-sync-announce` - `inst-rr-announce`
3. [x] - `p1` - In a later task, the second tab's tab sync receives the message, using `cpt-frontx-telemetry-algo-tab-sync-receive` - `inst-rr-receive`
4. [x] - `p1` - **IF** the value is a tab message, the client runs the consent check, using `cpt-frontx-telemetry-algo-tab-sync-apply`, and applies the reset once when the check reads a changed reset marker - `inst-rr-apply`
5. [x] - `p1` - The second tab's identifier store makes that tab's own new pair, using `cpt-frontx-telemetry-algo-identifier-storage-identity-reset`; nothing in the message is used for the new pair - `inst-rr-new-pair`
6. [x] - `p1` - Records in the second tab carry no user identifier from the shipped user-info path and carry the new pair, until that tab's own application code identifies the user again - `inst-rr-record`
7. [x] - `p1` - **RETURN** nothing to the application in either tab - `inst-rr-return`

### Tab Sync Through The Client's Lifecycle

- [x] `p1` - **ID**: `cpt-frontx-telemetry-flow-tab-sync-lifecycle`

**Actor**: `cpt-frontx-telemetry-actor-application-developer`

**Success Scenarios**:
- The application creates a client with connectors, a consent source and a consent writer, in a browser with Web Locks. The client builds tab sync, which opens nothing. The application starts the client: the channel opens after dispatch and before the consent gate's start pass, so before the client reads the source and the identifier store first reads browser storage. Right after the start pass, a reset called before start is stored, and announced after the write.
- The application destroys the client. Tab sync closes the channel first among the steps destroy adds, before any connector is asked to flush. Nothing is announced after destroy, and nothing a closed channel would deliver is applied.

**Error Scenarios**:
- The browser has no `BroadcastChannel`, creating the channel throws, or listening to the channel throws: tab sync is unavailable for the page load, start goes on without an error, the development build shows one notice, and the other tabs learn this tab's changes through their backup check.
- The consent gate throws while it takes the result of the read at start, or the start pass throws: nothing called before start is stored or announced, and the same error reaches the caller of `start()`. The read itself never throws.
- A connector's handler destroys the client during start: nothing called before start is stored or announced.
- Start throws before the channel opens: tab sync stays not started and posts nothing for the page load; the client is single-use.
- Closing the channel throws: the failure goes to the shipped logger and destroy goes on.
- The application supplies no connector: the client has no tab sync and behaves as shipped.
- The gate is locked at construction: start does not open tab sync and does not run the step after the start pass, tab sync drops every announcement, and tab sync stays not started until destroy closes it without tab sync ever having constructed a channel, as `cpt-frontx-telemetry-algo-consent-source-lock` defines.
- The read at start locks the gate: tab sync closes the channel it opened, and posts and receives nothing more.

**Steps**:
1. [x] - `p1` - Developer creates the client with at least one application connector; the client builds tab sync, which opens no channel and posts nothing - `inst-lc-create`
2. [x] - `p1` - Developer may call `setConsent` or `resetIdentity()` before start; nothing is stored or announced yet. The read at start replaces a consent state set before start, and a reset is stored after the start pass - `inst-lc-before-start`
3. [x] - `p1` - Developer starts the client; after dispatch opens, **IF** the gate is not locked, tab sync opens the channel, using `cpt-frontx-telemetry-algo-tab-sync-open`. A locked client skips this step and opens no channel, as `cpt-frontx-telemetry-algo-consent-source-lock` defines - `inst-lc-open`
4. [x] - `p1` - **TRY** run the part of start between the channel open and the end of the consent gate's start pass, as below - `inst-lc-start-pass`
   1. [x] - `p1` - In a client that is not locked, run the read at start of the consent source, `cpt-frontx-telemetry-algo-consent-source-start-read`, whose read never throws but whose hand-over of the result to the consent gate can - `inst-lc-read`
   2. [x] - `p1` - **IF** the read at start locked the gate, tab sync closes the channel at once, using `cpt-frontx-telemetry-algo-tab-sync-close`, as `inst-lk-close-channel` of `cpt-frontx-telemetry-algo-consent-source-lock` defines - `inst-lc-lock-at-start`
   3. [x] - `p1` - Run `cpt-frontx-telemetry-algo-consent-gate-start-pass`, in which the identifier store takes its first mode - `inst-lc-run-start-pass`
5. [x] - `p1` - **CATCH** an error from that part: remember the error, run `cpt-frontx-telemetry-algo-tab-sync-post-pending` with the start pass marked as thrown, which stores and announces nothing, then, when the start pass was reached and the client was not destroyed, start the backup check and install the page-lifecycle listeners, because the client still delivers records, and rethrow the same error unchanged; start ends there - `inst-lc-start-pass-threw`
6. [x] - `p1` - **IF** the client was destroyed during that part, start returns at once and does not run the step after the start pass; nothing called before start is stored or announced - `inst-lc-destroyed-in-pass`
7. [x] - `p1` - **ELSE IF** the gate is not locked, run the step after the start pass, using `cpt-frontx-telemetry-algo-tab-sync-post-pending`. A locked client skips this step - `inst-lc-post-pending`
8. [x] - `p1` - Developer destroys the client; after the shipped teardown, tab sync closes the channel, using `cpt-frontx-telemetry-algo-tab-sync-close` - `inst-lc-close`
9. [x] - `p1` - **RETURN** nothing more from tab sync for the page load; the client is single-use - `inst-lc-return`

### A Script Posts On The Channel

- [x] `p2` - **ID**: `cpt-frontx-telemetry-flow-tab-sync-forged-message`

**Actor**: `cpt-frontx-telemetry-actor-microfrontend`

**Success Scenarios**:
- A script on the origin posts a value that is not a tab message. Every tab ignores the value: nothing is applied, logged or shown.
- A script posts a consent message or a reset message. Each tab hands the message to its client, which runs the consent check and reads the application's own answer and markers. With the stored snapshot unchanged since the tab's last check, no connector is called and no consent state, identity or device identifier changes, and tabs under the same effective consent state keep their whole pair.

**Error Scenarios**:
- A script posts messages again and again: each message makes each tab read the source once and apply the stored snapshot, as the tab's next backup check would; with the stored snapshot unchanged, no message calls a connector or changes a consent state, an identity or a device identifier.

**Steps**:
1. [x] - `p1` - A script opens a channel of the same name and posts a value - `inst-fg-post`
2. [x] - `p1` - Each started tab receives the value, using `cpt-frontx-telemetry-algo-tab-sync-receive`, and checks the value, using `cpt-frontx-telemetry-algo-tab-sync-check-message` - `inst-fg-check`
3. [x] - `p1` - **IF** the value is not a tab message, the tab ignores the value - `inst-fg-ignore`
4. [x] - `p1` - **ELSE** the tab applies the message as any message from another tab, using `cpt-frontx-telemetry-algo-tab-sync-apply` - `inst-fg-apply`
5. [x] - `p1` - **RETURN** nothing; nothing in the message sets a consent state, an identity or a pair, and a message with no changed marker has no effect - `inst-fg-return`

## 3. Processes / Business Logic (CDSL)

### Channel Open At Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-tab-sync-open`

The client's start calls this algorithm in a client with application connectors whose gate is not locked at construction, after `inst-open-dispatch` of `cpt-frontx-telemetry-algo-connector-delivery-start`. A client whose gate is locked at construction skips this algorithm, as `cpt-frontx-telemetry-algo-consent-source-lock` defines. The algorithm runs before the client reads the consent source and before `cpt-frontx-telemetry-algo-consent-gate-start-pass`, so the channel is open before the identifier store first reads browser storage. Section 1.1 says why that order matters. The shipped start guards return before this point for a missing `window`, a second start and a start after destroy.

**Input**: Tab sync not started; the configured storage prefix

**Output**: Tab sync open, or unavailable for the page load

**Steps**:
1. [x] - `p1` - Make the channel name with the shipped key builder, `getLocalStorageKey`, from the scope `tab_sync` and the configured storage prefix - `inst-op-name`
2. [x] - `p1` - **IF** the environment has no `BroadcastChannel` constructor - `inst-op-check-present`
   1. [x] - `p1` - Set tab sync unavailable, have the dev inspector show one development notice that this tab can neither send nor receive tab messages, so a consent change or a reset reaches the other tabs only through their backup check, and **RETURN** nothing. Nothing is logged and nothing is thrown - `inst-op-absent`
3. [x] - `p1` - **TRY** create the channel with that name - `inst-op-create`
4. [x] - `p1` - **CATCH** a constructor that throws: set tab sync unavailable, show the same development notice once, and **RETURN** nothing. Nothing is logged and nothing reaches the caller of `start()` - `inst-op-create-failed`
5. [x] - `p1` - **TRY** listen for the channel's `message` events with `cpt-frontx-telemetry-algo-tab-sync-receive`. Tab sync does not listen for `messageerror`, so a message the browser cannot deserialize is ignored - `inst-op-listen`
6. [x] - `p1` - **CATCH** a listener that cannot be attached: close the channel, logging a close that throws through the shipped logger, set tab sync unavailable, show the same development notice once, and **RETURN** nothing - `inst-op-listen-failed`
7. [x] - `p1` - Set tab sync open - `inst-op-open`
8. [x] - `p1` - **RETURN** nothing; start goes on to the consent source read at start and the consent gate's start pass - `inst-op-return`

### Announce

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-tab-sync-announce`

The client calls this algorithm at `inst-wr-announce` of `cpt-frontx-telemetry-algo-consent-source-write`, after a consent write has finished: with the kind consent for a valid own `setConsent` call, and with the kind reset for an own reset. A browser delivers a posted message in a later task, so another tab handles it after this tab's write. A change the consent check applies never reaches this algorithm. In a locked client tab sync drops every announcement before these steps, as `inst-lk-drop-announcements` of `cpt-frontx-telemetry-algo-consent-source-lock` defines, so nothing is posted.

**Input**: A kind, consent or reset, and whether a connector handler asked for the change

**Output**: One tab message posted, or nothing

**Steps**:
1. [x] - `p1` - **IF** tab sync is closed or unavailable, **RETURN** nothing; nothing is announced after destroy, and nothing is announced without a channel - `inst-an-check-closed`
2. [x] - `p1` - **IF** a connector handler asked for the change, **RETURN** nothing. The change has taken effect in this tab and has been stored, and is not announced, so messages cannot loop between tabs through connector handlers; the other tabs find the change on their backup check - `inst-an-check-applying`
3. [x] - `p1` - **IF** tab sync is not started, **RETURN** nothing; nothing is kept pending. The client asks only after a consent write, and its first write starts after the consent gate's start pass, when the channel is open or unavailable - `inst-an-pending`
4. [x] - `p1` - **TRY** post a tab message with that kind and no other field - `inst-an-post`
5. [x] - `p1` - **CATCH** a post that throws: log the failure through the shipped logger and go on. The message is lost and is not posted again; nothing reaches the gate or the application - `inst-an-post-failed`
6. [x] - `p1` - **RETURN** nothing - `inst-an-return`

### After The Start Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-tab-sync-post-pending`

The client's start calls this algorithm at `inst-lc-post-pending` of `cpt-frontx-telemetry-flow-tab-sync-lifecycle`, right after `cpt-frontx-telemetry-algo-consent-gate-start-pass` returns and before `inst-install-page-listeners` of `cpt-frontx-telemetry-algo-connector-delivery-start`. The client's start also calls this algorithm at `inst-lc-start-pass-threw`, when the consent gate throws while it takes the result of the read at start or the start pass throws, with the start pass marked as thrown, before start rethrows that same error. When a connector destroyed the client during the start pass, start returns at once and does not call this algorithm. By this point the read at start has set the baseline markers, and the identifier store has its mode, its device identifier, and any reset called before start applied. A consent state set before start has been replaced by the read at start and is not stored.

**Input**: The client's flag that a reset was called before start, and whether the start pass returned or threw

**Output**: The reset called before start stored through the consent write and then announced; or nothing

**Steps**:
1. [x] - `p1` - **IF** the client is destroyed, **RETURN** nothing - `inst-pp-check-closed`
2. [x] - `p1` - Read the client's flag that a reset was called before start, and clear the flag, so the resets called before start are stored once, however many there were - `inst-pp-take`
3. [x] - `p1` - **IF** the start pass threw, drop what was taken and **RETURN** nothing; nothing called before start is stored or announced, and the client then rethrows the start pass's error unchanged - `inst-pp-check-threw`
4. [x] - `p1` - **IF** the flag was set - `inst-pp-each`
   1. [x] - `p1` - Have the client store a reset through the consent write, using `cpt-frontx-telemetry-algo-consent-source-write`, with one reset marker made here with `crypto.randomUUID()` where the browser has it, and otherwise as a version 4 UUID from `crypto.getRandomValues`, so the write stores the reset at once, before the write asks for its lock, through `cpt-frontx-telemetry-algo-consent-source-store-at-call`; when no marker can be made here, the write makes the marker when the write runs. The store at start has already removed the stored pair and its markers and stays unsettled until the write under the lock stores the reset. The write announces a reset message after the write has finished, as `cpt-frontx-telemetry-algo-tab-sync-announce` defines, also when the channel is unavailable, where the announcement posts nothing - `inst-pp-post`
5. [x] - `p1` - **RETURN** nothing; start goes on to install the page-lifecycle listeners, unless the consent source or the consent writer destroyed the client in this step, as step `inst-stop-if-destroyed` of `cpt-frontx-telemetry-algo-connector-delivery-start` says - `inst-pp-return`

### Message Receipt

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-tab-sync-receive`

The channel's `message` listener calls this algorithm for each message that another channel of the same name posts, with the message event. A channel never receives its own posts, and a browser delivers each posted message once to each other channel. Delivery is a later task, so this algorithm never runs during this tab's start, this tab's destroy or one of this tab's gate operations, as section 1.1 says.

**Input**: A message event

**Output**: The event ignored, or the message handed to the client

**Steps**:
1. [x] - `p1` - **IF** tab sync is closed, or the client is destroyed, **RETURN** nothing. A browser delivers nothing to a closed channel; this guard keeps a late call from doing anything - `inst-rc-check-closed`
2. [x] - `p1` - Take the received value from the event's `data`; nothing else of the event is read - `inst-rc-data`
3. [x] - `p1` - **IF** the value is not a tab message, using `cpt-frontx-telemetry-algo-tab-sync-check-message`, **RETURN** nothing. Nothing is logged or shown, since any script on the origin can post anything - `inst-rc-check-shape`
4. [x] - `p1` - Apply the message's kind, using `cpt-frontx-telemetry-algo-tab-sync-apply` - `inst-rc-apply`
5. [x] - `p1` - **RETURN** nothing; nothing is thrown to the channel - `inst-rc-return`

### Message Check

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-tab-sync-check-message`

The message receipt calls this for every received value, the `data` of a message event. Only `kind` is read. A field the package does not know is ignored, so a tab keeps hearing a tab that runs another version of the package across a deployment.

**Input**: A received value

**Output**: The value's kind, or not a tab message

**Steps**:
1. [x] - `p1` - **IF** the value is not an object, is null or is an array, **RETURN** not a tab message - `inst-ck-object`
2. [x] - `p1` - **IF** the value's `kind` is neither `'consent'` nor `'reset'`, including a value with no `kind`, **RETURN** not a tab message - `inst-ck-kind`
3. [x] - `p1` - **RETURN** the value's kind; no other field is read - `inst-ck-return`

### Applying A Received Message

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-tab-sync-apply`

The message receipt calls this algorithm. A message of either kind goes to the client's consent check, which reads the stored answer and the markers and applies what the check reads without announcing the change. The message itself never sets a state or resets the identity. While this algorithm runs, tab sync is applying.

**Input**: A kind: consent or reset

**Output**: The message handed to the client

**Steps**:
1. [x] - `p1` - Mark tab sync applying - `inst-ap-mark`
2. [x] - `p1` - **TRY** hand the message to the client, whatever its kind - `inst-ap-try`
   1. [x] - `p1` - Tell the client, through its entry for a message from another tab, `cpt-frontx-telemetry-algo-consent-source-message-read`, which runs the consent check - `inst-ap-consent`
   2. [x] - `p1` - Keep the kind out of the hand-off: a consent message and a reset message lead to the same check - `inst-ap-check-consent`
   3. [x] - `p1` - A reset message resets nothing by itself; the check applies a reset only when it reads a changed reset marker - `inst-ap-check-reset`
   4. [x] - `p1` - Such a reset runs through `cpt-frontx-telemetry-algo-consent-gate-identity-reset` without being announced, as `inst-chk-apply-reset` of `cpt-frontx-telemetry-algo-consent-source-check` defines - `inst-ap-reset`
   5. [x] - `p1` - The identifier store then makes this tab's own new pair, as `cpt-frontx-telemetry-algo-identifier-storage-identity-reset` defines; the message carries no identifier - `inst-ap-own-pair`
3. [x] - `p1` - **CATCH** an error the client or the gate throws: log it through the shipped logger; nothing reaches the channel - `inst-ap-failed`
4. [x] - `p1` - Mark tab sync not applying, also after an error - `inst-ap-unmark`
5. [x] - `p1` - **RETURN** nothing - `inst-ap-return`

### Channel Close At Destroy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-algo-tab-sync-close`

The client's destroy calls this algorithm after the shipped teardown, at `inst-attach-after-shipped-teardown` of `cpt-frontx-telemetry-algo-connector-delivery-destroy` and before `inst-destroy-flush`, so the algorithm is the first of the steps destroy adds; the client stops its backup check right after the algorithm. The algorithm runs whether or not a teardown hook or the final send threw. The client is destroyed from the moment `destroy()` begins, so a write that finishes after that moment asks for no announcement. The read at start calls this algorithm too when it locks the gate.

**Input**: Tab sync in any state

**Output**: Tab sync closed

**Steps**:
1. [x] - `p1` - **IF** tab sync is closed, **RETURN** nothing - `inst-cl-check-closed`
2. [x] - `p1` - Mark tab sync closed - `inst-cl-mark`
3. [x] - `p1` - **IF** a channel is open, **TRY** stop listening to it - `inst-cl-stop`
4. [x] - `p1` - **CATCH** a throw from stopping: log it through the shipped logger and go on to the close - `inst-cl-stop-failed`
5. [x] - `p1` - **IF** a channel is open, **TRY** close it - `inst-cl-close`
6. [x] - `p1` - **CATCH** a close that throws: log it through the shipped logger; destroy goes on to the connectors' flush - `inst-cl-close-failed`
7. [x] - `p1` - **RETURN** nothing - `inst-cl-return`

## 4. States (CDSL)

### Tab Sync State Machine

- [x] `p1` - **ID**: `cpt-frontx-telemetry-state-tab-sync-channel`

**States**: not started, open, unavailable, closed

**Initial State**: not started

This machine is for a client with application connectors. A client without application connectors has no tab sync. In a client whose gate is locked at construction, start does not open tab sync and tab sync drops every announcement, so tab sync stays not started until destroy closes it, as `cpt-frontx-telemetry-algo-consent-source-lock` defines. Closed is terminal. Unavailable lasts for the page load: tab sync does not try the channel again. The applying flag sits beside the state; `cpt-frontx-telemetry-algo-tab-sync-apply` sets the flag while that algorithm runs. When start throws before the channel opens, tab sync stays not started for the page load, since the client is single-use.

**Transitions**:
1. [x] - `p1` - **FROM** not started **TO** not started **WHEN** start threw before the channel opened and a later consent write asks for an announcement; the client is single-use, so tab sync stays not started and nothing is posted or kept - `inst-ch-pending`
2. [x] - `p1` - **FROM** not started **TO** open **WHEN** start creates the channel and listens to it, before the consent gate's start pass - `inst-ch-open`
3. [x] - `p1` - **FROM** not started **TO** unavailable **WHEN** start finds no `BroadcastChannel`, or creating or listening to the channel throws; one development notice is shown - `inst-ch-unavailable`
4. [x] - `p1` - **FROM** open **TO** closed **WHEN** the read at start locks the gate; the channel is closed and nothing is posted or applied afterwards - `inst-ch-locked-at-start`
5. [x] - `p1` - **FROM** open **TO** open **WHEN** the client asks for an announcement of a change a connector handler asked for, also while applying is set; nothing is posted. The client learns that a handler asked from dispatch's handler depth at the call, `inst-raise-depth` of `cpt-frontx-telemetry-algo-connector-delivery-isolated-call`, passes whether a handler asked with the write, and tab sync reads that at `inst-an-check-applying` - `inst-ch-open-open`
6. [x] - `p1` - **FROM** open **TO** open **WHEN** the step after the start pass runs after a start pass that returned; a reset called before start is stored, and announced after the write - `inst-ch-post-pending`
7. [x] - `p1` - **FROM** open **TO** open **WHEN** the step after the start pass runs after a start pass that threw; nothing called before start is stored or announced - `inst-ch-drop-pending`
8. [x] - `p1` - **FROM** open **TO** open **WHEN** the client asks for an announcement after a write, for a change no connector handler asked for; the message is posted at once - `inst-ch-announce`
9. [x] - `p1` - **FROM** unavailable **TO** unavailable **WHEN** the client asks for an announcement; nothing is posted - `inst-ch-applying`
10. [x] - `p1` - **FROM** open **TO** open **WHEN** a tab message is received; applying is set, the client runs the consent check, and applying is cleared - `inst-ch-receive`
11. [x] - `p1` - **FROM** not started, open or unavailable **TO** closed **WHEN** destroy runs; the channel is closed if one is open, and nothing is posted or applied afterwards - `inst-ch-close`

## 5. Definitions of Done

Unit tests use two stand-ins from the package's test helpers. The browser-storage stand-in is the one the identifier-storage tests use. The `BroadcastChannel` stand-in sits beside the browser-storage stand-in, and links several clients that share one browser-storage stand-in. The `BroadcastChannel` stand-in delivers a message to every other instance of the same name and never to the poster, by calling each instance's `message` listener with an event whose `data` is the posted value. The delivery happens only outside any client call, as a browser does in a later task: at once when the test's call returns, or held per receiving instance and delivered as a separate step. An instance that is closed loses its held messages and receives nothing more, as in a browser. The `BroadcastChannel` stand-in records every construction, listener, post and close, can be absent from the environment, can drop every post, and can be made to throw from its constructor, its listener attachment, its post or its close. A test can also post from an instance of its own, as a script on the origin would. Client tests also use the fake consent source and writer over one shared stored snapshot and the Web Locks stand-in the consent-source feature describes. Tests on the tab sync module itself use a client stand-in, and read the tab sync state through an internal accessor that is not part of the public API.

### Only In A Client With Application Connectors

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-only-with-connectors`

A client without application connectors **MUST NOT** build tab sync, construct a channel or post anything, and **MUST** behave as shipped. A client with application connectors **MUST NOT** construct a channel or post anything before start. The channel is opened only in a client whose gate is not locked at construction: `cpt-frontx-telemetry-dod-consent-source-missing` defines that a locked client constructs no channel, or closes the one it opened, and posts nothing.

**Verification**: A unit test builds a client with only the collector, starts it, records, calls `setConsent` and `resetIdentity()`, and records again. The test asserts the stand-in saw no construction, and that the records and the browser-storage content equal those of the same run with no `BroadcastChannel` in the environment. A test builds a client with a connector, a source and a writer, calls `setConsent` and `resetIdentity()` before start, and asserts no construction and no post until start.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-open`
- `cpt-frontx-telemetry-algo-tab-sync-announce`
- `cpt-frontx-telemetry-state-tab-sync-channel`
- `cpt-frontx-telemetry-flow-tab-sync-lifecycle`

**Touches**:
- Entities: `Tab message`

### The Channel Name

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-channel-name`

Tab sync **MUST** name the channel with the shipped key builder from the scope `tab_sync` and the configured storage prefix. Clients with the same prefix **MUST** hear each other, and clients with different prefixes **MUST NOT**.

**Verification**: Unit tests start a client with no prefix and one with the prefix `shop`, and assert the names `telemetry_tab_sync` and `telemetry_shop_tab_sync`. A test links two clients with the prefix `a` and one with `b`, resets in one `a` client, and asserts that only the other `a` client applies the reset.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-open`

**Touches**:
- Entities: `Tab message`

### The Channel Opens Before The Store Reads

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-open-before-store`

Start **MUST** construct the channel and listen to the channel after dispatch opens and before the consent gate's start pass, so before the identifier store first reads browser storage.

**Verification**: A unit test gives a spy on dispatch's open, the channel stand-in and the browser-storage stand-in one shared call log. The test starts a client granted with a stored pair, and asserts the order: dispatch opens, the channel is constructed and listened to, then the first storage call.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-open`
- `cpt-frontx-telemetry-flow-tab-sync-lifecycle`

**Touches**:
- Entities: `Tab message`, `Identifier storage mode`

### A Message Carries Its Kind Only

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-message-shape`

Every posted message **MUST** be an object with exactly one field, `kind`. It **MUST NOT** carry a consent state, a marker, an identity, a pair or an identifier of the message.

**Verification**: A unit test identifies the user, grants, records, denies and resets in one client, with the stand-in recording every posted value and the fake writer recording every stored snapshot. The test asserts each posted value has exactly the field `kind`, with `'consent'` or `'reset'`, and that no string anywhere in any value equals the user identifier, a session or device identifier the client stamped, any marker the writer stored, or any of the three consent states.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-announce`

**Touches**:
- Entities: `Tab message`

### Own Consent Calls Are Announced

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-announce-consent`

Every valid `setConsent` call the application makes after start, and that no connector handler makes, **MUST** post one consent message after the consent write has stored the change, also when the call leaves the effective state of the tab the same. A call for a state the stored answer holds already, which makes no revocation marker, calls no writer and **MUST** post no message. A call whose change a later `setConsent` call superseded before its write under the lock started **MUST** post no message of its own, also when that change is a denial already stored at its call; the later change's message follows its own write. A value that is not a consent state **MUST NOT** be announced. A call before start **MUST NOT** be announced. A call after destroy **MUST NOT** be announced.

**Verification**: Unit tests give the channel stand-in, the fake writer and a connector's consent handler one call log, and start a client. After a grant, the log shows the connector's consent change, then the writer call, then the post. Two `setConsent('denied')` calls in a row give one writer call and one message after it, and an invalid value posts none. A denial over the stored denial a client started under posts one message, a further denial posts nothing, and a denial over another tab's stored grant posts one message although the tab is denied already. A call before start, a call after destroy, a call from a destroy hook and a call from a connector handler post nothing.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-announce`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`
- `cpt-frontx-telemetry-flow-tab-sync-consent-change`

**Touches**:
- Entities: `Tab message`, `TelemetryConsentState`

### Own Resets Are Announced

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-announce-reset`

Every `resetIdentity()` call that no connector handler makes **MUST** post one reset message after the consent write has stored its reset marker. A reset that a later reset superseded before its write under the lock started **MUST** post no message of its own, also when that reset was already stored at its call. A call after destroy **MUST NOT** be announced.

**Verification**: Unit tests give the stand-ins, the fake writer and a connector's identity handler one call log, reset a granted client, and assert the log shows the store's writes of the new pair and the cleared identity change, then the writer call with a new reset marker, then the post. The tests reset an unknown client and a denied client and assert the writer call and then the post. The tests destroy the client, reset, and assert no post.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-announce`
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-flow-tab-sync-reset`

**Touches**:
- Entities: `Tab message`, `Session`

### A Reset Called Before Start

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-pending`

A reset called before start **MUST** be stored once, right after the consent gate's start pass, and announced after that write, also when `resetIdentity()` was called several times. A consent state set before start **MUST NOT** be stored or announced. Nothing called before start **MUST** be stored or announced when the start pass throws or when a connector destroys the client during start.

**Verification**: Unit tests call `resetIdentity()`, `setConsent('granted')` and `resetIdentity()` before start, and assert one writer call with one new reset marker and the state read at start, and one reset message after that call, with no consent message. A test asserts the writer call comes after the store's first storage call at start. A test makes the channel unavailable and asserts the writer call and no post. Tests call both before start and then, in turn: make the start pass throw, and assert no writer call, no post and that `start()` throws that same error; and have a connector destroy the client in its consent handler during the start pass, and assert no writer call and no post.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-announce`
- `cpt-frontx-telemetry-algo-tab-sync-post-pending`
- `cpt-frontx-telemetry-algo-tab-sync-open`
- `cpt-frontx-telemetry-algo-tab-sync-close`
- `cpt-frontx-telemetry-flow-tab-sync-lifecycle`

**Touches**:
- Entities: `Tab message`

### A Received Change Is Not Announced Again

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-no-echo`

A change the consent check applies **MUST NOT** be stored or announced. A call a connector handler makes **MUST** take effect in its own tab, **MUST** be stored, and **MUST NOT** be announced. Messages never loop between tabs because of these two rules.

**Verification**: A unit test links three started clients, resets in the first, delivers every message until none is pending, and asserts exactly one reset message was posted in total and that the second and third clients posted nothing and called their writer for nothing. A test gives a granted second client a connector whose identity handler calls `resetIdentity()` and then `setConsent('denied')` when the handler receives a cleared identity change. The test resets in the first client, delivers, and asserts that the second client applied both calls, stored them and posted nothing; the third client finds both on its backup check. A unit test on the tab sync module with a client stand-in delivers a consent message and asserts the client was told once and tab sync posted nothing.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-apply`
- `cpt-frontx-telemetry-algo-tab-sync-announce`
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-algo-consent-gate-consent-change`

**Touches**:
- Entities: `Tab message`

### Each Tab Applies A Reset It Missed Itself

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-received-reset`

On a reset message, the client **MUST** run its consent check, and **MUST** apply the reset once, through the consent gate's identity reset and without announcing it, only when the check reads a changed reset marker. The applied reset **MUST** start a new generation, so no record the tab made before the reset reaches the tab's connectors after the reset, and **MUST** pass a cleared identity change to those connectors whatever the tab's consent state. Each tab **MUST** make its own new pair. A throw from the gate while the check applies the reset **MUST** be caught and logged by tab sync. A tab whose page is running **MUST** apply the reset within one second of the moment the consent write stored it, also when no message arrives; a tab whose page the browser has suspended applies it when the browser next runs the page.

**Verification**: The package's browser end-to-end test opens two pages in one browser context, so they share one `localStorage`, with `BroadcastChannel` stubbed in each page to drop every post and `Date.now()` as the clock both pages share, resets in the first and asserts that the second applies the reset within one second of the write and then stamps a new pair. The second page keeps a heartbeat on a timer of the page's own, and time in which the browser ran no timer of the second page does not count toward the one second. Unit tests link two granted clients that have identified the user, hold delivery, reset in the first, let the write finish and deliver to the second. The tests assert that the second's next records carry no `context_user_id` and a pair that neither client stamped before the reset, and that the second's connector received a cleared identity change. A test delivers the same message twice and asserts the reset is applied once. A test drops every post and asserts the second client applies the reset on its next backup check tick. With the second client unknown, that client records an event that waits in its pending list before the delivery; its connector receives the cleared identity change inside the check, and after a later grant the connector receives the grant and never that record. With the second client denied, its connector receives the cleared identity change inside the check and both keys are removed. A test makes the receiving gate throw while the check applies the reset and asserts one logger call and no throw out of the stand-in's delivery.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-apply`
- `cpt-frontx-telemetry-algo-tab-sync-receive`
- `cpt-frontx-telemetry-algo-consent-gate-identity-reset`
- `cpt-frontx-telemetry-flow-tab-sync-reset`

**Touches**:
- Entities: `Session`, `Record`, `Tab message`

### A Received Consent Message Goes To The Client

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-received-consent`

On a consent message, tab sync **MUST** tell the client once per message received. What the client then does is defined by `cpt-frontx-telemetry-dod-consent-source-other-tab`. A client with a locked gate has no open channel, so no consent message reaches it, as `cpt-frontx-telemetry-dod-consent-source-missing` defines.

**Verification**: A unit test on the tab sync module with a client stand-in delivers three consent messages and asserts three hand-offs. The client tests of what a client does with a consent message, and of a locked client, belong to `cpt-frontx-telemetry-dod-consent-source-other-tab` and `cpt-frontx-telemetry-dod-consent-source-missing`.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-apply`
- `cpt-frontx-telemetry-flow-tab-sync-consent-change`

**Touches**:
- Entities: `Tab message`, `TelemetryConsentState`

### Anything Else On The Channel Is Ignored

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-ignores-other`

A value that is not a tab message **MUST** be ignored: no hand-off, nothing logged or shown. A tab message with fields besides `kind` **MUST** be applied, and those fields **MUST NOT** be read.

**Verification**: Unit tests on the tab sync module call the module's listener with events whose `data` is, in turn: null, a number, a string, an array, an object without `kind`, an object whose `kind` is another string, and one whose `kind` is a number. For each the tests assert no hand-off, no logger call and no development notice. A test delivers a reset message with an extra field defined by a getter that counts the getter's reads, and asserts one hand-off and no read. A test fires a `messageerror` event on the stand-in and asserts nothing happens.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-check-message`
- `cpt-frontx-telemetry-algo-tab-sync-receive`

**Touches**:
- Entities: `Tab message`

### A Forged Message

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-forged`

A consent message or a reset message a script posts **MUST** only make each tab run its consent check. With the stored snapshot unchanged, such a message **MUST NOT** call any connector and **MUST NOT** change any tab's consent state, identity or device identifier, and tabs under the same effective consent state **MUST** keep their whole pair. The stored pair of tabs under different effective states is owned by `cpt-frontx-telemetry-featstatus-identifier-storage`.

**Verification**: Unit tests link two started clients over one stored snapshot, which holds unknown. The first has `unsetCountsAsGranted` on, so it is granted, and the second is unknown; both are identified. The tests post a reset message from the test's own instance and assert that each client read its source once, that no connector received anything, and that both clients' next records still carry `context_user_id` and the device identifier each stamped before. The tests post a consent message and assert the same. A test links two granted, identified clients, posts a forged message of each kind, and asserts that both clients' next records carry the identity and the whole pair each stamped before. A test then changes the stored reset marker as another tab's write would, posts a forged reset message, and asserts that both clients apply the reset once.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-apply`
- `cpt-frontx-telemetry-flow-tab-sync-forged-message`

**Touches**:
- Entities: `Tab message`

### No Channel, Or A Channel That Fails

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-no-channel`

With no `BroadcastChannel` in the environment, a constructor that throws, or a listener that cannot be attached, the client **MUST** start without an error, **MUST** apply its own changes in its own tab and store those changes, and **MUST** show one development notice in the development build and none in the production build. The other tabs **MUST** learn the client's changes through their backup check. When the listener cannot be attached, the created channel **MUST** be closed. A post that throws **MUST** be logged through the shipped logger and **MUST NOT** reach the gate or the application. A close that throws **MUST** be logged, and destroy **MUST** go on.

**Verification**: Unit tests remove the stand-in from the environment, then make its constructor throw, then make its listener attachment throw, and for each start a development-build client and a production-build client. The tests assert start returns, the development build shows one notice and the production build none, `setConsent` and `resetIdentity()` still act in the client, reach its connector and call the writer, a second client on the same stored snapshot applies the changes on its next backup check tick, and, for the listener case, the stand-in recorded a close. A test makes the post throw and asserts one logger call per failed post and the change at the client's connector. A test makes the listener attachment and then the close of that same channel throw, and asserts one logger call, for the close, and one development notice. A test makes the close throw at destroy and asserts one logger call and that every connector was still flushed and shut down; a test makes stopping the listener throw and asserts one logger call and that the close still ran.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-open`
- `cpt-frontx-telemetry-algo-tab-sync-announce`
- `cpt-frontx-telemetry-algo-tab-sync-close`

**Constraints**: `cpt-frontx-telemetry-constraint-browser-runtime`

**Touches**:
- Entities: `Tab message`

### Nothing After Destroy

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-destroy`

Destroy **MUST** close the channel after the shipped teardown, including the events manager's teardown and final send, and before any connector is asked to flush or shut down. Stopping the listener and closing the channel **MUST** each get one try. After destroy begins, nothing **MUST** be announced, and a call of the listener **MUST** do nothing.

**Verification**: A unit test gives the stand-in, a destroy hook, a spy on the events manager's teardown and a connector's flush and shutdown handlers one event log, destroys the client, and asserts the order: the destroy hook, the events manager's teardown, the close, the flush request, the shutdown request. Tests call `setConsent` and `resetIdentity()` from a destroy hook and after destroy and assert no post. Since a browser delivers nothing to a closed channel, a test calls the listener the stand-in captured directly, after destroy, with an event whose `data` is a reset message, and asserts the client's connector receives nothing and the storage stand-in records no call.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-close`
- `cpt-frontx-telemetry-algo-tab-sync-receive`
- `cpt-frontx-telemetry-flow-tab-sync-lifecycle`

**Touches**:
- Entities: `Tab message`

### Every Ordering Across Tabs Keeps The Three Promises

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-ordering`

Tab sync, the consent check and the tabs' identifier stores **MUST** keep three promises in every ordering of the tabs' events, within the limits of section 1.1 named here: a change in flight, a tab closed or destroyed before it applies a change, and a reset reaching a tab without a grant.
- Once a started tab has applied a reset, its own or one its consent check found, that tab never again stamps a device identifier or a session identifier that existed when the reset was made, within the session-start rule the identifier-storage feature defines.
- While at least one tab is started and every started tab's effective state is not granted, browser storage holds neither key. The exception is a pair left behind: by a tab destroyed while its effective state was granted, or, with storage seeded, by an earlier page load. The exception lasts until a started tab removes both keys, which happens when the tab starts not granted, when the tab calls `setConsent` and the call moves the tab's effective state from granted or into denied, when its consent check applies a state and the tab's effective state is not granted afterwards, and when the tab applies a reset, its own or one its check found, while not granted. The promise is checked after every event, whether or not a message is pending. Every tab in this test has a consent source and a consent writer over one shared stored snapshot, as `cpt-frontx-telemetry-dod-consent-source-ordering` defines.
- A forged or malformed message only makes a tab run its consent check, which applies the stored snapshot as the tab's next backup check would. With the stored snapshot unchanged, such a message never calls a connector or changes a tab's effective consent state, identity or device identifier, and tabs under the same effective consent state keep their whole pair. A malformed message leads to no connector call and no browser-storage call.

**Verification**: The test drives real clients, each tab a client on one browser-storage stand-in, one channel stand-in with held delivery and one Web Locks stand-in with held grants, under fake timers. Each test client has one connector whose `onRecord`, `onConsentChange` and `onIdentityChange` handlers are spies, so what reaches connectors is observable.

Events. Each tab's events are: start; `setConsent` granted, denied and unknown; `resetIdentity()`; record; destroy; a new client in a destroyed tab, as a page load; deliver the next pending message to that tab, outside any client call; grant the next pending Web Lock request of that tab; and a tick of that tab's backup check. Consent and reset calls can come before start. The channel's events are a reset message, a consent message and a malformed value, each posted from the test's own instance and pending for every tab with an open channel. An event that cannot apply at its place is left out of a sequence, since that sequence does what the shorter one does: a start of a started tab, a record, a delivery or a tick in a tab that is not started, a delivery with nothing pending, a lock grant with nothing waiting, a call in a destroyed tab, a new client in a tab that is not destroyed, and a channel event with no open channel. Tab symmetry is used: the first event of a sequence is always the first tab's. A destroyed tab's channel instance is closed, so its held messages are lost and a new client in that tab never receives them.

Parts, each its own test case with its own timeout, as in the identifier-storage ordering test:
- Exhaustive: every sequence of up to 4 events for two tabs and every sequence of up to 3 events for three tabs, with a fixed one-second gap between events and empty storage, once with `unsetCountsAsGranted` off and once on.
- Targeted: three started tabs, one reset in the first, its write granted, and its message delivered to the second and third in both orders, with every combination of gaps of 0 ms and 1 ms between the write and the two deliveries, then a record in each tab; once with the third tab granting before start, so all three are granted, and once with the third tab making no consent call before start, so it starts under the shared stored snapshot. The same with every message dropped, so the backup check carries the reset. A zero-millisecond case for the second promise: a granted tab is destroyed and another tab starts not granted in the same millisecond.
- Random walk: 300 seeded walks of 24 events, for two tabs and for three. Each gap is drawn from 0 ms, 1 ms, one second, one minute and one second more than the session duration, as the identifier-storage ordering test does, so session expiry is exercised. The walk runs with empty storage and with a stored device identifier and a valid session, each with `unsetCountsAsGranted` off and on, one test case for each tab count and setting.

The first promise's oracle:
- The test keeps every session and device identifier made by any client or present in browser storage, as the identifier-storage ordering test does. Its `crypto.randomUUID` spy records each identifier with the fake clock's time at minting, which is the start time of a session made then. The seeded session's start time comes from its stored record.
- When a tab calls `resetIdentity()`, the test takes, at the call's entry and before the store makes the new pair, the set of identifiers that exist then, with each session's start time. The test links that set to the reset marker the call made, which the store at the call or the write under the lock stores. A read or a write made inside a `setConsent` or `resetIdentity()` call is the store at the call, which applies nothing from the snapshot read, so the test applies nothing for that read or write.
- When a tab applies a reset, its own or one its consent check found, the tab's forbidden set grows by the set linked to that reset marker, less the sessions the identifier-storage feature's session-start rule allows. The forbidden set applies to that tab until it is destroyed; a new client in that tab, a page load, starts with none.

The test checks the first promise on every record, the second after every event, and the third on every forged or malformed event, through the connector spies and the storage stand-in. The check that a consent change in one tab takes effect in the others is stated in `cpt-frontx-telemetry-dod-consent-source-ordering`. A broken promise fails the test and prints the ordering.

**Implements**:
- `cpt-frontx-telemetry-algo-tab-sync-receive`
- `cpt-frontx-telemetry-algo-tab-sync-apply`
- `cpt-frontx-telemetry-algo-tab-sync-announce`
- `cpt-frontx-telemetry-algo-tab-sync-post-pending`
- `cpt-frontx-telemetry-algo-tab-sync-check-message`
- `cpt-frontx-telemetry-algo-tab-sync-close`

**Touches**:
- Entities: `Session`, `Record`, `Identifier storage mode`, `Tab message`

### The Package's Tests And Artifact Checks Pass

- [x] `p1` - **ID**: `cpt-frontx-telemetry-dod-tab-sync-checks-pass`

The package's tests **MUST** keep passing, and `cfs validate` **MUST** report no error.

**Verification**: The package's test run passes in full, and `cfs validate` reports 0 errors.

**Implements**:
- `cpt-frontx-telemetry-flow-tab-sync-consent-change`
- `cpt-frontx-telemetry-flow-tab-sync-reset`
- `cpt-frontx-telemetry-flow-tab-sync-lifecycle`
- `cpt-frontx-telemetry-flow-tab-sync-forged-message`

**Touches**:
- Entities: `Record`

## 6. Acceptance Criteria

- [x] A client without application connectors has no tab sync and behaves as shipped; a client with application connectors constructs no channel before start.
- [x] The channel's name comes from the shipped key builder with the scope `tab_sync` and the storage prefix, and clients with different prefixes do not hear each other.
- [x] The channel opens at start after dispatch opens and before the consent gate's start pass.
- [x] A posted message carries its kind and nothing else, no marker included.
- [x] Every valid own `setConsent` call after start and every own `resetIdentity()` that no connector handler made is announced after the consent write has stored the change, and a consent change the stored answer holds already is not announced; nothing is announced before start's step after the start pass or after destroy.
- [x] A reset called before start is stored once and announced right after the start pass; a consent state set before start is neither stored nor announced; nothing called before start is stored when the start pass throws or the client is destroyed during start.
- [x] A change the consent check applies is never stored or announced, and a call a connector handler makes is stored and not announced.
- [x] A message of either kind makes the receiving tab run its consent check; a reset is applied once, only when the reset marker changed, starts a new generation that drops the tab's pending records, passes a cleared identity change whatever the tab's consent state, and each tab makes its own new pair.
- [x] A throw from the gate while a received message is applied is caught and logged by tab sync and does not reach the channel.
- [x] A consent message is handed to the client, which reads the consent source as the consent-source feature defines.
- [x] Anything on the channel that is not a tab message is ignored, and fields besides `kind` are never read.
- [x] A forged consent or reset message only makes a tab run its consent check: with the stored snapshot unchanged no connector is called, the identity and the device identifier stay as they were, and tabs under the same effective consent state keep their whole pair.
- [x] When the channel cannot be opened, the client starts, its own changes act in its own tab and are stored, the other tabs find them on their backup check, and the development build shows one notice; failed posts and closes are logged.
- [x] Destroy closes the channel first among the steps it adds, and nothing is applied afterwards.
- [x] The ordering test finds no ordering that breaks the three promises.
- [x] The package's tests pass and `cfs validate` reports no error.
