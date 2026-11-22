import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuditModule } from '../audit/audit.module';
import { AbilityService } from '../authz/ability.service';
import { PoliciesGuard } from '../authz/policies.guard';
import { NotificationsModule } from '../notifications/notifications.module';
import { SettingsModule } from '../settings/settings.module';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { RateLimitGuard } from './rate-limit.guard';
import { SessionService } from './session.service';

/** Global guards run in this order: sign-in, rate limit, route-level permission. */
@Global()
@Module({
  imports: [AuditModule, SettingsModule, NotificationsModule],
  controllers: [AuthController],
  providers: [
    SessionService,
    AuthService,
    AbilityService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: APP_GUARD, useClass: PoliciesGuard },
  ],
  exports: [SessionService, AuthService, AbilityService],
})
export class AuthModule {}
