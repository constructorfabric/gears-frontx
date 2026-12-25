// Verifies the page reference rules of cpt-frontx-telemetry-dod-microfrontend-reporting-report-context
// and cpt-frontx-telemetry-dod-microfrontend-reporting-page-reference: the current page reference is
// the identifier of the last page view record the record path and the consent gate did not drop on
// arrival, and a new generation (a reset, or an applied denial) clears it. Until the next page view,
// shell records carry no `caused_by_id`, `reportContext()` gives a null page, and a microfrontend
// record stamped then names no page.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryReporter } from '../reporter';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConfig, TelemetryConsentOptions } from '../utils/types';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { currentWebLocks } from './helpers/webLocks';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
let pathCount = 0;
const go = () => window.history.pushState({}, '', `/page-reference-${(pathCount += 1)}`);

beforeEach(() => {
  vi.useFakeTimers({ now: 1e12 });
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  for (const method of ['log', 'info', 'warn', 'error', 'groupCollapsed', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Grants every lock, delivers every message and lets a release portion and a check run.
function quiesce() {
  currentWebLocks()?.grantAll();
  settle();
  vi.advanceTimersByTime(1100);
  currentWebLocks()?.grantAll();
  settle();
}

function client(options: { answer?: SharedAnswer; consent?: Omit<TelemetryConsentOptions, 'consentSource' | 'consentWriter'> } = {}) {
  const received: TelemetryRecord[] = [];
  const connector: TelemetryConnector = { onRecord: (record) => void received.push(record) };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: true,
      connectors: [connector],
      consent: consentOptions(options.answer ?? sharedAnswer({ state: 'granted' }), options.consent),
    } as TelemetryConfig,
    'production',
  ).start();
  onTestFinished(() => telemetry.destroy());
  quiesce();
  const named = (name: string) => received.find((r) => r.name === name);
  const views = () => received.filter((r) => r.name === 'page_view');
  return { telemetry, received, named, views };
}

describe('a reset clears the page reference', () => {
  it("the next user's shell records name no page view of the earlier user, until the next page view", () => {
    const { telemetry, named, views } = client();
    go();
    telemetry.identify('userA' as never);
    telemetry.logEvent('a1');
    quiesce();
    const first = views()[0];
    expect(named('a1')?.caused_by_id).toBe(first.id);
    const context = telemetry.reportContext();
    expect(context.page).toBe(first.id);
    telemetry.resetIdentity();
    quiesce();
    telemetry.identify('userB' as never);
    telemetry.logEvent('b1');
    quiesce();
    expect(named('b1')).toBeDefined();
    expect(named('b1')).not.toHaveProperty('caused_by_id');
    expect(telemetry.reportContext()).toEqual({ generation: context.generation + 1, page: null });
    go();
    telemetry.logEvent('b2');
    quiesce();
    const second = views()[1];
    expect(named('b2')?.caused_by_id).toBe(second.id);
    expect(telemetry.reportContext().page).toBe(second.id);
  });

  it('a microfrontend record made after the reset names no page', () => {
    const { telemetry, named } = client();
    const reporter = createTelemetryReporter<{ 'billing.paid': Record<string, never> }>({
      namespace: 'billing',
      entryId: 'billing-entry',
      send: (payload) => telemetry.receiveReport(payload),
      acceptsReportsSource: (listener) => listener(true),
      reportContext: () => telemetry.reportContext(),
    });
    onTestFinished(() => reporter.dispose());
    go();
    telemetry.resetIdentity();
    quiesce();
    reporter.record('billing.paid', {});
    reporter.flush();
    quiesce();
    expect(named('billing.paid')).toBeDefined();
    expect(named('billing.paid')).not.toHaveProperty('caused_by_id');
  });
});

describe('an applied denial clears the page reference', () => {
  it('a record after a denial and a grant names no page view from before the denial', () => {
    const { telemetry, named, views } = client();
    go();
    telemetry.logEvent('before');
    quiesce();
    expect(named('before')?.caused_by_id).toBe(views()[0].id);
    telemetry.setConsent('denied');
    quiesce();
    telemetry.setConsent('granted');
    quiesce();
    telemetry.logEvent('after');
    quiesce();
    expect(named('after')).toBeDefined();
    expect(named('after')).not.toHaveProperty('caused_by_id');
    expect(telemetry.reportContext().page).toBeNull();
  });
});

describe('a page view the gate dropped is not the page reference', () => {
  it('a page view under denied, then a grant, then a record: no cause', () => {
    const { telemetry, named, views } = client({ answer: sharedAnswer({ state: 'denied' }) });
    go();
    telemetry.setConsent('granted');
    quiesce();
    telemetry.logEvent('after-grant');
    quiesce();
    expect(views()).toEqual([]);
    expect(named('after-grant')).toBeDefined();
    expect(named('after-grant')).not.toHaveProperty('caused_by_id');
    expect(telemetry.reportContext().page).toBeNull();
  });

  it('keeps the earlier page view when a later one is dropped in the same generation', () => {
    const answer = sharedAnswer({ state: 'granted' });
    const { telemetry, named, views } = client({ answer });
    go();
    quiesce();
    const kept = views()[0];
    // A source that cannot be read pauses the gate, which drops records without a new generation.
    answer.failReads('throw');
    vi.advanceTimersByTime(1500);
    settle();
    go();
    answer.restoreReads();
    quiesce();
    telemetry.logEvent('later');
    quiesce();
    expect(views()).toHaveLength(1);
    expect(named('later')?.caused_by_id).toBe(kept.id);
  });

  it('a page view held while consent is unknown and released by a grant stays the cause', () => {
    const { telemetry, named, views } = client({ answer: sharedAnswer({ state: 'unknown' }) });
    go();
    telemetry.logEvent('held');
    telemetry.setConsent('granted');
    quiesce();
    telemetry.logEvent('after-grant');
    quiesce();
    expect(views()).toHaveLength(1);
    expect(named('held')?.caused_by_id).toBe(views()[0].id);
    expect(named('after-grant')?.caused_by_id).toBe(views()[0].id);
    expect(telemetry.reportContext().page).toBe(views()[0].id);
  });
});

describe('a collector-only client', () => {
  function collecting() {
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'shell',
        appVersion: '1',
        autocapture: false,
        navigationCapture: true,
        apiVersion: 1,
        url: 'https://collector.test/events',
        connectors: [],
      } as TelemetryConfig,
      'production',
    ).start();
    const posted = () =>
      fetchMock.mock.calls.flatMap(([, init]) =>
        (JSON.parse(String((init as RequestInit).body)) as { records: { value: TelemetryRecord }[] }).records.map(
          (r) => r.value,
        ),
      );
    return { telemetry, posted };
  }

  it('a reset clears the page reference; a denial, which starts no generation there, does not', () => {
    const { telemetry, posted } = collecting();
    go();
    telemetry.logEvent('c1');
    telemetry.setConsent('denied');
    settle();
    telemetry.logEvent('c2');
    telemetry.resetIdentity();
    settle();
    telemetry.logEvent('c3');
    expect(telemetry.reportContext().page).toBeNull();
    telemetry.destroy();
    const records = posted();
    const view = records.find((r) => r.name === 'page_view');
    const byName = (name: string) => records.find((r) => r.name === name);
    expect(view).toBeDefined();
    expect(byName('c1')?.caused_by_id).toBe(view?.id);
    expect(byName('c2')?.caused_by_id).toBe(view?.id);
    expect(byName('c3')).toBeDefined();
    expect(byName('c3')).not.toHaveProperty('caused_by_id');
  });
});
