---
status: proposed
date: 2026-12-17
description: Architecture decision that every tab learns of a denial or an identity reset by comparing two markers the package makes and stores with the consent answer through the means the application gives, read on a tab message, on a backup check every second, before each release portion and when a suspended page runs again, with every write under an exclusive Web Lock and a denial or a reset also stored at the call.
---

# Learn Of Another Tab's Denial Or Reset From Stored Markers

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [Markers the package makes and stores through the application's writer under a Web Lock, compared on a message, on a timer, before a release and on resume](#markers-the-package-makes-and-stores-through-the-applications-writer-under-a-web-lock-compared-on-a-message-on-a-timer-before-a-release-and-on-resume)
  - [Markers the application makes and stores itself, under its own lock, with the package only reading them](#markers-the-application-makes-and-stores-itself-under-its-own-lock-with-the-package-only-reading-them)
  - [Tab messages alone](#tab-messages-alone)
  - [A store owned by the package](#a-store-owned-by-the-package)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-telemetry-adr-cross-tab-consent-markers`

## Context and Problem Statement

A consent change and an identity reset made in one tab must take effect in every other open tab of the application, within a limit the DESIGN fixes at one second for a visible page. A tab message carries only its kind, because any script on the origin can post one. A message can also be lost: the browser can suspend the page, an environment can lack `BroadcastChannel`, and a tab reads the answer as it is when it reads, so a denial followed at once by a grant reads as granted. A tab that misses a denial keeps its identity and the records it made before the denial. A tab that misses a reset keeps stamping the previous user. How does another tab learn, reliably, that a denial or a reset happened, while the application chooses where its consent answer is kept and the package keeps no store of its own?

## Decision Drivers

* A missed denial or reset must be found, not just usually delivered.
* The application asks for consent and chooses where the answer is kept. The package keeps no store of its own.
* A forged message must not change the state or reset the user.
* Two tabs that change the stored answer at the same time must not lose a denial or a reset, and should not lose each other's other changes.
* A denial or a reset must survive the page unloading right after the call that makes it.
* A mistake in the marker rules or in the locking loses a denial in other tabs without any sign, so the rules should be implemented once.
* The cost to an adopting application stays small.
* The browser requirements stay close to the package's floor.

## Considered Options

* Markers the package makes and stores through the application's writer under a Web Lock, compared on a message, on a timer, before a release and on resume
* Markers the application makes and stores itself, under its own lock, with the package only reading them
* Tab messages alone
* A store owned by the package

## Decision Outcome

Chosen option: **Markers the package makes and stores through the application's writer under a Web Lock, compared on a message, on a timer, before a release and on resume**, because it is the only option that finds a lost or merged change and ignores a forged message, implements the marker rules once, and leaves the answer where the application keeps it.

The rule is:

* The stored answer carries two opaque markers. The revocation marker changes on every change into denied and on a denial over a stored denied state whose marker the denying tab does not know as a denial, one it neither made nor learned from another tab, unless the denying tab has no baseline yet, is never reused, and is not changed by a grant, unless the grant supersedes an unwritten denial of its tab and stores that denial's marker. The reset marker changes on every identity reset, explicit or implied by identifying a different user, and survives the closing of every tab. Both are compared for equality only.
* The application gives the means to read the answer and both markers as they stood at one moment, a synchronous consent source, and the means to store them, a synchronous consent writer. It keeps them where it chooses.
* The package makes the markers and stores every change made through it, by `setConsent`, a reset or a different-user `identify`, through the writer. It does so under an exclusive Web Lock named from the storage prefix by the storage key builder, `telemetry_<prefix>_consent`: it reads the snapshot, updates it and stores it inside the lock, with no network call and no connector handler inside. The package offers this locked update, and the application never takes the lock itself. A change of the stored answer made around the system is outside these rules.
* A denial or a reset a tab makes after start, in a client whose gate is not locked, is also stored at the call, and a reset called before start is stored the same way at the step right after the start pass: the package reads the snapshot, builds the next one with the change's new marker, and stores it through the writer synchronously, before it asks for the lock. Inside the lock it reads again; when the stored marker of the change's kind differs from the one the store at the call replaced it writes nothing more, and when the replaced marker is back it stores the change by the rules above with the same marker, so other tabs see one change. When the read or the write at the call fails, the change waits for the write under the lock. A grant and a change to unknown are stored under the lock only, except that a reset stores a change to unknown of the tab that still waits for its lock with it at the reset's call. The tab message follows the write under the lock.
* A tab compares the markers it reads with the ones it last applied: on a tab message, on a backup check every second while its page runs, before each release portion, before a record passes at once and at the start of an `identify` and of a `setConsent` that is not a denial, each when the last check is more than one second old, and when a suspended page runs again, on `visibilitychange` to visible and on `pageshow`. The first successful read at start sets the baseline and replays nothing.
* A changed revocation marker, while the tab's effective state is not denied, means the tab missed a denial, whatever the answer it reads. It closes delivery, empties the pending list, clears the identity, starts a new generation, makes a new identifier pair for the page, and tells connectors denied and then the current state. It does not remove the stored pair for this, because another tab may have stored a valid one after a later grant; the marker rule decides whether it is taken up. A changed reset marker means the tab missed a reset; it applies the reset once and does not announce it.
* Tab messages still carry only their kind. They make the change faster and are not relied on.
* The identifier store records the markers beside the stored pair and takes up only a pair whose markers equal the current ones.
* A client with application connectors has a locked gate, with one development notice, when it has no consent source, no consent writer, or no Web Locks, or when the read at start returns a valid state without both markers. Every other bad result, and every bad result of a consent check after start, is a pause, as [ADR/0005](./0005-unreadable-consent-answer-pauses.md) records.

### Consequences

* Good, because a denial or a reset survives a page that unloads right after the call, such as a consent banner that reloads after a denial or a sign-out that redirects after a reset.
* Good, because a lost message delays a change by about a second while the page is visible, and in any page nothing reaches a connector on a check older than one second, except a consent or identity change passed from a connector handler, from the consent source or the consent writer, or while a consent write of the tab is outstanding, and a paused gate passes no record, no identity and no grant; an `identify` and a `setConsent` that is not a denial run the check first when the last one is older, and a grant or unknown whose check finds another tab's denial is refused.
* Good, because a denial followed at once by a grant is still applied as a denial.
* Good, because a forged message only makes a tab run its consent check, which applies nothing the tab's next backup check would not apply; with the stored snapshot unchanged it changes no consent state, identity or device identifier.
* Good, because the stored identifier pair is tied to the markers, so a pair from before a reset or a denial the package applied is never taken up after it, apart from a pair a tab that has not yet applied the change writes between another tab's two writes, which is taken up at most until the next write of either tab. A pair an earlier version kept carries no marker, because that version had no consent gate and no reset; it is taken over at the first start under a stored grant, also when the user signed out or withdrew consent while that version ran.
* Good, because the marker rules and the locked update live in one place, the package, and a reset implied by `identify` stores its marker like any other.
* Good, because the package still keeps no store of its own, and the application chooses where its answer lives.
* Bad, because an adopting application gives the means to read and to store two more values with its answer, together and synchronously. An application that keeps its answer on a server needs a synchronous local copy.
* Bad, because a change of the stored answer made around the system is not covered.
* Bad, because a denial over a stored denial makes no marker when the denying tab already knows the stored denial or has no baseline yet, so a grant another tab asked for after it learned that denial, and could not store, survives the further denial and is stored later. Closing this case needs the application to tell an explicit answer of the user from a call that only repeats the stored answer, and `setConsent` carries no such difference: a marker for every repeated denial would keep two tabs that repeat each other's stored answer writing without end.
* Bad, because a client with application connectors needs the Web Locks API, and has a locked gate without it. Web Locks needs Firefox 96, one version above the floor that `crypto.randomUUID` sets.
* Bad, because a write under the lock is asynchronous. The tab applies its own change at once, and its consent check waits until its write has finished. A grant or a change to unknown made right before the page unloads can stay unstored.
* Bad, because the write at the call runs outside the lock, so a concurrent change by another tab can be displaced by it. This costs less than a lost denial.
* Bad, because another tab's write that read the answer before the store at the call can displace that store. When the page then unloads before its write under the lock, the denial or the reset is lost, and while it is displaced a tab that had applied it can pass records under the displacing answer.
* Bad, because a store at the call for a reset, made from a read older than another tab's finished denial, replaces that denial. The denying tab has taken its denial as stored, so it applies the stored grant at its next check although its page still runs. The whole denial, its write under the lock included, must land between the other tab's read and its store, which takes two browser processes or a read that is stale across processes. A denial whose write under the lock is still pending is stored again.
* Bad, because the design assumes that the application's store shows a write to every tab's next read. Across browser processes a browser may show it a moment later, and a tab then finds the change on its next check.
* Bad, because every tab reads the source once a second while its page runs.
* Bad, because the stored pair and its markers are separate storage keys and are not written in one step.

### Confirmation

* Unit tests with two clients on one storage prefix and no `BroadcastChannel` assert that a denial and a reset in one reach the other through the backup check.
* A unit test makes a denial and then a grant before the second client reads, and asserts that the second client applies the denial, empties its pending list and calls `onIdentityCleared` with `consent-revoked`.
* A unit test posts a reset message without changing the stored marker and asserts that nothing happens.
* A unit test runs two writes at once and asserts that the stored snapshot keeps both changed markers.
* Unit tests call `setConsent('denied')` and `resetIdentity()` with the lock not yet granted and assert that the writer has stored the new marker before the call returns, and that a client started on that stored answer starts denied, or does not take up the pair from before the reset.
* Unit tests assert a locked gate without a writer, with a start read that has no markers, and in an environment without `navigator.locks`, and a pause for a read without markers after start.
* The package's browser end-to-end test measures the one-second limit with two pages in one browser context that share one `localStorage`, with tab messages dropped.

## Pros and Cons of the Options

### Markers the package makes and stores through the application's writer under a Web Lock, compared on a message, on a timer, before a release and on resume

* Good, because a change is found from the stored answer, whatever happened to the message.
* Good, because a message has no meaning of its own, so it can be forged without effect.
* Good, because the package makes the markers and runs the locked update, so an application only reads and stores three values together.
* Bad, because the application gives a writer as well as a source.
* Bad, because the Web Locks API joins the browser requirements of a client with connectors.

### Markers the application makes and stores itself, under its own lock, with the package only reading them

* Good, because the package surface is smaller: one source, no writer, and no locking code in the package.
* Good, because the application controls every write to its store.
* Bad, because every application must implement the marker rules and the locked update correctly. A reused revocation marker or an update outside the lock loses a denial in other tabs, and the package cannot detect it.
* Bad, because a reset, and a reset implied by `identify` with a different user, must change the reset marker. The package cannot store that marker without a writer, so the application would have to follow every reset path itself.

### Tab messages alone

* Good, because the application only gives the means to read its answer, and nothing else joins the browser requirements.
* Bad, because a lost message leaves a tab on a denial it never applies, or on the previous user, for the life of the page.
* Bad, because a denial followed at once by a grant reads as granted, so the tab never applies the denial and keeps the identity and the records from before it.
* Bad, because any script on the origin can post reset messages as often as it likes, and each one resets every open tab.

### A store owned by the package

* Good, because the application gives nothing for consent beyond its calls, and the package could follow `storage` events.
* Bad, because the package chooses where consent is kept. An application that keeps it elsewhere, for example in a cookie its server reads or in a consent platform, holds two copies that can disagree.
* Bad, because keeping consent becomes part of the package, which the PRD leaves to the application.

## More Information

The snapshot shape, the configuration fields, the lock name, the backup check and the order in which a tab applies what it reads are stated in the DESIGN, in the client, the consent gate, the identifier store and tab sync. The sequence `cpt-frontx-telemetry-seq-cross-tab-consent` shows a denial and a reset reaching another tab.

## Traceability

- **PRD**: [../PRD.md](../PRD.md)
- **DESIGN**: [../DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements or design elements:

* `cpt-frontx-telemetry-fr-consent-gate` — a consent change reaches every other open tab within the limit the DESIGN fixes, through the stored answer, and the package keeps no store of its own.
* `cpt-frontx-telemetry-fr-identity-consent` — a reset reaches every other open tab through the reset marker, and a pair from before it is never taken up, apart from a pair a tab that has not yet applied the change writes between another tab's two writes, which is taken up at most until the next write of either tab.
* `cpt-frontx-telemetry-fr-device-identity` — the stored pair is kept with its markers, and a pair an earlier version stored is taken over only at a start under a stored grant whose markers are both empty.
* `cpt-frontx-telemetry-constraint-browser-runtime` — the Web Locks API joins the floor for a client with application connectors.
* `cpt-frontx-telemetry-component-client` — reads the snapshot, runs the consent check and owns the write under the lock.
* `cpt-frontx-telemetry-component-tab-sync` — its messages carry only their kind and trigger the consent check.
* `cpt-frontx-telemetry-component-identifier-store` — records the markers beside the pair.
* `cpt-frontx-telemetry-seq-cross-tab-consent` — shows the decision at work.
