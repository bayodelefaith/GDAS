import { generateSync } from 'otplib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Role } from '@gdas/shared';
import { startTestApp, TEST_PASSWORD, type TestApp } from '../helpers/harness';

describe('auth (real HTTP, Postgres, Redis)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await startTestApp();
  });
  afterAll(async () => {
    await t?.close();
  });

  const secretFrom = (otpauthUrl: string) => new URL(otpauthUrl).searchParams.get('secret')!;

  it('logs in an attendant with email, reads /me, and never leaks hashes', async () => {
    const u = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const { res, client } = await t.loginAs(u.email);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      requires2fa: false,
      requires2faEnrolment: false,
      mustChangePassword: false,
    });

    const me = await client.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ role: 'STORE_ATTENDANT', email: u.email });
    expect(me.body.locationIds).toHaveLength(1);
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|pinHash|totpSecret|recoveryCode/);
    expect(Array.isArray(me.body.abilityRules)).toBe(true);
  });

  it('logs in by phone in any Nigerian format', async () => {
    await t.createUser({ role: Role.STORE_ATTENDANT, phone: '+2348031110001' });
    const { res } = await t.loginAs('0803 111 0001');
    expect(res.status).toBe(200);
  });

  it('gives the same answer for a wrong password and an unknown user', async () => {
    const u = await t.createUser({ role: Role.STORE_ATTENDANT });
    const anon = await t.client();
    const wrong = await anon.post('/auth/login', {
      identifier: u.email,
      password: 'definitely-wrong-1',
    });
    const unknown = await anon.post('/auth/login', {
      identifier: 'nobody@test.example',
      password: 'definitely-wrong-1',
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message);
  });

  it('rejects requests without a session and without a CSRF token', async () => {
    expect((await t.http().get('/api/v1/auth/me')).status).toBe(401);
    const noCsrf = await t
      .http()
      .post('/api/v1/auth/login')
      .send({ identifier: 'a@b.co', password: 'x' });
    expect(noCsrf.status).toBe(403);
  });

  it('locks the account for 15 minutes after 5 wrong passwords, and records history', async () => {
    const u = await t.createUser({ role: Role.STORE_ATTENDANT });
    const anon = await t.client();
    for (let i = 0; i < 5; i++) {
      expect(
        (await anon.post('/auth/login', { identifier: u.email, password: 'wrong-password-1' }))
          .status,
      ).toBe(401);
    }
    const locked = await anon.post('/auth/login', { identifier: u.email, password: TEST_PASSWORD });
    expect(locked.status).toBe(401);
    expect(locked.body.error.message).toMatch(/locked/i);
    const row = await t.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(await t.prisma.loginEvent.count({ where: { userId: u.id, reason: 'LOCKOUT' } })).toBe(1);
    expect(
      await t.prisma.auditLog.count({ where: { entityId: u.id, action: 'LOGIN_LOCKOUT' } }),
    ).toBe(1);
  });

  it('ADMIN must enrol two-step verification before anything else works', async () => {
    const admin = await t.createUser({ role: Role.ADMIN });
    const { res, client } = await t.loginAs(admin.email);
    expect(res.body.requires2faEnrolment).toBe(true);

    const blocked = await client.get('/jobs/status');
    expect(blocked.status).toBe(401);
    expect(blocked.body.error.code).toBe('TWO_FACTOR_REQUIRED');

    const start = await client.post('/auth/2fa/enrol/start');
    expect(start.status).toBe(200);
    expect(start.body.qrDataUrl).toMatch(/^data:image\/png/);
    const secret = secretFrom(start.body.otpauthUrl);

    expect((await client.post('/auth/2fa/enrol/confirm', { code: '000000' })).status).toBe(400);
    const confirm = await client.post('/auth/2fa/enrol/confirm', {
      code: generateSync({ secret }),
    });
    expect(confirm.status).toBe(200);
    expect(confirm.body.recoveryCodes).toHaveLength(10);

    const stored = await t.prisma.user.findUniqueOrThrow({ where: { id: admin.id } });
    expect(stored.totpEnabled).toBe(true);
    expect(stored.totpSecretEnc).not.toContain(secret); // encrypted at rest
    expect(stored.recoveryCodeHashes).toHaveLength(10);

    expect((await client.get('/jobs/status')).status).toBe(200);
  });

  it('second login needs a TOTP code; a code works once; recovery codes work once', async () => {
    const admin = await t.createUser({ role: Role.ADMIN });
    const first = await t.loginAs(admin.email);
    const start = await first.client.post('/auth/2fa/enrol/start');
    const secret = secretFrom(start.body.otpauthUrl);
    const { body } = await first.client.post('/auth/2fa/enrol/confirm', {
      code: generateSync({ secret }),
    });
    const recovery: string[] = body.recoveryCodes;

    const second = await t.loginAs(admin.email);
    expect(second.res.body.requires2fa).toBe(true);
    const gated = await second.client.get('/auth/me');
    expect(gated.status).toBe(401);
    expect(gated.body.error.code).toBe('TWO_FACTOR_REQUIRED');
    expect((await second.client.post('/auth/2fa/verify', { code: '123456' })).status).toBe(401);

    const code = generateSync({ secret });
    expect((await second.client.post('/auth/2fa/verify', { code })).status).toBe(200);
    expect((await second.client.get('/jobs/status')).status).toBe(200);

    const third = await t.loginAs(admin.email);
    expect((await third.client.post('/auth/2fa/verify', { code })).status).toBe(401); // replay refused

    const fourth = await t.loginAs(admin.email);
    expect(
      (await fourth.client.post('/auth/2fa/verify', { recoveryCode: recovery[0] })).status,
    ).toBe(200);
    const fifth = await t.loginAs(admin.email);
    expect(
      (await fifth.client.post('/auth/2fa/verify', { recoveryCode: recovery[0] })).status,
    ).toBe(401); // single use
    expect(
      (await t.prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).recoveryCodeHashes,
    ).toHaveLength(9);
  });

  it('forces a password change when required, and enforces the password policy', async () => {
    const u = await t.createUser({ role: Role.STORE_ATTENDANT, mustChangePassword: true });
    const { res, client } = await t.loginAs(u.email);
    expect(res.body.mustChangePassword).toBe(true);
    expect((await client.get('/products')).status).not.toBe(200); // blocked until changed
    expect(
      (await client.post('/auth/password/change', { current: TEST_PASSWORD, new: 'short' })).status,
    ).toBe(400);
    expect(
      (await client.post('/auth/password/change', { current: TEST_PASSWORD, new: 'Password123' }))
        .status,
    ).toBe(400);
    expect(
      (
        await client.post('/auth/password/change', {
          current: 'wrong-current-1',
          new: 'Another-Good-Pass-77',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await client.post('/auth/password/change', {
          current: TEST_PASSWORD,
          new: 'Another-Good-Pass-77',
        })
      ).status,
    ).toBe(200);
    expect((await client.get('/auth/me')).body.pending).toEqual([]);
    expect((await t.loginAs(u.email, 'Another-Good-Pass-77')).res.status).toBe(200);
  });

  it('password reset: email token works once and revokes sessions', async () => {
    const u = await t.createUser({ role: Role.STORE_ATTENDANT });
    const live = await t.loginAs(u.email);
    const anon = await t.client();
    expect((await anon.post('/auth/password/forgot', { identifier: u.email })).status).toBe(200);
    expect(
      (await anon.post('/auth/password/forgot', { identifier: 'ghost@test.example' })).status,
    ).toBe(200); // no enumeration

    const mail = await t.prisma.outboundMessage.findFirstOrThrow({
      where: { userId: u.id, templateKey: 'auth.password_reset' },
    });
    const token = new URL(mail.body.match(/https?:\/\/\S+/)![0]).searchParams.get('token')!;
    expect(
      (await anon.post('/auth/password/reset', { token, newPassword: 'Brand-New-Passphrase-5' }))
        .status,
    ).toBe(200);
    expect(
      (await anon.post('/auth/password/reset', { token, newPassword: 'Brand-New-Passphrase-6' }))
        .status,
    ).toBe(400); // single use
    expect((await live.client.get('/auth/me')).status).toBe(401); // old session revoked
    expect((await t.loginAs(u.email, 'Brand-New-Passphrase-5')).res.status).toBe(200);
  });

  it('PIN: switch user on a shared device, lock and unlock, five strikes', async () => {
    const a = await t.createUser({
      role: Role.STORE_ATTENDANT,
      locationCodes: ['LOC-CAT'],
      pin: '2580',
    });
    const b = await t.createUser({
      role: Role.STORE_ATTENDANT,
      locationCodes: ['LOC-CAT'],
      pin: '1357',
    });
    const { client } = await t.loginAs(a.email);

    expect(
      (await client.post('/auth/pin/switch', { userIdentifier: b.email, pin: '0000' })).status,
    ).toBe(401);
    const sw = await client.post('/auth/pin/switch', { userIdentifier: b.email, pin: '1357' });
    expect(sw.status).toBe(200);

    const { client: ca } = await t.loginAs(a.email);
    expect((await ca.post('/auth/lock')).status).toBe(200);
    const lockedMe = await ca.get('/auth/me');
    expect(lockedMe.status).toBe(200);
    expect(lockedMe.body.locked).toBe(true);
    const lockedOther = await ca.get('/auth/login-history');
    expect(lockedOther.status).toBe(403);
    expect(lockedOther.body.error.details.locked).toBe(true);
    expect((await ca.post('/auth/pin/unlock', { pin: '9999' })).status).toBe(401);
    expect((await ca.post('/auth/pin/unlock', { pin: '2580' })).status).toBe(200);
    expect((await ca.get('/auth/login-history')).status).toBe(200);

    const victim = await t.createUser({ role: Role.STORE_ATTENDANT, pin: '2468' });
    for (let i = 0; i < 5; i++)
      await client.post('/auth/pin/switch', { userIdentifier: victim.email, pin: '0000' });
    const afterStrikes = await client.post('/auth/pin/switch', {
      userIdentifier: victim.email,
      pin: '2468',
    });
    expect(afterStrikes.status).toBe(401); // correct PIN refused until a full password login
  });

  it('PIN switch never opens an account that needs two-step verification', async () => {
    const ops = await t.createUser({ role: Role.OPS_MANAGER, pin: '2580' });
    const a = await t.createUser({ role: Role.STORE_ATTENDANT });
    const { client } = await t.loginAs(a.email);
    expect(
      (await client.post('/auth/pin/switch', { userIdentifier: ops.email, pin: '2580' })).status,
    ).toBe(401);
  });

  it('login history is own-only except for ADMIN', async () => {
    const a = await t.createUser({ role: Role.STORE_ATTENDANT });
    const b = await t.createUser({ role: Role.STORE_ATTENDANT });
    const { client } = await t.loginAs(a.email);
    expect((await client.get('/auth/login-history')).body.items.length).toBeGreaterThan(0);
    expect((await client.get(`/auth/login-history?userId=${b.id}`)).status).toBe(403);
    const admin = await t.createUser({ role: Role.ADMIN });
    expect((await (await t.as(admin)).get(`/auth/login-history?userId=${b.id}`)).status).toBe(200);
  });

  it('logout destroys the session', async () => {
    const u = await t.createUser({ role: Role.STORE_ATTENDANT });
    const { client } = await t.loginAs(u.email);
    expect((await client.post('/auth/logout')).status).toBe(200);
    expect((await client.get('/auth/me')).status).toBe(401);
  });

  it('a request still running when its session ends or locks cannot undo that', async () => {
    const user = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const start = async () =>
      (await t.sessions.create(user.id, { idleSeconds: 3600, absoluteSeconds: 43200 })).id;

    // Signed out everywhere (a password reset, say) after the request read the session but before it finished.
    const gone = await start();
    const readBefore = (await t.sessions.get(gone))!;
    await t.sessions.destroyAllForUser(user.id);
    await t.sessions.touch(gone, readBefore);
    expect(await t.sessions.get(gone)).toBeNull();
    // Nor can a change to the session itself, such as locking the till.
    await t.sessions.save(gone, { ...readBefore, locked: true });
    expect(await t.sessions.get(gone)).toBeNull();

    // The till was locked in the meantime: it stays locked.
    const till = await start();
    const unlocked = (await t.sessions.get(till))!;
    await t.sessions.save(till, { ...unlocked, locked: true });
    await t.sessions.touch(till, unlocked);
    expect((await t.sessions.get(till))!.locked).toBe(true);

    // An ordinary request still keeps the session alive.
    const busy = await start();
    const before = (await t.sessions.get(busy))!;
    await t.sessions.save(busy, { ...before, lastSeenAt: before.lastSeenAt - 60_000 });
    await t.sessions.touch(busy, (await t.sessions.get(busy))!);
    expect(Date.now() - (await t.sessions.get(busy))!.lastSeenAt).toBeLessThan(5_000);
  });

  it('lists your own signed-in devices, signs one out, and signs out all the others', async () => {
    const u = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const here = await t.loginAs(u.email);
    const tablet = await t.loginAs(u.email);
    const phone = await t.loginAs(u.email);
    const other = await t.createUser({ role: Role.STORE_ATTENDANT, locationCodes: ['LOC-CAT'] });
    const stranger = await t.loginAs(other.email);

    const list = await here.client.get('/auth/sessions');
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(3);
    expect(list.body.items.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
    // the session id is the sign-in secret: only a one-way name for it is shown
    const raw = JSON.stringify(list.body);
    for (const c of [here, tablet, phone]) expect(raw).not.toContain(c.sid!);
    const ref = (list.body.items as { ref: string; current: boolean }[]).find(
      (s) => !s.current,
    )!.ref;
    expect(ref).toMatch(/^[a-f0-9]{16}$/);

    // nobody can sign out someone else's session, and a made-up name is simply not found
    expect((await stranger.client.post(`/auth/sessions/${ref}/sign-out`)).status).toBe(404);
    expect((await here.client.post('/auth/sessions/not-a-ref/sign-out')).status).toBe(404);

    expect((await here.client.post(`/auth/sessions/${ref}/sign-out`)).status).toBe(200);
    const left = (await here.client.get('/auth/sessions')).body.items;
    expect(left).toHaveLength(2);
    expect(left.some((s: { ref: string }) => s.ref === ref)).toBe(false);

    const out = await here.client.post('/auth/sessions/sign-out-others');
    expect(out.body).toEqual({ signedOut: 1 });
    expect((await tablet.client.get('/auth/me')).status).toBe(401);
    expect((await phone.client.get('/auth/me')).status).toBe(401);
    expect((await here.client.get('/auth/me')).status).toBe(200);
    // the other person is untouched
    expect((await stranger.client.get('/auth/me')).status).toBe(200);
    const audit = await t.prisma.auditLog.findMany({
      where: { entityId: u.id, action: { in: ['SESSION_SIGNED_OUT', 'SESSIONS_SIGNED_OUT'] } },
    });
    expect(audit.map((a) => a.action).sort()).toEqual([
      'SESSIONS_SIGNED_OUT',
      'SESSION_SIGNED_OUT',
    ]);
    expect((await (await t.client()).get('/auth/sessions')).status).toBe(401);
  });

  it('rate limits login to 10 per minute per IP', async () => {
    const anon = await t.client(undefined, '203.0.113.9');
    const codes: number[] = [];
    for (let i = 0; i < 14; i++)
      codes.push(
        (
          await anon.post('/auth/login', {
            identifier: 'rl@test.example',
            password: 'x-wrong-pass-1',
          })
        ).status,
      );
    expect(codes).toContain(429);
  });
});
