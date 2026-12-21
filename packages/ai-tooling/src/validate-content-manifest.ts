// @cpt-algo:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1
// @cpt-dod:cpt-frontx-dod-ai-content-packaging-declared-resource-surface:p1
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CONTENT_KINDS, CONTENT_MANIFEST_FILE } from './types.js';
import type { ContentManifest, ContentResource, ResourceBodyReader, ValidationResult, ValidationViolation } from './types.js';

// The manifest is the FrontX-owned `frontx-content.json`; this file is the
// authoritative implementation of every rule that governs it: the schema, the
// declared-set checks, the AIT-4 entry-point restriction with applicability
// metadata, and the solution-content scans
// (cpt-frontx-ai-tooling-adr-solution-ai-content-placement).

// Concrete UI-framework names. Split out of SOLUTION_TERMS below because they
// behave differently from the generic concept words they sit among: a
// framework name is never legitimate in base content, in a manifest id or in a
// resource body, whereas "template" and "solution" are abstract vocabulary the
// base uses constantly. Both scans in this file therefore include this list;
// only the id scan adds the generic words.
//
// LIVE CONSTRAINT ON CONTENT PROSE: the match is case-insensitive and
// word-boundary only, so it catches the ordinary English verb as readily as the
// framework — "the agent must react to the refusal" fails the body scan, and so
// does "a vue of the inventory" or any sentence reaching for those words. Any
// resource body added to this content has to route around them (use "respond
// to", "view"). That is deliberate: a scan loose enough to tell the framework
// from the verb would have to parse English, and the cost of the false positive
// is one reworded sentence caught loudly in CI, where the cost of a false
// negative is a framework name shipped in the solution-agnostic base.
const FRAMEWORK_NAMES = ['react', 'vue', 'angular', 'svelte'];

// Generic solution/template concept words that must not appear in a resource
// `id` (cpt-frontx-ai-tooling-adr-solution-ai-content-placement), composed with
// the framework names above.
//
// Deliberately EXCLUDES "studio": the bare word cannot distinguish a FrontX
// solution from the toolchain this repository is developed with, and no FrontX
// solution or template is called "studio". Add it only as a concrete, prefixed
// name (e.g. `frontx-studio`) in this list, never as a bare word.
const SOLUTION_TERMS = [...FRAMEWORK_NAMES, 'template', 'solution', 'screenset'];

// A concrete template package name that must never appear in shipped
// resource BODIES (cpt-frontx-ai-tooling-adr-solution-ai-content-placement).
// This repository is deliberately unaware of what templates exist in the
// templates repository (cpt-frontx-cli-adr-template-acquisition-and-location), so
// this cannot be a maintained list of known names — the check has to
// recognize the SHAPE of a template package identity instead. Every template
// package name follows the same shape: the word "template" hyphen-joined to
// a flavor word, optionally prefixed with "frontx-"; this pattern catches
// that shape structurally, including names never seen here.
//
// Deliberately narrower than the bare "template" word in SOLUTION_TERMS
// above: `template-<word>` requires the hyphenated compound, so legitimate
// abstract prose ("this is template territory") does not trip it, while an
// actual package identity always does.
//
// Two more carve-outs, each load-bearing against this base content's OWN shipped
// prose:
// - A leading `<` excludes a PLACEHOLDER token like `.frontx/ai/<template-identity>/`:
//   angle brackets mark a variable standing in for a real identity, never a
//   literal one, so nothing here is a name to forbid.
// - The flavor word "specific" excludes the adjective compound
//   "template-specific" (as in "template-specific content"), the same
//   deliberate carve-out SOLUTION_TERMS above documents for "studio": a
//   generic English word the base uses constantly, not a product identity.
const TEMPLATE_PACKAGE_NAME_PATTERN = /(?<![a-z0-9-])(?<!<)(?:frontx-)?template-(?!specific\b)[a-z][a-z0-9-]*/i;

// What a shipped resource BODY is scanned against: the structural template
// package pattern above plus the framework names. The DoD this enforces
// excludes "any concrete template, solution, or framework" from base
// content (cpt-frontx-dod-ai-project-scaffolding-declared-skill-surface), and
// the template pattern alone left the framework half unenforced over bodies.
//
// @internal - exported for this package's own self-validation suite, not part
// of the published surface; `src/index.ts` does not re-export it.
export const FORBIDDEN_BODY_PATTERNS: readonly RegExp[] = [
  TEMPLATE_PACKAGE_NAME_PATTERN,
  ...FRAMEWORK_NAMES.map((name) => new RegExp(`(?<![a-z0-9])${name}(?![a-z0-9])`, 'i')),
];

const ID_PATTERN = /^[a-z][a-z0-9_]*$/;

// The exact key sets the manifest and each resource entry may carry
// (cpt-frontx-algo-ai-content-packaging-manifest-validation, Manifest Schema).
const TOP_LEVEL_KEYS: readonly string[] = ['manifestVersion', 'resources'];
const ENTRY_KEYS: readonly string[] = ['id', 'path', 'kind', 'entryPoint', 'userEditable'];

// AIT-4 restricts public agent-facing entry points to skill|rule; the content
// declares no `agent`-kind resource.
const ENTRY_POINT_KINDS: readonly string[] = ['skill', 'rule'];

/** The two kinds of content root the declared-set checks are applied to. */
export type ContentRootKind = 'package' | 'installed';

/**
 * Entries that name version-control metadata and platform droppings. Never an
 * undeclared file, at any depth, against either kind of content root.
 *
 * @internal - exported for this package's own tests; `src/index.ts` does not re-export it.
 */
export const ENVIRONMENT_ENTRY_NAMES: readonly string[] = ['.git', '.DS_Store', 'Thumbs.db'];

export interface ValidateContentManifestOptions {
  /**
   * The content root the manifest describes. When given, the declared-set
   * checks that read the file system run: every declared path exists, and, for
   * a package content root, no file under the root is undeclared. Without it
   * only the manifest itself is checked.
   */
  contentRoot?: string;
  /**
   * The kind of `contentRoot`. A `package` root is the content as built and
   * published and must hold exactly the declared set; an `installed` root is a
   * copy outside this repository and may hold files the manifest does not
   * declare. Defaults to `package`.
   */
  contentRootKind?: ContentRootKind;
  /**
   * Reads declared resource documents. When given, entry points are checked for
   * applicability metadata and every declared body is scanned for solution content.
   */
  bodyReader?: ResourceBodyReader;
}

/** One UNKNOWN_KEY violation per key of `object` that `allowed` does not list, in the order the keys appear. */
function recordUnknownKeys(object: Record<string, unknown>, allowed: readonly string[], name: string, field: (key: string) => string, violations: ValidationViolation[]): void {
  for (const key of Object.keys(object)) {
    if (allowed.includes(key)) continue;
    violations.push({ field: field(key), code: 'UNKNOWN_KEY', message: `${name} carries the key "${key}", which the schema does not declare` });
  }
}

function checkTopLevelKeys(manifest: unknown, violations: ValidationViolation[]): void {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) return;
  recordUnknownKeys(manifest as Record<string, unknown>, TOP_LEVEL_KEYS, 'the manifest', (key) => key, violations);
}

// @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-required-fields
function checkRequiredFields(manifest: unknown, violations: ValidationViolation[]): manifest is ContentManifest {
  if (typeof manifest !== 'object' || manifest === null || Array.isArray(manifest)) {
    violations.push({ field: 'manifestVersion', code: 'MISSING_REQUIRED_FIELD', message: 'the manifest must be a JSON object with manifestVersion and resources' });
    return false;
  }
  const m = manifest as Record<string, unknown>;
  let complete = true;
  if (typeof m.manifestVersion !== 'string' || !m.manifestVersion.trim()) {
    violations.push({ field: 'manifestVersion', code: 'MISSING_REQUIRED_FIELD', message: 'manifestVersion is required and must be a non-empty string' });
    complete = false;
  }
  if (!('resources' in m)) {
    violations.push({ field: 'resources', code: 'MISSING_REQUIRED_FIELD', message: 'resources array is required' });
    complete = false;
  }
  return complete;
}
// @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-required-fields

// @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-resources-array
function checkResourcesArray(resources: unknown, violations: ValidationViolation[]): resources is unknown[] {
  if (!Array.isArray(resources)) {
    violations.push({ field: 'resources', code: 'MISSING_REQUIRED_FIELD', message: 'resources must be an array' });
    return false;
  }
  if (resources.length === 0) {
    violations.push({ field: 'resources', code: 'EMPTY_RESOURCES', message: 'resources must be a non-empty array' });
  }
  return true;
}
// @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-resources-array

// @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-for-each-entry
function checkEntry(entry: unknown, prefix: string, violations: ValidationViolation[]): void {
  if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
    violations.push({ field: prefix, code: 'INVALID_ENTRY', message: 'resource entry must be an object' });
    return;
  }
  const e = entry as Record<string, unknown>;

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-entry-required
  for (const required of ['id', 'path', 'kind']) {
    if (!e[required] || typeof e[required] !== 'string') {
      violations.push({ field: `${prefix}.${required}`, code: 'MISSING_REQUIRED_FIELD', message: `${required} is required and must be a non-empty string` });
    }
  }
  for (const flag of ['entryPoint', 'userEditable']) {
    if (typeof e[flag] !== 'boolean') {
      violations.push({ field: `${prefix}.${flag}`, code: 'MISSING_REQUIRED_FIELD', message: `${flag} is required and must be a boolean` });
    }
  }
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-entry-required

  const id = typeof e.id === 'string' ? e.id : '';

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-entry-no-unknown-keys
  checkEntryKeys(e, prefix, violations);
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-entry-no-unknown-keys

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-id-pattern
  if (id && !ID_PATTERN.test(id)) {
    violations.push({ field: `${prefix}.id`, code: 'INVALID_ID_PATTERN', message: `id "${id}" must match ^[a-z][a-z0-9_]*$` });
  }
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-id-pattern

  checkContainedPath(e, prefix, violations);
  checkEntryPointKind(e, id, prefix, violations);
}
// @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-for-each-entry

/** Names a resource by its index and, when its id is valid, by that id. */
function resourceName(e: Record<string, unknown>, prefix: string): string {
  return typeof e.id === 'string' && ID_PATTERN.test(e.id) ? `${prefix} (resource "${e.id}")` : prefix;
}

function checkEntryKeys(e: Record<string, unknown>, prefix: string, violations: ValidationViolation[]): void {
  recordUnknownKeys(e, ENTRY_KEYS, resourceName(e, prefix), (key) => `${prefix}.${key}`, violations);
}

/** Whether a manifest `path` stays within the content root under either separator convention. */
// @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-contained-paths
function isContained(value: string): boolean {
  // Normalize Windows separators before splitting so `..\..` is caught too.
  const parts = value.replace(/\\/g, '/').split('/');
  const absolute = value.startsWith('/') || value.startsWith('\\') || /^[a-zA-Z]:/.test(value);
  return !absolute && !parts.includes('..');
}
// @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-contained-paths

function checkContainedPath(e: Record<string, unknown>, prefix: string, violations: ValidationViolation[]): void {
  const value = e.path;
  if (typeof value !== 'string' || !value) return;
  const contained = isContained(value);
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-path-escapes
  if (!contained) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-record-path-escape
    violations.push({
      field: `${prefix}.path`,
      code: 'PATH_ESCAPES_CONTENT_ROOT',
      message: `path "${value}" must be a relative path contained within the content root (no leading separator, no drive letter and no ".." segments)`,
    });
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-record-path-escape
  }
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-path-escapes
}

function checkEntryPointKind(e: Record<string, unknown>, id: string, prefix: string, violations: ValidationViolation[]): void {
  const kind = typeof e.kind === 'string' ? e.kind : '';
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-check-public-kind-restricted
  const restricted = e.entryPoint === true && !ENTRY_POINT_KINDS.includes(kind);
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-check-public-kind-restricted
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-if-public-kind-restricted-fail
  if (restricted) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-record-public-kind-violation
    violations.push({
      field: `${prefix}.entryPoint`,
      code: 'ENTRY_POINT_KIND_RESTRICTED',
      message: `resource "${id || prefix}" is an entry point with kind "${kind}", which AIT-4 restricts to skill or rule`,
    });
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-record-public-kind-violation
  }
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-if-public-kind-restricted-fail
}

// @cpt-algo:cpt-frontx-algo-ai-content-packaging-declared-set:p1
function checkDeclaredSetEntry(
  e: Record<string, unknown>,
  prefix: string,
  seenIds: Set<string>,
  contentRoot: string | undefined,
  violations: ValidationViolation[],
): void {
  const id = typeof e.id === 'string' ? e.id : '';

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-check-id-unique
  const duplicate = id !== '' && seenIds.has(id);
  seenIds.add(id);
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-check-id-unique
  if (duplicate) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-record-id-duplicate
    violations.push({ field: `${prefix}.id`, code: 'DUPLICATE_ID', message: `resource id "${id}" is declared more than once` });
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-record-id-duplicate
  }

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-check-kind-enum
  const unknownKind = typeof e.kind === 'string' && e.kind !== '' && !(CONTENT_KINDS as readonly string[]).includes(e.kind);
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-check-kind-enum
  if (unknownKind) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-record-kind-violation
    violations.push({ field: `${prefix}.kind`, code: 'UNKNOWN_KIND', message: `resource "${id}" declares an unknown kind "${String(e.kind)}" (one of ${CONTENT_KINDS.join(', ')})` });
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-record-kind-violation
  }

  // A path that escapes the root is already reported; never probe outside it.
  if (contentRoot === undefined || typeof e.path !== 'string' || !e.path || !isContained(e.path)) return;
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-check-path-exists
  const present = existsSync(join(contentRoot, e.path));
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-check-path-exists
  if (!present) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-record-path-missing
    violations.push({ field: `${prefix}.path`, code: 'PATH_MISSING', message: `resource "${id}" declares a path that does not exist: "${e.path}"` });
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-record-path-missing
  }
}

function listFilesRecursive(root: string, relative = ''): string[] {
  const files: string[] = [];
  for (const dirent of readdirSync(join(root, relative), { withFileTypes: true })) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-ignore-environment-entries
    if (ENVIRONMENT_ENTRY_NAMES.includes(dirent.name)) continue;
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-ignore-environment-entries
    const child = relative ? `${relative}/${dirent.name}` : dirent.name;
    if (dirent.isDirectory()) files.push(...listFilesRecursive(root, child));
    else files.push(child);
  }
  return files;
}

function finishDeclaredSet(
  resources: unknown[],
  contentRoot: string | undefined,
  kind: ContentRootKind,
  violations: ValidationViolation[],
): ValidationViolation[] {
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-installed-skip-undeclared
  const checkExactSet = kind === 'package';
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-installed-skip-undeclared
  if (checkExactSet && contentRoot !== undefined && existsSync(contentRoot)) {
    const declaredPaths = resources.flatMap((r) => {
      const p = typeof r === 'object' && r !== null ? (r as Record<string, unknown>).path : undefined;
      return typeof p === 'string' && p ? [p.replace(/\\/g, '/')] : [];
    });
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-check-exactly-declared
    const undeclared = listFilesRecursive(contentRoot).filter(
      (file) => file !== CONTENT_MANIFEST_FILE && !declaredPaths.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p)),
    );
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-check-exactly-declared
    for (const file of undeclared) {
      // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-record-undeclared-file
      violations.push({
        field: 'resources',
        code: 'UNDECLARED_FILE',
        message: `the file "${file}" is shipped without being declared by any resource; nothing agent-facing ships undeclared`,
      });
      // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-record-undeclared-file
    }
  }
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-return
  return violations;
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-declared-set:p1:inst-ds-return
}

// Frontmatter is the applicability-metadata channel AIT-4 mandates: an agent
// host reads an entry point's OWN document to learn when the capability
// applies, without needing to cross-reference the manifest. Only the
// `description` field is load-bearing here (see FEATURE DoD clause b); the
// resource may carry other frontmatter keys freely.
function extractFrontmatterDescription(body: string): string {
  const frontmatter = body.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!frontmatter) return '';
  const descriptionLine = frontmatter[1].match(/^description:\s*(.*)$/m);
  if (!descriptionLine) return '';
  return descriptionLine[1].trim().replace(/^["']|["']$/g, '');
}

function checkApplicabilityMetadata(
  entry: unknown,
  prefix: string,
  bodyReader: ResourceBodyReader | undefined,
  violations: ValidationViolation[],
): void {
  if (typeof entry !== 'object' || entry === null) return;
  const e = entry as ContentResource;
  // Reading the document requires filesystem access via bodyReader; when none
  // is supplied (pure manifest-shape validation), this check is skipped —
  // mirroring checkResourceBodyContent's own bodyReader guard below.
  if (e.entryPoint !== true || !bodyReader) return;

  let bodies: string[];
  try {
    bodies = bodyReader.read(e);
  } catch {
    // Unreadable bodies are already reported as RESOURCE_BODY_UNREADABLE by
    // checkResourceBodyContent; do not double-report here.
    return;
  }

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-check-applicability-metadata
  const description = extractFrontmatterDescription(bodies[0] ?? '');
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-check-applicability-metadata
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-if-applicability-metadata-fail
  if (!description) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-record-applicability-violation
    violations.push({
      field: `${prefix}.path`,
      code: 'MISSING_APPLICABILITY_METADATA',
      message: `entry point "${e.id}" is missing non-empty applicability metadata (frontmatter description) in its document at "${e.path}"`,
    });
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-record-applicability-violation
  }
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p2:inst-if-applicability-metadata-fail
}

// @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-scan-solution-content
/**
 * The solution or template concept word a resource `id` carries, as a whole
 * word and case-insensitively, or `undefined` when it carries none.
 *
 * @internal - exported for this package's own validation modules, not part of
 * the published surface; `src/index.ts` does not re-export it.
 * @param text - a resource id
 */
export function findSolutionTerm(text: string): string | undefined {
  return SOLUTION_TERMS.find((term) => new RegExp(`(?<![a-z])${term}(?![a-z])`, 'i').test(text));
}

function checkSolutionContent(entry: unknown, prefix: string, violations: ValidationViolation[]): void {
  if (typeof entry !== 'object' || entry === null) return;
  const id = typeof (entry as Record<string, unknown>).id === 'string' ? ((entry as Record<string, unknown>).id as string) : '';
  const found = findSolutionTerm(id.toLowerCase());
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-solution-content
  if (found) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-record-solution-violation
    violations.push({
      field: `${prefix}.id`,
      code: 'SOLUTION_SPECIFIC_CONTENT',
      message: `resource id "${id}" appears to contain solution-specific content ("${found}"), which is prohibited by cpt-frontx-ai-tooling-adr-solution-ai-content-placement`,
    });
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-record-solution-violation
  }
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-solution-content
}

/**
 * The name a shipped resource body carries that base content may not name,
 * or `undefined` when it carries none. The single authority for both the list
 * and the word-boundary rule that matches it.
 *
 * @internal - exported for this package's own self-validation suite, not part
 * of the published surface; `src/index.ts` does not re-export it.
 * @param text - a shipped resource body, or any excerpt of one
 */
export function findForbiddenSolutionName(text: string): string | undefined {
  for (const pattern of FORBIDDEN_BODY_PATTERNS) {
    const match = text.match(pattern);
    if (match) return match[0];
  }
  return undefined;
}

function checkResourceBodyContent(
  entry: unknown,
  prefix: string,
  bodyReader: ResourceBodyReader | undefined,
  violations: ValidationViolation[],
): void {
  if (!bodyReader) return;
  if (typeof entry !== 'object' || entry === null) return;
  const e = entry as ContentResource;

  let bodies: string[];
  try {
    bodies = bodyReader.read(e);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    violations.push({
      field: `${prefix}.path`,
      code: 'RESOURCE_BODY_UNREADABLE',
      message: `unable to read shipped resource body for "${e.id ?? e.path}": ${msg}`,
    });
    return;
  }

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-solution-content
  for (const body of bodies) {
    const found = findForbiddenSolutionName(body);
    if (found) {
      // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-record-solution-violation
      violations.push({
        field: `${prefix}.path`,
        code: 'SOLUTION_SPECIFIC_CONTENT',
        message: `shipped body of resource "${e.id}" names a specific template, solution, or framework ("${found}"), which is prohibited by cpt-frontx-ai-tooling-adr-solution-ai-content-placement`,
      });
      // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-record-solution-violation
      break;
    }
  }
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-solution-content
}
// @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-scan-solution-content

/**
 * Validates a parsed content manifest and reports every violation found.
 * Rejects a malformed manifest; nothing is coerced.
 *
 * @param manifest - the parsed `frontx-content.json`
 * @param options - the content root and its kind (file-system declared-set checks) and the body reader (applicability metadata and body scan)
 */
export function validateContentManifest(manifest: unknown, options: ValidateContentManifestOptions = {}): ValidationResult {
  const violations: ValidationViolation[] = [];
  const { contentRoot, bodyReader, contentRootKind = 'package' } = options;

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-top-level-keys
  checkTopLevelKeys(manifest, violations);
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-top-level-keys
  if (!checkRequiredFields(manifest, violations)) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-violations
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-return-fail
    return { status: 'FAIL', violations };
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-return-fail
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-violations
  }

  const resources: unknown = (manifest as ContentManifest).resources;
  if (!checkResourcesArray(resources, violations)) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-violations
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-return-fail
    return { status: 'FAIL', violations };
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-return-fail
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-violations
  }

  const seenIds = new Set<string>();
  for (let i = 0; i < resources.length; i++) {
    const prefix = `resources[${i}]`;
    const entry = resources[i];
    checkEntry(entry, prefix, violations);
    if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
      checkDeclaredSetEntry(entry as Record<string, unknown>, prefix, seenIds, contentRoot, violations);
    }
    checkSolutionContent(entry, prefix, violations);
    checkResourceBodyContent(entry, prefix, bodyReader, violations);
    checkApplicabilityMetadata(entry, prefix, bodyReader, violations);
  }
  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-resources-array
  finishDeclaredSet(resources, contentRoot, contentRootKind, violations);
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-check-resources-array

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-violations
  if (violations.length > 0) {
    // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-return-fail
    return { status: 'FAIL', violations };
    // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-return-fail
  }
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-if-violations

  // @cpt-begin:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-return-pass
  return { status: 'PASS', violations: [] };
  // @cpt-end:cpt-frontx-algo-ai-content-packaging-manifest-validation:p1:inst-return-pass
}
