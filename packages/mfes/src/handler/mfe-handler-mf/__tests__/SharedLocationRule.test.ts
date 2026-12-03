/**
 * The location rules of a shared-unit location, spelled once for the
 * declared unit locations (`SharedAssetUrlResolver`) and the location
 * arguments of a shared unit's lazy call (`SharedLazyTarget`)
 * (`cpt-frontx-algo-mfe-loading-manifest-discovery`, `inst-md-resolve-location`;
 * `cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-resolve-relative-path`).
 */
import { describe, expect, it } from 'vitest';
import { MfeLoadError } from '../../../errors';
import { SharedAssetUrlResolver } from '../SharedAssetUrlResolver';
import { SharedLocationRule } from '../SharedLocationRule';

const BASE = 'https://app.example/shared/';
const ROOT = 'https://app.example/';

describe('SharedLocationRule.judge', () => {
  it.each([
    ['lib/a.js', BASE, `${BASE}lib/a.js`],
    ['lib/../a.js', BASE, `${BASE}a.js`],
    ['/x.js', ROOT, `${ROOT}x.js`],
    ['https://cdn.example/a.js', BASE, 'https://cdn.example/a.js'],
  ])('names the file %s resolves to against %s', (location, base, href) => {
    const judged = SharedLocationRule.judge(location, base, base, true);
    expect('url' in judged && judged.url.href).toBe(href);
  });

  it.each([
    [42, 'is not a string'],
    ['lib/a b.js', 'carries a backslash, a space or a control character'],
    ['lib/a\\b.js', 'carries a backslash, a space or a control character'],
    ['lib/%2e%2e/a.js', 'carries a percent-encoded dot'],
    ['//cdn.example/a.js', 'is protocol-relative'],
    ['ftp://cdn.example/a.js', 'names a scheme other than http(s)'],
    ['a:b.js', 'names a scheme other than http(s)'],
    ['https:cdn.example/a.js', 'has no // after its http(s) scheme'],
    ['https://cdn.example/dir/', 'names a directory rather than a file'],
    ['?v=1', 'names a directory rather than a file'],
    ['', 'names a directory rather than a file'],
    ['../a.js', 'climbs out of the shared base'],
    ['/x.js', 'climbs out of the shared base'],
  ])('refuses %s, naming the rule it breaks', (location, refusal) => {
    expect(SharedLocationRule.judge(location, BASE, BASE, true)).toEqual({ refusal });
  });

  it('applies no containment test when not asked to', () => {
    const judged = SharedLocationRule.judge('/x.js', BASE, BASE, false);
    expect('url' in judged && judged.url.href).toBe(`${ROOT}x.js`);
  });

  it.each(['http://', 'https://[', 'https://:80/a.js'])('finds that %s does not parse as a URL', (location) => {
    expect(SharedLocationRule.judge(location, BASE, BASE, true)).toEqual({
      unresolvable: 'does not parse as a URL',
    });
  });
});

describe('SharedAssetUrlResolver.resolve', () => {
  it('names the rule a refused location breaks, and the location and the entry', () => {
    const error = (() => {
      try {
        SharedAssetUrlResolver.resolve('/x.js', BASE, 'entry-1');
      } catch (thrown) {
        return thrown;
      }
      return undefined;
    })();
    expect(error).toBeInstanceOf(MfeLoadError);
    expect((error as Error).message).toContain('shared-file location "/x.js"');
    expect((error as Error).message).toContain('it climbs out of the shared base');
    expect((error as Error).message).toContain('entry-1');
  });

  it('accepts a leading / when the base is the origin root', () => {
    expect(SharedAssetUrlResolver.resolve('/x.js', ROOT, 'entry-1')).toBe(`${ROOT}x.js`);
  });

  it('refuses a location of a base that is not a URL', () => {
    expect(() => SharedAssetUrlResolver.resolve('a.js', 'not a url', 'entry-1')).toThrow(
      'which is not a URL',
    );
  });
});
