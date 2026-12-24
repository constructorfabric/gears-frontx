export const CONTENT_KINDS = ['skill', 'rule', 'checklist', 'script', 'data', 'directory'] as const;

/** The manifest file at the root of the content package and of the installed content root. */
export const CONTENT_MANIFEST_FILE = 'frontx-content.json';

export type ContentKind = (typeof CONTENT_KINDS)[number];

/** One resource the content package declares in `frontx-content.json`. */
export interface ContentResource {
  /** Unique within the manifest; matches `^[a-z][a-z0-9_]*$`. */
  id: string;
  /** Relative to the content root; a trailing `/` addresses a directory resource shipped whole. */
  path: string;
  kind: ContentKind;
  /** A public agent entry point that `frontx init` surfaces into each supported coding tool. */
  entryPoint: boolean;
  /** The installed copy may be edited by the user and is never overwritten once its hash differs. */
  userEditable: boolean;
}

/** The content manifest, `frontx-content.json`. */
export interface ContentManifest {
  manifestVersion: string;
  resources: ContentResource[];
}

export interface ValidationViolation {
  field: string;
  code: string;
  message: string;
}

export type ValidationResult =
  | { status: 'PASS'; violations: [] }
  | { status: 'FAIL'; violations: ValidationViolation[] };

export interface ContentCapability {
  id: string;
  path: string;
  kind: ContentKind;
}

export interface ContentSessionResult {
  state: 'PACKAGED' | 'INSTALLED' | 'SESSION_ACTIVE';
  capabilities: ContentCapability[];
  errors: string[];
  warnings: string[];
}

/**
 * Reads the actual shipped body text of a declared resource
 * (cpt-frontx-ai-tooling-adr-solution-ai-content-placement self-validation). For a
 * `directory` resource, returns one string per file found recursively under
 * the resource's path.
 */
export interface ResourceBodyReader {
  read(entry: ContentResource): string[];
}
