/**
 * `unregisterExtension` of an extension whose mount is still in flight
 * (`cpt-frontx-state-mfe-registry-entry-lifecycle:p2` `inst-state-el-13`).
 *
 * Tracked in #722 item 3, and found by the property-based pilot. Before
 * `inst-state-el-13`, no instruction covered MOUNTING -> UNREGISTERED (the
 * nearest were `inst-state-el-09` and `inst-state-el-12`): the
 * unregistration removed a 'mounting' extension at once, so the mount
 * completed in the MFE, the `activated` trigger threw on the missing
 * registration, the mount failed, and `lifecycle.unmount` never ran — the
 * MFE stayed rendered with nothing left to unmount it.
 *
 * The unregistration now waits for that one mount to settle, then unmounts
 * the extension if the mount succeeded, and only then removes it.
 */
// @cpt-state:cpt-frontx-state-mfe-registry-entry-lifecycle:p2
import { describe, it, expect } from 'vitest';
import { mountedIn } from '../../src/runtime/__tests__/helpers/mounted-in';
import {
  ACTION_MOUNT_EXT,
  dispatch,
  setup,
  type Strategy,
} from '../../src/runtime/__tests__/helpers/reflect-harness';

const STRATEGIES: Strategy[] = ['concurrent', 'optional', 'exclusive'];

/**
 * Starts `unregisterExtension('A')` while A's `lifecycle.mount` is held open.
 * The unregister is started but not awaited before the mount is released:
 * `unregisterExtension` waits for the in-flight mount, so awaiting it before
 * the release would deadlock, because each side would wait for the other.
 */
async function unregisterWhileMounting(strategy: Strategy, options: { failMount?: boolean } = {}) {
  const domainId = `d-unreg-mounting-${strategy}`;
  const f = await setup(strategy, domainId, ['A'], { router: null });
  f.handler.holdMount('A');
  if (options.failMount) f.handler.failMount('A');
  const outcome = dispatch(f.registry, domainId, ACTION_MOUNT_EXT, { subject: 'A' });
  await f.handler.mountStarted('A');

  let unregistered = false;
  const unregistration = f.registry.unregisterExtension('A').then(() => { unregistered = true; });
  // Give the unregistration every chance to run ahead of the held mount.
  for (let i = 0; i < 20; i++) await Promise.resolve();
  const settledBeforeRelease = unregistered;

  f.handler.releaseMount('A');
  await unregistration;
  return { f, domainId, outcome: await outcome, settledBeforeRelease };
}

describe('unregisterExtension while the extension is mounting', () => {
  for (const strategy of STRATEGIES) {
    describe(`in a ${strategy} domain`, () => {
      it('waits for the mount, which succeeds against the live registration', async () => {
        const { outcome, settledBeforeRelease } = await unregisterWhileMounting(strategy);
        expect(settledBeforeRelease).toBe(false);
        expect(outcome).toBe('next');
      });

      it('an MFE whose lifecycle mount completed is unmounted before its extension is gone', async () => {
        const { f, domainId } = await unregisterWhileMounting(strategy);
        const completed = f.handler.events.indexOf('mount-completed:A');
        const unmounted = f.handler.events.indexOf('unmount-entered:A');
        expect(completed).toBeGreaterThanOrEqual(0);
        expect(unmounted).toBeGreaterThan(completed);
        expect(f.registry.getExtension('A')).toBeUndefined();
        expect(mountedIn(f.registry, domainId)).toEqual([]);
      });

      it('a mount that fails while the unregistration waits is not unmounted, and the extension is removed', async () => {
        const { f, domainId, outcome } = await unregisterWhileMounting(strategy, { failMount: true });
        expect(outcome).toBe('fallback');
        expect(f.handler.events).not.toContain('mount-completed:A');
        expect(f.handler.events).not.toContain('unmount-entered:A');
        expect(f.registry.getExtension('A')).toBeUndefined();
        expect(mountedIn(f.registry, domainId)).toEqual([]);
      });
    });
  }

  for (const strategy of ['optional', 'exclusive'] as const) {
    it(`in a ${strategy} domain, does not wait for a pending mount of the extension queued behind another`, async () => {
      const domainId = `d-unreg-pending-${strategy}`;
      const f = await setup(strategy, domainId, ['A', 'B'], { router: null });
      f.handler.holdMount('B');
      const outcomeB = dispatch(f.registry, domainId, ACTION_MOUNT_EXT, { subject: 'B' });
      await f.handler.mountStarted('B');
      const outcomeA = dispatch(f.registry, domainId, ACTION_MOUNT_EXT, { subject: 'A' });

      // Resolves while B's mount is still held: only A's own running mount is waited for.
      await f.registry.unregisterExtension('A');
      expect(f.registry.getExtension('A')).toBeUndefined();

      f.handler.releaseMount('B');
      expect(await outcomeB).toBe('next');
      expect(await outcomeA).toBe('fallback');
      expect(f.handler.events).not.toContain('mount-entered:A');
      expect(mountedIn(f.registry, domainId)).toEqual(['B']);
    });
  }
});
