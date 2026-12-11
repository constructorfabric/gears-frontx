/**
 * The abstraction that runs the operations of a load and decides what
 * happens when one of them fails (`cpt-frontx-adr-mfe-load-failure-handling`).
 *
 * The loader hands each operation to `execute` and hard-codes no repeat
 * count, delay or classification of failures: the strategy decides whether
 * a failed operation is called again. An operation is safe to call again
 * after it settled, and the loader rejects a call made while a previous call
 * is still running. A strategy that never settles is the host's
 * responsibility: the loader neither cancels it nor times it out beyond an
 * attempt's own budget.
 *
 * @packageDocumentation
 */

// @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-contract-toward-loader
export abstract class ErrorsHandlingStrategy {
  /**
   * Run work the load needs and resolve with its result. Reject with the
   * failure that ends the work, once the strategy no longer repeats it.
   */
  abstract execute<T>(operation: () => Promise<T>): Promise<T>;

  /**
   * Run work the load can go on without. The strategy decides the outcome of
   * a failure: resolving lets the load go on without the work; rejecting is
   * allowed and, for the mount-time stylesheet wait, leaves the screen
   * unrevealed until the container's next mount or unmount.
   */
  abstract executeOptional(operation: () => Promise<void>): Promise<void>;
}
// @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-contract-toward-loader
