// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-stamp and the reporter half of
// cpt-frontx-telemetry-dod-microfrontend-reporting-tracker-generation: the reporter reads the report
// context once for each record, when it makes it, stamps the entry with what it read, drops a record
// it cannot stamp silently, and gives its flow trackers the generation.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryReportContext, TelemetryReportPayload } from '../reporting/payload';

type Cat = { 'billing.opened': { n: number } };

const PAGE_A = '0b8a9c2e-1f3d-4a5b-8c6d-7e8f9a0b1c2d';
const PAGE_B = '1c9bad3f-2a4e-4b6c-9d7e-8f9a0b1c2d3e';
const consoleMethods = ['log', 'info', 'warn', 'error', 'debug', 'trace', 'groupCollapsed', 'groupEnd'] as const;
let consoleSpies: ReturnType<typeof vi.spyOn>[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  consoleSpies = consoleMethods.map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const consoleCalls = () => consoleSpies.reduce((n, s) => n + s.mock.calls.length, 0);

function setup(reportContext: unknown) {
  const sent: TelemetryReportPayload[] = [];
  let listener: ((answer: boolean) => void) | undefined;
  const reporter = createTelemetryReporter<Cat>({
    namespace: 'billing',
    entryId: 'billing-mfe',
    send: (payload) => void sent.push(payload),
    acceptsReportsSource: (l) => {
      listener = l;
    },
    reportContext: reportContext as () => TelemetryReportContext,
  });
  onTestFinished(() => reporter.dispose());
  const entries = () => sent.flatMap((p) => p.entries);
  return { reporter, sent, entries, answer: (value: boolean) => listener?.(value) };
}

// A report context the test steers: `next` is what the following call returns, or throws.
function steered(initial: unknown) {
  let next: unknown = initial;
  let throws = false;
  const fn = vi.fn(() => {
    if (throws) {
      throw new Error('context failed');
    }
    return next;
  });
  return {
    fn,
    set: (value: unknown) => {
      throws = false;
      next = value;
    },
    fail: () => {
      throws = true;
    },
  };
}

describe('the stamp of each record', () => {
  it('each entry carries the values of the call made for it, also when handed over after they changed', () => {
    let call = 0;
    const context = vi.fn(() => {
      call += 1;
      return { generation: call, page: call % 2 ? PAGE_A : null };
    });
    const { reporter, entries, answer } = setup(context);
    answer(true);
    reporter.record('billing.opened', { n: 1 });
    reporter.record('billing.opened', { n: 2 });
    reporter.record('billing.opened', { n: 3 });
    expect(context).toHaveBeenCalledTimes(3);
    // The function now answers other values; the hand-over must not read it again.
    context.mockImplementation(() => ({ generation: 99, page: PAGE_B }));
    vi.advanceTimersByTime(1000);
    expect(context).toHaveBeenCalledTimes(3);
    expect(entries().map((e) => [e.data?.n, e.generation, e.page])).toEqual([
      [1, 1, PAGE_A],
      [2, 2, null],
      [3, 3, PAGE_A],
    ]);
  });

  it('a record held with no answer keeps the stamp of the moment it was made', () => {
    const context = steered({ generation: 0, page: PAGE_A });
    const { reporter, entries, answer } = setup(context.fn);
    reporter.record('billing.opened', { n: 1 });
    context.set({ generation: 1, page: PAGE_B });
    reporter.record('billing.opened', { n: 2 });
    answer(true);
    expect(entries().map((e) => [e.generation, e.page])).toEqual([
      [0, PAGE_A],
      [1, PAGE_B],
    ]);
    expect(context.fn).toHaveBeenCalledTimes(2);
  });

  it('passes the page reference as given, and takes the generation as given whatever number it is', () => {
    const context = steered({ generation: -3.5, page: '/not-checked-here' });
    const { reporter, entries, answer } = setup(context.fn);
    answer(true);
    reporter.record('billing.opened', { n: 1 });
    reporter.flush();
    expect(entries()[0]).toMatchObject({ generation: -3.5, page: '/not-checked-here' });
  });

  it('reads the report context with no argument', () => {
    const context = steered({ generation: 0, page: null });
    const { reporter, answer } = setup(context.fn);
    answer(true);
    reporter.record('billing.opened', { n: 1 });
    expect(context.fn.mock.calls).toEqual([[]]);
  });
});

describe('a record the reporter cannot stamp', () => {
  it.each([
    ['the function missing', undefined],
    ['not a function', { generation: 0, page: null }],
    ['a function that throws', 'throw'],
    ['a function that returns undefined', () => undefined],
    ['a function that returns null', () => null],
    ['a function that returns a number', () => 5],
    ['a function that returns a string', () => 'context'],
    ['a generation that is a string', () => ({ generation: '0', page: null })],
    ['no generation', () => ({ page: PAGE_A })],
  ])('with %s: dropped, the records around it sent in order, nothing printed', (_label, bad) => {
    let failing = false;
    const good = { generation: 4, page: PAGE_A };
    const context =
      typeof bad === 'function' || bad === 'throw'
        ? () => {
            if (!failing) {
              return good;
            }
            if (bad === 'throw') {
              throw new Error('context failed');
            }
            return (bad as () => unknown)();
          }
        : undefined;
    const reporterContext = context ?? bad;
    const { reporter, entries, answer } = setup(reporterContext);
    answer(true);
    if (context) {
      reporter.record('billing.opened', { n: 1 });
      failing = true;
      reporter.record('billing.opened', { n: 2 });
      reporter.recordAction('invoice.pay', 'primary');
      failing = false;
      reporter.record('billing.opened', { n: 3 });
      reporter.flush();
      expect(entries().map((e) => e.data?.n)).toEqual([1, 3]);
    } else {
      reporter.record('billing.opened', { n: 2 });
      reporter.recordAction('invoice.pay', 'primary');
      reporter.flush();
      expect(entries()).toEqual([]);
    }
    expect(consoleCalls()).toBe(0);
  });

  it('is never held: with no answer and no report context, 5 records and then true send nothing', () => {
    const { reporter, sent, answer } = setup(() => undefined);
    for (let i = 0; i < 5; i++) {
      reporter.record('billing.opened', { n: i });
    }
    answer(true);
    reporter.flush();
    vi.advanceTimersByTime(5000);
    expect(sent).toEqual([]);
    expect(consoleCalls()).toBe(0);
  });

  it('does not push a stamped record out of a held buffer', () => {
    const context = steered({ generation: 0, page: null });
    const { reporter, entries, answer } = setup(context.fn);
    for (let i = 0; i < 100; i++) {
      reporter.record('billing.opened', { n: i });
    }
    context.set(undefined);
    for (let i = 100; i < 110; i++) {
      reporter.record('billing.opened', { n: i });
    }
    answer(true);
    expect(entries().map((e) => e.data?.n)).toEqual(Array.from({ length: 100 }, (_, i) => i));
  });

  it('starts no timer', () => {
    const { reporter, answer } = setup(() => {
      throw new Error('x');
    });
    answer(true);
    reporter.record('billing.opened', { n: 1 });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a shell without telemetry', () => {
  it('answers false and gives no report context: every call sends and prints nothing', () => {
    const context = vi.fn(() => undefined);
    const { reporter, sent, answer } = setup(context);
    answer(false);
    reporter.record('billing.opened', { n: 1 });
    reporter.recordDialogOpened('invoice_edit');
    reporter.recordDialogClosed('invoice_edit');
    reporter.recordAction('invoice.pay', 'primary');
    reporter.reportError('invoice_load_failed');
    const tracker = reporter.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    tracker.start();
    tracker.stepViewed('payment');
    tracker.validationFailed('email', 'format');
    tracker.stepFailed();
    tracker.stepCompleted();
    tracker.stepWentBack();
    tracker.complete();
    tracker.cancel();
    reporter.flush();
    vi.advanceTimersByTime(5000);
    reporter.dispose();
    expect(sent).toEqual([]);
    expect(consoleCalls()).toBe(0);
  });

  it('while silent, a record is dropped before the report context is read', () => {
    const context = vi.fn(() => ({ generation: 0, page: null }));
    const { reporter, answer } = setup(context);
    answer(false);
    reporter.record('billing.opened', { n: 1 });
    reporter.reportError('invoice_load_failed');
    expect(context).not.toHaveBeenCalled();
  });
});

describe('the flow tracker of a microfrontend and the generation', () => {
  type Flow = { name: string; attempt: unknown; sequence: unknown; generation: unknown };
  function flowSetup(initial: unknown) {
    const context = steered(initial);
    const side = setup(context.fn);
    side.answer(true);
    const tracker = side.reporter.createFlowTracker({ flowId: 'checkout', steps: ['address', 'payment'] });
    const flows = (): Flow[] => {
      side.reporter.flush();
      return side.entries().map((e) => ({
        name: e.name,
        attempt: e.data?.attempt_id,
        sequence: e.data?.sequence_number,
        generation: e.generation,
      }));
    };
    const everyOtherCall = () => {
      tracker.stepViewed('payment');
      tracker.validationFailed('email', 'format');
      tracker.stepFailed();
      tracker.stepCompleted();
      tracker.stepWentBack();
      tracker.complete();
      tracker.cancel();
    };
    return { context, tracker, flows, everyOtherCall };
  }

  it('a changed generation ends the attempt with no record; the next start opens another', () => {
    const { context, tracker, flows, everyOtherCall } = flowSetup({ generation: 0, page: null });
    tracker.start();
    tracker.stepViewed('address');
    context.set({ generation: 1, page: null });
    everyOtherCall();
    const before = flows();
    expect(before.map((f) => f.name)).toEqual(['frontx.flow_started', 'frontx.flow_step_viewed']);
    expect(before.every((f) => f.generation === 0)).toBe(true);
    tracker.start();
    tracker.complete();
    const after = flows().slice(2);
    expect(after.map((f) => [f.name, f.sequence, f.generation])).toEqual([
      ['frontx.flow_started', 1, 1],
      ['frontx.flow_completed', 2, 1],
    ]);
    expect(after[0].attempt).not.toBe(before[0].attempt);
    expect(after[1].attempt).toBe(after[0].attempt);
  });

  it('started with no report context: the first call whose read gives a generation is refused', () => {
    const { context, tracker, flows, everyOtherCall } = flowSetup(undefined);
    tracker.start();
    tracker.stepViewed('address');
    context.set({ generation: 0, page: null });
    everyOtherCall();
    expect(flows()).toEqual([]);
    tracker.start();
    tracker.complete();
    expect(flows().map((f) => [f.name, f.sequence])).toEqual([
      ['frontx.flow_started', 1],
      ['frontx.flow_completed', 2],
    ]);
  });

  it('started with no report context: the attempt stays open while none answers, and records nothing', () => {
    const { tracker, flows } = flowSetup(undefined);
    tracker.start();
    tracker.stepViewed('address');
    tracker.complete();
    expect(flows()).toEqual([]);
    expect(consoleCalls()).toBe(0);
  });

  it('started with a generation: a call while the function throws is refused, and so is every later one', () => {
    const { context, tracker, flows } = flowSetup({ generation: 2, page: null });
    tracker.start();
    context.fail();
    tracker.stepViewed('payment');
    context.set({ generation: 2, page: null });
    tracker.stepCompleted();
    tracker.complete();
    expect(flows().map((f) => f.name)).toEqual(['frontx.flow_started']);
    expect(consoleCalls()).toBe(0);
  });

  it('started with a generation: a call whose read gives none ends the attempt', () => {
    const { context, tracker, flows } = flowSetup({ generation: 2, page: null });
    tracker.start();
    context.set({ generation: '2', page: null });
    tracker.stepViewed('payment');
    context.set({ generation: 2, page: null });
    tracker.complete();
    expect(flows().map((f) => f.name)).toEqual(['frontx.flow_started']);
  });

  it('reads the report context to compare, to take the generation at start, and once for each stamp', () => {
    const { context, tracker } = flowSetup({ generation: 0, page: null });
    const reads = () => context.fn.mock.calls.length;
    let before = reads();
    tracker.stepFailed();
    expect(reads() - before).toBe(0);
    before = reads();
    tracker.start();
    expect(reads() - before).toBe(2);
    before = reads();
    tracker.stepViewed('payment');
    expect(reads() - before).toBe(2);
    before = reads();
    tracker.start();
    expect(reads() - before).toBe(3);
    before = reads();
    tracker.complete();
    expect(reads() - before).toBe(2);
    before = reads();
    tracker.cancel();
    expect(reads() - before).toBe(0);
  });

  it('an unchanged generation keeps the attempt going', () => {
    const { tracker, flows } = flowSetup({ generation: 5, page: PAGE_A });
    tracker.start();
    tracker.stepViewed('payment');
    tracker.complete();
    expect(flows().map((f) => [f.name, f.sequence, f.generation])).toEqual([
      ['frontx.flow_started', 1, 5],
      ['frontx.flow_step_viewed', 2, 5],
      ['frontx.flow_completed', 3, 5],
    ]);
  });
});
