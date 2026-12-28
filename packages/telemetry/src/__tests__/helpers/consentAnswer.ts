// One stored consent snapshot that every client of a test shares, with the source and the writer
// the options need. A client with application connectors needs both, or its gate is locked.
// `store` is another tab's write. `failReads` makes the source throw or return a given value;
// `failWrites` makes the writer throw. The client's consent write stores each change a test makes
// once the Web Locks stand-in grants its lock.
import type {
  TelemetryConsentOptions,
  TelemetryConsentSnapshot,
  TelemetryConsentSource,
  TelemetryConsentWriter,
} from '../../utils/types';

export type SharedAnswer = {
  consentSource: TelemetryConsentSource;
  consentWriter: TelemetryConsentWriter;
  /** The snapshot as stored now. */
  stored: () => TelemetryConsentSnapshot;
  /** Another tab's write: replaces the stored snapshot. */
  store: (snapshot: TelemetryConsentSnapshot) => void;
  /** Every snapshot the source returned, in order. */
  reads: TelemetryConsentSnapshot[];
  /** Every snapshot the writer was given, in order. */
  writes: TelemetryConsentSnapshot[];
  /** Makes every read throw (`'throw'`) or return the given value; `undefined` as a value is returned, never cleared. */
  failReads: (value: unknown) => void;
  /** Makes every read return the stored snapshot again. */
  restoreReads: () => void;
  /** Makes every write throw while `on` is true. */
  failWrites: (on: boolean) => void;
};

export function sharedAnswer(initial: Partial<TelemetryConsentSnapshot> = {}): SharedAnswer {
  let snapshot: TelemetryConsentSnapshot = { state: 'unknown', revocation: '', reset: '', ...initial };
  let failing: { value: unknown } | 'throw' | undefined;
  let writesFail = false;
  const reads: TelemetryConsentSnapshot[] = [];
  const writes: TelemetryConsentSnapshot[] = [];

  const consentSource: TelemetryConsentSource = () => {
    if (failing === 'throw') {
      throw new Error('consent source failed');
    }
    if (failing !== undefined) {
      return failing.value as TelemetryConsentSnapshot;
    }
    const read = { ...snapshot };
    reads.push(read);
    return read;
  };
  const consentWriter: TelemetryConsentWriter = (next) => {
    if (writesFail) {
      throw new Error('consent writer failed');
    }
    writes.push({ ...next });
    snapshot = { ...next };
  };

  return {
    consentSource,
    consentWriter,
    stored: () => ({ ...snapshot }),
    store: (next) => {
      snapshot = { ...next };
    },
    reads,
    writes,
    failReads: (value) => {
      failing = value === 'throw' ? 'throw' : { value };
    },
    restoreReads: () => {
      failing = undefined;
    },
    failWrites: (on) => {
      writesFail = on;
    },
  };
}

/** The consent options of a client over one shared answer, with the rest of the options beside them. */
export function consentOptions(
  answer: Pick<SharedAnswer, 'consentSource' | 'consentWriter'>,
  options: Omit<TelemetryConsentOptions, 'consentSource' | 'consentWriter'> = {},
): TelemetryConsentOptions & { consentSource: TelemetryConsentSource; consentWriter: TelemetryConsentWriter } {
  return { consentSource: answer.consentSource, consentWriter: answer.consentWriter, ...options };
}
