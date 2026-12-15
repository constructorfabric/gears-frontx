---
description: Feature specification of the locale package's dates-and-times entry point — instants, calendar dates and local times with their parsing, relative time, durations and week conventions.
---

# Feature: Dates And Times

- [x] `p1` - **ID**: `cpt-frontx-locale-featstatus-dates-times`

<!-- toc -->

- [1. Feature Context](#1-feature-context)
  - [1.1 Overview](#11-overview)
  - [1.2 Purpose](#12-purpose)
  - [1.3 Actors](#13-actors)
  - [1.4 References](#14-references)
- [2. Actor Flows (CDSL)](#2-actor-flows-cdsl)
  - [Edit A Calendar Date](#edit-a-calendar-date)
  - [Show An Instant, A Duration Or A Relative Time](#show-an-instant-a-duration-or-a-relative-time)
- [3. Processes / Business Logic (CDSL)](#3-processes--business-logic-cdsl)
  - [Calendar-Date Validation](#calendar-date-validation)
  - [Calendar-Date Formatting](#calendar-date-formatting)
  - [Calendar-Date Parsing](#calendar-date-parsing)
  - [Lenient Date Reading](#lenient-date-reading)
  - [Two-Digit Year Resolution](#two-digit-year-resolution)
  - [Local Time Values And Formatting](#local-time-values-and-formatting)
  - [Local Time Parsing](#local-time-parsing)
  - [Relative Time](#relative-time)
  - [Duration Formatting](#duration-formatting)
  - [Week Info](#week-info)
- [4. States (CDSL)](#4-states-cdsl)
  - [Calendar-Date Parse Attempt State Machine](#calendar-date-parse-attempt-state-machine)
- [5. Definitions of Done](#5-definitions-of-done)
  - [Instant Formatting](#instant-formatting)
  - [Calendar Dates](#calendar-dates)
  - [Local Times](#local-times)
  - [Relative Time And Durations](#relative-time-and-durations)
  - [Week Conventions](#week-conventions)
- [6. Acceptance Criteria](#6-acceptance-criteria)

<!-- /toc -->

## 1. Feature Context

The feature-entry identifier the kit's template places here is deliberately absent. That identifier kind is owned by a DECOMPOSITION, and a layer member owns no DECOMPOSITION, so declaring one here would be a reference with no definition. `cpt-frontx-locale-featstatus-dates-times` above carries this feature's identity instead.

### 1.1 Overview

Covers the `./date` entry point: formatting instants, their parts and ranges; the calendar-date and local-time values with their validation, formatting and parsing; relative time; durations with rounding and balancing; and week info. It also exposes the shared date-time formatter.

### 1.2 Purpose

Realizes the date and time requirements and the parsing policy for dates and times. Calendar dates and local times are plain values so a day or a time of day never passes through a time zone, and their parsers read what the runtime's formatter writes, never consult the clock, and refuse text with more than one reading.

**Requirements**: `cpt-frontx-locale-fr-instant-formatting`, `cpt-frontx-locale-fr-calendar-date`, `cpt-frontx-locale-fr-calendar-date-parsing`, `cpt-frontx-locale-fr-local-time`, `cpt-frontx-locale-fr-relative-time`, `cpt-frontx-locale-fr-duration`, `cpt-frontx-locale-fr-week-info`, `cpt-frontx-locale-fr-one-reading`, `cpt-frontx-locale-fr-round-trip`

**Principles**: `cpt-frontx-locale-principle-read-what-is-written`, `cpt-frontx-locale-principle-caller-owns-locale`, `cpt-frontx-locale-principle-runtime-first`

**Components**: `cpt-frontx-locale-component-dates-times`, `cpt-frontx-locale-component-shared-internals`, `cpt-frontx-locale-component-cldr-data`

### 1.3 Actors

| Actor | Role in Feature |
|-------|-----------------|
| `cpt-frontx-locale-actor-application-developer` | Formats dates, times and durations, parses typed dates and times, and reads week conventions |
| `cpt-frontx-locale-actor-end-user` | Reads dates and times and types them in their own conventions |
| `cpt-frontx-locale-actor-runtime-intl` | Produces formatted dates, times, relative time and, where present, durations, week info and the parts each grammar is derived from |
| `cpt-frontx-locale-actor-cldr-release` | Source of the generated week, territory and duration-separator tables |

### 1.4 References

- **PRD**: [PRD.md](../../PRD.md)
- **Design**: [DESIGN.md](../../DESIGN.md)
- **Dependencies**: The locale-facts feature, for locale canonicalization and resolution, input-locale resolution and the formatter cache (`cpt-frontx-locale-algo-locale-facts-cached-formatter`, `cpt-frontx-locale-algo-locale-facts-resolve-locale`, `cpt-frontx-locale-algo-locale-facts-input-locales`).

## 2. Actor Flows (CDSL)

**Use cases**: `cpt-frontx-locale-usecase-display-value`, `cpt-frontx-locale-usecase-read-typed-value`

### Edit A Calendar Date

- [x] `p1` - **ID**: `cpt-frontx-locale-flow-dates-times-edit-date`

**Actor**: `cpt-frontx-locale-actor-end-user`

**Realizes**: `cpt-frontx-locale-seq-lenient-parse`

**Success Scenarios**:
- An editable date field shows a stored calendar date in the user's short numeric format; the user retypes it as `March 5, 2026` and the application stores `2026-03-05`.
- With a reference date in August 2026, the user types `3/5` in US English and the application stores `2026-03-05`.

**Error Scenarios**:
- The text is blank: empty.
- The input locales read the text as different days, such as `03/04/2026` under German and US English: invalid.
- The text names a partial date and no reference date was given: invalid.
- A weekday in the text contradicts the date: invalid.

**Steps**:
1. [x] - `p1` - Format the stored calendar date for the field with Gregorian numeric options (`cpt-frontx-locale-algo-dates-times-format-calendar-date`) - `inst-show-date`
2. [x] - `p1` - Read the edited text with the selected calendar-date options and the optional input locales, reference date and two-digit-year window (`cpt-frontx-locale-algo-dates-times-parse-calendar-date`) - `inst-run-parse-date`
3. [x] - `p1` - **RETURN** the canonical `YYYY-MM-DD` date for a valid reading - `inst-return-date-valid`
4. [x] - `p1` - **RETURN** empty for blank input or invalid for an unsuccessful reading - `inst-return-date-not-valid`

### Show An Instant, A Duration Or A Relative Time

- [x] `p2` - **ID**: `cpt-frontx-locale-flow-dates-times-show`

**Actor**: `cpt-frontx-locale-actor-application-developer`

**Realizes**: `cpt-frontx-locale-seq-format-value`

**Success Scenarios**:
- Developer shows a timestamp in the user's time zone, a meeting's start and end as one range, "3 days ago", or a duration of 90 minutes as "1 hr, 30 min".

**Error Scenarios**:
- Malformed locale or invalid `Intl` options: `Intl`'s error propagates.
- Invalid duration record or rounding options: `TypeError` or `RangeError` (`cpt-frontx-locale-algo-dates-times-duration`).

**Steps**:
1. [x] - `p1` - For an instant, return localized text or typed parts from the cached date-time formatter in the requested time zone or the runtime's. For a range, return localized range text from the same formatter - `inst-format-instant`
2. [x] - `p1` - For relative time, return the localized text for the quantity supplied or calculated from the instant (`cpt-frontx-locale-algo-dates-times-relative`) - `inst-format-relative`
3. [x] - `p1` - For a duration, return localized text for the supplied or balanced duration (`cpt-frontx-locale-algo-dates-times-duration`) - `inst-format-duration`

## 3. Processes / Business Logic (CDSL)

### Calendar-Date Validation

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-dates-times-calendar-date`

**Input**: `YYYY-MM-DD` text, or a year, a 1-based month and a day

**Output**: A validated calendar date

**Steps**:
1. [x] - `p1` - **IF** the text is not a four-digit year with zero-padded month and day, or the fields do not name a real Gregorian date with a year from 0 to 9999 - `inst-if-invalid-date`
   1. [x] - `p1` - Throw `RangeError` - `inst-throw-invalid-date`
2. [x] - `p1` - **RETURN** the date as `YYYY-MM-DD` - `inst-return-calendar-date`

### Calendar-Date Formatting

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-dates-times-format-calendar-date`

**Input**: A locale argument, a calendar date, and calendar, date-style or date-field options

**Output**: Localized date text

**Steps**:
1. [x] - `p1` - Validate the date and anchor its year, month and day in UTC - `inst-anchor-utc`
2. [x] - `p1` - Format the anchor with the cached date-time formatter for the options and the UTC time zone, in the requested calendar or the locale's - `inst-format-anchor`
3. [x] - `p1` - **IF** the options explicitly set `calendar: 'gregory'` and select either the short date style or year, month and day fields each set to `numeric` or `2-digit`, with neither era nor weekday specified - `inst-if-editable-format`
   1. [x] - `p1` - **IF** strict or lenient parsing of the text, without a reference date, does not return the same date - `inst-if-not-round-trip`
      1. [x] - `p1` - **RETURN** `YYYY-MM-DD` when both modes read it back as the same date, otherwise `+00YYYY-MM-DD` - `inst-return-iso-fallback`
4. [x] - `p1` - **RETURN** the localized text - `inst-return-formatted-date`

### Calendar-Date Parsing

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-dates-times-parse-calendar-date`

**Input**: A locale argument, text, date options, and optionally a mode, input locales, a reference date and a two-digit-year window start

**Output**: Valid with `YYYY-MM-DD`, empty, or invalid

**Steps**:
1. [x] - `p1` - Resolve the configured calendar-date formatter before testing the input, so invalid locale tags or options fail even for empty or ISO text - `inst-parse-date-formatter`
2. [x] - `p1` - Trim surrounding whitespace - `inst-trim-date`
3. [x] - `p1` - **IF** nothing remains - `inst-if-date-blank`
   1. [x] - `p1` - **RETURN** empty - `inst-return-date-empty`
4. [x] - `p1` - **IF** the text is the expanded ISO form `+00YYYY-MM-DD` - `inst-if-expanded-iso`
   1. [x] - `p1` - **RETURN** valid with the date it names, or invalid when it names no real date - `inst-return-expanded-iso`
5. [x] - `p1` - **IF** the mode is strict - `inst-if-date-strict`
   1. [x] - `p1` - Collect the `YYYY-MM-DD` reading, if any, and the readings of the first resolved locale's calendar-date formatter output, with optional zero padding of numeric months and days. Check the input against the layout’s maximum length before matching. When the runtime writes a year alongside an era despite omitting the year from its resolved options, derive the layout from its text - `inst-strict-date-readings`
      1. [x] - `p1` - Build the configured grammar from sample field sequences, preserving literals and field order - `inst-compile-configured-grammar`
      2. [x] - `p1` - If an era formatter writes a year absent from its resolved options, identify the localized numeric fields, era and weekday in its output - `inst-identify-hidden-year-fields`
      3. [x] - `p1` - Preserve the text between those fields and use the recovered layout to read parts from later samples - `inst-recover-hidden-year-parts`
   2. [x] - `p1` - Complete fields the format omits from the reference date. Resolve short years using the configured window when supplied. Otherwise choose the real date nearest the reference, or 2000-01-01 without one, that reproduces the written fields, weekday included, preferring the later date on a tie - `inst-strict-date-nearest`
6. [x] - `p1` - **ELSE** read leniently (`cpt-frontx-locale-algo-dates-times-lenient-date`) - `inst-else-lenient-date`
   1. [x] - `p1` - **IF** the lenient reading fails outright - `inst-if-lenient-date-fails`
      1. [x] - `p1` - **RETURN** invalid - `inst-return-lenient-date-fails`
7. [x] - `p1` - **IF** the readings are not exactly one date - `inst-if-date-not-one`
   1. [x] - `p1` - **RETURN** invalid - `inst-return-date-ambiguous`
8. [x] - `p1` - **IF** the mode is lenient and a strict reading of the same text, ISO included, yields exactly one different date - `inst-if-date-contradicts-strict`
   1. [x] - `p1` - **RETURN** invalid - `inst-return-date-contradicts-strict`
9. [x] - `p1` - **RETURN** valid with the date - `inst-return-date`

### Lenient Date Reading

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-dates-times-lenient-date`

**Input**: The trimmed text, the input locales, the date options, and optionally a reference date and a two-digit-year window start

**Output**: The set of dates the text can mean, or failure

**Steps**:
1. [x] - `p1` - Normalize the text: collapse extra whitespace, drop trailing punctuation, and treat periods, slashes and hyphens between numeric fields as interchangeable - `inst-normalize-date`
2. [x] - `p1` - Read `YYYY-MM-DD` and unpadded ISO dates such as `2026-3-5` - `inst-read-iso-date`
3. [x] - `p1` - **FOR EACH** input locale - `inst-foreach-date-locale`
   1. [x] - `p1` - **IF** the locale's matching date grammar uses a calendar other than Gregorian or ISO - `inst-if-non-gregorian`
      1. [x] - `p1` - Fail, so the text is invalid even when it also has an ISO reading - `inst-fail-non-gregorian`
   2. [x] - `p1` - Obtain the locale's cached grammar when available. Derive numeric field orders, month names and abbreviations, weekday names and era markers from formatted parts across field widths and styles as needed - `inst-derive-date-grammar`
      1. [x] - `p1` - Sample locale formatting across date styles, field widths and combinations with weekdays and eras. Keep the date layouts whose requested fields are available - `inst-sample-date-layouts`
      2. [x] - `p1` - Collect localized month and weekday spellings across sample dates, preserving all the months or weekdays each spelling represents - `inst-collect-date-labels`
      3. [x] - `p1` - Derive whole-text patterns for the observed field order, literals and year width, with era markers distinguishing common-era dates from year zero - `inst-derive-date-patterns`
      4. [x] - `p1` - Collect extra spellings for English input locales. Add `Sept` for September, `Tues` for Tuesday, `Weds` for Wednesday, and `Thur` and `Thurs` for Thursday only when the spelling has no existing month or weekday reading - `inst-add-english-aliases`
   3. [x] - `p1` - Read the whole text: month names and abbreviations case-insensitively with an optional abbreviation dot, ordinal days whose English suffix agrees with the day, native and ASCII digits in any mixture, and a weekday written with or without a space, letting a weekday-bearing layout supply its own field order - `inst-read-local-date`
      1. [x] - `p1` - Retain the configured layout across the widths the locale supports, preserving its field set and rejecting candidates missing a requested field - `inst-retain-configured-layout`
      2. [x] - `p1` - Bound configured layout matching by the sampled layout and localized label lengths - `inst-bound-date-layout-matching`
   4. [x] - `p1` - Consider every role an ambiguous label allows in a complete reading — a label naming several months, or both a month and a weekday — and the date body with the weekday removed, ISO reading included - `inst-consider-roles`
      1. [x] - `p1` - Remove a recognized weekday from a matching layout without discarding the other date fields - `inst-isolate-weekday`
      2. [x] - `p1` - Let a weekday mismatch veto the input when no matching reading accounts for that token as a weekday or another date field - `inst-resolve-weekday-role`
   5. [x] - `p1` - **IF** the locale reads the date body but its weekday rules out every reading in that locale - `inst-if-weekday-rules-out`
      1. [x] - `p1` - Fail - `inst-fail-weekday`
   6. [x] - `p1` - **IF** a matching layout omits fields and no reference date was given - `inst-if-partial-no-reference`
      1. [x] - `p1` - Fail, even when another layout supplies a complete date - `inst-fail-partial`
   7. [x] - `p1` - Complete omitted fields from the reference date, which must agree with any era written - `inst-complete-from-reference`
   8. [x] - `p1` - For overlapping configured month/year and month/day layouts, reject conflicting projected dates even when the text gives a weekday - `inst-reject-projected-conflict`
4. [x] - `p1` - Resolve years (`cpt-frontx-locale-algo-dates-times-two-digit-year`) - `inst-resolve-years`
5. [x] - `p1` - Drop readings that name no real date or contradict a written weekday - `inst-drop-unreal`
6. [x] - `p1` - If at least one complete date is read, include competing literal readings of short years as evidence of ambiguity - `inst-include-literal-witnesses`
7. [x] - `p1` - Report success with the distinct collected dates - `inst-return-lenient-dates`

### Two-Digit Year Resolution

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-dates-times-two-digit-year`

**Input**: A written year, its digit count, the mode, the date fields and selected formatter grammar, and optionally a reference date and a window start

**Output**: A full year, or no reading

**Steps**:
1. [x] - `p1` - **IF** a window start is given and the parser reads the year as a two-digit year. Lenient mode considers two written digits even in a numeric year field. Strict mode requires two written digits in a formatter grammar with a two-digit year - `inst-if-window`
   1. [x] - `p1` - **RETURN** the year with the written suffix in the inclusive range from the window start to the window start plus 99 if it makes a real date. In strict mode, require the date to reproduce the input through the selected formatter grammar - `inst-return-window-year`
2. [x] - `p1` - **IF** the mode is lenient and exactly two digits are written, including two digits typed into a four-digit-year format - `inst-if-two-digits`
   1. [x] - `p1` - **RETURN** the century that places the written month and day nearest the reference date, or 2000-01-01 without one, preferring the later century on a tie - `inst-return-nearest-century`
3. [x] - `p1` - **RETURN** no reading for a one- or three-digit year in a lenient numeric date without an era or named month - `inst-return-odd-digits`
4. [x] - `p1` - **RETURN** an accepted literal year as written, including a full year in a numeric year field even when a window start is supplied. Apply the written era where present - `inst-return-literal-year`

### Local Time Values And Formatting

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-dates-times-local-time`

**Input**: `HH:mm` text with optional seconds and up to three fractional digits, or minutes since midnight; for display, a locale argument and time options

**Output**: A validated local time, its minute of day, or its localized text

**Steps**:
1. [x] - `p1` - **IF** the text is not a valid 24-hour time, or the minutes are not an integer from 0 to 1439 - `inst-if-invalid-time`
   1. [x] - `p1` - Throw `RangeError` - `inst-throw-invalid-time`
2. [x] - `p1` - Discard seconds and fractional digits, keeping `HH:mm` - `inst-discard-seconds`
3. [x] - `p1` - To display, place the time on the epoch day in UTC and format it with the cached time formatter in UTC, defaulting to a numeric hour and two-digit minute and following the locale's clock unless `hour12` or `hourCycle` is given - `inst-format-local-time`
4. [x] - `p1` - **RETURN** the time, its minute of day, or the localized text - `inst-return-local-time`

### Local Time Parsing

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-dates-times-parse-local-time`

**Input**: A locale argument, text, time options, and optionally a mode and input locales

**Output**: Valid with `HH:mm`, empty, or invalid

**Steps**:
1. [x] - `p1` - **IF** the selected format lacks an hour or a minute field - `inst-if-format-lacks-fields`
   1. [x] - `p1` - Throw `RangeError`, whatever the text, blank or ISO included - `inst-throw-format-fields`
2. [x] - `p1` - Trim surrounding whitespace - `inst-trim-time`
3. [x] - `p1` - **IF** nothing remains - `inst-if-time-blank`
   1. [x] - `p1` - **RETURN** empty - `inst-return-time-empty`
4. [x] - `p1` - Collect the 24-hour `HH:mm` or `HH:mm:00` reading, if any - `inst-read-iso-time`
5. [x] - `p1` - **IF** the mode is strict - `inst-if-time-strict`
   1. [x] - `p1` - Collect readings of the first resolved locale's formatter output, with optional zero padding of hours and minutes and a day period where the format writes one - `inst-strict-time-readings`
6. [x] - `p1` - **ELSE** - `inst-else-lenient-time`
   1. [x] - `p1` - Normalize whitespace, the spacing around colons and trailing punctuation, and collect a 24-hour `H:mm` reading with optional `:00` and an all-zero fraction - `inst-lenient-clock`
   2. [x] - `p1` - **FOR EACH** input locale, collect readings of its formatter output and of its clock with day-period words in relaxed spacing, case and dots, hour-only forms such as `9 p.m.` included; a flexible day period must describe the actual minute, an h11 `0:30 PM` is 12:30 and an h24 `24:30` is 00:30 - `inst-lenient-locale-time`
7. [x] - `p1` - **IF** the readings are exactly one minute of day - `inst-if-one-time`
   1. [x] - `p1` - **RETURN** valid with that time as `HH:mm` - `inst-return-time`
8. [x] - `p1` - **RETURN** invalid, including for text with non-zero seconds or fractions, which minute precision would drop - `inst-return-time-invalid`

### Relative Time

- [x] `p2` - **ID**: `cpt-frontx-locale-algo-dates-times-relative`

**Input**: A locale argument and either a quantity with a unit, or an instant with an optional comparison instant, unit and `Intl` relative-time options

**Output**: Localized relative time

**Steps**:
1. [x] - `p1` - For the quantity-and-unit entry point, **RETURN** the cached relative-time formatter's output for those arguments - `inst-return-quantity`
2. [x] - `p1` - Take the elapsed time from the comparison instant, the current time by default, to the instant - `inst-elapsed`
3. [x] - `p1` - Use the requested unit, singular or plural, or else the largest of year, quarter, month, week, day, hour, minute whose length the elapsed magnitude reaches, or else second, with fixed 365-day years, 90-day quarters, 30-day months and 7-day weeks - `inst-select-unit`
4. [x] - `p1` - **IF** the requested unit is not a relative-time unit - `inst-if-invalid-unit`
   1. [x] - `p1` - Throw `RangeError` - `inst-throw-invalid-unit`
5. [x] - `p1` - **RETURN** the elapsed time in that unit, truncated toward zero, formatted with the caller's style and numeric options - `inst-return-relative`

### Duration Formatting

- [x] `p2` - **ID**: `cpt-frontx-locale-algo-dates-times-duration`

**Input**: A locale argument, a duration record, and optional style, smallest unit, largest unit and rounding mode

**Output**: The localized duration

**Steps**:
1. [x] - `p1` - **IF** the record is not an object or supplies no recognized unit - `inst-if-no-units`
   1. [x] - `p1` - Throw `TypeError` - `inst-throw-no-units`
2. [x] - `p1` - **IF** a count is fractional, non-finite or out of range, or counts have mixed signs - `inst-if-bad-counts`
   1. [x] - `p1` - Throw `RangeError` - `inst-throw-bad-counts`
3. [x] - `p1` - **IF** a smallest unit, a largest unit or a rounding mode is given - `inst-if-rounding`
   1. [x] - `p1` - Throw `RangeError` when no unit bound is given, a bound lies outside day to millisecond (largest also accepts `auto`), the largest is smaller than the smallest, or years, months or weeks are nonzero - `inst-validate-rounding`
   2. [x] - `p1` - Round the total at the smallest unit with the rounding mode, half-expand by default and fixed 24-hour days, keeping nanosecond precision when no smallest unit is given, and balance it from the largest unit down - `inst-round-balance`
      1. [x] - `p1` - Convert the supported time fields to an integer nanosecond total and round to the selected increment. Apply the rounding mode to the sign, the remainder and any exact tie - `inst-round-integer-total`
   3. [x] - `p1` - Throw `RangeError` if a balanced field is outside the safe integer range - `inst-throw-unrepresentable-balance`
4. [x] - `p1` - **IF** the runtime has `Intl.DurationFormat` - `inst-if-native-duration`
   1. [x] - `p1` - **RETURN** the cached duration formatter's output in the style, short by default - `inst-return-native-duration`
5. [x] - `p1` - In the fallback, reject an invalid display style with `RangeError` - `inst-validate-fallback-style`
6. [x] - `p1` - Label nonzero units through the locale's unit formatting, stopping at days and using short labels for digital style - `inst-label-fallback-units`
7. [x] - `p1` - **IF** the style is digital - `inst-if-digital`
   1. [x] - `p1` - Append hours, two-digit minutes and two-digit seconds with any fraction in the locale's numbering system, using the generated locale time separator when available - `inst-append-digital-fallback`
8. [x] - `p1` - **RETURN** the parts joined by the locale's unit list pattern, or by CLDR's root unit separator where the locale has unit labels but no list pattern - `inst-return-unit-fallback`

### Week Info

- [x] `p1` - **ID**: `cpt-frontx-locale-algo-dates-times-week-info`

**Input**: A locale argument

**Output**: The first day of the week and the weekend days, 1 (Monday) to 7 (Sunday)

**Steps**:
1. [x] - `p1` - Resolve one locale and build an `Intl.Locale` from it - `inst-week-resolve`
2. [x] - `p1` - **IF** the runtime exposes the locale's week info - `inst-if-native-week`
   1. [x] - `p1` - **RETURN** its first day and a copy of its weekend days - `inst-return-native-week`
3. [x] - `p1` - In the fallback, accept `fw` only when its whole value is a weekday abbreviation and `rg` only when its whole value is a known two-letter territory followed by `zzzz` - `inst-week-overrides`
4. [x] - `p1` - **IF** the runtime exposes an older week-info property and no region override is requested - `inst-if-legacy-week`
   1. [x] - `p1` - **RETURN** that week info with the first-day override applied - `inst-return-legacy-week`
5. [x] - `p1` - **RETURN** the first day and weekend of the override region, the locale's likely region, or the world region, from the generated week tables, with the first-day override applied - `inst-return-table-week`

## 4. States (CDSL)

### Calendar-Date Parse Attempt State Machine

- [x] `p2` - **ID**: `cpt-frontx-locale-state-dates-times-date-parse-attempt`

**States**: RECEIVED, EMPTY, READ, VALID, INVALID

**Initial State**: RECEIVED

**Transitions**:
1. [x] - `p1` - **FROM** RECEIVED **TO** EMPTY **WHEN** nothing remains after surrounding whitespace is trimmed - `inst-st-date-received-empty`
2. [x] - `p1` - **FROM** RECEIVED **TO** VALID **WHEN** the text is the expanded ISO form of a real date - `inst-st-date-received-expanded`
3. [x] - `p1` - **FROM** RECEIVED **TO** READ **WHEN** the text is collected into the set of dates it can mean, strict or lenient - `inst-st-date-received-read`
4. [x] - `p1` - **FROM** RECEIVED **TO** INVALID **WHEN** a lenient reading fails outright — a non-Gregorian grammar, a weekday that rules out every reading in a locale, or a partial date without a reference date — or the expanded ISO form names no real date - `inst-st-date-received-invalid`
5. [x] - `p1` - **FROM** READ **TO** VALID **WHEN** the set holds exactly one date and, in lenient mode, no strict reading yields one different date - `inst-st-date-read-valid`
6. [x] - `p1` - **FROM** READ **TO** INVALID **WHEN** the set is empty, holds more than one date, or the lenient date contradicts the strict one - `inst-st-date-read-invalid`

## 5. Definitions of Done

### Instant Formatting

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-dates-times-instants`

The system **MUST** format instants, their typed parts and ranges through the shared cached date-time formatter, which it **MUST** also expose, in the requested time zone or the runtime's.

**Implements**:
- `cpt-frontx-locale-flow-dates-times-show`

**Touches**:
- Entities: `Instant`

### Calendar Dates

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-dates-times-calendar-dates`

The system **MUST** validate calendar dates, format them in UTC so no time zone moves the day, fall back to ISO forms for an explicitly Gregorian editable format eligible under `cpt-frontx-locale-algo-dates-times-format-calendar-date` whose output either parse mode fails to read as the original day, and parse localized and ISO text under the one-reading rule without reading the clock.

**Implements**:
- `cpt-frontx-locale-flow-dates-times-edit-date`
- `cpt-frontx-locale-algo-dates-times-calendar-date`
- `cpt-frontx-locale-algo-dates-times-format-calendar-date`
- `cpt-frontx-locale-algo-dates-times-parse-calendar-date`
- `cpt-frontx-locale-algo-dates-times-lenient-date`
- `cpt-frontx-locale-algo-dates-times-two-digit-year`
- `cpt-frontx-locale-state-dates-times-date-parse-attempt`

**Constraints**: `cpt-frontx-locale-constraint-gregorian-input`

**Touches**:
- Entities: `Calendar date`, `Parse result`

### Local Times

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-dates-times-local-times`

The system **MUST** validate local times at minute precision, convert them to and from minutes of the day, format them without a time zone, and parse localized and 24-hour text under the one-reading rule, refusing non-zero seconds.

**Implements**:
- `cpt-frontx-locale-algo-dates-times-local-time`
- `cpt-frontx-locale-algo-dates-times-parse-local-time`

**Touches**:
- Entities: `Local time`, `Parse result`

### Relative Time And Durations

- [x] `p2` - **ID**: `cpt-frontx-locale-dod-dates-times-relative-durations`

The system **MUST** format relative time from a quantity or from an instant with automatic unit selection, and **MUST** format durations natively or through the fallback, rounding and balancing them on request and throwing for invalid records, invalid options and balanced fields outside the safe integer range.

**Implements**:
- `cpt-frontx-locale-algo-dates-times-relative`
- `cpt-frontx-locale-algo-dates-times-duration`

**Constraints**: `cpt-frontx-locale-constraint-generated-data`

**Touches**:
- Entities: `Instant`, `Duration record`

### Week Conventions

- [x] `p1` - **ID**: `cpt-frontx-locale-dod-dates-times-week-info`

The system **MUST** report the first day of the week and the weekend days from the runtime where it can and from the generated week tables otherwise, honouring whole valid `fw` and `rg` overrides in the fallback.

**Implements**:
- `cpt-frontx-locale-algo-dates-times-week-info`

**Constraints**: `cpt-frontx-locale-constraint-generated-data`

**Touches**:
- Entities: `Week info`

## 6. Acceptance Criteria

- [x] `calendarDate('2026-02-29')` throws `RangeError`; `calendarDateFromParts(2026, 3, 15)` returns `2026-03-15`.
- [x] A calendar date formats as the same day under every runtime time zone.
- [x] In `en-GB` with explicit `calendar: 'gregory'`, two-digit day and month, and numeric year, `2026-03-15` formats as localized text that both modes parse back to the same day. In `en-US`, formatting `2050-03-05` with short style alone returns `3/5/50`. Adding explicit `calendar: 'gregory'` returns `2050-03-05`.
- [x] `03/04/2026` with input locales German and US English is invalid.
- [x] Lenient English input reads `wEdS. SEPT. 1st, 2027` as `2027-09-01` and rejects a conflicting weekday. The extra spellings apply only to lenient English grammars.
- [x] With an August 2026 reference date, `5` reads as 2026-08-05 and US `3/5` as 2026-03-05; without a reference, both are invalid.
- [x] `12:00 noon` is valid in English and `12:30 noon` is invalid; `9 p.m.` reads as 21:00; `13:05:30` is invalid.
- [x] `formatRelative` with no unit reports 36 hours ago in days, truncated toward zero.
- [x] `{ minutes: 90 }` with largest unit hour formats as one hour and thirty minutes; rounding with nonzero months or balancing to an unsafe integer throws `RangeError`.
- [x] Duration formatting, week info and the `fw` override give the same kind of result on a runtime without `Intl.DurationFormat` or native week info.
- [x] The week-info fallback ignores `fw-mon-xxx` and `rg-irzzzz-extra`.
- [x] A locale sweep checks that both modes recover the original day from the tested short-style and numeric editable formats with explicit `calendar: 'gregory'`.
