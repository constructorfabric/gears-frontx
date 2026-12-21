---
status: accepted
date: 2026-06-05
description: "Decides that the AI tooling framework is plain content plus a JSON manifest that the `frontx` CLI bundles, installs into a project and refreshes."
---

# AI Tooling Framework Packaging


<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [Content bundled in and installed by the `frontx` CLI](#content-bundled-in-and-installed-by-the-frontx-cli)
  - [Constructor Studio kit](#constructor-studio-kit)
  - [In-repo scaffolding](#in-repo-scaffolding)
  - [Agent capabilities delivered per package](#agent-capabilities-delivered-per-package)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-ai-tooling-adr-ai-tooling-framework-packaging`
## Context and Problem Statement

The AI Tooling Framework (`cpt-frontx-ai-tooling-component-framework`, packaged as `ai-tooling`) must reach a consuming project so that AI agents working in that project gain the framework's skills and ecosystem-knowledge artifacts at session start (`cpt-frontx-fr-ai-session-start-knowledge`). Delivery runs from the `frontx` CLI into the project and into each supported coding tool, as the installation contract requires (`cpt-frontx-ai-tooling-contract-content-installation`), and the framework exposes a single versioned public surface (`cpt-frontx-interface-ai-tooling-framework`). What packaging and distribution form should the framework take so that a project creator needs nothing beyond the `frontx` CLI, the framework presents one governed public surface, and it carries no template-specific content of its own?

## Decision Drivers

* **Capabilities available at session start** — installing the framework must make its skills and ecosystem-knowledge artifacts available to AI agents from the first interaction, with no separate training or setup step (`cpt-frontx-fr-ai-session-start-knowledge`).
* **Nothing beyond the `frontx` CLI** — a project creator who has only the CLI receives the framework; no further tool or runtime is a prerequisite (`cpt-frontx-fr-cli-ai-content-install`).
* **One governed, versioned public surface** — the delivered artifact is the framework's public interface (`cpt-frontx-interface-ai-tooling-framework`); its compatibility must be governed by an explicit versioning policy rather than left implicit.
* **Declarative, repeatable install and refresh** — what gets installed, and where, should be declared rather than imperative, so installation and later refreshes are deterministic and inspectable.
* **Stable resource identity** — every delivered resource has an identifier that the content cites and that the manifest declares.
* **Reuse of a proven distribution substrate** — a distribution mechanism that already serves this purpose should be reused rather than duplicated.

## Considered Options

* **Content bundled in and installed by the `frontx` CLI** — the framework is plain content plus a JSON manifest that declares, per resource, an id, a path, a kind, an entry-point flag and a user-editable flag. The `frontx` CLI bundles the package at build time, installs the content into a project and generates the files each supported coding tool reads, and refreshes the installation by running the same command again. The content ships inside the published CLI package and takes its version.
* **Constructor Studio kit** — the framework ships as a Constructor Studio kit with a declarative `.cf-studio-kit.toml`, versioned in this repository and installed through the Constructor Studio CLI by source reference.
* **In-repo scaffolding** — the framework's capabilities are copied into each consuming project at scaffold time, with no separately versioned package to install or refresh.
* **Agent capabilities delivered per package** — besides the framework's content, any ecosystem library package may ship its own declared skills and rules under its own resource prefix, installed into a project beside the framework's.

## Decision Outcome

Chosen option: **Content bundled in and installed by the `frontx` CLI**, because it is the only option that lets a project creator receive the framework with the `frontx` CLI alone while keeping one declaratively-described public surface. The framework is plain content plus a JSON manifest owned by FrontX, in the style of `frontx-template.json` and `extension.json`; the manifest enumerates exactly the resources to install, and the CLI reads and validates it. The package stays a private workspace package; the published `@gears-frontx/cli` bundles it at build time and keeps zero runtime dependencies, so there is one install and one version, and the content takes the CLI's version. The one dependency edge is from the CLI to `ai-tooling`; `ai-tooling` reaches the CLI only over its command surface.

The driver "reuse of a proven distribution substrate" is answered by the CLI's own distribution: the published CLI package, its release flow and its version policy already deliver the product to every creator, and the framework rides on them instead of adding a second channel with its own installer, source references and release line. The Constructor Studio substrate is proven too, but reusing it would make the Constructor Studio CLI and its runtime a prerequisite for every creator and would tie the content's format to a tool this ecosystem does not own.

The framework's public surface is a library boundary whose stability is governed by the matched-version artifact-distribution policy decided in `cpt-frontx-adr-artifact-versioning-and-distribution`: an incompatible change to the surface requires a major version bump, while minor and patch versions preserve backward compatibility. The scope of this decision is the framework's packaging form, its agent-facing resource-kind model — public agent entry points are declared as resources of kind `skill` or `rule`, with each entry point's applicability metadata carried in the resource document itself rather than in manifest fields, and supporting knowledge content declared as non-public resources (AIT-4) — and its distribution and install path; it does not decide the shape of any template-carried AI extension (that is `cpt-frontx-ai-tooling-adr-template-ai-extension-contract`) nor how installed extensions are discovered (that is `cpt-frontx-ai-tooling-adr-extension-discovery-activation`). The Constructor Studio option puts a second tool and a second version line between the creator and the framework; the in-repo-scaffolding option gives no separately versioned surface and no clean refresh path, so the framework's capabilities could not evolve and be re-delivered independently of each project.

An ecosystem library package has no agent-facing delivery of its own: it ships its documentation, and the one content package the CLI installs stays the only thing that installs agent capabilities into a project. Delivering capabilities per package would add a second manifest, a second install step and a second release line beside it. A template that chooses a library package may carry guidance for it in its own bundle, through the template AI-extension contract (`cpt-frontx-ai-tooling-adr-template-ai-extension-contract`); the framework itself names no template and no package it does not own.

### Consequences

* Good, because installing the content makes the framework's skills and ecosystem-knowledge artifacts available to AI agents at session start through the one command the creator already has.
* Good, because the manifest declares exactly what is installed and where, so installation and refresh are deterministic and inspectable.
* Good, because the content is one governed public surface whose compatibility is bound to the matched-version policy.
* Good, because one install and one version leave no pairing of the content with the CLI to negotiate.
* Bad, because the framework's deliverable form is constrained to what the manifest's resource model can express; a capability that does not fit it needs the manifest extended.
* Bad, because FrontX owns and maintains the manifest format and the install logic itself instead of inheriting them from an external substrate.
* Bad, because a content change reaches creators only with a CLI release.

### Confirmation

Compliance is confirmed by the `ai-tooling` package's own test suite, which parses the shipped JSON manifest from disk and asserts that every declared resource source exists, that resource ids are unique, and that the manifest passes the CLI's manifest validation. The same suite asserts the agent-facing resource-kind model: every resource the manifest flags as an entry point is of kind `skill` or `rule`, and each such resource's document carries non-empty applicability metadata in its frontmatter or description (AIT-4). The CLI's own tests confirm that the install writes only declared resources, each at its declared place. A public-interface compatibility check (tied to the matched-version policy) asserts that an incompatible change to the content's public surface is accompanied by a major version bump. Design and code review confirm the content carries no template-specific content.

## Pros and Cons of the Options

### Content bundled in and installed by the `frontx` CLI

The framework is plain content plus a JSON manifest; the `frontx` CLI bundles it, installs it into a project and into each supported coding tool, and refreshes it.

* Good, because a creator needs only the `frontx` CLI.
* Good, because the manifest declares install targets deterministically and supports repeatable refreshes.
* Good, because the content takes the CLI's version, so there is one release line.
* Good, because it reuses the CLI's own distribution rather than adding a channel.
* Neutral, because it composes with the matched-version policy, which is a separate decision it relies on for compatibility governance.
* Bad, because FrontX owns the manifest format and the install logic.
* Bad, because the deliverable is bounded by what the manifest's resource model can express.

### Constructor Studio kit

The framework ships as a Constructor Studio kit with a declarative `.cf-studio-kit.toml`, installed through the Constructor Studio CLI by source reference; the kit is the public surface.

* Good, because the declarative kit manifest gives deterministic install targets and repeatable updates.
* Good, because a namespaced resource-id rule gives collision-free identity beside other kits in a shared project.
* Good, because it reuses a proven declarative install substrate rather than writing one.
* Bad, because the creator needs the Constructor Studio CLI and its runtime in addition to the `frontx` CLI.
* Bad, because the content's format, install path and release line follow a tool this ecosystem does not own.
* Bad, because the framework is installed and versioned separately from the CLI it drives, so the pairing of the two must be governed.

### In-repo scaffolding

The framework's capabilities are copied into each project at scaffold time, with no separately versioned package.

* Good, because there is no separate artifact to publish or install.
* Bad, because there is no separately versioned public surface to govern for compatibility.
* Bad, because there is no clean refresh path: capabilities cannot evolve and be re-delivered independently of each project's scaffolded copy.

### Agent capabilities delivered per package

Besides the framework's content, a library package ships its own declared skills and rules under its own resource prefix, and they are installed into a project beside the framework's.

* Good, because a package's skill can be derived from the documentation that package ships at each version, so the two cannot drift apart.
* Good, because a package-scoped resource prefix keeps each package's resources attributable and free of collisions.
* Bad, because every such package adds a manifest, an install step and a release line of its own, so a creator no longer receives everything with one command.
* Bad, because the framework's content would have to name the packages whose capabilities it expects, which ties the solution-agnostic base to particular packages.
* Bad, because a template that chooses a library package can already carry guidance for it in its own bundle, where the choice of package is made.

## More Information

The framework's package, `@gears-frontx/ai-tooling`, is private and is not published to npm on its own. The published `@gears-frontx/cli` bundles it at build time and keeps zero runtime dependencies, so the CLI package is the framework's only distribution channel and the content has none of its own.

Integration treatment (INT): the content installation is the integration contract (`cpt-frontx-ai-tooling-contract-content-installation`), an internal contract in which `ai-tooling` provides content and the JSON manifest and the `frontx` CLI installs them. **Interface stability and versioning (INT-ADR-001)** — the content's public surface is `cpt-frontx-interface-ai-tooling-framework`; an incompatible change to it requires a major version bump, while minor and patch versions preserve backward compatibility, governed by the matched-version policy. **Contract changes (INT-ADR-002)** — the installation contract remains backward-compatible across minor and patch versions; an incompatible change to it is a public-interface change subject to the same compatibility policy, and consumers are notified through the version bump. There is no wire protocol to version here.

Applicability of the remaining checklist categories: **PERF** — Not applicable, because no latency or throughput budget is bound to the packaging form. **SEC** — Not applicable, because no secret material and no authentication surface are introduced by the packaging decision. **REL** — Not applicable, because there is no service-availability target; install and refresh run locally and on demand. **DATA** — Not applicable, because no persistent database or schema is defined here. **OPS** — Not applicable, because there are no runbooks or operational procedures for a local install. **COMPL** — Not applicable, because no regulatory obligation bears on the packaging form. **ARCH-ADR-008 (supersession)** — Not applicable, because this ADR supersedes no live ADR. **Review cadence**: revisit if the manifest's resource model cannot express a required framework capability, or if a distribution channel beyond the CLI package becomes a requirement.

## Traceability

- **PRD**: [PRD.md](../../../../architecture/PRD.md)
- **DESIGN**: [DESIGN.md](../../../../architecture/DESIGN.md)

This decision directly addresses the following requirements and design elements:

* `cpt-frontx-ai-tooling-contract-content-installation` — This decision defines the packaging and install path that realizes the content-installation contract through the `frontx` CLI.
* `cpt-frontx-fr-ai-session-start-knowledge` — Installing the content is what makes the framework's skills and ecosystem-knowledge artifacts available to AI agents at session start.
* `cpt-frontx-fr-ai-agent-skill-resources` — This decision fixes the agent-facing resource-kind model that exposes the framework's capabilities as declared resources a conforming agent host can discover and invoke.
* `cpt-frontx-fr-cli-ai-content-install` — The CLI installs and refreshes the framework's content in a project and generates the per-tool files; this decision binds the framework's delivery to that command.
* `cpt-frontx-interface-ai-tooling-framework` — The bundled content and its manifest are the delivered public surface of this interface; this decision fixes its packaging form and binds its compatibility to the matched-version policy.
* `cpt-frontx-ai-tooling-component-framework` — This component is packaged as `ai-tooling`; this decision determines that packaging and its resource-identity rule.
