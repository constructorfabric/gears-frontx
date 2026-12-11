/**
 * The default errors handling strategy: it repeats an operation that failed
 * for a reason a repeat can change, with exponential backoff, and fails every
 * other failure at once.
 *
 * Failures are recognised by class (`instanceof`) and never by a brand or a
 * message: errors never cross package copies.
 *
 * @packageDocumentation
 */

import {
  HttpStatusLoadError,
  LoadTimeoutError,
  NetworkLoadError,
} from '../../errors';
import { ErrorsHandlingStrategy } from './ErrorsHandlingStrategy';

/** Options of {@link TransientRetryErrorsHandlingStrategy}. */
export interface TransientRetryOptions {
  /** Repeats after the first call fails; default 2. */
  retries?: number;
  /** Delay in ms before the first repeat; default 1000. */
  initialDelayMs?: number;
  /** Factor the delay grows by for each further repeat; default 2. */
  backoffFactor?: number;
}

// @cpt-algo:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1
export class TransientRetryErrorsHandlingStrategy extends ErrorsHandlingStrategy {
  private readonly retries: number;
  private readonly initialDelayMs: number;
  private readonly backoffFactor: number;

  constructor(options: TransientRetryOptions = {}) {
    super();
    this.retries = options.retries ?? 2;
    this.initialDelayMs = options.initialDelayMs ?? 1000;
    this.backoffFactor = options.backoffFactor ?? 2;
  }

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        // @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-run-operation
        return await operation();
        // @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-run-operation
      } catch (error) {
        // @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-if-transient
        const repeat = this.isTransient(error);
        // @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-if-transient
        if (!repeat) {
          // @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-fail-at-once
          throw error;
          // @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-fail-at-once
        }
        if (attempt >= this.retries) {
          // @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-repeats-exhausted
          throw error;
          // @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-repeats-exhausted
        }
        // @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-repeat-with-delay
        await new Promise<void>((resolve) =>
          setTimeout(
            resolve,
            this.initialDelayMs * Math.pow(this.backoffFactor, attempt)
          )
        );
        // @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-repeat-with-delay
      }
    }
  }

  // @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-optional
  async executeOptional(operation: () => Promise<void>): Promise<void> {
    try {
      await this.execute(operation);
    } catch (error) {
      console.warn(
        'An optional step of the load failed; the load goes on without it.',
        error
      );
    }
  }
  // @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-optional

  /**
   * Whether a failure is one a repeat can change. Override to change the set
   * of repeated failures without changing the loader.
   */
  // @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-recognise-by-class
  // @cpt-begin:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-transient-hook
  protected isTransient(error: unknown): boolean {
    if (error instanceof NetworkLoadError || error instanceof LoadTimeoutError) {
      return true;
    }
    return (
      error instanceof HttpStatusLoadError &&
      (error.status === 408 || error.status === 429 || error.status >= 500)
    );
  }
  // @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-transient-hook
  // @cpt-end:cpt-frontx-algo-mfe-loading-default-failure-strategy:p1:inst-dfs-recognise-by-class
}
