import { describe, expect, it } from 'vitest';
import { readOccupiedBoundary } from '../occupied-boundary';
import { describeInvalidRecord, isValidProvenanceRecord } from '../validate';

const BOUNDARY = {
  exclusiveSubtrees: ['src/a'],
  sharedFiles: [{ path: 'package.json', mergeStrategy: 'region-union', ownedRegions: ['scripts'] }],
};
const BASE = { templateIdentity: 'a', scaffoldedFromVersion: '1.0.0', sourceSpec: 'local:a' };

describe('readOccupiedBoundary', () => {
  it('returns the recorded boundary for a boundary object', () => {
    expect(readOccupiedBoundary({ occupiedOwnershipBoundary: BOUNDARY })).toEqual({ kind: 'recorded', boundary: BOUNDARY });
  });
  it('reads an absent field and the legacy "." as not recorded', () => {
    expect(readOccupiedBoundary({})).toEqual({ kind: 'not-recorded' });
    expect(readOccupiedBoundary({ occupiedOwnershipBoundary: '.' })).toEqual({ kind: 'not-recorded' });
  });
  it.each([[42], ['src/a'], [null], [[]], [{ exclusiveSubtrees: ['a'] }], [{ exclusiveSubtrees: [1], sharedFiles: [] }]])(
    'reads %j as invalid, naming the field',
    (value) => {
      const result = readOccupiedBoundary({ occupiedOwnershipBoundary: value });
      expect(result.kind).toBe('invalid');
      if (result.kind === 'invalid') expect(result.message).toContain('occupiedOwnershipBoundary');
    },
  );
});

describe('provenance validator and the boundary field', () => {
  it('accepts a boundary object, the legacy ".", and an absent field', () => {
    expect(isValidProvenanceRecord({ ...BASE, occupiedOwnershipBoundary: BOUNDARY })).toBe(true);
    expect(isValidProvenanceRecord({ ...BASE, occupiedOwnershipBoundary: '.' })).toBe(true);
    expect(isValidProvenanceRecord(BASE)).toBe(true);
  });
  it('rejects any other value and names the field', () => {
    const bad = { ...BASE, occupiedOwnershipBoundary: 'src/a' };
    expect(isValidProvenanceRecord(bad)).toBe(false);
    expect(describeInvalidRecord(bad)).toContain('occupiedOwnershipBoundary');
  });
});
