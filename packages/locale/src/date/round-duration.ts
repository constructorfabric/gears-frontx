import type { DurationLike, DurationValues } from './duration-values.js';
import { durationNanoseconds, nanosecondsPerUnit } from './duration-values.js';

const roundingUnits = ['day', 'hour', 'minute', 'second', 'millisecond'] as const;
type RoundingUnit = (typeof roundingUnits)[number];
const balanceUnits = [...roundingUnits, 'microsecond', 'nanosecond'] as const;

/** Rounding direction and tie-breaking policy for durations. */
export type DurationRoundingMode =
  | 'ceil'
  | 'floor'
  | 'expand'
  | 'trunc'
  | 'halfCeil'
  | 'halfFloor'
  | 'halfExpand'
  | 'halfTrunc'
  | 'halfEven';

export type DurationRoundingOptions = {
  /** Precision for rounding. When omitted, retains precision through nanoseconds. */
  smallestUnit?: RoundingUnit | `${RoundingUnit}s`;
  /** Largest unit to use when balancing. Defaults to auto, which uses the largest nonzero input unit or the requested precision if coarser. */
  largestUnit?: RoundingUnit | `${RoundingUnit}s` | 'auto';
  /** How to round at the chosen precision. Defaults to halfExpand. */
  roundingMode?: DurationRoundingMode;
};

function roundingIndex(unit: NonNullable<DurationRoundingOptions['smallestUnit']>): number {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-validate-rounding
  const index = roundingUnits.indexOf(unit.replace(/s$/u, '') as RoundingUnit);
  if (index < 0) {
    throw new RangeError(`Invalid duration rounding unit: ${unit}`);
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-validate-rounding
  return index;
}

function roundToMultiple(
  value: bigint,
  increment: bigint,
  mode: DurationRoundingMode,
): bigint {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-integer-total
  const negative = value < 0n;
  const magnitude = negative ? -value : value;
  const quotient = magnitude / increment;
  const remainder = magnitude % increment;
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-integer-total
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-integer-total
  let increase = false;

  switch (mode) {
    case 'ceil':
      increase = !negative && remainder > 0n;
      break;
    case 'floor':
      increase = negative && remainder > 0n;
      break;
    case 'expand':
      increase = remainder > 0n;
      break;
    case 'trunc':
      break;
    case 'halfCeil':
      increase = !negative;
      break;
    case 'halfFloor':
      increase = negative;
      break;
    case 'halfExpand':
      increase = true;
      break;
    case 'halfTrunc':
      break;
    case 'halfEven':
      increase = quotient % 2n === 1n;
      break;
    default:
      throw new RangeError(`Invalid duration rounding mode: ${mode}`);
  }

  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-integer-total
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-integer-total
  if (mode.startsWith('half')) {
    const twiceRemainder = remainder * 2n;
    increase = twiceRemainder > increment || (twiceRemainder === increment && increase);
  }

  return (quotient + BigInt(increase)) * increment * (negative ? -1n : 1n);
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-integer-total
}

export function roundDuration(
  duration: DurationValues,
  { smallestUnit, largestUnit, roundingMode = 'halfExpand' }: DurationRoundingOptions,
): DurationLike {
  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-validate-rounding
  if (duration.years || duration.months || duration.weeks) {
    throw new RangeError('Rounding years, months, or weeks requires a reference date');
  }
  if (smallestUnit === undefined && largestUnit === undefined) {
    throw new RangeError('Duration rounding requires a smallest or largest unit');
  }

  const smallest =
    smallestUnit === undefined ? balanceUnits.length - 1 : roundingIndex(smallestUnit);
  const existingLargest = balanceUnits.findIndex((unit) => duration[`${unit}s`] !== 0);
  const largest =
    largestUnit === undefined || largestUnit === 'auto'
      ? Math.min(existingLargest === -1 ? smallest : existingLargest, smallest)
      : roundingIndex(largestUnit);

  if (largest > smallest) {
    throw new RangeError('The largest duration unit must be at least as large as the smallest');
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-validate-rounding

  // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-balance
  const increment = nanosecondsPerUnit[`${balanceUnits[smallest]}s`];
  let remaining = roundToMultiple(durationNanoseconds(duration), increment, roundingMode);
  const rounded: DurationLike = {};

  for (const unit of balanceUnits.slice(largest, smallest + 1)) {
    const field = `${unit}s` as const;
    const scale = nanosecondsPerUnit[field];
    const value = Number(remaining / scale);
    // @cpt-begin:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-unrepresentable-balance
    if (!Number.isSafeInteger(value)) {
      throw new RangeError(`Balanced duration field exceeds the safe integer range: ${field}`);
    }
    // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-throw-unrepresentable-balance
    rounded[field] = value;
    remaining %= scale;
  }
  // @cpt-end:cpt-frontx-locale-algo-dates-times-duration:p1:inst-round-balance

  return rounded;
}
