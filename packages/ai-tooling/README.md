# FrontX AI Tooling Content

The AI tooling content gives AI agents ecosystem-level fluency for FrontX
projects — MFE runtime substrate, GTS type system, API protocol surface, and CLI
scaffolding — routes a FrontX request to the capability that serves it, and
creates a project from a stated intent. Solution-agnostic base only; no
template-specific content ships here.

The `@gears-frontx/ai-tooling` package is private and is not published to npm.
The `frontx` CLI bundles this content when it is built and takes its version.
`frontx init` installs it into a project under `.frontx/base/`, mirroring the
layout below, and writes the pointer files each supported coding tool reads.

## Content layout

| Path | Resource | Kind | Purpose |
|---|---|---|---|
| `frontx-content.json` | — | manifest | Declares every resource of the content |
| `SKILL.md` | `frontx_skill` | skill | Ecosystem skill surface, discoverable at session start; carries the routing section that states which capability serves each kind of FrontX request |
| `skills/project-scaffolding/SKILL.md` | `frontx_project_scaffolding` | skill | Builds from a stated intent, whether the target is a new project or one that already holds applied templates: matches the intent against the descriptions installed templates declare, applies the chosen set over the `frontx` command surface, then, through the applied templates' own activated skills, realizes each named unit that no installed template claims and that lies inside selected or already-applied template ground; any other unit is reported as residual work and nothing is written for it. When a project is requested and no template is registered it follows the setup procedure for offering the default source |
| `skills/setup/SKILL.md` | `frontx_setup` | skill | Shows which templates are registered, registers a source, brings registered sources up to date and removes a template or a source on explicit request; states the one procedure for offering the default source |
| `sources/default-source.json` | `frontx_default_source` | data | The default source address as data, read by the setup skill; the content carries an address, never templates |
| `skills/ui-verification/SKILL.md` | `frontx_ui_verification` | skill | Verifies a rendered interface in a headless browser, walking each declared UI dimension and reporting coverage |
| `skills/ui-verification/verification-checklist.md` | `frontx_verification_checklist` | checklist | The checks the verification skill performs |
| `skills/ui-verification/scripts/verify-walk.mjs` | `frontx_verify_walk` | script | Performs the verification walk and produces the coverage rows |
| `AGENTS.md` | `frontx_agents` | rule | Agent navigation and package-boundary rules |
| `guidelines/` | `frontx_guidelines` | directory | Ecosystem guidelines (boundaries, constraints, the staged-step rule for extension work) |

Every resource identifier is unique within the manifest (AIT-1), and the content
cites each resource by its `frontx_` id.

## Install

Run `frontx init` in a project. It copies the declared resources to
`.frontx/base/` and records what it wrote. Only declared resources install.

## Validate

```sh
npm run test
```

The package's own test suite validates the manifest against the shipped files:
every declared resource exists, no undeclared file ships, and no document body
names a template.

## Notes

The authoritative description of what this content delivers is the architecture of
record — the root `architecture/DECOMPOSITION.md` (`cpt-frontx-feature-ai-content-packaging`)
and this package's `architecture/features/ai-content-packaging/FEATURE.md`. The resource table above
states what the manifest declares today; where the two differ, the artifacts
govern.
