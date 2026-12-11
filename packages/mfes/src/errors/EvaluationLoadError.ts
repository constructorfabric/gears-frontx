import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure of evaluating fetched code: the engine rejected a module, or what it yielded is unusable.
 */
export class EvaluationLoadError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause?: Error
  ) {
    super(message, entryTypeId, cause);
    this.name = 'EvaluationLoadError';
  }
}
