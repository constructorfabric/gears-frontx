/**
 * Shared list-item text fetcher: the host-facing way to put a list item's
 * text into the realm cache, so a microfrontend load that needs the same
 * item reuses it (`cpt-frontx-algo-unit-format-contract-loader-surface`).
 *
 * The fetcher derives the `chunk:<contentHash>` key itself and admits the
 * text as fetched through `SharedTextAdmission`, against the realm cache
 * `RealmSharedDepTextCacheProvider.getCache()` returns. It takes no cache,
 * no key and no attempt record.
 *
 * One class per file (`runtime_style`).
 *
 * @packageDocumentation
 */

import {
  HttpStatusLoadError,
  InvalidResponseLoadError,
  LoadTimeoutError,
  NetworkLoadError,
} from '../../errors';
import { RealmSharedDepTextCacheProvider } from './RealmSharedDepTextCacheProvider';
import { SharedTextAdmission } from './SharedTextAdmission';

/**
 * The realm cache's byte budget is set by whichever party publishes the
 * cache first. Constructing a `SharedUnitFetcher` before any
 * `MfeHandlerMF` publishes it at the default budget, and a later handler's
 * `sharedDepTextCacheMaxBytes` is then not applied; construct the handler
 * first to apply a configured budget.
 */
export class SharedUnitFetcher {
  private readonly admission: SharedTextAdmission;

  /**
   * @param fetchFn - turns a URL into a promise of its text
   * @param label - carried by the errors this fetcher raises
   */
  // @cpt-begin:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-construct
  constructor(
    private readonly fetchFn: (url: string) => Promise<string>,
    private readonly label: string,
  ) {
    this.admission = new SharedTextAdmission(
      RealmSharedDepTextCacheProvider.getCache(),
    );
  }
  // @cpt-end:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-construct

  /**
   * Fetch the list item at `url` and admit its text to the realm cache
   * under `chunk:<contentHash>`; a rejected fetch is evicted and rejects
   * with a typed `MfeLoadError` of the underlying failure's class, carrying
   * the label and naming the file, the original error kept as its cause.
   */
  async fetch(url: string, contentHash: string): Promise<string> {
    try {
      // @cpt-begin:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-fetch
      // @cpt-begin:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-return
      return await this.admission.admit(
        SharedTextAdmission.chunkKey(contentHash),
        url,
        this.fetchFn,
      );
      // @cpt-end:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-return
      // @cpt-end:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-fetch
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const message = `shared unit '${url}' could not be fetched: ${reason}`;
      const cause = error instanceof Error ? error : undefined;
      // @cpt-begin:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-typed-error
      // The failure keeps the class of the underlying failure; a throw that
      // is none of the typed request failures is a failed request.
      if (error instanceof HttpStatusLoadError) {
        throw new HttpStatusLoadError(message, this.label, cause, error.url, error.status);
      }
      if (error instanceof InvalidResponseLoadError) {
        throw new InvalidResponseLoadError(message, this.label, cause, error.url);
      }
      if (error instanceof LoadTimeoutError) {
        throw new LoadTimeoutError(message, this.label, cause, error.budgetMs);
      }
      // @cpt-end:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-typed-error
      // @cpt-begin:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-return
      throw new NetworkLoadError(
        message,
        this.label,
        cause,
        error instanceof NetworkLoadError ? error.url : url,
      );
      // @cpt-end:cpt-frontx-flow-unit-format-contract-host-admission:p1:inst-host-return
    }
  }
}
