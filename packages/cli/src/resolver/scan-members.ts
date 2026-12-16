// @cpt-algo:cpt-frontx-algo-template-sources-scan-members:p1
import { readBundleFiles } from '../bundle/envelope';
import { MANIFEST_FILENAME } from '../manifest/types';
import { buildFetchUrl } from './resolve';
import type { StructuredRef } from '../spec-parser/types';
import type { FetchFn } from './types';

// A directory below one of these is a dependency or repository-internal
// directory, never a template of the source.
const EXCLUDED_SEGMENTS = new Set(['node_modules', '.git']);

export type ScanResult = { ok: true; members: string[] } | { ok: false; message: string };

/**
 * Members of an acquired repository bundle: the subtree of every directory
 * that carries `frontx-template.json`, the repository root being `''`. Any
 * directory without the manifest is ignored without error.
 */
export function scanMembers(content: string): ScanResult {
  const files = readBundleFiles(content);
  if (files === undefined) {
    return { ok: false, message: 'The acquired content is not a multi-file bundle, so no members could be found.' };
  }
  const members: string[] = [];
  // @cpt-begin:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-each
  for (const filePath of Object.keys(files)) {
    const segments = filePath.split('/');
    const file = segments.pop();
    // @cpt-begin:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-member
    if (file === MANIFEST_FILENAME && !segments.some((s) => EXCLUDED_SEGMENTS.has(s))) {
      members.push(segments.join('/'));
    }
    // @cpt-end:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-member
    // @cpt-begin:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-ignore
    // Every other directory is ignored: it contributes no member and no error.
    // @cpt-end:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-ignore
  }
  // @cpt-end:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-each
  // @cpt-begin:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-return
  return { ok: true, members: members.sort() };
  // @cpt-end:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-return
}

/** Fetches the source's repository at its (commit) ref through the shared fetch seam and scans it. */
export async function fetchAndScanMembers(source: StructuredRef, fetchFn: FetchFn): Promise<ScanResult> {
  let content: string;
  // @cpt-begin:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-fetch
  try {
    content = await fetchFn(buildFetchUrl(source));
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'unreachable';
    return { ok: false, message: `Failed to fetch ${source.host}:${source.owner}/${source.repo}@${source.ref}: ${detail}` };
  }
  // @cpt-end:cpt-frontx-algo-template-sources-scan-members:p1:inst-scan-fetch
  return scanMembers(content);
}
