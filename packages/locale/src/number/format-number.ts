import { getNumberFormat } from '../internal/formatters.js';

/** Numeric string accepted by Intl.NumberFormat. */
export type NumericString = `${number}` | 'Infinity' | '-Infinity' | '+Infinity';

/** A number, bigint, or numeric string accepted by Intl.NumberFormat. */
export type NumericValue = number | bigint | NumericString;

/**
 * Formats a numeric value for display.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param value - Numeric value to format. Numeric strings are passed directly to Intl.
 * @param options - Intl number style, digits, rounding, and affixes. Defaults to decimal formatting.
 * @returns Localized number text.
 */
export function formatNumber(
  locale: Intl.LocalesArgument,
  value: NumericValue,
  options?: Intl.NumberFormatOptions,
): string {
  return getNumberFormat(locale, options).format(value);
}

/**
 * Formats a numeric value as typed fields and literals.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param value - Numeric value to format. Numeric strings are passed directly to Intl.
 * @param options - Intl number style, digits, rounding, and affixes. Defaults to decimal formatting.
 * @returns The ordered Intl number parts.
 */
export function formatNumberToParts(
  locale: Intl.LocalesArgument,
  value: NumericValue,
  options?: Intl.NumberFormatOptions,
): Intl.NumberFormatPart[] {
  return getNumberFormat(locale, options).formatToParts(value);
}
