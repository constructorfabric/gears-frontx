// @cpt-dod:cpt-frontx-telemetry-dod-microfrontend-reporting-dev-notices:p1
import type { BuildKind } from '../build-kind/kind';

export const NOTICE_KEY_LIMIT = 100;

export interface NoticeKeys {
  /** True the first time a key is seen, while the list has room; the caller shows a notice then. */
  firstTime(key: string): boolean;
}

const NEVER: NoticeKeys = { firstTime: () => false };

// One once-per-key list for a kind of development notice. The list exists only in the development
// build; the production build gets a list that never allows a notice. Past 100 keys no further
// notice of that kind is allowed.
export function createNoticeKeys(kind: BuildKind): NoticeKeys {
  if (kind !== 'development') {
    return NEVER;
  }
  const seen = new Set<string>();
  return {
    firstTime(key) {
      if (seen.has(key) || seen.size >= NOTICE_KEY_LIMIT) {
        return false;
      }
      seen.add(key);
      return true;
    },
  };
}

// Key for a notice raised once per pair of values.
export function pairKey(a: string, b: string): string {
  return JSON.stringify([a, b]);
}

const QUOTED_VALUE_LIMIT = 64;

// Shortens an untrusted value quoted in a notice: at most 64 characters, then an ellipsis and the
// original length. A shortened value is also the key of a once-per-key list, so a huge value is
// neither printed nor stored in full.
export function shortenQuoted(value: string): string {
  return value.length <= QUOTED_VALUE_LIMIT
    ? value
    : `${value.slice(0, QUOTED_VALUE_LIMIT)}… (${value.length} characters)`;
}
