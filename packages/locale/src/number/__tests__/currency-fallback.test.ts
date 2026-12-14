import { expect, it, vi } from 'vitest';
import { stubCurrencyNames } from './currency-name-fixture.js';

it('imports and parses currencies without Intl.supportedValuesOf', async () => {
  vi.stubGlobal('Intl', Object.create(Intl, { supportedValuesOf: { value: undefined } }));
  try {
    using _names = stubCurrencyNames((_locale, code) =>
      ['USD', 'XAD'].includes(code) ? 'shared test currency' : undefined,
    );
    const { parseNumber } = await import('../index.js');
    expect(parseNumber('en-US', 'usd 12.50', { style: 'currency', currency: 'USD' })).toEqual({
      state: 'valid',
      value: '12.5',
    });
    const options = { style: 'currency', currency: 'USD', currencyDisplay: 'name' } as const;
    expect(parseNumber('en-US', '12.50 shared test currency', { ...options, mode: 'strict' }))
      .toEqual({ state: 'valid', value: '12.5' });
    expect(parseNumber('en-US', '12.50 shared test currency', options)).toEqual({ state: 'invalid' });
  } finally {
    vi.unstubAllGlobals();
  }
});
