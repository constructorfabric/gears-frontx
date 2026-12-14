import { getDateTimeFormat } from './date-time-format.js';

/**
 * Intl date fields for a calendar date formatted in UTC.
 *
 * Use `dateStyle` or individual `year`, `month`, `day`, `weekday`, and `era` fields.
 * The calendar and numbering system default to those of the locale. Locale and format
 * matching use Intl defaults. With no style or fields, Intl shows year, month, and day.
 */
export type CalendarDateFormatOptions = Pick<
  Intl.DateTimeFormatOptions,
  | 'calendar'
  | 'dateStyle'
  | 'day'
  | 'era'
  | 'formatMatcher'
  | 'localeMatcher'
  | 'month'
  | 'numberingSystem'
  | 'weekday'
  | 'year'
>;

export function calendarDateOptions(options: CalendarDateFormatOptions): Intl.DateTimeFormatOptions {
  const {
    calendar,
    dateStyle,
    day,
    era,
    formatMatcher,
    localeMatcher,
    month,
    numberingSystem,
    weekday,
    year,
  } = options;
  return {
    calendar,
    dateStyle,
    day,
    era,
    formatMatcher,
    localeMatcher,
    month,
    numberingSystem,
    weekday,
    year,
    timeZone: 'UTC',
  };
}

export function calendarDateFormatter(
  locale: Intl.LocalesArgument,
  options: CalendarDateFormatOptions,
): Intl.DateTimeFormat {
  return getDateTimeFormat(locale, calendarDateOptions(options));
}
