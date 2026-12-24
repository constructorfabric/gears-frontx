---
description: Specifies packaging of the AI tooling content with a JSON manifest that declares every resource, the manifest's schema and validation, session loading against the installed content, and solution-agnostic base capabilities.
---

# Feature: AI Tooling Content Packaging & Base Content


<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Content Base-Capability Session Availability](#content-base-capability-session-availability)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Manifest Schema](#manifest-schema)
  - [Manifest Validation & Declared-Set Enforcement](#manifest-validation--declared-set-enforcement)
  - [Declared-Set Checks](#declared-set-checks)
- [4. States (CDSL)](#4-states-cdsl)
  - [Content Lifecycle State Machine](#content-lifecycle-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Content Installs and Activates Base Capabilities](#content-installs-and-activates-base-capabilities)
  - [Public Entry Points are Declared Skill/Rule Resources](#public-entry-points-are-declared-skillrule-resources)
  - [Default Source is a Declared User-Editable Data Resource](#default-source-is-a-declared-user-editable-data-resource)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [x] `p1` - **ID**: `cpt-frontx-featstatus-ai-content-packaging`
## 1. Feature Context

- [x] `p2` - `cpt-frontx-feature-ai-content-packaging`

### 1.1 Overview

Packages the AI tooling content with a FrontX-owned JSON manifest that declares every resource the package ships: for each resource an id, a path, a kind, an entry-point flag and a user-editable flag. The ids are the existing `frontx_` ids. The `frontx` CLI reads and validates the manifest, installs exactly the resources it declares, and the package's session loading resolves the installed content against the same manifest, so the base ecosystem capabilities reach an agent at session start with no solution-specific content in the base.

### 1.2 Purpose

The AI tooling content must reach a consuming project through the `frontx` CLI alone, so that AI agents working there gain ecosystem-fluency skills, rules, guidelines and reference artifacts from the first session. This feature owns the manifest's concrete schema, the validation that keeps the declared set honest, session loading against the installed content, and the template-agnostic base boundary mandated by the requirements and the AIT-1, AIT-2 and AIT-4 constraints. It realizes the manifest side of the content-installation contract (`cpt-frontx-ai-tooling-contract-content-installation`); the install behaviour is owned by `cpt-frontx-feature-ai-content-install`.

**Requirements**: `cpt-frontx-fr-ai-session-start-knowledge`, `cpt-frontx-fr-ai-frontx-skills`, `cpt-frontx-fr-ai-tooling-template-agnostic`, `cpt-frontx-fr-ai-agent-skill-resources`, `cpt-frontx-fr-ai-content-resource-set`

**Principles**: `cpt-frontx-principle-template-agnostic-tooling`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-ai-agent-host` | Conforming AI agent host that discovers and invokes the declared entry-point `skill` and `rule` resources through the content-installation contract, reading applicability metadata from each resource document |

### 1.4 References

- **PRD**: [PRD.md](../../../../../architecture/PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**: None

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor (human or external system) and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: none direct — flow models session-start base-capability availability (no PRD usecase)

### Content Base-Capability Session Availability

- [x] `p1` - **ID**: `cpt-frontx-flow-ai-content-packaging-session-availability`

**Actor**: `cpt-frontx-actor-ai-agent-host`

**Note**: No PRD usecase backs this flow. It models the system behavior by which, after the `frontx` CLI has installed the content into a project, the base capabilities become available to agents at session start — not a human-actor journey.

**Success Scenarios**:
- The content is installed; on session start the agent receives every resource declared in the installed manifest.

**Error Scenarios**:
- No installed content root is found, or the installed manifest is absent or malformed; the agent session starts without AI tooling capabilities and a diagnostic error is surfaced.
- A resource declared in the manifest is missing from the installed content; the resource is skipped and the agent is notified of the partial-capability state.

**Steps**:
1. [x] - `p1` - AI agent session starts in a project in which the `frontx` CLI has installed the AI tooling content - `inst-session-start`
2. [x] - `p1` - Read the manifest from the installed content root `.frontx/base/` under the project root; a missing content root or manifest counts as an absent manifest - `inst-read-manifest`
3. [x] - `p1` - Invoke **Process**: `cpt-frontx-algo-ai-content-packaging-manifest-validation` to validate the manifest and enforce the declared-set and solution-agnostic-base rules - `inst-invoke-validation`
4. [x] - `p1` - **IF** the manifest is absent or manifest validation fails - `inst-if-manifest-invalid`
   1. [x] - `p1` - Surface validation errors, or a diagnostic error stating that the content is not installed when the content root or manifest is absent; agent session proceeds without AI tooling capabilities - `inst-manifest-invalid-error`
   2. [x] - `p1` - **RETURN** partial-capability state with the validation errors, reported as `PACKAGED` when the content is not installed - `inst-return-invalid`
5. [x] - `p1` - **FOR EACH** resource declared in the validated manifest - `inst-for-each-resource`
   1. [x] - `p1` - Resolve the resource's effective path as its manifest `path` under the installed content root - `inst-resolve-resource-path`
   2. [x] - `p1` - **IF** the resource path does not exist on disk - `inst-if-resource-missing`
      1. [x] - `p1` - Record the resource as unavailable; continue iterating remaining resources - `inst-record-missing`
   3. [x] - `p1` - **ELSE** - `inst-else-resource-present`
      1. [x] - `p1` - Make the resource available to the agent session under its manifest id - `inst-expose-resource`
6. [x] - `p1` - **IF** any resources were recorded as unavailable - `inst-if-partial`
   1. [x] - `p1` - Surface a diagnostic warning listing unavailable resources; agent session proceeds with partial base capabilities - `inst-partial-warning`
7. [x] - `p1` - **RETURN** session-active capability set to the agent - `inst-return-session-active`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures that do not interact with actors directly.

### Manifest Schema

The manifest is the JSON file `frontx-content.json` at the root of the AI tooling package, and its copy at the root of the installed content (`.frontx/base/frontx-content.json`). It is a JSON object with two fields: `manifestVersion`, a non-empty string, and `resources`, a non-empty array. Each element of `resources` is an object with exactly these fields:

| Field | Type | Meaning |
|-------|------|---------|
| `id` | string | The resource id, unique within the manifest and matching `^[a-z][a-z0-9_]*$`; the existing `frontx_` ids are kept |
| `path` | string | The resource's location relative to the package root; a path ending in `/` addresses a directory resource that ships whole |
| `kind` | string | One of `skill`, `rule`, `checklist`, `script`, `data`, `directory` |
| `entryPoint` | boolean | `true` when the resource is a public agent entry point that `frontx init` surfaces into each supported coding tool |
| `userEditable` | boolean | `true` when the installed copy may be edited by the user and is never overwritten once its hash differs from the one recorded at install |

The package declares these resources:

| Id | Path | Kind | Entry point | User-editable |
|----|------|------|-------------|---------------|
| `frontx_skill` | `SKILL.md` | `skill` | true | false |
| `frontx_project_scaffolding` | `skills/project-scaffolding/SKILL.md` | `skill` | true | false |
| `frontx_setup` | `skills/setup/SKILL.md` | `skill` | true | false |
| `frontx_ui_verification` | `skills/ui-verification/SKILL.md` | `skill` | true | false |
| `frontx_default_source` | `sources/default-source.json` | `data` | false | true |
| `frontx_verification_checklist` | `skills/ui-verification/verification-checklist.md` | `checklist` | false | false |
| `frontx_verify_walk` | `skills/ui-verification/scripts/verify-walk.mjs` | `script` | false | false |
| `frontx_agents` | `AGENTS.md` | `rule` | true | false |
| `frontx_guidelines` | `guidelines/` | `directory` | false | false |

### Manifest Validation & Declared-Set Enforcement

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-packaging-manifest-validation`

**Input**: the manifest content (parsed as `{ manifestVersion, resources[] }`); optionally the content root it describes, together with the kind of that root — a package content root or an installed content root (see Declared-Set Checks); and an optional flag requesting the no-solution-content scan. With no content root, only the manifest itself is checked, as session loading does.

**Output**: validation result — PASS or FAIL with a list of specific violations

**Steps**:
1. [x] - `p1` - Confirm the manifest object has the required top-level fields: a non-empty `manifestVersion` string and a `resources` field - `inst-check-required-fields`
   1. [x] - `p1` - Confirm the manifest object carries no top-level key other than `manifestVersion` and `resources` - `inst-check-top-level-keys`
2. [x] - `p1` - Confirm `resources` is a non-empty array; once every entry is checked, apply the set-level checks of `cpt-frontx-algo-ai-content-packaging-declared-set` for the kind of content root supplied - `inst-check-resources-array`
3. [x] - `p1` - **FOR EACH** entry in `resources`, applying the per-entry declared-set checks (`cpt-frontx-algo-ai-content-packaging-declared-set`) to it - `inst-for-each-entry`
   1. [x] - `p1` - Confirm the entry has the required fields `id`, `path`, `kind`, `entryPoint` and `userEditable`, with `entryPoint` and `userEditable` boolean - `inst-check-entry-required`
   2. [x] - `p1` - Confirm `id` matches the pattern `^[a-z][a-z0-9_]*$` - `inst-check-id-pattern`
   3. [x] - `p1` - Confirm `path` is a relative path contained within the content root — no leading separator, no drive letter, and no `..` segment under either separator convention - `inst-check-contained-paths`
   4. [x] - `p1` - **IF** the path escapes the content root - `inst-if-path-escapes`
      1. [x] - `p1` - Record violation: the path may resolve outside the content directory - `inst-record-path-escape`
   5. [x] - `p2` - **[target]** **IF** `entryPoint` is `true`, confirm `kind` is `skill` or `rule` (AIT-4 restricts public agent-facing entry points to these two kinds; the content declares no `agent`-kind resource) - `inst-check-public-kind-restricted`
   6. [x] - `p2` - **IF** the AIT-4 entry-point kind check fails - `inst-if-public-kind-restricted-fail`
      1. [x] - `p2` - Record violation: resource `id` is flagged as an entry point with a `kind` other than `skill` or `rule` - `inst-record-public-kind-violation`
   7. [x] - `p2` - **[target]** **IF** `entryPoint` is `true`, confirm the resource's own document (the file at `path`, in its frontmatter or `description`) carries non-empty applicability metadata stating when the capability applies (AIT-4: applicability metadata lives in the resource document, not the manifest) - `inst-check-applicability-metadata`
   8. [x] - `p2` - **IF** the applicability-metadata check fails - `inst-if-applicability-metadata-fail`
      1. [x] - `p2` - Record violation: resource `id` is flagged as an entry point without non-empty applicability metadata in its resource document - `inst-record-applicability-violation`
   9. [x] - `p1` - Confirm the entry carries no key other than `id`, `path`, `kind`, `entryPoint` and `userEditable`, recording one violation per unknown key - `inst-check-entry-no-unknown-keys`
4. [x] - `p1` - **[target]** Scan the manifest resource set for any entry whose `id` names a known solution or template-specific concept, and the body of each declared document for a concrete template name (solution-agnostic-base enforcement) - `inst-scan-solution-content`
5. [x] - `p1` - **IF** any solution-specific entry is detected - `inst-if-solution-content`
   1. [x] - `p1` - Record violation: base content contains solution-specific content, which is prohibited by `cpt-frontx-ai-tooling-adr-solution-ai-content-placement` - `inst-record-solution-violation`
6. [x] - `p1` - **IF** any violations were recorded - `inst-if-violations`
   1. [x] - `p1` - **RETURN** FAIL with the complete violation list - `inst-return-fail`
7. [x] - `p1` - **RETURN** PASS - `inst-return-pass`

### Declared-Set Checks

- [x] `p1` - **ID**: `cpt-frontx-algo-ai-content-packaging-declared-set`

**Input**: the manifest entries; the content root they describe and its kind, when a content root is supplied; and the violation list of the manifest validation

**Output**: the violation list extended with every declared-set violation found

A content root is supplied as one of two kinds. A **package content root** is the content as built and published: the files the package ships, which its self-validation suite stages and validates in this repository, and the content the CLI build copies into the published CLI, which the build validates once copied. Shipping exactly the declared set is a property of that content, so the undeclared-file check runs against a package content root only. An **installed content root** is a copy of that content outside this repository: the content bundled into an installed CLI, which `frontx init` validates before it installs anything, or the content installed into a project. Against it the validator checks that every declared path exists and never fails on a file the manifest does not declare, because a file the platform or the user's tools add next to a published copy says nothing about the package.

The closed environment set — `.git`, `.DS_Store` and `Thumbs.db`, the same set the CLI treats as carrying no content in a target directory — names version-control metadata and platform droppings. An entry so named, at any depth, is never counted as an undeclared file against either kind of content root, and neither is any file inside a directory so named. The CLI build's copy of a directory resource leaves such entries out, so they never reach the published content (`cpt-frontx-feature-ai-content-install` owns that copy).

**Steps**:
1. [x] - `p1` - **FOR EACH** entry, confirm `id` is unique within the manifest (AIT-1) - `inst-ds-check-id-unique`
   1. [x] - `p1` - **IF** the id is declared more than once, record violation: resource id `id` is declared more than once - `inst-ds-record-id-duplicate`
2. [x] - `p1` - **FOR EACH** entry, confirm `kind` is one of `skill`, `rule`, `checklist`, `script`, `data`, `directory` - `inst-ds-check-kind-enum`
   1. [x] - `p1` - **IF** the kind is not one of them, record violation: resource `id` declares an unknown kind - `inst-ds-record-kind-violation`
3. [x] - `p1` - **FOR EACH** entry, when a content root of either kind is supplied, confirm the file or directory at `path` exists under the content root - `inst-ds-check-path-exists`
   1. [x] - `p1` - **IF** it does not exist, record violation: resource `id` declares a path that does not exist - `inst-ds-record-path-missing`
4. [x] - `p1` - **IF** the content root is a package content root, confirm it holds exactly the declared resources: every file the package ships lies at a declared `path` or inside a declared directory resource, apart from the manifest file itself - `inst-ds-check-exactly-declared`
   1. [x] - `p1` - Leave out of the files considered every entry of the closed environment set at any depth, and every file inside a directory so named - `inst-ds-ignore-environment-entries`
   2. [x] - `p1` - **IF** a shipped file is declared by no resource, record violation: the file is shipped without being declared, and nothing agent-facing ships undeclared - `inst-ds-record-undeclared-file`
5. [x] - `p1` - **ELSE IF** the content root is an installed content root, record no violation for a file the manifest does not declare; the declared paths have been confirmed to exist by step 3 - `inst-ds-installed-skip-undeclared`
6. [x] - `p1` - **RETURN** the extended violation list - `inst-ds-return`

## 4. States (CDSL)

### Content Lifecycle State Machine

- [x] `p1` - **ID**: `cpt-frontx-state-ai-content-packaging-content-lifecycle`

**States**: `PACKAGED`, `INSTALLED`, `SESSION_ACTIVE`

**Initial State**: `PACKAGED`

**Transitions**:
1. [x] - `p1` - **FROM** `PACKAGED` **TO** `INSTALLED` **WHEN** the `frontx` CLI installs the content into the consuming project at `.frontx/base/` and records it in the install record (`cpt-frontx-feature-ai-content-install`) - `inst-transition-packaged-to-installed`
2. [x] - `p1` - **FROM** `INSTALLED` **TO** `SESSION_ACTIVE` **WHEN** an AI agent session starts, locates the installed content root, reads the manifest, passes manifest validation (including the declared-set and solution-agnostic-base checks), and exposes all available resources to the agent session - `inst-transition-installed-to-active`
3. [x] - `p1` - **FROM** `SESSION_ACTIVE` **TO** `INSTALLED` **WHEN** the agent session ends; the installed content remains on disk unchanged - `inst-transition-active-to-installed`

Transition 1 is performed by the `frontx` CLI and a session ends with its process. This package realizes transition 2 (session loading returning `SESSION_ACTIVE`) and names the states; no code here writes into the project.

## 5. Definitions of Done

### Content Installs and Activates Base Capabilities

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-packaging-install-and-activate`

The system **MUST** declare every resource of the AI tooling content in the JSON manifest such that all resources it declares are installed by the `frontx` CLI and made available to AI agents at session start, the content lifecycle reaches `SESSION_ACTIVE`, and the installed base carries no solution-specific content.

**Implements**:
- `cpt-frontx-flow-ai-content-packaging-session-availability`
- `cpt-frontx-algo-ai-content-packaging-manifest-validation`

**Constraints**: `cpt-frontx-ai-tooling-constraint-resource-ids`

**Touches**:
- Entities: `Content manifest`
- Resource shape: the manifest `frontx-content.json` (`manifestVersion` and `resources[]`, each entry carrying `id`, `path`, `kind`, `entryPoint`, `userEditable`)
- No API surface; no persistent database

### Public Entry Points are Declared Skill/Rule Resources

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-packaging-declared-resource-surface`

The system **MUST** declare every public agent-facing entry point in the manifest as a resource of kind `skill` or `rule` with `entryPoint` set to `true`, carry non-empty applicability metadata in each such resource document's frontmatter or description, ship supporting knowledge content only as declared resources that are not entry points, and ship no file the manifest does not declare — with the package's test suite asserting all four.

The undeclared-file check **MUST** run against a package content root only, the content as built and published. Validation against an installed content root, as `frontx init` validates the content bundled into the CLI, **MUST** confirm that every declared path exists and **MUST NOT** fail on a file the manifest does not declare. An entry of the closed environment set (`.git`, `.DS_Store`, `Thumbs.db`) **MUST NOT** count as an undeclared file at any depth against either kind of content root.

**Implements**:
- `cpt-frontx-algo-ai-content-packaging-manifest-validation`
- `cpt-frontx-algo-ai-content-packaging-declared-set`

**Constraints**: `cpt-frontx-ai-tooling-constraint-declared-skill-rule-resources`

**Touches**:
- Entities: `Content manifest`
- Resource shape: manifest `resources[]` entries (`kind`, `entryPoint`, `path` document frontmatter/description)
- No API surface; no persistent database

**Verifiable clauses**:
- [x] Every manifest resource with `entryPoint` set to `true` has `kind` equal to `skill` or `rule`
- [x] Each such resource's document (the file at `path`) carries non-empty applicability metadata in its frontmatter or `description`
- [x] Supporting knowledge content (for example the guidelines directory) ships as declared resources with `entryPoint` set to `false`, of the kind that fits it
- [x] Every file the package ships lies at a declared `path` or inside a declared directory resource
- [x] The package's test suite asserts the four clauses above, per `cpt-frontx-ai-tooling-adr-ai-tooling-framework-packaging` Confirmation
- [x] Against an installed content root, a file the manifest does not declare is not a violation, and a declared path that does not exist still is
- [x] An entry of the closed environment set is never reported as an undeclared file, at the root or nested at any depth, against either kind of content root

### Default Source is a Declared User-Editable Data Resource

- [x] `p1` - **ID**: `cpt-frontx-dod-ai-content-packaging-default-source-resource`

The system **MUST** carry the one default template source address as a single declared data resource, `frontx_default_source`, that is not an entry point and has `userEditable` set to `true`, so an organisation can replace the address without changing any skill; the base content carries no template name or spec, and the manifest validation keeps rejecting template names in resource bodies.

**Implements**:
- `cpt-frontx-algo-ai-content-packaging-manifest-validation`

**Constraints**: `cpt-frontx-ai-tooling-constraint-resource-ids`, `cpt-frontx-ai-tooling-constraint-zero-solution-content`

**Touches**:
- Entities: `Content manifest`
- Resource shape: the manifest entry for `frontx_default_source` (`kind` `data`, `path` `sources/default-source.json`, `entryPoint` `false`, `userEditable` `true`); the data file at that path is a JSON object with one key, `"address"`, whose value is `github:constructorfabric/gears-frontx-templates@main`
- No API surface; no persistent database

**Verifiable clauses**:
- [x] The resource id begins with `frontx_` and contains none of the words `template`, `solution` or `screenset` (nor a framework name), because the manifest id scan rejects each of them as a whole word, case-insensitively
- [x] The entry declares `entryPoint` as `false`, since an entry point is admitted only for the `skill` and `rule` kinds
- [x] The entry declares `userEditable` as `true`, so the document can be replaced by an organisation and is not overwritten once its installed hash differs from the one recorded
- [x] The document carries a source address only: the resource body scan rejects the structural shape of a template package name (the word `template` hyphen-joined to a flavor word, optionally prefixed `frontx-`, excluding `template-specific` and a leading `<` placeholder) and the framework names, and the default address does not match that shape
- [x] The package's test suite asserts the first three clauses and runs the body scan over the shipped document

## 6. Acceptance Criteria

- [x] The package ships the manifest `frontx-content.json` at its root, a JSON object with `manifestVersion` and a non-empty `resources` array whose entries each carry `id`, `path`, `kind`, `entryPoint` and `userEditable`
- [x] The manifest declares exactly the nine resources of the schema table above under their existing `frontx_` ids; the package test suite parses the shipped manifest from disk and asserts every id is unique and matches `^[a-z][a-z0-9_]*$`
- [x] The manifest validates against the schema: required fields present on every entry, `path` contained within the content root and existing, `kind` one of the six admitted kinds, and `entryPoint` admitted only for the `skill` and `rule` kinds
- [x] A file the package ships that no resource declares fails validation against the package content root; exactly the declared resources ship
- [x] Validated against an installed content root, as `frontx init` validates the content bundled into the CLI, a file the manifest does not declare, such as a `.DS_Store` or any other stray file, does not fail validation, while a declared path that does not exist still fails it
- [x] An entry named `.git`, `.DS_Store` or `Thumbs.db`, at the root of a package content root or nested at any depth, is not reported as an undeclared file, nor is any file inside a directory so named
- [x] No solution-specific content is present in the base content; the solution-agnostic-base admission check passes
- [x] On agent session start in a project with the content installed, all declared resources are available to the agent; the content lifecycle state is `SESSION_ACTIVE`
- [x] When the installed content root is missing, the agent session starts without AI tooling capabilities and a diagnostic error is surfaced
- [x] When the installed manifest is absent or malformed, the agent session starts without AI tooling capabilities and a diagnostic error is surfaced
- [x] When an installed resource file is missing, the agent session starts with partial capabilities and a diagnostic warning is surfaced listing unavailable resources
- [x] The state machine covers all three lifecycle states (`PACKAGED` → `INSTALLED` → `SESSION_ACTIVE`) with defined FROM/TO/WHEN transitions
- [x] Every manifest resource with `entryPoint` set to `true` has `kind` `skill` or `rule`, each such resource's document carries non-empty applicability metadata in its frontmatter or `description`, supporting knowledge content ships only as declared resources that are not entry points, and the package test suite asserts all of it
- [x] The manifest declares exactly one default-source data resource, `frontx_default_source`, not an entry point and `userEditable` `true`, whose id passes the id scan, and the validation still rejects a template name in any resource body
