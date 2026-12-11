---
version: 1
description: Specifies the abstract MfeRegistry facade built by a factory that owns microfrontend registration, load orchestration, handler resolution by base type, and router integration.
---

# Feature: MFE Registry & Handler Resolution


<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Register Domain and Extension, Validate, and Mount](#register-domain-and-extension-validate-and-mount)
  - [Build Registry via Factory](#build-registry-via-factory)
  - [Unregister Extension or Domain and Dispose the Registry](#unregister-extension-or-domain-and-dispose-the-registry)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Handler Resolution by Declared Base Type](#handler-resolution-by-declared-base-type)
  - [Extension Registration and Entry Storage](#extension-registration-and-entry-storage)
  - [Router Admission and Release Notifications](#router-admission-and-release-notifications)
  - [Domain Unregistration Closes Extension Registration](#domain-unregistration-closes-extension-registration)
  - [Non-Blocking Lifecycle Stage Triggering](#non-blocking-lifecycle-stage-triggering)
- [4. States (CDSL)](#4-states-cdsl)
  - [MfeEntry Registration Lifecycle](#mfeentry-registration-lifecycle)
  - [Factory Cache Lifecycle](#factory-cache-lifecycle)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Registry Facade Contract](#registry-facade-contract)
  - [Optional Router in the Factory Configuration](#optional-router-in-the-factory-configuration)
  - [Router Admission Before Durable Registration, Release at Cleanup](#router-admission-before-durable-registration-release-at-cleanup)
  - [Handler Resolution by Declared Base Type — Definition of Done](#handler-resolution-by-declared-base-type--definition-of-done)
  - [Register–Validate–Mount Sequence Ownership](#registervalidatemount-sequence-ownership)
  - [Non-Blocking Lifecycle Stage Triggering — Definition of Done](#non-blocking-lifecycle-stage-triggering--definition-of-done)
  - [Type Contracts](#type-contracts)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-mfe-registry`

## 1. Feature Context

- [x] `p2` - `cpt-frontx-feature-mfe-registry`

### 1.1 Overview

This feature provides the abstract `MfeRegistry` façade — built via `createMfeRegistryFactory()` with the type-system provider injected and, optionally, a router conforming to the abstract router — that owns microfrontend registration and on-demand load orchestration, resolving each unit's handler by its declared base type via the injected type system, connecting the injected router to the registry's actions-chain executor and type system, and registering with the injected router each domain and extension whose declaration carries `route` before the registration becomes durable.

### 1.2 Purpose

The registry façade gives host applications a stable contract for registering extension domains and microfrontend extensions, resolving the correct handler by subtype matching through the injected `TypeSystemPlugin`, and orchestrating the complete register → validate → mount sequence — all without embedding type-format literals, routing grammar, or concrete implementation dependencies. Where a router is injected, the registry is that router's private admission path: registration notifications let the router admit or reject each routed registration before it is durable, and release notifications free what the router admitted when an extension or domain is unregistered or the registry is disposed (`cpt-frontx-constraint-mfes-router-port`). A registry built without a router runs every extension with no router call and presents nothing to anyone.

Out of scope here: the abstract router's member contract, the occupant-value rendezvous, and the history intent (specified by `cpt-frontx-feature-mfe-host-communication`), and the URL commands issued from the wrappers around a domain's mount and unmount handlers (specified by `cpt-frontx-feature-extension-domain-governance`).

**Requirements**: `cpt-frontx-fr-mfe-runtime-registration`, `cpt-frontx-fr-ui-framework-agnostic`, `cpt-frontx-nfr-runtime-performance` (root PRD, [PRD.md](../../../../../architecture/PRD.md))

**Principles**: `cpt-frontx-principle-agnostic-core`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | Integrates MFEs into a host application by registering domains and extensions through the registry façade |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Root PRD**: [PRD.md](../../../../../architecture/PRD.md)
- **ADR 0003**: [ADR/0003-mfe-runtime-public-surface.md](../../../../../architecture/ADR/0003-mfe-runtime-public-surface.md)
- **ADR 0006**: [ADR/0006-mfe-handler-resolution.md](../../../../../architecture/ADR/0006-mfe-handler-resolution.md)
- **ADR 0020**: [ADR/0020-extension-routing-port.md](../../../../../architecture/ADR/0020-extension-routing-port.md)
- **Dependencies**: `cpt-frontx-feature-type-substrate-port`

**Checklist applicability**:
- PERF — Addressed by `cpt-frontx-nfr-runtime-performance`: registration and admission run in memory over registry maps that grow only with the registrations they hold; this feature sets no latency or throughput target of its own.
- SEC — Addressed in §5 (Registry Facade Contract): the developer-facing registry reads reveal no mounted state, no route and no other domain's occupancy; and §6: an extension whose type validation fails, or that has no matching handler, is rejected.
- REL — Addressed in §6: a registration the router rejects leaves no domain or extension state in the registry, and a release that throws is logged while the cleanup completes.
- DATA — Not applicable because this feature stores nothing durable; the factory cache and the registrations live in memory for the realm's lifetime.
- INT — Addressed in §5 (Registry Facade Contract; Optional Router in the Factory Configuration): the registry facade and the router configuration are the contracts consumers integrate against.
- OPS — Not applicable because this feature is library code with no deployed service, configuration or monitoring of its own.
- MAINT — Not applicable because this feature sets no maintainability target of its own; the public surface is bounded by `cpt-frontx-adr-mfe-runtime-public-surface`.
- TEST — Addressed in §6: the acceptance criteria an implementation is tested against.
- COMPL — Not applicable because this feature handles no regulated or personal data.
- UX — Not applicable because this feature renders no user interface.
- BIZ — Not applicable because this is an internal library feature; its requirements are cited by ID in §1.2.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor (human or external system) and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-add-microfrontend-to-project`

**Sequences**: `cpt-frontx-seq-mfe-register-validate-mount` (this feature owns and realizes this sequence)

### Register Domain and Extension, Validate, and Mount

- [x] `p1` - **ID**: `cpt-frontx-flow-mfe-registry-register-validate-mount`

**Actor**: `cpt-frontx-actor-project-developer`

**Sequence realized**: `cpt-frontx-seq-mfe-register-validate-mount`

**Success Scenarios**:
- Developer registers a domain and a conforming extension; the extension passes type validation and domain contract matching, is admitted by the injected router where one is present, is loaded on demand, and mounts under the domain's mount strategy through a `mount_ext` actions chain.
- A registry built without a router runs the same registrations and mounts; nothing is presented to anyone, and no command is issued.

**Error Scenarios**:
- Extension entry type validation fails — the registry rejects the extension and it is not placed into its extension domain.
- The registry has registered handlers and none matches the extension's declared base type — the registry rejects with a handler-not-found error. A registry built with no handlers performs no such check at registration, and a load of its extensions fails for want of a handler.
- Domain contract matching fails — the extension is rejected before load.
- The domain or extension id is already registered — the registry rejects the registration before anything is changed or presented to a router, and the registered domain or extension is left unchanged.
- The injected router rejects a domain or extension registration (for example, a routed-domain route that collides with another routed domain live in the page) — the registry rejects with the router's error and nothing of that registration is left in the registry.
- The type system's own registration of a domain fails after the router admitted it — the registry releases the router admission once and throws a `DomainValidationError`; for an extension it releases the admission once and rethrows the type system's error; nothing of the registration is left in the registry or the router.
- The router's release throws during that rollback — the throw is logged and never replaces the error the caller receives.
- The domain implementation factory throws — the registry throws before presenting anything to the router, and nothing of the call is registered.
- The entry fails type validation, or the manifest it references is rejected by the type system or registered nowhere — only this microfrontend is disabled: the registration is rejected, and the registry, every other registered extension and domain, every mounted extension and the shell are unchanged and keep working.

**Steps**:
1. [x] - `p1` - Developer obtains a registry instance by calling `createMfeRegistryFactory().build` with an injected `TypeSystemPlugin`; the registry factory's configuration carries, as an optional field, a router conforming to the abstract router - `inst-flow-rvm-01`
2. [x] - `p1` - Developer calls `registry.registerDomain` with an `ExtensionDomain` declaration and an `ExtensionDomainImplementationFactory` - `inst-flow-rvm-02`
3. [x] - `p1` - Registry checks that the domain id is not already registered, then synchronously constructs the domain implementation via the factory; the domain declaration is validated and registered through `typeSystem.register` only after the router admits it (step 5), or directly when no router is injected - `inst-flow-rvm-03`
4. [x] - `p1` - Registry handles each failure of step 3 before the flow continues - `inst-flow-rvm-04`
   1. [x] - `p1` - **IF** the domain id is already registered **THEN** registry throws before anything is changed or presented to a router, the already-registered domain is left unchanged, and the flow ends - `inst-flow-rvm-04a`
   2. [x] - `p1` - **IF** the type-system plugin fails to resolve the load or fetch action id, constructing the domain implementation fails, the factory returns no implementation, or the implementation's `getMountStrategies()` throws **THEN** registry throws before presenting anything to a router, nothing of this call is registered, none of the domain's lifecycle stages is triggered, its `destroyed` stage included, and the flow ends - `inst-flow-rvm-04b`
   3. [x] - `p1` - **IF** `typeSystem.register` fails **THEN** registry releases the router admission, if any, throws a `DomainValidationError`, nothing of this call is left registered, none of the domain's lifecycle stages is triggered, its `destroyed` stage included, and the flow ends (`inst-domain-type-register` in `cpt-frontx-algo-mfe-registry-router-admission`) - `inst-flow-rvm-04c`
5. [x] - `p1` - **IF** a router is injected and the domain declaration carries `route`, the registry registers the domain with it through `registerDomain(domainId, route, declaresUnmount)` before the domain becomes durable (`cpt-frontx-algo-mfe-registry-router-admission`) - `inst-flow-rvm-router-domain`
   1. [x] - `p1` - **IF** the router rejects the domain, the registry throws the router's error, the domain is left registered nowhere in the registry, and the flow ends - `inst-flow-rvm-router-domain-reject`
6. [x] - `p1` - Developer calls `registry.registerExtension` with an `Extension` value; **IF** the extension id is already registered, registry throws before anything is changed or presented to a router, the registered extension is left unchanged, and the flow ends - `inst-flow-rvm-05`
7. [x] - `p1` - Registry validates the extension's entry against its domain contract; the domain's occupancy limit is not checked here, the domain's mount strategy enforces it at mount, and the strategy's cardinality matrix is checked once, at `registerDomain` - `inst-flow-rvm-08`
8. [x] - `p1` - **IF** contract matching fails, registry rejects the extension and flow ends - `inst-flow-rvm-09`
9. [x] - `p1` - Registry validates the extension's entry through `typeSystem` against the registered type schemas - `inst-flow-rvm-type-validate`
   1. [x] - `p1` - **IF** type validation fails, registry rejects the extension with the validation error, the extension is not placed into its extension domain, and the flow ends - `inst-flow-rvm-type-validate-reject`
10. [x] - `p1` - Registry checks that the registered handlers cover the entry's type: **FOR EACH** registered handler, evaluate `typeSystem.isTypeOf(extension.entry.typeId, handler.handledBaseTypeId)` until one answers true; priority does not matter here, because the handler that serves the load is chosen at load time by descending priority (`cpt-frontx-algo-mfe-registry-handler-resolution`). A registry built with no handlers, which the configuration permits, performs no check here - `inst-flow-rvm-06`
    1. [x] - `p1` - **IF** `isTypeOf` returns true for a handler, the entry is covered and the evaluation stops - `inst-flow-rvm-06a`
11. [x] - `p1` - **IF** the registry has registered handlers and none covers the entry's type, registry rejects the extension and flow ends - `inst-flow-rvm-07`
12. [x] - `p1` - **IF** a router is injected and the admitted extension declaration carries `route`, the registry registers the extension with it through `registerExtension(extensionId, domainId, route)` before the extension becomes durable (`cpt-frontx-algo-mfe-registry-router-admission`) - `inst-flow-rvm-router-extension`
    1. [x] - `p1` - **IF** the router rejects the extension, the registry rejects with the router's error, the extension is left registered nowhere in the registry, and the flow ends - `inst-flow-rvm-router-extension-reject`
13. [x] - `p1` - Registry registers the extension with `typeSystem.register` after the router admits it, or directly when no router is injected or the declaration carries no `route` - `inst-flow-rvm-type-register`
    1. [x] - `p1` - **IF** `typeSystem.register` fails, registry releases the router admission, if any, once, rethrows the type system's error, nothing of the registration is left in the registry or the router, and the flow ends (`inst-extension-type-register` in `cpt-frontx-algo-mfe-registry-router-admission`) - `inst-flow-rvm-type-register-fail`
14. [x] - `p1` - Registry marks the extension as `ADMITTED` and stores its state; no handler reference is stored, because the handler is resolved from the registered handlers when the extension loads - `inst-flow-rvm-10`
15. [x] - `p1` - On a load trigger, the registry initiates the extension's load through the actions-chain lifecycle — the load action (its type id resolved by the registry's type system) targeting the extension's domain and keyed by the extension instance ID is executed via the mediator, which dispatches it to the domain's load handler (load mechanics owned by `cpt-frontx-feature-mfe-loading`) - `inst-flow-rvm-11`
    1. [x] - `p1` - The fetch action (`fetch_ext`, its type id resolved by the registry's type system) is a basic action handled as the load action is: the registry places its handler in every domain context itself, so a domain need not declare it, and the handler runs the extension's fetch on the extension's lifecycle queue, in order with its load, unmount and the queued part of its mount; a mount's preparation loads the incoming extension ahead of that queue and does not wait for a pending fetch, and the load and the fetch share a download that is in flight or already held, so a file is not requested a second time for that reason; an attempt that times out releases the entries it waited on (`inst-lto-release-abandoned-source-text`), and a later attempt requests those files again; a failed fetch fails only its own action and leaves the extension's load state as it was; a load that joined a failed download of the entry module or of an own chunk fails its attempt the same way, and its strategy decides whether to repeat it; a shared unit whose joined download failed is requested again by the load itself (`inst-join-retry-once`). Whatever can execute an actions chain may dispatch it (a lifecycle declaration, a domain container, the host), and the registry gains no method for it - `inst-flow-rvm-fetch-handler`
    2. [x] - `p1` - **IF** the extension is loaded or mounted when the fetch action runs, or a load of it is still running (a mount's preparation, which runs ahead of the queue), the action succeeds with nothing to do, whatever that load's outcome; a fetch dispatched while a load action is pending waits for it on the queue, and after a failed load it issues its requests - `inst-flow-rvm-fetch-noop`
    3. [x] - `p1` - **IF** the fetch fails, the fetch action fails, so the `fallback` of its chain runs - `inst-flow-rvm-fetch-fail`
16. [x] - `p1` - A mount is requested only as a `mount_ext` actions chain (the `mount_ext` action's type id resolved by the registry's type system), restoration and opening included, executed through the same actions-chain mechanism; the extension mounts under its domain's mount strategy and the extension becomes `MOUNTED` (mount-strategy mechanics and the URL commands owned by `cpt-frontx-feature-extension-domain-governance`; the occupant value handed to the extension at mount owned by `cpt-frontx-feature-mfe-host-communication`) - `inst-flow-rvm-12`
17. [x] - `p1` - A rejected registration, whatever rejected it — type validation of the entry, the rejection of the manifest the entry references, handler resolution, contract matching, the router or the type system's own registration — disables only that microfrontend: nothing of it is stored, and the registry, the other registered extensions and domains, the mounted extensions and the shell are left as they were and keep working - `inst-flow-rvm-rejection-isolated`
18. [x] - `p1` - **RETURN** occupant active in domain - `inst-flow-rvm-13`

### Build Registry via Factory

- [x] `p2` - **ID**: `cpt-frontx-flow-mfe-registry-factory-build`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- First call creates and caches a registry instance bound to the supplied `TypeSystemPlugin` and to the supplied router, or to no router when none is supplied.
- Subsequent calls with the same plugin and the same router — or the same plugin and again no router — return the cached instance.

**Error Scenarios**:
- Subsequent call supplies a different `TypeSystemPlugin` — factory throws a configuration mismatch error.
- Subsequent call supplies a different router, supplies a router after the first build supplied none, or omits the router after the first build supplied one — factory throws a configuration mismatch error.

**Steps**:
1. [x] - `p1` - Developer creates the factory the composition root owns by calling `createMfeRegistryFactory()`, the package's sole creation path - `inst-flow-fb-create`
2. [x] - `p1` - Developer calls `build` on that factory with an `MfeRegistryConfig` containing a `TypeSystemPlugin` in `typeSystem`; the configuration's optional `router` field carries a router conforming to the abstract router - `inst-flow-fb-01`
3. [x] - `p1` - **IF** a cached instance already exists, validate that the supplied plugin is the one the cached instance was built with and that the supplied router is the one it was built with, absence included: the snapshot is compared by identity, and an absent router matches only an absent router - `inst-flow-fb-02`
   1. [x] - `p1` - **IF** the plugin differs, or the router differs, or the router's presence differs, throw a configuration mismatch error naming which of the two differs and **RETURN** - `inst-flow-fb-02a`
   2. [x] - `p1` - **IF** both match, **RETURN** cached instance - `inst-flow-fb-02b`
4. [x] - `p1` - Create a new registry implementation bound to the supplied `TypeSystemPlugin` and to the supplied router or to no router, cache it alongside a snapshot of that plugin and that router taken from the configuration rather than the caller's configuration object itself, and **RETURN** the new instance - `inst-flow-fb-03`
5. [x] - `p1` - **IF** no router was supplied, the registry runs without a router for its whole life: it presents no registration, sends no release notification, assigns no occupant value, and issues no command to anyone - `inst-flow-fb-standalone`

### Unregister Extension or Domain and Dispose the Registry

- [x] `p1` - **ID**: `cpt-frontx-flow-mfe-registry-unregister-dispose`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer unregisters an extension; it is unmounted when mounted, its `destroyed` stage is triggered, it is removed, and the router that admitted it receives its release notification.
- Developer unregisters a domain; each extension it holds is unregistered, the domain is removed, and the router that admitted it receives its release notification.
- Developer disposes the registry; every admitted extension and domain is released and the registry clears its own state.

**Error Scenarios**:
- A release notification throws — the throw is logged and the cleanup completes.
- A `registerExtension` call names a domain whose unregistration has begun — the call is rejected with a domain-unregistering error.

**Steps**:
1. [x] - `p1` - Developer calls `registry.unregisterExtension` with an extension id - `inst-flow-ud-unregister-extension`
   1. [x] - `p1` - The registry waits for a mount of the extension that is in progress to settle (`inst-state-el-13`), unmounts the extension when it is mounted, triggers its `destroyed` stage, removes it (`inst-state-el-09`), and sends the router's release notification for an extension the router admitted (`inst-algo-ra-release-extension`) - `inst-flow-ud-extension-cleanup`
2. [x] - `p1` - Developer calls `registry.unregisterDomain` with a domain id; the registry closes the domain to new extension registration, drains the extensions it holds, removes the domain, and reopens the id for reuse (`cpt-frontx-algo-mfe-registry-domain-unregister-closes-admission`) - `inst-flow-ud-unregister-domain`
   1. [x] - `p1` - Once the domain is removed, the registry sends the router's release notification for a domain the router admitted (`inst-algo-ra-release-domain`) - `inst-flow-ud-domain-cleanup`
3. [x] - `p1` - Developer calls `registry.dispose`; the registry sends the release notifications for every admitted extension and then every admitted domain before clearing its own state (`inst-algo-ra-release-on-dispose`) - `inst-flow-ud-dispose`
4. [x] - `p1` - **IF** a release notification throws, the registry logs it and continues (`inst-algo-ra-release-failure`); none of these operations issues a command (`inst-algo-ra-cleanup-no-command`) - `inst-flow-ud-release-failure`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures that do not interact with actors directly.

### Handler Resolution by Declared Base Type

- [x] `p1` - **ID**: `cpt-frontx-algo-mfe-registry-handler-resolution`

**Input**: `entryTypeId` (the declared type identifier of an `MfeEntry`), ordered list of registered `MfeHandler` instances sorted by descending priority

**Output**: The matched `MfeHandler`, or a resolution failure

**Steps**:
1. [x] - `p1` - Supply the registry's injected `TypeSystemPlugin` to each handler as it is registered, so a handler the developer constructed before any registry existed can resolve the references its own load path owns; matching itself stays with the registry - `inst-algo-hr-attach-type-system`
2. [x] - `p1` - Sort the registered handler list by descending `handler.priority` — handlers with equal priority retain insertion order - `inst-algo-hr-01`
3. [x] - `p1` - **FOR EACH** handler in sorted order - `inst-algo-hr-02`
   1. [x] - `p1` - Evaluate `typeSystem.isTypeOf(entryTypeId, handler.handledBaseTypeId)` through the injected `TypeSystemPlugin` - `inst-algo-hr-02a`
   2. [x] - `p1` - **IF** `isTypeOf` returns true, **RETURN** this handler as the match — stop iterating - `inst-algo-hr-02b`
4. [x] - `p1` - **IF** no handler matched after iterating all handlers, **RETURN** resolution failure indicating no registered handler covers the given entry type; at registration this applies only when the registry has registered handlers - `inst-algo-hr-03`

### Extension Registration and Entry Storage

- [x] `p2` - **ID**: `cpt-frontx-algo-mfe-registry-register-extension`

**Input**: `Extension` value containing an `MfeEntry` with a declared `typeId`

**Output**: Registration outcome (success or rejection with reason)

**Steps**:
1. [x] - `p1` - Validate the extension's entry against its domain's contract (subset-rule matching); the occupancy limit is enforced by the domain's mount strategy at mount, not here - `inst-algo-re-contract-match`
   1. [x] - `p1` - **IF** contract matching fails, **RETURN** rejection with the contract error, leaving nothing stored and nothing presented to a router - `inst-algo-re-contract-reject`
2. [x] - `p1` - Validate the extension's entry via `typeSystem` against the registered type schemas - `inst-algo-re-01`
3. [x] - `p1` - **IF** validation fails, **RETURN** rejection with the validation error - `inst-algo-re-02`
4. [x] - `p1` - Check that the registered handlers cover the entry's `typeId` (see `cpt-frontx-algo-mfe-registry-handler-resolution`); the handler that serves the load is resolved again, by descending priority, when the extension loads - `inst-algo-re-03`
5. [x] - `p1` - **IF** the registry has registered handlers and none covers the entry's `typeId`, **RETURN** rejection with a handler-not-found error; a registry built with no handlers performs no check here, and a load of its extensions fails for want of a handler - `inst-algo-re-04`
6. [x] - `p1` - **IF** a router is injected and the extension's declaration carries `route`, register the extension with it (`inst-algo-ra-present-extension` in `cpt-frontx-algo-mfe-registry-router-admission`) after every check above and before the storage below - `inst-algo-re-router-admit`
   1. [x] - `p1` - **IF** the router rejects the extension, **RETURN** rejection with the router's error, leaving nothing stored - `inst-algo-re-router-reject`
7. [x] - `p1` - Register the extension with `typeSystem.register` after the router admits it, or directly when no router is injected or the declaration carries no `route`, and before the storage below - `inst-algo-re-type-register`
   1. [x] - `p1` - **IF** `typeSystem.register` fails, release the router admission, if any, once and **RETURN** rejection with the type system's error, leaving nothing stored (`inst-extension-type-register` in `cpt-frontx-algo-mfe-registry-router-admission`) - `inst-algo-re-type-register-rollback`
8. [x] - `p1` - Store the extension's state in the registry's internal map keyed by `extension.id`; no handler is stored with it - `inst-algo-re-05`
9. [x] - `p1` - Record the extension in its target domain's set of extensions - `inst-algo-re-06`
10. [x] - `p1` - Trigger the extension's `init` lifecycle stage without waiting for it, and **RETURN** success - `inst-algo-re-07`

### Router Admission and Release Notifications

- [x] `p1` - **ID**: `cpt-frontx-algo-mfe-registry-router-admission`

**Input**: The construction of the registry, a domain registration, an extension registration, an extension or domain unregistration, or the terminal disposal of the registry; the router snapshotted by the factory, or no router

**Output**: For the construction — one `connect` call handing the router the registry's actions-chain executor and type system. For a registration — admitted (the registration proceeds to become durable) or rejected with the router's error (nothing of it is left in the registry). For an unregistration or disposal — the release notifications that free what the router admitted, and no command

**Steps**:
1. [x] - `p1` - **IF** the registry was built with no router, skip every step below: no `connect` call is made, no registration is registered with a router, no release notification is sent, and the registry's own registration, unregistration, and disposal behaviour is otherwise unchanged - `inst-algo-ra-standalone`
2. [x] - `p1` - In the registry's constructor, right after the registry keeps `config.router`, and so before any domain or extension registers, call `connect(executor, typeSystem)` once: `executor` executes each chain it is given through the registry's own `executeActionsChain`, and `typeSystem` is the registry's own type-system plugin - `inst-algo-ra-connect`
3. [x] - `p1` - On domain registration, once the runtime's own non-persisting checks have passed — lifecycle-hook validation, construction of the domain implementation, and the strategy and cardinality cross-validation (`cpt-frontx-algo-extension-domain-governance-strategy-cardinality`) — **IF** the declaration carries `route`, register the domain with the router through `registerDomain(domainId, route, declaresUnmount)`, where `declaresUnmount` is whether the domain's actions list the `unmount_ext` action type id the registry's type system resolves, the fact the cardinality check already computes; a declaration without `route` is not registered with the router. The domain's own type-system validation and registration (`typeSystem.register`, which the underlying type-system provider cannot run without also persisting the instance) runs only after the router admits a routed declaration, immediately before its handlers are persisted to the mediator, its implementation is recorded, its advertisement is propagated, or its `init` stage is triggered — so a router rejection leaves the domain registered with the type system nowhere either, not merely absent from the registry's own map - `inst-algo-ra-present-domain`
   1. [x] - `p1` - **IF** `registerDomain` throws, reject the registration with the router's error unchanged, leaving no type-system registration, no mediator-persisted handlers, no recorded implementation, no advertisement, and no `init` trigger behind; the registration in progress is discarded without triggering the domain's `destroyed` stage; no release notification is sent for a registration the router did not admit - `inst-algo-ra-domain-rejected`
   2. [x] - `p1` - **IF** the router admits but the domain's own subsequent `typeSystem.register` throws (an invalid declaration), release the router admission through `releaseDomain(domainId)` before rolling the registration back, substituting a `DomainValidationError` naming the domain for the router's own error, since the router already admitted and the rejection is this method's own, not the router's; the released admission leaves the router able to admit a corrected retry under the same domain id; a throw from this release is logged and never lets the `DomainValidationError` be lost - `inst-domain-type-register`
   3. [x] - `p1` - The domain's own `typeSystem.register` also checks each action in the domain's lifecycle hooks against the action's own type, through every `next` and `fallback` in each chain, as though the domain were already registered (`cpt-frontx-dod-type-substrate-port-validation-delegation`). An action's target must be registered or be the domain itself, but its payload may name an entity registered later. So a hook may target the domain itself and name as its subjects the domain's own extensions, which register after it. The runtime's own lifecycle-hook validation checks only that each hook's stage is supported. It cannot check an action against its own type earlier, because nothing about the domain is registered yet. An action that fails makes the declaration invalid, and the registration is rolled back as `inst-domain-type-register` describes, with nothing persisted. Without this check, such an action would fail only when the mediator dispatches it - `inst-algo-ra-domain-hook-actions`
4. [x] - `p1` - On extension registration, once the runtime's own non-persisting checks have passed — the target domain being registered, subset-rule contract matching, extension-type validation, lifecycle-hook validation, and handler coverage of the entry's type — **IF** the declaration carries `route`, register the extension with the router through `registerExtension(extensionId, domainId, route)`; a declaration without `route` is not registered with the router. The extension's own type-system validation and registration (`typeSystem.register`, which the underlying type-system provider cannot run without also persisting the instance) runs only after the router admits a routed declaration, immediately before the extension's state is stored, its `init` stage is triggered, or its advertisement is propagated — so a router rejection leaves the extension registered with the type system nowhere either, not merely absent from the registry's own map - `inst-algo-ra-present-extension`
   1. [x] - `p1` - **IF** `registerExtension` throws, reject the registration with the router's error unchanged, leaving no type-system registration, no extension state, no advertisement, and no `init` trigger behind; no release notification is sent for a registration the router did not admit - `inst-algo-ra-extension-rejected`
   2. [x] - `p1` - **IF** the router admits but the extension's own subsequent `typeSystem.register` throws (an invalid declaration), release the router admission through `releaseExtension(extensionId)` before rethrowing the type-system's error unchanged, leaving no extension state, no advertisement, and no `init` trigger behind; the released admission leaves the router able to admit a corrected retry under the same extension id; a throw from this release is logged and never masks the type-system error being rethrown - `inst-extension-type-register`
   3. [x] - `p1` - The extension's own `typeSystem.register` also checks each action in the extension's lifecycle hooks against the action's own type, through every `next` and `fallback` in each chain, as though the extension were already registered (`cpt-frontx-dod-type-substrate-port-validation-delegation`). So a hook may name the extension itself, for example a `mount_ext` action whose subject is the extension. An action's payload may also name an entity registered later, such as a sibling extension. An action that fails makes the declaration invalid, and the registration is rolled back as `inst-extension-type-register` describes, with nothing persisted - `inst-algo-ra-extension-hook-actions`
5. [x] - `p1` - The runtime derives no routing token, validates no route name, and checks no route uniqueness: a domain's or extension's declared `route` is passed uninterpreted, as the `route` argument of `registerDomain` or `registerExtension`, to the router, which owns routing identity and the page-wide uniqueness of routed-domain routes - `inst-algo-ra-no-routing-grammar`
6. [x] - `p1` - On unregistration of an extension the router admitted, once the extension has been removed — after its unmount when it was mounted (`inst-state-el-09`), its `destroyed` stage, and the release of its bridge pair — send `releaseExtension(extensionId)` - `inst-algo-ra-release-extension`
7. [x] - `p1` - On unregistration of a domain the router admitted, each extension it holds is released through step 6 as the domain's unregistration unregisters it, and once the domain itself has been removed, send `releaseDomain(domainId)` - `inst-algo-ra-release-domain`
8. [x] - `p1` - On terminal disposal of the registry, send `releaseExtension` for every extension and then `releaseDomain` for every domain the router admitted and the registry still holds, before the registry clears its own state - `inst-algo-ra-release-on-dispose`
9. [x] - `p1` - **IF** a release notification throws, log a diagnostic naming the extension or domain and continue the unregistration or disposal; a release is resource cleanup and is never refused - `inst-algo-ra-release-failure`
10. [x] - `p1` - Unregistration and terminal disposal are resource cleanup, not occupancy actions: the physical releases they perform dispatch no `unmount_ext` and issue no command, so the router writes nothing to the URL for them - `inst-algo-ra-cleanup-no-command`
11. [x] - `p1` - **RETURN** the admission outcome for a registration, or nothing for an unregistration or disposal - `inst-algo-ra-return`

### Domain Unregistration Closes Extension Registration

- [x] `p1` - **ID**: `cpt-frontx-algo-mfe-registry-domain-unregister-closes-admission`

**Input**: A domain id undergoing `unregisterDomain`; a concurrent `registerExtension` call naming that same domain

**Output**: Every extension the domain holds at the start of unregistration is drained; a `registerExtension` call that names the domain is rejected from the moment unregistration begins until the domain id is free to be reused

**Steps**:
1. [x] - `p1` - Mark the domain id closed to new extension registration as the first action of `unregisterDomain`, before draining its current membership or querying it even once - `inst-algo-du-close-first`
2. [x] - `p1` - **WHILE** the domain remains closed, **IF** `registerExtension` names this domain id, reject immediately with a domain-unregistering error, before the target domain's presence is otherwise checked and before the type system, router, or any other admission check runs - `inst-algo-du-reject-registration`
3. [x] - `p1` - Drain the domain's current extension membership by re-querying it after each pass: closing the domain to new registrations first means a later pass can only ever find fewer live extensions than an earlier one, never more, so the drain is guaranteed to terminate once every extension present at close time (and none admitted after) has been unregistered - `inst-algo-du-drain-bounded`
4. [x] - `p1` - Once the domain itself has been removed from the registry, clear the closed marking for this domain id so the id can be registered again as a fresh domain - `inst-algo-du-reopen`
5. [x] - `p1` - The closed marking is cleared even if draining or domain removal throws, so a failed unregistration never leaves the domain id permanently unregistrable; when the unregistration fails and the domain stays registered, its occupancy queue accepts requests again, and a pending request already failed when the queue closed stays failed - `inst-algo-du-reopen-on-failure`

### Non-Blocking Lifecycle Stage Triggering

- [x] `p1` - **ID**: `cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering`

**Input**: An entity (`Extension` or `ExtensionDomain`) undergoing a runtime transition, and the lifecycle stage that accompanies it.

**Output**: The stage's hooks' actions chains are handed to `executeActionsChain`; the accompanying transition proceeds without regard to them.

**Steps**:
1. [x] - `p1` - There are exactly five automatic trigger sites, each accompanying one runtime transition: `init` alongside extension registration, `activated` alongside extension mount, `deactivated` alongside extension unmount, `destroyed` alongside extension unregistration, and the domain's own `destroyed` alongside domain unregistration - `inst-algo-lst-sites`
2. [x] - `p1` - **FOR** the stage being triggered, collect the entity's hooks whose declared stage matches, in declaration order - `inst-algo-lst-collect`
3. [x] - `p1` - **FOR EACH** collected hook, in declaration order, hand its actions chain to `executeActionsChain` without awaiting it - `inst-algo-lst-dispatch-order`
   1. [x] - `p1` - Declaration order governs dispatch order only; completion order among a stage's hooks is explicitly not guaranteed and **MUST NOT** be assumed by any caller or test - `inst-algo-lst-no-completion-order`
4. [x] - `p1` - The triggering operation and the per-domain trigger facade a domain implementation reaches through its runtime context both yield nothing an emitter or domain author can await for chain execution, consistent with `cpt-frontx-constraint-mfes-recursive-chain-execution` - `inst-algo-lst-non-awaitable`
5. [x] - `p1` - **RETURN** once every collected hook's chain has been handed to `executeActionsChain`; the accompanying runtime transition proceeds independently of this return - `inst-algo-lst-return-non-blocking`

## 4. States (CDSL)

### MfeEntry Registration Lifecycle

- [x] `p2` - **ID**: `cpt-frontx-state-mfe-registry-entry-lifecycle`

**States**: UNREGISTERED, REGISTERED, HANDLER_RESOLVED, ADMITTED, MOUNTED, REJECTED. An extension instance's observable state is tracked as `loadState` (`idle`, `loading`, `loaded`, `error`) and `mountState` (`unmounted`, `mounting`, `mounted`, `error`): ADMITTED is an extension registered with `mountState` `unmounted`; MOUNTED is one with `mountState` `mounted`. An extension whose mount is in progress (`mountState` `mounting`) stays ADMITTED until that mount settles. REJECTED is reached only while registering — by contract matching, type validation, handler coverage, the injected router or the type system's own registration — and a rejected extension is not registered; a registration runs those checks in that order.

**Initial State**: UNREGISTERED

**Transitions**:
1. [x] - `p1` - **FROM** UNREGISTERED **TO** REGISTERED **WHEN** `registerExtension` is called, domain contract matching has succeeded and type validation succeeds - `inst-state-el-01`
2. [x] - `p1` - **FROM** UNREGISTERED **TO** REJECTED **WHEN** `registerExtension` is called and type validation fails - `inst-state-el-02`
3. [x] - `p1` - **FROM** REGISTERED **TO** HANDLER_RESOLVED **WHEN** the registry finds a registered handler that covers the entry's base type via `typeSystem.isTypeOf`, or has no registered handlers to check - `inst-state-el-03`
4. [x] - `p1` - **FROM** REGISTERED **TO** REJECTED **WHEN** the registry has registered handlers and none matches the entry's declared base type - `inst-state-el-04`
5. [x] - `p1` - **FROM** HANDLER_RESOLVED **TO** ADMITTED **WHEN**, where a router is injected, the router admits the registration and the type system registers the extension; its state is then stored - `inst-state-el-05`
6. [x] - `p1` - **FROM** UNREGISTERED **TO** REJECTED **WHEN** `registerExtension` is called and domain contract matching fails, before type validation - `inst-state-el-06`
7. [x] - `p1` - **FROM** ADMITTED **TO** MOUNTED **WHEN** `handler.load` completes (`loadState` `loaded`) and the lifecycle is mounted under the domain's mount strategy (`mountState` `mounted`) - `inst-state-el-07`
8. [x] - `p1` - **FROM** ADMITTED **TO** ADMITTED **WHEN** `handler.load` fails (`loadState` `error`) or the mount fails (`mountState` `error`): the extension stays registered with the error recorded, and a later load or mount request attempts again - `inst-state-el-08`
9. [x] - `p1` - **FROM** MOUNTED **TO** UNREGISTERED **WHEN** `unregisterExtension` is called — the extension is first unmounted exactly as an ordinary unmount unmounts it, which includes destroying its container once through the container hooks of the mount strategy that created it; only after that unmount has settled is the extension's `destroyed` lifecycle stage triggered, and only then is the extension removed from the registry - `inst-state-el-09`
10. [x] - `p1` - The MOUNTED → UNREGISTERED transition is resource cleanup, not an occupancy action: the unmount it performs dispatches no `unmount_ext` and issues no command, so it has no effect on the URL; once the extension is removed, a router that admitted it receives its release notification (`inst-algo-ra-release-extension`) - `inst-state-el-10`
11. [x] - `p1` - **FROM** MOUNTED **TO** ADMITTED **WHEN** the extension is unmounted (`mountState` `unmounted`): it stays registered and a later mount request mounts it again - `inst-state-el-11`
12. [x] - `p1` - **FROM** ADMITTED **TO** UNREGISTERED **WHEN** `unregisterExtension` is called on an extension that is neither mounted nor being mounted: its `destroyed` stage is triggered and it is removed from the registry - `inst-state-el-12`
13. [x] - `p1` - **FROM** ADMITTED **TO** UNREGISTERED **WHEN** `unregisterExtension` is called while a mount of the extension is in progress (`mountState` `mounting`): the unregistration first waits for that mount to settle. The mount is not interrupted, and the extension stays registered until it settles. The unregistration waits only for this one mount: the Concurrent execution of the mount, or the running entry of an Optional or Exclusive domain's occupancy queue when that entry is the mount. It does not wait for a pending queue entry or for work on other extensions, so it cannot wait on a request that is itself waiting for it; a pending mount of the extension finds it no longer admitted at its turn and takes its own `fallback` (`inst-me-queue-eligibility-at-turn`). The unregistration is not an `unmount_ext` request, so a later mount request does not replace it (`inst-um-superseded-by-mount`): such a request joins the mount in progress or finds the extension mounted, and the unregistration still unmounts and removes the extension once the mount has settled. When an `unmount_ext` request of the extension also waits on the mount, the two share one physical unmount. **IF** the mount succeeded, the extension is unmounted and removed as in `inst-state-el-09`; **IF** it failed, it is removed as in `inst-state-el-12`. The extension stays registered during these waits, including the unmount of `inst-state-el-09`, so a Concurrent mount request that arrives meanwhile can start another mount. The unregistration therefore checks the extension again after each wait: it waits for that mount and unmounts it in the same way, and removes the extension only when no mount of it is running and it is not mounted. Nothing a mount rendered is left without an owner. The wait has no time limit: while a mount never settles, the unregistration does not complete, and a later `registerExtension` or `load_ext` for the same id waits behind it. A microfrontend that awaits its own unregistration inside its lifecycle `mount` therefore waits forever - `inst-state-el-13`

### Factory Cache Lifecycle

- [x] `p2` - **ID**: `cpt-frontx-state-mfe-registry-factory-cache`

**States**: EMPTY, CACHED

**Initial State**: EMPTY

**Transitions**:
1. [x] - `p1` - **FROM** EMPTY **TO** CACHED **WHEN** `build` is called for the first time and a new registry instance is created and stored alongside the snapshot of its plugin and of its router, or of the router's absence - `inst-state-fc-01`
2. [x] - `p1` - **FROM** CACHED **TO** CACHED **WHEN** `build` is called again with the same plugin and the same router, or the same plugin and again no router — returns the existing instance - `inst-state-fc-02`
3. [x] - `p1` - **FROM** CACHED **TO** CACHED **WHEN** `build` is called again with a different plugin, a different router, or a change in the router's presence — the call throws a configuration mismatch error and the cached instance and its snapshot stay unchanged - `inst-state-fc-03`

## 5. Definitions of Done

### Registry Facade Contract

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-registry-registry-contract`

The system **MUST** expose the abstract `MfeRegistry` as the registry facade contract whose construction exports on the package root are the facade and `createMfeRegistryFactory`, obtainable only through `createMfeRegistryFactory().build({ typeSystem, router })` with `router` optional, with the concrete implementation and internal coordination machinery remaining inaccessible to consumers. The abstract router adds no member to `MfeRegistry`.

The package root **MUST** export only what consumers outside the package use, plus the error classes thrown to callers and the abstract router contract (`cpt-frontx-adr-mfe-runtime-public-surface`). The developer-facing `MfeRegistry` reads (`getExtension`, `getDomain`, `getExtensionsForDomain`) reveal no mounted state, no route, and no other domain's occupancy. A registry read **MUST NOT** return `route`: those reads return registrations without it, and apart from the type-system registration of the declaration, the registry passes `route` to no party but the injected router.

The built-in Optional and Exclusive mount strategies **MUST** read their domain's mount set without a public registry read.

The error classes the runtime and its bridges throw to callers **MUST** be public on the package root, because a caller receives them whether or not it inspects them: `MfeError` and its subclasses `MfeLoadError`, `DomainValidationError`, `ExtensionTypeError`, `UnsupportedLifecycleStageError`, `EntryTypeNotHandledError` and `DomainUnregisteringError`, together with `BridgeDisposedError`, `BridgeInactiveError` and `NoActionsChainHandlerError` (`cpt-frontx-adr-mfe-runtime-public-surface`). An error class the runtime never throws to a caller, such as `NoHandlerForActionTargetError`, **MUST** stay internal.

**Implements**:
- `cpt-frontx-flow-mfe-registry-factory-build`

**Touches**:
- Entities: `MfeEntry`, `Extension`
- Interface: `cpt-frontx-interface-mfe-runtime`
- Component: `cpt-frontx-component-mfe-runtime`

### Optional Router in the Factory Configuration

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-registry-router-configuration`

The system **MUST** accept an optional `router` field in `MfeRegistryConfig`, beside `typeSystem`, typed as the abstract router `RouterPort` the package declares (`cpt-frontx-dod-mfe-host-communication-router-port-contract`). The factory **MUST** snapshot both the plugin and the router — or the router's absence — on its first build and **MUST** throw a configuration mismatch error on a later build that supplies a different plugin, a different router, a router after initially omitting one, or no router after initially supplying one, leaving the cached instance unchanged. A registry built with a router **MUST** call the router's `connect` once, in its constructor, right after it keeps the router and before any domain or extension registers, handing it an executor that executes each chain through the registry's own `executeActionsChain` and the registry's own type-system plugin. A registry built with no router **MUST** run every extension with no router call: it makes no `connect` call, registers nothing with a router, sends no release notification, assigns no occupant value, and issues no command.

**Implements**:
- `cpt-frontx-flow-mfe-registry-factory-build`
- `cpt-frontx-state-mfe-registry-factory-cache`
- `cpt-frontx-algo-mfe-registry-router-admission`

**Constraints**: `cpt-frontx-constraint-mfes-router-port`

**Touches**:
- Entities: Abstract router
- Interface: `cpt-frontx-interface-mfe-runtime`, `cpt-frontx-mfes-interface-router-port`
- Component: `cpt-frontx-component-mfe-runtime`

### Router Admission Before Durable Registration, Release at Cleanup

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-registry-router-admission`

The system **MUST**, where a router is injected, register with it each domain and each extension whose declaration carries `route`, through `registerDomain(domainId, route, declaresUnmount)`, where `declaresUnmount` is whether the domain's actions list the `unmount_ext` action type id, and through `registerExtension(extensionId, domainId, route)`, after the runtime's own checks pass and before the registration becomes durable; **MUST NOT** register with it a declaration that carries no `route`; and **MUST** leave a registration the router rejects registered nowhere in the registry — including with the type system, whose own registration of the entity is likewise deferred until after the router admits — throwing the router's error to the caller unchanged — no partial admission. The runtime **MUST NOT** derive a routing token, validate a route name, or check route uniqueness: a declared `route` is passed to the router uninterpreted. The system **MUST** send `releaseExtension` when an admitted extension is unregistered, `releaseDomain` when an admitted domain is unregistered, and both for every admitted extension and domain at terminal disposal, and a release that throws **MUST** be logged without stopping the cleanup. Unregistering a mounted extension **MUST** keep unmounting it before destroying its container, and unregistration and disposal **MUST** issue no command. A domain being unregistered **MUST** be closed to new `registerExtension` calls naming it from the start of its unregistration, so a registration racing the final drain pass can never be admitted against a domain state that is then removed.

**Implements**:
- `cpt-frontx-algo-mfe-registry-router-admission`
- `cpt-frontx-algo-mfe-registry-register-extension`
- `cpt-frontx-algo-mfe-registry-domain-unregister-closes-admission`
- `cpt-frontx-flow-mfe-registry-register-validate-mount`
- `cpt-frontx-state-mfe-registry-entry-lifecycle`
- `cpt-frontx-flow-mfe-registry-unregister-dispose`

**Constraints**: `cpt-frontx-constraint-mfes-router-port`

**Touches**:
- Entities: `Extension`, `ExtensionDomain`, Abstract router
- Component: `cpt-frontx-component-mfe-runtime`
- Sequence: `cpt-frontx-seq-mfe-register-validate-mount`

### Handler Resolution by Declared Base Type — Definition of Done

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-registry-handler-injection`

The system **MUST** resolve a handler for each registered `MfeEntry` by evaluating `typeSystem.isTypeOf(entryTypeId, handler.handledBaseTypeId)` through the injected `TypeSystemPlugin` — the runtime **MUST** contain no type-format string literals used for handler matching, and each handler **MUST** declare the type it handles through `handledBaseTypeId` alone, the registry being the sole selector of a handler.

**Implements**:
- `cpt-frontx-algo-mfe-registry-handler-resolution`

**Touches**:
- Entities: `MfeEntry`, `Extension`
- Component: `cpt-frontx-component-mfe-runtime`

### Register–Validate–Mount Sequence Ownership

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-registry-register-validate-mount`

The system **MUST** own and orchestrate the complete register → type-validate → handler-resolve → domain-admit → router-admit (where a router is injected) → load-on-demand → mount sequence, rejecting any extension whose type validation, domain contract matching, or router admission fails before loading occurs, a rejection disabling only that extension and leaving the registry, every other registration and the shell working, and requesting every mount through a `mount_ext` actions chain.

**Implements**:
- `cpt-frontx-flow-mfe-registry-register-validate-mount`
- `cpt-frontx-algo-mfe-registry-register-extension`

**Touches**:
- Entities: `MfeEntry`, `Extension`
- Component: `cpt-frontx-component-mfe-runtime`
- Sequence: `cpt-frontx-seq-mfe-register-validate-mount`

### Non-Blocking Lifecycle Stage Triggering — Definition of Done

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-registry-lifecycle-stage-triggering`

The system **MUST** trigger the `init`, `activated`, `deactivated`, `destroyed` (extension), and `destroyed` (domain's own) lifecycle stages as non-blocking notifications accompanying their respective transitions — the accompanying transition **MUST NOT** await any stage's dispatched chains, and neither the triggering operation nor the per-domain trigger facade a domain implementation reaches through its runtime context **MUST** yield anything an emitter or domain author can await for chain execution.

**Implements**:
- `cpt-frontx-algo-mfe-registry-lifecycle-stage-triggering`

**Constraints**: `cpt-frontx-constraint-mfes-recursive-chain-execution`

**Touches**:
- Entities: `MfeEntry`, `Extension`, `ExtensionDomain`
- Component: `cpt-frontx-component-mfe-runtime`

### Type Contracts

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-registry-type-contracts`

The system **MUST** define the `MfeHandler` abstract class with `handledBaseTypeId`, `priority`, `bridgeFactory`, `load(entry, extensionId)`, and a registration-time `attachTypeSystem(typeSystem)` the base class implements for every handler — the handler declares the type it handles through `handledBaseTypeId` alone. Type matching **MUST** remain the registry's, evaluated against `handledBaseTypeId`; the plugin a handler receives **MUST** serve only the references its own load path owns, and registration **MUST** be the sole channel by which a handler obtains one. A handler **MUST** bind to a single plugin for its lifetime: re-attaching the plugin it already holds is a no-op, and attaching a different one **MUST** be refused rather than swapped in, since the handler's own caches are keyed by extension and manifest id alone and cannot tell the two plugins' answers apart.

**Implements**:
- `cpt-frontx-algo-mfe-registry-handler-resolution`

**Touches**:
- Entities: `MfeEntry`
- Component: `cpt-frontx-component-mfe-runtime`

## 6. Acceptance Criteria

- [x] The abstract `MfeRegistry` is the registry facade contract; the facade and `createMfeRegistryFactory` are the registry-construction exports of the package root; consumers obtain instances via `createMfeRegistryFactory().build({ typeSystem, router })`, with `router` optional and no router-related member on `MfeRegistry`.
- [x] Handler resolution uses `typeSystem.isTypeOf(entryTypeId, handler.handledBaseTypeId)` exclusively — no type-format string literals appear in the registry's resolution logic.
- [x] `MfeHandler` declares `handledBaseTypeId`, `priority`, `bridgeFactory`, `load`, and `attachTypeSystem`, and the registry alone selects a handler by resolving the entry's type against `handledBaseTypeId`.
- [x] A handler constructed with no type system and passed to the registry through `mfeHandlers` resolves its own type-system-owned references after registration, with no change at the construction site.
- [x] The developer-facing registry reads (`getExtension`, `getDomain`, `getExtensionsForDomain`) return registrations without `route` and reveal no mounted state or other domain's occupancy, and the registry passes `route` to no party but the injected router apart from the type-system registration of the declaration; the Optional and Exclusive strategies read their domain's mount set without a public registry read.
- [x] The factory-with-cache pattern returns the same instance on repeated calls with matching configuration, and throws on configuration mismatch.
- [x] A second build with a different router, with a router after initially omitting one, or omitting a router after initially supplying one throws a configuration mismatch error; a second build with the same plugin and the same router, or the same plugin and again no router, returns the cached instance.
- [x] A registry built with no router registers, mounts, and unmounts extensions, nothing is presented, released, or assigned, and no command is issued to any router.
- [x] An extension whose type validation fails is rejected without being placed into its extension domain.
- [x] An extension whose entry or whose referenced manifest the type system rejects is rejected alone: the registry keeps every other registered extension and domain, every mounted extension still mounted, and later registrations, mounts and unmounts of other extensions proceed as before.
- [x] The package root exports exactly these error classes: `MfeError`, `MfeLoadError`, `DomainValidationError`, `ExtensionTypeError`, `UnsupportedLifecycleStageError`, `EntryTypeNotHandledError`, `DomainUnregisteringError`, `BridgeDisposedError`, `BridgeInactiveError` and `NoActionsChainHandlerError`; `NoHandlerForActionTargetError` is not exported.
- [x] The package root exports only what consumers outside the package use, plus the error classes thrown to callers and the abstract router contract (`cpt-frontx-adr-mfe-runtime-public-surface`): a symbol used only inside the package or only by its tests is not exported.
- [x] An extension with no matching handler is rejected with a handler-not-found error.
- [x] An extension whose domain contract matching fails is rejected before any router call and before anything is stored.
- [x] With a router test double injected, the registry calls `connect` once, in its constructor and before any registration, with an executor that executes each chain through the registry's own `executeActionsChain` and with the registry's own type-system plugin.
- [x] With a router test double injected, every domain and extension registration whose declaration carries `route` is registered with it through `registerDomain(domainId, route, declaresUnmount)` or `registerExtension(extensionId, domainId, route)` after the runtime's own checks pass and before the registration is durable, `declaresUnmount` being `true` exactly for a domain whose actions list the `unmount_ext` action type id; a declaration without `route` is not registered with it; a registration the double rejects throws the double's error unchanged and leaves no domain or extension state, no handler, no advertisement, and no `init` trigger in the registry.
- [x] A domain and an extension that declare a `route` are registered with the router with that `route` unchanged; the runtime itself rejects no registration for the shape or uniqueness of a route.
- [x] Unregistering an admitted extension sends `releaseExtension` for it, unregistering an admitted domain sends `releaseExtension` for each of its extensions and then `releaseDomain`, and disposing the registry sends both for every admitted extension and domain; a release that throws is logged and the cleanup completes.
- [x] Unregistering a mounted extension unmounts it, then destroys its container once, then removes it, and issues no command to the router.
- [x] The `MfeEntry` state machine is honored by the runtime over `loadState` and `mountState`: a registered extension with a matching handler and admitting domain and router is ADMITTED; a load or mount failure leaves it ADMITTED with the error recorded and a later request retries; a successful mount makes it MOUNTED and an unmount returns it to ADMITTED; unregistering removes it; a registration rejection leaves nothing registered.
- [x] When the type system's registration of a domain fails after the router admitted it, the router admission is released once, a `DomainValidationError` is thrown, and nothing of the registration remains; when an extension's fails, the admission is released once, the type system's error is thrown unchanged, and nothing remains.
- [x] A release that throws during that rollback is logged and the error the caller receives is unchanged.
- [x] A domain implementation factory that throws leaves nothing presented to the router and nothing registered.
- [x] A rejected domain registration runs none of the domain's lifecycle hooks.
- [x] Unregistering a domain unregisters the extensions it holds, removes it and releases its router admission; disposing the registry releases every admitted extension and then every admitted domain before the registry clears its own state.
- [x] Registering a domain or an extension whose id is already registered throws before anything is changed or presented to a router, and the registered domain or extension is left unchanged.
- [x] A `registerExtension` call that names a domain whose unregistration has begun is rejected with a domain-unregistering error before any other admission check runs, and the domain id can be registered again once the domain is removed.
- [x] The `init`, `activated`, `deactivated`, `destroyed` (extension), and `destroyed` (domain's own) stages are each triggered alongside their transitions without the transition awaiting the dispatched chains, and neither the triggering operation nor the per-domain trigger facade yields anything awaitable for chain execution.
- [x] A handler holds the one plugin it was registered with for its lifetime: re-attaching that plugin is a no-op and attaching a different plugin is refused.
