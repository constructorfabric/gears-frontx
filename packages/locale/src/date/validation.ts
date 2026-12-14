type Brand<Value, Name extends string> = Value & {
  readonly __brand: Name;
};

/** `YYYY-MM-DD`; create with `calendarDate()`. */
export type CalendarDate = Brand<string, 'CalendarDate'>;

/** 24-hour `HH:mm`; create with `localTime()`. */
export type LocalTime = Brand<string, 'LocalTime'>;

const calendarDatePattern = /^(?<group1>\d{4})-(?<group2>\d{2})-(?<group3>\d{2})$/u;
const localTimePattern =
  /^(?<group1>\d{2}):(?<group2>\d{2})(?::(?<group3>\d{2})(?:\.(?<group4>\d{1,3}))?)?$/u;

export const MINUTES_PER_HOUR = 60;

const MINUTES_PER_DAY = 24 * MINUTES_PER_HOUR;

const isCalendarDateValue = (value: string): value is CalendarDate => {
  const match = calendarDatePattern.exec(value);

  if (match === null) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const candidate = new Date(0);
  candidate.setUTCFullYear(year, month - 1, day);

  return (
    Number.isFinite(candidate.getTime()) &&
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
};

/**
 * Validates a Gregorian calendar date.
 *
 * @param value - Four-digit year and zero-padded month and day in YYYY-MM-DD form.
 * @returns The validated calendar date.
 * @throws RangeError if the format or date is invalid.
 * @example
 * calendarDate("2024-02-29")
 */
export const calendarDate = (value: string): CalendarDate => {
  if (!isCalendarDateValue(value)) {
    throw new RangeError(`Invalid calendar date: ${value}`);
  }
  return value;
};

const padTwo = (value: number): string => String(value).padStart(2, '0');

/**
 * Constructs and validates a Gregorian calendar date from numeric fields.
 *
 * @param year - Integer Gregorian year from 0 to 9999.
 * @param month - Month from 1 to 12.
 * @param day - Day of the month, starting at 1.
 * @returns The validated date in YYYY-MM-DD form.
 * @throws RangeError if the fields do not form a date.
 */
export const calendarDateFromParts = (year: number, month: number, day: number): CalendarDate =>
  calendarDate(`${String(year).padStart(4, '0')}-${padTwo(month)}-${padTwo(day)}`);

/**
 * Validates a 24-hour time and truncates it to minute precision.
 *
 * @param value - HH:mm, optionally with :ss and one to three fractional digits after the seconds.
 * @returns The validated HH:mm time.
 * @throws RangeError if the format or clock fields are invalid.
 * @example
 * localTime("09:30:45") // "09:30"
 */
export const localTime = (value: string): LocalTime => {
  const match = localTimePattern.exec(value);

  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3] ?? '0') > 59) {
    throw new RangeError(`Invalid local time: ${value}`);
  }

  return value.slice(0, 5) as LocalTime;
};

/**
 * Converts a local time to minutes since midnight.
 *
 * @param time - Validated HH:mm time.
 * @returns An integer from 0 to 1439.
 */
export const minutesFromLocalTime = (time: LocalTime): number => {
  const validTime = localTime(time);
  const hour = Number(validTime.slice(0, 2));
  const minute = Number(validTime.slice(3, 5));

  return hour * MINUTES_PER_HOUR + minute;
};

/**
 * Converts minutes since midnight to a local time.
 *
 * @param minutes - An integer from 0 to 1439.
 * @returns The corresponding zero-padded HH:mm time.
 * @throws RangeError if minutes is outside the range or is fractional.
 */
export const localTimeFromMinutes = (minutes: number): LocalTime => {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= MINUTES_PER_DAY) {
    throw new RangeError(`Invalid minute of day: ${minutes}`);
  }

  const hour = Math.floor(minutes / MINUTES_PER_HOUR);
  const minute = minutes % MINUTES_PER_HOUR;

  return localTime(`${padTwo(hour)}:${padTwo(minute)}`);
};
