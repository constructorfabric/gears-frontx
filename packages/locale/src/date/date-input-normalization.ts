import { formatterDigits, patternLiteral } from '../internal/format-pattern.js';
import { trimTrailingPunctuation } from './trim-punctuation.js';

const separator = /^[./-]$/u;
const digits = /^\d+$/u;
export const dateSeparatorSource = ' ?[./-] ?';

export function normalizeDateInput(text: string): string {
  // A format control between digits is a boundary, even when other controls surround it.
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-normalize-date
  return trimTrailingPunctuation(
    text
      .replaceAll(/(?<=[\p{N}\p{L}])\p{Cf}+(?=[\p{N}\p{L}])/gu, '\ufffd')
      .replaceAll(/\p{Cf}/gu, '')
      .trimStart(),
  )
    .replaceAll(/(?<=[^\s,;])[,;](?=\s)/gu, '')
    .replaceAll(/\s+/gu, ' ');
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-normalize-date
}

export function normalizeDatePart(
  value: string,
  index: number,
  length: number,
  locale: string,
): string {
  // Retain interior separators while normalizing each formatter part.
  const prefix = index === 0 ? '' : '_';
  const suffix = index === length - 1 ? '' : '_';
  const text = normalizeDateInput(prefix + value + suffix).toLocaleLowerCase(locale);
  return text.slice(prefix.length, text.length - suffix.length);
}

export function normalizeYearPadding(text: string): string {
  // Retain at least four digits so a literal year never becomes a century suffix.
  return text.replaceAll(/(?<!\d)0+(?=\d{4})/gu, '');
}

export function isDateSeparator(text: string): boolean {
  return separator.test(text.replaceAll(/\p{Cf}/gu, '').trim());
}

export function isNumericDateSeparator(
  parts: readonly Intl.DateTimeFormatPart[],
  index: number,
  decode: (text: string) => string,
): boolean {
  return (
    isDateSeparator(parts[index].value) &&
    digits.test(decode(parts[index - 1]?.value ?? '')) &&
    digits.test(decode(parts[index + 1]?.value ?? ''))
  );
}

// @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-normalize-date
export function dateLiteralSource(
  parts: readonly Intl.DateTimeFormatPart[],
  index: number,
  locale: string,
  decode: (text: string) => string,
): string {
  if (isNumericDateSeparator(parts, index, decode)) return dateSeparatorSource;
  const normalized = normalizeDatePart(decode(parts[index].value), index, parts.length, locale);
  if (isDateSeparator(normalized)) return ` ?${patternLiteral(normalized.trim())} ?`;
  return patternLiteral(normalized);
}
// @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-normalize-date

export function stripMonthPeriod(text: string): string {
  return text.replace(/\.$/u, '');
}

export function dateDayField(locale: string) {
  const { language } = new Intl.Locale(locale);
  const suffix = { en: '(?:st|nd|rd|th)?', fr: '(?:er)?', es: 'º?' }[language] ?? '';
  const source = `\\d{1,2}${suffix}`;
  const ordinal = language === 'en' ? new Intl.PluralRules(locale, { type: 'ordinal' }) : undefined;
  const suffixes: Partial<Record<Intl.LDMLPluralRule, string>> = {
    one: 'st',
    two: 'nd',
    few: 'rd',
    other: 'th',
  };
  return {
    source,
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-local-date
    read(field: string): number {
      const match = /^(\d{1,2})(.*)$/u.exec(field);
      if (!match) return Number.NaN;
      const day = Number(match[1]);
      const ending = match[2];
      if (!ending || ending === 'º' || (ending === 'er' && day === 1)) return day;
      return ordinal && ending === suffixes[ordinal.select(day)] ? day : Number.NaN;
    // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-local-date
    },
  };
}

export type DateLabelValues = ReadonlyMap<string, ReadonlySet<number>>;

export function weekdayNames(
  formatter: Intl.DateTimeFormat,
  partsFor = (date: Date) => formatter.formatToParts(date),
): DateLabelValues {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
  const { locale, numberingSystem } = formatter.resolvedOptions();
  const decode = formatterDigits(locale, numberingSystem);
  const names = new Map<string, Set<number>>();
  for (let weekday = 0; weekday < 7; weekday++) {
    const date = new Date(Date.UTC(2026, 2, 1 + weekday));
    const label = partsFor(date).find(({ type }) => type === 'weekday')?.value;
    if (!label) continue;
    const spelling = normalizeDateInput(decode(label)).toLocaleLowerCase(locale);
    const days = names.get(spelling) ?? new Set<number>();
    days.add(weekday);
    names.set(spelling, days);
  }
  return names;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
}

export function mergeDateLabels(...lexicons: readonly DateLabelValues[]): DateLabelValues {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
  const merged = new Map<string, Set<number>>();
  for (const lexicon of lexicons) {
    for (const [spelling, weekdays] of lexicon) {
      const days = merged.get(spelling) ?? new Set<number>();
      for (const weekday of weekdays) days.add(weekday);
      merged.set(spelling, days);
    }
  }
  return merged;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
}

export type DateLabels = {
  readonly months: DateLabelValues;
  readonly weekdays: DateLabelValues;
};

export function readDateMonth(
  field: string,
  labels: DateLabelValues,
): ReadonlySet<number> | undefined {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-local-date
  const spelling = stripMonthPeriod(field);
  return /^\d{1,2}$/u.test(spelling) ? new Set([Number(spelling)]) : labels.get(spelling);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-read-local-date
}

const labelSources = new WeakMap<DateLabelValues, string>();

export function dateLabelSource(labels: DateLabelValues): string {
  let source = labelSources.get(labels);
  if (source === undefined) {
    source = [...labels.keys()]
      .sort((left, right) => right.length - left.length)
      .map(patternLiteral)
      .join('|');
    labelSources.set(labels, source);
  }
  return source;
}

export function dateMonthSource(labels: DateLabelValues): string {
  const names = dateLabelSource(labels);
  return names ? `(?:${names}|\\d{1,2})\\.?` : '\\d{1,2}\\.?';
}

const labelWidths = new WeakMap<DateLabelValues, number>();

export function dateLabelWidth(labels: DateLabelValues): number {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-bound-date-layout-matching
  let width = labelWidths.get(labels);
  if (width === undefined) {
    width = Math.max(3, ...[...labels.keys()].map((name) => name.length + 1));
    labelWidths.set(labels, width);
  }
  return width;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-bound-date-layout-matching
}

export function addMonthLabel(months: Map<string, Set<number>>, label: string, month: number) {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
  if (!/\p{L}/u.test(label)) return;
  const values = months.get(label) ?? new Set<number>();
  values.add(month);
  months.set(label, values);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-collect-date-labels
}

export type DateInputForm = {
  readonly body: string;
  readonly nativeWeekdayMatches?: readonly RegExpExecArray[];
  readonly weekdays?: ReadonlySet<number>;
};

export function matchesDateWeekday(date: string, weekdays?: ReadonlySet<number>): boolean {
  return !weekdays || weekdays.has(new Date(date).getUTCDay());
}

type FieldSpan = [from: number, to: number];

export function dateBodyWithoutWeekday(
  text: string,
  [from, to]: FieldSpan,
  dateFields: readonly FieldSpan[],
): string | undefined {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-isolate-weekday
  if (!dateFields.length) return undefined;
  const start = Math.min(...dateFields.map(([begin]) => begin));
  const end = Math.max(...dateFields.map(([, finish]) => finish));
  if (from < start) return text.slice(start);
  if (to >= end) return text.slice(0, end);
  const nextField = Math.min(...dateFields.map(([begin]) => (begin >= to ? begin : Infinity)));
  return normalizeDateInput(text.slice(0, from) + text.slice(nextField));
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-isolate-weekday
}

export function withoutWeekday(parts: readonly Intl.DateTimeFormatPart[]) {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-isolate-weekday
  const weekday = parts.findIndex(({ type }) => type === 'weekday');
  if (weekday === -1) return parts;
  const before = parts.slice(0, weekday);
  const after = parts.slice(weekday + 1);
  const firstField = after.findIndex(({ type }) => type !== 'literal');
  const lastField = before.findLastIndex(({ type }) => type !== 'literal');
  if (lastField === -1) return after.slice(Math.max(firstField, 0));
  if (firstField === -1) return before.slice(0, lastField + 1);
  return [...before, ...after.slice(firstField)];
  // @cpt-end:cpt-frontx-locale-algo-dates-times-lenient-date:p1:inst-isolate-weekday
}
