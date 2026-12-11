---
version: 8
description: Specifies the ecosystem-owned shared-dependency format contract — consumer-independent content-identified chunks, a manifest-held unit table and one fetch list per exposed module and per lazy target, typed by the types exported from `./unit-format`, the naming of shared files, the value formats and the obligations any producer's output satisfies — the admission discipline that holds every fetched shared text in the realm cache under the content identity declared for it, and the `./unit-loader` surface of exactly the shared-unit fetcher and the location-to-URL resolver.
---

# Feature: Shared-Dependency Unit Format Contract

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Host Admission Through the Shared-Unit Fetcher](#host-admission-through-the-shared-unit-fetcher)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Fetch-List Contract](#fetch-list-contract)
  - [Shared-Text Admission Under the Declared Identity](#shared-text-admission-under-the-declared-identity)
  - [Sanctioned Loader Surface](#sanctioned-loader-surface)
- [4. States (CDSL)](#4-states-cdsl)
  - [None](#none)
- [5. Definitions of Done](#5-definitions-of-done)
  - [One Flat Fetch List per Exposed Module and Lazy Target](#one-flat-fetch-list-per-exposed-module-and-lazy-target)
  - [Shared Text Admitted Under Its Declared Identity](#shared-text-admitted-under-its-declared-identity)
  - [Loader Surface Limited to the Shared-Unit Fetcher and the Resolver](#loader-surface-limited-to-the-shared-unit-fetcher-and-the-resolver)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-unit-format-contract`

## 1. Feature Context

- [x] `p2` - `cpt-frontx-feature-unit-format-contract`

### 1.1 Overview

Defines the format a producing build emits and the runtime reads for shared-dependency reuse: consumer-independent chunks — a package's chunks do not depend on the consumer, and their bytes are fixed by `package@version` within one producer version — and, held in the registered manifest, a unit table and one precomputed flat fetch list per exposed module and per lazy target. A unit carries the chunk's location, its content identity, the specifiers it answers and every import edge it holds; a list references units by content identity, carries `ownChunks`, the locations of the microfrontend's own chunks the module or target reaches statically, and names, by key, the lazy-target and pattern-import lists it reaches, each held once in the manifest's `lists`. The unit table and the lists are required fields of the closed manifest contract, whose `exposes` record names per exposed module the entries it serves, its `module` file and its `css` stylesheets, and the key of an `exposes` record is the key of its list in `lists`, typed by the types exported from `./unit-format`. Every fetched unit is admitted to the realm cache, as fetched, under the content identity declared for it, by one admission discipline, and `./unit-loader` exposes exactly the shared-unit fetcher and the location-to-URL resolver, so code outside the package admits text to the realm cache only under that discipline. This feature is the single owner of the realm cache key forms and of the admission discipline; the features that load microfrontends cite them by ID. Byte identity is guaranteed among builds of the same producer version, and the runtime trusts declared content identities. While the project is at major version 0, a change to the format, additive or not, takes no version bump, and the runtime accepts a new field before producers emit it (`cpt-frontx-adr-shared-dep-reuse`, `cpt-frontx-adr-mfe-asset-discovery`).

### 1.2 Purpose

Content-keyed reuse across independently built and deployed microfrontends works only when every consumer receives the same bytes for a package at a version and when each producer declares the content identity of the file it publishes, so the runtime shares text under the identity its declaration names (`cpt-frontx-adr-shared-dep-reuse`, `cpt-frontx-adr-mfe-asset-discovery`). That requires the emitted format — what a chunk is, what a fetch list states, how files are named and identified, how lazy and pattern imports are carried — to be owned by the ecosystem that owns the reader, not left to whichever producing build emitted it. This feature fixes that contract, the admission discipline and the subpath surfaces that publish them; how a load drives a fetch list through its round and reads the manifest's locating fields belongs to `cpt-frontx-feature-mfe-loading`, and how a load builds isolated module instances over the admitted text belongs to `cpt-frontx-feature-mfe-isolation`.

**Requirements**: `cpt-frontx-fr-mfe-runtime-registration`, `cpt-frontx-fr-mfe-load-failure-handling`, `cpt-frontx-nfr-runtime-performance`, `cpt-frontx-nfr-resource-efficiency`, `cpt-frontx-nfr-security`

**Principles**: none owned by this feature

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | Builds a microfrontend with a producer whose output satisfies the contract, and loads shared text outside a microfrontend load through the `./unit-loader` subpath |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Decomposition**: `cpt-frontx-feature-unit-format-contract` (DECOMPOSITION §2.8)
- **ADRs**: `cpt-frontx-adr-shared-dep-reuse`, `cpt-frontx-adr-mfe-asset-discovery`, `cpt-frontx-adr-shared-dep-cache-reach`, `cpt-frontx-adr-lazy-import-resolution`
- **Component**: `cpt-frontx-component-mfe-runtime`
- **Dependencies**: this feature consumes no feature contract; the steps `cpt-frontx-algo-mfe-loading-attempt-timeout` (`inst-lto-release-generation-identity`) and `cpt-frontx-flow-mfe-isolation-load` (`inst-emit-load-diagnostic`) are cited as pointers, and `cpt-frontx-feature-mfe-loading` and `cpt-frontx-feature-mfe-isolation` consume this feature's contract

**Checklist applicability**:
- PERF — Addressed in §5 (One Flat Fetch List per Exposed Module and Lazy Target): precomputed lists let a load fetch only the shared units and `ownChunks` the module reaches with no runtime graph discovery; the round bounds are those of `cpt-frontx-dod-mfe-loading-one-round-load` (`cpt-frontx-nfr-runtime-performance`).
- SEC — Addressed in §3 (Shared-Text Admission Under the Declared Identity) and §5 (Shared Text Admitted Under Its Declared Identity): every fetched unit is admitted to the realm cache only under the key its declared content identity fixes, and code outside the package admits text only through the shared-unit fetcher; the declared identity is a sharing key, not a grant of trust in code.
- REL — Addressed in §3 (Shared-Text Admission Under the Declared Identity): a load that joined an in-flight fetch which rejects may wait on a replacement download and otherwise issues its own request, a rejected fetch is evicted under an identity check, and a timed-out attempt releases every realm entry it waited on.
- DATA — Addressed in §3 (Fetch-List Contract) and §5 (One Flat Fetch List per Exposed Module and Lazy Target): the unit table and fetch-list format, the value formats and the format evolution rule are fixed here; nothing durable is stored, and admitted text is held in memory only.
- INT — Addressed in §3 (Fetch-List Contract; Sanctioned Loader Surface) and §5 (One Flat Fetch List per Exposed Module and Lazy Target; Loader Surface Limited to the Shared-Unit Fetcher and the Resolver): the unit and fetch-list types in `./unit-format`, the naming, identity and value-format rules, the manifest fields that carry the lists and the `./unit-loader` members are the boundary between producers, hosts and the runtime.
- OPS — Not applicable because this feature is library code with no deployed service; opaque-import reporting is an obligation on a producer's output.
- MAINT — Not applicable because this feature sets no maintainability target of its own; while the project is at major version 0 a format change takes no version bump (§1.1).
- TEST — Addressed in §6: the acceptance criteria are what the runtime package's tests check; the contract states what a producer's output must satisfy, and conformance of a given producer is that producer's concern.
- COMPL — Not applicable because this feature handles no regulated or personal data.
- UX — Not applicable because this feature renders no user interface.
- BIZ — Not applicable because this is an internal library feature; its requirements are cited by ID in §1.2.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor and describe the end-to-end flow of a use case.

**Use cases**: `cpt-frontx-usecase-add-microfrontend-to-project`

### Host Admission Through the Shared-Unit Fetcher

- [x] `p1` - **ID**: `cpt-frontx-flow-unit-format-contract-host-admission`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- A host outside a microfrontend load fetches a list item's text through `SharedUnitFetcher`; the text is admitted to the realm cache, as fetched, under the `chunk:` key the content identity the host supplies fixes, so a microfrontend load that needs the same item reuses it.
- A microfrontend load starts while the host's fetches are in flight: the load's list item whose key is in flight from the host's fetch joins that fetch rather than issuing its own, and a host that fills many items publishes every in-flight entry at once.

**Error Scenarios**:
- The fetch fails: the call rejects with the typed error of the underlying failure, a subclass of `MfeLoadError`, carrying the fetcher's label and naming the file, with no retry loop of the fetcher's own, and the rejected fetch is evicted from the realm cache, so a later call fetches the text again.

**Steps**:
1. [x] - `p1` - The host constructs `SharedUnitFetcher` with its fetch and a label, and resolves a location to an absolute URL with the location-to-URL resolver `SharedAssetUrlResolver` (`cpt-frontx-algo-unit-format-contract-loader-surface`) - `inst-host-construct`
2. [x] - `p1` - The host calls `fetch` with the URL and the content identity; the fetcher derives the `chunk:<contentHash>` key itself and runs `cpt-frontx-algo-unit-format-contract-shared-text-admission` against the realm cache - `inst-host-fetch`
   1. [x] - `p1` - A failed fetch is raised as the typed error of the underlying failure, a subclass of `MfeLoadError`, keeping the fetcher's label and the URL in the message and the cause on the error; the fetcher has no retry loop of its own - `inst-host-typed-error`
3. [x] - `p1` - A microfrontend load whose list item's key is in flight from the host's fetch joins that fetch, as it joins any concurrent load's in-flight fetch, so the unit is fetched once - `inst-host-concurrent-join`
4. [x] - `p1` - **RETURN** the admitted text, or the rejection of the fetch - `inst-host-return`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures that do not interact with actors directly. The first process below is the contract any producer's output satisfies and the runtime reads; the remaining ones are runtime behaviour over that contract.

### Fetch-List Contract

- [x] `p1` - **ID**: `cpt-frontx-algo-unit-format-contract-fetch-list-schema`

**Input**: The exposed modules and lazy targets of a microfrontend, the shared packages they reach and the own chunks they reach statically, as a producer's output declares them

**Output**: The format a producer's output satisfies and the runtime reads and validates: a unit table and one flat fetch list per exposed module and per lazy target — its units by content identity, its `ownChunks` and the keys of its lazy-target and pattern-import lists — plus the manifest-side facts

**Steps**:
1. [x] - `p1` - Units and lists, as the runtime reads them: each shared chunk is held once in the unit table (`units`), each unit carrying `location` (a path relative to the shared base or an absolute http(s) URL), `contentHash` (the SHA-256 digest of the file's text as 64 lowercase hexadecimal characters), `answers` (the bare specifiers it answers — package names and subpaths alike) and `imports` (every edge the runtime needs for dependency-order minting: a bare specifier, or an intra-package relative edge recorded as `{ unit: <contentHash> }` naming the unit that supplies it). Each exposed module's and each lazy target's fetch list carries `units`, the content identities of every shared chunk the module or target reaches, each held by the unit table and precomputed so the runtime requests every unit missing from the realm cache in one round; the runtime refuses a load whose list names a content identity the table does not hold. Every specifier a unit imports is answered by exactly one unit on the combined lists of the module or target and its parent chain, and the units of a load form no import cycle. Recorded edges determine minting order; specifier rewriting resolves the specifiers in the text against the list - `inst-emit-items`
2. [x] - `p1` - Own chunks, as the runtime reads them: each fetch list carries the field `ownChunks`, a string array listing every one of the microfrontend's own chunks the exposed module or lazy target reaches statically — each entry a path relative to `metaData.publicPath` or an absolute http(s) URL, with no content identity, because own chunks are not shared; the runtime refuses a load whose list holds an entry that is not a non-empty string, and an entry that resolves to no URL against the asset base fails the load as manifest data before any request (`cpt-frontx-flow-mfe-loading-on-demand-load`, `inst-if-manifest-invalid`) - `inst-emit-own-chunks`
3. [x] - `p1` - Lazy targets and pattern lists, as the runtime reads them: every lazy target is a fetch list of its own holding only what the target needs beyond its parent chain's lists, held once in `lists` and named by its key in the `lazy` array of every list that reaches it - `inst-emit-lazy-lists`
   1. [x] - `p1` - Canonical keys: every `lists` key and every entry of a list's `lazy` and `patterns` arrays is a canonical key, compared as an exact string and never normalized. An `exposes` key is any string beginning with `./` (`./lifecycle`). A `lists` key is an `exposes` key, a canonical relative key or a canonical absolute key; a `lazy` or `patterns` entry is a canonical relative key or a canonical absolute key and never an `exposes` key, because an exposed module's list is never a lazy or pattern target. A segment in canonical location form is a non-empty string of URL path characters — the unreserved `A-Z a-z 0-9 - . _ ~`, the sub-delims `! $ & ' ( ) * + , ; =`, `:` and `@` — and percent-escapes, each a `%` followed by two uppercase hexadecimal digits (`0-9 A-F`), the case in which `URL.href` writes the escapes it adds; it is not a dot segment, that is `.` or `..` written literally, with escapes (`%2E`, `%2E%2E`) or with a mix of the two (`.%2E`, `%2E.`), while a segment that contains dots without being one (`.hidden`, `a..b`) is allowed. A canonical relative key is written in canonical location form: one or more such segments separated by `/`, the first holding no `:`, so that the key never reads as a scheme; it therefore has no leading `./`, `../` or `/`, no empty segment, no `?`, `#`, space, backslash or other unencoded character outside those characters (`"`, `[`, `]`, `|`, a non-ASCII character), and no malformed (`%`, `%zz`, `%C3%`) or lowercase (`%c3`) escape (`assets/a-1.js`, `assets/%C3%A9.js`). A bare specifier (`lodash`, `@scope/pkg/sub`) and a target location (`assets/a-1.js`) share this lexical form: the key does not tell which of the two it is, and the argument of the call that looks it up decides, as `cpt-frontx-algo-mfe-loading-lazy-import-abi` classifies it (`inst-lai-resolve-relative-path`). A canonical absolute key is the scheme `http` or `https`, then `://`, then a non-empty host, either of lowercase letters, digits, `-`, `.` and `_` or a bracketed IPv6 literal, `[` followed by lowercase hexadecimal digits, `:` and `.` and then `]`, then an optional port, a `:` followed by digits, then a `/` followed by zero or more segments in canonical location form separated by `/` (`https://cdn.example/`, `https://cdn.example/x/a.js`, `http://cdn.example:8080/a.js`); it holds no userinfo, no `?` or `#`, and no uppercase letter in its scheme or host. A key that this grammar admits but that differs from its own `URL.href`, such as one with an explicit default port (`https://cdn.example:443/a.js`, `http://cdn.example:80/a.js`), is a producer defect the runtime cannot detect: no call computes it, so it never matches. The three forms are disjoint: only an `exposes` key begins with `./`, and only a canonical absolute key holds `://`. A lazy or pattern target that a bare argument does not reach — an own lazy chunk, an own pattern-matching file, or the target of a literal or pattern dynamic import inside a shared unit — is keyed by the key the runtime computes (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-find-target-list`) - `inst-emit-lazy-chunk-keys`
   2. [x] - `p1` - A lazy target reached by a bare dynamic import of a shared package (`import('pkg')`, `import('pkg/sub')`) is keyed by that bare specifier, a canonical relative key (`inst-emit-lazy-chunk-keys`) and the exact string the runtime looks it up by - `inst-emit-bare-lazy-keys`
   3. [x] - `p1` - Every file matching a statically bounded pattern import, in the microfrontend's own code and inside a shared unit alike, is a list of its own, keyed by the key the runtime computes (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-find-target-list`), and named by its key in the `patterns` array of every list that reaches it - `inst-emit-pattern-lists`
   4. [x] - `p1` - The key forms of `inst-emit-lazy-chunk-keys` are value formats of the closed manifest contract, enforced by the type system's manifest type when the manifest is registered: a manifest whose `exposes` key does not begin with `./`, or whose `lists` key or `lazy` or `patterns` entry is in none of the forms that step allows in its position, is refused: for an `exposes` or `lists` key the type system's error names the offending key, its validator reporting no pattern for a property name, and for a `lazy` or `patterns` entry it names the entry and the pattern it violates. The type checks each form lexically, so in `lists` it takes any key beginning with `./` as an `exposes` key: a `lists` key beginning with `./` that names no `exposes` entry is accepted and never read by the runtime, which reads a list only under an `exposes` key and under a `lazy` or `patterns` entry. The cross-references between keys are producer obligations that the type does not check, because JSON Schema cannot express them: a list under every `exposes` key, whose absence the runtime refuses at load as manifest data (`cpt-frontx-algo-mfe-loading-manifest-discovery`, `inst-md-if-fetch-list`), and a list under every `lazy` or `patterns` entry. A `lazy` or `patterns` entry that names no `lists` key is accepted, a load whose lists hold it proceeds, and a lazy call whose computed key equals that entry finds no list and fails as `cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-no-list-fail` states. The runtime does not re-check key forms and never normalizes a key - `inst-emit-lazy-key-validation`
4. [x] - `p1` - Validation: the unit table and the lists are validated as part of the manifest, under the closed manifest contract, when the manifest is registered: a unit or list that lacks a required field or carries any other property is rejected; the correctness of the declared identities rests on the producer's conformance - `inst-validate-manifest-units-lists`
5. [x] - `p1` - Value formats are part of the contract: a package `name` contains no colon, a `version` contains neither `:` nor `@`, every `contentHash` is 64 lowercase hexadecimal characters, every `exposes` key begins with `./`, and every `lists` key and every `lazy` or `patterns` entry is a canonical key (`inst-emit-lazy-chunk-keys`, `inst-emit-lazy-key-validation`); for the manifest's fields they are enforced by the type system's manifest and MFE entry types, and the runtime does not re-check them - `inst-value-formats`
6. [x] - `p1` - Location identity: unit locations and `ownChunks` entries are compared by their resolved URL, never by their spelling, so two spellings that resolve to one URL name one file; list keys are not compared this way, they are canonical and compared as exact strings (`inst-emit-lazy-chunk-keys`) - `inst-location-identity`
7. [x] - `p1` - **RETURN** the manifest-side facts the runtime reads: the unit table `units`, `exposes`, one record per exposed module `K` holding `entries` (the MFE entries it serves, by instance reference), `module` and an optional ordered `css`; the unit table `units` and a top-level `lists` record, both required though either may be empty, every list held under its canonical key (`inst-emit-lazy-chunk-keys`), with `lists[K]` required for every `exposes` key `K`; and optionally `metaData.sharedBase` as the base location for shared files - `inst-return-contract-output`

**Producer output obligations**: Any producer's output satisfies the following; the runtime depends on no specific producer and trusts what the output declares. A producer emits units and lists, and writes the entry ids of its build configuration into `exposes[K].entries`. A shared package's chunks are independent of the consumer — the chunks of `package@version` do not depend on which consumers import it or which subset they use, so two consumers using different subsets get identical chunks — and their bytes are fixed by `package@version` within one producer version. Every bare import in every chunk stays external and nothing is inlined across a package boundary, so a chunk's bytes carry only text derived from the package. Every chunk is content-addressed, with the content hash in the file's location, or sits at an unhashed alias location — an alias file of a lazy-chunk cycle spelling — whose unit declares the same `contentHash` as the content-addressed file it aliases, so the alias resolves to the same text under the same content identity; every content identity a list names is held by the unit table. Lists are complete: every shared chunk reachable from an exposed module is on its fetch list, every own chunk it reaches statically is in `ownChunks` (an own chunk of the exposed module's static closure that neither `ownChunks` nor an ancestor list of the same load names is a producer defect, `cpt-frontx-adr-shared-dep-reuse`; the runtime fails a load for it only as `cpt-frontx-algo-mfe-loading-manifest-discovery` `inst-md-own-chunk-omitted` states), and every import edge is answered, including through re-export chains, namespace imports, `as default` and side-effectful barrels; units are acyclic; lazy and pattern lists are delta lists. Every literal and every statically bounded pattern dynamic import in the microfrontend's own code is emitted as the `__frontx_lazy` call, with a fetch list per literal lazy target and per pattern-matching file, in own code and inside shared units alike; each such list's `ownChunks` names every own chunk of that file's static closure beyond its parent chain's lists, and an own pattern-matching file's list is named in the `patterns` array of the list covering the calling code. Every `exposes` key begins with `./`; every `lists` key and every `lazy` or `patterns` entry is a canonical key (`inst-emit-lazy-chunk-keys`), and every lazy or pattern target is keyed by the key the runtime computes (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-find-target-list`). A target whose computed key falls outside the grammar cannot be keyed and its lazy import fails (`inst-lai-find-target-list`), so a producer places no lazy target at such a location. A producer emits no two distinct targets — an exposed module, an own lazy or pattern target, a shared-unit lazy target and a bare specifier — whose keys are equal, including an own and a shared target at different URLs under different bases whose computed keys are equal; one URL is one target. A violation is a producer defect the runtime cannot detect: the call resolves to the single list held under that key. A lazy target that matches no list is a producer omission that fails its lazy load (`cpt-frontx-adr-lazy-import-resolution`). A fully opaque `import(expr)` is reported with its file and line in the producer's own output, outside the manifest; an opaque call stays native, outside the load's isolated graph, and the project that uses a library containing one carries that risk.

### Shared-Text Admission Under the Declared Identity

- [x] `p1` - **ID**: `cpt-frontx-algo-unit-format-contract-shared-text-admission`

**Input**: A shared file to be fetched — a list unit — with its resolved URL and the content identity declared for it by the unit table, and a fetch function

**Output**: The fetched text, held in the realm cache under the key its declared data gives it, or a load failure naming the file

**Steps**:
1. [x] - `p1` - Derive the realm cache key from the declared data: `chunk:<contentHash>` for a list unit. The key is an internal protocol between copies of the package, and no public operation takes or exposes one - `inst-derive-key`
2. [x] - `p1` - Answer from the realm cache when it holds a resident or in-flight entry under that key, with no new request - `inst-reuse-resident`
   1. [x] - `p1` - **IF** the joined in-flight fetch rejects: the load may wait on a replacement download another load has published meanwhile, and when that replacement rejects too, or none exists, the load issues its own request; a load that has already failed retries nothing. Between package copies, through the realm shared cache, a load only ever fails with the error of a request it issued itself, so no error crosses package copies - `inst-join-retry-once`
3. [x] - `p1` - On a miss, request the text through the supplied fetch with the resolved URL and publish the in-flight promise under the key before it settles, so a concurrent request for the same key joins it; a load that has already failed publishes no further in-flight entry; the fetch bypasses the handler's URL-keyed source-text cache - `inst-fetch-on-miss`
4. [x] - `p1` - **RETURN** the text as fetched, admitted to the realm cache under the key that declared identity fixes — the declared identity is the sharing key (`cpt-frontx-adr-mfe-asset-discovery`, `cpt-frontx-adr-shared-dep-cache-reach`) — and never to the handler's URL-keyed source-text cache; a load that has already failed admits no text after the failure, text admitted before the failure stays in the cache, and the healthy in-flight entries the failed load published stay in the realm cache, so the next attempt joins them, while a fetch that failed is evicted as `inst-evict-on-reject` specifies - `inst-admit-as-fetched`
5. [x] - `p1` - After the fetch settles, evict a rejected fetch from the realm cache only while the cache still holds that very promise under the key, so a replacement another load or copy published under the same key is never removed and a later call retries; a timed-out attempt releases every realm entry it waited on — the `chunk:` entries — under the same identity check (`cpt-frontx-algo-mfe-loading-attempt-timeout`, `inst-lto-release-generation-identity`) - `inst-evict-on-reject`

### Sanctioned Loader Surface

- [x] `p1` - **ID**: `cpt-frontx-algo-unit-format-contract-loader-surface`

**Input**: A consumer outside the package importing the package's `./unit-loader` subpath

**Output**: Exactly the shared-unit fetcher and the location-to-URL resolver, converging on the realm cache handler loads use

**Steps**:
1. [x] - `p1` - Export exactly two classes and nothing else, no type among them. `SharedUnitFetcher` is constructed with a caller-supplied fetch, which turns a URL into a promise of its text, and a label its errors carry; its `fetch` member takes a URL and a content identity, fetches that unit's text and admits it through `cpt-frontx-algo-unit-format-contract-shared-text-admission` under the `chunk:<contentHash>` key it derives itself, using the realm cache — it takes no cache, no key and no attempt record. `SharedAssetUrlResolver` has one static `resolve` member that takes a location, a base and a label, applies the location rules for the kinds that must stay inside their base (`cpt-frontx-algo-mfe-loading-manifest-discovery`, `inst-md-resolve-location`), and returns the absolute URL or fails with an `MfeLoadError` carrying the label. The contract types come from `./unit-format` - `inst-loader-surface-classes`
2. [x] - `p1` - Reach no registry, orchestrating handler (`MfeHandlerMF`) or mediator module from the subpath's module graph, and add nothing to the root barrel - `inst-loader-surface-no-orchestration`
3. [x] - `p1` - Reach the realm cache through the package-internal accessor: adopt a realm rendezvous slot entry whose protocol version and shape this copy recognizes — **RETURN** the published realm cache, so every compatible copy, handler-driven or host-driven, dedupes admitted text by content identity (`cpt-frontx-algo-mfe-isolation-realm-shared-dep-cache-rendezvous`) - `inst-loader-slot-adopt`
4. [x] - `p1` - On a malformed slot entry or one carrying a protocol version this copy does not recognize, **RETURN** a bounded cache local to this copy, logging a diagnostic and leaving the foreign entry untouched — a shape mismatch means do-not-share, never a thrown error (`cpt-frontx-adr-shared-dep-cache-reach`) - `inst-loader-slot-versioned`

## 4. States (CDSL)

### None

This FEATURE defines no state machines. The unit format contract is a static contract; its runtime behaviour — shared-text admission and the loader surface — is algorithmic, without state transitions.

## 5. Definitions of Done

### One Flat Fetch List per Exposed Module and Lazy Target

- [x] `p1` - **ID**: `cpt-frontx-dod-unit-format-contract-fetch-list-schema`

The ecosystem **MUST** own and publish the unit format contract: consumer-independent chunks (bytes fixed by `package@version` within one producer version, whichever consumer imports the package); the externalization rule (every bare import external, no cross-package inlining); the content-addressed naming of chunks with the content hash in the file's location, or an unhashed alias location whose unit declares the same content hash; the unit table `units`, each unit with `location`, `contentHash`, `answers` and `imports`; and the fetch-list fields — `units`, the content identities of the units the module or target needs, `ownChunks`, the string array of the locations of the own chunks the module or target reaches statically — each a path relative to `metaData.publicPath` or an absolute http(s) URL, with no content identity — and the `lazy` and `patterns` arrays of the keys of the lists a list reaches, for the microfrontend's own code and shared units alike — each such list held once in `lists` under its canonical key (`inst-emit-lazy-chunk-keys`). One flat list **MUST** exist per exposed module and per lazy target, a pattern import having one lazy target per matching file, and a lazy or pattern list **MUST** hold only what its target needs beyond its parent chain's lists. The `./unit-format` subpath **MUST** export the unit and fetch-list types and nothing else — `SharedDepUnit`, `SharedDepImportEdge` and `SharedDepFetchList` — as the single typing source for the unit table and the lists. The manifest **MUST** carry the unit table in `units`, each exposed module's list in `lists` under the key of its `exposes` record, a key beginning with `./`, and, per exposed module, `exposes[K]` with `entries`, `module` and an optional `css`; `units`, `lists` and `exposes` are required though `units` and `lists` may be empty, and the closed manifest contract **MUST NOT** accept any field outside it; the type system **MUST** validate them with the manifest at registration; the runtime **MUST NOT** re-validate their field shapes, value formats or key forms, and refuses only a load whose list names a unit the unit table does not hold or holds an own-chunk location that is not a non-empty string. Unit locations and `ownChunks` entries **MUST** be compared by their resolved URL, not by spelling; list keys **MUST** be canonical keys (`inst-emit-lazy-chunk-keys`), matched as exact strings and never normalized. The value formats — a `name` without a colon, a `version` without `:` or `@`, a `contentHash` of 64 lowercase hexadecimal characters, in the unit table and in every list, the `./` prefix of every `exposes` key and the canonical-key form of every `lists` key and `lazy` or `patterns` entry — **MUST** be part of the contract, enforced by the type system, which refuses a manifest holding a non-canonical key at registration.

**Implements**:
- `cpt-frontx-algo-unit-format-contract-fetch-list-schema`

**Covers (PRD)**:
- `cpt-frontx-nfr-resource-efficiency`
- `cpt-frontx-fr-mfe-runtime-registration`

**Covers (DESIGN)**:
- `cpt-frontx-adr-shared-dep-reuse`
- `cpt-frontx-adr-mfe-asset-discovery`
- `cpt-frontx-adr-lazy-import-resolution`

**Constraints**: none owned

**Touches**:
- Entities: `MfManifest`
- Modules: `src/unit-format/index.ts`

### Shared Text Admitted Under Its Declared Identity

- [x] `p1` - **ID**: `cpt-frontx-dod-unit-format-contract-shared-text-admission`

The runtime **MUST** admit every fetched unit to the realm cache only, as fetched, under the key its declared data gives it (`chunk:<contentHash>`), so the declared content identity is the key under which the text is shared. A load that joined another load's in-flight fetch which then rejects **MAY** wait on a replacement download another load has published, and **MUST** issue its own request when that replacement rejects too or none exists, unless the load has already failed; between package copies, through the realm shared cache, a load **MUST** only ever fail with the error of a request it issued itself, so no error crosses package copies; a load that has already failed **MUST** admit no text after the failure, text admitted before the failure stays, and the healthy in-flight entries it published **MUST** stay in the realm cache, so the next attempt joins them; and a rejected fetch **MUST** be evicted only while the cache still holds that very promise; a timed-out attempt **MUST** release every realm entry it waited on — the `chunk:` entries — under the same identity check. A public operation **MUST NOT** take or expose a cache key.

**Implements**:
- `cpt-frontx-algo-unit-format-contract-shared-text-admission`

**Covers (PRD)**:
- `cpt-frontx-nfr-security`
- `cpt-frontx-fr-mfe-load-failure-handling`

**Covers (DESIGN)**:
- `cpt-frontx-adr-shared-dep-cache-reach`
- `cpt-frontx-adr-mfe-asset-discovery`

**Constraints**: `cpt-frontx-constraint-mfes-realm-shared-dep-cache`

**Touches**:
- Entities: `MfManifest`

### Loader Surface Limited to the Shared-Unit Fetcher and the Resolver

- [x] `p1` - **ID**: `cpt-frontx-dod-unit-format-contract-loader-surface`

The package **MUST** publish a `./unit-loader` subpath exporting exactly `SharedUnitFetcher` and `SharedAssetUrlResolver` and no type. `SharedUnitFetcher` **MUST** take only a fetch function and a label its errors carry, fetch and admit text under the same discipline a microfrontend load uses, use the realm cache, and derive the cache key itself from the content identity the caller declares for the text, so no cache, key or attempt record is a public parameter. The realm cache's byte budget is set by whichever party publishes the cache first, so a host that constructs a `SharedUnitFetcher` before any microfrontend handler fixes the default budget, and a host that wants a configured budget constructs the handler first. It **MUST** admit units only, under the `chunk:` key. `SharedAssetUrlResolver` **MUST** apply the location rules of `cpt-frontx-adr-mfe-asset-discovery` for the location kinds that must stay inside their base. The subpath's module graph **MUST NOT** reach the registry, the orchestrating handler or the mediator, and the root barrel **MUST NOT** gain anything from it. Through the package-internal accessor the shared-unit fetcher **MUST** reach the versioned realm rendezvous: a slot entry whose protocol version or shape the copy does not recognize **MUST** be left untouched and never shared — the copy proceeds on its own bounded fallback cache and no error is thrown — while a recognized entry **MUST** be adopted so compatible copies dedupe admitted text by content identity.

**Implements**:
- `cpt-frontx-flow-unit-format-contract-host-admission`
- `cpt-frontx-algo-unit-format-contract-loader-surface`

**Covers (DESIGN)**:
- `cpt-frontx-adr-shared-dep-reuse`
- `cpt-frontx-adr-shared-dep-cache-reach`

**Constraints**: `cpt-frontx-constraint-mfes-realm-shared-dep-cache`

**Touches**:
- Modules: `src/unit-loader/index.ts`, `SharedUnitFetcher`, `SharedAssetUrlResolver`

## 6. Acceptance Criteria

- [x] A manifest whose unit, list or `exposes` record carries a property outside the contract, lacks a required field (`exposes`, `units` and `lists` among them, and `entries` and `module` in each `exposes` record) or holds a value outside its format is rejected by the type system at registration.
- [x] A list names every own chunk of its module's or target's static closure beyond those an ancestor list of the same load names; this is the producer's obligation (`cpt-frontx-adr-shared-dep-reuse`). The runtime fails a load for an omitted own chunk, as manifest data and with no retry, only as `cpt-frontx-algo-mfe-loading-manifest-discovery` `inst-md-own-chunk-omitted` states.
- [x] Fetched units are admitted to the realm cache, as fetched, under their `chunk:` keys, and none of them is held in the handler's source-text cache.
- [x] A load that joined another load's in-flight fetch that then rejects may wait on a replacement download and issues its own request when that fails too or none exists, unless the load has already failed; between package copies, through the realm shared cache, it only ever fails with the error of a request it issued itself, and a rejected fetch is evicted only while the cache still holds that promise.
- [x] A load that has already failed admits no text after the failure, text admitted before the failure stays in the realm cache, and the healthy in-flight entries it published stay in the realm cache, so the next attempt joins them, while a fetch that failed is already evicted.
- [x] A timed-out attempt releases every realm entry it waited on — the `chunk:` entries — under the identity check, so a hung fetch on an expired attempt is fetched again by the retry.
- [x] A host that calls `SharedUnitFetcher.fetch` with a URL and a content identity receives the fetched text, admitted to the realm cache under the `chunk:` key that content identity fixes.
- [x] A microfrontend load that starts while a host's `SharedUnitFetcher` fetches are in flight joins the in-flight entry for each list item whose `chunk:` key the host has published and issues no second fetch for it.
- [x] The `./unit-format` subpath exports exactly the types `SharedDepUnit`, `SharedDepImportEdge` and `SharedDepFetchList`, and nothing else.
- [x] The `./unit-loader` subpath exports exactly `SharedUnitFetcher` and `SharedAssetUrlResolver`; the shared-unit fetcher takes only a fetch function and a label, admits only units it fetched, under the `chunk:` key derived from the content identity; the subpath's module graph reaches no registry, orchestrating handler or mediator module, and the root barrel gains nothing from either subpath; the realm cache's budget is set by whichever party publishes the cache first, so a `SharedUnitFetcher` constructed before any handler fixes the default budget.
- [x] A realm-slot entry whose protocol version or shape a copy does not recognize is left untouched and never shared — the copy proceeds on its own bounded fallback cache with no thrown error — while a recognized entry is adopted so compatible copies dedupe admitted text by content identity.
- [x] Unit locations and `ownChunks` entries are compared by their resolved URL, not by spelling: two spellings that resolve to one URL name one file.
- [x] Registration refuses a manifest when its `lists` key, a `lazy` entry or a `patterns` entry is outside the canonical-key forms of `inst-emit-lazy-chunk-keys`, the type system's error naming the offending `lists` key, or naming the `lazy` or `patterns` entry and the pattern it violates, each of the following refused on its own: a `lazy` or `patterns` entry with a leading `./`, one equal to an `exposes` key among them; a leading `../`; a leading `/`; a `.` or `..` segment; an escaped dot segment (`assets/%2E%2E/a.js`); an empty segment; an empty key; a first segment holding a `:` (`a:b.js`); a `?`; a `#`; a space; a backslash; an unencoded non-ASCII character; another unencoded character outside the grammar (`"`, `[`); a malformed escape (`%`, `%zz`, `%C3%`); a lowercase escape (`%c3`); and, for an absolute key, a scheme other than http(s) (`ftp://h/a.js`), an uppercase scheme (`HTTPS://cdn.example/a.js`), a missing `//` (`https:a.js`), an empty host (`https:///a.js`), an uppercase host (`https://CDN.example/a.js`), an uppercase hexadecimal digit in a bracketed IPv6 host (`http://[::A]/x.js`), a port that is not digits (`https://cdn.example:x/a.js`), a `?` or a `#` (`https://h/a.js?v=1`, `https://h/a.js#x`) and userinfo (`https://u@h/a.js`); and it refuses a manifest whose `exposes` key does not begin with `./`, the error naming that key.
- [x] Registration accepts a manifest whose keys are the `exposes` key `./lifecycle`, the relative key `assets/a-1.js`, the bare keys `lodash` and `@scope/pkg/sub`, the percent-encoded key `assets/%C3%A9.js`, the key `assets/.hidden/a..b.js`, whose segments `.hidden` and `a..b` are not dot segments, and the key `assets/a:b.js`, whose `:` is outside its first segment, and the absolute keys `https://cdn.example/x/a.js`, `http://cdn.example/a.js`, `http://cdn.example:8080/a.js`, `https://cdn.example/`, `https://my_host/a.js` and `http://[::1]/x.js`, in `lists` and, except for `./lifecycle`, in `lazy` and `patterns`, an absolute key among them both as a `lazy` and as a `patterns` entry; and it accepts a `lists` key `./unused` that names no `exposes` entry, which the runtime never reads.
