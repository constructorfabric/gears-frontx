import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure of a request answered with a non-success HTTP status. Carries the requested URL and the status.
 */
export class HttpStatusLoadError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause: Error | undefined,
    public readonly url: string,
    public readonly status: number
  ) {
    super(message, entryTypeId, cause);
    this.name = 'HttpStatusLoadError';
  }
}
