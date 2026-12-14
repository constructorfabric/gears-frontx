import { cachedFormatter } from './intl-cache.js';

export const getListFormat = cachedFormatter('ListFormat', () => Intl.ListFormat);
/**
 * Gets a cached Intl number formatter.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param options - Intl number options. Defaults to decimal formatting.
 * @returns A shared, frozen Intl.NumberFormat.
 */
export const getNumberFormat = cachedFormatter('NumberFormat', () => Intl.NumberFormat);
