import { Controller, Get, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../../auth/decorators';
import { CSRF_COOKIE } from '../../common/csrf';

/** `GET /api/v1/csrf`: the CSRF middleware has already issued the cookie; this echoes it for the SPA. */
@Public()
@Controller('csrf')
export class CsrfController {
  @Get()
  get(@Req() req: Request): { csrfToken: string } {
    const cookies = (req as Request & { cookies?: Record<string, string> }).cookies ?? {};
    return { csrfToken: cookies[CSRF_COOKIE] ?? '' };
  }
}
