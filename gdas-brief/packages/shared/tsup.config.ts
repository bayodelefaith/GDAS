import { defineConfig } from 'tsup';

export default defineConfig((options) => ({
  entry: ['src/index.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  // The watcher must not empty `dist` when it starts: `pnpm dev` has just built it, and the API compiles against it at the
  // same moment. Cleaning there leaves the API without types, it fails to compile, and it then waits for ever.
  clean: !options.watch,
  sourcemap: true,
  target: 'es2022',
}));
