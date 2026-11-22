import { Body, Controller, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { Action, ErrorCode, Subject, patchSequenceSchema, setSettingSchema } from '@gdas/shared';
import { AuditService } from '../audit/audit.service';
import type { AuthedRequest } from '../auth/auth.guard';
import { CheckAbility } from '../auth/decorators';
import { AppError } from '../common/app-error';
import { createZodDto } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { SettingsService } from './settings.service';

class SetSettingDto extends createZodDto(setSettingSchema) {}
class PatchSequenceDto extends createZodDto(patchSequenceSchema) {}

/** Fixed by the business, never editable (docs/12 §2). */
const FIXED_KEYS = new Set(['system.timezone', 'system.currency']);

const kind = (v: unknown): string => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

@Controller()
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('settings')
  @CheckAbility(Action.Read, Subject.Setting)
  async list() {
    return { items: await this.settings.listCurrent() };
  }

  @Get('settings/:key')
  @CheckAbility(Action.Read, Subject.Setting)
  async one(@Param('key') key: string) {
    const current = await this.settings.getRow(key);
    if (!current) throw new AppError(ErrorCode.NOT_FOUND, `Setting ${key} is not defined.`);
    return { current, history: await this.settings.history(key) };
  }

  @Post('settings/:key')
  @HttpCode(200)
  @CheckAbility(Action.Update, Subject.Setting)
  async set(@Param('key') key: string, @Body() body: SetSettingDto, @Req() req: AuthedRequest) {
    if (FIXED_KEYS.has(key))
      throw new AppError(ErrorCode.FORBIDDEN, 'This setting is fixed and cannot be changed.');
    const current = await this.settings.getRow(key);
    if (!current) throw new AppError(ErrorCode.NOT_FOUND, `Setting ${key} is not defined.`);

    // A value must keep the type of the one it replaces, so a typo cannot turn a number into text.
    // A null current value (not set yet) accepts anything.
    if (current.value !== null && kind(current.value) !== kind(body.value)) {
      throw new AppError(
        ErrorCode.VALIDATION_FAILED,
        `This setting expects a ${kind(current.value)} value.`,
      );
    }
    const effectiveFrom = body.effectiveFrom ?? new Date();
    // Past-dated rows would silently rewrite history, so they are refused (one minute of slack for clock skew).
    if (effectiveFrom.getTime() < Date.now() - 60_000) {
      throw new AppError(ErrorCode.VALIDATION_FAILED, 'The effective date cannot be in the past.');
    }
    return this.settings.set(key, body.value, effectiveFrom, req.user!.id, body.note);
  }

  @Get('sequences')
  @CheckAbility(Action.Read, Subject.Sequence)
  async sequences() {
    return { items: await this.prisma.numberSequence.findMany({ orderBy: { key: 'asc' } }) };
  }

  /** Guarded: the counter can only move forward, and every change needs a reason. */
  @Patch('sequences/:key')
  @CheckAbility(Action.Update, Subject.Sequence)
  async patchSequence(@Param('key') key: string, @Body() body: PatchSequenceDto) {
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.numberSequence.findUnique({ where: { key } });
      if (!before) throw new AppError(ErrorCode.NOT_FOUND, 'Sequence not found.');
      if (body.nextValue !== undefined && body.nextValue < before.nextValue) {
        throw new AppError(
          ErrorCode.VALIDATION_FAILED,
          `The next number can only go up (it is ${before.nextValue} now).`,
        );
      }
      const after = await tx.numberSequence.update({
        where: { key },
        data: { nextValue: body.nextValue, prefix: body.prefix, padding: body.padding },
      });
      await this.audit.record(
        {
          action: 'SEQUENCE_CHANGED',
          entityType: 'NumberSequence',
          entityId: key,
          before,
          after,
          reason: body.reason,
        },
        tx,
      );
      return after;
    });
  }
}
