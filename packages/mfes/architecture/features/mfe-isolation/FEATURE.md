---
version: 4
description: Specifies isolation of each loaded microfrontend in its own module graph behind an audited trust kernel that concentrates all dynamic-code primitives.
---

# Feature: MFE Runtime Isolation

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Isolated MFE Load](#isolated-mfe-load)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Blob URL Chain Construction](#blob-url-chain-construction)
  - [Per-Load Map and Unit Minting](#per-load-map-and-unit-minting)
  - [Realm Shared-Dependency Cache Rendezvous](#realm-shared-dependency-cache-rendezvous)
  - [Trust-Kernel Guarded Import](#trust-kernel-guarded-import)
- [4. States (CDSL)](#4-states-cdsl)
  - [Isolated Module Lifecycle](#isolated-module-lifecycle)
  - [Per-Load Blob State](#per-load-blob-state)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Audited Trust Kernel — Blob Core](#audited-trust-kernel--blob-core)
  - [Instance-Keyed Load Cache](#instance-keyed-load-cache)
  - [Realm-Shared Dependency Source-Text Cache](#realm-shared-dependency-source-text-cache)
  - [Handler Source-Text Cache](#handler-source-text-cache)
  - [Manifest Delivery and Lookup by Entry](#manifest-delivery-and-lookup-by-entry)
  - [Per-Load Map — Extendable, Never Rewritten](#per-load-map--extendable-never-rewritten)
  - [Shared-Dependency Diagnostics](#shared-dependency-diagnostics)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-mfe-isolation`

## 1. Feature Context

- [x] `p2` - `cpt-frontx-feature-mfe-isolation`

### 1.1 Overview

Isolates each loaded microfrontend in its own module graph behind an audited trust kernel — concentrating all dynamic-code primitives in one safety-annotated, contract-enforced file with a no-mutable-state invariant, retaining backing references for the realm's lifetime to support post-resolution evaluation. The microfrontend is loaded from the one registered manifest that serves its entry — registered by the host, or supplied on demand by the handler's `provideManifest` option — found by entry and read through the manifest's `exposes` record. Across loads only source text is shared: shared text through one byte-budgeted realm cache, a microfrontend's own code through the handler cache. Each load records the blob URL it mints for every shared unit and own chunk it reaches in its **per-load map**; lazy targets extend that map, and no entry in it is ever replaced.

### 1.2 Purpose

A registered microfrontend must evaluate as its own module instance so distinct occupants cannot couple through a shared module record: every specifier a load rewrites — static imports, bare shared-dependency specifiers, and literal and pattern dynamic imports — resolves inside that load's own graph, and a fully opaque `import(expr)` stays native as the one accepted exception (`cpt-frontx-adr-lazy-import-resolution`). At the same time, the dynamic-code primitives isolation requires (dynamic import of inline content, construction of specifier matchers) must be confined to one small, audited, lint-enforced location so the arbitrary-code-admission surface stays provably bounded. This feature defines how that isolation is achieved and how the trust kernel is structured and enforced.

**Requirements**: `cpt-frontx-fr-mfe-runtime-registration`, `cpt-frontx-nfr-security`, `cpt-frontx-nfr-runtime-performance`, `cpt-frontx-nfr-resource-efficiency`

**Principles**: `cpt-frontx-principle-default-deny-admission`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | Registers and loads a microfrontend into the running application; the isolation mechanism is transparent to this actor but guarantees their MFE evaluates as its own isolated instance |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **ADR**: `cpt-frontx-adr-mfe-load-isolation`, `cpt-frontx-adr-shared-dep-reuse`, `cpt-frontx-adr-shared-dep-cache-reach`, `cpt-frontx-adr-mfe-asset-discovery`, `cpt-frontx-adr-lazy-import-resolution`
- **Component**: `cpt-frontx-component-mfe-runtime`
- **Dependencies**: `cpt-frontx-feature-mfe-registry`, `cpt-frontx-feature-mfe-loading`, `cpt-frontx-feature-unit-format-contract`

**Checklist applicability**:
- PERF — Addressed in §5 (Realm-Shared Dependency Source-Text Cache; Handler Source-Text Cache; Shared-Dependency Diagnostics), which address `cpt-frontx-nfr-runtime-performance` and `cpt-frontx-nfr-resource-efficiency`: shared text is held in one cache per realm bounded by a byte budget, and each load reports the shared bytes it fetched and the realm cache's state.
- SEC — Addressed in §5 (Audited Trust Kernel — Blob Core; Instance-Keyed Load Cache), which address `cpt-frontx-nfr-security`: one audited file is the sole site of dynamic import of inline content and accepts only `blob:` or `data:` URLs, and each extension evaluates as its own module instance.
- REL — Addressed in §2 (Isolated MFE Load, Error Scenarios) and §4 (Isolated Module Lifecycle): a load that fails names its cause and its load-cache entry is removed, so a later load attempt starts fresh.
- DATA — Addressed in §3 (Realm Shared-Dependency Cache Rendezvous) and §5 (Realm-Shared Dependency Source-Text Cache; Handler Source-Text Cache; Instance-Keyed Load Cache): what each in-memory cache holds and under which keys (the key forms cite `cpt-frontx-algo-unit-format-contract-shared-text-admission`), the versioned realm entry `{ v: 1, cache }`, and each cache's lifetime — the realm's for the realm cache and the load cache, the handler's for the handler cache. Nothing is stored durably.
- INT — Addressed in §3 (Per-Load Map and Unit Minting; Realm Shared-Dependency Cache Rendezvous) and §5 (Manifest Delivery and Lookup by Entry): the manifest's `exposes` record and fetch lists and the version-namespaced rendezvous are the contracts this feature reads and shares.
- OPS — Addressed in §5 (Realm-Shared Dependency Source-Text Cache; Shared-Dependency Diagnostics): the application sets the realm cache budget through the `sharedDepTextCacheMaxBytes` handler option, and each load on the fetch-list path writes one console diagnostic with the bytes it fetched and the realm cache's figures.
- MAINT — Not applicable because this feature sets no maintainability target of its own; the dynamic-code primitives stay in one lint-enforced file (§5, Audited Trust Kernel — Blob Core).
- TEST — Addressed in §6: the acceptance criteria an implementation is tested against.
- COMPL — Not applicable because this feature handles no regulated or personal data.
- UX — Not applicable because this feature renders no user interface.
- BIZ — Not applicable because this is an internal library feature; its requirements are cited by ID in §1.2.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor and describe the end-to-end flow of a use case.

**Use cases**: `cpt-frontx-usecase-add-microfrontend-to-project`

### Isolated MFE Load

- [x] `p1` - **ID**: `cpt-frontx-flow-mfe-isolation-load`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer's MFE code is loaded and evaluated as a fresh isolated module instance keyed by the extension instance ID, then mounted into its target domain
- Two extensions sharing the same entry definition produce distinct isolated evaluations with no shared module state

**Error Scenarios**:
- The entry module's source cannot be fetched — load fails and its load-cache entry is removed for retry
- The import primitive receives a non-inline-content URL — guard rejects it with a type error before any dynamic import executes
- No registered manifest serves the entry and the handler has no `provideManifest` option — load fails with "no manifest registered for entry X" before any request; more than one registered manifest serves the entry — load fails as ambiguous, naming the manifest ids; `provideManifest` rejects, or returns a manifest that is invalid, whose id is already registered with different content, or that does not serve the entry — load fails naming the entry, and a later load calls the provider again
- A static relative import of an own chunk that no `ownChunks` of a list the load delivered names — the exposed module's list or a lazy or pattern list whose round succeeded — and no earlier step of the load minted — load fails as manifest data naming the list, the manifest, the omitted chunk and the chunk that reached it, with no extra request (`cpt-frontx-algo-mfe-loading-manifest-discovery`, `inst-md-own-chunk-omitted`)
- A chunk's static dependency has no blob URL when that chunk is rewritten — load fails with an error naming the referring chunk and the unbuilt dependency, rather than emitting an origin URL for it
- The microfrontend's own chunks import one another in a cycle, whether closed within one branch or across two branches that fanned out independently — load fails with an `MfeLoadError` naming the chunks on the cycle and the microfrontend
- A declared shared-dependency name survives the rewrite as a bare specifier in an own chunk — load fails with an `MfeLoadError` naming the chunk, the surviving specifier, and the microfrontend
- The entry module throws while it is evaluated, or its evaluated exports lack a usable `mount` and `unmount` — load fails with an `EvaluationLoadError`, keeping the engine's error as its cause when there is one; a lazy import the evaluation awaits is part of the running attempt, so when its request fails the load fails with the typed error of that request, which the strategy may repeat
- A stylesheet the mount waits on fails, or the wait exceeds its bound — the mount goes on without it, and one `StylesheetLoadError` naming the stylesheet URLs concerned, those that failed followed by those still pending, is reported through the strategy; the screen is shown when the wait run through `executeOptional` resolves, which the default strategy does after a warning, so with it the screen is shown without the stylesheet, and a strategy whose `executeOptional` rejects leaves it unrevealed until the container's next mount or unmount

**Steps**:
1. [x] - `p1` - Actor registers the microfrontend entry with the registry - `inst-register`
2. [x] - `p1` - Actor triggers the load action for the microfrontend - `inst-trigger-load`
3. [x] - `p1` - System checks the instance-keyed load cache for an existing promise keyed by the extension instance ID - `inst-check-cache`
4. [x] - `p1` - **IF** a cached load promise exists for this instance ID - `inst-if-cached`
   1. [x] - `p1` - **RETURN** the cached lifecycle (same blob URLs, same module instance, same lifecycle reference) - `inst-return-cached`
5. [x] - `p1` - **ELSE** - `inst-else-new-load`
   1. [x] - `p1` - System resolves the one registered manifest that serves the entry, by the entry's id and not by a reference the entry carries - `inst-resolve-manifest`
      1. [x] - `p1` - System finds the manifests serving the entry by querying the registered manifest type through the type system the registry supplied to the handler at registration, and keeps those whose `exposes[*].entries` hold the entry's id, as `cpt-frontx-algo-mfe-loading-manifest-discovery` specifies (`inst-md-find-manifest`); more than one serving manifest fails the load as ambiguous (`inst-md-exactly-one`) - `inst-manifest-by-id`
      2. [x] - `p1` - **IF** no registered manifest serves the entry, System obtains it from the handler's `provideManifest` option, once per entry at a time, registers it through the handler's attached type system and requires that it serve the entry (`inst-md-provide-manifest`, `inst-md-provide-dedupe`, `inst-md-provide-register`, `inst-md-provide-serves-entry`); **IF** the provider fails or a check fails, the load fails naming the entry (`inst-md-provide-fail`); **IF** there is no `provideManifest` option, System raises an MFE load error "no manifest registered for entry X" (`inst-md-no-provider-fail`) - `inst-manifest-unresolved-raise`
   2. [x] - `p1` - System reads the one `exposes` record whose `entries` name the entry, keyed by the exposed module name, which binds the entry to its entry module, its stylesheets and its fetch list (`inst-md-read-expose-record`), before any shared-dependency source is fetched - `inst-read-expose-record`
   3. [x] - `p1` - System builds the load's shared-dependency blob URLs from the shared units the exposed module's list names, fetched under `cpt-frontx-algo-mfe-loading-manifest-discovery` and minted via `cpt-frontx-algo-mfe-isolation-unit-memo-minting` - `inst-build-shared-blobs`
   4. [x] - `p1` - Once the load's listed units are fetched and minted, System writes exactly one diagnostic for the load at `console.debug` level naming the manifest: the bytes of the units this load itself fetched — excluding the microfrontend's own code, requests it joined and lazy batches — and the realm cache's held bytes, entry count, budget and evictions, read through the cache's `getDiagnostics` operation; **IF** the adopted realm cache has no `getDiagnostics` operation, the diagnostic states that the figures are unavailable. The diagnostic is written before the microfrontend's own chunks are minted and does not wait on them: a load that fails before its listed units are minted — a unit, the entry module or an entry of the list's `ownChunks` failing — writes no diagnostic, and a load whose own code fails after the diagnostic is written keeps it - `inst-emit-load-diagnostic`
   5. [x] - `p1` - System builds the blob URL chain for the entry module and the own chunks of its full static-dependency graph via `cpt-frontx-algo-mfe-isolation-blob-url-chain`, so the own chunks are minted leaves-first after the shared units and the entry module last - `inst-build-expose-chain`
   6. [x] - `p1` - System imports the entry module's blob URL through the trust-kernel guarded import primitive - `inst-import-expose`
      1. [x] - `p1` - A module whose own evaluation throws is raised as an `EvaluationLoadError` that keeps the engine's error as its cause; a lazy import that the evaluation awaits is part of the running attempt, so when its request fails the load fails with the typed error of that request, which the strategy may repeat - `inst-import-evaluation-error`
   7. [x] - `p1` - System validates that the imported module implements the lifecycle contract (mount and unmount functions) - `inst-validate-lifecycle`
   8. [x] - `p1` - **IF** lifecycle contract not satisfied - `inst-if-bad-lifecycle`
      1. [x] - `p1` - System removes the load-cache entry and raises an `EvaluationLoadError`, because the module was evaluated and what it yielded cannot be used; a load that fails at any earlier step has its load-cache entry removed the same way - `inst-evict-raise`
   9. [x] - `p1` - System wraps the lifecycle with stylesheet injection logic and records the load promise in the instance-keyed cache - `inst-cache-promise`
      1. [x] - `p1` - The stylesheet wrapper's `mount` passes every argument it receives to the microfrontend's own `mount`, `mountContext` included. It calls that `mount` within the same synchronous call and returns its result. It may insert the stylesheets first, but it never awaits before the call. This keeps open the synchronous window in which the mount manager records the mounting bridge (`cpt-frontx-algo-mfe-host-communication-registration-propagation`) - `inst-wrap-mount-synchronous`
      2. [x] - `p1` - The stylesheet wrapper's `unmount` awaits the microfrontend's own `unmount` first. It removes the injected stylesheets afterwards, in a `finally`. The microfrontend stays styled while its asynchronous unmount is pending, and the stylesheets are removed even when that unmount throws - `inst-wrap-unmount-styles-last`
      3. [x] - `p1` - When the container the wrapper mounts into is a shadow root and the entry declares stylesheets, the wrapper inserts one style element into that shadow root before it calls the microfrontend's own `mount`. The style element carries rules that hide the host of the shadow root, and what that shadow tree puts in the top layer (a modal dialog, an open popover, and the backdrop of each), and that take pointer input away from them, and nothing else: no attribute and no inline style is written on the host element itself. The gate must preserve the content's eligibility for focus: it must neither prevent an otherwise valid focus request during mount nor clear focus when it is inserted or removed, so it must not hide the content through visibility, display suppression or inertness. The hiding is immediate also on a host that declares an opacity transition. While the gate is in place, visually hidden controls remain reachable through sequential keyboard navigation, a focused control can receive keyboard input and activation, and the content remains available to assistive technology. The pointer guard is inherited, not absolute: a descendant that itself declares `pointer-events: auto` stays a pointer target. Top-layer content of a shadow root nested inside the microfrontend is not reached. A fullscreen element is not hidden. When the embedding document sets the host to `display: contents`, the host has no box and the host rule's opacity does not hide ordinary shadow content; the inherited pointer guard still applies, and the rules for top-layer content still hide it. A declaration of the microfrontend's own that carries `!important` on the host or on a top-layer element, in a style that follows the gate with equal or higher specificity, overrides the gate for that element. A modal dialog the microfrontend opens while the gate is in place stays modal while unseen, so the rest of the document is inert until the reveal. These limits last until the gate is removed under `inst-wrap-gate-reveal`. When the container is not a shadow root, or the entry declares no stylesheets, the wrapper inserts no such element - `inst-wrap-mount-gate`
      4. [x] - `p1` - The wrapper removes the style element that hides the host when every stylesheet it injected into the shadow root has settled, whether it loaded or failed, or when a fixed bound passes, whichever comes first. Reveal restores the authored opacity while transitions are still suppressed and only then removes the remaining gate rules, in one task, so removing the gate does not start an opacity transition that the host, a modal dialog, an open popover or a backdrop declares. A stylesheet that fails, or that does not settle within the bound, is reported once, naming the stylesheet URLs concerned; the host is shown when the wait run through `executeOptional` resolves, which the default strategy does after a warning, so with it the host is shown without the stylesheet, and a strategy whose `executeOptional` rejects leaves the host hidden until the container's next mount or unmount - `inst-wrap-gate-reveal`
         1. [x] - `p1` - While the gate is in place the wrapper also checks the stylesheets it tracks at each animation frame, whose callback runs before that frame is painted, and a stylesheet counts as settled for that reveal when its load is reported or when it is found applied at an animation frame, whichever comes first. A link's sheet is never found applied while it is not attached. A link whose `load` or `error` event has already been seen counts as applied once its sheet is attached, whatever its import tree holds: an already loaded link fires no further event, and an import the browser never fetches, such as one whose `supports()` condition is false, stays without a sheet after the link has loaded. A link that has not reported yet, whether the attempt created it or reuses it from an earlier mount, counts as applied only when no `@import` inside its sheet, recursively, is still without its own sheet and every sheet in that tree can be read; a sheet whose rules cannot be read, a cross-origin one, at any depth, can be attached while its imports are still arriving, so such a link waits for its event - `inst-wrap-gate-frame-check`
      5. [x] - `p1` - Each mount into a container is its own gate attempt. An unmount of the container, or a second mount into the same container, cancels the attempt that is still pending: its event listeners are removed, its timer is cleared, its style element is removed alongside the injected stylesheets in the unmount's `finally`, and a stylesheet event the cancelled attempt receives afterwards changes nothing; a mount whose stylesheet injection or whose own `mount` throws cancels its attempt the same way only while its attempt is still the container's current one, a container that holds no gate attempt having no attempt to compare against and its stylesheets being removed regardless, before the original error is rethrown, and a `mount` whose returned promise rejects cancels its attempt the same way when that attempt is still the container's current one, the rejection reaching the caller unchanged. A stylesheet element that an earlier mount left in the container at an index the new list no longer has is removed - `inst-wrap-gate-attempt`
      6. [x] - `p1` - The stylesheet wait of a mount is work the mount can go on without. The wrapper starts it at mount without awaiting it, so the wrapper's `mount` stays synchronous (`inst-wrap-mount-synchronous`), and runs it through the strategy's `executeOptional`; the screen is revealed when that wait resolves, and a strategy whose `executeOptional` rejects leaves the screen unrevealed until the container's next mount or unmount. The default strategy writes a warning and resolves, so the screen is shown without the stylesheet, as the reveal bound does, and the wait is bounded by the same timeout constant as the reveal bound. The load-time stylesheet preload is a hint and stays outside the strategy - `inst-wrap-gate-through-optional`
      7. [x] - `p1` - A stylesheet that fails to load, and a stylesheet wait that exceeds its bound, are each raised inside the wait as one `StylesheetLoadError` carrying every stylesheet URL concerned, the URLs that failed in the order they failed followed by the URLs still pending, its message stating which failed and which were still pending - `inst-wrap-gate-stylesheet-error`
6. [x] - `p1` - Actor mounts the returned lifecycle into the target domain container - `inst-actor-mount`
7. [x] - `p1` - **RETURN** the mounted lifecycle instance - `inst-return-lifecycle`

## 3. Processes / Business Logic (CDSL)

Internal system functions that implement the isolation mechanism.

### Blob URL Chain Construction

- [x] `p1` - **ID**: `cpt-frontx-algo-mfe-isolation-blob-url-chain`

**Input**: A chunk filename — the entry module's on the initial build, a lazy chunk's on a lazy build — the requesting lineage (ancestor filenames whose construction transitively awaits this one), a build-scoped failure signal, and per-load state (base URL, entry ID, an in-flight construction registry — a transient join point that lets concurrent requesters for one filename share a single construction — and the per-load map, which holds the shared-dependency blob URLs and is the one durable record of completed constructions)

**Output**: The per-load map extended with the requested chunk and every chunk of its transitive static-dependency graph, or a failure of the chain build

**Steps**:
1. [x] - `p1` - Operate under a failure signal created fresh for each chain build — the initial entry-module build, or one lazy-chunk resolution — and shared only by the recursive constructions of that same build, so a failed build never suppresses or fails a later independent build within the same load - `inst-build-failure-scope`
2. [x] - `p1` - Check whether the chunk filename is already present in the per-load map - `inst-check-map`
3. [x] - `p1` - **IF** chunk already mapped - `inst-if-mapped`
   1. [x] - `p1` - **RETURN** immediately (already computed for this load) - `inst-return-mapped`
4. [x] - `p1` - Check whether the requested filename already appears in the lineage carried by this request, which would make its own construction depend on itself — a cycle this load's graph cannot express - `inst-check-ancestor-cycle`
5. [x] - `p1` - **IF** the filename is present in its own lineage - `inst-if-ancestor-cycle`
   1. [x] - `p1` - **RETURN** error — fail this chain build with a diagnostic naming the chunk and the lineage that closes the cycle, without constructing and **without awaiting**, so no circular wait is created - `inst-raise-ancestor-cycle`
6. [x] - `p1` - **WHEN** a cycle is detected — in a construction's own lineage or in a joined lineage — emit the diagnostic as the raised `MfeLoadError` itself, once per chunk per chain build, naming the chunk, the lineage that closes the cycle — the own chunks on the cycle — the microfrontend, and the remedy (rebuild the microfrontend so its chunk graph is acyclic), rather than as a warning alongside a degraded resolution - `inst-diagnose-cycle`
7. [x] - `p1` - Check whether a construction promise for this filename is already in flight in the per-load in-flight construction registry - `inst-check-inflight`
8. [x] - `p1` - **IF** an in-flight promise exists - `inst-if-inflight`
   1. [x] - `p1` - Form the union of this request's own lineage and the lineage recorded on the in-flight entry - `inst-join-lineage-union`
   2. [x] - `p1` - **IF** that union already names the requested filename — awaiting it would close a cycle across two branches that fanned out independently, which is the cross-branch circular wait this check exists to prevent - `inst-if-join-cycle`
      1. [x] - `p1` - **RETURN** error — fail this chain build with the same diagnostic as `inst-raise-ancestor-cycle`, without awaiting, so no circular wait is created across the two branches - `inst-raise-join-cycle`
   3. [x] - `p1` - **ELSE** contribute this request's own lineage into the in-flight entry's lineage before awaiting it, so that a later request issued by the joined construction back into this branch is detectable as the cycle it is - `inst-contribute-lineage`
   4. [x] - `p1` - **RETURN** the existing in-flight promise (concurrent callers share one construction) - `inst-return-inflight`
9. [x] - `p1` - Register an in-flight entry for this filename carrying a lineage seeded from the requesting lineage, and thread that lineage — live, not a snapshot — through this construction and into every dependency it recurses into - `inst-register-inflight`
10. [x] - `p1` - **IF** the build's failure signal is already raised when this construction begins - `inst-if-failed-at-entry`
    1. [x] - `p1` - **RETURN** without fetching, abandoning work this build will never use - `inst-return-failed-at-entry`
11. [x] - `p1` - Obtain the own chunk's source text through the handler source-text cache, keyed by the chunk's absolute URL: an own chunk that the `ownChunks` of a list the load delivered names — the exposed module's list or a lazy or pattern list whose round succeeded — joins the request that list's round already issued, so its fetch never waits for minting. A static relative import of an own chunk that no `ownChunks` of a list the load delivered names and no earlier step of the load minted issues no request and fails the load as manifest data (`cpt-frontx-algo-mfe-loading-manifest-discovery`, `inst-md-own-chunk-omitted`), within the one-round bound of `cpt-frontx-dod-mfe-loading-one-round-load`. The text is held in the handler source-text cache only and is never admitted to the realm cache; that cache never evicts an in-flight entry (`cpt-frontx-dod-mfe-isolation-handler-source-text-cache`) - `inst-fetch-source`
12. [x] - `p1` - **IF** the build's failure signal was raised by another branch while this fetch was in flight - `inst-if-failed-after-fetch`
    1. [x] - `p1` - **RETURN** without minting a blob URL - `inst-return-failed-after-fetch`
13. [x] - `p1` - Parse all relative static import filenames from the chunk source - `inst-parse-static-imports`
14. [x] - `p1` - Fan the sibling dependency recursions out concurrently rather than awaiting each sibling's entire subtree before starting the next; the own-chunk requests were all issued in the load's one round, which has no concurrency limit (`cpt-frontx-adr-mfe-asset-discovery`), so the fan-out adds no request - `inst-fanout-siblings`
15. [x] - `p1` - **FOR EACH** dependency filename in the parsed static imports - `inst-for-each-dep`
    1. [x] - `p1` - Recursively build the blob URL chain for the dependency, passing a lineage extended with this chunk's own filename - `inst-recurse-dep`
16. [x] - `p1` - Await every sibling recursion and scan the outcomes in declaration order — not completion order — for the first failure, so the reported error is deterministic regardless of which sibling lost the wall-clock race - `inst-first-failure-declaration-order`
17. [x] - `p1` - **IF** a sibling recursion failed - `inst-if-sibling-failed`
    1. [x] - `p1` - Raise this build's failure signal and propagate that first failure to the caller - `inst-raise-build-failure`
18. [x] - `p1` - **IF** the build's failure signal was raised by a branch outside this construction's own subtree - `inst-if-failed-elsewhere`
    1. [x] - `p1` - **RETURN** without minting a blob URL - `inst-return-failed-elsewhere`
19. [x] - `p1` - Rewrite all relative static import specifiers to their resolved blob URLs from the per-load map - `inst-rewrite-static`
20. [x] - `p1` - Raise an MFE load error for any static dependency that has no entry in the per-load map when its referrer is rewritten, naming the referring chunk and the dependency, rather than emitting an origin URL for it - `inst-raise-unbuilt-dep`
21. [x] - `p1` - Rewrite all bare shared-dependency specifiers to their shared-dependency blob URLs in the per-load map - `inst-rewrite-shared`
22. [x] - `p1` - Assert that no shared-dependency name the manifest declares survives the rewrite as a bare specifier in the own chunk's rewritten source, checked in the same two import forms — `from "x"` and `import "x"` — a dynamic import having become the lazy-import call and standing outside this check - `inst-assert-own-no-bare-specifier`
23. [x] - `p1` - **IF** a declared shared-dependency name survives that assertion - `inst-if-own-bare-specifier`
    1. [x] - `p1` - **RETURN** error — fail this chain build with an `MfeLoadError` naming the chunk, the surviving specifier, and the microfrontend - `inst-raise-own-bare-specifier`
24. [x] - `p1` - **IF** the rewritten source still carries, in those same two import forms, a specifier the manifest never declared which is well-formed as a package module specifier — an optionally scoped package name with an optional subpath, carrying no whitespace, quote, parenthesis, colon or line break — emit a console warning naming the chunk, that specifier, and the microfrontend, and proceed - `inst-warn-own-undeclared-specifier`
25. [x] - `p1` - Replace each `import.meta.url` token sequence — never one inside a string or comment — with the chunk's resolved HTTP location, the URL its file was fetched from, to preserve relative URL resolution under blob evaluation - `inst-rewrite-meta-url`
26. [x] - `p1` - **IF** the rewritten source references the lazy-import ABI entry point - `inst-if-lazy-ref`
    1. [x] - `p1` - Mint or reuse the per-load lazy-loader stub blob URL and inject its import at the top of the source - `inst-inject-lazy-stub`
27. [x] - `p1` - Wrap the fully rewritten source in a blob, create a blob URL, and record it in the per-load map - `inst-create-blob`
28. [x] - `p1` - **RETURN** with the blob URL present in the per-load map, which is the durable record of this construction - `inst-return-complete`
29. [x] - `p1` - **WHEN** a construction settles — fulfilled or rejected — without a blob URL recorded for its filename (abandonment because another branch of the same build failed, or its own failure — including a detected cycle), remove its in-flight registry entry, so a later request re-attempts construction instead of joining a settled promise that produced nothing - `inst-settle-drop-inflight`

### Per-Load Map and Unit Minting

- [x] `p1` - **ID**: `cpt-frontx-algo-mfe-isolation-unit-memo-minting`

**Input**: The load's reachable unit set — unit ids and their source text admitted to the realm cache under `cpt-frontx-algo-unit-format-contract-shared-text-admission` — and the load's per-load map

**Output**: The per-load map extended to one blob URL per unit the load reaches; raw unit text cached realm-wide, blob URLs minted once per unit per load

**Steps**:
1. [x] - `p1` - Walk the load's reachable units leaves-first, processing each unit only after every unit it depends on has a blob URL in this load's per-load map, so a unit's specifiers are always rewritten to minted URLs - `inst-umm-leaves-first`
2. [x] - `p1` - **FOR EACH** unit, resolve every intra-package relative import against the member module that carries it — in a multi-module unit each member's relative specifier resolves against that member's own module path, never against the unit's first member alone — so a unit built from an import cycle still mints working specifier edges - `inst-umm-per-member-relative`
3. [x] - `p1` - Rewrite every bare specifier to this load's blob URL for the shared-dependency unit it names, including subpath specifiers: a specifier such as `pkg/subpath` resolves to the unit of the package's subpath module, not to the package root alone, so no bare specifier survives into a minted blob - `inst-umm-subpath-rewrite`
   1. [x] - `p1` - **IF** a declared shared-dependency name nevertheless survives the rewrite as a bare specifier, checked by the rule `inst-assert-own-no-bare-specifier` applies, **RETURN** error — fail the load, or on a lazy target's first use that lazy import, with an `MfeLoadError` naming the unit, the surviving specifier and the microfrontend; an undeclared, well-formed package module specifier that survives produces a console warning naming the same three and the load proceeds - `inst-umm-unresolved-specifiers`
   2. [x] - `p1` - Rewrite every literal and every pattern dynamic import in the unit's text to the lazy-import call `cpt-frontx-algo-mfe-loading-lazy-import-abi` specifies, at mint time — a pattern import with the path computed at runtime and resolved through the fetch list's pattern records; only a fully opaque `import(expr)` stays native, as the one accepted exception to isolation (`cpt-frontx-adr-lazy-import-resolution`). At run time on a fetch-list load, a lazy target with no fetch list fails that lazy import with an `MfeLoadError`, for a call from a shared unit and from the microfrontend's own code alike; the microfrontend already loaded is unaffected (`cpt-frontx-algo-mfe-loading-lazy-import-abi`) - `inst-umm-dynamic-import-rewrite`
   3. [x] - `p1` - Replace every `import.meta.url` token sequence in the unit's text with that unit's resolved location, the URL its file was fetched from, as for an own chunk (`inst-rewrite-meta-url`), so relative URL resolution survives blob evaluation, while the unit's cached bytes stay unchanged - `inst-umm-meta-url`
4. [x] - `p1` - Mint exactly one blob URL per unit for this load and record it in the per-load map under the unit id, so two dependents of one unit share its module record inside this load's graph while a different load mints its own - `inst-umm-one-blob-per-unit`
5. [x] - `p1` - Extend the per-load map, never rewrite it: a lazily reached unit set adds entries to the same map (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-lazy-roots`) and no entry is replaced, so a specifier rewritten earlier always names a live blob URL - `inst-umm-memo-extendable`
6. [x] - `p1` - Keep raw unit text in the realm cache under the key `cpt-frontx-algo-unit-format-contract-shared-text-admission` derives for it (`inst-derive-key`), shared across loads, while the minted blob URLs stay per-load (`cpt-frontx-adr-shared-dep-cache-reach`) - `inst-umm-text-realm-blob-perload`
7. [x] - `p1` - **RETURN** the extended per-load map - `inst-umm-return`

### Realm Shared-Dependency Cache Rendezvous

- [x] `p1` - **ID**: `cpt-frontx-algo-mfe-isolation-realm-shared-dep-cache-rendezvous`

**Input**: The realm's global object, and the protocol version this evaluated copy of the package speaks

**Output**: The bounded shared-dependency source-text cache this copy's loads consult — the one cache compatible copies in the realm converge on, or a cache local to this copy where the realm's entry cannot be understood

**Steps**:
1. [x] - `p1` - Read the realm-global slot `Symbol.for('@gears-frontx/mfes:shared-dep-text-cache:1')`, whose description carries the protocol version this copy speaks, and expect an entry of shape `{ v: 1, cache }` — `v` the protocol version, compared by equality, and `cache` an object exposing the operations `get`, `set` and `delete` as functions, plus an optional `getDiagnostics` operation returning `{ bytes, entries, budget, evictions }` — the held bytes, entry count, budget and evictions; the accessor is internal, and the shared-unit fetcher on `./unit-loader` reaches the cache only through it, so obtaining the cache adds no exported symbol and no consumer-visible operation (`cpt-frontx-constraint-mfes-realm-shared-dep-cache`) - `inst-rsdc-read-slot`
2. [x] - `p1` - **IF** the slot holds nothing - `inst-rsdc-if-empty`
   1. [x] - `p1` - Create the cache with the byte budget this handler's configuration sets, or the default budget when it sets none, with the `getDiagnostics` operation, and publish the entry `{ v: 1, cache }` into the slot synchronously, before returning it, so two copies initializing in one realm cannot each end up holding a cache of their own; the first handler that publishes the cache therefore sets the realm's budget - `inst-rsdc-publish`
3. [x] - `p1` - **ELSE IF** the entry carries the protocol version this copy speaks - `inst-rsdc-if-version-known`
   1. [x] - `p1` - Adopt the cache the entry carries unchanged, recognizing it by `get`, `set` and `delete` being functions rather than by class identity; an adopted cache without `getDiagnostics` is used all the same, and the per-load diagnostic then states that the figures are unavailable (`inst-emit-load-diagnostic`); a budget this handler's configuration sets does not alter the adopted cache, so a configured budget never multiplies the realm's footprint - `inst-rsdc-adopt`
   2. [x] - `p1` - Adopt a structurally conforming entry whichever same-realm code published it: the slot is trusted same-realm coordination state, not an authenticity or confidentiality boundary, so the version and structural checks guard against accidental incompatibility and neither establish publisher identity nor prevent a same-realm publisher from observing or substituting cached source text; no cross-copy authentication is attempted (`cpt-frontx-adr-shared-dep-cache-reach`) - `inst-rsdc-trusted-coordination`
4. [x] - `p1` - **ELSE** the entry is malformed, or carries a protocol version this copy does not recognize - `inst-rsdc-else-version-unknown`
   1. [x] - `p1` - Treat the slot as absent, emit a diagnostic naming the unrecognized entry, and neither read, mutate, replace nor delete it — a copy that cannot establish the entry's semantics must not act on them, and an incompatible future protocol occupies a slot of its own rather than contending for this one - `inst-rsdc-leave-unknown`
   2. [x] - `p1` - Fall back to a cache local to this evaluated copy, bounded by the same byte budget and shared by every handler of that copy, so reuse degrades to copy scope rather than failing the load - `inst-rsdc-fallback-local`
5. [x] - `p1` - Hold the resulting cache per handler as a reference obtained here rather than as a field static to this copy, so the reference is instance-held while the cache it names is realm-shared and the scope stays legible where it is read - `inst-rsdc-hold-reference`
6. [x] - `p1` - **RETURN** that cache, which every shared text this copy loads is looked up in and published into for the realm's lifetime; it is bounded by a byte budget with least-recently-used eviction, a resident fulfilled value stays strongly reachable until evicted, and no handler discard, registry disposal, extension unmount or extension unregistration clears or releases it - `inst-rsdc-return-cache`

### Trust-Kernel Guarded Import

- [x] `p1` - **ID**: `cpt-frontx-algo-mfe-isolation-trust-kernel-import`

**Input**: URL string provided as the target for dynamic module import

**Output**: Evaluated ES module record, or a type error if the URL does not begin with an inline-content scheme

**Steps**:
1. [x] - `p1` - Inspect the leading scheme of the URL - `inst-inspect-scheme`
2. [x] - `p1` - **IF** URL does not begin with `blob:` or `data:` - `inst-if-invalid-scheme`
   1. [x] - `p1` - **RETURN** error — reject with a type error identifying the non-conforming URL - `inst-reject-scheme`
3. [x] - `p1` - Execute the dynamic import of the inline-content URL through the trust kernel - `inst-exec-import`
4. [x] - `p1` - **RETURN** the evaluated module record - `inst-return-module`

## 4. States (CDSL)

### Isolated Module Lifecycle

- [x] `p2` - **ID**: `cpt-frontx-state-mfe-isolation-module-lifecycle`

**States**: UNLOADED, ISOLATED, ACTIVE, DISPOSED

**Initial State**: UNLOADED

**Transitions**:
1. [x] - `p1` - **FROM** UNLOADED **TO** ISOLATED **WHEN** the blob URL chain is successfully built and the entry module is imported through the trust kernel, with the load promise recorded in the instance-keyed cache - `inst-to-isolated`
2. [x] - `p1` - **FROM** ISOLATED **TO** ACTIVE **WHEN** the lifecycle's mount operation is invoked and the MFE is rendered into the target domain container - `inst-to-active`
3. [x] - `p1` - **FROM** ACTIVE **TO** DISPOSED **WHEN** the lifecycle's unmount operation is invoked and the MFE is removed from the domain container - `inst-to-disposed`
4. [x] - `p1` - **FROM** UNLOADED **TO** UNLOADED **WHEN** a load attempt fails, including one whose own chunks import one another in a cycle; the load-cache entry is removed so a subsequent load attempt starts fresh - `inst-load-failed-retry`
5. [x] - `p1` - **FROM** DISPOSED **TO** ACTIVE **WHEN** the lifecycle's mount operation is invoked again for the same extension instance; the load-cache entry is reused, so no module is re-evaluated and no blob URL is minted - `inst-remount`

### Per-Load Blob State

- [x] `p2` - **ID**: `cpt-frontx-state-mfe-isolation-load-blob-state`

**States**: INITIALIZING, BUILDING, COMPLETE, FAILED

**Initial State**: INITIALIZING

**Transitions**:
1. [x] - `p1` - **FROM** INITIALIZING **TO** BUILDING **WHEN** the shared-dependency blob URLs are constructed and the entry module's chain build begins - `inst-blob-building`
2. [x] - `p1` - **FROM** BUILDING **TO** COMPLETE **WHEN** all chunks in the dependency graph have blob URLs recorded in the per-load map - `inst-blob-complete`
3. [x] - `p1` - **FROM** COMPLETE **TO** BUILDING **WHEN** a lazy target's first use starts a chain build that extends the per-load map - `inst-blob-lazy-extend`
4. [x] - `p1` - **FROM** BUILDING **TO** COMPLETE **WHEN** a lazy target's chain build fails; only that lazy import fails, and the per-load map keeps every entry it held - `inst-blob-lazy-failed`
5. [x] - `p1` - **FROM** INITIALIZING **TO** FAILED **WHEN** building the shared-dependency blob URLs fails; the load fails and its load-cache entry is removed (`inst-load-failed-retry`) - `inst-blob-shared-failed`
6. [x] - `p1` - **FROM** BUILDING **TO** FAILED **WHEN** the entry module's chain build fails; the load fails and its load-cache entry is removed (`inst-load-failed-retry`) - `inst-blob-failed`

## 5. Definitions of Done

### Audited Trust Kernel — Blob Core

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-isolation-blob-core`

The system **MUST** maintain a single audited trust-kernel file that is the sole site of dynamic import of inline content and dynamic construction of specifier matchers. Every exported function in this file **MUST** carry a safety rationale, the file **MUST** declare no mutable module-level state, it **MUST** import no dangerous host capabilities, and the dynamic-import function **MUST** guard its input to accept only scheme-prefixed inline-content URLs (`blob:` or `data:`). A custom lint rule **MUST** enforce that these dynamic-code primitives appear only in this file.

**Implements**:
- `cpt-frontx-flow-mfe-isolation-load`
- `cpt-frontx-algo-mfe-isolation-trust-kernel-import`

**Constraints**: none owned

**Covers (PRD)**: `cpt-frontx-nfr-security`

**Touches**:
- Entities: `MfeEntry`

### Instance-Keyed Load Cache

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-isolation-handler-load-cache`

The system **MUST** key the load cache by the extension instance ID (not the entry definition ID) so that two extensions sharing the same entry definition produce distinct blob URL chains and distinct module evaluations. The cache **MUST** retain load promises for the realm's lifetime and **MUST NOT** revoke blob URLs after the import resolves, because a module may continue evaluating after its import promise settles. A re-load or re-registration of the same extension instance **MUST** reuse its existing entry and mint nothing new, so the cache is bounded by the extension instances registered and **MUST** have no capacity-driven eviction. A failed load's entry **MUST** be removed, including a load whose own chunks import one another in a cycle, so a later attempt starts fresh.

The load cache **MUST** remain class-static within one evaluated copy of the package, so every handler that copy constructs recognizes a repeat load of the same extension instance, and it **MUST NOT** be reached through the realm shared-dependency cache protocol (`cpt-frontx-algo-mfe-isolation-realm-shared-dep-cache-rendezvous`) or shared with any other evaluated copy by any other means (`cpt-frontx-adr-mfe-load-isolation`, `cpt-frontx-adr-shared-dep-cache-reach`).

**Implements**:
- `cpt-frontx-flow-mfe-isolation-load`
- `cpt-frontx-algo-mfe-isolation-blob-url-chain`

**Constraints**: none owned

**Covers (PRD)**: `cpt-frontx-nfr-security`

**Touches**:
- Entities: `MfeEntry`

### Realm-Shared Dependency Source-Text Cache

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-isolation-realm-shared-dep-text-cache`

The system **MUST** hold shared text in one cache per JavaScript realm, the realm cache, which every compatible independently loaded copy of the package in that realm converges on through the version-namespaced rendezvous `cpt-frontx-algo-mfe-isolation-realm-shared-dep-cache-rendezvous` specifies. The realm cache **MUST** hold only shared text — list items — each admitted as fetched under the key `cpt-frontx-algo-unit-format-contract-shared-text-admission` derives for it (`inst-derive-key`). A microfrontend's own code — its entry module, its further and lazy chunks, and the own chunks a fetch list's `ownChunks` names — **MUST NOT** be admitted to the realm cache.

The realm entry **MUST** have the shape `{ v: 1, cache }`: `v` is the protocol version, and `cache` exposes the operations `get`, `set` and `delete`, and optionally `getDiagnostics`, returning `{ bytes, entries, budget, evictions }` — the held bytes, entry count, budget and evictions. A cache this package creates **MUST** carry `getDiagnostics`; an adopted cache without it **MUST** still be used, and the per-load diagnostic then states that the figures are unavailable.

The realm cache **MUST** be bounded by a byte budget on the source text it retains, once for the whole realm: the budget **MUST NOT** multiply by handler count or by compatible package-copy count, and admitting text that would exceed it **MUST** evict least-recently-used entries until the retained bytes fit. Bytes **MUST** be accounted as the UTF-8 byte length of the text when the text is fulfilled, since an in-flight fetch has no size yet. The default budget is 4 MiB (4 × 1024 × 1024 = 4,194,304 bytes). An application sets its own budget through the `sharedDepTextCacheMaxBytes` field of the handler configuration `MfeLoaderConfig`. The budget **MUST** be the one set by the first handler that publishes the realm cache, or the default when that handler sets none; later handlers **MUST** adopt the published cache unchanged. A single text larger than the whole budget **MUST NOT** be retained: it is evicted as soon as its size is known, and the load that fetched it proceeds with the text it already holds.

Every test that touches the realm slot **MUST** clear the slot before and after it runs, so no test observes a realm cache another test published.

Code outside the package **MUST** admit text to the realm cache only through the shared-unit fetcher on `./unit-loader`, which fetches and admits under the same discipline as a microfrontend load and derives the cache key itself. Convergence **MUST** add no other public surface: no exported symbol, no capability method on any type in the DESIGN's API Contracts table, and no constructor argument, so the cache is reached only through an internal accessor (`cpt-frontx-constraint-mfes-realm-shared-dep-cache`). The cache **MUST** retain both in-flight and fulfilled source-text promises, holding a resident fulfilled value strongly until eviction so that a later compatible handler in that realm still receives the hit, and **MUST** share source text only: every load **MUST** still construct its own isolated module graph over the text it retrieves.

Its lifetime **MUST** be the realm's. The system **MUST NOT** count retainers on it, and **MUST NOT** clear or release it when a handler is discarded, a registry is disposed, an extension is unmounted, or an extension is unregistered; no expiry window applies. Eviction **MUST** be capacity-driven or identity-checked only, so a caller already holding an evicted promise proceeds unaffected and a rejection can never remove a promise a later load published under the same key.

On meeting a realm entry that is malformed or carries a protocol version it does not recognize, a copy **MUST** treat the entry as absent, emit a diagnostic, leave the entry unread, unmutated, unreplaced and undeleted, and serve that copy's loads from a cache local to itself, bounded by the same byte budget and shared by every handler of that copy; an incompatible future protocol **MUST** occupy a rendezvous slot of its own rather than this one.

A structurally conforming protocol entry **MUST** be adopted whichever same-realm code published it. The rendezvous is trusted same-realm coordination state, not an authenticity or confidentiality boundary: the version and structural checks guard against accidental incompatibility and **MUST NOT** be presented as publisher authentication or as preventing a same-realm publisher from observing or substituting cached source text, which `cpt-frontx-adr-shared-dep-cache-reach` records as an accepted consequence.

**Implements**:
- `cpt-frontx-flow-mfe-isolation-load`
- `cpt-frontx-algo-mfe-isolation-realm-shared-dep-cache-rendezvous`

**Constraints**: `cpt-frontx-constraint-mfes-realm-shared-dep-cache`

**Covers (PRD)**: `cpt-frontx-nfr-runtime-performance`, `cpt-frontx-nfr-security`

**Touches**:
- Entities: `MfeEntry`

### Handler Source-Text Cache

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-isolation-handler-source-text-cache`

Each handler **MUST** hold a microfrontend's own code — its entry module, its further and lazy chunks, and the own chunks a fetch list's `ownChunks` names — in a source-text cache of its own, keyed by absolute URL and holding the in-flight or fulfilled text promise. The handler cache **MUST** hold only that own code: list items **MUST NOT** pass through it, so the realm byte budget bounds all retained shared text. It **MUST NOT** evict an in-flight entry; its bound of 256 entries with least-recently-used eviction applies to settled entries. Its lifetime is the handler's, and it sits outside the realm byte budget.

**Implements**:
- `cpt-frontx-algo-mfe-isolation-blob-url-chain`

**Constraints**: none owned

**Covers (PRD)**: `cpt-frontx-nfr-runtime-performance`, `cpt-frontx-nfr-resource-efficiency`

**Touches**:
- Entities: `MfeEntry`

### Manifest Delivery and Lookup by Entry

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-isolation-manifest-reference-resolution`

The handler **MUST** find the manifest that serves an entry by the entry's id: it queries the registered manifest type through the type system the registry supplied to it at registration and keeps those whose `exposes[*].entries` hold the id, on every load, and **MUST** use exactly one serving manifest — more than one fails the load as ambiguous, naming the ids. When none serves the entry, the handler **MUST** call its `provideManifest` option, once per entry at a time, register the result through the attached type system without replacing and require that it serve the entry; the same content under a registered id **MUST** be used as it is, and a rejection, a validation error, an id already registered with different content or a manifest that does not serve the entry **MUST** fail that load alone, naming the entry, without retry within the load. Without the option the handler **MUST** fail the load with "no manifest registered for entry X". The runtime **MUST NOT** fetch a manifest itself, and **MUST** read the entry module, stylesheets and fetch list through the one `exposes` record that names the entry. The handler **MUST** carry the type system the registry supplied, and a handler registered into no registry carries none. A registered entry and the manifest serving it are admitted input, whether registered by the host or by the handler from `provideManifest`; type-system validation is structural, not authorization.

**Implements**:
- `cpt-frontx-flow-mfe-isolation-load`

**Constraints**: none owned

**Touches**:
- Entities: `MfeEntry`

### Per-Load Map — Extendable, Never Rewritten

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-isolation-unit-memo`

Each load **MUST** mint its units leaves-first — every unit after the units it depends on — rewriting each unit's bare and relative specifiers to this load's own blob URLs, one blob URL per unit, recorded in the per-load map under each unit id. Relative imports inside a multi-module unit **MUST** resolve against the member module that carries them, never against the unit's first member alone, and a subpath bare specifier (such as `pkg/subpath`) **MUST** resolve to the unit of the package's subpath module rather than the package root. The per-load map **MUST** be extendable — a lazily reached unit set adds entries — and **MUST NOT** be rewritten, so an earlier rewrite never names a dead blob URL. Every literal and every pattern dynamic import in a shared unit **MUST** be rewritten to the lazy-import call at mint time; only a fully opaque `import(expr)` stays native. At run time on a fetch-list load, a lazy target with no fetch list **MUST** fail that lazy import with an `MfeLoadError`, for a call from a shared unit and from the microfrontend's own code alike, and the microfrontend already loaded is unaffected (`cpt-frontx-algo-mfe-loading-lazy-import-abi`). A declared shared-dependency name that survives the rewrite **MUST** fail the load with an `MfeLoadError` naming the unit, the specifier and the microfrontend, and a surviving undeclared, well-formed specifier **MUST** produce a console warning naming the same three. Minting a shared unit **MUST** replace `import.meta.url` with that unit's resolved location, as for an own chunk. Raw unit text **MUST** be cached in the realm cache while blob URLs stay per-load.

**Implements**:
- `cpt-frontx-algo-mfe-isolation-unit-memo-minting`
- `cpt-frontx-flow-mfe-isolation-load`

**Covers (PRD)**: `cpt-frontx-nfr-runtime-performance`, `cpt-frontx-nfr-security`

**Constraints**: none owned

**Touches**:
- Entities: `MfeEntry`

### Shared-Dependency Diagnostics

- [x] `p1` - **ID**: `cpt-frontx-dod-mfe-isolation-shared-dep-diagnostics`

On the fetch-list path, each load **MUST** write exactly one diagnostic at `console.debug` level, once the load's listed units are fetched and minted, naming the manifest and giving the bytes of the units that load itself fetched — excluding the microfrontend's own code, requests it joined and lazy batches — together with the realm cache's held bytes, entry count, budget and evictions as its `getDiagnostics` operation returns them, each figure matching the cache's state. The diagnostic **MUST NOT** wait on the microfrontend's own chunks: a load that fails before its listed units are minted — a unit, the entry module or an entry of the list's `ownChunks` failing — **MUST NOT** write it, and a load whose own code fails after it is written keeps it. When the adopted realm cache has no `getDiagnostics` operation, the diagnostic **MUST** state that the figures are unavailable. The retained-memory threshold of `cpt-frontx-nfr-resource-efficiency` is thereby checkable from the runtime's own output.

**Implements**:
- `cpt-frontx-flow-mfe-isolation-load`

**Covers (PRD)**: `cpt-frontx-nfr-runtime-performance`, `cpt-frontx-nfr-resource-efficiency`

**Constraints**: none owned

**Touches**:
- Entities: `MfeEntry`

## 6. Acceptance Criteria

- [x] Each loaded microfrontend evaluates as its own isolated module instance; two extensions sharing the same entry definition receive distinct instance-keyed cache entries and distinct module evaluations
- [x] All dynamic-code primitives (dynamic import of inline content, dynamic construction of specifier matchers) are confined to the single audited trust-kernel file; a lint rule enforces this boundary
- [x] The trust-kernel import primitive rejects any input URL that does not begin with `blob:` or `data:` before any import executes
- [x] All blob URLs in the instance-keyed load cache are retained for the realm's lifetime and are never revoked after the import resolves
- [x] Re-loading, unmounting and re-mounting, or re-registering the same extension instance reuses its load-cache entry and mints no new blob URL; the load cache never evicts an entry for capacity
- [x] List item text is held in the realm cache and never in the handler source-text cache; the entry module and every own chunk, including the own chunks a fetch list's `ownChunks` names, are never admitted to the realm cache
- [x] On load failure, the load-cache entry for the failed extension instance is removed so a subsequent call can attempt a fresh load
- [x] Compatible independently loaded copies of the package in one realm converge on a single shared-dependency source-text cache — bounded by a byte budget with least-recently-used eviction — through a version-namespaced rendezvous of its own, so a dependency whose key agrees across copies is fetched once for the realm; an unrecognized rendezvous entry is left untouched and the copy serves its loads from a local cache bounded by the same byte budget; the cache survives handler discard and registry disposal; and every load still evaluates its own isolated module graph over the text it reuses
- [x] Each load mints its reachable units leaves-first into its per-load map; a lazily reached unit set extends the same map and no entry is ever rewritten.
- [x] A multi-module unit resolves each member's relative imports against that member's own module path, so a unit built from an import cycle mints working specifier edges.
- [x] A subpath bare specifier such as `pkg/subpath` is rewritten to the blob URL of the unit carrying the package's subpath module; no bare specifier survives into a minted blob.
- [x] A load on the fetch-list path writes exactly one `console.debug` diagnostic naming the manifest once its listed units are fetched and minted; its fetched-byte figure counts the unit bytes that load itself fetched and excludes the microfrontend's own code, joined requests and lazy batches, and its held bytes, entry count, budget and evictions match what the realm cache's `getDiagnostics` returns; a load whose unit, the entry module or an entry of `ownChunks` fails before its listed units are minted writes none, while a load whose own chunk fails after the diagnostic is written keeps it; when the adopted realm cache has no `getDiagnostics` operation, the diagnostic states that the figures are unavailable.
- [x] Admitting text beyond the byte budget evicts least-recently-used entries until the retained UTF-8 bytes fit; without a configured budget the default of 4 MiB (4,194,304 bytes) is enforced, and a `sharedDepTextCacheMaxBytes` value replaces it.
- [x] The budget of the first handler that publishes the realm cache applies; a later handler configured with a different budget adopts the published cache unchanged, so the bound multiplies by neither handler nor compatible package-copy count.
- [x] A single text larger than the whole budget is not retained in the realm cache, and the load that fetched it still completes.
- [x] Every test file that reads, seeds or resets the realm cache itself — one that imports `RealmSharedDepTextCacheProvider` as a value, uses the slot's symbol, or reaches the handler's `sharedDepTextCache` — clears the slot before and after each of its tests, so no test observes a realm cache another test published; a mechanical check over the package's test files enforces it.
- [x] The handler source-text cache holds at most 256 settled entries, evicting the least recently used, and never evicts an in-flight entry; it holds only the microfrontend's own code.
- [x] Admission to the realm cache from code outside the package is tested by the acceptance criteria `cpt-frontx-feature-unit-format-contract` gives for `cpt-frontx-dod-unit-format-contract-loader-surface`.
- [x] Minting a shared unit replaces `import.meta.url` with that unit's resolved location, as for an own chunk, and the unit's cached bytes stay unchanged.
- [x] Every literal and every pattern dynamic import inside a shared unit is rewritten to the lazy-import call at mint time, and only a fully opaque `import(expr)` stays native; at run time on a fetch-list load, a call from a shared unit whose target has no fetch list fails that lazy import with an `MfeLoadError`, not the whole load, and so does a call from the microfrontend's own code whose target has no fetch list.
- [x] Every specifier a load rewrites — static imports, bare shared-dependency specifiers, and literal and pattern dynamic imports — names an inline-content URL that load minted or the lazy-import call; a fully opaque `import(expr)` is the one specifier left native.
- [x] Own chunks whose static-dependency graph closes a cycle — including one that closes across two branches that fanned out independently — fail the load without a circular wait, with an `MfeLoadError` naming the chunks on the cycle and the microfrontend, and no module of that load is requested from its origin as a module.
- [x] A static dependency absent from the per-load map when its referrer is rewritten fails the load with a diagnostic naming the referring chunk and the dependency.
- [x] A chain build that fails does not affect any later independent chain build of the same load: a lazy import that follows a failed one re-attempts construction of every chunk the failed build abandoned, including chunks the two builds share.
- [x] Sibling static-import dependencies are walked concurrently over text the load's one round already requested, and the walk issues no request; the failure reported for a group of siblings is still the first in declaration order regardless of completion order.
- [x] A declared shared-dependency name that survives the rewrite of an own chunk as a bare specifier fails the load with a diagnostic naming the chunk, the surviving specifier, and the microfrontend.
- [x] An undeclared, well-formed specifier that survives the rewrite of an own chunk is reported in a diagnostic naming the chunk, the specifier, and the microfrontend, and the load completes rather than failing.
- [x] On the exposed module's load and on a lazy target's first use, for list items and own chunks alike, a declared shared-dependency name that survives the rewrite fails the load with an `MfeLoadError` naming the chunk, the specifier and the microfrontend, and a surviving undeclared bare specifier produces a console warning naming the same three.
- [x] For an entry that declares stylesheets, the wrapped lifecycle's `mount` delivers the shadow root, the child bridge and `mountContext` to the microfrontend's `mount` unchanged and calls it within the same synchronous call, after the stylesheets are in the shadow root, so a registry the microfrontend constructs during its mount adopts the mounting bridge instead of coming up as a root
- [x] For an entry that declares stylesheets, the wrapped lifecycle's `unmount` leaves the stylesheets in the shadow root while the microfrontend's own `unmount` is pending and removes them once it settles, whether it resolves or rejects
- [x] Until every stylesheet the wrapper injected is applied or the bound passes, whichever comes first, no frame shows the microfrontend's content; a stylesheet that fails or does not answer within the bound is reported once, and the content is shown when the wait run through `executeOptional` resolves: with the default strategy without the stylesheet, and with a strategy whose `executeOptional` rejects not until the container's next mount or unmount
- [x] An entry that no registered manifest serves, with no `provideManifest` option, fails the load with "no manifest registered for entry X" before any request, both when the handler belongs to a registry and when it belongs to none
- [x] An entry served by one registered manifest loads from that manifest's `exposes` record without `provideManifest` being called; an entry served by more than one registered manifest fails the load as ambiguous, naming the manifest ids, before any request
- [x] When no registered manifest serves the entry, `provideManifest` is called once per entry at a time, concurrent loads of the entry sharing one call; its result is registered through the handler's attached type system and must serve the entry; a rejection, a validation error, a manifest id already registered with different content or a manifest that does not serve the entry fails only that load, naming the entry, and a later load calls the provider again, while the same content under a registered id is used as it is.
- [x] A realm entry `{ v: 1, cache }` whose `cache` exposes `get`, `set` and `delete` is adopted whether or not it has `getDiagnostics`; a load served by an adopted cache without it completes and its diagnostic states that the figures are unavailable; an entry with another `v`, or a `cache` lacking one of the three operations, is left untouched and the copy serves its loads from its local fallback cache
