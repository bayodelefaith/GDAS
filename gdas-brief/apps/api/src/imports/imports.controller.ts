import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from '@nestjs/common';
import { Action, Subject } from '@gdas/shared';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { ImportsService } from './imports.service';

class CreateImportDto extends createZodDto(
  z.object({ type: z.string().min(2).max(40), fileId: z.string().min(1).max(40) }).strict(),
) {}
class ListDto extends createZodDto(
  z
    .object({
      page: z.coerce.number().int().min(1).default(1),
      pageSize: z.coerce.number().int().min(1).max(100).default(20),
    })
    .strict(),
) {}

/** Which import types a role may run is decided per type (docs/08 section 1): Ops for the catalogue, Admin for the rest. */
@Controller('imports')
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get('types')
  @CheckAbility(Action.Read, Subject.Import)
  types(@Req() req: AuthedRequest) {
    return this.imports.types(req.user!);
  }

  @Get('templates/:type')
  @CheckAbility(Action.Read, Subject.Import)
  async template(
    @Param('type') type: string,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const buf = await this.imports.template(req.user!, type.replace(/\.xlsx$/i, ''));
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${type.replace(/[^\w-]/g, '')}-template.xlsx"`,
    );
    res.send(buf);
  }

  @Get()
  @CheckAbility(Action.Read, Subject.Import)
  list(@Query() q: ListDto, @Req() req: AuthedRequest) {
    return this.imports.list(req.user!, q);
  }

  @Post()
  @CheckAbility(Action.Create, Subject.Import)
  create(@Body() body: CreateImportDto, @Req() req: AuthedRequest) {
    return this.imports.create(req.user!, body.type, body.fileId);
  }

  @Get(':id')
  @CheckAbility(Action.Read, Subject.Import)
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.imports.get(req.user!, id);
  }

  @Post(':id/commit')
  @HttpCode(200)
  @CheckAbility(Action.Create, Subject.Import)
  commit(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.imports.commit(req.user!, id);
  }
}
