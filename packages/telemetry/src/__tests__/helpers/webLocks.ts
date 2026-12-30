// A `navigator.locks` stand-in. A lock is exclusive by name. A request is granted only by
// `grantNext` or `grantAll`, outside any client call, as a browser grants it in a later task;
// requests for a held name queue in order. The lock is held until the callback has returned, or
// until the promise it returned settles. `log` records every request, grant and release.
//
// `request` returns a settled-in-step result: its `then` handlers run right after the release, in
// the same `grantNext` call and with the request's owner set, as the continuation of the real
// promise runs after the browser released the lock. So a test drives the steps after a lock
// without awaiting anything, and those steps see the lock as released.
import { currentOwner, withOwner } from './owner';

type Outcome = { ok: true; value: unknown } | { ok: false; reason: unknown };

/** A minimal promise-like whose handlers run synchronously once it settles. */
class StepResult implements PromiseLike<unknown> {
  private outcome: Outcome | undefined;
  private readonly waiting: ((outcome: Outcome) => void)[] = [];

  settle(outcome: Outcome): void {
    if (this.outcome !== undefined) {
      return;
    }
    this.outcome = outcome;
    for (const run of this.waiting.splice(0)) {
      run(outcome);
    }
  }

  then<A = unknown, B = never>(
    onFulfilled?: ((value: unknown) => A | PromiseLike<A>) | null,
    onRejected?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    const next = new StepResult();
    const run = (outcome: Outcome) => {
      const handler = outcome.ok ? onFulfilled : onRejected;
      if (!handler) {
        next.settle(outcome);
        return;
      }
      try {
        next.settle({ ok: true, value: handler(outcome.ok ? outcome.value : outcome.reason) });
      } catch (reason) {
        next.settle({ ok: false, reason });
      }
    };
    if (this.outcome === undefined) {
      this.waiting.push(run);
    } else {
      run(this.outcome);
    }
    // The values it settles with come from the handlers, as `PromiseLike` describes.
    return next as PromiseLike<A | B>;
  }
}

export type WebLocksCall = { op: 'request' | 'grant' | 'release'; name: string };

type Queued = {
  name: string;
  /** The owner set when the request was made (see owner.ts). */
  owner: unknown;
  callback: (lock: { name: string }) => unknown;
  result: StepResult;
};

export function webLocksStandIn() {
  const held = new Set<string>();
  const queue: Queued[] = [];
  const log: WebLocksCall[] = [];

  const release = (name: string) => {
    held.delete(name);
    log.push({ op: 'release', name });
  };

  const request = (name: string, optionsOrCallback: unknown, maybeCallback?: unknown): PromiseLike<unknown> => {
    const callback = (typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback) as Queued['callback'];
    log.push({ op: 'request', name });
    const result = new StepResult();
    queue.push({ name, owner: currentOwner(), callback, result });
    return result;
  };

  // Releases the name, then settles the request's result with its owner set, so the
  // continuation runs after the release and a request it makes belongs to the same client.
  const finish = (item: Queued, outcome: Outcome) => {
    release(item.name);
    withOwner(item.owner, () => item.result.settle(outcome));
  };

  /**
   * Grants the first queued request whose name is free, of the given owner when one is given;
   * false when there is none. The callback runs with that request's owner set, so a request it
   * makes belongs to the same client.
   */
  const grantNext = (owner?: unknown): boolean => {
    const index = queue.findIndex((item) => !held.has(item.name) && (owner === undefined || item.owner === owner));
    if (index < 0) {
      return false;
    }
    const [item] = queue.splice(index, 1);
    held.add(item.name);
    log.push({ op: 'grant', name: item.name });
    let result: unknown;
    try {
      result = withOwner(item.owner, () => item.callback({ name: item.name }));
    } catch (reason) {
      finish(item, { ok: false, reason });
      return true;
    }
    if (typeof (result as { then?: unknown } | null)?.then === 'function') {
      (result as PromiseLike<unknown>).then(
        (value) => finish(item, { ok: true, value }),
        (reason: unknown) => finish(item, { ok: false, reason }),
      );
    } else {
      finish(item, { ok: true, value: result });
    }
    return true;
  };

  /** Grants until no queued request can be granted. */
  const grantAll = (): void => {
    for (let rounds = 0; grantNext(); rounds += 1) {
      if (rounds > 10000) {
        throw new Error('webLocksStandIn: grantAll did not settle');
      }
    }
  };

  return {
    locks: { request },
    log,
    grantNext,
    grantAll,
    /** Drops every request not granted yet, as a page that unloads never gets them; gives how many. */
    drop: (): number => queue.splice(0).length,
    /** The requests not granted yet, of one owner when one is given. */
    pending: (owner?: unknown) => (owner === undefined ? queue.length : queue.filter((item) => item.owner === owner).length),
    held: () => [...held],
    /** Whether the lock of this name is held now. */
    isHeld: (name: string) => held.has(name),
    requests: (name?: string) => log.filter((call) => call.op === 'request' && (name === undefined || call.name === name)),
    grants: (name?: string) => log.filter((call) => call.op === 'grant' && (name === undefined || call.name === name)),
  };
}

export type WebLocksStandIn = ReturnType<typeof webLocksStandIn>;

let current: WebLocksStandIn | undefined;

/** Installs a fresh stand-in as `navigator.locks` and returns it. */
export function installWebLocks(): WebLocksStandIn {
  current = webLocksStandIn();
  Object.defineProperty(navigator, 'locks', { value: current.locks, configurable: true, writable: true });
  return current;
}

/** Removes `navigator.locks`, as in a browser without the Web Locks API. */
export function removeWebLocks(): void {
  current = undefined;
  Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true, writable: true });
}

/** The stand-in installed now, or undefined when none is. */
export function currentWebLocks(): WebLocksStandIn | undefined {
  return current;
}
