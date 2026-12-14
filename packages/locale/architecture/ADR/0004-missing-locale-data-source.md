---
status: proposed
date: 2026-12-14
description: Architecture decision on where the locale data the runtime's Intl lacks comes from — generated from a pinned CLDR release by checked-in scripts and committed whole.
---

# Source of Locale Data the Runtime Lacks

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [Generate from a pinned CLDR release, commit the output whole](#generate-from-a-pinned-cldr-release-commit-the-output-whole)
  - [Hand-written tables](#hand-written-tables)
  - [A runtime dependency on a CLDR data package](#a-runtime-dependency-on-a-cldr-data-package)
  - [Generate a trimmed subset](#generate-a-trimmed-subset)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-locale-adr-missing-locale-data-source`

## Context and Problem Statement

Some of what the package offers needs locale data the runtime's `Intl` does not provide everywhere or at all: person-name patterns, a region's measurement system, and — on runtimes without the native capability — week conventions, right-to-left scripts and the separators of a digital duration. Currency parsing also needs codes on runtimes that lack currency enumeration, and CLDR provides codes beyond the runtime's list. That data has to come from somewhere, be updated when locales change, and be trusted to match what `Intl` itself uses. Where does it come from, and how does it reach the package?

## Decision Drivers

* The data must agree with the standard the runtime's own `Intl` follows, so a fallback answers as the native capability would (`cpt-frontx-locale-fr-week-info`, `cpt-frontx-locale-fr-text-direction`, `cpt-frontx-locale-fr-duration`).
* The package has no runtime dependency (`cpt-frontx-locale-nfr-standalone`).
* Updating the data must be a repeatable step, and the data must be auditable against its source (`cpt-frontx-locale-nfr-reproducible-data`).
* A person name in a script the display locale does not use needs that script's patterns, whatever locales an application ships.

## Considered Options

* **Generate from a pinned CLDR release, commit the output whole** — checked-in scripts read the CLDR data packages at an exact pinned version and write the tables the package needs; the generated files are committed, never edited by hand, and carry the generator, the release and the Unicode notice.
* **Hand-written tables** — maintainers write the tables the package needs from the CLDR charts.
* **A runtime dependency on a CLDR data package** — the package loads CLDR data from a dependency at run time.
* **Generate a trimmed subset** — generate only the locales an application is known to ship.

## Decision Outcome

Chosen option: **Generate from a pinned CLDR release, commit the output whole**, because it is the only option that keeps the data identical to its source, reproducible, and free of a runtime dependency. Hand-written tables drift from CLDR silently and cannot be checked. A runtime data dependency contradicts the standalone boundary and ships far more data than the package reads. A trimmed subset was measured to save little: a name's script needs its own patterns whatever the user's locale, so a faithful trim keeps most of the data, while an unfaithful one formats names wrongly.

Regenerating is how a CLDR update lands: the pin changes, the scripts run, and the diff of the generated files is the update. The generated files ship with the Unicode licence the data requires. Currency parsing combines the generated currency codes with any codes the runtime enumerates on first use. Localized currency markers come from the runtime's formatters. The person-name tests run a small sample of CLDR's own test cases rather than fixtures copied from the data.

### Consequences

* Good, because the fallback data and the person-name patterns follow the same standard as the runtime's `Intl`.
* Good, because an update is one reviewable diff, and anyone can regenerate the files to confirm nothing was edited by hand.
* Good, because the package keeps zero runtime dependencies.
* Bad, because the package's data release and the runtime's own CLDR version can differ, so a fallback may answer as an older or newer CLDR does.
* Bad, because the generated person-name data is the largest part of the package; it is reachable only from the person-name entry point (`cpt-frontx-locale-adr-entry-point-shape`).
* Neutral, because the CLDR data packages are build-time inputs only and are never installed by consumers.

### Confirmation

Running the generators from the pinned release changes no generated file; each generated file names its generator and CLDR release; the Unicode licence ships in the package; and the person-name tests run CLDR's own sample cases.

## Pros and Cons of the Options

### Generate from a pinned CLDR release, commit the output whole

* Good, because it is reproducible and matches its source.
* Bad, because the data's CLDR version is fixed until someone regenerates.

### Hand-written tables

* Good, because the tables could be minimal.
* Bad, because nothing checks them against CLDR, and errors are silent.

### A runtime dependency on a CLDR data package

* Good, because updating the data is a dependency bump.
* Bad, because it adds a runtime dependency and ships far more data than the package reads.

### Generate a trimmed subset

* Good, because it could shrink the data.
* Bad, because a faithful trim saves little, and the package cannot know which name scripts an application will meet.

## More Information

**Scope of impact.** Governs the person-name patterns, the measurement-system tables, and the week, right-to-left script, territory, subdivision, currency-code and duration-separator tables. It does not govern data the runtime's `Intl` provides, which the package always reads from the runtime first (`cpt-frontx-locale-principle-runtime-first`).

**Review trigger.** Revisit when ECMA-402 provides person-name formatting or the remaining fallbacks become universally available, which would let the corresponding generated data be removed.

**Checklist applicability.**

* ARCH, DATA, MAINT — applicable and addressed above: the decision fixes the package's data provenance and its update path.
* COMPL — applicable: the generated data carries the Unicode licence and notice.
* PERF — addressed under Consequences: the data's size is confined to the entry point that needs it.
* SEC, REL, OPS — Not applicable because the data is static, build-time content with no runtime acquisition.
* INT — Not applicable because the data is internal and not part of the public contract.
* TEST — addressed under Confirmation.
* UX — Not applicable because the data's effect on users is the formatted output the PRD requires.
* BIZ — Not applicable beyond the decision drivers.

## Traceability

- **PRD**: [../PRD.md](../PRD.md)
- **DESIGN**: [../DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements or design elements:

* `cpt-frontx-locale-nfr-reproducible-data` — the generated data is reproducible from the pinned release.
* `cpt-frontx-locale-nfr-standalone` — the data reaches the package without a runtime dependency.
* `cpt-frontx-locale-fr-person-name`, `cpt-frontx-locale-fr-measurement-system`, `cpt-frontx-locale-fr-week-info`, `cpt-frontx-locale-fr-text-direction`, `cpt-frontx-locale-fr-duration`, `cpt-frontx-locale-fr-number-parsing` — the capabilities the generated data serves.
* `cpt-frontx-locale-constraint-generated-data` — the design constraint that keeps the generated files untouched by hand.
