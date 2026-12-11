/**
 * `isInfrastructureLifecycleAction` recognises the four basic actions by
 * identity against the injected plugin's resolvers
 * (`cpt-frontx-algo-type-substrate-port-type-of-resolution`,
 * inst-is-infrastructure-action, inst-resolve-fetch-ext).
 */
import { describe, expect, it } from 'vitest';
import { isInfrastructureLifecycleAction, type TypeSystemPlugin } from '../index';

const IDS = {
  fetch: 'test:action/fetch',
  load: 'test:action/load',
  mount: 'test:action/mount',
  unmount: 'test:action/unmount',
};

const plugin = {
  resolveFetchExtActionId: () => IDS.fetch,
  resolveLoadExtActionId: () => IDS.load,
  resolveMountExtActionId: () => IDS.mount,
  resolveUnmountExtActionId: () => IDS.unmount,
} as unknown as TypeSystemPlugin;

describe('isInfrastructureLifecycleAction', () => {
  it.each(Object.values(IDS))('is true for %s', (id) => {
    expect(isInfrastructureLifecycleAction(id, plugin)).toBe(true);
  });

  it('is false for a domain action', () => {
    expect(isInfrastructureLifecycleAction('test:action/other', plugin)).toBe(false);
  });
});
