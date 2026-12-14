import { getListFormat, getNumberFormat } from '../internal/formatters.js';
import {
  defaultTimeSeparators,
  inheritedTimeSeparators,
  timeSeparators,
} from './digital-duration-data.js';
import type { DurationValues } from './duration-values.js';
import { durationUnits, nanosecondsPerSecond, nanosecondsPerUnit } from './duration-values.js';

type UnitStyle = Exclude<Intl.DurationFormatStyle, 'digital'>;

function formatUnit(
  locale: string,
  value: number,
  unit: Intl.DurationFormatUnit,
  unitDisplay: UnitStyle,
): string {
  const singular = unit.slice(0, -1);
  try {
    return getNumberFormat(locale, { style: 'unit', unit: singular, unitDisplay }).format(value);
  } catch (error) {
    // Older NumberFormat implementations omit the two smallest sanctioned units.
    if (!(error instanceof RangeError) || (unit !== 'microseconds' && unit !== 'nanoseconds')) {
      throw error;
    }
    const symbol = unit === 'microseconds' ? 'μs' : 'ns';
    const number = getNumberFormat(locale).format(value);
    return unitDisplay === 'narrow' ? number + symbol : `${number} ${symbol}`;
  }
}

function lookupTimeSeparator(
  regionLocale: Intl.Locale,
  numberingSystem: string,
): string | undefined {
  const fallback = defaultTimeSeparators[numberingSystem];
  const table = fallback === undefined ? timeSeparators : inheritedTimeSeparators;
  const { baseName, region, script } = regionLocale;
  const exact = table[baseName]?.[numberingSystem];
  if (exact !== undefined) {
    return exact;
  }

  const withScript = region && !script ? regionLocale.maximize().baseName : baseName;
  const subtags = withScript.split('-');
  while (subtags.length > 0) {
    const separator = table[subtags.join('-')]?.[numberingSystem];
    if (separator !== undefined) {
      return separator;
    }
    subtags.pop();
  }

  return fallback;
}

// @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-append-digital-fallback
function timeSeparator(locale: string): string {
  const { locale: resolved, numberingSystem } = getNumberFormat(locale).resolvedOptions();
  const regionLocale = new Intl.Locale(resolved);
  const separator = lookupTimeSeparator(regionLocale, numberingSystem);
  if (separator !== undefined) {
    return separator;
  }

  const defaultNumberingSystem = getNumberFormat(regionLocale.baseName).resolvedOptions()
    .numberingSystem;
  return lookupTimeSeparator(regionLocale, defaultNumberingSystem) ?? ':';
// @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-append-digital-fallback
}

function formatDigitalTime(locale: string, duration: DurationValues, negative: boolean): string {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-append-digital-fallback
  const hours = getNumberFormat(locale, { useGrouping: false }).format(
    (negative ? -1 : 1) * Math.abs(duration.hours),
  );
  const minutes = getNumberFormat(locale, {
    minimumIntegerDigits: 2,
    useGrouping: false,
  }).format(Math.abs(duration.minutes));

  const nanoseconds =
    BigInt(Math.abs(duration.seconds)) * nanosecondsPerSecond +
    BigInt(Math.abs(duration.milliseconds)) * nanosecondsPerUnit.milliseconds +
    BigInt(Math.abs(duration.microseconds)) * nanosecondsPerUnit.microseconds +
    BigInt(Math.abs(duration.nanoseconds));
  const whole = nanoseconds / nanosecondsPerSecond;
  const fraction = String(nanoseconds % nanosecondsPerSecond).padStart(9, '0');
  const seconds = getNumberFormat(locale, {
    maximumFractionDigits: 9,
    minimumIntegerDigits: 2,
    useGrouping: false,
  }).format(`${whole}.${fraction}` as Intl.StringNumericLiteral);

  return [hours, minutes, seconds].join(timeSeparator(locale));
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-append-digital-fallback
}

export function formatDurationFallback(
  locale: string,
  duration: DurationValues,
  style: Intl.DurationFormatStyle,
): string {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-validate-fallback-style
  if (style !== 'long' && style !== 'short' && style !== 'narrow' && style !== 'digital') {
    throw new RangeError(`Invalid duration style: ${style}`);
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-validate-fallback-style

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-label-fallback-units
  const unitStyle = style === 'digital' ? 'short' : style;
  const units = style === 'digital' ? durationUnits.slice(0, 4) : durationUnits;
  const parts: string[] = [];
  for (const unit of units) {
    const value = duration[unit];
    if (value !== 0) {
      parts.push(formatUnit(locale, parts.length === 0 ? value : Math.abs(value), unit, unitStyle));
    }
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-label-fallback-units

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-digital
  if (style === 'digital') {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-digital
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-append-digital-fallback
    const negative = parts.length === 0 && durationUnits.some((unit) => duration[unit] < 0);
    parts.push(formatDigitalTime(locale, duration, negative));
    // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-append-digital-fallback
  }

  // A number locale can have unit labels but no list patterns. Use the CLDR root unit separator.
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-return-unit-fallback
  return Intl.ListFormat.supportedLocalesOf(locale).length > 0
    ? getListFormat(locale, { type: 'unit', style: unitStyle }).format(parts)
    : parts.join(', ');
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-return-unit-fallback
}
