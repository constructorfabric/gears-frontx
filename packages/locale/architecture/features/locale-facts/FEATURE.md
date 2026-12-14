---
description: Feature specification of the locale package's root entry point — string comparison, plural categories, list joining, display names, text direction and measurement system — and of the shared internals every entry point uses to resolve locales and cache Intl formatters.
---

# Feature: Locale Facts And Shared Locale Resolution

- [ ] `p1` - **ID**: `cpt-frontx-locale-featstatus-locale-facts`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Read A Locale Fact](#read-a-locale-fact)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Locale Canonicalization](#locale-canonicalization)
  - [Resolve One Locale For Locale-Derived Data](#resolve-one-locale-for-locale-derived-data)
  - [Resolve Input Locales](#resolve-input-locales)
  - [Cached Formatter Lookup](#cached-formatter-lookup)
  - [Text Direction](#text-direction)
  - [Measurement System](#measurement-system)
  - [Digit Normalization](#digit-normalization)
- [4. States (CDSL)](#4-states-cdsl)
  - [Cached Formatter Entry State Machine](#cached-formatter-entry-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Locale Argument Handling](#locale-argument-handling)
  - [Shared Bounded Formatter Cache](#shared-bounded-formatter-cache)
  - [Intl-Backed Locale Facts](#intl-backed-locale-facts)
  - [Direction And Measurement System](#direction-and-measurement-system)
  - [ASCII Digits](#ascii-digits)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-locale-featstatus-locale-facts` above carries this feature's identity instead.

### 1.1 Overview

Covers the package root — the locale facts an application needs beside formatting — and the shared internals all four entry points rely on: canonicalizing and resolving the locale argument, resolving the input locales of lenient parsing, the bounded cache of frozen `Intl` formatters, digit normalization, and reading Unicode locale extensions.

### 1.2 Purpose

Realizes the locale-handling and locale-fact requirements. The shared internals live in this feature because every other feature of the package calls them, and keeping their behaviour specified once is what makes locale resolution and caching identical across entry points.

**Requirements**: `cpt-frontx-locale-fr-locale-argument`, `cpt-frontx-locale-fr-formatter-reuse`, `cpt-frontx-locale-fr-intl-facts`, `cpt-frontx-locale-fr-text-direction`, `cpt-frontx-locale-fr-measurement-system`, `cpt-frontx-locale-fr-ascii-digits`, `cpt-frontx-locale-nfr-bounded-cache`, `cpt-frontx-locale-nfr-standalone`, `cpt-frontx-locale-nfr-agnostic-core`

**Principles**: `cpt-frontx-locale-principle-runtime-first`, `cpt-frontx-locale-principle-caller-owns-locale`, `cpt-frontx-locale-principle-standard-vocabulary`

**Components**: `cpt-frontx-locale-component-locale-facts`, `cpt-frontx-locale-component-shared-internals`, `cpt-frontx-locale-component-cldr-data`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-locale-actor-application-developer` | Calls the locale-fact functions with a locale and options, and relies on the shared locale resolution through every other entry point |
| `cpt-frontx-locale-actor-runtime-intl` | Canonicalizes locales, reports supported locales, and produces every comparison, plural, list and display-name result |
| `cpt-frontx-locale-actor-cldr-release` | Source of the generated measurement, right-to-left script and territory tables |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**: None. The numbers, dates-and-times and person-names features depend on this one for locale resolution, input-locale resolution, formatter caching and digit normalization.

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-locale-usecase-display-value`

### Read A Locale Fact

- [ ] `p1` - **ID**: `cpt-frontx-locale-flow-locale-facts-read-fact`

**Actor**: `cpt-frontx-locale-actor-application-developer`

**Realizes**: `cpt-frontx-locale-seq-format-value`

**Success Scenarios**:
- Developer sorts a list with the locale's comparator, picks a plural category, joins a list, looks up a region's display name, sets layout direction, or chooses metric or imperial units from the locale.

**Error Scenarios**:
- The locale tag is malformed, including a tag with underscores such as `en_US`: the call throws `RangeError`.
- The display-name options are invalid for `Intl.DisplayNames`: `Intl`'s own error propagates.

**Steps**:
1. [ ] - `p1` - Developer asks for a locale fact, passing the locale first, then the value and any options - `inst-call-fact`
2. [ ] - `p1` - System canonicalizes the locale argument (`cpt-frontx-locale-algo-locale-facts-canonicalize`) - `inst-canonicalize-fact-locale`
3. [ ] - `p1` - **IF** the fact is a comparator, a plural category, a list or a display name - `inst-if-intl-fact`
   1. [ ] - `p1` - System obtains the cached `Intl` formatter of that kind for the locale and options (`cpt-frontx-locale-algo-locale-facts-cached-formatter`) - `inst-get-intl-fact-formatter`
   2. [ ] - `p1` - **RETURN** the formatter's comparator, the plural category, the joined list, or the display name — `undefined` when `Intl` has none for the code - `inst-return-intl-fact`
4. [ ] - `p1` - **IF** the fact is text direction - `inst-if-direction`
   1. [ ] - `p1` - **RETURN** the direction (`cpt-frontx-locale-algo-locale-facts-direction`) - `inst-return-direction`
5. [ ] - `p1` - **IF** the fact is the measurement system - `inst-if-measurement`
   1. [ ] - `p1` - **RETURN** the measurement system (`cpt-frontx-locale-algo-locale-facts-measurement-system`) - `inst-return-measurement`

## 3. Processes / Business Logic (CDSL)

### Locale Canonicalization

- [ ] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-canonicalize`

**Input**: A locale argument — a tag, an `Intl.Locale`, a list of either, an empty list or `undefined`

**Output**: The canonical list of locale tags, in the caller's order

**Steps**:
1. [ ] - `p1` - Pass the locale argument to `Intl.getCanonicalLocales` - `inst-get-canonical`
2. [ ] - `p1` - **IF** any tag is malformed - `inst-if-malformed`
   1. [ ] - `p1` - Let `Intl`'s `RangeError` propagate to the caller - `inst-throw-malformed`
3. [ ] - `p1` - **RETURN** the canonical list, which is empty for `undefined` or an empty list so that `Intl` applies the runtime default - `inst-return-canonical`

### Resolve One Locale For Locale-Derived Data

- [ ] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-resolve-locale`

**Input**: A canonical locale list

**Output**: One supported locale tag, Unicode extensions included

**Steps**:
1. [ ] - `p1` - Ask the runtime which of the listed locales its date-time formatter supports - `inst-supported-locales`
2. [ ] - `p1` - **IF** at least one is supported - `inst-if-any-supported`
   1. [ ] - `p1` - **RETURN** the first supported locale, keeping its Unicode extensions - `inst-return-first-supported`
3. [ ] - `p1` - **RETURN** the runtime's default locale - `inst-return-runtime-default`

### Resolve Input Locales

- [ ] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-input-locales`

**Input**: The parser's locale argument and the optional `inputLocales` option

**Output**: The supported locales lenient parsing reads text in

**Steps**:
1. [ ] - `p1` - Canonicalize `inputLocales` when given, otherwise the locale argument, and keep the locales the runtime supports - `inst-keep-supported-inputs`
2. [ ] - `p1` - **IF** none remain and `inputLocales` was not given - `inst-if-no-inputs-implicit`
   1. [ ] - `p1` - **RETURN** the runtime's default locale alone - `inst-return-default-input`
3. [ ] - `p1` - **RETURN** the remaining locales, which are empty when the caller gave an explicit empty or unsupported list, so no localized grammar is read - `inst-return-inputs`

### Cached Formatter Lookup

- [ ] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-cached-formatter`

**Input**: A formatter kind, a locale argument and optional options

**Output**: An `Intl` formatter of that kind

When the runtime exposes Node’s main-thread check and the initial native `Intl.DateTimeFormat` is still active on that thread, an inherited time zone keys on `process.env.TZ`. The default locale is fixed at startup. Otherwise, check locale support with lookup matching. If no requested locale is supported, probe a default formatter's resolved locale and include its resolved time zone when inherited. If a requested locale is supported and the time zone is inherited, use `Temporal.Now.timeZoneId()` when available or probe a default formatter's resolved time zone.

**Steps**:
1. [ ] - `p1` - Canonicalize the locale argument (`cpt-frontx-locale-algo-locale-facts-canonicalize`) - `inst-cache-canonicalize`
2. [ ] - `p1` - Read each option key the package recognizes for the formatter kind exactly once from the options, inherited properties and accessors included, into a snapshot used to build the formatter and form its key. Omit `undefined` values from both the snapshot and the key - `inst-snapshot-options`
3. [ ] - `p1` - **IF** any retained value is not a string, a boolean or a finite number - `inst-if-uncacheable`
   1. [ ] - `p1` - **RETURN** a new formatter built from the snapshot, unshared and uncached, so `Intl` alone coerces the value - `inst-return-uncached`
4. [ ] - `p1` - Form the key from the canonical locales, the snapshot's entries, and, only for date-time formatters, the inherited-default key described below - `inst-form-key`
5. [ ] - `p1` - **IF** the kind's cache holds the key - `inst-if-cached`
   1. [ ] - `p1` - **RETURN** the shared formatter - `inst-return-cached`
6. [ ] - `p1` - Read the formatter constructor from `Intl` at this moment, so a polyfill installed after the package loaded is used, and build the formatter - `inst-build-formatter`
7. [ ] - `p1` - Freeze the formatter - `inst-freeze-formatter`
8. [ ] - `p1` - **IF** the kind's cache already holds 128 formatters - `inst-if-cache-full`
   1. [ ] - `p1` - Evict the oldest entry - `inst-evict-oldest`
9. [ ] - `p1` - Store the formatter under the key - `inst-store-formatter`
10. [ ] - `p1` - **RETURN** the frozen formatter - `inst-return-new-formatter`

### Text Direction

- [ ] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-direction`

**Input**: A locale argument

**Output**: `ltr` or `rtl`

**Steps**:
1. [ ] - `p1` - Resolve one locale (`cpt-frontx-locale-algo-locale-facts-resolve-locale`) and build an `Intl.Locale` from it - `inst-direction-resolve`
2. [ ] - `p1` - **IF** the runtime exposes the locale's text info - `inst-if-text-info`
   1. [ ] - `p1` - **RETURN** the direction the text info reports - `inst-return-text-info-direction`
3. [ ] - `p1` - Find the locale's likely script by maximizing it - `inst-likely-script`
4. [ ] - `p1` - **RETURN** `rtl` when the generated CLDR table lists that script as right-to-left, otherwise `ltr` - `inst-return-script-direction`

### Measurement System

- [ ] `p2` - **ID**: `cpt-frontx-locale-algo-locale-facts-measurement-system`

**Input**: A locale argument and an optional category, `temperature`

**Output**: `metric`, `ussystem` or `uksystem`

**Steps**:
1. [ ] - `p1` - Resolve one locale (`cpt-frontx-locale-algo-locale-facts-resolve-locale`) and read its Unicode extension - `inst-measurement-resolve`
2. [ ] - `p1` - **IF** the extension carries a valid `ms` value naming one of the three systems - `inst-if-ms-override`
   1. [ ] - `p1` - **RETURN** that system, for either category - `inst-return-ms-override`
3. [ ] - `p1` - Take the region from a valid `rg` value naming a known territory, otherwise the locale's own region, otherwise its likely region, otherwise the world region - `inst-measurement-region`
4. [ ] - `p1` - **IF** the category is temperature and the generated temperature table has an entry for the region - `inst-if-temperature-entry`
   1. [ ] - `p1` - **RETURN** the temperature system - `inst-return-temperature-system`
5. [ ] - `p1` - **RETURN** the region's measurement system from the generated table, or the world region's when the region has none; the `mu` extension is ignored and no unit is converted - `inst-return-measurement-system`

### Digit Normalization

- [ ] `p3` - **ID**: `cpt-frontx-locale-algo-locale-facts-ascii-digits`

**Input**: Text

**Output**: The same text with every Unicode decimal digit replaced by its ASCII digit

**Steps**:
1. [ ] - `p1` - **FOR EACH** character of Unicode general category decimal digit - `inst-foreach-digit`
   1. [ ] - `p1` - Find the start of the contiguous run of decimal digits it belongs to, so back-to-back digit sets such as the mathematical digit styles resolve correctly - `inst-find-run-start`
   2. [ ] - `p1` - Replace it with the ASCII digit of its distance from that start modulo ten - `inst-replace-digit`
2. [ ] - `p1` - **RETURN** the text with all other characters unchanged - `inst-return-ascii`

## 4. States (CDSL)

### Cached Formatter Entry State Machine

- [ ] `p2` - **ID**: `cpt-frontx-locale-state-locale-facts-cached-formatter`

**States**: ABSENT, CACHED, EVICTED

**Initial State**: ABSENT

**Transitions**:
1. [ ] - `p1` - **FROM** ABSENT **TO** CACHED **WHEN** a request whose retained option values are all strings, booleans or finite numbers finds no formatter under its key, and the frozen formatter built for it is stored - `inst-st-absent-cached`
2. [ ] - `p1` - **FROM** CACHED **TO** CACHED **WHEN** a request with an equal key receives the stored formatter, which keeps its insertion position - `inst-st-cached-hit`
3. [ ] - `p1` - **FROM** CACHED **TO** EVICTED **WHEN** it is the oldest entry of a kind holding 128 formatters and a new key of that kind is stored - `inst-st-cached-evicted`
4. [ ] - `p1` - **FROM** EVICTED **TO** CACHED **WHEN** a later request with the same key builds and stores a new formatter - `inst-st-evicted-cached`

## 5. Definitions of Done

### Locale Argument Handling

- [ ] `p1` - **ID**: `cpt-frontx-locale-dod-locale-facts-locale-argument`

The system **MUST** accept a tag, an `Intl.Locale` or a list of either as the first argument of every locale-aware function, **MUST** apply the runtime default for `undefined` or an empty list, **MUST** throw `RangeError` for a malformed tag, and **MUST** resolve locale-derived data from the first supported locale with its Unicode extensions preserved.

**Implements**:
- `cpt-frontx-locale-algo-locale-facts-canonicalize`
- `cpt-frontx-locale-algo-locale-facts-resolve-locale`
- `cpt-frontx-locale-algo-locale-facts-input-locales`

**Constraints**: `cpt-frontx-locale-constraint-standalone-boundary`

**Touches**:
- Entities: `Locale argument`

### Shared Bounded Formatter Cache

- [ ] `p1` - **ID**: `cpt-frontx-locale-dod-locale-facts-formatter-cache`

The system **MUST** share one frozen formatter per formatter kind among equivalent requests, **MUST** keep at most 128 per kind, **MUST** omit `undefined` values from the option snapshot and cache key so equivalent requests can share a formatter, **MUST** build an uncached formatter when a retained option value is outside the supported cache key types (string, boolean or finite number), and **MUST** account for inherited runtime defaults in date-time cache keys.

**Implements**:
- `cpt-frontx-locale-algo-locale-facts-cached-formatter`
- `cpt-frontx-locale-state-locale-facts-cached-formatter`

**Constraints**: `cpt-frontx-locale-constraint-esm-only`

**Touches**:
- Entities: `Locale argument`

### Intl-Backed Locale Facts

- [ ] `p1` - **ID**: `cpt-frontx-locale-dod-locale-facts-intl-facts`

The system **MUST** return a locale-aware string comparator, the plural category of a number with cardinal or ordinal type, the locale's joining of a list of strings, and the display name of a code — or `undefined` where `Intl` has none — each built from the corresponding cached `Intl` formatter with the caller's options.

**Implements**:
- `cpt-frontx-locale-flow-locale-facts-read-fact`

**Touches**:
- Entities: `Locale argument`

### Direction And Measurement System

- [ ] `p1` - **ID**: `cpt-frontx-locale-dod-locale-facts-direction-measurement`

The system **MUST** report text direction from the runtime's text info where present and from the generated right-to-left script table otherwise, and **MUST** report the measurement system from the generated tables with `ms` taking precedence over `rg` and `rg` over the locale's region.

**Implements**:
- `cpt-frontx-locale-algo-locale-facts-direction`
- `cpt-frontx-locale-algo-locale-facts-measurement-system`

**Constraints**: `cpt-frontx-locale-constraint-generated-data`

**Touches**:
- Entities: `Locale argument`

### ASCII Digits

- [ ] `p3` - **ID**: `cpt-frontx-locale-dod-locale-facts-ascii-digits`

The system **MUST** convert digits of every Unicode decimal digit set to ASCII and leave other characters unchanged.

**Implements**:
- `cpt-frontx-locale-algo-locale-facts-ascii-digits`

**Touches**:
- Entities: `Numeric value`

## 6. Acceptance Criteria

- [ ] `en_US` passed as a locale throws `RangeError`; `undefined` and `[]` give the runtime default's result.
- [ ] Two calls with equal locales and equal primitive options receive the same frozen formatter; a call whose options hold an object value receives a new one.
- [ ] After 128 distinct keys of one formatter kind, storing another key evicts the oldest one.
- [ ] A change of the runtime's default time zone is reflected by the next date-time formatter request that does not name a time zone.
- [ ] `ar` and `he` report `rtl` and `en` reports `ltr`, with and without the runtime's text info.
- [ ] `en-US` reports `ussystem`, `en-GB` `uksystem`, `de-DE` `metric`; an `ms` extension overrides an `rg` extension, which overrides the region.
- [ ] Arabic-Indic and mathematical-style digits convert to the matching ASCII digits, and other characters are unchanged.
