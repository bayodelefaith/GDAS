import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  FieldClass,
  Subject,
  closeConsultationSchema,
  confirmProblemSchema,
  consultationListQuerySchema,
  createConsultationSchema,
  matchProblemsSchema,
  updateConsultationSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { FieldClasses } from '../common/field-filter';
import { createZodDto } from '../common/zod';
import { ConsultationsService } from './consultations.service';

class ListDto extends createZodDto(consultationListQuerySchema) {}
class CreateDto extends createZodDto(createConsultationSchema) {}
class UpdateDto extends createZodDto(updateConsultationSchema) {}
class MatchDto extends createZodDto(matchProblemsSchema) {}
class ConfirmDto extends createZodDto(confirmProblemSchema) {}
class CloseDto extends createZodDto(closeConsultationSchema) {}

const C = Subject.Consultation;

/** The prices in an options list are selling prices: a farm manager does not see them (docs/03 §4, decision D12). */
@Controller('advisory/consultations')
@FieldClasses({
  packPrice: FieldClass.SELLING_PRICE_STORE,
  treatmentPrice: FieldClass.SELLING_PRICE_STORE,
})
export class ConsultationsController {
  constructor(private readonly consultations: ConsultationsService) {}

  @Get()
  @CheckAbility(Action.Read, C)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.consultations.list(q, req.user!);
  }
  @Post()
  @CheckAbility(Action.Create, C)
  create(@Body() b: CreateDto, @Req() req: AuthedRequest) {
    return this.consultations.create(b, req.user!);
  }
  @Get(':id')
  @CheckAbility(Action.Read, C)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.consultations.get(id, req.user!);
  }
  @Patch(':id')
  @CheckAbility(Action.Update, C)
  update(@Param('id') id: string, @Body() b: UpdateDto, @Req() req: AuthedRequest) {
    return this.consultations.update(id, b, req.user!);
  }
  @Post(':id/match-problems')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  match(@Param('id') id: string, @Body() b: MatchDto, @Req() req: AuthedRequest) {
    return this.consultations.matchProblems(id, b.symptomIds, req.user!);
  }
  @Post(':id/confirm-problem')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  confirm(@Param('id') id: string, @Body() b: ConfirmDto, @Req() req: AuthedRequest) {
    return this.consultations.confirmProblem(id, b.problemId, req.user!);
  }
  /** Works options out and saves nothing, so 200 rather than 201. */
  @Post(':id/options')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  options(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.consultations.options(id, req.user!);
  }
  @Post(':id/close')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  close(@Param('id') id: string, @Body() b: CloseDto, @Req() req: AuthedRequest) {
    return this.consultations.close(id, b.reason, req.user!);
  }
  @Post(':id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  cancel(@Param('id') id: string, @Body() b: CloseDto, @Req() req: AuthedRequest) {
    return this.consultations.cancel(id, b.reason, req.user!);
  }
}
