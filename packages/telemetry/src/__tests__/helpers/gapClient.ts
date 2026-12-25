// A small client set-up for cases that hold one behaviour in place each: a client with one
// connector whose calls go to one log, a consent source the case can change, and payload builders.
// A describe block calls `setup()` once; the cases then read and change `state`.
import { afterEach, beforeEach, vi } from 'vitest';
import type { BuildKind } from '../../build-kind/kind';
import { createIdentifierStore } from '../../managers/identifierStore';
import { createTelemetryWithBuildKind } from '../../services/telemetry';
import type { TelemetryRecord } from '../../utils/eventTypes';
import type { TelemetryConfig, TelemetryConsentSnapshot, TelemetryPlugin, TelemetryPluginContext } from '../../utils/types';
import { normalizeOptions } from '../../utils/utils';
import { AFTER_START, withProtocol } from './report';
import { storageStandIn } from './storageStandIn';

export type Client = ReturnType<typeof createTelemetryWithBuildKind>;
export type Made = TelemetryRecord;
type HookName = Parameters<TelemetryPluginContext['addHook']>[0];

const base = { appName: 'a', appVersion: '1', autocapture: false, navigationCapture: false };
const built: Client[] = [];

/** What a case reads and changes: the connector's call log, the source's answer, and a callback run on each call. */
export const state: { log: string[]; answer: string; on: (what: string) => void } = {
  log: [],
  answer: 'granted',
  on: () => {},
};

const dataField = (record: Readonly<TelemetryRecord>, key: string): unknown =>
  (record.data as Record<string, unknown> | undefined)?.[key];

export function make(more: object = {}, consent: object = {}, kind: BuildKind = 'production'): Client {
  const say = (what: string) => {
    state.log.push(what);
    state.on(what);
  };
  let stored = { revocation: '', reset: '' };
  const config = {
    ...base,
    verbose: true,
    // The source gives `state.answer` with this client's markers, and the client's writes change both.
    consent: {
      consentSource: () => ({ ...stored, state: state.answer }),
      consentWriter: ({ state: next, ...markers }: TelemetryConsentSnapshot) => {
        state.answer = next;
        stored = markers;
      },
      ...consent,
    },
    connectors: [
      {
        onRecord: (record: Readonly<TelemetryRecord>) => {
          if (record.name !== 'session_start') {
            say(`${record.name}:${String(dataField(record, 'error_kind') ?? record.context_user_id)}`);
          }
        },
        onIdentityChange: (id: unknown) => say(`id:${String(id)}`),
        onConsentChange: (consentState: string) => say(consentState),
        onFlush: () => say('flush'),
      },
    ],
    ...more,
  } as unknown as TelemetryConfig;
  const client = createTelemetryWithBuildKind(config, kind);
  built.push(client);
  return client;
}

export const plugin = (run: (context: TelemetryPluginContext) => void): TelemetryPlugin => ({ name: 'p', setup: run });
export const hook = (client: Client, name: HookName, fn: (record: TelemetryRecord) => void) =>
  client.plugin(plugin((context) => context.addHook(name, fn as never)));
export const entry = (name: string, more: object = {}) => ({
  kind: 'declared',
  name,
  time_produced: AFTER_START,
  ...more,
});
export const packageEntry = (name: string, data: object) => entry(name, { kind: 'package', data });
/** A payload whose entries carry the current generation of the client `make` built last. */
export const report = (entries: unknown[], id = 'e') => {
  const client = built[built.length - 1];
  if (client === undefined) {
    throw new Error('report: no client was made');
  }
  return withProtocol({ namespace: 'billing', mfe_entry_id: id, entries }, client.reportContext().generation);
};
export const errors = () => vi.mocked(console.error).mock.calls.map((call) => String(call[0]));
export const infos = (text: string) => vi.mocked(console.info).mock.calls.filter((call) => String(call[0]).includes(text));
export const has = (name: string) => state.log.some((line) => line.startsWith(`${name}:`));
export const hide = () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
};

/** An identifier store of a client with connectors, on a storage stand-in and fake timers. */
export function store() {
  const stand = storageStandIn();
  vi.stubGlobal('localStorage', stand.storage);
  vi.useFakeTimers();
  const identifiers = createIdentifierStore({
    config: normalizeOptions(base),
    logger: { logError: vi.fn() },
    followsConsent: true,
  });
  // The markers the client gives at the read at start, before the store's start.
  identifiers.markers({ revocation: 'r0', reset: 'x0' }, false);
  return { identifiers, data: stand.data };
}

/** Registers the set-up and clean-up for the describe block it is called in. */
export function setup(): void {
  beforeEach(() => {
    vi.useRealTimers();
    vi.stubGlobal('localStorage', storageStandIn().storage);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
    state.log = [];
    state.answer = 'granted';
    state.on = () => {};
    for (const method of ['log', 'info', 'warn', 'error', 'groupCollapsed', 'groupEnd'] as const) {
      vi.spyOn(console, method).mockImplementation(() => {});
    }
  });
  afterEach(() => {
    state.on = () => {};
    for (const client of built.splice(0)) {
      try {
        client.destroy();
      } catch {
        // A case that makes destroy throw has asserted on it already.
      }
    }
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
}
