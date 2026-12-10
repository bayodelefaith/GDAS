import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Test } from '@nestjs/testing';
import { FILE_STORAGE, type FileStorage } from '../../src/files/file-storage';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaPg } from '@prisma/adapter-pg';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { Client } from 'pg';
import request from 'supertest';
import type { Role } from '@gdas/shared';
import { hashSecret } from '../../src/auth/password';
import { SESSION_COOKIE } from '../../src/auth/auth.guard';
import { SessionService } from '../../src/auth/session.service';
import { configureApp } from '../../src/bootstrap';
import { parseEnv } from '../../src/config/env';
import { PrismaClient } from '../../src/generated/prisma/client';
import { runBaseSeed } from '../../prisma/seed/base';
import { exampleEnv } from './env';

export const TEST_PASSWORD = 'Correct-Horse-Battery-9';

/**
 * Real HTTP pipeline against real Postgres and Redis.
 *  - CI: Testcontainers (needs a Docker daemon).
 *  - Local without Testcontainers: set TEST_PG_ADMIN_URL (a superuser URL on a running Postgres, e.g.
 *    postgresql://gdas:gdas@localhost:5433/postgres) and TEST_REDIS_URL (e.g. redis://localhost:6379/5).
 *    A throwaway database is created per test file and dropped afterwards.
 */
export async function startTestApp(
  opts: { fileStorage?: FileStorage; env?: Record<string, string> } = {},
) {
  let pgContainer: StartedPostgreSqlContainer | undefined;
  let redisContainer: StartedRedisContainer | undefined;
  let databaseUrl: string;
  let redisUrl: string;
  let dropDb: (() => Promise<void>) | undefined;

  if (process.env.TEST_PG_ADMIN_URL && process.env.TEST_REDIS_URL) {
    const name = `gdas_t_${randomBytes(5).toString('hex')}`;
    const admin = new Client({ connectionString: process.env.TEST_PG_ADMIN_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.end();
    const u = new URL(process.env.TEST_PG_ADMIN_URL);
    u.pathname = `/${name}`;
    databaseUrl = u.toString();
    redisUrl = process.env.TEST_REDIS_URL;
    dropDb = async () => {
      const c = new Client({ connectionString: process.env.TEST_PG_ADMIN_URL });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    };
  } else {
    [pgContainer, redisContainer] = await Promise.all([
      new PostgreSqlContainer('postgres:17-alpine').start(),
      new RedisContainer('redis:7-alpine').start(),
    ]);
    databaseUrl = pgContainer.getConnectionUri();
    redisUrl = redisContainer.getConnectionUrl();
  }

  // Apply the real migrations (the same SQL production runs).
  const migrationsDir = resolve(__dirname, '../../prisma/migrations');
  const pg = new Client({ connectionString: databaseUrl });
  await pg.connect();
  for (const dir of readdirSync(migrationsDir)
    .filter((d) => /^\d+_/.test(d))
    .sort()) {
    await pg.query(readFileSync(resolve(migrationsDir, dir, 'migration.sql'), 'utf8'));
  }
  await pg.end();

  const envVars = exampleEnv({
    NODE_ENV: 'test',
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    // The two-step suites test the rule itself; a test can pass TWO_FACTOR: 'off' to check sign-in without it (D38).
    TWO_FACTOR: 'required',
    ...opts.env,
  });
  Object.assign(process.env, envVars);
  const env = parseEnv(process.env);

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
  await runBaseSeed(prisma, envVars);

  const { AppModule } = await import('../../src/app.module');
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (opts.fileStorage) builder = builder.overrideProvider(FILE_STORAGE).useValue(opts.fileStorage);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  configureApp(app, env);
  await app.init();
  const sessions = app.get(SessionService);

  const http = () => request(app.getHttpServer());

  /** Creates an ACTIVE user (password TEST_PASSWORD) with the given role and location scope. */
  async function createUser(opts: {
    role: Role;
    locationCodes?: string[];
    name?: string;
    email?: string;
    phone?: string;
    pin?: string;
    totp?: boolean;
    mustChangePassword?: boolean;
    isAdvisor?: boolean;
    discountLimitPct?: string;
  }) {
    const email = opts.email ?? `u${randomBytes(4).toString('hex')}@test.example`;
    const user = await prisma.user.create({
      data: {
        name: opts.name ?? `Test ${opts.role}`,
        email,
        phone: opts.phone,
        role: opts.role,
        status: 'ACTIVE',
        passwordHash: await hashSecret(TEST_PASSWORD),
        pinHash: opts.pin ? await hashSecret(opts.pin) : null,
        mustChangePassword: opts.mustChangePassword ?? false,
        isAdvisor: opts.isAdvisor ?? true,
        discountLimitPct: opts.discountLimitPct,
        locations: opts.locationCodes?.length
          ? {
              create: (
                await prisma.location.findMany({ where: { code: { in: opts.locationCodes } } })
              ).map((l) => ({ locationId: l.id })),
            }
          : undefined,
      },
    });
    return { ...user, email };
  }

  /** A client signed in as `user` without going through login (fast). Adds the CSRF header automatically. */
  async function as(user: { id: string }) {
    const { id } = await sessions.create(user.id, { idleSeconds: 3600, absoluteSeconds: 43200 });
    return client(id);
  }

  async function client(
    sessionId?: string,
    ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
  ) {
    const csrf = (await http().get('/api/v1/csrf').set('X-Forwarded-For', ip)).body
      .csrfToken as string;
    const cookie = [`gdas_csrf=${csrf}`, sessionId ? `${SESSION_COOKIE}=${sessionId}` : '']
      .filter(Boolean)
      .join('; ');
    const withAuth = (t: request.Test) =>
      t.set('Cookie', cookie).set('X-CSRF-Token', csrf).set('X-Forwarded-For', ip);
    return {
      get: (url: string) => withAuth(http().get(`/api/v1${url}`)),
      post: (url: string, body?: object) => withAuth(http().post(`/api/v1${url}`)).send(body ?? {}),
      put: (url: string, body?: object) => withAuth(http().put(`/api/v1${url}`)).send(body ?? {}),
      patch: (url: string, body?: object) =>
        withAuth(http().patch(`/api/v1${url}`)).send(body ?? {}),
      delete: (url: string) => withAuth(http().delete(`/api/v1${url}`)),
      csrf,
      cookie,
    };
  }

  /** Real login through the HTTP API; returns a client carrying the new session cookie. */
  async function loginAs(identifier: string, password = TEST_PASSWORD) {
    const anon = await client();
    const res = await anon.post('/auth/login', { identifier, password });
    const setCookie = (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];
    const sid = setCookie.map((c) => c.match(/gdas_sid=([^;]+)/)?.[1]).find(Boolean);
    return { res, client: await client(sid ? decodeURIComponent(sid) : undefined), sid };
  }

  async function close() {
    await app.close();
    await prisma.$disconnect();
    await Promise.all([pgContainer?.stop(), redisContainer?.stop()]);
    await dropDb?.();
  }

  return {
    app,
    prisma,
    env,
    http,
    createUser,
    as,
    client,
    loginAs,
    close,
    sessions,
    databaseUrl,
    redisUrl,
  };
}

export type TestApp = Awaited<ReturnType<typeof startTestApp>>;
