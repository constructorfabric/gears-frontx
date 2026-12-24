import { defineConfig, type Options } from 'tsup';

export const common: Options = {
  entry: { index: 'src/index.ts' },
  format: ['cjs', 'esm'],
  sourcemap: true,
  splitting: false,
  treeshake: true,
};

// The reporter is a second, production-only entry: it has no development-only code, so the
// development build (tsup.development.config.ts) keeps `common` and builds `index` alone.
const reporterEntry = { reporter: 'src/reporter/index.ts' };

// The production build, which cleans dist/. tsup runs the entries of one config array at the same
// time, so the development build has its own config (tsup.development.config.ts) and the build
// script runs it only after this one has finished; otherwise this clean could erase its output.
export default defineConfig({
  ...common,
  entry: { ...common.entry, ...reporterEntry },
  outDir: 'dist',
  dts: true,
  clean: true,
  define: { __GEARS_BUILD_KIND__: JSON.stringify('production') },
});
