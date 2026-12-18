import path from 'node:path';
import type { AiContentFs, PathKind } from '../../ai-content/types';

/** An in-memory `AiContentFs`: files by absolute path, plus optional symlinked prefixes. */
export class MemoryAiContentFs implements AiContentFs {
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Set<string>();
  readonly symlinks = new Map<string, string>();
  readonly writes: string[] = [];
  readonly removals: string[] = [];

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
    return this.files.get(absolutePath);
  }

  async writeBytes(absolutePath: string, bytes: Uint8Array): Promise<void> {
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
