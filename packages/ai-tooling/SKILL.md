---
name: ecosystem
description: "FrontX ecosystem AI capabilities: MFE runtime substrate, GTS type system, API protocol surface, CLI scaffolding, and AI tooling content. Routes a FrontX request to the capability that serves it. Solution-agnostic base only."
---

# FrontX AI Tooling Content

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
| Add a unit to a project that already holds applied templates - one more screen, one more isolated UI unit | `frontx_project_scaffolding` - it offers the unit to the installed inventory first, because a unit may have a template of its own, and drives the skills the owning template activates under `.frontx/ai/<template-identity>/` only for a unit no installed template claims and that lies inside an applied template's ground. A unit outside that ground is reported as residual work and nothing is written for it. Do not send this request to those skills directly: that answers the inventory's question without asking it. The AI tooling content adds no unit itself |
| See which templates are registered, register or refresh a source of templates, or remove a template or a source | `frontx_setup` - checks the `frontx` executable, lists what is registered in plain words, records and refreshes a source, offers the default source only per its own procedure, and removes only when the person's own request asks for it |
| Verify the interface of a project in a browser, or conduct a browser check a covering skill declares | `frontx_ui_verification` - verifies what the covering skills of the applied templates declare, drives the browser walk through the shipped driver, and reports the coverage it wrote |
| Move an applied template to a newer version | `frontx upgrade <projectRoot> <targetVersion>` directly, or its `--json` form, which emits the change set for review and reads a decision back before anything is applied |
| Understand the ecosystem - runtime substrate, type system, API surface, package boundaries | This document and the guidelines it ships with |
| Check that a template is publishable | The `frontx` executable directly - `frontx validate <templateDir>` |

If the request matches none of these, say so and name the capabilities above.
Do not route it to the closest one; a capability applied to a request it does
not serve produces a confident wrong answer.

A request that realizes units keeps the route above: it goes to `frontx_project_scaffolding`
first, and the rule for steps an applied bundle declares to run before a unit is realized
does not replace that route or precede it. That rule is stated once, in
`guidelines/extension-steps.md`; follow it there.

<!-- frontx:routing:end -->

## Packages

| Package | Scope | Purpose |
|---|---|---|
| `@gears-frontx/mfes` | Ecosystem | MFE runtime substrate — registration, loading, isolation, mediation |
| `@gears-frontx/gts-plugin` | Ecosystem | GTS default type-system plugin |
| `@gears-frontx/api` | Ecosystem | API protocol surface — handler-agnostic fetch, cache sharing |
| `@gears-frontx/locale` | Ecosystem | Framework-agnostic locale formatting and parsing with Intl and Unicode CLDR |
| `@gears-frontx/routing` | Ecosystem | Framework-agnostic navigation substrate — one shared browser history across independently bundled microfrontends, plus a route ownership signal |
| `@gears-frontx/routing-tanstack` | Ecosystem | Default routing-engine provider — binds the shared history to TanStack Router |
| `@gears-frontx/cli` | Ecosystem | Template resolution CLI — zero bundled template content (CLI-1) |
| `@gears-frontx/ai-tooling` | Ecosystem | This AI tooling content |

## Architecture Principles

- **CLI-1**: CLI has zero dependency on any template; resolves by source-spec at runtime.
- **AIT-1**: Every resource identifier in the content manifest is unique; the content cites each resource by its `frontx_` id.
- **MFES-2 / MFES-3**: MFE packages do not depend on template packages.
- **API-1**: API package is handler-agnostic; mocks are template territory.
- **GTS-PLUGIN-2**: GTS plugin ships no solution schemas; schemas are template territory.

## Key Concepts

- **MFE** (Microfrontend): isolated UI unit registered through the MFE registry.
- **Extension domain**: capability grouping that governs which MFEs may mount in a given area.
- **Source-spec**: `host:owner/repo[//subtree]@ref` — the address the CLI resolves to a template at runtime; the optional `//subtree` addresses a template occupying a subdirectory of a repository.
- **Template**: an external project-type deliverable (not bundled into core packages).
