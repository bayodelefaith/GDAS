import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { Action, Subject, decideReturnSchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { RemindersService } from './reminders.service';

class RejectDto extends createZodDto(decideReturnSchema) {}

/**
 * Payment reminders (docs/06 §Customers and receivables). The Operations Manager and Admin can see and draft them; only
 * the Admin can approve or reject a batch (docs/03 §2), and approving is what sends them.
 */
@Controller('reminders')
export class RemindersController {
  constructor(private readonly reminders: RemindersService) {}

  @Get('drafts')
  @CheckAbility(Action.Read, Subject.Invoice)
  drafts() {
    return this.reminders.drafts();
  }

  @Post('drafts/generate')
  @CheckAbility(Action.Update, Subject.Invoice)
  generate() {
    return this.reminders.generateDraft();
  }

  @Get('batches/:id')
  @CheckAbility(Action.Read, Subject.Invoice)
  get(@Param('id') id: string) {
    return this.reminders.get(id);
  }

  @Post('batches/:id/approve')
  @CheckAbility(Action.Approve, Subject.Credit)
  approve(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.reminders.approve(req.user!, id);
  }

  @Post('batches/:id/reject')
  @CheckAbility(Action.Approve, Subject.Credit)
  reject(@Param('id') id: string, @Body() body: RejectDto, @Req() req: AuthedRequest) {
    return this.reminders.reject(req.user!, id, body.note);
  }
}
