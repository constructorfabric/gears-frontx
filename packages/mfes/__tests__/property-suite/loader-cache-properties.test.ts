/**
 * Property suite for the loader's source-text caches
 * (`src/handler/mfe-handler-mf/LruCache.ts`, `ByteBudgetLruCache.ts`): each
 * is run beside a plain reference model over arbitrary operation sequences.
 * Capacity (or byte budget) is never exceeded, and what is evicted is always
 * the least recently used entry.
 *
 * The reference models are written from the contract (the class docs and
 * `cpt-frontx-dod-mfe-isolation-realm-shared-dep-text-cache`), not from the
 * implementation's conditions.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LruCache } from '../../src/handler/mfe-handler-mf/LruCache';
import { ByteBudgetLruCache } from '../../src/handler/mfe-handler-mf/ByteBudgetLruCache';

const KEYS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;
const VALUES = [0, 1, 2, 3, 4] as const;

type LruOp =
  | { k: 'set'; key: string; value: number }
  | { k: 'get'; key: string }
  | { k: 'has'; key: string }
  | { k: 'delete'; key: string }
  | { k: 'pin'; pinned: number[] };

const lruOpArb: fc.Arbitrary<LruOp> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ k: fc.constant('set' as const), key: fc.constantFrom(...KEYS), value: fc.constantFrom(...VALUES) }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant('get' as const), key: fc.constantFrom(...KEYS) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('has' as const), key: fc.constantFrom(...KEYS) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant('delete' as const), key: fc.constantFrom(...KEYS) }) },
  // The predicate changes over time: refused values become evictable again.
  { weight: 1, arbitrary: fc.record({ k: fc.constant('pin' as const), pinned: fc.subarray([...VALUES]) }) }
);

describe('LruCache properties', () => {
  it('matches a reference LRU with an evictability predicate: evicts the least recently used evictable entry, exceeds capacity only while refused entries fill it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.subarray([...VALUES]),
        fc.array(lruOpArb, { maxLength: 60 }),
        (capacity, initiallyPinned, ops) => {
          // Values in `pinned` are refused for eviction; `pin` ops replace the set.
          let pinned = new Set<number>(initiallyPinned);
          const cache = new LruCache<string, number>(capacity, (value) => !pinned.has(value));
          // Reference: [key, value] pairs, least recently used first.
          let model: Array<[string, number]> = [];
          for (const op of ops) {
            const at = model.findIndex(([k]) => k === (op.k === 'pin' ? undefined : op.key));
            if (op.k === 'pin') {
              pinned = new Set(op.pinned);
            } else if (op.k === 'set') {
              cache.set(op.key, op.value);
              if (at !== -1) {
                // Replacing a held key adds no entry, so nothing is evicted.
                model.splice(at, 1);
              } else {
                // A new key must fit: make room by dropping the oldest evictable entries,
                // as many as needed; if the rest are all refused, the cache stays over capacity.
                const needed = Math.max(0, model.length - capacity + 1);
                let dropped = 0;
                model = model.filter(([, v]) => {
                  if (dropped < needed && !pinned.has(v)) { dropped++; return false; }
                  return true;
                });
              }
              model.push([op.key, op.value]);
              // Inserting a new key leaves the cache over capacity only when the other entries
              // that are refused for eviction already fill it. (Replacing a held key sheds
              // nothing, so a cache already over capacity stays so until the next new key.)
              if (at === -1 && model.length > capacity) {
                const refusedOthers = model.slice(0, -1).filter(([, v]) => pinned.has(v)).length;
                expect(refusedOthers).toBeGreaterThanOrEqual(capacity);
              }
            } else if (op.k === 'get') {
              expect(cache.get(op.key)).toBe(at === -1 ? undefined : model[at][1]);
              if (at !== -1) model.push(...model.splice(at, 1));
            } else if (op.k === 'has') {
              expect(cache.has(op.key)).toBe(at !== -1);
            } else {
              expect(cache.delete(op.key)).toBe(at !== -1);
              if (at !== -1) model = model.filter(([k]) => k !== op.key);
            }
            // `has` does not refresh, so it observes the retained set without disturbing recency.
            for (const key of KEYS) expect(cache.has(key)).toBe(model.some(([k]) => k === key));
          }
        }
      ),
      { numRuns: 400 }
    );
  });
});

describe('ByteBudgetLruCache properties', () => {
  type ByteOp =
    | { k: 'set'; key: string }
    | { k: 'setSettled'; key: string; text: string }
    | { k: 'fulfil'; pick: number; text: string }
    | { k: 'reject'; pick: number }
    | { k: 'get'; key: string }
    | { k: 'delete'; key: string };

  // An ordering bug only shows when the wrong victim is chosen, so the generator has to
  // keep the cache at its budget with several fetches open: texts are a sizeable fraction
  // of the budget, and their sizes differ so that a wrong victim changes the byte count.
  const textArb = fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: 1, max: 8 }).map((n) => 'x'.repeat(n)) },
    // Multi-byte and empty texts, and texts larger than a small budget.
    { weight: 1, arbitrary: fc.string({ unit: 'binary', maxLength: 8 }) }
  );
  const budgetArb = fc.oneof(
    { weight: 1, arbitrary: fc.integer({ min: 1, max: 5 }) },
    { weight: 6, arbitrary: fc.integer({ min: 8, max: 20 }) }
  );
  const byteOpArb: fc.Arbitrary<ByteOp> = fc.oneof(
    // `set` and `fulfil` dominate, and `fulfil` picks any open fetch, so settles
    // routinely arrive out of the order the fetches were issued in.
    { weight: 4, arbitrary: fc.record({ k: fc.constant('set' as const), key: fc.constantFrom(...KEYS) }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('setSettled' as const), key: fc.constantFrom(...KEYS), text: textArb }) },
    { weight: 5, arbitrary: fc.record({ k: fc.constant('fulfil' as const), pick: fc.nat(10), text: textArb }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('reject' as const), pick: fc.nat(10) }) },
    { weight: 2, arbitrary: fc.record({ k: fc.constant('get' as const), key: fc.constantFrom(...KEYS) }) },
    { weight: 1, arbitrary: fc.record({ k: fc.constant('delete' as const), key: fc.constantFrom(...KEYS) }) }
  );

  interface Deferred {
    readonly key: string;
    readonly promise: Promise<string>;
    readonly resolve: (text: string) => void;
    readonly reject: (error: Error) => void;
    settled: boolean;
  }

  function deferred(key: string): Deferred {
    let resolve!: (text: string) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<string>((res, rej) => { resolve = res; reject = rej; });
    return { key, promise, resolve, reject, settled: false };
  }

  // Lets the cache's fulfilment handler run before the next operation.
  async function settleMicrotasks(): Promise<void> {
    for (let i = 0; i < 4; i++) await Promise.resolve();
  }

  it('retained bytes never exceed the budget, in-flight and rejected entries hold no bytes, and eviction follows least-recent order of settling and use', async () => {
    const encoder = new TextEncoder();
    // Contract: an entry is in flight, rejected, or fulfilled. Only fulfilled entries hold bytes
    // (their UTF-8 length). On fulfilment: a text larger than the whole budget is evicted at once;
    // otherwise the entry becomes the most recently used and least recently used entries are
    // evicted until the retained bytes fit. An entry that holds no bytes cannot help the budget,
    // so it is never a victim. A settle for a promise that is no longer the key's current one
    // (re-set or deleted) changes nothing.
    interface Entry { key: string; promise: Promise<string>; bytes: number }

    await fc.assert(
      // `size: 'max'`: the default bias yields sequences too short to fill the budget.
      fc.asyncProperty(budgetArb, fc.array(byteOpArb, { maxLength: 40, size: 'max' }), async (budget, ops) => {
        const cache = new ByteBudgetLruCache(budget);
        let model: Entry[] = []; // least recently used first
        let evictions = 0;
        const issued: Deferred[] = [];

        const total = (): number => model.reduce((sum, e) => sum + e.bytes, 0);
        const put = (key: string, promise: Promise<string>): void => {
          model = model.filter((e) => e.key !== key);
          model.push({ key, promise, bytes: 0 });
        };
        const onFulfilled = (d: Deferred, text: string): void => {
          const entry = model.find((e) => e.key === d.key && e.promise === d.promise);
          if (entry === undefined) return;
          const bytes = encoder.encode(text).length;
          if (bytes > budget) {
            model = model.filter((e) => e !== entry);
            evictions++;
            return;
          }
          entry.bytes = bytes;
          model = [...model.filter((e) => e !== entry), entry];
          while (total() > budget) {
            const victim = model.find((e) => e.bytes > 0);
            if (victim === undefined) break;
            model = model.filter((e) => e !== victim);
            evictions++;
          }
        };

        for (const op of ops) {
          if (op.k === 'set') {
            const d = deferred(op.key);
            issued.push(d);
            cache.set(op.key, d.promise);
            put(op.key, d.promise);
          } else if (op.k === 'setSettled') {
            const d = deferred(op.key);
            cache.set(op.key, d.promise);
            put(op.key, d.promise);
            d.settled = true;
            d.resolve(op.text);
            await settleMicrotasks();
            onFulfilled(d, op.text);
          } else if (op.k === 'fulfil' || op.k === 'reject') {
            const open = issued.filter((d) => !d.settled);
            if (open.length === 0) continue;
            const d = open[op.pick % open.length];
            d.settled = true;
            if (op.k === 'fulfil') {
              d.resolve(op.text);
              await settleMicrotasks();
              onFulfilled(d, op.text);
            } else {
              d.reject(new Error('fetch failed'));
              await settleMicrotasks();
              // A rejection removes nothing and counts nothing: the caller's own callback
              // removes the mapping, not the cache.
            }
          } else if (op.k === 'get') {
            const got = cache.get(op.key);
            const entry = model.find((e) => e.key === op.key);
            expect(got).toBe(entry?.promise);
            if (entry !== undefined) model = [...model.filter((e) => e !== entry), entry];
          } else {
            const had = model.some((e) => e.key === op.key);
            expect(cache.delete(op.key)).toBe(had);
            model = model.filter((e) => e.key !== op.key);
          }
          const diagnostics = cache.getDiagnostics();
          expect(diagnostics.bytes).toBe(total());
          expect(diagnostics.bytes).toBeLessThanOrEqual(budget);
          expect(diagnostics.entries).toBe(model.length);
          expect(diagnostics.evictions).toBe(evictions);
        }
        // The cache has no `has`, and `get` refreshes recency, so which keys are retained
        // is probed only once the operations are over. Probing between them would rewrite
        // the order each time and hide any ordering bug that takes several steps to show.
        for (const key of KEYS) {
          expect(cache.get(key)).toBe(model.find((e) => e.key === key)?.promise);
        }
      }),
      { numRuns: 250 }
    );
  });
});
