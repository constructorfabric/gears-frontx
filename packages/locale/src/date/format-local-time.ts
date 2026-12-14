import { getDateTimeFormat } from './date-time-format.js';
import type { LocalTime } from './validation.js';
import { minutesFromLocalTime } from './validation.js';

/**
 * Intl time fields and styles for a local time displayed in UTC.
 *
 * Choose `timeStyle` or specific fields such as `hour`, `minute`, `second`, `dayPeriod`,
 * and `fractionalSecondDigits`. Without a style or fields, hours are numeric and minutes
 * are two digits. `hour12` overrides `hourCycle`. The clock and numbering system otherwise
 * follow the locale, and locale and format matching use Intl defaults.
 */
export type LocalTimeFormatOptions = Pick<
  Intl.DateTimeFormatOptions,
  | 'dayPeriod'
  | 'formatMatcher'
  | 'fractionalSecondDigits'
  | 'hour'
  | 'hour12'
  | 'hourCycle'
  | 'localeMatcher'
  | 'minute'
  | 'numberingSystem'
  | 'second'
  | 'timeStyle'
>;

/**
 * Displays a wall-clock time without applying a time zone conversion.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param time - Validated minute-precision time. Seconds and fractions display as zero if requested.
 * @param options - Intl time fields or style. Defaults to numeric hour and two-digit minute.
 * @returns The localized time text.
 */
// @cpt-algo:cpt-frontx-locale-algo-dates-times-local-time:p1
// @cpt-dod:cpt-frontx-locale-dod-dates-times-local-times:p1
export function formatLocalTime(
  locale: Intl.LocalesArgument,
  time: LocalTime,
  options: LocalTimeFormatOptions = {},
): string {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-format-local-time
  const minutes = minutesFromLocalTime(time);
  const date = new Date(Date.UTC(1970, 0, 1, 0, minutes));
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-return-local-time
  return localTimeFormatter(locale, options).format(date);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-return-local-time
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-format-local-time
}

export function localTimeFormatter(
  locale: Intl.LocalesArgument,
  options: LocalTimeFormatOptions,
): Intl.DateTimeFormat {
  const {
    dayPeriod,
    formatMatcher,
    fractionalSecondDigits,
    hour,
    hour12,
    hourCycle,
    localeMatcher,
    minute,
    numberingSystem,
    second,
    timeStyle,
  } = options;
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-format-local-time
  const hasTimeFields =
    dayPeriod || fractionalSecondDigits || hour || minute || second || timeStyle;

  return getDateTimeFormat(locale, {
    dayPeriod,
    formatMatcher,
    fractionalSecondDigits,
    hour: hasTimeFields ? hour : 'numeric',
    hour12,
    hourCycle,
    localeMatcher,
    minute: hasTimeFields ? minute : '2-digit',
    numberingSystem,
    second,
    timeStyle,
    timeZone: 'UTC',
  });
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-format-local-time
}
