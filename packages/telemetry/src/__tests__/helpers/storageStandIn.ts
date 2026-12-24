// A browser-storage stand-in for the identifier-storage tests: it records every call and its
// reads, writes and removals can be made to throw. `data` is the content, for a test to read or
// to change "from outside the client" without recording a call.
export type StorageCall = { op: 'get' | 'set' | 'remove'; key: string };

export function storageStandIn(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  const calls: StorageCall[] = [];
  const fail = { get: false, set: false, remove: false };
  const storage = {
    getItem(key: string) {
      calls.push({ op: 'get', key });
      if (fail.get) {
        throw new Error('storage read blocked');
      }
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      calls.push({ op: 'set', key });
      if (fail.set) {
        throw new Error('storage full');
      }
      data.set(key, String(value));
    },
    removeItem(key: string) {
      calls.push({ op: 'remove', key });
      if (fail.remove) {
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
  return { storage, data, calls, fail };
}

export const SESSION_KEY = 'telemetry_session';
export const DEVICE_KEY = 'telemetry_device_id';

export function storedSession(id: string, startTime: number, lastActivity = startTime) {
  return JSON.stringify({ id, startTime, lastActivity });
}
