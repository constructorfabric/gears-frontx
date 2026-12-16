# @gears-frontx/locale

Framework-agnostic locale utilities built on Intl and Unicode CLDR 48.

Functions that use a locale take it first. Pass a BCP 47 locale tag, an `Intl.Locale`, or a list
of either in preference order. `formatPersonName` and `getWeekInfo` use the first supported locale.
`getDirection` and `getMeasurementSystem` also accept a single tag directly and use the first
supplied tag when the runtime supports none in the list. These functions preserve the selected
tag’s Unicode extensions. An empty locale list or `undefined` uses the runtime's default locale. Malformed tags, including tags with underscores
such as `en_US`, throw `RangeError`. Option and result types, such as `ParseNumberResult` and
`CalendarDateFormatOptions`, are exported from the same entry point as the function that uses them.
The declarations support TypeScript 5.4.2 with the ES2023 and DOM libraries.

Cached `Intl` formatters are shared across equivalent requests and frozen.

## Parsing formatted values

Parsing defaults to `mode: 'lenient'`. Each supported locale in
`inputLocales` reads the whole input independently. Omitting `inputLocales` uses the
supported locales from the first argument, with the runtime locale as a fallback.
An explicit empty or unsupported list supplies no localized grammars. Readings across
locales and ISO forms must agree. With `inputLocales: ['de', 'en-US']`, `03/04/2026` is invalid.

Use `mode: 'strict'` to read the first resolved locale's formatter output and the ISO
forms listed below. Pass the formatter's options. Strict mode ignores `inputLocales`,
trims surrounding whitespace, accepts ordinary spaces for nonbreaking spaces and
accepts native or ASCII digits. Literal punctuation, case and bidi marks follow the
formatter. Number input uses the rules in the number section.

The parser returns `state: 'valid'` with a `value` when it recognizes the text,
`state: 'empty'` for blank input, and `state: 'invalid'` otherwise.

## Sorting, plurals, lists, and locale information

Import these functions from `@gears-frontx/locale`.

- `getStringComparator` returns a comparator for locale-aware string sorting.
- `getPlural` returns the plural category of a number.
- `formatList` joins strings according to the locale's list conventions.
- `getDisplayName` looks up the localized name of a code, such as a language or region.
- `getDirection` returns `'ltr'` or `'rtl'` for the locale's script.
- `getMeasurementSystem` returns `'metric'`, `'ussystem'`, or `'uksystem'` for the locale's
  region. Pass `{ category: 'temperature' }` to use the CLDR temperature entry where one exists.
  A valid Unicode `ms` override takes precedence over `rg` and applies to both categories.
  A valid `rg` value is a known territory followed by `zzzz` or a known subdivision code.
  Invalid whole values are ignored. The function ignores `mu`, which specifies a unit. Callers handle unit selection and conversion.

## Numbers

Import number utilities from `@gears-frontx/locale/number`. `formatNumber` and
`formatNumberToParts` accept numbers, bigints, and numeric strings. Decimal strings reach `Intl` without conversion to `Number`.
Formatter options control display rounding. Use
`getNumberFormat` to reuse an `Intl.NumberFormat` instance.

`parseNumber` takes `Intl.NumberFormatOptions` with `notation` and `compactDisplay`
omitted. It throws `RangeError` for nonstandard notation or `signDisplay: 'never'`.
The number formatters support both options.

`parseNumber` accepts grouped and ungrouped output for any `useGrouping` setting. Grouping
separators and their positions must match the locale. The parser accepts more or fewer
fraction digits than the format options specify and preserves the typed value without
rounding it, including in strict mode with more than 100 fraction digits. Use the locale's decimal separator.

Lenient mode reads each locale in `inputLocales` independently and requires all readings
to agree. For example, `1.234` is invalid under German and US English together.
A leading `+`, ASCII hyphen-minus or Unicode minus sign can precede a numeric body.
Leading integer zeros are accepted. A sign may also immediately follow a currency or percent
marker before the amount, as in `USD-12`. Swiss grouping with a right apostrophe also accepts a straight apostrophe.

Currency and percent markers are optional. In lenient mode they can precede or follow
the amount, touching it or separated by a space. Use the field currency's ISO code in
any ASCII letter case, a localized currency name, or the locale's standard symbol for
the field currency. Set `currencyDisplay: 'narrowSymbol'` to accept the field currency's narrow
symbol even when another currency uses it. For example, a CAD field in English reads `$12` as 12
with this option and rejects it with the default display. Other alternate symbols are accepted
only when no other currency in the locale uses them as standard or narrow symbols.
With multiple input locales, each locale can veto a foreign marker even if it cannot read the
amount. The opt-in exempts a marker in locales where it is the field currency's narrow symbol.
Foreign ISO codes still cause refusal. Use an ISO code when two
currencies share a name in a locale. Currency codes are discovered on first use from
CLDR data and the runtime when `Intl.supportedValuesOf('currency')` is available.

Within each input locale, a marker with the formatter's native affixes uses currency separators. For
example, en-DE reads `€1,234` as 1234. A relocated marker allows both currency and
plain decimal separators, so `1,234 €` is invalid in en-DE. An unmarked amount
requires a plain decimal reading. A strict plain decimal reading is preserved when
the native currency pattern gives no conflicting value. Otherwise, competing
readings must agree. Parentheses indicate a negative amount in locales that use
accounting parentheses.

Strict mode ignores `inputLocales` and uses the first resolved formatter's digits
(native or ASCII), signs, literals, marker form, placement and spacing. Both modes
trim surrounding whitespace and accept ordinary spaces for nonbreaking spaces. In
strict mode an omitted currency or percent marker requires the locale's plain decimal
format, including its bidi marks. An unmarked currency amount is invalid if the
currency pattern reads it differently. In both modes, percent input returns a fraction
with or without the sign, so US English `12.5%` and `12.5` both yield `"0.125"`.

A finite parsed value is a plain decimal string with ASCII digits. Localized infinity
parses as `"Infinity"` or `"-Infinity"`. Pass these strings directly to `formatNumber`. A distinct negative zero display parses as `"-0"`. When the formatter
prints positive and negative zero identically, the parsed value is `"0"`.

Percent values are fractions. With `style: 'percent'` and locale `en-US`, formatting
`0.12` produces `12%` and parsing `12%` returns `"0.12"`.

`toAsciiDigits` converts Unicode decimal digits to ASCII and preserves other characters.

`formatFileSize` scales bytes with a divisor of 1000 by default. Set `base: 1024` to use
a divisor of 1024 with the same Intl byte unit labels. Units range from bytes to petabytes.
When another unit is available, the size advances if `toFixed` at the resolved maximum
fraction digits rounds the scaled magnitude to the base. For example, `999999` bytes
with `maximumFractionDigits: 1` displays as `1 MB`. Intl can also display the base
while retaining the current unit. For example, `formatFileSize('en', 999999.99995, { maximumFractionDigits: 7 })`
returns `1,000 kB`.
Use `unitDisplay`, `minimumFractionDigits`, and `maximumFractionDigits` to control the output.

## Calendar dates

Import date and time functions from `@gears-frontx/locale/date`.

`calendarDate` validates a Gregorian date written as `YYYY-MM-DD`. Use
`calendarDateFromParts` with a year, a 1-based month, and a day.

`formatCalendarDate` anchors the value in UTC and formats it with the requested calendar,
or the locale's calendar by default. `formatDate`, `formatDateToParts`, and `formatDateRange`
take `Date` objects or epoch milliseconds and use `Intl.DateTimeFormat` options. Use
`getDateTimeFormat` to obtain a frozen, cached formatter. Requests that inherit the runtime's
default locale or time zone use cache entries scoped to those defaults. In browsers without
Temporal, requests with a supported locale detect a default time zone change on the next call
when a sampled offset changes. When the sampled offsets match, the package rechecks the zone ID
at most once per second. Between checks, newly created formatters use the last detected time zone.

Lenient `parseCalendarDate` accepts unpadded ISO dates such as `2026-3-5`, locale numeric
orders, and case-insensitive month names and abbreviations. The abbreviation dot is optional.
When a label names multiple months or can be both a month and a weekday, the parser
considers each role allowed by a complete reading. A weekday-bearing layout supplies
its own field order. The parser also considers the date body with the weekday
removed, including an ISO reading. Every compatible reading must resolve to the
same date. If an input language reads the date body but its weekday rules out
every reading in that language, the result is invalid.
The lenient parser can read unambiguous Gregorian displays with field widths or styles
different from the selected formatter. Dates may include an ordinal day, extra whitespace,
and trailing punctuation. Periods, slashes, and hyphens are interchangeable between numeric
date fields.
English input locales also accept `Sept`, `Tues`, `Weds`, `Thur`, and `Thurs`
case-insensitively with an optional dot. English ordinal suffixes apply to day numbers
and must agree with the day, as in `March 21st`. Native and ASCII digits,
including mixtures of the two, read the same way within each input locale.
The parser checks weekdays even when the locale writes them next to the date without
a space. A narrow weekday label can denote more than one day. Gregorian date styles
can include the locale’s era marker. Lenient parsing also reads explicit Gregorian
era layouts across field widths. When a layout omits the year, the reference supplies
it and must agree with the era. Localized date input requires a Gregorian or ISO calendar.
A matching non-Gregorian input grammar makes the text invalid, even if it also has an ISO reading.

Pass a `reference` to complete missing fields. With an August 2026 reference,
`5` means August 5 and US `3/5` means March 5, 2026. A partial date without a reference
or a completion such as February 29, 2026 is invalid. In lenient mode, a matching
partial layout without a reference makes the text invalid even if another layout
supplies a complete date. The parser never reads the clock.

With `twoDigitYearStart`, both modes resolve two-digit years in the inclusive range
`twoDigitYearStart` through `twoDigitYearStart + 99`. Otherwise, lenient mode chooses
the century that places the written month and day nearest to `reference`, or to
`2000-01-01` when `reference` is omitted. Ties choose the later century. The resulting
date must exist and agree with any weekday in the input. Lenient mode also resolves two
digits typed into a four-digit-year format. Century resolution in lenient mode requires
exactly two written digits. Four or more digits are literal, including `0050`. Numeric dates
with a one- or three-digit year are invalid in lenient mode. Displays with a named month
or an era can carry these years literally, as in `March 5, 1 BC`.

Strict `parseCalendarDate` accepts the matching Gregorian `formatCalendarDate` output, with
optional zero padding for numeric months and days. Without a year window, it chooses the real
date nearest to the reference date that reproduces the written fields, including any weekday.
Ties choose the later date. Pass a reference date to supply any date fields the format omits.

For editable localized dates, pass `calendar: 'gregory'` and either `dateStyle: 'short'`
or explicit `year`, `month`, and `day` fields, each set to `'numeric'` or `'2-digit'`.
Leave `era` and `weekday` unset. With these options, `formatCalendarDate` checks that
both strict and lenient parsing recover the original date without a reference. If either
mode fails that check, it tries `YYYY-MM-DD`. If either mode also fails with ISO, it returns
`+00YYYY-MM-DD`. For example, a short format with a two-digit year can preserve
localized output for `1985-03-15`, while `2085-03-15` requires an ISO form.

```ts
import { calendarDate, formatCalendarDate, parseCalendarDate } from '@gears-frontx/locale/date';

const locale = 'en-GB';
const date = calendarDate('2026-03-15');
const options = {
  calendar: 'gregory',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
} as const;
const text = formatCalendarDate(locale, date, options);

const result = parseCalendarDate(locale, text, options);
if (result.state === 'valid') {
  console.log(result.value); // '2026-03-15'
}
```

The parser also accepts `YYYY-MM-DD` and `+00YYYY-MM-DD`. A conflicting localized reading
makes the unprefixed form invalid. The expanded form selects the ISO reading directly.

`getWeekInfo` returns the first day of the week and the weekend days as integers from
1 (Monday) to 7 (Sunday). The `rg` Unicode extension can select another region's week
conventions. The `fw` extension can set the first day independently. When the package
uses its week-info fallback, `rg` must be a known two-letter territory followed by
`zzzz`, and `fw` must be one weekday code from `mon` through `sun`. Invalid whole
values are ignored.

## Local times

`localTime` validates a 24-hour `HH:mm` string with optional seconds and up to three
fractional digits. It discards seconds and fractional digits in the returned time. Use
`localTimeFromMinutes` and `minutesFromLocalTime` to convert between that value and whole
minutes since midnight.

Lenient `parseLocalTime` reads 24-hour `H:mm`, optionally followed by `:00` and an
all-zero fraction. Day-period words allow relaxed spacing, case and dots, including
hour-only forms such as `9 p.m.`. Flexible day periods must describe the actual
minute. For example, `12:00 noon` is valid in English and `12:30 noon` is invalid.
With an h11 clock, `0:30 PM` is 12:30. With h24, `24:30` is 00:30.

Strict `parseLocalTime` accepts the matching `formatLocalTime` output, with optional zero padding
for hours and minutes. Localized text includes a day period when the selected format
writes one. The parser also accepts 24-hour `HH:mm` and `HH:mm:00`. Text with non-zero
seconds or fractional seconds, localized or ISO, is `invalid`, because the returned value
has minute precision and would drop them.

`parseLocalTime` requires the selected format to include both an hour and a minute.
It throws `RangeError` if either field is missing, including for blank or ISO input.
`formatLocalTime` supports hour-only display.

## Relative time and durations

`formatRelativeTime` formats a number in a unit you choose. `formatRelative` takes an
instant and compares it with `now`, which defaults to the current time. Without an explicit
unit, it selects the largest unit with a magnitude of at least one, then truncates toward
zero. The calculation uses elapsed time with fixed 365-day years, 90-day quarters, 30-day months,
and 7-day weeks.

`formatDuration` takes a duration record such as `{ hours: 1, minutes: 30 }`. Set
`smallestUnit` or `largestUnit` to round or balance the duration. Explicit unit bounds range
from `day` through `millisecond`. Balancing with no smallest unit preserves precision through
nanoseconds. Rounding uses a fixed 24-hour day and defaults to `halfExpand`. Rounding and
balancing require at least one unit bound and throw `RangeError` for nonzero years, months, or weeks.
Balancing also throws `RangeError` if a resulting unit count falls outside the safe integer range.

## Person names

Import `formatPersonName` and `PersonName` from `@gears-frontx/locale/name`. Pass the
name's fields as structured data. Use `given2` for secondary given names and
`informal.given` for an alternate given name used in informal patterns. When the source
provides a surname prefix separately, pass it in `surnamePrefix` and the rest of the
surname in `surnameCore`.

The first argument selects the display locale. Use `nameLocale` for the locale of the
name itself. The formatter uses it when determining name order and how to space the
formatted name. Set `preferredOrder` on the name to record the person's preference.
The `order` option overrides that preference for a particular display.

Choose `usage: 'referring'` for a name shown in a list or text about someone,
`usage: 'addressing'` for a greeting, or `usage: 'monogram'` for a compact label.
Use `length` and `formality` to select a pattern for the available space and context.
Patterns come from [CLDR person name data](https://www.unicode.org/reports/tr35/tr35-78/tr35-personNames.html).
