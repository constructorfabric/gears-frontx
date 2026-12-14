// TypeScript 5.9 does not declare these Intl APIs. This file is included only
// by the locale source and test projects.
declare namespace Intl {
  interface Locale {
    getTextInfo(): { direction: 'ltr' | 'rtl' };
    getWeekInfo(): { firstDay: number; weekend: number[]; minimalDays: number };
  }

  type DurationFormatStyle = 'long' | 'short' | 'narrow' | 'digital';
  type DurationFormatUnit =
    | 'years'
    | 'months'
    | 'weeks'
    | 'days'
    | 'hours'
    | 'minutes'
    | 'seconds'
    | 'milliseconds'
    | 'microseconds'
    | 'nanoseconds';

  interface DurationFormatOptions {
    style?: DurationFormatStyle;
  }

  interface DurationFormat {
    format(duration: Partial<Record<DurationFormatUnit, number>>): string;
    formatToParts(duration: Partial<Record<DurationFormatUnit, number>>): object[];
    resolvedOptions(): object;
  }

  const DurationFormat: {
    new (locales?: LocalesArgument, options?: DurationFormatOptions): DurationFormat;
  };
}
