// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-channel-name:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-message-shape:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-pending:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-no-echo:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-received-consent:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-ignores-other:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-forged:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-no-channel:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-ordering:p1
// @cpt-dod:cpt-frontx-telemetry-dod-tab-sync-checks-pass:p1
// @cpt-flow:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2
// @cpt-flow:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1

// Tab sync: one broadcast channel per client with application connectors. It posts a message
// that says only which kind of change the application made in this tab, and hands each message
// from another tab to the client. It stores nothing, runs no timer and never throws.
import type { Inspector } from '../inspector/inspector';
import type { TelemetryLoggerService } from '../utils/logger';
import { getLocalStorageKey } from '../utils/utils';

/** The two kinds of change a tab message names. */
export type TabMessageKind = 'consent' | 'reset';

/** A tab message as posted: its kind and nothing else. */
export type TabMessage = { kind: TabMessageKind };

export type TabSyncState = 'not-started' | 'open' | 'unavailable' | 'closed';

// Internal test accessor; never exported from src/index.ts.
export type TabSyncInternals = {
  state: TabSyncState;
  pending: readonly TabMessageKind[];
  posted: boolean;
  applying: boolean;
  channelName: string;
};

// Internal: built by the client only. Not exported from src/index.ts.
export type TabSync = {
  /** Opens the channel at start, after dispatch opens and before the consent gate's start pass. */
  open: () => void;
  /** The consent gate asks for one message of a kind. */
  announce: (kind: TabMessageKind) => void;
  /** Posts or drops what was asked for before the start pass ended. */
  postPending: (startPassThrew: boolean) => void;
  /**
   * Runs a change the client applies later because of a message: a call made meanwhile is not
   * announced, and a throw is logged, as for the message itself.
   */
  applyLater: (change: () => void) => void;
  /** Closes the channel at destroy, before any connector is asked to flush. */
  close: () => void;
  internals: () => TabSyncInternals;
};

const UNAVAILABLE_NOTICE =
  'The tab sync channel cannot be opened: consent changes and identity resets made in this tab do not reach the application\'s other tabs, and theirs do not reach this one; pass both to each tab yourself';

// @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-check-message:p1
export function tabMessageKind(value: unknown): TabMessageKind | undefined {
  // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-check-message:p1:inst-ck-object
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-check-message:p1:inst-ck-object
  // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-check-message:p1:inst-ck-kind
  const kind = (value as { kind?: unknown }).kind;
  if (kind !== 'consent' && kind !== 'reset') {
    return undefined;
  }
  // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-check-message:p1:inst-ck-kind
  // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-check-message:p1:inst-ck-return
  return kind;
  // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-check-message:p1:inst-ck-return
}

// @cpt-state:cpt-frontx-telemetry-state-tab-sync-channel:p1
export function createTabSync(params: {
  storagePrefix?: string;
  logger: Pick<TelemetryLoggerService, 'logError'>;
  inspector: Pick<Inspector, 'notice'>;
  isDestroyed: () => boolean;
  /** The client's entry for a reset another tab reports. */
  applyReceivedReset: () => void;
  /** The client's entry for the hand-off of a consent change another tab reports. */
  consentChangedElsewhere: () => void;
  /** The client's gate is locked: every announcement is dropped, and the client never opens tab sync. */
  locked?: boolean;
}): TabSync {
  const { logger, inspector } = params;
  // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-name
  const channelName = getLocalStorageKey('tab_sync', params.storagePrefix);
  // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-name
  let state: TabSyncState = 'not-started';
  let channel: BroadcastChannel | undefined;
  // At most one per kind, in the order the first of each kind was asked for.
  let pending: TabMessageKind[] = [];
  // Set by the post-pending step: from then on an announcement is posted at once.
  let posted = false;
  // Set while a received change is handed to the client.
  let applying = false;

  const unavailable = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-unavailable
    state = 'unavailable';
    pending = [];
    inspector.notice(UNAVAILABLE_NOTICE);
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-unavailable
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-open:p1
  const open = (): void => {
    if (state !== 'not-started') {
      return;
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-check-present
    if (typeof BroadcastChannel !== 'function') {
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-absent
      unavailable();
      return;
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-absent
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-check-present
    let created: BroadcastChannel;
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-create
    try {
      created = new BroadcastChannel(channelName);
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-create
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-create-failed
    } catch {
      unavailable();
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-create-failed
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-listen
    // The script's post itself is no code of this package. This listener is where it arrives: it
    // hears anything a script on the origin posts on a channel of this name.
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-post
    try {
      created.addEventListener('message', receive);
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-post
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-listen
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-listen-failed
    } catch {
      try {
        created.close();
      } catch (error) {
        logger.logError('Telemetry: closing the tab sync channel failed.', error);
      }
      unavailable();
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-listen-failed
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-open
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-open
    channel = created;
    state = 'open';
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-open
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-open
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-return
  };

  const post = (kind: TabMessageKind): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-post
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-post
    try {
      const message: TabMessage = { kind };
      channel?.postMessage(message);
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-post
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-post
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-post-failed
    } catch (error) {
      logger.logError('Telemetry: posting a tab sync message failed.', error);
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-post-failed
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-announce:p1
  const announce = (kind: TabMessageKind): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-drop-announcements
    if (params.locked) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-drop-announcements
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-check-closed
    if (state === 'closed' || state === 'unavailable') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-check-applying
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-applying
    if (applying) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-applying
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-check-applying
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-pending
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-pending
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-open-open
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-before-start
    if (!posted) {
      if (!pending.includes(kind)) {
        pending.push(kind);
      }
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-lifecycle:p1:inst-lc-before-start
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-open-open
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-pending
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-pending
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-announce
    post(kind);
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-announce
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-return
  };

  // @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1
  const postPending = (startPassThrew: boolean): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-check-closed
    if (state === 'closed' || state === 'unavailable') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-take
    const taken = pending;
    pending = [];
    posted = true;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-take
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-check-threw
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-drop-pending
    if (startPassThrew) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-drop-pending
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-check-threw
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-each
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-post-pending
    for (const kind of taken) {
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-post
      post(kind);
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-post
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-post-pending
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-each
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-post-pending:p1:inst-pp-return
  };

  // Also the entry for a change the client applies later because of a message it received.
  // @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-apply:p1
  const applyReceived = (change: () => void): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-mark
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-receive
    applying = true;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-mark
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-try
    try {
      change();
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-try
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-failed
    } catch (error) {
      logger.logError('Telemetry: applying a change from another tab failed.', error);
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-failed
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-unmark
    } finally {
      applying = false;
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-receive
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-unmark
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-return
  };

  const apply = (kind: TabMessageKind): void =>
    applyReceived(() => {
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-check-reset
      if (kind === 'reset') {
        // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-reset
        // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-own-pair
        // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-apply
        params.applyReceivedReset();
        // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-apply
        // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-own-pair
        // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-reset
      }
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-check-reset
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-check-consent
      else {
        // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-consent
        // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-hand-off
        // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-hand-off
        params.consentChangedElsewhere();
        // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-hand-off
        // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-hand-off
        // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-consent
      }
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-check-consent
    });

  // The channel's `message` listener. A function declaration, so `open` can name it.
  // @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-receive:p1
  function receive(event: { data?: unknown }): void {
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-check-closed
    if (state !== 'open' || params.isDestroyed()) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-data
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-receive
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-receive
    const value = event.data;
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-receive
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-receive
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-data
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-check-shape
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-check
    const kind = tabMessageKind(value);
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-check
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-ignore
    if (kind === undefined) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-ignore
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-check-shape
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-apply
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-apply
    apply(kind);
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-apply
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-apply
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-return
    // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-return
    return;
    // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-forged-message:p2:inst-fg-return
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-receive:p1:inst-rc-return
  }

  // @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-close:p1
  const close = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-check-closed
    if (state === 'closed') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-check-closed
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-mark
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-close
    state = 'closed';
    pending = [];
    const opened = channel;
    channel = undefined;
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-close
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-mark
    if (opened) {
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-stop
      try {
        opened.removeEventListener('message', receive);
        // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-stop
        // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-stop-failed
      } catch (error) {
        logger.logError('Telemetry: stopping the tab sync listener failed.', error);
      }
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-stop-failed
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-close
      try {
        opened.close();
        // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-close
        // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-close-failed
      } catch (error) {
        logger.logError('Telemetry: closing the tab sync channel failed.', error);
      }
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-close-failed
    }
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-close:p1:inst-cl-return
  };

  return {
    open,
    announce,
    postPending,
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-later
    applyLater: applyReceived,
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-later
    close,
    internals: () => ({ state, pending: [...pending], posted, applying, channelName }),
  };
}
