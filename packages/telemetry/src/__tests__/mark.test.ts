// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-mark (client level) and the client part
// of cpt-frontx-telemetry-dod-microfrontend-reporting-mfe-limit.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { AFTER_START, receive } from './helpers/report';
import { settle } from './helpers/settle';
import { telemetryElementHookKey } from '../plugins/autocapture/elementHook';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryApiPayload, TelemetryRecord } from '../utils/eventTypes';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  for (const method of ['info', 'warn', 'error', 'log', 'groupCollapsed', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function setup(extra: Record<string, unknown> = {}) {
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
      connectors: [connector],
      ...extra,
      consent: { ...consentOptions(sharedAnswer()), ...(extra.consent as object | undefined) },
    } as never,
    'production',
  );
  return { telemetry, records };
}

const report = (name: string) => ({
  namespace: 'billing',
  mfe_entry_id: 'entry-a',
  entries: [{ kind: 'declared', name, time_produced: AFTER_START }],
});
const MFE_FIELDS = ['context_mfe_namespace', 'context_mfe_produced_time', 'context_mfe_attribution'];

describe('the microfrontend mark through the client', () => {
  it('501 reported entries while consent is unknown release the newest 500 in order on a grant', () => {
    const { telemetry, records } = setup();
    telemetry.start();
    for (let i = 0; i < 501; i += 1) receive(telemetry, report(`billing.e${i}`));
    expect(records.filter((r) => r.name.startsWith('billing.'))).toEqual([]);
    telemetry.setConsent('granted');
    settle();
    const got = records.filter((r) => r.name.startsWith('billing.')).map((r) => r.name);
    expect(got).toEqual(Array.from({ length: 500 }, (_, i) => `billing.e${i + 1}`));
    telemetry.destroy();
  });

  it('a hook and a connector see no key beyond a shell record plus the three fields', async () => {
    const hooked: Record<string, string[]> = {};
    const { telemetry, records } = setup({ consent: { unsetCountsAsGranted: true } });
    telemetry.plugin({
      name: 'spy',
      setup: (ctx) =>
        ctx.addHook('event', (record) => {
          hooked[record.name] = Object.keys(record);
        }),
    });
    telemetry.start();
    telemetry.logEvent('shell.one');
    receive(telemetry, report('billing.one'));
    const keysOf = (name: string) => Object.keys(records.find((r) => r.name === name) as object);
    const shellKeys = keysOf('shell.one');
    const mfeKeys = keysOf('billing.one');
    expect(mfeKeys.filter((k) => !shellKeys.includes(k)).sort()).toEqual([...MFE_FIELDS].sort());
    expect(shellKeys.filter((k) => !mfeKeys.includes(k))).toEqual([]);
    expect(hooked['billing.one'].filter((k) => !hooked['shell.one'].includes(k)).sort()).toEqual([...MFE_FIELDS].sort());
    telemetry.destroy();
  });

  it('without connectors, the collector sees no key beyond a shell record plus the three fields', async () => {
    const { telemetry } = setup({ connectors: [] });
    telemetry.start();
    telemetry.logEvent('shell.one');
    receive(telemetry, report('billing.one'));
    telemetry.destroy();
    const sent: TelemetryApiPayload = JSON.parse(fetchMock.mock.calls[0][1].body);
    const values = Object.fromEntries(sent.records.map((r) => [r.value.name, Object.keys(r.value)]));
    const shellSent = values['shell.one'];
    const mfeSent = values['billing.one'];
    expect(mfeSent.filter((k: string) => !shellSent.includes(k)).sort()).toEqual([...MFE_FIELDS].sort());
    expect(shellSent.filter((k: string) => !mfeSent.includes(k))).toEqual([]);
  });

  function clickInside(telemetryAutocapture = true) {
    const root = document.createElement('div');
    (root as unknown as Record<symbol, unknown>)[telemetryElementHookKey] = () => ({
      context: { context_service_name: 'billing', context_call_chain: ['billing'], context_service_version: '1' },
    });
    const button = document.createElement('button');
    button.textContent = 'Pay';
    root.appendChild(button);
    document.body.appendChild(root);
    if (telemetryAutocapture) button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }

  it('a click inside a microfrontend element is released in arrival order with the shell records', () => {
    const { telemetry, records } = setup({ autocapture: true });
    telemetry.start();
    telemetry.logEvent('shell.before');
    clickInside();
    receive(telemetry, report('billing.mid'));
    telemetry.logEvent('shell.after');
    telemetry.setConsent('granted');
    settle();
    const names = records
      .map((r) => r.name)
      .filter((n) => n === 'shell.before' || n === 'autocapture_click' || n === 'billing.mid' || n === 'shell.after');
    expect(names).toEqual(['shell.before', 'autocapture_click', 'billing.mid', 'shell.after']);
    telemetry.destroy();
  });

  it('the click record counted against the shell limit while held: 1000 shell records drop it', () => {
    const { telemetry, records } = setup({ autocapture: true });
    telemetry.start();
    clickInside();
    for (let i = 0; i < 1000; i += 1) telemetry.logEvent(`fill${i}`);
    telemetry.setConsent('granted');
    settle();
    expect(records.some((r) => r.name === 'autocapture_click')).toBe(false);
    expect(records.filter((r) => r.name.startsWith('fill'))).toHaveLength(1000);
    telemetry.destroy();
  });
});
