// Runs against the built output: `npm run build` in this package must have run.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTENT_MANIFEST_FILE, validateContentManifest } from '@gears-frontx/ai-tooling';
import { bundledContentDir } from '../bundled-content';

const root = bundledContentDir();

function readBundledManifest(): { resources: { id: string; path: string }[] } {
  const manifestPath = path.join(root, CONTENT_MANIFEST_FILE);
  expect(existsSync(manifestPath), `built output missing: ${manifestPath} (run npm run build)`).toBe(true);
  return JSON.parse(readFileSync(manifestPath, 'utf8'));
}

function listFiles(dir: string, base = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

describe('bundled AI tooling content in the built output', () => {
  it('holds the manifest and every declared resource, readable', () => {
    const manifest = readBundledManifest();
    expect(manifest.resources.length).toBeGreaterThan(0);
    for (const resource of manifest.resources) {
      const target = path.join(root, resource.path);
      expect(existsSync(target), `declared resource missing: ${resource.id} (${resource.path})`).toBe(true);
      if (statSync(target).isDirectory()) {
        expect(listFiles(target).length, `${resource.id} is empty`).toBeGreaterThan(0);
      } else {
        expect(() => readFileSync(target)).not.toThrow();
      }
    }
  });

  it('holds exactly the declared resources and the manifest, and validates', () => {
    const manifest = readBundledManifest();
    const result = validateContentManifest(manifest, { contentRoot: root });
    expect(result.violations).toEqual([]);
    expect(result.status).toBe('PASS');
  });
});
