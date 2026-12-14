import { describe, expect as assert, it } from 'vitest';
import { formatterDigits } from '../../internal/format-pattern.js';
import { TIME_INPUT } from '../time-input.js';
import {
  formatLocalTime,
  localTime,
  localTimeFromMinutes,
  minutesFromLocalTime,
  parseLocalTime,
} from '../index.js';

// @cpt-dod:cpt-frontx-locale-dod-dates-times-local-times:p1
describe('local time input', () => {
  it('converts local-time values to minutes and formats both clock conventions', () => {
    assert(minutesFromLocalTime(localTime('23:45'))).toBe(1425);
    assert(localTimeFromMinutes(0)).toBe('00:00');
    assert(localTimeFromMinutes(1439)).toBe('23:59');
    assert(() => localTimeFromMinutes(-1)).toThrow(RangeError);
    assert(() => localTimeFromMinutes(1440)).toThrow(RangeError);
    assert(() => localTimeFromMinutes(1.5)).toThrow(RangeError);

    assert(formatLocalTime('en-US', localTime('13:05'))).toContain('1:05');
    assert(formatLocalTime('de-DE', localTime('13:05'))).toContain('13:05');
    assert(() => formatLocalTime('', localTime('13:05'))).toThrow(RangeError);
  });

  it('formats repeated locale-specific time values consistently', () => {
    const locale = 'en-US-u-ca-gregory';
    const native = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
    const values = ['13:05', '00:00', '09:30', '13:05'] as const;

    const first = values.map((value) => formatLocalTime(locale, localTime(value)));
    const second = values.map((value) => formatLocalTime(locale, localTime(value)));

    assert(second).toEqual(first);
    assert(first[0]).toBe(first[3]);
    assert(new Set(first).size).toBe(3);
    assert(first[0]).toBe(native.format(new Date(2026, 0, 1, 13, 5)));
  });

  it.each([
    'en-US',
    'en-CA',
    'en-AU',
    'ko-KR',
    'zh-TW',
    'ar-EG',
    'de-DE',
    'fr-CA',
    'es-ES',
    'es-MX',
    'pt-PT',
    'fi-FI',
    'da-DK',
    'hi-IN',
    'ja-JP',
    'vi-VN',
    'bg-BG',
  ])('parses its own %s time-of-day output', (locale) => {
    for (const time of ['00:30', '09:05', '12:00', '15:00', '23:45']) {
      assert(parseLocalTime(locale, formatLocalTime(locale, localTime(time)))).toStrictEqual({
        state: TIME_INPUT.valid,
        value: time,
      });
    }
  });

  it.each(['09:30', '09:30:00'])('accepts ISO time %s', (text) => {
    assert(parseLocalTime('en-US', text)).toStrictEqual({
      state: TIME_INPUT.valid,
      value: '09:30',
    });
  });

  it.each(['09:30:59', '09:30:01', '09:30:00.5'])('refuses ISO time with seconds %s', (text) => {
    assert(parseLocalTime('en-US', text)).toStrictEqual({ state: TIME_INPUT.invalid });
  });

  it('refuses localized seconds that would be dropped and accepts zero seconds', () => {
    const options = { hour: 'numeric', minute: '2-digit', second: '2-digit' } as const;
    const written = formatLocalTime('en-US', localTime('09:30'), options);
    assert(written).toBe('9:30:00 AM');
    assert(parseLocalTime('en-US', written, options)).toStrictEqual({
      state: TIME_INPUT.valid,
      value: '09:30',
    });
    for (const text of ['9:30:45 AM', '9:30:01 AM']) {
      assert(parseLocalTime('en-US', text, options)).toStrictEqual({ state: TIME_INPUT.invalid });
    }

    const fractional = { ...options, fractionalSecondDigits: 3 } as const;
    assert(parseLocalTime('en-US', '9:30:00.500 AM', fractional)).toStrictEqual({
      state: TIME_INPUT.invalid,
    });
  });

  it('accepts space and optional hour and minute padding in the same pattern', () => {
    assert(parseLocalTime('en-US', '09:5 AM')).toStrictEqual({
      state: TIME_INPUT.valid,
      value: '09:05',
    });
    assert(parseLocalTime('en-US', '9:05 pm', { mode: 'strict' })).toStrictEqual({
      state: TIME_INPUT.invalid,
    });
    assert(parseLocalTime('en-US', '9:05 PM')).toStrictEqual({
      state: TIME_INPUT.valid,
      value: '21:05',
    });
  });

  it.each(['9', '9:30', '0930', '9 pm', '9 a', '3 p.m.', '24:00', '9:60', '9:30 AM\u200f'])(
    'rejects shorthand and other literals outside the default US pattern: %j',
    (text) => {
      assert(parseLocalTime('en-US', text, { mode: 'strict' })).toStrictEqual({
        state: TIME_INPUT.invalid,
      });
    },
  );

  it('rejects parsing options that omit the minute', () => {
    const options = { hour: 'numeric' } as const;
    const displayed = formatLocalTime('en-US', localTime('13:25'), options);
    assert(displayed).toBe('1 PM');
    for (const text of [displayed, '13:25', '']) {
      assert(() => parseLocalTime('en-US', text, options)).toThrow(RangeError);
    }
  });

  it('rejects minute-and-second options before reading localized or ISO text', () => {
    const options = { minute: 'numeric', second: 'numeric' } as const;
    const displayed = formatLocalTime('en-US', localTime('13:05'), options);
    assert(displayed).toBe('05:00');
    for (const text of [displayed, '13:05:00', '']) {
      assert(() => parseLocalTime('en-US', text, options)).toThrow(RangeError);
    }
  });

  it('reads native and ASCII digits in a full clock with a zone name', () => {
    const options = { timeStyle: 'full', numberingSystem: 'deva' } as const;
    const formatter = new Intl.DateTimeFormat('bgc', { ...options, timeZone: 'UTC' });
    const parts = formatter.formatToParts(new Date(Date.UTC(1970, 0, 1, 13, 42)));
    assert(parts.some(({ type }) => type === 'timeZoneName')).toBe(true);
    const native = parts.map(({ value }) => value).join('');
    const ascii = formatterDigits('bgc', 'deva')(native);
    assert(native).not.toBe(ascii);
    assert(formatLocalTime('bgc', localTime('13:42'), options)).toBe(native);
    for (const text of [native, ascii]) {
      assert(parseLocalTime('bgc', text, options)).toStrictEqual({
        state: TIME_INPUT.valid,
        value: '13:42',
      });
    }
  });

  it('accepts a timeStyle that writes a minute field', () => {
    const options = { timeStyle: 'short' } as const;
    const text = formatLocalTime('en-US', localTime('13:25'), options);
    assert(parseLocalTime('en-US', text, options)).toStrictEqual({
      state: TIME_INPUT.valid,
      value: '13:25',
    });
  });

  it('keeps empty input distinct and rejects underscore tags', () => {
    assert(parseLocalTime('en-US', '  ')).toStrictEqual({ state: TIME_INPUT.empty });
    assert(() => parseLocalTime('en_US', '')).toThrow(RangeError);
  });
});

it.each([
  ['9:30', '09:30'],
  ['9:30:00', '09:30'],
  ['9:30:00.00000', '09:30'],
  ['9 pm', '21:00'],
  ['9 P. M.', '21:00'],
  ['12:00 noon', '12:00'],
  ['9:30p.m.', '21:30'],
])('reads whole-minute time %s', (text, value) => {
  assert(parseLocalTime('en-US', text)).toEqual({ state: 'valid', value });
});
it('validates flexible periods against the actual minute and resolved clock', () => {
  assert(parseLocalTime('en', '12:30 noon')).toEqual({ state: 'invalid' });
  assert(parseLocalTime('en', '0:30 PM', { hourCycle: 'h11' })).toEqual({
    state: 'valid',
    value: '12:30',
  });
  assert(parseLocalTime('en', '24:30', { hourCycle: 'h24' })).toEqual({
    state: 'valid',
    value: '00:30',
  });
  assert(parseLocalTime('en', '9 pm', { inputLocales: ['ja'] })).toEqual({ state: 'invalid' });
  assert(parseLocalTime('ja', '9 pm', { inputLocales: ['en-US', 'en-GB'] })).toEqual({
    state: 'valid',
    value: '21:00',
  });
});

it.each(['lenient', 'strict'] as const)(
  'should read inherited clock options in %s mode',
  (mode) => {
    const options = Object.create({ mode, hour: '2-digit', minute: '2-digit', hourCycle: 'h24' });

    assert(parseLocalTime('en-US', '24:30', options)).toEqual({ state: 'valid', value: '00:30' });
  },
);
