// @cpt-flow:cpt-frontx-flow-template-sources-add:p1
// @cpt-flow:cpt-frontx-flow-template-sources-list:p1
// @cpt-flow:cpt-frontx-flow-template-sources-remove:p1
// @cpt-state:cpt-frontx-state-template-sources-registration:p1
import { parseSourceSpec } from '../spec-parser/parse';
import { entriesRegisteredBy } from '../inventory/SourceRegistry';
import type { SourceRegistryPort } from '../inventory/SourceRegistry';
import type { TemplateInventory } from '../inventory/TemplateInventory';

export interface SourceCommandResult {
  ok: boolean;
  message: string;
}

const REFRESH_HINT = 'Run "frontx source refresh" to fetch its templates.';

/** Registers a source address `host:owner/repo@ref`, or repins a registered repository. */
export function sourceAddCommand(address: string, registry: SourceRegistryPort): SourceCommandResult {
  // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-parse
  const parsed = parseSourceSpec(address);
  // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-parse
  // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-parse-check
  const subtreeError =
    parsed.ok && parsed.value.subtree !== undefined
      ? `A source address names a repository and carries no subtree, but "${address}" has "//${parsed.value.subtree}". ` +
        'Expected format: host:owner/repo@ref (e.g. github:acme/templates@main).'
      : undefined;
  if (!parsed.ok || subtreeError !== undefined) {
    // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-parse-reject
    return { ok: false, message: parsed.ok ? (subtreeError as string) : parsed.error.message };
    // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-parse-reject
  }
  // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-parse-check

  // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-identity
  const { host, owner, repo, ref } = parsed.value;
  const name = `${host}:${owner}/${repo}`;
  // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-identity

  // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-lookup
  const existing = registry.lookup(name);
  // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-lookup

  // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-registered-check
  if (existing) {
    // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-repin
    // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-repin-never
    // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-repin-refreshed
    // The spread keeps the last resolved commit when there is one.
    registry.record({ ...existing, ref });
    // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-repin-refreshed
    // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-repin-never
    // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-repin
    // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-repin-return
    return {
      ok: true,
      message: `Updated source ${name}: ref changed from ${existing.ref} to ${ref}. ${REFRESH_HINT}`,
    };
    // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-repin-return
  }
  // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-registered-check

  // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-record
  // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-added
  registry.record({ name, ref });
  // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-added
  // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-record

  // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-return
  return { ok: true, message: `Registered source ${name} at ref ${ref}. ${REFRESH_HINT}` };
  // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-return
}

/** Lists the registered sources, as text or as one JSON record per source. */
export function sourceListCommand(registry: SourceRegistryPort, json: boolean): SourceCommandResult {
  // @cpt-begin:cpt-frontx-flow-template-sources-list:p1:inst-slist-read
  const sources = registry.all();
  // @cpt-end:cpt-frontx-flow-template-sources-list:p1:inst-slist-read

  // @cpt-begin:cpt-frontx-flow-template-sources-list:p1:inst-slist-empty-check
  if (sources.length === 0) {
    // @cpt-begin:cpt-frontx-flow-template-sources-list:p1:inst-slist-empty-return
    return { ok: true, message: json ? '[]' : 'No source is registered.' };
    // @cpt-end:cpt-frontx-flow-template-sources-list:p1:inst-slist-empty-return
  }
  // @cpt-end:cpt-frontx-flow-template-sources-list:p1:inst-slist-empty-check

  // @cpt-begin:cpt-frontx-flow-template-sources-list:p1:inst-slist-format-machine
  if (json) {
    const records = sources.map((s) => ({
      name: s.name,
      ref: s.ref,
      ...(s.lastResolvedCommit !== undefined ? { lastResolvedCommit: s.lastResolvedCommit } : {}),
    }));
    return { ok: true, message: JSON.stringify(records, null, 2) };
  }
  // @cpt-end:cpt-frontx-flow-template-sources-list:p1:inst-slist-format-machine

  // @cpt-begin:cpt-frontx-flow-template-sources-list:p1:inst-slist-format
  const lines = sources.map(
    (s) => `${s.name}  ref ${s.ref}  ${s.lastResolvedCommit !== undefined ? `last resolved ${s.lastResolvedCommit}` : 'never refreshed'}`,
  );
  // @cpt-end:cpt-frontx-flow-template-sources-list:p1:inst-slist-format
  // @cpt-begin:cpt-frontx-flow-template-sources-list:p1:inst-slist-return
  return { ok: true, message: lines.join('\n') };
  // @cpt-end:cpt-frontx-flow-template-sources-list:p1:inst-slist-return
}

/** Removes a source registration; the templates it registered stay and are listed. */
export async function sourceRemoveCommand(
  name: string,
  registry: SourceRegistryPort,
  inventory: TemplateInventory,
): Promise<SourceCommandResult> {
  // @cpt-begin:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-lookup
  const existing = registry.lookup(name);
  // @cpt-end:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-lookup
  // @cpt-begin:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-unknown-check
  if (!existing) {
    // @cpt-begin:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-unknown
    return { ok: false, message: `Unknown source "${name}". Run "frontx source list" to see the registered sources.` };
    // @cpt-end:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-unknown
  }
  // @cpt-end:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-unknown-check

  // @cpt-begin:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-collect
  const kept = entriesRegisteredBy(await inventory.list(), name).map((e) => e.name);
  // @cpt-end:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-collect

  // @cpt-begin:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-deregister
  // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-removed-never
  // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-removed-refreshed
  registry.remove(name);
  // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-removed-refreshed
  // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-removed-never
  // @cpt-end:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-deregister

  // @cpt-begin:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-return
  const keptNote = kept.length > 0 ? ` Kept the templates it registered: ${kept.join(', ')}.` : '';
  return { ok: true, message: `Removed source ${name}.${keptNote}` };
  // @cpt-end:cpt-frontx-flow-template-sources-remove:p1:inst-sremove-return
}
