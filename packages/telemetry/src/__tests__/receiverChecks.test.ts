import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import { createInspector } from '../inspector/inspector';
import {
  checkEntry,
  checkPayload,
  claimNamespace,
  createReceiverChecksState,
  PACKAGE_DEFINED_NAMES,
} from '../receiver/checks';
import { withProtocol } from './helpers/report';

afterEach(() => vi.restoreAllMocks());

function make(kind: BuildKind = 'development', shellNamespace: string | undefined = 'shell') {
  const notice = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  const logError = vi.fn();
  const state = createReceiverChecksState({
    shellNamespace,
    inspector: createInspector(kind),
    logger: { logError },
    buildKind: kind,
  });
  return { state, notice, logError };
}

const entry = (over: Record<string, unknown> = {}) => ({
  kind: 'declared',
  name: 'billing.paid',
  time_produced: 1,
  ...over,
});
const payload = (over: Record<string, unknown> = {}) =>
  withProtocol({
    namespace: 'billing',
    mfe_entry_id: 'billing-mfe',
    entries: [entry()],
    ...over,
  }, 0);

describe('payload check', () => {
  it.each([
    ['null', null],
    ['a string', 'x'],
    ['an array', []],
    ['empty namespace', payload({ namespace: '' })],
    ['dotted namespace', payload({ namespace: 'a.b' })],
    ['reserved frontx', payload({ namespace: 'frontx' })],
    ['reserved page_view', payload({ namespace: 'page_view' })],
    ['reserved session_start', payload({ namespace: 'session_start' })],
    ['reserved autocapture_', payload({ namespace: 'autocapture_x' })],
    ['65-character namespace', payload({ namespace: 'n'.repeat(65) })],
    ['non-string namespace', payload({ namespace: 3 })],
    ['missing entry identity', payload({ mfe_entry_id: undefined })],
    ['empty entry identity', payload({ mfe_entry_id: '' })],
    ['257-character entry identity', payload({ mfe_entry_id: 'e'.repeat(257) })],
    ['0 entries', payload({ entries: [] })],
    ['101 entries', payload({ entries: Array.from({ length: 101 }, () => entry()) })],
    ['entries not an array', payload({ entries: {} })],
  ])('refuses %s and reports it through the logger', (_label, value) => {
    const { state, logError } = make();
    expect(checkPayload(value, state)).toBeUndefined();
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['upper case', 'Orders'],
    ['a dot', 'orders.eu'],
    ['a leading digit', '1orders'],
    ['no character', ''],
    ['65 characters', `o${'r'.repeat(64)}`],
  ])('refuses a namespace with %s, logged without the namespace', (_label, namespace) => {
    const { state, logError } = make();
    expect(checkPayload(payload({ namespace, entries: [entry({ name: `${namespace}.paid` })] }), state)).toBeUndefined();
    expect(logError.mock.calls).toEqual([['Telemetry: microfrontend payload refused, its namespace is not valid']]);
  });

  it.each(['orders', 'acme-billing_2'])('accepts the namespace %s', (namespace) => {
    const { state, logError } = make();
    const value = payload({ namespace, entries: [entry({ name: `${namespace}.paid` })] });
    expect(checkPayload(value, state)).toEqual({ ...value, count: 1 });
    expect(logError).not.toHaveBeenCalled();
  });

  it('accepts a 64-character namespace and a 256-character entry identity', () => {
    const { state } = make();
    const value = payload({ namespace: 'n'.repeat(64), mfe_entry_id: 'e'.repeat(256) });
    expect(checkPayload(value, state)).toBeDefined();
  });

  it('accepts 1 and 100 entries', () => {
    const { state } = make();
    expect(checkPayload(payload(), state)).toBeDefined();
    const hundred = payload({ entries: Array.from({ length: 100 }, () => entry()) });
    expect(checkPayload(hundred, state)).toBeDefined();
  });

  it('ignores unknown payload fields', () => {
    const { state } = make();
    const result = checkPayload(payload({ extra: 1 }), state);
    expect(result).toEqual({ ...payload(), count: 1 });
    expect(result).not.toHaveProperty('extra');
  });

  it.each(['development', 'production'] as const)('long namespace notice under %s', (kind) => {
    const { state, notice } = make(kind);
    const value = payload({ namespace: 'n'.repeat(65) });
    checkPayload(value, state);
    checkPayload(value, state);
    expect(notice).toHaveBeenCalledTimes(kind === 'development' ? 1 : 0);
  });

  it.each(['development', 'production'] as const)('long entry identity notice under %s', (kind) => {
    const { state, notice } = make(kind);
    const value = payload({ mfe_entry_id: 'e'.repeat(257) });
    checkPayload(value, state);
    checkPayload(value, state);
    expect(notice).toHaveBeenCalledTimes(kind === 'development' ? 1 : 0);
    if (kind === 'development') {
      expect(notice.mock.calls[0]?.join(' ')).toContain('billing');
    }
  });
});

describe('namespace claim', () => {
  it.each(['development', 'production'] as const)('refuses the shell namespace under %s', (kind) => {
    const { state, notice } = make(kind);
    expect(claimNamespace(state, 'shell', 'a')).toBe(false);
    expect(claimNamespace(state, 'shell', 'a')).toBe(false);
    expect(claimNamespace(state, 'shell', 'b')).toBe(false);
    expect(notice).toHaveBeenCalledTimes(kind === 'development' ? 2 : 0);
    expect(state.claims.has('shell')).toBe(false);
  });

  it.each(['development', 'production'] as const)('A, then B refused, then A under %s', (kind) => {
    const { state, notice } = make(kind);
    expect(claimNamespace(state, 'billing', 'A')).toBe(true);
    expect(claimNamespace(state, 'billing', 'B')).toBe(false);
    expect(claimNamespace(state, 'billing', 'B')).toBe(false);
    expect(claimNamespace(state, 'billing', 'A')).toBe(true);
    expect(notice).toHaveBeenCalledTimes(kind === 'development' ? 1 : 0);
  });

  it.each(['development', 'production'] as const)('limits claims to 64 under %s', (kind) => {
    const { state, notice } = make(kind);
    for (let i = 0; i < 64; i++) {
      expect(claimNamespace(state, `ns${i}`, `e${i}`)).toBe(true);
    }
    expect(claimNamespace(state, 'ns64', 'e64')).toBe(false);
    expect(claimNamespace(state, 'ns64', 'e64')).toBe(false);
    expect(claimNamespace(state, 'ns3', 'e3')).toBe(true);
    expect(state.claims.size).toBe(64);
    expect(notice).toHaveBeenCalledTimes(kind === 'development' ? 1 : 0);
  });
});

describe('entry check', () => {
  const check = (e: unknown, kind: BuildKind = 'development') => {
    const ctx = make(kind);
    return { ...ctx, result: checkEntry(ctx.state, e, 'billing') };
  };

  it('accepts a declared entry and ignores unknown fields', () => {
    const { result } = check(entry({ extra: 1, data: { a: 1 } }));
    expect(result).toEqual({ kind: 'declared', name: 'billing.paid', data: { a: 1 }, time_produced: 1, page: null });
  });

  it.each([
    ['non-object', 5],
    ['name not a string', entry({ name: 3 })],
    ['time not finite', entry({ time_produced: Infinity })],
    ['time not a number', entry({ time_produced: '1' })],
    ['data not an object', entry({ data: [1] })],
    ['frontx name', entry({ name: 'frontx.x' })],
    ['page_view', entry({ name: 'page_view' })],
    ['session_start', entry({ name: 'session_start' })],
    ['autocapture_click', entry({ name: 'autocapture_click' })],
    ['outside the namespace', entry({ name: 'other.paid' })],
    ['namespace only with a dot', entry({ name: 'billing.' })],
    ['129 characters', entry({ name: `billing.${'x'.repeat(121)}` })],
    ['package-defined name', entry({ kind: 'package', name: 'frontx.flow' })],
    ['unknown kind', entry({ kind: 'other' })],
  ])('drops %s', (_label, e) => {
    const { result, logError } = check(e);
    expect(result).toBeUndefined();
    expect(logError).toHaveBeenCalledTimes(1);
  });

  it('accepts a 128-character name', () => {
    expect(check(entry({ name: `billing.${'x'.repeat(120)}` })).result).toBeDefined();
  });

  it('accepts absent data and drops 2049 bytes while accepting 2048', () => {
    expect(check(entry()).result).toBeDefined();
    // {"k":"..."} adds 8 bytes around the string
    expect(check(entry({ data: { k: 'x'.repeat(2040) } })).result).toBeDefined();
    expect(check(entry({ data: { k: 'x'.repeat(2041) } })).result).toBeUndefined();
  });

  it('counts multi-byte characters as bytes', () => {
    // each 'é' is 2 bytes: 8 + 2 * 1020 = 2048
    expect(check(entry({ data: { k: 'é'.repeat(1020) } })).result).toBeDefined();
    expect(check(entry({ data: { k: 'é'.repeat(1020) + 'x' } })).result).toBeUndefined();
    // a 3-byte character cannot fit an odd remainder
    expect(check(entry({ data: { k: '€'.repeat(681) } })).result).toBeUndefined();
  });

  it('measures a nested Map by its copy', () => {
    const big = new Map([['k', 'x'.repeat(2100)]]);
    expect(check(entry({ data: { m: big } })).result).toBeUndefined();
    const small = new Map([['k', 'x']]);
    expect(check(entry({ data: { m: small } })).result?.data).toEqual({ m: { k: 'x' } });
  });

  it('drops cyclic data and a function', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const a = check(entry({ data: cyclic }));
    expect(a.result).toBeUndefined();
    expect(a.logError).toHaveBeenCalledTimes(1);
    expect(check(entry({ data: { f: () => 1 } })).result).toBeUndefined();
  });

  it('never calls toJSON', () => {
    const toJSON = vi.fn(() => ({}));
    expect(check(entry({ data: { toJSON } })).result).toBeUndefined();
    expect(check(entry({ data: { nested: { toJSON } } })).result).toBeUndefined();
    expect(toJSON).not.toHaveBeenCalled();
  });

  it('returns a copy, not the input data', () => {
    const data = { a: { b: 1 } };
    const { result } = check(entry({ data }));
    expect(result?.data).toEqual(data);
    expect(result?.data).not.toBe(data);
  });

  it.each(['development', 'production'] as const)('oversize notice once per name under %s', (kind) => {
    const { state, notice } = make(kind);
    const big = { data: { k: 'x'.repeat(2100) } };
    checkEntry(state, entry(big), 'billing');
    checkEntry(state, entry(big), 'billing');
    expect(notice).toHaveBeenCalledTimes(kind === 'development' ? 1 : 0);
  });

  it('shows 100 notices for 101 distinct oversized names', () => {
    const { state, notice } = make('development');
    for (let i = 0; i < 101; i++) {
      checkEntry(state, entry({ name: `billing.n${i}`, data: { k: 'x'.repeat(2100) } }), 'billing');
    }
    expect(notice).toHaveBeenCalledTimes(100);
  });

  it.each(['development', 'production'] as const)('long name notice once per name under %s', (kind) => {
    const { state, notice } = make(kind);
    const long = entry({ name: `billing.${'x'.repeat(121)}` });
    checkEntry(state, long, 'billing');
    checkEntry(state, long, 'billing');
    expect(notice).toHaveBeenCalledTimes(kind === 'development' ? 1 : 0);
  });
});

describe('quoted untrusted values', () => {
  it('a 100000-character namespace gives one short notice, and only one', () => {
    const { state, notice } = make('development');
    const huge = 'n'.repeat(100000);
    checkPayload(payload({ namespace: huge }), state);
    checkPayload(payload({ namespace: huge }), state);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(String(notice.mock.calls[0]?.join(' ')).length).toBeLessThan(300);
    expect(state.notices.longNamespace.firstTime(`${'n'.repeat(64)}… (100000 characters)`)).toBe(false);
  });

  it('shortens a huge entry identity, claim values and an event name in their notices', () => {
    const { state, notice } = make('development');
    const huge = 'x'.repeat(100000);
    checkPayload(payload({ mfe_entry_id: huge }), state);
    claimNamespace(state, 'shell', huge);
    claimNamespace(state, 'billing', 'A');
    claimNamespace(state, 'billing', huge);
    checkEntry(state, entry({ name: `billing.${huge}` }), 'billing');
    expect(notice).toHaveBeenCalledTimes(4);
    for (const call of notice.mock.calls) {
      expect(String(call.join(' ')).length).toBeLessThan(400);
    }
  });
});

describe('entry fields are read once', () => {
  it('uses the value that was checked', () => {
    const { state } = make('development');
    let timeReads = 0;
    let dataReads = 0;
    let nameReads = 0;
    const hostile = {
      kind: 'declared',
      get name() {
        nameReads += 1;
        return nameReads === 1 ? 'billing.paid' : 42;
      },
      get time_produced() {
        timeReads += 1;
        return timeReads === 1 ? 7 : Number.NaN;
      },
      get data() {
        dataReads += 1;
        return dataReads === 1 ? { a: 1 } : 'text';
      },
    };
    const result = checkEntry(state, hostile, 'billing');
    expect(result).toEqual({ kind: 'declared', name: 'billing.paid', data: { a: 1 }, time_produced: 7, page: null });
    expect(timeReads).toBe(1);
    expect(dataReads).toBe(1);
    expect(nameReads).toBe(1);
  });

  it('reads the generation and the page reference once each', () => {
    const { state } = make('development');
    const page = '0b8a9c2e-1f3d-4a5b-8c6d-7e8f9a0b1c2d';
    let generationReads = 0;
    let pageReads = 0;
    const hostile = {
      kind: 'declared',
      name: 'billing.paid',
      time_produced: 7,
      get generation() {
        generationReads += 1;
        return generationReads === 1 ? 3 : 'x';
      },
      get page() {
        pageReads += 1;
        return pageReads === 1 ? page : '/path';
      },
    };
    const result = checkEntry(state, hostile, 'billing');
    expect(result).toEqual({ kind: 'declared', name: 'billing.paid', time_produced: 7, generation: 3, page });
    expect(generationReads).toBe(1);
    expect(pageReads).toBe(1);
  });

  it('returns the generation as stated, whatever its value, for the receipt to check', () => {
    const { state } = make('development');
    for (const generation of ['0', -1, 0.5, null, undefined, 2]) {
      expect(checkEntry(state, entry({ generation }), 'billing')?.generation).toBe(generation);
    }
  });
});

describe('every accepted kind is copied and capped', () => {
  it('a listed package name gets the copy, the cap and keeps its kind', () => {
    const names = PACKAGE_DEFINED_NAMES as Set<string>;
    names.add('frontx.listed');
    try {
      const { state, logError } = make('development');
      const data = { a: { b: 1 } };
      const ok = checkEntry(state, entry({ kind: 'package', name: 'frontx.listed', data }), 'billing');
      expect(ok?.kind).toBe('package');
      expect(ok?.data).toEqual(data);
      expect(ok?.data).not.toBe(data);
      const big = checkEntry(
        state,
        entry({ kind: 'package', name: 'frontx.listed', data: { k: 'x'.repeat(2100) } }),
        'billing',
      );
      expect(big).toBeUndefined();
      expect(logError).toHaveBeenCalledTimes(1);
    } finally {
      names.delete('frontx.listed');
    }
  });
});

describe('copy budget', () => {
  const dropsWithDataCapNotice = (data: Record<string, unknown>) => {
    const { state, notice, logError } = make('development');
    expect(checkEntry(state, entry({ data }), 'billing')).toBeUndefined();
    expect(notice).toHaveBeenCalledTimes(1);
    expect(String(notice.mock.calls[0]?.join(' '))).toContain('is larger than 2048 bytes');
    expect(logError).toHaveBeenCalledTimes(1);
  };

  it('drops a shared-node DAG of depth 30 with the data-cap notice', () => {
    let node: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 30; i++) {
      node = { a: node, b: node };
    }
    dropsWithDataCapNotice({ root: node });
  });

  it('drops a sparse array of length 5e6 with the data-cap notice', () => {
    dropsWithDataCapNotice({ list: new Array(5_000_000) });
  });
});
