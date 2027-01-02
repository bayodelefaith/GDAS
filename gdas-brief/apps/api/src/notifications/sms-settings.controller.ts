import { Body, Controller, Delete, Get, HttpCode, Post, Put, Req, UseGuards } from '@nestjs/common';
import { Role, saveSmsAccountSchema, testSmsSchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { RateLimit } from '../auth/decorators';
import { Roles, RolesGuard } from '../common/roles.guard';
import { createZodDto } from '../common/zod';
import { SmsAccountsService } from './sms-accounts.service';

class SaveDto extends createZodDto(saveSmsAccountSchema) {}
class TestDto extends createZodDto(testSmsSchema) {}

/** Which company sends GDAS's texts, its API key and the sender ID (D45). Admin only. */
@Controller('sms-settings')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN)
export class SmsSettingsController {
  constructor(private readonly accounts: SmsAccountsService) {}

  @Get()
  view() {
    return this.accounts.view();
  }

  @Put()
  save(@Body() body: SaveDto, @Req() req: AuthedRequest) {
    return this.accounts.save(req.user!.id, body);
  }

  @Delete('active')
  turnOff() {
    return this.accounts.turnOff();
  }

  @Post('test')
  @HttpCode(200)
  @RateLimit({ limit: 5, windowSeconds: 60, by: 'user', name: 'sms-test' })
  test(@Body() body: TestDto, @Req() req: AuthedRequest) {
    return this.accounts.sendTest(req.user!.id, body.phone);
  }
}
