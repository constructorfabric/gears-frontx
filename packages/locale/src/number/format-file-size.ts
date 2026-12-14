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
 * @returns The localized file size. The unit advances when another unit is available
 * and `toFixed` at the resolved maximum fraction digits rounds the scaled magnitude
 * to the base. Intl may display the base while retaining the current unit.
 * @example
 * formatFileSize("en", 1024, { base: 1024 }) // "1 kB"
 */
// @cpt-algo:cpt-frontx-locale-algo-numbers-file-size:p2
// @cpt-dod:cpt-frontx-locale-dod-numbers-file-size:p2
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
  // @cpt-begin:cpt-frontx-locale-algo-numbers-file-size:p1:inst-reject-invalid-base
  if (base !== 1000 && base !== 1024) {
    throw new RangeError(`Invalid file size base: ${base}`);
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-file-size:p1:inst-reject-invalid-base

  // @cpt-begin:cpt-frontx-locale-algo-numbers-file-size:p1:inst-return-file-size
  const formatterFor = (exponent: number) =>
    getNumberFormat(locale, {
      style: 'unit',
      unit: byteUnits[exponent],
      unitDisplay,
      minimumFractionDigits,
      maximumFractionDigits,
    });
  // @cpt-end:cpt-frontx-locale-algo-numbers-file-size:p1:inst-return-file-size

  // @cpt-begin:cpt-frontx-locale-algo-numbers-file-size:p1:inst-scale-amount
  let exponent = 0;
  let amount = bytes;
  while (Math.abs(amount) >= base && exponent < byteUnits.length - 1) {
    amount /= base;
    exponent += 1;
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-file-size:p1:inst-scale-amount

  // @cpt-begin:cpt-frontx-locale-algo-numbers-file-size:p1:inst-if-rounds-to-base
  if (exponent < byteUnits.length - 1) {
    const { maximumFractionDigits: digits } = formatterFor(exponent).resolvedOptions();
    if (Math.abs(Number(amount.toFixed(digits))) >= base) {
      // @cpt-begin:cpt-frontx-locale-algo-numbers-file-size:p1:inst-promote-unit
      amount /= base;
      exponent += 1;
      // @cpt-end:cpt-frontx-locale-algo-numbers-file-size:p1:inst-promote-unit
    }
  }
  // @cpt-end:cpt-frontx-locale-algo-numbers-file-size:p1:inst-if-rounds-to-base

  // @cpt-begin:cpt-frontx-locale-algo-numbers-file-size:p1:inst-return-file-size
  return formatterFor(exponent).format(amount);
  // @cpt-end:cpt-frontx-locale-algo-numbers-file-size:p1:inst-return-file-size
};
