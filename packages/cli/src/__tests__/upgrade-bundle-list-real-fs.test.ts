// An upgrade against the real filesystem: `frontx init` wrote the root rules blocks, a template at
// v1 without a bundle is applied, and the upgrade to v2 (which declares `.frontx/ai/<identity>/`)
// brings the bundle into the block while the approved change set holds no root rules file
// (cpt-frontx-algo-upgrade-changeset-apply, cpt-frontx-dod-upgrade-changeset-apply).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFsAiContentFs } from '../adapters/fs-ai-content';
import { createFsReadProjectFileFn, createFsRemoveProjectFileFn, createFsWriteProjectFileFn } from '../adapters/fs-project-io';
import { createFsProvenanceWriteFn, createFsReadSingleProvenanceFn, readProvenanceRecords } from '../adapters/provenance-io';
import { composeBlockText } from '../ai-content/bundle-list';
import { rewriteBundleList } from '../ai-content/rewrite-bundle-list';
import type { InitDeps } from '../ai-content/types';
import { initCommand } from '../commands/init';
import { upgradeChangeSetReviewApproval } from '../upgrade/flow';
import { rollbackChangeSet } from '../upgrade/rollback';
import { readResolvedContentItems } from '../upgrade/resolved-content-items';
import { BUNDLE_MARKER } from '../bundle/envelope';
import type { ChangeSet } from '../upgrade/types';

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const tmp = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-upgrade-'));
  created.push(dir);
  return dir;
};

const BUNDLE_SUBTREE = '.frontx/ai/my-template/';
const SERVED: Record<string, { subtrees: string[]; files: Record<string, string> }> = {
  '1.0.0': { subtrees: ['src'], files: { 'src/App.tsx': 'v1' } },
  '2.0.0': { subtrees: ['src', BUNDLE_SUBTREE], files: { 'src/App.tsx': 'v2', [`${BUNDLE_SUBTREE}README.md`]: 'bundle' } },
};

async function initProject(project: string): Promise<void> {
  const bundle = path.join(tmp(), 'bundle');
  fs.mkdirSync(bundle, { recursive: true });
  fs.writeFileSync(
    path.join(bundle, 'frontx-content.json'),
    JSON.stringify({
      manifestVersion: '1.0',
      resources: [
        { id: 'frontx_skill', path: 'SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
        { id: 'frontx_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false },
      ],
    }),
  );
  fs.writeFileSync(path.join(bundle, 'SKILL.md'), '---\nname: ecosystem\ndescription: "Routes"\n---\n');
  fs.writeFileSync(path.join(bundle, 'AGENTS.md'), 'rules');
  const deps: InitDeps = {
    fs: createFsAiContentFs(),
    cwd: project,
    version: '1.0.0',
    bundledDir: bundle,
    validateManifest: () => ({ status: 'PASS', violations: [] }),
    readProvenanceRecords,
  };
  expect((await initCommand([], deps)).ok).toBe(true);
}

function upgradeDeps(approve: (cs: ChangeSet) => void) {
  const aiFs = createFsAiContentFs();
  return {
    readProvenance: createFsReadSingleProvenanceFn(),
    fetchFn: async (url: string) => {
      const version = url.slice(url.lastIndexOf('@') + 1);
      const served = SERVED[version];
      const manifest = JSON.stringify({
        name: 'my-template',
        version,
        ownershipBoundaries: { exclusiveSubtrees: served.subtrees, sharedFiles: [] },
      });
      return JSON.stringify({ [BUNDLE_MARKER]: { 'frontx-template.json': manifest, ...served.files } });
    },
    readProjectFile: createFsReadProjectFileFn(),
    readContentItems: readResolvedContentItems,
    writeProjectFile: createFsWriteProjectFileFn(),
    removeProjectFile: createFsRemoveProjectFileFn(),
    writeProvenance: createFsProvenanceWriteFn(),
    presentAndGetApproval: async (cs: ChangeSet) => {
      approve(cs);
      return 'approved' as const;
    },
    rewriteBundleList: (root: string) => rewriteBundleList(root, { fs: aiFs, readProvenanceRecords }),
  };
}

const read = (project: string, rel: string): string => fs.readFileSync(path.join(project, rel), 'utf8');

describe('upgrade and the bundle list on the real filesystem', () => {
  it('lists the bundle the target version adds, touches only the text between the markers, and a rollback removes it again', async () => {
    const project = tmp();
    await initProject(project);
    // Text a developer put around the init block, which an upgrade must not change, and a CLAUDE.md of the project.
    fs.writeFileSync(path.join(project, 'AGENTS.md'), `# mine\n\n${read(project, 'AGENTS.md')}\nafter the block\n`);
    fs.writeFileSync(path.join(project, 'CLAUDE.md'), '# ours\n@AGENTS.md\n');
    const before = { agents: read(project, 'AGENTS.md'), claude: read(project, 'CLAUDE.md') };
    fs.mkdirSync(path.join(project, 'src'), { recursive: true });
    fs.writeFileSync(path.join(project, 'src/App.tsx'), 'v1');
    const record = {
      templateIdentity: 'my-template',
      scaffoldedFromVersion: '1.0.0',
      sourceSpec: 'local:acme/my-template@1.0.0',
      occupiedOwnershipBoundary: { exclusiveSubtrees: ['src'], sharedFiles: [] },
    };
    fs.writeFileSync(path.join(project, '.frontx/provenance.json'), JSON.stringify([record], null, 2));

    let presented: ChangeSet | undefined;
    const deps = upgradeDeps((cs) => {
      presented = cs;
    });
    const result = await upgradeChangeSetReviewApproval(project, '2.0.0', deps);

    expect(result.status).toBe('applied');
    if (result.status !== 'applied') return;
    expect(result.warnings).toEqual([]);
    // The approved change set is template content only.
    expect(presented!.clean.map((e) => e.path).sort()).toEqual([`${BUNDLE_SUBTREE}README.md`, 'src/App.tsx']);
    expect(read(project, 'src/App.tsx')).toBe('v2');

    const listed = composeBlockText(['.frontx/ai/my-template/']);
    const now = read(project, 'AGENTS.md');
    expect(now).toContain(listed);
    expect(now.startsWith('# mine\n\n')).toBe(true);
    expect(now.endsWith('\nafter the block\n')).toBe(true);
    expect(now).not.toBe(before.agents);
    expect(read(project, 'CLAUDE.md')).toBe(before.claude);

    const rolled = await rollbackChangeSet(result.snapshot, project, {
      readProjectFile: deps.readProjectFile,
      writeProjectFile: deps.writeProjectFile,
      removeProjectFile: deps.removeProjectFile,
      rewriteBundleList: deps.rewriteBundleList,
    });
    expect(rolled).toEqual({ ok: true, warnings: [] });
    expect(read(project, 'AGENTS.md')).toBe(before.agents);
    expect(read(project, 'CLAUDE.md')).toBe(before.claude);
    expect(read(project, 'src/App.tsx')).toBe('v1');
  });
});
