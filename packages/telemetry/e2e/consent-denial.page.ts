import { createTelemetry } from '../src/index';

// The page of the consent-denial end-to-end test: a client with one test connector, opened in two
// pages of one browser context. Every post to the channel is dropped, so a denial reaches the other
// page only through its periodic consent check. The connector notes Date.now(), the clock both pages
// share, for each record and each consent change.

class DroppingChannel {
  constructor(readonly name: string) {}
  postMessage(): void {}
  close(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}
(window as unknown as { BroadcastChannel: unknown }).BroadcastChannel = DroppingChannel;

type Snapshot = { state: 'unknown' | 'granted' | 'denied'; revocation: string; reset: string };

// The pages' consent answer: a source and a writer over one localStorage key. The writer stores
// Date.now() beside the snapshot, the moment the write stored it.
const CONSENT_KEY = 'e2e_consent';
const WRITTEN_KEY = 'e2e_consent_written_at';
const consentSource = (): Snapshot => {
  const stored = localStorage.getItem(CONSENT_KEY);
  return stored === null ? { state: 'granted', revocation: 'initial-revocation', reset: 'initial-reset' } : JSON.parse(stored);
};
const consentWriter = (snapshot: Snapshot): void => {
  localStorage.setItem(CONSENT_KEY, JSON.stringify(snapshot));
  localStorage.setItem(WRITTEN_KEY, String(Date.now()));
};

const records: number[] = [];
const changes: { state: string; at: number }[] = [];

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

const client = createTelemetry({
  appName: 'shell',
  appVersion: '1',
  autocapture: false,
  navigationCapture: false,
  consent: { consentSource, consentWriter },
  connectors: [
    {
      onRecord: (record) => {
        if (record.name === 'tick') records.push(Date.now());
      },
      onConsentChange: (state) => {
        changes.push({ state, at: Date.now() });
      },
    },
  ],
});
client.setConsent('granted');
client.start();

let timer: ReturnType<typeof setInterval> | undefined;

window.__denial = {
  recordEvery50ms: () => {
    timer ??= setInterval(() => client.logEvent('tick'), 50);
  },
  deny: () => client.setConsent('denied'),
  reset: () => client.resetIdentity(),
  // Takes the client's consent lock and keeps it until the page unloads, so no consent write of the
  // client gets it before then.
  holdConsentLock: () =>
    new Promise<void>((held) => {
      void navigator.locks.request('telemetry_consent', () => {
        held();
        return new Promise<void>(() => {});
      });
    }),
  stored: () => JSON.parse(localStorage.getItem(CONSENT_KEY) ?? 'null') as Snapshot | null,
  writtenAt: () => Number(localStorage.getItem(WRITTEN_KEY) ?? 0),
  records: () => records.slice(),
  changes: () => changes.slice(),
  stalled,
};

declare global {
  interface Window {
    __denial: {
      recordEvery50ms: () => void;
      deny: () => void;
      reset: () => void;
      holdConsentLock: () => Promise<void>;
      stored: () => Snapshot | null;
      writtenAt: () => number;
      records: () => number[];
      changes: () => { state: string; at: number }[];
      stalled: (from: number, to: number) => number;
    };
  }
}
