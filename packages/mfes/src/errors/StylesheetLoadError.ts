import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure of a stylesheet: one that failed to load or whose wait timed out. Carries the stylesheet URL.
 */
export class StylesheetLoadError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause: Error | undefined,
    public readonly url: string
  ) {
    super(message, entryTypeId, cause);
    this.name = 'StylesheetLoadError';
  }
}
