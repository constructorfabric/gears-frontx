// Verifies cpt-frontx-telemetry-dod-flow-events-reporter-tracker (runtime half),
// cpt-frontx-telemetry-dod-flow-events-guards with each sink, and the reporter half of
// cpt-frontx-telemetry-dod-flow-events-no-abandonment.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import type { TelemetryFlowDeclaration, TelemetryFlowTracker } from '../flow/tracker';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryReportPayload } from '../reporting/payload';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { generationZero } from './helpers/report';

const consoleMethods = ['log', 'info', 'warn', 'error', 'debug', 'trace', 'groupCollapsed', 'groupEnd'] as const;
const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Flow = { name: string; data: Record<string, unknown> };

function reporterSetup() {
  const sent: TelemetryReportPayload[] = [];
  let listener: ((answer: boolean) => void) | undefined;
  const reporter = createTelemetryReporter({
    namespace: 'billing',
    entryId: 'billing-mfe',
    send: (payload) => void sent.push(payload),
    acceptsReportsSource: (l) => {
      listener = l;
    },
    reportContext: generationZero,
  });
  onTestFinished(() => reporter.dispose());
  const flows = (): Flow[] => {
    reporter.flush();
    return sent
      .flatMap((payload) => payload.entries)
      .map((entry) => {
        expect(entry.kind).toBe('package');
        return { name: entry.name, data: entry.data as Record<string, unknown> };
      });
  };
  return { reporter, sent, flows, answer: (value: boolean) => listener?.(value) };
}

function clientSetup() {
  const records: TelemetryRecord[] = [];
  const connector: TelemetryConnector = { onRecord: (record) => void records.push(record) };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      url: 'https://collector.test/events',
      consent: consentOptions(sharedAnswer(), { unsetCountsAsGranted: true }),
      connectors: [connector],
      verbose: true,
    } as never,
    'production',
  ).start();
  onTestFinished(() => telemetry.destroy());
  const flows = (): Flow[] =>
    records
      .filter((r) => r.name.startsWith('frontx.flow_'))
      .map((r) => ({ name: r.name, data: r.data as Record<string, unknown> }));
  return { telemetry, flows };
}

type Side = {
  create: (declaration: TelemetryFlowDeclaration) => TelemetryFlowTracker;
  flows: () => Flow[];
  /** Console calls since the side was set up; the reporter must make none. */
  logs: () => number;
};

const sides: Array<[string, number, () => Side]> = [
  [
    'client',
    1,
    () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { telemetry, flows } = clientSetup();
      error.mockClear();
      return { create: (d) => telemetry.createFlowTracker(d), flows, logs: () => error.mock.calls.length };
    },
  ],
  [
    'reporter',
    0,
    () => {
      const spies = consoleMethods.map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
      const { reporter, flows, answer } = reporterSetup();
      answer(true);
      return {
        create: (d) => reporter.createFlowTracker(d),
        flows,
        logs: () => spies.reduce((n, spy) => n + spy.mock.calls.length, 0),
      };
    },
  ],
];

const refusable: Array<[string, (t: TelemetryFlowTracker) => unknown]> = [
  ['stepViewed', (t) => t.stepViewed('address')],
  ['stepViewed with an undeclared step', (t) => t.stepViewed('shipping')],
  ['validationFailed', (t) => t.validationFailed('email', 'format')],
  ['stepFailed', (t) => t.stepFailed()],
  ['stepCompleted', (t) => t.stepCompleted()],
  ['stepWentBack', (t) => t.stepWentBack()],
  ['complete', (t) => t.complete()],
  ['cancel', (t) => t.cancel()],
];

const into: Array<[string, (t: TelemetryFlowTracker) => unknown]> = [
  ['before the first start', () => undefined],
  [
    'after complete',
    (t) => {
      t.start();
      t.complete();
    },
  ],
  [
    'after cancel',
    (t) => {
      t.start();
      t.cancel();
    },
  ],
];

describe.each(sides)('calls out of order, %s', (_side, logsPerRefusal, setup) => {
  describe.each(into)('%s', (_state, drive) => {
    it.each(refusable)('%s is refused', (_call, call) => {
      const side = setup();
      const tracker = side.create({ flowId: 'checkout', steps: ['address', 'payment'] });
      drive(tracker);
      const records = side.flows().length;
      const logs = side.logs();
      expect(call(tracker)).toBeUndefined();
      expect(side.flows()).toHaveLength(records);
      expect(side.logs() - logs).toBe(logsPerRefusal);
      // The state is as it was: start still opens an attempt numbered from 1.
      tracker.start();
      expect(side.flows().at(-1)).toMatchObject({ name: 'frontx.flow_started', data: { sequence_number: 1 } });
    });
  });

  it('an undeclared stepViewed during an open attempt is refused and leaves the current step', () => {
    const side = setup();
    const tracker = side.create({ flowId: 'checkout', steps: ['address', 'payment'] });
    tracker.start();
    tracker.stepViewed('payment');
    const logs = side.logs();
    tracker.stepViewed('shipping');
    expect(side.flows()).toHaveLength(2);
    expect(side.logs() - logs).toBe(logsPerRefusal);
    tracker.stepFailed();
    expect(side.flows().at(-1)).toMatchObject({
      name: 'frontx.flow_step_failed',
      data: { step_id: 'payment', step_position: 2, sequence_number: 3 },
    });
  });
});

describe('the same calls on both sides', () => {
  it('give the same names, data and sequence numbers', () => {
    const declaration = { flowId: 'checkout', steps: ['address', 'payment', 'review'] };
    const script = (t: TelemetryFlowTracker) => {
      t.stepFailed();
      t.start();
      t.stepViewed('address');
      t.validationFailed('email', 'format');
      t.validationFailed('Email', 'format');
      t.stepViewed('shipping');
      t.stepFailed();
      t.stepCompleted();
      t.stepViewed('payment');
      t.stepWentBack();
      t.stepViewed('address');
      t.stepCompleted();
      t.complete();
      t.stepFailed();
      t.start();
      t.stepViewed('review');
      t.cancel();
      t.cancel();
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const shell = clientSetup();
    script(shell.telemetry.createFlowTracker(declaration));
    const mfe = reporterSetup();
    mfe.answer(true);
    script(mfe.reporter.createFlowTracker(declaration));
    const strip = ({ name, data }: Flow) => {
      const { attempt_id: _attempt, duration_ms: _duration, ...rest } = data;
      return { name, data: rest };
    };
    const reported = mfe.flows();
    // The reporter sends the value-refused call; the client refuses it after it took its number.
    expect(reported[3]).toMatchObject({ data: { field_id: 'Email', sequence_number: 4 } });
    const shellFlows = shell.flows();
    expect(shellFlows.length).toBe(13);
    const kept = reported.filter((_, i) => i !== 3);
    // The same fields on each record, `attempt_id` and `duration_ms` included, before their values
    // are left out of the comparison.
    const keys = ({ name, data }: Flow) => ({ name, keys: Object.keys(data).sort() });
    expect(kept.map(keys)).toEqual(shellFlows.map(keys));
    expect(kept.map(strip)).toEqual(shellFlows.map(strip));
  });
});

describe('the reporter flow tracker', () => {
  it('buffers package entries and returns undefined', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const { reporter, flows, answer, sent } = reporterSetup();
    answer(true);
    const tracker = reporter.createFlowTracker({ flowId: 'invoice_create', steps: ['details', 'review'] });
    expect([tracker.start(), tracker.stepViewed('review'), tracker.complete()]).toEqual([undefined, undefined, undefined]);
    const got = flows();
    expect(sent[0].entries.map((e) => [e.kind, e.time_produced])).toEqual([
      ['package', 1_000_000],
      ['package', 1_000_000],
      ['package', 1_000_000],
    ]);
    expect(got.map((f) => [f.name, f.data.step_id, f.data.step_position, f.data.sequence_number])).toEqual([
      ['frontx.flow_started', 'details', 1, 1],
      ['frontx.flow_step_viewed', 'review', 2, 2],
      ['frontx.flow_completed', 'review', 2, 3],
    ]);
  });

  it('sends an invalid flow identity and an invalid field identity as given', () => {
    const { reporter, flows, answer } = reporterSetup();
    answer(true);
    const tracker = reporter.createFlowTracker({ flowId: 'Checkout', steps: ['Step 1'] });
    tracker.start();
    tracker.validationFailed('jane@example.com', 'Please enter a valid email');
    expect(flows().map((f) => f.data)).toEqual([
      expect.objectContaining({ flow_id: 'Checkout', step_id: 'Step 1' }),
      expect.objectContaining({ field_id: 'jane@example.com', failure_kind: 'Please enter a valid email' }),
    ]);
  });

  it('a duplicated step identity resolves to its first position', () => {
    const { reporter, flows, answer } = reporterSetup();
    answer(true);
    const tracker = reporter.createFlowTracker({ flowId: 'checkout', steps: ['a', 'b', 'a'] });
    tracker.start();
    tracker.stepViewed('b');
    tracker.stepViewed('a');
    expect(flows().map((f) => [f.data.step_position, f.data.step_count])).toEqual([
      [1, 3],
      [2, 3],
      [1, 3],
    ]);
  });

  it.each<[string, unknown]>([
    ['no declaration', undefined],
    ['an empty step list', { flowId: 'checkout', steps: [] }],
    ['a step list that is not an array', { flowId: 'checkout', steps: 'address' }],
    [
      'a declaration whose getter throws',
      {
        flowId: 'checkout',
        get steps() {
          throw new Error('getter');
        },
      },
    ],
  ])('gives an inert tracker for %s, silently', (_label, declaration) => {
    const spies = consoleMethods.map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const { reporter, flows, answer } = reporterSetup();
    answer(true);
    let tracker: TelemetryFlowTracker | undefined;
    expect(() => {
      tracker = reporter.createFlowTracker(declaration as never);
    }).not.toThrow();
    expect(tracker!.start()).toBeUndefined();
    tracker!.stepFailed();
    tracker!.complete();
    expect(flows()).toEqual([]);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('sends nothing for a call before start or an undeclared step, and prints nothing', () => {
    const spies = consoleMethods.map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const { reporter, flows, answer } = reporterSetup();
    answer(true);
    const tracker = reporter.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.stepFailed();
    tracker.complete();
    expect(flows()).toEqual([]);
    tracker.start();
    tracker.stepViewed('shipping');
    expect(flows().map((f) => f.name)).toEqual(['frontx.flow_started']);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('sends nothing after dispose or while the shell does not accept reports', () => {
    vi.useFakeTimers();
    const silent = reporterSetup();
    silent.answer(false);
    const quiet = silent.reporter.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    quiet.start();
    quiet.complete();
    silent.reporter.flush();
    vi.advanceTimersByTime(5000);
    expect(silent.sent).toEqual([]);

    const disposed = reporterSetup();
    disposed.answer(true);
    const tracker = disposed.reporter.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    disposed.reporter.dispose();
    expect(tracker.start()).toBeUndefined();
    tracker.complete();
    disposed.reporter.flush();
    vi.advanceTimersByTime(5000);
    expect(disposed.sent).toEqual([]);
  });

  it('adds no listener beyond the reporter own two', () => {
    const onWindow = vi.spyOn(window, 'addEventListener');
    const onDocument = vi.spyOn(document, 'addEventListener');
    const { reporter, answer } = reporterSetup();
    answer(true);
    const tracker = reporter.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    tracker.stepViewed('address');
    tracker.validationFailed('email', 'format');
    tracker.stepFailed();
    tracker.stepCompleted();
    tracker.stepWentBack();
    tracker.complete();
    tracker.cancel();
    expect(onWindow.mock.calls.map(([type]) => type).sort()).toEqual(['pagehide', 'visibilitychange']);
    expect(onDocument).not.toHaveBeenCalled();
  });

  it('records nothing when the page hides or is left', () => {
    const { reporter, flows, answer } = reporterSetup();
    answer(true);
    const tracker = reporter.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    tracker.stepViewed('address');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    onTestFinished(() => {
      delete (document as { visibilityState?: unknown }).visibilityState;
    });
    window.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    expect(flows().map((f) => f.name)).toEqual(['frontx.flow_started', 'frontx.flow_step_viewed']);
  });
});
