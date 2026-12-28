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
  applying: boolean;
  channelName: string;
};

// Internal: built by the client only. Not exported from src/index.ts.
export type TabSync = {
  /** Opens the channel at start, after dispatch opens and before the consent gate's start pass. */
  open: () => void;
  /** The client asks for one message of a kind after a consent write; `askedByHandler` posts nothing. */
  announce: (kind: TabMessageKind, askedByHandler: boolean) => void;
  /** Closes the channel at destroy, before any connector is asked to flush. */
  close: () => void;
  internals: () => TabSyncInternals;
};

const UNAVAILABLE_NOTICE =
  'The tab sync channel cannot be opened: this tab can neither send nor receive tab messages, so a consent change or an identity reset reaches the other tabs only through their backup check.';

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
  /** The client's entry for a message from another tab, of either kind: it runs the consent check. */
  messageRead: () => void;
  /** The client's gate is locked: every announcement is dropped, and the client never opens tab sync. */
  locked?: boolean;
}): TabSync {
  const { logger, inspector } = params;
  // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-name
  const channelName = getLocalStorageKey('tab_sync', params.storagePrefix);
  // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-open:p1:inst-op-name
  let state: TabSyncState = 'not-started';
  let channel: BroadcastChannel | undefined;
  // Set while a received change is handed to the client.
  let applying = false;

  const unavailable = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-unavailable
    state = 'unavailable';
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
  const announce = (kind: TabMessageKind, askedByHandler: boolean): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-drop-announcements
    if (params.locked) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-consent-source-lock:p1:inst-lk-drop-announcements
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-check-closed
    if (state === 'closed') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-check-closed
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-applying
    if (state === 'unavailable') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-applying
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-check-applying
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-open-open
    if (askedByHandler) {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-open-open
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-check-applying
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-pending
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-pending
    if (state === 'not-started') {
      return;
    }
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-pending
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-pending
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-announce
    post(kind);
    // @cpt-end:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-announce
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-return
    return;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-announce:p1:inst-an-return
  };

  // The kind of the message is kept out of the hand-off: a consent message and a reset message lead
  // to the same consent check, which applies a reset only when it reads a changed reset marker.
  // @cpt-algo:cpt-frontx-telemetry-algo-tab-sync-apply:p1
  const apply = (): void => {
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-mark
    // @cpt-begin:cpt-frontx-telemetry-state-tab-sync-channel:p1:inst-ch-receive
    applying = true;
    // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-mark
    // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-try
    try {
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-check-consent
      // @cpt-begin:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-consent
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-hand-off
      // @cpt-begin:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-hand-off
      // @cpt-begin:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-apply
      params.messageRead();
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-reset:p1:inst-rr-apply
      // @cpt-end:cpt-frontx-telemetry-flow-consent-source-other-tab:p1:inst-ot-hand-off
      // @cpt-end:cpt-frontx-telemetry-flow-tab-sync-consent-change:p1:inst-cc-hand-off
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-consent
      // @cpt-end:cpt-frontx-telemetry-algo-tab-sync-apply:p1:inst-ap-check-consent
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
    apply();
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
    close,
    internals: () => ({ state, applying, channelName }),
  };
}
