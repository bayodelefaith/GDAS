import { describe, expect, it } from 'vitest';
import { MAX_ATTEMPTS, backoffStrategy } from './backoff';
import { redisConnectionFromUrl } from './redis-connection';

describe('backoffStrategy (docs/02 §5)', () => {
  it('waits 30 s, 2 m, 10 m, 30 m, 2 h', () => {
    expect([1, 2, 3, 4, 5].map(backoffStrategy)).toEqual([
      30_000, 120_000, 600_000, 1_800_000, 7_200_000,
    ]);
  });

  it('allows five attempts and never indexes out of range', () => {
    expect(MAX_ATTEMPTS).toBe(5);
    expect(backoffStrategy(0)).toBe(30_000);
    expect(backoffStrategy(99)).toBe(7_200_000);
  });
});

describe('redisConnectionFromUrl', () => {
  it('parses host, port and db', () => {
    expect(redisConnectionFromUrl('redis://localhost:6380/2')).toMatchObject({
      host: 'localhost',
      port: 6380,
      db: 2,
      maxRetriesPerRequest: null,
    });
  });

  it('parses credentials and enables TLS for rediss://', () => {
    expect(redisConnectionFromUrl('rediss://user:p%40ss@cache.example.com:6379')).toMatchObject({
      username: 'user',
      password: 'p@ss',
      tls: {},
    });
  });
});
