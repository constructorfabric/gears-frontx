import { describe, expect, it, vi } from 'vitest';
import { getMeasurementSystem } from '../index.js';

// cpt-frontx-locale-dod-locale-facts-direction-measurement
describe(getMeasurementSystem, () => {
  it.each([
    ['en-US', 'ussystem'],
    ['xx-US', 'ussystem'],
    ['en-GB', 'uksystem'],
    ['en-LR', 'ussystem'],
    ['my-MM', 'uksystem'],
    ['en-BS', 'metric'],
    ['de-DE', 'metric'],
    ['en', 'ussystem'],
    ['ar', 'metric'],
    ['en-001', 'metric'],
  ])('returns the general system for %s', (locale, expected) => {
    expect(getMeasurementSystem(locale)).toBe(expected);
  });

  it.each([
    ['en-LR', 'metric'],
    ['my-MM', 'metric'],
    ['en-BS', 'ussystem'],
    ['en-GB', 'uksystem'],
    ['en-GB-u-rg-bszzzz', 'ussystem'],
    ['en-LR-u-ms-ussystem-rg-gbzzzz', 'ussystem'],
  ])('returns the temperature system for %s', (locale, expected) => {
    expect(getMeasurementSystem(locale, { category: 'temperature' })).toBe(expected);
  });

  it.each([
    ['en-GB-u-ms-metric-rg-uszzzz', 'metric'],
    ['en-US-u-ms-imperial', 'uksystem'],
    ['en-GB-u-ms-other-rg-uszzzz', 'ussystem'],
    ['en-GB-u-ms-uksystem-extra-rg-uszzzz', 'ussystem'],
    ['en-GB-u-rg-uszzzz', 'ussystem'],
    ['en-GB-u-rg-usca', 'ussystem'],
    ['en-US-u-rg-gbfoo', 'ussystem'],
    ['en-US-u-rg-gbeng', 'uksystem'],
    ['en-US-u-rg-gbeng-extra', 'ussystem'],

    ['en-GB-u-rg-xxzzzz', 'uksystem'],
    ['en-GB-u-rg-ustuvxy', 'uksystem'],
    ['en-GB-u-rg-uszzzz-extra', 'uksystem'],
    ['en-GB-x-u-ms-metric-rg-uszzzz', 'uksystem'],
    ['en-GB-u-mu-celsius', 'uksystem'],
  ])('resolves Unicode preferences for %s', (locale, expected) => {
    expect(getMeasurementSystem(locale)).toBe(expected);
  });

  it('uses the world system when the runtime supplies no likely region', () => {
    using maximize = vi.spyOn(Intl.Locale.prototype, 'maximize');
    maximize.mockReturnValue(new Intl.Locale('und'));

    expect(getMeasurementSystem('en')).toBe('metric');
  });

  it('uses the first supported locale and preserves its extensions', () => {
    expect(getMeasurementSystem(['zz-ZZ', new Intl.Locale('en-u-ms-uksystem'), 'de-DE'])).toBe(
      'uksystem',
    );
  });

  it('preserves the first tag and its overrides when every locale is unsupported', () => {
    const defaultOptions = new Intl.DateTimeFormat('de-DE').resolvedOptions();
    using resolve = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions');
    resolve.mockReturnValue(defaultOptions);

    expect(getMeasurementSystem('xx-US')).toBe('ussystem');
    expect(getMeasurementSystem(['xx-US', 'zz-GB'])).toBe('ussystem');
    expect(getMeasurementSystem('xx-US-u-rg-gbzzzz')).toBe('uksystem');
    expect(getMeasurementSystem('xx-US-u-ms-metric-rg-gbzzzz')).toBe('metric');
  });
});
