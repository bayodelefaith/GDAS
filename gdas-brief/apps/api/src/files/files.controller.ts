import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from '@nestjs/common';
import { confirmUploadSchema, presignUploadSchema } from '@gdas/shared';
import type { AuthedRequest } from '../auth/auth.guard';
import { RateLimit } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { FilesService } from './files.service';

class PresignDto extends createZodDto(presignUploadSchema) {}
class ConfirmDto extends createZodDto(confirmUploadSchema) {}

@Controller('files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  @Post('presign')
  @HttpCode(200)
  @RateLimit({ limit: 60, windowSeconds: 60, by: 'user', name: 'file-presign' })
  presign(@Body() body: PresignDto, @Req() req: AuthedRequest) {
    return this.files.presign(req.user!, body);
  }

  @Post('confirm')
  @HttpCode(200)
  confirm(@Body() body: ConfirmDto, @Req() req: AuthedRequest) {
    return this.files.confirm(req.user!, body.key);
  }

  @Get(':id')
  get(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.files.get(req.user!, id);
  }

  @Get(':id/url')
  url(
    @Param('id') id: string,
    @Query('thumb') thumb: string | undefined,
    @Req() req: AuthedRequest,
  ) {
    return this.files.downloadUrl(req.user!, id, thumb === 'true');
  }
}
