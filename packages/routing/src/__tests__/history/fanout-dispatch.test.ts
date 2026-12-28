import { describe, expect, it, vi } from 'vitest';
import { REENTRANT_ROUND_LIMIT } from '../../diagnostics.js';
import { FanOutDispatcher } from '../../history/fanout-dispatch.js';
import { expectRoutingError } from '../helpers.js';
import type { HistoryNotification } from '../../types/index.js';

// FEATURE (navigation-substrate) §3, Fan-Out Subscription Dispatch, step 4
// and its Rationale.

const notification: HistoryNotification = {
  location: { path: '/en', search: '', hash: '', position: 0 },
  kind: 'push',
};

describe('FanOutDispatcher — registration order', () => {
  it('invokes every live subscriber once, in registration order', () => {
    const dispatcher = new FanOutDispatcher();
    const calls: string[] = [];
    dispatcher.subscribe(() => calls.push('a'));
    dispatcher.subscribe(() => calls.push('b'));
    dispatcher.subscribe(() => calls.push('c'));

    dispatcher.dispatch(notification);

    expect(calls).toEqual(['a', 'b', 'c']);
  });
});

describe('FanOutDispatcher — error isolation', () => {
  it('a throwing subscriber does not stop delivery to the rest of the round', () => {
    // The throw is reported (its own suite, below); silenced here so this
    // suite's own subject — delivery to the rest of the round — is not
    // buried in the report it deliberately produces.
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const dispatcher = new FanOutDispatcher();
    const first = vi.fn();
    const third = vi.fn();
    dispatcher.subscribe(first);
    dispatcher.subscribe(() => {
      throw new Error('boom');
    });
    dispatcher.subscribe(third);

    expect(() => dispatcher.dispatch(notification)).not.toThrow();

    expect(first).toHaveBeenCalledTimes(1);
    expect(third).toHaveBeenCalledTimes(1);
    reported.mockRestore();
  });
});

describe('FanOutDispatcher — mid-round unsubscribe', () => {
  it('a listener that unsubscribes itself receives that round\'s own invocation', () => {
    const dispatcher = new FanOutDispatcher();
    const calls: string[] = [];
    let release = (): void => undefined;
    release = dispatcher.subscribe(() => {
      calls.push('self');
      release();
    });

    dispatcher.dispatch(notification);

    expect(calls).toEqual(['self']);
  });

  it('a listener unsubscribed by an earlier listener in the same round is skipped, not invoked', () => {
    const dispatcher = new FanOutDispatcher();
    const calls: string[] = [];
    const laterCallback = vi.fn(() => calls.push('later'));
    dispatcher.subscribe(() => {
      calls.push('earlier');
      releaseLater();
    });
    const releaseLater = dispatcher.subscribe(laterCallback);

    dispatcher.dispatch(notification);

    expect(calls).toEqual(['earlier']);
    expect(laterCallback).not.toHaveBeenCalled();
  });

  it('unsubscribing mid-round never un-invokes a callback already completed earlier in that same round', () => {
    const dispatcher = new FanOutDispatcher();
    const earlierCallback = vi.fn();
    const releaseEarlier = dispatcher.subscribe(earlierCallback);
    dispatcher.subscribe(() => {
      releaseEarlier();
    });

    dispatcher.dispatch(notification);

    expect(earlierCallback).toHaveBeenCalledTimes(1);
  });

  it('a listener subscribed twice is two independent registrations, each releasable on its own', () => {
    const dispatcher = new FanOutDispatcher();
    const callback = vi.fn();
    const releaseFirst = dispatcher.subscribe(callback);
    dispatcher.subscribe(callback);

    releaseFirst();
    dispatcher.dispatch(notification);

    expect(callback).toHaveBeenCalledTimes(1);
  });
});

describe('FanOutDispatcher — reentrant navigation', () => {
  const second: HistoryNotification = {
    location: { path: '/fr', search: '', hash: '', position: 1 },
    kind: 'push',
  };
  const third: HistoryNotification = {
    location: { path: '/de', search: '', hash: '', position: 2 },
    kind: 'replace',
  };

  it('a navigation triggered from inside a callback dispatches as a new, later round, not folded into the current one', () => {
    const dispatcher = new FanOutDispatcher();
    const order: string[] = [];

    dispatcher.subscribe((n) => {
      order.push(`first-sees-${n.kind}-${n.location.path}`);
      if (n === notification) {
        dispatcher.dispatch(second);
        order.push('reentrant-dispatch-returned');
      }
    });
    dispatcher.subscribe((n) => {
      order.push(`second-sees-${n.kind}-${n.location.path}`);
    });

    dispatcher.dispatch(notification);

    // The reentrant dispatch call returns immediately (deferred), and the
    // deferred round runs only after the callback that triggered it returns.
    // The second subscriber's '/en' slot is skipped: by then '/en' is no
    // longer the current location (step 4.2.1, #805).
    expect(order).toEqual([
      'first-sees-push-/en',
      'reentrant-dispatch-returned',
      'first-sees-push-/fr',
      'second-sees-push-/fr',
    ]);
  });

  it('stops the round in progress at the next slot once a callback navigates, so no later slot sees the outdated notification', () => {
    const dispatcher = new FanOutDispatcher();
    const seen: string[] = [];
    dispatcher.subscribe((n) => seen.push(`a:${n.location.path}`));
    dispatcher.subscribe((n) => {
      seen.push(`b:${n.location.path}`);
      if (n === notification) {
        dispatcher.dispatch(second);
      }
    });
    dispatcher.subscribe((n) => seen.push(`c:${n.location.path}`));
    dispatcher.subscribe((n) => seen.push(`d:${n.location.path}`));

    dispatcher.dispatch(notification);

    // 'a' and 'b' were invoked before the navigation and keep that
    // invocation; 'c' and 'd' never see '/en'. Everyone sees '/fr'.
    expect(seen).toEqual(['a:/en', 'b:/en', 'a:/fr', 'b:/fr', 'c:/fr', 'd:/fr']);
  });

  it('runs only the newest deferred round when one callback navigates more than once', () => {
    const dispatcher = new FanOutDispatcher();
    const seen: string[] = [];
    dispatcher.subscribe((n) => {
      seen.push(`a:${n.kind}-${n.location.path}`);
      if (n === notification) {
        dispatcher.dispatch(second);
        dispatcher.dispatch(third);
      }
    });
    dispatcher.subscribe((n) => seen.push(`b:${n.kind}-${n.location.path}`));

    dispatcher.dispatch(notification);

    // '/fr' was replaced by '/de' before its round could run, so no one
    // receives it — the newest round carries its own kind.
    expect(seen).toEqual(['a:push-/en', 'a:replace-/de', 'b:replace-/de']);
  });

  it('runs only the newest deferred round when different callbacks in one round each navigate', () => {
    const dispatcher = new FanOutDispatcher();
    const seen: string[] = [];
    dispatcher.subscribe((n) => {
      seen.push(`a:${n.location.path}`);
      if (n === second) {
        dispatcher.dispatch(third);
      }
    });
    dispatcher.subscribe((n) => {
      seen.push(`b:${n.location.path}`);
      if (n === notification) {
        dispatcher.dispatch(second);
      }
    });

    dispatcher.dispatch(notification);

    // 'b' navigates in round '/en'; 'a' navigates again in round '/fr',
    // which then stops before 'b' sees '/fr'.
    expect(seen).toEqual(['a:/en', 'b:/en', 'a:/fr', 'a:/de', 'b:/de']);
  });

  it('a callback that navigates and then throws still stops the outdated round, and the error is still reported', () => {
    const dispatcher = new FanOutDispatcher();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const seen: string[] = [];
    dispatcher.subscribe((n) => {
      seen.push(`a:${n.location.path}`);
      if (n === notification) {
        dispatcher.dispatch(second);
        throw new Error('after navigating');
      }
    });
    dispatcher.subscribe((n) => seen.push(`b:${n.location.path}`));

    expect(() => dispatcher.dispatch(notification)).not.toThrow();

    expect(seen).toEqual(['a:/en', 'a:/fr', 'b:/fr']);
    expect(consoleError).toHaveBeenCalledTimes(1);
    consoleError.mockRestore();
  });

  it('a navigation from the last slot of a round leaves that round complete', () => {
    const dispatcher = new FanOutDispatcher();
    const seen: string[] = [];
    dispatcher.subscribe((n) => seen.push(`a:${n.location.path}`));
    dispatcher.subscribe((n) => {
      seen.push(`b:${n.location.path}`);
      if (n === notification) {
        dispatcher.dispatch(second);
      }
    });

    dispatcher.dispatch(notification);

    expect(seen).toEqual(['a:/en', 'b:/en', 'a:/fr', 'b:/fr']);
  });
});

describe('FanOutDispatcher — release function', () => {
  it('the returned release function removes the subscriber from future rounds', () => {
    const dispatcher = new FanOutDispatcher();
    const callback = vi.fn();
    const release = dispatcher.subscribe(callback);

    release();
    dispatcher.dispatch(notification);

    expect(callback).not.toHaveBeenCalled();
  });

  it('calling release more than once is a no-op after the first call', () => {
    const dispatcher = new FanOutDispatcher();
    const callback = vi.fn();
    const release = dispatcher.subscribe(callback);

    release();
    expect(() => release()).not.toThrow();
    dispatcher.dispatch(notification);

    expect(callback).not.toHaveBeenCalled();
  });
});

describe('FanOutDispatcher — bounded deferral', () => {
  it('stops and throws when a subscriber queues a fresh round from every round it receives', () => {
    const dispatcher = new FanOutDispatcher();
    let rounds = 0;
    dispatcher.subscribe(() => {
      rounds += 1;
      // Capped far above the dispatcher's own bound so this test fails by
      // assertion rather than by running until the process is killed: an
      // unbounded drain serves every one of these and asks for more.
      if (rounds < 5000) {
        dispatcher.dispatch(notification);
      }
    });

    const error = expectRoutingError(() => dispatcher.dispatch(notification));

    expect(error.code).toBe('reentrant-round-limit-exceeded');
    expect(error.limit).toBe(REENTRANT_ROUND_LIMIT);
    expect(rounds).toBeLessThan(5000);
  });

  it('serves a cascade that settles on its own, without reaching the bound', () => {
    const dispatcher = new FanOutDispatcher();
    let rounds = 0;
    dispatcher.subscribe(() => {
      rounds += 1;
      if (rounds < 3) {
        dispatcher.dispatch(notification);
      }
    });

    expect(() => dispatcher.dispatch(notification)).not.toThrow();

    expect(rounds).toBe(3);
  });

  it('starts the next dispatch from an empty queue after a breach', () => {
    const dispatcher = new FanOutDispatcher();
    let looping = true;
    let rounds = 0;
    dispatcher.subscribe(() => {
      rounds += 1;
      if (looping && rounds < 5000) {
        dispatcher.dispatch(notification);
      }
    });

    expectRoutingError(() => dispatcher.dispatch(notification));
    looping = false;
    rounds = 0;

    expect(() => dispatcher.dispatch(notification)).not.toThrow();

    expect(rounds).toBe(1);
  });
});

describe('FanOutDispatcher — a throwing subscriber is reported, not only isolated', () => {
  it('reports the error the subscriber threw', () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const dispatcher = new FanOutDispatcher();
    const thrown = new Error('boom');
    dispatcher.subscribe(() => {
      throw thrown;
    });

    dispatcher.dispatch(notification);

    expect(reported).toHaveBeenCalledTimes(1);
    expect(reported.mock.calls[0][1]).toBe(thrown);
    reported.mockRestore();
  });
});
