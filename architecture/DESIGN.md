---
type: DESIGN
system: frontx
status: final
description: "Technical design of the FrontX ecosystem: its three layers, the principles and constraints binding every member, and the components the root owns."
---

# Technical Design - FrontX Ecosystem

<!-- toc -->

- [1. Architecture Overview](#1-architecture-overview)
  - [1.1 Architectural Vision](#11-architectural-vision)
  - [1.2 Architecture Drivers](#12-architecture-drivers)
  - [1.3 Architecture Layers](#13-architecture-layers)
  - [1.4 Ownership Matrix](#14-ownership-matrix)
  - [1.5 Artifact Chain Policy](#15-artifact-chain-policy)
- [2. Principles & Constraints](#2-principles--constraints)
  - [2.1 Design Principles](#21-design-principles)
  - [2.2 Constraints](#22-constraints)
- [3. Technical Architecture](#3-technical-architecture)
  - [3.1 Domain Model](#31-domain-model)
  - [3.2 Component Model](#32-component-model)
  - [3.3 API Contracts](#33-api-contracts)
  - [3.4 Internal Dependencies](#34-internal-dependencies)
  - [3.5 External Dependencies](#35-external-dependencies)
  - [3.6 Interactions & Sequences](#36-interactions--sequences)
  - [3.7 Database schemas & tables](#37-database-schemas--tables)
  - [3.8 Deployment Topology](#38-deployment-topology)
- [4. Additional context](#4-additional-context)
  - [Technology stack alignment](#technology-stack-alignment)
  - [Capacity and NFR thresholds](#capacity-and-nfr-thresholds)
  - [Non-applicable checklist categories](#non-applicable-checklist-categories)
  - [Member Pointers](#member-pointers)
- [5. Traceability](#5-traceability)

<!-- /toc -->

- [ ] `p3` - **ID**: `cpt-frontx-design-ecosystem`

## 1. Architecture Overview

### 1.1 Architectural Vision

The FrontX ecosystem is delivered as a set of independently published, independently versioned artifacts, each owning a single concern and integrating with the others only through narrow, explicit contracts. These artifacts are partitioned into three **layers**, each defined by the role its members fill rather than by which packages currently fill it: **published libraries** — units consumed as versioned dependencies; **templates** — units applied to produce or extend a project, delivering content the receiving project then owns, hosted outside this repository and resolved by versioned source-spec; and **projects orchestration** — units that act on a project's lifecycle across the other two layers, from first scaffold through upgrade, including the AI tooling content that the CLI installs to deliver ecosystem fluency to agents. The partition, each layer's membership property, and the federated ownership of the artifacts describing members are defined in §1.3; the current members are located through the member pointers in §4. Per-concern independent versioning lets each artifact evolve on its own semver line and cadence while consuming applications upgrade on theirs rather than in lockstep; the one compile-time coupling edge inside the published-libraries layer — the runtime's dependency on its default type-system provider — is bounded by a satisfiable semver range rather than a matched version number (`cpt-frontx-fr-versioned-platform-evolution`, `cpt-frontx-nfr-evolvability`).

The technical approach keeps the core agnostic. The runtime works with microfrontends, type identifiers, and extension domains only through injected ports and opaque identifiers; it never depends on a concrete format or solution vocabulary. An application therefore composes against the same stable surface no matter which UI framework, type-definition specification, or layout vocabulary it chooses (`cpt-frontx-fr-ui-framework-agnostic`; registration and admission are owned by the [runtime's PRD and DESIGN](../packages/mfes/architecture/DESIGN.md)). The runtime admits units only after type validation, places them into governed extension domains, mediates host-microfrontend communication through a narrow capability bridge, and isolates loaded units — a default-deny posture whose requirements the runtime's own PRD states. The CLI resolves templates by versioned source-spec at runtime and bundles none, keeping the command surface fully decoupled from the content it scaffolds and applying project upgrades as reviewable, non-destructive change sets ([CLI's PRD and DESIGN](../packages/cli/architecture/DESIGN.md)). The AI Tooling Framework is content and a manifest that the CLI bundles and installs into a project and into each supported coding tool; it ships only base ecosystem capabilities and gains template-specific expertise through bundled extensions discovered and activated automatically ([AI tooling's PRD and DESIGN](../packages/ai-tooling/architecture/DESIGN.md)).

The system context is a composed FrontX application running in the browser, whose host loads independently developed microfrontends at runtime. External boundaries are: the consuming application and any microfrontends it composes (both depend on the published libraries; the UI framework is decided by the applied template, and a template may deliver a project with no microfrontends), a GitHub-hosted source registry and an npm package registry that distribute templates and packages, the back-end services that microfrontends call through the API Protocol Surface, and the AI agent hosts of the supported coding tools, which read the files the CLI generates for the AI Tooling Framework's content. Within these boundaries the architecture satisfies the PRD by allocating each capability to exactly one owning artifact and placing no architectural ceiling on the microfrontends or type definitions an application integrates (`cpt-frontx-fr-no-architectural-ceiling`, `cpt-frontx-nfr-scalability-ceiling`).

### 1.2 Architecture Drivers

Requirements that significantly influence architecture decisions. Each driver below maps a PRD requirement to the design response that addresses it, citing the requirement by ID; requirement text is owned by the PRD and is not restated here. The Architecture Decision Records subsection records the decisions these drivers rest on.

#### Functional Drivers

Only the layer-level requirements drive this document. Each member's functional drivers are mapped in that member's DESIGN §1.2, against the requirements its own PRD owns.

| Requirement | Design Response |
|-------------|-----------------|
| `cpt-frontx-fr-ui-framework-agnostic` | Core-package boundaries keep the runtime free of UI-framework coupling, leaving UI-stack choice to applications and microfrontends (`cpt-frontx-adr-core-package-boundaries`). |
| `cpt-frontx-fr-versioned-platform-evolution` | The per-concern independent artifact-distribution policy isolates breaking changes behind semantic versioning, bounding each breaking change to a single artifact's own major-version line (`cpt-frontx-adr-artifact-versioning-and-distribution`). |
| `cpt-frontx-fr-no-architectural-ceiling` | The same distribution and boundary policy imposes no architectural cap on integrated units, governing growth by performance thresholds rather than structure (`cpt-frontx-adr-artifact-versioning-and-distribution`). |
| `cpt-frontx-fr-layer-member-governance` | Root governance machinery classifies workspace packages into the layer model and gates each member's artifact-chain registration (root FEATURE [ecosystem-governance](./features/ecosystem-governance/FEATURE.md)). |

#### NFR Allocation

This table maps non-functional requirements from the PRD to specific design/architecture responses, demonstrating how quality attributes are realized.

| NFR ID | NFR Summary | Allocated To | Design Response | Verification Approach |
|--------|-------------|--------------|-----------------|-----------------------|
| `cpt-frontx-nfr-evolvability` | Versioned releases without lockstep upgrades | Per-concern independent versioning across all artifacts | Independently published, per-concern versioned artifacts, each on its own semver line and cadence; a breaking change is bounded to that artifact's own major version, and cross-artifact compatibility on the single coupled edge (`mfes → gts-plugin`) is expressed as a satisfiable semver range rather than a matched version number (`cpt-frontx-adr-artifact-versioning-and-distribution`). | Per-artifact semver discipline; a compatibility check asserting the `mfes → gts-plugin` range is satisfiable and not exact-pinned (no duplicate-runtime skew); a registry-side deprecation cycle (published notice + minimum window) before any removal. |
| `cpt-frontx-nfr-scalability-ceiling` | No architectural cap on integrated units | Per-concern independent versioning; runtime boundaries | The distribution and boundary architecture imposes no structural ceiling, so integration scales to the PRD operational floors governed only by performance thresholds (`cpt-frontx-adr-artifact-versioning-and-distribution`). | Load test registering the PRD operational floors of microfrontends and type definitions against one application without architectural failure. |
| `cpt-frontx-nfr-evolvability` | Versioned releases without lockstep upgrades | The CLI's change-set & upgrade engine, owned by the [CLI's member DESIGN](../packages/cli/architecture/DESIGN.md) | The single authoritative change-set engine applies a template-version transition as a reviewed, approvable, non-destructive and reversible change set computed against that applied template's own provenance record, so each applied template in a repository adopts a newer version on its own cadence without a forced, destructive rewrite; the reviewed change equals the applied change (`cpt-frontx-cli-adr-project-upgrade-mechanism`, `cpt-frontx-cli-adr-cli-internal-decomposition`). | End-to-end upgrade test asserting the applied file set equals the approved change set, that a declined upgrade writes nothing, and that an applied upgrade is reversible. |
| `cpt-frontx-nfr-evolvability` | Versioned releases without lockstep upgrades | The AI Tooling Framework's base content and extension host, owned by the [AI tooling member DESIGN](../packages/ai-tooling/architecture/DESIGN.md) | Template-sourced expertise plus automatic discovery-and-activation lets each template's AI capabilities evolve and ship on the template's own line while the base content stays solution-agnostic, so agent capability tracks installed-template versions rather than a lockstep framework release (`cpt-frontx-ai-tooling-adr-solution-ai-content-placement`, `cpt-frontx-ai-tooling-adr-extension-discovery-activation`, `cpt-frontx-ai-tooling-adr-ai-tooling-internal-decomposition`). | Discovery test asserting a newly installed template version activates its bundled extension without a base-content release, and that removing the template deactivates only its extension. |

#### Architecture Decision Records

The ecosystem's architecture is shaped by the following decision records, grouped by the concern each one governs. Each record documents one decision in full; this subsection lists the inventory by ID and one-line intent, and names each routing member record by its label and path.

Foundational:

* `cpt-frontx-adr-artifact-versioning-and-distribution` — Distributes the ecosystem as independently published, per-concern, independently versioned artifacts.
* `cpt-frontx-adr-core-package-boundaries` — Partitions the published libraries into boundary-governed concerns (runtime, type-system provider, protocol surface), and binds the routing capability's delivery as an engine-agnostic navigation substrate that also holds the FrontX router, plus a separate engine-provider package.
* `cpt-frontx-adr-contract-schema-ownership` — Ends the circular DESIGN↔ADR schema deferral by assigning each owned contract's role to DESIGN, its decision rationale to the ADR, and its concrete field-level schema to the owning FEATURE.
* `cpt-frontx-adr-package-module-formats` — Keeps the dual-format packages shipping ESM and CommonJS builds, and nests each format's declarations under its own `exports` condition so CommonJS consumers resolve the `.d.cts` files.
* `cpt-frontx-adr-template-territory-traceability` — Fixes this artifact tree's subject as the ecosystem's own artifacts, leaves template payload unspecified by it, and declares a `@cpt-` marker found in template territory non-authoritative residue that binds nothing, wherever that territory lives.

Published libraries:

* `cpt-frontx-adr-mfe-runtime-public-surface` — Exposes microfrontend registration and loading through an abstract registry facade; the root exports only what outside consumers use, plus the errors thrown to callers and the router contract.
* `cpt-frontx-adr-runtime-type-system-coupling` — Keeps the runtime's schema surface opaque, with format-specific shape behind the type-system plugin.
* `cpt-frontx-adr-default-type-substrate-provider` — Supplies the ecosystem's default type system as an injectable provider of the runtime's type-substrate port.
* `cpt-frontx-gts-plugin-adr-type-store-scope` — Shares one type store, with its validation mirror, among the compatible copies of the default provider in a JavaScript realm, lets runtimes rely on one another's registrations, and keeps the first definition registered under a type identifier - owned by the gts-plugin member tree, `packages/gts-plugin/architecture/ADR/`.
* `cpt-frontx-adr-mfe-handler-resolution` — Abstracts the microfrontend handler and resolves it through the registry.
* `cpt-frontx-adr-action-dispatch-and-chaining` — Routes host–microfrontend communication through an actions-chains mediator.
* `cpt-frontx-adr-child-mfe-host-access` — Defines a narrow parent–child capability bridge between host and microfrontend.
* `cpt-frontx-adr-extension-domain-occupancy` — Governs extension-domain occupancy through mount strategies and cardinality rules, with executed actions as the sole channel of an occupancy change, restoration included.
* `cpt-frontx-adr-domain-extension-compatibility` — Admits extensions into domains by contract matching.
* `cpt-frontx-adr-mfe-load-isolation` — Isolates loaded microfrontends at runtime.
* `cpt-frontx-adr-lazy-import-resolution` — Resolves every literal and pattern dynamic import into its parent load's isolated graph through a runtime lazy-import ABI.
* `cpt-frontx-adr-mfe-asset-discovery` — Tells each load what to fetch from the registered MFE entry and the registered manifest it references, under closed contracts.
* `cpt-frontx-adr-shared-dep-reuse` — Reuses shared-dependency code across microfrontends as content-identified, consumer-independent units named on precomputed fetch lists.
* `cpt-frontx-adr-shared-dep-cache-reach` — Shares one byte-budgeted cache of shared source text per realm among compatible copies of the runtime.
* `cpt-frontx-adr-api-surface-organization` — Separates request/response and streaming behind a common protocol surface.
* `cpt-frontx-adr-api-transport-bypass-and-fetch-sharing` — Provides a plugin short-circuit and a realm-shared fetch cache.
* `cpt-frontx-adr-extension-routing-port` — Injects an optional abstract router into the runtime, places the FrontX router in the routing package, keeps occupant values private, and lets the runtime decide what the URL shows while the router writes it.
* Occupant Reference Boundary (`packages/routing/architecture/ADR/0001-occupant-reference-boundary.md`) — Carries occupant identity through route resolution without depending on the runtime's extension type.
* Navigation's Role In Post-Boot Mounting (`packages/routing/architecture/ADR/0002-mount-trigger-ownership.md`) — Limits the routing surface to resolving, reporting and writing: the signal and the helper mount nothing, and the FrontX router acts only through actions chains.
* Domain Occupancy Addressing Granularity (`packages/routing/architecture/ADR/0003-domain-occupancy-addressing-granularity.md`) — Addresses every domain through one uniform query-string entry grammar, with the pathname as the shell's subroute.
* Occupant Identity Stability (`packages/routing/architecture/ADR/0004-occupant-identity-stability.md`) — Takes an entry's extension token from the extension's route, so a redeploy keeps bookmarked links.
* Declared Capture Delivered Through Application-Supplied Connectors (`packages/telemetry/architecture/ADR/0001-declared-capture-connector-delivery.md`) — Moves telemetry to declared capture delivered through connectors the application supplies, with no analytics backend known to the package, and retires each shipped behaviour this reverses in the same change that delivers its replacement.
* Public API Vocabulary (`packages/locale/architecture/ADR/0001-public-api-vocabulary.md`) — Uses ECMA-402 `Intl` and CLDR person-name vocabulary and defines options for package-specific behavior. Cached formatters forward recognized `Intl` option keys.
* Shape of the Public Entry Points (`packages/locale/architecture/ADR/0002-entry-point-shape.md`) — Exposes the locale package as standalone locale-first functions grouped by domain behind four entry points.
* [What Parsing Accepts](../packages/locale/architecture/ADR/0003-parse-acceptance.md) — Defines acceptance for lenient and strict locale parsing. Lenient parsing requires one distinct reading and rejects conflicting interpretations.
* Source of Locale Data the Runtime Lacks (`packages/locale/architecture/ADR/0004-missing-locale-data-source.md`) — Generates the locale data `Intl` lacks from a pinned CLDR release with checked-in scripts and commits it whole.

CLI (projects orchestration):

* Template Acquisition and Location (`packages/cli/architecture/ADR/0002-template-acquisition-and-location.md`) — Externalizes templates and resolves them by source-spec at runtime, and publishes them from a templates repository of their own rather than from this one, so no template and nothing serving one is held here.
* Source-Spec Syntax for Versioned Template References (`packages/cli/architecture/ADR/0003-source-spec-syntax.md`) — Defines the versioned source-spec syntax for template acquisition, including the optional subtree segment that lets one repository publish several addressable templates.
* Whether the Platform Classifies Templates or Applies Any Template Uniformly (`packages/cli/architecture/ADR/0009-template-classification.md`) — Establishes one uniform mechanism that operates over any template, each template declaring what it produces.
* Template Manifest as the Published Conformance Contract (`packages/cli/architecture/ADR/0004-template-manifest-contract.md`) — Defines the template manifest publication contract declaring identity, version, ownership boundaries, and referenced templates.
* How a Template Declares the Boundaries of What It Owns (`packages/cli/architecture/ADR/0001-template-ownership-boundary-declaration.md`) — Defines the two-tier ownership-boundary declaration (exclusive subtrees plus shared-file region ownership with a declared merge) - owned by the CLI member tree, `packages/cli/architecture/ADR/`.
* Detecting and Preventing Conflicting Assembly Before Any Files Are Written (`packages/cli/architecture/ADR/0010-assembly-conflict-prevention.md`) — Detects and refuses conflicting assembly before any write via a pre-flight intersection check and a post-materialization boundary-honesty guard.
* Multi-Template Assembly and Preset Reference Resolution (`packages/cli/architecture/ADR/0006-composed-template-resolution.md`) — Assembles a repository from one or more templates and resolves a preset's referenced templates transitively in one operation.
* Per-Applied-Template Provenance for Independently Upgradeable Assembly (`packages/cli/architecture/ADR/0005-project-provenance-record.md`) — Records provenance per applied template, one record per applied template with no single whole-repository origin.
* The Per-Applied-Template Upgrade Mechanism (`packages/cli/architecture/ADR/0007-project-upgrade-mechanism.md`) — Upgrades each applied template independently as a reviewable, non-destructive change set.
* One Monolithic CLI Component Fuses Six Distinct Lifecycle Responsibilities (`packages/cli/architecture/ADR/0008-cli-internal-decomposition.md`) — Decomposes the single `@gears-frontx/cli` package into internal template-resolver, pre-publish-validator, assembler, conflict-checker, provenance-recorder, and change-set-&-upgrade-engine components.

AI Tooling (projects orchestration):

* AI Tooling Framework Packaging (`packages/ai-tooling/architecture/ADR/0001-ai-tooling-framework-packaging.md`) — Packages the AI tooling as plain content plus a JSON manifest that the `frontx` CLI bundles at build time, installs into a project and into each supported coding tool, and refreshes by running the install again; the content takes the CLI's version and `@gears-frontx/ui-kit` has no agent-facing delivery of its own.
* Template AI-Extension Bundle Contract (`packages/ai-tooling/architecture/ADR/0002-template-ai-extension-contract.md`) — Defines the extension contract a template's AI bundle conforms to.
* Discovery and Activation of Installed-Template AI Extensions (`packages/ai-tooling/architecture/ADR/0003-extension-discovery-activation.md`) — Discovers and activates installed-template AI extensions without manual wiring.
* Placement of Solution-Specific AI Content (`packages/ai-tooling/architecture/ADR/0004-solution-ai-content-placement.md`) — Separates base ecosystem AI content from solution-specific content.
* AI-Driven Upgrade Orchestration over a Single CLI Change-Set Engine (`packages/ai-tooling/architecture/ADR/0005-ai-driven-upgrade-orchestration.md`) — Orchestrates AI-driven template upgrades over the CLI change-set engine.
* One Monolithic AI-Tooling Component Fuses Base Content, Extension Host, and Upgrade Orchestration (`packages/ai-tooling/architecture/ADR/0006-ai-tooling-internal-decomposition.md`) — Decomposes the single `ai-tooling` package into internal base-content, extension-host, and upgrade-orchestration components.

### 1.3 Architecture Layers

The ecosystem is partitioned into three layers — **published libraries**, **templates**, and **projects orchestration** — and the word *layer* names this partition and no other grouping of the same system. Ordinary technical usage that names no partition of this system — a transport layer, a persistence layer, a layer of indirection — is unaffected by that reservation. The delivered set at any moment is a repository-derived fact, not an architectural statement: the durable architecture is the layer partition and its membership properties, not a member count or roster. The current members are located through the member pointers in §4.

**Membership is a property, not a list.** A candidate belongs to a layer if it satisfies that layer's stated property; where a mechanical check derives a concrete list of current members, that list is a derived artifact of the check and never the authoritative statement of membership. This is what admits members this repository does not own: the architecture states the role and the contract, and does not hold the member's artifacts. The three properties:

* **Published libraries** — a unit is a member if it is published for independent consumption under its own version, and its consumers integrate it by declaring a dependency on it. A member of this layer is consumed as a dependency; it is not copied, and it does not drive a project's lifecycle.
* **Templates** — a unit is a member if it is applied to produce or extend a project, delivering content the receiving project then owns. A member of this layer is copied rather than depended upon, and what it claims is declared in its manifest (`cpt-frontx-cli-adr-template-manifest-contract`).
* **Projects orchestration** — a unit is a member if it acts on a project's lifecycle across the other two layers: creating, assembling, upgrading, or reasoning about a project rather than being part of the artifact a project ships.

A candidate satisfying more than one of these is a defect in the candidate, not an ambiguity in the partition: the three roles are how a unit reaches a consumer, and a unit that both ships as a dependency and is copied as content should be split.

**Within published libraries, two independent properties.** A library is **core** if it must remain UI-framework-agnostic; a library is **standalone** if it declares no intra-ecosystem package dependency, with the single exception of the type-substrate port. A library may hold either, both, or neither. Keeping them separate lets the agnostic-substrate guarantee (`cpt-frontx-principle-agnostic-core`, `cpt-frontx-fr-ui-framework-agnostic`) apply to a library that legitimately depends on another library, and permits a member bound to a concrete UI framework or engine to still be a full layer member that is simply not core.

The two properties combine differently across the current members. The `mfes` runtime depends on `@gears-frontx/gts-plugin` through the type-substrate port — the one edge the standalone definition's stated exception covers (`cpt-frontx-adr-runtime-type-system-coupling`) — so it holds both properties. The runtime also declares an optional abstract router; the concrete FrontX router lives in `@gears-frontx/routing`, one ready instance per runtime, and the router reaches the runtime only through the actions-chain executor and the type system that routing declares, which the runtime hands it. The abstract router adds no package dependency, so the runtime depends on neither routing package, no edge runs between `mfes` and either routing member in either direction, and the runtime keeps both properties (`cpt-frontx-adr-extension-routing-port`). The routing package (`@gears-frontx/routing`), holding the navigation substrate and the FrontX router, is core and standalone at once: it declares no intra-ecosystem package dependency, and it carries no dependency on any UI framework or router engine — every such dependency is confined to a separate published member. That member, `@gears-frontx/routing-tanstack`, is the one that is not core, and also not standalone: it is bound to a concrete UI framework and a concrete routing engine, so it fails the core property, and it depends on `@gears-frontx/routing`, so it fails the standalone property too — a member can fail both properties at once, which is exactly why the two are kept independent rather than collapsed into a single "not core" label.

**Two categories outside the layers, both stated positively.** **Build internals** are packages that exist only to configure the build, are never published, and belong to no layer; they remain subject to the dependency-edge guard and are exempt from the member artifact chain and the publication gate. **Non-package code** — repository scripts and in-package demonstrations — has no package identity to carry layer membership; it remains scanned for traceability and holds no layer membership. Both are exemptions with a stated scope, not ignores.

**Federated artifact ownership.** The root artifacts own the orchestration of the ecosystem and the contracts between layers — this document, the [PRD](./PRD.md), and the [DECOMPOSITION](./DECOMPOSITION.md) hold layer-level content only. The root also owns the FEATUREs for ecosystem-level behaviour no member may own — the distribution policy and the partition's own governance machinery — in its `architecture/features/` tree. Each member owns the artifacts describing itself, in its package's `architecture/` tree: a PRD explaining its own requirements, a DESIGN, and at least one FEATURE — always all three; never a DECOMPOSITION. The root PRD describes the 3-layer approach and keeps only the requirements that bind every member equally. The feature-entry identifier kind belongs to a DECOMPOSITION, so a member's FEATURE gets its identity from its feature-status identifier alone. A FEATURE authored after the federation defines no feature-entry identifier; the FEATUREs that moved during it still cite their root DECOMPOSITION entries, an upward citation that is allowed. A member's artifacts may cite root requirement and design identifiers; the root PRD and DESIGN do not cite a member's `cpt-` identifiers, which would recouple the root to its members (see LAYER-4 in §2.2 for the one recorded exception, the DECOMPOSITION's compatibility anchors). Admission of a member the architecture does not own is deliberately not decided here: an external candidate must be classifiable and its layer's contract checkable against it, but the mechanism is a separate decision, so total classification binds only members inside this repository and an external member's compliance rests on review.

**Identifier namespace.** FrontX is a top-level system in the artifacts registry and its identifiers carry the *cpt-frontx-* prefix with no parent segment. Reparenting under a Constructor Fabric parent tree would rewrite every identifier occurrence — thousands of them, most being traceability markers in source — and the validator makes a partial rename fail, so the rename is all-or-nothing; nothing today needs it, and the cost is accepted as a one-time full rename if a parent tree ever appears and must resolve FrontX identifiers. The cost grows with every member tree added in the meantime, which is recorded here so the position does not silently become "reparent later". A member-owned identifier likewise never renames because of where its element is described: an element recorded by a member DESIGN rather than by this document keeps the identifier it carries, so citations and code markers resolve the same either way.

```mermaid
graph TD
    subgraph Orch[Projects orchestration layer]
        KIT["AI Tooling Framework (ai-tooling)"]
        CLI["CLI (@gears-frontx/cli)"]
    end
    subgraph Libs[Published libraries layer]
        API["API Protocol Surface (@gears-frontx/api)"]
        GTS["Type System provider (@gears-frontx/gts-plugin)"]
        MFES["MFE Runtime substrate (@gears-frontx/mfes)"]
        TEL["Telemetry SDK (@gears-frontx/telemetry)"]
        ROUTING["Routing: navigation substrate and FrontX router (@gears-frontx/routing)"]
        ROUTINGTS["Routing TanStack provider (@gears-frontx/routing-tanstack)"]
        LOCALE["Locale formatting and parsing (@gears-frontx/locale)"]
    end
    subgraph Tmpl[Templates layer]
        T["externally hosted templates (resolved by source-spec)"]
    end
    KIT -- "orchestrates command surface" --> CLI
    CLI -- "bundles content and imports manifest library at build time" --> KIT
    GTS -- "type-substrate port" --> MFES
    ROUTINGTS -- "engine-provider port of" --> ROUTING
    CLI -. "applies / upgrades" .-> T
    T -. "produce projects composing" .-> Libs
    ROUTING -. "provides the router behind the abstract router of (no package edge)" .-> MFES
```

- [ ] `p3` - **ID**: `cpt-frontx-tech-ecosystem-stack`

| Layer | Responsibility | Technology |
|-------|---------------|------------|
| Published libraries | Runtime substrate, type-system provider, protocol surface, telemetry, a navigation substrate holding the FrontX router with a pluggable routing-engine-provider port, its default routing-engine provider, and locale formatting and parsing — consumed as versioned dependencies; the core subset stays UI-framework- and type-format-agnostic | TypeScript npm packages; manifest-driven microfrontend runtime that shares source text across loads and never module instances (`@gears-frontx/mfes`; `cpt-frontx-adr-mfe-load-isolation`, `cpt-frontx-adr-shared-dep-reuse`); concrete type-definition specification confined to `@gears-frontx/gts-plugin`; transport as a peer dependency of `@gears-frontx/api`; navigation substrate and FrontX router declaring an engine-provider port with no concrete engine dependency of its own (`@gears-frontx/routing`); concrete routing-engine dependency confined to its default provider (`@gears-frontx/routing-tanstack`); locale formatting and parsing over the runtime's ECMA-402 `Intl`, published ESM-only (`@gears-frontx/locale`) |
| Templates | Producing and extending project content the receiving project owns | Externally hosted template repositories resolved by versioned source-spec; manifest publication contract |
| Projects orchestration | Template and repository lifecycle (install, apply, assemble, upgrade) and AI-agent orchestration over it | Node.js CLI (`@gears-frontx/cli`), which bundles and installs the AI tooling content; AI tooling content, manifest and library (`ai-tooling`, private workspace package); GitHub source registry; npm package registry |
| Outside the layers | Build internals (never published) and non-package repository code | Private `@gears-frontx/*` configuration packages; `scripts/` tooling |

Applications and microfrontends composed on top of the published libraries choose their UI technology freely — any UI framework (React, Vue, Svelte, vanilla JavaScript) over TypeScript; the platform constrains none of that choice. Each layer's technology choices align with the boundary constraints owned by the member DESIGNs and the NFRs: the runtime substrate stays UI-framework- and type-format-agnostic (MFES-1..MFES-5, owned by the [runtime's member DESIGN](../packages/mfes/architecture/DESIGN.md)) so it supports any UI stack, and the type-system provider is the only core library permitted a concrete type-definition specification (GTS-PLUGIN-1 and GTS-PLUGIN-2, owned by the [plugin's member DESIGN](../packages/gts-plugin/architecture/DESIGN.md)). Inside that provider, only the GTS library itself interprets GTS identifiers and entities (GTS-PLUGIN-3, owned by the same member DESIGN).

### 1.4 Ownership Matrix

| Artifact location | Owns | Does not own |
|-------------------|------|--------------|
| Root PRD | Layer intent, shared actors, universal requirements, package-registry distribution, governance intent. | Member requirements, member APIs, member behavior, member algorithms. |
| Root DESIGN | Layer structure, membership rules, cross-layer contracts, root governance, root-owned policy components. | Member component models, internal flows, package-specific dependency rules. |
| Root DECOMPOSITION | Root-owned work packages and temporary compatibility anchors required by the installed SDLC kit. | Member feature detail, member requirements, member flows or member acceptance evidence. |
| Root FEATUREs | Ecosystem distribution and layer-partition governance. | Member implementation behavior. |
| Member artifacts | The member's PRD, DESIGN and FEATURE behavior. | Root layer model and ecosystem-wide governance. |

### 1.5 Artifact Chain Policy

Each FrontX-owned member must own a local PRD, DESIGN and at least one FEATURE. Members do not own a DECOMPOSITION in the approved federation model.

The installed SDLC kit currently requires member feature identifiers to remain visible as root DECOMPOSITION compatibility anchors. Those anchors are limited to ID and owner pointer; member behavior remains owned by member FEATURE files.

## 2. Principles & Constraints

### 2.1 Design Principles

#### Federated ownership

- [ ] `p2` - **ID**: `cpt-frontx-principle-federated-artifacts`

Each member owns the artifacts that describe its own behavior. Root artifacts stay at layer altitude and avoid becoming a central index of member requirements or feature work.

#### Per-concern independent versioning

- [x] `p2` - **ID**: `cpt-frontx-principle-per-concern-versioning`

Each published concern evolves on its own version line. Compatibility is expressed through semantic-versioning commitments and explicit dependency ranges, not by forcing all members to release together.

#### Property-based membership

- [ ] `p2` - **ID**: `cpt-frontx-principle-property-based-membership`

Layer membership follows the role a unit plays. A member is not omitted from the architecture just because its artifact chain is deferred.

### 2.2 Constraints

#### LAYER-1 - Total classification of ecosystem candidates

- [x] `p2` - **ID**: `cpt-frontx-constraint-layer-total-classification`

Every FrontX-owned workspace package resolves to exactly one layer or to an explicit non-layer category. An unclassified workspace package fails governance instead of being skipped.

The template-manifest half of total classification remains review-held because this repository does not own external template artifacts. Packages inside the content a template delivers are not candidates: on application they become content the receiving project owns, and the template delivering them is the candidate that answers for them.

#### LAYER-2 - Member artifact chain

- [x] `p2` - **ID**: `cpt-frontx-constraint-member-artifact-chain`

Every FrontX-owned layer member owns a local artifact chain: PRD, DESIGN and at least one FEATURE. A missing chain must be recorded as path-scoped architecture debt with a removal criterion.

Every FrontX-owned member owns its chain, and no member carries a package-wide exemption: `ui-kit` is registered as its own child system with a PRD, a DESIGN and a FEATURE. What that member carries is narrower than a missing chain and is recorded as such - a path-scoped exemption covering its component sources alone, whose removal criterion is a member FEATURE giving the component surface numbered instructions for a marker to point at. No member is carried as a missing chain.

#### LAYER-3 - Root-to-member citation direction

- [x] `p2` - **ID**: `cpt-frontx-constraint-root-cites-no-member`

Root PRD and DESIGN point readers to member artifact files by path and package name, but they do not use member-owned `cpt-` identifiers as trace targets. Member artifacts may cite root requirements and constraints when they implement cross-layer contracts. Human-readable labels such as MFES-1 or CLI-7 are not identifiers under this constraint: the root may name them to point a reader at a member-owned rule, and must name the owning member DESIGN next to them.

This constraint is review-held. The validator cannot fully scope citation direction across registered systems.

#### LAYER-4 - Temporary feature-entry compatibility anchors

- [ ] `p2` - **ID**: `cpt-frontx-constraint-validator-warning-debt`

The installed SDLC kit requires feature-entry definitions in root DECOMPOSITION and routes DESIGN coverage through DECOMPOSITION. Root DECOMPOSITION may therefore carry compatibility anchors limited to feature IDs, owner pointers and compact ID-only component/constraint/principle coverage references, with no member purpose, scope, prose, flows, dependencies, algorithms, acceptance criteria or design decisions. Removal criterion: upstream or project-installed SDLC kit supports member-scoped DECOMPOSITION coverage and member-owned FEATURE identity.

## 3. Technical Architecture

### 3.1 Domain Model

| Entity | Description | Owner |
|--------|-------------|-------|
| Layer | A role in the ecosystem: published library, template, or projects orchestration. | Root |
| Member | A FrontX-owned unit classified into one layer. | Root for classification; member for behavior |
| Artifact chain | A member PRD, DESIGN and FEATURE set. | Member |
| Package registry publication | A versioned package release consumed by projects. | Root contract; member release |
| Template | A source-hosted generator of project content. | External template artifacts; CLI contract |
| Project | A receiving repository assembled and maintained by developers. | Consuming project |

### 3.2 Component Model

The ecosystem is composed of independently published, independently versioned artifacts partitioned into the three layers of §1.3. Under federated artifact ownership each member's component model is owned by its member DESIGN: the [MFE Runtime](../packages/mfes/architecture/DESIGN.md), the [Type System plugin](../packages/gts-plugin/architecture/DESIGN.md), the [API Protocol Surface](../packages/api/architecture/DESIGN.md), the [Telemetry SDK](../packages/telemetry/architecture/DESIGN.md), the [Routing substrate](../packages/routing/architecture/DESIGN.md), the [Routing TanStack provider](../packages/routing-tanstack/architecture/DESIGN.md), and the [Locale library](../packages/locale/architecture/DESIGN.md) in the published-libraries layer; the [CLI](../packages/cli/architecture/DESIGN.md) and the [AI Tooling Framework](../packages/ai-tooling/architecture/DESIGN.md) in the projects-orchestration layer. Templates are hosted outside this repository and own their artifacts there. What this section holds are the two components the root itself owns — the cross-member distribution and version policy, and the ecosystem governance guard — which belong to no single member because they bind the edges and the membership rules between members.

```mermaid
graph TD
    subgraph Orch[Projects orchestration layer]
        CLI["CLI (gears-frontx/cli)"]
        KIT["AI Tooling Framework (ai-tooling)"]
    end
    subgraph Libs[Published libraries layer]
        MFES[gears-frontx/mfes]
        GTS[gears-frontx/gts-plugin]
        API[gears-frontx/api]
        TEL[gears-frontx/telemetry]
        ROUTING[gears-frontx/routing]
        ROUTINGTS[gears-frontx/routing-tanstack]
        LOCALE[gears-frontx/locale]
    end
    POL[ecosystem version policy - root-owned]
    GTS -- "implements type-substrate port of" --> MFES
    ROUTING -. "provides the router behind the abstract router of (no package edge)" .-> MFES
    ROUTINGTS -- "implements engine-provider port of" --> ROUTING
    KIT -- "orchestrates command surface of" --> CLI
    CLI -- "bundles content and imports manifest library at build time" --> KIT
    POL -. "governs every published edge and release line" .-> Libs
    POL -. "governs" .-> Orch
```

#### Ecosystem Version Policy

- [x] `p2` - **ID**: `cpt-frontx-component-ecosystem-version-policy`

##### Why this component exists

Owns versioning and compatibility rules that bind published members. It governs release-line independence, allowed dependency edges and deprecation discipline.

##### Responsibility scope

- Define release-line and compatibility expectations for published members.
- Keep cross-member dependency policy explicit.
- Support deprecation discipline before removals.

##### Responsibility boundaries

- Does not define member APIs or member internals.
- Does not own template resolution or project mutation behavior.

##### Related components (by ID)

- None.

#### Ecosystem Governance Guard

- [x] `p2` - **ID**: `cpt-frontx-component-ecosystem-governance-guard`

##### Why this component exists — Ecosystem Governance Guard

Owns checks that classify workspace packages and account for member artifact chains. The guard may accept a path-scoped ignore as debt, but only when the debt and its removal criterion are visible to owners.

##### Responsibility scope — Ecosystem Governance Guard

- Classify every FrontX-owned workspace package.
- Check member artifact registration or path-scoped debt.
- Fail CI-visible checks when classification or artifact accounting is missing.

##### Responsibility boundaries — Ecosystem Governance Guard

- Does not validate member behavior.
- Does not enforce cross-system citation direction beyond the review-held constraint.

##### Related components (by ID) — Ecosystem Governance Guard

- `cpt-frontx-component-ecosystem-version-policy` - sibling root component; it owns release policy, not member accounting.

### 3.3 API Contracts

#### Package-registry distribution

- [ ] `p2` - **ID**: `cpt-frontx-interface-package-registry-distribution`

FrontX packages are published to and installed from an npm-compatible package registry. Compatibility follows the root versioned-evolution requirement and member release policy.

A package that offers a CommonJS entry alongside its ESM entry gives each module format its own declarations: every `exports` entry nests `types` inside its `import` condition (`.d.ts`) and inside its `require` condition (`.d.cts`), so a TypeScript consumer resolves the declarations of the file it loads. A member whose own PRD declares it ESM-only offers no `require` condition (`cpt-frontx-adr-package-module-formats`).

Member public APIs are not repeated here. They are owned by each member's PRD and DESIGN.

### 3.4 Internal Dependencies

The root design records only cross-member dependency policy:

- Members integrate through public contracts, not through sibling internals.
- Compile-time package edges must be explicitly allowed by the boundary model.
- Projects orchestration may operate on project files or command surfaces without creating a package dependency.
- Build internals are allowed only for build-time support and remain outside the member artifact chain.

### 3.5 External Dependencies

| Dependency | Purpose | Root responsibility |
|------------|---------|---------------------|
| Package registry | Publishes and installs versioned packages. | Distribution contract and compatibility expectations. |
| GitHub source registry | Hosts source references used by templates and tooling. | Layer-level dependency statement only. |
| AI agent host | Runs agents that consume project-visible resources. | Actor and boundary statement only. |

### 3.6 Interactions & Sequences

#### Member admission and artifact accounting

- [ ] `p2` - **ID**: `cpt-frontx-seq-member-admission-accounting`

**Use cases**: `cpt-frontx-usecase-classify-new-member`

**Actors**: `cpt-frontx-actor-project-developer`

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant Model as Layer model
    participant Registry as Artifact registry
    participant Guard as Governance guard
    Dev->>Model: add or change workspace package classification
    Guard->>Model: classify every workspace package
    Guard->>Registry: inspect member artifact accounting
    alt member has local chain
        Registry-->>Guard: PRD, DESIGN, FEATURE enforced
        Guard-->>Dev: pass
    else member has path-scoped debt
        Registry-->>Guard: debt and removal criterion visible
        Guard-->>Dev: pass with debt
    else missing accounting
        Guard-->>Dev: fail naming member
    end
```

**Description**: A new or changed workspace package must be classified and accounted for. A debt ignore may keep the repository moving, but it remains visible and removable.

### 3.7 Database schemas & tables

Not applicable. The root ecosystem design owns no runtime database or data store.

### 3.8 Deployment Topology

The root ecosystem owns no server topology. Published packages are distributed through a package registry, templates are hosted through source references, and projects run in their own deployment environments.

## 4. Additional context

### Technology stack alignment

The technology stack per layer is recorded in §1.3 (`cpt-frontx-tech-ecosystem-stack`). Finer technology decisions are owned by the member DESIGN files listed under Member Pointers below.

### Capacity and NFR thresholds

Root capacity is expressed as an absence of structural caps. Concrete runtime or SDK thresholds belong to the member PRD that owns the behavior.

### Non-applicable checklist categories

- Database and data architecture are not applicable at root altitude.
- Operations — Not applicable because the root ecosystem deploys, monitors and supports no service of its own (§3.8); published packages are distributed through a package registry, and each project operates its own deployment.
- Security and privacy behavior are owned by members and consuming applications unless a root contract explicitly states otherwise.
- Performance — Not applicable because the root runs no service and sets no latency or throughput target; member PRDs own them.
- Reliability — Not applicable because the root ecosystem runs no service of its own to keep available (§3.8); availability and recovery belong to the members and to the applications built on them.
- Compliance — Not applicable because the root ecosystem handles no regulated or personal data.
- Usability — Not applicable because the root ecosystem renders no user interface; user-facing behavior belongs to the members and to the applications built on them.
- Testing — Not applicable because the root design sets no test strategy of its own; each member's FEATUREs state their acceptance criteria, and the root's own mechanical checks are the Ecosystem Governance Guard (§3.2).
- Maintainability — Not applicable because the root sets no maintainability target beyond evolvability, which §1.2 allocates (`cpt-frontx-nfr-evolvability`).
- Integration — Not applicable beyond the root-owned package-registry distribution contract (§3.3) and the cross-member dependency policy (§3.4); every other integration contract is owned by the member that publishes it.
- Business — Not applicable because the business outcomes are the root PRD's goals; this design answers them through the drivers of §1.2.

### Member Pointers

| Member | Layer | Artifact pointer |
|--------|-------|------------------|
| `@gears-frontx/mfes` | Published libraries | [packages/mfes/architecture/DESIGN.md](../packages/mfes/architecture/DESIGN.md) |
| `@gears-frontx/gts-plugin` | Published libraries | [packages/gts-plugin/architecture/DESIGN.md](../packages/gts-plugin/architecture/DESIGN.md) |
| `@gears-frontx/api` | Published libraries | [packages/api/architecture/DESIGN.md](../packages/api/architecture/DESIGN.md) |
| `@gears-frontx/telemetry` | Published libraries | [packages/telemetry/architecture/DESIGN.md](../packages/telemetry/architecture/DESIGN.md) |
| `@gears-frontx/routing` | Published libraries | [packages/routing/architecture/DESIGN.md](../packages/routing/architecture/DESIGN.md) |
| `@gears-frontx/routing-tanstack` | Published libraries | [packages/routing-tanstack/architecture/DESIGN.md](../packages/routing-tanstack/architecture/DESIGN.md) |
| `@gears-frontx/ui-kit` | Published libraries | [packages/ui-kit/architecture/DESIGN.md](../packages/ui-kit/architecture/DESIGN.md) |
| `@gears-frontx/locale` | Published libraries | [packages/locale/architecture/DESIGN.md](../packages/locale/architecture/DESIGN.md) |
| `@gears-frontx/cli` | Projects orchestration | [packages/cli/architecture/DESIGN.md](../packages/cli/architecture/DESIGN.md) |
| `ai-tooling` | Projects orchestration | [packages/ai-tooling/architecture/DESIGN.md](../packages/ai-tooling/architecture/DESIGN.md) |

## 5. Traceability

- **PRD**: [PRD.md](./PRD.md)
- **ADRs**: [ADR/](./ADR/)
- **Root decomposition**: [DECOMPOSITION.md](./DECOMPOSITION.md)
- **Root features**: [features/](./features/)
