---
status: proposed
date: 2026-12-14
description: Architecture decision on the shape of the locale package's public surface — standalone functions taking the locale first, grouped by domain behind four entry points.
---

# Shape of the Public Entry Points

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [Standalone functions, locale first, one entry point per domain](#standalone-functions-locale-first-one-entry-point-per-domain)
  - [A locale-bound object](#a-locale-bound-object)
  - [Standalone functions behind a single entry point](#standalone-functions-behind-a-single-entry-point)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-locale-adr-entry-point-shape`

## Context and Problem Statement

The package offers several dozen functions across four domains: locale facts, numbers, dates and times, and person names. The domains carry data of very different weight — the person-name patterns are the largest data the package holds, and most screens format no names. How should the functions be exposed so that an application pays only for what it uses, and how does a caller tell a function which locale to use?

## Decision Drivers

* An application that formats only numbers must not carry person-name data (`cpt-frontx-locale-nfr-tree-shaking`).
* The caller always supplies the locale; the package never chooses one (`cpt-frontx-locale-fr-locale-argument`).
* A call must be able to use a different locale from the one next to it — a value shown in the locale of the data's region beside a page in the user's locale — without building anything first.
* The surface grows a domain at a time and must not turn into one object that every consumer imports whole.

## Considered Options

* **Standalone functions, locale first, one entry point per domain** — every function takes the locale as its first argument; functions are grouped behind the package root (locale facts) and the `./number`, `./date` and `./name` subpaths.
* **A locale-bound object** — a factory takes the locale once and returns an object whose methods format, parse and report facts.
* **Standalone functions behind a single entry point** — locale-first functions, all exported from the package root.

## Decision Outcome

Chosen option: **Standalone functions, locale first, one entry point per domain**, because it is the only option in which importing one domain cannot pull in another's data and every call names its own locale. A locale-bound object gathers every method on one value, so a bundler cannot drop the methods a consumer never calls — and with them the person-name data — and it grows with every domain the package adds. A single entry point keeps the functions separate, but leaves dropping unused domains to the consumer's bundler's analysis of one large module; four entry points make the boundary part of the contract. The package declares no side effects, so each entry point is tree-shaken further within its domain.

### Consequences

* Good, because an application that imports the numbers entry point loads no date, name or locale-fact code beyond what the four entry points share.
* Good, because each call states its locale, so mixing locales on one screen needs no extra object.
* Good, because a new domain adds an entry point rather than widening an existing one.
* Bad, because a caller passes the locale on every call; an application that formats everything in one locale wraps the functions itself.
* Bad, because four entry points are four specifiers to keep stable: renaming or merging one is a breaking change.
* Neutral, because the functions keep their speed by sharing cached `Intl` formatters among themselves rather than inside an object, which requires the four entry points to share one copy of their common internals.

### Confirmation

The package's export map lists exactly the root and the three domain subpaths; the package declares no side effects; and code review confirms that the generated person-name data is imported only from the person-name domain and that every locale-aware public function takes the locale as its first parameter.

## Pros and Cons of the Options

### Standalone functions, locale first, one entry point per domain

* Good, because the domain boundary is enforced by the export map, not by a bundler's analysis.
* Good, because the functions are plain and stateless to call.
* Bad, because the locale is repeated on every call.

### A locale-bound object

* Good, because the locale is given once.
* Bad, because the object carries every domain's methods, defeating tree-shaking of the name data.
* Bad, because every new capability widens the one object every consumer holds.

### Standalone functions behind a single entry point

* Good, because there is one import specifier.
* Bad, because keeping unused domains out of a bundle depends on the consumer's bundler.

## More Information

**Scope of impact.** Governs how the public surface is divided and how the locale reaches a function. The names and option shapes are decided in `cpt-frontx-locale-adr-public-vocabulary`. That the four entry points share one module graph, so their caches exist once, is a build constraint of the DESIGN (`cpt-frontx-locale-constraint-esm-only`).

**Review trigger.** Revisit if a domain's data grows to the point where a domain itself needs splitting, or if consumers consistently wrap the functions in a locale-bound helper of their own.

**Checklist applicability.**

* ARCH, INT, PERF, MAINT — applicable and addressed above: the shape is the package's integration surface and decides what a consumer's bundle carries.
* SEC, REL, DATA, OPS, COMPL — Not applicable because the shape of the surface has no security, reliability, data, operational or compliance consequence.
* TEST — addressed under Confirmation.
* UX — Not applicable because no user sees the API; bundle size is covered under PERF.
* BIZ — Not applicable beyond the decision drivers.

## Traceability

- **PRD**: [../PRD.md](../PRD.md)
- **DESIGN**: [../DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements or design elements:

* `cpt-frontx-locale-fr-locale-argument` — the locale is every locale-aware function's first argument.
* `cpt-frontx-locale-fr-independent-publication` — the package publishes one entry point per domain.
* `cpt-frontx-locale-nfr-tree-shaking` — the domain boundary keeps unused domains, and the person-name data, out of a consumer's bundle.
* `cpt-frontx-locale-interface-package-entry` — the entry-point table the DESIGN records.
