// Shared shapes of `frontx init` (`cpt-frontx-feature-ai-content-install`): the
// install record, the filesystem ports and the dependency bag the command takes.
import type { ContentKind, ValidationResult } from '@gears-frontx/ai-tooling';

import type { ProvenanceRecord } from '../provenance/types';

/** The six coding tools `--tool` accepts. */
export const TOOL_KEYS = ['windsurf', 'cursor', 'claude', 'copilot', 'openai', 'opencode'] as const;
export type ToolKey = (typeof TOOL_KEYS)[number];

/** Where the installed content lives, relative to the project directory. */
export const BASE_DIR = '.frontx/base';
export const INSTALL_RECORD_FILE = 'install-record.json';
/** The record's own path, relative to the project directory. */
export const INSTALL_RECORD_PATH = `${BASE_DIR}/${INSTALL_RECORD_FILE}`;
export const INSTALL_RECORD_VERSION = '1';

/** `owner` is `base` for a file copied from the content package, or a tool key. */
export interface RecordFile {
  path: string;
  owner: string;
  /** Present only for a user-editable base file: SHA-256 of the bytes as written, lowercase hex. */
  hash?: string;
}

export interface RecordBlock {
  path: string;
  owner: string;
  begin: string;
  end: string;
}

export interface InstallRecord {
  recordVersion: string;
  installedVersion: string;
  tools: string[];
  files: RecordFile[];
  blocks: RecordBlock[];
}

export type PathKind = 'missing' | 'file' | 'directory';

/**
 * Filesystem ports of the installer. Every path is absolute. Injected so the
 * flow touches no filesystem itself; the real implementation is
 * `createFsAiContentFs` in `adapters/fs-ai-content.ts`.
 */
export interface AiContentFs {
  pathKind(absolutePath: string): Promise<PathKind>;
  /** The file's bytes, or `undefined` when it does not exist. */
  readBytes(absolutePath: string): Promise<Uint8Array | undefined>;
  /** Writes the bytes unchanged, creating missing parent directories. */
  writeBytes(absolutePath: string, bytes: Uint8Array): Promise<void>;
  /** Removes one file; no-op when absent. */
  removeFile(absolutePath: string): Promise<void>;
  /** Removes the directory when it is empty and reports whether it did. */
  removeDirIfEmpty(absolutePath: string): Promise<boolean>;
  /** Every file under the directory, as POSIX paths relative to it, sorted. */
  listFiles(absoluteDir: string): Promise<string[]>;
  /**
   * The real path the path will have once its missing directories exist: links
   * are followed whether or not their target exists, `..` applies to the part
   * already resolved, and a component that does not exist is taken as written.
   * A path whose links cannot be resolved within a fixed bound (a cycle
   * included) resolves to the file system root, which lies outside any project,
   * so containment fails for it; the port never throws for that case.
   */
  resolveReal(absolutePath: string): Promise<string>;
}

/**
 * Validates the bundled manifest against the bundled directory. The directory
 * is an INSTALLED content root: every declared path must exist, and a file the
 * manifest does not declare is not a violation
 * (`cpt-frontx-algo-ai-content-install-read-manifest`). The real validator is
 * wired in `createRealDeps` with `contentRootKind: 'installed'`; the build
 * validates its copy as a package content root instead.
 */
export type ManifestValidator = (manifest: unknown, contentRoot: string) => ValidationResult;

/**
 * Reads the provenance records of a project (`.frontx/provenance.json`). The
 * set is empty when the file does not exist; the port throws when the file
 * cannot be read as the provenance records, a record whose occupied ownership
 * boundary reads as invalid included. The real implementation is
 * `readProvenanceRecords` in `adapters/provenance-io.ts`.
 */
export type ProvenanceReader = (projectDir: string) => Promise<ProvenanceRecord[]>;

export interface InitDeps {
  fs: AiContentFs;
  /** The directory `frontx init` resolves a relative target against. */
  cwd: string;
  /** The version of the running CLI, which is the version of the content it installs. */
  version: string;
  /** The directory holding the bundled manifest and the declared resources. */
  bundledDir: string;
  validateManifest: ManifestValidator;
  /** Reads the provenance records the bundle list is derived from. */
  readProvenanceRecords: ProvenanceReader;
}

/** One file of the validated resource set, with the bytes the package ships. */
export interface BundleFile {
  /** The resource's id in the manifest; `undefined` for the manifest file itself. */
  id: string | undefined;
  /** Relative to the content root, POSIX separators. */
  path: string;
  kind: ContentKind | undefined;
  entryPoint: boolean;
  userEditable: boolean;
  bytes: Uint8Array;
}
