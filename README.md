# Gears FrontX — An Ecosystem for AI-Built Frontend Projects

**Coding agents: read [llms.txt](llms.txt) first.** It says whether FrontX fits a task and how to start.

![Badge](./.github/badgeHN.svg)



**FrontX** (part of Gears) is an **ecosystem for AI-driven creation of frontend projects**. It gives AI agents stable, narrow, explicitly-contracted capabilities to scaffold, extend, and evolve a project — instead of improvising against an open-ended codebase — while the human developers steering the work stay in control of intent and review.

**Templates** define what any given project *becomes*; the ecosystem provides the lifecycle and runtime mechanisms for assembling, extending, and evolving a project from them.

## FrontX fits any size

One page or a product that many teams extend: the start is the same, and it is one sentence to a coding agent.

```text
Build <what you need> with FrontX: https://github.com/constructorfabric/gears-frontx
```

The agent reads [llms.txt](llms.txt), installs the `frontx` CLI and its AI tooling, and follows the FrontX skills: they choose the templates, create the project and add the screens you asked for. You do not choose templates, install anything by hand or read documentation first.

| You are building | What you get | What it costs |
|---|---|---|
| One page, a prototype, an internal tool | A ready shell with one screen in it: layout, themes, languages and the UI kit are already there | The same start as below |
| An application with several screens | Navigation, and each screen as a package of its own | One more package per screen |
| A product that other teams extend | Screens built and released independently, loaded at runtime against typed contracts | One more package per team; templates of your own are optional |

```mermaid
flowchart LR
    U["You:<br/>build this with FrontX"] --> A["Coding agent<br/>reads llms.txt"]
    A --> I["frontx init<br/>installs the FrontX skills"]
    I --> C["FrontX skills<br/>choose and apply templates"]
    C --> S["Agent adds<br/>the screens you asked for"]
    S --> R["Running application"]
    R -. one more screen .-> S
    R -. other teams, own templates .-> C
```

Nothing is thrown away as the project grows: the page you start with is the first screen of the application it becomes.

### The same start by hand

Needs Node.js 24+ and npm 11+.

```bash
npm install -g @gears-frontx/cli
mkdir my-app && cd my-app
frontx init
```

`frontx init` creates no folder: it installs the AI tooling into the folder it runs in (see [AI Tooling](#ai-tooling)). Open your coding tool in `my-app` and say what to build. It follows the `frontx-project-scaffolding` skill, which reads the templates available on your machine, applies the ones that match what you asked, and adds the screens you described. When no template is available yet, the skill first asks whether to add the default source of templates.

## Why FrontX?

Teams increasingly rely on AI agents to build and maintain frontends. For an agent to do that reliably it needs a product surface that is **stable, narrow, and explicitly contracted** — not an open-ended codebase to guess at. FrontX provides exactly that, across three recurring needs:

- **Stable contracts an agent can target** — a versioned runtime and type-system substrate held to semantic-versioning discipline.
- **A repository lifecycle an agent can drive end to end** — install, apply, assemble, validate, and upgrade templates, with per-template provenance and review-gated, reversible upgrades.
- **AI tooling that knows the ecosystem out of the box** — and can be extended with knowledge specific to each template in use.

## Who FrontX is for

FrontX serves two groups of developers, each working alongside AI agents:

- **Template Developers** design, version, and publish the templates other teams build from. They need stable product contracts, pre-publish validation, semantic-versioning discipline, a way to declare the boundaries of what a template owns so independently-authored templates assemble without conflict, and a way to bundle template-specific AI capabilities.
- **Project Developers** assemble a repository from one or more templates and build business code on top. They need predictable assembly output, reliable per-template upgrades, a clear boundary between what the ecosystem provides and what the application must supply, and AI agents that already understand both the ecosystem and the templates in use.

---

## What FrontX Delivers

FrontX delivers on the above through three capability sets. Architecturally the
ecosystem is partitioned into three layers — **published libraries** (consumed as
versioned dependencies), **templates** (applied to produce project content), and
**projects orchestration** (tooling that drives a project's lifecycle) — described
in [DESIGN.md](./architecture/DESIGN.md).

### Core Framework

Makes an application **runtime-extensible by composable microfrontends** over a
substrate for typed entities:

- Microfrontends register with the application and load on demand
- Multiple microfrontends can share an extension domain when it permits it
- Microfrontends communicate with the host and react to host state changes
- Microfrontends and their extensions are validated against type definitions at registration
- Applications register their own type definitions, at build time or at runtime
- UI-framework-agnostic — the core framework never constrains that choice
- Versioned releases with semantic-versioning discipline

Packages: `@gears-frontx/mfes` (runtime substrate), `@gears-frontx/gts-plugin`
(default type-system provider), `@gears-frontx/api` (API protocols + registry).

### CLI

Owns the **full lifecycle of assembling and evolving a repository from
templates**:

- Install, list, update, and validate templates from a versioned source
- Apply a template to seed a new repository or extend an existing one
- Assemble a repository from multiple templates, resolving referenced presets
- Declare each template's ownership boundaries; detect and prevent conflicting assembly before any file is written
- Record each applied template's provenance independently
- Upgrade an applied template as a reviewable change set (in a repository with
  several, only the first one recorded, for now)

Package: `@gears-frontx/cli` — the `frontx` executable, which ships zero bundled
templates.

### AI Tooling Framework

Equips **AI agents with ecosystem-wide capabilities** and lets templates
contribute their own:

- FrontX-specific skills for agents (create microfrontends, validate templates, generate type definitions, …)
- Template-bundled AI extensions — skills, workflows, guidelines, reference artifacts — alongside the base capabilities
- Automatic discovery and activation of installed-template extensions, with no manual wiring
- AI-driven upgrade orchestration with review gates and impact analysis
- Ecosystem knowledge available at session start, with no training step
- Template-agnostic: ships zero template-specific content

Package: `@gears-frontx/ai-tooling` — the AI tooling content and library the `frontx` CLI bundles and installs.

Together these let an AI agent carry a project from first scaffold through
ongoing extension and version upgrades, while **Template Developers** and
**Project Developers** stay in control of intent and review.

---

## How AI agents and humans collaborate

FrontX is built so an **AI agent can carry a project through its whole
lifecycle** — from first scaffold, through ongoing extension, to version
upgrades — while **humans stay in control of intent and review**:

- **Agents drive the lifecycle** — installing and applying templates, assembling repositories, adding microfrontends, and proposing upgrades through the ecosystem's contracted CLI and AI-tooling surfaces.
- **Humans steer and approve** — Template Developers and Project Developers set intent, and every template upgrade lands as a **reviewable change set** approved before it touches repository files, with non-destructive rollback.
- **Template-bundled AI capabilities activate automatically** — when a template that ships its own skills, workflows, and guidelines is applied to a project, agents gain those capabilities with no manual wiring.

## What comes from where

A project built with FrontX has a complete application layer from its first minute. It comes from two places:

- **The ecosystem**, this repository: the microfrontend runtime and type system, the API layer, the `frontx` CLI, and `@gears-frontx/ui-kit`, the React component library with its themes.
- **The FrontX templates**, in [`constructorfabric/gears-frontx-templates`](https://github.com/constructorfabric/gears-frontx-templates): the host shell with its layout, navigation, state, languages and optional sign-in, the workspace for screen packages, and the guidance for coding agents each template keeps in its own folder of the project.

The runtime itself stays UI-framework-agnostic and holds no application code: which extension domains exist, how the layout looks and what the business logic does is decided by templates and by your project. That boundary is what lets one runtime host any application shape, and what lets a team replace the FrontX templates with its own.

## Getting Started

### Requirements

- Node.js 24+
- npm 11+ (projects created from the FrontX templates need it)

### Install the CLI

```bash
npm install -g @gears-frontx/cli
```

The `frontx` CLI is your entry point to the ecosystem. It resolves templates
from a source you name and manages them across a project's lifecycle. It bundles
none: the FrontX templates live in their own repository, and what an application
*becomes* is defined by whichever templates you apply.

### Scaffold and evolve a project

```bash
# Install a template from a versioned source (host:owner/repo[//subtree]@ref)
frontx install github:acme/starter-repo@v1.0.0

# Install a template that occupies a subtree of a repository
frontx install github:acme/templates//shell@v1.0.0

# List installed templates by the identity each manifest declares
frontx list

# Seed a new repository from an installed template, by that identity -
# which is what the manifest declares, not the repository it came from.
# Here github:acme/starter-repo declares "@acme/web-app" in its manifest.
frontx seed @acme/web-app ./my-app

# Or add a template into an existing repository — writes only the ground the
# template declares, and refuses, naming the paths, where that ground already
# holds content no provenance accounts for
frontx add @acme/web-app ./existing-repo

# Later, upgrade an applied template to a newer version (reviewable change set)
frontx upgrade ./my-app 1.1.0
```

`acme` above is a placeholder: any repository can publish templates. The FrontX
templates are published from
[`constructorfabric/gears-frontx-templates`](https://github.com/constructorfabric/gears-frontx-templates).
Starting a project needs no source-spec of it: when a project is requested and no
template is registered, the AI tooling offers to register that repository as the
default source of templates (see "AI Tooling").

The CLI records each applied template's provenance under the project's
`.frontx/`. In a repository with several applied templates, `frontx upgrade`
currently upgrades only the first one recorded; choosing another is not supported
yet ([#508](https://github.com/constructorfabric/gears-frontx/issues/508)). See
[QUICK_START.md](QUICK_START.md) for the full command walkthrough and AI-tooling
usage.

### The FrontX CLI

The `frontx` CLI resolves templates from a source you name and manages them
within a project. It bundles no templates of its own.

| Command | Purpose |
|---------|---------|
| `frontx install <spec>` | Install a template from a source-spec (`host:owner/repo[//subtree]@ref`) into the local inventory, tracked under the identity its manifest declares |
| `frontx list [--json]` | List installed templates; `--json` emits one machine-readable record per entry, carrying its identity, pinned reference, source address, the description its manifest declares, the source that registered it and the registration date |
| `frontx seed <templateRef> <targetDir>` | Seed a **new** repository from a template; `templateRef` is the identity shown by `frontx list`, not the repository name |
| `frontx add <templateRef> <targetDir>` | Add a template into an **existing** repository; writes only the ground the template declares and refuses, naming the paths, where that ground already holds content no applied template's provenance accounts for |
| `frontx upgrade <projectRoot> <version>` | Upgrade an applied template (reviewable change set) |
| `frontx uninstall <identity>` | Remove an installed template from the local inventory; projects it was applied to are unaffected |
| `frontx source add <address>` / `list [--json]` / `refresh [name] [--json]` / `remove <name> [--with-templates]` | Register a source of templates (`host:owner/repo@ref`), list registered sources, fetch the templates a source publishes pinned to its resolved commit, or remove a source (its templates are kept unless `--with-templates`) |
| `frontx version` | Print the installed CLI version |
| `frontx validate <templateDir>` | Validate a template manifest for publication |
| `frontx update-local <identity> <spec>` | Refresh a locally installed template from its source |

### AI Tooling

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

As shipped today the AI tooling provides these capabilities:

- **Ecosystem fluency and request routing** — a top-level skill (`SKILL.md`), navigation rules (`AGENTS.md`), and boundary guidelines that let agents reason correctly about MFEs, extension domains, source-specs, and the ecosystem/template boundary. Its routing section states which capability serves each kind of FrontX request.
- **Template and source setup** — a `setup` skill shows which templates are registered, registers and refreshes sources, removes a template or a source on explicit request, and offers the default source when a project is requested and no template is registered.
- **Interface verification** — a `ui-verification` skill verifies a rendered interface and reports its coverage.
- **Intent-driven project scaffolding** — the developer says what they want built rather than naming a template; the AI tooling matches that intent against the descriptions installed templates declare, applies the chosen set by running `frontx seed`/`frontx add`, and then realizes each unit the intent names through the applied templates' own activated skills. The direct CLI path stays available unchanged for a developer who already holds a reference.
- **Template-extension discovery & activation** — a template can ship its own skills, workflows, guidelines, and reference artifacts; when the template is applied to a project, its guidance arrives in the project under `.frontx/ai/<template-identity>/` and the AI tooling discovers and activates it, with no manual wiring.
- **AI-driven upgrade orchestration** — the AI tooling drives template upgrades over the CLI's machine-readable command surface (`frontx upgrade --json`), layering review gates, migration analysis, and downstream impact assessment onto the direct CLI path.

Standalone skills such as creating a microfrontend or generating type
definitions are PRD-declared (under the `project`/`mfe` namespaces) but not yet
shipped as discrete skills. The framework is template-agnostic and ships zero
template-specific content; template-specific capabilities arrive through
template bundles.

### Repository Structure

This repository ships the **ecosystem**: the runtime, type system, API layer,
UI kit, CLI, and AI tooling. What an application *becomes* is defined by templates, which
live and version outside this repository, in the templates repository linked
above.

```bash
FrontX/                              # Ecosystem repository root
├── architecture/                   # Constructor Studio SDLC artifacts (PRD, DESIGN, ADR, features)
├── packages/                       # Ecosystem packages (published to npm, except the AI tooling content)
│   ├── mfes/                       # Published library (core, standalone): MFE runtime — registration, loading, mounting, isolation
│   ├── gts-plugin/                 # Published library (core, standalone): GTS default type-system provider plugin
│   ├── api/                        # Published library (core, standalone): API communication protocols + service registry
│   ├── locale/                     # Published library (core, standalone) for locale formatting and parsing
│   ├── telemetry/                  # Published library (core, standalone): browser telemetry SDK
│   ├── ui-kit/                     # Published library (standalone): UI components
│   ├── cli/                        # Projects orchestration: template-resolution CLI (`frontx`)
│   └── ai-tooling/     # Projects orchestration: AI tooling content and library (private; bundled into the `frontx` CLI)
├── internal/                       # Internal build/lint config workspaces
├── scripts/                        # Architecture, version-policy, and test tooling
└── tsconfig.json                   # TypeScript config (ecosystem packages only)
```

### Developing the Ecosystem

To work on the ecosystem packages themselves — the runtime, type system, API
layer, CLI, and AI tooling:

```bash
git clone https://github.com/constructorfabric/gears-frontx.git
cd gears-frontx
npm ci
npm run build:packages       # build all ecosystem packages
npm run test:unit            # unit tests across packages/* and scripts/
npm run arch:check           # architecture-boundary gates
npm run arch:deps            # dependency-boundary rules
```

`npm run test:unit` fans out to every ecosystem package under `packages/*` and to
the repo-root `scripts/` toolchain; use
`npm run test:unit:watch` while iterating. Contributors should read the
[Validation](CONTRIBUTING.md#validation) section in [CONTRIBUTING.md](CONTRIBUTING.md).

## Documentation

- **[DECOMPOSITION.md](architecture/DECOMPOSITION.md)**: Project roadmap and feature decomposition
- **[PRD.md](architecture/PRD.md)**: Core philosophy, principles, and values
- **[CONTRIBUTING.md](CONTRIBUTING.md)**: How to contribute to the project (includes validation and unit-test commands)

## Community & Support

- **GitHub Issues**: Bug reports and feature requests
- **Discussions**: Architecture questions and best practices [discord](https://discord.com/channels/1364665811125670018/1428468824130191410)
- **Examples**: TODO


## License

FrontX is available under the [Apache License 2.0](LICENSE).

## Credits

Built with:
- [TypeScript](https://www.typescriptlang.org/) - Type safety across the ecosystem
- [Vitest](https://vitest.dev/) - Unit testing
- [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) - Architecture-boundary enforcement

The FrontX templates build on React and `@gears-frontx/ui-kit`. The runtime
itself is UI-framework-agnostic, so a template of your own may choose another stack.
