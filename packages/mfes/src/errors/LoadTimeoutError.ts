import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure of an attempt or wait that did not settle in its time budget. Carries the budget in milliseconds.
 */
export class LoadTimeoutError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause: Error | undefined,
    public readonly budgetMs: number
  ) {
    super(message, entryTypeId, cause);
    this.name = 'LoadTimeoutError';
  }
}
