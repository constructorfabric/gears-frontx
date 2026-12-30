// Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-context-change: the
// `onReportContextChange` callback gets the client's report context at start and whenever the value
// `reportContext()` returns differs from the one it was last given.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryReporter } from '../reporter';
import type { TelemetryReportContext } from '../reporting/payload';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig } from '../utils/types';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { settle, settleMessages } from './helpers/settle';
import { storageStandIn } from './helpers/storageStandIn';
import { currentWebLocks } from './helpers/webLocks';

// Lets a test make the consent gate's start pass throw.
const shared = vi.hoisted(() => ({ failStartPass: undefined as Error | undefined }));

vi.mock('../connectors/consentGate', async (importActual) => {
  const actual = await importActual<typeof import('../connectors/consentGate')>();
  return {
    ...actual,
    createConsentGate: (...args: Parameters<typeof actual.createConsentGate>) => {
      const gate = actual.createConsentGate(...args);
      const startPass = gate.startPass;
      gate.startPass = (deps) => {
        startPass(deps);
        if (shared.failStartPass) {
          throw shared.failStartPass;
        }
      };
      return gate;
    },
  };
});

let notices: string[] = [];
// What was wrong with a call of the callback, in any test here.
let wrongCalls: string[] = [];
let pathCount = 0;
const push = () => window.history.pushState({}, '', `/context-change-${(pathCount += 1)}`);

beforeEach(() => {
  shared.failStartPass = undefined;
  notices = [];
  wrongCalls = [];
  vi.useFakeTimers({ now: 1e12 });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  vi.stubGlobal('localStorage', storageStandIn().storage);
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  vi.spyOn(console, 'info').mockImplementation((line: unknown) => {
    if (String(line).includes('onReportContextChange')) notices.push(String(line));
  });
});

afterEach(() => {
  expect(wrongCalls).toEqual([]);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Client = ReturnType<typeof createTelemetryWithBuildKind>;
type Options = {
  answer?: SharedAnswer;
  build?: BuildKind;
  connector?: TelemetryConnector;
  config?: Partial<TelemetryConfig>;
  /** Runs inside the callback, after the call was noted. */
  inside?: (telemetry: Client, context: TelemetryReportContext) => unknown;
};

function client(options: Options = {}) {
  const told: TelemetryReportContext[] = [];
  const answer = options.answer ?? sharedAnswer({ state: 'granted', revocation: 'r0', reset: 'x0' });
  const telemetry: Client = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      connectors: [{ onRecord: () => {}, ...options.connector }],
      consent: consentOptions(answer),
      onReportContextChange: (context: TelemetryReportContext) => {
        // Noted, not asserted, here: the client catches what the callback throws.
        const current = telemetry.reportContext();
        const last = told.at(-1);
        if (context.generation !== current.generation || context.page !== current.page) {
          wrongCalls.push('not the current report context');
        }
        if (context.generation === last?.generation && context.page === last.page) {
          wrongCalls.push('the value of the last call again');
        }
        told.push({ ...context });
        return options.inside?.(telemetry, context) as void;
      },
      ...options.config,
    } as TelemetryConfig,
    options.build ?? 'development',
  );
  onTestFinished(() => telemetry.destroy());
  return { telemetry, told, answer };
}

function started(options: Options = {}) {
  const c = client(options);
  c.telemetry.start();
  settle();
  expect(c.told).toHaveLength(1);
  return { ...c, generation: c.told[0].generation };
}

describe('onReportContextChange: the first call', () => {
  it('comes inside start(), with the value after a reset called before start, and not before', () => {
    const { telemetry, told } = client();
    telemetry.resetIdentity();
    expect(told).toEqual([]);
    const context = telemetry.reportContext();
    telemetry.start();
    expect(told).toEqual([context]);
    settle();
    expect(told).toHaveLength(1);
  });

  it('comes once with the final value when a connector resets the user while the start pass tells it', () => {
    let reset = false;
    const c = client({
      connector: {
        onConsentChange: () => {
          if (!reset) {
            reset = true;
            c.telemetry.resetIdentity();
          }
        },
      },
    });
    const { generation } = c.telemetry.reportContext();
    c.telemetry.start();
    expect(c.told).toEqual([{ generation: generation + 1, page: null }]);
  });

  it('comes also when the start pass throws, and start throws that error', () => {
    const failure = new Error('start pass failure');
    shared.failStartPass = failure;
    const { telemetry, told } = client();
    expect(() => telemetry.start()).toThrow(failure);
    expect(told).toHaveLength(1);
    telemetry.resetIdentity();
    expect(told).toHaveLength(2);
  });

  it('comes also in a client whose acceptsReports() is false, which tells a reset too', () => {
    const { telemetry, told } = client({
      build: 'production',
      config: { connectors: [], collector: false, consent: undefined },
    });
    expect(telemetry.acceptsReports()).toBe(false);
    telemetry.start();
    expect(told).toEqual([telemetry.reportContext()]);
    telemetry.resetIdentity();
    expect(told).toHaveLength(2);
  });
});

// A microfrontend's reporter fed by the pushed value alone, whose application records and flushes
// inside the first call.
describe('onReportContextChange: a report made inside the first call', () => {
  function pushed(options: Options & { before?: (telemetry: Client) => void } = {}) {
    const records: Record<string, unknown>[] = [];
    let context: TelemetryReportContext | undefined;
    const c = client({
      ...options,
      connector: {
        onRecord: (record) => void records.push(record as unknown as Record<string, unknown>),
        // A record made in the millisecond the client starts is dropped, so the clock moves on here.
        onConsentChange: () => void vi.advanceTimersByTime(3),
      },
      inside: (_telemetry, given) => {
        const first = context === undefined;
        context = given;
        if (first) {
          reporter.record('billing.mounted' as never, {} as never);
          reporter.flush();
        }
      },
    });
    const reporter = createTelemetryReporter({
      namespace: 'billing',
      entryId: 'billing-mfe',
      send: (payload) => void c.telemetry.receiveReport(JSON.parse(JSON.stringify(payload))),
      acceptsReportsSource: (listener) => void listener(c.telemetry.acceptsReports()),
      reportContext: () => context as TelemetryReportContext,
    });
    onTestFinished(() => reporter.dispose());
    options.before?.(c.telemetry);
    return { ...c, records, mounted: () => records.filter((record) => record.name === 'billing.mounted') };
  }

  it.each(['identified', 'anonymous'])('arrives once, after the session start, with session, device and application: %s', (who) => {
    const c = pushed({ before: (telemetry) => (who === 'identified' ? void telemetry.identify('user-1') : undefined) });
    c.telemetry.start();
    settle();
    vi.advanceTimersByTime(5000);
    settle();
    expect(c.records.map((record) => record.name)).toEqual(['session_start', 'billing.mounted']);
    const [start, record] = c.records;
    expect(record.context_session_id).toEqual(expect.any(String));
    expect(record.context_session_id).toBe(start.context_session_id);
    expect(record.context_device_id).toEqual(expect.any(String));
    expect(record.context_device_id).toBe(start.context_device_id);
    expect(record.context_app_name).toBe('shell');
    expect(record.context_mfe_namespace).toBe('billing');
    expect(record.context_user_id).toBe(who === 'identified' ? 'user-1' : undefined);
    expect(c.told).toHaveLength(1);
  });

  it('under unknown consent it waits, and arrives once and enriched after the grant', () => {
    const c = pushed({ answer: sharedAnswer({ state: 'unknown' }) });
    c.telemetry.start();
    settle();
    expect(c.records).toEqual([]);
    c.telemetry.setConsent('granted');
    settle();
    expect(c.mounted()).toHaveLength(1);
    expect(c.mounted()[0].context_session_id).toEqual(expect.any(String));
    expect(c.mounted()[0].context_device_id).toEqual(expect.any(String));
  });

  it('a start hook that throws: the call and the enriched record come before start throws', () => {
    const failure = new Error('start hook failure');
    const c = pushed();
    c.telemetry.plugin({
      name: 'custom',
      setup: (context) => {
        context.addHook('start', () => {
          throw failure;
        });
      },
    });
    expect(() => c.telemetry.start()).toThrow(failure);
    settle();
    expect(c.told).toHaveLength(1);
    expect(c.mounted()).toHaveLength(1);
    expect(c.mounted()[0].context_device_id).toEqual(expect.any(String));
  });

  it('a plugin set-up that throws: the callback is called once before start throws, and later changes are told', () => {
    const failure = new Error('set-up failure');
    const { telemetry, told } = client();
    telemetry.plugin({
      name: 'custom',
      setup: () => {
        throw failure;
      },
    });
    expect(() => telemetry.start()).toThrow(failure);
    expect(told).toHaveLength(1);
    telemetry.resetIdentity();
    expect(told).toHaveLength(2);
  });

  it.each(['setup', 'start'] as const)('a client destroyed in a plugin\'s %s step gets no call', (step) => {
    const { telemetry, told } = client();
    telemetry.plugin({
      name: 'custom',
      setup: (context) => {
        if (step === 'setup') {
          telemetry.destroy();
        } else {
          context.addHook('start', () => telemetry.destroy());
        }
      },
    });
    telemetry.start();
    settle();
    expect(told).toEqual([]);
  });

  it.each<[string, () => SharedAnswer]>([
    ['locked', () => {
      const answer = sharedAnswer();
      answer.failReads({ state: 'granted' });
      return answer;
    }],
    ['paused', () => {
      const answer = sharedAnswer();
      answer.failReads('throw');
      return answer;
    }],
  ])('a client whose gate starts %s gets one call at start', (_name, answer) => {
    const { telemetry, told } = client({ answer: answer() });
    telemetry.start();
    expect(told).toEqual([telemetry.reportContext()]);
  });

  it('a reset a start step asks for is part of the first call, not a second one', () => {
    const { telemetry, told } = client();
    const { generation } = telemetry.reportContext();
    telemetry.plugin({ name: 'custom', setup: () => void telemetry.resetIdentity() });
    telemetry.start();
    expect(told).toEqual([{ generation: generation + 1, page: null }]);
  });
});

describe('onReportContextChange: a change a call in this tab causes', () => {
  it('resetIdentity() is told before the call returns', () => {
    const { telemetry, told, generation } = started();
    telemetry.resetIdentity();
    expect(told.slice(1)).toEqual([{ generation: generation + 1, page: null }]);
    settle();
    expect(told).toHaveLength(2);
  });

  it('identify of a different user is told before the call returns; of the first and the same user, nothing', () => {
    const { telemetry, told, generation } = started();
    telemetry.identify('a');
    telemetry.identify('a');
    expect(told).toHaveLength(1);
    telemetry.identify('b');
    expect(told.slice(1)).toEqual([{ generation: generation + 1, page: null }]);
  });

  it('an own denial is told before the call returns; a second denial, a grant and unknown, nothing', () => {
    const { telemetry, told, generation } = started();
    telemetry.setConsent('denied');
    expect(told.slice(1)).toEqual([{ generation: generation + 1, page: null }]);
    telemetry.setConsent('denied');
    telemetry.setConsent('granted');
    telemetry.setConsent('unknown');
    settle();
    expect(told).toHaveLength(2);
  });

  it('a page view is told before the navigation returns, and a reset tells the page cleared', () => {
    const { telemetry, told, generation } = started();
    push();
    expect(told).toHaveLength(2);
    expect(told[1]).toEqual({ generation, page: expect.any(String) });
    telemetry.logEvent('plain');
    window.history.replaceState({}, '', window.location.pathname);
    expect(told).toHaveLength(2);
    telemetry.resetIdentity();
    expect(told.slice(2)).toEqual([{ generation: generation + 1, page: null }]);
  });

  it('a page view the gate drops is not told', () => {
    const { told } = started({ answer: sharedAnswer({ state: 'denied' }) });
    push();
    expect(told).toHaveLength(1);
  });

  it('a reset a connector handler asks for is told once, before logEvent returns', () => {
    const log: string[] = [];
    const c = started({
      connector: {
        onRecord: () => {
          log.push('record');
          c.telemetry.resetIdentity();
          log.push('handler returns');
        },
        onIdentityChange: () => void log.push('identity'),
      },
      inside: () => void log.push('told'),
    });
    log.length = 0;
    c.telemetry.logEvent('plain');
    expect(log).toEqual(['record', 'handler returns', 'identity', 'told']);
  });
});

describe('onReportContextChange: a change a connector handler causes', () => {
  // A started client whose log has each handler's start and end and each call of the callback. `run`
  // makes one application call and expects one call of the callback, with the final value, after
  // the handlers have returned and before the application call returns, and none in a later task.
  function logged(connector: (log: string[], tab: () => Client) => TelemetryConnector, answer?: SharedAnswer) {
    const log: string[] = [];
    const c: ReturnType<typeof started> = started({
      answer,
      connector: connector(log, () => c.telemetry),
      inside: () => void log.push('told'),
    });
    const run = (call: () => void, generations: number, handlers: string[]): void => {
      log.length = 0;
      c.told.length = 0;
      const before = c.telemetry.reportContext().generation;
      call();
      log.push('call returned');
      const told = [{ generation: before + generations, page: null }];
      expect(c.told).toEqual(told);
      expect(c.telemetry.reportContext()).toEqual(told[0]);
      settle();
      vi.advanceTimersByTime(3000);
      settle();
      expect(c.told).toEqual(told);
      expect(log).toEqual([...handlers, 'told', 'call returned']);
    };
    return { ...c, log, run };
  }

  it('a reset a record handler asks for is told once, before logEvent returns', () => {
    const { telemetry, run } = logged((log, tab) => ({
      onRecord: () => {
        log.push('record');
        tab().resetIdentity();
        log.push('record handled');
      },
    }));
    run(() => telemetry.logEvent('plain'), 1, ['record', 'record handled']);
  });

  it('a reset a record handler asks for during a release of pending records is told in that task', () => {
    const { telemetry, told, log } = logged(
      (entries, tab) => ({
        onRecord: () => {
          entries.push('record');
          tab().resetIdentity();
          entries.push('record handled');
        },
      }),
      sharedAnswer({ state: 'unknown' }),
    );
    const { generation } = telemetry.reportContext();
    telemetry.logEvent('plain');
    telemetry.setConsent('granted');
    expect(log).toEqual(['told']);
    // The grant is stored, then the release task runs; the write of the handler's reset stays waiting.
    currentWebLocks()?.grantNext();
    settleMessages();
    expect(currentWebLocks()?.pending()).toBe(1);
    expect(log).toEqual(['told', 'record', 'record handled', 'told']);
    expect(told.slice(1)).toEqual([{ generation: generation + 1, page: null }]);
    expect(telemetry.reportContext()).toEqual(told[1]);
    settle();
    expect(told).toHaveLength(2);
  });

  it('a denial a consent handler asks for on a grant is told once, before setConsent returns', () => {
    const { telemetry, run } = logged(
      (log, tab) => ({
        onConsentChange: (state) => {
          log.push(state);
          if (state === 'granted') tab().setConsent('denied');
          log.push(`${state} handled`);
        },
      }),
      sharedAnswer({ state: 'unknown' }),
    );
    run(() => telemetry.setConsent('granted'), 1, ['granted', 'granted handled', 'denied', 'denied handled']);
  });

  it('a reset an identity handler asks for is told once, before identify or resetIdentity returns', () => {
    let ask = false;
    const { telemetry, run } = logged((log, tab) => ({
      onIdentityChange: (id) => {
        log.push(`identity ${id}`);
        if (ask) {
          ask = false;
          tab().resetIdentity();
        }
        log.push('handled');
      },
    }));
    ask = true;
    run(() => telemetry.identify('a'), 1, ['identity a', 'handled', 'identity undefined', 'handled']);
    ask = true;
    // Two resets, the application's and the handler's, and one call with the value after both.
    run(() => telemetry.resetIdentity(), 2, ['identity undefined', 'handled', 'identity undefined', 'handled']);
  });
});

describe('onReportContextChange: a change the client applies on its own', () => {
  it('a denial another tab stored is told by the consent check that finds it, once', () => {
    const { told, answer, generation } = started();
    answer.store({ ...answer.stored(), state: 'denied', revocation: 'other' });
    vi.advanceTimersByTime(1000);
    expect(told.slice(1)).toEqual([{ generation: generation + 1, page: null }]);
    vi.advanceTimersByTime(3000);
    expect(told).toHaveLength(2);
  });

  it('a reset and a denial found by one check are one call with the final value, before onIdentityCleared', () => {
    const order: string[] = [];
    const { told, answer, generation } = started({
      connector: { onIdentityChange: () => void order.push('connector') },
      inside: () => void order.push('context'),
      config: { onIdentityCleared: () => void order.push('cleared') },
    });
    order.length = 0;
    answer.store({ state: 'denied', revocation: 'other', reset: 'other' });
    vi.advanceTimersByTime(1000);
    expect(told.slice(1)).toEqual([{ generation: generation + 2, page: null }]);
    expect(order).toEqual(['connector', 'context', 'cleared']);
  });

  it('a reset a connector handler asks for during a check is told with what the check applied', () => {
    let asked = false;
    const c = started({
      connector: {
        onIdentityChange: () => {
          if (!asked) {
            asked = true;
            c.telemetry.resetIdentity();
          }
        },
      },
    });
    c.answer.store({ state: 'denied', revocation: 'other', reset: 'other' });
    vi.advanceTimersByTime(1000);
    expect(asked).toBe(true);
    expect(c.told.slice(1)).toEqual([c.telemetry.reportContext()]);
  });

  it('a denial another tab stored is told by the consent write that finds it', () => {
    const { telemetry, told, answer, generation } = started();
    telemetry.setConsent('unknown');
    answer.store({ ...answer.stored(), state: 'denied', revocation: 'other' });
    expect(told).toHaveLength(1);
    currentWebLocks()?.grantNext();
    expect(told.slice(1)).toEqual([{ generation: generation + 1, page: null }]);
  });

  it('a denial found by the stale check before a record is told before logEvent returns', () => {
    const { telemetry, told, answer, generation } = started();
    answer.store({ ...answer.stored(), state: 'denied', revocation: 'other' });
    // The clock moves and no timer runs, as in a page whose timers are throttled.
    vi.setSystemTime(Date.now() + 5000);
    vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000);
    telemetry.logEvent('plain');
    expect(told.slice(1)).toEqual([{ generation: generation + 1, page: null }]);
  });

  it('a reset onIdentityCleared asks for is told before that call returns', () => {
    const seen: number[] = [];
    const c = started({
      config: {
        onIdentityCleared: () => {
          seen.push(c.told.length);
          c.telemetry.resetIdentity();
          seen.push(c.told.length);
        },
      },
    });
    c.answer.store({ ...c.answer.stored(), reset: 'other' });
    vi.advanceTimersByTime(1000);
    expect(seen).toEqual([2, 3]);
  });
});

describe('onReportContextChange: what the callback does', () => {
  it.each<[BuildKind, number]>([
    ['development', 1],
    ['production', 0],
  ])('a throw is caught: %s build shows %i notice for each, and later changes are told', (build, count) => {
    const { telemetry, told } = started({
      build,
      inside: () => {
        throw new Error('callback broke');
      },
    });
    expect(() => telemetry.resetIdentity()).not.toThrow();
    expect(told).toHaveLength(2);
    expect(notices).toHaveLength(2 * count);
    expect(notices.every((line) => line.includes('callback broke'))).toBe(true);
  });

  it('a promise that rejects is caught with a notice', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      started({ inside: () => Promise.reject(new Error('later')) });
      vi.useRealTimers();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(notices).toEqual([expect.stringContaining('later')]);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('a change it causes is told after it returns, before the call that caused the first one returns', () => {
    const log: string[] = [];
    let calls = 0;
    const given: boolean[] = [];
    const { telemetry, told, generation } = started({
      inside: (tab, context) => {
        calls += 1;
        log.push(`in ${calls}`);
        const before = tab.reportContext().generation;
        if (calls === 2) tab.resetIdentity();
        log.push(`out ${calls}`);
        // The object it was given stays as it was.
        given.push(context.generation === before);
      },
    });
    telemetry.resetIdentity();
    expect(log).toEqual(['in 1', 'out 1', 'in 2', 'out 2', 'in 3', 'out 3']);
    expect(given).toEqual([true, true, true]);
    expect(told.map((context) => context.generation)).toEqual([generation, generation + 1, generation + 2]);
  });

  it('one that causes a change every time stops after 100 calls with one notice, and the next change starts again', () => {
    const { telemetry, told } = client({ inside: (tab) => tab.resetIdentity() });
    telemetry.start();
    expect(told).toHaveLength(100);
    expect(notices).toHaveLength(1);
    telemetry.resetIdentity();
    expect(told).toHaveLength(200);
    expect(notices).toHaveLength(1);
  });

  it('changing the object it was given changes nothing', () => {
    const { telemetry, told } = started({ inside: (_tab, context) => void (context.generation = -1) });
    telemetry.identify('a');
    expect(told).toHaveLength(1);
  });
});

describe('onReportContextChange: when nothing is called', () => {
  it('nothing after destroy(), for an own reset, a page view or a change destroy itself applies', () => {
    const { telemetry, told, answer } = started();
    answer.store({ ...answer.stored(), state: 'denied', revocation: 'other' });
    telemetry.destroy();
    telemetry.resetIdentity();
    telemetry.setConsent('denied');
    push();
    vi.advanceTimersByTime(5000);
    settle();
    expect(told).toHaveLength(1);
  });

  it('nothing more once the first call destroyed the client, and nothing start() installed is left', () => {
    const { pushState } = window.history;
    const onRecord = vi.fn();
    const { telemetry, told } = client({
      connector: { onRecord },
      inside: (tab) => {
        tab.resetIdentity();
        tab.destroy();
      },
    });
    telemetry.start();
    expect(told).toHaveLength(1);
    expect(window.history.pushState).toBe(pushState);
    onRecord.mockClear();
    push();
    window.dispatchEvent(new Event('pagehide'));
    vi.advanceTimersByTime(5000);
    settle();
    expect(onRecord).not.toHaveBeenCalled();
    expect(told).toHaveLength(1);
  });

  it('nothing without a window: at start, and for a change a check applies after the window is gone', () => {
    const { telemetry, told, answer } = started();
    const other = client();
    const realWindow = window;
    vi.stubGlobal('window', undefined);
    try {
      other.telemetry.start();
      other.telemetry.resetIdentity();
      telemetry.resetIdentity();
      answer.store({ ...answer.stored(), state: 'denied', revocation: 'other' });
      vi.advanceTimersByTime(1000);
      expect(telemetry.reportContext()).not.toEqual(told[0]);
    } finally {
      vi.stubGlobal('window', realWindow);
    }
    expect(told).toHaveLength(1);
    expect(other.told).toEqual([]);
  });

  it('a value that is not a function is ignored', () => {
    const { telemetry } = client({ config: { onReportContextChange: 'share' as never } });
    expect(() => telemetry.start()).not.toThrow();
    expect(notices).toEqual([]);
  });
});
