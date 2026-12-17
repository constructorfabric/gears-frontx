---
description: Feature specification of the locale package's numbers entry point — formatting numbers, money, percents and units, scaling file sizes, and parsing localized number text into normalized exact decimal strings or infinity strings.
---

# Feature: Numbers

- [x] `p1` - **ID**: `cpt-frontx-locale-featstatus-numbers`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Format A Numeric Value](#format-a-numeric-value)
  - [Read A Number The User Typed](#read-a-number-the-user-typed)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [File Size Scaling](#file-size-scaling)
  - [Number Parsing](#number-parsing)
  - [Lenient Reading Under One Locale](#lenient-reading-under-one-locale)
  - [Strict Reading](#strict-reading)
- [4. States (CDSL)](#4-states-cdsl)
  - [Number Parse Attempt State Machine](#number-parse-attempt-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Number Formatting](#number-formatting)
  - [File Sizes](#file-sizes)
  - [Parsed Number Values](#parsed-number-values)
  - [Number Round Trip](#number-round-trip)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-locale-featstatus-numbers` above carries this feature's identity instead.

### 1.1 Overview

Covers the `./number` entry point: numeric values formatted as text or typed parts through `Intl.NumberFormat`, file sizes scaled and labelled, localized number text parsed in lenient and strict modes into normalized ASCII decimal strings for finite values or infinity strings, and the digit normalization and shared number formatter it re-exports.

### 1.2 Purpose

Realizes the number requirements and the parsing policy for numbers. Money, percents and units are `Intl` number styles here, not functions of their own, and a finite parsed number is a normalized ASCII decimal string that preserves the exact numeric value without rounding. A matched infinity returns `"Infinity"` or `"-Infinity"`.

**Requirements**: `cpt-frontx-locale-fr-number-formatting`, `cpt-frontx-locale-fr-file-size`, `cpt-frontx-locale-fr-number-parsing`, `cpt-frontx-locale-fr-ascii-digits`, `cpt-frontx-locale-fr-one-reading`, `cpt-frontx-locale-fr-round-trip`

**Principles**: `cpt-frontx-locale-principle-read-what-is-written`, `cpt-frontx-locale-principle-standard-vocabulary`, `cpt-frontx-locale-principle-runtime-first`

**Components**: `cpt-frontx-locale-component-numbers`, `cpt-frontx-locale-component-shared-internals`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-locale-actor-application-developer` | Formats values with `Intl` number options and parses what users type |
| `cpt-frontx-locale-actor-end-user` | Reads formatted amounts and types numbers in their own conventions |
| `cpt-frontx-locale-actor-runtime-intl` | Produces every formatted number and the parts each grammar is derived from |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**: The locale-facts feature, for locale canonicalization, input-locale resolution, the formatter cache and digit normalization (`cpt-frontx-locale-algo-locale-facts-cached-formatter`, `cpt-frontx-locale-algo-locale-facts-input-locales`, `cpt-frontx-locale-algo-locale-facts-ascii-digits`).

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-locale-usecase-display-value`, `cpt-frontx-locale-usecase-read-typed-value`

### Format A Numeric Value

- [x] `p1` - **ID**: `cpt-frontx-locale-flow-numbers-format`

**Actor**: `cpt-frontx-locale-actor-application-developer`

**Realizes**: `cpt-frontx-locale-seq-format-value`

**Success Scenarios**:
- Developer formats an amount with the currency style and the currency the value's owner supplied, a fraction with the percent style, or a quantity with the unit style, and shows the text or its typed parts.

**Error Scenarios**:
- Malformed locale or invalid `Intl` options: `Intl`'s error propagates.

The developer calls the formatter with a locale, a number, bigint or decimal string, and optional `Intl` number options. Decimal strings reach `Intl` without conversion to `Number`. The formatter’s options control display rounding.

**Steps**:
1. [x] - `p1` - Obtain the shared number formatter, pass the value directly to it, and **RETURN** the localized text or the ordered typed parts - `inst-format-number-value`

### Read A Number The User Typed

- [x] `p1` - **ID**: `cpt-frontx-locale-flow-numbers-parse`

**Actor**: `cpt-frontx-locale-actor-end-user`

**Realizes**: `cpt-frontx-locale-seq-lenient-parse`

**Success Scenarios**:
- End user types `12.5%` in US English into a percent field; the application receives `"0.125"`.
- End user types `€1,234` in a locale that writes the euro before the amount with currency separators; the application receives `"1234"`.

**Error Scenarios**:
- The text is blank: empty.
- Two input locales read different values, such as `1.234` under German and US English: invalid.
- A foreign currency marker outside the narrow-symbol exception: invalid.
- The options request compact notation or a sign display of `never`: the call throws `RangeError`.

The end user types an amount into a number field. The application passes the locale, text and field options to the parser, including any parsing mode and input locales (`cpt-frontx-locale-algo-numbers-parse`).

**Steps**:
1. [x] - `p1` - **RETURN** empty for blank input or invalid when the text does not yield one accepted value - `inst-return-number-not-valid`
2. [x] - `p1` - **RETURN** valid with the numeric string when the parser finds exactly one accepted value - `inst-return-number-valid`

## 3. Processes / Business Logic (CDSL)

### File Size Scaling

- [x] `p2` - **ID**: `cpt-frontx-locale-algo-numbers-file-size`

**Input**: A locale argument, a byte count, and optional base (1000 or 1024), unit display and fraction-digit bounds

**Output**: The localized file size

**Steps**:
1. [x] - `p1` - Throw `RangeError` unless the base is 1000 or 1024 - `inst-reject-invalid-base`
2. [x] - `p1` - Divide the amount by the base while its magnitude is at least the base and a larger unit remains, from bytes up to petabytes - `inst-scale-amount`
3. [x] - `p1` - **IF** a larger unit remains and the magnitude after `toFixed` rounding at the unit formatter's resolved maximum fraction digits reaches the base - `inst-if-rounds-to-base`
   1. [x] - `p1` - Divide once more and move to the next unit, so 999,999 bytes at one fraction digit displays as 1 MB - `inst-promote-unit`
4. [x] - `p1` - **RETURN** the amount formatted with the unit style for that byte unit and the caller's unit display and fraction-digit bounds. Both bases use the same unit labels - `inst-return-file-size`

### Number Parsing

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-numbers-parse`

**Input**: A locale argument, text, and `Intl` number options without notation or compact display, plus an optional mode and input locales

**Output**: Valid with a normalized ASCII decimal string, `"Infinity"` or `"-Infinity"`, empty, or invalid

**Steps**:
1. [x] - `p1` - Obtain the cached number formatter for the locale and options and read its resolved options - `inst-parse-formatter`
2. [x] - `p1` - Throw `RangeError` for nonstandard notation or a sign display of `never` - `inst-reject-unsupported-options`
3. [x] - `p1` - Replace pasted nonbreaking spaces with ordinary spaces and trim surrounding whitespace - `inst-normalize-number-input`
4. [x] - `p1` - **RETURN** empty if nothing remains - `inst-return-number-empty`
5. [x] - `p1` - In strict mode **RETURN** the strict reading (`cpt-frontx-locale-algo-numbers-strict-reading`) - `inst-return-number-strict`
6. [x] - `p1` - Resolve the input locales and obtain a number formatter for each with the same options - `inst-number-grammars`
7. [x] - `p1` - Collect each input formatter's readings of the whole text into one set of distinct numeric strings and record any rejected fallback group (`cpt-frontx-locale-algo-numbers-lenient-reading`) - `inst-collect-number-readings`
8. [x] - `p1` - **IF** exactly one distinct value is read and there are multiple input locales, check markers from successful currency readings under all input locales - `inst-if-foreign-marker`
   1. [x] - `p1` - **RETURN** invalid if any locale identifies a marker as a foreign ISO code. For other markers, skip the veto in a locale if `currencyDisplay` is `narrowSymbol` and that locale emits the marker as the field currency's narrow symbol. Otherwise return invalid if the locale identifies the marker as another currency's standard symbol or localized name, or a symbol uniquely associated with another currency, even if the locale cannot read the amount - `inst-return-foreign-marker`
9. [x] - `p1` - **RETURN** valid with the value if the set holds exactly one value and no fallback group was rejected, or invalid otherwise - `inst-return-number-reading`

### Lenient Reading Under One Locale

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-numbers-lenient-reading`

**Input**: One input locale's number formatter and the normalized text

**Output**: The ASCII decimal or infinity strings the text can mean under that locale

**Steps**:
1. [x] - `p1` - Derive the number patterns from formatter parts and the affix data from the formatter's resolved options and parts. Ignore leading and trailing bidi controls when detecting accounting parentheses. Reuse the derived data where applicable - `inst-derive-number-grammar`
2. [x] - `p1` - Discover the currency codes on the first request for them. Combine any codes from `Intl.supportedValuesOf('currency')` with the generated CLDR list, which also supplies codes when the method is absent - `inst-discover-currencies`
3. [x] - `p1` - Probe localized currency names at representative values for the locale’s plural categories. Reuse the name probes and the lookup of name owners - `inst-discover-currency-names`
4. [x] - `p1` - Accept the field currency's ISO code in any ASCII letter case or its standard symbol. Accept a formatter-derived name when its ownership is unknown or exclusive to the field currency. When `currencyDisplay` is `narrowSymbol`, accept the field currency's formatter-derived narrow symbol even if another currency uses it. The multi-locale foreign marker check still vetoes foreign ISO codes. Apply the unclaimed or exclusive ownership check to other alternate symbols - `inst-accept-currency-marker`
5. [x] - `p1` - Collect complete formatter-shaped readings first, including matching infinities. If any succeed with accepted markers, keep those readings - `inst-prefer-native-reading`
6. [x] - `p1` - For unit style, also try the grammar with an explicit sign. Accept a leading hyphen-minus or Unicode minus with or without adjacent bidi controls and restore only the formatter's minus sign and its adjacent bidi controls, preserving the input's unit and spacing - `inst-read-unit-sign`
7. [x] - `p1` - For currency style, try the unmarked number grammar and retain competing readings under the currency grammar - `inst-read-plain-currency`
8. [x] - `p1` - For percent style, try the unmarked number grammar and return a unique reading if found - `inst-read-plain-percent`
9. [x] - `p1` - Try the number body with an optional currency or percent marker before or after it, with or without a separating space. Accept a sign before the body or directly after a leading marker - `inst-accept-marker-position`
10. [x] - `p1` - Skip marked readings when the currency marker is unacceptable - `inst-reject-other-currency`
11. [x] - `p1` - Read native or ASCII digits with any number of fraction digits. Allow leading zeros in ungrouped integers and grouping at the locale's group positions. Reject a fallback grouped reading with a leading zero as ambiguous. Allow a straight apostrophe for the Swiss right apostrophe, and accounting parentheses where the locale uses them - `inst-read-number-body`
12. [x] - `p1` - For an unmarked body, require a plain number match. For a marked body, also try the currency separators. Omit a plain-separator reading when the formatter's currency affixes match around the amount and the two separator patterns differ - `inst-read-separators`
13. [x] - `p1` - Normalize finite readings without rounding. Remove redundant leading integer zeros and trailing fractional zeros, and shift the decimal point two places left for percent values. Read zero as negative only when the sign is distinguishable or written in a relaxed form - `inst-to-decimal-string`
14. [x] - `p1` - Add each accepted reading to the caller's set, recording its marker when the caller checks markers across locales - `inst-return-lenient-readings`

### Strict Reading

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-numbers-strict-reading`

**Input**: The first resolved locale's number formatter and the normalized text

**Output**: Valid with a normalized ASCII decimal string, `"Infinity"` or `"-Infinity"`, or invalid

**Steps**:
1. [x] - `p1` - Collect styled readings using the resolved formatter's digits (native or ASCII), signs, literals, marker form, placement and spacing. Include matching localized infinity output. Ignore input locales - `inst-strict-grammar`
2. [x] - `p1` - Check the resolved grouping policy and the grouped and ungrouped variants - `inst-grouping-variants`
3. [x] - `p1` - Extract candidate amounts with the grammar’s separators. For currency names, also consider an amount split by a name and confirm it with a fresh formatter if needed - `inst-number-candidates`
4. [x] - `p1` - Confirm each candidate by matching the full localized output against the input and checking that the numeric parts give back the candidate value. Use `"0"` when negative and positive zero have identical displays - `inst-confirm-number-candidate`
5. [x] - `p1` - Check the written fractional width using the formatter grammar and preserve every digit, even when the fraction is wider than the formatter's precision limit - `inst-strict-match-fraction`
6. [x] - `p1` - **IF** exactly one styled value is read - `inst-if-strict-one`
   1. [x] - `p1` - **RETURN** valid with the numeric string, as a fraction for finite percent values - `inst-return-strict-number`
7. [x] - `p1` - **IF** no styled reading exists and the style is currency or percent - `inst-if-strict-unmarked`
   1. [x] - `p1` - Require the locale's plain number grammar, including infinity and bidi marks. Check the amount against both the field and default currency grammars and reject competing readings. Convert a finite percent to a fraction - `inst-strict-unmarked`
8. [x] - `p1` - **RETURN** invalid when no fallback applies and there is no unique styled reading - `inst-return-strict-invalid`

## 4. States (CDSL)

### Number Parse Attempt State Machine

- [x] `p2` - **ID**: `cpt-frontx-locale-state-numbers-parse-attempt`

**States**: RECEIVED, EMPTY, READ, VALID, INVALID

**Initial State**: RECEIVED

**Transitions**:
1. [x] - `p1` - **FROM** RECEIVED **TO** EMPTY **WHEN** nothing remains after nonbreaking spaces are replaced and surrounding whitespace is trimmed - `inst-st-received-empty`
2. [x] - `p1` - **FROM** RECEIVED **TO** READ **WHEN** the text is collected into the set of numeric readings, strict or lenient - `inst-st-received-read`
3. [x] - `p1` - **FROM** READ **TO** VALID **WHEN** the set holds exactly one accepted value after any cross-locale currency veto - `inst-st-read-valid`
4. [x] - `p1` - **FROM** READ **TO** INVALID **WHEN** the set is empty, holds more than one value, or the currency reading is vetoed - `inst-st-read-invalid`

## 5. Definitions of Done

### Number Formatting

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-numbers-format`

The system **MUST** format numbers, bigints and decimal strings with the package’s recognized `Intl` number option keys as text or typed parts through the shared cached formatter, which it **MUST** also expose, and **MUST** pass decimal strings to `Intl` without conversion to `Number`. The formatter’s options control display rounding.

**Implements**:
- `cpt-frontx-locale-flow-numbers-format`

**Constraints**: `cpt-frontx-locale-constraint-standalone-boundary`

**Touches**:
- Entities: `Numeric value`

### File Sizes

- [x] `p2` - **ID**: `cpt-frontx-locale-dod-numbers-file-size`

The system **MUST** scale byte counts by 1000 by default or 1024 on request through bytes to petabytes, **MUST** throw `RangeError` for any other base, and **MUST** promote to the next unit when one exists and `toFixed` at the resolved maximum fraction digits rounds the magnitude to the base. The display formatter can round to the base even when this check leaves the unit unchanged.

**Implements**:
- `cpt-frontx-locale-algo-numbers-file-size`

**Touches**:
- Entities: `Numeric value`

### Parsed Number Values

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-numbers-parse`

The system **MUST** return empty for blank text, valid for one accepted reading, and invalid otherwise. A valid finite value **MUST** be a normalized ASCII decimal string that preserves the exact value without rounding, with finite percents returned as fractions. An accepted infinity **MUST** return `"Infinity"` or `"-Infinity"`. Lenient parsing **MUST** require agreement across input locales and apply currency marker ownership checks with the explicit narrow-symbol exception. Strict parsing **MUST** use the first resolved formatter’s grammar and try an unmarked localized number for currency and percent when there is no styled reading. The parser **MUST** throw `RangeError` for nonstandard notation or a sign display of `never`.

**Implements**:
- `cpt-frontx-locale-flow-numbers-parse`
- `cpt-frontx-locale-algo-numbers-parse`
- `cpt-frontx-locale-algo-numbers-lenient-reading`
- `cpt-frontx-locale-algo-numbers-strict-reading`
- `cpt-frontx-locale-state-numbers-parse-attempt`

**Touches**:
- Entities: `Numeric value`, `Parse result`

### Number Round Trip

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-numbers-round-trip`

The system **MUST** parse the number formatter's output back to the displayed value when the parser supports the options and the output has exactly one reading. The parser requires standard notation and a sign display other than `never`.

**Implements**:
- `cpt-frontx-locale-algo-numbers-lenient-reading`
- `cpt-frontx-locale-algo-numbers-strict-reading`

**Touches**:
- Entities: `Numeric value`, `Parse result`

## 6. Acceptance Criteria

- [x] Formatting a currency decimal string retains integer precision beyond the safe integer range and rounds the display to the formatter’s configured fraction digits.
- [x] With `style: 'percent'` in `en-US`, `0.12` formats as `12%`, and both `12%` and unmarked `12` parse in strict mode to `"0.12"`.
- [x] `999999` bytes with the default base and one maximum fraction digit formats as 1 MB; with the default fraction digits it formats as 999.999 kB. In `en`, `999.9999995` bytes at six maximum fraction digits formats as `1,000 byte`.
- [x] `1.234` with input locales German and US English together is invalid.
- [x] A USD field reads `$12` in `en-US` and an AUD field reads it in `en-AU`; in `es-MX`, where `$` is the peso's standard symbol, a USD field requires `currencyDisplay: 'narrowSymbol'` to read `$12`.
- [x] An English CAD field reads `$1,234.50` as 1234.5 with narrow-symbol display and refuses `US$12` and `USD12` with either default or narrow-symbol display.
- [x] Input locales that emit the same configured narrow symbol still require numeric agreement. Belarusian vetoes `$12,00` in an AUD field shared with Afrikaans because Belarusian emits `A$` for AUD and uses `$` for USD.
- [x] In `en-DE`, `€1,234` reads as 1234 and `1,234 €` is invalid.
- [x] In strict mode, an `en-US` USD field reads unmarked `1,234.50` as `1234.5` and refuses a conflicting currency interpretation. With the default input locales, lenient parsing of text that strict parsing reads returns that same value or invalid.
- [x] Strict parsing preserves fractions longer than 100 digits and still rejects invalid grouping or affixes.
- [x] Lenient currency parsing detects a name shared by two currencies even when the runtime lacks `Intl.supportedValuesOf`.
- [x] A locale sweep checks that currency output with one reading and parser-supported options parses back to its displayed value.
