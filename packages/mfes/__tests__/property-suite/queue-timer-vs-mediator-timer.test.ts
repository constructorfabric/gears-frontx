/**
 * The mediator's per-action timer and the occupancy queue's own caller timer
 * carry the same value (`cpt-frontx-algo-extension-domain-governance-mount-execution`:
 * `inst-me-queue-caller-timer`, `inst-me-queue-pending-timeout`,
 * `inst-me-queue-complete-running`).
 *
 * For a pending request the mediator arms its timer before it calls the
 * handler, so when both fall due together the mediator's fires first and the
 * request's chain takes its `fallback`. The queue's timer for that caller
 * fires only afterwards. If the running entry finishes in the gap between the
 * two callbacks (here: the request's own `fallback` action releases the
 * running mount), the queue promotes the entry and starts it, and the mount
 * the chain has already given up on runs anyway.
 *
 * The queue follows its instructions as written: `inst-me-queue-pending-timeout`
 * applies only if the caller's own timer fires while the entry is still
 * pending, and here that timer has not fired yet when the entry is promoted.
 * The spec gives both timers the same value and defines no order between
 * them; that is a spec gap, tracked in #810.
 */
// @cpt-algo:cpt-frontx-algo-extension-domain-governance-mount-execution:p2
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountedIn } from '../../src/runtime/__tests__/helpers/mounted-in';
import { ActionHandler } from '../../src/mediator/ActionHandler';
import type { DefaultActionsChainsMediator } from '../../src/mediator/DefaultActionsChainsMediator';
import {
  ACTION_MOUNT_EXT, dispatch, setup,
} from '../../src/runtime/__tests__/helpers/reflect-harness';

const DOMAIN = 'd-timer-order';
const TIMEOUT = 1000;

describe('mediator timer and queue caller timer falling due together', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Known failure, tracked in #810 (spec gap: two timers of equal value with no defined order,
  // `inst-me-queue-caller-timer`). Optional domain; mount(A) running and held open; mount(B)
  // pending with timeout 1000, its fallback releasing A's mount. At t=1000 the mediator times
  // B's chain out first, B's fallback finishes A, the queue promotes B (B's caller timer has not
  // fired yet, so `inst-me-queue-pending-timeout` does not apply) and mounts B. The assertion is
  // what a fix needs: a request whose chain already took its fallback never starts.
  it.fails('a pending request whose chain already took its fallback at its timeout never starts', async () => {
    const f = await setup('optional', DOMAIN, ['A', 'B'], { router: null });
    f.handler.holdMount('A');
    const mediator = (f.registry as unknown as { mediator: DefaultActionsChainsMediator }).mediator;

    const doneA = dispatch(f.registry, DOMAIN, ACTION_MOUNT_EXT, { subject: 'A' });
    await f.handler.mountStarted('A');

    let fellBack = false;
    mediator.registerHandler(DOMAIN, 'timer-order-fallback', ActionHandler.fromFunction(async () => {
      fellBack = true;
      f.handler.releaseMount('A');
    }));
    f.registry.executeActionsChain({
      action: { type: ACTION_MOUNT_EXT, target: DOMAIN, payload: { subject: 'B' }, timeout: TIMEOUT },
      fallback: { action: { type: 'timer-order-fallback', target: DOMAIN, payload: {} } },
    });

    await vi.advanceTimersByTimeAsync(TIMEOUT);
    expect(await doneA).toBe('next');
    expect(fellBack).toBe(true);
    await vi.advanceTimersByTimeAsync(TIMEOUT);

    expect(f.handler.mountEntries('B')).toBe(0);
    expect(mountedIn(f.registry, DOMAIN)).toEqual(['A']);
  });
});
