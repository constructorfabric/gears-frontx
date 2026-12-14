import { cachedFormatter } from '../internal/intl-cache.js';
import { canonicalLocales, resolveLocale } from '../internal/locales.js';
import { formatDurationFallback } from './duration-fallback.js';
import type { DurationLike } from './duration-values.js';
import { readDuration } from './duration-values.js';
import type { DurationRoundingOptions } from './round-duration.js';
import { roundDuration } from './round-duration.js';

const getDurationFormat = cachedFormatter('DurationFormat', () => Intl.DurationFormat);

/** Duration display style and optional rounding or balancing settings. */
export type DurationFormatOptions = DurationRoundingOptions & {
  /** Localized unit label style or digital clock display. Defaults to short. */
  style?: 'long' | 'short' | 'narrow' | 'digital';
};

/**
 * Formats a duration as a localized unit list or digital display.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param duration - Integer unit counts with a common sign.
 * @param options - Display style (short by default) and optional unit bounds. By default preserves the supplied duration.
 * @returns The localized duration. Rounding or balancing uses fixed 24-hour days.
 * @throws TypeError if the duration object supplies no recognized unit.
 * @throws RangeError if a unit count is fractional, non-finite, or out of range, or if counts have mixed signs.
 * @throws RangeError for an invalid locale tag, style, rounding mode, or unit bound, including smallestUnit set to week or microsecond.
 * @throws RangeError if largestUnit is smaller than smallestUnit, rounding mode is supplied without a unit bound, or rounding or balancing is requested for nonzero years, months, or weeks.
 * @example
 * formatDuration("en", { minutes: 90 }, { largestUnit: "hour" })
 */
// @cpt-flow:cpt-frontx-locale-flow-dates-times-show:p2
// @cpt-algo:cpt-frontx-locale-algo-dates-times-duration:p2
// @cpt-dod:cpt-frontx-locale-dod-dates-times-relative-durations:p2
export const formatDuration = (
  locale: Intl.LocalesArgument,
  duration: DurationLike,
  { style = 'short', smallestUnit, largestUnit, roundingMode }: DurationFormatOptions = {},
): string => {
  const locales = canonicalLocales(locale);
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-rounding
  const rounding =
    smallestUnit !== undefined || largestUnit !== undefined || roundingMode !== undefined;
  const value = rounding
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-rounding
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-balance
    ? roundDuration(readDuration(duration), { smallestUnit, largestUnit, roundingMode })
    // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-balance
    : duration;

  // @cpt-begin:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-duration
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-native-duration
  return typeof Intl.DurationFormat === 'function'
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-native-duration
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-return-native-duration
    ? getDurationFormat(locales, { style }).format(value)
    // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-return-native-duration
    : formatDurationFallback(resolveLocale(locales), readDuration(value), style);
  // @cpt-end:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-duration
};
