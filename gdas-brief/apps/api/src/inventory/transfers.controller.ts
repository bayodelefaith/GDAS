import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseInterceptors,
} from '@nestjs/common';
import {
  Action,
  Subject,
  createTransferSchema,
  dispatchTransferSchema,
  noteSchema,
  reasonSchema,
  receiveTransferSchema,
  transferListQuerySchema,
  updateTransferSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { IdempotencyInterceptor } from '../common/idempotency';
import { createZodDto } from '../common/zod';
import { TransfersService } from './transfers.service';

class CreateDto extends createZodDto(createTransferSchema) {}
class UpdateDto extends createZodDto(updateTransferSchema) {}
class DispatchDto extends createZodDto(dispatchTransferSchema) {}
class ReceiveDto extends createZodDto(receiveTransferSchema) {}
class ListDto extends createZodDto(transferListQuerySchema) {}
class ReasonDto extends createZodDto(reasonSchema) {}
class NoteDto extends createZodDto(noteSchema) {}

/** Scope (own locations) is enforced in the service; abilities here gate the action itself. */
@Controller('transfers')
export class TransfersController {
  constructor(private readonly transfers: TransfersService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Transfer)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.transfers.list(req.user!, q);
  }

  @Post()
  @CheckAbility(Action.Create, Subject.Transfer)
  create(@Body() body: CreateDto, @Req() req: AuthedRequest) {
    return this.transfers.create(req.user!, body);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.Transfer)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.transfers.get(req.user!, id);
  }

  @Patch(':id')
  @CheckAbility(Action.Update, Subject.Transfer)
  update(@Param('id') id: string, @Body() body: UpdateDto, @Req() req: AuthedRequest) {
    return this.transfers.update(req.user!, id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Transfer)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.transfers.submit(req.user!, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @CheckAbility(Action.Read, Subject.Transfer)
  approve(@Param('id') id: string, @Body() body: NoteDto, @Req() req: AuthedRequest) {
    return this.transfers.decide(req.user!, id, 'APPROVED', body.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @CheckAbility(Action.Read, Subject.Transfer)
  reject(@Param('id') id: string, @Body() body: NoteDto, @Req() req: AuthedRequest) {
    return this.transfers.decide(req.user!, id, 'REJECTED', body.note);
  }

  @Post(':id/dispatch')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Update, Subject.Transfer)
  dispatch(@Param('id') id: string, @Body() body: DispatchDto, @Req() req: AuthedRequest) {
    return this.transfers.dispatch(req.user!, id, body);
  }

  @Post(':id/receive')
  @HttpCode(200)
  @UseInterceptors(IdempotencyInterceptor)
  @CheckAbility(Action.Update, Subject.Transfer)
  receive(@Param('id') id: string, @Body() body: ReceiveDto, @Req() req: AuthedRequest) {
    return this.transfers.receive(req.user!, id, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Transfer)
  cancel(@Param('id') id: string, @Body() body: ReasonDto, @Req() req: AuthedRequest) {
    return this.transfers.cancel(req.user!, id, body.reason);
  }
}
