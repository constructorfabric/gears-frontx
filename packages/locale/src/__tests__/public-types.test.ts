import { expectTypeOf, it } from 'vitest';
import type {
  CalendarDateFormatOptions,
  DurationFormatOptions,
  DurationLike,
  LocalTimeFormatOptions,
  ParseCalendarDateOptions,
  ParseCalendarDateResult,
  ParseLocalTimeOptions,
  ParseLocalTimeResult,
  RelativeFormatOptions,
  WeekInfo,
  formatCalendarDate,
  formatDuration,
  formatLocalTime,
  formatRelative,
  getWeekInfo,
  parseCalendarDate,
  parseLocalTime,
} from '../date/index.js';
import type { PersonNameFormatOptions, formatPersonName } from '../name/index.js';
import type {
  FileSizeFormatOptions,
  ParseNumberOptions,
  ParseNumberResult,
  formatFileSize,
  parseNumber,
} from '../number/index.js';
import type {
  MeasurementSystem,
  MeasurementSystemOptions,
  StringComparator,
  TextDirection,
  getDirection,
  getMeasurementSystem,
  getStringComparator,
} from '../root/index.js';

it('exports types for the public locale signatures', () => {
  expectTypeOf<ReturnType<typeof getMeasurementSystem>>().toEqualTypeOf<MeasurementSystem>();
  expectTypeOf<Parameters<typeof getMeasurementSystem>[1]>().toEqualTypeOf<
    MeasurementSystemOptions | undefined
  >();
  expectTypeOf<MeasurementSystem>().toEqualTypeOf<'metric' | 'ussystem' | 'uksystem'>();
  expectTypeOf<ReturnType<typeof getDirection>>().toEqualTypeOf<TextDirection>();
  expectTypeOf<ReturnType<typeof getStringComparator>>().toEqualTypeOf<StringComparator>();
  expectTypeOf<Parameters<typeof parseCalendarDate>[2]>().toEqualTypeOf<
    ParseCalendarDateOptions | undefined
  >();
  expectTypeOf<ReturnType<typeof parseCalendarDate>>().toEqualTypeOf<ParseCalendarDateResult>();
  expectTypeOf<Parameters<typeof parseLocalTime>[2]>().toEqualTypeOf<
    ParseLocalTimeOptions | undefined
  >();
  expectTypeOf<ReturnType<typeof parseLocalTime>>().toEqualTypeOf<ParseLocalTimeResult>();
  expectTypeOf<ReturnType<typeof getWeekInfo>>().toEqualTypeOf<WeekInfo>();
  expectTypeOf<DurationLike>().toEqualTypeOf<Parameters<Intl.DurationFormat['format']>[0]>();
  expectTypeOf<DurationFormatOptions['style']>().toEqualTypeOf<
    Intl.DurationFormatOptions['style']
  >();
  expectTypeOf<Parameters<typeof formatDuration>[2]>().toEqualTypeOf<
    DurationFormatOptions | undefined
  >();
  expectTypeOf<Parameters<typeof formatCalendarDate>[2]>().toEqualTypeOf<
    CalendarDateFormatOptions | undefined
  >();
  expectTypeOf<Parameters<typeof formatLocalTime>[2]>().toEqualTypeOf<
    LocalTimeFormatOptions | undefined
  >();
  expectTypeOf<Parameters<typeof formatRelative>[2]>().toEqualTypeOf<
    RelativeFormatOptions | undefined
  >();
  expectTypeOf<Parameters<typeof formatPersonName>[2]>().toEqualTypeOf<
    PersonNameFormatOptions | undefined
  >();
  expectTypeOf<ParseNumberOptions>().toEqualTypeOf<
    Omit<Intl.NumberFormatOptions, 'notation' | 'compactDisplay'> & {
      readonly mode?: 'lenient' | 'strict';
      readonly inputLocales?: Intl.LocalesArgument;
    }
  >();
  expectTypeOf<Parameters<typeof parseNumber>[2]>().toEqualTypeOf<ParseNumberOptions | undefined>();
  expectTypeOf<ReturnType<typeof parseNumber>>().toEqualTypeOf<ParseNumberResult>();
  expectTypeOf<Parameters<typeof formatFileSize>[2]>().toEqualTypeOf<
    FileSizeFormatOptions | undefined
  >();
});
