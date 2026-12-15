import { performance } from 'node:perf_hooks';
import { expect, it } from 'vitest';
import { parseCalendarDate, parseLocalTime } from '../date/index.js';
import { parseNumber } from '../number/index.js';

it.each([
  {
    label: 'date punctuation',
    parse: (size: number) => parseCalendarDate('en-US', `1${'.'.repeat(size)}x`).state,
    state: 'invalid',
  },
  {
    label: 'full date words and separators',
    parse: (size: number) =>
      parseCalendarDate('en-US', `Monday, ${'mar, '.repeat(size)}x`, { dateStyle: 'full' }).state,
    state: 'invalid',
  },
  {
    label: 'strict full date words and separators',
    parse: (size: number) =>
      parseCalendarDate('en-US', `x${'1, '.repeat(size)}`, { dateStyle: 'full', mode: 'strict' })
        .state,
    state: 'invalid',
  },
  {
    label: 'time punctuation',
    parse: (size: number) => parseLocalTime('en-US', `1${'.'.repeat(size)}x`).state,
    state: 'invalid',
  },
  {
    label: 'time whitespace',
    parse: (size: number) => parseLocalTime('en-US', `1${' '.repeat(size)}x`).state,
    state: 'invalid',
  },
  {
    label: 'decimal digits',
    parse: (size: number) => parseNumber('en-US', `0.${'0'.repeat(size)}1`).state,
    state: 'valid',
  },
])('should scale with long input containing $label', ({ parse, state }) => {
  expect(parse(100)).toBe(state);
  const fastest = (size: number) =>
    Math.min(
      ...Array.from({ length: 3 }, () => {
        const start = performance.now();
        const result = parse(size);
        const elapsed = performance.now() - start;
        expect(result).toBe(state);
        return elapsed;
      }),
    );

  const short = fastest(2_000);
  const long = fastest(20_000);

  // The minimum discounts scheduler pauses. The allowance covers timer noise on fast paths.
  expect(long).toBeLessThan(25 * short + 15);
});
