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
export function formatDate(
  locale: Intl.LocalesArgument,
  value: Instant,
  options?: Intl.DateTimeFormatOptions,
): string {
  return getDateTimeFormat(locale, options).format(value);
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
  return getDateTimeFormat(locale, options).formatToParts(value);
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
  return getDateTimeFormat(locale, options).formatRange(start, end);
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
export const formatCalendarDate = (
  locale: Intl.LocalesArgument,
  date: CalendarDate,
  options: CalendarDateFormatOptions = {},
): string => {
  const valid = calendarDate(date);
  const anchor = new Date(0);
  anchor.setUTCFullYear(
    Number(valid.slice(0, 4)),
    Number(valid.slice(5, 7)) - 1,
    Number(valid.slice(8, 10)),
  );

  const formatOptions = calendarDateOptions(options);
  const formatter = getDateTimeFormat(locale, formatOptions);
  const formatted = formatter.format(anchor);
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
    const parsesAsOriginal = (text: string): boolean =>
      (['strict', 'lenient'] as const).every((mode) => {
        const parsed = parseCalendarDate(locale, text, { ...formatOptions, mode });
        return parsed.state === 'valid' && parsed.value === valid;
      });
    if (!parsesAsOriginal(formatted)) {
      // The expanded ISO year disambiguates dates when even YYYY-MM-DD collides.
      return parsesAsOriginal(valid) ? valid : `+00${valid}`;
    }
  }

  return formatted;
};
