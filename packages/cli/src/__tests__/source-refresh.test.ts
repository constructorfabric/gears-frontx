// Scenarios of cpt-frontx-flow-template-sources-refresh, -remove-with-templates, the refresh algorithms
// and cpt-frontx-dod-template-resolution-list-registration-fields, against synthetic repositories
// served through the injected fetch seam; no network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { TemplateInventory } from '../inventory/TemplateInventory';
import { InventoryIndex } from '../inventory/InventoryIndex';
import { InventoryStore } from '../inventory/InventoryStore';
import { SourceRegistry } from '../inventory/SourceRegistry';
import { EXIT_SUCCESS, EXIT_USER_ERROR, runCommand, usageText } from '../cli';
import type { CliDeps } from '../cli';
import { BUNDLE_MARKER } from '../bundle/envelope';
import type { FetchFn } from '../resolver/types';
import { resolveRefToCommit } from '../resolver/commit';
import { scanMembers } from '../resolver/scan-members';
import { createLocalFetchFn } from '../adapters/local-fetch';
import { createGithubFetchFn } from '../adapters/github-fetch';

const manifest = (name: string, description?: string) =>
  JSON.stringify({
    name,
    version: '1.0.0',
    ...(description !== undefined ? { description } : {}),
    ownershipBoundaries: { exclusiveSubtrees: [], sharedFiles: [] },
  });

const SHA_1 = 'a'.repeat(40);
const SHA_2 = 'b'.repeat(40);
const SHA_3 = 'c'.repeat(40);

type Files = Record<string, string>;

/** Synthetic hosting service: refs name commits, commits name file trees. */
class FakeHost {
  refs = new Map<string, Map<string, string>>(); // 'owner/repo' -> ref -> sha
  trees = new Map<string, Map<string, Files>>(); // 'owner/repo' -> sha -> files
  unreachable = new Set<string>();
  tarballCalls: string[] = [];

  publish(repo: string, ref: string, sha: string, files: Files): void {
    if (!this.refs.has(repo)) this.refs.set(repo, new Map());
    if (!this.trees.has(repo)) this.trees.set(repo, new Map());
    this.refs.get(repo)!.set(ref, sha);
    this.trees.get(repo)!.set(sha, files);
  }

  fetchFn: FetchFn = async (url: string) => {
    const commits = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/commits\/(.+)$/.exec(url);
    if (commits) {
      const [, repo, ref] = commits;
      if (this.unreachable.has(repo)) throw new Error('registry unreachable');
      const sha = this.refs.get(repo)?.get(ref) ?? (this.trees.get(repo)?.has(ref) ? ref : undefined);
      if (!sha) throw new Error(`GitHub fetch failed for "${url}": 422 No commit found for SHA: ${ref}`);
      return sha;
    }
    const tar = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/tarball\/(.+)$/.exec(url);
    if (tar) {
      this.tarballCalls.push(url);
      const [, repo, sha] = tar;
      const files = this.trees.get(repo)?.get(sha) ?? this.trees.get(repo)?.get(this.refs.get(repo)?.get(sha) ?? '');
      if (!files) throw new Error(`GitHub fetch failed for "${url}": 404 Not Found`);
      return JSON.stringify({ [BUNDLE_MARKER]: files });
    }
    throw new Error(`unexpected url ${url}`);
  };
}

function setup(host = new FakeHost()) {
  const inventory = new TemplateInventory(new InventoryIndex(), new InventoryStore());
  const sources = new SourceRegistry();
  const deps = { inventory, sources, fetchFn: host.fetchFn } as unknown as CliDeps;
  const run = (args: string[]) => runCommand('source', args, deps);
  return { host, inventory, sources, deps, run };
}

const REPO = 'acme/templates';
const SRC = 'github:acme/templates';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

const twoMembers: Files = {
  'README.md': 'docs',
  'shell/frontx-template.json': manifest('@acme/shell'),
  'shell/src/index.ts': 'export {}',
  'ui/frontx-template.json': manifest('@acme/ui'),
  'ui/a.txt': 'a',
  'docs/guide.md': 'no manifest here',
};

describe('resolve a source ref to a commit', () => {
  // inst-rref-ask, inst-rref-return
  it('asks the registry through the injected fetch for the commit a branch, tag or commit names', async () => {
    const host = new FakeHost();
    host.publish(REPO, 'main', SHA_1, {});
    host.publish(REPO, 'v1', SHA_2, {});
    const ref = (r: string) => ({ host: 'github', owner: 'acme', repo: 'templates', ref: r });
    expect(await resolveRefToCommit(ref('main'), host.fetchFn)).toEqual({ ok: true, commit: SHA_1 });
    expect(await resolveRefToCommit(ref('v1'), host.fetchFn)).toEqual({ ok: true, commit: SHA_2 });
    expect(await resolveRefToCommit(ref(SHA_2), host.fetchFn)).toEqual({ ok: true, commit: SHA_2 });
  });

  // inst-rref-fail-check, inst-rref-fail
  it('fails naming the source and ref when the registry is unreachable or the ref names no commit', async () => {
    const host = new FakeHost();
    host.publish(REPO, 'main', SHA_1, {});
    const ref = (r: string) => ({ host: 'github', owner: 'acme', repo: 'templates', ref: r });
    const missing = await resolveRefToCommit(ref('nope'), host.fetchFn);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.message).toContain('github:acme/templates@nope');
    host.unreachable.add(REPO);
    const down = await resolveRefToCommit(ref('main'), host.fetchFn);
    expect(down.ok).toBe(false);
    if (!down.ok) expect(down.message).toContain('unreachable');
  });

  it('refuses an answer that is not a commit id', async () => {
    const bad = await resolveRefToCommit(
      { host: 'github', owner: 'acme', repo: 'templates', ref: 'main' },
      async () => '<html>not a sha</html>',
    );
    expect(bad.ok).toBe(false);
  });

  it('the test-only local source resolves to a stable synthetic commit of its content', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-local-src-'));
    fs.writeFileSync(path.join(dir, 'frontx-template.json'), manifest('@acme/local'));
    const fetchFn = createLocalFetchFn(dir);
    const ref = { host: 'github', owner: 'acme', repo: 'templates', ref: 'main' };
    const first = await resolveRefToCommit(ref, fetchFn);
    const again = await resolveRefToCommit(ref, fetchFn);
    expect(first.ok && again.ok && first.commit === again.commit).toBe(true);
    fs.writeFileSync(path.join(dir, 'extra.txt'), 'x');
    const changed = await resolveRefToCommit(ref, fetchFn);
    expect(changed.ok && first.ok && changed.commit !== first.commit).toBe(true);
    // the same fetch still serves a bundle for a content address
    expect(await fetchFn('https://api.github.com/repos/acme/templates/tarball/x')).toContain(BUNDLE_MARKER);
  });
});

describe('the GitHub fetch adapter answers a commit address with the commit id', () => {
  // inst-rref-ask
  it('asks the commits endpoint for the sha media type and returns the trimmed id', async () => {
    const calls: { url: string; accept: string }[] = [];
    const fetchImpl = (async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, accept: init.headers.Accept });
      return new Response(`${SHA_1}\n`, { status: 200 });
    }) as unknown as typeof fetch;
    const fetchFn = createGithubFetchFn({ fetchImpl });
    const result = await resolveRefToCommit({ host: 'github', owner: 'acme', repo: 'templates', ref: 'v1' }, fetchFn);
    expect(result).toEqual({ ok: true, commit: SHA_1 });
    expect(calls).toEqual([
      { url: 'https://api.github.com/repos/acme/templates/commits/v1', accept: 'application/vnd.github.sha' },
    ]);
  });

  it('reports a non-ok answer as a resolution failure', async () => {
    const fetchImpl = (async () => new Response('', { status: 422, statusText: 'Unprocessable' })) as unknown as typeof fetch;
    const result = await resolveRefToCommit(
      { host: 'github', owner: 'acme', repo: 'templates', ref: 'nope' },
      createGithubFetchFn({ fetchImpl }),
    );
    expect(result.ok).toBe(false);
  });
});

describe('scan a source for members', () => {
  // inst-scan-each, inst-scan-member, inst-scan-ignore, inst-scan-return
  it('takes every directory carrying frontx-template.json and ignores the rest without error', () => {
    const content = JSON.stringify({ [BUNDLE_MARKER]: twoMembers });
    expect(scanMembers(content)).toEqual({ ok: true, members: ['shell', 'ui'] });
  });

  it('treats a manifest at the repository root as a member with no subtree, and nested directories as members', () => {
    const content = JSON.stringify({
      [BUNDLE_MARKER]: { 'frontx-template.json': manifest('@acme/root'), 'a/b/frontx-template.json': manifest('@acme/ab') },
    });
    expect(scanMembers(content)).toEqual({ ok: true, members: ['', 'a/b'] });
  });

  it('skips node_modules and .git directories', () => {
    const content = JSON.stringify({
      [BUNDLE_MARKER]: {
        'x/frontx-template.json': manifest('@acme/x'),
        'x/node_modules/dep/frontx-template.json': manifest('@dep/dep'),
        '.git/frontx-template.json': manifest('@git/x'),
      },
    });
    expect(scanMembers(content)).toEqual({ ok: true, members: ['x'] });
  });
});

describe('frontx source refresh', () => {
  // inst-srefresh-resolve, inst-srefresh-scan, inst-srefresh-register, inst-reg-address, inst-reg-resolve, inst-reg-record, inst-state-first-refresh, inst-srefresh-record-commit
  it('registers every member at host:owner/repo//<subtree>@<commit> recording the registering source and date', async () => {
    const { host, run, inventory, sources } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    const out = await run(['refresh']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    const entries = await inventory.list();
    expect(entries.map((e) => [e.name, e.source, e.ref, e.registeringSource])).toEqual([
      ['@acme/shell', `${SRC}//shell@${SHA_1}`, SHA_1, SRC],
      ['@acme/ui', `${SRC}//ui@${SHA_1}`, SHA_1, SRC],
    ]);
    expect(entries[0].registeredAt).toMatch(ISO);
    expect(sources.lookup(SRC)).toEqual({
      name: SRC,
      ref: 'main',
      lastResolvedCommit: SHA_1,
      lastMembers: ['@acme/shell', '@acme/ui'],
    });
    expect(out.stdout).toBe(
      [
        `Refreshed ${SRC} (ref main) at commit ${SHA_1}.`,
        `  Registered @acme/shell from ${SRC}//shell@${SHA_1}`,
        `  Registered @acme/ui from ${SRC}//ui@${SHA_1}`,
      ].join('\n'),
    );
  });

  it('registers a repository root manifest as a member without a subtree', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, { 'frontx-template.json': manifest('@acme/solo'), 'a.txt': 'a' });
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const entry = inventory.lookup('@acme/solo');
    expect(entry?.source).toBe(`${SRC}@${SHA_1}`);
    expect(entry?.registeringSource).toBe(SRC);
  });

  it('fetches the repository once for the scan and every member', async () => {
    const { host, run } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    expect(host.tarballCalls).toHaveLength(1);
  });

  // inst-noop-check, inst-noop-skip, inst-noop-return, inst-srefresh-unchanged, inst-state-refresh-unchanged
  it('does nothing when the resolved commit equals the last resolved one and every member found at it is held', async () => {
    const { host, run, inventory, sources } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const before = JSON.stringify(await inventory.list());
    const registrationBefore = sources.lookup(SRC);
    host.tarballCalls.length = 0;
    const out = await run(['refresh', SRC]);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(out.stdout).toBe(`Unchanged: ${SRC} (ref main) is already at commit ${SHA_1}; nothing changed.`);
    expect(host.tarballCalls).toHaveLength(0);
    expect(JSON.stringify(await inventory.list())).toBe(before);
    expect(sources.lookup(SRC)).toEqual(registrationBefore);
  });

  it('counts a member held from another address as held, so an unchanged commit fetches nothing', async () => {
    const { host, run, inventory } = setup();
    host.publish('other/stuff', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/shell') });
    await inventory.install('github:other/stuff@main', host.fetchFn);
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    host.tarballCalls.length = 0;
    const out = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(out[0].status).toBe('unchanged');
    expect(host.tarballCalls).toHaveLength(0);
  });

  // inst-noop-check, inst-reg-current, inst-state-refresh-changed: a member found at the commit has no entry
  it('registers again a source-registered template uninstalled while the commit is unchanged', async () => {
    const { host, run, inventory, sources } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const shellBefore = inventory.lookup('@acme/shell');
    expect((await inventory.uninstall('@acme/ui')).ok).toBe(true);
    const out = await run(['refresh', '--json']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(JSON.parse(out.stdout as string)).toEqual([
      {
        name: SRC,
        ref: 'main',
        commit: SHA_1,
        status: 'refreshed',
        registered: ['@acme/ui'],
        skipped: [],
        leftAlone: [],
        leftSource: [],
      },
    ]);
    const ui = inventory.lookup('@acme/ui');
    expect(ui?.source).toBe(`${SRC}//ui@${SHA_1}`);
    expect(ui?.registeringSource).toBe(SRC);
    // the member still held at the commit is left as it is
    expect(inventory.lookup('@acme/shell')).toEqual(shellBefore);
    expect(sources.lookup(SRC)?.lastMembers).toEqual(['@acme/shell', '@acme/ui']);
    host.tarballCalls.length = 0;
    const again = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(again[0].status).toBe('unchanged');
    expect(host.tarballCalls).toHaveLength(0);
  });

  it('registers a template skipped for a different address once the occupant is uninstalled, at an unchanged commit', async () => {
    const { host, run, inventory } = setup();
    host.publish('other/stuff', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/shell') });
    await inventory.install('github:other/stuff@main', host.fetchFn);
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    const first = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(first[0].skipped.map((s: { name: string }) => s.name)).toEqual(['@acme/shell']);
    expect((await inventory.uninstall('@acme/shell')).ok).toBe(true);
    const out = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(out[0].status).toBe('refreshed');
    expect(out[0].registered).toEqual(['@acme/shell']);
    expect(inventory.lookup('@acme/shell')?.source).toBe(`${SRC}//shell@${SHA_1}`);
    expect(inventory.lookup('@acme/shell')?.registeringSource).toBe(SRC);
  });

  it('fetches once for a registration recorded without its members, then records them', async () => {
    const { host, run, inventory, sources } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const before = JSON.stringify(await inventory.list());
    sources.record({ name: SRC, ref: 'main', lastResolvedCommit: SHA_1 });
    host.tarballCalls.length = 0;
    const out = await run(['refresh']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(out.stdout).toBe(`Refreshed ${SRC} (ref main) at commit ${SHA_1}.`);
    expect(host.tarballCalls).toHaveLength(1);
    expect(JSON.stringify(await inventory.list())).toBe(before);
    expect(sources.lookup(SRC)?.lastMembers).toEqual(['@acme/shell', '@acme/ui']);
    const again = await run(['refresh']);
    expect(again.stdout).toBe(`Unchanged: ${SRC} (ref main) is already at commit ${SHA_1}; nothing changed.`);
    expect(host.tarballCalls).toHaveLength(1);
  });

  // inst-state-refresh-changed, inst-srefresh-register: existing source-registered member updated
  it('updates an existing source-registered member when the commit changes', async () => {
    const { host, run, inventory, sources } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const firstDate = inventory.lookup('@acme/shell')?.registeredAt as string;
    host.publish(REPO, 'main', SHA_2, { ...twoMembers, 'shell/new.txt': 'n' });
    await new Promise((r) => setTimeout(r, 5));
    await run(['refresh']);
    const shell = inventory.lookup('@acme/shell');
    expect(shell?.source).toBe(`${SRC}//shell@${SHA_2}`);
    expect(shell?.ref).toBe(SHA_2);
    expect(shell?.registeringSource).toBe(SRC);
    expect((shell?.registeredAt as string) > firstDate).toBe(true);
    expect(sources.lookup(SRC)?.lastResolvedCommit).toBe(SHA_2);
  });

  // inst-left-collect, inst-left-each, inst-left-keep, inst-left-report, inst-left-return
  it('keeps and reports a member that left the source', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const withoutUi = { ...twoMembers };
    delete withoutUi['ui/frontx-template.json'];
    host.publish(REPO, 'main', SHA_2, withoutUi);
    const out = await run(['refresh']);
    expect(inventory.lookup('@acme/ui')).toBeDefined();
    expect(out.stdout).toContain(`  Left the source @acme/ui: kept in the inventory; ${SRC} no longer publishes it`);
  });

  // inst-ovl-addr-check, inst-ovl-addr-skip, inst-ovl-addr-report
  it('skips a member whose identity is installed from a different address and continues', async () => {
    const { host, run, inventory } = setup();
    host.publish('other/stuff', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/shell') });
    await inventory.install('github:other/stuff@main', host.fetchFn);
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    const out = await run(['refresh', '--json']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    const [record] = JSON.parse(out.stdout as string);
    expect(record.registered).toEqual(['@acme/ui']);
    expect(record.skipped).toEqual([
      {
        name: '@acme/shell',
        address: `${SRC}//shell@${SHA_1}`,
        heldFrom: 'github:other/stuff@main',
        reason: expect.stringContaining('already installed from "github:other/stuff@main"'),
      },
    ]);
    expect(inventory.lookup('@acme/shell')?.source).toBe('github:other/stuff@main');
  });

  it('carries the description the skipped member declares', async () => {
    const { host, run, inventory } = setup();
    host.publish('other/stuff', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/shell') });
    await inventory.install('github:other/stuff@main', host.fetchFn);
    host.publish(REPO, 'main', SHA_1, { 'shell/frontx-template.json': manifest('@acme/shell', 'The application shell') });
    await run(['add', `${SRC}@main`]);
    const [record] = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(record.skipped).toEqual([
      {
        name: '@acme/shell',
        address: `${SRC}//shell@${SHA_1}`,
        description: 'The application shell',
        heldFrom: 'github:other/stuff@main',
        reason: expect.stringContaining('already installed'),
      },
    ]);
  });

  // inst-reg-unresolved, inst-left-each
  it('reports a member that fails to resolve as skipped only, never as having left the source', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    host.publish(REPO, 'main', SHA_2, {
      ...twoMembers,
      // declares an identity and a description but no version: the manifest contract refuses it
      'ui/frontx-template.json': JSON.stringify({ name: '@acme/ui', description: 'UI kit' }),
      'broken/frontx-template.json': '{ not json',
    });
    const out = await run(['refresh', '--json']);
    const [record] = JSON.parse(out.stdout as string);
    expect(record.registered).toEqual(['@acme/shell']);
    expect(record.leftSource).toEqual([]);
    expect(record.skipped).toEqual([
      { address: `${SRC}//broken@${SHA_2}`, reason: expect.stringContaining('no readable manifest') },
      {
        name: '@acme/ui',
        address: `${SRC}//ui@${SHA_2}`,
        description: 'UI kit',
        reason: expect.stringContaining('no readable manifest'),
      },
    ]);
    expect(inventory.lookup('@acme/ui')?.ref).toBe(SHA_1);
    host.publish(REPO, 'main', SHA_3, {
      ...twoMembers,
      'ui/frontx-template.json': JSON.stringify({ name: '@acme/ui' }),
      'broken/frontx-template.json': '{ not json',
    });
    const human = (await run(['refresh'])).stdout as string;
    expect(human).toContain(`  Skipped ${SRC}//broken@${SHA_3}: `);
    expect(human).toContain('  Skipped @acme/ui: ');
    expect(human).not.toContain('Left the source');
  });

  it('gives the skip its own reason: uninstall the holder and refresh, never update-local', async () => {
    const { host, run, inventory } = setup();
    host.publish('other/stuff', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/shell') });
    await inventory.install('github:other/stuff@main', host.fetchFn);
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    const [record] = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    const { reason } = record.skipped[0];
    expect(reason).toBe(
      `Template identity "@acme/shell" is already installed from "github:other/stuff@main", so ${SRC}//shell@${SHA_1} was not registered. ` +
        `To register it from ${SRC}, uninstall it with "frontx uninstall @acme/shell" and refresh the source.`,
    );
    expect(reason).not.toContain('update-local');
  });

  it('skips an identity another source registered, with the same reason', async () => {
    const { host, run, inventory } = setup();
    host.publish('acme/more', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/shell') });
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', 'github:acme/more@main']);
    await run(['add', `${SRC}@main`]);
    const records = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(records[1].skipped).toEqual([
      expect.objectContaining({ name: '@acme/shell', heldFrom: `github:acme/more@${SHA_3}` }),
    ]);
    expect(records[1].skipped[0].reason).toContain('frontx uninstall @acme/shell');
    expect(records[1].skipped[0].reason).not.toContain('update-local');
    expect(inventory.lookup('@acme/shell')?.registeringSource).toBe('github:acme/more');
  });

  // inst-ovl-addr-moved
  it('registers a template that moved to another directory of its own source from the new address', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const moved: Files = {
      'apps/shell/frontx-template.json': manifest('@acme/shell'),
      'apps/shell/src/main.ts': 'export {}',
      'ui/frontx-template.json': manifest('@acme/ui'),
      'ui/a.txt': 'a',
    };
    host.publish(REPO, 'main', SHA_2, moved);
    const [record] = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(record.registered).toEqual(['@acme/shell', '@acme/ui']);
    expect(record.skipped).toEqual([]);
    expect(record.leftSource).toEqual([]);
    const shell = inventory.lookup('@acme/shell');
    expect(shell?.source).toBe(`${SRC}//apps/shell@${SHA_2}`);
    expect(shell?.registeringSource).toBe(SRC);
    expect(shell?.content).toContain('src/main.ts');
    expect(shell?.content).not.toContain('src/index.ts');
  });

  // inst-reg-duplicate
  it('registers the first of two members declaring one identity and skips the other, without flip-flopping', async () => {
    const { host, run, inventory, sources } = setup();
    const dup: Files = {
      'a/frontx-template.json': manifest('@acme/dup'),
      'b/frontx-template.json': manifest('@acme/dup'),
    };
    host.publish(REPO, 'main', SHA_1, dup);
    await run(['add', `${SRC}@main`]);
    const [first] = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(first.registered).toEqual(['@acme/dup']);
    expect(first.skipped).toEqual([
      {
        name: '@acme/dup',
        address: `${SRC}//b@${SHA_1}`,
        reason: `Template identity "@acme/dup" is already declared by ${SRC}//a@${SHA_1} in this refresh of ${SRC}, so ${SRC}//b@${SHA_1} was not registered: the first member in scan order is registered.`,
      },
    ]);
    expect(inventory.lookup('@acme/dup')?.source).toBe(`${SRC}//a@${SHA_1}`);
    expect(sources.lookup(SRC)?.lastMembers).toEqual(['@acme/dup']);

    // unchanged commit, identity held: nothing is fetched and nothing moves
    host.tarballCalls.length = 0;
    const [unchanged] = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(unchanged.status).toBe('unchanged');
    expect(host.tarballCalls).toHaveLength(0);

    // unchanged commit, identity missing: the first member is registered again
    await inventory.uninstall('@acme/dup');
    const [again] = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(again.registered).toEqual(['@acme/dup']);
    expect(again.skipped.map((m: { address: string }) => m.address)).toEqual([`${SRC}//b@${SHA_1}`]);
    expect(inventory.lookup('@acme/dup')?.source).toBe(`${SRC}//a@${SHA_1}`);

    // changed commit: still registered from the first member
    host.publish(REPO, 'main', SHA_2, dup);
    const [changed] = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(changed.registered).toEqual(['@acme/dup']);
    expect(changed.skipped.map((m: { address: string }) => m.address)).toEqual([`${SRC}//b@${SHA_2}`]);
    expect(inventory.lookup('@acme/dup')?.source).toBe(`${SRC}//a@${SHA_2}`);
  });

  it('reports the skip in the human output', async () => {
    const { host, run, inventory } = setup();
    host.publish('other/stuff', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/shell') });
    await inventory.install('github:other/stuff@main', host.fetchFn);
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    const out = await run(['refresh']);
    expect(out.stdout).toContain(
      '  Skipped @acme/shell: Template identity "@acme/shell" is already installed from "github:other/stuff@main"',
    );
    expect(out.stdout).toContain('  Registered @acme/ui from');
  });

  // inst-ovl-direct-check, inst-ovl-direct-leave, inst-ovl-direct-report
  it('leaves a directly installed template from the same address alone and reports it', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    host.publish(REPO, 'v0', SHA_3, twoMembers);
    await inventory.install(`${SRC}//shell@v0`, host.fetchFn);
    await run(['add', `${SRC}@main`]);
    const out = await run(['refresh']);
    const shell = inventory.lookup('@acme/shell');
    expect(shell?.ref).toBe('v0');
    expect(shell?.registeringSource).toBeUndefined();
    expect(out.stdout).toContain('  Left alone @acme/shell: installed directly');
    host.publish(REPO, 'main', SHA_2, twoMembers);
    const changed = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(changed[0].leftAlone).toEqual(['@acme/shell']);
    expect(changed[0].registered).toEqual(['@acme/ui']);
  });

  // inst-ovl-over-check, inst-ovl-over-install, inst-ovl-over-clear
  it('a direct install over a source-registered template makes it directly installed', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    host.publish(REPO, 'v0', SHA_3, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    expect(inventory.lookup('@acme/shell')?.registeringSource).toBe(SRC);
    const result = await inventory.install(`${SRC}//shell@v0`, host.fetchFn);
    expect(result.ok).toBe(true);
    const shell = inventory.lookup('@acme/shell');
    expect('registeringSource' in (shell as object)).toBe(false);
    host.publish(REPO, 'main', SHA_2, twoMembers);
    const out = await run(['refresh', '--json']);
    expect(JSON.parse(out.stdout as string)[0].leftAlone).toEqual(['@acme/shell']);
    expect(inventory.lookup('@acme/shell')?.ref).toBe('v0');
  });

  // inst-bupd-clear-registering-source
  it('update-local of a source-registered template makes it directly installed', async () => {
    const { host, run, inventory, sources } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    host.publish(REPO, 'v0', SHA_3, twoMembers);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const registeredAt = inventory.lookup('@acme/shell')?.registeredAt;
    const updated = await inventory.updateLocal('@acme/shell', `${SRC}//shell@v0`, host.fetchFn);
    expect(updated.ok).toBe(true);
    const shell = inventory.lookup('@acme/shell');
    expect('registeringSource' in (shell as object)).toBe(false);
    expect(shell?.registeredAt).toBe(registeredAt);
    host.publish(REPO, 'main', SHA_2, twoMembers);
    const out = JSON.parse((await run(['refresh', '--json'])).stdout as string);
    expect(out[0].leftAlone).toEqual(['@acme/shell']);
    expect(out[0].registered).toEqual(['@acme/ui']);
    expect(inventory.lookup('@acme/shell')?.ref).toBe('v0');
    const removed = await run(['remove', SRC, '--with-templates']);
    expect(removed.stdout).toBe(`Removed source ${SRC}. Uninstalled the templates it registered: @acme/ui.`);
    expect((await inventory.list()).map((e) => e.name)).toEqual(['@acme/shell']);
    expect(sources.lookup(SRC)).toBeUndefined();
  });

  // inst-srefresh-name-check, inst-srefresh-lookup, inst-srefresh-unknown, inst-srefresh-select-one
  it('refreshes only the named source; an unregistered name is an error and nothing changes', async () => {
    const { host, run, inventory, sources } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    host.publish('acme/more', 'main', SHA_2, { 'm/frontx-template.json': manifest('@acme/more') });
    await run(['add', `${SRC}@main`]);
    await run(['add', 'github:acme/more@main']);
    const unknown = await run(['refresh', 'github:acme/none']);
    expect(unknown.exitCode).toBe(EXIT_USER_ERROR);
    expect(unknown.stderr).toContain('Unknown source "github:acme/none"');
    expect(await inventory.list()).toEqual([]);
    await run(['refresh', 'github:acme/more']);
    expect((await inventory.list()).map((e) => e.name)).toEqual(['@acme/more']);
    expect(sources.lookup(SRC)?.lastResolvedCommit).toBeUndefined();
  });

  // inst-srefresh-select-all, inst-srefresh-each
  it('with no name refreshes every registered source one after another and reports each', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    host.publish('acme/more', 'main', SHA_2, { 'm/frontx-template.json': manifest('@acme/more') });
    await run(['add', `${SRC}@main`]);
    await run(['add', 'github:acme/more@main']);
    const out = await run(['refresh']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect((await inventory.list()).map((e) => e.name)).toEqual(['@acme/shell', '@acme/ui', '@acme/more']);
    const stdout = out.stdout as string;
    expect(stdout.indexOf(`Refreshed ${SRC}`)).toBeGreaterThanOrEqual(0);
    expect(stdout.indexOf('Refreshed github:acme/more')).toBeGreaterThan(stdout.indexOf(`Refreshed ${SRC}`));
  });

  // inst-srefresh-failed, inst-state-refresh-fail-never, inst-state-refresh-fail-refreshed, inst-srefresh-return
  it('reports a source whose ref cannot be resolved as failed, leaves it unchanged, refreshes the rest and exits non-zero', async () => {
    const { host, run, inventory, sources } = setup();
    host.publish('acme/more', 'main', SHA_2, { 'm/frontx-template.json': manifest('@acme/more') });
    sources.record({ name: SRC, ref: 'gone', lastResolvedCommit: SHA_3 });
    await run(['add', 'github:acme/more@main']);
    const out = await run(['refresh']);
    expect(out.exitCode).toBe(EXIT_USER_ERROR);
    expect(out.stdout).toContain(`Failed: ${SRC} (ref gone):`);
    expect(out.stdout).toContain('Refreshed github:acme/more');
    expect(inventory.lookup('@acme/more')).toBeDefined();
    expect(sources.lookup(SRC)).toEqual({ name: SRC, ref: 'gone', lastResolvedCommit: SHA_3 });
    const json = await run(['refresh', '--json']);
    expect(json.exitCode).toBe(EXIT_USER_ERROR);
    const records = JSON.parse(json.stdout as string);
    expect(records[0]).toMatchObject({
      name: SRC,
      ref: 'gone',
      status: 'failed',
      registered: [],
      skipped: [],
      leftAlone: [],
      leftSource: [],
    });
    expect(records[0].error).toContain('github:acme/templates@gone');
    expect('commit' in records[0]).toBe(false);
    expect(records[1].status).toBe('unchanged');
  });

  it('leaves a never-refreshed source never refreshed when its ref cannot be resolved', async () => {
    const { run, sources } = setup();
    await run(['add', `${SRC}@nope`]);
    const out = await run(['refresh']);
    expect(out.exitCode).toBe(EXIT_USER_ERROR);
    expect(sources.lookup(SRC)).toEqual({ name: SRC, ref: 'nope' });
  });

  // inst-srefresh-scan-failed, inst-state-refresh-fail-never
  it('reports a failure to fetch the repository at the commit as failed and records no commit', async () => {
    const { host, run, sources } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    host.trees.get(REPO)!.delete(SHA_1);
    host.trees.get(REPO)!.set(SHA_2, {}); // ref resolves, but the tree is gone
    host.refs.get(REPO)!.set('main', SHA_1);
    const out = await run(['refresh']);
    expect(out.exitCode).toBe(EXIT_USER_ERROR);
    expect(out.stdout).toContain('Failed:');
    expect(sources.lookup(SRC)?.lastResolvedCommit).toBeUndefined();
  });

  // inst-srefresh-format
  it('emits one JSON record per refreshed source', async () => {
    const { host, run } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    await run(['add', `${SRC}@main`]);
    const out = await run(['refresh', '--json']);
    expect(JSON.parse(out.stdout as string)).toEqual([
      {
        name: SRC,
        ref: 'main',
        commit: SHA_1,
        status: 'refreshed',
        registered: ['@acme/shell', '@acme/ui'],
        skipped: [],
        leftAlone: [],
        leftSource: [],
      },
    ]);
    const again = await run(['refresh', '--json']);
    expect(JSON.parse(again.stdout as string)).toEqual([
      { name: SRC, ref: 'main', commit: SHA_1, status: 'unchanged', registered: [], skipped: [], leftAlone: [], leftSource: [] },
    ]);
  });

  it('reports no registered source', async () => {
    const { run } = setup();
    const out = await run(['refresh']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(out.stdout).toBe('No source is registered.');
    expect((await run(['refresh', '--json'])).stdout).toBe('[]');
  });

  // inst-disp-source-refresh
  it('rejects bad arguments with the usage', async () => {
    const { run } = setup();
    expect((await run(['refresh', 'a', 'b'])).exitCode).toBe(EXIT_USER_ERROR);
    expect((await run(['refresh', '--bogus'])).stderr).toContain('Usage: frontx source refresh [name] [--json]');
  });

  // inst-disp-usage-source
  it('names source refresh and --with-templates in the usage summary', () => {
    const usage = usageText();
    expect(usage).toContain('source refresh [name] [--json]');
    expect(usage).toContain('source remove <name> [--with-templates]');
  });
});

describe('frontx source remove --with-templates', () => {
  async function seeded() {
    const ctx = setup();
    const { host, run, inventory } = ctx;
    host.publish(REPO, 'main', SHA_1, twoMembers);
    host.publish('acme/more', 'main', SHA_2, { 'm/frontx-template.json': manifest('@acme/more') });
    host.publish('acme/direct', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/direct') });
    await run(['add', `${SRC}@main`]);
    await run(['add', 'github:acme/more@main']);
    await run(['refresh']);
    await inventory.install('github:acme/direct@main', host.fetchFn);
    return ctx;
  }

  // inst-swt-lookup, inst-swt-collect, inst-swt-each, inst-swt-uninstall, inst-swt-deregister, inst-swt-return
  it('uninstalls exactly the entries that source registered and no other, then de-registers it', async () => {
    const { run, inventory, sources } = await seeded();
    const out = await run(['remove', SRC, '--with-templates']);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(out.stdout).toBe(`Removed source ${SRC}. Uninstalled the templates it registered: @acme/shell, @acme/ui.`);
    expect((await inventory.list()).map((e) => e.name)).toEqual(['@acme/more', '@acme/direct']);
    expect(sources.lookup(SRC)).toBeUndefined();
    expect(sources.lookup('github:acme/more')).toBeDefined();
  });

  it('keeps a template installed directly from the same repository', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, twoMembers);
    host.publish(REPO, 'v0', SHA_3, twoMembers);
    await inventory.install(`${SRC}//shell@v0`, host.fetchFn);
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    const out = await run(['remove', SRC, '--with-templates']);
    expect(out.stdout).toBe(`Removed source ${SRC}. Uninstalled the templates it registered: @acme/ui.`);
    expect((await inventory.list()).map((e) => e.name)).toEqual(['@acme/shell']);
    expect(inventory.lookup('@acme/shell')?.ref).toBe('v0');
  });

  it('names installed templates that referenced the uninstalled ones', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, { 'frontx-template.json': manifest('@acme/base') });
    host.publish('acme/preset', 'main', SHA_2, {
      'frontx-template.json': JSON.stringify({
        name: '@acme/preset',
        version: '1.0.0',
        ownershipBoundaries: { exclusiveSubtrees: [], sharedFiles: [] },
        referencedTemplates: [{ ref: '@acme/base' }],
      }),
    });
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    await inventory.install('github:acme/preset@main', host.fetchFn);
    const out = await run(['remove', SRC, '--with-templates']);
    expect(out.stdout).toBe(
      `Removed source ${SRC}. Uninstalled the templates it registered: @acme/base. Installed templates that referenced them: @acme/preset. They were left in place.`,
    );
  });

  it('does not name a referrer that the same removal uninstalled', async () => {
    const { host, run, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, {
      'base/frontx-template.json': manifest('@acme/base'),
      'preset/frontx-template.json': JSON.stringify({
        name: '@acme/preset',
        version: '1.0.0',
        ownershipBoundaries: { exclusiveSubtrees: [], sharedFiles: [] },
        referencedTemplates: [{ ref: '@acme/base' }],
      }),
    });
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    expect((await inventory.list()).map((e) => e.name)).toEqual(['@acme/base', '@acme/preset']);
    const out = await run(['remove', SRC, '--with-templates']);
    expect(out.stdout).toBe(`Removed source ${SRC}. Uninstalled the templates it registered: @acme/base, @acme/preset.`);
    expect(await inventory.list()).toEqual([]);
  });

  it('with no registered templates it only de-registers', async () => {
    const { run, sources } = setup();
    await run(['add', `${SRC}@main`]);
    const out = await run(['remove', SRC, '--with-templates']);
    expect(out.stdout).toBe(`Removed source ${SRC}.`);
    expect(sources.all()).toEqual([]);
  });

  // inst-swt-unknown-check, inst-swt-unknown
  it('an unregistered name is an error and nothing is changed', async () => {
    const { run, inventory } = await seeded();
    const before = await inventory.list();
    const out = await run(['remove', 'github:acme/none', '--with-templates']);
    expect(out.exitCode).toBe(EXIT_USER_ERROR);
    expect(out.stderr).toContain('Unknown source "github:acme/none"');
    expect(await inventory.list()).toEqual(before);
  });

  // inst-disp-source-remove-with-templates
  it('accepts the flag before the name and rejects other flags', async () => {
    const { run, sources } = await seeded();
    expect((await run(['remove', 'github:acme/more', '--bogus'])).stderr).toContain(
      'Usage: frontx source remove <name> [--with-templates]',
    );
    expect((await run(['remove', '--with-templates', SRC])).exitCode).toBe(EXIT_SUCCESS);
    expect(sources.lookup(SRC)).toBeUndefined();
  });

  it('plain remove still keeps the templates', async () => {
    const { run, inventory } = await seeded();
    const out = await run(['remove', SRC]);
    expect(out.stdout).toContain('Kept the templates it registered: @acme/shell, @acme/ui.');
    expect(await inventory.list()).toHaveLength(4);
  });
});

describe('frontx source add of an already registered ref', () => {
  // inst-sadd-same-ref
  it('says the source is already registered at that ref, nothing changed, and to run refresh', async () => {
    const { run, sources } = setup();
    sources.record({ name: SRC, ref: 'main', lastResolvedCommit: SHA_1 });
    const out = await run(['add', `${SRC}@main`]);
    expect(out.exitCode).toBe(EXIT_SUCCESS);
    expect(out.stdout).toBe(
      `Source ${SRC} is already registered at ref main; nothing changed. Run "frontx source refresh" to fetch its templates.`,
    );
    expect(sources.lookup(SRC)).toEqual({ name: SRC, ref: 'main', lastResolvedCommit: SHA_1 });
  });
});

describe('frontx list --json registration fields', () => {
  // inst-envelope-registering-source, inst-envelope-registration-date
  it('carries registeringSource (absent for a direct install) and registeredAt on each record', async () => {
    const { host, run, deps, inventory } = setup();
    host.publish(REPO, 'main', SHA_1, { 'shell/frontx-template.json': manifest('@acme/shell') });
    host.publish('acme/direct', 'main', SHA_3, { 'frontx-template.json': manifest('@acme/direct') });
    await run(['add', `${SRC}@main`]);
    await run(['refresh']);
    await inventory.install('github:acme/direct@main', host.fetchFn);
    const out = await runCommand('list', ['--json'], deps);
    const { templates } = JSON.parse(out.stdout as string);
    const shell = templates.find((t: { name: string }) => t.name === '@acme/shell');
    const direct = templates.find((t: { name: string }) => t.name === '@acme/direct');
    expect(shell.registeringSource).toBe(SRC);
    expect(shell.registeredAt).toMatch(ISO);
    expect('registeringSource' in direct).toBe(false);
    expect(direct.registeredAt).toMatch(ISO);
  });
});
