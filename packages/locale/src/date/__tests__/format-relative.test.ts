import { describe, expect, it } from 'vitest';
import type { Instant } from '../index.js';
import { formatRelative, formatRelativeTime } from '../index.js';

// @cpt-dod:cpt-frontx-locale-dod-dates-times-relative-durations:p2
describe('relative time', () => {
  it('passes the supplied unit and options to Intl', () => {
    const options = { numeric: 'auto', style: 'long' } as const;
    expect(formatRelativeTime('de-DE', -1, 'day', options)).toBe(
      new Intl.RelativeTimeFormat('de-DE', options).format(-1, 'day'),
    );
  });

  const day = 86_400_000;
  const options = { numeric: 'always' } as const;
  const now = new Date('2026-03-15T00:00:00Z');

  it.each([
    { difference: day * 400, value: 1, unit: 'year' },
    { difference: day * 150, value: 1, unit: 'quarter' },
    { difference: day * 46, value: 1, unit: 'month' },
    { difference: -day * 20, value: -2, unit: 'week' },
    { difference: -86_399_999, value: -23, unit: 'hour' },
    { difference: -99_999, value: -1, unit: 'minute' },
    { difference: 999, value: 0, unit: 'second' },
  ] satisfies { difference: number; value: number; unit: Intl.RelativeTimeFormatUnit }[])(
    'truncates to $value $unit for a difference of $difference ms',
    ({ difference, value, unit }) => {
      const instant: Instant = now.getTime() + difference;
      expect(formatRelative('en', instant, { now, ...options })).toBe(
        new Intl.RelativeTimeFormat('en', options).format(value, unit),
      );
    },
  );

  it('uses an explicit plural unit even when a larger unit fits', () => {
    expect(formatRelative('en', now.getTime() + 120 * day, { now, unit: 'days' })).toBe(
      new Intl.RelativeTimeFormat('en').format(120, 'day'),
    );
  });
});
