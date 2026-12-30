// The backup check, the stale check before a record and the reads before the page-hide pass:
// cpt-frontx-telemetry-dod-consent-source-backup-check, cpt-frontx-telemetry-dod-consent-source-markers,
// cpt-frontx-telemetry-dod-consent-source-start-read, cpt-frontx-telemetry-dod-consent-source-failing,
// cpt-frontx-telemetry-dod-consent-source-option, cpt-frontx-telemetry-dod-consent-source-missing,
// cpt-frontx-telemetry-dod-tab-sync-no-channel, cpt-frontx-telemetry-dod-tab-sync-received-reset,
// cpt-frontx-telemetry-dod-tab-sync-no-echo, cpt-frontx-telemetry-dod-consent-gate-immediate-path and
// cpt-frontx-telemetry-dod-consent-gate-page-hide-pass. Fake timers drive the one-second timer and the page clock.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig, TelemetryConsentSnapshot } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { currentWebLocks, removeWebLocks } from './helpers/webLocks';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
let infos: ReturnType<typeof vi.spyOn>;
const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  infos = vi.spyOn(console, 'info').mockImplementation(() => {});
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

type Options = {
  answer?: SharedAnswer;
  build?: BuildKind;
  config?: Partial<TelemetryConfig>;
  noWriter?: boolean;
  noSource?: boolean;
  unsetCountsAsGranted?: boolean;
  connector?: TelemetryConnector;
};

function client(options: Options = {}) {
  const answer = options.answer ?? sharedAnswer();
  const log: string[] = [];
  const source = vi.fn(answer.consentSource);
  const writer = vi.fn(answer.consentWriter);
  const onRecord = vi.fn((record: { name: string }) => void log.push(`rec:${record.name}`));
  const onConsentChange = vi.fn((state: TelemetryConsentState) => void log.push(`consent:${state}`));
  const onIdentityChange = vi.fn((id: unknown) => void log.push(`id:${String(id)}`));
  const onFlush = vi.fn(() => void log.push('flush'));
  const onShutdown = vi.fn(() => void log.push('shutdown'));
  const connector: TelemetryConnector = { onRecord, onConsentChange, onIdentityChange, onFlush, onShutdown, ...options.connector };
  const base = consentOptions(answer, { unsetCountsAsGranted: options.unsetCountsAsGranted });
  const consent = {
    ...base,
    ...(options.noSource ? { consentSource: undefined } : { consentSource: source }),
    ...(options.noWriter ? { consentWriter: undefined } : { consentWriter: writer }),
  };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors: [connector],
      ...options.config,
      consent,
    } as TelemetryConfig,
    options.build ?? 'production',
  );
  built.push(telemetry);
  const names = () => onRecord.mock.calls.map(([r]) => r.name).filter((name) => name !== 'session_start');
  const states = () => onConsentChange.mock.calls.map(([state]) => state);
  return { telemetry, answer, source, writer, onRecord, onConsentChange, onIdentityChange, onFlush, log, names, states };
}

const snapshot = (over: Partial<TelemetryConsentSnapshot>): TelemetryConsentSnapshot => ({
  state: 'granted',
  revocation: '',
  reset: '',
  ...over,
});

const setVisibility = (state: DocumentVisibilityState) =>
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });

describe('the backup check', () => {
  it('reads the source once a second after start, on pageshow and on visibilitychange with the page visible', () => {
    const c = client({ answer: sharedAnswer({ state: 'granted' }) });
    c.telemetry.start();
    expect(c.source).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(c.source).toHaveBeenCalledTimes(4);
    window.dispatchEvent(new Event('pageshow'));
    expect(c.source).toHaveBeenCalledTimes(5);
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(c.source).toHaveBeenCalledTimes(6);
  });

  it('with the page hidden, visibilitychange makes the page-hide pass read once and flush, and no backup read', () => {
    const c = client({ answer: sharedAnswer({ state: 'granted' }) });
    c.telemetry.start();
    c.source.mockClear();
    setVisibility('hidden');
    try {
      document.dispatchEvent(new Event('visibilitychange'));
    } finally {
      setVisibility('visible');
    }
    // The one read is the pass's own; the backup listener reads nothing for a hidden page.
    expect(c.source).toHaveBeenCalledTimes(1);
    expect(c.onFlush).toHaveBeenCalledTimes(1);
  });

  it('stops at destroy: no timer tick and no event reads after it', () => {
    const c = client({ answer: sharedAnswer({ state: 'granted' }) });
    c.telemetry.start();
    c.telemetry.destroy();
    c.source.mockClear();
    vi.advanceTimersByTime(5000);
    window.dispatchEvent(new Event('pageshow'));
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(c.source).not.toHaveBeenCalled();
  });

  it('removes both listeners at destroy', () => {
    const removed: string[] = [];
    const doc = vi.spyOn(document, 'removeEventListener').mockImplementation((type) => void removed.push(`document:${type}`));
    const win = vi.spyOn(window, 'removeEventListener').mockImplementation((type) => void removed.push(`window:${type}`));
    const c = client({ answer: sharedAnswer({ state: 'granted' }) });
    c.telemetry.start();
    c.telemetry.destroy();
    doc.mockRestore();
    win.mockRestore();
    expect(removed).toContain('window:pageshow');
    expect(removed.filter((entry) => entry === 'document:visibilitychange').length).toBeGreaterThanOrEqual(2);
  });

  it('a client without application connectors adds no timer and no listener', () => {
    const added: string[] = [];
    vi.spyOn(window, 'addEventListener').mockImplementation((type) => void added.push(type));
    const answer = sharedAnswer({ state: 'granted' });
    const source = vi.fn(answer.consentSource);
    built.push(
      createTelemetryWithBuildKind(
        {
          appName: 'app',
          appVersion: '1',
          autocapture: false,
          navigationCapture: false,
          connectors: [],
          consent: consentOptions({ consentSource: source, consentWriter: answer.consentWriter }),
        } as TelemetryConfig,
        'production',
      ).start(),
    );
    vi.advanceTimersByTime(5000);
    expect(source).not.toHaveBeenCalled();
    expect(added).not.toContain('pageshow');
  });

  it('waits for a write of this tab: no read until the lock is granted, then one read after the write', () => {
    const c = client({ answer: sharedAnswer({ state: 'unknown' }) });
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    c.source.mockClear();
    vi.advanceTimersByTime(3000);
    expect(c.source).not.toHaveBeenCalled();
    currentWebLocks()?.grantAll();
    // The write read inside the lock; the check that waited reads once after it.
    expect(c.source).toHaveBeenCalledTimes(2);
    expect(c.answer.writes).toHaveLength(1);
  });
});

describe('the options and the missing source', () => {
  const noRead = (name: string, options: () => Options, arrange: () => void = () => {}) =>
    it(name, () => {
      arrange();
      const c = client(options());
      c.telemetry.start();
      c.telemetry.setConsent('granted');
      c.source.mockClear();
      c.writer.mockClear();
      vi.advanceTimersByTime(5000);
      settle();
      vi.advanceTimersByTime(5000);
      window.dispatchEvent(new Event('pageshow'));
      expect(c.source).not.toHaveBeenCalled();
      expect(c.writer).not.toHaveBeenCalled();
    });

  noRead('a source without a writer: five seconds, no read after start and no writer call', () => ({ noWriter: true }));
  noRead('a writer without a source: five seconds, no read after start and no writer call', () => ({ noSource: true }));
  noRead('no Web Locks: five seconds, no read after start and no writer call', () => ({}), () => removeWebLocks());

  it('a source that gave an incomplete snapshot at start: the gate is locked, nothing is read or written afterwards', () => {
    const answer = sharedAnswer();
    answer.failReads({ state: 'granted' });
    const c = client({ answer });
    c.telemetry.start();
    c.source.mockClear();
    c.telemetry.setConsent('granted');
    vi.advanceTimersByTime(5000);
    settle();
    expect(c.source).not.toHaveBeenCalled();
    expect(c.writer).not.toHaveBeenCalled();
  });
});

describe('a change that no message carries', () => {
  const noChannel = () => vi.stubGlobal('BroadcastChannel', undefined);

  it('start-read: without the channel stand-in the backup check reads again one second later', () => {
    noChannel();
    const c = client({ answer: sharedAnswer({ state: 'granted' }) });
    c.telemetry.start();
    expect(c.source).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(c.source).toHaveBeenCalledTimes(2);
  });

  it('a missed denial applies after one second; a missed reset applies after one second; the same marker applies nothing twice', () => {
    noChannel();
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const a = client({ answer });
    const b = client({ answer });
    a.telemetry.start();
    b.telemetry.start();
    b.telemetry.identify('user-1');
    settle();
    b.onConsentChange.mockClear();
    b.onIdentityChange.mockClear();

    a.telemetry.setConsent('denied');
    settle();
    expect(b.states()).toEqual([]);
    vi.advanceTimersByTime(1000);
    expect(b.states()).toEqual(['denied']);

    a.telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(1000);
    b.onIdentityChange.mockClear();
    b.onConsentChange.mockClear();
    b.telemetry.identify('user-2');
    settle();
    b.onIdentityChange.mockClear();

    a.telemetry.resetIdentity();
    settle();
    expect(b.onIdentityChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    const resets = b.onIdentityChange.mock.calls.length;
    expect(resets).toBeGreaterThan(0);
    // A second check with the same marker applies nothing.
    vi.advanceTimersByTime(3000);
    expect(b.onIdentityChange.mock.calls.length).toBe(resets);
  });

  it('no-channel: a second client on the same snapshot applies a change on its next tick, and the notice reads as the design says', () => {
    for (const build of ['development', 'production'] as const) {
      infos.mockClear();
      noChannel();
      const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
      const a = client({ answer, build });
      const b = client({ answer, build });
      a.telemetry.start();
      b.telemetry.start();
      const notices = infos.mock.calls.filter((call: unknown[]) => String(call[0]).includes('tab sync channel'));
      expect(notices).toHaveLength(build === 'development' ? 2 : 0);
      if (build === 'development') {
        expect(String(notices[0]?.[0])).toContain(
          'this tab can neither send nor receive tab messages, so a consent change or an identity reset reaches the other tabs only through their backup check.',
        );
      }
      a.telemetry.setConsent('denied');
      settle();
      vi.advanceTimersByTime(1000);
      expect(b.states().at(-1)).toBe('denied');
      vi.unstubAllGlobals();
    }
  });

  it('received-reset and no-echo: with every post dropped, a third client finds both changes on its backup check and posts nothing', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    channel.dropPosts(true);
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const a = client({ answer });
    const c = client({ answer });
    a.telemetry.start();
    c.telemetry.start();
    c.telemetry.identify('user-1');
    settle();
    c.onConsentChange.mockClear();
    c.onIdentityChange.mockClear();

    a.telemetry.resetIdentity();
    settle();
    a.telemetry.setConsent('denied');
    settle();
    const postsBefore = channel.posts().filter((call) => call.instance === channel.instances[1]).length;
    vi.advanceTimersByTime(1000);
    expect(c.states()).toContain('denied');
    expect(c.onIdentityChange).toHaveBeenCalled();
    expect(channel.posts().filter((call) => call.instance === channel.instances[1]).length).toBe(postsBefore);
    // The next tick applies nothing more.
    const calls = c.log.length;
    vi.advanceTimersByTime(3000);
    expect(c.log.length).toBe(calls);
  });
});

describe('a failed read on a tick of the backup check', () => {
  const kinds: [string, unknown][] = [
    ['a throw', 'throw'],
    ['an incomplete snapshot', { state: 'granted' }],
    ['a value that is no snapshot', 42],
    ['a promise', Promise.resolve(snapshot({}))],
  ];
  for (const unsetCountsAsGranted of [false, true]) {
    it.each(kinds)(`%s pauses the gate, records are dropped, and a later good read ends the pause (unsetCountsAsGranted ${String(unsetCountsAsGranted)})`, (_name, failure) => {
      const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
      const c = client({ answer, unsetCountsAsGranted });
      c.telemetry.start();
      answer.failReads(failure);
      if (failure instanceof Promise) {
        failure.catch(() => {});
      }
      vi.advanceTimersByTime(1000);
      expect(c.states().at(-1)).toBe('unknown');
      c.telemetry.logEvent('during');
      settle();
      expect(c.names()).not.toContain('during');
      answer.restoreReads();
      vi.advanceTimersByTime(1000);
      expect(c.states().at(-1)).toBe('granted');
      c.telemetry.logEvent('after');
      settle();
      expect(c.names()).toContain('after');
    });
  }
});

describe('the stale check before a record on the immediate path', () => {
  const granted = () => sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });

  it('1500 ms since the last check: one source read inside the recording call and no record at the connector', () => {
    const answer = granted();
    const c = client({ answer });
    c.telemetry.start();
    vi.clearAllTimers();
    c.source.mockClear();
    vi.advanceTimersByTime(1500);
    answer.store(snapshot({ state: 'denied', revocation: 'r1', reset: 'x0' }));
    c.telemetry.logEvent('late');
    expect(c.source).toHaveBeenCalledTimes(1);
    settle();
    expect(c.names()).not.toContain('late');
  });

  it('900 ms since the last check: no source read inside the call and the record is passed', () => {
    const answer = granted();
    const c = client({ answer });
    c.telemetry.start();
    vi.clearAllTimers();
    c.source.mockClear();
    vi.advanceTimersByTime(900);
    c.telemetry.logEvent('soon');
    expect(c.source).not.toHaveBeenCalled();
    expect(c.names()).toContain('soon');
  });

  // cpt-frontx-telemetry-dod-consent-source-reentry
  it('a source that records while it runs: one read, no check inside it, and each record passed once after the check', () => {
    const answer = granted();
    const c = client({ answer });
    c.telemetry.start();
    vi.clearAllTimers();
    c.source.mockClear();
    vi.advanceTimersByTime(1500);
    c.source.mockImplementation(() => {
      c.telemetry.logEvent('made_inside_source');
      return answer.consentSource();
    });
    c.telemetry.logEvent('outer');
    expect(c.source).toHaveBeenCalledTimes(1);
    c.source.mockImplementation(answer.consentSource);
    settle();
    expect(c.names()).toEqual(['made_inside_source', 'outer']);
  });
});

describe('the stale check before a call that passes something to connectors', () => {
  // cpt-frontx-telemetry-dod-consent-gate-immediate-path
  const granted = () => sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
  // A started client whose timers the browser throttled: its last check is 40 s old.
  const stale = (answer: SharedAnswer) => {
    const c = client({ answer });
    c.telemetry.start();
    vi.clearAllTimers();
    vi.advanceTimersByTime(40_000);
    c.source.mockClear();
    c.log.length = 0;
    return c;
  };

  it('identify after another tab denied: the denial is applied inside the call and no identity is passed', () => {
    const answer = granted();
    const c = stale(answer);
    answer.store(snapshot({ state: 'denied', revocation: 'r1', reset: 'x0' }));
    c.telemetry.identify('u' as never);
    expect(c.source).toHaveBeenCalledTimes(1);
    expect(c.log).toEqual(['consent:denied']);
  });

  it('identify after another tab reset: the reset is applied inside the call before the identity is passed', () => {
    const answer = granted();
    const c = stale(answer);
    answer.store(snapshot({ state: 'granted', revocation: 'r0', reset: 'x1' }));
    c.telemetry.identify('u' as never);
    expect(c.source).toHaveBeenCalledTimes(1);
    expect(c.log).toEqual(['id:undefined', 'id:u']);
  });

  it('a grant with an identity held after another tab denied: the denial is applied, the grant counts as called before it and is discarded', () => {
    const answer = sharedAnswer({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = stale(answer);
    c.telemetry.identify('u' as never);
    vi.advanceTimersByTime(40_000);
    c.source.mockClear();
    answer.store(snapshot({ state: 'denied', revocation: 'r1', reset: 'x0' }));
    c.telemetry.setConsent('granted');
    expect(c.source).toHaveBeenCalledTimes(1);
    expect(c.log).toEqual(['consent:denied']);
    settle();
    expect(c.writer).not.toHaveBeenCalled();
    expect(answer.stored().state).toBe('denied');
    // A new call after the denial stands.
    c.telemetry.setConsent('granted');
    settle();
    expect(c.log).toEqual(['consent:denied', 'consent:granted']);
    expect(answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x0' });
  });

  it('a change to unknown after another tab denied is discarded in the same way', () => {
    const answer = granted();
    const c = stale(answer);
    answer.store(snapshot({ state: 'denied', revocation: 'r1', reset: 'x0' }));
    c.telemetry.setConsent('unknown');
    expect(c.log).toEqual(['consent:denied']);
    settle();
    expect(c.writer).not.toHaveBeenCalled();
    expect(answer.stored().state).toBe('denied');
  });

  it('900 ms since the last check: no read inside the call', () => {
    const answer = granted();
    const c = client({ answer });
    c.telemetry.start();
    vi.clearAllTimers();
    vi.advanceTimersByTime(900);
    c.source.mockClear();
    c.telemetry.identify('u' as never);
    c.telemetry.setConsent('granted');
    expect(c.source).not.toHaveBeenCalled();
  });

  it('a write of this tab outstanding: no read inside the call, as the check waits for the write', () => {
    const answer = granted();
    const c = client({ answer });
    c.telemetry.start();
    c.telemetry.setConsent('unknown');
    vi.clearAllTimers();
    vi.advanceTimersByTime(40_000);
    c.source.mockClear();
    c.telemetry.setConsent('granted');
    expect(c.source).not.toHaveBeenCalled();
  });
});

describe('the reads before the page-hide pass', () => {
  // Records pending under a grant: the write finished, its release still scheduled.
  const pendingUnderGrant = (answer = sharedAnswer({ state: 'unknown' }), outstanding = false) => {
    const c = client({ answer });
    c.telemetry.start();
    for (const name of ['p1', 'p2', 'p3']) {
      c.telemetry.logEvent(name);
    }
    c.telemetry.setConsent('granted');
    if (!outstanding) {
      currentWebLocks()?.grantAll();
    }
    c.log.length = 0;
    return c;
  };

  it('a write outstanding with the snapshot unchanged passes under the state this tab set, then the flush', () => {
    const c = pendingUnderGrant(undefined, true);
    window.dispatchEvent(new Event('pagehide'));
    expect(c.names()).toEqual(['p1', 'p2', 'p3']);
    expect(c.log.at(-1)).toBe('flush');
  });

  it('a write outstanding with a new revocation marker stored gives denied and no record, and the flush follows', () => {
    const c = pendingUnderGrant(undefined, true);
    c.answer.store(snapshot({ state: 'denied', revocation: 'r-new' }));
    window.dispatchEvent(new Event('pagehide'));
    expect(c.names()).toEqual([]);
    expect(c.states().at(-1)).toBe('denied');
    expect(c.log.at(-1)).toBe('flush');
  });

  it('destroy: one source read, the records before the flush and the shutdown', () => {
    const c = pendingUnderGrant(undefined, true);
    c.source.mockClear();
    c.telemetry.destroy();
    expect(c.source).toHaveBeenCalledTimes(1);
    expect(c.names()).toEqual(['p1', 'p2', 'p3']);
    expect(c.log.indexOf('flush')).toBeGreaterThan(c.log.lastIndexOf('rec:p3'));
    expect(c.log.indexOf('shutdown')).toBeGreaterThan(c.log.indexOf('flush'));
  });

  describe.each([
    ['a read that throws', 'throw'],
    ['an incomplete snapshot', { state: 'granted' }],
  ] as const)('%s', (_name, failure) => {
    for (const outstanding of [false, true]) {
      it(`pagehide passes no record, pauses the gate and flushes (write outstanding: ${String(outstanding)})`, () => {
        const c = pendingUnderGrant(undefined, outstanding);
        c.answer.failReads(failure);
        window.dispatchEvent(new Event('pagehide'));
        expect(c.names()).toEqual([]);
        expect(c.log.at(-1)).toBe('flush');
        c.telemetry.logEvent('later');
        expect(c.names()).not.toContain('later');
      });

      it(`destroy passes no record and still flushes (write outstanding: ${String(outstanding)})`, () => {
        const c = pendingUnderGrant(undefined, outstanding);
        c.answer.failReads(failure);
        c.telemetry.destroy();
        expect(c.names()).toEqual([]);
        expect(c.log).toContain('flush');
        expect(c.log.indexOf('shutdown')).toBeGreaterThan(c.log.indexOf('flush'));
      });
    }
  });
});
