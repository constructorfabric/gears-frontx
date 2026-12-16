// @cpt-state:cpt-frontx-state-template-resolution-inventory-lifecycle:p1
// @cpt-dod:cpt-frontx-dod-template-resolution-install-by-spec:p1
// @cpt-dod:cpt-frontx-dod-template-resolution-list-inventory:p1
// @cpt-dod:cpt-frontx-dod-template-resolution-bounded-local-update:p1
// @cpt-algo:cpt-frontx-algo-template-sources-entry-registering-source:p1
// @cpt-dod:cpt-frontx-dod-template-sources-entry-registering-source:p1

// @cpt-begin:cpt-frontx-state-template-resolution-inventory-lifecycle:p1:inst-state-to-resolved
export enum InventoryState {
  UNRESOLVED = 'UNRESOLVED',
  RESOLVED = 'RESOLVED',
  INSTALLED = 'INSTALLED',
  UPDATED = 'UPDATED',
}
// @cpt-end:cpt-frontx-state-template-resolution-inventory-lifecycle:p1:inst-state-to-resolved

export interface InventoryEntry {
  name: string;
  source: string;
  ref: string;
  status: InventoryState;
  content: string;
  // Source identity `host:owner/repo` of the registered source that registered
  // the entry; absent for a direct install. Index files written before the
  // field existed carry neither key and load unchanged.
  registeringSource?: string;
  // ISO 8601 UTC date-time of the entry's registration.
  registeredAt?: string;
}

/**
 * Stamps an entry with its registering source and registration date. A direct
 * install passes no source; a refresh passes the source identity
 * `host:owner/repo`. The index persists the returned entry as it is.
 */
export function withRegistration(
  entry: InventoryEntry,
  registeringSource?: string,
  now: Date = new Date(),
): InventoryEntry {
  const stamped: InventoryEntry = { ...entry };
  // @cpt-begin:cpt-frontx-algo-template-sources-entry-registering-source:p1:inst-esrc-set
  // @cpt-begin:cpt-frontx-algo-template-sources-entry-registering-source:p1:inst-esrc-none
  if (registeringSource !== undefined) {
    stamped.registeringSource = registeringSource;
  } else {
    delete stamped.registeringSource;
  }
  // @cpt-end:cpt-frontx-algo-template-sources-entry-registering-source:p1:inst-esrc-none
  // @cpt-end:cpt-frontx-algo-template-sources-entry-registering-source:p1:inst-esrc-set
  // @cpt-begin:cpt-frontx-algo-template-sources-entry-registering-source:p1:inst-esrc-date
  stamped.registeredAt = now.toISOString();
  // @cpt-end:cpt-frontx-algo-template-sources-entry-registering-source:p1:inst-esrc-date
  // @cpt-begin:cpt-frontx-algo-template-sources-entry-registering-source:p1:inst-esrc-return
  return stamped;
  // @cpt-end:cpt-frontx-algo-template-sources-entry-registering-source:p1:inst-esrc-return
}

export interface InventoryError {
  message: string;
}

export type InventoryResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: InventoryError };

// Port contracts the CONTENT store and metadata INDEX satisfy — the injection
// site `TemplateInventory` depends on these shapes, not on the concrete
// in-memory `InventoryStore`/`InventoryIndex` classes, so a real fs-backed
// adapter (packages/cli/src/adapters/fs-*.ts) can be substituted without any
// change to flow orchestration (Dependency Inversion; adapters implement the
// port, IO stays out of pure logic).
export interface ContentStorePort {
  write(name: string, content: string): void;
  replace(name: string, content: string): void;
  read(name: string): string | undefined;
  has(name: string): boolean;
  remove(name: string): void;
}

export interface InventoryIndexPort {
  record(entry: InventoryEntry): void;
  lookup(name: string): InventoryEntry | undefined;
  update(name: string, patch: Partial<InventoryEntry>): void;
  remove(name: string): void;
  all(): InventoryEntry[];
  getState(name: string): InventoryState;
  toJSON(): string;
}
