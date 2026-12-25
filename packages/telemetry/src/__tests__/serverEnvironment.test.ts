// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Window } from 'happy-dom';
import { createTelemetry } from '../index';
import type { TelemetryConnector } from '../index';
import { createTelemetryReporter } from '../reporter/index';
import { pageTime } from '../utils/pageTime';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { currentMessageChannel } from './helpers/messageChannel';
import { receive, withProtocol } from './helpers/report';
import { settle } from './helpers/settle';
import { storageStandIn } from './helpers/storageStandIn';
import { currentWebLocks } from './helpers/webLocks';

describe('client without a window', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function createClient() {
    return createTelemetry({
      appName: 'test-app',
      appVersion: '1.0.0',
      url: 'https://collector.example/events',
    });
  }

  test('should run without a window', () => {
    expect(typeof window).toBe('undefined');
  });

  test('should queue, schedule and send nothing', () => {
    const client = createClient();
    client.start();
    client.identify('user-1');
    client.logEvent('server_event', { a: 1 });
    client.logEvent({ name: 'server_record' });

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(fetchMock).not.toHaveBeenCalled();

    client.destroy();
    client.destroy();
    client.logEvent('after_destroy');

    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('should keep every method callable and chainable', () => {
    const client = createClient();
    const setup = vi.fn();

    expect(client.plugin({ name: 'custom', setup })).toBe(client);
    expect(client.identify('user-1')).toBe(client);
    expect(client.start()).toBe(client);
    expect(client.logEvent('server_event')).toBeUndefined();
    expect(client.destroy()).toBeUndefined();
    expect(setup).not.toHaveBeenCalled();
  });

  test('should not carry a user identified without a window into a later record', () => {
    const client = createClient();
    client.identify('user-1');

    // A window appearing later is the only way to see what the client kept.
    vi.stubGlobal('window', {});
    client.logEvent('later_event');
    vi.advanceTimersByTime(60_000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].body).not.toContain('user-1');
  });
});

describe('every client method without a window', () => {
  const fetchMock = vi.fn();
  const posted: unknown[] = [];
  let answer = sharedAnswer();
  let channels = 0;
  let messageChannels = 0;
  let storage = storageStandIn();
  let signals: string[] = [];
  let recorded: string[] = [];

  const connector: TelemetryConnector = {
    onRecord: (record) => void recorded.push(record.name),
    onIdentityChange: (id) => void signals.push(`identity:${String(id)}`),
    onConsentChange: (state) => void signals.push(`consent:${state}`),
    onFlush: () => void signals.push('flush'),
    onShutdown: () => void signals.push('shutdown'),
  };
  const onIdentityCleared = (event: { reason: string }) => void signals.push(`cleared:${event.reason}`);

  class CountedChannel {
    constructor() {
      channels += 1;
    }
    postMessage(message: unknown) {
      posted.push(message);
    }
    addEventListener() {}
    removeEventListener() {}
    close() {}
  }

  type ServerEvents = { 'shell.opened': { a: number } };

  function collectorClient() {
    return createTelemetry<ServerEvents>({
      appName: 'test-app',
      appVersion: '1.0.0',
      namespace: 'shell',
      url: 'https://collector.example/events',
    });
  }

  function connectorClient() {
    return createTelemetry<ServerEvents>({
      appName: 'test-app',
      appVersion: '1.0.0',
      namespace: 'shell',
      connectors: [connector],
      consent: consentOptions(answer, { unsetCountsAsGranted: true }),
      onIdentityCleared,
    });
  }

  type Client = ReturnType<typeof collectorClient>;

  /** A report without the generation of its entry, which `receive` adds. */
  function report(entryId: string, name = 'billing.paid') {
    return {
      namespace: 'billing',
      mfe_entry_id: entryId,
      entries: [{ kind: 'declared', name, data: { a: 1 }, page: null, time_produced: pageTime() }],
    };
  }

  function callEveryRecordMethod(client: Client) {
    expect(client.logEvent('logged')).toBeUndefined();
    expect(client.record('shell.opened', { a: 1 })).toBeUndefined();
    expect(client.recordDialogOpened('dialog')).toBeUndefined();
    expect(client.recordDialogClosed('dialog')).toBeUndefined();
    expect(client.recordAction('save', 'primary')).toBeUndefined();
    expect(client.reportError('save_failed')).toBeUndefined();
    expect(receive(client, report('entry-1'))).toBeUndefined();
    const flow = client.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    expect(flow.start()).toBeUndefined();
    expect(flow.stepViewed('address')).toBeUndefined();
    expect(flow.validationFailed('email', 'format')).toBeUndefined();
    expect(flow.stepFailed()).toBeUndefined();
    expect(flow.stepWentBack()).toBeUndefined();
    expect(flow.stepCompleted()).toBeUndefined();
    expect(flow.complete()).toBeUndefined();
    expect(flow.start()).toBeUndefined();
    expect(flow.cancel()).toBeUndefined();
  }

  function expectNothingHappened(client: Client) {
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(answer.reads).toEqual([]);
    expect(answer.writes).toEqual([]);
    expect(currentWebLocks()!.log).toEqual([]);
    expect(storage.calls).toEqual([]);
    expect(channels).toBe(0);
    expect(messageChannels).toBe(0);
    expect(signals).toEqual([]);
    expect(recorded).toEqual([]);
    expect(client.getRecords()).toEqual([]);
  }

  /** A window appearing later is the only way to see what the client kept. */
  function openWindow() {
    const page = new Window({ url: 'https://app.example/' });
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', page.document);
    vi.stubGlobal('navigator', page.navigator);
    // Without the Web Locks API the consent gate of a client with a connector is locked to denied.
    Object.defineProperty(page.navigator, 'locks', { value: currentWebLocks()!.locks });
  }

  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue({ ok: true });
    answer = sharedAnswer({ state: 'granted' });
    posted.length = 0;
    channels = 0;
    messageChannels = 0;
    storage = storageStandIn();
    signals = [];
    recorded = [];
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('localStorage', storage.storage);
    vi.stubGlobal('BroadcastChannel', CountedChannel);
    const StandIn = currentMessageChannel()!.MessageChannel;
    vi.stubGlobal(
      'MessageChannel',
      class extends StandIn {
        constructor() {
          super();
          messageChannels += 1;
        }
      },
    );
    vi.useFakeTimers();
    // The development build prints each record it shows.
    vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  test.each([
    ['the collector', collectorClient],
    ['a connector', connectorClient],
  ])('should record, hold, store, announce and send nothing in a client with %s', (_case, create) => {
    const client = create();
    const context = client.reportContext();
    expect(context).toEqual({ generation: expect.any(Number), page: null });

    callEveryRecordMethod(client);
    expect(client.start()).toBe(client);
    expect(client.identify('user-1')).toBe(client);
    expect(client.setConsent('denied')).toBeUndefined();
    expect(client.setConsent('granted')).toBeUndefined();
    expect(client.resetIdentity()).toBeUndefined();
    callEveryRecordMethod(client);
    expectNothingHappened(client);

    expect(client.destroy()).toBeUndefined();
    expect(client.destroy()).toBeUndefined();
    callEveryRecordMethod(client);
    client.setConsent('granted');
    client.resetIdentity();
    expectNothingHappened(client);
    expect(client.acceptsReports()).toBe(true);
    // The same generation: no reset and no denial was applied.
    expect(client.reportContext()).toEqual(context);
  });

  test.each([
    ['identify', (client: Client) => void client.identify('user-1')],
    ['resetIdentity', (client: Client) => client.resetIdentity()],
    ['setConsent', (client: Client) => client.setConsent('denied')],
  ])('should keep nothing from %s for a later start', (_name, call) => {
    const client = connectorClient();
    call(client);

    openWindow();
    client.start();
    settle();

    expect(signals).toEqual(['consent:granted']);
    expect(answer.reads.length).toBeGreaterThan(0);
    expect(answer.writes).toEqual([]);
    expect(currentWebLocks()!.log).toEqual([]);
    expect(posted).toEqual([]);
    client.destroy();
  });

  test('should start no generation for a denial set without a window', () => {
    const client = connectorClient();
    const { generation } = client.reportContext();
    client.setConsent('denied');

    openWindow();
    client.start();
    // An entry made at or before the client's start is dropped whatever its generation.
    vi.advanceTimersByTime(5);
    // An entry of a generation before a denial is dropped.
    client.receiveReport(withProtocol(report('entry-1'), generation));

    expect(recorded).toContain('billing.paid');
    client.destroy();
  });

  test('should not call onIdentityCleared for a denial and a reset another tab stored', () => {
    const client = connectorClient();
    client.start();
    answer.store({ state: 'denied', revocation: 'other-tab', reset: 'other-tab' });

    client.identify('user-1');
    client.setConsent('granted');
    client.resetIdentity();
    callEveryRecordMethod(client);
    client.destroy();
    expectNothingHappened(client);

    // The callback is wired: the same client configuration calls it in a window.
    openWindow();
    answer.store({ state: 'granted', revocation: '', reset: '' });
    const opened = connectorClient();
    opened.start();
    settle();
    answer.store({ state: 'denied', revocation: 'other-tab', reset: '' });
    vi.advanceTimersByTime(1_000);
    expect(signals).toContain('cleared:consent-revoked');
    opened.destroy();
  });

  test('should not use the error allowance', () => {
    const client = collectorClient();
    for (let i = 0; i < 10; i += 1) {
      client.reportError('save_failed');
    }

    openWindow();
    client.reportError('save_failed');

    expect(client.getRecords().map((record) => record.name)).toEqual(['frontx.error_occurred']);
  });

  test('should not claim a namespace for a report', () => {
    const client = collectorClient();
    receive(client, report('entry-1'));

    openWindow();
    receive(client, report('entry-2'));

    expect(client.getRecords().map((record) => record.name)).toEqual(['billing.paid']);
  });

  test('should run the reporter, whose reports the client drops', () => {
    type BillingEvents = { 'billing.paid': { a: number } };
    const client = connectorClient();
    const send = vi.fn((payload: unknown) => client.receiveReport(payload));
    let answer: (value: boolean) => void = () => {};
    const reporter = createTelemetryReporter<BillingEvents>({
      namespace: 'billing',
      entryId: 'entry-1',
      send,
      acceptsReportsSource: (listener) => {
        answer = listener;
      },
      reportContext: () => client.reportContext(),
    });

    reporter.record('billing.paid', { a: 1 });
    reporter.reportError('save_failed');
    reporter.flush();
    expect(vi.getTimerCount()).toBe(0);
    expect(send).not.toHaveBeenCalled();

    answer(true);
    expect(send).toHaveBeenCalledTimes(1);
    reporter.dispose();
    expectNothingHappened(client);
  });
});
