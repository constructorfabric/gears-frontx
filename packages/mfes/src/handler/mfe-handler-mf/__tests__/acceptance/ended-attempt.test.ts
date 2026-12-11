/**
 * Acceptance: once a load attempt has been released on timeout or has
 * failed, the work it abandoned issues no further request and publishes
 * nothing — its chain build is failed, `fetchSourceText` answers from the
 * cache or refuses, and a listed own chunk is not requested
 * (`cpt-frontx-algo-mfe-loading-attempt-timeout`, `inst-lto-no-cancel`,
 * `inst-lto-release-abandoned-source-text`).
 */
import { TransientRetryErrorsHandlingStrategy } from '../../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoadTimeoutError, MfeLoadError } from '../../../../errors';
import { AttemptSourceTextLedger } from '../../AttemptSourceTextLedger';
import { newHandler } from '../helpers/registered-manifest';
import {
  buildEntry,
  buildManifest,
  ENTRY_BASE_ID,
  PUBLIC_PATH,
} from '../helpers/manifest-builder';
import { controlledFetch } from '../helpers/controlled-fetch';
import { resetRealmSharedDepTextCache } from '../helpers/realm-cache';

const ENTRY_URL = `${PUBLIC_PATH}assets/lifecycle.js`;

beforeEach(() => {
  resetRealmSharedDepTextCache();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetRealmSharedDepTextCache();
});

describe('acceptance: an attempt that ended starts no further request', () => {
  it('starts no request for the dependencies of a chunk whose text arrives after the attempt timed out', async () => {
    const net = controlledFetch();
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }), timeout: 1000 });
    const outcome = handler
      .load(buildEntry(buildManifest()), 'ext-late-text')
      .then(
        () => 'loaded',
        (error: unknown) => error,
      );

    await vi.advanceTimersByTimeAsync(0);
    expect(net.issued).toEqual([ENTRY_URL]);
    await vi.advanceTimersByTimeAsync(1000);
    const error = await outcome;
    expect(error).toBeInstanceOf(MfeLoadError);
    expect(String((error as Error).message)).toContain('timed out after 1000ms');

    // The abandoned fetch still completes, and its text names a dependency.
    net.ok(ENTRY_URL, 'import "./dep.js";\nexport default { mount() {}, unmount() {} };\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(net.issued).toEqual([ENTRY_URL]);
  });

  it('refuses a fetch of a failed attempt, issuing no request and publishing no entry', async () => {
    const net = controlledFetch();
    const handler = newHandler(ENTRY_BASE_ID, { errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy({ retries: 0 }) });
    const fetchSourceText: (url: string, ledger?: AttemptSourceTextLedger) => Promise<string> =
      Reflect.get(handler, 'fetchSourceText');
    const ledger = new AttemptSourceTextLedger();
    ledger.release();
    const url = `${PUBLIC_PATH}assets/late.js`;

    const refused = await fetchSourceText.call(handler, url, ledger).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(MfeLoadError);
    expect(refused).not.toBeInstanceOf(LoadTimeoutError);
    // The default strategy does not repeat a request refused for an ended attempt.
    const operation = vi.fn(() => Promise.reject(refused));
    await expect(
      new TransientRetryErrorsHandlingStrategy({ retries: 2, initialDelayMs: 1 }).execute(operation),
    ).rejects.toBe(refused);
    expect(operation).toHaveBeenCalledTimes(1);
    expect(net.issued).toEqual([]);
    // Nothing was published: a later attempt's request is its own.
    const later = fetchSourceText.call(handler, url, new AttemptSourceTextLedger());
    later.catch(() => undefined);
    expect(net.issued).toEqual([url]);
  });
});
