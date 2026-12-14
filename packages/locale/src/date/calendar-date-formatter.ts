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
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-format-anchor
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
  // @cpt-end:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-format-anchor
}

export function calendarDateFormatter(
  locale: Intl.LocalesArgument,
  options: CalendarDateFormatOptions,
): Intl.DateTimeFormat {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-parse-date-formatter
  return getDateTimeFormat(locale, calendarDateOptions(options));
  // @cpt-end:cpt-frontx-locale-algo-dates-times-parse-calendar-date:p1:inst-parse-date-formatter
}
