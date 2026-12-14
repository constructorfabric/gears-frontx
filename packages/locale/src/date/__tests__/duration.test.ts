import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DurationLike } from '../index.js';
import { formatDuration } from '../index.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

function disableDurationFormat() {
  vi.stubGlobal('Intl', Object.create(Intl, { DurationFormat: { value: undefined } }));
}

// @cpt-dod:cpt-frontx-locale-dod-dates-times-relative-durations:p2
describe('duration fallback', () => {
  it.each([
    { locale: 'de-DE', style: 'long', duration: { days: 2, hours: 3, minutes: 1 } },
    { locale: 'hi-IN', style: 'short', duration: { weeks: 2, minutes: 12345, seconds: 1 } },
    { locale: 'ja-JP', style: 'narrow', duration: { hours: -1, seconds: -2 } },
    { locale: 'fr-FR', style: 'long', duration: { microseconds: 1, nanoseconds: 2 } },
    { locale: 'fr-CA', style: 'digital', duration: { seconds: -1, milliseconds: -2 } },
    { locale: 'ar-EG', style: 'digital', duration: { days: 1, seconds: 3, microseconds: 4 } },
    { locale: 'fi-FI', style: 'digital', duration: { minutes: 12, seconds: 5 } },
    { locale: 'en-US-u-nu-arab', style: 'digital', duration: { hours: 4, minutes: 7 } },
    { locale: 'en-US', style: 'digital', duration: { seconds: 0 } },
    { locale: 'kl', style: 'digital', duration: { seconds: 1 } },
    { locale: 'en-DK', style: 'digital', duration: { seconds: 1 } },
    {
      locale: 'ur-u-nu-arabext',
      style: 'digital',
      duration: { minutes: 1, seconds: 2, milliseconds: 125 },
    },
    { locale: 'ug-u-nu-arabext', style: 'digital', duration: { minutes: 1 } },
    { locale: 'fi-u-nu-arab', style: 'digital', duration: { minutes: 1 } },
    { locale: 'ckb', style: 'narrow', duration: { hours: 2, minutes: 9 } },
  ] satisfies { locale: string; style: Intl.DurationFormatStyle; duration: DurationLike }[])(
    'matches Intl for $locale in $style style with DurationFormat disabled',
    ({ locale, style, duration }) => {
      const expected = new Intl.DurationFormat(locale, { style }).format(duration);
      expect(formatDuration(locale, duration, { style })).toBe(expected);

      disableDurationFormat();

      expect(formatDuration(['zz-ZZ', new Intl.Locale(locale)], duration, { style })).toBe(
        expected,
      );
    },
  );

  it('uses the same validation for missing, mixed-sign, or fractional units', () => {
    disableDurationFormat();

    expect(() => formatDuration('en', {})).toThrow(TypeError);
    expect(() => formatDuration('en', { days: 1, hours: -3 })).toThrow(RangeError);
    expect(() => formatDuration('en', { milliseconds: 0.1 })).toThrow(RangeError);
  });
});

describe('duration rounding', () => {
  it.each([
    {
      duration: { seconds: 59, milliseconds: 500 },
      options: { largestUnit: 'minute', smallestUnit: 'second' },
      rounded: { minutes: 1 },
    },
    {
      duration: { seconds: -1, milliseconds: -500 },
      options: { smallestUnit: 'second', roundingMode: 'halfCeil' },
      rounded: { seconds: -1 },
    },
    {
      duration: { seconds: -1, milliseconds: -500 },
      options: { smallestUnit: 'second', roundingMode: 'halfFloor' },
      rounded: { seconds: -2 },
    },
    {
      duration: { seconds: 2, milliseconds: 500 },
      options: { smallestUnit: 'second', roundingMode: 'halfEven' },
      rounded: { seconds: 2 },
    },
    {
      duration: { hours: 49, minutes: 59 },
      options: { largestUnit: 'day', smallestUnit: 'hour', roundingMode: 'ceil' },
      rounded: { days: 2, hours: 2 },
    },
    {
      duration: { days: 2, hours: 23 },
      options: { smallestUnit: 'day', roundingMode: 'ceil' },
      rounded: { days: 3 },
    },
    {
      duration: { days: 1, milliseconds: 2, nanoseconds: 3 },
      options: { largestUnit: 'second' },
      rounded: { seconds: 86_400, milliseconds: 2, nanoseconds: 3 },
    },
    {
      duration: { microseconds: -999, nanoseconds: -999 },
      options: { smallestUnit: 'millisecond', roundingMode: 'floor' },
      rounded: { milliseconds: -1 },
    },
  ] as const)(
    'formats the balanced result for $duration using $options',
    ({ duration, options, rounded }) => {
      const expected = new Intl.DurationFormat('de-DE').format(rounded);
      expect(formatDuration('de-DE', duration, options)).toBe(expected);

      disableDurationFormat();

      expect(formatDuration('de-DE', duration, options)).toBe(expected);
    },
  );

  it.each([{ years: 1 }, { months: 1 }, { weeks: 1 }])(
    'rejects calendar-relative fields when rounding %j',
    (duration) => {
      expect(() => formatDuration('en', duration, { smallestUnit: 'day' })).toThrow(RangeError);
    },
  );

  it('rejects a rounding range whose units are inverted', () => {
    expect(() =>
      formatDuration('en', { seconds: 60 }, { largestUnit: 'millisecond', smallestUnit: 'second' }),
    ).toThrow(RangeError);
  });
});

it('rejects balanced fields outside the safe integer range', () => {
  expect(() =>
    formatDuration('en', { hours: 3_000_000_000, milliseconds: 1 }, {
      style: 'digital',
      largestUnit: 'millisecond',
    }),
  ).toThrow(RangeError);
});
