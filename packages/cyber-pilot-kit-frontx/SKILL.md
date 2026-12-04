---
name: frontx
description: "FrontX ecosystem AI capabilities: MFE runtime substrate, GTS type system, API protocol surface, CLI scaffolding, and AI tooling kit. Routes a FrontX request to the capability that serves it. Solution-agnostic base only."
---

# FrontX AI Tooling Kit

Provides AI agents with ecosystem-level fluency for FrontX projects, and routes
a FrontX request to the capability that serves it.

<!-- frontx:routing:begin -->

## Request Routing

Read this before answering a FrontX request. Decide from the request itself and from
whether the target project the request concerns already holds applied templates - a
`.frontx/provenance.json` with records under that project's root means it does. The
working directory decides nothing on its own: a request whose target directory differs
from it is classified by the target's provenance, not by the working directory's.

| The request is to | Served by |
|---|---|
| Create a new project from what the developer wants to be built, holding no reference to start from | `frontx_project_scaffolding` - matches the stated intent against what the installed inventory declares, applies the chosen set through the `frontx` executable, and realizes the units the intent names inside selected or already-applied template ground, reporting the rest as residual work |
| Apply a specific template whose reference the developer already holds | The `frontx` executable directly - `frontx seed` for a new repository, `frontx add` for an existing one. This path is unchanged and needs no capability here |
| Add a unit to a project that already holds applied templates - one more screen, one more isolated UI unit | `frontx_project_scaffolding` - it offers the unit to the installed inventory first, because a unit may have a template of its own, and drives the skills the owning template activates under `.frontx/ai/<template-identity>/` only for a unit no installed template claims and that lies inside an applied template's ground. A unit outside that ground is reported as residual work and nothing is written for it. Do not send this request to those skills directly: that answers the inventory's question without asking it. The base kit adds no unit itself |
| Move an applied template to a newer version | `frontx upgrade <projectRoot> <targetVersion>` directly, or its `--json` form, which emits the change set for review and reads a decision back before anything is applied |
| Understand the ecosystem - runtime substrate, type system, API surface, package boundaries | This document and the guidelines it ships with |
| Check that a template is publishable | The `frontx` executable directly - `frontx validate <templateDir>` |

If the request matches none of these, say so and name the capabilities above.
Do not route it to the closest one; a capability applied to a request it does
not serve produces a confident wrong answer.

An applied template's bundle may declare a step that runs before the base realizes a
unit: a `skills` or `workflows` entry of an applied bundle's `extension.json` carrying
`"stage": "before-build"`. Which entries count, the order the surviving steps run in,
and the rule that all declared steps finish before any unit is realized are the
declared-step rule of the scaffolding feature's routing flow (step
`inst-rr-carry-before-build` of `cpt-frontx-flow-ai-project-scaffolding-route-request`);
this document does not restate them. The base reads bundles and provenance from the
target project directory the request concerns
(`<targetDir>/.frontx/ai/<template-identity>/` and
`<targetDir>/.frontx/provenance.json`), not from the working directory, so a bundle
applied earlier in the same session counts; the in-session read applies the same
per-entry validation and the same collision rule the extension scan applies, so
malformed and superseded entries are excluded. A request for a prerequisite to realizing
a unit follows that unit's route only as far as authorized; delegate to declared steps,
and if the requested prerequisite remains unmet, explain the limitation and ask how to
proceed without realizing the unit. The base states nothing about when a step applies,
what it shows, or how it ends: that is the step's own content, and whether the unit it
precedes is a page, a sketch or anything else is decided there. If no step is declared,
the base realizes the units as before, and the absence is reported neither as a missing
capability nor as an unmatched request. A step may end the turn. When one does, the base
builds nothing else in that turn, and the turn's earlier writes stay as written. A reply
that continues the waiting work returns to the step's own content, which recovers its
own state from where it wrote it in the project; the base holds no copy of that state
and no knowledge of the step's policy, and every other request is routed independently.
Finished steps do not run again; after the waiting step returns control, the remaining
declared steps run, and only then does realization start or continue. What enters the
intent stated for a unit from a step is only the result the step explicitly returns to
the base when it hands control back, subject to the person's request; unselected
alternatives, diagnostics and rejected revisions do not.

<!-- frontx:routing:end -->

## Packages

| Package | Scope | Purpose |
|---|---|---|
| `@gears-frontx/mfes` | Ecosystem | MFE runtime substrate — registration, loading, isolation, mediation |
| `@gears-frontx/gts-plugin` | Ecosystem | GTS default type-system plugin |
| `@gears-frontx/api` | Ecosystem | API protocol surface — handler-agnostic fetch, cache sharing |
| `@gears-frontx/cli` | Ecosystem | Template resolution CLI — zero bundled template content (CLI-1) |
| `@gears-frontx/cyber-pilot-kit-frontx` | Ecosystem | This AI tooling kit |

## Architecture Principles

- **CLI-1**: CLI has zero dependency on any template; resolves by source-spec at runtime.
- **KIT-1**: All resource identifiers in this kit carry the `frontx_` prefix.
- **MFES-2 / MFES-3**: MFE packages do not depend on template packages.
- **API-1**: API package is handler-agnostic; mocks are template territory.
- **GTS-PLUGIN-2**: GTS plugin ships no solution schemas; schemas are template territory.

## Key Concepts

- **MFE** (Microfrontend): isolated UI unit registered through the MFE registry.
- **Extension domain**: capability grouping that governs which MFEs may mount in a given area.
- **Source-spec**: `host:owner/repo[//subtree]@ref` — the address the CLI resolves to a template at runtime; the optional `//subtree` addresses a template occupying a subdirectory of a repository.
- **Template**: an external project-type deliverable (not bundled into core packages).
- **Constructor Studio kit**: declarative content bundle installable via `cfs kit install`.
