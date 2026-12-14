import { describe, expect, it } from 'vitest';
import { formatNumber, formatNumberToParts, getNumberFormat, toAsciiDigits } from '../index.js';

describe('number formatting', () => {
  it.each([
    { locale: 'de-DE', value: 1234.56 },
    { locale: 'fr-FR', value: 1234.56 },
    { locale: 'hi-IN', value: 1234567 },
    { locale: 'ar-EG', value: 1234.56 },
  ])('uses the Intl number convention for $locale', ({ locale, value }) => {
    const native = new Intl.NumberFormat(locale);
    expect(formatNumber(locale, value)).toBe(native.format(value));
    expect(formatNumberToParts(locale, value)).toEqual(native.formatToParts(value));
  });

  it.each([
    { currency: 'JPY', digits: 0 },
    { currency: 'KWD', digits: 3 },
  ])('uses $digits fraction digits for $currency', ({ currency, digits }) => {
    const options = { style: 'currency', currency } as const;
    const native = new Intl.NumberFormat('de-DE', options);
    const parts = formatNumberToParts('de-DE', 1234.56789, options);
    expect(parts).toEqual(native.formatToParts(1234.56789));
    expect(parts.find(({ type }) => type === 'fraction')?.value.length ?? 0).toBe(digits);
  });

  it('formats a percent fraction as percent text', () => {
    expect(formatNumber('en-US', 0.12, { style: 'percent' })).toBe('12%');
  });

  it('preserves exact decimal and bigint inputs beyond safe integer precision', () => {
    expect(formatNumber('en-US', '9007199254740993.125')).toBe('9,007,199,254,740,993.125');
    expect(formatNumber('en-US', 9007199254740993n)).toBe('9,007,199,254,740,993');
    expect(
      formatNumber('en-US', '9007199254740993.129', { style: 'currency', currency: 'USD' }),
    ).toBe('$9,007,199,254,740,993.13');
  });
});

describe(getNumberFormat, () => {
  it('returns an Intl formatter immediately and reuses equivalent requests', () => {
    const first = getNumberFormat(['de-DE', 'en'], { minimumFractionDigits: 2 });
    expect(first).toBeInstanceOf(Intl.NumberFormat);
    expect(getNumberFormat([new Intl.Locale('de-DE'), 'en'], { minimumFractionDigits: 2 })).toBe(
      first,
    );
  });

  it('validates Intl options when the formatter is requested', () => {
    expect(() => getNumberFormat('en', { minimumFractionDigits: -1 })).toThrow(RangeError);
  });
});

describe(toAsciiDigits, () => {
  it('exposes the shared Unicode digit normalization', () => {
    expect(toAsciiDigits('١२𝟛')).toBe('123');
  });
});

it('rejects invalid BCP 47 tags without normalizing underscores', () => {
  expect(() => getNumberFormat(['en-US', 'de_DE'])).toThrow(RangeError);
});
