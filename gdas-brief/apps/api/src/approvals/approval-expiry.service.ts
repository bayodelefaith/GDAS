import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Kept apart from ApprovalsService so the worker can expire requests without pulling in sessions and permissions. */
@Injectable()
export class ApprovalExpiryService {
  constructor(private readonly prisma: PrismaService) {}

  /** Marks requests that sat pending for `days` days as EXPIRED. Returns how many. */
  async expireOlderThan(days: number): Promise<number> {
    const res = await this.prisma.approvalRequest.updateMany({
      where: { status: 'PENDING', createdAt: { lt: new Date(Date.now() - days * 86_400_000) } },
      data: { status: 'EXPIRED', version: { increment: 1 } },
    });
    return res.count;
  }
}
