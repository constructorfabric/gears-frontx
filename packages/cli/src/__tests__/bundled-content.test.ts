import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pathToFileURL } from 'node:url';
import { BUNDLED_CONTENT_DIR_NAME, bundledContentDir, bundledContentDirFrom } from '../bundled-content';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('bundledContentDir', () => {
  it('returns the absolute path of the one fixed directory inside the package dist', () => {
    const dir = bundledContentDir();
    expect(path.isAbsolute(dir)).toBe(true);
    expect(dir).toBe(path.join(PACKAGE_ROOT, 'dist', BUNDLED_CONTENT_DIR_NAME));
  });

  it('returns the same path on every call, without a trailing separator', () => {
    expect(bundledContentDir()).toBe(bundledContentDir());
    expect(bundledContentDir().endsWith(path.sep)).toBe(false);
  });

  it('decodes an install location that holds a space instead of returning it percent-encoded', () => {
    const moduleUrl = pathToFileURL(path.join(path.sep, 'opt', 'my tools', 'cli', 'dist', 'cli.js'));
    expect(moduleUrl.href).toContain('%20');
    const dir = bundledContentDirFrom(moduleUrl);
    expect(dir).not.toContain('%20');
    expect(dir).toBe(fileURLToPath(new URL(`../dist/${BUNDLED_CONTENT_DIR_NAME}`, moduleUrl)));
    expect(dir).toBe(path.join(path.sep, 'opt', 'my tools', 'cli', 'dist', BUNDLED_CONTENT_DIR_NAME));
  });
});
