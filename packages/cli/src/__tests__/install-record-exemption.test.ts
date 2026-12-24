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
import { rewriteBundleList } from '../ai-content/rewrite-bundle-list';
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
  rewrites.length = 0;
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
        { id: 'frontx_default_source', path: 'sources/default-source.json', kind: 'data', entryPoint: false, userEditable: true },
      ],
    }),
  );
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ecosystem\ndescription: Routes\n---\n\n# eco\n');
  fs.writeFileSync(path.join(dir, 'skills', 'setup', 'SKILL.md'), '---\nname: setup\ndescription: Sets up\n---\n\n# setup\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'rules\n');
  fs.mkdirSync(path.join(dir, 'sources'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'sources', 'default-source.json'), '{"v":1}\n');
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
    validateManifest: (manifest, contentRoot) => validateContentManifest(manifest as ContentManifest, { contentRoot, contentRootKind: 'installed' }),
    readProvenanceRecords,
  };
  return { project, init: (args = []) => initCommand(args, deps) };
}

/** The real port, counting the rewrites it is asked for. */
const rewrites: string[] = [];
const port: InstallRecordPort = {
  readRecord: (targetDir) => readInstallRecord(targetDir, createFsAiContentFs()),
  listEntryFiles: createFsListEntryFilesFn(),
  rewriteBundleList: (projectDir) => {
    rewrites.push(projectDir);
    return rewriteBundleList(projectDir, { fs: createFsAiContentFs(), readProvenanceRecords });
  },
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
const claimsAgents = template('claims-agents', ['AGENTS.md', 'plain-two/'], [
  { path: 'AGENTS.md', content: 'template rules' },
  { path: 'plain-two/index.ts', content: 'export {};' },
]);
const claimsClaude = template('claims-claude', ['CLAUDE.md', 'plain-three/'], [
  { path: 'CLAUDE.md', content: '# template claude rules\n' },
  { path: 'plain-three/index.ts', content: 'export {};' },
]);
const bundleA = template('bundle-a', ['.frontx/ai/bundle-a/'], [{ path: '.frontx/ai/bundle-a/guide.md', content: 'a' }]);
const bundleB = template('bundle-b', ['.frontx/ai/bundle-b/'], [{ path: '.frontx/ai/bundle-b/guide.md', content: 'b' }]);
const claimsBase = template('claims-base', ['.frontx/base/'], [{ path: '.frontx/base/own.md', content: 'x' }]);
const claimsAgentSkills = template('claims-agent-skills', ['.agents/skills/'], [{ path: '.agents/skills/own/SKILL.md', content: 'x' }]);
const claimsSkills = template('claims-skills', ['.claude/skills/'], [{ path: '.claude/skills/own/SKILL.md', content: 'x' }]);

function seed(project: string, entry: InventoryEntry, installRecordPort: InstallRecordPort | null = port) {
  return seedRepository(
    entry.name,
    project,
    () => entry,
    readContentFn,
    createFsWriteFileFn(),
    createFsProvenanceWriteFn(),
    createFsReadTargetDirFn(),
    createFsReadProjectFileFn(),
    installRecordPort ?? undefined,
  );
}

function add(project: string, entry: InventoryEntry, installed: InventoryEntry[] = [entry], installRecordPort: InstallRecordPort = port) {
  return addTemplate(
    entry.name,
    project,
    (name) => installed.find((candidate) => candidate.name === name),
    async () => installed,
    readContentFn,
    createFsWriteFileFn(),
    readProvenanceRecords,
    createFsProvenanceWriteFn(),
    createFsReadTargetPathStateFn(),
    createFsReadProjectFileFn(),
    installRecordPort,
  );
}

/** The block of an owner as the file holds it: both markers and the text between them. */
function blockOf(text: string, owner = 'agents'): string {
  const begin = `<!-- frontx:ai-content:${owner} begin -->`;
  const end = `<!-- frontx:ai-content:${owner} end -->`;
  return text.slice(text.indexOf(begin), text.indexOf(end) + end.length);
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
  // cpt-frontx-dod-ai-content-install-refresh: after the record is deleted, init lists each user-editable file again.
  it('treats a user-editable file as non-content after init re-listed it from a deleted record', async () => {
    const { project, init } = workspace();
    await init();
    const source = path.join(project, '.frontx', 'base', 'sources', 'default-source.json');
    fs.writeFileSync(source, 'edited by the developer');
    fs.rmSync(path.join(project, '.frontx', 'base', 'install-record.json'));
    // The root rules file is left out of this scenario: a file that existed before init is listed only through its block,
    // and how seed treats it is the seed guard's own specification.
    fs.rmSync(path.join(project, 'AGENTS.md'));
    const rerun = await init();
    expect(rerun.ok).toBe(true);
    if (rerun.ok) expect(rerun.message).toContain('Left alone (edited');
    const read = await readInstallRecord(project, createFsAiContentFs());
    expect(read.ok && read.record?.files.some((f) => f.path === '.frontx/base/sources/default-source.json' && f.hash !== undefined)).toBe(true);
    // A later refresh still reports it as edited.
    const again = await init();
    if (again.ok) expect(again.message).toContain('default-source.json');

    const result = await seed(project, plain);

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(source, 'utf8')).toBe('edited by the developer');
  });

  it('seeds an initialised empty folder and leaves the install byte-identical', async () => {
    const { project, init } = workspace();
    expect((await init()).ok).toBe(true);
    const before = snapshot(project, ['.frontx', '.claude', '.agents']);
    const agentsBefore = fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8');
    expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);

    const result = await seed(project, plain);

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(project, 'plain', 'index.ts'), 'utf8')).toBe('export const a = 1;');
    expect(snapshot(project, ['.frontx/base', '.claude', '.agents'])).toEqual(before);
    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toBe(agentsBefore);
    expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);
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

  it('still refuses a template declaring a path under .frontx/base/ (the reserved namespace), writing nothing', async () => {
    const { project, init } = workspace();
    await init();
    const before = snapshot(project, ['.frontx']);

    const result = await seed(project, claimsBase);

    expect(result.ok).toBe(false);
    expect(snapshot(project, ['.frontx'])).toEqual(before);
    expect(fs.existsSync(path.join(project, '.frontx', 'base', 'own.md'))).toBe(false);
  });

  it('refuses a template whose subtree contains a recorded pointer, compared by whole segments', async () => {
    const { project, init } = workspace();
    await init();
    const result = await seed(project, claimsSkills);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('template-declares-recorded-path');
    expect(result.message).toContain('.claude/skills/frontx-');
    expect(result.message).toContain('lists as written by frontx init');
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

  it('refuses a template declaring a pointer path at add, naming the target and the path, writing nothing', async () => {
    const { project, init } = workspace();
    await init();

    const result = await add(project, claimsSkills);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('template-declares-recorded-path');
    expect(result.message).toContain('.claude/skills/frontx-');
    expect(result.message).toContain(project);
    expect(fs.existsSync(path.join(project, '.frontx', 'provenance.json'))).toBe(false);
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

const POINTER = 'FrontX rules for this project: read `.frontx/base/AGENTS.md` and follow it.';
const listedBlock = (owner: string, ...bundles: string[]): string =>
  `<!-- frontx:ai-content:${owner} begin -->\n${POINTER}\n` +
  (bundles.length === 0 ? '' : `\nApplied templates keep their guidance for agents in these folders:\n${bundles.map((b) => `- \`.frontx/ai/${b}/\`\n`).join('')}`) +
  `<!-- frontx:ai-content:${owner} end -->`;

function readRoot(project: string, file: 'AGENTS.md' | 'CLAUDE.md'): string {
  return fs.readFileSync(path.join(project, file), 'utf8');
}

/** The text of a root rules file outside its block, i.e. with the whole block cut out. */
function outsideBlock(text: string, owner: string): string {
  return text.replace(blockOf(text, owner), '');
}

// inst-seed-if-contract-rejected / inst-add-if-contract-rejected — cpt-frontx-dod-cli-scaffolding-boundary-declared-assembly
describe('a template declaring a root rules file is refused by the manifest contract', () => {
  for (const [label, entry, file] of [
    ['AGENTS.md', claimsAgents, 'AGENTS.md'],
    ['CLAUDE.md', claimsClaude, 'CLAUDE.md'],
  ] as const) {
    for (const command of ['seed', 'add'] as const) {
      for (const initialised of [true, false]) {
        it(`${command} refuses a template declaring ${label} ${initialised ? 'after' : 'without'} frontx init, writing nothing`, async () => {
          const { project, init } = workspace();
          if (initialised) await init();
          const before = initialised ? snapshot(project, ['.frontx', '.claude', '.agents']) : {};
          // init writes AGENTS.md and never CLAUDE.md.
          const rootBefore = fs.existsSync(path.join(project, file)) ? readRoot(project, file) : undefined;
          expect(rootBefore === undefined).toBe(!initialised || file === 'CLAUDE.md');

          const result = command === 'seed' ? await seed(project, entry) : await add(project, entry);

          expect(result.ok).toBe(false);
          if (result.ok) return;
          expect(result.reason).toBe('unresolved');
          expect(result.message).toContain(`"${entry.name}"`);
          expect(result.message).toContain('root rules file');
          expect(result.message).toContain(file);
          expect(result.message).toContain('no files written');
          expect(rewrites).toEqual([]);
          expect(fs.existsSync(path.join(project, 'plain-two'))).toBe(false);
          expect(fs.existsSync(path.join(project, 'plain-three'))).toBe(false);
          expect(fs.existsSync(path.join(project, '.frontx', 'provenance.json'))).toBe(false);
          if (initialised) expect(snapshot(project, ['.frontx', '.claude', '.agents'])).toEqual(before);
          if (rootBefore !== undefined) expect(readRoot(project, file)).toBe(rootBefore);
          else expect(fs.existsSync(path.join(project, file))).toBe(false);
        });
      }
    }
  }

  it('reports the contract rejection before the install-record guard', async () => {
    const { project, init } = workspace();
    await init();
    const both = template('both', ['AGENTS.md', '.frontx/base/'], [{ path: 'AGENTS.md', content: 'x' }]);

    const result = await seed(project, both);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unresolved');
    expect(result.message).toContain('root rules file');
  });
});

// inst-seed-check-declares-recorded / inst-add-check-declares-recorded — cpt-frontx-dod-cli-scaffolding-install-record-exemption
describe('a template declaring any recorded path is refused', () => {
  for (const [label, entry, prefix] of [
    ['a .claude pointer path', claimsSkills, '.claude/skills/frontx-'],
    ['a .agents pointer path', claimsAgentSkills, '.agents/skills/frontx-'],
  ] as const) {
    it(`seed and add refuse ${label} with the path named, writing nothing`, async () => {
      const { project, init } = workspace();
      await init();
      const before = snapshot(project, ['.frontx', '.claude', '.agents']);
      const agents = readRoot(project, 'AGENTS.md');

      for (const result of [await seed(project, entry), await add(project, entry)]) {
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.reason).toBe('template-declares-recorded-path');
        expect(result.message).toContain(prefix);
        expect(result.message).toContain(project);
      }
      expect(snapshot(project, ['.frontx', '.claude', '.agents'])).toEqual(before);
      expect(readRoot(project, 'AGENTS.md')).toBe(agents);
      expect(fs.existsSync(path.join(project, '.frontx', 'provenance.json'))).toBe(false);
      expect(rewrites).toEqual([]);
    });
  }
});

// inst-seed-rewrite-bundle-list / inst-add-rewrite-bundle-list / inst-seed-return-done / inst-add-return-done
// — cpt-frontx-dod-cli-scaffolding-install-record-exemption, cpt-frontx-dod-ai-content-install-seed-add-exemption
describe('seed and add rewrite the bundle list in the root rules blocks', () => {
  it('seed of a template with a bundle leaves the pointer plus the list, bytes outside the markers and the install record unchanged', async () => {
    const { project, init } = workspace();
    await init();
    const agentsBefore = readRoot(project, 'AGENTS.md');
    const recordBefore = snapshot(project, ['.frontx/base', '.claude', '.agents']);

    const result = await seed(project, bundleA);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
    expect(rewrites).toEqual([project]);
    expect(blockOf(readRoot(project, 'AGENTS.md'))).toBe(listedBlock('agents', 'bundle-a'));
    expect(outsideBlock(readRoot(project, 'AGENTS.md'), 'agents')).toBe(outsideBlock(agentsBefore, 'agents'));
    expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);
    expect(snapshot(project, ['.frontx/base', '.claude', '.agents'])).toEqual(recordBefore);
    expect(fs.readFileSync(path.join(project, '.frontx', 'ai', 'bundle-a', 'guide.md'), 'utf8')).toBe('a');
    expect(fs.existsSync(path.join(project, '.frontx', 'provenance.json'))).toBe(true);
    // The template text is nowhere in the root rules files.
    expect(readRoot(project, 'AGENTS.md')).not.toContain('template rules');
  });

  it('a following add of a second template with a bundle lists both in order, and a seed-then-add record stays byte-identical', async () => {
    const { project, init } = workspace();
    await init();
    expect((await seed(project, bundleB)).ok).toBe(true);
    const recordPath = path.join(project, '.frontx', 'base', 'install-record.json');
    const recordBefore = fs.readFileSync(recordPath, 'utf8');

    const result = await add(project, bundleA, [bundleA, bundleB]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.warnings).toEqual([]);
    expect(rewrites).toHaveLength(2);
    expect(blockOf(readRoot(project, 'AGENTS.md'))).toBe(listedBlock('agents', 'bundle-a', 'bundle-b'));
    expect(fs.readFileSync(recordPath, 'utf8')).toBe(recordBefore);
  });

  it('add leaves a CLAUDE.md of the project byte-identical while it rewrites the AGENTS.md list', async () => {
    const { project, init } = workspace();
    await init();
    expect((await seed(project, bundleB)).ok).toBe(true);
    fs.writeFileSync(path.join(project, 'CLAUDE.md'), '# ours\n@AGENTS.md\n');

    const result = await add(project, bundleA, [bundleA, bundleB]);

    expect(result.ok).toBe(true);
    expect(blockOf(readRoot(project, 'AGENTS.md'))).toBe(listedBlock('agents', 'bundle-a', 'bundle-b'));
    expect(readRoot(project, 'CLAUDE.md')).toBe('# ours\n@AGENTS.md\n');
  });

  it('seed and add of a template without a bundle attempt no rewrite and leave the root files untouched', async () => {
    const { project, init } = workspace();
    await init();
    const agents = readRoot(project, 'AGENTS.md');

    const seeded = await seed(project, plain);
    expect(seeded.ok).toBe(true);
    const another = template('plain-b', ['plain-b/'], [{ path: 'plain-b/index.ts', content: 'export {};' }]);
    const added = await add(project, another, [plain, another]);
    expect(added.ok).toBe(true);

    expect(rewrites).toEqual([]);
    expect(readRoot(project, 'AGENTS.md')).toBe(agents);
  });

  it('writes no root rules file in a project where init never ran', async () => {
    const { project } = workspace();

    const seeded = await seed(project, bundleA);

    expect(seeded.ok).toBe(true);
    if (seeded.ok) expect(seeded.warnings).toEqual([]);
    expect(fs.existsSync(path.join(project, 'AGENTS.md'))).toBe(false);
    expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);

    const added = await add(project, bundleB, [bundleA, bundleB]);
    expect(added.ok).toBe(true);
    expect(fs.existsSync(path.join(project, 'AGENTS.md'))).toBe(false);
    expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);
  });

  it('attempts no rewrite when the port supplies none', async () => {
    const { project, init } = workspace();
    await init();
    const agents = readRoot(project, 'AGENTS.md');

    const result = await seed(project, bundleA, { readRecord: port.readRecord, listEntryFiles: port.listEntryFiles });

    expect(result.ok).toBe(true);
    expect(readRoot(project, 'AGENTS.md')).toBe(agents);
  });

  const warningCases: [string, (project: string) => void, string][] = [
    ['the root file was deleted by the person', (project) => fs.rmSync(path.join(project, 'AGENTS.md')), 'does not exist'],
    ['its markers were removed', (project) => fs.writeFileSync(path.join(project, 'AGENTS.md'), 'my own text\n'), 'holds no frontx:ai-content:agents block'],
    [
      'its markers are malformed',
      (project) => fs.writeFileSync(path.join(project, 'AGENTS.md'), '<!-- frontx:ai-content:agents begin -->\nno end\n'),
      'unterminated begin marker',
    ],
  ];
  for (const command of ['seed', 'add'] as const) {
    it(`${command} succeeds with a warning when AGENTS.md cannot be read because it is a directory`, async () => {
      const { project, init } = workspace();
      await init();
      fs.rmSync(path.join(project, 'AGENTS.md'));
      fs.mkdirSync(path.join(project, 'AGENTS.md'));

      const result = command === 'seed' ? await seed(project, bundleA) : await add(project, bundleA);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain(path.join(project, 'AGENTS.md'));
      expect(result.warnings[0]).toContain('could not be read');
      expect(fs.existsSync(path.join(project, '.frontx', 'provenance.json'))).toBe(true);
      expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);
    });

    it(`${command} succeeds with a warning when the rewrite itself fails`, async () => {
      const { project, init } = workspace();
      await init();
      const failing: InstallRecordPort = { ...port, rewriteBundleList: () => Promise.reject(new Error('EACCES: permission denied')) };

      const result = command === 'seed' ? await seed(project, bundleA, failing) : await add(project, bundleA, [bundleA], failing);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain('EACCES');
      expect(fs.readFileSync(path.join(project, '.frontx', 'ai', 'bundle-a', 'guide.md'), 'utf8')).toBe('a');
      expect(fs.existsSync(path.join(project, '.frontx', 'provenance.json'))).toBe(true);
    });
  }

  for (const command of ['seed', 'add'] as const) {
    for (const [label, break_, text] of warningCases) {
      it(`${command} succeeds with a warning naming AGENTS.md when ${label}`, async () => {
        const { project, init } = workspace();
        await init();
        break_(project);
        const agentsExists = fs.existsSync(path.join(project, 'AGENTS.md'));
        const agentsBefore = agentsExists ? readRoot(project, 'AGENTS.md') : undefined;

        const result = command === 'seed' ? await seed(project, bundleA) : await add(project, bundleA);

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.warnings).toHaveLength(1);
        expect(result.warnings[0]).toContain(path.join(project, 'AGENTS.md'));
        expect(result.warnings[0]).toContain(text);
        // The apply stands: template files and provenance are in place, and no other root file is written.
        expect(fs.readFileSync(path.join(project, '.frontx', 'ai', 'bundle-a', 'guide.md'), 'utf8')).toBe('a');
        expect(fs.existsSync(path.join(project, '.frontx', 'provenance.json'))).toBe(true);
        expect(fs.existsSync(path.join(project, 'CLAUDE.md'))).toBe(false);
        if (agentsExists) expect(readRoot(project, 'AGENTS.md')).toBe(agentsBefore);
        else expect(fs.existsSync(path.join(project, 'AGENTS.md'))).toBe(false);
      });
    }
  }
});
