// @cpt-state:cpt-frontx-state-template-sources-registration:p1
import fs from 'node:fs';
import path from 'node:path';
import type { SourceRegistration, SourceRegistryPort } from '../inventory/SourceRegistry';

const SOURCES_FILENAME = 'sources.json';

// Filesystem-backed source registrations: one JSON file under the inventory
// root holding an array in registration order, next to the inventory index.
export class FsSourceRegistry implements SourceRegistryPort {
  constructor(private readonly root: string) {}

  lookup(name: string): SourceRegistration | undefined {
    return this.readAll().find((r) => r.name === name);
  }

  record(registration: SourceRegistration): void {
    const all = this.readAll();
    const at = all.findIndex((r) => r.name === registration.name);
    if (at === -1) all.push({ ...registration });
    else all[at] = { ...registration };
    this.writeAll(all);
  }

  remove(name: string): void {
    const all = this.readAll();
    const kept = all.filter((r) => r.name !== name);
    if (kept.length !== all.length) this.writeAll(kept);
  }

  all(): SourceRegistration[] {
    return this.readAll();
  }

  private get filePath(): string {
    return path.join(this.root, SOURCES_FILENAME);
  }

  private readAll(): SourceRegistration[] {
    if (!fs.existsSync(this.filePath)) return [];
    const raw = fs.readFileSync(this.filePath, 'utf-8');
    if (raw.trim() === '') return [];
    return JSON.parse(raw) as SourceRegistration[];
  }

  private writeAll(registrations: SourceRegistration[]): void {
    fs.mkdirSync(this.root, { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(registrations, null, 2), 'utf-8');
  }
}
