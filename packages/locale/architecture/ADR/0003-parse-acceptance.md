---
status: accepted
date: 2026-12-14
description: Architecture decision on what the locale package's parsers accept — lenient parsing requires exactly one distinct reading, and strict parsing uses the selected formatter grammar with documented exceptions.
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
* Output with one reading must read back to the displayed value for parser-supported number formats, and editable Gregorian dates must preserve the day (`cpt-frontx-locale-fr-round-trip`).
* The result must not depend on when the parser runs, so a parser never reads the clock (`cpt-frontx-locale-fr-calendar-date-parsing`).

## Considered Options

* **One reading or invalid, lenient by default** — Each input locale attempts to read the whole text. Acceptance requires one distinct value across the readings, including any supported ISO reading. In lenient currency parsing with multiple input locales, a locale can veto the result if a marker from a successful reading is a foreign ISO code, another currency's standard symbol or localized name, or a symbol with one owner other than the field currency. The locale can veto even if it cannot read the amount. When the caller selects narrow-symbol display, the locale accepts the field currency's narrow symbol and exempts it from the veto. Foreign ISO codes still cause refusal. Strict mode is also available.
* **Strict only** — require the selected formatter grammar and its strict-mode exceptions for every input.
* **Best guess** — accept anything any input locale can read, and pick one value when readings disagree, by locale preference order.

## Decision Outcome

Chosen option: **One reading or invalid, lenient by default**, because it is the only option that accepts the forms users type while never returning a value the user may not have meant. Strict-only parsing refuses ordinary input, such as `9 pm` under the default US English local-time format. Best-guess parsing returns a value for `03/04/2026` under German and US English together, and that value is wrong for half of those users without anyone noticing. Under the chosen rule that text is invalid, and the application asks the user to correct it.

Lenient parsing collects readings across all input locales. All readings must agree. In lenient currency parsing with multiple input locales, a locale can veto the result if a marker from a successful reading is a foreign ISO code, another currency's standard symbol or localized name, or a symbol with one owner other than the field currency. The locale can veto even if it cannot read the amount. When the caller selects narrow-symbol display, the locale accepts the field currency's narrow symbol and exempts it from the veto. Foreign ISO codes still cause refusal. Date and time parsing include their supported ISO forms, and missing date fields require a caller-supplied reference date. Strict mode uses the first resolved locale's formatter grammar and the supported ISO forms for dates and times. Strict currency and percent parsing can also read unmarked numbers in the same locale. An unmarked currency amount is invalid if the currency grammar gives a different reading. An unmarked finite percent is returned as a fraction. Every parser returns a valid value in its plain format, empty for blank input, or invalid.

### Consequences

* Good, because a parsed value is always one the text can mean, with no competing value among the readings.
* Good, because parser-supported number and local-time output with one reading parse back to the displayed number or minute, and editable Gregorian date output preserves the day.
* Good, because an application serves users who type in a second language by passing input locales, with no parser of its own.
* Bad, because more input locales mean more text refused as ambiguous; the caller chooses the trade-off.
* Bad, because the lenient grammars are larger than a strict reader and cost more to run per call.
* Neutral, because a partial date without a reference date is refused even when a complete reading also exists, so the outcome never depends on an implicit "today".

### Confirmation

The package's tests assert that conflicting readings across input locales are invalid, that a lenient result is never a different value than a strict reading of the same text, that partial dates need a reference date, and that locale sweeps cover round trips for currency output with parser-supported options and explicitly Gregorian editable date output. Code review confirms that no parser reads the clock.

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
* `cpt-frontx-locale-fr-round-trip` — round trips for parser-supported output and the ISO fallback for eligible Gregorian dates.
* `cpt-frontx-locale-fr-number-parsing`, `cpt-frontx-locale-fr-calendar-date-parsing`, `cpt-frontx-locale-fr-local-time` — the parsers the rule governs.
* `cpt-frontx-locale-usecase-read-typed-value` — the use case whose alternative flows the rule decides.
* `cpt-frontx-locale-principle-read-what-is-written` — the design principle that derives each grammar from the runtime's formatter.
