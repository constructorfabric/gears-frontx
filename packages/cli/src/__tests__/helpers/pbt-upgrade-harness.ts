// TEST-ONLY — in-memory project, template registry and generators shared by the
// property-based suites (`upgrade.properties.test.ts`,
// `compose-region.properties.test.ts`). Carries no @cpt marker: it adds no
// product behavior, only plumbing around the existing injected seams
// (`FetchFn`, `ReadContentItemsFn`, project read/write fns).
import fc from 'fast-check';
import { BUNDLE_MARKER } from '../../bundle/envelope';
import { InventoryState } from '../../inventory/types';
import type { InventoryEntry } from '../../inventory/types';
import { PROVENANCE_RELATIVE_PATH } from '../../provenance/contract';
import { scaffoldComposedProject } from '../../scaffold/composed';
import { readResolvedContentItems } from '../../upgrade/resolved-content-items';
import { computeChangeSet } from '../../upgrade/compute';
import { applyChangeSet } from '../../upgrade/apply';
import type { ChangeSet, ProvenanceRecord } from '../../upgrade/types';
import type { OwnershipBoundary } from '../../manifest/types';
import type { FetchFn } from '../../resolver/types';
import type { ReadContentItemsFn } from '../../scaffold/types';

export const ROOT = '/proj';
export const IDENTITY = 'my-template';
export const SOURCE_SPEC = 'local:acme/my-template@1.0.0';
export const PROV_PATH = `${ROOT}/${PROVENANCE_RELATIVE_PATH}`;

export type Files = Record<string, string>;

export interface TemplateVersion {
  version: string;
  boundary: OwnershipBoundary;
  files: Files; // template-relative path -> content, owned or not
}

// ---- in-memory project ------------------------------------------------------

export class MemProject {
  readonly files = new Map<string, string>();
  readonly mutations: Array<{ op: 'write' | 'remove'; path: string }> = [];
  // When set, the nth mutation (0-based, counted across every write/remove/
  // provenance write) throws before touching the map — once; later calls (the
  // restore) succeed, which is the single-failure model the spec describes.
  failAtMutation: number | undefined;
  private mutationCount = 0;

  constructor(initial: Iterable<[string, string]> = []) {
    for (const [p, c] of initial) this.files.set(p, c);
  }

  snapshot(): Map<string, string> {
    return new Map(this.files);
  }

  read = async (p: string): Promise<string | null> => this.files.get(p) ?? null;

  private tick(op: 'write' | 'remove', path: string): void {
    const index = this.mutationCount++;
    if (this.failAtMutation === index) throw new Error(`injected failure at mutation ${index} (${op} ${path})`);
    this.mutations.push({ op, path });
  }

  write = async (p: string, c: string): Promise<void> => {
    this.tick('write', p);
    this.files.set(p, c);
  };

  remove = async (p: string): Promise<void> => {
    this.tick('remove', p);
    this.files.delete(p);
  };

  get mutationTotal(): number {
    return this.mutationCount;
  }
}

// ---- template registry ------------------------------------------------------

export function manifestOf(v: TemplateVersion): string {
  return JSON.stringify({ name: IDENTITY, version: v.version, ownershipBoundaries: v.boundary });
}

export function bundleOf(v: TemplateVersion): string {
  return JSON.stringify({ [BUNDLE_MARKER]: { 'frontx-template.json': manifestOf(v), ...v.files } });
}

// Serves each version as a bundle envelope; the requested version is the
// URL's trailing "@ref" segment for the `local` host.
export function fetchServing(versions: TemplateVersion[]): FetchFn {
  return async (url) => {
    const ref = url.slice(url.lastIndexOf('@') + 1);
    const found = versions.find((v) => v.version === ref);
    if (!found) throw new Error(`no template at version "${ref}"`);
    return bundleOf(found);
  };
}

export function provenanceJson(version: string): string {
  const record: ProvenanceRecord = {
    templateIdentity: IDENTITY,
    scaffoldedFromVersion: version,
    sourceSpec: SOURCE_SPEC,
  };
  return JSON.stringify([record], null, 2);
}

// Seeds `v` into `project` through the real seed path (assembler + conflict
// check + composeSharedFiles + provenance write).
export async function seed(project: MemProject, v: TemplateVersion): Promise<void> {
  const entry: InventoryEntry = {
    name: IDENTITY,
    source: SOURCE_SPEC,
    ref: v.version,
    status: InventoryState.RESOLVED,
    content: manifestOf(v),
  };
  const readContent: ReadContentItemsFn = async () =>
    Object.entries(v.files).map(([path, content]) => ({ path, content }));
  const result = await scaffoldComposedProject(
    IDENTITY,
    ROOT,
    (name) => (name === IDENTITY ? entry : undefined),
    async (dest, content) => {
      project.files.set(dest, content);
    },
    async (dest, content) => {
      project.files.set(dest, content);
    },
    readContent,
  );
  if (!result.ok) throw new Error(`seed refused: ${result.message}`);
}

export function firstRecord(raw: string | undefined): ProvenanceRecord | null {
  if (raw === undefined) return null;
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  const record: ProvenanceRecord = parsed[0];
  return record;
}

export async function computeFor(project: MemProject, versions: TemplateVersion[], target: string) {
  return computeChangeSet(ROOT, target, {
    readProvenance: async () => firstRecord(project.files.get(PROV_PATH)),
    fetchFn: fetchServing(versions),
    readProjectFile: project.read,
    readContentItems: readResolvedContentItems,
  });
}

// `targetBoundary` is the compute result's, passed on as the upgrade flow
// does, so the record ends up carrying the target version's boundary.
export async function applyTo(
  project: MemProject,
  changeSet: ChangeSet,
  provenance: ProvenanceRecord,
  targetBoundary?: OwnershipBoundary,
) {
  return applyChangeSet(
    changeSet,
    ROOT,
    provenance,
    {
      readProjectFile: project.read,
      writeProjectFile: project.write,
      removeProjectFile: project.remove,
      writeProvenance: project.write,
    },
    targetBoundary,
  );
}

// ---- generators -------------------------------------------------------------

const word = fc.constantFrom('x', 'y', 'z', 'one', 'two');
export const fileText = fc.array(word, { minLength: 0, maxLength: 3 }).map((w) => w.join('\n'));

// Directories are siblings or one level of nesting, never a file-and-directory
// clash, so every generated path set is a legal file tree. `other/` is never
// declarable: it stands for content a template carries but does not own.
const DIRS = ['src', 'src/lib', 'docs', 'other'] as const;
const NAMES = ['a.ts', 'b.ts', 'c.ts'] as const;
export const SUBTREES = ['src', 'docs'] as const;
export const PATHS: string[] = DIRS.flatMap((d) => NAMES.map((n) => `${d}/${n}`));

export const exclusiveBoundary: fc.Arbitrary<OwnershipBoundary> = fc
  .subarray([...SUBTREES])
  .map((exclusiveSubtrees) => ({ exclusiveSubtrees, sharedFiles: [] }));

export const fileMap: fc.Arbitrary<Files> = fc
  .uniqueArray(fc.tuple(fc.constantFrom(...PATHS), fileText), { selector: ([p]) => p, maxLength: 8 })
  .map((pairs) => Object.fromEntries(pairs));

export interface ExclusiveScenario {
  baseline: TemplateVersion;
  target: TemplateVersion;
  local: Files; // project-relative path -> content present on disk
}

// `local` is derived per path from {absent, same as baseline, same as target,
// edited} so every branch of the diff is reached often rather than by chance.
export const exclusiveScenario: fc.Arbitrary<ExclusiveScenario> = fc
  .tuple(exclusiveBoundary, fileMap, fileMap, fc.boolean())
  .chain(([boundary, baseFiles, targetFiles, sameBoundary]) =>
    fc
      .tuple(
        sameBoundary ? fc.constant(boundary) : exclusiveBoundary,
        fc.array(fc.tuple(fc.constantFrom(...PATHS), fc.constantFrom('absent', 'base', 'target', 'edited'), fileText), {
          maxLength: 10,
        }),
      )
      .map(([targetBoundary, localSpec]): ExclusiveScenario => {
        const local: Files = {};
        for (const [p, how, text] of localSpec) {
          if (how === 'base' && p in baseFiles) local[p] = baseFiles[p];
          else if (how === 'target' && p in targetFiles) local[p] = targetFiles[p];
          else if (how === 'edited') local[p] = `edited:${text}`;
        }
        return {
          baseline: { version: '1.0.0', boundary, files: baseFiles },
          target: { version: '2.0.0', boundary: targetBoundary, files: targetFiles },
          local,
        };
      }),
  );

export function projectFor(s: ExclusiveScenario): MemProject {
  const project = new MemProject(Object.entries(s.local).map(([p, c]) => [`${ROOT}/${p}`, c]));
  project.files.set(PROV_PATH, provenanceJson(s.baseline.version));
  return project;
}
