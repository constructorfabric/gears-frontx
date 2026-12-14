import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  // @cpt-dod:cpt-frontx-locale-dod-locale-facts-formatter-cache:p1
  describe('browser default time zone without Temporal', () => {
    const options = { day: 'numeric' } as const;
    let runtimeTimeZone: string;
    let constructorCalls: number;
    let now: number;

    beforeEach(() => {
      runtimeTimeZone = 'UTC';
      constructorCalls = 0;
      now = 0;
      class RuntimeDateTimeFormat extends Intl.DateTimeFormat {
        constructor(locales?: Intl.LocalesArgument, requestedOptions?: Intl.DateTimeFormatOptions) {
          super(locales, {
            ...requestedOptions,
            timeZone: requestedOptions?.timeZone ?? runtimeTimeZone,
          });
          constructorCalls += 1;
        }
      }

      vi.stubGlobal(
        'Intl',
        Object.create(Intl, { DateTimeFormat: { value: RuntimeDateTimeFormat } }),
      );
      vi.stubGlobal('Temporal', undefined);
      vi.spyOn(performance, 'now').mockImplementation(() => now);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it('rechecks the zone ID after a second when all sampled offsets match', () => {
      const date = new Date('2026-03-15T00:00:00Z');
      vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0);
      const utc = getDateTimeFormat('en-CA', options);
      expect(utc.resolvedOptions().timeZone).toBe('UTC');
      expect(constructorCalls).toBe(2);

      runtimeTimeZone = 'America/Los_Angeles';
      now = 999;
      expect(getDateTimeFormat('en-CA', options)).toBe(utc);
      expect(getDateTimeFormat('en-CA', options)).toBe(utc);
      expect(constructorCalls).toBe(2);

      now = 1001;
      const pacific = getDateTimeFormat('en-CA', options);
      expect(pacific.resolvedOptions().timeZone).toBe('America/Los_Angeles');
      expect(pacific.format(date)).toBe('14');
      expect(utc.resolvedOptions().timeZone).toBe('UTC');
      expect(utc.format(date)).toBe('15');
      expect(constructorCalls).toBe(4);

      now = 2000;
      expect(getDateTimeFormat('en-CA', options)).toBe(pacific);
      expect(constructorCalls).toBe(4);
    });

    it('uses the cached default zone on a miss while all sampled offsets match', () => {
      vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(0);
      const utcDay = getDateTimeFormat('en-CA', options);
      const monthOptions = { month: 'long' } as const;

      runtimeTimeZone = 'America/Los_Angeles';
      now = 999;
      const utcMonth = getDateTimeFormat('en-CA', monthOptions);
      expect(utcMonth.resolvedOptions().timeZone).toBe('UTC');
      expect(getDateTimeFormat('en-CA', monthOptions)).toBe(utcMonth);
      expect(getDateTimeFormat('en-CA', options)).toBe(utcDay);
      expect(utcDay.resolvedOptions().timeZone).toBe('UTC');

      now = 1001;
      for (const requestedOptions of [options, monthOptions]) {
        const pacific = getDateTimeFormat('en-CA', requestedOptions);
        expect(pacific.resolvedOptions().timeZone).toBe('America/Los_Angeles');
        expect(getDateTimeFormat('en-CA', requestedOptions)).toBe(pacific);
      }

      runtimeTimeZone = 'UTC';
      now = 2002;
      expect(getDateTimeFormat('en-CA', monthOptions)).toBe(utcMonth);
      expect(utcMonth.resolvedOptions().timeZone).toBe('UTC');
    });

    const sampledOffsets = [
      { date: '1800-01-01', offset: 472 },
      { date: '1970-01-01', offset: 480 },
      { date: '2000-01-01', offset: 480 },
      { date: '2000-07-01', offset: 420 },
      { date: '2030-01-01', offset: 480 },
      { date: '2030-07-01', offset: 420 },
    ];

    it.each(sampledOffsets)(
      'refreshes immediately when only the $date offset changes',
      (sample) => {
        const offsets = new Map(
          sampledOffsets.map(({ date, offset }) => [Date.parse(date), offset]),
        );
        const getOffset = vi
          .spyOn(Date.prototype, 'getTimezoneOffset')
          .mockImplementation(function (this: Date) {
            return offsets.get(this.getTime()) ?? 0;
          });
        const utc = getDateTimeFormat('en-CA', options);
        expect(utc.resolvedOptions().timeZone).toBe('UTC');

        runtimeTimeZone = 'America/Los_Angeles';
        offsets.set(Date.parse(sample.date), sample.offset + 60);

        getOffset.mockClear();
        const explicitOptions = { ...options, timeZone: 'Asia/Tokyo' };
        const explicit = getDateTimeFormat('en-CA', explicitOptions);
        expect(explicit.resolvedOptions().timeZone).toBe('Asia/Tokyo');
        expect(getOffset).not.toHaveBeenCalled();

        const pacific = getDateTimeFormat('en-CA', options);
        expect(pacific.resolvedOptions().timeZone).toBe('America/Los_Angeles');
        expect(getDateTimeFormat('en-CA', explicitOptions)).toBe(explicit);
      },
    );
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
