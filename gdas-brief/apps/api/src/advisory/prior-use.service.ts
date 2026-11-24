import { Injectable } from '@nestjs/common';
import { type BusinessDate, type Moa, businessDate } from '@gdas/shared';
import { bdToDate, dateToBd } from '../common/business-date';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

export interface PriorUse {
  /** What this customer was prescribed, as mechanism of action and date, for the rotation rule. */
  used: (Moa & { on: BusinessDate; productId: string })[];
  /** How many times each product was prescribed to be applied lately, by product id (rounds added up). */
  applicationsByProduct: Map<string, number>;
}

/**
 * What the customer has already been prescribed, for the rotation (`ROTATION_SAME_MOA`) and maximum-applications
 * (`MAX_APPLICATIONS`) rules (docs/05 §11.5). It reads issued prescriptions for the same customer and the same crop or animal
 * species, within `advisory.rotationWindowDays` for rotation and `advisory.applicationsWindowDays` for the count. On a farm it reads the treatments done on the crop cycle instead (`forCycle`).
 */
@Injectable()
export class PriorUseService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async forConsultation(c: {
    id: string;
    customerId: string | null;
    subject: 'CROP' | 'ANIMAL';
    cropId: string | null;
    speciesId: string | null;
    cropCycleId?: string | null;
  }): Promise<PriorUse> {
    const none: PriorUse = { used: [], applicationsByProduct: new Map() };
    // A farm consultation has no customer; its history is what has been done on the crop cycle.
    if (!c.customerId) return c.cropCycleId ? this.forCycle(c.cropCycleId) : none;
    const [rotationDays, applicationDays] = await Promise.all([
      this.settings.getNumber('advisory.rotationWindowDays'),
      this.settings.getNumber('advisory.applicationsWindowDays'),
    ]);
    const today = businessDate();
    const from = new Date(
      bdToDate(today).getTime() - Math.max(rotationDays, applicationDays) * 86_400_000,
    );
    const lines = await this.prisma.prescriptionLine.findMany({
      where: {
        prescription: {
          status: 'ISSUED',
          issuedAt: { gte: from },
          consultation: {
            id: { not: c.id },
            customerId: c.customerId,
            subject: c.subject,
            ...(c.subject === 'CROP' ? { cropId: c.cropId } : { speciesId: c.speciesId }),
          },
        },
      },
      include: { prescription: { select: { issuedAt: true } } },
    });
    if (lines.length === 0) return none;
    const ingredients = await this.prisma.productIngredient.findMany({
      where: { productId: { in: [...new Set(lines.map((l) => l.productId))] } },
      include: { activeIngredient: true },
    });
    const used: PriorUse['used'] = [];
    const applicationsByProduct = new Map<string, number>();
    for (const l of lines) {
      const on = dateToBd(l.prescription.issuedAt!);
      const inApplicationWindow = daysAgo(on, today) <= applicationDays;
      if (inApplicationWindow)
        applicationsByProduct.set(
          l.productId,
          (applicationsByProduct.get(l.productId) ?? 0) + l.rounds,
        );
      for (const i of ingredients.filter((x) => x.productId === l.productId))
        used.push({
          scheme: i.activeIngredient.moaScheme,
          group: i.activeIngredient.moaGroup,
          on,
          productId: l.productId,
        });
    }
    return { used, applicationsByProduct };
  }

  /**
   * What has been done on a crop cycle: the treatments recorded as done (a plan has used nothing). The season is the cycle, so
   * every application counts toward the maximum; the rotation window is applied by the rule, from each treatment's day.
   * `except` leaves one treatment out (the one being completed).
   */
  async forCycle(cropCycleId: string, except?: string): Promise<PriorUse> {
    const rows = await this.prisma.treatment.findMany({
      where: { cropCycleId, status: 'DONE', ...(except ? { id: { not: except } } : {}) },
      select: { productId: true, appliedAt: true },
    });
    const applicationsByProduct = new Map<string, number>();
    for (const r of rows)
      applicationsByProduct.set(r.productId, (applicationsByProduct.get(r.productId) ?? 0) + 1);
    if (rows.length === 0) return { used: [], applicationsByProduct };
    const ingredients = await this.prisma.productIngredient.findMany({
      where: { productId: { in: [...applicationsByProduct.keys()] } },
      include: { activeIngredient: true },
    });
    const used: PriorUse['used'] = [];
    for (const r of rows)
      for (const i of ingredients.filter((x) => x.productId === r.productId))
        used.push({
          scheme: i.activeIngredient.moaScheme,
          group: i.activeIngredient.moaGroup,
          on: dateToBd(r.appliedAt),
          productId: r.productId,
        });
    return { used, applicationsByProduct };
  }
}

const daysAgo = (on: BusinessDate, today: BusinessDate): number =>
  Math.round((bdToDate(today).getTime() - bdToDate(on).getTime()) / 86_400_000);
