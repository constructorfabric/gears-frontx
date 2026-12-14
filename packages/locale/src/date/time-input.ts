import { formatterDigits } from '../internal/format-pattern.js';
import type { InputGrammarOptions } from '../internal/locales.js';
import { resolveInputLocales } from '../internal/locales.js';
import type { DateInputPattern } from './date-input-pattern.js';
import { dateInputPattern } from './date-input-pattern.js';
import type { LocalTimeFormatOptions } from './format-local-time.js';
import { localTimeFormatter } from './format-local-time.js';
import { trimTrailingPunctuation } from './trim-punctuation.js';
import type { LocalTime } from './validation.js';
import { localTimeFromMinutes } from './validation.js';

export const TIME_INPUT = {
  empty: 'empty',
  invalid: 'invalid',
  valid: 'valid',
} as const;

/** Outcome of parsing text as a HH:mm value. */
export type ParseLocalTimeResult =
  | {
      /** A single HH:mm value was recognized. */
      readonly state: typeof TIME_INPUT.valid;
      /** Parsed HH:mm value. */
      readonly value: LocalTime;
    }
  | {
      /** The trimmed input was blank. */
      readonly state: typeof TIME_INPUT.empty;
    }
  | {
      /** The input was unrecognized, incomplete, or ambiguous. */
      readonly state: typeof TIME_INPUT.invalid;
    };

/** Time display options and parsing rules for minute-precision input. */
export type ParseLocalTimeOptions = LocalTimeFormatOptions & InputGrammarOptions;

const isoTime = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/u;
const samples = [0, 1, 11, 12, 13, 23].map((hour) => new Date(Date.UTC(1970, 0, 1, hour, 5, 6)));
const patterns = new WeakMap<Intl.DateTimeFormat, DateInputPattern>();

function timeInputPattern(formatter: Intl.DateTimeFormat): DateInputPattern {
  const cached = patterns.get(formatter);
  if (cached) {
    return cached;
  }
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-if-format-lacks-fields
  const fields = new Set(formatter.formatToParts(samples[0]).map(({ type }) => type));
  if (!fields.has('hour') || !fields.has('minute')) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-if-format-lacks-fields
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-throw-format-fields
    throw new RangeError('parseLocalTime requires hour and minute fields');
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-throw-format-fields
  }
  const pattern = dateInputPattern(formatter, samples);
  patterns.set(formatter, pattern);
  return pattern;
}

function isWholeMinuteTime(
  hour: number,
  minute: number,
  second: number,
  fraction: number,
): boolean {
  return (
    Number.isInteger(hour) &&
    hour >= 0 &&
    hour <= 24 &&
    Number.isInteger(minute) &&
    minute <= 59 &&
    // A minute-precision value cannot hold typed seconds, so they are refused, not dropped.
    second === 0 &&
    fraction === 0
  );
}

function readFormattedTime(
  formatter: Intl.DateTimeFormat,
  input: string,
  readings: Set<number>,
): void {
  const pattern = timeInputPattern(formatter);
  const { hourCycle } = formatter.resolvedOptions();
  for (const fields of pattern.read(input)) {
    const hour = Number(fields.get('hour'));
    const minute = Number(fields.get('minute'));
    const second = Number(fields.get('second') ?? 0);
    const fraction = Number(`0.${fields.get('fractionalSecond') ?? '0'}`) * 1000;
    if (!isWholeMinuteTime(hour, minute, second, fraction)) {
      continue;
    }
    const hours =
      hourCycle === 'h11' || hourCycle === 'h12' ? [hour % 12, (hour % 12) + 12] : [hour % 24];
    for (const candidate of hours) {
      const date = new Date(Date.UTC(1970, 0, 1, candidate, minute, second, Math.round(fraction)));
      if (pattern.writes(input, date)) {
        readings.add(candidate * 60 + minute);
      }
    }
  }
}

const clock = /^(?<hour>\d{1,2}):(?<minute>[0-5]\d)(?::00(?:\.0+)?)?$/u;

function readClock(formatter: Intl.DateTimeFormat, input: string, readings: Set<number>): void {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-locale-time
  const { locale, numberingSystem, hourCycle } = formatter.resolvedOptions();
  const normalized = formatterDigits(locale, numberingSystem)(input).toLocaleLowerCase(locale);
  const fields = clock.exec(normalized)?.groups;
  if (fields && (Number(fields.hour) < 24 || (fields.hour === '24' && hourCycle === 'h24'))) {
    readings.add((Number(fields.hour) % 24) * 60 + Number(fields.minute));
  }
  readPeriodTime(locale, numberingSystem, hourCycle, normalized, readings);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-locale-time
}

function readPeriodTime(
  locale: string,
  numberingSystem: string,
  hourCycle: Intl.ResolvedDateTimeFormatOptions['hourCycle'],
  normalized: string,
  readings: Set<number>,
): void {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-locale-time
  const clockWithPeriod =
    /^(?<before>[^\d]*?)(?<hour>\d{1,2})(?::(?<minute>\d{1,2})(?::00(?:\.0+)?)?)?(?<after>[^\d]*)$/u.exec(
      normalized,
    )?.groups;
  if (!clockWithPeriod || (clockWithPeriod.before.trim() && clockWithPeriod.after.trim())) return;
  const normalizePeriod = (word: string) =>
    word.toLocaleLowerCase(locale).replaceAll(/[.\s]/gu, '');
  const period = normalizePeriod(clockWithPeriod.before + clockWithPeriod.after);
  const minute = Number(clockWithPeriod.minute ?? 0);
  if (!period || minute > 59) return;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-locale-time
  for (const style of [undefined, 'long', 'short', 'narrow'] as const) {
    const clockFormatter = localTimeFormatter(locale, {
      hour: 'numeric',
      minute: 'numeric',
      numberingSystem,
      hourCycle: hourCycle === 'h11' ? 'h11' : 'h12',
      dayPeriod: style,
    });
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-locale-time
    const hour = Number(clockWithPeriod.hour);
    if (hour > 12 || (hourCycle === 'h11' ? hour === 12 : hour === 0)) continue;
    for (const candidate of [hour % 12, (hour % 12) + 12]) {
      const parts = clockFormatter.formatToParts(new Date(Date.UTC(1970, 0, 1, candidate, minute)));
      const word = parts.find((part) => part.type === 'dayPeriod')?.value;
      if (word && normalizePeriod(word) === period) readings.add(candidate * 60 + minute);
    }
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-locale-time
  }
}

/**
 * Parses localized time text or a supported 24-hour form at minute precision.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param text - Time text. Seconds and fractions must be zero when present.
 * @param options - Time fields or style, parsing mode, and input locales. Defaults to lenient parsing with numeric hour and two-digit minute.
 * @returns Valid with an HH:mm value, empty for blank input, or invalid when the time cannot be resolved uniquely.
 * @throws RangeError if the selected format omits hours or minutes.
 * @example
 * parseLocalTime("en-US", "9 p.m.") // { state: "valid", value: "21:00" }
 */
// @cpt-algo:cpt-frontx-locale-algo-dates-times-parse-local-time:p1
// @cpt-dod:cpt-frontx-locale-dod-dates-times-local-times:p1
export function parseLocalTime(
  locale: Intl.LocalesArgument,
  text: string,
  options: ParseLocalTimeOptions = {},
): ParseLocalTimeResult {
  const { mode, inputLocales } = options;
  const formatter = localTimeFormatter(locale, options);
  timeInputPattern(formatter);
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-trim-time
  const input = text.trim();
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-trim-time
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-if-time-blank
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-return-time-empty
  if (!input) return { state: TIME_INPUT.empty };
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-return-time-empty
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-if-time-blank
  const readings = new Set<number>();
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-read-iso-time
  const iso = isoTime.exec(input);
  if (iso) readings.add(Number(iso[1]) * 60 + Number(iso[2]));
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-read-iso-time
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-if-time-strict
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-strict-time-readings
  if (mode === 'strict') readFormattedTime(formatter, input, readings);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-strict-time-readings
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-if-time-strict
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-else-lenient-time
  else {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-else-lenient-time
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-clock
    const normalized = trimTrailingPunctuation(input)
      .replaceAll(/\s+/gu, ' ')
      .replaceAll(/ ?: ?/gu, ':');
    const machine = clock.exec(normalized)?.groups;
    if (machine && Number(machine.hour) < 24)
      readings.add(Number(machine.hour) * 60 + Number(machine.minute));
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-clock
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-locale-time
    for (const tag of resolveInputLocales(locale, inputLocales)) {
      const grammar = localTimeFormatter(tag, options);
      readFormattedTime(grammar, input, readings);
      readClock(grammar, normalized, readings);
    }
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-lenient-locale-time
  }
  const [minutes] = readings;
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-if-one-time
  return minutes !== undefined && readings.size === 1
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-if-one-time
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-return-time
    ? { state: TIME_INPUT.valid, value: localTimeFromMinutes(minutes) }
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-return-time
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-return-time-invalid
    : { state: TIME_INPUT.invalid };
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-return-time-invalid
}
