import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import {
  ErrorCode,
  Role,
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  pinSetSchema,
  pinSwitchSchema,
  pinUnlockSchema,
  resetPasswordSchema,
  twoFactorConfirmSchema,
  twoFactorVerifySchema,
} from '@gdas/shared';
import type { CookieOptions, Request, Response } from 'express';
import { z } from 'zod';
import { AppError } from '../common/app-error';
import { createZodDto } from '../common/zod';
import { AbilityService } from '../authz/ability.service';
import { PrismaService } from '../prisma/prisma.service';
import { type AuthedRequest, SESSION_COOKIE } from './auth.guard';
import { AuthService, type ClientInfo } from './auth.service';
import { AllowLocked, AllowPending, Public, RateLimit } from './decorators';
import { APP_ENV } from '../config/app-config.module';
import { Inject } from '@nestjs/common';
import type { Env } from '../config/env';

/** A session's public name (see sessionRef): 16 hex characters. */
const sessionRefSchema = z.string().regex(/^[a-f0-9]{16}$/);

class LoginDto extends createZodDto(loginSchema) {}
class TwoFactorVerifyDto extends createZodDto(twoFactorVerifySchema) {}
class TwoFactorConfirmDto extends createZodDto(twoFactorConfirmSchema) {}
class PinSetDto extends createZodDto(pinSetSchema) {}
class PinSwitchDto extends createZodDto(pinSwitchSchema) {}
class PinUnlockDto extends createZodDto(pinUnlockSchema) {}
class ForgotDto extends createZodDto(forgotPasswordSchema) {}
class ResetDto extends createZodDto(resetPasswordSchema) {}
class ChangeDto extends createZodDto(changePasswordSchema) {}

const client = (req: Request): ClientInfo => ({
  ip: req.ip,
  userAgent: req.headers['user-agent']?.slice(0, 300),
});

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly abilities: AbilityService,
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private setCookie(res: Response, sessionId: string): void {
    const opts: CookieOptions = {
      httpOnly: true,
      sameSite: 'lax',
      // Any deployment served over HTTPS marks its cookies secure, not only production (a test site on Azure is HTTPS too).
      secure: this.env.NODE_ENV === 'production' || this.env.APP_URL.startsWith('https://'),
      path: '/',
    };
    res.cookie(SESSION_COOKIE, sessionId, opts);
  }

  private authed(req: AuthedRequest) {
    if (!req.user || !req.session)
      throw new AppError(ErrorCode.UNAUTHENTICATED, 'Please sign in to continue.');
    return { user: req.user, session: req.session, sid: req.user.sessionId };
  }

  @Public()
  @RateLimit({ limit: 10, windowSeconds: 60, by: 'ip', name: 'login' })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.auth.login(body.identifier, body.password, client(req));
    this.setCookie(res, r.sessionId);
    return {
      requires2fa: r.requires2fa,
      requires2faEnrolment: r.requires2faEnrolment,
      mustChangePassword: r.mustChangePassword,
    };
  }

  @AllowPending('TWO_FACTOR_VERIFY')
  @RateLimit({ limit: 10, windowSeconds: 60, by: 'ip', name: 'login-2fa' })
  @Post('2fa/verify')
  @HttpCode(200)
  async verify2fa(@Body() body: TwoFactorVerifyDto, @Req() req: AuthedRequest) {
    const { session, sid } = this.authed(req);
    await this.auth.verifyTwoFactor(sid, session, body, client(req));
    return { ok: true };
  }

  @AllowPending('TWO_FACTOR_ENROL', 'PASSWORD_CHANGE')
  @Post('2fa/enrol/start')
  @HttpCode(200)
  async enrolStart(@Req() req: AuthedRequest) {
    return this.auth.startEnrolment(this.authed(req).user.id);
  }

  @AllowPending('TWO_FACTOR_ENROL', 'PASSWORD_CHANGE')
  @Post('2fa/enrol/confirm')
  @HttpCode(200)
  async enrolConfirm(@Body() body: TwoFactorConfirmDto, @Req() req: AuthedRequest) {
    const { session, sid } = this.authed(req);
    return this.auth.confirmEnrolment(sid, session, body.code, client(req));
  }

  @Post('pin/set')
  @HttpCode(200)
  async pinSet(@Body() body: PinSetDto, @Req() req: AuthedRequest) {
    await this.auth.setPin(this.authed(req).user.id, body.pin, body.currentPassword);
    return { ok: true };
  }

  @Post('pin/switch')
  @HttpCode(200)
  @RateLimit({ limit: 20, windowSeconds: 60, by: 'ip', name: 'pin-switch' })
  async pinSwitch(
    @Body() body: PinSwitchDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.auth.switchUser(body.userIdentifier, body.pin, client(req));
    this.setCookie(res, r.sessionId);
    return { ok: true };
  }

  @AllowLocked()
  @Post('pin/unlock')
  @HttpCode(200)
  @RateLimit({ limit: 20, windowSeconds: 60, by: 'user', name: 'pin-unlock' })
  async pinUnlock(@Body() body: PinUnlockDto, @Req() req: AuthedRequest) {
    const { session, sid } = this.authed(req);
    await this.auth.unlock(sid, session, body.pin);
    return { ok: true };
  }

  @Post('lock')
  @HttpCode(200)
  async lock(@Req() req: AuthedRequest) {
    const { session, sid } = this.authed(req);
    await this.auth.lock(sid, session);
    return { ok: true };
  }

  @AllowLocked()
  @AllowPending('TWO_FACTOR_VERIFY', 'TWO_FACTOR_ENROL', 'PASSWORD_CHANGE')
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    const { user, sid } = this.authed(req);
    await this.auth.logout(sid, user.id);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Public()
  @RateLimit({ limit: 5, windowSeconds: 60, by: 'ip', name: 'forgot' })
  @Post('password/forgot')
  @HttpCode(200)
  async forgot(@Body() body: ForgotDto) {
    await this.auth.forgotPassword(body.identifier);
    return { ok: true };
  }

  @Public()
  @RateLimit({ limit: 10, windowSeconds: 60, by: 'ip', name: 'reset' })
  @Post('password/reset')
  @HttpCode(200)
  async reset(@Body() body: ResetDto) {
    await this.auth.resetPassword(body.token, body.newPassword);
    return { ok: true };
  }

  @AllowPending('PASSWORD_CHANGE', 'TWO_FACTOR_ENROL')
  @Post('password/change')
  @HttpCode(200)
  async change(@Body() body: ChangeDto, @Req() req: AuthedRequest) {
    const { session, sid } = this.authed(req);
    await this.auth.changePassword(sid, session, body.current, body.new, client(req));
    return { ok: true };
  }

  @AllowLocked()
  @AllowPending('TWO_FACTOR_ENROL', 'PASSWORD_CHANGE')
  @Get('me')
  async me(@Req() req: AuthedRequest) {
    const { user, session } = this.authed(req);
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const ability = await this.abilities.forUser(user);
    return {
      id: user.id,
      name: user.name,
      email: row.email,
      phone: row.phone,
      role: user.role,
      isAdvisor: user.isAdvisor,
      discountLimitPct: user.discountLimitPct,
      locationIds: user.locationIds,
      unitIds: user.unitIds,
      totpEnabled: row.totpEnabled,
      hasPin: Boolean(row.pinHash),
      locked: session.locked,
      pending: session.pending,
      requiresTwoFactor:
        this.env.TWO_FACTOR === 'required' &&
        (row.role === Role.ADMIN ||
          row.role === Role.OPS_MANAGER ||
          row.role === Role.SALES_MANAGER),
      twoFactorOn: this.env.TWO_FACTOR === 'required',
      abilityRules: ability.rules,
    };
  }

  /** Your own browsers and devices that are signed in now. */
  @Get('sessions')
  async sessions(@Req() req: AuthedRequest) {
    const { user, sid } = this.authed(req);
    return { items: await this.auth.sessionsOf(user.id, sid) };
  }

  @Post('sessions/sign-out-others')
  @HttpCode(200)
  signOutOthers(@Req() req: AuthedRequest) {
    const { user, sid } = this.authed(req);
    return this.auth.signOutOthers(user.id, sid);
  }

  @Post('sessions/:ref/sign-out')
  @HttpCode(200)
  async signOutOne(@Param('ref') ref: string, @Req() req: AuthedRequest) {
    const { user, sid } = this.authed(req);
    if (!sessionRefSchema.safeParse(ref).success)
      throw new AppError(ErrorCode.NOT_FOUND, 'That session is not signed in any more.');
    await this.auth.signOutSession(user.id, sid, ref);
    return { ok: true };
  }

  @Get('login-history')
  async history(@Req() req: AuthedRequest, @Query('userId') userId?: string) {
    const { user } = this.authed(req);
    if (userId && userId !== user.id && user.role !== Role.ADMIN) {
      throw new AppError(ErrorCode.FORBIDDEN, 'You can only view your own sign-in history.');
    }
    return { items: await this.auth.loginHistory(userId ?? user.id) };
  }
}
