// The user-editable base file decision table and its multi-run behaviour
// (cpt-frontx-algo-ai-content-install-plan-base-files, cpt-frontx-dod-ai-content-install-refresh).
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readInstallRecord, sha256Hex } from '../ai-content/install-record';
import type { InitDeps, InstallRecord } from '../ai-content/types';
import { initCommand } from '../commands/init';
import { MemoryAiContentFs, memoryProvenanceReader } from './helpers/memory-ai-content-fs';

const PROJECT = path.resolve('/work/project');
const BUNDLE = path.resolve('/bundle');
const FILE = '.frontx/base/sources/default-source.json';
const abs = (rel: string): string => path.join(PROJECT, ...rel.split('/'));
const sha = (text: string): string => sha256Hex(new TextEncoder().encode(text));

function manifest(resources: object[]): object {
  return { manifestVersion: '1.0', resources };
}
const WITH_EDITABLE = manifest([{ id: 'user_cfg', path: 'sources/default-source.json', kind: 'data', entryPoint: false, userEditable: true }]);
const WITHOUT_EDITABLE = manifest([{ id: 'own_doc', path: 'AGENTS.md', kind: 'rule', entryPoint: false, userEditable: false }]);

function setup(bundled: string) {
  const fs = new MemoryAiContentFs([PROJECT]);
  const deps: InitDeps = {
    fs,
    cwd: PROJECT,
    version: '1.0.0',
    bundledDir: BUNDLE,
    validateManifest: () => ({ status: 'PASS', violations: [] }),
    readProvenanceRecords: memoryProvenanceReader(fs),
  };
  const bundle = (text: string, m: object = WITH_EDITABLE): void => {
    fs.put(path.join(BUNDLE, 'frontx-content.json'), JSON.stringify(m));
    fs.put(path.join(BUNDLE, 'sources', 'default-source.json'), text);
    fs.put(path.join(BUNDLE, 'AGENTS.md'), 'doc');
  };
  bundle(bundled);
  const run = async () => {
    const result = await initCommand([], deps);
    if (!result.ok) throw new Error(result.message);
    return result.message;
  };
  const record = async (): Promise<InstallRecord> => {
    const read = await readInstallRecord(PROJECT, fs);
    if (!read.ok || read.record === undefined) throw new Error('no record');
    return read.record;
  };
  const entry = async () => (await record()).files.find((f) => f.path === FILE);
  const putRecord = (hash: string | undefined): void =>
    fs.put(
      abs('.frontx/base/install-record.json'),
      JSON.stringify({
        recordVersion: '1', installedVersion: '0.1.0', tools: [], blocks: [],
        files: [{ path: FILE, owner: 'base', ...(hash === undefined ? {} : { hash }) }],
      }),
    );
  return { fs, bundle, run, record, entry, putRecord };
}

describe('user-editable base file decision table', () => {
  it('no file on disk: writes the bundled bytes and records their digest', async () => {
    const s = setup('B');
    await s.run();
    expect(s.fs.text(abs(FILE))).toBe('B');
    expect((await s.entry())?.hash).toBe(sha('B'));
  });

  it('bytes equal the bundled bytes, not recorded: no write, reported unchanged, recorded with the bundled digest', async () => {
    const s = setup('B');
    s.fs.put(abs(FILE), 'B');
    const message = await s.run();
    expect(s.fs.writes).not.toContain(abs(FILE));
    expect(message).not.toContain('Left alone');
    expect((await s.entry())?.hash).toBe(sha('B'));
  });

  it('bytes equal the bundled bytes although the record holds a different digest: taken as own, recorded with the bundled digest', async () => {
    const s = setup('B');
    s.fs.put(abs(FILE), 'B');
    s.putRecord(sha('older'));
    await s.run();
    expect(s.fs.writes).not.toContain(abs(FILE));
    expect((await s.entry())?.hash).toBe(sha('B'));
  });

  it('recorded and unedited, bundled bytes changed: updates the file and records the new digest', async () => {
    const s = setup('B2');
    s.fs.put(abs(FILE), 'B1');
    s.putRecord(sha('B1'));
    await s.run();
    expect(s.fs.text(abs(FILE))).toBe('B2');
    expect((await s.entry())?.hash).toBe(sha('B2'));
  });

  it('differs, not recorded: leaves it alone, reports it as edited and lists it with the digest of the bundled bytes', async () => {
    const s = setup('B');
    s.fs.put(abs(FILE), 'mine');
    const message = await s.run();
    expect(s.fs.text(abs(FILE))).toBe('mine');
    expect(message).toContain(`Left alone (edited`);
    expect(message).toContain(FILE);
    expect(await s.entry()).toEqual({ path: FILE, owner: 'base', hash: sha('B') });
  });

  it('differs, record lists the path without a digest: leaves it alone and lists it with the digest of the bundled bytes', async () => {
    const s = setup('B');
    s.fs.put(abs(FILE), 'mine');
    s.putRecord(undefined);
    await s.run();
    expect(s.fs.text(abs(FILE))).toBe('mine');
    expect((await s.entry())?.hash).toBe(sha('B'));
  });

  it('differs from the bundled and the recorded digest: leaves it alone and keeps the recorded digest', async () => {
    const s = setup('B2');
    s.fs.put(abs(FILE), 'mine');
    s.putRecord(sha('B1'));
    await s.run();
    expect(s.fs.text(abs(FILE))).toBe('mine');
    expect((await s.entry())?.hash).toBe(sha('B1'));
  });

  it('no longer declared, edited: keeps the file, reports it and keeps its entry with the recorded digest', async () => {
    const s = setup('B');
    s.bundle('B', WITHOUT_EDITABLE);
    s.fs.put(abs(FILE), 'mine');
    s.putRecord(sha('orig'));
    const message = await s.run();
    expect(s.fs.text(abs(FILE))).toBe('mine');
    expect(message).toContain('Kept (edited');
    expect(await s.entry()).toEqual({ path: FILE, owner: 'base', hash: sha('orig') });
  });

  it('no longer declared, unedited: removes it and drops its entry', async () => {
    const s = setup('B');
    s.bundle('B', WITHOUT_EDITABLE);
    s.fs.put(abs(FILE), 'orig');
    s.putRecord(sha('orig'));
    await s.run();
    expect(s.fs.files.has(abs(FILE))).toBe(false);
    expect(await s.entry()).toBeUndefined();
  });
});

describe('user-editable base file across runs', () => {
  it('a left-alone file that later meets a changed bundle is still not overwritten', async () => {
    const s = setup('B1');
    s.fs.put(abs(FILE), 'mine');
    await s.run();
    s.bundle('B2');
    await s.run();
    expect(s.fs.text(abs(FILE))).toBe('mine');
    expect((await s.entry())?.hash).toBe(sha('B1'));
  });

  it('after the user reverts it to the old bundled bytes it updates to the new bundle', async () => {
    const s = setup('B1');
    s.fs.put(abs(FILE), 'mine');
    await s.run();
    s.bundle('B2');
    await s.run();
    s.fs.put(abs(FILE), 'B1');
    await s.run();
    expect(s.fs.text(abs(FILE))).toBe('B2');
    expect((await s.entry())?.hash).toBe(sha('B2'));
  });

  it('a kept stale edited file stays listed across runs', async () => {
    const s = setup('B');
    s.bundle('B', WITHOUT_EDITABLE);
    s.fs.put(abs(FILE), 'mine');
    s.putRecord(sha('orig'));
    await s.run();
    await s.run();
    await s.run();
    expect(s.fs.text(abs(FILE))).toBe('mine');
    expect(await s.entry()).toEqual({ path: FILE, owner: 'base', hash: sha('orig') });
  });

  it('the record the writer produces is read back by the guard', async () => {
    const s = setup('B');
    s.fs.put(abs(FILE), 'mine');
    await s.run();
    const read = await readInstallRecord(PROJECT, s.fs);
    expect(read.ok).toBe(true);
  });
});
