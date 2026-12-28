import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector } from '../connectors/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import * as gaps from './helpers/gapClient';

type ShellCatalog = {
  'shell.menu_opened': { menu: string };
};

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function capturing(records: TelemetryRecord[]): TelemetryConnector {
  return { onRecord: (record) => void records.push(record) };
}

function quietConsole() {
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'groupEnd').mockImplementation(() => {});
}

describe.each<BuildKind>(['production', 'development'])('typed record (%s build)', (buildKind) => {
  function client(records: TelemetryRecord[]) {
    const telemetry = createTelemetryWithBuildKind<ShellCatalog>(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        consent: consentOptions(sharedAnswer(), { unsetCountsAsGranted: true }),
        url: 'https://collector.test/events',
        namespace: 'shell',
        connectors: [capturing(records)],
      },
      buildKind,
    );
    return telemetry;
  }

  it('returns undefined, not a promise', () => {
    quietConsole();
    const records: TelemetryRecord[] = [];
    const telemetry = client(records).start();
    onTestFinished(() => telemetry.destroy());

    const result: unknown = telemetry.record('shell.menu_opened', { menu: 'main' });

    expect(result).toBeUndefined();
  });

  it('its record carries an SDK-assigned id and time_triggered', () => {
    quietConsole();
    const records: TelemetryRecord[] = [];
    const telemetry = client(records).start();
    onTestFinished(() => telemetry.destroy());

    telemetry.record('shell.menu_opened', { menu: 'main' });

    const record = records.find((r) => r.name === 'shell.menu_opened');
    expect(record).toBeDefined();
    expect(typeof record?.id).toBe('string');
    expect(record?.id).not.toBe('');
    expect(typeof record?.time_triggered).toBe('number');
    expect(record?.data).toEqual({ menu: 'main' });
  });

  it('a throwing event hook does not stop the record reaching the connector', () => {
    quietConsole();
    const records: TelemetryRecord[] = [];
    const telemetry = client(records);
    telemetry.plugin({
      name: 'bad-hook',
      setup: (ctx) =>
        ctx.addHook('event', (record) => {
          // Only the typed record's enrichment throws; the shipped session_start keeps working.
          if (record.name === 'shell.menu_opened') throw new Error('hook failure');
        }),
    });
    telemetry.start();

    expect(() => telemetry.record('shell.menu_opened', { menu: 'main' })).not.toThrow();
    expect(records.map((r) => r.name)).toContain('shell.menu_opened');

    telemetry.destroy();
  });

  it('drops silently after destroy', () => {
    quietConsole();
    const records: TelemetryRecord[] = [];
    const telemetry = client(records).start();
    telemetry.destroy();
    records.length = 0;

    expect(() => telemetry.record('shell.menu_opened', { menu: 'main' })).not.toThrow();
    expect(telemetry.record('shell.menu_opened', { menu: 'main' })).toBeUndefined();
    expect(records).toEqual([]);
  });
});

describe('contained enrichment notice (development build)', () => {
  it('a hook throwing a value with no string form keeps the record and shows one notice', () => {
    quietConsole();
    const info = vi.mocked(console.info);
    const records: TelemetryRecord[] = [];
    const telemetry = createTelemetryWithBuildKind<ShellCatalog>(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        consent: consentOptions(sharedAnswer(), { unsetCountsAsGranted: true }),
        url: 'https://collector.test/events',
        namespace: 'shell',
        connectors: [capturing(records)],
      },
      'development',
    );
    telemetry.plugin({
      name: 'unprintable-hook',
      setup: (ctx) =>
        ctx.addHook('event', (record) => {
          if (record.name === 'shell.menu_opened') throw Object.create(null);
        }),
    });
    telemetry.start();

    expect(() => telemetry.record('shell.menu_opened', { menu: 'one' })).not.toThrow();
    expect(() => telemetry.record('shell.menu_opened', { menu: 'two' })).not.toThrow();

    expect(records.filter((r) => r.name === 'shell.menu_opened')).toHaveLength(2);
    const notices = info.mock.calls.filter(([message]) =>
      String(message).includes('An "event" enrichment hook threw'),
    );
    expect(notices).toHaveLength(1);

    telemetry.destroy();
  });
});

// Each case passes on the code as it is and fails when the one behaviour it names is removed.
describe('behaviour that mutation testing found unguarded', () => {
  gaps.setup();

  it('each failing event hook gets one notice, and a failure in logEvent uses none', () => {
    const client = gaps.make({ namespace: 'shell' }, {}, 'development');
    client.plugin(
      gaps.plugin((context) => {
        for (const message of ['first', 'second']) {
          context.addHook('event', ((record: gaps.Made) => {
            if (record.name.startsWith('shell.')) {
              throw new Error(message);
            }
          }) as never);
        }
      }),
    );
    client.start();
    expect(() => client.logEvent('shell.b')).toThrow('first');
    expect(gaps.infos('hook threw')).toHaveLength(0);
    const record = client.record as (name: string, data: object) => void;
    record('shell.a', { n: 1 });
    record('shell.a', { n: 2 });
    expect(gaps.infos('hook threw')).toHaveLength(2);
  });
});
