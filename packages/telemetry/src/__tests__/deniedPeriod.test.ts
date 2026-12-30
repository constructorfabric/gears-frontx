// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-denied-period and
// cpt-frontx-telemetry-dod-consent-gate-denied-end: the gate keeps the time it last began to take
// records again, and the receiver drops a reported entry produced at or before it.
// Both times are read from the page's monotonic clock; the fake timers start it at T0 and move it
// with each advance, while a set of the system time moves only `Date.now()`.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createConsentGate, type IdentityDeps } from '../connectors/consentGate';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createInspector } from '../inspector/inspector';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import { pageTime } from '../utils/pageTime';
import type { TelemetryConsentOptions } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { receive } from './helpers/report';
import { settle } from './helpers/settle';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  for (const method of ['info', 'log', 'groupCollapsed', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type ClientOptions = {
  answer?: SharedAnswer;
  consent?: Omit<TelemetryConsentOptions, 'consentSource' | 'consentWriter'>;
  /** A state the application sets before start, 10 ms before it. */
  setBeforeStart?: TelemetryConsentState;
};

function client(options: ClientOptions = {}) {
  const records: TelemetryRecord[] = [];
  const changes: TelemetryConsentState[] = [];
  const connector: TelemetryConnector = {
    onRecord: (record) => void records.push(record),
    onConsentChange: (state) => void changes.push(state),
  };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      namespace: 'shell',
      consent: consentOptions(options.answer ?? sharedAnswer(), options.consent),
      connectors: [connector],
      verbose: true,
    } as never,
    'production',
  );
  if (options.setBeforeStart !== undefined) {
    telemetry.setConsent(options.setBeforeStart);
    vi.advanceTimersByTime(10);
  }
  telemetry.start();
  onTestFinished(() => telemetry.destroy());
  return { telemetry, records, changes };
}

const entry = (id: string, time: number, over: Record<string, unknown> = {}) => ({
  kind: 'declared',
  name: 'billing.paid',
  data: { id },
  time_produced: time,
  ...over,
});
const errorEntry = (time: number) => ({
  kind: 'package',
  name: 'frontx.error_occurred',
  data: { error_kind: 'invoice_load_failed' },
  time_produced: time,
});
const payload = (entries: unknown[]) => ({ namespace: 'billing', mfe_entry_id: 'billing-entry', entries });
const delivered = (records: TelemetryRecord[]) =>
  records.filter((r) => r.name === 'billing.paid').map((r) => (r.data as { id: string }).id);
const deniedLogs = () =>
  (errors.mock.calls as unknown[][]).filter((call) => String(call[0]).includes('at a time whose records'));

describe('a reported entry made while consent was denied', () => {
  it('does not reach a connector after a later grant', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const produced = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(10);
    receive(telemetry, payload([entry('during-denial', produced)]));
    expect(delivered(records)).toEqual([]);
  });

  it('is dropped when the system clock was set back an hour between its production and the grant', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const produced = pageTime();
    vi.advanceTimersByTime(10);
    vi.setSystemTime(Date.now() - 3_600_000);
    telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(10);
    const afterGrant = pageTime();
    receive(telemetry, payload([entry('during-denial', produced), entry('after-grant', afterGrant)]));
    expect(delivered(records)).toEqual(['after-grant']);
  });

  it('made before a denial, while unknown, does not reach a connector after a later grant', () => {
    const { telemetry, records } = client();
    const produced = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(10);
    receive(telemetry, payload([entry('before-denial', produced)]));
    expect(delivered(records)).toEqual([]);
  });

  it('is delivered when consent was never denied', () => {
    const answer = sharedAnswer({ state: 'granted' });
    const { telemetry, records } = client({ answer });
    vi.advanceTimersByTime(10);
    receive(telemetry, payload([entry('early', pageTime() - 9), entry('now', pageTime())]));
    expect(delivered(records)).toEqual(['early', 'now']);
    expect(deniedLogs()).toEqual([]);
  });

  it('is dropped on its own: an entry of the same payload made after the grant is delivered', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(5);
    const afterGrant = pageTime();
    vi.advanceTimersByTime(5);
    receive(telemetry,
      payload([entry('before', duringDenial), entry('after', afterGrant), entry('before-2', duringDenial)]),
    );
    expect(delivered(records)).toEqual(['after']);
  });

  it('is dropped at exactly the kept time, and one millisecond later is delivered', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    settle();
    const grantedAt = pageTime();
    vi.advanceTimersByTime(10);
    receive(telemetry, payload([entry('at', grantedAt), entry('one-later', grantedAt + 1)]));
    expect(delivered(records)).toEqual(['one-later']);
  });

  it('set back to unknown: is neither held nor released, while a later one is held and released', () => {
    const { telemetry, records } = client({ consent: { holdWhileUnknown: true } });
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('unknown');
    vi.advanceTimersByTime(5);
    const whileUnknown = pageTime();
    vi.advanceTimersByTime(5);
    receive(telemetry, payload([entry('denied', duringDenial), entry('unknown', whileUnknown)]));
    expect(delivered(records)).toEqual([]);
    telemetry.setConsent('granted');
    settle();
    expect(delivered(records)).toEqual(['unknown']);
  });

  it('read from the consent source after another tab denied and then granted, is dropped', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    const answer = sharedAnswer({ state: 'granted' });
    const other = client({ answer });
    const here = client({ answer });
    other.telemetry.setConsent('denied');
    settle();
    channel.deliverAll();
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    other.telemetry.setConsent('granted');
    settle();
    channel.deliverAll();
    vi.advanceTimersByTime(5);
    const afterGrant = pageTime();
    receive(here.telemetry, payload([entry('denied', duringDenial), entry('granted', afterGrant)]));
    expect(delivered(here.records)).toEqual(['granted']);
  });

  it('read after this tab missed a denial and a grant: the missed denial ends at the check, and an entry produced before it is dropped', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    const answer = sharedAnswer({ state: 'granted' });
    const other = client({ answer });
    const here = client({ answer });
    other.telemetry.setConsent('denied');
    other.telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(10);
    const beforeCheck = pageTime();
    vi.advanceTimersByTime(10);
    channel.deliverAll();
    vi.advanceTimersByTime(5);
    const afterCheck = pageTime();
    receive(here.telemetry, payload([entry('before', beforeCheck), entry('after', afterCheck)]));
    expect(delivered(here.records)).toEqual(['after']);
  });

  it('as an error entry, uses no microfrontend allowance', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(10);
    receive(telemetry, payload(Array.from({ length: 20 }, () => errorEntry(duringDenial))));
    const afterGrant = pageTime();
    receive(telemetry, payload(Array.from({ length: 12 }, () => errorEntry(afterGrant))));
    const errorRecords = records.filter((r) => r.name === 'frontx.error_occurred');
    expect(errorRecords.map((r) => r.context_mfe_produced_time)).toEqual(Array.from({ length: 10 }, () => afterGrant));
  });

  it('is logged once per payload with the count and no part of the data', () => {
    const { telemetry } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(10);
    receive(telemetry, payload([entry('secret-a', duringDenial), entry('secret-b', duringDenial)]));
    const logs = deniedLogs();
    expect(logs).toHaveLength(1);
    expect(logs[0]).toHaveLength(1);
    expect(String(logs[0][0])).toContain('2 microfrontend entries were dropped');
    expect(String(logs[0][0])).not.toContain('secret');
  });

  it('reaches the collector in a collector-only client, which has no such drop', () => {
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'shell',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        namespace: 'shell',
        url: 'https://collector.test/events',
        connectors: [],
      } as never,
      'production',
    ).start();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    settle();
    receive(telemetry, payload([entry('collected', duringDenial)]));
    telemetry.destroy();
    const posted = fetchMock.mock.calls.map(([, init]) => String((init as RequestInit).body)).join('');
    expect(posted).toContain('billing.paid');
  });
});

// The consent source fails, which pauses the gate, while the effective state is denied; the first
// successful read ends the denial; or a call's own stale check reads that it has ended.
describe.each([false, true])('a denial that ends with a pause or a stale check, unsetCountsAsGranted %s', (unsetCountsAsGranted) => {
  const consent = { unsetCountsAsGranted };
  // One tick of the backup check.
  const check = () => vi.advanceTimersByTime(1000);
  // An entry a reporter makes now, stamped with the client's current generation.
  const make = (c: ReturnType<typeof client>, id: string) =>
    entry(id, pageTime(), { generation: c.telemetry.reportContext().generation });
  // Reports the entry made during the denial with one made after it. Both are of the current
  // generation, so only the time the denial ended tells them apart.
  const report = (c: ReturnType<typeof client>, denied: ReturnType<typeof entry>) => {
    vi.advanceTimersByTime(5);
    const after = make(c, 'after');
    expect(denied).toMatchObject({ generation: c.telemetry.reportContext().generation });
    receive(c.telemetry, payload([denied, after]));
    settle();
  };

  it('set before start, the source throwing at start and then read as granted: the entry is dropped', () => {
    const answer = sharedAnswer({ state: 'granted' });
    answer.failReads('throw');
    const c = client({ answer, consent, setBeforeStart: 'denied' });
    const denied = make(c, 'denied');
    vi.advanceTimersByTime(10);
    answer.restoreReads();
    check();
    report(c, denied);
    expect(delivered(c.records)).toEqual(['after']);
    expect(c.changes).toEqual(['unknown', 'granted']);
  });

  it('set before start, the source throwing at start and then read as unknown: the entry is neither held nor passed', () => {
    const answer = sharedAnswer({ state: 'unknown' });
    answer.failReads('throw');
    const c = client({ answer, consent, setBeforeStart: 'denied' });
    const denied = make(c, 'denied');
    vi.advanceTimersByTime(10);
    answer.restoreReads();
    check();
    // Connectors were told unknown by the pause and are not told it again.
    expect(c.changes).toEqual(unsetCountsAsGranted ? ['unknown', 'granted'] : ['unknown']);
    report(c, denied);
    c.telemetry.setConsent('granted');
    settle();
    expect(delivered(c.records)).toEqual(['after']);
    expect(c.changes).toEqual(['unknown', 'granted']);
  });

  it('set before start, the grant set during the pause: the entry is dropped', () => {
    const answer = sharedAnswer({ state: 'unknown' });
    answer.failReads('throw');
    const c = client({ answer, consent, setBeforeStart: 'denied' });
    const denied = make(c, 'denied');
    vi.advanceTimersByTime(10);
    c.telemetry.setConsent('granted');
    settle();
    answer.restoreReads();
    check();
    settle();
    report(c, denied);
    expect(delivered(c.records)).toEqual(['after']);
    expect(c.changes).toEqual(['unknown', 'granted']);
  });

  it('set after start, then a pause, then read as granted: the entry is dropped and the pause tells connectors nothing', () => {
    const answer = sharedAnswer({ state: 'granted' });
    const c = client({ answer, consent });
    c.telemetry.setConsent('denied');
    settle();
    vi.advanceTimersByTime(10);
    const denied = make(c, 'denied');
    answer.failReads('throw');
    check();
    answer.restoreReads();
    answer.store({ ...answer.stored(), state: 'granted' });
    check();
    report(c, denied);
    expect(delivered(c.records)).toEqual(['after']);
    expect(c.changes).toEqual(['granted', 'denied', 'granted']);
  });

  it('set during the pause, then read as granted: the entry is dropped', () => {
    const answer = sharedAnswer({ state: 'granted' });
    const c = client({ answer, consent });
    answer.failReads('throw');
    check();
    c.telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const denied = make(c, 'denied');
    answer.restoreReads();
    settle();
    answer.store({ ...answer.stored(), state: 'granted' });
    check();
    report(c, denied);
    expect(delivered(c.records)).toEqual(['after']);
    expect(c.changes).toEqual(['granted', 'unknown', 'denied', 'granted']);
  });

  it('found from another tab, then a pause, then read as granted: the entry is dropped', () => {
    const answer = sharedAnswer({ state: 'granted' });
    const c = client({ answer, consent });
    answer.store({ ...answer.stored(), state: 'denied', revocation: 'rev-1' });
    check();
    vi.advanceTimersByTime(10);
    const denied = make(c, 'denied');
    answer.failReads('throw');
    check();
    answer.restoreReads();
    answer.store({ ...answer.stored(), state: 'granted' });
    check();
    report(c, denied);
    expect(delivered(c.records)).toEqual(['after']);
    expect(c.changes).toEqual(['granted', 'denied', 'granted']);
  });

  // The browser throttled the timers, so the client's own call runs the check.
  it.each([
    ['identify', 'granted'],
    ['a grant', 'granted'],
    ['a grant', 'unknown'],
  ] as const)('ended by the stale check of %s, which reads %s: the entry is dropped', (call, state) => {
    const answer = sharedAnswer({ state: 'denied' });
    const c = client({ answer, consent });
    const denied = make(c, 'denied');
    vi.clearAllTimers();
    vi.advanceTimersByTime(40_000);
    answer.store({ ...answer.stored(), state });
    if (call === 'identify') {
      c.telemetry.identify('u' as never);
    } else {
      c.telemetry.setConsent('granted');
    }
    settle();
    report(c, denied);
    expect(delivered(c.records)).toEqual(['after']);
    expect(c.changes).toEqual(state === 'unknown' && !unsetCountsAsGranted ? ['denied', 'unknown', 'granted'] : ['denied', 'granted']);
  });

  it('set before start, a grant whose own stale check fails and pauses: the entry is dropped', () => {
    const answer = sharedAnswer({ state: 'denied' });
    const c = client({ answer, consent, setBeforeStart: 'denied' });
    const denied = make(c, 'denied');
    vi.clearAllTimers();
    vi.advanceTimersByTime(40_000);
    answer.failReads('throw');
    c.telemetry.setConsent('granted');
    // The pause keeps the grant, and tells connectors nothing over a denial.
    expect(c.changes).toEqual(['denied']);
    answer.restoreReads();
    settle();
    // The page is shown again, which runs the check that ends the pause.
    window.dispatchEvent(new Event('pageshow'));
    settle();
    report(c, denied);
    expect(delivered(c.records)).toEqual(['after']);
    expect(c.changes).toEqual(['denied', 'granted']);
  });
});

describe('the gate keeps the time it last began to take records', () => {
  function gate(options: { consent?: TelemetryConsentOptions; locked?: boolean } = {}) {
    const g = createConsentGate({
      consent: options.consent,
      inspector: createInspector('production'),
      lockCause: options.locked ? 'no-source' : undefined,
    });
    const deps: IdentityDeps = {
      dispatchRecord: () => undefined,
      logger: { logError: vi.fn() },
      isDestroyed: () => false,
      dispatchConsentChange: () => undefined,
      dispatchIdentityChange: () => undefined,
      isDispatchOpen: () => true,
      userInfo: { identify: () => undefined, clear: () => undefined },
    };
    const set = (state: TelemetryConsentState) => g.setConsent(state, deps);
    return { g, set, deps };
  }

  it('keeps none before any denial, and none while denied', () => {
    const { g, set } = gate();
    expect(g.accessor.deniedEnd()).toBeUndefined();
    set('granted');
    set('unknown');
    expect(g.accessor.deniedEnd()).toBeUndefined();
    set('denied');
    vi.advanceTimersByTime(10);
    set('denied');
    expect(g.accessor.deniedEnd()).toBeUndefined();
  });

  it('keeps the time of a grant or a set to unknown that ends a denial, and only those', () => {
    const { g, set } = gate();
    set('denied');
    vi.advanceTimersByTime(10);
    set('unknown');
    expect(g.accessor.deniedEnd()).toBe(T0 + 10);
    vi.advanceTimersByTime(10);
    set('granted');
    expect(g.accessor.deniedEnd()).toBe(T0 + 10);
    set('denied');
    vi.advanceTimersByTime(10);
    set('granted');
    expect(g.accessor.deniedEnd()).toBe(T0 + 30);
  });

  it('with unset counting as granted, a set to unknown after a denial ends it', () => {
    const { g, set } = gate({ consent: { unsetCountsAsGranted: true } });
    set('denied');
    vi.advanceTimersByTime(10);
    set('unknown');
    expect(g.accessor.deniedEnd()).toBe(T0 + 10);
  });

  it("keeps the time the consent source's answer at start ends a denial set before start", () => {
    const { g, set } = gate();
    set('denied');
    vi.advanceTimersByTime(10);
    g.takeSourceState('granted');
    expect(g.accessor.deniedEnd()).toBe(T0 + 10);
  });

  it('keeps the page-clock time when the system clock was set back', () => {
    const { g, set } = gate();
    set('denied');
    vi.advanceTimersByTime(10);
    vi.setSystemTime(Date.now() - 3_600_000);
    set('granted');
    expect(g.accessor.deniedEnd()).toBe(T0 + 10);
  });

  it('keeps none in a locked gate, which is denied for life', () => {
    const { g, set, deps } = gate({ locked: true });
    set('denied');
    set('granted');
    g.takeSourceState('granted');
    g.startPass(deps);
    expect(g.accessor.deniedEnd()).toBeUndefined();
  });

  it.each(['granted', 'unknown', 'denied'] as const)('keeps the time of the start pass, stored %s', (state) => {
    const { g, deps } = gate();
    g.takeSourceState(state);
    vi.advanceTimersByTime(10);
    g.startPass(deps);
    expect(g.accessor.deniedEnd()).toBe(T0 + 10);
  });

  it('with holding off, keeps the time unknown changes to granted, and none when it changes to denied or back', () => {
    const { g, set } = gate({ consent: { holdWhileUnknown: false } });
    set('denied');
    set('unknown');
    expect(g.accessor.deniedEnd()).toBeUndefined();
    vi.advanceTimersByTime(10);
    set('granted');
    expect(g.accessor.deniedEnd()).toBe(T0 + 10);
    vi.advanceTimersByTime(10);
    set('unknown');
    expect(g.accessor.deniedEnd()).toBe(T0 + 10);
  });

  it('with holding off and unset counting as granted, a change between unknown and granted keeps none', () => {
    const { g, set } = gate({ consent: { holdWhileUnknown: false, unsetCountsAsGranted: true } });
    set('granted');
    set('unknown');
    set('granted');
    expect(g.accessor.deniedEnd()).toBeUndefined();
  });

  it('answers for a pause its two edges and what lies between them, and moves no denied-end time', () => {
    const { g, set, deps } = gate();
    set('granted');
    vi.advanceTimersByTime(10);
    g.pause(deps);
    vi.advanceTimersByTime(10);
    g.endPause('granted');
    const at = (offset: number) => g.accessor.madeWhileDropping(T0 + offset);
    expect([9, 10, 15, 20, 21].map(at)).toEqual([false, true, true, true, false]);
    expect(g.accessor.deniedEnd()).toBeUndefined();
  });

  it('keeps 100 ended pauses; one more moves the denied-end time to the end of the oldest', () => {
    const { g, set, deps } = gate();
    set('granted');
    const pauseOnce = () => {
      vi.advanceTimersByTime(10);
      g.pause(deps);
      vi.advanceTimersByTime(10);
      g.endPause('granted');
    };
    for (let round = 0; round < 100; round += 1) {
      pauseOnce();
    }
    expect(g.accessor.deniedEnd()).toBeUndefined();
    expect(g.accessor.madeWhileDropping(T0 + 5)).toBe(false);
    pauseOnce();
    expect(g.accessor.deniedEnd()).toBe(T0 + 20);
    expect(g.accessor.madeWhileDropping(T0 + 5)).toBe(true);
    expect(g.accessor.madeWhileDropping(T0 + 25)).toBe(false);
    expect(g.accessor.madeWhileDropping(T0 + 30)).toBe(true);
  });
});
