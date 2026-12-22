/**
 * `unregisterExtension` of an extension whose mount is still in flight
 * (`cpt-frontx-state-mfe-registry-entry-lifecycle:p2`: `inst-state-el-09`
 * covers MOUNTED -> UNREGISTERED, `inst-state-el-12` covers ADMITTED ->
 * UNREGISTERED; neither covers a mount that has not finished).
 *
 * `DefaultExtensionManager.unregisterExtension` unmounts
 * only when `mountState === 'mounted'`, so a 'mounting' extension is removed
 * at once. The mount then completes in the MFE (`lifecycle.mount` resolves),
 * the mount manager's `activated` trigger throws because the extension is no
 * longer registered, its catch never calls `lifecycle.unmount`, and the MFE
 * stays mounted with nobody left to unmount it.
 */
// @cpt-state:cpt-frontx-state-mfe-registry-entry-lifecycle:p2
import { describe, it, expect } from 'vitest';
import { mountedIn } from '../../src/runtime/__tests__/helpers/mounted-in';
import { ACTION_MOUNT_EXT, dispatch, setup } from '../../src/runtime/__tests__/helpers/reflect-harness';

// The unregister is started but not awaited before the mount is released. The
// intended #722 fix makes `unregisterExtension` wait for the in-flight mount,
// then unmount, then unregister; awaiting it before the release would then
// deadlock, because each side would wait for the other.
async function unregisterWhileMounting() {
  const f = await setup('concurrent', 'd-unreg-mounting', ['A'], { router: null });
  f.handler.holdMount('A');
  const outcome = dispatch(f.registry, 'd-unreg-mounting', ACTION_MOUNT_EXT, { subject: 'A' });
  await f.handler.mountStarted('A');
  const unregistered = f.registry.unregisterExtension('A');
  f.handler.releaseMount('A');
  await unregistered;
  return { f, outcome: await outcome };
}

describe('unregisterExtension while the extension is mounting', () => {
  // Records today's leak (#722 item 3). The #722 fix makes this test fail on its
  // assertions, and the fix should remove or rewrite it.
  it('observed behaviour: the extension is removed at once and the in-flight mount fails on the missing registration', async () => {
    const { f, outcome } = await unregisterWhileMounting();
    // The mount itself ran to completion inside the MFE...
    expect(f.handler.events).toContain('mount-completed:A');
    // ...but the chain takes its fallback, the registry holds nothing, and no unmount ever ran.
    expect(outcome).toBe('fallback');
    expect(mountedIn(f.registry, 'd-unreg-mounting')).toEqual([]);
    expect(f.handler.events).not.toContain('unmount-entered:A');
  });

  // Known failure, tracked in #722 item 3 (a real leak and a spec gap: no instruction of
  // `cpt-frontx-state-mfe-registry-entry-lifecycle` covers MOUNTING -> UNREGISTERED;
  // the nearest are `inst-state-el-09` and `inst-state-el-12`).
  // Counterexample: mount(A) held open in lifecycle.mount, unregisterExtension(A) started, then the
  // mount released. lifecycle.mount completed but lifecycle.unmount was never entered.
  it.fails('an MFE whose lifecycle mount completed is unmounted before its extension is gone', async () => {
    const { f } = await unregisterWhileMounting();
    expect(f.handler.events).toContain('mount-completed:A');
    expect(f.handler.events).toContain('unmount-entered:A');
  });
});
