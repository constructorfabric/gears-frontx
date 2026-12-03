/**
 * The target of a location argument passed to `__frontx_lazy` by a shared
 * unit — a list item — and the key its fetch list is held under
 * (`cpt-frontx-algo-mfe-loading-lazy-import-abi`,
 * `inst-lai-resolve-relative-path`, `inst-lai-find-target-list`).
 *
 * The argument is a shared-unit location and is held to the location rules
 * of `inst-md-resolve-location`, their character checks applied to the raw
 * argument as written. A relative argument resolves against the URL of the
 * calling unit; one from a unit inside the shared base must not reach a
 * target outside it. The key is the target's serialized URL relative to the
 * shared base directory when it lies under it, else its absolute `href`.
 *
 * One class per file (`runtime_style`); every member is static.
 *
 * @packageDocumentation
 * @internal
 */

import { AssetBaseUrl } from './AssetBaseUrl';
import { SharedAssetUrlResolver } from './SharedAssetUrlResolver';

/** A resolved target — its URL and its list key — or the reason it is refused. */
export type SharedLazyTargetResolution =
  | { readonly url: string; readonly key: string }
  | { readonly refusal: string };

export class SharedLazyTarget {
  protected constructor() {}

  /**
   * Resolve a shared unit's location argument — one beginning with `./`,
   * `../` or `/`, or with a URL scheme — called by the unit at `callerUrl`,
   * against the shared base directory `sharedBase` (a resolved base ending
   * with `/`).
   */
  static resolve(
    argument: string,
    callerUrl: string,
    sharedBase: string,
  ): SharedLazyTargetResolution {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-relative-path
    // The character checks of the location rules read the argument as
    // written, before URL parsing encodes or drops anything.
    if (AssetBaseUrl.hasUnsafeCharacter(argument)) {
      return { refusal: 'carries a backslash, a space or a control character' };
    }
    if (/%2e/i.test(argument)) {
      return { refusal: 'carries a percent-encoded dot' };
    }
    if (argument.startsWith('//')) {
      return { refusal: 'is protocol-relative' };
    }
    if (argument.startsWith('/')) {
      return { refusal: 'has a leading /' };
    }
    let url: string;
    if (AssetBaseUrl.hasScheme(argument)) {
      // An absolute URL resolves to itself under the shared-unit location
      // rules, exempt only from the stay-inside-the-base test.
      try {
        url = SharedAssetUrlResolver.resolve(argument, sharedBase, '');
      } catch {
        return { refusal: 'names a scheme other than http(s) or names a directory' };
      }
    } else {
      const target = AssetBaseUrl.parse(argument, callerUrl);
      if (target === undefined) {
        return { refusal: 'does not resolve to a URL' };
      }
      if (target.pathname.endsWith('/')) {
        return { refusal: 'names a directory rather than a file' };
      }
      // Containment holds only for a caller inside the shared base; a unit
      // located by an absolute URL outside it resolves against its own URL.
      if (callerUrl.startsWith(sharedBase) && !target.href.startsWith(sharedBase)) {
        return { refusal: 'climbs out of the shared base' };
      }
      url = target.href;
    }
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-resolve-relative-path
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
    return { url, key: SharedLazyTarget.keyOf(url, sharedBase) };
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
  }

  /**
   * The list key of a target URL: the rest of its serialized form after the
   * base directory URL `base` when it begins with it, else the absolute
   * `href`. A key outside the canonical-key grammar matches no list.
   */
  static keyOf(href: string, base: string): string {
    // @cpt-begin:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
    return href.startsWith(base) ? href.slice(base.length) : href;
    // @cpt-end:cpt-frontx-algo-mfe-loading-lazy-import-abi:p1:inst-lai-find-target-list
  }
}
