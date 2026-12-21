---
type: DESIGN
system: frontx-ai-tooling
status: draft
description: Technical design of the FrontX AI tooling package — content, a JSON manifest and a TypeScript library, bundled into the `frontx` CLI, that ships base ecosystem capabilities, hosts template AI extensions, and orchestrates AI-driven template upgrades.
---

# Technical Design — AI Tooling

- [ ] `p3` - **ID**: `cpt-frontx-ai-tooling-design-ai-tooling`

<!-- toc -->

- [1. Architecture Overview](#1-architecture-overview)
  - [1.1 Architectural Vision](#11-architectural-vision)
  - [1.2 Architecture Drivers](#12-architecture-drivers)
  - [1.3 Architecture Layers](#13-architecture-layers)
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
- [4. Additional context](#4-additional-context)
- [5. Traceability](#5-traceability)

<!-- /toc -->

## 1. Architecture Overview

### 1.1 Architectural Vision

An AI agent working in a FrontX project should not have to rediscover the ecosystem's shape every session, and it should not stay ignorant of a template's own conventions just because that template arrived after the agent's tooling was packaged. This package is the ecosystem's answer to both problems at once: it is content that the `frontx` CLI bundles and installs, shipping ecosystem fluency as a base, and a host inside the project that lets template-sourced expertise attach itself without anyone wiring it in.

The package is plain content, a JSON manifest that declares every resource, and a TypeScript library. It stays a private workspace package; the `frontx` CLI bundles it at build time, installs its content into a project and into each supported coding tool, and the content takes the CLI's version. The package holds no edge to the CLI; the CLI holds one build-time edge to the package.

The base is deliberately thin and deliberately generic. It carries the skills, navigation rules, and reference knowledge every FrontX project needs regardless of which templates it has applied, and nothing that only one solution needs. Everything solution-specific — a template's own skills, workflows, guidelines, reference artifacts — travels with that template as a bundle and becomes agent-visible only because this package discovers and activates it, not because the base was extended to know about it. Discovery-and-activation is therefore the load-bearing mechanism of the whole design: it is what lets the base stay solution-agnostic while a project's actual capability surface grows with every template it installs.

The same posture governs how this package touches the rest of the ecosystem. It has a workflow for AI-driven template upgrades, but it holds no upgrade logic of its own — it orchestrates and enriches the CLI's single change-set engine, adding review gating and impact assessment on top of a mechanism it neither owns nor duplicates. Orchestration over reimplementation is the rule everywhere this package meets another component: it reads what another component wrote, or it drives what another component computes, and it never grows a second copy of either.

### 1.2 Architecture Drivers

#### Functional Drivers

| Requirement | Design Response |
|-------------|------------------|
| `cpt-frontx-fr-ai-session-start-knowledge` | `cpt-frontx-ai-tooling-component-base-content` packages ecosystem-knowledge artifacts as a manifest-declared resource set (`cpt-frontx-fr-ai-content-resource-set`), made available to an agent as soon as its session starts in a project where the `frontx` CLI has installed the content for the agent's coding tool (`cpt-frontx-fr-ai-supported-coding-tools`, `cpt-frontx-fr-cli-ai-content-install`). |
| `cpt-frontx-fr-ai-frontx-skills` | `cpt-frontx-ai-tooling-component-base-content` delivers the base FrontX skills, kept solution-agnostic so the same skill set applies regardless of which templates a project has installed. |
| `cpt-frontx-fr-ai-tooling-template-agnostic` | `cpt-frontx-ai-tooling-component-framework` ships zero solution-specific AI content of its own (AIT-2); solution-specific capability arrives exclusively through the extension host from installed-template bundles. |
| `cpt-frontx-fr-ai-agent-skill-resources` | The manifest declares every public agent entry point as a resource of kind `skill` or `rule`, ships supporting knowledge content as declared non-public resources, and carries each capability's applicability metadata in the resource document itself, surfaced by `frontx init` into each supported coding tool's files (AIT-4). |
| `cpt-frontx-fr-ai-template-bundle-extensions` | `cpt-frontx-component-ai-extension-host` recognizes the closed-set template AI-extension contract a template's bundled AI content conforms to. |
| `cpt-frontx-fr-ai-extension-discovery-activation` | `cpt-frontx-component-ai-extension-host` scans an installed template's bundle on the framework's own invocation and activates conforming entries into the agent-visible capability set with no manual wiring. |
| `cpt-frontx-fr-ai-upgrade-orchestration` | `cpt-frontx-component-ai-upgrade-orchestration` reads project provenance, drives the CLI's single change-set engine through its command surface, and enriches the result with change-impact analysis and downstream-effect assessment before a developer review gate (AIT-3). |

#### NFR Allocation

| NFR ID | NFR Summary | Allocated To | Design Response | Verification Approach |
|--------|-------------|--------------|-----------------|----------------------|
| `cpt-frontx-nfr-evolvability` | Versioned releases without lockstep upgrades | `cpt-frontx-ai-tooling-component-base-content`, `cpt-frontx-component-ai-extension-host` | Template-sourced expertise plus automatic discovery-and-activation lets each template's AI capabilities evolve and ship on the template's own line while the base content stays solution-agnostic, so agent capability tracks installed-template versions rather than a lockstep framework release. | Discovery test asserting a newly installed template version activates its bundled extension without a base-content release, and that removing the template deactivates only its extension. |
| `cpt-frontx-ai-tooling-nfr-surface-only-integration` | No intra-ecosystem edges; CLI reached only over its command surface | The ai-tooling package | The package declares no intra-ecosystem dependency; upgrade orchestration invokes the `frontx` CLI as a process, and template content and provenance are read from the consuming project's filesystem after the CLI has written them (`cpt-frontx-ai-tooling-principle-surface-only-integration`). | The boundary guards (`arch:edges`, `arch:deps`) hold the manifest and import graph to the orchestration layer's rules; the depcruise rule on the CLI edge keeps the package free of any edge to the CLI. |

**ADR coverage references:**

- `cpt-frontx-ai-tooling-adr-ai-tooling-framework-packaging`
- `cpt-frontx-ai-tooling-adr-template-ai-extension-contract`
- `cpt-frontx-ai-tooling-adr-extension-discovery-activation`
- `cpt-frontx-ai-tooling-adr-solution-ai-content-placement`
- `cpt-frontx-cli-adr-template-acquisition-and-location`
- `cpt-frontx-ai-tooling-adr-ai-driven-upgrade-orchestration`
- `cpt-frontx-adr-contract-schema-ownership`
- `cpt-frontx-ai-tooling-adr-ai-tooling-internal-decomposition`
- `cpt-frontx-cli-adr-project-upgrade-mechanism`
- `cpt-frontx-cli-adr-project-provenance-record`

### 1.3 Architecture Layers

- [x] `p3` - **ID**: `cpt-frontx-ai-tooling-tech-stack`

```mermaid
graph TD
    CLI["frontx CLI (@gears-frontx/cli)"] -- "bundles at build time; imports the manifest validator; installs content" --> AIT[ai-tooling]
    AIT --> Base[AI Base Content]
    AIT --> Host[AI Extension Host]
    AIT --> Upgrade[AI Upgrade Orchestration]
    Base -- "manifest-declared skill/rule/knowledge resources, installed by frontx init" --> Agent[AI agent session]
    Host -- "scans and activates" --> Bundle[".frontx/ai/<template-identity>/ bundle (CLI-materialized)"]
    Host -- "composed capability set" --> Agent
    Upgrade -- "reads" --> Prov[".frontx/provenance.json (CLI-owned)"]
    Upgrade -- "orchestrates via frontx upgrade command surface" --> Engine["CLI change-set engine (@gears-frontx/cli)"]
    Base -- "reads installed template inventory (command output)" --> Surface["CLI command surface (@gears-frontx/cli)"]
    Base -- "drives seed/add assembly on the scaffolding path" --> Surface
    Base -- "registers, refreshes, lists and removes template sources and removes installed templates (frontx commands)" --> Surface
    Base -- "reads the default source address" --> DefaultSource["Default-source data resource (organisation-replaceable)"]
    Base -- "reads applied set" --> Prov
```

| Layer | Responsibility | Technology |
|-------|---------------|------------|
| Content manifest | The declarative JSON manifest that enumerates every resource the CLI installs | JSON manifest owned by FrontX |
| Base capability content | Solution-agnostic skills, navigation rules, and reference knowledge available at session start | `SKILL.md`, `AGENTS.md`, `guidelines/` (Markdown) |
| Package logic | Manifest validation and session resolution (imported by the CLI), extension discovery and activation, upgrade enrichment | TypeScript library, single entry point |
| Filesystem handoffs | Reading CLI-materialized content the package does not own | `.frontx/ai/`, `.frontx/provenance.json` on disk |

## 2. Principles & Constraints

### 2.1 Design Principles

#### Integration Through Public Surfaces And Filesystem Handoffs Only

- [x] `p2` - **ID**: `cpt-frontx-ai-tooling-principle-surface-only-integration`

This package has no compile-time dependency on any other ecosystem package and calls no internal API of another component. It interacts with the rest of the ecosystem in two ways only: it runs public commands, and it reads files another component has already written. The CLI has a single change-set engine; this package reaches it only by running `frontx upgrade` (AIT-3) and does not import the engine's functions or types. Its own types for the change set and the provenance record are defined locally and mirror the command's JSON output — they are not imports of the CLI package. It reads template-bundled AI content from `.frontx/ai/` and applied-template provenance from `.frontx/provenance.json` after the CLI has written them — on the upgrade path to select the applied template to upgrade, and on the scaffolding path to establish which templates a target directory already holds before planning an application and to report the applied set back to the developer afterwards; the CLI never calls or notifies this package at run time; its one use of this package is at build time, when it bundles the content and the manifest validator (section 3.4). Everything this package learns about the CLI's own state — the installed template inventory included — reaches it as the output of an invoked command, never as a read of CLI-internal storage. Template sources follow the same rule: the base content registers, refreshes, lists and removes template sources, and removes installed templates, only by running `frontx source` and `frontx uninstall`; it never reads or writes the CLI's source or inventory storage.

Two checks enforce this. The package declares no runtime dependency on another ecosystem package, and a source-string guard plus a dependency-cruiser rule fail the build if any import names the CLI package. A component that needs this package's cooperation has two options: write to a file this package reads, or expose a command this package can run.

### 2.2 Constraints

#### AIT-1 — Unique resource identifiers in the manifest

- [x] `p2` - **ID**: `cpt-frontx-ai-tooling-constraint-resource-ids`

Every resource id in the manifest is unique within it; the existing `frontx_` ids are kept, and the content cites each resource by its id. CI-enforceable invariant: manifest validation rejects a manifest in which two resources share an id, asserted against the real shipped manifest in the package's own test suite.

**ADRs**: [AI Tooling Framework Packaging](ADR/0001-ai-tooling-framework-packaging.md)

#### AIT-2 — Zero solution-specific AI content in the framework

- [x] `p2` - **ID**: `cpt-frontx-ai-tooling-constraint-zero-solution-content`

The AI Tooling Framework (`ai-tooling`) ships no solution-specific AI content of its own; its base content carries only solution-agnostic ecosystem capabilities. The base content carries no template name or spec; it may carry one default source address as organisation-replaceable data, in one declared non-public data resource that the organisation may modify. Solution-specific skills, workflows, guidelines, and reference artifacts enter a project exclusively as extensions bundled with installed templates, discovered and activated by the extension host. CI-enforceable invariant: the packaged base content contains no template- or solution-named resource, and every solution-specific capability present in a project traces to an installed-template bundle.

**ADRs**: [Placement of Solution-Specific AI Content](ADR/0004-solution-ai-content-placement.md), [Template Acquisition and Location](../../cli/architecture/ADR/0002-template-acquisition-and-location.md), [One Monolithic AI-Tooling Component Fuses Base Content, Extension Host, and Upgrade Orchestration](ADR/0006-ai-tooling-internal-decomposition.md)

#### AIT-3 — Orchestrates, does not reimplement, the CLI's engines

- [x] `p2` - **ID**: `cpt-frontx-ai-tooling-constraint-orchestrates-not-reimplements`

The AI Tooling Framework's workflows orchestrate and enrich the CLI's engines; they contain no independent change-set, assembly, or project-mutation logic of their own. On the upgrade path the framework drives the single change-set engine and adds only review gating, change-impact analysis, and downstream-effect assessment on top of it; change computation and application remain owned by the CLI engine (cli DESIGN CLI-3). On the scaffolding path the framework chooses which templates to apply and drives the assembler to apply them; resolution, assembly, conflict checking, and provenance writing remain owned by the CLI (cli DESIGN CLI-2, CLI-5, CLI-6, CLI-7). Both paths reach the CLI over its command surface rather than by linking it. CI-enforceable invariant: the framework holds no code path that computes or applies project changes, or that materializes or modifies a project file, independently of the CLI engine that owns it.

**What the invariant binds, and the one delegation it admits.** The invariant is about the framework's **code paths**: no module the framework ships computes, applies, materializes, or modifies project content. It is not a claim that no byte ever reaches a project while an agent follows a framework document. Inside ground an applied template already owns, an agent following that template's own shipped conventions may create and fill the units a stated intent names — that is the **template's** delegated authority, exercised through the capabilities it materialized into the project, not the framework acting on its own. The framework contributes only the sequencing (which unit, in what order, how many) and the intent-stated content that nothing but the stated intent can supply; the structure, naming, identifiers, and registration all come from the template's own instructions. Applying a template remains the CLI's alone. So the invariant is enforceable exactly as written — a scan of framework code finds no writer — and the delegation is bounded by the ground the owning template declared, by that template's own conventions, and by the fact that no template is applied a second time.

**ADRs**: [AI-Driven Upgrade Orchestration over a Single CLI Change-Set Engine](ADR/0005-ai-driven-upgrade-orchestration.md), [One Monolithic AI-Tooling Component Fuses Base Content, Extension Host, and Upgrade Orchestration](ADR/0006-ai-tooling-internal-decomposition.md)

#### AIT-4 — Declared skill and rule resources in the AI Tooling content

- [x] `p2` - **ID**: `cpt-frontx-ai-tooling-constraint-declared-skill-rule-resources`

Every capability the AI Tooling package (`ai-tooling`) exposes as a public agent entry point is declared in the manifest as a resource of kind `skill` (invocable agent entry points) or kind `rule` (always-loaded agent navigation rules), and is flagged in the manifest as an entry point. Supporting knowledge content — the guidelines directory, for example — ships as declared non-public resources of the kind that fits it, installed and readable in the project but not surfaced as an entry point of its own. Nothing agent-facing enters a consuming project undeclared. The applicability metadata that states when a capability applies lives in each resource document itself, in its frontmatter or description (for example the `description` field of `SKILL.md`), and `frontx init` surfaces it into each supported coding tool's files — it is not carried in manifest fields, which carry identity, kind, entry-point status and install location. The package contributes no `agent`-kind personas; introducing one requires revisiting AIT-4. This realizes `cpt-frontx-fr-ai-agent-skill-resources` and supports `cpt-frontx-fr-ai-session-start-knowledge`, since rule resources are what an agent host loads at session start. CI-enforceable invariant: every public agent entry point in the packaged content traces to a manifest resource of kind `skill` or `rule`, and every such resource document carries non-empty applicability metadata. The kind-plus-metadata assertion is automated in the package's own test suite (the manifest validation's public-kind-restricted and applicability-metadata checks, asserted against the real shipped manifest and resource files), per [AI Tooling Framework Packaging](ADR/0001-ai-tooling-framework-packaging.md) Confirmation.

**ADRs**: [AI Tooling Framework Packaging](ADR/0001-ai-tooling-framework-packaging.md)

## 3. Technical Architecture

### 3.1 Domain Model

| Entity | Definition | Representation |
|--------|------------|----------------|
| Content manifest | The JSON manifest that declares every resource of the AI Tooling content, each under a unique id; the `frontx` CLI reads and validates it and installs exactly the resources it lists. | The manifest types in [src/types.ts](../src/types.ts); the shipped manifest file in the package |
| Capability | A single resource exposed to an agent session once the manifest has been validated and the resource resolved — a skill, rule, or supporting knowledge resource made available under its manifest id. | The session result types in [src/types.ts](../src/types.ts) |
| AiExtension | A template-bundled AI capability entry (skill, workflow, guideline, or reference artifact) conforming to the closed-set extension contract, discovered from an installed template's `.frontx/ai/<template-identity>/` bundle and composed into the agent-visible capability set under explicit precedence. | `AiExtensionEntry` / `AiExtensionBundle` / `ComposedCapabilitySet` in [src/extensions/types.ts](../src/extensions/types.ts) |
| ProjectProvenance (read-only view) | The set of per-applied-template provenance records this package reads to select an upgrade target and its current version; the CLI writes and owns the authoritative record — this package never writes it. | `ProvenanceRecord` (a structural mirror of the CLI command surface's record shape, not an import of it) in [src/upgrade-orchestration/types.ts](../src/upgrade-orchestration/types.ts) |

### 3.2 Component Model

#### AI Tooling Framework

- [x] `p2` - **ID**: `cpt-frontx-ai-tooling-component-framework`

Concrete artifact: `ai-tooling` (content, a JSON manifest and a TypeScript library, bundled into the `frontx` CLI).

##### Why this component exists

AI agents working in a FrontX project need ecosystem fluency from session start and the ability to gain template-specific expertise automatically when a template is installed. This component delivers those capabilities as plain content plus a manifest — the framework's delivered public surface — which the `frontx` CLI bundles at build time and installs into a project and into each supported coding tool.

This component is the package-level anchor for `ai-tooling`: it is the content the `frontx` CLI installs, and it delegates its concerns to three internal components — base content, extension host, and upgrade orchestration — so the framework reads as single-responsibility parts rather than one fused unit ([One Monolithic AI-Tooling Component Fuses Base Content, Extension Host, and Upgrade Orchestration](ADR/0006-ai-tooling-internal-decomposition.md)).

##### Responsibility scope

- Is the delivered content and installation unit; every contributed resource has a unique id in the manifest, and the existing `frontx_` ids are kept (AIT-1, [AI Tooling Framework Packaging](ADR/0001-ai-tooling-framework-packaging.md)).
- Takes the version of the `frontx` CLI that bundles it; it is not released as a unit of its own.
- Declares every public agent entry point it exposes as a manifest resource of kind `skill` (invocable agent entry points) or kind `rule` (always-loaded agent navigation rules), ships supporting knowledge content as declared non-public resources, and carries each entry point's applicability metadata in the resource document itself, so any host honouring the content-installation contract discovers and invokes them without bespoke wiring (AIT-4, `cpt-frontx-fr-ai-agent-skill-resources`).
- Composes the internal components — base content, extension host, and upgrade orchestration — into the framework's public surface.
- Provides the manifest validator and the manifest file name that the `frontx` CLI imports at build time to validate the manifest; the package holds no edge to the CLI.

##### Responsibility boundaries

- Owns no capability directly; base capabilities, extension discovery/activation, and upgrade orchestration are each owned by the corresponding internal component below.
- Ships zero solution-specific AI content; solution capabilities arrive exclusively through template bundles (AIT-2).
- Does not own the upgrade change-set engine; the upgrade-orchestration component orchestrates and enriches the CLI's engine rather than reimplementing it (AIT-3).

##### Related components (by ID)

- `cpt-frontx-ai-tooling-component-base-content` — composes (delegates base ecosystem capabilities to).
- `cpt-frontx-component-ai-extension-host` — composes (delegates extension discovery and activation to).
- `cpt-frontx-component-ai-upgrade-orchestration` — composes (delegates AI-driven upgrade workflows to).

#### AI Base Content

- [x] `p2` - **ID**: `cpt-frontx-ai-tooling-component-base-content`

Internal component of `ai-tooling`.

##### Why this component exists — AI Base Content

AI agents working in a FrontX project need ecosystem fluency from session start, independent of any installed template. This component is the base set of ecosystem capabilities always available to agents.

##### Responsibility scope — AI Base Content

- Owns the base ecosystem AI capabilities — skills, workflows, guidelines, and reference artifacts — available to agents at session start, every resource declared in the manifest under a unique id (AIT-1).

##### Responsibility boundaries — AI Base Content

- Ships zero solution-specific AI content (AIT-2); solution-specific capabilities arrive only through the extension host from installed-template bundles.
- Does not discover or activate template extensions (extension host) and does not orchestrate upgrades (upgrade orchestration).

##### Related components (by ID) — AI Base Content

- `cpt-frontx-ai-tooling-component-framework` — internal component of (composed by).
- `cpt-frontx-component-ai-extension-host` — base capability set is extended by.

#### AI Extension Host

- [x] `p2` - **ID**: `cpt-frontx-component-ai-extension-host`

Internal component of `ai-tooling`.

##### Why this component exists — AI Extension Host

Template-specific expertise must become agent-visible automatically when a template is installed, with no manual wiring, so that expertise travels with the template rather than being recreated per project.

##### Responsibility scope — AI Extension Host

- Owns recognition of the template AI-extension contract (`cpt-frontx-contract-template-ai-extension`) and the discovery-and-activation mechanism that turns an installed template's bundled extension into agent-visible capabilities with no manual wiring ([Discovery and Activation of Installed-Template AI Extensions](ADR/0003-extension-discovery-activation.md), [Template AI-Extension Bundle Contract](ADR/0002-template-ai-extension-contract.md)).
- Reports a malformed bundle as a structural error and does not activate it.

##### Responsibility boundaries — AI Extension Host

- Recognizes the extension contract role only; the concrete extension schema is owned by `cpt-frontx-feature-template-ai-extensions`, per [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md).
- Does not author extensions (Template Developers do) and does not package the base content (base content).

##### Related components (by ID) — AI Extension Host

- `cpt-frontx-ai-tooling-component-framework` — internal component of (composed by).
- `cpt-frontx-ai-tooling-component-base-content` — activates discovered extensions into the base capability set of.

#### AI Upgrade Orchestration

- [x] `p2` - **ID**: `cpt-frontx-component-ai-upgrade-orchestration`

Internal component of `ai-tooling`.

##### Why this component exists — AI Upgrade Orchestration

AI-driven upgrade workflows must add review gating, change-impact analysis, and downstream-effect assessment on top of the CLI's change-set engine — enriching the developer's decision without owning a second, divergent upgrade mechanism.

##### Responsibility scope — AI Upgrade Orchestration

- Owns the AI workflow surface for template upgrades that orchestrates and enriches the CLI change-set engine ([AI-Driven Upgrade Orchestration over a Single CLI Change-Set Engine](ADR/0005-ai-driven-upgrade-orchestration.md)).

##### Responsibility boundaries — AI Upgrade Orchestration

- Orchestrates, and does not reimplement, the CLI change-set engine; it holds no independent change computation or project-mutation logic (AIT-3).
- Owns no change-set engine of its own; change computation and application remain owned by `cpt-frontx-component-cli-change-set-engine`.

##### Related components (by ID) — AI Upgrade Orchestration

- `cpt-frontx-ai-tooling-component-framework` — internal component of (composed by).
- `cpt-frontx-component-cli-change-set-engine` — orchestrates and enriches (for AI-driven upgrades).

### 3.3 API Contracts

- [x] `p2` - **ID**: `cpt-frontx-ai-tooling-interface-package-entry`

- **Contracts**: `cpt-frontx-interface-ai-tooling-framework` (the ecosystem-level AI Tooling Framework interface this package realizes), `cpt-frontx-ai-tooling-contract-content-installation` (the path by which the `frontx` CLI installs the content into a project and into each supported coding tool)
- **Technology**: Dual surface — declarative content resources (skills, rules, and supporting knowledge content, declared in a JSON manifest and installed by the `frontx` CLI) plus a TypeScript library entry point (manifest validation, session/lifecycle resolution, extension discovery and activation, upgrade enrichment)
- **Location**: the JSON content manifest at the package root, [SKILL.md](../SKILL.md), [AGENTS.md](../AGENTS.md), [src/index.ts](../src/index.ts) (TypeScript entry point)

| Public surface | Purpose |
|----------------|---------|
| `frontx_skill` (`SKILL.md`) | The declared `skill` resource — the ecosystem skill surface discoverable by an agent host at session start. |
| `frontx_agents` (`AGENTS.md`) | The declared `rule` resource — always-loaded agent navigation and package-boundary rules. |
| `frontx_setup` (`skills/setup/SKILL.md`) | The declared `skill` resource — the setup entry point: it obtains templates for a requested project, registers template sources and, only on explicit request, removes installed templates or sources, doing all of it by running `frontx` commands. |
| `frontx_ui_verification` (`skills/ui-verification/SKILL.md`) | The declared `skill` resource — the verification entry point for checking a project's user interface. |
| `frontx_default_source` | The declared non-public data resource, user-editable, carrying the one default source address; not surfaced as an entry point, and the only place the base content names a source. |
| `frontx_guidelines` (`guidelines/`) | A declared non-public `directory` resource carrying supporting ecosystem knowledge, installed and readable but not surfaced as its own entry point. |
| Manifest validation, session loading and resource-body reading | Manifest validation, the validation of the default source resource and its data file, and the session-lifecycle resolver that exposes a project's installed resources to an agent session; the `frontx` CLI imports them (AIT-4 self-validation). |
| `scanAndComposeExtensions`, `discoverExtensionBundlesFromFs`, `discoverAndActivateFromScaffoldedProject`, `runExtensionLifecycle` | The extension host's discovery scan, precedence composition, and BUNDLED→DISCOVERED→VALIDATED→ACTIVATED/REJECTED lifecycle over an installed template's `.frontx/ai/<template-identity>/` bundle. |
| `orchestrateAiDrivenUpgrade`, `createInvokeUpgradeCommand`, `enrichUpgradeChangeSet`, `selectProvenanceRecord` | The upgrade-orchestration workflow: reads provenance, drives the CLI's engine through the `frontx upgrade` command surface, and enriches the result with change-impact and downstream-effect assessment ahead of the developer review gate. |

**The AI-tooling contracts.** This package's artifacts own the two AI-tooling contracts; both moved here from the root DESIGN with roles unchanged. Per [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md), DESIGN owns each contract's role, the named ADR owns the decision rationale, and the named FEATURE owns the concrete schema where one exists.

- **Content-installation** (`cpt-frontx-ai-tooling-contract-content-installation`): an internal contract between this package and the `frontx` CLI. This package provides the content and the manifest that declares it; the `frontx` CLI reads and validates the manifest, installs the content into a project and into each supported coding tool, and refreshes it when run again, making the framework's skills and activated template extensions available to agents. Producer: this package; consumer: the `frontx` CLI (and, downstream, the AI agent host that reads the generated files). Invariants: every installed file traces to a manifest resource, and nothing agent-facing is installed undeclared. The manifest schema is owned by `cpt-frontx-feature-ai-content-packaging` and the install behaviour by `cpt-frontx-feature-ai-content-install`. Stability: compatible across minor and patch versions; breaking changes follow `cpt-frontx-nfr-evolvability`. **ADRs**: [AI Tooling Framework Packaging](ADR/0001-ai-tooling-framework-packaging.md).
- **Template AI-extension** (`cpt-frontx-contract-template-ai-extension`): the conformance shape a template's bundled AI extension declares — the closed set of extension categories (skills, workflows, guidelines, reference artifacts) — produced by the Template Developer at authoring and consumed by the AI extension host at discovery and activation. Stability: additive changes within the contract preserve conforming templates; admitting or removing a category is a breaking change following `cpt-frontx-nfr-evolvability`. Concrete schema owned by `cpt-frontx-feature-template-ai-extensions`. **ADRs**: [Template AI-Extension Bundle Contract](ADR/0002-template-ai-extension-contract.md), [Discovery and Activation of Installed-Template AI Extensions](ADR/0003-extension-discovery-activation.md), [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md).

### 3.4 Internal Dependencies

None. `package.json` declares no intra-ecosystem package dependency, and its `devDependencies` are build and test tooling (`tsup`, `typescript`, `vitest`). The `frontx` CLI depends on this package at build time: it imports the manifest validator and the manifest file name and bundles the content, keeping zero runtime dependencies of its own; the dependency points from the CLI to this package and never the other way. Coordination with the CLI in the other direction is an orchestration relationship over the CLI's command surface, not a compile-time package dependency: this package reaches the CLI's single change-set engine only through the `frontx upgrade` command/invocation surface, and it reaches template-bundled AI content and provenance only by reading `.frontx/ai/` and `.frontx/provenance.json` after the CLI has already written them into the scaffolded project — a filesystem handoff in the package-reads-project direction, never a CLI-to-package call (`cpt-frontx-ai-tooling-principle-surface-only-integration`). The content takes the CLI's version.

**Dependency Rules** (per project conventions):
- No circular dependencies at the design level: the one edge is the build-time edge from the CLI to this package, for the manifest validator and the manifest file name, and this package never imports the CLI
- No import of template territory
- No UI-framework import
- No import specifier naming `@gears-frontx/cli` anywhere in this package's source, enforced by a package-local source-string guard (`no-cli-package-edge.test.ts`) and by a dependency-cruiser rule that forbids any edge from this package to the CLI

### 3.5 External Dependencies

#### AI agent host

| Dependency Module | Interface Used | Purpose |
|-------------------|----------------|---------|
| AI agent host (`cpt-frontx-actor-ai-agent-host`) | The files the `frontx` CLI generates for each supported coding tool | Reads the generated files and the installed content, surfacing the framework's resources to agents at session start. This package depends on no agent host and calls none; the host is a consumer of generated files only. |

**Dependency Rules** (per project conventions):
- This package owns no installer and calls no agent host; installation belongs to the `frontx` CLI
- The CLI command surface this package orchestrates for upgrades (`frontx upgrade`) is reached only through the injected invocation adapter (`InvokeUpgradeCommandFn`), never by importing the CLI package's exported engine

### 3.6 Interactions & Sequences

#### Extension Contract Scan And Activation

- [x] `p3` - **ID**: `cpt-frontx-ai-tooling-seq-extension-scan-and-activate`

**Use cases**: `cpt-frontx-usecase-bundle-template-ai-extensions`

**Actors**: `cpt-frontx-actor-project-developer`, `cpt-frontx-actor-ai-agent-host`

```mermaid
sequenceDiagram
    participant PDev as Project Developer
    participant AIT as AI Tooling Framework (ai-tooling)
    participant Repo as Scaffolded project (.frontx/ai/)
    participant Base as AI Base Content
    participant Agent as AI agent host
    PDev->>AIT: run AI tooling in the project
    AIT->>Repo: scan each .frontx/ai/<template-identity>/ bundle
    loop each named typed slot (skills, workflows, guidelines, reference_artifacts)
        AIT->>AIT: identify entries targeting the current slot
        alt entry conforms to slot's required shape
            AIT->>AIT: add to discovered set for the slot
        else entry malformed or category outside closed set
            AIT->>AIT: record structural error; mark REJECTED
        end
    end
    AIT->>Base: read base content's capability set
    AIT->>AIT: compose discovered entries with base set under explicit precedence
    AIT-->>PDev: report structural errors, if any
    AIT->>Agent: activate composed capability set
    Agent-->>PDev: template-specific AI capabilities available alongside base capabilities
```

**Description**: The portion of extension discovery and activation that runs entirely inside this package, on its own invocation, after the CLI has already materialized a template's bundle into the scaffolded project. The scan is parameterized by the closed-set extension contract rather than by any template's identity, so the same code path discovers any conforming template. A malformed entry is recorded as a structural error and excluded from composition without affecting its bundle's other, conforming entries. Composition resolves precedence explicitly - a template-contributed entry supersedes the base-content entry with the same slot and identifier, and among template entries sharing slot and identifier the entry of the bundle whose template identity sorts last survives - so the result is deterministic. Nothing in this walk is a CLI call: the CLI's own materialization of the bundle, and the Template Developer's authoring and publication of it, are the cross-package legs of the full flow and are traced at ecosystem altitude in the root DESIGN's `cpt-frontx-seq-template-ai-extension-discovery-activation`.

#### AI-driven template upgrade

- [ ] `p1` - **ID**: `cpt-frontx-seq-ai-driven-template-upgrade`

**Use cases**: `cpt-frontx-usecase-ai-driven-template-upgrade`

**Actors**: `cpt-frontx-actor-project-developer`

```mermaid
sequenceDiagram
    participant AI as AI agent (AI Tooling Framework)
    participant Prov as Applied-template provenance record
    participant Eng as Change-set engine (@gears-frontx/cli)
    participant Dev as Project Developer
    participant Repo as Repository files
    AI->>Prov: read chosen applied template's record (template + applied-from version)
    AI->>Eng: orchestrate change analysis to newer version; enrich impact assessment
    Eng-->>AI: proposed reviewable change set (bounded to that template)
    AI->>Dev: present change set + downstream impact
    alt approved
        Dev->>Eng: approve
        Eng->>Repo: apply non-destructively within the template's boundary
        Eng->>Prov: update that template's record to newer version
    else rejected or incompatibilities flagged
        Dev-->>Eng: decline
        Eng-->>Repo: no files written; repository unchanged
    end
```

**Description**: An AI agent reads the chosen applied template's provenance record, orchestrates and enriches the CLI's single change-set engine to analyze that template's version transition, and presents a reviewable change set bounded to that template with downstream-impact assessment; the engine applies the approved set non-destructively within the template's boundary and updates that template's provenance record, leaving the other applied templates untouched ([AI-Driven Upgrade Orchestration over a Single CLI Change-Set Engine](ADR/0005-ai-driven-upgrade-orchestration.md), [The Per-Applied-Template Upgrade Mechanism](../../cli/architecture/ADR/0007-project-upgrade-mechanism.md), [Per-Applied-Template Provenance for Independently Upgradeable Assembly](../../cli/architecture/ADR/0005-project-provenance-record.md)). If the developer declines or impact assessment flags incompatibilities, no files are written and the applied template remains at its current version.

#### Template AI-extension discovery and activation

- [ ] `p1` - **ID**: `cpt-frontx-seq-template-ai-extension-discovery-activation`

**Use cases**: `cpt-frontx-usecase-bundle-template-ai-extensions`

**Actors**: `cpt-frontx-actor-template-developer`, `cpt-frontx-actor-project-developer` (the use case declares the Template Developer for the bundle-and-publish leg; the install-and-activate leg is exercised by the Project Developer per the use case postcondition).

```mermaid
sequenceDiagram
    participant TDev as Template Developer
    participant GH as GitHub source registry
    participant PDev as Project Developer
    participant CLI as CLI (@gears-frontx/cli)
    participant Repo as Scaffolded project
    participant AIT as AI Tooling Framework (ai-tooling)
    participant Agent as AI agent
    TDev->>GH: publish template with bundled AI extension (extension contract)
    PDev->>CLI: apply template into project
    CLI->>Repo: materialize template incl. .frontx/ai/ bundle (no CLI→package signal)
    PDev->>AIT: run AI tooling in the project
    AIT->>Repo: scan .frontx/ai/ for bundled extension(s)
    AIT->>AIT: validate discovered extension against contract
    alt extension conforms to contract
        AIT->>Agent: activate extension capabilities (no manual wiring)
        Agent-->>PDev: template-specific AI capabilities available
    else extension malformed
        AIT-->>PDev: report structural error; extension not activated
    end
```

**Description**: A Template Developer bundles an AI extension conforming to the extension contract and publishes the template; on apply, the FrontX CLI materializes the bundle into the scaffolded project under its identity-scoped `.frontx/ai/<template-identity>/` subtree. On its own next invocation inside that project the AI Tooling Framework scans `.frontx/ai/`, discovers the bundled extension, and activates its capabilities for agents without manual wiring — the CLI sends it no signal, consistent with §3.4 ([Template AI-Extension Bundle Contract](ADR/0002-template-ai-extension-contract.md), [Discovery and Activation of Installed-Template AI Extensions](ADR/0003-extension-discovery-activation.md), [Placement of Solution-Specific AI Content](ADR/0004-solution-ai-content-placement.md)). A malformed extension is reported as a structural error and is not activated, keeping the agent surface to conforming extensions only.

### 3.7 Database schemas & tables

Not applicable. This package holds no database; its only persistence-adjacent state is the filesystem content it reads (an installed template's `.frontx/ai/` bundle and the CLI's `.frontx/provenance.json`) and the content manifest it validates, none of which it owns or writes.

## 4. Additional context

This package is dual-natured in a way most ecosystem packages are not: it is simultaneously a TypeScript library (manifest validation, session resolution, extension discovery, upgrade enrichment) and a content bundle (`SKILL.md`, `AGENTS.md`, `guidelines/`) declared in the JSON manifest and installed by the `frontx` CLI. Both halves live in the one package directory; the package is private and is not published to npm on its own, and the published `@gears-frontx/cli` bundles it at build time ([AI Tooling Framework Packaging](ADR/0001-ai-tooling-framework-packaging.md)).

The package's most consequential architectural property may be what it does not do: it holds no intra-ecosystem package dependency at all, verified both by inspection of its package manifest and by a package-local guard test that fails the build if any source file names the CLI package in an import specifier. Every relationship this package has with the rest of the ecosystem is either a public command surface it invokes or a filesystem location another component has already written.

## 5. Traceability

- **Features**: [features/](./features/)
- **Root chain**: [PRD](../../../architecture/PRD.md), [DESIGN](../../../architecture/DESIGN.md), [DECOMPOSITION](../../../architecture/DECOMPOSITION.md)

This package's requirements are owned by its own [PRD](./PRD.md), per the 3-layer model: each member explains its own reqs, and the root PRD describes the layers and the requirements binding every member equally. The design elements that moved here from the root DESIGN under the artifact-federation refactoring keep their identifiers unchanged, so citations from the root DECOMPOSITION and this package's FEATUREs resolve as before.
