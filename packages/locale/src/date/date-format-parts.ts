import { formatterDigits, patternLiteral, pasteSpaces } from '../internal/format-pattern.js';

type Part = Intl.DateTimeFormatPart;
type ReadParts = (date: Date) => Part[];

const readers = new WeakMap<Intl.DateTimeFormat, ReadParts>();
const probe = new Date(Date.UTC(2026, 2, 19));
// The same month, day, and weekday, with a different year at both widths.
const otherYear = new Date(Date.UTC(2054, 2, 19));

function hiddenYearParts(formatter: Intl.DateTimeFormat): ReadParts | undefined {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
  const { locale, calendar, numberingSystem, era, year, weekday } = formatter.resolvedOptions();
  if (!era || year || (calendar !== 'gregory' && calendar !== 'iso8601')) return;
  const text = pasteSpaces(formatter.format(probe));
  if (text === pasteSpaces(formatter.format(otherYear))) return;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings

  // Intl can print an appended year that is absent from resolvedOptions.
  // Some engines cannot return parts for that layout. Probe its numeric fields
  // with distinct month, day and year values, then retain the written literals.
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-identify-hidden-year-fields
  const base = { calendar, numberingSystem, timeZone: 'UTC' };
  const decode = formatterDigits(locale, numberingSystem);
  const numberFormat = new Intl.NumberFormat(locale, { numberingSystem, useGrouping: false });
  const digits = [...numberFormat.format(9876543210)].map(patternLiteral).join('|');
  const numericSource = `(?:${digits})+`;
  const eraFormatter = new Intl.DateTimeFormat(locale, {
    ...base,
    era: era as Intl.DateTimeFormatOptions['era'],
    year: 'numeric',
  });
  const eraLabel = eraFormatter.formatToParts(probe).find((part) => part.type === 'era')?.value;
  const weekdayLabel = weekday
    ? new Intl.DateTimeFormat(locale, {
        ...base,
        weekday: weekday as Intl.DateTimeFormatOptions['weekday'],
      }).format(probe)
    : undefined;
  const numerics = [...text.matchAll(new RegExp(numericSource, 'gu'))].map((match) => ({
    value: match[0],
    offset: match.index,
    decoded: Number(decode(match[0])),
  }));
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-identify-hidden-year-fields
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-identify-hidden-year-fields
  const spans: { readonly type: Part['type']; readonly value: string; readonly offset: number }[] =
    [];
  for (const [type, label] of [
    ['era', eraLabel],
    ['weekday', weekdayLabel],
  ] as const) {
    if (!label) continue;
    const value = pasteSpaces(label);
    const offset = text.indexOf(value);
    if (offset === -1) return () => [];
    spans.push({ type, value, offset });
  }
  for (const [type, values] of [
    ['day', [19]],
    ['month', [3]],
    ['year', [26, 2026]],
  ] as const) {
    const field = numerics.find(({ decoded }) => values.some((value) => value === decoded));
    if (!field) return () => [];
    spans.push({ type, value: field.value, offset: field.offset });
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-identify-hidden-year-fields
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-recover-hidden-year-parts
  const parts: Part[] = [];
  let end = 0;
  for (const { type, value, offset } of spans.sort((left, right) => left.offset - right.offset)) {
    if (offset < end) return () => [];
    if (offset > end) parts.push({ type: 'literal', value: text.slice(end, offset) });
    parts.push({ type, value });
    end = offset + value.length;
  }
  if (end < text.length) parts.push({ type: 'literal', value: text.slice(end) });
  const source = parts
    .map(({ type, value }) => {
      if (type === 'literal') return `(${patternLiteral(value)})`;
      if (type === 'month' || type === 'day' || type === 'year') return `(${numericSource})`;
      return '(.+?)';
    })
    .join('');
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
  const expression = new RegExp(`^${source}$`, 'u');
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-recover-hidden-year-parts
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-recover-hidden-year-parts
  return (date) => {
    const match = expression.exec(pasteSpaces(formatter.format(date)));
    return match ? parts.map(({ type }, index) => ({ type, value: match[index + 1] })) : [];
  };
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-recover-hidden-year-parts
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
}

export function datePartsReader(formatter: Intl.DateTimeFormat): ReadParts {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
  let read = readers.get(formatter);
  if (!read) {
    read = hiddenYearParts(formatter) ?? ((date) => formatter.formatToParts(date));
    readers.set(formatter, read);
  }
  return read;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-strict-date-readings
}
