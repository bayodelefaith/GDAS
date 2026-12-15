import { Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import type { AuthedRequest } from '../auth/auth.guard';
import { OfflineEntriesService } from './offline-entries.service';

/**
 * Entries sent from phones that the server refused (D37). Everyone signed in may ask: the Admin and Operations Manager
 * get everyone's, anyone else only their own, so no CASL subject is needed.
 */
@Controller('offline-entries')
export class OfflineEntriesController {
  constructor(private readonly entries: OfflineEntriesService) {}

  @Get('refused')
  refused(@Req() req: AuthedRequest) {
    return this.entries.listRefused(req.user!);
  }

  @Post(':id/discard')
  @HttpCode(200)
  discard(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.entries.discard(id, req.user!);
  }
}
