import path from 'node:path';
import type { AiContentFs, PathKind, ProvenanceReader } from '../../ai-content/types';
import { PROVENANCE_RELATIVE_PATH } from '../../provenance/contract';
import { describeInvalidRecord, isValidProvenanceRecord } from '../../provenance/validate';
import type { ProvenanceRecord } from '../../provenance/types';

/** An in-memory `AiContentFs`: files by absolute path, plus optional symlinked prefixes. */
export class MemoryAiContentFs implements AiContentFs {
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Set<string>();
  readonly symlinks = new Map<string, string>();
  readonly writes: string[] = [];
  readonly removals: string[] = [];
  /** Absolute paths whose write throws, leaving the earlier content in place. */
  readonly failingWrites = new Set<string>();
  /** Absolute paths whose read throws, as a directory or an unreadable file does. */
  readonly failingReads = new Set<string>();

  constructor(initialDirs: string[] = []) {
    for (const dir of initialDirs) this.dirs.add(dir);
  }

  put(absolutePath: string, text: string | Uint8Array): void {
    this.files.set(absolutePath, typeof text === 'string' ? new TextEncoder().encode(text) : text);
  }

  text(absolutePath: string): string | undefined {
    const bytes = this.files.get(absolutePath);
    return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
  }

  private hasDescendant(absolutePath: string): boolean {
    return [...this.files.keys()].some((f) => f.startsWith(`${absolutePath}${path.sep}`));
  }

  async pathKind(absolutePath: string): Promise<PathKind> {
    if (this.files.has(absolutePath)) return 'file';
    if (this.dirs.has(absolutePath) || this.hasDescendant(absolutePath)) return 'directory';
    return 'missing';
  }

  async readBytes(absolutePath: string): Promise<Uint8Array | undefined> {
    if (this.failingReads.has(absolutePath)) throw new Error(`EISDIR: illegal operation on a directory, read ${absolutePath}`);
    return this.files.get(absolutePath);
  }

  async writeBytes(absolutePath: string, bytes: Uint8Array): Promise<void> {
    if (this.failingWrites.has(absolutePath)) throw new Error(`disk full writing ${absolutePath}`);
    this.writes.push(absolutePath);
    this.files.set(absolutePath, bytes);
  }

  async removeFile(absolutePath: string): Promise<void> {
    this.removals.push(absolutePath);
    this.files.delete(absolutePath);
  }

  async removeDirIfEmpty(absolutePath: string): Promise<boolean> {
    if (this.hasDescendant(absolutePath)) return false;
    this.removals.push(absolutePath);
    this.dirs.delete(absolutePath);
    return true;
  }

  async listFiles(absoluteDir: string): Promise<string[]> {
    const prefix = `${absoluteDir}${path.sep}`;
    return [...this.files.keys()]
      .filter((f) => f.startsWith(prefix))
      .map((f) => f.slice(prefix.length).split(path.sep).join('/'))
      .sort();
  }

  async resolveReal(absolutePath: string): Promise<string> {
    for (const [link, target] of this.symlinks) {
      if (absolutePath === link || absolutePath.startsWith(`${link}${path.sep}`)) {
        return path.join(target, absolutePath.slice(link.length));
      }
    }
    return absolutePath;
  }

  /** Every file written below the project directory, relative, sorted. */
  snapshot(): Record<string, string> {
    return Object.fromEntries([...this.files.entries()].map(([k, v]) => [k, new TextDecoder().decode(v)]));
  }
}

/**
 * A provenance reader over the in-memory filesystem with the contract of the
 * real one: no file gives no records, anything that is not a set of valid
 * records throws.
 */
export function memoryProvenanceReader(fs: MemoryAiContentFs): ProvenanceReader {
  return async (projectDir: string): Promise<ProvenanceRecord[]> => {
    const bytes = fs.files.get(path.join(projectDir, ...PROVENANCE_RELATIVE_PATH.split('/')));
    if (bytes === undefined) return [];
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(parsed)) throw new Error('the provenance file is not an array');
    for (const [index, item] of parsed.entries()) {
      if (!isValidProvenanceRecord(item)) throw new Error(`invalid record at index ${index}: ${describeInvalidRecord(item)}`);
    }
    return parsed as ProvenanceRecord[];
  };
}
