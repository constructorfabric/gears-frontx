/**
 * The load's retry timeline under the handler's default options
 * (`cpt-frontx-algo-mfe-loading-attempt-timeout`, `inst-lto-per-attempt-budget`,
 * `cpt-frontx-algo-mfe-loading-default-failure-strategy`): three attempts, a
 * backoff of 1000 ms and then 2000 ms, and a fresh 30000 ms budget for every
 * attempt; only a transient failure is retried, and every other failure fails
 * the load at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  HttpStatusLoadError,
  LoadTimeoutError,
  MfeLoadError,
  NetworkLoadError,
} from '../../../errors';
import { TransientRetryErrorsHandlingStrategy } from '../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { newHandler } from './helpers/registered-manifest';
import {
  buildEntry,
  buildManifest,
  ENTRY_BASE_ID,
  PUBLIC_PATH,
} from './helpers/manifest-builder';
import { jsResponse } from './helpers/fetch-router';
import { resetRealmSharedDepTextCache } from './helpers/realm-cache';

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

/** The outcome of `load`, observed without leaving it unhandled while time advances. */
function settle<T>(promise: Promise<T>): { outcome: () => PromiseSettledResult<T> | undefined } {
  let result: PromiseSettledResult<T> | undefined;
  promise.then(
    (value) => {
      result = { status: 'fulfilled', value };
    },
    (reason: unknown) => {
      result = { status: 'rejected', reason };
    },
  );
  return { outcome: () => result };
}

describe('MfeHandlerMF default retry timeline', () => {
  it.each([
    ['a request that fails', NetworkLoadError, () => Promise.reject(new TypeError('connection refused'))],
    [
      'an answer with a transient status',
      HttpStatusLoadError,
      () => Promise.resolve(new Response('unavailable', { status: 503 })),
    ],
    [
      'a fetch that throws before returning a promise',
      NetworkLoadError,
      (): Promise<Response> => {
        throw new TypeError('invalid request');
      },
    ],
  ])('retries %s twice, after 1000 ms and then 2000 ms, and then fails the load', async (_label, errorClass, answer) => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => answer());
    const handler = newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy(),
    });
    const load = settle(handler.load(buildEntry(buildManifest()), 'ext-default-timeline'));

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(load.outcome()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(60000);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const outcome = load.outcome();
    expect(outcome?.status).toBe('rejected');
    expect(outcome?.status === 'rejected' && outcome.reason).toBeInstanceOf(errorClass);
  });

  it('races every attempt against its own 30000 ms budget and retries an expired one', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => new Promise<Response>(() => {}));
    const handler = newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy(),
    });
    const load = settle(handler.load(buildEntry(buildManifest()), 'ext-attempt-budget'));

    await vi.advanceTimersByTimeAsync(29999);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    // The first budget expires at 30000 ms; the retry follows 1000 ms later and
    // issues its own request instead of rejoining the abandoned attempt's.
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    // Its own fresh budget: it expires 30000 ms after it began, not with the first.
    await vi.advanceTimersByTimeAsync(29999);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(load.outcome()).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2001);
    expect(fetchSpy).toHaveBeenCalledTimes(3);

    await vi.advanceTimersByTimeAsync(30000);
    const outcome = load.outcome();
    expect(outcome?.status).toBe('rejected');
    const reason = outcome?.status === 'rejected' ? outcome.reason : undefined;
    expect(reason).toBeInstanceOf(LoadTimeoutError);
    expect((reason as LoadTimeoutError).budgetMs).toBe(30000);
    expect(String((reason as Error).message)).toContain('timed out after 30000ms');
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('fails a load decided by declared data at once, with no further attempt and no backoff', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    // A manifest with no list for the exposed module is manifest data.
    const manifest = buildManifest({ lists: {} });
    const handler = newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy(),
    });
    const load = settle(handler.load(buildEntry(manifest), 'ext-declared-data'));

    await vi.advanceTimersByTimeAsync(0);
    const outcome = load.outcome();
    expect(outcome?.status).toBe('rejected');
    expect(outcome?.status === 'rejected' && outcome.reason).toBeInstanceOf(MfeLoadError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fails an answer with a status a repeat cannot change at once, requesting the entry once', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsResponse('missing', false)));
    const handler = newHandler(ENTRY_BASE_ID);
    const load = settle(handler.load(buildEntry(buildManifest()), 'ext-not-found'));

    await vi.advanceTimersByTimeAsync(10000);
    const outcome = load.outcome();
    expect(outcome?.status).toBe('rejected');
    expect(outcome?.status === 'rejected' && outcome.reason).toBeInstanceOf(HttpStatusLoadError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('fails a response that is not the module at once instead of retrying it', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(jsResponse('<!doctype html><title>spa</title>')));
    const handler = newHandler(ENTRY_BASE_ID, {
      errorsHandlingStrategy: new TransientRetryErrorsHandlingStrategy(),
    });
    const load = settle(handler.load(buildEntry(buildManifest()), 'ext-html-answer'));

    await vi.advanceTimersByTimeAsync(0);
    expect(load.outcome()?.status).toBe('rejected');
    await vi.advanceTimersByTimeAsync(10000);
    expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual([ENTRY_URL]);
  });
});
