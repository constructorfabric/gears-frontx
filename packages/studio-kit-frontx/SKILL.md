---
name: ecosystem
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
| See which templates are registered, register or refresh a source of templates, or remove a template or a source | `frontx_setup` - checks the `frontx` executable, lists what is registered in plain words, records and refreshes a source, offers the default source only per its own procedure, and removes only when the person's own request asks for it |
| Move an applied template to a newer version | `frontx upgrade <projectRoot> <targetVersion>` directly, or its `--json` form, which emits the change set for review and reads a decision back before anything is applied |
| Understand the ecosystem - runtime substrate, type system, API surface, package boundaries | This document and the guidelines it ships with |
| Check that a template is publishable | The `frontx` executable directly - `frontx validate <templateDir>` |

If the request matches none of these, say so and name the capabilities above.
Do not route it to the closest one; a capability applied to a request it does
not serve produces a confident wrong answer.

An applied template's bundle may declare a step that runs before the base realizes a
unit: a `skills` or `workflows` entry of an applied bundle's `extension.json` carrying
`"stage": "before-build"`. Only an entry that passes the per-entry checks below and
survives the collision rule counts. The surviving steps run in the order their
templates' records stand in `<targetDir>/.frontx/provenance.json` and within one bundle
in the order its `extension.json` declares them. All declared steps finish before any
unit is realized. The base reads bundles and provenance from the target project
directory the request concerns (`<targetDir>/.frontx/ai/<template-identity>/` and
`<targetDir>/.frontx/provenance.json`), not from the working directory, so a bundle
applied earlier in the same session counts; the in-session read judges each entry as the
extension scan does. A staged entry counts only when its `category` is `skills` or
`workflows`, its `path` is bundle-relative and starts with its slot directory followed
by `/` (`skills/` or `workflows/`), with no leading `/`, drive prefix, backslash, `:`,
NUL, no empty, `.` or `..` segment and no segment ending in `.` or a space, its `stage`
is exactly the string `before-build`, and its content is on disk in its slot's shape (a
`skills` entry is a directory holding `SKILL.md`, a `workflows` entry a single Markdown
file); an entry with any other `stage` value, or with a `stage` in another slot, is
malformed and is not run at all, staged or not. When entries of several applied bundles
share category and id, one survives: the entry of the bundle whose template identity
sorts last in UTF-16 code-unit order, the order of a plain JavaScript string comparison
(uppercase before lowercase, `-` before `_`), the same one the extension scan leaves;
the others do not run even when they carry the stage, and if the surviving entry
has no stage, no before-build step runs for that category and id, even when a losing
entry carries the stage. A request for a prerequisite to realizing a unit follows
that unit's route only within the scope of the person's request; delegate to declared
steps within that scope, and do not realize the unit unless the person's request also
calls for realization. If the requested prerequisite remains unmet, explain the
limitation and ask how to proceed without realizing the unit. The base states nothing
about when a step applies, what it shows, or how it ends: that is the step's own
content, and what kind of unit it precedes is decided there. If no step is declared,
the base realizes the units as before, unless the request itself asked for a
prerequisite that remains unmet, in which case the prerequisite rule applies and no
unit is realized, and the absence is reported neither as a missing capability nor as
an unmatched request. A step may end the turn. When one does, the base builds nothing
else in that turn, and the turn's earlier writes stay as written. Whether a reply
continues the waiting work is determined by that step's own content. A reply that
continues the waiting work returns to the step's own content, which recovers its own
state from where it wrote it in the project; the base holds no copy of that state and
no knowledge of the step's policy, and every other request is routed independently.
The base keeps no progress record of its own. On each turn that continues the work it
reads the applied bundles and provenance again, lists the declared steps in the same
order, and hands control to each in turn; a step's own content answers from its own
record in the project whether it has already finished, and a finished step returns
control at once, with the result it returned before, without running again. When
every declared step has returned control, realization starts or continues with the
units of the request that is being continued. What enters the intent stated for a
unit from a step is only the result the step explicitly returns to the base when it
hands control back, subject to the person's request.

<!-- frontx:routing:end -->

## Packages

| Package | Scope | Purpose |
|---|---|---|
| `@gears-frontx/mfes` | Ecosystem | MFE runtime substrate — registration, loading, isolation, mediation |
| `@gears-frontx/gts-plugin` | Ecosystem | GTS default type-system plugin |
| `@gears-frontx/api` | Ecosystem | API protocol surface — handler-agnostic fetch, cache sharing |
| `@gears-frontx/cli` | Ecosystem | Template resolution CLI — zero bundled template content (CLI-1) |
| `@gears-frontx/studio-kit-frontx` | Ecosystem | This AI tooling kit |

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
