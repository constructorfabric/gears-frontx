// A `MessageChannel` stand-in. A posted message is held and delivered by `deliverNext` or
// `deliverAll`, outside any client call, as a browser delivers it in a later task. `log` records
// every channel made, post and close.
import { currentOwner, withOwner } from './owner';

export type MessageChannelCall = { op: 'open' | 'post' | 'close'; data?: unknown };

type PortListener = (event: { data: unknown }) => void;

export function messageChannelStandIn() {
  const log: MessageChannelCall[] = [];
  const queue: { port: StandInPort; data: unknown }[] = [];

  class StandInPort {
    onmessage: PortListener | null = null;
    closed = false;
    other!: StandInPort;
    /** The owner set when the channel was made (see owner.ts); a delivery runs as it. */
    readonly owner = currentOwner();
    private listeners = new Set<PortListener>();

    addEventListener(type: string, listener: PortListener) {
      if (type === 'message') {
        this.listeners.add(listener);
      }
    }
    removeEventListener(type: string, listener: PortListener) {
      if (type === 'message') {
        this.listeners.delete(listener);
      }
    }
    postMessage(data?: unknown) {
      log.push({ op: 'post', data });
      if (!this.closed && !this.other.closed) {
        queue.push({ port: this.other, data });
      }
    }
    close() {
      log.push({ op: 'close' });
      this.closed = true;
      for (let index = queue.length - 1; index >= 0; index -= 1) {
        if (queue[index].port === this || queue[index].port === this.other) {
          queue.splice(index, 1);
        }
      }
    }
    deliver(data: unknown) {
      withOwner(this.owner, () => {
        this.onmessage?.({ data });
        for (const listener of [...this.listeners]) {
          listener({ data });
        }
      });
    }
  }

  class StandInMessageChannel {
    readonly port1 = new StandInPort();
    readonly port2 = new StandInPort();
    constructor() {
      log.push({ op: 'open' });
      this.port1.other = this.port2;
      this.port2.other = this.port1;
    }
  }

  /** Delivers the oldest pending message; false when none is pending. */
  const deliverNext = (): boolean => {
    const item = queue.shift();
    if (item === undefined) {
      return false;
    }
    item.port.deliver(item.data);
    return true;
  };
  const deliverAll = (): void => {
    for (let rounds = 0; deliverNext(); rounds += 1) {
      if (rounds > 10000) {
        throw new Error('messageChannelStandIn: deliverAll did not settle');
      }
    }
  };

  return {
    MessageChannel: StandInMessageChannel,
    log,
    deliverNext,
    deliverAll,
    /** The messages posted and not delivered yet. */
    pending: () => queue.length,
    posts: () => log.filter((call) => call.op === 'post'),
    closes: () => log.filter((call) => call.op === 'close'),
  };
}

export type MessageChannelStandIn = ReturnType<typeof messageChannelStandIn>;

let current: MessageChannelStandIn | undefined;
let original: unknown;

/** Installs a fresh stand-in as the global `MessageChannel` and returns it. */
export function installMessageChannel(): MessageChannelStandIn {
  if (current === undefined) {
    original = (globalThis as { MessageChannel?: unknown }).MessageChannel;
  }
  current = messageChannelStandIn();
  (globalThis as { MessageChannel: unknown }).MessageChannel = current.MessageChannel;
  return current;
}

/** Puts back the `MessageChannel` that was there before the first install. */
export function restoreMessageChannel(): void {
  if (current !== undefined) {
    (globalThis as { MessageChannel: unknown }).MessageChannel = original;
    current = undefined;
  }
}

/** The stand-in installed now, or undefined when none is. */
export function currentMessageChannel(): MessageChannelStandIn | undefined {
  return current;
}
