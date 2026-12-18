// @cpt-dod:cpt-frontx-dod-template-ai-extensions-contract-conformance:p1
import {
  EXTENSION_CATEGORIES,
  EXTENSION_STAGES,
  STAGE_CARRYING_CATEGORIES,
  type AiExtensionEntry,
  type ExtensionCategory,
  type ExtensionStage,
  type StructuralError,
} from './types.js';

/** Type guard: is this string one of the closed-set extension categories? */
export function isExtensionCategory(value: unknown): value is ExtensionCategory {
  return typeof value === 'string' && (EXTENSION_CATEGORIES as readonly string[]).includes(value);
}

/** Type guard: is this value a member of the closed-set extension stages? */
export function isExtensionStage(value: unknown): value is ExtensionStage {
  return typeof value === 'string' && (EXTENSION_STAGES as readonly string[]).includes(value);
}

/**
 * Check a declared entry's optional `stage` field against the closed-set
 * stage contract. Shared by the in-memory validator and the on-disk shape
 * check so both validators have one authority. `undefined` (no field) is
 * conforming; a stage on a slot that cannot carry one is a structural error
 * whatever the value; a non-string value or a value outside the closed set
 * is a structural error for that entry.
 */
export function checkStage(entryId: string, category: ExtensionCategory, stage: unknown): StructuralError | undefined {
  if (stage === undefined) return undefined;

  if (!STAGE_CARRYING_CATEGORIES.includes(category)) {
    return {
      slot: category,
      entryId,
      message: `extension entry "${entryId}" for slot "${category}" cannot carry a "stage" (skills and workflows entries only)`,
    };
  }

  if (typeof stage !== 'string') {
    return {
      slot: category,
      entryId,
      message: `extension entry "${entryId}" for slot "${category}" declares a "stage" that is not a string`,
    };
  }

  if (!isExtensionStage(stage)) {
    return {
      slot: category,
      entryId,
      message: `extension entry "${entryId}" for slot "${category}" declares stage "${stage}" outside the closed set (${EXTENSION_STAGES.join(', ')})`,
    };
  }

  return undefined;
}

/**
 * The lexical entry-path rule shared by both validators: the in-memory
 * field-shape validator and the on-disk shape check judge a declared `path`
 * by this one authority. Purely lexical: the path is judged on its own
 * characters, never normalized and never resolved against the filesystem,
 * so these checks establish nothing about containment through symbolic
 * links. A path that is absolute, carries a Windows drive prefix, carries a
 * backslash anywhere (which also excludes UNC paths), carries a NUL
 * character, or carries an empty, `.` or `..` segment when split on `/`
 * (which also excludes a leading `./`, a trailing `/` and `a//b`) is a
 * structural error for that entry. So is a path that carries a segment
 * ending in `.` or a space, or a `:` in a segment: Win32 drops trailing
 * dots and spaces from a path component, so a segment `.. ` or `...` would
 * resolve to `..`. The requirement to start with the category's slot
 * subdirectory is an on-disk layout rule enforced only in
 * `validateOnDiskShape`: an in-memory bundle has no layout. Reserved
 * Windows device names (`CON`, `NUL`, ...) are not checked.
 */
export function checkPath(entryId: string, category: ExtensionCategory, path: string): StructuralError | undefined {
  const reject = (rule: string): StructuralError => ({
    slot: category,
    entryId,
    message: `extension entry "${entryId}" for slot "${category}" declares a "path" that ${rule}: ${JSON.stringify(path)}`,
  });

  if (path.startsWith('/')) return reject('is an absolute path');

  if (/^[A-Za-z]:/.test(path)) return reject('carries a Windows drive prefix');

  if (path.includes('\\')) return reject('carries a backslash');

  if (path.includes('\0')) return reject('carries a NUL character');

  const segments = path.split('/');
  if (segments.some((segment) => segment.length === 0)) return reject('carries an empty path segment');

  if (segments.some((segment) => segment === '.' || segment === '..')) {
    return reject('carries a "." or ".." path segment');
  }

  if (segments.some((segment) => segment.endsWith('.') || segment.endsWith(' '))) {
    return reject('carries a path segment ending in "." or a space');
  }

  if (path.includes(':')) return reject('carries a ":" in a path segment');

  return undefined;
}

/**
 * Validate a single raw bundle entry's structural shape against the closed-set
 * contract. Returns the conforming entry, or a StructuralError describing why
 * the entry is malformed / names a category outside the closed set.
 */
export function validateExtensionEntry(
  raw: unknown,
): { ok: true; entry: AiExtensionEntry } | { ok: false; error: StructuralError } {
  if (typeof raw !== 'object' || raw === null) {
    return {
      ok: false,
      error: { slot: 'unknown', entryId: 'unknown', message: 'extension entry must be an object' },
    };
  }

  const e = raw as Record<string, unknown>;
  const id = typeof e.id === 'string' && e.id.trim() ? e.id : 'unknown';
  const category = e.category;

  if (!isExtensionCategory(category)) {
    return {
      ok: false,
      error: {
        slot: typeof category === 'string' ? category : 'unknown',
        entryId: id,
        message: `extension category "${String(category)}" is outside the closed set (${EXTENSION_CATEGORIES.join(', ')})`,
      },
    };
  }

  const path = e.path;
  if (typeof id !== 'string' || id === 'unknown' || typeof path !== 'string' || !path.trim()) {
    return {
      ok: false,
      error: {
        slot: category,
        entryId: id,
        message: `extension entry for slot "${category}" is missing a required structural element (id, path)`,
      },
    };
  }

  const pathError = checkPath(id, category, path);
  if (pathError) return { ok: false, error: pathError };

  const stageError = checkStage(id, category, e.stage);
  if (stageError) return { ok: false, error: stageError };

  // Narrowed through the type guard: checkStage above has rejected every
  // non-conforming value, so an absent or closed-set stage reaches here.
  const stage = isExtensionStage(e.stage) ? e.stage : undefined;
  return stage === undefined
    ? { ok: true, entry: { id, category, path } }
    : { ok: true, entry: { id, category, path, stage } };
}
