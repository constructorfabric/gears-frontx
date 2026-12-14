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
export function getWeekInfo(locale: Intl.LocalesArgument): WeekInfo {
  const resolved: LocaleWithLegacyWeekInfo = new Intl.Locale(
    resolveLocale(canonicalLocales(locale)),
  );
  const { firstDay, weekend } =
    resolved.getWeekInfo?.() ?? weekInfoFromRegion(resolved, resolved.weekInfo);
  return { firstDay, weekend: [...weekend] };
}
