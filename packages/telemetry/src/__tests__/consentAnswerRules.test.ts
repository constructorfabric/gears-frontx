// Three rules of the client's consent answer, driven through whole clients over one stored answer:
// - a client without a baseline refuses its own grant or unknown over a denial its first successful
//   read finds, whichever read that is;
// - an own consent change the stored answer holds already calls no writer and posts nothing, so a
//   store or a source that sets the state again on every write or read comes to rest;
// - an own denial over a stored denial this tab does not know makes a marker, so another tab drops a
//   grant or unknown it could not store yet;
// - `identify` and a `setConsent` that is not a denial run the consent check first when the last check
//   is more than one second old.
// cpt-frontx-telemetry-dod-consent-source-write
// cpt-frontx-telemetry-dod-consent-source-reentry
// cpt-frontx-telemetry-dod-consent-gate-immediate-path
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig, TelemetryConsentSnapshot } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { currentMessageChannel } from './helpers/messageChannel';
import { settle } from './helpers/settle';
import { storageStandIn } from './helpers/storageStandIn';
import { currentWebLocks } from './helpers/webLocks';

const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  for (const method of ['info', 'groupCollapsed', 'log', 'groupEnd', 'error', 'warn'] as const) {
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

type Snapshot = TelemetryConsentSnapshot;

// One browser: the stored answer, browser storage and the tab channel every client shares.
function browser(initial: Partial<Snapshot> = { state: 'granted', revocation: 'r0', reset: 'x0' }) {
  const answer = sharedAnswer(initial);
  vi.stubGlobal('localStorage', storageStandIn().storage);
  const channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  const client = (
    options: {
      source?: () => Snapshot;
      writer?: (snapshot: Snapshot) => void;
      onRecord?: (name: string) => void;
      onConsentChange?: (state: TelemetryConsentState) => void;
      unset?: boolean;
    } = {},
  ) => {
    const log: string[] = [];
    const connector: TelemetryConnector = {
      onRecord: (record) => {
        if (record.name !== 'session_start') {
          log.push(`rec:${record.name}`);
        }
        options.onRecord?.(record.name);
      },
      onConsentChange: (state) => {
        log.push(`consent:${state}`);
        options.onConsentChange?.(state);
      },
      onIdentityChange: (id) => void log.push(`id:${String(id)}`),
    };
    const source = vi.fn(options.source ?? answer.consentSource);
    const writer = vi.fn(options.writer ?? answer.consentWriter);
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [connector],
        consent: consentOptions({ consentSource: source, consentWriter: writer }, options.unset ? { unsetCountsAsGranted: true } : {}),
      } as TelemetryConfig,
      'production',
    );
    built.push(telemetry);
    return { telemetry, log, source, writer };
  };
  // Another tab's denial: a denied state with a revocation marker no client here has read.
  const otherDenies = (revocation = 'r1') => answer.store({ ...answer.stored(), state: 'denied', revocation });
  return { answer, client, otherDenies, posts: () => channel.posts().length, deliver: () => channel.deliverAll() };
}

// One consent check in every client.
const check = () => window.dispatchEvent(new Event('pageshow'));

// Runs locks and release messages for at most `limit` rounds and gives the rounds it took, so a
// feedback loop ends the test with a number and not with a time-out.
const rest = (limit = 50): number => {
  let rounds = 0;
  while (rounds < limit) {
    const lock = currentWebLocks()?.grantNext() ?? false;
    const message = (currentMessageChannel()?.pending() ?? 0) > 0 && (currentMessageChannel()?.deliverNext() ?? false);
    if (!lock && !message) {
      return rounds;
    }
    rounds += 1;
  }
  return rounds;
};
const idle = () => ({ locks: currentWebLocks()?.pending(), messages: currentMessageChannel()?.pending() });
const IDLE = { locks: 0, messages: 0 };

describe('the first successful read of a client whose read at start failed finds a denial', () => {
  const pausedAtStart = (options: Parameters<ReturnType<typeof browser>['client']>[0] = {}) => {
    const b = browser();
    b.answer.failReads('throw');
    const c = b.client(options);
    c.telemetry.start();
    expect(c.log).toEqual(['consent:unknown']);
    return { b, c };
  };

  it.each(['granted', 'unknown'] as const)('inside the lock: a waiting %s is refused, connectors hear denied, nothing is written or posted', (state) => {
    const { b, c } = pausedAtStart();
    b.answer.restoreReads();
    b.otherDenies();
    c.telemetry.identify('user-1');
    c.telemetry.setConsent(state);
    settle();
    expect(b.answer.writes).toEqual([]);
    expect(b.posts()).toBe(0);
    expect(c.log).toEqual(['consent:unknown', 'consent:denied']);
    // The next check ends the pause: still denied, told once, and the kept identity is gone.
    check();
    settle();
    c.telemetry.logEvent('after');
    settle();
    expect(c.log).toEqual(['consent:unknown', 'consent:denied']);
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: 'r1', reset: 'x0' });
  });

  it.each([true, false])('a grant called after connectors heard the denial is stored and takes effect (pause ended first: %s)', (ended) => {
    const { b, c } = pausedAtStart();
    b.answer.restoreReads();
    b.otherDenies();
    c.telemetry.setConsent('granted');
    settle();
    if (ended) {
      check();
    }
    c.telemetry.setConsent('granted');
    settle();
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x0' });
    expect(b.posts()).toBe(1);
    check();
    settle();
    c.telemetry.logEvent('after');
    settle();
    expect(c.log).toEqual(['consent:unknown', 'consent:denied', 'consent:granted', 'rec:after']);
  });

  it('discards a change that waits behind the refused one', () => {
    const { b, c } = pausedAtStart();
    b.answer.restoreReads();
    b.otherDenies();
    c.telemetry.setConsent('granted');
    c.telemetry.setConsent('unknown');
    settle();
    expect(b.answer.writes).toEqual([]);
    expect(b.answer.stored().state).toBe('denied');
  });

  it('discards a grant that waits behind a reset, whose write made the first read', () => {
    const { b, c } = pausedAtStart();
    b.answer.restoreReads();
    b.otherDenies();
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('granted');
    settle();
    expect(b.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    expect(b.answer.stored().reset).not.toBe('x0');
    expect(c.log.at(-1)).toBe('consent:denied');
  });

  it('discards a grant that waits behind a reset whose writer failed after the first read', () => {
    const { b, c } = pausedAtStart();
    b.answer.restoreReads();
    b.otherDenies();
    b.answer.failWrites(true);
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('granted');
    settle();
    b.answer.failWrites(false);
    for (let round = 0; round < 3; round += 1) {
      check();
      settle();
    }
    expect(b.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    expect(b.answer.stored().reset).not.toBe('x0');
  });

  it('on a consent check: a grant left unsaved by a failed read is discarded, not written over the denial', () => {
    const { b, c } = pausedAtStart();
    c.telemetry.setConsent('granted');
    // The read inside the lock fails too, so the grant stays unsaved without a baseline.
    settle();
    b.answer.restoreReads();
    b.otherDenies();
    for (let round = 0; round < 3; round += 1) {
      check();
      settle();
    }
    expect(b.answer.writes).toEqual([]);
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: 'r1', reset: 'x0' });
    expect(c.log).toEqual(['consent:unknown', 'consent:denied']);
    c.telemetry.setConsent('granted');
    settle();
    expect(b.answer.stored().state).toBe('granted');
  });

  it('on a page hide while the grant waits for its lock: the write then stores nothing', () => {
    const { b, c } = pausedAtStart();
    c.telemetry.setConsent('granted');
    b.answer.restoreReads();
    b.otherDenies();
    window.dispatchEvent(new Event('pagehide'));
    expect(c.log).toEqual(['consent:unknown', 'consent:denied']);
    settle();
    expect(b.answer.writes).toEqual([]);
    expect(b.answer.stored().state).toBe('denied');
  });

  it('keeps a grant a connector handler asks for when it hears that denial', () => {
    const ref: { grant?: () => void } = {};
    const { b, c } = pausedAtStart({ onConsentChange: (state) => (state === 'denied' ? ref.grant?.() : undefined) });
    ref.grant = () => {
      ref.grant = undefined;
      c.telemetry.setConsent('granted');
    };
    b.answer.restoreReads();
    b.otherDenies();
    c.telemetry.setConsent('granted');
    settle();
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x0' });
  });

  it('an own denial set before a grant in the pause leaves the tab denied', () => {
    const { b, c } = pausedAtStart();
    b.answer.restoreReads();
    b.otherDenies();
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('granted');
    settle();
    check();
    settle();
    // The denial of this tab is written in place of the dropped grant, over the marker of the baseline.
    expect(b.answer.stored()).toMatchObject({ state: 'denied', reset: 'x0' });
    expect(b.answer.writes).toHaveLength(1);
    expect(b.answer.stored().revocation).not.toBe('r1');
    expect(c.log).toEqual(['consent:unknown', 'consent:denied']);
  });
});

describe('a store or a source that sets the consent state again', () => {
  // A client whose store notifies a subscriber that sets the state it was given: inside the writer,
  // or in a microtask after it.
  const echoingWriter = (how: 'inside' | 'later', initial?: Partial<Snapshot>) => {
    const b = browser(initial);
    const ref: { set?: (state: TelemetryConsentState) => void } = {};
    const later: (() => void)[] = [];
    const c = b.client({
      writer: (snapshot) => {
        b.answer.consentWriter(snapshot);
        if (how === 'inside') {
          ref.set?.(snapshot.state);
        } else {
          later.push(() => ref.set?.(snapshot.state));
        }
      },
    });
    ref.set = (state) => c.telemetry.setConsent(state);
    c.telemetry.start();
    settle();
    // Grants the locks, with every later notification run between two grants.
    const finish = () => {
      let rounds = 0;
      while (rounds < 50 && (later.length > 0 || (currentWebLocks()?.pending() ?? 0) > 0)) {
        rounds += 1;
        currentWebLocks()?.grantNext();
        later.splice(0).forEach((run) => run());
      }
      return rounds;
    };
    return { b, c, finish };
  };

  it.each(['inside', 'later'] as const)('a subscriber told %s the writer: each change is written and posted once', (how) => {
    const { b, c, finish } = echoingWriter(how);
    c.telemetry.setConsent('denied');
    expect(finish()).toBeLessThan(5);
    expect(idle()).toEqual(IDLE);
    expect(b.answer.writes.map((write) => write.state)).toEqual(['denied']);
    expect(b.posts()).toBe(1);
    const marker = b.answer.stored().revocation;
    expect(marker).not.toBe('r0');
    c.telemetry.setConsent('granted');
    expect(finish()).toBeLessThan(5);
    expect(idle()).toEqual(IDLE);
    expect(b.answer.writes.map((write) => write.state)).toEqual(['denied', 'granted']);
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: marker, reset: 'x0' });
    expect(b.posts()).toBe(2);
  });

  it.each(['inside', 'later'] as const)('a subscriber told %s the writer of a grant that carries a denial marker: one marker', (how) => {
    const { b, c, finish } = echoingWriter(how);
    b.answer.failWrites(true);
    c.telemetry.setConsent('denied');
    finish();
    b.answer.failWrites(false);
    c.telemetry.setConsent('granted');
    expect(finish()).toBeLessThan(5);
    expect(idle()).toEqual(IDLE);
    expect(b.answer.writes).toHaveLength(1);
    expect(b.answer.stored().state).toBe('granted');
    expect(b.answer.stored().revocation).not.toBe('r0');
    expect(b.posts()).toBe(1);
  });

  it('a subscriber told in a microtask, before the browser reports the lock released: one marker', async () => {
    const b = browser();
    const ref: { set?: (state: TelemetryConsentState) => void } = {};
    let calls = 0;
    const c = b.client({
      writer: (snapshot) => {
        b.answer.consentWriter(snapshot);
        // The cap ends a feedback loop, so the test fails on its count and does not hang.
        if ((calls += 1) < 20) {
          queueMicrotask(() => ref.set?.(snapshot.state));
        }
      },
    });
    ref.set = (state) => c.telemetry.setConsent(state);
    c.telemetry.start();
    // The request settles a few microtasks after the callback returned, as a browser reports it later.
    vi.stubGlobal('navigator', {
      locks: {
        request: async (_name: string, _options: unknown, callback: () => unknown) => {
          await Promise.resolve();
          const value = callback();
          for (let turn = 0; turn < 5; turn += 1) {
            await Promise.resolve();
          }
          return value;
        },
      },
    });
    b.answer.failWrites(true);
    c.telemetry.setConsent('denied');
    await vi.advanceTimersByTimeAsync(10);
    b.answer.failWrites(false);
    c.telemetry.setConsent('granted');
    await vi.advanceTimersByTimeAsync(10);
    expect(b.answer.writes.map((write) => write.state)).toEqual(['granted']);
    expect(b.answer.stored().revocation).not.toBe('r0');
    expect(b.posts()).toBe(1);
  });

  // A source that sets a state on every read, like a store that initializes itself when it is read.
  const echoingSource = (initial?: Partial<Snapshot>) => {
    const b = browser(initial);
    const ref: { set?: () => void } = {};
    const c = b.client({
      source: () => {
        ref.set?.();
        return b.answer.consentSource();
      },
    });
    c.telemetry.start();
    settle();
    ref.set = () => c.telemetry.setConsent('granted');
    return { b, c, stop: () => (ref.set = undefined) };
  };

  it('a source that sets the stored state on every read: no lock, no write and no post', () => {
    const { b, c, stop } = echoingSource();
    const requests = currentWebLocks()?.requests().length;
    for (let round = 0; round < 3; round += 1) {
      vi.advanceTimersByTime(1000);
      expect(rest()).toBe(0);
    }
    expect(currentWebLocks()?.requests()).toHaveLength(requests ?? 0);
    expect(b.answer.writes).toEqual([]);
    expect(b.posts()).toBe(0);
    c.telemetry.logEvent('passes');
    expect(c.log).toEqual(['consent:granted', 'rec:passes']);
    // A later change of the user is stored and announced.
    stop();
    c.telemetry.setConsent('denied');
    expect(rest()).toBeLessThan(5);
    expect(b.answer.stored().state).toBe('denied');
    expect(b.posts()).toBe(1);
  });

  it('a source that sets another state than the stored one: one write, then rest', () => {
    const { b, c } = echoingSource({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    c.telemetry.logEvent('held');
    check();
    expect(rest()).toBeLessThan(10);
    check();
    expect(rest()).toBeLessThan(10);
    expect(idle()).toEqual(IDLE);
    expect(b.answer.writes.map((write) => write.state)).toEqual(['granted']);
    expect(b.posts()).toBe(1);
    expect(c.log.slice(-2)).toEqual(['consent:granted', 'rec:held']);
    expect(c.log.filter((line) => line === 'rec:held')).toHaveLength(1);
  });

  it('records made while a write is outstanding are released although every check reads such a source', () => {
    const { b, c } = echoingSource({ state: 'denied', revocation: 'r0', reset: 'x0' });
    c.telemetry.setConsent('granted');
    c.telemetry.logEvent('waits');
    expect(rest()).toBeLessThan(10);
    expect(idle()).toEqual(IDLE);
    expect(c.log).toEqual(['consent:denied', 'consent:granted', 'rec:waits']);
    expect(b.answer.writes).toHaveLength(1);
  });

  it('a writer that keeps failing is tried a bounded number of times for each check of such a source', () => {
    const { b, c } = echoingSource({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    b.answer.failWrites(true);
    c.telemetry.logEvent('held');
    for (let round = 0; round < 4; round += 1) {
      c.writer.mockClear();
      check();
      expect(rest()).toBeLessThan(10);
      expect(c.writer.mock.calls.length).toBeLessThanOrEqual(1);
    }
    b.answer.failWrites(false);
    for (let round = 0; round < 3; round += 1) {
      check();
      rest();
    }
    expect(b.answer.stored().state).toBe('granted');
    expect(b.answer.writes).toHaveLength(1);
    expect(b.posts()).toBe(1);
  });

  it('a call from the source later than an own change that is still running is not dropped', () => {
    const { b, c, stop } = echoingSource();
    c.telemetry.setConsent('unknown');
    // The pass reads without waiting for that write; the source then sets granted, the stored state.
    window.dispatchEvent(new Event('pagehide'));
    stop();
    expect(rest()).toBeLessThan(10);
    expect(b.answer.stored().state).toBe('granted');
  });

  it('the state set again by the application calls no writer and posts nothing; a denial over another tab\'s grant does', () => {
    const b = browser({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = b.client();
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    settle();
    expect(b.answer.writes).toEqual([]);
    expect(b.posts()).toBe(0);
    c.telemetry.setConsent('denied');
    settle();
    const marker = b.answer.stored().revocation;
    c.telemetry.setConsent('denied');
    settle();
    expect(b.answer.writes.splice(0)).toHaveLength(1);
    expect(b.posts()).toBe(1);
    b.answer.store({ state: 'granted', revocation: marker, reset: 'x0' });
    c.telemetry.setConsent('denied');
    settle();
    expect(b.answer.writes).toHaveLength(1);
    expect(b.answer.stored().revocation).not.toBe(marker);
    expect(b.posts()).toBe(2);
  });
});

describe('a denial over a stored denial, with a change another tab could not store', () => {
  // Two tabs start under the same stored denial. Tab a's writer throws while `broken` is set.
  const twoDenied = (options: { unset?: boolean } = {}) => {
    const b = browser({ state: 'denied', revocation: 'r0', reset: 'x0' });
    const writer = { broken: false };
    const a = b.client({
      ...options,
      writer: (snapshot) => {
        if (writer.broken) {
          throw new Error('storage unavailable');
        }
        b.answer.consentWriter(snapshot);
      },
    });
    const denying = b.client(options);
    a.telemetry.start();
    denying.telemetry.start();
    settle();
    return { b, a, denying, writer };
  };
  // Backup checks of both tabs with every message delivered, enough for a retry the first check skips.
  const checks = (b: ReturnType<typeof browser>) => {
    for (let round = 0; round < 4; round += 1) {
      vi.advanceTimersByTime(1000);
      settle();
      b.deliver();
      settle();
    }
  };

  it.each([
    ['granted', false],
    ['unknown', true],
  ] as const)('discards an unsaved %s: neither tab is granted after the denial (unsetCountsAsGranted %s)', (state, unset) => {
    const { b, a, denying, writer } = twoDenied({ unset });
    writer.broken = true;
    a.telemetry.setConsent(state);
    settle();
    expect(a.log).toEqual(['consent:denied', 'consent:granted']);
    expect(b.answer.stored().revocation).toBe('r0');
    denying.telemetry.setConsent('denied');
    settle();
    const { revocation } = b.answer.stored();
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: expect.any(String), reset: 'x0' });
    expect(revocation).not.toBe('r0');
    expect(b.posts()).toBe(1);
    writer.broken = false;
    checks(b);
    denying.telemetry.logEvent('after_denial');
    a.telemetry.logEvent('after_denial');
    checks(b);
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation, reset: 'x0' });
    expect(denying.log).toEqual(['consent:denied']);
    expect(a.log).toEqual(['consent:denied', 'consent:granted', 'consent:denied']);
    // A grant asked for once this tab knows the denial is stored, and the other tab follows it.
    a.telemetry.setConsent('granted');
    settle();
    checks(b);
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation, reset: 'x0' });
    expect(denying.log.at(-1)).toBe('consent:granted');
  });

  it('refuses a grant whose write waits for its lock while the denial is stored', () => {
    const { b, a, denying } = twoDenied();
    denying.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    settle();
    checks(b);
    expect(b.answer.stored().state).toBe('denied');
    expect(a.log.at(-1)).toBe('consent:denied');
    expect(denying.log).toEqual(['consent:denied']);
  });

  // README, the known gaps of 0.5.0: an application that reloads right after a denial stores the denied
  // state itself before the call, with a new revocation marker and the reset marker as it is.
  it('a denial the application stored itself with a new marker reaches a tab with an older unsaved unknown', () => {
    const b = browser();
    const writer = { broken: false };
    const older = b.client({
      writer: (snapshot) => {
        if (writer.broken) {
          throw new Error('storage unavailable');
        }
        b.answer.consentWriter(snapshot);
      },
    });
    const denying = b.client();
    older.telemetry.start();
    denying.telemetry.start();
    denying.telemetry.setConsent('denied');
    settle();
    denying.telemetry.setConsent('granted');
    settle();
    checks(b);
    writer.broken = true;
    older.telemetry.setConsent('unknown');
    settle();
    b.answer.store({ ...b.answer.stored(), state: 'denied', revocation: 'made-by-the-application' });
    denying.telemetry.setConsent('denied');
    settle();
    writer.broken = false;
    checks(b);
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: 'made-by-the-application', reset: 'x0' });
    expect(older.log.at(-1)).toBe('consent:denied');
    expect(denying.log.at(-1)).toBe('consent:denied');
  });

  it('a second denial right after, or later, makes no second marker', () => {
    const { b, denying } = twoDenied();
    denying.telemetry.setConsent('denied');
    denying.telemetry.setConsent('denied');
    settle();
    denying.telemetry.setConsent('denied');
    settle();
    expect(b.answer.writes).toHaveLength(1);
    expect(b.posts()).toBe(1);
  });

  it('a denial whose own write fails keeps one marker once stored', () => {
    const { b, a, writer } = twoDenied();
    writer.broken = true;
    a.telemetry.setConsent('denied');
    settle();
    writer.broken = false;
    checks(b);
    expect(b.answer.writes).toHaveLength(1);
    expect(b.answer.stored().state).toBe('denied');
    checks(b);
    expect(b.answer.writes).toHaveLength(1);
  });

  it('over a denial another tab stored that this tab has not read: learns that marker and makes none', () => {
    const { b, denying } = twoDenied();
    b.otherDenies('r1');
    denying.telemetry.setConsent('denied');
    settle();
    denying.telemetry.setConsent('denied');
    settle();
    expect(b.answer.writes).toEqual([]);
    expect(b.answer.stored().revocation).toBe('r1');
  });

  it('a source that sets denied while it runs makes no marker', () => {
    const b = browser({ state: 'denied', revocation: 'r0', reset: 'x0' });
    const ref: { set?: () => void } = {};
    const c = b.client({
      source: () => {
        ref.set?.();
        return b.answer.consentSource();
      },
    });
    c.telemetry.start();
    ref.set = () => c.telemetry.setConsent('denied');
    checks(b);
    expect(b.answer.writes).toEqual([]);
    expect(idle()).toEqual(IDLE);
  });

  // Every write of one tab tells listeners in a later step, as a storage event does in other tabs and
  // an asynchronous subscriber does in the same one; each listener sets the state it reads.
  it.each([
    ['its own', ['self']],
    ["the other tab's", ['other']],
    ['every', ['self', 'other']],
  ] as const)('listeners that set the stored state after %s write come to rest', (_name, who) => {
    const b = browser({ state: 'denied', revocation: 'r0', reset: 'x0' });
    const later: (() => void)[] = [];
    const tabs: ReturnType<typeof b.client>[] = [];
    for (const index of [0, 1]) {
      tabs.push(
        b.client({
          writer: (snapshot) => {
            b.answer.consentWriter(snapshot);
            tabs.forEach((tab, at) => {
              if ((who as readonly string[]).includes(at === index ? 'self' : 'other')) {
                // Twice: a listener can run again once its tab has applied the marker.
                later.push(() => tab.telemetry.setConsent(b.answer.stored().state));
                later.push(() => tab.telemetry.setConsent(b.answer.stored().state));
              }
            });
          },
        }),
      );
    }
    tabs.forEach((tab) => tab.telemetry.start());
    settle();
    const finish = (): number => {
      let rounds = 0;
      while (rounds < 60 && (later.length > 0 || (currentWebLocks()?.pending() ?? 0) > 0)) {
        rounds += 1;
        later.shift()?.();
        currentWebLocks()?.grantNext();
        b.deliver();
      }
      checks(b);
      return rounds;
    };
    tabs[0].telemetry.setConsent('denied');
    expect(finish()).toBeLessThan(20);
    expect(later).toEqual([]);
    expect(idle()).toEqual(IDLE);
    expect(b.answer.writes).toHaveLength(1);
    expect(b.posts()).toBe(1);
    tabs[1].telemetry.setConsent('granted');
    expect(finish()).toBeLessThan(20);
    expect(b.answer.writes).toHaveLength(2);
    tabs[0].telemetry.setConsent('denied');
    expect(finish()).toBeLessThan(20);
    expect(idle()).toEqual(IDLE);
    expect(b.answer.writes.map((write) => write.state)).toEqual(['denied', 'granted', 'denied']);
    expect(b.posts()).toBe(3);
  });

  it.each(['check', 'reset write'] as const)('an unsaved grant of a paused tab does not come back at the end of a pause, the denial read by a %s', (reader) => {
    const b = browser({ state: 'denied', revocation: 'r0', reset: 'x0' });
    const source = { broken: false };
    const a = b.client({
      source: () => {
        if (source.broken) {
          throw new Error('unreadable');
        }
        return b.answer.consentSource();
      },
    });
    const denying = b.client();
    a.telemetry.start();
    denying.telemetry.start();
    settle();
    source.broken = true;
    check();
    a.telemetry.setConsent('granted');
    settle();
    denying.telemetry.setConsent('denied');
    settle();
    source.broken = false;
    if (reader === 'check') {
      check();
      source.broken = true;
      check();
      source.broken = false;
    } else {
      a.telemetry.resetIdentity();
      settle();
    }
    check();
    settle();
    checks(b);
    expect(b.answer.stored().state).toBe('denied');
    expect(a.log).not.toContain('consent:granted');
    expect(denying.log).not.toContain('consent:granted');
  });

  it('known limit: a grant asked after a tab learned the denial, and not stored, survives a further denial', () => {
    const { b, a, denying, writer } = twoDenied();
    denying.telemetry.setConsent('denied');
    settle();
    checks(b);
    writer.broken = true;
    a.telemetry.setConsent('granted');
    settle();
    denying.telemetry.setConsent('denied');
    settle();
    expect(b.answer.writes).toHaveLength(1);
    writer.broken = false;
    checks(b);
    expect(b.answer.stored().state).toBe('granted');
  });
});

describe('the consent check before a setConsent that is not a denial', () => {
  // Tab a holds an identity under unknown; its timers and messages are suppressed while tab b denies.
  const staleTab = (ms: number, unset = false) => {
    const b = browser({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const a = b.client({ unset });
    const denying = b.client({ unset });
    a.telemetry.start();
    denying.telemetry.start();
    vi.clearAllTimers();
    a.telemetry.identify('alice');
    denying.telemetry.setConsent('denied');
    settle();
    expect(b.answer.stored().state).toBe('denied');
    a.log.length = 0;
    a.source.mockClear();
    vi.advanceTimersByTime(ms);
    return { b, a };
  };

  it.each(['granted', 'unknown'] as const)('%s 1500 ms after the last check: inside the call and after it, only denied, and no held identity', (state) => {
    const { b, a } = staleTab(1500);
    const { revocation } = b.answer.stored();
    a.telemetry.setConsent(state);
    expect(a.source).toHaveBeenCalledTimes(1);
    expect(a.log).toEqual(['consent:denied']);
    settle();
    check();
    settle();
    expect(a.log).toEqual(['consent:denied']);
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation, reset: 'x0' });
    // The user acts again, knowing the denial.
    a.telemetry.setConsent('granted');
    settle();
    expect(b.answer.stored().state).toBe('granted');
    expect(a.log).toEqual(['consent:denied', 'consent:granted']);
  });

  it.each(['granted', 'unknown'] as const)('%s with unsetCountsAsGranted on: denied inside the call, and no grant after it', (state) => {
    const { b, a } = staleTab(1500, true);
    a.telemetry.setConsent(state);
    expect(a.log).toEqual(['consent:denied']);
    settle();
    check();
    settle();
    expect(a.log).toEqual(['consent:denied']);
    expect(b.answer.stored().state).toBe('denied');
  });

  it.each([
    [900, 0],
    [1000, 0],
    [1001, 1],
  ])('%i ms after the last check: %i reads inside the call', (ms, reads) => {
    const { b, a } = staleTab(ms);
    a.telemetry.setConsent('granted');
    expect(a.source).toHaveBeenCalledTimes(reads);
    expect(a.log[0]).toBe(reads === 0 ? 'consent:granted' : 'consent:denied');
    // Within the allowance the write under the lock still refuses the grant.
    settle();
    expect(a.log.at(-1)).toBe('consent:denied');
    expect(b.answer.stored().state).toBe('denied');
  });

  it('a denial runs no check, and a stale grant with nothing changed is applied and stored', () => {
    const b = browser({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = b.client();
    c.telemetry.start();
    c.telemetry.identify('alice');
    vi.clearAllTimers();
    vi.advanceTimersByTime(1500);
    c.source.mockClear();
    c.telemetry.setConsent('granted');
    expect(c.source).toHaveBeenCalledTimes(1);
    expect(c.log).toEqual(['consent:unknown', 'consent:granted', 'id:alice']);
    settle();
    expect(b.answer.stored().state).toBe('granted');
    vi.advanceTimersByTime(1500);
    c.source.mockClear();
    c.telemetry.setConsent('denied');
    expect(c.source).not.toHaveBeenCalled();
  });
});

describe('the conditions of the consent check before an identify', () => {
  // The client's last check grows stale and no timer of its own runs.
  const stale = (options: Parameters<ReturnType<typeof browser>['client']>[0] = {}) => {
    const b = browser();
    const c = b.client(options);
    c.telemetry.start();
    settle();
    vi.clearAllTimers();
    vi.advanceTimersByTime(1500);
    c.source.mockClear();
    c.log.length = 0;
    return { b, c };
  };

  it('a reset another tab stored is applied before the identity', () => {
    const { b, c } = stale();
    b.answer.store({ ...b.answer.stored(), reset: 'x1' });
    c.telemetry.identify('user-1');
    expect(c.source).toHaveBeenCalledTimes(1);
    expect(c.log).toEqual(['id:undefined', 'id:user-1']);
  });

  it('exactly one second after the last check: no read', () => {
    const { c } = stale();
    c.telemetry.identify('user-1');
    c.source.mockClear();
    vi.advanceTimersByTime(1000);
    c.telemetry.identify('user-2');
    expect(c.source).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    c.telemetry.identify('user-3');
    expect(c.source).toHaveBeenCalledTimes(1);
  });

  it('a read that fails pauses the gate and keeps the identity until a read succeeds', () => {
    const { b, c } = stale();
    b.answer.failReads('throw');
    c.telemetry.identify('user-1');
    expect(c.log).toEqual(['consent:unknown']);
    // While the gate is paused an identify starts no read of its own.
    vi.advanceTimersByTime(1500);
    c.source.mockClear();
    c.telemetry.identify('user-2');
    expect(c.source).not.toHaveBeenCalled();
    b.answer.restoreReads();
    check();
    expect(c.log).toEqual(['consent:unknown', 'consent:granted', 'id:user-2']);
  });

  it('while a consent write of this tab is outstanding: no read inside the call', () => {
    const { c } = stale();
    c.telemetry.resetIdentity();
    c.telemetry.identify('user-1');
    expect(c.source).not.toHaveBeenCalled();
    expect(c.log).toEqual(['id:undefined', 'id:user-1']);
  });

  it('before start and after destroy: no read', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.identify('user-1');
    expect(c.source).not.toHaveBeenCalled();
    c.telemetry.start();
    vi.clearAllTimers();
    c.telemetry.destroy();
    vi.advanceTimersByTime(1500);
    c.source.mockClear();
    c.telemetry.identify('user-2');
    expect(c.source).not.toHaveBeenCalled();
    expect(c.log).toEqual(['consent:granted', 'id:user-1']);
  });

  it('in a gate locked at the read at start: no read', () => {
    const b = browser();
    b.answer.failReads({ state: 'granted' });
    const c = b.client();
    c.telemetry.start();
    vi.advanceTimersByTime(1500);
    c.source.mockClear();
    c.telemetry.identify('user-1');
    expect(c.source).not.toHaveBeenCalled();
    expect(c.log).toEqual(['consent:denied']);
  });

  it('called from a connector handler: no read, and the identity follows the running operation', () => {
    const ref: { identify?: () => void } = {};
    const { c } = stale({ onRecord: () => ref.identify?.() });
    ref.identify = () => {
      ref.identify = undefined;
      vi.advanceTimersByTime(1500);
      c.source.mockClear();
      c.telemetry.identify('user-1');
      expect(c.source).not.toHaveBeenCalled();
    };
    c.telemetry.logEvent('one');
    expect(c.log).toEqual(['rec:one', 'id:user-1']);
  });

  it('called by the source or the writer while it runs: no read inside the call', () => {
    const b = browser();
    const ref: { identify?: () => void } = {};
    const c = b.client({
      source: () => {
        ref.identify?.();
        return b.answer.consentSource();
      },
      writer: (snapshot) => {
        ref.identify?.();
        b.answer.consentWriter(snapshot);
      },
    });
    c.telemetry.start();
    vi.clearAllTimers();
    ref.identify = () => c.telemetry.identify('user-1');
    vi.advanceTimersByTime(1500);
    c.source.mockClear();
    check();
    expect(c.source).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1500);
    c.telemetry.setConsent('unknown');
    c.source.mockClear();
    settle();
    // The write's own read, and none for the calls its source and its writer made.
    expect(c.source).toHaveBeenCalledTimes(1);
  });
});
