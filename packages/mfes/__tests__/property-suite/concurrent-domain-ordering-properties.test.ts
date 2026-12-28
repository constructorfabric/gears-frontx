/**
 * Property suite for per-extension ordering in a Concurrent domain
 * (`cpt-frontx-algo-extension-domain-governance-mount-execution`:
 * `inst-me-join-in-progress-mount`, `inst-me-await-unmount-settle`,
 * `inst-um-await-mount-settle`, `inst-um-after-mount-success`,
 * `inst-um-after-mount-failure`, `inst-um-superseded-by-mount`), run through a real `DefaultMfeRegistry`
 * with a Concurrent domain, the shipped `ConcurrentMountStrategy`, and
 * lifecycle mount/unmount held open by controllable promises.
 *
 * For one extension, over arbitrary interleavings of mount and unmount
 * requests and of lifecycle completions: at most one physical mount is in
 * flight, no physical unmount overlaps a physical mount, and the final state
 * matches the latest accepted request. Lifecycle always succeeds here, so the
 * only request that takes its fallback is an unmount a later mount replaced
 * while it waited on a mount in progress.
 */
// @cpt-algo:cpt-frontx-algo-extension-domain-governance-mount-execution:p2
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { DefaultMfeRegistry } from '../../src/runtime/DefaultMfeRegistry';
import { GatedHandler } from './support/gated-handler';
import { mountedIn } from '../../src/runtime/__tests__/helpers/mounted-in';
import {
  ACTION_MOUNT_EXT, ACTION_UNMOUNT_EXT, ENTRY_ID, createPlugin, dispatch,
  domainFactory, makeDomain, makeExtension, registerEntrySchema,
} from '../../src/runtime/__tests__/helpers/reflect-harness';

const DOMAIN = 'd-concurrent-pbt';
const EXT = 'A';

type Step = 'mount' | 'unmount' | 'completeMount' | 'completeUnmount';
const stepArb = fc.oneof(
  { weight: 4, arbitrary: fc.constantFrom<Step>('mount', 'unmount') },
  { weight: 3, arbitrary: fc.constantFrom<Step>('completeMount', 'completeUnmount') }
);

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

async function setupConcurrent(): Promise<{ registry: DefaultMfeRegistry; handler: GatedHandler }> {
  const plugin = createPlugin();
  registerEntrySchema(plugin);
  const handler = new GatedHandler(ENTRY_ID);
  const registry = new DefaultMfeRegistry({ typeSystem: plugin, mfeHandlers: [handler] });
  registry.registerDomain(makeDomain(DOMAIN, true), domainFactory('concurrent'));
  await registry.registerExtension(makeExtension(EXT, DOMAIN));
  registry.getMounter(DOMAIN).attach(document.createElement('div'));
  return { registry, handler };
}

interface RunResult {
  handler: GatedHandler;
  accepted: Array<'mount' | 'unmount'>;
  outcomes: Array<'next' | 'fallback'>;
  mounted: boolean;
}

async function run(steps: Step[]): Promise<RunResult> {
  const { registry, handler } = await setupConcurrent();
  const pendingOutcomes: Array<Promise<'next' | 'fallback'>> = [];
  const accepted: Array<'mount' | 'unmount'> = [];
  const apply = async (step: Step) => {
    if (step === 'mount' || step === 'unmount') {
      accepted.push(step);
      pendingOutcomes.push(
        dispatch(registry, DOMAIN, step === 'mount' ? ACTION_MOUNT_EXT : ACTION_UNMOUNT_EXT, { subject: EXT })
      );
    } else if (step === 'completeMount') handler.mountGatesQueue.shift()?.resolve();
    else handler.unmountGatesQueue.shift()?.resolve();
    await flush();
    expect(handler.maxMountsInFlight).toBeLessThanOrEqual(1);
    expect(handler.overlaps).toEqual([]);
  };
  for (const step of steps) await apply(step);
  // Drain: complete whatever physical work is held until nothing more appears.
  for (let i = 0; i < 50; i++) {
    if (handler.mountGatesQueue.length === 0 && handler.unmountGatesQueue.length === 0) break;
    await apply('completeMount');
    await apply('completeUnmount');
  }
  const outcomes = await Promise.all(pendingOutcomes);
  const mounted = mountedIn(registry, DOMAIN).includes(EXT);
  await registry.dispose();
  return { handler, accepted, outcomes, mounted };
}

describe('Concurrent domain per-extension ordering properties', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('at most one physical mount is in flight and no unmount overlaps a mount, whatever the interleaving', async () => {
    // inst-me-join-in-progress-mount, inst-me-await-unmount-settle, inst-um-await-mount-settle
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { maxLength: 24 }), async (steps) => {
        const r = await run(steps);
        expect(r.handler.maxMountsInFlight).toBeLessThanOrEqual(1);
        expect(r.handler.overlaps).toEqual([]);
        // Every request chain settles. With lifecycle always succeeding, a request fails only when it
        // is an unmount that a later accepted mount replaced (inst-um-superseded-by-mount).
        r.outcomes.forEach((outcome, i) => {
          if (outcome === 'next') return;
          expect(r.accepted[i]).toBe('unmount');
          expect(r.accepted.slice(i + 1)).toContain('mount');
        });
      }),
      { numRuns: 120 }
    );
  });

  // Found #809: mount, unmount, mount used to end unmounted, because the second mount joined the
  // first and the waiting unmount then ran. inst-um-superseded-by-mount fixed it; the shrunk
  // counterexample stays as an explicit example so it is always tried first.
  it('the final state matches the latest accepted request (latest wins)', async () => {
    // inst-me-join-in-progress-mount, inst-um-await-mount-settle, inst-um-superseded-by-mount
    await fc.assert(
      fc.asyncProperty(fc.array(stepArb, { maxLength: 24 }), async (steps) => {
        const r = await run(steps);
        const latest = r.accepted[r.accepted.length - 1];
        if (latest === undefined) return;
        expect(r.mounted).toBe(latest === 'mount');
      }),
      { numRuns: 200, examples: [[['mount', 'unmount', 'mount']]] }
    );
  });

  // The #809 counterexample as a plain example: the second mount replaces the waiting unmount,
  // which takes its fallback, and A ends mounted.
  it('example: mount(A) in flight, unmount(A) waits, a second mount(A) replaces it — A ends mounted', async () => {
    const r = await run(['mount', 'unmount', 'mount']);
    expect(r.accepted).toEqual(['mount', 'unmount', 'mount']);
    expect(r.outcomes).toEqual(['next', 'fallback', 'next']);
    expect(r.mounted).toBe(true);
    expect(r.handler.maxMountsInFlight).toBe(1);
  });
});
