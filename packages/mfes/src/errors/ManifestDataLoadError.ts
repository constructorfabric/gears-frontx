import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure decided by manifest or declared data: a refusal a repeat attempt cannot change.
 */
export class ManifestDataLoadError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause?: Error
  ) {
    super(message, entryTypeId, cause);
    this.name = 'ManifestDataLoadError';
  }
}
