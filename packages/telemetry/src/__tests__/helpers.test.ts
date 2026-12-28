// The shared test helpers: cpt-frontx-telemetry-dod-consent-source-helpers
import { describe, expect, it } from 'vitest';
import { channelStandIn } from './helpers/channelStandIn';
import { connectedClient } from './helpers/client';
import { consentOptions, sharedAnswer } from './helpers/consentAnswer';
import { currentMessageChannel, installMessageChannel } from './helpers/messageChannel';
import { withOwner } from './helpers/owner';
import { settle } from './helpers/settle';
import { currentWebLocks, installWebLocks, removeWebLocks } from './helpers/webLocks';

describe('every helper that builds a client with application connectors', () => {
  it('connectedClient carries a source, a writer and the Web Locks stand-in', () => {
    expect(currentWebLocks()).toBeDefined();
    const { telemetry, calls, answer } = connectedClient({ answer: sharedAnswer({ state: 'granted' }) });
    telemetry.start();
    // A locked client reads nothing and tells its connector denied.
    expect(answer.reads).toHaveLength(1);
    expect(calls.filter((call) => call.kind === 'consent')).toEqual([{ kind: 'consent', state: 'granted' }]);
    telemetry.destroy();
  });

  it('consentOptions carries the shared answer\'s source and writer', () => {
    const answer = sharedAnswer();
    const options = consentOptions(answer, { unsetCountsAsGranted: true });
    expect(options.consentSource).toBe(answer.consentSource);
    expect(options.consentWriter).toBe(answer.consentWriter);
    expect(options.unsetCountsAsGranted).toBe(true);
  });
});

describe('the shared answer', () => {
  it('shares one snapshot between its source and writer and logs both', () => {
    const answer = sharedAnswer();
    expect(answer.consentSource()).toEqual({ state: 'unknown', revocation: '', reset: '' });
    answer.consentWriter({ state: 'denied', revocation: 'r', reset: 'x' });
    expect(answer.stored()).toEqual({ state: 'denied', revocation: 'r', reset: 'x' });
    answer.store({ state: 'granted', revocation: 'r', reset: 'x' });
    expect(answer.consentSource().state).toBe('granted');
    expect(answer.reads).toHaveLength(2);
    expect(answer.writes).toHaveLength(1);
  });

  it('makes reads throw or return a given value and writes throw', () => {
    const answer = sharedAnswer();
    answer.failReads('throw');
    expect(() => answer.consentSource()).toThrow();
    answer.failReads(undefined);
    expect(answer.consentSource()).toBeUndefined();
    answer.restoreReads();
    expect(answer.consentSource().state).toBe('unknown');
    answer.failWrites(true);
    expect(() => answer.consentWriter({ state: 'granted', revocation: '', reset: '' })).toThrow();
    answer.failWrites(false);
    answer.consentWriter({ state: 'granted', revocation: '', reset: '' });
    expect(answer.stored().state).toBe('granted');
  });
});

describe('the Web Locks stand-in', () => {
  it('grants a request only on a step, queues a held name and releases after the callback', async () => {
    const locks = installWebLocks();
    const order: string[] = [];
    const first = navigator.locks.request('a', () => void order.push('first'));
    const second = navigator.locks.request('a', () => void order.push('second'));
    const other = navigator.locks.request('b', () => void order.push('other'));
    expect(order).toEqual([]);
    expect(locks.pending()).toBe(3);
    expect(locks.grantNext()).toBe(true);
    expect(order).toEqual(['first']);
    locks.grantAll();
    expect(order).toEqual(['first', 'second', 'other']);
    await Promise.all([first, second, other]);
    expect(locks.grants().map((call) => call.name)).toEqual(['a', 'a', 'b']);
  });

  it('holds a name until the promise the callback returned settles', async () => {
    const locks = installWebLocks();
    let finish: () => void = () => {};
    void navigator.locks.request('a', () => new Promise<void>((resolve) => (finish = resolve)));
    void navigator.locks.request('a', () => undefined);
    locks.grantAll();
    expect(locks.held()).toEqual(['a']);
    expect(locks.pending()).toBe(1);
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(locks.held()).toEqual([]);
    locks.grantAll();
    expect(locks.pending()).toBe(0);
  });

  it('runs the continuation of a request in the grant step, after the release and with its owner', () => {
    const locks = installWebLocks();
    const order: string[] = [];
    const owner = { tab: 1 };
    withOwner(owner, () => {
      void navigator.locks
        .request('a', () => {
          order.push(`callback held ${locks.isHeld('a')}`);
          return 'stored';
        })
        .then((value) => {
          order.push(`then ${String(value)} held ${locks.isHeld('a')}`);
          void navigator.locks.request('a', () => undefined);
          throw new Error('after the lock');
        })
        .then(undefined, (error: unknown) => void order.push(`caught ${(error as Error).message}`));
    });
    expect(locks.grantNext()).toBe(true);
    expect(order).toEqual(['callback held true', 'then stored held false', 'caught after the lock']);
    // The request the continuation made belongs to the same owner.
    expect(locks.pending(owner)).toBe(1);
    expect(locks.grantNext()).toBe(true);
    expect(locks.held()).toEqual([]);
  });

  it('is removable, as in a browser without the Web Locks API', () => {
    removeWebLocks();
    expect(currentWebLocks()).toBeUndefined();
    expect((navigator as { locks?: unknown }).locks).toBeUndefined();
  });
});

describe('the MessageChannel stand-in', () => {
  it('delivers a posted message one step at a time and logs posts and closes', () => {
    const stand = installMessageChannel();
    const channel = new MessageChannel();
    const received: unknown[] = [];
    channel.port1.onmessage = (event) => void received.push(event.data);
    channel.port2.postMessage('one');
    channel.port2.postMessage('two');
    expect(received).toEqual([]);
    expect(stand.pending()).toBe(2);
    expect(stand.deliverNext()).toBe(true);
    expect(received).toEqual(['one']);
    stand.deliverAll();
    expect(received).toEqual(['one', 'two']);
    channel.port1.close();
    expect(stand.posts()).toHaveLength(2);
    expect(stand.closes()).toHaveLength(1);
    expect(currentMessageChannel()).toBe(stand);
  });

  it('drops the pending messages of a closed port', () => {
    const stand = installMessageChannel();
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      throw new Error('delivered after close');
    };
    channel.port2.postMessage('x');
    channel.port1.close();
    expect(stand.pending()).toBe(0);
  });
});

describe('the tab-channel stand-in', () => {
  it('records posts and delivers them to nobody while dropPosts is on', () => {
    const channel = channelStandIn();
    const a = new channel.BroadcastChannel('n');
    const b = new channel.BroadcastChannel('n');
    channel.dropPosts(true);
    a.postMessage({ kind: 'consent' });
    expect(channel.posts()).toHaveLength(1);
    expect(b.held).toEqual([]);
    channel.dropPosts(false);
    a.postMessage({ kind: 'consent' });
    expect(b.held).toHaveLength(1);
  });
});

describe('settle', () => {
  it('grants every pending lock request and delivers every pending message', () => {
    const locks = installWebLocks();
    const stand = installMessageChannel();
    const order: string[] = [];
    void navigator.locks.request('a', () => {
      order.push('lock');
      const channel = new MessageChannel();
      channel.port1.onmessage = () => void order.push('message');
      channel.port2.postMessage(1);
    });
    settle();
    expect(order).toEqual(['lock', 'message']);
    expect(locks.pending()).toBe(0);
    expect(stand.pending()).toBe(0);
  });
});
