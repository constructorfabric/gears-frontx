// The consent write, the announcements after it and the reset written after the start pass:
// cpt-frontx-telemetry-dod-consent-source-write, cpt-frontx-telemetry-dod-consent-source-start-read
// (a state set before start is neither written nor announced),
// cpt-frontx-telemetry-dod-tab-sync-message-shape, cpt-frontx-telemetry-dod-tab-sync-announce-consent,
// cpt-frontx-telemetry-dod-tab-sync-announce-reset, cpt-frontx-telemetry-dod-tab-sync-pending,
// cpt-frontx-telemetry-dod-tab-sync-no-channel, cpt-frontx-telemetry-dod-consent-gate-scheduled-release
// and cpt-frontx-telemetry-dod-consent-gate-immediate-path.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { BuildKind } from '../build-kind/kind';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { LogEvent, TelemetryConfig, TelemetryConsentWriter, TelemetryPlugin } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer, type SharedAnswer } from './helpers/consentAnswer';
import { currentMessageChannel } from './helpers/messageChannel';
import { settle } from './helpers/settle';
import { DEVICE_KEY, SESSION_KEY, storageStandIn } from './helpers/storageStandIn';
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
        if (shared.failStartPass) {
          throw shared.failStartPass;
        }
        startPass(deps);
      };
      return gate;
    },
  };
});

const baseConfig: TelemetryConfig = {
  appName: 'app',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  verbose: true,
};

const built: { destroy: () => void }[] = [];
let errors: ReturnType<typeof vi.spyOn>;
let infos: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  shared.failStartPass = undefined;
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
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// One page: a stored answer, a storage stand-in, a channel stand-in and one call log that the
// writer, the channel, the storage and the connectors write into.
function page(initial: Parameters<typeof sharedAnswer>[0] = {}) {
  const answer = sharedAnswer(initial);
  const log: string[] = [];
  const storage = storageStandIn();
  vi.stubGlobal('localStorage', storage.storage);
  const setItem = storage.storage.setItem.bind(storage.storage);
  const getItem = storage.storage.getItem.bind(storage.storage);
  const removeItem = storage.storage.removeItem.bind(storage.storage);
  storage.storage.setItem = (key, value) => (log.push(`storage:set:${key}`), setItem(key, value));
  storage.storage.getItem = (key) => (log.push(`storage:get:${key}`), getItem(key));
  storage.storage.removeItem = (key) => (log.push(`storage:remove:${key}`), removeItem(key));
  // What the Web Locks stand-in held, and how many lock requests it had, at each post and each source read.
  const heldWhenPosted: string[][] = [];
  const requestsWhenPosted: number[] = [];
  const heldWhenRead: string[][] = [];
  const channel = channelStandIn((call) => {
    if (call.op === 'post') {
      log.push(`post:${JSON.stringify(call.value)}`);
      heldWhenPosted.push(currentWebLocks()?.held() ?? []);
      requestsWhenPosted.push(currentWebLocks()?.requests().length ?? 0);
    }
  });
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  const heldWhenWritten: string[][] = [];
  const consentWriter = vi.fn((snapshot: Parameters<SharedAnswer['consentWriter']>[0]) => {
    log.push(`write:${snapshot.state}`);
    heldWhenWritten.push(currentWebLocks()?.held() ?? []);
    answer.consentWriter(snapshot);
  });
  const consentSource = () => {
    heldWhenRead.push(currentWebLocks()?.held() ?? []);
    return answer.consentSource();
  };

  const client = (
    options: {
      connector?: TelemetryConnector;
      config?: Partial<TelemetryConfig>;
      build?: BuildKind;
    } = {},
  ) => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    const onRecord = vi.fn((record: { name: string }) => {
      log.push(`connector:record:${record.name}`);
    });
    const onConsentChange = vi.fn((state: TelemetryConsentState) => {
      log.push(`connector:consent:${state}`);
    });
    const onIdentityChange = vi.fn((id: unknown) => {
      log.push(`connector:identity:${id === undefined ? 'cleared' : 'set'}`);
    });
    const connector: TelemetryConnector = { onRecord, onConsentChange, onIdentityChange, ...options.connector };
    const telemetry = createTelemetryWithBuildKind(
      {
        ...baseConfig,
        connectors: [connector],
        ...options.config,
        consent: consentOptions({ consentSource, consentWriter }, options.config?.consent),
      },
      options.build ?? 'production',
    ).plugin(probe);
    built.push(telemetry);
    return { telemetry, onRecord, onConsentChange, onIdentityChange, record: (name: string) => logEvent?.(name) };
  };

  const posts = () => channel.posts().map((call) => call.value);
  return { answer, log, storage, channel, consentWriter, heldWhenWritten, heldWhenPosted, requestsWhenPosted, heldWhenRead, client, posts };
}

// The records a connector got, without the session start the client records at start.
const recorded = (onRecord: { mock: { calls: { name: string }[][] } }) =>
  onRecord.mock.calls.map((call) => call[0].name).filter((name) => name !== 'session_start');

const lockName = (prefix?: string) => (prefix ? `telemetry_${prefix}_consent` : 'telemetry_consent');

describe('the consent write runs under a Web Lock, in call order', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it.each([['shop'], [undefined]])('names the lock from the prefix %s, and calls the writer only while the lock is held', (prefix) => {
    const p = page();
    const c = p.client({ config: { storagePrefix: prefix } });
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    const locks = currentWebLocks();
    expect(locks?.requests().map((call) => call.name)).toEqual([lockName(prefix)]);
    expect(p.consentWriter).not.toHaveBeenCalled();
    locks?.grantAll();
    expect(p.consentWriter).toHaveBeenCalledTimes(1);
    expect(p.heldWhenWritten).toEqual([[lockName(prefix)]]);
    expect(locks?.held()).toEqual([]);
  });

  it('returns from the call at once, applies the change in this tab and writes in a later task', () => {
    const p = page();
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    expect(c.onConsentChange.mock.calls).toEqual([['unknown'], ['granted']]);
    expect(p.consentWriter).not.toHaveBeenCalled();
    settle();
    expect(p.answer.stored().state).toBe('granted');
  });

  it('stores a denial and a reset written at the same time by two clients: both new markers survive', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const a = p.client();
    const b = p.client();
    a.telemetry.start();
    b.telemetry.start();
    a.telemetry.setConsent('denied');
    b.telemetry.resetIdentity();
    const locks = currentWebLocks();
    expect(locks?.pending()).toBe(2);
    // One lock at a time: the second write reads what the first stored.
    expect(locks?.grantNext()).toBe(true);
    expect(locks?.held()).toEqual([]);
    expect(locks?.grantNext()).toBe(true);
    const stored = p.answer.stored();
    expect(stored.state).toBe('denied');
    expect(stored.revocation).not.toBe('r0');
    expect(stored.revocation).not.toBe('');
    expect(stored.reset).not.toBe('x0');
    expect(stored.reset).not.toBe('');
  });

  it('makes one new revocation marker for two denials in a row, writes the denial once and keeps the marker for a grant', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('denied');
    settle();
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied']);
    const first = p.answer.writes[0].revocation;
    expect(first).not.toBe('r0');
    c.telemetry.setConsent('granted');
    settle();
    expect(p.answer.stored()).toEqual({ state: 'granted', revocation: first, reset: 'x0' });
  });

  it('runs the writes in call order, skips one a later change superseded, and keeps the reset marker for a consent change', () => {
    const p = page({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('unknown');
    expect(currentWebLocks()?.pending()).toBe(1);
    // The denial was stored at its call, with a new revocation marker.
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied']);
    settle();
    // The grant had started and the denial superseded it, so it stores nothing over the denial stored
    // at the call; the denial waited on the line and the unknown superseded it.
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied', 'unknown']);
    expect(p.answer.writes.every((write) => write.reset === 'x0')).toBe(true);
    // The unknown keeps the revocation marker the denial stored at its call, so other tabs find it.
    expect(p.answer.writes[0].revocation).not.toBe('r0');
    expect(p.answer.writes[1].revocation).toBe(p.answer.writes[0].revocation);
  });

  it('a reset keeps the state and the revocation marker it read and sets its reset marker', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.resetIdentity();
    settle();
    const stored = p.answer.stored();
    expect(stored.state).toBe('granted');
    expect(stored.revocation).toBe('r0');
    expect(stored.reset).not.toBe('x0');
  });

  it('posts after the writer call, and a connector handler that asks for a change gives a write and no post', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    settle();
    expect(p.log.filter((entry) => entry.startsWith('write') || entry.startsWith('post'))).toEqual([
      'write:denied',
      'post:{"kind":"consent"}',
    ]);

    const q = page({ state: 'granted' });
    const ref: { telemetry?: { setConsent: (state: TelemetryConsentState) => void } } = {};
    const d = q.client({
      connector: {
        onConsentChange: (state) => {
          if (state === 'granted') {
            ref.telemetry?.setConsent('denied');
          }
        },
      },
    });
    ref.telemetry = d.telemetry;
    d.telemetry.start();
    settle();
    expect(q.answer.writes.map((write) => write.state)).toEqual(['denied']);
    expect(q.posts()).toEqual([]);
  });
});

describe('a write that fails', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  // A source that cannot be read stays unreadable for the consent check too, so the release's
  // check pauses the gate and connectors are told unknown after the granted state; the writer that
  // throws leaves the source readable.
  it.each([
    ['the read inside the lock throws', (p: ReturnType<typeof page>) => p.answer.failReads('throw'), true],
    ['the read inside the lock is incomplete', (p: ReturnType<typeof page>) => p.answer.failReads({ state: 'granted' }), true],
    ['the writer throws', (p: ReturnType<typeof page>) => p.answer.failWrites(true), false],
  ])('is logged once with one notice when %s; the change stays in effect and nothing is announced', (_name, fail, pauses) => {
    const p = page();
    const c = p.client({ build: 'development' });
    c.telemetry.start();
    errors.mockClear();
    infos.mockClear();
    fail(p);
    c.telemetry.setConsent('granted');
    settle();
    expect(errors).toHaveBeenCalledTimes(1);
    const notices = infos.mock.calls
      .map((call: unknown[]) => String(call[0]))
      .filter((text: string) => text.includes('could not be stored'));
    expect(notices).toEqual([
      '[telemetry:dev] A consent change could not be stored through consent.consentWriter; it stays in effect in this tab and is stored again at a later successful consent check.',
    ]);
    expect(c.onConsentChange.mock.calls).toEqual(pauses ? [['unknown'], ['granted'], ['unknown']] : [['unknown'], ['granted']]);
    expect(p.posts()).toEqual([]);
    expect(p.answer.writes).toEqual([]);
  });

  it('shows no notice in a production build, and a later write goes on', () => {
    const p = page();
    const c = p.client();
    c.telemetry.start();
    infos.mockClear();
    p.answer.failWrites(true);
    c.telemetry.setConsent('granted');
    settle();
    expect(infos.mock.calls.map((call: unknown[]) => String(call[0])).join(' ')).not.toContain('could not be stored');
    p.answer.failWrites(false);
    c.telemetry.setConsent('denied');
    settle();
    expect(p.answer.stored().state).toBe('denied');
  });

  it('counts as finished: records held behind it are released after it', () => {
    const p = page();
    const c = p.client();
    c.telemetry.start();
    c.record('held');
    p.answer.failWrites(true);
    c.telemetry.setConsent('granted');
    expect(recorded(c.onRecord)).toEqual([]);
    settle();
    expect(recorded(c.onRecord)).toEqual(['held']);
  });
});

describe('a write after destroy', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('stores the change and calls no connector and posts nothing', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    const seen = c.onConsentChange.mock.calls.length;
    c.telemetry.destroy();
    settle();
    expect(p.consentWriter).toHaveBeenCalledTimes(1);
    expect(p.answer.stored().state).toBe('denied');
    expect(c.onConsentChange.mock.calls.length).toBe(seen);
    expect(p.posts()).toEqual([]);
  });

  it('stores nothing when its read fails inside the lock, and shows nothing', () => {
    const p = page({ state: 'granted' });
    const c = p.client({ build: 'development' });
    c.telemetry.start();
    // A grant is stored under the lock only.
    c.telemetry.setConsent('granted');
    c.telemetry.destroy();
    errors.mockClear();
    infos.mockClear();
    p.answer.failReads('throw');
    settle();
    expect(p.consentWriter).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(infos.mock.calls.map((call: unknown[]) => String(call[0])).join(' ')).not.toContain('could not be stored');
  });
});

describe('a write while no baseline is set', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('takes the markers it read and replays no reset and no denial', () => {
    const p = page();
    p.answer.failReads('throw');
    const c = p.client();
    c.telemetry.start();
    p.answer.restoreReads();
    p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x1' });
    c.telemetry.setConsent('granted');
    settle();
    expect(p.answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x1' });
    expect(c.onIdentityChange).not.toHaveBeenCalled();
    expect(c.onConsentChange.mock.calls.every(([state]) => state !== 'denied')).toBe(true);
  });
});

describe('what is called before start', () => {
  // cpt-frontx-telemetry-dod-consent-source-write, cpt-frontx-telemetry-dod-tab-sync-pending
  it('three resets give one write after the start pass, with one new reset marker, and one reset message', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('denied');
    c.telemetry.resetIdentity();
    c.telemetry.resetIdentity();
    expect(currentWebLocks()?.requests()).toEqual([]);
    c.telemetry.start();
    expect(currentWebLocks()?.requests()).toHaveLength(1);
    settle();
    expect(p.answer.writes).toHaveLength(1);
    const [write] = p.answer.writes;
    expect(write.reset).not.toBe('x0');
    expect(write.reset).not.toBe('');
    // The state read at start is kept, not the one set before start.
    expect(write.state).toBe('granted');
    expect(write.revocation).toBe('r0');
    expect(p.posts()).toEqual([{ kind: 'reset' }]);
  });

  // The store applies the reset at start by removing the stored pair unread, so the first storage
  // call is a removal, and the reset's write follows it.
  it('the write follows the first storage call of the store at start', () => {
    const p = page({ state: 'granted' });
    const c = p.client();
    c.telemetry.resetIdentity();
    c.telemetry.start();
    settle();
    const firstStorage = p.log.findIndex((entry) => entry.startsWith('storage:'));
    const written = p.log.findIndex((entry) => entry.startsWith('write:'));
    expect(firstStorage).toBeGreaterThanOrEqual(0);
    expect(written).toBeGreaterThan(firstStorage);
  });

  it('writes and announces nothing for a consent state set before start, and the source answer wins', () => {
    const p = page({ state: 'denied', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.setConsent('granted');
    c.telemetry.start();
    settle();
    expect(c.onConsentChange.mock.calls).toEqual([['denied']]);
    expect(p.consentWriter).not.toHaveBeenCalled();
    expect(currentWebLocks()?.requests()).toEqual([]);
    expect(p.posts()).toEqual([]);
  });

  it('constructs no channel and posts nothing before start', () => {
    const p = page();
    const c = p.client();
    c.telemetry.setConsent('granted');
    c.telemetry.resetIdentity();
    expect(p.channel.calls).toEqual([]);
    expect(p.posts()).toEqual([]);
    c.telemetry.start();
    expect(p.channel.of('construct')).toHaveLength(1);
    expect(p.posts()).toEqual([]);
    settle();
    expect(p.posts()).toEqual([{ kind: 'reset' }]);
  });

  it('with an unavailable channel the reset is still written and nothing is posted', () => {
    const p = page();
    vi.stubGlobal('BroadcastChannel', undefined);
    const c = p.client();
    c.telemetry.resetIdentity();
    c.telemetry.start();
    settle();
    expect(p.consentWriter).toHaveBeenCalledTimes(1);
    expect(p.posts()).toEqual([]);
  });

  it('writes and posts nothing when the start pass throws, and start throws that same error', () => {
    const p = page();
    const c = p.client();
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('granted');
    const failure = new Error('start pass failure');
    shared.failStartPass = failure;
    expect(() => c.telemetry.start()).toThrow(failure);
    settle();
    expect(p.consentWriter).not.toHaveBeenCalled();
    expect(p.posts()).toEqual([]);
  });

  it('writes and posts nothing when a connector destroys the client during the start pass', () => {
    const p = page({ state: 'granted' });
    const ref: { telemetry?: { destroy: () => void } } = {};
    const c = p.client({ connector: { onConsentChange: () => ref.telemetry?.destroy() } });
    ref.telemetry = c.telemetry;
    c.telemetry.resetIdentity();
    c.telemetry.setConsent('granted');
    c.telemetry.start();
    settle();
    expect(p.consentWriter).not.toHaveBeenCalled();
    expect(p.posts()).toEqual([]);
  });
});

describe('the announcements after the write', () => {
  // cpt-frontx-telemetry-dod-tab-sync-announce-consent
  it('a grant: the connector hears the change, then the writer is called, then the message is posted', () => {
    const p = page();
    const c = p.client();
    c.telemetry.start();
    p.log.length = 0;
    c.telemetry.setConsent('granted');
    settle();
    expect(p.log.filter((entry) => /^(connector:consent|write|post)/.test(entry))).toEqual([
      'connector:consent:granted',
      'write:granted',
      'post:{"kind":"consent"}',
    ]);
  });

  it('two denials in a row give one writer call and one message after it; an invalid value posts none', () => {
    const p = page({ state: 'granted' });
    const c = p.client();
    c.telemetry.start();
    p.log.length = 0;
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('yes' as TelemetryConsentState);
    settle();
    expect(p.log.filter((entry) => entry.startsWith('write') || entry.startsWith('post'))).toEqual([
      'write:denied',
      'post:{"kind":"consent"}',
    ]);
  });

  it('a call after destroy and a call from a destroy hook write and post nothing', () => {
    const p = page();
    const c = p.client();
    const hook = vi.fn(() => c.telemetry.setConsent('granted'));
    c.telemetry.plugin({ name: 'hook', setup: (context) => context.addHook('destroy', () => hook()) });
    c.telemetry.start();
    c.telemetry.destroy();
    expect(hook).toHaveBeenCalledTimes(1);
    c.telemetry.setConsent('denied');
    c.telemetry.resetIdentity();
    settle();
    expect(p.consentWriter).not.toHaveBeenCalled();
    expect(p.posts()).toEqual([]);
  });

  // cpt-frontx-telemetry-dod-tab-sync-announce-reset
  // The own reset removes the stored pair at once and leaves the store unsettled, so the new pair is
  // written only once the write under the lock has taken the reset as stored, and before the post. The
  // reset is stored at its call, before connectors hear of the cleared identity.
  it('a reset of a granted client: the removal, the writer at the call, the cleared identity change, the pair, then the post', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    p.log.length = 0;
    c.telemetry.resetIdentity();
    settle();
    const order = p.log.map((entry) => entry.split(':')[0] + ':' + (entry.split(':')[1] ?? ''));
    const firstRemoval = order.indexOf('storage:remove');
    const firstSet = order.indexOf('storage:set');
    const lastSet = order.lastIndexOf('storage:set');
    const identity = p.log.indexOf('connector:identity:cleared');
    const written = p.log.indexOf('write:granted');
    const post = p.log.indexOf('post:{"kind":"reset"}');
    expect(firstRemoval).toBeGreaterThanOrEqual(0);
    expect(identity).toBeGreaterThanOrEqual(0);
    expect(written).toBeGreaterThan(firstRemoval);
    expect(identity).toBeGreaterThan(written);
    expect(firstSet).toBeGreaterThan(identity);
    expect(p.log.filter((entry) => entry.startsWith('write'))).toEqual(['write:granted']);
    expect(p.log[lastSet]).toBe('storage:set:telemetry_identifier_markers');
    expect(post).toBe(lastSet + 1);
    expect(p.answer.stored().reset).not.toBe('x0');
  });

  it.each<TelemetryConsentState>(['unknown', 'denied'])('a reset of a %s client: the writer, then the post', (state) => {
    const p = page({ state });
    const c = p.client();
    c.telemetry.start();
    p.log.length = 0;
    c.telemetry.resetIdentity();
    settle();
    expect(p.log.filter((entry) => entry.startsWith('write') || entry.startsWith('post'))).toEqual([
      `write:${state}`,
      'post:{"kind":"reset"}',
    ]);
  });

  it('a reset a connector handler asks for is written and not posted', () => {
    const p = page({ state: 'granted' });
    const ref: { telemetry?: { resetIdentity: () => void } } = {};
    const c = p.client({ connector: { onConsentChange: () => ref.telemetry?.resetIdentity() } });
    ref.telemetry = c.telemetry;
    c.telemetry.start();
    settle();
    expect(p.answer.writes).toHaveLength(1);
    expect(p.posts()).toEqual([]);
  });

  // cpt-frontx-telemetry-dod-tab-sync-no-channel
  it('without a BroadcastChannel the changes still call the writer', () => {
    const p = page({ state: 'granted' });
    vi.stubGlobal('BroadcastChannel', undefined);
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    c.telemetry.resetIdentity();
    settle();
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied', 'denied']);
    expect(p.posts()).toEqual([]);
  });

  // cpt-frontx-telemetry-dod-tab-sync-message-shape
  it('every posted value has the field kind only, and carries no identifier, marker or state', () => {
    const p = page();
    const c = p.client();
    c.telemetry.start();
    c.telemetry.identify('user-1');
    c.telemetry.setConsent('granted');
    c.record('event');
    c.telemetry.setConsent('denied');
    c.telemetry.resetIdentity();
    settle();
    const values = p.posts();
    expect(values).toEqual([{ kind: 'consent' }, { kind: 'consent' }, { kind: 'reset' }]);
    const strings = JSON.stringify(values);
    const forbidden = [
      'user-1',
      'unknown',
      'granted',
      'denied',
      p.storage.data.get(DEVICE_KEY),
      JSON.stringify(p.storage.data.get(SESSION_KEY)),
      ...p.answer.writes.flatMap((write) => [write.revocation, write.reset]),
    ].filter((value): value is string => typeof value === 'string' && value !== '');
    for (const text of forbidden) {
      expect(strings).not.toContain(text);
    }
    for (const value of values) {
      expect(Object.keys(value as object)).toEqual(['kind']);
    }
  });
});

describe('nothing but the read, the build and the store runs inside the lock', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('a connector handler, the announcement and a consent check that waited see the lock released, and another tab gets it from the handler', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const heldInHandler: string[][] = [];
    let grantedInHandler: boolean | undefined;
    const a = p.client({
      connector: {
        onConsentChange: (state) => {
          p.log.push(`connector:consent:${state}`);
          heldInHandler.push(currentWebLocks()?.held() ?? []);
          // The second client's write waits for the lock; it gets it from inside this handler.
          if (state === 'denied' && grantedInHandler === undefined) {
            grantedInHandler = currentWebLocks()?.grantNext();
            p.log.push('second write granted');
          }
        },
        onIdentityChange: (id) => {
          p.log.push(`connector:identity:${id === undefined ? 'cleared' : 'set'}`);
          heldInHandler.push(currentWebLocks()?.held() ?? []);
        },
      },
    });
    const b = p.client();
    a.telemetry.start();
    b.telemetry.start();
    // Another tab denied and granted again, and its messages were lost.
    p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    a.telemetry.setConsent('granted');
    // The first client's backup check waits for its write; the second client's runs at once.
    window.dispatchEvent(new Event('pageshow'));
    b.telemetry.resetIdentity();
    p.log.length = 0;
    p.heldWhenRead.length = 0;
    heldInHandler.length = 0;
    const locks = currentWebLocks();
    expect(locks?.pending()).toBe(2);

    expect(locks?.grantNext()).toBe(true);

    const name = lockName();
    // The first client's grant read inside the lock another tab's revocation marker and the reset the
    // second client stored at its call, and stored nothing. After the release it applied the missed
    // reset, which cleared the identity, and the missed denial: the handler ran with no lock held and
    // the second client's write got the lock, found the reset it stored at its call still stored, and
    // announced, inside it. The first client then applied the state it read.
    expect(grantedInHandler).toBe(true);
    expect(heldInHandler).toEqual([[], [], []]);
    expect(p.log.filter((entry) => !entry.startsWith('storage:'))).toEqual([
      'connector:identity:cleared',
      'connector:consent:denied',
      'post:{"kind":"reset"}',
      'second write granted',
      'connector:consent:granted',
    ]);
    // The second client's one write: the store at its reset call, with no lock held.
    expect(p.heldWhenWritten).toEqual([[]]);
    expect(p.heldWhenPosted).toEqual([[]]);
    // The two reads inside the two locks, then the first client's check that waited, after its release.
    expect(p.heldWhenRead).toEqual([[name], [name], []]);
    expect(locks?.held()).toEqual([]);
    expect(locks?.pending()).toBe(0);
    expect(p.answer.stored().reset).not.toBe('x0');
  });

  // cpt-frontx-telemetry-dod-consent-source-write
  it('requests the lock of the next write only after the steps after the previous lock have run', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('denied');
    c.telemetry.resetIdentity();
    const locks = currentWebLocks();
    expect(locks?.requests()).toHaveLength(1);
    expect(locks?.grantNext()).toBe(true);
    // The first write announced its change while it still was the only lock request.
    expect(p.requestsWhenPosted).toEqual([1]);
    expect(locks?.requests()).toHaveLength(2);
    expect(locks?.grantNext()).toBe(true);
    expect(p.requestsWhenPosted).toEqual([1, 2]);
    expect(p.posts()).toEqual([{ kind: 'consent' }, { kind: 'reset' }]);
  });

  // cpt-frontx-telemetry-dod-consent-source-write
  it('asks for a change a connector handler makes after the lock only once the steps after it have run', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    p.answer.store({ state: 'granted', revocation: 'r0', reset: 'x0' });
    let requestsInHandler: number | undefined;
    const c = p.client({
      connector: {
        onConsentChange: (state) => {
          p.log.push(`connector:consent:${state}`);
          if (state === 'denied' && requestsInHandler === undefined) {
            // A handler that asks for a reset while the write's comparison applies a missed denial.
            c.telemetry.resetIdentity();
            requestsInHandler = currentWebLocks()?.requests().length;
          }
        },
      },
    });
    c.telemetry.start();
    p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    c.telemetry.setConsent('granted');
    const locks = currentWebLocks();
    expect(locks?.grantNext()).toBe(true);
    // The grant read another tab's revocation marker and stored nothing. The reset the handler asked
    // for while the missed denial was applied was stored at its call, with the lock released, and is
    // on the write line; its lock is requested only once the steps after the first lock have run.
    expect(p.consentWriter).toHaveBeenCalledTimes(1);
    expect(p.heldWhenWritten).toEqual([[]]);
    expect(requestsInHandler).toBe(1);
    expect(locks?.requests()).toHaveLength(2);
    settle();
    // A change a handler asked for is stored and not announced.
    expect(p.posts()).toEqual([]);
    expect(p.answer.stored().reset).not.toBe('x0');
  });
});

describe('the write and the release', () => {
  // cpt-frontx-telemetry-dod-consent-gate-scheduled-release
  it('no portion runs until the write has finished, also after a second grant', () => {
    const p = page();
    const c = p.client();
    c.telemetry.start();
    c.record('a');
    c.record('b');
    c.telemetry.setConsent('granted');
    c.telemetry.setConsent('granted');
    const locks = currentWebLocks();
    const messages = currentMessageChannel();
    while (messages?.pending()) {
      messages.deliverNext();
    }
    expect(recorded(c.onRecord)).toEqual([]);
    // The first lock is granted; the second write is still outstanding.
    expect(locks?.grantNext()).toBe(true);
    while (messages?.pending()) {
      messages.deliverNext();
    }
    expect(recorded(c.onRecord)).toEqual([]);
    expect(locks?.grantNext()).toBe(true);
    expect(messages?.pending()).toBeGreaterThan(0);
    while (messages?.pending()) {
      messages.deliverNext();
    }
    expect(recorded(c.onRecord)).toEqual(['a', 'b']);
    expect(p.log.lastIndexOf('write:granted')).toBeLessThan(p.log.indexOf('connector:record:a'));
  });

  // cpt-frontx-telemetry-dod-consent-gate-immediate-path
  it('a record made while a write is outstanding arrives after the write', () => {
    const p = page({ state: 'granted' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('unknown');
    c.telemetry.setConsent('granted');
    p.log.length = 0;
    c.record('now');
    expect(recorded(c.onRecord)).toEqual([]);
    settle();
    expect(p.log.filter((entry) => entry.startsWith('write') || entry.startsWith('connector:record'))).toEqual([
      'write:unknown',
      'write:granted',
      'connector:record:now',
    ]);
  });

  it('a record with no write outstanding passes at once', () => {
    const p = page({ state: 'granted' });
    const c = p.client();
    c.telemetry.start();
    c.record('now');
    expect(recorded(c.onRecord)).toEqual(['now']);
  });
});

// Makes the client check its source, as a message from another tab does, and lets every write run.
const checkNow = (p: ReturnType<typeof page>) => {
  new p.channel.BroadcastChannel('telemetry_tab_sync').postMessage({ kind: 'consent' });
  p.channel.deliverAll();
  settle();
};

describe('a later own change supersedes an earlier one of its kind', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('an unsaved grant is not written after a later denial was stored', () => {
    const p = page({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    p.answer.failWrites(true);
    c.telemetry.setConsent('granted');
    settle();
    p.answer.failWrites(false);
    c.telemetry.setConsent('denied');
    settle();
    checkNow(p);
    checkNow(p);
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied']);
    expect(p.answer.stored().state).toBe('denied');
    expect(c.onConsentChange.mock.calls.at(-1)).toEqual(['denied']);
  });

  it('an unsaved denial is not written after a later grant was stored, and the grant carries a new revocation marker', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    p.answer.failWrites(true);
    c.telemetry.setConsent('denied');
    settle();
    p.answer.failWrites(false);
    c.telemetry.setConsent('granted');
    settle();
    checkNow(p);
    checkNow(p);
    expect(p.answer.writes.map((write) => write.state)).toEqual(['granted']);
    expect(p.answer.stored().state).toBe('granted');
    // The denial the tab applied still reaches the other tabs as a changed revocation marker.
    expect(p.answer.stored().revocation).not.toBe('r0');
    expect(c.onConsentChange.mock.calls.at(-1)).toEqual(['granted']);
  });

  it('a retry that fails after a later change was asked for is not kept for another try', () => {
    const p = page({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    p.answer.failWrites(true);
    c.telemetry.setConsent('granted');
    settle();
    // A check puts the unsaved grant back on the line; its lock is not granted yet.
    new p.channel.BroadcastChannel('telemetry_tab_sync').postMessage({ kind: 'consent' });
    p.channel.deliverAll();
    const locks = currentWebLocks();
    expect(locks?.pending()).toBe(1);
    c.telemetry.setConsent('denied');
    // The retry of the grant fails; the denial is stored after it.
    expect(locks?.grantNext()).toBe(true);
    p.answer.failWrites(false);
    settle();
    checkNow(p);
    checkNow(p);
    expect(p.answer.writes.map((write) => write.state)).toEqual(['denied']);
    expect(p.answer.stored().state).toBe('denied');
  });

  it('a change on the line that has not started is not written once a later one is asked for', () => {
    const p = page({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.resetIdentity();
    c.telemetry.resetIdentity();
    c.telemetry.resetIdentity();
    expect(currentWebLocks()?.pending()).toBe(1);
    // Each reset was stored at its call, with its own marker.
    expect(new Set(p.answer.writes.map((write) => write.reset)).size).toBe(3);
    const third = p.answer.writes[2].reset;
    settle();
    // The first reset had started; the second was superseded by the third. Under the lock the first
    // stores nothing over the third's marker stored at the call, and the third finds its marker stored.
    expect(p.answer.writes).toHaveLength(3);
    expect(p.answer.stored().reset).toBe(third);
    expect(p.posts()).toEqual([{ kind: 'reset' }, { kind: 'reset' }]);
  });
});

describe('a write over another tab\'s denial', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('is refused inside the lock, and the tab applies the denial it missed', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    // The record waits behind the outstanding write.
    c.record('pending');
    p.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
    settle();
    expect(p.consentWriter).not.toHaveBeenCalled();
    expect(p.answer.stored()).toEqual({ state: 'denied', revocation: 'r1', reset: 'x0' });
    expect(c.onConsentChange.mock.calls.at(-1)).toEqual(['denied']);
    expect(recorded(c.onRecord)).toEqual([]);
    expect(p.posts()).toEqual([]);
    // The tab takes the denial's markers as applied: a later grant of its own is stored.
    c.telemetry.setConsent('granted');
    settle();
    expect(p.answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x0' });
  });
});

describe('a writer that returns a promise', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  // A denial calls the writer at its call and again under the lock, a grant under the lock only.
  it.each([
    ['resolves', 'granted', 1, () => Promise.resolve()],
    ['rejects', 'granted', 1, () => Promise.reject(new Error('stored later'))],
    ['rejects', 'denied', 2, () => Promise.reject(new Error('stored later'))],
  ] as const)('counts as a failed write when the promise %s for %s, with a notice that the writer must store synchronously', async (_name, state, expected, result) => {
    const p = page();
    // A plain function: a spy would handle a returned promise's rejection itself and hide whether the client does.
    let calls = 0;
    const asyncWriter = (() => {
      calls += 1;
      return result();
    }) as unknown as TelemetryConsentWriter;
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    onTestFinished(() => void process.off('unhandledRejection', unhandled));
    const c = p.client({ build: 'development', config: { consent: { consentWriter: asyncWriter } } });
    c.telemetry.start();
    errors.mockClear();
    infos.mockClear();
    c.telemetry.setConsent(state);
    settle();
    expect(calls).toBe(expected);
    expect(errors).toHaveBeenCalledTimes(1);
    const notices = infos.mock.calls.map((call: unknown[]) => String(call[0]));
    expect(notices.some((text: string) => text.includes('could not be stored'))).toBe(true);
    expect(notices.some((text: string) => text.includes('must store the snapshot synchronously'))).toBe(true);
    expect(p.posts()).toEqual([]);
    // Real timers for two turns, so a rejection nobody handled would be reported by then.
    vi.useRealTimers();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('a writer that keeps failing', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('is logged and shown at the first failure and then at most once a minute; a success ends the streak', () => {
    vi.useFakeTimers();
    try {
      const p = page();
      const c = p.client({ build: 'development' });
      c.telemetry.start();
      errors.mockClear();
      infos.mockClear();
      const shown = () =>
        infos.mock.calls.filter((call: unknown[]) => String(call[0]).includes('could not be stored')).length;
      const logged = () =>
        errors.mock.calls.filter((call: unknown[]) => String(call[0]).includes('a consent change could not be stored')).length;
      const tick = (ms: number) => {
        vi.advanceTimersByTime(ms);
        settle();
      };
      p.answer.failWrites(true);
      c.telemetry.setConsent('granted');
      settle();
      expect([logged(), shown()]).toEqual([1, 1]);
      const tries = () => p.consentWriter.mock.calls.length;
      for (let second = 1; second < 60; second += 1) {
        tick(1000);
      }
      // The backup check tried again about once a second and said nothing more.
      expect(tries()).toBeGreaterThan(20);
      expect([logged(), shown()]).toEqual([1, 1]);
      tick(1000);
      tick(1000);
      expect([logged(), shown()]).toEqual([2, 2]);
      p.answer.failWrites(false);
      tick(1000);
      tick(1000);
      expect(p.answer.stored().state).toBe('granted');
      p.answer.failWrites(true);
      c.telemetry.setConsent('denied');
      settle();
      expect([logged(), shown()]).toEqual([3, 3]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a start pass that throws', () => {
  it('leaves a client that still checks its source and flushes on page hide', () => {
    vi.useFakeTimers();
    try {
      const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
      const onFlush = vi.fn();
      const c = p.client({ connector: { onFlush } });
      const failure = new Error('start pass failure');
      shared.failStartPass = failure;
      expect(() => c.telemetry.start()).toThrow(failure);
      const reads = p.heldWhenRead.length;
      vi.advanceTimersByTime(1000);
      expect(p.heldWhenRead.length).toBeGreaterThan(reads);
      window.dispatchEvent(new Event('pagehide'));
      expect(onFlush).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a write that finds another tab\'s denial', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('discards a grant of this tab that waits behind it: the tab ends denied and passes nothing', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.resetIdentity();
    // The grant waits on the line behind the reset, whose write waits for its lock.
    c.telemetry.setConsent('granted');
    c.record('pending');
    // The reset was stored at its call; the other tab's write replaced it.
    expect(p.answer.writes.map((write) => write.state)).toEqual(['granted']);
    p.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
    settle();
    expect(p.answer.stored().state).toBe('denied');
    expect(p.answer.stored().revocation).toBe('r1');
    // Under the lock the reset no longer found its marker and stored it again, the same marker.
    expect(p.answer.writes.map((write) => write.state)).toEqual(['granted', 'denied']);
    expect(p.answer.writes[1].reset).toBe(p.answer.writes[0].reset);
    expect(c.onConsentChange.mock.calls.at(-1)).toEqual(['denied']);
    expect(recorded(c.onRecord)).toEqual([]);
    c.record('later');
    settle();
    expect(recorded(c.onRecord)).toEqual([]);
  });
});

describe('an own change asked before a denial this tab applied', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it.each([['the page-hide pass'], ['destroy']])(
    'a grant outstanding when %s applies another tab\'s denial stores nothing',
    (via) => {
      const p = page({ state: 'denied', revocation: 'r1', reset: 'x0' });
      const c = p.client();
      c.telemetry.start();
      c.telemetry.setConsent('granted');
      p.answer.store({ state: 'denied', revocation: 'r2', reset: 'x0' });
      if (via === 'destroy') {
        c.telemetry.destroy();
      } else {
        window.dispatchEvent(new Event('pagehide'));
      }
      settle();
      expect(p.consentWriter).not.toHaveBeenCalled();
      expect(p.answer.stored()).toEqual({ state: 'denied', revocation: 'r2', reset: 'x0' });
      expect(c.onConsentChange.mock.calls.at(-1)).toEqual(['denied']);
      c.record('later');
      settle();
      expect(recorded(c.onRecord)).toEqual([]);
    },
  );

  it('a grant whose write reads another tab\'s denial and regrant stores nothing; the tab applies the denial, then the state read', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const c = p.client();
    c.telemetry.start();
    c.telemetry.setConsent('granted');
    c.telemetry.setConsent('unknown');
    p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    settle();
    expect(p.consentWriter).not.toHaveBeenCalled();
    expect(p.answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x0' });
    expect(c.onConsentChange.mock.calls.slice(-2)).toEqual([['denied'], ['granted']]);
  });

  it('a change a handler asked for that supersedes the application\'s denial is announced', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const ref: { telemetry?: { setConsent: (state: TelemetryConsentState) => void } } = {};
    let asked = false;
    const c = p.client({
      connector: {
        onConsentChange: (state) => {
          if (state === 'denied' && !asked) {
            asked = true;
            ref.telemetry?.setConsent('granted');
          }
        },
      },
    });
    ref.telemetry = c.telemetry;
    c.telemetry.start();
    c.telemetry.setConsent('unknown');
    c.telemetry.setConsent('denied');
    settle();
    expect(p.answer.stored().state).toBe('granted');
    expect(p.answer.stored().revocation).not.toBe('r0');
    expect(p.posts()).toEqual([{ kind: 'consent' }, { kind: 'consent' }]);
  });
});

describe('a change a handler asks for while the tab applies a missed denial', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it.each([['a write'], ['a check']])('is kept and stored when %s found the denial', (path) => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    let armed = false;
    const states: TelemetryConsentState[] = [];
    const ref: { telemetry?: { setConsent: (state: TelemetryConsentState) => void } } = {};
    const c = p.client({
      connector: {
        onConsentChange: (state) => {
          states.push(state);
          if (state === 'denied' && armed) {
            armed = false;
            ref.telemetry?.setConsent('granted');
          }
        },
      },
    });
    ref.telemetry = c.telemetry;
    c.telemetry.start();
    if (path === 'a write') {
      c.telemetry.resetIdentity();
    }
    armed = true;
    p.answer.store({ state: 'denied', revocation: 'r9', reset: 'x0' });
    if (path === 'a check') {
      checkNow(p);
    }
    settle();
    checkNow(p);
    expect(states.slice(-2)).toEqual(['denied', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
    expect(p.answer.stored().revocation).toBe('r9');
  });
});
