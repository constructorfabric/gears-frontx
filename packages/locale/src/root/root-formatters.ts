import { getListFormat } from '../internal/formatters.js';
import { cachedFormatter } from '../internal/intl-cache.js';

const getCollator = cachedFormatter('Collator', () => Intl.Collator);
const getPluralRules = cachedFormatter('PluralRules', () => Intl.PluralRules);
const getDisplayNames = cachedFormatter('DisplayNames', () => Intl.DisplayNames);

/** Sort comparator returning a negative number, zero, or a positive number. */
export type StringComparator = (left: string, right: string) => number;

/**
 * Creates a locale-aware comparator suitable for array sorting.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param options - Intl collation options, including numeric ordering and sensitivity. Defaults to sort collation.
 * @returns A comparator that orders its left argument relative to its right.
 * @example
 * ["10", "2"].sort(getStringComparator("en", { numeric: true }))
 */
// @cpt-flow:cpt-frontx-locale-flow-locale-facts-read-fact:p1
// @cpt-dod:cpt-frontx-locale-dod-locale-facts-intl-facts:p1
export function getStringComparator(
  locale: Intl.LocalesArgument,
  options?: Intl.CollatorOptions,
): StringComparator {
  // @cpt-begin:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-comparator
  return getCollator(locale, options).compare;
  // @cpt-end:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-comparator
}

/**
 * Selects the CLDR plural category of a number after applying the formatter’s rounding rules.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param value - Number to classify.
 * @param options - Intl plural and rounding options. Defaults to cardinal rules and Intl rounding defaults.
 * @returns The locale’s plural category.
 * @example
 * getPlural("en", 2, { type: "ordinal" }) // "two"
 */
export function getPlural(
  locale: Intl.LocalesArgument,
  value: number,
  options?: Intl.PluralRulesOptions,
): Intl.LDMLPluralRule {
  // @cpt-begin:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-plural
  return getPluralRules(locale, options).select(value);
  // @cpt-end:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-plural
}

/**
 * Joins list items with locale-specific punctuation and words.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param items - Strings in display order.
 * @param options - Intl list type and style. Defaults to long conjunctions.
 * @returns The formatted list, or an empty string for an empty list.
 */
export function formatList(
  locale: Intl.LocalesArgument,
  items: readonly string[],
  options?: Intl.ListFormatOptions,
): string {
  // @cpt-begin:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-list
  return getListFormat(locale, options).format(items);
  // @cpt-end:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-list
}

/**
 * Looks up a localized display name for a code.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param code - A code of the type selected by options, such as a region code.
 * @param options - Intl display name options. Type is required. Style defaults to long and fallback to code.
 * @returns The display name or configured fallback. Returns undefined for missing data with fallback set to none.
 * @example
 * getDisplayName("en", "DE", { type: "region" }) // "Germany"
 */
export function getDisplayName(
  locale: Intl.LocalesArgument,
  code: string,
  options: Intl.DisplayNamesOptions,
): string | undefined {
  // @cpt-begin:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-display-name
  return getDisplayNames(locale, options).of(code);
  // @cpt-end:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-display-name
}
