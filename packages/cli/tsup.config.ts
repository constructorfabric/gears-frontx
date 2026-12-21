import { createRequire } from 'node:module';
import path from 'node:path';
import { validateContentManifest } from '@gears-frontx/ai-tooling';
import { defineConfig } from 'tsup';
import { BUNDLED_CONTENT_DIR_NAME } from './src/bundled-content';
import { bundleAiContent, createNodeBuildFs } from './src/packaging/bundle-ai-content';

const MANIFEST_SPECIFIER = '@gears-frontx/ai-tooling/frontx-content.json';

// Copies the AI tooling content manifest and exactly the resources it declares
// into `dist/<BUNDLED_CONTENT_DIR_NAME>`, preserving the content package layout
// (`src/packaging/bundle-ai-content.ts` holds the logic). A missing declared path,
// or a copy that fails validation as a package content root, fails the build.
function copyAiContent(): void {
  const contentRoot = path.dirname(createRequire(import.meta.url).resolve(MANIFEST_SPECIFIER));
  const result = bundleAiContent({
    contentRoot,
    targetDir: path.join('dist', BUNDLED_CONTENT_DIR_NAME),
    fs: createNodeBuildFs(),
    validate: validateContentManifest,
  });
  if (!result.ok) throw new Error(result.message);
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
