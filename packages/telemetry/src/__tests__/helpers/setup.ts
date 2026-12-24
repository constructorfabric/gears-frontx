// Node's own BroadcastChannel would link every client of a test worker through real message
// ports. Tests get a channel that links nothing; the tab-sync tests install their stand-in.
import { InertChannel } from './channelStandIn';

(globalThis as { BroadcastChannel: unknown }).BroadcastChannel = InertChannel;
