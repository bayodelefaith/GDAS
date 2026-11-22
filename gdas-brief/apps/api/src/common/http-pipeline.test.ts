import { Body, Controller, Get, Post, UseGuards, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Module } from '@nestjs/common';
import { ErrorCode, Role } from '@gdas/shared';
import type { NextFunction, Request, Response } from 'express';
import { LoggerModule } from 'nestjs-pino';
import request from 'supertest';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exampleEnv } from '../../test/helpers/env';
import { configureApp } from '../bootstrap';
import { parseEnv } from '../config/env';
import { AppError } from './app-error';
import { CSRF_COOKIE, isValidCsrfToken, signCsrfToken } from './csrf';
import { genReqId } from './logging';
import { Roles, RolesGuard } from './roles.guard';
import { createZodDto } from './zod';

const env = parseEnv(exampleEnv({ NODE_ENV: 'test' }));

class CreateThingDto extends createZodDto(
  z.object({ name: z.string().min(1), quantity: z.coerce.number().int().positive() }).strict(),
) {}

@Controller('things')
class ThingsController {
  @Get('ok')
  ok() {
    return { ok: true };
  }

  @Post()
  create(@Body() body: CreateThingDto) {
    return { name: body.name, quantity: body.quantity };
  }

  @Get('stock-error')
  stockError() {
    throw new AppError(ErrorCode.INSUFFICIENT_STOCK, 'Only 3 bags left.', { available: '3.000' });
  }

  @Get('boom')
  boom() {
    throw new Error('database password is hunter2');
  }

  @Get('admin-only')
  @UseGuards(RolesGuard)
  @Roles(Role.ADMIN)
  adminOnly() {
    return { secret: 'ok' };
  }
}

@Module({
  imports: [LoggerModule.forRoot({ pinoHttp: { level: 'silent', genReqId } })],
  controllers: [ThingsController],
})
class TestModule {}

/** Test-only: lets a request pretend to be a signed-in user via `x-test-role`. */
function fakeUser(req: Request, _res: Response, next: NextFunction): void {
  const role = req.headers['x-test-role'];
  if (typeof role === 'string') (req as Request & { user?: unknown }).user = { id: 'u1', role };
  next();
}

describe('HTTP pipeline', () => {
  let app: NestExpressApplication;
  let http: { get: (u: string) => request.Test; post: (u: string) => request.Test };

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(TestModule, { logger: false });
    app.use(fakeUser);
    configureApp(app, env);
    await app.init();
    const server = app.getHttpServer();
    http = { get: (u) => request(server).get(u), post: (u) => request(server).post(u) };
  });

  afterAll(async () => {
    await (app as INestApplication).close();
  });

  /** A POST carrying the cookie and (by default) the matching header. */
  const withToken = (req: request.Test, token: string, header = token) =>
    req.set('Cookie', `${CSRF_COOKIE}=${token}`).set('x-csrf-token', header);

  const csrf = async () => {
    const res = await http.get('/api/v1/things/ok');
    const cookie = (res.headers['set-cookie'] as unknown as string[] | undefined)
      ?.find((c) => c.startsWith(`${CSRF_COOKIE}=`))
      ?.split(';')[0]
      ?.slice(CSRF_COOKIE.length + 1);
    expect(cookie).toBeTruthy();
    return decodeURIComponent(cookie as string);
  };

  it('serves under /api/v1, sets security headers, issues a CSRF cookie and echoes a request id', async () => {
    const res = await request(app.getHttpServer()).get('/api/v1/things/ok');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(String(res.headers['set-cookie'])).toContain(`${CSRF_COOKIE}=`);
  });

  it('reuses a sane incoming X-Request-Id and replaces a bad one', async () => {
    const good = await request(app.getHttpServer())
      .get('/api/v1/things/ok')
      .set('x-request-id', 'req-12345678');
    expect(good.headers['x-request-id']).toBe('req-12345678');
    const bad = await request(app.getHttpServer())
      .get('/api/v1/things/ok')
      .set('x-request-id', 'x y');
    expect(bad.headers['x-request-id']).not.toBe('x y');
  });

  describe('CSRF', () => {
    it('rejects a state-changing request without a token (standard error shape)', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/v1/things')
        .send({ name: 'seed', quantity: 1 });
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect(res.body.error.requestId).toBe(res.headers['x-request-id']);
    });

    it('rejects a header that does not match the cookie', async () => {
      const token = await csrf();
      const other = signCsrfToken(env.CSRF_SECRET);
      const res = await withToken(http.post('/api/v1/things'), token, other).send({
        name: 'seed',
        quantity: 1,
      });
      expect(token).not.toBe(other);
      expect(res.status).toBe(403);
    });

    it('rejects a forged token even when cookie and header agree', async () => {
      const forged = 'nonce.not-a-real-signature';
      const res = await request(app.getHttpServer())
        .post('/api/v1/things')
        .set('Cookie', `${CSRF_COOKIE}=${forged}`)
        .set('x-csrf-token', forged)
        .send({ name: 'seed', quantity: 1 });
      expect(res.status).toBe(403);
    });

    it('accepts cookie plus matching header', async () => {
      const token = await csrf();
      const res = await withToken(http.post('/api/v1/things'), token).send({
        name: 'seed',
        quantity: 2,
      });
      expect(res.status).toBe(201);
      expect(res.body).toEqual({ name: 'seed', quantity: 2 });
    });

    it('does not apply to provider webhooks (they verify their own signatures)', async () => {
      const res = await request(app.getHttpServer()).post('/api/v1/webhooks/ses').send({});
      expect(res.status).toBe(404); // reached routing, not blocked by CSRF
    });

    it('signs and verifies tokens', () => {
      const token = signCsrfToken(env.CSRF_SECRET);
      expect(isValidCsrfToken(env.CSRF_SECRET, token)).toBe(true);
      expect(isValidCsrfToken('another-secret-another-secret-123', token)).toBe(false);
      expect(isValidCsrfToken(env.CSRF_SECRET, undefined)).toBe(false);
    });
  });

  describe('validation and errors', () => {
    it('returns VALIDATION_FAILED with per-field issues, and rejects unknown fields', async () => {
      const token = await csrf();
      const res = await withToken(http.post('/api/v1/things'), token).send({
        name: '',
        quantity: -1,
        extra: true,
      });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(res.body.error.details.issues.length).toBeGreaterThanOrEqual(2);
      expect(res.body.error.requestId).toBeTruthy();
    });

    it('maps AppError codes to their HTTP status with details', async () => {
      const res = await http.get('/api/v1/things/stock-error');
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'INSUFFICIENT_STOCK',
        message: 'Only 3 bags left.',
        details: { available: '3.000' },
      });
    });

    it('never leaks internals on unexpected errors', async () => {
      const res = await http.get('/api/v1/things/boom');
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('INTERNAL');
      expect(JSON.stringify(res.body)).not.toContain('hunter2');
    });

    it('uses the same shape for unknown routes', async () => {
      const res = await http.get('/api/v1/nope');
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    });
  });

  describe('RolesGuard (Phase 0 stand-in)', () => {
    it('answers 401 when nobody is signed in', async () => {
      const res = await http.get('/api/v1/things/admin-only');
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });

    it('answers 403 for a non-admin role', async () => {
      for (const role of [
        Role.OPS_MANAGER,
        Role.STORE_ATTENDANT,
        Role.SUPPLY_OFFICER,
        Role.FARM_MANAGER,
      ]) {
        const res = await http.get('/api/v1/things/admin-only').set('x-test-role', role);
        expect(res.status, role).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    });

    it('allows ADMIN', async () => {
      const res = await http.get('/api/v1/things/admin-only').set('x-test-role', Role.ADMIN);
      expect(res.status).toBe(200);
    });
  });
});
