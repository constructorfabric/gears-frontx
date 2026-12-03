/**
 * A shared unit's location argument to `__frontx_lazy`: the location rules
 * applied to the raw argument, resolution against the calling unit's URL,
 * containment for a caller inside the shared base, and the key computed
 * against the shared base directory
 * (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-resolve-relative-path`,
 * `inst-lai-find-target-list`).
 */
import { describe, expect, it } from 'vitest';
import { SharedLazyTarget } from '../SharedLazyTarget';

const BASE = 'https://app.example/shared/';
const IN_BASE = `${BASE}lib/a.js`;

describe('SharedLazyTarget.resolve', () => {
  it.each([
    ['./b.js', IN_BASE, { url: `${BASE}lib/b.js`, key: 'lib/b.js' }],
    ['../b.js', IN_BASE, { url: `${BASE}b.js`, key: 'b.js' }],
    ['./locale/en.js', IN_BASE, { url: `${BASE}lib/locale/en.js`, key: 'lib/locale/en.js' }],
    ['./é.js', IN_BASE, { url: `${BASE}lib/%C3%A9.js`, key: 'lib/%C3%A9.js' }],
    ['https://cdn.example/x/a.js', IN_BASE, { url: 'https://cdn.example/x/a.js', key: 'https://cdn.example/x/a.js' }],
    [`${BASE}lib/c.js`, IN_BASE, { url: `${BASE}lib/c.js`, key: 'lib/c.js' }],
    ['./b.js', 'https://cdn.example/lib/a.js', { url: 'https://cdn.example/lib/b.js', key: 'https://cdn.example/lib/b.js' }],
    ['../../b.js', 'https://cdn.example/lib/a.js', { url: 'https://cdn.example/b.js', key: 'https://cdn.example/b.js' }],
    ['/shared/lib/b.js', IN_BASE, { url: `${BASE}lib/b.js`, key: 'lib/b.js' }],
    ['/x.js', 'https://cdn.example/lib/a.js', { url: 'https://cdn.example/x.js', key: 'https://cdn.example/x.js' }],
  ])('resolves %s from %s', (argument, caller, expected) => {
    expect(SharedLazyTarget.resolve(argument, caller, BASE)).toEqual(expected);
  });

  it('resolves a leading / inside a shared base that is the origin root', () => {
    const root = 'https://app.example/';
    expect(SharedLazyTarget.resolve('/x.js', `${root}lib/a.js`, root)).toEqual({
      url: `${root}x.js`,
      key: 'x.js',
    });
  });

  it.each(['https://[/x.js', 'http://', 'https://:80/x.js'])(
    'finds that %s resolves to no URL, which no key names',
    (argument) => {
      expect(SharedLazyTarget.resolve(argument, IN_BASE, BASE)).toEqual({
        unresolvable: 'does not parse as a URL',
      });
    },
  );

  it.each([
    ['../../b.js', IN_BASE, 'climbs out of the shared base'],
    ['../../shared-evil/b.js', IN_BASE, 'climbs out of the shared base'],
    ['/x.js', IN_BASE, 'climbs out of the shared base'],
    ['/shared/b.js/', IN_BASE, 'names a directory'],
    ['https:cdn.example/a.js', IN_BASE, 'has no // after its http(s) scheme'],
    ['//h/x.js', IN_BASE, 'protocol-relative'],
    ['./a b.js', IN_BASE, 'backslash, a space or a control character'],
    ['./a\\b.js', IN_BASE, 'backslash, a space or a control character'],
    ['./a\u0001.js', IN_BASE, 'backslash, a space or a control character'],
    ['./%2e%2e/b.js', IN_BASE, 'percent-encoded dot'],
    ['./a%2Eb.js', IN_BASE, 'percent-encoded dot'],
    ['ftp://h/x.js', IN_BASE, 'scheme other than http(s)'],
    ['data:text/javascript,1', IN_BASE, 'scheme other than http(s)'],
    ['https://cdn.example/dir/', IN_BASE, 'names a directory'],
    ['./', IN_BASE, 'names a directory'],
    ['./?v=1', IN_BASE, 'names a directory'],
    ['./#x', IN_BASE, 'names a directory'],
  ])('refuses %s from %s', (argument, caller, reason) => {
    const result = SharedLazyTarget.resolve(argument, caller, BASE);
    expect(result).toHaveProperty('refusal');
    expect((result as { refusal: string }).refusal).toContain(reason);
  });

  it('keys a target outside every grammar form as computed, leaving the lookup to find no list', () => {
    expect(SharedLazyTarget.resolve('./a[1].js', IN_BASE, BASE)).toEqual({
      url: `${BASE}lib/a[1].js`,
      key: 'lib/a[1].js',
    });
    expect(SharedLazyTarget.resolve('./b.js?v=1', IN_BASE, BASE)).toEqual({
      url: `${BASE}lib/b.js?v=1`,
      key: 'lib/b.js?v=1',
    });
  });
});

describe('SharedLazyTarget.keyOf', () => {
  it('is the rest after the base directory URL under it, the absolute href elsewhere', () => {
    expect(SharedLazyTarget.keyOf(`${BASE}lib/b.js`, BASE)).toBe('lib/b.js');
    expect(SharedLazyTarget.keyOf('https://app.example/sharedx/b.js', BASE)).toBe('https://app.example/sharedx/b.js');
    expect(SharedLazyTarget.keyOf(BASE, BASE)).toBe('');
  });
});
