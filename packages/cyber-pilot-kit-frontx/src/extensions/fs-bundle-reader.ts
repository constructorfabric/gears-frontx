// @cpt-algo:cpt-frontx-algo-template-ai-extensions-contract-scan-activate:p1
import fs from 'node:fs';
import path from 'node:path';
import type { BundleFsReader } from './fs-discovery.js';

// @cpt-begin:cpt-frontx-algo-template-ai-extensions-contract-scan-activate:p1:inst-load-bundle
/** Whether the real path of `target` lies inside, or is, the real path of `root`; any failure (dangling link, missing) is "no". */
function isInsideReal(target: string, root: string): boolean {
  try {
    const relative = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(target));
    return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
  } catch {
    return false;
  }
}

/**
 * Production `BundleFsReader`: reads the AI-extension bundle straight off
 * disk. Mirrors the kit's `createFsResourceBodyReader` DI shape so the fs
 * discovery algorithm (`discoverExtensionBundlesFromFs`) stays testable
 * without touching real disk in unit tests.
 *
 * It enforces the contract's `within` argument: when given, nothing is read or
 * listed unless the REAL path (every link resolved) lies inside the real path of
 * `within`, and the refusal is checked before the file is opened. A dangling link
 * or any other failure answers `undefined`, never a raw error.
 */
export function createFsBundleReader(): BundleFsReader {
  return {
    readFile(target: string, within?: string): string | undefined {
      if (within !== undefined && !isInsideReal(target, within)) return undefined;
      try {
        if (!fs.statSync(target).isFile()) return undefined;
        return fs.readFileSync(target, 'utf-8');
      } catch {
        return undefined;
      }
    },
    listDir(target: string, within?: string): string[] | undefined {
      if (within !== undefined && !isInsideReal(target, within)) return undefined;
      try {
        if (!fs.statSync(target).isDirectory()) return undefined;
        return fs.readdirSync(target).filter((name) => {
          try {
            return fs.statSync(path.join(target, name)).isDirectory();
          } catch {
            return false; // a dangling link is not a directory
          }
        });
      } catch {
        return undefined;
      }
    },
  };
}
// @cpt-end:cpt-frontx-algo-template-ai-extensions-contract-scan-activate:p1:inst-load-bundle
