// `frontx init` per-tool files against the real filesystem, in a temporary directory
// (cpt-frontx-feature-ai-content-install: pointers and marked blocks).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateContentManifest } from '@gears-frontx/ai-tooling';
import type { ContentManifest } from '@gears-frontx/ai-tooling';
import { createFsAiContentFs } from '../adapters/fs-ai-content';
import { readProvenanceRecords } from '../adapters/provenance-io';
import { beginMarker, endMarker } from '../ai-content/marked-block';
import type { InitDeps, InstallRecord } from '../ai-content/types';
import { initCommand } from '../commands/init';

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-tools-'));
  created.push(dir);
  return dir;
}

function writeBundle(dir: string, withRules: boolean): void {
  const resources = [
    { id: 'frontx_skill', path: 'SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
    { id: 'frontx_setup', path: 'skills/setup/SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
    ...(withRules ? [{ id: 'frontx_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false }] : []),
  ];
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'skills', 'setup'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'frontx-content.json'), JSON.stringify({ manifestVersion: '1.0', resources }));
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ecosystem\ndescription: "Routes: a request"\n---\n\n# eco\n');
  fs.writeFileSync(path.join(dir, 'skills', 'setup', 'SKILL.md'), '---\nname: setup\ndescription: Sets up\n---\n\n# setup\n');
  if (withRules) fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'rules\n');
}

function depsFor(project: string, bundle: string): InitDeps {
  return {
    fs: createFsAiContentFs(),
    cwd: project,
    version: '1.0.0',
    bundledDir: bundle,
    validateManifest: (manifest, contentRoot) => validateContentManifest(manifest as ContentManifest, { contentRoot, contentRootKind: 'installed' }),
    readProvenanceRecords,
  };
}

function tree(dir: string, base = dir): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out[`${path.relative(base, full)}/`] = '';
      Object.assign(out, tree(full, base));
    } else {
      out[path.relative(base, full)] = fs.readFileSync(full).toString('base64');
    }
  }
  return out;
}

describe('frontx init per-tool files on the real filesystem', () => {
  for (const args of [[], ['--tool', 'claude'], ['--tool', 'cursor']]) {
    it(`creates AGENTS.md and no CLAUDE.md in an empty folder (init ${args.join(' ') || 'with every tool'})`, async () => {
      const root = tmp();
      const bundle = path.join(root, 'bundle');
      const project = path.join(root, 'project');
      fs.mkdirSync(project);
      writeBundle(bundle, true);
      const result = await initCommand(args, depsFor(project, bundle));
      expect(result.ok).toBe(true);
      expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toContain(beginMarker('agents'));
      expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);
      expect(fs.readdirSync(project).filter((name) => /^claude/i.test(name))).toEqual([]);
    });
  }

  it('leaves a CLAUDE.md of the project byte-identical and reports the hint naming it', async () => {
    const root = tmp();
    const bundle = path.join(root, 'bundle');
    const project = path.join(root, 'project');
    fs.mkdirSync(project);
    writeBundle(bundle, true);
    fs.writeFileSync(path.join(project, 'CLAUDE.md'), '# Our Claude notes\r\nkeep me\n');
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(project, 'CLAUDE.md'), 'utf8')).toBe('# Our Claude notes\r\nkeep me\n');
    expect(result.ok && result.message).toContain('Hint: Claude Code reads CLAUDE.md instead of AGENTS.md');
    expect(result.ok && result.message).toContain('Add the line @AGENTS.md to CLAUDE.md at the project root');
    fs.appendFileSync(path.join(project, 'CLAUDE.md'), '@AGENTS.md\n');
    const again = await initCommand([], depsFor(project, bundle));
    expect(again.ok && again.message).not.toContain('Hint:');
  });

  it('writes pointers and the AGENTS.md block, keeps user text, re-runs byte-identically and lists everything in the record', async () => {
    const root = tmp();
    const bundle = path.join(root, 'bundle');
    const project = path.join(root, 'project');
    fs.mkdirSync(project);
    writeBundle(bundle, true);
    const userTop = '# Mine\n\nmy rules\n';
    fs.writeFileSync(path.join(project, 'AGENTS.md'), userTop);

    const first = await initCommand([], depsFor(project, bundle));
    expect(first.ok).toBe(true);
    const afterFirst = tree(project);
    const second = await initCommand([], depsFor(project, bundle));
    expect(second.ok).toBe(true);
    expect(tree(project)).toEqual(afterFirst);

    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8').startsWith(`${userTop}\n${beginMarker('agents')}\n`)).toBe(true);
    expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);
    const pointer = fs.readFileSync(path.join(project, '.agents', 'skills', 'frontx-ecosystem', 'SKILL.md'), 'utf8');
    expect(pointer).toContain('name: frontx-ecosystem\ndescription: "Routes: a request"\n');

    const record = JSON.parse(fs.readFileSync(path.join(project, '.frontx', 'base', 'install-record.json'), 'utf8')) as InstallRecord;
    const listed = new Set(record.files.map((f) => f.path));
    const onDisk = Object.keys(afterFirst).filter((k) => !k.endsWith('/') && k !== 'AGENTS.md');
    for (const file of onDisk) expect(listed.has(file)).toBe(true);
    expect(record.blocks.map((b) => `${b.path}:${b.owner}`)).toEqual(['AGENTS.md:agents']);
    expect(listed.has('AGENTS.md')).toBe(false);
  });

  it('leaves the project directory byte-identical when AGENTS.md holds a malformed marker', async () => {
    const root = tmp();
    const bundle = path.join(root, 'bundle');
    const project = path.join(root, 'project');
    fs.mkdirSync(project);
    writeBundle(bundle, true);
    fs.writeFileSync(path.join(project, 'AGENTS.md'), `mine\n${beginMarker('agents')}\nunclosed\n`);
    fs.writeFileSync(path.join(project, 'CLAUDE.md'), 'fine\n');
    const before = tree(project);
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('plan-refused');
      expect(result.message).toContain('line 2');
    }
    expect(tree(project)).toEqual(before);
  });

  it('removes a recorded block text only and keeps the file and the user text on a refresh without the rules document', async () => {
    const root = tmp();
    const bundle = path.join(root, 'bundle');
    const project = path.join(root, 'project');
    fs.mkdirSync(project);
    writeBundle(bundle, true);
    fs.writeFileSync(path.join(project, 'AGENTS.md'), 'top\n');
    await initCommand([], depsFor(project, bundle));
    writeBundle(bundle, false);
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toBe(`top\n\n${beginMarker('agents')}\n${endMarker('agents')}\n`);
  });

  it('removes a pointer folder with its pointer and leaves a user skill beside it', async () => {
    const root = tmp();
    const bundle = path.join(root, 'bundle');
    const project = path.join(root, 'project');
    fs.mkdirSync(project);
    writeBundle(bundle, true);
    await initCommand(['--tool', 'cursor'], depsFor(project, bundle));
    fs.mkdirSync(path.join(project, '.agents', 'skills', 'mine'), { recursive: true });
    fs.writeFileSync(path.join(project, '.agents', 'skills', 'mine', 'SKILL.md'), 'user');
    const drop = JSON.parse(fs.readFileSync(path.join(bundle, 'frontx-content.json'), 'utf8')) as { resources: { id: string }[] };
    drop.resources = drop.resources.filter((r) => r.id !== 'frontx_setup');
    fs.writeFileSync(path.join(bundle, 'frontx-content.json'), JSON.stringify(drop));
    fs.rmSync(path.join(bundle, 'skills'), { recursive: true });
    const result = await initCommand(['--tool', 'cursor'], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(fs.existsSync(path.join(project, '.agents', 'skills', 'frontx-setup'))).toBe(false);
    expect(fs.existsSync(path.join(project, '.agents', 'skills', 'frontx-ecosystem', 'SKILL.md'))).toBe(true);
    expect(fs.readFileSync(path.join(project, '.agents', 'skills', 'mine', 'SKILL.md'), 'utf8')).toBe('user');
  });

  it('never removes a recorded root rules file that init created and that becomes stale', async () => {
    const root = tmp();
    const bundle = path.join(root, 'bundle');
    const project = path.join(root, 'project');
    fs.mkdirSync(project);
    writeBundle(bundle, true);
    await initCommand([], depsFor(project, bundle));
    expect(fs.existsSync(path.join(project, 'AGENTS.md'))).toBe(true);
    const recordFile = path.join(project, '.frontx/base/install-record.json');
    const record = JSON.parse(fs.readFileSync(recordFile, 'utf8')) as InstallRecord;
    record.blocks = record.blocks.filter((b) => b.path !== 'AGENTS.md');
    if (!record.files.some((f) => f.path === 'AGENTS.md')) record.files.push({ path: 'AGENTS.md', owner: 'agents' });
    fs.writeFileSync(recordFile, JSON.stringify(record));
    writeBundle(bundle, false);
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(fs.existsSync(path.join(project, 'AGENTS.md'))).toBe(true);
  });
});
