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
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { settle } from './helpers/settle';
import { DEVICE_KEY, MARKERS_KEY, SESSION_KEY, storageStandIn, storedSession } from './helpers/storageStandIn';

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
  const answer = sharedAnswer();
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
    const source = vi.fn(answer.consentSource);
    const telemetry = createTelemetryWithBuildKind(
      {
        ...baseConfig,
        connectors: options.connector === null ? [] : [connector],
        ...options.config,
        consent: consentOptions({ consentSource: source, consentWriter: answer.consentWriter }, options.config?.consent),
      },
      options.build ?? 'production',
    ).plugin(probe);
    built.push(telemetry);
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
  // Grants the lock requests of the consent writes, then delivers the messages that were posted.
  const deliver = () => {
    settle();
    channel.deliverAll();
    settle();
  };
  return { storage, channel, client, stored, posted, answer, deliver };
}

// A started client with the given consent, identified as `user`. The client starts under the
// answer stored before start; a state the application sets before start would be replaced by it.
function started(
  p: ReturnType<typeof page>,
  tag: string,
  consent: TelemetryConsentState,
  user?: string,
  config?: Partial<TelemetryConfig>,
) {
  const c = p.client(tag, { config });
  if (consent !== 'unknown') {
    p.answer.store({ ...p.answer.stored(), state: consent });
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
    p.deliver();
    expect(p.posted()).toEqual([{ kind: 'reset' }]);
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
      p.answer.store({ ...p.answer.stored(), state: 'granted' });
      c.telemetry.start();
      c.telemetry.identify('u');
      return c;
    };
    const a1 = make('a1', 'a');
    const a2 = make('a2', 'a');
    const b = make('b', 'b');
    p.deliver();
    a1.telemetry.resetIdentity();
    p.deliver();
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
      p.answer.store({ ...p.answer.stored(), state: 'granted' });
      c.telemetry.start();
      return c;
    };
    const a1 = make('a1', 'a');
    const a2 = make('a2', 'a');
    const b = make('b', 'b');
    p.deliver();
    const flowNames = (c: typeof a1) =>
      c.onRecord.mock.calls.map(([record]) => (record as { name: string }).name).filter((name) => name.startsWith('frontx.flow_'));
    const inA2 = a2.telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    const inB = b.telemetry.createFlowTracker({ flowId: 'checkout', steps: ['address'] });
    inA2.start();
    inB.start();
    a1.telemetry.resetIdentity();
    p.deliver();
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
    p.answer.store({ ...p.answer.stored(), state: 'granted' });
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
    settle();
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
  // A grant reaches the connector at once; the store writes the pair only once the grant is
  // stored, then the write is announced.
  it('reach the connector at once, and are announced after the write', () => {
    const p = page();
    const c = started(p, 'a', 'unknown');
    shared.log.length = 0;
    c.telemetry.setConsent('granted');
    const log = shared.log.filter((entry) => !entry.startsWith('storage:get'));
    expect(log).toEqual(['a:consent:granted']);
    settle();
    const sets = shared.log.filter((entry) => entry.startsWith('storage:set'));
    expect(sets.slice(0, 2).sort()).toEqual([`storage:set:${DEVICE_KEY}`, `storage:set:${SESSION_KEY}`]);
    expect(sets[2]).toBe(`storage:set:${MARKERS_KEY}`);
    expect(shared.log.at(-1)).toBe('channel:post');
    shared.log.length = 0;
    c.telemetry.setConsent('denied');
    const removals = shared.log.filter((entry) => entry.startsWith('storage:remove'));
    expect(removals).toHaveLength(3);
    expect(shared.log.slice(-1)).toEqual(['a:consent:denied']);
    expect(shared.log).not.toContain('channel:post');
    settle();
    expect(shared.log.at(-1)).toBe('channel:post');
  });

  it('are announced when they change the stored answer, not for the state stored already and not for an invalid value', () => {
    const p = page();
    const c = started(p, 'a', 'denied');
    const before = p.posted().length;
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('yes' as TelemetryConsentState);
    settle();
    // The first denial makes a marker over the stored one this tab only started with; the second adds nothing.
    expect(p.posted().slice(before)).toEqual([{ kind: 'consent' }]);
    expect(c.onConsentChange).toHaveBeenCalledTimes(1);
    // Another tab's grant this tab has not read: the denial leaves the effective state here as it is
    // and changes the stored answer.
    p.answer.store({ ...p.answer.stored(), state: 'granted' });
    c.telemetry.setConsent('denied');
    settle();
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
    settle();
    expect(p.posted()).toEqual([]);
  });
});

describe('own resets', () => {
  // An own reset removes the stored pair before the connector hears of it; the new pair is written
  // once the reset is stored, and then the write is announced.
  it('reach the connector after the stored pair is removed, and are announced after the write and the new pair', () => {
    const p = page();
    const c = started(p, 'a', 'granted', 'u');
    shared.log.length = 0;
    c.telemetry.resetIdentity();
    const log = shared.log.filter((entry) => !entry.startsWith('storage:get'));
    expect(log).toEqual([
      `storage:remove:${SESSION_KEY}`,
      `storage:remove:${DEVICE_KEY}`,
      `storage:remove:${MARKERS_KEY}`,
      'a:identity:cleared',
    ]);
    settle();
    const after = shared.log.filter((entry) => !entry.startsWith('storage:get')).slice(4);
    expect(after.slice(-2)).toEqual([`storage:set:${MARKERS_KEY}`, 'channel:post']);
    expect(after.filter((entry) => entry.startsWith('storage:set')).slice(0, 2).sort()).toEqual([
      `storage:set:${DEVICE_KEY}`,
      `storage:set:${SESSION_KEY}`,
    ]);
  });

  // A reset carries no identity: the cleared identity reaches the connector inside the call whatever
  // the consent state.
  it.each(['unknown', 'denied'] as const)('remove both keys and pass the cleared identity inside the call, then post after the write, while %s', (consent) => {
    const p = page();
    const c = started(p, 'a', consent, 'u');
    shared.log.length = 0;
    c.telemetry.resetIdentity();
    expect(shared.log).toEqual([
      `storage:remove:${SESSION_KEY}`,
      `storage:remove:${DEVICE_KEY}`,
      `storage:remove:${MARKERS_KEY}`,
      'a:identity:cleared',
    ]);
    settle();
    expect(shared.log).toEqual([
      `storage:remove:${SESSION_KEY}`,
      `storage:remove:${DEVICE_KEY}`,
      `storage:remove:${MARKERS_KEY}`,
      'a:identity:cleared',
      'channel:post',
    ]);
    expect(c.onIdentityChange.mock.calls).toEqual([[undefined]]);
  });
});

describe('a reset called before start', () => {
  it('is written once and announced once, after the start pass and the first storage call', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    settle();
    expect(p.posted()).toEqual([{ kind: 'reset' }]);
    expect(p.answer.writes).toHaveLength(1);
    const firstPost = shared.log.indexOf('channel:post');
    expect(shared.log.findIndex((entry) => entry.startsWith('storage:'))).toBeLessThan(firstPost);
    expect(shared.log.indexOf('a:consent:unknown')).toBeLessThan(firstPost);
  });

  it('is announced alone: a consent state set before start is neither written nor announced', () => {
    const p = page();
    const c = p.client('a');
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    settle();
    expect(p.posted()).toEqual([{ kind: 'reset' }]);
  });

  it('is announced alone when a connector handler makes a consent call during the start pass', () => {
    const p = page();
    p.answer.store({ ...p.answer.stored(), state: 'denied' });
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
    c.telemetry.start();
    settle();
    // The reset is stored at the step after the pass, before any lock; the handler's call is then
    // written under its lock, ahead of the reset's write, which finds its marker stored, and the
    // handler's call is not announced.
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied', 'granted']);
    expect(p.answer.stored().reset).toBe(p.answer.writes[0].reset);
    expect(p.posted()).toEqual([{ kind: 'reset' }]);
    expect(shared.log.indexOf('channel:post')).toBeGreaterThan(shared.log.indexOf('a:consent:granted'));
  });

  it('is dropped when the start pass throws, and start throws that error', () => {
    const p = page();
    const failure = new Error('no random values');
    let armed = true;
    const c = p.client('a', {
      connector: {
        onConsentChange: () => {
          if (!armed) {
            return;
          }
          armed = false;
          vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
            throw failure;
          });
          c.telemetry.resetIdentity();
        },
      },
    });
    c.telemetry.resetIdentity();
    let thrown: unknown;
    try {
      c.telemetry.start();
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBe(failure);
    settle();
    expect(p.posted()).toEqual([]);
    expect(p.answer.writes).toEqual([]);
    // Nothing is kept: later calls are written and posted as usual.
    vi.mocked(crypto.randomUUID).mockRestore();
    c.telemetry.setConsent('denied');
    settle();
    expect(p.posted()).toEqual([{ kind: 'consent' }]);
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied']);
  });

  it('is dropped when a connector destroys the client during the start pass', () => {
    const p = page();
    const c = p.client('a', { connector: { onConsentChange: () => c.telemetry.destroy() } });
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    settle();
    expect(p.posted()).toEqual([]);
    expect(p.answer.writes).toEqual([]);
    expect(p.channel.of('close')).toHaveLength(1);
  });

  it('is written when the channel cannot be opened, and nothing is posted', () => {
    const p = page();
    p.channel.fail.construct = true;
    const c = p.client('a');
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    c.telemetry.start();
    p.channel.fail.construct = false;
    c.telemetry.setConsent('denied');
    // The reset is stored at the step after the start pass and the denial at its call, both before
    // any lock; their writes under the lock find them stored and store nothing more.
    expect(p.answer.writes.map((write) => write.state)).toEqual(['unknown', 'denied']);
    expect(p.answer.writes[1].reset).toBe(p.answer.writes[0].reset);
    settle();
    expect(p.answer.writes).toHaveLength(2);
    expect(p.posted()).toEqual([]);
  });
});

describe('a received change is not announced again', () => {
  it('one reset among three clients posts one message', () => {
    const p = page();
    const clients = ['a', 'b', 'c'].map((tag) => started(p, tag, 'granted', 'u'));
    p.deliver();
    const before = p.posted().length;
    clients[0].telemetry.resetIdentity();
    p.deliver();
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
    b.telemetry.start();
    b.telemetry.identify('u');
    p.deliver();
    const before = p.posted().length;
    a.telemetry.resetIdentity();
    p.deliver();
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
    p.deliver();
    const old = [a.record(), b.record()];
    const before = new Set(old.flatMap((r) => [r?.session, r?.device]));
    a.telemetry.resetIdentity();
    const aAfterOwn = a.record();
    vi.setSystemTime(T0 + SECOND);
    b.onIdentityChange.mockClear();
    p.deliver();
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
    p.deliver();
    clients[0].telemetry.resetIdentity();
    p.deliver();
    const sessions = clients.map((c) => c.record()?.session);
    expect(new Set(sessions).size).toBe(1);
    expect(sessions[0]).toBe(p.stored().session);
  });

  it('passes the cleared identity inside the check in an unknown tab, whose record pending before it never passes', () => {
    const p = page();
    // The stored answer is unknown: the first tab counts it as granted, the second does not.
    const a = started(p, 'a', 'unknown', 'u', { consent: { unsetCountsAsGranted: true } });
    const b = started(p, 'b', 'unknown', 'u');
    p.deliver();
    b.telemetry.logEvent('made-before-reset');
    a.telemetry.resetIdentity();
    settle();
    expect(b.onIdentityChange).not.toHaveBeenCalled();
    // The message makes the second tab run its check, which applies the reset in the same task.
    b.source.mockClear();
    p.channel.deliverAll();
    expect(b.source).toHaveBeenCalledTimes(1);
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
    b.telemetry.setConsent('granted');
    settle();
    vi.advanceTimersByTime(10);
    settle();
    expect(b.onConsentChange.mock.calls.at(-1)).toEqual(['granted']);
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
    const names = b.onRecord.mock.calls.map(([record]) => (record as { name: string }).name);
    expect(names).not.toContain('made-before-reset');
  });

  it('passes the cleared identity inside the check in a denied tab, which removes both keys', () => {
    const p = page();
    const a = started(p, 'a', 'granted', 'u');
    const b = started(p, 'b', 'denied', 'u');
    // The second tab's consent message is still in flight to the first, so the tabs disagree.
    const [, bInstance] = p.channel.instances;
    a.telemetry.resetIdentity();
    settle();
    expect(p.stored().device).toBeDefined();
    while (p.channel.deliverNext(bInstance)) {
      // Delivers the reset to the second tab only.
    }
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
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
    p.deliver();
    a.telemetry.resetIdentity();
    settle();
    const failure = new Error('no random values');
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw failure;
    });
    errors.mockClear();
    expect(() => p.channel.deliverAll()).not.toThrow(); // settled above
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls[0]).toContain(failure);
  });
});

describe('a message a script posts', () => {
  // cpt-frontx-telemetry-dod-tab-sync-forged
  it('only makes each client read its source, and changes nothing unless a marker changed', () => {
    const p = page();
    // The stored answer is unknown: the first tab counts it as granted, the second does not.
    const a = started(p, 'a', 'unknown', 'u', { consent: { unsetCountsAsGranted: true } });
    const b = started(p, 'b', 'unknown', 'u');
    p.deliver();
    const clients = [a, b];
    const before = clients.map((c) => c.record());
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    for (const message of [{ kind: 'reset' }, { kind: 'consent' }]) {
      for (const c of clients) {
        c.onConsentChange.mockClear();
        c.onIdentityChange.mockClear();
        c.onRecord.mockClear();
        c.source.mockClear();
      }
      script.postMessage(message);
      p.deliver();
      clients.forEach((c, index) => {
        expect(c.source).toHaveBeenCalledTimes(1);
        expect(c.onConsentChange).not.toHaveBeenCalled();
        expect(c.onIdentityChange).not.toHaveBeenCalled();
        expect(c.onRecord).not.toHaveBeenCalled();
        const made = c.record();
        expect(made?.user).toBe('u');
        expect(made?.device).toBe(before[index]?.device);
        // The unknown tab tells its store again and removes both keys, as for any consent state
        // that is not granted, so the granted tab makes its session again on its next record.
        if (index === 1) {
          expect(made?.session).toBe(before[index]?.session);
        }
      });
      expect(p.channel.posts().filter((call) => call.instance !== script)).toEqual([]);
    }

    // The stored reset marker changes as another tab's write would: a forged message now finds it.
    p.answer.store({ ...p.answer.stored(), reset: 'another-tab-reset' });
    a.onIdentityChange.mockClear();
    b.onIdentityChange.mockClear();
    script.postMessage({ kind: 'reset' });
    p.deliver();
    clients.forEach((c, index) => {
      const made = c.record();
      expect(made?.user).toBeUndefined();
      expect(made?.session).not.toBe(before[index]?.session);
      expect(made?.device).not.toBe(before[index]?.device);
    });
    // A reset passes the cleared identity whatever the consent state, so the unknown tab is told too.
    expect(a.onIdentityChange.mock.calls).toEqual([[undefined]]);
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
    expect(p.channel.posts().filter((call) => call.instance !== script)).toEqual([]);
    // The same marker read again applies nothing.
    const again = clients.map((c) => c.record());
    script.postMessage({ kind: 'reset' });
    p.deliver();
    const afterAgain = clients.map((c) => c.record());
    expect(afterAgain[1]).toEqual(again[1]);
    expect(afterAgain[0]?.device).toBe(again[0]?.device);
    expect(afterAgain[0]?.user).toBe(again[0]?.user);
    expect(a.onIdentityChange).toHaveBeenCalledTimes(1);
    expect(b.onIdentityChange).toHaveBeenCalledTimes(1);
  });

  // cpt-frontx-telemetry-dod-tab-sync-forged: tabs that agree on consent keep the whole pair.
  it('leaves the pair of each tab, and the identity, as it was when the tabs agree on consent', () => {
    const p = page();
    const a = started(p, 'a', 'granted', 'u');
    const b = started(p, 'b', 'granted', 'u');
    p.deliver();
    const before = [a.record(), b.record()];
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    script.postMessage({ kind: 'reset' });
    script.postMessage({ kind: 'consent' });
    p.deliver();
    expect([a.record(), b.record()]).toEqual(before);
    expect(a.source).toHaveBeenCalledTimes(3);
    expect(b.source).toHaveBeenCalledTimes(3);
    expect(a.onIdentityChange).toHaveBeenCalledTimes(1);
    expect(b.onIdentityChange).toHaveBeenCalledTimes(1);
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
    settle();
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
    p.answer.store({ ...p.answer.stored(), state: 'granted' });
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
