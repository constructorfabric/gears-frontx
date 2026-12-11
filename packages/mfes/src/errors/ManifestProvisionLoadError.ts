import { MfeLoadError } from './MfeLoadError';

/**
 * A load failure of obtaining the manifest: `provideManifest` rejected, threw, did not settle in time, or delivered an unusable manifest.
 */
export class ManifestProvisionLoadError extends MfeLoadError {
  constructor(
    message: string,
    entryTypeId: string,
    cause?: Error
  ) {
    super(message, entryTypeId, cause);
    this.name = 'ManifestProvisionLoadError';
  }
}
