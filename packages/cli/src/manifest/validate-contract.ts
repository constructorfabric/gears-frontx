// @cpt-algo:cpt-frontx-algo-template-manifest-validate-contract:p1
import { readBundleFiles } from '../bundle/envelope';
import { isSafeRelativePath, isWellFormedSubtreePath, pathsNest, pathWithinSubtree } from '../paths/relative-path';
import { ROOT_AGENTS_FILE } from '../ai-content/install-surface';
import { MANIFEST_FILENAME } from './types';
import type { ManifestViolation, ManifestValidationResult, TemplateManifest } from './types';

// Result type for manifest parsing + validation in one step.
export type ReadManifestResult =
  | { ok: true; manifest: TemplateManifest }
  | { ok: false; message: string };

// Which rules a manifest is read under. `current` is the whole contract, and
// applies wherever a template is validated, installed, applied or upgraded to.
// `published` is for a template a project already uses: the version an upgrade
// starts from, and an applied template whose record holds no boundary. That
// manifest cannot be corrected by publishing a new version, so the path-shape
// and same-manifest overlap rules do not refuse it. Every other rule holds.
export type ManifestRules = 'current' | 'published';

// The path rule under `published`: relative, and no `..` segment.
function staysInsideRepository(value: string): boolean {
  return value.trim() !== '' && !value.startsWith('/') && !value.split(/[\\/]/).includes('..');
}

// The resolver seam (`FetchFn`, `packages/cli/src/resolver/types.ts`) may
// hand back either a bare manifest string (legacy single-file content) or a
// multi-file bundle envelope — the same envelope `FsContentStore` (adapters
// layer) already materializes to real on-disk files
// (`cpt-frontx-dod-template-resolution-install-by-spec`). Every caller of
// `readManifestFromContent` (composition resolution, uniform-apply,
// materialize) reads `InventoryEntry.content` — the exact string the
// resolver/inventory stored — so this single read path unwraps the bundle
// envelope down to its manifest file BEFORE validating/parsing, keeping
// every downstream caller's contract ("content is the manifest") unchanged
// whether the underlying fetch was single-file or multi-file. The envelope
// shape itself is owned by `bundle/envelope.ts`, a core module: `manifest/`
// stays free of any dependency on the IO `adapters/` layer without carrying
// its own copy of the parse.
function unwrapBundleEnvelope(content: string): string {
  const files = readBundleFiles(content);
  if (files === undefined) return content;
  const manifestText = files[MANIFEST_FILENAME];
  return typeof manifestText === 'string' ? manifestText : content;
}

// Parse and validate manifest content in one step, returning the typed manifest.
// This is the single read path — the same authoritative shape consumed at
// install, apply, and assembly time (cpt-frontx-dod-template-manifest-single-description).
export function readManifestFromContent(content: string, rules: ManifestRules = 'current'): ReadManifestResult {
  const manifestText = unwrapBundleEnvelope(content);
  const validation = validateManifestContract(manifestText, rules);
  if (validation.status === 'REJECTED') {
    return {
      ok: false,
      message: validation.violations.map((v) => v.message).join('; '),
    };
  }
  return { ok: true, manifest: JSON.parse(manifestText) as TemplateManifest };
}

// Environment-owned names no template may declare as ownership ground, at the
// root or nested at any depth: version-control metadata and platform droppings.
//
// This is the SAME closed set the seed flow treats as carrying no content when
// it inspects a target directory (`NON_CONTENT_ENTRIES` in
// `commands/seed-repository.ts`, which imports this constant rather than
// restating it). The exemption and this prohibition are two halves of one rule:
// a template allowed to declare `.git/` could claim ground the seed guard has
// already waved through as empty, and materialization would then write into the
// developer's own repository metadata — reintroducing, through the exemption,
// exactly the loss the guard exists to prevent.
export const RESERVED_ENVIRONMENT_ENTRIES: readonly string[] = ['.git', '.DS_Store', 'Thumbs.db'];

// Whether a declared path names, or nests under, a reserved environment-owned
// entry. Checked per segment so `.git`, `.git/hooks/`, and `packages/.git` are
// all refused: a template claiming any of them claims the same ground.
function isReservedEnvironmentPath(pathValue: string): boolean {
  return pathValue
    .replace(/\\/g, '/')
    .split('/')
    .some((segment) => RESERVED_ENVIRONMENT_ENTRIES.includes(segment));
}

// Reserved CLI-owned `.frontx/` namespace: `.frontx/provenance.json` and any
// other `.frontx/` path are reserved and NOT template-declarable, EXCEPT a
// template's own `.frontx/ai/<template-identity>/` bundle subtree, which is
// declarable ownership ground for that template (`cpt-frontx-feature-template-manifest`, FEATURE §1.2).
function isReservedFrontxPath(pathValue: string, templateIdentity: string): boolean {
  const normalized = pathValue.replace(/\\/g, '/').replace(/\/+$/, '');
  if (!pathWithinSubtree(normalized, '.frontx')) return false;
  // An absent or non-string identity arrives here as the empty string, which
  // would make the exemption read `.frontx/ai` — the shared parent of every
  // template's bundle, not one template's ground. Such a manifest is already
  // rejected for its identity; the guard keeps it from also being handed the
  // whole bundle namespace on the way out.
  if (templateIdentity === '') return true;
  return !pathWithinSubtree(normalized, `.frontx/ai/${templateIdentity}`);
}

// Root rules files at the project root, reserved from template declaration.
// `AGENTS.md` carries the AI tooling's block (including the list of applied
// templates' bundles), written only by the AI content installer, whose name it
// is (`ROOT_AGENTS_FILE`). `CLAUDE.md` is Claude Code's root rules file, which
// belongs to the project: the installer never writes it, and Claude Code reads
// it in preference to `AGENTS.md`, so a template shipping one would silently
// replace the FrontX rules for Claude Code. A template's guidance for agents
// travels in its `.frontx/ai/<template-identity>/` bundle. Compared without
// regard to letter case: on a case-insensitive filesystem `agents.md` is the
// same file as `AGENTS.md`.
export const ROOT_RULES_FILE_NAMES: readonly string[] = [ROOT_AGENTS_FILE, 'CLAUDE.md'];

// Whether a declared path is a root rules file or contains one, by whole path
// segments (`pathWithinSubtree`): `AGENTS.md`, `AGENTS.md/` and `agents.md` all name it, while
// `docs/AGENTS.md` and `AGENTS.md.bak` do not. Both files sit at the project root,
// so a subtree contains one only by naming it.
function isRootRulesFilePath(pathValue: string): boolean {
  const normalized = pathValue.replace(/\\/g, '/').toLowerCase();
  return ROOT_RULES_FILE_NAMES.some((fileName) => pathWithinSubtree(fileName.toLowerCase(), normalized));
}

function rootRulesFileMessage(declaredPath: string): string {
  return (
    `"${declaredPath}" is or contains a root rules file (${ROOT_RULES_FILE_NAMES.join(', ')}): root rules files ` +
    'are not template-declarable, since AGENTS.md carries the AI tooling\'s rules block and CLAUDE.md belongs to the ' +
    'project; a template\'s guidance for agents travels in its .frontx/ai/<template-identity>/ bundle'
  );
}

// The first claim of the same manifest that a shared file nests with, named for
// the violation: its exclusive subtrees, then its earlier shared files. A
// malformed path is left to the violation it already has.
function firstOverlappingClaim(
  path: string,
  exclusiveSubtrees: unknown[],
  earlierSharedFiles: ReadonlyMap<string, number>,
): string | undefined {
  if (!isSafeRelativePath(path)) return undefined;
  const subtreeIndex = exclusiveSubtrees.findIndex(
    (subtree) => typeof subtree === 'string' && isWellFormedSubtreePath(subtree) && pathsNest(subtree, path),
  );
  if (subtreeIndex !== -1) return `exclusive subtree "${String(exclusiveSubtrees[subtreeIndex])}" (exclusiveSubtrees[${subtreeIndex}])`;
  for (const [earlier, index] of earlierSharedFiles) {
    if (isSafeRelativePath(earlier) && pathsNest(earlier, path)) return `shared file "${earlier}" (sharedFiles[${index}])`;
  }
  return undefined;
}

// @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-read-manifest
// The raw manifest string is passed in by the caller (command layer reads the file).
// This function is pure: no filesystem access, fully testable.
export function validateManifestContract(raw: string, rules: ManifestRules = 'current'): ManifestValidationResult {
// @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-read-manifest
  const violations: ManifestViolation[] = [];
  const isCurrent = rules === 'current';
  const isAcceptedSubtree = isCurrent ? isWellFormedSubtreePath : staysInsideRepository;

  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-parse-manifest
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-parse-error
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-parse-violation
    violations.push({ field: 'manifest', message: 'manifest is unparseable: invalid JSON' });
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-parse-violation
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-return-parse-rejected
    return { status: 'REJECTED', violations };
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-return-parse-rejected
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-parse-error
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-parse-manifest

  // Guard: must be a plain object after parsing
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    violations.push({ field: 'manifest', message: 'manifest must be a JSON object' });
    return { status: 'REJECTED', violations };
  }

  const obj = parsed as Record<string, unknown>;

  // The template's own identity, used to recognize its own declarable
  // `.frontx/ai/<template-identity>/` bundle subtree against the reserved
  // `.frontx/` namespace below. Read ahead of the identity check itself so
  // the reserved-namespace checks have a value even when identity is later
  // flagged as missing/malformed.
  const rawName = obj['name'];
  const templateIdentity = typeof rawName === 'string' ? rawName : '';

  // ── Category 1: identity ──────────────────────────────────────────────────
  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-identity
  const name = obj['name'];
  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-identity-missing
  if (typeof name !== 'string' || name.trim() === '') {
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-identity-violation
    violations.push({ field: 'name', message: 'identity field "name" is required and must be a non-empty string' });
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-identity-violation
  } else if (!isSafeRelativePath(name)) {
    // The identity addresses the template's installed content path and its own
    // `.frontx/ai/<identity>/` bundle subtree, so pre-publish validation refuses
    // a value install would refuse. Without this the two gates disagree and a
    // template can pass validation yet never be installable.
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-identity-violation
    violations.push({
      field: 'name',
      message:
        'identity field "name" must be usable as a repository-relative path: no leading "/", ' +
        'no backslash, no ":" or control character, and no empty, "." or ".." segment',
    });
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-identity-violation
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-identity-missing
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-identity

  // ── Category 2: version (versioned shape) ─────────────────────────────────
  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-version
  const version = obj['version'];
  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-version-missing
  if (typeof version !== 'string' || version.trim() === '') {
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-version-violation
    violations.push({ field: 'version', message: 'version field is required and must conform to the versioned shape (a non-empty string)' });
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-version-violation
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-version-missing
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-version

  // ── Category 3: ownership boundaries ──────────────────────────────────────
  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-boundaries
  const boundaries = obj['ownershipBoundaries'];
  const boundariesIsObject =
    typeof boundaries === 'object' && boundaries !== null && !Array.isArray(boundaries);
  if (!boundariesIsObject) {
    violations.push({
      field: 'ownershipBoundaries',
      message: 'ownership-boundaries category is required (an object declaring exclusiveSubtrees and sharedFiles)',
    });
  }
  const boundariesObj = boundariesIsObject ? (boundaries as Record<string, unknown>) : {};
  const exclusiveSubtrees = Array.isArray(boundariesObj['exclusiveSubtrees'])
    ? (boundariesObj['exclusiveSubtrees'] as unknown[])
    : [];
  const sharedFiles = Array.isArray(boundariesObj['sharedFiles'])
    ? (boundariesObj['sharedFiles'] as unknown[])
    : [];
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-boundaries

  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-for-each-subtree
  for (let i = 0; i < exclusiveSubtrees.length; i++) {
    const subtree = exclusiveSubtrees[i];
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-subtree-invalid
    if (typeof subtree !== 'string' || !isAcceptedSubtree(subtree)) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-subtree-violation
      violations.push({
        field: `ownershipBoundaries.exclusiveSubtrees[${i}]`,
        message:
          'exclusive subtree must be a well-formed repository-relative path: no leading "/", no backslash, ' +
          'no ":" or control character, no surrounding whitespace, no empty, "." or ".." segment, ' +
          'and at most one trailing "/"',
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-subtree-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-subtree-invalid
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-subtree-reserved
    if (
      typeof subtree === 'string' &&
      (isReservedFrontxPath(subtree, templateIdentity) || isReservedEnvironmentPath(subtree))
    ) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-subtree-reserved-violation
      violations.push({
        field: `ownershipBoundaries.exclusiveSubtrees[${i}]`,
        message:
          'a reserved namespace is not template-declarable: under .frontx/ only .frontx/ai/<template-identity>/ may be claimed, ' +
          `and the environment-owned names (${RESERVED_ENVIRONMENT_ENTRIES.join(', ')}) may not be claimed at any depth`,
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-subtree-reserved-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-subtree-reserved
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-subtree-root-rules-file
    if (typeof subtree === 'string' && isRootRulesFilePath(subtree)) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-subtree-root-rules-file-violation
      violations.push({
        field: `ownershipBoundaries.exclusiveSubtrees[${i}]`,
        message: rootRulesFileMessage(subtree),
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-subtree-root-rules-file-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-subtree-root-rules-file
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-for-each-subtree

  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-subtree-self-overlap
  // One manifest claiming the same ground twice - `src/` and `src/config/`, or
  // `src` and `src/` - states nothing the outer claim does not, and the conflict
  // check never sees it because it compares the claims of two templates only.
  // Refused here, at authoring time, so every claim a template publishes names
  // ground no other claim of its own already covers.
  for (let j = 0; isCurrent && j < exclusiveSubtrees.length; j++) {
    const later = exclusiveSubtrees[j];
    if (typeof later !== 'string' || !isWellFormedSubtreePath(later)) continue;
    for (let i = 0; i < j; i++) {
      const earlier = exclusiveSubtrees[i];
      if (typeof earlier !== 'string' || !isWellFormedSubtreePath(earlier) || !pathsNest(earlier, later)) continue;
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-subtree-self-overlap-violation
      violations.push({
        field: `ownershipBoundaries.exclusiveSubtrees[${j}]`,
        message:
          `exclusive subtree "${later}" overlaps "${earlier}" (exclusiveSubtrees[${i}]) in the same manifest: ` +
          'declare each piece of ground once, by its outermost subtree',
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-subtree-self-overlap-violation
      // One violation per entry: reporting every pair would grow quadratically
      // with repeated entries.
      break;
    }
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-subtree-self-overlap

  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-for-each-shared-file
  const firstIndexByPath = new Map<string, number>();
  for (let i = 0; i < sharedFiles.length; i++) {
    const entry = sharedFiles[i];
    const entryObj =
      typeof entry === 'object' && entry !== null && !Array.isArray(entry)
        ? (entry as Record<string, unknown>)
        : null;
    const path = entryObj?.['path'];
    const mergeStrategy = entryObj?.['mergeStrategy'];
    const ownedRegions = entryObj?.['ownedRegions'];
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-invalid
    if (
      entryObj === null ||
      typeof path !== 'string' || path.trim() === '' ||
      typeof mergeStrategy !== 'string' || mergeStrategy.trim() === ''
    ) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-violation
      violations.push({
        field: `ownershipBoundaries.sharedFiles[${i}]`,
        message: 'a shared-file entry must declare a path and a merge strategy',
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-invalid

    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-path-malformed
    // A shared file is one file, so its path is a safe relative path with no
    // directory slash at all. A looser spelling (`./package.json`,
    // `cfg//package.json`) addresses the same file under a second name, which
    // the conflict check compares by string and segment and would not match
    // against the claim it contests (issue #546).
    if (isCurrent && typeof path === 'string' && path.trim() !== '' && !isSafeRelativePath(path)) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-path-violation
      violations.push({
        field: `ownershipBoundaries.sharedFiles[${i}].path`,
        message:
          'a shared-file path must be a well-formed repository-relative file path: no leading "/", no backslash, ' +
          'no ":" or control character, no surrounding whitespace, no trailing "/", and no empty, "." or ".." segment',
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-path-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-path-malformed

    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-duplicate
    // The same shared-file path declared twice in one manifest: composition
    // reads the first entry and ignores the second, so the second entry's merge
    // strategy and region keys would read as declared while doing nothing.
    const firstIndex = typeof path === 'string' ? firstIndexByPath.get(path) : undefined;
    if (isCurrent && firstIndex !== undefined) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-duplicate-violation
      violations.push({
        field: `ownershipBoundaries.sharedFiles[${i}].path`,
        message: `shared-file path "${String(path)}" is already declared at sharedFiles[${firstIndex}]: declare each shared file once`,
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-duplicate-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-duplicate

    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-self-overlap
    // A shared file inside the manifest's own subtree can never be shared, since
    // the conflict check refuses every other template that declares it. One that
    // is a parent path of another claim would be a file and a directory at once.
    if (isCurrent && typeof path === 'string' && firstIndex === undefined) {
      const overlapped = firstOverlappingClaim(path, exclusiveSubtrees, firstIndexByPath);
      if (overlapped !== undefined) {
        // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-self-overlap-violation
        violations.push({
          field: `ownershipBoundaries.sharedFiles[${i}].path`,
          message:
            `shared file "${path}" overlaps ${overlapped} in the same manifest: ` +
            'one path cannot be declared under two claims, or be both a file and a directory',
        });
        // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-self-overlap-violation
      }
      firstIndexByPath.set(path, i);
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-self-overlap

    const mergeStrategyIsWellFormedString = typeof mergeStrategy === 'string' && mergeStrategy.trim() !== '';

    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-merge-strategy-invalid
    if (mergeStrategyIsWellFormedString && mergeStrategy !== 'exclusive' && mergeStrategy !== 'region-union') {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-merge-strategy-violation
      violations.push({
        field: `ownershipBoundaries.sharedFiles[${i}].mergeStrategy`,
        message: 'merge strategy must be one of the closed set "exclusive" or "region-union"',
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-merge-strategy-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-merge-strategy-invalid

    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-region-keys-missing
    if (mergeStrategy === 'region-union' && (!Array.isArray(ownedRegions) || ownedRegions.length === 0)) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-region-keys-violation
      violations.push({
        field: `ownershipBoundaries.sharedFiles[${i}].ownedRegions`,
        message: 'a region-union shared-file entry must declare at least one owned region key',
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-region-keys-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-region-keys-missing

    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-reserved
    if (typeof path === 'string' && (isReservedFrontxPath(path, templateIdentity) || isReservedEnvironmentPath(path))) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-reserved-violation
      violations.push({
        field: `ownershipBoundaries.sharedFiles[${i}].path`,
        message:
          'a reserved namespace is not template-declarable: the CLI-owned .frontx/ metadata namespace, ' +
          `or an environment-owned name (${RESERVED_ENVIRONMENT_ENTRIES.join(', ')}) at any depth`,
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-reserved-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-reserved

    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-root-rules-file
    if (typeof path === 'string' && isRootRulesFilePath(path)) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-root-rules-file-violation
      violations.push({
        field: `ownershipBoundaries.sharedFiles[${i}].path`,
        message: rootRulesFileMessage(path),
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-shared-file-root-rules-file-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-shared-file-root-rules-file
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-for-each-shared-file

  // ── Category 4: referenced templates ──────────────────────────────────────
  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-referenced
  const referenced = obj['referencedTemplates'];
  const referencedList =
    referenced === undefined ? [] : Array.isArray(referenced) ? (referenced as unknown[]) : null;
  if (referencedList === null) {
    violations.push({
      field: 'referencedTemplates',
      message: 'referenced-templates category must be an array when present',
    });
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-referenced

  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-for-each-referenced
  for (let i = 0; i < (referencedList ?? []).length; i++) {
    const entry = (referencedList as unknown[])[i];
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-referenced-entry
    const entryObj =
      typeof entry === 'object' && entry !== null && !Array.isArray(entry)
        ? (entry as Record<string, unknown>)
        : null;
    const ref = entryObj?.['ref'];
    const refIsWellFormed = typeof ref === 'string' && ref.trim() !== '';
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-referenced-entry
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-referenced-invalid
    if (entryObj === null || !refIsWellFormed) {
      // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-referenced-violation
      violations.push({
        field: `referencedTemplates[${i}]`,
        message: 'a referenced-template entry must declare a well-formed template reference',
      });
      // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-referenced-violation
    }
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-referenced-invalid
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-for-each-referenced

  // ── Category 5: description ───────────────────────────────────────────────
  // Presence-and-shape only. Whether the prose actually describes the template
  // is what selection depends on and what no structural check can establish,
  // so validation never judges it.
  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-description
  const description = obj['description'];
  const descriptionIsDeclared = description !== undefined;
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-check-description

  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-description-invalid
  if (descriptionIsDeclared && (typeof description !== 'string' || description.trim() === '')) {
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-description-violation
    violations.push({
      field: 'description',
      message:
        'a declared description must be a non-empty string: a description declared empty states nothing, ' +
        'whereas omitting the category is permitted and costs the template only its selectability from a stated intent',
    });
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-add-description-violation
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-description-invalid

  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-violations
  if (violations.length > 0) {
    // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-return-rejected
    return { status: 'REJECTED', violations };
    // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-return-rejected
  }
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-if-violations

  // @cpt-begin:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-return-validated
  return { status: 'VALIDATED', violations: [] };
  // @cpt-end:cpt-frontx-algo-template-manifest-validate-contract:p1:inst-return-validated
}
