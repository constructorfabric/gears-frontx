import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConsentGate, createGateStage } from '../connectors/consentGate';
import { createConnectorDispatch } from '../connectors/dispatch';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createInspector } from '../inspector/inspector';
import { createUserInfoManager } from '../managers/userInfo';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConsentOptions } from '../utils/types';

const rec = (n: number, extra: object = {}) => Object.freeze({ name: `r${n}`, ...extra }) as never;

function make(kind: BuildKind = 'development', consent?: { unsetCountsAsGranted?: boolean }) {
  // The notice is observed where the dev inspector writes it; production writes nothing.
  const notice = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  const inspector = createInspector(kind);
  const gate = createConsentGate({ consent, inspector });
  return { gate, notice };
}

function plainDeps(overrides: Record<string, unknown> = {}) {
  return {
    dispatchRecord: () => undefined,
    dispatchConsentChange: () => undefined,
    dispatchIdentityChange: () => undefined,
    isDispatchOpen: () => true,
    logger: { logError: vi.fn() },
    isDestroyed: () => false,
    userInfo: { identify: () => undefined, clear: () => undefined },
    ...overrides,
  };
}

afterEach(() => vi.restoreAllMocks());

describe('consent gate: effective state', () => {
  it.each([
    [false, 'unknown'],
    [true, 'granted'],
  ])('never set, unsetCountsAsGranted=%s -> %s', (flag, expected) => {
    expect(make('development', { unsetCountsAsGranted: flag }).gate.testHooks.effectiveState()).toBe(expected);
  });

  it.each([
    [false, 'unknown', 'unknown'],
    [true, 'unknown', 'granted'],
    [false, 'granted', 'granted'],
    [true, 'granted', 'granted'],
    [false, 'denied', 'denied'],
    [true, 'denied', 'denied'],
  ] as const)('unsetCountsAsGranted=%s, set %s -> %s', (flag, set, expected) => {
    const { gate } = make('development', { unsetCountsAsGranted: flag });
    gate.testHooks.setState(set);
    expect(gate.testHooks.effectiveState()).toBe(expected);
  });
});

describe('consent gate: hold', () => {
  it('keeps FIFO order and bounds at 1000, dropping the oldest', () => {
    const { gate } = make();
    for (let i = 0; i < 1001; i++) gate.testHooks.holdAdd(rec(i));
    expect(gate.accessor.shellLimitSize()).toBe(1000);
    const held = gate.testHooks.heldRecords();
    expect(held[0]).toMatchObject({ name: 'r1' });
    expect(held[999]).toMatchObject({ name: 'r1000' });
    expect(held.some((r) => (r as { name: string }).name === 'r0')).toBe(false);
  });

  it('shows one development notice only', () => {
    const { gate, notice } = make('development');
    for (let i = 0; i < 1001; i++) gate.testHooks.holdAdd(rec(i));
    expect(notice).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 999; i++) gate.testHooks.holdAdd(rec(i));
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it('shows no notice in a production build', () => {
    const { gate, notice } = make('production');
    for (let i = 0; i < 2000; i++) gate.testHooks.holdAdd(rec(i));
    expect(gate.accessor.shellLimitSize()).toBe(1000);
    expect(notice).not.toHaveBeenCalled();
  });
});

describe('consent gate: re-grant removal', () => {
  const fields = {
    context_user_id: 'u',
    context_user_distinct_id: 'd',
    context_user_email: 'e',
    context_user_username: 'n',
    context_user_first_name: 'f',
    context_user_last_name: 'l',
  };

  it('returns the same object while the marker is lowered', () => {
    const { gate } = make();
    const copy = rec(1, fields);
    expect(gate.testHooks.removeUserFields(copy)).toBe(copy);
  });

  it('removes the six fields, keeps the rest, nested refs and freezes', () => {
    const { gate } = make();
    const nested = Object.freeze({ k: 1 });
    const copy = Object.freeze({ name: 'x', ...fields, context_user_data: nested, other: nested }) as never;
    gate.testHooks.raise();
    const result = gate.testHooks.removeUserFields(copy) as Record<string, unknown>;
    expect(Object.keys(result).sort()).toEqual(['context_user_data', 'name', 'other']);
    expect(result.context_user_data).toBe(nested);
    expect(result.other).toBe(nested);
    expect(Object.isFrozen(result)).toBe(true);
  });
});

describe('consent gate: re-grant marker', () => {
  it('starts lowered, raises on raise(), lowers only on a set identity', () => {
    const { gate } = make();
    expect(gate.accessor.marker()).toBe(false);
    gate.testHooks.setState('denied');
    expect(gate.accessor.marker()).toBe(false);
    gate.testHooks.raise();
    expect(gate.accessor.marker()).toBe(true);
    gate.testHooks.setState('granted');
    expect(gate.accessor.marker()).toBe(true);
    gate.testHooks.lower(undefined);
    expect(gate.accessor.marker()).toBe(true);
    gate.testHooks.lower('user-1');
    expect(gate.accessor.marker()).toBe(false);
  });

  it('accessor exposes held and kept identity (empty at start)', () => {
    const { gate } = make();
    expect(gate.accessor.heldIdentity()).toBeUndefined();
    expect(gate.accessor.keptIdentity()).toBeUndefined();
  });
});

describe('consent gate: apply rules', () => {
  function rules(consent?: { unsetCountsAsGranted?: boolean; holdWhileUnknown?: boolean }) {
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const gate = createConsentGate({ consent, inspector: createInspector('development') });
    const received: unknown[] = [];
    const connector = { onRecord: (r: unknown) => void received.push(r) };
    const logger = { logError: vi.fn() };
    let destroyed = false;
    const stage = createGateStage(
      [connector],
      (frozen) => connector.onRecord(frozen),
      logger,
      gate,
      () => destroyed,
    );
    return { gate, stage, received, logger, destroy: () => (destroyed = true) };
  }
  const plain = () => ({ name: 'e', data: { a: [1, { b: 2 }] }, context_user_id: 'u1' }) as never;
  const uncopyable = () => ({ name: 'e', data: { f: () => 1 } }) as never;

  it('unknown with holding on: nothing reaches the connector and the hold grows', () => {
    const { gate, stage, received } = rules();
    stage(plain());
    stage(plain());
    expect(received).toHaveLength(0);
    expect(gate.accessor.shellLimitSize()).toBe(2);
  });

  it.each([
    ['denied', undefined],
    ['unknown, holding off', { holdWhileUnknown: false }],
  ] as const)('%s: drops without copying', (label, consent) => {
    const { gate, stage, received, logger } = rules(consent);
    if (label === 'denied') gate.testHooks.setState('denied');
    stage(uncopyable());
    stage(plain());
    expect(logger.logError).not.toHaveBeenCalled();
    expect(received).toHaveLength(0);
    expect(gate.accessor.shellLimitSize()).toBe(0);
  });

  it('granted passes exactly one deeply frozen copy', () => {
    const { gate, stage, received } = rules();
    gate.testHooks.setState('granted');
    const original = plain() as { data: { a: unknown[] } };
    stage(original as never);
    expect(received).toHaveLength(1);
    const copy = received[0] as { data: { a: [number, object] } };
    expect(copy).not.toBe(original);
    expect(copy).toEqual(original);
    expect(Object.isFrozen(copy)).toBe(true);
    expect(Object.isFrozen(copy.data.a[1])).toBe(true);
    expect(gate.accessor.shellLimitSize()).toBe(0);
  });

  it.each(['granted', 'unknown'] as const)('%s: an uncopyable record logs once and reaches no one', (s) => {
    const { gate, stage, received, logger } = rules();
    if (s === 'granted') gate.testHooks.setState('granted');
    stage(uncopyable());
    expect(logger.logError).toHaveBeenCalledTimes(1);
    expect(received).toHaveLength(0);
    expect(gate.accessor.shellLimitSize()).toBe(0);
  });

  it('marker raised: passed and held copies have no user fields', () => {
    const { gate, stage, received } = rules();
    gate.testHooks.setState('denied');
    gate.testHooks.raise();
    expect(gate.accessor.marker()).toBe(true);
    gate.testHooks.setState('unknown');
    stage(plain());
    const held = gate.testHooks.heldRecords()[0] as Record<string, unknown>;
    expect(held).not.toHaveProperty('context_user_id');
    gate.testHooks.setState('granted');
    stage(plain());
    expect(received[0]).not.toHaveProperty('context_user_id');
    expect(received[0]).toHaveProperty('name', 'e');
  });

  it('lifecycle destroyed but gate open: a record is still handled by the rules', () => {
    const { stage, received, destroy } = rules({ unsetCountsAsGranted: true });
    destroy();
    stage(plain());
    expect(received).toHaveLength(1);
  });

  it('closed gate: nothing is copied, held or passed', () => {
    const { gate, stage, received, logger } = rules({ unsetCountsAsGranted: true });
    gate.destroyDrop();
    stage(uncopyable());
    stage(plain());
    expect(received).toHaveLength(0);
    expect(logger.logError).not.toHaveBeenCalled();
    expect(gate.accessor.shellLimitSize()).toBe(0);
  });

  it('skips without copying when no connector has a record handler', () => {
    const gate = createConsentGate({ consent: { unsetCountsAsGranted: true }, inspector: { notice: vi.fn() } });
    const logger = { logError: vi.fn() };
    const dispatchRecord = vi.fn();
    createGateStage([{ onFlush: vi.fn() }], dispatchRecord, logger, gate, () => false)(uncopyable());
    expect(dispatchRecord).not.toHaveBeenCalled();
    expect(logger.logError).not.toHaveBeenCalled();
  });
});

describe('consent gate: queue and consent change', () => {
  type Log = string[];
  function wire(connectors: TelemetryConnector[], opts?: { unsetCountsAsGranted?: boolean }) {
    const { gate } = make('development', opts);
    const dispatch = createConnectorDispatch(connectors);
    dispatch.open();
    const logger = { logError: vi.fn() };
    let destroyed = false;
    const deps = {
      dispatchRecord: dispatch.dispatchRecord,
      dispatchConsentChange: dispatch.dispatchConsentChange,
      dispatchIdentityChange: dispatch.dispatchIdentityChange,
      isDispatchOpen: () => dispatch.getState() === 'OPEN',
      logger,
      isDestroyed: () => destroyed,
    };
    const setConsent = (s: TelemetryConsentState) => gate.setConsent(s, deps);
    const record = (r: object) => gate.runBusy(() => gate.applyRules(r as never, deps));
    return { gate, setConsent, record, logger, destroy: () => (destroyed = true) };
  }
  const recorder = (log: Log, tag = ''): TelemetryConnector => ({
    onRecord: (r) => void log.push(`${tag}rec:${(r as { name: string }).name}`),
    onConsentChange: (s) => void log.push(`${tag}consent:${s}`),
    onIdentityChange: (id) => void log.push(`${tag}id:${String(id)}`),
  });

  it('grant releases consent change, then identity, then records in order', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    w.record({ name: 'a' });
    w.record({ name: 'b' });
    w.gate.testHooks.holdIdentity({ id: 'u1' as never });
    w.setConsent('granted');
    expect(log).toEqual(['consent:granted', 'id:u1', 'rec:a', 'rec:b']);
    expect(w.gate.accessor.shellLimitSize()).toBe(0);
    expect(w.gate.accessor.heldIdentity()).toBeUndefined();
  });

  it('denial drops held data and raises the marker', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    w.record({ name: 'a' });
    w.gate.testHooks.holdIdentity({ id: 'u1' as never });
    w.setConsent('denied');
    expect(log).toEqual(['consent:denied']);
    expect(w.gate.accessor.shellLimitSize()).toBe(0);
    expect(w.gate.accessor.heldIdentity()).toBeUndefined();
    expect(w.gate.accessor.marker()).toBe(true);
  });

  it('the same effective state passes nothing', () => {
    const log: Log = [];
    const w = wire([recorder(log)], { unsetCountsAsGranted: true });
    w.setConsent('granted');
    w.setConsent('unknown');
    expect(log).toEqual([]);
  });

  it('onConsentChange denying during a grant: every connector sees granted then denied', () => {
    const log: Log = [];
    const denier: TelemetryConnector = {
      ...recorder(log, '1:'),
      onConsentChange: (s) => {
        log.push(`1:consent:${s}`);
        if (s === 'granted') w.setConsent('denied');
      },
    };
    const w = wire([denier, recorder(log, '2:')]);
    w.record({ name: 'a' });
    w.setConsent('granted');
    w.record({ name: 'late' });
    expect(log.filter((l) => l.startsWith('1:consent'))).toEqual(['1:consent:granted', '1:consent:denied']);
    expect(log.filter((l) => l.startsWith('2:consent'))).toEqual(['2:consent:granted', '2:consent:denied']);
    expect(log.some((l) => l.includes('rec:late'))).toBe(false);
  });

  it('onRecord denying during a release: the release stops, the denial drops the rest, nothing twice', () => {
    const log: Log = [];
    const c: TelemetryConnector = {
      ...recorder(log),
      onRecord: (r) => {
        log.push(`rec:${(r as { name: string }).name}`);
        w.setConsent('denied');
      },
    };
    const w = wire([c]);
    w.record({ name: 'a' });
    w.record({ name: 'b' });
    w.record({ name: 'c' });
    w.gate.testHooks.holdIdentity({ id: 'u1' as never });
    w.setConsent('granted');
    expect(log).toEqual(['consent:granted', 'id:u1', 'rec:a', 'consent:denied']);
    expect(w.gate.testHooks.heldRecords().length).toBe(0);
    w.setConsent('granted');
    expect(log.filter((l) => l.startsWith('rec:'))).toEqual(['rec:a']);
  });

  it('onRecord asking for unknown during a release: the rest stay held and go out on the next grant', () => {
    const log: Log = [];
    let asked = false;
    const c: TelemetryConnector = {
      ...recorder(log),
      onRecord: (r) => {
        log.push(`rec:${(r as { name: string }).name}`);
        if (!asked) {
          asked = true;
          w.setConsent('unknown');
        }
      },
    };
    const w = wire([c]);
    w.record({ name: 'a' });
    w.record({ name: 'b' });
    w.record({ name: 'c' });
    w.setConsent('granted');
    expect(log).toEqual(['consent:granted', 'rec:a', 'consent:unknown']);
    expect(w.gate.testHooks.heldRecords().length).toBe(2);
    w.setConsent('granted');
    expect(log).toEqual(['consent:granted', 'rec:a', 'consent:unknown', 'consent:granted', 'rec:b', 'rec:c']);
  });

  it('onRecord setting an invalid state during a release: the release goes on, and nothing stays held', () => {
    const log: Log = [];
    const c: TelemetryConnector = {
      ...recorder(log),
      onRecord: (r) => {
        const { name } = r as { name: string };
        log.push(`rec:${name}`);
        if (name === 'r1') w.setConsent(null as never);
      },
    };
    const w = wire([c]);
    w.record({ name: 'r1' });
    w.record({ name: 'r2' });
    w.record({ name: 'r3' });
    w.setConsent('granted');
    w.record({ name: 'r4' });
    expect(log).toEqual(['consent:granted', 'rec:r1', 'rec:r2', 'rec:r3', 'rec:r4']);
    expect(w.gate.testHooks.heldRecords()).toHaveLength(0);
    expect(w.logger.logError).toHaveBeenCalledTimes(1);
  });

  it.each(['denied', 'unknown'] as const)('onConsentChange asking for %s during a grant: the held identity is not passed', (ask) => {
    const log: Log = [];
    let asked = false;
    const c: TelemetryConnector = {
      ...recorder(log),
      onConsentChange: (s) => {
        log.push(`consent:${s}`);
        if (s === 'granted' && !asked) {
          asked = true;
          w.setConsent(ask);
        }
      },
    };
    const w = wire([c]);
    w.record({ name: 'a' });
    w.gate.testHooks.holdIdentity({ id: 'user-A' as never });
    w.setConsent('granted');
    expect(log).toEqual(['consent:granted', `consent:${ask}`]);
    // A denial drops the identity and the record; an unknown state leaves both for the next grant.
    w.setConsent('granted');
    expect(log.slice(2)).toEqual(ask === 'denied' ? ['consent:granted'] : ['consent:granted', 'id:user-A', 'rec:a']);
  });

  it('an invalid value is ignored and logged', () => {
    const log: Log = [];
    const w = wire([recorder(log)]);
    w.setConsent('maybe' as never);
    expect(log).toEqual([]);
    expect(w.gate.testHooks.effectiveState()).toBe('unknown');
    expect(w.logger.logError).toHaveBeenCalledTimes(1);
  });

  it('queued operations run in arrival order after the outermost operation', () => {
    const order: string[] = [];
    const { gate } = make();
    gate.testHooks.runQueued(() => {
      order.push('outer:start');
      gate.testHooks.runQueued(() => {
        order.push('q1');
        gate.testHooks.runQueued(() => order.push('q3'));
      });
      gate.testHooks.runQueued(() => order.push('q2'));
      gate.runBusy(() => order.push('busy-inline'));
      order.push('outer:end');
    });
    expect(order).toEqual(['outer:start', 'busy-inline', 'outer:end', 'q1', 'q2', 'q3']);
  });
});

describe('consent gate: identity and reset', () => {
  type Log = string[];
  type Hook = (r: Record<string, unknown>) => void;
  const SIX = {
    context_user_id: 'p',
    context_user_distinct_id: 'p',
    context_user_email: 'p',
    context_user_username: 'p',
    context_user_first_name: 'p',
    context_user_last_name: 'p',
  };
  function wire(
    opts?: { unsetCountsAsGranted?: boolean; open?: boolean; plugin?: boolean },
    onState: (state: TelemetryConsentState) => void = () => undefined,
  ) {
    const log: Log = [];
    const { gate } = make('development', opts);
    const dispatch = createConnectorDispatch([
      {
        onRecord: (r) => {
          const u = (r as Record<string, unknown>).context_user_id;
          log.push(`rec:${(r as { name: string }).name}${u === undefined ? '' : `:${String(u)}`}`);
        },
        onConsentChange: (s) => {
          log.push(`consent:${s}`);
          onState(s);
        },
        onIdentityChange: (id) => void log.push(`id:${String(id)}`),
      },
    ]);
    if (opts?.open !== false) dispatch.open();
    let hook: Hook = () => undefined;
    const userInfo = createUserInfoManager({
      hooks: { addHook: (_: string, fn: Hook) => void (hook = fn) },
    } as never);
    let destroyed = false;
    const deps = {
      dispatchRecord: dispatch.dispatchRecord,
      dispatchConsentChange: dispatch.dispatchConsentChange,
      dispatchIdentityChange: dispatch.dispatchIdentityChange,
      isDispatchOpen: () => dispatch.getState() === 'OPEN',
      logger: { logError: vi.fn() },
      isDestroyed: () => destroyed,
      userInfo,
    };
    // A record as the client builds it: the plugin adds the six user fields, then the stamp.
    const record = (name: string) => {
      const r: Record<string, unknown> = { name, ...(opts?.plugin ? SIX : {}), context_user_data: { k: 1 } };
      hook(r);
      gate.runBusy(() => gate.applyRules(r as never, deps));
    };
    return {
      gate,
      log,
      record,
      open: () => dispatch.open(),
      destroy: () => (destroyed = true),
      setConsent: (s: TelemetryConsentState) => gate.setConsent(s, deps),
      identify: (id: string) => gate.identify(id as never, deps),
      reset: () => gate.resetIdentity(deps),
    };
  }

  it('granted: passes the identity; records carry the stamp', () => {
    const w = wire({ unsetCountsAsGranted: true });
    w.identify('A');
    w.record('e');
    expect(w.log).toEqual(['id:A', 'rec:e:A']);
  });

  it('unknown: holds the identity, a later one replaces it', () => {
    const w = wire();
    w.identify('A');
    w.identify('B');
    expect(w.log).toEqual([]);
    expect(w.gate.accessor.heldIdentity()).toEqual({ id: 'B' });
    w.setConsent('granted');
    expect(w.log).toEqual(['consent:granted', 'id:B']);
  });

  it.each([
    ['identify', 'id:B'],
    ['reset', 'id:undefined'],
  ] as const)('%s asked for before unknown during a grant replaces the identity put back in the hold', (call, passed) => {
    let asked = false;
    const w = wire(undefined, (state) => {
      if (state === 'granted' && !asked) {
        asked = true;
        if (call === 'identify') w.identify('B');
        else w.reset();
        w.setConsent('unknown');
      }
    });
    w.identify('A');
    w.setConsent('granted');
    w.setConsent('granted');
    expect(w.log).toEqual(['consent:granted', passed, 'consent:unknown', 'consent:granted']);
  });

  it('denied: drops the identity', () => {
    const w = wire();
    w.setConsent('denied');
    w.identify('A');
    expect(w.log).toEqual(['consent:denied']);
    expect(w.gate.accessor.heldIdentity()).toBeUndefined();
  });

  it('destroyed: nothing is kept, held or passed', () => {
    const w = wire({ open: false });
    w.destroy();
    w.identify('A');
    w.reset();
    expect(w.gate.accessor.keptIdentity()).toBeUndefined();
    const g = wire();
    g.destroy();
    g.identify('A');
    expect(g.gate.accessor.heldIdentity()).toBeUndefined();
    expect(g.log).toEqual([]);
  });

  it('before start: denied drops the identity and a denial clears a kept one', () => {
    const w = wire({ open: false });
    w.identify('A');
    expect(w.gate.accessor.keptIdentity()).toEqual({ id: 'A' });
    w.setConsent('denied');
    expect(w.gate.accessor.keptIdentity()).toBeUndefined();
    w.identify('B');
    expect(w.gate.accessor.keptIdentity()).toBeUndefined();
  });

  it('before start: keeps the latest identity unless denied, a reset clears it', () => {
    const w = wire({ open: false });
    w.identify('A');
    expect(w.gate.accessor.keptIdentity()).toEqual({ id: 'A' });
    w.identify('B');
    expect(w.gate.accessor.keptIdentity()).toEqual({ id: 'B' });
    w.reset();
    expect(w.gate.accessor.keptIdentity()).toBeUndefined();
    expect(w.log).toEqual([]);
  });

  it('reset under granted passes a cleared identity; later records carry no context_user_id', () => {
    const w = wire({ unsetCountsAsGranted: true });
    w.identify('A');
    w.reset();
    w.record('e');
    expect(w.log).toEqual(['id:A', 'id:undefined', 'rec:e']);
  });

  it('reset under denied passes nothing', () => {
    const w = wire();
    w.setConsent('denied');
    w.reset();
    expect(w.log).toEqual(['consent:denied']);
  });

  it('identify A granted, unknown, reset, grant: consent change, then a cleared identity, then held records without A', () => {
    const w = wire();
    w.setConsent('granted');
    w.identify('A');
    w.setConsent('unknown');
    w.record('h');
    w.reset();
    expect(w.gate.accessor.heldIdentity()).toEqual({ id: undefined });
    w.setConsent('granted');
    expect(w.log).toEqual(['consent:granted', 'id:A', 'consent:unknown', 'consent:granted', 'id:undefined', 'rec:h']);
  });

  it('reset under unknown, then denial drops the held cleared identity', () => {
    const w = wire();
    w.reset();
    w.setConsent('denied');
    expect(w.gate.accessor.heldIdentity()).toBeUndefined();
    expect(w.log).toEqual(['consent:denied']);
  });

  it('re-grant: identify A, deny, unknown, held records, identify B, grant', () => {
    const w = wire({ plugin: true });
    w.setConsent('granted');
    w.identify('A');
    w.setConsent('denied');
    w.setConsent('unknown');
    w.record('h1');
    w.record('h2');
    w.identify('B');
    expect(w.gate.accessor.marker()).toBe(true);
    w.log.length = 0;
    w.setConsent('granted');
    expect(w.log).toEqual(['consent:granted', 'id:B', 'rec:h1', 'rec:h2']);
    expect(w.gate.accessor.marker()).toBe(false);
    w.record('after');
    expect(w.log.at(-1)).toBe('rec:after:B');
  });

  it('a held cleared identity released on grant does not lower the marker', () => {
    const w = wire({ plugin: true });
    w.setConsent('denied');
    w.setConsent('unknown');
    w.reset();
    w.setConsent('granted');
    expect(w.gate.accessor.marker()).toBe(true);
  });

  it('identify A, deny, grant, reset: the marker stays raised', () => {
    const w = wire({ plugin: true });
    w.setConsent('granted');
    w.identify('A');
    w.setConsent('denied');
    w.setConsent('granted');
    w.reset();
    expect(w.gate.accessor.marker()).toBe(true);
    w.record('e');
    expect(w.log.at(-1)).toBe('rec:e');
  });

  it('identify and reset from a connector handler are queued; the stamp is not', () => {
    const { gate } = make('development', { unsetCountsAsGranted: true });
    const order: string[] = [];
    const userInfo = { identify: (id: unknown) => void order.push(`stamp:${String(id)}`), clear: () => void order.push('clear') };
    const dispatch = createConnectorDispatch([{ onIdentityChange: (id) => void order.push(`id:${String(id)}`) }]);
    dispatch.open();
    const deps = {
      dispatchRecord: dispatch.dispatchRecord,
      dispatchConsentChange: dispatch.dispatchConsentChange,
      dispatchIdentityChange: dispatch.dispatchIdentityChange,
      isDispatchOpen: () => true,
      logger: { logError: vi.fn() },
      isDestroyed: () => false,
      userInfo,
    };
    gate.testHooks.runQueued(() => {
      gate.identify('A' as never, deps);
      gate.resetIdentity(deps);
      order.push('outer:end');
    });
    expect(order).toEqual(['stamp:A', 'clear', 'outer:end', 'id:A', 'id:undefined']);
  });
});

describe('consent gate: a throw and a runaway handler', () => {
  it('a throw inside an operation does not strand the queue: queued calls run in order, the error reaches the caller', () => {
    const { gate } = make();
    const order: string[] = [];
    expect(() =>
      gate.runBusy(() => {
        gate.testHooks.runQueued(() => order.push('q1'));
        gate.testHooks.runQueued(() => {
          order.push('q2');
          throw new Error('second');
        });
        gate.testHooks.runQueued(() => order.push('q3'));
        throw new Error('first');
      }),
    ).toThrow('first');
    expect(order).toEqual(['q1', 'q2', 'q3']);
    expect(gate.accessor.queueSize()).toBe(0);
    // The gate is not left busy: the next operation runs at once.
    gate.testHooks.runQueued(() => order.push('next'));
    expect(order.at(-1)).toBe('next');
  });

  it('keeps the first error when only a queued call throws', () => {
    const { gate } = make();
    const order: string[] = [];
    expect(() =>
      gate.runBusy(() => {
        gate.testHooks.runQueued(() => {
          throw new Error('queued');
        });
        gate.testHooks.runQueued(() => order.push('after'));
      }),
    ).toThrow('queued');
    expect(order).toEqual(['after']);
  });

  it('a throwing connector dispatch inside setConsent still runs a call queued behind it', () => {
    const { gate } = make();
    const order: string[] = [];
    const d = plainDeps({
      dispatchConsentChange: () => {
        gate.testHooks.runQueued(() => order.push('queued'));
        throw new Error('boom');
      },
    });
    expect(() => gate.setConsent('granted', d as never)).toThrow('boom');
    expect(order).toEqual(['queued']);
    expect(gate.accessor.queueSize()).toBe(0);
  });

  it('caps the drain at 100 queued operations and shows one notice for a handler that flips consent forever', () => {
    const notice = vi.fn();
    const gate = createConsentGate({ inspector: { notice } });
    let changes = 0;
    const d = plainDeps({
      dispatchConsentChange: (state: TelemetryConsentState) => {
        changes += 1;
        gate.setConsent(state === 'granted' ? 'denied' : 'granted', d as never);
      },
    });
    gate.setConsent('granted', d as never);
    // The first change, 100 queued ones, and the last dropped consent change, which still runs.
    expect(changes).toBe(102);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0][0]).toContain('remaining queued calls were dropped');
    expect(gate.accessor.queueSize()).toBe(0);

    gate.setConsent('unknown', d as never);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(gate.accessor.queueSize()).toBe(0);
  });

  it('a denial queued behind more than 100 calls is still applied: the limit drops the rest, not the last consent change', () => {
    const gate = createConsentGate({ inspector: { notice: vi.fn() } });
    const received: unknown[] = [];
    let asked = false;
    const d = plainDeps({
      dispatchRecord: (r: unknown) => received.push(r),
      dispatchConsentChange: (state: TelemetryConsentState) => {
        if (state === 'granted' && !asked) {
          asked = true;
          for (let i = 0; i < 150; i += 1) {
            gate.identify(`u${i}`, d as never);
          }
          gate.setConsent('denied', d as never);
          gate.identify('after-denial', d as never);
        }
      },
    });
    gate.setConsent('granted', d as never);
    expect(gate.testHooks.effectiveState()).toBe('denied');
    expect(gate.accessor.queueSize()).toBe(0);
    gate.applyRules(rec(1), d as never);
    expect(received).toEqual([]);
  });

  it('calls a handler makes while the kept consent change runs are dropped', () => {
    const gate = createConsentGate({ inspector: { notice: vi.fn() } });
    const states: TelemetryConsentState[] = [];
    let asked = false;
    const d = plainDeps({
      dispatchConsentChange: (state: TelemetryConsentState) => {
        states.push(state);
        if (state === 'granted' && !asked) {
          asked = true;
          for (let i = 0; i < 150; i += 1) {
            gate.identify(`u${i}`, d as never);
          }
          gate.setConsent('denied', d as never);
        } else if (state === 'denied') {
          gate.setConsent('granted', d as never);
        }
      },
    });
    gate.setConsent('granted', d as never);
    expect(states).toEqual(['granted', 'denied']);
    expect(gate.testHooks.effectiveState()).toBe('denied');
    expect(gate.accessor.queueSize()).toBe(0);
  });

  it('a denial asked for while the kept grant runs is applied, and a grant asked for after it is dropped', () => {
    const gate = createConsentGate({ inspector: { notice: vi.fn() } });
    const states: TelemetryConsentState[] = [];
    const received: unknown[] = [];
    let flooded = false;
    let pastLimit = false;
    const d = plainDeps({
      dispatchRecord: (r: unknown) => received.push(r),
      dispatchConsentChange: (state: TelemetryConsentState) => {
        states.push(state);
        if (!flooded) {
          flooded = true;
          for (let i = 0; i < 150; i += 1) {
            gate.identify(`u${i}`, d as never);
          }
          gate.setConsent('granted', d as never);
          pastLimit = true;
          return;
        }
        if (pastLimit && state === 'granted') {
          gate.setConsent('denied', d as never);
        } else if (pastLimit && state === 'denied') {
          gate.setConsent('granted', d as never);
        }
      },
    });
    gate.setConsent('denied', d as never);
    expect(states).toEqual(['denied', 'granted', 'denied']);
    expect(gate.testHooks.effectiveState()).toBe('denied');
    expect(gate.accessor.queueSize()).toBe(0);
    gate.applyRules(rec(1), d as never);
    expect(received).toEqual([]);
  });

  it('an invalid value queued after a denial past the limit does not take the place of the denial', () => {
    const gate = createConsentGate({ inspector: { notice: vi.fn() } });
    const states: TelemetryConsentState[] = [];
    const d = plainDeps({
      dispatchConsentChange: (state: TelemetryConsentState) => {
        states.push(state);
        if (state === 'granted') {
          for (let i = 0; i < 150; i += 1) gate.testHooks.runQueued(() => undefined);
          gate.setConsent('denied', d as never);
          gate.setConsent(null as never, d as never);
        }
      },
    });
    gate.setConsent('granted', d as never);
    expect(states).toEqual(['granted', 'denied']);
    expect(gate.testHooks.effectiveState()).toBe('denied');
    expect(gate.accessor.queueSize()).toBe(0);
  });

  // A grant kept past the limit releases three held records. The handler of the first one asks for
  // unknown; `onUnknown` runs when the connector is told of that state.
  const unknownPastLimit = (onUnknown: (set: (state: TelemetryConsentState) => void) => void = () => undefined) => {
    const gate = createConsentGate({ inspector: { notice: vi.fn() } });
    const log: string[] = [];
    const set = (state: TelemetryConsentState) => gate.setConsent(state, d as never);
    const d = plainDeps({
      dispatchRecord: (r: { name: string }) => {
        log.push(r.name);
        if (r.name === 'r1') set('unknown');
      },
      dispatchConsentChange: (state: TelemetryConsentState) => {
        log.push(state);
        if (state === 'unknown') onUnknown(set);
      },
    });
    for (let i = 1; i <= 3; i += 1) gate.applyRules(rec(i), d as never);
    gate.testHooks.runQueued(() => {
      for (let i = 0; i < 150; i += 1) gate.testHooks.runQueued(() => undefined);
      set('granted');
    });
    return { gate, log, set };
  };

  it('unknown asked for while the kept grant releases is applied, and the rest wait for the next grant', () => {
    const { gate, log, set } = unknownPastLimit();
    expect(log).toEqual(['granted', 'r1', 'unknown']);
    expect(gate.testHooks.effectiveState()).toBe('unknown');
    expect(gate.accessor.queueSize()).toBe(0);
    set('granted');
    expect(log).toEqual(['granted', 'r1', 'unknown', 'granted', 'r2', 'r3']);
  });

  it('a denial asked for while that unknown runs is applied too', () => {
    const { gate, log } = unknownPastLimit((set) => set('denied'));
    expect(log).toEqual(['granted', 'r1', 'unknown', 'denied']);
    expect(gate.testHooks.effectiveState()).toBe('denied');
    expect(gate.testHooks.heldRecords()).toHaveLength(0);
  });
});

describe('consent gate: a change asked for while the start pass tells the state', () => {
  const start = (consent: TelemetryConsentOptions, before: TelemetryConsentState, ask: TelemetryConsentState) => {
    const gate = createConsentGate({ consent, inspector: { notice: vi.fn() } });
    const log: string[] = [];
    let open = false;
    let asked = false;
    const d = plainDeps({
      isDispatchOpen: () => open,
      dispatchConsentChange: (state: TelemetryConsentState) => {
        if (!open) return;
        log.push(state);
        if (!asked) {
          asked = true;
          gate.setConsent(ask, d as never);
        }
      },
      dispatchIdentityChange: (id: unknown) => log.push(`id:${String(id)}`),
    });
    gate.setConsent(before, d as never);
    gate.identify('user-A', d as never);
    open = true;
    gate.startPass(d as never);
    return { log, grant: () => gate.setConsent('granted', d as never) };
  };

  it('denied: the kept identity is dropped, not passed', () => {
    const { log, grant } = start({}, 'granted', 'denied');
    grant();
    expect(log).toEqual(['granted', 'denied', 'granted']);
  });

  it('unknown: the kept identity is held for the next grant', () => {
    const { log, grant } = start({}, 'granted', 'unknown');
    expect(log).toEqual(['granted', 'unknown']);
    grant();
    expect(log).toEqual(['granted', 'unknown', 'granted', 'id:user-A']);
  });

  it('unknown that counts as granted ends nothing, so the kept identity is passed', () => {
    expect(start({ unsetCountsAsGranted: true }, 'granted', 'unknown').log).toEqual(['granted', 'id:user-A']);
  });
});

describe('consent gate: start hint', () => {
  const deps = () => ({
    dispatchRecord: () => undefined,
    dispatchConsentChange: () => undefined,
    dispatchIdentityChange: () => undefined,
    isDispatchOpen: () => true,
    logger: { logError: vi.fn() },
    isDestroyed: () => false,
    userInfo: { identify: () => undefined, clear: () => undefined },
  });
  function start(
    consent: { unsetCountsAsGranted?: boolean; holdWhileUnknown?: boolean } | undefined,
    hasRecordHandler: boolean,
    set?: TelemetryConsentState,
  ) {
    const notice = vi.fn();
    const gate = createConsentGate({ consent, hasRecordHandler, inspector: { notice } });
    const d = deps();
    if (set) gate.setConsent(set, d);
    gate.startPass(d);
    return notice;
  }

  it('unknown with holding on: says records wait in the hold and how to pass them', () => {
    const notice = start(undefined, true);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(notice.mock.calls[0][0]).toContain('wait in the hold');
    expect(notice.mock.calls[0][0]).toContain('1000');
    expect(notice.mock.calls[0][0]).toContain('unsetCountsAsGranted');
  });

  it('unknown with holding off, and denied: says records are dropped until a grant', () => {
    const off = start({ holdWhileUnknown: false }, true);
    expect(off).toHaveBeenCalledTimes(1);
    expect(off.mock.calls[0][0]).toContain('dropped');
    const denied = start(undefined, true, 'denied');
    expect(denied).toHaveBeenCalledTimes(1);
    expect(denied.mock.calls[0][0]).toContain('dropped');
  });

  it('shows nothing when granted, with unsetCountsAsGranted, or with no record handler', () => {
    expect(start(undefined, true, 'granted')).not.toHaveBeenCalled();
    expect(start({ unsetCountsAsGranted: true }, true)).not.toHaveBeenCalled();
    expect(start(undefined, false)).not.toHaveBeenCalled();
    expect(start(undefined, false, 'denied')).not.toHaveBeenCalled();
  });

  it('shows nothing in a locked gate, which still passes denied once', () => {
    for (const set of [undefined, 'granted', 'unknown'] as const) {
      const notice = vi.fn();
      const passed: TelemetryConsentState[] = [];
      const gate = createConsentGate({
        consent: { unsetCountsAsGranted: true },
        hasRecordHandler: true,
        inspector: { notice },
        locked: true,
      });
      const d = { ...deps(), dispatchConsentChange: (state: TelemetryConsentState) => void passed.push(state) };
      if (set) gate.setConsent(set, d);
      gate.startPass(d);
      expect(notice).not.toHaveBeenCalled();
      expect(passed).toEqual(['denied']);
      expect(gate.testHooks.effectiveState()).toBe('denied');
    }
  });
});

describe('consent gate: a state from the consent source', () => {
  it('is applied as a consent change and not announced, also when queued', () => {
    const announce = vi.fn();
    const passed: TelemetryConsentState[] = [];
    const gate = createConsentGate({ inspector: { notice: vi.fn() }, announce });
    const d = {
      dispatchRecord: () => undefined,
      dispatchConsentChange: (state: TelemetryConsentState) => void passed.push(state),
      dispatchIdentityChange: () => undefined,
      isDispatchOpen: () => true,
      logger: { logError: vi.fn() },
      isDestroyed: () => false,
    };
    gate.setConsent('granted', d, 'source');
    expect(passed).toEqual(['granted']);
    expect(announce).not.toHaveBeenCalled();
    gate.runBusy(() => gate.setConsent('denied', d, 'source'));
    expect(passed).toEqual(['granted', 'denied']);
    expect(announce).not.toHaveBeenCalled();
    gate.setConsent('granted', d);
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith('consent');
  });

  it('given at start becomes the set state and reaches nothing else', () => {
    const announce = vi.fn();
    const store = { start: vi.fn(), consentState: vi.fn(), resetIdentity: vi.fn(), destroy: vi.fn() };
    const gate = createConsentGate({ inspector: { notice: vi.fn() }, announce, identifierStore: store });
    gate.takeSourceState('granted');
    expect(gate.testHooks.effectiveState()).toBe('granted');
    expect(announce).not.toHaveBeenCalled();
    expect(store.consentState).not.toHaveBeenCalled();
    expect(store.start).not.toHaveBeenCalled();
  });
});

describe('consent gate: consent options are strict', () => {
  const nonBoolean = 'yes' as unknown as boolean;

  it('unsetCountsAsGranted is on only when exactly true', () => {
    const gate = createConsentGate({ consent: { unsetCountsAsGranted: nonBoolean }, inspector: { notice: () => undefined } });
    expect(gate.testHooks.effectiveState()).toBe('unknown');
  });

  it('holdWhileUnknown is off only when exactly false', () => {
    const gate = createConsentGate({
      consent: { holdWhileUnknown: 0 as unknown as boolean },
      inspector: { notice: () => undefined },
    });
    gate.applyRules({ name: 'a' } as never, {
      dispatchRecord: () => undefined,
      logger: { logError: vi.fn() },
      isDestroyed: () => false,
    });
    expect(gate.accessor.shellLimitSize()).toBe(1);
  });
});

describe('consent gate: a reset removes the user fields from held records', () => {
  const deps = (overrides: Record<string, unknown> = {}) => ({
    dispatchRecord: () => undefined,
    dispatchConsentChange: () => undefined,
    dispatchIdentityChange: () => undefined,
    isDispatchOpen: () => true,
    logger: { logError: vi.fn() },
    isDestroyed: () => false,
    userInfo: { identify: () => undefined, clear: () => undefined },
    ...overrides,
  });
  const userFields = {
    context_user_id: 'a',
    context_user_distinct_id: 'a-distinct',
    context_user_email: 'a@example.test',
    context_user_username: 'a-name',
  };

  it('a record held for user A reaches the connector after a reset and a grant without any user field', () => {
    const { gate } = make();
    const calls: unknown[] = [];
    const d = deps({
      dispatchRecord: (r: unknown) => calls.push(['record', r]),
      dispatchConsentChange: (state: unknown) => calls.push(['consent', state]),
      dispatchIdentityChange: (id: unknown) => calls.push(['identity', id]),
    });
    gate.identify('a', d as never);
    gate.applyRules(rec(1, { data: { step: 1 }, context_session_id: 's1', ...userFields }), d as never);
    gate.resetIdentity(d as never);
    gate.applyRules(rec(2, { context_session_id: 's1' }), d as never);
    gate.setConsent('granted', d as never);

    expect(calls).toEqual([
      ['consent', 'granted'],
      ['identity', undefined],
      ['record', { name: 'r1', data: { step: 1 }, context_session_id: 's1' }],
      ['record', { name: 'r2', context_session_id: 's1' }],
    ]);
    const first = (calls[2] as [string, object])[1];
    expect(Object.isFrozen(first)).toBe(true);
    for (const field of Object.keys(userFields)) {
      expect(first).not.toHaveProperty(field);
    }
  });

  it('without a reset the held record keeps its user fields', () => {
    const { gate } = make();
    const received: unknown[] = [];
    const d = deps({ dispatchRecord: (r: unknown) => received.push(r) });
    gate.identify('a', d as never);
    gate.applyRules(rec(1, userFields), d as never);
    gate.setConsent('granted', d as never);
    expect(received).toEqual([{ name: 'r1', ...userFields }]);
  });

  it('a reset before start also clears the fields from records already held', () => {
    const { gate } = make();
    const received: unknown[] = [];
    const d = deps({ dispatchRecord: (r: unknown) => received.push(r), isDispatchOpen: () => false });
    gate.applyRules(rec(1, userFields), d as never);
    gate.resetIdentity(d as never);
    expect(gate.testHooks.heldRecords()).toEqual([{ name: 'r1' }]);
  });
});
