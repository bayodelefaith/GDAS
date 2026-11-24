import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Role, messageLogQuerySchema, resendMessageSchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { Roles, RolesGuard } from '../common/roles.guard';
import { createZodDto } from '../common/zod';
import { MessagesLogService } from './messages-log.service';

class ListDto extends createZodDto(messageLogQuerySchema) {}
class ResendDto extends createZodDto(resendMessageSchema) {}

/** The message log. Admin only. */
@Controller('messages')
@UseGuards(RolesGuard)
@Roles(Role.ADMIN)
export class MessagesLogController {
  constructor(private readonly log: MessagesLogService) {}

  @Get()
  list(@Query() q: ListDto) {
    return this.log.list(q);
  }

  @Get('sms-balance')
  smsBalance() {
    return this.log.smsBalance();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.log.get(id);
  }

  @Post(':id/resend')
  resend(@Param('id') id: string, @Body() body: ResendDto, @Req() req: AuthedRequest) {
    return this.log.resend(req.user!, id, body.reason);
  }
}
