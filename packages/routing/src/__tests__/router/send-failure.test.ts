import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addDomain,
  cleanupRouters,
  newPage,
  newRouter,
  type Chain,
  typeSystem,
  UNMOUNT_ID,
  userNavigates,
} from './harness.js';

// FEATURE (route-ownership-signal) §1.4, Binding obligation, point 2: "removals
// are dispatched before additions ... and a removal's failure holds back no
// addition"; Observable Transition Signal, step 2.4.2: a throwing consumer
// callback leaves the observer's baseline unmoved. Found by a property-based
// pilot review (leads D2).

afterEach(cleanupRouters);
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

const EXTENSIONS = { extA: 'alpha', extB: 'beta' };

/** A router whose executor records every chain and throws synchronously for each `unmount_ext`. */
async function routerWhoseUnmountThrows(): Promise<{ router: Awaited<ReturnType<typeof newRouter>>; delivered: Chain[] }> {
  const router = await newRouter();
  const delivered: Chain[] = [];
  router.connect(
    {
      executeActionsChain: (chain: Chain) => {
        delivered.push(chain);
        if (chain.action.type === UNMOUNT_ID) {
          throw new Error('executor failure');
        }
      },
    },
    typeSystem,
  );
  return { router, delivered };
}

describe('a send that throws during a back or forward step', () => {
  // FEATURE (route-ownership-signal) §1.4 point 2 ("a removal's failure holds
  // back no addition"; flow instruction inst-router-sends-mount-chain).
  // Domain holding `alpha`, user steps back to a URL holding `beta`; the
  // unmount chain for `alpha` throws from `executeActionsChain`; the
  // `mount_ext` for `beta` is still sent (#804).
  it('still sends the additions when the removal chain throws', async () => {
    const page = newPage('/en');
    const { router, delivered } = await routerWhoseUnmountThrows();
    const { domainId, route } = addDomain(router, EXTENSIONS);
    page.history.replace(`/en?${route}=alpha`);
    router.startDomain(domainId);
    router.reflect(domainId, ['extA'], 'replace');
    delivered.length = 0;

    await userNavigates(page, `/en?${route}=beta`);

    expect(delivered.map((chain) => `${chain.action.type}:${chain.action.payload.subject}`)).toEqual([
      'test.unmount:extA',
      'test.mount:extB',
    ]);
  });

  // The removal's failure is not swallowed: once every chain is sent, the
  // router throws it again, so the observer keeps its baseline (step 2.4.2)
  // and the navigation fan-out reports it through `reportRoutingDefect`.
  it('reports the removal failure once the additions are sent', async () => {
    const page = newPage('/en');
    const { router } = await routerWhoseUnmountThrows();
    const { domainId, route } = addDomain(router, EXTENSIONS);
    page.history.replace(`/en?${route}=alpha`);
    router.startDomain(domainId);
    router.reflect(domainId, ['extA'], 'replace');
    vi.mocked(console.error).mockClear();

    await userNavigates(page, `/en?${route}=beta`);

    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('a navigation subscriber threw'),
      expect.objectContaining({ message: 'executor failure' }),
    );
  });

  // KNOWN FAILURE (spec gap between two commitments) — D2: the observer keeps
  // its baseline after the throw (Observable Transition Signal, step 2.4.2),
  // so a later `push`/`replace` that lands on the same state recomputes the
  // same diff, but the router sends nothing for those causes (point 2/4), so
  // the step's mount chains are lost for good rather than "re-delivered".
  it.fails('delivers the lost additions when the next navigation arrives at the same state', async () => {
    const page = newPage('/en');
    const { router, delivered } = await routerWhoseUnmountThrows();
    const { domainId, route } = addDomain(router, EXTENSIONS);
    page.history.replace(`/en?${route}=alpha`);
    router.startDomain(domainId);
    router.reflect(domainId, ['extA'], 'replace');
    delivered.length = 0;

    await userNavigates(page, `/en?${route}=beta`);
    delivered.length = 0;
    page.history.push(`/en?${route}=beta`);

    expect(delivered.map((chain) => chain.action.type)).toContain('test.mount');
  });
});
