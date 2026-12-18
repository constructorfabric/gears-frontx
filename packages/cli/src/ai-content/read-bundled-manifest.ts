import path from 'node:path';
import { CONTENT_MANIFEST_FILE } from '@gears-frontx/ai-tooling';
import type { ContentManifest } from '@gears-frontx/ai-tooling';

import type { AiContentFs, BundleFile, ManifestValidator } from './types';

export type ReadBundledManifestResult =
  | { ok: true; files: BundleFile[] }
  | { ok: false; violations: string[] };

/**
 * Reads the manifest of the bundled content, validates it and expands the
 * resource set to files, each with the bytes the package ships. The manifest
 * file itself is the last entry: it is installed with the content.
 */
// @cpt-algo:cpt-frontx-algo-ai-content-install-read-manifest:p1
export async function readBundledManifest(
  bundledDir: string,
  fs: AiContentFs,
  validate: ManifestValidator,
): Promise<ReadBundledManifestResult> {
  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-read
  const manifestBytes = await fs.readBytes(path.join(bundledDir, CONTENT_MANIFEST_FILE));
  if (manifestBytes === undefined) {
    return { ok: false, violations: [`the bundled manifest ${CONTENT_MANIFEST_FILE} is missing from ${bundledDir}`] };
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder().decode(manifestBytes));
  } catch (error) {
    return {
      ok: false,
      violations: [`the bundled manifest is not valid JSON: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-read

  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-validate
  const validation = validate(manifest, bundledDir);
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-validate
  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-if-invalid
  if (validation.status === 'FAIL') {
    // @cpt-begin:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-return-fail
    return { ok: false, violations: validation.violations.map((v) => `${v.field}: ${v.message}`) };
    // @cpt-end:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-return-fail
  }
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-if-invalid

  // @cpt-begin:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-return
  const files: BundleFile[] = [];
  for (const resource of (manifest as ContentManifest).resources) {
    const relativePaths = resource.path.endsWith('/')
      ? (await fs.listFiles(path.join(bundledDir, resource.path.slice(0, -1)))).map((rel) => `${resource.path}${rel}`)
      : [resource.path];
    for (const relativePath of relativePaths) {
      const bytes = await fs.readBytes(path.join(bundledDir, ...relativePath.split('/')));
      if (bytes === undefined) throw new Error(`the bundled resource ${relativePath} is missing from ${bundledDir}`);
      files.push({
        id: resource.id,
        path: relativePath,
        kind: resource.kind,
        entryPoint: resource.entryPoint,
        userEditable: resource.userEditable,
        bytes,
      });
    }
  }
  files.push({
    id: undefined,
    path: CONTENT_MANIFEST_FILE,
    kind: undefined,
    entryPoint: false,
    userEditable: false,
    bytes: manifestBytes,
  });
  return { ok: true, files };
  // @cpt-end:cpt-frontx-algo-ai-content-install-read-manifest:p1:inst-rm-return
}
