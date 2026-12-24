import { describe, expect, it, vi } from 'vitest';
import { materializeAssembly } from '../materialize';
import { InventoryState } from '../../inventory/types';
import type { InventoryEntry } from '../../inventory/types';
import type { OwnershipBoundary } from '../../manifest/types';
import type { ProvenanceRecord } from '../../provenance/types';
import type { StagedAssembly } from '../types';

const BOUNDARY: OwnershipBoundary = { exclusiveSubtrees: ['src/b'], sharedFiles: [] };
const entry: InventoryEntry = {
  name: 'b',
  source: 'github:acme/b@v2.0.0',
  ref: 'v2.0.0',
  status: InventoryState.INSTALLED,
  content: JSON.stringify({ name: 'b', version: '2.0.0', ownershipBoundaries: BOUNDARY }),
};
const assembly: StagedAssembly = {
  contributions: [{ templateName: 'b', files: [{ path: 'src/b/x.ts', content: 'x' }], ownershipBoundaries: BOUNDARY }],
};

describe('materializeAssembly provenance', () => {
  it('writes each new record with its declared boundary and keeps existing records as read', async () => {
    const existing: ProvenanceRecord = { templateIdentity: 'a', scaffoldedFromVersion: '1.0.0', sourceSpec: 'github:acme/a@v1.0.0', occupiedOwnershipBoundary: '.' };
    const provenanceWrites: string[] = [];
    const result = await materializeAssembly(
      assembly,
      '/p',
      [existing],
      (name) => (name === 'b' ? entry : undefined),
      vi.fn().mockResolvedValue(undefined),
      async (_path, content) => {
        provenanceWrites.push(content);
      },
    );
    expect(result.ok).toBe(true);
    const written = JSON.parse(provenanceWrites[provenanceWrites.length - 1]) as ProvenanceRecord[];
    expect(written[0]).toEqual(existing);
    expect(written[1].occupiedOwnershipBoundary).toEqual(BOUNDARY);
  });
});
