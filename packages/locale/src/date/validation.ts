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
// @cpt-algo:cpt-frontx-locale-algo-dates-times-calendar-date:p1
// @cpt-dod:cpt-frontx-locale-dod-dates-times-calendar-dates:p1
export const calendarDate = (value: string): CalendarDate => {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-calendar-date:p1:inst-if-invalid-date
  if (!isCalendarDateValue(value)) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-calendar-date:p1:inst-if-invalid-date
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-calendar-date:p1:inst-throw-invalid-date
    throw new RangeError(`Invalid calendar date: ${value}`);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-calendar-date:p1:inst-throw-invalid-date
  }
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-calendar-date:p1:inst-return-calendar-date
  return value;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-calendar-date:p1:inst-return-calendar-date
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
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-calendar-date:p1:inst-return-calendar-date
  calendarDate(`${String(year).padStart(4, '0')}-${padTwo(month)}-${padTwo(day)}`);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-calendar-date:p1:inst-return-calendar-date

/**
 * Validates a 24-hour time and truncates it to minute precision.
 *
 * @param value - HH:mm, optionally with :ss and one to three fractional digits after the seconds.
 * @returns The validated HH:mm time.
 * @throws RangeError if the format or clock fields are invalid.
 * @example
 * localTime("09:30:45") // "09:30"
 */
// @cpt-algo:cpt-frontx-locale-algo-dates-times-local-time:p1
// @cpt-dod:cpt-frontx-locale-dod-dates-times-local-times:p1
export const localTime = (value: string): LocalTime => {
  const match = localTimePattern.exec(value);

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-if-invalid-time
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3] ?? '0') > 59) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-if-invalid-time
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-throw-invalid-time
    throw new RangeError(`Invalid local time: ${value}`);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-throw-invalid-time
  }

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-discard-seconds
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-return-local-time
  return value.slice(0, 5) as LocalTime;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-return-local-time
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-discard-seconds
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

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-return-local-time
  return hour * MINUTES_PER_HOUR + minute;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-return-local-time
};

/**
 * Converts minutes since midnight to a local time.
 *
 * @param minutes - An integer from 0 to 1439.
 * @returns The corresponding zero-padded HH:mm time.
 * @throws RangeError if minutes is outside the range or is fractional.
 */
export const localTimeFromMinutes = (minutes: number): LocalTime => {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-if-invalid-time
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= MINUTES_PER_DAY) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-if-invalid-time
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-throw-invalid-time
    throw new RangeError(`Invalid minute of day: ${minutes}`);
    // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-throw-invalid-time
  }

  const hour = Math.floor(minutes / MINUTES_PER_HOUR);
  const minute = minutes % MINUTES_PER_HOUR;

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-return-local-time
  return localTime(`${padTwo(hour)}:${padTwo(minute)}`);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-local-time:p1:inst-return-local-time
};
