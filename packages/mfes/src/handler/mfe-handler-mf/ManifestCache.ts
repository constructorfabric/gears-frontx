/**
 * Internal cache of which registered manifest serves an entry, held by
 * manifest id so a lookup reads the manifest itself from the type system.
 */
export class ManifestCache {
  private readonly servingIds = new Map<string, string>();

  /** Remember the id of the manifest found to serve an entry. */
  cacheServing(entryId: string, manifestId: string): void {
    this.servingIds.set(entryId, manifestId);
  }

  getServingId(entryId: string): string | undefined {
    return this.servingIds.get(entryId);
  }
}
