// Verifies cpt-frontx-telemetry-dod-flow-events-client-factory, -declaration, -records, -attempt,
// -timing, -validation and -record-path, and the client half of -no-abandonment.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector } from '../connectors/types';
import { createFlowTracker, type TelemetryFlowTracker } from '../flow/tracker';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConsentOptions } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import * as gaps from './helpers/gapClient';
import { settle } from './helpers/settle';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function quietConsole() {
  return {
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    log: vi.spyOn(console, 'log').mockImplementation(() => {}),
    info: vi.spyOn(console, 'info').mockImplementation(() => {}),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    group: vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {}),
    groupEnd: vi.spyOn(console, 'groupEnd').mockImplementation(() => {}),
  };
}

type Options = {
  buildKind?: BuildKind;
  collectorOnly?: boolean;
  verbose?: boolean;
  consent?: TelemetryConsentOptions;
  connector?: Partial<TelemetryConnector>;
  start?: boolean;
};

// A client with the test connector, consent granted unless stated, destroyed after the test.
function client(options: Options = {}) {
  const records: TelemetryRecord[] = [];
  const connector: TelemetryConnector = {
    onRecord: (record) => void records.push(record),
    ...options.connector,
  };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      url: 'https://collector.test/events',
      consent: options.consent ?? consentOptions(sharedAnswer(), { unsetCountsAsGranted: true }),
      connectors: options.collectorOnly ? [] : [connector],
      verbose: options.verbose,
    } as never,
    options.buildKind ?? 'production',
  );
  if (options.start !== false) {
    telemetry.start();
  }
  onTestFinished(() => {
    try {
      telemetry.destroy();
    } catch {
      // A test may destroy with a throwing hook itself.
    }
  });
  return { telemetry, records };
}

const flows = (records: TelemetryRecord[]) => records.filter((r) => r.name.startsWith('frontx.flow_'));
const data = (record: TelemetryRecord) => record.data as Record<string, unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function postedNames(): string[] {
  const bodies = fetchMock.mock.calls.map(([, init]) => String((init as RequestInit).body));
  return bodies.flatMap((body) => [...body.matchAll(/"name":"([^"]+)"/g)].map((m) => m[1]));
}

// Every operation once, in an order that passes through each state.
const allCalls = (tracker: TelemetryFlowTracker): Array<() => unknown> => [
  () => tracker.stepFailed(),
  () => tracker.start(),
  () => tracker.stepViewed('payment'),
  () => tracker.stepViewed('shipping'),
  () => tracker.validationFailed('email', 'format'),
  () => tracker.validationFailed('Email', 'format'),
  () => tracker.stepFailed(),
  () => tracker.stepCompleted(),
  () => tracker.stepWentBack(),
  () => tracker.complete(),
  () => tracker.cancel(),
  () => tracker.stepViewed('address'),
  () => tracker.start(),
  () => tracker.cancel(),
  () => tracker.complete(),
];

describe.each<BuildKind>(['production', 'development'])('the client tracker factory (%s build)', (buildKind) => {
  it('every call in every state returns undefined and never throws, with a throwing hook', () => {
    quietConsole();
    const { telemetry, records } = client({ buildKind, start: false });
    telemetry.plugin({
      name: 'throws',
      setup: (ctx) =>
        ctx.addHook('event', (record) => {
          // Only this feature's records: the shipped start records rethrow a hook's error.
          if (record.name.startsWith('frontx.')) throw new Error('hook failure');
        }),
    });
    telemetry.start();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    for (const call of allCalls(tracker)) {
      let result: unknown = 'unset';
      expect(() => {
        result = call();
      }).not.toThrow();
      expect(result).toBeUndefined();
    }
    expect(flows(records).length).toBeGreaterThan(0);
  });

  it('createFlowTracker never throws, also for a declaration whose getter throws', () => {
    quietConsole();
    const { telemetry, records } = client({ buildKind });
    const throwing = {
      get flowId(): string {
        throw new Error('getter');
      },
      steps: ['a'],
    };
    let tracker: TelemetryFlowTracker | undefined;
    expect(() => {
      tracker = telemetry.createFlowTracker(throwing);
    }).not.toThrow();
    for (const call of allCalls(tracker!)) expect(call()).toBeUndefined();
    expect(flows(records)).toEqual([]);
  });
});

describe('a failing attempt identity', () => {
  it('leaves the open attempt as it was', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    tracker.start();
    tracker.stepViewed('payment');
    // Once only: the record path makes each record's identity with the same generator.
    vi.spyOn(crypto, 'randomUUID').mockImplementationOnce(() => {
      throw new Error('no randomness');
    });
    expect(tracker.start()).toBeUndefined();
    expect(tracker.stepFailed()).toBeUndefined();
    const got = flows(records);
    expect(got.map((r) => r.name)).toEqual(['frontx.flow_started', 'frontx.flow_step_viewed', 'frontx.flow_step_failed']);
    expect(data(got[2]).attempt_id).toBe(data(got[0]).attempt_id);
    expect(data(got[2]).sequence_number).toBe(3);
    expect(data(got[2]).step_id).toBe('payment');
  });
});

describe('declarations', () => {
  it.each([1, 50])('a declaration of %i steps records', (count) => {
    quietConsole();
    const { telemetry, records } = client();
    const steps = Array.from({ length: count }, (_, i) => `step_${i}`);
    const tracker = telemetry.createFlowTracker({ flowId: 'wizard', steps });
    tracker.start();
    tracker.stepViewed(steps[count - 1]);
    expect(flows(records).map((r) => [data(r).step_position, data(r).step_count])).toEqual([
      [1, count],
      [count, count],
    ]);
  });

  it.each<[string, unknown, string[]]>([
    ['no declaration', undefined, []],
    ["a flowId of 'Checkout'", { flowId: 'Checkout', steps: ['address'] }, ['Checkout']],
    ['an empty step list', { flowId: 'checkout', steps: [] }, []],
    ['51 steps', { flowId: 'checkout', steps: Array.from({ length: 51 }, (_, i) => `s${i}`) }, []],
    ["a step identity of 'Step 1'", { flowId: 'checkout', steps: ['address', 'Step 1'] }, ['Step 1']],
    ['a step identity that is a number', { flowId: 'checkout', steps: ['address', 4242] }, ['4242']],
    ["'address' twice", { flowId: 'checkout', steps: ['address', 'payment', 'address'] }, ['address']],
  ])('refuses %s with one log naming no value, and records nothing', (_label, declaration, values) => {
    const spies = quietConsole();
    const { telemetry, records } = client({ verbose: true });
    spies.error.mockClear();
    const tracker = telemetry.createFlowTracker(declaration as never);
    expect(spies.error).toHaveBeenCalledTimes(1);
    const text = spies.error.mock.calls[0].map((arg) => String(arg)).join(' ');
    for (const value of values) expect(text).not.toContain(value);
    tracker.start();
    tracker.stepViewed('address');
    tracker.validationFailed('email', 'format');
    tracker.stepFailed();
    tracker.stepCompleted();
    tracker.stepWentBack();
    tracker.complete();
    tracker.cancel();
    expect(flows(records)).toEqual([]);
    expect(spies.error).toHaveBeenCalledTimes(1);
  });

  it("copies the steps, so a later change to the caller's array does not change positions", () => {
    quietConsole();
    const { telemetry, records } = client();
    const steps = ['address', 'payment'];
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps });
    steps.reverse();
    steps.push('review');
    tracker.start();
    tracker.stepViewed('payment');
    tracker.stepViewed('review');
    expect(flows(records).map((r) => [data(r).step_id, data(r).step_position, data(r).step_count])).toEqual([
      ['address', 1, 2],
      ['payment', 2, 2],
    ]);
  });

  it('reads the step list once', () => {
    quietConsole();
    const { telemetry, records } = client();
    let reads = 0;
    const declaration = {
      flowId: 'checkout',
      get steps() {
        reads += 1;
        return reads === 1 ? ['address', 'payment'] : ['other', 'Not Valid', 'x'];
      },
    };
    const tracker = telemetry.createFlowTracker(declaration);
    tracker.start();
    tracker.stepViewed('payment');
    expect(flows(records).map((r) => [data(r).step_id, data(r).step_position, data(r).step_count])).toEqual([
      ['address', 1, 2],
      ['payment', 2, 2],
    ]);
    expect(reads).toBe(1);
  });

  it('reads the length of the step list once, and copies that many steps', () => {
    quietConsole();
    const { telemetry, records } = client();
    const target = Array.from({ length: 60 }, (_, i) => `s${i}`);
    let lengthReads = 0;
    // An array to Array.isArray whose length is 3 on the first read and 60 after.
    const steps = new Proxy(target, {
      get(array, key, receiver) {
        if (key === 'length') {
          lengthReads += 1;
          return lengthReads === 1 ? 3 : array.length;
        }
        return Reflect.get(array, key, receiver) as unknown;
      },
    });
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps });
    tracker.start();
    tracker.stepViewed('s2');
    tracker.stepViewed('s3');
    expect(flows(records).map((r) => [data(r).step_id, data(r).step_position, data(r).step_count])).toEqual([
      ['s0', 1, 3],
      ['s2', 3, 3],
    ]);
    expect(lengthReads).toBe(1);
  });
});

describe('the clock', () => {
  it('a call refused for its state reads no clock, so a missing clock logs the refusal', () => {
    const spies = quietConsole();
    const { telemetry, records } = client({ verbose: true });
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    spies.error.mockClear();
    const now = vi.spyOn(performance, 'now').mockImplementation(() => {
      throw new Error('no clock');
    });
    tracker.stepFailed();
    expect(now).not.toHaveBeenCalled();
    expect(spies.error).toHaveBeenCalledTimes(1);
    expect(String(spies.error.mock.calls[0][0])).toContain('stepFailed on a flow tracker refused');
    expect(flows(records)).toEqual([]);
  });
});

describe('the eight events and their fields', () => {
  it('each call records its name with exactly its fields', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['a', 'b', 'c'] });
    tracker.start();
    tracker.stepViewed('b');
    tracker.validationFailed('email', 'format');
    tracker.stepFailed();
    tracker.stepCompleted();
    tracker.stepWentBack();
    tracker.complete();
    tracker.start();
    tracker.cancel();
    const got = flows(records);
    const first = data(got[0]).attempt_id as string;
    const second = data(got[7]).attempt_id as string;
    const common = (step: string, position: number, sequence: number, attempt = first) => ({
      flow_id: 'checkout',
      step_id: step,
      step_position: position,
      step_count: 3,
      attempt_id: attempt,
      sequence_number: sequence,
    });
    expect(got.map((r) => [r.name, r.data])).toEqual([
      ['frontx.flow_started', common('a', 1, 1)],
      ['frontx.flow_step_viewed', common('b', 2, 2)],
      ['frontx.flow_step_validation_failed', { ...common('b', 2, 3), field_id: 'email', failure_kind: 'format' }],
      ['frontx.flow_step_failed', common('b', 2, 4)],
      ['frontx.flow_step_completed', { ...common('b', 2, 5), duration_ms: expect.any(Number) }],
      ['frontx.flow_step_went_back', common('b', 2, 6)],
      ['frontx.flow_completed', { ...common('b', 2, 7), duration_ms: expect.any(Number) }],
      ['frontx.flow_started', common('a', 1, 1, second)],
      ['frontx.flow_discarded', common('a', 1, 2, second)],
    ]);
    for (const record of got) {
      const extra =
        record.name === 'frontx.flow_step_completed' || record.name === 'frontx.flow_completed'
          ? ['duration_ms']
          : record.name === 'frontx.flow_step_validation_failed'
            ? ['field_id', 'failure_kind']
            : [];
      expect(Object.keys(data(record)).sort()).toEqual(
        ['attempt_id', 'flow_id', 'sequence_number', 'step_count', 'step_id', 'step_position', ...extra].sort(),
      );
    }
  });

  it('without stepViewed, step events name the first step', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['a', 'b'] });
    tracker.start();
    tracker.stepFailed();
    expect(flows(records).map((r) => [data(r).step_id, data(r).step_position])).toEqual([
      ['a', 1],
      ['a', 1],
    ]);
  });

  it('stepWentBack does not move the current step', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['a', 'b', 'c'] });
    tracker.start();
    tracker.stepViewed('b');
    tracker.stepWentBack();
    tracker.stepFailed();
    expect(flows(records).slice(-2).map((r) => data(r).step_id)).toEqual(['b', 'b']);
    tracker.stepViewed('a');
    expect([data(flows(records).at(-1)!).step_id, data(flows(records).at(-1)!).step_position]).toEqual(['a', 1]);
  });
});

describe('attempts and sequence numbers', () => {
  const run = (close: 'complete' | 'cancel') => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    tracker.start();
    tracker.stepViewed('address');
    tracker.validationFailed('email', 'format');
    tracker.stepFailed();
    tracker.stepCompleted();
    tracker.stepWentBack();
    tracker[close]();
    return flows(records);
  };

  it('the finishing branch: seven records numbered 1 to 7 with one attempt identity', () => {
    const got = run('complete');
    expect(got.map((r) => r.name)).toEqual([
      'frontx.flow_started',
      'frontx.flow_step_viewed',
      'frontx.flow_step_validation_failed',
      'frontx.flow_step_failed',
      'frontx.flow_step_completed',
      'frontx.flow_step_went_back',
      'frontx.flow_completed',
    ]);
    expect(got.map((r) => data(r).sequence_number)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const ids = new Set(got.map((r) => data(r).attempt_id));
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(UUID);
  });

  it('the cancel branch ends with flow discarded', () => {
    const got = run('cancel');
    expect(got).toHaveLength(7);
    expect(got[6].name).toBe('frontx.flow_discarded');
    expect(data(got[6]).sequence_number).toBe(7);
  });

  it('a start during an open attempt opens another, numbered from 1, with nothing between', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    tracker.start();
    const got = flows(records);
    expect(got.map((r) => [r.name, data(r).sequence_number])).toEqual([
      ['frontx.flow_started', 1],
      ['frontx.flow_started', 1],
    ]);
    expect(data(got[0]).attempt_id).not.toBe(data(got[1]).attempt_id);
  });

  // cpt-frontx-telemetry-dod-flow-events-reset-ends-attempt: a reset, an applied denial and a
  // missed denial the consent check applies each start a new generation, which ends the attempt.
  it.each<[string, (telemetry: ReturnType<typeof client>['telemetry'], answer: ReturnType<typeof sharedAnswer>) => void]>([
    ['resetIdentity()', (telemetry) => telemetry.resetIdentity()],
    [
      'setConsent(denied) then setConsent(granted)',
      (telemetry) => {
        telemetry.setConsent('denied');
        telemetry.setConsent('granted');
      },
    ],
    [
      'a missed denial the consent check applies, then a grant',
      (telemetry, answer) => {
        answer.store({ ...answer.stored(), revocation: 'r1' });
        window.dispatchEvent(new Event('pageshow'));
        telemetry.setConsent('granted');
      },
    ],
  ])('%s ends the open attempt with no record: later calls are refused and logged until the next start', (_name, change) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    quietConsole();
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const { telemetry, records } = client({ consent: consentOptions(answer), verbose: true });
    settle();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    tracker.start();
    tracker.stepCompleted();
    change(telemetry, answer);
    const refusedBefore = error.mock.calls.filter((call) => String(call[0]).includes('refused')).length;
    tracker.stepViewed('payment');
    tracker.validationFailed('email', 'format');
    tracker.stepFailed();
    tracker.stepCompleted();
    tracker.stepWentBack();
    tracker.complete();
    tracker.cancel();
    const refused = error.mock.calls.filter((call) => String(call[0]).includes('refused')).length - refusedBefore;
    expect(refused).toBe(7);
    settle();
    expect(flows(records).map((r) => r.name)).toEqual(['frontx.flow_started', 'frontx.flow_step_completed']);
    tracker.start();
    tracker.complete();
    // The records wait for the consent write of the change.
    settle();
    const got = flows(records);
    expect(got.slice(2).map((r) => [r.name, data(r).sequence_number])).toEqual([
      ['frontx.flow_started', 1],
      ['frontx.flow_completed', 2],
    ]);
    expect(data(got[2]).attempt_id).not.toBe(data(got[0]).attempt_id);
    expect(data(got[3]).attempt_id).toBe(data(got[2]).attempt_id);
  });

  // The limit beside `start` during a dispatch: the reset a handler asked for waits in the gate's
  // queue, so a start after it in the same handler takes the earlier generation and is ended.
  it('a start a handler calls after resetIdentity() in the same handler is ended when the queued reset runs', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    quietConsole();
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const ref: { tracker?: TelemetryFlowTracker; telemetry?: ReturnType<typeof client>['telemetry'] } = {};
    const { telemetry, records } = client({
      consent: consentOptions(answer),
      verbose: true,
      connector: {
        onRecord: (record) => {
          records.push(record);
          if (record.name === 'p1') {
            ref.telemetry?.resetIdentity();
            ref.tracker?.start();
          }
        },
      },
    });
    ref.telemetry = telemetry;
    settle();
    ref.tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    telemetry.logEvent('p1');
    const refusedBefore = error.mock.calls.filter((call) => String(call[0]).includes('refused')).length;
    ref.tracker.stepViewed('payment');
    ref.tracker.complete();
    settle();
    expect(error.mock.calls.filter((call) => String(call[0]).includes('refused')).length - refusedBefore).toBe(2);
    expect(flows(records)).toEqual([]);
    ref.tracker.start();
    settle();
    expect(flows(records).map((r) => [r.name, data(r).sequence_number])).toEqual([['frontx.flow_started', 1]]);
  });

  it('a grant and a change to unknown leave an open attempt open', () => {
    quietConsole();
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const { telemetry, records } = client({ consent: consentOptions(answer) });
    settle();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    telemetry.setConsent('unknown');
    tracker.stepCompleted();
    telemetry.setConsent('granted');
    tracker.complete();
    settle();
    const got = flows(records);
    expect(got.map((r) => [r.name, data(r).sequence_number])).toEqual([
      ['frontx.flow_started', 1],
      ['frontx.flow_step_completed', 2],
      ['frontx.flow_completed', 3],
    ]);
    expect(new Set(got.map((r) => data(r).attempt_id)).size).toBe(1);
  });

  // Consent does not govern the collector, so a denial there starts no generation.
  it('a denial in a client without application connectors leaves the open attempt open', () => {
    quietConsole();
    const { telemetry } = client({ collectorOnly: true });
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    tracker.start();
    telemetry.setConsent('denied');
    tracker.stepViewed('payment');
    telemetry.destroy();
    expect(postedNames().filter((n) => n.startsWith('frontx.flow_'))).toEqual([
      'frontx.flow_started',
      'frontx.flow_step_viewed',
    ]);
  });

  it('a reset in a client without application connectors ends the open attempt', () => {
    quietConsole();
    const { telemetry } = client({ collectorOnly: true });
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    telemetry.resetIdentity();
    tracker.stepCompleted();
    tracker.complete();
    telemetry.destroy();
    expect(postedNames().filter((n) => n.startsWith('frontx.flow_'))).toEqual(['frontx.flow_started']);
  });

  it('an identity reset ends the open attempt of every tracker of the client, and a refused call is logged once', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { telemetry, records } = client({ verbose: true });
    const first = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    const second = telemetry.createFlowTracker({ flowId: 'signup', steps: ['email'] });
    first.start();
    second.start();
    telemetry.resetIdentity();
    const before = error.mock.calls.length;
    first.stepCompleted();
    second.stepCompleted();
    expect(error.mock.calls.length - before).toBe(2);
    expect(flows(records).map((r) => r.name)).toEqual(['frontx.flow_started', 'frontx.flow_started']);
  });

  it('an identity reset with no open attempt changes nothing, and an attempt opened after it runs as usual', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    telemetry.resetIdentity();
    tracker.start();
    tracker.stepCompleted();
    tracker.complete();
    settle();
    expect(flows(records).map((r) => data(r).sequence_number)).toEqual([1, 2, 3]);
  });

  it('calls refused for their state or an undeclared step take no number', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    tracker.stepFailed();
    tracker.complete();
    tracker.start();
    tracker.stepViewed('shipping');
    tracker.stepFailed();
    tracker.stepViewed('nowhere');
    tracker.complete();
    tracker.stepFailed();
    tracker.cancel();
    expect(flows(records).map((r) => data(r).sequence_number)).toEqual([1, 2, 3]);
  });

  it('a validationFailed refused for its values takes a number', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    tracker.validationFailed('Email', 'format');
    tracker.stepFailed();
    expect(flows(records).map((r) => data(r).sequence_number)).toEqual([1, 3]);
  });

  it('a record the record path drops inside a connector handler keeps its number', () => {
    quietConsole();
    const holder: { tracker?: TelemetryFlowTracker } = {};
    const { telemetry, records } = client({
      connector: {
        onRecord: (record) => {
          records.push(record);
          if (record.name === 'trigger') holder.tracker!.stepFailed();
        },
      },
    });
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    holder.tracker = tracker;
    tracker.start();
    telemetry.logEvent('trigger');
    tracker.stepCompleted();
    expect(flows(records).map((r) => [r.name, data(r).sequence_number])).toEqual([
      ['frontx.flow_started', 1],
      ['frontx.flow_step_completed', 3],
    ]);
  });

  it('two trackers of one client each number their own records', () => {
    quietConsole();
    const { telemetry, records } = client();
    const one = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    const two = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    one.start();
    two.start();
    one.stepFailed();
    two.stepFailed();
    const got = flows(records);
    expect(got.map((r) => data(r).sequence_number)).toEqual([1, 1, 2, 2]);
    expect(data(got[0]).attempt_id).toBe(data(got[2]).attempt_id);
    expect(data(got[1]).attempt_id).toBe(data(got[3]).attempt_id);
    expect(data(got[0]).attempt_id).not.toBe(data(got[1]).attempt_id);
  });
});

describe('time spent', () => {
  it('rounds the step and flow durations on the monotonic clock', () => {
    vi.useFakeTimers();
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    vi.advanceTimersByTime(1000);
    tracker.stepViewed('address');
    vi.advanceTimersByTime(2500.6);
    tracker.stepCompleted();
    vi.advanceTimersByTime(500);
    tracker.complete();
    expect(flows(records).filter((r) => 'duration_ms' in data(r)).map((r) => data(r).duration_ms)).toEqual([2501, 4001]);
  });

  it('a step completed right after start lasts 0', () => {
    vi.useFakeTimers();
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    tracker.stepCompleted();
    expect(data(flows(records)[1]).duration_ms).toBe(0);
  });

  it('a change of the wall clock does not change a duration', () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    vi.advanceTimersByTime(300);
    vi.setSystemTime(Date.now() - 3_600_000);
    vi.advanceTimersByTime(200);
    tracker.stepCompleted();
    tracker.complete();
    expect(flows(records).filter((r) => 'duration_ms' in data(r)).map((r) => data(r).duration_ms)).toEqual([500, 500]);
  });
});

describe('validation failures', () => {
  it('extra arguments never reach the record', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'profile_edit', steps: ['profile'] });
    tracker.start();
    (tracker.validationFailed as (...args: unknown[]) => undefined)('email', 'format', 'jane@example.com', {
      message: 'Please enter a valid email',
    });
    const record = flows(records)[1];
    expect(Object.keys(data(record)).sort()).toEqual(
      ['attempt_id', 'failure_kind', 'field_id', 'flow_id', 'sequence_number', 'step_count', 'step_id', 'step_position'],
    );
    expect(JSON.stringify(record)).not.toContain('jane@example.com');
    expect(JSON.stringify(record)).not.toContain('Please enter');
  });

  it.each([
    ['jane@example.com', 'format', 'jane@example.com'],
    ['email', 'Please enter a valid email', 'Please enter a valid email'],
  ])('refuses validationFailed(%j, %j) with one log naming no value', (fieldId, failureKind, value) => {
    const spies = quietConsole();
    const { telemetry, records } = client({ verbose: true });
    const tracker = telemetry.createFlowTracker({ flowId: 'profile_edit', steps: ['profile'] });
    tracker.start();
    spies.error.mockClear();
    tracker.validationFailed(fieldId, failureKind);
    expect(spies.error).toHaveBeenCalledTimes(1);
    expect(spies.error.mock.calls[0].map((arg) => String(arg)).join(' ')).not.toContain(value);
    expect(flows(records).map((r) => r.name)).toEqual(['frontx.flow_started']);
  });
});

describe('no abandonment event', () => {
  it('a tracker adds no window or document listener', () => {
    quietConsole();
    const listenerTypes = () => {
      const onWindow = vi.spyOn(window, 'addEventListener');
      const onDocument = vi.spyOn(document, 'addEventListener');
      return () => {
        const types = [...onWindow.mock.calls, ...onDocument.mock.calls].map(([type]) => String(type)).sort();
        onWindow.mockRestore();
        onDocument.mockRestore();
        return types;
      };
    };
    const plain = listenerTypes();
    client();
    const without = plain();
    const traced = listenerTypes();
    const { telemetry } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    for (const call of allCalls(tracker)) call();
    expect(traced()).toEqual(without);
  });

  it('records nothing when the page hides or is left', () => {
    quietConsole();
    const { telemetry, records } = client();
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    tracker.stepViewed('address');
    const before = flows(records).length;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    onTestFinished(() => {
      delete (document as { visibilityState?: unknown }).visibilityState;
    });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
    expect(flows(records)).toHaveLength(before);
  });
});

describe('the record path and the consent gate', () => {
  const calls = (tracker: TelemetryFlowTracker) => {
    tracker.start();
    tracker.stepViewed('address');
    tracker.complete();
  };

  it('records are held while consent is unknown and reach the connector on a grant', () => {
    quietConsole();
    const { telemetry, records } = client({ consent: consentOptions(sharedAnswer()) });
    calls(telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] }));
    expect(flows(records)).toEqual([]);
    telemetry.setConsent('granted');
    settle();
    expect(flows(records).map((r) => r.name)).toEqual([
      'frontx.flow_started',
      'frontx.flow_step_viewed',
      'frontx.flow_completed',
    ]);
  });

  it('no record reaches the connector while consent is denied', () => {
    quietConsole();
    const { telemetry, records } = client({ consent: consentOptions(sharedAnswer()) });
    telemetry.setConsent('denied');
    calls(telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] }));
    telemetry.setConsent('granted');
    settle();
    expect(flows(records)).toEqual([]);
  });

  it('records reach the collector queue in a collector-only client', () => {
    quietConsole();
    const { telemetry } = client({ collectorOnly: true });
    calls(telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] }));
    telemetry.destroy();
    expect(postedNames().filter((n) => n.startsWith('frontx.flow_'))).toEqual([
      'frontx.flow_started',
      'frontx.flow_step_viewed',
      'frontx.flow_completed',
    ]);
  });

  it('a start before the client starts follows the record path before start', () => {
    quietConsole();
    const { telemetry, records } = client({ start: false });
    const tracker = telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    tracker.start();
    telemetry.start();
    tracker.stepViewed('address');
    expect(flows(records).map((r) => [r.name, data(r).sequence_number])).toEqual([['frontx.flow_step_viewed', 2]]);
  });

  it('a throwing event hook does not stop the record', () => {
    quietConsole();
    const { telemetry, records } = client({ start: false });
    telemetry.plugin({
      name: 'throws',
      setup: (ctx) =>
        ctx.addHook('event', (record) => {
          if (record.name.startsWith('frontx.')) throw new Error('hook failure');
        }),
    });
    telemetry.start();
    telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] }).start();
    expect(flows(records).map((r) => r.name)).toEqual(['frontx.flow_started']);
  });
});

describe('the shared tracker with a read of the generation', () => {
  const declaration = { flowId: 'checkout', steps: ['address', 'payment'] };
  const check = () => ({ v: vi.fn(() => false), r: vi.fn(), f: vi.fn() });

  it('takes the generation at start and reads it on every later call, before the call takes a number', () => {
    let generation = 4;
    const read = vi.fn(() => generation);
    const sink = vi.fn();
    const parts = check();
    const tracker = createFlowTracker(sink, declaration, parts, read);
    tracker.start();
    expect(read).toHaveBeenCalledTimes(1);
    tracker.stepViewed('payment');
    expect(read).toHaveBeenCalledTimes(2);
    generation = 5;
    const now = vi.spyOn(performance, 'now');
    tracker.stepCompleted();
    tracker.complete();
    tracker.cancel();
    // Ended with no record: neither flow completed nor flow discarded, and each call refused for its state.
    expect(sink.mock.calls.map(([name]) => name)).toEqual(['frontx.flow_started', 'frontx.flow_step_viewed']);
    expect(parts.r.mock.calls).toEqual([
      [4, 0],
      [6, 0],
      [7, 0],
    ]);
    expect(now).not.toHaveBeenCalled();
    tracker.start();
    tracker.complete();
    expect(sink.mock.calls.slice(2).map(([name, data]) => [name, (data as { sequence_number: number }).sequence_number])).toEqual([
      ['frontx.flow_started', 1],
      ['frontx.flow_completed', 2],
    ]);
  });

  it('without a read of the generation, an attempt runs as before', () => {
    const sink = vi.fn();
    const tracker = createFlowTracker(sink, declaration, check());
    tracker.start();
    tracker.complete();
    expect(sink.mock.calls.map(([name]) => name)).toEqual(['frontx.flow_started', 'frontx.flow_completed']);
  });

  it('with no attempt open, a call does not read the generation', () => {
    const read = vi.fn(() => 0);
    const tracker = createFlowTracker(vi.fn(), declaration, check(), read);
    tracker.complete();
    expect(read).not.toHaveBeenCalled();
  });
});

// Each case passes on the code as it is and fails when the one behaviour it names is removed.
describe('behaviour that mutation testing found unguarded', () => {
  gaps.setup();

  it('the log names why a flow declaration is refused', () => {
    const client = gaps.make().start();
    client.createFlowTracker(undefined as never);
    client.createFlowTracker({ flowId: 'Bad', steps: ['a'] });
    expect(gaps.errors()).toEqual([
      'Telemetry: createFlowTracker refused the declaration, the declaration is not an object.',
      'Telemetry: createFlowTracker refused the declaration, the flow identity is not a valid name.',
    ]);
  });

  it('a flow attempt is closed before its last record is written', () => {
    const client = gaps.make();
    const held: { flow?: ReturnType<gaps.Client['createFlowTracker']> } = {};
    gaps.hook(client, 'event', (record) => {
      if (record.name === 'frontx.flow_completed') {
        held.flow?.stepFailed();
      }
    });
    client.start();
    held.flow = client.createFlowTracker({ flowId: 'f', steps: ['a'] });
    held.flow.start();
    held.flow.complete();
    expect(gaps.has('frontx.flow_step_failed')).toBe(false);
  });
});
