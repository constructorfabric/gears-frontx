// The consent check at the start of an identify. DESIGN.md:400, unchanged by this PR: "It also
// runs it at the start of an `identify` call ... when the last check is more than one second old".
// A page whose one-second
// backup check has not run for more than a second (a hidden page whose timer the browser
// throttles, a long task, a page returned from the back/forward cache whose handler identifies
// before the client's own read) must run the check before an identify reaches a connector.
// Fake timers drive the one-second timer and the page clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import type { TelemetryConfig } from '../utils/types';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'error', 'info'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    try {
      telemetry.destroy();
    } catch {
      // A test that made a teardown step throw has asserted on it already.
    }
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function client(answer: SharedAnswer) {
  const log: string[] = [];
  const source = vi.fn(answer.consentSource);
  const writer = vi.fn(answer.consentWriter);
  const onRecord = vi.fn((record: { name: string }) => void log.push(`rec:${record.name}`));
  const onConsentChange = vi.fn((state: TelemetryConsentState) => void log.push(`consent:${state}`));
  const onIdentityChange = vi.fn((id: unknown) => void log.push(`id:${String(id)}`));
  const connector: TelemetryConnector = { onRecord, onConsentChange, onIdentityChange };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors: [connector],
      consent: consentOptions({ consentSource: source, consentWriter: writer }),
    } as TelemetryConfig,
    'production',
  );
  built.push(telemetry);
  const states = () => onConsentChange.mock.calls.map(([state]) => state);
  return { telemetry, answer, source, writer, log, states };
}

const granted = () => sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });

describe('the consent check at the start of an identify', () => {
  it('more than a second after the last check: the identify reads first, the denial another tab stored reaches the connector, and the identity does not', () => {
    const answer = granted();
    const a = client(answer);
    const b = client(answer);
    a.telemetry.start();
    b.telemetry.start();
    // A hidden page whose one-second backup check the browser has throttled: no read runs here.
    vi.clearAllTimers();
    b.telemetry.setConsent('denied');
    settle();
    expect(answer.stored().state).toBe('denied');
    expect(answer.stored().revocation).not.toBe('r0');
    expect(b.states().at(-1)).toBe('denied');
    // A has applied nothing since its read at start.
    expect(a.states()).toEqual(['granted']);
    vi.advanceTimersByTime(1500);
    // The application identifies its user on a path that does not wait for the backup check.
    a.telemetry.identify('user-1');
    settle();
    expect(a.log).not.toContain('id:user-1');
    expect(a.states().at(-1)).toBe('denied');
  });

  it('900 ms after the last check: no read and the identity is passed at once, as the one-second allowance says', () => {
    const answer = granted();
    const a = client(answer);
    const b = client(answer);
    a.telemetry.start();
    b.telemetry.start();
    vi.clearAllTimers();
    b.telemetry.setConsent('denied');
    settle();
    a.source.mockClear();
    vi.advanceTimersByTime(900);
    a.telemetry.identify('user-1');
    settle();
    expect(a.source).not.toHaveBeenCalled();
    expect(a.log).toContain('id:user-1');
  });

  it('more than a second after the last check with no other change: one read and the identity is passed', () => {
    const answer = granted();
    const a = client(answer);
    const b = client(answer);
    a.telemetry.start();
    b.telemetry.start();
    vi.clearAllTimers();
    a.source.mockClear();
    vi.advanceTimersByTime(1500);
    a.telemetry.identify('user-1');
    settle();
    expect(a.source).toHaveBeenCalledTimes(1);
    expect(a.log).toContain('id:user-1');
    expect(a.states().at(-1)).toBe('granted');
  });

  it('a denial the identify reads as denied drops every later identity of the page', () => {
    const answer = granted();
    const a = client(answer);
    const b = client(answer);
    a.telemetry.start();
    b.telemetry.start();
    vi.clearAllTimers();
    b.telemetry.setConsent('denied');
    settle();
    vi.advanceTimersByTime(1500);
    a.telemetry.identify('user-1');
    settle();
    vi.advanceTimersByTime(1500);
    a.telemetry.identify('user-2');
    settle();
    // Neither user reaches the connector. The identify of a different user counts as a reset, whose
    // cleared identity is passed in every consent state and carries no identifier.
    expect(a.log).not.toContain('id:user-1');
    expect(a.log).not.toContain('id:user-2');
    expect(a.log.filter((line) => line.startsWith('id:'))).toEqual(['id:undefined']);
  });
});
