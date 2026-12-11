/**
 * Shared-file asset URL validation for the `./unit-format` loading path.
 *
 * Resolves a shared-file `location` — a unit location — by one rule: an http(s) absolute URL of a file, or a path
 * resolved against the shared asset base — normalized to a directory
 * base — that stays under it and names a file. `MfeHandlerMF` and a host
 * driving the `./unit-loader` subpath apply the identical validation with
 * no hand-written URL logic
 * (`cpt-frontx-algo-unit-format-contract-loader-surface`); the rules
 * themselves are `SharedLocationRule`'s.
 *
 * One class per file (`runtime_style`); every member is static.
 *
 * @packageDocumentation
 * @internal
 */

import { ManifestDataLoadError } from '../../errors';
import { AssetBaseUrl } from './AssetBaseUrl';
import { SharedLocationRule } from './SharedLocationRule';

export class SharedAssetUrlResolver {
  protected constructor() {}

  /**
   * Resolve a shared-file `location` against `assetBase`. A leading '/'
   * resolves to the origin root, not under the base, so containment rejects
   * it unless the base is the origin root.
   * Protocol-relative `//host` spellings, non-http(s) schemes,
   * backslashes, spaces/control characters, percent-encoded dot segments
   * (`%2e%2e`), and `..` escapes fail the load before any fetch
   * (SEC-001), the error naming the rule the location breaks. The refusal
   * depends only on the manifest, so the error is not transient.
   */
  static resolve(location: string, assetBase: string, entryId: string): string {
    const rejection = (reason: string) =>
      new ManifestDataLoadError(
        `shared-file location "${String(location)}" is neither an http(s) ` +
          'URL of a file nor a file path that stays under the shared ' +
          `asset base location: it ${reason}.`,
        entryId,
      );
    const base = AssetBaseUrl.parse(assetBase);
    if (base === undefined) {
      throw rejection(`cannot be resolved against the base "${assetBase}", which is not a URL`);
    }
    // Always a directory base: containment is a path-prefix check, so the
    // base pathname must end with '/' or '/dir-evil/' would pass a
    // '/dir/' prefix test.
    const baseHref = AssetBaseUrl.directory(base);
    const judged = SharedLocationRule.judge(location, baseHref, baseHref, true);
    if ('url' in judged) return judged.url.href;
    throw rejection('refusal' in judged ? judged.refusal : judged.unresolvable);
  }
}
