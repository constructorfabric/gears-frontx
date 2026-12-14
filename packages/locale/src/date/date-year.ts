import type { CalendarDate } from './validation.js';
import { calendarDate, calendarDateFromParts } from './validation.js';

const defaultYearReference = calendarDate('2000-01-01');

export function validDate(create: () => CalendarDate): CalendarDate | undefined {
  try {
    return create();
  } catch (error) {
    if (!(error instanceof RangeError)) {
      throw error;
    }
  }
  return undefined;
}

function windowYear(year: number, start: number): number {
  return start + ((((year - start) % 100) + 100) % 100);
}

export function readLenientShortYear(
  field: string,
  month: number,
  day: number,
  reference: CalendarDate = defaultYearReference,
  start?: number,
): CalendarDate | undefined {
  if (field.length !== 2) return undefined;
  const suffix = Number(field);
  if (start !== undefined) {
    return validDate(() => calendarDateFromParts(windowYear(suffix, start), month, day));
  }

  const referenceYear = Number(reference.slice(0, 4));
  const baseYear = referenceYear - (referenceYear % 100) + suffix;
  const referenceTime = Date.parse(`${reference}T00:00:00Z`);
  let closestYear = baseYear;
  let closestDistance = Infinity;
  for (const year of [baseYear - 100, baseYear, baseYear + 100]) {
    if (year < 0 || year > 9999) continue;
    // Rank the written fields even when this century has no such day.
    const date = new Date(0);
    const distance = Math.abs(date.setUTCFullYear(year, month - 1, day) - referenceTime);
    if (distance <= closestDistance) {
      closestYear = year;
      closestDistance = distance;
    }
  }
  return validDate(() => calendarDateFromParts(closestYear, month, day));
}

function nearestWrittenDate(
  suffix: number,
  month: number,
  day: number,
  reference: CalendarDate,
  writes: (date: Date) => boolean,
): CalendarDate | undefined {
  const referenceYear = Number(reference.slice(0, 4));
  const referenceTime = Date.parse(`${reference}T00:00:00Z`);
  const baseYear = referenceYear - (referenceYear % 100) + suffix;
  let closest: CalendarDate | undefined;
  let closestDistance = Infinity;

  // Leap days and weekdays repeat every 400 years in the Gregorian calendar.
  // Search a full cycle in each direction, plus year zero for the BCE era.
  const years = [0, -100, 100, -200, 200, -300, 300, -400, 400].map((offset) => baseYear + offset);
  if (suffix === 1) {
    years.push(0);
  }
  for (const year of years) {
    if (year < 0 || year > 9999) {
      continue;
    }
    const value = validDate(() => calendarDateFromParts(year, month, day));
    if (!value) {
      continue;
    }
    const date = new Date(`${value}T00:00:00Z`);
    const distance = Math.abs(date.getTime() - referenceTime);
    if (
      (distance < closestDistance ||
        (distance === closestDistance && closest && value > closest)) &&
      writes(date)
    ) {
      closest = value;
      closestDistance = distance;
    }
  }

  return closest;
}

export function readShortYear(
  field: string,
  month: number,
  day: number,
  reference: CalendarDate | undefined,
  start: number | undefined,
  writes: (date: Date) => boolean,
) {
  if (start === undefined)
    return nearestWrittenDate(Number(field), month, day, reference ?? defaultYearReference, writes);
  if (field.length !== 2) return undefined;
  const value = validDate(() =>
    calendarDateFromParts(windowYear(Number(field), start), month, day),
  );
  return value && writes(new Date(value)) ? value : undefined;
}
