---
status: proposed
date: 2026-12-17
description: Architecture decision that a consent answer the client cannot read pauses the consent gate, with nothing released, added, cleared or stored because of the failure, instead of counting as a denial.
---

# Pause When The Consent Answer Cannot Be Read

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [A pause](#a-pause)
  - [Counting a failed read as a denial](#counting-a-failed-read-as-a-denial)
  - [Keeping the last answer read](#keeping-the-last-answer-read)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-telemetry-adr-unreadable-consent-answer-pauses`

## Context and Problem Statement

The client reads the application's consent source at start, on every tab message, on a backup check every second, and before each release portion. The source is application code over some store, often browser storage. It can throw, for example when storage is blocked or a stored value does not parse, or return something that is not a consent snapshot. The client then does not know the answer. A denial is safe but destructive: it empties the pending list, clears the identity, starts a new generation and removes the stored identifiers, and the next successful read can grant again. A source that fails from time to time would sign the user out each time. What does the client do while it cannot read the answer?

## Decision Drivers

* A failing source must never end in a grant.
* Connectors must not send while the client does not know the answer.
* A passing failure should not cost the identity, the identifiers or the records the user may have allowed.
* The failure must be visible in development, without a notice for every read.

## Considered Options

* A pause
* Counting a failed read as a denial
* Keeping the last answer read

## Decision Outcome

Chosen option: **A pause**, because it stops delivery as a denial does but changes nothing that the next successful read cannot settle.

The rule is:

* A read at start or in a consent check that throws or returns something that is not a snapshot pauses the gate. A failed read at the call, or in the write under the lock, does not pause; it leaves the change to that write, or unsaved. At start, a result with a valid state that lacks a revocation or a reset marker locks the gate instead; any other result that is not a snapshot, and every bad result of a consent check after start, is a pause.
* During the pause the pending list stays as it is, within its limits: nothing is released and nothing is added. Records made during the pause are dropped.
* Connectors are told the state is unknown once per pause, not once per failed read, and only when the effective state before the pause was granted or unknown; a pause that starts under a denial tells them nothing. An `identify` during the pause reaches no connector and is handled when the pause ends.
* The identity and the identifiers stay in memory. Storage is not read, written or cleared because of the failure. A denial the application sets during the pause applies in full at once.
* The pause ends at the first successful read. With unchanged markers, granted resumes the release and unknown resumes holding, unless an unsaved own change of the tab stands, whose state then applies. A denial, or a changed revocation marker, empties the list.
* A failing source never ends in a grant.
* Repeated failures raise a development notice at a limited rate, one at the first failure of a pause and at most one a minute after it.
* At start, a source that cannot be read leaves the client paused: the effective state is unknown towards connectors, nothing is held and nothing is passed, and the identifier store and the start notice wait for the first successful read.

### Consequences

* Good, because a passing failure costs neither the identity, nor the identifiers, nor the pending records.
* Good, because a failing source never leads to a grant, and a denial found when the pause ends still empties the list.
* Good, because storage is left alone, so a failure of the application's store does not spread into the package's keys.
* Bad, because records made during the pause are dropped, also those the user would have allowed.
* Bad, because connectors see unknown during the pause, and the connector contract has to say that unknown means stop sending and keep what is held.
* Bad, because the paused state adds paths to test at start, during a release and at page close.

### Confirmation

* Unit tests with a source that throws assert that connectors get unknown once, that nothing is released or added, that records made during the pause are dropped, that storage is not touched, and that the first successful read resumes the release, keeps holding, or empties the list, by its state and markers.
* A unit test with a source that fails at start asserts that connectors get unknown and nothing is held or passed.
* A unit test asserts that a source that fails and then answers granted with a changed revocation marker leads to a denial first, never to a grant alone.

## Pros and Cons of the Options

### A pause

* Good, because it is safe while the failure lasts and loses little when it ends.
* Bad, because it is a third behaviour beside granted and denied.

### Counting a failed read as a denial

* Good, because it is the simplest rule and the safest one while the failure lasts.
* Bad, because every failure clears the identity, starts a new generation, empties the pending list and removes the stored identifiers, so a source that fails from time to time signs the user out each time.
* Bad, because storage is cleared because of the failure itself.

### Keeping the last answer read

* Good, because nothing changes for connectors.
* Bad, because a tab that cannot read cannot learn of a denial made in another tab, and keeps delivering under a grant the user has withdrawn.

## More Information

The pause is stated in the DESIGN, in the consent gate and the client; the identifier store states what it does during a pause. The connector duties on unknown are in the connector contract of the DESIGN's interface section.

## Traceability

- **PRD**: [../PRD.md](../PRD.md)
- **DESIGN**: [../DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements or design elements:

* `cpt-frontx-telemetry-fr-consent-gate` — a connector receives no record while the client does not know the answer, and a failing source never ends in a grant.
* `cpt-frontx-telemetry-fr-identity-consent` — a read that fails does not clear the identity or replace the identifiers.
* `cpt-frontx-telemetry-interface-connector` — a connector stops new sends and keeps what it holds on unknown.
* `cpt-frontx-telemetry-component-consent-gate` — owns the pause.
* `cpt-frontx-telemetry-component-client` — enters the pause on a failed read and ends it on a successful one.
* `cpt-frontx-telemetry-component-identifier-store` — neither reads, writes nor removes stored identifiers during a pause.
