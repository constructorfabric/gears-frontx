// Verifies cpt-frontx-telemetry-dod-interaction-error-events-reporter-calls (runtime half).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryReportPayload } from '../reporting/payload';
import { generationZero } from './helpers/report';

const consoleMethods = ['log', 'info', 'warn', 'error', 'debug', 'trace', 'groupCollapsed', 'groupEnd'] as const;

beforeEach(() => {
  // The page clock the reporter stamps entries with starts at the fake timers' `now`.
  vi.useFakeTimers({ now: 1_000_000 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup() {
  const sent: TelemetryReportPayload[] = [];
  let listener: ((answer: boolean) => void) | undefined;
  const reporter = createTelemetryReporter({
    namespace: 'billing',
    entryId: 'billing-mfe',
    send: (payload) => void sent.push(payload),
    acceptsReportsSource: (l) => {
      listener = l;
    },
    reportContext: generationZero,
  });
  return { reporter, sent, answer: (value: boolean) => listener?.(value) };
}

describe('the reporter four calls', () => {
  it('buffer package entries with the names, data and production time, and return undefined', () => {
    const { reporter, sent, answer } = setup();
    answer(true);
    const results = [
      reporter.recordDialogOpened('invoice_edit'),
      reporter.recordDialogClosed('invoice_edit'),
      reporter.recordAction('invoice.pay', 'primary'),
      reporter.recordAction('invoice.delete', 'destructive'),
    ];
    vi.advanceTimersByTime(10);
    results.push(reporter.reportError('invoice_load_failed'));
    reporter.flush();
    expect(results).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(sent).toHaveLength(1);
    expect(sent[0].entries).toEqual([
      { kind: 'package', name: 'frontx.dialog_opened', data: { dialog_id: 'invoice_edit' }, time_produced: 1_000_000, generation: 0, page: null },
      { kind: 'package', name: 'frontx.dialog_closed', data: { dialog_id: 'invoice_edit' }, time_produced: 1_000_000, generation: 0, page: null },
      {
        kind: 'package',
        name: 'frontx.action_performed',
        data: { action_id: 'invoice.pay', action_kind: 'primary' },
        time_produced: 1_000_000,
        generation: 0,
        page: null,
      },
      {
        kind: 'package',
        name: 'frontx.action_performed',
        data: { action_id: 'invoice.delete', action_kind: 'destructive' },
        time_produced: 1_000_000,
        generation: 0,
        page: null,
      },
      { kind: 'package', name: 'frontx.error_occurred', data: { error_kind: 'invoice_load_failed' }, time_produced: 1_000_010, generation: 0, page: null },
    ]);
  });

  it('send an invalid identity as given, never throwing', () => {
    const { reporter, sent, answer } = setup();
    answer(true);
    expect(() => {
      reporter.recordDialogOpened('Edit Invoice');
      reporter.recordAction('x', 'secondary' as never);
      reporter.reportError(new Error('boom') as never);
    }).not.toThrow();
    reporter.flush();
    expect(sent[0].entries.map((e) => e.data)).toEqual([
      { dialog_id: 'Edit Invoice' },
      { action_id: 'x', action_kind: 'secondary' },
      { error_kind: expect.any(Error) },
    ]);
  });

  it('add only the two page listeners and print nothing', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const spies = consoleMethods.map((m) => vi.spyOn(console, m).mockImplementation(() => undefined));
    const { reporter, answer } = setup();
    answer(true);
    reporter.recordDialogOpened('Not Valid');
    reporter.recordAction('invoice.pay', 'secondary' as never);
    reporter.reportError('invoice_load_failed');
    window.dispatchEvent(new ErrorEvent('error'));
    reporter.flush();
    reporter.dispose();
    expect(add.mock.calls.map(([type]) => type).sort()).toEqual(['pagehide', 'visibilitychange']);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('send nothing after dispose or while the shell does not accept reports', () => {
    const silent = setup();
    silent.answer(false);
    silent.reporter.recordDialogOpened('invoice_edit');
    silent.reporter.reportError('invoice_load_failed');
    silent.reporter.flush();
    vi.advanceTimersByTime(5000);
    expect(silent.sent).toEqual([]);

    const disposed = setup();
    disposed.answer(true);
    disposed.reporter.dispose();
    expect(disposed.reporter.recordAction('invoice.pay', 'primary')).toBeUndefined();
    disposed.reporter.recordDialogClosed('invoice_edit');
    disposed.reporter.flush();
    vi.advanceTimersByTime(5000);
    expect(disposed.sent).toEqual([]);
  });
});
