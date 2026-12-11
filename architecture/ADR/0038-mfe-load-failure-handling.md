---
status: accepted
date: 2026-12-10
description: "Decides that a microfrontend load hardcodes no failure rules: an abstract errors-handling strategy, required by the handler, runs every operation of the load, and failures are public typed subclasses of the load error that the default strategy recognises by class."
---

# How Should the Failures of a Microfrontend Load Be Handled?

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [An abstract strategy that runs the work, with public typed errors](#an-abstract-strategy-that-runs-the-work-with-public-typed-errors)
  - [A closed union of failure kinds with a `switch` in the loader](#a-closed-union-of-failure-kinds-with-a-switch-in-the-loader)
  - [String identifiers on failures with rules keyed by them](#string-identifiers-on-failures-with-rules-keyed-by-them)
  - [A separate failure hierarchy](#a-separate-failure-hierarchy)
  - [A rule layer on top of the strategy](#a-rule-layer-on-top-of-the-strategy)
  - [A realm-wide strategy on the shared cache](#a-realm-wide-strategy-on-the-shared-cache)
  - [A polymorphic operation context](#a-polymorphic-operation-context)
  - [Cancelling a timed-out attempt's requests](#cancelling-a-timed-out-attempts-requests)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-adr-mfe-load-failure-handling`

## Context and Problem Statement

A microfrontend load is a sequence of operations that can fail: the load attempt (manifest, entry module, shared units, chunks), lazy imports, the host's manifest provision, module evaluation and the stylesheet wait. The loader embeds one set of rules for them: which failures it repeats, how often, with what delay, and which it surfaces at once. A host cannot change those rules, a failure reaches the caller as a plain load error from which the cause or the kind of failure is hard to recover, and some operations (module evaluation, manifest provision) have no rule at all. How should a load decide what happens when its own work fails, so that the policy is the host's to choose, the failures are distinguishable, and the loader stays free of retry rules?

## Decision Drivers

* The loader carries mechanism, not policy: a host can replace what happens on failure without changing the loader.
* Every failure a load can raise is distinguishable by a caller and keeps its cause.
* One extension point, not several layered ones.
* A host that replaces the policy does not carry the default in its bundle (`cpt-frontx-adr-mfe-load-isolation`, `cpt-frontx-adr-mfe-runtime-public-surface`).
* In-flight requests are shared between loads, so one load's failure handling must not break another load.
* Loads in independently loaded package copies of the runtime must not couple through errors (`cpt-frontx-adr-shared-dep-cache-reach`).

## Considered Options

* **An abstract strategy that runs the work, with public typed errors** — the handler requires an `ErrorsHandlingStrategy`; the loader passes it whole operations and the strategy decides to repeat, delay, fail or, for optional work, go on.
* **A closed union of failure kinds with a `switch` in the loader** — the loader enumerates failure kinds and decides in one place.
* **String identifiers on failures with rules keyed by them** — failures carry a `type` string and rules name a `failureType`.
* **A separate failure hierarchy** — a `LoadFailure` class tree next to `MfeLoadError`.
* **A rule layer on top of the strategy** — rule classes (retry, fail, by HTTP status) and a backoff abstraction composed by a rule-based strategy.
* **A realm-wide strategy on the shared cache** — the first handler to provide a strategy governs the loads of every handler.
* **A polymorphic operation context** — each operation passes a context object describing what it is, so the strategy can branch on it.
* **Cancelling a timed-out attempt's requests** — the loader aborts requests when an attempt times out.

## Decision Outcome

Chosen option: **an abstract strategy that runs the work, with public typed errors**, because it is the only option that moves the whole failure policy out of the loader through a single extension point while keeping the failures open to new kinds and recognisable by type.

**The abstraction.** The loader hardcodes no retry rules. An abstract `ErrorsHandlingStrategy` runs the work itself. `execute` runs work whose result the load needs and resolves with that result or rejects. `executeOptional` runs work the load can go on without and may resolve even when the work failed. Neither takes a context parameter; a strategy that must tell operations apart later gains a non-abstract method that delegates to `execute`, so existing strategies keep working.

**Scope.** Everything a load does goes through the strategy: load attempts, lazy imports, manifest provision, module evaluation and the stylesheet wait. Module evaluation runs inside the load-attempt operation that `execute` runs, so a module whose own evaluation throws reaches the strategy as an `EvaluationLoadError` through that attempt, while a failed request of a lazy import the evaluation awaits reaches it as the typed error of that request. A lazy import resolved after its load has completed is one operation of the strategy; a lazy import made while its load attempt is still running is part of that attempt, so its failure fails the attempt and the strategy repeats the attempt as a whole. The strategy wraps whole operations, never single requests. The stylesheet wait is the mount-time gate: it is started at mount without being awaited, so the mount wrapper stays synchronous, and it runs through `executeOptional`; a strategy whose `executeOptional` rejects leaves the screen unrevealed until the container's next mount or unmount. The load-time stylesheet preload is a hint and stays outside the strategy. A lazy import has no timeout; the per-attempt timeout stays a loader mechanism. A call of an operation made while a previous call of the same operation is still running is rejected by the loader with a load error, and a strategy that never settles is the host's responsibility.

**Boundary.** The strategy decides what happens when a load's own work fails. Falling back from a shared in-flight request to the load's own request is cache behaviour, not error handling, and does not go through the strategy. Errors never cross package copies: after a download a load was waiting on fails, the load may wait on a replacement download; if that fails too, the load issues its own request. Between package copies, through the shared cache, a load only ever fails with the error of a request it issued itself; concurrent loads of one own chunk inside one copy share the handler's in-flight request and its error.

**Typed failures.** Failures are eight public subclasses of `MfeLoadError`, thrown consistently on every path with the cause kept: `HttpStatusLoadError`, `NetworkLoadError`, `LoadTimeoutError`, `InvalidResponseLoadError`, `ManifestDataLoadError`, `ManifestProvisionLoadError`, `EvaluationLoadError` and `StylesheetLoadError`. The last carries the URLs concerned, those that failed followed by those still pending, and covers both a stylesheet that failed to load and a stylesheet wait that timed out. The errors carry no brand and no string identifier; a strategy recognises them by class (`instanceof`).

**The default.** `TransientRetryErrorsHandlingStrategy` is exported from the root entry as sanctioned surface, as the mount strategies are next to the abstract `MountStrategy`. It retries failures that can pass on a repeat (network failures, timeouts, HTTP 408, 429 and 5xx) a bounded number of times with a growing delay, and fails everything else at once. Its `executeOptional` runs `execute` and on failure warns and resolves. A protected method lets a subclass change what counts as transient.

**Wiring.** The strategy is a required dependency of the handler (the required `errorsHandlingStrategy` configuration key); the handler never imports the default, so a host that supplies its own strategy does not bundle the default. The retry count leaves the loader configuration; the timeout stays.

**No cancellation.** A timed-out attempt's in-flight requests are not cancelled. In-flight requests are shared between loads (the handler cache, the realm cache, possibly another package copy), so aborting one would fail loads that did not time out. The strategy (the number of attempts) and the timeout setting bound the wait.

### Consequences

* Good, because the loader holds no retry rules and a host replaces the policy by supplying a strategy.
* Good, because a caller tells every load failure apart by class and keeps its cause.
* Good, because there is one extension point and new failure kinds are new classes, not new cases in a closed list.
* Good, because a host that supplies its own strategy does not bundle the default.
* Good, because no load fails with an error produced by another load or another package copy.
* Bad, because the required strategy is a breaking change for every host and template that builds the handler.
* Bad, because a strategy that never settles hangs the load; the loader cannot guard it and the documentation says so.
* Bad, because without cancellation a timed-out attempt's requests run to completion unseen by the load that gave up on them.
* Bad, because the default changes what a load does on some failures: HTTP 4xx other than 408 and 429 fails at once, a lazy import is repeated, and module evaluation and manifest provision failures surface as typed errors that are not repeated.

### Confirmation

Tests confirm that the loader runs each operation of a load through the strategy it was given and applies no retry rule of its own; that every failure path raises the typed subclass with its cause; that the default repeats exactly the transient failures and fails the rest at once, and that its optional variant warns and resolves; that an overlapping call of an operation is rejected; and that no load fails with an error it did not produce. Architecture review confirms that the handler does not import the default and that the typed errors, the abstract strategy and the default are root exports (`cpt-frontx-adr-mfe-runtime-public-surface`).

## Pros and Cons of the Options

### An abstract strategy that runs the work, with public typed errors

* Good, because the policy lives outside the loader and is replaceable through one extension point.
* Good, because the strategy wraps whole operations, so it needs no knowledge of requests or caches.
* Good, because failures are open to extension and carry their cause.
* Bad, because every host must supply a strategy, even when it wants the default.

### A closed union of failure kinds with a `switch` in the loader

* Good, because the cases are visible in one place.
* Bad, because the union is closed to new failures and the policy stays in the loader.

### String identifiers on failures with rules keyed by them

* Good, because a rule can be written as data.
* Bad, because the coupling between a failure and a rule is untyped and a misspelt identifier fails silently.

### A separate failure hierarchy

* Good, because failure kinds are separate from load errors.
* Bad, because the base class would be empty: `MfeLoadError` already carries the semantics.

### A rule layer on top of the strategy

* Good, because common policies are composed from small parts.
* Bad, because it is a second extension mechanism on top of the first, and a host must learn both.

### A realm-wide strategy on the shared cache

* Good, because one policy covers all loads in the realm.
* Bad, because one handler's policy would govern every other handler's loads.

### A polymorphic operation context

* Good, because a strategy can branch on the operation.
* Bad, because it puts policy back in the loader, which must describe each operation to the strategy.

### Cancelling a timed-out attempt's requests

* Good, because abandoned work stops consuming the network.
* Bad, because the requests are shared between loads, so aborting one fails loads that did not time out.

## More Information

**Scope of impact.** Applies to everything a load of the default handler does and to the loader's configuration. It does not decide how a load is staged or which stages an action runs, which mount and unmount failures do (those keep their own handling), or the retry numbers of the default, which are its implementation.

**Review trigger.** Revisit if a requirement emerges for a host to cancel a load or a prefetch, which would remove the reason against cancellation, or if the strategy must tell operations apart in ways a delegating method cannot express.

**Checklist applicability.**

* ARCH — applicable and addressed above (a structural decision on where failure policy lives).
* PERF — applicable: the default's bounded repeats and delay shape load latency on failure; the numbers are implementation.
* SEC — applicable: errors never cross package copies, so a load is never failed by an error it did not produce.
* REL — applicable and addressed above: repeats of transient failures, typed failures with cause, and the documented hang of a strategy that never settles.
* DATA, OPS, COMPL, UX — Not applicable because no stored data, deployed operation, regulated data or end-user interface is involved.
* INT — applicable: the abstract strategy, the typed errors and the default are public surface, and the required key is a breaking change.
* MAINT — applicable: new policy is a new strategy, and new failure kinds are new classes.
* TEST — applicable: Confirmation lists the tests.
* BIZ — Not applicable because the decision serves the product requirement cited by ID under Traceability.

## Traceability

- **PRD**: [PRD.md](../PRD.md)
- **DESIGN**: [DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements and design elements:

* `cpt-frontx-fr-mfe-load-failure-handling` — a failed load surfaces a typed load error, and what a load does on failure is decided by the strategy the host supplies.
* `cpt-frontx-component-mfe-runtime` — the runtime's loading path runs its operations through the strategy and holds no retry rules.
* `cpt-frontx-adr-mfe-runtime-public-surface` — the strategy, the typed errors and the default are root exports under that decision's export scope.
* `cpt-frontx-adr-mfe-load-isolation` — the strategy wraps whole operations and never touches the isolation of a load.
* `cpt-frontx-adr-shared-dep-cache-reach` — the shared cache's reach is why errors never cross package copies and in-flight requests are not cancelled.
