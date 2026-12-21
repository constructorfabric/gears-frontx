// `writeBytes` replaces a file whole (cpt-frontx-algo-ai-content-install-rewrite-bundle-list, inst-rb-rewrite):
// no partial file is ever visible, a symlinked file is written through, and a failed write leaves the earlier content.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFsAiContentFs } from '../fs-ai-content';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.chmodSync(dir, 0o755);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
const tmp = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-write-')));
  dirs.push(dir);
  return dir;
};
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('createFsAiContentFs writeBytes', () => {
  it('creates missing parent directories and leaves no temporary file beside the target', async () => {
    const dir = tmp();
    await createFsAiContentFs().writeBytes(path.join(dir, 'a', 'b', 'file.md'), bytes('x'));
    expect(fs.readdirSync(path.join(dir, 'a', 'b'))).toEqual(['file.md']);
  });

  it('replaces an existing file keeping its mode', async () => {
    const dir = tmp();
    const file = path.join(dir, 'AGENTS.md');
    fs.writeFileSync(file, 'old');
    fs.chmodSync(file, 0o640);
    await createFsAiContentFs().writeBytes(file, bytes('new'));
    expect(fs.readFileSync(file, 'utf8')).toBe('new');
    expect(fs.statSync(file).mode & 0o777).toBe(0o640);
    expect(fs.readdirSync(dir)).toEqual(['AGENTS.md']);
  });

  it('writes through a symlinked file instead of replacing the link', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'old');
    fs.symlinkSync('AGENTS.md', path.join(dir, 'CLAUDE.md'));
    await createFsAiContentFs().writeBytes(path.join(dir, 'CLAUDE.md'), bytes('new'));
    expect(fs.lstatSync(path.join(dir, 'CLAUDE.md')).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8')).toBe('new');
    expect(fs.readdirSync(dir).sort()).toEqual(['AGENTS.md', 'CLAUDE.md']);
  });

  it.skipIf(process.getuid?.() === 0)('keeps the earlier content and leaves no temporary file when the write fails', async () => {
    const dir = tmp();
    const file = path.join(dir, 'AGENTS.md');
    fs.writeFileSync(file, 'old');
    fs.chmodSync(dir, 0o555);
    await expect(createFsAiContentFs().writeBytes(file, bytes('new'))).rejects.toThrow();
    expect(fs.readFileSync(file, 'utf8')).toBe('old');
    expect(fs.readdirSync(dir)).toEqual(['AGENTS.md']);
  });
});
