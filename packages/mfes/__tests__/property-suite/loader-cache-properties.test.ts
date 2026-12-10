/**
 * Property suite for the loader's source-text caches
 * (`src/handler/mfe-handler-mf/LruCache.ts`, `ByteBudgetLruCache.ts`): each
 * is run beside a plain reference model over arbitrary operation sequences.
 * Capacity (or byte budget) is never exceeded, and what is evicted is always
 * the least recently used entry.
 *
 * `FetchBudget` named in the pilot brief does not exist in the package, so no
 * in-flight-fetch property is written for it.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LruCache } from '../../src/handler/mfe-handler-mf/LruCache';
import { ByteBudgetLruCache } from '../../src/handler/mfe-handler-mf/ByteBudgetLruCache';

const KEYS = ['a', 'b', 'c', 'd', 'e', 'f'] as const;

type LruOp =
  | { k: 'set'; key: string; value: number }
  | { k: 'get'; key: string }
  | { k: 'has'; key: string }
  | { k: 'delete'; key: string };

const lruOpArb: fc.Arbitrary<LruOp> = fc.oneof(
  fc.record({ k: fc.constant('set' as const), key: fc.constantFrom(...KEYS), value: fc.nat(100) }),
  fc.record({ k: fc.constant('get' as const), key: fc.constantFrom(...KEYS) }),
  fc.record({ k: fc.constant('has' as const), key: fc.constantFrom(...KEYS) }),
  fc.record({ k: fc.constant('delete' as const), key: fc.constantFrom(...KEYS) })
);

describe('LruCache properties', () => {
  it('matches a reference LRU: never over capacity, evicts the least recently used, get refreshes recency', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5 }), fc.array(lruOpArb, { maxLength: 60 }), (capacity, ops) => {
        const cache = new LruCache<string, number>(capacity);
        // Reference: an array of [key, value], oldest first.
        let model: Array<[string, number]> = [];
        for (const op of ops) {
          const at = model.findIndex(([k]) => k === op.key);
          if (op.k === 'set') {
            cache.set(op.key, op.value);
            if (at !== -1) model.splice(at, 1);
            else if (model.length >= capacity) model.shift();
            model.push([op.key, op.value]);
          } else if (op.k === 'get') {
            const got = cache.get(op.key);
            expect(got).toBe(at === -1 ? undefined : model[at][1]);
            if (at !== -1) model.push(...model.splice(at, 1));
          } else if (op.k === 'has') {
            expect(cache.has(op.key)).toBe(at !== -1);
          } else {
            expect(cache.delete(op.key)).toBe(at !== -1);
            if (at !== -1) model = model.filter(([k]) => k !== op.key);
          }
          expect(model.length).toBeLessThanOrEqual(capacity);
          // `has` does not refresh, so it observes the retained set without disturbing recency.
          for (const key of KEYS) expect(cache.has(key)).toBe(model.some(([k]) => k === key));
        }
      }),
      { numRuns: 300 }
    );
  });
});

describe('ByteBudgetLruCache properties', () => {
  type ByteOp =
    | { k: 'set'; key: string; text: string }
    | { k: 'get'; key: string }
    | { k: 'delete'; key: string };

  const byteOpArb: fc.Arbitrary<ByteOp> = fc.oneof(
    fc.record({
      k: fc.constant('set' as const),
      key: fc.constantFrom(...KEYS),
      text: fc.string({ maxLength: 12 }),
    }),
    fc.record({ k: fc.constant('get' as const), key: fc.constantFrom(...KEYS) }),
    fc.record({ k: fc.constant('delete' as const), key: fc.constantFrom(...KEYS) })
  );

  it('settled bytes never exceed the budget, a text larger than the budget is never kept, and the oldest settled entry goes first', async () => {
    const encoder = new TextEncoder();
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 30 }), fc.array(byteOpArb, { maxLength: 40 }), async (budget, ops) => {
        const cache = new ByteBudgetLruCache(budget);
        let model: Array<[string, number]> = [];
        for (const op of ops) {
          const at = model.findIndex(([k]) => k === op.key);
          if (op.k === 'set') {
            cache.set(op.key, Promise.resolve(op.text));
            // Let the fulfilment handler account the bytes before the next operation.
            await Promise.resolve();
            await Promise.resolve();
            if (at !== -1) model.splice(at, 1);
            const bytes = encoder.encode(op.text).length;
            if (bytes <= budget) {
              model.push([op.key, bytes]);
              while (model.reduce((sum, [, b]) => sum + b, 0) > budget) {
                // Entries of zero bytes are never victims (the cache skips unaccounted entries).
                const victim = model.findIndex(([, b]) => b > 0);
                if (victim === -1) break;
                model.splice(victim, 1);
              }
            }
          } else if (op.k === 'get') {
            const hit = cache.get(op.key) !== undefined;
            expect(hit).toBe(at !== -1);
            if (at !== -1) model.push(...model.splice(at, 1));
          } else {
            expect(cache.delete(op.key)).toBe(at !== -1);
            model = model.filter(([k]) => k !== op.key);
          }
          const diagnostics = cache.getDiagnostics();
          expect(diagnostics.bytes).toBe(model.reduce((sum, [, b]) => sum + b, 0));
          expect(diagnostics.bytes).toBeLessThanOrEqual(budget);
          expect(diagnostics.entries).toBe(model.length);
        }
      }),
      { numRuns: 200 }
    );
  });
});
