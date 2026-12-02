/**
 * TypeSystemPlugin.query delegates to the GTS store (cpt-frontx-algo-type-substrate-port-query).
 */
import { describe, it, expect } from 'vitest';
import type { MfeEntry } from '@gears-frontx/mfes';
// @internal — colocated test, direct relative import is permitted.
import { GtsPlugin } from '../plugin';

const ENTRY_ID = 'gts.frontx.mfes.mfe.entry.v1~test.query.fixture.entry.v1';

describe('GtsPlugin.query', () => {
  it('returns matching ids for a wildcard pattern', () => {
    const plugin = new GtsPlugin({ isolated: true });
    const entry: MfeEntry = { id: ENTRY_ID, requiredProperties: [], actions: [], domainActions: [] };
    plugin.register(entry);

    expect(plugin.query('gts.frontx.mfes.mfe.entry.v1~test.query.*')).toContain(ENTRY_ID);
  });

  it('returns an empty array when nothing matches', () => {
    const plugin = new GtsPlugin({ isolated: true });
    expect(plugin.query('gts.frontx.mfes.mfe.nomatch.v1~*')).toEqual([]);
  });
});
