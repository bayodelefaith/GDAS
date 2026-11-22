import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { approvalDecisionSchema, approvalListQuerySchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { createZodDto } from '../common/zod';
import { ApprovalsService } from './approvals.service';

class ListDto extends createZodDto(approvalListQuerySchema) {}
class DecisionDto extends createZodDto(approvalDecisionSchema) {}

/**
 * Who may decide what is decided by `canDecide` (docs/03 §3), not by a route permission, because it depends on the
 * request's type and amount, the self-approval rule and delegations.
 */
@Controller('approvals')
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.approvals.list(req.user!, q);
  }

  @Get('pending-count')
  async pendingCount(@Req() req: AuthedRequest) {
    return { count: await this.approvals.pendingCount(req.user!) };
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.approvals.get(req.user!, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@Param('id') id: string, @Body() body: DecisionDto, @Req() req: AuthedRequest) {
    return this.approvals.decide(req.user!, id, 'APPROVED', body);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@Param('id') id: string, @Body() body: DecisionDto, @Req() req: AuthedRequest) {
    return this.approvals.decide(req.user!, id, 'REJECTED', body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.approvals.cancel(req.user!, id);
  }
}
