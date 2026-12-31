// The consent check and the tab messages that run it: cpt-frontx-telemetry-algo-consent-source-check,
// cpt-frontx-telemetry-algo-consent-source-message-read, cpt-frontx-telemetry-dod-consent-source-other-tab,
// cpt-frontx-telemetry-dod-consent-source-markers, cpt-frontx-telemetry-dod-consent-source-reentry,
// cpt-frontx-telemetry-dod-consent-source-failing, cpt-frontx-telemetry-dod-consent-source-write (the waiting check
// and the unsaved change), cpt-frontx-telemetry-dod-tab-sync-no-echo, cpt-frontx-telemetry-dod-tab-sync-received-reset,
// cpt-frontx-telemetry-dod-tab-sync-forged, cpt-frontx-telemetry-dod-consent-gate-pause,
// cpt-frontx-telemetry-dod-consent-gate-scheduled-release and cpt-frontx-telemetry-dod-consent-gate-immediate-path.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConsentAnswer } from '../connectors/consentAnswer';
import type { ConsentChangeDeps } from '../connectors/consentGate';
import type { TelemetryConnector, TelemetryConsentState } from '../connectors/types';
import { createTelemetryWithBuildKind } from '../services/telemetry';
import type { TelemetryConfig, TelemetryConsentSnapshot, TelemetryPlugin, LogEvent } from '../utils/types';
import { channelStandIn } from './helpers/channelStandIn';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { currentMessageChannel } from './helpers/messageChannel';
import { settle } from './helpers/settle';
import { DEVICE_KEY, SESSION_KEY, storageStandIn } from './helpers/storageStandIn';
import { currentWebLocks } from './helpers/webLocks';

// Lets a test make the client's consent check throw, as a throw from the gate while it applies a read would.
const shared = vi.hoisted(() => ({ failCheck: false }));

vi.mock('../connectors/consentAnswer', async (importActual) => {
  const actual = await importActual<typeof import('../connectors/consentAnswer')>();
  return {
    ...actual,
    createConsentAnswer: (...args: Parameters<typeof actual.createConsentAnswer>) => {
      const answer = actual.createConsentAnswer(...args);
      const check = answer.check;
      answer.check = (options) => {
        if (shared.failCheck) {
          throw new Error('consent check failure');
        }
        return check(options);
      };
      return answer;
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

beforeEach(() => {
  shared.failCheck = false;
  for (const method of ['info', 'groupCollapsed', 'log', 'groupEnd', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {});
  }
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

type Snapshot = Partial<TelemetryConsentSnapshot>;

// One page: a stored answer, a storage stand-in and a channel stand-in that every client of a test shares.
function page(initial: Snapshot = {}) {
  const answer = sharedAnswer(initial);
  const storage = storageStandIn();
  vi.stubGlobal('localStorage', storage.storage);
  const channel = channelStandIn();
  vi.stubGlobal('BroadcastChannel', channel.BroadcastChannel);
  const records: string[] = [];

  const client = (
    tag: string,
    options: { config?: Partial<TelemetryConfig>; connector?: TelemetryConnector; source?: () => unknown } = {},
  ) => {
    let logEvent: LogEvent | undefined;
    const probe: TelemetryPlugin = {
      name: 'probe',
      setup: (context) => {
        logEvent = context.logEvent;
      },
    };
    const onRecord = vi.fn((record: { name: string }) => void records.push(`${tag}:${record.name}`));
    const onConsentChange = vi.fn((_state: TelemetryConsentState) => {});
    const onIdentityChange = vi.fn((_id: unknown) => {});
    const connector: TelemetryConnector = { onRecord, onConsentChange, onIdentityChange, ...options.connector };
    const source = vi.fn(options.source ?? answer.consentSource);
    const consentWriter = vi.fn(answer.consentWriter);
    const telemetry = createTelemetryWithBuildKind(
      {
        ...baseConfig,
        connectors: [connector],
        ...options.config,
        consent: consentOptions({ consentSource: source as never, consentWriter }, options.config?.consent),
      },
      'production',
    ).plugin(probe);
    built.push(telemetry);
    const record = (name = 'probe') => {
      const made = logEvent?.(name);
      return made && { session: made.context_session_id, device: made.context_device_id, user: made.context_user_id };
    };
    const states = () => onConsentChange.mock.calls.map(([state]) => state);
    const names = () => onRecord.mock.calls.map(([r]) => r.name).filter((name) => name !== 'session_start');
    return { telemetry, record, source, consentWriter, onRecord, onConsentChange, onIdentityChange, states, names };
  };

  const instance = (index: number) => channel.instances[index];
  // The messages the client behind `index` posted.
  const postsOf = (index: number) => channel.posts().filter((call) => call.instance === instance(index)).map((call) => call.value);
  const keys = () => [...storage.data.keys()].filter((key) => key === DEVICE_KEY || key === SESSION_KEY).sort();
  // The lock grants of the consent writes, then the tab messages, then whatever those messages released.
  const deliver = () => {
    settle();
    channel.deliverAll();
    settle();
  };
  return { answer, storage, channel, client, instance, postsOf, keys, deliver, records };
}

type Page = ReturnType<typeof page>;
type TestClient = ReturnType<Page['client']>;

const start = (p: Page, c: TestClient, state?: TelemetryConsentState) => {
  if (state) {
    p.answer.store({ ...p.answer.stored(), state });
  }
  c.telemetry.start();
  return c;
};

describe('a change in one tab takes effect in the others', () => {
  // cpt-frontx-telemetry-dod-consent-source-other-tab
  it('a grant: one source read on the message, the consent change, and nothing posted by the receiver', () => {
    const p = page();
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    a.telemetry.setConsent('granted');
    settle();
    b.source.mockClear();
    p.channel.deliverAll();
    expect(b.source).toHaveBeenCalledTimes(1);
    expect(b.states()).toEqual(['unknown', 'granted']);
    expect(p.postsOf(1)).toEqual([]);
  });

  it('a denial: the change to denied, the pending list emptied and both keys removed', () => {
    const p = page();
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    b.record('held');
    b.telemetry.setConsent('granted');
    settle();
    b.record('after-grant');
    expect(p.keys()).toEqual([DEVICE_KEY, SESSION_KEY]);
    // Held again: a denial in the first tab reaches the second while it holds a record under unknown.
    a.telemetry.setConsent('granted');
    p.deliver();
    a.telemetry.setConsent('unknown');
    p.deliver();
    b.record('held-again');
    expect(b.states().at(-1)).toBe('unknown');
    a.telemetry.setConsent('denied');
    settle();
    p.channel.deliverAll();
    expect(b.states().at(-1)).toBe('denied');
    expect(p.keys()).toEqual([]);
    a.telemetry.setConsent('granted');
    p.deliver();
    expect(b.names()).not.toContain('held-again');
  });

  it('with the second client denied and unsetCountsAsGranted on, a set to unknown reaches it as a grant', () => {
    const p = page({ state: 'denied', revocation: 'r1' });
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b', { config: { consent: { unsetCountsAsGranted: true } } }));
    expect(b.states()).toEqual(['denied']);
    a.telemetry.setConsent('unknown');
    p.deliver();
    expect(b.onConsentChange).toHaveBeenLastCalledWith('granted');
  });

  // cpt-frontx-telemetry-dod-tab-sync-forged
  it('a forged consent message and a forged reset message with the stored snapshot unchanged change nothing', () => {
    const p = page();
    const a = start(p, p.client('a', { config: { consent: { unsetCountsAsGranted: true } } }));
    const b = start(p, p.client('b'));
    a.telemetry.identify('u');
    b.telemetry.identify('u');
    p.deliver();
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    for (const message of [{ kind: 'reset' }, { kind: 'consent' }]) {
      const before = [a.record(), b.record()];
      for (const c of [a, b]) {
        c.source.mockClear();
        c.onConsentChange.mockClear();
        c.onIdentityChange.mockClear();
      }
      script.postMessage(message);
      p.deliver();
      for (const c of [a, b]) {
        expect(c.source).toHaveBeenCalledTimes(1);
        expect(c.onConsentChange).not.toHaveBeenCalled();
        expect(c.onIdentityChange).not.toHaveBeenCalled();
      }
      expect(b.record()).toEqual(before[1]);
      expect(a.record()?.user).toBe('u');
      expect(a.record()?.device).toBe(before[0]?.device);
    }
  });
});

describe('markers find a missed denial or reset', () => {
  // cpt-frontx-telemetry-dod-consent-source-markers
  it('a denial then a grant read as granted: the denial is passed first, the list emptied and the identity cleared', () => {
    const p = page();
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    b.telemetry.identify('u');
    b.record('held');
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    settle();
    p.channel.deliverAll();
    expect(b.states()).toEqual(['unknown', 'denied', 'granted']);
    settle();
    expect(b.names()).not.toContain('held');
    expect(b.onIdentityChange).not.toHaveBeenCalledWith('u');
  });

  it('a missed denial makes a new pair for the page and removes no stored key', () => {
    const p = page({ state: 'granted' });
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    b.record();
    const stored = p.keys();
    expect(stored).toEqual([DEVICE_KEY, SESSION_KEY]);
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    settle();
    // Once both of its writes are stored, the first tab settles and records its new pair with the
    // new revocation marker; the second tab's check then removes nothing of it.
    const written = p.keys();
    const removals = () => p.storage.calls.filter((call) => call.op === 'remove').length;
    const before = removals();
    p.channel.deliverAll();
    expect(b.states()).toEqual(['granted', 'denied', 'granted']);
    expect(removals()).toBe(before);
    expect(p.keys()).toEqual(written);
  });

  it('a missed reset: the next record carries no user and a new pair, and a second check applies nothing', () => {
    const p = page({ state: 'granted' });
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    a.telemetry.identify('u');
    b.telemetry.identify('u');
    const before = b.record();
    a.telemetry.resetIdentity();
    settle();
    b.onIdentityChange.mockClear();
    p.channel.deliverAll();
    const after = b.record();
    expect(after?.user).toBeUndefined();
    expect(after?.session).not.toBe(before?.session);
    expect(after?.device).not.toBe(before?.device);
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
    // The same marker read again applies nothing.
    a.telemetry.setConsent('granted');
    p.deliver();
    expect(b.onIdentityChange).toHaveBeenCalledTimes(1);
    expect(b.record()?.device).toBe(after?.device);
  });

  it('the baseline set at start replays nothing: no reset, no denial and one consent call', () => {
    const p = page({ state: 'granted', revocation: 'r-stored', reset: 'x-stored' });
    const resetCalls = vi.fn();
    const c = start(p, p.client('a', { connector: { onIdentityChange: resetCalls } }));
    settle();
    expect(c.states()).toEqual(['granted']);
    expect(resetCalls).not.toHaveBeenCalled();
  });

  it('resets that cross are applied once in each client', () => {
    const p = page({ state: 'granted' });
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    a.telemetry.identify('u');
    b.telemetry.identify('u');
    a.telemetry.resetIdentity();
    b.telemetry.resetIdentity();
    p.deliver();
    p.deliver();
    // Each tab applies the other's reset once: the tab that wrote last finds the first one inside its
    // own reset write and applies it after the lock, and the other finds the last one on its check.
    const cleared = (c: TestClient) => c.onIdentityChange.mock.calls.filter(([id]) => id === undefined).length;
    expect([cleared(a), cleared(b)]).toEqual([2, 2]);
    expect(p.answer.writes.filter((write) => write.reset !== '')).toHaveLength(2);
    p.channel.deliverAll();
    settle();
    expect([cleared(a), cleared(b)]).toEqual([2, 2]);
  });

  it('no marker string appears in a record, a connector argument or a posted message', () => {
    const p = page({ state: 'granted' });
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    a.telemetry.resetIdentity();
    a.telemetry.setConsent('denied');
    a.telemetry.setConsent('granted');
    p.deliver();
    b.record('seen');
    const stored = p.answer.stored();
    expect(stored.revocation).not.toBe('');
    expect(stored.reset).not.toBe('');
    const seen = JSON.stringify([
      a.onRecord.mock.calls,
      b.onRecord.mock.calls,
      a.onConsentChange.mock.calls,
      b.onConsentChange.mock.calls,
      a.onIdentityChange.mock.calls,
      b.onIdentityChange.mock.calls,
      p.channel.posts().map((call) => call.value),
    ]);
    expect(seen).not.toContain(stored.revocation);
    expect(seen).not.toContain(stored.reset);
  });
});

describe('calls the source makes while it runs, on a tab message', () => {
  // cpt-frontx-telemetry-dod-consent-source-reentry
  it('a consent call is applied first and the read after it: the client ends granted and posts nothing', () => {
    const p = page();
    const a = start(p, p.client('a'));
    let armed = false;
    const ref: { b?: TestClient } = {};
    ref.b = p.client('b', {
      source: () => {
        if (armed) {
          ref.b?.telemetry.setConsent('denied');
        }
        return p.answer.consentSource();
      },
    });
    const b = start(p, ref.b);
    armed = true;
    a.telemetry.setConsent('granted');
    settle();
    p.channel.deliverAll();
    expect(b.states()).toEqual(['unknown', 'denied', 'granted']);
    expect(p.postsOf(1)).toEqual([]);
  });
});

describe('a source that cannot be read, on a tab message', () => {
  // cpt-frontx-telemetry-dod-consent-source-failing
  it('after start a failed read pauses, and the first successful read ends the pause', () => {
    const p = page({ state: 'granted' });
    const b = start(p, p.client('b'));
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    p.answer.failReads('throw');
    script.postMessage({ kind: 'consent' });
    p.channel.deliverAll();
    expect(b.states()).toEqual(['granted', 'unknown']);
    p.answer.restoreReads();
    script.postMessage({ kind: 'reset' });
    p.channel.deliverAll();
    expect(b.states()).toEqual(['granted', 'unknown', 'granted']);
  });

  it('after start an incomplete snapshot pauses', () => {
    const p = page({ state: 'granted' });
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    a.telemetry.setConsent('denied');
    settle();
    p.answer.failReads({ state: 'granted', revocation: 'r' });
    p.channel.deliverAll();
    expect(b.states()).toEqual(['granted', 'unknown']);
  });

  it('after a paused start a later read with non-empty markers sets the baseline and replays nothing', () => {
    const p = page({ state: 'granted', revocation: 'r-1', reset: 'x-1' });
    const a = start(p, p.client('a'));
    p.answer.failReads('throw');
    const b = start(p, p.client('b'));
    expect(b.states()).toEqual(['unknown']);
    p.answer.restoreReads();
    a.telemetry.resetIdentity();
    settle();
    p.channel.deliverAll();
    settle();
    expect(b.states()).toEqual(['unknown', 'granted']);
    expect(b.onIdentityChange).not.toHaveBeenCalled();
  });

  // cpt-frontx-telemetry-dod-consent-gate-pause
  it('granted with a changed revocation marker gives denied before granted and empties the list', () => {
    const p = page({ state: 'unknown', revocation: 'r-1' });
    const b = start(p, p.client('b'));
    b.record('held');
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    p.answer.failReads('throw');
    script.postMessage({ kind: 'consent' });
    p.channel.deliverAll();
    p.answer.restoreReads();
    // Another tab denied and granted meanwhile: granted with a changed revocation marker.
    p.answer.store({ state: 'granted', revocation: 'r-2', reset: '' });
    script.postMessage({ kind: 'consent' });
    p.channel.deliverAll();
    settle();
    expect(b.states().slice(-2)).toEqual(['denied', 'granted']);
    expect(b.names()).not.toContain('held');
  });

  it('an identify during the pause reaches the connector when it ends under a grant', () => {
    const p = page({ state: 'granted', revocation: 'r-1' });
    const a = start(p, p.client('a'));
    p.answer.failReads('throw');
    const b = start(p, p.client('b'));
    b.telemetry.identify('u');
    expect(b.onIdentityChange).not.toHaveBeenCalled();
    p.answer.restoreReads();
    a.telemetry.resetIdentity();
    settle();
    p.channel.deliverAll();
    settle();
    expect(b.onIdentityChange).toHaveBeenCalledWith('u');
  });
});

describe('a check inside a connector handler that made a consent call', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  // The gate is busy with the record, so the handler's call and what the check applies both wait in
  // its queue. `act` runs in the handler of the record `h`, once.
  const inHandler = (p: Page, act: (c: TestClient) => void) => {
    const ref: { c?: TestClient; ran?: boolean } = {};
    const names: string[] = [];
    ref.c = p.client('a', {
      connector: {
        onRecord: (record) => {
          names.push(record.name);
          if (record.name === 'h' && ref.ran !== true) {
            ref.ran = true;
            act(ref.c as TestClient);
          }
        },
      },
    });
    const c = start(p, ref.c);
    return { c, received: () => names.filter((name) => name !== 'session_start') };
  };
  const pageshow = () => window.dispatchEvent(new Event('pageshow'));
  const base = { revocation: 'r0', reset: 'x0' };

  it.each([
    ['pageshow', pageshow],
    ['visibilitychange', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['pagehide', () => window.dispatchEvent(new Event('pagehide'))],
  ])('keeps a denial the handler made before a %s check: no grant and no record after it', (_name, check) => {
    const p = page({ state: 'granted', ...base });
    const { c, received } = inHandler(p, (client) => {
      client.telemetry.setConsent('denied');
      client.source.mockClear();
      check();
      expect(client.source).toHaveBeenCalledTimes(1);
    });
    c.record('h');
    c.record('after');
    settle();
    c.record('later');
    settle();
    expect(c.states()).toEqual(['granted', 'denied']);
    expect(received()).toEqual(['h']);
    expect(p.answer.stored().state).toBe('denied');
  });

  it('keeps a denial the handler made before it destroys the client', () => {
    const p = page({ state: 'granted', ...base });
    const { c, received } = inHandler(p, (client) => {
      client.telemetry.setConsent('denied');
      client.telemetry.destroy();
    });
    c.record('h');
    settle();
    expect(c.states()).toEqual(['granted', 'denied']);
    expect(received()).toEqual(['h']);
    expect(p.answer.stored().state).toBe('denied');
  });

  it('keeps the last of several calls the handler made', () => {
    const p = page({ state: 'granted', ...base });
    const { c } = inHandler(p, (client) => {
      client.telemetry.setConsent('unknown');
      client.telemetry.setConsent('denied');
      client.telemetry.setConsent('not a state' as never);
      client.telemetry.identify('u');
      pageshow();
    });
    c.record('h');
    settle();
    expect(c.states()).toEqual(['granted', 'unknown', 'denied']);
  });

  it('keeps an unknown the handler made', () => {
    const p = page({ state: 'granted', ...base });
    const { c } = inHandler(p, (client) => {
      client.telemetry.setConsent('unknown');
      pageshow();
    });
    c.record('h');
    settle();
    expect(c.states()).toEqual(['granted', 'unknown']);
    expect(p.answer.stored().state).toBe('unknown');
  });

  // A stored state of unknown passes records to a handler only through a consent change, so the
  // grant is made while the connector is told the state at a change to unknown.
  it('keeps a grant the handler made over a stored unknown', () => {
    const p = page({ state: 'granted', ...base });
    const ref: { c?: TestClient } = {};
    const told: TelemetryConsentState[] = [];
    ref.c = p.client('a', {
      connector: {
        onConsentChange: (state) => {
          told.push(state);
          if (state === 'unknown') {
            ref.c?.telemetry.setConsent('granted');
            // The page-hide pass reads at once, also while a write is outstanding.
            window.dispatchEvent(new Event('pagehide'));
          }
        },
      },
    });
    const c = start(p, ref.c);
    p.answer.store({ state: 'unknown', ...base });
    pageshow();
    expect(told).toEqual(['granted', 'unknown', 'granted']);
    settle();
    expect(told).toEqual(['granted', 'unknown', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
    c.record('after');
    settle();
    expect(c.names()).toContain('after');
  });

  it('applies another tab\'s denial over a grant the handler made, and its reset beside a denial', () => {
    const p = page({ state: 'granted', ...base });
    const granting = inHandler(p, (client) => {
      client.telemetry.setConsent('granted');
      p.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
      pageshow();
    });
    granting.c.record('h');
    granting.c.record('after');
    settle();
    expect(granting.c.states()).toEqual(['granted', 'denied']);
    expect(granting.received()).toEqual(['h']);
    expect(p.answer.stored()).toEqual({ state: 'denied', revocation: 'r1', reset: 'x0' });

    const q = page({ state: 'granted', ...base });
    const denying = inHandler(q, (client) => {
      client.telemetry.setConsent('denied');
      q.answer.store({ state: 'granted', revocation: 'r0', reset: 'x1' });
      pageshow();
    });
    denying.c.telemetry.identify('u');
    denying.c.record('h');
    settle();
    expect(denying.c.onIdentityChange.mock.calls).toEqual([['u'], [undefined]]);
    expect(denying.c.states()).toEqual(['granted', 'denied']);
    expect(denying.c.record()?.user).toBeUndefined();
    expect(q.answer.stored()).toMatchObject({ state: 'denied', reset: 'x1' });
  });

  it('applies the state read after a call the source makes while the check reads', () => {
    const p = page({ state: 'granted', ...base });
    let armed = false;
    const ref: { c?: TestClient } = {};
    ref.c = p.client('a', {
      source: () => {
        if (armed) {
          armed = false;
          ref.c?.telemetry.setConsent('denied');
        }
        return p.answer.consentSource();
      },
      connector: {
        onRecord: (record) => {
          if (record.name === 'h') {
            armed = true;
            pageshow();
          }
        },
      },
    });
    const c = start(p, ref.c);
    c.record('h');
    expect(c.states()).toEqual(['granted', 'denied', 'granted']);
  });

  // The unsaved grant replaced a denial that was never written; the check finds another tab's denial,
  // drops the grant and asks for the own denial in its place, which waits in the gate's queue.
  it('keeps the own denial the check asks for in place of a dropped grant', () => {
    const p = page({ state: 'granted', ...base });
    const { c, received } = inHandler(p, () => {
      p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
      pageshow();
    });
    p.answer.failWrites(true);
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('granted');
    settle();
    p.answer.failWrites(false);
    c.record('h');
    c.record('after');
    settle();
    expect(c.states()).toEqual(['granted', 'denied', 'granted', 'denied']);
    expect(received()).toEqual(['h']);
    expect(p.answer.stored().state).toBe('denied');
  });
});

// cpt-frontx-telemetry-algo-consent-source-check (inst-chk-apply-denial, inst-chk-note-queued),
// cpt-frontx-telemetry-algo-consent-gate-operation-queue (inst-q-discard-older): the read at start
// succeeds, and a grant or unknown waits in the gate's queue when a check learns another tab's denial.
describe("a consent call waiting in the gate's queue when a check learns another tab's denial", () => {
  const base = { revocation: 'r0', reset: 'x0' };
  const denial = { state: 'denied', revocation: 'r1', reset: 'x0' } as const;
  const pagehide = () => window.dispatchEvent(new Event('pagehide'));
  // `cleared` runs in the handler of each cleared identity, `denied` when the connector first hears denied.
  const client = (
    p: Page,
    handlers: { cleared: (telemetry: TestClient['telemetry'], call: number) => void; denied?: (telemetry: TestClient['telemetry']) => void },
  ) => {
    const heard: TelemetryConsentState[] = [];
    const ids: unknown[] = [];
    const ref: { c?: TestClient } = {};
    let calls = 0;
    let deniedRan = false;
    ref.c = p.client('a', {
      connector: {
        onConsentChange: (state) => {
          heard.push(state);
          if (state === 'denied' && !deniedRan) {
            deniedRan = true;
            handlers.denied?.((ref.c as TestClient).telemetry);
          }
        },
        onIdentityChange: (id) => {
          ids.push(id);
          if (id === undefined) {
            calls += 1;
            handlers.cleared((ref.c as TestClient).telemetry, calls);
          }
        },
      },
    });
    return { c: start(p, ref.c), heard, ids };
  };

  it.each([
    ['page-hide', pagehide],
    ['destroy', (telemetry: TestClient['telemetry']) => telemetry.destroy()],
  ])('the %s check after a first read of unknown: a waiting grant is never told', (_name, check) => {
    const p = page({ state: 'unknown', ...base });
    const { c, heard } = client(p, {
      cleared: (telemetry) => {
        telemetry.setConsent('granted');
        p.answer.store(denial);
        check(telemetry);
      },
    });
    expect(heard).toEqual(['unknown']);
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['unknown', 'denied']);
    expect(p.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    expect(p.answer.writes.map((write) => write.state)).not.toContain('granted');
  });

  it('a waiting unknown is never told, and a grant asked for on hearing the denial is kept', () => {
    const p = page({ state: 'granted', ...base });
    const { c, heard } = client(p, {
      cleared: (telemetry) => {
        telemetry.setConsent('unknown');
        p.answer.store(denial);
        pagehide();
      },
      denied: (telemetry) => telemetry.setConsent('granted'),
    });
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['granted', 'denied', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
  });

  it('an own denial waiting before the dropped grant stays in force over a grant read', () => {
    const p = page({ state: 'granted', ...base });
    const { c, heard } = client(p, {
      cleared: (telemetry) => {
        telemetry.setConsent('denied');
        telemetry.setConsent('granted');
        p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
        pagehide();
      },
    });
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['granted', 'denied']);
    expect(p.answer.stored().state).toBe('denied');
  });

  it('a grant past the queue limit is not told after a denial the kept reset made the tab learn', () => {
    const p = page({ state: 'unknown', ...base });
    const { c, heard } = client(p, {
      cleared: (telemetry, call) => {
        if (call > 1) {
          p.answer.store(denial);
          pagehide();
          return;
        }
        // The queue runs 100 calls; of the rest it keeps the last reset and the last consent change.
        for (let index = 0; index < 100; index += 1) {
          telemetry.identify('u');
        }
        telemetry.resetIdentity();
        telemetry.setConsent('granted');
      },
    });
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['unknown', 'denied']);
    expect(p.answer.stored().state).toBe('denied');
  });

  it('an identify past the queue limit, asked under the dropped grant, is not passed', () => {
    const p = page({ state: 'unknown', ...base });
    const { c, heard, ids } = client(p, {
      cleared: (telemetry, call) => {
        if (call > 1) {
          p.answer.store(denial);
          pagehide();
          return;
        }
        for (let index = 0; index < 100; index += 1) {
          telemetry.identify('u');
        }
        telemetry.resetIdentity();
        telemetry.setConsent('granted');
        telemetry.identify('v');
      },
    });
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['unknown', 'denied']);
    expect(ids).toEqual([undefined, undefined]);
  });

  // cpt-frontx-telemetry-algo-consent-source-store-at-call: the own denial is stored at its call, and
  // its write still waits for the lock when the check reads.
  it("an own denial stored at the call is not another tab's: a waiting grant is told and stored", () => {
    const p = page({ state: 'granted', ...base });
    const { c, heard } = client(p, {
      cleared: (telemetry) => {
        telemetry.setConsent('granted');
        pagehide();
      },
    });
    c.telemetry.setConsent('denied');
    expect(p.answer.stored().state).toBe('denied');
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['granted', 'denied', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
  });

  it.each(['denied', 'granted'] as const)(
    "another tab's denial read as %s over an own denial stored at the call drops a waiting grant",
    (state) => {
      const p = page({ state: 'granted', ...base });
      const { c, heard } = client(p, {
        cleared: (telemetry) => {
          telemetry.setConsent('granted');
          p.answer.store({ ...denial, state });
          pagehide();
        },
      });
      c.telemetry.setConsent('denied');
      c.telemetry.resetIdentity();
      settle();
      expect(heard).toEqual(['granted', 'denied']);
      // The other tab's answer is the later one, so it stands and the next check applies it.
      expect(p.answer.stored()).toMatchObject({ state, revocation: 'r1' });
      pagehide();
      expect(heard).toEqual(state === 'granted' ? ['granted', 'denied', 'granted'] : ['granted', 'denied']);
    },
  );

  // The unsaved grant carries the obligation of an own denial no store met. The check drops it and
  // the waiting unknown, and the own denial is written in their place.
  it('a waiting unknown is dropped beside an unsaved grant that owes an own denial, and that denial is stored', () => {
    const p = page({ state: 'granted', ...base });
    const { c, heard } = client(p, {
      cleared: (telemetry) => {
        telemetry.setConsent('unknown');
        p.answer.store({ ...denial, state: 'granted' });
        pagehide();
      },
    });
    p.answer.failWrites(true);
    c.telemetry.setConsent('denied');
    c.telemetry.setConsent('granted');
    settle();
    p.answer.failWrites(false);
    expect(heard).toEqual(['granted', 'denied', 'granted']);
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['granted', 'denied', 'granted', 'denied']);
    expect(p.answer.stored().state).toBe('denied');
    expect(p.answer.stored().revocation).not.toBe('r1');
  });

  // cpt-frontx-telemetry-algo-consent-gate-operation-queue (inst-q-limit-last-consent, inst-q-limit-denial):
  // past the queue's limit an own denial and a missed one both run, in order, as they do before it.
  const past = (telemetry: TestClient['telemetry']) => {
    for (let index = 0; index < 100; index += 1) {
      telemetry.identify('u');
    }
  };
  const deniedThenGranted = { state: 'granted', revocation: 'r1', reset: 'x0' } as const;
  it.each([
    [
      'asked by the handler of the kept reset',
      (p: Page, telemetry: TestClient['telemetry'], call: number) => {
        if (call === 1) {
          past(telemetry);
          telemetry.resetIdentity();
          return;
        }
        telemetry.setConsent('denied');
        p.answer.store(deniedThenGranted);
        pagehide();
      },
    ],
    [
      'among the dropped calls',
      (p: Page, telemetry: TestClient['telemetry'], call: number) => {
        if (call === 1) {
          past(telemetry);
          telemetry.setConsent('denied');
          p.answer.store(deniedThenGranted);
          pagehide();
        }
      },
    ],
    [
      'before the limit',
      (p: Page, telemetry: TestClient['telemetry'], call: number) => {
        if (call === 1) {
          telemetry.setConsent('denied');
          p.answer.store(deniedThenGranted);
          pagehide();
        }
      },
    ],
  ])('an own denial %s is stored although a check then finds another tab denied and granted', (_name, act) => {
    const p = page({ state: 'granted', ...base });
    const { c, heard } = client(p, { cleared: (telemetry, call) => act(p, telemetry, call) });
    c.telemetry.resetIdentity();
    settle();
    window.dispatchEvent(new Event('pageshow'));
    settle();
    expect(heard).toEqual(['granted', 'denied']);
    expect(p.answer.stored().state).toBe('denied');
  });

  // Past the queue's limit a denial asked for while the kept calls run is newer than all of them.
  it.each([
    ['past the limit', past],
    ['before the limit', () => undefined],
  ])('a denial asked for on hearing the kept reset decides over the older grant: %s', (_name, fill) => {
    const p = page({ state: 'granted', ...base });
    const afterReset = client(p, {
      cleared: (telemetry, call) => {
        if (call === 1) {
          fill(telemetry);
          telemetry.resetIdentity();
          telemetry.setConsent('granted');
        } else {
          telemetry.setConsent('denied');
        }
      },
    });
    afterReset.c.telemetry.resetIdentity();
    settle();
    expect(afterReset.heard.at(-1)).toBe('denied');
    expect(p.answer.stored().state).toBe('denied');
  });

  it.each([
    ['past the limit', past],
    ['before the limit', () => undefined],
  ])('a denial asked for again on hearing a denial decides over the grant between them: %s', (_name, fill) => {
    const q = page({ state: 'granted', ...base });
    const afterDenial = client(q, {
      cleared: (telemetry) => {
        fill(telemetry);
        telemetry.setConsent('denied');
        telemetry.setConsent('granted');
      },
      denied: (telemetry) => telemetry.setConsent('denied'),
    });
    afterDenial.c.telemetry.resetIdentity();
    settle();
    expect(afterDenial.heard.at(-1)).toBe('denied');
    expect(q.answer.stored().state).toBe('denied');
  });

  // A denial the tab knows already is no newer answer: read again, it does not drop the grant.
  it.each([
    ['past the limit', past],
    ['before the limit', () => undefined],
  ])('a check that reads a denial the tab knows keeps the grant asked for: %s', (_name, fill) => {
    const p = page({ state: 'denied', ...base });
    const stored = client(p, {
      cleared: (telemetry, call) => {
        if (call === 1) {
          fill(telemetry);
          telemetry.resetIdentity();
          telemetry.setConsent('granted');
        } else {
          pagehide();
        }
      },
    });
    stored.c.telemetry.resetIdentity();
    settle();
    expect(stored.heard).toEqual(['denied', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
  });

  it.each([
    ['past the limit', past],
    ['before the limit', () => undefined],
  ])('a denial read again on hearing it keeps the grant asked for after the tab learned it: %s', (_name, fill) => {
    const q = page({ state: 'granted', ...base });
    const learned = client(q, {
      cleared: (_telemetry, call) => {
        if (call === 1) {
          q.answer.store(denial);
        }
        pagehide();
      },
      denied: (telemetry) => {
        fill(telemetry);
        telemetry.resetIdentity();
        telemetry.setConsent('granted');
      },
    });
    learned.c.telemetry.resetIdentity();
    settle();
    expect(learned.heard).toEqual(['granted', 'denied', 'granted']);
    expect(q.answer.stored()).toMatchObject({ state: 'granted', revocation: 'r1' });
  });

  // inst-q-limit-denial: the check takes the reset marker as applied, so the reset has to run now.
  it.each([
    ['past the limit', past],
    ['before the limit', () => undefined],
  ])("another tab's reset found by a check the kept reset's handler runs is applied: %s", (_name, fill) => {
    const p = page({ state: 'granted', ...base });
    const cleared: unknown[] = [];
    let before: ReturnType<TestClient['record']>;
    const x = client(p, {
      cleared: (telemetry, call) => {
        cleared.push(call);
        if (call === 1) {
          fill(telemetry);
          telemetry.resetIdentity();
        } else if (call === 2) {
          before = x.c.record('between');
          p.answer.store({ ...p.answer.stored(), reset: 'x9' });
          pagehide();
        }
      },
    });
    x.c.telemetry.resetIdentity();
    expect(cleared).toEqual([1, 2, 3]);
    const after = x.c.record('after');
    expect(after?.device).toBeDefined();
    expect(after?.device).not.toBe(before?.device);
    expect(after?.session).not.toBe(before?.session);
    settle();
    expect(x.c.names()).toContain('after');
    expect(x.c.names()).not.toContain('between');
  });

  it("another tab's reset found past the limit beside an unknown asked for on hearing the kept grant is applied", () => {
    const p = page({ state: 'unknown', ...base });
    const cleared: unknown[] = [];
    const heard: TelemetryConsentState[] = [];
    const ref: { c?: TestClient } = {};
    ref.c = p.client('a', {
      connector: {
        onConsentChange: (state) => {
          heard.push(state);
          if (state === 'granted') {
            ref.c?.telemetry.setConsent('unknown');
            p.answer.store({ ...p.answer.stored(), reset: 'x9' });
            pagehide();
          }
        },
        onIdentityChange: (id) => {
          cleared.push(id);
          if (cleared.length === 1) {
            past((ref.c as TestClient).telemetry);
            ref.c?.telemetry.setConsent('granted');
          }
        },
      },
    });
    start(p, ref.c).telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['unknown', 'granted', 'unknown']);
    expect(cleared).toEqual([undefined, undefined]);
  });

  it('a grant and then a denial of another tab, each found by a check a handler asked for, are told in that order', () => {
    const p = page({ state: 'unknown', ...base });
    const { c, heard } = client(p, {
      cleared: (telemetry, call) => {
        if (call === 1) {
          past(telemetry);
          telemetry.resetIdentity();
          p.answer.store({ state: 'granted', ...base });
        } else {
          p.answer.store(denial);
        }
        pagehide();
      },
    });
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['unknown', 'granted', 'denied']);
  });

  // inst-chk-first-denied: the read at start failed, so the check the handler asks for makes the first
  // successful read. It runs after the handler, so the grant was asked for before the tab read the denial.
  it.each(['unknown', 'denied'] as const)(
    'a grant asked for in the handler that asks for the first successful read is dropped for its denial (%s set before start)',
    (before) => {
      const p = page({ state: 'granted', ...base });
      p.answer.failReads('throw');
      const heard: TelemetryConsentState[] = [];
      const ref: { c?: TestClient } = {};
      ref.c = p.client('a', {
        connector: {
          onConsentChange: (state) => void heard.push(state),
          onIdentityChange: () => {
            pagehide();
            ref.c?.telemetry.setConsent('granted');
          },
        },
      });
      if (before === 'denied') {
        ref.c.telemetry.setConsent('denied');
      }
      const c = start(p, ref.c);
      expect(heard).toEqual(['unknown']);
      p.answer.restoreReads();
      p.answer.store(denial);
      c.telemetry.resetIdentity();
      settle();
      expect(heard).toEqual(['unknown', 'denied']);
      expect(p.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    },
  );

  it('a first successful read that finds the own denial stored at its call keeps a waiting grant', () => {
    const p = page({ state: 'granted', ...base });
    p.answer.failReads('throw');
    const { c, heard } = client(p, {
      cleared: (telemetry) => {
        telemetry.setConsent('granted');
        pagehide();
      },
    });
    p.answer.restoreReads();
    c.telemetry.setConsent('denied');
    expect(p.answer.stored().state).toBe('denied');
    c.telemetry.resetIdentity();
    settle();
    expect(heard).toEqual(['unknown', 'denied', 'granted']);
    expect(p.answer.stored().state).toBe('granted');
  });
});

// cpt-frontx-telemetry-algo-consent-source-check (inst-chk-check-reset, inst-chk-apply-denial): one
// read finds another tab's reset and its denial. A connector handler that hears the cleared
// identity asks for a grant and identifies a user; the tab has learned the denial by then.
describe('a reset and a denial of another tab found by one read', () => {
  const both = { revocation: 'r1', reset: 'x1' };
  const answering = (
    answer: (telemetry: TestClient['telemetry']) => void = (telemetry) => {
      telemetry.setConsent('granted');
      telemetry.identify('v');
    },
  ) => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const told: string[] = [];
    const ref: { c?: TestClient; armed?: boolean } = {};
    ref.c = p.client('a', {
      connector: {
        onConsentChange: (state) => void told.push(state),
        onIdentityChange: (id) => {
          told.push(`id:${String(id)}`);
          if (id === undefined && ref.armed === true) {
            ref.armed = false;
            answer((ref.c as TestClient).telemetry);
          }
        },
      },
    });
    const c = start(p, ref.c);
    const arm = () => {
      told.length = 0;
      ref.armed = true;
    };
    return { p, c, told, arm };
  };
  const found = (path: string, state: 'denied' | 'granted' | 'reset only') => {
    const x = answering();
    settle();
    if (path === 'a write that stores' || path === 'a write whose writer fails') {
      x.c.telemetry.resetIdentity();
      x.p.answer.failWrites(path === 'a write whose writer fails');
    } else if (path === 'a refused write') {
      x.c.telemetry.setConsent('granted');
    }
    x.arm();
    x.p.answer.store(state === 'reset only' ? { state: 'granted', revocation: 'r0', reset: 'x1' } : { state, ...both });
    if (path === 'the consent check') {
      window.dispatchEvent(new Event('pageshow'));
    }
    settle();
    return x;
  };

  it.each(['the consent check', 'a write that stores', 'a write whose writer fails', 'a refused write'])(
    '%s: connectors hear denied after the cleared identity, with no grant and no user between',
    (path) => {
      const { p, told } = found(path, 'denied');
      expect(told).toEqual(['id:undefined', 'denied']);
      p.answer.failWrites(false);
      window.dispatchEvent(new Event('pageshow'));
      settle();
      expect(told).toEqual(['id:undefined', 'denied']);
      expect(p.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r1' });
    },
  );

  it('a grant the other tab stored after its denial follows the denial, and the user is not passed', () => {
    expect(found('the consent check', 'granted').told).toEqual(['id:undefined', 'denied', 'granted']);
  });

  it('an own denial the handler gives is stored at its call, over the grant the other tab stored', () => {
    const x = answering((telemetry) => telemetry.setConsent('denied'));
    x.arm();
    x.p.answer.store({ state: 'granted', ...both });
    window.dispatchEvent(new Event('pageshow'));
    // Before any lock is granted.
    expect(x.p.answer.stored()).toMatchObject({ state: 'denied', reset: 'x1' });
    const { revocation } = x.p.answer.stored();
    expect(['r0', 'r1']).not.toContain(revocation);
    settle();
    window.dispatchEvent(new Event('pageshow'));
    settle();
    expect(x.told).toEqual(['id:undefined', 'denied']);
    expect(x.p.answer.stored()).toEqual({ state: 'denied', revocation, reset: 'x1' });
  });

  it.each([
    ['with the denial no user is passed', 'denied', ['id:undefined', 'denied', 'id:undefined']],
    ['with the reset alone the second user is', 'reset only', ['id:undefined', 'id:undefined', 'id:w']],
  ] as const)('a second user the handler identifies counts as an own reset: %s', (_name, state, told) => {
    const x = answering((telemetry) => {
      telemetry.identify('v');
      telemetry.identify('w');
    });
    x.arm();
    x.p.answer.store(state === 'denied' ? { state, ...both } : { state: 'granted', revocation: 'r0', reset: 'x1' });
    window.dispatchEvent(new Event('pageshow'));
    settle();
    expect(x.told).toEqual(told);
    expect(['x0', 'x1']).not.toContain(x.p.answer.stored().reset);
  });

  it('an unsaved grant that owes an own denial is dropped with the grant of the handler, and that denial is stored', () => {
    const x = answering();
    x.p.answer.failWrites(true);
    x.c.telemetry.setConsent('denied');
    x.c.telemetry.setConsent('granted');
    settle();
    x.p.answer.failWrites(false);
    x.arm();
    x.p.answer.store({ state: 'granted', ...both });
    window.dispatchEvent(new Event('pageshow'));
    settle();
    expect(x.told).toEqual(['id:undefined', 'denied']);
    expect(x.p.answer.stored()).toMatchObject({ state: 'denied', reset: 'x1' });
  });

  it('found by a check a connector handler asked for: the same, once the operation that called it has ended', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const told: string[] = [];
    const ref: { c?: TestClient } = {};
    ref.c = p.client('a', {
      connector: {
        onRecord: (record) => {
          if (record.name === 'h') {
            p.answer.store({ state: 'denied', ...both });
            window.dispatchEvent(new Event('pagehide'));
          }
        },
        onConsentChange: (state) => void told.push(state),
        onIdentityChange: (id) => {
          told.push(`id:${String(id)}`);
          if (id === undefined) {
            ref.c?.telemetry.setConsent('granted');
            ref.c?.telemetry.identify('v');
          }
        },
      },
    });
    const c = start(p, ref.c);
    c.record('h');
    settle();
    expect(told).toEqual(['granted', 'id:undefined', 'denied']);
    expect(p.answer.stored()).toEqual({ state: 'denied', ...both });
  });

  it('control: with the reset alone the grant and the user the handler gives are kept', () => {
    expect(found('the consent check', 'reset only').told).toEqual(['id:undefined', 'id:v']);
  });
});

// cpt-frontx-telemetry-algo-consent-source-check (inst-chk-first-denied, inst-chk-apply-denial),
// cpt-frontx-telemetry-algo-consent-source-write (inst-wr-baseline-denied): a handler that hears another
// tab's denial grants and then runs a check. That check finds the denial learned already.
describe('a grant asked for on hearing a denial, with a check run right after it in the same handler', () => {
  const routes = [
    ['page-hide', () => window.dispatchEvent(new Event('pagehide'))],
    ['destroy', (telemetry: TestClient['telemetry']) => telemetry.destroy()],
  ] as const;
  const paths = ['a check, the first successful read', 'a write, the first successful read', 'a check', 'a refused write'] as const;
  it.each(paths.flatMap((path) => routes.map(([route, run]) => ({ path, route, run }))))(
    'is kept: denial found by $path, then a $route check',
    ({ path, run }) => {
      const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
      const first = path.endsWith('first successful read');
      if (first) {
        p.answer.failReads('throw');
      }
      const heard: TelemetryConsentState[] = [];
      const ref: { c?: TestClient; answered?: boolean } = {};
      ref.c = p.client('a', {
        connector: {
          onConsentChange: (state) => {
            heard.push(state);
            if (state === 'denied' && ref.answered !== true) {
              ref.answered = true;
              ref.c?.telemetry.setConsent('granted');
              run((ref.c as TestClient).telemetry);
            }
          },
        },
      });
      const c = start(p, ref.c);
      if (path === 'a refused write' || path.startsWith('a write')) {
        c.telemetry.setConsent('granted');
      }
      p.answer.restoreReads();
      p.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
      if (path.startsWith('a check')) {
        window.dispatchEvent(new Event('pageshow'));
      }
      settle();
      expect(heard).toEqual([first ? 'unknown' : 'granted', 'denied', 'granted']);
      expect(p.answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x0' });
    },
  );
});

describe('a grant asked for on hearing a denial, in a tab whose own denial was stored at its call', () => {
  // The own grant after that denial still waits for its lock and carries the denial's marker.
  it('is kept although the handler then runs a check, and is stored under the marker of the other tab', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const heard: TelemetryConsentState[] = [];
    const ref: { c?: TestClient; armed?: boolean } = {};
    ref.c = p.client('a', {
      connector: {
        onConsentChange: (state) => {
          heard.push(state);
          if (state === 'denied' && ref.armed === true) {
            ref.armed = false;
            ref.c?.telemetry.setConsent('granted');
            window.dispatchEvent(new Event('pagehide'));
          }
        },
      },
    });
    const c = start(p, ref.c);
    c.telemetry.setConsent('denied');
    expect(p.answer.stored().state).toBe('denied');
    c.telemetry.setConsent('granted');
    ref.armed = true;
    p.answer.store({ state: 'denied', revocation: 'r1', reset: 'x0' });
    window.dispatchEvent(new Event('pagehide'));
    settle();
    expect(heard).toEqual(['granted', 'denied', 'granted', 'denied', 'granted']);
    expect(p.answer.stored()).toEqual({ state: 'granted', revocation: 'r1', reset: 'x0' });
  });
});

describe('a handler that answers what was read from the stored answer with a consent call', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  const base = { revocation: 'r0', reset: 'x0' };
  const pageshow = () => window.dispatchEvent(new Event('pageshow'));
  // One granted client whose connector makes one call the first time it is told denied, or the first
  // time it is passed a cleared identity, and runs `onH` in the handler of the record `h`.
  const answering = (
    answer: (c: TestClient, p: Page) => void,
    options: { to?: 'denied' | 'cleared'; onH?: (p: Page) => void } = {},
  ) => {
    const p = page({ state: 'granted', ...base });
    const told: TelemetryConsentState[] = [];
    const ref: { c?: TestClient; answered?: boolean } = {};
    const once = () => {
      if (ref.answered !== true) {
        ref.answered = true;
        answer(ref.c as TestClient, p);
      }
    };
    ref.c = p.client('a', {
      connector: {
        onConsentChange: (state) => {
          told.push(state);
          if (state === 'denied' && options.to !== 'cleared') once();
        },
        onIdentityChange: (id) => {
          if (id === undefined && options.to === 'cleared') once();
        },
        onRecord: (record) => {
          if (record.name === 'h') options.onH?.(p);
        },
      },
    });
    return { p, c: start(p, ref.c), told };
  };
  const answers = [
    ['denied', ['granted', 'denied']],
    ['unknown', ['granted', 'denied', 'unknown']],
  ] as const;

  it.each(answers)('a reset write that finds a denial and a later grant keeps the %s asked for', (state, expected) => {
    const { p, c, told } = answering((client) => client.telemetry.setConsent(state));
    c.telemetry.resetIdentity();
    p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    settle();
    expect(told).toEqual(expected);
    expect(p.answer.stored().state).toBe(state);
  });

  it.each(answers)('a refused write that finds a denial and a later grant keeps the %s asked for', (state, expected) => {
    const { p, c, told } = answering((client) => client.telemetry.setConsent(state));
    c.telemetry.setConsent('granted');
    p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    settle();
    expect(told).toEqual(expected);
    expect(p.answer.stored().state).toBe(state);
  });

  it.each(answers)('a check that finds a denial and a later grant keeps the %s asked for', (state, expected) => {
    const { p, told } = answering((client) => client.telemetry.setConsent(state));
    p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    pageshow();
    settle();
    expect(told).toEqual(expected);
    expect(p.answer.stored().state).toBe(state);
  });

  it.each(answers)('such a check inside a connector handler keeps the %s asked for', (state, expected) => {
    const { p, c, told } = answering((client) => client.telemetry.setConsent(state), {
      onH: (q) => {
        q.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
        pageshow();
      },
    });
    c.record('h');
    settle();
    expect(told).toEqual(expected);
    expect(p.answer.stored().state).toBe(state);
  });

  it('a check that finds a reset keeps the unknown asked for while the reset is applied', () => {
    const { p, told } = answering((client) => client.telemetry.setConsent('unknown'), { to: 'cleared' });
    p.answer.store({ state: 'granted', revocation: 'r0', reset: 'x1' });
    pageshow();
    settle();
    expect(told).toEqual(['granted', 'unknown']);
    expect(p.answer.stored()).toEqual({ state: 'unknown', revocation: 'r0', reset: 'x1' });
  });

  it('another tab\'s denial stored after the call still wins', () => {
    const { p, c, told } = answering((client, q) => {
      client.telemetry.setConsent('unknown');
      q.answer.store({ state: 'denied', revocation: 'r2', reset: 'x0' });
    });
    c.telemetry.resetIdentity();
    p.answer.store({ state: 'granted', revocation: 'r1', reset: 'x0' });
    settle();
    pageshow();
    settle();
    expect(told).toEqual(['granted', 'denied', 'unknown', 'denied']);
    expect(p.answer.stored()).toMatchObject({ state: 'denied', revocation: 'r2' });
  });
});

describe('a write that is outstanding', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('a message waits for it, and the check runs once the write has finished', () => {
    const p = page({ state: 'granted' });
    const a = start(p, p.client('a'));
    const b = start(p, p.client('b'));
    a.telemetry.setConsent('denied');
    settle();
    b.telemetry.setConsent('granted');
    b.source.mockClear();
    p.channel.deliverAll();
    expect(b.source).not.toHaveBeenCalled();
    settle();
    // The write read once inside the lock; the waiting check read once after it.
    expect(b.source).toHaveBeenCalledTimes(2);
  });

  it('the unsaved change is written at the next successful check, ahead of a later write', () => {
    const p = page({ state: 'granted', revocation: 'r-1' });
    start(p, p.client('a'));
    const b = start(p, p.client('b'));
    p.answer.failWrites(true);
    b.telemetry.setConsent('unknown');
    settle();
    expect(p.answer.stored().state).toBe('granted');
    p.answer.failWrites(false);
    // A message makes the tab check with both markers unchanged: the unsaved unknown is kept and written again.
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    script.postMessage({ kind: 'consent' });
    p.deliver();
    expect(b.states().at(-1)).toBe('unknown');
    expect(p.answer.stored().state).toBe('unknown');
    b.telemetry.setConsent('granted');
    p.deliver();
    expect(p.answer.stored().state).toBe('granted');
  });

  it('writes the unsaved change again ahead of a write asked for later', () => {
    const p = page({ state: 'granted', revocation: 'r-1' });
    const b = start(p, p.client('b'));
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    p.answer.failWrites(true);
    b.telemetry.setConsent('unknown');
    settle();
    p.answer.failWrites(false);
    script.postMessage({ kind: 'consent' });
    const order: TelemetryConsentState[] = [];
    const writes = p.answer.writes;
    const before = writes.length;
    p.channel.deliverAll();
    // The check keeps the unsaved unknown and queues it, then a later own write follows it.
    b.telemetry.setConsent('granted');
    settle();
    order.push(...writes.slice(before).map((write) => write.state));
    expect(order).toEqual(['unknown', 'granted']);
  });
});

describe('an own unknown not stored yet when another tab\'s reset is found', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  // Tab b's writer fails, so its own change stays unsaved while tab a resets.
  const unsavedInB = (initial: Snapshot, own: TelemetryConsentState, consent: { unsetCountsAsGranted?: boolean } = {}) => {
    const p = page({ revocation: 'r0', reset: 'x0', ...initial });
    const a = start(p, p.client('a', { config: { consent } }));
    const b = start(p, p.client('b', { config: { consent } }));
    const store = b.consentWriter.getMockImplementation() ?? p.answer.consentWriter;
    b.consentWriter.mockImplementation(() => {
      throw new Error('storage full');
    });
    b.telemetry.setConsent(own);
    settle();
    a.telemetry.resetIdentity();
    p.deliver();
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
    return { p, b, restoreWriter: () => void b.consentWriter.mockImplementation(store) };
  };
  const check = () => {
    window.dispatchEvent(new Event('pageshow'));
    settle();
  };

  it('stays in effect: no grant and no record until the user grants, and the unknown is stored once the writer works', () => {
    const { p, b, restoreWriter } = unsavedInB({ state: 'granted' }, 'unknown');
    b.record('held');
    check();
    settle();
    expect(b.states()).toEqual(['granted', 'unknown']);
    expect(b.names()).toEqual([]);
    restoreWriter();
    check();
    check();
    expect(p.answer.stored()).toMatchObject({ state: 'unknown', revocation: 'r0' });
    expect(b.states()).toEqual(['granted', 'unknown']);
    b.telemetry.setConsent('granted');
    settle();
    expect(b.names()).toEqual(['held']);
  });

  it('with unsetCountsAsGranted on over a stored denied, the unknown keeps counting as granted', () => {
    const { p, b, restoreWriter } = unsavedInB({ state: 'denied' }, 'unknown', { unsetCountsAsGranted: true });
    check();
    expect(b.states()).toEqual(['denied', 'granted']);
    b.record('made-under-unknown');
    settle();
    expect(b.names()).toEqual(['made-under-unknown']);
    restoreWriter();
    check();
    check();
    expect(p.answer.stored()).toMatchObject({ state: 'unknown', revocation: 'r0' });
    expect(b.states()).toEqual(['denied', 'granted']);
  });

  it('an own grant is not kept that way: the state read is applied', () => {
    const { b } = unsavedInB({ state: 'unknown' }, 'granted');
    expect(b.states()).toEqual(['unknown', 'granted', 'unknown']);
  });

  it('a page hide that finds the reset while the write of the unknown waits for its lock leaves the unknown in effect', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const b = start(p, p.client('b'));
    b.telemetry.setConsent('unknown');
    p.answer.store({ state: 'granted', revocation: 'r0', reset: 'x1' });
    window.dispatchEvent(new Event('pagehide'));
    expect(b.onIdentityChange.mock.calls).toEqual([[undefined]]);
    expect(b.states()).toEqual(['granted', 'unknown']);
    settle();
    expect(p.answer.stored()).toEqual({ state: 'unknown', revocation: 'r0', reset: 'x1' });
    expect(b.states()).toEqual(['granted', 'unknown']);
  });

  it('a pause that ends at the read of the reset ends in the unknown set during it', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const b = start(p, p.client('b'));
    p.answer.failReads('throw');
    check();
    b.telemetry.setConsent('unknown');
    settle();
    p.answer.restoreReads();
    p.answer.store({ state: 'granted', revocation: 'r0', reset: 'x1' });
    check();
    expect(b.states()).toEqual(['granted', 'unknown']);
    expect(p.keys()).toEqual([]);
    check();
    expect(p.answer.stored()).toEqual({ state: 'unknown', revocation: 'r0', reset: 'x1' });
    expect(b.states()).toEqual(['granted', 'unknown']);
  });
});

describe('a reset write of this tab does not hide another tab\'s state', () => {
  // cpt-frontx-telemetry-dod-consent-source-write
  it('the page-hide pass applies the state read while a reset write is outstanding', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const b = start(p, p.client('b'));
    b.telemetry.resetIdentity();
    // The reset write waits for its lock, so this record waits behind it.
    b.record('held');
    p.answer.store({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    window.dispatchEvent(new Event('pagehide'));
    expect(b.names()).toEqual([]);
    expect(b.states().at(-1)).toBe('unknown');
  });

  it('a check applies the state read while a reset is unsaved, and writes the reset again', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const b = start(p, p.client('b'));
    p.answer.failWrites(true);
    b.telemetry.resetIdentity();
    settle();
    expect(p.answer.stored().reset).toBe('x0');
    p.answer.failWrites(false);
    p.answer.store({ state: 'unknown', revocation: 'r0', reset: 'x0' });
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    script.postMessage({ kind: 'consent' });
    p.deliver();
    expect(b.states().at(-1)).toBe('unknown');
    expect(p.answer.stored().state).toBe('unknown');
    expect(p.answer.stored().reset).not.toBe('x0');
    b.record('later');
    settle();
    expect(b.names()).toEqual([]);
  });
});

describe('a consent check that throws counts as a failed read', () => {
  it('the release portion passes nothing', () => {
    const p = page({ state: 'granted' });
    const b = start(p, p.client('b'));
    b.telemetry.setConsent('granted');
    b.record('pending');
    currentWebLocks()?.grantAll();
    expect(currentMessageChannel()?.pending()).toBe(1);
    shared.failCheck = true;
    currentMessageChannel()?.deliverAll();
    expect(b.names()).toEqual([]);
  });

  it('the page-hide pass passes nothing and the flush still follows', () => {
    const p = page({ state: 'granted' });
    const onFlush = vi.fn();
    const b = start(p, p.client('b', { connector: { onFlush } }));
    b.telemetry.setConsent('granted');
    b.record('pending');
    shared.failCheck = true;
    window.dispatchEvent(new Event('pagehide'));
    expect(b.names()).toEqual([]);
    expect(onFlush).toHaveBeenCalledTimes(1);
  });

  it('the pass inside destroy passes nothing', () => {
    const p = page({ state: 'granted' });
    const b = start(p, p.client('b'));
    b.telemetry.setConsent('granted');
    b.record('pending');
    shared.failCheck = true;
    b.telemetry.destroy();
    expect(b.names()).toEqual([]);
  });
});

describe('the stale check before a record on the immediate path', () => {
  // Moves the page's monotonic clock past the one-second rule without running any timer.
  const later = () => {
    const now = performance.now();
    vi.spyOn(performance, 'now').mockReturnValue(now + 5000);
  };

  it('a check that throws keeps the record off the immediate path; it waits for a check that succeeds', () => {
    const p = page({ state: 'granted' });
    const b = start(p, p.client('b'));
    later();
    shared.failCheck = true;
    b.record('after-throw');
    expect(b.names()).toEqual([]);
    currentMessageChannel()?.deliverAll();
    expect(b.names()).toEqual([]);
    shared.failCheck = false;
    currentMessageChannel()?.deliverAll();
    const script = new p.channel.BroadcastChannel('telemetry_tab_sync');
    script.postMessage({ kind: 'consent' });
    p.deliver();
    expect(b.names()).toEqual(['after-throw']);
  });

  it('a check whose read fails drops the record by the pause rule', () => {
    const p = page({ state: 'granted' });
    const b = start(p, p.client('b'));
    later();
    p.answer.failReads('throw');
    b.record('after-failed-read');
    currentMessageChannel()?.deliverAll();
    expect(b.names()).toEqual([]);
    expect(b.states().at(-1)).toBe('unknown');
  });
});

describe('a release after a check before a portion that threw', () => {
  it('the next successful check schedules it, and the pending records are released', () => {
    vi.useFakeTimers();
    try {
      const p = page({ state: 'granted' });
      const b = start(p, p.client('b'));
      b.telemetry.setConsent('granted');
      b.record('pending');
      currentWebLocks()?.grantAll();
      shared.failCheck = true;
      currentMessageChannel()?.deliverAll();
      expect(b.names()).toEqual([]);
      shared.failCheck = false;
      vi.advanceTimersByTime(1000);
      currentMessageChannel()?.deliverAll();
      expect(b.names()).toEqual(['pending']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a superseded denial that is still running', () => {
  it('does not count as a live denial: after a pause ends, connectors are told granted again', () => {
    const p = page({ state: 'granted', revocation: 'r0', reset: 'x0' });
    const b = start(p, p.client('b'));
    b.telemetry.setConsent('denied');
    b.telemetry.setConsent('granted');
    p.answer.failReads('throw');
    window.dispatchEvent(new Event('pagehide'));
    expect(b.states().at(-1)).toBe('unknown');
    p.answer.restoreReads();
    p.answer.store({ ...p.answer.stored(), reset: 'x1' });
    window.dispatchEvent(new Event('pagehide'));
    expect(b.states().at(-1)).toBe('granted');
  });
});

describe('no change a check applies is announced', () => {
  // cpt-frontx-telemetry-dod-tab-sync-no-echo
  it('three clients and one reset message: one reset message in total, nothing from the receivers', () => {
    const p = page({ state: 'granted' });
    const clients = ['a', 'b', 'c'].map((tag) => start(p, p.client(tag)));
    p.deliver();
    const before = p.channel.posts().length;
    clients[0].telemetry.resetIdentity();
    p.deliver();
    expect(p.channel.posts().slice(before).map((call) => call.value)).toEqual([{ kind: 'reset' }]);
    expect(p.postsOf(1)).toEqual([]);
    expect(p.postsOf(2)).toEqual([]);
    expect(clients[1].consentWriter).not.toHaveBeenCalled();
    expect(clients[2].consentWriter).not.toHaveBeenCalled();
  });

  it('a reset and a denial a handler asks for while the reset is applied are stored and not announced', () => {
    const p = page({ state: 'granted' });
    const a = start(p, p.client('a'));
    let cleared = 0;
    const ref: { b?: TestClient } = {};
    ref.b = p.client('b', {
      connector: {
        onIdentityChange: (id) => {
          if (id === undefined && (cleared += 1) === 1) {
            ref.b?.telemetry.resetIdentity();
            ref.b?.telemetry.setConsent('denied');
          }
        },
      },
    });
    const b = start(p, ref.b);
    p.deliver();
    const before = p.channel.posts().length;
    a.telemetry.resetIdentity();
    p.deliver();
    expect(p.channel.posts().slice(before).map((call) => call.value)).toEqual([{ kind: 'reset' }]);
    expect(b.states().at(-1)).toBe('denied');
    expect(p.answer.stored().state).toBe('denied');
  });
});

describe('the release reads before each portion', () => {
  // cpt-frontx-telemetry-dod-consent-gate-scheduled-release
  it('one source read before each portion', () => {
    const p = page();
    start(p, p.client('a'));
    const b = start(p, p.client('b'));
    for (let index = 0; index < 150; index += 1) {
      b.record(`r${index}`);
    }
    b.telemetry.setConsent('granted');
    // The write of the grant finishes and schedules the release; each portion reads the source once first.
    currentWebLocks()?.grantAll();
    b.source.mockClear();
    const queue = currentMessageChannel();
    let portions = 0;
    while (queue !== undefined && queue.pending() > 0) {
      queue.deliverNext();
      portions += 1;
      expect(b.source).toHaveBeenCalledTimes(portions);
    }
    expect(portions).toBe(2);
    expect(b.names()).toHaveLength(150);
  });

  it('a revocation marker another tab stored between two portions makes the second portion find the denial', () => {
    const p = page({ state: 'granted' });
    const b = p.client('b', { config: { consent: { holdWhileUnknown: true } } });
    p.answer.store({ state: 'unknown', revocation: '', reset: '' });
    start(p, b);
    for (let index = 0; index < 150; index += 1) {
      b.record(`r${index}`);
    }
    b.telemetry.setConsent('granted');
    // Grants the write's lock, then delivers only the first portion.
    currentWebLocks()?.grantAll();
    currentMessageChannel()?.deliverNext();
    const afterFirst = b.names().length;
    expect(afterFirst).toBeGreaterThan(0);
    expect(afterFirst).toBeLessThan(150);
    p.answer.store({ state: 'denied', revocation: 'another-tab-denial', reset: p.answer.stored().reset });
    settle();
    expect(b.names().length).toBe(afterFirst);
    expect(b.states().at(-1)).toBe('denied');
  });
});

describe('a record while a write is outstanding', () => {
  // cpt-frontx-telemetry-dod-consent-gate-immediate-path
  it('arrives after the write and a check', () => {
    const p = page({ state: 'granted' });
    const b = start(p, p.client('b'));
    b.telemetry.setConsent('granted');
    b.record('behind');
    expect(b.names()).toEqual([]);
    b.source.mockClear();
    settle();
    expect(b.names()).toEqual(['behind']);
    expect(b.source.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

describe('the consent check on the module', () => {
  type GateStandIn = Parameters<typeof createConsentAnswer>[0]['gate'];
  const harness = (
    options: {
      destroyed?: boolean;
      locked?: boolean;
      closed?: boolean;
      paused?: boolean;
      effective?: TelemetryConsentState;
      store?: { markers: (...args: unknown[]) => void; settle: (...args: unknown[]) => void };
    } = {},
  ) => {
    let snapshot: unknown = { state: 'granted', revocation: 'r0', reset: 'x0' };
    const state = { destroyed: options.destroyed ?? false, paused: options.paused ?? false };
    const setConsent = vi.fn((_state: TelemetryConsentState, _deps: ConsentChangeDeps, _origin?: string) => {});
    const gate = {
      takeSourceState: vi.fn(),
      lock: vi.fn(),
      pause: vi.fn(() => {
        state.paused = true;
      }),
      endPause: vi.fn(() => {
        state.paused = false;
      }),
      isPaused: () => state.paused,
      isClosing: () => false,
      effectiveState: () => options.effective ?? 'granted',
      setConsent,
      queuedOwnConsent: () => undefined,
      discardQueued: () => undefined,
      asOperation: (steps: () => void) => steps(),
      defer: () => false,
      settleHeldIdentity: vi.fn(),
      requestRelease: vi.fn(),
      accessor: {
        lockCause: () => (options.locked ? ('no-source' as const) : undefined),
        closed: () => options.closed ?? false,
        releaseState: () => 'idle' as const,
      },
    } as unknown as GateStandIn;
    const source = vi.fn(() => snapshot as TelemetryConsentSnapshot);
    const writer = vi.fn((next: TelemetryConsentSnapshot) => {
      snapshot = next;
    });
    const resetFound = vi.fn();
    const answer = createConsentAnswer({
      source,
      writer,
      logger: { logError: vi.fn() },
      inspector: { notice: vi.fn() },
      announce: vi.fn(),
      gate,
      gateDeps: () => ({}) as ConsentChangeDeps,
      resetFound,
      identifierStore: options.store,
      isDestroyed: () => state.destroyed,
    });
    return {
      answer,
      gate,
      setConsent,
      source,
      resetFound,
      state,
      set: (next: unknown) => {
        snapshot = next;
      },
    };
  };

  // The store's markers and its pair move together: the marker of a found reset or denial is handed
  // to the store only once the gate has applied it, so a gate call that throws moves neither.
  it('hands the store a found marker only after the gate applied the reset or the denial', () => {
    const store = { markers: vi.fn(), settle: vi.fn() };
    const h = harness({ store });
    h.answer.readAtStart();
    store.markers.mockClear();
    h.resetFound.mockImplementation(() => {
      throw new Error('gate failure');
    });
    h.set({ state: 'granted', revocation: 'r0', reset: 'x1' });
    expect(() => h.answer.check()).toThrow('gate failure');
    expect(store.markers).not.toHaveBeenCalled();

    const denied = harness({ store });
    denied.answer.readAtStart();
    store.markers.mockClear();
    denied.setConsent.mockImplementation((_state, _deps, origin) => {
      if (origin === 'missed-denial') {
        throw new Error('gate failure');
      }
    });
    denied.set({ state: 'granted', revocation: 'r1', reset: 'x0' });
    expect(() => denied.answer.check()).toThrow('gate failure');
    expect(store.markers).not.toHaveBeenCalled();

    const applied = harness({ store });
    applied.answer.readAtStart();
    store.markers.mockClear();
    const order: string[] = [];
    applied.resetFound.mockImplementation(() => void order.push('reset'));
    store.markers.mockImplementation((given: unknown) => void order.push(`markers ${JSON.stringify(given)}`));
    applied.set({ state: 'granted', revocation: 'r0', reset: 'x1' });
    applied.answer.check();
    expect(order.slice(0, 2)).toEqual(['reset', 'markers {"reset":"x1"}']);
  });

  it('does nothing in a locked or closed gate, or in a destroyed client', () => {
    for (const options of [{ locked: true }, { closed: true }, { destroyed: true }]) {
      const h = harness(options);
      h.answer.check();
      expect(h.source).not.toHaveBeenCalled();
    }
  });

  it('the option for the check destroy runs reads although the client is destroyed, and applies what it reads', () => {
    const h = harness({ destroyed: true });
    h.answer.check({ duringDestroy: true });
    expect(h.source).toHaveBeenCalledTimes(1);
    expect(h.setConsent).toHaveBeenCalledTimes(1);
  });

  it('waits for an outstanding write, runs after it, and the no-wait option reads at once', () => {
    const h = harness();
    h.answer.readAtStart();
    h.source.mockClear();
    h.answer.requestWrite({ kind: 'consent', state: 'granted', askedByHandler: false });
    h.answer.check();
    expect(h.source).not.toHaveBeenCalled();
    currentWebLocks()?.grantAll();
    // The write read inside the lock, and the check that waited for it ran once after it.
    expect(h.source).toHaveBeenCalledTimes(2);
  });

  it('the option not to wait reads at once although a write is outstanding', () => {
    const h = harness();
    h.answer.readAtStart();
    h.source.mockClear();
    h.answer.requestWrite({ kind: 'consent', state: 'granted', askedByHandler: false });
    h.answer.check({ waitForWrite: false });
    expect(h.source).toHaveBeenCalledTimes(1);
  });

  it('a failed or incomplete read pauses and changes nothing else', () => {
    for (const bad of ['throw', { state: 'granted' }, undefined]) {
      const h = harness();
      h.answer.readAtStart();
      h.set(bad);
      if (bad === 'throw') {
        h.source.mockImplementation(() => {
          throw new Error('unreadable');
        });
      }
      h.answer.check();
      expect(h.gate.pause).toHaveBeenCalledTimes(1);
      expect(h.setConsent).not.toHaveBeenCalled();
      expect(h.resetFound).not.toHaveBeenCalled();
    }
  });

  it('applies a missed reset once, and a second check with the same marker applies nothing', () => {
    const h = harness();
    h.answer.readAtStart();
    h.set({ state: 'granted', revocation: 'r0', reset: 'x1' });
    h.answer.check();
    h.answer.check();
    expect(h.resetFound).toHaveBeenCalledTimes(1);
    expect(h.answer.appliedMarkers()).toEqual({ revocation: 'r0', reset: 'x1' });
  });

  it('applies a missed denial before the state read, only while the effective state is not denied', () => {
    const h = harness();
    h.answer.readAtStart();
    h.set({ state: 'granted', revocation: 'r1', reset: 'x0' });
    h.answer.check();
    expect(h.setConsent.mock.calls.map((call) => [call[0], call[2]])).toEqual([
      ['denied', 'missed-denial'],
      ['granted', 'source'],
    ]);
    const denied = harness({ effective: 'denied' });
    denied.answer.readAtStart();
    denied.set({ state: 'denied', revocation: 'r1', reset: 'x0' });
    denied.answer.check();
    expect(denied.setConsent.mock.calls.map((call) => [call[0], call[2]])).toEqual([['denied', 'source']]);
  });

  it('the first read without a baseline takes its markers and replays nothing', () => {
    const h = harness();
    h.set({ state: 'granted', revocation: 'r-old', reset: 'x-old' });
    h.answer.check();
    expect(h.resetFound).not.toHaveBeenCalled();
    expect(h.setConsent.mock.calls.map((call) => [call[0], call[2]])).toEqual([['granted', 'source']]);
    expect(h.answer.appliedMarkers()).toEqual({ revocation: 'r-old', reset: 'x-old' });
  });

  it('ends a pause at the first successful read and handles the identity kept during it', () => {
    const h = harness({ paused: true });
    h.answer.check();
    // The markers read go with the answer, so a store that has not started takes them first.
    expect(h.gate.endPause).toHaveBeenCalledWith('granted', { answer: 'granted', markers: { revocation: 'r0', reset: 'x0' } });
    expect(h.gate.settleHeldIdentity).toHaveBeenCalledTimes(1);
  });

  // The denied state read is this tab's own, stored at the call, and the later grant replaces it. The
  // other tab's reset changes a marker, so the check does not keep the grant as an unsaved change.
  it("ends a pause with this tab's later grant, not with its own denial stored at the call that was read", () => {
    const h = harness();
    h.answer.readAtStart();
    h.answer.requestWrite({ kind: 'consent', state: 'denied', askedByHandler: false });
    h.answer.requestWrite({ kind: 'consent', state: 'granted', askedByHandler: false });
    h.set({ ...h.source(), reset: 'x1' });
    expect(h.source()).toMatchObject({ state: 'denied', reset: 'x1' });
    h.state.paused = true;
    h.answer.check({ waitForWrite: false });
    expect(h.gate.endPause).toHaveBeenCalledWith('granted', { answer: 'denied', markers: { revocation: 'r0', reset: 'x1' } });
  });

  it('ends a pause with an unsaved own unknown in force when only the reset marker changed', () => {
    const h = harness();
    h.answer.readAtStart();
    h.source.mockImplementationOnce(() => {
      throw new Error('unreadable');
    });
    h.answer.requestWrite({ kind: 'consent', state: 'unknown', askedByHandler: false });
    settle();
    expect(h.answer.unsavedChanges()).toHaveLength(1);
    h.state.paused = true;
    h.set({ state: 'granted', revocation: 'r0', reset: 'x1' });
    h.answer.check();
    expect(h.gate.endPause).toHaveBeenCalledWith('unknown', { answer: 'granted', markers: { revocation: 'r0', reset: 'x1' } });
  });

  it('notes the time of the check, a failed read included', () => {
    const h = harness();
    expect(h.answer.lastCheckTime()).toBeUndefined();
    h.source.mockImplementation(() => {
      throw new Error('unreadable');
    });
    h.answer.check();
    expect(h.answer.lastCheckTime()).toBeTypeOf('number');
  });
});
