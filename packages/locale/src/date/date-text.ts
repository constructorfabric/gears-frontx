import type { InputGrammarOptions } from '../internal/locales.js';
import { resolveInputLocales } from '../internal/locales.js';
import type { DateInputForm, DateLabels } from './date-input-normalization.js';
import {
  dateSeparatorSource,
  matchesDateWeekday,
  normalizeDateInput,
  normalizeYearPadding,
  readDateMonth,
} from './date-input-normalization.js';
import type { DateInputPattern } from './date-input-pattern.js';
import { dateInputPattern } from './date-input-pattern.js';
import { readLenientShortYear, readShortYear, validDate } from './date-year.js';
import type { CalendarDateFormatOptions } from './calendar-date-formatter.js';
import { calendarDateFormatter } from './calendar-date-formatter.js';
import { dateGrammar } from './lenient-date.js';
import type { CalendarDate } from './validation.js';
import { calendarDate, calendarDateFromParts } from './validation.js';

export const DATE_INPUT = {
  empty: 'empty',
  invalid: 'invalid',
  valid: 'valid',
} as const;

/** Outcome of parsing text as a YYYY-MM-DD value. */
export type ParseCalendarDateResult =
  | {
      /** A single YYYY-MM-DD value was recognized. */
      readonly state: typeof DATE_INPUT.valid;
      /** Parsed YYYY-MM-DD value. */
      readonly value: CalendarDate;
    }
  | {
      /** The trimmed input was blank. */
      readonly state: typeof DATE_INPUT.empty;
    }
  | {
      /** The input was unrecognized, incomplete, or ambiguous. */
      readonly state: typeof DATE_INPUT.invalid;
    };

/** Calendar display options and parsing rules for Gregorian date input. */
export type ParseCalendarDateOptions = CalendarDateFormatOptions &
  InputGrammarOptions & {
    /** First year of the inclusive 100-year window for two-digit years in either mode. */
    readonly twoDigitYearStart?: number;
    /** Supplies missing fields and anchors the nearest century for two-digit years. The default anchor is 2000-01-01. */
    readonly reference?: CalendarDate;
  };

const isoDate = /^(?:\+00)?(\d{4}-\d{2}-\d{2})$/u;
const machineDate = new RegExp(
  `^(\\d{4})${dateSeparatorSource}(\\d{1,2})${dateSeparatorSource}(\\d{1,2})$`,
  'u',
);
const digits = /^\d+$/u;
const samples = [
  new Date(Date.UTC(2006, 0, 5)),
  ...Array.from({ length: 12 }, (_, month) => new Date(Date.UTC(2026, month, 1))),
  new Date(Date.UTC(2026, 10, 22)),
  new Date('0000-01-01'),
];
const patterns = new WeakMap<Intl.DateTimeFormat, DateInputPattern>();

function readYear(
  field: string | undefined,
  twoDigit: boolean,
  reference?: CalendarDate,
  era?: string,
): number {
  if (field === undefined) {
    return reference ? Number(reference.slice(0, 4)) : Number.NaN;
  }
  if (
    !digits.test(field) ||
    (twoDigit ? field.length > 2 : field.length <= 2 && era === undefined)
  ) {
    return Number.NaN;
  }
  return Number(field);
}

function candidateMonths(field: string | undefined, reference?: CalendarDate): readonly number[] {
  if (field === undefined) {
    return reference ? [Number(reference.slice(5, 7))] : [];
  }
  return digits.test(field) ? [Number(field)] : Array.from({ length: 12 }, (_, index) => index + 1);
}

type ConfiguredDate = {
  readonly pattern: DateInputPattern;
  readonly labels: DateLabels;
  readonly twoDigit: boolean;
  readonly reference: CalendarDate | undefined;
  readonly start: number | undefined;
};

function acceptsConfiguredYear(
  year: string | undefined,
  era: string | undefined,
  month: string | undefined,
  day: string | undefined,
  { twoDigit, pattern }: ConfiguredDate,
): boolean {
  if (year === undefined) return true;
  if (!digits.test(year)) return false;
  if (year.length !== 1 && year.length !== 3) return true;
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-two-digit-year:p1:inst-return-odd-digits
  if (twoDigit) return false;
  const literalMonth = month !== undefined && pattern.monthNames.size !== 0 && !digits.test(month);
  return era !== undefined || (literalMonth && (day === undefined || digits.test(day)));
  // @cpt-end:cpt-frontx-locale-algo-dates-times-two-digit-year:p1:inst-return-odd-digits
}

function configuredFieldValues(
  fields: ReadonlyMap<Intl.DateTimeFormatPart['type'], string>,
  config: ConfiguredDate,
) {
  const yearField = fields.get('year');
  const monthField = fields.get('month');
  const dayField = fields.get('day');
  const era = fields.get('era');
  if (!acceptsConfiguredYear(yearField, era, monthField, dayField, config)) return;
  const { pattern, labels, reference } = config;
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-complete-from-reference
  return {
    yearField,
    era,
    year: Number(yearField ?? reference?.slice(0, 4)),
    day: dayField === undefined ? Number(reference?.slice(8)) : pattern.dayField.read(dayField),
    months:
      monthField === undefined
        ? [Number(reference?.slice(5, 7))]
        : (readDateMonth(monthField, labels.months) ?? []),
  };
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-complete-from-reference
}

function* configuredCandidates(
  values: NonNullable<ReturnType<typeof configuredFieldValues>>,
  { pattern, reference, start, twoDigit }: ConfiguredDate,
) {
  const { yearField, era, year, day, months } = values;
  const shortYear = yearField?.length === 2 ? yearField : undefined;
  const years = era && yearField ? [year, 1 - year] : [year];
  const matchesEra = (date: CalendarDate, short: boolean) =>
    !era || pattern.matchesEra(era, yearField, new Date(date), short);

  for (const month of months) {
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-years
    if (shortYear) {
      const date = readLenientShortYear(shortYear, month, day, reference, start);
      if (date && matchesEra(date, true)) yield { date, literalWitness: false };
      if (twoDigit || !era) continue;
    }
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-two-digit-year:p1:inst-return-literal-year
    for (const candidate of years) {
      const date = validDate(() => calendarDateFromParts(candidate, month, day));
      if (date && matchesEra(date, false)) {
        // A numeric year with an era can be written literally with two digits.
        yield { date, literalWitness: shortYear !== undefined };
      }
    // @cpt-end:cpt-frontx-locale-algo-dates-times-two-digit-year:p1:inst-return-literal-year
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-years
    }
  }
}

function* readStrictFields(
  fields: ReadonlyMap<Intl.DateTimeFormatPart['type'], string>,
  reference: CalendarDate | undefined,
  windowStart: number | undefined,
  twoDigit: boolean,
  pattern: DateInputPattern,
  input: string,
) {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-nearest
  const era = fields.get('era');
  const year = readYear(fields.get('year'), twoDigit, reference, era);
  const day = Number(fields.get('day') ?? reference?.slice(8, 10));
  if (!Number.isInteger(year) || !Number.isInteger(day)) {
    return;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-nearest
  }

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-nearest
  for (const month of candidateMonths(fields.get('month'), reference)) {
    if (twoDigit && fields.has('year')) {
      const value = readShortYear(fields.get('year')!, month, day, reference, windowStart, (date) =>
        pattern.writes(input, date),
      );
      if (value) yield value;
      continue;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-nearest
    }
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-nearest
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-two-digit-year:p1:inst-return-literal-year
    const years = era && fields.has('year') ? [year, 1 - year] : [year];
    for (const candidateYear of years) {
      const value = validDate(() => calendarDateFromParts(candidateYear, month, day));
      if (value && pattern.writes(input, new Date(`${value}T00:00:00Z`))) {
        yield value;
      }
    // @cpt-end:cpt-frontx-locale-algo-dates-times-two-digit-year:p1:inst-return-literal-year
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-nearest
    }
  }
}

function getDatePattern(formatter: Intl.DateTimeFormat): DateInputPattern {
  let pattern = patterns.get(formatter);
  if (!pattern) {
    pattern = dateInputPattern(formatter, samples);
    patterns.set(formatter, pattern);
  }
  return pattern;
}

function* readGregorianDate(
  formatter: Intl.DateTimeFormat,
  input: string,
  reference: CalendarDate | undefined,
  windowStart?: number,
  bounded?: boolean,
): Iterable<CalendarDate> {
  if (!['gregory', 'iso8601'].includes(formatter.resolvedOptions().calendar)) return;
  const pattern = getDatePattern(formatter);
  if (bounded && input.length > pattern.maxLength) return;
  const { twoDigitYear } = pattern;
  for (const fields of pattern.read(input)) {
    yield* readStrictFields(fields, reference, windowStart, twoDigitYear, pattern, input);
  }
}

function machineReading(form: DateInputForm): CalendarDate | undefined {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-iso-date
  const match = machineDate.exec(form.body);
  if (!match) return;
  return validDate(() =>
    calendarDateFromParts(Number(match[1]), Number(match[2]), Number(match[3])),
  );
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-iso-date
}

function localeReadings(readings: Set<CalendarDate>, literalReadings: Set<CalendarDate>) {
  let matches = false;
  let mismatches = false;
  return {
    add(date: CalendarDate, weekdays?: ReadonlySet<number>, literalWitness = false) {
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-drop-unreal
      if (!matchesDateWeekday(date, weekdays)) mismatches = true;
      else if (literalWitness) literalReadings.add(date);
      else {
        // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-return-lenient-dates
        readings.add(date);
        // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-return-lenient-dates
        matches = true;
      }
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-drop-unreal
    },
    agrees: () => matches || !mismatches,
  };
}

function collectConfiguredReadings(
  config: ConfiguredDate,
  form: DateInputForm,
  grammar: ReturnType<typeof dateGrammar>,
  conversionUnavailable: boolean,
  readings: ReturnType<typeof localeReadings>,
): boolean {
  const { pattern, labels } = config;
  for (const fields of pattern.read(form.body, labels, form.weekdays !== undefined)) {
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-non-gregorian
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-non-gregorian
    if (conversionUnavailable) return false;
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-non-gregorian
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-non-gregorian
    const values = configuredFieldValues(fields, config);
    if (!values) continue;
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-partial-no-reference
    if (!config.reference && (!fields.has('year') || !fields.has('month') || !fields.has('day'))) {
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-partial-no-reference
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-partial
      return false;
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-partial
    }
    const writtenWeekday = fields.get('weekday');
    const weekdays = writtenWeekday
      ? labels.weekdays.get(normalizeDateInput(writtenWeekday))
      : form.weekdays;
    const configured: CalendarDate[] = [];
    for (const { date, literalWitness } of configuredCandidates(values, config)) {
      readings.add(date, weekdays, literalWitness);
      if (!literalWitness) configured.push(date);
    }
    // A month/year layout can also be a month/day layout at a different width.
    // A weekday added to the text cannot settle a conflict between projected layouts.
    let projected: Set<CalendarDate> | undefined;
    for (const body of pattern.partialMonthYearBodies(fields, labels)) {
      projected ??= new Set(configured);
      for (const candidate of grammar.read({ body }, labels, config.reference, config.start)) {
        if (candidate === undefined) return false;
        projected.add(candidate);
        // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-reject-projected-conflict
        if (projected.size > 1) return false;
        // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-reject-projected-conflict
        readings.add(candidate, form.weekdays);
      }
    }
  }
  return true;
}

// @cpt-algo:cpt-frontx-locale-algo-dates-times-lenient-date:p1
function readLenientDates(
  locale: Intl.LocalesArgument,
  inputLocales: Intl.LocalesArgument,
  options: CalendarDateFormatOptions,
  normalized: string,
  reference: CalendarDate | undefined,
  twoDigitYearStart: number | undefined,
  readings: Set<CalendarDate>,
): boolean {
  const tags = resolveInputLocales(locale, inputLocales);
  if (!tags.length) {
    const value = machineReading({ body: normalizeYearPadding(normalized) });
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-return-lenient-dates
    if (value) readings.add(value);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-return-lenient-dates
  }
  const literalReadings = new Set<CalendarDate>();
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-foreach-date-locale
  for (const tag of tags) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-foreach-date-locale
    const formatter = calendarDateFormatter(tag, options);
    const { calendar } = formatter.resolvedOptions();
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-non-gregorian
    const conversionUnavailable = calendar !== 'gregory' && calendar !== 'iso8601';
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-non-gregorian
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
    const grammar = dateGrammar(formatter, normalized);
    const pattern = getDatePattern(formatter);
    const { forms, labels } = grammar.prepare(normalized, pattern);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
    const twoDigit = pattern.twoDigitYear;
    const config = { pattern, labels, twoDigit, reference, start: twoDigitYearStart };
    const local = localeReadings(readings, literalReadings);
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-consider-roles
    for (const form of forms) {
      const machine = machineReading(form);
      if (machine) local.add(machine, form.weekdays);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-consider-roles
      if (!collectConfiguredReadings(config, form, grammar, conversionUnavailable, local)) {
        return false;
      }
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-local-date
      for (const value of grammar.read(
        form,
        labels,
        reference,
        twoDigitYearStart,
        literalReadings,
      )) {
        if (value === undefined) return false;
        local.add(value, form.weekdays);
      }
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-local-date
    }
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-weekday-rules-out
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-weekday
    if (!local.agrees()) return false;
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-weekday
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-weekday-rules-out
  }
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-return-lenient-dates
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-include-literal-witnesses
  if (readings.size) for (const value of literalReadings) readings.add(value);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-include-literal-witnesses
  return true;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-return-lenient-dates
}

/**
 * Parses localized Gregorian dates and ISO date input without consulting the clock.
 * Lenient English input accepts Sept, Tues, Weds, Thur, and Thurs, as well as
 * ordinal suffixes that agree with the day number.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param text - Date text, optionally with surrounding whitespace.
 * @param options - Date fields or style, parsing mode, input locales, reference date, and optional two-digit year window. Defaults to lenient parsing with no reference or fixed window.
 * @returns Valid with a YYYY-MM-DD value, empty for blank input, or invalid when the date cannot be resolved uniquely.
 * @example
 * parseCalendarDate("en-US", "3/5", { reference: calendarDate("2026-01-01") })
 */
// @cpt-flow:cpt-frontx-locale-flow-dates-times-edit-date:p1
// @cpt-algo:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1
// @cpt-state:cpt-frontx-locale-state-dates-times-date-parse-attempt:p2
// @cpt-dod:cpt-frontx-locale-dod-dates-times-calendar-dates:p1
export function parseCalendarDate(
  locale: Intl.LocalesArgument,
  text: string,
  options: ParseCalendarDateOptions = {},
): ParseCalendarDateResult {
  const { reference, twoDigitYearStart, mode, inputLocales } = options;
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-parse-date-formatter
  const formatter = calendarDateFormatter(locale, options);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-parse-date-formatter
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-trim-date
  const input = text.trim();
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-trim-date
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-date-blank
  if (!input) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-date-blank
    // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-date-empty
    // @cpt-begin:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-empty
    return { state: DATE_INPUT.empty };
    // @cpt-end:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-empty
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-date-empty
    // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
  }

  const readings = new Set<CalendarDate>();
  const iso = isoDate.exec(input);
  const isoValue = iso ? validDate(() => calendarDate(iso[1])) : undefined;
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
  if (mode === 'strict' && isoValue) readings.add(isoValue);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-expanded-iso
  if (iso && input.startsWith('+')) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-expanded-iso
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-expanded-iso
    return isoValue
      // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-valid
      // @cpt-begin:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-expanded
      ? { state: DATE_INPUT.valid, value: isoValue }
      // @cpt-end:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-expanded
      // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-valid
      // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
      // @cpt-begin:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-invalid
      : { state: DATE_INPUT.invalid };
      // @cpt-end:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-invalid
      // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-expanded-iso
  }

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-normalize-date
  const normalized = mode === 'strict' ? input : normalizeDateInput(input);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-normalize-date
  // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-run-parse-date
  // @cpt-begin:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-read
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-date-strict
  if (mode === 'strict') {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-date-strict
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
    for (const local of readGregorianDate(formatter, input, reference, twoDigitYearStart))
      if (local !== undefined) readings.add(local);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
  } else {
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-else-lenient-date
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-lenient-date-fails
    if (
      !readLenientDates(
        locale,
        inputLocales,
        options,
        normalized,
        reference,
        twoDigitYearStart,
        readings,
      )
    )
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-lenient-date-fails
      // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-lenient-date-fails
      // @cpt-begin:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-invalid
      return { state: DATE_INPUT.invalid };
      // @cpt-end:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-invalid
      // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-lenient-date-fails
      // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-else-lenient-date
  }
  // @cpt-end:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-received-read
  // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-run-parse-date

  const [value] = readings;
  // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-date-not-one
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-date-ambiguous
  // @cpt-begin:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-read-invalid
  if (!value || readings.size !== 1) return { state: DATE_INPUT.invalid };
  // @cpt-end:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-read-invalid
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-date-ambiguous
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-date-not-one
  // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-date-contradicts-strict
  if (mode !== 'strict') {
    const strict = new Set(
      [...readGregorianDate(formatter, input, reference, twoDigitYearStart, true)].filter(
        (candidate) => candidate !== undefined,
      ),
    );
    if (isoValue) strict.add(isoValue);
    // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-date-contradicts-strict
    // @cpt-begin:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-read-invalid
    if (strict.size === 1 && !strict.has(value)) return { state: DATE_INPUT.invalid };
    // @cpt-end:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-read-invalid
    // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-date-contradicts-strict
    // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-not-valid
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-if-date-contradicts-strict
  }
  // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-valid
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-date
  // @cpt-begin:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-read-valid
  return { state: DATE_INPUT.valid, value };
  // @cpt-end:cpt-frontx-locale-state-dates-times-date-parse-attempt:p1:inst-st-date-read-valid
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-return-date
  // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-return-date-valid
}
