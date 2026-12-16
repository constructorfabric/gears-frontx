// Shared fast-check generators for the grammar round-trip property and the
// URL back-projection frame property. Not a test file: imported only by the
// `*.property.test.ts` suites next to it.
import fc from 'fast-check';
import type { Entry, Param, SerializeInput } from '../../types/index.js';

/** Domain keys the generated URLs and deltas draw from — few, so collisions and cross-key interleaving are common. */
export const DOMAIN_KEYS = ['screen', 'sheet', 'widgets', 'panel'] as const;
/** Extension tokens existing entries use; additions and replacements draw from `FRESH_TOKENS` instead so no generated URL or delta duplicates a token under one key. */
export const EXISTING_TOKENS = ['a', 'b', 'c', 'd', 'e'] as const;
export const FRESH_TOKENS = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6'] as const;

function isWellFormed(text: string): boolean {
  try {
    encodeURIComponent(text); // throws URIError on a lone surrogate
    return true;
  } catch {
    return false;
  }
}

const valueUnitArb = fc.oneof(
  { weight: 6, arbitrary: fc.constantFrom(...Array.from('abz019 ;=&%#+/?é€😀-_.~')) },
  // A lone surrogate is not text a URL can carry: the percent codec (rightly) replaces it, so it would only test the generator.
  { weight: 1, arbitrary: fc.string({ unit: 'grapheme', minLength: 1, maxLength: 1 }).filter(isWellFormed) },
);

const paramValueArb = fc.string({ unit: valueUnitArb, maxLength: 6 });
const paramNameArb = fc.string({ unit: valueUnitArb, minLength: 1, maxLength: 5 });

export const paramsArb: fc.Arbitrary<readonly Param[]> = fc
  .uniqueArray(paramNameArb, { maxLength: 3 })
  .chain((names) =>
    fc.tuple(...names.map((name) => paramValueArb.map((value): Param => ({ name, value })))),
  );

/** Foreign query segments: a head that is not a valid domain key (so never an entry), or an entry-shaped one with an invalid token. */
const foreignSegmentArb = fc.oneof(
  fc
    .tuple(
      fc.stringMatching(/^[A-Z_][A-Za-z0-9_]{0,5}$/),
      fc.option(fc.stringMatching(/^[A-Za-z0-9]{0,5}$/), { nil: undefined }),
    )
    .map(([head, value]) => (value === undefined ? head : `${head}=${value}`)),
  fc.constantFrom('screen=BAD;p=1', 'sheet=Bad_Token;q'),
);

const shellSubrouteArb = fc
  .array(fc.stringMatching(/^[a-z0-9._~-]{1,5}$/), { maxLength: 3 })
  .map((segments) => `/${segments.join('/')}`);

const hashArb = fc.option(fc.stringMatching(/^[A-Za-z0-9?&=;/-]{1,6}$/), { nil: undefined });

/** A distinct (domainKey, extension) pair per entry, as the grammar requires. */
const entriesArb: fc.Arbitrary<readonly Entry[]> = fc
  .uniqueArray(
    fc.tuple(fc.constantFrom(...DOMAIN_KEYS), fc.constantFrom(...EXISTING_TOKENS)),
    { maxLength: 8, selector: ([key, token]) => `${key}/${token}` },
  )
  .chain((pairs) =>
    fc.tuple(
      ...pairs.map(([domainKey, extension]) =>
        paramsArb.map((params): Entry => ({
          domainKey: domainKey as Entry['domainKey'],
          extension: extension as Entry['extension'],
          params,
        })),
      ),
    ),
  );

/** A valid serialize input: everything a parse of its own output must give back. */
export const serializeInputArb: fc.Arbitrary<Required<SerializeInput>> = fc.record({
  shellSubroute: shellSubrouteArb,
  hash: hashArb,
  entries: entriesArb,
  foreignSegments: fc.array(foreignSegmentArb, { maxLength: 3 }),
});
