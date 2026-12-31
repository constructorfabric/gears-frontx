import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryReportContext, TelemetryReportPayload } from '../reporting/payload';
import { generationZero } from './helpers/report';

type Cat = { 'billing.opened': { n: number } };

function makeSource() {
  const state = {
    listener: undefined as undefined | ((a: boolean) => void),
    removeCalls: 0,
  };
  const source = (l: (a: boolean) => void) => {
    state.listener = l;
    return () => {
      state.removeCalls += 1;
    };
  };
  return { state, source };
}

const consoleMethods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];
let addSpy: ReturnType<typeof vi.spyOn>;
let removeSpy: ReturnType<typeof vi.spyOn>;
let docAddSpy: ReturnType<typeof vi.spyOn>;
let docRemoveSpy: ReturnType<typeof vi.spyOn>;
let hidden = false;

function setup(
  opts: Partial<{
    send: (p: TelemetryReportPayload) => unknown;
    source: never;
    reportContext: () => TelemetryReportContext;
  }> = {},
) {
  const sent: TelemetryReportPayload[] = [];
  const { state, source } = makeSource();
  const send = opts.send ?? ((p: TelemetryReportPayload) => void sent.push(p));
  const reporter = createTelemetryReporter<Cat>({
    namespace: 'billing',
    entryId: 'billing-mfe',
    send,
    acceptsReportsSource: source,
    reportContext: opts.reportContext ?? generationZero,
  });
  return { reporter, sent, state };
}

function consoleCalls() {
  return consoleSpies.reduce((n, s) => n + s.mock.calls.length, 0);
}

beforeEach(() => {
  // The page clock the reporter stamps entries with starts at the fake timers' `now`.
  vi.useFakeTimers({ now: 1_000_000 });
  hidden = false;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
  consoleSpies = consoleMethods.map((m) =>
    vi.spyOn(console, m).mockImplementation(() => undefined),
  );
  addSpy = vi.spyOn(window, 'addEventListener');
  removeSpy = vi.spyOn(window, 'removeEventListener');
  docAddSpy = vi.spyOn(document, 'addEventListener');
  docRemoveSpy = vi.spyOn(document, 'removeEventListener');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('declared events (runtime)', () => {
  it('each entry carries the time of its record call', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    vi.advanceTimersByTime(500);
    reporter.record('billing.opened', { n: 2 });
    vi.advanceTimersByTime(500);
    expect(sent).toHaveLength(1);
    expect(sent[0].namespace).toBe('billing');
    expect(sent[0].mfe_entry_id).toBe('billing-mfe');
    expect(sent[0].entries.map((e) => [e.kind, e.name, e.time_produced])).toEqual([
      ['declared', 'billing.opened', 1_000_000],
      ['declared', 'billing.opened', 1_000_500],
    ]);
  });
});

describe('buffer and hand-over', () => {
  it('sends one payload a second after the first record, later records do not delay it', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    vi.advanceTimersByTime(900);
    reporter.record('billing.opened', { n: 2 });
    expect(sent).toHaveLength(0);
    vi.advanceTimersByTime(100);
    expect(sent).toHaveLength(1);
    expect(sent[0].entries).toHaveLength(2);
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(1);
  });

  it('hands over the 100th record at once, in order', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    for (let i = 0; i < 100; i++) reporter.record('billing.opened', { n: i });
    expect(sent).toHaveLength(1);
    expect(sent[0].entries).toHaveLength(100);
    expect(sent[0].entries.map((e) => e.data?.n)).toEqual(Array.from({ length: 100 }, (_, i) => i));
  });

  it('flush hands over before it returns and returns undefined', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    expect(reporter.flush()).toBeUndefined();
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(2000);
    expect(sent).toHaveLength(1);
  });

  it('hands over inside a hidden visibilitychange and on pagehide, not when visible', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    window.dispatchEvent(new Event('visibilitychange'));
    expect(sent).toHaveLength(0);
    hidden = true;
    window.dispatchEvent(new Event('visibilitychange'));
    expect(sent).toHaveLength(1);
    reporter.record('billing.opened', { n: 2 });
    window.dispatchEvent(new Event('pagehide'));
    expect(sent).toHaveLength(2);
    expect(sent[1].entries[0].data).toEqual({ n: 2 });
  });

  it('keeps order across payloads', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    reporter.flush();
    reporter.record('billing.opened', { n: 2 });
    reporter.flush();
    expect(sent.map((p) => p.entries[0].data?.n)).toEqual([1, 2]);
  });
});

describe('accepts-reports answer', () => {
  it('holds the newest 100 of 105 with no answer, then hands them over on true', () => {
    const { reporter, sent, state } = setup();
    for (let i = 0; i < 105; i++) reporter.record('billing.opened', { n: i });
    vi.advanceTimersByTime(5000);
    reporter.flush();
    expect(sent).toHaveLength(0);
    state.listener?.(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].entries.map((e) => e.data?.n)).toEqual(
      Array.from({ length: 100 }, (_, i) => i + 5),
    );
  });

  it('answers false: nothing sent, nothing printed', () => {
    const { reporter, sent, state } = setup();
    reporter.record('billing.opened', { n: 1 });
    state.listener?.(false);
    reporter.record('billing.opened', { n: 2 });
    reporter.flush();
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(0);
    expect(consoleCalls()).toBe(0);
  });

  it('true then false drops the buffer and sends nothing more; true again resumes', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    state.listener?.(false);
    vi.advanceTimersByTime(5000);
    reporter.flush();
    expect(sent).toHaveLength(0);
    state.listener?.(true);
    reporter.record('billing.opened', { n: 2 });
    reporter.flush();
    expect(sent).toHaveLength(1);
    expect(sent[0].entries).toHaveLength(1);
  });

  it('ignores a value that is neither true nor false', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    (state.listener as (a: unknown) => void)('maybe');
    reporter.record('billing.opened', { n: 1 });
    reporter.flush();
    expect(sent).toHaveLength(1);
  });
});

describe('reporter scope', () => {
  it('adds only the two page listeners and no error listener', () => {
    setup();
    expect(addSpy.mock.calls.map((c: unknown[]) => c[0]).sort()).toEqual([
      'pagehide',
      'visibilitychange',
    ]);
  });

  it('has no identify, reset or consent member', () => {
    const { reporter } = setup();
    expect(Object.keys(reporter).sort()).toEqual([
      'createFlowTracker',
      'dispose',
      'flush',
      'record',
      'recordAction',
      'recordDialogClosed',
      'recordDialogOpened',
      'reportError',
    ]);
  });

  it('survives a throwing send and the next batch is still sent', () => {
    let calls = 0;
    const sent: TelemetryReportPayload[] = [];
    const { reporter, state } = setup({
      send: (p) => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        sent.push(p);
      },
    });
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    expect(() => reporter.flush()).not.toThrow();
    reporter.record('billing.opened', { n: 2 });
    expect(reporter.flush()).toBeUndefined();
    expect(sent).toHaveLength(1);
    expect(consoleCalls()).toBe(0);
  });

  it('survives a rejecting send and the next batch is still sent', async () => {
    let calls = 0;
    const sent: TelemetryReportPayload[] = [];
    const { reporter, state } = setup({
      send: (p) => {
        calls += 1;
        if (calls === 1) return Promise.reject(new Error('no'));
        sent.push(p);
        return undefined;
      },
    });
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    expect(reporter.flush()).toBeUndefined();
    await Promise.resolve();
    reporter.record('billing.opened', { n: 2 });
    reporter.flush();
    expect(sent).toHaveLength(1);
    expect(consoleCalls()).toBe(0);
  });

  it('a throwing remove function does not make dispose throw', () => {
    const sent: TelemetryReportPayload[] = [];
    let listener: undefined | ((a: boolean) => void);
    const reporter = createTelemetryReporter<Cat>({
      namespace: 'billing',
      entryId: 'e',
      send: (p) => void sent.push(p),
      acceptsReportsSource: (l) => {
        listener = l;
        return () => {
          throw new Error('x');
        };
      },
      reportContext: generationZero,
    });
    listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    expect(() => reporter.dispose()).not.toThrow();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    reporter.record('billing.opened', { n: 2 });
    reporter.flush();
    expect(sent).toHaveLength(0);
    expect(consoleCalls()).toBe(0);
  });

  it('a throwing subscribe leaves no answer; records are held and dropped at dispose', () => {
    const sent: TelemetryReportPayload[] = [];
    const reporter = createTelemetryReporter<Cat>({
      namespace: 'billing',
      entryId: 'e',
      send: (p) => void sent.push(p),
      acceptsReportsSource: () => {
        throw new Error('x');
      },
      reportContext: generationZero,
    });
    reporter.record('billing.opened', { n: 1 });
    vi.advanceTimersByTime(5000);
    expect(() => reporter.dispose()).not.toThrow();
    reporter.record('billing.opened', { n: 2 });
    reporter.flush();
    expect(sent).toHaveLength(0);
    expect(consoleCalls()).toBe(0);
  });
});

describe('dispose', () => {
  it('removes listeners, timer and source listener, and ignores later calls', () => {
    const { reporter, sent, state } = setup();
    state.listener?.(true);
    reporter.record('billing.opened', { n: 1 });
    reporter.dispose();
    expect(removeSpy.mock.calls.map((c: unknown[]) => c[0]).sort()).toEqual([
      'pagehide',
      'visibilitychange',
    ]);
    expect(state.removeCalls).toBe(1);
    // Every listener the reporter added, on window and on document, is removed.
    const pairs = (spy: ReturnType<typeof vi.spyOn>) =>
      spy.mock.calls.map((c: unknown[]) => c[0]).sort();
    const reporterEvents = (events: unknown[]) =>
      events.filter((e) => e === 'pagehide' || e === 'visibilitychange');
    expect(reporterEvents(pairs(addSpy))).toEqual(reporterEvents(pairs(removeSpy)));
    expect(pairs(docAddSpy)).toEqual(pairs(docRemoveSpy));
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    reporter.record('billing.opened', { n: 2 });
    reporter.flush();
    state.listener?.(true);
    reporter.dispose();
    expect(sent).toHaveLength(0);
    expect(state.removeCalls).toBe(1);
  });

  it('drops what was held with no answer, sends nothing and prints nothing', () => {
    const { reporter, sent, state } = setup();
    reporter.record('billing.opened', { n: 1 });
    reporter.dispose();
    state.listener?.(true);
    vi.advanceTimersByTime(5000);
    expect(sent).toHaveLength(0);
    expect(consoleCalls()).toBe(0);
  });
});
