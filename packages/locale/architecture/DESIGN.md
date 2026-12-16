---
type: DESIGN
system: frontx-locale
status: draft
description: Technical design of the locale package — locale-first functions over the runtime's Intl, grouped behind four entry points with shared formatter caches, with parsers derived from the formatter's own output and generated CLDR tables for what Intl lacks.
---

# Technical Design — Locale

- [ ] `p3` - **ID**: `cpt-frontx-locale-design-locale`

<!-- toc -->

- [1. Architecture Overview](#1-architecture-overview)
  - [1.1 Architectural Vision](#11-architectural-vision)
  - [1.2 Architecture Drivers](#12-architecture-drivers)
  - [1.3 Architecture Layers](#13-architecture-layers)
- [2. Principles & Constraints](#2-principles--constraints)
  - [2.1 Design Principles](#21-design-principles)
  - [2.2 Constraints](#22-constraints)
- [3. Technical Architecture](#3-technical-architecture)
  - [3.1 Domain Model](#31-domain-model)
  - [3.2 Component Model](#32-component-model)
  - [3.3 API Contracts](#33-api-contracts)
  - [3.4 Internal Dependencies](#34-internal-dependencies)
  - [3.5 External Dependencies](#35-external-dependencies)
  - [3.6 Interactions & Sequences](#36-interactions--sequences)
  - [3.7 Database schemas & tables](#37-database-schemas--tables)
- [4. Additional context](#4-additional-context)
- [5. Traceability](#5-traceability)

<!-- /toc -->

## 1. Architecture Overview

### 1.1 Architectural Vision

The package exposes locale-first functions over the runtime's ECMA-402 `Intl`. Between calls it retains frozen shared `Intl` formatters and derived data, including date layouts and grammars, number patterns and affix data, and person-name scripts and patterns. The functions are grouped by domain behind four entry points — locale facts at the package root, and numbers, dates and times, and person names on their own subpaths — so an application loads only the domains it imports (`cpt-frontx-locale-adr-entry-point-shape`). The four entry points share one internal module graph that resolves locales, keys and bounds the formatter caches, normalizes digits and reads Unicode locale extensions.

The central decision for parsing is that **a parser reads what the runtime's formatter writes**. The runtime's formatted parts supply each number, date and time grammar for its locale and options. The dates and times component supplements the lenient English date grammar with common abbreviations absent from the runtime's locale data. Lenient parsing obtains each input locale's grammar, deriving it on a cache miss where applicable, and requires exactly one distinct reading (`cpt-frontx-locale-adr-parse-acceptance`). Currency parsing also checks for conflicting marker interpretations and applies the caller's narrow-symbol choice to each input locale's grammar.

Generated tables from a pinned CLDR release supply measurement and person-name data and support fallbacks for duration formatting, week info and text direction (`cpt-frontx-locale-adr-missing-locale-data-source`). Currency parsing discovers codes on first use and combines runtime enumeration, when available, with generated CLDR currency codes. The runtime supplies the localized currency formatting and symbols. The public API uses ECMA-402 and CLDR vocabulary where the standards supply it and adds options for behavior the package provides (`cpt-frontx-locale-adr-public-vocabulary`).

### 1.2 Architecture Drivers

**ADRs**: `cpt-frontx-locale-adr-public-vocabulary`, `cpt-frontx-locale-adr-entry-point-shape`, `cpt-frontx-locale-adr-parse-acceptance`, `cpt-frontx-locale-adr-missing-locale-data-source`, `cpt-frontx-adr-package-module-formats`

#### Functional Drivers

| Requirement | Design Response |
|-------------|------------------|
| `cpt-frontx-locale-fr-locale-argument` | `cpt-frontx-locale-component-shared-internals` canonicalizes every locale argument through `Intl`, so a malformed tag throws `RangeError` from `Intl` itself; locale resolution preserves the selected tag’s extensions. No component reads the environment for a locale. |
| `cpt-frontx-locale-fr-formatter-reuse` | One bounded cache per `Intl` formatter kind, keyed by the canonical locales and a snapshot of recognized option keys. Cached formatters are frozen. Date-time formatting supplies the cache with an inherited-default key and, when it reuses a detected time zone, an options override that pins construction to the zone in the key. See the [locale-facts feature](features/locale-facts/FEATURE.md#cached-formatter-lookup) for runtime detection paths. |
| `cpt-frontx-locale-fr-intl-facts` | `cpt-frontx-locale-component-locale-facts` delegates to cached `Intl.Collator`, `Intl.PluralRules`, `Intl.ListFormat` and `Intl.DisplayNames`. |
| `cpt-frontx-locale-fr-text-direction` | The maximized locale supplies direction through its text info or its script and the generated right-to-left script table. |
| `cpt-frontx-locale-fr-measurement-system` | Generated regional measurement and temperature tables, with the `ms` extension taking precedence over `rg`, and `rg` over the locale's own or likely region. |
| `cpt-frontx-locale-fr-week-info` | `cpt-frontx-locale-component-dates-times` reads the locale's native week info when present, otherwise the generated week tables, applying `rg` and `fw` overrides. |
| `cpt-frontx-locale-fr-number-formatting` | `cpt-frontx-locale-component-numbers` uses a cached `Intl.NumberFormat` with recognized option keys and passes the numeric value unchanged, including decimal strings. The formatter's options control display rounding. |
| `cpt-frontx-locale-fr-file-size` | Scales by 1000 or 1024 through the byte units `Intl` labels, and promotes when the fixed-decimal check at the resolved maximum fraction digits reaches the divisor, subject to the unit limit. |
| `cpt-frontx-locale-fr-number-parsing` | Grammars obtained from each input locale's formatted parts. Finite readings return normalized ASCII decimal strings without floating-point conversion. Strict matching supports fractions longer than the formatter's fraction digit limit. Localized infinity readings return `"Infinity"` or `"-Infinity"`. |
| `cpt-frontx-locale-fr-ascii-digits` | `cpt-frontx-locale-component-shared-internals` maps every Unicode decimal digit to its ASCII value. |
| `cpt-frontx-locale-fr-instant-formatting` | Cached `Intl.DateTimeFormat` for text, parts and ranges. |
| `cpt-frontx-locale-fr-calendar-date` | Calendar dates are validated `YYYY-MM-DD` strings, displayed by anchoring the day in UTC and formatting in UTC, so no time zone moves it. |
| `cpt-frontx-locale-fr-calendar-date-parsing` | Gregorian grammars derived from each input locale's date formatter, with common English abbreviations in lenient mode and support for ISO forms. Only a caller-supplied reference date can complete missing fields. |
| `cpt-frontx-locale-fr-local-time` | Local times are validated `HH:mm` strings, displayed as a UTC wall-clock instant on the epoch day and read back through grammars derived from the time formatter. |
| `cpt-frontx-locale-fr-relative-time` | Cached `Intl.RelativeTimeFormat`, with automatic unit selection over fixed-length units. |
| `cpt-frontx-locale-fr-duration` | `Intl.DurationFormat` when present; otherwise a fallback assembling unit labels from `Intl.NumberFormat` and list patterns from `Intl.ListFormat`, with generated separators for the digital style. Rounding and balancing run on an exact integer representation before either path. A balanced count outside the safe integer range throws `RangeError`. |
| `cpt-frontx-locale-fr-person-name` | `cpt-frontx-locale-component-person-names` selects generated CLDR person-name patterns for the display locale and the name's script and fills them from the structured fields. |
| `cpt-frontx-locale-fr-one-reading` | Every parser collects the set of distinct readings across its grammars and requires exactly one distinct reading. Lenient currency parsing also checks observed markers across input locales. Strict mode uses the first resolved locale's grammar, supported ISO forms for dates and times, and an unmarked localized number fallback for currency and percent. |
| `cpt-frontx-locale-fr-round-trip` | Number and local-time output round-trip with parser-supported options when they have one reading. Calendar-date formatting checks both parse modes and falls back to ISO forms for eligible explicit Gregorian formats defined in `cpt-frontx-locale-fr-round-trip`. |
| `cpt-frontx-locale-fr-independent-publication` | Four entry points in one ESM package with its own version, shipping the Unicode licence beside the generated data. |

#### NFR Allocation

| NFR ID | NFR Summary | Allocated To | Design Response | Verification Approach |
|--------|-------------|--------------|-----------------|----------------------|
| `cpt-frontx-locale-nfr-standalone` | No runtime, peer or optional dependency | The whole package | Every capability is built on `Intl` and on generated tables committed in the package; CLDR data packages supply the generators, and `@gears-frontx/build-tools` supplies the build configuration. | Inspect the published module imports and verify that the manifest has no runtime, peer or optional dependency. |
| `cpt-frontx-locale-nfr-agnostic-core` | No UI framework, DOM or browser-only global | The whole package | The core uses standard built-ins, with an optional native Node main-thread fast path for the date-time cache key. | Lint boundary on the package source; the test suite runs in a Node environment. |
| `cpt-frontx-locale-nfr-bounded-cache` | Bounded formatter retention | `cpt-frontx-locale-component-shared-internals` | Each formatter kind keeps at most 128 entries and evicts the oldest; a request whose options cannot be keyed safely builds an uncached formatter. | Unit tests of the cache bound and of uncacheable options. |
| `cpt-frontx-locale-nfr-tree-shaking` | Only imported domains are loaded | Package entry points; `cpt-frontx-locale-component-cldr-data` | The package declares no side effects, and the person-name patterns are imported only by the person-name domain. | Inspection of the export map, the side-effects declaration and the imports of the generated person-name data. |
| `cpt-frontx-locale-nfr-reproducible-data` | Generated data reproducible from the pinned release | `cpt-frontx-locale-component-cldr-data` | Generators read exact-pinned CLDR data packages and write each file whole, with its generator, release and Unicode notice. | Regenerating changes no generated file. |

### 1.3 Architecture Layers

- [ ] `p3` - **ID**: `cpt-frontx-locale-tech-locale-stack`

```mermaid
graph TD
    App[Application code] --> Root["Locale facts entry (.)"]
    App --> Num["Numbers entry (./number)"]
    App --> Date["Dates and times entry (./date)"]
    App --> Name["Person names entry (./name)"]
    Root --> Shared[Shared internals: locale resolution, formatter caches, digits, locale extensions]
    Num --> Shared
    Date --> Shared
    Name --> Shared
    Root --> Tables[(Generated CLDR tables)]
    Date --> Tables
    Name --> Tables
    Shared --> Tables
    Shared --> Intl[Runtime Intl]
    Gen[Generators] -->|write, at maintenance time| Tables
    CLDR[(Pinned CLDR data packages)] --> Gen
```

| Layer | Responsibility | Technology |
|-------|---------------|------------|
| Public surface | Four entry points exposing locale-first functions and their option and result types | TypeScript, ECMAScript modules with declarations |
| Domains | Locale facts, numbers, dates and times, person names | TypeScript functions over `Intl` |
| Shared internals | Locale canonicalization and resolution, bounded formatter caches, digit normalization, Unicode locale-extension reading | TypeScript, one module graph shared by all entry points |
| Generated data | Person-name patterns, measurement, week, right-to-left script, territory, subdivision, currency-code and duration-separator tables | TypeScript modules generated from CLDR, committed whole |
| Generators | Producing the generated data and the Unicode licence file | Node.js scripts over exact-pinned CLDR data packages |

## 2. Principles & Constraints

### 2.1 Design Principles

#### The Runtime First

- [ ] `p2` - **ID**: `cpt-frontx-locale-principle-runtime-first`

Every value the runtime's `Intl` can produce is produced by `Intl`, and a native capability is used whenever the runtime has it. The package's own code computes only what `Intl` cannot — choosing a relative-time unit, scaling a file size, rounding a duration, filling a person-name pattern, reading text back — and its generated tables supply missing or supplemental locale data.

This keeps the package's output identical to what an application would get from `Intl` directly, and it keeps the package small: it holds no locale data the runtime already carries.

**ADRs**: `cpt-frontx-locale-adr-missing-locale-data-source`

#### Read What Is Written

- [ ] `p2` - **ID**: `cpt-frontx-locale-principle-read-what-is-written`

The runtime formatter's output defines each grammar's field order, literals, labels and digits for the same locale and options. Lenient English date parsing extends the formatter's labels with common abbreviations.

The consequence is that parsing follows the runtime: when a runtime's locale data changes what a formatter writes, the parser on that runtime reads the new form without a package release.

**ADRs**: `cpt-frontx-locale-adr-parse-acceptance`

#### The Caller Owns The Locale

- [ ] `p2` - **ID**: `cpt-frontx-locale-principle-caller-owns-locale`

The locale is an argument, never an ambient value: no function reads a setting, a header, the navigator or a global to decide it, and the parsers never read the clock to complete a value. An `undefined` locale means exactly what it means to `Intl` — the runtime's default — and nothing more.

**ADRs**: `cpt-frontx-locale-adr-entry-point-shape`

#### Standard Vocabulary

- [ ] `p2` - **ID**: `cpt-frontx-locale-principle-standard-vocabulary`

Names, option shapes and types use ECMA-402 and CLDR vocabulary where applicable. The package defines additional options for file-size scaling, parsing and duration rounding and balancing.

**ADRs**: `cpt-frontx-locale-adr-public-vocabulary`

### 2.2 Constraints

#### LOCALE-1 - Standalone package boundary

- [ ] `p2` - **ID**: `cpt-frontx-locale-constraint-standalone-boundary`

Package source **MUST NOT** import another ecosystem package or template territory. The package **MUST NOT** declare a runtime, peer or optional dependency. Its build configuration uses the development dependency `@gears-frontx/build-tools`.

**ADRs**: `cpt-frontx-adr-core-package-boundaries` — cited for the published-libraries partition this member sits in; that record does not own this constraint, which this DESIGN defines.

#### LOCALE-2 - ESM-only, one module graph

- [ ] `p2` - **ID**: `cpt-frontx-locale-constraint-esm-only`

The package **MUST** publish ECMAScript modules only, with no `require` condition, under the opt-out the root decision grants a member whose own PRD declares it ESM-only. Its four entry points **MUST** share one copy of their common internals, so each formatter cache exists once per loaded copy of the package rather than once per entry point.

**ADRs**: `cpt-frontx-adr-package-module-formats`

#### LOCALE-3 - Generated data is never edited by hand

- [ ] `p2` - **ID**: `cpt-frontx-locale-constraint-generated-data`

Every generated table **MUST** be written whole by its generator from the pinned CLDR release, **MUST** name its generator and release and carry the Unicode notice, and **MUST NOT** be edited by hand. A CLDR update lands by changing the pin and regenerating.

**ADRs**: `cpt-frontx-locale-adr-missing-locale-data-source`

#### LOCALE-4 - Localized date input is Gregorian

- [ ] `p2` - **ID**: `cpt-frontx-locale-constraint-gregorian-input`

Calendar-date parsing and validation **MUST** work in the proleptic Gregorian calendar with ISO forms; localized date input requires a Gregorian or ISO display calendar, and a matching non-Gregorian grammar makes the text invalid. Display may use any calendar the runtime supports.

## 3. Technical Architecture

### 3.1 Domain Model

**Technology**: TypeScript type declarations. Consumer checks compile all four entry points with TypeScript 5.4.2 and 5.9.3 using ES2023 and DOM libraries with NodeNext and bundler resolution. Public numeric string and duration types use declarations available to those consumers.

**Location**: the package's `src` tree, one folder per domain plus the shared internals

**Core Entities**:

| Entity | Description | Schema |
|--------|-------------|--------|
| Locale argument | `Intl.LocalesArgument`: a tag, an `Intl.Locale`, or a list of either | ECMA-402 |
| Numeric value | A number, a bigint, or an `Intl` numeric string | `NumericValue`, numbers entry point |
| Instant | A `Date` or epoch milliseconds | `Instant`, dates entry point |
| Calendar date | A validated `YYYY-MM-DD` string, typed distinctly from other strings | `CalendarDate`, dates entry point |
| Local time | A validated `HH:mm` string, typed distinctly from other strings | `LocalTime`, dates entry point |
| Duration record | Integer counts per unit from years to nanoseconds, all of one sign. A balanced unit count must fit in a safe integer | `DurationLike`, dates entry point |
| Person name | CLDR's structured name fields, an informal given name, the name's own locale and the person's preferred order | `PersonName`, person names entry point |
| Week info | First day and weekend days, numbered 1 (Monday) to 7 (Sunday) | `WeekInfo`, dates entry point |
| Parse result | `valid` with a plain value, `empty`, or `invalid` | One result type per parser |

**Relationships**:
- Calendar date → Instant: a calendar date is never converted to an instant in a time zone; it is displayed by anchoring it in UTC.
- Local time → Calendar date: independent; a local time carries no date and a calendar date no time.
- Parse result → Calendar date, Local time, Numeric value: a valid result carries the entity's plain format, which the matching formatter accepts back.
- Person name → Locale argument: the display locale and the name's script select the formatting locale. Spacing compares the selected formatting language with the name's language.

### 3.2 Component Model

```mermaid
graph LR
    Facts[Locale facts] --> Shared[Shared internals]
    Numbers --> Shared
    Dates[Dates and times] --> Shared
    Names[Person names] --> Shared
    Facts --> Data[CLDR data]
    Dates --> Data
    Names --> Data
    Shared --> Data
```

#### Locale Facts

- [ ] `p2` - **ID**: `cpt-frontx-locale-component-locale-facts`

##### Why this component exists

Gives an application the locale facts it needs beside formatting — ordering, plurals, lists, display names, direction, measurement system — through the same locale-first surface.

##### Responsibility scope

- String comparison, plural categories, list joining and display names, each through a cached `Intl` formatter.
- Text direction from the maximized locale’s text info or its script and the generated right-to-left script table.
- Measurement system from the generated regional tables, honouring the `ms` and `rg` locale extensions and an optional temperature category.

##### Responsibility boundaries

- Does NOT convert units or choose a unit for a value.
- Does NOT format numbers or dates; those are separate entry points.

##### Related components (by ID)

- `cpt-frontx-locale-component-shared-internals` — resolves locales and supplies the cached formatters
- `cpt-frontx-locale-component-cldr-data` — reads the measurement and right-to-left script tables

#### Numbers

- [ ] `p2` - **ID**: `cpt-frontx-locale-component-numbers`

##### Why this component exists — Numbers

Formats and parses numbers, currencies, percents and units. Formats byte counts as scaled file sizes.

##### Responsibility scope — Numbers

- Formatting numeric values as text or typed parts through the shared number formatter, which it also exposes.
- Scaling and labelling file sizes.
- Parsing decimal, currency, percent and unit text in lenient and strict modes into normalized ASCII decimal strings for finite values or signed or unsigned infinity strings.
- Exposing digit normalization to ASCII.

##### Responsibility boundaries — Numbers

- Does NOT choose a currency, scale or unit for a value; the caller supplies them through the formatting options.
- Does NOT parse compact notation or text whose sign the formatter would drop.

##### Related components (by ID) — Numbers

- `cpt-frontx-locale-component-shared-internals` — supplies the cached number formatters, input-locale resolution and digit normalization

#### Dates And Times

- [ ] `p2` - **ID**: `cpt-frontx-locale-component-dates-times`

##### Why this component exists — Dates And Times

Owns instants, the plain calendar-date and local-time values, relative time, durations and week conventions, so an application never converts a day to an instant or a time of day to a timestamp just to display it.

##### Responsibility scope — Dates And Times

- Formatting instants, their parts and ranges through the shared date-time formatter, which it also exposes, with cache keys aware of the runtime's default locale and time zone.
- Validating, constructing, formatting and parsing calendar dates and local times.
- Relative time with automatic unit selection.
- Duration rounding and balancing, and formatting through `Intl.DurationFormat` or the fallback.
- Week info from the runtime or the generated week tables.

##### Responsibility boundaries — Dates And Times

- Does NOT read the clock while parsing; only relative-time formatting defaults its comparison instant to the current time.
- Does NOT parse non-Gregorian date input (`cpt-frontx-locale-constraint-gregorian-input`).
- Does NOT choose a time zone; instants use the caller's or the runtime's.

##### Related components (by ID) — Dates And Times

- `cpt-frontx-locale-component-shared-internals` — supplies cached formatters, locale and input-locale resolution, digit normalization and locale-extension reading
- `cpt-frontx-locale-component-cldr-data` — reads the week, territory and duration-separator tables

#### Person Names

- [ ] `p2` - **ID**: `cpt-frontx-locale-component-person-names`

##### Why this component exists — Person Names

Formats a structured name the way CLDR specifies for the display locale and the name's script, which `Intl` does not offer.

##### Responsibility scope — Person Names

- Inferring the name's script from its letters and resolving the name's own locale, explicit or inferred.
- Choosing the formatting locale: the display locale, or the name's own when its script differs from the display locale's.
- Selecting the pattern by order, length, usage and formality, and among alternatives the one that fills the most fields.
- Filling the pattern — initials, monograms, capitalization, surname prefix and core, informal given name — and applying the locale's space replacement.

##### Responsibility boundaries — Person Names

- Does NOT parse names or split a single string into fields.
- Does NOT sort names.

##### Related components (by ID) — Person Names

- `cpt-frontx-locale-component-shared-internals` — resolves the display locale
- `cpt-frontx-locale-component-cldr-data` — reads the person-name patterns, the only consumer of that table

#### Shared Internals

- [ ] `p2` - **ID**: `cpt-frontx-locale-component-shared-internals`

##### Why this component exists — Shared Internals

Holds the one copy of what every domain needs, so locale resolution and caching behave identically across entry points and each cache exists once.

##### Responsibility scope — Shared Internals

- Canonicalizing a locale argument through `Intl`, selecting a locale for formatter-backed data and for tag-based facts, and resolving the input locales of lenient parsing.
- One cache per `Intl` formatter kind. Equivalent keys return the same frozen formatter. Keys use canonical locales and a snapshot of recognized options with `undefined` values omitted. Only string, boolean and finite numeric option values are eligible for keying. Each cache holds at most 128 entries and evicts the oldest entry on insertion at capacity.
- Normalizing Unicode decimal digits to ASCII.
- Reading whole Unicode locale keyword values for override validation by the consuming domain.

##### Responsibility boundaries — Shared Internals

- Is NOT a public entry point; only digit normalization and the shared number and date-time formatters are re-exported by the domains.
- Does NOT cache a formatter whose options carry values that cannot be keyed without running caller code.

##### Related components (by ID) — Shared Internals

- `cpt-frontx-locale-component-cldr-data` — reads the generated territory list used to validate region overrides

#### CLDR Data

- [ ] `p2` - **ID**: `cpt-frontx-locale-component-cldr-data`

##### Why this component exists — CLDR Data

Carries the locale data the runtime lacks, generated so it stays identical to its source.

##### Responsibility scope — CLDR Data

- The generated tables: person-name patterns and per-locale name settings; regional measurement and temperature systems; first day and weekend by region; right-to-left scripts; territories and subdivisions; currency codes; digital-duration time separators by numbering system.
- The generators that write those tables and the Unicode licence file from the exact-pinned CLDR data packages.

##### Responsibility boundaries — CLDR Data

- Does NOT duplicate data the runtime's `Intl` provides for formatting.
- Is NOT edited by hand (`cpt-frontx-locale-constraint-generated-data`).

##### Related components (by ID) — CLDR Data

- `cpt-frontx-locale-component-person-names` — reads the person-name tables
- `cpt-frontx-locale-component-numbers` — uses the generated currency codes for marker recognition
- `cpt-frontx-locale-component-dates-times` — reads the week and duration-separator tables
- `cpt-frontx-locale-component-locale-facts` — reads the measurement and script tables

### 3.3 API Contracts

- [ ] `p2` - **ID**: `cpt-frontx-locale-interface-package-entry`

- **Contracts**: `cpt-frontx-locale-contract-value-formats`
- **Technology**: TypeScript ECMAScript modules with declarations, four entry points
- **Location**: the package's export map

| Public surface | Realized by | Notes |
|----------------|-------------|-------|
| `cpt-frontx-locale-interface-locale-facts` | `cpt-frontx-locale-component-locale-facts` | The package root. |
| `cpt-frontx-locale-interface-numbers` | `cpt-frontx-locale-component-numbers` | The `./number` subpath. |
| `cpt-frontx-locale-interface-dates-times` | `cpt-frontx-locale-component-dates-times` | The `./date` subpath. |
| `cpt-frontx-locale-interface-person-names` | `cpt-frontx-locale-component-person-names` | The `./name` subpath. |

**Endpoints Overview**:

| Method | Path | Description | Stability |
|--------|------|-------------|-----------|
| `getStringComparator` | `.` | Locale-aware comparator for sorting strings | unstable |
| `getPlural` | `.` | Plural category of a number, cardinal or ordinal | unstable |
| `formatList` | `.` | Joins strings with the locale's list pattern | unstable |
| `getDisplayName` | `.` | Localized name of a language, region, script, currency or other code | unstable |
| `getDirection` | `.` | `ltr` or `rtl` for the locale | unstable |
| `getMeasurementSystem` | `.` | Metric, US or UK system for the locale's region | unstable |
| `formatNumber`, `formatNumberToParts` | `./number` | Numeric value as text or typed parts | unstable |
| `getNumberFormat` | `./number` | The shared, frozen number formatter | unstable |
| `formatFileSize` | `./number` | Scaled, labelled byte count | unstable |
| `parseNumber` | `./number` | Localized number text to an ASCII decimal or infinity string | unstable |
| `toAsciiDigits` | `./number` | Unicode decimal digits to ASCII | unstable |
| `formatDate`, `formatDateToParts`, `formatDateRange` | `./date` | Instant as text, typed parts, or a range | unstable |
| `getDateTimeFormat` | `./date` | The shared, frozen date-time formatter | unstable |
| `calendarDate`, `calendarDateFromParts` | `./date` | Validated calendar date from text or fields | unstable |
| `formatCalendarDate`, `parseCalendarDate` | `./date` | Calendar date to and from localized text | unstable |
| `localTime`, `localTimeFromMinutes`, `minutesFromLocalTime` | `./date` | Validated local time and minute-of-day conversion | unstable |
| `formatLocalTime`, `parseLocalTime` | `./date` | Local time to and from localized text | unstable |
| `formatRelativeTime`, `formatRelative` | `./date` | Relative time from a quantity, or from an instant | unstable |
| `formatDuration` | `./date` | Duration record as localized text | unstable |
| `getWeekInfo` | `./date` | First day of the week and weekend days | unstable |
| `formatPersonName` | `./name` | Structured name formatted with CLDR patterns | unstable |

Each entry point also exports the option and result types of its own functions. The whole surface is `unstable` while the package is pre-1.0, under the root evolvability requirement (`cpt-frontx-nfr-evolvability`).

### 3.4 Internal Dependencies

The build configuration imports the ESM build plugin from the development dependency `@gears-frontx/build-tools`. Package source has no intra-ecosystem imports (`cpt-frontx-locale-constraint-standalone-boundary`).

**Dependency Rules** (per project conventions):
- No circular dependencies between the package's own modules
- No intra-ecosystem import from this package's source, including type-only imports
- No import of template territory
- No UI-framework import

### 3.5 External Dependencies

#### Runtime Intl

| Dependency Module | Interface Used | Purpose |
|-------------------|---------------|---------|
| `Intl.getCanonicalLocales`, `Intl.Locale` | Canonicalization; maximizing a locale; week and text info where present | Locale resolution, likely scripts and regions, native week info and direction |
| `Intl.supportedValuesOf` | `'currency'`, where present | Supplements the generated currency codes on first currency discovery |
| `Intl.NumberFormat` | `format`, `formatToParts`, `resolvedOptions` | Number formatting, number grammars, file-size labels, fallback duration labels |
| `Intl.DateTimeFormat` | `format`, `formatToParts`, `formatRange`, `resolvedOptions`, `supportedLocalesOf` | Date and time formatting and grammars, supported-locale resolution, the runtime default time zone |
| `Intl.RelativeTimeFormat`, `Intl.ListFormat`, `Intl.PluralRules`, `Intl.Collator`, `Intl.DisplayNames` | `format`, `select`, `compare`, `of` | Relative time, list joining, plural categories, comparison, display names |
| `Intl.DurationFormat` | `format`, where present | Native duration formatting |
| `Intl.Segmenter` | Grapheme and word segmentation | Initials and monograms of person names |

#### CLDR Data Packages (generation time only)

| Dependency Module | Interface Used | Purpose |
|-------------------|---------------|---------|
| CLDR core, numbers and person-name data packages, exact-pinned to one release | JSON files read by the generators | Source of every generated table; development dependencies only, never installed by consumers |

**Dependency Rules** (per project conventions):
- Only the generators read the CLDR data packages; no published module imports them
- Native formatting and locale-info capabilities take precedence over their generated fallbacks. Currency discovery combines the generated codes with runtime enumeration when available.

### 3.6 Interactions & Sequences

#### Format A Value

- [ ] `p3` - **ID**: `cpt-frontx-locale-seq-format-value`

**Use cases**: `cpt-frontx-locale-usecase-display-value`

**Actors**: `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-runtime-intl`

```mermaid
sequenceDiagram
    participant App as Application
    participant Fn as Domain function
    participant Cache as Formatter cache
    participant Intl as Runtime Intl
    App->>Fn: format(locale, value, options)
    Fn->>Cache: formatter for (locale, options)
    Cache->>Intl: canonicalize locale
    alt key cached
        Cache-->>Fn: shared frozen formatter
    else options keyable, not cached
        Cache->>Intl: construct formatter
        Cache->>Cache: freeze, store, evict oldest past the bound
        Cache-->>Fn: shared frozen formatter
    else options not keyable
        Cache->>Intl: construct formatter
        Cache-->>Fn: unshared formatter
    end
    Fn->>Intl: format value
    Intl-->>App: localized text
```

**Description**: The path of every `Intl`-backed formatting call. Canonicalizing the locale before the lookup is what makes a malformed tag throw from `Intl` and what lets equivalent locale arguments share one formatter.

#### Read Typed Text Leniently

- [ ] `p3` - **ID**: `cpt-frontx-locale-seq-lenient-parse`

**Use cases**: `cpt-frontx-locale-usecase-read-typed-value`

**Actors**: `cpt-frontx-locale-actor-end-user`, `cpt-frontx-locale-actor-application-developer`, `cpt-frontx-locale-actor-runtime-intl`

```mermaid
sequenceDiagram
    participant App as Application
    participant P as Parser
    participant G as Grammar per input locale
    participant Intl as Runtime Intl
    App->>P: parse(locale, text, options)
    P->>P: trim; blank? return empty
    P->>P: resolve input locales
    loop each input locale
        P->>G: grammar for (input locale, options)
        G->>Intl: formatted parts for the same options
        G-->>P: readings of the whole text
    end
    P->>P: add ISO reading, if any
    alt exactly one distinct reading
        opt currency with multiple input locales
            P->>P: refuse a marker identified as another currency
        end
        opt calendar date
            P->>P: refuse a conflicting strict reading
        end
        P-->>App: valid, plain value if accepted
    else none, or more than one
        P-->>App: invalid
    end
```

**Description**: The lenient path every parser follows. Each grammar is derived from the runtime's own formatted output, and agreeing readings count once. The currency marker check includes locales that could not read the amount and respects the explicit narrow-symbol exception in each locale. A calendar date is refused if strict parsing of the same text yields a different day.

### 3.7 Database schemas & tables

Not applicable. The package holds no database and persists nothing; its only data is the generated tables described in `cpt-frontx-locale-component-cldr-data`, which are static modules.

## 4. Additional context

The exact text the package returns depends on the runtime's ICU and CLDR versions, so the package's tests assert the exact text the runtime versions this repository supports produce; a runtime with older locale data can fail them without the package being wrong. The full-locale sweeps of the date and currency round trip run as a separate package script, and the default test run samples them.

Non-applicable checklist categories: security (no authentication, authorization, secrets or stored data — every function is a computation over its arguments), reliability and operations (no service of its own), data governance (nothing persisted), and user-facing architecture (no user interface) — each for the reason the PRD's §6.2 gives.

## 5. Traceability

- **PRD**: [PRD.md](./PRD.md)
- **ADRs**: [ADR/0001-public-api-vocabulary.md](./ADR/0001-public-api-vocabulary.md) (`cpt-frontx-locale-adr-public-vocabulary`), [ADR/0002-entry-point-shape.md](./ADR/0002-entry-point-shape.md) (`cpt-frontx-locale-adr-entry-point-shape`), [ADR/0003-parse-acceptance.md](./ADR/0003-parse-acceptance.md) (`cpt-frontx-locale-adr-parse-acceptance`), [ADR/0004-missing-locale-data-source.md](./ADR/0004-missing-locale-data-source.md) (`cpt-frontx-locale-adr-missing-locale-data-source`)
- **Features**: [features/](./features/)
