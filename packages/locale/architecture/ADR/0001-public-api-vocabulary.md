---
status: proposed
date: 2026-12-14
description: Architecture decision on the vocabulary of the locale package's public API — the names, option shapes and types it exposes — grounded in ECMA-402 Intl and CLDR person-name formatting, with options for package-specific behavior.
---

# Public API Vocabulary

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [Mirror ECMA-402 and CLDR](#mirror-ecma-402-and-cldr)
  - [A vocabulary of the package's own](#a-vocabulary-of-the-packages-own)
  - [Adopt a third-party internationalization library's vocabulary](#adopt-a-third-party-internationalization-librarys-vocabulary)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-locale-adr-public-vocabulary`

## Context and Problem Statement

The locale package exposes functions that format, parse and report facts about locales, and each of them needs names: for the function, for the locale argument, for every option, and for the types it returns. Those names are the contract every consumer writes against and the first thing a developer has to learn. Where should that vocabulary come from, so that it fits every application that may depend on the package rather than the use cases of the first ones?

## Decision Drivers

* A developer who already knows the runtime's `Intl` API should need nothing new to call the package (`cpt-frontx-locale-fr-number-formatting`, `cpt-frontx-locale-fr-instant-formatting`).
* The surface must not encode the habits of any one organization or product: names, defaults and option shapes have to make sense to an application nobody had in mind when the package was written.
* Options the runtime gains later should reach the caller without the package renaming or re-describing them.
* Person names need a field model that works across scripts and name orders, which no single product's user model provides (`cpt-frontx-locale-fr-person-name`).

## Considered Options

* **Mirror ECMA-402 and CLDR** — function and option names follow `Intl`; the locale is `Intl.LocalesArgument`; use `Intl` option names and types where applicable, with package-defined options for additional behavior; person names use CLDR's person-name fields and usages.
* **A vocabulary of the package's own** — names and option shapes designed for the package, such as a dedicated money option set or an `initials` helper for names.
* **Adopt a third-party internationalization library's vocabulary** — expose the shapes of an established message-formatting or locale library.

## Decision Outcome

Chosen option: **Mirror ECMA-402 and CLDR**, because developers can reuse the vocabulary they already know from the standards wherever it applies. The locale argument is `Intl.LocalesArgument` everywhere, and an invalid tag throws `RangeError` exactly as `Intl` does. Number and instant formatting take `Intl.NumberFormatOptions` and `Intl.DateTimeFormatOptions` unchanged, so money, percents and units are `Intl`'s `currency`, `percent` and `unit` styles rather than functions of their own; a percent value is therefore a fraction, as `Intl` formats it, and parsing a percent returns a fraction too. Where the package defines a type of its own — a calendar date, a local time, a duration record, a parse result — it is a plain value in an ISO-style format or a record named after the units ECMA-402 uses. The person-name type uses CLDR's fields (`given`, `given2`, `surname`, `surnamePrefix`, `surname2`, `generation`, `credentials`, an informal given name), its lengths, its usages and its formality, including CLDR's `monogram` usage.

### Consequences

* Good, because a developer reads the package's signatures in terms of a standard they can look up, and the package's documentation can point to ECMA-402 and CLDR instead of restating them.
* Good, because an option the runtime adds to `Intl` reaches the caller through the same option bag with no package release.
* Good, because the person-name model covers name orders and scripts the package's first consumers never needed.
* Bad, because the package inherits `Intl`'s conventions where an application might prefer another — a percent is a fraction, not a number of percent.
* Bad, because a public signature that names an `Intl` type ties the package's types to the ECMA-402 edition consumers' tooling knows.
* Neutral, because options `Intl` accepts but a parser cannot read back — compact notation, a sign display that drops the sign — are refused by the parser with a `RangeError` rather than renamed away.

### Confirmation

The exported option types reuse `Intl` types or fields and CLDR person-name settings where those standards define the behavior. Package-defined additions include `FileSizeFormatOptions.base`, parser `mode` and `inputLocales`, calendar-date parsing's `reference` and `twoDigitYearStart`, and duration formatting's `smallestUnit` and `largestUnit`. The package's type-level tests assert the exported option and result types of the public signatures.

## Pros and Cons of the Options

### Mirror ECMA-402 and CLDR

* Good, because standard options retain their established names and meanings.
* Good, because it follows the runtime as `Intl` evolves.
* Bad, because the package cannot smooth over an `Intl` convention it would have chosen differently.

### A vocabulary of the package's own

* Good, because names could be tuned to common screens, such as a dedicated money call.
* Bad, because every name is one more thing to learn, and its defaults would encode the habits of the applications it was designed for.
* Bad, because each new `Intl` option needs a package change before callers can use it.

### Adopt a third-party internationalization library's vocabulary

* Good, because some developers already know it.
* Bad, because it ties the public surface to another project's evolution and brings message-formatting concerns the package does not own (`cpt-frontx-locale-design-locale`).
* Bad, because those libraries themselves wrap `Intl`, so their vocabulary is one translation further from the standard.

## More Information

**Scope of impact.** Governs the names, option shapes and value types of all four public entry points. How the surface is split into entry points is decided in `cpt-frontx-locale-adr-entry-point-shape`; what the parsers accept, in `cpt-frontx-locale-adr-parse-acceptance`.

**Review trigger.** Revisit if ECMA-402 standardizes a capability the package provides under a different name or shape — parsing, person names, plain dates and times — so the package can follow the standard.

**Checklist applicability.**

* ARCH, INT, MAINT — applicable and addressed above: the vocabulary is the package's integration contract and the main driver of its maintenance cost.
* SEC, PERF, REL, DATA, OPS, COMPL — Not applicable because naming carries no security, performance, reliability, data, operational or compliance consequence.
* TEST — addressed under Confirmation.
* UX — Not applicable because no user sees the API.
* BIZ — Not applicable beyond the decision drivers; requirements are cited by ID below.

## Traceability

- **PRD**: [../PRD.md](../PRD.md)
- **DESIGN**: [../DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements or design elements:

* `cpt-frontx-locale-fr-locale-argument` — the locale argument is `Intl.LocalesArgument` and fails as `Intl` fails.
* `cpt-frontx-locale-fr-number-formatting` — money, percent and unit formatting are `Intl` number options, not separate functions.
* `cpt-frontx-locale-fr-person-name` — the person-name type uses CLDR's fields, lengths, usages and formality.
* `cpt-frontx-locale-principle-standard-vocabulary` — the design principle this decision establishes.
