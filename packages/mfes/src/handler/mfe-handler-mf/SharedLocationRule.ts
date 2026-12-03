/**
 * The location rules of a shared-unit location
 * (`cpt-frontx-algo-mfe-loading-manifest-discovery`, `inst-md-resolve-location`),
 * spelled once: `SharedAssetUrlResolver` judges every declared unit location
 * with them and `SharedLazyTarget` judges every location argument a shared
 * unit passes to `__frontx_lazy`
 * (`cpt-frontx-algo-mfe-loading-lazy-import-abi`, `inst-lai-resolve-relative-path`).
 *
 * One class per file (`runtime_style`); every member is static.
 *
 * @packageDocumentation
 * @internal
 */

import { AssetBaseUrl } from './AssetBaseUrl';

/**
 * The judgement of a shared-unit location: the URL it names, the reason the
 * rules refuse it, or the reason it resolves to no URL at all.
 */
export type SharedLocationJudgement =
  | { readonly url: URL }
  | { readonly refusal: string }
  | { readonly unresolvable: string };

export class SharedLocationRule {
  protected constructor() {}

  /**
   * Judge `location` as a shared-unit location. The character checks read
   * the location as written, before URL parsing encodes or drops anything.
   * An absolute http(s) URL names itself and is exempt only from the
   * stay-inside-the-base test. Any other location resolves against `from`;
   * when `contained`, its target must lie under `base`, a directory URL
   * ending with '/', so a `..` segment or a leading '/' that leaves `base`
   * climbs out of it — a leading '/' resolves against the origin root, so it
   * stays inside only a base that is the origin root.
   */
  static judge(
    location: unknown,
    from: string,
    base: string,
    contained: boolean,
  ): SharedLocationJudgement {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-location
    if (typeof location !== 'string') {
      return { refusal: 'is not a string' };
    }
    if (AssetBaseUrl.hasUnsafeCharacter(location)) {
      return { refusal: 'carries a backslash, a space or a control character' };
    }
    if (/%2e/i.test(location)) {
      return { refusal: 'carries a percent-encoded dot' };
    }
    if (location.startsWith('//')) {
      return { refusal: 'is protocol-relative' };
    }
    if (AssetBaseUrl.hasScheme(location)) {
      if (!/^https?:/i.test(location)) {
        return { refusal: 'names a scheme other than http(s)' };
      }
      if (!/^https?:\/\//i.test(location)) {
        return { refusal: 'has no // after its http(s) scheme' };
      }
      const absolute = AssetBaseUrl.parse(location);
      if (absolute === undefined) {
        return { unresolvable: 'does not parse as a URL' };
      }
      return SharedLocationRule.file(absolute);
    }
    const url = AssetBaseUrl.parse(location, from);
    if (url === undefined) {
      return { unresolvable: 'does not resolve to a URL' };
    }
    const named = SharedLocationRule.file(url);
    if ('url' in named && contained && !url.href.startsWith(base)) {
      return { refusal: 'climbs out of the shared base' };
    }
    return named;
    // @cpt-end:cpt-frontx-algo-mfe-loading-manifest-discovery:p1:inst-md-resolve-location
  }

  /** `url` when it names a file, the refusal of a directory otherwise. */
  private static file(url: URL): SharedLocationJudgement {
    return url.pathname.endsWith('/')
      ? { refusal: 'names a directory rather than a file' }
      : { url };
  }
}
