// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-names:p1

// The names and the value rule of the dialog, action and error events, and the namespace rule. The
// client and the receiver share them; the reporter imports only the action-kind type, so none of this reaches a
// microfrontend's bundle.

export const DIALOG_OPENED = 'frontx.dialog_opened';
export const DIALOG_CLOSED = 'frontx.dialog_closed';
export const ACTION_PERFORMED = 'frontx.action_performed';
export const ERROR_OCCURRED = 'frontx.error_occurred';

export const INTERACTION_EVENT_NAMES: ReadonlySet<string> = new Set([
  DIALOG_OPENED,
  DIALOG_CLOSED,
  ACTION_PERFORMED,
  ERROR_OCCURRED,
]);

export const UNCAUGHT_ERROR = 'uncaught_error';
export const UNHANDLED_REJECTION = 'unhandled_rejection';

/** An action kind is one of these two, compared exactly. */
export type TelemetryActionKind = 'primary' | 'destructive';

export const MAX_NAME_LENGTH = 64;

// The first character a-z, each other a-z, 0-9, '_', '.' or '-'. No space and no upper case, so a
// sentence or a visible label cannot pass as an identity or a kind.
const FIRST = /^[a-z]/;
const REST = /^[a-z0-9_.-]*$/;

// @cpt-algo:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1
export function isValidName(value: unknown): value is string {
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-check-string
  if (typeof value !== 'string') {
    return false;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-check-string
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-check-length
  if (value.length < 1 || value.length > MAX_NAME_LENGTH) {
    return false;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-check-length
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-check-first
  if (!FIRST.test(value)) {
    return false;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-check-first
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-check-rest
  if (!REST.test(value.slice(1))) {
    return false;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-check-rest
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-return
  return true;
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-name-check:p1:inst-nm-return
}

// A namespace follows the name rule without the dot: one segment, so it is the whole first segment
// of every name declared in it, and lower case like those names.
const NAMESPACE_REST = /^[a-z0-9_-]*$/;

export function isValidNamespace(value: unknown): value is string {
  return isValidName(value) && NAMESPACE_REST.test(value);
}

export function isActionKind(value: unknown): value is TelemetryActionKind {
  return value === 'primary' || value === 'destructive';
}
