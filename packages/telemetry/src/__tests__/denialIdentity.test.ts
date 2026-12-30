// Verifies, through the client and what its connector receives, that nothing the package assigns
// joins records made before a denial or a reset to records made after it:
// cpt-frontx-telemetry-dod-identifier-storage-new-pair, cpt-frontx-telemetry-dod-flow-events-reset-ends-attempt
// and cpt-frontx-telemetry-dod-event-collection-page-reference-cleared.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryReporter } from '../reporter';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConfig } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn, storedSession } from './helpers/storageStandIn';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const built: { destroy: () => void }[] = [];
let storage: ReturnType<typeof storageStandIn>;
let channel: ReturnType<typeof channelStandIn>;
const home = window.location.pathname;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  storage = storageStandIn();
  vi.stubGlobal('localStorage', storage.storage);
  channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  for (const method of ['info', 'groupCollapsed', 'log', 'groupEnd', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    telemetry.destroy();
  }
  window.history.replaceState(null, '', home);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// What the application stored before the client starts.
const storedAnswer = (state: TelemetryConsentState) => sharedAnswer({ state });

// A client over one shared answer. After each call the consent write runs, and with it the release
// of the records that waited for it.
function client(
  options: {
    answer?: SharedAnswer;
    connector?: TelemetryConnector;
    config?: Partial<TelemetryConfig>;
    start?: boolean;
  } = {},
) {
  const answer = options.answer ?? storedAnswer('granted');
  const records: TelemetryRecord[] = [];
  const connector: TelemetryConnector = { onRecord: (record) => void records.push(record), ...options.connector };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      connectors: [connector],
      ...options.config,
      consent: consentOptions(answer, options.config?.consent),
    } as TelemetryConfig,
    'production',
  );
  built.push(telemetry);
  if (options.start !== false) {
    telemetry.start();
  }
  const consentTo = (state: TelemetryConsentState) => {
    telemetry.setConsent(state);
    settle();
  };
  const event = (name = 'probe') => {
    telemetry.logEvent(name);
    settle();
    const made = records.at(-1);
    expect(made?.name).toBe(name);
    return made as TelemetryRecord;
  };
  return { telemetry, records, answer, consentTo, event };
}

const pair = (record: TelemetryRecord) => [record.context_device_id, record.context_session_id];
const storedPair = () => [
  storage.data.get(DEVICE_KEY),
  (JSON.parse(storage.data.get(SESSION_KEY) ?? 'null') as { id: string } | null)?.id,
];

function expectNewPair(before: TelemetryRecord, after: TelemetryRecord) {
  expect(after.context_device_id).toBeTruthy();
  expect(after.context_session_id).toBeTruthy();
  expect(after.context_device_id).not.toBe(before.context_device_id);
  expect(after.context_session_id).not.toBe(before.context_session_id);
}

describe('a denial makes a new session and device identifier', () => {
  it('for the application own setConsent: records after a later grant share neither, and storage holds the new pair', () => {
    const c = client();
    c.telemetry.identify('user-a');
    const before = c.event();
    c.consentTo('denied');
    expect(storage.data.size).toBe(0);
    c.consentTo('granted');
    const after = c.event();
    expect(after.context_user_id).toBeUndefined();
    expectNewPair(before, after);
    expect(storedPair()).toEqual(pair(after));
  });

  it('records no session-start event for the new session', () => {
    const c = client();
    c.consentTo('denied');
    c.consentTo('granted');
    c.event();
    expect(c.records.filter((record) => record.name === 'session_start')).toHaveLength(1);
  });

  it('takes up no pair from before the denial that is written back to storage later', () => {
    const c = client();
    const before = c.event();
    vi.advanceTimersByTime(1000);
    const earlier = new Map(storage.data);
    expect([...earlier.keys()].sort()).toEqual([DEVICE_KEY, MARKERS_KEY, SESSION_KEY].sort());
    c.consentTo('denied');
    for (const [key, value] of earlier) {
      storage.data.set(key, value);
    }
    c.consentTo('granted');
    const after = c.event();
    expectNewPair(before, after);
    expect(storedPair()).toEqual(pair(after));
  });

  it('for a denial another tab made: the receiving tab makes its own new pair', () => {
    const answer = storedAnswer('granted');
    const a = client({ answer });
    const b = client({ answer });
    const before = b.event();
    a.consentTo('denied');
    channel.deliverAll();
    a.consentTo('granted');
    channel.deliverAll();
    expectNewPair(before, b.event());
    // Both tabs end on one stored session.
    expect(a.event().context_session_id).toBe(b.event().context_session_id);
  });

  it('for a denial from a connector handler', () => {
    const calls: { deny?: () => void } = {};
    const records: TelemetryRecord[] = [];
    const c = client({
      connector: {
        onRecord: (record) => {
          records.push(record);
          if (record.name === 'deny') calls.deny?.();
        },
      },
    });
    calls.deny = () => c.telemetry.setConsent('denied');
    c.telemetry.logEvent('deny');
    settle();
    c.consentTo('granted');
    c.telemetry.logEvent('after');
    settle();
    expectNewPair(records.at(-2)!, records.at(-1)!);
  });

  it('on a first visit denied from the start handler, the session-start event is still recorded', () => {
    const names: string[] = [];
    const holder: { deny?: () => void } = {};
    const c = client({
      answer: storedAnswer('unknown'),
      start: false,
      connector: {
        onConsentChange: (state) => {
          if (state === 'unknown') holder.deny?.();
        },
      },
    });
    holder.deny = () => c.telemetry.setConsent('denied');
    c.telemetry.plugin({
      name: 'names',
      setup: (context) => context.addHook('event', (record) => void names.push(record.name)),
    });
    c.telemetry.start();
    expect(names.filter((name) => name === 'session_start')).toHaveLength(1);
  });

  it('denied set again makes no other pair, and neither does a change between granted and unknown', () => {
    const c = client();
    const before = c.event();
    c.consentTo('unknown');
    c.consentTo('granted');
    expect(pair(c.event())).toEqual(pair(before));
    c.consentTo('denied');
    c.consentTo('denied');
    c.consentTo('granted');
    const after = c.event();
    c.consentTo('granted');
    expect(pair(c.event())).toEqual(pair(after));
  });
});

describe('a denial ends the open flow attempt', () => {
  const flow = { flowId: 'checkout', steps: ['address', 'payment'] };
  const flows = (records: TelemetryRecord[]) => records.filter((record) => record.name.startsWith('frontx.flow_'));
  const attempt = (record: TelemetryRecord) => (record.data as { attempt_id: string }).attempt_id;

  it('own setConsent: no further record for it, and the next start opens another attempt', () => {
    const c = client();
    const tracker = c.telemetry.createFlowTracker(flow);
    tracker.start();
    c.consentTo('denied');
    c.consentTo('granted');
    tracker.stepViewed('payment');
    tracker.complete();
    tracker.cancel();
    expect(flows(c.records).map((record) => record.name)).toEqual(['frontx.flow_started']);
    tracker.start();
    tracker.complete();
    const got = flows(c.records);
    expect(got).toHaveLength(3);
    expect(attempt(got[1])).not.toBe(attempt(got[0]));
  });

  it.each([
    ['a denial and a grant', (c: ReturnType<typeof client>) => (c.consentTo('denied'), c.consentTo('granted'))],
    ['a reset', (c: ReturnType<typeof client>) => (c.telemetry.resetIdentity(), settle())],
  ])('in a microfrontend, after %s in the shell: no further record, and another attempt at the next start', (_, change) => {
    const c = client();
    const reporter = createTelemetryReporter<{ 'billing.opened': { id: number } }>({
      namespace: 'billing',
      entryId: 'billing-entry',
      send: (payload) => c.telemetry.receiveReport(payload),
      acceptsReportsSource: (listener) => void listener(true),
      reportContext: () => c.telemetry.reportContext(),
    });
    const handOver = () => {
      reporter.flush();
      settle();
    };
    vi.advanceTimersByTime(1);
    const tracker = reporter.createFlowTracker(flow);
    tracker.start();
    handOver();
    // Made before the change and not handed over yet: it never reaches the connector.
    tracker.stepViewed('address');
    vi.advanceTimersByTime(10);
    change(c);
    vi.advanceTimersByTime(10);
    tracker.stepCompleted();
    tracker.complete();
    handOver();
    expect(flows(c.records).map((record) => record.name)).toEqual(['frontx.flow_started']);
    tracker.start();
    tracker.complete();
    handOver();
    const got = flows(c.records);
    expect(got.map((record) => record.name)).toEqual(['frontx.flow_started', 'frontx.flow_started', 'frontx.flow_completed']);
    expect(attempt(got[1])).not.toBe(attempt(got[0]));
  });

  it('a denial another tab made', () => {
    const answer = storedAnswer('granted');
    const a = client({ answer });
    const b = client({ answer });
    const tracker = b.telemetry.createFlowTracker(flow);
    tracker.start();
    a.consentTo('denied');
    channel.deliverAll();
    a.consentTo('granted');
    channel.deliverAll();
    tracker.complete();
    expect(flows(b.records).map((record) => record.name)).toEqual(['frontx.flow_started']);
  });

  // The state read at start is the client's starting point and no denial it applies. No record of an
  // attempt opened before start reached a connector, so what follows joins nothing to a denial.
  it('denied read at start: an attempt opened before start goes on, and none of it was delivered before', () => {
    const c = client({ answer: storedAnswer('denied'), start: false });
    const tracker = c.telemetry.createFlowTracker(flow);
    tracker.start();
    c.telemetry.start();
    tracker.stepViewed('address');
    expect(c.records).toEqual([]);
    c.consentTo('granted');
    tracker.complete();
    settle();
    expect(flows(c.records).map((record) => record.name)).toEqual(['frontx.flow_completed']);
  });

  it('a locked client delivers nothing of an attempt, before start or after', () => {
    const c = client({ start: false, config: { consent: { consentSource: undefined } } as never });
    const tracker = c.telemetry.createFlowTracker(flow);
    tracker.start();
    c.telemetry.start();
    c.consentTo('granted');
    tracker.complete();
    settle();
    expect(c.records).toEqual([]);
  });

  it('a change to unknown and back keeps the attempt', () => {
    const c = client();
    const tracker = c.telemetry.createFlowTracker(flow);
    tracker.start();
    c.consentTo('unknown');
    c.consentTo('granted');
    tracker.complete();
    expect(flows(c.records).map((record) => record.name)).toEqual(['frontx.flow_started', 'frontx.flow_completed']);
  });

  it('a client without application connectors: consent does not govern it, so the attempt goes on', () => {
    const names: string[] = [];
    const c = client({ start: false, config: { connectors: [] } });
    c.telemetry.plugin({
      name: 'names',
      setup: (context) => context.addHook('event', (record) => void names.push(record.name)),
    });
    c.telemetry.start();
    const tracker = c.telemetry.createFlowTracker(flow);
    tracker.start();
    c.telemetry.setConsent('denied');
    tracker.complete();
    expect(names).toContain('frontx.flow_completed');
  });
});

describe('the page view a record names', () => {
  const visit = (path: string) => window.history.pushState(null, '', path);

  it('is the current page view until a denial, and none after it until the next page view', () => {
    const c = client();
    visit('/a');
    const view = c.records.at(-1)!;
    expect(view.name).toBe('page_view');
    expect(c.event().caused_by_id).toBe(view.id);
    c.consentTo('denied');
    c.consentTo('granted');
    expect(c.event().caused_by_id).toBeUndefined();
    visit('/b');
    expect(c.event().caused_by_id).toBe(c.records.at(-2)!.id);
  });

  it('is none after resetIdentity until the next page view', () => {
    const c = client();
    visit('/a');
    expect(c.event().caused_by_id).toBeDefined();
    c.telemetry.resetIdentity();
    settle();
    c.telemetry.identify('user-b');
    expect(c.event().caused_by_id).toBeUndefined();
    visit('/b');
    expect(c.event().caused_by_id).toBeDefined();
  });

  it('is none after identify with a different user, which also gets another pair', () => {
    const c = client();
    c.telemetry.identify('user-a');
    visit('/a');
    const before = c.event();
    expect(before.caused_by_id).toBeDefined();
    c.telemetry.identify('user-b');
    settle();
    const after = c.event();
    expect(after.context_user_id).toBe('user-b');
    expect(after.caused_by_id).toBeUndefined();
    expectNewPair(before, after);
  });

  it('is none after a reset another tab reports', () => {
    const answer = storedAnswer('granted');
    const a = client({ answer });
    const b = client({ answer, config: { navigationCapture: true } });
    visit('/a');
    expect(b.event().caused_by_id).toBeDefined();
    a.telemetry.resetIdentity();
    settle();
    channel.deliverAll();
    expect(b.event().caused_by_id).toBeUndefined();
  });

  it('is none when a connector resets the user while it receives that page view', () => {
    const records: TelemetryRecord[] = [];
    const holder: { reset?: () => void } = {};
    const c = client({
      connector: {
        onRecord: (record) => {
          records.push(record);
          if (record.name === 'page_view') holder.reset?.();
        },
      },
    });
    holder.reset = () => c.telemetry.resetIdentity();
    visit('/a');
    c.telemetry.logEvent('after');
    settle();
    expect(records.at(-1)?.name).toBe('after');
    expect(records.at(-1)?.caused_by_id).toBeUndefined();
  });
});

describe('a reset before start whose start stops early', () => {
  const seeded = () => {
    storage.data.set(DEVICE_KEY, 'old-device');
    storage.data.set(SESSION_KEY, storedSession('old-session', T0 - 1000));
  };
  const nextLoad = () => {
    for (const telemetry of built.splice(0)) {
      telemetry.destroy();
    }
    const next = client();
    return pair(next.event());
  };

  it('a plugin setup that throws leaves no session from before the reset', () => {
    seeded();
    const c = client({ start: false });
    c.telemetry.plugin({
      name: 'broken',
      setup: () => {
        throw new Error('setup failed');
      },
    });
    c.telemetry.resetIdentity();
    expect(() => c.telemetry.start()).toThrow('setup failed');
    expect(storedPair()).not.toContain('old-device');
    expect(storedPair()).not.toContain('old-session');
    const next = nextLoad();
    expect(next).not.toContain('old-device');
    expect(next).not.toContain('old-session');
  });

  it('a connector that destroys the client in its consent handler', () => {
    seeded();
    const holder: { destroy?: () => void } = {};
    const c = client({ start: false, connector: { onConsentChange: () => holder.destroy?.() } });
    holder.destroy = () => c.telemetry.destroy();
    c.telemetry.resetIdentity();
    c.telemetry.start();
    expect(storedPair()).not.toContain('old-device');
    expect(storedPair()).not.toContain('old-session');
  });

  it('a consent source that destroys the client', () => {
    seeded();
    const holder: { destroy?: () => void } = {};
    const c = client({
      start: false,
      config: { consent: { consentSource: () => (holder.destroy?.(), { state: 'granted', revocation: '', reset: '' }) } } as never,
    });
    holder.destroy = () => c.telemetry.destroy();
    c.telemetry.resetIdentity();
    c.telemetry.start();
    expect(storage.data.size).toBe(0);
  });
});
