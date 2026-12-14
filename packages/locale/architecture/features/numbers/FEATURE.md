---
description: Feature specification of the locale package's numbers entry point — formatting numbers, money, percents and units, scaling file sizes, and parsing localized number text into normalized exact decimal strings or infinity strings.
---

# Feature: Numbers

- [ ] `p1` - **ID**: `cpt-frontx-locale-featstatus-numbers`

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

- [ ] `p1` - **ID**: `cpt-frontx-locale-flow-numbers-format`

**Actor**: `cpt-frontx-locale-actor-application-developer`

**Realizes**: `cpt-frontx-locale-seq-format-value`

**Success Scenarios**:
- Developer formats an amount with the currency style and the currency the value's owner supplied, a fraction with the percent style, or a quantity with the unit style, and shows the text or its typed parts.

**Error Scenarios**:
- Malformed locale or invalid `Intl` options: `Intl`'s error propagates.

**Steps**:
1. [ ] - `p1` - Developer calls the number formatter with the locale, a number, bigint or decimal string, and optional `Intl` number options - `inst-call-format-number`
2. [ ] - `p1` - System obtains the cached number formatter for the locale and options - `inst-get-number-formatter`
3. [ ] - `p1` - System passes the value to the formatter unchanged, so a decimal string keeps every digit - `inst-pass-value`
4. [ ] - `p1` - **RETURN** the localized text, or the ordered typed parts when parts were requested - `inst-return-number-text`

### Read A Number The User Typed

- [ ] `p1` - **ID**: `cpt-frontx-locale-flow-numbers-parse`

**Actor**: `cpt-frontx-locale-actor-end-user`

**Realizes**: `cpt-frontx-locale-seq-lenient-parse`

**Success Scenarios**:
- End user types `12.5%` in US English into a percent field; the application receives `"0.125"`.
- End user types `€1,234` in a locale that writes the euro before the amount with currency separators; the application receives `"1234"`.

**Error Scenarios**:
- The text is blank: empty.
- Two input locales read different values, such as `1.234` under German and US English: invalid.
- A currency marker names a different currency than the field's: invalid.
- The options request compact notation or a sign display of `never`: the call throws `RangeError`.

**Steps**:
1. [ ] - `p1` - End user types an amount into a field the application formats with a number style - `inst-user-types-number`
2. [ ] - `p1` - Application calls the number parser with the locale, the text and the field's `Intl` number options, optionally a mode and input locales - `inst-call-parse-number`
3. [ ] - `p1` - System parses the text (`cpt-frontx-locale-algo-numbers-parse`) - `inst-run-parse-number`
4. [ ] - `p1` - **IF** the result is valid - `inst-if-number-valid`
   1. [ ] - `p1` - **RETURN** the numeric string, which the number formatter takes back unchanged - `inst-return-number-valid`
5. [ ] - `p1` - **RETURN** empty or invalid for the application to act on - `inst-return-number-not-valid`

## 3. Processes / Business Logic (CDSL)

### File Size Scaling

- [ ] `p2` - **ID**: `cpt-frontx-locale-algo-numbers-file-size`

**Input**: A locale argument, a byte count, and optional base (1000 or 1024), unit display and fraction-digit bounds

**Output**: The localized file size

**Steps**:
1. [ ] - `p1` - **IF** the base is neither 1000 nor 1024 - `inst-if-invalid-base`
   1. [ ] - `p1` - Throw `RangeError` - `inst-throw-invalid-base`
2. [ ] - `p1` - Divide the amount by the base while its magnitude is at least the base and a larger unit remains, from bytes up to petabytes - `inst-scale-amount`
3. [ ] - `p1` - **IF** a larger unit remains and the magnitude after `toFixed` rounding at the unit formatter's resolved maximum fraction digits reaches the base - `inst-if-rounds-to-base`
   1. [ ] - `p1` - Divide once more and move to the next unit, so 999,999 bytes at one fraction digit reads as 1 MB rather than 1,000 kB - `inst-promote-unit`
4. [ ] - `p1` - **RETURN** the amount formatted with the unit style for that byte unit and the caller's unit display and fraction-digit bounds; base 1024 uses the same unit labels - `inst-return-file-size`

### Number Parsing

- [ ] `p1` - **ID**: `cpt-frontx-locale-algo-numbers-parse`

**Input**: A locale argument, text, and `Intl` number options without notation or compact display, plus an optional mode and input locales

**Output**: Valid with a normalized ASCII decimal string, `"Infinity"` or `"-Infinity"`, empty, or invalid

**Steps**:
1. [ ] - `p1` - Obtain the cached number formatter for the locale and options and read its resolved options - `inst-parse-formatter`
2. [ ] - `p1` - **IF** the resolved notation is not standard or the resolved sign display is `never` - `inst-if-unsupported-options`
   1. [ ] - `p1` - Throw `RangeError` - `inst-throw-unsupported-options`
3. [ ] - `p1` - Replace pasted nonbreaking spaces with ordinary spaces and trim surrounding whitespace - `inst-normalize-number-input`
4. [ ] - `p1` - **IF** nothing remains - `inst-if-number-blank`
   1. [ ] - `p1` - **RETURN** empty - `inst-return-number-empty`
5. [ ] - `p1` - **IF** the mode is strict - `inst-if-number-strict`
   1. [ ] - `p1` - **RETURN** the strict reading (`cpt-frontx-locale-algo-numbers-strict-reading`) - `inst-return-number-strict`
6. [ ] - `p1` - Resolve the input locales and obtain a number formatter for each with the same options - `inst-number-grammars`
7. [ ] - `p1` - **FOR EACH** input locale's formatter - `inst-foreach-number-grammar`
   1. [ ] - `p1` - Collect every reading of the whole text under that locale (`cpt-frontx-locale-algo-numbers-lenient-reading`) into one set of distinct numeric strings - `inst-collect-number-readings`
8. [ ] - `p1` - **IF** exactly one distinct value is read for a currency field, there are multiple input locales, and any of them recognizes a marker from a successful reading as another currency's standard or narrow symbol - `inst-if-foreign-marker`
   1. [ ] - `p1` - **RETURN** invalid, even when that locale's separators would not read the amount - `inst-return-foreign-marker`
9. [ ] - `p1` - **IF** the set holds exactly one value - `inst-if-one-number-reading`
   1. [ ] - `p1` - **RETURN** valid with that value - `inst-return-number-reading`
10. [ ] - `p1` - **RETURN** invalid - `inst-return-number-invalid`

### Lenient Reading Under One Locale

- [ ] `p1` - **ID**: `cpt-frontx-locale-algo-numbers-lenient-reading`

**Input**: One input locale's number formatter and the normalized text

**Output**: The ASCII decimal or infinity strings the text can mean under that locale

**Steps**:
1. [ ] - `p1` - Obtain number patterns and affix data from the formatter’s parts, deriving them on a cache miss where applicable. Include `"Infinity"` or `"-Infinity"` when the localized formatter output matches and any currency marker is accepted - `inst-derive-number-grammar`
2. [ ] - `p1` - Accept an optional currency or percent marker before or after the amount, touching it or separated by a space; a sign may sit before the body or immediately after a leading marker - `inst-accept-marker-position`
3. [ ] - `p1` - Accept as a currency marker the field currency's ISO code in any ASCII letter case, its localized name, or its standard symbol; accept another symbol form, narrow symbols included, only when no other currency of the locale uses that text as its standard or narrow symbol - `inst-accept-currency-marker`
4. [ ] - `p1` - **IF** a marker identifies a currency other than the field's - `inst-if-other-currency`
   1. [ ] - `p1` - **RETURN** no reading - `inst-return-other-currency`
5. [ ] - `p1` - **IF** the marker sits where the formatter writes it - `inst-if-native-marker`
   1. [ ] - `p1` - Read the body with the locale's currency separators - `inst-read-currency-separators`
6. [ ] - `p1` - **ELSE IF** the marker is relocated - `inst-if-relocated-marker`
   1. [ ] - `p1` - Read the body with both the currency and the plain decimal separators, keeping every reading - `inst-read-both-separators`
7. [ ] - `p1` - **ELSE** the amount is unmarked - `inst-if-unmarked`
   1. [ ] - `p1` - Read the body with the plain decimal separators; keep a currency-pattern reading only when it agrees - `inst-read-plain-separators`
8. [ ] - `p1` - Read the body: a leading `+`, hyphen-minus or Unicode minus, leading integer zeros, grouping separators only at the locale's group positions or none at all, any number of fraction digits after the locale's decimal separator, native or ASCII digits, and parentheses as a negative sign in locales that use accounting parentheses; a straight apostrophe stands for the Swiss right apostrophe - `inst-read-number-body`
9. [ ] - `p1` - Convert each finite reading to a normalized ASCII decimal string without rounding, removing redundant leading integer zeros and trailing fractional zeros. A distinct negative-zero display reads as `"-0"`, and identical zero displays read as `"0"` - `inst-to-decimal-string`
10. [ ] - `p1` - **IF** the style is percent - `inst-if-percent`
    1. [ ] - `p1` - For finite readings, shift the decimal point two places left, whether or not the percent sign was typed - `inst-percent-fraction`
11. [ ] - `p1` - **RETURN** the readings - `inst-return-lenient-readings`

### Strict Reading

- [ ] `p1` - **ID**: `cpt-frontx-locale-algo-numbers-strict-reading`

**Input**: The first resolved locale's number formatter and the normalized text

**Output**: Valid with a normalized ASCII decimal string, `"Infinity"` or `"-Infinity"`, or invalid

**Steps**:
1. [ ] - `p1` - Collect styled readings using the formatter's digits (native or ASCII), signs, literals, marker form, placement and spacing. Include matching localized infinity output. Ignore input locales - `inst-strict-grammar`
2. [ ] - `p1` - **IF** there is no styled reading and the style is currency or percent - `inst-if-strict-unmarked`
   1. [ ] - `p1` - Require the locale's plain number format, including its infinity output and bidi marks, and reject a currency amount the currency pattern reads differently - `inst-strict-unmarked`
3. [ ] - `p1` - **IF** exactly one value is read - `inst-if-strict-one`
   1. [ ] - `p1` - **RETURN** valid with the numeric string, as a fraction for finite percent values - `inst-return-strict-number`
4. [ ] - `p1` - **RETURN** invalid - `inst-return-strict-invalid`

## 4. States (CDSL)

### Number Parse Attempt State Machine

- [ ] `p2` - **ID**: `cpt-frontx-locale-state-numbers-parse-attempt`

**States**: RECEIVED, EMPTY, READ, VALID, INVALID

**Initial State**: RECEIVED

**Transitions**:
1. [ ] - `p1` - **FROM** RECEIVED **TO** EMPTY **WHEN** nothing remains after nonbreaking spaces are replaced and surrounding whitespace is trimmed - `inst-st-received-empty`
2. [ ] - `p1` - **FROM** RECEIVED **TO** READ **WHEN** the text is collected into the set of numeric readings, strict or lenient - `inst-st-received-read`
3. [ ] - `p1` - **FROM** READ **TO** VALID **WHEN** the set holds exactly one value and no marker names another currency - `inst-st-read-valid`
4. [ ] - `p1` - **FROM** READ **TO** INVALID **WHEN** the set is empty, holds more than one value, or a marker names another currency - `inst-st-read-invalid`

## 5. Definitions of Done

### Number Formatting

- [ ] `p1` - **ID**: `cpt-frontx-locale-dod-numbers-format`

The system **MUST** format numbers, bigints and decimal strings with the package’s recognized `Intl` number option keys as text or typed parts through the shared cached formatter, which it **MUST** also expose, and **MUST** pass decimal strings to `Intl` unchanged.

**Implements**:
- `cpt-frontx-locale-flow-numbers-format`

**Constraints**: `cpt-frontx-locale-constraint-standalone-boundary`

**Touches**:
- Entities: `Numeric value`

### File Sizes

- [ ] `p2` - **ID**: `cpt-frontx-locale-dod-numbers-file-size`

The system **MUST** scale byte counts by 1000 by default or 1024 on request through bytes to petabytes, **MUST** throw `RangeError` for any other base, and **MUST** promote to the next unit when one exists and `toFixed` at the resolved maximum fraction digits rounds the magnitude to the base. The display formatter can round to the base even when this check leaves the unit unchanged.

**Implements**:
- `cpt-frontx-locale-algo-numbers-file-size`

**Touches**:
- Entities: `Numeric value`

### Parsed Number Values

- [ ] `p1` - **ID**: `cpt-frontx-locale-dod-numbers-parse`

The system **MUST** return empty for blank text, valid with a normalized ASCII decimal string for a finite reading or `"Infinity"` or `"-Infinity"` for an infinity reading when the text has exactly one reading across the input locales, and invalid otherwise; **MUST** preserve the exact numeric value without rounding; **MUST** return finite percents as fractions; **MUST** refuse a marker naming another currency; **MUST** use the first resolved formatter's grammar in strict mode, with an unmarked localized number fallback for currency and percent when there is no styled reading; and **MUST** throw `RangeError` for nonstandard notation or a sign display of `never`.

**Implements**:
- `cpt-frontx-locale-flow-numbers-parse`
- `cpt-frontx-locale-algo-numbers-parse`
- `cpt-frontx-locale-algo-numbers-lenient-reading`
- `cpt-frontx-locale-algo-numbers-strict-reading`
- `cpt-frontx-locale-state-numbers-parse-attempt`

**Touches**:
- Entities: `Numeric value`, `Parse result`

### Number Round Trip

- [ ] `p1` - **ID**: `cpt-frontx-locale-dod-numbers-round-trip`

The system **MUST** parse the number formatter's output back to the displayed value when the parser supports the options and the output has exactly one reading. The parser requires standard notation and a sign display other than `never`.

**Implements**:
- `cpt-frontx-locale-algo-numbers-lenient-reading`
- `cpt-frontx-locale-algo-numbers-strict-reading`

**Touches**:
- Entities: `Numeric value`, `Parse result`

## 6. Acceptance Criteria

- [ ] Formatting the decimal string `"12345678901234567890.12"` with the currency style keeps every digit.
- [ ] With `style: 'percent'` in `en-US`, `0.12` formats as `12%`, and both `12%` and unmarked `12` parse in strict mode to `"0.12"`.
- [ ] `999999` bytes with the default base and one maximum fraction digit formats as 1 MB; with the default fraction digits it formats as 999.999 kB. In `en`, `999.9999995` bytes at six maximum fraction digits formats as `1,000 byte`.
- [ ] `1.234` with input locales German and US English together is invalid.
- [ ] A USD field reads `$12` in `en-US` and an AUD field reads it in `en-AU`; in `es-MX`, where `$` is the peso's standard symbol, a USD field refuses `$12`.
- [ ] In `en-DE`, `€1,234` reads as 1234 and `1,234 €` is invalid.
- [ ] In strict mode, an `en-US` USD field reads unmarked `1,234.50` as `1234.5` and refuses a conflicting currency interpretation. With the default input locales, lenient parsing of text that strict parsing reads returns that same value or invalid.
- [ ] A locale sweep checks that currency output with one reading and parser-supported options parses back to its displayed value.
