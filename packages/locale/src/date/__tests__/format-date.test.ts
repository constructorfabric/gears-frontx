import { describe, expect, it } from 'vitest';
import {
  calendarDate,
  formatCalendarDate,
  formatDate,
  formatDateRange,
  formatDateToParts,
  parseCalendarDate,
} from '../index.js';

// @cpt-dod:cpt-frontx-locale-dod-dates-times-instants:p1
describe('instant formatting', () => {
  const options = { dateStyle: 'medium', timeZone: 'America/Los_Angeles' } as const;
  const start = Date.UTC(2026, 2, 15, 2);
  const end = new Date(Date.UTC(2026, 2, 19, 2));

  it('formats epoch milliseconds using native locale and time zone conventions', () => {
    expect(formatDate(['zz-ZZ', 'fr-FR'], start, options)).toBe(
      new Intl.DateTimeFormat('fr-FR', options).format(start),
    );
  });

  it('formats a date into Intl parts', () => {
    expect(formatDateToParts('fr-FR', end, options)).toEqual(
      new Intl.DateTimeFormat('fr-FR', options).formatToParts(end),
    );
  });

  it('formats an inclusive pair of instants using Intl range formatting', () => {
    expect(formatDateRange('fr-FR', start, end, options)).toBe(
      new Intl.DateTimeFormat('fr-FR', options).formatRange(start, end),
    );
  });

  it('rejects invalid instants', () => {
    const invalid = new Date(Number.NaN);
    expect(() => formatDate('en', invalid)).toThrow(RangeError);
    expect(() => formatDateToParts('en', invalid)).toThrow(RangeError);
    expect(() => formatDateRange('en', start, invalid)).toThrow(RangeError);
  });
});

// @cpt-dod:cpt-frontx-locale-dod-dates-times-calendar-dates:p1
describe(formatCalendarDate, () => {
  it.each(['0000-02-29', '0001-01-01', '0050-03-01', '0099-12-31'])(
    'keeps the original UTC calendar date for %s',
    (isoDate) => {
      const options = {
        calendar: 'gregory',
        era: 'short',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      } as const;
      const expected = new Intl.DateTimeFormat('en-GB', { ...options, timeZone: 'UTC' }).format(
        new Date(`${isoDate}T00:00:00Z`),
      );

      expect(formatCalendarDate('en-GB', calendarDate(isoDate), options)).toBe(expected);
    },
  );

  it.each(['de-DE', 'th-TH'])('round-trips an editable Gregorian date in %s', (locale) => {
    const value = calendarDate('2026-03-15');
    const editable = formatCalendarDate(locale, value, {
      calendar: 'gregory',
      dateStyle: 'medium',
    });

    expect(
      parseCalendarDate(locale, editable, { calendar: 'gregory', dateStyle: 'medium' }),
    ).toEqual({
      state: 'valid',
      value,
    });
  });

  it.each([
    ['1985-01-02', '01/02/85'],
    ['2085-01-02', '2085-01-02'],
  ])('round-trips an editable two-digit year for %s', (date, text) => {
    const value = calendarDate(date);
    const options = {
      calendar: 'gregory',
      year: '2-digit',
      month: '2-digit',
      day: '2-digit',
    } as const;
    const formatted = formatCalendarDate('en-US', value, options);
    expect(formatted).toBe(text);
    expect(parseCalendarDate('en-US', formatted, options)).toEqual({ state: 'valid', value });
  });

  it('keeps native Buddhist display while Gregorian paste requires matching options', () => {
    const value = calendarDate('2026-03-15');
    const display = formatCalendarDate('th-TH', value, { dateStyle: 'medium' });
    const native = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'UTC' });

    expect(display).toBe(native.format(new Date('2026-03-15T00:00:00Z')));
    expect(parseCalendarDate('th-TH', display, { dateStyle: 'medium' })).toEqual({
      state: 'invalid',
    });
  });
});

it('escapes editable Kyrgyz dates when the ISO and local orders disagree', () => {
  expect(
    formatCalendarDate('ky', calendarDate('2026-03-05'), {
      calendar: 'gregory',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }),
  ).toBe('+002026-03-05');
});

it('uses ISO when a strict Maltese short date has two lenient readings', () => {
  const options = { calendar: 'gregory', dateStyle: 'short' } as const;
  const value = calendarDate('2026-03-05');
  const text = formatCalendarDate('mt', value, options);
  expect(text).toBe('2026-03-05');
  for (const mode of ['strict', 'lenient'] as const) {
    expect(parseCalendarDate('mt', text, { ...options, mode })).toEqual({ state: 'valid', value });
  }
});

it('should preserve localized editable dates when format options are inherited', () => {
  const options = Object.create({ calendar: 'gregory', dateStyle: 'short' });
  const date = calendarDate('2026-03-05');

  expect(formatCalendarDate('en-US', date, options)).toBe('3/5/26');
});
