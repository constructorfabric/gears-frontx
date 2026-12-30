// Verifies cpt-frontx-telemetry-dod-consent-source-identity-cleared: the `onIdentityCleared`
// callback after a consent check or a consent write that applied a denial or a reset another tab
// made. Two clients linked on the shared answer, the Web Locks stand-in and the `BroadcastChannel`
// stand-in; the second has the callback, which notes each call in one log with its connector's calls.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig, TelemetryIdentityClearedReason } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { storageStandIn } from './helpers/storageStandIn';
import { currentWebLocks } from './helpers/webLocks';

let infos: MockInstance<(...args: unknown[]) => void>;
let errors: MockInstance<(...args: unknown[]) => void>;

beforeEach(() => {
  vi.useFakeTimers({ now: 1e12 });
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  infos = vi.spyOn(console, 'info').mockImplementation(() => {});
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('localStorage', storageStandIn().storage);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Tab = ReturnType<typeof createTelemetryWithBuildKind>;
type Callback = (event: { reason: TelemetryIdentityClearedReason }, tab: Tab) => unknown;

function tabs(options: { build?: BuildKind; callback?: Callback; state?: 'granted' | 'unknown' | 'denied'; withChannel?: boolean } = {}) {
  const channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  const answer: SharedAnswer = sharedAnswer({ state: options.state ?? 'granted', revocation: 'r0', reset: 'x0' });
  const log: string[] = [];
  const recorder: TelemetryConnector = {
    onRecord: (r) => void log.push(`rec:${r.name}`),
    onConsentChange: (s) => void log.push(`consent:${s}`),
    onIdentityChange: (id) => void log.push(`id:${String(id)}`),
  };
  const config = (extra: Partial<TelemetryConfig>, connector: TelemetryConnector): TelemetryConfig =>
    ({
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      verbose: true,
      connectors: [connector],
      consent: consentOptions(answer),
      ...extra,
    }) as TelemetryConfig;
  const first = createTelemetryWithBuildKind(config({}, {}), options.build ?? 'production');
  const second: Tab = createTelemetryWithBuildKind(
    config(
      {
        onIdentityCleared: (event) => {
          log.push(`callback:${event.reason}`);
          return options.callback?.(event, second);
        },
      },
      recorder,
    ),
    options.build ?? 'production',
  );
  first.start();
  second.start();
  log.length = 0;
  const calls = () => log.filter((line) => line.startsWith('callback:'));
  const destroyAll = () => {
    for (const tab of [first, second]) {
      try {
        tab.destroy();
      } catch {
        // Not judged here.
      }
    }
  };
  return { first, second, answer, log, calls, channel, destroyAll };
}

describe('onIdentityCleared after a denial or a reset of another tab', () => {
  it('a denial delivered by message gives one call with consent-revoked, after the connector was told denied', () => {
    const t = tabs();
    t.first.setConsent('denied');
    settle();
    t.channel.deliverAll();
    expect(t.log).toEqual(['consent:denied', 'callback:consent-revoked']);
    t.destroyAll();
  });

  it('a denial found by the backup check with messages dropped gives one call with consent-revoked', () => {
    const t = tabs();
    t.first.setConsent('denied');
    settle();
    vi.advanceTimersByTime(1000);
    expect(t.log).toEqual(['consent:denied', 'callback:consent-revoked']);
    vi.advanceTimersByTime(3000);
    expect(t.calls()).toHaveLength(1);
    t.destroyAll();
  });

  it('a reset gives one call with remote-reset, after the connector received the cleared identity', () => {
    const t = tabs();
    t.second.identify('a');
    settle();
    t.log.length = 0;
    t.first.resetIdentity();
    settle();
    t.channel.deliverAll();
    expect(t.log).toEqual(['id:undefined', 'callback:remote-reset']);
    t.destroyAll();
  });

  it('a denial and a reset stored before one check give one call with consent-revoked', () => {
    const t = tabs();
    t.first.resetIdentity();
    t.first.setConsent('denied');
    settle();
    t.channel.deliverAll();
    expect(t.calls()).toEqual(['callback:consent-revoked']);
    t.destroyAll();
  });

  it('a missed reset found by a consent write of the second tab gives one call with remote-reset', () => {
    const t = tabs();
    // Another tab's reset is stored and announced to nobody; the second tab's own write reads it.
    t.answer.store({ ...t.answer.stored(), reset: 'other' });
    t.second.setConsent('granted');
    currentWebLocks()?.grantNext();
    expect(t.calls()).toEqual(['callback:remote-reset']);
    t.destroyAll();
  });

  it('a write refused over another tab’s denial calls it with consent-revoked', () => {
    const t = tabs();
    t.second.setConsent('unknown');
    t.answer.store({ ...t.answer.stored(), state: 'denied', revocation: 'other' });
    currentWebLocks()?.grantNext();
    expect(t.calls()).toEqual(['callback:consent-revoked']);
    t.destroyAll();
  });

  it('nothing during a pause; the read that ends it calls it once by what it applied', () => {
    const t = tabs();
    t.answer.failReads('throw');
    vi.advanceTimersByTime(1000);
    t.answer.store({ ...t.answer.stored(), reset: 'other' });
    vi.advanceTimersByTime(3000);
    expect(t.calls()).toEqual([]);
    t.answer.restoreReads();
    vi.advanceTimersByTime(1000);
    expect(t.calls()).toEqual(['callback:remote-reset']);
    t.destroyAll();
  });

  it('a callback that calls setConsent(granted): the connector gets the change before it returns, then a write and a post', () => {
    let returned = -1;
    const t = tabs({
      callback: (_event, tab) => {
        tab.setConsent('granted');
        returned = t.log.length;
      },
    });
    const posts = t.channel.posts().length;
    const writes = t.answer.writes.length;
    t.first.setConsent('denied');
    settle();
    const firstPosts = t.channel.posts().length;
    t.channel.deliverAll();
    expect(t.log).toEqual(['consent:denied', 'callback:consent-revoked', 'consent:granted']);
    expect(returned).toBe(3);
    expect(firstPosts).toBe(posts + 1);
    settle();
    expect(t.answer.writes.length).toBe(writes + 2);
    expect(t.answer.stored().state).toBe('granted');
    expect(t.channel.posts().length).toBe(firstPosts + 1);
    t.destroyAll();
  });

  it('a callback that identifies b after remote-reset: b reaches the connector with no cleared identity of its own', () => {
    const t = tabs({ callback: (_event, tab) => void tab.identify('b') });
    t.second.identify('a');
    settle();
    t.log.length = 0;
    t.first.resetIdentity();
    const asked = t.first.reportContext().generation;
    settle();
    t.channel.deliverAll();
    expect(t.log).toEqual(['id:undefined', 'callback:remote-reset', 'id:b']);
    // Both tabs take generations from the one counter of this page, so the first tab's own is the last
    // one taken before. One generation, the found reset's: the identify was no reset.
    expect(t.second.reportContext().generation).toBe(asked + 1);
    t.destroyAll();
  });

  it('a callback that identifies another user after consent-revoked: the known user stayed, so the identify is a reset', () => {
    const t = tabs({ callback: (_event, tab) => void tab.identify('b') });
    t.second.identify('a');
    settle();
    t.first.setConsent('denied');
    const asked = t.first.reportContext().generation;
    settle();
    t.channel.deliverAll();
    // One generation for the denial and one for the reset the identify implies.
    expect(t.second.reportContext().generation).toBe(asked + 2);
    t.destroyAll();
  });

  it('a callback that destroys the client during the check before a release portion: no pending record reaches the connector', () => {
    const t = tabs({ state: 'unknown', callback: (_event, tab) => tab.destroy() });
    t.second.logEvent('pending');
    // Another tab grants: the message check applies it and schedules a release.
    t.answer.store({ ...t.answer.stored(), state: 'granted' });
    new t.channel.BroadcastChannel('telemetry_tab_sync').postMessage({ kind: 'consent' });
    t.channel.deliverAll();
    expect(t.log).toEqual(['consent:granted']);
    // Then it resets, which the check before the portion finds.
    t.answer.store({ ...t.answer.stored(), reset: 'other' });
    settle();
    expect(t.calls()).toEqual(['callback:remote-reset']);
    expect(t.log.filter((line) => line.startsWith('rec:'))).toEqual([]);
    t.destroyAll();
  });

  it('a reset found by the check of a page-hide pass inside a running gate operation: the callback runs after connectors were told and the operation ended', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const log: string[] = [];
    const tab: Tab = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onRecord: (r) => {
              log.push(`A rec:${r.name}`);
              // Synchronously, inside the gate operation that passes this record.
              if (r.name === 'h') window.dispatchEvent(new Event('pagehide'));
            },
            onIdentityChange: (id) => void log.push(`A id:${String(id)}`),
          },
          {
            onRecord: (r) => void log.push(`B rec:${r.name}`),
            onIdentityChange: (id) => void log.push(`B id:${String(id)}`),
          },
        ],
        consent: consentOptions(answer),
        onIdentityCleared: ({ reason }) => {
          log.push(`callback:${reason}`);
          // Outside every gate operation: an identify of another user is no reset after a found
          // reset, and runs at once.
          tab.identify('c');
          log.push('callback returns');
        },
      } as TelemetryConfig,
      'production',
    );
    tab.start();
    tab.identify('a');
    log.length = 0;
    // Another tab's reset, stored and announced to nobody; the read at start was just now, so no
    // check runs before the record.
    answer.store({ ...answer.stored(), reset: 'other' });
    tab.logEvent('h');
    expect(log).toEqual([
      'A rec:h',
      'B rec:h',
      'A id:undefined',
      'B id:undefined',
      'callback:remote-reset',
      'A id:c',
      'B id:c',
      'callback returns',
    ]);
    tab.destroy();
  });

  it.each<[BuildKind, number]>([
    ['development', 1],
    ['production', 0],
  ])('a callback that throws: %s build shows %i notice, and nothing reaches the message handler or the timer', (build, count) => {
    const t = tabs({
      build,
      callback: () => {
        throw new Error('callback broke');
      },
    });
    infos.mockClear();
    t.first.setConsent('denied');
    settle();
    expect(() => t.channel.deliverAll()).not.toThrow();
    t.answer.store({ ...t.answer.stored(), reset: 'other' });
    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
    expect(t.calls()).toHaveLength(2);
    const lines = infos.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('onIdentityCleared'));
    expect(lines).toHaveLength(2 * count);
    expect(lines.every((line) => line.includes('callback broke'))).toBe(true);
    expect(errors.mock.calls.some((call) => String(call[0]).includes('backup consent check failed'))).toBe(false);
    t.destroyAll();
  });

  const unprintable: [string, () => unknown][] = [
    ['an object with no prototype', () => Object.create(null)],
    [
      'an object whose toString throws',
      () => ({
        toString: () => {
          throw new Error('no string form');
        },
      }),
    ],
  ];

  it.each(unprintable)('a callback that throws %s: one notice, and nothing leaves the catch', (_label, value) => {
    const t = tabs({
      build: 'development',
      callback: () => {
        throw value();
      },
    });
    infos.mockClear();
    t.first.setConsent('denied');
    settle();
    expect(() => t.channel.deliverAll()).not.toThrow();
    const lines = infos.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('onIdentityCleared'));
    expect(lines).toEqual([expect.stringContaining('[unprintable error]')]);
    expect(errors.mock.calls.some((call) => String(call[0]).includes('applying a change from another tab failed'))).toBe(false);
    t.destroyAll();
  });

  it.each(unprintable)('a callback whose promise rejects with %s: one notice, and no unhandled rejection', async (_label, value) => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const t = tabs({ build: 'development', callback: () => Promise.reject(value()) });
      infos.mockClear();
      t.first.setConsent('denied');
      settle();
      t.channel.deliverAll();
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 10));
      const lines = infos.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('onIdentityCleared'));
      expect(lines).toEqual([expect.stringContaining('[unprintable error]')]);
      expect(unhandled).not.toHaveBeenCalled();
      t.destroyAll();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('a callback whose promise rejects: the rejection is caught with a notice and is not awaited', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const t = tabs({ build: 'development', callback: () => Promise.reject(new Error('later')) });
      infos.mockClear();
      t.first.setConsent('denied');
      settle();
      t.channel.deliverAll();
      expect(t.calls()).toEqual(['callback:consent-revoked']);
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 10));
      const lines = infos.mock.calls.map((call) => String(call[0])).filter((line) => line.includes('onIdentityCleared'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('later');
      expect(unhandled).not.toHaveBeenCalled();
      t.destroyAll();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('no call follows an own denial, an own reset, an own identify of another user, or a call a connector handler makes', () => {
    const t = tabs();
    t.second.identify('a');
    t.second.identify('b');
    t.second.resetIdentity();
    t.second.setConsent('denied');
    t.second.setConsent('granted');
    settle();
    vi.advanceTimersByTime(3000);
    t.channel.deliverAll();
    expect(t.calls()).toEqual([]);
    t.destroyAll();
  });

  it('no call for a call a connector handler makes', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const callback = vi.fn();
    const tab: Tab = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onRecord: (r) => {
              if (r.name === 'h') {
                tab.resetIdentity();
                tab.setConsent('denied');
              }
            },
          },
        ],
        consent: consentOptions(answer),
        onIdentityCleared: callback,
      } as TelemetryConfig,
      'production',
    );
    tab.start();
    tab.logEvent('h');
    settle();
    vi.advanceTimersByTime(3000);
    expect(callback).not.toHaveBeenCalled();
    tab.destroy();
  });

  it('no call for a failed read, at the read at start, or after destroy', () => {
    const t = tabs();
    // The read at start of a client whose stored markers differ from any it saw sets the baseline.
    t.answer.store({ ...t.answer.stored(), reset: 'other', revocation: 'other' });
    const third = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [{}],
        consent: consentOptions(t.answer),
        onIdentityCleared: (event) => void t.log.push(`callback:${event.reason}`),
      } as TelemetryConfig,
      'production',
    );
    third.start();
    expect(t.calls()).toEqual([]);
    third.destroy();
    t.log.length = 0;
    t.answer.failReads('throw');
    vi.advanceTimersByTime(1000);
    expect(t.calls()).toEqual([]);
    t.answer.restoreReads();
    t.second.destroy();
    t.answer.store({ ...t.answer.stored(), state: 'denied', revocation: 'again', reset: 'again' });
    vi.advanceTimersByTime(3000);
    t.channel.deliverAll();
    expect(t.calls()).toEqual([]);
    t.destroyAll();
  });

  it('no call at a first successful read that finds a denial, after a failed read at start', () => {
    const t = tabs();
    t.answer.failReads('throw');
    const third = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [{ onConsentChange: (state) => void t.log.push(`third:${state}`) }],
        consent: consentOptions(t.answer),
        onIdentityCleared: (event) => void t.log.push(`third-callback:${event.reason}`),
      } as TelemetryConfig,
      'production',
    );
    third.start();
    t.answer.restoreReads();
    t.answer.store({ state: 'denied', revocation: 'r1', reset: 'x1' });
    vi.advanceTimersByTime(2000);
    settle();
    expect(t.log.filter((line) => line.startsWith('third'))).toEqual(['third:unknown', 'third:denied']);
    third.destroy();
    t.destroyAll();
  });

  // One tab whose connector runs `act` in the handler of its nth cleared identity, or of a record.
  const acting = (act: (at: { cleared?: number; record?: string }, tab: Tab, answer: SharedAnswer) => void) => {
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const log: string[] = [];
    let cleared = 0;
    const tab: Tab = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onRecord: (r) => act({ record: r.name }, tab, answer),
            onConsentChange: (state) => void log.push(`consent:${state}`),
            onIdentityChange: (id) => {
              log.push(`id:${String(id)}`);
              if (id === undefined) {
                cleared += 1;
                act({ cleared }, tab, answer);
              }
            },
          },
        ],
        consent: consentOptions(answer),
        onIdentityCleared: ({ reason }) => void log.push(`callback:${reason}`),
      } as TelemetryConfig,
      'production',
    );
    tab.start();
    log.length = 0;
    return { tab, answer, log };
  };

  // cpt-frontx-telemetry-algo-consent-gate-operation-queue (inst-q-limit-denial, inst-q-discard-older)
  it.each([
    ['past the queue limit', 100],
    ['before the queue limit', 0],
  ])("another tab's reset found by a check in a handler: one call, and no user from before it is passed, %s", (_name, fill) => {
    const { tab, log } = acting(({ cleared }, own, answer) => {
      if (cleared === 1) {
        for (let index = 0; index < fill; index += 1) {
          own.identify('u');
        }
        own.resetIdentity();
        // A user other than the known one counts as a reset, so the last kept reset is this one.
        own.identify('v');
        own.identify('w');
      } else if (answer.stored().reset !== 'other' && cleared === (fill === 0 ? 3 : 2)) {
        answer.store({ ...answer.stored(), reset: 'other' });
        window.dispatchEvent(new Event('pagehide'));
      }
    });
    tab.resetIdentity();
    settle();
    vi.advanceTimersByTime(1000);
    settle();
    expect(log.filter((line) => line.startsWith('callback'))).toEqual(['callback:remote-reset']);
    expect(log.at(-1)).toBe('callback:remote-reset');
    expect(log.at(-2)).toBe('id:undefined');
    expect(log).not.toContain('id:w');
    tab.destroy();
  });

  it('a reset and a denial found by a check a connector handler asked for: one call, and what the handler gave before the denial is dropped', () => {
    const { tab, log } = acting(({ cleared, record }, own, answer) => {
      if (record === 'h') {
        answer.store({ state: 'denied', revocation: 'r1', reset: 'x1' });
        window.dispatchEvent(new Event('pagehide'));
      } else if (cleared === 1) {
        own.setConsent('granted');
        own.identify('v');
      }
    });
    tab.logEvent('h');
    settle();
    expect(log).toEqual(['id:undefined', 'consent:denied', 'callback:consent-revoked']);
    tab.destroy();
  });

  it('no call from a write that finishes after destroy', () => {
    const t = tabs();
    t.answer.store({ ...t.answer.stored(), reset: 'other' });
    t.second.setConsent('granted');
    t.second.destroy();
    settle();
    expect(t.calls()).toEqual([]);
    t.destroyAll();
  });

  it('no call in a locked client or in a client without application connectors', () => {
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const callback = vi.fn();
    const locked = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [{}],
        consent: { consentSource: answer.consentSource },
        onIdentityCleared: callback,
      } as never,
      'production',
    );
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    const plain = createTelemetryWithBuildKind(
      { appName: 'app', appVersion: '1', autocapture: false, navigationCapture: false, onIdentityCleared: callback },
      'development',
    );
    locked.start();
    plain.start();
    answer.store({ state: 'denied', revocation: 'other', reset: 'other' });
    vi.advanceTimersByTime(3000);
    expect(callback).not.toHaveBeenCalled();
    locked.destroy();
    plain.destroy();
  });
});

// An application that handles a sign-in in every open tab: each tab's identify of another user is a
// reset of its own, which the other tab then finds.
describe('two open tabs that both go from one user to another', () => {
  const bothOnA = (options: { again?: boolean; channel?: boolean } = {}) => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', options.channel === false ? undefined : channel.BroadcastChannel);
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const open = () => {
      const log: string[] = [];
      const tab: Tab = createTelemetryWithBuildKind(
        {
          appName: 'app',
          appVersion: '1',
          autocapture: false,
          navigationCapture: false,
          connectors: [
            {
              onRecord: (r) => void (r.name === 'after' && log.push(`rec:${r.name}:${String(r.context_user_id)}`)),
              onIdentityChange: (id) => void log.push(`id:${String(id)}`),
            },
          ],
          consent: consentOptions(answer),
          onIdentityCleared: ({ reason }: { reason: TelemetryIdentityClearedReason }) => {
            log.push(`callback:${reason}`);
            if (options.again === true && reason === 'remote-reset') {
              tab.identify('b');
            }
          },
        } as TelemetryConfig,
        'production',
      );
      tab.start();
      tab.identify('a');
      return { tab, log };
    };
    const first = open();
    const second = open();
    settle();
    const rest = () => {
      for (let round = 0; round < 10; round += 1) {
        settle();
        channel.deliverAll();
        vi.advanceTimersByTime(1000);
      }
      settle();
    };
    rest();
    return { first, second, answer, rest };
  };
  const ways: [string, (tab: Tab) => void][] = [
    ['identify of the other user', (tab) => void tab.identify('b')],
    [
      'resetIdentity and then identify',
      (tab) => {
        tab.resetIdentity();
        tab.identify('b');
      },
    ],
  ];

  describe.each([
    ['with tab messages', true],
    ['with no BroadcastChannel', false],
  ])('%s', (_how, channel) => {
    it.each(ways)('%s in both: each clears the user it identified, and both end anonymous', (_name, change) => {
      const t = bothOnA({ channel });
      change(t.first.tab);
      change(t.second.tab);
      t.rest();
      for (const { tab, log } of [t.first, t.second]) {
        tab.logEvent('after');
        expect(log).toEqual(['id:a', 'id:undefined', 'id:b', 'id:undefined', 'callback:remote-reset', 'rec:after:undefined']);
      }
      t.first.tab.destroy();
      t.second.tab.destroy();
    });

    it.each(ways)('%s in both, and again in the callback: both end on that user, with no further reset', (_name, change) => {
      const t = bothOnA({ channel, again: true });
      const writes = t.answer.writes.length;
      change(t.first.tab);
      change(t.second.tab);
      t.rest();
      const stored = t.answer.stored();
      const written = t.answer.writes.length;
      t.rest();
      expect(t.answer.stored()).toEqual(stored);
      expect(t.answer.writes).toHaveLength(written);
      // One reset for each tab's own call; identifying the user again stores none.
      expect(new Set(t.answer.writes.slice(writes).map((write) => write.reset)).size).toBe(2);
      for (const { tab, log } of [t.first, t.second]) {
        tab.logEvent('after');
        expect(log).toEqual(['id:a', 'id:undefined', 'id:b', 'id:undefined', 'callback:remote-reset', 'id:b', 'rec:after:b']);
      }
      t.first.tab.destroy();
      t.second.tab.destroy();
    });
  });
});
