// @cpt-dod:cpt-frontx-dod-template-sources-register-and-list:p1
// @cpt-dod:cpt-frontx-dod-template-sources-refresh:p1
// @cpt-dod:cpt-frontx-dod-template-sources-remove:p1
// @cpt-flow:cpt-frontx-flow-template-sources-add:p1
// @cpt-flow:cpt-frontx-flow-template-sources-list:p1
// @cpt-flow:cpt-frontx-flow-template-sources-remove:p1
// @cpt-flow:cpt-frontx-flow-template-sources-refresh:p1
// @cpt-flow:cpt-frontx-flow-template-sources-remove-with-templates:p1
// @cpt-algo:cpt-frontx-algo-template-sources-register-members:p1
// @cpt-algo:cpt-frontx-algo-template-sources-unchanged-noop:p1
// @cpt-algo:cpt-frontx-algo-template-sources-left-source:p1
// @cpt-algo:cpt-frontx-algo-template-sources-overlap-different-address:p1
// @cpt-algo:cpt-frontx-algo-template-sources-overlap-direct-left-alone:p1
// @cpt-state:cpt-frontx-state-template-sources-registration:p1
import { readBundleFiles } from '../bundle/envelope';
import { MANIFEST_FILENAME } from '../manifest/types';
import { readManifestFromContent } from '../manifest/validate-contract';
import { formatTemplateAddress, parseSourceSpec } from '../spec-parser/parse';
import { entriesRegisteredBy } from '../inventory/SourceRegistry';
import type { SourceRegistration, SourceRegistryPort } from '../inventory/SourceRegistry';
import type { TemplateInventory } from '../inventory/TemplateInventory';
import { resolveRefToCommit } from '../resolver/commit';
import { buildFetchUrl, resolveToInventory } from '../resolver/resolve';
import { fetchAndScanMembers } from '../resolver/scan-members';
import type { FetchFn } from '../resolver/types';
import type { StructuredRef } from '../spec-parser/types';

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
    // @cpt-begin:cpt-frontx-flow-template-sources-add:p1:inst-sadd-same-ref
    if (existing.ref === ref) {
      return {
        ok: true,
        message: `Source ${name} is already registered at ref ${ref}; nothing changed. ${REFRESH_HINT}`,
      };
    }
    // @cpt-end:cpt-frontx-flow-template-sources-add:p1:inst-sadd-same-ref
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

/** Removes a source registration and uninstalls the templates that source registered, and no other. */
export async function sourceRemoveWithTemplatesCommand(
  name: string,
  registry: SourceRegistryPort,
  inventory: TemplateInventory,
): Promise<SourceCommandResult> {
  // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-lookup
  const existing = registry.lookup(name);
  // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-lookup
  // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-unknown-check
  if (!existing) {
    // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-unknown
    return { ok: false, message: `Unknown source "${name}". Run "frontx source list" to see the registered sources.` };
    // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-unknown
  }
  // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-unknown-check

  // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-collect
  const collected = entriesRegisteredBy(await inventory.list(), name).map((e) => e.name);
  // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-collect

  const referrers = new Set<string>();
  // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-each
  for (const entryName of collected) {
    // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-uninstall
    const uninstalled = await inventory.uninstall(entryName);
    if (!uninstalled.ok) {
      return { ok: false, message: `Could not uninstall "${entryName}": ${uninstalled.error.message} The source ${name} was not removed.` };
    }
    uninstalled.value.referencedBy.forEach((referrer) => referrers.add(referrer));
    // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-uninstall
  }
  // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-each

  // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-deregister
  registry.remove(name);
  // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-deregister

  // @cpt-begin:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-return
  // A referrer that was itself uninstalled by this removal is no longer installed.
  const remaining = [...referrers].filter((referrer) => !collected.includes(referrer));
  const uninstalledNote = collected.length > 0 ? ` Uninstalled the templates it registered: ${collected.join(', ')}.` : '';
  const referrerNote =
    remaining.length > 0
      ? ` Installed templates that referenced them: ${remaining.join(', ')}. They were left in place.`
      : '';
  return { ok: true, message: `Removed source ${name}.${uninstalledNote}${referrerNote}` };
  // @cpt-end:cpt-frontx-flow-template-sources-remove-with-templates:p1:inst-swt-return
}

// --- refresh ---

/** A member a refresh did not register, as reported in `skipped`. */
export interface SkippedMember {
  /** The template identity, when the member's manifest declares one. */
  name?: string;
  /** The member address `host:owner/repo[//<subtree>]@<commit>`. */
  address: string;
  /** The description the member's manifest declares, when the file could be read and declares one. */
  description?: string;
  /** The source address of the inventory entry already holding the identity, for a different-address skip. */
  heldFrom?: string;
  reason: string;
}

/** The outcome of refreshing one source, as reported in the human output and in `--json`. */
export interface SourceRefreshReport {
  name: string;
  ref: string;
  /** Absent when the source failed. */
  commit?: string;
  status: 'refreshed' | 'unchanged' | 'failed';
  /** Members registered, with the address each was registered at. */
  registered: { name: string; source: string }[];
  skipped: SkippedMember[];
  leftAlone: string[];
  leftSource: string[];
  /** How many members the scan found; zero when the source was not scanned. */
  found: number;
  /** The resolution, fetch or scan error of a failed source. */
  error?: string;
}

export interface SourceRefreshResult extends SourceCommandResult {
  /** True when `message` is the per-source report (printed to stdout even when a source failed). */
  reported?: boolean;
}

/** Memoizes the injected fetch so the scan and every member share one acquisition per address. */
function memoizeFetch(fetchFn: FetchFn): FetchFn {
  const cache = new Map<string, Promise<string>>();
  return (url: string) => {
    let hit = cache.get(url);
    if (hit === undefined) {
      hit = fetchFn(url);
      cache.set(url, hit);
    }
    return hit;
  };
}

interface RegisterMembersResult {
  registered: { name: string; source: string }[];
  skipped: SkippedMember[];
  leftAlone: string[];
  /** Every identity a current member declares, whatever its outcome. */
  declared: Set<string>;
  /** The addresses, without a ref, of the members that could not be resolved. */
  unresolved: Set<string>;
}

/**
 * What an unresolved member's manifest file declares, read as plain JSON from
 * the acquired repository: the identity and the description, each when present.
 */
async function readDeclaration(memberRef: StructuredRef, fetchFn: FetchFn): Promise<Pick<SkippedMember, 'name' | 'description'>> {
  try {
    const files = readBundleFiles(await fetchFn(buildFetchUrl(memberRef)));
    const manifestPath = memberRef.subtree === undefined ? MANIFEST_FILENAME : `${memberRef.subtree}/${MANIFEST_FILENAME}`;
    const text = files?.[manifestPath];
    if (typeof text !== 'string') return {};
    const declared = JSON.parse(text) as { name?: unknown; description?: unknown };
    if (typeof declared !== 'object' || declared === null) return {};
    return {
      ...(typeof declared.name === 'string' && declared.name !== '' ? { name: declared.name } : {}),
      ...(typeof declared.description === 'string' ? { description: declared.description } : {}),
    };
  } catch {
    return {};
  }
}

/** The description a resolved member's manifest declares, when it declares one. */
function declaredDescription(content: string): Pick<SkippedMember, 'description'> {
  const manifest = readManifestFromContent(content);
  return manifest.ok && typeof manifest.manifest.description === 'string'
    ? { description: manifest.manifest.description }
    : {};
}

/**
 * cpt-frontx-algo-template-sources-register-members — resolves each member at
 * the commit through the shared resolver, applies the refresh overlap rules,
 * and registers it through the install path.
 */
async function registerMembers(
  sourceName: string,
  source: Pick<StructuredRef, 'host' | 'owner' | 'repo'>,
  commit: string,
  members: string[],
  inventory: TemplateInventory,
  fetchFn: FetchFn,
  now: Date,
): Promise<RegisterMembersResult> {
  const result: RegisterMembersResult = {
    registered: [],
    skipped: [],
    leftAlone: [],
    declared: new Set(),
    unresolved: new Set(),
  };
  // The member address (with the commit) that first declared each identity in this refresh.
  const declaredBy = new Map<string, string>();
  // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-each
  for (const subtree of members) {
    // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-address
    const memberRef: StructuredRef = { ...source, ...(subtree === '' ? {} : { subtree }), ref: commit };
    const address = formatTemplateAddress(memberRef);
    const spec = `${address}@${commit}`;
    // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-address

    // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-resolve
    const resolved = await resolveToInventory(memberRef, fetchFn);
    // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-resolve
    // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-unresolved
    if (!resolved.ok) {
      // Reported as skipped only: an entry this source registered from the
      // same address is not reported as having left the source.
      result.unresolved.add(address);
      result.skipped.push({ ...(await readDeclaration(memberRef, fetchFn)), address: spec, reason: resolved.error.message });
      continue;
    }
    // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-unresolved
    const identity = resolved.value.name;

    // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-duplicate
    // Two members of one repository declaring one identity: the first in scan
    // order is the one registered, so a refresh never moves the template
    // between them.
    const firstDeclarer = declaredBy.get(identity);
    if (firstDeclarer !== undefined) {
      result.skipped.push({
        name: identity,
        address: spec,
        ...declaredDescription(resolved.value.content),
        reason:
          `Template identity "${identity}" is already declared by ${firstDeclarer} in this refresh of ${sourceName}, ` +
          `so ${spec} was not registered: the first member in scan order is registered.`,
      });
      continue;
    }
    declaredBy.set(identity, spec);
    result.declared.add(identity);
    // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-duplicate

    // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-overlap
    const occupant = inventory.lookup(identity);
    const occupantAddress = occupant === undefined ? undefined : parseSourceSpec(occupant.source);
    const sameAddress = occupantAddress?.ok === true && formatTemplateAddress(occupantAddress.value) === address;
    // @cpt-begin:cpt-frontx-algo-template-sources-overlap-direct-left-alone:p1:inst-ovl-direct-check
    const directlyInstalled = occupant !== undefined && occupant.registeringSource === undefined && sameAddress;
    // @cpt-end:cpt-frontx-algo-template-sources-overlap-direct-left-alone:p1:inst-ovl-direct-check
    // @cpt-begin:cpt-frontx-algo-template-sources-overlap-different-address:p1:inst-ovl-addr-check
    // Held from a different address by anything other than this source. An
    // entry this source registered from another member address is a template
    // that moved within the source, and the install path re-registers it.
    const heldElsewhere = occupant !== undefined && !sameAddress && occupant.registeringSource !== sourceName;
    // @cpt-end:cpt-frontx-algo-template-sources-overlap-different-address:p1:inst-ovl-addr-check
    // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-overlap
    // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-skipped
    if (directlyInstalled) {
      // @cpt-begin:cpt-frontx-algo-template-sources-overlap-direct-left-alone:p1:inst-ovl-direct-leave
      // @cpt-begin:cpt-frontx-algo-template-sources-overlap-direct-left-alone:p1:inst-ovl-direct-report
      result.leftAlone.push(identity);
      continue;
      // @cpt-end:cpt-frontx-algo-template-sources-overlap-direct-left-alone:p1:inst-ovl-direct-report
      // @cpt-end:cpt-frontx-algo-template-sources-overlap-direct-left-alone:p1:inst-ovl-direct-leave
    }
    if (heldElsewhere) {
      // @cpt-begin:cpt-frontx-algo-template-sources-overlap-different-address:p1:inst-ovl-addr-skip
      // @cpt-begin:cpt-frontx-algo-template-sources-overlap-different-address:p1:inst-ovl-addr-report
      // The template registered first wins; the reason names the remedy that
      // hands the identity to this source.
      result.skipped.push({
        name: identity,
        address: spec,
        ...declaredDescription(resolved.value.content),
        heldFrom: occupant.source,
        reason:
          `Template identity "${identity}" is already installed from "${occupant.source}", so ${spec} was not registered. ` +
          `To register it from ${sourceName}, uninstall it with "frontx uninstall ${identity}" and refresh the source.`,
      });
      continue;
      // @cpt-end:cpt-frontx-algo-template-sources-overlap-different-address:p1:inst-ovl-addr-report
      // @cpt-end:cpt-frontx-algo-template-sources-overlap-different-address:p1:inst-ovl-addr-skip
    }
    // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-skipped

    // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-current
    // An entry this source registered from the member's address at this commit
    // is already current: it is left as it is and reported nowhere.
    if (occupant !== undefined && occupant.registeringSource === sourceName && occupant.source === spec) continue;
    // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-current

    // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-record
    const installed = await inventory.install(spec, fetchFn, { registeringSource: sourceName, now });
    if (!installed.ok) {
      // The install path still refuses an identity that nests with an
      // installed one; that refusal is the skip reason.
      result.skipped.push({
        name: identity,
        address: spec,
        ...declaredDescription(resolved.value.content),
        reason: installed.error.message,
      });
      continue;
    }
    // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-record
    result.registered.push({ name: identity, source: spec });
  }
  // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-each
  // @cpt-begin:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-return
  return result;
  // @cpt-end:cpt-frontx-algo-template-sources-register-members:p1:inst-reg-return
}

/** Refreshes one registered source; never throws, a failure is the report's `failed` status. */
async function refreshSource(
  name: string,
  registry: SourceRegistryPort,
  inventory: TemplateInventory,
  fetchFn: FetchFn,
  now: Date,
): Promise<SourceRefreshReport> {
  const registration = registry.lookup(name) as NonNullable<ReturnType<SourceRegistryPort['lookup']>>;
  const base = { name, ref: registration.ref };
  const failed = (error: string): SourceRefreshReport => ({
    ...base,
    status: 'failed',
    registered: [],
    skipped: [],
    leftAlone: [],
    leftSource: [],
    found: 0,
    error,
  });

  const parsed = parseSourceSpec(`${name}@${registration.ref}`);
  if (!parsed.ok) return failed(parsed.error.message);
  const source = { host: parsed.value.host, owner: parsed.value.owner, repo: parsed.value.repo };

  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-resolve
  const resolved = await resolveRefToCommit({ ...source, ref: registration.ref }, fetchFn);
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-resolve
  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-failed
  if (!resolved.ok) {
    // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-fail-never
    // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-fail-refreshed
    // The registration is left as it is.
    return failed(resolved.message);
    // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-fail-refreshed
    // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-fail-never
  }
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-failed
  const commit = resolved.commit;

  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-unchanged
  // @cpt-begin:cpt-frontx-algo-template-sources-unchanged-noop:p1:inst-noop-check
  if (commit === registration.lastResolvedCommit && everyMemberHeld(registration, inventory)) {
    // @cpt-begin:cpt-frontx-algo-template-sources-unchanged-noop:p1:inst-noop-skip
    // @cpt-begin:cpt-frontx-algo-template-sources-unchanged-noop:p1:inst-noop-return
    // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-unchanged
    // Nothing is fetched, registered or recorded: the report only says so.
    return { ...base, commit, status: 'unchanged', registered: [], skipped: [], leftAlone: [], leftSource: [], found: 0 };
    // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-unchanged
    // @cpt-end:cpt-frontx-algo-template-sources-unchanged-noop:p1:inst-noop-return
    // @cpt-end:cpt-frontx-algo-template-sources-unchanged-noop:p1:inst-noop-skip
  }
  // @cpt-end:cpt-frontx-algo-template-sources-unchanged-noop:p1:inst-noop-check
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-unchanged

  const shared = memoizeFetch(fetchFn);
  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-scan
  const scanned = await fetchAndScanMembers({ ...source, ref: commit }, shared);
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-scan
  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-scan-failed
  if (!scanned.ok) {
    // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-fail-never
    // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-fail-refreshed
    // The registration is left as it is.
    return failed(scanned.message);
    // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-fail-refreshed
    // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-fail-never
  }
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-scan-failed

  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-register
  const outcome = await registerMembers(name, source, commit, scanned.members, inventory, shared, now);
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-register

  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-left
  const leftSource = await collectLeftSource(name, outcome.declared, outcome.unresolved, inventory);
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-left

  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-record-commit
  // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-first-refresh
  // @cpt-begin:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-changed
  registry.record({ ...registration, lastResolvedCommit: commit, lastMembers: [...outcome.declared] });
  // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-refresh-changed
  // @cpt-end:cpt-frontx-state-template-sources-registration:p1:inst-state-first-refresh
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-record-commit

  return {
    ...base,
    commit,
    status: 'refreshed',
    registered: outcome.registered,
    skipped: outcome.skipped,
    leftAlone: outcome.leftAlone,
    leftSource,
    found: scanned.members.length,
  };
}

/**
 * Whether the members the source's last completed scan found at its last
 * resolved commit are known, and each has an entry in the inventory, whoever
 * registered it.
 */
function everyMemberHeld(registration: SourceRegistration, inventory: TemplateInventory): boolean {
  return (
    registration.lastMembers !== undefined &&
    registration.lastMembers.every((identity) => inventory.lookup(identity) !== undefined)
  );
}

/**
 * cpt-frontx-algo-template-sources-left-source — the entries the source
 * registered earlier whose identity no current member declares, other than an
 * entry registered from the address of a member that could not be resolved.
 * They stay in the inventory unchanged; only their identities are reported.
 */
async function collectLeftSource(
  sourceName: string,
  declared: Set<string>,
  unresolved: Set<string>,
  inventory: TemplateInventory,
): Promise<string[]> {
  const left: string[] = [];
  // @cpt-begin:cpt-frontx-algo-template-sources-left-source:p1:inst-left-collect
  const registered = entriesRegisteredBy(await inventory.list(), sourceName);
  // @cpt-end:cpt-frontx-algo-template-sources-left-source:p1:inst-left-collect
  // @cpt-begin:cpt-frontx-algo-template-sources-left-source:p1:inst-left-each
  for (const entry of registered) {
    if (declared.has(entry.name)) continue;
    const entryAddress = parseSourceSpec(entry.source);
    if (entryAddress.ok && unresolved.has(formatTemplateAddress(entryAddress.value))) continue;
    // @cpt-begin:cpt-frontx-algo-template-sources-left-source:p1:inst-left-keep
    // @cpt-begin:cpt-frontx-algo-template-sources-left-source:p1:inst-left-report
    // The entry and its stored content are kept as they are; only its identity is reported.
    left.push(entry.name);
    // @cpt-end:cpt-frontx-algo-template-sources-left-source:p1:inst-left-report
    // @cpt-end:cpt-frontx-algo-template-sources-left-source:p1:inst-left-keep
  }
  // @cpt-end:cpt-frontx-algo-template-sources-left-source:p1:inst-left-each
  // @cpt-begin:cpt-frontx-algo-template-sources-left-source:p1:inst-left-return
  return left;
  // @cpt-end:cpt-frontx-algo-template-sources-left-source:p1:inst-left-return
}

function formatReport(report: SourceRefreshReport): string {
  if (report.status === 'failed') return `Failed: ${report.name} (ref ${report.ref}): ${report.error}`;
  if (report.status === 'unchanged') {
    return `Unchanged: ${report.name} (ref ${report.ref}) is already at commit ${report.commit}; nothing changed.`;
  }
  const lines = [`Refreshed ${report.name} (ref ${report.ref}) at commit ${report.commit}.`];
  report.registered.forEach((m) => lines.push(`  Registered ${m.name} from ${m.source}`));
  report.skipped.forEach((m) => lines.push(`  Skipped ${m.name ?? m.address}: ${m.reason}`));
  report.leftAlone.forEach((id) => lines.push(`  Left alone ${id}: installed directly`));
  report.leftSource.forEach((id) =>
    lines.push(`  Left the source ${id}: kept in the inventory; ${report.name} no longer publishes it`),
  );
  if (report.found === 0) lines.push('  No templates were found in the repository.');
  return lines.join('\n');
}

function jsonRecord(report: SourceRefreshReport): Record<string, unknown> {
  return {
    name: report.name,
    ref: report.ref,
    ...(report.commit !== undefined ? { commit: report.commit } : {}),
    status: report.status,
    registered: report.registered.map((m) => m.name),
    skipped: report.skipped,
    leftAlone: report.leftAlone,
    leftSource: report.leftSource,
    ...(report.error !== undefined ? { error: report.error } : {}),
  };
}

/** Refreshes the named source, or every registered source in registration order. */
export async function sourceRefreshCommand(
  name: string | undefined,
  json: boolean,
  registry: SourceRegistryPort,
  inventory: TemplateInventory,
  fetchFn: FetchFn,
  now: () => Date = () => new Date(),
): Promise<SourceRefreshResult> {
  let selected: string[];
  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-name-check
  if (name !== undefined) {
    // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-lookup
    const existing = registry.lookup(name);
    // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-lookup
    if (!existing) {
      // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-unknown
      return { ok: false, message: `Unknown source "${name}". Run "frontx source list" to see the registered sources.` };
      // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-unknown
    }
    // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-select-one
    selected = [existing.name];
    // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-select-one
  } else {
    // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-select-all
    selected = registry.all().map((r) => r.name);
    // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-select-all
  }
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-name-check

  const reports: SourceRefreshReport[] = [];
  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-each
  for (const sourceName of selected) {
    // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-report
    reports.push(await refreshSource(sourceName, registry, inventory, fetchFn, now()));
    // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-report
  }
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-each

  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-format
  const message = json
    ? JSON.stringify(reports.map(jsonRecord), null, 2)
    : reports.length === 0
      ? 'No source is registered.'
      : reports.map(formatReport).join('\n');
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-format
  // @cpt-begin:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-return
  return { ok: reports.every((r) => r.status !== 'failed'), message, reported: true };
  // @cpt-end:cpt-frontx-flow-template-sources-refresh:p1:inst-srefresh-return
}
