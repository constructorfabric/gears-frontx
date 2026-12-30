// Rules of the client's consent answer and of the gate's queue, driven through whole clients over one stored answer:
// - a client without a baseline refuses its own grant or unknown over a denial its first successful
//   read finds, whichever read that is;
// - an own consent change the stored answer holds already calls no writer and posts nothing, so a
//   store or a source that sets the state again on every write or read comes to rest;
// - a grant or unknown a later own denial superseded is never stored over that denial;
// - past the queue's limit an identify is kept only while no later call and no denied state drops it;
// - an own denial over a stored denial this tab does not know makes a marker, so another tab drops a
//   grant or unknown it could not store yet;
// - `identify` and a `setConsent` that is not a denial run the consent check first when the last check
//   is more than one second old.
// cpt-frontx-telemetry-dod-consent-source-write
// cpt-frontx-telemetry-dod-consent-source-reentry
// cpt-frontx-telemetry-dod-consent-source-store-at-call
// cpt-frontx-telemetry-dod-consent-gate-queue-drain-limit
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
      onIdentityChange?: (id: unknown) => void;
      onIdentityCleared?: () => void;
      unset?: boolean;
    } = {},
  ) => {
    const log: string[] = [];
    // The user each logged record carries.
    const users: unknown[] = [];
    const connector: TelemetryConnector = {
      onRecord: (record) => {
        if (record.name !== 'session_start') {
          log.push(`rec:${record.name}`);
          users.push(record.context_user_id);
        }
        options.onRecord?.(record.name);
      },
      onConsentChange: (state) => {
        log.push(`consent:${state}`);
        options.onConsentChange?.(state);
      },
      onIdentityChange: (id) => {
        log.push(`id:${String(id)}`);
        options.onIdentityChange?.(id);
      },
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
        ...(options.onIdentityCleared ? { onIdentityCleared: options.onIdentityCleared } : {}),
      } as TelemetryConfig,
      'production',
    );
    built.push(telemetry);
    return { telemetry, log, users, source, writer };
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
    // The read at the denial's call found the stored denial, which meets that denial: none is written.
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: 'r1', reset: 'x0' });
    expect(b.answer.writes).toEqual([]);
    expect(c.log).toEqual(['consent:unknown', 'consent:denied']);
  });
});

describe('an own denial stored at its call by a client without a baseline', () => {
  const deniedWhilePaused = () => {
    const b = browser();
    b.answer.failReads('throw');
    const c = b.client();
    c.telemetry.start();
    b.answer.restoreReads();
    // The store at the call is the first successful read; it sets no baseline.
    c.telemetry.setConsent('denied');
    expect(b.answer.stored().state).toBe('denied');
    return { b, c, marker: b.answer.stored().revocation };
  };

  it.each(['write', 'check'] as const)('is not taken for another tab\'s denial: the grant after it is stored (first read after it: %s)', (first) => {
    const { b, c, marker } = deniedWhilePaused();
    expect(marker).not.toBe('r0');
    c.telemetry.setConsent('granted');
    if (first === 'check') {
      window.dispatchEvent(new Event('pagehide'));
    }
    settle();
    check();
    settle();
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation: marker, reset: 'x0' });
    expect(c.log.at(-1)).toBe('consent:granted');
  });

  it('a denial another tab stored after it still refuses that grant', () => {
    const { b, c } = deniedWhilePaused();
    c.telemetry.setConsent('granted');
    b.otherDenies();
    settle();
    check();
    settle();
    expect(b.answer.stored()).toEqual({ state: 'denied', revocation: 'r1', reset: 'x0' });
    expect(c.log.at(-1)).toBe('consent:denied');
  });
});

describe('a grant or unknown a later own denial superseded', () => {
  const DENIED = { state: 'denied', revocation: 'r0', reset: 'x0' } as const;
  const twoTabs = (initial: Snapshot) => {
    const b = browser(initial);
    const a = b.client();
    const other = b.client();
    a.telemetry.start();
    other.telemetry.start();
    settle();
    return { b, a, other };
  };
  // Grants one lock at a time and gives the stored state after each.
  const grantLocks = (b: ReturnType<typeof browser>, after: () => void = () => {}) => {
    const seen: TelemetryConsentState[] = [];
    while (currentWebLocks()?.grantNext()) {
      seen.push(b.answer.stored().state);
      after();
    }
    return seen;
  };

  it.each(['granted', 'unknown'] as const)('over a stored denial: no lock stores %s, and no other tab hears of it', (state) => {
    const { b, a, other } = twoTabs(DENIED);
    a.telemetry.setConsent(state);
    a.telemetry.setConsent('denied');
    const seen = grantLocks(b, () => {
      b.deliver();
      check();
      other.telemetry.logEvent('in_the_gap');
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(['denied']));
    settle();
    expect(b.answer.writes.filter((write) => write.state !== 'denied')).toEqual([]);
    expect(other.log).toEqual(['consent:denied']);
    expect(a.log.at(-1)).toBe('consent:denied');
  });

  it('a page that unloads after the first lock leaves denied for the next page load', () => {
    const { b, a } = twoTabs(DENIED);
    a.telemetry.setConsent('granted');
    a.telemetry.setConsent('denied');
    currentWebLocks()?.grantNext();
    currentWebLocks()?.drop();
    const reloaded = b.client();
    reloaded.telemetry.start();
    expect(reloaded.log).toEqual(['consent:denied']);
  });

  it('a denial whose store at the call failed: the grant before it is not stored either', () => {
    const { b, a } = twoTabs({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    a.telemetry.setConsent('granted');
    b.answer.failWrites(true);
    a.telemetry.setConsent('denied');
    b.answer.failWrites(false);
    currentWebLocks()?.grantNext();
    expect(b.answer.stored().state).toBe('unknown');
    settle();
    expect(b.answer.stored().state).toBe('denied');
    expect(b.answer.stored().revocation).not.toBe('r0');
  });

  it.each([
    ['denied', ['consent:denied', 'consent:granted']],
    ['granted', ['consent:granted', 'consent:denied', 'consent:granted']],
  ] as const)('grant, denial, grant over a stored %s answer: granted, with one new marker the other tab applies once', (state, heard) => {
    const { b, a, other } = twoTabs({ state, revocation: 'r0', reset: 'x0' });
    a.telemetry.setConsent('granted');
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    grantLocks(b, () => {
      b.deliver();
      check();
    });
    settle();
    check();
    settle();
    expect(b.answer.stored().state).toBe('granted');
    const markers = new Set(b.answer.writes.map((write) => write.revocation).filter((marker) => marker !== 'r0'));
    expect(markers).toEqual(new Set([b.answer.stored().revocation]));
    expect(other.log.filter((line) => line.startsWith('consent:'))).toEqual(heard);
    expect(a.log.at(-1)).toBe('consent:granted');
  });

  it('the same over a stored denial this tab knows: the denial makes no marker, and the last grant makes one', () => {
    const { b, a, other } = twoTabs({ state: 'granted', revocation: 'r0', reset: 'x0' });
    a.telemetry.setConsent('denied');
    settle();
    b.deliver();
    const known = b.answer.stored().revocation;
    b.answer.writes.length = 0;
    a.telemetry.setConsent('granted');
    a.telemetry.setConsent('denied');
    expect(b.answer.writes).toEqual([]);
    a.telemetry.setConsent('granted');
    settle();
    b.deliver();
    expect(b.answer.writes.map((write) => write.state)).toEqual(['granted']);
    expect(b.answer.stored().revocation).not.toBe(known);
    expect(other.log).toEqual(['consent:granted', 'consent:denied', 'consent:granted']);
  });

  it('a denial whose store at the call failed over a stored denial: the grant after it stores the marker made there', () => {
    const { b, a } = twoTabs(DENIED);
    const made: string[] = [];
    a.writer.mockImplementationOnce((snapshot) => {
      made.push(snapshot.revocation);
      throw new Error('storage unavailable');
    });
    a.telemetry.setConsent('granted');
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    settle();
    expect(made).toHaveLength(1);
    expect(made[0]).not.toBe('r0');
    expect(b.answer.writes).toEqual([{ state: 'granted', revocation: made[0], reset: 'x0' }]);
  });

  it('a grant after everything settled is stored and announced', () => {
    const { b, a, other } = twoTabs(DENIED);
    a.telemetry.setConsent('granted');
    a.telemetry.setConsent('denied');
    settle();
    const before = b.posts();
    const { revocation } = b.answer.stored();
    a.telemetry.setConsent('granted');
    settle();
    b.deliver();
    expect(b.answer.stored()).toEqual({ state: 'granted', revocation, reset: 'x0' });
    expect(b.posts()).toBe(before + 1);
    expect(other.log).toEqual(['consent:denied', 'consent:granted']);
  });
});

describe('known limit: a store at the call made from a read older than another tab\'s finished denial', () => {
  // Two browser processes can show a write to each other a moment late. The reset's read at its call
  // still returns the answer from before the denial, so its store puts that answer back.
  it('puts the granted answer back, and the denying tab applies it on its next check', () => {
    const b = browser();
    const ref: { stale?: Snapshot } = {};
    const a = b.client({
      source: () => {
        const { stale } = ref;
        ref.stale = undefined;
        return stale ?? b.answer.consentSource();
      },
    });
    const denying = b.client();
    a.telemetry.start();
    denying.telemetry.start();
    settle();
    const before = b.answer.stored();
    denying.telemetry.setConsent('denied');
    settle();
    expect(b.answer.stored().state).toBe('denied');
    ref.stale = before;
    a.telemetry.resetIdentity();
    settle();
    check();
    settle();
    expect(b.answer.stored()).toMatchObject({ state: 'granted', revocation: 'r0' });
    expect(denying.log.filter((line) => line.startsWith('consent:'))).toEqual(['consent:granted', 'consent:denied', 'consent:granted']);
  });
});

describe('an identify among the calls past the queue\'s limit', () => {
  type Tab = ReturnType<ReturnType<typeof browser>['client']>['telemetry'];
  // One record handler makes `extra` grants and then `calls`; gives what the connector heard of
  // identities after it and the user a later record carries.
  const run = (extra: number, calls: (tab: Tab) => void, before: (tab: Tab) => void = () => {}, initial?: Partial<Snapshot>) => {
    const b = browser(initial);
    const ref: { act?: () => void } = {};
    const c = b.client({ onRecord: (name) => (name === 'trigger' ? ref.act?.() : undefined) });
    c.telemetry.start();
    settle();
    before(c.telemetry);
    settle();
    ref.act = () => {
      ref.act = undefined;
      for (let index = 0; index < extra; index += 1) {
        c.telemetry.setConsent('granted');
      }
      calls(c.telemetry);
    };
    c.log.length = 0;
    c.telemetry.logEvent('trigger');
    settle();
    c.telemetry.setConsent('granted');
    settle();
    c.telemetry.logEvent('later');
    settle();
    expect(c.log.at(-1)).toBe('rec:later');
    return { identities: c.log.filter((line) => line.startsWith('id:')), user: c.users.at(-1) };
  };

  it.each<[string, (tab: Tab) => void, { identities: string[]; user: unknown }]>([
    [
      'before a denial and a regrant: dropped',
      (tab) => {
        tab.identify('alice');
        tab.setConsent('denied');
        tab.setConsent('granted');
      },
      { identities: [], user: undefined },
    ],
    [
      'while denied: dropped',
      (tab) => {
        tab.setConsent('denied');
        tab.identify('alice');
        tab.setConsent('granted');
      },
      { identities: [], user: undefined },
    ],
    [
      'after the regrant: kept',
      (tab) => {
        tab.setConsent('denied');
        tab.setConsent('granted');
        tab.identify('alice');
      },
      { identities: ['id:alice'], user: 'alice' },
    ],
    [
      'before the denial and again after the regrant: passed once',
      (tab) => {
        tab.identify('alice');
        tab.setConsent('denied');
        tab.setConsent('granted');
        tab.identify('alice');
      },
      { identities: ['id:alice'], user: 'alice' },
    ],
    [
      'before a reset: dropped',
      (tab) => {
        tab.identify('alice');
        tab.resetIdentity();
      },
      { identities: ['id:undefined'], user: undefined },
    ],
    [
      'after a reset: kept',
      (tab) => {
        tab.resetIdentity();
        tab.identify('alice');
      },
      { identities: ['id:undefined', 'id:alice'], user: 'alice' },
    ],
    [
      'after a reset and before a denial: dropped',
      (tab) => {
        tab.resetIdentity();
        tab.identify('alice');
        tab.setConsent('denied');
        tab.setConsent('granted');
      },
      { identities: ['id:undefined'], user: undefined },
    ],
    [
      'under unknown after a denial: held for the grant',
      (tab) => {
        tab.setConsent('denied');
        tab.setConsent('unknown');
        tab.identify('alice');
      },
      { identities: ['id:alice'], user: 'alice' },
    ],
  ])('%s, with 10 and with 100 calls before it', (_name, calls, outcome) => {
    expect(run(10, calls)).toEqual(outcome);
    expect(run(100, calls)).toEqual(outcome);
  });

  it('asked while the state was denied from before the dropped calls: dropped', () => {
    // The denial is the last of the calls that still run; the identify is the first dropped one.
    const calls = (tab: Tab) => {
      tab.setConsent('denied');
      tab.identify('alice');
      tab.setConsent('granted');
    };
    expect(run(99, calls)).toEqual({ identities: [], user: undefined });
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
    return { b, c, finish, notify: () => later.splice(0).forEach((run) => run()) };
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

  // An own change that waits for its lock is not undone by the subscriber the store of a later reset
  // tells: the reset stores that change with it.
  const RESETS: [string, (telemetry: ReturnType<ReturnType<typeof browser>['client']>['telemetry'], user: string) => void, string[]][] = [
    ['resetIdentity', (telemetry) => telemetry.resetIdentity(), []],
    ['identify of another user', (telemetry, user) => void telemetry.identify(user), ['id']],
  ];
  // Runs the notifications due now, as a microtask would, with no lock granted.
  const echoes = (how: 'inside' | 'later', initial?: Partial<Snapshot>) => {
    const t = echoingWriter(how, initial);
    t.c.telemetry.identify('a');
    t.c.log.length = 0;
    return t;
  };

  describe.each(['inside', 'later'] as const)('a subscriber told %s the writer, with an own change that waits for its lock', (how) => {
    it.each(RESETS)('a change to unknown and then %s: no record passes, and unknown is stored', (_name, reset) => {
      const { b, c, finish, notify } = echoes(how);
      c.telemetry.setConsent('unknown');
      reset(c.telemetry, 'b');
      notify();
      c.telemetry.logEvent('r');
      window.dispatchEvent(new Event('pagehide'));
      expect(c.log).toEqual(['consent:unknown', 'id:undefined']);
      expect(b.answer.stored().state).toBe('unknown');
      expect(finish()).toBeLessThan(10);
      vi.advanceTimersByTime(3000);
      finish();
      expect(c.log).toEqual(['consent:unknown', 'id:undefined']);
      expect(b.answer.stored()).toMatchObject({ state: 'unknown', revocation: 'r0' });
    });

    it.each(RESETS)('%s, a change to unknown and the same again: unknown is stored', (_name, reset) => {
      const { b, c, finish, notify } = echoes(how);
      reset(c.telemetry, 'b');
      notify();
      c.telemetry.setConsent('unknown');
      reset(c.telemetry, 'c');
      notify();
      expect(finish()).toBeLessThan(10);
      for (let round = 0; round < 5; round += 1) {
        vi.advanceTimersByTime(1000);
        finish();
      }
      expect(b.answer.stored().state).toBe('unknown');
      expect(c.log.filter((line) => line.startsWith('consent:'))).toEqual(['consent:unknown']);
      expect(idle()).toEqual(IDLE);
    });

    it.each(['unknown', 'denied'] as const)('a reset whose store at the call failed and then %s: the write of the reset undoes nothing', (state) => {
      const { b, c, finish } = echoes(how);
      b.answer.failWrites(true);
      c.telemetry.resetIdentity();
      c.telemetry.setConsent(state);
      b.answer.failWrites(false);
      expect(finish()).toBeLessThan(10);
      vi.advanceTimersByTime(3000);
      finish();
      expect(c.log).toEqual(['id:undefined', `consent:${state}`]);
      expect(b.answer.writes.map((write) => write.state)).toEqual([state]);
      expect(new Set(b.answer.writes.map((write) => write.revocation)).size).toBe(1);
      expect(b.answer.stored().reset).not.toBe('x0');
      expect(idle()).toEqual(IDLE);
    });

    it('a denial whose store at the call failed, then a reset and an identify: denied throughout, with one marker', () => {
      const { b, c, finish, notify } = echoes(how);
      b.answer.failWrites(true);
      c.telemetry.setConsent('denied');
      b.answer.failWrites(false);
      c.telemetry.resetIdentity();
      notify();
      c.telemetry.identify('b');
      expect(c.log).toEqual(['consent:denied', 'id:undefined']);
      const { state, revocation } = b.answer.stored();
      expect(state).toBe('denied');
      expect(revocation).not.toBe('r0');
      expect(finish()).toBeLessThan(10);
      vi.advanceTimersByTime(3000);
      finish();
      expect(c.log).toEqual(['consent:denied', 'id:undefined']);
      expect(b.answer.stored()).toMatchObject({ state: 'denied', revocation });
      expect(new Set(b.answer.writes.map((write) => write.revocation))).toEqual(new Set([revocation]));
    });
  });

  // A grant is stored under its lock only, so a reset stores the state from before it. A subscriber that
  // sets that state again cancels the grant: it is not told apart from one that asks the next user.
  it.each(['inside', 'later'] as const)('a reset, a grant and a reset, a subscriber told %s the writer: ends unknown', (how) => {
    const { b, c, finish, notify } = echoes(how, { state: 'unknown', revocation: 'r0', reset: 'x0' });
    c.telemetry.resetIdentity();
    notify();
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    expect(b.answer.stored().state).toBe('unknown');
    notify();
    expect(finish()).toBeLessThan(10);
    vi.advanceTimersByTime(3000);
    finish();
    expect(c.log.filter((line) => line.startsWith('consent:'))).toEqual(['consent:granted', 'consent:unknown']);
    expect(b.answer.stored().state).toBe('unknown');
  });

  it('a change to unknown, a reset and another tab\'s denial: the reset stores no unknown over the denial', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    settle();
    c.telemetry.setConsent('unknown');
    b.otherDenies();
    c.telemetry.resetIdentity();
    expect(b.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    settle();
    check();
    settle();
    expect(b.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    expect(c.log.pop()).toBe('consent:denied');
  });

  it('another tab\'s grant after an own denial stored at its call: a later reset leaves that grant', () => {
    const b = browser();
    const c = b.client();
    c.telemetry.start();
    settle();
    c.telemetry.setConsent('denied');
    const { revocation } = b.answer.stored();
    b.answer.store({ ...b.answer.stored(), state: 'granted' });
    c.telemetry.resetIdentity();
    expect(b.answer.stored()).toMatchObject({ state: 'granted', revocation });
  });

  it('a change to unknown the application asks for and a reset a handler asks for: the other tabs are told', () => {
    const b = browser();
    const ref: { act?: () => void } = {};
    const c = b.client({ onConsentChange: () => ref.act?.() });
    c.telemetry.start();
    settle();
    const before = b.posts();
    ref.act = () => {
      ref.act = undefined;
      c.telemetry.resetIdentity();
    };
    c.telemetry.setConsent('unknown');
    expect(b.answer.stored().state).toBe('unknown');
    settle();
    expect(b.posts()).toBeGreaterThan(before);
  });

  it('the same when the application repeats the change and an earlier write is still running: one message', () => {
    const b = browser();
    const ref: { act?: () => void } = {};
    const c = b.client({ onConsentChange: () => ref.act?.() });
    c.telemetry.start();
    settle();
    const before = b.posts();
    // Stores nothing and posts nothing, and holds the line.
    c.telemetry.setConsent('granted');
    ref.act = () => {
      ref.act = undefined;
      c.telemetry.resetIdentity();
    };
    c.telemetry.setConsent('unknown');
    c.telemetry.setConsent('unknown');
    settle();
    expect(b.answer.stored().state).toBe('unknown');
    expect(b.posts()).toBe(before + 1);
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

  // A client whose store notifies its subscriber in a microtask, in a browser that reports the lock
  // released a few microtasks after the callback returned.
  const microtaskEcho = (initial?: Partial<Snapshot>) => {
    const b = browser(initial);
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
    return { b, c };
  };

  it('a subscriber told in a microtask, before the browser reports the lock released: one marker', async () => {
    const { b, c } = microtaskEcho();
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

  it('the same after a grant over a stored denial, whose own denial needed no marker: none', async () => {
    // This tab knows the stored denial: it made that denial itself.
    const { b, c } = microtaskEcho();
    c.telemetry.setConsent('denied');
    await vi.advanceTimersByTimeAsync(10);
    const { revocation } = b.answer.stored();
    const before = b.posts();
    b.answer.writes.length = 0;
    b.answer.failReads('throw');
    c.telemetry.setConsent('denied');
    b.answer.restoreReads();
    c.telemetry.setConsent('granted');
    await vi.advanceTimersByTimeAsync(10);
    expect(b.answer.writes).toEqual([{ state: 'granted', revocation, reset: 'x0' }]);
    expect(b.posts()).toBe(before + 1);
  });

  it('a subscriber told in a microtask of a denial over the stored denial the tab started under: one marker', async () => {
    const { b, c } = microtaskEcho({ state: 'denied', revocation: 'r0', reset: 'x0' });
    c.telemetry.setConsent('denied');
    const { revocation } = b.answer.stored();
    expect(revocation).not.toBe('r0');
    await vi.advanceTimersByTimeAsync(10);
    expect(b.answer.writes).toEqual([{ state: 'denied', revocation, reset: 'x0' }]);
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
    const again = () => (ref.set = () => c.telemetry.setConsent('granted'));
    again();
    return { b, c, again, stop: () => (ref.set = undefined) };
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

  // The source or the writer answers the state from before the denial or the reset it helps to store.
  it.each([
    ['the state it returns', () => undefined],
    ['granted', () => 'granted' as const],
  ])('a source that sets %s in the read of a denial at its call: the denial stands', (_name, fixed) => {
    const b = browser();
    const ref: { set?: (state: TelemetryConsentState) => void } = {};
    const c = b.client({
      source: () => {
        const read = b.answer.consentSource();
        ref.set?.(fixed() ?? read.state);
        return read;
      },
    });
    c.telemetry.start();
    settle();
    c.log.length = 0;
    ref.set = (state) => c.telemetry.setConsent(state);
    c.telemetry.setConsent('denied');
    c.telemetry.identify('u');
    c.telemetry.logEvent('r');
    expect(c.log).toEqual(['consent:denied']);
    expect(b.answer.stored().state).toBe('denied');
  });

  it('a source that sets the state it returns: a denial stays after its lock and every later check', () => {
    const b = browser();
    const ref: { set?: (state: TelemetryConsentState) => void } = {};
    const c = b.client({
      source: () => {
        const read = b.answer.consentSource();
        ref.set?.(read.state);
        return read;
      },
    });
    c.telemetry.start();
    settle();
    c.log.length = 0;
    ref.set = (state) => c.telemetry.setConsent(state);
    c.telemetry.setConsent('denied');
    for (let round = 0; round < 3; round += 1) {
      rest();
      vi.advanceTimersByTime(1000);
    }
    expect(c.log).toEqual(['consent:denied']);
    expect(b.answer.stored().state).toBe('denied');
    expect(b.answer.writes).toHaveLength(1);
  });

  it('a source that sets granted in the read of a reset at its call: the own change to unknown stands', () => {
    const { b, c, stop, again } = echoingSource();
    c.log.length = 0;
    stop();
    c.telemetry.setConsent('unknown');
    again();
    c.telemetry.resetIdentity();
    stop();
    expect(c.log).toEqual(['consent:unknown', 'id:undefined']);
    expect(b.answer.stored().state).toBe('unknown');
  });

  it('a writer that sets granted while a denial is stored at its call: the denial stands; a denial it sets is kept', () => {
    const b = browser();
    const ref: { set?: () => void } = {};
    const c = b.client({
      writer: (snapshot) => {
        b.answer.consentWriter(snapshot);
        ref.set?.();
      },
    });
    c.telemetry.start();
    settle();
    c.log.length = 0;
    ref.set = () => {
      ref.set = undefined;
      c.telemetry.setConsent('granted');
    };
    c.telemetry.setConsent('denied');
    settle();
    expect(c.log).toEqual(['consent:denied']);
    expect(b.answer.stored().state).toBe('denied');
    c.telemetry.setConsent('granted');
    settle();
    c.log.length = 0;
    ref.set = () => {
      ref.set = undefined;
      c.telemetry.setConsent('denied');
    };
    c.telemetry.resetIdentity();
    settle();
    expect(c.log).toEqual(['id:undefined', 'consent:denied']);
    expect(b.answer.stored().state).toBe('denied');
  });

  // The writer's subscribers make `calls` one after the other inside the first store.
  const subscribed = (initial: Partial<Snapshot> | undefined, calls: TelemetryConsentState[], before?: (telemetry: ReturnType<ReturnType<typeof browser>['client']>['telemetry']) => void) => {
    const b = browser(initial);
    const ref: { set?: (state: TelemetryConsentState) => void } = {};
    const c = b.client({
      writer: (snapshot) => {
        b.answer.consentWriter(snapshot);
        for (const state of ref.set === undefined ? [] : calls.splice(0)) {
          ref.set?.(state);
        }
      },
    });
    ref.set = (state) => c.telemetry.setConsent(state);
    before?.(c.telemetry);
    c.telemetry.start();
    if (before === undefined) {
      settle();
      c.log.length = 0;
    }
    return { b, c };
  };

  it('a subscriber that asks again for a reset: its unknown is told and stored, and no later record passes', () => {
    const { b, c } = subscribed(undefined, ['unknown']);
    c.telemetry.resetIdentity();
    c.telemetry.logEvent('r');
    expect(c.log).toEqual(['id:undefined', 'consent:unknown']);
    settle();
    check();
    settle();
    expect(c.log).toEqual(['id:undefined', 'consent:unknown']);
    expect(b.answer.stored()).toMatchObject({ state: 'unknown', revocation: 'r0' });
  });

  it('the same for a reset called before start', () => {
    const { b, c } = subscribed(undefined, ['unknown'], (telemetry) => telemetry.resetIdentity());
    c.telemetry.logEvent('r');
    settle();
    check();
    settle();
    expect(c.log.filter((line) => line.startsWith('consent:'))).toEqual(['consent:granted', 'consent:unknown']);
    expect(c.log).not.toContain('rec:r');
    expect(b.answer.stored().state).toBe('unknown');
  });

  it('an unknown a subscriber sets while a reset is stored cancels a waiting grant, also when it repeats the stored state', () => {
    const { b, c } = subscribed({ state: 'unknown', revocation: 'r0', reset: 'x0' }, ['unknown']);
    c.telemetry.identify('a');
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.identify('b');
    c.telemetry.logEvent('r');
    const told = ['consent:granted', 'id:a', 'id:undefined', 'consent:unknown'];
    expect(c.log).toEqual(told);
    settle();
    check();
    settle();
    expect(c.log).toEqual(told);
    expect(b.answer.writes.map((write) => write.state)).toEqual(['unknown']);
    expect(b.answer.stored().state).toBe('unknown');
  });

  it('a subscriber asks again for a reset over an unknown of another tab this tab has not read: no user and no record pass', () => {
    const { b, c } = subscribed(undefined, ['unknown']);
    c.telemetry.identify('a');
    c.log.length = 0;
    b.answer.store({ ...b.answer.stored(), state: 'unknown' });
    c.telemetry.resetIdentity();
    c.telemetry.identify('b');
    c.telemetry.logEvent('r');
    expect(c.log).toEqual(['id:undefined', 'consent:unknown']);
    settle();
    check();
    settle();
    expect(c.log).toEqual(['id:undefined', 'consent:unknown']);
    expect(b.answer.stored().state).toBe('unknown');
  });

  it('a grant and an unknown a subscriber sets while a denial is stored are dropped', () => {
    const { b, c } = subscribed(undefined, ['unknown', 'granted']);
    c.telemetry.setConsent('denied');
    settle();
    expect(c.log).toEqual(['consent:denied']);
    expect(b.answer.stored().state).toBe('denied');
  });

  it.each<[string, boolean]>([
    ['after start', false],
    ['called before start', true],
  ])('a denial and then a grant from two subscribers while a reset %s is stored: denied', (_name, early) => {
    const { b, c } = subscribed(undefined, ['denied', 'granted'], early ? (telemetry) => telemetry.resetIdentity() : undefined);
    if (!early) {
      c.telemetry.resetIdentity();
    }
    c.telemetry.logEvent('r');
    settle();
    expect(c.log.filter((line) => line.startsWith('consent:')).pop()).toBe('consent:denied');
    expect(c.log).not.toContain('rec:r');
    expect(b.answer.stored().state).toBe('denied');
  });

  it('a grant whose lock was asked for before a change to unknown a reset stored: no lock stores it', () => {
    const b = browser({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = b.client();
    c.telemetry.start();
    settle();
    c.telemetry.setConsent('granted');
    c.telemetry.setConsent('unknown');
    c.telemetry.resetIdentity();
    expect(b.answer.stored().state).toBe('unknown');
    while (currentWebLocks()?.grantNext()) {
      expect(b.answer.stored().state).toBe('unknown');
    }
    expect(b.answer.writes.map((write) => write.state)).toEqual(['unknown']);
    c.telemetry.setConsent('granted');
    settle();
    expect(b.answer.stored().state).toBe('granted');
  });

  it('grants and changes to unknown in turn around a reset: no lock stores a grant over the unknown the reset stored', () => {
    const b = browser({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = b.client();
    c.telemetry.start();
    settle();
    c.telemetry.setConsent('granted');
    c.telemetry.setConsent('unknown');
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('granted');
    c.telemetry.setConsent('unknown');
    while (currentWebLocks()?.grantNext()) {
      expect(b.answer.stored().state).toBe('unknown');
    }
    expect(b.answer.writes.map((write) => write.state)).toEqual(['unknown']);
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

  it('survives a page that unloads right after the call: the other tab discards its unsaved grant at its next check', () => {
    const { b, a, denying, writer } = twoDenied();
    writer.broken = true;
    a.telemetry.setConsent('granted');
    settle();
    writer.broken = false;
    denying.telemetry.setConsent('denied');
    const stored = b.answer.stored();
    expect(stored).toEqual({ state: 'denied', revocation: expect.any(String), reset: 'x0' });
    expect(stored.revocation).not.toBe('r0');
    // The page unloads: its lock is never granted, so nothing is announced.
    currentWebLocks()?.drop();
    expect(b.posts()).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(a.log).toEqual(['consent:denied', 'consent:granted', 'consent:denied']);
    checks(b);
    expect(b.answer.stored()).toEqual(stored);
    expect(b.answer.writes).toEqual([stored]);
  });

  it('the marker made at the call is the one the write under the lock keeps, also when the store at the call failed', () => {
    const { b, denying } = twoDenied();
    const made: string[] = [];
    denying.writer.mockImplementationOnce((snapshot) => {
      made.push(snapshot.revocation);
      throw new Error('storage unavailable');
    });
    denying.telemetry.setConsent('denied');
    expect(b.answer.writes).toEqual([]);
    settle();
    expect(b.answer.writes).toEqual([{ state: 'denied', revocation: made[0], reset: 'x0' }]);
    expect(made[0]).not.toBe('r0');
    expect(b.posts()).toBe(1);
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

  // An application built for a client that stores a denial under the lock only stores the denied state
  // itself before the call, with a new revocation marker and the reset marker as it is.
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
    // The one read is the store's at the call: a denial that is stored there asks for no check.
    expect(c.source).toHaveBeenCalledTimes(1);
    expect(b.answer.stored().state).toBe('denied');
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
    c.telemetry.identify('user-1');
    expect(c.source).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    c.telemetry.identify('user-1');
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
    c.telemetry.identify('user-1');
    expect(c.source).not.toHaveBeenCalled();
    b.answer.restoreReads();
    check();
    expect(c.log).toEqual(['consent:unknown', 'consent:granted', 'id:user-1']);
  });

  it('while a consent write of this tab is outstanding: no read inside the call', () => {
    const { c } = stale();
    c.telemetry.resetIdentity();
    // The reset's own read at its call is no consent check.
    c.source.mockClear();
    c.telemetry.identify('user-1');
    expect(c.source).not.toHaveBeenCalled();
    expect(c.log).toEqual(['id:undefined', 'id:user-1']);
  });

  // The denial is a later call than the one whose own check led to it.
  it.each([
    ['a handler', 'granted'],
    ['a handler', 'unknown'],
    ['the onIdentityCleared callback', 'granted'],
    ['the onIdentityCleared callback', 'unknown'],
  ] as const)('a denial %s makes on hearing what the check found stands over the call for %s', (by, state) => {
    const ref: { act?: () => void } = {};
    const { b, c } = stale(
      by === 'a handler' ? { onIdentityChange: (id) => id === undefined && ref.act?.() } : { onIdentityCleared: () => ref.act?.() },
    );
    b.answer.store({ ...b.answer.stored(), reset: 'x1' });
    ref.act = () => c.telemetry.setConsent('denied');
    c.telemetry.setConsent(state);
    expect(c.log).toEqual(['id:undefined', 'consent:denied']);
    settle();
    check();
    settle();
    expect(c.log).toEqual(['id:undefined', 'consent:denied']);
    expect(b.answer.stored().state).toBe('denied');
  });

  it('a source that sets the denied state it reads does not discard a grant the user makes', () => {
    const b = browser({ state: 'denied', revocation: 'r0', reset: 'x0' });
    const ref: { set?: (state: TelemetryConsentState) => void } = {};
    const c = b.client({
      source: () => {
        const read = b.answer.consentSource();
        ref.set?.(read.state);
        return read;
      },
    });
    c.telemetry.start();
    settle();
    vi.clearAllTimers();
    vi.advanceTimersByTime(1500);
    c.log.length = 0;
    ref.set = (state) => c.telemetry.setConsent(state);
    c.telemetry.setConsent('granted');
    expect(c.log).toEqual(['consent:granted']);
  });

  // While a write of this tab is outstanding the calls make no check: they would read the answer
  // from before that write.
  describe('with a write of this tab outstanding for longer than a second', () => {
    it('a source that sets the state it reads does not undo a grant that waits for its lock', () => {
      const b = browser({ state: 'unknown', revocation: 'r0', reset: 'x0' });
      const ref: { set?: (state: TelemetryConsentState) => void } = {};
      const c = b.client({
        source: () => {
          const read = b.answer.consentSource();
          ref.set?.(read.state);
          return read;
        },
      });
      c.telemetry.start();
      settle();
      c.log.length = 0;
      ref.set = (state) => c.telemetry.setConsent(state);
      vi.clearAllTimers();
      c.telemetry.setConsent('granted');
      vi.advanceTimersByTime(1500);
      c.telemetry.identify('u');
      expect(c.log).toEqual(['consent:granted', 'id:u']);
    });

    it('a waiting grant is not told unknown when another tab reset', () => {
      const b = browser({ state: 'unknown', revocation: 'r0', reset: 'x0' });
      const c = b.client();
      c.telemetry.start();
      settle();
      c.log.length = 0;
      c.telemetry.setConsent('granted');
      b.answer.store({ ...b.answer.stored(), reset: 'x1' });
      vi.advanceTimersByTime(5000);
      c.telemetry.identify('u');
      expect(c.log).toEqual(['consent:granted', 'id:u']);
    });

    // The limit of the consent-source feature: no check is made, so the calls pass before the denial.
    it('known limit: a reset and an identify pass the new user before another tab\'s denial, which the write then finds; no record passes', () => {
      const { b, c } = stale();
      b.otherDenies();
      vi.advanceTimersByTime(1500);
      c.telemetry.resetIdentity();
      c.telemetry.identify('b');
      c.telemetry.logEvent('r');
      expect(c.log).toEqual(['id:undefined', 'id:b']);
      settle();
      check();
      settle();
      expect(c.log).toEqual(['id:undefined', 'id:b', 'consent:denied']);
      expect(b.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    });

    it('one failed read does not pause the client while the write waits', () => {
      const { b, c } = stale();
      c.telemetry.resetIdentity();
      vi.advanceTimersByTime(1500);
      b.answer.failReads('throw');
      c.telemetry.identify('u');
      b.answer.restoreReads();
      vi.advanceTimersByTime(30_000);
      expect(c.log).toEqual(['id:undefined', 'id:u']);
    });

    it('a call between the lock callback and the steps after it does not take the marker just stored for another tab\'s', async () => {
      const b = browser();
      const ref: { act?: () => void } = {};
      const c = b.client({
        writer: (snapshot) => {
          b.answer.consentWriter(snapshot);
          queueMicrotask(() => ref.act?.());
        },
      });
      c.telemetry.start();
      settle();
      vi.clearAllTimers();
      vi.advanceTimersByTime(1500);
      c.log.length = 0;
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
      // The denial's read at the call fails, so the write of the grant stores the marker of the denial.
      b.answer.failReads('throw');
      c.telemetry.setConsent('denied');
      b.answer.restoreReads();
      c.telemetry.setConsent('granted');
      ref.act = () => {
        ref.act = undefined;
        c.telemetry.identify('u');
      };
      vi.advanceTimersByTime(1500);
      await vi.advanceTimersByTimeAsync(10);
      expect(ref.act).toBeUndefined();
      expect(c.log).toEqual(['consent:denied', 'consent:granted', 'id:u']);
    });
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
