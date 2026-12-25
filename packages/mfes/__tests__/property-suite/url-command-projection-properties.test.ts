/**
 * Property suite for the URL commands a domain issues to its router
 * (`cpt-frontx-algo-extension-domain-governance-mount-execution`:
 * `inst-me-cmd-accept`, `inst-me-cmd-accept-none`, `inst-me-cmd-accept-refused`,
 * `inst-me-cmd-settle`, `inst-me-cmd-settle-async`, `inst-me-cmd-projection`,
 * `inst-me-cmd-projection-queue`, `inst-me-cmd-projection-concurrent`).
 *
 * A real `DefaultMfeRegistry` with a recording router double and lifecycle
 * mount/unmount held open by controllable promises. Over arbitrary request
 * and completion interleavings in Optional, Exclusive and Concurrent domains:
 * a request issues at most one command synchronously (none for `none` or when
 * refused), exactly one `replace` settle command follows it later, in
 * Optional/Exclusive no command names two extensions, and the last command at
 * quiescence equals the final mount set.
 */
// @cpt-algo:cpt-frontx-algo-extension-domain-governance-mount-execution:p2
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import { DefaultMfeRegistry } from '../../src/runtime/DefaultMfeRegistry';
import { GatedHandler } from './support/gated-handler';
import { mountedIn } from '../../src/runtime/__tests__/helpers/mounted-in';
import {
  ACTION_MOUNT_EXT, ACTION_UNMOUNT_EXT, ENTRY_ID, createPlugin, createReflectRouter, dispatch, domainFactory,
  makeDomain, makeExtension, registerEntrySchema, type Strategy,
} from '../../src/runtime/__tests__/helpers/reflect-harness';

const DOMAIN = 'd-url-pbt';
const REGISTERED = ['A', 'B', 'C'] as const;
/** Never registered anywhere, so a request for it is refused at eligibility. */
const GHOST = 'ghost';

type History = 'push' | 'replace' | 'none' | undefined;

type Step =
  | { k: 'request'; op: 'mount' | 'unmount'; subject: string; history: History }
  | { k: 'completeMount' }
  | { k: 'completeUnmount' };

function stepArb(strategy: Strategy): fc.Arbitrary<Step> {
  const ops = strategy === 'exclusive' ? (['mount'] as const) : (['mount', 'unmount'] as const);
  return fc.oneof(
    {
      weight: 5,
      arbitrary: fc.record({
        k: fc.constant('request' as const),
        op: fc.constantFrom(...ops),
        subject: fc.constantFrom<string>(...REGISTERED, ...REGISTERED, GHOST),
        history: fc.constantFrom<History>(undefined, 'push', 'replace', 'none'),
      }),
    },
    { weight: 3, arbitrary: fc.constant<Step>({ k: 'completeMount' }) },
    { weight: 3, arbitrary: fc.constant<Step>({ k: 'completeUnmount' }) }
  );
}

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

async function run(strategy: Strategy, steps: Step[]): Promise<void> {
  const rr = createReflectRouter();
  const plugin = createPlugin();
  registerEntrySchema(plugin);
  const handler = new GatedHandler(ENTRY_ID);
  const registry = new DefaultMfeRegistry({ typeSystem: plugin, mfeHandlers: [handler], router: rr.router });
  registry.registerDomain(makeDomain(DOMAIN, strategy !== 'exclusive'), domainFactory(strategy));
  for (const id of REGISTERED) await registry.registerExtension(makeExtension(id, DOMAIN));
  registry.getMounter(DOMAIN).attach(document.createElement('div'));

  const settled: Array<Promise<unknown>> = [];
  let requests = 0;
  let expectedAccepts = 0;
  let expectedReplaceAccepts = 0;

  const verbOf = (history: History) => (history === 'replace' ? 'replace' : 'push');

  const apply = async (step: Step) => {
    if (step.k === 'request') {
      const before = rr.calls.length;
      settled.push(
        dispatch(registry, DOMAIN, step.op === 'mount' ? ACTION_MOUNT_EXT : ACTION_UNMOUNT_EXT, {
          subject: step.subject,
          ...(step.history === undefined ? {} : { history: step.history }),
        })
      );
      requests++;
      // Synchronous acceptance: at most one command, per the request's own intent; none when refused.
      const sync = rr.calls.slice(before);
      // Only a mount of an extension the domain does not admit is refused; an unmount is accepted either way.
      const accepted = !(step.op === 'mount' && step.subject === GHOST) && step.history !== 'none';
      expect(sync.length).toBe(accepted ? 1 : 0);
      if (accepted) {
        expect(sync[0][2]).toBe(verbOf(step.history));
        expectedAccepts++;
        // The projection is what the domain will hold once every accepted request completes as
        // requested, so it already reflects this request, the latest one accepted.
        const ids = sync[0][1];
        if (step.op === 'mount') {
          if (strategy === 'concurrent') expect(ids).toContain(step.subject);
          else expect(ids).toEqual([step.subject]);
        } else expect(ids).not.toContain(step.subject);
        if (step.history === 'replace') expectedReplaceAccepts++;
      }
    } else if (step.k === 'completeMount') handler.mountGatesQueue.shift()?.resolve();
    else handler.unmountGatesQueue.shift()?.resolve();
    await flush();
  };

  for (const step of steps) await apply(step);
  for (let i = 0; i < 50; i++) {
    if (handler.mountGatesQueue.length === 0 && handler.unmountGatesQueue.length === 0) break;
    await apply({ k: 'completeMount' });
    await apply({ k: 'completeUnmount' });
  }
  await Promise.all(settled);
  await flush();

  const calls = rr.calls;
  // Exactly one settle (`replace`) per request, on top of the acceptance commands.
  expect(calls.length).toBe(expectedAccepts + requests);
  const pushes = calls.filter(([, , verb]) => verb === 'push').length;
  const replaces = calls.filter(([, , verb]) => verb === 'replace').length;
  expect(pushes).toBe(expectedAccepts - expectedReplaceAccepts);
  expect(replaces).toBe(requests + expectedReplaceAccepts);

  if (strategy !== 'concurrent') {
    for (const [, ids] of calls) expect(ids.length).toBeLessThanOrEqual(1);
  }
  for (const [domainId, ids] of calls) {
    expect(domainId).toBe(DOMAIN);
    expect(new Set(ids).size).toBe(ids.length);
  }
  if (calls.length > 0) {
    const last = calls[calls.length - 1];
    expect(last[2]).toBe('replace');
    expect([...last[1]].sort()).toEqual([...mountedIn(registry, DOMAIN)].sort());
  }
  await registry.dispose();
}

describe('URL command projection properties', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it.each(['optional', 'exclusive', 'concurrent'] as const)(
    '%s domain: one synchronous acceptance command per accepted request, one later settle, projection ends at the mount set',
    async (strategy) => {
      await fc.assert(
        fc.asyncProperty(fc.array(stepArb(strategy), { maxLength: 20 }), (steps) => run(strategy, steps)),
        { numRuns: 80 }
      );
    }
  );
});
