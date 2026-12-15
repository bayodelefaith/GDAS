import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ErrorCode, Role, looksLikeEmail, normalizePhone } from '@gdas/shared';
import type { Redis } from 'ioredis';
import { generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { decryptField, encryptField } from '../common/field-crypto';
import { APP_ENV } from '../config/app-config.module';
import type { Env } from '../config/env';
import type { User } from '../generated/prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { REDIS } from '../redis/redis.module';
import { SettingsService } from '../settings/settings.service';
import { passwordProblems, pinProblems } from './password-policy';
import { hashSecret, verifySecret } from './password';
import { type PendingStep, type SessionData, SessionService } from './session.service';

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const MAX_PIN_FAILS = 5;
// D42: the Sales Manager handles money and approvals, so is treated like the Operations Manager here.
const ROLES_REQUIRING_2FA: readonly string[] = [Role.ADMIN, Role.OPS_MANAGER, Role.SALES_MANAGER];

export interface ClientInfo {
  ip?: string;
  userAgent?: string;
}

export interface LoginResult {
  sessionId: string;
  requires2fa: boolean;
  requires2faEnrolment: boolean;
  mustChangePassword: boolean;
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const LOGIN_FAILED = 'Incorrect email, phone or password.';

@Injectable()
export class AuthService {
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  // ---------------------------------------------------------------- identity helpers

  private async findByIdentifier(identifier: string): Promise<User | null> {
    const id = identifier.trim();
    if (looksLikeEmail(id))
      return this.prisma.user.findUnique({ where: { email: id.toLowerCase() } });
    const phone = normalizePhone(id);
    return phone ? this.prisma.user.findUnique({ where: { phone } }) : null;
  }

  /** Whether sign-in asks for two-step verification at all (D38: off unless TWO_FACTOR=required). */
  private get twoFactorOn(): boolean {
    return this.env.TWO_FACTOR === 'required';
  }

  /** PIN switching never lands on an Admin or Ops account, nor on one with two-step set up. */
  private requires2fa(user: Pick<User, 'role' | 'totpEnabled'>): boolean {
    return user.totpEnabled || ROLES_REQUIRING_2FA.includes(user.role);
  }

  private async newSession(user: User, pending: PendingStep[], client: ClientInfo) {
    const adminOps = ROLES_REQUIRING_2FA.includes(user.role);
    const idleMinutes = await this.settings.getNumber(
      adminOps ? 'security.idleTimeoutMinutesAdminOps' : 'security.idleTimeoutMinutesOthers',
    );
    const absoluteHours = await this.settings.getNumber('security.absoluteSessionHours');
    return this.sessions.create(user.id, {
      idleSeconds: idleMinutes * 60,
      absoluteSeconds: absoluteHours * 3600,
      pending,
      ip: client.ip,
      userAgent: client.userAgent,
    });
  }

  private async loginEvent(
    userId: string | null,
    identifier: string,
    success: boolean,
    reason: string | null,
    client: ClientInfo,
  ) {
    await this.prisma.loginEvent.create({
      data: {
        userId,
        identifier: identifier.slice(0, 200),
        success,
        reason,
        ip: client.ip ?? null,
        userAgent: client.userAgent ?? null,
      },
    });
  }

  // ---------------------------------------------------------------- login

  async login(identifier: string, password: string, client: ClientInfo): Promise<LoginResult> {
    const user = await this.findByIdentifier(identifier);

    if (!user || !user.passwordHash || user.status === 'DEACTIVATED' || user.status === 'INVITED') {
      // Burn comparable time so unknown users are not distinguishable by response time.
      this.dummyHash ??= hashSecret('not-a-real-password');
      await verifySecret(await this.dummyHash, password);
      await this.loginEvent(
        user?.id ?? null,
        identifier,
        false,
        user ? `STATUS_${user.status}` : 'UNKNOWN_USER',
        client,
      );
      throw new AppError(ErrorCode.UNAUTHENTICATED, LOGIN_FAILED);
    }

    if (user.status === 'LOCKED' || (user.lockedUntil && user.lockedUntil > new Date())) {
      await this.loginEvent(user.id, identifier, false, 'LOCKED', client);
      throw new AppError(
        ErrorCode.UNAUTHENTICATED,
        'This account is temporarily locked. Try again later or ask an Admin.',
      );
    }

    if (!(await verifySecret(user.passwordHash, password))) {
      await this.registerFailure(user, identifier, 'BAD_PASSWORD', client);
      throw new AppError(ErrorCode.UNAUTHENTICATED, LOGIN_FAILED);
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null },
    });

    const pending: PendingStep[] = [];
    if (this.twoFactorOn) {
      if (user.totpEnabled) pending.push('TWO_FACTOR_VERIFY');
      else if (ROLES_REQUIRING_2FA.includes(user.role)) pending.push('TWO_FACTOR_ENROL');
    }
    if (user.mustChangePassword) pending.push('PASSWORD_CHANGE');

    const { id } = await this.newSession(user, pending, client);
    await this.loginEvent(
      user.id,
      identifier,
      pending.length === 0,
      pending.length ? 'PASSWORD_OK_STEPS_PENDING' : null,
      client,
    );
    if (pending.length === 0) await this.finalizeLogin(user, client);

    return {
      sessionId: id,
      requires2fa: pending.includes('TWO_FACTOR_VERIFY'),
      requires2faEnrolment: pending.includes('TWO_FACTOR_ENROL'),
      mustChangePassword: pending.includes('PASSWORD_CHANGE'),
    };
  }

  /** Counts a failure; at 5 locks for 15 minutes and alerts ADMIN after the second lockout in 24 hours. */
  private async registerFailure(
    user: User,
    identifier: string,
    reason: string,
    client: ClientInfo,
  ): Promise<void> {
    const failed = user.failedLoginCount + 1;
    const lock = failed >= MAX_FAILED;
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        failedLoginCount: lock ? 0 : failed,
        lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : user.lockedUntil,
      },
    });
    await this.loginEvent(user.id, identifier, false, reason, client);
    if (!lock) return;

    await this.loginEvent(user.id, identifier, false, 'LOCKOUT', client);
    await this.audit.record({
      action: 'LOGIN_LOCKOUT',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
    });
    const since = new Date(Date.now() - 24 * 3600_000);
    const lockouts = await this.prisma.loginEvent.count({
      where: { userId: user.id, reason: 'LOCKOUT', at: { gte: since } },
    });
    if (lockouts >= 2) {
      await this.notifications.inAppToAdmins({
        type: 'security.repeated_lockout',
        title: 'Repeated account lockouts',
        body: `${user.name} has been locked out ${lockouts} times in 24 hours.`,
        severity: 'WARNING',
        entityType: 'User',
        entityId: user.id,
      });
    }
  }

  /** Runs once a session is fully active: timestamps, audit, and the new-device notice. */
  private async finalizeLogin(user: User, client: ClientInfo): Promise<void> {
    const previous = user.lastLoginAt
      ? await this.prisma.loginEvent.count({
          where: {
            userId: user.id,
            success: true,
            userAgent: client.userAgent ?? null,
            at: { lt: new Date() },
            reason: null,
          },
        })
      : 1; // first ever login is not "new device"
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await this.audit.record({
      action: 'LOGIN_SUCCESS',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
    });

    // The success event for this very login was just written, so one match means this device is new.
    if (user.lastLoginAt && previous <= 1) {
      await this.notifications.inApp({
        userId: user.id,
        type: 'security.new_device',
        title: 'New sign-in',
        body: 'Your account was used from a new device. If that was not you, tell an Admin.',
        severity: 'WARNING',
      });
      if (user.email) {
        await this.notifications.queueEmail({
          templateKey: 'auth.new_device',
          to: user.email,
          toName: user.name,
          userId: user.id,
          vars: { name: user.name, when: new Date().toISOString(), ip: client.ip ?? 'unknown' },
        });
      }
      if (ROLES_REQUIRING_2FA.includes(user.role)) {
        await this.notifications.inAppToAdmins({
          type: 'security.new_device_privileged',
          title: 'New device for a privileged account',
          body: `${user.name} (${user.role}) signed in from a new device.`,
          severity: 'WARNING',
          entityType: 'User',
          entityId: user.id,
        });
      }
    }
  }

  async logout(sessionId: string, userId: string): Promise<void> {
    await this.sessions.destroy(sessionId, userId);
    await this.audit.record({
      action: 'LOGOUT',
      entityType: 'User',
      entityId: userId,
      actorId: userId,
    });
  }

  // ---------------------------------------------------------------- two-factor

  private totpSecret(user: User): string {
    return decryptField(user.totpSecretEnc!, this.env.FIELD_ENCRYPTION_KEY);
  }

  private checkTotp(secret: string, token: string): boolean {
    return verifySync({ secret, token, epochTolerance: 30 }).valid;
  }

  /** Verifies a TOTP or recovery code for a session that is waiting on TWO_FACTOR_VERIFY. */
  async verifyTwoFactor(
    sessionId: string,
    session: SessionData,
    input: { code?: string; recoveryCode?: string },
    client: ClientInfo,
  ) {
    if (!session.pending.includes('TWO_FACTOR_VERIFY'))
      throw new AppError(ErrorCode.INVALID_STATE, 'Two-step verification is not pending.');
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: session.userId } });
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppError(
        ErrorCode.UNAUTHENTICATED,
        'This account is temporarily locked. Try again later or ask an Admin.',
      );
    }

    let ok = false;
    if (input.code && user.totpSecretEnc) {
      const replayKey = `gdas:totp-used:${user.id}:${input.code}`;
      if (this.checkTotp(this.totpSecret(user), input.code)) {
        ok = (await this.redis.set(replayKey, '1', 'EX', 90, 'NX')) === 'OK'; // a code works once
      }
    } else if (input.recoveryCode) {
      const wanted = input.recoveryCode.trim().toLowerCase();
      for (const h of user.recoveryCodeHashes) {
        if (await verifySecret(h, wanted)) {
          await this.prisma.user.update({
            where: { id: user.id },
            data: { recoveryCodeHashes: user.recoveryCodeHashes.filter((x) => x !== h) },
          });
          await this.audit.record({
            action: 'RECOVERY_CODE_USED',
            entityType: 'User',
            entityId: user.id,
            actorId: user.id,
          });
          ok = true;
          break;
        }
      }
    }

    if (!ok) {
      await this.registerFailure(user, user.email ?? user.phone ?? user.id, 'BAD_2FA_CODE', client);
      throw new AppError(ErrorCode.UNAUTHENTICATED, 'That code is not correct.');
    }
    await this.completeStep(sessionId, session, 'TWO_FACTOR_VERIFY', user, client);
  }

  private async completeStep(
    sessionId: string,
    session: SessionData,
    step: PendingStep,
    user: User,
    client: ClientInfo,
  ) {
    session.pending = session.pending.filter((p) => p !== step);
    await this.sessions.save(sessionId, session);
    if (session.pending.length === 0) {
      // The login only counts as successful once every step is done.
      await this.loginEvent(user.id, user.email ?? user.phone ?? user.id, true, null, client);
      await this.finalizeLogin(user, client);
    }
  }

  async startEnrolment(userId: string): Promise<{ otpauthUrl: string; qrDataUrl: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const secret = generateSecret();
    // Held in Redis until the user proves their app works; nothing is stored on the user yet.
    await this.redis.set(
      `gdas:totp-enrol:${userId}`,
      encryptField(secret, this.env.FIELD_ENCRYPTION_KEY),
      'EX',
      600,
    );
    const otpauthUrl = generateURI({
      issuer: this.env.TOTP_ISSUER,
      label: user.email ?? user.phone ?? user.name,
      secret,
    });
    return { otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl) };
  }

  async confirmEnrolment(
    sessionId: string,
    session: SessionData,
    code: string,
    client: ClientInfo,
  ): Promise<{ recoveryCodes: string[] }> {
    const stored = await this.redis.get(`gdas:totp-enrol:${session.userId}`);
    if (!stored)
      throw new AppError(ErrorCode.INVALID_STATE, 'Start enrolment again; the setup code expired.');
    const secret = decryptField(stored, this.env.FIELD_ENCRYPTION_KEY);
    if (!this.checkTotp(secret, code))
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'That code is not correct. Check the time on your phone and try again.',
      );

    const recoveryCodes = Array.from({ length: 10 }, () => {
      const raw = randomBytes(8).toString('hex'); // 16 hex chars
      return `${raw.slice(0, 8)}-${raw.slice(8)}`;
    });
    const hashes = await Promise.all(recoveryCodes.map((c) => hashSecret(c)));
    const user = await this.prisma.user.update({
      where: { id: session.userId },
      data: {
        totpSecretEnc: encryptField(secret, this.env.FIELD_ENCRYPTION_KEY),
        totpEnabled: true,
        recoveryCodeHashes: hashes,
      },
    });
    await this.redis.del(`gdas:totp-enrol:${session.userId}`);
    await this.audit.record({
      action: 'TWO_FACTOR_ENABLED',
      entityType: 'User',
      entityId: user.id,
    });
    if (session.pending.includes('TWO_FACTOR_ENROL'))
      await this.completeStep(sessionId, session, 'TWO_FACTOR_ENROL', user, client);
    return { recoveryCodes };
  }

  // ---------------------------------------------------------------- passwords

  async changePassword(
    sessionId: string,
    session: SessionData,
    current: string,
    next: string,
    client: ClientInfo,
  ): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: session.userId } });
    if (!user.passwordHash || !(await verifySecret(user.passwordHash, current))) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'Your current password is not correct.');
    }
    await this.setPassword(user, next);
    await this.sessions.destroyAllForUser(user.id, sessionId);
    await this.audit.record({ action: 'PASSWORD_CHANGED', entityType: 'User', entityId: user.id });
    if (session.pending.includes('PASSWORD_CHANGE'))
      await this.completeStep(sessionId, session, 'PASSWORD_CHANGE', user, client);
  }

  // ---------------------------------------------------------------- browsers and devices

  /** Where the person is signed in now: browser, device, place (IP) and last use. */
  async sessionsOf(userId: string, currentId: string) {
    const rows = await this.sessions.listForUser(userId);
    return rows.map((r) => ({
      ref: r.ref,
      current: r.id === currentId,
      device: describeAgent(r.userAgent),
      ip: r.ip ?? null,
      signedInAt: new Date(r.createdAt).toISOString(),
      lastSeenAt: new Date(r.lastSeenAt).toISOString(),
    }));
  }

  /** Signs out one of the person's own other sessions. The current one is left alone: that is what Sign out is for. */
  async signOutSession(userId: string, currentId: string, ref: string): Promise<void> {
    const target = (await this.sessions.listForUser(userId)).find((r) => r.ref === ref);
    if (!target || target.id === currentId)
      throw new AppError(ErrorCode.NOT_FOUND, 'That session is not signed in any more.');
    await this.sessions.destroy(target.id, userId);
    await this.audit.record({
      action: 'SESSION_SIGNED_OUT',
      entityType: 'User',
      entityId: userId,
      after: { device: describeAgent(target.userAgent), ip: target.ip ?? null },
    });
  }

  /** Ends every session of the person except this one. */
  async signOutOthers(userId: string, currentId: string): Promise<{ signedOut: number }> {
    const others = (await this.sessions.listForUser(userId)).filter((r) => r.id !== currentId);
    await this.sessions.destroyAllForUser(userId, currentId);
    await this.audit.record({
      action: 'SESSIONS_SIGNED_OUT',
      entityType: 'User',
      entityId: userId,
      after: { signedOut: others.length },
    });
    return { signedOut: others.length };
  }

  private async setPassword(user: User, next: string): Promise<void> {
    const problems = passwordProblems(next, user);
    if (problems.length)
      throw new AppError(ErrorCode.VALIDATION_FAILED, problems[0]!, { problems });
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordHash: await hashSecret(next),
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
        // Setting a password through an invite link is what activates an invited account.
        ...(user.status === 'INVITED' ? { status: 'ACTIVE' as const } : {}),
      },
    });
  }

  /** Creates a single-use 30-minute reset token. Returns the raw token (only ever shown or emailed once). */
  async issueResetToken(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.passwordResetToken.create({
      data: { userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 30 * 60_000) },
    });
    return token;
  }

  resetLink(token: string): string {
    return `${this.env.APP_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
  }

  /** Always succeeds from the caller's view, so it cannot be used to discover which accounts exist. */
  async forgotPassword(identifier: string): Promise<void> {
    const user = await this.findByIdentifier(identifier);
    if (!user || (user.status !== 'ACTIVE' && user.status !== 'INVITED') || !user.email) return;
    const token = await this.issueResetToken(user.id);
    await this.notifications.queueEmail({
      templateKey: 'auth.password_reset',
      to: user.email,
      toName: user.name,
      userId: user.id,
      vars: { name: user.name, link: this.resetLink(token), expiresInMinutes: 30 },
    });
    await this.audit.record({
      action: 'PASSWORD_RESET_REQUESTED',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
    });
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    const row = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: sha256(token) },
    });
    if (!row || row.usedAt || row.expiresAt < new Date()) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        'This reset link is invalid or has expired. Ask for a new one.',
      );
    }
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: row.userId } });
    await this.setPassword(user, newPassword);
    // Single use: claim the token atomically so two simultaneous requests cannot both succeed.
    const claimed = await this.prisma.passwordResetToken.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0)
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'This reset link has already been used.');
    await this.sessions.destroyAllForUser(user.id);
    await this.audit.record({
      action: 'PASSWORD_RESET_COMPLETED',
      entityType: 'User',
      entityId: user.id,
      actorId: user.id,
    });
  }

  // ---------------------------------------------------------------- PIN

  async setPin(userId: string, pin: string, currentPassword?: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const problems = pinProblems(pin);
    if (problems.length) throw new AppError(ErrorCode.VALIDATION_FAILED, problems[0]!);
    if (user.pinHash) {
      // Changing an existing PIN needs the password, so a walk-up on an unlocked screen cannot swap it.
      if (
        !currentPassword ||
        !user.passwordHash ||
        !(await verifySecret(user.passwordHash, currentPassword))
      ) {
        throw new AppError(ErrorCode.VALIDATION_FAILED, 'Enter your password to change your PIN.');
      }
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: { pinHash: await hashSecret(pin) },
    });
    await this.redis.del(`gdas:pinfail:${userId}`);
    await this.audit.record({ action: 'PIN_SET', entityType: 'User', entityId: userId });
  }

  /** Checks a user's PIN with the 5-strikes rule. After 5 wrong PINs the PIN is refused until a full password login. */
  async checkPin(user: Pick<User, 'id' | 'pinHash'>, pin: string): Promise<boolean> {
    const key = `gdas:pinfail:${user.id}`;
    const fails = Number((await this.redis.get(key)) ?? 0);
    if (fails >= MAX_PIN_FAILS) {
      throw new AppError(
        ErrorCode.UNAUTHENTICATED,
        'Too many wrong PINs. Sign in with your password.',
      );
    }
    if (user.pinHash && (await verifySecret(user.pinHash, pin))) {
      await this.redis.del(key);
      return true;
    }
    await this.redis.set(key, String(fails + 1), 'EX', 3600);
    return false;
  }

  /** A full password login clears PIN strikes. */
  async clearPinStrikes(userId: string): Promise<void> {
    await this.redis.del(`gdas:pinfail:${userId}`);
  }

  async unlock(sessionId: string, session: SessionData, pin: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: session.userId } });
    if (!(await this.checkPin(user, pin))) {
      if (Number((await this.redis.get(`gdas:pinfail:${user.id}`)) ?? 0) >= MAX_PIN_FAILS)
        await this.sessions.destroy(sessionId, user.id);
      throw new AppError(ErrorCode.UNAUTHENTICATED, 'Wrong PIN.');
    }
    session.locked = false;
    await this.sessions.save(sessionId, session);
  }

  async lock(sessionId: string, session: SessionData): Promise<void> {
    session.locked = true;
    await this.sessions.save(sessionId, session);
  }

  /** POS quick-switch on a shared tablet. Never into accounts that need two-step verification. */
  async switchUser(
    userIdentifier: string,
    pin: string,
    client: ClientInfo,
  ): Promise<{ sessionId: string }> {
    const target = await this.findByIdentifier(userIdentifier);
    const fail = () => new AppError(ErrorCode.UNAUTHENTICATED, 'Wrong user or PIN.');
    if (!target || target.status !== 'ACTIVE' || !target.pinHash || this.requires2fa(target))
      throw fail();
    if (!(await this.checkPin(target, pin))) {
      await this.loginEvent(target.id, userIdentifier, false, 'BAD_PIN', client);
      throw fail();
    }
    const { id } = await this.newSession(target, [], client);
    await this.loginEvent(target.id, userIdentifier, true, 'PIN_SWITCH', client);
    await this.audit.record({
      action: 'PIN_SWITCH',
      entityType: 'User',
      entityId: target.id,
      actorId: target.id,
    });
    return { sessionId: id };
  }

  /** Constant-time check used by approvals for on-the-spot PIN approval. */
  async verifyUserPin(userId: string, pin: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || user.status !== 'ACTIVE') return false;
    return this.checkPin(user, pin);
  }

  safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  }

  async loginHistory(userId: string, limit = 100) {
    return this.prisma.loginEvent.findMany({
      where: { userId },
      orderBy: { at: 'desc' },
      take: Math.min(limit, 500),
      select: {
        id: true,
        at: true,
        ip: true,
        userAgent: true,
        success: true,
        reason: true,
        identifier: true,
      },
    });
  }
}

/** "Chrome · Windows", "Safari · iPhone": a plain name for a browser's user agent. */
export function describeAgent(ua: string | undefined): string {
  if (!ua) return 'Unknown browser';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : null;
  const device = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? /Mobile/.test(ua)
          ? 'Android phone'
          : 'Android tablet'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : null;
  if (!browser && !device) return 'Other client';
  return [browser ?? 'Browser', device].filter(Boolean).join(' · ');
}
