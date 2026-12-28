import { createTelemetry } from '../src/index';

// The page of the tab-reset end-to-end test: a client with one test connector, opened in two tabs
// of one browser context. The connector notes when a cleared identity reaches it, which is when a
// reset, this tab's own or one another tab announced, has been applied here.

type Pair = { device?: string; session?: string };

let last: Pair = {};
const applied: number[] = [];

// A heartbeat: the times at which a 50 ms timer of this page ran. A gap between two beats far above
// 50 ms is time in which the browser ran no timer of this page, the client's periodic consent check
// included.
const BEAT_MS = 50;
const beats: number[] = [Date.now()];
setInterval(() => beats.push(Date.now()), BEAT_MS);
// The part of the time between `from` and `to` in which this page's timers did not run.
const stalled = (from: number, to: number): number => {
  let lost = 0;
  for (let i = 1; i < beats.length; i += 1) {
    const start = Math.max(beats[i - 1], from);
    const end = Math.min(beats[i], to);
    if (beats[i] - beats[i - 1] > 4 * BEAT_MS && end - start > BEAT_MS) {
      lost += end - start - BEAT_MS;
    }
  }
  return lost;
};

// Every post to the channel is dropped in this page, so only the periodic consent check can carry a
// reset to another tab.
class DroppingChannel {
  constructor(readonly name: string) {}
  postMessage(): void {}
  close(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}
(window as unknown as { BroadcastChannel: unknown }).BroadcastChannel = DroppingChannel;

// The page's consent answer: a source and a writer over one localStorage key, shared by the tabs of
// the browser context. The writer stores Date.now(), the clock the tabs share, beside the snapshot.
const CONSENT_KEY = 'e2e_consent';
const WRITTEN_KEY = 'e2e_consent_written_at';
const consentSource = (): { state: 'unknown' | 'granted' | 'denied'; revocation: string; reset: string } => {
  const stored = localStorage.getItem(CONSENT_KEY);
  return stored === null ? { state: 'granted', revocation: 'initial-revocation', reset: 'initial-reset' } : JSON.parse(stored);
};
const consentWriter = (snapshot: { state: 'unknown' | 'granted' | 'denied'; revocation: string; reset: string }): void => {
  localStorage.setItem(CONSENT_KEY, JSON.stringify(snapshot));
  localStorage.setItem(WRITTEN_KEY, String(Date.now()));
};

const client = createTelemetry({
  appName: 'shell',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  // The answer both tabs read: granted, as each tab sets before start.
  consent: { consentSource, consentWriter },
  connectors: [
    {
      onRecord: (record) => {
        if (record.name === 'probe') {
          last = { device: record.context_device_id, session: record.context_session_id };
        }
      },
      onIdentityChange: (id) => {
        if (id === undefined) applied.push(Date.now());
      },
    },
  ],
});
client.setConsent('granted');
client.start();

window.__tabs = {
  ids: () => {
    client.logEvent('probe');
    return last;
  },
  reset: () => client.resetIdentity(),
  writtenAt: () => Number(localStorage.getItem(WRITTEN_KEY) ?? 0),
  applied: () => applied.slice(),
  stalled,
};

declare global {
  interface Window {
    __tabs: {
      ids: () => Pair;
      reset: () => void;
      writtenAt: () => number;
      applied: () => number[];
      stalled: (from: number, to: number) => number;
    };
  }
}
