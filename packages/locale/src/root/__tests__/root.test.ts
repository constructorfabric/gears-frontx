import { describe, expect, it, vi } from 'vitest';
import {
  formatList,
  getDirection,
  getDisplayName,
  getPlural,
  getStringComparator,
} from '../index.js';

// cpt-frontx-locale-dod-locale-facts-intl-facts
describe('root Intl formatters', () => {
  it('uses the requested collation and options for a bound comparator', () => {
    const compare = getStringComparator([new Intl.Locale('de-DE'), 'en'], {
      numeric: true,
      sensitivity: 'base',
    });

    expect(compare('ä2', 'a10')).toBeLessThan(0);
    expect(compare('Ä', 'a')).toBe(0);
  });

  it('selects plural categories using the requested type', () => {
    expect(getPlural('en', 2, { type: 'ordinal' })).toBe('two');
    expect(getPlural('en', 2, { type: 'cardinal' })).toBe('other');
  });

  it('formats a readonly list with the requested list type', () => {
    const items = ['A', 'B', 'C'] as const;
    const options = { type: 'disjunction' } as const;

    expect(formatList('es-ES', items, options)).toBe(
      new Intl.ListFormat('es-ES', options).format(items),
    );
  });

  it('uses the display-name fallback policy for an unknown code', () => {
    expect(getDisplayName('de', 'ZZ', { type: 'language', fallback: 'none' })).toBeUndefined();
    expect(getDisplayName('de', 'US', { type: 'region' })).toBe(
      new Intl.DisplayNames('de', { type: 'region' }).of('US'),
    );
  });
});

// cpt-frontx-locale-dod-locale-facts-direction-measurement
describe(getDirection, () => {
  it.each(['en', 'ar', 'he', 'fa', 'az-Arab', 'ar-Latn', 'ff-Adlm'])(
    'matches native direction for %s when getTextInfo is absent',
    (locale) => {
      const { direction: expected } = new Intl.Locale(locale).maximize().getTextInfo();
      const nativeMaximize = Intl.Locale.prototype.maximize;
      using maximize = vi.spyOn(Intl.Locale.prototype, 'maximize');
      maximize.mockImplementation(function (this: Intl.Locale) {
        const maximized = nativeMaximize.call(this);
        Object.defineProperty(maximized, 'getTextInfo', { value: undefined });
        return maximized;
      });

      expect(getDirection(['zz-ZZ', locale, 'de'])).toBe(expected);
    },
  );

  it.each(['arz', 'und-Arab'])('reports right-to-left direction for %s', (locale) => {
    const defaultOptions = new Intl.DateTimeFormat('en-US').resolvedOptions();
    using resolve = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
    resolve.mockReturnValue(defaultOptions);

    expect(getDirection(locale)).toBe('rtl');
    expect(getDirection([locale])).toBe('rtl');
  });

  it('uses the runtime default with an empty preference list', () => {
    const { locale } = new Intl.DateTimeFormat().resolvedOptions();
    expect(getDirection([])).toBe(new Intl.Locale(locale).maximize().getTextInfo().direction);
  });
});

// cpt-frontx-locale-dod-locale-facts-locale-argument
it('rejects underscore tags in the root Intl formatters', () => {
  expect(() => formatList('es_ES', ['a', 'b'])).toThrow(RangeError);
});
