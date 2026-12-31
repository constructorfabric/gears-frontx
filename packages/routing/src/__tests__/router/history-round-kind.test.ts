import { afterEach, describe, expect, it } from 'vitest';
import {
  addDomain,
  cleanupRouters,
  connectedRouter,
  entriesOf,
  freshRoute,
  mountChain,
  newPage,
  newRouter,
  recordingExecutor,
  spyWrites,
  typeSystem,
  userNavigates,
} from './harness.js';

// Contributed by the AppSec review of #929. navigation-substrate FEATURE §1.5,
// Combined kind, and §3, Fan-Out Subscription Dispatch, steps 4.2.1.2 and
// 4.2.2.1; route-ownership-signal FEATURE step 9 (inst-when-initial-route-ends,
// inst-router-discards-initial-route) and step 7.5 (inst-router-defers-write).
//
// A back step is delivered as a 'history' notification. When a subscriber registered before the
// router redirects while handling it, the round is cut at that slot and the router must still
// learn of the 'history' step: it drops the initial route and cancels a pending write on it.
// Each effect has a control without the redirect; the redirect cases are the ones under test.
afterEach(cleanupRouters);

const EXT = { extA: 'alpha', extB: 'beta' };

describe.each(['no redirect', 'earlier subscriber redirects'] as const)('initial route dropped on a back step when an earlier subscriber redirects: %s', (mode) => {
  it('a domain that starts later resolves against the live URL', async () => {
    const page = newPage('/en');
    page.history.subscribe((n) => {
      if (mode !== 'no redirect' && n.kind === 'history') page.history.replace(`${n.location.path}${n.location.search}&redirected=1`);
    });
    const { router, sent } = await connectedRouter();
    const screen = addDomain(router, { profileExt: 'profile', settingsExt: 'settings' }, { declaresUnmount: false });
    const late = addDomain(router, { lateOneExt: 'late-one', lateTwoExt: 'late-two' });
    page.history.replace(`/a?${screen.route}=profile;tab=2&${late.route}=late-one;p=1`);
    router.startDomain(screen.domainId);
    router.reflect(screen.domainId, ['profileExt'], 'replace');

    await userNavigates(page, `/a?${screen.route}=settings&${late.route}=late-two`);
    sent.chains.length = 0;
    router.startDomain(late.domainId);
    // the initial route (late-one) must be gone after the back step
    expect(sent.chains).not.toContainEqual(mountChain(late.domainId, 'lateOneExt'));
  });
});

describe.each(['no redirect', 'earlier router copy writes back'] as const)('stale deferred write cancelled on a back step when an earlier router copy writes back: %s', (mode) => {
  it('no old write changes the URL afterwards', async () => {
    const page = newPage('/en?host=hostx');
    // copy 1 (earlier subscriber): its domain normalizes an unknown token with its own write-back on a user step
    const copy1 = await newRouter();
    copy1.connect(recordingExecutor().executor, typeSystem);
    const r1 = addDomain(copy1, { c1a: 'one' }, { declaresUnmount: false, route: freshRoute('c') });
    copy1.startDomain(r1.domainId);
    const { router } = await connectedRouter();
    router.supplyNavigation(() => ({ domainKey: 'host', extension: 'hostx' }));
    const rig = addDomain(router, EXT, { route: freshRoute('n') });
    router.startDomain(rig.domainId);
    page.history.push('/en');
    router.reflect(rig.domainId, ['extA'], 'push');
    const writes = spyWrites(page);
    const target = mode === 'no redirect' ? '/en?host=hostx' : `/en?host=hostx&${r1.route}=zzz`;
    await userNavigates(page, target);
    expect(writes.push).not.toHaveBeenCalled();
    expect(entriesOf(page, rig.route)).toEqual([]);
  });
});
