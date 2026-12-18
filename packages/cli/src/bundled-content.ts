// The AI tooling content travels inside the published package: the build copies
// the content manifest and every resource it declares into one directory of
// `dist` (see `tsup.config.ts`). This module is the single place that knows
// where that directory is.

export const BUNDLED_CONTENT_DIR_NAME = 'ai-content';

// Resolved against this module's own location, the way `versionOutcome` finds
// `package.json`: the module sits one directory below the package root both as
// source (`src/`) and as built (`dist/`), so `../dist/` is the package's dist
// directory in either case.
export function bundledContentDir(): string {
  return new URL(`../dist/${BUNDLED_CONTENT_DIR_NAME}`, import.meta.url).pathname;
}
