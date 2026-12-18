---
description: Product requirements for the locale package, a framework-agnostic library for localized formatting, number and date/time parsing, and locale facts over the runtime's ECMA-402 Intl plus pinned CLDR data.
---

# PRD — Locale (`@gears-frontx/locale`)

<!-- toc -->

- [1. Overview](#1-overview)
  - [1.1 Purpose](#11-purpose)
  - [1.2 Background / Problem Statement](#12-background--problem-statement)
  - [1.3 Goals (Business Outcomes)](#13-goals-business-outcomes)
  - [1.4 Glossary](#14-glossary)
- [2. Actors](#2-actors)
  - [2.1 Human Actors](#21-human-actors)
  - [2.2 System Actors](#22-system-actors)
- [3. Operational Concept & Environment](#3-operational-concept--environment)
  - [3.1 Module-Specific Environment Constraints](#31-module-specific-environment-constraints)
- [4. Scope](#4-scope)
  - [4.1 In Scope](#41-in-scope)
  - [4.2 Out of Scope](#42-out-of-scope)
- [5. Functional Requirements](#5-functional-requirements)
  - [5.1 Locale Handling](#51-locale-handling)
  - [5.2 Locale Facts](#52-locale-facts)
  - [5.3 Numbers](#53-numbers)
  - [5.4 Dates and Times](#54-dates-and-times)
  - [5.5 Person Names](#55-person-names)
  - [5.6 Parsing Policy](#56-parsing-policy)
  - [5.7 Distribution](#57-distribution)
- [6. Non-Functional Requirements](#6-non-functional-requirements)
  - [6.1 NFR Inclusions](#61-nfr-inclusions)
  - [6.2 NFR Exclusions](#62-nfr-exclusions)
- [7. Public Library Interfaces](#7-public-library-interfaces)
  - [7.1 Public API Surface](#71-public-api-surface)
  - [7.2 External Integration Contracts](#72-external-integration-contracts)
- [8. Use Cases](#8-use-cases)
  - [Display A Value In The User's Conventions](#display-a-value-in-the-users-conventions)
  - [Read A Value The User Typed](#read-a-value-the-user-typed)
- [9. Acceptance Criteria](#9-acceptance-criteria)
- [10. Dependencies](#10-dependencies)
- [11. Assumptions](#11-assumptions)
- [12. Risks](#12-risks)

<!-- /toc -->

## 1. Overview

### 1.1 Purpose

`@gears-frontx/locale` is a published library that turns values into text in a locale's conventions and reads such text back into values. It formats and parses numbers, money, percents and units, and formats file sizes; formats and parses calendar dates and wall-clock times, and formats instants, date ranges, relative time and durations; formats person names from structured fields; and reports locale facts — string ordering, plural categories, list joining, display names of codes, text direction, measurement system and week conventions. It is built on the ECMA-402 `Intl` API of the JavaScript runtime it runs in, and fills the gaps `Intl` leaves with data generated from a pinned release of the Unicode Common Locale Data Repository (CLDR). The caller always supplies the locale; the package never chooses one. This PRD owns the library's requirements; ecosystem-level requirements are owned by the [root PRD](../../../architecture/PRD.md).

### 1.2 Background / Problem Statement

An application that formats values on its own tends to fix one locale's separators, field order and symbols in code, so the same value renders differently from screen to screen and wrongly for most locales. The runtime's `Intl` API removes most of that work for display, but it stops short in places an application meets every day: it formats numbers and dates but parses neither, so text a user types in their own conventions has no standard way back to a value; it has no type for a day without a time zone or a wall-clock time without a date; it does not format person names; and some of what it offers — duration formatting, week conventions, text direction — is missing in runtimes that applications still support.

The package closes those gaps behind one small surface that uses `Intl`'s names and option shapes where they apply and adds options for package-specific behavior. Cached formatters forward recognized `Intl` option keys. New keys can require a package update. Its published entry points need no other package or UI framework, so any application can depend on it.

### 1.3 Goals (Business Outcomes)

- An Application Developer gets a value in a locale's conventions by passing the value, the locale and, where the value needs one, its type — never by choosing separators, field order or symbols.
- An End User sees numbers, money, percents, dates, times, durations and names in the conventions of their own locale, region included.
- Text an End User types in their own conventions reads back to exactly one value or is reported as unreadable. Editable Gregorian date formats preserve the day, and number output with one reading reads back to its displayed value with parser-supported options. Local-time output with one reading also preserves the displayed minute.
- Any application can depend on the package, whatever its UI framework and whichever other ecosystem packages it uses.
- The package evolves on its own version line as a published-libraries member.

### 1.4 Glossary

| Term | Definition |
|------|------------|
| Locale argument | What every locale-aware function takes first: a BCP 47 tag, an `Intl.Locale`, or a list of either in preference order, as ECMA-402 defines `Intl.LocalesArgument`. An empty list or `undefined` means the runtime's default locale. |
| Locale fact | Information about a locale rather than a formatted value: string ordering, plural category, list joining, the display name of a code, text direction, measurement system, week conventions. |
| Instant | A point in time, given as a `Date` or milliseconds since the Unix epoch, displayed in a time zone. |
| Calendar date | A Gregorian day with no time zone, such as a birthday or an all-day event, written `YYYY-MM-DD`. |
| Local time | A wall-clock time of day with minute precision and no date or time zone, written `HH:mm`. |
| Numeric value | A number, a bigint, or a decimal string; a decimal string keeps money exact. |
| Reading | One value that a piece of text can mean under one locale's conventions. |
| Lenient parsing | The default parsing mode: input locales try the whole text independently. At least one reading is required and all readings must agree. |
| Strict parsing | The parsing mode that uses the first resolved locale's formatter grammar. Date and time parsing also accept supported ISO forms, and currency and percent parsing can fall back to unmarked localized number input. |
| Input locales | The locales lenient parsing reads text in; by default, the locales of the locale argument. |
| Person name | A name given as structured fields — title, given, secondary given, surname with an optional prefix, secondary surname, generation, credentials, an informal given name — plus optionally the locale of the name and the person's preferred order. |
| Monogram | The compact initials form of a person name that CLDR's person-name patterns define. |
| Measurement system | Which system a region uses — metric, US or UK — as CLDR records it. |
| Week info | A locale's first day of the week and its weekend days, numbered 1 (Monday) to 7 (Sunday). |

## 2. Actors

### 2.1 Human Actors

#### Application Developer

**ID**: `cpt-frontx-locale-actor-application-developer`

**Role**: Writes application or library code that displays values to users or reads values users type. Calls the package's functions with the value, the locale the application chose, and optional `Intl` options; stores and passes on the values the parsers return. Fills the root PRD's Project Developer role (`cpt-frontx-actor-project-developer`) at the locale surface.
**Needs**: Correct output for any locale without knowing that locale's conventions, a surface that reads like `Intl`, parsed values in plain interchange formats, and a clear verdict when typed text cannot be read as one value.

#### Application End User

**ID**: `cpt-frontx-locale-actor-end-user`

**Role**: Uses an application built with the package. Never calls the package; reads the values it formats and types the text it parses.
**Needs**: Values shown in their own conventions, and typed text either read as they meant it or refused — never silently read as a different value.

### 2.2 System Actors

#### Runtime Intl

**ID**: `cpt-frontx-locale-actor-runtime-intl`

**Role**: The ECMA-402 implementation of the JavaScript runtime the package runs in, together with the locale data it carries. It produces every number, date, relative-time, list, plural and display-name result the package returns, and decides which locales are supported. Its locale data version is the runtime's, not the package's.

#### CLDR Release

**ID**: `cpt-frontx-locale-actor-cldr-release`

**Role**: The pinned release of the Unicode Common Locale Data Repository from which the package's maintainers generate the locale data the runtime lacks — person-name patterns, week conventions, measurement systems, right-to-left scripts, territories and duration separators. It acts only when the data is regenerated, never at run time.

## 3. Operational Concept & Environment

An application chooses a locale — from its user's settings, its host, or anywhere else — and passes it to the package with each call. The package resolves the locale through the runtime's `Intl`, formats or parses, and returns plain strings, typed parts or plain values. Calls retain no application state. The package reuses cached `Intl` formatters and derived locale data across calls and reads no environment for a locale.

### 3.1 Module-Specific Environment Constraints

- **ESM-only**: the package is published as ECMAScript modules only and offers no CommonJS entry, under the opt-out the root decision on package module formats grants a member whose own PRD declares it ESM-only ([architecture/ADR/0021-package-module-formats.md](../../../architecture/ADR/0021-package-module-formats.md)).
- **Standalone and core**: the package declares no runtime, peer or optional dependency and uses no UI framework, DOM or browser-only global. Its development dependency on `@gears-frontx/build-tools` is used by the build configuration.
- **Runtime `Intl` required**: the runtime must provide ECMA-402 `Intl` with `Locale`, `NumberFormat`, `DateTimeFormat` with range formatting, `RelativeTimeFormat`, `ListFormat`, `PluralRules`, `Collator`, `DisplayNames` and `Segmenter`. `Intl.DurationFormat`, a locale's week info, a locale's text info and `Intl.supportedValuesOf('currency')` are optional. The package supplies fallbacks for these capabilities.
- **TypeScript declarations**: consumers can use TypeScript 5.4.2 with the ES2023 and DOM libraries.
- **Output follows the runtime's locale data**: two runtimes carrying different ICU or CLDR versions can format the same value differently; the package does not normalize that difference.

## 4. Scope

### 4.1 In Scope

- Resolving the locale argument and reusing `Intl` formatters across equivalent requests.
- Locale facts: string comparison, plural category, list joining, display names, text direction, measurement system, week info.
- Formatting numbers, money, percents and units through `Intl` number options, as text or typed parts; formatting file sizes.
- Parsing localized decimal, currency, percent and unit text into normalized exact decimal strings or infinity strings. Converting any Unicode decimal digits to ASCII.
- Formatting instants, their typed parts and ranges; formatting relative time and durations.
- Calendar dates and local times as validated values, with localized formatting and parsing.
- Formatting person names from structured fields with CLDR's person-name patterns.
- Independent publication with the Unicode licence notice the generated data requires.

### 4.2 Out of Scope

- Choosing, detecting or negotiating a locale, or reading one from the environment — the application owns that choice.
- Message formatting and translation: plurals inside sentences, grammatical forms and formal or informal tone in text — owned by an application's translation layer.
- Facts a locale cannot know, such as a value's currency, its minor-unit scale, tax inclusion or discounts — the value's owner supplies them beside the value.
- Unit conversion, and file-format dialects such as CSV delimiters.
- Postal addresses.
- Machine formats such as `Accept-Language` weights.
- Number and plural ranges, sorting person names, and a public schema of a locale's number symbols.
- Parsing dates written in a non-Gregorian calendar.
- UI components and framework bindings.

## 5. Functional Requirements

### 5.1 Locale Handling

#### Locale argument

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-locale-argument`

The system **MUST** take the locale as the first argument of every locale-aware function, accept a tag, an `Intl.Locale` or a preference list of either, use the runtime's default locale for `undefined` or an empty list, reject a malformed tag with a `RangeError` as `Intl` does, and **MUST NOT** detect, guess or substitute a locale of its own.

**Rationale**: The application knows which locale its user chose; a library that guesses produces output nobody asked for.

**Actors**: `cpt-frontx-locale-actor-application-developer`

#### Formatter reuse

- [ ] `p2` - **ID**: `cpt-frontx-locale-fr-formatter-reuse`

The system **MUST** reuse formatters across equivalent requests, **MUST** expose the number and date-time formatters for direct use, and **MUST** reflect changes to inherited runtime defaults on the next date-time formatter request. When the detected default time zone is reused between checks, the system **MAY** take up to one second to reflect a time zone change.

**Rationale**: Reusing formatters reduces the cost of repeated formatting.

**Actors**: `cpt-frontx-locale-actor-application-developer`

### 5.2 Locale Facts

#### String comparison, plurals, lists and display names

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-intl-facts`

The system **MUST** provide a locale-aware string comparator, the plural category of a number, a locale's joining of a list of strings, and the localized display name of a language, region, script, currency or other code, each with the corresponding `Intl` options.

**Rationale**: Sorting, plural selection and list joining are the locale facts every application meets; offering them beside the formatters keeps one entry point for locale work.

**Actors**: `cpt-frontx-locale-actor-application-developer`

#### Text direction

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-text-direction`

The system **MUST** report whether a locale's script is written left to right or right to left, on runtimes that expose a locale's text info and on runtimes that do not.

**Rationale**: Layout direction follows the locale, and an application should not keep its own list of right-to-left languages.

**Actors**: `cpt-frontx-locale-actor-application-developer`

#### Measurement system

- [ ] `p2` - **ID**: `cpt-frontx-locale-fr-measurement-system`

The system **MUST** report a locale's measurement system as metric, US or UK from CLDR's regional data, optionally for temperature, honouring valid Unicode `ms` and `rg` locale extensions, and **MUST NOT** convert units.

**Rationale**: Whether a user expects metric or imperial units is a locale fact `Intl` does not expose; converting the values stays with whoever owns the measurement.

**Actors**: `cpt-frontx-locale-actor-application-developer`

#### Week info

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-week-info`

The system **MUST** report a locale's first day of the week and its weekend days, honouring valid Unicode `rg` and `fw` locale extensions, on runtimes that expose week info and on runtimes that do not.

**Rationale**: Calendars and date pickers start their week where the user's region does.

**Actors**: `cpt-frontx-locale-actor-application-developer`

### 5.3 Numbers

#### Number formatting

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-number-formatting`

The system **MUST** format a number, a bigint or a decimal string as text or typed parts in decimal, currency, percent and unit styles. Decimal strings **MUST** reach `Intl` without conversion to `Number`. Formatter options control display rounding.

**Rationale**: Money, percents and units are number formatting with different options; one function with `Intl`'s options covers all of them without a vocabulary of its own.

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-end-user`

#### File sizes

- [ ] `p2` - **ID**: `cpt-frontx-locale-fr-file-size`

The system **MUST** scale a byte count from bytes to petabytes with a divisor of 1000 by default or 1024 on request, label it with the locale's unit, and promote to the next unit when one exists and fixed-decimal rounding at the formatter's resolved maximum fraction digits brings the magnitude to the divisor. At rounding boundaries the displayed amount can reach the divisor without promotion.

**Rationale**: File sizes are the one scaled unit applications show everywhere, and a hand-rolled scaler is where "1,000 kB" comes from.

**Actors**: `cpt-frontx-locale-actor-application-developer`

#### Number parsing

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-number-parsing`

The system **MUST** read localized decimal, currency, percent and unit text in strict and lenient modes. It **MUST** return finite values as normalized decimal strings with ASCII digits and preserve the exact numeric value without rounding, including fractions longer than 100 digits, return finite percents as fractions, return `"Infinity"` or `"-Infinity"` for matching localized infinity text, report blank input as empty and unreadable or ambiguous input as invalid, and **MUST** reject foreign currency markers subject to the lenient narrow-symbol rule.

**Rationale**: A value typed in the user's conventions must reach the application as the exact amount the user meant, in a form the formatter takes back.

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-end-user`

#### Digit normalization

- [ ] `p3` - **ID**: `cpt-frontx-locale-fr-ascii-digits`

The system **MUST** convert decimal digits of any Unicode numbering system to ASCII digits and leave every other character unchanged.

**Rationale**: Text from a locale with native digits often has to meet code that reads only ASCII digits.

**Actors**: `cpt-frontx-locale-actor-application-developer`

### 5.4 Dates and Times

#### Instant formatting

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-instant-formatting`

The system **MUST** format an instant, its typed parts, and a range between two instants with the package’s recognized `Intl` date-time option keys, in the requested time zone or the runtime's.

**Rationale**: Timestamps are the most common dates an application shows, and `Intl`'s options already describe every display a screen needs.

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-end-user`

#### Calendar dates

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-calendar-date`

The system **MUST** provide a validated calendar-date value written `YYYY-MM-DD`, built from that text or from year, month and day, and **MUST** format it in any locale and display calendar without a time zone shifting the day.

**Rationale**: A birthday or an all-day event is a day, not an instant; formatting it through an instant moves it to the previous or next day in some time zones.

**Actors**: `cpt-frontx-locale-actor-application-developer`

#### Calendar-date parsing

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-calendar-date-parsing`

The system **MUST** read a localized Gregorian date or an ISO date into a calendar date, complete a partial date only from a reference date the caller supplies, resolve two-digit years by a stated rule, never read the clock, and report blank input as empty and unreadable or ambiguous input as invalid.

**Rationale**: A typed date has to become one day the user meant; a parser that guesses the missing year from today's date gives different answers on different days.

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-end-user`

#### Local times

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-local-time`

The system **MUST** provide a validated local-time value written `HH:mm`, convert it to and from minutes since midnight, format it in a locale's clock without a time zone, and read a localized or 24-hour time back into it, reporting blank input as empty and unreadable, ambiguous or sub-minute input as invalid.

**Rationale**: Opening hours and schedule slots are times of day with no date; they need the locale's clock for display and a minute-precision value for storage.

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-end-user`

#### Relative time

- [ ] `p2` - **ID**: `cpt-frontx-locale-fr-relative-time`

The system **MUST** format a quantity in a chosen time unit relative to now, and **MUST** format an instant relative to a comparison instant — the current time by default — choosing the largest unit whose magnitude is at least one when the caller names none.

**Rationale**: "3 days ago" is how activity is shown, and choosing the unit is the part every application otherwise writes itself.

**Actors**: `cpt-frontx-locale-actor-application-developer`

#### Durations

- [ ] `p2` - **ID**: `cpt-frontx-locale-fr-duration`

The system **MUST** format a duration given as unit counts in long, short, narrow or digital style, round or balance it between a smallest and a largest unit on request, and produce the same kind of output on runtimes without `Intl.DurationFormat`. It **MUST** throw `RangeError` when balancing would produce a unit count that cannot be represented as a safe integer.

**Rationale**: "1 hr, 30 min" and "1:30:00" are both durations users read daily, and the standard formatter is not yet available in every runtime applications support.

**Actors**: `cpt-frontx-locale-actor-application-developer`

### 5.5 Person Names

#### Person-name formatting

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-person-name`

The system **MUST** format a person name given as structured fields with CLDR's person-name patterns for the display locale and the name's own script, selecting order, length, usage (referring, addressing or monogram) and formality from the caller's options, the person's preferred order, or the locale's defaults.

**Rationale**: Name order, spacing and initials differ by locale and by the script of the name itself; a name assembled by string concatenation is wrong for much of the world.

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-end-user`

### 5.6 Parsing Policy

#### One reading or invalid

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-one-reading`

For nonblank text, the system **MUST** require exactly one distinct reading in lenient mode, counting supported ISO readings where applicable. Lenient currency parsing **MUST** accept the field currency's narrow symbol when the caller selects narrow-symbol display, even if another currency uses that symbol. With multiple input locales, each locale can veto a foreign marker even if it cannot read the amount. The opt-in exempts the field currency's narrow symbol in each locale that uses it. Foreign ISO codes still cause refusal. Strict mode **MUST** use the first resolved locale's formatter grammar and support the stated ISO date and time forms. For currency and percent input, strict mode **MUST** fall back to the locale's unmarked number form when the styled grammar has no reading. A conflicting currency interpretation makes that fallback invalid, and a finite unmarked percent returns a fraction. With the default input locales, a lenient result **MUST NEVER** be a different value than strict parsing returns for the same text.

**Rationale**: Users type values in more forms than any one formatter writes, but a value read differently from what the user meant is worse than a value refused.

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-end-user`

#### Round trip

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-round-trip`

With parser-supported options, number and local-time output with exactly one reading **MUST** parse back to the displayed number or minute. Editable calendar-date formatting requires explicit `calendar: 'gregory'` and either `dateStyle: 'short'` or year, month and day fields each set to `numeric` or `2-digit`, with neither era nor weekday specified. For these options the system **MUST** fall back to an ISO form if either strict or lenient parsing fails to recover the original day. Other date display formats return localized text without this check.

**Rationale**: A value the package displays in an editable field must survive being read back unchanged.

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-end-user`

### 5.7 Distribution

#### Independent publication

- [ ] `p1` - **ID**: `cpt-frontx-locale-fr-independent-publication`

The system **MUST** be published as an independent package on its own version line, with one entry point each for locale facts, numbers, dates and times, and person names, and with the Unicode licence notice its generated data requires.

**Rationale**: An application that formats numbers should not carry person-name data, and locale fixes should not force unrelated ecosystem upgrades.

**Actors**: `cpt-frontx-locale-actor-application-developer`

## 6. Non-Functional Requirements

### 6.1 NFR Inclusions

#### Standalone Package Boundary

- [ ] `p1` - **ID**: `cpt-frontx-locale-nfr-standalone`

The published entry points **MUST** work without any other package in this ecosystem. The package **MUST** declare no runtime, peer or optional dependency. The build configuration uses `@gears-frontx/build-tools` as a development dependency.

**Threshold**: Zero runtime, peer or optional dependencies in the manifest and zero intra-ecosystem imports from published modules.

**Rationale**: Locale formatting is needed by applications that use none of the rest of the ecosystem.

#### Framework-Agnostic Core

- [ ] `p1` - **ID**: `cpt-frontx-locale-nfr-agnostic-core`

The system **MUST** depend on no UI framework, DOM API or browser-only global, and run unchanged in any runtime that provides the `Intl` capabilities §3.1 lists.

**Threshold**: Zero imports of a UI framework in the published code; the package's tests run outside a browser.

**Rationale**: The same values are formatted in browser applications, on servers and in tooling.

#### Bounded Formatter Cache

- [ ] `p2` - **ID**: `cpt-frontx-locale-nfr-bounded-cache`

The system **MUST** bound the resources retained for formatter reuse.

**Threshold**: Retained formatter resources stay within a fixed bound as the number of distinct locale and option combinations grows.

**Rationale**: A long-running application that formats in many locales must not grow without limit.

#### Pay Only For What Is Imported

- [ ] `p2` - **ID**: `cpt-frontx-locale-nfr-tree-shaking`

The system **MUST** let a bundler leave out every domain an application does not import.

**Threshold**: The package declares no side effects, and the generated person-name data is reachable only from the person-name entry point.

**Rationale**: Person-name patterns are the largest data the package carries, and most screens format no names.

#### Reproducible Locale Data

- [ ] `p2` - **ID**: `cpt-frontx-locale-nfr-reproducible-data`

The system **MUST** carry only generated locale data that its checked-in generators reproduce from the pinned CLDR release.

**Threshold**: Regenerating from the pinned release changes no generated file; no generated file is edited by hand.

**Rationale**: Locale data that cannot be regenerated cannot be updated or audited.

### 6.2 NFR Exclusions

The root PRD's §6.2 exclusions (safety, privacy, accessibility, inclusivity, regulatory compliance) apply here for the same reasons stated there. The categories this PRD does not address are dispositioned as follows:

- **Internationalization** — the package's subject rather than a quality target of its own: it ships no end-user text, and the text it returns is produced from the runtime's `Intl` data and the generated CLDR data for the locale the caller passes.
- **Security (authentication, authorization, audit, data classification)** — Not applicable because the package authenticates no one, holds no credential and records nothing; every function is a pure computation over its arguments.
- **Performance (response time, throughput)** — Not applicable because the package sets no latency or throughput target; formatter reuse (`cpt-frontx-locale-fr-formatter-reuse`) and the bounded cache (`cpt-frontx-locale-nfr-bounded-cache`) are its only performance commitments.
- **Reliability (availability, recovery)** — Not applicable because the package runs inside the caller and has no service of its own to keep available.
- **Usability (accessibility, offline use, inclusivity)** — Not applicable because the package renders no user interface.
- **Data (ownership, quality, lifecycle)** — Not applicable because the package stores nothing: person names and every other value it receives are processed in memory and returned.
- **Maintainability (code quality, documentation, technical debt)** — Not applicable beyond the reproducible-data requirement (§6.1); the package sets no other maintainability target of its own.
- **Operations (deployment, monitoring, support)** — Not applicable because the package is a published library with no deployed service.

## 7. Public Library Interfaces

### 7.1 Public API Surface

#### Locale Facts Entry Point

- [ ] `p1` - **ID**: `cpt-frontx-locale-interface-locale-facts`

**Type**: TypeScript module, the package root.

**Stability**: unstable

**Description**: String comparison, plural categories, list joining, display names, text direction and measurement system.

**Breaking Change Policy**: Under the root versioned-evolution requirement: while the package is pre-1.0 a breaking change ships in a minor release, afterwards in a major one.

#### Numbers Entry Point

- [ ] `p1` - **ID**: `cpt-frontx-locale-interface-numbers`

**Type**: TypeScript module, the `./number` subpath.

**Stability**: unstable

**Description**: Number formatting and parsing, file-size formatting, digit normalization and the shared number formatter.

**Breaking Change Policy**: As for the locale facts entry point.

#### Dates and Times Entry Point

- [ ] `p1` - **ID**: `cpt-frontx-locale-interface-dates-times`

**Type**: TypeScript module, the `./date` subpath.

**Stability**: unstable

**Description**: Instants, calendar dates, local times, relative time, durations, week info and the shared date-time formatter.

**Breaking Change Policy**: As for the locale facts entry point.

#### Person Names Entry Point

- [ ] `p1` - **ID**: `cpt-frontx-locale-interface-person-names`

**Type**: TypeScript module, the `./name` subpath.

**Stability**: unstable

**Description**: The structured person-name type and its formatter.

**Breaking Change Policy**: As for the locale facts entry point.

### 7.2 External Integration Contracts

#### Parsed Value Formats

- [ ] `p1` - **ID**: `cpt-frontx-locale-contract-value-formats`

**Direction**: provided by library

**Protocol/Format**: Plain strings — a calendar date as `YYYY-MM-DD`, a local time as `HH:mm`, a finite parsed number as a normalized decimal string with ASCII digits and an optional leading minus sign, a finite percent as a fraction, and a parsed infinity as `"Infinity"` or `"-Infinity"`.

**Compatibility**: These formats are what applications store and exchange; they change only in a major release.

The package is distributed under the root PRD's package-registry distribution contract (`cpt-frontx-contract-package-registry-distribution`).

## 8. Use Cases

### Display A Value In The User's Conventions

- [ ] `p1` - **ID**: `cpt-frontx-locale-usecase-display-value`

**Actor**: `cpt-frontx-locale-actor-application-developer`

**Preconditions**:
- The application has chosen the user's locale.
- The value's owner has supplied what the locale cannot know, such as the currency of an amount.

**Main Flow**:
1. The developer calls the formatter for the value's type with the locale, the value and supported `Intl` options, such as the currency style and currency code for money.
2. The package resolves the locale through the runtime and reuses a cached formatter for the same locale and options.
3. The package returns the text in the locale's conventions.

**Postconditions**:
- The End User sees the value with the separators, symbols and field order of their locale.

**Alternative Flows**:
- **The locale tag is malformed**: the call throws a `RangeError`, as `Intl` does.
- **The runtime does not support the locale**: the runtime falls back as `Intl` defines; the package adds no fallback of its own.

### Read A Value The User Typed

- [ ] `p1` - **ID**: `cpt-frontx-locale-usecase-read-typed-value`

**Actor**: `cpt-frontx-locale-actor-end-user`

**Preconditions**:
- An editable field shows a value the package formatted, or is empty.

**Main Flow**:
1. The End User types a number, date or time in their own conventions.
2. The application passes the text, the locale, and the field's options to the matching parser.
3. Each input locale attempts to read the whole text. At least one reading exists, including supported ISO readings where applicable, and all readings agree.
4. The package returns the value in its plain format, and the application stores it.

**Postconditions**:
- The application stores the single value the parser returns.

**Alternative Flows**:
- **The text is blank**: the parser reports it as empty.
- **Two input locales read different values, or none reads it**: the parser reports it as invalid and the application asks the End User to correct it.
- **A date omits its year and the application supplied no reference date**: the parser reports it as invalid.

## 9. Acceptance Criteria

- [ ] Every locale-aware function takes the locale first, accepts a tag, an `Intl.Locale` or a list, and throws `RangeError` for a malformed tag — verifiable via `cpt-frontx-locale-fr-locale-argument`.
- [ ] Currency formatting accepts a decimal string without conversion to `Number` and applies the configured display rounding. A percent of `0.12` formats as twelve percent and parses back to `"0.12"` — verifiable via `cpt-frontx-locale-fr-number-formatting` and `cpt-frontx-locale-fr-number-parsing`.
- [ ] Text read differently by two input locales, such as `03/04/2026` under German and US English together, is invalid — verifiable via `cpt-frontx-locale-fr-one-reading`.
- [ ] With parser-supported options, number and local-time output with one reading parse back to the displayed number or minute. Editable Gregorian date output parses back to the original day — verifiable via `cpt-frontx-locale-fr-round-trip`.
- [ ] A calendar date formats as the same day in every time zone — verifiable via `cpt-frontx-locale-fr-calendar-date`.
- [ ] Durations, week info and text direction are returned on runtimes without the corresponding `Intl` capability — verifiable via `cpt-frontx-locale-fr-duration`, `cpt-frontx-locale-fr-week-info` and `cpt-frontx-locale-fr-text-direction`.
- [ ] A person name in a script other than the display locale's is formatted with the name script's own patterns — verifiable via `cpt-frontx-locale-fr-person-name`.
- [ ] The package declares no runtime, peer or optional dependency. Published modules import no ecosystem package or UI framework — verifiable via `cpt-frontx-locale-nfr-standalone` and `cpt-frontx-locale-nfr-agnostic-core`.
- [ ] Regenerating the locale data from the pinned CLDR release changes no generated file — verifiable via `cpt-frontx-locale-nfr-reproducible-data`.

## 10. Dependencies

| Dependency | Description | Criticality |
|------------|-------------|-------------|
| Runtime ECMA-402 `Intl` | Produces every formatted value and decides locale support. | p1 |
| CLDR release (generation time only) | The pinned source of the person-name, week, measurement, script, territory and duration-separator data the runtime lacks. | p2 |

## 11. Assumptions

- The application chooses the locale and passes it whole, region and Unicode extensions included; the package formats in whatever locale it receives.
- The owner of a value supplies the facts the locale cannot know — the currency of an amount, the scale of a quantity — beside the value.
- Dates the package parses and validates are Gregorian; display may use any calendar the runtime supports.
- Callers that need exact, reproducible strings across runtimes control the runtime's locale data themselves.

## 12. Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| Runtimes carry different ICU and CLDR versions. | The same value formats differently on different runtimes, and text formatted on one runtime may read differently on another. | Formatting is delegated to the runtime by design; parsers build their grammars from the same runtime's formatter, so a runtime reads back what it writes. |
| The generated fallback data and the runtime's own locale data drift apart. | On a runtime without a native capability, week info, direction, duration separators or recognized currency codes can differ from a runtime that has it. | Use runtime formatting and regenerate the fallback tables when updating CLDR. |
| Lenient parsing across several input locales refuses text one of them would accept. | A user's entry is reported invalid. | Refusal is the intended outcome for text with two readings; the caller narrows the input locales or uses strict mode when it knows the user's conventions. |
| A caller treats formatted output as a stable machine format. | Output changes when the runtime's locale data changes, breaking stored or compared strings. | Parsed values come in the plain formats of `cpt-frontx-locale-contract-value-formats`; formatted text is for display only. |
