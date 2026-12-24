import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import { telemetryReportPayloadSchema } from '../reporting/payloadSchema';

const validate = new Ajv2020({ strict: false }).compile(telemetryReportPayloadSchema);

function entry(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'declared', name: 'mfe.opened', time_produced: 1700000000000, ...extra };
}

function payload(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { protocol_version: 1, namespace: 'orders', mfe_entry_id: 'orders-mfe', entries: [entry()], ...extra };
}

function without(source: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...source };
  delete copy[key];
  return copy;
}

describe('telemetryReportPayloadSchema', () => {
  it('accepts a valid payload', () => {
    expect(validate(payload())).toBe(true);
  });

  it('accepts an entry with data', () => {
    expect(validate(payload({ entries: [entry({ data: { a: 1 } })] }))).toBe(true);
  });

  it('accepts an extra field on the payload', () => {
    expect(validate(payload({ future: true }))).toBe(true);
  });

  it('accepts an extra field on an entry', () => {
    expect(validate(payload({ entries: [entry({ future: 1 })] }))).toBe(true);
  });

  it('accepts an unknown kind', () => {
    expect(validate(payload({ entries: [entry({ kind: 'flow' })] }))).toBe(true);
  });

  it('accepts 100 entries', () => {
    expect(validate(payload({ entries: Array.from({ length: 100 }, () => entry()) }))).toBe(true);
  });

  it('rejects 101 entries', () => {
    expect(validate(payload({ entries: Array.from({ length: 101 }, () => entry()) }))).toBe(false);
  });

  it('rejects 0 entries', () => {
    expect(validate(payload({ entries: [] }))).toBe(false);
  });

  it.each([1, 2])('accepts protocol_version %s', (version) => {
    expect(validate(payload({ protocol_version: version }))).toBe(true);
  });

  it.each([
    ['0', 0],
    ['-1', -1],
    ['1.5', 1.5],
    ["the string '1'", '1'],
    ['null', null],
  ])('rejects protocol_version %s', (_label, version) => {
    expect(validate(payload({ protocol_version: version }))).toBe(false);
  });

  it.each(['protocol_version', 'namespace', 'mfe_entry_id', 'entries'])('rejects a payload without %s', (key) => {
    expect(validate(without(payload(), key))).toBe(false);
  });

  it.each(['kind', 'name', 'time_produced'])('rejects an entry without %s', (key) => {
    expect(validate(payload({ entries: [without(entry(), key)] }))).toBe(false);
  });

  it('rejects a non-object data', () => {
    expect(validate(payload({ entries: [entry({ data: 'x' })] }))).toBe(false);
  });

  it('survives a JSON round trip unchanged', () => {
    expect(JSON.parse(JSON.stringify(telemetryReportPayloadSchema))).toEqual(
      telemetryReportPayloadSchema,
    );
  });
});
