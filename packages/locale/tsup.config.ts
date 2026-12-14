import { PreservedModuleEsmPlugin } from '@gears-frontx/build-tools';
import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/root/index.ts',
    date: 'src/date/index.ts',
    number: 'src/number/index.ts',
    name: 'src/name/index.ts',
  },
  format: ['esm'],
  clean: true,
  sourcemap: true,
  splitting: false,
  esbuildPlugins: [new PreservedModuleEsmPlugin().toEsbuildPlugin()],
});
