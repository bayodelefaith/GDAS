import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // `prisma validate` and `generate` must work in CI without a database.
    url: process.env.DATABASE_URL ?? 'postgresql://gdas:gdas@localhost:5433/gdas?schema=public',
  },
});
