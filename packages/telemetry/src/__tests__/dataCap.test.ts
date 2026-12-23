// Verifies cpt-frontx-telemetry-dod-consent-gate-data-cap: the consent gate drops a record made
// through a declared call whose data, as JSON in UTF-8 bytes, is over 2048, after its frozen copy and
// before the re-grant field removal. Client tests with a test connector under a grant; one gate-module
// test reads the gate's internal accessor.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import { createConsentGate } from '../connectors/consentGate';
import { createConnectorDispatch } from '../connectors/dispatch';
import { dataBytes, MAX_DATA_BYTES } from '../connectors/jsonLike';
import { MAX_DATA_BYTES as RECEIVER_MAX_DATA_BYTES } from '../receiver/checks';
import { createTelemetryReporter } from '../reporter';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConfig, TelemetryPlugin } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';

const NOTICE = 'its data is over 2048 bytes';
let infos: MockInstance<(...args: unknown[]) => void>;

beforeEach(() => {
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  infos = vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const notices = () => infos.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(NOTICE));

// A plugin whose event hook pads the data of the records it names to exactly `target` bytes.
function padTo(names: (name: string) => boolean, target: () => number): TelemetryPlugin {
  return {
    name: 'pad',
    setup: (context) =>
      context.addHook('event', (record) => {
        if (!names(record.name)) return;
        const data: Record<string, unknown> = { ...(record.data ?? {}), pad: '' };
        data.pad = 'x'.repeat(target() - dataBytes(data));
        record.data = data;
      }),
  };
}

type Catalog = { 'shop.big': { text: string } };

function client(options: { build?: BuildKind; plugin?: TelemetryPlugin; state?: 'granted' | 'denied'; config?: Partial<TelemetryConfig> } = {}) {
  const answer = sharedAnswer({ state: options.state ?? 'granted', revocation: 'r0', reset: 'x0' });
  const received: TelemetryRecord[] = [];
  const telemetry = createTelemetryWithBuildKind<Catalog>(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      namespace: 'shop',
      connectors: [{ onRecord: (record) => void received.push(record as TelemetryRecord) }],
      consent: consentOptions(answer),
      ...options.config,
    } as TelemetryConfig<Catalog>,
    options.build ?? 'production',
  );
  if (options.plugin) telemetry.plugin(options.plugin);
  telemetry.start();
  const names = () => received.map((record) => record.name);
  return { telemetry, received, names, answer };
}

// Text whose `{"text":"…"}` takes `bytes` bytes, multi-byte characters included.
function textOf(bytes: number): string {
  const frame = dataBytes({ text: '' });
  const euro = '€'; // three bytes in UTF-8
  const rest = bytes - frame;
  return euro.repeat(Math.floor(rest / 3)) + 'x'.repeat(rest % 3);
}

describe('the data cap on declared calls', () => {
  it('the gate and the receiver share one cap and one measurement', () => {
    expect(MAX_DATA_BYTES).toBe(2048);
    expect(RECEIVER_MAX_DATA_BYTES).toBe(MAX_DATA_BYTES);
    expect(dataBytes(undefined)).toBe(0);
    expect(dataBytes({ a: '€' })).toBe(11);
  });

  it.each<[BuildKind, number]>([
    ['development', 1],
    ['production', 0],
  ])('the typed record call: 2048 bytes reach the connector, 2049 do not (%s build, %i notice)', (build, count) => {
    const c = client({ build });
    expect(dataBytes({ text: textOf(2048) })).toBe(2048);
    c.telemetry.record('shop.big', { text: textOf(2048) });
    c.telemetry.record('shop.big', { text: textOf(2049) });
    expect(c.received.filter((record) => record.name === 'shop.big').map((record) => dataBytes(record.data))).toEqual([2048]);
    expect(notices()).toHaveLength(count);
    if (count > 0) expect(notices()[0]).toContain('shop.big');
    c.telemetry.destroy();
  });

  const calls: [string, string, (c: ReturnType<typeof client>) => void][] = [
    ['a dialog', 'frontx.dialog_opened', (c) => c.telemetry.recordDialogOpened('edit')],
    ['an action', 'frontx.action_performed', (c) => c.telemetry.recordAction('save', 'primary')],
    ['a reported error', 'frontx.error_occurred', (c) => c.telemetry.reportError('save_failed')],
    ['an error from the window listeners', 'frontx.error_occurred', () => void window.dispatchEvent(new ErrorEvent('error', { error: new Error('x') }))],
    [
      'a flow record',
      'frontx.flow_started',
      (c) => c.telemetry.createFlowTracker({ flowId: 'checkout', steps: ['cart', 'pay'] }).start(),
    ],
  ];

  it.each(calls)('%s padded by a plugin: 2048 bytes reach the connector, 2049 do not', (_label, name, make) => {
    let target = 2048;
    const c = client({ plugin: padTo((n) => n === name, () => target) });
    make(c);
    target = 2049;
    make(c);
    expect(c.received.filter((record) => record.name === name).map((record) => dataBytes(record.data))).toEqual([2048]);
    c.telemetry.destroy();
  });

  it('a microfrontend entry of 2000 bytes the receiver accepts, padded by a plugin to 2049, is dropped at the gate', () => {
    // The clock stands still and then moves one millisecond past the client's start: the shell
    // drops a reported record made at or before the moment the client started.
    vi.useFakeTimers();
    let target = 2049;
    const c = client({ build: 'development', plugin: padTo((n) => n.startsWith('mfe.'), () => target) });
    vi.advanceTimersByTime(1);
    const reporter = createTelemetryReporter<{ 'mfe.made': { text: string } }>({
      namespace: 'mfe',
      entryId: 'mfe-entry',
      send: (payload) => c.telemetry.receiveReport(payload),
      acceptsReportsSource: (listener) => listener(true),
      reportContext: () => c.telemetry.reportContext(),
    });
    reporter.record('mfe.made', { text: textOf(2000) });
    reporter.flush();
    expect(c.names()).not.toContain('mfe.made');
    expect(notices()).toHaveLength(1);
    target = 2048;
    reporter.record('mfe.made', { text: textOf(2000) });
    reporter.flush();
    expect(c.received.filter((record) => record.name === 'mfe.made').map((record) => dataBytes(record.data))).toEqual([2048]);
    reporter.dispose();
    c.telemetry.destroy();
  });

  it('logEvent and an automatic click record over 2048 bytes both reach the connector', () => {
    const c = client({
      plugin: padTo((n) => n === 'logged' || n.startsWith('autocapture_'), () => 3000),
      config: { autocapture: true },
    });
    c.telemetry.logEvent('logged', { a: 1 });
    const button = document.createElement('button');
    document.body.appendChild(button);
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    button.remove();
    const big = c.received.filter((record) => dataBytes(record.data) === 3000).map((record) => record.name);
    expect(big).toContain('logged');
    expect(big.some((name) => name.startsWith('autocapture_'))).toBe(true);
    c.telemetry.destroy();
  });

  it('a record over the cap made while consent is denied raises no notice', () => {
    const c = client({ build: 'development', state: 'denied' });
    infos.mockClear();
    c.telemetry.record('shop.big', { text: textOf(3000) });
    expect(notices()).toEqual([]);
    c.telemetry.destroy();
  });

  it('a record pending behind an outstanding write over the cap is dropped, not kept pending', () => {
    vi.useFakeTimers();
    const c = client();
    c.telemetry.setConsent('granted');
    c.telemetry.record('shop.big', { text: textOf(2049) });
    c.telemetry.record('shop.big', { text: textOf(20) });
    settle();
    expect(c.received.filter((record) => record.name === 'shop.big').map((record) => dataBytes(record.data))).toEqual([20]);
    c.telemetry.destroy();
  });

  it('the gate module: a dropped record joins no pending list, and a record without the mark is not measured', () => {
    const gate = createConsentGate({ inspector: { notice: () => undefined } });
    const dispatch = createConnectorDispatch([{ onRecord: () => undefined }]);
    dispatch.open();
    const deps = { dispatchRecord: dispatch.dispatchRecord, logger: { logError: vi.fn() }, isDestroyed: () => false };
    const big = { name: 'shop.big', data: { text: textOf(2049) } } as never;
    const generation = gate.accessor.generation();
    let kept = true;
    gate.runBusy(() => (kept = gate.applyRules(big, deps, generation, false, false, true)));
    expect(kept).toBe(false);
    expect(gate.accessor.shellLimitSize()).toBe(0);
    gate.runBusy(() => (kept = gate.applyRules(big, deps, generation, true, false, true)));
    expect(kept).toBe(false);
    expect(gate.accessor.mfeLimitSize()).toBe(0);
    gate.runBusy(() => (kept = gate.applyRules(big, deps, generation, false, false, false)));
    expect(kept).toBe(true);
    expect(gate.accessor.shellLimitSize()).toBe(1);
  });
});
