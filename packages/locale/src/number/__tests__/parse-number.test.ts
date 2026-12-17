import { expect, it } from 'vitest';
import { localeIndices } from '../../name/person-name-data.js';
import { stubCurrencyNames } from './currency-name-fixture.js';
import { formatNumber, parseNumber, toAsciiDigits } from '../index.js';

it.each([
  ['en-US', '1,234.5', '1234.5'],
  ['de-DE', '1234,5', '1234.5'],
  ['de-DE', '1.234,5', '1234.5'],
  ['hi-IN', '12,34,567', '1234567'],
  ['fr-FR', ' 1 234,5 ', '1234.5'],
  ['ar-EG', '١٬٢٣٤٫٥٦', '1234.56'],
  ['ar-EG', '1٬234٫56', '1234.56'],
  ['en-US', '9,007,199,254,740,993.125', '9007199254740993.125'],
])('reads %s decimal output %s exactly', (locale, text, value) => {
  expect(parseNumber(locale, text)).toEqual({ state: 'valid', value });
});

it.each([
  { locale: 'de', text: '0.125', options: {} },
  { locale: 'en', text: '0,125', options: {} },
  { locale: 'en', text: '0,125%', options: { style: 'percent' } },
  { locale: 'en', text: '0,000,001', options: {} },
  { locale: 'en', text: '00,125', options: {} },
  { locale: 'en', text: '000,125', options: {} },
  { locale: 'en', text: '01,125', options: {} },
  { locale: 'ar-EG', text: '٠٬١٢٥', options: {} },
] as const)('rejects a zero-led group in $locale input $text', ({ locale, text, options }) => {
  expect(parseNumber(locale, text, options)).toEqual({ state: 'invalid' });
  expect(parseNumber(locale, text, { ...options, mode: 'strict' })).toEqual({ state: 'invalid' });
});

it.each([
  { locale: 'es-ES', text: '1.234,5', options: {} },
  { locale: 'pl-PL', text: '1 234,5', options: {} },
  { locale: 'pt-PT', text: '1 234,5', options: {} },
  { locale: 'es-ES', text: '1.234,50 €', options: { style: 'currency', currency: 'EUR' } },
  { locale: 'en-US', text: '1,234.5', options: { useGrouping: 'min2' } },
] as const)(
  'accepts grouped $locale paste $text regardless of grouping defaults',
  ({ locale, text, options }) => {
    expect(parseNumber(locale, text, options)).toEqual({ state: 'valid', value: '1234.5' });
  },
);

it.each([
  { locale: 'ja-JP', currency: 'JPY', amount: 12345, value: '12345' },
  { locale: 'ar-KW', currency: 'KWD', amount: 12345.678, value: '12345.678' },
] as const)(
  'accepts native $locale $currency paste in both digit sets',
  ({ locale, currency, amount, value }) => {
    const options = { style: 'currency', currency } as const;
    for (const useGrouping of [undefined, false]) {
      const text = new Intl.NumberFormat(locale, { ...options, useGrouping }).format(amount);
      for (const input of new Set([text, toAsciiDigits(text)])) {
        expect(parseNumber(locale, input, { ...options, mode: 'strict' }), input).toEqual({
          state: 'valid',
          value,
        });
      }
    }
  },
);

it.each(['de-DE', 'fr-FR', 'hi-IN', 'ar-EG'])('accepts native %s decimal paste', (locale) => {
  const text = new Intl.NumberFormat(locale).format(12345.6);
  expect(parseNumber(locale, text)).toEqual({ state: 'valid', value: '12345.6' });
});

it('accepts native percent paste as a fraction', () => {
  const options = { style: 'percent' } as const;
  const text = new Intl.NumberFormat('fr-FR', options).format(0.12);
  expect(parseNumber('fr-FR', text, options)).toEqual({ state: 'valid', value: '0.12' });
});

it.each([
  ['he', '5 ק״מ'],
  ['ar', '5 كم'],
  ['fa', '۵ کیلومتر'],
  ['ur', '5 کلو میٹر'],
  ['ps', '۵ km'],
  ['ckb', '٥ km'],
  ['sd', '٥ ڪلوميٽر'],
  ['en', '5 km'],
])('accepts both typed minus signs for %s units', (locale, amount) => {
  const options = { style: 'unit', unit: 'kilometer' } as const;
  for (const sign of ['-', '−']) {
    expect(parseNumber(locale, sign + amount, options), sign + amount).toEqual({
      state: 'valid',
      value: '-5',
    });
  }
  const native = formatNumber(locale, -5, options);
  expect(parseNumber(locale, native, { ...options, mode: 'strict' })).toEqual({
    state: 'valid',
    value: '-5',
  });
});

for (const [locale, unit, input] of [
  ['eu', 'percent', '-% 5'],
  ['tr', 'percent', '−%5'],
  ['ku', 'percent', '−%5'],
  ['tok', 'percent', '−%5'],
  ['ha', 'kilometer', '−5 km'],
] as const) {
  const options = { style: 'unit', unit } as const;
  // ICU 78 changed the unit position for Hausa and Toki Pona.
  const native = new Intl.NumberFormat(locale, options).format(-5);
  it.runIf(native.replace('−', '-').replaceAll('\u00a0', ' ') === input.replace('−', '-'))(
    `reads a typed minus in ${locale} input ${input}`,
    () => {
      expect(parseNumber(locale, input, options)).toEqual({ state: 'valid', value: '-5' });
    },
  );
}

it('reads both leading minus signs across supported unit locales', () => {
  for (const locale of Intl.NumberFormat.supportedLocalesOf(Object.keys(localeIndices))) {
    for (const unit of ['kilometer', 'percent']) {
      const options = { style: 'unit', unit } as const;
      const native = new Intl.NumberFormat(locale, options).format(-5);
      for (const sign of ['-', '−']) {
        const input = native.replace(/^\p{Bidi_Control}*[−-]\p{Bidi_Control}*/u, sign);
        expect(parseNumber(locale, input, options), locale + ' ' + input).toEqual({
          state: 'valid',
          value: '-5',
        });
      }
    }
  }
});

it('distinguishes typed and formatter-shaped Hebrew signs in strict mode', () => {
  const options = { style: 'unit', unit: 'kilometer' } as const;
  expect(parseNumber('he', '-5')).toEqual({ state: 'valid', value: '-5' });
  expect(parseNumber('he', '-5 ק״מ', { ...options, mode: 'strict' })).toEqual({
    state: 'invalid',
  });
});

it.each([
  ['fa', '(€ ۵٫۰۰)'],
  ['fa-AF', '(€ ۵٫۰۰)'],
  ['en', '(€5.00)'],
  ['fr', '(5,00 €)'],
  ['ja', '(€5.00)'],
  ['nl', '(€ 5,00)'],
  ['ur', '(€5.00)'],
  ['ar', '(5.00€)'],
  ['ps', '(€۵٫۰۰)'],
])('accepts typed accounting parentheses in %s', (locale, text) => {
  const options = { style: 'currency', currency: 'EUR', currencySign: 'accounting' } as const;
  expect(parseNumber(locale, text, options)).toEqual({ state: 'valid', value: '-5' });
  const native = formatNumber(locale, -5, options);
  expect(parseNumber(locale, native, options)).toEqual({ state: 'valid', value: '-5' });
});

it('requires the formatted accounting affixes in strict mode', () => {
  const options = {
    style: 'currency',
    currency: 'EUR',
    currencySign: 'accounting',
    mode: 'strict',
  } as const;
  expect(parseNumber('fa', '(€ ۵٫۰۰)', options)).toEqual({ state: 'invalid' });
  expect(parseNumber('fa', '\u200e(€ ۵٫۰۰)', options)).toEqual({ state: 'valid', value: '-5' });
  expect(parseNumber('he', '(€ 5.00)', { ...options, mode: 'lenient' })).toEqual({
    state: 'invalid',
  });
});

it.each([
  {
    options: { style: 'currency', currency: 'USD', currencySign: 'accounting' },
    number: -1234.5,
    value: '-1234.5',
  },
  {
    options: { style: 'currency', currency: 'USD', currencyDisplay: 'name' },
    number: 2,
    value: '2',
  },
  {
    options: { style: 'currency', currency: 'USD', currencyDisplay: 'code', signDisplay: 'always' },
    number: 2,
    value: '2',
  },
  { options: { style: 'percent' }, number: 0.12, value: '0.12' },
  { options: { style: 'unit', unit: 'meter' }, number: 2, value: '2' },
] as const)('reads native output under $options', ({ options, number, value }) => {
  const text = formatNumber('en-US', number, options);
  expect(parseNumber('en-US', text, { ...options, mode: 'strict' })).toEqual({
    state: 'valid',
    value,
  });
});

it.each([
  { options: { style: 'percent' }, amount: 0.005, value: '0.005' },
  { options: { style: 'currency', currency: 'USD' }, amount: 1.5, value: '1.5' },
  { options: { style: 'decimal' }, amount: 1.5, value: '1.5' },
] as const)(
  'reads native $options.style output with fractional rounding increments',
  ({ options, amount, value }) => {
    const rounding = {
      ...options,
      roundingMode: 'trunc',
      roundingIncrement: 5,
      trailingZeroDisplay: 'stripIfInteger',
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    } as const;
    const text = new Intl.NumberFormat('en-US', rounding).format(amount);
    expect(parseNumber('en-US', text, { ...rounding, mode: 'strict' })).toEqual({
      state: 'valid',
      value,
    });
  },
);

it.each([
  [true, 1246],
  [true, -1246],
  [false, 1246],
  [false, -1246],
] as const)('reads Cebuano currency names with grouping %s for %s', (useGrouping, amount) => {
  const options = {
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'name',
    maximumFractionDigits: 0,
    useGrouping,
  } as const;
  const text = new Intl.NumberFormat('ceb', options).format(amount);
  expect(parseNumber('ceb', text, options)).toEqual({ state: 'valid', value: String(amount) });
});

it.each([
  ['en-DE', 'SLL', 'SLL\u00a01.2 Sierra Leonean leones (1964—2022)2'],
  ['tr-TR', 'ZWL', 'ZWL\u00a01,2 Zimbabve Doları (2009)2'],
])('cannot read digits from the currency name in %s %s', (locale, currency, text) => {
  const options = {
    style: 'currency',
    currency,
    currencyDisplay: 'name',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  } as const;
  expect([{ state: 'valid', value: '1.22' }, { state: 'invalid' }]).toContainEqual(
    parseNumber(locale, text, options),
  );
});

it.each(['1234.5', '1,2,3', '+1', '1−', '1,', '1\u200f2', '1\t234', '١٢'])(
  'rejects text outside the German decimal pattern: %j',
  (text) => {
    expect(parseNumber('de-DE', text, { mode: 'strict' })).toEqual({ state: 'invalid' });
  },
);

it('reads a longer German fraction and rejects the same text as malformed US grouping', () => {
  expect(parseNumber('de-DE', '1,2345')).toEqual({ state: 'valid', value: '1.2345' });
  expect(parseNumber('en-US', '1,2345')).toEqual({ state: 'invalid' });
});

it.each(['1.234', '1,234', 'USD 1.234', '€1,234.00'])(
  'rejects text outside the requested USD form in en-DE: %s',
  (text) => {
    expect(parseNumber('en-DE', text, { style: 'currency', currency: 'USD' })).toEqual({
      state: 'invalid',
    });
  },
);

it.each([
  { minimumIntegerDigits: 5 },
  { minimumFractionDigits: 3 },
  { maximumSignificantDigits: 2 },
  { roundingIncrement: 5 },
] as const)('rejects markerless USD ambiguity in en-DE with %j', (digits) => {
  const options = { style: 'currency', currency: 'USD', ...digits } as const;
  expect(parseNumber('en-DE', '1.234', options)).toEqual({ state: 'invalid' });
});

it.each([
  ['12%', '0.12'],
  ['12.5%', '0.125'],
  ['12.5', '0.125'],
  ['-12.5', '-0.125'],
])('reads percent paste %s as a fraction with or without the sign', (text, value) => {
  expect(parseNumber('en-US', text, { style: 'percent' })).toEqual({ state: 'valid', value });
});

it.each(['12 %', '%12.5', '12.5 %'])('rejects non-native percent affixes in %s', (text) => {
  expect(parseNumber('en-US', text, { style: 'percent', mode: 'strict' })).toEqual({
    state: 'invalid',
  });
});

it.each([
  {
    locale: 'en-US',
    text: '$1234.5',
    options: { style: 'currency', currency: 'USD' },
    value: '1234.5',
  },
  {
    locale: 'en-US',
    text: '1,234.00',
    options: { style: 'currency', currency: 'USD' },
    value: '1234',
  },
  {
    locale: 'en-US',
    text: '$1,234.567',
    options: { style: 'currency', currency: 'USD' },
    value: '1234.567',
  },
  {
    locale: 'de-DE',
    text: '1234,5',
    options: { style: 'currency', currency: 'EUR' },
    value: '1234.5',
  },
  { locale: 'en-DE', text: '1234', options: { style: 'currency', currency: 'USD' }, value: '1234' },
  { locale: 'en-US', text: '1.2345', options: { maximumFractionDigits: 2 }, value: '1.2345' },
  { locale: 'en-US', text: '1.2000', options: { maximumFractionDigits: 2 }, value: '1.2' },
] as const)('preserves the typed value in $locale $text', ({ locale, text, options, value }) => {
  expect(parseNumber(locale, text, { ...options, mode: 'strict' })).toEqual({
    state: 'valid',
    value,
  });
});

it('requires a euro marker when the amount looks like Cape Verdean escudos', () => {
  const options = { style: 'currency', currency: 'EUR' } as const;
  expect(parseNumber('pt-CV', '1$23', options)).toEqual({ state: 'invalid' });
  expect(parseNumber('pt-CV', '1$23 €', options)).toEqual({ state: 'valid', value: '1.23' });
});

it.each([
  { locale: 'ar-EG', text: '١٢٫٥', options: { style: 'percent' }, value: '0.125' },
  {
    locale: 'ar-KW',
    text: '١٬٢٣٤٫٥٠٠',
    options: { style: 'currency', currency: 'KWD' },
    value: '1234.5',
  },
  {
    locale: 'he-IL',
    text: '1,234.50',
    options: { style: 'currency', currency: 'ILS' },
    value: '1234.5',
  },
  {
    locale: 'en-US',
    text: '1234.5',
    options: { style: 'currency', currency: 'USD' },
    value: '1234.5',
  },
] as const)(
  'reads markerless $locale text $text as a plain number',
  ({ locale, text, options, value }) => {
    expect(parseNumber(locale, text, options)).toEqual({ state: 'valid', value });
  },
);

it('can omit a currency code and its spacing without dropping the minus sign', () => {
  const options = { style: 'currency', currency: 'USD', currencyDisplay: 'code' } as const;
  expect(parseNumber('en-US', '-1234.5', options)).toEqual({ state: 'valid', value: '-1234.5' });
  expect(parseNumber('en-US', '-USD1234.5', { ...options, mode: 'strict' })).toEqual({
    state: 'invalid',
  });
});

it.each(['1234.5', '12,34,5', '1234,5 € €'])('rejects invalid German currency paste %s', (text) => {
  expect(parseNumber('de-DE', text, { style: 'currency', currency: 'EUR' })).toEqual({
    state: 'invalid',
  });
});

it.each(['0', '1', ''])('rejects signDisplay never before reading %j', (text) => {
  expect(() => parseNumber('en-US', text, { signDisplay: 'never' })).toThrow(RangeError);
});

it('reads a finite bigint beyond the range of Number exactly', () => {
  const value = 10n ** 309n;
  const options = { useGrouping: false } as const;
  const text = formatNumber('en-US', value, options);
  expect(parseNumber('en-US', text, options)).toEqual({ state: 'valid', value: value.toString() });
});

it.each(['en-US', 'ar-EG'])('accepts native sub-percent fractions in %s', (locale) => {
  const options = { style: 'percent', maximumSignificantDigits: 2 } as const;
  const text = new Intl.NumberFormat(locale, options).format(0.0012);
  expect(parseNumber(locale, text, options)).toEqual({ state: 'valid', value: '0.0012' });
});

it.each(['decimal', 'percent'] as const)('commits unsigned zero as 0 in %s', (style) => {
  for (const signDisplay of ['exceptZero', 'negative'] as const) {
    const options = { style, signDisplay };
    for (const number of [0, -0]) {
      const text = formatNumber('en-US', number, options);
      expect(parseNumber('en-US', text, options), text).toEqual({ state: 'valid', value: '0' });
    }
  }
});

it.each(['decimal', 'percent'] as const)('preserves a distinct negative zero in %s', (style) => {
  for (const signDisplay of ['auto', 'always'] as const) {
    const options = { style, signDisplay };
    expect(parseNumber('en-US', formatNumber('en-US', -0, options), options)).toEqual({
      state: 'valid',
      value: '-0',
    });
  }
});

it.each(['compact', 'scientific', 'engineering'] as const)(
  'rejects %s notation at runtime while formatting still supports it',
  (notation) => {
    const options = { style: 'decimal', notation } as const;
    const text = formatNumber('en-US', 1200, options);
    expect(() => parseNumber('en-US', text, options)).toThrow(RangeError);
  },
);

it('accepts standard notation when supplied at runtime', () => {
  const options = { style: 'decimal', notation: 'standard' } as const;
  expect(parseNumber('en-US', '1,200', options)).toEqual({ state: 'valid', value: '1200' });
});

it('keeps empty input distinct and rejects underscore tags', () => {
  expect(parseNumber('en-US', '  ')).toEqual({ state: 'empty' });
  expect(() => parseNumber('en_US', '')).toThrow(RangeError);
});

it.each([
  ['en-US', '+9007199254740993.125', {}, '9007199254740993.125'],
  ['en-US', '+12 m', { style: 'unit', unit: 'meter' }, '12'],
  ['en-US', 'usd-12', { style: 'currency', currency: 'USD' }, '-12'],
  ['en-US', '+00012.50', {}, '12.5'],
  ['de-DE', '+1.234,56', {}, '1234.56'],
  ['de-CH', "1'234.50", {}, '1234.5'],
  ['sv-SE', '-1 234,5', {}, '-1234.5'],
  ['en-US', '−12', {}, '-12'],
  ['fr-FR', '€1 234,56', { style: 'currency', currency: 'EUR' }, '1234.56'],
  ['de-DE', '1234,5eur', { style: 'currency', currency: 'EUR' }, '1234.5'],
  ['en-US', '12₽', { style: 'currency', currency: 'RUB' }, '12'],
  ['en-US', 'US dollars 2', { style: 'currency', currency: 'USD' }, '2'],
  ['en-US', '(12.50 usd)', { style: 'currency', currency: 'USD' }, '-12.5'],
  ['en-DE', '1,23 EUR', { style: 'currency', currency: 'EUR' }, '1.23'],
  ['es-MX', 'usd 12.5', { style: 'currency', currency: 'USD' }, '12.5'],
  ['ja-JP', '1234jpy', { style: 'currency', currency: 'JPY' }, '1234'],
  ['ar-EG', 'kwd١٢٫٣٤٥', { style: 'currency', currency: 'KWD' }, '12.345'],
  ['en-US', '%12.34567890123456789', { style: 'percent' }, '0.1234567890123456789'],
  ['fr-FR', '12,5%', { style: 'percent' }, '0.125'],
  ['ar-EG', '٪ ١٢٫٥', { style: 'percent' }, '0.125'],
] as const)('reads %s %s losslessly', (locale, text, options, value) => {
  expect(parseNumber(locale, text, options)).toEqual({ state: 'valid', value });
});

it.each([
  ['en-US', '12\u200f34', {}],
  ['en-US', '- 5', {}],
  ['de-CH', "12'34", {}],
  ['de-DE', "1'234", {}],
  [
    'en-DE',
    'SLL 1.2 Sierra Leonean leones (1964—2022)2x',
    { style: 'currency', currency: 'SLL', currencyDisplay: 'name' },
  ],
  ['en-US', '€1,234', { style: 'currency', currency: 'USD' }],

  ['es-MX', '$12', { style: 'currency', currency: 'USD' }],
  ['en-DE', '€1,23', { style: 'currency', currency: 'EUR' }],
  ['en-DE', '1,234 €', { style: 'currency', currency: 'EUR' }],
  ['de-DE', '(123 EUR)', { style: 'currency', currency: 'EUR' }],
  ['en-US', '(-12 USD)', { style: 'currency', currency: 'USD' }],
  ['en-US', '%12%', { style: 'percent' }],
] as const)('refuses %s %s', (locale, text, options) => {
  expect(parseNumber(locale, text, options)).toEqual({ state: 'invalid' });
});

it('requires agreement among complete input grammars', () => {
  const options = { inputLocales: ['de-DE', 'en-US'] };
  expect(parseNumber('de-DE', '1.234', options)).toEqual({ state: 'invalid' });
  expect(parseNumber('de-DE', '1234', options)).toEqual({ state: 'valid', value: '1234' });
  expect(parseNumber(options.inputLocales, '1.234')).toEqual({ state: 'invalid' });
  expect(parseNumber('de-DE', '1.234', { ...options, mode: 'strict' })).toEqual({
    state: 'valid',
    value: '1234',
  });
  expect(parseNumber('en-US', '1,23', { inputLocales: ['de-DE'] })).toEqual({
    state: 'valid',
    value: '1.23',
  });
});

it.each([
  ['en-US', 'USD', '$12', '12'],
  ['en-US', 'USD', '$1,234.50', '1234.5'],
  ['en-AU', 'AUD', '$12', '12'],
  ['en-DE', 'EUR', '€1,234', '1234'],
])('preserves the native %s %s reading of %s', (locale, currency, text, value) => {
  const options = { style: 'currency', currency } as const;
  const strict = parseNumber(locale, text, { ...options, mode: 'strict' });
  expect(strict).toEqual({ state: 'valid', value });
  expect(parseNumber(locale, text, options)).toEqual(strict);
});

it.each([
  ['0,123', '0.123', '123'],
  ['0,500', '0.5', '500'],
])('rejects fallback zero-led currency groups in %s in en-DE', (text, decimal, currency) => {
  const options = { style: 'currency', currency: 'USD' } as const;
  expect(parseNumber('en-DE', `US$${text}`, options)).toEqual({ state: 'invalid' });
  expect(parseNumber('en-DE', `US$${text}`, { ...options, minimumIntegerDigits: 4 })).toEqual({
    state: 'valid',
    value: currency,
  });
  expect(parseNumber('en-DE', text, options)).toEqual({ state: 'invalid' });
  expect(parseNumber('en-DE', text, { ...options, mode: 'strict' })).toEqual({
    state: 'valid',
    value: decimal,
  });
});

it('compares native currency readings across input locales', () => {
  expect(parseNumber(['en-DE', 'de-DE'], '€1,234', { style: 'currency', currency: 'EUR' })).toEqual(
    { state: 'invalid' },
  );
});

it.each([
  ['en', 'CAD', '$1,234.50', '1234.5'],
  ['en', 'CAD', '$12', '12'],
  ['es-MX', 'USD', '$12', '12'],
])('accepts %s %s narrow output %s only with the opt-in', (locale, currency, text, value) => {
  const options = { style: 'currency', currency } as const;
  const narrow = { ...options, currencyDisplay: 'narrowSymbol' } as const;
  expect(parseNumber(locale, text, options)).toEqual({ state: 'invalid' });
  expect(parseNumber(locale, text, { ...narrow, mode: 'strict' })).toEqual({ state: 'valid', value });
  expect(parseNumber(locale, text, narrow)).toEqual({ state: 'valid', value });
});

it.each(['US$12', 'USD12', '12 usd'])('rejects foreign marker %s in a CAD field', (text) => {
  const options = { style: 'currency', currency: 'CAD' } as const;
  expect(parseNumber(['en', 'en-CA'], text, options)).toEqual({ state: 'invalid' });
  expect(
    parseNumber(['en', 'en-CA'], text, { ...options, currencyDisplay: 'narrowSymbol' }),
  ).toEqual({ state: 'invalid' });
});

// ICU 78 uses ANG for XCG in Albanian. Earlier data uses Cg.
const albanianXcg = { style: 'currency', currency: 'XCG', currencyDisplay: 'narrowSymbol' } as const;
const usesAng = new Intl.NumberFormat('sq', albanianXcg)
  .formatToParts(12)
  .some(({ type, value }) => type === 'currency' && value === 'ANG');

it.runIf(usesAng)("vetoes a narrow symbol that is another currency's ISO code", () => {
  const options = albanianXcg;
  expect(parseNumber('sq', '12,00 ANG', { ...options, mode: 'strict' })).toEqual({
    state: 'valid',
    value: '12',
  });
  expect(parseNumber(['sq', 'sq-MK'], '12,00 ANG', options)).toEqual({ state: 'invalid' });
});

it('accepts a configured narrow symbol across locales while still requiring numeric agreement', () => {
  const options = { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol' } as const;
  expect(parseNumber(['en-US', 'en-AU'], '$12', options)).toEqual({ state: 'valid', value: '12' });
  expect(parseNumber(['en-US', 'es-MX'], '$1,234.50', options)).toEqual({
    state: 'valid',
    value: '1234.5',
  });
  expect(parseNumber(['en-US', 'de-DE'], '$1,234', options)).toEqual({ state: 'invalid' });
});

it('retains the veto in a locale that uses a different narrow symbol for the field currency', () => {
  const options = { style: 'currency', currency: 'AUD', currencyDisplay: 'narrowSymbol' } as const;
  // Afrikaans uses $ for narrow AUD, but Belarusian uses A$ and reserves $ for USD.
  expect(parseNumber('af', '$12,00', options)).toEqual({ state: 'valid', value: '12' });
  expect(parseNumber(['af', 'be'], '$12,00', options)).toEqual({ state: 'invalid' });
});

it.each(['SEK', 'NOK'])('rejects kr when it is a shared narrow symbol for %s', (currency) => {
  const options = { style: 'currency', currency } as const;

  expect(parseNumber('en-US', 'kr12', options)).toEqual({ state: 'invalid' });
});

it.each(['$12.00', '12 $', '$-12'])(
  'should reject %s when an input locale reads the symbol as AUD',
  (text) => {
    const options = { style: 'currency', currency: 'USD' } as const;

    expect(parseNumber(['en-US', 'en-AU'], text, options)).toEqual({ state: 'invalid' });
  },
);

it.each(['VES', 'VEF'])(
  'should reject a currency name that input locales assign differently for %s',
  (currency) => {
    const options = {
      style: 'currency',
      currency,
      numberingSystem: 'fullwide',
      inputLocales: ['en-US', 'en-IN'],
    } as const;

    using _names = stubCurrencyNames((locale, code) =>
      (locale === 'en-US' && code === 'VES') || (locale === 'en-IN' && code === 'VEF')
        ? 'shared bolívars'
        : undefined,
    );
    const nameLocale = currency === 'VES' ? 'en-US' : 'en-IN';
    const text = new Intl.NumberFormat(nameLocale, { ...options, currencyDisplay: 'name' })
      .formatToParts(12)
      .map(({ value }) => value)
      .join('');
    expect(parseNumber(nameLocale, text, { ...options, inputLocales: [nameLocale] })).toEqual({
      state: 'valid',
      value: '12',
    });
    expect(parseNumber('en-US', text, options)).toEqual({
      state: 'invalid',
    });
  },
);

it.each(['NIO', 'NIC'])(
  'should reject a shared currency name in one input locale for %s',
  (currency) => {
    const options = { style: 'currency', currency, currencyDisplay: 'name', numberingSystem: 'fullwide' } as const;

    using _names = stubCurrencyNames((locale, code) =>
      locale.startsWith('zh-Hant') && ['NIO', 'NIC'].includes(code) ? '共用貨幣名稱' : undefined,
    );
    const text = new Intl.NumberFormat('zh-Hant', options)
      .formatToParts(12)
      .map(({ value }) => value)
      .join('');
    expect(parseNumber('zh-Hant', text, { ...options, mode: 'strict' })).toEqual({
      state: 'valid',
      value: '12',
    });
    expect(parseNumber('zh-Hant', text, options)).toEqual({ state: 'invalid' });
  },
);

it.each([
  ['nio 12.00', { state: 'valid', value: '12' }],
  ['nic 12.00', { state: 'invalid' }],
] as const)(
  'should use the ISO code to distinguish currencies with a shared name in %s',
  (text, expected) => {
    const options = {
      style: 'currency',
      currency: 'NIO',
      inputLocales: ['zh-Hant', 'zh-Hant-HK'],
    } as const;

    expect(parseNumber('zh-Hant', text, options)).toEqual(expected);
  },
);

it.each(['$1,234.56', '$12'])(
  'should veto the foreign symbol independently of separators in %s',
  (text) => {
    const options = {
      style: 'currency',
      currency: 'USD',
      inputLocales: ['en-US', 'es-CL'],
    } as const;

    expect(parseNumber('en-US', text, options)).toEqual({ state: 'invalid' });
  },
);

it.each([
  ['$1,234.56', ['en-US']],
  ['USD 1,234.56', ['en-US', 'es-CL']],
  ['US$1.234,56', ['en-US', 'es-CL']],
] as const)(
  'should accept a currency marker with consistent ownership in %s',
  (text, inputLocales) => {
    const options = { style: 'currency', currency: 'USD', inputLocales } as const;

    expect(parseNumber('en-US', text, options)).toEqual({ state: 'valid', value: '1234.56' });
  },
);

it.each(['lenient', 'strict'] as const)(
  'should apply inherited percent options in %s mode',
  (mode) => {
    const options = Object.create({ mode, style: 'percent' });

    expect(parseNumber('en-US', '25', options)).toEqual({ state: 'valid', value: '0.25' });
  },
);

it('preserves long strict fractions and still checks grouping and affixes', () => {
  const fraction = `${'0'.repeat(100)}1`;
  const options = { mode: 'strict' } as const;
  expect(parseNumber('en', `0.${fraction}`, options)).toEqual({
    state: 'valid',
    value: `0.${fraction}`,
  });
  const percent = { ...options, style: 'percent' } as const;
  const text = `1,234.${fraction}%`;
  expect(parseNumber('en', text, percent)).toEqual({
    state: 'valid',
    value: `12.34${fraction}`,
  });
  for (const mutated of [text.replace('1,234', '12,34'), text.replace('%', '‰')]) {
    expect(mutated).not.toBe(text);
    expect(parseNumber('en', mutated, percent)).toEqual({ state: 'invalid' });
  }
});

it.each([2, 101])('preserves %i fraction digits beyond the Intl decimal magnitude range', (width) => {
  const whole = '9'.repeat(312);
  const fraction = '1'.repeat(width);
  const value = `${whole}.${fraction}`;
  const options = { mode: 'strict', useGrouping: false } as const;

  expect(parseNumber('en', value, options)).toEqual({ state: 'valid', value });
  expect(parseNumber('en', `-${value}%`, { ...options, style: 'percent' })).toEqual({
    state: 'valid',
    value: `-${whole.slice(2)}.99${fraction}`,
  });
});

it('checks the fractional currency name for a huge strict amount', () => {
  const whole = '9'.repeat(310);
  const options = {
    mode: 'strict',
    style: 'currency',
    currency: 'USD',
    currencyDisplay: 'name',
    useGrouping: false,
  } as const;

  expect(parseNumber('lt', `${whole},11 JAV dolerio`, options)).toEqual({
    state: 'valid',
    value: `${whole}.11`,
  });
  expect(parseNumber('lt', `${whole},11 JAV dolerių`, options)).toEqual({ state: 'invalid' });
});
