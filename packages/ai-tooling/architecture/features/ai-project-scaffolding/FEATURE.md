---
description: Specifies the AI tooling entry points that route a request, set up registered templates and template sources, match a developer's stated intent to registered templates and drive the CLI to apply them, and verify the resulting interface.
---

# Feature: AI-Driven Project Scaffolding from Intent


<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
  - [1.5 Agent Entry-Point Surface](#15-agent-entry-point-surface)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Scaffold a Project from a Stated Intent](#scaffold-a-project-from-a-stated-intent)
  - [Route a FrontX Request to the Capability That Serves It](#route-a-frontx-request-to-the-capability-that-serves-it)
  - [Set Up Templates and Sources](#set-up-templates-and-sources)
  - [Verify a Project's Interface](#verify-a-projects-interface)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Select the Application Set from Intent and Declared Descriptions](#select-the-application-set-from-intent-and-declared-descriptions)
  - [Report the Applied Set from Project Provenance](#report-the-applied-set-from-project-provenance)
  - [Add or Refresh the Default Source When a Request Calls for It](#add-or-refresh-the-default-source-when-a-request-calls-for-it)
  - [Present a Registered Entry in Plain Words](#present-a-registered-entry-in-plain-words)
  - [Remove on Explicit Request Only](#remove-on-explicit-request-only)
- [4. States (CDSL)](#4-states-cdsl)
  - [Application Plan Lifecycle](#application-plan-lifecycle)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Declared Agent Entry Points](#declared-agent-entry-points)
  - [Selection Is Description-Matched over the Local Inventory Only](#selection-is-description-matched-over-the-local-inventory-only)
  - [The AI Tooling Drives Scaffolding Only Through the Command Surface](#the-ai-tooling-drives-scaffolding-only-through-the-command-surface)
  - [At Most One Application per Template Identity](#at-most-one-application-per-template-identity)
  - [The Applied Set Is Reported from Provenance](#the-applied-set-is-reported-from-provenance)
  - [The Ecosystem Is Enabled for Intent-Driven Scaffolding](#the-ecosystem-is-enabled-for-intent-driven-scaffolding)
  - [The Setup Entry Point Drives Registration Only Through the Command Surface](#the-setup-entry-point-drives-registration-only-through-the-command-surface)
  - [The Default Source Is Added Only When a Request Calls for It](#the-default-source-is-added-only-when-a-request-calls-for-it)
  - [Registered Templates Are Presented in Plain Words](#registered-templates-are-presented-in-plain-words)
  - [Removal Happens Only on Explicit Request](#removal-happens-only-on-explicit-request)
  - [Code Is Modified Only as Guided by an Applied Template](#code-is-modified-only-as-guided-by-an-applied-template)
  - [The Staged-Step Rule Is Stated Once in a Guideline](#the-staged-step-rule-is-stated-once-in-a-guideline)
  - [Verification Is Its Own Entry Point](#verification-is-its-own-entry-point)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

- [ ] `p1` - **ID**: `cpt-frontx-featstatus-ai-project-scaffolding`
## 1. Feature Context

- [x] `p2` - `cpt-frontx-feature-ai-project-scaffolding`

### 1.1 Overview

Closes the selection gap between a developer's stated intent and the template reference the CLI requires: the CLI's apply commands take a template reference the caller must already know, and nothing helps the caller decide which installed template answers "a project with a main menu and two screens". This feature adds four declared agent entry points to the base AI tooling content - a top-level routing entry that recognizes which FrontX capability a request belongs to, a setup entry that lets a person see which templates are registered, register template sources (including the content's one default source) and, only on explicit request, remove templates or sources, a scaffolding entry that turns a stated project intent into an application plan, executes it, and then realizes the units the intent names inside the applied ground, and a verification entry that checks a project's user interface. Selection matches the intent against the descriptions installed templates declare in their manifests (`cpt-frontx-feature-template-manifest`), over the local template inventory only, and the plan is executed strictly by invoking the installed `frontx` executable - one seed for the template that establishes the project, then one add per further distinct template - after which the applied set is reported back to the developer from `.frontx/provenance.json`. Because a template is applied at most once, per-unit multiplicity within a template's own ground is not a second application: the flow realizes it by driving, once per unit, the extension skills that template activates in the project (`cpt-frontx-feature-template-ai-extensions`), and then placing the content the intent states for each unit into the unit that skill created. That path is the remainder and not the default: a unit the intent names is offered to selection first, and only a unit no installed template's own description claims falls to it (`cpt-frontx-dod-ai-project-scaffolding-single-application-per-identity`). What the developer receives is therefore a project that realizes the stated intent, not a plan for one. An intent that names **only** units inside ground an applied template already holds is this flow's case too, and the routing entry point sends it here rather than straight to that template's own skills (`cpt-frontx-flow-ai-project-scaffolding-route-request`): whether a named unit has a template of its own is a fact of the installed inventory, which only this flow reads, so routing that settled the question without reading it would settle it wrongly whenever the inventory holds a template for the unit. The directory already being a project costs nothing here - the flow omits the seed for it and plans only what is left to apply. All CDSL behavior is `target` (GREENFIELD - grounded in `cpt-frontx-cli-adr-template-manifest-contract`, `cpt-frontx-ai-tooling-adr-solution-ai-content-placement`, `cpt-frontx-ai-tooling-adr-ai-driven-upgrade-orchestration`, and DESIGN §3.4).

### 1.2 Purpose

This feature realizes the selection mechanism the existing decisions already fix between them: `cpt-frontx-cli-adr-template-manifest-contract` makes the manifest's declared description the statement a caller chooses a template by, and `cpt-frontx-ai-tooling-adr-solution-ai-content-placement` requires a base capability that acts on solutions to read that declaration at invocation time rather than name templates. A template therefore declares what it is in prose the base content matches an intent against, and the AI tooling reads the installed set over the CLI command surface rather than classifying templates (`cpt-frontx-cli-adr-template-classification` leaves no template kinds to match against) or carrying a built-in map of template names (which `cpt-frontx-ai-tooling-adr-solution-ai-content-placement` forbids in the base content). It extends the agent-facing capability set required by `cpt-frontx-fr-ai-frontx-skills` with the intent-to-application-plan capability, and delivers the AI-guided leg of `cpt-frontx-usecase-ai-driven-project-scaffolding` alongside the direct CLI path, never in place of it.

The process boundary is the same one `cpt-frontx-ai-tooling-adr-ai-driven-upgrade-orchestration` established for upgrades and DESIGN §3.4 records as this package's only coordination edge with the CLI: the framework drives the built `frontx` executable's command surface and neither links `@gears-frontx/cli` nor reproduces any part of what its commands do. Applying this to the assembler as well as the change-set engine is what `cpt-frontx-ai-tooling-constraint-orchestrates-not-reimplements` requires; the reporting leg reads the CLI-written provenance record set through the filesystem handoff DESIGN §3.4 already sanctions.

**Requirements**: `cpt-frontx-fr-ai-frontx-skills`, `cpt-frontx-fr-ai-agent-skill-resources`

**Principles**: `cpt-frontx-principle-template-agnostic-tooling` - the entry points name no template and gain their knowledge of the installed set at invocation time, so a newly installed conforming template becomes selectable without a content change.

**Components**: `cpt-frontx-ai-tooling-component-base-content` (the internal sub-component these entry points ship in), within the package anchor `cpt-frontx-ai-tooling-component-framework`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-actor-project-developer` | States the project intent in natural language, chooses between candidates when selection is ambiguous, and receives the application plan, the applied set, the units realized inside the applied ground, and the residual work the applied templates and their extension skills do not cover |
| `cpt-frontx-actor-ai-agent-host` | Surfaces the framework's declared `skill` entry points from their applicability metadata and invokes the routing and scaffolding entry points on the developer's behalf |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **ADR**: `cpt-frontx-cli-adr-template-manifest-contract`, `cpt-frontx-ai-tooling-adr-solution-ai-content-placement`, `cpt-frontx-ai-tooling-adr-ai-driven-upgrade-orchestration`, `cpt-frontx-ai-tooling-adr-ai-tooling-framework-packaging`, `cpt-frontx-cli-adr-template-acquisition-and-location`
- **Dependencies**:
  - `cpt-frontx-feature-ai-content-packaging` (F15) - the base content these entry points ship inside, and the manifest-declaration rules they are declared under
  - `cpt-frontx-feature-template-manifest` (F11) - owns the declared description this feature matches an intent against
  - `cpt-frontx-feature-template-resolution` (F10) - owns the installed-template inventory and the listing command this feature reads the selectable set from
  - `cpt-frontx-feature-cli-scaffolding` (F12) - owns the seed and add behavior this feature invokes without reimplementing
  - `cpt-frontx-feature-composed-provenance` (F13) - writes the provenance record set this feature reports back
  - `cpt-frontx-feature-template-ai-extensions` (F16) - discovers and activates the applied templates' own extension skills, which this flow then drives once per unit to carry per-unit work inside an applied template's own ground
  - `cpt-frontx-feature-template-sources` (F28) - owns the source registration, refresh and removal commands and the uninstall command the setup entry point runs

### 1.5 Agent Entry-Point Surface

This is the concrete declared shape of the four entry points, owned by this feature; the rules they satisfy are owned by `cpt-frontx-feature-ai-content-packaging` (AIT-1 id uniqueness, AIT-4 declared-kind and applicability metadata) and the solution-agnostic admission check by `cpt-frontx-ai-tooling-adr-solution-ai-content-placement`. Each entry point is a `skill` resource declared in the JSON manifest with a `frontx_`-prefixed identifier, `kind` `skill`, `entryPoint` `true`, a `path` that addresses a shipped document, and non-empty applicability metadata in its own document frontmatter. The frontmatter name of each document carries no `frontx-` prefix, so the pointer `frontx init` generates for it is named `frontx-<name>`.

| Entry point | Resource identifier | Frontmatter name | Serves |
|---|---|---|---|
| Routing (top-level) | `frontx_skill` | `ecosystem` | Recognizing which capability a FrontX request belongs to |
| Setup | `frontx_setup` | `setup` | Seeing which templates are registered, registering sources, refreshing them, and removing on explicit request |
| Scaffolding | `frontx_project_scaffolding` | `project-scaffolding` | Turning a stated project intent into applied templates and realized units |
| Verification | `frontx_ui_verification` | `ui-verification` | Checking a project's user interface |

**Routing entry point** - the existing top-level `skill` resource, whose applicability metadata already covers ecosystem-scoped work, carries the routing responsibility. It is extended, not duplicated: an entry point whose only content is a pointer to one other entry point would add a hop and no capability, and a second resource claiming the same top-level name is not declarable. Its document holds a delimited section that states, for each kind of FrontX request, which capability serves it - including that a request to create a new project, and a request to add a unit to a project that already holds applied templates, are both served by the scaffolding entry point, that a request to see, register, refresh or remove templates or template sources is served by the setup entry point, and that a request to check a project's user interface is served by the verification entry point.

**Setup entry point** - a `skill` resource whose document states that it applies when a person wants to see which templates are registered on this machine, register a source of templates, bring a registered source up to date, or remove a template or a source. It reaches the CLI only by running `frontx` (`version`, `list --json`, `source add`, `source list --json`, `source refresh [--json]`, `source remove [--with-templates]`, `uninstall`), and it is the one place the default-source procedure (`cpt-frontx-algo-ai-project-scaffolding-default-source-trigger`) is stated; the scaffolding entry point cites it.

**Default source resource** - one declared data resource that is not an entry point with identifier `frontx_default_source`, `path` `sources/default-source.json`, `kind` `data`, `entryPoint` `false` and `userEditable` `true`, carrying one JSON object with one key, `address`. The setup entry point reads the address from this file and from nowhere else; no skill document, guideline or manifest field other than that resource carries a source address, so an organisation replaces the one file and every entry point follows. The base content carries no template and no template specification: the file names where templates may be obtained, never a template.

**Scaffolding entry point** - a `skill` resource whose own frontmatter states that it applies when a developer wants a FrontX project created from a stated intent, or a unit added to a project that already holds applied templates. Neither the resource identifier nor any manifest field names a solution, a framework, or a concrete template, because the manifest's identifier and description fields are scanned against the solution-term list; and no entry-point document names a concrete template, because resource bodies are scanned against the list of specific template names. The declared `path` must additionally be a path Git does not ignore, since the package ships what Git holds, or the resource is declared and validated in the monorepo and absent from the shipped package.

**Verification entry point** - a `skill` resource whose own frontmatter states that it applies when a person wants a FrontX project's user interface checked. The verification checklist (`frontx_verification_checklist`, a declared `checklist` resource that is not an entry point) and the walk driver belong to this entry point: both ship in the directory of its document and are reached from it, and the scaffolding entry point holds neither. The reporting rules the checklist's items depend on - the coverage file, the coverage table reproduced in the report, the address outcome, the per-category status walk and its verdict line, the attempt record, and the rules for published figures - are stated in this entry point's document; the scaffolding entry point's report cites them and does not restate them. The checklist items that apply only where the run was reached from the scaffolding flow trace to the scaffolding document's own rule for a failed declared verification, and the checklist says so.

**Staged-step guideline** - the rule that governs the steps an applied bundle declares to run before a unit is realized (collection, provenance order, waiting and resuming, what a step may return) is stated once, in a guideline shipped in the declared `frontx_guidelines` directory resource. The routing document and the scaffolding document each cite that guideline and neither restates the rule, and the routing section holds no copy of it.

Every entry-point document is a document, not a compiled module: the scaffolding flow is a sequence of one-shot command invocations with no mid-stream protocol to hold open, so it needs no in-package module at the process boundary and adds none, and the setup flow is the same kind of sequence. The realization leg is documents for the same reason and a stronger one: it is carried out by following the instructions an applied template's own activated extension skill states. The base content contributes the sequencing - which unit, in which order, how many - and the intent-specific content that only the stated intent can supply, and contributes none of the structure, naming, identifiers, or registration, every one of which the template's own skill states. AIT-3's invariant - that the framework holds no code path materializing or modifying a project file - therefore stands unweakened, because the framework ships no such code path on either leg.

## 2. Actor Flows (CDSL)

User-facing interactions that start with an actor and describe the end-to-end flow of a use case. Each flow has a triggering actor and shows how the system responds to actor actions.

**Use cases**: `cpt-frontx-usecase-ai-driven-project-scaffolding`

### Scaffold a Project from a Stated Intent

- [ ] `p1` - **ID**: `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- Developer states a project intent and a target directory; the scaffolding entry point reads the installed inventory, matches the intent against the templates' declared descriptions, presents the application plan, applies the selected templates through the `frontx` executable, reports the applied set from provenance, realizes each unit the intent names inside the applied ground through the applied templates' activated extension skills, places the content the intent states into each realized unit, and names whatever residual work is left over.
- Developer states an intent naming several units of one kind - a project with a stated number of screens - and receives a project holding one realized unit per stated screen, each carrying that screen's stated content, from a single application of the template whose ground those units live in.
- Developer states a project intent while no template is registered; the entry point carries out the default-source procedure (`cpt-frontx-algo-ai-project-scaffolding-default-source-trigger`), the developer answers one plain-language yes, the default source is added and refreshed, and the flow continues from the inventory read with what the refresh registered.
- Developer states an intent against a directory that already holds applied templates; the seed step is omitted and only the further distinct templates are added.
- Developer states an intent naming only units inside ground an applied template already holds; selection offers each unit to the inventory, finds the ground's own template already applied and no further template claiming the units, so the plan carries no application at all and the units are realized through that template's activated extension skills.

**Error Scenarios**:
- The target directory holds content but no provenance record set - content being every top-level entry outside the CLI's non-content set, which is the closed environment set plus the files and wholly listed directories the install record names (`cpt-frontx-algo-cli-scaffolding-install-record-guard`), so a directory holding only what `frontx init` wrote is not existing work and is seeded: this is existing work the flow did not start, so no seed is planned against it. The developer is told what was found and offered either a fresh directory to seed into or the add path applied to the directory as it stands - qualified by what that path does with the content found there, since it writes only the ground the applied template declares and refuses, naming the paths, where content already stands on that ground.
- No template is registered in the local inventory: the developer is told that selection has nothing to choose from, and the default-source procedure (`cpt-frontx-algo-ai-project-scaffolding-default-source-trigger`) runs - the default source is added only after one plain-language yes, and when the developer declines, nothing is added, nothing is fetched, and no command that writes files is invoked.
- No registered template's declared description matches the intent: the developer is told which templates are registered and which were not considered because they declare no description, is offered the default-source procedure's step for this case (adding the default source when it is not registered, a refresh when it is) and is asked to restate the intent or register a template that answers it; nothing is added or refreshed unasked, nothing is guessed and no files are written.
- Two or more installed templates match the project-establishing part of the intent indistinguishably: the developer is asked to choose between the named candidates and their declared descriptions before anything is applied.
- Two or more installed templates match one supplemental part of the intent indistinguishably: the same choice is put to the developer, naming the part and each tied candidate, because the identity applied is the one the project then carries in provenance.
- The target directory holds no applied template and nothing installed claims to establish a project, though something matches a supplemental part: the developer is told which supplemental candidates matched and that none of them lays the ground the others would contribute to, and is asked to install a template that establishes a project or restate the intent; no files are written.
- An installed template's stored manifest no longer satisfies the manifest contract: it is reported as a repairable installation with reinstallation as the remedy, never as a template that declares no description.
- A selected template is already applied in the target directory: it is dropped from the plan and reported as already applied, because a template is applied at most once per project.
- An invoked `frontx` command exits non-zero: the flow stops at that command, relays the CLI's own reported reason without reinterpreting it, invokes no further command, and reports which templates were applied before the failure.
- The provenance record set cannot be read after a command reported success: the developer is told the applied set could not be confirmed and is pointed at the target directory, rather than being shown an applied set that was not read. **The flow stops there and realizes nothing** - realization needs to know which templates are applied, and to read their bundles, so with the applied set unconfirmed it would be building on a guess.
- A unit the intent names falls inside an applied template's ground but no activated extension skill covers that ground: the unit is reported as residual work naming the ground it falls in, and nothing is written into that ground, because the template that owns the ground has declared no way to add a unit to it.
- Realizing a unit fails: the flow stops at that unit, relays the failure's own reported reason without reinterpreting it, names the units realized before it, and realizes no further unit and attempts no correction retry.
- The verification an applied template's extension skill declares fails after the units were created: the flow reports the project as applied and realized but not verified, relays that verification's own output unreinterpreted, and does not report scaffolding complete - a failing type-check or lint is the difference between a project that was written and one that works, and no correction retry is attempted for it either.

**Steps**:
1. [ ] - `p1` - Developer states the intent for a project and the target directory, and the agent host invokes the scaffolding entry point. - `inst-sfi-invoke`
2. [ ] - `p1` - The entry point obtains the installed-template inventory - each entry's identity, pinned reference, declared description, registering source and registration date (the `registeringSource` and `registeredAt` fields, the first absent for a directly installed entry), and the marker the listing sets when an entry's stored manifest no longer satisfies the manifest contract (`cpt-frontx-feature-template-resolution`) - by invoking the CLI's machine-readable listing command through the `frontx` executable's command surface, never by reading the CLI's inventory storage and never from any remote source. The marker is carried, not discarded: without it a broken installation is indistinguishable from a template that declares no description, and the developer is sent to find a better-described template instead of repairing the one they have. - `inst-sfi-read-inventory`
3. [ ] - `p1` - The entry point establishes whether the target directory already holds applied templates by reading its provenance record set, so that the plan omits a seed for a directory that is already a project, **and** whether the directory holds content no provenance accounts for - content being what the CLI's own rule leaves outside its non-content set, read from the install record `.frontx/base/install-record.json` when it exists (`cpt-frontx-algo-cli-scaffolding-install-record-guard`), with an unreadable record reported as a refusal the CLI will give and the flow stopping there - because absent provenance alone does not license a seed: the CLI refuses to seed over content it did not write, so a plan built on provenance alone can name a seed the CLI will refuse. - `inst-sfi-read-target-state`
4. [ ] - `p1` - **IF** the target directory holds content, as the CLI's own rule defines it with the files the install record lists not counted, and its provenance record set records no applied template - `inst-sfi-if-target-unowned`
   1. [ ] - `p1` - **RETURN** a refusal naming the content entries the directory holds and only those: this is existing work the flow did not start, so no seed is planned against it. Offer a fresh directory to seed into, or the add path applied to the directory as it stands - qualified by what that path does with the content found there, since it writes only the ground the applied template declares and refuses, naming the paths, where content already stands on that ground - and wait for the developer's choice rather than acting on either. No `frontx` command that writes files is invoked. - `inst-sfi-return-target-unowned`
5. [ ] - `p1` - The entry point invokes the selection algorithm (`cpt-frontx-algo-ai-project-scaffolding-select-templates`) with the intent, the inventory, and the already-applied set. - `inst-sfi-select`
6. [ ] - `p1` - **IF** selection returns a refusal - `inst-sfi-if-refused`
   1. [ ] - `p1` - **IF** the refusal is nothing installed or nothing matched, carry out the default-source procedure (`cpt-frontx-algo-ai-project-scaffolding-default-source-trigger`) with the developer's answer; when it added or refreshed a source, continue from step 2 with the inventory it left. - `inst-sfi-default-source-on-refusal`
   2. [ ] - `p1` - **RETURN** the refusal and its reason to the developer - nothing installed, nothing matched, nothing establishes the project, or a choice required - with no `frontx` command invoked that writes files other than the source commands the procedure ran on the developer's yes. - `inst-sfi-return-refused`
7. [ ] - `p1` - The entry point presents the application plan to the developer before executing it: the template to seed, each further template to add in order, each template dropped as already applied, and the residual intent no installed template's description covers. Each registered template is presented as the registered-template wording states it (`cpt-frontx-algo-ai-project-scaffolding-present-registered-template`), so its pinned reference appears as the labelled revision that wording states. - `inst-sfi-present-plan`
8. [ ] - `p1` - **IF** the plan carries a seed selection - `inst-sfi-if-seed`
   1. [ ] - `p1` - The entry point invokes the CLI's seed command through the `frontx` executable with the selected template's **identity** - the name the inventory record carries, which is what the apply commands take - and the target directory (`cpt-frontx-feature-cli-scaffolding`), materializing no file itself. The pinned reference is reported in the plan and never passed as the command's argument. - `inst-sfi-invoke-seed`
   2. [ ] - `p1` - **IF** the seed command exits non-zero - `inst-sfi-if-seed-failed`
      1. [ ] - `p1` - **RETURN** the CLI's reported reason unreinterpreted; no add command is invoked. - `inst-sfi-return-seed-failed`
9. [ ] - `p1` - **FOR EACH** further template in the plan, in plan order - `inst-sfi-foreach-add`
   1. [ ] - `p1` - The entry point invokes the CLI's add command through the `frontx` executable with that template's **identity**, as the seed step above passes it, and the target directory. - `inst-sfi-invoke-add`
   2. [ ] - `p1` - **IF** the add command exits non-zero - `inst-sfi-if-add-failed`
      1. [ ] - `p1` - **RETURN** the CLI's reported reason unreinterpreted, naming the templates applied before the failure; no further add command is invoked. - `inst-sfi-return-add-failed`
10. [ ] - `p1` - The entry point invokes the provenance reporting algorithm (`cpt-frontx-algo-ai-project-scaffolding-report-provenance`) to surface the applied set from the target directory's provenance record set. - `inst-sfi-report-provenance`
11. [ ] - `p1` - **IF** the provenance record set is absent or cannot be read - `inst-sfi-if-provenance-unreadable`
    1. [ ] - `p1` - **RETURN** the applied set as unconfirmed, naming the target directory, and perform **no** realization step. Realization depends on knowing which templates are applied and on reading their bundles; with the applied set unconfirmed, both are guesses, and a unit created into ground that may not be there is worse than a unit not created. The developer is pointed at the target directory to establish its state before the flow is invoked again. - `inst-sfi-return-provenance-unreadable`
12. [ ] - `p1` - The entry point reads the AI-extension bundles the CLI materialized into the target directory during apply, locating each by its identity-scoped path and each entry by its declared role, so that per-unit work inside an applied template's ground is carried by the capability that template itself declares rather than by any knowledge held in this entry point. This is a read of content already on disk in the current session, **not** the formal discovery-and-activation pass `cpt-frontx-feature-template-ai-extensions` owns: that pass runs on the framework's next invocation and makes the same capabilities available as activated resources thereafter. The read still applies the same per-entry structural validation and the same collision rule the scan applies (among entries of several applied bundles sharing category and id, the entry of the bundle whose template identity sorts last in code-unit order, as the fs scan composes them), so malformed entries are excluded from what the read returns and superseded entries (same category and id) do not run. The bundle convention this read depends on is F16's (`.frontx/ai/<template-identity>/` with its declared entries); the activation lifecycle is not. - `inst-sfi-activate-extensions`
13. [ ] - `p1` - Before the first unit of the plan is realized, the entry point applies the declared-step rule of the routing flow (`cpt-frontx-flow-ai-project-scaffolding-route-request`, step `inst-rr-carry-before-build`) to the units the plan realizes: the declared steps are collected from the bundles read in step 12, taken from the entries that survived the collision rule of `cpt-frontx-feature-template-ai-extensions` (among entries of several applied bundles sharing category and id, the entry of the bundle whose template identity sorts last in code-unit order, as the fs scan composes them), ordered by the position of each template's record in the provenance array read in step 10, and every declared step runs to completion before step 14 realizes the first unit. When a step ends the turn, the flow stops here for the turn with no unit realized - the apply commands earlier in the same turn stay as applied, and what the templates wrote while being applied remains as they wrote it - and resumes from the waiting step when a reply continues the waiting work, while every other request is routed independently and may leave the build paused; the base keeps no progress record of its own, so on the resuming turn it reads the applied bundles and provenance again, lists the declared steps in the same order, and hands control to each in turn, a step's own content answering from its own record in the project whether it has already finished and a finished step returning control at once, with the result it returned before, without running again; when every declared step has returned control, the flow continues at step 14. The rule is stated once, in the staged-step guideline (section 1.5), which the scaffolding document cites and does not restate. What enters the intent stated for a unit from a step is only the result the step explicitly returns to the base when it hands control back, subject to the person's request. When no declared step survives, step 14 runs as before, unless the request itself asked for a prerequisite that remains unmet, in which case the prerequisite rule applies and no unit is realized, and the absence is reported neither as a missing capability nor as an unmatched request. - `inst-sfi-apply-before-build`
14. [ ] - `p1` - **FOR EACH** unit the plan attributed to an applied template's own ground, in plan order - `inst-sfi-foreach-unit`
    1. [ ] - `p1` - **IF** no activated extension skill covers that template's ground - `inst-sfi-if-no-extension`
       1. [ ] - `p1` - Record the unit as residual work naming the ground it falls in, write nothing into that ground, and continue with the next unit - a template that declares no way to add a unit to its ground is not one this entry point may improvise into. - `inst-sfi-record-uncovered-unit`
    2. [ ] - `p1` - **ELSE** follow the covering extension skill's own instructions once for that unit, creating the unit inside the applied template's ground exactly as that skill directs, and touching no ground that skill does not itself claim. - `inst-sfi-realize-unit`
       1. [ ] - `p1` - Place the content the intent states for that unit into the unit just created, following the same extension skill's conventions, so the delivered unit carries what the developer asked it to carry rather than the scaffold's placeholder content. - `inst-sfi-place-unit-content`
       2. [ ] - `p1` - **IF** realizing the unit fails - `inst-sfi-if-unit-failed`
          1. [ ] - `p1` - **RETURN** the failure's own reported reason unreinterpreted, naming the applied templates and the units realized before it; no further unit is realized and no correction retry is attempted. - `inst-sfi-return-unit-failed`
15. [ ] - `p1` - The entry point runs the verification each covering extension skill declares for the units it created, so what is handed back is a project that builds and runs rather than one that was merely written. Where a covering extension skill's declared check is performed in a browser, that check is conducted through the verification entry point's flow (`cpt-frontx-flow-ai-project-scaffolding-verify-interface`); the base content assumes no user interface of an applied template, and a check no covering skill declares in a browser is not run in one. - `inst-sfi-verify-realized`
16. [ ] - `p1` - **IF** a declared verification, including one conducted through the verification entry point's flow, reports failure - `inst-sfi-if-verify-failed`
    1. [ ] - `p1` - **RETURN** the project as applied and realized but **not verified**, relaying that verification's own output unreinterpreted and naming the units it covered; scaffolding complete is not reported, and no correction retry is attempted. - `inst-sfi-return-verify-failed`
17. [ ] - `p1` - The entry point modifies code only as guided by an applied template: every change is made by following the covering extension skill of the ground an applied template owns (steps 12 to 14), and nothing is written free-form into the project. The work remaining - only the intent that no applied template's ground contains and no activated extension skill covers - is stated to the developer in plain language, each item naming what was not done and why, and a next step is offered for it; it is neither written by the entry point itself nor is any applied template's content modified as part of applying it, and a failed command is never retried in a correction loop. - `inst-sfi-report-residual`
18. [ ] - `p1` - **RETURN** scaffolding complete - the applied set as read from provenance, the units realized inside the applied ground and verified, plus the residual work. - `inst-sfi-return-done`

### Route a FrontX Request to the Capability That Serves It

- [ ] `p1` - **ID**: `cpt-frontx-flow-ai-project-scaffolding-route-request`

**Actor**: `cpt-frontx-actor-ai-agent-host`

**Success Scenarios**:
- The host invokes the top-level routing entry point for a FrontX request; the entry point identifies the request as one to create a new project and names the scaffolding entry point as the capability that serves it.
- The host invokes the routing entry point for a request to add a unit to a project that already holds applied templates; the entry point names the same scaffolding entry point, because only that capability reads the inventory the unit may have a template of its own in.
- The host invokes the routing entry point for a request to see which templates are registered, to register or refresh a source of templates, or to remove a template or a source; the entry point names the setup entry point.
- The host invokes the routing entry point for a request to check a project's user interface; the entry point names the verification entry point.
- The host invokes the routing entry point for a request the framework's other declared capabilities serve; the entry point names that capability instead.
- The host invokes the routing entry point for a request that will realize one or more units, or that asks for a prerequisite to realizing one; the entry point names the route that realizes them - the scaffolding entry point first for a new project or a new unit - and carries the declared-step rule with it: before the route realizes the first unit, every declared step that survived the collision rule is handed the build in provenance order, and with no declared step the route realizes as before, unless the request itself asked for a prerequisite that remains unmet, in which case the prerequisite rule applies and no unit is realized. A request for a prerequisite to realizing a unit follows that unit's route only within the scope of the person's request; delegate to declared steps within that scope, and do not realize the unit unless the person's request also calls for realization. If the requested prerequisite remains unmet, explain the limitation and ask how to proceed without realizing the unit.

**Error Scenarios**:
- The request matches no capability the framework declares: the routing entry point says so and names the capabilities it does declare, rather than routing to the closest one.

**Steps**:
1. [ ] - `p1` - The agent host invokes the top-level routing entry point for a FrontX request stated by the developer. - `inst-rr-invoke`
2. [ ] - `p1` - The routing entry point determines which of the framework's declared capabilities the request belongs to, from the request itself and from whether the target project the request concerns already holds applied templates, read from that project's provenance record set under the project's own root, never from the working directory, which a request with another target directory does not read. It reads no installed-template inventory: classification is a decision about the request, not a selection over what is installed, and a routing step that cannot see the inventory must not decide anything the inventory answers. The steps an applied bundle declares to run before a unit is realized are not capabilities of the framework either: they come from an applied bundle and ride on the route that realizes, so such a step's absence never makes a request unmatched. When a previous turn left work waiting at a declared step, that step's own content determines whether the current reply continues that waiting work. A reply that does is not classified as a new request: it returns to that waiting step's own content, under the continuation rule the routing document carries; every other request is routed independently by this step. - `inst-rr-classify`
3. [ ] - `p1` - **IF** the request will realize one or more units, or asks for a prerequisite to realizing one - `inst-rr-if-before-build`
   1. [ ] - `p1` - The routing entry point carries the declared-step rule with the build route the following steps return; the rule neither replaces that route nor precedes it, so a request to create a project or add a unit still goes to the scaffolding entry point first. A request for a prerequisite to realizing a unit follows that unit's route only within the scope of the person's request; delegate to declared steps within that scope, and do not realize the unit unless the person's request also calls for realization. If the requested prerequisite remains unmet, explain the limitation and ask how to proceed without realizing the unit. Before the route realizes the first unit of the request, the entry point looks in the applied bundles it reads for the build (`<targetDir>/.frontx/ai/<template-identity>/extension.json`, read from the target project directory the request concerns, not from the working directory; a bundle applied earlier in the same session counts, and the read applies the same per-entry validation and the same collision rule the extension scan applies (among entries of several applied bundles sharing category and id, the entry of the bundle whose template identity sorts last in code-unit order, as the fs scan composes them), so malformed and superseded entries are excluded) for a `skills` or `workflows` entry whose `stage` names that point. The entries that survived the collision rule and carry the stage are handed the build in the order the templates stand in `<targetDir>/.frontx/provenance.json`; entries of one bundle in the order its anchor declares them; an entry that lost the collision rule does not run even when it carries the stage; if the surviving entry has no stage, no before-build step runs for that category and id; all handed-over steps finish before any unit is realized. If a step's content ends the turn, the base builds nothing further in that turn; a reply that continues the waiting work returns to that step's own content, which recovers its own state from where it wrote it in the project, the base holding no copy of that state and no knowledge of the step's policy, and every other request is routed independently; the base keeps no progress record of its own, so on the resuming turn it reads the applied bundles and provenance again, lists the declared steps in the same order, and hands control to each in turn, a step's own content answering from its own record in the project whether it has already finished and a finished step returning control at once, with the result it returned before, without running again, and realization starts or continues only when every declared step has returned control. What enters the intent stated for a unit from a step is only the result the step explicitly returns to the base when it hands control back, subject to the person's request. When no declared step survives for the point, the route realizes the units as before, unless the request itself asked for a prerequisite that remains unmet, in which case the prerequisite rule applies and no unit is realized, and the absence is reported neither as a missing capability nor as an unmatched request. The base decides nothing else about the step: when it applies, what it shows, what kind of unit it precedes, and how it ends are the entry content's own behaviour. The rule is stated once, in the staged-step guideline (section 1.5); the routing document cites that guideline and its routing section holds no copy of the rule. - `inst-rr-carry-before-build`
4. [ ] - `p1` - **IF** the request is to create a new project, **or** to add a unit to a project that already holds applied templates - `inst-rr-if-create`
   1. [ ] - `p1` - **RETURN** the scaffolding entry point (`cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`) as the capability that serves the request. Both requests go there for the same reason: whether a named unit has a template of its own is a fact of the installed inventory, and the scaffolding flow is what reads it - it already handles a target that is already a project by omitting the seed. Routing an add-a-unit request straight to an applied template's own skills would answer the inventory's question without asking it. - `inst-rr-return-scaffolding`
5. [ ] - `p1` - **IF** the request is to see which templates are registered, to register or refresh a source of templates, or to remove a template or a source - `inst-rr-if-setup`
   1. [ ] - `p1` - **RETURN** the setup entry point (`cpt-frontx-flow-ai-project-scaffolding-setup`) as the capability that serves the request. - `inst-rr-return-setup`
6. [ ] - `p1` - **IF** the request is to check a project's user interface - `inst-rr-if-verify`
   1. [ ] - `p1` - **RETURN** the verification entry point (`cpt-frontx-flow-ai-project-scaffolding-verify-interface`) as the capability that serves the request. - `inst-rr-return-verify`
7. [ ] - `p1` - **IF** the request matches no capability the framework declares - `inst-rr-if-unmatched`
   1. [ ] - `p1` - **RETURN** that no declared capability serves the request, naming the capabilities the framework does declare. - `inst-rr-return-unmatched`
8. [ ] - `p1` - **RETURN** the declared capability that serves the request. - `inst-rr-return-capability`

### Set Up Templates and Sources

- [ ] `p1` - **ID**: `cpt-frontx-flow-ai-project-scaffolding-setup`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- A person asks which templates are available; the setup entry point checks that the `frontx` executable is present, reports its version, lists the registered templates in plain words, each presented as the registered-template wording states it, and says so plainly when none is registered.
- A person asks to register a source of templates, or the default-source procedure asks for it on a yes; the entry point records the source, refreshes it, and tells the person what was registered.
- A refresh leaves a directly installed template alone, or finds a template the source no longer publishes; the entry point tells the person in plain words that the first was left as it is and that the second was kept.
- A refresh registers and skips nothing and no template is registered after it; the entry point tells the person that the source published no templates at that ref.
- A refresh skips a template; the refresh continues, and the entry point tells the person in plain words which template was not added and why, and, only when its identity is already installed from a different address, which installed template was kept, relaying the remedy the CLI's reason gives.
- A person explicitly asks to remove a template or a source; the entry point names in plain words what will go, states that existing projects are unaffected, asks once, and on a yes runs the CLI command.

**Error Scenarios**:
- The `frontx` executable cannot be run: the person is told in plain words that the command-line tool is not available, and no further command is invoked.
- A source command exits non-zero: the entry point relays the CLI's own reported reason as worded, invokes no further command for that source and does not retry.
- The person declines the removal confirmation: nothing is removed.

**Steps**:
1. [ ] - `p1` - The person states a setup request and the agent host invokes the setup entry point. - `inst-su-invoke`
2. [ ] - `p1` - The entry point checks that the CLI is present and learns its version by running `frontx version`, and carries the version into what it tells the person. - `inst-su-check-cli`
3. [ ] - `p1` - **IF** `frontx version` cannot be run - `inst-su-if-no-cli`
   1. [ ] - `p1` - **RETURN** in plain words that the `frontx` command-line tool is not available on this machine, invoking no other `frontx` command. - `inst-su-return-no-cli`
4. [ ] - `p1` - The entry point obtains the registered templates by running `frontx list --json`, never by reading the CLI's inventory storage, and tells the person which templates are registered in plain words, presenting each as the registered-template wording states it (`cpt-frontx-algo-ai-project-scaffolding-present-registered-template`); when none is registered it says so. - `inst-su-list-templates`
5. [ ] - `p1` - **IF** the person asks to register a source of templates, or the default-source procedure (`cpt-frontx-algo-ai-project-scaffolding-default-source-trigger`) calls for it - `inst-su-if-register`
   1. [ ] - `p1` - Run `frontx source add <address>` with the address the person gave, or with the address read from the default source resource when the default-source procedure is the caller, and then `frontx source refresh <source identity> --json` for the source just recorded, where the source identity is the address without its `@ref` segment and is the `name` of the source's `frontx source list --json` record. - `inst-su-add-and-refresh`
   2. [ ] - `p1` - **IF** either command exits non-zero - `inst-su-if-source-failed`
      1. [ ] - `p1` - **RETURN** the CLI's reported reason as worded - for `frontx source refresh`, the `error` of each record of its `--json` output, an array with one record per refreshed source, whose `status` is `failed`, or the message it reported when it printed no record; for `frontx source add`, the message the command reported - invoking no further command for that source and no retry. - `inst-su-return-source-failed`
   3. [ ] - `p1` - **FOR EACH** `skipped` entry of each record of the refresh's `--json` output, an array with one record per refreshed source - `inst-su-foreach-skip`
      1. [ ] - `p1` - Tell the person in plain words which template was not added and why: say what it is for from the record's `description`, or, when `description` is absent, name it by the record's `name`, or by its `address` when `name` is absent too, saying that it declares no description or could not be read; when the record carries `heldFrom`, the identity is already installed from another address, so say that the one already installed was kept, describing it from its own `frontx list --json` record, the one whose `name` equals the skipped record's `name`, and relay the remedy the record's `reason` states, worded as the CLI worded it, suggesting no other, which is not a proposal of removal, because the first registered wins and the refresh continued, and uninstall nothing unless the person's own words then ask for it; when the record carries no `heldFrom`, claim no kept template, relay the record's `reason` as the CLI worded it, and assume nothing about why the template was not added. - `inst-su-relay-skip`
   4. [ ] - `p1` - **FOR EACH** identity in a record's `leftAlone` - `inst-su-foreach-left-alone`
      1. [ ] - `p1` - Tell the person in plain words that this template was installed directly and was left as it is, presenting it as the registered-template wording states it. - `inst-su-relay-left-alone`
   5. [ ] - `p1` - **FOR EACH** identity in a record's `leftSource` - `inst-su-foreach-left-source`
      1. [ ] - `p1` - Tell the person in plain words that the source no longer publishes this template and that it was kept, presenting it as the registered-template wording states it. - `inst-su-relay-left-source`
   6. [ ] - `p1` - **IF** a record's `registered` and `skipped` are both empty and `frontx list --json` shows no template registered after the refresh - `inst-su-if-nothing-registered`
      1. [ ] - `p1` - Tell the person that the source published no templates at that ref. - `inst-su-relay-nothing-registered`
   7. [ ] - `p1` - Tell the person which templates the refresh registered, presenting each as the registered-template wording states it. - `inst-su-report-registered`
6. [ ] - `p1` - **IF** the person's own request asks to remove a template or a source - `inst-su-if-remove`
   1. [ ] - `p1` - Carry out the removal algorithm (`cpt-frontx-algo-ai-project-scaffolding-remove-on-request`). - `inst-su-remove`
7. [ ] - `p1` - **RETURN** what was done, in plain words. - `inst-su-return-done`

### Verify a Project's Interface

- [ ] `p1` - **ID**: `cpt-frontx-flow-ai-project-scaffolding-verify-interface`

**Actor**: `cpt-frontx-actor-project-developer`

**Success Scenarios**:
- A person asks for a project's user interface to be checked, or the scaffolding flow reaches a covering skill's declared check performed in a browser; the verification entry point verifies what the covering skills of the applied templates declare, walking the running interface with its driver and reporting the verification checklist's categories one by one.

**Error Scenarios**:
- The walk or any checklist category reports a failure: the project is reported as not verified, the failure's own output is relayed unreinterpreted, and no correction retry is attempted.

**Steps**:
1. [ ] - `p1` - The person asks for a project's interface to be checked, or the scaffolding entry point reaches a covering skill's declared check performed in a browser, and the agent host invokes the verification entry point. - `inst-vi-invoke`
2. [ ] - `p1` - The entry point reads the verification checklist (`frontx_verification_checklist`) shipped beside its document, and runs the walk driver shipped beside its document over the running project. - `inst-vi-walk`
3. [ ] - `p1` - The entry point reports the result against the checklist, one category at a time, claiming a pass only for what the walk's own result establishes. - `inst-vi-report-checklist`
4. [ ] - `p1` - **IF** the walk or a checklist category reports a failure - `inst-vi-if-failed`
   1. [ ] - `p1` - **RETURN** the project as **not verified**, relaying the failure's own output unreinterpreted; no correction retry is attempted. - `inst-vi-return-failed`
5. [ ] - `p1` - **RETURN** the project as verified, with the checklist report. - `inst-vi-return-verified`

## 3. Processes / Business Logic (CDSL)

Internal system functions and procedures called by actor flows above.

### Select the Application Set from Intent and Declared Descriptions

- [ ] `p1` - **ID**: `cpt-frontx-algo-ai-project-scaffolding-select-templates`

**Input**: The developer's stated intent; the installed-template inventory as obtained over the command surface, each entry carrying identity, pinned reference, the description its manifest declares (absent when the entry declares none), and the marker set when the entry's stored manifest no longer satisfies the manifest contract; and the set of template identities already applied in the target directory.

**Output**: An application plan - at most one seed selection, an ordered list of further distinct templates to add, the identities dropped as already applied, the units the intent names inside a selected or already-applied template's own ground that selection itself did not deliver, each **provisionally** attributed to the template whose description claims that ground, and the residual intent no selected template's description covers and no selected or already-applied template's ground contains - or a refusal naming which of the four refusal reasons applies: nothing installed, nothing matched, nothing establishes the project, or a choice required. The unit attributions are the plan's best reading of the descriptions, not a resolved ownership fact: realization re-resolves each against the applied bundles' declared roles and may find no cover.

**Steps**:
1. [ ] - `p1` - Receive the intent, the inventory, and the already-applied identities. - `inst-st-receive`
2. [ ] - `p1` - **IF** the inventory carries no entry - `inst-st-if-empty`
   1. [ ] - `p1` - **RETURN** a refusal: selection has nothing to choose from, and a template must be installed first. - `inst-st-return-empty`
3. [ ] - `p1` - Partition the inventory into three classes: the entries that declare a description, which alone are candidates because a template that describes nothing offers nothing to match an intent against; the entries that conform and declare none; and the entries whose stored manifest no longer satisfies the manifest contract. Keep the last two apart when recording them as not considered - a conforming template that declares nothing is working as intended and is simply unselectable from an intent, whereas a broken manifest is a repairable installation whose remedy is reinstalling that template. - `inst-st-partition`
4. [ ] - `p1` - **IF** no entry declares a description - `inst-st-if-no-candidates`
   1. [ ] - `p1` - **RETURN** a refusal: nothing matched, listing the installed templates each with its own reason for being skipped - declaring no description, or carrying a manifest that no longer satisfies the contract, the latter naming reinstalling that template as the remedy. - `inst-st-return-no-candidates`
5. [ ] - `p1` - Match the intent against each candidate's declared description, treating the description as the template's own statement of what it establishes and what it contributes, and special-casing no identity, namespace, or naming pattern. - `inst-st-match`
6. [ ] - `p1` - **IF** no candidate's declared description matches any part of the intent - `inst-st-if-no-match`
   1. [ ] - `p1` - **RETURN** a refusal: nothing matched, listing the candidates considered and those skipped, each with its own reason - declaring no description, or an unreadable manifest with reinstallation as its remedy; no nearest-match is chosen. - `inst-st-return-no-match`
7. [ ] - `p1` - **IF** the target directory holds no applied template, select as the seed selection the single candidate whose declared description matches the project-establishing part of the intent. - `inst-st-select-seed`
8. [ ] - `p1` - **IF** the target directory holds no applied template and no candidate's declared description matches the project-establishing part of the intent, even though some candidate matches a supplemental part - `inst-st-if-no-establishing-match`
   1. [ ] - `p1` - **RETURN** a refusal: nothing establishes the project. Name the supplemental candidates that did match and state that none of them claims to establish a project, so a plan built from them would carry no seed and lay no ground - and a supplemental template contributes *to* a project, leaving nothing for it to contribute to. The refusal rests on that alone and claims nothing about what the CLI's add command would do with such a directory. Ask the developer to install a template that establishes a project, or to restate the intent. Nothing is guessed and no files are written. - `inst-st-return-no-establishing-match`
9. [ ] - `p1` - **IF** two or more candidates match the project-establishing part of the intent indistinguishably - `inst-st-if-ambiguous`
   1. [ ] - `p1` - **RETURN** a refusal: a choice is required, naming each tied candidate with its declared description, because guessing between them would write a project the developer did not ask for. - `inst-st-return-ambiguous`
10. [ ] - `p1` - **FOR EACH** remaining part of the intent, select at most one candidate whose declared description matches it, skipping any candidate already in the plan - a template contributes to a project once, so a part of the intent that repeats a unit the plan already covers adds no second application. A part that names a unit is matched here like any other part and is not set aside as per-unit work before it has been offered to selection, because whether a unit has a template of its own is a fact of the installed inventory and not of the unit's size. Record every part this step delivers, and the identity it selected to deliver it, as the set `inst-st-record-unit-work` excludes from; the precedence this establishes is stated in `cpt-frontx-dod-ai-project-scaffolding-single-application-per-identity`. - `inst-st-select-further`
    1. [ ] - `p1` - **IF** two or more candidates match that part of the intent indistinguishably - `inst-st-if-ambiguous-further`
       1. [ ] - `p1` - **RETURN** the same choice-required refusal the project-establishing tie returns, naming the part of the intent in question and each tied candidate with its declared description. A supplemental contribution is not a lesser decision: picking arbitrarily between two templates that both claim to contribute the same thing applies one the developer never chose, and the identity applied is the one the project then carries in provenance. - `inst-st-return-ambiguous-further`
11. [ ] - `p1` - Drop from the plan every selected identity already applied in the target directory, recording it as already applied, because re-applying an identity claims ground that identity already occupies and the CLI refuses the whole operation. Dropping the identity from the plan does **not** remove it, or the parts of the intent it was selected to deliver, from the exclusion set `inst-st-select-further` recorded: the identity is already applied, so the unit it claims is already delivered, and a unit delivered by an application is never per-unit work whether that application is in this plan or predates it. - `inst-st-drop-applied`
12. [ ] - `p1` - **FOR EACH** part of the intent that names a unit within a selected or already-applied template's own ground **and that the exclusion set carries no selected identity for**, record it as one unit of per-unit work **provisionally** attributed to that template - one record per unit the intent names, so an intent naming several units of one kind yields several records against the single application that owns their ground. The exclusion set is the one `inst-st-select-further` recorded and `inst-st-drop-applied` left intact, so it is read here rather than the plan: an identity dropped as already applied is absent from the plan and still delivered the unit, and reading the plan would record that unit a second time. The precedence this enforces, and why delivery by a template of its own outranks per-unit work, is stated in `cpt-frontx-dod-ai-project-scaffolding-single-application-per-identity`. Per-unit work is what is left after selection: the units for which no separate template identity exists at all. The attribution is provisional because this algorithm's only evidence is what the templates' descriptions say about the ground they establish; it holds no bundle contents. The authoritative answer comes at realization, where the covering capability is looked up by declared role in the applied template's own bundle (`cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`), and a unit no bundle covers takes the explicit no-covering-skill branch there rather than being forced onto the template this step guessed. - `inst-st-record-unit-work`
13. [ ] - `p1` - Record as the residual intent every part of the intent no selected template's declared description covers and no selected or already-applied template's ground contains, so that per-unit work the flow goes on to realize is not reported as work left undone. - `inst-st-record-residual`
14. [ ] - `p1` - **RETURN** the application plan: the seed selection if any, the ordered further templates, the identities dropped as already applied together with the parts of the intent each was selected to deliver, the per-unit work provisionally attributed to each template, and the residual intent. - `inst-st-return-plan`

### Report the Applied Set from Project Provenance

- [ ] `p1` - **ID**: `cpt-frontx-algo-ai-project-scaffolding-report-provenance`

**Input**: The target directory whose apply commands reported success.

**Output**: The applied set as recorded by the CLI - each applied template's identity, the version it was applied from, and its re-resolvable source address - or a report that the applied set could not be confirmed.

**Steps**:
1. [ ] - `p1` - Read the target directory's provenance record set, written by the CLI's provenance recorder (`cpt-frontx-feature-composed-provenance`), through the filesystem handoff DESIGN §3.4 sanctions in the package-reads-project direction. - `inst-rp-read`
2. [ ] - `p1` - **IF** the record set is absent or cannot be read - `inst-rp-if-unreadable`
   1. [ ] - `p1` - **RETURN** that the applied set could not be confirmed, naming the target directory; report no applied set that was not read. - `inst-rp-return-unreadable`
3. [ ] - `p1` - Report one entry per record - identity, applied-from version, and source address - as the authoritative applied set, in place of restating what the plan intended to apply. - `inst-rp-report-records`
4. [ ] - `p1` - **RETURN** the reported applied set. - `inst-rp-return-set`

### Add or Refresh the Default Source When a Request Calls for It

- [ ] `p1` - **ID**: `cpt-frontx-algo-ai-project-scaffolding-default-source-trigger`

**Input**: A request to create a project; the registered templates as listed by `frontx list --json`; the result of selection when it ran; the registered sources as listed by `frontx source list --json`; the default source resource (`frontx_default_source`).

**Output**: The default source added and refreshed, or a refresh run, or nothing changed - in each case only on the person's yes.

**Steps**:
1. [ ] - `p1` - Read the default source address from the default source resource's `address` key, the only place the content names a source; the default source is registered when a `frontx source list --json` record's `name` equals the source identity of that address, the address without its `@ref` segment, and its `ref` equals that address's ref; a record with that `name` and a different `ref` is not the default source as the resource states it, so the default source is treated as not registered, and on the person's yes `frontx source add` with the resource's address repoints the registered source to that ref before the refresh. - `inst-ds-read-address`
2. [ ] - `p1` - **IF** a project is requested and no templates are registered - `inst-ds-if-none-registered`
   1. [ ] - `p1` - Ask the person one plain-language question: whether to add the default source of templates, saying that templates will be fetched from it. - `inst-ds-ask-add`
   2. [ ] - `p1` - **IF** the person answers yes, carry out the setup flow's register-and-refresh step with the default address (`inst-su-add-and-refresh`), whether or not a source with the default source's identity is already registered: `frontx source add` then reports the source already registered at that ref, or that its ref changed, and in either case the refresh that follows registers the templates it finds missing; **ELSE** add nothing, fetch nothing and run no source command. - `inst-ds-add-on-yes`
3. [ ] - `p1` - **IF** templates are registered but none matches the request and the default source is not among the registered sources - `inst-ds-if-none-match-unregistered`
   1. [ ] - `p1` - Offer to add the default source in plain words and add it, with its refresh, only when the person says yes; it is never added unasked. - `inst-ds-offer-add`
4. [ ] - `p1` - **IF** templates are registered but none matches the request and the default source is registered - `inst-ds-if-none-match-registered`
   1. [ ] - `p1` - Offer a refresh of the default source in plain words and run `frontx source refresh <source identity> --json` only when the person says yes, reading its output as the setup flow reads a refresh's output; a refresh is never run automatically. - `inst-ds-offer-refresh`
5. [ ] - `p1` - **RETURN** to the caller, which re-reads the registered templates when a source was added or refreshed. - `inst-ds-return`

### Present a Registered Entry in Plain Words

- [ ] `p1` - **ID**: `cpt-frontx-algo-ai-project-scaffolding-present-registered-template`

**Input**: One record of `frontx list --json`: its `name`, its description (absent when the template declares none), `manifestUnreadable` (present only when its stored manifest cannot be read), `registeredAt`, `registeringSource` (absent for a directly installed template), and `ref`.

**Output**: One plain-language presentation of the registered template.

**Steps**:
1. [ ] - `p1` - Lead with the record's description. - `inst-pt-lead-description`
2. [ ] - `p1` - **IF** the record carries no description, present it by its `name` in place of the description, saying that it declares no description, so it cannot be chosen from a stated intent. - `inst-pt-no-description`
3. [ ] - `p1` - **IF** the record carries `manifestUnreadable`, present it by its `name` in place of the description, saying that its stored manifest cannot be read and that reinstalling it fixes that. - `inst-pt-unreadable`
4. [ ] - `p1` - Follow it with `fetched on <date> from <source>`, the date taken from `registeredAt` and the source from `registeringSource`; for a directly installed record, which carries no `registeringSource`, the source is the address the record itself carries. - `inst-pt-fetched`
5. [ ] - `p1` - Always state a revision, labelled `revision`, taken from the record's `ref`: the first seven characters when `ref` is a full commit id, otherwise `ref` as it is. - `inst-pt-revision`
6. [ ] - `p1` - **RETURN** the presentation. - `inst-pt-return`

### Remove on Explicit Request Only

- [ ] `p1` - **ID**: `cpt-frontx-algo-ai-project-scaffolding-remove-on-request`

**Input**: The person's own request to remove a named template or source; the registered templates and sources as listed by `frontx list --json` and `frontx source list --json`.

**Output**: The CLI's removal carried out after one confirmation, or nothing removed.

**Steps**:
1. [ ] - `p1` - Enter this algorithm only when the person's own words ask to remove a template or a source; no flow, algorithm or state of this feature proposes, suggests or offers removal on its own. Relaying the remedy that a skipped record's `reason` states, worded as the CLI worded it, is not a proposal of removal by the setup entry point, which runs no removal command until the person's own words ask for it. - `inst-rm-explicit-only`
2. [ ] - `p1` - Say in plain words what will go, naming each template by what its description says it is for and never by identity or commit; for a source, name the templates it registered the same way and say which of them stay and which go according to the person's request. - `inst-rm-name-by-description`
3. [ ] - `p1` - **IF** a template has no readable description, name it by its template identity, saying that it has no description. - `inst-rm-name-no-description`
4. [ ] - `p1` - State that projects already created from the templates are unaffected. - `inst-rm-state-unaffected`
5. [ ] - `p1` - Ask one confirmation question, once. - `inst-rm-confirm-once`
6. [ ] - `p1` - **IF** the person declines - `inst-rm-if-declined`
   1. [ ] - `p1` - **RETURN** with nothing removed and no command invoked. - `inst-rm-return-declined`
7. [ ] - `p1` - Run the CLI command that matches the request: `frontx uninstall <template identity>` for a template, where the template identity is the `name` of its `frontx list --json` record, and `frontx source remove <source identity>` for a source, where the source identity is the `name` of its `frontx source list --json` record, adding `--with-templates` only when the person asked for the templates the source registered to go as well. - `inst-rm-run`
8. [ ] - `p1` - **IF** the command exits non-zero - `inst-rm-if-refused`
   1. [ ] - `p1` - **RETURN** the CLI's reported reason as worded, without a retry. - `inst-rm-return-refused`
9. [ ] - `p1` - **RETURN** in plain words what was removed. - `inst-rm-return-done`

## 4. States (CDSL)

### Application Plan Lifecycle

- [ ] `p2` - **ID**: `cpt-frontx-state-ai-project-scaffolding-plan-lifecycle`

**States**: REQUESTED, INVENTORY_READ, PLANNED, SEEDED, EXTENDED, APPLIED_REPORTED, REALIZED, VERIFIED, REFUSED

`APPLIED_REPORTED` is named for what it reports: the applied set has been read back from provenance, and the flow continues into realization. It is not terminal, and naming it `REPORTED` would suggest the developer has been handed a finished result while the units the intent named are still missing. `VERIFIED` is the terminal success state, reached only once the applied templates' own declared verification has passed over the units created.

**Initial State**: REQUESTED

**Transitions**:
1. [ ] - `p1` - **FROM** REQUESTED **TO** INVENTORY_READ **WHEN** the installed-template inventory and the target directory's already-applied set have been obtained over the command surface. - `inst-pl-req-inventory`
2. [ ] - `p1` - **FROM** INVENTORY_READ **TO** PLANNED **WHEN** selection returns an application plan carrying at least one template to apply. - `inst-pl-inventory-planned`
3. [ ] - `p1` - **FROM** INVENTORY_READ **TO** REFUSED **WHEN** selection returns a refusal - nothing installed, nothing matched, or a choice required; no command that writes files has been invoked. - `inst-pl-inventory-refused`
4. [ ] - `p1` - **FROM** PLANNED **TO** SEEDED **WHEN** the plan's seed selection has been applied by the CLI's seed command exiting successfully, or the plan carried no seed selection because the target already holds applied templates. - `inst-pl-planned-seeded`
5. [ ] - `p1` - **FROM** PLANNED **TO** REFUSED **WHEN** the seed command exits non-zero; the CLI's reported reason is relayed and no add command is invoked. - `inst-pl-planned-refused`
6. [ ] - `p1` - **FROM** SEEDED **TO** EXTENDED **WHEN** every further template in the plan has been applied by the CLI's add command exiting successfully. - `inst-pl-seeded-extended`
7. [ ] - `p1` - **FROM** SEEDED **TO** REFUSED **WHEN** an add command exits non-zero; the templates applied before the failure are named and no further add command is invoked. - `inst-pl-seeded-refused`
8. [ ] - `p1` - **FROM** EXTENDED **TO** APPLIED_REPORTED **WHEN** the applied set has been read from the target directory's provenance record set and reported. - `inst-pl-extended-reported`
9. [ ] - `p1` - **FROM** EXTENDED **TO** REFUSED **WHEN** the provenance record set is absent or unreadable after every apply command reported success; the applied set is reported as unconfirmed, the target directory is named, and no realization is attempted. - `inst-pl-extended-unconfirmed`
10. [ ] - `p1` - **FROM** APPLIED_REPORTED **TO** REALIZED **WHEN** every unit the plan attributed to an applied template's ground has either been created through that template's activated extension skill and filled with the content the intent states for it, or been recorded as residual for want of a covering extension skill; the residual work is reported with the realized units. - `inst-pl-reported-realized`
11. [ ] - `p1` - **FROM** APPLIED_REPORTED **TO** REFUSED **WHEN** realizing a unit fails; the units realized before the failure are named, no further unit is realized, and no correction retry is attempted. - `inst-pl-reported-refused`
12. [ ] - `p1` - **FROM** REALIZED **TO** VERIFIED **WHEN** the verification each covering extension skill declares has passed over the units it created, a declared check performed in a browser having been conducted through the verification entry point; this is the terminal success state, and only from it is scaffolding reported complete. - `inst-pl-realized-verified`
13. [ ] - `p1` - **FROM** REALIZED **TO** REFUSED **WHEN** a declared verification reports failure; the project is reported as applied and realized but not verified, that verification's own output is relayed unreinterpreted, and no correction retry is attempted. - `inst-pl-realized-refused`

## 5. Definitions of Done

### Declared Agent Entry Points

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-declared-skill-surface`

The system **MUST** expose the top-level routing entry point (`frontx_skill`), the setup entry point (`frontx_setup`), the scaffolding entry point (`frontx_project_scaffolding`) and the verification entry point (`frontx_ui_verification`) as manifest resources of kind `skill` with `frontx_`-prefixed identifiers, frontmatter names `ecosystem`, `setup`, `project-scaffolding` and `ui-verification`, and non-empty applicability metadata in each resource document, extending the existing top-level resource with the routing responsibility rather than declaring a second resource under the same top-level name; **MUST** declare the default source as one data resource that is not an entry point (`frontx_default_source`, `sources/default-source.json`, `userEditable` `true`) holding the one address the setup entry point reads; **MUST** ship the verification checklist and the walk driver with the verification entry point; and **MUST** keep every entry-point document, the guideline and the data resource free of any concrete template, solution, or framework name so the solution-agnostic admission check passes (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-route-request`
- `cpt-frontx-flow-ai-project-scaffolding-setup`
- `cpt-frontx-flow-ai-project-scaffolding-verify-interface`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`
- `cpt-frontx-ai-tooling-component-framework`

**Constraints**: `cpt-frontx-ai-tooling-constraint-zero-solution-content` - the entry points carry the selection mechanism, and the installed templates carry the names it selects among.

**Touches**:
- Entities: `Content manifest`
- Resource shape: four `resources[]` entries of `kind` `skill` with `entryPoint` `true`, each `path` addressing a shipped document at a path Git does not ignore, and one `kind` `data` entry with `entryPoint` `false` and `userEditable` `true` addressing `sources/default-source.json`
- No API surface; no persistent database

**Verifiable clauses**:
- [ ] The four entry points appear in the shipped manifest as `kind` `skill`, `entryPoint` `true`, with the identifiers `frontx_skill`, `frontx_setup`, `frontx_project_scaffolding` and `frontx_ui_verification`, unique within the manifest, and their documents carry the frontmatter names `ecosystem`, `setup`, `project-scaffolding` and `ui-verification`
- [ ] Each entry point's document carries non-empty applicability metadata in its frontmatter
- [ ] Each declared `source` exists on disk at a path Git does not ignore
- [ ] `frontx_default_source` is declared with `entryPoint` `false` and `userEditable` `true`, its identifier contains none of the words template, solution or screenset, and its document is a JSON object with the single key `address`
- [ ] The verification checklist and the walk driver ship in the directory of the verification entry point's document, and the scaffolding entry point's directory holds neither
- [ ] No entry-point document, guideline, data resource or manifest entry names a concrete template, solution, or framework

### Selection Is Description-Matched over the Local Inventory Only

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-description-matched-selection`

The system **MUST** select the templates to apply by matching the developer's stated intent against the descriptions installed templates declare in their manifests, over the local template inventory obtained through the CLI command surface and no other source, special-casing no template identity or namespace; and **MUST** refuse - reporting nothing installed, nothing matched, or a choice required, and writing no files - rather than choosing a nearest match, consulting any remote source, or falling back to a template name built into the AI tooling (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`
- `cpt-frontx-algo-ai-project-scaffolding-select-templates`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`
- `cpt-frontx-component-cli-template-resolver`

**Constraints**: (none owned by this feature)

**Touches**:
- Entities: `Template`
- No API surface; no persistent database

### The AI Tooling Drives Scaffolding Only Through the Command Surface

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-command-surface-only`

The system **MUST** apply every selected template by invoking the installed `frontx` executable's seed and add commands, and **MUST NOT** import `@gears-frontx/cli`, read the CLI's inventory storage, materialize or modify any project file as part of applying a template, or reproduce any part of resolution, assembly, conflict checking, or provenance writing - relaying each command's own reported reason on a non-zero exit and stopping rather than retrying in a correction loop. Content placed into a unit an activated extension skill has just created, following that skill's conventions, is not an application and is outside this prohibition: the unit's structure comes from the template's own skill, no template is applied a second time, and the base content holds no code path that writes any of it, so no second assembler comes into existence (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`
- `cpt-frontx-component-cli-assembler`

**Constraints**: `cpt-frontx-ai-tooling-constraint-orchestrates-not-reimplements` - the rule that the framework orchestrates rather than reimplements a CLI engine applies to the assembler on this path exactly as it applies to the change-set engine on the upgrade path.

**Touches**:
- Entities: `Template`, `Assembly`
- Command surface: the built `frontx` executable's listing, seed, and add commands (`cpt-frontx-interface-cli`)
- No API surface; no persistent database

### At Most One Application per Template Identity

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-single-application-per-identity`

The system **MUST** plan at most one application per template identity per project - dropping and reporting as already applied any selected identity the target directory's provenance already records, and never planning a second application of an identity already in the plan - and **MUST** realize repetition of a unit within an applied template's own ground by driving that template's activated extension skills once per unit, rather than by a further application, because a second application of one identity re-claims ground that identity already occupies and the CLI refuses the whole operation. Attributing the repetition is therefore not where the obligation ends: the units are carried out, and only a unit whose ground no activated extension skill covers is handed back as residual (`target`).

The at-most-once rule is per identity and never per unit, so it **MUST NOT** be read as a rule that units are always realized inside an already-selected template's ground. This is the precedence rule the selection algorithm and the shipped entry-point document both enforce, and it is stated here: where the intent names a unit that a distinct installed template's own description claims, the system **MUST** offer that unit to selection before any per-unit attribution, **MUST** plan it as an application of that template, and **MUST NOT** also record it as per-unit work - including where that template is dropped from the plan because it is already applied, since a unit an application delivers is delivered whether the application is planned now or predates the plan. Delivery by a template of its own outranks per-unit work because it is what gives the unit its own declared ownership boundary, its own version line, and its own upgrade cadence, none of which a unit created inside another template's ground has; recording the unit both ways would plan it twice, once as ground to be applied and once as work to be improvised into ground. The per-unit path covers what selection could not: units for which the inventory offers no template of their own (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`
- `cpt-frontx-algo-ai-project-scaffolding-select-templates`
- `cpt-frontx-state-ai-project-scaffolding-plan-lifecycle`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`
- `cpt-frontx-component-ai-extension-host`
- `cpt-frontx-component-cli-conflict-checker`

**Constraints**: (none owned by this feature)

**Touches**:
- Entities: `Template`, `OwnershipBoundary`, `ProjectProvenance`, `AiExtension`
- No API surface; no persistent database

### The Applied Set Is Reported from Provenance

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-provenance-reported`

The system **MUST** report the applied set after applying by reading the target directory's provenance record set and surfacing each record's identity, applied-from version, and source address, and **MUST** report that the applied set could not be confirmed - rather than restating what the plan intended to apply - when that record set is absent or unreadable after a command reported success (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`
- `cpt-frontx-algo-ai-project-scaffolding-report-provenance`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`
- `cpt-frontx-component-cli-provenance-recorder`

**Constraints**: (none owned by this feature)

**Touches**:
- Entities: `ProjectProvenance`
- Filesystem handoff: the CLI-written provenance record set, read in the package-reads-project direction (DESIGN §3.4)
- No API surface; no persistent database

### The Ecosystem Is Enabled for Intent-Driven Scaffolding

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-ecosystem-enabled`

The system **MUST** leave the ecosystem in a state where the capability is reachable and correctly described. A capability that selects on declared descriptions demonstrates nothing while nothing declares one, and the manifest contract makes the description optional, so something has to declare it for the capability to be shown working. This repository publishes no template (`cpt-frontx-cli-adr-template-acquisition-and-location`), so the demonstration rests on fixture template manifests the package's own tests author, which is what this repository can verify on its own. That a published template declares a description is review-held in the repository that publishes it, which owns it; nothing here can check it and nothing here should claim to. And this repository's own developer documentation describes scaffolding as an operation an AI tooling capability drives from a stated intent alongside the direct CLI path, replacing any statement that scaffolding is not an AI tooling capability, since a document contradicting the architecture is a defect even where the code is right (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`

**Constraints**: (none owned by this feature)

**Touches**:
- Entities: `Template`
- Resource shape: the manifest description a template declares, in a fixture manifest the package's tests author (schema owned by `cpt-frontx-feature-template-manifest`)
- Developer documentation: the repository's quick-start description of which operations an AI tooling capability drives
- No API surface; no persistent database

**Verifiable clauses**:
- [ ] The framework's own tests demonstrate description-based selection over fixture template manifests they author, so the demonstration depends on no template published from anywhere
- [ ] No developer document states that scaffolding is not an AI tooling capability
- [ ] The developer documentation names the routing and scaffolding entry points as the intent-driven path, and the direct `frontx` commands as the path that remains available unchanged

### The Setup Entry Point Drives Registration Only Through the Command Surface

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-setup-command-surface`

The system **MUST** have the setup entry point check that the `frontx` executable is present and its version through `frontx version`, list registered templates through `frontx list --json`, and register, refresh and remove sources and templates only through the `source add`, `source list`, `source refresh`, `source remove` (with `--with-templates`) and `uninstall` commands; **MUST NOT** import `@gears-frontx/cli` or read the CLI's inventory storage; **MUST** relay each skipped template of a refresh to the person in plain words stating which template was not added and why - by its description, or by its name or address when it has none - and, only when its identity is already installed from a different address, which installed template was kept and the remedy the CLI's reason gives, suggesting no other; **MUST** tell the person which templates a refresh left alone as directly installed and which the source no longer publishes and were kept, and, when a refresh registered and skipped nothing and no template is registered after it, that the source published no templates at that ref; and **MUST** relay a failing command's reported reason as worded without a retry (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-setup`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`
- `cpt-frontx-feature-template-resolution`

**Constraints**: `cpt-frontx-ai-tooling-constraint-orchestrates-not-reimplements` - the framework runs the CLI and reproduces none of what its commands do.

**Touches**:
- Entities: `Template`
- Command surface: the built `frontx` executable's `version`, `list`, `source` and `uninstall` commands (`cpt-frontx-interface-cli`)
- No API surface; no persistent database

**Verifiable clauses**:
- [ ] The setup document directs the agent to run `frontx version`, `frontx list --json`, `frontx source add`, `frontx source refresh` and, on explicit request only, `frontx uninstall` and `frontx source remove`
- [ ] The setup document directs the agent to tell the person, for each template a refresh left alone or the source no longer publishes, that it was left as it is or kept, and that the source published no templates at that ref when the refresh registered and skipped nothing and none is registered
- [ ] The setup document directs the agent to tell the person, for each skipped template of a refresh, which template was not added and why, naming it by its description, or by its name or address when it has none, and, only when the identity is held from another address, which installed template was kept
- [ ] The framework imports nothing from `@gears-frontx/cli` and reads none of its storage

### The Default Source Is Added Only When a Request Calls for It

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-default-source-trigger`

The system **MUST** add and refresh the framework's default source when a project is requested and no templates are registered, after one plain-language yes and never before, whether or not a source with the default source's identity is already registered; **MUST** offer it, never adding it unasked, when templates are registered but none matches and the default source is not registered, the default source counting as registered only when a registered source carries both the source identity and the ref of the default address; **MUST** offer a refresh, never running one automatically, when the default source is registered and nothing matches; and **MUST** read the default source address from the default source resource and from nowhere else (`target`).

**Implements**:
- `cpt-frontx-algo-ai-project-scaffolding-default-source-trigger`
- `cpt-frontx-flow-ai-project-scaffolding-setup`
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`

**Constraints**: `cpt-frontx-ai-tooling-constraint-zero-solution-content` - the content carries one source address as data and no template.

**Touches**:
- Entities: `Content manifest`, `Template`
- Resource shape: `frontx_default_source`
- No API surface; no persistent database

**Verifiable clauses**:
- [ ] The setup document directs the agent to read the address from the default source data file, run `frontx source add` and then `frontx source refresh`, after one plain-language yes
- [ ] The setup document states that the default source is offered and never added unasked when templates exist but none matches and it is not registered, and that a refresh is offered and never run automatically when it is registered and nothing matches; the scaffolding document cites the setup procedure without restating its cases

### Registered Templates Are Presented in Plain Words

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-registered-entry-wording`

The system **MUST** present each registered template leading with its description, followed by `fetched on <date> from <source>` where the date is the record's `registeredAt` and the source its `registeringSource`, and always with a revision labelled `revision` taken from the record's `ref` - its first seven characters when `ref` is a full commit id, otherwise `ref` as it is; and **MUST** present a record that declares no description by its `name`, saying that it declares no description and so cannot be chosen from a stated intent, and a record whose stored manifest cannot be read by its `name`, saying so and that reinstalling it fixes that (`target`).

**Implements**:
- `cpt-frontx-algo-ai-project-scaffolding-present-registered-template`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`
- `cpt-frontx-feature-template-resolution`

**Constraints**: (none owned by this feature)

**Touches**:
- Entities: `Template`
- No API surface; no persistent database

### Removal Happens Only on Explicit Request

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-removal-explicit-only`

The system **MUST** remove a template or a source only when the person's own request asks for it and **MUST NOT** propose, suggest or offer removal on its own; **MUST** name what will go by what the templates' descriptions say they are for and never by identity or commit, except that a template with no readable description is named by its template identity, saying that it has no description; **MUST** state that existing projects are unaffected; **MUST** ask one confirmation; and **MUST** relay a refusal from the CLI as worded without a retry (`target`).

**Implements**:
- `cpt-frontx-algo-ai-project-scaffolding-remove-on-request`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`

**Constraints**: (none owned by this feature)

**Touches**:
- Entities: `Template`
- Command surface: `frontx uninstall` and `frontx source remove`
- No API surface; no persistent database

### Code Is Modified Only as Guided by an Applied Template

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-guided-modification-only`

The system **MUST** modify code only as guided by an applied template, inside ground that template owns, by following its covering extension skill; **MUST** state any remaining work to the person in plain language and offer a next step for it; and **MUST NOT** write that remaining work free-form into the project (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`
- `cpt-frontx-component-ai-extension-host`

**Constraints**: `cpt-frontx-ai-tooling-constraint-orchestrates-not-reimplements`

**Touches**:
- Entities: `Template`, `AiExtension`
- No API surface; no persistent database

### The Staged-Step Rule Is Stated Once in a Guideline

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-staged-step-guideline`

The system **MUST** state the staged-step rule (the steps an applied bundle declares to run before a unit is realized) once, in a guideline within the declared guidelines resource, **MUST** have the routing document and the scaffolding document each cite that guideline, and **MUST NOT** restate the rule in the routing section or in the scaffolding document (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-route-request`
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`

**Constraints**: (none owned by this feature)

**Touches**:
- Resource shape: one document under the declared `frontx_guidelines` directory resource
- No API surface; no persistent database

**Verifiable clauses**:
- [ ] The routing and scaffolding documents each name the guideline
- [ ] The routing section holds no copy of the rule

### Verification Is Its Own Entry Point

- [ ] `p1` - **ID**: `cpt-frontx-dod-ai-project-scaffolding-verification-entry-point`

The system **MUST** serve interface verification from its own entry point, which holds the verification checklist and the walk driver and reports against the checklist one category at a time; **MUST** verify what the covering skills of the applied templates declare, reached either from the scaffolding flow at a declared check performed in a browser or by routing a person's request to verify a project's interface; **MUST** have the scaffolding entry point conduct such a declared check through that entry point rather than carry the checklist or the driver; **MUST** state in that entry point's document the reporting rules the checklist's items depend on, which the scaffolding entry point's report cites and does not restate; and **MUST** report a project as not verified, relaying the failure's own output, when it fails (`target`).

**Implements**:
- `cpt-frontx-flow-ai-project-scaffolding-verify-interface`
- `cpt-frontx-flow-ai-project-scaffolding-scaffold-from-intent`

**Cites**:
- `cpt-frontx-ai-tooling-component-base-content`

**Constraints**: (none owned by this feature)

**Touches**:
- Resource shape: `frontx_ui_verification`, `frontx_verification_checklist`
- No API surface; no persistent database

**Verifiable clauses**:
- [ ] The verification document carries the checklist and driver references and the scaffolding document carries neither
- [ ] The scaffolding document directs the agent to conduct a covering skill's declared browser check through the verification entry point, and runs no browser check no covering skill declares
- [ ] The checklist states that every item traces to the verification document, except the items that apply only where the run was reached from the scaffolding flow, which cite the scaffolding document's Step 7
- [ ] The verification document states the reporting rules the checklist's items depend on - the coverage file, the reproduced coverage table, the address outcome, the per-category status walk and verdict line, the attempt record and the rules for published figures - and the scaffolding document cites them without restating them

## 6. Acceptance Criteria

- [ ] `architecture/features/ai-project-scaffolding/FEATURE.md` exists with all template sections in order.
- [ ] The framework declares a top-level routing entry point, a setup entry point, a scaffolding entry point and a verification entry point as `skill` resources with `frontx_`-prefixed identifiers, `entryPoint` `true`, and non-empty applicability metadata in each document, and one default source data resource that is not an entry point; the package's own validation suite asserts each declared `path` exists at a path Git does not ignore. (`target`)
- [ ] No entry-point document, guideline, data resource or manifest entry names a concrete template, solution, or framework, and the solution-agnostic admission check passes over the shipped resource bodies. (`target`)
- [ ] A request to see, register, refresh or remove templates or sources is routed to the setup entry point, and a request to check a project's interface to the verification entry point. (`target`)
- [ ] With no template registered, a project request leads to one plain-language question and the default source is added and refreshed only on a yes, whether or not a source with its identity is already registered; the default source counts as registered only when a registered source carries both its identity and its ref; with templates registered and none matching, the default source is offered and never added unasked when it is not registered, and a refresh is offered and never run automatically when it is. (`target`)
- [ ] The setup entry point tells the person, for each template a refresh skipped, which template was not added and why, and, only when its identity is already installed from a different address, which installed template was kept; it tells the person which templates were left alone as directly installed or kept after leaving the source, and that the source published no templates at that ref when nothing was registered or skipped and none is registered. (`target`)
- [ ] Registered templates are presented leading with the description, then `fetched on <date> from <source>`, and always a revision labelled `revision` - the first seven characters of a full commit `ref`, otherwise `ref` as it is; a template that declares no description, or whose stored manifest cannot be read, is presented by its name, saying which. (`target`)
- [ ] Removal is carried out only on the person's explicit request, naming what will go by what the descriptions say they are for, or by the template identity for a template with no readable description, stating that existing projects are unaffected, asking one confirmation, and relaying a refusal as worded without a retry; it is never proposed. (`target`)
- [ ] Code is modified only as guided by an applied template; remaining work is stated in plain language with a next step offered and is never written free-form. (`target`)
- [ ] The staged-step rule is stated in one guideline that the routing and scaffolding documents cite, and the routing section holds no copy of it. (`target`)
- [ ] Interface verification, its checklist, its driver and the reporting rules the checklist's items depend on belong to the verification entry point, and the scaffolding entry point conducts a covering skill's declared browser check through it and cites those reporting rules. (`target`)
- [ ] A request to add a unit to a project that already holds applied templates is routed to the scaffolding entry point rather than to an applied template's own skills, so the unit is offered to the installed inventory before any skill is driven. (`target`)
- [ ] Before the first unit of a request is realized on any route, the route checks the applied bundles it reads for a `skills` or `workflows` entry whose `stage` names that point; the entries that survived the composition's collision rule and carry the stage are handed the build in provenance order, all of them finishing before any unit is realized; when a step ends the turn the turn ends with no unit built, the apply commands of the turn staying as applied; a reply that continues the waiting work returns to the waiting step, every other request is routed independently; the base keeps no progress record of its own, reads the applied bundles and provenance again on the resuming turn, hands control to each declared step in the same order, a step's own content answering from its own record whether it has already finished and a finished step returning control at once, with the result it returned before, without running again, realization following only when every declared step has returned control; and what enters the intent stated for a unit from a step is only the result the step explicitly returns to the base when it hands control back, subject to the person's request. With no declared step the units are realized as before, unless the request itself asked for a prerequisite that remains unmet, in which case the prerequisite rule applies and no unit is realized, and the absence is reported neither as a missing capability nor as an unmatched request. A request for a prerequisite to realizing a unit follows that unit's route only within the scope of the person's request; delegate to declared steps within that scope, and do not realize the unit unless the person's request also calls for realization. If the requested prerequisite remains unmet, explain the limitation and ask how to proceed without realizing the unit. (`target`)
- [ ] Stating a project intent in a directory with templates installed yields an application plan naming the template to seed with its pinned reference and each further template to add, presented before any command that writes files is invoked. (`target`)
- [ ] The selectable set is obtained by invoking the CLI's machine-readable listing command over the command surface; no code path reads the CLI's inventory storage and no code path consults a remote source. (`target`)
- [ ] A template that declares no description is excluded from matching and reported as not considered; it remains applicable by its exact reference through the direct CLI path. (`target`)
- [ ] Selection refuses with no files written when nothing is installed, when no declared description matches the intent, when a greenfield target has no project-establishing match though a supplemental part matched, and when two or more candidates match indistinguishably - whether on the project-establishing part or on a supplemental one - the tie refusals naming each tied candidate and its declared description. (`target`)
- [ ] An entry whose stored manifest no longer satisfies the manifest contract is reported as a repairable installation with reinstallation named as the remedy, distinguishably from an entry that conforms and declares no description. (`target`)
- [ ] A selected identity already recorded in the target directory's provenance is dropped from the plan and reported as already applied, and no plan ever carries one identity twice. (`target`)
- [ ] Repetition of a unit within an applied template's own ground is realized through that template's activated extension skills as part of the flow, not planned as a further application - an intent naming several units of one kind yields several realized units from the single application that owns their ground. (`target`)
- [ ] A unit the intent names that a distinct installed template's own description claims is planned as an application of that template and is not also recorded as per-unit work, including where that identity is dropped from the plan as already applied; the plan carries one application per distinct template identity, and a template identity claiming several units yields the one application that covers them, each of those units excluded from per-unit work. (`target`)
- [ ] The content the intent states for each unit is present in the unit the flow created, so a realized unit carries what the developer asked for rather than the scaffold's placeholder content. (`target`)
- [ ] A unit whose ground no activated extension skill covers is reported as residual work naming that ground, and nothing is written into it. (`target`)
- [ ] A failure while realizing a unit stops the flow at that unit, relays the failure's own reported reason, names the units realized before it, and attempts no correction retry. (`target`)
- [ ] A failing verification declared by a covering extension skill is reported as applied and realized but not verified, relaying that verification's own output, and scaffolding complete is not reported; no correction retry is attempted. (`target`)
- [ ] Every applied template is applied by invoking the installed `frontx` executable; the framework holds no import of `@gears-frontx/cli` and no code path that materializes or modifies a project file. (`target`)
- [ ] A non-zero exit from an invoked command stops the flow at that command, relays the CLI's own reported reason, names the templates applied before the failure, and invokes no further command and no correction retry. (`target`)
- [ ] After applying, the applied set is reported from the target directory's provenance record set - identity, applied-from version, and source address per record - and an unreadable record set is reported as an unconfirmed applied set, after which the flow stops and realizes nothing. (`target`)
- [ ] Description-based selection is demonstrated over fixture template manifests the package's own tests author. That a published template declares a non-empty manifest description remains review-held in the repository that publishes it, since this one publishes none. (`target`)
- [ ] No developer document states that scaffolding is not an AI tooling capability; the documentation names the intent-driven path and the unchanged direct CLI path side by side. (`target`)
- [ ] A project scaffolded through this flow from templates that declare descriptions realizes the stated intent - every unit the intent names is present in the delivered project, carrying the content stated for it - and builds and runs in a browser without errors, verified end to end against the installed templates. (`target`)
