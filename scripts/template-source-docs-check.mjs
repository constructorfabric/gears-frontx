/**
 * Template source address guard for the root documents.
 *
 * `llms.txt`, `README.md` and `QUICK_START.md` carry the commands a person or
 * an agent runs before any project exists: `frontx install github:<owner>/<repo>//<template>@<ref>`.
 * Nothing else can correct those lines at that moment, so an address that has
 * drifted from the one the ecosystem ships breaks the first command.
 *
 * The address has one home: the `address` key of
 * `packages/studio-kit-frontx/sources/default-source.json`. This guard reads it
 * and fails when a `github:` source spec of the same owner in a guarded document
 * names another repository or another ref. The template subtree
 * (`//template-shell`) is the document's own and is not compared.
 *
 * The same documents show how to publish templates of one's own
 * (`github:acme/templates@v1.0.0`). A spec of another owner is such an example
 * and is left alone; the owner is what tells the two apart.
 *
 * Every failure mode is reported through the exit code with a message naming
 * the file: an unreadable document, a malformed address file, a spec with no
 * ref. Guarded documents that together hold no spec of the default source's
 * owner are a failure too, never a vacuous pass.
 *
 * CLI entry: `node scripts/template-source-docs-check.mjs` (exit 0 on success).
 * Core logic is exported for unit tests in
 * `scripts/template-source-docs-check.test.mjs`.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const DEFAULT_SOURCE_FILE = 'packages/studio-kit-frontx/sources/default-source.json';
export const GUARDED_DOCUMENTS = ['llms.txt', 'README.md', 'QUICK_START.md'];

/**
 * @typedef {{ repository: string, ref: string | undefined }} SourceAddress
 * @typedef {{ file: string, line: number, spec: string }} SpecSite
 * @typedef {SpecSite & { reason: string }} DriftedSpec
 */

// A source spec as it stands in running text: it ends at whitespace or at the
// punctuation that closes a code span, a link or a sentence around it.
const SPEC_IN_TEXT = /github:[^\s`'"<>()[\],;]+/g;

/**
 * Splits `github:<owner>/<repo>[//<subtree>][@<ref>]` into the repository and
 * the ref. Returns undefined when the text is not such a spec.
 *
 * @param {string} spec
 * @returns {SourceAddress | undefined}
 */
export function parseGithubSpec(spec) {
  const match = /^github:([^/\s@]+\/[^/\s@]+)(?:\/\/[^\s@]*)?(?:@(\S+))?$/.exec(spec);
  if (match === null) return undefined;
  return { repository: match[1], ref: match[2] };
}

/**
 * GitHub reads owner and repository names without regard to case, so they are
 * compared in lower case. A ref is compared as written.
 *
 * @param {string} repository - `<owner>/<repo>`
 */
const ownerOf = (repository) => repository.slice(0, repository.indexOf('/')).toLowerCase();

/**
 * The owner a spec in a document names, read loosely so that a spec too
 * malformed to parse is still recognised as the default owner's and reported.
 *
 * @param {string} spec
 * @returns {string | undefined}
 */
const ownerInSpec = (spec) => /^github:([^/\s@]+)\//.exec(spec)?.[1].toLowerCase();

/**
 * Reads the one address every guarded document must agree with.
 *
 * @param {string} repoRoot
 * @returns {{ repository: string, ref: string }}
 */
export function readDefaultSource(repoRoot) {
  const file = path.join(repoRoot, DEFAULT_SOURCE_FILE);
  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${DEFAULT_SOURCE_FILE}: cannot be read as JSON: ${message}`, { cause: error });
  }
  const address =
    parsed !== null && typeof parsed === 'object' && 'address' in parsed ? parsed.address : undefined;
  if (typeof address !== 'string') {
    throw new Error(`${DEFAULT_SOURCE_FILE}: the "address" key must hold a string`);
  }
  const source = parseGithubSpec(address);
  if (source === undefined || source.ref === undefined) {
    throw new Error(
      `${DEFAULT_SOURCE_FILE}: "${address}" is not a github:<owner>/<repo>@<ref> address, so the documents cannot be compared with it`,
    );
  }
  return { repository: source.repository, ref: source.ref };
}

/**
 * Every `github:` source spec in one document, with the line it stands on.
 *
 * @param {string} file - the document's path as reported in messages
 * @param {string} text
 * @returns {SpecSite[]}
 */
export function findSpecs(file, text) {
  return text.split('\n').flatMap((lineText, index) =>
    [...lineText.matchAll(SPEC_IN_TEXT)].map((match) => ({
      file,
      line: index + 1,
      // A sentence or an emphasis may end right after a spec; its closing
      // punctuation is not part of it. Only characters a ref cannot end with
      // are dropped: `_` is kept, the CLI reads `@main_` as the ref `main_`.
      spec: match[0].replace(/[.:!?*]+$/, ''),
    })),
  );
}

/**
 * The specs of the default source's owner that do not name its repository and
 * ref. Specs of other owners are examples and are not returned.
 *
 * @param {SpecSite[]} sites
 * @param {{ repository: string, ref: string }} source
 * @returns {DriftedSpec[]}
 */
export function findDriftedSpecs(sites, source) {
  /** @type {DriftedSpec[]} */
  const drifted = [];
  for (const site of sites) {
    if (ownerInSpec(site.spec) !== ownerOf(source.repository)) continue;
    const parsed = parseGithubSpec(site.spec);
    if (parsed === undefined) {
      drifted.push({ ...site, reason: 'is not a github:<owner>/<repo>[//<template>]@<ref> spec' });
    } else if (parsed.repository.toLowerCase() !== source.repository.toLowerCase()) {
      drifted.push({ ...site, reason: `names the repository "${parsed.repository}", not "${source.repository}"` });
    } else if (parsed.ref === undefined) {
      drifted.push({ ...site, reason: `has no ref; the default source is at "@${source.ref}"` });
    } else if (parsed.ref !== source.ref) {
      drifted.push({ ...site, reason: `names the ref "${parsed.ref}", not "${source.ref}"` });
    }
  }
  return drifted;
}

/**
 * Runs the whole check against a repository root.
 *
 * @param {string} repoRoot
 * @returns {{ source: { repository: string, ref: string }, sites: SpecSite[], drifted: DriftedSpec[] }}
 *   `sites` holds the compared specs only, those of the default source's owner
 */
export function checkTemplateSourceInDocuments(repoRoot) {
  const source = readDefaultSource(repoRoot);
  const owner = ownerOf(source.repository);
  const sites = GUARDED_DOCUMENTS.flatMap((file) => {
    let text;
    try {
      text = fs.readFileSync(path.join(repoRoot, file), 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`${file}: cannot be read: ${message}`, { cause: error });
    }
    return findSpecs(file, text).filter((site) => ownerInSpec(site.spec) === owner);
  });
  if (sites.length === 0) {
    throw new Error(
      `no github:${owner}/... source spec found in ${GUARDED_DOCUMENTS.join(', ')}: the start commands moved, and this guard no longer reads them`,
    );
  }
  return { source, sites, drifted: findDriftedSpecs(sites, source) };
}

/**
 * @param {{ repoRoot: string, stdout: (line: string) => void, stderr: (line: string) => void }} io
 * @returns {number} the process exit code
 */
export function runCli({ repoRoot, stdout, stderr }) {
  let result;
  try {
    result = checkTemplateSourceInDocuments(repoRoot);
  } catch (error) {
    stderr(`[template-source-docs-check] ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  const { source, sites, drifted } = result;
  if (drifted.length > 0) {
    stderr(
      `[template-source-docs-check] ${drifted.length} source spec(s) differ from ${DEFAULT_SOURCE_FILE} (github:${source.repository}@${source.ref}):`,
    );
    for (const site of drifted) stderr(`  ${site.file}:${site.line}: ${site.spec} ${site.reason}`);
    return 1;
  }
  stdout(
    `[template-source-docs-check] ${sites.length} source spec(s) in ${GUARDED_DOCUMENTS.join(', ')} match github:${source.repository}@${source.ref}.`,
  );
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  process.exitCode = runCli({
    repoRoot: process.cwd(),
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  });
}
