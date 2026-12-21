import { describe, it, expect, vi } from 'vitest';
import { readOccupiedBoundary } from '../provenance/occupied-boundary';
import { writeProvenance } from '../provenance/write';
import type { AppliedTemplate, ProvenanceRecord } from '../provenance/types';
import type { OwnershipBoundary } from '../manifest/types';

const ROOT_BOUNDARY: OwnershipBoundary = {
  exclusiveSubtrees: ['src/root', 'docs'],
  sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: ['scripts', 'dependencies'] }],
};
const MFE_BOUNDARY: OwnershipBoundary = { exclusiveSubtrees: ['src/mfe-a'], sharedFiles: [] };

// Unit coverage for cpt-frontx-algo-composed-provenance-provenance-write:
// ONE in-repository provenance record per applied template, written via a
// real inst-foreach-applied iteration — a SET of records, never a single
// whole-repository origin record (cpt-frontx-contract-project-provenance).
describe('writeProvenance', () => {
  it('(a) writes one record per applied template as a SET — no single whole-repository origin record', async () => {
    const written = new Map<string, string>();
    const writeFn = vi.fn(async (path: string, content: string) => {
      written.set(path, content);
    });

    const applied: AppliedTemplate[] = [
      {
        templateIdentity: 'root-project',
        scaffoldedFromVersion: '1.0.0',
        sourceSpec: 'local:root-project',
        occupiedOwnershipBoundary: ROOT_BOUNDARY,
      },
      {
        templateIdentity: 'mfe-a',
        scaffoldedFromVersion: '2.0.0',
        sourceSpec: 'local:mfe-a',
        occupiedOwnershipBoundary: MFE_BOUNDARY,
      },
    ];

    const result = await writeProvenance(applied, '/proj', writeFn);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.location).toBe('/proj/.frontx/provenance.json');
    }

    const content = written.get('/proj/.frontx/provenance.json');
    expect(content).toBeDefined();
    const parsed = JSON.parse(content!) as Record<string, unknown>[];
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({
      templateIdentity: 'root-project',
      scaffoldedFromVersion: '1.0.0',
      sourceSpec: 'local:root-project',
      occupiedOwnershipBoundary: ROOT_BOUNDARY,
    });
    expect(parsed[1]).toEqual({
      templateIdentity: 'mfe-a',
      scaffoldedFromVersion: '2.0.0',
      sourceSpec: 'local:mfe-a',
      occupiedOwnershipBoundary: MFE_BOUNDARY,
    });
  });

  it('(b) normalizes a single applied template into a one-record set carrying its declared boundary', async () => {
    const written = new Map<string, string>();
    const writeFn = vi.fn(async (path: string, content: string) => {
      written.set(path, content);
    });

    const result = await writeProvenance(
      {
        templateIdentity: 'simple-project',
        scaffoldedFromVersion: '2.1.0',
        sourceSpec: 'local:simple-project',
        occupiedOwnershipBoundary: MFE_BOUNDARY,
      },
      '/my-project',
      writeFn,
    );

    expect(result.ok).toBe(true);
    const parsed = JSON.parse(written.get('/my-project/.frontx/provenance.json')!) as Record<string, unknown>[];
    expect(parsed).toHaveLength(1);
    expect(parsed[0]['occupiedOwnershipBoundary']).toEqual(MFE_BOUNDARY);
  });

  it('(c) returns a provenance-write error when a write fails, leaving the assembly incomplete', async () => {
    const writeFn = vi.fn().mockRejectedValue(new Error('disk full'));

    const applied: AppliedTemplate[] = [
      {
        templateIdentity: 'root-project',
        scaffoldedFromVersion: '1.0.0',
        sourceSpec: 'local:root-project',
        occupiedOwnershipBoundary: ROOT_BOUNDARY,
      },
    ];

    const result = await writeProvenance(applied, '/proj', writeFn);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('root-project');
      expect(result.message).toContain('disk full');
    }
  });

  it('(d) preserves declared order and is byte-deterministic for the same inputs', async () => {
    const outputs: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      await writeProvenance(
        { templateIdentity: 'r', scaffoldedFromVersion: '1.0.0', sourceSpec: 'local:r', occupiedOwnershipBoundary: ROOT_BOUNDARY },
        '/p',
        async (_path, content) => {
          outputs.push(content);
        },
      );
    }
    expect(outputs[0]).toBe(outputs[1]);
    const parsed = JSON.parse(outputs[0]) as ProvenanceRecord[];
    expect(parsed[0].occupiedOwnershipBoundary).toEqual(ROOT_BOUNDARY);
    expect(outputs[0].indexOf('"src/root"')).toBeLessThan(outputs[0].indexOf('"docs"'));
  });

  it('(e) an add writes existing records back exactly as read and appends the new one with its boundary', async () => {
    const legacy: ProvenanceRecord = { templateIdentity: 'old', scaffoldedFromVersion: '1.0.0', sourceSpec: 'local:old', occupiedOwnershipBoundary: '.' };
    const absent: ProvenanceRecord = { templateIdentity: 'older', scaffoldedFromVersion: '0.9.0', sourceSpec: 'local:older' };
    const recorded: ProvenanceRecord = { templateIdentity: 'mid', scaffoldedFromVersion: '1.1.0', sourceSpec: 'local:mid', occupiedOwnershipBoundary: ROOT_BOUNDARY };
    const existing = [legacy, absent, recorded];
    const before = JSON.stringify(existing, null, 2);
    let content = '';
    await writeProvenance(
      { templateIdentity: 'new', scaffoldedFromVersion: '2.0.0', sourceSpec: 'local:new', occupiedOwnershipBoundary: MFE_BOUNDARY },
      '/p',
      async (_path, c) => {
        content = c;
      },
      existing,
    );
    const parsed = JSON.parse(content) as ProvenanceRecord[];
    expect(parsed).toHaveLength(4);
    expect(JSON.stringify(parsed.slice(0, 3), null, 2)).toBe(before);
    expect(parsed[3].occupiedOwnershipBoundary).toEqual(MFE_BOUNDARY);
    expect('occupiedOwnershipBoundary' in parsed[1]).toBe(false);
  });

  it('(f) records an exclusive shared file whose manifest gives no ownedRegions with an empty region list', async () => {
    // The manifest contract requires ownedRegions only for region-union, so a
    // valid exclusive entry reaches the writer without the field.
    const declared = {
      exclusiveSubtrees: ['src/'],
      sharedFiles: [{ path: 'a.json', mergeStrategy: 'exclusive' }],
    } as unknown as OwnershipBoundary;
    let content = '';
    const result = await writeProvenance(
      { templateIdentity: 't', scaffoldedFromVersion: '1.0.0', sourceSpec: 'local:t', occupiedOwnershipBoundary: declared },
      '/p',
      async (_path, c) => {
        content = c;
      },
    );
    expect(result.ok).toBe(true);
    const [record] = JSON.parse(content) as ProvenanceRecord[];
    expect(record.occupiedOwnershipBoundary).toEqual({
      exclusiveSubtrees: ['src/'],
      sharedFiles: [{ path: 'a.json', mergeStrategy: 'exclusive', ownedRegions: [] }],
    });
    expect(readOccupiedBoundary(record).kind).toBe('recorded');
  });
});
