import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { gatewayMiddleware } from './gateway';

const SECRET = 'a-gateway-secret-of-enough-length';
const run = (mw: ReturnType<typeof gatewayMiddleware>, ip: string, header?: string) => {
  const next = vi.fn();
  const json = vi.fn();
  const res = { status: vi.fn(() => ({ json })) } as unknown as Response;
  const req = {
    socket: { remoteAddress: ip },
    headers: header === undefined ? {} : { 'x-gateway-secret': header },
  } as unknown as Request;
  mw(req, res, next);
  return { next, res, json };
};

describe('API gateway check', () => {
  it('does nothing when no secret is set', () => {
    expect(run(gatewayMiddleware(undefined), '203.0.113.9').next).toHaveBeenCalled();
  });

  it('answers only calls that came through the web server, and Not found to everyone else', () => {
    const mw = gatewayMiddleware(SECRET);
    expect(run(mw, '10.0.0.7', SECRET).next).toHaveBeenCalled();
    for (const header of [undefined, 'wrong', '']) {
      const r = run(mw, '203.0.113.9', header);
      expect(r.next).not.toHaveBeenCalled();
      expect(r.res.status).toHaveBeenCalledWith(404);
      expect(r.json).toHaveBeenCalledWith({ error: { code: 'NOT_FOUND', message: 'Not found.' } });
    }
  });

  it('lets checks run on the machine itself through', () => {
    expect(run(gatewayMiddleware(SECRET), '127.0.0.1').next).toHaveBeenCalled();
  });
});
