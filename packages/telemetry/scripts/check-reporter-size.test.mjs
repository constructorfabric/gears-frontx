import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { checkSize, LIMIT, measureGzipMinified } from './check-reporter-size.mjs';

const dir = mkdtempSync(join(tmpdir(), 'reporter-size-'));
const file = join(dir, 'sample.js');
writeFileSync(file, Array.from({ length: 200 }, (_, i) => `export const v${i} = ${i * 7919};`).join('\n'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('check-reporter-size', () => {
  it('fails for a file over the limit', () => {
    const size = measureGzipMinified(file);
    expect(checkSize(file, size - 1).ok).toBe(false);
  });
  // Verifies cpt-frontx-telemetry-dod-flow-events-reporter-size: within the DESIGN's 2048 bytes.
  it('holds a limit that is a multiple of 100 and at most 2000', () => {
    expect(LIMIT % 100).toBe(0);
    expect(LIMIT).toBeLessThanOrEqual(2000);
  });
  // Verifies cpt-frontx-telemetry-dod-microfrontend-reporting-size: the limit the DESIGN fixes.
  it('holds the limit of 1400 bytes', () => {
    expect(LIMIT).toBe(1400);
  });
  it('fails for an empty file, however small it is', () => {
    const empty = join(dir, 'empty.js');
    writeFileSync(empty, '\n');
    expect(checkSize(empty, LIMIT).ok).toBe(false);
  });
  it('passes for a file at the limit', () => {
    const size = measureGzipMinified(file);
    expect(checkSize(file, size)).toEqual({ size, limit: size, ok: true });
  });
});
