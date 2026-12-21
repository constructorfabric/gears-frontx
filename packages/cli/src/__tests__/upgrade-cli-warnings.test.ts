import { describe, it, expect, vi } from 'vitest';
// cpt-frontx-flow-upgrade-changeset-review-approval (inst-return-success),
// cpt-frontx-dod-upgrade-changeset-apply: the `upgrade` dispatch runs the bundle-list
// rewrite the install-record port carries and reports its warnings with the success exit code.
import { run, EXIT_SUCCESS } from '../cli';
import type { CliDeps } from '../cli';
import {
  BUNDLE_SUBTREE,
  PROJECT_ROOT,
  SRC_AND_BUNDLE,
  SRC_ONLY,
  createUpgradeProject,
  record,
  type ServedVersion,
} from './helpers/upgrade-project';

const V1: ServedVersion = { boundary: SRC_ONLY, files: { 'src/App.tsx': 'x' } };
const V2: ServedVersion = { boundary: SRC_AND_BUNDLE, files: { 'src/App.tsx': 'y', [`${BUNDLE_SUBTREE}README.md`]: 'b' } };

function depsFor(rewrite?: (root: string) => Promise<{ rewritten: string[]; warnings: string[] }>) {
  const project = createUpgradeProject({
    records: [record('1.0.0', SRC_ONLY)],
    versions: { '1.0.0': V1, '2.0.0': V2 },
    files: { [`${PROJECT_ROOT}/src/App.tsx`]: 'x' },
  });
  const d = project.deps;
  const deps = {
    fetchFn: d.fetchFn,
    readSingleProvenanceFn: d.readProvenance,
    readProvenanceRecordsFn: async () => project.provenance(),
    readProjectFile: d.readProjectFile,
    writeProjectFile: d.writeProjectFile,
    removeProjectFile: d.removeProjectFile,
    provenanceWriteFn: d.writeProvenance,
    presentAndGetApproval: async () => 'declined',
    ...(rewrite
      ? {
          installRecordPort: {
            readRecord: async () => ({ ok: true, record: undefined }),
            listEntryFiles: async () => ({ kind: 'leaf' }),
            rewriteBundleList: rewrite,
          },
        }
      : {}),
  } as unknown as CliDeps;
  return { deps, project };
}

describe('dispatch: upgrade and the bundle-list rewrite', () => {
  it('invokes the rewrite after an applied upgrade that adds a bundle', async () => {
    const rewrite = vi.fn(async () => ({ rewritten: ['AGENTS.md'], warnings: [] }));
    const { deps } = depsFor(rewrite);
    const outcome = await run(['upgrade', PROJECT_ROOT, '2.0.0', '--yes'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(rewrite).toHaveBeenCalledWith(PROJECT_ROOT);
    expect(outcome.stderr).toBeUndefined();
  });

  it('prints a rewrite warning on stderr, keeps the success exit code and the upgrade', async () => {
    const { deps, project } = depsFor(async () => ({ rewritten: [], warnings: ['AGENTS.md: markers damaged', 'CLAUDE.md: unreadable'] }));
    const outcome = await run(['upgrade', PROJECT_ROOT, '2.0.0', '--yes'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stderr).toBe('AGENTS.md: markers damaged\nCLAUDE.md: unreadable');
    expect((project.provenance()[0] as { scaffoldedFromVersion: string }).scaffoldedFromVersion).toBe('2.0.0');
  });

  it('adds a warnings array to the --json result line only when there is a warning', async () => {
    const warned = depsFor(async () => ({ rewritten: [], warnings: ['w'] }));
    const withWarning = await run(['upgrade', PROJECT_ROOT, '2.0.0', '--yes', '--json'], warned.deps);
    expect(withWarning.exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(withWarning.stdout as string)).toEqual({ ok: true, status: 'applied', warnings: ['w'] });

    const clean = depsFor(async () => ({ rewritten: [], warnings: [] }));
    const without = await run(['upgrade', PROJECT_ROOT, '2.0.0', '--yes', '--json'], clean.deps);
    expect(JSON.parse(without.stdout as string)).toEqual({ ok: true, status: 'applied' });
    expect(without.stderr).toBeUndefined();
  });

  it('attempts no rewrite when no install-record port is wired', async () => {
    const { deps } = depsFor();
    const outcome = await run(['upgrade', PROJECT_ROOT, '2.0.0', '--yes'], deps);
    expect(outcome.exitCode).toBe(EXIT_SUCCESS);
    expect(outcome.stderr).toBeUndefined();
  });
});
