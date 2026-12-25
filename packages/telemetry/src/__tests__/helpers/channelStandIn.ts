// A `BroadcastChannel` stand-in for the tab-sync tests. It links every instance of one name, as
// a browser links the tabs of one origin, and never delivers to the poster. A posted message is
// held per receiving instance and delivered as a separate step, outside any client call, as a
// browser delivers it in a later task: `deliverNext` for one message, `deliverAll` for
// everything pending. A closed instance loses its held messages and receives nothing more. It
// records every construction, listener, post and close, and each of those can be made to throw.
export type ChannelCall = {
  op: 'construct' | 'listen' | 'unlisten' | 'post' | 'close';
  name: string;
  instance: StandInInstance;
  value?: unknown;
};

type Listener = (event: { data: unknown }) => void;

export type StandInInstance = {
  readonly name: string;
  closed: boolean;
  /** The listeners by event type, for a test that calls one directly. */
  listeners: Map<string, Set<Listener>>;
  /** Messages posted by other instances and not yet delivered here. */
  held: unknown[];
  addEventListener: (type: string, listener: Listener) => void;
  removeEventListener: (type: string, listener: Listener) => void;
  postMessage: (value: unknown) => void;
  close: () => void;
};

export function channelStandIn(onCall: (call: ChannelCall) => void = () => {}) {
  const instances: StandInInstance[] = [];
  const calls: ChannelCall[] = [];
  const fail = { construct: false, listen: false, unlisten: false, post: false, close: false };
  let dropping = false;
  const note = (call: ChannelCall) => {
    calls.push(call);
    onCall(call);
  };

  class StandInChannel implements StandInInstance {
    readonly name: string;
    closed = false;
    listeners = new Map<string, Set<Listener>>();
    held: unknown[] = [];

    constructor(name: string) {
      this.name = name;
      note({ op: 'construct', name, instance: this });
      if (fail.construct) {
        throw new Error('channel construction blocked');
      }
      instances.push(this);
    }

    addEventListener(type: string, listener: Listener) {
      note({ op: 'listen', name: this.name, instance: this });
      if (fail.listen) {
        throw new Error('channel listener blocked');
      }
      const set = this.listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      this.listeners.set(type, set);
    }

    removeEventListener(type: string, listener: Listener) {
      note({ op: 'unlisten', name: this.name, instance: this });
      if (fail.unlisten) {
        throw new Error('channel listener removal blocked');
      }
      this.listeners.get(type)?.delete(listener);
    }

    postMessage(value: unknown) {
      note({ op: 'post', name: this.name, instance: this, value });
      if (fail.post) {
        throw new Error('channel post blocked');
      }
      for (const other of dropping ? [] : instances) {
        if (other !== this && other.name === this.name && !other.closed) {
          other.held.push(value);
        }
      }
    }

    close() {
      note({ op: 'close', name: this.name, instance: this });
      if (fail.close) {
        throw new Error('channel close blocked');
      }
      this.closed = true;
      this.held = [];
    }
  }

  const fire = (instance: StandInInstance, type: string, data: unknown) => {
    for (const listener of [...(instance.listeners.get(type) ?? [])]) {
      listener({ data });
    }
  };
  /** Delivers the next held message to one instance; false when it holds none. */
  const deliverNext = (instance: StandInInstance): boolean => {
    if (instance.closed || instance.held.length === 0) {
      return false;
    }
    fire(instance, 'message', instance.held.shift());
    return true;
  };
  /** Delivers until no instance holds a message. */
  const deliverAll = () => {
    let delivered = true;
    while (delivered) {
      delivered = false;
      for (const instance of [...instances]) {
        delivered = deliverNext(instance) || delivered;
      }
    }
  };

  return {
    BroadcastChannel: StandInChannel,
    instances,
    calls,
    fail,
    fire,
    deliverNext,
    deliverAll,
    /** While on, a post is recorded and delivered to nobody. */
    dropPosts: (on: boolean) => {
      dropping = on;
    },
    posts: () => calls.filter((call) => call.op === 'post'),
    of: (op: ChannelCall['op']) => calls.filter((call) => call.op === op),
  };
}

// The default of every test file: a channel that links nothing. A client with connectors opens
// it at start and hears no other client, so tests that are not about tab sync stay as they were.
export class InertChannel {
  constructor(readonly name: string) {}
  addEventListener() {}
  removeEventListener() {}
  postMessage() {}
  close() {}
}
