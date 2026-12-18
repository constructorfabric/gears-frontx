// The AI tooling content travels inside the published package: the build copies
// the content manifest and every resource it declares into one directory of
// `dist` (see `tsup.config.ts`). This module is the single place that knows
// where that directory is.
import { fileURLToPath } from 'node:url';

export const BUNDLED_CONTENT_DIR_NAME = 'ai-content';

// Resolved against this module's own location, the way `versionOutcome` finds
// `package.json`: the module sits one directory below the package root both as
// source (`src/`) and as built (`dist/`), so `../dist/` is the package's dist
// directory in either case.
// `fileURLToPath` decodes the URL: `.pathname` would return an install path
// holding a space as `%20`, and a Windows path with a leading slash.
export function bundledContentDirFrom(moduleUrl: string | URL): string {
  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-read
  return fileURLToPath(new URL(`../dist/${BUNDLED_CONTENT_DIR_NAME}`, moduleUrl));
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-read
}

export function bundledContentDir(): string {
  return bundledContentDirFrom(import.meta.url);
}
