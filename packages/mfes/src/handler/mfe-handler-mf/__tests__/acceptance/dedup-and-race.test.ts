/**
 * Acceptance: dedup/race nits: an in-flight entry contributes no bytes to
 * eviction pressure.
 */
import { TransientRetryErrorsHandlingStrategy } from '../../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubbedDynamicModuleOps } from '../helpers/blob-module-stub';

const blobModuleStub = vi.hoisted(() => ({ current: undefined as unknown }));
vi.mock('../../mf-dynamic-module-ops', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../mf-dynamic-module-ops')>();
  return {
    ...actual,
    DynamicModuleOps: stubbedDynamicModuleOps(
      actual.DynamicModuleOps,
      blobModuleStub,
    ),
  };
});

import { MfeHandlerMF } from '../../MfeHandlerMF';
import { newHandler } from '../helpers/registered-manifest';
import { ENTRY_BASE_ID } from '../helpers/manifest-builder';
import { realmSharedDepTextCache, resetRealmSharedDepTextCache } from '../helpers/realm-cache';

beforeEach(resetRealmSharedDepTextCache);
afterEach(resetRealmSharedDepTextCache);

describe('acceptance: dedup and race nits', () => {
  it('an in-flight (unsettled) entry contributes zero bytes — eviction pressure from fulfilled text must skip it', async () => {
    newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }),
      sharedDepTextCacheMaxBytes: 64,
    } as ConstructorParameters<typeof MfeHandlerMF>[2]);
    const cache = realmSharedDepTextCache();
    let resolveInFlight!: (v: string) => void;
    const inFlight = new Promise<string>((r) => {
      resolveInFlight = r;
    });
    // The in-flight entry is the oldest, so it is the first candidate the
    // eviction loop meets; the two fulfilled texts together exceed the
    // budget, each fitting on its own.
    cache.set('pending@1@h1', inFlight);
    cache.set('first@1@h2', Promise.resolve('x'.repeat(40)));
    cache.set('second@1@h3', Promise.resolve('y'.repeat(40)));
    await new Promise((r) => setTimeout(r, 0));
    expect(
      cache.get('pending@1@h1'),
      'an in-flight entry must not be evicted while it has no bytes yet',
    ).toBe(inFlight);
    expect(
      cache.get('first@1@h2'),
      'the least-recently-used fulfilled entry is the one evicted',
    ).toBeUndefined();
    expect(cache.get('second@1@h3')).toBeDefined();
    resolveInFlight('done');
  });
});
