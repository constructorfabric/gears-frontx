import { canonicalLocales, resolveLocale } from '../internal/locales.js';
import { directionFromScript } from './direction-fallback.js';

/** Text flow for a locale script, left to right or right to left. */
export type TextDirection = 'ltr' | 'rtl';

/**
 * Looks up the text direction of the first supported locale.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @returns The script direction, `ltr` or `rtl`.
 */
export function getDirection(locale: Intl.LocalesArgument): TextDirection {
  const resolved = new Intl.Locale(resolveLocale(canonicalLocales(locale)));
  return resolved.getTextInfo?.().direction ?? directionFromScript(resolved);
}
