/** One record a reporter hands to the shell. */
export type TelemetryReportEntry = {
  kind: 'package' | 'declared';
  name: string;
  data?: Record<string, unknown>;
  /** Milliseconds since the epoch, when the reporter made the entry. */
  time_produced: number;
};

/** One batch from one reporter: 1 to 100 entries. */
export type TelemetryReportPayload = {
  /** The payload's major version; this package writes and supports 1. */
  protocol_version: 1;
  namespace: string;
  mfe_entry_id: string;
  entries: TelemetryReportEntry[];
};
