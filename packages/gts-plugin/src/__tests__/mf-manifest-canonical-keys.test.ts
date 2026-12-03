/**
 * Canonical-key enforcement by the manifest type (`cpt-frontx-algo-gts-type-provider-manifest-entry-types`,
 * `inst-me-formats`, `inst-me-if-invalid`; `cpt-frontx-algo-unit-format-contract-fetch-list-schema`,
 * `inst-emit-lazy-chunk-keys`, `inst-emit-lazy-key-validation`): every `exposes` key begins with
 * `./`, and every `lists` key and every `lazy` or `patterns` entry is a canonical key in the form
 * its position allows. Each case registers a candidate against the schema the real plugin
 * registers at construction; `register` throws on a schema failure.
 *
 * @cpt-algo:cpt-frontx-algo-gts-type-provider-manifest-entry-types:p1
 */
import { beforeEach, describe, expect, it } from 'vitest';
import lazyImportFixture from './fixtures/lazy-import-fixture.mfe-manifest.json';
import mfManifestSchema from '../frontx.mfes/schemas/mfe/mf_manifest.v1.json';
import { GtsPlugin } from '../plugin';
import { resetRealm } from './realm-support';

const MANIFEST_TYPE = 'gts.frontx.mfes.mfe.mf_manifest.v1~';
const ENTRY_MF_TYPE = 'gts.frontx.mfes.mfe.entry.v1~frontx.mfes.mfe.entry_mf.v1~';
const LAZY_PATTERN = mfManifestSchema.properties.lists.additionalProperties.properties.lazy.items.pattern;
const PATTERNS_PATTERN = mfManifestSchema.properties.lists.additionalProperties.properties.patterns.items.pattern;

type Obj = Record<string, unknown>;

let seq = 0;
let plugin: GtsPlugin;

beforeEach(() => {
  resetRealm();
  plugin = new GtsPlugin({ isolated: true });
});

const entryId = (): string => {
  const id = `${ENTRY_MF_TYPE}test.mfe.keys.e${seq++}.v1`;
  plugin.register({ id, requiredProperties: [], actions: [], domainActions: [] });
  return id;
};

const listOf = (over: Obj = {}): Obj => ({ units: [], ownChunks: [], ...over });

/** A manifest exposing `./lifecycle` with its list, `lists` extended by `lists`. */
const manifest = (lists: Obj = {}, exposes?: Obj): Obj => ({
  id: `${MANIFEST_TYPE}test.mfe.keys.m${seq++}.v1`,
  exposes: exposes ?? { './lifecycle': { entries: [entryId()], module: 'assets/lifecycle.js' } },
  metaData: { publicPath: 'https://app.example/mfe/' },
  units: [],
  lists: { './lifecycle': listOf(), ...lists },
});

/** The `Reason` line of the registration error `entity` raises. */
const reasonOf = (entity: Obj): string => {
  let message: string | undefined;
  try {
    plugin.register(entity);
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message, 'registration must be refused').toBeDefined();
  const reason = (message ?? '').split('\n').find((line) => line.startsWith('Reason: '));
  expect(reason).toBeDefined();
  return reason ?? '';
};

/** Refused as a property name: the error names the offending key. */
const refusesKey = (entity: Obj, key: string): void => {
  expect(reasonOf(entity)).toContain(`Invalid property name \`${key}\``);
  expect(plugin.validateInstance(entity.id as string).valid).toBe(false);
};

/** Refused as an array entry: the error names the entry and the pattern it violates. */
const refusesEntry = (entity: Obj, entry: string, pattern: string): void => {
  const reason = reasonOf(entity);
  expect(reason).toContain(`should match \`${pattern}\``);
  expect(reason).toContain(`but received \`${entry}\``);
};

const accepts = (entity: Obj): void => {
  expect(() => plugin.register(entity)).not.toThrow();
  expect(plugin.validateInstance(entity.id as string).valid).toBe(true);
};

// Each form the canonical-key grammar excludes in every position.
const OUTSIDE_THE_GRAMMAR: [string, string][] = [
  ['a leading ../', '../a.js'],
  ['a leading /', '/assets/a.js'],
  ['a . segment', 'assets/./a.js'],
  ['a .. segment', 'assets/../a.js'],
  ['an escaped dot segment', 'assets/%2E%2E/a.js'],
  ['an empty segment', 'assets//a.js'],
  ['an empty key', ''],
  ['a first segment holding a colon', 'a:b.js'],
  ['a ?', 'assets/a.js?v=1'],
  ['a #', 'assets/a.js#x'],
  ['a space', 'assets/a b.js'],
  ['a backslash', 'assets\\a.js'],
  ['an unencoded non-ASCII character', 'assets/é.js'],
  ['an unencoded "', 'assets/a"b.js'],
  ['an unencoded [', 'assets/a[1].js'],
  ['a lone %', 'assets/a%.js'],
  ['a malformed escape %zz', 'assets/%zz.js'],
  ['a truncated escape %C3%', 'assets/%C3%.js'],
  ['a lowercase escape', 'assets/%c3.js'],
  ['a scheme other than http(s)', 'ftp://h/a.js'],
  ['an uppercase scheme', 'HTTPS://cdn.example/a.js'],
  ['a missing //', 'https:a.js'],
  ['an empty host', 'https:///a.js'],
  ['an uppercase host', 'https://CDN.example/a.js'],
  ['an uppercase hexadecimal digit in a bracketed IPv6 host', 'http://[::A]/x.js'],
  ['a port that is not digits', 'https://cdn.example:x/a.js'],
  ['an absolute key with a ?', 'https://h/a.js?v=1'],
  ['an absolute key with a #', 'https://h/a.js#x'],
  ['userinfo', 'https://u@h/a.js'],
];

// A `lazy` or `patterns` entry is never an `exposes` key.
const EXPOSES_FORM: [string, string][] = [
  ['a leading ./', './assets/a.js'],
  ['an exposes key', './lifecycle'],
];

const CANONICAL: [string, string][] = [
  ['the relative key', 'assets/a-1.js'],
  ['the bare key', 'lodash'],
  ['the scoped bare key', '@scope/pkg/sub'],
  ['the percent-encoded key', 'assets/%C3%A9.js'],
  ['the key whose segments contain dots without being dot segments', 'assets/.hidden/a..b.js'],
  ['the key whose colon is outside its first segment', 'assets/a:b.js'],
  ['the absolute key with a path', 'https://cdn.example/x/a.js'],
  ['the http absolute key', 'http://cdn.example/a.js'],
  ['the absolute key with a port', 'http://cdn.example:8080/a.js'],
  ['the absolute key of a host root', 'https://cdn.example/'],
  ['the absolute key whose host holds an underscore', 'https://my_host/a.js'],
  ['the absolute key whose host is a bracketed IPv6 literal', 'http://[::1]/x.js'],
];

describe('exposes keys', () => {
  it('accepts the exposes key ./lifecycle', () => {
    accepts(manifest());
  });

  it('refuses an exposes key that does not begin with ./, naming the key', () => {
    const exposes = { lifecycle: { entries: [entryId()], module: 'assets/lifecycle.js' } };
    refusesKey(manifest({ lifecycle: listOf() }, exposes), 'lifecycle');
  });
});

describe('lists keys', () => {
  it.each(OUTSIDE_THE_GRAMMAR)('refuses a lists key with %s, naming the key', (_form, key) => {
    refusesKey(manifest({ [key]: listOf() }), key);
  });

  it.each(CANONICAL)('accepts %s %s', (_form, key) => {
    accepts(manifest({ [key]: listOf() }));
  });

  it('accepts a lists key ./unused that names no exposes entry', () => {
    accepts(manifest({ './unused': listOf() }));
  });
});

describe.each([
  ['lazy', LAZY_PATTERN],
  ['patterns', PATTERNS_PATTERN],
])('%s entries', (field, pattern) => {
  it.each([...EXPOSES_FORM, ...OUTSIDE_THE_GRAMMAR])(
    `refuses a ${field} entry with %s, naming the entry and the pattern`,
    (_form, key) => {
      refusesEntry(manifest({ './lifecycle': listOf({ [field]: ['assets/ok.js', key] }) }), key, pattern);
    }
  );

  it.each(CANONICAL)(`accepts as a ${field} entry %s %s`, (_form, key) => {
    accepts(manifest({ './lifecycle': listOf({ [field]: [key] }), [key]: listOf() }));
  });

  it(`accepts a ${field} entry that names no lists key`, () => {
    accepts(manifest({ './lifecycle': listOf({ [field]: ['assets/dangling.js'] }) }));
  });
});

describe('every accepted key together', () => {
  it('accepts a manifest holding every canonical key in lists, lazy and patterns, an absolute key in both arrays', () => {
    const keys = CANONICAL.map(([, key]) => key);
    const lists = Object.fromEntries(keys.map((key) => [key, listOf()]));
    accepts(
      manifest({
        ...lists,
        './lifecycle': listOf({ lazy: keys, patterns: keys }),
        './unused': listOf(),
      })
    );
  });

  it('accepts every key of a producer-emitted manifest', () => {
    const fixture = lazyImportFixture as Obj;
    const exposes = fixture.exposes as Record<string, Obj>;
    const lists = fixture.lists as Record<string, Obj>;
    const id = entryId();
    accepts({
      ...fixture,
      id: `${MANIFEST_TYPE}test.mfe.keys.fixture${seq++}.v1`,
      exposes: Object.fromEntries(Object.entries(exposes).map(([key, record]) => [key, { ...record, entries: [id] }])),
    });
    expect(Object.keys(lists).length).toBeGreaterThan(1);
  });
});
