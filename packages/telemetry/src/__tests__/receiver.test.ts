// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-payload-schema (receiver half),
// -payload-check, -names, -data-cap, -namespace-owner, -attribution, -entry-isolation,
// -hidden-page, -after-destroy and -dev-notices (the receiver's notices).
import Ajv2020 from 'ajv/dist/2020';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector } from '../connectors/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { AFTER_START, receive, withProtocol } from './helpers/report';
import { createReceiverChecksState } from '../receiver/checks';
import { createReceiver } from '../receiver/receiver';
import { createErrorAllowance } from '../interaction/errorAllowance';
import { createInspector } from '../inspector/inspector';
import { telemetryReportPayloadSchema } from '../reporting/payloadSchema';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import * as gaps from './helpers/gapClient';
import { settle } from './helpers/settle';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
});

afterEach(() => {
  delete (document as unknown as Record<string, unknown>).visibilityState;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function spies() {
  return {
    info: vi.spyOn(console, 'info').mockImplementation(() => {}),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    log: vi.spyOn(console, 'log').mockImplementation(() => {}),
    group: vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {}),
    groupEnd: vi.spyOn(console, 'groupEnd').mockImplementation(() => {}),
  };
}

function setHidden() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
}

type Options = { buildKind?: BuildKind; collectorOnly?: boolean; start?: boolean; verbose?: boolean };

function client(options: Options = {}) {
  const records: TelemetryRecord[] = [];
  const flushes = vi.fn();
  const connector: TelemetryConnector = {
    onRecord: (record) => void records.push(record),
    onFlush: flushes,
  };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      consent: consentOptions(sharedAnswer(), { unsetCountsAsGranted: true }),
      url: 'https://collector.test/events',
      namespace: 'shell',
      // A client delivers one way: with collectorOnly it has no connector and the collector is on.
      connectors: options.collectorOnly ? [] : [connector],
      verbose: options.verbose,
    } as never,
    options.buildKind ?? 'production',
  );
  return { telemetry, records, flushes, started: options.start === false ? telemetry : telemetry.start() };
}

const entry = (over: Record<string, unknown> = {}) => ({
  kind: 'declared',
  name: 'billing.paid',
  time_produced: AFTER_START,
  ...over,
});
const payload = (over: Record<string, unknown> = {}) => ({
  namespace: 'billing',
  mfe_entry_id: 'entry-a',
  entries: [entry()],
  ...over,
});
const names = (records: TelemetryRecord[]) =>
  records.map((r) => r.name).filter((n) => n.startsWith('billing.'));
const posted = () => fetchMock.mock.calls.map(([, init]) => String((init as RequestInit).body)).join('');

describe('receiveReport result', () => {
  it('returns undefined and does not throw for a non-object payload', () => {
    spies();
    const { telemetry } = client();
    for (const bad of [null, undefined, 1, 'x', [], () => 1]) {
      expect(() => telemetry.receiveReport(bad)).not.toThrow();
      expect(telemetry.receiveReport(bad)).toBeUndefined();
    }
  });
});

describe('payload-schema, receiver half', () => {
  it('an unknown-kind entry passes the schema and is dropped by the receiver alone', () => {
    spies();
    const value = payload({ entries: [entry({ kind: 'future' }), entry({ name: 'billing.ok' })] });
    expect(new Ajv2020({ strict: false }).compile(telemetryReportPayloadSchema)(withProtocol(value, 0))).toBe(true);
    const { telemetry, records } = client();
    receive(telemetry, value);
    expect(names(records)).toEqual(['billing.ok']);
  });
});

describe('payload-check', () => {
  it.each([
    ['empty namespace', payload({ namespace: '' })],
    ['dotted namespace', payload({ namespace: 'a.b' })],
    ['reserved namespace', payload({ namespace: 'frontx' })],
    ['namespace of 65 characters', payload({ namespace: 'n'.repeat(65) })],
    ['no entry identity', payload({ mfe_entry_id: undefined })],
    ['entry identity of 257 characters', payload({ mfe_entry_id: 'e'.repeat(257) })],
    ['no entries', payload({ entries: [] })],
    ['101 entries', payload({ entries: Array.from({ length: 101 }, () => entry()) })],
  ])('refuses the whole payload: %s', (_label, value) => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, value);
    expect(names(records)).toEqual([]);
    telemetry.destroy();
    const collecting = client({ collectorOnly: true });
    receive(collecting.telemetry, value);
    collecting.telemetry.destroy();
    expect(posted()).not.toContain('billing.');
  });

  it('accepts a namespace of 64 and an entry identity of 256 characters', () => {
    spies();
    const ns = 'n'.repeat(64);
    const { telemetry, records } = client();
    receive(telemetry,
      payload({ namespace: ns, mfe_entry_id: 'e'.repeat(256), entries: [entry({ name: `${ns}.x` })] }),
    );
    expect(records.some((r) => r.name === `${ns}.x`)).toBe(true);
  });

  it.each(['Orders', 'orders.eu', '1orders'])('refuses the whole payload for the namespace %s', (ns) => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, payload({ namespace: ns, entries: [entry({ name: `${ns}.paid` })] }));
    expect(records.some((r) => r.name === `${ns}.paid`)).toBe(false);
  });

  it.each(['orders', 'acme-billing_2'])('accepts the namespace %s', (ns) => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, payload({ namespace: ns, entries: [entry({ name: `${ns}.paid` })] }));
    expect(records.some((r) => r.name === `${ns}.paid`)).toBe(true);
  });

  it('ignores unknown fields at payload and entry level', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, payload({ extra: 1, entries: [entry({ more: 2, context_user_id: 'x' })] }));
    const record = records.find((r) => r.name === 'billing.paid') as Record<string, unknown>;
    expect(record).toBeDefined();
    expect(record).not.toHaveProperty('extra');
    expect(record).not.toHaveProperty('more');
    expect(record).not.toHaveProperty('context_user_id');
    expect(record).not.toHaveProperty('kind');
    expect(record).not.toHaveProperty('mfe_entry_id');
  });
});

describe('names', () => {
  it('only the valid declared entry of a mixed payload reaches the connector', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry,
      payload({
        entries: [
          entry({ name: 'frontx.thing' }),
          entry({ name: 'page_view' }),
          entry({ name: 'session_start' }),
          entry({ name: 'autocapture_click' }),
          entry({ name: 'other.paid' }),
          entry({ kind: 'package', name: 'billing.paid' }),
          entry({ kind: 'weird' }),
          entry({ name: 'billing.valid' }),
        ],
      }),
    );
    expect(names(records)).toEqual(['billing.valid']);
  });

  it('a package-defined entry named in frontx is dropped, its siblings are not', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry,
      payload({ entries: [entry({ kind: 'package', name: 'frontx.x' }), entry({ name: 'billing.ok' })] }),
    );
    expect(names(records)).toEqual(['billing.ok']);
    expect(records.some((r) => r.name === 'frontx.x')).toBe(false);
  });

  it('a 128-character name is accepted and a 129-character one dropped', () => {
    spies();
    const ok = `billing.${'a'.repeat(120)}`;
    const long = `billing.${'a'.repeat(121)}`;
    const { telemetry, records } = client();
    receive(telemetry, payload({ entries: [entry({ name: long }), entry({ name: ok })] }));
    expect(names(records)).toEqual([ok]);
  });
});

describe('data-cap', () => {
  it('a date whose string conversion is replaced is copied as a plain date', () => {
    spies();
    const { telemetry, records } = client();
    const at = new Date('2030-01-01T00:00:00Z');
    at.toISOString = () => ({ toJSON: () => '', text: 'x'.repeat(5000) }) as never;
    receive(telemetry, payload({ entries: [entry({ data: { at } })] }));
    expect(records.find((r) => r.name === 'billing.paid')?.data).toEqual({ at: '2030-01-01T00:00:00.000Z' });
  });

  const bytes = (n: number) => ({ s: 'a'.repeat(n - 8) }); // {"s":""} is 8 bytes
  it('accepts exactly 2048 bytes and drops 2049, multi-byte included', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry,
      payload({
        entries: [
          entry({ name: 'billing.exact', data: bytes(2048) }),
          entry({ name: 'billing.over', data: bytes(2049) }),
          entry({ name: 'billing.multi', data: { s: 'é'.repeat(1020) } }),
          entry({ name: 'billing.multiover', data: { s: 'é'.repeat(1021) } }),
        ],
      }),
    );
    expect(names(records)).toEqual(['billing.exact', 'billing.multi']);
  });

  it('accepts an entry without data', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, payload());
    expect(names(records)).toEqual(['billing.paid']);
  });

  it('drops a nested Map larger than 2048 bytes once copied', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry,
      payload({ entries: [entry({ data: { m: new Map([['k', 'v'.repeat(3000)]]) } }), entry({ name: 'billing.ok' })] }),
    );
    expect(names(records)).toEqual(['billing.ok']);
  });

  it('drops cyclic and function data, never calls toJSON, and goes on', () => {
    spies();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const toJSON = vi.fn(() => ({}));
    const { telemetry, records } = client();
    receive(telemetry,
      payload({
        entries: [
          entry({ name: 'billing.cyc', data: cyclic }),
          entry({ name: 'billing.fn', data: { f: () => 1 } }),
          entry({ name: 'billing.json', data: { toJSON, a: 1 } }),
          entry({ name: 'billing.ok' }),
        ],
      }),
    );
    expect(names(records)).not.toContain('billing.cyc');
    expect(names(records)).not.toContain('billing.fn');
    expect(names(records)).toContain('billing.ok');
    expect(toJSON).not.toHaveBeenCalled();
  });
});

describe('namespace-owner', () => {
  it('refuses the shell namespace', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, payload({ namespace: 'shell', entries: [entry({ name: 'shell.x' })] }));
    expect(records.some((r) => r.name === 'shell.x')).toBe(false);
  });

  it('accepts entry A, refuses B, accepts A again', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, payload({ entries: [entry({ name: 'billing.a1' })] }));
    receive(telemetry, payload({ mfe_entry_id: 'entry-b', entries: [entry({ name: 'billing.b1' })] }));
    receive(telemetry, payload({ entries: [entry({ name: 'billing.a2' })] }));
    expect(names(records)).toEqual(['billing.a1', 'billing.a2']);
  });

  it('holds 64 claims at most', () => {
    spies();
    const { telemetry, records } = client();
    for (let i = 0; i < 64; i++) {
      receive(telemetry, payload({ namespace: `ns${i}`, entries: [entry({ name: `ns${i}.x` })] }));
    }
    receive(telemetry, payload({ namespace: 'ns64', entries: [entry({ name: 'ns64.x' })] }));
    receive(telemetry, payload({ namespace: 'ns3', entries: [entry({ name: 'ns3.y' })] }));
    expect(records.some((r) => r.name === 'ns64.x')).toBe(false);
    expect(records.some((r) => r.name === 'ns3.y')).toBe(true);
  });
});

describe('attribution', () => {
  it('the connector record carries the three fields, the shell id and the shell trigger time', () => {
    spies();
    const { telemetry, records } = client();
    const before = Date.now();
    receive(telemetry, payload({ entries: [entry({ time_produced: AFTER_START + 5 })] }));
    const record = records.find((r) => r.name === 'billing.paid');
    expect(record).toMatchObject({
      context_mfe_namespace: 'billing',
      context_mfe_produced_time: AFTER_START + 5,
      context_mfe_attribution: 'declared',
    });
    expect(record?.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(record?.time_triggered).toBeGreaterThanOrEqual(before);
    expect(record?.time_triggered).not.toBe(5);
  });

  it('an id or time_triggered in the entry changes neither', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, payload({ entries: [entry({ id: 'forged', time_triggered: 7 })] }));
    const record = records.find((r) => r.name === 'billing.paid');
    expect(record?.id).not.toBe('forged');
    expect(record?.time_triggered).not.toBe(7);
  });
});

describe('entry-isolation', () => {
  it('an entry that throws when it is read leaves the entries after it', () => {
    spies();
    const { telemetry, records } = client();
    // Completed first, since completing a payload reads each entry.
    const report = withProtocol(
      payload({ entries: [entry({ name: 'billing.first' }), entry(), entry({ name: 'billing.last' })] }),
      telemetry.reportContext().generation,
    );
    Object.defineProperty(report.entries, 1, {
      get: () => {
        throw new Error('unreadable');
      },
    });
    telemetry.receiveReport(report);
    expect(names(records)).toEqual(['billing.first', 'billing.last']);
  });

  it('a failing check and a throwing hook do not stop the rest', () => {
    spies();
    const { telemetry, records } = client();
    telemetry.plugin({
      name: 'bad-hook',
      setup: (ctx) =>
        ctx.addHook('event', (record) => {
          if (record.name === 'billing.third') throw new Error('hook failure');
        }),
    });
    telemetry.start();
    let result: unknown = 'unset';
    expect(() => {
      result = telemetry.receiveReport(
        withProtocol(
          payload({ entries: [entry({ name: 'billing.first' }), entry({ kind: 'weird' }), entry({ name: 'billing.third' })] }),
          telemetry.reportContext().generation,
        ),
      );
    }).not.toThrow();
    expect(result).toBeUndefined();
    expect(names(records)).toEqual(['billing.first', 'billing.third']);
  });
});

describe('hidden-page', () => {
  it('a hidden page gets one more flush', () => {
    spies();
    const { telemetry, flushes } = client();
    setHidden();
    flushes.mockClear();
    receive(telemetry, payload());
    expect(flushes).toHaveBeenCalledTimes(1);
  });

  // cpt-frontx-telemetry-algo-consent-gate-operation-queue (inst-q-defer-check)
  it('a report handed over inside a connector handler records nothing and asks for no flush; the next one arrives', () => {
    spies();
    const ref: { telemetry?: ReturnType<typeof client>['telemetry']; armed?: boolean } = {};
    const { telemetry, records, flushes } = client();
    ref.telemetry = telemetry;
    setHidden();
    flushes.mockClear();
    let depth = 0;
    let inHandler = 0;
    flushes.mockImplementation(() => {
      depth += 1;
      inHandler = Math.max(inHandler, depth);
      if (ref.armed !== true) {
        ref.armed = true;
        receive(telemetry, payload({ entries: [entry({ name: 'billing.inside' })] }));
      }
      depth -= 1;
    });
    receive(telemetry, payload());
    expect(flushes).toHaveBeenCalledTimes(1);
    expect(inHandler).toBe(1);
    receive(telemetry, payload({ entries: [entry({ name: 'billing.next' })] }));
    expect(names(records)).toEqual(['billing.paid', 'billing.next']);
    expect(flushes).toHaveBeenCalledTimes(2);
  });

  it('a record handler that hides the page while a report is recorded: the pass it asks for, then the one of the receiver', () => {
    spies();
    const { telemetry, records, flushes } = client();
    setHidden();
    flushes.mockClear();
    const push = records.push.bind(records);
    records.push = (...made) => {
      window.dispatchEvent(new Event('pagehide'));
      expect(flushes).not.toHaveBeenCalled();
      return push(...made);
    };
    receive(telemetry, payload());
    expect(names(records)).toEqual(['billing.paid']);
    expect(flushes).toHaveBeenCalledTimes(2);
  });

  it('without connectors, a hidden page gets an immediate collector post', () => {
    spies();
    const { telemetry } = client({ collectorOnly: true });
    setHidden();
    fetchMock.mockClear();
    receive(telemetry, payload());
    expect(posted()).toContain('billing.paid');
  });

  it('a visible page gets neither', () => {
    spies();
    const { telemetry, flushes } = client();
    flushes.mockClear();
    receive(telemetry, payload());
    expect(flushes).not.toHaveBeenCalled();
    const collecting = client({ collectorOnly: true });
    fetchMock.mockClear();
    receive(collecting.telemetry, payload());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a hidden page with no recorded entry gets neither', () => {
    spies();
    const { telemetry, flushes } = client();
    setHidden();
    flushes.mockClear();
    receive(telemetry, payload({ entries: [entry({ kind: 'weird' })] }));
    expect(flushes).not.toHaveBeenCalled();
  });
});

describe('after-destroy', () => {
  it('drops silently: nothing recorded or posted, console and logger silent', () => {
    const console_ = spies();
    const { telemetry, records } = client({ buildKind: 'development', verbose: true });
    telemetry.destroy();
    fetchMock.mockClear();
    for (const spy of Object.values(console_)) spy.mockClear();
    receive(telemetry, payload());
    receive(telemetry, null);
    expect(names(records)).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
    for (const spy of Object.values(console_)) expect(spy).not.toHaveBeenCalled();
  });

  it('before start: no connector gets it', () => {
    spies();
    const { telemetry, records } = client({ start: false });
    receive(telemetry, payload());
    expect(records).toEqual([]);
    telemetry.destroy();
  });

  it('before start, without connectors: queued for the collector, claim still made', () => {
    spies();
    const { telemetry } = client({ collectorOnly: true, start: false });
    receive(telemetry, payload());
    receive(telemetry, payload({ mfe_entry_id: 'entry-b', entries: [entry({ name: 'billing.b' })] }));
    telemetry.destroy();
    expect(posted()).toContain('billing.paid');
    expect(posted()).not.toContain('billing.b"');
  });
});

describe.each<BuildKind>(['development', 'production'])('dev-notices (%s)', (kind) => {
  const expected = kind === 'development' ? 1 : 0;
  it.each([
    ['namespace claim', payload({ namespace: 'shell', entries: [entry({ name: 'shell.x' })] })],
    ['long namespace', payload({ namespace: 'n'.repeat(65) })],
    ['long entry identity', payload({ mfe_entry_id: 'e'.repeat(257) })],
    ['long event name', payload({ entries: [entry({ name: `billing.${'a'.repeat(121)}` })] })],
    [
      'oversize data',
      payload({ entries: [entry({ name: 'billing.big', data: { s: 'a'.repeat(3000) } })] }),
    ],
  ])('%s: one notice in development, none in production', (_label, value) => {
    const { info } = spies();
    const { telemetry } = client({ buildKind: kind });
    info.mockClear();
    receive(telemetry, value);
    receive(telemetry, value);
    expect(info).toHaveBeenCalledTimes(expected);
  });
});

describe('hidden-page, counted by records', () => {
  function receiverWith(record: () => unknown) {
    const logError = vi.fn();
    const requestFlush = vi.fn();
    const drainNow = vi.fn();
    const receiveChecked = createReceiver({
      checks: createReceiverChecksState({
        shellNamespace: 'shell',
        inspector: createInspector('production'),
        logger: { logError },
        buildKind: 'production',
      }),
      logger: { logError },
      isDestroyed: () => false,
      record: record as never,
      requestFlush,
      drainNow,
      mfeAllowance: createErrorAllowance(),
      recordWillBeDropped: () => false,
      generation: () => 0,
    });
    return { receiveChecked, requestFlush, drainNow };
  }

  it('makes no flush or drain call when no entry produced a record', () => {
    spies();
    setHidden();
    const { receiveChecked, requestFlush, drainNow } = receiverWith(() => undefined);
    receiveChecked(withProtocol(payload(), 0));
    expect(requestFlush).not.toHaveBeenCalled();
    expect(drainNow).not.toHaveBeenCalled();
  });

  it('makes one flush and one drain call when an entry produced a record', () => {
    spies();
    setHidden();
    const { receiveChecked, requestFlush, drainNow } = receiverWith(() => ({ id: 'r' }));
    receiveChecked(withProtocol(payload(), 0));
    expect(requestFlush).toHaveBeenCalledTimes(1);
    expect(drainNow).toHaveBeenCalledTimes(1);
  });
});

describe('logEvent and the microfrontend fields', () => {
  it('removes context_mfe_* from caller-supplied overrides', () => {
    spies();
    const { telemetry, records } = client();
    telemetry.logEvent({
      name: 'shell.thing',
      context_mfe_namespace: 'billing',
      context_mfe_produced_time: 5,
      context_mfe_attribution: 'declared',
    } as never);
    const record = records.find((r) => r.name === 'shell.thing');
    expect(record).toBeDefined();
    expect(record).not.toHaveProperty('context_mfe_namespace');
    expect(record).not.toHaveProperty('context_mfe_produced_time');
    expect(record).not.toHaveProperty('context_mfe_attribution');
  });

  it('still stamps a record that came through the receiver', () => {
    spies();
    const { telemetry, records } = client();
    receive(telemetry, payload());
    expect(records.find((r) => r.name === 'billing.paid')).toMatchObject({
      context_mfe_namespace: 'billing',
      context_mfe_attribution: 'declared',
    });
  });
});

// Each case passes on the code as it is and fails when the one behaviour it names is removed.
describe('behaviour that mutation testing found unguarded', () => {
  gaps.setup();

  it('a throwing hook does not lose a microfrontend entry', () => {
    const client = gaps.make();
    gaps.hook(client, 'event', (record) => {
      if (record.name === 'billing.a') {
        throw new Error('hook');
      }
    });
    client.start();
    client.receiveReport(gaps.report([gaps.entry('billing.a')]));
    expect(gaps.has('billing.a')).toBe(true);
  });

  it('a payload that throws when it is read does not throw to the caller', () => {
    const client = gaps.make().start();
    const unreadable = new Proxy(
      {},
      {
        get() {
          throw new Error('x');
        },
        getPrototypeOf() {
          throw new Error('x');
        },
        ownKeys() {
          throw new Error('x');
        },
      },
    );
    expect(() => client.receiveReport(unreadable)).not.toThrow();
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => {
      throw new Error('x');
    });
    expect(() => client.receiveReport(gaps.report([gaps.entry('billing.a')]))).not.toThrow();
  });

  it('a name that only starts with the namespace is refused', () => {
    gaps.make()
      .start()
      .receiveReport(gaps.report([gaps.entry('billingx.paid')]));
    expect(gaps.has('billingx.paid')).toBe(false);
  });

  it('an entry whose fields throw does not stop the rest of the payload', () => {
    const broken = Object.defineProperty({}, 'kind', {
      enumerable: true,
      get() {
        throw new Error('x');
      },
    });
    gaps.make()
      .start()
      .receiveReport(gaps.report([broken, gaps.entry('billing.b')]));
    expect(gaps.has('billing.b')).toBe(true);
  });

  it('a destroy from a hook stops the payload', () => {
    const client = gaps.make();
    let seen = 0;
    gaps.hook(client, 'event', (record) => {
      if (record.name.startsWith('billing.')) {
        seen += 1;
        client.destroy();
      }
    });
    client.start();
    client.receiveReport(gaps.report([gaps.entry('billing.a'), gaps.entry('billing.b')]));
    expect(seen).toBe(1);
    expect(gaps.errors().filter((text) => text.includes('has been destroyed'))).toHaveLength(1);
  });

  it('a denial that ends in the middle of a payload drops the entries after it', () => {
    const client = gaps.make();
    gaps.state.on = (what) => {
      if (what.startsWith('billing.a')) {
        client.setConsent('denied');
        client.setConsent('granted');
      }
    };
    client.start();
    client.receiveReport(gaps.report([gaps.entry('billing.a'), gaps.entry('billing.b')]));
    settle();
    expect(gaps.has('billing.b')).toBe(false);
  });

  it('data too wide to copy is dropped, also when its JSON is small', () => {
    const wide = Object.fromEntries(Array.from({ length: 2049 }, (_, index) => [`k${index}`, undefined]));
    gaps.make()
      .start()
      .receiveReport(gaps.report([gaps.entry('billing.a', { data: wide })]));
    expect(gaps.has('billing.a')).toBe(false);
  });

  it('each entry refused for a taken namespace gets its own notice', () => {
    const client = gaps.make({}, {}, 'development').start();
    for (const id of ['a', 'b', 'c']) {
      client.receiveReport(gaps.report([gaps.entry('billing.a')], id));
    }
    expect(gaps.infos('is held by')).toHaveLength(2);
  });
});
