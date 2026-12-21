// The bundled directory `frontx init` reads is validated as an installed content root
// (cpt-frontx-algo-ai-content-install-read-manifest, inst-rm-validate): a file the manifest does not
// declare is not a violation, a declared path that is missing still is. Uses the validator `createRealDeps` wires.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRealDeps } from '../cli';
import { initCommand } from '../commands/init';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function workspace(): { project: string; bundle: string } {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-installed-root-')));
  dirs.push(root);
  const project = path.join(root, 'project');
  const bundle = path.join(root, 'bundle');
  fs.mkdirSync(project);
  fs.mkdirSync(bundle);
  fs.writeFileSync(
    path.join(bundle, 'frontx-content.json'),
    JSON.stringify({ manifestVersion: '1.0', resources: [{ id: 'frontx_doc', path: 'DOC.md', kind: 'rule', entryPoint: false, userEditable: false }] }),
  );
  fs.writeFileSync(path.join(bundle, 'DOC.md'), 'A rule.\n');
  return { project, bundle };
}

const depsFor = (project: string, bundle: string) => ({ ...createRealDeps().initDeps, cwd: project, bundledDir: bundle });

describe('the bundled directory is an installed content root', () => {
  it('installs although the bundled directory holds a file the manifest does not declare', async () => {
    const { project, bundle } = workspace();
    fs.writeFileSync(path.join(bundle, 'stray.txt'), 'undeclared');
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(fs.existsSync(path.join(project, '.frontx/base/DOC.md'))).toBe(true);
    expect(fs.existsSync(path.join(project, '.frontx/base/stray.txt'))).toBe(false);
  });

  it('still fails, writing nothing, when a declared path is missing from the bundled directory', async () => {
    const { project, bundle } = workspace();
    fs.rmSync(path.join(bundle, 'DOC.md'));
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('manifest-invalid');
      expect(result.message).toContain('DOC.md');
    }
    expect(fs.existsSync(path.join(project, '.frontx'))).toBe(false);
  });
});
