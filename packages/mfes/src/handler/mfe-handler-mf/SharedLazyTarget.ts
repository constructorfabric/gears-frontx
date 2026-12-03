/**
 * The target of a location argument passed to `__frontx_lazy` by a shared
 * unit — a list item — and the key its fetch list is held under
 * (`cpt-frontx-algo-mfe-loading-lazy-import-abi`,
 * `inst-lai-resolve-relative-path`, `inst-lai-find-target-list`).
 *
 * The argument is a shared-unit location and is held to the location rules
 * of `inst-md-resolve-location` (`SharedLocationRule`), a leading `/`
 * included, their character checks applied to the raw argument as written.
 * A relative argument resolves against the URL of the calling unit; one
 * from a unit inside the shared base must not reach a target outside it.
 * The key is the target's serialized URL relative to the shared base
 * directory when it lies under it, else its absolute `href`.
 *
 * One class per file (`runtime_style`); every member is static.
 *
 * @packageDocumentation
 * @internal
 */

import { SharedLocationRule } from './SharedLocationRule';

/**
 * A resolved target — its URL and its list key —, the reason it is refused,
 * or the reason it resolves to no URL and so cannot be keyed.
 */
export type SharedLazyTargetResolution =
  | { readonly url: string; readonly key: string }
  | { readonly refusal: string }
  | { readonly unresolvable: string };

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
    // Containment holds only for a caller inside the shared base; a unit
    // located by an absolute URL outside it resolves against its own URL.
    const judged = SharedLocationRule.judge(
      argument,
      callerUrl,
      sharedBase,
      callerUrl.startsWith(sharedBase),
    );
    if (!('url' in judged)) return judged;
    const url = judged.url.href;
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
