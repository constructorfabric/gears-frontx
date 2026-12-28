// A consent check asked for while a gate operation runs, by a connector handler that hides or shows
// the page or destroys the client, runs once, right after that operation. So it never finds another
// check, a write's steps after its lock, or the identifier store halfway through, and a handler that
// asks for one is told, and leaves stored, what it would without it.
// cpt-frontx-telemetry-algo-consent-gate-operation-queue (inst-q-defer-check),
// cpt-frontx-telemetry-algo-consent-source-check, cpt-frontx-telemetry-algo-consent-source-write,
// cpt-frontx-telemetry-dod-consent-gate-deferred-check.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { LogEvent, TelemetryConfig, TelemetryConsentSnapshot, TelemetryPlugin } from '../utils/types';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn, storedMarkers, storedSession } from './helpers/storageStandIn';

const T0 = 1_800_000_000_000;
const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
  for (const method of ['groupCollapsed', 'log', 'groupEnd', 'info', 'error', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    telemetry.destroy();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Tab = ReturnType<typeof createTelemetryWithBuildKind>;

const pagehide = () => void window.dispatchEvent(new Event('pagehide'));
const pageshow = () => void window.dispatchEvent(new Event('pageshow'));
const visible = () => void document.dispatchEvent(new Event('visibilitychange'));
// The ways a handler asks for a check, and none, which every scenario has to agree with.
const ROUTES: [string, () => void][] = [
  ['no check', () => undefined],
  ['a page hide', pagehide],
  ['a page show', pageshow],
  ['a visible page', visible],
  [
    'several of them',
    () => {
      pagehide();
      visible();
      pageshow();
    },
  ],
];

const BASE: TelemetryConsentSnapshot = { state: 'granted', revocation: 'r0', reset: 'x0' };

// One tab with two connectors. `told` is what the first was told; `on` runs an action once, inside
// the first connector's handler of that signal. The second connector's calls go to `second`.
function tab(
  initial: Partial<TelemetryConsentSnapshot> = {},
  options: { failStart?: boolean; reading?: () => void; verbose?: boolean } = {},
) {
  const answer = sharedAnswer({ ...BASE, ...initial });
  const storage = storageStandIn();
  vi.stubGlobal('localStorage', storage.storage);
  const told: string[] = [];
  const second: string[] = [];
  const hooks = new Map<string, () => void>();
  const on = (signal: string, act: () => void) => void hooks.set(signal, act);
  // `always` runs at every signal.
  const listening: { always?: (signal: string) => void } = {};
  const note = (signal: string) => {
    told.push(signal);
    const act = hooks.get(signal);
    hooks.delete(signal);
    act?.();
    listening.always?.(signal);
  };
  const connector = (log: (signal: string) => void): TelemetryConnector => ({
    onRecord: (record) => {
      if (record.name !== 'session_start') {
        log(`rec:${record.name}`);
      }
    },
    onConsentChange: (state) => log(state),
    onIdentityChange: (id) => log(`id:${String(id)}`),
    onFlush: () => log('flush'),
    onShutdown: () => log('shutdown'),
  });
  let logEvent: LogEvent | undefined;
  const probe: TelemetryPlugin = {
    name: 'probe',
    setup: (context) => {
      logEvent = context.logEvent;
    },
  };
  const telemetry: Tab = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      verbose: options.verbose,
      connectors: [connector(note), connector((signal) => void second.push(signal))],
      consent: consentOptions({
        consentSource: () => {
          options.reading?.();
          return answer.consentSource();
        },
        consentWriter: answer.consentWriter,
      }),
    } as TelemetryConfig,
    'production',
  ).plugin(probe);
  built.push(telemetry);
  if (options.failStart) {
    answer.failReads('throw');
  }
  telemetry.start();
  settle();
  answer.restoreReads();
  told.length = 0;
  second.length = 0;
  const record = (name: string) => {
    const made = logEvent?.(name);
    return { device: made?.context_device_id, session: made?.context_session_id, user: made?.context_user_id };
  };
  const tick = () => {
    vi.advanceTimersByTime(1000);
    settle();
  };
  // What connectors were told of consent and identity.
  const signals = () => told.filter((signal) => signal !== 'flush' && !signal.startsWith('rec:'));
  return { telemetry, answer, storage, told, second, on, listening, record, tick, signals };
}

describe.each(ROUTES)('a handler that asks for %s', (route, check) => {
  it('identify of an own grant not stored yet, over a denial and a grant of another tab: the pair from before is not used again', () => {
    const t = tab({ state: 'unknown' });
    t.answer.failWrites(true);
    t.telemetry.setConsent('granted');
    settle();
    const before = t.record('before');
    t.answer.failWrites(false);
    t.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    t.storage.data.set(DEVICE_KEY, 'device-of-the-other-tab');
    t.storage.data.set(SESSION_KEY, storedSession('session-of-the-other-tab', T0));
    t.storage.data.set(MARKERS_KEY, storedMarkers('r1', 'x0'));
    t.on('id:k', check);
    t.telemetry.identify('k');
    settle();
    t.tick();
    t.tick();
    expect(t.storage.data.get(DEVICE_KEY)).not.toBe(before.device);
    expect(t.storage.data.get(SESSION_KEY)).not.toContain(before.session);
    expect(t.signals()).toEqual(['granted', 'id:k', 'denied', 'granted']);
    const after = t.record('after');
    expect(after.device).not.toBe(before.device);
    expect(after.session).not.toBe(before.session);
  });

  it('a found reset is applied once, and the user the handler identifies is told', () => {
    const t = tab();
    t.answer.store({ ...BASE, reset: 'x1' });
    t.on('id:undefined', () => {
      t.telemetry.identify('v');
      check();
    });
    pageshow();
    settle();
    t.tick();
    expect(t.signals()).toEqual(['id:undefined', 'id:v']);
  });

  it('a reset and a denial found by one read: the grant and the user given on hearing denied stay', () => {
    const t = tab();
    t.answer.store({ state: 'denied', revocation: 'r1', reset: 'x1' });
    t.on('denied', () => {
      t.telemetry.setConsent('granted');
      t.telemetry.identify('v');
      check();
    });
    pageshow();
    settle();
    t.tick();
    expect(t.signals()).toEqual(['id:undefined', 'denied', 'granted', 'id:v']);
    expect(t.answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x1' });
  });

  it.each([
    ['the first successful read', true],
    ['a read with a baseline', false],
  ])('an own reset write that finds a denial, %s: the grant and the user stay', (_name, failStart) => {
    const t = tab({}, { failStart });
    t.telemetry.resetIdentity();
    t.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
    t.told.length = 0;
    t.on('denied', () => {
      t.telemetry.setConsent('granted');
      t.telemetry.identify('v');
      check();
    });
    settle();
    t.tick();
    t.tick();
    expect(t.signals()).toEqual(['denied', 'granted', 'id:v']);
    expect(t.answer.stored()).toMatchObject({ state: 'granted', revocation: 'r1' });
  });

  it('an own denial write that finds a reset: the grant given on hearing the cleared identity stays', () => {
    const t = tab();
    t.telemetry.setConsent('denied');
    t.answer.store({ ...BASE, reset: 'x1' });
    t.told.length = 0;
    t.on('id:undefined', () => {
      t.telemetry.setConsent('granted');
      check();
    });
    settle();
    t.tick();
    t.tick();
    expect(t.signals()).toEqual(['id:undefined', 'granted']);
    expect(t.answer.stored()).toMatchObject({ state: 'granted', reset: 'x1' });
  });

  it('two resets of another tab, the second stored while the first is told: each is told once', () => {
    const t = tab();
    t.answer.store({ ...BASE, reset: 'x1' });
    t.on('id:undefined', () => {
      t.answer.store({ ...BASE, reset: 'x2' });
      check();
    });
    pageshow();
    settle();
    t.tick();
    t.tick();
    expect(t.signals()).toEqual(['id:undefined', 'id:undefined']);
  });

  // The grant is asked before the tab has read the second denial. With a check it is dropped before
  // it runs; without one it runs, and the next check applies the denial.
  it('a second denial stored while the first is told, then a grant: the denial decides', () => {
    const t = tab();
    t.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
    t.on('denied', () => {
      t.answer.store({ state: 'denied', revocation: 'r2', reset: 'x0' });
      check();
      t.telemetry.setConsent('granted');
    });
    pageshow();
    settle();
    t.tick();
    t.tick();
    expect(t.signals()).toEqual(route === 'no check' ? ['denied', 'granted', 'denied'] : ['denied']);
    expect(t.answer.stored()).toEqual({ state: 'denied', revocation: 'r2', reset: 'x0' });
  });
});

describe('what waits for the running gate operation', () => {
  it('several requests in one operation run one check, before the calls that wait', () => {
    const t = tab({ state: 'unknown' });
    t.on('id:undefined', () => {
      t.telemetry.setConsent('granted');
      pageshow();
      visible();
      pageshow();
    });
    const reads = t.answer.reads.length;
    t.telemetry.resetIdentity();
    // The reset's write is outstanding, so the check waits for it as any check does.
    expect(t.answer.reads).toHaveLength(reads);
    settle();
    t.answer.store({ ...t.answer.stored(), state: 'denied', revocation: 'r1' });
    t.on('id:k', () => {
      t.telemetry.setConsent('unknown');
      pageshow();
      pageshow();
      expect(t.signals().at(-1)).toBe('id:k');
    });
    const before = t.answer.reads.length;
    t.told.length = 0;
    t.telemetry.identify('k');
    expect(t.answer.reads).toHaveLength(before + 1);
    expect(t.signals()).toEqual(['id:k', 'denied']);
  });

  it('a page hide: one check, the pending records and one flush, after the operation and before control returns', () => {
    const t = tab({ state: 'unknown' });
    t.record('held');
    t.on('granted', () => {
      pagehide();
      pagehide();
      expect(t.told).toEqual(['granted']);
    });
    t.answer.store({ ...BASE });
    pageshow();
    expect(t.told).toEqual(['granted', 'rec:held', 'flush']);
    expect(t.second).toEqual(['granted', 'rec:held', 'flush']);
  });

  it('destroy: the handler gets control back first, then the last pass, one flush and the shutdown', () => {
    const t = tab({ state: 'unknown' });
    t.record('held');
    t.answer.store({ ...BASE });
    t.on('granted', () => {
      t.telemetry.identify('before');
      t.telemetry.destroy();
      // Ignored: the client is destroyed.
      t.telemetry.setConsent('denied');
      t.telemetry.resetIdentity();
      pagehide();
      t.told.push('handler ends');
    });
    pageshow();
    const told = ['granted', 'handler ends', 'id:before', 'rec:held', 'flush', 'shutdown'];
    expect(t.told).toEqual(told);
    // The connector after the one that destroyed the client hears the change first.
    expect(t.second).toEqual(['granted', 'id:before', 'rec:held', 'flush', 'shutdown']);
    settle();
    t.tick();
    pagehide();
    t.telemetry.setConsent('unknown');
    t.record('late');
    expect(t.told).toEqual(told);
    expect(t.answer.writes).toEqual([]);
  });

  it.each([
    ['reset', { ...BASE, reset: 'x1' }, ['id:undefined', 'flush', 'shutdown']],
    [
      'reset, with a denial and a grant beside it',
      { ...BASE, revocation: 'r1', reset: 'x1' },
      ['id:undefined', 'denied', 'granted', 'flush', 'shutdown'],
    ],
  ])('destroy while a check tells of a %s: destroy applies the rest, once', (_name, stored, told) => {
    const t = tab();
    t.answer.store(stored);
    t.on('id:undefined', () => t.telemetry.destroy());
    pageshow();
    expect(t.told).toEqual(told);
    expect(t.second).toEqual(told);
  });

  it('a handler that asks for a check whenever it is told something comes to rest', () => {
    const answer = sharedAnswer({ ...BASE });
    vi.stubGlobal('localStorage', storageStandIn().storage);
    let told = 0;
    let state: 'granted' | 'unknown' = 'granted';
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onConsentChange: () => {
              told += 1;
              state = state === 'granted' ? 'unknown' : 'granted';
              answer.store({ ...BASE, state });
              pageshow();
            },
          },
        ],
        consent: consentOptions(answer),
      } as TelemetryConfig,
      'production',
    );
    built.push(telemetry);
    telemetry.start();
    told = 0;
    const reads = answer.reads.length;
    pageshow();
    // The check itself and the 100 deferred ones the operation runs.
    expect(answer.reads.length - reads).toBe(101);
    expect(told).toBe(101);
  });
});

// cpt-frontx-telemetry-algo-consent-gate-operation-queue (inst-q-limit-last-consent, inst-q-return)
describe('the gate goes on after the queue limit left nothing to run', () => {
  it.each<[string, (t: ReturnType<typeof tab>) => void]>([
    [
      'a handler that identifies another user at every identity',
      (t) => {
        let user = 0;
        t.listening.always = (signal) => {
          if (signal.startsWith('id:u')) {
            user += 1;
            t.telemetry.identify(`u${user}`);
          }
        };
        t.telemetry.identify('u');
        t.listening.always = undefined;
      },
    ],
    [
      'a handler that makes 101 identify calls',
      (t) => {
        t.on('id:u', () => {
          for (let index = 0; index < 101; index += 1) {
            t.telemetry.identify(`u${index}`);
          }
        });
        t.telemetry.identify('u');
      },
    ],
    [
      'a handler that makes 101 invalid setConsent calls',
      (t) => {
        t.on('id:u', () => {
          for (let index = 0; index < 101; index += 1) {
            t.telemetry.setConsent('yes' as never);
          }
        });
        t.telemetry.identify('u');
      },
    ],
  ])('%s', (_name, exhaust) => {
    const t = tab();
    exhaust(t);
    t.told.length = 0;
    t.second.length = 0;
    t.telemetry.setConsent('denied');
    settle();
    expect(t.told).toEqual(['denied']);
    expect(t.answer.stored().state).toBe('denied');
    t.telemetry.setConsent('granted');
    settle();
    t.record('after');
    settle();
    t.telemetry.destroy();
    const told = ['denied', 'granted', 'rec:after', 'flush', 'shutdown'];
    expect(t.told).toEqual(told);
    expect(t.second).toEqual(told);
  });
});

// inst-q-limit-unknown: the grant comes from the check, not from a kept call.
describe('an unknown asked for on hearing a grant a deferred check applied', () => {
  it.each([
    ['past the queue limit', 120],
    ['before the queue limit', 0],
  ])('is told and stored: %s', (_name, fill) => {
    const t = tab({ state: 'unknown' });
    let cleared = 0;
    t.listening.always = (signal) => {
      if (signal === 'id:undefined') {
        cleared += 1;
        if (cleared === 1) {
          for (let index = 0; index < fill; index += 1) {
            t.telemetry.identify('u');
          }
          t.telemetry.resetIdentity();
        } else {
          t.answer.store({ ...t.answer.stored(), state: 'granted' });
          pagehide();
        }
      }
    };
    t.on('granted', () => t.telemetry.setConsent('unknown'));
    t.telemetry.resetIdentity();
    settle();
    t.tick();
    expect(t.signals()).toEqual(['id:undefined', 'id:undefined', 'granted', 'unknown']);
    expect(t.answer.stored().state).toBe('unknown');
  });
});

// cpt-frontx-telemetry-state-connector-delivery-dispatch (inst-open-to-held)
describe('destroy called by the first connector on hearing a change: every connector hears it', () => {
  it.each<[string, Partial<TelemetryConsentSnapshot>, string, (t: ReturnType<typeof tab>) => void, string[]]>([
    ['an own denial', {}, 'denied', (t) => t.telemetry.setConsent('denied'), ['denied']],
    [
      'a denial of another tab',
      {},
      'denied',
      (t) => {
        t.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
        pageshow();
      },
      ['denied'],
    ],
    ['an own reset', {}, 'id:undefined', (t) => t.telemetry.resetIdentity(), ['id:undefined']],
    ['a grant', { state: 'denied' }, 'granted', (t) => t.telemetry.setConsent('granted'), ['granted', 'id:v']],
  ])('%s', (_name, initial, signal, act, heard) => {
    const t = tab(initial);
    t.on(signal, () => {
      if (signal === 'granted') {
        t.telemetry.identify('v');
      }
      t.telemetry.destroy();
    });
    act(t);
    expect(t.told).toEqual([...heard, 'flush', 'shutdown']);
    expect(t.second).toEqual([...heard, 'flush', 'shutdown']);
  });

  it('a record and a set identity still stop at the connector that destroyed the client', () => {
    const t = tab();
    t.on('rec:last', () => t.telemetry.destroy());
    t.record('last');
    expect(t.second).toEqual(['flush', 'shutdown']);
    const u = tab();
    u.on('id:v', () => u.telemetry.destroy());
    u.telemetry.identify('v');
    expect(u.second).toEqual(['flush', 'shutdown']);
  });
});

// cpt-frontx-telemetry-algo-connector-delivery-page-flush, cpt-frontx-telemetry-dod-connector-delivery-destroy
describe('calls from flush and shutdown handlers', () => {
  it('a flush handler that hides the page every time: one flush at a time, at most 100 more', () => {
    const t = tab();
    let depth = 0;
    let deepest = 0;
    t.listening.always = (signal) => {
      if (signal === 'flush') {
        depth += 1;
        deepest = Math.max(deepest, depth);
        pagehide();
        depth -= 1;
      }
    };
    pagehide();
    expect(deepest).toBe(1);
    expect(t.told).toHaveLength(101);
    expect(t.second).toHaveLength(101);
  });

  it('the same while the consent source hides the page in its read', () => {
    const answer = sharedAnswer({ ...BASE });
    vi.stubGlobal('localStorage', storageStandIn().storage);
    let armed = false;
    let depth = 0;
    let deepest = 0;
    const telemetry = createTelemetryWithBuildKind(
      {
        appName: 'app',
        appVersion: '1',
        autocapture: false,
        navigationCapture: false,
        connectors: [
          {
            onFlush: () => {
              depth += 1;
              deepest = Math.max(deepest, depth);
              pagehide();
              depth -= 1;
            },
          },
        ],
        consent: {
          consentSource: () => {
            if (armed) {
              armed = false;
              pagehide();
            }
            return answer.consentSource();
          },
          consentWriter: answer.consentWriter,
        },
      } as TelemetryConfig,
      'production',
    );
    built.push(telemetry);
    telemetry.start();
    armed = true;
    pageshow();
    expect(deepest).toBe(1);
  });

  it('a plain destroy flushes once although a flush handler hides the page', () => {
    const t = tab();
    t.on('flush', pagehide);
    t.telemetry.destroy();
    expect(t.told).toEqual(['flush', 'shutdown']);
    expect(t.second).toEqual(['flush', 'shutdown']);
  });

  it('destroy from a flush handler: the handler ends and the pass is flushed everywhere, then destroy flushes and shuts down', () => {
    const t = tab();
    t.on('flush', () => {
      t.telemetry.destroy();
      t.told.push('handler ends');
    });
    pagehide();
    expect(t.told).toEqual(['flush', 'handler ends', 'flush', 'shutdown']);
    expect(t.second).toEqual(['flush', 'flush', 'shutdown']);
  });

  it('a consent call from a flush handler runs once every connector has been asked to flush', () => {
    const t = tab();
    t.on('flush', () => {
      t.telemetry.setConsent('denied');
      expect(t.told).toEqual(['flush']);
    });
    pagehide();
    expect(t.told).toEqual(['flush', 'denied']);
    expect(t.second).toEqual(['flush', 'denied']);
  });
});

// The one order a check asked for by a handler changes: it ends the pause before the calls that wait
// run, so they run under the state the read left in force.
it.each<[string, () => void, string[]]>([
  ['with a check', pageshow, ['unknown', 'id:v', 'granted']],
  ['without one', () => undefined, ['unknown', 'granted', 'id:v']],
])('an identity and then a grant given on hearing a pause, %s in the same handler', (_name, check, told) => {
  const t = tab();
  t.answer.failReads('throw');
  t.on('unknown', () => {
    t.answer.restoreReads();
    t.telemetry.identify('v');
    t.telemetry.setConsent('granted');
    check();
  });
  pageshow();
  settle();
  t.tick();
  t.tick();
  expect(t.signals()).toEqual(told);
  expect(t.answer.stored().state).toBe('granted');
});

// inst-q-own-steps: the source's call is the later one, so it runs behind the calls that wait.
describe('a call the consent source makes in a check a handler asked for, after the handler made one', () => {
  type Act = (telemetry: Tab) => void;
  it.each<[string, Act, Act, string[], string, unknown]>([
    [
      'a grant, then a denial',
      (telemetry) => telemetry.setConsent('granted'),
      (telemetry) => telemetry.setConsent('denied'),
      ['id:undefined', 'denied'],
      'denied',
      undefined,
    ],
    [
      'an identify, then a reset',
      (telemetry) => void telemetry.identify('b'),
      (telemetry) => telemetry.resetIdentity(),
      // An identity stops for a reset or another user that waits, so `b` is told to nobody.
      ['id:undefined', 'id:undefined'],
      'granted',
      undefined,
    ],
    [
      'an identify, then one of another user',
      (telemetry) => void telemetry.identify('b'),
      (telemetry) => void telemetry.identify('c'),
      ['id:undefined', 'id:c'],
      'granted',
      'c',
    ],
    [
      'a denial, then a grant',
      (telemetry) => telemetry.setConsent('denied'),
      (telemetry) => telemetry.setConsent('granted'),
      ['id:undefined', 'denied', 'granted'],
      'granted',
      undefined,
    ],
  ])('%s: the later call decides', (_name, handler, source, told, stored, user) => {
    const ref: { telemetry?: Tab; armed?: boolean } = {};
    const t = tab(
      {},
      {
        reading: () => {
          if (ref.armed === true) {
            ref.armed = false;
            source(ref.telemetry as Tab);
          }
        },
      },
    );
    ref.telemetry = t.telemetry;
    t.answer.store({ ...BASE, reset: 'x1' });
    t.on('id:undefined', () => {
      handler(t.telemetry);
      ref.armed = true;
      pageshow();
    });
    pageshow();
    settle();
    t.tick();
    expect(ref.armed).toBe(false);
    expect(t.signals()).toEqual(told);
    expect(t.answer.stored().state).toBe(stored);
    expect(t.record('after').user).toBe(user);
  });
});

// cpt-frontx-telemetry-dod-consent-gate-deferred-check: the calls handlers make while destroy runs
// its check, the waiting calls and its last pass.
describe.each(['a handler', 'the application'])('calls made while the client closes, destroy called by %s', (caller) => {
  // One client whose destroy starts now, with `held` pending when destroy runs its last pass.
  const closing = (act: (t: ReturnType<typeof tab>) => void) => {
    const t = tab({ state: 'unknown' });
    t.record('held');
    t.record('held2');
    t.answer.store({ ...BASE });
    act(t);
    if (caller === 'a handler') {
      t.on('granted', () => t.telemetry.destroy());
      pageshow();
    } else {
      pageshow();
      t.telemetry.destroy();
    }
    const told = [...t.told];
    settle();
    t.tick();
    expect(t.told).toEqual(told);
    return t;
  };

  it('a denial asked for in the last pass is told to every connector before the flush, and stored', () => {
    const t = closing((c) => c.on('rec:held', () => c.telemetry.setConsent('denied')));
    expect(t.told).toEqual(['granted', 'rec:held', 'denied', 'flush', 'shutdown']);
    expect(t.second).toEqual(['granted', 'denied', 'flush', 'shutdown']);
    expect(t.answer.stored().state).toBe('denied');
    expect(t.answer.stored().revocation).not.toBe('r0');
  });

  it('a reset asked for in the last pass is told to every connector before the flush, and stored', () => {
    const t = closing((c) => c.on('rec:held', () => c.telemetry.resetIdentity()));
    expect(t.told).toEqual(['granted', 'rec:held', 'id:undefined', 'flush', 'shutdown']);
    expect(t.second).toEqual(['granted', 'id:undefined', 'flush', 'shutdown']);
    expect(t.answer.stored().reset).not.toBe('x0');
  });

  it.each<[string, (telemetry: Tab) => void]>([
    ['a grant', (telemetry) => telemetry.setConsent('granted')],
    ['an unknown', (telemetry) => telemetry.setConsent('unknown')],
    ['an identify', (telemetry) => void telemetry.identify('late')],
  ])('%s is neither told nor stored, and the pass goes on', (_name, act) => {
    const t = closing((c) => c.on('rec:held', () => act(c.telemetry)));
    expect(t.told).toEqual(['granted', 'rec:held', 'rec:held2', 'flush', 'shutdown']);
    expect(t.answer.writes).toEqual([]);
  });

  it('a grant given on hearing a denial is neither told nor stored', () => {
    const t = closing((c) => {
      c.on('rec:held', () => c.telemetry.setConsent('denied'));
      c.on('denied', () => c.telemetry.setConsent('granted'));
    });
    expect(t.told).toEqual(['granted', 'rec:held', 'denied', 'flush', 'shutdown']);
    expect(t.answer.stored().state).toBe('denied');
  });

  it('a handler that denies and resets at every change comes to rest', () => {
    const t = closing((c) => {
      c.on('rec:held', () => c.telemetry.setConsent('denied'));
      c.listening.always = (signal) => {
        if (signal === 'denied' || signal === 'id:undefined') {
          c.telemetry.resetIdentity();
          c.telemetry.setConsent('denied');
        }
      };
    });
    expect(t.told.filter((signal) => signal === 'denied')).toHaveLength(1);
    expect(t.told.slice(-2)).toEqual(['flush', 'shutdown']);
    expect(t.told.length).toBeLessThan(120);
    expect(t.answer.stored().state).toBe('denied');
  });

  it('a denial asked for behind more than 100 resets is told and stored', () => {
    const t = closing((c) =>
      c.on('rec:held', () => {
        for (let index = 0; index < 120; index += 1) {
          c.telemetry.resetIdentity();
        }
        c.telemetry.setConsent('denied');
      }),
    );
    expect(t.told).toContain('denied');
    expect(t.answer.stored().state).toBe('denied');
  });

  it('a call from a flush handler of destroy is ignored', () => {
    const t = closing((c) => c.on('flush', () => c.telemetry.setConsent('denied')));
    expect(t.told).toEqual(['granted', 'rec:held', 'rec:held2', 'flush', 'shutdown']);
    expect(t.answer.writes).toEqual([]);
  });
});

it('a denial and then destroy in one handler, and a grant given on hearing the denial: connectors and the answer end denied', () => {
  const t = tab();
  t.on('rec:h', () => {
    t.telemetry.setConsent('denied');
    t.telemetry.destroy();
  });
  t.on('denied', () => t.telemetry.setConsent('granted'));
  t.record('h');
  settle();
  expect(t.told).toEqual(['rec:h', 'denied', 'flush', 'shutdown']);
  expect(t.second).toEqual(['denied', 'flush', 'shutdown']);
  expect(t.answer.stored().state).toBe('denied');
});

// cpt-frontx-telemetry-algo-connector-delivery-page-flush: an error of a call that waited behind the
// flush is logged, as the public call logs it, and never reaches the page's listener.
it.each([
  ['pagehide', pagehide],
  [
    'visibilitychange',
    () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      visible();
    },
  ],
])('a call from a flush handler that throws inside the gate: nothing reaches the %s listener', (_name, hide) => {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    errors.push(event.error);
    event.preventDefault();
  };
  const t = tab({}, { verbose: true });
  vi.stubGlobal('crypto', {
    ...crypto,
    randomUUID: () => {
      throw new Error('no marker');
    },
    getRandomValues: () => {
      throw new Error('no marker');
    },
  });
  t.on('flush', () => t.telemetry.resetIdentity());
  window.addEventListener('error', onError);
  try {
    expect(hide).not.toThrow();
  } finally {
    window.removeEventListener('error', onError);
    delete (document as unknown as Record<string, unknown>).visibilityState;
  }
  expect(errors).toEqual([]);
  expect(vi.mocked(console.error).mock.calls.flat().map(String).join()).toContain('no marker');
  vi.unstubAllGlobals();
});

// cpt-frontx-telemetry-algo-consent-gate-operation-queue (inst-q-run-deferred): the check of a page
// hide a handler causes runs before the calls that wait, its pass and its flush after them.
describe('a page hide in the handler that makes a call: connectors hear of the call before the flush', () => {
  const ORDERS: [string, (act: () => void) => void][] = [
    ['after the call', (act) => (act(), pagehide())],
    ['before the call', (act) => (pagehide(), act())],
  ];

  describe.each(ORDERS)('page hide %s', (_order, both) => {
    it('an own denial', () => {
      const t = tab();
      t.on('rec:h', () => both(() => t.telemetry.setConsent('denied')));
      t.record('h');
      expect(t.told).toEqual(['rec:h', 'denied', 'flush']);
      expect(t.second).toEqual(['denied', 'flush']);
      settle();
      expect(t.answer.stored().state).toBe('denied');
      expect(t.told).toHaveLength(3);
    });

    it('an own reset, and no record or user from before it passes', () => {
      const t = tab({ state: 'unknown' });
      t.telemetry.identify('a');
      t.record('held');
      t.answer.store({ ...BASE });
      t.on('granted', () => both(() => t.telemetry.resetIdentity()));
      pageshow();
      expect(t.told).toEqual(['granted', 'id:undefined', 'flush']);
      expect(t.second).toEqual(['granted', 'id:undefined', 'flush']);
      settle();
      t.tick();
      expect(t.told).toHaveLength(3);
    });

    it('an own grant while unknown: the pass passes the held records before the flush', () => {
      const t = tab({ state: 'unknown' });
      t.record('held');
      // Nothing but the flush of a first page hide is told under unknown.
      t.on('flush', () => both(() => t.telemetry.setConsent('granted')));
      pagehide();
      expect(t.told).toEqual(['flush', 'granted', 'rec:held', 'flush']);
      expect(t.second).toEqual(['flush', 'granted', 'rec:held', 'flush']);
    });

    it('an identify', () => {
      const t = tab();
      t.on('rec:h', () => both(() => void t.telemetry.identify('a')));
      t.record('h');
      expect(t.told).toEqual(['rec:h', 'id:a', 'flush']);
      expect(t.second).toEqual(['rec:h', 'id:a', 'flush']);
    });

    it('a denial behind more than 100 calls', () => {
      const t = tab();
      t.on('rec:h', () =>
        both(() => {
          for (let index = 0; index < 120; index += 1) {
            t.telemetry.resetIdentity();
          }
          t.telemetry.setConsent('denied');
        }),
      );
      t.record('h');
      expect(t.told.filter((signal) => signal === 'denied' || signal === 'flush')).toEqual(['denied', 'flush']);
      expect(t.second.slice(-2)).toEqual(['id:undefined', 'flush']);
    });

    it('nothing but invalid calls past the limit: the flush still follows', () => {
      const t = tab();
      t.on('rec:h', () =>
        both(() => {
          for (let index = 0; index < 120; index += 1) {
            t.telemetry.setConsent('yes' as never);
          }
        }),
      );
      t.record('h');
      expect(t.told).toEqual(['rec:h', 'flush']);
    });
  });

  it('a denial a handler of the pass itself asks for', () => {
    const t = tab({ state: 'unknown' });
    t.record('held');
    t.record('held2');
    t.answer.store({ ...BASE });
    t.on('granted', pagehide);
    t.on('rec:held', () => t.telemetry.setConsent('denied'));
    pageshow();
    expect(t.told).toEqual(['granted', 'rec:held', 'denied', 'flush']);
    expect(t.second).toEqual(['granted', 'denied', 'flush']);
  });

  it.each<[string, (telemetry: Tab) => void, string[]]>([
    ['a denial', (telemetry) => telemetry.setConsent('denied'), ['denied']],
    // Dropped, as every other call past the limit.
    ['a reset', (telemetry) => telemetry.resetIdentity(), []],
  ])('past the limit, %s a handler of the pass asks for does not lose the flush', (_name, act, heard) => {
    const t = tab({ state: 'unknown' });
    t.record('held');
    t.on('flush', () => {
      for (let index = 0; index < 120; index += 1) {
        t.telemetry.setConsent('yes' as never);
      }
      t.telemetry.setConsent('granted');
      pagehide();
    });
    t.on('rec:held', () => act(t.telemetry));
    pagehide();
    expect(t.told).toEqual(['flush', 'granted', 'rec:held', ...heard, 'flush']);
  });

  it('a denial another tab stored is found before the waiting grant runs', () => {
    const t = tab({ state: 'unknown' });
    t.on('id:undefined', () => {
      t.telemetry.setConsent('granted');
      t.answer.store({ ...t.answer.stored(), state: 'denied', revocation: 'r1' });
      pagehide();
    });
    t.telemetry.resetIdentity();
    expect(t.told).toEqual(['id:undefined', 'denied', 'flush']);
  });

  it('a handler that resets and hides the page at every cleared identity: one flush, after the last of them', () => {
    const t = tab();
    t.listening.always = (signal) => {
      if (signal === 'id:undefined') {
        t.telemetry.resetIdentity();
        pagehide();
      }
    };
    t.telemetry.resetIdentity();
    t.listening.always = undefined;
    expect(t.told.length).toBeLessThan(120);
    expect(t.told.slice(-2)).toEqual(['id:undefined', 'flush']);
    expect(t.told.filter((signal) => signal === 'flush')).toHaveLength(1);
  });

  it('a call and a page hide inside onFlush: the flush ends everywhere, then the call, then the next flush', () => {
    const t = tab();
    t.on('flush', () => {
      t.telemetry.setConsent('denied');
      pagehide();
    });
    pagehide();
    expect(t.told).toEqual(['flush', 'denied', 'flush']);
    expect(t.second).toEqual(['flush', 'denied', 'flush']);
  });

  it('the pass the receiver asks for after a report recorded while the page is hidden', () => {
    const t = tab();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      t.on('rec:mfe.a', () => {
        t.telemetry.setConsent('denied');
        pagehide();
      });
      t.telemetry.receiveReport({
        namespace: 'mfe',
        mfe_entry_id: 'entry',
        protocol_version: 1,
        entries: [{ kind: 'declared', name: 'mfe.a', time_produced: Date.now() }],
      });
      // The page hide of the handler, then the receiver's own pass.
      expect(t.told).toEqual(['rec:mfe.a', 'denied', 'flush', 'flush']);
      expect(t.second).toEqual(['denied', 'flush', 'flush']);
    } finally {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
  });

  it('a page hide with nothing waiting reads once and flushes once', () => {
    const t = tab();
    const reads = t.answer.reads.length;
    pagehide();
    expect(t.told).toEqual(['flush']);
    expect(t.answer.reads).toHaveLength(reads + 1);
    t.on('rec:h', pagehide);
    t.record('h');
    expect(t.told).toEqual(['flush', 'rec:h', 'flush']);
    expect(t.answer.reads).toHaveLength(reads + 2);
    settle();
    expect(t.answer.writes).toEqual([]);
  });
});

// The same order when the consent source hides the page while a check reads it.
describe('a page hide the consent source causes in its read: connectors hear of what waits before the flush', () => {
  // `hiding.next` hides the page in the next read, `hiding.always` in every one.
  const hidingTab = (initial: Partial<TelemetryConsentSnapshot> = {}) => {
    const hiding = { next: false, always: false };
    const t = tab(initial, {
      reading: () => {
        if (hiding.next || hiding.always) {
          hiding.next = false;
          pagehide();
        }
      },
    });
    return { ...t, hiding };
  };

  it.each<[string, (telemetry: Tab) => void, string[], string[]]>([
    ['a denial', (telemetry) => telemetry.setConsent('denied'), ['rec:h', 'denied', 'flush'], ['denied', 'flush']],
    ['a reset', (telemetry) => telemetry.resetIdentity(), ['rec:h', 'id:undefined', 'flush'], ['id:undefined', 'flush']],
    ['an identify', (telemetry) => void telemetry.identify('a'), ['rec:h', 'id:a', 'flush'], ['rec:h', 'id:a', 'flush']],
  ])('%s that waits while a check a handler asked for reads', (_name, act, told, second) => {
    const t = hidingTab();
    t.on('rec:h', () => {
      act(t.telemetry);
      pageshow();
      t.hiding.next = true;
    });
    t.record('h');
    expect(t.told).toEqual(told);
    expect(t.second).toEqual(second);
    settle();
    t.tick();
    expect(t.told).toEqual(told);
  });

  it('a denial, with a page hide the handler asked for in the same operation: one flush', () => {
    const t = hidingTab();
    t.on('rec:h', () => {
      t.telemetry.setConsent('denied');
      pagehide();
      t.hiding.next = true;
    });
    t.record('h');
    expect(t.told).toEqual(['rec:h', 'denied', 'flush']);
    expect(t.second).toEqual(['denied', 'flush']);
  });

  it.each<[string, TelemetryConsentSnapshot, string[]]>([
    ['a denial', { state: 'denied', revocation: 'r1', reset: 'x0' }, ['denied', 'flush']],
    ['a reset', { ...BASE, reset: 'x1' }, ['id:undefined', 'flush']],
  ])('%s of another tab that same read returns', (_name, stored, told) => {
    const t = hidingTab();
    t.answer.store(stored);
    t.hiding.next = true;
    pageshow();
    expect(t.told).toEqual(told);
    expect(t.second).toEqual(told);
  });

  it('a grant that read returns: the held records pass before the flush', () => {
    const t = hidingTab({ state: 'unknown' });
    t.record('held');
    t.answer.store({ ...BASE });
    t.hiding.next = true;
    pageshow();
    expect(t.told).toEqual(['granted', 'rec:held', 'flush']);
    expect(t.second).toEqual(['granted', 'rec:held', 'flush']);
  });

  it('destroy the source calls in a check, with a denial waiting: the denial, one flush and the shutdown', () => {
    const ref: { act?: () => void } = {};
    const t = tab({}, { reading: () => ref.act?.() });
    t.on('rec:h', () => {
      t.telemetry.setConsent('denied');
      pageshow();
      ref.act = () => {
        ref.act = undefined;
        t.telemetry.destroy();
      };
    });
    t.record('h');
    expect(t.told).toEqual(['rec:h', 'denied', 'flush', 'shutdown']);
    expect(t.second).toEqual(['denied', 'flush', 'shutdown']);
  });

  it('a source that hides the page in every read: one flush for each check, and two reads', () => {
    const t = hidingTab();
    t.hiding.always = true;
    let reads = t.answer.reads.length;
    pageshow();
    expect(t.told).toEqual(['flush']);
    expect(t.answer.reads).toHaveLength(reads + 2);
    // The page hide of a pass's own read is part of that pass.
    reads = t.answer.reads.length;
    pagehide();
    expect(t.told).toEqual(['flush', 'flush']);
    expect(t.answer.reads).toHaveLength(reads + 1);
    t.on('rec:h', () => {
      t.telemetry.setConsent('denied');
      pageshow();
    });
    t.record('h');
    expect(t.told).toEqual(['flush', 'flush', 'rec:h', 'denied', 'flush']);
  });
});
