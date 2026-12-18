/**
 * Filesystem ports of `frontx init` (`AiContentFs`). Byte-exact: content is
 * read and written as bytes, never decoded, so a binary resource installs
 * unchanged. Absence is reported as a value (`'missing'`, `undefined`); any
 * other failure is rethrown so the CLI's top-level handler maps it to the
 * internal-error exit code.
 *
 * @packageDocumentation
 */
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

/** Builds the real `node:fs`-backed ports the `frontx` executable uses. */
export function createFsAiContentFs(): AiContentFs {
  return {
    async pathKind(absolutePath: string): Promise<PathKind> {
      try {
        return (await fs.stat(absolutePath)).isDirectory() ? 'directory' : 'file';
      } catch (error) {
        if (isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'ENOTDIR')) return 'missing';
        throw error;
      }
    },
    async readBytes(absolutePath: string): Promise<Uint8Array | undefined> {
      try {
        return await fs.readFile(absolutePath);
      } catch (error) {
        if (isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'ENOTDIR')) return undefined;
        throw error;
      }
    },
    async writeBytes(absolutePath: string, bytes: Uint8Array): Promise<void> {
      await fs.mkdir(path.dirname(absolutePath), { recursive: true });
      await fs.writeFile(absolutePath, bytes);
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
      // Walk up to the deepest ancestor that exists, resolve it through symlinks, and join the rest back on.
      let existing = absolutePath;
      const rest: string[] = [];
      for (;;) {
        try {
          return path.join(await fs.realpath(existing), ...rest);
        } catch (error) {
          if (!isErrnoCode(error, 'ENOENT') && !isErrnoCode(error, 'ENOTDIR')) throw error;
          const parent = path.dirname(existing);
          if (parent === existing) return absolutePath;
          rest.unshift(path.basename(existing));
          existing = parent;
        }
      }
    },
  };
}
