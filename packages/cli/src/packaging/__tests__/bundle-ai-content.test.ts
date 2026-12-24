// Unit tests of the build-time copy of the AI tooling content
// (cpt-frontx-algo-ai-content-install-bundle-content, cpt-frontx-dod-ai-content-install-build-bundle).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateContentManifest } from '@gears-frontx/ai-tooling';
import { bundleAiContent, createNodeBuildFs, ENVIRONMENT_ENTRY_NAMES } from '../bundle-ai-content';
import type { BundleValidator } from '../bundle-ai-content';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function make(files: Record<string, string>, resources: { id: string; path: string; kind: string }[]) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-bundle-')));
  dirs.push(root);
  const source = path.join(root, 'source');
  const target = path.join(root, 'out', 'ai-content');
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(source, rel)), { recursive: true });
    fs.writeFileSync(path.join(source, rel), text);
  }
  fs.mkdirSync(source, { recursive: true });
  fs.writeFileSync(
    path.join(source, 'frontx-content.json'),
    JSON.stringify({ manifestVersion: '1.0', resources: resources.map((r) => ({ ...r, entryPoint: false, userEditable: false })) }),
  );
  return { source, target };
}

const listAll = (dir: string, base = dir): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? (e.name === '.git' ? [`${path.relative(base, full)}/`] : listAll(full, base)) : [path.relative(base, full)];
  }).sort();

const passing: BundleValidator = () => ({ status: 'PASS', violations: [] });
const run = (source: string, target: string, validate: BundleValidator = passing) =>
  bundleAiContent({ contentRoot: source, targetDir: target, fs: createNodeBuildFs(), validate });

describe('bundleAiContent', () => {
  it('names the closed environment set', () => {
    expect(ENVIRONMENT_ENTRY_NAMES).toEqual(['.git', '.DS_Store', 'Thumbs.db']);
  });

  it('copies the manifest and exactly the declared resources, and no other file', async () => {
    const { source, target } = make(
      { 'DOC.md': 'doc', 'guides/a.md': 'a', 'guides/deep/b.md': 'b', 'undeclared.md': 'no', 'other/c.md': 'no' },
      [{ id: 'doc', path: 'DOC.md', kind: 'rule' }, { id: 'guides', path: 'guides/', kind: 'directory' }],
    );
    const result = await run(source, target);
    expect(result).toEqual({ ok: true, dir: target });
    expect(listAll(target)).toEqual(['DOC.md', 'frontx-content.json', 'guides/a.md', 'guides/deep/b.md']);
  });

  it('leaves .git, .DS_Store and Thumbs.db out of a directory resource at any depth, with whatever is inside a directory so named', async () => {
    const { source, target } = make(
      {
        'guides/a.md': 'a',
        'guides/.DS_Store': 'x',
        'guides/Thumbs.db': 'x',
        'guides/.git/config': 'x',
        'guides/deep/b.md': 'b',
        'guides/deep/.DS_Store': 'x',
        'guides/deep/Thumbs.db/inner.md': 'x',
        'guides/deep/more/.git/HEAD': 'x',
      },
      [{ id: 'guides', path: 'guides/', kind: 'directory' }],
    );
    const result = await run(source, target);
    expect(result.ok).toBe(true);
    expect(listAll(target)).toEqual(['frontx-content.json', 'guides/a.md', 'guides/deep/b.md']);
  });

  it('fails naming the resource and its path when a declared path is missing, copying nothing further', async () => {
    const { source, target } = make({ 'DOC.md': 'doc' }, [
      { id: 'doc', path: 'DOC.md', kind: 'rule' },
      { id: 'ghost', path: 'ghost/', kind: 'directory' },
    ]);
    const result = await run(source, target);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('ghost');
      expect(result.message).toContain('ghost/');
    }
  });

  it('validates the copied directory as a package content root and fails with the violations', async () => {
    const { source, target } = make({ 'DOC.md': 'doc' }, [{ id: 'doc', path: 'DOC.md', kind: 'rule' }]);
    const seen: { root: string; kind: string }[] = [];
    const result = await run(source, target, (_manifest, options) => {
      seen.push({ root: options.contentRoot, kind: options.contentRootKind });
      return { status: 'FAIL', violations: [{ field: 'resources[0]', code: 'X', message: 'first problem' }, { field: 'f', code: 'Y', message: 'second problem' }] };
    });
    expect(seen).toEqual([{ root: target, kind: 'package' }]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('first problem');
      expect(result.message).toContain('second problem');
    }
  });

  it('with the real validator, passes a clean copy and fails a copy holding an undeclared file', async () => {
    const clean = make({ 'DOC.md': 'A rule.\n' }, [{ id: 'frontx_doc', path: 'DOC.md', kind: 'rule' }]);
    expect((await run(clean.source, clean.target, validateContentManifest)).ok).toBe(true);
    // A stale earlier copy left in the target is an undeclared file of the package content root.
    fs.writeFileSync(path.join(clean.target, 'stale.md'), 'left over');
    const second = await run(clean.source, clean.target, validateContentManifest);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.message).toContain('stale.md');
  });

  it('fails when the manifest cannot be read as a resource list', async () => {
    const { source, target } = make({}, []);
    fs.writeFileSync(path.join(source, 'frontx-content.json'), '{ nope');
    const result = await run(source, target);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('frontx-content.json');
  });
});
