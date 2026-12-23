// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-payload-schema:p1

// @cpt-begin:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-register
export const telemetryReportPayloadSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: ['protocol_version', 'namespace', 'mfe_entry_id', 'entries'],
  additionalProperties: true,
  properties: {
    // No fixed value: a payload of another major version reaches the receiver's refusal and notice.
    protocol_version: { type: 'integer', minimum: 1 },
    namespace: { type: 'string' },
    mfe_entry_id: { type: 'string' },
    // Optional and with no length rule: the receiver keeps a version of at most 32 characters.
    catalog_version: { type: 'string' },
    entries: {
      type: 'array',
      minItems: 1,
      maxItems: 100,
      items: {
        type: 'object',
        required: ['kind', 'name', 'time_produced'],
        additionalProperties: true,
        properties: {
          kind: { type: 'string' },
          name: { type: 'string' },
          time_produced: { type: 'number' },
          // Not required, and with no range or pattern: the receiver checks the values.
          generation: { type: 'integer' },
          page: { type: ['string', 'null'] },
          data: { type: 'object' },
        },
      },
    },
  },
} as const;
// @cpt-end:cpt-frontx-telemetry-flow-microfrontend-reporting-receive-report:p1:inst-rcv-register
