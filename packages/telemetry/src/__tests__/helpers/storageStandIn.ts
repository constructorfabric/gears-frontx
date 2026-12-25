// A browser-storage stand-in for the identifier-storage tests: it records every call and its
// reads, writes and removals can be made to throw, for every key (`fail`) or for some keys only
// (`failKeys`). `data` is the content, for a test to read or to change "from outside the client"
// without recording a call.
export type StorageCall = { op: 'get' | 'set' | 'remove'; key: string };

export function storageStandIn(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  const calls: StorageCall[] = [];
  const fail = { get: false, set: false, remove: false };
  const failKeys = { get: new Set<string>(), set: new Set<string>(), remove: new Set<string>() };
  const storage = {
    getItem(key: string) {
      calls.push({ op: 'get', key });
      if (fail.get || failKeys.get.has(key)) {
        throw new Error('storage read blocked');
      }
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      calls.push({ op: 'set', key });
      if (fail.set || failKeys.set.has(key)) {
        throw new Error('storage full');
      }
      data.set(key, String(value));
    },
    removeItem(key: string) {
      calls.push({ op: 'remove', key });
      if (fail.remove || failKeys.remove.has(key)) {
        throw new Error('storage removal blocked');
      }
      data.delete(key);
    },
    clear() {
      data.clear();
    },
    key(index: number) {
      return [...data.keys()][index] ?? null;
    },
    get length() {
      return data.size;
    },
  };
  return { storage, data, calls, fail, failKeys };
}

export const SESSION_KEY = 'telemetry_session';
export const DEVICE_KEY = 'telemetry_device_id';
export const MARKERS_KEY = 'telemetry_identifier_markers';

/** The value the identifier store records under the markers key. */
export function storedMarkers(revocation: string, reset: string) {
  return JSON.stringify({ revocation, reset });
}

export function storedSession(id: string, startTime: number, lastActivity = startTime) {
  return JSON.stringify({ id, startTime, lastActivity });
}
