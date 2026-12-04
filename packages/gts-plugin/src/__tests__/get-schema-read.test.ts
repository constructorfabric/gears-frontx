/**
 * `getSchema` reads: one copy per read, made by the GTS library.
 *
 * The MFE handler reads every registered manifest on every load, and a
 * manifest carries its fetch lists, so a read must cost no more than the
 * library's own copy. The package adds no second copy (a canonical walk, a
 * serialize and a parse of the whole content) on top of it, and the caller
 * still gets an object it can change without reaching the stored entity
 * (`cpt-frontx-algo-gts-type-provider-runtime-registration-v2`,
 * `inst-rrv2-get-schema`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const copies = vi.hoisted(() => ({
  copyContent: vi.fn(),
  canonicalText: vi.fn(),
  deepCopyJson: vi.fn(),
}));
vi.mock('../canonical', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../canonical')>();
  copies.copyContent.mockImplementation(actual.copyContent);
  copies.canonicalText.mockImplementation(actual.canonicalText);
  copies.deepCopyJson.mockImplementation(actual.deepCopyJson);
  return { ...actual, ...copies };
});

import { GtsPlugin } from '../plugin';
import { nodeSchema, resetRealm } from './realm-support';

const TYPE = 'gts.test.realm.core.read.v1~';

beforeEach(() => {
  resetRealm();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'debug').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  resetRealm();
});

describe('getSchema', () => {
  it('copies the content no more than once per read, in the library', () => {
    const plugin = new GtsPlugin();
    plugin.registerSchema(nodeSchema(TYPE));
    copies.copyContent.mockClear();
    copies.canonicalText.mockClear();
    copies.deepCopyJson.mockClear();

    const first = plugin.getSchema(TYPE);
    const second = plugin.getSchema(TYPE);

    expect(first).toEqual(nodeSchema(TYPE));
    expect(second).not.toBe(first);
    expect(copies.copyContent).not.toHaveBeenCalled();
    expect(copies.canonicalText).not.toHaveBeenCalled();
    expect(copies.deepCopyJson).not.toHaveBeenCalled();
  });

  it('hands out an object whose change never reaches the stored entity', () => {
    const plugin = new GtsPlugin();
    plugin.registerSchema(nodeSchema(TYPE));

    const read = plugin.getSchema(TYPE)!;
    (read.properties as Record<string, unknown>).id = { type: 'boolean' };
    (read as Record<string, unknown>).extra = true;

    expect(plugin.getSchema(TYPE)).toEqual(nodeSchema(TYPE));
  });
});
