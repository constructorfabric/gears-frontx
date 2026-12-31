// Regression for the AppSec review of PR #930 (comment 5090112357), cases A–F.
// The first fix for #806 held the provenance record at the baseline version
// while a conflict was left. A later upgrade to ANOTHER version then diffed
// from content the project no longer held. The record now always moves to the
// target and keeps the open conflicts as pending entries
// (cpt-frontx-algo-upgrade-changeset-apply inst-app-record-pending,
// cpt-frontx-algo-upgrade-changeset-compute inst-cmp-for-each-pending).
// @cpt-algo:cpt-frontx-algo-upgrade-changeset-apply:p1
// @cpt-algo:cpt-frontx-algo-upgrade-changeset-compute:p1
import { describe, it, expect } from 'vitest';
import { upgradeChangeSetReviewApproval, type UpgradeFlowDeps } from '../upgrade/flow';
import type { ContentItem, ReadContentItemsFn } from '../scaffold/types';
import type { FetchFn } from '../resolver/types';
import type { OwnershipBoundary } from '../manifest/types';
import type { ProvenanceRecord } from '../provenance/types';

const content = new Map<string, ContentItem[]>();
const manifests = new Map<string, string>();
const SRC: OwnershipBoundary = { exclusiveSubtrees: ['src'], sharedFiles: [] };

function version(v: string, files: Record<string, string>, boundary: OwnershipBoundary = SRC) {
  content.set(`my-template@${v}`, Object.entries(files).map(([path, c]) => ({ path, content: c })));
  manifests.set(`my-template@${v}`, JSON.stringify({ name: 'my-template', version: v, ownershipBoundaries: boundary }));
}

const readContentItems: ReadContentItemsFn = async (entry) => content.get(`${entry.name}@${entry.ref}`) ?? [];
const fetchFn: FetchFn = async (url) => {
  const manifest = manifests.get(`my-template@${url.slice(url.lastIndexOf('@') + 1)}`);
  if (!manifest) throw new Error('not found');
  return manifest;
};

const ROOT = '/proj';
const PROV = `${ROOT}/.frontx/provenance.json`;
const P = (path: string) => `${ROOT}/${path}`;
const RECORD: ProvenanceRecord = {
  templateIdentity: 'my-template',
  scaffoldedFromVersion: '1.0.0',
  sourceSpec: 'local:acme/my-template@1.0.0',
};

const record = (files: Map<string, string>) => (JSON.parse(files.get(PROV)!) as ProvenanceRecord[])[0];

function deps(files: Map<string, string>): UpgradeFlowDeps {
  return {
    readProvenance: async () => record(files),
    fetchFn,
    readProjectFile: async (path) => files.get(path) ?? null,
    readContentItems,
    writeProjectFile: async (path, c) => { files.set(path, c); },
    removeProjectFile: async (path) => { files.delete(path); },
    writeProvenance: async (path, c) => { files.set(path, c); },
    presentAndGetApproval: async () => 'approved',
  };
}

function project(entries: Record<string, string>) {
  return new Map<string, string>([[PROV, JSON.stringify([RECORD])], ...Object.entries(entries).map(([p, c]) => [P(p), c] as [string, string])]);
}

describe('an upgrade to a later version after an upgrade that left a conflict', () => {
  it('A: delivers a later version that reverts a file to its earlier bytes', async () => {
    version('1.0.0', { 'src/c.ts': 'c1', 'src/p.ts': 'A' });
    version('2.0.0', { 'src/c.ts': 'c2', 'src/p.ts': 'B' });
    version('3.0.0', { 'src/c.ts': 'c2', 'src/p.ts': 'A' });
    const files = project({ 'src/c.ts': 'dev edit', 'src/p.ts': 'A' });
    expect((await upgradeChangeSetReviewApproval(ROOT, '2.0.0', deps(files))).status).toBe('applied');
    expect(files.get(P('src/p.ts'))).toBe('B');
    files.set(P('src/c.ts'), 'c2'); // the developer takes the template's content
    expect((await upgradeChangeSetReviewApproval(ROOT, '3.0.0', deps(files))).status).toBe('applied');
    expect(record(files).scaffoldedFromVersion).toBe('3.0.0');
    expect(files.get(P('src/p.ts'))).toBe('A');
  });

  it('B: removes a file an earlier version added and a later version drops', async () => {
    version('1.0.0', { 'src/c.ts': 'c1' });
    version('2.0.0', { 'src/c.ts': 'c2', 'src/leftover.ts': 'x' });
    version('3.0.0', { 'src/c.ts': 'c2' });
    const files = project({ 'src/c.ts': 'dev edit' });
    await upgradeChangeSetReviewApproval(ROOT, '2.0.0', deps(files));
    expect(files.get(P('src/leftover.ts'))).toBe('x');
    files.set(P('src/c.ts'), 'c2');
    await upgradeChangeSetReviewApproval(ROOT, '3.0.0', deps(files));
    expect(record(files).scaffoldedFromVersion).toBe('3.0.0');
    expect(files.has(P('src/leftover.ts'))).toBe(false);
  });

  it('C: keeps every developer edit through the second upgrade', async () => {
    version('1.0.0', { 'src/c.ts': 'c1', 'src/p.ts': 'A', 'src/old.ts': 'o' });
    version('2.0.0', { 'src/c.ts': 'c2', 'src/p.ts': 'B', 'src/n.ts': 'n2' });
    version('3.0.0', { 'src/c.ts': 'c3', 'src/p.ts': 'C', 'src/n.ts': 'n3' });
    const files = project({ 'src/c.ts': 'dev edit', 'src/p.ts': 'A', 'src/old.ts': 'o' });
    await upgradeChangeSetReviewApproval(ROOT, '2.0.0', deps(files));
    files.set(P('src/n.ts'), 'dev changed n');
    files.set(P('src/old.ts'), 'dev recreated');
    await upgradeChangeSetReviewApproval(ROOT, '3.0.0', deps(files));
    expect(files.get(P('src/n.ts'))).toBe('dev changed n');
    expect(files.get(P('src/old.ts'))).toBe('dev recreated');
    expect(files.get(P('src/c.ts'))).toBe('dev edit');
    // p.ts held what the template last wrote, so v3 lands cleanly.
    expect(files.get(P('src/p.ts'))).toBe('C');
  });
});

describe('files the developer or another template holds after an upgrade that left a conflict', () => {
  it('D: a developer file set back to the earlier bytes is a conflict, not a clean overwrite', async () => {
    version('1.0.0', { 'src/c.ts': 'c1', 'src/p.ts': 'A' });
    version('2.0.0', { 'src/c.ts': 'c2', 'src/p.ts': 'B' });
    version('3.0.0', { 'src/c.ts': 'c2', 'src/p.ts': 'C' });
    const files = project({ 'src/c.ts': 'dev edit', 'src/p.ts': 'A' });
    await upgradeChangeSetReviewApproval(ROOT, '2.0.0', deps(files));
    files.set(P('src/p.ts'), 'A');
    await upgradeChangeSetReviewApproval(ROOT, '3.0.0', deps(files));
    expect(files.get(P('src/p.ts'))).toBe('A');
  });

  it('E: a developer file recreated with the earlier bytes is not removed', async () => {
    version('1.0.0', { 'src/c.ts': 'c1', 'src/old.ts': 'o' });
    version('2.0.0', { 'src/c.ts': 'c2' });
    version('3.0.0', { 'src/c.ts': 'c2' });
    const files = project({ 'src/c.ts': 'dev edit', 'src/old.ts': 'o' });
    await upgradeChangeSetReviewApproval(ROOT, '2.0.0', deps(files));
    files.set(P('src/old.ts'), 'o');
    await upgradeChangeSetReviewApproval(ROOT, '3.0.0', deps(files));
    expect(files.get(P('src/old.ts'))).toBe('o');
  });

  it('F: ground the template gave up and another template holds is not overwritten when the template claims it again', async () => {
    const AC: OwnershipBoundary = { exclusiveSubtrees: ['src/a', 'src/c'], sharedFiles: [] };
    const C: OwnershipBoundary = { exclusiveSubtrees: ['src/c'], sharedFiles: [] };
    version('1.0.0', { 'src/a/x.ts': 'X1', 'src/c/c.ts': 'c1' }, AC);
    version('2.0.0', { 'src/c/c.ts': 'c2' }, C);
    version('3.0.0', { 'src/a/x.ts': 'X3', 'src/c/c.ts': 'c2' }, AC);
    const files = project({ 'src/a/x.ts': 'X1', 'src/c/c.ts': 'dev edit' });
    await upgradeChangeSetReviewApproval(ROOT, '2.0.0', deps(files));
    files.set(P('src/a/x.ts'), 'X1'); // another template now holds this path, with the same bytes
    await upgradeChangeSetReviewApproval(ROOT, '3.0.0', deps(files));
    expect(files.get(P('src/a/x.ts'))).toBe('X1');
  });
});
