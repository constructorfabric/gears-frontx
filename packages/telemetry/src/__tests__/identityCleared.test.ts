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
