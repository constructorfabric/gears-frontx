import { cachedFormatter } from '../internal/intl-cache.js';
import type { Instant } from './format-date.js';

const getRelativeTimeFormat = cachedFormatter('RelativeTimeFormat', () => Intl.RelativeTimeFormat);

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const month = 30 * day;
const unitMilliseconds = {
  year: 365 * day,
  quarter: 3 * month,
  month,
  week: 7 * day,
  day,
  hour,
  minute,
  second: 1_000,
} satisfies Record<Intl.RelativeTimeFormatUnitSingular, number>;

const automaticUnits = [
  'year',
  'quarter',
  'month',
  'week',
  'day',
  'hour',
  'minute',
  'second',
] as const;

/** Intl relative time options with an optional comparison instant and unit. */
export type RelativeFormatOptions = Intl.RelativeTimeFormatOptions & {
  /** Comparison instant. Defaults to the current time. */
  now?: Instant;
  /** Unit to display. Defaults to the largest unit with magnitude at least one, or seconds. */
  unit?: Intl.RelativeTimeFormatUnit;
};

/**
 * Formats a signed quantity relative to the present.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param value - Quantity in the chosen unit. Negative values refer to the past.
 * @param unit - Time unit of the quantity.
 * @param options - Intl relative time options. Defaults to long style and numeric output.
 * @returns The localized relative time.
 * @example
 * formatRelativeTime("en", -1, "day", { numeric: "auto" }) // "yesterday"
 */
// @cpt-flow:cpt-frontx-locale-flow-dates-times-show:p2
// @cpt-algo:cpt-frontx-locale-algo-dates-times-relative:p2
// @cpt-dod:cpt-frontx-locale-dod-dates-times-relative-durations:p2
export function formatRelativeTime(
  locale: Intl.LocalesArgument,
  value: number,
  unit: Intl.RelativeTimeFormatUnit,
  options?: Intl.RelativeTimeFormatOptions,
): string {
  // @cpt-begin:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-relative
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-relative:p1:inst-return-quantity
  return getRelativeTimeFormat(locale, options).format(value, unit);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-relative:p1:inst-return-quantity
  // @cpt-end:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-relative
}

/**
 * Formats elapsed time between two instants, truncating toward zero in the selected unit.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param value - Instant to describe.
 * @param options - Comparison instant, unit, and Intl presentation options. Defaults to the current time, automatic units, long style, and numeric output.
 * @returns The localized relative time. Calculations use fixed 24-hour days, 7-day weeks, 30-day months, 90-day quarters, and 365-day years.
 * @example
 * formatRelative("en", 0, { now: 60_000, unit: "minute" }) // "1 minute ago"
 */
export const formatRelative = (
  locale: Intl.LocalesArgument,
  value: Instant,
  { now = Date.now(), unit, numeric, style, localeMatcher }: RelativeFormatOptions = {},
): string => {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-relative:p1:inst-elapsed
  const elapsed = Number(value) - Number(now);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-relative:p1:inst-elapsed
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-relative:p1:inst-select-unit
  const automatic = automaticUnits.find(
    (candidate) => Math.abs(elapsed) >= unitMilliseconds[candidate],
  );
  const normalized = unit?.replace(/s$/u, '') ?? automatic ?? 'second';
  // @cpt-end:cpt-frontx-locale-algo-dates-times-relative:p1:inst-select-unit

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-relative:p1:inst-if-invalid-unit
  if (!Object.hasOwn(unitMilliseconds, normalized)) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-relative:p1:inst-if-invalid-unit
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-relative:p1:inst-throw-invalid-unit
    throw new RangeError(`Invalid relative time unit: ${unit}`);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-relative:p1:inst-throw-invalid-unit
  }

  // @cpt-begin:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-relative
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-relative:p1:inst-return-relative
  const size = unitMilliseconds[normalized as keyof typeof unitMilliseconds];
  return formatRelativeTime(
    locale,
    Math.trunc(elapsed / size),
    normalized as Intl.RelativeTimeFormatUnitSingular,
    { numeric, style, localeMatcher },
  );
  // @cpt-end:cpt-frontx-locale-algo-dates-times-relative:p1:inst-return-relative
  // @cpt-end:cpt-frontx-locale-flow-dates-times-show:p1:inst-format-relative
};
