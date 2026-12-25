// Verifies cpt-frontx-telemetry-dod-interaction-error-events-receiver-names, -allowlist,
// -mfe-records, -kind-only (receiver half) and the microfrontend half of -allowance.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConsentOptions } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import * as gaps from './helpers/gapClient';
import { settle } from './helpers/settle';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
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

const pkg = (name: string, data?: Record<string, unknown>) => ({ kind: 'package', name, data, time_produced: 1000 });
const payload = (entries: unknown[], namespace = 'billing') => ({
  protocol_version: 1,
  namespace,
  mfe_entry_id: `${namespace}-entry`,
  entries,
});
const ours = (records: TelemetryRecord[]) =>
  records.filter((r) => r.name.startsWith('frontx.') || r.name.startsWith('billing.'));
const errorEntries = (records: TelemetryRecord[]) => records.filter((r) => r.name === 'frontx.error_occurred');

const valid = [
  pkg('frontx.dialog_opened', { dialog_id: 'invoice_edit' }),
  pkg('frontx.dialog_closed', { dialog_id: 'invoice_edit' }),
  pkg('frontx.action_performed', { action_id: 'invoice.pay', action_kind: 'primary' }),
  pkg('frontx.error_occurred', { error_kind: 'invoice_load_failed' }),
];

describe("the receiver's package-defined names", () => {
  it('accepts the four names only as package entries, in payload order', () => {
    quietConsole();
    const { telemetry, records } = client();
    telemetry.receiveReport(
      payload([
        valid[0],
        pkg('frontx.wizard.started', { flow_id: 'checkout' }),
        valid[1],
        pkg('frontx.unknown', { dialog_id: 'invoice_edit' }),
        { ...valid[0], kind: 'declared' },
        valid[2],
        valid[3],
      ]),
    );
    expect(ours(records).map((r) => [r.name, r.data])).toEqual(valid.map((e) => [e.name, e.data]));
  });
});

describe('the field allowlist', () => {
  it('rebuilds each entry from its fields alone', () => {
    quietConsole();
    const { telemetry, records } = client();
    const extra = { label: 'Edit invoice', message: 'secret', stack: 'at x (y.js:1:1)', nested: { a: { b: 1 } } };
    telemetry.receiveReport(payload(valid.map((e) => ({ ...e, data: { ...extra, ...e.data } }))));
    expect(ours(records).map((r) => r.data)).toEqual(valid.map((e) => e.data));
  });

  it('an error entry with a message and a stack carries error_kind only', () => {
    quietConsole();
    const { telemetry, records } = client();
    const error = new Error('card 4111 1111 1111 1111');
    telemetry.receiveReport(
      payload([pkg('frontx.error_occurred', { error_kind: 'save_failed', message: error.message, stack: error.stack })]),
    );
    const [record] = errorEntries(records);
    expect(record.data).toEqual({ error_kind: 'save_failed' });
    expect(JSON.stringify(record)).not.toContain(error.message);
  });

  it.each<[string, unknown, string]>([
    ['no data', pkg('frontx.dialog_opened'), ''],
    ['a dialog_id that is not a valid name', pkg('frontx.dialog_closed', { dialog_id: 'Edit Invoice' }), 'Edit Invoice'],
    [
      'an action_id of 65 characters',
      pkg('frontx.action_performed', { action_id: `a${'b'.repeat(64)}`, action_kind: 'primary' }),
      `a${'b'.repeat(64)}`,
    ],
    ["an action_kind of 'secondary'", pkg('frontx.action_performed', { action_id: 'pay', action_kind: 'secondary' }), 'secondary'],
    ['an error_kind that is a number', pkg('frontx.error_occurred', { error_kind: 4242 }), '4242'],
  ])('drops an entry with %s, with one log naming no part of the value', (_label, bad, value) => {
    const spies = quietConsole();
    const { telemetry, records } = client({ verbose: true });
    spies.error.mockClear();
    telemetry.receiveReport(payload([bad, valid[0], { kind: 'declared', name: 'billing.paid', time_produced: 1 }]));
    expect(spies.error).toHaveBeenCalledTimes(1);
    const text = spies.error.mock.calls[0].map((arg) => String(arg)).join(' ');
    if (value) {
      expect(text).not.toContain(value);
    }
    expect(ours(records).map((r) => r.name)).toEqual(['frontx.dialog_opened', 'billing.paid']);
  });

  it('reads each field once', () => {
    quietConsole();
    const { telemetry, records } = client();
    let reads = 0;
    const data = {
      get dialog_id() {
        reads += 1;
        return reads === 1 ? 'invoice_edit' : 'Not Valid';
      },
    };
    telemetry.receiveReport(payload([pkg('frontx.dialog_opened', data)]));
    expect(ours(records).map((r) => r.data)).toEqual([{ dialog_id: 'invoice_edit' }]);
    expect(reads).toBe(1);
  });
});

describe('microfrontend records and attribution', () => {
  it('each of the four carries the namespace, the reported time and declared attribution', () => {
    quietConsole();
    const { telemetry, records } = client();
    telemetry.receiveReport(payload(valid));
    const got = ours(records);
    expect(got).toHaveLength(4);
    for (const record of got) {
      expect(record).toMatchObject({
        context_mfe_namespace: 'billing',
        context_mfe_produced_time: 1000,
        context_mfe_attribution: 'declared',
      });
    }
  });

  it('are held within the microfrontend limit while consent is unknown', () => {
    quietConsole();
    const { telemetry, records } = client({ consent: consentOptions(sharedAnswer()) });
    const entries = Array.from({ length: 501 }, (_, i) => pkg('frontx.dialog_opened', { dialog_id: `d${i}` }));
    for (let i = 0; i < entries.length; i += 100) {
      telemetry.receiveReport(payload(entries.slice(i, i + 100)));
    }
    expect(ours(records)).toEqual([]);
    telemetry.setConsent('granted');
    settle();
    const ids = ours(records).map((r) => (r.data as { dialog_id: string }).dialog_id);
    expect(ids).toEqual(Array.from({ length: 500 }, (_, i) => `d${i + 1}`));
  });
});

describe('the microfrontend allowance', () => {
  const errors = (n: number, kind = 'invoice_load_failed') =>
    Array.from({ length: n }, () => pkg('frontx.error_occurred', { error_kind: kind }));

  it('limits microfrontend error entries to 10 of a kind and leaves the shell allowance alone', () => {
    quietConsole();
    const { telemetry, records } = client();
    telemetry.receiveReport(payload(errors(12)));
    expect(errorEntries(records)).toHaveLength(10);
    for (let i = 0; i < 10; i++) telemetry.reportError('invoice_load_failed');
    expect(errorEntries(records)).toHaveLength(20);
  });

  it('is not used up by the shell', () => {
    quietConsole();
    const { telemetry, records } = client();
    for (let i = 0; i < 12; i++) telemetry.reportError('invoice_load_failed');
    expect(errorEntries(records)).toHaveLength(10);
    telemetry.receiveReport(payload(errors(10)));
    expect(errorEntries(records)).toHaveLength(20);
  });

  it('is shared by all microfrontends, 30 in total', () => {
    quietConsole();
    const { telemetry, records } = client();
    const distinct = (from: number) =>
      Array.from({ length: 20 }, (_, i) => pkg('frontx.error_occurred', { error_kind: `kind_${from + i}` }));
    telemetry.receiveReport(payload(distinct(0), 'billing'));
    telemetry.receiveReport(payload(distinct(20), 'shipping'));
    expect(errorEntries(records)).toHaveLength(30);
  });

  it('a dropped error entry does not stop the rest of its payload', () => {
    quietConsole();
    const { telemetry, records } = client();
    telemetry.receiveReport(payload([...errors(11), valid[0]]));
    expect(ours(records).map((r) => r.name).slice(-1)).toEqual(['frontx.dialog_opened']);
    expect(errorEntries(records)).toHaveLength(10);
  });
});

// Each case passes on the code as it is and fails when the one behaviour it names is removed.
describe('behaviour that mutation testing found unguarded', () => {
  gaps.setup();

  it('the fields of an action entry are read once', () => {
    const once = (value: string) => {
      let reads = 0;
      return { enumerable: true, get: () => (reads++ ? 'Not Valid' : value) };
    };
    const client = gaps.make();
    const data: unknown[] = [];
    gaps.hook(client, 'event', (record) => {
      if (record.name === 'frontx.action_performed') {
        data.push({ ...(record.data as object) });
      }
    });
    client.start();
    const action = Object.defineProperties({}, { action_id: once('pay'), action_kind: once('primary') });
    client.receiveReport(gaps.report([gaps.packageEntry('frontx.action_performed', action)]));
    expect(data).toEqual([{ action_id: 'pay', action_kind: 'primary' }]);
  });
});
