import { getNumberFormat } from '../internal/formatters.js';

/** File size scaling, unit labels, and decimal precision. Unit display defaults to short, minimum fraction digits to 0, and maximum fraction digits to the greater of 3 or the minimum. */
export type FileSizeFormatOptions = Pick<
  Intl.NumberFormatOptions,
  'unitDisplay' | 'minimumFractionDigits' | 'maximumFractionDigits'
> & {
  /** Scale divisor between units. Defaults to 1000. Use 1024 for binary scaling with the same unit labels. */
  base?: 1000 | 1024;
};

const byteUnits = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte', 'petabyte'] as const;

/**
 * Scales a byte count and formats it with a localized unit label from bytes through petabytes.
 *
 * @param locale - Locale tag, Intl.Locale, or preference list. Pass undefined for the runtime default.
 * @param bytes - Size in bytes.
 * @param options - Scaling base, unit label width, and fraction digit bounds. Defaults to base 1000 and Intl unit formatting defaults.
 * @returns The localized file size. Values that round up to the base at the maximum fraction digits advance to the next unit when available.
 * @example
 * formatFileSize("en", 1024, { base: 1024 }) // "1 kB"
 */
export const formatFileSize = (
  locale: Intl.LocalesArgument,
  bytes: number,
  {
    base = 1000,
    minimumFractionDigits,
    maximumFractionDigits,
    unitDisplay,
  }: FileSizeFormatOptions = {},
): string => {
  if (base !== 1000 && base !== 1024) {
    throw new RangeError(`Invalid file size base: ${base}`);
  }

  const formatterFor = (exponent: number) =>
    getNumberFormat(locale, {
      style: 'unit',
      unit: byteUnits[exponent],
      unitDisplay,
      minimumFractionDigits,
      maximumFractionDigits,
    });

  let exponent = 0;
  let amount = bytes;
  while (Math.abs(amount) >= base && exponent < byteUnits.length - 1) {
    amount /= base;
    exponent += 1;
  }

  // A value that rounds up to the base moves to the next unit: 999.9996 kB reads as 1 MB.
  if (exponent < byteUnits.length - 1) {
    const { maximumFractionDigits: digits } = formatterFor(exponent).resolvedOptions();
    if (Math.abs(Number(amount.toFixed(digits))) >= base) {
      amount /= base;
      exponent += 1;
    }
  }

  return formatterFor(exponent).format(amount);
};
