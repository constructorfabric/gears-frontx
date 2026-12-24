// Verifies the identifier store module on its own, through its internal accessor:
// cpt-frontx-telemetry-algo-identifier-storage-start, -consent-state, -switch-to-storage,
// -switch-to-memory, -device-identifier, -session-read, -session-refresh, -write,
// -identity-reset, -destroy, cpt-frontx-telemetry-state-identifier-storage-mode and
// cpt-frontx-telemetry-state-identifier-storage-reset
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createIdentifierStore } from '../managers/identifierStore';
import type { TelemetryConsentState } from '../connectors/types';
import { normalizeOptions } from '../utils/utils';
import { DEVICE_KEY, SESSION_KEY, storageStandIn, storedSession } from './helpers/storageStandIn';
import * as gaps from './helpers/gapClient';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const MINUTE = 60_000;
const config = normalizeOptions({ appName: 'app', appVersion: '1' });

function setup(initial: Record<string, string> = {}, followsConsent = true) {
  const stand = storageStandIn(initial);
  vi.stubGlobal('localStorage', stand.storage);
  const logger = { logError: vi.fn() };
  const store = createIdentifierStore({ config, logger, followsConsent });
  const session = () => JSON.parse(stand.data.get(SESSION_KEY) ?? 'null') as { id: string } | null;
  return { ...stand, logger, store, session };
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
    const { store } = setup();
    store.start(state);
    expect(store.internals().mode).toBe(mode);
  });

  it('reads, writes and removes nothing before start', () => {
    const { store, calls } = setup({ [DEVICE_KEY]: 'old-device' });
    store.consentState('granted');
    store.consentState('denied');
    store.resetIdentity();
    store.refreshSession();
    expect(calls).toEqual([]);
    expect(store.internals().mode).toBe('not-started');
    expect(store.internals().session).toBeUndefined();
  });

  it('follows every change after start', () => {
    const { store } = setup();
    store.start('unknown');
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
      const { store, calls } = setup({ [DEVICE_KEY]: 'old-device' });
      if (state) {
        store.start(state);
      }
      store.destroy();
      const before = calls.length;
      store.start('granted');
      store.consentState('denied');
      store.resetIdentity();
      store.refreshSession();
      store.getSession();
      expect(store.internals().mode).toBe('closed');
      expect(calls.length).toBe(before);
    }
  });

  it('gives the held session from memory once closed', () => {
    const { store, data } = setup();
    store.start('granted');
    store.refreshSession();
    const held = store.getSession();
    store.destroy();
    data.delete(SESSION_KEY);
    expect(store.getSession()).toEqual(held);
  });
});

describe('start in memory', () => {
  it('removes both keys unread and makes a device identifier, with no session', () => {
    const { store, calls, data } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0),
    });
    store.start('unknown');
    expect(data.size).toBe(0);
    expect(calls.every((call) => call.op === 'remove')).toBe(true);
    expect(store.internals().deviceId).toBeTruthy();
    expect(store.internals().deviceId).not.toBe('old-device');
    expect(store.getSession()).toBeUndefined();
  });

  it('applies the inactivity rule to the in-memory session', () => {
    const { store, data } = setup();
    store.start('denied');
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
  it('takes over a stored device identifier and a valid stored session', () => {
    const { store, calls } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0 - MINUTE),
    });
    store.start('granted');
    expect(store.getDeviceId()).toBe('old-device');
    expect(store.internals().session?.id).toBe('old-session');
    expect(calls.some((call) => call.op === 'set')).toBe(false);
  });

  it('keeps the stored device identifier when the stored session has expired', () => {
    const { store } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0 - 2 * config.sessionDuration),
    });
    store.start('granted');
    expect(store.getDeviceId()).toBe('old-device');
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()?.id).not.toBe('old-session');
  });

  it('writes the held pair where browser storage has none', () => {
    const { store, data, session } = setup();
    store.start('unknown');
    store.refreshSession();
    const device = store.getDeviceId();
    const held = store.getSession();
    store.consentState('granted');
    expect(data.get(DEVICE_KEY)).toBe(device);
    expect(session()?.id).toBe(held?.id);
  });

  it('stays in browser storage with the held pair when the writes throw', () => {
    const { store, data, fail, logger } = setup();
    store.start('unknown');
    store.refreshSession();
    const device = store.getDeviceId();
    const held = store.getSession();
    fail.set = true;
    store.consentState('granted');
    expect(store.internals().mode).toBe('storage');
    expect(data.size).toBe(0);
    expect(store.getDeviceId()).toBe(device);
    expect(store.getSession()?.id).toBe(held?.id);
    // The device write, the session write, and the device write tried again with the session.
    expect(logger.logError).toHaveBeenCalledTimes(3);
    expect(store.internals()).toMatchObject({ sessionWriteFailed: true, deviceStillToWrite: true });
  });

  it('takes over a device identifier stored from outside while in memory', () => {
    const { store, data } = setup();
    store.start('unknown');
    data.set(DEVICE_KEY, 'outside-device');
    store.consentState('granted');
    expect(store.getDeviceId()).toBe('outside-device');
    expect(data.get(DEVICE_KEY)).toBe('outside-device');
  });

  it('writes its own device identifier after a reset, not a stored one', () => {
    const { store, data } = setup();
    store.start('unknown');
    store.resetIdentity();
    const own = store.getDeviceId();
    data.set(DEVICE_KEY, 'outside-device');
    store.consentState('granted');
    expect(store.getDeviceId()).toBe(own);
    expect(data.get(DEVICE_KEY)).toBe(own);
  });

  it('logs a read that throws during the switch and goes on with its own values', () => {
    const { store, fail, logger, data } = setup({ [DEVICE_KEY]: 'old-device' });
    fail.get = true;
    store.start('granted');
    // One log for each of the two reads.
    expect(logger.logError).toHaveBeenCalledTimes(2);
    expect(store.getDeviceId()).not.toBe('old-device');
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
  });

  it('keeps a stored device identifier when the stored session record is not JSON', () => {
    const { store, logger, data } = setup({ [DEVICE_KEY]: 'old-device', [SESSION_KEY]: '{not json' });
    store.start('granted');
    expect(store.getDeviceId()).toBe('old-device');
    expect(data.get(DEVICE_KEY)).toBe('old-device');
    expect(logger.logError).not.toHaveBeenCalled();
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()).toBeDefined();
    expect(JSON.parse(data.get(SESSION_KEY) ?? '{}').id).toBe(store.getSession()?.id);
  });
});

describe('switch to memory', () => {
  it('removes both keys and keeps the held pair', () => {
    const { store, data } = setup();
    store.start('granted');
    store.refreshSession();
    const device = store.getDeviceId();
    const held = store.getSession();
    store.consentState('denied');
    expect(data.size).toBe(0);
    expect(store.getDeviceId()).toBe(device);
    expect(store.getSession()?.id).toBe(held?.id);
  });

  it('removes both keys again on every state that is not granted and on every reset', () => {
    const { store, data } = setup();
    store.start('unknown');
    const refill = () => {
      data.set(DEVICE_KEY, 'outside-device');
      data.set(SESSION_KEY, storedSession('outside-session', Date.now()));
    };
    refill();
    store.consentState('unknown');
    expect(data.size).toBe(0);
    refill();
    store.consentState('denied');
    expect(data.size).toBe(0);
    refill();
    store.resetIdentity();
    expect(data.size).toBe(0);
  });

  it('logs a removal that throws and still goes to memory', () => {
    const { store, fail, logger } = setup();
    store.start('granted');
    fail.remove = true;
    store.consentState('denied');
    expect(store.internals().mode).toBe('memory');
    expect(logger.logError).toHaveBeenCalledTimes(2);
  });
});

describe('device identifier', () => {
  it('is read from browser storage only at start and on a switch', () => {
    const { store, calls, data } = setup({ [DEVICE_KEY]: 'old-device' });
    const deviceReads = () => calls.filter((c) => c.op === 'get' && c.key === DEVICE_KEY).length;
    store.start('granted');
    expect(deviceReads()).toBe(1);
    for (let i = 0; i < 20; i += 1) {
      store.getDeviceId();
      store.getSession();
      store.refreshSession();
    }
    expect(deviceReads()).toBe(1);
    data.set(DEVICE_KEY, 'outside-device');
    expect(store.getDeviceId()).toBe('old-device');
    store.consentState('denied');
    store.consentState('granted');
    expect(deviceReads()).toBe(2);
  });

  it('is written again with the next session write after a failed write', () => {
    const { store, data, fail } = setup();
    store.start('unknown');
    fail.set = true;
    store.consentState('granted');
    expect(data.has(DEVICE_KEY)).toBe(false);
    fail.set = false;
    store.refreshSession();
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(store.internals().deviceStillToWrite).toBe(false);
  });
});

describe('session in browser storage', () => {
  it('reads the stored session on every read, so clients share one', () => {
    const { store, data } = setup();
    store.start('granted');
    store.refreshSession();
    data.set(SESSION_KEY, storedSession('outside-session', Date.now()));
    expect(store.getSession()?.id).toBe('outside-session');
    store.refreshSession();
    expect(store.getSession()?.id).toBe('outside-session');
  });

  it('makes a new session when the stored record is missing', () => {
    const { store, data } = setup();
    store.start('granted');
    store.refreshSession();
    const first = store.getSession();
    data.delete(SESSION_KEY);
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()?.id).not.toBe(first?.id);
  });

  it('never takes a stored session that started before the reset', () => {
    const { store, data, session } = setup();
    store.start('granted');
    store.refreshSession();
    vi.advanceTimersByTime(MINUTE);
    store.resetIdentity();
    const afterReset = store.getSession();
    data.set(SESSION_KEY, storedSession('before-reset', T0, Date.now()));
    expect(store.getSession()?.id).toBe(afterReset?.id);
    vi.advanceTimersByTime(MINUTE);
    store.refreshSession();
    expect(session()?.id).toBe(afterReset?.id);
    expect(store.getSession()?.id).toBe(afterReset?.id);
  });

  it('follows its own reset session in browser storage, made at the reset time itself', () => {
    const { store, data } = setup();
    store.start('granted');
    store.refreshSession();
    store.resetIdentity();
    const own = store.getSession();
    expect(own?.startTime).toBe(store.internals().resetTime);
    // Another tab keeps the same session alive while this one is idle past the window.
    vi.advanceTimersByTime(config.sessionDuration + MINUTE);
    data.set(SESSION_KEY, storedSession(String(own?.id), T0, Date.now()));
    expect(store.getSession()?.id).toBe(own?.id);
    store.refreshSession();
    expect(store.getSession()?.id).toBe(own?.id);
  });

  it('follows the session its first refresh made after a reset applied at start', () => {
    const { store, data } = setup();
    store.resetIdentity();
    store.start('granted');
    store.refreshSession();
    const own = store.getSession();
    expect(own?.startTime).toBe(store.internals().resetTime);
    vi.advanceTimersByTime(config.sessionDuration + MINUTE);
    data.set(SESSION_KEY, storedSession(String(own?.id), T0, Date.now()));
    expect(store.getSession()?.id).toBe(own?.id);
  });

  it('takes the session another tab made at the reset time, so tabs applying one reset share it', () => {
    const { store, data } = setup();
    store.start('granted');
    store.resetIdentity();
    data.set(SESSION_KEY, storedSession('same-millisecond', T0));
    expect(store.getSession()?.id).toBe('same-millisecond');
    store.refreshSession();
    expect(store.getSession()?.id).toBe('same-millisecond');
  });

  it('counts a session that started one millisecond before the reset as from before it', () => {
    const { store, data } = setup();
    store.start('granted');
    vi.advanceTimersByTime(1);
    store.resetIdentity();
    const own = store.getSession();
    data.set(SESSION_KEY, storedSession('one-millisecond-earlier', T0, Date.now()));
    expect(store.getSession()?.id).toBe(own?.id);
  });

  it('takes a stored session that started after the reset', () => {
    const { store, data } = setup();
    store.start('granted');
    store.resetIdentity();
    vi.advanceTimersByTime(MINUTE);
    data.set(SESSION_KEY, storedSession('after-reset', Date.now()));
    expect(store.getSession()?.id).toBe('after-reset');
  });

  it('continues the held session while writes keep failing', () => {
    const { store, fail, data } = setup();
    store.start('granted');
    fail.set = true;
    store.refreshSession();
    const first = store.getSession();
    expect(first).toBeDefined();
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(MINUTE);
      store.refreshSession();
      expect(store.getSession()?.id).toBe(first?.id);
    }
    expect(data.has(SESSION_KEY)).toBe(false);
    fail.set = false;
    store.refreshSession();
    expect(store.internals().sessionWriteFailed).toBe(false);
    expect(JSON.parse(data.get(SESSION_KEY) ?? '{}').id).toBe(first?.id);
  });

  it('falls back to the held session, without logging, when a read throws', () => {
    const { store, fail, logger } = setup();
    store.start('granted');
    store.refreshSession();
    const first = store.getSession();
    logger.logError.mockClear();
    fail.get = true;
    expect(store.getSession()?.id).toBe(first?.id);
    store.refreshSession();
    expect(store.getSession()?.id).toBe(first?.id);
    expect(logger.logError).not.toHaveBeenCalled();
  });
});

describe('identity reset', () => {
  it('makes and writes a new pair in browser storage', () => {
    const { store, data, session } = setup();
    store.start('granted');
    store.refreshSession();
    const device = store.getDeviceId();
    const before = store.getSession();
    store.resetIdentity();
    expect(store.getDeviceId()).not.toBe(device);
    expect(store.getSession()?.id).not.toBe(before?.id);
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(session()?.id).toBe(store.getSession()?.id);
    expect(store.internals()).toMatchObject({ resetMarker: 'applied', resetTime: T0 });
  });

  it('makes a new pair in memory and leaves no key', () => {
    const { store, data } = setup();
    store.start('unknown');
    store.refreshSession();
    const device = store.getDeviceId();
    const before = store.getSession();
    store.resetIdentity();
    expect(store.getDeviceId()).not.toBe(device);
    expect(store.getSession()?.id).not.toBe(before?.id);
    expect(data.size).toBe(0);
  });

  it('removes both keys when the write fails and writes the pair with the next refresh', () => {
    const { store, data, fail, session } = setup();
    store.start('granted');
    store.refreshSession();
    fail.set = true;
    store.resetIdentity();
    expect(data.size).toBe(0);
    const held = store.getSession();
    expect(held).toBeDefined();
    fail.set = false;
    store.refreshSession();
    expect(session()?.id).toBe(held?.id);
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
  });

  it('logs the removals that throw when the reset write fails', () => {
    const { store, fail, logger } = setup();
    store.start('granted');
    store.refreshSession();
    logger.logError.mockClear();
    fail.set = true;
    fail.remove = true;
    store.resetIdentity();
    // The session write, the device write, and the removal of each key.
    expect(logger.logError).toHaveBeenCalledTimes(4);
    expect(store.getSession()).toBeDefined();
  });

  it('called before start is applied at start, before anything is read', () => {
    const { store, calls, data } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0 - MINUTE),
    });
    store.resetIdentity();
    store.resetIdentity();
    expect(store.internals().resetMarker).toBe('pending');
    expect(calls).toEqual([]);
    // The stand-in's first read sees the reset time already set.
    const original = localStorage.getItem.bind(localStorage);
    let resetTimeAtFirstRead: number | undefined | null = null;
    localStorage.getItem = (key: string) => {
      if (resetTimeAtFirstRead === null) {
        resetTimeAtFirstRead = store.internals().resetTime;
      }
      return original(key);
    };
    store.start('granted');
    expect(resetTimeAtFirstRead).toBe(T0);
    expect(store.internals().resetMarker).toBe('applied');
    expect(store.getDeviceId()).not.toBe('old-device');
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
    expect(store.getSession()).toBeUndefined();
    store.refreshSession();
    expect(store.getSession()?.id).not.toBe('old-session');
  });

  it('called before start removes both keys when the write at start fails', () => {
    const { store, data, fail } = setup({
      [DEVICE_KEY]: 'old-device',
      [SESSION_KEY]: storedSession('old-session', T0 - MINUTE),
    });
    store.resetIdentity();
    fail.set = true;
    store.start('granted');
    expect(data.size).toBe(0);
    expect(store.internals().deviceStillToWrite).toBe(true);
    fail.set = false;
    store.refreshSession();
    expect(data.get(DEVICE_KEY)).toBe(store.getDeviceId());
  });

  it('moves the reset time on a second reset and still takes over no stored device identifier', () => {
    const { store, data } = setup();
    store.start('granted');
    store.resetIdentity();
    vi.advanceTimersByTime(MINUTE);
    store.resetIdentity();
    expect(store.internals().resetTime).toBe(T0 + MINUTE);
    store.consentState('denied');
    data.set(DEVICE_KEY, 'outside-device');
    store.consentState('granted');
    expect(store.getDeviceId()).not.toBe('outside-device');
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

  it('gives no session when the read throws, and ignores gate calls', () => {
    const { store, fail, data, calls } = setup({ [DEVICE_KEY]: 'old-device' }, false);
    store.refreshSession();
    const first = store.getSession();
    expect(first).toBeDefined();
    const before = calls.length;
    store.start('denied');
    store.consentState('denied');
    store.resetIdentity();
    store.destroy();
    expect(calls.length).toBe(before);
    expect(data.get(DEVICE_KEY)).toBe('old-device');
    expect(store.getSession()?.id).toBe(first?.id);
    fail.get = true;
    expect(store.getSession()).toBeUndefined();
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
