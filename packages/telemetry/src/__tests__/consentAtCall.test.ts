// The store at the call of an own denial or an own reset, before the write asks for its lock:
// cpt-frontx-telemetry-dod-consent-source-store-at-call. The Web Locks stand-in grants nothing until
// a test grants it, so "the lock was never granted" is a page that unloaded right after the call.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { LogEvent, TelemetryConfig, TelemetryConsentSnapshot, TelemetryPlugin } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn, storedMarkers, storedSession } from './helpers/storageStandIn';
import { currentWebLocks, removeWebLocks } from './helpers/webLocks';

const baseConfig: TelemetryConfig = {
  appName: 'app',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
};

const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  for (const method of ['info', 'groupCollapsed', 'log', 'groupEnd', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    try {
      telemetry.destroy();
    } catch {
      // Nothing to judge in teardown.
    }
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Pair = { session: unknown; device: unknown };

// One browser: a stored answer, browser storage and a tab channel that every client shares.
function browser(initial: Partial<TelemetryConsentSnapshot> = { state: 'granted', revocation: 'r0', reset: 'x0' }) {
  const answer = sharedAnswer(initial);
  const storage = storageStandIn();
  vi.stubGlobal('localStorage', storage.storage);
  const channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);

  const client = (options: { connector?: Partial<TelemetryConnector>; source?: () => unknown } = {}) => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    const records: { name: string; pair: Pair }[] = [];
    const states: TelemetryConsentState[] = [];
    const identities: unknown[] = [];
    const cleared: string[] = [];
    const connector: TelemetryConnector = {
      onRecord: (record) =>
        void records.push({ name: record.name, pair: { session: record.context_session_id, device: record.context_device_id } }),
      onConsentChange: (state) => void states.push(state),
      onIdentityChange: (id) => void identities.push(id),
      ...options.connector,
    };
    const telemetry = createTelemetryWithBuildKind(
      {
        ...baseConfig,
        connectors: [connector],
        consent: consentOptions({
          consentSource: (options.source ?? answer.consentSource) as typeof answer.consentSource,
          consentWriter: answer.consentWriter,
        }),
        onIdentityCleared: ({ reason }) => void cleared.push(reason),
      },
      'production',
    ).plugin(probe);
    built.push(telemetry);
    const record = (name: string) => {
      logEvent?.(name);
      return records.find((entry) => entry.name === name)?.pair;
    };
    const names = () => records.map((entry) => entry.name).filter((name) => name !== 'session_start');
    return { telemetry, records, states, identities, cleared, record, names };
  };

  const posts = () => channel.posts().map((call) => call.value);
  return { answer, storage, channel, client, posts };
}

const pending = () => currentWebLocks()?.pending() ?? 0;

describe('a denial is stored at its call', () => {
  // cpt-frontx-telemetry-dod-consent-source-store-at-call
  it('holds denied and a new revocation marker before any lock is granted', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    expect(pending()).toBe(1);
    expect(b.answer.stored().state).toBe('denied');
    expect(b.answer.stored().revocation).not.toBe('r0');
    expect(b.answer.stored().revocation).not.toBe('');
    expect(b.answer.stored().reset).toBe('x0');
    // The tab message follows the write under the lock.
    expect(b.posts()).toEqual([]);
  });

  it('a reloaded page over the stored answer starts denied, delivers nothing and takes no pair from before the denial', () => {
    const b = browser();
    const first = b.client();
    first.telemetry.start();
    const before = first.record('before') as Pair;
    expect(before.session).toBeDefined();
    first.telemetry.setConsent('denied');
    // The page unloads: its lock is never granted.
    expect(pending()).toBe(1);

    const reloaded = b.client();
    reloaded.telemetry.start();
    expect(reloaded.states).toEqual(['denied']);
    reloaded.record('after');
    expect(reloaded.names()).toEqual([]);
    expect(b.answer.stored().state).toBe('denied');
    // A grant in the reloaded page makes a pair of its own.
    reloaded.telemetry.setConsent('granted');
    currentWebLocks()?.grantNext(undefined);
    settle();
    const after = reloaded.record('granted later') as Pair;
    expect(after.session).not.toBe(before.session);
    expect(after.device).not.toBe(before.device);
  });

  it("another live tab's consent check applies the denial though the first tab's lock was never granted", () => {
    const b = browser();
    const a = b.client();
    const other = b.client();
    a.telemetry.start();
    other.telemetry.start();
    expect(other.states).toEqual(['granted']);
    a.telemetry.setConsent('denied');
    // The other tab's backup check.
    vi.advanceTimersByTime(1000);
    expect(other.states).toEqual(['granted', 'denied']);
    expect(other.cleared).toEqual(['consent-revoked']);
    expect(pending()).toBeGreaterThan(0);
  });

  it('the write under the lock stores nothing more when the stored answer still holds the change, and announces it', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    const stored = b.answer.stored();
    expect(b.answer.writes).toHaveLength(1);
    settle();
    expect(b.answer.writes).toHaveLength(1);
    expect(b.answer.stored()).toEqual(stored);
    expect(b.posts()).toEqual([{ kind: 'consent' }]);
  });

  it('the tab takes its own marker as applied: the page-hide pass and the check apply nothing again, and a later grant is stored', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    window.dispatchEvent(new Event('pagehide'));
    expect(c.cleared).toEqual([]);
    settle();
    vi.advanceTimersByTime(1000);
    expect(c.cleared).toEqual([]);
    expect(c.states).toEqual(['granted', 'denied']);
    const marker = b.answer.stored().revocation;
    c.telemetry.setConsent('granted');
    settle();
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: marker, reset: 'x0' });
  });

  it('a writer that throws at the call leaves an unsaved change, stored at the next successful check', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    b.answer.failWrites(true);
    c.telemetry.setConsent('denied');
    expect(b.answer.stored().state).toBe('granted');
    // The write under the lock fails too.
    settle();
    expect(b.answer.stored().state).toBe('granted');
    expect(c.states).toEqual(['granted', 'denied']);
    b.answer.failWrites(false);
    vi.advanceTimersByTime(1000);
    settle();
    expect(b.answer.stored().state).toBe('denied');
    expect(b.answer.stored().revocation).not.toBe('r0');
  });

  it('a read that fails at the call stores nothing there; the write under the lock stores the change', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    b.answer.failReads('throw');
    c.telemetry.setConsent('denied');
    expect(b.answer.writes).toEqual([]);
    b.answer.restoreReads();
    settle();
    expect(b.answer.stored().state).toBe('denied');
  });

  it('a grant and a change to unknown are not stored at the call', () => {
    const b = browser({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = b.client();
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    expect(b.answer.writes).toEqual([]);
    settle();
    expect(b.answer.stored().state).toBe('granted');
    c.telemetry.setConsent('unknown');
    expect(b.answer.stored().state).toBe('granted');
    settle();
    expect(b.answer.stored().state).toBe('unknown');
  });

  it('a denial over the stored denial the tab started under stores one new marker at the call; one over a denial it knows stores nothing', () => {
    const b = browser({ state: 'denied', revocation: 'r1', reset: 'x0' });
    const c = b.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    const stored = b.answer.stored();
    expect(stored).toEqual({ state: 'denied', revocation: expect.any(String), reset: 'x0' });
    expect(stored.revocation).not.toBe('r1');
    c.telemetry.setConsent('denied');
    settle();
    c.telemetry.setConsent('denied');
    settle();
    expect(b.answer.writes).toEqual([stored]);
  });

  it('a denial a connector handler asks for is stored right after the operation that runs it, and not announced', () => {
    const b = browser();
    const c = b.client({
      connector: {
        onIdentityChange: (id) => {
          if (id === 'u') {
            c.telemetry.setConsent('denied');
          }
        },
      },
    });
    c.telemetry.start();
    c.telemetry.identify('u');
    expect(b.answer.stored().state).toBe('denied');
    expect(pending()).toBe(1);
    settle();
    expect(b.answer.writes).toHaveLength(1);
    expect(b.posts()).toEqual([]);
  });

  it('stores nothing at the call in a locked gate, before start, or after destroy', () => {
    const b = browser();
    removeWebLocks();
    const locked = b.client();
    locked.telemetry.start();
    locked.telemetry.setConsent('denied');
    locked.telemetry.resetIdentity();
    expect(b.answer.writes).toEqual([]);

    const unstarted = browser();
    const early = unstarted.client();
    early.telemetry.setConsent('denied');
    early.telemetry.resetIdentity();
    expect(unstarted.answer.writes).toEqual([]);

    const gone = browser();
    const destroyed = gone.client();
    destroyed.telemetry.start();
    destroyed.telemetry.destroy();
    destroyed.telemetry.setConsent('denied');
    destroyed.telemetry.resetIdentity();
    expect(gone.answer.writes).toEqual([]);
  });

  it('a source that calls setConsent on every read does not loop: such a call is stored under the lock only', () => {
    const b = browser();
    let armed = false;
    let reads = 0;
    const ref: { c?: ReturnType<typeof b.client> } = {};
    ref.c = b.client({
      source: () => {
        reads += 1;
        if (armed) {
          ref.c?.telemetry.setConsent('denied');
        }
        return b.answer.consentSource();
      },
    });
    const c = ref.c;
    c.telemetry.start();
    armed = true;
    reads = 0;
    c.telemetry.setConsent('denied');
    expect(reads).toBe(1);
    expect(b.answer.stored().state).toBe('denied');
    armed = false;
    settle();
    expect(b.answer.stored().state).toBe('denied');
  });
});

describe('a call whose own stale check learns of another tab', () => {
  // cpt-frontx-telemetry-dod-consent-gate-immediate-path
  it.each(['granted', 'unknown'] as const)(
    'a %s set again in a stale tab after another tab denied is discarded: both tabs end denied',
    (state) => {
      const b = browser();
      const a = b.client();
      const other = b.client();
      a.telemetry.start();
      other.telemetry.start();
      vi.clearAllTimers();
      vi.advanceTimersByTime(2000);
      other.telemetry.setConsent('denied');
      const writes = b.answer.writes.length;
      a.telemetry.setConsent(state);
      settle();
      vi.advanceTimersByTime(3000);
      window.dispatchEvent(new Event('pageshow'));
      settle();
      expect(b.answer.stored().state).toBe('denied');
      expect(b.answer.writes).toHaveLength(writes);
      expect(a.states).toEqual(['granted', 'denied']);
      expect(other.states).toEqual(['granted', 'denied']);
      expect(a.cleared).toEqual(['consent-revoked']);
    },
  );

  it('a change to unknown after another tab denied and granted again is discarded, and the tab takes the granted state read', () => {
    const b = browser();
    const a = b.client();
    a.telemetry.start();
    vi.clearAllTimers();
    vi.advanceTimersByTime(2000);
    b.answer.store({ state: 'granted', revocation: 'MB', reset: 'x0' });
    a.telemetry.setConsent('unknown');
    settle();
    expect(a.states).toEqual(['granted', 'denied', 'granted']);
    expect(a.cleared).toEqual(['consent-revoked']);
    expect(b.answer.writes).toEqual([]);
    expect(b.posts()).toEqual([]);
  });

  it('an identify of another user after another tab reset still identifies that user', () => {
    const b = browser();
    const a = b.client();
    const other = b.client();
    a.telemetry.start();
    other.telemetry.start();
    a.telemetry.identify('u');
    settle();
    vi.clearAllTimers();
    vi.advanceTimersByTime(2000);
    other.telemetry.resetIdentity();
    a.telemetry.identify('v');
    expect(a.identities).toEqual(['u', undefined, 'v']);
    expect(a.cleared).toEqual(['remote-reset']);
  });
});

describe('a call the consent source makes while it runs, in a stale tab', () => {
  // cpt-frontx-telemetry-dod-consent-source-reentry
  type Telemetry = ReturnType<ReturnType<ReturnType<typeof browser>['client']>['telemetry']['plugin']>;
  // Every read of the source makes the call; gives the reads one `pageshow` check takes.
  const readsOfOneCheck = (call: (telemetry: Telemetry, record: (name: string) => unknown) => void) => {
    const b = browser();
    const state = { armed: false, reads: 0 };
    const ref: { c?: ReturnType<typeof b.client> } = {};
    ref.c = b.client({
      source: () => {
        state.reads += 1;
        if (state.armed && ref.c !== undefined) {
          call(ref.c.telemetry, ref.c.record);
        }
        return b.answer.consentSource();
      },
    });
    const c = ref.c;
    c.telemetry.start();
    vi.clearAllTimers();
    vi.advanceTimersByTime(2000);
    state.reads = 0;
    state.armed = true;
    window.dispatchEvent(new Event('pageshow'));
    state.armed = false;
    return { reads: state.reads, states: c.states, identities: c.identities, names: c.names };
  };

  it('a grant: one read, and connectors are told nothing new', () => {
    const { reads, states } = readsOfOneCheck((telemetry) => telemetry.setConsent('granted'));
    expect(reads).toBe(1);
    expect(states).toEqual(['granted']);
  });

  it('a change to unknown: one read, applied first and the state read after it', () => {
    const { reads, states } = readsOfOneCheck((telemetry) => telemetry.setConsent('unknown'));
    expect(reads).toBe(1);
    expect(states.slice(0, 2)).toEqual(['granted', 'unknown']);
    expect(states.length).toBeLessThanOrEqual(3);
  });

  it('an identify: one read and one identity change', () => {
    const { reads, identities } = readsOfOneCheck((telemetry) => telemetry.identify('u'));
    expect(reads).toBe(1);
    expect(identities).toEqual(['u']);
  });

  it('a record: one read, and the record is passed once after the check', () => {
    const { reads, names } = readsOfOneCheck((_telemetry, record) => void record('made_inside_source'));
    expect(reads).toBe(1);
    settle();
    expect(names()).toEqual(['made_inside_source']);
  });
});

describe('a reset called before start', () => {
  // cpt-frontx-telemetry-dod-consent-source-store-at-call
  // Browser storage holds a pair recorded under the stored markers, as an earlier page left it.
  const seeded = (b: ReturnType<typeof browser>) => {
    b.storage.data.set(DEVICE_KEY, 'old-device');
    b.storage.data.set(SESSION_KEY, storedSession('old-session', Date.now()));
    b.storage.data.set(MARKERS_KEY, storedMarkers('r0', 'x0'));
  };

  it('removes the stored pair at start and stores a new reset marker right after the start pass, before any lock is granted', () => {
    const b = browser();
    seeded(b);
    const c = b.client();
    c.telemetry.resetIdentity();
    c.telemetry.start();
    expect(pending()).toBe(1);
    expect(b.storage.data.has(SESSION_KEY)).toBe(false);
    expect(b.storage.data.has(DEVICE_KEY)).toBe(false);
    expect(b.storage.data.has(MARKERS_KEY)).toBe(false);
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: 'r0', reset: expect.any(String) });
    expect(b.answer.stored().reset).not.toBe('x0');
    // Until the write under the lock stores the reset, the store writes no pair.
    c.record('before the lock');
    expect(b.storage.data.has(SESSION_KEY)).toBe(false);
    settle();
    expect(b.answer.writes).toHaveLength(1);
    expect(b.posts()).toEqual([{ kind: 'reset' }]);
    c.record('after the lock');
    expect(b.storage.data.get(MARKERS_KEY)).toBe(storedMarkers('r0', b.answer.stored().reset));
  });

  it('a page that unloads right after start: another tab applies the reset and a reloaded page takes up no pair from before it', () => {
    const b = browser();
    seeded(b);
    const other = b.client();
    other.telemetry.start();
    const before = other.record('other before') as Pair;
    expect(before).toEqual({ session: 'old-session', device: 'old-device' });
    const c = b.client();
    c.telemetry.resetIdentity();
    c.telemetry.start();
    // The page unloads: its lock is never granted. The other tab's backup check finds the reset.
    vi.advanceTimersByTime(1000);
    expect(other.cleared).toEqual(['remote-reset']);
    const otherAfter = other.record('other after') as Pair;
    expect(otherAfter.session).not.toBe('old-session');
    expect(otherAfter.device).not.toBe('old-device');
    const reloaded = b.client();
    reloaded.telemetry.start();
    const after = reloaded.record('reloaded') as Pair;
    expect(after.session).not.toBe('old-session');
    expect(after.device).not.toBe('old-device');
  });
});

describe('a change that supersedes a denial stored at the call', () => {
  // cpt-frontx-telemetry-dod-consent-source-store-at-call
  it("keeps the denial's marker once it stood, so another tab applies the one denial once", () => {
    const b = browser();
    const a = b.client();
    const other = b.client();
    a.telemetry.start();
    other.telemetry.start();
    // An earlier own write waits for its lock, so the denial waits on the line behind it.
    a.telemetry.setConsent('unknown');
    a.telemetry.setConsent('denied');
    const marker = b.answer.stored().revocation;
    // The other tab's backup check applies the denial, and its user grants again.
    vi.advanceTimersByTime(1000);
    other.telemetry.setConsent('granted');
    // The grant supersedes the queued denial and carries its marker obligation, met at the call.
    a.telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(1000);
    settle();
    vi.advanceTimersByTime(1000);
    expect(new Set(b.answer.writes.map((write) => write.revocation))).toEqual(new Set([marker]));
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: marker, reset: 'x0' });
    expect(other.cleared).toEqual(['consent-revoked']);
    expect(other.states).toEqual(['granted', 'denied', 'granted']);
  });

  it("stores the denial's marker again when a write put the earlier marker back", () => {
    const b = browser();
    const a = b.client();
    a.telemetry.start();
    a.telemetry.setConsent('unknown');
    a.telemetry.setConsent('denied');
    const marker = b.answer.stored().revocation;
    a.telemetry.setConsent('granted');
    // Another tab's store at its call, which read the answer before the denial, displaces it.
    b.answer.store({ state: 'unknown', revocation: 'r0', reset: 'x1' });
    settle();
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: marker, reset: 'x1' });
  });
});

describe('the marker obligation of a superseded own denial', () => {
  // cpt-frontx-telemetry-dod-consent-source-store-at-call
  it('a denial whose read found another tab\'s denial gets a marker when a write put the earlier marker back', () => {
    const b = browser();
    const a = b.client();
    a.telemetry.start();
    a.telemetry.setConsent('unknown');
    b.answer.store({ state: 'denied', revocation: 'mb', reset: 'x0' });
    a.telemetry.setConsent('denied');
    expect(b.answer.writes).toEqual([]);
    a.telemetry.setConsent('granted');
    // A stale write of a third tab puts the earlier marker back.
    b.answer.store({ state: 'unknown', revocation: 'r0', reset: 'x1' });
    settle();
    const stored = b.answer.stored();
    expect(stored.state).toBe('granted');
    expect(['r0', 'mb']).not.toContain(stored.revocation);
  });

  it('adds no second marker to the one a denial over its baseline denial made, when another tab granted since', () => {
    const b = browser({ state: 'denied', revocation: 'MB', reset: 'x0' });
    const a = b.client();
    a.telemetry.start();
    a.telemetry.resetIdentity();
    a.telemetry.setConsent('denied');
    const own = b.answer.stored().revocation;
    expect(own).not.toBe('MB');
    a.telemetry.setConsent('granted');
    b.answer.store({ ...b.answer.stored(), state: 'granted' });
    settle();
    expect(b.answer.stored().state).toBe('granted');
    expect(b.answer.stored().revocation).toBe(own);
  });

  it("adds no second marker when this tab had applied the denial its own denial found, and another tab granted since", () => {
    const b = browser();
    const a = b.client();
    a.telemetry.start();
    b.answer.store({ state: 'denied', revocation: 'MB', reset: 'x0' });
    window.dispatchEvent(new Event('pageshow'));
    expect(a.states.at(-1)).toBe('denied');
    // An earlier own write waits for its lock, so the denial waits on the line and the grant supersedes it.
    a.telemetry.resetIdentity();
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    b.answer.store({ ...b.answer.stored(), state: 'granted' });
    settle();
    expect(b.answer.stored().state).toBe('granted');
    expect(b.answer.stored().revocation).toBe('MB');
  });

  it('adds no second marker for a denial that found a denied state while the tab had no baseline', () => {
    const b = browser({ state: 'denied', revocation: 'MB', reset: 'x0' });
    const a = b.client();
    b.answer.failReads('throw');
    a.telemetry.start();
    b.answer.restoreReads();
    a.telemetry.resetIdentity();
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    b.answer.store({ ...b.answer.stored(), state: 'granted' });
    settle();
    expect(b.answer.stored().state).toBe('granted');
    expect(b.answer.stored().revocation).toBe('MB');
  });

  it("a change dropped after its denial's marker was displaced has that denial written in its place", () => {
    const b = browser();
    const a = b.client();
    a.telemetry.start();
    // Another tab denied and granted again; this tab has not read its marker yet.
    b.answer.store({ state: 'granted', revocation: 'MB', reset: 'x0' });
    a.telemetry.resetIdentity();
    a.telemetry.setConsent('denied');
    const own = b.answer.stored().revocation;
    expect(own).not.toBe('MB');
    a.telemetry.setConsent('granted');
    // A stale write puts the earlier marker back; the page-hide pass learns it and drops the grant.
    b.answer.store({ state: 'granted', revocation: 'MB', reset: 'x0' });
    window.dispatchEvent(new Event('pagehide'));
    settle();
    expect(b.answer.stored().state).toBe('denied');
    expect(b.answer.stored().revocation).not.toBe('MB');
    expect(a.states.at(-1)).toBe('denied');
  });

  it('keeps the marker another tab moved on to, which this tab applied before the superseding change', () => {
    const b = browser();
    const a = b.client();
    a.telemetry.start();
    a.telemetry.setConsent('unknown');
    a.telemetry.setConsent('denied');
    const own = b.answer.stored().revocation;
    // Another tab denied again and granted; this tab's page-hide pass applies its marker.
    b.answer.store({ state: 'granted', revocation: 'MB', reset: 'x0' });
    window.dispatchEvent(new Event('pagehide'));
    a.telemetry.setConsent('granted');
    settle();
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: 'MB', reset: 'x0' });
    expect(b.answer.writes.filter((write) => write.revocation === own)).toHaveLength(1);
  });

  it('a change dropped for another tab\'s denial asks for no denial in its place when its obligation was met at the call', () => {
    const b = browser();
    const a = b.client();
    a.telemetry.start();
    a.telemetry.setConsent('unknown');
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    const own = b.answer.stored().revocation;
    // Another tab, which applied this denial, denies again; the page-hide pass finds it and drops the grant.
    b.answer.store({ state: 'denied', revocation: 'MB', reset: 'x0' });
    window.dispatchEvent(new Event('pagehide'));
    settle();
    vi.advanceTimersByTime(1000);
    settle();
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: 'MB', reset: 'x0' });
    // The denial stored at its call is the only write of this tab: no denial is written in the dropped grant's place.
    expect(b.answer.writes).toEqual([{ state: 'denied', revocation: own, reset: 'x0' }]);
  });
});

describe('a page hide before the lock, after another tab denied and granted and this tab did the same', () => {
  // cpt-frontx-telemetry-dod-consent-source-other-tab
  const pagehide = () => window.dispatchEvent(new Event('pagehide'));
  const inOrder = () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    // Another tab denied and granted again, and this tab has read neither.
    b.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('granted');
    return { b, c };
  };

  it('drops the own grant for the denial found: no grant, no identity and no record of that time reaches a connector', () => {
    const { b, c } = inOrder();
    const own = b.answer.stored().revocation;
    c.record('held');
    pagehide();
    expect(c.states).toEqual(['granted', 'denied', 'granted', 'denied']);
    c.telemetry.identify('u');
    c.record('after');
    pagehide();
    settle();
    vi.advanceTimersByTime(1100);
    settle();
    expect(c.states).toEqual(['granted', 'denied', 'granted', 'denied']);
    expect(c.identities).toEqual([]);
    expect(c.names()).toEqual([]);
    expect(c.cleared).toEqual(['consent-revoked']);
    // This tab's denial is later than the other tab's grant and stays stored.
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: own, reset: 'x0' });
  });

  it("takes the other tab's grant when that grant was stored after this tab's denial", () => {
    const { b, c } = inOrder();
    b.answer.store({ ...b.answer.stored(), state: 'granted' });
    pagehide();
    settle();
    expect(c.states).toEqual(['granted', 'denied', 'granted', 'denied', 'granted']);
    expect(b.answer.stored().state).toBe('granted');
  });
});

describe('a call waiting in the gate\'s queue over an own denial stored at its call', () => {
  // cpt-frontx-telemetry-dod-consent-source-store-at-call
  const pagehide = () => window.dispatchEvent(new Event('pagehide'));
  // The denial waits for its lock; the handler's grant waits in the gate's queue while the pass reads.
  it('keeps a grant a handler asked for right before the pass over the own denial, beside a reset of another tab', () => {
    const b = browser();
    const told: TelemetryConsentState[] = [];
    let armed = false;
    const c = b.client({
      connector: {
        onConsentChange: (state) => void told.push(state),
        onIdentityChange: (id) => {
          if (armed && id === undefined) {
            armed = false;
            c.telemetry.setConsent('granted');
            b.answer.store({ ...b.answer.stored(), reset: 'x1' });
            pagehide();
          }
        },
      },
    });
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    armed = true;
    c.telemetry.resetIdentity();
    expect(told).toEqual(['granted', 'denied', 'granted']);
    settle();
    expect(told).toEqual(['granted', 'denied', 'granted']);
    expect(b.answer.stored().state).toBe('granted');
  });
});

describe('a reset is stored at its call', () => {
  // cpt-frontx-telemetry-dod-consent-source-store-at-call
  it('holds a new reset marker before any lock is granted', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    c.telemetry.resetIdentity();
    expect(pending()).toBe(1);
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: 'r0', reset: expect.not.stringMatching(/^x0$/) });
    expect(b.answer.stored().reset).not.toBe('');
    expect(b.posts()).toEqual([]);
  });

  it('a reloaded page over the stored answer applies nothing stale and takes no pair from before the reset', () => {
    const b = browser();
    const first = b.client();
    first.telemetry.start();
    first.telemetry.identify('u');
    const before = first.record('before') as Pair;
    expect(before.session).toBeDefined();
    first.telemetry.resetIdentity();
    expect(pending()).toBe(1);

    expect(b.answer.stored().reset).not.toBe('x0');
    const reloaded = b.client();
    reloaded.telemetry.start();
    expect(reloaded.cleared).toEqual([]);
    expect(reloaded.identities).toEqual([]);
    const after = reloaded.record('after') as Pair;
    expect(after.session).not.toBe(before.session);
    expect(after.device).not.toBe(before.device);
  });

  it("another live tab's consent check applies the reset though the first tab's lock was never granted", () => {
    const b = browser();
    const a = b.client();
    const other = b.client();
    a.telemetry.start();
    other.telemetry.start();
    other.telemetry.identify('u');
    const before = other.record('before') as Pair;
    a.telemetry.resetIdentity();
    vi.advanceTimersByTime(1000);
    expect(other.identities).toEqual(['u', undefined]);
    expect(other.cleared).toEqual(['remote-reset']);
    const after = other.record('after') as Pair;
    expect(after.session).not.toBe(before.session);
    expect(after.device).not.toBe(before.device);
  });

  it('the write under the lock stores nothing more when the stored answer still holds the reset, and announces it', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    c.telemetry.resetIdentity();
    const stored = b.answer.stored();
    settle();
    expect(b.answer.writes).toHaveLength(1);
    expect(b.answer.stored()).toEqual(stored);
    expect(b.posts()).toEqual([{ kind: 'reset' }]);
    // The own reset is not applied a second time.
    vi.advanceTimersByTime(1000);
    expect(c.cleared).toEqual([]);
  });

  it("a write that put the earlier marker back is answered by the write under the lock, with the same marker", () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    c.telemetry.resetIdentity();
    const marker = b.answer.stored().reset;
    // Another tab's store at its call, which read the answer before this one, displaces it.
    b.answer.store({ state: 'denied', revocation: 'rr1', reset: 'x0' });
    settle();
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: 'rr1', reset: marker });
    expect(c.cleared).toEqual(['consent-revoked']);
  });
});
