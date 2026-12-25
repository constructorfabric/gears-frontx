import type { TelemetryConfigNormalized } from './types';

export type TelemetryLoggerService = {
  logMessage: (...args: unknown[]) => void;
  logError: (...args: unknown[]) => void;
};

export function createLogger(config: TelemetryConfigNormalized): TelemetryLoggerService {
  return {
    logMessage,
    logError,
  };

  // A console that throws reaches no caller: most of these calls run inside a public method.
  function logError(...args: unknown[]) {
    if (config.verbose) {
      try {
        console.error(...args);
      } catch {
        // Nothing is left to report it to.
      }
    }
  }

  function logMessage(...args: unknown[]) {
    if (config.verbose) {
      try {
        console.log(...args);
      } catch {
        // As above.
      }
    }
  }
}
