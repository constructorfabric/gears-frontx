/**
 * Per-handler shared-dependency load diagnostics accumulator.
 *
 * Writes, for each load one handler serves, the per-load summary
 * carrying bytes fetched and realm cache totals. One class per file
 * (`runtime_style`).
 *
 * @packageDocumentation
 * @internal
 */

import type { SharedDepTextCache } from './RealmSharedDepTextCacheProvider';

export class LoadDiagnosticsAccumulator {
  /**
   * The per-load diagnostic, written once for the load at `console.debug`
   * level: the bytes this load itself fetched and the realm cache's held
   * bytes, entry count, budget and evictions, read through the cache's
   * `getDiagnostics` operation. A cache that has no such operation — one
   * another copy of the package published — gets a diagnostic that states
   * the figures are unavailable. It is routine information, so it stays
   * out of the warnings a healthy application shows.
   */
  // @cpt-begin:cpt-frontx-flow-mfe-isolation-load:p1:inst-emit-load-diagnostic
  summarize(
    manifestId: string,
    bytesFetched: number,
    realmCache: SharedDepTextCache,
  ): void {
    const diag = realmCache.getDiagnostics?.();
    const realm =
      diag === undefined
        ? 'realm cache figures are unavailable (the adopted cache reports no diagnostics)'
        : `realm cache holds ${diag.bytes} bytes in ${diag.entries} entries ` +
          `(budget ${diag.budget}, evictions ${diag.evictions})`;
    console.debug(
      `[MfeHandlerMF] shared-dependency diagnostics for manifest ` +
        `'${manifestId}': fetched ${bytesFetched} bytes of unit text; ${realm}.`,
    );
  }
  // @cpt-end:cpt-frontx-flow-mfe-isolation-load:p1:inst-emit-load-diagnostic
}
