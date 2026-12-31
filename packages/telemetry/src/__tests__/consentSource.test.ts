// Verifies the consent source through the client, clients linked on one browser-storage stand-in
// and one channel stand-in, their sources reading one stored answer the page shares:
// cpt-frontx-telemetry-dod-consent-source-option, cpt-frontx-telemetry-dod-consent-source-start-read,
// cpt-frontx-telemetry-dod-consent-source-failing, cpt-frontx-telemetry-dod-consent-source-reentry,
// cpt-frontx-telemetry-dod-consent-source-missing and cpt-frontx-telemetry-dod-consent-source-other-tab.
// The Web Locks stand-in is installed for every test by the setup file.
// The type half of the option is in consent.types.test.ts, the ordering half in tabSyncOrdering.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import { lockNotice, readConsentSource, type ConsentLockCause } from '../connectors/consentSource';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryUserId } from '../utils/eventTypes';
import type {
  LogEvent,
  TelemetryConfig,
  TelemetryConsentSnapshot,
  TelemetryConsentSource,
  TelemetryPlugin,
} from '../utils/types';
import { channelStandIn, type StandInInstance } from './helpers/channelStandIn';
import { connectedClient } from './helpers/client';
import { sharedAnswer } from './helpers/consentAnswer';
import { currentMessageChannel } from './helpers/messageChannel';
import { currentWebLocks, removeWebLocks } from './helpers/webLocks';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storedMarkers, storageStandIn, storedSession } from './helpers/storageStandIn';

// Lets a test make the consent gate throw while it takes the source's answer at start.
const shared = vi.hoisted(() => ({ failTake: undefined as Error | undefined }));

vi.mock('../connectors/consentGate', async (importActual) => {
  const actual = await importActual<typeof import('../connectors/consentGate')>();
  return {
    ...actual,
    createConsentGate: (...args: Parameters<typeof actual.createConsentGate>) => {
      const gate = actual.createConsentGate(...args);
      const take = gate.takeSourceState;
      gate.takeSourceState = (state) => {
        if (shared.failTake) {
          throw shared.failTake;
        }
        take(state);
      };
      return gate;
    },
  };
});

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const SECOND = 1000;

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
let infos: ReturnType<typeof vi.spyOn>;
const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  shared.failTake = undefined;
  for (const method of ['groupCollapsed', 'log', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  infos = vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    telemetry.destroy();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Stamped = { session?: string; device?: string };

// The page: one browser storage, one channel stand-in and one stored consent answer. `log` is one
// call log for the stand-ins, the sources and the connectors.
function page(initial: Record<string, string> = {}) {
  const log: string[] = [];
  const storage = storageStandIn(initial);
  vi.stubGlobal('localStorage', storage.storage);
  const getItem = storage.storage.getItem.bind(storage.storage);
  const setItem = storage.storage.setItem.bind(storage.storage);
  const removeItem = storage.storage.removeItem.bind(storage.storage);
  storage.storage.getItem = (key) => (log.push(`storage:get:${key}`), getItem(key));
  storage.storage.setItem = (key, value) => (log.push(`storage:set:${key}`), setItem(key, value));
  storage.storage.removeItem = (key) => (log.push(`storage:remove:${key}`), removeItem(key));
  const channel = channelStandIn((call) => log.push(`channel:${call.op}`));
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  const snapshotStore = sharedAnswer();
  // The page's one stored snapshot: `read` gives it, `write` sets its state with the markers kept.
  const answer = {
    source: snapshotStore.consentSource,
    read: (): TelemetryConsentSnapshot => snapshotStore.stored(),
    write: (state: TelemetryConsentState) => snapshotStore.store({ ...snapshotStore.stored(), state }),
  };

  // A client whose connector handlers are spies. Without `source` it reads the stored answer;
  // `source: null` builds it with no consent source and `writer: null` with no consent writer,
  // outside the configuration type.
  const client = (
    tag: string,
    options: {
      source?: TelemetryConsentSource | null;
      writer?: null;
      config?: Partial<TelemetryConfig>;
      connectors?: TelemetryConnector[];
      build?: BuildKind;
    } = {},
  ) => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    // Each value the source returned, kept without touching it: a spy would handle a returned
    // promise's rejection itself and hide whether the client does.
    const reads: unknown[] = [];
    const source: TelemetryConsentSource = () => {
      log.push(`${tag}:source`);
      const value = (options.source ?? answer.source)();
      reads.push(value);
      return value;
    };
    const onRecord = vi.fn((record: { name: string }) => {
      log.push(`${tag}:record:${record.name}`);
    });
    const onConsentChange = vi.fn((state: TelemetryConsentState) => {
      log.push(`${tag}:consent:${state}`);
    });
    const onIdentityChange = vi.fn((id: TelemetryUserId | undefined) => {
      log.push(`${tag}:identity:${id === undefined ? 'cleared' : 'set'}`);
    });
    const connectors = options.connectors ?? [{ onRecord, onConsentChange, onIdentityChange }];
    const consent = {
      ...(options.source === null ? {} : { consentSource: source }),
      ...(options.writer === null ? {} : { consentWriter: snapshotStore.consentWriter }),
      ...options.config?.consent,
    };
    const telemetry = createTelemetryWithBuildKind(
      { appName: 'app', appVersion: '1', autocapture: false, navigationCapture: false, verbose: true, connectors, ...options.config, consent } as TelemetryConfig,
      options.build ?? 'production',
    ).plugin(probe);
    built.push(telemetry);
    // The channel instance this client opened at start, if it opened one.
    let opened: StandInInstance | undefined;
    const start = telemetry.start;
    telemetry.start = () => {
      const before = channel.instances.length;
      try {
        return start();
      } finally {
        opened = channel.instances[before];
      }
    };
    const instance = () => opened;
    const record = (): Stamped | undefined => {
      const made = logEvent?.('probe');
      return made && { session: made.context_session_id, device: made.context_device_id };
    };
    // The application tells the client; the client's consent write stores the answer once the Web
    // Lock is granted, which the stand-in does here.
    const consentTo = (state: TelemetryConsentState) => {
      telemetry.setConsent(state);
      currentWebLocks()?.grantAll();
    };
    const connectorCalls = () =>
      onRecord.mock.calls.length + onConsentChange.mock.calls.length + onIdentityChange.mock.calls.length;
    return { telemetry, reads, record, consentTo, instance, onRecord, onConsentChange, onIdentityChange, connectorCalls };
  };

  const stored = () => ({
    device: storage.data.get(DEVICE_KEY),
    session: (JSON.parse(storage.data.get(SESSION_KEY) ?? 'null') as { id: string } | null)?.id,
  });
  // Every post made by one client's channel instance.
  const postsOf = (instance: StandInInstance | undefined) => channel.posts().filter((call) => call.instance === instance);
  return { log, storage, channel, answer, writes: snapshotStore.writes, client, stored, postsOf };
}

// A complete snapshot with the given state and empty markers.
const snap = (state: TelemetryConsentState): TelemetryConsentSnapshot => ({ state, revocation: '', reset: '' });

const seeded = () => ({ [DEVICE_KEY]: 'stored-device', [SESSION_KEY]: storedSession('stored-session', T0 - SECOND) });

// Real timers for one turn, so a rejection nobody handled would be reported by then.
async function settle() {
  vi.useRealTimers();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function watchUnhandled() {
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  return {
    unhandled,
    stop: () => process.off('unhandledRejection', unhandled),
  };
}

describe('the consent source option', () => {
  it('a client without application connectors never reads a source and records as without one', () => {
    const run = (withSource: boolean) => {
      const p = page();
      const reads = vi.fn((): TelemetryConsentSnapshot => snap('granted'));
      const writes = vi.fn();
      const c = p.client('a', {
        connectors: [],
        source: withSource ? reads : null,
        config: {
          url: 'https://collector.test/events',
          consent: withSource ? { consentWriter: writes } : {},
        },
      });
      c.telemetry.start();
      c.telemetry.logEvent('first');
      c.telemetry.setConsent('granted');
      c.telemetry.resetIdentity();
      c.telemetry.logEvent('second');
      vi.advanceTimersByTime(5 * SECOND);
      c.telemetry.destroy();
      built.splice(built.indexOf(c.telemetry), 1);
      const names = fetchMock.mock.calls.flatMap(
        (call) => (JSON.parse(String((call[1] as { body: string }).body)) as { records: { value: { name: string } }[] }).records.map((r) => r.value.name),
      );
      fetchMock.mockClear();
      return { reads: reads.mock.calls.length, writes: writes.mock.calls.length, sourceCalls: c.reads.length, names, channel: p.channel.calls.length };
    };
    const withSource = run(true);
    const without = run(false);
    expect(withSource.reads).toBe(0);
    expect(withSource.writes).toBe(0);
    expect(withSource.sourceCalls).toBe(0);
    expect(withSource.names).toContain('first');
    expect(withSource.names).toContain('second');
    expect(withSource.names).toEqual(without.names);
    expect(withSource.channel).toBe(0);
  });
});

describe('the read at start', () => {
  it('reads the source after the channel opens and before the store and the connectors', () => {
    const p = page(seeded());
    p.answer.write('granted');
    const c = p.client('a');
    c.telemetry.start();
    const firstStorage = p.log.findIndex((entry) => entry.startsWith('storage:'));
    expect(p.log.slice(0, firstStorage)).toEqual(['channel:construct', 'channel:listen', 'a:source']);
    expect(p.log.indexOf('a:consent:granted')).toBeGreaterThan(firstStorage);
    expect(c.reads).toHaveLength(1);
  });

  // A pair with no markers beside it is adopted only under a stored grant; under unknown counted as
  // granted the pair is kept when it is recorded with the current markers.
  it.each([
    ['granted', {}, {}],
    ['unknown', { unsetCountsAsGranted: true }, { [MARKERS_KEY]: storedMarkers('', '') }],
  ] as const)('a returning user whose source returns %s %o keeps the stored identifiers', (state, consent, markers) => {
    const p = page({ ...seeded(), ...markers });
    p.answer.write(state);
    const c = p.client('a', { config: { consent } });
    c.telemetry.start();
    expect(c.record()).toEqual({ session: 'stored-session', device: 'stored-device' });
    expect(c.onConsentChange.mock.calls).toEqual([['granted']]);
    expect(p.stored()).toEqual({ session: 'stored-session', device: 'stored-device' });
  });

  it('a source that returns granted with two non-empty markers keeps a stored session and device recorded with them', () => {
    const p = page({ ...seeded(), [MARKERS_KEY]: storedMarkers('rev-1', 'reset-1') });
    p.answer.write('granted');
    const c = p.client('a', { source: () => ({ state: 'granted', revocation: 'rev-1', reset: 'reset-1', extra: 1 }) as TelemetryConsentSnapshot });
    c.telemetry.start();
    expect(c.onConsentChange.mock.calls).toEqual([['granted']]);
    expect(c.onIdentityChange).not.toHaveBeenCalled();
    expect(c.record()).toEqual({ session: 'stored-session', device: 'stored-device' });
    expect(p.stored()).toEqual({ session: 'stored-session', device: 'stored-device' });
  });

  it('unknown holds records and denied drops them, and both remove the stored keys', () => {
    for (const state of ['unknown', 'denied'] as const) {
      const p = page(seeded());
      p.answer.write(state);
      const c = p.client('a');
      c.telemetry.start();
      expect(c.onConsentChange.mock.calls).toEqual([[state]]);
      expect(p.stored()).toEqual({ session: undefined, device: undefined });
      c.record();
      expect(c.onRecord).not.toHaveBeenCalled();
      c.consentTo('granted');
      currentMessageChannel()?.deliverAll();
      const passed = c.onRecord.mock.calls.map(([record]) => record.name);
      expect(passed.includes('probe')).toBe(state === 'unknown');
    }
  });

  it('replaces a grant set before start with the denial the source returns', () => {
    const p = page(seeded());
    const c = p.client('a');
    c.telemetry.identify('u');
    c.telemetry.setConsent('granted');
    // Another tab stored a denial before this tab's channel opened.
    p.answer.write('denied');
    c.telemetry.start();
    expect(c.reads).toHaveLength(1);
    expect(c.onConsentChange.mock.calls).toEqual([['denied']]);
    expect(c.onIdentityChange).not.toHaveBeenCalled();
    expect(p.stored()).toEqual({ session: undefined, device: undefined });
    const made = c.record();
    expect(made?.device).not.toBe('stored-device');
    expect(made?.session).not.toBe('stored-session');
    expect(c.onRecord).not.toHaveBeenCalled();
  });

  it('replaces a denial set before start with the grant the source returns', () => {
    const p = page(seeded());
    const c = p.client('a');
    c.telemetry.setConsent('denied');
    // Another tab stored a grant before this tab's channel opened.
    p.answer.write('granted');
    c.telemetry.start();
    expect(c.reads).toHaveLength(1);
    expect(c.onConsentChange.mock.calls).toEqual([['granted']]);
    expect(c.record()).toEqual({ session: 'stored-session', device: 'stored-device' });
    expect(p.stored()).toEqual({ session: 'stored-session', device: 'stored-device' });
    // The call before start is neither written nor announced.
    currentWebLocks()?.grantAll();
    expect(p.writes).toEqual([]);
    expect(p.postsOf(c.instance())).toEqual([]);
  });

  it('is run when the only call before start had an invalid value', () => {
    const p = page();
    p.answer.write('granted');
    const c = p.client('a');
    c.telemetry.setConsent('yes' as TelemetryConsentState);
    c.telemetry.start();
    expect(c.reads).toHaveLength(1);
    expect(c.onConsentChange.mock.calls).toEqual([['granted']]);
  });

  it('is run without BroadcastChannel, and its answer applied', () => {
    const p = page();
    vi.stubGlobal('BroadcastChannel', undefined);
    p.answer.write('granted');
    const c = p.client('a');
    c.telemetry.start();
    expect(c.reads).toHaveLength(1);
    expect(c.onConsentChange.mock.calls).toEqual([['granted']]);
    expect(p.channel.calls).toEqual([]);
  });

  it('a throw from the gate taking the answer reaches the caller of start, and nothing is posted', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.resetIdentity();
    const failure = new Error('gate failure');
    shared.failTake = failure;
    expect(() => c.telemetry.start()).toThrow(failure);
    expect(c.reads).toHaveLength(1);
    expect(p.channel.posts()).toEqual([]);
    shared.failTake = undefined;
  });

  it('a client destroyed before start reads nothing and opens no channel', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.destroy();
    expect(c.reads).toHaveLength(0);
    expect(p.channel.of('construct')).toEqual([]);
  });
});

describe('the user id after a denial read at start', () => {
  // The user id of each probe record the connector received, in order.
  const passedUserIds = (c: ReturnType<ReturnType<typeof page>['client']>) =>
    c.onRecord.mock.calls
      .map(([record]) => record as { name: string; context_user_id?: TelemetryUserId })
      .filter((record) => record.name === 'probe')
      .map((record) => record.context_user_id);

  it.each(['before', 'after'] as const)('an identify made %s start is removed from records after a later grant', (when) => {
    const p = page();
    p.answer.write('denied');
    const c = p.client('a');
    if (when === 'before') {
      c.telemetry.identify('u1');
    }
    c.telemetry.start();
    if (when === 'after') {
      c.telemetry.identify('u1');
    }
    c.consentTo('granted');
    c.record();
    expect(passedUserIds(c)).toEqual([undefined]);
    expect(c.onIdentityChange).not.toHaveBeenCalled();
  });

  it('an identify made after the grant is passed, and later records carry its id', () => {
    const p = page();
    p.answer.write('denied');
    const c = p.client('a');
    c.telemetry.start();
    c.telemetry.identify('u1');
    c.consentTo('granted');
    c.record();
    c.telemetry.identify('u2');
    c.record();
    // `u2` is another user than `u1`, so the identify is a reset first, and the record waits for
    // the write that stores it.
    currentWebLocks()?.grantAll();
    currentMessageChannel()?.deliverAll();
    expect(c.onIdentityChange.mock.calls).toEqual([[undefined], ['u2']]);
    expect(passedUserIds(c)).toEqual([undefined, 'u2']);
  });

  it('an identify of the same user after the grant is passed with no reset, and later records carry the id', () => {
    const p = page();
    p.answer.write('denied');
    const c = p.client('a');
    c.telemetry.start();
    c.telemetry.identify('u1');
    c.consentTo('granted');
    c.record();
    c.telemetry.identify('u1');
    c.record();
    expect(c.onIdentityChange.mock.calls).toEqual([['u1']]);
    expect(passedUserIds(c)).toEqual([undefined, 'u1']);
  });

  it('another user identified after the denial: the reset it implies does not let the new id through', () => {
    const p = page();
    p.answer.write('denied');
    const c = p.client('a');
    c.telemetry.identify('u0');
    c.telemetry.start();
    c.telemetry.identify('u1');
    c.consentTo('granted');
    c.record();
    expect(c.onIdentityChange.mock.calls).toEqual([[undefined]]);
    expect(passedUserIds(c)).toEqual([undefined]);
  });

  // The browser throttled the timers, so the grant runs its own stale check first.
  it.each(['denied', 'granted'] as const)('a grant whose own stale check reads %s removes the id', (state) => {
    const p = page();
    p.answer.write('denied');
    const c = p.client('a');
    c.telemetry.start();
    c.telemetry.identify('u1');
    vi.clearAllTimers();
    vi.advanceTimersByTime(40 * SECOND);
    p.answer.write(state);
    c.consentTo('granted');
    expect(c.reads.length).toBeGreaterThan(1);
    c.record();
    expect(c.onConsentChange.mock.calls).toEqual([['denied'], ['granted']]);
    expect(passedUserIds(c)).toEqual([undefined]);
    expect(c.onIdentityChange).not.toHaveBeenCalled();
  });

  it('a grant discarded for a denial its own stale check learned of, then a new grant: the id is removed', () => {
    const p = page();
    let answer: TelemetryConsentSnapshot | undefined = { state: 'granted', revocation: 'rev-1', reset: '' };
    const c = p.client('a', { source: () => answer ?? p.answer.source() });
    c.telemetry.start();
    c.telemetry.identify('u1');
    vi.clearAllTimers();
    vi.advanceTimersByTime(40 * SECOND);
    answer = { ...answer, state: 'denied', revocation: 'rev-2' };
    c.telemetry.setConsent('granted');
    currentWebLocks()?.grantAll();
    expect(c.onConsentChange.mock.calls).toEqual([['granted'], ['denied']]);
    c.telemetry.setConsent('granted');
    currentWebLocks()?.grantAll();
    c.record();
    expect(c.onConsentChange.mock.calls).toEqual([['granted'], ['denied'], ['granted']]);
    expect(passedUserIds(c)).toEqual([undefined]);
    expect(c.onIdentityChange.mock.calls).toEqual([['u1']]);
  });

  it('a record held while consent is unknown after the denial is released without the id', () => {
    const p = page();
    p.answer.write('denied');
    const c = p.client('a');
    c.telemetry.start();
    c.telemetry.identify('u1');
    c.consentTo('unknown');
    c.record();
    c.consentTo('granted');
    currentMessageChannel()?.deliverAll();
    expect(passedUserIds(c)).toEqual([undefined]);
  });

  it('a denial read at start with both markers removes the id when a consent check finds the grant', () => {
    const p = page();
    let answer: TelemetryConsentSnapshot = { state: 'denied', revocation: 'rev-1', reset: 'reset-1' };
    const c = p.client('a', { source: () => answer });
    c.telemetry.start();
    c.telemetry.identify('u1');
    answer = { ...answer, state: 'granted' };
    vi.advanceTimersByTime(SECOND);
    expect(c.onConsentChange.mock.calls).toEqual([['denied'], ['granted']]);
    c.record();
    expect(passedUserIds(c)).toEqual([undefined]);
    expect(c.onIdentityChange).not.toHaveBeenCalled();
  });

  it('a source that throws at start pauses: the id reaches no connector and the stored identifiers stay', () => {
    const p = page(seeded());
    const c = p.client('a', {
      source: () => {
        throw new Error('stored answer unreadable');
      },
    });
    c.telemetry.start();
    c.telemetry.identify('u1');
    c.consentTo('granted');
    c.record();
    currentMessageChannel()?.deliverAll();
    expect(c.onConsentChange.mock.calls).toEqual([['unknown']]);
    expect(c.onRecord).not.toHaveBeenCalled();
    expect(c.onIdentityChange).not.toHaveBeenCalled();
    expect(p.stored()).toEqual({ session: 'stored-session', device: 'stored-device' });
  });

  // `during` identifies while the client is paused, `after` once the check has found the denial.
  it.each([
    ['during', false],
    ['after', false],
    ['during', true],
    ['after', true],
  ] as const)('a denial found by the check that ends a pause at start removes an id given %s it, unsetCountsAsGranted %s', (when, unsetCountsAsGranted) => {
    const p = page();
    p.answer.write('denied');
    let failing = true;
    const c = p.client('a', {
      source: () => {
        if (failing) {
          throw new Error('stored answer unreadable');
        }
        return p.answer.source();
      },
      config: { consent: { unsetCountsAsGranted } },
    });
    c.telemetry.start();
    if (when === 'during') {
      c.telemetry.identify('u1');
    }
    failing = false;
    vi.advanceTimersByTime(SECOND);
    expect(c.onConsentChange.mock.calls).toEqual([['unknown'], ['denied']]);
    if (when === 'after') {
      c.telemetry.identify('u1');
    }
    c.consentTo('granted');
    c.record();
    expect(passedUserIds(c)).toEqual([undefined]);
    expect(c.onIdentityChange).not.toHaveBeenCalled();
  });

  it.each(['denied', 'granted'] as const)('a missed denial the first check finds, with %s stored, removes the id', (state) => {
    const p = page();
    p.answer.write('granted');
    let answer: TelemetryConsentSnapshot | undefined;
    const c = p.client('a', { source: () => answer ?? p.answer.source() });
    c.telemetry.start();
    c.telemetry.identify('u1');
    answer = { ...p.answer.read(), state, revocation: 'rev-1' };
    vi.advanceTimersByTime(SECOND);
    if (state === 'denied') {
      c.telemetry.identify('u1');
      answer = { ...answer, state: 'granted' };
      vi.advanceTimersByTime(SECOND);
    }
    expect(c.onConsentChange.mock.calls).toEqual([['granted'], ['denied'], ['granted']]);
    c.record();
    expect(passedUserIds(c)).toEqual([undefined]);
    expect(c.onIdentityChange.mock.calls).toEqual([['u1']]);
  });

  it('an incomplete snapshot at start locks the gate: no record and no id after a grant', () => {
    const p = page();
    let answer = { state: 'granted' } as TelemetryConsentSnapshot;
    const c = p.client('a', { source: () => answer });
    c.telemetry.start();
    c.telemetry.identify('u1');
    answer = snap('granted');
    c.consentTo('granted');
    vi.advanceTimersByTime(SECOND);
    c.record();
    currentMessageChannel()?.deliverAll();
    expect(c.onConsentChange.mock.calls).toEqual([['denied']]);
    expect(c.onRecord).not.toHaveBeenCalled();
    expect(c.onIdentityChange).not.toHaveBeenCalled();
  });

  it('with unsetCountsAsGranted on, a denial read at start removes the id once consent is unknown again', () => {
    const p = page();
    p.answer.write('denied');
    const c = p.client('a', { config: { consent: { unsetCountsAsGranted: true } } });
    c.telemetry.start();
    c.telemetry.identify('u1');
    c.consentTo('unknown');
    c.record();
    c.telemetry.identify('u1');
    c.record();
    expect(passedUserIds(c)).toEqual([undefined, 'u1']);
  });

  it.each(['granted', 'unknown'] as const)('a source that returns %s at start removes nothing', (state) => {
    const p = page();
    p.answer.write(state);
    const c = p.client('a');
    c.telemetry.identify('u1');
    c.telemetry.start();
    c.record();
    c.consentTo('granted');
    currentMessageChannel()?.deliverAll();
    expect(c.onIdentityChange.mock.calls).toEqual([['u1']]);
    expect(passedUserIds(c)).toEqual(['u1']);
  });

  it('a denial set before start still removes the id when the source returns granted', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.identify('u1');
    c.telemetry.setConsent('denied');
    p.answer.write('granted');
    c.telemetry.start();
    c.record();
    expect(passedUserIds(c)).toEqual([undefined]);
    expect(c.onIdentityChange).not.toHaveBeenCalled();
  });

  it('a locked client passes no record after a grant, with or without an id', () => {
    const p = page();
    const c = p.client('a', { source: null });
    c.telemetry.start();
    c.telemetry.identify('u1');
    c.telemetry.setConsent('granted');
    c.record();
    expect(c.onRecord).not.toHaveBeenCalled();
    expect(c.onIdentityChange).not.toHaveBeenCalled();
  });
});

const failingSources: [string, () => unknown][] = [
  ['throws', () => {
    throw new Error('stored answer unreadable');
  }],
  ['returns undefined', () => undefined],
  ["returns 'granted' as a bare string", () => 'granted'],
  ['returns an object without a state', () => ({ revocation: '', reset: '' })],
  ["returns an object whose state is 'yes'", () => ({ state: 'yes', revocation: '', reset: '' })],
  ['returns a promise of a granted snapshot', () => Promise.resolve(snap('granted'))],
  ['returns a promise that rejects', () => Promise.reject(new Error('read later'))],
];

describe.each([false, true])('a failing source pauses the gate, unsetCountsAsGranted %s', (unsetCountsAsGranted) => {
  it.each(failingSources)('at start, a source that %s', async (_name, failing) => {
    const watch = watchUnhandled();
    const p = page(seeded());
    const c = p.client('a', { source: failing as TelemetryConsentSource, config: { consent: { unsetCountsAsGranted } } });
    expect(() => c.telemetry.start()).not.toThrow();
    expect(c.onConsentChange.mock.calls).toEqual([['unknown']]);
    // The seeded identifiers are neither read nor removed.
    expect(p.stored()).toEqual({ session: 'stored-session', device: 'stored-device' });
    expect(p.storage.calls).toEqual([]);
    await settle();
    watch.stop();
    expect(watch.unhandled).not.toHaveBeenCalled();
  });

  it.each(failingSources)('on a consent message, a source that %s', async (_name, failing) => {
    const watch = watchUnhandled();
    const p = page();
    const a = p.client('a');
    let fail = false;
    const b = p.client('b', {
      source: () => (fail ? (failing() as TelemetryConsentSnapshot) : p.answer.read()),
      config: { consent: { unsetCountsAsGranted } },
    });
    a.telemetry.start();
    b.telemetry.start();
    const before = b.onConsentChange.mock.calls.at(-1)?.[0];
    expect(before).toBe(unsetCountsAsGranted ? 'granted' : 'unknown');
    fail = true;
    a.consentTo('granted');
    expect(p.stored().device).toBeDefined();
    const storedBefore = p.stored();
    expect(() => p.channel.deliverAll()).not.toThrow();
    // The pause: connectors are told unknown, and the stored identifiers are left as they were.
    expect(b.onConsentChange).toHaveBeenLastCalledWith('unknown');
    expect(p.stored()).toEqual(storedBefore);
    expect(p.postsOf(b.instance())).toEqual([]);
    await settle();
    watch.stop();
    expect(watch.unhandled).not.toHaveBeenCalled();
  });
});

it('a source that returns an object whose `then` getter throws pauses the client and throws nothing', () => {
  const { telemetry, calls, answer } = connectedClient({ answer: sharedAnswer({ state: 'granted' }) });
  answer.failReads({
    get then() {
      throw new Error('then');
    },
  });
  expect(() => telemetry.start()).not.toThrow();
  telemetry.logEvent('dropped');
  // A failed read is a pause: connectors are told unknown, never denied, and the record is dropped.
  expect(calls).toEqual([{ kind: 'consent', state: 'unknown' }]);
  telemetry.destroy();
});

describe('calls the source makes while it runs', () => {
  it.each(['denied', 'unknown', 'granted'] as const)(
    'a record the source makes at start is kept from connectors, after a grant set before start, source answers %s',
    (answer) => {
      const p = page();
      const ref: { c?: ReturnType<typeof p.client> } = {};
      ref.c = p.client('a', {
        source: () => {
          ref.c?.telemetry.logEvent('made_inside_source');
          return snap(answer);
        },
      });
      const c = ref.c;
      c.telemetry.identify('user-a');
      c.telemetry.setConsent('granted');
      c.telemetry.start();
      expect(c.onConsentChange.mock.calls).toEqual([[answer]]);
      expect(c.onRecord.mock.calls.map(([record]) => record.name)).not.toContain('made_inside_source');
      // The first connector call is the consent state from the start pass, not a record.
      expect(c.onConsentChange.mock.invocationCallOrder[0]).toBeLessThan(
        Math.min(...c.onRecord.mock.invocationCallOrder, Number.POSITIVE_INFINITY),
      );
      c.consentTo('granted');
      c.record();
      expect(c.onRecord.mock.calls.map(([record]) => record.name)).not.toContain('made_inside_source');
    },
  );

  it('a record the source makes at start with no state set before start is not held for a later grant', () => {
    const p = page();
    const ref: { c?: ReturnType<typeof p.client> } = {};
    ref.c = p.client('a', {
      source: () => {
        ref.c?.telemetry.logEvent('made_inside_source');
        return snap('unknown');
      },
    });
    const c = ref.c;
    c.telemetry.start();
    c.consentTo('granted');
    expect(c.onRecord.mock.calls.map(([record]) => record.name)).not.toContain('made_inside_source');
  });

  it.each(['denied', 'unknown', 'granted'] as const)(
    'an identify the source makes at start is handled as one made before start, source answers %s',
    (answer) => {
      const p = page();
      const ref: { c?: ReturnType<typeof p.client> } = {};
      // The source identifies at its first read, the read at start.
      let reads = 0;
      ref.c = p.client('a', {
        source: () => {
          reads += 1;
          if (reads === 1) {
            ref.c?.telemetry.identify('user-b');
          }
          return snap(answer);
        },
      });
      const c = ref.c;
      c.telemetry.identify('user-a');
      c.telemetry.setConsent('granted');
      c.telemetry.start();
      expect(c.onConsentChange.mock.calls).toEqual([[answer]]);
      // Passed only under a grant, after the consent state, and only the latest identity.
      expect(c.onIdentityChange.mock.calls).toEqual(answer === 'granted' ? [['user-b']] : []);
      if (answer === 'granted') {
        expect(c.onConsentChange.mock.invocationCallOrder[0]).toBeLessThan(c.onIdentityChange.mock.invocationCallOrder[0]);
      }
    },
  );

  it('a reset the source makes at start clears the identity kept before start and passes nothing before the consent state', () => {
    const p = page();
    const ref: { c?: ReturnType<typeof p.client> } = {};
    ref.c = p.client('a', {
      source: () => {
        ref.c?.telemetry.resetIdentity();
        return snap('granted');
      },
    });
    const c = ref.c;
    c.telemetry.identify('user-a');
    c.telemetry.setConsent('granted');
    c.telemetry.start();
    expect(c.onConsentChange.mock.calls).toEqual([['granted']]);
    expect(c.onIdentityChange.mock.calls.flat()).not.toContain('user-a');
    for (const order of c.onIdentityChange.mock.invocationCallOrder) {
      expect(c.onConsentChange.mock.invocationCallOrder[0]).toBeLessThan(order);
    }
  });

  it('a consent call the source makes at start reaches no connector: connectors learn the state once, from the start pass', () => {
    const p = page();
    const ref: { c?: ReturnType<typeof p.client> } = {};
    ref.c = p.client('a', {
      source: () => {
        ref.c?.telemetry.setConsent('granted');
        return snap('denied');
      },
    });
    const c = ref.c;
    c.telemetry.start();
    expect(c.onConsentChange.mock.calls).toEqual([['denied']]);
    expect(c.onRecord).not.toHaveBeenCalled();
  });

  it('a record the source makes on a consent message follows the state before the read', () => {
    const p = page();
    const a = p.client('a');
    let armed = false;
    const ref: { b?: ReturnType<typeof p.client> } = {};
    ref.b = p.client('b', {
      source: () => {
        if (armed) {
          ref.b?.telemetry.logEvent('made_inside_source');
        }
        return p.answer.read();
      },
    });
    const b = ref.b;
    a.telemetry.start();
    b.telemetry.start();
    armed = true;
    a.consentTo('granted');
    p.channel.deliverAll();
    currentMessageChannel()?.deliverAll();
    expect(b.onRecord.mock.calls.map(([record]) => record.name)).toContain('made_inside_source');
    expect(b.onConsentChange.mock.calls.at(-1)).toEqual(['granted']);
  });

  it('a consent call is applied first and the source answer after it, at start', () => {
    const p = page();
    const ref: { c?: ReturnType<typeof p.client> } = {};
    ref.c = p.client('a', {
      source: () => {
        ref.c?.telemetry.setConsent('denied');
        return snap('granted');
      },
    });
    const c = ref.c;
    c.telemetry.start();
    expect(c.onConsentChange.mock.calls.at(-1)).toEqual(['granted']);
    c.record();
    expect(c.onRecord.mock.calls.map(([record]) => record.name)).toContain('probe');
  });

  it('a consent call is applied first and the source answer after it, on a consent message, with nothing posted', () => {
    const p = page();
    const a = p.client('a');
    let armed = false;
    const ref: { b?: ReturnType<typeof p.client> } = {};
    ref.b = p.client('b', {
      source: () => {
        if (armed) {
          ref.b?.telemetry.setConsent('denied');
          return snap('granted');
        }
        return p.answer.read();
      },
    });
    const b = ref.b;
    a.telemetry.start();
    b.telemetry.start();
    armed = true;
    a.consentTo('granted');
    p.channel.deliverAll();
    expect(b.onConsentChange.mock.calls.map(([state]) => state)).toEqual(['unknown', 'denied', 'granted']);
    expect(p.postsOf(b.instance())).toEqual([]);
  });

  it('a destroy at start leaves the answer unapplied, installs no listener and throws nothing', () => {
    const p = page();
    const listeners = vi.spyOn(window, 'addEventListener');
    const ref: { c?: ReturnType<typeof p.client> } = {};
    ref.c = p.client('a', {
      source: () => {
        ref.c?.telemetry.destroy();
        return snap('granted');
      },
    });
    expect(() => ref.c?.telemetry.start()).not.toThrow();
    expect(ref.c.onConsentChange).not.toHaveBeenCalled();
    expect(listeners.mock.calls.map(([type]) => type)).not.toContain('pagehide');
  });

  it.each([
    ['returns granted', (): unknown => snap('granted')],
    ['throws', (): unknown => {
      throw new Error('after destroy');
    }],
    ['returns a promise that rejects', (): unknown => Promise.reject(new Error('after destroy'))],
  ])('a destroy, then a source that %s: nothing is applied afterwards, at start and on a message', async (_name, then) => {
    const watch = watchUnhandled();
    // At start.
    {
      const p = page();
      const after = { connector: -1, storage: -1 };
      const ref: { c?: ReturnType<typeof p.client> } = {};
      ref.c = p.client('a', {
        source: () => {
          ref.c?.telemetry.destroy();
          after.connector = ref.c?.connectorCalls() ?? -1;
          after.storage = p.storage.calls.length;
          return then() as TelemetryConsentSnapshot;
        },
      });
      expect(() => ref.c?.telemetry.start()).not.toThrow();
      expect(ref.c.connectorCalls()).toBe(after.connector);
      expect(p.storage.calls).toHaveLength(after.storage);
    }
    // On a consent message.
    {
      const p = page();
      const a = p.client('a');
      let armed = false;
      const ref: { b?: ReturnType<typeof p.client> } = {};
      ref.b = p.client('b', {
        source: () => {
          if (!armed) {
            return p.answer.read();
          }
          ref.b?.telemetry.destroy();
          return then() as TelemetryConsentSnapshot;
        },
      });
      a.telemetry.start();
      ref.b.telemetry.start();
      armed = true;
      a.consentTo('granted');
      expect(() => p.channel.deliverAll()).not.toThrow();
      // The read that called destroy applies nothing. Destroy ran after that check and applied one read
      // of its own, once; nothing follows.
      const second = _name === 'returns granted' ? 'granted' : 'unknown';
      expect(ref.b.onConsentChange.mock.calls).toEqual([['unknown'], [second]]);
      const calls = ref.b.connectorCalls();
      const reads = ref.b.reads.length;
      // The destroyed client touches browser storage no more, whatever it is asked.
      const storageCalls = p.storage.calls.length;
      ref.b.telemetry.setConsent('granted');
      ref.b.telemetry.identify('late');
      ref.b.telemetry.resetIdentity();
      ref.b.record();
      expect(p.storage.calls).toHaveLength(storageCalls);
      expect(ref.b.connectorCalls()).toBe(calls);
      a.consentTo('denied');
      p.channel.deliverAll();
      expect(ref.b.connectorCalls()).toBe(calls);
      expect(ref.b.reads).toHaveLength(reads);
    }
    await settle();
    watch.stop();
    expect(watch.unhandled).not.toHaveBeenCalled();
  });
});

// The four causes: each in both builds, with the channel stand-in present.
const lockCauses: {
  cause: ConsentLockCause;
  options: (p: ReturnType<typeof page>) => Parameters<ReturnType<typeof page>['client']>[1];
  prepare?: () => void;
  readsAtStart: number;
}[] = [
  { cause: 'no-source', options: () => ({ source: null }), readsAtStart: 0 },
  { cause: 'no-writer', options: () => ({ writer: null }), readsAtStart: 0 },
  { cause: 'no-web-locks', options: () => ({}), prepare: removeWebLocks, readsAtStart: 0 },
  {
    cause: 'incomplete-snapshot',
    options: () => ({ source: () => ({ state: 'granted', reset: '' }) as unknown as TelemetryConsentSnapshot }),
    readsAtStart: 1,
  },
];

describe.each<BuildKind>(['development', 'production'])('a locked gate (%s)', (build) => {
  const consentNotices = () =>
    infos.mock.calls.map((call: unknown[]) => String(call[0])).filter((text: string) => /consent/i.test(text));

  it.each(lockCauses)('cause $cause: denied once, then nothing, one lock notice naming it', ({ cause, options, prepare, readsAtStart }) => {
    prepare?.();
    const p = page(seeded());
    const c = p.client('a', { ...options(p), build, config: { consent: { unsetCountsAsGranted: true } } });
    infos.mockClear();
    c.telemetry.start();
    c.record();
    c.telemetry.identify('u');
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.record();
    vi.advanceTimersByTime(5 * SECOND);
    expect(c.onConsentChange.mock.calls).toEqual([['denied']]);
    expect(c.onRecord).not.toHaveBeenCalled();
    expect(c.onIdentityChange).not.toHaveBeenCalled();
    expect(consentNotices()).toEqual(build === 'development' ? [`[telemetry:dev] ${lockNotice(cause)}`] : []);
    expect(infos.mock.calls.flat().join(' ')).not.toContain('records for connectors');
    expect(p.writes).toEqual([]);
    expect(c.reads).toHaveLength(readsAtStart);
    expect(p.channel.posts()).toEqual([]);
    expect(p.stored()).toEqual({ session: undefined, device: undefined });
    if (cause === 'incomplete-snapshot') {
      // The channel opened for the read at start is closed at once.
      expect(p.channel.of('construct')).toHaveLength(1);
      expect(p.channel.of('close')).toHaveLength(1);
      expect(c.instance()?.closed).toBe(true);
    } else {
      expect(p.channel.calls).toEqual([]);
    }
  });

  it('the lock notice for each cause is one sentence naming it', () => {
    for (const { cause } of lockCauses) {
      expect(lockNotice(cause)).toMatch(
        /^Application connectors are configured (without consent\.consentSource|without consent\.consentWriter|in a browser without the Web Locks API|but the consent source returned a snapshot without both markers at start), so the effective consent state is denied: connectors receive the denied state once at start, and after that no record, no identity change and no consent change\.$/,
      );
    }
  });

  it('consent and reset calls before start post nothing after it', () => {
    const p = page();
    const c = p.client('a', { source: null, build });
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    expect(p.channel.posts()).toEqual([]);
    expect(p.channel.calls).toEqual([]);
    expect(c.onConsentChange.mock.calls).toEqual([['denied']]);
  });

  it('a destroy after start, or of a client never started, constructs and closes no channel', () => {
    for (const startFirst of [true, false]) {
      const p = page();
      const c = p.client('a', { source: null, build });
      if (startFirst) {
        c.telemetry.start();
      }
      expect(() => c.telemetry.destroy()).not.toThrow();
      expect(p.channel.calls).toEqual([]);
      expect(c.reads).toHaveLength(0);
    }
  });
});

describe('a change in one tab takes effect in the others', () => {
  // Two started clients on the page's stored answer, the second making one record that waits.
  const twoTabs = (options: { b?: Partial<TelemetryConfig> } = {}) => {
    const p = page();
    const a = p.client('a');
    const b = p.client('b', { config: options.b });
    a.telemetry.start();
    b.telemetry.start();
    return { p, a, b };
  };

  it('a grant: one read, the change and then what was held, the stored pair taken over, nothing posted', () => {
    const { p, a, b } = twoTabs();
    b.record();
    b.reads.length = 0;
    a.consentTo('granted');
    const pair = p.stored();
    expect(pair.device).toBeDefined();
    p.log.length = 0;
    p.channel.deliverAll();
    // One read on the message; the release portion that passes what was held reads once more.
    expect(b.reads).toHaveLength(1);
    currentMessageChannel()?.deliverAll();
    expect(b.reads).toHaveLength(2);
    expect(p.log.filter((entry) => entry.startsWith('b:consent') || entry.startsWith('b:record'))).toEqual([
      'b:consent:granted',
      'b:record:session_start',
      'b:record:probe',
    ]);
    expect(b.record()).toEqual(pair);
    expect(p.postsOf(b.instance())).toEqual([]);
  });

  it('a denial: the change to denied and both keys removed', () => {
    const { p, a, b } = twoTabs();
    a.consentTo('granted');
    p.channel.deliverAll();
    a.consentTo('denied');
    p.channel.deliverAll();
    expect(b.onConsentChange).toHaveBeenLastCalledWith('denied');
    expect(p.stored()).toEqual({ session: undefined, device: undefined });
  });

  it('unknown stored, read with unsetCountsAsGranted on by a denied tab: granted, and its identifiers written', () => {
    const p = page();
    const a = p.client('a');
    const b = p.client('b', { config: { consent: { unsetCountsAsGranted: true } } });
    a.telemetry.start();
    p.answer.write('denied');
    b.telemetry.start();
    p.channel.deliverAll();
    expect(b.onConsentChange.mock.calls).toEqual([['denied']]);
    a.consentTo('unknown');
    p.channel.deliverAll();
    expect(b.onConsentChange).toHaveBeenLastCalledWith('granted');
    const pair = b.record();
    expect(p.stored()).toEqual(pair);
    expect(pair?.device).toBeDefined();
  });

  it('three consent messages make three reads', () => {
    const { p, a, b } = twoTabs();
    b.reads.length = 0;
    a.consentTo('granted');
    a.consentTo('denied');
    a.consentTo('granted');
    p.channel.deliverAll();
    expect(b.reads).toHaveLength(3);
  });

  it('a forged consent message with the answer unchanged makes each client read and passes nothing', () => {
    const { p, a, b } = twoTabs();
    for (const c of [a, b]) {
      c.reads.length = 0;
    }
    const calls = [a.connectorCalls(), b.connectorCalls()];
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    script.postMessage({ kind: 'consent', state: 'granted' });
    p.channel.deliverAll();
    expect(a.reads).toHaveLength(1);
    expect(b.reads).toHaveLength(1);
    expect([a.connectorCalls(), b.connectorCalls()]).toEqual(calls);
  });

  // cpt-frontx-telemetry-dod-consent-source-markers
  it('a denial and a grant at once are read as granted twice, and the missed denial is passed before the grant', () => {
    const { p, a, b } = twoTabs();
    b.reads.length = 0;
    a.consentTo('denied');
    a.consentTo('granted');
    p.channel.deliverAll();
    expect(b.reads).toHaveLength(2);
    // The denial made a new revocation marker, which the grant kept.
    const [first, second] = b.reads as TelemetryConsentSnapshot[];
    expect(first.state).toBe('granted');
    expect(first.reset).toBe('');
    expect(first.revocation).not.toBe('');
    expect(second).toEqual(first);
    expect(b.onConsentChange.mock.calls.map(([state]) => state)).toEqual(['unknown', 'denied', 'granted']);
  });
});

describe('one read of the source', () => {
  // cpt-frontx-telemetry-dod-consent-source-failing
  const throwing = (key: string) => {
    const value = { state: 'granted', revocation: 'r0', reset: 'x0' } as Record<string, unknown>;
    Object.defineProperty(value, key, {
      get: () => {
        throw new Error(`${key} getter failed`);
      },
    });
    return value;
  };

  it.each([['state'], ['revocation'], ['reset'], ['then']])('a %s getter that throws is a failed read, not a throw', (key) => {
    const source = () => throwing(key) as never;
    expect(readConsentSource(source, { isDestroyed: () => false })).toEqual({ kind: 'failed' });
  });
});
