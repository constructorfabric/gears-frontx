import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig } from 'tsup';
import { BUNDLED_CONTENT_DIR_NAME } from './src/bundled-content';

const MANIFEST_SPECIFIER = '@gears-frontx/ai-tooling/frontx-content.json';

// Copies the AI tooling content manifest and exactly the resources it declares
// into `dist/<BUNDLED_CONTENT_DIR_NAME>`, preserving the content package layout.
// A declared path that is missing fails the build; an undeclared file is never
// copied because only declared paths are visited.
function copyAiContent(): void {
  const manifestPath = createRequire(import.meta.url).resolve(MANIFEST_SPECIFIER);
  const contentRoot = path.dirname(manifestPath);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { resources: { path: string }[] };
  const target = path.join('dist', BUNDLED_CONTENT_DIR_NAME);
  mkdirSync(target, { recursive: true });
  cpSync(manifestPath, path.join(target, path.basename(manifestPath)));
  for (const resource of manifest.resources) {
    cpSync(path.join(contentRoot, resource.path), path.join(target, resource.path), { recursive: true });
  }
}

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    cli: 'src/cli.ts',
  },
  format: ['cjs', 'esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  splitting: false,
  // `@gears-frontx/ai-tooling` is a devDependency: the bundler inlines whatever
  // the CLI imports from it, and the published package declares no dependency.
  noExternal: ['@gears-frontx/ai-tooling'],
  onSuccess: async () => {
    copyAiContent();
  },
});
