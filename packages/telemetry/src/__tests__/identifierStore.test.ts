// Verifies the identifier store module on its own, through its internal accessor:
// cpt-frontx-telemetry-algo-identifier-storage-start, -consent-state, -markers, -settle, -accept,
// -switch-to-storage, -switch-to-memory, -missed-denial, -pause, -end-pause, -device-identifier,
// -session-read, -session-refresh, -write, -identity-reset, -destroy,
// cpt-frontx-telemetry-state-identifier-storage-mode, -pause and -reset
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIdentifierStore, type ConsentCall, type IdentifierMarkers } from '../managers/identifierStore';
import type { TelemetryConsentState } from '../connectors/types';
import { normalizeOptions } from '../utils/utils';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn, storedMarkers, storedSession } from './helpers/storageStandIn';
import * as gaps from './helpers/gapClient';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const MINUTE = 60_000;
const config = normalizeOptions({ appName: 'app', appVersion: '1' });
// The markers the client gives as current in most tests, and the record of them in browser storage.
const M: IdentifierMarkers = { revocation: 'r0', reset: 'x0' };
const RECORDED = storedMarkers('r0', 'x0');

const OWN: ConsentCall = { origin: 'own', denial: false, fromGranted: false };
const OWN_DENIAL: ConsentCall = { origin: 'own', denial: true, fromGranted: false };
const READ_DENIAL: ConsentCall = { origin: 'read', denial: true, fromGranted: false };

function setup(initial: Record<string, string> = {}, followsConsent = true) {
  const stand = storageStandIn(initial);
  vi.stubGlobal('localStorage', stand.storage);
  const logger = { logError: vi.fn() };
  const store = createIdentifierStore({ config, logger, followsConsent });
  const session = () => JSON.parse(stand.data.get(SESSION_KEY) ?? 'null') as { id: string } | null;
  const recorded = () => JSON.parse(stand.data.get(MARKERS_KEY) ?? 'null') as IdentifierMarkers | null;
  // The baseline the client gives at the read at start, then the start pass.
  const begin = (state: TelemetryConsentState, markers: IdentifierMarkers = M, answer: TelemetryConsentState = state) => {
    store.markers(markers, false);
    store.start(state, answer);
  };
  return { ...stand, logger, store, session, recorded, begin };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('mode', () => {
  it.each<[TelemetryConsentState, string]>([
    ['granted', 'storage'],
    ['unknown', 'memory'],
    ['denied', 'memory'],
  ])('starts %s in %s', (state, mode) => {
    const { store, begin } = setup();
    begin(state);
    expect(store.internals().mode).toBe(mode);
  });

  it('reads, writes and removes nothing before start', () => {
    const { store, calls } = setup({ [DEVICE_KEY]: 'old-device' });
    store.markers(M, false);
    store.consentState('granted', OWN);
    store.consentState('denied', OWN_DENIAL);
    store.resetIdentity('own');
    store.refreshSession();
    store.getSession();
    store.getDeviceId();
    store.settle(M);
    expect(calls).toEqual([]);
    expect(store.internals().mode).toBe('not-started');
    // A refresh before start makes a session in memory, as in a client that started paused.
    expect(store.internals().session).toBeDefined();
  });

  it('follows every change after start', () => {
    const { store, begin } = setup();
    begin('unknown');
    const seen: string[] = [];
    const states = ['granted', 'granted', 'denied', 'denied', 'granted', 'unknown', 'unknown', 'denied', 'unknown', 'granted'] as const;
    for (const state of states) {
      store.consentState(state);
      seen.push(store.internals().mode);
    }
    expect(seen).toEqual(states.map((state) => (state === 'granted' ? 'storage' : 'memory')));
  });

  it('is closed for good after destroy, from any state', () => {
    for (const state of [undefined, 'granted', 'unknown'] as const) {
      const { store, calls, begin } = setup({ [DEVICE_KEY]: 'old-device' });
      if (state) {
        begin(state);
      }
      store.destroy();
      const before = calls.length;
      store.start('granted', 'granted');
      store.consentState('denied', READ_DENIAL);
      store.resetIdentity('own');
      store.resetIdentity('found');
      store.markers({ revocation: 'r9' }, false);
      store.settle(M);
      store.missedDenial();
      store.refreshSession();
      store.getSession();
      expect(store.internals().mode).toBe('closed');
      expect(calls.length).toBe(before);
    }
  });

  it('gives the held session from memory once closed', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.refreshSession();
    const held = store.getSession();
    store.destroy();
    data.delete(SESSION_KEY);
    expect(store.getSession()).toEqual(held);
  });
});

describe('start in memory', () => {
  it('removes the three keys unread and makes a device identifier, with no session', () => {
    const { store, calls, data, begin } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0),
      [MARKERS_KEY]: RECORDED,
    });
    begin('unknown');
    expect(data.size).toBe(0);
    expect(calls.every((call) => call.op === 'remove')).toBe(true);
    expect(store.internals().deviceId).toBeTruthy();
    expect(store.internals().deviceId).not.toBe('old-device');
    expect(store.getSession()).toBeUndefined();
  });

  it('applies the inactivity rule to the in-memory session', () => {
    const { store, data, begin } = setup();
    begin('denied');
    store.refreshSession();
    const first = store.getSession();
    vi.advanceTimersByTime(10 * MINUTE);
    store.refreshSession();
    expect(store.getSession()?.id).toBe(first?.id);
    vi.advanceTimersByTime(config.sessionDuration);
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()?.id).not.toBe(first?.id);
    expect(data.size).toBe(0);
  });
});

describe('switch to browser storage', () => {
  it('takes over a stored device identifier and a valid stored session recorded with the current markers', () => {
    const { store, calls, begin } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0 - MINUTE),
      [MARKERS_KEY]: RECORDED,
    });
    begin('granted');
    expect(store.getDeviceId()).toBe('old-device');
    expect(store.internals().session?.id).toBe('old-session');
    expect(calls.some((call) => call.op === 'set')).toBe(false);
  });

  it('keeps the stored device identifier when the stored session has expired', () => {
    const { store } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0 - 2 * config.sessionDuration),
      [MARKERS_KEY]: RECORDED,
    });
    store.markers(M, false);
    store.start('granted', 'granted');
    expect(store.getDeviceId()).toBe('old-device');
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()?.id).not.toBe('old-session');
  });

  it('writes the held pair with the current markers where browser storage has none', () => {
    const { store, data, session, recorded, begin } = setup();
    begin('unknown');
    store.refreshSession();
    const device = store.getDeviceId();
    const held = store.getSession();
    store.consentState('granted');
    expect(data.get(DEVICE_KEY)).toBe(device);
    expect(session()?.id).toBe(held?.id);
    expect(recorded()).toEqual(M);
  });

  it('writes the markers after the session key and the device key in every write', () => {
    const { store, calls, begin } = setup();
    begin('unknown');
    store.refreshSession();
    calls.length = 0;
    store.consentState('granted');
    store.refreshSession();
    store.markers({ reset: 'x1' }, false);
    store.resetIdentity('found');
    store.consentState('granted', OWN);
    store.settle(M);
    const sets = calls.filter((call) => call.op === 'set').map((call) => call.key);
    // Each write ends with the markers key, and the markers key never comes before a pair key of its write.
    const writes = sets.join(',').split(MARKERS_KEY).filter((part) => part !== '');
    expect(sets[sets.length - 1]).toBe(MARKERS_KEY);
    expect(writes.length).toBe(sets.filter((key) => key === MARKERS_KEY).length);
    for (const part of writes) {
      expect(part.split(',').filter(Boolean).every((key) => key === SESSION_KEY || key === DEVICE_KEY)).toBe(true);
    }
  });

  it('stays in browser storage with the held pair when the writes throw, and writes no markers', () => {
    const { store, data, fail, logger, begin } = setup();
    begin('unknown');
    store.refreshSession();
    const device = store.getDeviceId();
    const held = store.getSession();
    fail.set = true;
    store.consentState('granted');
    expect(store.internals().mode).toBe('storage');
    expect(data.size).toBe(0);
    expect(store.getDeviceId()).toBe(device);
    expect(store.getSession()?.id).toBe(held?.id);
    // The session write and the device write.
    expect(logger.logError).toHaveBeenCalledTimes(2);
    expect(store.internals()).toMatchObject({ sessionWriteFailed: true, deviceStillToWrite: true });
  });

  it('takes over a pair stored from outside with the current markers while in memory', () => {
    const { store, data, begin } = setup();
    begin('unknown');
    data.set(DEVICE_KEY, 'outside-device');
    data.set(SESSION_KEY, storedSession('outside-session', T0));
    data.set(MARKERS_KEY, RECORDED);
    store.consentState('granted');
    expect(store.getDeviceId()).toBe('outside-device');
    expect(store.getSession()?.id).toBe('outside-session');
    expect(data.get(DEVICE_KEY)).toBe('outside-device');
  });

  it('logs each read that throws during the switch and goes on with its own values', () => {
    const { store, fail, logger, data, begin } = setup({ [DEVICE_KEY]: 'old-device', [MARKERS_KEY]: RECORDED });
    fail.get = true;
    begin('granted');
    // One log for each of the three reads; the markers read that threw counts as differing markers.
    expect(logger.logError).toHaveBeenCalledTimes(3);
    expect(store.getDeviceId()).not.toBe('old-device');
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
  });

  it('keeps a stored device identifier when the stored session record is not JSON', () => {
    const { store, logger, data, begin } = setup({ [DEVICE_KEY]: 'old-device', [SESSION_KEY]: '{not json', [MARKERS_KEY]: RECORDED });
    begin('granted');
    expect(store.getDeviceId()).toBe('old-device');
    expect(data.get(DEVICE_KEY)).toBe('old-device');
    expect(logger.logError).not.toHaveBeenCalled();
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()).toBeDefined();
    expect(JSON.parse(data.get(SESSION_KEY) ?? '{}').id).toBe(store.getSession()?.id);
  });

  it('removes a valid stale session before the markers on a pair whose markers differ, and stamps neither', () => {
    const { store, data, calls, begin } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0 - MINUTE),
      [MARKERS_KEY]: storedMarkers('r-earlier', 'x0'),
    });
    begin('granted');
    expect(store.getDeviceId()).not.toBe('old-device');
    expect(store.getSession()).toBeUndefined();
    const removal = calls.findIndex((call) => call.op === 'remove' && call.key === SESSION_KEY);
    const markersWrite = calls.findIndex((call) => call.op === 'set' && call.key === MARKERS_KEY);
    expect(removal).toBeGreaterThanOrEqual(0);
    expect(markersWrite).toBeGreaterThan(removal);
    expect(data.has(SESSION_KEY)).toBe(false);
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    store.refreshSession();
    expect(store.getSession()?.id).not.toBe('old-session');
  });
});

describe('the marker rule', () => {
  const pair = { [DEVICE_KEY]: 'stored-device', [SESSION_KEY]: storedSession('stored-session', T0 - MINUTE) };

  it('accepts a pair recorded with the current markers at start, at a grant and on a record', () => {
    const atStart = setup({ ...pair, [MARKERS_KEY]: RECORDED });
    atStart.begin('granted');
    expect(atStart.store.getDeviceId()).toBe('stored-device');
    expect(atStart.store.getSession()?.id).toBe('stored-session');

    const atGrant = setup();
    atGrant.begin('unknown');
    Object.entries({ ...pair, [MARKERS_KEY]: RECORDED }).forEach(([key, value]) => atGrant.data.set(key, value));
    atGrant.store.consentState('granted');
    expect(atGrant.store.getDeviceId()).toBe('stored-device');

    const onRecord = setup();
    onRecord.begin('granted');
    onRecord.store.refreshSession();
    onRecord.data.set(SESSION_KEY, storedSession('outside-session', T0));
    expect(onRecord.store.getSession()?.id).toBe('outside-session');
  });

  it.each<[string, Record<string, string>, boolean]>([
    ['a revocation marker that differs', { [MARKERS_KEY]: storedMarkers('r-other', 'x0') }, false],
    ['a reset marker that differs', { [MARKERS_KEY]: storedMarkers('r0', 'x-other') }, false],
    ['a markers value that cannot be parsed', { [MARKERS_KEY]: '{not json' }, false],
    ['a markers value with one marker', { [MARKERS_KEY]: JSON.stringify({ revocation: 'r0' }) }, false],
    ['a markers read that throws', { [MARKERS_KEY]: RECORDED }, true],
  ])('counts a pair with %s as absent and writes the held pair with the current markers', (_name, markers, readThrows) => {
    const h = setup({ ...pair, ...markers });
    if (readThrows) {
      h.failKeys.get.add(MARKERS_KEY);
    }
    // Empty current markers with a stored grant would allow adoption: none of these is adopted.
    h.begin('granted', { revocation: '', reset: '' });
    expect(h.store.getDeviceId()).not.toBe('stored-device');
    expect(h.store.getSession()).toBeUndefined();
    h.store.refreshSession();
    expect(h.store.getSession()?.id).not.toBe('stored-session');
    expect(h.data.get(DEVICE_KEY)).toBe(h.store.getDeviceId());
    expect(h.session()?.id).toBe(h.store.getSession()?.id);
    h.failKeys.get.clear();
    expect(h.recorded()).toEqual({ revocation: '', reset: '' });
  });

  it('counts a pair written on a record with differing markers as absent and writes the held pair over it', () => {
    const { store, data, session, recorded, begin } = setup();
    begin('granted');
    store.refreshSession();
    const held = store.getSession();
    data.set(SESSION_KEY, storedSession('other-session', T0));
    data.set(DEVICE_KEY, 'other-device');
    data.set(MARKERS_KEY, storedMarkers('r-other', 'x0'));
    expect(store.getSession()?.id).toBe(held?.id);
    store.refreshSession();
    expect(session()?.id).toBe(held?.id);
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(recorded()).toEqual(M);
  });

  it('tells nothing stored from an absent pair: nothing stored writes no device on a refresh', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.refreshSession();
    data.clear();
    store.refreshSession();
    // A refresh over nothing stored writes the session and the markers; the device key stays empty.
    expect(data.has(SESSION_KEY)).toBe(true);
    expect(data.has(MARKERS_KEY)).toBe(true);
    expect(data.has(DEVICE_KEY)).toBe(false);
  });

  it('takes the markers it is given as current, one or both, and never reads the consent source', () => {
    const { store, begin } = setup();
    begin('granted');
    store.markers({ reset: 'x1' }, false);
    expect(store.internals().markers).toEqual({ revocation: 'r0', reset: 'x1' });
    store.markers({ revocation: 'r1' }, false);
    expect(store.internals().markers).toEqual({ revocation: 'r1', reset: 'x1' });
  });

  it('writes nothing to browser storage before the client gave any markers', () => {
    const { store, calls } = setup();
    store.start('granted', 'granted');
    store.refreshSession();
    expect(calls.filter((call) => call.op === 'set')).toEqual([]);
  });
});

describe('adoption of a pair from an earlier version', () => {
  const earlier = { [DEVICE_KEY]: 'earlier-device', [SESSION_KEY]: storedSession('earlier-session', T0 - MINUTE) };
  const EMPTY = { revocation: '', reset: '' };

  it('adopts it at a start under a stored grant with both markers empty, and records the markers beside it', () => {
    const { store, recorded, data, begin } = setup(earlier);
    begin('granted', EMPTY, 'granted');
    expect(store.getDeviceId()).toBe('earlier-device');
    expect(store.getSession()?.id).toBe('earlier-session');
    expect(recorded()).toEqual(EMPTY);
    expect(data.get(DEVICE_KEY)).toBe('earlier-device');
  });

  it.each<[string, IdentifierMarkers, TelemetryConsentState]>([
    ['a non-empty revocation marker', { revocation: 'r1', reset: '' }, 'granted'],
    ['a non-empty reset marker', { revocation: '', reset: 'x1' }, 'granted'],
    ['an answer that counts as granted only through unsetCountsAsGranted', EMPTY, 'unknown'],
  ])('does not adopt it with %s', (_name, markers, answer) => {
    const { store, begin } = setup(earlier);
    begin('granted', markers, answer);
    expect(store.getDeviceId()).not.toBe('earlier-device');
    expect(store.getSession()).toBeUndefined();
  });

  it('does not adopt it after start', () => {
    const { store, data, begin } = setup();
    begin('unknown', EMPTY, 'unknown');
    Object.entries(earlier).forEach(([key, value]) => data.set(key, value));
    store.consentState('granted');
    expect(store.getDeviceId()).not.toBe('earlier-device');
    expect(store.getSession()?.id).not.toBe('earlier-session');
  });

  it('does not adopt one written after a start under a stored grant with both markers empty', () => {
    const { store, data, session, recorded, begin } = setup();
    begin('granted', EMPTY, 'granted');
    store.refreshSession();
    const held = { device: store.getDeviceId(), session: store.getSession()?.id };
    data.clear();
    Object.entries(earlier).forEach(([key, value]) => data.set(key, value));
    expect(store.getSession()?.id).toBe(held.session);
    store.refreshSession();
    expect({ device: data.get(DEVICE_KEY), session: session()?.id }).toEqual(held);
    expect(recorded()).toEqual(EMPTY);
  });

  it('does not adopt it in an unsettled store, and the stored pair is removed for a reset called before start', () => {
    const { store, data } = setup(earlier);
    store.resetIdentity('own');
    store.markers(EMPTY, true);
    store.start('granted', 'granted');
    expect(store.getDeviceId()).not.toBe('earlier-device');
    expect(data.size).toBe(0);
  });

  it('adopts it at the end of a pause a store started in, with the markers read', () => {
    const { store, recorded } = setup(earlier);
    store.pause();
    store.endPause('granted', { answer: 'granted', markers: EMPTY });
    expect(store.getDeviceId()).toBe('earlier-device');
    expect(recorded()).toEqual(EMPTY);
  });
});

describe('switch to memory', () => {
  it('removes the three keys on a read and keeps the held pair', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.refreshSession();
    const device = store.getDeviceId();
    const held = store.getSession();
    store.consentState('unknown');
    expect(data.size).toBe(0);
    expect(store.getDeviceId()).toBe(device);
    expect(store.getSession()?.id).toBe(held?.id);
  });

  it('removes them at once on an own change from granted to unknown, and keeps the held pair', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.refreshSession();
    const held = { device: store.getDeviceId(), session: store.getSession()?.id };
    store.consentState('unknown', { origin: 'own', denial: false, fromGranted: true });
    expect(data.size).toBe(0);
    expect({ device: store.getDeviceId(), session: store.getSession()?.id }).toEqual(held);
    expect(store.internals().unsettled).toBe(true);
  });

  it('removes them again on every state read that is not granted and every reset; an own state set again removes nothing', () => {
    const { store, data, begin } = setup();
    begin('unknown');
    const refill = () => {
      data.set(DEVICE_KEY, 'outside-device');
      data.set(SESSION_KEY, storedSession('outside-session', Date.now()));
      data.set(MARKERS_KEY, RECORDED);
    };
    refill();
    store.consentState('unknown', OWN);
    expect(data.size).toBe(3);
    store.consentState('unknown');
    expect(data.size).toBe(0);
    refill();
    store.consentState('denied', OWN_DENIAL);
    expect(data.size).toBe(0);
    refill();
    store.consentState('denied', OWN);
    expect(data.size).toBe(3);
    store.consentState('denied');
    expect(data.size).toBe(0);
    refill();
    store.resetIdentity('own');
    expect(data.size).toBe(0);
    refill();
    store.resetIdentity('found');
    expect(data.size).toBe(0);
  });

  it('logs each removal that throws and still goes to memory', () => {
    const { store, fail, logger, begin } = setup();
    begin('granted');
    fail.remove = true;
    store.consentState('denied', READ_DENIAL);
    expect(store.internals().mode).toBe('memory');
    expect(logger.logError).toHaveBeenCalledTimes(3);
  });
});

describe('a new pair on every denial and reset', () => {
  it('makes a new pair on a denial the gate names, and keeps the pair on a state read or set again', () => {
    const { store, begin } = setup();
    begin('granted');
    store.refreshSession();
    const pair = () => ({ device: store.getDeviceId(), session: store.getSession()?.id });
    const before = pair();
    store.consentState('denied', READ_DENIAL);
    store.refreshSession();
    const afterDenial = pair();
    expect(afterDenial.device).not.toBe(before.device);
    expect(afterDenial.session).not.toBe(before.session);
    store.consentState('denied');
    store.consentState('denied', OWN);
    expect(pair()).toEqual(afterDenial);
  });

  it('a missed denial makes a new pair and removes nothing stored', () => {
    const { store, data, calls, begin } = setup();
    begin('granted');
    store.refreshSession();
    const before = { ...store.internals() };
    const stored = { device: data.get(DEVICE_KEY), session: data.get(SESSION_KEY), markers: data.get(MARKERS_KEY) };
    calls.length = 0;
    store.markers({ revocation: 'r1' }, false);
    store.missedDenial();
    const after = store.internals();
    expect(after.mode).toBe('memory');
    expect(after.deviceId).not.toBe(before.deviceId);
    expect(after.session).toBeUndefined();
    expect(after.unsettled).toBe(false);
    expect(calls.filter((call) => call.op === 'remove')).toEqual([]);
    expect({ device: data.get(DEVICE_KEY), session: data.get(SESSION_KEY), markers: data.get(MARKERS_KEY) }).toEqual(stored);
    // The state read next sets the mode: granted counts the pair with the earlier marker as absent.
    store.consentState('granted');
    expect(store.getDeviceId()).toBe(after.deviceId);
    expect(data.get(DEVICE_KEY)).toBe(after.deviceId);
    expect(JSON.parse(data.get(MARKERS_KEY) ?? '{}')).toEqual({ revocation: 'r1', reset: 'x0' });
  });

  it('a missed denial does nothing before start, after destroy, or in a store that does not follow consent', () => {
    const early = setup();
    early.store.missedDenial();
    expect(early.store.internals().mode).toBe('not-started');
    const closed = setup();
    closed.begin('granted');
    closed.store.destroy();
    closed.store.missedDenial();
    expect(closed.store.internals().mode).toBe('closed');
    const shipped = setup({}, false);
    shipped.store.missedDenial();
    expect(shipped.store.internals().mode).toBe('not-started');
  });
});

describe('the unsettled store', () => {
  it('accepts no stored pair and writes nothing from an own change until it settles, then writes its pair', () => {
    const { store, data, calls, recorded, begin } = setup();
    begin('unknown');
    store.refreshSession();
    const held = { device: store.getDeviceId(), session: store.getSession()?.id };
    store.consentState('granted', OWN);
    expect(store.internals()).toMatchObject({ mode: 'storage', unsettled: true, resetMarker: 'unsettled' });
    // Another tab writes a pair under the current markers: not taken up while unsettled.
    data.set(DEVICE_KEY, 'other-device');
    data.set(SESSION_KEY, storedSession('other-session', T0));
    data.set(MARKERS_KEY, RECORDED);
    calls.length = 0;
    expect(store.getSession()?.id).toBe(held.session);
    store.refreshSession();
    expect(store.getSession()?.id).toBe(held.session);
    expect(calls).toEqual([]);
    store.settle({ revocation: 'r0', reset: 'x0' });
    expect(store.internals()).toMatchObject({ unsettled: false, resetMarker: 'applied' });
    expect(data.get(DEVICE_KEY)).toBe(held.device);
    expect(JSON.parse(data.get(SESSION_KEY) ?? '{}').id).toBe(held.session);
    expect(recorded()).toEqual(M);
  });

  it('removes at once while unsettled, and stays unsettled while an own change is outstanding', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.refreshSession();
    store.consentState('denied', { origin: 'own', denial: true, fromGranted: true });
    expect(data.size).toBe(0);
    store.markers({ revocation: 'r1', reset: 'x0' }, true);
    expect(store.internals().unsettled).toBe(true);
    store.consentState('granted', OWN);
    store.markers({ revocation: 'r1', reset: 'x0' }, true);
    expect(data.size).toBe(0);
    store.settle({ revocation: 'r1', reset: 'x0' });
    expect(store.internals().unsettled).toBe(false);
    expect(JSON.parse(data.get(MARKERS_KEY) ?? '{}')).toEqual({ revocation: 'r1', reset: 'x0' });
  });

  it('settles when the client gives markers with no own change left, as after a discarded change', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.consentState('denied', { origin: 'own', denial: true, fromGranted: true });
    store.consentState('granted', OWN);
    store.markers({ revocation: 'r-other', reset: 'x0' }, false);
    expect(store.internals().unsettled).toBe(false);
    expect(JSON.parse(data.get(MARKERS_KEY) ?? '{}')).toEqual({ revocation: 'r-other', reset: 'x0' });
  });

  // The one marker given just before a found reset or denial makes its new pair settles nothing:
  // a settle there would write the pair from before it under the new marker, and a missed denial's
  // switch back to browser storage would then take that pair up again.
  it('one marker given ahead of a found denial does not settle it; both markers after the new pair do', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.refreshSession();
    const before = { device: store.getDeviceId(), session: store.getSession()?.id };
    store.consentState('unknown', { origin: 'own', denial: false, fromGranted: false });
    store.consentState('granted', OWN);
    store.markers({ revocation: 'r1' }, false);
    expect(store.internals().unsettled).toBe(true);
    expect(data.get(MARKERS_KEY)).toBe(RECORDED);
    store.missedDenial();
    store.markers({ revocation: 'r1', reset: 'x0' }, false);
    store.consentState('granted');
    expect(store.internals().unsettled).toBe(false);
    expect(store.getDeviceId()).not.toBe(before.device);
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(JSON.parse(data.get(MARKERS_KEY) ?? '{}')).toEqual({ revocation: 'r1', reset: 'x0' });
  });

  it('a found reset and a missed denial do not make it unsettled', () => {
    const { store, begin } = setup();
    begin('granted');
    store.markers({ reset: 'x1' }, false);
    store.resetIdentity('found');
    expect(store.internals().unsettled).toBe(false);
    store.markers({ revocation: 'r1' }, false);
    store.missedDenial();
    expect(store.internals().unsettled).toBe(false);
  });

  it('a found reset while unsettled makes a new pair and stays unsettled', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.consentState('granted', OWN);
    const before = store.getDeviceId();
    store.markers({ reset: 'x1' }, true);
    store.resetIdentity('found');
    expect(store.getDeviceId()).not.toBe(before);
    expect(store.internals().unsettled).toBe(true);
    // Nothing written: browser storage still holds what the start wrote.
    expect(data.get(MARKERS_KEY)).toBe(RECORDED);
    expect(data.get(DEVICE_KEY)).toBe(before);
  });

  it('an own change before start leaves a store that started paused unsettled at its start', () => {
    const { store, data } = setup({ [DEVICE_KEY]: 'stored-device', [MARKERS_KEY]: RECORDED });
    store.pause();
    store.consentState('denied', OWN_DENIAL);
    expect(store.internals().unsettled).toBe(true);
    store.endPause('granted', { answer: 'granted', markers: M });
    expect(store.getDeviceId()).not.toBe('stored-device');
    expect(data.get(DEVICE_KEY)).toBe('stored-device');
  });

  it('a settle before start leaves the start settled', () => {
    const { store } = setup();
    store.resetIdentity('own');
    store.settle({ revocation: 'r0', reset: 'x1' });
    expect(store.internals().resetMarker).toBe('pending');
    store.start('granted', 'granted');
    expect(store.internals()).toMatchObject({ unsettled: false, resetMarker: 'applied' });
  });
});

describe('device identifier', () => {
  it('is read from browser storage only at start and on a switch', () => {
    const { store, calls, data, begin } = setup({ [DEVICE_KEY]: 'old-device', [MARKERS_KEY]: RECORDED });
    const deviceReads = () => calls.filter((c) => c.op === 'get' && c.key === DEVICE_KEY).length;
    begin('granted');
    expect(deviceReads()).toBe(1);
    for (let i = 0; i < 20; i += 1) {
      store.getDeviceId();
      store.getSession();
      store.refreshSession();
    }
    expect(deviceReads()).toBe(1);
    data.set(DEVICE_KEY, 'outside-device');
    expect(store.getDeviceId()).toBe('old-device');
    store.consentState('unknown');
    store.consentState('granted');
    expect(deviceReads()).toBe(2);
  });

  it('is written again with the next session write after a failed write', () => {
    const { store, data, fail, begin } = setup();
    begin('unknown');
    fail.set = true;
    store.consentState('granted');
    expect(data.has(DEVICE_KEY)).toBe(false);
    fail.set = false;
    store.refreshSession();
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(store.internals().deviceStillToWrite).toBe(false);
  });

  it('is made and held in memory before start, and the start can replace it', () => {
    const { store, calls, begin } = setup();
    const early = store.getDeviceId();
    expect(early).toBeTruthy();
    expect(store.getDeviceId()).toBe(early);
    expect(calls).toEqual([]);
    begin('unknown');
    expect(store.getDeviceId()).not.toBe(early);
  });
});

describe('session in browser storage', () => {
  it('reads the stored session and the markers on every read, so clients under the same markers share one', () => {
    const { store, data, calls, begin } = setup();
    begin('granted');
    store.refreshSession();
    data.set(SESSION_KEY, storedSession('outside-session', Date.now()));
    calls.length = 0;
    expect(store.getSession()?.id).toBe('outside-session');
    expect(calls.map((call) => call.key)).toEqual([SESSION_KEY, MARKERS_KEY]);
    store.refreshSession();
    expect(store.getSession()?.id).toBe('outside-session');
  });

  it('makes a new session when the stored record is missing', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.refreshSession();
    const first = store.getSession();
    data.delete(SESSION_KEY);
    data.delete(MARKERS_KEY);
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()?.id).not.toBe(first?.id);
  });

  it('continues the held session while writes keep failing, and while only the markers write fails', () => {
    for (const failing of ['all', 'markers'] as const) {
      const { store, fail, failKeys, data, begin } = setup();
      begin('granted');
      if (failing === 'all') {
        fail.set = true;
      } else {
        failKeys.set.add(MARKERS_KEY);
      }
      store.refreshSession();
      const first = store.getSession();
      expect(first).toBeDefined();
      for (let i = 0; i < 5; i += 1) {
        vi.advanceTimersByTime(MINUTE);
        store.refreshSession();
        expect(store.getSession()?.id).toBe(first?.id);
      }
      expect(store.internals().sessionWriteFailed).toBe(true);
      fail.set = false;
      failKeys.set.clear();
      store.refreshSession();
      expect(store.internals().sessionWriteFailed).toBe(false);
      expect(JSON.parse(data.get(SESSION_KEY) ?? '{}').id).toBe(first?.id);
    }
  });

  it('falls back to the held session, without logging, when a read throws', () => {
    const { store, fail, logger, begin } = setup();
    begin('granted');
    store.refreshSession();
    const first = store.getSession();
    logger.logError.mockClear();
    fail.get = true;
    expect(store.getSession()?.id).toBe(first?.id);
    store.refreshSession();
    expect(store.getSession()?.id).toBe(first?.id);
    expect(logger.logError).not.toHaveBeenCalled();
  });

  // cpt-frontx-telemetry-dod-identifier-storage-storage-failure
  it('a refresh whose session read throws stores its own device identifier beside the markers it writes', () => {
    const { store, data, failKeys, session, recorded, begin } = setup();
    begin('granted');
    store.refreshSession();
    const before = store.getDeviceId();
    store.resetIdentity('own');
    store.settle({ revocation: 'r0', reset: 'x1' });
    const held = store.getSession();
    // A tab that has not applied the reset writes its pair back, with the earlier reset marker.
    data.set(SESSION_KEY, storedSession('lagging-session', T0));
    data.set(DEVICE_KEY, before);
    data.set(MARKERS_KEY, RECORDED);
    failKeys.get.add(SESSION_KEY);
    store.refreshSession();
    failKeys.get.clear();
    expect(session()?.id).toBe(held?.id);
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(data.get(DEVICE_KEY)).not.toBe(before);
    expect(recorded()).toEqual({ revocation: 'r0', reset: 'x1' });
  });
});

describe('the write and its failures', () => {
  // A stored pair whose markers differ and that holds a valid session: the write is over a stale session.
  const stale = {
    [DEVICE_KEY]: 'stale-device',
    [SESSION_KEY]: storedSession('stale-session', T0 - MINUTE),
    [MARKERS_KEY]: storedMarkers('r-earlier', 'x0'),
  };
  const staleBeside = (data: Map<string, string>) =>
    data.get(SESSION_KEY) !== undefined &&
    JSON.parse(data.get(SESSION_KEY) ?? '{}').id === 'stale-session' &&
    data.get(MARKERS_KEY) === RECORDED;

  it('the session write throws: the three keys are removed and the markers are not written', () => {
    const h = setup();
    h.begin('unknown');
    h.store.refreshSession();
    Object.entries(stale).forEach(([key, value]) => h.data.set(key, value));
    h.failKeys.set.add(SESSION_KEY);
    h.store.consentState('granted');
    expect(staleBeside(h.data)).toBe(false);
    expect(h.data.size).toBe(0);
    expect(h.store.internals()).toMatchObject({ mode: 'storage', sessionWriteFailed: true, deviceStillToWrite: true });
  });

  it('the stale-session removal throws: the three keys are removed and the markers are not written', () => {
    const h = setup(stale);
    h.failKeys.remove.add(SESSION_KEY);
    h.begin('granted');
    expect(staleBeside(h.data)).toBe(false);
    expect(h.data.get(MARKERS_KEY)).not.toBe(RECORDED);
    expect(h.store.internals()).toMatchObject({ sessionWriteFailed: true, deviceStillToWrite: true });
  });

  it('the device write throws: no markers are written', () => {
    const h = setup(stale);
    h.failKeys.set.add(DEVICE_KEY);
    h.begin('granted');
    expect(staleBeside(h.data)).toBe(false);
    expect(h.data.get(MARKERS_KEY)).toBe(stale[MARKERS_KEY]);
    expect(h.store.internals().deviceStillToWrite).toBe(true);
  });

  it('the markers write throws: it counts as a failed write', () => {
    const h = setup(stale);
    h.failKeys.set.add(MARKERS_KEY);
    h.begin('granted');
    expect(staleBeside(h.data)).toBe(false);
    expect(h.data.has(SESSION_KEY)).toBe(false);
    expect(h.store.internals().sessionWriteFailed).toBe(true);
  });

  it('the removal of the three keys after a failed session write throws: one log and memory for the page', () => {
    const h = setup();
    h.begin('unknown');
    h.store.refreshSession();
    Object.entries(stale).forEach(([key, value]) => h.data.set(key, value));
    h.failKeys.set.add(SESSION_KEY);
    h.fail.remove = true;
    h.logger.logError.mockClear();
    h.store.consentState('granted');
    // The failed session write is logged, and the removal that gave up once.
    expect(h.logger.logError).toHaveBeenCalledTimes(2);
    expect(h.store.internals()).toMatchObject({ mode: 'memory', givenUp: true });
    expect(h.data.get(MARKERS_KEY)).toBe(stale[MARKERS_KEY]);
    expect(staleBeside(h.data)).toBe(false);
    // Stays in memory for the page, also after a later grant.
    h.fail.remove = false;
    h.failKeys.set.clear();
    h.store.consentState('unknown');
    h.store.consentState('granted');
    expect(h.store.internals().mode).toBe('memory');
    h.store.refreshSession();
    expect(h.store.getSession()).toBeDefined();
    expect(h.data.size).toBe(0);
  });
});

describe('identity reset', () => {
  it('an own reset makes a new pair, removes the three keys and writes it only when it settles', () => {
    const { store, data, session, recorded, begin } = setup();
    begin('granted');
    store.refreshSession();
    const device = store.getDeviceId();
    const before = store.getSession();
    store.resetIdentity('own');
    expect(store.getDeviceId()).not.toBe(device);
    expect(store.getSession()?.id).not.toBe(before?.id);
    expect(data.size).toBe(0);
    store.refreshSession();
    expect(data.size).toBe(0);
    store.settle({ revocation: 'r0', reset: 'x1' });
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(session()?.id).toBe(store.getSession()?.id);
    expect(recorded()).toEqual({ revocation: 'r0', reset: 'x1' });
    expect(store.internals().resetMarker).toBe('applied');
  });

  // The reset marker follows the new pair, and the write waits for the handover of both markers
  // that ends the check, after the state read has been applied.
  it('a reset from another tab writes the new pair at the handover of both markers, with the reset marker read', () => {
    const { store, data, session, recorded, begin } = setup();
    begin('granted');
    store.refreshSession();
    const before = data.get(DEVICE_KEY);
    store.resetIdentity('found');
    store.markers({ reset: 'x1' }, false);
    expect(data.get(DEVICE_KEY)).toBe(before);
    expect(store.internals().resetWriteOwed).toBe(true);
    store.markers({ revocation: 'r0', reset: 'x1' }, false);
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(session()?.id).toBe(store.getSession()?.id);
    expect(recorded()).toEqual({ revocation: 'r0', reset: 'x1' });
  });

  it('makes a new pair in memory and leaves no key', () => {
    const { store, data, begin } = setup();
    begin('unknown');
    store.refreshSession();
    const device = store.getDeviceId();
    const before = store.getSession();
    store.resetIdentity('found');
    expect(store.getDeviceId()).not.toBe(device);
    expect(store.getSession()?.id).not.toBe(before?.id);
    expect(data.size).toBe(0);
  });

  it('removes the three keys when the write of a found reset fails and writes the pair with the next refresh', () => {
    const { store, data, fail, session, recorded, begin } = setup();
    begin('granted');
    store.refreshSession();
    fail.set = true;
    store.resetIdentity('found');
    store.markers({ reset: 'x1' }, false);
    store.markers({ revocation: 'r0', reset: 'x1' }, false);
    expect(data.size).toBe(0);
    const held = store.getSession();
    expect(held).toBeDefined();
    fail.set = false;
    store.refreshSession();
    expect(session()?.id).toBe(held?.id);
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(recorded()).toEqual({ revocation: 'r0', reset: 'x1' });
  });

  it('logs the removals that throw when the write of a found reset fails', () => {
    const { store, fail, logger, begin } = setup();
    begin('granted');
    store.refreshSession();
    logger.logError.mockClear();
    fail.set = true;
    fail.remove = true;
    store.resetIdentity('found');
    store.markers({ revocation: 'r0', reset: 'x1' }, false);
    // The session write, the device write, and the removal of each of the three keys.
    expect(logger.logError).toHaveBeenCalledTimes(5);
    expect(store.getSession()).toBeDefined();
  });

  it('called before start is applied at start, before anything is read', () => {
    const { store, calls, data } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0 - MINUTE),
      [MARKERS_KEY]: RECORDED,
    });
    store.resetIdentity('own');
    store.resetIdentity('own');
    expect(store.internals().resetMarker).toBe('pending');
    expect(calls).toEqual([]);
    store.markers(M, true);
    store.start('granted', 'granted');
    // The stored pair is removed unread; nothing is read and nothing written until the reset is stored.
    expect(calls.every((call) => call.op === 'remove')).toBe(true);
    expect(store.internals()).toMatchObject({ resetMarker: 'unsettled', mode: 'storage' });
    expect(store.getDeviceId()).not.toBe('old-device');
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()?.id).not.toBe('old-session');
    expect(data.size).toBe(0);
    store.settle({ revocation: 'r0', reset: 'x1' });
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
  });

  it('a second own reset moves nothing back: a pair recorded with the first reset marker counts as absent', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.resetIdentity('own');
    store.markers({ reset: 'x1' }, true);
    store.resetIdentity('own');
    store.settle({ revocation: 'r0', reset: 'x2' });
    store.consentState('unknown');
    data.set(DEVICE_KEY, 'first-reset-device');
    data.set(MARKERS_KEY, storedMarkers('r0', 'x1'));
    store.consentState('granted');
    expect(store.getDeviceId()).not.toBe('first-reset-device');
  });
});

describe('the store of a client without application connectors', () => {
  it('reads the device identifier once and keeps it', () => {
    const { store, calls, data } = setup({ [DEVICE_KEY]: 'old-device' }, false);
    expect(calls).toEqual([]);
    expect(store.getDeviceId()).toBe('old-device');
    data.set(DEVICE_KEY, 'outside-device');
    expect(store.getDeviceId()).toBe('old-device');
    expect(calls.filter((c) => c.op === 'get')).toHaveLength(1);
  });

  it('makes and writes a device identifier when none is stored', () => {
    const { store, data } = setup({}, false);
    const id = store.getDeviceId();
    expect(data.get(DEVICE_KEY)).toBe(id);
  });

  it('gives no session when the read throws, ignores gate calls and never touches the markers key', () => {
    const { store, fail, data, calls } = setup({ [DEVICE_KEY]: 'old-device' }, false);
    store.refreshSession();
    const first = store.getSession();
    expect(first).toBeDefined();
    const before = calls.length;
    store.markers(M, false);
    store.start('denied');
    store.consentState('denied', READ_DENIAL);
    store.resetIdentity('own');
    store.settle(M);
    store.destroy();
    expect(calls.length).toBe(before);
    expect(calls.some((call) => call.key === MARKERS_KEY)).toBe(false);
    expect(data.get(DEVICE_KEY)).toBe('old-device');
    expect(store.getSession()?.id).toBe(first?.id);
    fail.get = true;
    expect(store.getSession()).toBeUndefined();
  });
});

// The store's pause, which the consent gate's pause tells it: cpt-frontx-telemetry-dod-identifier-storage-pause
describe('the pause', () => {
  it('keeps its mode and values and reads, writes and removes nothing because of the failure', () => {
    const { store, calls, data, begin } = setup({ [DEVICE_KEY]: 'old-device', [SESSION_KEY]: storedSession('old', T0 - 1000), [MARKERS_KEY]: RECORDED });
    begin('granted');
    const device = store.getDeviceId();
    calls.length = 0;
    store.pause();
    store.refreshSession();
    store.getSession();
    store.consentState('granted');
    store.consentState('unknown');
    expect(calls).toEqual([]);
    expect(store.internals().mode).toBe('storage');
    expect(store.getDeviceId()).toBe(device);
    expect(data.get(DEVICE_KEY)).toBe('old-device');
  });

  it('applies a denial told to it during the pause: the three keys are removed at once', () => {
    const { store, data, begin } = setup({ [DEVICE_KEY]: 'old-device', [SESSION_KEY]: storedSession('old', T0 - 1000), [MARKERS_KEY]: RECORDED });
    begin('granted');
    store.pause();
    store.consentState('denied', { origin: 'own', denial: true, fromGranted: true });
    expect(store.internals().mode).toBe('memory');
    expect(data.size).toBe(0);
  });

  it('a reset during the pause removes at once, writes neither during nor at the end before the settle, and writes at the settle', () => {
    const { store, data, begin } = setup({ [DEVICE_KEY]: 'old-device', [MARKERS_KEY]: RECORDED });
    begin('granted');
    store.pause();
    store.resetIdentity('own');
    const replaced = store.getDeviceId();
    expect(data.size).toBe(0);
    store.endPause('granted', { answer: 'granted', markers: M });
    expect(data.size).toBe(0);
    store.settle({ revocation: 'r0', reset: 'x1' });
    expect(data.get(DEVICE_KEY)).toBe(replaced);
  });

  it('a settle during the pause owes its write to the end of the pause', () => {
    const { store, data, begin } = setup();
    begin('granted');
    store.consentState('granted', OWN);
    store.resetIdentity('own');
    store.pause();
    store.settle(M);
    expect(store.internals()).toMatchObject({ unsettled: false, writeOwed: true });
    expect(data.size).toBe(0);
    store.endPause('granted', { answer: 'granted', markers: M });
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(store.internals().writeOwed).toBe(false);
  });

  it('gives a store that never started its first mode at the end of the pause, with the markers read', () => {
    const granted = setup({ [DEVICE_KEY]: 'old-device', [MARKERS_KEY]: storedMarkers('r5', 'x5') });
    granted.store.pause();
    expect(granted.calls).toEqual([]);
    granted.store.endPause('granted', { answer: 'granted', markers: { revocation: 'r5', reset: 'x5' } });
    expect(granted.store.internals().mode).toBe('storage');
    expect(granted.store.getDeviceId()).toBe('old-device');

    const unknown = setup({ [DEVICE_KEY]: 'old-device', [MARKERS_KEY]: storedMarkers('r5', 'x5') });
    unknown.store.pause();
    unknown.store.endPause('unknown', { answer: 'unknown', markers: { revocation: 'r5', reset: 'x5' } });
    expect(unknown.store.internals().mode).toBe('memory');
    expect(unknown.data.size).toBe(0);
  });

  it('gives a started store the mode the effective state gives at the end of the pause', () => {
    const { store, begin } = setup();
    begin('granted');
    store.pause();
    store.endPause('unknown', { answer: 'unknown', markers: M });
    expect(store.internals().mode).toBe('memory');
    store.pause();
    store.endPause('granted', { answer: 'granted', markers: M });
    expect(store.internals().mode).toBe('storage');
  });

  it('does nothing in a store of a client without application connectors or after destroy', () => {
    const shipped = setup({}, false);
    shipped.store.pause();
    shipped.store.endPause('granted');
    expect(shipped.store.internals().mode).toBe('not-started');
    const { store, begin } = setup();
    begin('granted');
    store.destroy();
    store.pause();
    store.endPause('granted');
    expect(store.internals().mode).toBe('closed');
  });
});

// Each case passes on the code as it is and fails when the one behaviour it names is removed.
describe('behaviour that mutation testing found unguarded', () => {
  gaps.setup();

  it.each(['granted', 'unknown'] as const)('activity extends the session and keeps its start time (%s)', (state) => {
    const { identifiers } = gaps.store();
    const start = Date.now();
    identifiers.start(state);
    identifiers.refreshSession();
    const id = identifiers.getSession()?.id;
    for (let round = 0; round < 3; round += 1) {
      vi.advanceTimersByTime(20 * 60_000);
      identifiers.refreshSession();
    }
    expect(identifiers.getSession()).toEqual({ id, startTime: start, lastActivity: start + 60 * 60_000 });
  });

  it('a refresh continues the stored session, not the held one', () => {
    const { identifiers, data } = gaps.store();
    identifiers.start('granted');
    identifiers.refreshSession();
    data.set(SESSION_KEY, storedSession('other-tab', Date.now()));
    identifiers.refreshSession();
    expect((JSON.parse(data.get(SESSION_KEY) ?? '{}') as { id?: string }).id).toBe('other-tab');
  });
});
