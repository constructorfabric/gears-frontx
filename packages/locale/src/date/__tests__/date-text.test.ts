import { expect, it, vi } from 'vitest';
import { dateInputPattern } from '../date-input-pattern.js';
import { calendarDate, formatCalendarDate, parseCalendarDate } from '../index.js';

const reference = calendarDate('2026-08-24');
const editable = {
  calendar: 'gregory',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  numberingSystem: 'latn',
} as const;

it.each(['en-US', 'en-GB', 'de-DE', 'ar-EG', 'ja-JP', 'th-TH'])(
  'round-trips the editable Gregorian date format in %s',
  (locale) => {
    const value = calendarDate('2026-03-05');
    const text = formatCalendarDate(locale, value, editable);
    expect(parseCalendarDate(locale, text, editable)).toEqual({ state: 'valid', value });
  },
);

it.each([
  ['en-US', '3/5/2026'],
  ['en-GB', '5/3/2026'],
  ['de-DE', '5.3.2026'],
])('allows optional field padding in the editable Gregorian date format for %s', (locale, text) => {
  expect(parseCalendarDate(locale, text, editable)).toEqual({
    state: 'valid',
    value: '2026-03-05',
  });
});

it.each(['2026-03-05', '+002026-03-05'])('accepts ISO %s', (text) => {
  expect(parseCalendarDate('de-DE', text)).toEqual({ state: 'valid', value: '2026-03-05' });
});

it('does not let locale order override an ISO reading', () => {
  expect(parseCalendarDate('ky', '2026-03-05')).toEqual({ state: 'invalid' });
});

it('reads a two-digit year only with a matching formatter', () => {
  expect(parseCalendarDate('en-US', '3/5/26', { mode: 'strict' })).toEqual({ state: 'invalid' });
  expect(parseCalendarDate('en-US', '3/5/26', { dateStyle: 'short' })).toEqual({
    state: 'valid',
    value: '2026-03-05',
  });
});

it('keeps native short display and reads the closest two-digit year', () => {
  const options = { dateStyle: 'short' } as const;
  const value = calendarDate('1999-12-31');
  const text = formatCalendarDate('en-US', value, options);
  expect(text).toBe('12/31/99');
  expect(parseCalendarDate('en-US', text, { ...options, reference: value })).toEqual({
    state: 'valid',
    value,
  });
  expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'valid', value });
  expect(parseCalendarDate('en-US', '03/05/26', options)).toEqual({
    state: 'valid',
    value: '2026-03-05',
  });
});

it.each([
  ['12/31/50', '2000-01-01', '1950-12-31'],
  ['01/02/50', '1900-01-02', '1950-01-02'],
])('resolves %s nearest %s, choosing the later date on ties', (text, date, value) => {
  expect(
    parseCalendarDate('en-US', text, {
      mode: 'strict',
      dateStyle: 'short',
      reference: calendarDate(date),
    }),
  ).toEqual({
    state: 'valid',
    value,
  });
});

it('chooses a real leap day before ranking two-digit years', () => {
  expect(
    parseCalendarDate('en-US', '2/29/00', {
      mode: 'strict',
      dateStyle: 'short',
      reference: calendarDate('1940-01-01'),
    }),
  ).toEqual({ state: 'valid', value: '2000-02-29' });
});

it('chooses a two-digit year that reproduces the written weekday', () => {
  expect(
    parseCalendarDate('en-US', 'Thursday, 3/4/26', {
      mode: 'strict',
      weekday: 'long',
      month: 'numeric',
      day: 'numeric',
      year: '2-digit',
      reference: calendarDate('2026-01-01'),
    }),
  ).toEqual({ state: 'valid', value: '1926-03-04' });
});

it('supports reference fields explicitly omitted by the format', () => {
  const options = { day: 'numeric', month: 'short', weekday: 'short' } as const;
  const text = formatCalendarDate('en-US', calendarDate('2026-09-22'), options);
  expect(parseCalendarDate('en-US', text, { ...options, reference })).toEqual({
    state: 'valid',
    value: '2026-09-22',
  });
  expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'invalid' });
});

it.each([
  ['03/2026', '2026-03-05', { state: 'valid', value: '2026-03-05' }],
  ['04/2026', '2026-03-31', { state: 'invalid' }],
])('supplies the omitted day in %s from %s', (text, date, expected) => {
  const options = { year: 'numeric', month: '2-digit', reference: calendarDate(date) } as const;
  expect(parseCalendarDate('en-US', text, options)).toEqual(expected);
});

it('reads native and ASCII digits in a date pattern with a GMT offset', () => {
  const formatter = new Intl.DateTimeFormat('en-US-u-nu-deva', {
    calendar: 'gregory',
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
    timeZoneName: 'longOffset',
  });
  const date = new Date(Date.UTC(2026, 2, 5));
  const parts: Intl.DateTimeFormatPart[] = [
    { type: 'month', value: '०३' },
    { type: 'literal', value: '/' },
    { type: 'day', value: '०५' },
    { type: 'literal', value: '/' },
    { type: 'year', value: '२०२६' },
    { type: 'literal', value: ' ' },
    { type: 'timeZoneName', value: 'GMT+००:००' },
  ];
  using _fixture = vi.spyOn(formatter, 'formatToParts').mockReturnValue(parts);
  const pattern = dateInputPattern(formatter, [date]);
  const native = parts.map(({ value }) => value).join('');
  const ascii = pattern.decode(native);
  expect(native).not.toBe(ascii);
  for (const input of [native, ascii]) {
    expect([...pattern.read(input)]).toEqual([
      new Map([
        ['month', '03'],
        ['day', '05'],
        ['year', '2026'],
      ]),
    ]);
    expect(pattern.writes(input, date)).toBe(true);
  }
  const mutated = ascii.replace('+00:00', '+01:00');
  expect(mutated).not.toBe(ascii);
  expect(pattern.writes(mutated, date)).toBe(false);
});

it('requires the written weekday and complete name in full date output', () => {
  const options = { mode: 'strict', calendar: 'gregory', dateStyle: 'full' } as const;
  expect(parseCalendarDate('en-US', 'Wednesday, March 4, 2026', options)).toEqual({
    state: 'valid',
    value: '2026-03-04',
  });
  for (const text of ['Friday, March 4, 2026', 'Wed, Mar 4, 2026', 'Wednesday March 4, 2026']) {
    expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'invalid' });
  }
});

it('accepts native or ASCII digits with the same Arabic literals', () => {
  const value = calendarDate('2026-03-05');
  const native = formatCalendarDate('ar-EG', value);
  expect(parseCalendarDate('ar-EG', native)).toEqual({ state: 'valid', value });
  expect(
    parseCalendarDate(
      'ar-EG',
      native.replace(/[٠-٩]/gu, (digit) => String(digit.charCodeAt(0) - 0x660)),
    ),
  ).toEqual({
    state: 'valid',
    value,
  });
  const withoutBidi = native.replaceAll('\u200f', '');
  expect(withoutBidi).not.toBe(native);
  expect(parseCalendarDate('ar-EG', withoutBidi, { mode: 'strict' })).toEqual({
    state: 'invalid',
  });
});

it.each([
  '5',
  'March 5',
  '3/5',
  '3/5/2026.',
  '5/3/2026',
  'March 5th, 2026',
  '3/5/-0026',
  '3/5/2026\u200b',
])('rejects text outside the requested US pattern: %j', (text) => {
  const options =
    text === '5/3/2026' ? ({ day: 'numeric', month: 'long', year: 'numeric' } as const) : {};
  expect(parseCalendarDate('en-US', text, { ...options, mode: 'strict' })).toEqual({
    state: 'invalid',
  });
});

it('keeps empty input distinct and rejects underscore tags', () => {
  expect(parseCalendarDate('en-US', '  ')).toEqual({ state: 'empty' });
  expect(() => parseCalendarDate('en_US', '')).toThrow(RangeError);
});

it('accepts calendar-written ordinal literals and an explicit Gregorian era', () => {
  const full = { calendar: 'gregory', dateStyle: 'full' } as const;
  const french = calendarDate('2026-03-01');
  expect(parseCalendarDate('fr-FR', formatCalendarDate('fr-FR', french, full), full)).toEqual({
    state: 'valid',
    value: french,
  });
  const era = {
    calendar: 'gregory',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    era: 'short',
  } as const;
  const ancient = calendarDate('0000-03-05');
  expect(parseCalendarDate('en-US', formatCalendarDate('en-US', ancient, era), era)).toEqual({
    state: 'valid',
    value: ancient,
  });
});

it.each([
  ['en-US', '2026-3-5'],
  ['en-US', 'MARCH  5th, 2026.'],
  ['en-GB', '5th Mar. 2026'],
  ['de-DE', '5. März 2026'],
  ['fr-FR', '5 MARS 2026'],
  ['es-ES', '5 de marzo de 2026'],
  ['ja-JP', '2026年3月5日'],
  ['ar-EG', '٥/٣/٢٠٢٦'],
  ['mt', '+002026-03-05'],
])('reads a complete date in %s from %s', (locale, text) => {
  expect(parseCalendarDate(locale, text)).toEqual({ state: 'valid', value: '2026-03-05' });
});

it.each([
  ['en-US', '5', '2026-08-05'],
  ['en-US', '3/5', '2026-03-05'],
  ['fr', '5 mars', '2026-03-05'],
  ['en-US', 'August 21st', '2026-08-21'],
  ['en-US', 'August 22nd', '2026-08-22'],
  ['en-US', 'August 23rd', '2026-08-23'],
  ['de', '5.', '2026-08-05'],
  ['ja', '5日', '2026-08-05'],
])('completes %s %s from the reference', (locale, text, value) => {
  expect(parseCalendarDate(locale, text, { reference })).toEqual({ state: 'valid', value });
  expect(parseCalendarDate(locale, text)).toEqual({ state: 'invalid' });
});

it.each([
  ['mt', '3/5/2026'],
  ['mt', '05/03/2026'],
  ['ky', '2026-3-5'],
  ['ky', '\u200f2026-03-05'],
  ['ky', '2026-03-05.'],
  ['ky', '2\u200b026-03-05'],
  ['en', '3/5/12\u200f34'],
  ['ky', '+002026-3-05.'],
  ['en', '-002026-03-05'],
  ['en', '03/05/-0026'],
  ['en', 'Friday, March 4, 2026'],
  ['en', '1st2'],
  ['en', '- 5'],
  ['en', 'August 11st'],
  ['af', '5 Maa 26'],
  ['th', '5/3/2569'],
  ['th', '5'],
  ['th', '5 มีนาคม 2569'],
  ['en', 'March 4, 2026 9:30'],
  ['de', 'March 5, 2026'],
  ['en', 'March 5th, 123'],
  ['es', '4 mar'],
])('refuses incomplete, conflicting or lossy %s text %s', (locale, text) => {
  expect(parseCalendarDate(locale, text, { reference })).toEqual({ state: 'invalid' });
});

it.each(['2026-07-01, шаршемби', '2026-01-07, шаршемби'])(
  'rejects a weekday-marked ISO date with two agreeing Wednesdays in %s',
  (text) => {
    expect(parseCalendarDate('ky', text)).toEqual({ state: 'invalid' });
  },
);

it.each([
  ['en-US', 'fr'],
  ['fr', 'en-US'],
])('rejects a weekday contradicted by either input language in %s and %s', (first, second) => {
  const text = 'M, 2026-03-03';

  expect(parseCalendarDate('fr', text)).toEqual({ state: 'valid', value: '2026-03-03' });
  expect(parseCalendarDate('en-US', text, { inputLocales: [first, second] })).toEqual({
    state: 'invalid',
  });
});

it.each([
  [
    'mas',
    'EY 6, 1 1',
    '2026-01-01',
    { era: 'narrow', month: 'narrow', day: 'numeric', weekday: 'narrow' },
  ],
  [
    'so',
    '1/3/00 A',
    '2000-01-03',
    { era: 'narrow', month: 'numeric', day: 'numeric', year: '2-digit' },
  ],
] as const)('rejects competing era layouts in %s text %s', (locale, text, date, fields) => {
  const value = calendarDate(date);
  const options = { calendar: 'gregory', reference: value } as const;

  expect(formatCalendarDate(locale, value, { ...options, ...fields })).toBe(text);
  expect(parseCalendarDate(locale, text, { ...options, ...fields, mode: 'strict' })).toEqual({
    state: 'valid',
    value,
  });
  expect(parseCalendarDate(locale, text, options)).toEqual({ state: 'invalid' });
  expect(parseCalendarDate(locale, text, { ...options, inputLocales: [locale, 'en-US'] })).toEqual({
    state: 'invalid',
  });
});

it.each([
  ['az', '3 yanvar, 6', '2026-01-03'],
  ['az', '3 yanvar 6', '2026-01-03'],
  ['mas', 'EY 6, 1 1', '2026-01-01'],
] as const)(
  'rejects a partial weekday competing with a year in %s text %s',
  (locale, text, date) => {
    for (const referenceDate of [undefined, calendarDate(date)]) {
      expect(
        parseCalendarDate(locale, text, { calendar: 'gregory', reference: referenceDate }),
      ).toEqual({ state: 'invalid' });
    }
  },
);

it('uses the reference year when an era layout omits it', () => {
  const text = 'March 5 BC';
  const options = { calendar: 'gregory' } as const;

  expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'invalid' });
  expect(
    parseCalendarDate('en-US', text, { ...options, reference: calendarDate('2026-03-01') }),
  ).toEqual({ state: 'invalid' });
  expect(
    parseCalendarDate('en-US', text, { ...options, reference: calendarDate('0000-03-01') }),
  ).toEqual({ state: 'valid', value: '0000-03-05' });
});

it.each([
  ['mas', '2026-01-01', { era: 'narrow', year: 'numeric', month: 'narrow', day: 'numeric' }],
  ['az', '0000-03-19', { era: 'short', year: 'numeric', month: '2-digit', day: 'numeric' }],
  ['en-US', '2000-01-03', { era: 'short', weekday: 'long' }],
  ['en-US', '2000-01-23', { era: 'short', year: '2-digit', month: 'long', day: 'numeric' }],
  ['de-CH', '2026-03-19', { era: 'narrow', month: 'numeric', day: 'numeric', weekday: 'narrow' }],
] as const)('reads unambiguous era displays in %s for %s', (locale, date, fields) => {
  const value = calendarDate(date);
  const options = { calendar: 'gregory', reference: value } as const;
  const text = formatCalendarDate(locale, value, { ...options, ...fields });

  expect(parseCalendarDate(locale, text, options)).toEqual({ state: 'valid', value });
});

it.each(['2026-03-19', '0000-03-19'])(
  'reads a printed year missing from formatter metadata in %s',
  (date) => {
    const value = calendarDate(date);
    const options = { calendar: 'gregory', reference: value } as const;
    const fields = {
      era: 'narrow',
      month: 'numeric',
      day: 'numeric',
      year: 'numeric',
      weekday: 'narrow',
    } as const;
    const text = formatCalendarDate('de-CH', value, { ...options, ...fields });

    expect(parseCalendarDate('de-CH', text, options)).toEqual({ state: 'valid', value });
    expect(parseCalendarDate('de-CH', text, { ...options, ...fields, mode: 'strict' })).toEqual({
      state: 'valid',
      value,
    });
  },
);

it('preserves a weekday contradiction when the body uses a localized numeric order', () => {
  const text = 'M, 3/3/2026';

  expect(parseCalendarDate('fr', text)).toEqual({ state: 'valid', value: '2026-03-03' });
  expect(parseCalendarDate('fr', text, { inputLocales: ['fr', 'en-US'] })).toEqual({
    state: 'invalid',
  });
});

it('checks agreement across whole input grammars', () => {
  const options = { inputLocales: ['en-US', 'de'] };
  expect(parseCalendarDate('fr', '03/04/2026', options)).toEqual({ state: 'invalid' });
  expect(parseCalendarDate('fr', '03/03/2026', options)).toEqual({
    state: 'valid',
    value: '2026-03-03',
  });
  expect(parseCalendarDate('fr', 'Thursday, 5. März 2026', options)).toEqual({ state: 'invalid' });
});
// @cpt-dod:cpt-frontx-locale-dod-dates-times-calendar-dates:p1
it.each(['en-US', 'en-GB'])('reads English paste abbreviations in %s', (locale) => {
  expect(parseCalendarDate(locale, 'Sept 1st, 2027')).toEqual({
    state: 'valid',
    value: '2027-09-01',
  });
  for (const [text, value] of [
    ['Tues Mar 3', '2026-03-03'],
    ['Thurs Mar 5', '2026-03-05'],
    ['THUR. Mar 5', '2026-03-05'],
    ['wEdS. SEPT. 1st, 2027', '2027-09-01'],
  ]) {
    expect(parseCalendarDate(locale, text, { reference }), text).toEqual({ state: 'valid', value });
  }
  expect(parseCalendarDate(locale, 'Tues Mar 5', { reference })).toEqual({ state: 'invalid' });
});

it('allows an English reading when another input locale has no reading', () => {
  const text = 'Tues Mar 3';
  expect(parseCalendarDate('de', text, { reference })).toEqual({ state: 'invalid' });
  expect(parseCalendarDate('en', text, { reference, inputLocales: ['de'] })).toEqual({
    state: 'invalid',
  });
  expect(parseCalendarDate('de', text, { reference, inputLocales: ['de', 'en'] })).toEqual({
    state: 'valid',
    value: '2026-03-03',
  });
});

it('keeps English aliases out of strict parsing', () => {
  const options = { mode: 'strict', dateStyle: 'medium' } as const;
  expect(parseCalendarDate('en-US', 'Sep 1, 2027', options)).toEqual({
    state: 'valid',
    value: '2027-09-01',
  });
  expect(parseCalendarDate('en-US', 'Sept 1, 2027', options)).toEqual({ state: 'invalid' });
});

it.each([
  ['1st', '01'],
  ['22nd', '22'],
  ['3rd', '03'],
  ['11th', '11'],
])('reads %s as an English ordinal day', (ordinal, day) => {
  expect(parseCalendarDate('en-US', `March ${ordinal}, 2026`)).toEqual({
    state: 'valid',
    value: `2026-03-${day}`,
  });
});

it.each(['March 1th, 2026', 'March 11st, 2026', '3rd/5/2026', 'March 5, 2026th'])(
  'rejects misplaced or incorrect English ordinal suffixes in %s',
  (text) => {
    expect(parseCalendarDate('en-US', text)).toEqual({ state: 'invalid' });
  },
);

it('uses the year window only for two written digits', () => {
  for (const [text, value] of [
    ['3/5/0050', '0050-03-05'],
    ['3/5/50', '1950-03-05'],
    ['3/5/49', '2049-03-05'],
  ]) {
    expect(parseCalendarDate('en', text)).toEqual({ state: 'valid', value });
  }
  for (const mode of ['lenient', 'strict'] as const) {
    expect(
      parseCalendarDate('en-US', '3/5/50', { mode, dateStyle: 'short', twoDigitYearStart: 2000 }),
    ).toEqual({ state: 'valid', value: '2050-03-05' });
  }
  expect(parseCalendarDate('en', '3/5/46', { reference })).toEqual({
    state: 'valid',
    value: '2046-03-05',
  });
});
it('rejects completed dates that do not exist', () => {
  expect(parseCalendarDate('en-GB', '29/2', { reference })).toEqual({ state: 'invalid' });
  expect(parseCalendarDate('de', '31', { reference: calendarDate('2026-04-01') })).toEqual({
    state: 'invalid',
  });
});
it('checks the order written with an Akan weekday', () => {
  const options = { weekday: 'long', year: 'numeric', month: 'numeric', day: 'numeric' } as const;
  const text = new Intl.DateTimeFormat('ak', { ...options, timeZone: 'UTC' }).format(
    new Date('2026-03-05'),
  );
  expect(parseCalendarDate('ak', text, options)).toEqual({ state: 'valid', value: '2026-03-05' });
});

it('applies the window while preserving an explicit era and weekday', () => {
  const options = { era: 'short', year: 'numeric', month: 'long', day: 'numeric' } as const;
  expect(parseCalendarDate('en-US', 'March 5, 26 AD', options)).toEqual({ state: 'invalid' });
  expect(
    parseCalendarDate('en-US', 'March 5, 99 AD', { ...options, twoDigitYearStart: -80 }),
  ).toEqual({ state: 'invalid' });
  expect(parseCalendarDate('en-US', 'March 5, 1 BC', options)).toEqual({
    state: 'valid',
    value: '0000-03-05',
  });
  expect(
    parseCalendarDate('en-US', 'Thursday, 3/4/26', {
      weekday: 'long',
      year: '2-digit',
      month: 'numeric',
      day: 'numeric',
      reference,
      twoDigitYearStart: 2000,
    }),
  ).toEqual({ state: 'invalid' });
});

it.each([
  ['de-DE', '5.3.', '5.'],
  ['de-DE', '5.3', '5'],
  ['fr-FR', '05/03', '5'],
  ['ja-JP', '3月5日', '5日'],
  ['en-GB', '05/03', '5'],
  ['ky', '05-03', '5'],
  ['mt', '03-05', '5'],
])('completes localized month-day %s %s and day %s', (locale, monthDay, day) => {
  expect(parseCalendarDate(locale, monthDay, { reference })).toEqual({
    state: 'valid',
    value: '2026-03-05',
  });
  expect(parseCalendarDate(locale, day, { reference })).toEqual({
    state: 'valid',
    value: '2026-08-05',
  });
});

it('rejects a month-day order that changes with numeric widths in es-PA', () => {
  expect(parseCalendarDate('es-PA', '5/3', { reference })).toEqual({ state: 'invalid' });
});

it('rejects a Buddhist reading that competes with a Gregorian input locale', () => {
  expect(parseCalendarDate('th', '5/3/2569', { inputLocales: ['th', 'en-US'] })).toEqual({
    state: 'invalid',
  });
});

it('rejects a Chinese calendar reading that competes with ISO', () => {
  const options = { calendar: 'chinese', dateStyle: 'short' } as const;

  expect(parseCalendarDate('sv', '2026-01-17', options)).toEqual({ state: 'invalid' });
});

it.each([{ dateStyle: 'short' }, { year: 'numeric', month: 'numeric', day: 'numeric' }] as const)(
  'chooses the nearest matching century for two written digits with %j',
  (options) => {
    const referenceDate = calendarDate('2026-03-05');

    expect(parseCalendarDate('en-US', '3/5/60', { ...options, reference: referenceDate })).toEqual({
      state: 'valid',
      value: '2060-03-05',
    });
  },
);

it.each([
  ['vi', '15 thg 1, 2026', '2026-01-15'],
  ['vi', '15 tháng 1, 2026', '2026-01-15'],
  ['dav', '5 Mori ghwa ikumi 2026', '2026-10-05'],
  ['kam', '5 Mwai wa ĩkumi 2026', '2026-10-05'],
  ['luo', '5 Dwe mar Apar 2026', '2026-10-05'],
])('should read the complete month name in %s text %s', (locale, text, value) => {
  expect(parseCalendarDate(locale, text)).toEqual({ state: 'valid', value });
});

it.each([
  ['dav', 'Kuramuka kawi, 3 Mori ghwa kawi 2026', '2026-02-03'],
  ['kam', 'Wa kana, 2 Mwai wa kana 2026', '2026-04-02'],
  ['luo', 'Tich Ang’wen, 2 Dwe mar Ang’wen 2026', '2026-04-02'],
])('should preserve the month when weekday words overlap it in %s', (locale, text, value) => {
  expect(parseCalendarDate(locale, text)).toEqual({ state: 'valid', value });
});

it.each([
  ['dav', 'Kuramuka kawi, 5 Mori ghwa kawi 2026'],
  ['kam', 'Wa kana, 5 Mwai wa kana 2026'],
  ['luo', 'Tich Ang’wen, 5 Dwe mar Ang’wen 2026'],
])('should reject a conflicting weekday that shares words with the month in %s', (locale, text) => {
  expect(parseCalendarDate(locale, text)).toEqual({ state: 'invalid' });
});

it.each([
  ['es', '3 mar 2026', '2026-03-03'],
  ['es', 'mar, 3 feb 2026', '2026-02-03'],
  ['es', 'mar, 3 mar 2026', '2026-03-03'],
  ['ja', '1月3日(土)', '2026-01-03'],
  ['ar', 'السبت، 3 يناير', '2026-01-03'],
  ['cs', 'čt 3. 12.', '2026-12-03'],
  ['th', '3 มกราคม ค.ศ. 2026', '2026-01-03'],
  ['th', 'วันเสาร์ที่ 3 มกราคม ค.ศ. 2026', '2026-01-03'],
  ['th', '3 มกราคม ก่อน ค.ศ. 1', '0000-01-03'],
  ['haw', '3/ii/26', '2026-02-03'],
  ['mn', 'II/03', '2026-02-03'],
])('should read the Gregorian display in %s text %s', (locale, text, value) => {
  const options = { calendar: 'gregory', reference: calendarDate('2026-03-01') } as const;

  expect(parseCalendarDate(locale, text, options)).toEqual({ state: 'valid', value });
});

it.each([
  ['es', 'mar, 4 mar 2026'],
  ['ja', '1月3日(日)'],
  ['th', 'วันอาทิตย์ที่ 3 มกราคม ค.ศ. 2026'],
])('should reject a weekday that disagrees with the fields in %s text %s', (locale, text) => {
  const options = { calendar: 'gregory', reference: calendarDate('2026-03-01') } as const;

  expect(parseCalendarDate(locale, text, options)).toEqual({ state: 'invalid' });
});

it('should require agreement between month and weekday readings of the same label', () => {
  const text = 'mar 3';
  const options = { calendar: 'gregory' } as const;

  // March 3, or the third of the reference month when it falls on a Tuesday.
  expect(
    parseCalendarDate('es', text, { ...options, reference: calendarDate('2026-02-01') }),
  ).toEqual({ state: 'invalid' });
  expect(
    parseCalendarDate('es', text, { ...options, reference: calendarDate('2026-03-01') }),
  ).toEqual({ state: 'valid', value: '2026-03-03' });
  expect(
    parseCalendarDate('es', text, { ...options, reference: calendarDate('2026-01-01') }),
  ).toEqual({ state: 'valid', value: '2026-03-03' });
});

it.each(['3 มกราคม ค.ศ. 0000', '3 มกราคม ค.ศ. 26'])(
  'should reject an invalid or ambiguous year of era in %s',
  (text) => {
    const options = { calendar: 'gregory', reference: calendarDate('2026-03-01') } as const;

    expect(parseCalendarDate('th', text, options)).toEqual({ state: 'invalid' });
  },
);

it.each(['Kan, 2/4/2026', 'Kan, 2-4-2026'])(
  'should keep the field order of the matched weekday layout in %s',
  (text) => {
    const options = { calendar: 'gregory', reference: calendarDate('2026-03-01') } as const;

    expect(parseCalendarDate('dav', text, options)).toEqual({ state: 'invalid' });
    expect(parseCalendarDate('dav', 'Kad, 2/4/2026', options)).toEqual({
      state: 'valid',
      value: '2026-02-04',
    });
  },
);

it('reads the Gregorian date with the runtime’s Traditional Chinese weekday layout', () => {
  const options = { calendar: 'gregory', reference: calendarDate('2026-03-01') } as const;
  const fields = { ...options, weekday: 'short', year: 'numeric', month: 'long', day: 'numeric' } as const;
  const formatter = new Intl.DateTimeFormat('zh-TW', { ...fields, timeZone: 'UTC' });
  const parts = formatter.formatToParts(new Date('2026-01-03'));
  const otherWeekday = formatter.formatToParts(new Date('2026-01-04'))
    .find(({ type }) => type === 'weekday')?.value;
  expect(otherWeekday).toBeDefined();
  const text = parts.map(({ value }) => value).join('');
  const mutated = parts.map(({ type, value }) => type === 'weekday' ? otherWeekday : value).join('');
  expect(parseCalendarDate('zh-TW', text, options)).toEqual({ state: 'valid', value: '2026-01-03' });
  expect(mutated).not.toBe(text);
  expect(parseCalendarDate('zh-TW', mutated, options)).toEqual({ state: 'invalid' });
});

it('reads the runtime’s Chuvash date with a narrow month', () => {
  const options = { calendar: 'gregory', numberingSystem: 'fullwide', year: 'numeric', month: 'narrow', day: '2-digit' } as const;
  const formatter = new Intl.DateTimeFormat('cv', { ...options, timeZone: 'UTC' });
  const value = '2026-01-03';
  const text = formatter.formatToParts(new Date(value)).map(({ value }) => value).join('');
  expect(parseCalendarDate('cv', text, options)).toEqual({ state: 'valid', value });
});

it('counts the literal year when the same fields can spell a short year in another order', () => {
  const options = { calendar: 'gregory', reference: calendarDate('2026-03-01') } as const;
  const fields = { ...options, year: 'numeric', month: 'narrow', day: '2-digit' } as const;
  const value = calendarDate('0001-01-03');
  const native = Intl.DateTimeFormat.prototype.formatToParts;
  using _layouts = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts').mockImplementation(
    function (this: Intl.DateTimeFormat, date) {
      const parts = native.call(this, date);
      const { locale, calendar, month, day, year, weekday, era } = this.resolvedOptions();
      if (locale !== 'cv' || calendar !== 'gregory' || month !== 'narrow' || !day || !year || weekday || era) {
        return parts;
      }
      const order = year === '2-digit' ? ['day', 'month', 'year'] : ['year', 'month', 'day'];
      return order.flatMap((type, index): Intl.DateTimeFormatPart[] => {
        const part = parts.find((candidate) => candidate.type === type)!;
        return index === 0 ? [part] : [{ type: 'literal', value: ', ' }, part];
      });
    },
  );
  const formatter = new Intl.DateTimeFormat('cv', { ...fields, timeZone: 'UTC' });
  const text = formatter.formatToParts(new Date(value)).map(({ value }) => value).join('');
  const competing = new Intl.DateTimeFormat('cv', {
    ...fields,
    day: 'numeric',
    year: '2-digit',
    timeZone: 'UTC',
  });
  const competingText = competing.formatToParts(new Date('2003-01-01')).map(({ value }) => value).join('');
  expect(text).toBe(competingText);
  expect(parseCalendarDate('cv', text, options)).toEqual({ state: 'invalid' });
});

it('should reject a short numeric year competing with a literal year in another order', () => {
  const options = { calendar: 'gregory', reference: calendarDate('2026-03-01') } as const;

  // Akan permits year/month/day (February 3, 0001) and day/month/year (February 1, 2003).
  expect(parseCalendarDate('ak', '1-02-03', options)).toEqual({ state: 'invalid' });
});

it('should read the numeric narrow month in the Masai weekday layout', () => {
  const options = { calendar: 'gregory', reference: calendarDate('2026-03-01') } as const;
  const fields = {
    ...options,
    weekday: 'long',
    day: '2-digit',
    month: 'narrow',
    year: 'numeric',
  } as const;
  const value = calendarDate('2026-08-03');
  const text = formatCalendarDate('mas', value, fields);

  expect(parseCalendarDate('mas', text, options)).toEqual({ state: 'valid', value });
  expect(parseCalendarDate('mas', text, fields)).toEqual({ state: 'valid', value });
});

it('should read Lithuanian full dates when a weekday follows day punctuation', () => {
  expect(parseCalendarDate('lt', '2026 m. sausio 1 d., ketvirtadienis')).toEqual({
    state: 'valid',
    value: '2026-01-01',
  });
});

it('should reject a Dzongkha named month when both year positions give valid dates', () => {
  const options = { reference: calendarDate('2026-01-01') };

  expect(parseCalendarDate('dz', '༢༦ སྤྱི་ཟླ་༡ ༢༢', options)).toEqual({ state: 'invalid' });
});

it.each([{}, { weekday: 'long', month: 'long', day: 'numeric', year: '2-digit' }] as const)(
  'should reject a contradictory weekday without changing the century with %j',
  (options) => {
    expect(parseCalendarDate('en-US', 'Friday, March 5, 26', options)).toEqual({
      state: 'invalid',
    });
  },
);

it('should reject a leap day after choosing a non-leap century', () => {
  const options = { dateStyle: 'short', reference: calendarDate('1940-01-01') } as const;

  expect(parseCalendarDate('en-US', '2/29/00', options)).toEqual({ state: 'invalid' });
});

it('should reject ISO text when the Persian grammar reads it in its own calendar', () => {
  expect(parseCalendarDate('fa', '2026-03-05')).toEqual({ state: 'invalid' });
});

it.each([
  ['numeric', '3/26'],
  ['numeric', '3/26.'],
  ['numeric', '3 / 26'],
  ['numeric', '\u200f3/\u200e26'],
  ['long', 'March 26'],
  ['long', 'Mar 26'],
  ['short', 'March 26'],
  ['long', 'march 26'],
  ['long', 'March   26'],
  ['short', 'Mar 26'],
  ['short', 'Mar. 26'],
] as const)('should reject ambiguous month/year and month/day input %s %s', (month, text) => {
  const options = { month, year: '2-digit', reference: calendarDate('2026-08-05') } as const;

  expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'invalid' });
});

it.each(['March 60', 'Mar 60', 'Mar. 60', '3/60', '03/60'])(
  'should preserve an unambiguous month/year reading in %s',
  (text) => {
    const options = {
      month: 'long',
      year: '2-digit',
      reference: calendarDate('2026-08-05'),
    } as const;

    expect(parseCalendarDate('en-US', text, options)).toEqual({
      state: 'valid',
      value: '2060-03-05',
    });
  },
);

it.each(['Thursday, March 05, 2026', 'Thu, Mar. 5, 2026', 'T, 03/5/26'])(
  'should preserve the configured full date when field widths change in %s',
  (text) => {
    const options = { weekday: 'long', month: 'long', day: '2-digit', year: 'numeric' } as const;

    expect(parseCalendarDate('en-US', text, options)).toEqual({
      state: 'valid',
      value: '2026-03-05',
    });
  },
);

it.each(['3/5/0000 AD', '3/5/0000 BC'])('should reject a padded zero year-of-era in %s', (text) => {
  const options = { year: 'numeric', month: 'numeric', day: 'numeric', era: 'short' } as const;

  expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'invalid' });
});

it.each([
  ['3/5/0001 AD', '0001-03-05'],
  ['3/5/0000000050 AD', '0050-03-05'],
  ['3/5/0001 BC', '0000-03-05'],
  ['0000-03-05', '0000-03-05'],
])('should preserve the year of valid padded era or ISO input %s', (text, value) => {
  const options = { year: 'numeric', month: 'numeric', day: 'numeric', era: 'short' } as const;

  expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'valid', value });
});

it('should preserve a literal-era conflict when the input changes case', () => {
  const options = { year: 'numeric', month: 'long', day: 'numeric', era: 'short' } as const;

  expect(parseCalendarDate('en-US', 'march 5, 26 ad', options)).toEqual({ state: 'invalid' });
});

it.each(['en-US', 'fr'])(
  'should include the input locale literal era reading when the display locale is %s',
  (locale) => {
    const options = {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      era: 'short',
      inputLocales: ['en-US'],
    } as const;

    expect(parseCalendarDate(locale, 'March 5, 26 AD', options)).toEqual({ state: 'invalid' });
  },
);

it.each(['3/26', '3-26', '3.26', '03 . 26'])(
  'should preserve an input-locale month/year conflict with numeric separators in %s',
  (text) => {
    const options = {
      month: 'numeric',
      year: '2-digit',
      reference: calendarDate('2026-08-05'),
      inputLocales: ['en-US'],
    } as const;

    expect(parseCalendarDate('fr', text, options)).toEqual({ state: 'invalid' });
  },
);

it.each([
  ['3/5/6', { state: 'invalid' }],
  ['3/5/06', { state: 'valid', value: '2006-03-05' }],
] as const)('should require two digits for lenient century resolution in %s', (text, expected) => {
  const options = { dateStyle: 'short' } as const;

  expect(parseCalendarDate('en-US', text, options)).toEqual(expected);
});

it('should preserve strict one-digit year parsing for the short format', () => {
  const options = { dateStyle: 'short', mode: 'strict' } as const;

  expect(parseCalendarDate('en-US', '3/5/6', options)).toEqual({
    state: 'valid',
    value: '2006-03-05',
  });
});

it.each(['2026-03-05', '2026/03/05', '2026.03.05'])(
  'should preserve the machine and localized order conflict for %s',
  (text) => {
    expect(parseCalendarDate('ky', text)).toEqual({ state: 'invalid' });
  },
);

it('should apply separator substitutions to localized numeric fields', () => {
  const options = { numberingSystem: 'hanidec' } as const;

  expect(parseCalendarDate('en-US', '三-五-二〇二六', options)).toEqual({
    state: 'valid',
    value: '2026-03-05',
  });
});

it.each(['March 26', 'Thursday, March 26', 'March 26, Thursday'])(
  'should preserve the month/year and month/day conflict with an agreeing weekday in %s',
  (text) => {
    const options = {
      month: 'long',
      year: '2-digit',
      reference: calendarDate('2026-08-19'),
    } as const;

    expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'invalid' });
  },
);

it.each(['2026-03-05', '٢٠٢٦-٠٣-٠٥', '2026-٠٣-٠٥'])(
  'should preserve the machine and localized order conflict for %s in Arabic digits',
  (text) => {
    expect(parseCalendarDate('ky-u-nu-arab', text)).toEqual({ state: 'invalid' });
  },
);

it.each(['3/26 T', 'T, 3/26'])(
  'should preserve a date conflict under the narrow weekday in %s',
  (text) => {
    const options = {
      month: 'numeric',
      year: '2-digit',
      weekday: 'narrow',
      reference: calendarDate('2026-08-05'),
    } as const;

    expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'invalid' });
  },
);

it.each([
  ['2026-03-03 T', { state: 'valid', value: '2026-03-03' }],
  ['2026-03-05 T', { state: 'valid', value: '2026-03-05' }],
  ['2026-03-04 T', { state: 'invalid' }],
] as const)(
  'should use the full weekday set denoted by the narrow label in %s',
  (text, expected) => {
    expect(parseCalendarDate('en-US', text)).toEqual(expected);
  },
);

it('should preserve the ambiguity when a configured narrow label denotes two different weekdays', () => {
  const options = {
    month: 'numeric',
    year: '2-digit',
    weekday: 'narrow',
    reference: calendarDate('2026-08-03'),
  } as const;

  expect(parseCalendarDate('en-US', '3/26 T', options)).toEqual({ state: 'invalid' });
});

it.each([
  ['en-US', 'M 5'],
  ['de', '5. M'],
])('should reject a narrow label shared by months and weekdays in %s text %s', (locale, text) => {
  const options = { reference: calendarDate('2026-01-01') };

  expect(parseCalendarDate(locale, text, options)).toEqual({ state: 'invalid' });
});

it('should accept a narrow month label with one meaning', () => {
  const options = { reference: calendarDate('2026-01-01') };

  expect(parseCalendarDate('en-US', 'O 5', options)).toEqual({
    state: 'valid',
    value: '2026-10-05',
  });
});

it.each(['10/11/5', '10/11/123'])(
  'should reject a one- or three-digit year in numeric Maltese text %s',
  (text) => {
    expect(parseCalendarDate('mt', text)).toEqual({ state: 'invalid' });
    expect(parseCalendarDate('mt', text, { dateStyle: 'short' })).toEqual({ state: 'invalid' });
  },
);

it('should preserve strict parsing of a three-digit Maltese year', () => {
  const options = { dateStyle: 'short', mode: 'strict' } as const;

  expect(parseCalendarDate('mt', '10/11/123', options)).toEqual({
    state: 'valid',
    value: '0123-11-10',
  });
});

it.each(['lenient', 'strict'] as const)('should read inherited date options in %s mode', (mode) => {
  const options = Object.create({
    mode,
    month: 'long',
    year: '2-digit',
    reference: calendarDate('2025-01-15'),
    twoDigitYearStart: 1900,
  });

  expect(parseCalendarDate('en-US', 'March 60', options)).toEqual({
    state: 'valid',
    value: '1960-03-15',
  });
});

it.each(['March 26', 'March, 26', 'March; 26'])(
  'should preserve the month/year and month/day conflict with interior punctuation in %s',
  (text) => {
    const options = {
      month: 'long',
      year: '2-digit',
      reference: calendarDate('2025-01-15'),
    } as const;

    expect(parseCalendarDate('en-US', text, options)).toEqual({ state: 'invalid' });
  },
);
