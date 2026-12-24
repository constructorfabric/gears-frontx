// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-denied-period and
// cpt-frontx-telemetry-dod-consent-gate-denied-end: the gate keeps the time the effective consent
// state last stopped being denied, and the receiver drops a reported entry produced at or before it.
// Both times are read from the page's monotonic clock; the fake timers start it at T0 and move it
// with each advance, while a set of the system time moves only `Date.now()`.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createConsentGate, type ConsentChangeDeps } from '../connectors/consentGate';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createInspector } from '../inspector/inspector';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import { pageTime } from '../utils/pageTime';
import type { TelemetryConsentOptions, TelemetryConsentSource } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { nothingStored, storedAnswer } from './helpers/consentSource';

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

type ClientOptions = { source?: TelemetryConsentSource; consent?: Omit<TelemetryConsentOptions, 'source'> };

function client(options: ClientOptions = {}) {
  const records: TelemetryRecord[] = [];
  const connector: TelemetryConnector = { onRecord: (record) => void records.push(record) };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      namespace: 'shell',
      consent: { source: options.source ?? nothingStored, ...options.consent },
      connectors: [connector],
      verbose: true,
    } as never,
    'production',
  ).start();
  onTestFinished(() => telemetry.destroy());
  return { telemetry, records };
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
const payload = (entries: unknown[]) => ({ protocol_version: 1, namespace: 'billing', mfe_entry_id: 'billing-entry', entries });
const delivered = (records: TelemetryRecord[]) =>
  records.filter((r) => r.name === 'billing.paid').map((r) => (r.data as { id: string }).id);
const deniedLogs = () =>
  (errors.mock.calls as unknown[][]).filter((call) => String(call[0]).includes('last stopped being denied'));

describe('a reported entry made while consent was denied', () => {
  it('does not reach a connector after a later grant', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const produced = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    vi.advanceTimersByTime(10);
    telemetry.receiveReport(payload([entry('during-denial', produced)]));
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
    vi.advanceTimersByTime(10);
    const afterGrant = pageTime();
    telemetry.receiveReport(payload([entry('during-denial', produced), entry('after-grant', afterGrant)]));
    expect(delivered(records)).toEqual(['after-grant']);
  });

  it('made before a denial, while unknown, does not reach a connector after a later grant', () => {
    const { telemetry, records } = client();
    const produced = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    vi.advanceTimersByTime(10);
    telemetry.receiveReport(payload([entry('before-denial', produced)]));
    expect(delivered(records)).toEqual([]);
  });

  it('is delivered when consent was never denied', () => {
    const answer = storedAnswer('granted');
    const { telemetry, records } = client({ source: answer.source });
    telemetry.receiveReport(payload([entry('old', 1000), entry('now', pageTime())]));
    vi.advanceTimersByTime(10);
    telemetry.receiveReport(payload([entry('later', pageTime() - 5)]));
    expect(delivered(records)).toEqual(['old', 'now', 'later']);
    expect(deniedLogs()).toEqual([]);
  });

  it('is dropped on its own: an entry of the same payload made after the grant is delivered', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    vi.advanceTimersByTime(5);
    const afterGrant = pageTime();
    vi.advanceTimersByTime(5);
    telemetry.receiveReport(
      payload([entry('before', duringDenial), entry('after', afterGrant), entry('before-2', duringDenial)]),
    );
    expect(delivered(records)).toEqual(['after']);
  });

  it('is dropped at exactly the kept time, and one millisecond later is delivered', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    const grantedAt = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.receiveReport(payload([entry('at', grantedAt), entry('one-later', grantedAt + 1)]));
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
    telemetry.receiveReport(payload([entry('denied', duringDenial), entry('unknown', whileUnknown)]));
    expect(delivered(records)).toEqual([]);
    telemetry.setConsent('granted');
    expect(delivered(records)).toEqual(['unknown']);
  });

  it('read from the consent source after another tab denied and then granted, is dropped', () => {
    const channel = channelStandIn();
    vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
    const answer = storedAnswer('granted');
    const other = client({ source: answer.source });
    const here = client({ source: answer.source });
    answer.write('denied');
    other.telemetry.setConsent('denied');
    channel.deliverAll();
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    answer.write('granted');
    other.telemetry.setConsent('granted');
    channel.deliverAll();
    vi.advanceTimersByTime(5);
    const afterGrant = pageTime();
    here.telemetry.receiveReport(payload([entry('denied', duringDenial), entry('granted', afterGrant)]));
    expect(delivered(here.records)).toEqual(['granted']);
  });

  it('as an error entry, uses no microfrontend allowance', () => {
    const { telemetry, records } = client();
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const duringDenial = pageTime();
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    vi.advanceTimersByTime(10);
    telemetry.receiveReport(payload(Array.from({ length: 20 }, () => errorEntry(duringDenial))));
    const afterGrant = pageTime();
    telemetry.receiveReport(payload(Array.from({ length: 12 }, () => errorEntry(afterGrant))));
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
    vi.advanceTimersByTime(10);
    telemetry.receiveReport(payload([entry('secret-a', duringDenial), entry('secret-b', duringDenial)]));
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
    telemetry.receiveReport(payload([entry('collected', duringDenial)]));
    telemetry.destroy();
    const posted = fetchMock.mock.calls.map(([, init]) => String((init as RequestInit).body)).join('');
    expect(posted).toContain('billing.paid');
  });
});

describe('the gate keeps the time the effective state last stopped being denied', () => {
  function gate(options: { consent?: TelemetryConsentOptions; locked?: boolean } = {}) {
    const g = createConsentGate({
      consent: options.consent,
      inspector: createInspector('production'),
      locked: options.locked,
    });
    const deps: ConsentChangeDeps = {
      dispatchRecord: () => undefined,
      logger: { logError: vi.fn() },
      isDestroyed: () => false,
      dispatchConsentChange: () => undefined,
      dispatchIdentityChange: () => undefined,
      isDispatchOpen: () => true,
    };
    const set = (state: TelemetryConsentState) => g.setConsent(state, deps);
    return { g, set };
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
    const { g, set } = gate({ locked: true });
    set('denied');
    set('granted');
    g.takeSourceState('granted');
    expect(g.accessor.deniedEnd()).toBeUndefined();
  });
});
