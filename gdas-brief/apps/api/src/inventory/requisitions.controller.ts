import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  approveRequisitionSchema,
  cancelRequisitionSchema,
  createRequisitionSchema,
  issueRequisitionSchema,
  rejectRequisitionSchema,
  requisitionListQuerySchema,
  returnRequisitionSchema,
  updateRequisitionSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { RequisitionsService } from './requisitions.service';

class CreateDto extends createZodDto(createRequisitionSchema) {}
class UpdateDto extends createZodDto(updateRequisitionSchema) {}
class ApproveDto extends createZodDto(approveRequisitionSchema) {}
class RejectDto extends createZodDto(rejectRequisitionSchema) {}
class CancelDto extends createZodDto(cancelRequisitionSchema) {}
class IssueDto extends createZodDto(issueRequisitionSchema) {}
class ListDto extends createZodDto(requisitionListQuerySchema) {}
class ReturnDto extends createZodDto(returnRequisitionSchema) {}

const R = Subject.Requisition;

/** Farm requisitions. Who may do what is decided in the service: the farm that asked, the store asked, the Admin and Operations Manager. */
@Controller('requisitions')
export class RequisitionsController {
  constructor(private readonly requisitions: RequisitionsService) {}

  @Get()
  @CheckAbility(Action.Read, R)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.requisitions.list(q, req.user!);
  }
  @Post()
  @CheckAbility(Action.Create, R)
  create(@Body() b: CreateDto, @Req() req: AuthedRequest) {
    return this.requisitions.create(b, req.user!);
  }
  @Get(':id')
  @CheckAbility(Action.Read, R)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.requisitions.get(id, req.user!);
  }
  @Patch(':id')
  @CheckAbility(Action.Update, R)
  update(@Param('id') id: string, @Body() b: UpdateDto, @Req() req: AuthedRequest) {
    return this.requisitions.update(id, b, req.user!);
  }
  @Post(':id/submit')
  @HttpCode(200)
  @CheckAbility(Action.Create, R)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.requisitions.submit(id, req.user!);
  }
  @Post(':id/approve')
  @HttpCode(200)
  @CheckAbility(Action.Update, R)
  approve(@Param('id') id: string, @Body() b: ApproveDto, @Req() req: AuthedRequest) {
    return this.requisitions.approve(id, b, req.user!);
  }
  @Post(':id/reject')
  @HttpCode(200)
  @CheckAbility(Action.Update, R)
  reject(@Param('id') id: string, @Body() b: RejectDto, @Req() req: AuthedRequest) {
    return this.requisitions.reject(id, b.note, req.user!);
  }
  @Post(':id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, R)
  cancel(@Param('id') id: string, @Body() b: CancelDto, @Req() req: AuthedRequest) {
    return this.requisitions.cancel(id, b.reason, req.user!);
  }
  @Post(':id/issue')
  @HttpCode(200)
  @CheckAbility(Action.Update, R)
  issue(@Param('id') id: string, @Body() b: IssueDto, @Req() req: AuthedRequest) {
    return this.requisitions.issue(id, b, req.user!);
  }
  /** The farm sends unused items back to the store; returns the return transfer (docs/13 #2). */
  @Post(':id/returns')
  @CheckAbility(Action.Update, R)
  createReturn(@Param('id') id: string, @Body() b: ReturnDto, @Req() req: AuthedRequest) {
    return this.requisitions.createReturn(id, b, req.user!);
  }
}
