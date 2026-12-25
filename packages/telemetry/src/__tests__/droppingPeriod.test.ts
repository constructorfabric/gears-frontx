// A real reporter piped into a real client's receiver: a microfrontend record made while the shell
// drops its own records reaches no connector, however long the reporter kept it. Verifies
// cpt-frontx-telemetry-dod-microfrontend-reporting-denied-period,
// cpt-frontx-telemetry-dod-consent-gate-denied-end, cpt-frontx-telemetry-dod-consent-gate-holding-off
// and cpt-frontx-telemetry-dod-consent-gate-pause. The fake timers drive the page clock.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { TelemetryConsentState } from '../connectors/types';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryConsentOptions } from '../utils/types';
import { connectedClient } from './helpers/client';
import { sharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';

let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ now: 1e12 });
  for (const method of ['info', 'log'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const REPORT_INTERVAL = 1000;
const wait = (ms: number) => vi.advanceTimersByTime(ms);

// A client that has not started, and a mounted microfrontend whose records and the shell's own are
// told apart by name. `handOver` is the reporter's own timer or an explicit flush.
function page(state: TelemetryConsentState, consent: Omit<TelemetryConsentOptions, 'consentSource' | 'consentWriter'> = {}) {
  const { telemetry, calls, answer } = connectedClient({
    answer: sharedAnswer({ state }),
    consent,
    config: { verbose: true },
  });
  const reporter = createTelemetryReporter<{ 'billing.made': Record<string, never> }>({
    namespace: 'billing',
    entryId: 'billing-entry',
    send: (payload) => telemetry.receiveReport(JSON.parse(JSON.stringify(payload))),
    acceptsReportsSource: (listener) => listener(telemetry.acceptsReports()),
    reportContext: () => telemetry.reportContext(),
  });
  // The catalog type only fixes the namespace; each record is named on its own.
  const report = (id: string) =>
    (reporter.record as unknown as (name: string, data: object) => void)(`billing.${id}`, {});
  onTestFinished(() => {
    reporter.dispose();
    telemetry.destroy();
  });
  // The shell and the microfrontend each make one record now.
  const both = (id: string) => {
    telemetry.logEvent(`shell.${id}`);
    report(id);
  };
  const names = () =>
    calls.flatMap((call) => (call.kind === 'record' && call.name !== 'session_start' ? [call.name] : []));
  // The records of each source that reached the connector, by the identifier `both` gave them.
  const delivered = () => {
    const of = (prefix: string) =>
      names().flatMap((name) => (name.startsWith(prefix) ? [name.slice(prefix.length)] : []));
    return { shell: of('shell.'), mfe: of('billing.') };
  };
  const start = () => {
    telemetry.start();
    settle();
    wait(5);
  };
  // The consent source fails and the backup check finds it, or it answers again.
  const pause = () => {
    answer.failReads('throw');
    wait(1000);
    expect(calls.at(-1)).toEqual({ kind: 'consent', state: 'unknown' });
  };
  const endPause = () => {
    answer.restoreReads();
    wait(1000);
    settle();
  };
  return { telemetry, reporter, report, calls, answer, both, names, delivered, start, pause, endPause };
}

const dropLogs = () =>
  (errors.mock.calls as unknown[][]).map((call) => String(call[0])).filter((line) => line.includes('at a time whose records'));

describe('holding off, consent unknown', () => {
  const holdingOff = { holdWhileUnknown: false };

  it('a dialog made before the grant and handed over by the timer after it is dropped, as the shell record of that moment', () => {
    const p = page('unknown', holdingOff);
    p.start();
    p.telemetry.recordDialogOpened('shell_dialog');
    p.reporter.recordDialogOpened('invoice_edit');
    wait(500);
    p.telemetry.setConsent('granted');
    settle();
    wait(REPORT_INTERVAL);
    settle();
    expect(p.names()).toEqual([]);
    expect(dropLogs()).toHaveLength(1);
  });

  it('a record made after the grant is delivered, also from the payload that carries one made before it', () => {
    const p = page('unknown', holdingOff);
    p.start();
    p.both('before');
    wait(100);
    p.telemetry.setConsent('granted');
    settle();
    wait(1);
    p.both('after');
    wait(REPORT_INTERVAL);
    settle();
    expect(p.delivered()).toEqual({ shell: ['after'], mfe: ['after'] });
  });

  it('a record made in the millisecond of the grant is dropped', () => {
    const p = page('unknown', holdingOff);
    p.start();
    p.telemetry.setConsent('granted');
    settle();
    p.report('same_ms');
    wait(REPORT_INTERVAL);
    settle();
    expect(p.delivered().mfe).toEqual([]);
  });

  it('a record made in a second unknown period is dropped after the second grant', () => {
    const p = page('granted', holdingOff);
    p.start();
    p.telemetry.setConsent('unknown');
    settle();
    wait(5);
    p.both('unknown');
    wait(5);
    p.telemetry.setConsent('granted');
    settle();
    wait(REPORT_INTERVAL);
    settle();
    expect(p.delivered()).toEqual({ shell: [], mfe: [] });
  });

  it('a record made while unknown counts as granted is delivered', () => {
    const p = page('unknown', { ...holdingOff, unsetCountsAsGranted: true });
    p.start();
    p.both('unknown');
    wait(5);
    p.telemetry.setConsent('granted');
    settle();
    wait(REPORT_INTERVAL);
    settle();
    expect(p.delivered()).toEqual({ shell: ['unknown'], mfe: ['unknown'] });
  });
});

describe('holding on, consent unknown', () => {
  it('a record handed over while unknown is held and released on the grant', () => {
    const p = page('unknown');
    p.start();
    p.both('unknown');
    wait(REPORT_INTERVAL);
    settle();
    expect(p.names()).toEqual([]);
    p.telemetry.setConsent('granted');
    settle();
    expect(p.delivered()).toEqual({ shell: ['unknown'], mfe: ['unknown'] });
  });

  it('a record made while unknown and handed over after the grant is delivered', () => {
    const p = page('unknown');
    p.start();
    p.both('unknown');
    wait(100);
    p.telemetry.setConsent('granted');
    settle();
    wait(REPORT_INTERVAL);
    settle();
    expect(p.delivered()).toEqual({ shell: ['unknown'], mfe: ['unknown'] });
    expect(dropLogs()).toEqual([]);
  });
});

describe('a pause over a stored grant', () => {
  // The reporter keeps its records until the case flushes, as one whose shell has not answered.
  it.each([
    ['granted', {}],
    ['unknown', { unsetCountsAsGranted: true }],
  ] as const)('drops a record made during it and delivers one made before or after it, stored %s', (state, consent) => {
    const p = page(state, consent);
    p.start();
    const send = vi.spyOn(p.telemetry, 'receiveReport');
    const kept: unknown[] = [];
    send.mockImplementation((payload) => void kept.push(payload));
    p.both('before');
    wait(5);
    p.pause();
    wait(5);
    p.both('during');
    wait(5);
    p.endPause();
    wait(5);
    p.both('after');
    p.reporter.flush();
    send.mockRestore();
    for (const payload of kept) {
      p.telemetry.receiveReport(payload);
    }
    settle();
    expect(kept.flatMap((payload) => (payload as { entries: unknown[] }).entries)).toHaveLength(3);
    expect(p.delivered()).toEqual({ shell: ['before', 'after'], mfe: ['before', 'after'] });
    expect(dropLogs()).toHaveLength(1);
  });

  it('two pauses: a record made between them is delivered, one made during either is dropped', () => {
    const p = page('granted');
    p.start();
    const kept: unknown[] = [];
    const send = vi.spyOn(p.telemetry, 'receiveReport').mockImplementation((payload) => void kept.push(payload));
    for (const round of ['one', 'two']) {
      p.pause();
      wait(5);
      p.both(`during_${round}`);
      wait(5);
      p.endPause();
      wait(5);
      p.both(`after_${round}`);
    }
    p.reporter.flush();
    send.mockRestore();
    kept.forEach((payload) => p.telemetry.receiveReport(payload));
    settle();
    expect(p.delivered()).toEqual({ shell: ['after_one', 'after_two'], mfe: ['after_one', 'after_two'] });
  });
});

describe('before the client starts', () => {
  it.each([
    ['granted', {}],
    ['unknown', {}],
    ['unknown', { unsetCountsAsGranted: true }],
  ] as const)('a record made before start and handed over after it is dropped, one made after start is delivered: stored %s, %o', (state, consent) => {
    const p = page(state, consent);
    expect(p.telemetry.reportContext().generation).toEqual(expect.any(Number));
    p.both('before_start');
    wait(100);
    p.start();
    p.both('after_start');
    wait(REPORT_INTERVAL);
    p.telemetry.setConsent('granted');
    settle();
    expect(p.delivered()).toEqual({ shell: ['after_start'], mfe: ['after_start'] });
  });
});
