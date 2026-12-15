import { Controller, Get, Req, Res } from '@nestjs/common';
import type { HealthResponse } from '@gdas/shared';
import type { Request, Response } from 'express';
import { isLocalRequest } from '../../common/gateway';
import { Public } from '../../auth/decorators';
import { HealthService } from './health.service';

/**
 * `GET /api/v1/health`: no auth, 503 when degraded so uptime monitors alert. From outside it says only ok or degraded;
 * the database, Redis and queue details are given only to checks run on the machine itself.
 */
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  async get(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<HealthResponse | { status: HealthResponse['status']; time: string }> {
    const result = await this.health.check();
    if (result.status !== 'ok') res.status(503);
    return isLocalRequest(req) ? result : { status: result.status, time: result.time };
  }
}
