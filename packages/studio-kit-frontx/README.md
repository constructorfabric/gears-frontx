# FrontX AI Tooling Kit

Constructor Studio kit that gives AI agents ecosystem-level fluency for FrontX
projects — MFE runtime substrate, GTS type system, API protocol surface, and CLI
scaffolding — routes a FrontX request to the capability that serves it, and
creates a project from a stated intent. Solution-agnostic base only; no
template-specific content ships here.

Delivered as a Constructor Studio kit, installed from this repository by Git
reference (`cpt-frontx-adr-ai-tooling-framework-packaging`). The
`@gears-frontx/studio-kit-frontx` package is private: it is not published
to npm.

## Kit shape

| Path | Resource | Kind | Purpose |
|---|---|---|---|
| `.cf-studio-kit.toml` | — | manifest | Canonical declarative installation manifest |
| `SKILL.md` | `frontx_skill` | skill | Ecosystem skill surface, discoverable at session start; carries the routing section that states which capability serves each kind of FrontX request |
| `skills/project-scaffolding/SKILL.md` | `frontx_project_scaffolding` | skill | Builds from a stated intent, whether the target is a new project or one that already holds applied templates: matches the intent against the descriptions installed templates declare, applies the chosen set over the `frontx` command surface, then, through the applied templates' own activated skills, realizes each named unit that no installed template claims and that lies inside selected or already-applied template ground; any other unit is reported as residual work and nothing is written for it. When a project is requested and no template is registered it follows the setup procedure for offering the default source |
| `skills/setup/SKILL.md` | `frontx_setup` | skill | Shows which templates are registered, registers a source, brings registered sources up to date and removes a template or a source on explicit request; states the one procedure for offering the default source |
| `sources/default-source.json` | `frontx_default_source` | data | The kit's default source address as data, read by the setup skill; the kit carries an address, never templates |
| `skills/ui-verification/SKILL.md` | `frontx_ui_verification` | skill | Verifies a rendered interface in a headless browser, walking each declared UI dimension and reporting coverage |
| `skills/ui-verification/verification-checklist.md` | `frontx_verification_checklist` | checklist | The checks the verification skill performs |
| `skills/ui-verification/scripts/verify-walk.mjs` | `frontx_verify_walk` | script | Performs the verification walk and produces the coverage rows |
| `AGENTS.md` | `frontx_agents` | rule | Agent navigation and package-boundary rules |
| `guidelines/` | `frontx_guidelines` | directory | Ecosystem guidelines (boundaries, constraints, the staged-step rule for extension work) |

Every resource identifier carries the `frontx_` prefix (KIT-1) so the kit's
resources cannot collide with another kit installed in the same project.

## Install

### In a consuming project

`cfs kit install` resolves a kit from GitHub, a generic Git URL, or a local
directory. The kit lives in this monorepo, so it installs from the repository
subdirectory. `cfs generate-agents` then writes the agent integrations for the
kit's skills:

```sh
cfs kit install git/https://github.com/constructorfabric/gears-frontx.git//packages/studio-kit-frontx
cfs generate-agents
```

The `.git` before `//` is required: in an `https://` source, Studio separates
the subdirectory from the repository URL only at `.git//`.

`--version` picks the Git reference to install: a tag, a branch, or a full
commit SHA. See `cfs kit install --help`.

The kit is not published to npm. Versions up to 0.3.1 were; install from Git
instead.

A Git install receives the kit's directory as Git holds it, so every declared
resource `source` must be a path Git does not ignore. A source under `dist/`,
for one, leaves the resource declared and absent from every installed copy,
which the kit's own suite asserts against.

Installation records the kit at `[kits.frontx]` in
`.cf-studio/config/core.toml`. Only declared resources install, each at its
`install_path`.

### In this monorepo

Already registered — do not re-install. The registration uses
`install_mode = "register"` against `../packages/studio-kit-frontx`, so
resources resolve in place from source rather than being copied, and edits to
`SKILL.md`/`skills/`/`AGENTS.md`/`guidelines/` take effect without a reinstall.

## Validate

```sh
cfs kit validate packages/studio-kit-frontx
```

Omitting the path validates every kit registered in `core.toml`, which is what
CI runs — this kit is covered there because it is registered.

## Notes

The kit was migrated from the legacy Cypilot `manifest.toml` format. Studio still
accepts that format, so the migration is forward-compatibility rather than a
compliance fix.

The authoritative description of what this kit delivers is the architecture of
record — the root `architecture/DECOMPOSITION.md` (`cpt-frontx-feature-ai-kit-packaging`)
and this package's `architecture/features/ai-kit-packaging/FEATURE.md`. The resource table above
states what the manifest declares today; where the two differ, the artifacts
govern.
