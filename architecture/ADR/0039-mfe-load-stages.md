---
status: accepted
date: 2026-12-11
description: "Decides that bringing an extension up is three stacked basic actions a host can ask for separately, fetch, load and mount, where the fetch action downloads only the first round of a load, runs as an attempt through the errors-handling strategy, fails its action on failure so the chain's fallback runs, and is named by a required method of the type-system port."
---

# Which Stages of Bringing an Extension Up Can a Host Ask For Separately?

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [Three stacked actions, the earliest downloading only a load's first round](#three-stacked-actions-the-earliest-downloading-only-a-loads-first-round)
  - [Warming left to hosts through the HTTP cache](#warming-left-to-hosts-through-the-http-cache)
  - [A registry method](#a-registry-method)
  - [A hint that never fails its chain](#a-hint-that-never-fails-its-chain)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-adr-mfe-load-stages`

## Context and Problem Statement

Bringing an extension up is a pipeline: download what a load needs, evaluate it, mount the result. The runtime offers two basic actions for it, one that loads an extension and one that mounts it, and the load always includes the download. A host that can guess which extension a user will need next, for example on hover or when a screen initialises, cannot warm that extension without paying for its evaluation, and a warm-up that goes through the HTTP cache alone bypasses the load's timeout, its record of downloaded text and the failure policy of `cpt-frontx-adr-mfe-load-failure-handling`. Which stages of bringing an extension up should a host be able to ask for separately, what does the earliest of them do and how does a failure in it behave, and how does the type system name it?

## Decision Drivers

* A host can download an extension ahead of need without evaluating it.
* A warm-up obeys the same timeout, the same record of downloaded text and the same failure policy as a load (`cpt-frontx-adr-mfe-load-failure-handling`).
* A warm-up never exceeds what a load itself would download first, so it adds no request a load would not make (`cpt-frontx-adr-mfe-asset-discovery`).
* A warm-up shares source text only, as a load does (`cpt-frontx-adr-mfe-load-isolation`).
* Whatever can execute an actions chain can request any stage: a lifecycle declaration, a domain container, the host.
* Handlers that already exist keep working.
* Every basic action is named by the type system the same way.

## Considered Options

* **Three stacked actions, the earliest downloading only a load's first round** — a third basic action sits inside the load, which sits inside the mount, runs as an attempt through the strategy and fails its action on failure.
* **Warming left to hosts through the HTTP cache** — a host requests the extension's files itself and relies on the browser cache.
* **A registry method** — the registry gains a method that downloads without evaluating.
* **A hint that never fails its chain** — a third stage whose failures are swallowed.

## Decision Outcome

Chosen option: **three stacked actions, the earliest downloading only a load's first round**, because it is the only option that gives a host an action in the chain model it already uses, under the timeout, record and failure policy of a load, with a failure the chain's fallback can act on.

**Stages.** The runtime provides three basic actions that build on one another: the fetch action within the load action within the mount action. A host asks for the stage it needs; a later stage includes every earlier one. Anything that can execute a chain may dispatch the fetch action: a lifecycle declaration, a domain container or the host. No registry method is added.

**Depth.** The fetch action downloads a load's first round and nothing else: the manifest when it must be provided, the entry module, the shared units missing from the realm cache and the own chunks the fetch list names. It does not download lazy targets, rewrite text, create blob URLs or evaluate anything, so it shares source text with the loads that follow and nothing else. It adds the same stylesheet preload hints a load adds as its first step; those hints stay outside the strategy.

**How it runs.** The fetch runs as an attempt under the per-attempt timeout and the ledger of source text that attempts keep, through the strategy's `execute`, as a load attempt does. A failed fetch fails its action, so the chain's `fallback` runs, as it does for a failed load. A handler with nothing to prefetch succeeds. A timed-out fetch does not cancel its requests, for the reason given in `cpt-frontx-adr-mfe-load-failure-handling`.

**Handler contract.** The handler base class gains a fetch operation as a regular method that does nothing and succeeds, and the default handler overrides it. Handlers that exist keep compiling.

**Type-system port.** A required `resolveFetchExtActionId()` joins the three resolvers of the `TypeSystemPlugin` port, so every basic action is named the same way. Every implementer of the port must supply it.

### Consequences

* Good, because a host can warm an extension ahead of need at the cost of a first round, without evaluation.
* Good, because the warm-up shares the load's timeout, record and failure policy, so a host replaces them in one place.
* Good, because a failed warm-up reaches the chain's `fallback` like any failed action.
* Good, because the registry gains no method and existing custom handlers keep compiling.
* Bad, because the required port method is a breaking change for every implementer of the `TypeSystemPlugin` port, including test doubles.
* Bad, because a fetch that times out leaves its requests running, unseen by the action that gave up on them.
* Bad, because a host that dispatches the fetch for a guess that proves wrong pays one round of downloads for it.

### Confirmation

Tests confirm that the fetch action downloads exactly a load's first round and no lazy target, evaluates nothing and shares source text only; that it runs through the strategy under the per-attempt timeout and the ledger; that its failure fails the action and runs the chain's fallback; that a handler with nothing to prefetch succeeds; and that a load that follows a fetch reuses what the fetch downloaded. Architecture review confirms that every implementer of the port supplies the resolver and that no registry method downloads.

## Pros and Cons of the Options

### Three stacked actions, the earliest downloading only a load's first round

* Good, because it reuses the chain, the timeout, the record and the strategy.
* Good, because the warm-up and the load share one downloading path.
* Bad, because the port grows a required method.

### Warming left to hosts through the HTTP cache

* Good, because the runtime gains nothing to maintain.
* Bad, because the host cannot know which files a load needs: that list is in the manifest the runtime reads.
* Bad, because the warm-up bypasses the timeout, the record and the failure policy, and does not fill the realm cache a later load reuses.

### A registry method

* Good, because a host calls it directly.
* Bad, because only callers that hold the registry can use it, while a lifecycle declaration or a domain container reaches the runtime only through a chain.
* Bad, because a chain's `fallback` cannot act on its failure.

### A hint that never fails its chain

* Good, because a failed warm-up never disturbs the chain.
* Bad, because the swallow is a built-in failure decision, which `cpt-frontx-adr-mfe-load-failure-handling` leaves to the strategy.
* Bad, because a chain cannot tell a warm-up that worked from one that did not, and a `fallback` never runs.

## More Information

**Scope of impact.** Applies to the basic actions, the handler contract and the `TypeSystemPlugin` port. It does not decide how the strategy treats a failure, which `cpt-frontx-adr-mfe-load-failure-handling` decides, what a first round contains, which `cpt-frontx-adr-mfe-asset-discovery` decides, or how a load isolates its modules, which `cpt-frontx-adr-mfe-load-isolation` decides.

**Review trigger.** Revisit if a host needs to cancel a warm-up, or if a stage between fetch and load is required, such as downloading lazy targets.

**Checklist applicability.**

* ARCH — applicable and addressed above (a structural decision on the stages of an action chain).
* PERF — applicable: the fetch moves a load's first round ahead of need, so the load that follows finds its text in the cache; a wrong guess costs one round.
* SEC — applicable: the fetch evaluates nothing and shares source text only, so it opens no path across the isolation of a load.
* REL — applicable and addressed above: failure fails the action and the chain's `fallback` runs.
* INT — applicable: the required port method is a breaking change for implementers of the port.
* MAINT — applicable: a stage is a basic action named by the port like the others.
* TEST — applicable: Confirmation lists the tests.
* DATA, OPS, COMPL, UX — Not applicable because no stored data, deployed operation, regulated data or end-user interface is involved.
* BIZ — Not applicable because the decision serves the product requirement cited by ID under Traceability.

## Traceability

- **PRD**: [PRD.md](../PRD.md)
- **DESIGN**: [DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements and design elements:

* `cpt-frontx-nfr-runtime-performance` — a host can move a load's first round ahead of need.
* `cpt-frontx-component-mfe-runtime` — the runtime provides the fetch action beside the load and mount actions.
* `cpt-frontx-adr-mfe-load-isolation` — the fetch shares source text only and evaluates nothing.
* `cpt-frontx-adr-mfe-asset-discovery` — the fetch downloads the first round that decision defines.
* `cpt-frontx-adr-mfe-load-failure-handling` — the fetch runs through the strategy and fails its action on failure.
