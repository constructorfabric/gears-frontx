import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addDomain,
  cleanupRouters,
  newPage,
  newRouter,
  type Chain,
  typeSystem,
  userNavigates,
} from './harness.js';

// FEATURE (route-ownership-signal) §1.4, Binding obligation, point 2: "removals
// are dispatched before additions ... and a removal's failure holds back no
// addition". The router reports a failed send and does not throw it again, so
// the observer's baseline moves with the chains already sent (Observable
// Transition Signal, step 2.4.2, keeps it back only for a callback that throws).
//
// The throwing executor is a contract question, not a defect FrontX's own
// executor can trigger: DefaultMfeRegistry hands the router its own
// executeActionsChain, which ends in the mediator's `void this.executeChain(chain)`
// and never throws synchronously. Only a third-party ActionsChainExecutor that
// throws reaches this path. The open question is whether executeActionsChain
// may throw at all (#804); the router isolates each `send`, so a throwing
// executor holds back no other chain either way.
//
// Re-delivery of a lost mount on a later push/replace is out of scope: point 4
// of the same FEATURE says a transition caused by push or replace dispatches
// nothing, so no fix to #804 could make that case deliver.

afterEach(cleanupRouters);
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

const EXTENSIONS = { extA: 'alpha', extB: 'beta', extC: 'gamma' };

/** A router whose executor records every chain and throws synchronously the first time it gets each chain named in `failing`. */
async function routerWhoseSendsThrow(
  ...failing: string[]
): Promise<{ router: Awaited<ReturnType<typeof newRouter>>; sent: string[] }> {
  const router = await newRouter();
  const sent: string[] = [];
  const pending = new Set(failing);
  router.connect(
    {
      executeActionsChain: (chain: Chain) => {
        const name = `${chain.action.type}:${chain.action.payload.subject}`;
        sent.push(name);
        if (pending.delete(name)) {
          throw new Error(`executor failure for ${name}`);
        }
      },
    },
    typeSystem,
  );
  return { router, sent };
}

/** The errors the router reported, by message. */
function reportedErrors(): string[] {
  return vi.mocked(console.error).mock.calls.map(([, cause]) => (cause instanceof Error ? cause.message : String(cause)));
}

describe('a send that throws', () => {
  /** A domain holding `alpha`, whose next chains are the first ones recorded in `sent`. */
  async function domainHoldingAlpha(...failing: string[]) {
    const page = newPage('/en');
    const { router, sent } = await routerWhoseSendsThrow(...failing);
    const { domainId, route } = addDomain(router, EXTENSIONS);
    page.history.replace(`/en?${route}=alpha`);
    router.startDomain(domainId);
    router.reflect(domainId, ['extA'], 'replace');
    sent.length = 0;
    return { page, route, sent };
  }

  // FEATURE (route-ownership-signal) §1.4 point 2 ("a removal's failure holds
  // back no addition"; flow instruction inst-router-sends-mount-chain).
  it('still sends the additions when the removal chain throws, and reports the failure', async () => {
    const { page, route, sent } = await domainHoldingAlpha('test.unmount:extA');

    await userNavigates(page, `/en?${route}=beta`);

    expect(sent).toEqual(['test.unmount:extA', 'test.mount:extB']);
    expect(reportedErrors()).toEqual(['executor failure for test.unmount:extA']);
  });

  // The baseline moves with the chains already sent, so the next step unmounts
  // `beta` rather than leaving it mounted.
  it.each([
    ['back to the extension whose unmount failed', 'alpha', 'test.mount:extA'],
    ['on to a third extension', 'gamma', 'test.mount:extC'],
  ])('unmounts what the failed step mounted on a step %s', async (_step, next, mount) => {
    const { page, route, sent } = await domainHoldingAlpha('test.unmount:extA');
    await userNavigates(page, `/en?${route}=beta`);
    sent.length = 0;

    await userNavigates(page, `/en?${route}=${next}`);

    expect(sent).toEqual(['test.unmount:extB', mount]);
  });

  it('reports every failure when several sends of one transition throw', async () => {
    const { page, route, sent } = await domainHoldingAlpha('test.unmount:extA', 'test.mount:extB');

    await userNavigates(page, `/en?${route}=beta&${route}=gamma`);

    expect(sent).toEqual(['test.unmount:extA', 'test.mount:extB', 'test.mount:extC']);
    expect(reportedErrors()).toEqual([
      'executor failure for test.unmount:extA',
      'executor failure for test.mount:extB',
    ]);
  });

  it('still drops unresolved entries from the URL after a failed send', async () => {
    const { page, route } = await domainHoldingAlpha('test.unmount:extA');

    await userNavigates(page, `/en?${route}=beta&${route}=unknown`);

    expect(page.history.location.search).toBe(`${route}=beta`);
  });

  it('sends the sibling mounts of a page load and keeps following history', async () => {
    const page = newPage('/en');
    const { router, sent } = await routerWhoseSendsThrow('test.mount:extA');
    const { domainId, route } = addDomain(router, EXTENSIONS);
    page.history.replace(`/en?${route}=alpha&${route}=beta`);

    router.startDomain(domainId);

    expect(sent).toEqual(['test.mount:extA', 'test.mount:extB']);
    expect(reportedErrors()).toEqual(['executor failure for test.mount:extA']);
    sent.length = 0;

    await userNavigates(page, `/en?${route}=gamma`);

    expect(sent).toEqual(['test.mount:extC']);
  });
});
