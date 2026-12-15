---
description: Feature specification of the locale package's root entry point — string comparison, plural categories, list joining, display names, text direction and measurement system — and of the shared internals every entry point uses to resolve locales and cache Intl formatters.
---

# Feature: Locale Facts And Shared Locale Resolution

- [x] `p1` - **ID**: `cpt-frontx-locale-featstatus-locale-facts`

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

- [x] `p1` - **ID**: `cpt-frontx-locale-flow-locale-facts-read-fact`

**Actor**: `cpt-frontx-locale-actor-application-developer`

**Realizes**: `cpt-frontx-locale-seq-format-value`

**Success Scenarios**:
- Developer sorts a list with the locale's comparator, picks a plural category, joins a list, looks up a region's display name, sets layout direction, or chooses metric or imperial units from the locale.

**Error Scenarios**:
- The locale tag is malformed, including a tag with underscores such as `en_US`: the call throws `RangeError`.
- The display-name options are invalid for `Intl.DisplayNames`: `Intl`'s own error propagates.

**Steps**:
1. [x] - `p1` - Return the cached collator's bound comparator - `inst-return-comparator`
2. [x] - `p1` - Return the cached plural rules' category for the value - `inst-return-plural`
3. [x] - `p1` - Join the items with the cached list formatter - `inst-return-list`
4. [x] - `p1` - Read the code through the cached display name formatter. Return `undefined` for missing data when fallback is disabled - `inst-return-display-name`
5. [x] - `p1` - For text direction, resolve the locale and return its direction (`cpt-frontx-locale-algo-locale-facts-direction`) - `inst-return-direction`
6. [x] - `p1` - For measurement preferences, resolve the locale and return its measurement system (`cpt-frontx-locale-algo-locale-facts-measurement-system`) - `inst-return-measurement`

## 3. Processes / Business Logic (CDSL)

### Locale Canonicalization

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-canonicalize`

**Input**: A locale argument — a tag, an `Intl.Locale`, a list of either, an empty list or `undefined`

**Output**: The canonical list of locale tags, in the caller's order

**Steps**:
1. [x] - `p1` - Return the canonical list from `Intl.getCanonicalLocales`. An absent or empty argument yields an empty list. A malformed tag propagates the runtime’s `RangeError` - `inst-return-canonical`

### Resolve One Locale For Locale-Derived Data

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-resolve-locale`

**Input**: A canonical locale list

**Output**: One locale with its Unicode extensions

**Steps**:
1. [x] - `p1` - For formatter-backed data, ask the runtime which of the listed locales its date-time formatter supports - `inst-supported-locales`
2. [x] - `p1` - For formatter-backed data, return the first supported locale or the runtime’s default locale - `inst-return-first-supported`
3. [x] - `p1` - For direction and measurement, use a single supplied tag directly. For a preference list, use the first supported tag or the first supplied tag if none is supported. Use the runtime default for an empty list - `inst-resolve-tag-fact`

### Resolve Input Locales

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-input-locales`

**Input**: The parser's locale argument and the optional `inputLocales` option

**Output**: The supported locales lenient parsing reads text in

**Steps**:
1. [x] - `p1` - Canonicalize `inputLocales` when given, otherwise the locale argument, and keep the locales the runtime supports - `inst-keep-supported-inputs`
2. [x] - `p1` - Return the supported locales. When none remain and `inputLocales` was omitted, return the runtime default alone. An explicit empty or unsupported list supplies no localized grammar - `inst-return-inputs`

### Cached Formatter Lookup

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-cached-formatter`

**Input**: A formatter kind, a locale argument and optional options

**Output**: An `Intl` formatter of that kind

When the runtime exposes Node’s main-thread check and the initial native `Intl.DateTimeFormat` is still active on that thread, an inherited time zone keys on `process.env.TZ`. The default locale is fixed at startup. Otherwise, check locale support with lookup matching. If no requested locale is supported, probe a default formatter's resolved locale and include its resolved time zone when inherited. If a requested locale is supported and the time zone is inherited, use `Temporal.Now.timeZoneId()` when available.

**Steps**:
1. [x] - `p1` - Canonicalize the locale argument (`cpt-frontx-locale-algo-locale-facts-canonicalize`) - `inst-cache-canonicalize`
2. [x] - `p1` - Select the recognized option keys for the formatter kind, sharing the rounding keys between number and plural formatters - `inst-select-option-keys`
3. [x] - `p1` - Read each option key the package recognizes for the formatter kind exactly once from the options, inherited properties and accessors included, into a snapshot used to build the formatter and form its key. Omit `undefined` values from both the snapshot and the key - `inst-snapshot-options`
4. [x] - `p1` - **IF** any retained value is outside the keyable types (string, boolean or finite number), or the options argument is null or a primitive other than undefined - `inst-if-uncacheable`
   1. [x] - `p1` - **RETURN** a new formatter built from the snapshot or the non-object argument, unshared and uncached, so `Intl` alone coerces the value - `inst-return-uncached`
5. [x] - `p1` - Resolve inherited date-time defaults for the cache key using the runtime checks above - `inst-runtime-default-key`
   1. [x] - `p1` - For a supported locale with an inherited time zone outside the Node fast path and without Temporal, fingerprint the UTC offsets at 1800-01-01, 1970-01-01, 2000-01-01, 2000-07-01, 2030-01-01 and 2030-07-01. Read the zone ID from a default formatter on the first request, when the constructor or fingerprint changes, or once at least one second has elapsed since the last check. Use the detected zone ID in the key and supply it as a time-zone override - `inst-refresh-default-zone`
6. [x] - `p1` - Form the key from the canonical locales, the snapshot's entries, and, only for date-time formatters, the inherited-default key described above - `inst-form-key`
7. [x] - `p1` - **IF** the kind's cache holds the key - `inst-if-cached`
   1. [x] - `p1` - **RETURN** the shared formatter - `inst-return-cached`
8. [x] - `p1` - Read the formatter constructor from `Intl` at this moment, so a polyfill installed after the package loaded is used, and build the formatter - `inst-build-formatter`
   1. [x] - `p1` - When inherited-default overrides are present on a cache miss, merge them into the options snapshot used for construction - `inst-apply-default-overrides`
9. [x] - `p1` - Freeze the formatter - `inst-freeze-formatter`
10. [x] - `p1` - **IF** the kind's cache already holds 128 formatters - `inst-if-cache-full`
   1. [x] - `p1` - Evict the oldest entry - `inst-evict-oldest`
11. [x] - `p1` - Store the formatter under the key - `inst-store-formatter`
12. [x] - `p1` - **RETURN** the frozen formatter - `inst-return-new-formatter`

### Text Direction

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-locale-facts-direction`

**Input**: A locale argument

**Output**: `ltr` or `rtl`

**Steps**:
1. [x] - `p1` - Resolve one locale (`cpt-frontx-locale-algo-locale-facts-resolve-locale`) and build an `Intl.Locale` from it - `inst-direction-resolve`
2. [x] - `p1` - Return native text direction from the maximized locale when available, otherwise use the script fallback - `inst-return-text-info-direction`
3. [x] - `p1` - Find the locale's likely script by maximizing it - `inst-likely-script`
4. [x] - `p1` - **RETURN** `rtl` when the generated CLDR table lists that script as right-to-left, otherwise `ltr` - `inst-return-script-direction`

### Measurement System

- [x] `p2` - **ID**: `cpt-frontx-locale-algo-locale-facts-measurement-system`

**Input**: A locale argument and an optional category, `temperature`

**Output**: `metric`, `ussystem` or `uksystem`

**Steps**:
1. [x] - `p1` - Resolve one locale (`cpt-frontx-locale-algo-locale-facts-resolve-locale`) - `inst-measurement-resolve`
2. [x] - `p1` - Read each Unicode keyword’s complete value from the canonical locale, ignoring private-use text - `inst-read-keywords`
3. [x] - `p1` - **IF** the extension carries a valid `ms` value naming one of the three systems - `inst-if-ms-override`
   1. [x] - `p1` - **RETURN** that system, for either category - `inst-return-ms-override`
4. [x] - `p1` - Use the territory from an `rg` value that matches a known two-letter territory followed by `zzzz` or an entire known subdivision code. Otherwise use the maximized locale’s region or the world region - `inst-measurement-region`
5. [x] - `p1` - Look up the regional temperature system for the temperature category - `inst-return-temperature-system`
6. [x] - `p1` - **RETURN** the temperature result when available, otherwise the region’s general system or the world region’s general system. Only `ms` and `rg` affect the lookup - `inst-return-measurement-system`

### Digit Normalization

- [x] `p3` - **ID**: `cpt-frontx-locale-algo-locale-facts-ascii-digits`

**Input**: Text

**Output**: The same text with every Unicode decimal digit replaced by its ASCII digit

**Steps**:
1. [x] - `p1` - **FOR EACH** character of Unicode general category decimal digit - `inst-foreach-digit`
   1. [x] - `p1` - Find the start of the contiguous run of decimal digits it belongs to, so back-to-back digit sets such as the mathematical digit styles resolve correctly - `inst-find-run-start`
   2. [x] - `p1` - Replace it with the ASCII digit of its distance from that start modulo ten - `inst-replace-digit`
2. [x] - `p1` - **RETURN** the text with all other characters unchanged - `inst-return-ascii`
3. [x] - `p1` - For formatter-derived grammars, read the configured digits from number parts, map them to ASCII and normalize pasted nonbreaking spaces - `inst-map-formatter-digits`
4. [x] - `p1` - Normalize nonbreaking and narrow nonbreaking spaces to ordinary spaces. Escape regular expression syntax when including formatter literals in a grammar - `inst-escape-formatter-literals`

## 4. States (CDSL)

### Cached Formatter Entry State Machine

- [x] `p2` - **ID**: `cpt-frontx-locale-state-locale-facts-cached-formatter`

**States**: ABSENT, CACHED, EVICTED

**Initial State**: ABSENT

**Transitions**:
1. [x] - `p1` - **FROM** ABSENT **TO** CACHED **WHEN** a request whose retained option values are all strings, booleans or finite numbers finds no formatter under its key, and the frozen formatter built for it is stored - `inst-st-absent-cached`
2. [x] - `p1` - **FROM** CACHED **TO** CACHED **WHEN** a request with an equal key receives the stored formatter, which keeps its insertion position - `inst-st-cached-hit`
3. [x] - `p1` - **FROM** CACHED **TO** EVICTED **WHEN** it is the oldest entry of a kind holding 128 formatters and a new key of that kind is stored - `inst-st-cached-evicted`
4. [x] - `p1` - **FROM** EVICTED **TO** CACHED **WHEN** a later request with the same key builds and stores a new formatter - `inst-st-evicted-cached`

## 5. Definitions of Done

### Locale Argument Handling

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-locale-facts-locale-argument`

The system **MUST** accept a tag, an `Intl.Locale` or a list of either as the first argument of every locale-aware function, **MUST** apply the runtime default for `undefined` or an empty list, **MUST** throw `RangeError` for a malformed tag, and **MUST** preserve the chosen tag’s Unicode extensions when resolving locale-derived data.

**Implements**:
- `cpt-frontx-locale-algo-locale-facts-canonicalize`
- `cpt-frontx-locale-algo-locale-facts-resolve-locale`
- `cpt-frontx-locale-algo-locale-facts-input-locales`

**Constraints**: `cpt-frontx-locale-constraint-standalone-boundary`

**Touches**:
- Entities: `Locale argument`

### Shared Bounded Formatter Cache

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-locale-facts-formatter-cache`

The system **MUST** share one frozen formatter per formatter kind among equivalent requests, **MUST** keep at most 128 per kind, **MUST** omit `undefined` values from the option snapshot and cache key so equivalent requests can share a formatter, **MUST** build an uncached formatter when a retained option value is outside the supported cache key types (string, boolean or finite number), and **MUST** account for inherited runtime defaults in date-time cache keys. Other formatter kinds can reuse an entry created under an earlier runtime default locale.

**Implements**:
- `cpt-frontx-locale-algo-locale-facts-cached-formatter`
- `cpt-frontx-locale-state-locale-facts-cached-formatter`

**Constraints**: `cpt-frontx-locale-constraint-esm-only`

**Touches**:
- Entities: `Locale argument`

### Intl-Backed Locale Facts

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-locale-facts-intl-facts`

The system **MUST** return a locale-aware string comparator, the plural category of a number with cardinal or ordinal type, the locale's joining of a list of strings, and the display name of a code — or `undefined` where `Intl` has none — each built from the corresponding cached `Intl` formatter with the caller's options.

**Implements**:
- `cpt-frontx-locale-flow-locale-facts-read-fact`

**Touches**:
- Entities: `Locale argument`

### Direction And Measurement System

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-locale-facts-direction-measurement`

The system **MUST** report text direction from the maximized locale's text info where present and from its script through the generated right-to-left script table otherwise, and **MUST** report the measurement system from the generated tables with `ms` taking precedence over `rg` and `rg` over the maximized locale's region.

**Implements**:
- `cpt-frontx-locale-algo-locale-facts-direction`
- `cpt-frontx-locale-algo-locale-facts-measurement-system`

**Constraints**: `cpt-frontx-locale-constraint-generated-data`

**Touches**:
- Entities: `Locale argument`

### ASCII Digits

- [x] `p3` - **ID**: `cpt-frontx-locale-dod-locale-facts-ascii-digits`

The system **MUST** convert digits of every Unicode decimal digit set to ASCII and leave other characters unchanged. Formatter-derived grammars **MUST** also recognize the digits emitted for their configured numbering system.

**Implements**:
- `cpt-frontx-locale-algo-locale-facts-ascii-digits`

**Touches**:
- Entities: `Numeric value`

## 6. Acceptance Criteria

- [x] `en_US` passed as a locale throws `RangeError`; `undefined` and `[]` give the runtime default's result.
- [x] Two calls with equal locales and equal primitive options receive the same frozen formatter; a call whose options hold an object value receives a new one.
- [x] After 128 distinct keys of one formatter kind, storing another key evicts the oldest one.
- [x] An inherited time zone change appears on the next native Node main-thread request.
- [x] With a supported locale and a cached default time zone, a changed offset at any probe triggers detection on the next request. Equal offsets defer detection until at least one second has elapsed since the last zone check. During that interval, cache hits and misses both use the same detected zone.
- [x] With a supported locale, an explicit time zone bypasses default time-zone detection.
- [x] `ar` and `he` report `rtl` and `en` reports `ltr`, with and without the runtime's text info.
- [x] `arz` and `und-Arab` report `rtl`. The tag `xx-US` reports `ussystem`.
- [x] `en-US` reports `ussystem`, `en-GB` `uksystem`, `de-DE` `metric`; an `ms` extension overrides an `rg` extension, which overrides the region.
- [x] An entire known subdivision such as `gbeng` overrides the measurement region. An extended value such as `gbeng-extra` leaves the locale’s region in effect.
- [x] Arabic-Indic and mathematical-style digits convert to the matching ASCII digits, and other characters are unchanged.
