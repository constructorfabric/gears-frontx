import { expect, it } from 'vitest';
import { stubCurrencyNames } from './currency-name-fixture.js';
import { localeIndices } from '../../name/person-name-data.js';
import { selectSweepLocales } from '../../__tests__/sweep-locales.js';
import { formatNumber, parseNumber } from '../index.js';

const locales = selectSweepLocales(
  Intl.NumberFormat.supportedLocalesOf(Object.keys(localeIndices)),
);

function* currencyPasteCases(locale: string) {
  const decimal = new Intl.NumberFormat(locale);
  for (const currency of ['USD', 'JPY', 'KWD']) {
    const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
    const scale = 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 0);
    for (const number of [1234, 1.234, 1234.5, 0.5, 0.001]) {
      const shown = Math.round(number * scale) / scale;
      const parts = formatter.formatToParts(number);
      const body = parts
        .filter((part) => ['integer', 'decimal', 'group', 'fraction'].includes(part.type))
        .map((part) => part.value)
        .join('');
      yield { currency, text: `+${currency.toLowerCase()}${body}`, value: shown };
      yield { currency, text: `${body} ${currency}`, value: shown };
      yield { currency, text: decimal.format(number), value: number };
      yield {
        currency,
        text: parts.map((part) => part.value).join(''),
        value: shown,
        native: true,
      };
      yield {
        currency,
        text: parts
          .filter((part) => part.type !== 'currency')
          .map((part) => part.value)
          .join(''),
        value: shown,
      };
    }
  }
}

it.each(locales)('never changes the value of native decimal or currency paste in %s', (locale) => {
  for (const { currency, text, value, native } of currencyPasteCases(locale)) {
    const options = { style: 'currency', currency } as const;
    const strict = parseNumber(locale, text, { ...options, mode: 'strict' });
    const result = parseNumber(locale, text, options);
    if (native) {
      expect(result, `${locale} ${currency}: ${text}`).toEqual({ state: 'valid', value: String(value) });
      continue;
    }
    if (strict.state === 'valid' && result.state === 'valid') {
      expect(result, `${locale} ${currency}: ${text}`).toEqual(strict);
    }
    if (result.state === 'valid') {
      expect(result.value, text).toBe(String(value));
    } else {
      expect(result.state, text).toBe('invalid');
    }
  }
});

// cpt-frontx-locale-dod-numbers-round-trip
it.each(locales)('round-trips native and narrow currency symbols in %s', (locale) => {
  for (const currency of ['USD', 'CAD', 'AUD', 'MXN', 'CNY', 'SEK', 'NOK', 'EUR', 'CHF', 'INR', 'BRL']) {
    for (const currencyDisplay of ['symbol', 'narrowSymbol'] as const) {
      const options = { style: 'currency', currency, currencyDisplay } as const;
      for (const value of [-12, 12, 1234.5]) {
        const text = formatNumber(locale, value, options);
        const expected = { state: 'valid', value: String(value) };
        const label = `${locale} ${currency} ${currencyDisplay}: ${text}`;
        expect(parseNumber(locale, text, { ...options, mode: 'strict' }), label).toEqual(expected);
        expect(parseNumber(locale, text, options), label).toEqual(expected);
      }
    }
  }
});

it.each([
  'en-AT',
  'en-BE',
  'en-CH',
  'en-DE',
  'en-DK',
  'en-ES',
  'en-FI',
  'en-FR',
  'en-GB',
  'en-IE',
  'en-IT',
  'en-NL',
  'en-SE',
])('agrees on padded currency amounts with and without a marker in %s', (locale) => {
  for (const currency of ['USD', 'EUR', 'JPY']) {
    const field = { style: 'currency', currency } as const;
    for (const minimumIntegerDigits of [4, 5, 7]) {
      const digits = { minimumIntegerDigits, maximumFractionDigits: 0 };
      const formatter = new Intl.NumberFormat(locale, { ...field, ...digits });
      for (const amount of [-123, 1, 123, 500, 1234]) {
        const parts = formatter.formatToParts(amount);
        const marked = parts.map(({ value }) => value).join('');
        const unmarked = parts
          .filter(({ type }) => type !== 'currency')
          .map(({ value }) => value)
          .join('');
        const padded = { ...field, ...digits };
        const native = parseNumber(locale, marked, padded);
        expect(native, marked).toEqual({ state: 'valid', value: String(amount) });
        for (const [options, withMarker] of [
          [padded, native],
          [field, parseNumber(locale, marked, field)],
        ] as const) {
          const withoutMarker = parseNumber(locale, unmarked, options);
          if (withMarker.state === 'valid' && withoutMarker.state === 'valid') {
            expect(withoutMarker, marked).toEqual(withMarker);
          }
        }
      }
    }
  }
});

// cpt-frontx-locale-dod-numbers-round-trip
it('reads native currency names across locales, currencies, signs, and grouping', () => {
  const refusals: string[] = [];
  const wrongValues: string[] = [];
  for (const locale of locales) {
    for (const currency of ['USD', 'JPY', 'KWD']) {
      for (const useGrouping of ['always', false] as const) {
        const options = {
          style: 'currency',
          currency,
          currencyDisplay: 'name',
          useGrouping,
        } as const;
        const formatter = new Intl.NumberFormat(locale, options);
        const scale = 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 0);
        const integerOptions = { ...options, maximumFractionDigits: 0 };
        const integerFormatter = new Intl.NumberFormat(locale, integerOptions);
        const cases = [
          ...[1234, 1.234, 1234.5, 0.5].map((number) => ({
            text: formatter.format(number),
            value: String(Math.round(number * scale) / scale),
            options,
          })),
          ...[1246, -1246].map((number) => ({
            text: integerFormatter.format(number),
            value: String(number),
            options: integerOptions,
          })),
        ];
        for (const { text, value, options: parseOptions } of cases) {
          const result = parseNumber(locale, text, parseOptions);
          const label = `${locale} ${currency}: ${text}`;
          if (result.state !== 'valid') {
            refusals.push(label);
          } else if (result.value !== value) {
            wrongValues.push(`${label}: expected ${value}, got ${result.value}`);
          }
        }
      }
    }
  }
  expect(wrongValues).toEqual([]);
  expect(refusals).toEqual([]);
}, 60_000);

it.each([
  { inputLocales: ['en-US', 'en-IN'], currencies: ['VES', 'VEF'] },
  { inputLocales: ['zh-Hant', 'zh-Hant-HK'], currencies: ['NIO', 'NIC'] },
  { inputLocales: ['shn', 'shn-TH'], currencies: ['XBB', 'XEU'] },
])(
  'rejects shared currency names for $currencies in $inputLocales',
  ({ inputLocales, currencies }) => {
    const numberingSystem = 'fullwide';
    const resolvedLocales = inputLocales.map(
      (locale) => new Intl.NumberFormat(locale).resolvedOptions().locale,
    );
    using _fixture = stubCurrencyNames((locale, currency) =>
      resolvedLocales.includes(locale) && currencies.includes(currency)
        ? 'shared currency name'
        : undefined,
    );
    const names = new Map<string, Map<string, string>>();
    for (const locale of inputLocales) {
      for (const currency of currencies) {
        const formatter = new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          currencyDisplay: 'name',
          numberingSystem,
        });
        for (const amount of [1, 2, 12]) {
          const parts = formatter.formatToParts(amount);
          const name = parts.find((part) => part.type === 'currency')!.value;
          const owners = names.get(name) ?? new Map<string, string>();
          owners.set(currency, parts.map((part) => part.value).join(''));
          names.set(name, owners);
        }
      }
    }

    const shared = [...names.values()].filter((owners) => owners.size > 1);
    expect(shared.length).toBeGreaterThan(0);
    for (const owners of shared) {
      for (const [currency, text] of owners) {
        const options = {
          style: 'currency',
          currency,
          currencyDisplay: 'name',
          numberingSystem,
          inputLocales,
        } as const;
        expect(parseNumber(inputLocales[0], text, options), text).toEqual({ state: 'invalid' });
      }
    }
  },
);
