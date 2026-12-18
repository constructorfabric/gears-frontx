// The install record's files are non-content for `seed` and `add`
// (cpt-frontx-algo-cli-scaffolding-install-record-guard,
// cpt-frontx-dod-cli-scaffolding-install-record-exemption,
// cpt-frontx-dod-ai-content-install-seed-add-exemption), against the real filesystem.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateContentManifest } from '@gears-frontx/ai-tooling';
import type { ContentManifest } from '@gears-frontx/ai-tooling';
import { createFsAiContentFs } from '../adapters/fs-ai-content';
import { createFsReadProjectFileFn, createFsWriteFileFn } from '../adapters/fs-project-io';
import { createFsProvenanceWriteFn, readProvenanceRecords } from '../adapters/provenance-io';
import { createFsListEntryFilesFn, createFsReadTargetDirFn } from '../adapters/fs-target-dir';
import { createFsReadTargetPathStateFn } from '../adapters/fs-target-path';
import { readInstallRecord } from '../ai-content/install-record';
import type { InitDeps } from '../ai-content/types';
import { addTemplate } from '../commands/add-template';
import { initCommand } from '../commands/init';
import type { InstallRecordPort } from '../commands/install-record-guard';
import { seedRepository } from '../commands/seed-repository';
import type { InventoryEntry } from '../inventory/types';
import { InventoryState } from '../inventory/types';
import type { TemplateManifest } from '../manifest/types';
import type { ContentItem, ReadContentItemsFn } from '../scaffold/types';

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-record-guard-'));
  created.push(dir);
  return dir;
}

function writeBundle(dir: string): void {
  fs.mkdirSync(path.join(dir, 'skills', 'setup'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'frontx-content.json'),
    JSON.stringify({
      manifestVersion: '1.0',
      resources: [
        { id: 'frontx_skill', path: 'SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
        { id: 'frontx_setup', path: 'skills/setup/SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
        { id: 'frontx_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false },
      ],
    }),
  );
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ecosystem\ndescription: Routes\n---\n\n# eco\n');
  fs.writeFileSync(path.join(dir, 'skills', 'setup', 'SKILL.md'), '---\nname: setup\ndescription: Sets up\n---\n\n# setup\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'rules\n');
}

/** An empty project directory, and an init-deps bound to a fresh bundle. */
function workspace(): { project: string; init: (args?: string[]) => ReturnType<typeof initCommand> } {
  const root = tmp();
  const bundle = path.join(root, 'bundle');
  const project = path.join(root, 'project');
  fs.mkdirSync(project);
  writeBundle(bundle);
  const deps: InitDeps = {
    fs: createFsAiContentFs(),
    cwd: project,
    version: '1.0.0',
    bundledDir: bundle,
    validateManifest: (manifest, contentRoot) => validateContentManifest(manifest as ContentManifest, { contentRoot }),
  };
  return { project, init: (args = []) => initCommand(args, deps) };
}

const port: InstallRecordPort = {
  readRecord: (targetDir) => readInstallRecord(targetDir, createFsAiContentFs()),
  listEntryFiles: createFsListEntryFilesFn(),
};

const registry = new Map<string, ContentItem[]>();
const readContentFn: ReadContentItemsFn = async (entry) => registry.get(entry.name) ?? [];

function template(name: string, subtrees: string[], items: ContentItem[]): InventoryEntry {
  const manifest: TemplateManifest = {
    name,
    version: '1.0.0',
    ownershipBoundaries: { exclusiveSubtrees: subtrees, sharedFiles: [] },
  };
  registry.set(name, items);
  return { name, source: `github:acme/${name}@v1.0.0`, ref: 'v1.0.0', status: InventoryState.INSTALLED, content: JSON.stringify(manifest) };
}

const plain = template('plain', ['plain/'], [{ path: 'plain/index.ts', content: 'export const a = 1;' }]);
const claimsRoot = template('claims-root', ['AGENTS.md', 'plain-two/'], [
  { path: 'AGENTS.md', content: 'template rules' },
  { path: 'plain-two/index.ts', content: 'export {};' },
]);
const claimsSkills = template('claims-skills', ['.claude/skills/'], [{ path: '.claude/skills/own/SKILL.md', content: 'x' }]);

function seed(project: string, entry: InventoryEntry) {
  return seedRepository(
    entry.name,
    project,
    () => entry,
    readContentFn,
    createFsWriteFileFn(),
    createFsProvenanceWriteFn(),
    createFsReadTargetDirFn(),
    createFsReadProjectFileFn(),
    port,
  );
}

function add(project: string, entry: InventoryEntry) {
  return addTemplate(
    entry.name,
    project,
    () => entry,
    async () => [entry],
    readContentFn,
    createFsWriteFileFn(),
    readProvenanceRecords,
    createFsProvenanceWriteFn(),
    createFsReadTargetPathStateFn(),
    createFsReadProjectFileFn(),
    port,
  );
}

function snapshot(dir: string, paths: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else out[path.relative(dir, full)] = fs.readFileSync(full).toString('base64');
    }
  };
  for (const rel of paths) walk(path.join(dir, rel));
  return out;
}

// inst-ir-non-content / inst-ir-check-recursive — cpt-frontx-dod-cli-scaffolding-install-record-exemption
describe('seed into a project frontx init has set up', () => {
  it('seeds an initialised empty folder and leaves the install byte-identical', async () => {
    const { project, init } = workspace();
    expect((await init()).ok).toBe(true);
    const before = snapshot(project, ['.frontx', '.claude', '.agents']);
    const agentsBefore = fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8');
    const claudeBefore = fs.readFileSync(path.join(project, 'CLAUDE.md'), 'utf8');

    const result = await seed(project, plain);

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(project, 'plain', 'index.ts'), 'utf8')).toBe('export const a = 1;');
    expect(snapshot(project, ['.frontx/base', '.claude', '.agents'])).toEqual(before);
    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toBe(agentsBefore);
    expect(fs.readFileSync(path.join(project, 'CLAUDE.md'), 'utf8')).toBe(claudeBefore);
  });

  it('refuses an initialised folder holding one stray file, naming it and not the recorded entries', async () => {
    const { project, init } = workspace();
    await init();
    fs.writeFileSync(path.join(project, 'notes.txt'), 'mine');

    const result = await seed(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('target-not-empty');
    expect(result.message).toContain('notes.txt');
    expect(result.message).toContain('holds 1 entry');
    for (const recorded of ['.frontx', '.claude', '.agents', 'CLAUDE.md', 'AGENTS.md']) {
      expect(result.message).not.toContain(recorded);
    }
    expect(fs.existsSync(path.join(project, 'plain'))).toBe(false);
  });

  it('refuses a stray file nested inside a recorded directory, naming it', async () => {
    const { project, init } = workspace();
    await init();
    fs.writeFileSync(path.join(project, '.frontx', 'base', 'stray.md'), 'mine');

    const result = await seed(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('target-not-empty');
    expect(result.message).toContain('.frontx/base/stray.md');
    expect(result.message).not.toContain('install-record.json');
    expect(fs.existsSync(path.join(project, 'plain'))).toBe(false);
  });

  it('ignores environment-owned files inside recorded directories, leaving them in place', async () => {
    const { project, init } = workspace();
    await init();
    const finder = path.join(project, '.claude', 'skills', '.DS_Store');
    const thumbs = path.join(project, '.frontx', 'base', 'Thumbs.db');
    fs.mkdirSync(path.dirname(finder), { recursive: true });
    fs.writeFileSync(finder, 'finder');
    fs.writeFileSync(thumbs, 'thumbs');

    const result = await seed(project, plain);

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(finder, 'utf8')).toBe('finder');
    expect(fs.readFileSync(thumbs, 'utf8')).toBe('thumbs');
  });

  it('still refuses and names a stray ordinary file beside environment-owned files', async () => {
    const { project, init } = workspace();
    await init();
    fs.mkdirSync(path.join(project, '.claude', 'skills'), { recursive: true });
    fs.writeFileSync(path.join(project, '.claude', 'skills', '.DS_Store'), 'finder');
    fs.writeFileSync(path.join(project, '.frontx', 'base', 'Thumbs.db'), 'thumbs');
    fs.writeFileSync(path.join(project, '.frontx', 'base', 'stray.md'), 'mine');

    const result = await seed(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('.frontx/base/stray.md');
    expect(result.message).not.toContain('.DS_Store');
    expect(result.message).not.toContain('Thumbs.db');
  });

  it('skips a .git directory nested inside a recorded directory without walking it', async () => {
    const { project, init } = workspace();
    await init();
    const nested = path.join(project, '.frontx', 'base', '.git', 'objects');
    fs.mkdirSync(nested, { recursive: true });
    fs.writeFileSync(path.join(nested, 'pack'), 'x');

    const result = await seed(project, plain);

    expect(result.ok).toBe(true);
    expect(fs.existsSync(path.join(nested, 'pack'))).toBe(true);
  });

  it('refuses a stray file in a tool folder beside a recorded pointer', async () => {
    const { project, init } = workspace();
    await init();
    fs.writeFileSync(path.join(project, '.claude', 'settings.json'), '{}');

    const result = await seed(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('.claude/settings.json');
  });

  it('does not follow a symlink inside a recorded directory out of the project, and refuses it', async () => {
    const { project, init } = workspace();
    await init();
    const outside = tmp();
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'x');
    fs.symlinkSync(outside, path.join(project, '.frontx', 'base', 'link'));

    const result = await seed(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('.frontx/base/link');
    expect(result.message).not.toContain('secret.txt');
  });

  it('refuses a template declaring root AGENTS.md into an initialised folder, naming the path, writing nothing', async () => {
    const { project, init } = workspace();
    await init();
    const agentsBefore = fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8');

    const result = await seed(project, claimsRoot);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('template-declares-recorded-path');
    expect(result.message).toContain('"AGENTS.md"');
    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toBe(agentsBefore);
    expect(fs.existsSync(path.join(project, 'plain-two'))).toBe(false);
    expect(fs.existsSync(path.join(project, '.frontx', 'provenance.json'))).toBe(false);
  });

  it('refuses a template whose subtree contains a recorded pointer, compared by whole segments', async () => {
    const { project, init } = workspace();
    await init();
    const result = await seed(project, claimsSkills);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('template-declares-recorded-path');
    expect(result.message).toContain('.claude/skills/frontx-');
  });

  it('exempts nothing when the record is malformed: the seed is refused and nothing is written', async () => {
    const { project, init } = workspace();
    await init();
    fs.writeFileSync(path.join(project, '.frontx', 'base', 'install-record.json'), '{ not json');

    const result = await seed(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('install-record-refused');
    expect(result.message).toContain('install-record.json');
    expect(fs.existsSync(path.join(project, 'plain'))).toBe(false);
  });

  it('refuses a record that lists a path outside the project, naming it, and writes nothing', async () => {
    const { project, init } = workspace();
    await init();
    const recordPath = path.join(project, '.frontx', 'base', 'install-record.json');
    const record = JSON.parse(fs.readFileSync(recordPath, 'utf8')) as { files: { path: string; owner: string }[] };
    record.files.push({ path: '../escape.txt', owner: 'base' });
    fs.writeFileSync(recordPath, JSON.stringify(record));

    const result = await seed(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('../escape.txt');
    expect(fs.existsSync(path.join(project, 'plain'))).toBe(false);
  });

  it('treats a root AGENTS.md that only received a block as content, since the record lists it in blocks only', async () => {
    const { project, init } = workspace();
    fs.writeFileSync(path.join(project, 'AGENTS.md'), '# mine\n');
    await init(['--tool', 'cursor']);

    const result = await seed(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('AGENTS.md');
    expect(result.message).toContain('holds 1 entry');
  });

  it('treats a root AGENTS.md that init created as non-content', async () => {
    const { project, init } = workspace();
    await init(['--tool', 'cursor']);
    expect((await seed(project, plain)).ok).toBe(true);
  });

  it('still seeds after init, then init --tool claude, with the other tools files kept in the record', async () => {
    const { project, init } = workspace();
    expect((await init()).ok).toBe(true);
    expect((await init(['--tool', 'claude'])).ok).toBe(true);
    const record = JSON.parse(fs.readFileSync(path.join(project, '.frontx', 'base', 'install-record.json'), 'utf8')) as {
      files: { path: string }[];
    };
    expect(record.files.some((f) => f.path.startsWith('.agents/skills/'))).toBe(true);
    expect(record.files.some((f) => f.path.startsWith('.claude/skills/'))).toBe(true);

    const result = await seed(project, plain);

    expect(result.ok).toBe(true);
  });
});

// inst-add-resolve-set / inst-add-check-ground-free — cpt-frontx-dod-cli-scaffolding-install-record-exemption
describe('add into a project frontx init has set up', () => {
  it('behaves as before for paths no recorded file touches', async () => {
    const { project, init } = workspace();
    await init();
    fs.writeFileSync(path.join(project, 'notes.txt'), 'mine');

    const result = await add(project, plain);

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(project, 'plain', 'index.ts'), 'utf8')).toBe('export const a = 1;');
    expect(fs.readFileSync(path.join(project, 'notes.txt'), 'utf8')).toBe('mine');
  });

  it('refuses a template declaring a recorded path, naming the target and the path, writing nothing', async () => {
    const { project, init } = workspace();
    await init();

    const result = await add(project, claimsRoot);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('template-declares-recorded-path');
    expect(result.message).toContain('"AGENTS.md"');
    expect(result.message).toContain(project);
    expect(fs.existsSync(path.join(project, 'plain-two'))).toBe(false);
  });

  it('refuses when the record is refused by its path guard', async () => {
    const { project, init } = workspace();
    await init();
    fs.writeFileSync(path.join(project, '.frontx', 'base', 'install-record.json'), '[]');

    const result = await add(project, plain);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('install-record-refused');
    expect(fs.existsSync(path.join(project, 'plain'))).toBe(false);
  });
});
