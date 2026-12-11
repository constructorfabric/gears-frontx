/**
 * Gap 7 of the pilot: the mediator's per-action timer and the occupancy
 * queue's own caller timer carry the same value
 * (`cpt-frontx-algo-extension-domain-governance-mount-execution`:
 * `inst-me-queue-caller-timer`, `inst-me-queue-pending-timeout`,
 * `inst-me-queue-evaluate-at-turn`).
 *
 * For a pending request the mediator's timer is armed first, so when both
 * fall due together the mediator's fires first and the request's chain takes
 * its `fallback`. The queue's timer for that caller fires only afterwards. If
 * the running entry finishes in the gap between the two callbacks (here: the
 * request's own `fallback` action releases the running mount), the queue still
 * counts the caller as live and starts its task, so the mount the chain has
 * already given up on runs anyway.
 */
// @cpt-algo:cpt-frontx-algo-extension-domain-governance-mount-execution:p2
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountedIn } from '../../src/runtime/__tests__/helpers/mounted-in';
import { ActionHandler } from '../../src/mediator/ActionHandler';
import type { DefaultActionsChainsMediator } from '../../src/mediator/DefaultActionsChainsMediator';
import {
  ACTION_MOUNT_EXT, dispatch, setup,
} from '../../src/runtime/__tests__/helpers/reflect-harness';

const DOMAIN = 'd-gap7';
const TIMEOUT = 1000;

describe('mediator timer and queue caller timer falling due together', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  // Known failure (Gap 7, a real defect of the occupancy queue): counterexample below.
  // Optional domain; mount(A) running and held open; mount(B) pending with timeout 1000, its
  // fallback releasing A's mount; at t=1000 the mediator times B's chain out, B's fallback
  // finishes A, the queue promotes B (its caller timer has not fired yet) and mounts B.
  // Violates inst-me-queue-pending-timeout: a pending request whose timer falls due never starts.
  it.fails('a pending request whose chain already took its fallback at its timeout never starts', async () => {
    const f = await setup('optional', DOMAIN, ['A', 'B'], { router: null });
    f.handler.holdMount('A');
    const mediator = (f.registry as unknown as { mediator: DefaultActionsChainsMediator }).mediator;

    const doneA = dispatch(f.registry, DOMAIN, ACTION_MOUNT_EXT, { subject: 'A' });
    await f.handler.mountStarted('A');

    let fellBack = false;
    mediator.registerHandler(DOMAIN, 'gap7-fallback', ActionHandler.fromFunction(async () => {
      fellBack = true;
      f.handler.releaseMount('A');
    }));
    f.registry.executeActionsChain({
      action: { type: ACTION_MOUNT_EXT, target: DOMAIN, payload: { subject: 'B' }, timeout: TIMEOUT },
      fallback: { action: { type: 'gap7-fallback', target: DOMAIN, payload: {} } },
    });

    await vi.advanceTimersByTimeAsync(TIMEOUT);
    expect(await doneA).toBe('next');
    expect(fellBack).toBe(true);
    await vi.advanceTimersByTimeAsync(TIMEOUT);

    expect(f.handler.mountEntries('B')).toBe(0);
    expect(mountedIn(f.registry, DOMAIN)).toEqual(['A']);
  });
});
