// The client's consent answer at start: cpt-frontx-telemetry-dod-consent-source-start-read
// (the baseline and the time of the last check) and cpt-frontx-telemetry-dod-consent-source-missing
// (the lock at the read at start). The gate is a stand-in here; the clients' side is in
// consentSource.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConsentAnswer } from '../connectors/consentAnswer';
import type { ConsentChangeDeps } from '../connectors/consentGate';
import { pageTime } from '../utils/pageTime';
import { sharedAnswer } from './helpers/consentAnswer';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function build(answer = sharedAnswer(), isDestroyed = () => false) {
  const gate = {
    takeSourceState: vi.fn(),
    lock: vi.fn(),
    pause: vi.fn(),
    endPause: vi.fn(),
    isPaused: () => false,
    isClosing: () => false,
    effectiveState: () => 'unknown' as const,
    setConsent: vi.fn(),
    queuedOwnConsent: () => undefined,
    discardQueued: () => undefined,
    asOperation: (steps: () => void) => steps(),
    defer: () => false,
    settleHeldIdentity: vi.fn(),
    requestRelease: vi.fn(),
    accessor: { lockCause: () => undefined, closed: () => false, releaseState: () => 'idle' as const },
  };
  const deps = { marker: 'deps' } as unknown as ConsentChangeDeps;
  const consent = createConsentAnswer({
    source: answer.consentSource,
    writer: answer.consentWriter,
    logger: { logError: vi.fn() },
    inspector: { notice: vi.fn() },
    announce: vi.fn(),
    gate,
    gateDeps: () => deps,
    resetFound: vi.fn(),
    isDestroyed,
  });
  return { gate, deps, consent, answer };
}

describe('the read at start', () => {
  it('gives the gate the state, takes the markers as the baseline and notes the time', () => {
    const { gate, consent } = build(sharedAnswer({ state: 'granted', revocation: 'r1', reset: 'x1' }));
    expect(consent.appliedMarkers()).toBeUndefined();
    expect(consent.lastCheckTime()).toBeUndefined();
    vi.advanceTimersByTime(1234);
    expect(consent.readAtStart()).toBe('continue');
    expect(gate.takeSourceState).toHaveBeenCalledWith('granted');
    expect(gate.lock).not.toHaveBeenCalled();
    expect(consent.appliedMarkers()).toEqual({ revocation: 'r1', reset: 'x1' });
    expect(consent.lastCheckTime()).toBe(pageTime());
  });

  it('locks the gate for an incomplete snapshot, with no baseline and the time noted', () => {
    const answer = sharedAnswer();
    answer.failReads({ state: 'granted', reset: '' });
    const { gate, consent } = build(answer);
    expect(consent.readAtStart()).toBe('locked');
    expect(gate.lock).toHaveBeenCalledWith('incomplete-snapshot');
    expect(gate.takeSourceState).not.toHaveBeenCalled();
    expect(consent.appliedMarkers()).toBeUndefined();
    expect(consent.lastCheckTime()).toBe(pageTime());
  });

  it('pauses the gate for a failed read, with no baseline and the time noted', () => {
    const answer = sharedAnswer();
    answer.failReads('throw');
    const { gate, deps, consent } = build(answer);
    expect(consent.readAtStart()).toBe('continue');
    expect(gate.pause).toHaveBeenCalledWith(deps);
    expect(gate.takeSourceState).not.toHaveBeenCalled();
    expect(gate.lock).not.toHaveBeenCalled();
    expect(consent.appliedMarkers()).toBeUndefined();
    expect(consent.lastCheckTime()).toBe(pageTime());
  });

  it('applies nothing and notes no time when the client was destroyed while the source ran', () => {
    const { gate, consent } = build(sharedAnswer({ state: 'granted' }), () => true);
    expect(consent.readAtStart()).toBe('continue');
    expect(gate.takeSourceState).not.toHaveBeenCalled();
    expect(gate.lock).not.toHaveBeenCalled();
    expect(consent.appliedMarkers()).toBeUndefined();
    expect(consent.lastCheckTime()).toBeUndefined();
  });
});
