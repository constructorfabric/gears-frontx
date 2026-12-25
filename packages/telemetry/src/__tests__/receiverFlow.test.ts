// Verifies cpt-frontx-telemetry-dod-flow-events-receiver-names, -allowlist and -mfe-records.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import { pageTime } from '../utils/pageTime';
import type { TelemetryConsentOptions } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import * as gaps from './helpers/gapClient';
import { AFTER_START, receive } from './helpers/report';
import { settle } from './helpers/settle';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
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
    group: vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {}),
    groupEnd: vi.spyOn(console, 'groupEnd').mockImplementation(() => {}),
  };
}

function client(options: { verbose?: boolean; consent?: TelemetryConsentOptions } = {}) {
  const records: TelemetryRecord[] = [];
  const connector: TelemetryConnector = { onRecord: (record) => void records.push(record) };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      url: 'https://collector.test/events',
      namespace: 'shell',
      consent: options.consent ?? consentOptions(sharedAnswer(), { unsetCountsAsGranted: true }),
      connectors: [connector],
      verbose: options.verbose,
    } as never,
    'production',
  ).start();
  onTestFinished(() => telemetry.destroy());
  return { telemetry, records };
}

const ATTEMPT = '0f8e2c4a-1b3d-4e5f-8a9b-0c1d2e3f4a5b';
const common = {
  flow_id: 'checkout',
  step_id: 'payment',
  step_position: 2,
  step_count: 3,
  attempt_id: ATTEMPT,
  sequence_number: 4,
};
const pkg = (name: string, data?: Record<string, unknown>, time = AFTER_START) => ({ kind: 'package', name, data, time_produced: time });
const payload = (entries: unknown[], namespace = 'billing') => ({ namespace, mfe_entry_id: `${namespace}-entry`, entries });
const ours = (records: TelemetryRecord[]) =>
  records.filter((r) => r.name.startsWith('frontx.') || r.name.startsWith('billing.'));

const valid = [
  pkg('frontx.flow_started', { ...common, step_id: 'address', step_position: 1, sequence_number: 1 }),
  pkg('frontx.flow_step_viewed', common),
  pkg('frontx.flow_step_validation_failed', { ...common, field_id: 'email', failure_kind: 'format' }),
  pkg('frontx.flow_step_failed', common),
  pkg('frontx.flow_step_completed', { ...common, duration_ms: 2501 }),
  pkg('frontx.flow_step_went_back', common),
  pkg('frontx.flow_completed', { ...common, duration_ms: 0 }),
  pkg('frontx.flow_discarded', common),
];
const byName = (name: string) => valid.find((e) => e.name === name)!;

describe("the receiver's flow names", () => {
  it('accepts the eight names only as package entries, in payload order', () => {
    quietConsole();
    const { telemetry, records } = client();
    receive(telemetry,
      payload([
        valid[0],
        pkg('frontx.flow_abandoned', common),
        ...valid.slice(1, 4),
        { ...valid[0], kind: 'declared' },
        ...valid.slice(4),
      ]),
    );
    expect(ours(records).map((r) => [r.name, r.data])).toEqual(valid.map((e) => [e.name, e.data]));
  });
});

describe('the flow field allowlist', () => {
  it('rebuilds each entry from its fields alone', () => {
    quietConsole();
    const { telemetry, records } = client();
    const extra = { value: 'jane@example.com', message: 'Please enter a valid email', label: 'Email', nested: { a: { b: 1 } } };
    receive(telemetry, payload(valid.map((e) => ({ ...e, data: { ...extra, ...e.data } }))));
    expect(ours(records).map((r) => r.data)).toEqual(valid.map((e) => e.data));
  });

  const viewed = (over: Record<string, unknown>) => pkg('frontx.flow_step_viewed', { ...common, ...over });
  const completed = (over: Record<string, unknown>) =>
    pkg('frontx.flow_step_completed', { ...byName('frontx.flow_step_completed').data, ...over });
  const validation = (over: Record<string, unknown>) =>
    pkg('frontx.flow_step_validation_failed', { ...byName('frontx.flow_step_validation_failed').data, ...over });
  const long = `s${'x'.repeat(64)}`;
  const { duration_ms: _duration, ...noDuration } = byName('frontx.flow_step_completed').data!;

  it.each<[string, unknown, string, string]>([
    ['no data', pkg('frontx.flow_started'), '', ''],
    ["a flow_id of 'Checkout'", viewed({ flow_id: 'Checkout' }), 'Checkout', 'flow_id'],
    ['a step_id of 65 characters', viewed({ step_id: long }), long, 'step_id'],
    ['a step_count of 0', viewed({ step_count: 0, step_position: 1 }), '', 'step_count'],
    ['a step_count of 51', viewed({ step_count: 51 }), '', 'step_count'],
    ['a step_count of 2.5', viewed({ step_count: 2.5 }), '', 'step_count'],
    ['a step_position of 0', viewed({ step_position: 0 }), '', 'step_position'],
    ['a step_position of step_count plus one', viewed({ step_position: 4 }), '', 'step_position'],
    ['an attempt_id in upper case', viewed({ attempt_id: ATTEMPT.toUpperCase() }), ATTEMPT.toUpperCase(), 'attempt_id'],
    ['an attempt_id of 35 characters', viewed({ attempt_id: ATTEMPT.slice(1) }), ATTEMPT.slice(1), 'attempt_id'],
    ['a sequence_number of 0', viewed({ sequence_number: 0 }), '', 'sequence_number'],
    ['a sequence_number that is a string', viewed({ sequence_number: '4' }), '', 'sequence_number'],
    ['a duration_ms of -1', completed({ duration_ms: -1 }), '', 'duration_ms'],
    ['a duration_ms of NaN', completed({ duration_ms: Number.NaN }), '', 'duration_ms'],
    ['a duration_ms of 1.5', completed({ duration_ms: 1.5 }), '', 'duration_ms'],
    ['a missing duration_ms on step completed', pkg('frontx.flow_step_completed', noDuration), '', 'duration_ms'],
    ["a field_id of 'Email address'", validation({ field_id: 'Email address' }), 'Email address', 'field_id'],
    [
      "a failure_kind of 'Please enter a valid email'",
      validation({ failure_kind: 'Please enter a valid email' }),
      'Please enter a valid email',
      'failure_kind',
    ],
  ])('drops an entry with %s, with one log naming the field and no part of the value', (_label, bad, value, field) => {
    const spies = quietConsole();
    const { telemetry, records } = client({ verbose: true });
    spies.error.mockClear();
    receive(telemetry, payload([bad, valid[1], { kind: 'declared', name: 'billing.paid', time_produced: AFTER_START }]));
    expect(spies.error).toHaveBeenCalledTimes(1);
    const text = spies.error.mock.calls[0].map((arg) => String(arg)).join(' ');
    if (value) {
      expect(text).not.toContain(value);
    }
    // The entry with no data has no field to name; the log says it has no data.
    expect(text).toContain(field ? `the field ${field} of` : 'has no data');
    expect(ours(records).map((r) => r.name)).toEqual(['frontx.flow_step_viewed', 'billing.paid']);
  });

  it('reads each field once', () => {
    quietConsole();
    const { telemetry, records } = client();
    let reads = 0;
    const data = {
      ...common,
      get step_position() {
        reads += 1;
        return reads === 1 ? 2 : 99;
      },
    };
    receive(telemetry, payload([pkg('frontx.flow_step_viewed', data)]));
    expect(ours(records).map((r) => r.data)).toEqual([common]);
    expect(reads).toBe(1);
  });

  it('drops a flow entry produced before consent stopped being denied', () => {
    vi.useFakeTimers({ now: 5000 });
    quietConsole();
    const { telemetry, records } = client({ consent: consentOptions(sharedAnswer()) });
    telemetry.setConsent('denied');
    vi.advanceTimersByTime(10);
    const madeWhileDenied = pkg('frontx.flow_step_viewed', common, pageTime());
    vi.advanceTimersByTime(10);
    telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(10);
    receive(telemetry, payload([madeWhileDenied, pkg('frontx.flow_step_failed', common, pageTime())]));
    expect(ours(records).map((r) => r.name)).toEqual(['frontx.flow_step_failed']);
  });
});

describe('microfrontend flow records and attribution', () => {
  it('each of the eight carries the namespace, the reported time and declared attribution', () => {
    quietConsole();
    const { telemetry, records } = client();
    receive(telemetry, payload(valid));
    const got = ours(records);
    expect(got).toHaveLength(8);
    for (const record of got) {
      expect(record).toMatchObject({
        context_mfe_namespace: 'billing',
        context_mfe_produced_time: AFTER_START,
        context_mfe_attribution: 'declared',
      });
    }
  });

  it('are held within the microfrontend limit while consent is unknown', () => {
    quietConsole();
    const { telemetry, records } = client({ consent: consentOptions(sharedAnswer()) });
    const entries = Array.from({ length: 501 }, (_, i) => pkg('frontx.flow_step_failed', { ...common, sequence_number: i + 1 }));
    for (let i = 0; i < entries.length; i += 100) {
      receive(telemetry, payload(entries.slice(i, i + 100)));
    }
    expect(ours(records)).toEqual([]);
    telemetry.setConsent('granted');
    settle();
    const numbers = ours(records).map((r) => (r.data as { sequence_number: number }).sequence_number);
    expect(numbers).toEqual(Array.from({ length: 500 }, (_, i) => i + 2));
  });

  it('use no error allowance', () => {
    quietConsole();
    const { telemetry, records } = client();
    const flowEntries = Array.from({ length: 40 }, (_, i) => pkg('frontx.flow_step_failed', { ...common, sequence_number: i + 1 }));
    const errorEntries = Array.from({ length: 10 }, () => pkg('frontx.error_occurred', { error_kind: 'invoice_load_failed' }));
    receive(telemetry, payload([...flowEntries, ...errorEntries]));
    expect(ours(records)).toHaveLength(50);
  });
});

// Each case passes on the code as it is and fails when the one behaviour it names is removed.
describe('behaviour that mutation testing found unguarded', () => {
  gaps.setup();

  it.each(['sequence_number', 'duration_ms'])('a flow entry with %s of 2^53 is dropped', (field) => {
    const data = {
      flow_id: 'f',
      step_id: 'a',
      step_position: 1,
      step_count: 1,
      attempt_id: '3f1c2b4a-5d6e-4f70-8a91-b2c3d4e5f607',
      sequence_number: 2,
      duration_ms: 5,
    };
    gaps.make()
      .start()
      .receiveReport(
        gaps.report([gaps.packageEntry('frontx.flow_completed', data), gaps.packageEntry('frontx.flow_completed', { ...data, [field]: 2 ** 53 })]),
      );
    expect(gaps.state.log.filter((line) => line.startsWith('frontx.flow_completed'))).toHaveLength(1);
  });
});
