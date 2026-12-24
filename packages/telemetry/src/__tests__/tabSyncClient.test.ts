// Verifies tab sync through the client, several clients linked on one browser-storage stand-in
// and one channel stand-in, each with a consent source that reads one stored answer the page
// shares: cpt-frontx-telemetry-flow-tab-sync-consent-change,
// cpt-frontx-telemetry-flow-tab-sync-reset, cpt-frontx-telemetry-flow-tab-sync-lifecycle,
// cpt-frontx-telemetry-flow-tab-sync-forged-message, and the consent gate's announce steps in
// cpt-frontx-telemetry-algo-consent-gate-consent-change and
// cpt-frontx-telemetry-algo-consent-gate-identity-reset
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryUserId } from '../utils/eventTypes';
import type { LogEvent, TelemetryConfig, TelemetryPlugin } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { storedAnswer } from './helpers/consentSource';
import { DEVICE_KEY, SESSION_KEY, storageStandIn, storedSession } from './helpers/storageStandIn';

// One event log shared by the stand-ins, the connectors and two spied internals.
const shared = vi.hoisted(() => ({ log: [] as string[] }));

vi.mock('../connectors/dispatch', async (importActual) => {
  const actual = await importActual<typeof import('../connectors/dispatch')>();
  return {
    ...actual,
    createConnectorDispatch: (...args: Parameters<typeof actual.createConnectorDispatch>) => {
      const dispatch = actual.createConnectorDispatch(...args);
      const open = dispatch.open;
      dispatch.open = () => {
        shared.log.push('dispatch:open');
        open();
      };
      return dispatch;
    },
  };
});

vi.mock('../managers/events', async (importActual) => {
  const actual = await importActual<typeof import('../managers/events')>();
  return {
    ...actual,
    createEventsManager: (...args: Parameters<typeof actual.createEventsManager>) => {
      const manager = actual.createEventsManager(...args);
      const destroy = manager.destroy;
      manager.destroy = () => {
        shared.log.push('events:teardown');
        destroy();
      };
      return manager;
    },
  };
});

const T0 = new Date('2030-01-01T00:00:00Z').getTime();
const SECOND = 1000;

const baseConfig: TelemetryConfig = {
  appName: 'app',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  verbose: true,
};

const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({}) });
let errors: ReturnType<typeof vi.spyOn>;
let infos: ReturnType<typeof vi.spyOn>;
const built: { destroy: () => void }[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  shared.log.length = 0;
  for (const method of ['groupCollapsed', 'log', 'groupEnd'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
  infos = vi.spyOn(console, 'info').mockImplementation(() => {});
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  for (const telemetry of built.splice(0)) {
    try {
      telemetry.destroy();
    } catch {
      // A test that made a teardown step throw has asserted on it already.
    }
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Stamped = { session?: string; device?: string; user?: unknown };

// The page: one browser storage, one channel stand-in and one stored consent answer that every
// client of a test shares.
function page(initial: Record<string, string> = {}) {
  const answer = storedAnswer();
  const storage = storageStandIn(initial);
  vi.stubGlobal('localStorage', storage.storage);
  const getItem = storage.storage.getItem.bind(storage.storage);
  const setItem = storage.storage.setItem.bind(storage.storage);
  const removeItem = storage.storage.removeItem.bind(storage.storage);
  storage.storage.getItem = (key) => (shared.log.push(`storage:get:${key}`), getItem(key));
  storage.storage.setItem = (key, value) => (shared.log.push(`storage:set:${key}`), setItem(key, value));
  storage.storage.removeItem = (key) => (shared.log.push(`storage:remove:${key}`), removeItem(key));
  const channel = channelStandIn((call) => shared.log.push(`channel:${call.op}`));
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);

  // A client with one connector whose handlers are spies. `tag` names it in the shared log.
  const client = (
    tag: string,
    options: { config?: Partial<TelemetryConfig>; connector?: TelemetryConnector | null; build?: BuildKind } = {},
  ) => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    const onRecord = vi.fn();
    const onConsentChange = vi.fn((state: TelemetryConsentState) => {
      shared.log.push(`${tag}:consent:${state}`);
    });
    const onIdentityChange = vi.fn((id: TelemetryUserId | undefined) => {
      shared.log.push(`${tag}:identity:${id === undefined ? 'cleared' : 'set'}`);
    });
    const onFlush = vi.fn(() => {
      shared.log.push(`${tag}:flush`);
    });
    const onShutdown = vi.fn(() => {
      shared.log.push(`${tag}:shutdown`);
    });
    const connector: TelemetryConnector = {
      onRecord,
      onConsentChange,
      onIdentityChange,
      onFlush,
      onShutdown,
      ...options.connector,
    };
    const source = vi.fn(answer.source);
    const telemetry = createTelemetryWithBuildKind(
      {
        ...baseConfig,
        connectors: options.connector === null ? [] : [connector],
        ...options.config,
        consent: { source, ...options.config?.consent },
      },
      options.build ?? 'production',
    ).plugin(probe);
    built.push(telemetry);
    // The application stores its answer before it tells the client, also from a connector handler.
    const setConsent = telemetry.setConsent;
    telemetry.setConsent = (state) => {
      if (state === 'unknown' || state === 'granted' || state === 'denied') {
        answer.write(state);
      }
      setConsent(state);
    };
    const record = (): Stamped | undefined => {
      const made = logEvent?.('probe');
      return made && { session: made.context_session_id, device: made.context_device_id, user: made.context_user_id };
    };
    return { telemetry, record, source, onRecord, onConsentChange, onIdentityChange, onFlush, onShutdown };
  };

  const stored = () => ({
    device: storage.data.get(DEVICE_KEY),
    session: (JSON.parse(storage.data.get(SESSION_KEY) ?? 'null') as { id: string } | null)?.id,
  });
  const posted = () => channel.posts().map((call) => call.value);
  return { storage, channel, client, stored, posted, answer };
}

// A started client with the given consent, identified as `user`. Unknown sets nothing before
// start, so the client starts under the stored answer.
function started(
  p: ReturnType<typeof page>,
  tag: string,
  consent: TelemetryConsentState,
  user?: string,
  config?: Partial<TelemetryConfig>,
) {
  const c = p.client(tag, { config });
  if (consent !== 'unknown') {
    c.telemetry.setConsent(consent);
  }
  c.telemetry.start();
  if (user) {
    c.telemetry.identify(user);
  }
  return c;
}

describe('only a client with application connectors has tab sync', () => {
  const run = (p: ReturnType<typeof page>) => {
    const c = p.client('a', { connector: null, build: 'development' });
    c.telemetry.start();
    const first = c.record();
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    const second = c.record();
    return { calls: p.storage.calls.map((call) => `${call.op}:${call.key}`), keys: [...p.storage.data.keys()].sort(), first, second };
  };

  it('a collector-only client constructs no channel and behaves as without BroadcastChannel', () => {
    const makeId = crypto.randomUUID.bind(crypto);
    let next = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      next += 1;
      return makeId().replace(/^.{8}/, String(next).padStart(8, '0')) as ReturnType<typeof crypto.randomUUID>;
    });
    const p = page();
    const withChannel = run(p);
    expect(p.channel.calls).toEqual([]);
    for (const telemetry of built.splice(0)) {
      telemetry.destroy();
    }
    next = 0;
    const q = page();
    vi.stubGlobal('BroadcastChannel', undefined);
    const without = run(q);
    const shape = (r: typeof withChannel) => ({
      ...r,
      first: r.first && { ...r.first, session: r.first.session?.slice(0, 8), device: r.first.device?.slice(0, 8) },
      second: r.second && { ...r.second, session: r.second.session?.slice(0, 8), device: r.second.device?.slice(0, 8) },
    });
    expect(shape(withChannel)).toEqual(shape(without));
    expect(infos.mock.calls.flat().join(' ')).not.toContain('tab sync channel');
  });

  it('a client with a connector constructs no channel and posts nothing before start', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    expect(p.channel.calls).toEqual([]);
    c.telemetry.start();
    expect(p.channel.of('construct')).toHaveLength(1);
    expect(p.posted()).toEqual([{ kind: 'consent' }, { kind: 'reset' }]);
  });
});

describe('the channel name', () => {
  it('comes from the storage prefix', () => {
    const p = page();
    p.client('a').telemetry.start();
    p.client('b', { config: { storagePrefix: 'shop' } }).telemetry.start();
    expect(p.channel.instances.map((instance) => instance.name)).toEqual([
      'telemetry_tab_sync',
      'telemetry_shop_tab_sync',
    ]);
  });

  it('links clients of one prefix and not those of another', () => {
    const p = page();
    const make = (tag: string, storagePrefix: string) => {
      const c = p.client(tag, { config: { storagePrefix } });
      c.telemetry.setConsent('granted');
      c.telemetry.start();
      c.telemetry.identify('u');
      return c;
    };
    const a1 = make('a1', 'a');
    const a2 = make('a2', 'a');
    const b = make('b', 'b');
    p.channel.deliverAll();
    a1.telemetry.resetIdentity();
    p.channel.deliverAll();
    expect(a2.record()?.user).toBeUndefined();
    expect(b.record()?.user).toBe('u');
    expect(a2.onIdentityChange).toHaveBeenLastCalledWith(undefined);
    expect(b.onIdentityChange).toHaveBeenLastCalledWith('u');
  });
});

describe('a reset from another tab ends the open flow attempt', () => {
  it('ends it in the tab that receives the reset, and leaves a tab on another prefix alone', () => {
    const p = page();
    const make = (tag: string, storagePrefix: string) => {
      const c = p.client(tag, { config: { storagePrefix } });
      c.telemetry.setConsent('granted');
      c.telemetry.start();
      return c;
    };
    const a1 = make('a1', 'a');
    const a2 = make('a2', 'a');
    const b = make('b', 'b');
    p.channel.deliverAll();
    const flowNames = (c: typeof a1) =>
      c.onRecord.mock.calls.map(([record]) => (record as { name: string }).name).filter((name) => name.startsWith('frontx.flow_'));
    const inA2 = a2.telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    const inB = b.telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    inA2.start();
    inB.start();
    a1.telemetry.resetIdentity();
    p.channel.deliverAll();
    inA2.stepCompleted();
    inB.stepCompleted();
    expect(flowNames(a2)).toEqual(['frontx.flow_started']);
    expect(flowNames(b)).toEqual(['frontx.flow_started', 'frontx.flow_step_completed']);
  });
});

describe('the channel opens before the store reads', () => {
  it('opens after dispatch and before the first storage call', () => {
    const p = page({ [DEVICE_KEY]: 'stored-device', [SESSION_KEY]: storedSession('stored-session', T0 - SECOND) });
    const c = p.client('a');
    c.telemetry.setConsent('granted');
    shared.log.length = 0;
    c.telemetry.start();
    expect(c.record()).toMatchObject({ device: 'stored-device', session: 'stored-session' });
    const firstStorage = shared.log.findIndex((entry) => entry.startsWith('storage:'));
    expect(shared.log.slice(0, firstStorage)).toEqual(['dispatch:open', 'channel:construct', 'channel:listen']);
    expect(firstStorage).toBeGreaterThan(0);
  });
});

describe('a posted message', () => {
  it('carries its kind and nothing else', () => {
    const p = page();
    const stamped = new Set<unknown>(['user-1', 'unknown', 'granted', 'denied']);
    const c = p.client('a');
    c.telemetry.start();
    c.telemetry.identify('user-1');
    c.telemetry.setConsent('granted');
    for (const value of Object.values(c.record() ?? {})) {
      stamped.add(value);
    }
    c.telemetry.setConsent('denied');
    c.telemetry.resetIdentity();
    for (const value of Object.values(c.record() ?? {})) {
      stamped.add(value);
    }
    stamped.delete(undefined);
    const values = p.posted();
    expect(values).toEqual([{ kind: 'consent' }, { kind: 'consent' }, { kind: 'reset' }]);
    for (const value of values) {
      expect(Object.keys(value as object)).toEqual(['kind']);
      for (const text of JSON.stringify(value).match(/"[^"]*"/g) ?? []) {
        expect(stamped.has(text.slice(1, -1))).toBe(false);
      }
    }
  });
});

describe('own consent calls', () => {
  it('are announced after the store has acted and before the connector hears', () => {
    const p = page();
    const c = started(p, 'a', 'unknown');
    shared.log.length = 0;
    c.telemetry.setConsent('granted');
    const log = shared.log.filter((entry) => !entry.startsWith('storage:get'));
    expect(log.slice(0, 2).sort()).toEqual([`storage:set:${DEVICE_KEY}`, `storage:set:${SESSION_KEY}`]);
    expect(log.slice(2)).toEqual(['channel:post', 'a:consent:granted']);
    shared.log.length = 0;
    c.telemetry.setConsent('denied');
    const removals = shared.log.filter((entry) => entry.startsWith('storage:remove'));
    expect(removals).toHaveLength(2);
    expect(shared.log.slice(-2)).toEqual(['channel:post', 'a:consent:denied']);
    expect(shared.log.indexOf('channel:post')).toBeGreaterThan(shared.log.lastIndexOf(removals[1]));
  });

  it('are announced also when the effective state stays the same, and not for an invalid value', () => {
    const p = page();
    const c = started(p, 'a', 'denied');
    const before = p.posted().length;
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('yes' as TelemetryConsentState);
    expect(p.posted().slice(before)).toEqual([{ kind: 'consent' }, { kind: 'consent' }]);
    expect(c.onConsentChange).toHaveBeenCalledTimes(1);
  });

  it('are not announced from a destroy hook or after destroy', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.plugin({
      name: 'late',
      setup: (context) => {
        context.addHook('destroy', () => {
          shared.log.push('hook:destroy');
          c.telemetry.setConsent('granted');
          c.telemetry.resetIdentity();
        });
      },
    });
    c.telemetry.start();
    c.telemetry.destroy();
    expect(shared.log).toContain('hook:destroy');
    c.telemetry.setConsent('denied');
    c.telemetry.resetIdentity();
    expect(p.posted()).toEqual([]);
  });
});

describe('own resets', () => {
  it('are announced after the new pair is written and before the cleared identity reaches the connector', () => {
    const p = page();
    const c = started(p, 'a', 'granted', 'u');
    shared.log.length = 0;
    c.telemetry.resetIdentity();
    const log = shared.log.filter((entry) => !entry.startsWith('storage:get'));
    expect(log.slice(0, 2).sort()).toEqual([`storage:set:${DEVICE_KEY}`, `storage:set:${SESSION_KEY}`]);
    expect(log.slice(2)).toEqual(['channel:post', 'a:identity:cleared']);
  });

  it.each(['unknown', 'denied'] as const)('remove both keys, then post, with no identity change while %s', (consent) => {
    const p = page();
    const c = started(p, 'a', consent, 'u');
    shared.log.length = 0;
    c.telemetry.resetIdentity();
    expect(shared.log).toEqual([`storage:remove:${SESSION_KEY}`, `storage:remove:${DEVICE_KEY}`, 'channel:post']);
    expect(c.onIdentityChange).not.toHaveBeenCalled();
  });
});

describe('pending announcements', () => {
  it('are posted once per kind right after the start pass, in the order first asked for', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    const listeners = vi.spyOn(window, 'addEventListener').mockImplementation((type) => {
      shared.log.push(`window:${type}`);
    });
    c.telemetry.start();
    listeners.mockRestore();
    expect(p.posted()).toEqual([{ kind: 'reset' }, { kind: 'consent' }]);
    const firstPost = shared.log.indexOf('channel:post');
    expect(shared.log.findIndex((entry) => entry.startsWith('storage:'))).toBeLessThan(firstPost);
    expect(shared.log.indexOf('a:consent:granted')).toBeLessThan(firstPost);
    expect(shared.log.lastIndexOf('channel:post')).toBeLessThan(shared.log.indexOf('window:pagehide'));
  });

  it('put the consent message first when consent was asked for first', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    expect(p.posted()).toEqual([{ kind: 'consent' }, { kind: 'reset' }]);
  });

  it('take in a call a connector handler makes during the start pass', () => {
    const p = page();
    const c = p.client('a', {
      connector: {
        onConsentChange: (state) => {
          shared.log.push(`a:consent:${state}`);
          if (state === 'denied') {
            c.telemetry.setConsent('granted');
          }
        },
      },
    });
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('denied');
    c.telemetry.start();
    // The handler's call joins the consent announcement kept before start: one message, not two.
    expect(p.posted()).toEqual([{ kind: 'reset' }, { kind: 'consent' }]);
    // Nothing is posted until the pass has ended, which is after the queued call has run.
    expect(shared.log.indexOf('channel:post')).toBeGreaterThan(shared.log.indexOf('a:consent:granted'));
    expect(shared.log.filter((entry) => entry === 'channel:post')).toHaveLength(2);
  });

  it('are dropped when the start pass throws, and start throws that error', () => {
    const p = page();
    const failure = new Error('no random values');
    const c = p.client('a', {
      connector: {
        onConsentChange: () => {
          vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
            throw failure;
          });
          c.telemetry.resetIdentity();
        },
      },
    });
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    let thrown: unknown;
    try {
      c.telemetry.start();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(failure);
    expect(p.posted()).toEqual([]);
    // The pending ones are gone and later calls are posted at once, not kept pending for ever.
    vi.mocked(crypto.randomUUID).mockRestore();
    c.telemetry.setConsent('denied');
    expect(p.posted()).toEqual([{ kind: 'consent' }]);
  });

  it('are dropped when a connector destroys the client during the start pass', () => {
    const p = page();
    const c = p.client('a', { connector: { onConsentChange: () => c.telemetry.destroy() } });
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    expect(p.posted()).toEqual([]);
    expect(p.channel.of('close')).toHaveLength(1);
  });

  it('are dropped when the channel cannot be opened', () => {
    const p = page();
    p.channel.fail.construct = true;
    const c = p.client('a');
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    p.channel.fail.construct = false;
    c.telemetry.setConsent('denied');
    expect(p.posted()).toEqual([]);
  });
});

describe('a received change is not announced again', () => {
  it('one reset among three clients posts one message', () => {
    const p = page();
    const clients = ['a', 'b', 'c'].map((tag) => started(p, tag, 'granted', 'u'));
    p.channel.deliverAll();
    const before = p.posted().length;
    clients[0].telemetry.resetIdentity();
    p.channel.deliverAll();
    const posts = p.channel.posts().slice(before);
    expect(posts.map((call) => call.value)).toEqual([{ kind: 'reset' }]);
    expect(posts[0].instance).toBe(p.channel.instances[0]);
    for (const c of clients) {
      expect(c.record()?.user).toBeUndefined();
    }
  });

  it('a call a connector handler makes while a received reset is applied takes effect and is not announced', () => {
    const p = page();
    const a = started(p, 'a', 'granted', 'u');
    const afterReceived: Stamped[] = [];
    const b = p.client('b', {
      connector: {
        onIdentityChange: (id) => {
          if (id === undefined && afterReceived.length === 0) {
            afterReceived.push(b.record() ?? {});
            b.telemetry.resetIdentity();
            b.telemetry.setConsent('denied');
          }
        },
      },
    });
    b.telemetry.setConsent('granted');
    b.telemetry.start();
    b.telemetry.identify('u');
    p.channel.deliverAll();
    const before = p.posted().length;
    a.telemetry.resetIdentity();
    p.channel.deliverAll();
    expect(p.posted().slice(before)).toEqual([{ kind: 'reset' }]);
    const now = b.record();
    expect(afterReceived).toHaveLength(1);
    expect(now?.device).not.toBe(afterReceived[0].device);
    expect(now?.session).not.toBe(afterReceived[0].session);
    expect(b.onConsentChange).toHaveBeenLastCalledWith('denied');
    expect(p.stored()).toEqual({ device: undefined, session: undefined });
  });
});

describe('a received reset', () => {
  it('makes the receiving tab clear its identity and make its own pair, which the tabs end on', () => {
    const p = page();
    const a = started(p, 'a', 'granted', 'u');
    const b = started(p, 'b', 'granted', 'u');
    p.channel.deliverAll();
    const old = [a.record(), b.record()];
    const before = new Set(old.flatMap((r) => [r?.session, r?.device]));
    a.telemetry.resetIdentity();
    const aAfterOwn = a.record();
    vi.setSystemTime(T0 + SECOND);
    b.onIdentityChange.mockClear();
    p.channel.deliverAll();
    const bAfter = b.record();
    expect(bAfter?.user).toBeUndefined();
    expect(before.has(bAfter?.session)).toBe(false);
    expect(before.has(bAfter?.device)).toBe(false);
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
    expect(p.stored()).toEqual({ device: bAfter?.device, session: bAfter?.session });
    const aAfter = a.record();
    expect(aAfter?.session).toBe(bAfter?.session);
    expect(aAfter?.device).toBe(aAfterOwn?.device);
    expect(aAfter?.device).not.toBe(bAfter?.device);
    const c = started(p, 'c', 'granted');
    expect(c.record()?.device).toBe(bAfter?.device);
  });

  it('leaves three tabs on the stored session when delivered in the same millisecond', () => {
    const p = page();
    const clients = ['a', 'b', 'c'].map((tag) => started(p, tag, 'granted', 'u'));
    p.channel.deliverAll();
    clients[0].telemetry.resetIdentity();
    p.channel.deliverAll();
    const sessions = clients.map((c) => c.record()?.session);
    expect(new Set(sessions).size).toBe(1);
    expect(sessions[0]).toBe(p.stored().session);
  });

  it('holds the cleared identity in an unknown tab until a grant passes it', () => {
    const p = page();
    // The stored answer is unknown: the first tab counts it as granted, the second does not.
    const a = started(p, 'a', 'unknown', 'u', { consent: { unsetCountsAsGranted: true } });
    const b = started(p, 'b', 'unknown', 'u');
    p.channel.deliverAll();
    a.telemetry.resetIdentity();
    p.channel.deliverAll();
    expect(b.onIdentityChange).not.toHaveBeenCalled();
    b.telemetry.setConsent('granted');
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
  });

  it('passes nothing in a denied tab, which removes both keys', () => {
    const p = page();
    const a = started(p, 'a', 'granted', 'u');
    const b = started(p, 'b', 'denied', 'u');
    // The second tab's consent message is still in flight to the first, so the tabs disagree.
    const [, bInstance] = p.channel.instances;
    a.telemetry.resetIdentity();
    expect(p.stored().device).toBeDefined();
    while (p.channel.deliverNext(bInstance)) {
      // Delivers the reset to the second tab only.
    }
    expect(b.onIdentityChange).not.toHaveBeenCalled();
    expect(p.stored()).toEqual({ device: undefined, session: undefined });
    // The granted tab's next refresh writes its session again, and no device identifier.
    window.dispatchEvent(new Event('click'));
    vi.advanceTimersByTime(200);
    expect(p.stored().session).toBe(a.record()?.session);
    expect(p.stored().device).toBeUndefined();
  });

  it('is caught and logged by tab sync when the gate throws', () => {
    const p = page();
    const a = started(p, 'a', 'granted', 'u');
    started(p, 'b', 'granted', 'u');
    p.channel.deliverAll();
    a.telemetry.resetIdentity();
    const failure = new Error('no random values');
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw failure;
    });
    errors.mockClear();
    expect(() => p.channel.deliverAll()).not.toThrow();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls[0]).toContain(failure);
  });
});

describe('a message a script posts', () => {
  it('is applied when it is a reset, and only makes each client read its source when it is a consent message', () => {
    const p = page();
    // The stored answer is unknown: the first tab counts it as granted, the second does not.
    const a = started(p, 'a', 'unknown', 'u', { consent: { unsetCountsAsGranted: true } });
    const b = started(p, 'b', 'unknown', 'u');
    p.channel.deliverAll();
    const before = new Set([a.record(), b.record()].flatMap((r) => [r?.session, r?.device]));
    a.onIdentityChange.mockClear();
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    script.postMessage({ kind: 'reset' });
    p.channel.deliverAll();
    for (const c of [a, b]) {
      const made = c.record();
      expect(made?.user).toBeUndefined();
      expect(before.has(made?.session)).toBe(false);
      expect(before.has(made?.device)).toBe(false);
    }
    expect(a.onIdentityChange.mock.calls).toEqual([[undefined]]);
    expect(b.onIdentityChange).not.toHaveBeenCalled();

    for (const c of [a, b]) {
      c.onConsentChange.mockClear();
      c.onIdentityChange.mockClear();
      c.onRecord.mockClear();
      c.source.mockClear();
    }
    script.postMessage({ kind: 'consent', state: 'denied' });
    p.channel.deliverAll();
    for (const c of [a, b]) {
      expect(c.source).toHaveBeenCalledTimes(1);
      expect(c.onConsentChange).not.toHaveBeenCalled();
      expect(c.onIdentityChange).not.toHaveBeenCalled();
      expect(c.onRecord).not.toHaveBeenCalled();
    }
    a.record();
    b.record();
    expect(a.onRecord).toHaveBeenCalledTimes(1);
    expect(b.onRecord).not.toHaveBeenCalled();
  });
});

describe('no channel, or a channel that fails', () => {
  const cases = [
    ['no BroadcastChannel', (p: ReturnType<typeof page>) => vi.stubGlobal('BroadcastChannel', undefined) && p],
    ['a constructor that throws', (p: ReturnType<typeof page>) => (p.channel.fail.construct = true)],
    ['a listener that cannot be attached', (p: ReturnType<typeof page>) => (p.channel.fail.listen = true)],
  ] as const;

  it.each(cases)('%s: the client starts and acts in its own tab', (name, arrange) => {
    for (const build of ['development', 'production'] as const) {
      const p = page();
      arrange(p);
      infos.mockClear();
      const c = p.client('a', { build });
      expect(() => c.telemetry.start()).not.toThrow();
      const notices = infos.mock.calls.filter((call: unknown[]) => String(call[0]).includes('tab sync channel'));
      expect(notices).toHaveLength(build === 'development' ? 1 : 0);
      c.telemetry.identify('u');
      c.telemetry.setConsent('granted');
      c.telemetry.resetIdentity();
      expect(c.onConsentChange).toHaveBeenLastCalledWith('granted');
      expect(c.onIdentityChange).toHaveBeenLastCalledWith(undefined);
      expect(p.posted()).toEqual([]);
      if (name === 'a listener that cannot be attached') {
        expect(p.channel.of('close')).toHaveLength(1);
      }
      expect(errors).not.toHaveBeenCalled();
      c.telemetry.destroy();
    }
  });

  it('a post that throws is logged and the change still acts in its own tab', () => {
    const p = page();
    const c = started(p, 'a', 'unknown', 'u');
    p.channel.fail.post = true;
    errors.mockClear();
    expect(() => c.telemetry.setConsent('granted')).not.toThrow();
    expect(() => c.telemetry.resetIdentity()).not.toThrow();
    expect(errors).toHaveBeenCalledTimes(2);
    expect(c.onConsentChange).toHaveBeenLastCalledWith('granted');
    expect(c.onIdentityChange).toHaveBeenLastCalledWith(undefined);
  });

  it('a close that throws at destroy is logged and the connectors are still flushed and shut down', () => {
    const p = page();
    const c = started(p, 'a', 'granted');
    p.channel.fail.close = true;
    errors.mockClear();
    expect(() => c.telemetry.destroy()).not.toThrow();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(c.onFlush).toHaveBeenCalledTimes(1);
    expect(c.onShutdown).toHaveBeenCalledTimes(1);
  });
});

describe('nothing after destroy', () => {
  it('closes the channel after the shipped teardown and before the connectors are flushed', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.plugin({
      name: 'hooked',
      setup: (context) => {
        context.addHook('destroy', () => {
          shared.log.push('hook:destroy');
        });
      },
    });
    c.telemetry.setConsent('granted');
    c.telemetry.start();
    shared.log.length = 0;
    c.telemetry.destroy();
    expect(shared.log.filter((entry) => !entry.startsWith('storage:'))).toEqual([
      'hook:destroy',
      'events:teardown',
      'channel:unlisten',
      'channel:close',
      'a:flush',
      'a:shutdown',
    ]);
  });

  it('a late call of the listener does nothing', () => {
    const p = page();
    const c = started(p, 'a', 'granted', 'u');
    const captured = [...(p.channel.instances[0].listeners.get('message') ?? [])][0];
    c.telemetry.destroy();
    c.onIdentityChange.mockClear();
    const calls = p.storage.calls.length;
    captured({ data: { kind: 'reset' } });
    expect(c.onIdentityChange).not.toHaveBeenCalled();
    expect(p.storage.calls).toHaveLength(calls);
  });
});
