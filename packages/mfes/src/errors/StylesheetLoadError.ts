import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure of stylesheets: ones that failed to load or whose wait timed out. Carries the URLs
 * concerned: those that failed, in the order they failed, followed by those still pending.
 */
export class StylesheetLoadError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause: Error | undefined,
    public readonly urls: readonly string[]
  ) {
    super(message, entryTypeId, cause);
    this.name = 'StylesheetLoadError';
  }
}
