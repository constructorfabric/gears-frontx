/**
 * The base handler's fetch operation
 * (`cpt-frontx-algo-mfe-loading-fetch-ext`, `inst-fe-default-noop`): a handler
 * with nothing to prefetch succeeds, and a handler written without the
 * operation keeps working.
 */
import { describe, expect, it } from 'vitest';
import { MfeHandler } from '../MfeHandler';
import type { MfeEntry } from '../../types';

class PlainHandler extends MfeHandler<MfeEntry> {
  readonly bridgeFactory = {} as never;
  async load(): Promise<never> {
    throw new Error('not used');
  }
}

describe('MfeHandler.fetch', () => {
  it('resolves at once for a handler that does not override it', async () => {
    const handler = new PlainHandler('mock.mfe.entry.v1~');
    await expect(
      handler.fetch({ id: 'e', requiredProperties: [], actions: [], domainActions: [] }, 'ext-1')
    ).resolves.toBeUndefined();
  });
});
