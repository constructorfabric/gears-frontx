// @cpt-algo:cpt-frontx-algo-template-ai-extensions-contract-scan-activate:p1
//
// A trusted template's `extension.json` names entries by relative path. Discovery
// must not activate content that lies outside the bundle, whether the declared
// path climbs out lexically (`..`, absolute, drive, backslash) or a link inside
// the bundle leads out. Lexical rules run for every reader; link containment is
// enforced by the production reader through the `within` argument that discovery
// passes on every read that can reach a bundle. These tests use real directories,
// an outside sentinel, and an instrumented read boundary: an unchanged sentinel
// alone would not show that its bytes were never read.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discoverExtensionBundlesFromFs, type BundleFsReader } from '../fs-discovery.js';
import { createFsBundleReader } from '../fs-bundle-reader.js';

const SECRET = 'OUTSIDE SECRET BYTES: must never be read into an activated entry';
const COMMIT = 'a'.repeat(40);
const link = process.platform === 'win32' ? describe.skip : describe;

let root: string;
let project: string;
let outside: string;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-kit-containment-')));
  project = path.join(root, 'project');
  outside = path.join(root, 'outside');
  fs.mkdirSync(path.join(outside, 'dir'), { recursive: true });
  fs.writeFileSync(path.join(outside, 'secret.md'), SECRET);
  fs.writeFileSync(path.join(outside, 'dir', 'x.md'), SECRET);
  trust('tpl');
  bundle('tpl', [{ id: 'ok', category: 'guidelines', path: 'guidelines/ok.md' }]);
  put('.frontx/ai/tpl/guidelines/ok.md', 'plain entry');
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

function put(relative: string, content: string): void {
  const file = path.join(project, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}
function trust(...names: string[]): void {
  const templates = Object.fromEntries(names.map((name) => [name, { origin: `github:acme/${name}@${COMMIT}`, version: '1.0.0', targets: ['.'] }]));
  put('.frontx/project.json', JSON.stringify({ formatVersion: 1, templates, projectOwnedRoots: [] }));
}
function bundle(name: string, entries: unknown[], dir = `.frontx/ai/${name}`): void {
  put(`${dir}/extension.json`, JSON.stringify({ id: name, entries }));
}
function symlink(target: string, at: string): void {
  fs.mkdirSync(path.dirname(path.join(project, at)), { recursive: true });
  fs.symlinkSync(target, path.join(project, at));
}

/** The production reader with every result recorded, so "never read" can be asserted at the boundary. */
function recording() {
  const real = createFsBundleReader();
  const reads: Array<{ path: string; within: string | undefined; result: string | undefined }> = [];
  const reader: BundleFsReader = {
    readFile: (p, within) => { const result = real.readFile(p, within); reads.push({ path: p, within, result }); return result; },
    listDir: (p, within) => real.listDir(p, within),
  };
  return { reader, reads };
}
const discover = (reader: BundleFsReader) => discoverExtensionBundlesFromFs(project, reader);
const entryIds = (bundles: ReturnType<typeof discover>, identity = 'tpl') =>
  (bundles.find((b) => b.identity === identity)?.bundle ?? []).map((e) => (e as { id: string }).id);

function expectNothingOutsideLeaked(bundles: ReturnType<typeof discover>, reads: ReturnType<typeof recording>['reads']): void {
  expect(JSON.stringify(bundles)).not.toContain('OUTSIDE SECRET');
  expect(reads.filter((r) => r.result?.includes('OUTSIDE SECRET'))).toEqual([]);
}

describe('lexical entry paths (any reader, no filesystem)', () => {
  const files = (entryPath: string): Record<string, string> => ({
    '/p/.frontx/project.json': JSON.stringify({ formatVersion: 1, templates: { tpl: { origin: `github:a/b@${COMMIT}`, version: '1.0.0', targets: ['.'] } }, projectOwnedRoots: [] }),
    '/p/.frontx/ai/tpl/extension.json': JSON.stringify({ id: 'tpl', entries: [{ id: 'e', category: 'guidelines', path: entryPath }] }),
    '/p/.frontx/ai/tpl/guidelines/ok.md': 'ok',
    '/p/outside.md': 'outside', '/outside.md': 'outside', '/etc/hosts': 'hosts',
  });
  const norm = (p: string) => p.split('/').reduce<string[]>((a, s) => (s === '..' ? (a.pop(), a) : s && s !== '.' ? (a.push(s), a) : a), []).join('/');
  const virtual = (entryPath: string): BundleFsReader => {
    const f = files(entryPath);
    return { readFile: (p) => f['/' + norm(p)] ?? f[p], listDir: (p) => (p === '/p/.frontx/ai' ? ['tpl'] : p === '/p/.frontx/ai/tpl' ? ['guidelines'] : undefined) };
  };

  it.each([
    '../../../outside.md', '../../outside.md', '/etc/hosts', '/outside.md', 'C:\\Windows\\win.ini', 'C:/Windows/win.ini', '\\\\server\\share\\x.md',
    'guidelines\\..\\..\\x.md', 'guidelines/../../../outside.md', './guidelines/ok.md', 'guidelines//ok.md', 'guidelines/', 'guidelines/ok.md\0',
  ])('rejects %j before any read and does not activate it', (entryPath) => {
    const reader = virtual(entryPath);
    const spy = vi.spyOn(reader, 'readFile');
    const [found] = discoverExtensionBundlesFromFs('/p', reader);
    expect(found!.bundle).toEqual([]);
    expect(found!.structuralErrors.map((e) => e.message).join('\n')).toMatch(/relative path inside the bundle/);
    expect(spy.mock.calls.map(([p]) => p).filter((p) => p.includes('guidelines/') && !p.endsWith('extension.json') && !p.endsWith('project.json'))).toEqual([]);
  });

  it('keeps a plain relative entry working', () => {
    const [found] = discoverExtensionBundlesFromFs('/p', virtual('guidelines/ok.md'));
    expect(found!.structuralErrors).toEqual([]);
    expect(found!.bundle).toHaveLength(1);
  });
});

describe('the production reader (real filesystem)', () => {
  it('reads an in-root file, refuses an escaping realpath without reading it, and is unchanged without `within`', () => {
    const reader = createFsBundleReader();
    expect(reader.readFile(path.join(project, '.frontx/ai/tpl/guidelines/ok.md'), path.join(project, '.frontx/ai/tpl'))).toBe('plain entry');
    expect(reader.readFile(path.join(outside, 'secret.md'), path.join(project, '.frontx/ai/tpl'))).toBeUndefined();
    expect(reader.readFile(path.join(project, '.frontx/project.json'))).toContain('"tpl"');
    expect(reader.readFile(path.join(outside, 'secret.md'))).toBe(SECRET); // no `within`, no containment: callers must pass it
  });

  link('with links', () => {
    it('never calls readFileSync on a path whose real path is outside `within`', () => {
      symlink(path.join(outside, 'secret.md'), '.frontx/ai/tpl/guidelines/escape.md');
      const read = vi.spyOn(fs, 'readFileSync');
      const result = createFsBundleReader().readFile(path.join(project, '.frontx/ai/tpl/guidelines/escape.md'), path.join(project, '.frontx/ai/tpl'));
      expect(result).toBeUndefined();
      expect(read.mock.calls.map(([p]) => String(p)).filter((p) => p.includes('escape.md') || p.includes('secret.md'))).toEqual([]);
    });

    it('answers undefined, never a raw error, for a dangling link with and without `within`', () => {
      symlink(path.join(root, 'nowhere'), '.frontx/ai/tpl/guidelines/dangling.md');
      const reader = createFsBundleReader();
      const file = path.join(project, '.frontx/ai/tpl/guidelines/dangling.md');
      expect(reader.readFile(file, path.join(project, '.frontx/ai/tpl'))).toBeUndefined();
      expect(reader.readFile(file)).toBeUndefined();
      expect(reader.listDir(path.join(project, '.frontx/ai/tpl/guidelines'))).toBeDefined();
    });

    it('lists only real directories, tolerating a dangling link among them', () => {
      symlink(path.join(root, 'nowhere'), '.frontx/ai/ghost');
      fs.mkdirSync(path.join(project, '.frontx/ai/real'));
      expect(createFsBundleReader().listDir(path.join(project, '.frontx/ai'))).toEqual(expect.arrayContaining(['tpl', 'real']));
      expect(createFsBundleReader().listDir(path.join(project, '.frontx/ai'))).not.toContain('ghost');
    });
  });
});

link('discovery over a real project with links', () => {
  it('activates a plain entry, an internal link, and a skill, with nothing refused', () => {
    symlink('ok.md', '.frontx/ai/tpl/guidelines/alias.md');
    put('.frontx/ai/tpl/skills/s/SKILL.md', 'skill');
    bundle('tpl', [
      { id: 'ok', category: 'guidelines', path: 'guidelines/ok.md' },
      { id: 'alias', category: 'guidelines', path: 'guidelines/alias.md' },
      { id: 's', category: 'skills', path: 'skills/s' },
    ]);
    const { reader, reads } = recording();
    const bundles = discover(reader);
    expect(bundles[0]!.structuralErrors).toEqual([]);
    expect(entryIds(bundles)).toEqual(['ok', 'alias', 's']);
    expectNothingOutsideLeaked(bundles, reads);
  });

  it('activates a bundle reached through an alias that stays inside the namespace', () => {
    trust('tpl', 'alias');
    put('.frontx/ai/real/guidelines/ok.md', 'via alias');
    bundle('real', [{ id: 'viaAlias', category: 'guidelines', path: 'guidelines/ok.md' }], '.frontx/ai/real');
    fs.rmSync(path.join(project, '.frontx/ai/alias'), { recursive: true, force: true });
    symlink(path.join(project, '.frontx/ai/real'), '.frontx/ai/alias');
    const bundles = discover(createFsBundleReader());
    expect(entryIds(bundles, 'alias')).toEqual(['viaAlias']);
    expect(bundles.find((b) => b.identity === 'alias')!.structuralErrors).toEqual([]);
  });

  it.each([
    ['a `..` entry', () => bundle('tpl', [{ id: 'esc', category: 'guidelines', path: '../../../../outside/secret.md' }])],
    ['an absolute entry', () => bundle('tpl', [{ id: 'esc', category: 'guidelines', path: path.join(outside, 'secret.md') }])],
    ['an entry that is a link to an outside file', () => {
      symlink(path.join(outside, 'secret.md'), '.frontx/ai/tpl/guidelines/escape.md');
      bundle('tpl', [{ id: 'esc', category: 'guidelines', path: 'guidelines/escape.md' }]);
    }],
    ['a slot directory that is a link to an outside directory', () => {
      fs.rmSync(path.join(project, '.frontx/ai/tpl/guidelines'), { recursive: true, force: true });
      symlink(outside + '/dir', '.frontx/ai/tpl/guidelines');
      bundle('tpl', [{ id: 'esc', category: 'guidelines', path: 'guidelines/x.md' }]);
    }],
    ['a skill directory that is a link to an outside directory', () => {
      fs.writeFileSync(path.join(outside, 'dir', 'SKILL.md'), SECRET);
      symlink(outside + '/dir', '.frontx/ai/tpl/skills/linked');
      bundle('tpl', [{ id: 'esc', category: 'skills', path: 'skills/linked' }]);
    }],
    ['a dangling entry link', () => {
      symlink(path.join(root, 'nowhere'), '.frontx/ai/tpl/guidelines/dangling.md');
      bundle('tpl', [{ id: 'esc', category: 'guidelines', path: 'guidelines/dangling.md' }]);
    }],
  ])('does not activate %s, reads none of its bytes, and reports a structural error', (_label, arrange) => {
    arrange();
    const { reader, reads } = recording();
    const bundles = discover(reader);
    expect(entryIds(bundles)).toEqual([]);
    expect(bundles.find((b) => b.identity === 'tpl')!.structuralErrors.length).toBeGreaterThan(0);
    expectNothingOutsideLeaked(bundles, reads);
  });

  it('does not activate a bundle whose extension.json is a link to an outside manifest', () => {
    fs.writeFileSync(path.join(outside, 'extension.json'), JSON.stringify({ id: 'tpl', entries: [{ id: 'ok', category: 'guidelines', path: 'guidelines/ok.md' }], marker: SECRET }));
    fs.rmSync(path.join(project, '.frontx/ai/tpl/extension.json'));
    symlink(path.join(outside, 'extension.json'), '.frontx/ai/tpl/extension.json');
    const { reader, reads } = recording();
    const bundles = discover(reader);
    expect(entryIds(bundles)).toEqual([]);
    expect(bundles[0]!.structuralErrors.length).toBeGreaterThan(0);
    expectNothingOutsideLeaked(bundles, reads);
  });

  it('does not activate a bundle root that is an alias to outside the namespace', () => {
    trust('tpl', 'evil');
    fs.mkdirSync(path.join(outside, 'bundle/guidelines'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'bundle/guidelines/ok.md'), SECRET);
    fs.writeFileSync(path.join(outside, 'bundle/extension.json'), JSON.stringify({ id: 'evil', entries: [{ id: 'evil', category: 'guidelines', path: 'guidelines/ok.md' }] }));
    symlink(path.join(outside, 'bundle'), '.frontx/ai/evil');
    const { reader, reads } = recording();
    const bundles = discover(reader);
    expect(entryIds(bundles, 'evil')).toEqual([]);
    expect(entryIds(bundles)).toEqual(['ok']); // the sibling plain bundle is unaffected
    expectNothingOutsideLeaked(bundles, reads);
  });

  it('does not enumerate or activate anything when .frontx/ai itself is a link out of the project', () => {
    fs.rmSync(path.join(project, '.frontx/ai'), { recursive: true, force: true });
    fs.mkdirSync(path.join(outside, 'ai/tpl/guidelines'), { recursive: true });
    fs.writeFileSync(path.join(outside, 'ai/tpl/guidelines/ok.md'), SECRET);
    fs.writeFileSync(path.join(outside, 'ai/tpl/extension.json'), JSON.stringify({ id: 'tpl', entries: [{ id: 'ok', category: 'guidelines', path: 'guidelines/ok.md' }] }));
    symlink(path.join(outside, 'ai'), '.frontx/ai');
    const { reader, reads } = recording();
    const bundles = discover(reader);
    expect(bundles).toEqual([]);
    expectNothingOutsideLeaked(bundles, reads);
  });

  it('survives a dangling bundle-root link without a raw error and leaves the other bundles alone', () => {
    symlink(path.join(root, 'nowhere'), '.frontx/ai/ghost');
    const bundles = discover(createFsBundleReader());
    expect(entryIds(bundles)).toEqual(['ok']);
  });

  it('modifies no source file: the project and outside trees are byte-identical afterwards', () => {
    symlink(path.join(outside, 'secret.md'), '.frontx/ai/tpl/guidelines/escape.md');
    bundle('tpl', [{ id: 'esc', category: 'guidelines', path: 'guidelines/escape.md' }, { id: 'ok', category: 'guidelines', path: 'guidelines/ok.md' }]);
    const snapshot = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).map((e) => {
      const file = path.join(e.parentPath, e.name);
      const stat = fs.lstatSync(file);
      return `${path.relative(root, file)}:${stat.isSymbolicLink() ? `link>${fs.readlinkSync(file)}` : stat.isDirectory() ? 'dir' : fs.readFileSync(file, 'utf8')}`;
    }).sort();
    const before = [...snapshot(project), ...snapshot(outside)];
    discover(createFsBundleReader());
    expect([...snapshot(project), ...snapshot(outside)]).toEqual(before);
  });
});
