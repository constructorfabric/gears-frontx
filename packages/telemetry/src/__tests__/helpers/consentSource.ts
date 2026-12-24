// Consent sources for tests. A client with application connectors needs one, or its gate is
// locked. `nothingStored` reads as a first visit does. `storedAnswer` is one stored answer that
// every client of a test reads: the test writes it before each `setConsent` call, as an
// application stores its answer before it tells the client.
import type { TelemetryConsentState } from '../../connectors/types';
import type { TelemetryConsentSource } from '../../utils/types';

export const nothingStored: TelemetryConsentSource = () => 'unknown';

export function storedAnswer(initial: TelemetryConsentState = 'unknown') {
  let answer = initial;
  const source: TelemetryConsentSource = () => answer;
  return {
    source,
    read: () => answer,
    write: (next: TelemetryConsentState) => {
      answer = next;
    },
  };
}

// A source over the client's own stored answer: the client's `setConsent` stores each valid state
// first, as an application does, so the read at start gives the state the test set before start.
export function ownStoredAnswer<T extends { setConsent: (state: TelemetryConsentState) => void }>() {
  const answer = storedAnswer();
  const follow = (telemetry: T): T => {
    const setConsent = telemetry.setConsent;
    telemetry.setConsent = (state) => {
      if (state === 'unknown' || state === 'granted' || state === 'denied') {
        answer.write(state);
      }
      setConsent(state);
    };
    return telemetry;
  };
  return { source: answer.source, follow };
}
