// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-payload-check:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-names:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-data-cap:p1
// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-namespace-owner:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-receiver-names:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-allowlist:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-kind-only:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-receiver-names:p1
// @cpt-dod:cpt-frontx-telemetry-dod-flow-events-allowlist:p1

// The receiver's three checks: the payload check, the namespace claim and the entry check. A
// client creates one set of state (claims and notice lists) and passes it to each check.
import type { BuildKind } from '../build-kind/kind';
import { dataBytes, JsonLikeBudgetError, MAX_DATA_BYTES, toJsonLike } from '../connectors/jsonLike';
import type { Inspector } from '../inspector/inspector';
import { FLOW_EVENT_NAMES, MAX_FLOW_STEPS } from '../flow/names';
import {
  ACTION_PERFORMED,
  DIALOG_CLOSED,
  DIALOG_OPENED,
  INTERACTION_EVENT_NAMES,
  isActionKind,
  isValidName,
  isValidNamespace,
  MAX_NAME_LENGTH,
} from '../interaction/names';
import type { TelemetryReportEntry, TelemetryReportPayload } from '../reporting/payload';
import { createNoticeKeys, pairKey, shortenQuoted, type NoticeKeys } from '../utils/noticeKeys';
import type { TelemetryLoggerService } from '../utils/logger';
import { MAX_CATALOG_VERSION_LENGTH } from '../utils/utils';

// A namespace follows the name rule without the dot, so its limit is the name's.
export const MAX_NAMESPACE_LENGTH = MAX_NAME_LENGTH;
export const MAX_ENTRY_ID_LENGTH = 256;
export const MAX_ENTRIES = 100;
export const MAX_EVENT_NAME_LENGTH = 128;
// The data cap, shared with the consent gate, which applies it again to every declared call's record.
export { MAX_DATA_BYTES };
// The longest catalog version a payload's declared entries are stamped with: the shell's own limit.
export { MAX_CATALOG_VERSION_LENGTH };
export const MAX_CLAIMS = 64;

// The copy of an entry's data stops after this many visited values. A JSON value takes at least
// one character and, past the first, a separator, so more than 1024 values serialize to more than
// 2048 bytes. The budget is twice that, which leaves room for values the copy visits but the JSON
// leaves out (an undefined property); any input over it is dropped as over the data cap.
export const COPY_NODE_BUDGET = 2 * 1024;

// Names a package-defined entry may carry: the dialog, action and error events and the eight flow
// events. Each is rebuilt from its field allowlist before the copy and the cap.
export const PACKAGE_DEFINED_NAMES: ReadonlySet<string> = new Set<string>([
  ...INTERACTION_EVENT_NAMES,
  ...FLOW_EVENT_NAMES,
]);

const FLOW_NAMES: ReadonlySet<string> = new Set<string>(FLOW_EVENT_NAMES);
const [, , FLOW_STEP_VALIDATION_FAILED, , FLOW_STEP_COMPLETED, , FLOW_COMPLETED] = FLOW_EVENT_NAMES;

// The protocol version this receiver supports, the one whose entries carry `generation`. Version 1 is
// the payload of a reporter whose entries carry none.
export const PROTOCOL_VERSION = 2 as const;

// The form of `crypto.randomUUID()`: lower-case hexadecimal in groups of 8, 4, 4, 4 and 12. A flow's
// attempt identity and a record identifier, the page reference, both have it.
const RECORD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;
}

export type AcceptedEntry = {
  kind: 'declared' | 'package';
  name: string;
  data?: Record<string, unknown>;
  time_produced: number;
  /** As the entry states it, whatever its value: the receipt compares it with the current one. */
  generation: unknown;
  /** The page reference the entry states, of the record identifier's form, or `null` for none. */
  page: string | null;
};

/** An accepted payload, with the number of entries its check read. */
export type CheckedPayload = TelemetryReportPayload & { count: number };

export type ReceiverChecksState = {
  shellNamespace: string | undefined;
  inspector: Pick<Inspector, 'notice'>;
  logger: Pick<TelemetryLoggerService, 'logError'>;
  /** Namespace to the entry identity that claimed it. */
  claims: Map<string, string>;
  notices: {
    longNamespace: NoticeKeys;
    longEntryId: NoticeKeys;
    shellClaim: NoticeKeys;
    claimLimit: NoticeKeys;
    taken: NoticeKeys;
    longName: NoticeKeys;
    oversize: NoticeKeys;
    version: NoticeKeys;
    longCatalogVersion: NoticeKeys;
  };
};

export function createReceiverChecksState(options: {
  shellNamespace: string | undefined;
  inspector: Pick<Inspector, 'notice'>;
  logger: Pick<TelemetryLoggerService, 'logError'>;
  buildKind: BuildKind;
}): ReceiverChecksState {
  const keys = () => createNoticeKeys(options.buildKind);
  return {
    shellNamespace: options.shellNamespace,
    inspector: options.inspector,
    logger: options.logger,
    claims: new Map(),
    notices: {
      longNamespace: keys(),
      longEntryId: keys(),
      shellClaim: keys(),
      claimLimit: keys(),
      taken: keys(),
      longName: keys(),
      oversize: keys(),
      version: keys(),
      longCatalogVersion: keys(),
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isReservedNamespace(namespace: string): boolean {
  return (
    namespace === 'frontx' ||
    namespace === 'page_view' ||
    namespace === 'session_start' ||
    namespace.startsWith('autocapture_')
  );
}

// @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1
export function checkPayload(
  value: unknown,
  state: ReceiverChecksState,
): CheckedPayload | undefined {
  let refusal: string | undefined;
  const payload = isPlainObject(value) ? value : undefined;
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-object
  if (!payload) {
    refusal = 'it is not an object';
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-object
  // The version first: a payload refused for it has no other field read, so a payload of another
  // major version is never misread.
  if (payload) {
    const version = payload.protocol_version;
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-version
    if (!isIntegerIn(version, 1, Number.MAX_SAFE_INTEGER)) {
      state.logger.logError(
        'Telemetry: microfrontend payload refused, its protocol version is missing or not a positive integer',
      );
      return undefined;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-version
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-supported
    if (version !== PROTOCOL_VERSION) {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-version-notice
      if (state.notices.version.firstTime(String(version))) {
        state.inspector.notice(
          `Telemetry: a microfrontend payload of protocol version ${version} was refused; this shell supports protocol version ${PROTOCOL_VERSION}`,
        );
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-version-notice
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-refuse-version
      state.logger.logError(
        `Telemetry: microfrontend payload refused, its protocol version ${version} is not supported`,
      );
      return undefined;
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-refuse-version
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-supported
  }
  const namespace = payload?.namespace;
  const entryId = payload?.mfe_entry_id;
  const entries = payload?.entries;
  // Read once: the receipt goes through this many entries, whatever a later read would give.
  const count: unknown = Array.isArray(entries) ? entries.length : undefined;
  if (payload) {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-namespace
    if (!isValidNamespace(namespace) || isReservedNamespace(namespace)) {
      refusal = 'its namespace is not valid';
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-long-namespace-notice
      if (
        typeof namespace === 'string' &&
        namespace.length > MAX_NAMESPACE_LENGTH &&
        state.notices.longNamespace.firstTime(shortenQuoted(namespace))
      ) {
        state.inspector.notice(
          `Telemetry: a microfrontend payload was refused, its namespace "${shortenQuoted(namespace)}" is longer than ${MAX_NAMESPACE_LENGTH} characters`,
        );
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-long-namespace-notice
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-namespace
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-entry-id
    if (typeof entryId !== 'string' || entryId === '' || entryId.length > MAX_ENTRY_ID_LENGTH) {
      refusal ??= 'its entry identity is not valid';
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-long-entry-id-notice
      if (
        typeof entryId === 'string' &&
        entryId.length > MAX_ENTRY_ID_LENGTH &&
        state.notices.longEntryId.firstTime(shortenQuoted(entryId))
      ) {
        state.inspector.notice(
          `Telemetry: a microfrontend payload for namespace "${shortenQuoted(String(namespace))}" was refused, its entry identity is longer than ${MAX_ENTRY_ID_LENGTH} characters`,
        );
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-long-entry-id-notice
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-entry-id
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-entries
    if (!isIntegerIn(count, 1, MAX_ENTRIES)) {
      refusal ??= 'its entries are not an array of 1 to 100';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-check-entries
  }
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-refuse
  if (refusal !== undefined) {
    state.logger.logError(`Telemetry: microfrontend payload refused, ${refusal}`);
    return undefined;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-refuse
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-ignore-unknown
  const accepted = {
    protocol_version: PROTOCOL_VERSION,
    namespace: namespace as string,
    mfe_entry_id: entryId as string,
    entries: entries as TelemetryReportEntry[],
    count: count as number,
  };
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-ignore-unknown
  const catalogVersion = keptCatalogVersion(payload?.catalog_version, accepted.namespace, state);
  const checked: CheckedPayload =
    catalogVersion === undefined ? accepted : { ...accepted, catalog_version: catalogVersion };
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-return
  return checked;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-payload-check:p1:inst-pc-return
}

// The catalog version a checked payload keeps for its declared entries: a string of at most 32
// characters as given, or none. A longer string is left off with a development notice once for each
// namespace; the payload's records are kept. The microfrontend declared it, as it declared its
// namespace, and nothing verifies it.
// @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1
function keptCatalogVersion(value: unknown, namespace: string, state: ReceiverChecksState): string | undefined {
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-read
  const version = value;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-read
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-keep
  if (typeof version === 'string' && version.length <= MAX_CATALOG_VERSION_LENGTH) {
    return version;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-keep
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-too-long
  if (typeof version === 'string') {
    if (state.notices.longCatalogVersion.firstTime(shortenQuoted(namespace))) {
      state.inspector.notice(
        `Telemetry: the catalog version of namespace "${shortenQuoted(namespace)}" is longer than ${MAX_CATALOG_VERSION_LENGTH} characters and is left off its declared events; the events are kept`,
      );
    }
    return undefined;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-too-long
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-none
  return undefined;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-catalog-version:p1:inst-cvp-none
}

// @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1
export function claimNamespace(
  state: ReceiverChecksState,
  namespace: string,
  entryId: string,
): boolean {
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-check-shell
  if (namespace === state.shellNamespace) {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-shell-notice
    if (state.notices.shellClaim.firstTime(pairKey(shortenQuoted(namespace), shortenQuoted(entryId)))) {
      state.inspector.notice(
        `Telemetry: microfrontend "${shortenQuoted(entryId)}" claimed the shell's namespace "${shortenQuoted(namespace)}"; its payload was refused`,
      );
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-shell-notice
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-refuse-shell
    return false;
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-refuse-shell
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-check-shell
  const holder = state.claims.get(namespace);
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-check-claim-limit
  if (holder === undefined && state.claims.size >= MAX_CLAIMS) {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-limit-notice
    if (state.notices.claimLimit.firstTime(pairKey(shortenQuoted(namespace), shortenQuoted(entryId)))) {
      state.inspector.notice(
        `Telemetry: the limit of ${MAX_CLAIMS} claimed microfrontend namespaces is reached; the payload of "${shortenQuoted(entryId)}" for namespace "${shortenQuoted(namespace)}" was refused`,
      );
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-limit-notice
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-refuse-limit
    return false;
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-refuse-limit
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-check-claim-limit
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-first-claim
  if (holder === undefined) {
    state.claims.set(namespace, entryId);
    return true;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-first-claim
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-same-entry
  if (holder === entryId) {
    return true;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-same-entry
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-taken
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-taken-notice
  if (state.notices.taken.firstTime(pairKey(shortenQuoted(namespace), shortenQuoted(entryId)))) {
    state.inspector.notice(
      `Telemetry: namespace "${shortenQuoted(namespace)}" is held by microfrontend "${shortenQuoted(holder)}"; the payload of "${shortenQuoted(entryId)}" was refused`,
    );
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-taken-notice
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-refuse-taken
  return false;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-refuse-taken
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-namespace-claim:p1:inst-nc-taken
}

function drop(state: ReceiverChecksState, reason: string, error?: unknown): undefined {
  if (error === undefined) {
    state.logger.logError(`Telemetry: microfrontend entry dropped, ${reason}`);
  } else {
    state.logger.logError(`Telemetry: microfrontend entry dropped, ${reason}`, error);
  }
  return undefined;
}

function dropOversize(state: ReceiverChecksState, namespace: string, name: string): undefined {
  const quotedName = shortenQuoted(name);
  if (state.notices.oversize.firstTime(quotedName)) {
    state.inspector.notice(
      `Telemetry: an event of namespace "${shortenQuoted(namespace)}" was dropped, the data of "${quotedName}" is larger than ${MAX_DATA_BYTES} bytes`,
    );
  }
  return drop(state, `the data of "${quotedName}" is over ${MAX_DATA_BYTES} bytes`);
}

// Rebuilds a dialog, action or error entry's data from the fields its kind has, each read once.
// The log names the field, never its value, which could be entered text or an error's message.
// @cpt-algo:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1
function rebuildPackageData(
  state: ReceiverChecksState,
  name: string,
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const quotedName = shortenQuoted(name);
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-check-data
  if (data === undefined) {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-log-drop
    return drop(state, `"${quotedName}" has no data`);
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-log-drop
  }
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-check-data
  let invalidField: string | undefined;
  let rebuilt: Record<string, unknown> | undefined;
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-allowlist
  if (name === DIALOG_OPENED || name === DIALOG_CLOSED) {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-dialog
    const dialogId = data.dialog_id;
    if (isValidName(dialogId)) {
      rebuilt = { dialog_id: dialogId };
    } else {
      invalidField = 'dialog_id';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-dialog
  } else if (name === ACTION_PERFORMED) {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-action
    const actionId = data.action_id;
    const actionKind = data.action_kind;
    if (!isValidName(actionId)) {
      invalidField = 'action_id';
    } else if (!isActionKind(actionKind)) {
      invalidField = 'action_kind';
    } else {
      rebuilt = { action_id: actionId, action_kind: actionKind };
    }
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-action
  } else {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-error
    const errorKind = data.error_kind;
    if (isValidName(errorKind)) {
      rebuilt = { error_kind: errorKind };
    } else {
      invalidField = 'error_kind';
    }
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-error
  }
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-allowlist
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-log-drop
  if (rebuilt === undefined) {
    return drop(state, `the field ${String(invalidField)} of "${quotedName}" is not valid`);
  }
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-log-drop
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-return
  return rebuilt;
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-receiver-entry:p1:inst-pe-return
}

// Rebuilds a flow entry's data from the fields its kind has, each read once. The receiver keeps no
// state about attempts: each entry's values are checked on their own. The log names the field,
// never its value, which could be entered text.
// @cpt-algo:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1
function rebuildFlowData(
  state: ReceiverChecksState,
  name: string,
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const quotedName = shortenQuoted(name);
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-data
  if (data === undefined) {
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-log-drop
    return drop(state, `"${quotedName}" has no data`);
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-log-drop
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-data
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-read
  const hasDuration = name === FLOW_STEP_COMPLETED || name === FLOW_COMPLETED;
  const isValidation = name === FLOW_STEP_VALIDATION_FAILED;
  // Each value is read once, straight into the rebuilt data, so the checks below and the record
  // see the same value and every other field of the data is left out.
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-allowlist
  const rebuilt: Record<string, unknown> = {
    flow_id: data.flow_id,
    step_id: data.step_id,
    step_position: data.step_position,
    step_count: data.step_count,
    attempt_id: data.attempt_id,
    sequence_number: data.sequence_number,
  };
  if (hasDuration) {
    rebuilt.duration_ms = data.duration_ms;
  }
  if (isValidation) {
    rebuilt.field_id = data.field_id;
    rebuilt.failure_kind = data.failure_kind;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-allowlist
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-read
  let invalidField: string | undefined;
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-ids
  if (!isValidName(rebuilt.flow_id)) {
    invalidField = 'flow_id';
  } else if (!isValidName(rebuilt.step_id)) {
    invalidField = 'step_id';
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-ids
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-count
  } else if (!isIntegerIn(rebuilt.step_count, 1, MAX_FLOW_STEPS)) {
    invalidField = 'step_count';
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-count
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-position
  } else if (!isIntegerIn(rebuilt.step_position, 1, rebuilt.step_count)) {
    invalidField = 'step_position';
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-position
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-attempt
  } else if (typeof rebuilt.attempt_id !== 'string' || !RECORD_ID.test(rebuilt.attempt_id)) {
    invalidField = 'attempt_id';
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-attempt
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-sequence
  } else if (!isIntegerIn(rebuilt.sequence_number, 1, Number.MAX_SAFE_INTEGER)) {
    invalidField = 'sequence_number';
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-sequence
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-duration
  } else if (hasDuration && !isIntegerIn(rebuilt.duration_ms, 0, Number.MAX_SAFE_INTEGER)) {
    invalidField = 'duration_ms';
    // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-duration
    // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-validation
  } else if (isValidation && !isValidName(rebuilt.field_id)) {
    invalidField = 'field_id';
  } else if (isValidation && !isValidName(rebuilt.failure_kind)) {
    invalidField = 'failure_kind';
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-check-validation
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-log-drop
  if (invalidField !== undefined) {
    return drop(state, `the field ${invalidField} of "${quotedName}" is not valid`);
  }
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-log-drop
  // @cpt-begin:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-return
  return rebuilt;
  // @cpt-end:cpt-frontx-telemetry-algo-flow-events-receiver-entry:p1:inst-fe-return
}

// @cpt-algo:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1
export function checkEntry(
  state: ReceiverChecksState,
  entry: unknown,
  namespace: string,
): AcceptedEntry | undefined {
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-check-shape
  if (!isPlainObject(entry)) {
    return drop(state, 'its shape is not valid');
  }
  // Each field is read once; the checks and the accepted entry use only these values, so a getter
  // cannot pass a check and then return something else.
  const kind = entry.kind;
  const name = entry.name;
  const timeProduced = entry.time_produced;
  const rawData = entry.data;
  const generation: unknown = entry.generation;
  const page: unknown = entry.page;
  if (
    typeof name !== 'string' ||
    typeof timeProduced !== 'number' ||
    !Number.isFinite(timeProduced) ||
    (rawData !== undefined && !isPlainObject(rawData))
  ) {
    return drop(state, 'its shape is not valid');
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-check-shape
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-ignore-unknown
  let data = rawData as Record<string, unknown> | undefined;
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-ignore-unknown
  const quotedName = shortenQuoted(name);
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-check-package
  if (kind === 'package') {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-unknown-package
    if (!PACKAGE_DEFINED_NAMES.has(name)) {
      return drop(state, `"${quotedName}" is not a package-defined name`);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-unknown-package
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-receive
    // @cpt-begin:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-receive
    if (INTERACTION_EVENT_NAMES.has(name)) {
      data = rebuildPackageData(state, name, data);
      if (data === undefined) {
        return undefined;
      }
    } else if (FLOW_NAMES.has(name)) {
      data = rebuildFlowData(state, name, data);
      if (data === undefined) {
        return undefined;
      }
    }
    // @cpt-end:cpt-frontx-telemetry-flow-flow-events-microfrontend:p1:inst-fm-receive
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-microfrontend:p1:inst-mf-receive
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-check-package
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-check-declared
  } else if (kind === 'declared') {
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-frontx
    if (name.split('.')[0] === 'frontx') {
      return drop(state, `"${quotedName}" is in the frontx namespace`);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-frontx
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-shipped-name
    if (name === 'page_view' || name === 'session_start' || name.startsWith('autocapture_')) {
      return drop(state, `"${quotedName}" is a name the package ships`);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-shipped-name
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-outside-namespace
    if (!name.startsWith(`${namespace}.`) || name.length <= namespace.length + 1) {
      return drop(state, `"${quotedName}" is outside the namespace "${shortenQuoted(namespace)}"`);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-outside-namespace
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-long-name
    if (name.length > MAX_EVENT_NAME_LENGTH) {
      // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-long-name-notice
      if (state.notices.longName.firstTime(quotedName)) {
        state.inspector.notice(
          `Telemetry: an event of namespace "${shortenQuoted(namespace)}" was dropped, its name "${quotedName}" is longer than ${MAX_EVENT_NAME_LENGTH} characters`,
        );
      }
      // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-long-name-notice
      return drop(state, 'its name is too long');
    }
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-long-name
    // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-check-declared
    // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-unknown-kind
  } else {
    return drop(state, 'its kind is unknown');
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-unknown-kind
  // The copy and the cap run for every accepted kind.
  let bytes = 0;
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-measure
  if (data !== undefined) {
    try {
      data = toJsonLike(data, new Set(), COPY_NODE_BUDGET) as Record<string, unknown>;
    } catch (error) {
      if (error instanceof JsonLikeBudgetError) {
        return dropOversize(state, namespace, name);
      }
      return drop(state, 'its data has no JSON form', error);
    }
    bytes = dataBytes(data);
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-measure
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-oversize
  if (bytes > MAX_DATA_BYTES) {
    return dropOversize(state, namespace, name);
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-drop-oversize
  // Missing, undefined and null alike are no page reference. The log names the field, never its value.
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-check-page
  if (page !== undefined && page !== null && (typeof page !== 'string' || !RECORD_ID.test(page))) {
    return drop(state, 'its field page is not a record identifier');
  }
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-check-page
  // @cpt-begin:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-return
  const stated = { generation, page: (page as string | null | undefined) ?? null };
  return data === undefined
    ? { kind, name, time_produced: timeProduced, ...stated }
    : { kind, name, data, time_produced: timeProduced, ...stated };
  // @cpt-end:cpt-frontx-telemetry-algo-microfrontend-reporting-entry-check:p1:inst-ec-return
}
