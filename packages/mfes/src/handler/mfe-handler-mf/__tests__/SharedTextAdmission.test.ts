/**
 * `SharedTextAdmission`: a joined fetch that rejects is never the load's own
 * failure (the load waits on a replacement download if the cache holds one,
 * then issues its own request), and every entry the attempt joined, issued
 * or adopted as a replacement is recorded on its ledger.
 */
import { describe, expect, it, vi } from 'vitest';

import {
  HttpStatusLoadError,
  InvalidResponseLoadError,
  LoadTimeoutError,
  MfeLoadError,
  NetworkLoadError,
} from '../../../errors';
import { TransientRetryErrorsHandlingStrategy } from '../../errors-handling/TransientRetryErrorsHandlingStrategy';
import { SharedTextAdmission } from '../SharedTextAdmission';
import { AttemptSourceTextLedger } from '../AttemptSourceTextLedger';
import type { SharedDepTextCache } from '../RealmSharedDepTextCacheProvider';

const KEY = 'k';

function setup() {
  const map = new Map<string, Promise<string>>();
  const cache: SharedDepTextCache = map;
  const recorded: Array<{ key: string; promise: Promise<string> }> = [];
  const ledger = new AttemptSourceTextLedger();
  vi.spyOn(ledger, 'record').mockImplementation((_c, key, promise) => {
    recorded.push({ key, promise });
  });
  return { map, cache, ledger, recorded };
}

describe('SharedTextAdmission', () => {
  it('records the replacement entry another load published on the ledger', async () => {
    const { map, cache, ledger, recorded } = setup();
    const joinedPromise = Promise.reject<string>(new Error('first'));
    joinedPromise.catch(() => undefined);
    map.set(KEY, joinedPromise);
    const replacement = Promise.resolve('replacement');
    const admission = new SharedTextAdmission(cache, ledger);
    const fetchText = vi.fn(async () => 'own');
    const result = admission.admit(KEY, 'https://b.test/f.js', fetchText);
    // The issuer's eviction has run and another load published a replacement.
    map.delete(KEY);
    map.set(KEY, replacement);
    await expect(result).resolves.toBe('replacement');
    expect(fetchText).not.toHaveBeenCalled();
    expect(recorded.map((r) => r.promise)).toEqual([joinedPromise, replacement]);
  });

  it('issues its own fetch when no replacement exists and records it', async () => {
    const { map, cache, ledger, recorded } = setup();
    const joinedPromise = Promise.reject<string>(new Error('first'));
    joinedPromise.catch(() => undefined);
    map.set(KEY, joinedPromise);
    const admission = new SharedTextAdmission(cache, ledger);
    const result = admission.admit(KEY, 'https://b.test/f.js', async () => 'own');
    map.delete(KEY);
    await expect(result).resolves.toBe('own');
    expect(recorded).toHaveLength(2);
    expect(recorded[1].promise).toBe(map.get(KEY));
  });
});

describe('SharedTextAdmission — a load that has already failed', () => {
  it('retries nothing when the fetch it joined rejects', async () => {
    const { map, cache } = setup();
    const ledger = new AttemptSourceTextLedger();
    const joinedPromise = Promise.reject<string>(new Error('first'));
    joinedPromise.catch(() => undefined);
    map.set(KEY, joinedPromise);
    const fetchText = vi.fn(async () => 'own');
    const result = new SharedTextAdmission(cache, ledger).admit(KEY, 'https://b.test/f.js', fetchText);
    ledger.fail();
    map.delete(KEY);
    await expect(result).rejects.toThrow('first');
    expect(fetchText).not.toHaveBeenCalled();
  });

  it('publishes no in-flight entry on a miss', async () => {
    const { map, cache } = setup();
    const ledger = new AttemptSourceTextLedger();
    ledger.fail();
    const fetchText = vi.fn(async () => 'own');
    await expect(new SharedTextAdmission(cache, ledger).admit(KEY, 'https://b.test/f.js', fetchText)).rejects.toThrow(
      'load already failed',
    );
    expect(fetchText).not.toHaveBeenCalled();
    expect(map.has(KEY)).toBe(false);
  });

  it('keeps admitting after an attempt that succeeded: its lazy resolutions are not a failed load', async () => {
    const { map, cache } = setup();
    const ledger = new AttemptSourceTextLedger();
    ledger.settle();
    const fetchText = vi.fn(async () => 'own');
    await expect(new SharedTextAdmission(cache, ledger).admit(KEY, 'https://b.test/f.js', fetchText)).resolves.toBe('own');
    expect(map.has(KEY)).toBe(true);
  });

  it('answers from a resident entry with no new request', async () => {
    const { map, cache } = setup();
    map.set(KEY, Promise.resolve('resident'));
    const fetchText = vi.fn(async () => 'own');
    await expect(new SharedTextAdmission(cache).admit(KEY, 'https://b.test/f.js', fetchText)).resolves.toBe('resident');
    expect(fetchText).not.toHaveBeenCalled();
  });

  it('admits the text as fetched under the key, whatever its bytes', async () => {
    const { map, cache } = setup();
    const text = 'export const x = 1; // not what any digest says';
    await expect(new SharedTextAdmission(cache).admit(KEY, 'https://b.test/f.js', async () => text)).resolves.toBe(text);
    await expect(map.get(KEY)).resolves.toBe(text);
  });
});

describe('SharedTextAdmission — errors never cross loads', () => {
  it('has a third load issue its own request once the first two downloads fail', async () => {
    const { cache } = setup();
    const downloads: Array<{ reject: (e: Error) => void }> = [];
    const fetchFor = (label: string) =>
      vi.fn((url: string) => {
        void label;
        return new Promise<string>((_resolve, reject) => {
          downloads.push({ reject });
          void url;
        });
      });
    const first = fetchFor('first');
    const second = fetchFor('second');
    const third = fetchFor('third');
    const loadOne = new SharedTextAdmission(cache, new AttemptSourceTextLedger());
    const loadTwo = new SharedTextAdmission(cache, new AttemptSourceTextLedger());
    const loadThree = new SharedTextAdmission(cache, new AttemptSourceTextLedger());

    const outcomeOne = loadOne.admit(KEY, 'https://a.test/f.js', first).catch((e: unknown) => e);
    const outcomeTwo = loadTwo.admit(KEY, 'https://b.test/f.js', second).catch((e: unknown) => e);
    const outcomeThree = loadThree.admit(KEY, 'https://c.test/f.js', third).catch((e: unknown) => e);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();

    // The first download fails with an error of its own request's class.
    downloads[0].reject(new NetworkLoadError('first download', 'a', undefined, 'https://a.test/f.js'));
    await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(1));
    expect(third).not.toHaveBeenCalled();
    expect(await outcomeOne).toBeInstanceOf(NetworkLoadError);

    // The replacement download (the second load's own) fails too.
    downloads[1].reject(new HttpStatusLoadError('second download', 'b', undefined, 'https://b.test/f.js', 503));
    await vi.waitFor(() => expect(third).toHaveBeenCalledTimes(1));
    expect(third).toHaveBeenCalledWith('https://c.test/f.js');
    expect(await outcomeTwo).toBeInstanceOf(HttpStatusLoadError);

    // The third load fails only with the error of the request it issued.
    downloads[2].reject(new InvalidResponseLoadError('third download', 'c', undefined, 'https://c.test/f.js'));
    const error = await outcomeThree;
    expect(error).toBeInstanceOf(InvalidResponseLoadError);
    expect((error as InvalidResponseLoadError).url).toBe('https://c.test/f.js');
    expect(Reflect.get(error as object, Symbol.for('@gears-frontx/mfes:retryable-load-error:1'))).toBeUndefined();
  });

  it('raises a plain MfeLoadError instead of requesting once the load has failed', async () => {
    const { cache } = setup();
    const ledger = new AttemptSourceTextLedger();
    ledger.fail();
    const fetchText = vi.fn(async () => 'x');
    const error = await new SharedTextAdmission(cache, ledger)
      .admit(KEY, 'https://a.test/f.js', fetchText)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MfeLoadError);
    expect(error).not.toBeInstanceOf(LoadTimeoutError);
    const op = vi.fn(async () => {
      throw error;
    });
    await expect(new TransientRetryErrorsHandlingStrategy().execute(op)).rejects.toBe(error);
    expect(op).toHaveBeenCalledTimes(1);
    expect(fetchText).not.toHaveBeenCalled();
  });
});
