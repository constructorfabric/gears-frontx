---
status: proposed
date: 2026-12-17
description: Architecture decision that the consent gate releases pending records in portions of at most 100, each in a later browser task, passes a record at once only when nothing is pending, and promises no connector handler call inside the recording call or the consent call.
---

# Release Pending Records In Scheduled Portions

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [Scheduled portions in later tasks, with an immediate path when nothing is pending](#scheduled-portions-in-later-tasks-with-an-immediate-path-when-nothing-is-pending)
  - [Synchronous release inside the consent call, and synchronous dispatch inside every recording call](#synchronous-release-inside-the-consent-call-and-synchronous-dispatch-inside-every-recording-call)
  - [Every record scheduled, with no immediate path](#every-record-scheduled-with-no-immediate-path)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-telemetry-adr-scheduled-release-of-pending-records`

## Context and Problem Statement

The consent gate keeps the records produced while consent is unknown, up to 1000 of the shell's own records and 500 from microfrontends, so that they reach connectors if the user grants consent. When the grant comes, every one of those records has to be passed to every connector. Connector handlers are application code and run synchronously. A denial has to stop delivery at once, also when a handler asks for it or when the tab finds it by reading the stored answer while records are still being passed. When does the package call connector handlers for pending records, and what may a connector assume about the call it runs in?

## Decision Drivers

* A consent call usually comes from a click on a consent banner. Its cost must not grow with the number of pending records times the number of connectors.
* A denial must stop delivery before the next record, and before the next connector of the same record.
* Records reach connectors in the order they arrived at the gate, and none twice.
* Pending records should still be passed when the page is hidden or closes under a grant, as far as the browser allows.
* Most records are made while consent is granted and nothing waits. Those should not wait either.
* The mechanism stays small enough to test task by task.

## Considered Options

* Scheduled portions in later tasks, with an immediate path when nothing is pending
* Synchronous release inside the consent call, and synchronous dispatch inside every recording call
* Every record scheduled, with no immediate path

## Decision Outcome

Chosen option: **Scheduled portions in later tasks, with an immediate path when nothing is pending**, because it bounds the work of every task, lets a denial take effect between portions and between connectors, and costs nothing when nothing waits.

The rule is:

* The consent call applies the new state and passes the consent change and any held identity to connectors at once, after the consent check the client runs first, for a state other than denied, when its last check is more than one second old; a grant or unknown whose check finds another tab's denial is refused and discarded, and the tab takes the state the check read. It schedules the release and passes no record.
* A release passes the pending list in portions of at most 100 records, each in a later browser task. The gate schedules a portion by posting a message on a `MessageChannel`. A timer is not used, because browsers clamp nested timers and throttle timers in hidden pages; a timer of 0 ms is used only where `MessageChannel` is missing. A microtask chain is not used, because it would run the whole list in the task that scheduled it.
* One release runs at a time. Before each portion the client reads the consent snapshot and compares its markers, and the portion runs only while consent is effectively granted.
* A record leaves the pending list before it is passed and is never passed twice. A record that arrives while records are pending goes behind them.
* A record that arrives when nothing is pending, no gate operation is running, no consent write of the tab is outstanding and consent is granted is passed at once, in the caller's stack. A record that arrives under a grant while a consent write is outstanding goes into the pending list and is released after the write and the consent check. A record that arrives under a grant while a gate operation runs goes into the pending list, and a release is scheduled when that operation ends.
* A denial, unknown, a reset or a different-user identify that a handler asks for stops delivery at once, also between two connectors of one record, and nothing is replayed. A denial empties the pending list.
* When the page becomes hidden or closes under a grant, the gate passes the pending records in one pass in that task, through the same checks, before connectors get the flush request.
* The package promises neither that a record handler runs inside the recording call nor that a held record is passed inside the consent call.

### Consequences

* Good, because no task passes more than 100 records, whatever the list holds, so a grant does not stall the page.
* Good, because a denial, or a change the consent check finds, takes effect between two portions, and a denial a handler asks for takes effect before the next connector.
* Good, because a record made while consent is granted and nothing is pending reaches connectors in the same task, so most records see no delay.
* Neutral, because order is kept: the immediate path is taken only when nothing is pending.
* Bad, because a connector runs in two kinds of call and cannot rely on running inside the recording call, for example to read state the application set just for that call.
* Bad, because records released after a grant reach connectors some tasks after the call that granted, 15 tasks for a full list.
* Bad, because one connector can have received a record that the next one does not get, when a denial, unknown or a reset falls between them.
* Bad, because page close needs its own pass, which is one more path to test.

### Confirmation

* Unit tests assert that a grant passes no record inside the consent call; that pending records arrive in later tasks, at most 100 in each task, in arrival order; that a denial a handler asks for in the middle of a portion stops before the next connector; that a record arriving while records are pending goes behind them; that a record arriving with nothing pending reaches a connector inside the recording call; and that the page-hide pass passes every pending record before the flush request.
* The connector contract and the connection guide state that a handler may run in either kind of call.

## Pros and Cons of the Options

### Scheduled portions in later tasks, with an immediate path when nothing is pending

* Good, because the work of each task is bounded, and the consent check runs between portions.
* Good, because the usual case costs no scheduling at all.
* Bad, because there are two paths, and the conditions for the immediate path must stay exact to keep the order.

### Synchronous release inside the consent call, and synchronous dispatch inside every recording call

* Good, because it is the simplest to state: a handler always runs inside the call that caused it, and the order follows the calls.
* Good, because a connector can rely on running in the user's task.
* Bad, because a grant runs up to 1500 records times every connector inside the consent call, on the click that granted.
* Bad, because a denial found by reading the stored answer cannot take effect until the release ends, since nothing else runs in between.
* Bad, because a slow handler holds up the consent call and the banner that made it.

### Every record scheduled, with no immediate path

* Good, because there is one path, and handlers always run in a task of their own.
* Bad, because every record waits at least one task, and a record made just before the page closes depends on the page-hide pass.
* Bad, because records sit in the pending list even while consent is granted, so its limits can drop records under load where the other options would not.

## More Information

The two limits, the portion size and the page-hide pass are stated in the DESIGN, in the consent gate component. The portion size of 100 is the limit `cpt-frontx-telemetry-fr-consent-gate` asks the DESIGN to fix for passing held records, and equals the largest payload a microfrontend's reporter hands over.

## Traceability

- **PRD**: [../PRD.md](../PRD.md)
- **DESIGN**: [../DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements or design elements:

* `cpt-frontx-telemetry-fr-consent-gate` — records produced while consent is unknown reach connectors after a grant, within the limits the DESIGN fixes, in scheduled portions.
* `cpt-frontx-telemetry-fr-connectors` — every passed record goes to every connector, in the order it arrived at the gate.
* `cpt-frontx-telemetry-fr-mfe-no-loss-on-removal` — the page-hide pass passes the pending records before connectors get the flush request.
* `cpt-frontx-telemetry-nfr-non-blocking-emission` — the pending list stays within its limits during a release, and no task passes more than 100 records.
* `cpt-frontx-telemetry-interface-connector` — a handler may run inside the recording call or in a later task, and the contract promises neither.
* `cpt-frontx-telemetry-principle-recording-never-fails-caller` — a handler's time is the caller's only on the immediate path.
* `cpt-frontx-telemetry-component-consent-gate` — owns the pending list, the release and the page-hide pass.
* `cpt-frontx-telemetry-component-connector-dispatch` — stops between two connectors when delivery closes.
* `cpt-frontx-telemetry-seq-connector-delivery-under-consent` — shows the release after a grant.
