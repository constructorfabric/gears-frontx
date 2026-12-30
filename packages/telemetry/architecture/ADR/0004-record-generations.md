---
status: proposed
date: 2026-12-17
description: Architecture decision that a reset or an applied denial starts a new generation, that every record and flow attempt carries the generation it was made in, and that one of an older generation is dropped wherever it is.
---

# Drop Records And Flow Attempts Made Before A Reset Or A Denial

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [Generations, and dropping what is older](#generations-and-dropping-what-is-older)
  - [Passing earlier records with the next identity](#passing-earlier-records-with-the-next-identity)
  - [Passing earlier records without an identity](#passing-earlier-records-without-an-identity)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-telemetry-adr-record-generations`

## Context and Problem Statement

Records and flow attempts can outlive the user they were made for. Records wait in the pending list while consent is unknown or while a release runs. A microfrontend's reporter keeps records for up to a second before it hands them over, and is not told of a reset. A flow attempt spans many calls. The shell adds the user's identity when a record reaches it, not when it was made. So when one user signs out and the next signs in, or consent is denied and later granted, a record made before can reach a connector with the next user's identity, or with none. What happens to records and flow attempts made before a reset or an applied denial?

## Decision Drivers

* A record made for one user must never reach a connector attributed to another.
* A record made before a denial must not reach a connector after a later grant.
* One flow attempt must never carry two users, in the shell or inside a microfrontend.
* The rule has to hold for records a microfrontend made, which reach the shell later.
* It must be checkable at every place a record can wait.

## Considered Options

* Generations, and dropping what is older
* Passing earlier records with the next identity
* Passing earlier records without an identity

## Decision Outcome

Chosen option: **Generations, and dropping what is older**, because it is the only option under which no record crosses from one user to the next, wherever it waited.

The rule is:

* The client keeps a generation number. A reset it applies, its own, another tab's or one implied by identifying a different user, and every denial that changes its effective state to denied, made in this tab or found by the consent check or the consent write, start a new generation. No two clients of one page load share a generation: every client takes its generations from one counter the page keeps, so a record or a flow attempt stamped under one client, for example a client the shell destroyed and replaced, never matches another client's generation and is dropped as one of an older generation is.
* Every record carries the generation it was made in, beside it and outside its fields. A record of an older generation is dropped wherever it is: on arrival at the consent gate, in the pending list, and in a reporter's payload that arrives late. It is never passed with the next user's identity, and never passed without one.
* A microfrontend's record carries the generation and the page reference from the moment it was made. The reporter reads both from the shell through a report-context function the wiring supplies, and drops a record it cannot stamp. The receiver checks them and does not assign them.
* A flow tracker takes the generation at `start` and checks it on every later call. After a change the attempt records nothing, neither a cancel nor a completion, and every call but `start` is refused until the next `start`.
* Identifying a different user than the one the client knows counts as a full reset followed by the identify, with a development notice. Identifying after anonymous use, and identifying the same user again, are not resets.

### Consequences

* Good, because no record made before a reset or a denial reaches a connector after it, from the shell or from a microfrontend.
* Good, because one comparison at every waiting place covers a reset and a denial.
* Good, because one attempt identity never carries two users, inside a microfrontend too.
* Good, because the page reference travels with the record, so a record handed over after a navigation still points at the page it was made on.
* Bad, because records made just before a sign-out are lost when they were still pending or in a reporter's buffer, also when the user had allowed them.
* Bad, because a flow attempt that spans a reset ends with no record, so a backend sees it as incomplete.
* Bad, because the reporter needs a report-context function from the template wiring, and drops every record it cannot stamp. The templates share one value for telemetry from the shell with a microfrontend, the shell client's report context or none, which gives the reporter both the accepts-reports answer and the report context, and the templates' wiring has to keep that value current.
* Bad, because an application that identifies a different user without a reset first gets a reset it did not ask for, with a development notice.

### Confirmation

* Unit tests assert that a reset and a denial each empty the pending list and that a record built before them is dropped at the gate; that the receiver drops an entry of an older generation and logs the count; that a flow tracker in the shell and one in a microfrontend each refuse every call but `start` after the generation changed, and record nothing for it; that the reporter drops a record when the report-context function has no answer; and that identifying a second user resets before it identifies.

## Pros and Cons of the Options

### Generations, and dropping what is older

* Good, because the check is one comparison of two numbers, at every place a record can wait.
* Good, because it covers a denial and a reset with the same rule.
* Bad, because records the user had allowed are lost when they were made just before the change.

### Passing earlier records with the next identity

* Good, because no record is lost.
* Bad, because the previous user's actions are attributed to the next user, which is what a reset exists to prevent.
* Bad, because a record made before a denial can reach a connector after a later grant.

### Passing earlier records without an identity

* Good, because fewer records are lost, and the actions still count anonymously.
* Bad, because the records still carry the previous user's session, device identifier and context, from which a backend can link them back.
* Bad, because a microfrontend's flow attempt goes on across the reset, so its later records carry the same attempt identity under the next user.
* Bad, because every pending record has to be rebuilt without the user fields at each reset, since it is already frozen.

## More Information

Where the generation lives, what advances it, where it is checked and how the reporter learns it are stated in the DESIGN, in the consent gate, the events manager, the flow tracker, the microfrontend reporter and the microfrontend receiver. The receiver also checks a reported record's production time, which drops a record made at a time when the shell dropped its own records, for example while consent was denied, because a grant does not start a new generation.

## Traceability

- **PRD**: [../PRD.md](../PRD.md)
- **DESIGN**: [../DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements or design elements:

* `cpt-frontx-telemetry-fr-identity-consent` — no record made before a reset reaches a connector with the next user's identity or without one.
* `cpt-frontx-telemetry-fr-consent-gate` — no record made before a denial reaches a connector after a later grant.
* `cpt-frontx-telemetry-fr-flow-events` — an attempt ends with no record when the generation changes.
* `cpt-frontx-telemetry-fr-mfe-reporting` — a microfrontend record carries the shell's generation and page reference from the moment it was made.
* `cpt-frontx-telemetry-interface-mfe-report-payload` — each entry carries its generation and page reference.
* `cpt-frontx-telemetry-component-consent-gate` — keeps the generation and drops older records.
* `cpt-frontx-telemetry-component-flow-tracker` — checks the generation on every call.
* `cpt-frontx-telemetry-component-mfe-reporter` — stamps the generation and page reference.
* `cpt-frontx-telemetry-component-mfe-receiver` — checks them on every entry.
