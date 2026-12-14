import { describe, expect, it } from 'vitest';
import { formatFileSize } from '../index.js';

describe(formatFileSize, () => {
  it.each([
    { bytes: 999, unit: 'byte', value: 999 },
    { bytes: 1000, unit: 'kilobyte', value: 1 },
    { bytes: 1e6, unit: 'megabyte', value: 1 },
    { bytes: 1e9, unit: 'gigabyte', value: 1 },
    { bytes: 1e12, unit: 'terabyte', value: 1 },
    { bytes: 1e15, unit: 'petabyte', value: 1 },
    { bytes: 1e18, unit: 'petabyte', value: 1000 },
  ])('formats $bytes bytes in $unit with the default base', ({ bytes, unit, value }) => {
    expect(formatFileSize('fr-FR', bytes)).toBe(
      new Intl.NumberFormat('fr-FR', { style: 'unit', unit }).format(value),
    );
  });

  it('changes the divisor while keeping the Intl kilobyte label', () => {
    const bytes = 1024;
    const native = new Intl.NumberFormat('en-US', { style: 'unit', unit: 'kilobyte' });
    expect(formatFileSize('en-US', bytes, { base: 1000 })).toBe(native.format(1.024));
    expect(formatFileSize('en-US', bytes, { base: 1024 })).toBe(native.format(1));
  });

  it.each([
    { bytes: 999_999, base: 1000, unit: 'megabyte', value: 1 },
    { bytes: 999_999_999, base: 1000, unit: 'gigabyte', value: 1 },
    { bytes: 1_048_575, base: 1024, unit: 'megabyte', value: 1 },
    { bytes: -999_999, base: 1000, unit: 'megabyte', value: -1 },
    { bytes: 999_949, base: 1000, unit: 'kilobyte', value: 999.9 },
  ] as const)(
    'moves to the next unit when $bytes bytes round up to the base $base',
    ({ bytes, base, unit, value }) => {
      expect(formatFileSize('en-US', bytes, { base, maximumFractionDigits: 1 })).toBe(
        new Intl.NumberFormat('en-US', {
          style: 'unit',
          unit,
          maximumFractionDigits: 1,
        }).format(value),
      );
    },
  );

  it('stays in the largest unit when its value rounds up to the base', () => {
    expect(formatFileSize('en-US', 999.96e15, { maximumFractionDigits: 0 })).toBe(
      new Intl.NumberFormat('en-US', { style: 'unit', unit: 'petabyte' }).format(1000),
    );
  });

  it('passes through precision and unit display for a signed size', () => {
    const options = {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
      unitDisplay: 'long',
    } as const;
    expect(formatFileSize('de-DE', -1549, options)).toBe(
      new Intl.NumberFormat('de-DE', { ...options, style: 'unit', unit: 'kilobyte' }).format(
        -1.549,
      ),
    );
  });
});
