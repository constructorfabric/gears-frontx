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

export function durationNanoseconds(duration: DurationValues): bigint {
  let total = 0n;
  for (const [unit, scale] of Object.entries(nanosecondsPerUnit)) {
    total += BigInt(duration[unit as keyof typeof nanosecondsPerUnit]) * scale;
  }
  return total;
}

export function readDuration(duration: DurationLike): DurationValues {
  if (typeof duration !== 'object' || duration === null) {
    throw new TypeError('Expected a duration object');
  }

  const values = {} as DurationValues;
  let hasField = false;
  let sign = 0;
  // Intl reads the duration record's fields in alphabetical order.
  for (const unit of durationFields) {
    const field = duration[unit];
    const value = field === undefined ? 0 : +field;
    hasField ||= field !== undefined;
    if (!Number.isInteger(value) || (value !== 0 && value * sign < 0)) {
      throw new RangeError(`Invalid duration field: ${unit}`);
    }

    sign ||= Math.sign(value);
    values[unit] = value || 0;
  }

  if (!hasField) {
    throw new TypeError('Expected at least one duration field');
  }

  // ECMA-402 bounds calendar fields to 32 bits and normalized seconds to 53 bits.
  const calendarLimit = 2 ** 32;
  const nanosecondsLimit = 2n ** 53n * nanosecondsPerSecond;
  const total = durationNanoseconds(values);
  if (
    [values.years, values.months, values.weeks].some((value) => Math.abs(value) >= calendarLimit) ||
    total <= -nanosecondsLimit ||
    total >= nanosecondsLimit
  ) {
    throw new RangeError('Duration exceeds the supported range');
  }

  return values;
}
