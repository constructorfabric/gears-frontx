// @cpt-dod:cpt-frontx-dod-ai-content-install-build-bundle:p1
// The build-time copy of the AI tooling content into the CLI distribution
// (`cpt-frontx-algo-ai-content-install-bundle-content`). It runs from
// `tsup.config.ts` and is imported by no entry of the CLI, so none of it
// reaches `dist/cli.js` or `dist/index.js`. The filesystem and the validator
// are injected so it is unit-testable without a build.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

/** The closed environment set of the content package's declared set: never copied, nor anything inside one. */
export const ENVIRONMENT_ENTRY_NAMES: readonly string[] = ['.git', '.DS_Store', 'Thumbs.db'];

const MANIFEST_FILE = 'frontx-content.json';

export type PathState = 'missing' | 'file' | 'directory';

export interface BuildFs {
  readText(file: string): string;
  state(target: string): PathState;
  /** The entry names directly inside the directory. */
  list(dir: string): string[];
  /** Copies one file, creating the parent directories of the destination. */
  copyFile(from: string, to: string): void;
  makeDir(dir: string): void;
}

/** The `node:fs` backed port. */
export function createNodeBuildFs(): BuildFs {
  return {
    readText: (file) => readFileSync(file, 'utf8'),
    state(target) {
      try {
        return statSync(target).isDirectory() ? 'directory' : 'file';
      } catch (error) {
        if (typeof error === 'object' && error !== null && ['ENOENT', 'ENOTDIR'].includes((error as { code?: string }).code ?? '')) return 'missing';
        throw error;
      }
    },
    list: (dir) => readdirSync(dir),
    copyFile(from, to) {
      mkdirSync(path.dirname(to), { recursive: true });
      copyFileSync(from, to);
    },
    makeDir: (dir) => void mkdirSync(dir, { recursive: true }),
  };
}

interface Violation {
  field: string;
  message: string;
}

/** Validates the copied directory; `validateContentManifest` of `@gears-frontx/ai-tooling` has this shape. */
export type BundleValidator = (
  manifest: unknown,
  options: { contentRoot: string; contentRootKind: 'package' | 'installed' },
) => { status: 'PASS' | 'FAIL'; violations: Violation[] };

export interface BundleAiContentInput {
  /** The content package root, which holds the manifest. */
  contentRoot: string;
  /** The bundled content directory of the CLI distribution. */
  targetDir: string;
  fs: BuildFs;
  validate: BundleValidator;
}

export type BundleAiContentResult = { ok: true; dir: string } | { ok: false; message: string };

function copyDirectory(fs: BuildFs, from: string, to: string): void {
  fs.makeDir(to);
  for (const name of fs.list(from).sort()) {
    if (ENVIRONMENT_ENTRY_NAMES.includes(name)) continue;
    const source = path.join(from, name);
    if (fs.state(source) === 'directory') copyDirectory(fs, source, path.join(to, name));
    else fs.copyFile(source, path.join(to, name));
  }
}

/**
 * Copies the manifest and exactly the resources it declares, then validates
 * the copy as a package content root. A failure is returned, never thrown.
 */
// @cpt-algo:cpt-frontx-algo-ai-content-install-bundle-content:p1
export function bundleAiContent(input: BundleAiContentInput): BundleAiContentResult {
  const { contentRoot, targetDir, fs, validate } = input;
  const manifestPath = path.join(contentRoot, MANIFEST_FILE);

  // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-read
  let manifest: { resources: { id?: string; path: string }[] };
  try {
    manifest = JSON.parse(fs.readText(manifestPath)) as typeof manifest;
    if (!Array.isArray(manifest.resources) || manifest.resources.some((r) => typeof r?.path !== 'string')) {
      throw new Error('it has no "resources" list of declared paths');
    }
  } catch (error) {
    return { ok: false, message: `The content manifest ${manifestPath} cannot be read: ${error instanceof Error ? error.message : String(error)}` };
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-read

  // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-copy-manifest
  fs.copyFile(manifestPath, path.join(targetDir, MANIFEST_FILE));
  // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-copy-manifest

  // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-foreach-resource
  for (const resource of manifest.resources) {
    const source = path.join(contentRoot, ...resource.path.split('/'));
    const state = fs.state(source);
    // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-if-missing
    if (state === 'missing') {
      // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-return-missing
      return { ok: false, message: `The content manifest declares the resource ${resource.id ?? '(no id)'} at "${resource.path}", which does not exist in ${contentRoot}.` };
      // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-return-missing
    }
    // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-if-missing
    // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-copy-resource
    const destination = path.join(targetDir, ...resource.path.split('/'));
    if (state === 'directory') copyDirectory(fs, source, destination);
    else fs.copyFile(source, destination);
    // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-copy-resource
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-foreach-resource

  // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-validate
  const validation = validate(manifest, { contentRoot: targetDir, contentRootKind: 'package' });
  // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-validate
  // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-if-invalid
  if (validation.status === 'FAIL') {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-return-invalid
    const lines = validation.violations.map((v) => `  ${v.field}: ${v.message}`);
    return { ok: false, message: `The bundled content in ${targetDir} fails validation as a package content root:\n${lines.join('\n')}` };
    // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-return-invalid
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-if-invalid

  // @cpt-begin:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-return
  return { ok: true, dir: targetDir };
  // @cpt-end:cpt-frontx-algo-ai-content-install-bundle-content:p1:inst-bc-return
}
