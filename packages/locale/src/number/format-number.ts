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
// @cpt-flow:cpt-frontx-locale-flow-numbers-format:p1
// @cpt-dod:cpt-frontx-locale-dod-numbers-format:p1
export function formatNumber(
  locale: Intl.LocalesArgument,
  value: NumericValue,
  options?: Intl.NumberFormatOptions,
): string {
  // @cpt-begin:cpt-frontx-locale-flow-numbers-format:p1:inst-format-number-value
  return getNumberFormat(locale, options).format(value);
  // @cpt-end:cpt-frontx-locale-flow-numbers-format:p1:inst-format-number-value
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
  // @cpt-begin:cpt-frontx-locale-flow-numbers-format:p1:inst-format-number-value
  return getNumberFormat(locale, options).formatToParts(value);
  // @cpt-end:cpt-frontx-locale-flow-numbers-format:p1:inst-format-number-value
}
