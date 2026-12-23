// Verifies cpt-frontx-telemetry-dod-consent-gate-different-user: an `identify` of a user other than
// the known one is the application's own `resetIdentity()` followed by the identify. Client tests
// with two recording connectors, the shared answer, the Web Locks and `MessageChannel` stand-ins;
// the generation is read through the client's `reportContext()`.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryReporter } from '../reporter';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig, TelemetryConsentSnapshot } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn } from './helpers/storageStandIn';
import { removeWebLocks } from './helpers/webLocks';

const NOTICE = 'taken as resetIdentity() followed by identify';
let infos: MockInstance<(...args: unknown[]) => void>;

beforeEach(() => {
  vi.useFakeTimers({ now: 1e12 });
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  infos = vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const notices = () => infos.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(NOTICE));

type Options = {
  answer?: SharedAnswer;
  build?: BuildKind;
  first?: (telemetry: () => ReturnType<typeof createTelemetryWithBuildKind>) => Partial<TelemetryConnector>;
  config?: Partial<TelemetryConfig>;
  state?: TelemetryConsentState;
};

function client(options: Options = {}) {
  const answer = options.answer ?? sharedAnswer({ state: options.state ?? 'granted', revocation: 'r0', reset: 'x0' });
  const log: string[] = [];
  const tagged = (tag: string): TelemetryConnector => ({
    onRecord: (r) => void log.push(`${tag} rec:${r.name}:${String(r.context_user_id)}`),
    onConsentChange: (s) => void log.push(`${tag} consent:${s}`),
    onIdentityChange: (id) => void log.push(`${tag} id:${String(id)}`),
  });
  const built: { tab?: ReturnType<typeof createTelemetryWithBuildKind> } = {};
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors: [{ ...tagged('A'), ...options.first?.(() => built.tab as never) }, tagged('B')],
      consent: consentOptions(answer),
      ...options.config,
    } as TelemetryConfig,
    options.build ?? 'production',
  );
  built.tab = telemetry;
  const generation = () => telemetry.reportContext().generation;
  // The generation the client was created with.
  const firstGeneration = generation();
  const records = () => log.filter((line) => line.includes(' rec:'));
  return { telemetry, log, answer, generation, firstGeneration, records };
}

describe('an identify of a different user is a reset', () => {
  it('a shell record made under a and pending under unknown never reaches a connector after identify(b)', () => {
    const c = client({ state: 'unknown' });
    c.telemetry.start();
    c.telemetry.identify('a');
    c.telemetry.logEvent('under-a');
    c.telemetry.identify('b');
    c.telemetry.setConsent('granted');
    settle();
    c.telemetry.logEvent('under-b');
    settle();
    expect(c.records().filter((line) => line.includes('under-a'))).toEqual([]);
    expect(c.records()).toContain('A rec:under-b:b');
    c.telemetry.destroy();
  });

  it('a shell record pending under a grant behind an outstanding consent write never reaches a connector after identify(b)', () => {
    const c = client({ state: 'unknown' });
    c.telemetry.start();
    c.telemetry.identify('a');
    c.telemetry.setConsent('granted');
    // The grant's write waits for its lock, so the record waits in the pending list.
    c.telemetry.logEvent('under-a');
    expect(c.records()).toEqual([]);
    c.telemetry.identify('b');
    settle();
    vi.advanceTimersByTime(1100);
    settle();
    expect(c.records().filter((line) => line.includes('under-a'))).toEqual([]);
    c.telemetry.destroy();
  });

  it('a microfrontend record made under a and handed over after identify(b) never reaches a connector', () => {
    const c = client();
    c.telemetry.start();
    // Later than the start, so only the generation can keep a microfrontend record out.
    vi.advanceTimersByTime(1);
    const reporter = createTelemetryReporter<{ 'mfe.made': Record<string, never> }>({
      namespace: 'mfe',
      entryId: 'mfe-entry',
      send: (payload) => c.telemetry.receiveReport(payload),
      acceptsReportsSource: (listener) => listener(true),
      reportContext: () => c.telemetry.reportContext(),
    });
    c.telemetry.identify('a');
    reporter.record('mfe.made', {});
    c.telemetry.identify('b');
    reporter.flush();
    expect(c.records().filter((line) => line.includes('mfe.made'))).toEqual([]);
    reporter.record('mfe.made', {});
    reporter.flush();
    // The reset's write is outstanding, so the record waits in the pending list until it has finished.
    settle();
    expect(c.records().filter((line) => line.includes('mfe.made'))).toEqual(['A rec:mfe.made:b', 'B rec:mfe.made:b']);
    reporter.dispose();
    c.telemetry.destroy();
  });

  it('a flow attempt started under a records nothing after identify(b), in the shell and through a reporter', () => {
    const c = client();
    c.telemetry.start();
    // Later than the start, so only the generation can keep a microfrontend record out.
    vi.advanceTimersByTime(1);
    const reporter = createTelemetryReporter({
      namespace: 'mfe',
      entryId: 'mfe-entry',
      send: (payload) => c.telemetry.receiveReport(payload),
      acceptsReportsSource: (listener) => listener(true),
      reportContext: () => c.telemetry.reportContext(),
    });
    const shell = c.telemetry.createFlowTracker({ flowId: 'checkout', steps: ['cart', 'pay'] });
    const mfe = reporter.createFlowTracker({ flowId: 'invoice', steps: ['details', 'review'] });
    c.telemetry.identify('a');
    shell.start();
    mfe.start();
    c.telemetry.identify('b');
    c.log.length = 0;
    shell.stepViewed('pay');
    mfe.stepViewed('review');
    reporter.flush();
    expect(c.records()).toEqual([]);
    reporter.dispose();
    c.telemetry.destroy();
  });

  it('under a grant connectors receive the cleared identity and then b, both before identify returns', () => {
    const c = client();
    c.telemetry.start();
    c.telemetry.identify('a');
    c.log.length = 0;
    const before = c.generation();
    c.telemetry.identify('b');
    expect(c.log).toEqual(['A id:undefined', 'B id:undefined', 'A id:b', 'B id:b']);
    expect(c.generation()).toBe(before + 1);
    c.telemetry.destroy();
  });

  it.each([
    ['after anonymous use', ['a']],
    ['of the same user again', ['a', 'a']],
  ])('an identify %s is no reset: no generation, no cleared identity, no write, no notice', (_label, users) => {
    const c = client({ build: 'development' });
    c.telemetry.start();
    settle();
    const writes = c.answer.writes.length;
    for (const user of users) {
      c.telemetry.identify(user);
    }
    settle();
    expect(c.generation()).toBe(c.firstGeneration);
    expect(c.log.filter((line) => line.endsWith('id:undefined'))).toEqual([]);
    expect(c.answer.writes).toHaveLength(writes);
    expect(notices()).toEqual([]);
    c.telemetry.destroy();
  });

  it('across a reload the client knows no user, so the first identify of another user is no reset', () => {
    const storage = storageStandIn();
    vi.stubGlobal('localStorage', storage.storage);
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const first = client({ answer, build: 'development' });
    first.telemetry.start();
    first.telemetry.identify('a');
    settle();
    first.telemetry.destroy();
    infos.mockClear();
    const writes = answer.writes.length;
    const second = client({ answer, build: 'development' });
    second.telemetry.start();
    second.telemetry.identify('b');
    settle();
    expect(second.generation()).toBe(second.firstGeneration);
    expect(second.log.filter((line) => line.endsWith('id:undefined'))).toEqual([]);
    expect(answer.writes).toHaveLength(writes);
    expect(notices()).toEqual([]);
    second.telemetry.destroy();
  });

  it('before start: nothing reaches a connector until the start pass, b is kept for it, and one write follows', () => {
    const c = client();
    c.telemetry.identify('a');
    c.telemetry.identify('b');
    expect(c.log).toEqual([]);
    expect(c.generation()).toBe(c.firstGeneration + 1);
    const stored = c.answer.stored().reset;
    c.telemetry.start();
    expect(c.log.filter((line) => line.includes(' id:'))).toEqual(['A id:b', 'B id:b']);
    // The one reset is stored at the step after the start pass; its write under the lock stores nothing more.
    const marker = c.answer.stored().reset;
    expect(marker).not.toBe(stored);
    settle();
    expect(c.answer.writes).toHaveLength(1);
    expect(c.answer.stored().reset).toBe(marker);
    c.telemetry.destroy();
  });

  it('during a pause the cleared identity reaches connectors inside the call, and b only after the pause ends under a grant', () => {
    const c = client();
    c.telemetry.start();
    c.telemetry.identify('a');
    settle();
    c.answer.failReads('throw');
    vi.advanceTimersByTime(1000);
    expect(c.log.at(-1)).toBe('B consent:unknown');
    c.log.length = 0;
    c.telemetry.identify('b');
    expect(c.log).toEqual(['A id:undefined', 'B id:undefined']);
    c.answer.restoreReads();
    settle();
    vi.advanceTimersByTime(1000);
    settle();
    expect(c.log).toContain('A id:b');
    expect(c.log.indexOf('A consent:granted')).toBeLessThan(c.log.indexOf('A id:b'));
    c.telemetry.destroy();
  });

  describe.each([
    ['no consent source', 'source'],
    ['no consent writer', 'writer'],
    ['no Web Locks', 'locks'],
    ['an incomplete snapshot at start', 'snapshot'],
  ] as const)('in a gate locked by %s', (_label, cause) => {
    it('connectors receive no identity change and the writer is not called; a generation starts', () => {
      const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
      const writer = vi.fn(answer.consentWriter);
      const consent: Record<string, unknown> = { consentSource: answer.consentSource, consentWriter: writer };
      if (cause === 'source') delete consent.consentSource;
      if (cause === 'writer') delete consent.consentWriter;
      if (cause === 'snapshot') consent.consentSource = () => ({ state: 'granted' }) as TelemetryConsentSnapshot;
      if (cause === 'locks') removeWebLocks();
      const c = client({ answer, config: { consent: consent as never } });
      c.telemetry.start();
      c.log.length = 0;
      c.telemetry.identify('a');
      c.telemetry.identify('b');
      settle();
      expect(c.log).toEqual([]);
      expect(writer).not.toHaveBeenCalled();
      expect(c.generation()).toBe(c.firstGeneration + 1);
      c.telemetry.destroy();
    });
  });

  it('in a client without application connectors the generation goes up', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    const telemetry = createTelemetryWithBuildKind(
      { appName: 'app', appVersion: '1', autocapture: false, navigationCapture: false },
      'development',
    );
    const before = telemetry.reportContext().generation;
    telemetry.start();
    telemetry.identify('a');
    telemetry.identify('b');
    expect(telemetry.reportContext().generation).toBe(before + 1);
    telemetry.destroy();
  });

  it('from a connector record handler: the record goes to no later connector, and the reset is written and not announced', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    const c = client({
      first: (telemetry) => ({
        onRecord: (r) => {
          if (r.name === 'h') telemetry().identify('b');
        },
      }),
    });
    c.telemetry.start();
    c.telemetry.identify('a');
    settle();
    const stored = c.answer.stored().reset;
    const posts = channel.posts().length;
    c.telemetry.logEvent('h');
    expect(c.records().filter((line) => line.includes('rec:h'))).toEqual([]);
    expect(c.log.slice(-4)).toEqual(['A id:undefined', 'B id:undefined', 'A id:b', 'B id:b']);
    settle();
    expect(c.answer.stored().reset).not.toBe(stored);
    expect(channel.posts()).toHaveLength(posts);
    c.telemetry.destroy();
  });

  it('a call of the application is written and then announced as a reset', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    const c = client();
    c.telemetry.start();
    c.telemetry.identify('a');
    settle();
    c.telemetry.identify('b');
    expect(channel.posts()).toHaveLength(0);
    settle();
    expect(channel.posts().map((post) => post.value)).toEqual([{ kind: 'reset' }]);
    c.telemetry.destroy();
  });

  it('queued behind a running gate operation: the reset runs first, so neither a nor a record made under a reaches a connector', () => {
    const c = client({
      state: 'unknown',
      first: (telemetry) => ({
        onConsentChange: (s) => {
          if (s === 'granted') telemetry().identify('b');
        },
      }),
    });
    c.telemetry.start();
    c.telemetry.identify('a');
    c.telemetry.logEvent('under-a');
    c.log.length = 0;
    c.telemetry.setConsent('granted');
    settle();
    expect(c.log.filter((line) => line.startsWith('A '))).toEqual(['A id:undefined', 'A id:b']);
    expect(c.records()).toEqual([]);
    c.telemetry.destroy();
  });

  it('150 different users identified from one handler: past the queue limit connectors end on the last user, which the records carry', () => {
    let first = true;
    const c = client({
      state: 'unknown',
      first: (telemetry) => ({
        onConsentChange: (s) => {
          if (s === 'granted' && first) {
            first = false;
            for (let index = 0; index < 150; index += 1) telemetry().identify(`u${index}`);
          }
        },
      }),
    });
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    settle();
    const identities = c.log.filter((line) => line.startsWith('A id:'));
    expect(identities.at(-1)).toBe('A id:u149');
    // Every identity passed after the last cleared one is the last user's.
    expect(identities.slice(identities.lastIndexOf('A id:undefined') + 1)).toEqual(['A id:u149']);
    c.telemetry.logEvent('after');
    settle();
    expect(c.records().filter((line) => line.includes('rec:after'))).toEqual(['A rec:after:u149', 'B rec:after:u149']);
    c.telemetry.destroy();
  });

  it('past the queue limit a reset asked after the last identify wins: connectors end on the cleared identity, as the records carry none', () => {
    let first = true;
    const c = client({
      state: 'unknown',
      first: (telemetry) => ({
        onConsentChange: (s) => {
          if (s === 'granted' && first) {
            first = false;
            for (let index = 0; index < 150; index += 1) telemetry().identify(`u${index}`);
            telemetry().resetIdentity();
          }
        },
      }),
    });
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    settle();
    expect(c.log.filter((line) => line.startsWith('A id:')).at(-1)).toBe('A id:undefined');
    c.telemetry.logEvent('after');
    settle();
    expect(c.records().filter((line) => line.includes('rec:after'))).toEqual(['A rec:after:undefined', 'B rec:after:undefined']);
    c.telemetry.destroy();
  });

  it('identify(1) after identify("1") is a reset: identifiers are compared strictly', () => {
    const c = client();
    c.telemetry.start();
    c.telemetry.identify('1');
    c.telemetry.identify(1);
    expect(c.generation()).toBe(c.firstGeneration + 1);
    c.telemetry.destroy();
  });

  it.each<[BuildKind, number]>([
    ['development', 1],
    ['production', 0],
  ])('the %s build shows %i notice', (build, count) => {
    const c = client({ build });
    c.telemetry.start();
    c.telemetry.identify('a');
    c.telemetry.identify('b');
    expect(notices()).toHaveLength(count);
    c.telemetry.destroy();
  });

  it('the store writes no pair between the call and the write that stores the reset marker; then a new pair under that marker', () => {
    const storage = storageStandIn();
    vi.stubGlobal('localStorage', storage.storage);
    const c = client();
    c.telemetry.start();
    c.telemetry.identify('a');
    c.telemetry.logEvent('before');
    settle();
    const before = { session: storage.data.get(SESSION_KEY), device: storage.data.get(DEVICE_KEY) };
    expect(before.device).toBeDefined();
    storage.calls.length = 0;
    c.telemetry.identify('b');
    c.telemetry.logEvent('between');
    expect(storage.calls.filter((call) => call.op === 'set')).toEqual([]);
    settle();
    c.telemetry.logEvent('after');
    const marker = c.answer.stored().reset;
    expect(marker).not.toBe('x0');
    expect(JSON.parse(storage.data.get(MARKERS_KEY) ?? 'null')).toMatchObject({ reset: marker });
    expect(storage.data.get(DEVICE_KEY)).not.toBe(before.device);
    expect(storage.data.get(SESSION_KEY)).not.toBe(before.session);
    c.telemetry.destroy();
  });

  it('from a handler during destroy\u2019s closing phase it is a reset: the cleared identity, then b, and the reset is stored by the write that gets its lock after destroy, and not announced', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    let destroying = false;
    const c = client({
      state: 'unknown',
      first: (telemetry) => ({
        onRecord: (r) => {
          if (destroying && r.name === 'p1') telemetry().identify('b');
        },
      }),
    });
    c.telemetry.start();
    c.telemetry.identify('a');
    c.telemetry.logEvent('p1');
    c.telemetry.logEvent('p2');
    // The grant's write is outstanding, so both records are still pending when destroy runs its
    // page-hide pass, which passes them inside the closing phase.
    c.telemetry.setConsent('granted');
    const writes = c.answer.writes.length;
    const posts = channel.posts().length;
    c.log.length = 0;
    destroying = true;
    c.telemetry.destroy();
    destroying = false;
    // A's handler (which logs no record) makes the call on p1: p1 goes to no later connector and p2
    // is never passed, because the reset waits and then runs; B has the session start made before.
    expect(c.log).toEqual(['B rec:session_start:undefined', 'A id:undefined', 'B id:undefined', 'A id:b', 'B id:b']);
    expect(c.generation()).toBe(c.firstGeneration + 1);
    expect(c.answer.writes).toHaveLength(writes);
    settle();
    vi.advanceTimersByTime(3000);
    settle();
    // The grant and the reset were asked for before destroy returned: each write gets its lock after
    // it and stores its change, and nothing is applied, called or posted then.
    expect(c.answer.writes.slice(writes).map((write) => write.state)).toEqual(['granted', 'granted']);
    expect(c.answer.stored().reset).not.toBe('x0');
    expect(channel.posts()).toHaveLength(posts);
    expect(c.log.slice(5)).toEqual([]);
  });

  it('after destroy has returned an identify of another user is ignored and nothing is written', () => {
    const c = client();
    c.telemetry.start();
    c.telemetry.identify('a');
    settle();
    c.telemetry.destroy();
    const writes = c.answer.writes.length;
    c.telemetry.identify('b');
    settle();
    vi.advanceTimersByTime(3000);
    expect(c.answer.writes).toHaveLength(writes);
    expect(c.generation()).toBe(c.firstGeneration);
  });

  it('after destroy an identify of another user is ignored: no notice and no generation', () => {
    const c = client({ build: 'development' });
    c.telemetry.start();
    c.telemetry.identify('a');
    c.telemetry.destroy();
    const generation = c.generation();
    infos.mockClear();
    c.telemetry.identify('b');
    expect(notices()).toEqual([]);
    expect(c.generation()).toBe(generation);
  });
});
