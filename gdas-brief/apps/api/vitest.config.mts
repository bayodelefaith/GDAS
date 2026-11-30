import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC emits decorator metadata, which NestJS dependency injection needs.
const plugins = [swc.vite({ module: { type: 'es6' } })];

// Unit tests run with the safe example settings, never a developer's own .env: importing a service that uses Prisma
// loads the app config module, which validates the whole environment. With no .env (CI) that check failed outside
// any test. The example values are the documented development defaults and reach no real service.
const exampleEnv = parseEnv(
  readFileSync(fileURLToPath(new URL('../../.env.example', import.meta.url)), 'utf8'),
);

export default defineConfig({
  test: {
    projects: [
      {
        plugins,
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts'],
          environment: 'node',
          env: { ...exampleEnv, NODE_ENV: 'test' },
        },
      },
      {
        plugins,
        test: {
          name: 'integration',
          include: ['test/integration/**/*.int.test.ts'],
          environment: 'node',
          testTimeout: 120_000,
          hookTimeout: Number(process.env.TEST_HOOK_TIMEOUT ?? 180_000),
          fileParallelism: false,
        },
      },
    ],
  },
});
