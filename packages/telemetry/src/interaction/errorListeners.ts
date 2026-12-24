// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-listeners:p1
// @cpt-dod:cpt-frontx-telemetry-dod-interaction-error-events-kind-only:p1

// Error capture's window listeners. They exist only in a client with application connectors,
// between start and teardown, and report a package-set kind without reading the event.
import type { TelemetryLoggerService } from '../utils/logger';
import { UNCAUGHT_ERROR, UNHANDLED_REJECTION } from './names';

export type ErrorListeners = {
  install: () => void;
  remove: () => void;
};

// @cpt-algo:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1
// @cpt-state:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1
// @cpt-flow:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1
export function createErrorListeners(deps: {
  hasApplicationConnectors: boolean;
  reportError: (kind: string) => undefined;
  logger: Pick<TelemetryLoggerService, 'logError'>;
}): ErrorListeners {
  // The handlers take no event parameter: neither the message, the error, the reason nor the
  // stack can reach a record, and the event is never cancelled, so the browser reports it as usual.
  // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-read-nothing
  function report(kind: string): void {
    try {
      // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-record
      // @cpt-begin:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-event
      deps.reportError(kind);
      // @cpt-end:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-event
      // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-record
    } catch (error) {
      deps.logger.logError('Telemetry: recording a window error event failed inside the package.', error);
    }
  }

  // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-event
  function onError(): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-on-error
    report(UNCAUGHT_ERROR);
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-on-error
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-return
  }

  function onRejection(): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-on-rejection
    report(UNHANDLED_REJECTION);
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-on-rejection
    // @cpt-begin:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-return
  }
  // @cpt-end:cpt-frontx-telemetry-flow-interaction-error-events-uncaught-error:p1:inst-ue-event
  // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-read-nothing

  function install(): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-check-connectors
    // @cpt-begin:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-none
    if (!deps.hasApplicationConnectors) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-none
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-check-connectors
    // Without the capture option: a failed resource load's `error` does not bubble to the window.
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-install
    // @cpt-begin:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-install
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    // @cpt-end:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-install
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-install
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-return
  }

  // Removing a listener that was never added does nothing, so an unstarted or collector-only
  // client goes through the same step.
  function remove(): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-remove
    // @cpt-begin:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-remove
    // @cpt-begin:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-destroy-unstarted
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
    // @cpt-end:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-destroy-unstarted
    // @cpt-end:cpt-frontx-telemetry-state-interaction-error-events-listeners:p1:inst-lst-remove
    // @cpt-end:cpt-frontx-telemetry-algo-interaction-error-events-listeners:p1:inst-ls-remove
  }

  return { install, remove };
}
