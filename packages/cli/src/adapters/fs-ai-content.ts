/**
 * Filesystem ports of `frontx init` (`AiContentFs`). Byte-exact: content is
 * read and written as bytes, never decoded, so a binary resource installs
 * unchanged. Absence is reported as a value (`'missing'`, `undefined`); any
 * other failure is rethrown so the CLI's top-level handler maps it to the
 * internal-error exit code.
 *
 * @packageDocumentation
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { isErrnoCode } from './is-errno-code';
import type { AiContentFs, PathKind } from '../ai-content/types';

async function listRecursive(dir: string, prefix: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const found: string[] = [];
  for (const entry of entries) {
    const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) found.push(...(await listRecursive(path.join(dir, entry.name), relative)));
    else found.push(relative);
  }
  return found.sort();
}

/**
 * Replaces the file whole: the bytes go to a temporary file beside the target,
 * which is then renamed onto it, so a write that fails leaves the earlier
 * content and no partial file is ever seen. The write lands at the path the
 * given path resolves to through symbolic links, so a link is written through
 * and kept, also when its target does not exist yet: the target is then
 * created, with its missing directories. An existing file keeps its mode. The
 * caller has checked that the resolved path stays inside the project.
 */
async function replaceWhole(absolutePath: string, bytes: Uint8Array): Promise<void> {
  let target: string;
  let mode: number | undefined;
  try {
    target = await fs.realpath(absolutePath);
    mode = (await fs.stat(target)).mode & 0o777;
  } catch (error) {
    if (!isErrnoCode(error, 'ENOENT') && !isErrnoCode(error, 'ENOTDIR')) throw error;
    target = await resolveThroughLinks(absolutePath);
    await fs.mkdir(path.dirname(target), { recursive: true });
  }
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.frontx-${process.pid}-${randomBytes(4).toString('hex')}.tmp`);
  try {
    await fs.writeFile(temporary, bytes, mode === undefined ? undefined : { mode });
    if (mode !== undefined) await fs.chmod(temporary, mode);
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

/** The most symbolic links one resolution follows, as the kernel's ELOOP limit does. */
const MAX_LINK_EXPANSIONS = 40;

type ComponentKind = 'link' | 'present' | 'missing';

async function componentKind(candidate: string): Promise<ComponentKind> {
  try {
    return (await fs.lstat(candidate)).isSymbolicLink() ? 'link' : 'present';
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'ENOTDIR')) return 'missing';
    throw error;
  }
}

/**
 * The path as it will resolve once its missing directories exist. The path is
 * walked one component at a time: a link is read and followed whether or not
 * its target exists, `..` is applied to the part already resolved, and a
 * component that does not exist is taken as written. A path that needs more
 * than `MAX_LINK_EXPANSIONS` link expansions (a cycle included) cannot be shown
 * to stay anywhere, so the file system root is returned, which lies outside
 * every project.
 */
async function resolveThroughLinks(absolutePath: string): Promise<string> {
  const { root } = path.parse(absolutePath);
  let resolved = root;
  let pending = absolutePath.slice(root.length).split(path.sep).filter((name) => name !== '');
  let expansions = 0;
  while (pending.length > 0) {
    const [name, ...rest] = pending;
    pending = rest;
    if (name === '.') continue;
    if (name === '..') {
      resolved = path.dirname(resolved);
      continue;
    }
    const candidate = path.join(resolved, name);
    const kind = await componentKind(candidate);
    if (kind !== 'link') {
      resolved = candidate;
      continue;
    }
    expansions += 1;
    if (expansions > MAX_LINK_EXPANSIONS) return root;
    const target = await fs.readlink(candidate);
    if (path.isAbsolute(target)) resolved = path.parse(target).root;
    pending = [...target.slice(path.parse(target).root.length).split(path.sep).filter((n) => n !== ''), ...pending];
  }
  return resolved;
}

/** Builds the real `node:fs`-backed ports the `frontx` executable uses. */
export function createFsAiContentFs(): AiContentFs {
  return {
    async pathKind(absolutePath: string): Promise<PathKind> {
      try {
        return (await fs.stat(absolutePath)).isDirectory() ? 'directory' : 'file';
      } catch (error) {
        if (isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'ENOTDIR') || isErrnoCode(error, 'ELOOP')) return 'missing';
        throw error;
      }
    },
    async readBytes(absolutePath: string): Promise<Uint8Array | undefined> {
      try {
        return await fs.readFile(absolutePath);
      } catch (error) {
        if (isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'ENOTDIR') || isErrnoCode(error, 'ELOOP')) return undefined;
        throw error;
      }
    },
    async writeBytes(absolutePath: string, bytes: Uint8Array): Promise<void> {
      await replaceWhole(absolutePath, bytes);
    },
    async removeFile(absolutePath: string): Promise<void> {
      await fs.rm(absolutePath, { force: true });
    },
    async removeDirIfEmpty(absolutePath: string): Promise<boolean> {
      try {
        await fs.rmdir(absolutePath);
        return true;
      } catch (error) {
        if (isErrnoCode(error, 'ENOTEMPTY') || isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'EEXIST')) return false;
        throw error;
      }
    },
    async listFiles(absoluteDir: string): Promise<string[]> {
      return listRecursive(absoluteDir, '');
    },
    async resolveReal(absolutePath: string): Promise<string> {
      return resolveThroughLinks(absolutePath);
    },
  };
}
