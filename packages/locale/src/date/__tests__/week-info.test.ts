import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWeekInfo } from '../index.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

// @cpt-dod:cpt-frontx-locale-dod-dates-times-week-info:p1
describe(getWeekInfo, () => {
  it.each([
    'en-US',
    'en-GB',
    'fa',
    'ar-AF',
    'hi',
    'en-US-u-rg-irzzzz',
    'en-US-u-rg-419zzzz',
    'en-GB-u-rg-840zzzz',
    'en-US-u-rg-xxzzzz',
    'en-US-u-rg-aqzzzz',
    'en-US-u-rg-afzzzz',
    'en-US-u-fw-wed',
    'en-US-u-fw-mon-xxx',
    'en-US-u-rg-irzzzz-extra',

    'en-US-u-fw-thu-rg-irzzzz',
    'en-US-x-u-fw-thu',
  ])('matches native week data for %s without either native API', (locale) => {
    const { firstDay, weekend } = new Intl.Locale(locale).getWeekInfo();
    class LocaleWithoutWeekInfo extends Intl.Locale {}
    Object.defineProperties(LocaleWithoutWeekInfo.prototype, {
      getWeekInfo: { value: undefined },
      weekInfo: { value: undefined },
    });
    vi.stubGlobal('Intl', Object.create(Intl, { Locale: { value: LocaleWithoutWeekInfo } }));

    expect(getWeekInfo(['zz-ZZ', locale])).toEqual({ firstDay, weekend });
  });

  it('uses the legacy weekInfo accessor when getWeekInfo is unavailable', () => {
    const legacy = { firstDay: 3, weekend: [4, 5] };
    class LegacyLocale extends Intl.Locale {
      get weekInfo() {
        return legacy;
      }
    }
    Object.defineProperty(LegacyLocale.prototype, 'getWeekInfo', { value: undefined });
    vi.stubGlobal('Intl', Object.create(Intl, { Locale: { value: LegacyLocale } }));

    expect(getWeekInfo('en-US')).toEqual(legacy);
    expect(getWeekInfo('en-US-u-fw-mon')).toEqual({ firstDay: 1, weekend: legacy.weekend });
    expect(getWeekInfo('en-US-u-rg-irzzzz-fw-mon')).toEqual({ firstDay: 1, weekend: [5] });
  });

  it('honors an rg override that changes the weekend', () => {
    const us = getWeekInfo('en-US');
    const iran = getWeekInfo('fa-IR');
    expect(iran.weekend).not.toEqual(us.weekend);
    expect(getWeekInfo('en-US-u-rg-irzzzz').weekend).toEqual(iran.weekend);
  });
});
