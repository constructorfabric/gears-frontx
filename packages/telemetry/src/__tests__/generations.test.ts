// Verifies record generations in the consent gate: cpt-frontx-telemetry-dod-consent-gate-generations,
// and the parts of cpt-frontx-telemetry-dod-consent-gate-denial-drops,
// cpt-frontx-telemetry-dod-consent-gate-reset-identity and cpt-frontx-telemetry-dod-consent-gate-pause
// that the generation adds. Gate-module tests read the gate's internal accessor; client tests watch
// two connectors. The Web Locks and `MessageChannel` stand-ins are installed by the setup file.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import { createConsentGate } from '../connectors/consentGate';
import { createConnectorDispatch } from '../connectors/dispatch';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConfig, TelemetryConsentOptions } from '../utils/types';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { currentMessageChannel } from './helpers/messageChannel';
import { settle } from './helpers/settle';
import { currentWebLocks } from './helpers/webLocks';

const currentWebLocksGrantOne = () => currentWebLocks()?.grantNext();

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const deliverPortions = () => currentMessageChannel()?.deliverAll();
const deliverOnePortion = () => currentMessageChannel()?.deliverNext();

type GateCalls = {
  setConsent: (state: TelemetryConsentState) => void;
  reset: () => void;
};

// One gate over two connectors that log into one list. `first` adds handlers to the first one.
function gateWire(
  options: {
    consent?: Pick<TelemetryConsentOptions, 'unsetCountsAsGranted' | 'holdWhileUnknown'>;
    first?: (calls: GateCalls) => Partial<TelemetryConnector>;
  } = {},
) {
  const log: string[] = [];
  const gate = createConsentGate({ consent: options.consent, inspector: { notice: () => undefined } });
  const tagged = (tag: string): TelemetryConnector => ({
    onRecord: (r) => void log.push(`${tag}rec:${r.name}`),
    onConsentChange: (s) => void log.push(`${tag}consent:${s}`),
    onIdentityChange: (id) => void log.push(`${tag}id:${String(id)}`),
  });
  const calls: GateCalls = {
    setConsent: (state) => gate.setConsent(state, deps),
    reset: () => gate.resetIdentity(deps),
  };
  const dispatch = createConnectorDispatch([{ ...tagged('1:'), ...options.first?.(calls) }, tagged('2:')]);
  dispatch.open();
  let known: string | undefined;
  const deps = {
    dispatchRecord: dispatch.dispatchRecord,
    dispatchConsentChange: dispatch.dispatchConsentChange,
    dispatchIdentityChange: dispatch.dispatchIdentityChange,
    isDispatchOpen: () => dispatch.getState() === 'OPEN',
    logger: { logError: vi.fn() },
    isDestroyed: () => false,
    userInfo: {
      identify: (id: unknown) => void (known = String(id)),
      clear: () => void (known = undefined),
      current: () => known as never,
    },
  };
  // A record as the events manager hands it: made now, so it carries the current generation.
  const record = (name: string, marked = false, generation = gate.accessor.generation()) =>
    gate.runBusy(() => gate.applyRules({ name } as never, deps, generation, marked));
  const pending = () => gate.accessor.shellLimitSize() + gate.accessor.mfeLimitSize();
  const records = () => log.filter((line) => line.includes('rec:'));
  // The generation the gate was created with.
  const first = gate.accessor.generation();
  return { gate, deps, log, record, pending, records, first };
}

describe('the generation: what starts one', () => {
  it('is an integer from 0; a reset raises it by one and empties both limits of the pending list', () => {
    const w = gateWire();
    expect(Number.isSafeInteger(w.first) && w.first >= 0).toBe(true);
    expect(w.gate.accessor.generation()).toBe(w.first);
    w.record('shell');
    w.record('mfe', true);
    expect([w.gate.accessor.shellLimitSize(), w.gate.accessor.mfeLimitSize()]).toEqual([1, 1]);
    w.gate.resetIdentity(w.deps);
    expect([w.gate.accessor.shellLimitSize(), w.gate.accessor.mfeLimitSize()]).toEqual([0, 0]);
    expect(w.gate.accessor.generation()).toBe(w.first + 1);
    expect(w.gate.accessor.heldIdentity()).toBeUndefined();
  });

  it('a grant, unknown, a pause and its end, a denial while already denied and a denied state read at start start none', () => {
    const w = gateWire();
    w.gate.takeSourceState('denied');
    w.gate.setConsent('denied', w.deps);
    expect(w.gate.accessor.generation()).toBe(w.first);
    w.gate.setConsent('granted', w.deps);
    w.gate.setConsent('unknown', w.deps);
    w.gate.setConsent('granted', w.deps);
    expect(w.gate.accessor.generation()).toBe(w.first);
    w.gate.pause(w.deps);
    expect(w.gate.isPaused()).toBe(true);
    w.gate.endPause('granted');
    w.gate.setConsent('granted', w.deps, 'source');
    expect(w.gate.isPaused()).toBe(false);
    expect(w.gate.accessor.generation()).toBe(w.first);
    // The first change to denied after all that does start one.
    w.gate.setConsent('denied', w.deps);
    expect(w.gate.accessor.generation()).toBe(w.first + 1);
  });

  it('the gate of a client without application connectors starts no generation on a denial', () => {
    const gate = createConsentGate({ inspector: { notice: () => undefined }, hasRecordHandler: false, applicationConnectors: false });
    const first = gate.accessor.generation();
    const dispatch = createConnectorDispatch([]);
    dispatch.open();
    gate.setConsent('denied', {
      dispatchRecord: dispatch.dispatchRecord,
      dispatchConsentChange: dispatch.dispatchConsentChange,
      dispatchIdentityChange: dispatch.dispatchIdentityChange,
      isDispatchOpen: () => true,
      logger: { logError: vi.fn() },
      isDestroyed: () => false,
    });
    expect(gate.effectiveState()).toBe('denied');
    expect(gate.accessor.generation()).toBe(first);
  });

  it('the gate of a client without application connectors keeps a generation, and a reset raises it', () => {
    // Built as the client builds it with no connectors: no identifier store, no lock.
    const gate = createConsentGate({ inspector: { notice: () => undefined }, hasRecordHandler: false, applicationConnectors: false });
    const first = gate.accessor.generation();
    const dispatch = createConnectorDispatch([]);
    dispatch.open();
    gate.resetIdentity({
      dispatchRecord: dispatch.dispatchRecord,
      dispatchConsentChange: dispatch.dispatchConsentChange,
      dispatchIdentityChange: dispatch.dispatchIdentityChange,
      isDispatchOpen: () => true,
      logger: { logError: vi.fn() },
      isDestroyed: () => false,
      userInfo: { identify: () => undefined, clear: () => undefined },
    });
    expect(gate.accessor.generation()).toBe(first + 1);
  });
});

describe('a denial starts a generation before connectors hear of it', () => {
  // The first connector's consent handler reads the list's size and the generation on denied.
  const watching = () => {
    const seen: { pending: number; generation: number }[] = [];
    const w = gateWire({
      first: () => ({
        onConsentChange: (s) => {
          if (s === 'denied') {
            seen.push({ pending: w.pending(), generation: w.gate.accessor.generation() });
          }
        },
      }),
    });
    return { w, seen };
  };

  it('set by the application: an empty list and a generation one higher, and a later grant passes none of it', () => {
    const { w, seen } = watching();
    w.record('a');
    w.record('m', true);
    w.gate.setConsent('denied', w.deps);
    expect(seen).toEqual([{ pending: 0, generation: w.first + 1 }]);
    w.gate.setConsent('granted', w.deps);
    deliverPortions();
    expect(w.records()).toEqual([]);
  });

  it('set while the gate is paused: the same, and the grant after the pause passes none of it', () => {
    const { w, seen } = watching();
    w.record('a');
    w.record('m', true);
    w.gate.pause(w.deps);
    expect(w.pending()).toBe(2);
    w.gate.setConsent('denied', w.deps);
    expect(seen).toEqual([{ pending: 0, generation: w.first + 1 }]);
    w.gate.endPause('granted');
    w.gate.setConsent('granted', w.deps, 'source');
    deliverPortions();
    expect(w.log.filter((line) => line.startsWith('2:consent'))).toEqual([
      '2:consent:unknown',
      '2:consent:denied',
      '2:consent:granted',
    ]);
    expect(w.records()).toEqual([]);
  });

  it('applied by the consent check as a missed denial: the same, and the grant after it passes none of it', () => {
    const { w, seen } = watching();
    w.record('a');
    w.record('m', true);
    // The grant schedules a release; the check finds the missed denial before its portion runs.
    w.gate.setConsent('granted', w.deps);
    expect(w.pending()).toBe(2);
    w.gate.setConsent('denied', w.deps, 'missed-denial');
    expect(seen).toEqual([{ pending: 0, generation: w.first + 1 }]);
    w.gate.setConsent('granted', w.deps, 'source');
    deliverPortions();
    expect(w.records()).toEqual([]);
  });

  it('asked for by a record handler during a portion: the same, and nothing more is passed', () => {
    const seen: { pending: number; generation: number }[] = [];
    const w = gateWire({
      first: (calls) => ({
        onRecord: (r) => {
          w.log.push(`1:rec:${r.name}`);
          if (r.name === 'r2') calls.setConsent('denied');
        },
        onConsentChange: (s) => {
          w.log.push(`1:consent:${s}`);
          if (s === 'denied') seen.push({ pending: w.pending(), generation: w.gate.accessor.generation() });
        },
      }),
    });
    for (const name of ['r1', 'r2', 'r3', 'r4']) w.record(name);
    w.gate.setConsent('granted', w.deps);
    deliverPortions();
    expect(seen).toEqual([{ pending: 0, generation: w.first + 1 }]);
    expect(w.records()).toEqual(['1:rec:r1', '2:rec:r1', '1:rec:r2']);
    w.gate.setConsent('granted', w.deps);
    deliverPortions();
    expect(w.records()).toEqual(['1:rec:r1', '2:rec:r1', '1:rec:r2']);
  });
});

describe('a record of an older generation is never passed', () => {
  it('a record built before a reset that arrives after it is dropped without a copy', () => {
    const w = gateWire({ consent: { unsetCountsAsGranted: true } });
    const made = w.gate.accessor.generation();
    w.gate.resetIdentity(w.deps);
    // An uncopyable record would log a copy failure if the gate copied it.
    w.gate.runBusy(() => w.gate.applyRules({ name: 'late', data: { f: () => 1 } } as never, w.deps, made));
    expect(w.deps.logger.logError).not.toHaveBeenCalled();
    expect(w.records()).toEqual([]);
    expect(w.pending()).toBe(0);
    w.record('now');
    expect(w.records()).toEqual(['1:rec:now', '2:rec:now']);
  });

  it('a record pending under a grant when a reset is applied never reaches a connector', () => {
    const w = gateWire();
    w.record('p1');
    w.record('p2');
    // The grant schedules a release; the reset comes before its portion runs.
    w.gate.setConsent('granted', w.deps);
    w.gate.resetIdentity(w.deps);
    deliverPortions();
    expect(w.records()).toEqual([]);
    expect(w.log).toEqual(['1:consent:granted', '2:consent:granted', '1:id:undefined', '2:id:undefined']);
  });

  it('a reset a record handler asks for during a portion: no record pending before it is passed after the cleared identity', () => {
    const w = gateWire({
      first: (calls) => ({
        onRecord: (r) => {
          w.log.push(`1:rec:${r.name}`);
          if (r.name === 'r2') calls.reset();
        },
      }),
    });
    for (const name of ['r1', 'r2', 'r3', 'r4', 'm5']) w.record(name, name.startsWith('m'));
    w.gate.setConsent('granted', w.deps);
    deliverPortions();
    const cleared = w.log.indexOf('1:id:undefined');
    expect(cleared).toBeGreaterThan(-1);
    expect(w.log.slice(cleared)).toEqual(['1:id:undefined', '2:id:undefined']);
    expect(w.records()).toEqual(['1:rec:r1', '2:rec:r1', '1:rec:r2']);
    expect(w.pending()).toBe(0);
    expect(w.gate.accessor.generation()).toBe(w.first + 1);
  });

  it('a release portion drops copies of an older generation, counts them toward its 100, and passes the current ones in order', () => {
    const w = gateWire();
    w.gate.resetIdentity(w.deps);
    const older = w.first;
    // 99 older copies, then a current one, then one more older copy and a current one.
    for (let i = 0; i < 99; i += 1) w.gate.testHooks.holdAdd({ name: `old${i}` } as never, false, older);
    w.gate.testHooks.holdAdd({ name: 'c1' } as never);
    w.gate.testHooks.holdAdd({ name: 'old-marked' } as never, true, older);
    w.gate.testHooks.holdAdd({ name: 'c2' } as never, true);
    w.gate.setConsent('granted', w.deps);
    deliverOnePortion();
    // The first portion took 100 records off the list: 99 dropped and c1 passed.
    expect(w.records()).toEqual(['1:rec:c1', '2:rec:c1']);
    expect(w.pending()).toBe(2);
    deliverPortions();
    expect(w.records()).toEqual(['1:rec:c1', '2:rec:c1', '1:rec:c2', '2:rec:c2']);
    expect(w.pending()).toBe(0);
  });

  it('the page-hide pass drops copies of an older generation and passes the current ones in order', () => {
    const w = gateWire();
    w.gate.setConsent('granted', w.deps);
    w.gate.resetIdentity(w.deps);
    w.gate.testHooks.holdAdd({ name: 'old1' } as never, false, w.first);
    w.gate.testHooks.holdAdd({ name: 'c1' } as never);
    w.gate.testHooks.holdAdd({ name: 'old2' } as never, true, w.first);
    w.gate.testHooks.holdAdd({ name: 'c2' } as never, true);
    w.gate.pageHidePass(w.deps, { closing: false });
    expect(w.records()).toEqual(['1:rec:c1', '2:rec:c1', '1:rec:c2', '2:rec:c2']);
    expect(w.pending()).toBe(0);
  });

  it('a reset during a pause empties the list, drops the kept identity and passes the cleared identity at once', () => {
    const w = gateWire();
    for (let i = 1; i <= 10; i += 1) w.record(`p${i}`);
    w.gate.pause(w.deps);
    w.gate.identify('A' as never, w.deps);
    expect(w.gate.accessor.keptIdentity()).toEqual({ id: 'A' });
    w.log.length = 0;
    w.gate.resetIdentity(w.deps);
    expect(w.log).toEqual(['1:id:undefined', '2:id:undefined']);
    expect(w.pending()).toBe(0);
    expect(w.gate.accessor.keptIdentity()).toBeUndefined();
    w.gate.endPause('granted');
    w.gate.setConsent('granted', w.deps, 'source');
    w.gate.settleHeldIdentity(w.deps);
    deliverPortions();
    expect(w.log).toEqual(['1:id:undefined', '2:id:undefined', '1:consent:granted', '2:consent:granted']);
  });
});

// A started client over a stored answer, with two connectors. `on.record` runs in the first
// connector's record handler after it logged the record.
function client(
  options: {
    answer?: SharedAnswer;
    consent?: Omit<TelemetryConsentOptions, 'consentSource' | 'consentWriter'>;
    build?: BuildKind;
    start?: boolean;
  } = {},
) {
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'info', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  const answer = options.answer ?? sharedAnswer({ state: 'unknown', revocation: 'r0', reset: 'x0' });
  const log: string[] = [];
  const received: { tag: string; record: TelemetryRecord }[] = [];
  const on: { record?: (name: string) => void } = {};
  const user = (r: TelemetryRecord) => {
    const id = (r as { context_user_id?: unknown }).context_user_id;
    return id === undefined ? '' : `:${String(id)}`;
  };
  const tagged = (tag: string): TelemetryConnector => ({
    onRecord: (r) => {
      received.push({ tag, record: r });
      log.push(`${tag}rec:${r.name}${user(r)}`);
      if (tag === 'A:') on.record?.(r.name);
    },
    onConsentChange: (s) => void log.push(`${tag}consent:${s}`),
    onIdentityChange: (id) => void log.push(`${tag}id:${String(id)}`),
    onFlush: () => void log.push(`${tag}flush`),
  });
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors: [tagged('A:'), tagged('B:')],
      consent: consentOptions(answer, options.consent),
    } as TelemetryConfig,
    options.build ?? 'production',
  );
  if (options.start !== false) {
    telemetry.start();
  }
  const names = (tag = 'A:') =>
    log.filter((line) => line.startsWith(`${tag}rec:`)).map((line) => line.slice(`${tag}rec:`.length));
  const ids = () => log.filter((line) => line.startsWith('A:id:'));
  const pageshow = () => window.dispatchEvent(new Event('pageshow'));
  return { telemetry, answer, log, received, on, names, ids, pageshow };
}

describe('a client: a record made before a reset is never passed after it', () => {
  it('under granted: a record waiting behind the reset write never reaches a connector', () => {
    const c = client({ answer: sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' }) });
    settle();
    // The grant's own write keeps records pending until it finishes.
    c.telemetry.setConsent('granted');
    c.telemetry.logEvent('before');
    c.telemetry.resetIdentity();
    c.telemetry.logEvent('after');
    settle();
    expect(c.names()).not.toContain('before');
    expect(c.names()).toContain('after');
    expect(c.names('B:')).not.toContain('before');
  });

  it('under unknown with holding on, followed by a grant', () => {
    const c = client();
    c.telemetry.identify('a');
    c.telemetry.logEvent('before');
    c.telemetry.resetIdentity();
    expect(c.ids()).toEqual(['A:id:undefined']);
    c.telemetry.logEvent('after');
    c.telemetry.setConsent('granted');
    settle();
    expect(c.names()).not.toContain('before');
    expect(c.names()).toContain('after');
    expect(c.ids()).toEqual(['A:id:undefined']);
  });

  it('made before a pause, the reset called during it, then a successful read under a grant', () => {
    const c = client();
    c.telemetry.logEvent('before-pause');
    c.answer.failReads('throw');
    c.pageshow();
    expect(c.log).toContain('A:consent:unknown');
    c.telemetry.identify('kept');
    c.log.length = 0;
    c.telemetry.resetIdentity();
    expect(c.log).toEqual(['A:id:undefined', 'B:id:undefined']);
    c.answer.restoreReads();
    settle();
    c.answer.store({ ...c.answer.stored(), state: 'granted' });
    c.pageshow();
    settle();
    expect(c.log).toContain('A:consent:granted');
    expect(c.names()).not.toContain('before-pause');
    expect(c.ids()).toEqual(['A:id:undefined']);
  });

  it('a stale check before a record applies a reset another tab stored, and the record does not reach a connector', () => {
    vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z').getTime() });
    const c = client({ answer: sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' }) });
    settle();
    vi.clearAllTimers();
    vi.advanceTimersByTime(1500);
    c.answer.store({ ...c.answer.stored(), reset: 'x1' });
    c.log.length = 0;
    c.telemetry.logEvent('late');
    settle();
    expect(c.log).toEqual(['A:id:undefined', 'B:id:undefined']);
    c.telemetry.logEvent('next');
    expect(c.names()).toEqual(['next']);
  });

  it('a record handler calls resetIdentity() and then destroy(): the reset runs before the last pass, which passes nothing pending before it', () => {
    const c = client();
    c.on.record = (name) => {
      if (name === 'h') {
        c.telemetry.resetIdentity();
        c.telemetry.destroy();
      }
    };
    c.telemetry.identify('a');
    for (const name of ['h', 'p1', 'p2']) c.telemetry.logEvent(name);
    c.telemetry.setConsent('granted');
    settle();
    const h = c.log.indexOf('A:rec:h:a');
    expect(h).toBeGreaterThan(-1);
    expect(c.log.slice(h)).toEqual(['A:rec:h:a', 'A:id:undefined', 'B:id:undefined', 'A:flush', 'B:flush']);
    expect(c.names()).not.toContain('p1');
    expect(c.names('B:')).not.toContain('h:a');
  });

  it('identify(b) from a handler right after a queued resetIdentity(): records made after both carry b', () => {
    const c = client({ answer: sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' }) });
    settle();
    c.telemetry.identify('a');
    c.log.length = 0;
    c.on.record = (name) => {
      if (name === 'h') {
        c.telemetry.resetIdentity();
        c.telemetry.identify('b');
      }
    };
    c.telemetry.logEvent('h');
    expect(c.ids()).toEqual(['A:id:undefined', 'A:id:b']);
    c.telemetry.logEvent('after');
    settle();
    expect(c.names()).toEqual(['h:a', 'after:b']);
  });
});

describe('a client: a record made before an applied denial is never passed after a later grant', () => {
  it('a denial the application sets', () => {
    const c = client();
    c.telemetry.logEvent('before');
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('granted');
    settle();
    expect(c.log).toContain('A:consent:granted');
    expect(c.names()).not.toContain('before');
  });

  it('a denial set during a pause', () => {
    const c = client();
    c.telemetry.logEvent('before');
    c.answer.failReads('throw');
    c.pageshow();
    c.telemetry.setConsent('denied');
    c.answer.restoreReads();
    settle();
    c.pageshow();
    c.telemetry.setConsent('granted');
    settle();
    expect(c.log).toContain('A:consent:granted');
    expect(c.names()).not.toContain('before');
  });

  it('a missed denial the consent check applies', () => {
    const c = client();
    c.telemetry.logEvent('before');
    c.answer.store({ ...c.answer.stored(), state: 'unknown', revocation: 'r1' });
    c.pageshow();
    expect(c.log).toContain('A:consent:denied');
    c.telemetry.setConsent('granted');
    settle();
    expect(c.log).toContain('A:consent:granted');
    expect(c.names()).not.toContain('before');
  });
});

describe('a client: the cleared identity reaches connectors inside the reset call', () => {
  it.each<[string, Omit<TelemetryConsentOptions, 'consentSource' | 'consentWriter'>, TelemetryConsentState | 'paused']>([
    ['granted', {}, 'granted'],
    ['unknown with holding on', {}, 'unknown'],
    ['unknown with holding off', { holdWhileUnknown: false }, 'unknown'],
    ['denied', {}, 'denied'],
    ['paused', {}, 'paused'],
  ])('%s', (_name, consent, state) => {
    const answer = sharedAnswer({ state: state === 'paused' ? 'granted' : state, revocation: 'r0', reset: 'x0' });
    const c = client({ answer, consent });
    c.telemetry.identify('a');
    if (state === 'paused') {
      c.answer.failReads('throw');
      c.pageshow();
    }
    c.log.length = 0;
    c.telemetry.resetIdentity();
    expect(c.log).toEqual(['A:id:undefined', 'B:id:undefined']);
  });

  it('a reset before start passes nothing, at the call or at the start pass', () => {
    const c = client({ answer: sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' }), start: false });
    c.telemetry.identify('a');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    settle();
    expect(c.ids()).toEqual([]);
    expect(c.log.filter((line) => line.startsWith('A:'))[0]).toBe('A:consent:granted');
  });
});

describe('a client: the generation is never a field of a record', () => {
  it('every record a connector receives has no field that holds it, and one frozen copy goes to every connector', () => {
    const c = client({
      answer: sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' }),
      build: 'development',
      start: false,
    });
    const hooked: TelemetryRecord[] = [];
    c.telemetry.plugin({ name: 'hook', setup: (ctx) => ctx.addHook('event', (r) => void hooked.push(r)) });
    c.telemetry.start();
    settle();
    c.telemetry.resetIdentity();
    c.telemetry.resetIdentity();
    settle();
    c.received.length = 0;
    c.telemetry.logEvent('x');
    c.telemetry.logEvent('y');
    settle();
    const byName = (tag: string, name: string) => c.received.find((r) => r.tag === tag && r.record.name === name)?.record;
    for (const name of ['x', 'y']) {
      const a = byName('A:', name);
      expect(a).toBeDefined();
      expect(a).toBe(byName('B:', name));
      expect(Object.isFrozen(a)).toBe(true);
      expect(Object.keys(a as object).filter((key) => /generation/i.test(key))).toEqual([]);
    }
    expect(hooked.map((r) => r.name)).toEqual(expect.arrayContaining(['x', 'y']));
    for (const record of [...hooked, ...c.telemetry.getRecords()]) {
      expect(Object.keys(record).filter((key) => /generation/i.test(key))).toEqual([]);
    }
  });
});

// The consent write applies a changed marker it read inside its lock: a reset write applies the
// reset it found, and a write whose writer throws still applies what it read.
describe('a client: the consent write applies the markers it read', () => {
  const grantedAnswer = () => sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
  const clearedCount = (c: ReturnType<typeof client>) => c.log.filter((line) => line === 'A:id:undefined').length;

  it("a reset write that reads another tab's reset applies it: the user identified after the own reset does not survive it", () => {
    const c = client({ answer: grantedAnswer() });
    settle();
    c.telemetry.resetIdentity();
    c.telemetry.identify('u');
    // The reset write is outstanding, so this record waits for it.
    c.telemetry.logEvent('mid');
    c.answer.store({ ...c.answer.stored(), reset: 'xx-other' });
    c.log.length = 0;
    settle();
    expect(c.log.filter((line) => line.startsWith('A:id:'))).toEqual(['A:id:undefined']);
    expect(c.names()).not.toContain('mid:u');
    c.telemetry.logEvent('after');
    settle();
    expect(c.names()).toContain('after');
    // The own reset was stored at its call, and the other tab's reset came after it: the write under
    // the lock stores nothing over it and takes it as applied, so a later check applies nothing more.
    expect(c.answer.stored().reset).toBe('xx-other');
    c.pageshow();
    settle();
    expect(clearedCount(c)).toBe(1);
  });

  it("a write whose writer throws after reading another tab's reset still applies that reset", () => {
    const c = client({ answer: grantedAnswer() });
    settle();
    c.telemetry.identify('u');
    c.answer.failWrites(true);
    c.telemetry.setConsent('granted');
    c.telemetry.logEvent('mid');
    c.answer.store({ ...c.answer.stored(), reset: 'xx-other' });
    c.log.length = 0;
    // Grants the grant write's lock only: its writer throws, and the steps after the lock apply the reset.
    currentWebLocksGrantOne();
    expect(c.log.filter((line) => line.startsWith('A:id:'))).toEqual(['A:id:undefined']);
    settle();
    c.answer.failWrites(false);
    c.pageshow();
    settle();
    expect(clearedCount(c)).toBe(1);
    expect(c.names().filter((name) => name.startsWith('mid'))).toEqual([]);
  });

  it("a reset write whose writer throws after reading another tab's denial applies it and discards the grant asked before it", () => {
    const c = client({ answer: grantedAnswer() });
    settle();
    c.telemetry.logEvent('before');
    c.answer.failWrites(true);
    c.telemetry.resetIdentity();
    c.telemetry.logEvent('mid');
    // Asked before this tab learned of the denial: it must never be stored.
    c.telemetry.setConsent('granted');
    c.answer.store({ ...c.answer.stored(), state: 'denied', revocation: 'rr-other' });
    c.log.length = 0;
    // Grants the reset write's lock only: its writer throws.
    currentWebLocksGrantOne();
    expect(c.log).toContain('A:consent:denied');
    c.answer.failWrites(false);
    settle();
    c.pageshow();
    settle();
    expect(c.answer.writes.filter((write) => write.state === 'granted')).toEqual([]);
    expect(c.answer.stored().state).toBe('denied');
    c.telemetry.setConsent('granted');
    settle();
    expect(c.log).toContain('A:consent:granted');
    expect(c.names().filter((name) => name.startsWith('mid'))).toEqual([]);
  });
});

// An own reset is never dropped because another tab's reset was found: the found reset is applied,
// and the own reset is still written, so its marker reaches the other tabs.
describe("two clients: an own reset survives another tab's reset found before it was stored", () => {
  const twoTabs = () => {
    for (const method of ['groupCollapsed', 'log', 'groupEnd', 'info', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation(() => {});
    }
    const answer = sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const log: string[] = [];
    const make = (tag: string) =>
      createTelemetryWithBuildKind(
        {
          appName: 'app',
          appVersion: '1',
          autocapture: false,
          navigationCapture: false,
          connectors: [
            {
              onRecord: (r) => void log.push(`${tag}rec:${r.name}:${String((r as { context_user_id?: unknown }).context_user_id)}`),
              onIdentityChange: (id) => void log.push(`${tag}id:${String(id)}`),
            },
          ],
          consent: consentOptions(answer),
        } as TelemetryConfig,
        'production',
      );
    const a = make('A:');
    const b = make('B:');
    a.start();
    b.start();
    settle();
    return { answer, log, a, b };
  };
  // Lets the backup checks run and every write finish, a few times over.
  const quiesce = (answer: SharedAnswer) => {
    answer.failWrites(false);
    for (let round = 0; round < 5; round += 1) {
      vi.advanceTimersByTime(1100);
      settle();
    }
  };
  const assertOwnResetReached = (w: ReturnType<typeof twoTabs>, bMarker: string) => {
    // The stored marker is one this tab wrote after the other tab's, so the other tab applies it.
    expect(w.answer.stored().reset).not.toBe(bMarker);
    expect(w.answer.stored().reset).not.toBe('x0');
    expect(w.answer.writes.map((write) => write.reset)).toContain(w.answer.stored().reset);
    const bIds = w.log.filter((line) => line.startsWith('B:id:'));
    expect(bIds.slice(bIds.indexOf('B:id:u2'))).toEqual(['B:id:u2', 'B:id:undefined']);
    w.log.length = 0;
    w.b.logEvent('later');
    settle();
    expect(w.log).toContain('B:rec:later:undefined');
  };

  it("a failed own reset write that read the other tab's reset is still written later", () => {
    vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z').getTime() });
    const w = twoTabs();
    // Tab B resets and identifies u2; tab A has not read B's marker yet.
    w.b.resetIdentity();
    settle();
    const bMarker = w.answer.stored().reset;
    w.b.identify('u2');
    w.a.resetIdentity();
    w.answer.failWrites(true);
    settle();
    quiesce(w.answer);
    assertOwnResetReached(w, bMarker);
  });

  it("an unsaved own reset is still written after a check finds the other tab's reset", () => {
    vi.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z').getTime() });
    const w = twoTabs();
    w.answer.failWrites(true);
    w.a.resetIdentity();
    // A's store at the call fails, and its write reads the stored answer unchanged and fails: its
    // reset is unsaved.
    settle();
    w.answer.failWrites(false);
    w.b.resetIdentity();
    settle();
    const bMarker = w.answer.stored().reset;
    w.b.identify('u2');
    // A's next check finds B's reset while its own is unsaved.
    quiesce(w.answer);
    assertOwnResetReached(w, bMarker);
  });
});
