import type { CalendarDateFormatOptions } from './calendar-date-formatter.js';
import { calendarDateOptions } from './calendar-date-formatter.js';
import { parseCalendarDate } from './date-text.js';
import { getDateTimeFormat } from './date-time-format.js';
import type { CalendarDate } from './validation.js';
import { calendarDate } from './validation.js';

/** A Date or milliseconds since the Unix epoch. */
export type Instant = Date | number;

/**
 * Formats an instant with the requested locale and time zone.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param value - Instant to format.
 * @param options - Intl date and time fields or styles. By default uses the runtime time zone and numeric date fields.
 * @returns The localized date or time text.
 */
// @cpt-flow:cpt-frontx-locale-flow-dates-times-show:p2
// @cpt-dod:cpt-frontx-locale-dod-dates-times-instants:p1
export function formatDate(
  locale: Intl.LocalesArgument,
  value: Instant,
  options?: Intl.DateTimeFormatOptions,
): string {
  // @cpt-begin:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-instant
  return getDateTimeFormat(locale, options).format(value);
  // @cpt-end:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-instant
}

/**
 * Formats an instant as individually typed fields and literals.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param value - Instant to format.
 * @param options - Intl date and time fields or styles. By default uses the runtime time zone and numeric date fields.
 * @returns The ordered Intl date and time parts.
 */
export function formatDateToParts(
  locale: Intl.LocalesArgument,
  value: Instant,
  options?: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormatPart[] {
  // @cpt-begin:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-instant
  return getDateTimeFormat(locale, options).formatToParts(value);
  // @cpt-end:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-instant
}

/**
 * Formats two instants as a locale-specific range.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param start - First instant.
 * @param end - End instant, as a Date or epoch milliseconds.
 * @param options - Intl date and time options. By default uses the runtime time zone and numeric date fields.
 * @returns A localized range, collapsed to one display when the endpoints format identically.
 */
export function formatDateRange(
  locale: Intl.LocalesArgument,
  start: Instant,
  end: Instant,
  options?: Intl.DateTimeFormatOptions,
): string {
  // @cpt-begin:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-instant
  return getDateTimeFormat(locale, options).formatRange(start, end);
  // @cpt-end:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-instant
}

/**
 * Formats a Gregorian civil date in UTC using the requested display calendar.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param date - Validated calendar date.
 * @param options - Calendar, style, or date fields. Defaults to the locale calendar and numeric date fields.
 * @returns Localized date text. Explicit Gregorian short or numeric year/month/day formats without era or weekday fall back to ISO text if needed for round-tripping.
 * @example
 * formatCalendarDate("en-GB", calendarDate("2026-03-15"), { calendar: "gregory", dateStyle: "short" })
 */
// @cpt-flow:cpt-frontx-locale-flow-dates-times-edit-date:p1
// @cpt-algo:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1
// @cpt-dod:cpt-frontx-locale-dod-dates-times-calendar-dates:p1
export const formatCalendarDate = (
  locale: Intl.LocalesArgument,
  date: CalendarDate,
  options: CalendarDateFormatOptions = {},
): string => {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-anchor-utc
  const valid = calendarDate(date);
  const anchor = new Date(0);
  anchor.setUTCFullYear(
    Number(valid.slice(0, 4)),
    Number(valid.slice(5, 7)) - 1,
    Number(valid.slice(8, 10)),
  );
  // @cpt-end:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-anchor-utc

  // @cpt-begin:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-show-date
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-format-anchor
  const formatOptions = calendarDateOptions(options);
  const formatter = getDateTimeFormat(locale, formatOptions);
  const formatted = formatter.format(anchor);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-format-anchor
  // @cpt-end:cpt-frontx-locale-flow-dates-times-edit-date:p1:inst-show-date
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-if-editable-format
  const { calendar, dateStyle, day, era, month, weekday, year } = formatOptions;
  const numericFields = [year, month, day].every(
    (field) => field === 'numeric' || field === '2-digit',
  );
  if (
    calendar === 'gregory' &&
    (dateStyle === 'short' || numericFields) &&
    era === undefined &&
    weekday === undefined
  ) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-if-editable-format
    const parsesAsOriginal = (text: string): boolean =>
      (['strict', 'lenient'] as const).every((mode) => {
        const parsed = parseCalendarDate(locale, text, { ...formatOptions, mode });
        return parsed.state === 'valid' && parsed.value === valid;
      });
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-if-not-round-trip
    if (!parsesAsOriginal(formatted)) {
    // @cpt-end:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-if-not-round-trip
      // The expanded ISO year disambiguates dates when even YYYY-MM-DD collides.
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-return-iso-fallback
      return parsesAsOriginal(valid) ? valid : `+00${valid}`;
      // @cpt-end:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-return-iso-fallback
    }
  }

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-return-formatted-date
  return formatted;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-format-calendar-date:p1:inst-return-formatted-date
};
