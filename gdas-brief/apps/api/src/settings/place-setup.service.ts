import { Injectable } from '@nestjs/common';
import { ErrorCode, Role, locationCodeFor, unitCodeFor, type SetupPlaceInput } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import { AppError } from '../common/app-error';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

/** The role whose people work at each kind of place. */
const STAFF_ROLE = { STORE: Role.STORE_ATTENDANT, FARM: Role.FARM_MANAGER } as const;

/**
 * Receipt numbers are counted per store (`receipt.<location code>`), so every store needs its own sequence before it can
 * sell. Prefix: the code without LOC-, then -R (LOC-IKE → IKE-R), as for Cathedral (CAT-R) and Oda (ODA-R).
 */
export async function ensureReceiptSequence(tx: Tx, locationCode: string): Promise<void> {
  const key = `receipt.${locationCode}`;
  if (await tx.numberSequence.findUnique({ where: { key } })) return;
  await tx.numberSequence.create({
    data: {
      key,
      prefix: `${locationCode.replace(/^LOC-/, '')}-R`,
      padding: 6,
      resetPolicy: 'YEARLY',
    },
  });
}

/**
 * Adds a whole new store or farm in one transaction (GDAS fix 7), so it works everywhere straight away: selling, stock,
 * transfers, counts, purchase orders, farm screens, payroll by unit, expenses, revenue and profit by unit.
 */
@Injectable()
export class PlaceSetupService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async setup(input: SetupPlaceInput) {
    const isFarm = input.kind === 'FARM';
    const staffIds = [
      ...new Set([...input.staffUserIds, ...(input.managerUserId ? [input.managerUserId] : [])]),
    ];
    return this.prisma.$transaction(async (tx) => {
      const sameName = await tx.unit.findFirst({
        where: { name: { equals: input.name, mode: 'insensitive' } },
      });
      if (sameName)
        throw new AppError(ErrorCode.DUPLICATE, `There is already a unit called ${sameName.name}.`);

      const staff = await this.checkStaff(tx, input.kind, staffIds);
      const copyFrom = input.copyReorderFromLocationId
        ? await tx.location.findUnique({ where: { id: input.copyReorderFromLocationId } })
        : null;
      if (input.copyReorderFromLocationId && copyFrom?.type !== 'STORE')
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          'Choose a store to copy reorder levels from.',
        );

      const unit = await tx.unit.create({
        data: {
          code: await this.freeCode(tx, unitCodeFor(input.name), 'unit'),
          name: input.name,
          type: input.kind,
        },
      });
      const code = input.code ?? (await this.freeCode(tx, locationCodeFor(input.name), 'location'));
      if (input.code && (await tx.location.findUnique({ where: { code } })))
        throw new AppError(ErrorCode.DUPLICATE, 'That location code is already in use.');
      const location = await tx.location.create({
        data: {
          code,
          // A farm's stock location is its farm store, as for Akure and Ibadan.
          name: isFarm ? `${input.name} store` : input.name,
          type: input.kind,
          unitId: unit.id,
          address: input.address ?? null,
          phone: input.phone ?? null,
        },
      });

      let farm = null;
      if (isFarm) {
        if (await tx.supplySource.findUnique({ where: { name: input.name } }))
          throw new AppError(
            ErrorCode.DUPLICATE,
            `There is already a supply source called ${input.name}. Choose another name.`,
          );
        farm = await tx.farm.create({
          data: {
            unitId: unit.id,
            locationId: location.id,
            name: input.name,
            address: input.address ?? null,
            sizeHa: input.sizeHa ?? null,
            waterSource: input.waterSource ?? null,
            managerUserId: input.managerUserId ?? null,
          },
        });
        // The supply business can collect produce from the new farm, as from Akure and Ibadan.
        await tx.supplySource.create({
          data: {
            name: input.name,
            type: 'OWN_FARM',
            unitId: unit.id,
            location: input.address ?? null,
          },
        });
      } else {
        await ensureReceiptSequence(tx, code);
      }

      for (const s of staff) {
        await tx.userLocation.create({ data: { userId: s.id, locationId: location.id } });
        await tx.user.update({ where: { id: s.id }, data: { version: { increment: 1 } } });
        await this.audit.record(
          {
            action: 'USER_LOCATIONS_CHANGED',
            entityType: 'User',
            entityId: s.id,
            before: { locationIds: s.locationIds },
            after: { locationIds: [...s.locationIds, location.id] },
            reason: `Assigned when ${input.name} was added`,
          },
          tx,
        );
      }

      let reorderCopied = 0;
      if (copyFrom) {
        const levels = await tx.reorderSetting.findMany({ where: { locationId: copyFrom.id } });
        const made = await tx.reorderSetting.createMany({
          data: levels.map((r) => ({
            productId: r.productId,
            locationId: location.id,
            minLevel: r.minLevel,
            reorderQty: r.reorderQty,
            coverDays: r.coverDays,
          })),
        });
        reorderCopied = made.count;
      }

      const result = {
        unit,
        location,
        farm,
        staffAssigned: staff.length,
        reorderCopied,
        receiptPrefix: isFarm ? null : `${code.replace(/^LOC-/, '')}-R`,
      };
      await this.audit.record(
        {
          action: isFarm ? 'FARM_CREATED' : 'STORE_CREATED',
          entityType: 'Location',
          entityId: location.id,
          after: { ...result, staffUserIds: staff.map((s) => s.id) },
        },
        tx,
      );
      return result;
    });
  }

  /** People may be assigned only to the kind of place their role works at, and never once they have left. */
  private async checkStaff(tx: Tx, kind: 'STORE' | 'FARM', ids: string[]) {
    if (ids.length === 0) return [];
    const rows = await tx.user.findMany({
      where: { id: { in: ids } },
      include: { locations: { select: { locationId: true } } },
    });
    if (rows.length !== ids.length)
      throw new AppError(ErrorCode.NOT_FOUND, 'One of the people chosen was not found.');
    const role = STAFF_ROLE[kind];
    const wrong = rows.find((u) => u.role !== role || u.status === 'DEACTIVATED');
    if (wrong)
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        wrong.status === 'DEACTIVATED'
          ? `${wrong.name} has left and cannot be assigned.`
          : `${wrong.name} is not a ${kind === 'STORE' ? 'store attendant' : 'farm manager'}.`,
      );
    return rows.map((u) => ({ id: u.id, locationIds: u.locations.map((l) => l.locationId) }));
  }

  /** The base code, or the base code with -2, -3 … (_2 for units) when it is taken. */
  private async freeCode(tx: Tx, base: string, kind: 'unit' | 'location'): Promise<string> {
    const sep = kind === 'unit' ? '_' : '-';
    for (let n = 1; n < 100; n++) {
      const code = n === 1 ? base : `${base}${sep}${n}`;
      const taken =
        kind === 'unit'
          ? await tx.unit.findUnique({ where: { code } })
          : await tx.location.findUnique({ where: { code } });
      if (!taken) return code;
    }
    throw new AppError(ErrorCode.DUPLICATE, 'Could not find a free code. Type one in.');
  }
}
