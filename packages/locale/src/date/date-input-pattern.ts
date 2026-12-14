import { formatterDigits, patternLiteral, pasteSpaces } from '../internal/format-pattern.js';
import { createBoundedCache } from '../internal/intl-cache.js';
import { datePartsReader } from './date-format-parts.js';
import {
  addMonthLabel,
  dateBodyWithoutWeekday,
  dateDayField,
  dateLabelSource,
  dateLabelWidth,
  dateLiteralSource,
  dateMonthSource,
  isDateSeparator,
  normalizeDateInput,
  normalizeDatePart,
  readDateMonth,
  weekdayNames,
  withoutWeekday,
} from './date-input-normalization.js';
import type { DateLabels, DateLabelValues } from './date-input-normalization.js';

type Part = Intl.DateTimeFormatPart;
type Fields = ReadonlyMap<Part['type'], string>;

const paddedFields = new Set<Part['type']>(['year', 'day', 'month', 'hour', 'minute', 'second']);
const digits = /^\d+$/u;
const numericFieldWidth = 6;

type Templates = Map<string, { expression: RegExp; fields: Part['type'][] }>;
const layoutCache = createBoundedCache<readonly Part[][]>();

function widthLayouts(formatter: Intl.DateTimeFormat, parts: readonly Part[], probe: Date) {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-retain-configured-layout
  const { locale, calendar, numberingSystem, timeZone, era } = formatter.resolvedOptions();
  const fields = parts.filter(({ type }) => type !== 'literal').map(({ type }) => type);
  const variants = {
    month: ['numeric', '2-digit', 'narrow', 'short', 'long'],
    weekday: ['narrow', 'short', 'long'],
    year: ['numeric', '2-digit'],
    day: ['numeric', '2-digit'],
  } as const;
  const key = JSON.stringify([
    locale,
    calendar,
    numberingSystem,
    timeZone,
    era,
    [...fields].sort(),
  ]);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-retain-configured-layout
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-retain-configured-layout
  return layoutCache(key, () => {
    let options: Intl.DateTimeFormatOptions[] = [
      {
        calendar,
        numberingSystem,
        timeZone,
        era: era as Intl.DateTimeFormatOptions['era'],
      },
    ];
    for (const [field, widths] of Object.entries(variants)) {
      if (fields.includes(field as Part['type'])) {
        options = options.flatMap((format) =>
          widths.map((width) => ({ ...format, [field]: width })),
        );
      }
    }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-retain-configured-layout
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-retain-configured-layout
    const fieldSet = [...fields].sort().join();
    return options
      .flatMap((format) => {
        const variant = new Intl.DateTimeFormat(locale, format);
        const resolved = variant.resolvedOptions();
        // Some Intl patterns omit requested fields. They supply no layout for this set.
        const omitsField = fields.some(
          (field) =>
            Object.hasOwn(variants, field) &&
            resolved[field as keyof typeof variants] === undefined,
        );
        return omitsField ? [] : [variant.formatToParts(probe)];
      })
      .filter(
        (layout) =>
          layout
            .filter(({ type }) => type !== 'literal')
            .map(({ type }) => type)
            .sort()
            .join() === fieldSet,
      );
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-retain-configured-layout
  });
}

export type DateInputPattern = {
  readonly read: (
    text: string,
    labels?: DateLabels,
    omitWeekday?: boolean,
  ) => IterableIterator<Fields>;
  readonly writes: (text: string, date: Date) => boolean;
  readonly matchesEra: (
    era: string,
    year: string | undefined,
    date: Date,
    shortYear?: boolean,
  ) => boolean;
  readonly monthNames: DateLabelValues;
  readonly weekdayNames: DateLabelValues;
  readonly partialMonthYearBodies: (fields: Fields, labels: DateLabels) => Iterable<string>;
  readonly weekdaySpellings: (
    text: string,
    labels: DateLabels,
  ) => Iterable<{ body: string; weekday: string }>;
  readonly dayField: ReturnType<typeof dateDayField>;
  readonly maxLength: number;
  readonly twoDigitYear: boolean;
  readonly decode: (text: string) => string;
};

export function dateInputPattern(
  formatter: Intl.DateTimeFormat,
  samples: readonly Date[],
): DateInputPattern {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-compile-configured-grammar
  const { locale, numberingSystem } = formatter.resolvedOptions();
  const decode = formatterDigits(locale, numberingSystem);
  const zero = formatterDigitsZero(locale, numberingSystem);
  const partsFor = datePartsReader(formatter);
  const partsBySample = samples.map(partsFor);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-compile-configured-grammar
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-bound-date-layout-matching
  const fieldWidths = new Map<Part['type'], number>();
  for (const parts of partsBySample) {
    for (const { type, value } of parts) {
      const width = Math.max(value.length, value.toLocaleLowerCase(locale).length);
      let lenientWidth = width;
      if (digits.test(decode(value))) lenientWidth = Math.max(width, numericFieldWidth);
      if (type === 'month' && /\p{L}/u.test(value) && !value.endsWith('.')) lenientWidth++;
      if (type === 'literal' && isDateSeparator(value)) lenientWidth = Math.max(width, 3);
      fieldWidths.set(type, Math.max(fieldWidths.get(type) ?? 0, lenientWidth));
    }
  }
  const maxLength = Math.max(
    ...partsBySample.map((parts) =>
      parts.reduce((length, part) => length + (fieldWidths.get(part.type) ?? 0), 0),
    ),
  );
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-bound-date-layout-matching
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-compile-configured-grammar
  const dayField = dateDayField(locale);
  const sampleYear = partsBySample[0].find(({ type }) => type === 'year')?.value;
  function compile(layouts: readonly Part[][], labels?: DateLabels, omitWeekday?: boolean) {
    const templates: Templates = new Map();
    for (const sample of layouts) {
      const parts = omitWeekday ? withoutWeekday(sample) : sample;
      const fields: Part['type'][] = [];
      const source = parts
        .map(({ type, value }, index) => {
          if (type === 'literal' || type === 'timeZoneName') {
            if (!labels) return patternLiteral(decode(value));
            return type === 'literal'
              ? dateLiteralSource(parts, index, locale, decode)
              : patternLiteral(normalizeDatePart(decode(value), index, parts.length, locale));
          }
          fields.push(type);
          if (labels) {
            if (type === 'month') return `(${dateMonthSource(labels.months)})`;
            if (type === 'weekday') return `((?:${dateLabelSource(labels.weekdays)})\\.?)`;
            if (type === 'day') return `(${dayField.source})`;
          }
          return digits.test(decode(value)) ? `(\\d{1,${numericFieldWidth}})` : '(.+?)';
        })
        .join('');
      const key = labels ? JSON.stringify([source, fields]) : source;
      if (!templates.has(key)) {
        const flags = labels && fields.includes('weekday') ? 'du' : 'u';
        templates.set(key, { expression: new RegExp(`^${source}$`, flags), fields });
      }
    }

    return templates;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-compile-configured-grammar
  }
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
  const exact = compile(partsBySample);
  let normalizedLayouts: readonly Part[][] | undefined;
  const normalizedTemplates = new WeakMap<DateLabels, Templates>();
  const templatesWithoutWeekday = new WeakMap<DateLabels, Templates>();
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
  let configuredMonths: DateLabelValues | undefined;
  let configuredWeekdays: DateLabelValues | undefined;
  const hasWeekday = partsBySample.some((parts) => parts.some(({ type }) => type === 'weekday'));

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-retain-configured-layout
  function dateLayouts() {
    return (normalizedLayouts ??= [
      ...partsBySample,
      ...widthLayouts(formatter, partsBySample[0], samples[0]),
    ]);
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-retain-configured-layout

  function lenientTemplates(labels: DateLabels, omitWeekday?: boolean): Templates {
    const cache = omitWeekday ? templatesWithoutWeekday : normalizedTemplates;
    let templates = cache.get(labels);
    if (!templates) {
      templates = compile(dateLayouts(), labels, omitWeekday);
      cache.set(labels, templates);
    }
    return templates;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
  }

  function recognized(fields: Fields, labels: DateLabels) {
    const month = fields.get('month');
    const weekday = fields.get('weekday');
    const day = fields.get('day');
    return (
      (month === undefined || readDateMonth(month, labels.months) !== undefined) &&
      (weekday === undefined || labels.weekdays.has(normalizeDateInput(weekday))) &&
      (day === undefined || !Number.isNaN(dayField.read(day)))
    );
  }

  return {
    decode,
    maxLength,
    dayField,
    twoDigitYear: sampleYear !== undefined && decode(sampleYear) === '06',
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
    get monthNames() {
      if (!configuredMonths) {
        const months = new Map<string, Set<number>>();
        for (const [index, parts] of partsBySample.entries()) {
          const label = parts.find(({ type }) => type === 'month')?.value;
          if (label) {
            const spelling = normalizeDateInput(decode(label)).toLocaleLowerCase(locale);
            addMonthLabel(months, spelling, samples[index].getUTCMonth() + 1);
          }
        }
        configuredMonths = months;
      }
      return configuredMonths;
    },
    get weekdayNames() {
      configuredWeekdays ??= hasWeekday ? weekdayNames(formatter, partsFor) : new Map();
      return configuredWeekdays;
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-derive-date-grammar
    },
    *read(text, labels, omitWeekday) {
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-bound-date-layout-matching
      if (
        labels &&
        text.length > maxLength + dateLabelWidth(labels.months) + dateLabelWidth(labels.weekdays)
      )
        return;
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-bound-date-layout-matching
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-local-date
      const templates = labels ? lenientTemplates(labels, omitWeekday) : exact;
      const input = labels ? text : decode(text);
      for (const { expression, fields } of templates.values()) {
        const match = expression.exec(input);
        if (!match) continue;
        const values = new Map(fields.map((field, index) => [field, match[index + 1]]));
        if (!labels || recognized(values, labels)) yield values;
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-local-date
      // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
      }
    },
    *partialMonthYearBodies(fields, labels) {
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-reject-projected-conflict
      const month = fields.get('month');
      const year = fields.get('year');
      if (fields.size !== 2 || !month || year?.length !== 2 || Number(year) > 31) return;
      const months = readDateMonth(month, labels.months);
      if (months?.size !== 1) return;
      const [number] = months;
      const spellings = [
        String(number),
        String(number).padStart(2, '0'),
        ...[...labels.months]
          .filter(([, values]) => values.size === 1 && values.has(number))
          .map(([name]) => name),
      ];
      const bodies = new Set<string>();
      for (const layout of dateLayouts()) {
        const parts = withoutWeekday(layout);
        for (const spelling of spellings) {
          const body = parts
            .map(({ type, value }) =>
              type === 'month' ? spelling : type === 'year' ? year : decode(value),
            )
            .join('');
          bodies.add(normalizeDateInput(body).toLocaleLowerCase(locale));
        }
      }
      yield* bodies;
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-reject-projected-conflict
    },
    *weekdaySpellings(text, labels) {
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-bound-date-layout-matching
      if (
        !hasWeekday ||
        text.length > maxLength + dateLabelWidth(labels.months) + dateLabelWidth(labels.weekdays)
      )
        return;
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-bound-date-layout-matching
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-consider-roles
      for (const { expression, fields } of lenientTemplates(labels).values()) {
        const index = fields.indexOf('weekday') + 1;
        if (index === 0) continue;
        const match = expression.exec(text);
        const ranges = match?.indices;
        const weekday = ranges?.[index];
        if (!ranges || !weekday) continue;
        const dateFields = ranges
          .slice(1)
          .filter(
            (range, partIndex): range is [number, number] =>
              range !== undefined && partIndex + 1 !== index,
          );
        const body = dateBodyWithoutWeekday(text, weekday, dateFields);
        if (body && match) {
          const values = new Map(fields.map((field, partIndex) => [field, match[partIndex + 1]]));
          if (recognized(values, labels)) {
            yield { body, weekday: match[index] };
          }
        }
      }
      // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-consider-roles
    },
    matchesEra(era, year, date, shortYear) {
      const parts = partsFor(date);
      const formattedEra = parts.find(({ type }) => type === 'era')?.value;
      if (
        !formattedEra ||
        normalizeDateInput(formattedEra).toLocaleLowerCase(locale) !== normalizeDateInput(era)
      )
        return false;
      if (year === undefined) return true;
      const displayedYear = parts.find(({ type }) => type === 'year')?.value;
      if (displayedYear === undefined) return false;
      const numericYear = Number(decode(displayedYear));
      return Number(year) === (shortYear ? numericYear % 100 : numericYear);
    },
    writes(text, date) {
      const parts = partsFor(date);
      const input = pasteSpaces(text);
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-strict-time-readings
      for (const ascii of [false, true]) {
        const source = parts
          .map(({ type, value }) => {
            const numeric = decode(value);
            if (paddedFields.has(type) && digits.test(numeric)) {
              const unpadded = String(Number(numeric));
              const accepted = [unpadded, unpadded.padStart(2, '0')];
              if (ascii) {
                return `(?:${accepted.join('|')})`;
              }
              const unpaddedNative =
                numeric === unpadded ? value : [...value].slice(-unpadded.length).join('');
              return unpadded.length < 2
                ? `(?:${patternLiteral(zero)})?${patternLiteral(unpaddedNative)}`
                : patternLiteral(unpaddedNative);
            }
            return patternLiteral(ascii ? numeric : value);
          })
          .join('');
        if (new RegExp(`^${source}$`, 'u').test(input)) {
          return true;
        }
      }
      return false;
      // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-local-time:p1:inst-strict-time-readings
      // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
    },
  };
}

function formatterDigitsZero(locale: string, numberingSystem: string): string {
  return (
    new Intl.NumberFormat(locale, { numberingSystem, useGrouping: false })
      .formatToParts(0)
      .find(({ type }) => type === 'integer')?.value ?? '0'
  );
}
