import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure of a response that is not what was requested (for example HTML where code was expected). Carries the requested URL.
 */
export class InvalidResponseLoadError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause: Error | undefined,
    public readonly url: string
  ) {
    super(message, entryTypeId, cause);
    this.name = 'InvalidResponseLoadError';
  }
}
