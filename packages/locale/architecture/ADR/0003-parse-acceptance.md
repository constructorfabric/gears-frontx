---
status: proposed
date: 2026-12-14
description: Architecture decision on what the locale package's parsers accept — by default any text every input locale reads as the same single value without loss, with a strict mode that reads only the formatter's own output.
---

# What Parsing Accepts

<!-- toc -->

- [Context and Problem Statement](#context-and-problem-statement)
- [Decision Drivers](#decision-drivers)
- [Considered Options](#considered-options)
- [Decision Outcome](#decision-outcome)
  - [Consequences](#consequences)
  - [Confirmation](#confirmation)
- [Pros and Cons of the Options](#pros-and-cons-of-the-options)
  - [One reading or invalid, lenient by default](#one-reading-or-invalid-lenient-by-default)
  - [Strict only](#strict-only)
  - [Best guess](#best-guess)
- [More Information](#more-information)
- [Traceability](#traceability)

<!-- /toc -->

**ID**: `cpt-frontx-locale-adr-parse-acceptance`

## Context and Problem Statement

The package parses numbers, calendar dates and local times that users type. Users type in more forms than any formatter writes — without padding, with a month name instead of a number, with native or ASCII digits, in the convention of a second language they also use — and some of those forms mean different values in different locales: `03/04/2026` is the 3rd of April in German and the 4th of March in US English. Which text should a parser accept, and what should it do with text it could read more than one way?

## Decision Drivers

* A value read differently from what the user meant is worse than a value refused (`cpt-frontx-locale-fr-one-reading`).
* Applications must be able to accept input in languages other than the display locale — a user who reads one language and types dates in another.
* Everything the package itself displays in an editable field must read back unchanged (`cpt-frontx-locale-fr-round-trip`).
* The result must not depend on when the parser runs, so a parser never reads the clock (`cpt-frontx-locale-fr-calendar-date-parsing`).

## Considered Options

* **One reading or invalid, lenient by default** — each input locale reads the whole text; the text is valid only if every reading, including any ISO reading, is the same value and nothing typed is lost; a strict mode reads only the first resolved locale's formatter output and the stated ISO forms.
* **Strict only** — accept only what the locale's formatter writes, plus ISO.
* **Best guess** — accept anything any input locale can read, and pick one value when readings disagree, by locale preference order.

## Decision Outcome

Chosen option: **One reading or invalid, lenient by default**, because it is the only option that accepts the forms users type while never returning a value the user may not have meant. Strict-only parsing refuses ordinary input, such as an unpadded date or a date the package itself would display with a different field width. Best-guess parsing returns a value for `03/04/2026` under German and US English together, and that value is wrong for half of those users without anyone noticing. Under the chosen rule that text is invalid, and the application asks the user to correct it.

The rule has four parts that hold for numbers, dates and times alike: each input locale reads the whole text on its own, and all that read it must agree; ISO forms are accepted unless an input locale reads them differently; with the default input locales, a lenient result is never a different value than strict parsing of the same text returns; and missing date fields are completed only from a reference date the caller passes. Strict mode remains for fields that must accept exactly what the formatter writes. Every parser returns one of three outcomes — a valid value in its plain format, empty for blank input, or invalid.

### Consequences

* Good, because a parsed value is always one the text unambiguously means in every language the caller declared.
* Good, because the package's own output with exactly one reading parses back, which its tests hold for formatter output across locales.
* Good, because an application serves users who type in a second language by passing input locales, with no parser of its own.
* Bad, because more input locales mean more text refused as ambiguous; the caller chooses the trade-off.
* Bad, because the lenient grammars are larger than a strict reader and cost more to run per call.
* Neutral, because a partial date without a reference date is refused even when a complete reading also exists, so the outcome never depends on an implicit "today".

### Confirmation

The package's tests assert that conflicting readings across input locales are invalid, that a lenient result is never a different value than a strict reading of the same text, that partial dates need a reference date, and that formatter output across a sweep of locales parses back to its value. Code review confirms that no parser reads the clock.

## Pros and Cons of the Options

### One reading or invalid, lenient by default

* Good, because it accepts the forms users type and refuses only what is genuinely ambiguous.
* Bad, because its grammar is broader and its cost higher than a strict reader's.

### Strict only

* Good, because it is simple and fast.
* Bad, because it refuses ordinary input, including forms the package itself writes at a different field width.

### Best guess

* Good, because it almost never refuses input.
* Bad, because it silently returns a value the user may not have meant.

## More Information

**Scope of impact.** Governs the acceptance rule of the number, calendar-date and local-time parsers. The parsed value formats are a contract of the PRD (`cpt-frontx-locale-contract-value-formats`); the grammars each parser reads are specified in the numbers and dates-and-times FEATUREs.

**Review trigger.** Revisit if consumers need a parser outcome that distinguishes incomplete input from invalid input, or if ECMA-402 standardizes parsing.

**Checklist applicability.**

* ARCH, INT, REL, UX — applicable and addressed above: the rule decides what values enter an application from user input and what users are asked to correct.
* DATA — applicable: the rule guarantees that a stored value is one the text unambiguously means.
* PERF — addressed under Consequences: lenient parsing reads the text once per input locale.
* SEC — Not applicable because parsing processes caller-supplied text in memory and grants nothing.
* OPS, COMPL — Not applicable because no deployed service or regulated data is involved.
* TEST — addressed under Confirmation.
* BIZ — Not applicable beyond the decision drivers.

## Traceability

- **PRD**: [../PRD.md](../PRD.md)
- **DESIGN**: [../DESIGN.md](../DESIGN.md)

This decision directly addresses the following requirements or design elements:

* `cpt-frontx-locale-fr-one-reading` — the acceptance rule itself.
* `cpt-frontx-locale-fr-round-trip` — the package's own output with one reading parses back.
* `cpt-frontx-locale-fr-number-parsing`, `cpt-frontx-locale-fr-calendar-date-parsing`, `cpt-frontx-locale-fr-local-time` — the parsers the rule governs.
* `cpt-frontx-locale-usecase-read-typed-value` — the use case whose alternative flows the rule decides.
* `cpt-frontx-locale-principle-read-what-is-written` — the design principle that derives each grammar from the runtime's formatter.
