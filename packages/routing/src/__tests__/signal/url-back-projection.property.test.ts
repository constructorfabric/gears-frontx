import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RoutingError } from '../../errors.js';
import { parseGrammar } from '../../grammar/parse.js';
import { serializeGrammar } from '../../grammar/serialize.js';
import { createRouteSignal } from '../../signal/route-signal.js';
import type {
  BackProjectionDelta,
  DomainKey,
  Entry,
  EntryInit,
  ExtensionToken,
  HistoryVerb,
  NavigationHistory,
  Param,
  SerializeInput,
} from '../../types/index.js';
import {
  DOMAIN_KEYS,
  FRESH_TOKENS,
  paramsArb,
  serializeInputArb,
} from './url-generators.js';

// FEATURE (route-ownership-signal) §3, "URL Back-Projection Helper Via
// Own-Key Rewrite" (cpt-frontx-algo-routing-route-ownership-signal-url-back-projection),
// and FEATURE (navigation-substrate) §3, Grammar Parse / Grammar Serialize.

// ---------------------------------------------------------------------------
// Grammar round trip — same generators as the frame property below.
// ---------------------------------------------------------------------------

// These properties run hundreds of synchronous cases; locally one took up to
// 4.7 s under load, close to vitest's 5 s default, so they get more room on
// slower CI runners. (routing sets no testTimeout of its own.)
const PROPERTY_TIMEOUT_MS = 30_000;

describe('grammar parse/serialize round trip (property)', () => {
  it('parse(serialize(x)) gives x back, with no warnings, and re-serializing is the identity', () => {
    fc.assert(
      fc.property(serializeInputArb, (input) => {
        const url = serializeGrammar(input);
        const parsed = parseGrammar(url);

        expect(parsed.shellSubroute).toBe(input.shellSubroute);
        expect(parsed.hash).toBe(input.hash === '' ? undefined : input.hash);
        expect(parsed.entries).toEqual(input.entries);
        expect(parsed.foreignSegments).toEqual(input.foreignSegments);
        // `screen=BAD;p=1` style foreign segments are reported as malformed; nothing else may warn.
        expect(parsed.warnings.every((warning) => warning.code === 'malformed-entry')).toBe(true);

        expect(serializeGrammar(parsed)).toBe(url);
      }),
      { numRuns: 300 },
    );
  }, PROPERTY_TIMEOUT_MS);
});

// ---------------------------------------------------------------------------
// Back-projection harness
// ---------------------------------------------------------------------------

interface Write {
  readonly verb: HistoryVerb;
  readonly url: string;
}

/** A history over a fixed URL that records every write instead of performing it. */
function recordingHistory(input: SerializeInput): { history: NavigationHistory; writes: Write[] } {
  const writes: Write[] = [];
  const url = serializeGrammar(input);
  const hashAt = url.indexOf('#');
  const beforeHash = hashAt === -1 ? url : url.slice(0, hashAt);
  const queryAt = beforeHash.indexOf('?');
  const location = {
    path: queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt),
    search: queryAt === -1 ? '' : beforeHash.slice(queryAt + 1),
    hash: hashAt === -1 ? '' : url.slice(hashAt + 1),
    position: 0,
  };
  const history: NavigationHistory = {
    location,
    subscribe: () => () => undefined,
    push: (path) => void writes.push({ verb: 'push', url: path }),
    replace: (path) => void writes.push({ verb: 'replace', url: path }),
    go: () => undefined,
  };
  return { history, writes };
}

type Operation = 'keep' | 'remove' | 'replace' | 'payload';

interface Case {
  readonly input: Required<SerializeInput>;
  readonly domainKey: DomainKey;
  readonly delta: BackProjectionDelta;
  readonly verb: HistoryVerb;
}

const asToken = (token: string): ExtensionToken => token as ExtensionToken;

/**
 * A valid delta for one domain key of a generated URL: every token appears
 * under at most one operation (a token under two is a spec gap — see the
 * characterisation tests below), replacements and additions use tokens no
 * entry carries so the composed list never duplicates one, `replaced` names
 * only tokens the key currently holds, and `reordered` is a permutation of
 * the survivors.
 */
const caseArb: fc.Arbitrary<Case> = serializeInputArb.chain((input) =>
  fc.constantFrom(...DOMAIN_KEYS).chain((domainKey) => {
    const own = input.entries.filter((entry) => entry.domainKey === domainKey);
    return fc
      .record({
        operations: fc.tuple(
          ...own.map(() => fc.constantFrom<Operation>('keep', 'remove', 'replace', 'payload')),
        ),
        fresh: fc.shuffledSubarray([...FRESH_TOKENS], { minLength: 0 }),
        addCount: fc.nat(3),
        freshParams: fc.array(paramsArb, { minLength: FRESH_TOKENS.length, maxLength: FRESH_TOKENS.length }),
        reorderKeys: fc.option(
          fc.array(fc.nat(), { minLength: own.length, maxLength: own.length }),
          { nil: undefined },
        ),
        cleared: fc.subarray<string>([...DOMAIN_KEYS, 'unrelated']),
        verb: fc.constantFrom<HistoryVerb>('push', 'replace'),
      })
      .map(({ operations, fresh, addCount, freshParams, reorderKeys, cleared, verb }) => {
        const removed: ExtensionToken[] = [];
        const replaced: { oldExtension: ExtensionToken; entry: EntryInit }[] = [];
        const payloadChanged: { extension: ExtensionToken; params: readonly Param[] }[] = [];
        let nextFresh = 0;
        const takeFresh = (): { extension: ExtensionToken; params: readonly Param[] } | undefined => {
          if (nextFresh >= fresh.length) return undefined;
          const token = fresh[nextFresh];
          const params = freshParams[FRESH_TOKENS.indexOf(token as (typeof FRESH_TOKENS)[number])];
          nextFresh += 1;
          return { extension: asToken(token), params };
        };

        const surviving: ExtensionToken[] = [];
        own.forEach((entry, index) => {
          const token = entry.extension;
          const operation = operations[index];
          if (operation === 'remove') {
            removed.push(token);
            return;
          }
          surviving.push(token);
          if (operation === 'replace') {
            const target = takeFresh();
            if (target !== undefined) replaced.push({ oldExtension: token, entry: target });
          } else if (operation === 'payload') {
            payloadChanged.push({ extension: token, params: [{ name: 'changed', value: String(index) }] });
          }
        });

        const added: EntryInit[] = [];
        for (let i = 0; i < addCount; i += 1) {
          const target = takeFresh();
          if (target !== undefined) added.push(target);
        }

        const delta: BackProjectionDelta = {
          ...(added.length > 0 && { added }),
          ...(removed.length > 0 && { removed }),
          ...(replaced.length > 0 && { replaced }),
          ...(payloadChanged.length > 0 && { payloadChanged }),
          ...(reorderKeys !== undefined && {
            reordered: surviving
              .map((token, index) => ({ token, key: reorderKeys[index] }))
              .sort((a, b) => a.key - b.key)
              .map(({ token }) => token),
          }),
          ...(cleared.length > 0 && { clearedDomainKeys: cleared as DomainKey[] }),
        };
        return { input, domainKey: domainKey as DomainKey, delta, verb };
      });
  }),
);

/** The URL the helper must write, computed independently from the delta's meaning. */
function expectedEntries({ input, domainKey, delta }: Case): Entry[] {
  const cleared = new Set((delta.clearedDomainKeys ?? []).filter((key) => key !== domainKey));
  const removed = new Set(delta.removed ?? []);
  const replacedBy = new Map((delta.replaced ?? []).map((pair) => [pair.oldExtension, pair.entry]));
  const payloadBy = new Map((delta.payloadChanged ?? []).map((pair) => [pair.extension, pair.params]));

  const ownCurrent = input.entries.filter((entry) => entry.domainKey === domainKey);
  const transformed = new Map<string, Entry>();
  for (const entry of ownCurrent) {
    const replacement = replacedBy.get(entry.extension);
    transformed.set(
      entry.extension,
      replacement !== undefined
        ? { domainKey, extension: replacement.extension, params: replacement.params }
        : { ...entry, params: payloadBy.get(entry.extension) ?? entry.params },
    );
  }
  const survivorTokens =
    delta.reordered ?? ownCurrent.filter((entry) => !removed.has(entry.extension)).map((entry) => entry.extension);
  const survivors = survivorTokens.map((token) => transformed.get(token) as Entry);

  const expected: Entry[] = [];
  let nextSurvivor = 0;
  for (const entry of input.entries) {
    if (entry.domainKey === domainKey) {
      if (!removed.has(entry.extension)) {
        expected.push(survivors[nextSurvivor]);
        nextSurvivor += 1;
      }
    } else if (!cleared.has(entry.domainKey)) {
      expected.push(entry);
    }
  }
  for (const added of delta.added ?? []) {
    expected.push({ domainKey, extension: added.extension, params: added.params });
  }
  return expected;
}

describe('url back-projection frame property', () => {
  it('writes exactly once with the caller\'s verb and changes only what the delta names', () => {
    fc.assert(
      fc.property(caseArb, (testCase) => {
        const { input, domainKey, delta, verb } = testCase;
        const { history, writes } = recordingHistory(input);

        createRouteSignal(history).backProjectEntries(domainKey, delta, verb);

        expect(writes).toHaveLength(1);
        expect(writes[0].verb).toBe(verb);
        const written = parseGrammar(writes[0].url);

        // Foreign segments, pathname and hash pass through unchanged.
        expect(written.foreignSegments).toEqual(input.foreignSegments);
        expect(written.shellSubroute).toBe(input.shellSubroute);
        expect(written.hash).toBe(input.hash === '' ? undefined : input.hash);

        // Entries under keys the delta does not name: identical and in the same relative order.
        const named = new Set<string>([domainKey, ...(delta.clearedDomainKeys ?? [])]);
        const untouched = (entries: readonly Entry[]): readonly Entry[] =>
          entries.filter((entry) => !named.has(entry.domainKey));
        expect(untouched(written.entries)).toEqual(untouched(input.entries));

        // Structural reset: every entry under a cleared key (other than the caller's own) is gone.
        for (const key of delta.clearedDomainKeys ?? []) {
          if (key !== domainKey) {
            expect(written.entries.some((entry) => entry.domainKey === key)).toBe(false);
          }
        }

        // Own-key survivors keep their positions among the full list, additions land at the end.
        expect(written.entries).toEqual(expectedEntries(testCase));
      }),
      { numRuns: 400 },
    );
  }, PROPERTY_TIMEOUT_MS);

  it('writes nothing when the input is rejected', () => {
    // One corruption applied on top of an otherwise valid case: a token that is
    // not a `name`, a reorder that is not a permutation of the survivors, a
    // replacement of a token the key does not hold, or an invalid domain key.
    const corruptionArb = fc.constantFrom<(delta: BackProjectionDelta) => { domainKey?: string; delta: BackProjectionDelta }>(
      (delta) => ({ delta: { ...delta, added: [...(delta.added ?? []), { extension: asToken('Bad'), params: [] }] } }),
      (delta) => ({ delta: { ...delta, removed: [...(delta.removed ?? []), asToken('1x')] } }),
      (delta) => ({ delta: { ...delta, payloadChanged: [...(delta.payloadChanged ?? []), { extension: asToken(''), params: [] }] } }),
      (delta) => ({
        delta: { ...delta, replaced: [...(delta.replaced ?? []), { oldExtension: asToken('a'), entry: { extension: asToken('N_'), params: [] } }] },
      }),
      (delta) => ({ delta: { ...delta, reordered: [...(delta.reordered ?? []), asToken('Bad')] } }),
      (delta) => ({ delta: { ...delta, clearedDomainKeys: [...(delta.clearedDomainKeys ?? []), 'Bad' as DomainKey] } }),
      (delta) => ({ delta: { ...delta, reordered: [asToken('zz')] } }),
      (delta) => ({
        delta: { ...delta, replaced: [...(delta.replaced ?? []), { oldExtension: asToken('zz'), entry: { extension: asToken('n9'), params: [] } }] },
      }),
      (delta) => ({ domainKey: 'Not A Key', delta }),
    );

    fc.assert(
      fc.property(caseArb, corruptionArb, fc.constantFrom<HistoryVerb>('push', 'replace'), (testCase, corrupt, verb) => {
        const { history, writes } = recordingHistory(testCase.input);
        const corrupted = corrupt(testCase.delta);

        expect(() =>
          createRouteSignal(history).backProjectEntries((corrupted.domainKey ?? testCase.domainKey) as DomainKey, corrupted.delta, verb),
        ).toThrow(RoutingError);
        expect(writes).toEqual([]);
      }),
      { numRuns: 300 },
    );
  }, PROPERTY_TIMEOUT_MS);
});

// ---------------------------------------------------------------------------
// A delta naming one token under two operations: the FEATURE does not specify
// which operation takes precedence, and has no tracking issue. These pin what
// the implementation currently does so a change is deliberate (see the BackProjectionDelta doc comment in types/index.ts).
// ---------------------------------------------------------------------------

describe('url back-projection — one token under two operations (spec gap, current behaviour)', () => {
  const input: Required<SerializeInput> = {
    shellSubroute: '/en',
    hash: undefined,
    entries: [{ domainKey: 'screen' as DomainKey, extension: asToken('a'), params: [] }],
    foreignSegments: [],
  };
  const project = (delta: BackProjectionDelta): string[] => {
    const { history, writes } = recordingHistory(input);
    createRouteSignal(history).backProjectEntries('screen' as DomainKey, delta, 'push');
    return writes.map((write) => write.url);
  };

  it('replaced wins over removed', () => {
    expect(
      project({ removed: [asToken('a')], replaced: [{ oldExtension: asToken('a'), entry: { extension: asToken('n1'), params: [] } }] }),
    ).toEqual(['/en?screen=n1']);
  });

  it('removed wins over payloadChanged', () => {
    expect(project({ removed: [asToken('a')], payloadChanged: [{ extension: asToken('a'), params: [{ name: 'x', value: '1' }] }] })).toEqual(['/en']);
  });

  it('added naming a surviving token fails late, in serialize, and writes nothing', () => {
    const { history, writes } = recordingHistory(input);
    expect(() =>
      createRouteSignal(history).backProjectEntries('screen' as DomainKey, { added: [{ extension: asToken('a'), params: [] }] }, 'push'),
    ).toThrow(RoutingError);
    expect(writes).toEqual([]);
  });
});
