import { describe, expect as assert, it } from 'vitest';
import { calendarDate, localTime } from '../index.js';

// @cpt-dod:cpt-frontx-locale-dod-dates-times-calendar-dates:p1
describe('temporal validation', () => {
  it('validates calendar dates and preserves the canonical local-time precision', () => {
    assert(calendarDate('0000-02-29')).toBe('0000-02-29');
    assert(calendarDate('2026-04-30')).toBe('2026-04-30');
    assert(localTime('09:05')).toBe('09:05');
    assert(localTime('09:05:07.4')).toBe('09:05');
    assert(localTime('09:05:07.45')).toBe('09:05');
    assert(() => calendarDate('2026-02-29')).toThrow(RangeError);
    assert(() => calendarDate('2026-2-09')).toThrow(RangeError);
    assert(() => localTime('09:05:60')).toThrow(RangeError);
    assert(() => localTime('24:00')).toThrow(RangeError);
    assert(() => localTime('not-a-time')).toThrow(RangeError);
  });
});
