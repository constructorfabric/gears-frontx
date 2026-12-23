import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConsentGate } from '../connectors/consentGate';
import type { ConsentChangeDeps } from '../connectors/consentGate';
import { createInspector } from '../inspector/inspector';
import type { BuildKind } from '../build-kind/kind';
import { currentMessageChannel } from './helpers/messageChannel';

const rec = (name: string, extra: object = {}) => Object.freeze({ name, ...extra }) as never;

function make(kind: BuildKind = 'development', consent?: { holdWhileUnknown?: boolean }, hasRecordHandler = true) {
  const notice = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  const gate = createConsentGate({ consent, inspector: createInspector(kind), hasRecordHandler });
  const dispatched: { name: string }[] = [];
  const deps: ConsentChangeDeps = {
    dispatchRecord: (r) => dispatched.push(r as never),
    logger: { logError: vi.fn() },
    isDestroyed: () => false,
    dispatchConsentChange: () => undefined,
    dispatchIdentityChange: () => undefined,
    isDispatchOpen: () => true,
  };
  const add = (name: string, marked: boolean, extra: object = {}) =>
    gate.applyRules(rec(name, extra), deps, gate.accessor.generation(), marked);
  const names = () => gate.testHooks.heldRecords().map((r) => (r as { name: string }).name);
  return { gate, notice, deps, dispatched, add, names };
}

afterEach(() => vi.restoreAllMocks());

describe('mfe limit: sizes', () => {
  it('600 marked keep every held shell record and the newest 500 marked', () => {
    const { gate, add, names } = make();
    for (let i = 0; i < 5; i++) add(`s${i}`, false);
    for (let i = 0; i < 600; i++) add(`m${i}`, true);
    expect(gate.accessor.shellLimitSize()).toBe(5);
    expect(gate.accessor.mfeLimitSize()).toBe(500);
    const held = names();
    expect(held.filter((n) => n.startsWith('s'))).toHaveLength(5);
    expect(held).toContain('m599');
    expect(held).toContain('m100');
    expect(held).not.toContain('m99');
  });

  it('1100 shell records keep every held marked record', () => {
    const { gate, add, names } = make();
    for (let i = 0; i < 3; i++) add(`m${i}`, true);
    for (let i = 0; i < 1100; i++) add(`s${i}`, false);
    expect(gate.accessor.shellLimitSize()).toBe(1000);
    expect(gate.accessor.mfeLimitSize()).toBe(3);
    expect(names()).toEqual(expect.arrayContaining(['m0', 'm1', 'm2']));
  });

  it('an unmarked copy counts against the shell limit', () => {
    const { gate, add } = make();
    for (let i = 0; i < 1001; i++) add(`s${i}`, false);
    expect(gate.accessor.shellLimitSize()).toBe(1000);
    expect(gate.accessor.mfeLimitSize()).toBe(0);
  });
});

describe('mfe limit: release and drops', () => {
  it('a grant releases interleaved records in arrival order, whatever their produced time', () => {
    const { gate, add, deps, dispatched } = make();
    add('a', false);
    add('b', true, { context_mfe_produced_time: 5 });
    add('c', false);
    add('d', true, { context_mfe_produced_time: 1 });
    gate.setConsent('granted', deps);
    expect(dispatched).toEqual([]);
    currentMessageChannel()?.deliverAll();
    expect(dispatched.map((r) => r.name)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a denial leaves both limits empty', () => {
    const { gate, add, deps } = make();
    add('a', false);
    add('b', true);
    gate.setConsent('denied', deps);
    expect(gate.accessor.shellLimitSize()).toBe(0);
    expect(gate.accessor.mfeLimitSize()).toBe(0);
  });

  it('a destroy leaves both limits empty', () => {
    const { gate, add } = make();
    add('a', false);
    add('b', true);
    gate.destroyDrop();
    expect(gate.accessor.shellLimitSize()).toBe(0);
    expect(gate.accessor.mfeLimitSize()).toBe(0);
  });

  it('with holding off both stay empty', () => {
    const { gate, add } = make('development', { holdWhileUnknown: false });
    add('a', false);
    add('b', true);
    expect(gate.accessor.shellLimitSize()).toBe(0);
    expect(gate.accessor.mfeLimitSize()).toBe(0);
  });
});

describe('mfe limit: notice', () => {
  it('shows one notice when the limit is full and ten more arrive', () => {
    const { add, notice } = make('development');
    for (let i = 0; i < 500; i++) add(`m${i}`, true);
    expect(notice).not.toHaveBeenCalled();
    for (let i = 0; i < 10; i++) add(`x${i}`, true);
    expect(notice).toHaveBeenCalledTimes(1);
    expect(String(notice.mock.calls[0][0])).toContain('microfrontend limit of 500');
  });

  it('shows a second notice in a later period of unknown', () => {
    const { gate, add, deps, notice } = make('development');
    for (let i = 0; i < 501; i++) add(`m${i}`, true);
    expect(notice).toHaveBeenCalledTimes(1);
    gate.setConsent('granted', deps);
    gate.setConsent('unknown', deps);
    for (let i = 0; i < 501; i++) add(`n${i}`, true);
    expect(notice).toHaveBeenCalledTimes(2);
  });

  it('shows no notice in a production build', () => {
    const { gate, add, notice } = make('production');
    for (let i = 0; i < 600; i++) add(`m${i}`, true);
    expect(gate.accessor.mfeLimitSize()).toBe(500);
    expect(notice).not.toHaveBeenCalled();
  });

  it('the start notice names both limits under unknown with holding on', () => {
    const { gate, deps, notice } = make('development');
    gate.startPass({ ...deps, userInfo: { identify: vi.fn(), clear: vi.fn() } });
    const text = String(notice.mock.calls[0][0]);
    expect(text).toContain('up to 1000 of the shell\'s own records');
    expect(text).toContain('up to 500 microfrontend records');
  });
});
