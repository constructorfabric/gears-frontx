// Verifies the tab sync module with a client stand-in: cpt-frontx-telemetry-algo-tab-sync-open,
// cpt-frontx-telemetry-algo-tab-sync-announce,
// cpt-frontx-telemetry-algo-tab-sync-receive, cpt-frontx-telemetry-algo-tab-sync-check-message,
// cpt-frontx-telemetry-algo-tab-sync-apply, cpt-frontx-telemetry-algo-tab-sync-close and
// cpt-frontx-telemetry-state-tab-sync-channel
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createConsentGate, type ConsentWriteRequest, type IdentityDeps } from '../connectors/consentGate';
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
    messageRead: vi.fn(),
  };
  const logError = vi.fn();
  const notice = vi.fn();
  const sync = createTabSync({
    storagePrefix: options.storagePrefix,
    logger: { logError },
    inspector: { notice },
    isDestroyed: () => client.destroyed,
    messageRead: () => client.messageRead(),
  });
  // The listener the stand-in captured, as a browser would call it.
  const listener = (data: unknown) => stand.fire(stand.instances[0], 'message', data);
  const posted = () => stand.posts().map((call) => call.value);
  return { stand, client, logError, notice, sync, listener, posted };
}

function opened(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options);
  h.sync.open();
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
    h.sync.announce('consent', false);
    expect(h.stand.calls).toEqual([]);
    expect(h.sync.internals()).toMatchObject({ state: 'not-started' });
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

  it('is unavailable without a BroadcastChannel: one notice, nothing logged, nothing posted', () => {
    const h = harness({ install: false });
    vi.stubGlobal('BroadcastChannel', undefined);
    h.sync.announce('reset', false);
    h.sync.open();
    h.sync.announce('consent', false);
    expect(h.sync.internals()).toMatchObject({ state: 'unavailable' });
    expect(h.notice).toHaveBeenCalledTimes(1);
    expect(h.logError).not.toHaveBeenCalled();
  });

  it('is unavailable when the constructor throws', () => {
    const h = harness();
    h.stand.fail.construct = true;
    h.sync.announce('reset', false);
    expect(() => h.sync.open()).not.toThrow();
    h.sync.announce('consent', false);
    expect(h.sync.internals()).toMatchObject({ state: 'unavailable' });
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
  it('keeps nothing pending: an announcement before the channel is open is dropped for good', () => {
    const h = harness();
    h.sync.announce('reset', false);
    h.sync.announce('consent', false);
    h.sync.open();
    expect(h.posted()).toEqual([]);
    h.sync.announce('consent', false);
    expect(h.posted()).toEqual([{ kind: 'consent' }]);
  });

  it('posts at once, each message with its kind only, also for the same kind again', () => {
    const h = opened();
    h.sync.announce('consent', false);
    h.sync.announce('consent', false);
    h.sync.announce('reset', false);
    expect(h.posted()).toEqual([{ kind: 'consent' }, { kind: 'consent' }, { kind: 'reset' }]);
  });

  it('posts nothing for a change a connector handler asked for', () => {
    const h = opened();
    h.sync.announce('consent', true);
    h.sync.announce('reset', true);
    expect(h.posted()).toEqual([]);
    h.sync.announce('reset', false);
    expect(h.posted()).toEqual([{ kind: 'reset' }]);
  });

  it('posts nothing in a locked tab sync', () => {
    const stand = channelStandIn();
    vi.stubGlobal('BroadcastChannel', stand.BroadcastChannel);
    const sync = createTabSync({
      logger: { logError: vi.fn() },
      inspector: { notice: vi.fn() },
      isDestroyed: () => false,
      messageRead: vi.fn(),
      locked: true,
    });
    sync.announce('consent', false);
    expect(stand.calls).toEqual([]);
  });

  it('logs every failed post and never throws to the client', () => {
    const h = opened();
    h.stand.fail.post = true;
    expect(() => h.sync.announce('consent', false)).not.toThrow();
    expect(() => h.sync.announce('reset', false)).not.toThrow();
    expect(h.logError).toHaveBeenCalledTimes(2);
  });
});

describe('a received message', () => {
  it('hands a consent message to the client once per message and posts nothing', () => {
    const h = opened();
    h.listener({ kind: 'consent' });
    h.listener({ kind: 'consent' });
    h.listener({ kind: 'consent' });
    expect(h.client.messageRead).toHaveBeenCalledTimes(3);
    expect(h.posted()).toEqual([]);
  });

  // cpt-frontx-telemetry-dod-tab-sync-received-reset: a reset message hands over to the same entry
  // as a consent message and resets nothing by itself.
  it('hands a reset message to the same client entry as a consent message, once per message', () => {
    const h = opened();
    h.listener({ kind: 'reset' });
    h.listener({ kind: 'consent' });
    expect(h.client.messageRead).toHaveBeenCalledTimes(2);
    expect(h.client.messageRead.mock.calls).toEqual([[], []]);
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
    expect(h.client.messageRead).not.toHaveBeenCalled();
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
    expect(h.client.messageRead).toHaveBeenCalledTimes(1);
    expect(reads).toBe(0);
  });

  it('ignores a messageerror event', () => {
    const h = opened();
    h.stand.fire(h.stand.instances[0], 'messageerror', { kind: 'reset' });
    expect(h.client.messageRead).not.toHaveBeenCalled();
    expect(h.logError).not.toHaveBeenCalled();
  });

  it('is applying while the change is handed over, and a call a handler made is not announced', () => {
    const h = opened();
    h.client.messageRead.mockImplementation(() => {
      expect(h.sync.internals().applying).toBe(true);
      h.sync.announce('reset', true);
      h.sync.announce('consent', true);
    });
    h.listener({ kind: 'reset' });
    expect(h.posted()).toEqual([]);
    expect(h.sync.internals().applying).toBe(false);
    h.sync.announce('reset', false);
    expect(h.posted()).toEqual([{ kind: 'reset' }]);
  });

  it('catches and logs a throw from the client, and stops applying', () => {
    const h = opened();
    h.client.messageRead.mockImplementation(() => {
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
    expect(h.client.messageRead).not.toHaveBeenCalled();
  });
});

describe('the channel at destroy', () => {
  it('stops listening, closes and announces nothing afterwards', () => {
    const h = harness();
    h.sync.open();
    const instance = h.stand.instances[0];
    const captured = [...(instance.listeners.get('message') ?? [])][0];
    h.sync.close();
    expect(h.stand.calls.map((call) => call.op)).toEqual(['construct', 'listen', 'unlisten', 'close']);
    h.sync.announce('consent', false);
    expect(h.posted()).toEqual([]);
    expect(h.sync.internals()).toMatchObject({ state: 'closed' });
    // A browser delivers nothing to a closed channel; a late call of the listener does nothing.
    captured({ data: { kind: 'reset' } });
    expect(h.client.messageRead).not.toHaveBeenCalled();
    h.sync.close();
    expect(h.stand.of('close')).toHaveLength(1);
  });

  it('closes a tab sync that never started, with no channel call', () => {
    const h = harness();
    h.sync.announce('reset', false);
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

describe('the consent gate asks for the consent write', () => {
  const gateWith = (options: { open?: boolean; lockCause?: 'no-source' } = {}) => {
    const requestWrite = vi.fn<(change: ConsentWriteRequest) => void>();
    const gate = createConsentGate({
      inspector: { notice: () => {} },
      requestWrite,
      lockCause: options.lockCause,
    });
    const deps: IdentityDeps = {
      dispatchRecord: () => {},
      dispatchConsentChange: () => {},
      dispatchIdentityChange: () => {},
      isDispatchOpen: () => options.open ?? true,
      logger: { logError: () => {} },
      isDestroyed: () => false,
      userInfo: { identify: () => {}, clear: () => {} },
    };
    return { gate, deps, requestWrite };
  };

  it('for the application\'s own reset after start, with its marker, and not for one the consent check found', () => {
    const { gate, deps, requestWrite } = gateWith();
    gate.resetIdentity(deps);
    expect(requestWrite).toHaveBeenCalledTimes(1);
    const [request] = requestWrite.mock.calls[0];
    expect(request).toMatchObject({ kind: 'reset', askedByHandler: false });
    expect(typeof (request as { marker: unknown }).marker).toBe('string');
    gate.resetIdentity(deps, 'found');
    expect(requestWrite).toHaveBeenCalledTimes(1);
  });

  it('for a reset before start without a marker, which the client keeps as one flag', () => {
    const { gate, deps, requestWrite } = gateWith({ open: false });
    gate.resetIdentity(deps);
    expect(requestWrite.mock.calls).toEqual([[{ kind: 'reset', marker: undefined, askedByHandler: false }]]);
  });

  it('for every valid consent call after start, also one that leaves the state the same', () => {
    const { gate, deps, requestWrite } = gateWith();
    gate.setConsent('denied', deps);
    gate.setConsent('denied', deps);
    gate.setConsent('maybe' as 'denied', deps);
    expect(requestWrite.mock.calls).toEqual([
      [{ kind: 'consent', state: 'denied', askedByHandler: false }],
      [{ kind: 'consent', state: 'denied', askedByHandler: false }],
    ]);
  });

  it('for no consent call before start, from the source, or in a locked gate', () => {
    const before = gateWith({ open: false });
    before.gate.setConsent('granted', before.deps);
    expect(before.requestWrite).not.toHaveBeenCalled();
    const after = gateWith();
    after.gate.setConsent('granted', after.deps, 'source');
    expect(after.requestWrite).not.toHaveBeenCalled();
    const locked = gateWith({ lockCause: 'no-source' });
    locked.gate.setConsent('granted', locked.deps);
    locked.gate.resetIdentity(locked.deps);
    expect(locked.requestWrite).not.toHaveBeenCalled();
  });

  it('with the origin and the handler flag of a call that waits in the queue', () => {
    const { gate, deps, requestWrite } = gateWith();
    gate.runBusy(() => {
      gate.resetIdentity(deps, 'found');
      gate.resetIdentity(deps, 'own', true);
      gate.setConsent('granted', deps, 'own', true);
      expect(requestWrite).not.toHaveBeenCalled();
    });
    expect(requestWrite.mock.calls.map(([request]) => [request.kind, request.askedByHandler])).toEqual([
      ['reset', true],
      ['consent', true],
    ]);
  });
});
