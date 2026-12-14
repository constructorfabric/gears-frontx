export const durationUnits = [
  'years',
  'months',
  'weeks',
  'days',
  'hours',
  'minutes',
  'seconds',
  'milliseconds',
  'microseconds',
  'nanoseconds',
] as const satisfies readonly Intl.DurationFormatUnit[];

const durationFields = [...durationUnits].sort();

type DurationUnit = (typeof durationUnits)[number];

/** Signed integer counts keyed by units from years to nanoseconds. At least one unit is required. Omitted units count as zero and all nonzero fields must share a sign. */
export type DurationLike = Partial<Record<DurationUnit, number>>;
export type DurationValues = Record<DurationUnit, number>;

export const nanosecondsPerSecond: bigint = 1_000_000_000n;
export const nanosecondsPerUnit = {
  days: 86_400n * nanosecondsPerSecond,
  hours: 3_600n * nanosecondsPerSecond,
  minutes: 60n * nanosecondsPerSecond,
  seconds: nanosecondsPerSecond,
  milliseconds: 1_000_000n,
  microseconds: 1_000n,
  nanoseconds: 1n,
};

// @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-integer-total
export function durationNanoseconds(duration: DurationValues): bigint {
  let total = 0n;
  for (const [unit, scale] of Object.entries(nanosecondsPerUnit)) {
    total += BigInt(duration[unit as keyof typeof nanosecondsPerUnit]) * scale;
  }
  return total;
// @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-integer-total
}

export function readDuration(duration: DurationLike): DurationValues {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-no-units
  if (typeof duration !== 'object' || duration === null) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-no-units
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-no-units
    throw new TypeError('Expected a duration object');
    // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-no-units
  }

  const values = {} as DurationValues;
  let hasField = false;
  let sign = 0;
  // Intl reads the duration record's fields in alphabetical order.
  for (const unit of durationFields) {
    const field = duration[unit];
    const value = field === undefined ? 0 : +field;
    hasField ||= field !== undefined;
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-bad-counts
    if (!Number.isInteger(value) || (value !== 0 && value * sign < 0)) {
    // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-bad-counts
      // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-bad-counts
      throw new RangeError(`Invalid duration field: ${unit}`);
      // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-bad-counts
    }

    sign ||= Math.sign(value);
    values[unit] = value || 0;
  }

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-no-units
  if (!hasField) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-no-units
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-no-units
    throw new TypeError('Expected at least one duration field');
    // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-no-units
  }

  // ECMA-402 bounds calendar fields to 32 bits and normalized seconds to 53 bits.
  const calendarLimit = 2 ** 32;
  const nanosecondsLimit = 2n ** 53n * nanosecondsPerSecond;
  const total = durationNanoseconds(values);
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-bad-counts
  if (
    [values.years, values.months, values.weeks].some((value) => Math.abs(value) >= calendarLimit) ||
    total <= -nanosecondsLimit ||
    total >= nanosecondsLimit
  ) {
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-if-bad-counts
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-bad-counts
    throw new RangeError('Duration exceeds the supported range');
    // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-bad-counts
  }

  return values;
}
