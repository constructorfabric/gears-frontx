import { territories } from '../internal/territories.js';
import { getUnicodeExtension } from '../internal/unicode-extension.js';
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
  const extension = getUnicodeExtension(locale);
  const requestedRegion = /(?:^|-)rg-([a-z]{2})zzzz(?=-|$)/u.exec(extension)?.[1]?.toUpperCase();
  // Native week info uses only recognized alphabetic territories for rg overrides.
  const regionOverride =
    requestedRegion && territories.has(requestedRegion) ? requestedRegion : undefined;
  const dayOverride = /(?:^|-)fw-([a-z]{3})(?=-|$)/u.exec(extension)?.[1];
  const firstDayOverride = dayOverride ? weekdays.indexOf(dayOverride) + 1 : 0;

  // Older runtimes can expose weekInfo without applying Unicode week preferences.
  if (legacy && regionOverride === undefined) {
    return { firstDay: firstDayOverride || legacy.firstDay, weekend: legacy.weekend };
  }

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
}
