import process from 'node:process';
import cldrLocales from 'cldr-core/availableLocales.json' with { type: 'json' };
import { afterEach, expect, it, vi } from 'vitest';
import { selectSweepLocales } from '../../__tests__/sweep-locales.js';
import { localeIndices } from '../../name/person-name-data.js';
import { gregorianDisplayAmbiguities } from '../date-display-ambiguities.js';
import { dateInputPattern } from '../date-input-pattern.js';
import { getDateTimeFormat } from '../date-time-format.js';
import type { CalendarDateFormatOptions } from '../index.js';
import {
  calendarDate,
  formatCalendarDate,
  formatDuration,
  parseCalendarDate,
  parseLocalTime,
} from '../index.js';
import { dateGrammar } from '../lenient-date.js';

const locales = selectSweepLocales(
  Intl.DateTimeFormat.supportedLocalesOf(Object.keys(localeIndices)),
);
const short = { calendar: 'gregory', dateStyle: 'short' } as const;
const numeric = {
  calendar: 'gregory',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
} as const satisfies CalendarDateFormatOptions;
const reference = calendarDate('2026-01-01');

const dates = ['2026-03-05', '2026-03-25', '2026-10-11', '2026-11-10'];

const englishLocales = Intl.DateTimeFormat.supportedLocalesOf(
  cldrLocales.availableLocales.full.filter((locale) => /^en(?:-|$)/u.test(locale)),
);

// @cpt-dod:cpt-frontx-locale-dod-dates-times-calendar-dates:p1
it.each(englishLocales)('gives each English date abbreviation one reading in %s', (locale) => {
  const formatter = new Intl.DateTimeFormat(locale, { ...numeric, timeZone: 'UTC' });
  const samples = Array.from({ length: 12 }, (_, month) => new Date(Date.UTC(2026, month, 5)));
  const pattern = dateInputPattern(formatter, samples);
  const { labels } = dateGrammar(formatter, '').prepare('', pattern);

  expect(labels.months.get('sept')).toEqual(new Set([9]));
  expect(labels.weekdays.has('sept')).toBe(false);
  for (const [label, weekday] of [
    ['tues', 2],
    ['weds', 3],
    ['thur', 4],
    ['thurs', 4],
  ] as const) {
    expect(labels.weekdays.get(label), label).toEqual(new Set([weekday]));
    expect(labels.months.has(label), label).toBe(false);
  }
});

it.each(locales)('uses native Gregorian and locale display in %s', (locale) => {
  const gregorian = new Intl.Locale(locale, { calendar: 'gregory' }).toString();
  for (const tag of [locale, gregorian]) {
    const styles = [{}, { dateStyle: 'short' }, { dateStyle: 'medium' }] as const;
    for (const options of styles) {
      const native = new Intl.DateTimeFormat(tag, { ...options, timeZone: 'UTC' });
      for (const date of dates) {
        expect(formatCalendarDate(tag, calendarDate(date), options)).toBe(
          native.format(new Date(date)),
        );
      }
    }
  }
});

// @cpt-dod:cpt-frontx-locale-dod-dates-times-calendar-dates:p1
it.each(locales)('round-trips explicit Gregorian editable dates in %s', (locale) => {
  for (const options of [short, numeric]) {
    for (const date of dates) {
      const text = formatCalendarDate(locale, calendarDate(date), options);
      for (const mode of ['strict', 'lenient'] as const) {
        expect(parseCalendarDate(locale, text, { ...options, mode }), text).toEqual({
          state: 'valid',
          value: date,
        });
      }
    }
  }
});

it.each(locales)('agrees across parsing modes for dates and times in %s', (locale) => {
  for (const referenceDate of [undefined, calendarDate('2026-03-05')]) {
    const options = { ...short, reference: referenceDate };
    const formatter = new Intl.DateTimeFormat(locale, { ...short, timeZone: 'UTC' });
    for (const date of ['1899-12-31', '1950-03-05', '1960-03-05', '2000-02-29', ...dates]) {
      const text = formatter.format(new Date(date));
      const strict = parseCalendarDate(locale, text, { ...options, mode: 'strict' });
      const lenient = parseCalendarDate(locale, text, options);
      if (strict.state === 'valid' && lenient.state === 'valid') {
        expect(lenient, text).toEqual(strict);
      }
    }
  }

  for (const hourCycle of ['h11', 'h12', 'h23', 'h24'] as const) {
    const options = { hour: 'numeric', minute: 'numeric', hourCycle } as const;
    const formatter = getDateTimeFormat(locale, { ...options, timeZone: 'UTC' });
    for (const time of ['00:00', '00:30', '12:00', '12:30', '23:59']) {
      const text = formatter.format(new Date(`2000-01-01T${time}Z`));
      const strict = parseLocalTime(locale, text, { ...options, mode: 'strict' });
      const lenient = parseLocalTime(locale, text, options);
      if (strict.state === 'valid' && lenient.state === 'valid') {
        expect(lenient, text).toEqual(strict);
      }
    }
  }
});

const pasteDates = Array.from({ length: 12 }, (_, month) =>
  ['05', '22'].map((day) => `2026-${String(month + 1).padStart(2, '0')}-${day}`),
).flat();

const utc = { calendar: 'gregory', timeZone: 'UTC' } as const;

const displayOptions = [
  ...(['short', 'medium', 'long', 'full'] as const).map((dateStyle) => ({ dateStyle })),
  ...(['numeric', '2-digit', 'short', 'long'] as const).flatMap((month) =>
    ([undefined, 'numeric'] as const).map((year) => ({ day: 'numeric' as const, month, year })),
  ),
  ...([undefined, 'numeric'] as const).map((year) => ({
    weekday: 'short' as const,
    day: 'numeric' as const,
    month: 'short' as const,
    year,
  })),
] satisfies CalendarDateFormatOptions[];

const displayLocales = selectSweepLocales(
  Intl.DateTimeFormat.supportedLocalesOf([...new Set([...Object.keys(localeIndices), 'zh-TW'])]),
);
const displayReference = calendarDate('2026-03-01');
const displayDates = Array.from({ length: 12 }, (_, index) =>
  ['03', '22'].map((day) => calendarDate(`2026-${String(index + 1).padStart(2, '0')}-${day}`)),
).flat();

const mixedNumericOrders = new Set(['en-ZA', 'es-PA', 'es-PR', 'om', 'om-KE', 'or']);
const sharedMonthWeekday = new Map([
  ['dav:Kaw 3', '2026-03-03'],
  ['lu:22 Lum', '2026-03-22'],
  ['mgh:Sab 22', '2026-03-22'],
  ['saq:Ong 3', '2026-03-03'],
]);

function competingDisplayReading(
  locale: string,
  fields: CalendarDateFormatOptions,
  value: string,
  text: string,
) {
  if (fields.year || fields.weekday || fields.dateStyle) return;
  if (fields.month === 'short') return sharedMonthWeekday.get(`${locale}:${text}`);
  const writtenMonth = value.slice(5, 7);
  const writtenDay = value.slice(8);
  if (
    (fields.month === 'numeric' || fields.month === '2-digit') &&
    mixedNumericOrders.has(locale) &&
    writtenDay <= '12' &&
    writtenDay !== writtenMonth
  ) {
    // These locales emit both day/month and month/day layouts across field widths.
    return `2026-${writtenDay}-${writtenMonth}`;
  }
}

it.each(displayLocales)(
  'reads Gregorian date displays in %s when they have one value',
  (locale) => {
    for (const fields of displayOptions) {
      for (const value of displayDates) {
        const text = formatCalendarDate(locale, value, { ...fields, calendar: 'gregory' });
        const competing = competingDisplayReading(locale, fields, value, text);
        const result = parseCalendarDate(locale, text, {
          calendar: 'gregory',
          reference: displayReference,
        });
        const context = JSON.stringify({ text, fields, value, competing });
        const withoutReference = parseCalendarDate(locale, text, { calendar: 'gregory' });
        if ('dateStyle' in fields || fields.year) {
          // A display that shows the year is a complete date and needs no reference.
          expect(withoutReference, `without reference: ${context}`).toEqual({
            state: 'valid',
            value,
          });
        } else if (withoutReference.state === 'valid') {
          expect(withoutReference.value, `without reference: ${context}`).toBe(value);
        }
        expect(result, context).toEqual(
          competing ? { state: 'invalid' } : { state: 'valid', value },
        );
      }
    }
  },
);

const displayWidths = ['numeric', '2-digit'] as const;
const displayMonths = [...displayWidths, 'narrow', 'short', 'long'] as const;
const displayYears = [undefined, ...displayWidths] as const;
const displayWeekdays = [undefined, 'narrow', 'short', 'long'] as const;
const displayEras = ['narrow', 'short', 'long'] as const;
const fullSweep = process.env.LOCALE_FULL_SWEEP === '1';

const displayFieldOptions = [
  ...displayMonths.flatMap((month, monthIndex) => {
    if (fullSweep) {
      return displayWidths.flatMap((day) =>
        displayYears.flatMap((year) =>
          displayWeekdays.map((weekday) => ({ month, day, year, weekday })),
        ),
      );
    }
    // Rotate day and year widths while keeping each month and weekday width.
    return displayWeekdays.map((weekday, weekdayIndex) => {
      const offset = monthIndex + weekdayIndex;
      return {
        month,
        weekday,
        day: displayWidths[offset % displayWidths.length],
        year: displayYears[offset % displayYears.length],
      };
    });
  }),
  ...(fullSweep
    ? displayEras.flatMap((era) =>
        displayWeekdays.map((weekday) => ({
          era,
          weekday,
          day: 'numeric' as const,
          month: 'short' as const,
          year: 'numeric' as const,
        })),
      )
    : []),
] satisfies CalendarDateFormatOptions[];

function gregorianDisplays(locale: string, values: readonly ReturnType<typeof calendarDate>[]) {
  const displays = new Map<string, Set<string>>();
  for (const fields of displayFieldOptions) {
    for (const value of values) {
      const text = formatCalendarDate(locale, value, { ...fields, calendar: 'gregory' });
      const valuesForText = displays.get(text) ?? new Set<string>();
      valuesForText.add(value);
      displays.set(text, valuesForText);
    }
  }
  return displays;
}

it.each(displayLocales)(
  'never reads a different date from Gregorian field displays in %s',
  (locale) => {
    // Alternate single- and double-digit days through the months, covering all weekdays.
    const sampledDates = displayDates.filter((_, index) => index % 4 === 0 || index % 4 === 3);
    const displays = gregorianDisplays(locale, sampledDates);
    const options = { calendar: 'gregory', reference: displayReference } as const;

    for (const [text, values] of displays) {
      const withoutReference = parseCalendarDate(locale, text, { calendar: 'gregory' });
      const context = JSON.stringify({ text, dates: [...values] });
      if (withoutReference.state === 'valid') {
        expect([withoutReference.value], `without reference: ${context}`).toEqual([...values]);
      }
      const result = parseCalendarDate(locale, text, options);
      if (values.size > 1) {
        // The exact same formatter text is a display of two different calendar dates.
        expect(result, `identical Gregorian displays: ${context}`).toEqual({ state: 'invalid' });
      } else if (result.state === 'valid') {
        expect(result.value, context).toBe([...values][0]);
      } else {
        expect(result.state, context).toBe('invalid');
      }
    }
    for (const value of [calendarDate('0001-01-03'), calendarDate('0123-01-03')]) {
      for (const month of [...displayWidths, 'narrow', 'short', 'long'] as const) {
        const text = formatCalendarDate(locale, value, {
          calendar: 'gregory',
          year: 'numeric',
          day: '2-digit',
          month,
        });
        for (const referenceDate of [value, undefined]) {
          const result = parseCalendarDate(locale, text, { ...options, reference: referenceDate });
          if (result.state === 'valid') expect(result.value, text).toBe(value);
          else expect(result.state, text).toBe('invalid');
        }
      }
    }
  },
);

const eraFieldOptions = displayEras.flatMap((era) =>
  [undefined, ...displayMonths].flatMap((month) =>
    [undefined, ...displayWidths].flatMap((day) =>
      displayYears.flatMap((year) =>
        displayWeekdays.map((weekday) => ({ era, month, day, year, weekday })),
      ),
    ),
  ),
);

it.each(fullSweep ? displayLocales : [])(
  'never reads a different date from Gregorian era layouts in %s',
  (locale) => {
    const displays = [
      { value: calendarDate('2000-01-03'), texts: new Set<string>() },
      { value: calendarDate('2026-01-01'), texts: new Set<string>() },
      { value: calendarDate('0000-03-19'), texts: new Set<string>() },
    ];
    for (const fields of eraFieldOptions) {
      // Intl can drop the requested era. Such outputs use the ordinary date grammar.
      const options = { ...fields, ...utc };
      if (!getDateTimeFormat(locale, options).resolvedOptions().era) continue;
      for (const { value, texts } of displays)
        texts.add(formatCalendarDate(locale, value, options));
    }

    for (const { value, texts } of displays) {
      const options = { calendar: 'gregory', reference: value } as const;
      for (const text of texts) {
        for (const referenceDate of [value, undefined]) {
          const result = parseCalendarDate(locale, text, { ...options, reference: referenceDate });
          const context = JSON.stringify({ text, value, reference: referenceDate ?? null });
          if (result.state === 'valid') expect(result.value, context).toBe(value);
          else expect(result.state, context).toBe('invalid');
        }
      }
    }
  },
);

const gregorianAcceptanceDates = Array.from({ length: 12 }, (_, index) =>
  calendarDate(`2050-${String(index + 1).padStart(2, '0')}-22`),
);

it.each(displayLocales)(
  'reads Gregorian field displays in %s when they have one value',
  (locale) => {
    // Both day and short year exceed 12. The short year also exceeds every day of month.
    const displays = gregorianDisplays(locale, gregorianAcceptanceDates);
    const roleAmbiguities = gregorianDisplayAmbiguities.get(locale) ?? {};
    for (const [text, [displayed, ...competing]] of Object.entries(roleAmbiguities)) {
      if (!fullSweep && !displays.has(text)) continue;
      expect(displays.get(text), `formatter display: ${text}`).toContain(displayed);
      expect(
        competing.some((date) => date !== displayed),
        `competing reading: ${text}`,
      ).toBe(true);
    }
    for (const [text, values] of displays) {
      const [value] = values;
      const competing = values.size > 1 ? [...values] : roleAmbiguities[text];
      const result = parseCalendarDate(locale, text, {
        calendar: 'gregory',
        reference: calendarDate(value),
      });
      const context = JSON.stringify({ text, value, competing });
      expect(result, context).toEqual(competing ? { state: 'invalid' } : { state: 'valid', value });
    }
  },
);

function* prefixAndSignCases(locale: string) {
  const formatters = (['long', 'short', 'narrow'] as const).map((month) => ({
    standalone: new Intl.DateTimeFormat(locale, { ...utc, month }),
    forms: (['numeric', '2-digit'] as const).map(
      (year) => new Intl.DateTimeFormat(locale, { ...utc, month, day: 'numeric', year }),
    ),
  }));
  const monthNames = new Map<string, Set<number>>();
  for (const { standalone, forms } of formatters) {
    for (let month = 0; month < 12; month += 1) {
      const date = new Date(Date.UTC(2026, month, 5));
      for (const name of [
        standalone.format(date),
        ...forms.map(
          (formatter) => formatter.formatToParts(date).find((part) => part.type === 'month')?.value,
        ),
      ]) {
        if (!name) continue;
        const spelling = name.replace(/\.$/u, '').toLocaleLowerCase(locale);
        const months = monthNames.get(spelling) ?? new Set<number>();
        months.add(month);
        monthNames.set(spelling, months);
      }
    }
  }
  const weekdays = (['long', 'short'] as const).map(
    (weekday) => new Intl.DateTimeFormat(locale, { ...numeric, timeZone: 'UTC', weekday }),
  );

  for (const date of pasteDates) {
    const instant = new Date(date);
    const cases = new Set<string>();
    for (const { standalone, forms } of formatters) {
      const standaloneMonth = standalone.format(instant);
      for (const formatter of forms) {
        const parts = formatter.formatToParts(instant);
        const names = [standaloneMonth, parts.find((part) => part.type === 'month')?.value ?? ''];
        for (const name of names) {
          const characters = [...name];
          for (let length = 3; length <= characters.length; length += 1) {
            const prefix = characters.slice(0, length).join('').trimEnd();
            const exactMonths = monthNames.get(
              prefix.replace(/\.$/u, '').toLocaleLowerCase(locale),
            );
            // A prefix that spells another complete month is a different input.
            if (
              [...prefix].length >= 3 &&
              (!exactMonths || exactMonths.has(instant.getUTCMonth()))
            ) {
              cases.add(
                parts.map((part) => (part.type === 'month' ? prefix : part.value)).join(''),
              );
            }
          }
        }
      }
    }

    for (const text of [date, ...weekdays.map((formatter) => formatter.format(instant))]) {
      cases.add(text);
      cases.add(`${text}.`);
      for (const { index } of text.matchAll(/\p{Nd}+/gu)) {
        for (const sign of ['+', '-', '−']) {
          cases.add(`${text.slice(0, index)}${sign}${text.slice(index)}`);
        }
      }
    }

    for (const text of cases) {
      yield { date, text };
    }
  }
}

it.each(locales)('never changes a date with a month prefix, weekday or sign in %s', (locale) => {
  for (const { date, text } of prefixAndSignCases(locale)) {
    const result = parseCalendarDate(locale, text, { reference });
    if (result.state === 'valid') {
      expect(result.value, text).toBe(date);
    } else {
      expect(result.state, text).toBe('invalid');
    }
  }
});

it.each([...new Set([...locales, 'es-PA'])])(
  'rejects disagreements between numeric width combinations in %s',
  (locale) => {
    const referenceDate = calendarDate('2026-08-15');
    const parseOptions = { calendar: 'gregory', reference: referenceDate } as const;
    const widths = ['numeric', '2-digit'] as const;
    const options: Intl.DateTimeFormatOptions[] = [{ dateStyle: 'short' }, { dateStyle: 'medium' }];
    for (const month of widths) {
      for (const day of widths) {
        options.push({ month, day });
        for (const year of widths) options.push({ year, month, day });
      }
    }
    for (const day of widths) options.push({ day });

    const readings = new Map<string, Set<string>>();
    for (const fields of options) {
      const formatter = new Intl.DateTimeFormat(locale, { ...utc, ...fields });
      const { numberingSystem } = formatter.resolvedOptions();
      const digits = new Intl.NumberFormat(locale, { numberingSystem, useGrouping: false });
      const zero = digits.format(0);
      for (const date of ['2026-03-05', '2026-05-03', '2026-10-11', '2026-11-10']) {
        const parts = formatter.formatToParts(new Date(date));
        if (!parts.some(({ type }) => type === 'day')) continue;
        const hasYear = parts.some(({ type }) => type === 'year');
        const month = parts.find(({ type }) => type === 'month');
        if (month && !/^\p{Nd}+$/u.test(month.value) && numberingSystem !== 'hanidec') continue;
        const expected = [
          hasYear ? date.slice(0, 4) : referenceDate.slice(0, 4),
          (month ? date : referenceDate).slice(5, 7),
          date.slice(8),
        ].join('-');

        const native = parts.map(({ value }) => value).join('');
        const unpadded = parts
          .map(({ type, value }) =>
            (type === 'month' || type === 'day') && value.startsWith(zero)
              ? value.slice(zero.length)
              : value,
          )
          .join('');
        for (const text of [native, unpadded]) {
          const values = readings.get(text) ?? new Set<string>();
          values.add(expected);
          readings.set(text, values);
        }
      }
    }

    if (locale === 'es-PA') expect(readings.get('5/3')?.size).toBe(2);
    for (const [text, values] of readings) {
      if (values.size > 1) {
        expect(parseCalendarDate(locale, text, parseOptions), text).toEqual({ state: 'invalid' });
      }
    }
  },
);

function* mismatchedWeekdayCases(locale: string) {
  const formatters = [
    { dateStyle: 'full' },
    { ...numeric, weekday: 'long', month: 'long' },
    { ...numeric, weekday: 'long' },
    { ...numeric, weekday: 'short' },
  ] as const;
  const sampleDates = pasteDates.map((date) => new Date(date));
  for (const options of formatters) {
    const formatter = new Intl.DateTimeFormat(locale, { ...options, ...utc });
    for (const date of sampleDates) {
      const wrongDay = new Date(date);
      wrongDay.setUTCDate(wrongDay.getUTCDate() + 1);
      const parts = formatter.formatToParts(date);
      const weekday = parts.find((part) => part.type === 'weekday');
      const wrongWeekday = formatter
        .formatToParts(wrongDay)
        .find((part) => part.type === 'weekday');
      if (weekday && wrongWeekday && weekday.value !== wrongWeekday.value) {
        const text = parts
          .map((part) => (part === weekday ? wrongWeekday.value : part.value))
          .join('');
        yield { text, options };
        yield { text: `${text}.`, options };
      }
    }
  }
}

it.each(locales)('rejects a mismatched native weekday in %s', (locale) => {
  for (const { text, options } of mismatchedWeekdayCases(locale)) {
    expect(parseCalendarDate(locale, text, { ...utc, ...options, reference }), text).toEqual({
      state: 'invalid',
    });
  }
});

it.each(locales)('never changes the date for any substituted weekday in %s', (locale) => {
  const value = calendarDate('2026-02-22');
  const formatter = new Intl.DateTimeFormat(locale, {
    ...numeric,
    timeZone: 'UTC',
    weekday: 'long',
  });
  const parts = formatter.formatToParts(new Date(value));
  for (let offset = 1; offset < 7; offset++) {
    const weekday = formatter
      .formatToParts(new Date(Date.UTC(2026, 1, 22 + offset)))
      .find(({ type }) => type === 'weekday');
    if (!weekday) continue;
    const text = parts
      .map((part) => (part.type === 'weekday' ? weekday.value : part.value))
      .join('');
    const result = parseCalendarDate(locale, text, { calendar: 'gregory', reference: value });
    if (result.state === 'valid') expect(result.value, text).toBe(value);
    else expect(result.state, text).toBe('invalid');
  }
});

const weekdaySweepLocales = fullSweep
  ? locales
  : locales.filter((locale) => ['ar', 'en-US', 'fr', 'ja', 'ky'].includes(locale));

it.each(weekdaySweepLocales)(
  'checks the weekday and every reading of a decorated ISO date in %s',
  (locale) => {
    const options = { calendar: 'gregory' } as const;
    const formatter = new Intl.DateTimeFormat(locale, {
      ...numeric,
      timeZone: 'UTC',
      weekday: 'long',
    });
    const partner = new Intl.Locale(locale).language === 'en' ? 'fr' : 'en-US';
    const transpositions = ['2026-01-07', '2026-07-01'] as const;
    const nativeDisplays = transpositions.map(
      (date) => [date, formatter.format(new Date(date))] as const,
    );
    for (const iso of fullSweep ? ['2026-02-22', ...transpositions] : ['2026-07-01']) {
      const value = calendarDate(iso);
      const date = new Date(value);
      const parts = formatter.formatToParts(date);
      const index = parts.findIndex(({ type }) => type === 'weekday');
      if (index < 0) continue;
      const label = parts[index].value;
      const nativeSeparator = parts[index === 0 ? 1 : index - 1];
      const separators =
        nativeSeparator?.type === 'literal' ? new Set([', ', nativeSeparator.value]) : [', '];
      for (const separator of separators) {
        for (const text of [`${label}${separator}${value}`, `${value}${separator}${label}`]) {
          const result = parseCalendarDate(locale, text, options);
          const competing = nativeDisplays.find(
            ([nativeDate, display]) => nativeDate !== value && display === text,
          );
          if (competing)
            expect(result, `${text}: ${value} or ${competing[0]}`).toEqual({ state: 'invalid' });
          else if (result.state === 'valid') expect(result.value, text).toBe(value);
          else expect(result.state, text).toBe('invalid');
        }
      }

      // A day greater than 12 leaves no valid month/day transposition.
      const fixed = calendarDate('2026-02-22');
      const correct = formatter
        .formatToParts(new Date(fixed))
        .find(({ type }) => type === 'weekday');
      if (correct && label !== correct.value) {
        for (const text of [`${label}, ${fixed}`, `${fixed}, ${label}`]) {
          expect(parseCalendarDate(locale, text, options), text).toEqual({ state: 'invalid' });
          expect(
            parseCalendarDate(locale, text, { ...options, inputLocales: [partner, locale] }),
            text,
          ).toEqual({ state: 'invalid' });
        }
      }
    }
  },
);

it.each(weekdaySweepLocales)(
  'requires both input languages to agree about shared weekdays in %s',
  (locale) => {
    const partner = new Intl.Locale(locale).language === 'fr' ? 'en-US' : 'fr';
    const labels = (tag: string) => {
      const formatter = new Intl.DateTimeFormat(tag, { weekday: 'narrow', timeZone: 'UTC' });
      return Array.from({ length: 7 }, (_, index) =>
        formatter.format(new Date(Date.UTC(2026, 2, index + 1))).toLocaleLowerCase(tag),
      );
    };
    const local = labels(locale);
    const other = labels(partner);
    for (const [index, label] of other.entries()) {
      if (!local.includes(label) || local[index] === label) continue;
      const date = new Date(Date.UTC(2026, 2, index + 1)).toISOString().slice(0, 10);
      const text = `${label}, ${date}`;
      const options = { calendar: 'gregory' } as const;
      // The local grammar may itself resolve a different role for the label.
      if (parseCalendarDate(locale, text, options).state !== 'invalid') continue;
      expect(
        parseCalendarDate(locale, text, { ...options, inputLocales: [partner, locale] }),
        text,
      ).toEqual({ state: 'invalid' });
    }
  },
);

it.each(locales)('never changes the date of decorated native or ISO text in %s', (locale) => {
  const formatters = [
    {},
    { calendar: 'gregory' },
    short,
    numeric,
    ...(['full', 'long', 'medium'] as const).map((dateStyle) => ({
      calendar: 'gregory' as const,
      dateStyle,
    })),
    { ...numeric, weekday: 'long', month: 'long' } as const,
  ]
    .map((options) => ({
      options,
      formatter: new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }),
    }))
    .filter(({ formatter }) => formatter.resolvedOptions().calendar === 'gregory');

  for (const date of pasteDates) {
    const texts = new Map<string, CalendarDateFormatOptions>([[date, {}]]);
    for (const { formatter, options } of formatters) {
      const text = formatter.format(new Date(date));
      if (!texts.has(text)) {
        texts.set(text, options);
      }
    }
    for (const [text, options] of texts) {
      const parseOptions = { ...options, reference };
      const baseline = parseCalendarDate(locale, text, parseOptions);
      for (const input of [
        text,
        `\u200e${text}\u200f`,
        `\u200f${text}\u061c`,
        ` \u200f${text}. \u200e`,
        `\u200b${text}\u200d`,
        `${text}\u200f\u200b`,
        ` ${text} `,
        `${text}.`,
        text.toLocaleLowerCase(locale),
        text.replaceAll(/\s+/gu, '   '),
      ]) {
        const result = parseCalendarDate(locale, input, parseOptions);
        const context = JSON.stringify({ date, input, options });
        expect(result.state, context).not.toBe('empty');
        if (baseline.state === 'invalid') expect(result, context).toEqual(baseline);
        if (result.state === 'valid') {
          expect(result.value, context).toBe(date);
        }
      }
    }
  }
});

const monthWidths = ['numeric', '2-digit', 'narrow', 'short', 'long'] as const;
const weekdayWidths = ['narrow', 'short', 'long'] as const;

function monthSpellingVariants(locale: string, value: Date) {
  const variants = new Map<string, Set<number>>();
  const normalize = (label: string) => label.replace(/\.$/u, '').toLocaleLowerCase(locale);
  const weekdays = new Set(
    weekdayWidths.flatMap((weekday) => {
      const formatter = new Intl.DateTimeFormat(locale, { ...utc, weekday });
      return Array.from({ length: 7 }, (_, index) =>
        normalize(formatter.format(new Date(Date.UTC(2026, 2, index + 1)))),
      );
    }),
  );
  for (const month of monthWidths) {
    for (const context of [{}, { year: '2-digit' }, { day: 'numeric', year: 'numeric' }] as const) {
      const formatter = new Intl.DateTimeFormat(locale, { ...utc, month, ...context });
      const resolved = formatter.resolvedOptions();
      if (!resolved.month || ('year' in context && !resolved.year)) continue;
      for (let index = 0; index < 12; index++) {
        const sample = new Date(value);
        sample.setUTCMonth(index, 5);
        const part = formatter.formatToParts(sample).find(({ type }) => type === 'month');
        if (!part) continue;
        const label = normalize(part.value);
        const months = variants.get(label) ?? new Set<number>();
        months.add(index);
        variants.set(label, months);
      }
    }
  }
  return [...variants]
    .filter(
      ([label, months]) =>
        months.size === 1 && months.has(value.getUTCMonth()) && !weekdays.has(label),
    )
    .map(([label]) => label);
}

it.each(locales)(
  'keeps normalized variants of ambiguous month/year output invalid in %s',
  (locale) => {
    const value = calendarDate('2026-03-26');
    const referenceDate = calendarDate('2026-08-05');
    const displayLocale = locale === 'en-US' ? 'fr' : 'en-US';

    const spellings = monthSpellingVariants(locale, new Date(value));
    for (const month of monthWidths) {
      const options = {
        calendar: 'gregory',
        month,
        year: '2-digit',
        reference: referenceDate,
      } as const;
      const formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' });
      const resolved = formatter.resolvedOptions();
      // A locale can omit a requested field, leaving no month/year reading to compare.
      if (resolved.year !== '2-digit' || !resolved.month) continue;
      const parts = formatter.formatToParts(new Date(value));
      const text = parts.map((part) => part.value).join('');
      const strict = parseCalendarDate(locale, text, { ...options, mode: 'strict' });
      const baseline = parseCalendarDate(locale, text, options);
      const inputOptions = { ...options, inputLocales: [locale] };
      const writtenMonth = parts.find(({ type }) => type === 'month')?.value;
      if (
        writtenMonth &&
        spellings.includes(writtenMonth.replace(/\.$/u, '').toLocaleLowerCase(locale))
      ) {
        for (const spelling of spellings) {
          const variant = parts
            .map(({ type, value: part }) => (type === 'month' ? spelling : part))
            .join('');
          expect(parseCalendarDate(locale, variant, options), variant).toEqual(baseline);
          expect(parseCalendarDate(displayLocale, variant, inputOptions), variant).toEqual(
            baseline,
          );
        }
      }
      if (strict.state !== 'valid' || baseline.state !== 'invalid') continue;

      const weekdayVariants = weekdayWidths.flatMap((weekday) => {
        const label = new Intl.DateTimeFormat(locale, { weekday, timeZone: 'UTC' }).format(
          new Date(value),
        );
        return [`${label}, ${text}`, `${text}, ${label}`];
      });
      const lastField = parts.findLastIndex(({ type }) => type !== 'literal');
      const punctuated = parts.flatMap(({ type }, index) => {
        if (type === 'literal' || index >= lastField) return [];
        return [',', ';'].map((punctuation) =>
          parts
            .map((part, partIndex) => part.value + (partIndex === index ? punctuation : ''))
            .join(''),
        );
      });
      for (const variant of [
        text,
        ...weekdayVariants,
        ...punctuated,
        `${text}.`,
        text.toLocaleLowerCase(locale),
        text.replaceAll(/\s+/gu, '   '),
        text.replaceAll(/([./-])(?=\p{Nd})/gu, ' $1 '),
        ...['.', '/', '-'].map((separator) =>
          text.replaceAll(/(?<=\p{Nd}) ?[./-] ?(?=\p{Nd})/gu, separator),
        ),
      ]) {
        expect(parseCalendarDate(locale, variant, options), variant).toEqual(baseline);
        expect(parseCalendarDate(displayLocale, variant, inputOptions), variant).toEqual(baseline);
      }
    }
  },
);

it.each([...new Set([...locales, 'ky'])])(
  'agrees across ASCII, native and mixed machine-date digits in %s',
  (locale) => {
    const ascii = '2026-03-05';
    for (const numberingSystem of ['arab', 'deva', 'hanidec']) {
      const tag = new Intl.Locale(locale, { numberingSystem }).toString();
      const formatter = new Intl.NumberFormat(tag, { useGrouping: false });
      const baseline = parseCalendarDate(tag, ascii);
      const digits = Array.from(
        { length: 10 },
        (_, digit) => formatter.formatToParts(digit).find((part) => part.type === 'integer')!.value,
      );
      const native = (text: string) => text.replaceAll(/[0-9]/gu, (digit) => digits[Number(digit)]);
      for (const text of [native(ascii), `${native('2026')}-03-05`, `2026-${native('03-05')}`]) {
        expect(parseCalendarDate(tag, text), `${tag}: ${text}`).toEqual(baseline);
      }
    }
  },
);

const fullStyleRegressionLocales = new Set(['ar', 'da', 'eu', 'hu', 'hy', 'ja', 'lt', 'mn']);

it.each([...new Set([...locales, ...fullStyleRegressionLocales])])(
  'never changes native full-style dates parsed with default options in %s',
  (locale) => {
    const formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeZone: 'UTC' });
    if (formatter.resolvedOptions().calendar !== 'gregory') return;

    for (const date of pasteDates) {
      const text = formatter.format(new Date(date));
      const result = parseCalendarDate(locale, text);
      if (result.state === 'valid' || fullStyleRegressionLocales.has(locale)) {
        expect(result, text).toEqual({ state: 'valid', value: date });
      } else {
        expect(result.state, text).toBe('invalid');
      }
    }
  },
);

it('rejects invalid expanded ISO and accepts the formatter fallback', () => {
  expect(parseCalendarDate('ja', '-000001-03-05')).toEqual({ state: 'invalid' });
  expect(parseCalendarDate('ky', '+002026-03-05.')).toEqual({ state: 'invalid' });
  const value = calendarDate('2026-03-05');
  const text = formatCalendarDate('ky', value, numeric);
  expect(parseCalendarDate('ky', text, numeric)).toEqual({ state: 'valid', value });
});

afterEach(() => vi.unstubAllGlobals());

const digitalTags = selectSweepLocales(
  Intl.NumberFormat.supportedLocalesOf([...Object.keys(localeIndices), 'zh-TW', 'zh-HK', 'zh-MO']),
).flatMap((locale) =>
  ['latn', 'arab', 'arabext', 'deva', 'beng'].map((numberingSystem) =>
    new Intl.Locale(locale, { numberingSystem }).toString(),
  ),
);

it.each(digitalTags)('matches native digital separators in %s', (locale) => {
  const style = 'digital';
  const native = new Intl.DurationFormat(locale, { style });
  const samples = [0, 125, 345].map((milliseconds) => {
    const duration = { hours: 1, minutes: 23, seconds: 45, milliseconds };
    const expected = native.format(duration);
    const number = new Intl.NumberFormat(locale, { useGrouping: false });
    const delta = new Intl.NumberFormat(locale, { maximumFractionDigits: 9 });
    // Some engines truncate 45.345 to 45.344999999. Allow only that exact seconds tail.
    const floatTail = delta.format(45.344999999);
    const output =
      milliseconds === 345 && expected.endsWith(floatTail)
        ? expected.slice(0, -floatTail.length) + number.format(45.345)
        : expected;
    return { duration, output };
  });

  vi.stubGlobal('Intl', Object.create(Intl, { DurationFormat: { value: undefined } }));

  for (const { duration, output } of samples) {
    expect(formatDuration(locale, duration, { style })).toBe(output);
  }
});

it.each(['fi', 'da', 'id'])(
  'inherits the digital time separator under a Devanagari override in %s',
  (locale) => {
    const tag = `${locale}-u-nu-deva`;
    const options = { style: 'digital' } as const;
    const duration = { minutes: 2, seconds: 4, milliseconds: 50 };
    const expected = new Intl.DurationFormat(tag, options).format(duration);

    vi.stubGlobal('Intl', Object.create(Intl, { DurationFormat: { value: undefined } }));

    expect(formatDuration(tag, duration, options)).toBe(expected);
  },
);

it.each(locales)('preserves the intended value of unpadded and partial dates in %s', (locale) => {
  for (const date of dates) {
    for (const options of [
      numeric,
      { ...numeric, month: 'long' },
      { ...numeric, year: undefined },
      { ...numeric, year: undefined, month: undefined },
    ] as const) {
      const parts = new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).formatToParts(
        new Date(date),
      );
      const text = parts
        .map((part) =>
          part.type === 'day' || part.type === 'month'
            ? part.value.replace(/^0(?=\d)/u, '')
            : part.value,
        )
        .join('');
      const result = parseCalendarDate(locale, text, {
        calendar: 'gregory',
        reference: calendarDate(date),
      });
      if (result.state === 'valid') expect(result.value, text).toBe(date);
      else expect(result.state).toBe('invalid');
    }
  }
});
