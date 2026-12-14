import { territories } from '../internal/territories.js';
import { getUnicodeKeywords } from '../internal/unicode-extension.js';
import { firstDay, weekendEnd, weekendStart } from './week-data.js';

/** Locale week conventions. Day numbers run from 1 (Monday) to 7 (Sunday). */
export type WeekInfo = {
  /** First day of the week. */
  firstDay: number;
  /** Days that belong to the weekend. */
  weekend: number[];
};

const weekdays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export function weekInfoFromRegion(locale: Intl.Locale, legacy?: WeekInfo): WeekInfo {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-week-overrides
  const keywords = getUnicodeKeywords(locale);
  const requestedRegion = /^([a-z]{2})zzzz$/u.exec(keywords.get('rg') ?? '')?.[1].toUpperCase();
  // Native week info uses only recognized alphabetic territories for rg overrides.
  const regionOverride =
    requestedRegion && territories.has(requestedRegion) ? requestedRegion : undefined;
  const firstDayOverride = weekdays.indexOf(keywords.get('fw') ?? '') + 1;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-week-overrides

  // Older runtimes can expose weekInfo without applying Unicode week preferences.
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-if-legacy-week
  if (legacy && regionOverride === undefined) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-if-legacy-week
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-return-legacy-week
    return { firstDay: firstDayOverride || legacy.firstDay, weekend: [...legacy.weekend] };
    // @cpt-end:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-return-legacy-week
  }

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-return-table-week
  const region = regionOverride ?? locale.maximize().region ?? '001';
  const start = weekendStart[region] ?? weekendStart['001'];
  const end = weekendEnd[region] ?? weekendEnd['001'];
  const weekend = weekdays.flatMap((_, index) => {
    const day = index + 1;
    const isWeekend = start <= end ? day >= start && day <= end : day >= start || day <= end;
    return isWeekend ? [day] : [];
  });

  return {
    firstDay: firstDayOverride || (firstDay[region] ?? firstDay['001']),
    weekend,
  };
  // @cpt-end:cpt-frontx-locale-algo-dates-times-week-info:p1:inst-return-table-week
}
