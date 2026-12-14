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
  if (twoDigit) return false;
  const literalMonth = month !== undefined && pattern.monthNames.size !== 0 && !digits.test(month);
  return era !== undefined || (literalMonth && (day === undefined || digits.test(day)));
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
    if (shortYear) {
      const date = readLenientShortYear(shortYear, month, day, reference, start);
      if (date && matchesEra(date, true)) yield { date, literalWitness: false };
      if (twoDigit || !era) continue;
    }
    for (const candidate of years) {
      const date = validDate(() => calendarDateFromParts(candidate, month, day));
      if (date && matchesEra(date, false)) {
        // A numeric year with an era can be written literally with two digits.
        yield { date, literalWitness: shortYear !== undefined };
      }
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
  const era = fields.get('era');
  const year = readYear(fields.get('year'), twoDigit, reference, era);
  const day = Number(fields.get('day') ?? reference?.slice(8, 10));
  if (!Number.isInteger(year) || !Number.isInteger(day)) {
    return;
  }

  for (const month of candidateMonths(fields.get('month'), reference)) {
    if (twoDigit && fields.has('year')) {
      const value = readShortYear(fields.get('year')!, month, day, reference, windowStart, (date) =>
        pattern.writes(input, date),
      );
      if (value) yield value;
      continue;
    }
    const years = era && fields.has('year') ? [year, 1 - year] : [year];
    for (const candidateYear of years) {
      const value = validDate(() => calendarDateFromParts(candidateYear, month, day));
      if (value && pattern.writes(input, new Date(`${value}T00:00:00Z`))) {
        yield value;
      }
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
  const match = machineDate.exec(form.body);
  if (!match) return;
  return validDate(() =>
    calendarDateFromParts(Number(match[1]), Number(match[2]), Number(match[3])),
  );
}

function localeReadings(readings: Set<CalendarDate>, literalReadings: Set<CalendarDate>) {
  let matches = false;
  let mismatches = false;
  return {
    add(date: CalendarDate, weekdays?: ReadonlySet<number>, literalWitness = false) {
      if (!matchesDateWeekday(date, weekdays)) mismatches = true;
      else if (literalWitness) literalReadings.add(date);
      else {
        readings.add(date);
        matches = true;
      }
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
    if (conversionUnavailable) return false;
    const values = configuredFieldValues(fields, config);
    if (!values) continue;
    if (!config.reference && (!fields.has('year') || !fields.has('month') || !fields.has('day'))) {
      return false;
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
        if (projected.size > 1) return false;
        readings.add(candidate, form.weekdays);
      }
    }
  }
  return true;
}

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
    if (value) readings.add(value);
  }
  const literalReadings = new Set<CalendarDate>();
  for (const tag of tags) {
    const formatter = calendarDateFormatter(tag, options);
    const { calendar } = formatter.resolvedOptions();
    const conversionUnavailable = calendar !== 'gregory' && calendar !== 'iso8601';
    const grammar = dateGrammar(formatter, normalized);
    const pattern = getDatePattern(formatter);
    const { forms, labels } = grammar.prepare(normalized, pattern);
    const twoDigit = pattern.twoDigitYear;
    const config = { pattern, labels, twoDigit, reference, start: twoDigitYearStart };
    const local = localeReadings(readings, literalReadings);
    for (const form of forms) {
      const machine = machineReading(form);
      if (machine) local.add(machine, form.weekdays);
      if (!collectConfiguredReadings(config, form, grammar, conversionUnavailable, local)) {
        return false;
      }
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
    }
    if (!local.agrees()) return false;
  }
  if (readings.size) for (const value of literalReadings) readings.add(value);
  return true;
}

/**
 * Parses localized Gregorian dates and ISO date input without consulting the clock.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param text - Date text, optionally with surrounding whitespace.
 * @param options - Date fields or style, parsing mode, input locales, reference date, and optional two-digit year window. Defaults to lenient parsing with no reference or fixed window.
 * @returns Valid with a YYYY-MM-DD value, empty for blank input, or invalid when the date cannot be resolved uniquely.
 * @example
 * parseCalendarDate("en-US", "3/5", { reference: calendarDate("2026-01-01") })
 */
export function parseCalendarDate(
  locale: Intl.LocalesArgument,
  text: string,
  options: ParseCalendarDateOptions = {},
): ParseCalendarDateResult {
  const { reference, twoDigitYearStart, mode, inputLocales } = options;
  const formatter = calendarDateFormatter(locale, options);
  const input = text.trim();
  if (!input) {
    return { state: DATE_INPUT.empty };
  }

  const readings = new Set<CalendarDate>();
  const iso = isoDate.exec(input);
  const isoValue = iso ? validDate(() => calendarDate(iso[1])) : undefined;
  if (mode === 'strict' && isoValue) readings.add(isoValue);
  if (iso && input.startsWith('+')) {
    return isoValue ? { state: DATE_INPUT.valid, value: isoValue } : { state: DATE_INPUT.invalid };
  }

  const normalized = mode === 'strict' ? input : normalizeDateInput(input);
  if (mode === 'strict') {
    for (const local of readGregorianDate(formatter, input, reference, twoDigitYearStart))
      if (local !== undefined) readings.add(local);
  } else {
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
      return { state: DATE_INPUT.invalid };
  }

  const [value] = readings;
  if (!value || readings.size !== 1) return { state: DATE_INPUT.invalid };
  if (mode !== 'strict') {
    const strict = new Set(
      [...readGregorianDate(formatter, input, reference, twoDigitYearStart, true)].filter(
        (candidate) => candidate !== undefined,
      ),
    );
    if (isoValue) strict.add(isoValue);
    if (strict.size === 1 && !strict.has(value)) return { state: DATE_INPUT.invalid };
  }
  return { state: DATE_INPUT.valid, value };
}
