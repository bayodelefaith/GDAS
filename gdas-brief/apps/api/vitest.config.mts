import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC emits decorator metadata, which NestJS dependency injection needs.
const plugins = [swc.vite({ module: { type: 'es6' } })];

// Unit and integration tests run with the safe example settings, never a developer's own .env: importing a service that uses Prisma
// loads the app config module, which validates the whole environment. With no .env (CI) that check failed outside
// any test. The example values are the documented development defaults and reach no real service.
const exampleEnv = parseEnv(readFileSync(resolve(process.cwd(), '../../.env.example'), 'utf8'));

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
          // Same safe defaults as the unit tests; the harness then sets each file's own database and Redis.
          env: { ...exampleEnv, NODE_ENV: 'test' },
          testTimeout: 120_000,
          hookTimeout: Number(process.env.TEST_HOOK_TIMEOUT ?? 180_000),
          fileParallelism: false,
        },
      },
    ],
  },
});
