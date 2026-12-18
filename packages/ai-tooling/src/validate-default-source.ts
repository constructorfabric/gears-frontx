// @cpt-dod:cpt-frontx-dod-ai-content-packaging-default-source-resource:p1
import type { KitManifest, KitResourceEntry, ValidationResult, ValidationViolation } from './types.js';
import { findForbiddenSolutionName, findSolutionTerm } from './validate-manifest.js';

// The kit's one default source of templates, declared as data. Kept apart from
// `validateKitManifest`, whose rules hold for any kit manifest: these rules
// hold for one named resource of this kit only.
export const DEFAULT_SOURCE_RESOURCE_ID = 'frontx_default_source';

// A source address: `host:owner/repo@ref`, as the CLI's source-spec parser reads
// it: a non-empty host up to the first colon (a dotted host included), exactly one
// owner segment and one repository segment, and a non-empty ref. The repository
// segment admits no slash, so a subtree (`//path`) before the ref does not match.
const SOURCE_ADDRESS = /^[^:\s]+:[^/\s@]+\/[^/\s@]+@\S+$/;

/**
 * Validates the default source resource of a kit manifest and its data file:
 * exactly one entry with id `frontx_default_source`, of kind `other`, type
 * `file`, `user_modifiable = true`, with no `public` and no `description` key and
 * an id that passes the solution-term scan; and a data file that is a JSON object
 * with exactly one key, `address`, holding a source address without a subtree and
 * naming no template, solution or framework.
 *
 * @param manifest - the parsed kit manifest
 * @param readDataFile - reads the declared data file by its manifest `source`
 */
export function validateDefaultSourceResource(manifest: KitManifest, readDataFile: (source: string) => string): ValidationResult {
  const violations: ValidationViolation[] = [];
  const field = `resources[${DEFAULT_SOURCE_RESOURCE_ID}]`;
  const entries: KitResourceEntry[] = manifest.kits.flatMap((kit) => kit.resources).filter((r) => r.id === DEFAULT_SOURCE_RESOURCE_ID);

  if (entries.length !== 1) {
    violations.push({
      field,
      code: 'DEFAULT_SOURCE_COUNT',
      message: `the manifest must declare exactly one "${DEFAULT_SOURCE_RESOURCE_ID}" resource; found ${entries.length}`,
    });
    return { status: 'FAIL', violations };
  }

  const entry = entries[0];
  const shape: [boolean, string, string][] = [
    [entry.kind === 'other', 'DEFAULT_SOURCE_KIND', 'kind must be "other"'],
    [entry.type === 'file', 'DEFAULT_SOURCE_TYPE', 'type must be "file"'],
    [entry.user_modifiable === true, 'DEFAULT_SOURCE_NOT_MODIFIABLE', 'user_modifiable must be true'],
    [!('public' in entry), 'DEFAULT_SOURCE_PUBLIC', 'the entry must declare no "public" key'],
    [!('description' in entry), 'DEFAULT_SOURCE_DESCRIPTION', 'the entry must declare no "description" key'],
    [findSolutionTerm(entry.id) === undefined, 'SOLUTION_SPECIFIC_CONTENT', 'the id must name no template, solution or framework'],
  ];
  for (const [holds, code, message] of shape) {
    if (!holds) violations.push({ field, code, message });
  }

  let body: string;
  try {
    body = readDataFile(entry.source);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    violations.push({ field: `${field}.source`, code: 'RESOURCE_BODY_UNREADABLE', message: `unable to read "${entry.source}": ${msg}` });
    return { status: 'FAIL', violations };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    parsed = undefined;
  }
  const record = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  if (record === undefined || Object.keys(record).length !== 1 || !('address' in record)) {
    violations.push({ field: `${field}.source`, code: 'DEFAULT_SOURCE_SHAPE', message: 'the data file must be a JSON object with exactly one key, "address"' });
  } else if (typeof record.address !== 'string' || !SOURCE_ADDRESS.test(record.address)) {
    violations.push({ field: `${field}.source`, code: 'DEFAULT_SOURCE_ADDRESS', message: '"address" must be a source address, host:owner/repo@ref, without a subtree' });
  }
  const named = findForbiddenSolutionName(body);
  if (named !== undefined) {
    violations.push({ field: `${field}.source`, code: 'SOLUTION_SPECIFIC_CONTENT', message: `the data file names a template, solution or framework ("${named}")` });
  }

  return violations.length > 0 ? { status: 'FAIL', violations } : { status: 'PASS', violations: [] };
}
