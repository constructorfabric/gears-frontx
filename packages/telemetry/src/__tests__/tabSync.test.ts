// Verifies the tab sync module with a client stand-in: cpt-frontx-telemetry-algo-tab-sync-open,
// cpt-frontx-telemetry-algo-tab-sync-announce, cpt-frontx-telemetry-algo-tab-sync-post-pending,
// cpt-frontx-telemetry-algo-tab-sync-receive, cpt-frontx-telemetry-algo-tab-sync-check-message,
// cpt-frontx-telemetry-algo-tab-sync-apply, cpt-frontx-telemetry-algo-tab-sync-close and
// cpt-frontx-telemetry-state-tab-sync-channel
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConsentGate, type IdentityDeps } from '../connectors/consentGate';
import { createTabSync, tabMessageKind } from '../sync/tabSync';
import { channelStandIn } from './helpers/channelStandIn';

afterEach(() => {
  vi.unstubAllGlobals();
});

// Tab sync on a channel stand-in, with spies in place of the client.
function harness(options: { storagePrefix?: string; install?: boolean } = {}) {
  const stand = channelStandIn();
  if (options.install !== false) {
    vi.stubGlobal('BroadcastChannel', stand.BroadcastChannel);
  }
  const client = {
    destroyed: false,
    applyReceivedReset: vi.fn(),
    consentChangedElsewhere: vi.fn(),
  };
  const logError = vi.fn();
  const notice = vi.fn();
  const sync = createTabSync({
    storagePrefix: options.storagePrefix,
    logger: { logError },
    inspector: { notice },
    isDestroyed: () => client.destroyed,
    applyReceivedReset: () => client.applyReceivedReset(),
    consentChangedElsewhere: () => client.consentChangedElsewhere(),
  });
  // The listener the stand-in captured, as a browser would call it.
  const listener = (data: unknown) => stand.fire(stand.instances[0], 'message', data);
  const posted = () => stand.posts().map((call) => call.value);
  return { stand, client, logError, notice, sync, listener, posted };
}

function opened(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options);
  h.sync.open();
  h.sync.postPending(false);
  return h;
}

describe('the message check', () => {
  it('takes an object whose kind is consent or reset, and nothing else', () => {
    expect(tabMessageKind({ kind: 'consent' })).toBe('consent');
    expect(tabMessageKind({ kind: 'reset', other: 1 })).toBe('reset');
    for (const value of [null, undefined, 1, 'reset', ['reset'], {}, { kind: 'other' }, { kind: 1 }]) {
      expect(tabMessageKind(value)).toBeUndefined();
    }
  });
});

describe('the channel at start', () => {
  it('constructs nothing until it is opened', () => {
    const h = harness();
    h.sync.announce('consent');
    expect(h.stand.calls).toEqual([]);
    expect(h.sync.internals()).toMatchObject({ state: 'not-started', pending: ['consent'] });
  });

  it('names the channel with the shipped key builder', () => {
    expect(opened().stand.instances[0].name).toBe('telemetry_tab_sync');
    expect(opened({ storagePrefix: 'shop' }).stand.instances[0].name).toBe('telemetry_shop_tab_sync');
  });

  it('listens for message events only', () => {
    const h = opened();
    expect([...h.stand.instances[0].listeners.keys()]).toEqual(['message']);
    expect(h.sync.internals().state).toBe('open');
  });

  it('is unavailable without a BroadcastChannel: one notice, nothing logged, the pending dropped', () => {
    const h = harness({ install: false });
    vi.stubGlobal('BroadcastChannel', undefined);
    h.sync.announce('reset');
    h.sync.open();
    h.sync.postPending(false);
    h.sync.announce('consent');
    expect(h.sync.internals()).toMatchObject({ state: 'unavailable', pending: [] });
    expect(h.notice).toHaveBeenCalledTimes(1);
    expect(h.logError).not.toHaveBeenCalled();
  });

  it('is unavailable when the constructor throws', () => {
    const h = harness();
    h.stand.fail.construct = true;
    h.sync.announce('reset');
    expect(() => h.sync.open()).not.toThrow();
    h.sync.postPending(false);
    expect(h.sync.internals()).toMatchObject({ state: 'unavailable', pending: [] });
    expect(h.notice).toHaveBeenCalledTimes(1);
    expect(h.logError).not.toHaveBeenCalled();
    expect(h.posted()).toEqual([]);
  });

  it('closes the created channel when the listener cannot be attached', () => {
    const h = harness();
    h.stand.fail.listen = true;
    h.sync.open();
    expect(h.sync.internals().state).toBe('unavailable');
    expect(h.stand.of('close')).toHaveLength(1);
    expect(h.notice).toHaveBeenCalledTimes(1);
    expect(h.logError).not.toHaveBeenCalled();
  });

  it('logs a close that throws after a failed listener, and shows one notice', () => {
    const h = harness();
    h.stand.fail.listen = true;
    h.stand.fail.close = true;
    h.sync.open();
    expect(h.logError).toHaveBeenCalledTimes(1);
    expect(h.notice).toHaveBeenCalledTimes(1);
  });
});

describe('announcements', () => {
  it('keeps one pending announcement per kind, in the order the first of each was asked for', () => {
    const h = harness();
    h.sync.announce('reset');
    h.sync.announce('consent');
    h.sync.announce('reset');
    h.sync.open();
    h.sync.announce('consent');
    expect(h.posted()).toEqual([]);
    h.sync.postPending(false);
    expect(h.posted()).toEqual([{ kind: 'reset' }, { kind: 'consent' }]);
    expect(h.sync.internals()).toMatchObject({ pending: [], posted: true });
  });

  it('posts at once after the pending ones, each message with its kind only', () => {
    const h = opened();
    h.sync.announce('consent');
    h.sync.announce('consent');
    h.sync.announce('reset');
    expect(h.posted()).toEqual([{ kind: 'consent' }, { kind: 'consent' }, { kind: 'reset' }]);
  });

  it('drops the pending announcements when the start pass threw, and posts later ones', () => {
    const h = harness();
    h.sync.announce('reset');
    h.sync.open();
    h.sync.postPending(true);
    expect(h.posted()).toEqual([]);
    h.sync.announce('consent');
    expect(h.posted()).toEqual([{ kind: 'consent' }]);
  });

  it('logs a post that throws and still posts the next pending kind', () => {
    const h = harness();
    h.sync.announce('consent');
    h.sync.announce('reset');
    h.sync.open();
    const post = vi
      .spyOn(h.stand.instances[0], 'postMessage')
      .mockImplementationOnce(() => {
        throw new Error('post blocked');
      });
    expect(() => h.sync.postPending(false)).not.toThrow();
    expect(h.logError).toHaveBeenCalledTimes(1);
    expect(post.mock.calls).toEqual([[{ kind: 'consent' }], [{ kind: 'reset' }]]);
  });

  it('logs every failed post and never throws to the gate', () => {
    const h = opened();
    h.stand.fail.post = true;
    expect(() => h.sync.announce('consent')).not.toThrow();
    expect(() => h.sync.announce('reset')).not.toThrow();
    expect(h.logError).toHaveBeenCalledTimes(2);
  });
});

describe('a received message', () => {
  it('hands a consent message to the client once per message and posts nothing', () => {
    const h = opened();
    h.listener({ kind: 'consent' });
    h.listener({ kind: 'consent' });
    h.listener({ kind: 'consent' });
    expect(h.client.consentChangedElsewhere).toHaveBeenCalledTimes(3);
    expect(h.client.applyReceivedReset).not.toHaveBeenCalled();
    expect(h.posted()).toEqual([]);
  });

  it('has the client apply a reset message', () => {
    const h = opened();
    h.listener({ kind: 'reset' });
    expect(h.client.applyReceivedReset).toHaveBeenCalledTimes(1);
    expect(h.posted()).toEqual([]);
  });

  it.each([
    ['null', null],
    ['a number', 7],
    ['a string', 'reset'],
    ['an array', [{ kind: 'reset' }]],
    ['an object without kind', { state: 'granted' }],
    ['another kind', { kind: 'identify' }],
    ['a numeric kind', { kind: 1 }],
  ])('ignores %s: no hand-off, nothing logged or shown', (_name, value) => {
    const h = opened();
    h.listener(value);
    expect(h.client.applyReceivedReset).not.toHaveBeenCalled();
    expect(h.client.consentChangedElsewhere).not.toHaveBeenCalled();
    expect(h.logError).not.toHaveBeenCalled();
    expect(h.notice).not.toHaveBeenCalled();
  });

  it('applies a message with other fields and never reads them', () => {
    const h = opened();
    let reads = 0;
    const message = {
      kind: 'reset',
      get state() {
        reads += 1;
        return 'granted';
      },
    };
    h.listener(message);
    expect(h.client.applyReceivedReset).toHaveBeenCalledTimes(1);
    expect(reads).toBe(0);
  });

  it('ignores a messageerror event', () => {
    const h = opened();
    h.stand.fire(h.stand.instances[0], 'messageerror', { kind: 'reset' });
    expect(h.client.applyReceivedReset).not.toHaveBeenCalled();
    expect(h.logError).not.toHaveBeenCalled();
  });

  it('does not announce a call made while the change is applied, and announces again afterwards', () => {
    const h = opened();
    h.client.applyReceivedReset.mockImplementation(() => {
      expect(h.sync.internals().applying).toBe(true);
      h.sync.announce('reset');
      h.sync.announce('consent');
    });
    h.listener({ kind: 'reset' });
    expect(h.posted()).toEqual([]);
    expect(h.sync.internals().applying).toBe(false);
    h.sync.announce('reset');
    expect(h.posted()).toEqual([{ kind: 'reset' }]);
  });

  it('catches and logs a throw from the client, and stops applying', () => {
    const h = opened();
    h.client.applyReceivedReset.mockImplementation(() => {
      throw new Error('gate failed');
    });
    expect(() => h.listener({ kind: 'reset' })).not.toThrow();
    expect(h.logError).toHaveBeenCalledTimes(1);
    expect(h.sync.internals().applying).toBe(false);
  });

  it('does nothing once the client is destroyed', () => {
    const h = opened();
    h.client.destroyed = true;
    h.listener({ kind: 'reset' });
    expect(h.client.applyReceivedReset).not.toHaveBeenCalled();
  });
});

describe('the channel at destroy', () => {
  it('stops listening, closes, drops the pending announcements and announces nothing afterwards', () => {
    const h = harness();
    h.sync.open();
    h.sync.announce('reset');
    const instance = h.stand.instances[0];
    const captured = [...(instance.listeners.get('message') ?? [])][0];
    h.sync.close();
    expect(h.stand.calls.map((call) => call.op)).toEqual(['construct', 'listen', 'unlisten', 'close']);
    h.sync.postPending(false);
    h.sync.announce('consent');
    expect(h.posted()).toEqual([]);
    expect(h.sync.internals()).toMatchObject({ state: 'closed', pending: [] });
    // A browser delivers nothing to a closed channel; a late call of the listener does nothing.
    captured({ data: { kind: 'reset' } });
    expect(h.client.applyReceivedReset).not.toHaveBeenCalled();
    h.sync.close();
    expect(h.stand.of('close')).toHaveLength(1);
  });

  it('closes a tab sync that never started, with no channel call', () => {
    const h = harness();
    h.sync.announce('reset');
    h.sync.close();
    h.sync.open();
    expect(h.stand.calls).toEqual([]);
    expect(h.sync.internals().state).toBe('closed');
  });

  it('logs a close that throws', () => {
    const h = opened();
    h.stand.fail.close = true;
    expect(() => h.sync.close()).not.toThrow();
    expect(h.logError).toHaveBeenCalledTimes(1);
  });

  it('logs a listener removal that throws and still closes', () => {
    const h = opened();
    h.stand.fail.unlisten = true;
    h.sync.close();
    expect(h.logError).toHaveBeenCalledTimes(1);
    expect(h.stand.of('close')).toHaveLength(1);
  });
});

describe('the consent gate asks for announcements', () => {
  const gateWith = (announce: (kind: string) => void) => {
    const gate = createConsentGate({ inspector: { notice: () => {} }, announce });
    const deps: IdentityDeps = {
      dispatchRecord: () => {},
      dispatchConsentChange: () => {},
      dispatchIdentityChange: () => {},
      isDispatchOpen: () => true,
      logger: { logError: () => {} },
      isDestroyed: () => false,
      userInfo: { identify: () => {}, clear: () => {} },
    };
    return { gate, deps };
  };

  it('for the application\'s own reset and not for one another tab reports', () => {
    const announce = vi.fn();
    const { gate, deps } = gateWith(announce);
    gate.resetIdentity(deps);
    expect(announce.mock.calls).toEqual([['reset']]);
    gate.resetIdentity(deps, 'received');
    expect(announce).toHaveBeenCalledTimes(1);
  });

  it('for every valid consent call, also one that leaves the state the same', () => {
    const announce = vi.fn();
    const { gate, deps } = gateWith(announce);
    gate.setConsent('denied', deps);
    gate.setConsent('denied', deps);
    gate.setConsent('maybe' as 'denied', deps);
    expect(announce.mock.calls).toEqual([['consent'], ['consent']]);
  });

  it('keeps the origin of a reset that waits in the queue', () => {
    const announce = vi.fn();
    const { gate, deps } = gateWith(announce);
    gate.runBusy(() => {
      gate.resetIdentity(deps, 'received');
      gate.resetIdentity(deps);
      expect(announce).not.toHaveBeenCalled();
    });
    expect(announce.mock.calls).toEqual([['reset']]);
  });
});
