import { Body, Controller, Get, Param, Post, Req } from '@nestjs/common';
import { Action, Subject, createDocumentSchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { PdfService } from './pdf.service';

class CreateDocumentDto extends createZodDto(createDocumentSchema) {}

/**
 * PDF documents. `POST` asks for one (rendering happens in the worker); `GET` is polled until it is READY and then
 * carries a short-lived signed link. Who may ask for what is checked per kind in the service, and a document is only handed
 * back to the person who asked for it (or an Admin or Operations Manager). The route itself is open to every role with reports,
 * because the supply officer asks for delivery notes and has no sales.
 */
@Controller('documents')
export class DocumentsController {
  constructor(private readonly pdf: PdfService) {}

  @Post()
  @CheckAbility(Action.Read, Subject.Report)
  request(@Body() body: CreateDocumentDto, @Req() req: AuthedRequest) {
    return this.pdf.request(req.user!, body);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.Report)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.pdf.get(req.user!, id);
  }
}
