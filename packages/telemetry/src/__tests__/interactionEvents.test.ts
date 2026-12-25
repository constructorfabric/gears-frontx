// Verifies cpt-frontx-telemetry-dod-interaction-error-events-client-calls, -dialog-action, -names,
// -caught-error, -listeners, -kind-only (client half) and -allowance.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector } from '../connectors/types';
import { createErrorAllowance } from '../interaction/errorAllowance';
import { createErrorListeners } from '../interaction/errorListeners';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { TelemetryConsentOptions } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import * as gaps from './helpers/gapClient';
import { AFTER_START, receive } from './helpers/report';
import { settle } from './helpers/settle';

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function quietConsole() {
  return {
    error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    log: vi.spyOn(console, 'log').mockImplementation(() => {}),
    info: vi.spyOn(console, 'info').mockImplementation(() => {}),
    warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
    group: vi.spyOn(console, 'groupCollapsed').mockImplementation(() => {}),
    groupEnd: vi.spyOn(console, 'groupEnd').mockImplementation(() => {}),
  };
}

type Options = {
  buildKind?: BuildKind;
  collectorOnly?: boolean;
  verbose?: boolean;
  consent?: TelemetryConsentOptions;
  connector?: Partial<TelemetryConnector>;
  start?: boolean;
};

// A client with the test connector, consent granted unless stated, destroyed after the test.
function client(options: Options = {}) {
  const records: TelemetryRecord[] = [];
  const connector: TelemetryConnector = {
    onRecord: (record) => void records.push(record),
    ...options.connector,
  };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'shell',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      url: 'https://collector.test/events',
      consent: options.consent ?? consentOptions(sharedAnswer(), { unsetCountsAsGranted: true }),
      connectors: options.collectorOnly ? [] : [connector],
      verbose: options.verbose,
    } as never,
    options.buildKind ?? 'production',
  );
  if (options.start !== false) {
    telemetry.start();
  }
  onTestFinished(() => {
    try {
      telemetry.destroy();
    } catch {
      // A test may destroy with a throwing hook itself.
    }
  });
  return { telemetry, records };
}

const named = (records: TelemetryRecord[], name: string) => records.filter((r) => r.name === name);
const errorKinds = (records: TelemetryRecord[]) =>
  named(records, 'frontx.error_occurred').map((r) => (r.data as { error_kind: string }).error_kind);

// The record names the collector posted, in order; the queue is drained by destroy's final send.
function postedNames(): string[] {
  const bodies = fetchMock.mock.calls.map(([, init]) => String((init as RequestInit).body));
  return bodies.flatMap((body) => [...body.matchAll(/"name":"([^"]+)"/g)].map((m) => m[1]));
}

function rejectionEvent(reason?: unknown): Event {
  const event = new Event('unhandledrejection', { cancelable: true });
  Object.defineProperty(event, 'reason', { value: reason });
  return event;
}

function errorEvent(error?: Error): Event {
  return new ErrorEvent('error', {
    cancelable: true,
    message: error?.message ?? 'Uncaught',
    error,
    filename: 'https://app.test/secret-module.js',
  });
}

describe.each<BuildKind>(['production', 'development'])('the four calls (%s build)', (buildKind) => {
  it('return undefined and never throw, with valid and invalid values and a throwing hook', () => {
    quietConsole();
    const { telemetry } = client({ buildKind, start: false });
    telemetry.plugin({
      name: 'throws',
      setup: (ctx) =>
        ctx.addHook('event', (record) => {
          // Only this feature's records: the shipped start records rethrow a hook's error.
          if (record.name.startsWith('frontx.')) throw new Error('hook failure');
        }),
    });
    telemetry.start();
    const calls: Array<() => unknown> = [
      () => telemetry.recordDialogOpened('delete_user'),
      () => telemetry.recordDialogClosed('delete_user'),
      () => telemetry.recordAction('delete_user.confirm', 'destructive'),
      () => telemetry.recordAction('save', 'primary'),
      () => telemetry.reportError('save_failed'),
      () => telemetry.recordDialogOpened('Delete user'),
      () => telemetry.recordDialogClosed(5 as never),
      () => telemetry.recordAction('x', 'secondary' as never),
      () => telemetry.reportError(new Error('boom') as never),
    ];
    for (const call of calls) {
      let result: unknown = 'unset';
      expect(() => {
        result = call();
      }).not.toThrow();
      expect(result).toBeUndefined();
    }
  });

  it('a throwing hook does not stop the record', () => {
    quietConsole();
    const { telemetry, records } = client({ buildKind, start: false });
    telemetry.plugin({
      name: 'throws',
      setup: (ctx) =>
        ctx.addHook('event', (record) => {
          // Only this feature's records: the shipped start records rethrow a hook's error.
          if (record.name.startsWith('frontx.')) throw new Error('hook failure');
        }),
    });
    telemetry.start();
    telemetry.recordDialogOpened('delete_user');
    expect(named(records, 'frontx.dialog_opened')).toHaveLength(1);
  });
});

describe('dialog and action records', () => {
  it('carry exactly their fields', () => {
    quietConsole();
    const { telemetry, records } = client();
    telemetry.recordDialogOpened('delete_user');
    telemetry.recordDialogClosed('delete_user');
    telemetry.recordAction('delete_user.confirm', 'destructive');
    telemetry.recordAction('invoice-save', 'primary');
    const ours = records.filter((r) => r.name.startsWith('frontx.'));
    expect(ours.map((r) => [r.name, r.data])).toEqual([
      ['frontx.dialog_opened', { dialog_id: 'delete_user' }],
      ['frontx.dialog_closed', { dialog_id: 'delete_user' }],
      ['frontx.action_performed', { action_id: 'delete_user.confirm', action_kind: 'destructive' }],
      ['frontx.action_performed', { action_id: 'invoice-save', action_kind: 'primary' }],
    ]);
    for (const record of ours) {
      expect(Object.keys(record.data as object).sort()).toEqual(
        record.name === 'frontx.action_performed' ? ['action_id', 'action_kind'] : ['dialog_id'],
      );
    }
  });

  it('reach the collector queue in a collector-only client', () => {
    quietConsole();
    const { telemetry } = client({ collectorOnly: true });
    telemetry.recordDialogOpened('delete_user');
    telemetry.recordAction('delete_user.confirm', 'destructive');
    telemetry.recordDialogClosed('delete_user');
    telemetry.destroy();
    expect(postedNames().filter((n) => n.startsWith('frontx.'))).toEqual([
      'frontx.dialog_opened',
      'frontx.action_performed',
      'frontx.dialog_closed',
    ]);
  });

  it('are held while consent is unknown and reach the connector on a grant', () => {
    quietConsole();
    const { telemetry, records } = client({ consent: consentOptions(sharedAnswer()) });
    telemetry.recordDialogOpened('delete_user');
    telemetry.recordAction('delete_user.confirm', 'destructive');
    expect(records.filter((r) => r.name.startsWith('frontx.'))).toEqual([]);
    telemetry.setConsent('granted');
    settle();
    expect(records.filter((r) => r.name.startsWith('frontx.')).map((r) => r.name)).toEqual([
      'frontx.dialog_opened',
      'frontx.action_performed',
    ]);
  });
});

describe('identities and kinds are valid names', () => {
  it('accepts names of 1 and 64 characters and refuses one of 65', () => {
    quietConsole();
    const { telemetry, records } = client();
    telemetry.recordDialogOpened('a');
    telemetry.recordDialogOpened(`a${'b'.repeat(63)}`);
    telemetry.recordDialogOpened(`a${'b'.repeat(64)}`);
    expect(named(records, 'frontx.dialog_opened').map((r) => (r.data as { dialog_id: string }).dialog_id)).toEqual([
      'a',
      `a${'b'.repeat(63)}`,
    ]);
  });

  const secret = new Error('secret message');
  const refused: Array<[string, unknown]> = [
    ['an empty string', ''],
    ['65 characters', `a${'b'.repeat(64)}`],
    ['a leading digit', '1dialog'],
    ['a leading underscore', '_dialog'],
    ['a leading dash', '-dialog'],
    ['an upper-case letter', 'deleteUser'],
    ['a space', 'delete user'],
    ['a slash', 'delete/user'],
    ['a non-ASCII letter', 'delete_usér'],
    ['a number', 42],
    ['undefined', undefined],
    ['null', null],
    ['an object', { id: 'delete_user' }],
    ['an Error object', secret],
  ];

  const shown = (value: unknown) =>
    value instanceof Error ? value.message : typeof value === 'string' ? value : JSON.stringify(value);

  it.each(refused)('refuses %s in each call, with one log naming no part of the value', (_label, value) => {
    const consoleSpies = quietConsole();
    const { telemetry, records } = client({ verbose: true });
    const calls: Array<() => unknown> = [
      () => telemetry.recordDialogOpened(value as never),
      () => telemetry.recordDialogClosed(value as never),
      () => telemetry.recordAction(value as never, 'primary'),
      () => telemetry.reportError(value as never),
    ];
    for (const call of calls) {
      consoleSpies.error.mockClear();
      call();
      expect(consoleSpies.error).toHaveBeenCalledTimes(1);
      const args = consoleSpies.error.mock.calls[0];
      if (value !== '') {
        expect(args).not.toContain(value);
      }
      const text = args.map((arg) => String(arg)).join(' ');
      if (shown(value) && shown(value).length > 1) {
        expect(text).not.toContain(shown(value));
      }
      if (value instanceof Error) {
        expect(text).not.toContain(String(value.stack).split('\n')[1]?.trim());
      }
    }
    expect(records.filter((r) => r.name.startsWith('frontx.'))).toEqual([]);
  });

  it("refuses an action kind of 'secondary'", () => {
    const consoleSpies = quietConsole();
    const { telemetry, records } = client({ verbose: true });
    consoleSpies.error.mockClear();
    telemetry.recordAction('delete_user.confirm', 'secondary' as never);
    expect(consoleSpies.error).toHaveBeenCalledTimes(1);
    expect(named(records, 'frontx.action_performed')).toEqual([]);
  });

  it('refused error calls use no allowance', () => {
    quietConsole();
    const { telemetry, records } = client();
    for (let i = 0; i < 30; i++) telemetry.reportError(`Bad kind ${i}`);
    for (let i = 0; i < 30; i++) telemetry.reportError(`kind_${i}`);
    expect(errorKinds(records)).toHaveLength(30);
  });
});

describe('a caught error is recorded by kind', () => {
  it('records frontx.error_occurred with error_kind only', () => {
    quietConsole();
    const { telemetry, records } = client();
    telemetry.reportError('save_failed');
    const [record] = named(records, 'frontx.error_occurred');
    expect(record.data).toEqual({ error_kind: 'save_failed' });
  });

  it('reaches the collector queue in a collector-only client', () => {
    quietConsole();
    const { telemetry } = client({ collectorOnly: true });
    telemetry.reportError('save_failed');
    telemetry.destroy();
    expect(postedNames()).toContain('frontx.error_occurred');
  });

  it('a package-set kind shares its allowance with the listener', () => {
    quietConsole();
    const { telemetry, records } = client();
    for (let i = 0; i < 10; i++) telemetry.reportError('unhandled_rejection');
    window.dispatchEvent(rejectionEvent());
    expect(errorKinds(records)).toEqual(Array(10).fill('unhandled_rejection'));
  });
});

describe('the window listeners', () => {
  function listenerSpies() {
    return {
      windowAdd: vi.spyOn(window, 'addEventListener'),
      windowRemove: vi.spyOn(window, 'removeEventListener'),
      documentAdd: vi.spyOn(document, 'addEventListener'),
      documentRemove: vi.spyOn(document, 'removeEventListener'),
    };
  }
  const order = (spy: { mock: { calls: unknown[][]; invocationCallOrder: number[] } }, type: string) => {
    const index = spy.mock.calls.findIndex(([t]) => t === type);
    return index === -1 ? -1 : spy.mock.invocationCallOrder[index];
  };

  it.each([false, true])('are added after the page listeners and removed after them (destroy hook throws: %s)', (hookThrows) => {
    quietConsole();
    const spies = listenerSpies();
    const { telemetry } = client({ start: false });
    if (hookThrows) {
      telemetry.plugin({
        name: 'bad-destroy',
        setup: (ctx) =>
          ctx.addHook('destroy', () => {
            throw new Error('destroy hook');
          }),
      });
    }
    telemetry.start();
    const pageAdded = Math.max(order(spies.documentAdd, 'visibilitychange'), order(spies.windowAdd, 'pagehide'));
    expect(pageAdded).toBeGreaterThan(0);
    expect(order(spies.windowAdd, 'error')).toBeGreaterThan(pageAdded);
    expect(order(spies.windowAdd, 'unhandledrejection')).toBeGreaterThan(pageAdded);
    for (const type of ['error', 'unhandledrejection']) {
      const [, , options] = spies.windowAdd.mock.calls.find(([t]) => t === type) ?? [];
      expect(options).toBeUndefined();
    }

    if (hookThrows) {
      expect(() => telemetry.destroy()).toThrow('destroy hook');
    } else {
      telemetry.destroy();
    }
    const pageRemoved = Math.max(
      order(spies.documentRemove, 'visibilitychange'),
      order(spies.windowRemove, 'pagehide'),
    );
    expect(order(spies.windowRemove, 'error')).toBeGreaterThan(pageRemoved);
    expect(order(spies.windowRemove, 'unhandledrejection')).toBeGreaterThan(pageRemoved);
    const lastRemoval = Math.max(...spies.windowRemove.mock.invocationCallOrder, ...spies.documentRemove.mock.invocationCallOrder);
    expect([order(spies.windowRemove, 'error'), order(spies.windowRemove, 'unhandledrejection')]).toContain(lastRemoval);
  });

  it('record the two package-set kinds and never cancel the event', () => {
    quietConsole();
    const { records } = client();
    const error = errorEvent();
    const rejection = rejectionEvent();
    window.dispatchEvent(error);
    window.dispatchEvent(rejection);
    expect(errorKinds(records)).toEqual(['uncaught_error', 'unhandled_rejection']);
    expect(error.defaultPrevented).toBe(false);
    expect(rejection.defaultPrevented).toBe(false);
  });

  it('are not added in a collector-only client, whose queue is unchanged by the events', () => {
    quietConsole();
    const spies = listenerSpies();
    const run = (withEvents: boolean) => {
      fetchMock.mockClear();
      const { telemetry } = client({ collectorOnly: true });
      telemetry.logEvent('marker');
      if (withEvents) {
        window.dispatchEvent(errorEvent());
        window.dispatchEvent(rejectionEvent());
      }
      telemetry.destroy();
      return postedNames();
    };
    const withEvents = run(true);
    const types = spies.windowAdd.mock.calls.map(([type]) => type);
    expect(types).not.toContain('error');
    expect(types).not.toContain('unhandledrejection');
    expect(withEvents).not.toContain('frontx.error_occurred');
    expect(withEvents).toEqual(run(false));
  });

  it('are not installed before start, and the ones start added are removed at destroy', () => {
    quietConsole();
    const spies = listenerSpies();
    const { telemetry, records } = client({ start: false });
    const added = (type: string) => spies.windowAdd.mock.calls.filter(([t]) => t === type);
    const removed = (type: string) => spies.windowRemove.mock.calls.filter(([t]) => t === type);
    expect(added('error')).toEqual([]);
    expect(added('unhandledrejection')).toEqual([]);

    telemetry.start();
    expect(added('error')).toHaveLength(1);
    expect(added('unhandledrejection')).toHaveLength(1);
    expect(removed('error')).toEqual([]);
    expect(removed('unhandledrejection')).toEqual([]);

    telemetry.destroy();
    // The same handler that was added is removed, so nothing stays on the window.
    expect(removed('error').map(([, handler]) => handler)).toEqual([added('error')[0][1]]);
    expect(removed('unhandledrejection').map(([, handler]) => handler)).toEqual([added('unhandledrejection')[0][1]]);
    window.dispatchEvent(errorEvent());
    window.dispatchEvent(rejectionEvent());
    expect(errorKinds(records)).toEqual([]);
  });

  it('do not record a failed image load, whose error event does not bubble', () => {
    quietConsole();
    const { records } = client();
    const image = document.createElement('img');
    document.body.appendChild(image);
    image.dispatchEvent(new Event('error', { bubbles: false }));
    image.remove();
    expect(errorKinds(records)).toEqual([]);
  });

  it('a failure while a listener records does not escape the handler and is logged', () => {
    const spies = listenerSpies();
    const failure = new Error('record failure');
    const logError = vi.fn();
    const listeners = createErrorListeners({
      hasApplicationConnectors: true,
      reportError: () => {
        throw failure;
      },
      logger: { logError },
    });
    listeners.install();
    onTestFinished(() => listeners.remove());
    const handler = (type: string) =>
      spies.windowAdd.mock.calls.find(([t]) => t === type)?.[1] as () => void;
    expect(() => handler('error')()).not.toThrow();
    expect(() => handler('unhandledrejection')()).not.toThrow();
    expect(logError.mock.calls).toEqual([
      ['Telemetry: recording a window error event failed inside the package.', failure],
      ['Telemetry: recording a window error event failed inside the package.', failure],
    ]);
  });
});

describe('an error event carries the kind only', () => {
  // happy-dom does not turn a thrown timer callback or an unhandled rejection into a window event,
  // so these dispatch what a browser dispatches; the end-to-end test throws and rejects for real.
  it('from an uncaught error and from an unhandled rejection', () => {
    quietConsole();
    const { records } = client();
    const thrown = new Error('card number 4111 1111 1111 1111');
    const rejected = new Error('password hunter2');
    window.dispatchEvent(errorEvent(thrown));
    window.dispatchEvent(rejectionEvent(rejected));
    const events = named(records, 'frontx.error_occurred');
    expect(events).toHaveLength(2);
    for (const [record, error] of [
      [events[0], thrown],
      [events[1], rejected],
    ] as const) {
      expect(Object.keys(record.data as object)).toEqual(['error_kind']);
      const text = JSON.stringify(record);
      expect(text).not.toContain(error.message);
      expect(text).not.toContain('secret-module');
      for (const line of String(error.stack).split('\n').slice(1)) {
        expect(text).not.toContain(line.trim());
      }
    }
  });
});

describe('the error allowance', () => {
  it('stops a connector whose rejected request becomes an unhandled rejection at 10', async () => {
    quietConsole();
    // The browser reports a rejection nobody handles as an `unhandledrejection` event after the
    // handler returned; happy-dom does not, so the request stand-in reports it the same way.
    const failingRequest = () => {
      const request = Promise.reject(new Error('network down'));
      request.catch((reason: unknown) => window.dispatchEvent(rejectionEvent(reason)));
    };
    const { telemetry, records } = client({
      connector: {
        onRecord: (record) => {
          records.push(record);
          failingRequest();
        },
      },
    });
    records.length = 0;
    telemetry.recordDialogOpened('settings');
    for (let i = 0; i < 100; i++) await Promise.resolve();
    expect(errorKinds(records)).toEqual(Array(10).fill('unhandled_rejection'));
  });

  it('stops the total at 30 over many kinds', () => {
    quietConsole();
    const { telemetry, records } = client();
    for (let i = 0; i < 40; i++) telemetry.reportError(`kind_${i}`);
    expect(errorKinds(records)).toHaveLength(30);
  });

  it('counts a kind over 60 seconds of the monotonic clock', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    quietConsole();
    const { telemetry, records } = client();
    for (let i = 0; i < 10; i++) telemetry.reportError('save_failed');
    vi.advanceTimersByTime(59_999);
    telemetry.reportError('save_failed');
    expect(errorKinds(records)).toHaveLength(10);
    vi.advanceTimersByTime(1);
    telemetry.reportError('save_failed');
    expect(errorKinds(records)).toHaveLength(11);
  });

  it('a dropped event does not keep a kind blocked', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    quietConsole();
    const { telemetry, records } = client();
    for (let i = 0; i < 10; i++) telemetry.reportError('save_failed');
    vi.advanceTimersByTime(30_000);
    // Dropped inside the window of the 10 let through; counted, they would block the kind below.
    for (let i = 0; i < 5; i++) telemetry.reportError('save_failed');
    expect(errorKinds(records)).toHaveLength(10);
    vi.advanceTimersByTime(30_000);
    for (let i = 0; i < 10; i++) telemetry.reportError('save_failed');
    expect(errorKinds(records)).toHaveLength(20);
  });

  it('is not used by calls inside a connector handler', () => {
    quietConsole();
    const { telemetry, records } = client({
      connector: {
        onRecord: (record) => {
          records.push(record);
          if (record.name === 'trigger') {
            for (let i = 0; i < 10; i++) telemetry.reportError('save_failed');
          }
        },
      },
    });
    telemetry.logEvent('trigger');
    expect(errorKinds(records)).toEqual([]);
    for (let i = 0; i < 10; i++) telemetry.reportError('save_failed');
    expect(errorKinds(records)).toHaveLength(10);
  });

  it('is not used by microfrontend error entries received inside a connector handler', () => {
    quietConsole();
    const entry = () => ({
      kind: 'package',
      name: 'frontx.error_occurred',
      data: { error_kind: 'invoice_load_failed' },
      time_produced: AFTER_START,
    });
    const report = (count: number) => ({
      namespace: 'billing',
      mfe_entry_id: 'billing-entry',
      entries: Array.from({ length: count }, entry),
    });
    const { telemetry, records } = client({
      connector: {
        onRecord: (record) => {
          records.push(record);
          if (record.name === 'trigger') receive(telemetry, report(10));
        },
      },
    });
    telemetry.logEvent('trigger');
    expect(errorKinds(records)).toEqual([]);
    receive(telemetry, report(1));
    expect(errorKinds(records)).toEqual(['invoice_load_failed']);
  });

  it('caps the error calls a destroy hook makes, which the record path still delivers', () => {
    quietConsole();
    const { telemetry, records } = client({ start: false });
    telemetry.plugin({
      name: 'parting',
      setup: (ctx) =>
        ctx.addHook('destroy', () => {
          for (let i = 0; i < 50; i++) telemetry.reportError('save_failed');
        }),
    });
    telemetry.start();
    telemetry.destroy();
    expect(errorKinds(records)).toEqual(Array(10).fill('save_failed'));
  });

  it('caps the error events a destroy hook dispatches, while the listeners are still installed', () => {
    quietConsole();
    const { telemetry, records } = client({ start: false });
    telemetry.plugin({
      name: 'parting',
      setup: (ctx) =>
        ctx.addHook('destroy', () => {
          for (let i = 0; i < 20; i++) window.dispatchEvent(errorEvent());
        }),
    });
    telemetry.start();
    telemetry.destroy();
    expect(errorKinds(records)).toEqual(Array(10).fill('uncaught_error'));
  });

  it('after destroy, error calls reach the record path, which drops them', () => {
    const consoleSpies = quietConsole();
    const { telemetry, records } = client({ verbose: true });
    telemetry.destroy();
    consoleSpies.error.mockClear();
    for (let i = 0; i < 11; i++) telemetry.reportError('save_failed');
    expect(errorKinds(records)).toEqual([]);
    // The record path logs each call it drops, the one over the allowance's 10 included.
    const dropped = ['Telemetry has been destroyed; the event was not sent.', 'frontx.error_occurred'];
    expect(consoleSpies.error.mock.calls).toEqual(Array(11).fill(dropped));
  });

  it('holds at most 30 items', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const allowance = createErrorAllowance();
    let letThrough = 0;
    for (let i = 0; i < 100; i++) if (allowance.allow(`k${i % 50}`)) letThrough += 1;
    expect(letThrough).toBe(30);
    vi.advanceTimersByTime(60_000);
    for (let i = 0; i < 100; i++) if (allowance.allow(`n${i}`)) letThrough += 1;
    expect(letThrough).toBe(60);
  });
});

// Each case passes on the code as it is and fails when the one behaviour it names is removed.
describe('behaviour that mutation testing found unguarded', () => {
  gaps.setup();

  it('an error raised during plugin setup is recorded', () => {
    const client = gaps.make();
    client.plugin(gaps.plugin(() => void window.dispatchEvent(new Event('error'))));
    client.start();
    expect(gaps.state.log).toContain('frontx.error_occurred:uncaught_error');
  });

  it('a failure inside an interaction call does not reach the caller', () => {
    const client = gaps.make().start();
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new Error('uuid');
    });
    expect(() => client.recordDialogOpened('a')).not.toThrow();
    expect(gaps.errors().some((text) => text.includes('failed inside the package'))).toBe(true);
  });

  it('a drop by either error allowance prints nothing, and package error kinds are valid', () => {
    const client = gaps.make({ verbose: false }).start();
    for (let round = 0; round < 11; round += 1) {
      client.reportError('a');
    }
    const entries = Array.from({ length: 11 }, () => gaps.packageEntry('frontx.error_occurred', { error_kind: 'uncaught_error' }));
    client.receiveReport(gaps.report(entries));
    expect(gaps.state.log.filter((line) => line === 'frontx.error_occurred:uncaught_error')).toHaveLength(10);
    expect(console.error).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
  });
});
