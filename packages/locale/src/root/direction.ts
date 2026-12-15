import { canonicalLocales, resolveLocaleFact } from '../internal/locales.js';
import { directionFromScript } from './direction-fallback.js';

/** Text flow for a locale script, left to right or right to left. */
export type TextDirection = 'ltr' | 'rtl';

/**
 * Looks up the text direction of the selected locale’s likely script.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @returns The script direction, `ltr` or `rtl`.
 */
// @cpt-flow:cpt-frontx-locale-flow-locale-facts-read-fact:p1
// @cpt-algo:cpt-frontx-locale-algo-locale-facts-direction:p1
// @cpt-dod:cpt-frontx-locale-dod-locale-facts-direction-measurement:p1
export function getDirection(locale: Intl.LocalesArgument): TextDirection {
  // @cpt-begin:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-direction
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-direction:p1:inst-direction-resolve
  const resolved = resolveLocaleFact(canonicalLocales(locale));
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-direction:p1:inst-direction-resolve
  // @cpt-begin:cpt-frontx-locale-algo-locale-facts-direction:p1:inst-return-text-info-direction
  return resolved.maximize().getTextInfo?.().direction ?? directionFromScript(resolved);
  // @cpt-end:cpt-frontx-locale-algo-locale-facts-direction:p1:inst-return-text-info-direction
  // @cpt-end:cpt-frontx-locale-flow-locale-facts-read-fact:p1:inst-return-direction
}
