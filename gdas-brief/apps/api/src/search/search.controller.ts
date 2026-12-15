import { Controller, Get, Query } from '@nestjs/common';
import { Action, Subject, closestMatch, suggestQuerySchema } from '@gdas/shared';
import { CheckAbility } from '../auth/decorators';
import { createZodDto } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

class SuggestDto extends createZodDto(suggestQuerySchema) {}

/** Names change rarely; a minute-old list is fine for a spelling suggestion. */
const TTL_MS = 60_000;
const MAX_NAMES = 20_000;

/**
 * "Did you mean …?" when a search finds nothing: the closest product or customer name to what was typed. Only names the
 * person could already find by searching are suggested, so nothing new is revealed.
 */
@Controller('search/suggest')
export class SearchController {
  private readonly cache = new Map<string, { at: number; names: string[] }>();

  constructor(private readonly prisma: PrismaService) {}

  private async names(kind: 'products' | 'customers'): Promise<string[]> {
    const hit = this.cache.get(kind);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.names;
    const rows =
      kind === 'products'
        ? await this.prisma.product.findMany({
            where: { isActive: true },
            select: { name: true },
            take: MAX_NAMES,
          })
        : await this.prisma.customer.findMany({
            where: { isActive: true },
            select: { name: true },
            take: MAX_NAMES,
          });
    const names = [...new Set(rows.map((r) => r.name))];
    this.cache.set(kind, { at: Date.now(), names });
    return names;
  }

  @Get('products')
  @CheckAbility(Action.Read, Subject.Product)
  async products(@Query() q: SuggestDto) {
    return { suggestion: closestMatch(q.q, await this.names('products')) };
  }

  @Get('customers')
  @CheckAbility(Action.Read, Subject.Customer)
  async customers(@Query() q: SuggestDto) {
    return { suggestion: closestMatch(q.q, await this.names('customers')) };
  }
}
