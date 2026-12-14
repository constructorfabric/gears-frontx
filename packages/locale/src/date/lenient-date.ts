import { formatterDigits, patternLiteral } from '../internal/format-pattern.js';
import { createBoundedCache } from '../internal/intl-cache.js';
import { datePartsReader } from './date-format-parts.js';
import {
  addMonthLabel,
  dateBodyWithoutWeekday,
  dateDayField,
  dateLabelSource,
  dateLiteralSource,
  dateMonthSource,
  matchesDateWeekday,
  mergeDateLabels,
  normalizeDateInput,
  normalizeDatePart,
  normalizeYearPadding,
  readDateMonth,
  weekdayNames,
} from './date-input-normalization.js';
import type { DateInputForm, DateLabels } from './date-input-normalization.js';
import type { DateInputPattern } from './date-input-pattern.js';
import { readLenientShortYear, validDate } from './date-year.js';
import { trimTrailingPunctuation } from './trim-punctuation.js';
import type { CalendarDate } from './validation.js';
import { calendarDateFromParts } from './validation.js';

type DateGrammar = {
  readonly prepare: (
    input: string,
    configured: DateInputPattern,
  ) => { readonly forms: readonly DateInputForm[]; readonly labels: DateLabels };
  readonly read: (
    form: DateInputForm,
    labels: DateLabels,
    reference: CalendarDate | undefined,
    start: number | undefined,
    literalReadings?: Set<CalendarDate>,
  ) => Iterable<CalendarDate | undefined>;
};
const cached = createBoundedCache<DateGrammar>();

const yearField = '(?<year>\\d{2}|\\d{4,})';
const monthFieldPlaceholder = '(?<month>.+?)';

// @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-sample-date-layouts
const widths = ['numeric', '2-digit'] as const;
const weekdayWidths = ['narrow', 'short', 'long'] as const;
const monthWidths = [...widths, 'narrow', 'short', 'long'] as const;
const yearWidths = [undefined, ...widths] as const;
const fieldOptions = monthWidths.flatMap((monthWidth) =>
  widths.flatMap((day) =>
    yearWidths.flatMap((yearWidth) =>
      [undefined, ...weekdayWidths].map((weekday) => ({
        month: monthWidth,
        day,
        year: yearWidth,
        weekday,
      })),
    ),
  ),
);
const styleOptions = (['short', 'medium', 'long', 'full'] as const).map((dateStyle) => ({
  dateStyle,
}));
const eraWidths = ['narrow', 'short', 'long'] as const;
const eraOptions = eraWidths.flatMap((era) =>
  [undefined, ...monthWidths].flatMap((monthWidth) =>
    [undefined, ...widths].flatMap((day) =>
      yearWidths.flatMap((yearWidth) =>
        [undefined, ...weekdayWidths].map((weekday) => ({
          era,
          month: monthWidth,
          day,
          year: yearWidth,
          weekday,
        })),
      ),
    ),
  ),
);
// @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-sample-date-layouts
const weekdayField = '(?<weekday>.+?)';
const numericMonth = '(?<month>\\d{1,2}\\.?)';
const yearWithLiteral = '(?<year>\\d+)';
const numericYearWithWitness = `(?:${yearField}|(?<literalNumericYear>\\d|\\d{3}))`;
const namedMonthField = '(?<namedMonth>.+?)';
const dayOnlyOptions = widths.map((day) => ({ day }));
const displayOptions = [...fieldOptions, ...styleOptions, ...dayOnlyOptions];

// Fill gaps in CLDR for common English abbreviations.
const englishDateLabels = {
  months: [['sept', 9]],
  weekdays: [
    ['tues', 2],
    ['weds', 3],
    ['thur', 4],
    ['thurs', 4],
  ],
} as const;

function formatShapes(
  locale: string,
  base: Intl.DateTimeFormatOptions,
  day: string,
  decode: (text: string) => string,
  withEra: boolean,
) {
  const shapes = new Set<string>();
  const names = new Map<string, Set<number>>();
  const weekdays = new Map<string, Set<number>>();
  const samples = Array.from({ length: 12 }, (_, index) => new Date(Date.UTC(2026, index, 5)));
  const beforeCommonEra = new Date('0000-01-05');
  const displayLayouts = new Set<string>();

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
  function addName(name: string, monthNumber: number) {
    addMonthLabel(names, normalizeDateInput(decode(name)).toLocaleLowerCase(locale), monthNumber);
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels

  function addShape(
    parts: readonly Intl.DateTimeFormatPart[],
    weekday: string,
    twoDigitEraYear: boolean,
    bce = false,
  ) {
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
    const hasEra = parts.some(({ type }) => type === 'era');
    const hasWeekday = parts.some(({ type }) => type === 'weekday');
    const monthPart = parts.find(({ type }) => type === 'month');
    const isNumericMonth = monthPart && /^\d+$/u.test(decode(monthPart.value));
    const source = parts
      .map((part, index) => {
        if (part.type === 'month') {
          return hasWeekday
            ? isNumericMonth
              ? numericMonth
              : namedMonthField
            : monthFieldPlaceholder;
        }
        if (part.type === 'weekday') return weekday;
        if (part.type === 'day') return day;
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
        // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
        if (part.type === 'year' || (part.type as string) === 'relatedYear') {
          if (hasEra) {
            if (bce && Number(decode(part.value)) === 0) return '(?<bceYearZero>0{1,2})';
            return twoDigitEraYear ? '(?<shortEraYear>\\d{2})' : yearWithLiteral;
          }
          if (decode(part.value).length <= 2) return yearField;
          return hasWeekday || (monthPart && !isNumericMonth)
            ? yearWithLiteral
            : numericYearWithWitness;
        }
        if (part.type === 'era') {
          const label = normalizeDatePart(decode(part.value), index, parts.length, locale);
          return `(?<${bce ? 'beforeCommonEra' : 'commonEra'}>${patternLiteral(label)})`;
        }
        // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
        // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
        if (part.type !== 'literal') return '(?!)';
        return dateLiteralSource(parts, index, locale, decode);
      })
      .join('');
    shapes.add(source);
        // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
  }

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
  function addWeekdays(labels: DateLabels['weekdays']) {
    for (const [label, values] of labels) {
      const days = weekdays.get(label) ?? new Set<number>();
      for (const value of values) days.add(value);
      weekdays.set(label, days);
    }
  }

  for (const weekday of weekdayWidths) {
    addWeekdays(weekdayNames(new Intl.DateTimeFormat(locale, { ...base, weekday })));
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-sample-date-layouts
  function addDisplayLayout(fields: Intl.DateTimeFormatOptions) {
    const formatter = new Intl.DateTimeFormat(locale, { ...base, ...fields });
    const partsFor = fields.era
      ? datePartsReader(formatter)
      : (date: Date) => formatter.formatToParts(date);
    const first = partsFor(samples[0]);
    const hasEra = first.some(({ type }) => type === 'era');
    if (!first.length || (fields.era && !hasEra)) return;
    const printedYear = first.find(({ type }) => type === 'year')?.value;
    const twoDigitEraYear = printedYear !== undefined && decode(printedYear).length === 2;
    const monthPart = first.find(({ type }) => type === 'month');
    const weekdayPart = first.find(({ type }) => type === 'weekday');
    const signature = JSON.stringify([
      fields.dateStyle,
      fields.month,
      fields.weekday,
      fields.era,
      first.map(({ type, value }) => (type === 'day' ? type : [type, value])),
    ]);
    if (displayLayouts.has(signature)) return;
    displayLayouts.add(signature);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-sample-date-layouts

    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
    let weekday = weekdayField;
    if (weekdayPart) {
      const labels = weekdayNames(formatter, partsFor);
      addWeekdays(labels);
      weekday = `(?<weekday>(?:${dateLabelSource(labels)})\\.?)`;
    }
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
    addShape(first, weekday, twoDigitEraYear);
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
    if (monthPart && !/^\d+$/u.test(decode(monthPart.value))) {
      addName(monthPart.value, 1);
      for (const [index, sample] of samples.entries()) {
        if (index === 0) continue;
        const parts = partsFor(sample);
        const name = parts.find(({ type }) => type === 'month')?.value;
        if (name) addName(name, index + 1);
        addShape(parts, weekday, twoDigitEraYear);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
      }
    }
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
    if (hasEra) {
      addShape(partsFor(beforeCommonEra), weekday, twoDigitEraYear, true);
    }
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
  }

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-sample-date-layouts
  for (const fields of displayOptions) addDisplayLayout(fields);
  if (withEra) for (const fields of eraOptions) addDisplayLayout(fields);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-sample-date-layouts

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
  for (const month of monthWidths) {
    for (const year of [undefined, 'numeric'] as const) {
      const formatter = new Intl.DateTimeFormat(locale, { ...base, month, year });
      if (year && !formatter.resolvedOptions().year) continue;
      for (const [index, sample] of samples.entries()) {
        const name = formatter.formatToParts(sample).find(({ type }) => type === 'month')?.value;
        if (name) addName(name, index + 1);
      }
    }
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-add-english-aliases
  if (new Intl.Locale(locale).language === 'en') {
    for (const [label, month] of englishDateLabels.months) {
      if (!names.has(label) && !weekdays.has(label)) addMonthLabel(names, label, month);
    }
    for (const [label, weekday] of englishDateLabels.weekdays) {
      if (!names.has(label) && !weekdays.has(label)) weekdays.set(label, new Set([weekday]));
    }
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-add-english-aliases
  return { shapes, names, weekdays };
}

function dateForms(input: string, labels: DateLabels) {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-isolate-weekday
  const forms: DateInputForm[] = [{ body: input }];
  for (const [name, weekdays] of labels.weekdays) {
    if (input.startsWith(name)) {
      const rest = /^[.,]?\s+(.+)$/u.exec(input.slice(name.length));
      if (rest) forms.push({ body: trimTrailingPunctuation(rest[1]), weekdays });
    }
    if (input.endsWith(name)) {
      const rest = /^(.+?)[,]?\s+$/u.exec(input.slice(0, -name.length));
      if (rest) forms.push({ body: trimTrailingPunctuation(rest[1]), weekdays });
    }
  }
  return forms;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-isolate-weekday
}

function literalDateYear(
  field: string | undefined,
  reference: CalendarDate | undefined,
  yearOfEra: boolean,
): number {
  if (field === undefined) return Number(reference?.slice(0, 4));
  return yearOfEra ? 1 - Number(field) : Number(field);
}

function dateYearReading(
  fields: Record<string, string>,
  reference: CalendarDate | undefined,
  start: number | undefined,
) {
  const field = fields.year ?? fields.shortEraYear ?? fields.bceYearZero;
  const bce = fields.beforeCommonEra !== undefined;
  const twoDigitEra = fields.shortEraYear !== undefined || fields.bceYearZero?.length === 2;
  if (bce && twoDigitEra && start !== undefined && (start > 0 || start + 99 < 0)) return;

  return {
    literalYear: literalDateYear(field, reference, bce && !fields.bceYearZero),
    shortField: !bce && field?.length === 2 ? field : undefined,
    acceptsEra: (year: number) => (year === 0) === bce,
    acceptsLiteral: !twoDigitEra,
    reference,
    start,
  };
}

function* datesForYear(
  reading: NonNullable<ReturnType<typeof dateYearReading>>,
  month: number,
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-drop-unreal
  day: number,
) {
  const { literalYear, shortField, acceptsEra, acceptsLiteral, reference, start } = reading;
  if (shortField) {
    const short = readLenientShortYear(shortField, month, day, reference, start);
    if (short && acceptsEra(Number(short.slice(0, 4)))) yield short;
    if (!acceptsLiteral || (start !== undefined && !short)) return;
  }
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-two-digit-year:p1:inst-return-literal-year
  if (!acceptsEra(literalYear)) return;
  const value = validDate(() => calendarDateFromParts(literalYear, month, day));
  if (value) yield value;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-two-digit-year:p1:inst-return-literal-year
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-drop-unreal
}

function* completeDate(
  fields: Record<string, string>,
  writtenDay: number | undefined,
  months: ReadonlySet<number> | undefined,
  reference: CalendarDate | undefined,
  start: number | undefined,
) {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-complete-from-reference
  const day = writtenDay ?? Number(reference?.slice(8));
  const monthNumbers = months ?? [Number(reference?.slice(5, 7))];
  if (fields.commonEra === undefined && fields.beforeCommonEra === undefined) {
    const field = fields.year;
    const year = literalDateYear(field, reference, false);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-complete-from-reference
    for (const month of monthNumbers) {
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-years
      const value =
        field?.length === 2
          ? readLenientShortYear(field, month, day, reference, start)
          : validDate(() => calendarDateFromParts(year, month, day));
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-years
      if (value) yield value;
    }
    return;
  }
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-years
  const reading = dateYearReading(fields, reference, start);
  if (!reading) return;
  for (const month of monthNumbers) {
    yield* datesForYear(reading, month, day);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-years
  }
}

function* readNamedOrNumericFields(
  fields: Record<string, string>,
  dayNumber: number | undefined,
  labels: DateLabels,
  reference: CalendarDate | undefined,
  start: number | undefined,
  gregorian: boolean,
) {
  const writtenMonth = fields.month;
  const months = writtenMonth ? readDateMonth(writtenMonth, labels.months) : undefined;
  if (writtenMonth && !months) return;
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-non-gregorian
  if (!gregorian) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-non-gregorian
    // A recognized but unresolved reading vetoes competing dates.
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-non-gregorian
    yield undefined;
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-non-gregorian
    return;
  }
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-partial-no-reference
  if (
    !reference &&
    (dayNumber === undefined ||
      !months ||
      (fields.year ?? fields.shortEraYear ?? fields.bceYearZero) === undefined)
  ) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-if-partial-no-reference
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-partial
    if (dayNumber !== undefined && (dayNumber < 1 || dayNumber > 31)) return;
    if (months && ![...months].some((month) => month >= 1 && month <= 12)) return;
    yield undefined;
    return;
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-fail-partial
  }
  yield* completeDate(fields, dayNumber, months, reference, start);
}

function tokenSpan(body: string, span: [number, number] | undefined) {
  if (!span) return;
  const [offset, end] = span;
  return `${offset}:${body[end - 1] === '.' ? end - 1 : end}`;
}

function matchDateFields(
  match: RegExpExecArray,
  body: string,
  labels: DateLabels,
  dayField: ReturnType<typeof dateDayField>,
) {
  const fields = match.groups;
  if (!fields) return;
  const { literalNumericYear } = fields;
  if (literalNumericYear) fields.year = literalNumericYear;
  const dayNumber = fields.day === undefined ? undefined : dayField.read(fields.day);
  if (Number.isNaN(dayNumber)) return;
  const yearLength = fields.year?.length;
  if (fields.day && (yearLength === 1 || yearLength === 3) && !/^\d+$/u.test(fields.day)) return;
  const allowedWeekdays = fields.weekday
    ? labels.weekdays.get(normalizeDateInput(fields.weekday))
    : undefined;
  if (fields.weekday && !allowedWeekdays) return;
  const spans = match.indices?.groups;
  return {
    fields,
    literalNumericYear,
    dayNumber,
    weekdaySpan: tokenSpan(body, spans?.weekday),
    allowedWeekdays,
    spans,
  };
}

const monthRole = ['month'] as const;
const eraDateRoles = [
  'month',
  'day',
  'year',
  'shortEraYear',
  'bceYearZero',
  'commonEra',
  'beforeCommonEra',
] as const;

function trackWeekdaySpans(body: string) {
  const dateSpans = new Set<string>();
  const mismatches = new Set<string>();
  const matchingWeekdays = new Set<string>();

  return {
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-weekday-role
    accepts(date: CalendarDate, reading: NonNullable<ReturnType<typeof matchDateFields>>) {
      const { fields, spans, weekdaySpan, allowedWeekdays } = reading;
      if (weekdaySpan && !matchesDateWeekday(date, allowedWeekdays)) {
        mismatches.add(weekdaySpan);
        return false;
      }
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-consider-roles
      if (weekdaySpan) matchingWeekdays.add(weekdaySpan);
      const roleFields =
        fields.commonEra !== undefined || fields.beforeCommonEra !== undefined
          ? eraDateRoles
          : monthRole;
      for (const role of roleFields) {
        const span = tokenSpan(body, spans?.[role]);
        if (span) dateSpans.add(span);
      }
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-consider-roles
      return true;
    },
    hasUnresolvedMismatch() {
      return [...mismatches].some((span) => !matchingWeekdays.has(span) && !dateSpans.has(span));
    },
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-weekday-role
  };
}

function compile(
  locale: string,
  calendar: string,
  numberingSystem: string,
  withEra: boolean,
): DateGrammar {
  const gregorian = calendar === 'gregory' || calendar === 'iso8601';
  const decode = formatterDigits(locale, numberingSystem);
  const base = { calendar, numberingSystem, timeZone: 'UTC' };
  const dayField = dateDayField(locale);
  const day = `(?<day>${dayField.source})`;
  const labelsByPattern = new WeakMap<DateInputPattern, DateLabels>();
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
  const { shapes, names, weekdays } = formatShapes(locale, base, day, decode, withEra);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns
  const monthField = `(?<month>${dateMonthSource(names)})`;
  const weekday = `(?<weekday>(?:${dateLabelSource(weekdays)})\\.?)`;
  const monthName = `(?<month>(?:${dateLabelSource(names)})\\.?)`;
  // Only locale layouts establish the order of two numeric fields.
  const loose = ['', `\\s+${yearField}`].flatMap((tail) => [
    `${day}\\s+${monthName}${tail}`,
    `${monthName}\\s+${day}${tail}`,
  ]);
  const sources = [...new Set([day, ...shapes, ...loose])];
  const patterns = sources.map((source) => {
    const hasWeekday = source.includes('(?<weekday>');
    const fields = source
      .replace(monthFieldPlaceholder, monthField)
      .replace(namedMonthField, monthName)
      .replace(weekdayField, weekday);
    return { source: `^${fields}$`, hasWeekday };
  });
  const simpleSources = patterns.filter(({ hasWeekday }) => !hasWeekday);
  const simplePatterns = simpleSources.map(({ source }) => new RegExp(source, 'iu'));
  const indexedSimplePatterns = simpleSources.map(({ source }) => new RegExp(source, 'diu'));
  const nativeWeekdays = patterns
    .filter(({ hasWeekday }) => hasWeekday)
    .map(({ source }) => new RegExp(source, 'diu'));
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-patterns

  function* layoutMatches(form: DateInputForm) {
    if (form.nativeWeekdayMatches) yield* form.nativeWeekdayMatches;
    for (const regex of form.nativeWeekdayMatches ? indexedSimplePatterns : simplePatterns) {
      const match = regex.exec(form.body);
      if (match) yield match;
    }
  }

  const weekdaySpelling = new RegExp(dateLabelSource(weekdays), 'iu');
  return {
    prepare(input, configured) {
      const text = normalizeYearPadding(decode(input)).toLocaleLowerCase(locale);
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
      let labels = labelsByPattern.get(configured);
      if (!labels) {
        const { monthNames, weekdayNames: configuredWeekdays } = configured;
        labels = {
          months: monthNames.size ? mergeDateLabels(names, monthNames) : names,
          weekdays: configuredWeekdays.size
            ? mergeDateLabels(weekdays, configuredWeekdays)
            : weekdays,
        };
        labelsByPattern.set(configured, labels);
      }
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-consider-roles
      const forms = dateForms(text, labels);
      const weekdayLabels = labels.weekdays;
      function addWeekdayForm(body: string, written: string) {
        const constraint = weekdayLabels.get(normalizeDateInput(written));
        if (
          constraint &&
          !forms.some((form) => form.body === body && form.weekdays === constraint)
        ) {
          forms.push({ body, weekdays: constraint });
        }
      }
      const nativeWeekdayMatches: RegExpExecArray[] = [];
      if (weekdaySpelling.test(text)) {
        for (const regex of nativeWeekdays) {
          const match = regex.exec(text);
          const spans = match?.indices?.groups;
          if (!match?.groups || !spans?.weekday) continue;
          nativeWeekdayMatches.push(match);
          const dateFields = Object.entries(spans)
            .filter(([name, span]) => name !== 'weekday' && span !== undefined)
            .map(([, span]) => span);
          const body = dateBodyWithoutWeekday(text, spans.weekday, dateFields);
          if (body) addWeekdayForm(normalizeDateInput(body), match.groups.weekday);
        }
      }
      if (nativeWeekdayMatches.length) forms[0] = { body: text, nativeWeekdayMatches };
      else {
        for (const { body, weekday: written } of configured.weekdaySpellings(text, labels)) {
          addWeekdayForm(body, written);
        }
      }
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-consider-roles
      return { forms, labels };
    },
    *read(form, labels, reference, start, literalReadings) {
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-weekday-role
      const weekdaySpans = form.nativeWeekdayMatches ? trackWeekdaySpans(form.body) : undefined;
      for (const match of layoutMatches(form)) {
        const reading = matchDateFields(match, form.body, labels, dayField);
        if (!reading) continue;
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-weekday-role
        const { fields, literalNumericYear, dayNumber } = reading;
        for (const date of readNamedOrNumericFields(
          fields,
          dayNumber,
          labels,
          reference,
          start,
          gregorian,
        )) {
          if (date && literalNumericYear) {
            // Bare numeric dates accept a short literal year only as ambiguity evidence.
            if (matchesDateWeekday(date, form.weekdays)) literalReadings?.add(date);
            continue;
          }
          // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-weekday-role
          // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-drop-unreal
          if (date && weekdaySpans && !weekdaySpans.accepts(date, reading)) continue;
          // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-drop-unreal
          yield date;
        }
      }
      if (weekdaySpans?.hasUnresolvedMismatch()) yield undefined;
          // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-resolve-weekday-role
    },
  };
}

const grammars = new WeakMap<Intl.DateTimeFormat, (input: string) => DateGrammar>();
// Era grammars retain the cross-product of date fields for three era widths.
const eraGrammars = createBoundedCache<DateGrammar>(16);
const eraMarkers = createBoundedCache<RegExp>();

function eraMarker(locale: string, calendar: string, numberingSystem: string) {
  const markers = new Set<string>();
  if (calendar === 'gregory' || calendar === 'iso8601') {
    for (const era of eraWidths) {
      const formatter = new Intl.DateTimeFormat(locale, {
        calendar,
        numberingSystem,
        era,
        year: 'numeric',
        timeZone: 'UTC',
      });
      const partsFor = datePartsReader(formatter);
      for (const date of [new Date('2026-01-05'), new Date('0000-01-05')]) {
        const marker = partsFor(date).find(({ type }) => type === 'era')?.value;
        if (!marker) continue;
        const label = normalizeDateInput(marker).toLocaleLowerCase(locale);
        const source = patternLiteral(label);
        markers.add(/^[a-z]$/u.test(label) ? `(?<!\\p{L})${source}(?!\\p{L})` : source);
      }
    }
  }
  return new RegExp([...markers].join('|') || '(?!)', 'u');
}

function grammarForFormatter(formatter: Intl.DateTimeFormat) {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
  const { locale, calendar, numberingSystem, era } = formatter.resolvedOptions();
  const key = JSON.stringify([locale, calendar, numberingSystem]);
  const marker = eraMarkers(key, () => eraMarker(locale, calendar, numberingSystem));
  const gregorian = calendar === 'gregory' || calendar === 'iso8601';
  let plain: DateGrammar | undefined;
  return (input: string) => {
    if (gregorian && (era !== undefined || marker.test(input.toLocaleLowerCase(locale)))) {
      return eraGrammars(key, () => compile(locale, calendar, numberingSystem, true));
    }
    return (plain ??= cached(key, () => compile(locale, calendar, numberingSystem, false)));
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
  };
}

export function dateGrammar(formatter: Intl.DateTimeFormat, input: string): DateGrammar {
  let grammar = grammars.get(formatter);
  if (!grammar) {
    grammar = grammarForFormatter(formatter);
    grammars.set(formatter, grammar);
  }
  return grammar(input);
}
