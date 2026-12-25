// Verifies identifier storage through the client: cpt-frontx-telemetry-flow-identifier-storage-follow-consent,
// cpt-frontx-telemetry-flow-identifier-storage-returning-user, cpt-frontx-telemetry-flow-identifier-storage-reset,
// and the consent gate's calls into the store: cpt-frontx-telemetry-algo-consent-gate-start-pass,
// cpt-frontx-telemetry-algo-consent-gate-consent-change, cpt-frontx-telemetry-algo-consent-gate-identity-reset,
// cpt-frontx-telemetry-algo-consent-gate-destroy-drop
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryRecord } from '../utils/eventTypes';
import type { LogEvent, TelemetryConfig, TelemetryPlugin } from '../utils/types';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn, storedMarkers, storedSession } from './helpers/storageStandIn';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import * as gaps from './helpers/gapClient';
import { settle } from './helpers/settle';

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const MINUTE = 60_000;
const SESSION_DURATION = 30 * MINUTE;

const baseConfig: TelemetryConfig = {
  appName: 'app',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  verbose: true,
};

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
let errors: ReturnType<typeof vi.spyOn>;
// Every client a test builds is destroyed after it: a client left started keeps its activity
// listeners on the window and would write its session into the next test's storage.
const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  for (const method of ['info', 'groupCollapsed', 'log', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    telemetry.destroy();
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// A client on a storage stand-in, with a probe plugin that makes records and sees every record
// name. `record()` returns the stamped record; before start it returns nothing.
function harness(
  options: {
    initial?: Record<string, string>;
    connectors?: TelemetryConnector[];
    config?: Partial<TelemetryConfig>;
    snapshot?: Parameters<typeof sharedAnswer>[0];
  } = {},
) {
  const stand = storageStandIn(options.initial);
  vi.stubGlobal('localStorage', stand.storage);
  const names: string[] = [];
  let logEvent: LogEvent | undefined;
  const probe: TelemetryPlugin = {
    name: 'probe',
    setup: (context) => {
      logEvent = context.logEvent;
      context.addHook('event', (record: TelemetryRecord) => {
        names.push(record.name);
      });
    },
  };
  const consentCalls: { state: TelemetryConsentState; keys: string[] }[] = [];
  const connector: TelemetryConnector = {
    onConsentChange: (state) => {
      consentCalls.push({ state, keys: [...stand.data.keys()].sort() });
    },
  };
  const owned = sharedAnswer(options.snapshot);
  const telemetry = createTelemetryWithBuildKind(
    {
      ...baseConfig,
      connectors: options.connectors ?? [connector],
      ...options.config,
      consent: consentOptions(owned, options.config?.consent),
    },
    'development',
  ).plugin(probe);
  built.push(telemetry);
  // A state the application sets before start is replaced by the answer the source returns at
  // start, so a test that means 'granted before start' has that answer stored, as an earlier
  // visit would have left it. After start the client's own consent write stores each call.
  let started = false;
  const start = telemetry.start;
  telemetry.start = () => {
    started = true;
    return start();
  };
  const setConsent = telemetry.setConsent;
  telemetry.setConsent = (state) => {
    if (!started && (state === 'unknown' || state === 'granted' || state === 'denied')) {
      owned.store({ ...owned.stored(), state });
    }
    setConsent(state);
  };
  const record = () => {
    const made = logEvent?.('probe');
    return made && { session: made.context_session_id, device: made.context_device_id };
  };
  const stored = () => ({
    device: stand.data.get(DEVICE_KEY),
    session: (JSON.parse(stand.data.get(SESSION_KEY) ?? 'null') as { id: string } | null)?.id,
  });
  const activity = () => {
    window.dispatchEvent(new Event('click'));
    vi.advanceTimersByTime(200);
  };
  // The backup consent check, which runs once a second.
  const tick = () => vi.advanceTimersByTime(1000);
  return { ...stand, telemetry, record, stored, names, consentCalls, activity, answer: owned, tick };
}

const collectorOnly = { connectors: [] as TelemetryConnector[] };

describe('a client without application connectors', () => {
  it('reads the device identifier once at setup and stamps it on every record', () => {
    const h = harness({ ...collectorOnly, initial: { [DEVICE_KEY]: 'old-device' } });
    h.telemetry.start();
    const deviceReads = () => h.calls.filter((c) => c.op === 'get' && c.key === DEVICE_KEY).length;
    expect(deviceReads()).toBe(1);
    h.data.set(DEVICE_KEY, 'outside-device');
    expect(h.record()?.device).toBe('old-device');
    expect(h.record()?.device).toBe('old-device');
    expect(deviceReads()).toBe(1);
  });

  it('continues a stored session and records no session-start event', () => {
    const h = harness({
      ...collectorOnly,
      initial: { [SESSION_KEY]: storedSession('old-session', T0 - MINUTE) },
    });
    h.telemetry.start();
    expect(h.record()?.session).toBe('old-session');
    expect(h.names).not.toContain('session_start');
  });

  it('leaves records without a session when the session read throws', () => {
    const h = harness(collectorOnly);
    h.telemetry.start();
    expect(h.record()?.session).toBeTruthy();
    h.fail.get = true;
    const made = h.record();
    expect(made).toBeDefined();
    expect(made?.session).toBeUndefined();
  });

  it('keeps both keys and both record fields through consent changes and a reset', () => {
    const h = harness(collectorOnly);
    h.telemetry.start();
    const before = h.record();
    const keys = h.stored();
    h.telemetry.setConsent('denied');
    h.telemetry.resetIdentity();
    expect(h.stored()).toEqual(keys);
    expect(h.record()).toEqual(before);
    expect(keys).toEqual({ device: before?.device, session: before?.session });
  });
});

describe('the mode follows the effective state', () => {
  it.each<[TelemetryConsentState | undefined, boolean, boolean]>([
    ['granted', false, true],
    ['unknown', false, false],
    ['denied', false, false],
    [undefined, false, false],
    [undefined, true, true],
    ['unknown', true, true],
    ['denied', true, false],
  ])('consent %s before start, unsetCountsAsGranted %s: stored %s', (state, unset, expectStored) => {
    const h = harness({ config: { consent: { unsetCountsAsGranted: unset } } });
    if (state) {
      h.telemetry.setConsent(state);
    }
    expect(h.calls).toEqual([]);
    h.telemetry.start();
    const made = h.record();
    expect(made?.device).toBeTruthy();
    expect(made?.session).toBeTruthy();
    expect(h.stored()).toEqual(
      expectStored ? { device: made?.device, session: made?.session } : { device: undefined, session: undefined },
    );
  });

  // A grant is recorded once it is stored; a denial removes the pair at once and makes a new one;
  // unknown after a grant removes the pair at once and keeps the held one.
  it('writes on a stored grant, removes and renews on a denial, and removes on unknown keeping the pair', () => {
    const h = harness();
    h.telemetry.start();
    const first = h.record();
    expect(h.data.size).toBe(0);
    h.telemetry.setConsent('granted');
    expect(h.data.size).toBe(0);
    expect(h.record()).toEqual(first);
    settle();
    expect(h.stored()).toEqual(first);
    expect(h.record()).toEqual(first);
    h.telemetry.setConsent('denied');
    expect(h.data.size).toBe(0);
    const renewed = h.record();
    expect(renewed?.device).not.toBe(first?.device);
    expect(renewed?.session).not.toBe(first?.session);
    settle();
    h.telemetry.setConsent('granted');
    settle();
    expect(h.stored()).toEqual(renewed);
    h.telemetry.setConsent('unknown');
    expect(h.data.size).toBe(0);
    expect(h.record()).toEqual(renewed);
  });
});

describe('start in memory', () => {
  it('removes stored keys unread, records the session-start event and applies the inactivity rule', () => {
    const h = harness({
      initial: { [DEVICE_KEY]: 'old-device', [SESSION_KEY]: storedSession('old-session', T0 - MINUTE) },
    });
    h.telemetry.start();
    expect(h.data.size).toBe(0);
    expect(h.calls.some((c) => c.op === 'get')).toBe(false);
    const first = h.record();
    expect(first?.device).not.toBe('old-device');
    expect(first?.session).not.toBe('old-session');
    expect(h.names.filter((name) => name === 'session_start')).toHaveLength(1);
    vi.advanceTimersByTime(SESSION_DURATION + MINUTE);
    const later = h.record();
    expect(later?.session).toBeTruthy();
    expect(later?.session).not.toBe(first?.session);
    expect(later?.device).toBe(first?.device);
    expect(h.data.size).toBe(0);
  });
});

describe('a returning user with a stored grant', () => {
  const stored = { [DEVICE_KEY]: 'old-device', [SESSION_KEY]: storedSession('old-session', T0 - MINUTE) };

  it('takes over the stored pair and records no session-start event', () => {
    const h = harness({ initial: stored });
    h.telemetry.setConsent('granted');
    h.telemetry.start();
    expect(h.record()).toEqual({ device: 'old-device', session: 'old-session' });
    expect(h.names).not.toContain('session_start');
  });

  it('keeps the stored device identifier and opens a session when the stored one expired', () => {
    const h = harness({
      initial: { ...stored, [SESSION_KEY]: storedSession('old-session', T0 - 2 * SESSION_DURATION) },
    });
    h.telemetry.setConsent('granted');
    h.telemetry.start();
    const made = h.record();
    expect(made?.device).toBe('old-device');
    expect(made?.session).not.toBe('old-session');
    expect(h.names.filter((name) => name === 'session_start')).toHaveLength(1);
  });

  it('makes its own identifiers when reading browser storage throws at start', () => {
    const h = harness({ initial: stored });
    h.fail.get = true;
    h.telemetry.setConsent('granted');
    expect(() => h.telemetry.start()).not.toThrow();
    const made = h.record();
    expect(made?.device).toBeTruthy();
    expect(made?.device).not.toBe('old-device');
    expect(made?.session).toBeTruthy();
    expect(errors).toHaveBeenCalled();
  });
});

describe('identity reset through the client', () => {
  it('from a start consent handler on a first visit: the session-start event is still recorded', () => {
    const holder: { reset?: () => void } = {};
    const h = harness({ snapshot: { state: 'granted' }, connectors: [{ onConsentChange: () => holder.reset?.() }] });
    holder.reset = () => h.telemetry.resetIdentity();
    h.telemetry.start();
    expect(h.names.filter((name) => name === 'session_start')).toHaveLength(1);
    settle();
    expect(h.stored()).toEqual(h.record());
  });

  it('found from another tab before the first refresh: no session from before it stays stored', () => {
    const h = harness({ snapshot: { state: 'granted', revocation: 'r1', reset: 's1' } });
    h.telemetry.plugin({
      name: 'broken',
      setup: () => {
        throw new Error('setup failed');
      },
    });
    expect(() => h.telemetry.start()).toThrow('setup failed');
    h.data.set(SESSION_KEY, storedSession('earlier-session', T0));
    h.answer.store({ state: 'granted', revocation: 'r1', reset: 's2' });
    h.tick();
    expect(h.stored().session).toBeUndefined();
    expect(h.stored().device).toBeTruthy();
  });

  it('under granted: none of the keys until the reset is stored, then the new pair, and no session-start event', () => {
    const h = harness();
    h.telemetry.setConsent('granted');
    h.telemetry.start();
    const before = h.record();
    const starts = h.names.filter((name) => name === 'session_start').length;
    h.telemetry.resetIdentity();
    expect(h.data.size).toBe(0);
    const after = h.record();
    expect(after?.device).not.toBe(before?.device);
    expect(after?.session).not.toBe(before?.session);
    expect(h.data.size).toBe(0);
    settle();
    expect(h.stored()).toEqual(after);
    expect(JSON.parse(h.data.get(MARKERS_KEY) ?? '{}')).toEqual({ revocation: '', reset: h.answer.stored().reset });
    h.activity();
    expect(h.record()).toEqual(after);
    // The store gives the session plugin nothing to record a start for; this also guards the
    // plugin, which records the event only at start.
    expect(h.names.filter((name) => name === 'session_start')).toHaveLength(starts);
  });

  it('under unknown: a new pair from memory and no key', () => {
    const h = harness();
    h.telemetry.start();
    const before = h.record();
    h.telemetry.resetIdentity();
    const after = h.record();
    expect(after?.device).not.toBe(before?.device);
    expect(after?.session).not.toBe(before?.session);
    expect(h.data.size).toBe(0);
  });

  it('with browser storage full: both keys go, and the next refresh writes the new pair', () => {
    const h = harness();
    h.telemetry.setConsent('granted');
    h.telemetry.start();
    h.record();
    h.fail.set = true;
    h.telemetry.resetIdentity();
    expect(h.data.size).toBe(0);
    const after = h.record();
    // The reset is stored, and the write of the new pair at the settle fails.
    settle();
    expect(h.data.size).toBe(0);
    h.fail.set = false;
    h.activity();
    expect(h.stored()).toEqual(after);
  });

  it('called before start: neither stored identifier is taken over and the first session starts as on a first visit', () => {
    const h = harness({
      initial: { [DEVICE_KEY]: 'old-device', [SESSION_KEY]: storedSession('old-session', T0 - MINUTE) },
    });
    h.telemetry.setConsent('granted');
    h.telemetry.resetIdentity();
    expect(h.calls).toEqual([]);
    h.telemetry.start();
    // The stored pair is removed unread and nothing is written until the reset is stored.
    expect(h.calls.every((call) => call.op === 'remove')).toBe(true);
    const made = h.record();
    expect(made?.device).not.toBe('old-device');
    expect(made?.session).not.toBe('old-session');
    expect(h.data.size).toBe(0);
    settle();
    expect(h.stored()).toEqual(made);
    expect(h.names.filter((name) => name === 'session_start')).toHaveLength(1);
  });

  it('called before start with browser storage full: both keys are gone after start', () => {
    const h = harness({
      initial: { [DEVICE_KEY]: 'old-device', [SESSION_KEY]: storedSession('old-session', T0 - MINUTE) },
    });
    h.telemetry.setConsent('granted');
    h.telemetry.resetIdentity();
    h.fail.set = true;
    h.telemetry.start();
    expect(h.data.size).toBe(0);
    expect(h.record()?.device).not.toBe('old-device');
  });

  it('never stamps a pair recorded with the earlier reset marker that appears later', () => {
    const h = harness();
    h.telemetry.setConsent('granted');
    h.telemetry.start();
    vi.advanceTimersByTime(MINUTE);
    h.telemetry.resetIdentity();
    settle();
    const after = h.record();
    h.data.set(SESSION_KEY, storedSession('before-reset', T0, Date.now()));
    h.data.set(DEVICE_KEY, 'before-reset-device');
    h.data.set(MARKERS_KEY, storedMarkers('', ''));
    expect(h.record()).toEqual(after);
    h.activity();
    expect(h.stored()).toEqual(after);
    expect(h.record()).toEqual(after);
  });
});

describe('storage failures keep records whole', () => {
  it.each(['get', 'set', 'remove'] as const)('a %s that throws reaches no caller', (op) => {
    for (const startState of ['granted', 'unknown', 'denied'] as const) {
      const h = harness();
      h.fail[op] = true;
      h.telemetry.setConsent(startState);
      // Every record on the way carries both identifiers.
      const whole = () => {
        const made = h.record();
        expect(made?.device).toBeTruthy();
        expect(made?.session).toBeTruthy();
      };
      const run = () => {
        h.telemetry.start();
        whole();
        h.telemetry.setConsent('granted');
        whole();
        h.activity();
        whole();
        h.telemetry.setConsent('denied');
        whole();
        h.telemetry.resetIdentity();
        whole();
        h.telemetry.setConsent('granted');
        whole();
        h.telemetry.resetIdentity();
        whole();
      };
      expect(run).not.toThrow();
      // The client catches and logs a throw from the gate; a store that threw would show here.
      const caught = errors.mock.calls.filter((call: unknown[]) => String(call[0]).includes('failed inside the consent gate'));
      expect(caught).toEqual([]);
      h.telemetry.destroy();
    }
  });

  it('logs a failed write, a failed removal and a failed read during a switch', () => {
    const h = harness();
    h.telemetry.start();
    h.record();
    errors.mockClear();
    h.fail.set = true;
    h.telemetry.setConsent('granted');
    // Nothing is written before the grant is stored; at the settle the session write and the
    // device write fail, and the markers are not written.
    expect(errors).not.toHaveBeenCalled();
    settle();
    expect(errors).toHaveBeenCalledTimes(2);
    expect(h.data.has(MARKERS_KEY)).toBe(false);
    h.fail.set = false;
    errors.mockClear();
    h.fail.remove = true;
    h.telemetry.setConsent('denied');
    // One for each of the three keys.
    expect(errors).toHaveBeenCalledTimes(3);
    h.fail.remove = false;
    settle();
    // A switch to browser storage that reads: another tab's grant found by the consent check.
    h.answer.store({ ...h.answer.stored(), state: 'granted' });
    errors.mockClear();
    h.fail.get = true;
    h.tick();
    // One for each of the three reads of the switch; the consent source itself is not browser storage.
    expect(errors).toHaveBeenCalledTimes(3);
  });

  it('an active session goes on past the window of its last stored copy while writes fail', () => {
    const h = harness({ snapshot: { state: 'granted' } });
    h.telemetry.start();
    const first = h.record();
    h.fail.set = true;
    for (let passed = 0; passed < 2 * SESSION_DURATION; passed += 5 * MINUTE) {
      vi.advanceTimersByTime(5 * MINUTE);
      h.activity();
      expect(h.record()?.session).toBe(first?.session);
    }
  });

  it('a stored session whose identifier is not a string counts as not stored', () => {
    const lastActivity = T0 - MINUTE;
    for (const id of [7, { a: 1 }, null, '']) {
      const h = harness({
        snapshot: { state: 'granted' },
        initial: { [SESSION_KEY]: JSON.stringify({ id, startTime: lastActivity, lastActivity }) },
      });
      h.telemetry.start();
      const session = h.record()?.session;
      expect(typeof session).toBe('string');
      expect(session).not.toBe('');
      h.telemetry.destroy();
    }
  });

  it('stays silent for a failed session read on a record or a refresh', () => {
    const h = harness();
    h.telemetry.setConsent('granted');
    h.telemetry.start();
    h.record();
    errors.mockClear();
    h.fail.get = true;
    expect(h.record()?.session).toBeTruthy();
    h.activity();
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('the gate tells the store first', () => {
  // An own grant is recorded only once it is stored, so the grant a connector sees with both keys
  // is one the consent check reads from another tab: the store writes before the connector hears it.
  it('a connector sees no key at start under unknown and on a denial, and both on a grant', () => {
    const h = harness({
      initial: { [DEVICE_KEY]: 'old-device', [SESSION_KEY]: storedSession('old-session', T0 - MINUTE) },
    });
    h.telemetry.start();
    h.record();
    h.answer.store({ ...h.answer.stored(), state: 'granted' });
    h.tick();
    h.telemetry.setConsent('denied');
    expect(h.consentCalls).toEqual([
      { state: 'unknown', keys: [] },
      { state: 'granted', keys: [DEVICE_KEY, MARKERS_KEY, SESSION_KEY].sort() },
      { state: 'denied', keys: [] },
    ]);
  });

  it('removes the keys again when denied is read again, while the connector hears one change', () => {
    const h = harness();
    h.telemetry.start();
    h.telemetry.setConsent('denied');
    settle();
    h.data.set(DEVICE_KEY, 'outside-device');
    h.data.set(SESSION_KEY, storedSession('outside-session', T0));
    h.tick();
    expect(h.data.size).toBe(0);
    expect(h.consentCalls.map((call) => call.state)).toEqual(['unknown', 'denied']);
  });

  it('a denial set again by this tab removes nothing', () => {
    const h = harness();
    h.telemetry.setConsent('granted');
    h.telemetry.start();
    h.record();
    h.telemetry.setConsent('denied');
    expect(h.data.size).toBe(0);
    h.data.set(DEVICE_KEY, 'outside-device');
    h.data.set(SESSION_KEY, storedSession('outside-session', T0));
    h.telemetry.setConsent('denied');
    expect(h.stored()).toEqual({ device: 'outside-device', session: 'outside-session' });
  });

  it('does nothing in browser storage after destroy', () => {
    const h = harness();
    h.telemetry.setConsent('granted');
    h.telemetry.start();
    const made = h.record();
    h.telemetry.destroy();
    const callsAtDestroy = h.calls.length;
    h.telemetry.setConsent('denied');
    h.telemetry.resetIdentity();
    expect(h.calls.length).toBe(callsAtDestroy);
    expect(h.stored()).toEqual(made);
  });
});

describe('only the store touches browser storage', () => {
  it('no other module under src references it', () => {
    const src = join(dirname(fileURLToPath(import.meta.url)), '..');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) {
          if (entry !== '__tests__') {
            walk(path);
          }
        } else if (path.endsWith('.ts')) {
          files.push(path);
        }
      }
    };
    walk(src);
    const code = (path: string) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
        .join('\n');
    const offenders = files
      .filter((path) => /\b(localStorage|sessionStorage)\b/.test(code(path)))
      .map((path) => relative(src, path));
    expect(offenders).toEqual(['managers/identifierStore.ts']);
  });
});

// Each case passes on the code as it is and fails when the one behaviour it names is removed.
describe('behaviour that mutation testing found unguarded', () => {
  gaps.setup();

  it('a session refresh a plugin asks for after destroy writes nothing', () => {
    const client = gaps.make();
    let refresh = () => {};
    client.plugin(
      gaps.plugin((context) => {
        refresh = context.refreshSession;
      }),
    );
    client.start();
    client.destroy();
    localStorage.clear();
    refresh();
    expect(localStorage.length).toBe(0);
  });
});
