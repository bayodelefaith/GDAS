import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  adjustmentListQuerySchema,
  addCountItemSchema,
  countListQuerySchema,
  createAdjustmentSchema,
  createStockCountSchema,
  noteSchema,
  putCountLinesSchema,
  reasonSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { AdjustmentsService } from './adjustments.service';
import { CountsService } from './counts.service';

class CreateCountDto extends createZodDto(createStockCountSchema) {}
class PutLinesDto extends createZodDto(putCountLinesSchema) {}
class AddItemDto extends createZodDto(addCountItemSchema) {}
class CountListDto extends createZodDto(countListQuerySchema) {}
class ReasonDto extends createZodDto(reasonSchema) {}
class NoteDto extends createZodDto(noteSchema) {}
class CreateAdjustmentDto extends createZodDto(createAdjustmentSchema) {}
class AdjustmentListDto extends createZodDto(adjustmentListQuerySchema) {}

@Controller('stock-counts')
export class CountsController {
  constructor(private readonly counts: CountsService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.StockCount)
  list(@Query() q: CountListDto, @Req() req: AuthedRequest) {
    return this.counts.list(req.user!, q);
  }

  @Post()
  @CheckAbility(Action.Create, Subject.StockCount)
  create(@Body() body: CreateCountDto, @Req() req: AuthedRequest) {
    return this.counts.create(req.user!, body);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.StockCount)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.counts.get(req.user!, id);
  }

  @Put(':id/lines')
  @CheckAbility(Action.Update, Subject.StockCount)
  putLines(@Param('id') id: string, @Body() body: PutLinesDto, @Req() req: AuthedRequest) {
    return this.counts.putLines(req.user!, id, body.lines);
  }

  @Post(':id/items')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.StockCount)
  addItem(@Param('id') id: string, @Body() body: AddItemDto, @Req() req: AuthedRequest) {
    return this.counts.addItem(req.user!, id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.StockCount)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.counts.submit(req.user!, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @CheckAbility(Action.Read, Subject.StockCount)
  approve(@Param('id') id: string, @Body() body: NoteDto, @Req() req: AuthedRequest) {
    return this.counts.decide(req.user!, id, 'APPROVED', body.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @CheckAbility(Action.Read, Subject.StockCount)
  reject(@Param('id') id: string, @Body() body: NoteDto, @Req() req: AuthedRequest) {
    return this.counts.decide(req.user!, id, 'REJECTED', body.note);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.StockCount)
  cancel(@Param('id') id: string, @Body() body: ReasonDto, @Req() req: AuthedRequest) {
    return this.counts.cancel(req.user!, id, body.reason);
  }
}

@Controller('stock-adjustments')
export class AdjustmentsController {
  constructor(private readonly adjustments: AdjustmentsService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.StockAdjustment)
  list(@Query() q: AdjustmentListDto, @Req() req: AuthedRequest) {
    return this.adjustments.list(req.user!, q);
  }

  @Post()
  @CheckAbility(Action.Create, Subject.StockAdjustment)
  create(@Body() body: CreateAdjustmentDto, @Req() req: AuthedRequest) {
    return this.adjustments.create(req.user!, body);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.StockAdjustment)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.adjustments.get(req.user!, id);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @CheckAbility(Action.Create, Subject.StockAdjustment)
  submit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.adjustments.submit(req.user!, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @CheckAbility(Action.Read, Subject.StockAdjustment)
  approve(@Param('id') id: string, @Body() body: NoteDto, @Req() req: AuthedRequest) {
    return this.adjustments.decide(req.user!, id, 'APPROVED', body.note);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @CheckAbility(Action.Read, Subject.StockAdjustment)
  reject(@Param('id') id: string, @Body() body: NoteDto, @Req() req: AuthedRequest) {
    return this.adjustments.decide(req.user!, id, 'REJECTED', body.note);
  }
}
