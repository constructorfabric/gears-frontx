// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-protocol-version, and the version notice
// of cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryReportPayload } from '../reporting/payload';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryService } from '../services/types';
import type { TelemetryRecord } from '../utils/eventTypes';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { AFTER_START, generationZero, withProtocol } from './helpers/report';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
let errors: ReturnType<typeof vi.spyOn>;
let infos: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  for (const method of ['log', 'warn', 'groupCollapsed', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  infos = vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function client(options: { buildKind?: BuildKind; collectorOnly?: boolean } = {}) {
  const delivered: { record: TelemetryRecord }[] = [];
  const connector: TelemetryConnector = { onRecord: (record) => void delivered.push({ record }) };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      consent: consentOptions(sharedAnswer({ state: 'granted' })),
      url: 'https://collector.test/events',
      namespace: 'shell',
      connectors: options.collectorOnly ? [] : [connector],
      verbose: true,
    } as never,
    options.buildKind ?? 'production',
  ).start();
  onTestFinished(() => telemetry.destroy());
  const billing = () => delivered.filter((d) => d.record.name.startsWith('billing.'));
  const ids = () => billing().map((d) => (d.record.data as { id?: string } | undefined)?.id ?? d.record.name);
  const records = () => delivered.map((d) => d.record);
  return { telemetry, billing, ids, records };
}

const entry = (over: Record<string, unknown> = {}) => ({
  kind: 'declared',
  name: 'billing.paid',
  time_produced: AFTER_START,
  ...over,
});
// The entries carry the client's current generation, so only the version decides.
const bare = (telemetry: Pick<TelemetryService, 'reportContext'>, over: Record<string, unknown> = {}) =>
  withProtocol<Record<string, unknown>>(
    {
      namespace: 'billing',
      mfe_entry_id: 'billing-entry',
      entries: [entry()],
      ...over,
    },
    telemetry.reportContext().generation,
  );
const posted = () => fetchMock.mock.calls.map(([, init]) => String((init as RequestInit).body)).join('');
const receiverLines = () =>
  (errors.mock.calls as unknown[][]).filter((call) => String(call[0]).includes('microfrontend'));
const versionNotices = () =>
  (infos.mock.calls as unknown[][]).filter((call) => call.join(' ').includes('protocol version'));

describe('the protocol version', () => {
  it.each([
    ['missing', undefined],
    ['0', 0],
    ['-1', -1],
    ['1.5', 1.5],
    ['null', null],
    ["the string '1'", '1'],
    ["the string '2'", '2'],
  ])('%s: refused with one logger line, no notice, nothing delivered or queued', (_label, version) => {
    const { telemetry, billing } = client({ buildKind: 'development' });
    const collecting = client({ buildKind: 'development', collectorOnly: true });
    errors.mockClear();
    infos.mockClear();
    telemetry.receiveReport(bare(telemetry, { protocol_version: version }));
    expect(receiverLines()).toHaveLength(1);
    expect(String(receiverLines()[0][0])).toContain('protocol version is missing or not a positive integer');
    expect(versionNotices()).toEqual([]);
    expect(infos).not.toHaveBeenCalled();
    collecting.telemetry.receiveReport(bare(collecting.telemetry, { protocol_version: version }));
    collecting.telemetry.destroy();
    expect(billing()).toEqual([]);
    expect(posted()).not.toContain('billing.paid');
  });

  it('a payload without the key is refused like one set to undefined', () => {
    const { telemetry, billing } = client();
    const value: Record<string, unknown> = bare(telemetry);
    delete value.protocol_version;
    errors.mockClear();
    telemetry.receiveReport(value);
    expect(receiverLines()).toHaveLength(1);
    expect(billing()).toEqual([]);
  });

  it.each(['development', 'production'] as const)('version 1 twice under %s: both refused, one notice naming 1 in development', (kind) => {
    const { telemetry, billing } = client({ buildKind: kind });
    infos.mockClear();
    errors.mockClear();
    telemetry.receiveReport(bare(telemetry, { protocol_version: 1 }));
    telemetry.receiveReport(bare(telemetry, { protocol_version: 1 }));
    expect(billing()).toEqual([]);
    expect(receiverLines()).toHaveLength(2);
    expect(versionNotices()).toHaveLength(kind === 'development' ? 1 : 0);
    if (kind === 'development') {
      expect(versionNotices()[0].join(' ')).toContain('protocol version 1 was refused');
      expect(versionNotices()[0].join(' ')).toContain('supports protocol version 2');
    }
    // Another version, a newer one, gets its own notice.
    telemetry.receiveReport(bare(telemetry, { protocol_version: 3 }));
    expect(versionNotices()).toHaveLength(kind === 'development' ? 2 : 0);
  });

  it('the payload of a 0.4.0 reporter is refused whole, with one version notice', () => {
    const { telemetry, records } = client({ buildKind: 'development' });
    // Built by hand, without the helpers that add a generation: entries with neither stamp.
    const payload = {
      protocol_version: 1,
      namespace: 'billing',
      mfe_entry_id: 'billing-entry',
      entries: [
        { kind: 'declared', name: 'billing.paid', data: { id: 'old' }, time_produced: AFTER_START },
        {
          kind: 'package',
          name: 'frontx.action_performed',
          data: { action_id: 'invoice.pay', action_kind: 'primary' },
          time_produced: AFTER_START,
        },
      ],
    };
    const mfeRecords = () => records().filter((record) => 'context_mfe_namespace' in record);
    infos.mockClear();
    errors.mockClear();
    telemetry.receiveReport(payload);
    telemetry.receiveReport(payload);
    expect(mfeRecords()).toEqual([]);
    expect(versionNotices()).toHaveLength(1);
    expect(versionNotices()[0].join(' ')).toContain('protocol version 1 was refused');
    // One line for each payload, for its version: no entry was looked at.
    expect(receiverLines()).toHaveLength(2);
    for (const line of receiverLines()) {
      expect(String(line[0])).toContain('protocol version 1 is not supported');
    }
    // The same entries under the supported version and with a generation are both recorded.
    telemetry.receiveReport(bare(telemetry, { entries: payload.entries }));
    expect(mfeRecords()).toHaveLength(2);
  });

  it('version 3 with a namespace of 65 characters: only the version notice, and no namespace claimed', () => {
    const { telemetry, ids } = client({ buildKind: 'development' });
    infos.mockClear();
    telemetry.receiveReport(bare(telemetry, { protocol_version: 3, namespace: 'n'.repeat(65) }));
    expect(infos).toHaveBeenCalledTimes(1);
    expect(versionNotices()).toHaveLength(1);
    // No claim was made for the namespace of a refused version: another entry identity takes it.
    telemetry.receiveReport(bare(telemetry, { protocol_version: 3, mfe_entry_id: 'first' }));
    telemetry.receiveReport(bare(telemetry, { mfe_entry_id: 'second', entries: [entry({ data: { id: 'kept' } })] }));
    expect(ids()).toEqual(['kept']);
  });

  it('reads no other field of a payload refused for its version', () => {
    const { telemetry } = client();
    const read: string[] = [];
    const value = {
      protocol_version: 3,
      get namespace() {
        read.push('namespace');
        return 'billing';
      },
      get mfe_entry_id() {
        read.push('mfe_entry_id');
        return 'billing-entry';
      },
      get entries() {
        read.push('entries');
        return [entry()];
      },
    };
    telemetry.receiveReport(value);
    telemetry.receiveReport({
      protocol_version: 'x',
      get namespace() {
        read.push('namespace');
        return 'billing';
      },
    });
    expect(read).toEqual([]);
  });

  it('version 2 with an unknown top-level field: accepted, and nothing of the field on the record', () => {
    const { telemetry, billing } = client();
    telemetry.receiveReport(bare(telemetry, { future_field: '7', extra: { x: 1 } }));
    expect(billing()).toHaveLength(1);
    const record = billing()[0].record as Record<string, unknown>;
    expect(record).not.toHaveProperty('future_field');
    expect(record).not.toHaveProperty('extra');
    expect(record).not.toHaveProperty('protocol_version');
    expect(JSON.stringify(record)).not.toContain('future_field');
  });

  it('every payload the reporter hands over states protocol_version 2', () => {
    vi.useFakeTimers();
    const sent: TelemetryReportPayload[] = [];
    const reporter = createTelemetryReporter<{ 'billing.opened': { n: number } }>({
      namespace: 'billing',
      entryId: 'billing-mfe',
      send: (payload) => void sent.push(payload),
      acceptsReportsSource: (listener) => listener(true),
      reportContext: generationZero,
    });
    onTestFinished(() => void reporter.dispose());
    for (let n = 1; n <= 101; n += 1) {
      reporter.record('billing.opened', { n });
    }
    vi.advanceTimersByTime(1000);
    reporter.recordAction('invoice.pay', 'primary');
    reporter.flush();
    expect(sent).toHaveLength(3);
    for (const payload of sent) {
      expect(payload.protocol_version).toBe(2);
      expect(Object.keys(payload).sort()).toEqual(['entries', 'mfe_entry_id', 'namespace', 'protocol_version']);
    }
  });
});
