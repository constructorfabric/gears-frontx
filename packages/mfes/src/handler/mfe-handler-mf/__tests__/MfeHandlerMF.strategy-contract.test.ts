/**
 * The loader's contract toward an errors handling strategy
 * (`cpt-frontx-algo-mfe-loading-attempt-timeout`, `inst-lto-run-through-execute`,
 * `inst-lto-safe-rerun`, `inst-lto-reject-overlap`): every attempt runs through
 * `execute`, the loader hard-codes no repeat rule, and a call of the operation
 * made while a previous call is still running is rejected.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoadTimeoutError, MfeLoadError } from '../../../errors';
import { ErrorsHandlingStrategy } from '../../errors-handling/ErrorsHandlingStrategy';
import { newHandler } from './helpers/registered-manifest';
import { buildEntry, buildManifest, ENTRY_BASE_ID } from './helpers/manifest-builder';
import { resetRealmSharedDepTextCache } from './helpers/realm-cache';

/** A strategy that never repeats: the operation runs once and its outcome is the outcome. */
class NeverRetryStrategy extends ErrorsHandlingStrategy {
  calls = 0;
  execute<T>(operation: () => Promise<T>): Promise<T> {
    this.calls += 1;
    return operation();
  }
  executeOptional(operation: () => Promise<void>): Promise<void> {
    return operation().catch(() => undefined);
  }
}

beforeEach(resetRealmSharedDepTextCache);
afterEach(() => {
  vi.restoreAllMocks();
  resetRealmSharedDepTextCache();
});

describe('MfeHandlerMF toward its errors handling strategy', () => {
  it('runs the load attempt through execute and makes one request when the strategy never repeats', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.reject(new TypeError('connection refused')));
    const strategy = new NeverRetryStrategy();
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: strategy });

    await expect(handler.load(buildEntry(buildManifest()), 'ext-never-retry')).rejects.toBeInstanceOf(MfeLoadError);

    expect(strategy.calls).toBe(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('calls the operation again after it settled, each call issuing its own requests', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.reject(new TypeError('connection refused')));
    class TwiceStrategy extends NeverRetryStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        this.calls += 1;
        try {
          return await operation();
        } catch {
          return operation();
        }
      }
    }
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TwiceStrategy() });

    await expect(handler.load(buildEntry(buildManifest()), 'ext-twice')).rejects.toBeInstanceOf(MfeLoadError);

    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('rejects a call of the operation made while a previous call is still running', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}));
    let overlap: unknown;
    class OverlappingStrategy extends NeverRetryStrategy {
      override async execute<T>(operation: () => Promise<T>): Promise<T> {
        const first = operation();
        overlap = await operation().then(
          () => undefined,
          (error: unknown) => error,
        );
        return first;
      }
    }
    const handler = newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new OverlappingStrategy(),
      timeout: 30,
    });

    await expect(handler.load(buildEntry(buildManifest()), 'ext-overlap')).rejects.toBeInstanceOf(LoadTimeoutError);

    expect(overlap).toBeInstanceOf(MfeLoadError);
    expect(overlap).not.toBeInstanceOf(LoadTimeoutError);
    expect((overlap as MfeLoadError).message).toContain('still running');
  });
});
