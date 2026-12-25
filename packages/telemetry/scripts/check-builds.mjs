// Post-build check for the dev-builds definition of done: both builds exist, the production
// bundles carry no dev-inspector code, the development bundles do, and the package's
// `development` export condition points at them. Production stays inspector-free only because
// tsup tree-shakes the inspector away; this check fails the build if that ever stops holding.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const INSPECTOR_MARKERS = ['[telemetry:dev]', 'groupCollapsed'];
const failures = [];

function read(file) {
  const path = join(root, file);
  if (!existsSync(path)) {
    failures.push(`${file} is missing`);
    return '';
  }
  const text = readFileSync(path, 'utf8');
  // An empty bundle holds no forbidden string either, so the checks below would pass on it.
  if (text.trim() === '') failures.push(`${file} is empty`);
  return text;
}

for (const file of ['dist/index.js', 'dist/index.cjs']) {
  const code = read(file);
  for (const marker of INSPECTOR_MARKERS) {
    if (code.includes(marker)) failures.push(`${file} (production) contains "${marker}"`);
  }
}

for (const file of ['dist/development/index.js', 'dist/development/index.cjs']) {
  const code = read(file);
  if (code && !code.includes('[telemetry:dev]')) {
    failures.push(`${file} (development) lacks "[telemetry:dev]"`);
  }
}

const development = JSON.parse(read('package.json')).exports?.['.']?.development;
if (development?.import?.default !== './dist/development/index.js' || development?.import?.types !== './dist/index.d.ts') {
  failures.push('package.json exports["."].development.import is not ./dist/development/index.js');
}
if (development?.require?.default !== './dist/development/index.cjs' || development?.require?.types !== './dist/index.d.cts') {
  failures.push('package.json exports["."].development.require is not ./dist/development/index.cjs');
}

// The reporter entry: files, declarations, the manifest export, and no client code. The client
// strings are asserted present in dist/index.js first, so the absence check cannot pass vacuously.
const CLIENT_MARKERS = ['telemetry/element-hook', 'matchMedia'];
const indexCode = read('dist/index.js');
for (const marker of CLIENT_MARKERS) {
  if (indexCode && !indexCode.includes(marker)) {
    failures.push(`dist/index.js lacks the client string "${marker}", so the reporter check would be vacuous`);
  }
}
for (const file of ['dist/reporter.js', 'dist/reporter.cjs']) {
  const code = read(file);
  for (const marker of CLIENT_MARKERS) {
    if (code.includes(marker)) failures.push(`${file} contains client code "${marker}"`);
  }
}
for (const file of ['dist/reporter.d.ts', 'dist/reporter.d.cts']) read(file);
for (const file of ['dist/development/reporter.js', 'dist/development/reporter.cjs']) {
  if (existsSync(join(root, file))) failures.push(`${file} exists; the reporter has no development build`);
}
const reporterExport = JSON.parse(read('package.json')).exports?.['./reporter'];
if (
  reporterExport?.import?.types !== './dist/reporter.d.ts' ||
  reporterExport?.import?.default !== './dist/reporter.js' ||
  reporterExport?.require?.types !== './dist/reporter.d.cts' ||
  reporterExport?.require?.default !== './dist/reporter.cjs' ||
  reporterExport?.development !== undefined
) {
  failures.push('package.json exports["./reporter"] does not point at the reporter build');
}

if (failures.length > 0) {
  console.error(`check-builds: ${failures.length} problem(s):\n  - ${failures.join('\n  - ')}`);
  process.exit(1);
}
console.log('check-builds: production and development builds are as expected.');
