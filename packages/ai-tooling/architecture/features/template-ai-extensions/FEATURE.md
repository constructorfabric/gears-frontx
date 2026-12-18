---
description: Specifies the closed-set AI-extension bundle contract for templates and the scan that discovers and activates conforming extensions under explicit precedence.
---

# Feature: Template AI-Extension Contract & Discovery/Activation


<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
  - [1.5 AI-Extension Bundle Convention](#15-ai-extension-bundle-convention)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Bundle, Publish, Install, Discover, and Activate AI Extensions](#bundle-publish-install-discover-and-activate-ai-extensions)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Extension Contract Scan and Activation](#extension-contract-scan-and-activation)
- [4. States (CDSL)](#4-states-cdsl)
  - [AiExtension Lifecycle](#aiextension-lifecycle)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Closed-Set Contract and Generalized Discovery Activation](#closed-set-contract-and-generalized-discovery-activation)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-template-ai-extensions`
## 1. Feature Context

- [x] `p2` - `cpt-frontx-feature-template-ai-extensions`

### 1.1 Overview

Defines the closed-set extension-bundle contract a template's AI bundle conforms to — skills, workflows, guidelines, and reference artifacts as named typed slots — and the generalized scan that discovers conforming installed-template extensions and activates them into the agent-visible capability set under explicit precedence, with no manual wiring; malformed extensions are reported as structural errors and not activated.

### 1.2 Purpose

This feature provides the mechanism by which template-specific AI expertise travels with a template to any project that installs it. It addresses the requirement that templates carry AI bundles conforming to a declared extension contract (`cpt-frontx-fr-ai-template-bundle-extensions`) and that installed-template extensions are discovered and activated without manual configuration (`cpt-frontx-fr-ai-extension-discovery-activation`).

**Requirements**: `cpt-frontx-fr-ai-template-bundle-extensions`, `cpt-frontx-fr-ai-extension-discovery-activation`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-template-developer` | Declares AI extensions under the closed-set contract and publishes the template bundle |
| `cpt-frontx-actor-project-developer` | Installs the template into a project; receives template-specific AI capabilities without manual wiring |

### 1.4 References

- **PRD**: [PRD.md](../../../../../architecture/PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**:
  - `cpt-frontx-feature-template-resolution` (F10) — discovery reads what the CLI materialized: F10 (with `cpt-frontx-feature-cli-scaffolding`) writes each applied template's `.frontx/ai/<template-identity>/` bundle into the scaffolded project; this feature's scan reads every such bundle on the AI Tooling Framework's own invocation. The edge is a filesystem handoff via the project, not a CLI-to-package signal (root DESIGN §3.4).
  - `cpt-frontx-feature-ai-content-packaging` (F15) — bundled extensions activate into the base content's capability set

### 1.5 AI-Extension Bundle Convention

This is the concrete on-disk shape the fs-discovery scan reads. A template author places the bundle at the template's content root; after apply the FrontX CLI materializes that bundle into the scaffolded project (`cpt-frontx-feature-cli-scaffolding`), and the discovery scan reads it from the scaffolded project — the same on-disk shape in both places. It is the schema this FEATURE owns per `cpt-frontx-adr-contract-schema-ownership` (design altitude fixes the contract's existence and closed-set categories in `cpt-frontx-ai-tooling-adr-template-ai-extension-contract`; this section fixes the concrete layout).

**Bundle root**: `.frontx/ai/<template-identity>/` — a per-template, identity-scoped subtree whose `<template-identity>` segment is the applying template's manifest identity. At authoring time it is relative to the template's content root; after apply the FrontX CLI materializes it at the same identity-scoped path under the scaffolded project root, where the discovery scan reads it. Because each applied template owns a distinct `.frontx/ai/<template-identity>/` subtree, any number of co-applied templates' bundles co-locate under `.frontx/ai/` without colliding as assembly content — disjoint id-scoped subtrees never intersect (see **Ownership-boundary declaration** below and root DESIGN §3.4). Same-named-slot precedence across bundles is resolved at activation time by the AI Tooling Framework (below), not by the assembly conflict check.

**Anchor**: `.frontx/ai/<template-identity>/extension.json` - declares the bundle's identity (`id`, non-empty string), a contract version (`contractVersion`), and the declared entry list (`entries: { id, category, path, stage? }[]`), where `category` is one of the closed-set `ExtensionCategory` values and `path` is relative to the bundle root `.frontx/ai/<template-identity>/`. An entry `path` is a non-empty, bundle-relative, slash-separated path: an absolute path, a Windows drive prefix, a backslash, a NUL character, a segment ending in `.` or a space, a `:` in a segment, and an empty, `.` or `..` segment are each a structural error for that entry, which also excludes a leading `./` and a trailing `/`; a path is rejected, never normalized. The on-disk check additionally requires the path to begin with its category's slot subdirectory followed by `/`. The rejection affects that entry only. These checks are lexical: they do not establish containment through symbolic links and do not check reserved device names. A bundle whose anchor is missing, unparseable as JSON, or lacks a non-empty `id` yields a structural error and contributes no entries to discovery. An entry for a `skills` or a `workflows` slot may carry one optional additional field, `stage`, whose value names the point in the base's realization flow at which the base hands the build over to the entry's content before the first unit of a request is realized. `stage` is a closed-set value of `ExtensionStage` (today exactly one value, `before-build`); an entry without `stage` conforms exactly as it does without the field. A `stage` value outside that closed set, a `stage` that is not a string, or a `stage` on a `guidelines` or `reference_artifacts` entry, is a structural error of the same class as a `category` outside the closed set: that entry is rejected and excluded from discovery, and the conforming sibling entries of the same bundle are not affected. The content of an entry that carries a `stage` must be able to tell from its own record in the project that it has already finished, and then return control to the base at once, with the result it returned before, without repeating its work: the base keeps no progress record of its own and hands control to every declared step again on each turn that continues the work. The stage names only when the base hands over; what the step does, when it applies, what kind of unit it precedes, and how it ends are the entry content's own behaviour, which this contract and the base do not restate.

**Ownership-boundary declaration**: a template declares its `.frontx/ai/<template-identity>/` bundle root as an **exclusive subtree** in its manifest ownership boundaries (`cpt-frontx-feature-template-manifest`). Because every template's bundle subtree is scoped to its own identity, the pre-flight conflict check sees only disjoint subtrees and accepts co-located bundles, and the post-materialization boundary-honesty guard treats the bundle as a declared write rather than an undeclared one (`cpt-frontx-feature-cli-scaffolding`, root DESIGN §3.4).

**Slot subdirs** (closed set — a subdirectory of the bundle root `.frontx/ai/<template-identity>/` outside this set is a structural error, "category outside the closed set"):

| Category | Subdir | Required on-disk shape for a declared entry |
|---|---|---|
| `skills` | `skills/` | `path` names a subdirectory under `skills/`; that subdirectory MUST contain `SKILL.md` |
| `workflows` | `workflows/` | `path` names a single Markdown file under `workflows/` |
| `guidelines` | `guidelines/` | `path` names a single Markdown file under `guidelines/` |
| `reference_artifacts` | `reference-artifacts/` | `path` names a single file (any extension) under `reference-artifacts/` |

A declared entry whose on-disk content does not match its slot's required shape (e.g. a `skills` entry whose directory has no `SKILL.md`) is a structural error and is REJECTED - it is excluded from the bundle fed to the discovery scan, alongside entries whose declared `category` is outside the closed set. The optional `stage` field is declarable only on a `skills` or a `workflows` entry, per the **Anchor** paragraph above; anywhere else it is a structural error for that entry.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor (human or external system) and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-bundle-template-ai-extensions`

### Bundle, Publish, Install, Discover, and Activate AI Extensions

- [x] `p1` - **ID**: `cpt-frontx-flow-template-ai-extensions-bundle-publish-discover-activate`

**Realizes**: `cpt-frontx-seq-template-ai-extension-discovery-activation`

**Actors**: `cpt-frontx-actor-template-developer` (bundle + publish leg), `cpt-frontx-actor-project-developer` (install + discover + activate leg)

**Success Scenarios**:
- Template Developer declares conforming AI extensions and publishes the template; Project Developer installs the template; the AI Tooling Framework discovers the bundled extension and activates its capabilities for agents with no manual configuration step.

**Error Scenarios**:
- Template Developer provides an extension entry that names a category outside the closed set; pre-publish validation rejects the declaration and the template is not published.
- Template Developer publishes a template with a malformed extension declaration; on install, the AI Tooling Framework reports a structural error and does not activate the non-conforming entry.

**Steps**:

*Bundle and publish leg — Template Developer*

1. [x] - `p1` - Template Developer declares AI extensions for the template against the closed-set extension contract, providing named typed entries for each category the template bundles (skills, workflows, guidelines, reference artifacts) - `inst-declare-extensions`
2. [x] - `p1` - **IF** any declared entry names a category outside the closed set or omits a required structural element for its slot - `inst-check-contract-shape`
   1. [x] - `p1` - Pre-publish validation reports a structural error identifying the non-conforming entry and the violated constraint - `inst-report-prepublish-error`
   2. [x] - `p1` - **RETURN** validation failure; the template is not published - `inst-return-prepublish-fail`
3. [x] - `p1` - Pre-publish validation confirms all declared extension entries conform to the closed-set contract - `inst-confirm-contract-conformance`
4. [x] - `p1` - Template Developer publishes the template to the source registry with the bundled AI-extension declaration included - `inst-publish-template`

*Install, discover, and activate leg — Project Developer*

5. [x] - `p1` - Project Developer applies the template into the project via the CLI (`cpt-frontx-feature-template-resolution`, `cpt-frontx-feature-cli-scaffolding`), which materializes the template's `.frontx/ai/<template-identity>/` bundle into the scaffolded project as owned content within its declared exclusive subtree — no CLI-to-package signal is sent (root DESIGN §3.4) - `inst-install-template`
6. [x] - `p1` - On its own next invocation the AI Tooling Framework's extension-host component (`cpt-frontx-component-ai-extension-host`, within the package anchor `cpt-frontx-ai-tooling-component-framework`) initiates extension discovery by scanning each `.frontx/ai/<template-identity>/` bundle under the scaffolded project's `.frontx/ai/`, invoking the contract scan algorithm parameterized by the closed-set extension contract - `inst-initiate-discovery`
7. [x] - `p1` - **FOR EACH** named typed slot in the closed-set contract (skills, workflows, guidelines, reference artifacts) - `inst-scan-each-slot`
   1. [x] - `p1` - Scan the installed template's declared extension bundle for entries targeting the current slot - `inst-scan-slot-entries`
   2. [x] - `p1` - **IF** a located entry does not conform structurally to the contract's entry shape - a declared identifier, its slot, and a resolvable path that satisfies the entry-path rule of the bundle convention; the check is slot-generic, and per-slot format enforcement is recorded debt - `inst-check-slot-conformance`
      1. [x] - `p1` - Record a structural error for the non-conforming entry; mark the entry as REJECTED - `inst-record-structural-error`
   3. [x] - `p1` - **ELSE** add the conforming entry to the discovered set for the current slot - `inst-add-to-discovered`
8. [x] - `p1` - **IF** any structural errors were recorded during the scan - `inst-check-errors`
   1. [x] - `p1` - Report all structural errors to the Project Developer; no errored entry is included in activation - `inst-report-errors`
9. [x] - `p1` - Compose the discovered conforming entries with the base content's capabilities under explicit precedence, as computed by `cpt-frontx-algo-template-ai-extensions-contract-scan-activate` - `inst-compose-under-precedence`
10. [x] - `p1` - Activate the composed capability set into the AI agent's visible capability surface with no manual wiring required from the Project Developer - `inst-activate-capabilities`
11. [x] - `p1` - **RETURN** the activated agent-visible capability set, now including the template-specific extensions alongside the base content capabilities - `inst-return-activated`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures that do not interact with actors directly.

### Extension Contract Scan and Activation

- [x] `p2` - **ID**: `cpt-frontx-algo-template-ai-extensions-contract-scan-activate`

**Input**: Installed template's declared AI-extension bundle; closed-set extension contract (skills, workflows, guidelines, reference artifacts as named typed slots); base content's capability set

**Output**: Composed agent-visible capability set and a structural-error list for any non-conforming entries

**Steps**:
1. [x] - `p1` - Load the closed-set extension contract, enumerating all named typed slots: skills, workflows, guidelines, and reference artifacts - `inst-load-contract`
2. [x] - `p1` - Load the installed template's declared AI-extension bundle - `inst-load-bundle`
3. [x] - `p1` - Initialize an empty discovered-extensions map keyed by contract slot - `inst-init-discovered-map`
4. [x] - `p1` - Initialize an empty structural-error list - `inst-init-error-list`
5. [x] - `p1` - **FOR EACH** named typed slot defined by the closed-set contract - `inst-iterate-slots`
   1. [x] - `p1` - Identify all declared entries in the bundle that target the current slot - `inst-identify-slot-entries`
   2. [x] - `p1` - **FOR EACH** identified entry - `inst-validate-each-entry`
      1. [x] - `p1` - Validate the entry's structural shape against the contract's entry requirements - identifier, slot, and resolvable path that satisfies the entry-path rule of the bundle convention; the validation is slot-generic, and enforcing each slot's own file-format shape is recorded debt - `inst-validate-entry-shape`
      2. [x] - `p1` - **IF** the entry is malformed or missing a required structural element - `inst-check-malformed`
         1. [x] - `p1` - Append a structural error to the error list, naming the slot and the offending entry - `inst-append-error`
         2. [x] - `p1` - **SKIP TO** the next entry; do not add to the discovered map - `inst-skip-malformed`
      3. [x] - `p1` - Add the conforming entry to the discovered-extensions map under the current slot - `inst-add-conforming`
6. [x] - `p1` - **IF** the structural-error list is non-empty - `inst-check-error-list`
   1. [x] - `p1` - Surface all structural errors; each errored entry is permanently excluded from the activation set - `inst-surface-errors`
7. [x] - `p1` - Compose the discovered-extensions map with the base content's capability set under the explicit precedence rule (`target`): entries compose per named slot **and entry identifier** - entries with different identifiers coexist within a slot, and a template-contributed entry supersedes the supplied base entry carrying the same identifier. Among template entries sharing slot and identifier the later entry of the scan survives: one scan gives all its template contributions the same caller-supplied `installOrder`, and contributions supplied as base capabilities keep no earlier installation rank. Filesystem discovery sorts the bundles by template identity in code-unit order (plain string comparison, independent of the machine's locale), joins their entries in declaration order and runs one scan, so the surviving entry is the last conforming one of the bundle whose template identity sorts last; the order in which the templates were applied plays no part - `inst-compose-precedence`
8. [x] - `p1` - **RETURN** the composed capability set and the structural-error list - `inst-return-result`

## 4. States (CDSL)

### AiExtension Lifecycle

- [x] `p2` - **ID**: `cpt-frontx-state-template-ai-extensions-extension-lifecycle`

**States**: BUNDLED, DISCOVERED, VALIDATED, ACTIVATED, REJECTED

**Initial State**: BUNDLED

**Transitions**:
1. [x] - `p1` - **FROM** BUNDLED **TO** DISCOVERED **WHEN** the installed template's AI-extension bundle is scanned and an entry is located for a named typed slot in the closed-set contract - `inst-trans-bundled-to-discovered`
2. [x] - `p1` - **FROM** DISCOVERED **TO** VALIDATED **WHEN** the entry's structural shape is confirmed to conform to the required elements for its slot - `inst-trans-discovered-to-validated`
3. [x] - `p1` - **FROM** DISCOVERED **TO** REJECTED **WHEN** the entry's structural shape is malformed or missing a required element for its slot - `inst-trans-discovered-to-rejected`
   1. [x] - `p1` - Report a structural error to the Project Developer identifying the slot and the non-conforming entry - `inst-action-report-rejection`
4. [x] - `p1` - **FROM** VALIDATED **TO** ACTIVATED **WHEN** the entry passes the contract scan — the lifecycle records activation at scan time, before precedence composition, so an entry later superseded during composition still reports ACTIVATED - `inst-trans-validated-to-activated`

## 5. Definitions of Done

### Closed-Set Contract and Generalized Discovery Activation

- [x] `p1` - **ID**: `cpt-frontx-dod-template-ai-extensions-contract-conformance`

The system **MUST** implement the closed-set extension contract (skills, workflows, guidelines, reference artifacts as named typed slots), the generalized scan parameterized by that contract, composition under explicit precedence, structural-error reporting for non-conforming entries, and the BUNDLED → DISCOVERED → VALIDATED → ACTIVATED / REJECTED lifecycle — realizing the sequence `cpt-frontx-seq-template-ai-extension-discovery-activation` as specified in the flow `cpt-frontx-flow-template-ai-extensions-bundle-publish-discover-activate` and the algorithm `cpt-frontx-algo-template-ai-extensions-contract-scan-activate`.

**Implements**:
- `cpt-frontx-flow-template-ai-extensions-bundle-publish-discover-activate`
- `cpt-frontx-algo-template-ai-extensions-contract-scan-activate`
- `cpt-frontx-seq-template-ai-extension-discovery-activation`

**Touches**:
- Entities: AiExtension

## 6. Acceptance Criteria

- [x] A Template Developer can declare AI extensions (skills, workflows, guidelines, reference artifacts) against the closed-set contract and pre-publish validation confirms conformance before the template is published.
- [x] Pre-publish validation rejects a template whose AI-extension declaration names a category outside the closed set or omits a required structural element for a slot, reporting the violation before publication.
- [x] Installing a conforming template in a project makes its declared AI extensions agent-visible with no manual configuration step required in the consuming project.
- [x] The discovery scan is parameterized over the closed-set extension contract: any conforming template's extensions are found by the same scan path regardless of the template's namespace identity.
- [x] When base content capabilities and one or more installed-template extensions contribute entries for the same named slot, the composed result is deterministic and governed by the explicit precedence rule: a template entry supersedes the base entry with the same identifier, and among template entries sharing slot and identifier the one from the bundle whose template identity sorts last survives.
- [x] A malformed extension entry (missing required element, unrecognized category name, a path that is absolute, carries a `.`/`..` or empty segment or a backslash, or on disk lies outside its category's slot subdirectory) is reported as a structural error and is not activated; conforming entries from the same bundle are not affected by the rejection.
- [x] An entry that carries a `stage` value outside the closed set, a non-string or null `stage`, or a `stage` on a slot that cannot take one, is reported as a structural error with its entry id and is not activated, while the conforming sibling entries of the same bundle are; an entry with a conforming `stage` carries that stage through validation and composition unchanged, and an entry without `stage` validates and composes exactly as before the field existed.
- [x] An AiExtension follows the lifecycle BUNDLED → DISCOVERED → VALIDATED → ACTIVATED; a non-conforming entry transitions to REJECTED instead of ACTIVATED, and no REJECTED entry is present in the activated capability set.
