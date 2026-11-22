import { describe, expect, it } from 'vitest';
import { exampleEnv } from '../../test/helpers/env';
import { EnvValidationError, parseEnv } from './env';

describe('parseEnv', () => {
  it('accepts .env.example as a valid development configuration', () => {
    const env = parseEnv(exampleEnv());
    expect(env.TZ).toBe('Africa/Lagos');
    expect(env.API_PORT).toBe(3000);
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.SMS_ALLOWLIST).toEqual([]);
  });

  it('fails fast listing every missing variable', () => {
    const raw = exampleEnv({ DATABASE_URL: undefined, REDIS_URL: undefined });
    try {
      parseEnv(raw);
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(EnvValidationError);
      const message = (e as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('REDIS_URL');
    }
  });

  it('requires the business timezone', () => {
    expect(() => parseEnv(exampleEnv({ TZ: 'UTC' }))).toThrow(/TZ/);
  });

  it('requires a 32-byte encryption key', () => {
    expect(() => parseEnv(exampleEnv({ FIELD_ENCRYPTION_KEY: 'base64:c2hvcnQ=' }))).toThrow(
      /FIELD_ENCRYPTION_KEY/,
    );
  });

  it('requires SES credentials when EMAIL_PROVIDER=ses', () => {
    expect(() => parseEnv(exampleEnv({ EMAIL_PROVIDER: 'ses' }))).toThrow(/SES_ACCESS_KEY_ID/);
  });

  it('requires Termii settings when SMS_PROVIDER=termii', () => {
    expect(() => parseEnv(exampleEnv({ SMS_PROVIDER: 'termii' }))).toThrow(/TERMII_API_KEY/);
  });

  it('parses the SMS allowlist as a list', () => {
    const env = parseEnv(exampleEnv({ SMS_ALLOWLIST: '+2348011111111, +2348022222222' }));
    expect(env.SMS_ALLOWLIST).toEqual(['+2348011111111', '+2348022222222']);
  });

  it('rejects the .env.example placeholders and dev providers in production', () => {
    let message = '';
    try {
      parseEnv(exampleEnv({ NODE_ENV: 'production' }));
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain('SESSION_SECRET');
    expect(message).toContain('CSRF_SECRET');
    expect(message).toContain('FIELD_ENCRYPTION_KEY');
    expect(message).toContain('EMAIL_PROVIDER');
    expect(message).toContain('SMS_PROVIDER');
  });

  it('accepts a proper production configuration', () => {
    const env = parseEnv(
      exampleEnv({
        NODE_ENV: 'production',
        SESSION_SECRET: 'a'.repeat(64),
        CSRF_SECRET: 'b'.repeat(48),
        FIELD_ENCRYPTION_KEY: `base64:${Buffer.alloc(32, 7).toString('base64')}`,
        EMAIL_PROVIDER: 'ses',
        SES_REGION: 'af-south-1',
        SES_ACCESS_KEY_ID: 'AKIAEXAMPLE',
        SES_SECRET_ACCESS_KEY: 'secret',
        SMS_PROVIDER: 'termii',
        TERMII_API_KEY: 'key',
        TERMII_BASE_URL: 'https://api.ng.termii.com',
      }),
    );
    expect(env.NODE_ENV).toBe('production');
  });
});
