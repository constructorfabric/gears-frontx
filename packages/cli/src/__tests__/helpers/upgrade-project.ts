// An in-memory project and the upgrade engine's ports over it, for the tests
// that drive an upgrade of one template whose versions are served as bundle
// envelopes through the shared resolver's fetch primitive.
import { BUNDLE_MARKER } from '../../bundle/envelope';
import type { OwnershipBoundary } from '../../manifest/types';
import type { ProvenanceRecord } from '../../provenance/types';
import type { UpgradeFlowDeps } from '../../upgrade/flow';
import { readResolvedContentItems } from '../../upgrade/resolved-content-items';
import type { FetchFn } from '../../resolver/types';

export const PROJECT_ROOT = '/proj';
export const PROVENANCE_FILE = `${PROJECT_ROOT}/.frontx/provenance.json`;
export const TEMPLATE = 'my-template';
export const BUNDLE_SUBTREE = `.frontx/ai/${TEMPLATE}/`;

export interface ServedVersion {
  boundary: OwnershipBoundary;
  files: Record<string, string>;
}

export type RecordLike = ProvenanceRecord;

export const SRC_ONLY: OwnershipBoundary = { exclusiveSubtrees: ['src'], sharedFiles: [] };
export const SRC_AND_BUNDLE: OwnershipBoundary = { exclusiveSubtrees: ['src', BUNDLE_SUBTREE], sharedFiles: [] };

export const record = (version: string, boundary?: unknown, identity = TEMPLATE): RecordLike => ({
  templateIdentity: identity,
  scaffoldedFromVersion: version,
  sourceSpec: `local:acme/${identity}@${version}`,
  // `boundary` may be deliberately malformed, to put an invalid record on disk.
  ...(boundary === undefined ? {} : { occupiedOwnershipBoundary: boundary as ProvenanceRecord['occupiedOwnershipBoundary'] }),
});

function fetchServing(versions: Record<string, ServedVersion>): FetchFn {
  return async (url) => {
    const version = url.slice(url.lastIndexOf('@') + 1);
    const served = versions[version];
    if (!served) throw new Error(`no template at version "${version}"`);
    const manifest = JSON.stringify({ name: TEMPLATE, version, ownershipBoundaries: served.boundary });
    return JSON.stringify({ [BUNDLE_MARKER]: { 'frontx-template.json': manifest, ...served.files } });
  };
}

export interface UpgradeProject {
  files: Map<string, string>;
  /** Every path written or removed through the project's write and remove ports, in order. */
  touched: string[];
  deps: UpgradeFlowDeps;
  provenance: () => unknown[];
}

export function createUpgradeProject(options: {
  records: unknown[];
  versions: Record<string, ServedVersion>;
  files?: Record<string, string>;
  failProvenanceWrite?: boolean;
  rewriteBundleList?: UpgradeFlowDeps['rewriteBundleList'];
}): UpgradeProject {
  const files = new Map<string, string>(Object.entries(options.files ?? {}));
  files.set(PROVENANCE_FILE, JSON.stringify(options.records, null, 2));
  const touched: string[] = [];
  const deps: UpgradeFlowDeps = {
    readProvenance: async () =>
      (JSON.parse(files.get(PROVENANCE_FILE)!) as RecordLike[]).find((r) => r.templateIdentity === TEMPLATE) ?? null,
    fetchFn: fetchServing(options.versions),
    readProjectFile: async (p) => files.get(p) ?? null,
    readContentItems: readResolvedContentItems,
    writeProjectFile: async (p, c) => {
      touched.push(p);
      files.set(p, c);
    },
    removeProjectFile: async (p) => {
      touched.push(p);
      files.delete(p);
    },
    writeProvenance: async (p, c) => {
      if (options.failProvenanceWrite) throw new Error('disk full');
      touched.push(p);
      files.set(p, c);
    },
    presentAndGetApproval: async () => 'approved',
    ...(options.rewriteBundleList ? { rewriteBundleList: options.rewriteBundleList } : {}),
  };
  return { files, touched, deps, provenance: () => JSON.parse(files.get(PROVENANCE_FILE)!) as unknown[] };
}
