import { describe, expect, it, vi } from 'vitest';
import {
  calendarDate,
  formatLocalTime,
  getDateTimeFormat,
  localTime,
  parseCalendarDate,
  parseLocalTime,
} from '../index.js';

describe(getDateTimeFormat, () => {
  it('reuses formatters for equivalent locale lists and reordered options', () => {
    const formatter = getDateTimeFormat(['pt-BR', new Intl.Locale('fr')], {
      day: 'numeric',
      timeZone: 'UTC',
    });

    expect(getDateTimeFormat(['pt-BR', 'fr'], { timeZone: 'UTC', day: 'numeric' })).toBe(formatter);
    expect(getDateTimeFormat(['fr', 'pt-BR'], { day: 'numeric', timeZone: 'UTC' })).not.toBe(
      formatter,
    );
    expect(getDateTimeFormat(['pt-BR', 'fr'], { day: 'numeric', timeZone: 'Asia/Tokyo' })).not.toBe(
      formatter,
    );
  });

  it('uses the Intl default for both forms of an omitted locale', () => {
    expect(getDateTimeFormat(undefined).resolvedOptions()).toEqual(
      new Intl.DateTimeFormat().resolvedOptions(),
    );
    expect(getDateTimeFormat([]).resolvedOptions()).toEqual(
      new Intl.DateTimeFormat().resolvedOptions(),
    );
  });

  it('captures the current default time zone on each request', () => {
    const date = new Date('2026-03-15T00:00:00Z');
    try {
      vi.stubEnv('TZ', 'UTC');
      const utc = getDateTimeFormat('en-US', { day: 'numeric' });
      expect(getDateTimeFormat('en-US', { day: 'numeric' })).toBe(utc);
      expect(Object.isFrozen(utc)).toBe(true);

      vi.stubEnv('TZ', 'America/Los_Angeles');
      const pacific = getDateTimeFormat('en-US', { day: 'numeric' });

      expect(pacific.format(date)).toBe('14');
      expect(utc.format(date)).toBe('15');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each([{ locale: undefined }, { locale: [] }, { locale: ['zz-ZZ'] }] as const)(
    'captures the changing default locale for $locale',
    ({ locale }) => {
      let runtimeDefault = 'fr-FR';
      class RuntimeDateTimeFormat extends Intl.DateTimeFormat {
        constructor(request?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
          const requested = Intl.getCanonicalLocales(request as string | string[] | undefined);
          super(
            Intl.DateTimeFormat.supportedLocalesOf(requested).length ? requested : runtimeDefault,
            options,
          );
        }
      }

      vi.stubGlobal(
        'Intl',
        Object.create(Intl, { DateTimeFormat: { value: RuntimeDateTimeFormat } }),
      );
      try {
        const first = getDateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' });
        expect(getDateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' })).toBe(first);
        runtimeDefault = 'de-DE';
        const second = getDateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long' });

        expect(second.resolvedOptions().locale).toBe('de-DE');
        expect(first.resolvedOptions().locale).toBe('fr-FR');
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('reads inherited Intl options on each call', () => {
    const prototype = { timeZone: 'UTC' };
    const options: Intl.DateTimeFormatOptions = Object.create(prototype);
    expect(getDateTimeFormat('en', options).resolvedOptions().timeZone).toBe('UTC');

    prototype.timeZone = 'Asia/Tokyo';
    expect(getDateTimeFormat('en', options).resolvedOptions().timeZone).toBe('Asia/Tokyo');
  });

  it('uses a replacement Intl constructor on a cache miss', () => {
    class Replacement extends Intl.DateTimeFormat {}
    const replacementIntl: typeof Intl = Object.create(Intl, {
      DateTimeFormat: { value: Replacement },
    });
    vi.stubGlobal('Intl', replacementIntl);
    try {
      expect(
        getDateTimeFormat('en-NZ', { dateStyle: 'full', timeZone: 'Etc/GMT+11' }),
      ).toBeInstanceOf(Replacement);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('evicts old formatter entries when the cache fills', () => {
    const oldest = getDateTimeFormat('en-AU', { timeStyle: 'full', timeZone: 'UTC' });

    for (let index = 0; index < 128; index += 1) {
      getDateTimeFormat(`en-x-test-${index}`, { timeZone: 'UTC' });
    }

    expect(getDateTimeFormat('en-AU', { timeStyle: 'full', timeZone: 'UTC' })).not.toBe(oldest);
  });
});

describe('date and time locale negotiation', () => {
  it('selects the first supported locale and preserves its hour-cycle extension', () => {
    const locales = ['zz-ZZ', new Intl.Locale('en-US-u-hc-h23'), 'de-DE'];

    expect(formatLocalTime(locales, localTime('15:00'))).toBe('15:00');
    expect(parseLocalTime(locales, '9:00')).toEqual({
      state: 'valid',
      value: '09:00',
    });
  });

  it('preserves a reference year below 100 when omitted from the input', () => {
    expect(
      parseCalendarDate(['zz-ZZ', new Intl.Locale('de-DE')], '22.9.', {
        reference: calendarDate('0050-08-24'),
        month: 'numeric',
        day: 'numeric',
      }),
    ).toEqual({ state: 'valid', value: '0050-09-22' });
  });

  it('rejects invalid locale tags even for input that does not need a formatter', () => {
    expect(() =>
      parseCalendarDate(['en-US', 'invalid!'], '2026-03-05', {
        reference: calendarDate('2026-03-05'),
      }),
    ).toThrow(RangeError);
    expect(() => parseLocalTime('invalid!', '')).toThrow(RangeError);
  });

  it('formats time with the requested fields and the selected locale numbering system', () => {
    expect(
      formatLocalTime('en-US-u-nu-arab', localTime('13:05'), {
        hourCycle: 'h23',
        minute: '2-digit',
        second: '2-digit',
      }),
    ).toBe('٠٥:٠٠');
  });
});
