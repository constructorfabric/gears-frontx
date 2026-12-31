# FrontX Quick Start Guide

> **TARGET AUDIENCE:** Humans
> **PURPOSE:** Quick start guide for developers using the FrontX ecosystem

FrontX is an **ecosystem for AI-driven creation of frontend projects**. It does
not prescribe what your app looks like — that comes from **templates**. Instead
it provides three capability sets that let AI agents and their human
collaborators scaffold, extend, and evolve a project against stable, contracted
capabilities.

## What FrontX Provides

- **Core Framework.** Makes an application runtime-extensible by
  composable microfrontends over a substrate for typed entities.
  Packages: `@gears-frontx/mfes`, `@gears-frontx/gts-plugin`, `@gears-frontx/api`.
- **CLI.** Owns the full lifecycle of assembling and evolving a
  repository from templates. Package: `@gears-frontx/cli` (the `frontx` binary).
- **AI Tooling Framework.** Equips AI agents with ecosystem
  capabilities and lets templates contribute their own.
  Package: `@gears-frontx/ai-tooling`.

Everything below is how you drive those capabilities. What each project
*becomes* is owned by the template you apply, not by the ecosystem.

## Install the CLI

```bash
npm install -g @gears-frontx/cli
```

Requirements: Node.js 24+, npm 11+ (projects created from the FrontX templates need it). Verify with `node --version`, `npm --version` and `frontx help`.

## Start a project

```bash
mkdir my-app && cd my-app
frontx init
```

`frontx init` creates no folder: it installs the AI tooling into the folder it
runs in (see [AI Tooling](#ai-tooling)). Open your coding tool in `my-app` and say
what to build. It follows the `frontx-project-scaffolding` skill, which reads the
templates available on your machine, applies the ones that match what you asked,
and adds the screens you described. When no template is available yet, the skill
first asks whether to add the default source of templates.

## Using the CLI

The CLI resolves templates from a source you name, into a local inventory, then
applies them to repositories. It bundles no templates of its own. The commands
below are for someone who already holds a template reference, or who publishes
templates; to start a project from what you want built, see "Start a project".

### 1. Install a template

Templates are addressed by a source-spec, `host:owner/repo[//subtree]@ref`. The optional
`//subtree` segment addresses a template that occupies a subtree of a repository, so
one repository can publish several templates:

```bash
frontx install github:acme/my-template@v1.0.0        # template at the repository root
frontx install github:acme/templates//shell@v1.0.0   # template in the shell/ subtree
frontx list          # show installed templates and versions
frontx list --json   # same set, one machine-readable record per entry
frontx uninstall <identity>   # remove a template from the local inventory; applied projects are unaffected
```

A source is a repository at a ref (`host:owner/repo@ref`). Registering one lets the CLI
fetch every template it publishes, each pinned to the commit the ref resolved to:

```bash
frontx source add github:acme/templates@main
frontx source list [--json]
frontx source refresh [name]      # fetch the source's templates again
frontx source remove <name> [--with-templates]   # templates are kept unless --with-templates
frontx version                    # print the installed CLI version
```

`acme` above is a placeholder: any repository can publish templates. The FrontX
templates are published from
[`constructorfabric/gears-frontx-templates`](https://github.com/constructorfabric/gears-frontx-templates),
addressed the same way — by a source-spec naming the repository, the template
directory and a ref:

```bash
frontx install github:<owner>/<templates-repo>//<template>@<ref>
```

Starting a project needs no source-spec of it: when a project is requested and no
template is registered, the AI tooling offers to register that repository as the
default source of templates.

A template is tracked under the identity its own `frontx-template.json` declares, not under
the repository name. Installing a template whose identity is already taken by a different
source fails rather than overwriting the installed one.

### 2. Seed a new repository

```bash
# frontx seed <templateRef> <targetDir>
# templateRef is the identity the template's manifest declares, as shown by `frontx list`
frontx seed @acme/my-template ./my-app
```

Seeding resolves the template (plus any templates its preset references), runs a
**pre-flight conflict check** against every template's declared ownership
boundaries, and only then writes files — recording one provenance record per
applied template under `./my-app/.frontx/`.

`seed` refuses a target that already holds content, naming what it found and
what to run instead; use `frontx add` (below) for a directory that already has
content. The exact rule and the reasoning behind it live in
[`packages/cli/architecture/features/cli-scaffolding/FEATURE.md`](packages/cli/architecture/features/cli-scaffolding/FEATURE.md).

### 3. Add a template to an existing repository

```bash
frontx add @acme/my-template ./existing-repo
```

A repository can be assembled from **multiple independently-applied templates**.
Conflicting assembly is detected and prevented before any file is written.

`add` writes only the ground the template declares, and refuses — naming the
paths — when that ground already holds content no applied template's provenance
accounts for, so existing work in the directory is either left alone or reported,
never written over.

### 4. Upgrade an applied template

```bash
# Interactive: review the change set, then approve
frontx upgrade ./my-app 1.1.0

# Non-interactive (CI): accept automatically
frontx upgrade ./my-app 1.1.0 --yes
```

The upgrade is delivered as a reviewable change set for one applied template.
Provenance under `.frontx/` tells the CLI which template and version to compare
against.

If the repository has **several applied templates**, the command always upgrades the
first one recorded in `.frontx/provenance.json`, so the version you pass must be a
version of that template. The notice naming the template it picked is printed only
after the command finishes, and not at all with `--json`. Choosing another template
is not supported yet
([#508](https://github.com/constructorfabric/gears-frontx/issues/508)).

### 5. Author and validate a template

Validate a template's structure — including that its ownership boundaries are
well-formed — against the publication contract before publishing:

```bash
frontx validate ./path/to/template
```

### CLI command reference

| Command | Purpose |
|---------|---------|
| `frontx install <spec>` | Install a template from `host:owner/repo[//subtree]@ref` into the inventory |
| `frontx list [--json]` | List installed templates and versions; `--json` emits one machine-readable record per entry, carrying its identity, pinned reference, source address and declared description |
| `frontx seed <templateRef> <targetDir>` | Seed a **new** repository from a template |
| `frontx add <templateRef> <targetDir>` | Add a template into an **existing** repository |
| `frontx upgrade <projectRoot> <version> [--yes] [--json]` | Upgrade an applied template |
| `frontx validate <templateDir>` | Validate a template for publication |
| `frontx update-local <identity> <spec>` | Refresh a locally installed template from its source |
| `frontx help` | Show the usage summary |

Exit codes: `0` success, `1` user error, `2` internal error.

## The Core Framework

An application built on FrontX becomes **runtime-extensible by microfrontends**.
The Core Framework provides the substrate; a template wires it into a concrete
app. Its guarantees:

- **Registration & loading** — microfrontends register with the application and
  load on demand (`@gears-frontx/mfes`).
- **Extension domains** — named slots a microfrontend can occupy; a domain may
  allow one or multiple occupants.
- **Typed entities** — microfrontends and their extensions are validated against
  type definitions at registration; applications register their own type
  definitions at build time or at runtime (`@gears-frontx/gts-plugin`).
- **Host communication** — microfrontends communicate with the host and react to
  host state changes over a bridge.
- **API layer** — typed API protocols and a service registry (`@gears-frontx/api`).
- **UI-framework-agnostic runtime**: the runtime never constrains the UI choice.
  The FrontX templates bring the host shell, layout and state; the ecosystem
  brings `@gears-frontx/ui-kit`, the React component library they use.

You consume these packages from within a template or an application built from one.

## AI Tooling

The AI tooling gives your coding tool (Claude Code, Cursor (Grok Build), Windsurf (Devin Desktop), GitHub Copilot, OpenAI Codex or OpenCode) the ecosystem knowledge and the ready-made skills it needs, from the first session. You install it with the `frontx` CLI; nothing else is required.

To set it up, install the `frontx` CLI (see "Install the CLI"), then run this in the folder where you work, and open your coding tool in that folder:

```bash
frontx init
```

`frontx init` writes files for every supported tool. To write files for one tool only, name it with `--tool`; the values are `windsurf`, `cursor`, `claude`, `copilot`, `openai` and `opencode`:

```bash
frontx init --tool claude
```

Run `frontx init` again at any time to update what it installed. It prints how many files it wrote, updated, left unchanged and removed. A change you made yourself to the default source file under `.frontx/base/` is kept and reported.

What it puts in your project:

- `.frontx/base/` holds the ecosystem knowledge, together with the files `frontx init` uses to track what it installed.
- Four skills named `frontx-ecosystem`, `frontx-project-scaffolding`, `frontx-setup` and `frontx-ui-verification`: under `.claude/skills/` for Claude Code, and under `.agents/skills/` for the other tools.
- A marked block in the root `AGENTS.md` that points your coding tool at the knowledge. Only the text between the block's markers is written; the rest of the file stays as it is, and a file that does not exist is created. `frontx init` writes no `CLAUDE.md`: Claude Code reads `AGENTS.md` directly from version 2.1.277. A project that has its own `CLAUDE.md` adds the line `@AGENTS.md` to it, because Claude Code then reads `CLAUDE.md` instead; `frontx init` says so when it finds one. When templates are applied, the block also lists each template's own guidance folder, `.frontx/ai/<template-identity>/`; the CLI keeps that list current after `frontx seed`, `frontx add` and `frontx upgrade`. A template cannot own `AGENTS.md` or `CLAUDE.md`: `frontx validate` fails a template manifest that declares either at the project root, and its guidance for coding agents goes in its own folder.

Commit all of these files with your project, so everyone who works on it gets the same AI tooling.

For a new project, run `frontx init` in the empty folder first, then ask your coding tool to build the project; it applies a template with `frontx seed`, and the files `frontx init` wrote do not get in its way.

As shipped today the AI tooling provides the capabilities below.

### Ecosystem fluency and request routing

The AI tooling hands agents ecosystem knowledge at session start: a top-level skill
(`SKILL.md`) covering the package surface, architecture principles, and key
concepts; navigation rules (`AGENTS.md`); and boundary guidelines
(`guidelines/`). This is what lets an agent reason correctly about MFEs,
extension domains, source-specs, and the ecosystem/template boundary without
being taught.

`SKILL.md` also carries a **routing** section: for each kind of FrontX request it
states which capability serves it — creating a project, applying a reference the
developer already holds, adding a unit inside ground an applied template owns,
upgrading, or validating a template. A request matching none of them is reported
as unmatched rather than routed to the nearest capability.

### Intent-driven project scaffolding

The developer states what they want built — "a console with two screens, one
showing X and one showing Y" — instead of naming a template they would have to
know already. The skill selects what to apply by matching that intent against
the **descriptions** installed templates declare in their manifests, applies the
chosen set by running the `frontx` commands, and then realizes each unit the
intent named through the applied templates' own activated skills. It refuses
rather than guessing when nothing is installed, nothing matches, or two
candidates tie — writing no files in any of those cases — and it learns what is
installed only by invoking the CLI, never by reading the CLI's own storage.

It is one of two paths to the same result, never a replacement for the other —
see the note below.

The procedure itself lives in
[`packages/ai-tooling/skills/project-scaffolding/SKILL.md`](packages/ai-tooling/skills/project-scaffolding/SKILL.md),
which is what the agent follows — read it there rather than here, so there is
one copy to keep true.

### Template-extension discovery & activation

A template can ship its own AI capabilities — skills, workflows, guidelines, and
reference artifacts. When such a template is applied to a project, they arrive
in the project under `.frontx/ai/<template-identity>/`, and the AI tooling
**discovers and activates** them with no manual wiring: the capabilities of an
applied template simply become available to agents.

### AI-driven upgrade orchestration

Beyond the direct `frontx upgrade` path, the AI tooling **orchestrates** upgrades over
the CLI's machine-readable command surface (`src/upgrade-orchestration/`):

```bash
frontx upgrade ./my-app 1.1.0 --json
```

The `--json` surface emits the raw change set and reads a decision back, so the
AI tooling can layer review gates, migration analysis, and downstream impact assessment
onto the change set before it is applied.

> **Two paths, one engine.** Scaffolding is reachable both ways. State an intent
> and the scaffolding skill chooses and applies for you; hold a template
> reference already and `frontx seed` / `frontx add` apply it directly. The AI
> tooling adds the selection, the plan and the per-unit realization —
> never a second way to write a project, since both paths end in the same CLI
> commands. Validating a template (`frontx validate`) remains a direct CLI
> operation with no AI tooling capability over it.

### Roadmap

The PRD also scopes standalone ecosystem skills — creating a microfrontend,
generating type definitions, and other ecosystem-scoped operations — to be
surfaced under the `project` and `mfe` command namespaces. These are declared
capabilities, not yet shipped as discrete skills; today those operations follow
the conventions documented in the ecosystem guidelines.

The framework is **template-agnostic** and ships zero template-specific content;
all template-specific capabilities arrive through template bundles.

## Developing the Ecosystem

To work on the ecosystem packages themselves, clone this repository:

```bash
git clone https://github.com/constructorfabric/gears-frontx.git
cd gears-frontx
npm ci
npm run build:packages   # build every ecosystem package
```

### Common commands

```bash
# Build
npm run build:packages        # build all ecosystem packages
npm run build --workspace=@gears-frontx/cli   # build a single package

# Validation (run before commits)
npm run lint                  # ESLint across the repo
npm run type-check            # type-check all ecosystem packages
npm run arch:check            # architecture tests (must pass)
npm run arch:deps             # dependency-boundary rules
npm run arch:unused           # unused-code report (knip); config hints fail the run

# Tests
npm run test:unit             # all package unit tests (packages/*)
npm run test:unit:watch       # watch mode
```

### Boundaries to respect

The ecosystem enforces package boundaries via ESLint + dependency-cruiser +
`scripts/test-architecture.ts`. In short: the Core Framework packages must not
carry solution-specific content (type-format literals, shared-property ids, or
layout-domain values) — those belong to templates and consuming applications.
Run `npm run arch:check` and `npm run arch:deps` before committing.

## Development Best Practices

1. **Keep the ecosystem template-agnostic** — no app, UI, layout, theme, or
   business-domain content in `packages/*`.
2. **Type everything** — no `any`, explicit return types, proper generics.
3. **Respect versioning** — the ecosystem commits to semantic-versioning
   discipline so breaking changes stay isolated from consumers.
4. **Prefer the contracts** — target the stable, contracted capabilities rather
   than internal implementation details.
5. **Let templates own the app** — screens, styling, and state are template
   concerns; the ecosystem provides only the substrate and tooling.

## Next Steps

- Read [PRD.md](./architecture/PRD.md) for the product vision and the full
  capability inventory
- Review [DESIGN.md](./architecture/DESIGN.md) for the ecosystem layers and
  package boundaries; each package's own design lives in
  `packages/<pkg>/architecture/`
- Explore the packages under `packages/`

## Getting Help

- Check the architecture docs under `architecture/`
- Run `frontx help` for the CLI command surface
- Refer to each package's types for its public API
