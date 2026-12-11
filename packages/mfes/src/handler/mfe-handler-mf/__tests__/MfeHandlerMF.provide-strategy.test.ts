/**
 * The `provideManifest` call as one operation of the errors handling strategy
 * (`cpt-frontx-algo-mfe-loading-manifest-discovery`,
 * `inst-md-provide-through-execute`, `inst-md-provide-fail`,
 * `inst-md-provide-dedupe`): a failure or timeout is raised as
 * `ManifestProvisionLoadError` and the default strategy does not repeat it, a
 * call made while a previous call is running is rejected, and a repeat starts
 * clean.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ManifestProvisionLoadError, MfeLoadError } from '../../../errors';
import { ErrorsHandlingStrategy } from '../../errors-handling/ErrorsHandlingStrategy';
import { TransientRetryErrorsHandlingStrategy } from '../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { MfeHandlerMF } from '../MfeHandlerMF';
import type { MfManifest } from '../../../manifest/mf-manifest';
import { createFakeTypeSystem, MANIFEST_TYPE_ID } from './helpers/registered-manifest';
import { buildEntry, buildManifest, ENTRY_BASE_ID } from './helpers/manifest-builder';

afterEach(() => {
  vi.restoreAllMocks();
});

const entry = buildEntry(buildManifest());
const served = (): MfManifest => buildManifest();

/** A handler whose type system records what is registered, as the real one does. */
function handlerWith(
  strategy: ErrorsHandlingStrategy,
  provide: (entryId: string) => Promise<MfManifest>,
  timeout?: number,
) {
  const registered = new Map<string, unknown>();
  const plugin = createFakeTypeSystem(registered);
  plugin.register = (m: unknown): void => {
    registered.set((m as MfManifest).id, m);
  };
  const handler = new MfeHandlerMF(ENTRY_BASE_ID, MANIFEST_TYPE_ID, {
    errorsHandlingStrategy: strategy,
    provideManifest: provide,
    ...(timeout === undefined ? {} : { timeout }),
  });
  handler.attachTypeSystem(plugin);
  return handler;
}

const networkDown = (): void => {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network error for test'));
};

class NeverRetryStrategy extends ErrorsHandlingStrategy {
  execute<T>(operation: () => Promise<T>): Promise<T> {
    return operation();
  }
  executeOptional(operation: () => Promise<void>): Promise<void> {
    return operation().catch(() => undefined);
  }
}

describe('provideManifest through the errors handling strategy', () => {
  it('raises a provider failure as ManifestProvisionLoadError that the default strategy does not repeat', async () => {
    const provide = vi.fn().mockRejectedValue(new Error('registry down'));
    const handler = handlerWith(new TransientRetryErrorsHandlingStrategy({ retries: 2, initialDelayMs: 1 }), provide);
    const error = await handler.load(entry, 'ext-provide-once').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ManifestProvisionLoadError);
    expect(provide).toHaveBeenCalledTimes(1);
  });

  it('raises a provider timeout as ManifestProvisionLoadError that the default strategy does not repeat', async () => {
    const provide = vi.fn(() => new Promise<MfManifest>(() => {}));
    const handler = handlerWith(new TransientRetryErrorsHandlingStrategy({ retries: 2, initialDelayMs: 1 }), provide, 20);
    const error = await handler.load(entry, 'ext-provide-timeout-once').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ManifestProvisionLoadError);
    expect(provide).toHaveBeenCalledTimes(1);
  });

  it('calls the provider once when the strategy never repeats', async () => {
    const provide = vi.fn().mockRejectedValue(new Error('registry down'));
    const handler = handlerWith(new NeverRetryStrategy(), provide);
    await expect(handler.load(entry, 'ext-provide-never')).rejects.toBeInstanceOf(ManifestProvisionLoadError);
    expect(provide).toHaveBeenCalledTimes(1);
  });

  it('starts clean on a repeat after a failed call: the provider is asked again and its answer registered', async () => {
    networkDown();
    class RepeatOnce extends NeverRetryStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        try {
          return await operation();
        } catch {
          return operation();
        }
      }
    }
    const provide = vi
      .fn()
      .mockRejectedValueOnce(new Error('registry down'))
      .mockResolvedValue(served());
    const handler = handlerWith(new RepeatOnce(), provide);
    await expect(handler.load(entry, 'ext-provide-repeat')).rejects.toBeInstanceOf(MfeLoadError);
    expect(provide).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalled();
  });

  it('rejects a call of the operation made while a previous call is still running', async () => {
    networkDown();
    const overlaps: unknown[] = [];
    class OverlappingStrategy extends NeverRetryStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        const first = operation();
        overlaps.push(await operation().then(() => undefined, (error: unknown) => error));
        return first;
      }
    }
    const provide = vi.fn(() => new Promise<MfManifest>((resolve) => setTimeout(() => resolve(served()), 5)));
    const handler = handlerWith(new OverlappingStrategy(), provide);
    await handler.load(entry, 'ext-provide-overlap').catch(() => undefined);
    const provideOverlap = overlaps.find(
      (e) => e instanceof MfeLoadError && e.message.includes('provideManifest'),
    ) as MfeLoadError | undefined;
    expect(provideOverlap).toBeInstanceOf(MfeLoadError);
    expect(provideOverlap!.message).toContain('still running');
    expect(provide).toHaveBeenCalledTimes(1);
  });
});
