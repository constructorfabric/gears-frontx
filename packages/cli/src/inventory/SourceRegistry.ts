// @cpt-state:cpt-frontx-state-template-sources-registration:p1
import type { InventoryEntry } from './types';

/** A registered template source: a repository at one ref. */
export interface SourceRegistration {
  /** Source identity `host:owner/repo`. */
  name: string;
  ref: string;
  /** Commit the source last resolved to; absent while never refreshed. */
  lastResolvedCommit?: string;
  /**
   * Identities of the members the last completed scan found at
   * `lastResolvedCommit`. Absent while never refreshed, and in a registration
   * recorded without it, where the members are unknown.
   */
  lastMembers?: string[];
}

/** Storage seam for source registrations, kept in registration order. */
export interface SourceRegistryPort {
  lookup(name: string): SourceRegistration | undefined;
  /** Adds a registration, or replaces the one with the same identity in place. */
  record(registration: SourceRegistration): void;
  remove(name: string): void;
  all(): SourceRegistration[];
}

/** In-memory registry, used by tests; the filesystem adapter persists the same shape. */
export class SourceRegistry implements SourceRegistryPort {
  private readonly registrations = new Map<string, SourceRegistration>();

  lookup(name: string): SourceRegistration | undefined {
    return this.registrations.get(name);
  }

  record(registration: SourceRegistration): void {
    this.registrations.set(registration.name, { ...registration });
  }

  remove(name: string): void {
    this.registrations.delete(name);
  }

  all(): SourceRegistration[] {
    return Array.from(this.registrations.values(), (r) => ({ ...r }));
  }
}

/** Inventory entries whose registering source is the given identity. */
export function entriesRegisteredBy(entries: InventoryEntry[], sourceName: string): InventoryEntry[] {
  return entries.filter((entry) => entry.registeringSource === sourceName);
}
