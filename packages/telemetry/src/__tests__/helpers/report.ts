// Hand-built report payloads as a current reporter writes them. Every payload of this protocol
// states `protocol_version` 1, and every entry the generation of its stamp; the tests that build
// payloads by hand get both here, so each test keeps the shape it is about and states only that.
import type { TelemetryReportContext } from '../../reporting/payload';

/**
 * A production time later than any client's start and any consent change a test makes, for entries
 * whose time is not what the test is about: a client with connectors drops an earlier one.
 */
export const AFTER_START = 4_000_000_000_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// The entry with `generation` added as an own data property, its other properties copied as
// descriptors, so a getter the test put on the entry is neither called nor lost.
function withGeneration(entry: unknown, generation: number): unknown {
  if (!isPlainObject(entry) || Object.prototype.hasOwnProperty.call(entry, 'generation')) {
    return entry;
  }
  return Object.create(Object.getPrototypeOf(entry) as object | null, {
    ...Object.getOwnPropertyDescriptors(entry),
    generation: { value: generation, enumerable: true, writable: true, configurable: true },
  }) as unknown;
}

/**
 * The payload with `protocol_version` 1, unless it has the key, and with `generation` on each entry
 * that is a plain object and has none. A key the test set, even to `undefined`, is kept as set. A
 * value that is not a plain object, and entries that are not an array, pass unchanged. A payload for
 * a client takes the client's reported generation: a client need not start from 0, and an entry of
 * another generation is dropped before what the test is about.
 */
export function withProtocol<T>(payload: T, generation: number): T {
  if (!isPlainObject(payload)) {
    return payload;
  }
  const out: Record<string, unknown> = { ...payload };
  if (!Object.prototype.hasOwnProperty.call(payload, 'protocol_version')) {
    out.protocol_version = 1;
  }
  if (Array.isArray(payload.entries)) {
    out.entries = payload.entries.map((entry) => withGeneration(entry, generation));
  }
  return out as T;
}

type ReportTarget = {
  receiveReport: (payload: unknown) => void;
  reportContext: () => TelemetryReportContext;
};

/**
 * Hands a hand-built payload to the client as a reporter that made its entries just now would:
 * entries without a generation get the client's current one, read at delivery.
 */
export function receive(telemetry: ReportTarget, payload: unknown): void {
  telemetry.receiveReport(withProtocol(payload, telemetry.reportContext().generation));
}

/** A report context that answers generation 0 and no page reference. */
export const generationZero = (): TelemetryReportContext => ({ generation: 0, page: null });
