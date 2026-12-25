// Size check for the reporter entry: minifies the module build with esbuild, gzips it and fails
// when the result is above LIMIT.
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { transformSync } from 'esbuild';

// The measured size of the entry with the dialog, action and error calls, the flow tracker, the
// page clock, the stamp, the protocol version, the catalog version and the flow tracker's generation
// read (1385 bytes), rounded up to a multiple of 100 bytes. The DESIGN's 2 kB, 2048 bytes, is the
// target, so the limit stays at most 2000, the largest multiple of 100 within it.
export const LIMIT = 1400;

export function measureGzipMinified(path) {
  const { code } = transformSync(readFileSync(path, 'utf8'), { minify: true, format: 'esm' });
  return gzipSync(code).length;
}

export function checkSize(path, limit) {
  const size = measureGzipMinified(path);
  const empty = readFileSync(path, 'utf8').trim() === '';
  return { size, limit, ok: !empty && size <= limit };
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Compared by real path, so running the script through a symlink still runs the check.
let isEntry = false;
try {
  isEntry = realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
} catch {
  // A missing or non-path argv[1] is not the entry.
}
if (isEntry) {
  const { size, limit, ok } = checkSize(join(root, 'dist/reporter.js'), LIMIT);
  console.log(`check-reporter-size: dist/reporter.js is ${size} bytes minified and gzipped; limit ${limit}.`);
  if (!ok) {
    console.error('check-reporter-size: the reporter is empty or above its limit.');
    process.exit(1);
  }
}
