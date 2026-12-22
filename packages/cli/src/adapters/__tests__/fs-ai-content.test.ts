import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFsAiContentFs } from '../fs-ai-content';

const created: string[] = [];
afterEach(() => {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const tmp = (): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frontx-aicontent-'));
  created.push(dir);
  return dir;
};

describe('createFsAiContentFs', () => {
  it('reports path kinds and treats a missing or non-directory ancestor as missing', async () => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'f'), 'x');
    const ports = createFsAiContentFs();
    expect(await ports.pathKind(dir)).toBe('directory');
    expect(await ports.pathKind(path.join(dir, 'f'))).toBe('file');
    expect(await ports.pathKind(path.join(dir, 'nope'))).toBe('missing');
    expect(await ports.pathKind(path.join(dir, 'f', 'under'))).toBe('missing');
  });

  it('writes and reads bytes unchanged, creating parents, and reports absence as undefined', async () => {
    const dir = tmp();
    const ports = createFsAiContentFs();
    const bytes = Uint8Array.from([0, 255, 13, 10, 128]);
    await ports.writeBytes(path.join(dir, 'a/b/c.bin'), bytes);
    expect(Buffer.from((await ports.readBytes(path.join(dir, 'a/b/c.bin'))) as Uint8Array).equals(Buffer.from(bytes))).toBe(true);
    expect(await ports.readBytes(path.join(dir, 'missing'))).toBeUndefined();
  });

  it('removes a file, and a directory only when it is empty', async () => {
    const dir = tmp();
    const ports = createFsAiContentFs();
    await ports.writeBytes(path.join(dir, 'd/f'), Uint8Array.from([1]));
    expect(await ports.removeDirIfEmpty(path.join(dir, 'd'))).toBe(false);
    await ports.removeFile(path.join(dir, 'd/f'));
    await ports.removeFile(path.join(dir, 'd/f'));
    expect(await ports.removeDirIfEmpty(path.join(dir, 'd'))).toBe(true);
    expect(fs.existsSync(path.join(dir, 'd'))).toBe(false);
  });

  it('lists files recursively as sorted POSIX paths', async () => {
    const dir = tmp();
    const ports = createFsAiContentFs();
    await ports.writeBytes(path.join(dir, 'z.md'), Uint8Array.from([1]));
    await ports.writeBytes(path.join(dir, 'a/deep/b.md'), Uint8Array.from([1]));
    expect(await ports.listFiles(dir)).toEqual(['a/deep/b.md', 'z.md']);
  });

  it('resolves through a symlink and joins the missing remainder on', async () => {
    const dir = fs.realpathSync(tmp());
    const target = fs.realpathSync(tmp());
    fs.symlinkSync(target, path.join(dir, 'link'));
    const ports = createFsAiContentFs();
    expect(await ports.resolveReal(path.join(dir, 'link', 'not', 'yet'))).toBe(path.join(target, 'not', 'yet'));
    expect(await ports.resolveReal(path.join(dir, 'plain', 'x'))).toBe(path.join(dir, 'plain', 'x'));
  });

  describe('resolveReal on links that do not resolve yet', () => {
    const root = (): string => fs.realpathSync(tmp());

    it('follows a dangling final link to where it points', async () => {
      const dir = root();
      fs.symlinkSync('../victim.txt', path.join(dir, 'link'));
      expect(await createFsAiContentFs().resolveReal(path.join(dir, 'link'))).toBe(path.join(path.dirname(dir), 'victim.txt'));
    });

    it('follows a dangling intermediate link and joins the remainder on', async () => {
      const dir = root();
      fs.symlinkSync('../gone', path.join(dir, 'link'));
      expect(await createFsAiContentFs().resolveReal(path.join(dir, 'link', 'a', 'b'))).toBe(path.join(path.dirname(dir), 'gone', 'a', 'b'));
    });

    it('applies .. in a link target to the resolved prefix, through a folder that does not exist yet', async () => {
      const dir = root();
      fs.symlinkSync('x/y/../../../out', path.join(dir, 'link'));
      expect(await createFsAiContentFs().resolveReal(path.join(dir, 'link'))).toBe(path.join(path.dirname(dir), 'out'));
    });

    it('follows chains and absolute targets', async () => {
      const dir = root();
      fs.symlinkSync(path.join(dir, 'two'), path.join(dir, 'one'));
      fs.symlinkSync('inner/file', path.join(dir, 'two'));
      expect(await createFsAiContentFs().resolveReal(path.join(dir, 'one'))).toBe(path.join(dir, 'inner', 'file'));
    });

    it('resolves a cycle and a chain past the bound to the file system root, without hanging', async () => {
      const dir = root();
      fs.symlinkSync('b', path.join(dir, 'a'));
      fs.symlinkSync('a', path.join(dir, 'b'));
      const ports = createFsAiContentFs();
      expect(await ports.resolveReal(path.join(dir, 'a'))).toBe(path.parse(dir).root);
      for (let i = 0; i < 45; i += 1) fs.symlinkSync(`n${i + 1}`, path.join(dir, `n${i}`));
      fs.writeFileSync(path.join(dir, 'n45'), 'end');
      expect(await ports.resolveReal(path.join(dir, 'n0'))).toBe(path.parse(dir).root);
      expect(await ports.resolveReal(path.join(dir, 'n10'))).toBe(path.join(dir, 'n45'));
    });

    it('reads a cyclic link as absent instead of throwing', async () => {
      const dir = root();
      fs.symlinkSync('a', path.join(dir, 'a'));
      const ports = createFsAiContentFs();
      expect(await ports.readBytes(path.join(dir, 'a'))).toBeUndefined();
      expect(await ports.pathKind(path.join(dir, 'a'))).toBe('missing');
    });
  });
});
