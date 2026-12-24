// Verifies which stored session records are valid, for
// cpt-frontx-telemetry-algo-identifier-storage-session-refresh and the reset rule that reads them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseStoredSession } from '../utils/sessionUtils';

const NOW = 1_700_000_000_000;
const WINDOW = 30 * 60 * 1000;
const parse = (over: object) =>
  parseStoredSession(JSON.stringify({ id: 's', startTime: NOW - 10, lastActivity: NOW - 5, ...over }), WINDOW);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('parseStoredSession', () => {
  it('takes a session whose times are numbers up to now', () => {
    expect(parse({})).toEqual({ id: 's', startTime: NOW - 10, lastActivity: NOW - 5 });
    expect(parse({ startTime: NOW, lastActivity: NOW })).toBeDefined();
  });

  it.each([
    ['true', true],
    ['a numeric string', String(NOW)],
    ['a one-item array', [NOW]],
    ['null', null],
    ['zero', 0],
    ['a negative number', -1],
    ['a time later than now', NOW + 60_000],
  ])('refuses %s as either time', (_label, value) => {
    expect(parse({ startTime: value })).toBeUndefined();
    expect(parse({ lastActivity: value })).toBeUndefined();
  });

  it('allows a time up to one second later than now', () => {
    expect(parse({ startTime: NOW + 1000, lastActivity: NOW + 1000 })).toBeDefined();
    expect(parse({ startTime: NOW + 1001 })).toBeUndefined();
  });
});
