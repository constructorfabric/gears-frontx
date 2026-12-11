---
type: DESIGN
system: frontx-cli
status: draft
description: Technical design of the template lifecycle CLI (@gears-frontx/cli) — runtime template resolution, pre-publish validation, assembly with conflict checking, provenance recording, and change-set upgrades.
---

# Technical Design — Template Lifecycle CLI

- [ ] `p3` - **ID**: `cpt-frontx-cli-design-template-lifecycle-cli`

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

The CLI (`@gears-frontx/cli`) is the ecosystem's only place where a template's lifecycle happens, and it is deliberately built to know nothing about any specific template. It bundles zero template content: every template it installs, applies, or upgrades is resolved at runtime from an external source by a versioned reference, through exactly one shared resolver that every command reuses rather than reimplements. What a template is, allowed to be, and permitted to own is entirely declared — a template's manifest states its identity, its version, and the ownership boundaries it claims, and the CLI reads those declarations generically instead of special-casing any template's shape.

Because independently authored templates share one repository, the CLI treats every multi-template operation as something that must be checked before it is trusted. A pre-flight conflict check compares declared boundaries and refuses a colliding assembly before a single file is written, never silently merging two templates' claims. The same discipline governs change over time: an applied template's upgrade is computed as a reviewable, approvable change set against that template's own provenance record, applied non-destructively, and left reversible — never a silent, destructive rewrite, and never a whole-repository operation forced on templates that were not asked to move. The result is a command surface that stays decoupled from the content it scaffolds while making every mutation of template content in a repository something a developer can see, approve, and undo.

The CLI also installs the ecosystem's AI tooling content into a project. That content is not a template: it is the FrontX-owned base content of the AI tooling package, which the published CLI bundles at build time, so a creator who has only the `frontx` CLI receives it. The CLI copies it to `.frontx/base/`, generates the files each supported coding tool reads, and records exactly what it wrote, so a later template application can tell the CLI's own files from template content without guessing.

### 1.2 Architecture Drivers

#### Functional Drivers

| Requirement | Design Response |
|-------------|------------------|
| `cpt-frontx-fr-cli-template-install` | `cpt-frontx-component-cli-template-resolver` resolves a versioned source-spec against the source registry and materializes the fetched template as tracked, addressable content in the local inventory, with zero template content bundled in the CLI distribution. |
| `cpt-frontx-fr-cli-template-list` | The template resolver reads the tracked inventory index and reports each installed template's identity and pinned version without touching the source registry. The machine-readable listing also carries each entry's registering source, absent for a direct install, and its registration date (`cpt-frontx-cli-interface-inventory-commands`). |
| `cpt-frontx-fr-cli-template-uninstall` | The template resolver removes an entry from the inventory index and its stored content through the delete capability of the two inventory ports, reads and writes no repository, errors on an unknown identity, and names installed templates that reference the removed one while proceeding (`cpt-frontx-cli-interface-inventory-commands`). |
| `cpt-frontx-fr-cli-source-add` | The template resolver records a source registration keyed by `host:owner/repo`; registering an already-registered repository updates its ref and says so (`cpt-frontx-cli-interface-source-commands`). |
| `cpt-frontx-fr-cli-source-list` | The template resolver reads the source registrations from the inventory and reports them in a human-readable and a machine-readable form (`cpt-frontx-cli-interface-source-commands`). |
| `cpt-frontx-fr-cli-source-refresh` | The template resolver resolves the source's ref to a commit, registers each manifest-carrying directory at that commit through the one resolution path, skips and reports what it must not replace, and does nothing when the commit is unchanged and every template found at it is in the inventory (`cpt-frontx-cli-seq-source-refresh`). |
| `cpt-frontx-fr-cli-source-remove` | The template resolver de-registers the source, keeps and lists its templates, and uninstalls those the source registered and no other only when asked (`cpt-frontx-cli-interface-source-commands`). |
| `cpt-frontx-fr-cli-template-update-local` | The template resolver re-fetches a named entry by its recorded source-spec and replaces its materialized content in the inventory store only, leaving every scaffolded project untouched. |
| `cpt-frontx-fr-cli-template-validate-prepublish` | `cpt-frontx-component-cli-prepublish-validator` checks a candidate template's manifest and content against the manifest contract before publication, including that declared ownership boundaries are well-formed and self-contained and that root rules files are not declared (`cpt-frontx-contract-template-manifest`). |
| `cpt-frontx-fr-cli-ai-content-install` | `cpt-frontx-component-cli-ai-content-installer` copies the bundled AI tooling content to `.frontx/base/`, generates the files for the six supported coding tools (windsurf, cursor, claude, copilot, openai, opencode) or for one named tool, records the installed version, every file and block written and the digest each user-editable file is compared against, and refreshes the installation when run again, leaving an edited user-editable file alone and reporting it (`cpt-frontx-usecase-install-ai-tooling-content`); the installer keeps the bundle list of applied templates in its block in the project's root `AGENTS.md`, and the template-manifest contract (`cpt-frontx-contract-template-manifest`) reserves those files from template declaration. |
| `cpt-frontx-fr-cli-seed-repository` | `cpt-frontx-component-cli-assembler` applies a resolved template set to an empty target through the one uniform apply path, staging content before any write. |
| `cpt-frontx-fr-cli-add-template-to-repository` | The assembler drives the same uniform apply path against a repository that already holds applied templates, checking the new template's declared boundaries against those already occupied before writing its contribution. |
| `cpt-frontx-fr-cli-template-boundary-declaration` | The assembler and the conflict checker read a template's declared ownership boundaries — exclusive subtrees and shared-file regions with their merge strategy — from the manifest the resolver and the validator already read generically. |
| `cpt-frontx-fr-cli-assembly-conflict-prevention` | `cpt-frontx-component-cli-conflict-checker` runs a pre-flight intersection check over the staged assembly and refuses the whole assembly before any write when two templates claim the same ground, reporting the contesting templates and the contested ground. |
| `cpt-frontx-fr-cli-composed-template-resolution` | The assembler resolves a preset's referenced templates transitively into the set to apply in one operation, and `cpt-frontx-component-cli-provenance-recorder` writes one provenance record per applied template rather than a single whole-repository origin. |
| `cpt-frontx-fr-cli-project-upgrade-changeset` | `cpt-frontx-component-cli-change-set-engine` computes a version-transition diff for one applied template against that template's own provenance record, scoped to the boundary the target version declares, and applies it non-destructively and reversibly without touching the other applied templates. |
| `cpt-frontx-fr-cli-upgrade-review-approval` | The change-set engine presents the computed change set for explicit developer review and writes nothing to the repository until it is approved. |
| `cpt-frontx-fr-versioned-platform-evolution` | The CLI publishes on its own semver line under the ecosystem's per-concern independent versioning policy, so a breaking change to its command surface is bounded to its own major version rather than forcing a lockstep release of any other artifact. |
| `cpt-frontx-fr-no-architectural-ceiling` | The CLI imposes no structural cap on how many templates a repository composes or how many are tracked in the local inventory; growth is governed by performance thresholds, not by the resolver, assembler, or provenance mechanisms. |

#### NFR Allocation

| NFR ID | NFR Summary | Allocated To | Design Response | Verification Approach |
|--------|-------------|--------------|-----------------|-----------------------|
| `cpt-frontx-nfr-evolvability` | Versioned releases without lockstep upgrades | `cpt-frontx-component-cli-change-set-engine` | The single authoritative change-set engine applies a template-version transition as a reviewed, approvable, non-destructive and reversible change set computed against that applied template's own provenance record, so each applied template in a repository adopts a newer version on its own cadence without a forced, destructive rewrite; for template content the reviewed change equals the applied change (CLI-3). | End-to-end upgrade test asserting the applied template-content file set equals the approved change set, that a declined upgrade writes nothing, and that an applied upgrade is reversible to the pre-upgrade template content. |
| `cpt-frontx-cli-nfr-no-ecosystem-coupling` | One build-time intra-ecosystem edge; no bundled templates | The published package | The CLI declares no runtime dependency of any kind; its one dependency edge is a build-time edge to the AI tooling package, whose content and manifest validator it bundles into its own distribution, and every template is resolved from the source registry by versioned source-spec at runtime rather than bundled into the tool. | The boundary guards (`arch:edges`, `arch:deps`) hold the manifest and import graph to the orchestration layer's rules, allowing the CLI-to-ai-tooling edge and forbidding the reverse; template externalization is asserted by the resolution FEATURE's tests. |

**ADR coverage references:**

- `cpt-frontx-adr-artifact-versioning-and-distribution`
- `cpt-frontx-cli-adr-template-acquisition-and-location`
- `cpt-frontx-cli-adr-source-spec-syntax`
- `cpt-frontx-cli-adr-template-manifest-contract`
- `cpt-frontx-cli-adr-project-provenance-record`
- `cpt-frontx-cli-adr-composed-template-resolution`
- `cpt-frontx-cli-adr-project-upgrade-mechanism`
- `cpt-frontx-adr-contract-schema-ownership`
- `cpt-frontx-cli-adr-cli-internal-decomposition`
- `cpt-frontx-cli-adr-template-classification`
- `cpt-frontx-cli-adr-template-ownership-boundary-declaration`
- `cpt-frontx-cli-adr-assembly-conflict-prevention`
- `cpt-frontx-ai-tooling-adr-ai-tooling-framework-packaging`

### 1.3 Architecture Layers

- [x] `p3` - **ID**: `cpt-frontx-cli-tech-cli-stack`

```mermaid
graph TD
    CLI[CLI — package anchor] --- RES[Template Resolver]
    CLI --- VAL[Pre-Publish Validator]
    CLI --- ASM[Assembler]
    CLI --- CHK[Conflict Checker]
    CLI --- PROV[Provenance Recorder]
    CLI --- ENG[Change-Set & Upgrade Engine]
    CLI --- INST[AI Content Installer]
    VAL -.->|reads manifest, same as| RES
    RES -->|resolved template set| ASM
    ASM -->|stages assembly for| CHK
    ASM -->|invokes at apply| PROV
    ENG -->|reads baseline from| PROV
    PKG[ai-tooling content and manifest validator — bundled at build time] -->|supplies| INST
    ASM -->|applies manifest contract validation of| VAL
    ASM -->|reads install record of, invokes block rewrite of| INST
    ENG -->|invokes block rewrite| INST
    INST -->|reads| PROV
```

| Layer | Responsibility | Technology |
|-------|---------------|------------|
| Public surface | The library entry point and the `frontx` executable bin, dispatching every command to the internal component that owns its behavior | TypeScript, single entry point + declared `bin` |
| Command surface | Argv parsing, command dispatch, usage/help and version output, exit-code mapping | TypeScript, one dispatch path over any template |
| Lifecycle components | Resolution, pre-publish validation, assembly, conflict checking, provenance, change-set & upgrade, AI content installation | TypeScript modules, each a single-responsibility internal component |
| Local persistence | Tracked template inventory (installed entries and source registrations), in-repository provenance records, and the installed AI content with its install record | Filesystem — inventory store, `.frontx/provenance.json` and `.frontx/base/` |

## 2. Principles & Constraints

### 2.1 Design Principles

#### Every Mutation Is Computed, Reviewed, and Reversible

- [x] `p2` - **ID**: `cpt-frontx-cli-principle-reviewed-reversible-mutation`

No component in this package writes a repository file before its gate has passed. The assembler stages every template's contribution and the conflict checker's pass/refuse verdict as values, and stops short of any write until that verdict clears the staged assembly — so scaffolding writes only behind a passed pre-flight check. The change-set engine computes a diff as a value, presents it for explicit approval, and only then applies it — retaining a pre-upgrade snapshot so the mutation can be undone.

This matters because independently authored templates and independently timed upgrades are both operations a developer cannot fully predict from the command line alone. Making "compute, review, then mutate" structural rather than a convention is what lets a refused assembly leave zero files written and a declined upgrade leave the repository byte-for-byte unchanged — the guarantee holds because there is no code path that skips the review step, not because every caller remembers to check first.

#### Template-agnostic tooling

- [x] `p2` - **ID**: `cpt-frontx-principle-template-agnostic-tooling`

The CLI carries no bundled template or solution content. It resolves templates by versioned source-spec at runtime and applies every conforming template through the same lifecycle path.

#### Reviewable, non-destructive lifecycle

- [ ] `p2` - **ID**: `cpt-frontx-principle-reviewable-lifecycle`

CLI repository mutations are computed before they are applied. Scaffolding is gated by conflict checks, and upgrades are represented as reviewable change sets before files are written.

#### Ownership-bounded composition

- [ ] `p2` - **ID**: `cpt-frontx-principle-ownership-bounded-composition`

Every template declares the repository ground it owns. The CLI compares those declarations before materialization so independently authored templates can compose without silent multi-writer conflict.

### 2.2 Constraints

#### CLI-1 — Template independence of the CLI

- [x] `p2` - **ID**: `cpt-frontx-constraint-cli-template-independence`

The CLI (`@gears-frontx/cli`) has zero dependency on any template. It resolves templates by source-spec at runtime and bundles none, so the command surface is fully decoupled from the content it scaffolds.

**ADRs**: [Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md)

#### CLI-2 — One authoritative shared resolver

- [x] `p2` - **ID**: `cpt-frontx-constraint-cli-shared-resolver`

The CLI resolves templates through exactly one resolver, shared across every template application and assembly; no command carries its own divergent resolution path. Acquisition by source-spec and transitive preset reference resolution are owned by the single template-resolver component, so resolution behavior cannot drift by command. CI-enforceable invariant: every application and assembly routes acquisition and preset resolution through the one resolver component and no second resolution implementation exists.

**ADRs**: [Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md), [One Monolithic CLI Component Fuses Six Distinct Lifecycle Responsibilities](ADR/0008-cli-internal-decomposition.md)

#### CLI-3 — Single authoritative change-set engine

- [ ] `p2` - **ID**: `cpt-frontx-constraint-cli-authoritative-change-set`

Every applied-template upgrade is computed and applied by exactly one change-set engine; there is no second path that mutates template content in a repository. For template content, the set of changes a developer reviews and approves is identical to the set the engine applies — the reviewed change equals the applied change — and CLI-4's reversibility holds for the same content. The bundle list in the block of a root rules file is derived content the CLI regenerates from the provenance records, outside the reviewed change set and the pre-upgrade snapshot; the engine invokes the AI content installer to rewrite it when the set of applied templates with a bundle changed. CI-enforceable invariant: an upgrade test asserts the applied template-content file set equals the approved change set, with no template-content mutation reaching the repository outside the engine.

**ADRs**: [The Per-Applied-Template Upgrade Mechanism](ADR/0007-project-upgrade-mechanism.md), [One Monolithic CLI Component Fuses Six Distinct Lifecycle Responsibilities](ADR/0008-cli-internal-decomposition.md)

#### CLI-4 — Non-destructive, reversible upgrade

- [ ] `p2` - **ID**: `cpt-frontx-constraint-cli-non-destructive-upgrade`

An approved upgrade is applied non-destructively and can be reversed; a declined upgrade writes nothing and leaves the repository unchanged. The engine never performs an in-place destructive rewrite that a developer cannot undo. Reversal restores template content; the bundle list is outside the snapshot (CLI-3). CI-enforceable invariant: an end-to-end test asserts a declined upgrade produces no file changes and an applied upgrade is reversible to the pre-upgrade template content.

**ADRs**: [The Per-Applied-Template Upgrade Mechanism](ADR/0007-project-upgrade-mechanism.md)

#### CLI-5 — Declared template ownership boundaries

- [ ] `p2` - **ID**: `cpt-frontx-constraint-cli-boundary-declaration`

Every template declares the boundaries of what it owns in its manifest — the exclusive subtrees it alone creates or modifies, and, for each shared file it writes into, the keys or regions it owns together with the merge by which its contribution combines with others'. Pre-publish validation checks the declaration is well-formed. CI-enforceable invariant: pre-publish validation rejects a template whose ownership-boundary declaration is malformed, and no template writes shared-file content it did not declare a region for.

**ADRs**: [How a Template Declares the Boundaries of What It Owns](ADR/0001-template-ownership-boundary-declaration.md), [Template Manifest as the Published Conformance Contract](ADR/0004-template-manifest-contract.md)

#### CLI-6 — Pre-flight assembly-conflict prevention

- [ ] `p2` - **ID**: `cpt-frontx-constraint-cli-assembly-conflict-prevention`

When one or more templates are applied to a repository, a pre-flight intersection check compares the staged assembly's declared ownership boundaries against each other and against those the repository already records, and refuses the whole assembly before any file is written if two of the compared templates claim intersecting exclusive subtrees - the same subtree, one nested inside the other, or one directory written with and without a trailing slash, all compared by whole path segments - or if an exclusive subtree of one contains, or lies under, a shared file of the other, or a shared file of one is a parent path of a shared file of the other, or if two claim the same shared-file region; conflicting claims are never silently merged. A post-materialization guard verifies each template wrote only within its declared boundary. CI-enforceable invariant: an assembly of two boundary-intersecting templates is refused with zero files written, and a template writing outside its declared boundary is caught by the honesty guard.

**ADRs**: [Detecting and Preventing Conflicting Assembly Before Any Files Are Written](ADR/0010-assembly-conflict-prevention.md), [How a Template Declares the Boundaries of What It Owns](ADR/0001-template-ownership-boundary-declaration.md)

#### CLI-7 — Per-applied-template provenance

- [ ] `p2` - **ID**: `cpt-frontx-constraint-cli-per-template-provenance`

A repository carries one provenance record per applied template, each capturing that template's identity, applied-from version, source-spec, and occupied boundary; there is no single whole-repository origin record. A per-template upgrade reads and updates only the record of the template it upgrades; the AI content installer, which the engine invokes when the set of applied templates with a bundle changed, reads every record and writes none. CI-enforceable invariant: assembling from N templates writes N provenance records, and upgrading one applied template updates only its own record while the others are unchanged.

**ADRs**: [Per-Applied-Template Provenance for Independently Upgradeable Assembly](ADR/0005-project-provenance-record.md)

#### Constraint check for uninstall and template sources

Uninstall and the `source` commands are inventory operations. Each constraint holds as follows.

| Constraint | How it holds |
|------------|--------------|
| CLI-1 | A source is an address the person registers and the CLI stores as inventory state; the CLI bundles no source and no template and depends on none. Every template a refresh registers is fetched at runtime. |
| CLI-2 | Registering a source, refreshing it and registering each member go through the one template resolver; a member is registered by the same resolution path as a direct install, and no command carries a second one. |
| CLI-3 | Uninstall, source registration, refresh and source removal never compute or apply a repository change; the change-set engine stays the only path that mutates template content in a repository. |
| CLI-4 | These operations write nothing into a repository, so no upgrade is affected. A project's upgrade re-resolves its baseline from its own provenance, never from the inventory, so uninstalling a template or removing a source leaves every applied template upgradeable. |
| CLI-5 | A refresh reads each member's manifest through the manifest reading the resolver already has; the declaration of ownership boundaries is unchanged, and a directory without a manifest is ignored without error. |
| CLI-6 | Assembly and its pre-flight conflict check are untouched; a template a refresh registers is checked at apply time like any installed template. |
| CLI-7 | Provenance records are written only at apply time and are never read or written by these operations; the registering source and registration date are inventory fields, not provenance. |

## 3. Technical Architecture

### 3.1 Domain Model

| Entity | Definition | Representation |
|--------|------------|----------------|
| Template | An externally hosted, versioned unit resolved by source-spec at runtime and bundled into no tool; it defines what it produces and declares the boundaries of what it owns, and may reference other templates to be applied together as a preset. | Target — template repository content; reference format owned by [Source-Spec Syntax for Versioned Template References](ADR/0003-source-spec-syntax.md), identity by [Template Manifest as the Published Conformance Contract](ADR/0004-template-manifest-contract.md) |
| TemplateManifest | The descriptor every publishable template exposes in a defined shape — its identity, version, declared ownership boundaries, and referenced templates — produced at pre-publish validation and consumed at install, apply, and assembly. | Manifest file (`frontx-template.json`) — role owned by this DESIGN, decision by [Template Manifest as the Published Conformance Contract](ADR/0004-template-manifest-contract.md), concrete schema owned by [features/template-manifest/FEATURE.md](features/template-manifest/FEATURE.md) |
| OwnershipBoundary | A template's declaration of the ground it owns: the exclusive subtrees it alone writes and, per shared file, the keys or regions it owns with a declared merge; compared across applied templates to detect a conflicting assembly. | Declared in the manifest — role owned by this DESIGN, decision by [How a Template Declares the Boundaries of What It Owns](ADR/0001-template-ownership-boundary-declaration.md), concrete schema owned by [features/template-manifest/FEATURE.md](features/template-manifest/FEATURE.md) |
| Assembly | A repository composed from one or more independently-applied templates, including a preset's transitively-referenced templates, whose declared boundaries are checked for intersection before any files are written. | Materialized repository content; assembled per [Multi-Template Assembly and Preset Reference Resolution](ADR/0006-composed-template-resolution.md) and [Detecting and Preventing Conflicting Assembly Before Any Files Are Written](ADR/0010-assembly-conflict-prevention.md) |
| TemplateSource | A repository at a ref, written `host:owner/repo@ref`, registered in the local inventory, with the last commit its ref resolved to and the identities of the members found at that commit. Identified by `host:owner/repo`; one ref at a time; a tag or a commit is a valid ref. | Source registration held in the local inventory beside installed entries — role owned by this DESIGN, decision by [Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md), reference form by [Source-Spec Syntax for Versioned Template References](ADR/0003-source-spec-syntax.md), concrete schema owned by [features/template-sources/FEATURE.md](features/template-sources/FEATURE.md) |
| InstalledEntry | A template held in the local inventory: its identity, the address and ref it was registered from, its stored content, the source that registered it (none for a direct install or a locally updated entry) and its registration date. | Inventory index entry plus stored content — role owned by this DESIGN, decision by [Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md), concrete schema owned by [features/template-resolution/FEATURE.md](features/template-resolution/FEATURE.md) |
| ProjectProvenance | The set of records written into a repository — one per applied template — each capturing that template's identity, applied-from version, source-spec, and occupied boundary (its declared ownership boundary, exclusive subtrees and shared-file regions, as recorded at apply time), so a later per-template upgrade can determine what to apply. | In-repository provenance records, one per applied template, at `.frontx/provenance.json` — role owned by this DESIGN, decision by [Per-Applied-Template Provenance for Independently Upgradeable Assembly](ADR/0005-project-provenance-record.md), concrete schema owned by [features/composed-provenance/FEATURE.md](features/composed-provenance/FEATURE.md) |
| AIContentInstall | The AI tooling content the CLI has installed into one project: the copy under `.frontx/base/`, the per-tool files and marked blocks generated from it, and the install record that holds the installed version, the list of every file and block written and the digest each user-editable file is compared against to tell whether it was edited. The record is the only identification of CLI-written files; nothing is identified by pattern. | `.frontx/base/` and the per-tool files in the project — role owned by this DESIGN; the record's layout and the install behaviour are owned by `cpt-frontx-feature-ai-content-install` |

**Relationships**:

- Template → TemplateManifest: declares its published shape, ownership boundaries, and referenced templates through a manifest.
- TemplateManifest → OwnershipBoundary: the manifest carries the template's ownership-boundary declaration.
- Template → Template: a preset references other templates to be applied together, resolved transitively.
- Assembly → Template: a repository is assembled from one or more applied templates, including a preset's referenced templates.
- Assembly → OwnershipBoundary: the applied templates' declared boundaries are compared pairwise before any write.
- ProjectProvenance → Template: each provenance record names the template and applied-from version of one applied template.
- TemplateSource → InstalledEntry: a source registers the entries a refresh adds; each entry records its registering source, and a direct install records none.
- InstalledEntry → Template: an entry holds one installed template; it is independent of any project that applied the template.
- AIContentInstall → Assembly: the files an install record lists are not template content; the seed and add guards read the record and never treat a listed file as a template's or as a conflict. Root rules files are reserved by the template-manifest contract. The assembler invokes the AI content installer to rewrite the bundle list when the set of applied templates with a bundle changed.

### 3.2 Component Model

#### CLI

- [ ] `p2` - **ID**: `cpt-frontx-component-cli`

Concrete artifact: `@gears-frontx/cli`.

##### Why this component exists

Project Developers and the AI agents acting for them need to drive the full template and repository lifecycle — acquiring templates, applying them to seed or extend a repository, resolving presets, checking assembly for conflicts, recording per-applied-template provenance, and upgrading each applied template — from a single, predictable command surface that is decoupled from the templates it operates on. This component is the package-level anchor for `@gears-frontx/cli`: it owns the command surface, organized by lifecycle capability, and delegates each concern to one internal component, so the package reads as a set of single-responsibility parts rather than one fused unit ([One Monolithic CLI Component Fuses Six Distinct Lifecycle Responsibilities](ADR/0008-cli-internal-decomposition.md)).

##### Responsibility scope

- Owns the command surface, organized by lifecycle capability — install / list / update / uninstall / validate a template; add / list / refresh / remove a template source; apply a template to seed a repository; add a template into an existing repository; assemble with a pre-flight conflict check; upgrade an applied template; install and refresh the AI tooling content in a project — dispatching each command to the owning internal component through one uniform mechanism that operates over any template ([Whether the Platform Classifies Templates or Applies Any Template Uniformly](ADR/0009-template-classification.md)).
- Composes the internal components — template resolver, pre-publish validator, assembler, conflict checker, provenance recorder, change-set-&-upgrade engine, and AI content installer — into the lifecycle the command surface exposes.
- Holds the package's template-independence guarantee: it resolves templates by versioned source-spec at runtime and bundles none (CLI-1).

##### Responsibility boundaries

- Owns no lifecycle mechanism directly; acquisition, validation, assembly, conflict checking, provenance, and upgrade are each owned by the corresponding internal component below.
- The command surface operates identically over any template through one uniform mechanism ([Whether the Platform Classifies Templates or Applies Any Template Uniformly](ADR/0009-template-classification.md)).
- Does not own the runtime mechanisms an assembled application uses (registration, type validation, communication) — those belong to the published libraries.
- Does not own AI-driven orchestration of upgrades; that is layered above the change-set engine by the AI tooling package's upgrade-orchestration component and not duplicated here.

##### Related components (by ID)

- `cpt-frontx-component-cli-template-resolver` — composes (delegates template acquisition and preset resolution to).
- `cpt-frontx-component-cli-prepublish-validator` — composes (delegates pre-publish structure and boundary validation to).
- `cpt-frontx-component-cli-assembler` — composes (delegates multi-template assembly and materialization to).
- `cpt-frontx-component-cli-conflict-checker` — composes (delegates pre-flight conflict checking and the boundary-honesty guard to).
- `cpt-frontx-component-cli-provenance-recorder` — composes (delegates per-applied-template provenance write/read to).
- `cpt-frontx-component-cli-change-set-engine` — composes (delegates per-applied-template upgrade computation and application to).
- `cpt-frontx-component-cli-ai-content-installer` — composes (delegates AI content installation and refresh to).
- One intra-ecosystem package dependency: the build-time edge to `@gears-frontx/ai-tooling`, whose content and manifest validator it bundles. It operates on external templates that target the published libraries, with no compile-time coupling to any of them.

#### CLI Template Resolver

- [x] `p2` - **ID**: `cpt-frontx-component-cli-template-resolver`

Internal component of `@gears-frontx/cli`.

##### Why this component exists — CLI Template Resolver

The CLI owns no template, so a single component must turn a versioned source-spec into resolved template content and resolve a preset's referenced templates transitively. Concentrating all resolution in one component is what lets every template application and assembly share one authoritative resolution path rather than each command carrying its own (CLI-2).

##### Responsibility scope — CLI Template Resolver

- Owns template acquisition by versioned source-spec (install), local listing of installed templates, local update of the installed template store without touching any repository, and removal of an installed template from it ([Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md), [Source-Spec Syntax for Versioned Template References](ADR/0003-source-spec-syntax.md)).
- Owns the registered template sources: registering, listing, refreshing and removing them, and discovering a source's templates by manifest presence, all as local inventory state ([Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md)).
- Owns transitive preset reference resolution, resolving the referenced templates a preset declares into the set to apply in one operation, with cycle detection ([Multi-Template Assembly and Preset Reference Resolution](ADR/0006-composed-template-resolution.md)).
- Reads the template manifest role to learn a template's identity, declared ownership boundaries, and referenced templates.

##### Responsibility boundaries — CLI Template Resolver

- Bundles no template (CLI-1); is the one shared resolver across every application and assembly (CLI-2).
- Resolves any template through the same path ([Whether the Platform Classifies Templates or Applies Any Template Uniformly](ADR/0009-template-classification.md)).
- Does not materialize files into a repository (assembler), check boundaries for conflict (conflict checker), record provenance (provenance recorder), validate a candidate template for publication (pre-publish validator), or apply upgrades (change-set engine).

##### Related components (by ID) — CLI Template Resolver

- `cpt-frontx-component-cli` — internal component of (composed by).
- `cpt-frontx-component-cli-assembler` — provides the resolved set of templates to.
- `cpt-frontx-component-cli-prepublish-validator` — shares template-manifest reading with.

#### CLI Pre-Publish Validator

- [x] `p2` - **ID**: `cpt-frontx-component-cli-prepublish-validator`

Internal component of `@gears-frontx/cli`.

##### Why this component exists — CLI Pre-Publish Validator

A template must be checked against the manifest publication contract before it is published, so a structurally malformed template is caught by its author rather than by a consumer. This component is that pre-publish conformance check.

##### Responsibility scope — CLI Pre-Publish Validator

- Owns pre-publish template-structure validation against the template-manifest contract (`cpt-frontx-contract-template-manifest`), including that the template's declared ownership boundaries are well-formed, that the content those boundaries own is self-contained (no detected reference in registered, structurally parsed carriers resolving outside the template root), and that the manifest respects the contract's reservation of root rules files, producing a structural pass/fail conformance result ([Template Manifest as the Published Conformance Contract](ADR/0004-template-manifest-contract.md), [How a Template Declares the Boundaries of What It Owns](ADR/0001-template-ownership-boundary-declaration.md)).

##### Responsibility boundaries — CLI Pre-Publish Validator

- Reads the manifest contract role only; the concrete manifest schema it checks against is owned by `cpt-frontx-feature-template-manifest`, per [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md).
- Does not acquire, resolve, assemble, or upgrade.

##### Related components (by ID) — CLI Pre-Publish Validator

- `cpt-frontx-component-cli` — internal component of (composed by).
- `cpt-frontx-component-cli-template-resolver` — shares template-manifest reading with.
- `cpt-frontx-component-cli-assembler` — has its manifest contract validation applied by, at seed and add.

#### CLI Assembler

- [ ] `p2` - **ID**: `cpt-frontx-component-cli-assembler`

Internal component of `@gears-frontx/cli`.

##### Why this component exists — CLI Assembler

The resolved set of templates must be materialized into a repository on disk — whether seeding a new repository or extending an existing one — assembling one or more templates, including a preset's referenced templates, in a single operation.

##### Responsibility scope — CLI Assembler

- Owns assembly and materialization of the resolved template set into a repository, seeding a new repository (`cpt-frontx-fr-cli-seed-repository`) or adding into an existing one (`cpt-frontx-fr-cli-add-template-to-repository`), composing a preset's referenced templates in one operation ([Multi-Template Assembly and Preset Reference Resolution](ADR/0006-composed-template-resolution.md), [Whether the Platform Classifies Templates or Applies Any Template Uniformly](ADR/0009-template-classification.md)).
- Stages the assembly's intended writes for the conflict checker and, only after the check passes, materializes them and composes any shared files per their declared merges.
- Triggers per-applied-template provenance recording as the last write of template content, before the bundle-list rewrite that follows it.
- Reads the install record of the AI content installer at the seed and add guards. The seed guard treats exactly the files the record lists as non-content, identified from the record and never by pattern, so a project holding only installed AI content is still an empty target; seed refuses a template that declares a path the record lists, naming the path in the refusal. The add guard, which probes each path the assembly owns rather than holding a set of non-content entries, reads the same record and applies the same rule.
- Applies the pre-publish validator's manifest contract validation, including its reservation of root rules files, to every template in the resolved set at seed and add.
- Invokes the AI content installer to rewrite the bundle list when the set of applied templates with a bundle changed; it writes no root rules file itself.

##### Responsibility boundaries — CLI Assembler

- Does not acquire or resolve templates (template resolver) and does not own the provenance records' shape or write logic (provenance recorder).
- Does not decide whether an assembly conflicts (conflict checker); it writes nothing until the pre-flight check passes.
- Does not apply upgrades to an already-applied template (change-set engine).

##### Related components (by ID) — CLI Assembler

- `cpt-frontx-component-cli` — internal component of (composed by).
- `cpt-frontx-component-cli-template-resolver` — consumes the resolved template set from.
- `cpt-frontx-component-cli-prepublish-validator` — applies the manifest contract validation of, at seed and add.
- `cpt-frontx-component-cli-conflict-checker` — submits the staged assembly to before writing.
- `cpt-frontx-component-cli-provenance-recorder` — invokes to record each applied template's origin at apply time.
- `cpt-frontx-component-cli-ai-content-installer` — reads the install record of, at the seed and add guards; invokes after a seed or add, to rewrite the block's bundle list.

#### CLI Conflict Checker

- [ ] `p2` - **ID**: `cpt-frontx-component-cli-conflict-checker`

Internal component of `@gears-frontx/cli`.

##### Why this component exists — CLI Conflict Checker

Independently-authored templates write into one repository, so two can claim the same ground. This component detects a conflicting assembly before any file is written and prevents it, so a repository is never corrupted or silently clobbered by two templates fighting over the same ground.

##### Responsibility scope — CLI Conflict Checker

- Owns the pre-flight intersection check over the staged assembly: it compares the declared ownership boundaries of every pair of applied templates with a staged claim on at least one side - the incoming assembly is judged against the recorded state, not the recorded boundaries against each other - and refuses the whole assembly before any write if two claim intersecting exclusive subtrees - compared by whole path segments, so a nested claim and a trailing-slash respelling both intersect while a shared string prefix does not - or if an exclusive subtree of one contains, or lies under, a shared file of the other, or a shared file of one is a parent path of a shared file of the other, or if two claim the same shared-file region without a compatible declared merge, reporting the contesting templates and the contested ground and never silently merging ([Detecting and Preventing Conflicting Assembly Before Any Files Are Written](ADR/0010-assembly-conflict-prevention.md), [How a Template Declares the Boundaries of What It Owns](ADR/0001-template-ownership-boundary-declaration.md)).
- Owns the post-materialization boundary-honesty guard that verifies each template wrote only within its declared boundary (CLI-6).

##### Responsibility boundaries — CLI Conflict Checker

- Reads the declared ownership boundaries from the manifest role only; the concrete boundary schema is owned by `cpt-frontx-feature-template-manifest`, per [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md).
- Does not resolve or acquire templates (template resolver) and does not itself write files (assembler); it renders a pass/refuse verdict.

##### Related components (by ID) — CLI Conflict Checker

- `cpt-frontx-component-cli` — internal component of (composed by).
- `cpt-frontx-component-cli-assembler` — checks the staged assembly for, and gates the write of.

#### CLI Provenance Recorder

- [ ] `p2` - **ID**: `cpt-frontx-component-cli-provenance-recorder`

Internal component of `@gears-frontx/cli`.

##### Why this component exists — CLI Provenance Recorder

A per-template upgrade needs a self-contained origin baseline that travels with the repository; each applied template must record which template and version it was applied from, and its upgrade must read that record to establish its diff baseline.

##### Responsibility scope — CLI Provenance Recorder

- Owns writing one in-repository provenance record per applied template (`cpt-frontx-contract-project-provenance`) at apply time and reading and updating the matching record at that template's upgrade time as the diff baseline, while the AI content installer reads all records to generate the bundle list ([Per-Applied-Template Provenance for Independently Upgradeable Assembly](ADR/0005-project-provenance-record.md)).

##### Responsibility boundaries — CLI Provenance Recorder

- Owns the provenance records' role and their write-at-apply / read-and-update-at-upgrade lifecycle placement, one record per applied template with no single whole-repository origin (CLI-7); the concrete record schema and storage are owned by `cpt-frontx-feature-composed-provenance`, per [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md).
- Does not compute or apply the upgrade diff (change-set engine) and does not resolve or assemble templates.

##### Related components (by ID) — CLI Provenance Recorder

- `cpt-frontx-component-cli` — internal component of (composed by).
- `cpt-frontx-component-cli-assembler` — invoked by at apply time to record each applied template's origin.
- `cpt-frontx-component-cli-change-set-engine` — supplies the matching origin baseline to.
- `cpt-frontx-component-cli-ai-content-installer` — has its records read by, to generate the block's bundle list.

#### CLI Change-Set & Upgrade Engine

- [ ] `p2` - **ID**: `cpt-frontx-component-cli-change-set-engine`

Internal component of `@gears-frontx/cli`.

##### Why this component exists — CLI Change-Set & Upgrade Engine

Upgrading an applied template to a newer version must be reviewable and safe rather than a silent, destructive rewrite, and must leave the other applied templates untouched. This component is the single authoritative engine that, for one applied template, computes a change set against that template's provenance record, gates it behind explicit review and approval, and applies it non-destructively — the mechanism the AI Tooling Framework orchestrates rather than reimplements.

##### Responsibility scope — CLI Change-Set & Upgrade Engine

- Owns computing the change set for one applied template's version transition against that template's recorded provenance baseline, gating application behind explicit review and approval, and applying the approved set non-destructively and reversibly within that template's boundary, leaving the other applied templates unchanged ([The Per-Applied-Template Upgrade Mechanism](ADR/0007-project-upgrade-mechanism.md)).
- Is the one authoritative change-set engine in the ecosystem; for template content the reviewed change equals the applied change (CLI-3, CLI-4).
- Invokes the AI content installer after an applied upgrade and after a rollback, when the set of applied templates with a bundle changed (CLI-3).

##### Responsibility boundaries — CLI Change-Set & Upgrade Engine

- Reads the provenance baseline from the provenance recorder; does not itself resolve or acquire templates (template resolver).
- Contains no AI workflow logic; AI-driven review, change-impact, and downstream-effect analysis are layered above it by the AI tooling package's upgrade-orchestration component, which orchestrates and does not reimplement this engine (AIT-3).

##### Related components (by ID) — CLI Change-Set & Upgrade Engine

- `cpt-frontx-component-cli` — internal component of (composed by).
- `cpt-frontx-component-cli-provenance-recorder` — reads the origin baseline from.
- `cpt-frontx-component-cli-ai-content-installer` — invokes after an applied upgrade or a rollback, to rewrite the block's bundle list.
- `cpt-frontx-component-ai-upgrade-orchestration` — orchestrated by (for AI-driven upgrades).

#### CLI AI Content Installer

- [ ] `p2` - **ID**: `cpt-frontx-component-cli-ai-content-installer`

Internal component of `@gears-frontx/cli`.

##### Why this component exists — CLI AI Content Installer

A creator who has only the `frontx` CLI must receive the ecosystem's AI tooling in the coding tool they use, and must be able to refresh it with the same command, with no other tool installed (`cpt-frontx-fr-cli-ai-content-install`). The AI tooling package supplies the content and the manifest that declares it; something in the CLI must put that content into a project and into each tool's files. This component is that installer.

##### Responsibility scope — CLI AI Content Installer

- Owns `frontx init [dir] [--tool <key>]`: copying the bundled content to `.frontx/base/`, mirroring the content package layout; generating, for each of the six supported coding tools (windsurf, cursor, claude, copilot, openai, opencode) or for the one named, a pointer named `frontx-<skill>` in the tool's skills folder; and writing, on every run whatever tool is named, one marked block (owner `agents`) in the project's root `AGENTS.md`, which all six tools read, Claude Code included, that points at `.frontx/base/AGENTS.md` and lists, by its `.frontx/ai/<template-identity>/` path, the bundle of each applied template that has one; it rewrites only the text between its markers on a refresh, and every byte outside the markers stays the person's. It writes no `CLAUDE.md`: a project's own `CLAUDE.md` takes precedence over `AGENTS.md` for Claude Code, so when the project root holds one that does not import `AGENTS.md`, the installer leaves it untouched and reports a hint to add the line `@AGENTS.md` to it.
- Owns the text of that block, including the bundle list, which it generates from the CLI's own provenance records of the applied templates; templates contribute no text to a root rules file. A template has a bundle when the occupied boundary recorded in its provenance record holds an exclusive subtree equal to `.frontx/ai/<template-identity>/`, compared by whole path segments, with no probe of the disk. The list is written when `frontx init` writes the block. The assembler invokes the rewrite after a seed or add, and the change-set engine after an applied upgrade and after a rollback, each time after the provenance records are written, when the set of applied templates with a bundle changed, and only in `AGENTS.md` when the install record lists its block. A project with no applied template has a block holding only the pointer at the installed rules.
- When `AGENTS.md` is missing, its markers are missing or malformed, or its write fails, the installer leaves that file unchanged and names it in a warning; the seed, add, upgrade or rollback that invoked it stands and reports success with the warning, and the next `frontx init` restores the block and its list.
- Owns the install record: the installed version, every file and block written, and the digest each user-editable file is compared against. A refresh updates an unedited file, takes as its own a file holding the bundled bytes, leaves an edited file alone, reports it and keeps it listed, and reports a version difference.
- Owns `.frontx/base/` as CLI-owned ground inside the reserved `.frontx/` namespace: a template may not declare a path under it, and a template declaring any path the install record lists is refused with that path named. Root rules files are reserved by the template-manifest contract. A template's guidance for agents travels only in its own `.frontx/ai/<template-identity>/` bundle, outside `.frontx/base/`.
- Reads and validates the content manifest through the manifest validator imported from the AI tooling package (`cpt-frontx-ai-tooling-contract-content-installation`). It writes no ignore rules; `.frontx/base/` and the per-tool files are committed with the project.

##### Responsibility boundaries — CLI AI Content Installer

- Bundles the content at build time and keeps the CLI free of runtime dependencies; owns neither the content nor the manifest schema, which belong to the AI tooling package (`cpt-frontx-feature-ai-content-packaging`).
- Applies no template and writes no provenance; the install record is separate from the provenance records, which the installer only reads. The assembler reads the install record at the seed and add guards to tell the CLI's own files from template content.
- The install record's layout and the command's concrete behaviour are owned by `cpt-frontx-feature-ai-content-install`, per [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md).

##### Related components (by ID) — CLI AI Content Installer

- `cpt-frontx-component-cli` — internal component of (composed by).
- `cpt-frontx-component-cli-assembler` — supplies the install record to, so that seed and add treat exactly the recorded files as non-content; invoked by after a seed or add, to rewrite the block's bundle list.
- `cpt-frontx-component-cli-change-set-engine` — invoked by after an applied upgrade or a rollback, to rewrite the block's bundle list.
- `cpt-frontx-component-cli-provenance-recorder` — reads the provenance records written by, to generate the block's bundle list.
- `cpt-frontx-ai-tooling-component-framework` — installs the content and uses the manifest validator of.

### 3.3 API Contracts

- [x] `p2` - **ID**: `cpt-frontx-cli-interface-package-entry`

- **Contracts**: `cpt-frontx-interface-cli` (the executable command surface this package publishes), `cpt-frontx-contract-source-spec`, `cpt-frontx-contract-template-manifest`, `cpt-frontx-contract-project-provenance`, `cpt-frontx-contract-package-registry-distribution`
- **Technology**: TypeScript library API with declarations, plus a declared `bin` executable entry point built to run standalone
- **Location**: [src/index.ts](../src/index.ts) (library surface); `dist/cli.js` (the `frontx` executable named in `package.json`'s `bin`)

| Public surface | Purpose |
|----------------|---------|
| `installCommand`, `listCommand`, `updateLocalCommand`, `parseSourceSpec`, `resolveToInventory`, `TemplateInventory`, `InventoryIndex`, `InventoryStore` | Template acquisition by versioned source-spec, local inventory listing, and bounded local update through the one shared resolver. |
| `validateCommand`, `validateManifestContract`, `readManifestFromContent`, `validateContentSelfContainment` | Pre-publish structure validation against the manifest contract, including ownership-boundary well-formedness and content self-containment. |
| `seedRepository`, `addTemplate`, `scaffoldComposedProject`, `uniformApply`, `runAssemblyOp`, `materializeAssembly`, `composeSharedFiles` | The one uniform apply path — seeding a repository or adding a template into an existing one — including shared-file region composition from owned regions. |
| `checkAssemblyConflicts`, `resolveComposition` | The pre-flight boundary-intersection check over a staged assembly, and preset (referenced-template) resolution. |
| `writeProvenance`, `PROVENANCE_RELATIVE_PATH`, `provenancePath` | Per-applied-template provenance record write and the record's fixed repository location. |
| `upgradeCommand`, `upgradeChangeSetReviewApproval`, `computeChangeSet`, `applyChangeSet`, `rollbackChangeSet` | The single change-set engine: compute a version-transition diff, gate it behind review and approval, apply it non-destructively, and roll it back; after a rollback, when the set of applied templates with a bundle changed, the AI content installer regenerates the bundle list. |
| `frontx init [dir] [--tool <key>]` and its library counterpart | Installs the AI tooling content into a project and into each supported coding tool, or refreshes it, and records what it wrote; owned by the AI content installer. |
| `frontx` (declared `bin`) | The executable entrypoint that parses `frontx <command> [args]` and dispatches to the library surface above through one uniform mechanism. |

#### Inventory commands

- [x] `p2` - **ID**: `cpt-frontx-cli-interface-inventory-commands`

- **Contracts**: `cpt-frontx-interface-cli`, `cpt-frontx-contract-source-spec`
- **Technology**: `frontx` command surface, dispatched to the template resolver

| Command | Behaviour |
|---------|-----------|
| `frontx list [--json]` | Lists the installed entries. Each machine-readable record carries, beside the entry's identity, ref, source and description, the registering source, absent for a template installed directly, and the registration date. |
| `frontx uninstall <identity>` | Removes the entry and its stored content from the local inventory only; no project is read or written and applied projects are unaffected. An unknown identity is an error. The output names installed templates that reference the removed one, and the uninstall proceeds. |

The record's concrete field names and shapes are owned by `cpt-frontx-feature-template-resolution`, per [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md). The registering source and the registration date are read across the command boundary by the AI tooling package, which reaches the CLI only by running it.

**Ports with a delete capability.** The two ports the inventory depends on each have a delete operation: the content-store port removes a stored template's content, and the index port removes an entry. Uninstall and `source remove --with-templates` use them; no other component deletes inventory state.

#### Source commands

- [x] `p2` - **ID**: `cpt-frontx-cli-interface-source-commands`

- **Contracts**: `cpt-frontx-interface-cli`, `cpt-frontx-contract-source-spec`
- **Technology**: `frontx` command surface, dispatched to the template resolver

| Command | Behaviour |
|---------|-----------|
| `frontx source add <address>` | Registers a source, `host:owner/repo@ref`. A source is identified by `host:owner/repo`; adding a repository that is already registered updates its ref and says so. A tag or commit ref is valid; one ref per repository. It only records the source: it fetches nothing, needs no network, and its output says to run `frontx source refresh`. |
| `frontx source list [--json]` | Shows, for each source, its identity, its ref, and the commit it last resolved to (or that it has never been refreshed); `--json` carries the same three. |
| `frontx source refresh [name] [--json]` | Refreshes a source as in `cpt-frontx-cli-seq-source-refresh`. With no name it refreshes every registered source, one after another, reporting each; with a name it refreshes that source only. A source whose ref cannot be resolved, or that cannot be fetched or scanned at the commit, is reported and left unchanged, the remaining sources are still refreshed, and the command exits non-zero when any source failed. With `--json` the output is one record per refreshed source. `<name>` is the source identity `host:owner/repo`. |
| `frontx source remove <name>` | `<name>` is the source identity `host:owner/repo`. De-registers the source; its templates stay registered and are listed in the output. With `--with-templates` it also uninstalls the templates that source registered and no other. |

No source is required, and `frontx install <spec>` registers a template directly. None of these commands touches a project or a repository.

**The contract to templates.** This package's artifacts own the ecosystem's contract to templates; the three contracts moved here from the root DESIGN with roles unchanged. Per [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md), DESIGN owns each contract's role, the named ADR owns the decision rationale, and — where the contract carries a concrete field-level schema — the named FEATURE owns that schema.

- **Source-spec** (`cpt-frontx-contract-source-spec`): a versioned reference that identifies a template on the source registry, resolved generically without prescribing a fixed syntax at requirement altitude. Stability: compatible across minor and patch versions; breaking changes follow `cpt-frontx-nfr-evolvability`. **ADRs**: [Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md), [Source-Spec Syntax for Versioned Template References](ADR/0003-source-spec-syntax.md).
- **Template manifest** (`cpt-frontx-contract-template-manifest`): the descriptor every template publishes in a defined shape — its identity, version, declared ownership boundaries, and referenced templates — produced when a template is validated for publication (pre-publish validator) and consumed when it is installed, applied, or assembled (template resolver, assembler, conflict checker). A manifest declares neither root rules file, `AGENTS.md` or `CLAUDE.md` at the project root in any letter case, as a shared file or as an exclusive subtree entry that is or contains it; such a declaration fails the contract at `frontx validate`, seed and add, for every template in the resolved set, whether or not `frontx init` has run. Stability: versioned with the platform; non-backward-compatible changes follow `cpt-frontx-nfr-evolvability`. Concrete schema owned by `cpt-frontx-feature-template-manifest`. **ADRs**: [Template Manifest as the Published Conformance Contract](ADR/0004-template-manifest-contract.md), [How a Template Declares the Boundaries of What It Owns](ADR/0001-template-ownership-boundary-declaration.md), [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md).
- **Project provenance** (`cpt-frontx-contract-project-provenance`): the set of records written into a repository (provenance recorder), one per applied template, each capturing that template's identity, applied-from version, source-spec, and occupied boundary so a later per-template upgrade (change-set engine) can determine what to apply; there is no single whole-repository origin. Stability: readable across versions; non-backward-compatible changes follow `cpt-frontx-nfr-evolvability`. Concrete schema owned by `cpt-frontx-feature-composed-provenance`. **ADRs**: [Per-Applied-Template Provenance for Independently Upgradeable Assembly](ADR/0005-project-provenance-record.md), [Concrete Contract Schemas Left Unowned by Circular DESIGN-ADR Deferral](../../../architecture/ADR/0016-contract-schema-ownership.md).

### 3.4 Internal Dependencies

The package declares no runtime dependency in its manifest. Its one intra-ecosystem dependency is a build-time edge to `@gears-frontx/ai-tooling`: the CLI imports that package's manifest validator and manifest file name and bundles its content into the published distribution, so the published CLI stays free of runtime dependencies and carries one version for itself and the content. `@gears-frontx/ai-tooling` holds no edge to the CLI. The CLI otherwise operates on externally resolved template content that targets the published libraries, with no compile-time coupling to them ([Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md), [AI Tooling Framework Packaging](../../ai-tooling/architecture/ADR/0001-ai-tooling-framework-packaging.md)).

**Dependency Rules** (per project conventions):
- No circular dependencies at the design level: the CLI imports the AI tooling package and the AI tooling package never imports the CLI
- No intra-ecosystem package import from this package's source other than `@gears-frontx/ai-tooling`
- No import of any specific template's content

### 3.5 External Dependencies

#### GitHub source registry

| Dependency Module | Interface Used | Purpose |
|-------------------|----------------|---------|
| GitHub source registry (`cpt-frontx-actor-github`) | versioned source-spec fetch | Hosts the templates this package resolves and fetches by versioned source-spec at runtime ([Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md), [Source-Spec Syntax for Versioned Template References](ADR/0003-source-spec-syntax.md)). |

A configured GitHub token is sent as a bearer credential only on a request whose parsed address uses `https` and the host `api.github.com` exactly, whether it fetches content or looks up the commit a ref names; a request to any other host carries no credential (`cpt-frontx-algo-template-resolution-resolve-to-inventory`).

The AI tooling package reaches template sources only by running this package's `frontx source` and `frontx install` commands; this package's ownership of the registry is limited to template resolution.

#### npm package registry

| Dependency Module | Interface Used | Purpose |
|-------------------|----------------|---------|
| npm package registry (`cpt-frontx-actor-package-registry`) | package publish/install | Distributes this package under the ecosystem's per-concern independent versioning policy; consumers install it with their chosen package manager ([Artifact Versioning and Distribution Across the Ecosystem](../../../architecture/ADR/0001-artifact-versioning-and-distribution.md)). |

This dependency is not specific to the CLI: every published ecosystem package is distributed through it as the same channel.

**Dependency Rules** (per project conventions):
- No circular dependencies between components and external systems
- Only the template resolver talks to the source registry; no other internal component fetches from it directly

### 3.6 Interactions & Sequences

#### Upgrade change-set compute, review, and apply

- [x] `p3` - **ID**: `cpt-frontx-cli-seq-upgrade-review-apply`

**Use cases**: `cpt-frontx-usecase-ai-driven-template-upgrade`

**Actors**: `cpt-frontx-actor-project-developer`

```mermaid
sequenceDiagram
    participant Dev as Project Developer
    participant Eng as Change-Set & Upgrade Engine
    participant Prov as Provenance Recorder
    participant Res as Template Resolver
    participant Inst as AI Content Installer
    Dev->>Eng: upgrade <applied template> [--to <version>]
    Eng->>Prov: read provenance record (identity, baseline version, source-spec, boundary)
    Prov-->>Eng: provenance record
    Eng->>Res: resolve baseline version via recorded source-spec
    Res-->>Eng: baseline content
    Eng->>Res: resolve target version via same source-spec
    Res-->>Eng: target content
    Eng->>Eng: diff within the target version's declared boundary; flag local-modification conflicts
    Eng-->>Dev: present reviewable change set
    alt developer approves
        Dev->>Eng: approve
        Eng->>Eng: snapshot pre-upgrade state; apply entries within boundary
        Eng->>Prov: update record to new version
        opt set of applied templates with a bundle changed
            Eng->>Inst: rewrite bundle list
            Inst->>Prov: read provenance records
            Inst->>Inst: rewrite the list in the AGENTS.md block the install record lists
        end
        Eng-->>Dev: applied; rollback retained
    else developer declines
        Dev->>Eng: decline
        Eng-->>Dev: no files written; version unchanged
    end
```

**Description**: The engine never mutates a repository as a side effect of being invoked. It first re-resolves both the recorded baseline and the requested target version through the same shared resolver the rest of the package uses — never from the local inventory, which retains only one version per entry — and computes a diff scoped to the boundary the target version declares, flagging any file the developer has locally modified as a conflict rather than silently overwriting it. Only after the developer approves does it snapshot the pre-upgrade state, apply the approved entries, and update that template's provenance record; a decline leaves the repository byte-for-byte unchanged, and an applied upgrade remains reversible from the retained snapshot. After an applied upgrade and after a rollback, the engine invokes the AI content installer to rewrite the bundle list when the set of applied templates with a bundle changed (CLI-3). The other applied templates' content and records are never touched by this path; the installer only reads their records.

#### Multi-template assembly with pre-flight conflict check

- [ ] `p1` - **ID**: `cpt-frontx-seq-composed-project-scaffold`

**Use cases**: `cpt-frontx-usecase-scaffold-composed-project`

**Actors**: `cpt-frontx-actor-project-developer`, `cpt-frontx-actor-github` (the FrontX CLI, `@gears-frontx/cli`, is the executing system)

```mermaid
sequenceDiagram
    participant Dev as Project Developer
    participant CLI as CLI (@gears-frontx/cli)
    participant GH as GitHub source registry
    participant Chk as Conflict checker
    participant Repo as Repository
    participant Inst as AI Content Installer
    Dev->>CLI: install + apply template(s) / preset (versioned source-spec)
    CLI->>GH: resolve template(s) + a preset's referenced templates by reference
    alt registry reachable and references resolvable
        GH-->>CLI: template content
        CLI->>CLI: resolve preset references transitively (cycle-detected)
        CLI->>Chk: stage assembly; pre-flight intersection check over declared boundaries
        alt boundaries do not intersect
            Chk-->>CLI: no conflict
            CLI->>Repo: materialize assembly (composing co-owned shared files from owned regions), incl. .frontx/ai/ bundles; write one provenance record per applied template
            opt set of applied templates with a bundle changed
                CLI->>Inst: rewrite bundle list
                Inst->>Repo: read provenance records, rewrite the list in the AGENTS.md block the install record lists
            end
            CLI-->>Dev: assembled repository (AI bundles discovered later by the AI tooling package on its own invocation)
        else two templates claim the same ground
            Chk-->>CLI: conflict (contesting templates + contested ground)
            CLI-->>Dev: report and refuse assembly; abort without writing files
        end
    else registry unreachable or reference unresolvable
        GH-->>CLI: error
        CLI-->>Dev: report failure; abort without writing files
    end
```

**Description**: The CLI installs and applies one or more templates by versioned source-spec, resolving a preset's referenced templates transitively in one operation with cycle detection; it stages the whole assembly and runs a pre-flight intersection check comparing the applied templates' declared ownership boundaries before writing anything. Only if no two templates claim the same ground does it materialize the assembly — composing any shared file co-owned by more than one template from each template's disjoint owned regions, located by identity-scoped region markers — write one provenance record per applied template, and write each template's `.frontx/ai/<template-identity>/` extension bundle into the project as owned content, then invoke the AI content installer to rewrite the bundle list when the set of applied templates with a bundle changed ([Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md), [Source-Spec Syntax for Versioned Template References](ADR/0003-source-spec-syntax.md), [Multi-Template Assembly and Preset Reference Resolution](ADR/0006-composed-template-resolution.md), [Detecting and Preventing Conflicting Assembly Before Any Files Are Written](ADR/0010-assembly-conflict-prevention.md), [Per-Applied-Template Provenance for Independently Upgradeable Assembly](ADR/0005-project-provenance-record.md), [How a Template Declares the Boundaries of What It Owns](ADR/0001-template-ownership-boundary-declaration.md)). Activation is out of band: the AI Tooling Framework discovers and activates those bundles on its own invocation by scanning `.frontx/ai/` (§3.4, [Discovery and Activation of Installed-Template AI Extensions](../../ai-tooling/architecture/ADR/0003-extension-discovery-activation.md)), so the CLI sends it no signal; the bundle list in a root rules file is a file the CLI writes, not a signal. The concrete region-addressing and merge-strategy schema is owned by the CLI FEATUREs, not by DESIGN. If the source registry is unreachable, a reference is unresolvable, or the conflict check detects an intersection, the CLI reports the failure and refuses the assembly before writing any files, never silently merging.

#### Source refresh

- [x] `p2` - **ID**: `cpt-frontx-cli-seq-source-refresh`

**Use cases**: `cpt-frontx-usecase-register-template-source`

**Actors**: `cpt-frontx-actor-project-developer`, `cpt-frontx-actor-github`

```mermaid
sequenceDiagram
    participant Dev as Project Developer
    participant Res as Template Resolver
    participant Inv as Local Inventory
    participant GH as GitHub source registry
    Dev->>Res: source refresh [name]
    Res->>Inv: read source registration (repository, ref, last resolved commit, members found at it)
    Res->>GH: resolve ref to a commit
    GH-->>Res: commit
    alt commit equals last resolved commit and every member found at it is in the inventory
        Res-->>Dev: nothing to do
    else commit changed, or a member found at it is missing from the inventory, or the members found at it are unknown
        Res->>GH: fetch source at the commit
        GH-->>Res: source content
        Res->>Res: members = every directory carrying frontx-template.json, except inside node_modules or .git; others ignored
        loop each member
            alt identity already declared by an earlier member in this scan
                Res-->>Dev: skip naming the first member (reported)
            else identity held from a different address, directly or by another source
                Res-->>Dev: skip naming the holder and the uninstall-and-refresh remedy (reported)
            else identity installed directly
                Res-->>Dev: left alone (reported)
            else
                Res->>Inv: register member at the commit, recording the source (replacing an entry this source registered from another member address)
            end
        end
        Res->>Inv: record the commit as last resolved, with the identities of the members found at it
        Res-->>Dev: registered members, skips, and members that left the source (kept, reported)
    end
```

**Description**: With no name, the sequence below runs for every registered source one after another and each is reported; with a name, for that source only. A refresh resolves the source's ref to a commit first. When the commit equals the last resolved one and every template the source's last scan found at that commit has an inventory entry, whoever registered it, it does nothing. Otherwise it fetches the source at that commit and treats every directory carrying `frontx-template.json`, other than those inside a `node_modules` or `.git` directory, as a template of the source; a directory without one is ignored without error. Each member is registered at the commit through the same resolution path as a direct install; a member this source already registered from the same address at that commit is left as it is, and a member whose manifest cannot be read or resolved is skipped and reported with its address, and by its identity when its manifest declares one. An identity already installed from a different address, directly or by another source, is skipped with a reason naming the address that holds it and saying that uninstalling that template and refreshing registers it from this source, and the refresh continues, so the template registered first wins; an identity this source registered from a different member address is a template that moved within the source and is registered from its new address; when two members declare one identity, the first in scan order is registered and each later one is skipped; a directly installed template is left alone and reported; every skip appears in the output and in its machine-readable form. A member that has left the source stays registered and is reported. The refresh records the commit and the identities of the members found at it. The refresh reads and writes only the local inventory ([Template Acquisition and Location](ADR/0002-template-acquisition-and-location.md)).

### 3.7 Database schemas & tables

Not applicable. The package holds no database. Its persistence is entirely file-based: the tracked local template inventory the resolver materializes on disk — the index of installed entries (each recording its registering source and registration date), the stored content per entry, and the source registrations — and the per-applied-template provenance records at `.frontx/provenance.json` in a scaffolded repository — both documented as entities in §3.1. The installed entries take their concrete field-level schema from the template-resolution FEATURE, the source registrations from the template-sources FEATURE, and the provenance records from the composed-provenance FEATURE. The AI content installed under `.frontx/base/` and its install record are file-based too, documented as an entity in §3.1; their layout comes from the AI content install FEATURE.

## 4. Additional context

This package is the largest ecosystem member by component count: its eight internal components — the anchor, six lifecycle internals and the AI content installer — carry the identifiers that the root DECOMPOSITION and this package's own FEATUREs cite. The first sequence stays entirely inside this package's own components; the assembly sequence records the CLI-owned portion of the cross-package flow while leaving AI extension activation to the AI tooling member.

## 5. Traceability

- **Features**: [features/](./features/)
- **Root chain**: [PRD](../../../architecture/PRD.md), [DESIGN](../../../architecture/DESIGN.md), [DECOMPOSITION](../../../architecture/DECOMPOSITION.md)

This package's requirements are owned by its own [PRD](./PRD.md), per the 3-layer model: each member explains its own reqs, and the root PRD describes the layers and the requirements binding every member equally. The design elements that moved here from the root DESIGN under the artifact-federation refactoring keep their identifiers unchanged, so citations from the root DECOMPOSITION and this package's FEATUREs resolve as before.
