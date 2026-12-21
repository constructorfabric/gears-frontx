// `frontx init` against the real filesystem, in a temporary directory:
// first run, unchanged re-run, an edited default source, a resource removed
// between versions (cpt-frontx-feature-ai-content-install).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateContentManifest } from '@gears-frontx/ai-tooling';
import type { ContentManifest } from '@gears-frontx/ai-tooling';
import { createFsAiContentFs } from '../adapters/fs-ai-content';
import { readProvenanceRecords } from '../adapters/provenance-io';
import { sha256Hex } from '../ai-content/install-record';
import type { InitDeps, InstallRecord } from '../ai-content/types';
import { initCommand } from '../commands/init';

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-init-'));
  created.push(dir);
  return dir;
}

function writeBundle(dir: string, files: Record<string, string | Buffer>, resources: object[]): void {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'frontx-content.json'), JSON.stringify({ manifestVersion: '1.0', resources }));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
}

const BINARY = Buffer.from([0, 255, 128, 10, 13, 0, 1]);
const R = {
  agents: { id: 'real_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: false, userEditable: false },
  source: { id: 'real_source', path: 'sources/default-source.json', kind: 'data', entryPoint: false, userEditable: true },
  guides: { id: 'real_guides', path: 'guidelines/', kind: 'directory', entryPoint: false, userEditable: false },
  extra: { id: 'real_extra', path: 'extra/notes.md', kind: 'checklist', entryPoint: false, userEditable: false },
  blob: { id: 'real_blob', path: 'blob.bin', kind: 'data', entryPoint: false, userEditable: false },
};

function depsFor(project: string, bundle: string, version: string): InitDeps {
  return {
    fs: createFsAiContentFs(),
    cwd: project,
    version,
    bundledDir: bundle,
    validateManifest: (manifest, contentRoot) => validateContentManifest(manifest as ContentManifest, { contentRoot, contentRootKind: 'installed' }),
    readProvenanceRecords,
  };
}

function listAll(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const name of fs.readdirSync(d)) {
      const full = path.join(d, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else out[path.relative(dir, full).split(path.sep).join('/')] = fs.readFileSync(full).toString('latin1');
    }
  };
  walk(dir);
  return out;
}

const readRecord = (project: string): InstallRecord =>
  JSON.parse(fs.readFileSync(path.join(project, '.frontx/base/install-record.json'), 'utf8')) as InstallRecord;

describe('frontx init on the real filesystem', () => {
  it('installs, re-runs unchanged, preserves an edited default source and removes a dropped resource', async () => {
    const project = tmp();
    const bundle = path.join(tmp(), 'bundle');
    const v1 = {
      'AGENTS.md': 'agents v1',
      'sources/default-source.json': '{"v":1}',
      'guidelines/a.md': 'a',
      'guidelines/deep/b.md': 'b',
      'extra/notes.md': 'notes',
      'blob.bin': BINARY,
    };
    writeBundle(bundle, v1, [R.agents, R.source, R.guides, R.extra, R.blob]);

    // First run.
    const first = await initCommand([], depsFor(project, bundle, '1.0.0'));
    expect(first.ok).toBe(true);
    const base = path.join(project, '.frontx', 'base');
    expect(fs.readFileSync(path.join(base, 'blob.bin')).equals(BINARY)).toBe(true);
    expect(Object.keys(listAll(base)).sort()).toEqual([
      'AGENTS.md', 'blob.bin', 'extra/notes.md', 'frontx-content.json', 'guidelines/a.md',
      'guidelines/deep/b.md', 'install-record.json', 'sources/default-source.json',
    ]);
    const record = readRecord(project);
    expect(record.recordVersion).toBeTruthy();
    expect(record.installedVersion).toBe('1.0.0');
    expect(record.files.find((f) => f.path.endsWith('default-source.json'))?.hash).toBe(sha256Hex(Buffer.from('{"v":1}')));
    expect(record.files.filter((f) => f.hash !== undefined)).toHaveLength(1);
    expect(record.files).toContainEqual({ path: '.frontx/base/install-record.json', owner: 'base' });

    // Unchanged re-run: no file content changes.
    const snapshot = listAll(project);
    const second = await initCommand([], depsFor(project, bundle, '1.0.0'));
    expect(second.ok).toBe(true);
    expect(listAll(project)).toEqual(snapshot);
    if (second.ok) expect(second.message).toContain('Wrote 0, updated 0');

    // The user edits the default source; the next version changes it and drops a resource.
    fs.writeFileSync(path.join(base, 'sources/default-source.json'), '{"mine":true}');
    const { 'extra/notes.md': _dropped, ...kept } = v1;
    writeBundle(
      bundle,
      { ...kept, 'AGENTS.md': 'agents v2', 'sources/default-source.json': '{"v":2}' },
      [R.agents, R.source, R.guides, R.blob],
    );
    const third = await initCommand([], depsFor(project, bundle, '2.0.0'));
    expect(third.ok).toBe(true);
    expect(fs.readFileSync(path.join(base, 'sources/default-source.json'), 'utf8')).toBe('{"mine":true}');
    expect(fs.readFileSync(path.join(base, 'AGENTS.md'), 'utf8')).toBe('agents v2');
    expect(fs.existsSync(path.join(base, 'extra'))).toBe(false);
    expect(fs.existsSync(base)).toBe(true);
    const after = readRecord(project);
    expect(after.installedVersion).toBe('2.0.0');
    expect(after.files.find((f) => f.path.endsWith('default-source.json'))?.hash).toBe(sha256Hex(Buffer.from('{"v":1}')));
    expect(after.files.map((f) => f.path)).not.toContain('.frontx/base/extra/notes.md');
    if (third.ok) {
      expect(third.message).toContain('1.0.0 -> 2.0.0');
      expect(third.message).toContain('.frontx/base/sources/default-source.json');
    }
  });

  it('refuses a hostile record and leaves the project untouched, including a symlink out of the project', async () => {
    const project = tmp();
    const outside = tmp();
    fs.writeFileSync(path.join(outside, 'victim.txt'), 'precious');
    const bundle = path.join(tmp(), 'bundle');
    writeBundle(bundle, { 'AGENTS.md': 'x' }, [R.agents]);
    fs.mkdirSync(path.join(project, '.frontx/base'), { recursive: true });
    fs.symlinkSync(outside, path.join(project, '.frontx/base/link'));
    fs.writeFileSync(
      path.join(project, '.frontx/base/install-record.json'),
      JSON.stringify({
        recordVersion: '1', installedVersion: '0', tools: [], blocks: [],
        files: [{ path: '.frontx/base/link/victim.txt', owner: 'base' }],
      }),
    );
    const before = listAll(project);
    const result = await initCommand([], depsFor(project, bundle, '1.0.0'));
    expect(result).toMatchObject({ ok: false, reason: 'record' });
    expect(fs.readFileSync(path.join(outside, 'victim.txt'), 'utf8')).toBe('precious');
    expect(listAll(project)).toEqual(before);
  });

  it('refuses a tool-owned record entry on a file of the project and keeps the file', async () => {
    const project = tmp();
    const bundle = path.join(tmp(), 'bundle');
    writeBundle(bundle, { 'AGENTS.md': 'x' }, [R.agents]);
    expect((await initCommand([], depsFor(project, bundle, '1.0.0'))).ok).toBe(true);
    fs.writeFileSync(path.join(project, 'README.md'), 'mine');
    const record = readRecord(project);
    record.files.push({ path: 'README.md', owner: 'agents' });
    fs.writeFileSync(path.join(project, '.frontx/base/install-record.json'), JSON.stringify(record));
    const result = await initCommand([], depsFor(project, bundle, '1.0.0'));
    expect(result).toMatchObject({ ok: false, reason: 'record' });
    if (!result.ok) expect(result.message).toContain('README.md');
    expect(fs.readFileSync(path.join(project, 'README.md'), 'utf8')).toBe('mine');
  });
});
