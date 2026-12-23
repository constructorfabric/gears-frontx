// A client with one recording application connector, a shared answer and the installed Web Locks
// stand-in: the builder for tests that are not about the consent source itself.
import type { BuildKind } from '../../build-kind/kind';
import { createTelemetryWithBuildKind } from '../../services/telemetry';
import type { TelemetryConnector, TelemetryConsentState } from '../../connectors/types';
import type { TelemetryUserId } from '../../utils/eventTypes';
import type { TelemetryConfig, TelemetryConsentOptions } from '../../utils/types';
import { consentOptions, sharedAnswer, type SharedAnswer } from './consentAnswer';

export type ConnectorCall =
  | { kind: 'record'; name: string }
  | { kind: 'consent'; state: TelemetryConsentState }
  | { kind: 'identity'; id: TelemetryUserId | undefined };

export function connectedClient(
  options: {
    answer?: SharedAnswer;
    build?: BuildKind;
    config?: Partial<TelemetryConfig>;
    consent?: Omit<TelemetryConsentOptions, 'consentSource' | 'consentWriter'>;
  } = {},
) {
  const answer = options.answer ?? sharedAnswer();
  const calls: ConnectorCall[] = [];
  const connector: TelemetryConnector = {
    onRecord: (record) => {
      calls.push({ kind: 'record', name: record.name });
    },
    onConsentChange: (state) => {
      calls.push({ kind: 'consent', state });
    },
    onIdentityChange: (id) => {
      calls.push({ kind: 'identity', id });
    },
  };
  const telemetry = createTelemetryWithBuildKind(
    {
      appName: 'app',
      appVersion: '1',
      autocapture: false,
      navigationCapture: false,
      connectors: [connector],
      ...options.config,
      consent: consentOptions(answer, options.consent),
    } as TelemetryConfig,
    options.build ?? 'production',
  );
  return { telemetry, connector, calls, answer };
}
