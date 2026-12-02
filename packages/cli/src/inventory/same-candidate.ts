// @cpt-algo:cpt-frontx-algo-cli-scaffolding-uniform-apply:p1
import type { InventoryEntry } from './types';
import { candidateHash } from '../commands/upgrade-transition';
import { payloadFromStoredContent } from '../upgrade/payload';

// @cpt-begin:cpt-frontx-algo-cli-scaffolding-uniform-apply:p1:inst-ua-if-not-installed
/**
 * Whether two stored contents of one origin carry the same candidate: the same
 * payload and AI bytes, whatever their spelling (the store re-encodes every file
 * as a binary value when it reads a slot back, so raw strings never compare equal).
 * Content that is not a usable payload is never "the same".
 */
export function sameStoredCandidate(a: string, b: string, origin: string): boolean {
  const left = payloadFromStoredContent(a, origin);
  const right = payloadFromStoredContent(b, origin);
  return left.ok && right.ok && candidateHash(left.payload) === candidateHash(right.payload);
}

/**
 * Whether an inventory slot still holds the content its index entry records. An
 * interrupted replace can leave the index naming one version while the directory
 * holds half of another, or the reverse (the directory and the index are two
 * objects), and `lookup` alone cannot tell. Read errors are not swallowed: an
 * unreadable or non-regular slot keeps its typed refusal. A port with no on-disk
 * slot (`readInstalled` absent) has nothing to verify.
 */
export function slotHoldsIndexedContent(inventory: { readInstalled?(name: string): string | undefined }, entry: InventoryEntry): boolean {
  if (inventory.readInstalled === undefined) return true;
  const stored = inventory.readInstalled(entry.name);
  return stored !== undefined && sameStoredCandidate(stored, entry.content, entry.source);
}
// @cpt-end:cpt-frontx-algo-cli-scaffolding-uniform-apply:p1:inst-ua-if-not-installed
