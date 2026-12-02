/**
 * Write rules for the shared store pair
 *
 * Types: the first definition under an identifier stands. Instances: the last
 * valid write stands. Both stores of a pair hold the same entity under every
 * identifier between any two calls, because the scratch store validates a
 * candidate without letting a failure reach the store the rest of the
 * package reads.
 *
 * Every function here does all its store reads and writes synchronously, so
 * calls on one pair never interleave and need no lock.
 *
 * @packageDocumentation
 */

import { Gts, GtsRefValidationMode, createJsonEntity, type JsonEntity } from '@globaltypesystem/gts-ts';
import { canonicalText, copyContent, cyrb53, deepCopyJson, sameContent } from './canonical';
import { FRONTX_DOMAIN_PATTERN, FRONTX_EXTENSION_PATTERN, FRONTX_SHARED_PROPERTY_PATTERN } from './constants';
import { keyName, type StoreLike, type StorePair, type WriterToken } from './store-pair';

// @cpt-algo:cpt-frontx-algo-gts-type-provider-schema-write:p1
// @cpt-algo:cpt-frontx-algo-gts-type-provider-instance-write:p1
// @cpt-algo:cpt-frontx-algo-gts-type-provider-mirror-restore:p1


/**
 * The reference check every validation asks of the library, except a lifecycle
 * hook action's at registration ({@link HOOK_ACTION_REFERENCE_CHECK}): a referenced
 * entity only has to be on the store, not valid. Every stored instance was validated
 * when it was written, but a type is not validated when it is registered. A
 * validity check would let one type the library rejects fail every entity that
 * lists it, and would validate a dispatch target's references again on every action.
 */
export const REFERENCE_CHECK = GtsRefValidationMode.AnyPresent;

/**
 * The reference check registration asks of a lifecycle hook action: none. The
 * action's type still decides what kind of entity each reference must name,
 * for example that a `mount_ext` action targets a domain, but not whether that
 * entity is on the store yet. The declaration's own validation still checks
 * each action against the base action type, so an action's `target` must be
 * on the store or be the declaration itself. Its payload may name an entity
 * registered after the declaration, such as an extension of the domain being
 * registered, since an extension registers only after its domain. The mediator
 * validates the action with {@link REFERENCE_CHECK} when it dispatches it.
 */
const HOOK_ACTION_REFERENCE_CHECK = GtsRefValidationMode.None;

export function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

/**
 * Identifiers a failed validation may have been missing, from facts the GTS
 * library provides and what the store holds: the entity itself when the store
 * holds none, and for an entity, the schema it names and the references the
 * library found in it (`JsonEntity.references`), keeping only what the library
 * reads as a non-wildcard identifier. The package reads nothing in the content itself.
 */
function missingIds(pair: StorePair, id: string, entity: JsonEntity | undefined): string[] {
  const { store } = pair;
  if (!entity) return [id];
  const wanted = entity.schemaId ? [entity.schemaId, ...entity.references] : [...entity.references];
  const missing = new Set<string>();
  for (const candidate of wanted) {
    // Only what the library reads as a concrete GTS identifier, never a wildcard pattern.
    const verdict = Gts.validateGtsID(candidate);
    if (verdict.valid && !verdict.is_wildcard && !store.get(candidate)) missing.add(candidate);
  }
  return [...missing];
}

/**
 * A failure reason that always names the store searched and says the failure
 * may be down to registration order or to a different store. The package
 * cannot tell which references a schema checks (only the library's validator
 * reads the reference keywords), so the hint is conditional and never depends on
 * finding something missing. When the structural checks do find something
 * missing, it is named too.
 *
 * @param subject.entity - the entity the failure is about, or undefined when the store holds none under `id`
 */
export function describeFailure(
  reason: string,
  pair: StorePair,
  subject: { id: string; entity?: JsonEntity }
): string {
  const missing = missingIds(pair, subject.id, subject.entity);
  return (
    `${reason}\nStore: ${keyName(pair)}` +
    (missing.length > 0 ? `\nNot found on this store: ${missing.join(', ')}.` : '') +
    '\nIf this refers to something that is not registered here, it may be registered later, ' +
    'or by a runtime on a different store.'
  );
}

function ordinalOf(token: WriterToken | undefined): string {
  return token ? String(token.ordinal) : 'unknown';
}

/** Key under which a warning is remembered: the identifier and the offered content. */
function reportKey(kind: 'schema' | 'instance', id: string, content: unknown): string {
  // A hash, not the text: the set lives as long as the realm and must not keep every offered definition.
  const text = canonicalText(content);
  return `${kind}\u0000${id}\u0000${text.ok ? cyrb53(text.text) : 'unrepresentable'}`;
}

/**
 * Write a definition into the pair if no definition is held under its identifier.
 * A later definition never replaces the first, and never throws: it is
 * reported once and dropped.
 *
 * @throws Error when the definition cannot be a stored type
 */
export function writeSchema(pair: StorePair, token: WriterToken, entity: JsonEntity): void {
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-refuse
  const offered = canonicalText(entity.content);
  if (!offered.ok) {
    throw new Error(
      `GTS schema '${entity.id || '(no identifier)'}' refused: its content is not representable as JSON (${offered.reason}).`
    );
  }
  // The library decides what a type identifier is and why an identifier is invalid.
  if (!Gts.isType(entity.id)) {
    throw new Error(
      `GTS schema refused: the GTS library does not read '${entity.id || '(no identifier)'}' as a type identifier.`
    );
  }
  const validity = Gts.validateGtsID(entity.id);
  if (!validity.valid) {
    throw new Error(`GTS schema refused: '${entity.id}' is not a valid GTS identifier: ${validity.error}`);
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-refuse

  const { store, scratch } = pair;
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-lookup
  const held = store.get(entity.id);
  // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-lookup

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-if-new
  if (!held) {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-register-both
    // The store keeps its own copy: a later change to the caller's object
    // must never reach a registered definition.
    const stored = createJsonEntity(deepCopyJson(entity.content));
    store.register(stored);
    scratch.register(stored);
    pair.writers.set(stored.id, token);
    // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-register-both
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-return-new
    return;
    // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-return-new
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-if-new

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-return-same
  if (sameContent(held.content, entity.content)) return;
  // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-return-same

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-warn-conflict
  const reported = reportKey('schema', entity.id, entity.content);
  if (!pair.reported.has(reported)) {
    pair.reported.add(reported);
    console.warn(
      `[gts-plugin] Type '${entity.id}' on store ${keyName(pair)} already has a definition; the offered one is ignored. ` +
        `Kept: registered by copy ${ordinalOf(pair.writers.get(held.id))}. Refused: offered by copy ${token.ordinal}.\n` +
        `Kept definition: ${safeStringify(held.content)}\n` +
        `Refused definition: ${safeStringify(entity.content)}\n` +
        'A changed definition needs a new type identifier. In development, a schema edited without a new identifier takes effect only after a full page reload.'
    );
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-warn-conflict
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-return-conflict
  // Nothing written, nothing thrown: the first definition stands.
  // @cpt-end:cpt-frontx-algo-gts-type-provider-schema-write:p1:inst-sw-return-conflict
}

/**
 * Put the scratch store back in step with the store after a candidate failed
 * validation in it.
 */
// @cpt-begin:cpt-frontx-algo-gts-type-provider-mirror-restore:p1:inst-mr-restore-held
export function restoreMirror(pair: StorePair, candidateId: string): void {
  const heldEntity = pair.store.get(candidateId);
  if (heldEntity) {
    // Writing the candidate into the scratch store replaced exactly this entry.
    pair.scratch.register(heldEntity);
    return;
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-mirror-restore:p1:inst-mr-restore-held
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-mirror-restore:p1:inst-mr-remove
  // The store holds nothing under a new identifier, so removing the candidate
  // from the scratch store leaves it mirroring the store again.
  pair.scratch.unregister(candidateId);
  // @cpt-end:cpt-frontx-algo-gts-type-provider-mirror-restore:p1:inst-mr-remove
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-mirror-restore:p1:inst-mr-budget
  // Restoring touches one entry, whatever the store holds.
  // rejected-candidate-budget.test.ts holds the whole rejected call to 50 ms.
  // @cpt-end:cpt-frontx-algo-gts-type-provider-mirror-restore:p1:inst-mr-budget
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-mirror-restore:p1:inst-mr-return
  // The mirror is restored before the caller raises its error.
  // @cpt-end:cpt-frontx-algo-gts-type-provider-mirror-restore:p1:inst-mr-return
}

/** The reason a validation failed, or undefined when it passed; a throw is a failure too. */
function failureOf(validate: () => string | undefined): string | undefined {
  try {
    return validate();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

// @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-raise
function raiseInvalid(pair: StorePair, entity: JsonEntity, failure: string): never {
  const id = entity.id;
  const schema = entity.schemaId ? pair.store.get(entity.schemaId) : undefined;
  throw new Error(
    `GTS validation failed for instance '${id || '(anonymous)'}'\n` +
      `Reason: ${describeFailure(failure, pair, { id, entity })}\n` +
      `Instance: ${safeStringify(entity.content)}\n` +
      `Schema: ${schema ? safeStringify(schema.content) : '(schema not resolved)'}`
  );
}
// @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-raise

// @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-hook-actions
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Why one hook action fails its own type, or undefined when it passes. */
function actionFailure(scratch: StoreLike, action: unknown): string | undefined {
  // The library reads the action's type from its `type` field, as for an anonymous instance.
  const wrapped = createJsonEntity(action);
  const typeId = wrapped.schemaId;
  if (!typeId) return 'the GTS library found no type identifier in this action';
  const result = scratch.validateTransientInstance(wrapped.content, typeId, null, HOOK_ACTION_REFERENCE_CHECK);
  if (result.ok) return undefined;
  return `its type '${typeId}' refuses it: ${result.error || 'unknown validation error'}`;
}

/**
 * Why the first lifecycle hook action of a domain or an extension fails its
 * own type, or undefined when every action passes or the candidate is neither.
 *
 * The candidate's own schema checks a hook action only against the base action
 * type, which accepts a domain or an extension as a target. Each action's own
 * type is narrower: `mount_ext`, for one, targets a domain only. Without this
 * check such an action would fail only when the mediator dispatches it, which
 * can leave the hook's chain half done.
 *
 * Checks each action's type and shape, including the kind of entity each
 * reference names, but not that the named entity is registered
 * ({@link HOOK_ACTION_REFERENCE_CHECK}), so an action's payload may name an
 * entity registered after the candidate. The candidate's own schema still
 * requires each action's `target` to be on the store or to be the candidate
 * itself. The library decides whether
 * the candidate is a domain or an extension; the walk over the hooks and each
 * chain's `next` and `fallback` links reads no identifier.
 */
function hookActionFailure(scratch: StoreLike, entity: JsonEntity): string | undefined {
  const isDeclaration =
    Gts.matchIDPattern(entity.id, FRONTX_DOMAIN_PATTERN).match ||
    Gts.matchIDPattern(entity.id, FRONTX_EXTENSION_PATTERN).match;
  if (!isDeclaration || !isRecord(entity.content)) return undefined;
  const hooks = entity.content.lifecycle;
  if (!Array.isArray(hooks)) return undefined;

  for (const [index, hook] of hooks.entries()) {
    if (!isRecord(hook)) continue;
    // Depth first in dispatch order: an action, then its `next` chain, then its `fallback` chain.
    const pending: Array<{ chain: unknown; path: string }> = [
      { chain: hook.actions_chain, path: `lifecycle[${index}].actions_chain` },
    ];
    const seen = new Set<unknown>();
    while (pending.length > 0) {
      const { chain, path } = pending.pop()!;
      if (!isRecord(chain) || seen.has(chain)) continue;
      seen.add(chain);
      const failure = failureOf(() => actionFailure(scratch, chain.action));
      if (failure !== undefined) return `the lifecycle hook action at ${path}.action fails: ${failure}`;
      pending.push({ chain: chain.fallback, path: `${path}.fallback` });
      pending.push({ chain: chain.next, path: `${path}.next` });
    }
  }
  return undefined;
}
// @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-hook-actions

/**
 * Validate an instance against the pair's current state, then write it,
 * replacing what the store held under its identifier. An anonymous instance
 * is only validated. A domain or an extension is written only when every
 * action in its lifecycle hooks also validates against the action's own type.
 *
 * With `options.replace === false` an identifier that is already held is not
 * replaced: the same content is a no-op and different content throws.
 *
 * @throws Error when validation fails or a no-replace write meets different
 * content; the store is then exactly as it was
 */
export function writeInstance(
  pair: StorePair,
  token: WriterToken,
  entity: JsonEntity,
  options?: { replace?: boolean }
): void {
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-read
  const { store, scratch } = pair;
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-read
  const id = entity.id;
  const held = id === '' ? undefined : store.get(id);

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-refuse-type
  // Content without a $schema is classified as an instance by the library, even
  // under a type identifier. Writing it would replace a registered definition,
  // which must never change, so refuse before anything is touched.
  if (Gts.isType(id) || held?.isSchema) {
    throw new Error(
      `GTS instance '${id}' refused: the GTS library reads it as a type identifier, or the store holds a type under it, ` +
        'and an instance cannot be written under it.\n' +
        `Store: ${keyName(pair)}`
    );
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-refuse-type

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-no-replace
  // With `replace: false` an identifier already held is never written over:
  // the same content is a no-op, different content is refused. Nothing has been
  // touched yet, so the store stays as it was.
  if (options?.replace === false && held) {
    if (sameContent(held.content, entity.content)) return;
    throw new Error(
      `GTS instance '${id}' refused: it is already registered with different content and this registration does not replace.\n` +
        `Store: ${keyName(pair)}`
    );
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-no-replace

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-anonymous
  if (id === '') {
    // The library stores no instance without an identifier. An anonymous
    // payload is validated against the store and never written; nothing reads
    // one back. A transient result carries no `valid` flag, so `ok` is the verdict.
    const typeId = entity.schemaId;
    if (!typeId) {
      // Without a type identifier the library's answer would carry an empty reason.
      raiseInvalid(
        pair,
        entity,
        'the GTS library found no type identifier in this anonymous instance; an action payload names its type in its `type` field'
      );
    }
    const failure = failureOf(() => {
      const result = store.validateTransientInstance(entity.content, typeId, null, REFERENCE_CHECK);
      return result.ok ? undefined : (result.error || 'unknown validation error');
    });
    if (failure !== undefined) raiseInvalid(pair, entity, failure);
    return;
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-anonymous

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-validate
  // Validation runs even when the content equals what is held: the verdict
  // always comes from the library, never from an earlier call.
  let failure = failureOf(() => {
    scratch.register(entity);
    const result = scratch.validateInstance(id, REFERENCE_CHECK);
    if (result.ok && result.valid) return undefined;
    return result.ok ? 'schema validation returned invalid' : (result.error || 'unknown validation error');
  });
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-validate

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-hook-actions
  // The scratch store holds the candidate at this point, so a hook action may
  // name the domain or extension being registered.
  if (failure === undefined) failure = failureOf(() => hookActionFailure(scratch, entity));
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-hook-actions

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-if-invalid
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-type-closure:p1:inst-tc-return
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-manifest-entry-types:p1:inst-me-if-invalid
  if (failure !== undefined) {
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-restore
    restoreMirror(pair, id);
    // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-restore
    // @cpt-begin:cpt-frontx-algo-gts-type-provider-manifest-entry-types:p1:inst-me-reject
    raiseInvalid(pair, entity, failure);
    // @cpt-end:cpt-frontx-algo-gts-type-provider-manifest-entry-types:p1:inst-me-reject
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-manifest-entry-types:p1:inst-me-if-invalid
  // @cpt-end:cpt-frontx-algo-gts-type-provider-type-closure:p1:inst-tc-return
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-if-invalid

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-return-same
  if (held && sameContent(held.content, entity.content)) {
    // The scratch store holds the offered object; put back what the store holds.
    scratch.register(held);
    return;
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-return-same

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-warn-replace
  const writer = pair.writers.get(id);
  if (held && !Gts.matchIDPattern(id, FRONTX_SHARED_PROPERTY_PATTERN).match && writer && writer !== token) {
    const reported = reportKey('instance', id, entity.content);
    if (!pair.reported.has(reported)) {
      pair.reported.add(reported);
      console.warn(
        `[gts-plugin] Instance '${id}' on store ${keyName(pair)} written by copy ${writer.ordinal} is replaced with different content by copy ${token.ordinal}.`
      );
    }
  }
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-warn-replace

  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-commit
  // Both stores take the same copy and neither holds the caller's object: a
  // later change to that object must never reach a stored instance. Content
  // that is not JSON cannot be copied and is kept as given; it never compares
  // equal either.
  const copy = copyContent(entity.content);
  const candidate = copy === entity.content ? entity : createJsonEntity(copy);
  store.register(candidate);
  scratch.register(candidate);
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-manifest-entry-types:p1:inst-me-return
  pair.writers.set(id, token);
  // @cpt-end:cpt-frontx-algo-gts-type-provider-manifest-entry-types:p1:inst-me-return
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-commit
  // @cpt-begin:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-return
  // Both stores hold the same entities again.
  // @cpt-end:cpt-frontx-algo-gts-type-provider-instance-write:p1:inst-iw-return
}
