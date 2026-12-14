import { canonicalLocales, resolveLocale } from '../internal/locales.js';
import type { WeekInfo } from './week-info-fallback.js';
import { weekInfoFromRegion } from './week-info-fallback.js';

type LocaleWithLegacyWeekInfo = Intl.Locale & { readonly weekInfo?: WeekInfo };

/**
 * Reads the week conventions of the first supported locale.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @returns First weekday and weekend days. Unicode rg overrides the region and fw overrides the first day.
 * @example
 * getWeekInfo("en-US-u-fw-mon").firstDay // 1
 */
// @cpt-algo:cpt-frontx-locale-algo-dates-times-week-info:p1
// @cpt-dod:cpt-frontx-locale-dod-dates-times-week-info:p1
export function getWeekInfo(locale: Intl.LocalesArgument): WeekInfo {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-week-resolve
  const resolved: LocaleWithLegacyWeekInfo = new Intl.Locale(
    resolveLocale(canonicalLocales(locale)),
  );
  // @cpt-end:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-week-resolve
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-if-native-week
  const native = resolved.getWeekInfo?.();
  if (native) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-if-native-week
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-return-native-week
    return { firstDay: native.firstDay, weekend: [...native.weekend] };
    // @cpt-end:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-return-native-week
  }
  return weekInfoFromRegion(resolved, resolved.weekInfo);
}
