/**
 * What the shell client's `reportContext()` returns: the consent gate's current generation, and the
 * record identifier of the current page view, `null` when navigation capture is off or no page
 * view has been recorded. A reporter stamps each record with it when it makes the record.
 */
export type TelemetryReportContext = {
  generation: number;
  page: string | null;
};

/** One record a reporter hands to the shell. */
export type TelemetryReportEntry = {
  kind: 'package' | 'declared';
  name: string;
  data?: Record<string, unknown>;
  /** Milliseconds since the epoch, when the reporter made the entry. */
  time_produced: number;
  /** The shell's generation when the entry was made; the receiver drops it when not current. */
  generation: number;
  /** The record identifier of the shell's page view when the entry was made, or `null`. */
  page?: string | null;
};

/** One batch from one reporter: 1 to 100 entries. */
export type TelemetryReportPayload = {
  /** The payload's major version; this package writes and supports 1. */
  protocol_version: 1;
  namespace: string;
  mfe_entry_id: string;
  entries: TelemetryReportEntry[];
  /**
   * The catalog version of the microfrontend's declared events, as its reporter was given it. The
   * receiver stamps one of at most 32 characters on the payload's declared events.
   */
  catalog_version?: string;
};
