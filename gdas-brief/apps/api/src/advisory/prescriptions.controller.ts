import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import {
  Action,
  Subject,
  cancelPrescriptionSchema,
  confirmRestrictedSchema,
  createPrescriptionSchema,
  emailPrescriptionSchema,
  prescriptionListQuerySchema,
  previewPrescriptionSchema,
} from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { PrescriptionsService } from './prescriptions.service';

class CreateDto extends createZodDto(createPrescriptionSchema) {}
class PreviewDto extends createZodDto(previewPrescriptionSchema) {}
class ConfirmDto extends createZodDto(confirmRestrictedSchema) {}
class CancelDto extends createZodDto(cancelPrescriptionSchema) {}
class EmailDto extends createZodDto(emailPrescriptionSchema) {}
class ListDto extends createZodDto(prescriptionListQuerySchema) {}

const C = Subject.Consultation;

/** Prescriptions (docs/06 Advisory). Advisors work at their own place; the Admin confirms restricted products. */
@Controller('advisory')
export class PrescriptionsController {
  constructor(private readonly prescriptions: PrescriptionsService) {}

  /** What the chosen lines would be, with the warnings that need a tick. Saves nothing, so 200. */
  @Post('consultations/:id/prescription-preview')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  preview(@Param('id') id: string, @Body() b: PreviewDto, @Req() req: AuthedRequest) {
    return this.prescriptions.preview(id, b, req.user!);
  }

  @Post('consultations/:id/prescription')
  @CheckAbility(Action.Create, C)
  create(@Param('id') id: string, @Body() b: CreateDto, @Req() req: AuthedRequest) {
    return this.prescriptions.create(id, b, req.user!);
  }

  @Get('prescriptions')
  @CheckAbility(Action.Read, C)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.prescriptions.list(q, req.user!);
  }

  @Get('prescriptions/:id')
  @CheckAbility(Action.Read, C)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.prescriptions.get(id, req.user!);
  }

  /** Only an Admin can decide this (the approvals rules enforce it, whoever calls). */
  @Post('prescriptions/:id/confirm-restricted')
  @HttpCode(200)
  @CheckAbility(Action.Approve, Subject.Approval)
  confirm(@Param('id') id: string, @Body() b: ConfirmDto, @Req() req: AuthedRequest) {
    return this.prescriptions.confirmRestricted(id, b.note, req.user!);
  }

  @Post('prescriptions/:id/issue')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  issue(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.prescriptions.issue(id, req.user!);
  }

  @Post('prescriptions/:id/cancel')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  cancel(@Param('id') id: string, @Body() b: CancelDto, @Req() req: AuthedRequest) {
    return this.prescriptions.cancel(id, b.reason, req.user!);
  }

  @Post('prescriptions/:id/email')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  email(@Param('id') id: string, @Body() b: EmailDto, @Req() req: AuthedRequest) {
    return this.prescriptions.email(id, b, req.user!);
  }

  /** Asks the worker for the PDF; poll `/documents/:id` for the link. */
  @Get('prescriptions/:id/pdf')
  @CheckAbility(Action.Read, C)
  pdf(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.prescriptions.pdfFor(id, req.user!);
  }

  @Post('prescriptions/:id/to-cart')
  @HttpCode(200)
  @CheckAbility(Action.Update, C)
  toCart(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.prescriptions.toCart(id, req.user!);
  }
}
