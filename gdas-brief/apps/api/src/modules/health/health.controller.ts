import { Controller, Get, Res } from '@nestjs/common';
import type { HealthResponse } from '@gdas/shared';
import type { Response } from 'express';
import { Public } from '../../auth/decorators';
import { HealthService } from './health.service';

/** `GET /api/v1/health`: no auth; database, Redis and queue lag. 503 when degraded so uptime monitors alert. */
@Public()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<HealthResponse> {
    const result = await this.health.check();
    if (result.status !== 'ok') res.status(503);
    return result;
  }
}
