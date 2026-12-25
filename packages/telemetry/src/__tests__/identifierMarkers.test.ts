// Verifies the identifier pair stored with its consent markers, through real clients on one
// browser-storage stand-in and one stored consent answer:
// cpt-frontx-telemetry-dod-identifier-storage-marker-rule, -unsettled, -adoption, -new-pair,
// -identity-reset, -switch-to-storage, -switch-to-memory, -memory-start, -device-identifier,
// -tabs-disagree and -storage-failure. A client's consent writes are held back by not granting its
// lock: each client's calls run with its own owner, and `release` grants only that client's locks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { LogEvent, TelemetryConfig, TelemetryConsentSnapshot, TelemetryPlugin } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { currentOwner, withOwner } from './helpers/owner';
import { settle } from './helpers/settle';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn, storedMarkers, storedSession } from './helpers/storageStandIn';
import { currentWebLocks } from './helpers/webLocks';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const MINUTE = 60_000;
const SESSION_DURATION = 30 * MINUTE;

const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) }));
  for (const method of ['info', 'groupCollapsed', 'log', 'groupEnd', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    try {
      telemetry.destroy();
    } catch {
      // Nothing to assert at teardown.
    }
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Pair = { session: string | undefined; device: string | undefined };

// One page: a storage stand-in, a stored answer and a channel stand-in every client shares. Every
// browser-storage write records the client whose call made it.
function world(initial: Record<string, string> = {}, snapshot: Partial<TelemetryConsentSnapshot> = {}) {
  const stand = storageStandIn(initial);
  vi.stubGlobal('localStorage', stand.storage);
  const channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  const answer: SharedAnswer = sharedAnswer(snapshot);
  const writes: { key: string; owner: unknown }[] = [];
  const setItem = stand.storage.setItem.bind(stand.storage);
  stand.storage.setItem = (key: string, value: string) => {
    writes.push({ key, owner: currentOwner() });
    setItem(key, value);
  };
  const locks = () => {
    const installed = currentWebLocks();
    if (!installed) {
      throw new Error('no Web Locks stand-in');
    }
    return installed;
  };

  const client = (tag: string, consent: { unsetCountsAsGranted?: boolean } = {}) => {
    const owner = { tag };
    let logEvent: LogEvent | undefined;
    const names: string[] = [];
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
        context.addHook('event', (record: TelemetryRecord) => {
          names.push(record.name);
        });
      },
    };
    const states: TelemetryConsentState[] = [];
    const connector: TelemetryConnector = {
      onRecord: () => undefined,
      onConsentChange: (state) => void states.push(state),
    };
    const run = <T>(fn: () => T): T => withOwner(owner, fn);
    const telemetry = run(() =>
      createTelemetryWithBuildKind(
        {
          appName: 'app',
          appVersion: '1',
          autocapture: false,
          navigationCapture: false,
          connectors: [connector],
          consent: consentOptions(answer, consent),
        } as TelemetryConfig,
        'production',
      ).plugin(probe),
    );
    built.push(telemetry);
    const record = (): Pair & { user?: unknown } => {
      const made = run(() => logEvent?.('probe'));
      return { session: made?.context_session_id, device: made?.context_device_id, user: made?.context_user_id };
    };
    // Grants this client's pending lock requests, one write at a time, until none is left; `count`
    // grants only that many.
    const release = (count = Infinity) => {
      for (let granted = 0; granted < count && locks().grantNext(owner); granted += 1) {
        // Each grant runs the write and the steps after it.
      }
    };
    const pending = () => locks().pending(owner);
    const writesBy = () => writes.filter((write) => write.owner === owner).map((write) => write.key);
    return {
      telemetry,
      owner,
      names,
      states,
      record,
      release,
      pending,
      writesBy,
      start: () => run(() => telemetry.start()),
      set: (state: TelemetryConsentState) => run(() => telemetry.setConsent(state)),
      reset: () => run(() => telemetry.resetIdentity()),
      identify: (id: string) => run(() => telemetry.identify(id)),
      destroy: () => run(() => telemetry.destroy()),
    };
  };

  const stored = (): Pair => ({
    device: stand.data.get(DEVICE_KEY),
    session: (JSON.parse(stand.data.get(SESSION_KEY) ?? 'null') as { id: string } | null)?.id,
  });
  const recorded = () => JSON.parse(stand.data.get(MARKERS_KEY) ?? 'null') as { revocation: string; reset: string } | null;
  // The backup consent check of every started client.
  const tick = () => vi.advanceTimersByTime(1000);
  // Activity, then the debounced refresh.
  const activity = () => {
    window.dispatchEvent(new Event('click'));
    vi.advanceTimersByTime(200);
  };
  return { ...stand, answer, channel, client, stored, recorded, tick, activity, writes };
}

const pairOf = (made: Pair): Pair => ({ session: made.session, device: made.device });

describe('the marker rule between two clients', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-marker-rule, cpt-frontx-telemetry-dod-identifier-storage-unsettled
  it('a denial then a grant with the writes held back: the other tab writes the old pair back, and neither tab takes it up', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    const b = w.client('b');
    a.start();
    b.start();
    const old = pairOf(a.record());
    expect(pairOf(b.record()).session).toBe(old.session);
    const oldDevices = new Set([old.device, w.stored().device]);
    // The store at the call of the denial fails, so the second tab still reads the earlier answer.
    w.answer.failWrites(true);
    a.set('denied');
    a.set('granted');
    w.answer.failWrites(false);
    expect(w.stored()).toEqual({ device: undefined, session: undefined });
    const fresh = pairOf(a.record());
    expect(fresh.session).not.toBe(old.session);
    expect(fresh.device).not.toBe(old.device);
    // The second tab, granted and settled, writes its pair back under the earlier markers.
    const writesOfA = a.writesBy().length;
    vi.advanceTimersByTime(MINUTE);
    const back = pairOf(b.record());
    expect(w.stored().session).toBe(back.session);
    expect(w.recorded()).toEqual({ revocation: '', reset: '' });
    for (let i = 0; i < 3; i += 1) {
      w.activity();
      expect(pairOf(a.record())).toEqual(fresh);
    }
    expect(a.writesBy().length).toBe(writesOfA);
    // The writes finish: the first tab settles and writes its new pair under the stored markers.
    a.release();
    const markers = w.answer.stored();
    expect(markers.revocation).not.toBe('');
    expect(w.stored()).toEqual(fresh);
    expect(w.recorded()).toEqual({ revocation: markers.revocation, reset: markers.reset });
    // The second tab has not applied the new markers yet: it counts the new pair as absent.
    expect(pairOf(b.record()).session).toBe(back.session);
    // Then it applies the denial it missed, and the grant, and takes over the first tab's new pair.
    w.tick();
    settle();
    const converged = pairOf(b.record());
    expect(converged).toEqual(fresh);
    expect(pairOf(a.record())).toEqual(fresh);
    expect(oldDevices.has(converged.device)).toBe(false);
  });

  it('a stored pair whose markers differ is never stamped, also once it is written back later', () => {
    const w = world(
      { [DEVICE_KEY]: 'other-device', [SESSION_KEY]: storedSession('other-session', T0 - MINUTE), [MARKERS_KEY]: storedMarkers('r-old', '') },
      { state: 'granted', revocation: 'r-now' },
    );
    const a = w.client('a');
    a.start();
    const made = pairOf(a.record());
    expect(made.device).not.toBe('other-device');
    expect(made.session).not.toBe('other-session');
    expect(w.stored()).toEqual(made);
    expect(w.recorded()).toEqual({ revocation: 'r-now', reset: '' });
    w.data.set(DEVICE_KEY, 'other-device');
    w.data.set(SESSION_KEY, storedSession('other-session', Date.now()));
    w.data.set(MARKERS_KEY, storedMarkers('r-old', ''));
    expect(pairOf(a.record())).toEqual(made);
  });
});

describe('the unsettled store between two clients', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-unsettled
  it('a reset before start under a stored grant: the other tab writes the old pair back, and the first takes up neither and writes nothing until stored', () => {
    const w = world({}, { state: 'granted' });
    const b = w.client('b');
    b.start();
    const old = pairOf(b.record());
    const a = w.client('a');
    a.reset();
    a.start();
    expect(w.stored()).toEqual({ device: undefined, session: undefined });
    // The other tab writes its pair back: its session on the next record, its device from outside.
    vi.advanceTimersByTime(MINUTE);
    b.record();
    w.data.set(DEVICE_KEY, String(old.device));
    const made = pairOf(a.record());
    expect(made.device).not.toBe(old.device);
    expect(made.session).not.toBe(old.session);
    expect(a.writesBy()).toEqual([]);
    expect(a.names.filter((name) => name === 'session_start')).toHaveLength(1);
    a.release();
    const resetMarker = w.answer.stored().reset;
    expect(resetMarker).not.toBe('');
    expect(w.stored()).toEqual(made);
    expect(w.recorded()).toEqual({ revocation: '', reset: resetMarker });
  });

  it('a denial while the store has not started, in a client that starts paused: no stored pair is taken up until the denial is stored', () => {
    const w = world(
      { [DEVICE_KEY]: 'stored-device', [SESSION_KEY]: storedSession('stored-session', T0 - MINUTE), [MARKERS_KEY]: storedMarkers('', '') },
      { state: 'granted' },
    );
    w.answer.failReads('throw');
    const a = w.client('a');
    a.start();
    a.set('denied');
    a.set('granted');
    // The writes run while the source still fails: they cannot store and stay unsaved.
    a.release();
    w.answer.restoreReads();
    w.tick();
    // The pause ended and the store started, unsettled: the pair under the current markers is not taken up.
    const made = pairOf(a.record());
    expect(made.device).not.toBe('stored-device');
    expect(made.session).not.toBe('stored-session');
    expect(a.writesBy()).toEqual([]);
    // The check put the unsaved grant back on the write line, from the timer: grant every lock.
    settle();
    expect(w.answer.stored().revocation).not.toBe('');
    expect(w.stored()).toEqual(pairOf(a.record()));
    expect(w.stored().device).not.toBe('stored-device');
  });

  it('a writer that keeps failing after a denial and a grant: the store stays unsettled and stores nothing for the page', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    const before = pairOf(a.record());
    const writesAtStart = a.writesBy().length;
    w.answer.failWrites(true);
    a.set('denied');
    a.set('granted');
    for (let i = 0; i < 5; i += 1) {
      a.release();
      w.tick();
      w.activity();
      a.record();
    }
    expect(a.writesBy().length).toBe(writesAtStart);
    expect(w.stored()).toEqual({ device: undefined, session: undefined });
    expect(pairOf(a.record()).device).not.toBe(before.device);
  });

  it('a grant that is never stored writes no key', () => {
    const w = world();
    const a = w.client('a');
    a.start();
    a.record();
    w.answer.failWrites(true);
    a.set('granted');
    for (let i = 0; i < 5; i += 1) {
      a.release();
      w.tick();
      w.activity();
      a.record();
    }
    expect(a.writesBy()).toEqual([]);
    expect(w.data.size).toBe(0);
  });

  it('a held-back grant stores no pair, the other tab\'s checks remove nothing of it, and it writes its pair once settled', () => {
    const w = world();
    const a = w.client('a');
    const b = w.client('b');
    a.start();
    b.start();
    const own = pairOf(a.record());
    b.record();
    a.set('granted');
    const removalsBefore = w.calls.filter((call) => call.op === 'remove').length;
    for (let i = 0; i < 3; i += 1) {
      w.tick();
      a.record();
    }
    expect(w.data.size).toBe(0);
    expect(a.writesBy()).toEqual([]);
    // The removals the other tab's checks made found nothing of the first tab's.
    expect(w.calls.filter((call) => call.op === 'remove').length).toBeGreaterThan(removalsBefore);
    a.release();
    expect(w.stored()).toEqual(own);
    w.tick();
    settle();
    expect(pairOf(b.record())).toEqual(own);
    expect(w.stored()).toEqual(own);
  });

  it('a discarded denial: the refused grant settles the store under the other tab\'s revocation marker, and a later grant stores its pair', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    const b = w.client('b');
    a.start();
    b.start();
    a.record();
    b.record();
    // A reset holds the lock, so the denial waits on the line and the grant supersedes it unwritten;
    // the stores at the call fail, so nothing of them is stored before the locks.
    w.answer.failWrites(true);
    a.reset();
    a.set('denied');
    a.set('granted');
    w.answer.failWrites(false);
    a.release(1);
    expect(w.answer.stored().revocation).toBe('');
    b.set('denied');
    b.release();
    const otherRevocation = w.answer.stored().revocation;
    expect(otherRevocation).not.toBe('');
    // The grant carries the denial's marker obligation and is refused over the other tab's denial.
    a.release();
    expect(w.answer.stored().state).toBe('denied');
    expect(a.states.at(-1)).toBe('denied');
    expect(w.data.size).toBe(0);
    a.set('granted');
    a.release();
    const pair = pairOf(a.record());
    expect(w.stored()).toEqual(pair);
    expect(w.recorded()).toEqual({ revocation: otherRevocation, reset: w.answer.stored().reset });
  });

  it('two own resets with the writes held back settle at the second reset\'s write', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    a.record();
    // The stores at the call fail, so each reset is stored by its write under the lock.
    w.answer.failWrites(true);
    a.reset();
    a.reset();
    w.answer.failWrites(false);
    const pair = pairOf(a.record());
    a.release(1);
    const firstMarker = w.answer.stored().reset;
    expect(firstMarker).not.toBe('');
    expect(w.data.size).toBe(0);
    a.release(1);
    const secondMarker = w.answer.stored().reset;
    expect(secondMarker).not.toBe(firstMarker);
    expect(w.stored()).toEqual(pair);
    expect(w.recorded()).toEqual({ revocation: '', reset: secondMarker });
  });
});

describe('an own denial always gets its marker stored', () => {
  // The reviewer's sequence: the user's denial in the first tab is superseded by a grant that carries
  // its marker obligation, and that grant is discarded for another tab's denial and regrant.
  it('a denial then a grant discarded behind another tab\'s deny and regrant still stores a marker made for the denial', () => {
    const w = world({}, { state: 'granted', revocation: 'r0', reset: 'x0' });
    const a = w.client('a');
    const t = w.client('t');
    a.start();
    t.start();
    a.record();
    t.record();
    // A grant set again, its write outstanding: the first tab's checks wait for it.
    a.set('granted');
    w.answer.store({ state: 'denied', revocation: 'rr1', reset: 'x0' });
    w.answer.store({ state: 'granted', revocation: 'rr1', reset: 'x0' });
    // The second tab's check learns rr1 and makes a new pair; the first tab's check waits for its write.
    w.tick();
    const before = pairOf(t.record());
    // The user denies and grants again before any lock is granted: the grant supersedes the denial.
    a.set('denied');
    a.set('granted');
    for (let i = 0; i < 6; i += 1) {
      settle();
      w.tick();
      settle();
    }
    const stored = w.answer.stored();
    expect(stored.revocation).not.toBe('rr1');
    expect(stored.revocation).not.toBe('r0');
    // The marker was made by a write of the first tab that stored a denial.
    expect(w.answer.writes.some((write) => write.state === 'denied' && write.revocation === stored.revocation)).toBe(true);
    expect(a.states.at(-1)).toBe('denied');
    for (let i = 0; i < 2; i += 1) {
      const later = pairOf(t.record());
      expect(later.device).not.toBe(before.device);
      expect(later.session).not.toBe(before.session);
      w.tick();
    }
  });
});

describe('a tab already denied when it learns another tab\'s denial', () => {
  it('takes up no pair recorded under the markers from before that denial when it reads the grant after it', () => {
    const w = world({}, { state: 'denied', revocation: 'r0', reset: 'x0' });
    const t = w.client('t');
    t.start();
    const own = pairOf(t.record());
    // Another tab granted, wrote its pair under the markers of that time, then denied and granted again.
    w.data.set(DEVICE_KEY, 'before-device');
    w.data.set(SESSION_KEY, storedSession('before-session', Date.now()));
    w.data.set(MARKERS_KEY, storedMarkers('r0', 'x0'));
    w.answer.store({ state: 'granted', revocation: 'rr2', reset: 'x0' });
    w.tick();
    const made = pairOf(t.record());
    expect(made.device).not.toBe('before-device');
    expect(made.session).not.toBe('before-session');
    expect(made.device).toBe(own.device);
    expect(w.recorded()).toEqual({ revocation: 'rr2', reset: 'x0' });
  });
});

describe('a reset found by a check', () => {
  it.each([false, true])('with a state read that is not granted writes nothing to browser storage at any point (removal throws: %s)', (removalThrows) => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    a.record();
    if (removalThrows) {
      w.fail.remove = true;
    }
    w.calls.length = 0;
    w.answer.store({ ...w.answer.stored(), state: 'unknown', reset: 'x-other' });
    w.tick();
    expect(w.calls.filter((call) => call.op === 'set')).toEqual([]);
  });

  it('under a granted state ends with the new pair stored under the reset marker read', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    const before = pairOf(a.record());
    w.answer.store({ ...w.answer.stored(), reset: 'x-other' });
    w.tick();
    const stored = w.stored();
    expect(stored.device).not.toBe(before.device);
    expect(stored.session).not.toBe(before.session);
    expect(w.recorded()).toEqual({ revocation: '', reset: 'x-other' });
    expect(pairOf(a.record())).toEqual(stored);
  });
});

describe('adoption of a pair from an earlier version', () => {
  const earlier = { [DEVICE_KEY]: 'earlier-device', [SESSION_KEY]: storedSession('earlier-session', T0 - MINUTE) };

  // cpt-frontx-telemetry-dod-identifier-storage-adoption
  it('adopts it under a stored grant with both markers empty: stamped, no session-start event, markers recorded', () => {
    const w = world(earlier, { state: 'granted' });
    const a = w.client('a');
    a.start();
    expect(pairOf(a.record())).toEqual({ device: 'earlier-device', session: 'earlier-session' });
    expect(a.names).not.toContain('session_start');
    expect(w.recorded()).toEqual({ revocation: '', reset: '' });
  });

  it.each<[string, Partial<TelemetryConsentSnapshot>, { unsetCountsAsGranted?: boolean }]>([
    ['granted with a non-empty revocation marker', { state: 'granted', revocation: 'r1' }, {}],
    ['granted with a non-empty reset marker', { state: 'granted', reset: 'x1' }, {}],
    ['unknown with unsetCountsAsGranted on', { state: 'unknown' }, { unsetCountsAsGranted: true }],
    ['unknown', { state: 'unknown' }, {}],
    ['denied', { state: 'denied', revocation: 'r1' }, {}],
  ])('does not adopt it when the source returns %s', (_name, snapshot, consent) => {
    const w = world(earlier, snapshot);
    const a = w.client('a', consent);
    a.start();
    const made = pairOf(a.record());
    expect(made.device).not.toBe('earlier-device');
    expect(made.session).not.toBe('earlier-session');
  });

  it('unknown and denied remove the pair unread', () => {
    for (const state of ['unknown', 'denied'] as const) {
      const w = world(earlier, { state, revocation: state === 'denied' ? 'r1' : '' });
      const a = w.client('a');
      a.start();
      expect(w.data.size).toBe(0);
      expect(w.calls.some((call) => call.op === 'get')).toBe(false);
    }
  });

  it('does not adopt it after start or with a reset called before start', () => {
    const late = world({}, { state: 'unknown' });
    const a = late.client('a');
    a.start();
    Object.entries(earlier).forEach(([key, value]) => late.data.set(key, value));
    a.set('granted');
    a.release();
    expect(pairOf(a.record()).device).not.toBe('earlier-device');

    const reset = world(earlier, { state: 'granted' });
    const b = reset.client('b');
    b.reset();
    b.start();
    const made = pairOf(b.record());
    expect(made.device).not.toBe('earlier-device');
    expect(made.session).not.toBe('earlier-session');
  });

  // An adoption is complete only once the markers are written beside the pair. A markers write that
  // fails removes nothing; the pair stays adopted and the markers are written with the next write.
  it('adoption whose markers write fails (granted > storage full > start): the pair stays, and the markers follow once storage has room', () => {
    const w = world(earlier, { state: 'granted' });
    const a = w.client('a');
    w.fail.set = true;
    a.start();
    expect(pairOf(a.record())).toEqual({ device: 'earlier-device', session: 'earlier-session' });
    w.activity();
    vi.advanceTimersByTime(MINUTE);
    w.activity();
    expect(pairOf(a.record())).toEqual({ device: 'earlier-device', session: 'earlier-session' });
    expect(w.stored()).toEqual({ device: 'earlier-device', session: 'earlier-session' });
    expect(w.data.has(MARKERS_KEY)).toBe(false);
    w.fail.set = false;
    w.activity();
    expect(w.recorded()).toEqual({ revocation: '', reset: '' });
    expect(pairOf(a.record())).toEqual({ device: 'earlier-device', session: 'earlier-session' });
    expect(w.stored()).toEqual({ device: 'earlier-device', session: 'earlier-session' });
    // A reload under the same stored grant keeps the device identifier.
    a.destroy();
    const b = w.client('b');
    b.start();
    expect(b.record().device).toBe('earlier-device');
  });

  it('adopts it at the first successful read of a client that starts paused', () => {
    const w = world(earlier, { state: 'granted' });
    w.answer.failReads('throw');
    const a = w.client('a');
    a.start();
    w.answer.restoreReads();
    w.tick();
    expect(pairOf(a.record())).toEqual({ device: 'earlier-device', session: 'earlier-session' });
    expect(w.recorded()).toEqual({ revocation: '', reset: '' });
  });
});

describe('a new pair on every denial and reset', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-new-pair
  it('a direct denial: a new pair on records and none of the keys stored', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    const before = pairOf(a.record());
    a.set('denied');
    const after = pairOf(a.record());
    expect(after.session).not.toBe(before.session);
    expect(after.device).not.toBe(before.device);
    expect(w.data.size).toBe(0);
  });

  it('a missed denial with the state read granted: a new pair, the earlier pair never stamped and replaced by the new pair with the current markers', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    const before = pairOf(a.record());
    expect(w.stored()).toEqual(before);
    // Another tab denied and granted again: the stored answer is granted with a new revocation marker.
    w.answer.store({ ...w.answer.stored(), state: 'granted', revocation: 'r-other' });
    w.tick();
    const after = pairOf(a.record());
    expect(after.session).not.toBe(before.session);
    expect(after.device).not.toBe(before.device);
    expect(w.stored()).toEqual(after);
    expect(w.recorded()).toEqual({ revocation: 'r-other', reset: '' });
    expect(a.states).toEqual(['granted', 'denied', 'granted']);
  });

  it('a missed denial with the state read unknown: a new pair and none of the keys', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    const before = pairOf(a.record());
    w.answer.store({ ...w.answer.stored(), state: 'unknown', revocation: 'r-other' });
    w.tick();
    const after = pairOf(a.record());
    expect(after.session).not.toBe(before.session);
    expect(after.device).not.toBe(before.device);
    expect(w.data.size).toBe(0);
  });

  it('denied set again and read again: the pair on records does not change', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    a.set('denied');
    a.release();
    const denied = pairOf(a.record());
    a.set('denied');
    a.release();
    w.tick();
    expect(pairOf(a.record())).toEqual(denied);
  });

  it('a reset another tab made reaches two granted clients: both record the same reset marker and end on one session', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    const b = w.client('b');
    a.start();
    b.start();
    const before = [pairOf(a.record()), pairOf(b.record())];
    w.answer.store({ ...w.answer.stored(), reset: 'x-other' });
    w.tick();
    expect(w.recorded()).toEqual({ revocation: '', reset: 'x-other' });
    const after = [pairOf(a.record()), pairOf(b.record())];
    expect(after[0].session).toBe(after[1].session);
    for (const pair of after) {
      expect(before.map((p) => p.session)).not.toContain(pair.session);
      expect(before.map((p) => p.device)).not.toContain(pair.device);
    }
  });
});

describe('the identity reset of the identifiers', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-identity-reset
  it('a reset from another tab under granted is written at once with the reset marker read; with writes throwing the keys go', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    a.record();
    w.answer.store({ ...w.answer.stored(), reset: 'x-other' });
    w.tick();
    const after = pairOf(a.record());
    expect(w.stored()).toEqual(after);
    expect(w.recorded()).toEqual({ revocation: '', reset: 'x-other' });
    expect(a.names.filter((name) => name === 'session_start')).toHaveLength(1);

    w.fail.set = true;
    w.answer.store({ ...w.answer.stored(), reset: 'x-again' });
    w.tick();
    expect(w.data.size).toBe(0);
    const held = pairOf(a.record());
    w.fail.set = false;
    w.activity();
    expect(w.stored()).toEqual(held);
    expect(w.recorded()).toEqual({ revocation: '', reset: 'x-again' });
  });

  it('under unknown: a new pair and none of the keys', () => {
    const w = world();
    const a = w.client('a');
    a.start();
    const before = pairOf(a.record());
    a.reset();
    a.release();
    const after = pairOf(a.record());
    expect(after.device).not.toBe(before.device);
    expect(w.data.size).toBe(0);
  });
});

describe('switch to browser storage through the client', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-switch-to-storage
  it('a returning user under a stored grant keeps the device identifier across a reload', () => {
    const w = world();
    const first = w.client('a');
    first.start();
    first.set('granted');
    first.release();
    const made = pairOf(first.record());
    expect(w.stored()).toEqual(made);
    first.destroy();
    const second = w.client('b');
    second.start();
    const next = pairOf(second.record());
    expect(next.device).toBe(made.device);
    expect(next.session).toBe(made.session);
    expect(second.names).not.toContain('session_start');
  });

  it('a start granted on a pair recorded with the current markers takes over both and records no session-start event', () => {
    const w = world(
      { [DEVICE_KEY]: 'kept-device', [SESSION_KEY]: storedSession('kept-session', T0 - MINUTE), [MARKERS_KEY]: storedMarkers('r1', 'x1') },
      { state: 'granted', revocation: 'r1', reset: 'x1' },
    );
    const a = w.client('a');
    a.start();
    expect(pairOf(a.record())).toEqual({ device: 'kept-device', session: 'kept-session' });
    expect(a.names).not.toContain('session_start');
  });
});

describe('switch to memory through the client', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-switch-to-memory
  it('unknown after a grant with its write held back: the three keys go at once, nothing is written back, and the pair stays', () => {
    const w = world({}, { state: 'granted' });
    const a = w.client('a');
    a.start();
    const pair = pairOf(a.record());
    expect(w.data.size).toBe(3);
    a.set('unknown');
    expect(w.data.size).toBe(0);
    const writes = a.writesBy().length;
    w.activity();
    w.tick();
    expect(pairOf(a.record())).toEqual(pair);
    expect(a.writesBy().length).toBe(writes);
    expect(w.data.size).toBe(0);
  });

  it('a state set again removes nothing; a denial, a read of unknown again and a reset remove the keys at once', () => {
    const w = world();
    const a = w.client('a');
    a.start();
    const fill = () => {
      w.data.set(DEVICE_KEY, 'outside-device');
      w.data.set(SESSION_KEY, storedSession('outside-session', Date.now()));
      w.data.set(MARKERS_KEY, storedMarkers('', ''));
    };
    fill();
    a.set('unknown');
    expect(w.data.size).toBe(3);
    a.set('denied');
    expect(w.data.size).toBe(0);
    a.set('unknown');
    a.release();
    fill();
    w.tick();
    expect(w.data.size).toBe(0);
    fill();
    a.reset();
    expect(w.data.size).toBe(0);
  });
});

describe('start in memory and the device identifier through the client', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-memory-start
  it('removes the three keys unread, records the session-start event, and the inactivity rule applies', () => {
    const w = world(
      { [DEVICE_KEY]: 'old-device', [SESSION_KEY]: storedSession('old-session', T0 - MINUTE), [MARKERS_KEY]: storedMarkers('', '') },
      { state: 'unknown' },
    );
    const a = w.client('a');
    a.start();
    expect(w.data.size).toBe(0);
    expect(w.calls.some((call) => call.op === 'get')).toBe(false);
    const first = pairOf(a.record());
    expect(first.device).not.toBe('old-device');
    expect(first.session).not.toBe('old-session');
    expect(a.names.filter((name) => name === 'session_start')).toHaveLength(1);
    vi.advanceTimersByTime(SESSION_DURATION + MINUTE);
    expect(pairOf(a.record()).session).not.toBe(first.session);
  });

  // cpt-frontx-telemetry-dod-identifier-storage-device-identifier
  it('storage full at a grant: once storage works again the next record writes the device key, then the markers key', () => {
    const w = world({}, { state: 'unknown' });
    const a = w.client('a');
    a.start();
    a.record();
    w.fail.set = true;
    a.set('granted');
    a.release();
    expect(w.data.size).toBe(0);
    w.fail.set = false;
    w.calls.length = 0;
    w.activity();
    a.record();
    const sets = w.calls.filter((call) => call.op === 'set').map((call) => call.key);
    expect(sets).toContain(DEVICE_KEY);
    expect(sets.indexOf(MARKERS_KEY)).toBeGreaterThan(sets.indexOf(DEVICE_KEY));
    expect(w.stored().device).toBe(a.record().device);
  });

  it('a client that starts paused stamps a device identifier and a session from memory, and its first successful read starts the store', () => {
    const w = world({ [DEVICE_KEY]: 'kept-device', [MARKERS_KEY]: storedMarkers('', '') }, { state: 'granted' });
    w.answer.failReads('throw');
    const a = w.client('a');
    a.start();
    const made = pairOf(a.record());
    expect(made.device).toBeTruthy();
    expect(made.session).toBeTruthy();
    expect(w.calls).toEqual([]);
    w.answer.restoreReads();
    w.tick();
    expect(a.record().device).toBe('kept-device');
  });
});

describe('tabs under different effective states', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-tabs-disagree: the configuration requirement is
  // broken on purpose; the test pins what happens then.
  it.each(['unknown read again', 'denied'] as const)('the second tab %s: the first keeps its device identifier and identity and writes a session with its markers', (how) => {
    const w = world({}, { state: 'unknown' });
    const a = w.client('a', { unsetCountsAsGranted: true });
    const b = w.client('b');
    a.start();
    b.start();
    a.identify('user-a');
    b.identify('user-b');
    const before = a.record();
    b.record();
    // The second tab's start removed the first tab's device key already; the first writes its session.
    expect(w.stored().session).toBe(before.session);
    const starts = a.names.filter((name) => name === 'session_start').length;
    const writesOfB = b.writesBy().length;
    if (how === 'denied') {
      // The second tab's own denial, its write held back so the first tab stays granted.
      b.set('denied');
    } else {
      w.tick();
    }
    expect(w.data.size).toBe(0);
    expect(b.writesBy().length).toBe(writesOfB);
    const after = a.record();
    expect(after.device).toBe(before.device);
    expect(after.user).toBe('user-a');
    expect(after.session).toBeTruthy();
    expect(a.names.filter((name) => name === 'session_start')).toHaveLength(starts);
    expect(w.stored()).toEqual({ device: undefined, session: after.session });
    expect(w.recorded()).toEqual({ revocation: '', reset: '' });
  });

  it('a forged consent message and a forged reset message give each tab the identifiers a backup check gives', () => {
    const run = (trigger: 'forged' | 'tick') => {
      const w = world({}, { state: 'unknown' });
      const a = w.client('a', { unsetCountsAsGranted: true });
      const b = w.client('b');
      a.start();
      b.start();
      const before = [a.record(), b.record()];
      if (trigger === 'forged') {
        const script = new w.channel.BroadcastChannel('telemetry_tab_sync');
        script.postMessage({ kind: 'consent' });
        script.postMessage({ kind: 'reset' });
        w.channel.deliverAll();
      } else {
        w.tick();
      }
      const after = [a.record(), b.record()];
      return {
        same: after.map((made, index) => made.device === before[index].device),
        stored: w.stored().device === undefined,
      };
    };
    expect(run('forged')).toEqual(run('tick'));
  });
});

describe('storage failures through the client', () => {
  // cpt-frontx-telemetry-dod-identifier-storage-storage-failure
  it.each(['get', 'set', 'remove'] as const)('a %s that throws around a grant, a denial, a reset and a settle reaches no caller and leaves records whole', (op) => {
    const w = world({}, { state: 'unknown' });
    const a = w.client('a');
    w.fail[op] = true;
    const whole = () => {
      const made = a.record();
      expect(made.device).toBeTruthy();
      expect(made.session).toBeTruthy();
    };
    expect(() => {
      a.start();
      whole();
      a.set('granted');
      whole();
      a.release();
      whole();
      w.activity();
      whole();
      a.set('denied');
      whole();
      a.reset();
      whole();
      a.release();
      a.set('granted');
      a.release();
      whole();
      w.tick();
      whole();
    }).not.toThrow();
  });
});
