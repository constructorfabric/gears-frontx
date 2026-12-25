// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-client-calls:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-dialog-action:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-caught-error:p1

// The client's dialog, action and error calls. Each checks its values, builds the name and the
// data from the checked values only, passes an error event through the shell allowance and hands
// the record to the events manager as a call from a new surface.
import type { TelemetryLoggerService } from '../utils/logger';
import type { ErrorAllowance } from './errorAllowance';
import {
  ACTION_PERFORMED,
  DIALOG_CLOSED,
  DIALOG_OPENED,
  ERROR_OCCURRED,
  isActionKind,
  isValidName,
  type TelemetryActionKind,
} from './names';

export type InteractionRecorders = {
  recordDialogOpened: (dialogId: string) => undefined;
  recordDialogClosed: (dialogId: string) => undefined;
  recordAction: (actionId: string, actionKind: TelemetryActionKind) => undefined;
  reportError: (kind: string) => undefined;
};

export type InteractionDeps = {
  logger: Pick<TelemetryLoggerService, 'logError'>;
  /** The shell allowance; the microfrontend allowance is the receiver's. */
  allowance: ErrorAllowance;
  /**
   * True exactly when the record path will drop the record or build none: there is no `window`, its
   * teardown has closed it, or the call is made inside a connector handler. Such a call must not
   * use up the allowance.
   */
  recordWillBeDropped: () => boolean;
  /** The events manager's record path, as a call from a surface this design adds. */
  record: (name: string, data: Record<string, unknown>) => void;
};

type Call =
  | { type: typeof DIALOG_OPENED | typeof DIALOG_CLOSED; dialogId: unknown }
  | { type: typeof ACTION_PERFORMED; actionId: unknown; actionKind: unknown }
  | { type: typeof ERROR_OCCURRED; errorKind: unknown };

export function createInteractionRecorders(deps: InteractionDeps): InteractionRecorders {
  const { logger } = deps;

  // Logged messages name the field only: a value that fails could be entered text or an error's
  // message.
  // @cpt-algo:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1
  function shellCall(call: Call): undefined {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-try
    try {
      let data: Record<string, unknown>;
      if (call.type === ERROR_OCCURRED) {
        // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-check-error
        if (!isValidName(call.errorKind)) {
          logger.logError('Telemetry: reportError refused, the error kind is not a valid name.');
          return undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-check-error
        // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-build
        data = { error_kind: call.errorKind };
        // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-build
        // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-skip-allowance
        const skipAllowance = deps.recordWillBeDropped();
        // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-skip-allowance
        // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-allowance
        // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1:inst-ce-run
        if (!skipAllowance && !deps.allowance.allow(call.errorKind)) {
          return undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1:inst-ce-run
        // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-allowance
      } else if (call.type === ACTION_PERFORMED) {
        // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-check-action
        if (!isValidName(call.actionId)) {
          logger.logError('Telemetry: recordAction refused, the action identity is not a valid name.');
          return undefined;
        }
        if (!isActionKind(call.actionKind)) {
          logger.logError("Telemetry: recordAction refused, the action kind is not 'primary' or 'destructive'.");
          return undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-check-action
        // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-build
        data = { action_id: call.actionId, action_kind: call.actionKind };
        // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-build
      } else {
        // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-check-dialog
        if (!isValidName(call.dialogId)) {
          logger.logError('Telemetry: a dialog call was refused, the dialog identity is not a valid name.');
          return undefined;
        }
        // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-check-dialog
        // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-build
        data = { dialog_id: call.dialogId };
        // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-build
      }
      // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-record
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-deliver
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1:inst-ce-deliver
      deps.record(call.type, data);
      // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1:inst-ce-deliver
      // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-deliver
      // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-record
      // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-catch
    } catch (error) {
      logger.logError('Telemetry: recording an interaction or error event failed inside the package.', error);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-catch
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-try
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-return
    return undefined;
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-shell-call:p1:inst-sc-return
  }

  // @cpt-flow:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1
  // @cpt-flow:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1
  return {
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-dialog
    recordDialogOpened: (dialogId) =>
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-run
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-return
      shellCall({ type: DIALOG_OPENED, dialogId }),
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-return
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-run
    recordDialogClosed: (dialogId) =>
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-run
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-return
      shellCall({ type: DIALOG_CLOSED, dialogId }),
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-return
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-run
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-dialog
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-action
    recordAction: (actionId, actionKind) =>
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-run
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-return
      shellCall({ type: ACTION_PERFORMED, actionId, actionKind }),
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-return
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-run
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-shell-interaction:p1:inst-si-action
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1:inst-ce-call
    reportError: (kind) =>
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1:inst-ce-return
      shellCall({ type: ERROR_OCCURRED, errorKind: kind }),
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1:inst-ce-return
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-caught-error:p1:inst-ce-call
  };
}
