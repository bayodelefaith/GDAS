import { Body, Controller, Get, Param, Post, Put, Req } from '@nestjs/common';
import { Action, Subject, previewTemplateSchema, updateTemplateSchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { TemplatesService } from './templates.service';

class PreviewDto extends createZodDto(previewTemplateSchema) {}
class UpdateDto extends createZodDto(updateTemplateSchema) {}

/** Message templates. Admin only: a template decides what customers and staff are told. */
@Controller('notification-templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService) {}

  @Get()
  @CheckAbility(Action.Read, Subject.Template)
  list() {
    return this.templates.list();
  }

  @Post(':key/preview')
  @CheckAbility(Action.Read, Subject.Template)
  preview(@Param('key') key: string, @Body() body: PreviewDto) {
    return this.templates.preview(key, body);
  }

  @Put(':key')
  @CheckAbility(Action.Update, Subject.Template)
  update(@Param('key') key: string, @Body() body: UpdateDto, @Req() req: AuthedRequest) {
    return this.templates.update(key, req.user!.id, body);
  }
}
