import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure of a request that did not complete (network failure). Carries the requested URL.
 */
export class NetworkLoadError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause: Error | undefined,
    public readonly url: string
  ) {
    super(message, entryTypeId, cause);
    this.name = 'NetworkLoadError';
  }
}
