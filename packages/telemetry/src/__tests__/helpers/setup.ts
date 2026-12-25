// Node's own BroadcastChannel would link every client of a test worker through real message
// ports. Tests get a channel that links nothing; the tab-sync tests install their stand-in.
// Every test also gets a fresh Web Locks stand-in and `MessageChannel` stand-in, as a client with
// application connectors needs the first or its gate is locked.
import { InertChannel } from './channelStandIn';
import { installMessageChannel, restoreMessageChannel } from './messageChannel';
import { installWebLocks } from './webLocks';

(globalThis as { BroadcastChannel: unknown }).BroadcastChannel = InertChannel;

beforeEach(() => {
  installWebLocks();
  installMessageChannel();
});

afterEach(() => {
  restoreMessageChannel();
});
