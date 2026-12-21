import { describe, it, expect } from 'vitest';
// cpt-frontx-algo-upgrade-changeset-apply (inst-app-update-prov),
// cpt-frontx-flow-upgrade-changeset-review-approval (inst-update-provenance),
// cpt-frontx-dod-upgrade-changeset-apply, cpt-frontx-dod-upgrade-changeset-rollback
// cpt-frontx-dod-composed-provenance-legacy-boundary: an upgrade writes the
// target version's declared boundary into the upgraded template's record.
import { upgradeChangeSetReviewApproval } from '../upgrade/flow';
import { rollbackChangeSet } from '../upgrade/rollback';
import { writeProvenance } from '../provenance/write';
import type { OwnershipBoundary } from '../manifest/types';
import { PROJECT_ROOT, PROVENANCE_FILE, SRC_ONLY, createUpgradeProject, record } from './helpers/upgrade-project';

const V1_FILES = { 'src/App.tsx': 'v1' };
const PROJECT_FILES = { [`${PROJECT_ROOT}/src/App.tsx`]: 'v1' };
const OTHER = {
  templateIdentity: 'other-template',
  scaffoldedFromVersion: '3.0.0',
  sourceSpec: 'github:acme/other@3.0.0',
  occupiedOwnershipBoundary: { exclusiveSubtrees: ['docs'], sharedFiles: [] },
};

// The boundary the target version declares: an exclusive subtree plus a shared
// file entry whose `ownedRegions` is absent in the manifest.
const V2_BOUNDARY = {
  exclusiveSubtrees: ['src', 'lib'],
  sharedFiles: [{ path: 'package.json', mergeStrategy: 'exclusive' }],
} as unknown as OwnershipBoundary;

async function writtenBy(boundary: OwnershipBoundary): Promise<unknown> {
  let content = '';
  await writeProvenance(
    { templateIdentity: 'x', scaffoldedFromVersion: '2.0.0', sourceSpec: 's', occupiedOwnershipBoundary: boundary },
    '/p',
    async (_path, c) => {
      content = c;
    },
  );
  return (JSON.parse(content) as Array<{ occupiedOwnershipBoundary: unknown }>)[0].occupiedOwnershipBoundary;
}

async function upgradeWith(records: unknown[], files = PROJECT_FILES) {
  const project = createUpgradeProject({
    records,
    files,
    versions: { '1.0.0': { boundary: SRC_ONLY, files: V1_FILES }, '2.0.0': { boundary: V2_BOUNDARY, files: { 'src/App.tsx': 'v2' } } },
  });
  const result = await upgradeChangeSetReviewApproval(PROJECT_ROOT, '2.0.0', project.deps);
  return { project, result };
}

describe('an applied upgrade writes the target version\'s declared boundary into the record', () => {
  it('sets the version and the boundary in the shape the provenance writer writes, ownedRegions absent in the manifest as []', async () => {
    const { project, result } = await upgradeWith([record('1.0.0', SRC_ONLY)]);
    expect(result.status).toBe('applied');
    const [updated] = project.provenance() as Array<Record<string, unknown>>;
    expect(updated.scaffoldedFromVersion).toBe('2.0.0');
    expect(updated.occupiedOwnershipBoundary).toEqual(await writtenBy(V2_BOUNDARY));
    expect(updated.occupiedOwnershipBoundary).toEqual({
      exclusiveSubtrees: ['src', 'lib'],
      sharedFiles: [{ path: 'package.json', mergeStrategy: 'exclusive', ownedRegions: [] }],
    });
  });

  it('writes every other record back byte-identical', async () => {
    const { project } = await upgradeWith([record('1.0.0', SRC_ONLY), OTHER]);
    const records = project.provenance();
    expect(JSON.stringify(records[1])).toBe(JSON.stringify(OTHER));
    expect(records).toHaveLength(2);
  });

  it('gives a record holding the whole-repository value "." the declared boundary', async () => {
    const { project, result } = await upgradeWith([record('1.0.0', '.')]);
    expect(result.status).toBe('applied');
    expect((project.provenance()[0] as Record<string, unknown>).occupiedOwnershipBoundary).toEqual(await writtenBy(V2_BOUNDARY));
  });

  it('gives a record that lacks the field the declared boundary', async () => {
    const { project, result } = await upgradeWith([record('1.0.0'), OTHER]);
    expect(result.status).toBe('applied');
    expect((project.provenance()[0] as Record<string, unknown>).occupiedOwnershipBoundary).toEqual(await writtenBy(V2_BOUNDARY));
  });

  it('is idempotent: the record an upgrade wrote carries the boundary the target declares', async () => {
    const { project } = await upgradeWith([record('1.0.0', { exclusiveSubtrees: ['src', 'lib'], sharedFiles: [{ path: 'package.json', mergeStrategy: 'exclusive', ownedRegions: [] }] })]);
    const [updated] = project.provenance() as Array<Record<string, unknown>>;
    expect(updated.occupiedOwnershipBoundary).toEqual(await writtenBy(V2_BOUNDARY));
  });

  it('a rollback restores the pre-upgrade record byte for byte', async () => {
    const { project, result } = await upgradeWith([record('1.0.0', '.'), OTHER]);
    const before = JSON.stringify([record('1.0.0', '.'), OTHER], null, 2);
    expect(result.status).toBe('applied');
    if (result.status !== 'applied') return;
    expect(project.files.get(PROVENANCE_FILE)).not.toBe(before);
    const rolled = await rollbackChangeSet(result.snapshot, PROJECT_ROOT, {
      writeProjectFile: project.deps.writeProjectFile,
      removeProjectFile: project.deps.removeProjectFile,
    });
    expect(rolled.ok).toBe(true);
    expect(project.files.get(PROVENANCE_FILE)).toBe(before);
  });
});
