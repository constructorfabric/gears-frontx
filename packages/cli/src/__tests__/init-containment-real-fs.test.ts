// `frontx init` against the real filesystem with symbolic links in the project
// (cpt-frontx-algo-ai-content-install-plan-tool-files, cpt-frontx-flow-ai-content-install-init):
// a planned path that resolves outside the project is refused before any write,
// links inside the project are written through and kept, a CLAUDE.md is never
// written, and a recorded claude block is removed from the one physical file.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { validateContentManifest } from '@gears-frontx/ai-tooling';
import type { ContentManifest } from '@gears-frontx/ai-tooling';
import { createFsAiContentFs } from '../adapters/fs-ai-content';
import { readProvenanceRecords } from '../adapters/provenance-io';
import { beginMarker, endMarker } from '../ai-content/marked-block';
import { rewriteBundleList } from '../ai-content/rewrite-bundle-list';
import { INSTALL_RECORD_PATH } from '../ai-content/types';
import type { InitDeps, InstallRecord } from '../ai-content/types';
import { initCommand } from '../commands/init';

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-contain-')));
  created.push(dir);
  return dir;
}

function writeBundle(dir: string, withDeep = false): void {
  const resources = [
    { id: 'frontx_skill', path: 'SKILL.md', kind: 'skill', entryPoint: true, userEditable: false },
    { id: 'frontx_agents', path: 'AGENTS.md', kind: 'rule', entryPoint: true, userEditable: false },
    { id: 'frontx_guide', path: 'guide.md', kind: 'checklist', entryPoint: false, userEditable: false },
    ...(withDeep ? [{ id: 'frontx_deep', path: 'deep/more.md', kind: 'checklist', entryPoint: false, userEditable: false }] : []),
  ];
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'frontx-content.json'), JSON.stringify({ manifestVersion: '1.0', resources }));
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: ecosystem\ndescription: "Routes"\n---\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'rules\n');
  fs.writeFileSync(path.join(dir, 'guide.md'), 'guide\n');
  if (withDeep) {
    fs.mkdirSync(path.join(dir, 'deep'));
    fs.writeFileSync(path.join(dir, 'deep/more.md'), 'more\n');
  }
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
    const rel = path.relative(base, full);
    if (entry.isSymbolicLink()) out[`${rel}@`] = fs.readlinkSync(full);
    else if (entry.isDirectory()) {
      out[`${rel}/`] = '';
      Object.assign(out, tree(full, base));
    } else out[rel] = fs.readFileSync(full).toString('base64');
  }
  return out;
}

function setup(): { project: string; outside: string; bundle: string } {
  const root = tmp();
  const project = path.join(root, 'project');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(project);
  fs.mkdirSync(outside);
  const bundle = path.join(root, 'bundle');
  writeBundle(bundle);
  return { project, outside, bundle };
}

const count = (text: string, needle: string): number => text.split(needle).length - 1;
const record = (project: string): InstallRecord =>
  JSON.parse(fs.readFileSync(path.join(project, INSTALL_RECORD_PATH), 'utf8')) as InstallRecord;

describe('frontx init refuses a planned path that resolves outside the project', () => {
  it('refuses AGENTS.md linked outside, leaves the victim and the project untouched, and is not stuck afterwards', async () => {
    const { project, outside, bundle } = setup();
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'precious\n');
    fs.symlinkSync(victim, path.join(project, 'AGENTS.md'));
    const before = tree(project);

    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('plan-refused');
    expect(result.message).toContain('AGENTS.md');
    expect(result.message).toContain(victim);
    expect(result.message).toContain('Nothing was written');
    expect(result.message).toMatch(/Replace the link with a file inside the project, or remove it/);
    expect(fs.readFileSync(victim, 'utf8')).toBe('precious\n');
    expect(tree(project)).toEqual(before);
    expect(fs.existsSync(path.join(project, INSTALL_RECORD_PATH))).toBe(false);

    fs.rmSync(path.join(project, 'AGENTS.md'));
    const again = await initCommand([], depsFor(project, bundle));
    expect(again.ok).toBe(true);
    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toContain(beginMarker('agents'));
    expect(fs.readFileSync(victim, 'utf8')).toBe('precious\n');
  });

  it('neither reads nor writes a CLAUDE.md linked outside: the run succeeds with no hint and the victim untouched', async () => {
    const { project, outside, bundle } = setup();
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'precious\n');
    fs.symlinkSync(victim, path.join(project, 'CLAUDE.md'));
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(result.ok && result.message).not.toContain('Hint:');
    expect(fs.readFileSync(victim, 'utf8')).toBe('precious\n');
    expect(fs.readlinkSync(path.join(project, 'CLAUDE.md'))).toBe(victim);
  });

  it('refuses a file under .frontx/base linked outside', async () => {
    const { project, outside, bundle } = setup();
    const victim = path.join(outside, 'guide-victim.md');
    fs.writeFileSync(victim, 'precious\n');
    fs.mkdirSync(path.join(project, '.frontx/base'), { recursive: true });
    fs.symlinkSync(victim, path.join(project, '.frontx/base/guide.md'));
    const before = tree(project);

    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('plan-refused');
    expect(result.message).toContain('.frontx/base/guide.md');
    expect(fs.readFileSync(victim, 'utf8')).toBe('precious\n');
    expect(tree(project)).toEqual(before);

    fs.rmSync(path.join(project, '.frontx/base/guide.md'));
    expect((await initCommand([], depsFor(project, bundle))).ok).toBe(true);
    expect(fs.readFileSync(victim, 'utf8')).toBe('precious\n');
  });

  it('refuses a skills folder linked to a directory outside', async () => {
    const { project, outside, bundle } = setup();
    const outsideDir = path.join(outside, 'dir');
    fs.mkdirSync(outsideDir);
    fs.mkdirSync(path.join(project, '.claude'));
    fs.symlinkSync(outsideDir, path.join(project, '.claude/skills'));
    const before = tree(project);

    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('plan-refused');
    expect(result.message).toContain('.claude/skills/frontx-ecosystem/SKILL.md');
    expect(fs.readdirSync(outsideDir)).toEqual([]);
    expect(tree(project)).toEqual(before);

    fs.unlinkSync(path.join(project, '.claude/skills'));
    expect((await initCommand([], depsFor(project, bundle))).ok).toBe(true);
    expect(fs.readdirSync(outsideDir)).toEqual([]);
  });

  it('refuses the .frontx folder linked to a directory outside, writing nothing there', async () => {
    const { project, outside, bundle } = setup();
    const outsideDir = path.join(outside, 'dotfrontx');
    fs.mkdirSync(outsideDir);
    fs.symlinkSync(outsideDir, path.join(project, '.frontx'));

    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('plan-refused');
    expect(result.message).toContain('.frontx/base/');
    expect(fs.readdirSync(outsideDir)).toEqual([]);
  });

  it('accepts CLAUDE.md linked to AGENTS.md and .claude/skills linked to .agents/skills, writing one block and no hint', async () => {
    const { project, bundle } = setup();
    fs.writeFileSync(path.join(project, 'AGENTS.md'), 'mine\n');
    fs.symlinkSync('AGENTS.md', path.join(project, 'CLAUDE.md'));
    fs.mkdirSync(path.join(project, '.agents/skills'), { recursive: true });
    fs.mkdirSync(path.join(project, '.claude'));
    fs.symlinkSync('../.agents/skills', path.join(project, '.claude/skills'));

    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(result.ok && result.message).not.toContain('Hint:');
    expect(fs.lstatSync(path.join(project, 'CLAUDE.md')).isSymbolicLink()).toBe(true);
    expect(fs.lstatSync(path.join(project, '.claude/skills')).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(project, '.agents/skills/frontx-ecosystem/SKILL.md'))).toBe(true);
    const text = fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8');
    expect(text.startsWith('mine\n')).toBe(true);
    expect(count(text, beginMarker('agents'))).toBe(1);
    expect(count(text, 'frontx:ai-content:claude')).toBe(0);
    expect(record(project).blocks.map((b) => `${b.path}:${b.owner}`)).toEqual(['AGENTS.md:agents']);
  });

  it('makes a rewrite warn and write nothing outside when the recorded AGENTS.md is linked outside after init', async () => {
    const { project, outside, bundle } = setup();
    expect((await initCommand([], depsFor(project, bundle))).ok).toBe(true);
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'precious\n');
    fs.rmSync(path.join(project, 'AGENTS.md'));
    fs.symlinkSync(victim, path.join(project, 'AGENTS.md'));
    fs.writeFileSync(
      path.join(project, '.frontx/provenance.json'),
      JSON.stringify([
        {
          templateIdentity: 'mine',
          scaffoldedFromVersion: '1.0.0',
          sourceSpec: 'github:x/y',
          occupiedOwnershipBoundary: { exclusiveSubtrees: ['.frontx/ai/mine/'], sharedFiles: [] },
        },
      ]),
    );

    const result = await rewriteBundleList(project, { fs: createFsAiContentFs(), readProvenanceRecords });
    expect(result.rewritten).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain('AGENTS.md');
    expect(fs.readFileSync(victim, 'utf8')).toBe('precious\n');
  });
});

describe('frontx init with a recorded claude block in a CLAUDE.md that is one physical file with AGENTS.md', () => {
  const provenance = JSON.stringify([
    {
      templateIdentity: 'mine',
      scaffoldedFromVersion: '1.0.0',
      sourceSpec: 'github:x/y',
      occupiedOwnershipBoundary: { exclusiveSubtrees: ['.frontx/ai/mine/'], sharedFiles: [] },
    },
  ]);
  const POINTER_TEXT = 'FrontX rules for this project: read `.frontx/base/AGENTS.md` and follow it.';
  const blockOf = (owner: string): string => `${beginMarker(owner)}\n${POINTER_TEXT}\n${endMarker(owner)}\n`;

  for (const [name, real, link] of [
    ['CLAUDE.md linked to AGENTS.md', 'AGENTS.md', 'CLAUDE.md'],
    ['AGENTS.md linked to CLAUDE.md', 'CLAUDE.md', 'AGENTS.md'],
  ] as const) {
    it(`removes the claude block in the same single write, keeps the agents block and the link: ${name}`, async () => {
      const { project, bundle } = setup();
      expect((await initCommand(['--tool', 'cursor'], depsFor(project, bundle))).ok).toBe(true);
      fs.rmSync(path.join(project, 'AGENTS.md'));
      // The physical file as an init that wrote both blocks into it left it.
      fs.writeFileSync(path.join(project, real), `# Mine\n\nuser text\n\n${blockOf('agents')}\n${blockOf('claude')}`);
      fs.symlinkSync(real, path.join(project, link));
      const rec = record(project);
      rec.files = rec.files.filter((f) => f.path !== 'AGENTS.md');
      rec.blocks.push({ path: 'CLAUDE.md', owner: 'claude', begin: beginMarker('claude'), end: endMarker('claude') });
      fs.writeFileSync(path.join(project, INSTALL_RECORD_PATH), JSON.stringify(rec));

      const first = await initCommand([], depsFor(project, bundle));
      expect(first.ok, JSON.stringify(first)).toBe(true);
      expect(first.ok && first.message).not.toContain('Hint:');
      expect(fs.readFileSync(path.join(project, real), 'utf8')).toBe(`# Mine\n\nuser text\n\n${blockOf('agents')}`);
      expect(fs.lstatSync(path.join(project, link)).isSymbolicLink()).toBe(true);
      const after = record(project);
      expect(after.blocks.map((b) => `${b.path}:${b.owner}`)).toEqual(['AGENTS.md:agents']);
      expect(after.files.some((f) => f.path === 'CLAUDE.md')).toBe(false);

      const snapshot = tree(project);
      const second = await initCommand([], depsFor(project, bundle));
      expect(second.ok).toBe(true);
      expect(tree(project)).toEqual(snapshot);

      fs.writeFileSync(path.join(project, '.frontx/provenance.json'), provenance);
      const rewrite = await rewriteBundleList(project, { fs: createFsAiContentFs(), readProvenanceRecords });
      expect(rewrite.warnings).toEqual([]);
      const listed = fs.readFileSync(path.join(project, real), 'utf8');
      expect(count(listed, '- `.frontx/ai/mine/`')).toBe(1);
      expect(listed.startsWith('# Mine\n\nuser text\n')).toBe(true);
    });
  }
});

describe('frontx init writes through an AGENTS.md link that stays inside the project', () => {
  it('writes into an existing target and keeps the link and the target\'s text', async () => {
    const { project, bundle } = setup();
    fs.mkdirSync(path.join(project, 'docs'));
    fs.writeFileSync(path.join(project, 'docs/RULES.md'), 'our rules\n');
    fs.symlinkSync('docs/RULES.md', path.join(project, 'AGENTS.md'));
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(fs.readlinkSync(path.join(project, 'AGENTS.md'))).toBe('docs/RULES.md');
    const text = fs.readFileSync(path.join(project, 'docs/RULES.md'), 'utf8');
    expect(text.startsWith('our rules\n\n')).toBe(true);
    expect(count(text, beginMarker('agents'))).toBe(1);
  });

  it('creates a target that does not exist yet, with its folders, and keeps the link', async () => {
    const { project, bundle } = setup();
    fs.symlinkSync('docs/rules/RULES.md', path.join(project, 'AGENTS.md'));
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(true);
    expect(fs.lstatSync(path.join(project, 'AGENTS.md')).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(path.join(project, 'AGENTS.md'))).toBe('docs/rules/RULES.md');
    expect(fs.readFileSync(path.join(project, 'docs/rules/RULES.md'), 'utf8')).toContain(beginMarker('agents'));
    const snapshot = tree(project);
    expect((await initCommand([], depsFor(project, bundle))).ok).toBe(true);
    expect(tree(project)).toEqual(snapshot);
  });
});

// A link that does not resolve at check time resolves once `init` creates the
// directories its target runs through; the containment answer is about where it
// will point, so every such link is refused before anything is written.
describe('frontx init refuses a link whose target does not resolve at check time', () => {
  const refusedCases: { name: string; link: string; target: (root: string) => string; victimExists?: boolean }[] = [
    {
      name: 'a dangling final component pointing outside',
      link: 'AGENTS.md',
      target: () => '../outside/victim.txt',
    },
    {
      name: 'a dangling intermediate component pointing outside',
      link: '.claude/skills',
      target: () => '../../outside/not-yet',
    },
    {
      name: 'a target through a folder init will create, climbing out with ..',
      link: 'AGENTS.md',
      target: () => '.frontx/base/deep/../../../../outside/victim.txt',
      victimExists: true,
    },
    {
      name: 'a chain of links ending outside',
      link: 'AGENTS.md',
      target: () => 'hop-one',
    },
    {
      name: 'an absolute target outside',
      link: 'AGENTS.md',
      target: (root) => path.join(root, 'outside', 'victim.txt'),
    },
  ];

  for (const c of refusedCases) {
    it(`refuses ${c.name}, writes nothing, and succeeds once the link is removed`, async () => {
      const { project, outside, bundle } = setup();
      writeBundle(bundle, true);
      if (c.victimExists === true) fs.writeFileSync(path.join(outside, 'victim.txt'), 'precious\n');
      const outsideBefore = tree(outside);
      const rootDir = path.dirname(project);
      fs.mkdirSync(path.dirname(path.join(project, c.link)), { recursive: true });
      if (c.name.startsWith('a chain')) fs.symlinkSync('../outside/victim.txt', path.join(project, 'hop-one'));
      fs.symlinkSync(c.target(rootDir), path.join(project, c.link));
      const before = tree(project);
      const rootBefore = fs.readdirSync(rootDir).sort();

      const result = await initCommand([], depsFor(project, bundle));
      if (c.victimExists === true) expect(fs.readFileSync(path.join(outside, 'victim.txt'), 'utf8')).toBe('precious\n');
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.reason).toBe('plan-refused');
      expect(result.message).toContain(c.link);
      expect(result.message).toContain('Nothing was written');
      expect(tree(outside)).toEqual(outsideBefore);
      expect(fs.readdirSync(rootDir).sort()).toEqual(rootBefore);
      expect(tree(project)).toEqual(before);
      expect(fs.existsSync(path.join(project, INSTALL_RECORD_PATH))).toBe(false);

      fs.unlinkSync(path.join(project, c.link));
      const again = await initCommand([], depsFor(project, bundle));
      expect(again.ok, JSON.stringify(again)).toBe(true);
      expect(tree(outside)).toEqual(outsideBefore);
    });
  }

  it('refuses a link cycle without hanging and writes nothing', async () => {
    const { project, bundle } = setup();
    fs.symlinkSync('b', path.join(project, 'a'));
    fs.symlinkSync('a', path.join(project, 'b'));
    fs.symlinkSync('a', path.join(project, 'AGENTS.md'));
    const before = tree(project);
    const result = await initCommand([], depsFor(project, bundle));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('plan-refused');
    expect(result.message).toContain('AGENTS.md');
    expect(tree(project)).toEqual(before);
  });

  it('refuses an install record whose stale pointer sits under a dangling link, deleting nothing outside', async () => {
    const { project, outside, bundle } = setup();
    const first = await initCommand(['--tool', 'claude'], depsFor(project, bundle));
    expect(first.ok).toBe(true);
    const victim = path.join(outside, 'SKILL.md');
    fs.writeFileSync(victim, 'precious\n');
    const recordPath = path.join(project, INSTALL_RECORD_PATH);
    const earlier = record(project);
    earlier.files.push({ path: '.claude/skills/frontx-old/SKILL.md', owner: 'claude' } as InstallRecord['files'][number]);
    fs.writeFileSync(recordPath, JSON.stringify(earlier));
    fs.symlinkSync('../../.frontx/base/deep/../../../../outside', path.join(project, '.claude/skills/frontx-old'));
    const newer = path.join(path.dirname(project), 'bundle-deep');
    writeBundle(newer, true);
    const before = tree(project);

    const result = await initCommand(['--tool', 'claude'], depsFor(project, newer));
    expect(result.ok).toBe(false);
    expect(fs.readFileSync(victim, 'utf8')).toBe('precious\n');
    expect(tree(project)).toEqual(before);
  });

  const allowedCases: { name: string; make: (project: string) => void; target: string }[] = [
    {
      name: 'a relative target with .. that stays inside',
      make: (project) => {
        fs.mkdirSync(path.join(project, 'docs'));
        fs.symlinkSync('docs/../RULES.md', path.join(project, 'AGENTS.md'));
      },
      target: 'RULES.md',
    },
    {
      name: 'a chain of links that ends inside',
      make: (project) => {
        fs.symlinkSync('RULES.md', path.join(project, 'hop'));
        fs.symlinkSync('hop', path.join(project, 'AGENTS.md'));
      },
      target: 'RULES.md',
    },
    {
      name: 'an absolute target inside the project',
      make: (project) => fs.symlinkSync(path.join(project, 'RULES.md'), path.join(project, 'AGENTS.md')),
      target: 'RULES.md',
    },
    {
      name: 'a dangling target inside the project',
      make: (project) => fs.symlinkSync('not/yet/there.md', path.join(project, 'AGENTS.md')),
      target: 'not/yet/there.md',
    },
  ];

  for (const c of allowedCases) {
    it(`accepts ${c.name}, keeps the link and writes the block at its target`, async () => {
      const { project, bundle } = setup();
      c.make(project);
      const result = await initCommand([], depsFor(project, bundle));
      expect(result.ok).toBe(true);
      expect(fs.lstatSync(path.join(project, 'AGENTS.md')).isSymbolicLink()).toBe(true);
      expect(fs.readFileSync(path.join(project, c.target), 'utf8')).toContain(beginMarker('agents'));
    });
  }
});
