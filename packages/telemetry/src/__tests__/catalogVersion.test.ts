// Verifies cpt-frontx-telemetry-dod-declared-events-catalog-version (the client's `catalogVersion`
// on records made through the typed record call) and
// cpt-frontx-telemetry-dod-microfrontend-reporting-catalog-version (the reporter's option on every
// payload, the receiver's stamp on the payload's declared entries, and the payload schema).
import Ajv2020 from 'ajv/dist/2020';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import { createTelemetryReporter } from '../reporter';
import { telemetryReportPayloadSchema } from '../reporting/payloadSchema';
import type { TelemetryReportPayload } from '../reporting/payload';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConfig } from '../utils/types';
import { normalizeCatalogVersion } from '../utils/utils';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { AFTER_START, generationZero, receive, withProtocol } from './helpers/report';

let infos: MockInstance<(...args: unknown[]) => void>;

beforeEach(() => {
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  infos = vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const catalogNotices = () =>
  infos.mock.calls.map((call) => String(call[0])).filter((line) => /catalog ?version/i.test(line) && line.includes('32'));

type Catalog = { 'shop.opened': { page: string } };

function client(catalogVersion?: unknown, build: BuildKind = 'production') {
  const received: TelemetryRecord[] = [];
  const telemetry = createTelemetryWithBuildKind<Catalog>(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      namespace: 'shop',
      connectors: [{ onRecord: (record) => void received.push(record as TelemetryRecord) }],
      consent: consentOptions(sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' })),
      ...(catalogVersion === undefined ? {} : { catalogVersion }),
    } as TelemetryConfig<Catalog>,
    build,
  ).start();
  const byName = (name: string) => received.filter((record) => record.name === name);
  return { telemetry, received, byName };
}

describe('the catalog version of the shell', () => {
  it('a typed record carries it; a dialog and a logEvent record do not', () => {
    const c = client('2025.06');
    c.telemetry.record('shop.opened', { page: 'home' });
    c.telemetry.recordDialogOpened('edit');
    c.telemetry.logEvent('plain');
    expect(c.byName('shop.opened')[0]).toMatchObject({ context_catalog_version: '2025.06' });
    expect(c.byName('frontx.dialog_opened')[0]).not.toHaveProperty('context_catalog_version');
    expect(c.byName('plain')[0]).not.toHaveProperty('context_catalog_version');
    c.telemetry.destroy();
  });

  it('a client without the option stamps nothing', () => {
    const c = client();
    c.telemetry.record('shop.opened', { page: 'home' });
    expect(c.byName('shop.opened')[0]).not.toHaveProperty('context_catalog_version');
    c.telemetry.destroy();
  });

  it('the identifier and the trigger time are applied after it', () => {
    const c = client('v1');
    c.telemetry.record('shop.opened', { page: 'home' });
    const record = c.byName('shop.opened')[0] as TelemetryRecord;
    expect(typeof record.id).toBe('string');
    expect(typeof record.time_triggered).toBe('number');
    c.telemetry.destroy();
  });

  it.each<[BuildKind, number]>([
    ['development', 1],
    ['production', 0],
  ])('32 characters are carried and 33 are left off, with %s build showing %i notice', (build, count) => {
    const ok = client('a'.repeat(32), build);
    ok.telemetry.record('shop.opened', { page: 'home' });
    expect(ok.byName('shop.opened')[0]).toMatchObject({ context_catalog_version: 'a'.repeat(32) });
    expect(catalogNotices()).toHaveLength(0);
    const long = client('a'.repeat(33), build);
    long.telemetry.record('shop.opened', { page: 'home' });
    long.telemetry.record('shop.opened', { page: 'again' });
    expect(long.byName('shop.opened').every((record) => !('context_catalog_version' in record))).toBe(true);
    expect(catalogNotices()).toHaveLength(count);
    ok.telemetry.destroy();
    long.telemetry.destroy();
  });

  it.each([
    ['absent', undefined, { version: undefined, tooLong: false }],
    ['an empty string', '', { version: '', tooLong: false }],
    ['a number, which the type refuses', 7, { version: undefined, tooLong: false }],
    ['null', null, { version: undefined, tooLong: false }],
    ['a string of 33 characters', 'b'.repeat(33), { version: undefined, tooLong: true }],
  ])('the option read once: %s', (_label, value, expected) => {
    expect(normalizeCatalogVersion(value)).toEqual(expected);
  });

  it('a version with control characters is stamped as given, by the shell and by the receiver', () => {
    const control = 'v\u0000\n\t7';
    const c = client(control);
    c.telemetry.record('shop.opened', { page: 'home' });
    expect(c.byName('shop.opened')[0]).toMatchObject({ context_catalog_version: control });
    c.telemetry.receiveReport(
      withProtocol(
        {
          namespace: 'mfe',
          mfe_entry_id: 'mfe-entry',
          entries: [{ kind: 'declared', name: 'mfe.opened', data: {}, time_produced: AFTER_START, page: null }],
          catalog_version: control,
        },
        c.telemetry.reportContext().generation,
      ),
    );
    expect(c.byName('mfe.opened')[0]).toMatchObject({ context_catalog_version: control });
    c.telemetry.receiveReport(
      withProtocol(
        {
          namespace: 'mfe',
          mfe_entry_id: 'mfe-entry',
          entries: [{ kind: 'declared', name: 'mfe.opened', data: {}, time_produced: AFTER_START, page: null }],
          catalog_version: '',
        },
        c.telemetry.reportContext().generation,
      ),
    );
    expect(c.byName('mfe.opened')[1]).toMatchObject({ context_catalog_version: '' });
    c.telemetry.destroy();
  });

  it('a non-string option stamps nothing; an empty string is a string of at most 32 characters and is stamped', () => {
    const number = client(7);
    number.telemetry.record('shop.opened', { page: 'home' });
    expect(number.byName('shop.opened')[0]).not.toHaveProperty('context_catalog_version');
    const empty = client('');
    empty.telemetry.record('shop.opened', { page: 'home' });
    expect(empty.byName('shop.opened')[0]).toMatchObject({ context_catalog_version: '' });
    number.telemetry.destroy();
    empty.telemetry.destroy();
  });
});

describe('the catalog version of a microfrontend', () => {
  function reporter(catalogVersion?: string) {
    const sent: TelemetryReportPayload[] = [];
    const created = createTelemetryReporter<{ 'mfe.opened': Record<string, never> }>({
      namespace: 'mfe',
      entryId: 'mfe-entry',
      send: (payload) => void sent.push(payload),
      acceptsReportsSource: (listener) => listener(true),
      reportContext: generationZero,
      ...(catalogVersion === undefined ? {} : { catalogVersion }),
    });
    return { created, sent };
  }

  it('the reporter puts it on every payload, and leaves the field off without the option', () => {
    const withVersion = reporter('v7');
    withVersion.created.record('mfe.opened', {});
    withVersion.created.flush();
    withVersion.created.recordDialogOpened('edit');
    withVersion.created.flush();
    expect(withVersion.sent.map((payload) => payload.catalog_version)).toEqual(['v7', 'v7']);
    const without = reporter();
    without.created.record('mfe.opened', {});
    without.created.flush();
    expect(without.sent[0]).not.toHaveProperty('catalog_version');
    withVersion.created.dispose();
    without.created.dispose();
  });

  const entry = (kind: 'declared' | 'package', name: string, data: Record<string, unknown> = {}) => ({
    kind,
    name,
    data,
    time_produced: AFTER_START,
    page: null,
  });
  const payload = (extra: Record<string, unknown>) => ({
      namespace: 'mfe',
      mfe_entry_id: 'mfe-entry',
      entries: [entry('declared', 'mfe.opened'), entry('package', 'frontx.dialog_opened', { dialog_id: 'edit' })],
      ...extra,
    });

  it('the receiver stamps a declared entry and no dialog entry of the payload', () => {
    const c = client();
    receive(c.telemetry, payload({ catalog_version: 'v7' }));
    expect(c.byName('mfe.opened')[0]).toMatchObject({ context_catalog_version: 'v7' });
    expect(c.byName('frontx.dialog_opened')[0]).not.toHaveProperty('context_catalog_version');
    c.telemetry.destroy();
  });

  it.each([
    ['no field', {}],
    ['a number', { catalog_version: 7 }],
    ['null', { catalog_version: null }],
  ])('a payload with %s gives no version', (_label, extra) => {
    const c = client();
    receive(c.telemetry, payload(extra));
    expect(c.byName('mfe.opened')).toHaveLength(1);
    expect(c.byName('mfe.opened')[0]).not.toHaveProperty('context_catalog_version');
    c.telemetry.destroy();
  });

  it('a version of 32 characters is stamped, and the shell catalog version is not used for it', () => {
    const c = client('shell-version');
    receive(c.telemetry, payload({ catalog_version: 'c'.repeat(32) }));
    receive(c.telemetry, payload({}));
    expect(c.byName('mfe.opened').map((record) => record.context_catalog_version)).toEqual(['c'.repeat(32), undefined]);
    c.telemetry.destroy();
  });

  it('a version of 33 characters is left off, the records are delivered, and two payloads of one namespace give one notice', () => {
    const c = client(undefined, 'development');
    receive(c.telemetry, payload({ catalog_version: 'c'.repeat(33) }));
    receive(c.telemetry, payload({ catalog_version: 'd'.repeat(40) }));
    expect(c.byName('mfe.opened')).toHaveLength(2);
    expect(c.byName('mfe.opened').every((record) => !('context_catalog_version' in record))).toBe(true);
    const lines = catalogNotices();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"mfe"');
    c.telemetry.destroy();
  });

  it('the production build shows no such notice', () => {
    const c = client(undefined, 'production');
    receive(c.telemetry, payload({ catalog_version: 'c'.repeat(33) }));
    expect(catalogNotices()).toEqual([]);
    c.telemetry.destroy();
  });

  it('the exported schema accepts a payload with catalog_version, of any length, and one without it', () => {
    const validate = new Ajv2020({ strict: false }).compile(telemetryReportPayloadSchema);
    expect(validate(withProtocol(payload({ catalog_version: 'v7' }), 0))).toBe(true);
    expect(validate(withProtocol(payload({ catalog_version: 'x'.repeat(100) }), 0))).toBe(true);
    expect(validate(withProtocol(payload({}), 0))).toBe(true);
    expect(validate(withProtocol(payload({ catalog_version: 7 }), 0))).toBe(false);
  });
});
