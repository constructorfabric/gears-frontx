// @cpt-algo:cpt-frontx-algo-template-sources-resolve-ref:p1
import { formatTemplateAddress } from '../spec-parser/parse';
import type { StructuredRef } from '../spec-parser/types';
import type { FetchFn } from './types';

// A registry that resolves a ref (branch, tag or commit id) to the commit it
// names is asked through the same injected `FetchFn` seam the repository
// content is acquired through, with an address whose path carries `/commits/`.
// A fetch adapter recognizes that address with `isCommitUrl` and answers the
// bare commit id instead of a bundle.

// The path `buildCommitUrl` builds: `/repos/<owner>/<repo>/commits/<ref>` on
// the GitHub API host, `/<owner>/<repo>/commits/<ref>` on any other host. Each
// form is matched on its own host only, so the GitHub tarball address of a
// repository named `commits` (`/repos/<owner>/commits/tarball/<ref>`) is not
// taken for a commit lookup.
const GITHUB_API_HOST = 'api.github.com';
const GITHUB_COMMIT_PATH = /^\/repos\/[^/]+\/[^/]+\/commits\/[^/]/;
const HOST_COMMIT_PATH = /^\/[^/@]+\/[^/@]+\/commits\/[^/]/;

const COMMIT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/** The address that asks the registry for the commit a source's ref names. */
export function buildCommitUrl(ref: Pick<StructuredRef, 'host' | 'owner' | 'repo' | 'ref'>): string {
  if (ref.host === 'github') {
    return `https://api.github.com/repos/${ref.owner}/${ref.repo}/commits/${ref.ref}`;
  }
  return `https://${ref.host}/${ref.owner}/${ref.repo}/commits/${ref.ref}`;
}

/** Whether a fetch address is a commit-resolution address built by `buildCommitUrl`. */
export function isCommitUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const commitPath = parsed.hostname === GITHUB_API_HOST ? GITHUB_COMMIT_PATH : HOST_COMMIT_PATH;
  return commitPath.test(parsed.pathname);
}

export type ResolveCommitResult = { ok: true; commit: string } | { ok: false; message: string };

/** Resolves a source's ref to the full commit id it names. */
export async function resolveRefToCommit(
  source: Pick<StructuredRef, 'host' | 'owner' | 'repo' | 'ref'>,
  fetchFn: FetchFn,
): Promise<ResolveCommitResult> {
  const label = `${formatTemplateAddress({ ...source })}@${source.ref}`;
  let answer: string;
  // @cpt-begin:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-ask
  try {
    answer = (await fetchFn(buildCommitUrl(source))).trim();
  } catch (err) {
    // @cpt-begin:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-fail-check
    // @cpt-begin:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-fail
    const detail = err instanceof Error ? err.message : 'unreachable';
    return { ok: false, message: `Could not resolve ${label} to a commit: ${detail}` };
    // @cpt-end:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-fail
    // @cpt-end:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-fail-check
  }
  // @cpt-end:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-ask
  // @cpt-begin:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-fail-check
  if (!COMMIT_ID.test(answer)) {
    // @cpt-begin:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-fail
    return { ok: false, message: `Could not resolve ${label} to a commit: the registry named no commit.` };
    // @cpt-end:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-fail
  }
  // @cpt-end:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-fail-check
  // @cpt-begin:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-return
  return { ok: true, commit: answer };
  // @cpt-end:cpt-frontx-algo-template-sources-resolve-ref:p1:inst-rref-return
}
