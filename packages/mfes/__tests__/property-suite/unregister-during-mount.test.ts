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
 * the extension if the mount succeeded, and checks again after each wait: it
 * removes the extension only when no mount is running and it is not mounted.
 */
// @cpt-state:cpt-frontx-state-mfe-registry-entry-lifecycle:p2
import { describe, it, expect } from 'vitest';
import { FakeContainerHooks } from '../../src/runtime/__tests__/helpers/FakeContainerHooks';
import { mountedIn } from '../../src/runtime/__tests__/helpers/mounted-in';
import {
  ACTION_MOUNT_EXT,
  ACTION_UNMOUNT_EXT,
  dispatch,
  setup,
  type Fixture,
  type Strategy,
} from '../../src/runtime/__tests__/helpers/reflect-harness';

const STRATEGIES: Strategy[] = ['concurrent', 'optional', 'exclusive'];

/** Arrival points tried by the sweeps, in microtasks; past the longest unregistration they cover. */
const OFFSETS = Array.from({ length: 60 }, (_, i) => i);

const count = (events: readonly string[], event: string) => events.filter((e) => e === event).length;

async function microtasks(n: number): Promise<void> {
  for (let i = 0; i < n; i++) await Promise.resolve();
}

/** What an unregistration of A leaves behind; every field is empty or zero when nothing is orphaned. */
function leftBehind(f: Fixture, hooks: FakeContainerHooks) {
  return {
    mountsNotUnmounted: count(f.handler.events, 'mount-completed:A') - count(f.handler.events, 'unmount-entered:A'),
    containersNotDestroyed: hooks.created.length - hooks.destroyed.length,
    mountSet: mountedIn(f.registry, f.domainId),
    registered: f.registry.getExtension('A') !== undefined,
  };
}
const NOTHING_LEFT = { mountsNotUnmounted: 0, containersNotDestroyed: 0, mountSet: [], registered: false };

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

  // A Concurrent domain's waiting `unmount_ext` can be replaced by a later
  // mount (`inst-um-superseded-by-mount`); the unregistration cannot.
  describe('in a concurrent domain, alongside other requests for the same extension', () => {
    it('a later mount request joins the mount in progress and does not stop the unregistration', async () => {
      const domainId = 'd-unreg-later-mount';
      const f = await setup('concurrent', domainId, ['A'], { router: null });
      f.handler.holdMount('A');
      const first = dispatch(f.registry, domainId, ACTION_MOUNT_EXT, { subject: 'A' });
      await f.handler.mountStarted('A');
      const unregistration = f.registry.unregisterExtension('A');
      const later = dispatch(f.registry, domainId, ACTION_MOUNT_EXT, { subject: 'A' });
      f.handler.releaseMount('A');
      await unregistration;

      expect(await first).toBe('next');
      expect(await later).toBe('next');
      expect(count(f.handler.events, 'mount-entered:A')).toBe(1);
      expect(count(f.handler.events, 'unmount-entered:A')).toBe(1);
      expect(f.registry.getExtension('A')).toBeUndefined();
      expect(mountedIn(f.registry, domainId)).toEqual([]);
    });

    it('an unmount request waiting on the same mount shares one physical unmount with the unregistration', async () => {
      const domainId = 'd-unreg-waiting-unmount';
      const f = await setup('concurrent', domainId, ['A'], { router: null });
      f.handler.holdMount('A');
      const mount = dispatch(f.registry, domainId, ACTION_MOUNT_EXT, { subject: 'A' });
      await f.handler.mountStarted('A');
      const unmount = dispatch(f.registry, domainId, ACTION_UNMOUNT_EXT, { subject: 'A' });
      const unregistration = f.registry.unregisterExtension('A');
      f.handler.releaseMount('A');
      await unregistration;

      expect(await mount).toBe('next');
      await unmount;
      expect(count(f.handler.events, 'unmount-entered:A')).toBe(1);
      expect(f.registry.getExtension('A')).toBeUndefined();
      expect(mountedIn(f.registry, domainId)).toEqual([]);
    });

    it('a mount request arriving while the unregistration unmounts is mounted, then unmounted', async () => {
      const hooks = new FakeContainerHooks();
      const f = await setup('concurrent', 'd-unreg-mount-during-unmount', ['A'], { router: null, hooks });
      await dispatch(f.registry, f.domainId, ACTION_MOUNT_EXT, { subject: 'A' });
      f.handler.holdUnmount('A');
      const unregistration = f.registry.unregisterExtension('A');
      await f.handler.unmountStarted('A');
      const late = dispatch(f.registry, f.domainId, ACTION_MOUNT_EXT, { subject: 'A' });
      f.handler.releaseUnmount('A');
      await unregistration;

      expect(await late).toBe('next');
      expect(count(f.handler.events, 'mount-completed:A')).toBe(2);
      expect(leftBehind(f, hooks)).toEqual(NOTHING_LEFT);
    });
  });

  it('in an optional domain, an unmount request queued behind the mount shares one physical unmount', async () => {
    const hooks = new FakeContainerHooks();
    const f = await setup('optional', 'd-unreg-queued-unmount', ['A'], { router: null, hooks });
    f.handler.holdMount('A');
    const mount = dispatch(f.registry, f.domainId, ACTION_MOUNT_EXT, { subject: 'A' });
    await f.handler.mountStarted('A');
    const unmount = dispatch(f.registry, f.domainId, ACTION_UNMOUNT_EXT, { subject: 'A' });
    const unregistration = f.registry.unregisterExtension('A');
    f.handler.releaseMount('A');
    await unregistration;

    expect(await mount).toBe('next');
    expect(await unmount).toBe('next');
    expect(count(f.handler.events, 'unmount-entered:A')).toBe(1);
    expect(leftBehind(f, hooks)).toEqual(NOTHING_LEFT);
  });

  // Nothing may be left behind wherever a request lands, so each sweep moves
  // one arrival through the unregistration a microtask at a time.
  describe.each(STRATEGIES)('in a %s domain, at every arrival point', (strategy) => {
    async function offsetsLeavingSomething(
      run: (f: Fixture, offset: number) => Promise<unknown>
    ): Promise<unknown[]> {
      const failures: unknown[] = [];
      for (const offset of OFFSETS) {
        const hooks = new FakeContainerHooks();
        const f = await setup(strategy, `d-unreg-sweep-${strategy}`, ['A'], { router: null, hooks });
        await run(f, offset);
        const left = leftBehind(f, hooks);
        if (JSON.stringify(left) !== JSON.stringify(NOTHING_LEFT)) failures.push({ offset, ...left });
      }
      return failures;
    }
    const mountA = (f: Fixture) => dispatch(f.registry, f.domainId, ACTION_MOUNT_EXT, { subject: 'A' });

    it('a mount request during the unregistration of a mounted extension leaves nothing behind', async () => {
      expect(await offsetsLeavingSomething(async (f, offset) => {
        await mountA(f);
        const unregistration = f.registry.unregisterExtension('A');
        await microtasks(offset);
        const late = mountA(f);
        await Promise.all([unregistration, late]);
      })).toEqual([]);
    });

    it('a retry after the awaited mount failed leaves nothing behind', async () => {
      expect(await offsetsLeavingSomething(async (f, offset) => {
        f.handler.holdMount('A');
        f.handler.failMount('A');
        const first = mountA(f);
        await f.handler.mountStarted('A');
        const unregistration = f.registry.unregisterExtension('A');
        f.handler.releaseMount('A');
        await microtasks(offset);
        f.handler.recoverMount('A');
        const retry = mountA(f);
        await Promise.all([unregistration, first, retry]);
      })).toEqual([]);
    });

    it('an unregistration started as the mount completes leaves nothing behind', async () => {
      expect(await offsetsLeavingSomething(async (f, offset) => {
        f.handler.holdMount('A');
        const mount = mountA(f);
        await f.handler.mountStarted('A');
        f.handler.releaseMount('A');
        await microtasks(offset);
        await Promise.all([f.registry.unregisterExtension('A'), mount]);
      })).toEqual([]);
    });
  });
});
