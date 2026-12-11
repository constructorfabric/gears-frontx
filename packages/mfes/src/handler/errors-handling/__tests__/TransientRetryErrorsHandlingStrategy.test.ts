/**
 * The default errors handling strategy
 * (`cpt-frontx-algo-mfe-loading-default-failure-strategy`): defaults,
 * classification by class, delays, and `executeOptional`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EvaluationLoadError,
  HttpStatusLoadError,
  InvalidResponseLoadError,
  LoadTimeoutError,
  ManifestDataLoadError,
  ManifestProvisionLoadError,
  NetworkLoadError,
} from '../../../errors';
import { ErrorsHandlingStrategy } from '../ErrorsHandlingStrategy';
import { TransientRetryErrorsHandlingStrategy } from '../TransientRetryErrorsHandlingStrategy';

const ID = 'entry.v1';
const http = (status: number) =>
  new HttpStatusLoadError('status', ID, undefined, 'http://x/a.js', status);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TransientRetryErrorsHandlingStrategy', () => {
  it('is an ErrorsHandlingStrategy', () => {
    expect(new TransientRetryErrorsHandlingStrategy()).toBeInstanceOf(ErrorsHandlingStrategy);
  });

  it('resolves with the result of the operation without a repeat', async () => {
    const operation = vi.fn(() => Promise.resolve('ok'));
    await expect(new TransientRetryErrorsHandlingStrategy().execute(operation)).resolves.toBe('ok');
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('repeats twice by default, after 1000 ms and then 2000 ms, and then rejects with the last failure', async () => {
    const failure = new NetworkLoadError('down', ID, undefined, 'http://x/a.js');
    const operation = vi.fn(() => Promise.reject(failure));
    const done = new TransientRetryErrorsHandlingStrategy()
      .execute(operation)
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(0);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1999);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(operation).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60000);
    expect(operation).toHaveBeenCalledTimes(3);
    await expect(done).resolves.toBe(failure);
  });

  it('honours its options: retries, initial delay and backoff factor', async () => {
    const operation = vi.fn(() => Promise.reject(new LoadTimeoutError('slow', ID, undefined, 5)));
    const done = new TransientRetryErrorsHandlingStrategy({
      retries: 3,
      initialDelayMs: 100,
      backoffFactor: 3,
    })
      .execute(operation)
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(0);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(operation).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300);
    expect(operation).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(900);
    expect(operation).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(100000);
    expect(operation).toHaveBeenCalledTimes(4);
    await expect(done).resolves.toBeInstanceOf(LoadTimeoutError);
  });

  it('resolves when a repeat succeeds', async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new NetworkLoadError('down', ID, undefined, 'http://x/a.js'))
      .mockResolvedValueOnce('recovered');
    const done = new TransientRetryErrorsHandlingStrategy().execute(operation);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(done).resolves.toBe('recovered');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a network failure', () => new NetworkLoadError('down', ID, undefined, 'http://x/a.js')],
    ['an expired budget', () => new LoadTimeoutError('slow', ID, undefined, 5)],
    ['HTTP 408', () => http(408)],
    ['HTTP 429', () => http(429)],
    ['HTTP 500', () => http(500)],
    ['HTTP 503', () => http(503)],
  ])('repeats %s', async (_label, make) => {
    const operation = vi.fn(() => Promise.reject(make()));
    const done = new TransientRetryErrorsHandlingStrategy({ retries: 1, initialDelayMs: 10 })
      .execute(operation)
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10);
    expect(operation).toHaveBeenCalledTimes(2);
    await done;
  });

  it.each([
    ['HTTP 404', () => http(404)],
    ['HTTP 400', () => http(400)],
    ['an invalid response', () => new InvalidResponseLoadError('html', ID, undefined, 'http://x/a.js')],
    ['manifest data', () => new ManifestDataLoadError('bad', ID, undefined)],
    ['a manifest provision failure', () => new ManifestProvisionLoadError('bad', ID, undefined)],
    ['an evaluation failure', () => new EvaluationLoadError('bad', ID, undefined)],
    ['a plain error', () => new Error('other')],
    ['a value that is no error', () => 'text'],
  ])('fails %s at once, without a repeat or a delay', async (_label, make) => {
    const failure = make();
    const operation = vi.fn(() => Promise.reject(failure));
    await expect(new TransientRetryErrorsHandlingStrategy().execute(operation)).rejects.toBe(failure);
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it('lets a subclass change what counts as transient', async () => {
    class RepeatEverything extends TransientRetryErrorsHandlingStrategy {
      protected override isTransient(): boolean {
        return true;
      }
    }
    const operation = vi.fn(() => Promise.reject(new Error('any')));
    const done = new RepeatEverything({ retries: 1, initialDelayMs: 5 })
      .execute(operation)
      .catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5);
    expect(operation).toHaveBeenCalledTimes(2);
    await done;
  });

  describe('executeOptional', () => {
    it('resolves when the operation succeeds', async () => {
      const operation = vi.fn(() => Promise.resolve());
      await expect(new TransientRetryErrorsHandlingStrategy().executeOptional(operation)).resolves.toBeUndefined();
      expect(operation).toHaveBeenCalledTimes(1);
    });

    it('warns and resolves when the operation fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const operation = vi.fn(() => Promise.reject(new Error('other')));
      await expect(new TransientRetryErrorsHandlingStrategy().executeOptional(operation)).resolves.toBeUndefined();
      expect(operation).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('repeats a transient failure before it warns and resolves', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const operation = vi.fn(() =>
        Promise.reject(new NetworkLoadError('down', ID, undefined, 'http://x/a.js')),
      );
      const done = new TransientRetryErrorsHandlingStrategy({ retries: 1, initialDelayMs: 10 }).executeOptional(operation);
      await vi.advanceTimersByTimeAsync(10);
      await expect(done).resolves.toBeUndefined();
      expect(operation).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledTimes(1);
    });
  });
});
