// @cpt-flow:cpt-frontx-flow-ai-content-packaging-session-availability:p1
// @cpt-state:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1
// @cpt-dod:cpt-frontx-dod-ai-content-packaging-install-and-activate:p1
import { validateContentManifest } from './validate-content-manifest.js';
import type { ContentCapability, ContentManifest, ContentSessionResult } from './types.js';

// @cpt-begin:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1:inst-transition-packaged-to-installed
// @cpt-begin:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1:inst-transition-installed-to-active
// @cpt-begin:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1:inst-transition-active-to-installed
export const ContentLifecycleState = {
  PACKAGED: 'PACKAGED',
  INSTALLED: 'INSTALLED',
  SESSION_ACTIVE: 'SESSION_ACTIVE',
} as const;
// @cpt-end:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1:inst-transition-active-to-installed
// @cpt-end:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1:inst-transition-installed-to-active
// @cpt-end:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1:inst-transition-packaged-to-installed

/** The installed content root, relative to the project root. */
export const INSTALLED_CONTENT_ROOT = '.frontx/base';

/** Reads the manifest text from the installed content root; rejects when the root or the manifest is absent. */
export type ReadManifestFn = (contentRoot: string) => Promise<string>;
export type ResourceExistsFn = (resourcePath: string) => Promise<boolean>;

// @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-session-start
export async function loadContentSession(
  projectRoot: string,
  readManifest: ReadManifestFn,
  resourceExists: ResourceExistsFn,
): Promise<ContentSessionResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const capabilities: ContentCapability[] = [];
  const contentRoot = `${projectRoot}/${INSTALLED_CONTENT_ROOT}`;

  // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-read-manifest
  let rawManifest: string;
  try {
    rawManifest = await readManifest(contentRoot);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-manifest-invalid
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-manifest-invalid-error
    errors.push(`AI tooling content is not installed: no readable manifest in ${contentRoot}: ${msg}`);
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-manifest-invalid-error
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-return-invalid
    return { state: ContentLifecycleState.PACKAGED, capabilities, errors, warnings };
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-return-invalid
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-manifest-invalid
  }
  // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-read-manifest

  // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-invoke-validation
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawManifest);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    errors.push(`Content manifest is malformed: failed to parse content: ${msg}`);
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-manifest-invalid
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-return-invalid
    return { state: ContentLifecycleState.INSTALLED, capabilities, errors, warnings };
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-return-invalid
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-manifest-invalid
  }

  const validation = validateContentManifest(parsed);
  if (validation.status === 'FAIL') {
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-manifest-invalid
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-manifest-invalid-error
    for (const v of validation.violations) {
      errors.push(`Manifest validation error [${v.code}] at ${v.field}: ${v.message}`);
    }
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-manifest-invalid-error
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-return-invalid
    return { state: ContentLifecycleState.INSTALLED, capabilities, errors, warnings };
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-return-invalid
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-manifest-invalid
  }
  // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-invoke-validation

  const manifest = parsed as ContentManifest;
  const unavailable: string[] = [];

  // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-for-each-resource
  for (const resource of manifest.resources) {
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-resolve-resource-path
    const resourcePath = `${contentRoot}/${resource.path}`;
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-resolve-resource-path

    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-resource-missing
    const exists = await resourceExists(resourcePath);
    if (!exists) {
      // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-record-missing
      unavailable.push(resource.id);
      // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-record-missing
    } else {
      // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-resource-missing
      // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-else-resource-present
      // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-expose-resource
      capabilities.push({ id: resource.id, path: resourcePath, kind: resource.kind });
      // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-expose-resource
      // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-else-resource-present
    }
  }
  // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-for-each-resource

  // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-partial
  if (unavailable.length > 0) {
    // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-partial-warning
    warnings.push(`Content session started with partial capabilities. Unavailable resources: ${unavailable.join(', ')}`);
    // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-partial-warning
  }
  // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-if-partial

  // @cpt-begin:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1:inst-transition-installed-to-active
  // @cpt-begin:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-return-session-active
  return { state: ContentLifecycleState.SESSION_ACTIVE, capabilities, errors, warnings };
  // @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-return-session-active
  // @cpt-end:cpt-frontx-state-ai-content-packaging-content-lifecycle:p1:inst-transition-installed-to-active
}
// @cpt-end:cpt-frontx-flow-ai-content-packaging-session-availability:p1:inst-session-start
