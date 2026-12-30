// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-report-context: the client's
// `reportContext()` returns the consent gate's current generation and the record identifier of the
// current page view, read on each call, with no rule of its own for the lifecycle or the gate.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConfig, TelemetryPluginContext } from '../utils/types';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';

const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
let pathCount = 0;
const nextPath = () => `/report-context-${(pathCount += 1)}`;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  for (const method of ['log', 'info', 'warn', 'error', 'groupCollapsed', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function client(options: { navigation?: boolean; answer?: SharedAnswer; config?: Partial<TelemetryConfig> } = {}) {
  const records: TelemetryRecord[] = [];
  const connector: TelemetryConnector = { onRecord: (record) => void records.push(record) };
  const answer = options.answer ?? sharedAnswer();
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: options.navigation ?? true,
      consent: consentOptions(answer, { unsetCountsAsGranted: true }),
      connectors: [connector],
      ...options.config,
    } as TelemetryConfig,
    'development',
  );
  onTestFinished(() => telemetry.destroy());
  return { telemetry, records, answer };
}

describe('reportContext()', () => {
  it('before start: a generation from 0, the one after start, and no page reference', () => {
    const { telemetry } = client();
    const context = telemetry.reportContext();
    expect(context).toEqual({ generation: expect.any(Number), page: null });
    expect(Number.isSafeInteger(context.generation) && context.generation >= 0).toBe(true);
    telemetry.start();
    expect(telemetry.reportContext()).toEqual(context);
  });

  it('after start, before any page view: the generation the client was created with and no page reference', () => {
    const { telemetry } = client();
    const { generation } = telemetry.reportContext();
    telemetry.start();
    settle();
    expect(telemetry.reportContext()).toEqual({ generation, page: null });
  });

  it("after a page view: the page view record's identifier; after another, the new one's", () => {
    const { telemetry, records } = client();
    const { generation } = telemetry.reportContext();
    telemetry.start();
    window.history.pushState({}, '', nextPath());
    const first = records.filter((r) => r.name === 'page_view');
    expect(first).toHaveLength(1);
    expect(telemetry.reportContext()).toEqual({ generation, page: first[0].id });
    expect(first[0].id).toMatch(RECORD_ID);
    window.history.pushState({}, '', nextPath());
    const views = records.filter((r) => r.name === 'page_view');
    expect(views).toHaveLength(2);
    expect(telemetry.reportContext().page).toBe(views[1].id);
    // A push to the same path records no page view and keeps the reference.
    window.history.replaceState({}, '', window.location.pathname);
    expect(telemetry.reportContext().page).toBe(views[1].id);
  });

  it('with navigation capture off: no page reference after a path change', () => {
    const { telemetry } = client({ navigation: false });
    const { generation } = telemetry.reportContext();
    telemetry.start();
    window.history.pushState({}, '', nextPath());
    expect(telemetry.reportContext()).toEqual({ generation, page: null });
  });

  it('rises by one after resetIdentity() and after an applied denial, not after a grant or a change to unknown', () => {
    const { telemetry } = client();
    telemetry.start();
    const { generation } = telemetry.reportContext();
    settle();
    telemetry.resetIdentity();
    settle();
    expect(telemetry.reportContext().generation).toBe(generation + 1);
    telemetry.setConsent('denied');
    settle();
    expect(telemetry.reportContext().generation).toBe(generation + 2);
    telemetry.setConsent('granted');
    settle();
    expect(telemetry.reportContext().generation).toBe(generation + 2);
    telemetry.setConsent('unknown');
    settle();
    expect(telemetry.reportContext().generation).toBe(generation + 2);
    telemetry.setConsent('denied');
    settle();
    expect(telemetry.reportContext().generation).toBe(generation + 3);
    // A second denial while denied changes nothing.
    telemetry.setConsent('denied');
    settle();
    expect(telemetry.reportContext().generation).toBe(generation + 3);
  });

  it('reads both values on each call: a returned object is not updated afterwards', () => {
    const { telemetry } = client();
    telemetry.start();
    const before = telemetry.reportContext();
    const { generation } = before;
    telemetry.resetIdentity();
    settle();
    window.history.pushState({}, '', nextPath());
    expect(before).toEqual({ generation, page: null });
    expect(telemetry.reportContext()).toEqual({ generation: generation + 1, page: expect.stringMatching(RECORD_ID) });
  });

  it('after a reset or an applied denial, no page reference until the next page view', () => {
    const { telemetry, records } = client();
    telemetry.start();
    const { generation } = telemetry.reportContext();
    window.history.pushState({}, '', nextPath());
    telemetry.resetIdentity();
    settle();
    expect(telemetry.reportContext()).toEqual({ generation: generation + 1, page: null });
    window.history.pushState({}, '', nextPath());
    const views = records.filter((r) => r.name === 'page_view');
    expect(telemetry.reportContext()).toEqual({ generation: generation + 1, page: views[views.length - 1]?.id });
    telemetry.setConsent('denied');
    settle();
    telemetry.setConsent('granted');
    settle();
    expect(telemetry.reportContext()).toEqual({ generation: generation + 2, page: null });
  });

  it('after destroy: the values as they stood', () => {
    const { telemetry, records } = client();
    telemetry.start();
    const { generation } = telemetry.reportContext();
    telemetry.resetIdentity();
    settle();
    window.history.pushState({}, '', nextPath());
    const view = records.find((r) => r.name === 'page_view');
    expect(view).toBeDefined();
    telemetry.destroy();
    expect(telemetry.reportContext()).toEqual({ generation: generation + 1, page: view?.id });
    window.history.pushState({}, '', nextPath());
    expect(telemetry.reportContext()).toEqual({ generation: generation + 1, page: view?.id });
  });

  it('in a locked gate: the values as they stand', () => {
    const { telemetry, records } = client({ config: { consent: { holdWhileUnknown: true } } as never });
    telemetry.start();
    window.history.pushState({}, '', nextPath());
    const context = telemetry.reportContext();
    expect(Number.isInteger(context.generation)).toBe(true);
    // A locked gate is denied: it drops the page view on arrival, so it is not the page reference.
    expect(records).toEqual([]);
    expect(context.page).toBeNull();
    telemetry.resetIdentity();
    settle();
    expect(telemetry.reportContext().generation).toBe(context.generation + 1);
  });

  it('in a paused gate: the values as they stand', () => {
    vi.useFakeTimers();
    const answer = sharedAnswer();
    const { telemetry } = client({ answer });
    telemetry.start();
    settle();
    window.history.pushState({}, '', nextPath());
    const before = telemetry.reportContext();
    answer.failReads('throw');
    vi.advanceTimersByTime(1500);
    settle();
    expect(telemetry.reportContext()).toEqual(before);
    expect(before.page).toMatch(RECORD_ID);
  });

  it('no other plugin finds the page link in its context', () => {
    let seen: TelemetryPluginContext | undefined;
    const { telemetry } = client();
    telemetry.plugin({ name: 'probe', setup: (context) => void (seen = context) });
    telemetry.start();
    expect(seen).toBeDefined();
    expect(Object.keys(seen as object).sort()).toEqual(
      ['addHook', 'config', 'getSession', 'logEvent', 'logger', 'refreshSession'].sort(),
    );
  });
});
